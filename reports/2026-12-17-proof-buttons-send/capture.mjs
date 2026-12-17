/**
 * #325 Before/After real-application evidence capture: every proof-card button
 * sends on click (feedback is no longer a prefill-only button) and the submit
 * label is 「提交」 instead of 「提交这一步」.
 *
 * Starts two isolated DSH Web instances per scenario (separate DSH_HOME +
 * SOKO_DSH_DATA, same DSH 0.3.0-rc.2 and same repo-built kernel) and drives
 * each with headless Chrome over CDP through the same learner actions:
 *
 *   /sokonanoda-fast-think on
 *   证明题 set-theory/I.2/unit07-functions/surjective_of_rightInverse
 *   click 【反馈】 (a real mouse click on button[data-action="proof-feedback"])
 *
 * Two scenarios:
 *   proof — no seeded state ⇒ the engine issues a stage-0 proof card;
 *   goal  — seeded mid-proof state (`proof_body=['intro y']`, stage 1) ⇒
 *           the engine resumes a goal card (feedback prefix carries 阶段 1).
 *
 *   Before = base commit (`git merge-base HEAD origin/main`)
 *   After  = this worktree HEAD (the implementation commit; see after-verify.json)
 *
 * The screenshots are real DSH Web window captures (CDP Page.captureScreenshot),
 * not mockups; DOM readings and screenshots come from the same run and are
 * written next to this script:
 *   before-proof-card.png / after-proof-card.png
 *   before-proof-feedback.png / after-proof-feedback.png
 *   before-goal-card.png / after-goal-card.png
 *   before-goal-feedback.png / after-goal-feedback.png
 *   before-verify.json / after-verify.json
 *
 *   node reports/2026-12-17-proof-buttons-send/capture.mjs
 *
 * Env overrides:
 *   PR325_BEFORE_WT  baseline worktree (default /tmp/pr325-before-wt; created
 *                    detached at merge-base when missing)
 *   PR325_CAP        scratch dir for isolated homes/servers (default
 *                    /tmp/pr325cap-capture)
 *   CHROME           headless Chrome binary (default: Playwright cache below)
 *   DSH_BIN          dsh executable (default: `dsh` from PATH)
 *   SOKONANODA_BIN   kernel binary handed to the isolated DSH instances
 */
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const REPORT_REL = 'reports/2026-12-17-proof-buttons-send/'
const REPO = path.resolve(DIR, '../..')
const BEFORE_WT = process.env.PR325_BEFORE_WT || '/tmp/pr325-before-wt'
const CAP = process.env.PR325_CAP || '/tmp/pr325cap-capture'
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const EXERCISE = 'set-theory/I.2/unit07-functions/surjective_of_rightInverse'
const SEED_STEP = 'intro y'
const SCENARIOS = [
  { tag: 'proof', seed: false },
  { tag: 'goal', seed: true },
]
const PORTS = {
  proof: { before: 3971, after: 3972 },
  goal: { before: 3973, after: 3974 },
}
const CDP_PORT = 9345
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
const BASE_REV = git(REPO, ['merge-base', 'HEAD', 'origin/main'])
if (!fs.existsSync(BEFORE_WT)) {
  fs.mkdirSync(path.dirname(BEFORE_WT), { recursive: true })
  execFileSync('git', ['-C', REPO, 'worktree', 'add', '--detach', BEFORE_WT, BASE_REV], { stdio: 'inherit' })
}
const BEFORE_REV = git(BEFORE_WT, ['rev-parse', 'HEAD'])
if (BEFORE_REV !== BASE_REV) {
  throw new Error('baseline worktree is at ' + BEFORE_REV + ', expected ' + BASE_REV + '; remove ' + BEFORE_WT + ' and retry')
}
if (!fs.existsSync(path.join(BEFORE_WT, 'dsh/plugins/sokonanoda-dsh/index.js'))) {
  throw new Error('baseline worktree has no plugin: ' + BEFORE_WT)
}
const AFTER_REV = git(REPO, ['rev-parse', 'HEAD'])
const dirty = git(REPO, ['status', '--porcelain']).split('\n').filter((line) => {
  const trimmed = line.trim()
  return trimmed !== '' && !line.includes(REPORT_REL)
})
if (dirty.length > 0) {
  throw new Error('After must be a committed revision (uncommitted files outside ' + REPORT_REL + '): ' + dirty.join('; '))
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

function prepareHome(tag, side, worktree) {
  const home = path.join(CAP, `home-${tag}-${side}`)
  const data = path.join(CAP, `data-${tag}-${side}`)
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(data, { recursive: true })
  fs.copyFileSync(credSrc, path.join(home, '.credentials.yaml'))
  fs.chmodSync(path.join(home, '.credentials.yaml'), 0o600)
  const env = { ...process.env, DSH_HOME: home }
  execFileSync(DSH_BIN, ['plugin', '--profile', 'web', 'add', path.join(worktree, 'dsh/plugins/sokonanoda-dsh')], { env, stdio: 'pipe' })
  fs.writeFileSync(path.join(home, 'profiles/web/cordis.patch.yml'), PROFILE_PATCH, 'utf8')
  return { home, data }
}

async function startServer(tag, side, worktree, home, data, port) {
  const logPath = path.join(CAP, `${tag}-${side}-server.log`)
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
  for (let i = 0; i < 160; i += 1) {
    log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : ''
    const match = log.match(re)
    if (match !== null) return { child, url: `http://127.0.0.1:${port}/?token=${match[1]}`, logPath }
    if (child.exitCode !== null) throw new Error(`dsh web (${tag}/${side}) exited: ` + log)
    await sleep(250)
  }
  throw new Error(`dsh web (${tag}/${side}) did not print its token URL: ` + log)
}

async function stopServers() {
  for (const child of servers) { try { child.kill('SIGKILL') } catch { /* gone */ } }
  servers.length = 0
  await sleep(1500)
}

/* -------------------------------------------------------------- CDP client */
function launchBrowser(name) {
  const dir = path.join(CAP, `chrome-${name}`)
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
  const fence = fences[fences.length - 1] || null;
  if (fence === null) return { fenceCount: 0, tail: document.body.innerText.slice(-500) };
  const buttons = [...fence.querySelectorAll('button[data-action]')].map((b) => ({
    action: b.getAttribute('data-action'),
    text: (b.innerText || '').trim(),
    title: b.getAttribute('title') || '',
  }));
  const textOf = (selector) => {
    const node = fence.querySelector(selector);
    return node === null ? '' : (node.innerText || '').trim();
  };
  const pick = (action) => buttons.find((b) => b.action === action) || {};
  return {
    fenceCount: fences.length,
    kind: fence.getAttribute('data-learn-card-fence') || '',
    cardText: fence.innerText,
    buttons,
    actions: buttons.map((b) => b.action),
    submitText: pick('proof-submit').text || '',
    submitTitle: pick('proof-submit').title || '',
    feedbackTitle: pick('proof-feedback').title || '',
    askText: textOf('.dslc-code-hint'),
    headText: textOf('.dslc-proof-head'),
    noteText: textOf('.dslc-goal-note'),
    viewport: { width: window.innerWidth, height: window.innerHeight },
    theme: (document.documentElement.dataset.theme || document.body.dataset.theme || ''),
    locale: document.documentElement.lang || navigator.language,
  };
})()`

const READ_UI = `(() => {
  const composer = document.querySelector('[contenteditable="true"][role="textbox"]');
  const bubbles = [...document.querySelectorAll('[data-message-bubble]')].map((el) => (el.innerText || '').trim());
  const fences = [...document.querySelectorAll('.dslc-fence')];
  const fence = fences[fences.length - 1] || null;
  const actions = fence ? fence.querySelector('.dslc-proof-actions') : null;
  const actionRect = actions ? actions.getBoundingClientRect() : null;
  const composerRect = composer ? composer.getBoundingClientRect() : null;
  return {
    composerText: composer ? (composer.innerText || composer.textContent || '').trim() : '',
    bubbles,
    fenceCount: fences.length,
    feedbackBubbles: bubbles.filter((t) => t.includes('反馈证明卡 bug（')),
    actionInView: actionRect ? (actionRect.top >= 0 && actionRect.bottom <= window.innerHeight) : false,
    composerInView: composerRect ? (composerRect.top >= 0 && composerRect.bottom <= window.innerHeight) : false,
    viewport: { width: window.innerWidth, height: window.innerHeight },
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

function readQuizState(dataDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, 'quiz/default.json'), 'utf8'))
  } catch { return null }
}

/** Seed the mid-proof engine state: one accepted step of surjective_of_rightInverse. */
function seedQuizState(dataDir) {
  const quizDir = path.join(dataDir, 'quiz')
  fs.mkdirSync(quizDir, { recursive: true })
  const state = {
    version: 1,
    session: '',
    order_mode: 'sequential',
    issued_qid: null,
    issued_code: null,
    history: [],
    flow: { served: 0, lastExercise: 0 },
    issued_proof: EXERCISE,
    proof_body: [SEED_STEP],
    proof_done: {},
    proof_stage: { [EXERCISE]: 1 },
    proof_skipped: [],
  }
  fs.writeFileSync(path.join(quizDir, 'default.json'), JSON.stringify(state, null, 2) + '\n')
}

async function scrollCard(d) {
  return d.evaluate(`(() => {
    const fences = [...document.querySelectorAll('.dslc-fence')];
    const fence = fences[fences.length - 1];
    if (!fence) return false;
    const actions = fence.querySelector('.dslc-proof-actions');
    const rect = fence.getBoundingClientRect();
    const fits = rect.height <= window.innerHeight - 100;
    (fits ? fence : (actions || fence)).scrollIntoView({ block: 'center', inline: 'center' });
    return true;
  })()`)
}

async function clickFeedback(d) {
  const found = await d.evaluate(`(() => {
    const fences = [...document.querySelectorAll('.dslc-fence')];
    const fence = fences[fences.length - 1];
    const btn = fence ? fence.querySelector('button[data-action="proof-feedback"]') : null;
    if (btn) btn.scrollIntoView({ block: 'center', inline: 'center' });
    return !!btn;
  })()`)
  if (!found) throw new Error('feedback button not found')
  await sleep(500)
  const pos = await d.evaluate(`(() => {
    const fences = [...document.querySelectorAll('.dslc-fence')];
    const fence = fences[fences.length - 1];
    const btn = fence ? fence.querySelector('button[data-action="proof-feedback"]') : null;
    if (!btn) return null;
    const r = btn.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`)
  if (pos === null) throw new Error('feedback button not measurable')
  await d.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x, y: pos.y })
  await d.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', buttons: 1, clickCount: 1 })
  await d.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', buttons: 0, clickCount: 1 })
}

async function captureSide(tag, side, url, dataDir) {
  const browser = launchBrowser(tag + '-' + side)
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
    if (!enabled) throw new Error(`${tag}/${side}: fast-think session never enabled; page=` + (await d.evaluate('document.body.innerText')).slice(-400))
    // the first send creates the session; wait until the chat view is mounted
    await d.waitFor(`document.body.innerText.includes('轨迹')`, 15000)
    await sleep(1600)

    /* 2) ask for the exercise ⇒ proof card (fresh) or goal card (seeded mid-proof) */
    await sendText(d, '证明题 ' + EXERCISE)
    let fenceWait = await d.waitFor(`document.querySelectorAll('.dslc-fence').length > 0`, 30000)
    if (fenceWait < 0) {
      // one retry for a lost first message on a freshly created session
      await sendText(d, '证明题 ' + EXERCISE)
      fenceWait = await d.waitFor(`document.querySelectorAll('.dslc-fence').length > 0`, 30000)
    }
    if (fenceWait < 0) {
      throw new Error(`${tag}/${side}: card never rendered; tail=` + (await d.evaluate('document.body.innerText')).slice(-800))
    }
    await sleep(1200)
    await d.evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true')
    await sleep(300)
    await scrollCard(d)
    await sleep(500)
    const card = await d.evaluate(READ_CARD)
    const baseline = await d.evaluate(READ_UI)
    await d.shot(`${side}-${tag}-card.png`)
    await sleep(300)

    /* 3) real mouse click on 【反馈】 */
    await clickFeedback(d)
    let waited = -1
    if (side === 'before') {
      waited = await d.waitFor(`(() => {
        const el = document.querySelector('[contenteditable="true"][role="textbox"]');
        return !!el && ((el.innerText || el.textContent || '').includes('反馈证明卡 bug（'));
      })()`, 15000)
    } else {
      waited = await d.waitFor(`[...document.querySelectorAll('[data-message-bubble]')].some((el) => (el.innerText || '').includes('反馈证明卡 bug（'))`, 25000)
    }
    await sleep(700)
    const afterClick = await d.evaluate(READ_UI)
    const state = readQuizState(dataDir)
    await d.shot(`${side}-${tag}-feedback.png`)
    return { card, baseline, afterClick, state, waited }
  } finally {
    try { browser.kill('SIGKILL') } catch { /* gone */ }
    // let the CDP port and child processes drain before the next side
    await sleep(1200)
  }
}

/* ------------------------------------------------------------------ run */
const results = {}
for (const scenario of SCENARIOS) {
  const tag = scenario.tag
  const beforeInfo = prepareHome(tag, 'before', BEFORE_WT)
  const afterInfo = prepareHome(tag, 'after', REPO)
  if (scenario.seed) {
    seedQuizState(beforeInfo.data)
    seedQuizState(afterInfo.data)
  }
  const beforeServer = await startServer(tag, 'before', BEFORE_WT, beforeInfo.home, beforeInfo.data, PORTS[tag].before)
  const afterServer = await startServer(tag, 'after', REPO, afterInfo.home, afterInfo.data, PORTS[tag].after)
  try {
    const beforeResult = await captureSide(tag, 'before', beforeServer.url, beforeInfo.data)
    const afterResult = await captureSide(tag, 'after', afterServer.url, afterInfo.data)
    results[tag] = { before: beforeResult, after: afterResult }
  } finally {
    await stopServers()
  }
}

/* ------------------------------------------------------------- assertions */
const FEEDBACK_PREFIX = '反馈证明卡 bug（'
const PROOF_PREFIX = FEEDBACK_PREFIX + EXERCISE + '）：'
const GOAL_PREFIX = FEEDBACK_PREFIX + EXERCISE + '，阶段 1）：'
const BUTTON_ACTIONS = ['proof-submit', 'proof-hint', 'proof-swap', 'proof-feedback']

const p = results.proof
const g = results.goal

/* proof scenario — Before */
check('proof before proof card rendered', p.before.card.fenceCount >= 1 && p.before.card.kind === 'proof', {
  fenceCount: p.before.card.fenceCount, kind: p.before.card.kind,
})
check('proof before button row is 提交这一步 / 提示 / 换题 / 反馈',
  JSON.stringify(p.before.card.actions) === JSON.stringify(BUTTON_ACTIONS)
  && p.before.card.submitText === '提交这一步',
  { actions: p.before.card.actions, submitText: p.before.card.submitText })
check('proof before ask uses the old 提交这一步 wording',
  p.before.card.askText.includes('点【提交这一步】'), p.before.card.askText)
check('proof before feedback click prefills the composer without sending',
  p.before.baseline.feedbackBubbles.length === 0
  && p.before.afterClick.feedbackBubbles.length === 0
  && p.before.afterClick.composerText.includes(PROOF_PREFIX)
  && p.before.afterClick.bubbles.length === p.before.baseline.bubbles.length,
  {
    waited: p.before.waited,
    composerText: p.before.afterClick.composerText,
    feedbackBubbles: p.before.afterClick.feedbackBubbles,
    bubblesBefore: p.before.baseline.bubbles.length,
    bubblesAfter: p.before.afterClick.bubbles.length,
  })
check('proof before engine state untouched by feedback',
  p.before.state !== null && p.before.state.issued_proof === EXERCISE
  && JSON.stringify(p.before.state.proof_body) === '[]',
  p.before.state === null ? null : { issued_proof: p.before.state.issued_proof, proof_body: p.before.state.proof_body })

/* proof scenario — After */
check('proof after proof card rendered', p.after.card.fenceCount >= 1 && p.after.card.kind === 'proof', {
  fenceCount: p.after.card.fenceCount, kind: p.after.card.kind,
})
check('proof after submit button is exactly 提交 and card has no 提交这一步',
  JSON.stringify(p.after.card.actions) === JSON.stringify(BUTTON_ACTIONS)
  && p.after.card.submitText === '提交'
  && !p.after.card.cardText.includes('提交这一步'),
  { actions: p.after.card.actions, submitText: p.after.card.submitText })
check('proof after ask uses the short 提交 wording',
  p.after.card.askText.includes('点【提交】') && !p.after.card.askText.includes('提交这一步'),
  p.after.card.askText)
check('proof after feedback title says direct send to the main model',
  p.after.card.feedbackTitle.includes('直接发送') && p.after.card.feedbackTitle.includes('主模型'),
  p.after.card.feedbackTitle)
check('proof after feedback click sends immediately (no stage in prefix)',
  p.after.baseline.feedbackBubbles.length === 0
  && p.after.afterClick.feedbackBubbles.length === 1
  && p.after.afterClick.feedbackBubbles[0].includes(PROOF_PREFIX)
  && p.after.afterClick.composerText === '',
  {
    waited: p.after.waited,
    composerBefore: p.after.baseline.composerText,
    composerAfter: p.after.afterClick.composerText,
    feedbackBubbles: p.after.afterClick.feedbackBubbles,
  })
check('proof after engine state untouched by feedback',
  p.after.state !== null && p.after.state.issued_proof === EXERCISE
  && JSON.stringify(p.after.state.proof_body) === '[]',
  p.after.state === null ? null : { issued_proof: p.after.state.issued_proof, proof_body: p.after.state.proof_body })

/* goal scenario — Before */
check('goal before goal card rendered',
  g.before.card.fenceCount >= 1 && g.before.card.kind === 'goal'
  && g.before.card.headText.includes(EXERCISE) && g.before.card.headText.includes('阶段 1'),
  { kind: g.before.card.kind, headText: g.before.card.headText })
check('goal before button row is 提交这一步 / 提示 / 换题 / 反馈',
  JSON.stringify(g.before.card.actions) === JSON.stringify(BUTTON_ACTIONS)
  && g.before.card.submitText === '提交这一步',
  { actions: g.before.card.actions, submitText: g.before.card.submitText })
check('goal before feedback click prefills the composer with the stage without sending',
  g.before.baseline.feedbackBubbles.length === 0
  && g.before.afterClick.feedbackBubbles.length === 0
  && g.before.afterClick.composerText.includes(GOAL_PREFIX)
  && g.before.afterClick.bubbles.length === g.before.baseline.bubbles.length,
  {
    waited: g.before.waited,
    composerText: g.before.afterClick.composerText,
    feedbackBubbles: g.before.afterClick.feedbackBubbles,
  })
check('goal before engine state keeps the seeded body',
  g.before.state !== null && g.before.state.issued_proof === EXERCISE
  && JSON.stringify(g.before.state.proof_body) === JSON.stringify([SEED_STEP]),
  g.before.state === null ? null : { issued_proof: g.before.state.issued_proof, proof_body: g.before.state.proof_body })

/* goal scenario — After */
check('goal after goal card rendered',
  g.after.card.fenceCount >= 1 && g.after.card.kind === 'goal'
  && g.after.card.headText.includes(EXERCISE) && g.after.card.headText.includes('阶段 1'),
  { kind: g.after.card.kind, headText: g.after.card.headText })
check('goal after submit button is exactly 提交 and card has no 提交这一步',
  JSON.stringify(g.after.card.actions) === JSON.stringify(BUTTON_ACTIONS)
  && g.after.card.submitText === '提交'
  && !g.after.card.cardText.includes('提交这一步'),
  { actions: g.after.card.actions, submitText: g.after.card.submitText })
check('goal after feedback click sends immediately with the stage prefix',
  g.after.baseline.feedbackBubbles.length === 0
  && g.after.afterClick.feedbackBubbles.length === 1
  && g.after.afterClick.feedbackBubbles[0].includes(GOAL_PREFIX)
  && g.after.afterClick.composerText === '',
  {
    waited: g.after.waited,
    composerBefore: g.after.baseline.composerText,
    composerAfter: g.after.afterClick.composerText,
    feedbackBubbles: g.after.afterClick.feedbackBubbles,
  })
check('goal after engine state keeps the seeded body',
  g.after.state !== null && g.after.state.issued_proof === EXERCISE
  && JSON.stringify(g.after.state.proof_body) === JSON.stringify([SEED_STEP]),
  g.after.state === null ? null : { issued_proof: g.after.state.issued_proof, proof_body: g.after.state.proof_body })

const CHECK_LABELS = [
  'proof before proof card rendered',
  'proof before button row is 提交这一步 / 提示 / 换题 / 反馈',
  'proof before ask uses the old 提交这一步 wording',
  'proof before feedback click prefills the composer without sending',
  'proof before engine state untouched by feedback',
  'proof after proof card rendered',
  'proof after submit button is exactly 提交 and card has no 提交这一步',
  'proof after ask uses the short 提交 wording',
  'proof after feedback title says direct send to the main model',
  'proof after feedback click sends immediately (no stage in prefix)',
  'proof after engine state untouched by feedback',
  'goal before goal card rendered',
  'goal before button row is 提交这一步 / 提示 / 换题 / 反馈',
  'goal before feedback click prefills the composer with the stage without sending',
  'goal before engine state keeps the seeded body',
  'goal after goal card rendered',
  'goal after submit button is exactly 提交 and card has no 提交这一步',
  'goal after feedback click sends immediately with the stage prefix',
  'goal after engine state keeps the seeded body',
]

const meta = {
  capturedAt: new Date().toISOString(),
  dshVersion: execFileSync(DSH_BIN, ['--version'], { encoding: 'utf8' }).trim(),
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  kernel: hasKernel ? kernel : null,
  exerciseId: EXERCISE,
  seededProofBody: [SEED_STEP],
  viewport: { width: 1440, height: 1000 },
  locale: 'zh-CN',
  theme: 'light (default)',
  beforeRevision: BEFORE_REV,
  afterRevision: AFTER_REV,
  scenarios: SCENARIOS.map((item) => item.tag),
}

function writeVerify(side, payload) {
  const labels = CHECK_LABELS.filter((label) => label.startsWith('proof ' + side)
    || label.startsWith('goal ' + side))
  fs.writeFileSync(path.join(DIR, `${side}-verify.json`), JSON.stringify({
    ...meta,
    side,
    revision: side === 'before' ? BEFORE_REV : AFTER_REV,
    readings: payload,
    checks: Object.fromEntries(labels.map((label) => [label, !failures.some((f) => f.startsWith(label))])),
    failures: failures.filter((f) => f.startsWith('proof ' + side) || f.startsWith('goal ' + side)),
  }, null, 2) + '\n', 'utf8')
}

writeVerify('before', { proof: p.before, goal: g.before })
writeVerify('after', { proof: p.after, goal: g.after })

for (const label of CHECK_LABELS) {
  const failed = failures.some((f) => f.startsWith(label))
  console.log(`${failed ? '✗' : '✓'} ${label}${failed ? ' :: ' + failures.filter((f) => f.startsWith(label)).join('; ') : ''}`)
}
console.log(`\n${failures.length === 0 ? 'ALL CHECKS PASSED' : failures.length + ' CHECK(S) FAILED'}`)
console.log(`Before revision: ${BEFORE_REV}`)
console.log(`After  revision: ${AFTER_REV}`)
process.exit(failures.length === 0 ? 0 : 1)
