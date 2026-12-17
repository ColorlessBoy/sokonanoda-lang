/**
 * #316 Before/After real-application evidence capture: 进度编号统一 + 知识卡可选演示块.
 *
 * Starts two isolated DSH Web instances (separate DSH_HOME + SOKO_DSH_DATA,
 * ports 3987/3988, CDP 9358) on the same machine and drives each with headless
 * Chrome over CDP through the same learner actions:
 *
 *   seed quiz state: sequential, issued_qid=I.11.bounds-1
 *   /sokonanoda-fast-think on
 *   开始做题                                  # re-shows the issued choice card
 *   read choice card path line + screenshot   # Before: 三套计数 / After: 章 · 单元 · 第 x/y 题
 *   click the 给点提示 (skip) row             # explain → knowledge card i11-sup
 *   wait for the knowledge card               # Before: no demo / After: inline SVG demo
 *
 *   Before = origin/main baseline worktree e14ccbc4 (detached at BEFORE_REV)
 *   After  = this worktree at the #316 PR head (see after-verify.json)
 *
 * The cards are real DSH Web renders (no mockup); DOM readings, engine state and
 * screenshots come from the same run and are written next to this script:
 *   before-verify.json / after-verify.json
 *   before-choice-card.png / after-choice-card.png
 *   before-knowledge-card.png / after-knowledge-card.png
 *
 *   node reports/2026-12-17-port-leftover/capture.mjs
 *
 * Env overrides:
 *   PR316_BEFORE_WT  baseline worktree (default /tmp/pr316-before-wt; created
 *                    detached at BEFORE_REV when missing)
 *   PR316_AFTER_WT   worktree under test (default: this repository)
 *   PR316_CAP        scratch dir for isolated homes/servers (default /tmp/pr316cap)
 *   PR316_SIDES      both (default) | before | after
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
const BEFORE_REV = 'e14ccbc45b8ab0cb9a822cac170ee95bb44fe297'
const BEFORE_WT = process.env.PR316_BEFORE_WT || '/tmp/pr316-before-wt'
const AFTER_WT = process.env.PR316_AFTER_WT || REPO
const CAP = process.env.PR316_CAP || '/tmp/pr316cap'
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const SIDES = process.env.PR316_SIDES || 'both'
if (!['both', 'before', 'after'].includes(SIDES)) throw new Error('PR316_SIDES must be both|before|after: ' + SIDES)
const RUN_BEFORE = SIDES !== 'after'
const RUN_AFTER = SIDES !== 'before'
const PORT_BEFORE = 3987
const PORT_AFTER = 3988
const CDP_PORT = 9358
const CHOICE_QID = 'I.11.bounds-1'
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
  for (let i = 0; i < 120; i += 1) {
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
const READ_CHOICE = `(() => {
  const fences = [...document.querySelectorAll('.dslc-fence')];
  const fence = fences[0] || null;
  if (fence === null) return { fenceCount: 0, tail: document.body.innerText.slice(-500) };
  const pathLine = fence.querySelector('p.dslc-path-line');
  const style = pathLine === null ? null : getComputedStyle(pathLine);
  return {
    fenceCount: fences.length,
    kind: fence.getAttribute('data-learn-card-fence') || '',
    cardText: fence.innerText,
    code: (fence.querySelector('.dslc-code-line') || {}).innerText || '',
    pathLine: pathLine === null ? null : {
      text: pathLine.innerText.trim(),
      fontSize: style.fontSize,
      color: style.color,
      fontVariantNumeric: style.fontVariantNumeric,
    },
    viewport: { width: window.innerWidth, height: window.innerHeight },
    locale: document.documentElement.lang || navigator.language,
  };
})()`

const READ_LAST = `(() => {
  const fences = [...document.querySelectorAll('.dslc-fence')];
  const fence = fences[fences.length - 1] || null;
  if (fence === null) return { fenceCount: 0 };
  const demo = fence.querySelector('figure.dslc-demo');
  const svg = fence.querySelector('svg.dslc-demo-svg');
  const caption = fence.querySelector('figcaption.dslc-demo-caption');
  return {
    fenceCount: fences.length,
    kind: fence.getAttribute('data-learn-card-fence') || '',
    cardText: fence.innerText,
    demoFigureCount: fence.querySelectorAll('figure.dslc-demo').length,
    demoSvgCount: fence.querySelectorAll('svg.dslc-demo-svg').length,
    demoRole: svg === null ? '' : (svg.getAttribute('role') || ''),
    demoAria: svg === null ? '' : (svg.getAttribute('aria-label') || ''),
    demoCaption: caption === null ? '' : caption.innerText.trim(),
    demoPaths: svg === null ? 0 : svg.querySelectorAll('line, text, circle').length,
    hasExternalImage: fence.querySelectorAll('img').length,
    hasEmoji: /[\\u{1F300}-\\u{1FAFF}\\u{2600}-\\u{27BF}]/u.test(fence.innerText),
    viewport: { width: window.innerWidth, height: window.innerHeight },
  };
})()`

/* ------------------------------------------------------------- scenario */
const COMPOSER = `document.querySelector('[contenteditable="true"][role="textbox"]')`

async function dismissDialogs(d) {
  /* Fresh isolated DSH home shows the preview/onboarding modal after a short
   * async delay; click every visible dismiss button and wait until it is gone. */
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
  const browser = launchBrowser(side)
  try {
    const ws = await connectChrome()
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
    await d.shot(`${side}-choice-card.png`)

    /* 3) real click on the hint row → knowledge card i11-sup */
    const clicked = await d.evaluate(`(() => { const b = document.querySelector('.dslc-fence .dslc-opt-skip'); if (!b) return false; b.click(); return true })()`)
    if (!clicked) throw new Error(`${side}: hint row not found`)
    const hintWait = await d.waitFor(`(() => { const fs = [...document.querySelectorAll('.dslc-fence')]; if (fs.length < 2) return false; return fs[fs.length - 1].getAttribute('data-learn-card-fence') === 'knowledge' })()`, 30000)
    if (hintWait < 0) throw new Error(`${side}: knowledge card never rendered; tail=` + (await d.evaluate('document.body.innerText')).slice(-800))
    await sleep(1000)
    await d.evaluate(`(() => { const fs = [...document.querySelectorAll('.dslc-fence')]; const last = fs[fs.length - 1]; if (last) last.scrollIntoView({ block: 'center' }); return true })()`)
    await sleep(350)
    const hint = await d.evaluate(READ_LAST)
    const stateAfter = readQuizState(dataDir)
    await d.shot(`${side}-knowledge-card.png`)
    return { choice, stateBefore, hint, stateAfter }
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
const beforeHint = beforeResult?.hint || {}
const afterChoice = afterResult?.choice || {}
const afterHint = afterResult?.hint || {}
const stateAfter = afterResult?.stateAfter || {}

if (RUN_BEFORE) {
  check('before choice card rendered', beforeChoice.fenceCount >= 1 && beforeChoice.kind === 'question', { fenceCount: beforeChoice.fenceCount, kind: beforeChoice.kind })
  check('before choice card is the seeded I.11.bounds-1', String(beforeChoice.code).includes(CHOICE_QID), beforeChoice.code)
  check('before path line still shows the old three-layer numbering (关 / 本关 / 单元)',
    beforeChoice.pathLine !== null && beforeChoice.pathLine.text.includes('关') && beforeChoice.pathLine.text.includes('本关') && beforeChoice.pathLine.text.includes('单元'),
    beforeChoice.pathLine)
  check('before hint card is knowledge i11-sup', beforeHint.fenceCount >= 2 && beforeHint.kind === 'knowledge' && beforeHint.cardText.includes('i11-sup'), { fenceCount: beforeHint.fenceCount, kind: beforeHint.kind })
  check('before knowledge card has no demo figure', beforeHint.demoFigureCount === 0 && beforeHint.demoSvgCount === 0, { demoFigureCount: beforeHint.demoFigureCount, demoSvgCount: beforeHint.demoSvgCount })
  check('before state still has issued_qid=I.11.bounds-1', beforeResult?.stateBefore?.issued_qid === CHOICE_QID, beforeResult?.stateBefore?.issued_qid)
}
if (RUN_AFTER) {
  check('after choice card rendered', afterChoice.fenceCount >= 1 && afterChoice.kind === 'question', { fenceCount: afterChoice.fenceCount, kind: afterChoice.kind })
  check('after choice card is the seeded I.11.bounds-1', String(afterChoice.code).includes(CHOICE_QID), afterChoice.code)
  check('after path line is the unified one-layer format',
    afterChoice.pathLine !== null && /^I\.11 · .+ · 第 \d+\/\d+ 题$/.test(afterChoice.pathLine.text),
    afterChoice.pathLine?.text)
  check('after path line has no old 关 / 本关 / 单元 tally',
    afterChoice.pathLine !== null && !afterChoice.pathLine.text.includes('关') && !afterChoice.pathLine.text.includes('本关') && !afterChoice.pathLine.text.includes('单元'),
    afterChoice.pathLine?.text)
  check('after path line keeps tabular-nums', afterChoice.pathLine?.fontVariantNumeric === 'tabular-nums', afterChoice.pathLine?.fontVariantNumeric)
  check('after hint card is knowledge i11-sup', afterHint.fenceCount >= 2 && afterHint.kind === 'knowledge' && afterHint.cardText.includes('i11-sup'), { fenceCount: afterHint.fenceCount, kind: afterHint.kind })
  check('after knowledge card renders exactly one demo figure + one inline SVG',
    afterHint.demoFigureCount === 1 && afterHint.demoSvgCount === 1 && afterHint.demoPaths >= 5,
    { demoFigureCount: afterHint.demoFigureCount, demoSvgCount: afterHint.demoSvgCount, demoPaths: afterHint.demoPaths })
  check('after demo SVG exposes role=img + aria-label with 上确界', afterHint.demoRole === 'img' && String(afterHint.demoAria).includes('上确界'), { role: afterHint.demoRole, aria: afterHint.demoAria })
  check('after demo caption mentions 最小上界', String(afterHint.demoCaption).includes('最小上界'), afterHint.demoCaption)
  check('after demo uses no external image or emoji', afterHint.hasExternalImage === 0 && afterHint.hasEmoji === false, { img: afterHint.hasExternalImage, emoji: afterHint.hasEmoji })
  check('after state still has issued_qid=I.11.bounds-1', stateAfter.issued_qid === CHOICE_QID, stateAfter.issued_qid)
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
    viewport: '1440x1000',
    htmlLang: (side === 'before' ? beforeChoice : afterChoice).locale || '',
    choice: result.choice,
    hint: result.hint,
    stateBefore: result.stateBefore,
    stateAfter: result.stateAfter,
    failures,
  }
  fs.writeFileSync(path.join(DIR, `${side}-verify.json`), JSON.stringify(body, null, 2) + '\n', 'utf8')
}
console.log(JSON.stringify({
  before: { revision: BEFORE_REV, pathLine: beforeChoice.pathLine?.text || null, demoFigureCount: beforeHint.demoFigureCount ?? null },
  after: { revision: AFTER_REV, pathLine: afterChoice.pathLine?.text || null, demoFigureCount: afterHint.demoFigureCount ?? null, demoSvgCount: afterHint.demoSvgCount ?? null },
  failures,
}, null, 2))
process.exit(failures.length === 0 ? 0 : 1)
