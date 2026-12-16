/**
 * Checks for dsh-restart (Host-only bundle).
 *
 * Loads the real plugin modules against a stub Cordis context, a stub agent registry and a temp state directory, then pins
 * the startup contract, configuration validation, glob matching, message shape, manifest durability, the drain/timeout/
 * cancel decisions, both restart triggers, the resume guards (version/pid/age/exclude/busy/finished/dedup), the loopback
 * HTTP surface and the `/restart` command grammar. Run: node test/run.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, __test as pluginTest } from '../index.js'
import { resolveConfig, DEFAULTS } from '../lib/config.mjs'
import { RestartCoordinator, alreadyDelivered } from '../lib/coordinator.mjs'
import { installManagementRoutes, isLoopback } from '../lib/http.mjs'
import { ManifestStore, MANIFEST_VERSION } from '../lib/manifest.mjs'
import { boundSummary, freezeMessage, messageId, prepareMessage, resumeMessage } from '../lib/messages.mjs'
import { matchesAny, patternToRegExp, sleep } from '../lib/patterns.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const read = name => readFileSync(join(ROOT, name), 'utf8')
const manifest = JSON.parse(read('package.json'))

let failures = 0
function check(name, body) {
  try {
    body()
    console.log('ok   ' + name)
  } catch (error) {
    failures += 1
    console.log('FAIL ' + name)
    console.log(String(error && error.stack ? error.stack : error).split('\n').slice(0, 8).join('\n'))
  }
}
async function checkAsync(name, body) {
  try {
    await body()
    console.log('ok   ' + name)
  } catch (error) {
    failures += 1
    console.log('FAIL ' + name)
    console.log(String(error && error.stack ? error.stack : error).split('\n').slice(0, 8).join('\n'))
  }
}

// --------------------------------------------------------------- stubs
/** A mutable fake live agent with the two mutators the coordinator uses. */
function fakeAgent(id, { status = 'idle', events = [], boundary = { openTurnStartSeq: 1, lastStepStartSeq: 1, lastStepBoundary: { kind: 'start', seq: 1 }, lastTurn: 1 } } = {}) {
  return {
    id,
    status,
    boundary,
    injected: [],
    followed: [],
    session: { id, snapshotEvents: () => events },
    inbox: { nextTurn: [], nextStep: [] },
    inject(message) {
      this.injected.push(message)
    },
    followup(message) {
      this.followed.push(message)
    },
  }
}
/** A fake `ctx.agents` registry over a mutable array. */
function fakeAgents(list) {
  return {
    list: () => list,
    get: id => list.find(agent => agent.id === id),
    turnBoundaryOf: agent => agent.boundary,
  }
}
/** A host object for RestartCoordinator with injected triggers. */
function fakeHost({ agents = [], resolve, persistence, appExit, spawnRestart } = {}) {
  return {
    agents: fakeAgents(agents),
    sessionController: { resolveAgent: resolve ?? (async () => ({ error: { code: 'session/not-found' } })) },
    sessionPersistence: persistence,
    appExit,
    spawnRestart,
    cwd: tmpdir(),
  }
}
/** A stub Cordis context with get/inject/effect plus every service property the plugin reads. */
function stubContext(services) {
  const disposers = []
  const make = available => {
    const ctx = {
      get: name => available[name],
      inject: (deps, callback) => {
        if (deps.every(dep => available[dep] !== undefined)) callback(make({ ...available }))
      },
      effect: callback => {
        const dispose = callback()
        if (typeof dispose === 'function') disposers.push(dispose)
      },
    }
    for (const [name, value] of Object.entries(available)) ctx[name] = value
    return ctx
  }
  return { ctx: make(services), dispose: () => { for (const dispose of disposers.reverse()) dispose() }, disposers }
}
/** A stub Web server recording exact routes. */
function fakeWebServer(host = '127.0.0.1') {
  const routes = new Map()
  return {
    host,
    routes,
    register(route) {
      assert.equal(route.kind, 'exact')
      assert.ok(!routes.has(route.path), 'duplicate route ' + route.path)
      routes.set(route.path, route)
      return () => routes.delete(route.path)
    },
  }
}
/** One fake HTTP response recording status and parsed body. */
function fakeResponse() {
  return {
    status: null,
    headers: null,
    body: '',
    writeHead(status, headers) {
      this.status = status
      this.headers = headers
    },
    end(body) {
      this.body = body
    },
  }
}
/** One fake HTTP request; `body` is serialized JSON or undefined for no body. */
function fakeRequest({ method = 'GET', headers = {}, body } = {}) {
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body))
  return {
    method,
    headers: { 'x-dsh-restart': '1', ...headers },
    async *[Symbol.asyncIterator]() {
      if (payload !== undefined) yield payload
    },
  }
}
const tick = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms))

/** Build a coordinator over a fresh temp state directory. */
function makeCoordinator({ agents = [], host = {}, config = {}, pid = 1000, clock } = {}) {
  const stateDir = mkdtempSync(join(tmpdir(), 'dsh-restart-test-'))
  const built = new RestartCoordinator({
    host: fakeHost({ agents, ...host }),
    config: resolveConfig({ drainTimeoutMs: 25, pollIntervalMs: 5, triggerDelayMs: 0, ...config }),
    stateDir,
    bootId: 'boot-test-0001',
    pid,
    clock: clock ?? Date.now,
    log: () => {},
  })
  return { coordinator: built, stateDir, cleanup: () => rmSync(stateDir, { recursive: true, force: true }) }
}

// --------------------------------------------------------------- manifest / startup contract
check('manifest: bundle package declares the patch, exports and files', () => {
  assert.equal(manifest.name, 'dsh-restart')
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.main, 'index.js')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.ok(manifest.files.includes('index.js'))
  assert.ok(manifest.files.includes('lib/*.mjs'))
  assert.ok(manifest.files.includes('README.md'))
  assert.equal(manifest.scripts.test, 'node test/run.mjs')
})

check('patch: exactly one insert row named after the package', () => {
  const lines = read('cordis.patch.yml').split('\n').filter(line => line.trim() !== '' && !line.trim().startsWith('#'))
  assert.deepEqual(lines.map(line => line.trim()), ['- insert:', '- id: dsh-restart', "name: 'dsh-restart'"])
})

check('index: plain-JS plugin shape, Host-only (no Client half), no @deepseek-ai imports', () => {
  const source = read('index.js')
  assert.match(source, /export const name = 'dsh-restart'/)
  assert.match(source, /export const inject = \['agents'\]/)
  assert.match(source, /export function apply\(ctx, rawConfig\)/)
  for (const file of ['index.js', ...read('package.json').match(/lib\/\*\.mjs/).map(() => null)].filter(Boolean)) void file
  assert.equal(/from '@deepseek-ai\//.test(source), false)
  assert.equal('client' in (manifest.dsh ?? {}), false)
})

// --------------------------------------------------------------- config
check('config: defaults are complete and frozen', () => {
  const config = resolveConfig()
  for (const key of Object.keys(DEFAULTS)) assert.ok(key in config, 'missing default ' + key)
  assert.deepEqual(config.resumeExclude, ['worker-*', 'orchestrator-*'])
  assert.deepEqual(config.notifyExclude, [])
  assert.equal(config.resume, true)
  assert.ok(Object.isFrozen(config))
  assert.ok(Object.isFrozen(config.resumeExclude))
})

check('config: unknown key, wrong type and bad path are rejected with the key name', () => {
  assert.throws(() => resolveConfig({ nope: 1 }), /unknown config key "nope"/)
  assert.throws(() => resolveConfig({ drainTimeoutMs: -1 }), /config\.drainTimeoutMs must be a non-negative number/)
  assert.throws(() => resolveConfig({ resume: 'yes' }), /config\.resume must be a boolean/)
  assert.throws(() => resolveConfig({ resumeExclude: 'worker-*' }), /config\.resumeExclude must be an array/)
  assert.throws(() => resolveConfig({ httpPath: 'restart' }), /config\.httpPath must be a path starting with/)
  assert.throws(() => resolveConfig({ httpPath: '/restart/' }), /without a trailing slash/)
})

// --------------------------------------------------------------- patterns / messages
check('patterns: * globs anchor to the whole session id', () => {
  assert.deepEqual(patternToRegExp('worker-*').test('worker-abc'), true)
  assert.deepEqual(patternToRegExp('worker-*').test('x-worker-abc'), false)
  assert.equal(matchesAny('worker-1', ['orchestrator-*', 'worker-*']), true)
  assert.equal(matchesAny('web-1', ['worker-*']), false)
  assert.equal(matchesAny('web-1', []), false)
  assert.equal(patternToRegExp('a.b').test('aXb'), false)
})

check('messages: prepare/resume notices are frozen user notices with stable ids', () => {
  const bootId = 'abcdef0123456789'
  const prepare = prepareMessage({ sessionId: 'session-1', bootId })
  const resume = resumeMessage({ sessionId: 'session-1', bootId, manifest: { at: '2026-12-13T07:00:00.000Z', reason: 'planned restart' } })
  for (const message of [prepare, resume]) {
    assert.equal(message.role, 'user')
    assert.equal(message.source.kind, 'dsh-restart')
    assert.equal(message.source.form, 'notice')
    assert.ok(message.source.summary.length <= 120)
    assert.ok(Object.isFrozen(message))
    assert.ok(Object.isFrozen(message.content))
    assert.equal(message.content[0].type, 'text')
  }
  assert.equal(prepare.id, messageId('prepare', bootId, 'session-1'))
  assert.equal(resume.id, messageId('resume', bootId, 'session-1'))
  assert.notEqual(prepare.id, resume.id)
  assert.equal(boundSummary('x'.repeat(200)).length, 120)
  assert.match(resume.content[0].text, /restarted/)
  assert.match(prepare.content[0].text, /restart/)
  assert.equal(freezeMessage({ a: { b: 1 } }).a.b, 1)
  assert.throws(() => { 'use strict'; freezeMessage({ a: 1 }).a = 2 })
})

// --------------------------------------------------------------- manifest store
check('manifest: atomic write, consume moves aside exactly once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-restart-manifest-'))
  try {
    const store = new ManifestStore(dir)
    assert.equal(store.read(), null)
    assert.equal(store.consume(), null)
    store.write({ version: MANIFEST_VERSION, at: '2026-12-13T07:00:00.000Z', sessions: [] })
    assert.deepEqual(store.read().sessions, [])
    assert.deepEqual(store.consume().version, MANIFEST_VERSION)
    assert.equal(store.read(), null)
    assert.deepEqual(store.readLast().sessions, [])
    store.write({ version: 1, broken: true })
    store.clear()
    assert.equal(store.read(), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// --------------------------------------------------------------- drain
await checkAsync('drain: a quiet process drains immediately and persists an empty manifest', async () => {
  const { coordinator, cleanup } = makeCoordinator()
  try {
    const report = await coordinator.prepare({ source: 'test' })
    assert.equal(report.drained, true)
    assert.deepEqual(report.busyAtStart, [])
    assert.deepEqual(report.busyAtEnd, [])
    const stored = coordinator.store.read()
    assert.equal(stored.sessions.length, 0)
    assert.equal(stored.phase, 'prepared')
  } finally {
    cleanup()
  }
})

await checkAsync('drain: running agents get one notice each and are waited for', async () => {
  const first = fakeAgent('session-a', { status: 'running' })
  const second = fakeAgent('session-b', { status: 'running' })
  const { coordinator, cleanup } = makeCoordinator({ agents: [first, second] })
  try {
    setTimeout(() => {
      first.status = 'idle'
      second.status = 'idle'
    }, 15)
    /* 15ms 后两个 agent 转 idle；默认 drainTimeoutMs=25ms 在负载高时会被 timer 抖动顶穿
     * （CI ubuntu runner 实测 drained:false）⇒ 这一例显式放宽 deadline，判据仍是
     * 「等到 idle 且各收到一条通知」。 */
    const report = await coordinator.prepare({ source: 'test', timeoutMs: 1000 })
    assert.equal(report.drained, true)
    assert.deepEqual(report.busyAtEnd, [])
    assert.equal(first.injected.length, 1)
    assert.equal(second.injected.length, 1)
    assert.match(first.injected[0].content[0].text, /restart/)
    assert.equal(coordinator.store.read().sessions.length, 0)
  } finally {
    cleanup()
  }
})

await checkAsync('drain: the deadline records what is still busy and still restarts', async () => {
  const busy = fakeAgent('session-busy', { status: 'running' })
  const { coordinator, cleanup } = makeCoordinator({ agents: [busy], config: { drainTimeoutMs: 15 } })
  try {
    const report = await coordinator.prepare({ source: 'test' })
    assert.equal(report.drained, false)
    assert.deepEqual(report.busyAtEnd, ['session-busy'])
    assert.deepEqual(coordinator.store.read().sessions.map(entry => entry.sessionId), ['session-busy'])
  } finally {
    cleanup()
  }
})

await checkAsync('drain: notifyExclude is not injected but is still awaited and recorded', async () => {
  const excluded = fakeAgent('worker-1', { status: 'running' })
  const { coordinator, cleanup } = makeCoordinator({ agents: [excluded], config: { drainTimeoutMs: 10, notifyExclude: ['worker-*'] } })
  try {
    const report = await coordinator.prepare({ source: 'test' })
    assert.equal(excluded.injected.length, 0)
    assert.deepEqual(report.notifiedExcluded, ['worker-1'])
    assert.deepEqual(coordinator.store.read().sessions.map(entry => entry.sessionId), ['worker-1'])
  } finally {
    cleanup()
  }
})

await checkAsync('drain: an injected failure is recorded and does not abort the drain', async () => {
  const broken = fakeAgent('session-broken', { status: 'running' })
  broken.inject = () => {
    throw new Error('session disposed')
  }
  const { coordinator, cleanup } = makeCoordinator({ agents: [broken] })
  try {
    const report = await coordinator.prepare({ source: 'test', timeoutMs: 5 })
    assert.equal(report.drained, false)
    assert.match(coordinator.lastError, /inject failed for session-broken/)
  } finally {
    cleanup()
  }
})

await checkAsync('drain: force skips the wait, a dry run persists nothing, cancel aborts', async () => {
  const busy = fakeAgent('session-busy', { status: 'running' })
  const { coordinator, cleanup } = makeCoordinator({ agents: [busy] })
  try {
    const forced = await coordinator.prepare({ source: 'test', force: true })
    assert.deepEqual(forced.busyAtEnd, ['session-busy'])
    assert.equal(coordinator.store.read().phase, 'prepared')
    coordinator.store.clear()
    await coordinator.prepare({ source: 'test', persist: false })
    assert.equal(coordinator.store.read(), null)
    const cancelling = coordinator.prepare({ source: 'test', timeoutMs: 5_000 })
    await tick(10)
    assert.equal(coordinator.cancel(), true)
    const cancelled = await cancelling
    assert.equal(cancelled.aborted, true)
    assert.equal(coordinator.cancel(), false)
    assert.equal(coordinator.store.read(), null)
  } finally {
    cleanup()
  }
})

await checkAsync('drain: a second concurrent request is rejected', async () => {
  const busy = fakeAgent('session-busy', { status: 'running' })
  const { coordinator, cleanup } = makeCoordinator({ agents: [busy], config: { drainTimeoutMs: 40 } })
  try {
    const first = coordinator.prepare({ source: 'one' })
    await assert.rejects(() => coordinator.prepare({ source: 'two' }), /already draining/)
    coordinator.cancel()
    await first
  } finally {
    cleanup()
  }
})

// --------------------------------------------------------------- restart trigger
await checkAsync('restart: the configured command is spawned detached after the drain', async () => {
  const spawned = []
  const { coordinator, cleanup } = makeCoordinator({ host: { spawnRestart: command => spawned.push(command) }, config: { restartCommand: 'scripts/restart --yes' } })
  try {
    const result = await coordinator.restart({ source: 'test' })
    assert.equal(result.trigger, 'command')
    assert.equal(spawned.length, 0, 'trigger must be delayed so the caller can answer first')
    await tick()
    assert.deepEqual(spawned, ['scripts/restart --yes'])
    assert.equal(coordinator.store.read().phase, 'restarting')
  } finally {
    cleanup()
  }
})

await checkAsync('restart: without a command the launcher exit is requested', async () => {
  const exits = []
  const { coordinator, cleanup } = makeCoordinator({ host: { appExit: code => exits.push(code) } })
  try {
    const result = await coordinator.restart({ source: 'test' })
    assert.equal(result.trigger, 'exit')
    assert.deepEqual(exits, [])
    await tick()
    assert.deepEqual(exits, [0])
  } finally {
    cleanup()
  }
})

await checkAsync('restart: no trigger at all clears the manifest and fails loudly', async () => {
  const { coordinator, cleanup } = makeCoordinator()
  try {
    await assert.rejects(() => coordinator.restart({ source: 'test' }), /drained but not restarted/)
    assert.equal(coordinator.store.read(), null)
  } finally {
    cleanup()
  }
})

await checkAsync('restart: a cancelled drain never triggers and keeps the process alive', async () => {
  const busy = fakeAgent('session-busy', { status: 'running' })
  const exits = []
  const { coordinator, cleanup } = makeCoordinator({ agents: [busy], host: { appExit: code => exits.push(code) }, config: { drainTimeoutMs: 5_000 } })
  try {
    const restarting = coordinator.restart({ source: 'test' })
    await tick(10)
    coordinator.cancel()
    const result = await restarting
    assert.equal(result.cancelled, true)
    assert.equal(result.trigger, 'none')
    await tick()
    assert.deepEqual(exits, [])
    assert.equal(coordinator.store.read(), null)
  } finally {
    cleanup()
  }
})

// --------------------------------------------------------------- resume
/** Write a manifest as a *previous* process would have, then return a coordinator whose boot consumes it. */
function writtenManifest(coordinator, overrides = {}) {
  coordinator.store.write({
    version: MANIFEST_VERSION,
    pid: 999,
    bootId: 'previous-boot',
    at: new Date().toISOString(),
    source: 'test',
    reason: 'planned restart',
    phase: 'restarting',
    sessions: [{ sessionId: 'session-a', reason: 'running at drain deadline' }],
    ...overrides,
  })
}

await checkAsync('resume: an interrupted Session is resolved and receives one continue input', async () => {
  const restored = fakeAgent('session-a')
  const resolveCalls = []
  const { coordinator, cleanup } = makeCoordinator({ host: { resolve: async id => { resolveCalls.push(id); return { agent: restored } } } })
  try {
    writtenManifest(coordinator)
    const record = await coordinator.resumePending()
    assert.deepEqual(record.restored, ['session-a'])
    assert.deepEqual(resolveCalls, ['session-a'])
    assert.equal(restored.followed.length, 1)
    assert.equal(restored.followed[0].source.kind, 'dsh-restart')
    assert.match(restored.followed[0].content[0].text, /interrupted/)
    assert.equal(coordinator.store.read(), null, 'the manifest is consumed exactly once')
    assert.equal(coordinator.store.readLast().bootId, 'previous-boot')
    assert.equal(await coordinator.resumePending(), null)
  } finally {
    cleanup()
  }
})

await checkAsync('resume: excluded, same-process, stale, disabled and unsupported manifests are ignored', async () => {
  const cases = [
    { overrides: { pid: 1000 }, config: {}, expected: 'same-process' },
    { overrides: { at: '2020-01-01T00:00:00.000Z' }, config: { maxResumeAgeMs: 1_000 }, expected: 'stale' },
    { overrides: {}, config: { resume: false }, expected: 'resume-disabled' },
    { overrides: { version: 99 }, config: {}, expected: 'unsupported-version' },
  ]
  for (const testCase of cases) {
    const { coordinator, cleanup } = makeCoordinator({ config: testCase.config, pid: 1000 })
    try {
      writtenManifest(coordinator, testCase.overrides)
      const record = await coordinator.resumePending()
      assert.equal(record.reason, testCase.expected, 'expected reason ' + testCase.expected)
      assert.deepEqual(record.restored, [])
    } finally {
      cleanup()
    }
  }
  const { coordinator: excluded, cleanup: cleanupExcluded } = makeCoordinator()
  try {
    writtenManifest(excluded, { sessions: [{ sessionId: 'worker-1' }] })
    const record = await excluded.resumePending()
    assert.deepEqual(record.skipped, [{ sessionId: 'worker-1', reason: 'excluded' }])
    assert.deepEqual(record.restored, [])
  } finally {
    cleanupExcluded()
  }
})

await checkAsync('resume: live running Sessions and already delivered inputs are skipped', async () => {
  const running = fakeAgent('session-a', { status: 'running' })
  const { coordinator, cleanup } = makeCoordinator({ agents: [running] })
  try {
    writtenManifest(coordinator)
    const record = await coordinator.resumePending()
    assert.deepEqual(record.skipped, [{ sessionId: 'session-a', reason: 'running' }])
    assert.equal(running.followed.length, 0)
  } finally {
    cleanup()
  }
  const delivered = fakeAgent('session-a')
  const id = messageId('resume', 'previous-boot', 'session-a')
  delivered.session.snapshotEvents = () => [{ type: 'user/message', data: { id } }]
  const second = makeCoordinator({ agents: [delivered] })
  try {
    writtenManifest(second.coordinator)
    const record = await second.coordinator.resumePending()
    assert.deepEqual(record.skipped, [{ sessionId: 'session-a', reason: 'delivered' }])
    assert.equal(delivered.followed.length, 0)
  } finally {
    second.cleanup()
  }
})

await checkAsync('resume: an unreachable Session is recorded as failed without aborting the others', async () => {
  const restored = fakeAgent('session-a')
  const { coordinator, cleanup } = makeCoordinator({ host: { resolve: async id => (id === 'session-a' ? { agent: restored } : { error: { code: 'session/not-found' } }) } })
  try {
    writtenManifest(coordinator, { sessions: [{ sessionId: 'session-a' }, { sessionId: 'session-missing' }] })
    const record = await coordinator.resumePending()
    assert.deepEqual(record.restored, ['session-a'])
    assert.deepEqual(record.failed, [{ sessionId: 'session-missing', reason: 'unresolved' }])
  } finally {
    cleanup()
  }
})

await checkAsync('resume: a profile without ctx.sessionController resumes through the core agent registry', async () => {
  const resumed = fakeAgent('session-a')
  let resumeOptions = null
  const stateDir = mkdtempSync(join(tmpdir(), 'dsh-restart-test-'))
  const registry = {
    list: () => [],
    get: () => undefined,
    turnBoundaryOf: () => null,
    resume: async options => {
      resumeOptions = options
      return { agent: resumed, dispose: async () => {} }
    },
  }
  const coordinator = new RestartCoordinator({
    host: { agents: registry, cwd: tmpdir() },
    config: resolveConfig({ triggerDelayMs: 0 }),
    stateDir,
    bootId: 'boot-test-0002',
    pid: 1001,
    log: () => {},
  })
  try {
    coordinator.store.write({ version: MANIFEST_VERSION, pid: 999, bootId: 'previous-boot-2', at: new Date().toISOString(), sessions: [{ sessionId: 'session-a' }] })
    const record = await coordinator.resumePending()
    assert.deepEqual(record.restored, ['session-a'])
    assert.deepEqual(resumeOptions, { resumeSessionId: 'session-a' })
    assert.equal(resumed.followed.length, 1)
    assert.equal(coordinator.resumedHandles.length, 1)
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})

check('resume: alreadyDelivered checks committed events and both inbox shapes', () => {
  const id = 'dsh-restart:resume:abc:session-a'
  const live = fakeAgent('session-a')
  live.session.snapshotEvents = () => [{ type: 'user/message', data: { id } }]
  assert.equal(alreadyDelivered(live, id), true)
  const pending = fakeAgent('session-b')
  pending.inbox = { 'next-turn': [{ id }] }
  assert.equal(alreadyDelivered(pending, id), true)
  assert.equal(alreadyDelivered(fakeAgent('session-c'), id), false)
})

// --------------------------------------------------------------- HTTP API
await checkAsync('http: loopback routes require the marker header and answer JSON', async () => {
  const web = fakeWebServer('127.0.0.1')
  const calls = []
  const coordinator = {
    status: () => ({ busy: [] }),
    prepare: async options => (calls.push(['prepare', options]), { drained: true }),
    restart: async options => (calls.push(['restart', options]), { trigger: 'exit', report: { drained: true } }),
    cancel: () => true,
  }
  const dispose = installManagementRoutes({ webServer: web, coordinator, config: resolveConfig({}), log: () => {} })
  assert.deepEqual([...web.routes.keys()].sort(), ['/dsh-restart/api/cancel', '/dsh-restart/api/prepare', '/dsh-restart/api/restart', '/dsh-restart/api/state'])
  const denied = fakeResponse()
  await web.routes.get('/dsh-restart/api/state').handler(fakeRequest({ headers: { 'x-dsh-restart': undefined } }), denied)
  assert.equal(denied.status, 403)
  const state = fakeResponse()
  await web.routes.get('/dsh-restart/api/state').handler(fakeRequest(), state)
  assert.equal(state.status, 200)
  assert.deepEqual(JSON.parse(state.body).state, { busy: [] })
  const wrongMethod = fakeResponse()
  await web.routes.get('/dsh-restart/api/restart').handler(fakeRequest({ method: 'GET' }), wrongMethod)
  assert.equal(wrongMethod.status, 405)
  const restarted = fakeResponse()
  await web.routes.get('/dsh-restart/api/restart').handler(fakeRequest({ method: 'POST', body: { timeoutMs: 1000, force: true } }), restarted)
  await tick()
  assert.equal(restarted.status, 200)
  assert.equal(JSON.parse(restarted.body).trigger, 'exit')
  assert.deepEqual(calls.at(-1), ['restart', { timeoutMs: 1000, force: true, source: 'http' }])
  const badBody = fakeResponse()
  await web.routes.get('/dsh-restart/api/prepare').handler(fakeRequest({ method: 'POST', body: { timeoutMs: 'soon' } }), badBody)
  await tick()
  assert.equal(badBody.status, 400)
  dispose()
  assert.equal(web.routes.size, 0)
})

check('http: non-loopback hosts and disabled http get no route at all', () => {
  assert.equal(isLoopback('127.0.0.1'), true)
  assert.equal(isLoopback('localhost'), true)
  assert.equal(isLoopback('::1'), true)
  assert.equal(isLoopback('0.0.0.0'), false)
  assert.equal(isLoopback('192.168.1.5'), false)
  const remote = fakeWebServer('0.0.0.0')
  const coordinator = { status: () => ({}), prepare: async () => ({}), restart: async () => ({}), cancel: () => false }
  installManagementRoutes({ webServer: remote, coordinator, config: resolveConfig({}), log: () => {} })
  assert.equal(remote.routes.size, 0)
  const local = fakeWebServer('127.0.0.1')
  installManagementRoutes({ webServer: local, coordinator, config: resolveConfig({ http: false }), log: () => {} })
  assert.equal(local.routes.size, 0)
})

// --------------------------------------------------------------- plugin wiring
check('wiring: apply registers /restart, the loopback API and the SIGUSR2 trigger unless disabled', async () => {
  const commandRegistrations = []
  const web = fakeWebServer('127.0.0.1')
  const readyListeners = []
  const agents = fakeAgents([])
  const services = {
    agents,
    sessionController: { resolveAgent: async () => ({ error: { code: 'session/not-found' } }) },
    commands: { register: definition => (commandRegistrations.push(definition), () => {}) },
    webServer: web,
    appReady: { onReady: listener => (readyListeners.push(listener), () => {}) },
    profileContext: { home: tmpdir() },
  }
  const before = process.listenerCount('SIGUSR2')
  const stub = stubContext(services)
  apply(stub.ctx, { restartCommand: 'true', stateDir: mkdtempSync(join(tmpdir(), 'dsh-restart-wiring-')) })
  assert.equal(commandRegistrations.length, 1)
  assert.equal(commandRegistrations[0].name, 'restart')
  assert.equal(typeof commandRegistrations[0].handler, 'function')
  assert.equal(readyListeners.length, 1)
  assert.equal(web.routes.size, 4)
  assert.equal(process.listenerCount('SIGUSR2'), before + 1)
  const command = await commandRegistrations[0].handler({ rawInput: ' status ' })
  assert.equal(command.kind, 'success')
  assert.match(command.text, /当前没有在跑的会话/)
  const cancelled = await commandRegistrations[0].handler({ rawInput: 'cancel' })
  assert.match(cancelled.text, /没有进行中的重启准备/)
  stub.dispose()
  assert.equal(process.listenerCount('SIGUSR2'), before)
  assert.equal(web.routes.size, 0)
  readyListeners.length = 0
})

await checkAsync('command: usage errors are direct errors, bare restart reports the drain', async () => {
  const { coordinator, cleanup } = makeCoordinator({ host: { appExit: () => {} } })
  try {
    const help = await pluginTest.handleCommand(coordinator, { rawInput: 'help' })
    assert.equal(help.kind, 'success')
    assert.match(help.text, /\/restart/)
    const unknown = await pluginTest.handleCommand(coordinator, { rawInput: 'banana' })
    assert.equal(unknown.kind, 'error')
    const now = await pluginTest.handleCommand(coordinator, { rawInput: 'now' })
    assert.equal(now.kind, 'success')
    assert.match(now.text, /重启已开始/)
    await tick()
  } finally {
    cleanup()
  }
})

// --------------------------------------------------------------- summary
if (failures > 0) {
  console.log(`\n${failures} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('\nall checks passed')
}
