/**
 * #343 Before/After real-application evidence capture: 知识卡默认精简折叠 +
 * 精简 i11-pointwise.
 *
 * Starts two isolated DSH Web instances (separate DSH_HOME + SOKO_DSH_DATA,
 * ports 3993/3994, CDP 9373/9374) on the same machine and drives each with
 * headless Chrome over CDP through the same learner actions:
 *
 *   seed quiz state: sequential, issued_qid=I.11.pointwise-1
 *   /sokonanoda-fast-think on
 *   开始做题                                  # re-shows the issued choice card
 *   click the 给点提示 (skip) row             # explain → knowledge card i11-pointwise
 *   wait for the knowledge card
 *   read card DOM + screenshot (top 1440x1000 + full card)
 *
 *   Before = origin/main baseline worktree bb5090a8 (detached at BEFORE_REV)
 *   After  = this worktree at the #343 implementation commit (see after-verify.json)
 *
 * Extra After actions (same real page):
 *   focus the definition <summary> + press Enter  → definition opens (keyboard)
 *   click the "展开其余 2 段" <summary>          → remaining sections open
 *
 * The cards are real DSH Web renders (no mockup); DOM readings, engine state and
 * screenshots come from the same run and are written next to this script:
 *   before-verify.json / after-verify.json
 *   before-knowledge-card-top.png / after-knowledge-card-top.png
 *   before-knowledge-card-full.png / after-knowledge-card-full.png
 *   after-def-open.png / after-expanded-full.png
 *
 *   node reports/2026-12-19-cards-collapse/capture.mjs
 *
 * Env overrides:
 *   PR343_BEFORE_WT  baseline worktree (default /tmp/pr343-before-wt; created
 *                    detached at BEFORE_REV when missing)
 *   PR343_AFTER_WT   worktree under test (default: this repository)
 *   PR343_CAP        scratch dir for isolated homes/servers (default /tmp/pr343cap)
 *   PR343_SIDES      both (default) | before | after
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
const BEFORE_REV = 'bb5090a8b6508c7bc1c488f86d8f0cbd15ddc4d1'
const BEFORE_WT = process.env.PR343_BEFORE_WT || '/tmp/pr343-before-wt'
const AFTER_WT = process.env.PR343_AFTER_WT || REPO
const CAP = process.env.PR343_CAP || '/tmp/pr343cap'
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const SIDES = process.env.PR343_SIDES || 'both'
if (!['both', 'before', 'after'].includes(SIDES)) throw new Error('PR343_SIDES must be both|before|after: ' + SIDES)
const RUN_BEFORE = SIDES !== 'after'
const RUN_AFTER = SIDES !== 'before'
const PORT_BEFORE = 3993
const PORT_AFTER = 3994
const CDP_BEFORE = 9373
const CDP_AFTER = 9374
const CHOICE_QID = 'I.11.pointwise-1'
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
    const vk = keyName === 'Enter' ? 13 : (keyName === ' ' ? 32 : 0)
    const text = keyName === 'Enter' ? '\r' : (keyName === ' ' ? ' ' : undefined)
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: keyName, code: keyName, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(text === undefined ? {} : { text }) })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: keyName, code: keyName, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk })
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
  const isVisible = (el) => el !== null && typeof el.checkVisibility === 'function' && el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true });
  const rectOf = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height) };
  };
  const textAll = (el) => ((el && el.textContent) || '').replace(/\\s+/g, ' ').trim();
  const defPre = fence.querySelector('pre.dslc-def');
  const defDetails = fence.querySelector('details.dslc-def-details');
  const defSummary = defDetails ? defDetails.querySelector('summary.dslc-def-summary') : null;
  const moreDetails = fence.querySelector('details.dslc-more-details');
  const moreSummary = moreDetails ? moreDetails.querySelector('summary.dslc-more-summary') : null;
  const sections = [...fence.querySelectorAll('.dslc-section')].map((s) => ({
    heading: textAll(s.querySelector('.dslc-sheading')),
    text: textAll(s.querySelector('.dslc-ptext')),
    items: [...s.querySelectorAll('.dslc-slist li')].map((li) => textAll(li)),
    inMore: s.closest('details.dslc-more-details') !== null,
    visible: isVisible(s),
    rect: rectOf(s),
  }));
  const fenceRect = fence.getBoundingClientRect();
  return {
    fenceCount: fences.length,
    kind: fence.getAttribute('data-learn-card-fence') || '',
    idLine: ((fence.querySelector('.dslc-code-line') || {}).innerText || '').trim(),
    title: ((fence.querySelector('.dslc-heading') || {}).innerText || '').trim(),
    summary: ((fence.querySelector('.dslc-summary') || {}).innerText || '').trim(),
    definitionText: textAll(defPre),
    definitionLines: defPre ? (defPre.textContent || '').trim().split('\\n').length : 0,
    definitionVisible: isVisible(defPre),
    defDetails: defDetails ? {
      open: defDetails.open,
      summary: textAll(defSummary),
      summaryTag: defSummary ? defSummary.tagName : '',
      rect: rectOf(defDetails),
      summaryRect: rectOf(defSummary),
    } : null,
    moreDetails: moreDetails ? {
      open: moreDetails.open,
      summary: textAll(moreSummary),
      summaryTag: moreSummary ? moreSummary.tagName : '',
      rect: rectOf(moreDetails),
      summaryRect: rectOf(moreSummary),
    } : null,
    sections,
    domHeadings: sections.map((s) => s.heading),
    visibleHeadings: sections.filter((s) => s.visible).map((s) => s.heading),
    visibleSectionCount: sections.filter((s) => s.visible).length,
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

async function growAndShoot(d, card, name) {
  const needed = Math.min(Math.max(1000, card.rect.height + 480), 4200)
  await d.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: needed, deviceScaleFactor: 1, mobile: false })
  await sleep(600)
  await d.evaluate(SCROLL_CARD_TOP)
  await sleep(400)
  const read = await d.evaluate(READ_CARD)
  await d.shot(name)
  return read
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

    /* 3) real click on the hint row → knowledge card i11-pointwise */
    const clicked = await d.evaluate(`(() => { const b = document.querySelector('.dslc-fence .dslc-opt-skip'); if (!b) return false; b.click(); return true })()`)
    if (!clicked) throw new Error(`${side}: hint row not found`)
    const hintWait = await d.waitFor(`(() => { const fs = [...document.querySelectorAll('.dslc-fence')]; if (fs.length < 2) return false; return fs[fs.length - 1].getAttribute('data-learn-card-fence') === 'knowledge' })()`, 30000)
    if (hintWait < 0) throw new Error(`${side}: knowledge card never rendered; tail=` + (await d.evaluate('document.body.innerText')).slice(-800))
    await sleep(1000)
    await d.evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true')
    await sleep(300)

    /* 3a) default state: top-of-card screenshot at 1440x1000 */
    await d.evaluate(SCROLL_CARD_TOP)
    await sleep(400)
    const top = await d.evaluate(READ_CARD)
    await d.shot(`${side}-knowledge-card-top.png`)

    /* 3b) default state: full-card screenshot (grow the viewport so the whole card fits) */
    const full = await growAndShoot(d, top, `${side}-knowledge-card-full.png`)

    let defOpen = null
    let expanded = null
    if (side === 'after') {
      /* 3c) keyboard: focus the definition summary and press Enter */
      const focused = await d.evaluate(`(() => {
        const fences = [...document.querySelectorAll('.dslc-fence')];
        const card = fences[fences.length - 1];
        const s = card.querySelector('summary.dslc-def-summary');
        if (!s) return { ok: false };
        s.focus();
        return { ok: true, active: document.activeElement === s };
      })()`)
      if (!focused.ok || !focused.active) throw new Error('after: definition summary is not focusable: ' + JSON.stringify(focused))
      await d.key('Enter')
      await d.waitFor(`(() => { const d = document.querySelector('.dslc-fence:last-of-type details.dslc-def-details'); return d !== null && d.open === true })()`, 5000)
      await sleep(500)
      await d.evaluate(SCROLL_CARD_TOP)
      await sleep(300)
      const beforeGrow = await d.evaluate(READ_CARD)
      defOpen = await growAndShoot(d, beforeGrow, 'after-def-open.png')

      /* 3d) mouse click: open the remaining sections */
      const moreClicked = await d.evaluate(`(() => {
        const fences = [...document.querySelectorAll('.dslc-fence')];
        const card = fences[fences.length - 1];
        const s = card.querySelector('summary.dslc-more-summary');
        if (!s) return false;
        s.click();
        return true;
      })()`)
      if (!moreClicked) throw new Error('after: more-sections summary not found')
      await d.waitFor(`(() => { const d = document.querySelector('.dslc-fence:last-of-type details.dslc-more-details'); return d !== null && d.open === true })()`, 5000)
      await sleep(500)
      await d.evaluate(SCROLL_CARD_TOP)
      await sleep(300)
      const beforeGrow2 = await d.evaluate(READ_CARD)
      expanded = await growAndShoot(d, beforeGrow2, 'after-expanded-full.png')
    }
    const stateAfter = readQuizState(dataDir)
    return { choice, stateBefore, top, full, defOpen, expanded, stateAfter }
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
const afterTop = afterResult?.top || {}
const afterCard = afterResult?.full || {}
const afterDefOpen = afterResult?.defOpen || {}
const afterExpanded = afterResult?.expanded || {}
const stateAfter = afterResult?.stateAfter || {}

const headingsOf = (card) => card.domHeadings || []
const TITLE = '函数空间上的逐点序'
const ONELINER = '逐点序在每个坐标上比较；每个坐标的上确界拼起来就是函数族的上确界。'
const BEFORE_HEADINGS = ['逐点序', '基本律', '反对称只到逐点', '逐点上确界', '常见误区', '怎么用']
const AFTER_HEADINGS = ['逐点序是什么', '三条基本律怎么证', '逐点上确界', '常见误区']
const defNorm = (card) => String(card.definitionText || '').replace(/\s+/g, ' ').trim()

if (RUN_BEFORE) {
  check('before choice card rendered', beforeChoice.fenceCount >= 1 && beforeChoice.kind === 'question', { fenceCount: beforeChoice.fenceCount, kind: beforeChoice.kind })
  check('before choice card is the seeded I.11.pointwise-1', String(beforeChoice.code).includes(CHOICE_QID), beforeChoice.code)
  check('before hint card is knowledge i11-pointwise', beforeCard.kind === 'knowledge' && String(beforeCard.idLine).includes('i11-pointwise'), { kind: beforeCard.kind, idLine: beforeCard.idLine })
  check('before title + oneLiner rendered',
    beforeCard.title === TITLE && beforeCard.summary === ONELINER,
    { title: beforeCard.title, summary: beforeCard.summary })
  check('before definition is the full 40-line block, inline and visible',
    beforeCard.definitionLines === 40 && beforeCard.definitionVisible === true
      && defNorm(beforeCard).includes('def PointwiseLe')
      && defNorm(beforeCard).includes('theorem pointwiseLe_const')
      && defNorm(beforeCard).includes('theorem pointwiseLe_comp')
      && defNorm(beforeCard).includes('theorem isInf_pointwise'),
    { lines: beforeCard.definitionLines, visible: beforeCard.definitionVisible })
  check('before has no collapse <details> wrappers',
    beforeCard.defDetails === null && beforeCard.moreDetails === null,
    { defDetails: beforeCard.defDetails, moreDetails: beforeCard.moreDetails })
  check('before renders all six sections inline (none folded)',
    JSON.stringify(headingsOf(beforeCard)) === JSON.stringify(BEFORE_HEADINGS)
      && beforeCard.visibleSectionCount === 6
      && beforeCard.sections.every((s) => s.inMore === false),
    { headings: headingsOf(beforeCard), visible: beforeCard.visibleSectionCount })
  check('before source points at unit32-pointwise only',
    String(beforeCard.source).includes('unit32-pointwise.sokonanoda:77') && !String(beforeCard.source).includes('lib/Order.sokonanoda:450'),
    beforeCard.source)
  check('before state still has issued_qid=I.11.pointwise-1', beforeResult?.stateBefore?.issued_qid === CHOICE_QID, beforeResult?.stateBefore?.issued_qid)
}

if (RUN_AFTER) {
  check('after choice card rendered', afterChoice.fenceCount >= 1 && afterChoice.kind === 'question', { fenceCount: afterChoice.fenceCount, kind: afterChoice.kind })
  check('after choice card is the seeded I.11.pointwise-1', String(afterChoice.code).includes(CHOICE_QID), afterChoice.code)
  check('after hint card is knowledge i11-pointwise', afterCard.kind === 'knowledge' && String(afterCard.idLine).includes('i11-pointwise'), { kind: afterCard.kind, idLine: afterCard.idLine })
  check('after title + oneLiner unchanged',
    afterCard.title === TITLE && afterCard.summary === ONELINER,
    { title: afterCard.title, summary: afterCard.summary })

  /* ---- A. content: 15-line definition with only the four aligned statements ---- */
  check('after definition is the trimmed 15-line block and keeps all four statements in the DOM',
    afterCard.definitionLines === 15
      && defNorm(afterCard).includes('def PointwiseLe')
      && defNorm(afterCard).includes('theorem pointwiseLe_trans')
      && defNorm(afterCard).includes('theorem pointwiseLe_antisymm_apply')
      && defNorm(afterCard).includes('theorem isSup_pointwise'),
    { lines: afterCard.definitionLines })
  check('after definition drops the unrelated statements (const / comp / isInf_pointwise / def / refl)',
    !['pointwiseLe_def', 'pointwiseLe_apply', 'pointwiseLe_refl', 'pointwiseLe_const', 'pointwiseLe_of_pointwise_eq', 'pointwiseLe_comp', 'isInf_pointwise']
      .some((name) => new RegExp(`(theorem|def) ${name}`).test(defNorm(afterCard))),
    defNorm(afterCard))
  check('after renders the four trimmed sections in order',
    JSON.stringify(headingsOf(afterCard)) === JSON.stringify(AFTER_HEADINGS),
    headingsOf(afterCard))
  check('after source adds lib/Order.sokonanoda:450 alongside unit32-pointwise',
    String(afterCard.source).includes('unit32-pointwise.sokonanoda:77') && String(afterCard.source).includes('lib/Order.sokonanoda:450'),
    afterCard.source)

  /* ---- B. default compact state: long definition folded, only first two sections visible ---- */
  check('after default: definition >10 lines folds into a native closed <details class="dslc-def-details">',
    afterCard.defDetails !== null && afterCard.defDetails.open === false
      && afterCard.defDetails.summaryTag === 'SUMMARY' && afterCard.defDetails.summary === '展开定义 / 定理（15 行）'
      && afterCard.definitionVisible === false,
    afterCard.defDetails)
  check('after default: sections 3+ fold into a native closed <details class="dslc-more-details">',
    afterCard.moreDetails !== null && afterCard.moreDetails.open === false
      && afterCard.moreDetails.summaryTag === 'SUMMARY' && afterCard.moreDetails.summary === '展开其余 2 段',
    afterCard.moreDetails)
  check('after default: only the first two sections are visible; the last two sit inside more-details',
    JSON.stringify(afterCard.visibleHeadings) === JSON.stringify(['逐点序是什么', '三条基本律怎么证'])
      && afterCard.sections[0].inMore === false && afterCard.sections[1].inMore === false
      && afterCard.sections[2].inMore === true && afterCard.sections[3].inMore === true
      && afterCard.sections[2].visible === false && afterCard.sections[3].visible === false,
    { visible: afterCard.visibleHeadings, inMore: afterCard.sections.map((s) => s.inMore) })
  check('after default: folded content stays in the DOM (no truncation)',
    afterCard.sections[2].text.includes('isSup_pointwise') && afterCard.sections[2].text.includes('证明分两半')
      && afterCard.sections[3].items.length === 4
      && afterCard.sections[3].items.join(' ').includes('逐点相等'),
    afterCard.sections.map((s) => ({ heading: s.heading, inMore: s.inMore, text: s.text.slice(0, 60), items: s.items.length })))
  check('after default: whole card fits at the 1440x1000 top viewport and is much shorter than Before',
    afterTop.rect?.height > 0
      && afterTop.rect?.bottom <= afterTop.viewport.height
      && beforeCard.rect?.height > afterTop.rect?.height,
    { afterTopHeight: afterTop.rect?.height, beforeHeight: beforeCard.rect?.height, afterTopViewport: afterTop.viewport })
  check('after default full screenshot shows the whole card inside the viewport',
    afterCard.rect?.top >= 0 && afterCard.rect?.bottom <= afterCard.viewport.height - 60,
    { rect: afterCard.rect, viewport: afterCard.viewport })

  /* ---- C. keyboard expand: real Enter on the focused definition summary ---- */
  check('after keyboard Enter opens the definition details and reveals the 15-line code block',
    afterDefOpen.defDetails?.open === true && afterDefOpen.definitionVisible === true
      && afterDefOpen.definitionLines === 15
      && afterDefOpen.defDetails?.rect?.height > afterCard.defDetails.rect.height,
    { open: afterDefOpen.defDetails?.open, visible: afterDefOpen.definitionVisible, rect: afterDefOpen.defDetails?.rect })
  check('after definition-open keeps sections collapsed until the second toggle is opened',
    JSON.stringify(afterDefOpen.visibleHeadings) === JSON.stringify(['逐点序是什么', '三条基本律怎么证'])
      && afterDefOpen.moreDetails?.open === false,
    { visible: afterDefOpen.visibleHeadings, moreOpen: afterDefOpen.moreDetails?.open })
  check('after def-open screenshot fits the expanded card inside the viewport',
    afterDefOpen.rect?.top >= 0 && afterDefOpen.rect?.bottom <= afterDefOpen.viewport.height - 60,
    { rect: afterDefOpen.rect, viewport: afterDefOpen.viewport })

  /* ---- D. click expand: remaining sections appear in engine order ---- */
  check('after clicking the more-sections summary opens the details and reveals all four sections in order',
    afterExpanded.moreDetails?.open === true
      && JSON.stringify(afterExpanded.visibleHeadings) === JSON.stringify(AFTER_HEADINGS)
      && afterExpanded.visibleSectionCount === 4,
    { open: afterExpanded.moreDetails?.open, visible: afterExpanded.visibleHeadings })
  check('after expanded: the folded section bodies render visibly (多半个/上界/最小)',
    afterExpanded.sections[2].text.includes('isSup_pointwise') && afterExpanded.sections[2].text.includes('上界那一半')
      && afterExpanded.sections[3].items.length === 4,
    afterExpanded.sections.map((s) => ({ heading: s.heading, visible: s.visible, text: s.text.slice(0, 50) })))
  check('after expanded full screenshot shows the whole expanded card inside the viewport',
    afterExpanded.rect?.top >= 0 && afterExpanded.rect?.bottom <= afterExpanded.viewport.height - 60,
    { rect: afterExpanded.rect, viewport: afterExpanded.viewport })
  check('after state still has issued_qid=I.11.pointwise-1', stateAfter.issued_qid === CHOICE_QID, stateAfter.issued_qid)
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
    defOpen: result.defOpen,
    expanded: result.expanded,
    stateBefore: result.stateBefore,
    stateAfter: result.stateAfter,
    failures,
  }
  fs.writeFileSync(path.join(DIR, `${side}-verify.json`), JSON.stringify(body, null, 2) + '\n', 'utf8')
}
console.log(JSON.stringify({
  before: {
    revision: BEFORE_REV,
    headings: headingsOf(beforeCard),
    definitionLines: beforeCard.definitionLines,
    cardHeight: beforeCard.rect?.height,
    visibleSections: beforeCard.visibleSectionCount,
    viewportFull: beforeResult ? beforeResult.full.viewport : null,
  },
  after: {
    revision: AFTER_REV,
    headings: headingsOf(afterCard),
    definitionLines: afterCard.definitionLines,
    cardHeight: afterCard.rect?.height,
    visibleSections: afterCard.visibleSectionCount,
    defDetails: afterCard.defDetails ? { open: afterCard.defDetails.open, summary: afterCard.defDetails.summary } : null,
    moreDetails: afterCard.moreDetails ? { open: afterCard.moreDetails.open, summary: afterCard.moreDetails.summary } : null,
    defOpen: afterDefOpen ? { open: afterDefOpen.defDetails?.open, visible: afterDefOpen.definitionVisible, height: afterDefOpen.rect?.height } : null,
    expanded: afterExpanded ? { visibleSections: afterExpanded.visibleSectionCount, height: afterExpanded.rect?.height } : null,
    viewportFull: afterResult ? afterResult.full.viewport : null,
  },
  failures,
}, null, 2))
process.exit(failures.length === 0 ? 0 : 1)
