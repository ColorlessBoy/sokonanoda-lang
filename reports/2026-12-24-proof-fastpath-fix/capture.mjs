/**
 * #353 Before/After real-application evidence: proof-card stale-body recovery,
 * giant diagnostic folding and P2 proof-card client reporting.
 *
 * Two comparisons, each captured on its own isolated DSH Web instance pair:
 *
 *   Comparison 1 (headline — stage-19 closure, authentic 19-step body):
 *     seed quiz state: issued_proof = set-theory/I.11/unit32-pointwise/isSup_pointwise,
 *       proof_body = the 19-step body from quiz-state-excerpt.json, proof_stage = 19.
 *     /sokonanoda-fast-think on → send `> <id> · 提交这一步\nexact hwc' a`
 *     (stub translator answers `{"step":"exact hwc' a","note":""}` for Before).
 *     Before: old rejected card, misleading `第 23 行` giant diagnostic, 3 translator
 *             calls, body stays 19.
 *     After:  proof CLOSED card (status closed, stage 20), 0 translator calls
 *             (explicit-tactic literal path), proof_done set.
 *
 *   Comparison 2 (stale-body UI; synthetic documented fixture):
 *     same 19-step body with step 11 replaced by `apply And.right (hh a) a`
 *     (line 23) — both kernels reject this at line 23 with
 *     elab-implicit-argument-unsolved (310-char message including 出路 ①).
 *     Before: old rejected card, `第 23 行`, 3 translator calls, no recovery button.
 *     After:  `旧步骤已失效` stale card, `第 11 步 · 第 23 行`, folded 出路 in
 *             <details>, primary `回到第 10 步` button (data-rewind=10), 0 translator
 *             calls, body unchanged; then a real click on `回到第 10 步` sends
 *             `> <id> · 回到第 10 步`, rewinds to stage 10 and shows the open card.
 *
 * Both sides always run their OWN revision's plugin + kernel:
 *   Before = origin/main worktree + its `target/debug/sokonanoda` build
 *   After  = this worktree (final branch) + its `target/debug/sokonanoda` build
 * Both are 1440×1000, zh-CN, light theme. Screenshots are real DSH Web windows
 * via CDP `Page.captureScreenshot`; DOM/state/log readings and screenshots
 * come from the same run.
 *
 *   node reports/2026-12-24-proof-fastpath-fix/capture.mjs
 *
 * Env overrides:
 *   PR353_BEFORE_WT        baseline worktree (default /tmp/pr353-before-wt;
 *                          created detached at origin/main when missing)
 *   PR353_CAP              scratch dir for isolated homes/servers (default /tmp/pr353cap)
 *   PR353_SCENARIOS        comma list: before-1,after-1,before-2,after-2 (default all)
 *   SOKONANODA_BEFORE_BIN  baseline kernel binary (default <BEFORE_WT>/target/debug/sokonanoda)
 *   SOKONANODA_AFTER_BIN   after kernel binary (default <REPO>/target/debug/sokonanoda)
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
const BEFORE_WT = process.env.PR353_BEFORE_WT || '/tmp/pr353-before-wt'
const CAP = process.env.PR353_CAP || '/tmp/pr353cap'
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const CDP_PORT = 9385
const VIEWPORT = { width: 1440, height: 1000 }
const LOCALE = 'zh-CN'
const THEME = 'light (default)'

const PROOF_ID = 'set-theory/I.11/unit32-pointwise/isSup_pointwise'
const ISSUED_QID = 'I.11.pointwise-4'
const STEP_TEXT = "exact hwc' a"
const USER_MESSAGE = `> ${PROOF_ID} · 提交这一步\n${STEP_TEXT}`
const MOCK_STEP_JSON = '{"step":"exact hwc\' a","note":""}'

/* The 19-step proof body from .artifacts/proof-card-20261224/quiz-state-excerpt.json
 * (step 11 = the old poison step). Embedded so the capture is rerunnable from the repo. */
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
/* Synthetic stale-body fixture (documented in README): same body, step 11 changed
 * to a step that remains rejected at line 23 under BOTH the baseline and fixed
 * kernels (`apply And.right (hh a) a`). */
const STALE_BODY = ORIGINAL_BODY.map((step, index) => (index === 10 ? 'apply And.right (hh a) a' : step))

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
if (!fs.existsSync(BEFORE_WT)) {
  fs.mkdirSync(path.dirname(BEFORE_WT), { recursive: true })
  execFileSync('git', ['-C', REPO, 'worktree', 'add', '--detach', BEFORE_WT, 'origin/main'], { stdio: 'inherit' })
}
const BEFORE_REV = git(BEFORE_WT, ['rev-parse', 'HEAD'])
const AFTER_REV = git(REPO, ['rev-parse', 'HEAD'])
if (!fs.existsSync(path.join(BEFORE_WT, 'dsh/plugins/sokonanoda-dsh/index.js'))) {
  throw new Error('baseline worktree has no plugin: ' + BEFORE_WT)
}
const BEFORE_KERNEL = process.env.SOKONANODA_BEFORE_BIN || path.join(BEFORE_WT, 'target/debug/sokonanoda')
const AFTER_KERNEL = process.env.SOKONANODA_AFTER_BIN || path.join(REPO, 'target/debug/sokonanoda')
/* Rerunnable by default: build any missing side's kernel from its own worktree
 * (`cargo build -p sokonanoda-cli --bin sokonanoda --locked`). An explicit
 * SOKONANODA_*_BIN override pointing at a missing file is still an error. */
function ensureKernel(file, cwd, side) {
  if (fs.existsSync(file)) return
  if (side === 'before' ? process.env.SOKONANODA_BEFORE_BIN : process.env.SOKONANODA_AFTER_BIN) {
    throw new Error(`${side} kernel override missing: ${file}`)
  }
  console.log(`[capture] ${side} kernel missing at ${file}; building it in ${cwd} (cargo build -p sokonanoda-cli --bin sokonanoda --locked)…`)
  execFileSync('cargo', ['build', '-p', 'sokonanoda-cli', '--bin', 'sokonanoda', '--locked'], { cwd, stdio: 'inherit', timeout: 1200000 })
  if (!fs.existsSync(file)) throw new Error(`cargo build did not produce ${file}`)
}
ensureKernel(BEFORE_KERNEL, BEFORE_WT, 'before')
ensureKernel(AFTER_KERNEL, REPO, 'after')
const kernelVersion = (file) => {
  try { return execFileSync(file, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim() } catch { return 'unknown' }
}

/* --------------------------------------------------------- scenario table */
const SCENARIOS = [
  {
    id: 'before-1', side: 'before', compare: '1', port: 3981, mockPort: 3991,
    fixture: 'original-19-step-body', body: ORIGINAL_BODY, expectStatus: 'rejected',
    kernel: BEFORE_KERNEL, worktree: BEFORE_WT, revision: BEFORE_REV,
    shot: 'before-1-rejected.png',
  },
  {
    id: 'after-1', side: 'after', compare: '1', port: 3982, mockPort: 3992,
    fixture: 'original-19-step-body', body: ORIGINAL_BODY, expectStatus: 'closed',
    kernel: AFTER_KERNEL, worktree: REPO, revision: AFTER_REV,
    shot: 'after-1-closed.png',
  },
  {
    id: 'before-2', side: 'before', compare: '2', port: 3983, mockPort: 3993,
    fixture: 'synthetic-stale-body-step11', body: STALE_BODY, expectStatus: 'rejected',
    kernel: BEFORE_KERNEL, worktree: BEFORE_WT, revision: BEFORE_REV,
    shot: 'before-2-rejected.png',
  },
  {
    id: 'after-2', side: 'after', compare: '2', port: 3984, mockPort: 3994,
    fixture: 'synthetic-stale-body-step11', body: STALE_BODY, expectStatus: 'stale',
    kernel: AFTER_KERNEL, worktree: REPO, revision: AFTER_REV,
    shot: 'after-2-stale.png', rewindShot: 'after-2-rewound.png', clickRewind: true,
  },
]
const only = (process.env.PR353_SCENARIOS || '').split(',').map((item) => item.trim()).filter((item) => item !== '')
const selected = only.length === 0 ? SCENARIOS : SCENARIOS.filter((sc) => only.includes(sc.id))
if (selected.length === 0) throw new Error('PR353_SCENARIOS selected no scenario: ' + process.env.PR353_SCENARIOS)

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
  /* Guard: isolated homes must stay absolute under the scratch dir (never the
   * repo root, never a stringified object like "[object Object]"). */
  if (typeof CAP !== 'string' || !path.isAbsolute(CAP) || CAP === REPO) {
    throw new Error('PR353_CAP must be an absolute scratch directory outside the repo, got ' + JSON.stringify(CAP))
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

function seedQuizState(dataDir, body) {
  const quizDir = path.join(dataDir, 'quiz')
  fs.mkdirSync(quizDir, { recursive: true })
  const state = {
    version: 1,
    session: '',
    order_mode: 'sequential',
    issued_qid: ISSUED_QID,
    issued_code: null,
    history: [],
    flow: { served: 0, lastExercise: 0 },
    issued_proof: PROOF_ID,
    proof_body: body,
    proof_done: {},
    proof_stage: { [PROOF_ID]: body.length },
    proof_skipped: [],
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
  /* Full-card screenshot: the goal card is taller than the 1440×1000 viewport
   * (19 tactics + goals + diagnostics + actions), so for the evidence image we
   * temporarily grow the viewport height to fit the last fence, scroll it to
   * the top of the chat area, capture, then restore 1440×1000. DOM readings are
   * always taken at 1440×1000 before this. */
  const shotCard = async (name) => {
    const box = await evaluate(`(() => {
      const fences = [...document.querySelectorAll('.dslc-fence')];
      const f = fences[fences.length - 1] || null;
      if (f === null) return null;
      f.scrollIntoView({ block: 'start' });
      const r = f.getBoundingClientRect();
      return { top: Math.ceil(r.top), height: Math.ceil(r.height) };
    })()`)
    if (box === null) return null
    const tall = Math.min(4200, Math.max(1000, Math.ceil(box.top + box.height + 90)))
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
/* Read the LAST rendered learn-card fence in the chat (the reply of this turn). */
const READ_CARD = `(() => {
  const fences = [...document.querySelectorAll('.dslc-fence')];
  const fence = fences[fences.length - 1] || null;
  const textOf = (node) => node === null || node === undefined ? '' : (node.innerText || node.textContent || '').trim();
  const q = (selector) => fence === null ? null : fence.querySelector(selector);
  const qa = (selector) => fence === null ? [] : [...fence.querySelectorAll(selector)];
  if (fence === null) return { fenceCount: 0, tail: document.body.innerText.slice(-600) };
  const chip = q('.dslc-chip[data-status]');
  const details = q('details.dslc-diag-details');
  const detailBody = details === null ? null : details.querySelector('.dslc-diag-details-body');
  const rewind = q('button[data-action="proof-rewind-stale"]');
  const submit = q('button[data-action="proof-submit"]');
  const input = q('[data-action="proof-step-input"]');
  const bubbles = [...document.querySelectorAll('[data-message-bubble]')].map((el) => (el.innerText || '').trim());
  return {
    fenceCount: fences.length,
    kind: fence.getAttribute('data-learn-card-fence') || '',
    cardText: fence.innerText,
    statusData: chip === null ? '' : (chip.getAttribute('data-status') || ''),
    statusText: textOf(chip),
    stageText: textOf(q('.dslc-proof-id')),
    metaText: textOf(q('.dslc-goal-meta')),
    noteText: textOf(q('.dslc-goal-note')),
    tacticRows: qa('.dslc-tactic-row').length,
    firstTacticText: textOf(q('.dslc-tactic-row')),
    goalCount: qa('.dslc-goal').length,
    diagCount: qa('.dslc-diag').length,
    diags: qa('.dslc-diag').map((row) => ({
      codeAttr: row.getAttribute('data-diag-code') || '',
      stepAttr: row.getAttribute('data-diag-step') || '',
      lineAttr: row.getAttribute('data-diag-line') || '',
      staleAttr: row.getAttribute('data-diag-stale') || '',
      codeText: textOf(row.querySelector('.dslc-diag-code')),
      msgText: textOf(row.querySelector('.dslc-diag-msg')),
      hintText: textOf(row.querySelector('.dslc-diag-hint')),
      detailsPresent: row.querySelector('details.dslc-diag-details') !== null,
    })),
    details: details === null ? null : {
      open: details.open === true,
      summaryText: textOf(details.querySelector('summary')),
      bodyText: textOf(detailBody),
      bodyLength: textOf(detailBody).length,
      innerText: textOf(details),
    },
    rewind: rewind === null ? null : {
      label: textOf(rewind),
      dataRewind: rewind.getAttribute('data-rewind') || '',
      className: rewind.className || '',
      isPrimary: (rewind.className || '').includes('dslc-proof-btn-primary'),
    },
    submit: submit === null ? null : {
      label: textOf(submit),
      className: submit.className || '',
      isPrimary: (submit.className || '').includes('dslc-proof-btn-primary'),
      disabled: submit.disabled === true,
    },
    input: input === null ? null : { value: input.value || '', placeholder: input.getAttribute('placeholder') || '' },
    buttonActions: qa('button[data-action]').map((b) => b.getAttribute('data-action')),
    bubbles,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    locale: document.documentElement.lang || navigator.language,
    theme: (document.documentElement.dataset.theme || document.body.dataset.theme || ''),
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

/* ---------------------------------------------------------- state/log reads */
function readState(dataDir) {
  const raw = readJson(path.join(dataDir, 'quiz', 'default.json'), {}) || {}
  const body = Array.isArray(raw.proof_body) ? raw.proof_body : []
  return {
    issued_proof: raw.issued_proof ?? null,
    proof_body: body,
    proof_body_len: body.length,
    proof_done: raw.proof_done ?? {},
    proof_stage: raw.proof_stage ?? {},
    proof_skipped: raw.proof_skipped ?? [],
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
function readClientReport(dataDir) {
  const file = path.join(dataDir, 'logs', 'client-report.log')
  const lines = readTailText(file, 400000).split('\n').filter((line) => line.trim() !== '')
  const entries = []
  for (const line of lines) {
    try { entries.push(JSON.parse(line)) } catch { /* partial */ }
  }
  return entries
}
function summarizeDecisions(entries) {
  return entries
    .filter((entry) => entry.event === 'fast' || entry.event === 'session' || entry.event === 'service-start')
    .map((entry) => {
      const out = { time: entry.time, event: entry.event, mode: entry.mode, rule: entry.rule, durationMs: entry.durationMs, ms: entry.ms, chars: entry.chars, text: entry.text }
      if (entry.proof !== undefined) out.proof = entry.proof
      return out
    })
}
function pickProofDecisions(summary, rule) {
  return summary.filter((item) => item.event === 'fast' && item.rule === rule)
}

/* --------------------------------------------------------- scenario runner */
async function captureScenario(d, sc, info) {
  const { home, data, mock } = info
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

  /* 2) send the proof step; wait for the goal card */
  const turnStartedAt = Date.now()
  await sendText(d, USER_MESSAGE)
  const fenceWait = await d.waitFor(`(() => {
    const fences = [...document.querySelectorAll('.dslc-fence')];
    if (fences.length === 0) return false;
    const last = fences[fences.length - 1];
    return last.querySelector('.dslc-chip[data-status]') !== null;
  })()`, 120000, 400)
  if (fenceWait < 0) {
    throw new Error(`${sc.id}: goal card never rendered; tail=` + (await d.evaluate('document.body.innerText')).slice(-1000))
  }
  const turnMs = Date.now() - turnStartedAt
  await sleep(900)
  await d.evaluate(`(() => { const fences = [...document.querySelectorAll('.dslc-fence')]; const last = fences[fences.length - 1]; if (last) last.scrollIntoView({ block: 'center' }); return true })()`)
  await sleep(400)
  const dom = await d.evaluate(READ_CARD)
  /* Snapshot the post-turn state/logs BEFORE any rewind click. */
  const stateAfterTurn = readState(data)
  const translatorRequestsAfterTurn = mock.translatorCount()
  const clientReportAfterTurn = readClientReport(data)
  const cardShot = await d.shotCard(sc.shot)
  let rewindDom = null
  let rewindCardShot = null
  let rewoundShotTaken = false
  let stateAfterRewind = null
  let translatorRequestsAfterRewind = null
  if (sc.clickRewind === true) {
    const clicked = await d.mouseClick('button[data-action="proof-rewind-stale"]')
    if (clicked !== null) {
      const rewoundWait = await d.waitFor(`(() => {
        const fences = [...document.querySelectorAll('.dslc-fence')];
        if (fences.length < 2) return false;
        const last = fences[fences.length - 1];
        const chip = last.querySelector('.dslc-chip[data-status]');
        return chip !== null && chip.getAttribute('data-status') === 'open' && last.innerText.includes('已回到第');
      })()`, 90000, 300)
      await sleep(900)
      rewindDom = await d.evaluate(READ_CARD)
      stateAfterRewind = readState(data)
      translatorRequestsAfterRewind = mock.translatorCount()
      if (rewoundWait >= 0) {
        rewindCardShot = await d.shotCard(sc.rewindShot)
        rewoundShotTaken = true
      }
    }
  }
  await sleep(400)

  const decisions = readDecisions(data)
  const clientReport = readClientReport(data)
  const serverLog = readTailText(logPath, 120000)
  return {
    id: sc.id, side: sc.side, compare: sc.compare, fixture: sc.fixture, expectStatus: sc.expectStatus,
    revision: sc.revision, kernel: sc.kernel, kernelVersion: kernelVersion(sc.kernel),
    userMessage: USER_MESSAGE, turnMs,
    dom,
    cardShot,
    rewindDom,
    rewindCardShot,
    rewoundShotTaken,
    stateAfterTurn,
    stateAfterRewind,
    translatorRequestsAfterRewind,
    clientReportAfterTurn: {
      proofCard: clientReportAfterTurn.filter((entry) => entry.stage === 'proof-card'),
      proofRewind: clientReportAfterTurn.filter((entry) => entry.stage === 'proof-rewind'),
    },
    decisions: summarizeDecisions(decisions),
    proofDecisions: decisions.filter((entry) => entry.event === 'fast' && typeof entry.rule === 'string' && /^proof-/.test(entry.rule)).map((entry) => ({
      time: entry.time, rule: entry.rule, durationMs: entry.durationMs, ms: entry.ms, proof: entry.proof, text: entry.text,
    })),
    translatorRequests: mock.requests.filter((item) => item.translator).length,
    allMockRequests: mock.requests.length,
    mockLog: mock.logFile,
    clientReport: {
      proofCard: clientReport.filter((entry) => entry.stage === 'proof-card'),
      proofRewind: clientReport.filter((entry) => entry.stage === 'proof-rewind'),
    },
    serverLog: {
      proofTryLines: serverLog.split('\n').filter((line) => line.includes('proof-try ')),
      proofTryRejectedLines: serverLog.split('\n').filter((line) => line.includes('proof-try-rejected')),
      proofStaleLines: serverLog.split('\n').filter((line) => line.includes('proof-stale')),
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
  const compare1 = () => by('before-1') !== undefined && by('after-1') !== undefined
  const compare2 = () => by('before-2') !== undefined && by('after-2') !== undefined

  if (by('before-1') !== undefined) {
    const r = by('before-1')
    check('before-1: goal card rendered', r.dom.fenceCount >= 1 && r.dom.kind === 'goal', { count: r.dom.fenceCount, kind: r.dom.kind })
    check('before-1: old rejected chip', r.dom.statusData === 'rejected' && r.dom.statusText === '这一步内核不认', { status: r.dom.statusData, text: r.dom.statusText })
    check('before-1: diagnostic shows only line 23 (old client, no step)', r.dom.diagCount === 1 && r.dom.diags[0].codeText.includes('elab-implicit-argument-unsolved') && r.dom.diags[0].codeText.includes('第 23 行') && !r.dom.diags[0].codeText.includes('第 11 步'), r.dom.diags)
    check('before-1: raw giant 出路 is unfolded in card body', r.dom.details === null && r.dom.diags[0].msgText.includes('出路 ①') && r.dom.diags[0].msgText.length > 500, { msgLen: r.dom.diags[0].msgText.length, details: r.dom.details })
    check('before-1: no recovery/rewind button', !r.dom.buttonActions.includes('proof-rewind-stale') && !r.dom.buttonActions.includes('proof-rewind'), r.dom.buttonActions)
    check('before-1: draft kept in input for retry', r.dom.input !== null && r.dom.input.value === STEP_TEXT, r.dom.input)
    check('before-1: 3 same-step translator calls', r.translatorRequests === 3, { translatorRequests: r.translatorRequests, mock: r.allMockRequests })
    check('before-1: 3 attempt-0/1/2 proof-try lines', r.serverLog.proofTryLines.length === 3, r.serverLog.proofTryLines)
    check('before-1: proof_body stays 19 steps and not closed', r.stateAfterTurn.proof_body_len === 19 && r.stateAfterTurn.proof_done[PROOF_ID] !== true && r.stateAfterTurn.issued_proof === PROOF_ID, { len: r.stateAfterTurn.proof_body_len, done: r.stateAfterTurn.proof_done, issued: r.stateAfterTurn.issued_proof })
    check('before-1: decisions line has no structured proof field (old host)', r.proofDecisions.some((item) => item.rule === 'proof-step' && item.proof === undefined), r.proofDecisions)
  }
  if (by('after-1') !== undefined) {
    const r = by('after-1')
    check('after-1: goal card rendered', r.dom.fenceCount >= 1 && r.dom.kind === 'goal', { count: r.dom.fenceCount, kind: r.dom.kind })
    check('after-1: closed chip and stage 20', r.dom.statusData === 'closed' && r.dom.statusText === '证明闭合' && r.dom.stageText.includes('阶段 20'), { status: r.dom.statusData, text: r.dom.statusText, stage: r.dom.stageText })
    check('after-1: no diagnostics / no goals left / no rewind', r.dom.diagCount === 0 && r.dom.goalCount === 0 && !r.dom.buttonActions.includes('proof-rewind-stale'), { diags: r.dom.diagCount, goals: r.dom.goalCount, buttons: r.dom.buttonActions })
    check('after-1: closed card offers 继续做题 and no submit/input', r.dom.buttonActions.includes('proof-continue') && r.dom.submit === null && r.dom.input === null, r.dom.buttonActions)
    check('after-1: 0 translator calls (explicit-tactic literal path)', r.translatorRequests === 0, { translatorRequests: r.translatorRequests, mock: r.allMockRequests })
    check('after-1: exactly 1 proof-try line with lit=1 and 0 rejected', r.serverLog.proofTryLines.length === 1 && r.serverLog.proofTryLines[0].includes('lit=1') && r.serverLog.proofTryRejectedLines.length === 0, { tries: r.serverLog.proofTryLines, rejected: r.serverLog.proofTryRejectedLines })
    check('after-1: state closed (issued_proof null, proof_body [], proof_done true, stage 20)', r.stateAfterTurn.issued_proof === null && r.stateAfterTurn.proof_body_len === 0 && r.stateAfterTurn.proof_done[PROOF_ID] === true && r.stateAfterTurn.proof_stage[PROOF_ID] === 20, r.stateAfterTurn)
    check('after-1: decisions proof field {outcome:closed, stage:20, attempts:0, literal:true}', r.proofDecisions.some((item) => item.rule === 'proof-step' && item.proof?.outcome === 'closed' && item.proof?.stage === 20 && item.proof?.attempts === 0 && item.proof?.literal === true), r.proofDecisions)
    check('after-1: client-report proof-card event {status:closed, cardstage:20, diags:0, stale:0}', r.clientReport.proofCard.length === 1 && r.clientReport.proofCard[0].proof === PROOF_ID && r.clientReport.proofCard[0].status === 'closed' && r.clientReport.proofCard[0].cardstage === '20' && r.clientReport.proofCard[0].diags === '0' && r.clientReport.proofCard[0].stale === '0', r.clientReport.proofCard)
  }
  if (by('before-2') !== undefined) {
    const r = by('before-2')
    check('before-2: goal card rendered', r.dom.fenceCount >= 1 && r.dom.kind === 'goal', { count: r.dom.fenceCount, kind: r.dom.kind })
    check('before-2: old rejected chip', r.dom.statusData === 'rejected' && r.dom.statusText === '这一步内核不认', { status: r.dom.statusData, text: r.dom.statusText })
    check('before-2: diagnostic shows only line 23 (old client, no step)', r.dom.diagCount === 1 && r.dom.diags[0].codeText.includes('elab-implicit-argument-unsolved') && r.dom.diags[0].codeText.includes('第 23 行') && !r.dom.diags[0].codeText.includes('第 11 步'), r.dom.diags)
    check('before-2: 出路 ① is unfolded in card body (no details)', r.dom.details === null && r.dom.diags[0].msgText.includes('出路 ①') && r.dom.diags[0].msgText.includes('And.right'), { msg: r.dom.diags[0].msgText })
    check('before-2: no recovery/rewind button', !r.dom.buttonActions.includes('proof-rewind-stale') && !r.dom.buttonActions.includes('proof-rewind'), r.dom.buttonActions)
    check('before-2: 3 same-step translator calls', r.translatorRequests === 3, { translatorRequests: r.translatorRequests, mock: r.allMockRequests })
    check('before-2: 3 proof-try lines', r.serverLog.proofTryLines.length === 3, r.serverLog.proofTryLines)
    check('before-2: proof_body stays 19 steps (stale body unchanged)', r.stateAfterTurn.proof_body_len === 19 && r.stateAfterTurn.issued_proof === PROOF_ID, { len: r.stateAfterTurn.proof_body_len, issued: r.stateAfterTurn.issued_proof })
    check('before-2: no proof-card client-report event (old client)', r.clientReport.proofCard.length === 0, r.clientReport.proofCard)
  }
  if (by('after-2') !== undefined) {
    const r = by('after-2')
    check('after-2: goal card rendered', r.dom.fenceCount >= 1 && r.dom.kind === 'goal', { count: r.dom.fenceCount, kind: r.dom.kind })
    check('after-2: stale chip 旧步骤已失效', r.dom.statusData === 'stale' && r.dom.statusText === '旧步骤已失效', { status: r.dom.statusData, text: r.dom.statusText })
    check('after-2: diagnostic shows 第 11 步 · 第 23 行', r.dom.diagCount === 1 && r.dom.diags[0].stepAttr === '11' && r.dom.diags[0].lineAttr === '23' && r.dom.diags[0].codeText.includes('第 11 步 · 第 23 行') && r.dom.diags[0].staleAttr === '1', r.dom.diags)
    check('after-2: summary stays concise and folds 出路 into <details>', r.dom.diags[0].msgText.length < 260 && !r.dom.diags[0].msgText.includes('出路 ①') && r.dom.details !== null && r.dom.details.open === false && r.dom.details.summaryText.includes('查看详情 / 出路'), { msgLen: r.dom.diags[0].msgText.length, details: r.dom.details })
    check('after-2: folded details keep full 出路 ①/②', r.dom.details !== null && r.dom.details.bodyText.includes('出路 ①') && r.dom.details.bodyText.includes('出路 ②') && r.dom.details.bodyLength > 100, r.dom.details)
    check('after-2: note names stale step 11 and rewind 10', r.dom.noteText.includes('第 11 步') && r.dom.noteText.includes('第 23 行') && r.dom.noteText.includes('回到第 10 步'), r.dom.noteText)
    check('after-2: primary rewind button data-rewind=10 label 回到第 10 步', r.dom.rewind !== null && r.dom.rewind.dataRewind === '10' && r.dom.rewind.label.includes('回到第 10 步') && r.dom.rewind.isPrimary === true, r.dom.rewind)
    check('after-2: submit demoted to secondary, input available, no draft', r.dom.submit !== null && r.dom.submit.isPrimary === false && r.dom.input !== null && r.dom.input.value === '', { submit: r.dom.submit, input: r.dom.input })
    check('after-2: 0 translator calls (stale short-circuit before translator)', r.translatorRequests === 0, { translatorRequests: r.translatorRequests, mock: r.allMockRequests })
    check('after-2: 1 proof-try lit=1 and 1 proof-stale fromStep=11 line=23', r.serverLog.proofTryLines.length === 1 && r.serverLog.proofTryLines[0].includes('lit=1') && r.serverLog.proofStaleLines.length === 1 && r.serverLog.proofStaleLines[0].includes('fromStep=11') && r.serverLog.proofStaleLines[0].includes('line=23'), { tries: r.serverLog.proofTryLines, stale: r.serverLog.proofStaleLines })
    check('after-2: proof_body stays 19 steps after stale turn', r.stateAfterTurn.proof_body_len === 19 && r.stateAfterTurn.issued_proof === PROOF_ID && r.stateAfterTurn.proof_body[10] === 'apply And.right (hh a) a', { len: r.stateAfterTurn.proof_body_len, issued: r.stateAfterTurn.issued_proof })
    check('after-2: decisions proof field {outcome:stale, stage:19, attempts:0, literal:true, staleStep:11}', r.proofDecisions.some((item) => item.rule === 'proof-step' && item.proof?.outcome === 'stale' && item.proof?.stage === 19 && item.proof?.attempts === 0 && item.proof?.literal === true && item.proof?.staleStep === 11), r.proofDecisions)
    check('after-2: client-report proof-card event {status:stale, cardstage:19, diags:1, stale:1}', r.clientReportAfterTurn.proofCard.length === 1 && r.clientReportAfterTurn.proofCard[0].proof === PROOF_ID && r.clientReportAfterTurn.proofCard[0].status === 'stale' && r.clientReportAfterTurn.proofCard[0].cardstage === '19' && r.clientReportAfterTurn.proofCard[0].diags === '1' && r.clientReportAfterTurn.proofCard[0].stale === '1', r.clientReportAfterTurn.proofCard)
    if (r.rewindDom !== null) {
      const rd = r.rewindDom
      check('after-2 rewind: clicked 回到第 10 步 opens a new open card at stage 10', rd.fenceCount >= 2 && rd.statusData === 'open' && rd.stageText.includes('阶段 10') && rd.cardText.includes('已回到第 10 步'), { fenceCount: rd.fenceCount, status: rd.statusData, stage: rd.stageText, note: rd.noteText })
      check('after-2 rewind: user bubble carries 回到第 10 步', rd.bubbles.some((bubble) => bubble.includes('回到第 10 步')), rd.bubbles)
      check('after-2 rewind: state truncated to 10 steps and stage 10', r.stateAfterRewind !== undefined && r.stateAfterRewind.proof_body_len === 10 && r.stateAfterRewind.proof_stage[PROOF_ID] === 10 && r.stateAfterRewind.issued_proof === PROOF_ID, r.stateAfterRewind)
      check('after-2 rewind: still 0 translator calls', r.translatorRequestsAfterRewind === 0, r.translatorRequestsAfterRewind)
      check('after-2 rewind: screenshot taken', r.rewoundShotTaken === true, r.rewoundShotTaken)
      check('after-2 rewind: client-report proof-rewind event logged and open-stage-10 card reported', r.clientReport.proofRewind.length === 1 && r.clientReport.proofCard.some((entry) => entry.status === 'open' && entry.cardstage === '10' && entry.stale === '0'), { rewind: r.clientReport.proofRewind, cards: r.clientReport.proofCard })
    } else {
      check('after-2 rewind: rewind button was clickable and produced a new card', false, r.dom.buttonActions)
    }
  }
  if (compare1()) {
    const b = by('before-1')
    const a = by('after-1')
    check('compare-1: Before stuck rejected (line 23, 3 translator calls, body 19) vs After closed (stage 20, 0 translator calls, proof_done)', b.dom.statusData === 'rejected' && b.translatorRequests === 3 && b.stateAfterTurn.proof_body_len === 19 && a.dom.statusData === 'closed' && a.translatorRequests === 0 && a.stateAfterTurn.proof_done[PROOF_ID] === true)
  }
  if (compare2()) {
    const b = by('before-2')
    const a = by('after-2')
    check('compare-2: Before rejected line-23 unfolded + no recovery vs After stale step-11 folded + rewind button', b.dom.statusData === 'rejected' && b.dom.diags[0].codeText.includes('第 23 行') && b.dom.rewind === null && b.translatorRequests === 3 && a.dom.statusData === 'stale' && a.dom.diags[0].stepAttr === '11' && a.dom.rewind?.dataRewind === '10' && a.dom.details?.open === false && a.translatorRequests === 0)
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
    stepText: STEP_TEXT,
    userMessage: USER_MESSAGE,
    fixtures: {
      'original-19-step-body': { source: '.artifacts/proof-card-20261224/quiz-state-excerpt.json', step11: ORIGINAL_BODY[10], expectedClosedAfter: true },
      'synthetic-stale-body-step11': { source: 'same 19 steps, step 11 replaced to remain rejected at line 23 under both kernels', step11: STALE_BODY[10], synthetic: true },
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
      kernelVersion: side === 'before' ? kernelVersion(BEFORE_KERNEL) : kernelVersion(AFTER_KERNEL),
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
    console.log(`- ${sc.id}: turn ${r.turnMs}ms · status=${r.dom.statusData} · translator=${r.translatorRequests} · proof-try=${r.serverLog.proofTryLines.length} · stale=${r.serverLog.proofStaleLines.length} · body=${r.stateAfterTurn.proof_body_len}`)
  }
  if (failures.length > 0) process.exitCode = 1
} finally {
  try { if (ws !== null) ws.close() } catch { /* gone */ }
  cleanupAll()
  await sleep(800)
}
