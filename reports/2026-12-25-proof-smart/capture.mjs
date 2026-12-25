/**
 * #357 Before/After real-application evidence: proof-card "smart" plan
 * (A state-aware intent routing / B natural-language reliability / C goal advisor).
 *
 * Nine comparisons on isolated DSH Web instances (each side runs its own plugin +
 * engine revision; same kernel build; 1440×1000, zh-CN, light theme; real clicks
 * + DOM readings + state snapshots + decisions.jsonl):
 *
 *   a1-continue          proof in flight + pending I.11.pointwise-4; send 继续做题
 *                        Before: pending question card (state policy #355), proof kept.
 *                        After:  same pending question card + note that proof progress is
 *                                kept and 「回到证明」 resumes it.
 *   a2-next              proof in flight, no pending; send 下一题
 *                        Before: resumes stage-19 open proof goal card.
 *                        After:  next choice question card (I.1.subset-1); proof kept.
 *   a3-swap              proof in flight + pending I.11.pointwise-4; send 换一题
 *                        Before: resumes proof card; pending qid untouched (not skipped).
 *                        After:  skips I.11.pointwise-4 into `skipped`, next choice question
 *                                card (I.11.pointwise-1); proof kept.
 *   a4-hint              proof in flight; send 提示
 *                        Before: falls back to the slow model (generic mock reply, no card).
 *                        After:  goal hint card (course hints) + folded
 *                                details[data-hint-suggestion="1"] with verified step
 *                                suggestion + use button; 0 write / 0 translator.
 *   a5-resume            proof in flight + pending I.11.pointwise-4; send 回到证明
 *                        Before: slow model generic reply.
 *                        After:  stage-19 open goal card; pending qid kept.
 *   c1-next-close-reopen proof in flight, no pending; send 下一步
 *                        Before: slow model generic reply.
 *                        After:  consult card [data-consult-kind="next"] with
 *                                [data-suggestion="1"] (exact hwc' a, why, 【确认闭合】);
 *                                click [data-action="proof-use-suggestion"] → closed card;
 *                                click [data-action="proof-reopen"] (data-reopen="19") →
 *                                open stage-19 goal card.
 *   b1-claim             in flight; send `> <id> · 提交这一步\n证明已经在条件里了`
 *                        Before: 1 translator call → closed card from translation; no
 *                                reopen button / no close-origin.
 *                        After:  0 translator calls → closed card from advisor; note names
 *                                `exact hwc' a` + assumption basis; [data-close-origin="claim"];
 *                                【撤销闭合】 → open stage 19.
 *   b2-question          in flight; same tag with body `证完了吗？`
 *                        Before: 1 translator call → closes the proof (bad write).
 *                        After:  0 translator calls, read-only consult/check note (still
 *                                1 goal / not closed); proof_body stays 19.
 *   b3-bare-exact        in flight; same tag with body `exact`
 *                        Before: rejected card, tactic-missing-arg, no suggestion.
 *                        After:  rejected card + suggestion block with verified
 *                                `exact hwc' a`; click use → closed card.
 *
 * Both sides use the same seed for a scenario, the same kernel binary, the same
 * viewport and the same mock translator/model. Each scenario runs in its own
 * isolated DSH_HOME / SOKO_DSH_DATA under /tmp/pr357cap (credentials are only
 * copied into the isolated DSH_HOME like the #355 harness; tokens are redacted
 * from the verify JSON).
 *
 *   node reports/2026-12-25-proof-smart/capture.mjs
 *
 * Env overrides:
 *   PR357_SIDE             before | after | both (default both; Before-only: before)
 *   PR357_SCENARIOS        comma list of scenario keys or ids, e.g.
 *                          a1-continue,a4-hint  or  before-a1-continue,after-a1-continue
 *   PR357_BEFORE_WT        baseline worktree (default /tmp/pr357-before-wt; created from
 *                          PR357_BEFORE_REV, default 62d41d99, if missing)
 *   PR357_BEFORE_REV       baseline revision used when creating the worktree
 *   PR357_CAP              scratch dir (default /tmp/pr357cap; must be /tmp/pr357*)
 *   PR357_PORT_BASE        first DSH Web port (default 3990; + compare index 0..8)
 *   PR357_MOCK_PORT_BASE   first mock LLM port (default 4000; + compare index 0..8)
 *   PR357_CDP_PORT         headless Chrome CDP port (default 9387)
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
const BEFORE_WT = process.env.PR357_BEFORE_WT || '/tmp/pr357-before-wt'
const BEFORE_REV = process.env.PR357_BEFORE_REV || '62d41d99'
const CAP = process.env.PR357_CAP || '/tmp/pr357cap'
const SIDE = String(process.env.PR357_SIDE || 'both').toLowerCase()
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const PORT_BASE = Number(process.env.PR357_PORT_BASE || 3990)
const MOCK_PORT_BASE = Number(process.env.PR357_MOCK_PORT_BASE || 4000)
const CDP_PORT = Number(process.env.PR357_CDP_PORT || 9387)
const VIEWPORT = { width: 1440, height: 1000 }
const LOCALE = 'zh-CN'
const THEME = 'light (default)'

const PROOF_ID = 'set-theory/I.11/unit32-pointwise/isSup_pointwise'
const ISSUED_QID = 'I.11.pointwise-4'
/* Engine sequential next qids (probed on the two seeds; `--advance --no-lesson --no-proof`):
 * no pending qid → I.1.subset-1 (path starts from the first question);
 * pending I.11.pointwise-4 skipped → I.11.pointwise-1 (stays in I.11). */
const NEXT_QID_A2 = 'I.1.subset-1'
const NEXT_QID_A3 = 'I.11.pointwise-1'
const STEP = "exact hwc' a"
const CLAIM_WORDS = '证明已经在条件里了'
const QUESTION_WORDS = '证完了吗？'
const BARE_STEP = 'exact'
const MOCK_STEP_JSON = JSON.stringify({ step: STEP, note: "用 hwc' a 收尾即可" })
const MOCK_MODEL_REPLY = '这是慢模型的通用回复（capture mock）。'
const MOCK_TITLE_REPLY = '做题会话'

/* The 19-step proof body of the real stage-19 state (quiz-state-excerpt / issue #355/#357). */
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

/* ------------------------------------------------------------ check ledger */
const checks = new Map()
const failures = []
function check(label, condition, detail) {
  if (!checks.has(label)) checks.set(label, { ok: true, fails: [] })
  if (condition === true) return true
  checks.get(label).ok = false
  const line = label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail))
  checks.get(label).fails.push(detail)
  failures.push(line)
  return false
}

/* --------------------------------------------------------------- helpers */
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
function norm(value) {
  return String(value ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}
function redact(text) {
  return String(text ?? '')
    .replace(/https?:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+/g, '<dsh-web-url-redacted>')
    .replace(/token=[A-Za-z0-9_-]+/g, 'token=<redacted>')
}
function kernelVersion(file) {
  try { return execFileSync(file, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim() } catch { return 'unknown' }
}

/* ------------------------------------------------------- worktrees/kernels */
if (!fs.existsSync(path.join(BEFORE_WT, 'dsh/plugins/sokonanoda-dsh/index.js'))) {
  if (fs.existsSync(BEFORE_WT)) throw new Error('baseline worktree has no plugin: ' + BEFORE_WT)
  fs.mkdirSync(path.dirname(BEFORE_WT), { recursive: true })
  execFileSync('git', ['-C', REPO, 'worktree', 'add', '--detach', BEFORE_WT, BEFORE_REV], { stdio: 'inherit' })
}
const BEFORE_REV_RESOLVED = git(BEFORE_WT, ['rev-parse', 'HEAD'])
const AFTER_REV_RESOLVED = git(REPO, ['rev-parse', 'HEAD'])
let AFTER_DIRTY = []
try {
  AFTER_DIRTY = execFileSync('git', ['-C', REPO, 'status', '--porcelain'], { encoding: 'utf8', timeout: 20000 })
    .split('\n').map((line) => line.trim()).filter((line) => line !== '')
} catch { AFTER_DIRTY = [] }
const DEFAULT_KERNEL = '/Users/penglingwei/Documents/lean/sokonanoda/sokonanoda-lang/target/release/sokonanoda'
const BEFORE_KERNEL = process.env.SOKONANODA_BEFORE_BIN || DEFAULT_KERNEL
const AFTER_KERNEL = process.env.SOKONANODA_AFTER_BIN || DEFAULT_KERNEL
for (const [file, side] of [[BEFORE_KERNEL, 'before'], [AFTER_KERNEL, 'after']]) {
  if (!fs.existsSync(file)) {
    throw new Error(`${side} kernel missing: ${file}; build it (cargo build -p sokonanoda-cli --bin sokonanoda --locked) or pass SOKONANODA_${side.toUpperCase()}_BIN`)
  }
}
if (typeof CAP !== 'string' || !CAP.startsWith('/tmp/pr357') || path.resolve(CAP) === REPO) {
  throw new Error('PR357_CAP must be a scratch dir under /tmp/pr357*, got ' + JSON.stringify(CAP))
}

/* --------------------------------------------------------- scenario table */
const CLAIM_MESSAGE = `> ${PROOF_ID} · 提交这一步\n${CLAIM_WORDS}`
const QUESTION_MESSAGE = `> ${PROOF_ID} · 提交这一步\n${QUESTION_WORDS}`
const BARE_MESSAGE = `> ${PROOF_ID} · 提交这一步\n${BARE_STEP}`

const COMPARES = [
  {
    key: 'a1-continue', pending: true, message: '继续做题',
    afterClicks: [],
  },
  {
    key: 'a2-next', pending: false, message: '下一题',
    afterClicks: [],
  },
  {
    key: 'a3-swap', pending: true, message: '换一题',
    afterClicks: [],
  },
  {
    key: 'a4-hint', pending: false, message: '提示',
    /* After: real click on the <summary> expands the folded suggestion; read-only, no write. */
    afterClicks: [
      { name: 'expand-hint', selector: 'details[data-hint-suggestion="1"] summary', domOnly: true, shot: 'a4-hint-expanded.png' },
    ],
  },
  {
    key: 'a5-resume', pending: true, message: '回到证明',
    afterClicks: [],
  },
  {
    key: 'c1-next-close-reopen', pending: false, message: '下一步',
    afterClicks: [
      { name: 'use-suggestion', selector: 'button[data-action="proof-use-suggestion"]', shot: 'c1-closed.png' },
      { name: 'reopen', selector: 'button[data-action="proof-reopen"]', shot: 'c1-reopen.png' },
    ],
  },
  {
    key: 'b1-claim', pending: false, message: CLAIM_MESSAGE,
    afterClicks: [
      { name: 'reopen', selector: 'button[data-action="proof-reopen"]', shot: 'b1-reopen.png' },
    ],
  },
  {
    key: 'b2-question', pending: false, message: QUESTION_MESSAGE,
    afterClicks: [],
  },
  {
    key: 'b3-bare-exact', pending: false, message: BARE_MESSAGE,
    afterClicks: [
      { name: 'use-suggestion', selector: 'button[data-action="proof-use-suggestion"]', shot: 'b3-closed.png' },
    ],
  },
]
const KEYS = COMPARES.map((item) => item.key)

const SIDE_LABEL = SIDE === 'both' ? 'both' : SIDE
if (!['before', 'after', 'both'].includes(SIDE)) throw new Error('PR357_SIDE must be before|after|both, got ' + JSON.stringify(SIDE))
const selectedRaw = (process.env.PR357_SCENARIOS || '').split(',').map((item) => item.trim()).filter((item) => item !== '')
function keyMatches(key, side) {
  if (selectedRaw.length === 0) return true
  return selectedRaw.includes(key) || selectedRaw.includes(`${side}-${key}`)
}
const sides = SIDE === 'both' ? ['before', 'after'] : [SIDE]
for (const side of sides) {
  if (!KEYS.some((key) => keyMatches(key, side))) {
    throw new Error(`PR357_SCENARIOS selected no scenario for side ${side}: ` + process.env.PR357_SCENARIOS)
  }
}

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

function prepareHome(sc) {
  const home = path.join(CAP, `home-${sc.id}`)
  const data = path.join(CAP, `data-${sc.id}`)
  if (typeof home !== 'string' || !path.isAbsolute(home) || !home.startsWith(CAP)) {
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

/* Seed: stage-19 proof in flight; `issued_qid=I.11.pointwise-4` unanswered where noted;
 * proof_done={}; order_mode='sequential'. */
function seedQuizState(dataDir, pending) {
  const quizDir = path.join(dataDir, 'quiz')
  fs.mkdirSync(quizDir, { recursive: true })
  const state = {
    version: 1,
    session: '',
    order_mode: 'sequential',
    issued_qid: pending ? ISSUED_QID : null,
    issued_at: pending ? '2026-12-25T05:30:00Z' : null,
    issued_code: null,
    history: [],
    flow: { served: 0, lastExercise: 0 },
    issued_proof: PROOF_ID,
    proof_body: ORIGINAL_BODY,
    proof_done: {},
    proof_stage: { [PROOF_ID]: ORIGINAL_BODY.length },
    proof_skipped: [],
    skipped: [],
  }
  fs.writeFileSync(path.join(quizDir, 'default.json'), JSON.stringify(state, null, 2) + '\n')
  return state
}

/* ------------------------------------------------------- mock translator */
/* One local mock for both the proof translator and the seria (main) model:
 *   - proof-translate requests → {"step":"exact hwc' a","note":"用 hwc' a 收尾即可"}
 *   - session-title requests   → a short neutral title
 *   - any other slow/model request → a short generic reply
 * `kind` is decided from the system prompt (never from state): translator requests
 * carry the tactic-translator system prompt; title requests start with
 * "Create a concise title"; everything else is the agent model. */
function startMock(sc) {
  const logFile = path.join(CAP, `mock-${sc.id}.jsonl`)
  const requests = []
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => { raw += chunk })
    req.on('end', () => {
      let parsed = null
      try { parsed = JSON.parse(raw) } catch { /* non-JSON */ }
      const messages = Array.isArray(parsed?.messages) ? parsed.messages : []
      const system = String(messages[0]?.content ?? '')
      const flat = messages.map((item) => {
        const content = item?.content
        if (typeof content === 'string') return content
        if (Array.isArray(content)) return content.map((part) => (part && typeof part.text === 'string' ? part.text : '')).join(' ')
        return ''
      }).join('\n')
      const isTranslate = /tactic 翻译器/.test(system) || (/sokonanoda/.test(system) && /翻译器/.test(system))
      const isTitle = !isTranslate && /^Create a concise title/.test(system)
      const kind = isTranslate ? 'translator' : isTitle ? 'title' : 'model'
      const content = kind === 'translator' ? MOCK_STEP_JSON : kind === 'title' ? MOCK_TITLE_REPLY : MOCK_MODEL_REPLY
      const entry = {
        at: new Date().toISOString(), kind, translator: kind === 'translator', stream: parsed?.stream === true,
        model: String(parsed?.model ?? ''), systemHead: norm(system).slice(0, 160), userHead: norm(flat).slice(-220),
      }
      requests.push(entry)
      fs.appendFileSync(logFile, JSON.stringify(entry) + '\n')
      const stream = parsed?.stream === true
      if (!stream) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          id: 'chatcmpl-pr357-' + requests.length, object: 'chat.completion',
          created: Math.floor(Date.now() / 1000), model: entry.model || 'capture-mock',
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
        }))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
      const base = { id: 'chatcmpl-pr357-' + requests.length, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: entry.model || 'capture-mock' }
      res.write('data: ' + JSON.stringify(Object.assign({}, base, { choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] })) + '\n\n')
      res.write('data: ' + JSON.stringify(Object.assign({}, base, { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })) + '\n\n')
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(sc.mockPort, '127.0.0.1', () => {
      resolve({
        server, requests, logFile,
        counts: () => ({
          translator: requests.filter((item) => item.kind === 'translator').length,
          title: requests.filter((item) => item.kind === 'title').length,
          model: requests.filter((item) => item.kind === 'model').length,
          total: requests.length,
        }),
      })
    })
  })
}

async function startServer(sc, home, data) {
  if (typeof home !== 'string' || !path.isAbsolute(home)) throw new Error(`${sc.id}: DSH_HOME must be absolute, got ${JSON.stringify(home)}`)
  if (typeof data !== 'string' || !path.isAbsolute(data)) throw new Error(`${sc.id}: SOKO_DSH_DATA must be absolute, got ${JSON.stringify(data)}`)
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
  const re = new RegExp(`http://127\\.0\\.0\\.1:${sc.port}/\\?token=([A-Za-z0-9_-]+)`)
  for (let i = 0; i < 250; i += 1) {
    const log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : ''
    const match = log.match(re)
    if (match !== null) return { child, url: `http://127.0.0.1:${sc.port}/?token=${match[1]}`, logPath }
    if (child.exitCode !== null) throw new Error(`dsh web (${sc.id}) exited: ` + redact(readTailText(logPath)))
    await sleep(200)
  }
  throw new Error(`dsh web (${sc.id}) did not print its token URL: ` + redact(readTailText(logPath)))
}

async function startScenario(sc) {
  const { home, data } = prepareHome(sc)
  const seed = seedQuizState(data, sc.pending)
  const mock = await startMock(sc)
  let server = null
  try {
    server = await startServer(sc, home, data)
  } catch (error) {
    try { mock.server.close() } catch { /* best effort */ }
    throw error
  }
  return { home, data, mock, seedRaw: seed, ...server }
}

async function stopScenario(info) {
  if (info === null || info === undefined) return
  const { child, mock } = info
  try { child.kill('SIGKILL') } catch { /* gone */ }
  await new Promise((resolve) => {
    if (child.exitCode !== null) return resolve()
    const timer = setTimeout(resolve, 3000)
    child.once('exit', () => { clearTimeout(timer); resolve() })
  })
  mock.server.closeAllConnections?.()
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 1500)
    try { mock.server.close(() => { clearTimeout(timer); resolve() }) } catch { clearTimeout(timer); resolve() }
  })
  await sleep(500)
}

/* -------------------------------------------------------------- CDP client */
function launchChrome() {
  const dir = path.join(CAP, 'chrome')
  fs.mkdirSync(dir, { recursive: true })
  const chrome = spawn(CHROME, [
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${dir}`, '--no-first-run', '--disable-gpu',
    '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${VIEWPORT.width},${VIEWPORT.height}`, '--lang=zh-CN', 'about:blank',
  ], { stdio: 'ignore' })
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
  const waitFor = async (expression, timeoutMs = 30000, stepMs = 250) => {
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      try { if (await evaluate(expression) === true) return Date.now() - started } catch { /* page navigating */ }
      await sleep(stepMs)
    }
    return -1
  }
  const mouseClickLast = async (selector) => {
    const rect = await evaluate(`(() => {
      const fences = [...document.querySelectorAll('.dslc-fence')];
      const last = fences[fences.length - 1] || null;
      if (last === null) return null;
      const el = last.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
    })()`)
    if (rect === null) return null
    await sleep(250)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
    return rect
  }
  /* Full-card screenshot: grow the viewport to fit the last fence, scroll to its top,
   * capture, restore 1440×1000. DOM readings are always taken first at 1440×1000. */
  const shotCard = async (name, extra = 180) => {
    const box = await evaluate(`(() => {
      const fences = [...document.querySelectorAll('.dslc-fence')];
      const f = fences[fences.length - 1] || null;
      if (f === null) return null;
      f.scrollIntoView({ block: 'start' });
      const r = f.getBoundingClientRect();
      return { top: Math.ceil(r.top), height: Math.ceil(r.height) };
    })()`)
    if (box === null) return null
    const tall = Math.min(5200, Math.max(VIEWPORT.height, Math.ceil(box.top + box.height + extra)))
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
    return { mode: 'card', tall, ...after }
  }
  /* Plain full-window shot for a slow-model reply (no card fence). */
  const shotModelReply = async (name) => {
    await evaluate(`(() => {
      const steps = [...document.querySelectorAll('[data-chat-node-key]')].filter((n) => n.getAttribute('data-chat-flow-kind') === 'assistant-step');
      const last = steps[steps.length - 1] || null;
      if (last !== null) last.scrollIntoView({ block: 'end' });
      return true;
    })()`)
    await sleep(450)
    await shot(name)
    return { mode: 'model-reply' }
  }
  return { send, evaluate, navigate, shot, shotCard, shotModelReply, waitFor, mouseClickLast }
}

/* --------------------------------------------------------- browser-side DOM */

/* Count the assistant-step nodes already rendered (one per assistant reply; the
 * `/sokonanoda-fast-think on` command node is NOT an assistant step). */
function countAssistants() {
  return [...document.querySelectorAll('[data-chat-node-key]')]
    .filter((node) => node.getAttribute('data-chat-flow-kind') === 'assistant-step').length
}

/* A new turn is complete when a new assistant-step node exists, is non-empty, and
 * is no longer streaming (either the markdown root or a card fence is streaming). */
function newReplyReady(beforeCount) {
  const steps = [...document.querySelectorAll('[data-chat-node-key]')]
    .filter((node) => node.getAttribute('data-chat-flow-kind') === 'assistant-step')
  if (steps.length <= beforeCount) return false
  const last = steps[steps.length - 1]
  if (last.querySelector('[data-streaming]')) return false
  if (last.querySelector('.dslc-fence.is-streaming')) return false
  if (String(last.innerText || '').trim().length === 0) return false
  return true
}

/* Comprehensive reading of the last card + conversation, evaluated in the page. */
function readDom() {
  const textOf = (node) => (node === null || node === undefined ? '' : String(node.innerText || node.textContent || '').replace(/\s+$/, '').trim())
  const rawOf = (node) => (node === null || node === undefined ? '' : String(node.textContent || '').replace(/\s+$/, '').trim())
  const attrOf = (el, name) => (el === null || el === undefined ? '' : (el.getAttribute(name) || ''))
  const norm = (value) => String(value === null || value === undefined ? '' : value)
    .replace(/\u00a0/g, ' ').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, ' ').trim()
  const flow = document.querySelector('[data-chat-flow]')
  const nodeEls = flow === null ? [] : [...flow.querySelectorAll('[data-chat-node-key]')]
  const steps = nodeEls.map((node) => ({
    kind: node.getAttribute('data-chat-flow-kind') || '',
    text: textOf(node),
    hasFence: node.querySelector('.dslc-fence') !== null,
  }))
  const assistantSteps = steps.filter((step) => step.kind === 'assistant-step')
  const lastAssistant = assistantSteps.length > 0 ? assistantSteps[assistantSteps.length - 1] : null
  const fences = [...document.querySelectorAll('.dslc-fence')]
  const last = fences.length > 0 ? fences[fences.length - 1] : null
  const q = (selector) => (last === null ? null : last.querySelector(selector))
  const qa = (selector) => (last === null ? [] : [...last.querySelectorAll(selector)])
  const btn = (b) => ({
    action: attrOf(b, 'data-action'), label: textOf(b), title: attrOf(b, 'title'),
    reopen: attrOf(b, 'data-reopen'), ariaPressed: attrOf(b, 'aria-pressed'), disabled: b.disabled === true,
  })
  const buttons = qa('button[data-action]').map(btn)
  const details = qa('details').map((d) => ({
    dataHintSuggestion: attrOf(d, 'data-hint-suggestion'),
    dataSuggestion: attrOf(d, 'data-suggestion'),
    open: d.open === true,
    summaryText: textOf(d.querySelector('summary')),
    visibleText: textOf(d),
    rawText: rawOf(d),
    useButtons: [...d.querySelectorAll('button[data-action]')].map(btn),
  }))
  const suggestions = qa('[data-suggestion]').map((el) => {
    const stepEl = el.querySelector('[data-suggestion-step]')
    const whyEl = el.querySelector('[data-suggestion-why]')
    const useEl = el.querySelector('button[data-action="proof-use-suggestion"]')
    return {
      attr: attrOf(el, 'data-suggestion'),
      tag: el.tagName,
      stepAttr: attrOf(stepEl, 'data-suggestion-step'),
      stepText: stepEl === null ? '' : norm(stepEl.textContent || ''),
      whyText: whyEl === null ? '' : norm(whyEl.textContent || ''),
      rawText: norm(el.textContent || ''),
      useButton: useEl === null ? null : btn(useEl),
      useButtonLabel: useEl === null ? '' : textOf(useEl),
    }
  })
  const useButtons = buttons.filter((b) => b.action === 'proof-use-suggestion')
  const reopenButtons = buttons.filter((b) => b.action === 'proof-reopen')
  const closeOrigins = []
  if (last !== null) {
    const v = attrOf(last, 'data-close-origin')
    if (v !== '') closeOrigins.push(v)
  }
  for (const el of qa('[data-close-origin]')) closeOrigins.push(attrOf(el, 'data-close-origin'))
  const consultKinds = []
  if (last !== null) {
    const v = attrOf(last, 'data-consult-kind')
    if (v !== '') consultKinds.push(v)
  }
  for (const el of qa('[data-consult-kind]')) consultKinds.push(attrOf(el, 'data-consult-kind'))
  const notes = qa('.dslc-goal-note').map(textOf)
  const rows = qa('.dslc-tactic-row')
  const latestRows = qa('.dslc-tactic-row[data-tactic-latest="1"]')
  const diags = qa('.dslc-diag').map((row) => ({
    codeAttr: attrOf(row, 'data-diag-code'),
    stepAttr: attrOf(row, 'data-diag-step'),
    lineAttr: attrOf(row, 'data-diag-line'),
    codeText: textOf(row.querySelector('.dslc-diag-code')),
    msgText: textOf(row.querySelector('.dslc-diag-msg')),
    rawText: norm(row.textContent || ''),
  }))
  const hintEls = qa('.dslc-proof-hint')
  const cardEl = last === null ? null : last.querySelector('[data-learn-card]')
  return {
    fenceCount: fences.length,
    kind: last === null ? '' : attrOf(last, 'data-learn-card-fence'),
    cardKind: cardEl === null ? '' : attrOf(cardEl, 'data-learn-card'),
    cardKind2: cardEl === null ? '' : attrOf(cardEl, 'data-kind'),
    fenceIsStreaming: last !== null && (last.classList.contains('is-streaming') || last.getAttribute('data-streaming') === '1'),
    fenceText: last === null ? '' : textOf(last),
    cardText: last === null ? '' : textOf(last),
    statusData: last === null ? '' : attrOf(q('.dslc-chip[data-status]'), 'data-status'),
    statusText: last === null ? '' : textOf(q('.dslc-chip[data-status]')),
    stageText: last === null ? '' : textOf(q('.dslc-proof-id')),
    notes: notes,
    noteText: notes.length > 0 ? notes[0] : '',
    actionHintText: notes.length > 0 ? notes[notes.length - 1] : '',
    codeText: last === null ? '' : textOf(q('.dslc-code-line')),
    stemText: last === null ? '' : textOf(q('.dslc-stem')),
    optionCount: last === null ? 0 : qa('.dslc-opt').length,
    tacticRows: rows.length,
    lastTacticText: rows.length > 0 ? textOf(rows[rows.length - 1]) : '',
    latestTacticRows: latestRows.length,
    latestTacticIsLast: latestRows.length === 1 && rows.length > 0 && latestRows[0] === rows[rows.length - 1],
    latestTacticText: latestRows.length > 0 ? textOf(latestRows[0]) : '',
    diagCount: diags.length,
    diags: diags,
    hints: hintEls.map((el) => norm(el.textContent || '')),
    buttons: buttons,
    useButtons: useButtons,
    reopenButtons: reopenButtons,
    suggestions: suggestions,
    details: details,
    closeOrigins: closeOrigins,
    consultKinds: consultKinds,
    inputPresent: q('[data-action="proof-step-input"]') !== null,
    inputValue: q('[data-action="proof-step-input"]') === null ? null : String(q('[data-action="proof-step-input"]').value || ''),
    feedbackButton: buttons.some((b) => b.action === 'proof-feedback'),
    continueButton: buttons.some((b) => b.action === 'proof-continue'),
    assistantSteps: assistantSteps,
    lastAssistantText: lastAssistant === null ? '' : lastAssistant.text,
    lastAssistantHasFence: lastAssistant === null ? false : lastAssistant.hasFence,
    assistantNodeCount: assistantSteps.length,
    bubbles: [...document.querySelectorAll('[data-message-bubble]')].map((el) => textOf(el)),
    bodyTail: document.body.innerText.slice(-1800),
  }
}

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
function stateSummary(raw) {
  const state = raw !== null && typeof raw === 'object' ? raw : {}
  const body = Array.isArray(state.proof_body) ? state.proof_body : []
  const skipped = Array.isArray(state.skipped) ? state.skipped : []
  const history = Array.isArray(state.history) ? state.history : []
  const proofSkipped = Array.isArray(state.proof_skipped) ? state.proof_skipped : []
  const proofDone = state.proof_done !== null && typeof state.proof_done === 'object' ? state.proof_done : {}
  return {
    issued_qid: state.issued_qid ?? null,
    issued_at: state.issued_at ?? null,
    issued_proof: state.issued_proof ?? null,
    proof_body: body,
    proof_body_len: body.length,
    proof_done: proofDone,
    proof_stage: state.proof_stage ?? {},
    proof_skipped: proofSkipped,
    skipped: skipped,
    history: history,
    qid_skipped: skipped.includes(ISSUED_QID),
    history_has_qid: history.some((entry) => entry && entry.qid === ISSUED_QID),
    history_proof_mark_count: history.filter((entry) => entry && entry.qid === PROOF_ID && entry.decision === 'mark-proof' && entry.solved === true).length,
    history_proof_entries: history.filter((entry) => entry && entry.qid === PROOF_ID).map((entry) => ({ decision: entry.decision, solved: entry.solved === true, stage: entry.stage })),
    last_proof_close: state.last_proof_close ?? null,
    proof_last_reject: state.proof_last_reject ?? null,
    proof_pending: state.proof_pending ?? null,
    proof_pending_suggestion: state.proof_pending_suggestion ?? null,
    last_decision: state.last_decision ?? null,
  }
}
function readDecisions(dataDir) {
  const file = path.join(dataDir, 'history', 'decisions.jsonl')
  const lines = readTailText(file, 400000).split('\n').filter((line) => line.trim() !== '')
  const entries = []
  for (const line of lines) {
    try { entries.push(JSON.parse(line)) } catch { /* partial */ }
  }
  return entries
}
function serverLogOf(logPath) {
  const text = redact(readTailText(logPath, 200000))
  const lines = text.split('\n').map((line) => line.replace(/\s+$/, '')).filter((line) => line !== '')
  const live = lines.filter((line) => !/^dsh web:/.test(line))
  return {
    routeLines: live.filter((line) => /route=/.test(line)),
    cardLines: live.filter((line) => /card fp=/.test(line)),
    proofLines: live.filter((line) => /proof-|proof |proof=|advisor|consult|reopen|hint|intent/i.test(line)),
    intentLines: live.filter((line) => /intent|advisor|consult|close|reopen|translator|suggest/i.test(line)),
    fallbackLines: live.filter((line) => /fallback|empty|error|timeout|fail/i.test(line)),
    lineCount: live.length,
    tail: live.slice(-60).join('\n'),
  }
}

/* --------------------------------------------------------- scenario runner */
async function captureScenario(d, sc, info) {
  const { data, mock, logPath } = info
  const stateBeforeRaw = readJson(path.join(data, 'quiz', 'default.json'), {})
  await d.navigate(info.url)
  await sleep(1000)
  await dismissDialogs(d)

  /* 1) enable the local fast path for this fresh session */
  await sendText(d, '/sokonanoda-fast-think on')
  const sessionsFile = path.join(data, 'sessions.json')
  let enabled = false
  for (let i = 0; i < 150; i += 1) {
    if (fs.existsSync(sessionsFile) && /:\s*true/.test(fs.readFileSync(sessionsFile, 'utf8'))) { enabled = true; break }
    await sleep(200)
  }
  if (!enabled) throw new Error(`${sc.id}: fast-think session never enabled; page=` + (await d.evaluate('document.body.innerText')).slice(-500))
  await sleep(1200)

  /* 2) send the learner action; wait for the reply (fast card or slow-model reply) */
  const beforeAssist = await d.evaluate(`(${countAssistants.toString()})()`)
  const beforeFences = await d.evaluate('document.querySelectorAll(".dslc-fence").length')
  const decisionsBase = readDecisions(data).length
  const t0 = Date.now()
  await sendText(d, sc.message)
  const waitMs = await d.waitFor(`(${newReplyReady.toString()})(${beforeAssist})`, 120000, 350)
  await sleep(1600)
  const dom = await d.evaluate(`(${readDom.toString()})()`)
  const newCard = dom.fenceCount > beforeFences && dom.lastAssistantHasFence === true
  const turnMs = Date.now() - t0
  const shotName = `${sc.side}-${sc.key}.png`
  const shotInfo = newCard ? await d.shotCard(shotName, 180) : await d.shotModelReply(shotName)
  const stateAfterRaw = readJson(path.join(data, 'quiz', 'default.json'), {})
  const counts = mock.counts()
  const decisionsAll = readDecisions(data)
  const result = {
    id: sc.id, key: sc.key, side: sc.side, revision: sc.revision, kernel: sc.kernel, kernelVersion: kernelVersion(sc.kernel),
    userMessage: sc.message, pendingSeed: sc.pending, seedQid: sc.pending ? ISSUED_QID : null,
    stateBefore: stateSummary(stateBeforeRaw),
    enabledFastThink: enabled, turnMs, waitMs, newCard,
    assistantSteps: dom.assistantSteps,
    assistantText: dom.lastAssistantText,
    modelReplyVisible: norm(dom.lastAssistantText).includes(norm(MOCK_MODEL_REPLY)),
    dom, shot: shotName, shotInfo,
    stateAfterTurn: stateSummary(stateAfterRaw), stateAfterTurnRaw: stateAfterRaw,
    stateUnchanged: JSON.stringify(stateAfterRaw) === JSON.stringify(stateBeforeRaw),
    translatorRequests: counts.translator, modelRequests: counts.model, titleRequests: counts.title,
    mockRequests: mock.requests.slice(),
    fastEvents: decisionsAll.slice(decisionsBase).filter((entry) => entry.event === 'fast'),
    decisionsAll,
    serverLog: serverLogOf(logPath),
    clicks: {},
  }

  /* 3) After-only real clicks (Before has no such affordances; do not fake clicks there). */
  const clickSteps = sc.side === 'after' ? (sc.afterClicks || []) : []
  for (const step of clickSteps) {
    const beforeA = await d.evaluate(`(${countAssistants.toString()})()`)
    const beforeF = await d.evaluate('document.querySelectorAll(".dslc-fence").length')
    const decisionsBeforeClick = readDecisions(data)
    const clicked = await d.mouseClickLast(step.selector)
    const record = { step: step.name, selector: step.selector, clicked: clicked !== null, rect: clicked, domOnly: step.domOnly === true }
    if (clicked === null) {
      record.error = 'selector not found in last fence'
      result.clicks[step.name] = record
      continue
    }
    if (step.domOnly === true) {
      await sleep(900)
      record.waitMs = 0
    } else {
      record.waitMs = await d.waitFor(`(${newReplyReady.toString()})(${beforeA})`, 120000, 350)
      await sleep(1600)
    }
    const cdom = await d.evaluate(`(${readDom.toString()})()`)
    const cstateRaw = readJson(path.join(data, 'quiz', 'default.json'), {})
    const ccounts = mock.counts()
    const cdecisions = readDecisions(data)
    record.newCard = cdom.fenceCount > beforeF && cdom.lastAssistantHasFence === true
    record.assistantText = cdom.lastAssistantText
    record.modelReplyVisible = norm(cdom.lastAssistantText).includes(norm(MOCK_MODEL_REPLY))
    record.dom = cdom
    record.stateAfter = stateSummary(cstateRaw)
    record.stateAfterRaw = cstateRaw
    record.stateUnchanged = step.domOnly === true
      ? JSON.stringify(cstateRaw) === JSON.stringify(stateAfterRaw)
      : false
    record.translatorRequests = ccounts.translator
    record.modelRequests = ccounts.model
    record.fastEvents = cdecisions.slice(decisionsBeforeClick.length).filter((entry) => entry.event === 'fast')
    record.shot = `${sc.side}-${step.shot}`
    record.shotInfo = record.newCard ? await d.shotCard(record.shot, 200) : await d.shotModelReply(record.shot)
    result.clicks[step.name] = record
  }

  /* Refresh whole-scenario evidence after the click turns (route/proof/card lines of
   * the click turns live in the same server log + decisions file; mock requests too). */
  result.serverLog = serverLogOf(logPath)
  result.decisionsAll = readDecisions(data)
  result.mockRequests = mock.requests.slice()
  result.mockCounts = mock.counts()
  return result
}

/* ------------------------------------------------------------- assertions */
const open19 = (st) => st.proof_done[PROOF_ID] !== true && st.issued_proof === PROOF_ID && st.proof_body_len === 19 && Number(st.proof_stage[PROOF_ID]) === 19
const closedState = (st) => st.proof_done[PROOF_ID] === true && st.issued_proof === null && st.proof_body_len === 0
const pendingIntact = (st) => st.issued_qid === ISSUED_QID && st.qid_skipped === false && st.history_has_qid === false
const noPending = (st) => st.issued_qid === null && st.skipped.length === 0
const lastClose20 = (st) => st.last_proof_close !== null && typeof st.last_proof_close === 'object' && st.last_proof_close.proofId === PROOF_ID && Number(st.last_proof_close.stage) === 20
const reopenedState = (st) => st.proof_done[PROOF_ID] !== true && st.issued_proof === PROOF_ID && st.proof_body_len === 19
  && st.history_proof_mark_count === 0 && (st.last_proof_close === null || st.last_proof_close === undefined)

function runSideChecks(side, R) {
  const ok = (label, condition, detail) => check(`${side}-${label}`, condition, detail)
  for (const key of Object.keys(R)) {
    const r = R[key]
    if (r === null || r === undefined || typeof r !== 'object' || typeof r.error === 'string') {
      ok(`${key}: capture completed`, false, { error: r && r.error })
      continue
    }
    const st = r.stateAfterTurn
    const dom = r.dom
    const cardText = norm([dom.cardText, dom.fenceText, dom.noteText].filter(Boolean).join(' '))
    const assistant = norm(r.assistantText)
    const notes = norm(dom.noteText)
    const totalTranslator = r.translatorRequests
    const totalModel = r.modelRequests
    if (side === 'before') {
      switch (key) {
        case 'a1-continue':
          ok('a1: returns the pending choice question I.11.pointwise-4', dom.kind === 'question' && norm(dom.codeText).includes(ISSUED_QID) && dom.optionCount === 4 && norm(dom.stemText).includes('上确界'), { kind: dom.kind, code: dom.codeText, options: dom.optionCount, stem: norm(dom.stemText).slice(0, 60) })
          ok('a1: pending qid + in-flight proof state kept (issued_qid kept, not skipped, 19-step body)', pendingIntact(st) && open19(st) && st.skipped.length === 0, { issued_qid: st.issued_qid, skipped: st.skipped, proof_body_len: st.proof_body_len })
          ok('a1: fast path only (1 fast event; 0 translator / 0 model calls)', r.fastEvents.length === 1 && totalTranslator === 0 && totalModel === 0, { fast: r.fastEvents.length, translator: totalTranslator, model: totalModel })
          break
        case 'a2-next':
          ok('a2: 下一题 resumes the stage-19 open goal card', dom.kind === 'goal' && dom.statusData === 'open' && norm(dom.stageText).includes('阶段 19') && dom.tacticRows === 19, { kind: dom.kind, status: dom.statusData, stage: dom.stageText, rows: dom.tacticRows })
          ok('a2: proof still in flight; no pending qid/history touched', noPending(st) && open19(st) && st.history.length === 0, { issued_qid: st.issued_qid, skipped: st.skipped, history: st.history, body: st.proof_body_len })
          ok('a2: fast path only (0 translator / 0 model calls)', r.fastEvents.length >= 1 && totalTranslator === 0 && totalModel === 0, { fast: r.fastEvents.length, translator: totalTranslator, model: totalModel })
          break
        case 'a3-swap':
          ok('a3: 换一题 still resumes the stage-19 open goal card', dom.kind === 'goal' && dom.statusData === 'open' && norm(dom.stageText).includes('阶段 19') && dom.tacticRows === 19, { kind: dom.kind, status: dom.statusData, stage: dom.stageText, rows: dom.tacticRows })
          ok('a3: pending I.11.pointwise-4 untouched (not skipped / not answered); proof 19 steps in flight', pendingIntact(st) && open19(st) && st.skipped.length === 0, { issued_qid: st.issued_qid, skipped: st.skipped, history_has_qid: st.history_has_qid, body: st.proof_body_len })
          ok('a3: fast path only (0 translator / 0 model calls)', r.fastEvents.length >= 1 && totalTranslator === 0 && totalModel === 0, { fast: r.fastEvents.length, translator: totalTranslator, model: totalModel })
          break
        case 'a4-hint':
          ok('a4: 提示 falls back to the slow model → generic mock reply, no card', r.modelReplyVisible === true && r.newCard === false && totalModel >= 1, { modelReplyVisible: r.modelReplyVisible, newCard: r.newCard, model: totalModel, assistant: assistant.slice(0, 120) })
          ok('a4: no hint card / no suggestion markup (0 translator, 0 fast events)', totalTranslator === 0 && r.fastEvents.length === 0 && dom.fenceCount === 0 && dom.suggestions.length === 0 && dom.useButtons.length === 0 && dom.hints.length === 0, { translator: totalTranslator, fast: r.fastEvents.length, fences: dom.fenceCount, hints: dom.hints.length })
          ok('a4: state untouched (state file unchanged; proof 19 steps in flight)', r.stateUnchanged === true && open19(st) && st.issued_qid === null, { unchanged: r.stateUnchanged, body: st.proof_body_len })
          break
        case 'a5-resume':
          ok('a5: 回到证明 falls back to the slow model → generic mock reply, no card', r.modelReplyVisible === true && r.newCard === false && totalModel >= 1, { modelReplyVisible: r.modelReplyVisible, newCard: r.newCard, model: totalModel })
          ok('a5: pending qid + proof untouched; 0 translator; 0 fast events', pendingIntact(st) && open19(st) && totalTranslator === 0 && r.fastEvents.length === 0, { issued_qid: st.issued_qid, skipped: st.skipped, body: st.proof_body_len, translator: totalTranslator, fast: r.fastEvents.length })
          ok('a5: state file unchanged', r.stateUnchanged === true, { unchanged: r.stateUnchanged })
          break
        case 'c1-next-close-reopen':
          ok('c1: 下一步 falls back to the slow model → generic mock reply, no card', r.modelReplyVisible === true && r.newCard === false && totalModel >= 1, { modelReplyVisible: r.modelReplyVisible, newCard: r.newCard, model: totalModel })
          ok('c1: no suggestion / consult / use-button markup exists on the reply', r.newCard === false && dom.suggestions.length === 0 && dom.consultKinds.length === 0 && dom.useButtons.length === 0, { newCard: r.newCard, suggestions: dom.suggestions.length, consult: dom.consultKinds, useButtons: dom.useButtons.length })
          ok('c1: state untouched; 0 translator; 0 fast events', r.stateUnchanged === true && open19(st) && totalTranslator === 0 && r.fastEvents.length === 0, { unchanged: r.stateUnchanged, body: st.proof_body_len, translator: totalTranslator, fast: r.fastEvents.length })
          break
        case 'b1-claim':
          ok('b1: 「证明已经在条件里了」 closes via 1 translator call', dom.kind === 'goal' && dom.statusData === 'closed' && norm(dom.stageText).includes('阶段 20') && totalTranslator === 1, { kind: dom.kind, status: dom.statusData, stage: dom.stageText, translator: totalTranslator })
          ok('b1: note is the #355 translated note; no close-origin / no 撤销闭合 button', notes.includes('已按你的话「' + CLAIM_WORDS + '」') && notes.includes(STEP) && notes.includes('由你的话翻译而来') && dom.closeOrigins.length === 0 && dom.reopenButtons.length === 0, { note: notes.slice(0, 220), closeOrigins: dom.closeOrigins, reopen: dom.reopenButtons.length })
          ok('b1: closed state (proof_done true, issued_proof null, body empty, history mark-proof ×1)', closedState(st) && st.history_proof_mark_count === 1 && st.last_proof_close === null, { done: st.proof_done, issued_proof: st.issued_proof, body: st.proof_body_len, mark: st.history_proof_mark_count, last_close: st.last_proof_close })
          ok('b1: appended 20th tactic row highlighted (latest=1)', dom.tacticRows === 20 && dom.latestTacticRows === 1 && norm(dom.latestTacticText).includes(STEP), { rows: dom.tacticRows, latest: dom.latestTacticRows, text: dom.latestTacticText })
          break
        case 'b2-question':
          ok('b2: 「证完了吗？」 is sent to the translator and closes the proof (bad write)', dom.kind === 'goal' && dom.statusData === 'closed' && norm(dom.stageText).includes('阶段 20') && totalTranslator === 1, { kind: dom.kind, status: dom.statusData, stage: dom.stageText, translator: totalTranslator })
          ok('b2: bad write persisted (proof_done true, issued_proof null, body empty, history mark-proof ×1)', closedState(st) && st.history_proof_mark_count === 1, { done: st.proof_done, issued_proof: st.issued_proof, body: st.proof_body_len, mark: st.history_proof_mark_count })
          break
        case 'b3-bare-exact':
          ok('b3: bare `exact` rejected with readable tactic-missing-arg diagnostic; draft kept', dom.kind === 'goal' && dom.statusData === 'rejected' && dom.diagCount >= 1 && dom.diags[0].codeAttr === 'tactic-missing-arg' && norm(dom.diags[0].msgText).includes('后面需要一个项') && norm(dom.diags[0].msgText).includes(STEP) && dom.inputValue === 'exact', { status: dom.statusData, diags: dom.diags, draft: dom.inputValue })
          ok('b3: no suggestion block / use button on the rejected card', dom.suggestions.length === 0 && dom.useButtons.length === 0, { suggestions: dom.suggestions.length, useButtons: dom.useButtons.length })
          ok('b3: proof stays at stage 19; 0 translator calls; fast path only', open19(st) && totalTranslator === 0 && r.fastEvents.length >= 1, { body: st.proof_body_len, translator: totalTranslator, fast: r.fastEvents.length })
          break
        default:
          ok(`${key}: known Before assertion set`, false, { key })
      }
      continue
    }
    /* ------------------------------------------------------------- After */
    switch (key) {
      case 'a1-continue':
        ok('a1: returns the pending choice question I.11.pointwise-4', dom.kind === 'question' && norm(dom.codeText).includes(ISSUED_QID) && dom.optionCount === 4 && norm(dom.stemText).includes('上确界'), { kind: dom.kind, code: dom.codeText, options: dom.optionCount })
        ok('a1: pending qid + in-flight proof state kept (issued_qid kept, not skipped, 19-step body)', pendingIntact(st) && open19(st) && st.skipped.length === 0, { issued_qid: st.issued_qid, skipped: st.skipped, proof_body_len: st.proof_body_len })
        ok('a1: reply mentions the preserved proof and that 「回到证明」 resumes it', assistant.includes('回到证明') && /(证明|19|阶段)/.test(assistant), { assistant: assistant.slice(0, 300) })
        ok('a1: fast path only (0 translator / 0 model calls)', r.fastEvents.length >= 1 && totalTranslator === 0 && totalModel === 0, { fast: r.fastEvents.length, translator: totalTranslator, model: totalModel })
        break
      case 'a2-next':
        ok('a2: 下一题 returns the next choice question card (' + NEXT_QID_A2 + ')', dom.kind === 'question' && norm(dom.codeText).includes(NEXT_QID_A2) && dom.optionCount === 4, { kind: dom.kind, code: dom.codeText, options: dom.optionCount })
        ok('a2: issued_qid=' + NEXT_QID_A2 + ', skipped empty; proof preserved at stage 19', st.issued_qid === NEXT_QID_A2 && st.skipped.length === 0 && open19(st), { issued_qid: st.issued_qid, skipped: st.skipped, body: st.proof_body_len })
        ok('a2: fast path only (0 translator / 0 model calls)', r.fastEvents.length >= 1 && totalTranslator === 0 && totalModel === 0, { fast: r.fastEvents.length, translator: totalTranslator, model: totalModel })
        break
      case 'a3-swap':
        ok('a3: 换一题 skips pending I.11.pointwise-4 and shows the next choice question (' + NEXT_QID_A3 + ')', dom.kind === 'question' && norm(dom.codeText).includes(NEXT_QID_A3) && dom.optionCount === 4 && st.qid_skipped === true && st.issued_qid === NEXT_QID_A3, { kind: dom.kind, code: dom.codeText, issued_qid: st.issued_qid, skipped: st.skipped })
        ok('a3: skipped contains I.11.pointwise-4; not answered (no history); proof preserved at stage 19', st.skipped.includes(ISSUED_QID) && st.history_has_qid === false && open19(st) && st.proof_skipped.length === 0, { skipped: st.skipped, history_has_qid: st.history_has_qid, body: st.proof_body_len, proof_skipped: st.proof_skipped })
        ok('a3: fast path only (0 translator / 0 model calls)', r.fastEvents.length >= 1 && totalTranslator === 0 && totalModel === 0, { fast: r.fastEvents.length, translator: totalTranslator, model: totalModel })
        break
      case 'a4-hint': {
        const fold = dom.details.find((d) => d.dataHintSuggestion === '1') || null
        const ex = r.clicks['expand-hint'] || null
        ok('a4: 提示 returns a hint goal card (not the slow model)', r.newCard === true && r.modelReplyVisible === false && dom.kind === 'goal' && totalModel === 0 && totalTranslator === 0, { kind: dom.kind, newCard: r.newCard, model: totalModel, translator: totalTranslator })
        ok('a4: card shows the course hints (思路/目标形态/关键件)', dom.hints.length >= 1 && norm(dom.cardText).includes('思路') && norm(dom.cardText).includes('关键件') && norm(dom.cardText).includes('课程提示'), { hints: dom.hints.length, card: norm(dom.cardText).slice(0, 220) })
        ok('a4: folded details[data-hint-suggestion="1"] holds a verified suggestion + use button', fold !== null && fold.open === false && norm(fold.rawText).includes(STEP) && fold.useButtons.some((b) => b.action === 'proof-use-suggestion') && fold.useButtons.some((b) => /用这一步|确认闭合/.test(norm(b.label))), { fold: fold === null ? null : { open: fold.open, summary: fold.summaryText, raw: norm(fold.rawText).slice(0, 240), buttons: fold.useButtons.map((b) => ({ action: b.action, label: b.label })) } })
        ok('a4: hint is read-only (proof stays 19 steps in flight; no closure / no mark-proof / no last_proof_close)', open19(st) && st.issued_qid === null && st.history_proof_mark_count === 0 && st.last_proof_close === null, { unchanged: r.stateUnchanged, body: st.proof_body_len, mark: st.history_proof_mark_count, last_close: st.last_proof_close })
        ok('a4: clicking the fold reveals the suggestion (real click on summary)', ex !== null && ex.clicked === true && ex.dom.details.some((d) => d.dataHintSuggestion === '1' && d.open === true && norm(d.visibleText).includes(STEP)) && open19(ex.stateAfter), { clicked: ex && ex.clicked, open: ex === null ? null : ex.dom.details.filter((d) => d.dataHintSuggestion === '1').map((d) => d.open), state: ex && { body: ex.stateAfter.proof_body_len, done: ex.stateAfter.proof_done, mark: ex.stateAfter.history_proof_mark_count }, unchanged: ex && ex.stateUnchanged })
        break
      }
      case 'a5-resume':
        ok('a5: 回到证明 returns the open stage-19 goal card for the proof', dom.kind === 'goal' && dom.statusData === 'open' && norm(dom.stageText).includes('阶段 19') && dom.tacticRows === 19, { kind: dom.kind, status: dom.statusData, stage: dom.stageText, rows: dom.tacticRows })
        ok('a5: pending I.11.pointwise-4 kept + proof still in flight (state not closed)', pendingIntact(st) && open19(st) && st.skipped.length === 0, { issued_qid: st.issued_qid, skipped: st.skipped, body: st.proof_body_len })
        ok('a5: fast path only (0 translator / 0 model calls)', r.fastEvents.length >= 1 && totalTranslator === 0 && totalModel === 0, { fast: r.fastEvents.length, translator: totalTranslator, model: totalModel })
        break
      case 'c1-next-close-reopen': {
        const sug = dom.suggestions.find((s) => s.attr === '1') || dom.suggestions[0] || null
        const cUse = r.clicks['use-suggestion'] || null
        const cReopen = r.clicks['reopen'] || null
        ok('c1: 下一步 returns a read-only consult card (not the slow model)', r.newCard === true && r.modelReplyVisible === false && dom.consultKinds.includes('next') && totalModel === 0 && totalTranslator === 0, { kind: dom.kind, consult: dom.consultKinds, newCard: r.newCard, model: totalModel, translator: totalTranslator })
        ok('c1: suggestion block [data-suggestion="1"] shows verified exact hwc\' a + why + 【确认闭合】', sug !== null && sug.attr === '1' && norm(sug.stepText).includes(STEP) && norm(sug.whyText).length > 0 && /hwc'|假设|目标/.test(norm(sug.whyText)) && dom.useButtons.some((b) => /确认闭合/.test(norm(b.label))), { suggestions: dom.suggestions.map((s) => ({ attr: s.attr, step: s.stepText, why: s.whyText })), useButtons: dom.useButtons.map((b) => ({ action: b.action, label: b.label })) })
        ok('c1: consult is read-only (proof 19 steps in flight; no closure / no mark-proof / no last_proof_close)', open19(st) && st.issued_qid === null && st.history_proof_mark_count === 0 && st.last_proof_close === null, { unchanged: r.stateUnchanged, body: st.proof_body_len, mark: st.history_proof_mark_count, last_close: st.last_proof_close })
        ok('c1: clicking 【确认闭合】 closes the proof at stage 20 (20th tactic highlighted, 0 translator)', cUse !== null && cUse.clicked === true && cUse.newCard === true && cUse.dom.kind === 'goal' && cUse.dom.statusData === 'closed' && norm(cUse.dom.stageText).includes('阶段 20') && cUse.dom.tacticRows === 20 && cUse.dom.latestTacticRows === 1 && norm(cUse.dom.latestTacticText).includes(STEP) && cUse.translatorRequests === 0, { clicked: cUse && cUse.clicked, kind: cUse && cUse.dom.kind, status: cUse && cUse.dom.statusData, stage: cUse && cUse.dom.stageText, rows: cUse && cUse.dom.tacticRows, latest: cUse && cUse.dom.latestTacticRows, translator: cUse && cUse.translatorRequests })
        ok('c1: closed state carries last_proof_close(20) + history mark-proof ×1 + reopen button data-reopen="19"', cUse !== null && closedState(cUse.stateAfter) && lastClose20(cUse.stateAfter) && cUse.stateAfter.history_proof_mark_count === 1 && cUse.dom.reopenButtons.length === 1 && String(cUse.dom.reopenButtons[0].reopen) === '19' && norm(cUse.dom.reopenButtons[0].label).includes('撤销闭合'), { state: cUse && { done: cUse.stateAfter.proof_done, last_close: cUse.stateAfter.last_proof_close, mark: cUse.stateAfter.history_proof_mark_count }, reopen: cUse && cUse.dom.reopenButtons })
        ok('c1: clicking 【撤销闭合】 reopens at stage 19 (proof_done removed, body 19, mark rolled back)', cReopen !== null && cReopen.clicked === true && cReopen.newCard === true && cReopen.dom.kind === 'goal' && cReopen.dom.statusData === 'open' && norm(cReopen.dom.stageText).includes('阶段 19') && cReopen.dom.tacticRows === 19 && cReopen.dom.inputPresent === true && reopenedState(cReopen.stateAfter) && Number(cReopen.stateAfter.proof_stage[PROOF_ID]) === 19 && cReopen.stateAfter.issued_qid === null && cReopen.stateAfter.skipped.length === 0 && cReopen.translatorRequests === 0, { clicked: cReopen && cReopen.clicked, kind: cReopen && cReopen.dom.kind, status: cReopen && cReopen.dom.statusData, stage: cReopen && cReopen.dom.stageText, rows: cReopen && cReopen.dom.tacticRows, state: cReopen && { done: cReopen.stateAfter.proof_done, issued_proof: cReopen.stateAfter.issued_proof, body: cReopen.stateAfter.proof_body_len, mark: cReopen.stateAfter.history_proof_mark_count, last_close: cReopen.stateAfter.last_proof_close, qid: cReopen.stateAfter.issued_qid }, translator: cReopen && cReopen.translatorRequests })
        break
      }
      case 'b1-claim': {
        const cReopen = r.clicks['reopen'] || null
        ok('b1: 「证明已经在条件里了」 closes with 0 translator calls (advisor shortcut)', dom.kind === 'goal' && dom.statusData === 'closed' && norm(dom.stageText).includes('阶段 20') && totalTranslator === 0 && totalModel === 0 && r.newCard === true, { kind: dom.kind, status: dom.statusData, stage: dom.stageText, translator: totalTranslator, model: totalModel })
        ok('b1: closed note names exact hwc\' a + the assumption basis', cardText.includes(STEP) && cardText.includes("hwc'") && /(假设|条件|前提|给出目标|对 a)/.test(cardText), { note: notes.slice(0, 260), card: cardText.slice(0, 300) })
        ok('b1: close origin = claim + 【撤销闭合】 button data-reopen="19"', dom.closeOrigins.includes('claim') && dom.reopenButtons.length === 1 && String(dom.reopenButtons[0].reopen) === '19' && norm(dom.reopenButtons[0].label).includes('撤销闭合'), { closeOrigins: dom.closeOrigins, reopen: dom.reopenButtons })
        ok('b1: closed state (last_proof_close stage 20, history mark-proof ×1) + 20th tactic highlighted', closedState(st) && lastClose20(st) && st.history_proof_mark_count === 1 && dom.tacticRows === 20 && dom.latestTacticRows === 1 && norm(dom.latestTacticText).includes(STEP), { done: st.proof_done, last_close: st.last_proof_close, mark: st.history_proof_mark_count, rows: dom.tacticRows, latest: dom.latestTacticRows })
        ok('b1: clicking 【撤销闭合】 reopens stage 19 open card (last_proof_close cleared, mark rolled back)', cReopen !== null && cReopen.clicked === true && cReopen.newCard === true && cReopen.dom.kind === 'goal' && cReopen.dom.statusData === 'open' && norm(cReopen.dom.stageText).includes('阶段 19') && cReopen.dom.tacticRows === 19 && cReopen.dom.inputPresent === true && reopenedState(cReopen.stateAfter) && Number(cReopen.stateAfter.proof_stage[PROOF_ID]) === 19 && cReopen.translatorRequests === 0 && cReopen.modelRequests === 0, { clicked: cReopen && cReopen.clicked, kind: cReopen && cReopen.dom.kind, status: cReopen && cReopen.dom.statusData, stage: cReopen && cReopen.dom.stageText, rows: cReopen && cReopen.dom.tacticRows, state: cReopen && { done: cReopen.stateAfter.proof_done, issued_proof: cReopen.stateAfter.issued_proof, body: cReopen.stateAfter.proof_body_len, mark: cReopen.stateAfter.history_proof_mark_count, last_close: cReopen.stateAfter.last_proof_close }, translator: cReopen && cReopen.translatorRequests })
        break
      }
      case 'b2-question': {
        const allText = norm([r.assistantText, dom.cardText, dom.noteText].join(' '))
        ok('b2: 「证完了吗？」 answered read-only by consult/check (0 translator, 0 model, no close)', r.newCard === true && r.modelReplyVisible === false && totalTranslator === 0 && totalModel === 0 && dom.consultKinds.includes('check'), { kind: dom.kind, consult: dom.consultKinds, newCard: r.newCard, translator: totalTranslator, model: totalModel })
        ok('b2: note says still 1 goal / not closed (not a closed card)', /(还差\s*1\s*个目标|1\s*个目标|还有\s*1\s*个目标|仍差\s*1\s*个目标)/.test(allText) && dom.statusData !== 'closed' && !norm(dom.statusText).includes('证明闭合'), { status: dom.statusData, statusText: dom.statusText, note: notes.slice(0, 220), all: allText.slice(0, 280) })
        ok('b2: proof_body stays 19, not closed (no proof_done / no last_proof_close / no history mark-proof)', open19(st) && st.history_proof_mark_count === 0 && st.last_proof_close === null, { body: st.proof_body_len, done: st.proof_done, mark: st.history_proof_mark_count, last_close: st.last_proof_close, unchanged: r.stateUnchanged, pending: st.proof_pending_suggestion })
        break
      }
      case 'b3-bare-exact': {
        const sug = dom.suggestions.find((s) => s.attr === '1') || dom.suggestions[0] || null
        const cUse = r.clicks['use-suggestion'] || null
        ok('b3: bare `exact` still rejected with tactic-missing-arg (draft kept, not auto-replaced)', dom.kind === 'goal' && dom.statusData === 'rejected' && dom.diagCount >= 1 && dom.diags[0].codeAttr === 'tactic-missing-arg' && norm(dom.diags[0].msgText).includes('后面需要一个项') && dom.inputValue === 'exact', { status: dom.statusData, diags: dom.diags, draft: dom.inputValue })
        ok('b3: rejected card now carries suggestion block [data-suggestion="1"] with exact hwc\' a + use button (0 translator)', sug !== null && sug.attr === '1' && norm(sug.stepText).includes(STEP) && dom.useButtons.some((b) => /用这一步|确认闭合/.test(norm(b.label))) && totalTranslator === 0, { suggestions: dom.suggestions.map((s) => ({ attr: s.attr, step: s.stepText, why: s.whyText })), useButtons: dom.useButtons.map((b) => ({ action: b.action, label: b.label })), translator: totalTranslator })
        ok('b3: suggestion is not auto-applied (proof stays 19: no proof_done / no mark-proof / no last_proof_close)', open19(st) && st.history_proof_mark_count === 0 && st.last_proof_close === null && totalModel === 0, { unchanged: r.stateUnchanged, body: st.proof_body_len, mark: st.history_proof_mark_count, last_close: st.last_proof_close, model: totalModel })
        ok('b3: clicking use-suggestion closes the proof at stage 20 (0 translator)', cUse !== null && cUse.clicked === true && cUse.newCard === true && cUse.dom.kind === 'goal' && cUse.dom.statusData === 'closed' && norm(cUse.dom.stageText).includes('阶段 20') && cUse.dom.tacticRows === 20 && cUse.dom.latestTacticRows === 1 && norm(cUse.dom.latestTacticText).includes(STEP) && cUse.translatorRequests === 0 && closedState(cUse.stateAfter) && lastClose20(cUse.stateAfter) && cUse.stateAfter.history_proof_mark_count === 1, { clicked: cUse && cUse.clicked, kind: cUse && cUse.dom.kind, status: cUse && cUse.dom.statusData, stage: cUse && cUse.dom.stageText, rows: cUse && cUse.dom.tacticRows, latest: cUse && cUse.dom.latestTacticRows, translator: cUse && cUse.translatorRequests, state: cUse && { done: cUse.stateAfter.proof_done, body: cUse.stateAfter.proof_body_len, mark: cUse.stateAfter.history_proof_mark_count, last_close: cUse.stateAfter.last_proof_close } })
        break
      }
      default:
        ok(`${key}: known After assertion set`, false, { key })
    }
  }
}

function runCompareChecks(RB, RA) {
  const ok = (label, condition, detail) => check(label, condition, detail)
  const b = (key) => (RB && RB[key] && typeof RB[key] === 'object' && typeof RB[key].error !== 'string' ? RB[key] : null)
  const a = (key) => (RA && RA[key] && typeof RA[key] === 'object' && typeof RA[key].error !== 'string' ? RA[key] : null)
  const pairs = [
    ['a1-continue', (rb, ra) => {
      const bothQuestion = rb.dom.kind === 'question' && ra.dom.kind === 'question' && norm(rb.dom.codeText).includes(ISSUED_QID) && norm(ra.dom.codeText).includes(ISSUED_QID)
      const bothKeep = pendingIntact(rb.stateAfterTurn) && open19(rb.stateAfterTurn) && pendingIntact(ra.stateAfterTurn) && open19(ra.stateAfterTurn)
      const afterMentions = norm(ra.assistantText).includes('回到证明')
      const beforeMentions = norm(rb.assistantText).includes('回到证明')
      ok('compare-a1: both return I.11.pointwise-4 and keep pending qid + proof in flight', bothQuestion && bothKeep, { beforeKind: rb.dom.kind, afterKind: ra.dom.kind, beforeQid: rb.stateAfterTurn.issued_qid, afterQid: ra.stateAfterTurn.issued_qid })
      ok('compare-a1: only After mentions 「回到证明」 / preserved proof progress', afterMentions && beforeMentions === false, { beforeMentions, afterMentions, afterText: norm(ra.assistantText).slice(0, 220) })
    }],
    ['a2-next', (rb, ra) => {
      ok('compare-a2: Before resumes the stage-19 proof card vs After issues the next choice question (' + NEXT_QID_A2 + ') with proof kept',
        rb.dom.kind === 'goal' && rb.dom.statusData === 'open' && norm(rb.dom.stageText).includes('阶段 19') && open19(rb.stateAfterTurn)
        && ra.dom.kind === 'question' && norm(ra.dom.codeText).includes(NEXT_QID_A2) && open19(ra.stateAfterTurn) && ra.stateAfterTurn.issued_qid === NEXT_QID_A2,
        { before: { kind: rb.dom.kind, status: rb.dom.statusData, stage: rb.dom.stageText }, after: { kind: ra.dom.kind, code: ra.dom.codeText, issued_qid: ra.stateAfterTurn.issued_qid } })
    }],
    ['a3-swap', (rb, ra) => {
      ok('compare-a3: Before resumes the proof and leaves I.11.pointwise-4 pending vs After skips it into skipped and issues the next choice question (' + NEXT_QID_A3 + '), proof kept',
        rb.dom.kind === 'goal' && rb.stateAfterTurn.issued_qid === ISSUED_QID && rb.stateAfterTurn.qid_skipped === false && open19(rb.stateAfterTurn)
        && ra.dom.kind === 'question' && ra.stateAfterTurn.qid_skipped === true && ra.stateAfterTurn.issued_qid === NEXT_QID_A3 && open19(ra.stateAfterTurn),
        { before: { kind: rb.dom.kind, qid: rb.stateAfterTurn.issued_qid, skipped: rb.stateAfterTurn.skipped }, after: { kind: ra.dom.kind, qid: ra.stateAfterTurn.issued_qid, skipped: ra.stateAfterTurn.skipped, code: ra.dom.codeText } })
    }],
    ['a4-hint', (rb, ra) => {
      const fold = ra.dom.details.find((d) => d.dataHintSuggestion === '1') || null
      ok('compare-a4: Before falls back to the slow model (generic reply, no card) vs After returns a hint goal card with folded suggestion',
        rb.modelReplyVisible === true && rb.newCard === false && rb.translatorRequests === 0
        && ra.modelReplyVisible === false && ra.newCard === true && ra.dom.kind === 'goal' && fold !== null && norm(fold.rawText).includes(STEP) && ra.translatorRequests === 0,
        { before: { model: rb.modelRequests, reply: norm(rb.assistantText).slice(0, 80) }, after: { kind: ra.dom.kind, fold: fold !== null, model: ra.modelRequests } })
      ok('compare-a4: neither side changes proof progress (read-only; no closure / no mark-proof)', open19(rb.stateAfterTurn) && open19(ra.stateAfterTurn) && rb.stateAfterTurn.history_proof_mark_count === 0 && ra.stateAfterTurn.history_proof_mark_count === 0 && rb.stateAfterTurn.last_proof_close === null && ra.stateAfterTurn.last_proof_close === null, { beforeUnchanged: rb.stateUnchanged, afterUnchanged: ra.stateUnchanged, beforeBody: rb.stateAfterTurn.proof_body_len, afterBody: ra.stateAfterTurn.proof_body_len })
    }],
    ['a5-resume', (rb, ra) => {
      ok('compare-a5: Before falls back to the slow model vs After reopens the stage-19 proof goal card and keeps the pending qid',
        rb.modelReplyVisible === true && rb.newCard === false
        && ra.modelReplyVisible === false && ra.newCard === true && ra.dom.kind === 'goal' && ra.dom.statusData === 'open' && norm(ra.dom.stageText).includes('阶段 19') && pendingIntact(ra.stateAfterTurn) && open19(ra.stateAfterTurn),
        { before: { reply: norm(rb.assistantText).slice(0, 80), qid: rb.stateAfterTurn.issued_qid }, after: { kind: ra.dom.kind, status: ra.dom.statusData, qid: ra.stateAfterTurn.issued_qid } })
    }],
    ['c1-next-close-reopen', (rb, ra) => {
      const sug = ra.dom.suggestions.find((s) => s.attr === '1') || ra.dom.suggestions[0] || null
      const cUse = ra.clicks && ra.clicks['use-suggestion'] || null
      const cReopen = ra.clicks && ra.clicks['reopen'] || null
      ok('compare-c1: Before falls back to the slow model with no suggestion vs After returns consult/next with suggestion, click closes, reopen returns stage 19',
        rb.modelReplyVisible === true && rb.newCard === false && rb.dom.suggestions.length === 0
        && ra.modelReplyVisible === false && ra.newCard === true && ra.dom.consultKinds.includes('next') && sug !== null && norm(sug.stepText).includes(STEP)
        && cUse !== null && cUse.dom.statusData === 'closed'
        && cReopen !== null && cReopen.dom.statusData === 'open' && norm(cReopen.dom.stageText).includes('阶段 19') && reopenedState(cReopen.stateAfter),
        { before: { reply: norm(rb.assistantText).slice(0, 80) }, after: { consult: ra.dom.consultKinds, step: sug && sug.stepText, close: cUse && cUse.dom.statusData, reopen: cReopen && { status: cReopen.dom.statusData, stage: cReopen.dom.stageText } } })
    }],
    ['b1-claim', (rb, ra) => {
      const cReopen = ra.clicks && ra.clicks['reopen'] || null
      ok('compare-b1: Before closes via 1 translator call (no undo) vs After closes via advisor with 0 translator calls, claim origin, note + 撤销闭合 → stage 19',
        rb.dom.statusData === 'closed' && rb.translatorRequests === 1 && rb.dom.reopenButtons.length === 0
        && ra.dom.statusData === 'closed' && ra.translatorRequests === 0 && ra.dom.closeOrigins.includes('claim') && ra.dom.reopenButtons.length === 1
        && norm(ra.cardText + ' ' + ra.dom.noteText + ' ' + ra.assistantText).includes(STEP)
        && cReopen !== null && cReopen.dom.statusData === 'open' && norm(cReopen.dom.stageText).includes('阶段 19') && reopenedState(cReopen.stateAfter),
        { before: { translator: rb.translatorRequests, reopen: rb.dom.reopenButtons.length }, after: { translator: ra.translatorRequests, closeOrigins: ra.dom.closeOrigins, reopen: cReopen && cReopen.dom.stageText } })
    }],
    ['b2-question', (rb, ra) => {
      ok('compare-b2: Before translates 「证完了吗？」 and closes the proof (bad write) vs After answers consult/check read-only, proof stays 19',
        rb.dom.statusData === 'closed' && closedState(rb.stateAfterTurn) && rb.translatorRequests === 1
        && ra.dom.statusData !== 'closed' && open19(ra.stateAfterTurn) && ra.stateAfterTurn.history_proof_mark_count === 0 && ra.stateAfterTurn.last_proof_close === null && ra.translatorRequests === 0 && ra.dom.consultKinds.includes('check'),
        { before: { status: rb.dom.statusData, body: rb.stateAfterTurn.proof_body_len, translator: rb.translatorRequests }, after: { status: ra.dom.statusData, consult: ra.dom.consultKinds, body: ra.stateAfterTurn.proof_body_len, translator: ra.translatorRequests } })
    }],
    ['b3-bare-exact', (rb, ra) => {
      const sug = ra.dom.suggestions.find((s) => s.attr === '1') || ra.dom.suggestions[0] || null
      const cUse = ra.clicks && ra.clicks['use-suggestion'] || null
      ok('compare-b3: both reject bare exact with tactic-missing-arg; Before has no suggestion vs After offers verified exact hwc\' a and clicking closes stage 20',
        rb.dom.statusData === 'rejected' && rb.dom.diags[0] && rb.dom.diags[0].codeAttr === 'tactic-missing-arg' && rb.dom.suggestions.length === 0 && rb.translatorRequests === 0
        && ra.dom.statusData === 'rejected' && ra.dom.diags[0] && ra.dom.diags[0].codeAttr === 'tactic-missing-arg' && sug !== null && norm(sug.stepText).includes(STEP) && ra.translatorRequests === 0
        && cUse !== null && cUse.dom.statusData === 'closed' && norm(cUse.dom.stageText).includes('阶段 20') && closedState(cUse.stateAfter),
        { before: { status: rb.dom.statusData, suggestions: rb.dom.suggestions.length }, after: { status: ra.dom.statusData, suggestions: ra.dom.suggestions.length, close: cUse && cUse.dom.statusData } })
    }],
  ]
  for (const [key, fn] of pairs) {
    const rb = b(key)
    const ra = a(key)
    if (rb === null || ra === null) {
      ok(`compare-${key.split('-')[0]}: both sides captured`, false, { before: rb !== null, after: ra !== null })
      continue
    }
    fn(rb, ra)
  }
}

/* ------------------------------------------------------------------- main */
const browser = launchChrome()
let ws = null
let currentInfo = null
const results = { }
const capturedSides = []
try {
  ws = await connectChrome()
  const d = makeDriver(ws)
  await d.send('Page.enable')
  await d.send('Runtime.enable')
  await d.send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false })

  for (const side of sides) {
    const sideResults = {}
    for (let index = 0; index < COMPARES.length; index += 1) {
      const base = COMPARES[index]
      if (!keyMatches(base.key, side)) continue
      const sc = {
        ...base,
        side,
        id: `${side}-${base.key}`,
        port: PORT_BASE + index,
        mockPort: MOCK_PORT_BASE + index,
        kernel: side === 'before' ? BEFORE_KERNEL : AFTER_KERNEL,
        worktree: side === 'before' ? BEFORE_WT : REPO,
        revision: side === 'before' ? BEFORE_REV_RESOLVED : AFTER_REV_RESOLVED,
      }
      process.stdout.write(`\n=== ${sc.id} (port ${sc.port}, mock ${sc.mockPort}, rev ${sc.revision.slice(0, 8)}) ===\n`)
      const startedAt = Date.now()
      try {
        currentInfo = await startScenario(sc)
        sideResults[base.key] = await captureScenario(d, sc, currentInfo)
        const r = sideResults[base.key]
        console.log(`  done ${Date.now() - startedAt}ms · card=${r.dom.kind || '(none)'} status=${r.dom.statusData || '-'} translator=${r.translatorRequests} model=${r.modelRequests} fast=${r.fastEvents.length} clicks=${Object.keys(r.clicks).join(',') || '-'}`)
      } catch (error) {
        sideResults[base.key] = { key: base.key, side, error: String((error && error.stack) || error) }
        console.log('  ERROR ' + String((error && error.message) || error))
      } finally {
        await stopScenario(currentInfo)
        currentInfo = null
      }
    }
    results[side] = sideResults
    capturedSides.push(side)
  }

  for (const side of capturedSides) runSideChecks(side, results[side])
  if (capturedSides.includes('before') && capturedSides.includes('after')) {
    runCompareChecks(results.before, results.after)
  }

  /* --------------------------------------------------------- verify JSONs */
  const meta = {
    capturedAt: new Date().toISOString(),
    issue: '#357',
    harness: 'reports/2026-12-25-proof-smart/capture.mjs',
    sideEnv: SIDE_LABEL,
    dshVersion: (() => { try { return execFileSync(DSH_BIN, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim() } catch { return 'unknown' } })(),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    beforeRevision: BEFORE_REV_RESOLVED,
    afterRevision: AFTER_REV_RESOLVED,
    afterWorktreeDirty: AFTER_DIRTY,
    worktrees: { before: BEFORE_WT, after: REPO },
    beforeKernel: BEFORE_KERNEL,
    afterKernel: AFTER_KERNEL,
    beforeKernelVersion: kernelVersion(BEFORE_KERNEL),
    afterKernelVersion: kernelVersion(AFTER_KERNEL),
    viewport: VIEWPORT,
    locale: LOCALE,
    theme: THEME,
    proofId: PROOF_ID,
    issuedQid: ISSUED_QID,
    expectedNextQid: { 'a2-next': NEXT_QID_A2, 'a3-swap': NEXT_QID_A3 },
    fixtures: {
      state: 'stage-19 isSup_pointwise (19-step real body) in flight; issued_qid=I.11.pointwise-4 unanswered only where noted (a1, a3, a5); proof_done={}; order_mode=sequential',
      pendingScenarios: COMPARES.filter((item) => item.pending).map((item) => item.key),
      claimWords: CLAIM_WORDS,
      questionWords: QUESTION_WORDS,
      bareStep: BARE_STEP,
      step: STEP,
      mockTranslator: { step: STEP, note: "用 hwc' a 收尾即可" },
      mockModelReply: MOCK_MODEL_REPLY,
      mockTitleReply: MOCK_TITLE_REPLY,
    },
  }
  const sideOf = (label) => label.split('-')[0]
  const allChecks = Object.fromEntries([...checks.keys()].map((label) => [label, checks.get(label).ok === true]))
  const payloadFor = (side) => {
    const sideResults = Object.fromEntries(Object.entries(results[side] || {}))
    return {
      ...meta,
      side,
      revision: side === 'before' ? BEFORE_REV_RESOLVED : AFTER_REV_RESOLVED,
      kernel: side === 'before' ? BEFORE_KERNEL : AFTER_KERNEL,
      kernelVersion: kernelVersion(side === 'before' ? BEFORE_KERNEL : AFTER_KERNEL),
      results: sideResults,
      checks: Object.fromEntries(Object.entries(allChecks).filter(([label]) => sideOf(label) === side || label.startsWith('compare'))),
      failures: failures.filter((item) => item.startsWith(side + '-') || item.startsWith('compare-')),
    }
  }
  for (const side of capturedSides) {
    fs.writeFileSync(path.join(DIR, `${side}-verify.json`), JSON.stringify(payloadFor(side), null, 2) + '\n', 'utf8')
  }

  /* ------------------------------------------------------------- printing */
  for (const [label, entry] of checks) {
    const failed = entry.ok !== true
    console.log(`${failed ? '✗' : '✓'} ${label}${failed ? ' :: ' + entry.fails.map((item) => JSON.stringify(item)).join('; ') : ''}`)
  }
  console.log(`\nBefore revision: ${BEFORE_REV_RESOLVED}  (worktree ${BEFORE_WT}; kernel ${BEFORE_KERNEL} ${kernelVersion(BEFORE_KERNEL)})`)
  console.log(`After  revision: ${AFTER_REV_RESOLVED}  (worktree ${REPO}; kernel ${AFTER_KERNEL} ${kernelVersion(AFTER_KERNEL)})`)
  if (AFTER_DIRTY.length > 0) console.log(`After worktree dirty (${AFTER_DIRTY.length} paths): ${AFTER_DIRTY.slice(0, 8).join(', ')}${AFTER_DIRTY.length > 8 ? ' …' : ''}`)
  console.log(`${failures.length === 0 ? 'ALL CHECKS PASSED' : failures.length + ' CHECK(S) FAILED'}`)
  for (const side of capturedSides) {
    for (const [key, r] of Object.entries(results[side] || {})) {
      if (r && typeof r.error === 'string') {
        console.log(`- ${side}-${key}: ERROR ${r.error.split('\n')[0]}`)
        continue
      }
      console.log(`- ${side}-${key}: turn ${r.turnMs}ms · card=${r.dom.kind || '(none)'} · status=${r.dom.statusData || '-'} · translator=${r.translatorRequests} · model=${r.modelRequests} · fast=${r.fastEvents.length} · body=${r.stateAfterTurn.proof_body_len}/done=${r.stateAfterTurn.proof_done[PROOF_ID] === true ? 'true' : 'false'} · qid=${r.stateAfterTurn.issued_qid === null ? 'null' : r.stateAfterTurn.issued_qid} · clicks=${Object.keys(r.clicks).map((name) => `${name}:${r.clicks[name].clicked ? 'ok' : 'MISSING'}`).join(',') || '-'}`)
    }
  }
  if (failures.length > 0) process.exitCode = 1
} finally {
  try { if (ws !== null) ws.close() } catch { /* gone */ }
  try { if (currentInfo !== null) await stopScenario(currentInfo) } catch { /* best effort */ }
  try { browser.kill('SIGKILL') } catch { /* gone */ }
  await sleep(700)
}
