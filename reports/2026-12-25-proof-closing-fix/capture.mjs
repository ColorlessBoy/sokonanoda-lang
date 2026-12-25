/**
 * #355 Before/After real-application evidence: proof-card closing regressions.
 *
 * Four comparisons on isolated DSH Web instances (each side runs its own plugin
 * revision and the same kernel build; 1440×1000, zh-CN, light theme):
 *
 *   1. P1-A 「继续做题」 while a proof is in flight + a pending choice question:
 *      seed issued_proof=isSup_pointwise (19-step body) and issued_qid=I.11.pointwise-4
 *      (unanswered); send `继续做题`.
 *      Before: stage-19 open goal card re-shown; pending qid moved to `skipped`,
 *              issued_qid cleared.
 *      After:  the pending choice question card (I.11.pointwise-4) is returned;
 *              issued_qid / skipped / issued_proof / proof_body untouched.
 *
 *   2. P1-B iPhone curly apostrophe: send
 *      `> <id> · 提交这一步\nexact hwc’ a` (U+2019).
 *      Before: rejected card, kernel `unknown identifier hwc’`.
 *      After:  closed stage 20 (input normalized to ASCII `exact hwc' a`, 0 translator calls).
 *
 *   3. P1-B bare `exact`: send `> <id> · 提交这一步\nexact`.
 *      Before: rejected card, kernel `elab-tactic-failed … 洞不在可填写的位置`.
 *      After:  rejected card with readable precheck diagnostic (`tactic-missing-arg`,
 *              "`exact` 后面需要一个项；例如 `exact hwc' a`…").
 *
 *   4. P1-C / P2-D natural-language closure + feedback: mock translator returns
 *      `{"step":"exact hwc' a","note":"用 hwc' a 收尾即可"}`; send
 *      `> <id> · 提交这一步\n证明已经在条件里了`; then click the closed card's 【反馈】.
 *      Before: generic closed note (translator note dropped, no source info),
 *              last tactic not highlighted; feedback bubble = bare prefix.
 *      After:  closed note names the translated last step + keeps translator note;
 *              the appended last tactic row is highlighted; feedback bubble carries
 *              `[最近输入：证明已经在条件里了；最后一步：exact hwc' a；结果：closed；diag：0]`.
 *
 * Both sides use their own worktree's plugin and the same kernel build (this PR
 * changes only plugin JS, no Rust):
 *   Before = origin/main d9ddbffb worktree (default /tmp/pr355-before-wt)
 *   After  = this worktree (PR branch)
 *
 *   node reports/2026-12-25-proof-closing-fix/capture.mjs
 *
 * Env overrides:
 *   PR355_BEFORE_WT        baseline worktree (default /tmp/pr355-before-wt)
 *   PR355_CAP              scratch dir for isolated homes/servers (default /tmp/pr355cap)
 *   PR355_SCENARIOS        comma list of ids: before-1,after-1,before-2,after-2,... (default all)
 *   SOKONANODA_BEFORE_BIN  baseline kernel binary
 *   SOKONANODA_AFTER_BIN   after kernel binary
 *   CHROME                 headless Chrome binary
 *   DSH_BIN                dsh executable (default `dsh` from PATH)
 */
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(DIR, '../..')
const BEFORE_WT = process.env.PR355_BEFORE_WT || '/tmp/pr355-before-wt'
const CAP = process.env.PR355_CAP || '/tmp/pr355cap'
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const CDP_PORT = 9386
const VIEWPORT = { width: 1440, height: 1000 }
const LOCALE = 'zh-CN'
const THEME = 'light (default)'

const PROOF_ID = 'set-theory/I.11/unit32-pointwise/isSup_pointwise'
const ISSUED_QID = 'I.11.pointwise-4'
const PRIOR_STEP = "exact hwc' a"
const CURLY_STEP = 'exact hwc\u2019 a'
const CLOSED_WORDS = '证明已经在条件里了'
const MOCK_STEP_JSON = JSON.stringify({ step: PRIOR_STEP, note: "用 hwc' a 收尾即可" })

/* The 19-step proof body of the real stage-19 state (quiz-state-excerpt / issue #355). */
const ORIGINAL_BODY = [
  'unfold IsSup',
  'constructor',
  'unfold UpperBound',
  'intro f hf\nunfold PointwiseLe',
  'intro a',
  'have hsup : IsSup β r (fun (y : β) => ∃ (f : α → β), F f ∧ (f a) = y) (h a) := hh a',
  'apply And.left hsup (f a)\napply Exists.intro f\napply And.intro hf\nrfl',
  'intro c hc',
  'unfold PointwiseLe',
  'intro a',
  'apply And.right (hh a) (c a)',
  'unfold UpperBound',
  "intro a'\nintro hy",
  "have hle : r a' (h a) := And.left (hh a) a' hy",
  'cases hy',
  "apply @Eq.subst β (fun (x : β) => r x (c a)) (w a) a' (And.right h)",
  'unfold UpperBound at hc',
  'have hwc : PointwiseLe α β r w c := hc w (And.left h)',
  "have hwc' : ∀ (a : α), r (w a) (c a) := hwc",
]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const failures = []
const checkLabels = []
function check(label, condition, detail) {
  if (!checkLabels.includes(label)) checkLabels.push(label)
  if (condition === true) return true
  failures.push(label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)))
  return false
}
function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 20000 }).trim()
}
function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}
function readTailText(file, max = 20000) {
  try {
    const text = fs.readFileSync(file, 'utf8')
    return text.length > max ? text.slice(-max) : text
  } catch { return '' }
}

/* ------------------------------------------------------- worktrees/kernels */
if (!fs.existsSync(path.join(BEFORE_WT, 'dsh/plugins/sokonanoda-dsh/index.js'))) {
  if (fs.existsSync(BEFORE_WT)) throw new Error('baseline worktree has no plugin: ' + BEFORE_WT)
  fs.mkdirSync(path.dirname(BEFORE_WT), { recursive: true })
  execFileSync('git', ['-C', REPO, 'worktree', 'add', '--detach', BEFORE_WT, 'd9ddbffb'], { stdio: 'inherit' })
}
const BEFORE_REV = git(BEFORE_WT, ['rev-parse', 'HEAD'])
const AFTER_REV = git(REPO, ['rev-parse', 'HEAD'])
const DEFAULT_KERNEL = '/Users/penglingwei/Documents/lean/sokonanoda/sokonanoda-lang/target/release/sokonanoda'
const BEFORE_KERNEL = process.env.SOKONANODA_BEFORE_BIN || DEFAULT_KERNEL
const AFTER_KERNEL = process.env.SOKONANODA_AFTER_BIN || DEFAULT_KERNEL
for (const [file, side] of [[BEFORE_KERNEL, 'before'], [AFTER_KERNEL, 'after']]) {
  if (!fs.existsSync(file)) {
    throw new Error(`${side} kernel missing: ${file}; build it (cargo build -p sokonanoda-cli --bin sokonanoda --locked) or pass SOKONANODA_${side.toUpperCase()}_BIN`)
  }
}
const kernelVersion = (file) => {
  try { return execFileSync(file, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim() } catch { return 'unknown' }
}

/* --------------------------------------------------------- scenario table */
const baseScenario = (side, compare, port, mockPort, kernel, worktree, revision, shot, extra) => Object.assign({
  side, compare, port, mockPort, kernel, worktree, revision, shot, body: ORIGINAL_BODY,
}, extra)
const SCENARIOS = [
  /* 1. P1-A 继续做题 with proof in flight + pending choice question */
  baseScenario('before', '1', 3981, 3991, BEFORE_KERNEL, BEFORE_WT, BEFORE_REV, 'before-1-continue.png', {
    id: 'before-1', userMessage: '继续做题', waitKind: 'card',
  }),
  baseScenario('after', '1', 3982, 3992, AFTER_KERNEL, REPO, AFTER_REV, 'after-1-continue.png', {
    id: 'after-1', userMessage: '继续做题', waitKind: 'card',
  }),
  /* 2. P1-B curly apostrophe */
  baseScenario('before', '2', 3983, 3993, BEFORE_KERNEL, BEFORE_WT, BEFORE_REV, 'before-2-curly.png', {
    id: 'before-2', userMessage: `> ${PROOF_ID} · 提交这一步\n${CURLY_STEP}`, waitKind: 'goal',
  }),
  baseScenario('after', '2', 3984, 3994, AFTER_KERNEL, REPO, AFTER_REV, 'after-2-curly.png', {
    id: 'after-2', userMessage: `> ${PROOF_ID} · 提交这一步\n${CURLY_STEP}`, waitKind: 'goal',
  }),
  /* 3. P1-B bare exact */
  baseScenario('before', '3', 3985, 3995, BEFORE_KERNEL, BEFORE_WT, BEFORE_REV, 'before-3-bare.png', {
    id: 'before-3', userMessage: `> ${PROOF_ID} · 提交这一步\nexact`, waitKind: 'goal',
  }),
  baseScenario('after', '3', 3986, 3996, AFTER_KERNEL, REPO, AFTER_REV, 'after-3-bare.png', {
    id: 'after-3', userMessage: `> ${PROOF_ID} · 提交这一步\nexact`, waitKind: 'goal',
  }),
  /* 4. P1-C / P2-D natural-language closure + feedback bubble */
  baseScenario('before', '4', 3987, 3997, BEFORE_KERNEL, BEFORE_WT, BEFORE_REV, 'before-4-closure.png', {
    id: 'before-4', userMessage: `> ${PROOF_ID} · 提交这一步\n${CLOSED_WORDS}`, waitKind: 'closed', clickFeedback: true, feedbackShot: 'before-4-feedback.png',
  }),
  baseScenario('after', '4', 3988, 3998, AFTER_KERNEL, REPO, AFTER_REV, 'after-4-closure.png', {
    id: 'after-4', userMessage: `> ${PROOF_ID} · 提交这一步\n${CLOSED_WORDS}`, waitKind: 'closed', clickFeedback: true, feedbackShot: 'after-4-feedback.png',
  }),
]
const only = (process.env.PR355_SCENARIOS || '').split(',').map((item) => item.trim()).filter((item) => item !== '')
const selected = only.length === 0 ? SCENARIOS : SCENARIOS.filter((sc) => only.includes(sc.id))
if (selected.length === 0) throw new Error('PR355_SCENARIOS selected no scenario: ' + process.env.PR355_SCENARIOS)

/* ------------------------------------------------------ isolated profiles */
fs.rmSync(CAP, { recursive: true, force: true })
fs.mkdirSync(CAP, { recursive: true })
const credSrc = path.join(process.env.HOME || '', '.dsh/.credentials.yaml')
const hasCreds = fs.existsSync(credSrc)

function profilePatch(mockPort) {
  return `- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      opencode-go-pool:
        displayName: Capture Mock
        apiKeyEnv: CAP_MOCK_TOKEN
        api: openai-completions
        baseURL: http://127.0.0.1:${mockPort}/v1
        reasoning: high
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
}

const cleanups = []
function cleanupAll() {
  for (const fn of cleanups.reverse()) {
    try { fn() } catch { /* best effort */ }
  }
}
process.on('exit', cleanupAll)
process.on('SIGINT', () => { cleanupAll(); process.exit(130) })
process.on('SIGTERM', () => { cleanupAll(); process.exit(143) })

function prepareHome(sc) {
  const home = path.join(CAP, `home-${sc.id}`)
  const data = path.join(CAP, `data-${sc.id}`)
  if (typeof CAP !== 'string' || !path.isAbsolute(CAP) || CAP === REPO) {
    throw new Error('PR355_CAP must be an absolute scratch directory outside the repo, got ' + JSON.stringify(CAP))
  }
  if (typeof home !== 'string' || !path.isAbsolute(home) || home.includes('[object')) {
    throw new Error('bad isolated DSH_HOME: ' + JSON.stringify(home))
  }
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(data, { recursive: true })
  if (hasCreds) {
    fs.copyFileSync(credSrc, path.join(home, '.credentials.yaml'))
    fs.chmodSync(path.join(home, '.credentials.yaml'), 0o600)
  }
  execFileSync(DSH_BIN, ['plugin', '--profile', 'web', 'add', path.join(sc.worktree, 'dsh/plugins/sokonanoda-dsh')], {
    env: { ...process.env, DSH_HOME: home }, stdio: 'pipe', timeout: 60000,
  })
  fs.writeFileSync(path.join(home, 'profiles/web/cordis.patch.yml'), profilePatch(sc.mockPort), 'utf8')
  return { home, data }
}

/* Minimal stage-19 state: proof in flight + unanswered issued choice question. */
function seedQuizState(dataDir, body) {
  const quizDir = path.join(dataDir, 'quiz')
  fs.mkdirSync(quizDir, { recursive: true })
  const state = {
    version: 1,
    session: '',
    order_mode: 'sequential',
    issued_qid: ISSUED_QID,
    issued_at: '2026-12-20T13:48:48Z',
    issued_code: null,
    history: [],
    flow: { served: 0, lastExercise: 0 },
    issued_proof: PROOF_ID,
    proof_body: body,
    proof_done: {},
    proof_stage: { [PROOF_ID]: body.length },
    proof_skipped: [],
    skipped: [],
  }
  fs.writeFileSync(path.join(quizDir, 'default.json'), JSON.stringify(state, null, 2) + '\n')
}

/* ------------------------------------------------------- mock translator */
function startMock(sc) {
  const logFile = path.join(CAP, `mock-${sc.id}.jsonl`)
  const requests = []
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => { raw += chunk })
    req.on('end', () => {
      let parsed = null
      try { parsed = JSON.parse(raw) } catch { /* non-JSON */ }
      const system = String(parsed?.messages?.[0]?.content ?? '')
      const isTranslate = /sokonanoda/.test(system) && /翻译器/.test(system)
      const content = isTranslate ? MOCK_STEP_JSON : '证明卡快路径演示'
      const entry = { at: new Date().toISOString(), method: req.method, url: req.url, translator: isTranslate, model: parsed?.model ?? '' }
      requests.push(entry)
      fs.appendFileSync(logFile, JSON.stringify(entry) + '\n')
      const stream = parsed?.stream === true
      if (!stream) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          id: 'chatcmpl-capture-' + requests.length, object: 'chat.completion',
          created: Math.floor(Date.now() / 1000), model: entry.model || 'capture-mock',
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
        }))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
      const base = { id: 'chatcmpl-capture-' + requests.length, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: entry.model || 'capture-mock' }
      res.write('data: ' + JSON.stringify(Object.assign({}, base, { choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] })) + '\n\n')
      res.write('data: ' + JSON.stringify(Object.assign({}, base, { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })) + '\n\n')
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(sc.mockPort, '127.0.0.1', () => {
      cleanups.push(() => new Promise((done) => server.close(() => done())))
      resolve({ server, requests, logFile, translatorCount: () => requests.filter((item) => item.translator).length })
    })
  })
}

async function startServer(sc, home, data) {
  if (typeof home !== 'string' || !path.isAbsolute(home)) throw new Error(`${sc.id}: DSH_HOME must be an absolute path, got ${JSON.stringify(home)}`)
  if (typeof data !== 'string' || !path.isAbsolute(data)) throw new Error(`${sc.id}: SOKO_DSH_DATA must be an absolute path, got ${JSON.stringify(data)}`)
  const logPath = path.join(CAP, `${sc.id}-server.log`)
  const out = fs.openSync(logPath, 'w')
  const env = {
    ...process.env,
    DSH_HOME: home,
    SOKO_DSH_DATA: data,
    CAP_MOCK_TOKEN: 'capture-mock-token',
    LANG: 'zh_CN.UTF-8',
    SOKONANODA_BIN: sc.kernel,
  }
  const child = spawn(DSH_BIN, ['--profile', 'web', '--no-open', '--port', String(sc.port)], { cwd: sc.worktree, env, stdio: ['ignore', out, out] })
  cleanups.push(() => { try { child.kill('SIGKILL') } catch { /* gone */ } })
  const re = new RegExp(`http://127\\.0\\.0\\.1:${sc.port}/\\?token=([A-Za-z0-9_-]+)`)
  for (let i = 0; i < 200; i += 1) {
    const log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : ''
    const match = log.match(re)
    if (match !== null) return { child, url: `http://127.0.0.1:${sc.port}/?token=${match[1]}`, logPath }
    if (child.exitCode !== null) throw new Error(`dsh web (${sc.id}) exited: ` + log)
    await sleep(200)
  }
  throw new Error(`dsh web (${sc.id}) did not print its token URL: ` + readTailText(logPath))
}

/* -------------------------------------------------------------- CDP client */
function launchChrome() {
  const dir = path.join(CAP, 'chrome')
  fs.mkdirSync(dir, { recursive: true })
  const chrome = spawn(CHROME, [
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${dir}`, '--no-first-run', '--disable-gpu',
    '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${VIEWPORT.width},${VIEWPORT.height}`, '--lang=zh-CN', 'about:blank',
  ], { stdio: 'ignore' })
  cleanups.push(() => { try { chrome.kill('SIGKILL') } catch { /* gone */ } })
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
  const once = (method, timeoutMs = 30000) => new Promise((resolve, reject) => {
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
    await sleep(900)
    await evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true')
    await sleep(300)
  }
  const shot = async (name) => {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    fs.writeFileSync(path.join(DIR, name), Buffer.from(result.data, 'base64'))
  }
  const waitFor = async (expression, timeoutMs = 20000, stepMs = 250) => {
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      try { if (await evaluate(expression) === true) return Date.now() - started } catch { /* page navigating */ }
      await sleep(stepMs)
    }
    return -1
  }
  const mouseClick = async (selector) => {
    const rect = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`)
    if (rect === null) return null
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
    return rect
  }
  /* Full-card screenshot: goals with 19–20 tactics are taller than the viewport,
   * so grow the viewport to fit the last fence (+ extra for bubbles below it),
   * scroll to its top, capture, restore 1440×1000. DOM readings are taken first
   * at 1440×1000. */
  const shotCard = async (name, extra = 120) => {
    const box = await evaluate(`(() => {
      const fences = [...document.querySelectorAll('.dslc-fence')];
      const f = fences[fences.length - 1] || null;
      if (f === null) return null;
      f.scrollIntoView({ block: 'start' });
      const r = f.getBoundingClientRect();
      return { top: Math.ceil(r.top), height: Math.ceil(r.height) };
    })()`)
    if (box === null) return null
    const tall = Math.min(4800, Math.max(1000, Math.ceil(box.top + box.height + extra)))
    await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: tall, deviceScaleFactor: 1, mobile: false })
    await sleep(500)
    const after = await evaluate(`(() => {
      const fences = [...document.querySelectorAll('.dslc-fence')];
      const f = fences[fences.length - 1] || null;
      if (f !== null) f.scrollIntoView({ block: 'start' });
      const r = f === null ? null : f.getBoundingClientRect();
      return { top: r === null ? 0 : Math.round(r.top), height: r === null ? 0 : Math.round(r.height), viewportHeight: window.innerHeight };
    })()`)
    await sleep(350)
    await shot(name)
    await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false })
    await sleep(500)
    return { tall, ...after }
  }
  return { send, evaluate, navigate, shot, shotCard, waitFor, mouseClick }
}

/* --------------------------------------------------------------- DOM reads */
const READ_CARD = `(() => {
  const fences = [...document.querySelectorAll('.dslc-fence')];
  const fence = fences[fences.length - 1] || null;
  const textOf = (node) => node === null || node === undefined ? '' : (node.innerText || node.textContent || '').trim();
  const q = (selector) => fence === null ? null : fence.querySelector(selector);
  const qa = (selector) => fence === null ? [] : [...fence.querySelectorAll(selector)];
  if (fence === null) return { fenceCount: 0, tail: document.body.innerText.slice(-600) };
  const chip = q('.dslc-chip[data-status]');
  const rows = qa('.dslc-tactic-row');
  const latestRows = qa('.dslc-tactic-row[data-tactic-latest="1"]');
  const bubbles = [...document.querySelectorAll('[data-message-bubble]')].map((el) => (el.innerText || '').trim());
  return {
    fenceCount: fences.length,
    kind: fence.getAttribute('data-learn-card-fence') || '',
    cardText: fence.innerText,
    statusData: chip === null ? '' : (chip.getAttribute('data-status') || ''),
    statusText: textOf(chip),
    stageText: textOf(q('.dslc-proof-id')),
    noteText: textOf(q('.dslc-goal-note')),
    codeText: textOf(q('.dslc-code-line')),
    stemText: textOf(q('.dslc-stem')),
    optionCount: qa('.dslc-opt').length,
    tacticRows: rows.length,
    lastTacticText: rows.length > 0 ? textOf(rows[rows.length - 1]) : '',
    latestTacticRows: latestRows.length,
    latestTacticIsLast: latestRows.length === 1 && rows.length > 0 && latestRows[0] === rows[rows.length - 1],
    latestTacticText: latestRows.length > 0 ? textOf(latestRows[0]) : '',
    diagCount: qa('.dslc-diag').length,
    diags: qa('.dslc-diag').map((row) => ({
      codeAttr: row.getAttribute('data-diag-code') || '',
      stepAttr: row.getAttribute('data-diag-step') || '',
      lineAttr: row.getAttribute('data-diag-line') || '',
      codeText: textOf(row.querySelector('.dslc-diag-code')),
      msgText: textOf(row.querySelector('.dslc-diag-msg')),
    })),
    buttonActions: qa('button[data-action]').map((b) => b.getAttribute('data-action')),
    input: q('[data-action="proof-step-input"]') === null ? null : { value: q('[data-action="proof-step-input"]').value || '' },
    bubbles,
    feedbackBubbles: bubbles.filter((bubble) => bubble.includes('反馈证明卡 bug（')),
    viewport: { width: window.innerWidth, height: window.innerHeight },
  };
})()`

async function dismissDialogs(d) {
  for (let i = 0; i < 8; i += 1) {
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
  const focused = await d.evaluate(`(() => { const el = document.querySelector('[contenteditable="true"][role="textbox"]'); if (!el) return false; el.focus(); el.click(); return true })()`)
  if (focused !== true) throw new Error('composer not found')
  await sleep(300)
  await d.send('Input.insertText', { text })
  await sleep(300)
  await d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
}

const WAIT_CARD = `(() => {
  const fences = [...document.querySelectorAll('.dslc-fence')];
  if (fences.length === 0) return false;
  const last = fences[fences.length - 1];
  if (last.getAttribute('data-learn-card-fence') === null) return false;
  if (last.querySelector('.dslc-stream-bar, .dslc-stream-skeleton')) return false;
  return last.querySelector('.dslc-chip[data-status]') !== null || last.querySelector('.dslc-code-line') !== null || last.querySelector('.dslc-stem') !== null;
})()`

async function sendAndWaitCard(d, sc, text, timeoutMs = 120000) {
  const startedAt = Date.now()
  await sendText(d, text)
  const waited = await d.waitFor(WAIT_CARD, timeoutMs, 400)
  if (waited < 0) {
    throw new Error(`${sc.id}: card never rendered; tail=` + (await d.evaluate('document.body.innerText')).slice(-1000))
  }
  await sleep(1400)
  return Date.now() - startedAt
}

/* ---------------------------------------------------------- state/log reads */
function readState(dataDir) {
  const raw = readJson(path.join(dataDir, 'quiz', 'default.json'), {}) || {}
  const body = Array.isArray(raw.proof_body) ? raw.proof_body : []
  const skipped = Array.isArray(raw.skipped) ? raw.skipped : []
  const history = Array.isArray(raw.history) ? raw.history : []
  return {
    issued_qid: raw.issued_qid ?? null,
    issued_at: raw.issued_at ?? null,
    issued_proof: raw.issued_proof ?? null,
    proof_body: body,
    proof_body_len: body.length,
    proof_done: raw.proof_done ?? {},
    proof_stage: raw.proof_stage ?? {},
    proof_skipped: raw.proof_skipped ?? [],
    skipped,
    qid_skipped: skipped.includes(ISSUED_QID),
    history_has_qid: history.some((entry) => entry && entry.qid === ISSUED_QID),
  }
}
function readDecisions(dataDir) {
  const file = path.join(dataDir, 'history', 'decisions.jsonl')
  const lines = readTailText(file, 200000).split('\n').filter((line) => line.trim() !== '')
  const entries = []
  for (const line of lines) {
    try { entries.push(JSON.parse(line)) } catch { /* partial */ }
  }
  return entries
}

/* --------------------------------------------------------- scenario runner */
async function captureScenario(d, sc, info) {
  const { data, mock } = info
  const logPath = path.join(CAP, `${sc.id}-server.log`)
  await d.navigate(info.url)
  await sleep(800)
  await dismissDialogs(d)

  /* 1) enable the local fast path for this fresh session */
  await sendText(d, '/sokonanoda-fast-think on')
  const sessionsFile = path.join(data, 'sessions.json')
  let enabled = false
  for (let i = 0; i < 120; i += 1) {
    if (fs.existsSync(sessionsFile) && /:\s*true/.test(fs.readFileSync(sessionsFile, 'utf8'))) { enabled = true; break }
    await sleep(200)
  }
  if (!enabled) throw new Error(`${sc.id}: fast-think session never enabled; page=` + (await d.evaluate('document.body.innerText')).slice(-500))
  await sleep(1200)

  /* 2) send the learner action; wait for the reply card */
  const turnMs = await sendAndWaitCard(d, sc, sc.userMessage)

  await d.evaluate(`(() => { const fences = [...document.querySelectorAll('.dslc-fence')]; const last = fences[fences.length - 1]; if (last) last.scrollIntoView({ block: 'center' }); return true })()`)
  await sleep(400)
  const dom = await d.evaluate(READ_CARD)
  const stateAfterTurn = readState(data)
  const translatorRequests = mock.translatorCount()
  const cardShot = await d.shotCard(sc.shot, 160)

  let feedbackDom = null
  let feedbackShot = null
  let feedbackBubble = ''
  if (sc.clickFeedback === true) {
    const clicked = await d.mouseClick('button[data-action="proof-feedback"]')
    if (clicked !== null) {
      await d.waitFor(`(() => {
        const bubbles = [...document.querySelectorAll('[data-message-bubble]')];
        return bubbles.some((el) => (el.innerText || '').includes('反馈证明卡 bug（'));
      })()`, 30000, 250)
      await sleep(1200)
      feedbackDom = await d.evaluate(READ_CARD)
      feedbackBubble = feedbackDom.feedbackBubbles.length > 0 ? feedbackDom.feedbackBubbles[feedbackDom.feedbackBubbles.length - 1] : ''
      feedbackShot = await d.shotCard(sc.feedbackShot, 360)
    }
  }

  const decisions = readDecisions(data)
  const serverLog = readTailText(logPath, 160000)
  return {
    id: sc.id, side: sc.side, compare: sc.compare,
    revision: sc.revision, kernel: sc.kernel, kernelVersion: kernelVersion(sc.kernel),
    userMessage: sc.userMessage, turnMs,
    dom,
    cardShot,
    feedbackDom,
    feedbackBubble,
    feedbackShot,
    stateAfterTurn,
    translatorRequests,
    allMockRequests: mock.requests.length,
    mockLog: mock.logFile,
    decisions: decisions
      .filter((entry) => entry.event === 'fast')
      .map((entry) => ({ time: entry.time, rule: entry.rule, durationMs: entry.durationMs, ms: entry.ms, text: entry.text, proof: entry.proof })),
    serverLog: {
      proofTryLines: serverLog.split('\n').filter((line) => line.includes('proof-try ')),
      proofTryRejectedLines: serverLog.split('\n').filter((line) => line.includes('proof-try-rejected')),
      proofNormalizeLines: serverLog.split('\n').filter((line) => line.includes('proof-normalize')),
      cardLines: serverLog.split('\n').filter((line) => /card fp=/.test(line)),
      tail: serverLog.slice(-3000),
    },
  }
}

/* ------------------------------------------------------------------- run */
const browser = launchChrome()
let ws = null
try {
  ws = await connectChrome()
  const d = makeDriver(ws)
  await d.send('Page.enable')
  await d.send('Runtime.enable')
  await d.send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false })

  const infos = new Map()
  for (const sc of selected) {
    const { home, data } = prepareHome(sc)
    seedQuizState(data, sc.body)
    const mock = await startMock(sc)
    const server = await startServer(sc, home, data)
    infos.set(sc.id, { home, data, mock, ...server })
  }
  const results = {}
  for (const sc of selected) {
    results[sc.id] = await captureScenario(d, sc, infos.get(sc.id))
  }

  /* ---------------------------------------------------------- assertions */
  const by = (id) => results[id]
  const both = (a, b) => by(a) !== undefined && by(b) !== undefined

  if (by('before-1') !== undefined) {
    const r = by('before-1')
    check('before-1: reply is the stage-19 open goal card (not the pending question)', r.dom.kind === 'goal' && r.dom.statusData === 'open' && r.dom.stageText.includes('阶段 19') && r.dom.tacticRows === 19, { kind: r.dom.kind, status: r.dom.statusData, stage: r.dom.stageText, rows: r.dom.tacticRows, code: r.dom.codeText })
    check('before-1: pending question I.11.pointwise-4 was skipped and issued_qid cleared', r.stateAfterTurn.issued_qid === null && r.stateAfterTurn.qid_skipped === true, { issued_qid: r.stateAfterTurn.issued_qid, skipped: r.stateAfterTurn.skipped, qid_skipped: r.stateAfterTurn.qid_skipped })
    check('before-1: proof still in flight (issued_proof + 19-step body)', r.stateAfterTurn.issued_proof === PROOF_ID && r.stateAfterTurn.proof_body_len === 19, { issued_proof: r.stateAfterTurn.issued_proof, body: r.stateAfterTurn.proof_body_len })
  }
  if (by('after-1') !== undefined) {
    const r = by('after-1')
    check('after-1: reply is the pending choice question I.11.pointwise-4', r.dom.kind === 'question' && r.dom.codeText.includes(ISSUED_QID) && r.dom.optionCount === 4 && r.dom.stemText.includes('上确界'), { kind: r.dom.kind, code: r.dom.codeText, options: r.dom.optionCount, stem: r.dom.stemText.slice(0, 80) })
    check('after-1: pending question kept (issued_qid unchanged, not skipped, not answered)', r.stateAfterTurn.issued_qid === ISSUED_QID && r.stateAfterTurn.qid_skipped === false && r.stateAfterTurn.history_has_qid === false, { issued_qid: r.stateAfterTurn.issued_qid, qid_skipped: r.stateAfterTurn.qid_skipped, history_has_qid: r.stateAfterTurn.history_has_qid })
    check('after-1: proof in flight preserved (issued_proof + 19-step body unchanged)', r.stateAfterTurn.issued_proof === PROOF_ID && r.stateAfterTurn.proof_body_len === 19 && r.stateAfterTurn.proof_stage[PROOF_ID] === 19, { issued_proof: r.stateAfterTurn.issued_proof, body: r.stateAfterTurn.proof_body_len })
  }
  if (both('before-1', 'after-1')) {
    const b = by('before-1')
    const a = by('after-1')
    check('compare-1: Before skips the pending qid and re-shows the proof vs After returns qid and keeps it', b.dom.kind === 'goal' && b.stateAfterTurn.issued_qid === null && b.stateAfterTurn.qid_skipped === true && a.dom.kind === 'question' && a.dom.codeText.includes(ISSUED_QID) && a.stateAfterTurn.issued_qid === ISSUED_QID && a.stateAfterTurn.qid_skipped === false)
  }

  if (by('before-2') !== undefined) {
    const r = by('before-2')
    check('before-2: curly apostrophe rejected by kernel (unknown identifier hwc’)', r.dom.kind === 'goal' && r.dom.statusData === 'rejected' && r.dom.diagCount === 1 && r.dom.diags[0].msgText.includes('hwc\u2019'), { status: r.dom.statusData, diags: r.dom.diags })
    check('before-2: proof stays at stage 19', r.stateAfterTurn.proof_body_len === 19 && r.stateAfterTurn.proof_done[PROOF_ID] !== true && r.stateAfterTurn.issued_proof === PROOF_ID, { len: r.stateAfterTurn.proof_body_len, done: r.stateAfterTurn.proof_done })
  }
  if (by('after-2') !== undefined) {
    const r = by('after-2')
    check('after-2: curly apostrophe normalized → closed stage 20', r.dom.kind === 'goal' && r.dom.statusData === 'closed' && r.dom.stageText.includes('阶段 20') && r.dom.lastTacticText.includes(PRIOR_STEP), { status: r.dom.statusData, stage: r.dom.stageText, last: r.dom.lastTacticText })
    check('after-2: state closed (proof_done true, issued_proof null, 0 translator calls)', r.stateAfterTurn.proof_done[PROOF_ID] === true && r.stateAfterTurn.issued_proof === null && r.translatorRequests === 0, { done: r.stateAfterTurn.proof_done, issued: r.stateAfterTurn.issued_proof, translator: r.translatorRequests })
    check('after-2: server log records proof-normalize curly=1 and lit=1 normalized step', r.serverLog.proofNormalizeLines.length >= 1 && r.serverLog.proofTryLines.length === 1 && r.serverLog.proofTryLines[0].includes('lit=1') && r.serverLog.proofTryLines[0].includes(PRIOR_STEP), { normalize: r.serverLog.proofNormalizeLines, tries: r.serverLog.proofTryLines })
  }
  if (both('before-2', 'after-2')) {
    const b = by('before-2')
    const a = by('after-2')
    check('compare-2: Before rejected (unknown identifier hwc’) vs After closed with ASCII exact hwc\' a', b.dom.statusData === 'rejected' && b.dom.diags[0].msgText.includes('hwc\u2019') && a.dom.statusData === 'closed' && a.dom.lastTacticText.includes(PRIOR_STEP) && a.stateAfterTurn.proof_done[PROOF_ID] === true)
  }

  if (by('before-3') !== undefined) {
    const r = by('before-3')
    check('before-3: bare exact reaches kernel → rejected with 洞不在可填写的位置', r.dom.kind === 'goal' && r.dom.statusData === 'rejected' && r.dom.diagCount === 1 && r.dom.diags[0].msgText.includes('洞不在可填写的位置'), { status: r.dom.statusData, diags: r.dom.diags })
    check('before-3: proof stays at stage 19', r.stateAfterTurn.proof_body_len === 19 && r.stateAfterTurn.issued_proof === PROOF_ID, { len: r.stateAfterTurn.proof_body_len })
  }
  if (by('after-3') !== undefined) {
    const r = by('after-3')
    check('after-3: bare exact rejected by readable precheck diagnostic (tactic-missing-arg)', r.dom.kind === 'goal' && r.dom.statusData === 'rejected' && r.dom.diagCount === 1 && r.dom.diags[0].codeAttr === 'tactic-missing-arg' && r.dom.diags[0].msgText.includes('后面需要一个项') && r.dom.diags[0].msgText.includes("exact hwc' a"), { status: r.dom.statusData, diags: r.dom.diags })
    check('after-3: unreadable kernel 洞不在可填写的位置 is gone', !r.dom.cardText.includes('洞不在可填写的位置'), r.dom.cardText.slice(0, 300))
    check('after-3: proof stays at stage 19 (no state change)', r.stateAfterTurn.proof_body_len === 19 && r.stateAfterTurn.proof_done[PROOF_ID] !== true && r.stateAfterTurn.issued_proof === PROOF_ID && r.translatorRequests === 0, { len: r.stateAfterTurn.proof_body_len, translator: r.translatorRequests })
  }
  if (both('before-3', 'after-3')) {
    const b = by('before-3')
    const a = by('after-3')
    check('compare-3: Before kernel jargon vs After readable tactic-missing-arg example', b.dom.diags[0].msgText.includes('洞不在可填写的位置') && a.dom.diags[0].codeAttr === 'tactic-missing-arg' && a.dom.diags[0].msgText.includes("exact hwc' a"))
  }

  if (by('before-4') !== undefined) {
    const r = by('before-4')
    check('before-4: natural-language closure closed stage 20 (1 translator call)', r.dom.kind === 'goal' && r.dom.statusData === 'closed' && r.dom.stageText.includes('阶段 20') && r.translatorRequests === 1, { status: r.dom.statusData, stage: r.dom.stageText, translator: r.translatorRequests })
    check('before-4: closed note is generic — translator note + source info dropped', r.dom.noteText.includes('证明闭合！') && !r.dom.noteText.includes("用 hwc' a 收尾即可") && !r.dom.noteText.includes('由你的话翻译') && !r.dom.noteText.includes(CLOSED_WORDS), r.dom.noteText)
    check('before-4: appended last tactic is not highlighted', r.dom.tacticRows === 20 && r.dom.latestTacticRows === 0, { rows: r.dom.tacticRows, latest: r.dom.latestTacticRows })
    check('before-4: feedback bubble is the bare prefix (no site summary)', r.feedbackBubble === '反馈证明卡 bug（' + PROOF_ID + '，阶段 20）：', { bubble: r.feedbackBubble })
  }
  if (by('after-4') !== undefined) {
    const r = by('after-4')
    check('after-4: natural-language closure closed stage 20 (1 translator call)', r.dom.kind === 'goal' && r.dom.statusData === 'closed' && r.dom.stageText.includes('阶段 20') && r.translatorRequests === 1, { status: r.dom.statusData, stage: r.dom.stageText, translator: r.translatorRequests })
    check('after-4: closed note names translated last step + keeps translator note', r.dom.noteText.includes('证明闭合！') && r.dom.noteText.includes('已按你的话「' + CLOSED_WORDS + '」') && r.dom.noteText.includes(PRIOR_STEP) && r.dom.noteText.includes('由你的话翻译而来') && r.dom.noteText.includes("用 hwc' a 收尾即可"), r.dom.noteText)
    check('after-4: appended last tactic row is highlighted (20th / data-tactic-latest=1)', r.dom.tacticRows === 20 && r.dom.latestTacticRows === 1 && r.dom.latestTacticIsLast === true && r.dom.latestTacticText.includes(PRIOR_STEP), { rows: r.dom.tacticRows, latest: r.dom.latestTacticRows, isLast: r.dom.latestTacticIsLast, text: r.dom.latestTacticText })
    check('after-4: feedback bubble carries the site summary', r.feedbackBubble.includes('[最近输入：' + CLOSED_WORDS + '；最后一步：' + PRIOR_STEP + '；结果：closed；diag：0]'), { bubble: r.feedbackBubble })
  }
  if (both('before-4', 'after-4')) {
    const b = by('before-4')
    const a = by('after-4')
    check('compare-4: Before generic note + bare feedback vs After translated note + highlighted last step + feedback summary', b.dom.noteText.includes('证明闭合！') && !b.dom.noteText.includes("用 hwc' a 收尾即可") && b.feedbackBubble === '反馈证明卡 bug（' + PROOF_ID + '，阶段 20）：' && a.dom.noteText.includes("用 hwc' a 收尾即可") && a.dom.noteText.includes(CLOSED_WORDS) && a.dom.latestTacticRows === 1 && a.feedbackBubble.includes('最近输入：' + CLOSED_WORDS))
  }

  /* --------------------------------------------------------- verify JSONs */
  const meta = {
    capturedAt: new Date().toISOString(),
    dshVersion: (() => { try { return execFileSync(DSH_BIN, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim() } catch { return 'unknown' } })(),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    beforeRevision: BEFORE_REV,
    afterRevision: AFTER_REV,
    beforeKernel: BEFORE_KERNEL,
    afterKernel: AFTER_KERNEL,
    beforeKernelVersion: kernelVersion(BEFORE_KERNEL),
    afterKernelVersion: kernelVersion(AFTER_KERNEL),
    viewport: VIEWPORT,
    locale: LOCALE,
    theme: THEME,
    proofId: PROOF_ID,
    issuedQid: ISSUED_QID,
    fixtures: {
      state: 'stage-19 proof body (19 real steps) + issued_qid=I.11.pointwise-4 unanswered; no history/skipped entries',
      curlyStep: CURLY_STEP,
      bareStep: 'exact',
      closedWords: CLOSED_WORDS,
      mockTranslator: { step: PRIOR_STEP, note: "用 hwc' a 收尾即可" },
    },
  }
  const allChecks = Object.fromEntries(checkLabels.map((label) => [label, !failures.some((item) => item.startsWith(label + ' :: '))]))
  const sideOf = (label) => label.split('-')[0]
  const payloadFor = (side) => {
    const sideResults = Object.fromEntries(Object.entries(results).filter(([, r]) => r.side === side))
    return {
      ...meta,
      side,
      revision: side === 'before' ? BEFORE_REV : AFTER_REV,
      kernel: side === 'before' ? BEFORE_KERNEL : AFTER_KERNEL,
      kernelVersion: kernelVersion(side === 'before' ? BEFORE_KERNEL : AFTER_KERNEL),
      results: sideResults,
      checks: Object.fromEntries(Object.entries(allChecks).filter(([label]) => sideOf(label) === side || label.startsWith('compare'))),
      failures: failures.filter((item) => item.startsWith(side + '-') || item.startsWith('compare-')),
    }
  }
  fs.writeFileSync(path.join(DIR, 'before-verify.json'), JSON.stringify(payloadFor('before'), null, 2) + '\n', 'utf8')
  fs.writeFileSync(path.join(DIR, 'after-verify.json'), JSON.stringify(payloadFor('after'), null, 2) + '\n', 'utf8')

  for (const label of Object.keys(allChecks)) {
    const failed = !allChecks[label]
    console.log(`${failed ? '✗' : '✓'} ${label}${failed ? ' :: ' + failures.filter((item) => item.startsWith(label + ' :: ')).join('; ') : ''}`)
  }
  console.log(`\nBefore revision: ${BEFORE_REV}  (kernel ${BEFORE_KERNEL})`)
  console.log(`After  revision: ${AFTER_REV}  (kernel ${AFTER_KERNEL})`)
  console.log(`${failures.length === 0 ? 'ALL CHECKS PASSED' : failures.length + ' CHECK(S) FAILED'}`)
  for (const sc of selected) {
    const r = results[sc.id]
    console.log(`- ${sc.id}: turn ${r.turnMs}ms · kind=${r.dom.kind} · status=${r.dom.statusData} · translator=${r.translatorRequests} · rows=${r.dom.tacticRows} · body=${r.stateAfterTurn.proof_body_len} · qid=${r.stateAfterTurn.issued_qid === null ? 'null' : 'kept'}`)
  }
  if (failures.length > 0) process.exitCode = 1
} finally {
  try { if (ws !== null) ws.close() } catch { /* gone */ }
  cleanupAll()
  await sleep(800)
}
