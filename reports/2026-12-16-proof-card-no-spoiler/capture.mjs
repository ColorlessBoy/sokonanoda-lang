/**
 * #302 Before/After real-application evidence capture.
 *
 * Starts two isolated DSH Web instances (separate DSH_HOME + SOKO_DSH_DATA,
 * ports 3991/3992) on the same machine and DSH CLI, and drives each with
 * headless Chrome over CDP through the same learner actions:
 *
 *   /sokonanoda-fast-think on
 *   证明题 set-theory/I.1/unit104-classical/not_forall_imp_exists
 *   (After only) click the card's 【提示】 button
 *
 *   Before = origin/main plugin/repo (baseline commit; see before-verify.json)
 *   After  = this worktree (the PR head; see after-verify.json)
 *
 * The proof cards are real DSH Web renders (no mockup); DOM readings and
 * screenshots come from the same run and are written next to this script:
 * before-verify.json / after-verify.json / before-proof-card.png /
 * after-proof-card.png / after-hint.png.
 *
 *   node reports/2026-12-16-proof-card-no-spoiler/capture.mjs
 *
 * Env overrides:
 *   PR302_BEFORE_WT  baseline worktree (default /tmp/pr302-before-wt; created
 *                    detached at origin/main when missing)
 *   PR302_CAP        scratch dir for isolated homes/servers (default
 *                    /tmp/pr302cap-capture)
 *   CHROME           headless Chrome binary (default: Playwright cache below)
 *   DSH_BIN          dsh executable (default: `dsh` from PATH)
 */
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(DIR, '../..')
const BEFORE_WT = process.env.PR302_BEFORE_WT || '/tmp/pr302-before-wt'
const CAP = process.env.PR302_CAP || '/tmp/pr302cap-capture'
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const PORT_BEFORE = 3991
const PORT_AFTER = 3992
const CDP_PORT = 9347
const EXERCISE = 'set-theory/I.1/unit104-classical/not_forall_imp_exists'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const failures = []
function check(label, condition, detail) {
  if (condition === true) return true
  failures.push(label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)))
  return false
}

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim()
}

/* ------------------------------------------------------- baseline worktree */
if (!fs.existsSync(BEFORE_WT)) {
  fs.mkdirSync(path.dirname(BEFORE_WT), { recursive: true })
  execFileSync('git', ['-C', REPO, 'worktree', 'add', '--detach', BEFORE_WT, 'origin/main'], { stdio: 'inherit' })
}
const BEFORE_REV = git(BEFORE_WT, ['rev-parse', 'HEAD'])
const AFTER_REV = git(REPO, ['rev-parse', 'HEAD'])
if (!fs.existsSync(path.join(BEFORE_WT, 'dsh/plugins/sokonanoda-dsh/index.js'))) {
  throw new Error('baseline worktree has no plugin: ' + BEFORE_WT)
}

/* ------------------------------------------------------- isolated profiles */
fs.rmSync(CAP, { recursive: true, force: true })
fs.mkdirSync(CAP, { recursive: true })
const credSrc = path.join(os.homedir(), '.dsh/.credentials.yaml')
const credText = fs.readFileSync(credSrc, 'utf8')
const tokenMatch = credText.match(/^\s+MRA_RELAY_TOKEN:\s*(\S+)\s*$/m)
if (tokenMatch === null) throw new Error('MRA_RELAY_TOKEN missing from ' + credSrc)
const relayToken = tokenMatch[1]

/* One chat model config for session creation (same provider as the owner's
 * profile); the proof turns themselves are answered by the local engine. */
const PROFILE_PATCH = `- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      opencode-go-pool:
        displayName: OpenCode Go 统一账号池
        apiKeyEnv: MRA_RELAY_TOKEN
        api: openai-completions
        baseURL: http://127.0.0.1:8790/v1
        reasoning: high
        headers:
          x-opencode-session: dsh-penglingwei
        models:
          - id: deepseek-v4.1-flash
            contextWindow: 1000000
            maxTokens: 384000
            compat:
              thinkingFormat: deepseek
              maxTokensField: max_tokens
              requiresReasoningContentOnAssistantMessages: true
            reasoningEfforts:
              off: null
              low: low
              high: high
              max: max

- id: agent-default-model
  name: '@deepseek-ai/dsh-agent-default-model'
  config:
    provider: opencode-go-pool
    model: deepseek-v4.1-flash
    reasoningEffort: max

- id: locale
  name: '@deepseek-ai/dsh-client-locale'
  config:
    preference: zh
`

const kernel = process.env.SOKONANODA_BIN || path.join(REPO, 'target/debug/sokonanoda')
const hasKernel = fs.existsSync(kernel)
if (!hasKernel) {
  console.warn('warning: no repo-built kernel at ' + kernel + '; scripts/soko falls back to its cache')
}

const servers = []
const browserProcs = []
process.on('exit', () => {
  for (const child of browserProcs) { try { child.kill('SIGKILL') } catch { /* gone */ } }
  for (const child of servers) { try { child.kill('SIGKILL') } catch { /* gone */ } }
})

function prepareHome(side, worktree) {
  const home = path.join(CAP, `home-${side}`)
  const data = path.join(CAP, `data-${side}`)
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(data, { recursive: true })
  fs.copyFileSync(credSrc, path.join(home, '.credentials.yaml'))
  fs.chmodSync(path.join(home, '.credentials.yaml'), 0o600)
  const env = { ...process.env, DSH_HOME: home }
  execFileSync(DSH_BIN, ['plugin', '--profile', 'web', 'add', path.join(worktree, 'dsh/plugins/sokonanoda-dsh')], { env, stdio: 'pipe' })
  fs.writeFileSync(path.join(home, 'profiles/web/cordis.patch.yml'), PROFILE_PATCH, 'utf8')
  return { home, data }
}

async function startServer(side, worktree, home, data, port) {
  const logPath = path.join(CAP, `${side}-server.log`)
  const out = fs.openSync(logPath, 'w')
  const env = {
    ...process.env,
    DSH_HOME: home,
    SOKO_DSH_DATA: data,
    MRA_RELAY_TOKEN: relayToken,
    LANG: 'zh_CN.UTF-8',
  }
  if (hasKernel) env.SOKONANODA_BIN = kernel
  const child = spawn(DSH_BIN, ['--profile', 'web', '--no-open', '--port', String(port)], {
    cwd: worktree, env, stdio: ['ignore', out, out],
  })
  servers.push(child)
  let log = ''
  const re = new RegExp(`http://127\\.0\\.0\\.1:${port}/\\?token=([A-Za-z0-9_-]+)`)
  for (let i = 0; i < 120; i += 1) {
    log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : ''
    const match = log.match(re)
    if (match !== null) return { child, url: `http://127.0.0.1:${port}/?token=${match[1]}`, logPath }
    if (child.exitCode !== null) throw new Error(`dsh web (${side}) exited: ` + log)
    await sleep(250)
  }
  throw new Error(`dsh web (${side}) did not print its token URL: ` + log)
}

/* -------------------------------------------------------------- CDP client */
function launchBrowser(side) {
  const dir = path.join(CAP, `chrome-${side}`)
  fs.mkdirSync(dir, { recursive: true })
  const chrome = spawn(CHROME, [
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${dir}`, '--no-first-run', '--disable-gpu',
    '--hide-scrollbars', '--force-device-scale-factor=1', '--window-size=1440,1000', '--lang=zh-CN', 'about:blank',
  ], { stdio: 'ignore' })
  browserProcs.push(chrome)
  return chrome
}

async function connectChrome() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json()
      const page = list.find((entry) => entry.type === 'page')
      if (page !== undefined) {
        const ws = new WebSocket(page.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
        return ws
      }
    } catch { /* retry */ }
    await sleep(150)
  }
  throw new Error('chrome CDP did not come up')
}

function makeDriver(ws) {
  const pending = new Map()
  const eventWaiters = []
  let nextId = 1
  ws.onmessage = (event) => {
    const message = JSON.parse(String(event.data))
    if (message.id !== undefined) {
      const entry = pending.get(message.id)
      if (entry === undefined) return
      pending.delete(message.id)
      if (message.error !== undefined) entry.reject(new Error(JSON.stringify(message.error)))
      else entry.resolve(message.result)
      return
    }
    for (let index = eventWaiters.length - 1; index >= 0; index -= 1) {
      if (eventWaiters[index].method === message.method) {
        eventWaiters.splice(index, 1)[0].resolve(message.params)
      }
    }
  }
  const send = (method, params = {}) => {
    const id = nextId++
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }
  const once = (method, timeoutMs = 20000) => new Promise((resolve, reject) => {
    const waiter = { method, resolve }
    eventWaiters.push(waiter)
    setTimeout(() => {
      const index = eventWaiters.indexOf(waiter)
      if (index >= 0) { eventWaiters.splice(index, 1); reject(new Error('timeout waiting ' + method)) }
    }, timeoutMs)
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true })
    if (result.exceptionDetails !== undefined) {
      throw new Error('evaluate failed: ' + JSON.stringify(result.exceptionDetails.exception?.description || result.exceptionDetails.text))
    }
    return result.result.value
  }
  const navigate = async (url) => {
    const loaded = once('Page.loadEventFired')
    await send('Page.navigate', { url })
    await loaded
    await sleep(500)
    await evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true')
    await sleep(200)
  }
  const shot = async (name) => {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    fs.writeFileSync(path.join(DIR, name), Buffer.from(result.data, 'base64'))
  }
  const key = async (keyName) => {
    const vk = keyName === 'Enter' ? 13 : 0
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: keyName, code: keyName, windowsVirtualKeyCode: vk })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: keyName, code: keyName, windowsVirtualKeyCode: vk })
  }
  const waitFor = async (expression, timeoutMs = 20000) => {
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      if (await evaluate(expression) === true) return Date.now() - started
      await sleep(200)
    }
    return -1
  }
  return { send, evaluate, navigate, shot, key, waitFor }
}

/* ------------------------------------------------------------------ reads */
const READ_CARD = `(() => {
  const fences = [...document.querySelectorAll('.dslc-fence')];
  const fence = fences[0] || null;
  if (fence === null) return { fenceCount: 0, tail: document.body.innerText.slice(-500) };
  const emojiRe = /[\\u{1F300}-\\u{1FAFF}\\u{2600}-\\u{27BF}]/gu;
  const buttons = [...fence.querySelectorAll('button')].map((b) => ({
    action: b.getAttribute('data-action') || '',
    text: b.innerText.trim(),
    svgs: b.querySelectorAll('svg').length,
    disabled: b.disabled === true,
    title: b.title || '',
  }));
  return {
    fenceCount: fences.length,
    cardText: fence.innerText,
    headings: [...fence.querySelectorAll('.dslc-heading')].map((x) => x.innerText),
    glosses: [...fence.querySelectorAll('.dslc-plain')].map((x) => x.innerText),
    buttons,
    svgCount: fence.querySelectorAll('svg').length,
    emoji: (fence.innerText.match(emojiRe) || []).join(''),
    viewport: { width: window.innerWidth, height: window.innerHeight },
    theme: (document.documentElement.dataset.theme || document.body.dataset.theme || ''),
    locale: document.documentElement.lang || navigator.language,
    sessionTitle: (document.querySelector('header') || {}).innerText || '',
    path: location.pathname,
  };
})()`

const READ_HINT = `(() => {
  const fences = [...document.querySelectorAll('.dslc-fence')];
  const fence = fences[fences.length - 1] || null;
  if (fence === null) return { fenceCount: 0 };
  return {
    fenceCount: fences.length,
    hintCardText: fence.innerText,
    hintBlocks: [...fence.querySelectorAll('.dslc-proof-hints')].map((x) => x.innerText),
    headings: [...fence.querySelectorAll('.dslc-heading')].map((x) => x.innerText),
    statuses: [...fence.querySelectorAll('[data-status]')].map((x) => x.getAttribute('data-status') + ':' + x.innerText),
    buttons: [...fence.querySelectorAll('button')].map((b) => b.getAttribute('data-action') || ''),
  };
})()`

/* ------------------------------------------------------------- scenario */
const COMPOSER = `document.querySelector('[contenteditable="true"][role="textbox"]')`

async function dismissDialogs(d) {
  for (let i = 0; i < 6; i += 1) {
    const clicked = await d.evaluate(`(() => {
      for (const btn of [...document.querySelectorAll('button')]) {
        const t = (btn.innerText || '').trim();
        if (['继续', 'Continue', '知道了', '开始使用', 'Get started'].includes(t)) { btn.click(); return t; }
      }
      return null;
    })()`)
    if (clicked === null) break
    await sleep(700)
  }
}

async function sendText(d, text) {
  await d.evaluate(`(() => { const el = ${COMPOSER}; if (!el) return false; el.focus(); el.click(); return true })()`)
  await sleep(250)
  await d.send('Input.insertText', { text })
  await sleep(300)
  await d.key('Enter')
}

async function captureSide(side, url, dataDir) {
  const browser = launchBrowser(side)
  try {
  const ws = await connectChrome()
  const d = makeDriver(ws)
  await d.send('Page.enable')
  await d.send('Runtime.enable')
  await d.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
  await d.navigate(url)
  await sleep(800)
  await dismissDialogs(d)

  /* 1) enable the local fast path for this session */
  await sendText(d, '/sokonanoda-fast-think on')
  const sessionsFile = path.join(dataDir, 'sessions.json')
  let enabled = false
  for (let i = 0; i < 150; i += 1) {
    if (fs.existsSync(sessionsFile) && /:\s*true/.test(fs.readFileSync(sessionsFile, 'utf8'))) { enabled = true; break }
    await sleep(200)
  }
  if (!enabled) throw new Error(`${side}: fast-think session never enabled; page=` + (await d.evaluate('document.body.innerText')).slice(-400))
  // the first send creates the session; wait until the chat view is mounted
  await d.waitFor(`document.body.innerText.includes('轨迹')`, 15000)
  await sleep(1800)

  /* 2) ask for the same proof exercise with a leaked-hint title */
  await sendText(d, '证明题 ' + EXERCISE)
  let fenceWait = await d.waitFor(`document.querySelectorAll('.dslc-fence').length > 0`, 25000)
  if (fenceWait < 0) {
    // one retry for a lost first message on a freshly created session
    await sendText(d, '证明题 ' + EXERCISE)
    fenceWait = await d.waitFor(`document.querySelectorAll('.dslc-fence').length > 0`, 30000)
  }
  if (fenceWait < 0) {
    throw new Error(`${side}: proof card never rendered; tail=` + (await d.evaluate('document.body.innerText')).slice(-800))
  }
  await sleep(1200)
  await d.evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true')
  await sleep(300)
  const card = await d.evaluate(READ_CARD)
  await d.shot(`${side}-proof-card.png`)

  let hint = null
  if (side === 'after') {
    const clicked = await d.evaluate(`(() => { const b = document.querySelector('.dslc-fence [data-action="proof-hint"]'); if (!b) return false; b.click(); return true })()`)
    if (!clicked) throw new Error('after: proof-hint button not found')
    const hintWait = await d.waitFor(`document.querySelectorAll('.dslc-fence').length >= 2`, 30000)
    if (hintWait < 0) throw new Error('after: hint card never rendered')
    await sleep(900)
    await d.evaluate(`(() => { const fs = [...document.querySelectorAll('.dslc-fence')]; const last = fs[fs.length - 1]; if (last) last.scrollIntoView({ block: 'center' }); return true })()`)
    await sleep(350)
    hint = await d.evaluate(READ_HINT)
    await d.shot('after-hint.png')
  }
  return { card, hint }
  } finally {
    try { browser.kill('SIGKILL') } catch { /* gone */ }
    // let the CDP port and child processes drain before the next side
    await sleep(1200)
  }
}

/* ------------------------------------------------------------------ run */
const beforeInfo = prepareHome('before', BEFORE_WT)
const afterInfo = prepareHome('after', REPO)
const beforeServer = await startServer('before', BEFORE_WT, beforeInfo.home, beforeInfo.data, PORT_BEFORE)
const afterServer = await startServer('after', REPO, afterInfo.home, afterInfo.data, PORT_AFTER)

let beforeResult = null
let afterResult = null
try {
  beforeResult = await captureSide('before', beforeServer.url, beforeInfo.data)
  afterResult = await captureSide('after', afterServer.url, afterInfo.data)
} finally {
  for (const child of browserProcs) { try { child.kill('SIGKILL') } catch { /* gone */ } }
}

/* ------------------------------------------------------------- assertions */
const b = beforeResult.card
const a = afterResult.card
const h = afterResult.hint

check('before card rendered', b.fenceCount >= 1)
check('after card rendered', a.fenceCount >= 1)
check('before card leaks 思路', String(b.cardText).includes('思路'), (b.cardText || '').slice(0, 120))
check('before card leaks 关键件', String(b.cardText).includes('关键件'))
check('before card leaks the hint body', String(b.cardText).includes('把假设当函数作用'))
check('before title leaks 思路', (b.headings || []).some((t) => t.includes('思路')), b.headings)
check('before gloss paragraph present', (b.glosses || []).length >= 1)
check('before buttons include 跳过', (b.buttons || []).some((x) => x.action === 'proof-skip'), b.buttons)
check('before buttons carry no inline svg', (b.buttons || []).every((x) => x.svgs === 0), b.buttons)
check('before buttons use emoji', (b.buttons || []).some((x) => ['✅', '💡', '⏭️', '🔄', '↩️'].some((e) => x.text.includes(e))), b.buttons)
check('before card contains emoji', String(b.emoji).length > 0, b.emoji)

check('after card does not leak 思路', !String(a.cardText).includes('思路'), (a.cardText || '').slice(0, 120))
check('after card does not leak 关键件', !String(a.cardText).includes('关键件'))
check('after card does not leak the hint body', !String(a.cardText).includes('把假设当函数作用'))
check('after title is the clean first sentence', (a.headings || [])[0] === '见证提取（¬ (∀x, ¬ P x) ⇒ ∃x, P x）', a.headings)
check('after gloss paragraph absent', (a.glosses || []).length === 0, a.glosses)
check('after buttons are submit/hint/swap', JSON.stringify((a.buttons || []).map((x) => x.action)) === JSON.stringify(['proof-submit', 'proof-hint', 'proof-swap']), (a.buttons || []).map((x) => x.action))
check('after 跳过 button absent', !(a.buttons || []).some((x) => x.action === 'proof-skip'))
check('after buttons each carry one inline svg', (a.buttons || []).length === 3 && (a.buttons || []).every((x) => x.svgs === 1), (a.buttons || []).map((x) => ({ a: x.action, s: x.svgs })))
check('after card contains no emoji', String(a.emoji) === '', a.emoji)

check('after hint card rendered', h !== null && h.fenceCount >= 2, h && h.fenceCount)
check('after hint shows the hint text only after clicking 提示', h !== null && String(h.hintCardText).includes('思路') && String(h.hintCardText).includes('关键件'), h && String(h.hintCardText || '').slice(0, 120))

const meta = {
  capturedAt: new Date().toISOString(),
  dshVersion: execFileSync(DSH_BIN, ['--version'], { encoding: 'utf8' }).trim(),
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  kernel: hasKernel ? kernel : null,
  exercise: EXERCISE,
  viewport: { width: 1440, height: 1000 },
  locale: 'zh-CN',
  theme: 'light (default)',
  beforeRevision: BEFORE_REV,
  afterRevision: AFTER_REV,
}

function writeVerify(side, payload) {
  fs.writeFileSync(path.join(DIR, `${side}-verify.json`), JSON.stringify({
    ...meta,
    side,
    revision: side === 'before' ? BEFORE_REV : AFTER_REV,
    readings: payload,
    checks: Object.fromEntries(CHECK_LABELS.map((label) => [label, !failures.some((f) => f.startsWith(label))])),
    failures: failures.filter((f) => f.startsWith(side === 'before' ? 'before' : 'after') || f.startsWith('after hint')),
  }, null, 2) + '\n', 'utf8')
}

const CHECK_LABELS = [
    'before card rendered', 'after card rendered',
    'before card leaks 思路', 'before card leaks 关键件', 'before card leaks the hint body',
    'before title leaks 思路', 'before gloss paragraph present', 'before buttons include 跳过',
    'before buttons carry no inline svg', 'before buttons use emoji', 'before card contains emoji',
    'after card does not leak 思路', 'after card does not leak 关键件', 'after card does not leak the hint body',
    'after title is the clean first sentence', 'after gloss paragraph absent',
    'after buttons are submit/hint/swap', 'after 跳过 button absent',
    'after buttons each carry one inline svg', 'after card contains no emoji',
    'after hint card rendered', 'after hint shows the hint text only after clicking 提示',
]

writeVerify('before', { card: beforeResult.card })
writeVerify('after', { card: afterResult.card, hint: afterResult.hint })

for (const label of CHECK_LABELS) {
  const failed = failures.some((f) => f.startsWith(label))
  console.log(`${failed ? '✗' : '✓'} ${label}${failed ? ' :: ' + failures.filter((f) => f.startsWith(label)).join('; ') : ''}`)
}
console.log(`\n${failures.length === 0 ? 'ALL CHECKS PASSED' : failures.length + ' CHECK(S) FAILED'}`)
console.log(`Before revision: ${BEFORE_REV}`)
console.log(`After  revision: ${AFTER_REV}`)
process.exit(failures.length === 0 ? 0 : 1)
