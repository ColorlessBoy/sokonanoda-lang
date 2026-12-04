/**
 * Checks for dsh-update-notice (Client-only bundle).
 *
 * Loads the real client.js against a stub module loader, a stub React and a
 * stub window/document, then pins the module registration, the boot-revision
 * parser, the auto-reload decision table, the dock registration and the Host
 * probe URL. Run: node test/run.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const read = (name) => readFileSync(join(ROOT, name), 'utf8')
const manifest = JSON.parse(read('package.json'))

let failures = 0
function check(name, body) {
  try {
    body()
    console.log('ok   ' + name)
  } catch (error) {
    failures += 1
    console.log('FAIL ' + name)
    console.log(String(error && error.stack ? error.stack : error).split('\n').slice(0, 6).join('\n'))
  }
}
async function checkAsync(name, body) {
  try {
    await body()
    console.log('ok   ' + name)
  } catch (error) {
    failures += 1
    console.log('FAIL ' + name)
    console.log(String(error && error.stack ? error.stack : error).split('\n').slice(0, 6).join('\n'))
  }
}

// --------------------------------------------------------------- stubs
const storage = new Map()
let reloads = 0
let fetchedUrl = ''
const html = '<script>window["__DSH_BOOT__"] = {"rev":"deadbeefcafe","release":{"version":"1"}}</script>'
globalThis.window = {
  __ModuleLoader__: { load(registration) { captured = registration } },
  location: { href: 'http://127.0.0.1:3082/', reload() { reloads += 1 } },
  sessionStorage: {
    getItem(key) { return storage.has(key) ? storage.get(key) : null },
    setItem(key, value) { storage.set(key, String(value)) },
  },
  setInterval() { return 1 },
  clearInterval() {},
  setTimeout() { return 1 },
  clearTimeout() {},
  fetch: async (url) => {
    fetchedUrl = String(url)
    return { ok: true, text: async () => html }
  },
}
globalThis.document = {
  documentElement: { lang: 'zh' },
  visibilityState: 'visible',
  querySelectorAll() { return [] },
  addEventListener() {},
  removeEventListener() {},
}
let captured = null
const ReactStub = {
  createElement(type, props, ...children) { return { type, props, children } },
  useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
  useEffect() {},
  useRef() { return { current: null } },
}
const requireStub = (name) => {
  if (name === 'react') return ReactStub
  throw new Error('unexpected require: ' + name)
}
const clientSource = read('client.js')
// eslint-disable-next-line no-new-func
new Function(clientSource)()
const plugin = captured.factory(requireStub)
const t = plugin.__test

// --------------------------------------------------------------- checks
check('manifest: client-only bundle with the standard patch and exports', () => {
  assert.equal(manifest.name, 'dsh-update-notice')
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.equal(manifest.dsh.client.immediately, true)
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-conversation'))
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.ok(manifest.exports['./client'])
  for (const file of ['index.js', 'client.js', 'cordis.patch.yml', 'README.md', 'icon.svg']) {
    assert.ok(manifest.files.includes(file), 'files must list ' + file)
  }
})

check('patch: exactly one insert row named after the package', () => {
  const lines = read('cordis.patch.yml').split('\n').filter((line) => line.trim() !== '' && !line.trim().startsWith('#'))
  assert.equal(lines[0].trim(), '- insert:')
  assert.equal(lines.length, 3)
  assert.match(lines[1], /^\s+- id: dsh-update-notice$/)
  assert.match(lines[2], /^\s+name: 'dsh-update-notice'$/)
})

check('host half: the standard no-op row', () => {
  const source = read('index.js')
  assert.match(source, /export function apply\(\) \{\}/)
  assert.equal(/ctx\.|fetch\(|readFile/.test(source), false)
})

check('module: registers the expected id and exposes apply/inject', () => {
  assert.equal(captured.id, 'dsh-update-notice')
  assert.equal(typeof plugin.apply, 'function')
  assert.deepEqual(plugin.inject, ['slots'])
  for (const name of ['parseBootRev', 'decideReload', 'scheduleAutoReload', 'livePageRevision', 'staleRevision', 'composerHasDraft', 'probeHostRevision', 'UpdateNotice']) {
    assert.ok(name in plugin.__test, 'missing __test.' + name)
  }
})

check('parseBootRev: reads the boot graph revision from app HTML', () => {
  assert.equal(t.parseBootRev(html), 'deadbeefcafe')
  assert.equal(t.parseBootRev(''), '')
  assert.equal(t.parseBootRev('<html>no boot here</html>'), '')
  assert.equal(t.parseBootRev(null), '')
})

check('decideReload: the guard table', () => {
  const base = { stale: true, autoReload: true, visible: true, draft: false, dismissed: '', now: 100000, lastReloadAt: 0 }
  assert.equal(t.decideReload({ ...base, stale: false }), 'none')
  assert.equal(t.decideReload({ ...base, autoReload: false }), 'notice')
  assert.equal(t.decideReload({ ...base, visible: false }), 'notice')
  assert.equal(t.decideReload({ ...base, draft: true }), 'notice')
  assert.equal(t.decideReload({ ...base, dismissed: '1' }), 'notice')
  assert.equal(t.decideReload({ ...base, lastReloadAt: 100000 - 1000 }), 'notice')
  assert.equal(t.decideReload({ ...base, lastReloadAt: 100000 - t.RELOAD_COOLDOWN_MS - 1 }), 'reload')
  assert.equal(t.decideReload(base), 'reload')
  assert.equal(t.decideReload(undefined), 'none')
})

await checkAsync('probeHostRevision: fetches the page with a cache-busting probe query', async () => {
  const rev = await t.probeHostRevision()
  assert.equal(rev, 'deadbeefcafe')
  assert.match(fetchedUrl, /__dsh_graph_probe=\d+/)
  assert.match(fetchedUrl, /^http:\/\/127\.0\.0\.1:3082\//)
})

check('livePageRevision: follows the module table as HMR advances it', () => {
  const modules = { manifest: { rev: 'aaaa1111' } }
  assert.equal(t.livePageRevision(modules, 'boot'), 'aaaa1111')
  modules.manifest.rev = 'bbbb2222'
  assert.equal(t.livePageRevision(modules, 'bbbb2222'), 'bbbb2222')
  assert.equal(t.livePageRevision(null, 'boot'), 'boot')
  assert.equal(t.livePageRevision(undefined, ''), '')
})

check('scheduleAutoReload: re-reads the gate when the timer fires', () => {
  const state = { stale: true, autoReload: true, visible: true, draft: false, dismissed: '', now: 100000, lastReloadAt: 0 }
  let fire = null
  let reloads = 0
  const timer = t.scheduleAutoReload(() => ({ ...state }), (callback) => { fire = callback; return 7 }, () => { reloads += 1 })
  assert.equal(timer, 7)
  assert.equal(typeof fire, 'function')
  state.draft = true
  fire()
  assert.equal(reloads, 0, 'a draft typed during the delay must cancel the reload')
  state.draft = false
  fire()
  assert.equal(reloads, 1)
})

check('scheduleAutoReload: refuses at schedule time when the gate says notice', () => {
  const state = { stale: true, autoReload: true, visible: true, draft: true, dismissed: '', now: 100000, lastReloadAt: 0 }
  let scheduled = false
  assert.equal(t.scheduleAutoReload(() => state, () => { scheduled = true; return 1 }, () => {}), null)
  assert.equal(scheduled, false)
})

check('staleRevision: hides while current, unreadable or dismissed', () => {
  assert.equal(t.staleRevision('bbbb', 'aaaa', ''), 'bbbb')
  assert.equal(t.staleRevision('aaaa', 'aaaa', ''), '')
  assert.equal(t.staleRevision('', 'aaaa', ''), '')
  assert.equal(t.staleRevision('bbbb', '', ''), '')
  assert.equal(t.staleRevision('bbbb', 'aaaa', '1'), '', 'a dismissed page must not be re-nagged')
})

check('probe wiring: live revision at check time, gated reload through the scheduler', () => {
  const source = read('client.js')
  assert.match(source, /const pageRev = livePageRevision\(modules, bootRev\)/,
    'the probe must re-read the module table, not compare against a mount-time snapshot')
  assert.match(source, /setStale\(staleRevision\(hostRev, pageRev, dismissedRef\.current\)\)/,
    'the probe must respect the dismissal, not only the reload gate')
  assert.match(source, /const timer = scheduleAutoReload\(/,
    'the reload must go through the gate-re-reading scheduler')
  assert.match(source, /setReleaseChanged\(snapshot !== null && snapshot !== undefined\)/,
    'the dock must clear when the official release prompt dismisses the change')
})

check('apply: registers one composer dock entry and tolerates a missing modules service', () => {
  const calls = []
  const ctx = {
    get() { return undefined },
    effect(callback) { callback() },
    slots: {
      inject(name, callback) { calls.push(['inject', name]); callback() },
      register(options, component) { calls.push(['register', options.name, options.id, options.order, typeof component]) },
    },
  }
  plugin.apply(ctx)
  assert.deepEqual(calls[0], ['inject', 'conversation.composer.dock'])
  assert.deepEqual(calls[1], ['register', 'conversation.composer.dock', 'dsh-update-notice', 90, 'function'])
})

check('hygiene: no network at module load, no global listeners outside the component', () => {
  const source = read('client.js')
  assert.equal(/from ['"]@deepseek-ai\//.test(source), false, 'no Harness imports')
  assert.equal(/require\('(?!react')/.test(source), false, 'require() is used for react only')
  assert.equal(/window\.addEventListener/.test(source), false, 'no global listeners')
  assert.equal(/localStorage\.(clear|removeItem)/.test(source), false, 'no destructive storage')
})

console.log('')
if (failures > 0) {
  console.log(failures + ' check(s) failed')
  process.exit(1)
}
console.log('all checks passed')
