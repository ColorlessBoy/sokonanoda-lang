/**
 * #341 Before/After real-application evidence capture: i11-mono 全称形式与
 * order-iso-sup 内联 SVG 图示.
 *
 * Starts two isolated DSH Web instances (separate DSH_HOME + SOKO_DSH_DATA,
 * ports 3991/3992, CDP 9371/9372) on the same machine and drives each with
 * headless Chrome over CDP through the same learner actions:
 *
 *   seed quiz state: sequential, issued_qid=I.11.mono-3
 *   /sokonanoda-fast-think on
 *   开始做题                                  # re-shows the issued choice card
 *   click the 给点提示 (skip) row             # explain → knowledge card i11-mono
 *   wait for the knowledge card               # Before: no demo figure, first section 单调与反射
 *                                             # After: order-iso-sup SVG figure + 全称形式（量词写全）
 *   read card dome + screenshot (top + full card + demo figure clip)
 *
 *   Before = origin/main baseline worktree 569221d6 (detached at BEFORE_REV)
 *   After  = this worktree at the #341 implementation commit (see after-verify.json)
 *
 * The cards are real DSH Web renders (no mockup); DOM readings, engine state and
 * screenshots come from the same run and are written next to this script:
 *   before-verify.json / after-verify.json
 *   before-knowledge-card-top.png / after-knowledge-card-top.png
 *   before-knowledge-card-full.png / after-knowledge-card-full.png
 *   after-demo-figure.png
 *
 *   node reports/2026-12-18-order-iso-sup/capture.mjs
 *
 * Env overrides:
 *   PR341_BEFORE_WT  baseline worktree (default /tmp/pr341-before-wt; created
 *                    detached at BEFORE_REV when missing)
 *   PR341_AFTER_WT   worktree under test (default: this repository)
 *   PR341_CAP        scratch dir for isolated homes/servers (default /tmp/pr341cap)
 *   PR341_SIDES      both (default) | before | after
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
const BEFORE_REV = '569221d6a11236232fc2afd6c5f98a18e3033ee6'
const BEFORE_WT = process.env.PR341_BEFORE_WT || '/tmp/pr341-before-wt'
const AFTER_WT = process.env.PR341_AFTER_WT || REPO
const CAP = process.env.PR341_CAP || '/tmp/pr341cap'
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const SIDES = process.env.PR341_SIDES || 'both'
if (!['both', 'before', 'after'].includes(SIDES)) throw new Error('PR341_SIDES must be both|before|after: ' + SIDES)
const RUN_BEFORE = SIDES !== 'after'
const RUN_AFTER = SIDES !== 'before'
const PORT_BEFORE = 3991
const PORT_AFTER = 3992
const CDP_BEFORE = 9371
const CDP_AFTER = 9372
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
  const shotClip = async (name, clip) => {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, clip })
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
  return { send, evaluate, navigate, shot, shotClip, key, waitFor }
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
  const demo = fence.querySelector('figure.dslc-demo');
  const svg = demo ? demo.querySelector('svg.dslc-demo-svg') : null;
  const demoRect = demo ? demo.getBoundingClientRect() : null;
  const svgRect = svg ? svg.getBoundingClientRect() : null;
  const demoInfo = demo ? {
    count: fence.querySelectorAll('figure.dslc-demo').length,
    svgCount: demo.querySelectorAll('svg').length,
    role: svg ? (svg.getAttribute('role') || '') : '',
    ariaLabel: svg ? (svg.getAttribute('aria-label') || '') : '',
    viewBox: svg ? (svg.getAttribute('viewBox') || '') : '',
    labels: svg ? [...svg.querySelectorAll('text')].map((t) => (t.textContent || '').replace(/\\s+/g, ' ').trim()) : [],
    caption: ((demo.querySelector('figcaption.dslc-demo-caption') || {}).innerText || '').trim(),
    markers: svg ? svg.querySelectorAll('marker').length : 0,
    markedLines: svg ? [...svg.querySelectorAll('line')].filter((l) => l.getAttribute('marker-end')).length : 0,
    imageCount: svg ? svg.querySelectorAll('image').length : 0,
    links: svg ? [...svg.querySelectorAll('*')].filter((n) => /^(https?:)?\\/\\//.test(String(n.getAttribute('href') || n.getAttribute('xlink:href') || ''))).length : 0,
    rect: demoRect ? { top: Math.round(demoRect.top), bottom: Math.round(demoRect.bottom), left: Math.round(demoRect.left), right: Math.round(demoRect.right), width: Math.round(demoRect.width), height: Math.round(demoRect.height) } : null,
    svgRect: svgRect ? { width: Math.round(svgRect.width), height: Math.round(svgRect.height) } : null,
    style: (() => { const cs = getComputedStyle(demo); return { borderRadius: cs.borderRadius, borderStyle: cs.borderStyle, display: cs.display, padding: cs.padding, backgroundColor: cs.backgroundColor }; })(),
    svgStyle: svg ? (() => { const cs = getComputedStyle(svg); return { display: cs.display, width: cs.width, height: cs.height }; })() : null,
  } : null;
  return {
    fenceCount: fences.length,
    kind: fence.getAttribute('data-learn-card-fence') || '',
    idLine: ((fence.querySelector('.dslc-code-line') || {}).innerText || '').trim(),
    title: ((fence.querySelector('.dslc-heading') || {}).innerText || '').trim(),
    summary: ((fence.querySelector('.dslc-summary') || {}).innerText || '').trim(),
    definition: ((fence.querySelector('pre.dslc-def') || {}).innerText || '').trim(),
    sections,
    demoCount: fence.querySelectorAll('figure.dslc-demo').length,
    demo: demoInfo,
    source: ((fence.querySelector('.dslc-source') || {}).innerText || '').trim(),
    cardText: fence.innerText,
    rect: { top: Math.round(fenceRect.top), bottom: Math.round(fenceRect.bottom), left: Math.round(fenceRect.left), right: Math.round(fenceRect.right), width: Math.round(fenceRect.width), height: Math.round(fenceRect.height) },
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
    /* 3c) close-up of the demo figure only (After): real pixels from the same run. */
    let demoClip = null
    if (side === 'after' && full.demo !== null && full.demo.rect !== null) {
      const pad = 10
      const clip = {
        x: Math.max(0, full.demo.rect.left - pad),
        y: Math.max(0, full.demo.rect.top - pad),
        width: Math.min(full.viewport.width, full.demo.rect.width + pad * 2),
        height: Math.min(full.viewport.height, full.demo.rect.height + pad * 2),
        scale: 1,
      }
      await d.shotClip('after-demo-figure.png', clip)
      demoClip = clip
    }
    const stateAfter = readQuizState(dataDir)
    return { choice, stateBefore, top, full, stateAfter, demoClip }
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
const ONELINER = '单调把界送到像上，序反射把界拉回来；满射补齐最小性需要的原像。'
const DEMO_CAPTION = 'b = sup A ⇒ f b = sup（像族）：单调把上界映成上界；满射把任意像族上界 c 拉回 a₀；序反射把 f a ≤ f a₀ 翻回 a ≤ a₀，于是 b ≤ a₀；最后单调得 f b ≤ c。'
const DEMO_LABELS = ['原域 (α, r)', '像域 (β, s)', 'f : α → β', 'a₀：A 的上界', 'c：像族的上界', 'b = sup A', 'f b = sup', 'f a₀ = c', 'b ↦ f b', '像族 = {f a₁, f a₂}']
const defNorm = (card) => String(card.definition || '').replace(/\s+/g, ' ').trim()

if (RUN_BEFORE) {
  check('before choice card rendered', beforeChoice.fenceCount >= 1 && beforeChoice.kind === 'question', { fenceCount: beforeChoice.fenceCount, kind: beforeChoice.kind })
  check('before choice card is the seeded I.11.mono-3', String(beforeChoice.code).includes(CHOICE_QID), beforeChoice.code)
  check('before hint card is knowledge i11-mono', beforeCard.kind === 'knowledge' && String(beforeCard.idLine).includes('i11-mono'), { kind: beforeCard.kind, idLine: beforeCard.idLine })
  check('before title + oneLiner rendered',
    beforeCard.title === '单调、序反射与保上确界' && beforeCard.summary === ONELINER,
    { title: beforeCard.title, summary: beforeCard.summary })
  check('before code block has no 全称形式 comment and keeps the #339 theorem set',
    !defNorm(beforeCard).includes('全称形式') && !defNorm(beforeCard).includes('∀ α β r s f, Monotone'),
    defNorm(beforeCard).slice(-260))
  check('before sections are the #339 five, first one 单调与反射',
    JSON.stringify(headingsOf(beforeCard)) === JSON.stringify(['单调与反射', '三条假设各管什么', '为什么单调一条不够', '证明路线', '常见误区']),
    headingsOf(beforeCard))
  check('before has no demo figure (i11-mono has no demo block at 569221d6)',
    beforeCard.demoCount === 0 && beforeCard.demo === null,
    { demoCount: beforeCard.demoCount, demo: beforeCard.demo })
  check('before source unchanged',
    String(beforeCard.source).includes('unit31-monotone.sokonanoda:174') && String(beforeCard.source).includes('lib/Order.sokonanoda:421'),
    beforeCard.source)
  check('before state still has issued_qid=I.11.mono-3', beforeResult?.stateBefore?.issued_qid === CHOICE_QID, beforeResult?.stateBefore?.issued_qid)
}

if (RUN_AFTER) {
  const d = afterCard.demo || {}
  const labels = Array.isArray(d.labels) ? d.labels : []
  check('after choice card rendered', afterChoice.fenceCount >= 1 && afterChoice.kind === 'question', { fenceCount: afterChoice.fenceCount, kind: afterChoice.kind })
  check('after choice card is the seeded I.11.mono-3', String(afterChoice.code).includes(CHOICE_QID), afterChoice.code)
  check('after hint card is knowledge i11-mono', afterCard.kind === 'knowledge' && String(afterCard.idLine).includes('i11-mono'), { kind: afterCard.kind, idLine: afterCard.idLine })
  check('after title + oneLiner unchanged',
    afterCard.title === '单调、序反射与保上确界' && afterCard.summary === ONELINER,
    { title: afterCard.title, summary: afterCard.summary })
  check('after code block keeps Monotone / OrderReflecting / orderIso_isSup and adds the universal form comment',
    defNorm(afterCard).includes('def Monotone') && defNorm(afterCard).includes('def OrderReflecting') && defNorm(afterCard).includes('theorem orderIso_isSup')
      && defNorm(afterCard).includes('-- 全称形式（等价写法）：')
      && defNorm(afterCard).includes('∀ α β r s f, Monotone α β r s f → OrderReflecting α β r s f →')
      && defNorm(afterCard).includes('(∀ y, ∃ x, f x = y) → ∀ A b, IsSup α r A b →')
      && defNorm(afterCard).includes('IsSup β s (fun y => ∃ x, A x ∧ f x = y) (f b)')
      && defNorm(afterCard).lastIndexOf('-- 全称形式') > defNorm(afterCard).indexOf('theorem orderIso_isSup')
      && !['monotone_apply', 'reflecting_apply', 'monotone_comp', 'monotone_const', 'orderReflecting_comp', 'monotone_upper_bound', 'orderIso_upper_bound_pullback'].some((name) => new RegExp(`(theorem|def) ${name}`).test(defNorm(afterCard))),
    defNorm(afterCard).slice(-360))
  check('after renders the #341 five sections in order; first one 全称形式（量词写全）',
    JSON.stringify(headingsOf(afterCard)) === JSON.stringify(['全称形式（量词写全）', '三条假设各管什么', '为什么单调一条不够', '证明路线', '常见误区']),
    headingsOf(afterCard))
  const firstText = String(afterCard.sections?.[0]?.text || '')
  check('first section spells out the quantifiers α β r s f A b and the three hypotheses',
    firstText.includes('全称形式把所有量词都写出来') && firstText.includes('任意类型') && firstText.includes('α') && firstText.includes('β')
      && firstText.includes('任意关系') && firstText.includes('单调') && firstText.includes('序反射') && firstText.includes('满射')
      && firstText.includes('上确界') && firstText.includes('像族'),
    firstText)
  check('after keeps the #339 sections 2–5 unchanged',
    JSON.stringify(afterCard.sections?.slice(1)) === JSON.stringify(beforeCard.sections?.slice(1)),
    { after: afterCard.sections?.slice(1)?.map((s) => s.heading), before: beforeCard.sections?.slice(1)?.map((s) => s.heading) })
  check('after source unchanged',
    String(afterCard.source).includes('unit31-monotone.sokonanoda:174') && String(afterCard.source).includes('lib/Order.sokonanoda:421'),
    afterCard.source)
  check('after state still has issued_qid=I.11.mono-3', stateAfter.issued_qid === CHOICE_QID, stateAfter.issued_qid)

  /* ---- the new order-iso-sup demo figure (real DOM + rendered geometry) ---- */
  check('after renders exactly one demo figure with exactly one inline svg',
    afterCard.demoCount === 1 && d.count === 1 && d.svgCount === 1,
    { demoCount: afterCard.demoCount, count: d.count, svgCount: d.svgCount })
  check('demo svg exposes role=img, aria-label follows the caption, and viewBox is 0 0 620 226',
    d.role === 'img' && String(d.ariaLabel).includes('f b = sup') && d.viewBox === '0 0 620 226',
    { role: d.role, ariaLabel: d.ariaLabel, viewBox: d.viewBox })
  check('demo svg carries all key labels (domains, b = sup A, f b = sup, f a₀ = c, image family)',
    DEMO_LABELS.every((needle) => labels.includes(needle)),
    DEMO_LABELS.filter((needle) => !labels.includes(needle)))
  check('demo caption renders inside figcaption and matches the card data',
    d.caption === DEMO_CAPTION,
    d.caption)
  check('demo svg has 2 arrow markers used by 2 dashed lines (f a₀ = c and b ↦ f b)',
    d.markers === 2 && d.markedLines === 2,
    { markers: d.markers, markedLines: d.markedLines })
  check('demo svg is self-contained: no <image> and no external links',
    d.imageCount === 0 && d.links === 0,
    { imageCount: d.imageCount, links: d.links })
  check('demo figure is styled by CARD_CSS (rounded bordered box) and svg is block-level',
    d.style?.borderRadius === '10px' && d.style?.borderStyle === 'solid' && d.svgStyle?.display === 'block',
    { style: d.style, svgStyle: d.svgStyle })
  check('demo svg has real rendered geometry (width > 400, height > 150) and stays inside the card',
    d.svgRect?.width > 400 && d.svgRect?.height > 150
      && d.rect?.left >= afterCard.rect.left - 1 && d.rect?.right <= afterCard.rect.right + 1,
    { svgRect: d.svgRect, demoRect: d.rect, cardRect: afterCard.rect })
  check('after full card screenshot shows the whole card and the demo figure inside the viewport',
    afterCard.rect?.top >= 0 && afterCard.rect?.bottom <= afterCard.viewport.height - 60
      && d.rect?.top >= 0 && d.rect?.bottom <= afterCard.viewport.height - 60,
    { rect: afterCard.rect, demoRect: d.rect, viewport: afterCard.viewport })
  check('after card grew to fit the new demo figure (full rendered height > before)',
    afterCard.rect?.height > beforeCard.rect?.height,
    { beforeHeight: beforeCard.rect?.height, afterHeight: afterCard.rect?.height })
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
    demoClip: result.demoClip,
    stateBefore: result.stateBefore,
    stateAfter: result.stateAfter,
    failures,
  }
  fs.writeFileSync(path.join(DIR, `${side}-verify.json`), JSON.stringify(body, null, 2) + '\n', 'utf8')
}
console.log(JSON.stringify({
  before: { revision: BEFORE_REV, headings: headingsOf(beforeCard), codeBytes: String(beforeCard.definition || '').length, cardHeight: beforeCard.rect?.height, demoCount: beforeCard.demoCount, viewportFull: beforeResult ? beforeResult.full.viewport : null },
  after: { revision: AFTER_REV, headings: headingsOf(afterCard), codeBytes: String(afterCard.definition || '').length, cardHeight: afterCard.rect?.height, demoCount: afterCard.demoCount, demoLabels: afterCard.demo?.labels, viewportFull: afterResult ? afterResult.full.viewport : null },
  failures,
}, null, 2))
process.exit(failures.length === 0 ? 0 : 1)
