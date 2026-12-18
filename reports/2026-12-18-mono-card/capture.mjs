/**
 * #339 Before/After real-application evidence capture: 精简 i11-mono 知识卡.
 *
 * Starts two isolated DSH Web instances (separate DSH_HOME + SOKO_DSH_DATA,
 * ports 3989/3990, CDP 9369/9370) on the same machine and drives each with
 * headless Chrome over CDP through the same learner actions:
 *
 *   seed quiz state: sequential, issued_qid=I.11.mono-3
 *   /sokonanoda-fast-think on
 *   开始做题                                  # re-shows the issued choice card
 *   click the 给点提示 (skip) row             # explain → knowledge card i11-mono
 *   wait for the knowledge card               # Before: 9-theorem code + old sections
 *                                             # After: Monotone/OrderReflecting + orderIso_isSup
 *                                             #        + 三条假设各管什么 / 反例 / 证明路线
 *   read card dome + screenshot (top + full card)
 *
 *   Before = origin/main baseline worktree 07221604 (detached at BEFORE_REV)
 *   After  = this worktree at the #339 PR head (see after-verify.json)
 *
 * The cards are real DSH Web renders (no mockup); DOM readings, engine state and
 * screenshots come from the same run and are written next to this script:
 *   before-verify.json / after-verify.json
 *   before-knowledge-card-top.png / after-knowledge-card-top.png
 *   before-knowledge-card-full.png / after-knowledge-card-full.png
 *
 *   node reports/2026-12-18-mono-card/capture.mjs
 *
 * Env overrides:
 *   PR339_BEFORE_WT  baseline worktree (default /tmp/pr339-before-wt; created
 *                    detached at BEFORE_REV when missing)
 *   PR339_AFTER_WT   worktree under test (default: this repository)
 *   PR339_CAP        scratch dir for isolated homes/servers (default /tmp/pr339cap)
 *   PR339_SIDES      both (default) | before | after
 *   CHROME           headless Chrome binary
 *   DSH_BIN          dsh executable (default: `dsh` from PATH)
 *   SOKONANODA_BIN   kernel binary handed to the isolated DSH instances
 */
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(DIR, '../..')
const BEFORE_REV = '07221604a6cc68dbc4e426687512bb36b58a8556'
const BEFORE_WT = process.env.PR339_BEFORE_WT || '/tmp/pr339-before-wt'
const AFTER_WT = process.env.PR339_AFTER_WT || REPO
const CAP = process.env.PR339_CAP || '/tmp/pr339cap'
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const SIDES = process.env.PR339_SIDES || 'both'
if (!['both', 'before', 'after'].includes(SIDES)) throw new Error('PR339_SIDES must be both|before|after: ' + SIDES)
const RUN_BEFORE = SIDES !== 'after'
const RUN_AFTER = SIDES !== 'before'
const PORT_BEFORE = 3989
const PORT_AFTER = 3990
const CDP_BEFORE = 9369
const CDP_AFTER = 9370
const CHOICE_QID = 'I.11.mono-3'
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
if (RUN_BEFORE && !fs.existsSync(BEFORE_WT)) {
  fs.mkdirSync(path.dirname(BEFORE_WT), { recursive: true })
  execFileSync('git', ['-C', REPO, 'worktree', 'add', '--detach', BEFORE_WT, BEFORE_REV], { stdio: 'inherit' })
}
if (RUN_BEFORE) {
  const actual = git(BEFORE_WT, ['rev-parse', 'HEAD'])
  if (actual !== BEFORE_REV) throw new Error(`baseline worktree must be at ${BEFORE_REV}, got ${actual}`)
}
const AFTER_REV = RUN_AFTER ? git(AFTER_WT, ['rev-parse', 'HEAD']) : ''
if (RUN_AFTER && !fs.existsSync(path.join(AFTER_WT, 'dsh/plugins/sokonanoda-dsh/index.js'))) {
  throw new Error('after worktree has no plugin: ' + AFTER_WT)
}
if (RUN_BEFORE && !fs.existsSync(path.join(BEFORE_WT, 'dsh/plugins/sokonanoda-dsh/index.js'))) {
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
const kernel = process.env.SOKONANODA_BIN || path.join(AFTER_WT, 'target/debug/sokonanoda')
const hasKernel = fs.existsSync(kernel)
if (!hasKernel) console.warn('warning: no kernel at ' + kernel + '; scripts/soko falls back to its cache')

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
  const env = { ...process.env, DSH_HOME: home, SOKO_DSH_DATA: data, MRA_RELAY_TOKEN: relayToken, LANG: 'zh_CN.UTF-8' }
  if (hasKernel) env.SOKONANODA_BIN = kernel
  const child = spawn(DSH_BIN, ['--profile', 'web', '--no-open', '--port', String(port)], { cwd: worktree, env, stdio: ['ignore', out, out] })
  servers.push(child)
  let log = ''
  const re = new RegExp(`http://127\\.0\\.0\\.1:${port}/\\?token=([A-Za-z0-9_-]+)`)
  for (let i = 0; i < 160; i += 1) {
    log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : ''
    const match = log.match(re)
    if (match !== null) return { child, url: `http://127.0.0.1:${port}/?token=${match[1]}`, logPath }
    if (child.exitCode !== null) throw new Error(`dsh web (${side}) exited: ` + log)
    await sleep(250)
  }
  throw new Error(`dsh web (${side}) did not print its token URL: ` + log)
}

/* -------------------------------------------------------------- CDP client */
function launchBrowser(side, cdpPort) {
  const dir = path.join(CAP, `chrome-${side}`)
  fs.mkdirSync(dir, { recursive: true })
  const chrome = spawn(CHROME, [
    `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${dir}`, '--no-first-run', '--disable-gpu',
    '--hide-scrollbars', '--force-device-scale-factor=1', '--window-size=1440,1000', '--lang=zh-CN', 'about:blank',
  ], { stdio: 'ignore' })
  browserProcs.push(chrome)
  return chrome
}

async function connectChrome(cdpPort) {
  for (let i = 0; i < 120; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()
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
const READ_CHOICE = `(() => {
  const fences = [...document.querySelectorAll('.dslc-fence')];
  const fence = fences[0] || null;
  if (fence === null) return { fenceCount: 0, tail: document.body.innerText.slice(-500) };
  return {
    fenceCount: fences.length,
    kind: fence.getAttribute('data-learn-card-fence') || '',
    code: (fence.querySelector('.dslc-code-line') || {}).innerText || '',
    cardText: fence.innerText,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    locale: document.documentElement.lang || navigator.language,
  };
})()`

const READ_CARD = `(() => {
  const fences = [...document.querySelectorAll('.dslc-fence')];
  const fence = fences[fences.length - 1] || null;
  if (fence === null) return { fenceCount: 0 };
  const sections = [...fence.querySelectorAll('.dslc-section')].map((s) => ({
    heading: ((s.querySelector('.dslc-sheading') || {}).innerText || '').trim(),
    text: [...s.querySelectorAll('.dslc-ptext')].map((p) => p.innerText.trim()).join('\\n'),
    items: [...s.querySelectorAll('.dslc-slist li')].map((li) => li.innerText.trim()),
  }));
  const fenceRect = fence.getBoundingClientRect();
  return {
    fenceCount: fences.length,
    kind: fence.getAttribute('data-learn-card-fence') || '',
    idLine: ((fence.querySelector('.dslc-code-line') || {}).innerText || '').trim(),
    title: ((fence.querySelector('.dslc-heading') || {}).innerText || '').trim(),
    summary: ((fence.querySelector('.dslc-summary') || {}).innerText || '').trim(),
    definition: ((fence.querySelector('pre.dslc-def') || {}).innerText || '').trim(),
    sections,
    demoCount: fence.querySelectorAll('figure.dslc-demo').length,
    source: ((fence.querySelector('.dslc-source') || {}).innerText || '').trim(),
    cardText: fence.innerText,
    rect: { top: Math.round(fenceRect.top), bottom: Math.round(fenceRect.bottom), height: Math.round(fenceRect.height) },
    viewport: { width: window.innerWidth, height: window.innerHeight },
  };
})()`

const SCROLL_CARD_TOP = `(() => {
  const fences = [...document.querySelectorAll('.dslc-fence')];
  const card = fences[fences.length - 1];
  if (!card) return false;
  card.scrollIntoView({ block: 'start' });
  let node = card.parentElement;
  while (node && node !== document.body) {
    const style = getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) {
      node.scrollTop = Math.max(0, card.offsetTop - node.offsetTop - 12);
      break;
    }
    node = node.parentElement;
  }
  return true;
})()`

/* ------------------------------------------------------------- scenario */
const COMPOSER = `document.querySelector('[contenteditable="true"][role="textbox"]')`

async function dismissDialogs(d) {
  const labels = ['继续', 'Continue', '知道了', '开始使用', 'Get started', '我知道了']
  for (let i = 0; i < 12; i += 1) {
    const state = await d.evaluate(`(() => {
      const buttons = [...document.querySelectorAll('button')].filter((btn) => btn.offsetParent !== null);
      const hits = buttons.filter((btn) => {
        const t = (btn.innerText || '').trim();
        return ${JSON.stringify(labels)}.some((label) => t === label || t.includes(label));
      });
      for (const btn of hits) btn.click();
      const overlay = /预览版说明|探索未至之境/.test(document.body.innerText || '');
      return { clicked: hits.map((b) => (b.innerText || '').trim()), overlay, buttons: buttons.length };
    })()`)
    if (state.clicked.length === 0 && state.overlay === false && state.buttons > 0) break
    await sleep(900)
  }
}

async function sendText(d, text) {
  await d.evaluate(`(() => { const el = ${COMPOSER}; if (!el) return false; el.focus(); el.click(); return true })()`)
  await sleep(250)
  await d.send('Input.insertText', { text })
  await sleep(300)
  await d.key('Enter')
}

function readQuizState(dataDir) {
  try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'quiz/default.json'), 'utf8')) } catch { return null }
}

function seedQuizState(dataDir) {
  const quizDir = path.join(dataDir, 'quiz')
  fs.mkdirSync(quizDir, { recursive: true })
  const state = {
    version: 1,
    session: '',
    order_mode: 'sequential',
    issued_qid: CHOICE_QID,
    issued_code: null,
    history: [],
    flow: { served: 0, lastExercise: 0 },
    issued_proof: null,
    proof_body: [],
    proof_done: {},
    proof_skipped: [],
  }
  fs.writeFileSync(path.join(quizDir, 'default.json'), JSON.stringify(state, null, 2) + '\n')
}

async function captureSide(side, url, dataDir) {
  const browser = launchBrowser(side, side === 'before' ? CDP_BEFORE : CDP_AFTER)
  try {
    const ws = await connectChrome(side === 'before' ? CDP_BEFORE : CDP_AFTER)
    const d = makeDriver(ws)
    await d.send('Page.enable')
    await d.send('Runtime.enable')
    await d.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
    await d.navigate(url)
    await sleep(1200)
    await d.waitFor(`document.body.innerText.includes('继续') || document.body.innerText.includes('预览版说明') || document.querySelector('[contenteditable="true"][role="textbox"]') !== null`, 20000)
    await dismissDialogs(d)
    await sleep(800)

    /* 1) enable the local fast path for this session */
    await sendText(d, '/sokonanoda-fast-think on')
    const sessionsFile = path.join(dataDir, 'sessions.json')
    let enabled = false
    for (let i = 0; i < 150; i += 1) {
      if (fs.existsSync(sessionsFile) && /:\s*true/.test(fs.readFileSync(sessionsFile, 'utf8'))) { enabled = true; break }
      if (i === 30) await sendText(d, '/sokonanoda-fast-think on')
      await sleep(200)
    }
    if (!enabled) throw new Error(`${side}: fast-think session never enabled; page=` + (await d.evaluate('document.body.innerText')).slice(-400))
    await d.waitFor(`document.body.innerText.includes('轨迹')`, 15000)
    await sleep(1600)

    /* 2) re-show the issued choice question from the seeded engine state */
    await sendText(d, '开始做题')
    let fenceWait = await d.waitFor(`document.querySelectorAll('.dslc-fence').length > 0`, 25000)
    if (fenceWait < 0) {
      await sendText(d, '开始做题')
      fenceWait = await d.waitFor(`document.querySelectorAll('.dslc-fence').length > 0`, 30000)
    }
    if (fenceWait < 0) throw new Error(`${side}: choice card never rendered; tail=` + (await d.evaluate('document.body.innerText')).slice(-800))
    await sleep(1200)
    await d.evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true')
    await sleep(300)
    const choice = await d.evaluate(READ_CHOICE)
    const stateBefore = readQuizState(dataDir)

    /* 3) real click on the hint row → knowledge card i11-mono */
    const clicked = await d.evaluate(`(() => { const b = document.querySelector('.dslc-fence .dslc-opt-skip'); if (!b) return false; b.click(); return true })()`)
    if (!clicked) throw new Error(`${side}: hint row not found`)
    const hintWait = await d.waitFor(`(() => { const fs = [...document.querySelectorAll('.dslc-fence')]; if (fs.length < 2) return false; return fs[fs.length - 1].getAttribute('data-learn-card-fence') === 'knowledge' })()`, 30000)
    if (hintWait < 0) throw new Error(`${side}: knowledge card never rendered; tail=` + (await d.evaluate('document.body.innerText')).slice(-800))
    await sleep(1000)
    await d.evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true')
    await sleep(300)

    /* 3a) top-of-card screenshot at the standard 1440x1000 viewport */
    await d.evaluate(SCROLL_CARD_TOP)
    await sleep(400)
    const top = await d.evaluate(READ_CARD)
    await d.shot(`${side}-knowledge-card-top.png`)

    /* 3b) full-card screenshot: grow the viewport so the entire real card fits */
    const needed = Math.min(Math.max(1000, top.rect.height + 480), 4200)
    await d.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: needed, deviceScaleFactor: 1, mobile: false })
    await sleep(600)
    await d.evaluate(SCROLL_CARD_TOP)
    await sleep(400)
    const full = await d.evaluate(READ_CARD)
    await d.shot(`${side}-knowledge-card-full.png`)
    const stateAfter = readQuizState(dataDir)
    return { choice, stateBefore, top, full, stateAfter }
  } finally {
    try { browser.kill('SIGKILL') } catch { /* gone */ }
    await sleep(1200)
  }
}

/* ------------------------------------------------------------------ run */
const beforeInfo = RUN_BEFORE ? prepareHome('before', BEFORE_WT) : null
const afterInfo = RUN_AFTER ? prepareHome('after', AFTER_WT) : null
if (beforeInfo !== null) seedQuizState(beforeInfo.data)
if (afterInfo !== null) seedQuizState(afterInfo.data)
const beforeServer = beforeInfo === null ? null : await startServer('before', BEFORE_WT, beforeInfo.home, beforeInfo.data, PORT_BEFORE)
const afterServer = afterInfo === null ? null : await startServer('after', AFTER_WT, afterInfo.home, afterInfo.data, PORT_AFTER)

let beforeResult = null
let afterResult = null
try {
  if (beforeServer !== null) beforeResult = await captureSide('before', beforeServer.url, beforeInfo.data)
  if (afterServer !== null) afterResult = await captureSide('after', afterServer.url, afterInfo.data)
} finally {
  for (const child of browserProcs) { try { child.kill('SIGKILL') } catch { /* gone */ } }
}

/* ------------------------------------------------------------- assertions */
const beforeChoice = beforeResult?.choice || {}
const beforeCard = beforeResult?.full || {}
const beforeTop = beforeResult?.top || {}
const afterChoice = afterResult?.choice || {}
const afterCard = afterResult?.full || {}
const afterTop = afterResult?.top || {}
const stateAfter = afterResult?.stateAfter || {}

const headingsOf = (card) => (card.sections || []).map((s) => s.heading)

if (RUN_BEFORE) {
  check('before choice card rendered', beforeChoice.fenceCount >= 1 && beforeChoice.kind === 'question', { fenceCount: beforeChoice.fenceCount, kind: beforeChoice.kind })
  check('before choice card is the seeded I.11.mono-3', String(beforeChoice.code).includes(CHOICE_QID), beforeChoice.code)
  check('before hint card is knowledge i11-mono', beforeCard.kind === 'knowledge' && String(beforeCard.idLine).includes('i11-mono'), { kind: beforeCard.kind, idLine: beforeCard.idLine })
  check('before code block still carries the old 7-theorem dump',
    ['monotone_apply', 'reflecting_apply', 'monotone_comp', 'monotone_const', 'orderReflecting_comp', 'orderIso_upper_bound_pullback', 'orderIso_isSup']
      .every((name) => String(beforeCard.definition).includes(name)),
    beforeCard.definition?.slice(0, 200))
  check('before sections are the old 6 (复合 / 保上确界的三条假设 / 为什么需要满射 / 怎么用)',
    JSON.stringify(headingsOf(beforeCard)) === JSON.stringify(['单调与反射', '复合', '保上确界的三条假设', '为什么需要满射', '常见误区', '怎么用']),
    headingsOf(beforeCard))
  check('before has no 三条假设各管什么 / 为什么单调一条不够 sections',
    !String(beforeCard.cardText).includes('三条假设各管什么') && !String(beforeCard.cardText).includes('为什么单调一条不够'))
  check('before source points at unit31:68 / :93 / :158 / :174',
    String(beforeCard.source).includes(':68') && String(beforeCard.source).includes(':174'), beforeCard.source)
  check('before state still has issued_qid=I.11.mono-3', beforeResult?.stateBefore?.issued_qid === CHOICE_QID, beforeResult?.stateBefore?.issued_qid)
}

if (RUN_AFTER) {
  check('after choice card rendered', afterChoice.fenceCount >= 1 && afterChoice.kind === 'question', { fenceCount: afterChoice.fenceCount, kind: afterChoice.kind })
  check('after choice card is the seeded I.11.mono-3', String(afterChoice.code).includes(CHOICE_QID), afterChoice.code)
  check('after hint card is knowledge i11-mono', afterCard.kind === 'knowledge' && String(afterCard.idLine).includes('i11-mono'), { kind: afterCard.kind, idLine: afterCard.idLine })
  check('after title + oneLiner still rendered',
    afterCard.title === '单调、序反射与保上确界' && afterCard.summary === '单调把界送到像上，序反射把界拉回来；满射补齐最小性需要的原像。',
    { title: afterCard.title, summary: afterCard.summary })
  check('after code block keeps only Monotone, OrderReflecting and orderIso_isSup',
    String(afterCard.definition).includes('def Monotone') && String(afterCard.definition).includes('def OrderReflecting') && String(afterCard.definition).includes('theorem orderIso_isSup')
      && !['monotone_apply', 'reflecting_apply', 'monotone_comp', 'monotone_const', 'orderReflecting_comp', 'monotone_upper_bound', 'orderIso_upper_bound_pullback'].some((name) => new RegExp(`(theorem|def) ${name}`).test(String(afterCard.definition))),
    afterCard.definition?.slice(0, 300))
  check('after renders the five new sections in order',
    JSON.stringify(headingsOf(afterCard)) === JSON.stringify(['单调与反射', '三条假设各管什么', '为什么单调一条不够', '证明路线', '常见误区']),
    headingsOf(afterCard))
  const roleItems = afterCard.sections?.[1]?.items || []
  check('三条假设各管什么 has 3 items: 单调 / 满射 / 序反射',
    roleItems.length === 3 && roleItems[0].includes('单调') && roleItems[1].includes('满射') && roleItems[2].includes('序反射'), roleItems)
  check('单调 item gives upper-bound half + final b ≤ a0 → f b ≤ f a0',
    roleItems[0]?.includes('上界那一半') && roleItems[0]?.includes('b ≤ a0') && roleItems[0]?.includes('f b ≤ f a0'), roleItems[0])
  check('满射 item pulls c back to a0 and explains why',
    roleItems[1]?.includes('f a0 = c') && roleItems[1]?.includes('不在像里'), roleItems[1])
  check('序反射 item turns f a ≤ f a0 into a ≤ a0 then b minimality',
    roleItems[2]?.includes('f a ≤ f a0') && roleItems[2]?.includes('a ≤ a0') && roleItems[2]?.includes('b ≤ a0'), roleItems[2])
  check('为什么单调一条不够 section carries the (ℚ, ≤) step-function counterexample',
    String(afterCard.sections?.[2]?.text).includes('(ℚ, ≤)') && String(afterCard.sections?.[2]?.text).includes('f q = 0') && String(afterCard.sections?.[2]?.text).includes('f q = 1') && String(afterCard.sections?.[2]?.text).includes('上确界是 0'),
    afterCard.sections?.[2]?.text)
  check('证明路线 lists monotone_upper_bound → 满射取 a0 → orderIso_upper_bound_pullback → b 最小 → 单调',
    (afterCard.sections?.[3]?.items || []).join(' ').includes('monotone_upper_bound') && (afterCard.sections?.[3]?.items || []).join(' ').includes('orderIso_upper_bound_pullback') && (afterCard.sections?.[3]?.items || []).join(' ').includes('f b ≤ f a0 = c'),
    afterCard.sections?.[3]?.items)
  const pitfalls = (afterCard.sections?.[4]?.items || []).join(' ')
  check('常见误区 covers OrderReflecting ≠ 反对称 and 满射只用来拉回 c',
    pitfalls.includes('OrderReflecting') && pitfalls.includes('反对称') && pitfalls.includes('满射要把') && pitfalls.includes('c'),
    afterCard.sections?.[4]?.items)
  check('after source points at orderIso_isSup:174 / monotone_upper_bound:93 / pullback:158 + lib/Order.sokonanoda:421 / :425',
    String(afterCard.source).includes('unit31-monotone.sokonanoda:174') && String(afterCard.source).includes(':93') && String(afterCard.source).includes(':158') && String(afterCard.source).includes('lib/Order.sokonanoda:421') && String(afterCard.source).includes(':425'),
    afterCard.source)
  check('after state still has issued_qid=I.11.mono-3', stateAfter.issued_qid === CHOICE_QID, stateAfter.issued_qid)
  check('after full card screenshot shows the whole card inside the viewport',
    afterCard.rect?.top >= 0 && afterCard.rect?.bottom <= afterCard.viewport.height - 60,
    { rect: afterCard.rect, viewport: afterCard.viewport })
  check('after card renders no demo figure (unchanged: i11-mono has no demo block)',
    afterCard.demoCount === 0 && beforeCard.demoCount === 0,
    { beforeDemo: beforeCard.demoCount, afterDemo: afterCard.demoCount })
  check('before card top screenshot is at the same 1440x1000 viewport as after',
    beforeTop.viewport?.width === 1440 && beforeTop.viewport?.height === 1000 && afterTop.viewport?.width === 1440 && afterTop.viewport?.height === 1000,
    { before: beforeTop.viewport, after: afterTop.viewport })
}

/* ------------------------------------------------------------ write reports */
for (const side of ['before', 'after']) {
  const result = side === 'before' ? beforeResult : afterResult
  if (result === null) continue
  const body = {
    side,
    revision: side === 'before' ? BEFORE_REV : AFTER_REV,
    capturedAt: new Date().toISOString(),
    question: CHOICE_QID,
    viewportTop: '1440x1000',
    viewportFull: `${result.full.viewport.width}x${result.full.viewport.height}`,
    htmlLang: result.choice.locale || '',
    choice: result.choice,
    card: result.full,
    stateBefore: result.stateBefore,
    stateAfter: result.stateAfter,
    failures,
  }
  fs.writeFileSync(path.join(DIR, `${side}-verify.json`), JSON.stringify(body, null, 2) + '\n', 'utf8')
}
console.log(JSON.stringify({
  before: { revision: BEFORE_REV, headings: headingsOf(beforeCard), codeBytes: String(beforeCard.definition || '').length, viewportFull: beforeResult ? beforeResult.full.viewport : null },
  after: { revision: AFTER_REV, headings: headingsOf(afterCard), codeBytes: String(afterCard.definition || '').length, viewportFull: afterResult ? afterResult.full.viewport : null },
  failures,
}, null, 2))
process.exit(failures.length === 0 ? 0 : 1)
