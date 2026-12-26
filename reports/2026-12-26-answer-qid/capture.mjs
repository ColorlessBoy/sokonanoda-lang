/**
 * #359 Before/After real-application evidence: choice-option clicks carry the
 * question id, the server validates it, and grading feedback shows the id.
 *
 * Five real-app scenarios on isolated DSH Web instances per side (Before =
 * baseline commit 9aab61c4 in /tmp/ansqid-before-wt; After = the ticket worktree
 * HEAD at capture time). Each scenario starts from a FRESH isolated data dir
 * (no quiz state), reaches the first question card with `开始做题`, then:
 *
 *   a1-click-correct      click the CORRECT option on the current Q1 card.
 *                         Before: sends bare letter; reply feedback has no 题号;
 *                                 grades Q1, advances to Q2, history [Q1].
 *                         After:  sends `> <Q1>\n<letter>`; bubble shows the Q1
 *                                 quote + letter; feedback first line
 *                                 `题号：<Q1> · 你的选择：<letter>`; same grading.
 *   a2-click-wrong-retry  click a WRONG option on the current Q1 card (first wrong).
 *                         Before: retry hint (`❌ 这个不对，再想一次` + `💡`) with no 题号;
 *                                 same Q1 card re-sent; no grade / no advance.
 *                         After:  retry hint first line `题号：<Q1> · 你的选择：<wrong>`;
 *                                 same Q1 card re-sent; no grade / no advance.
 *   a3-old-card-click     reach Q1's card, send `换一题` (Q1 skipped, Q2 issued, the
 *                         old Q1 card stays clickable), then real-click Q1's CORRECT
 *                         option in the OLD Q1 fence.
 *                         Before: bare letter is graded against the CURRENT Q2
 *                                 (mis-grade: Q2 recorded correct, advances to Q3;
 *                                 Q1 never graded, no stale warning, no 题号).
 *                         After:  `> <Q1>\n<letter>` → stale reply naming Q1 and Q2
 *                                 and `没有记分` + current Q2 card re-sent; history
 *                                 unchanged (0), issued_qid stays Q2.
 *   a4-bare-letter-compat hand-type the bare correct letter in the composer (no click).
 *                         Before: graded, feedback no 题号, bubble bare letter.
 *                         After:  graded, feedback `题号：<Q1> · 你的选择：<letter>`,
 *                                 bubble still the bare letter (server adds nothing).
 *   a5-queued-click       send a free-text message that goes to the slow mock model
 *                         (mock delays the streaming reply ~9s), real-click the correct
 *                         option on Q1 while that turn is in flight (DSH queues it);
 *                         after the slow reply finishes the queued click is processed.
 *                         Before: queued `A` (bare) graded after the slow turn; no 题号.
 *                         After:  queued `> <Q1>\n<letter>` graded after the slow turn;
 *                                 feedback has `题号：<Q1> · 你的选择：<letter>`.
 *
 * Every action is a real composer send or a real CDP mouse click
 * (`Input.dispatchMouseEvent`); readings come from the rendered DOM at 1440×1000
 * (zh-CN, light theme), the quiz state file, `decisions.jsonl`, mock-request
 * records and the Host server log; screenshots are captured from the real app.
 * Tokens are redacted from all saved JSON/log slices.
 *
 *   node reports/2026-12-26-answer-qid/capture.mjs
 *
 * Env overrides:
 *   ANSWERQID_SIDE              before | after | both (default both)
 *   ANSWERQID_SCENARIOS         comma list of scenario keys or `<side>-<key>`, e.g.
 *                               a1-click-correct,a3-old-card-click
 *                               before-a2-click-wrong-retry,after-a2-click-wrong-retry
 *   ANSWERQID_BEFORE_WT         baseline worktree (default /tmp/ansqid-before-wt;
 *                               created from ANSWERQID_BEFORE_REV if missing)
 *   ANSWERQID_BEFORE_REV        baseline revision (default 9aab61c4)
 *   ANSWERQID_CAP               scratch dir (default /tmp/ansqidcap; must be /tmp/ansqid*)
 *   ANSWERQID_PORT_BASE         first DSH Web port (default 4100; before uses +0..+4,
 *                               after uses +20..+24)
 *   ANSWERQID_MOCK_PORT_BASE    first mock LLM port (default 4200; before +0..+4,
 *                               after +20..+24)
 *   ANSWERQID_CDP_PORT          headless Chrome CDP port (default 9395)
 *   SOKONANODA_BEFORE_BIN       baseline kernel binary
 *   SOKONANODA_AFTER_BIN        after kernel binary
 *   SOKONANODA_BIN              fallback kernel binary for both sides
 *   CHROME                      headless Chrome binary
 *   DSH_BIN                     dsh executable (default `dsh` from PATH)
 */
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(DIR, '../..')
const BEFORE_WT = process.env.ANSWERQID_BEFORE_WT || '/tmp/ansqid-before-wt'
const BEFORE_REV = process.env.ANSWERQID_BEFORE_REV || '9aab61c4'
const CAP = process.env.ANSWERQID_CAP || '/tmp/ansqidcap'
const SIDE = String(process.env.ANSWERQID_SIDE || 'both').toLowerCase()
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const PORT_BASE = Number(process.env.ANSWERQID_PORT_BASE || 4100)
const MOCK_PORT_BASE = Number(process.env.ANSWERQID_MOCK_PORT_BASE || 4200)
const CDP_PORT = Number(process.env.ANSWERQID_CDP_PORT || 9395)
const VIEWPORT = { width: 1440, height: 1000 }
const LOCALE = 'zh-CN'
const THEME = 'light (default)'

const DEFAULT_KERNEL = '/Users/penglingwei/Documents/lean/sokonanoda/sokonanoda-lang/target/release/sokonanoda'
const BEFORE_KERNEL = process.env.SOKONANODA_BEFORE_BIN || process.env.SOKONANODA_BIN || DEFAULT_KERNEL
const AFTER_KERNEL = process.env.SOKONANODA_AFTER_BIN || process.env.SOKONANODA_BIN || DEFAULT_KERNEL

const MOCK_MODEL_REPLY = '这是慢模型的通用回复（capture mock）。'
const MOCK_TITLE_REPLY = '做题会话'
const MOCK_SLOW_DELAY_MS = 9000
const FREE_TEXT = '这道题背后的知识点能展开讲讲吗？'

const SCENARIO_KEYS = [
  'a1-click-correct',
  'a2-click-wrong-retry',
  'a3-old-card-click',
  'a4-bare-letter-compat',
  'a5-queued-click',
]
const SCENARIO_DESCRIPTIONS = {
  'a1-click-correct': 'click the correct option on the current question card',
  'a2-click-wrong-retry': 'click a wrong option (first wrong attempt → retry hint)',
  'a3-old-card-click': '换一题 to Q2, then click Q1\'s correct option in the OLD Q1 card',
  'a4-bare-letter-compat': 'hand-type the bare correct letter (no click / no tag)',
  'a5-queued-click': 'click the correct option while a slow model turn is in flight (queued)',
}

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
function plain(value) {
  return norm(value).replace(/`/g, '').replace(/\*\*/g, '')
}
function redact(text) {
  return String(text ?? '')
    .replace(/https?:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+/g, '<dsh-web-url-redacted>')
    .replace(/token=[A-Za-z0-9_-]+/g, 'token=<redacted>')
}
function kernelVersion(file) {
  try { return execFileSync(file, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim() } catch { return 'unknown' }
}
function sha256File(file) {
  try { return execFileSync('shasum', ['-a', '256', file], { encoding: 'utf8', timeout: 20000 }).trim().split(/\s+/)[0] || '' } catch { return '' }
}
function readDecisions(dataDir) {
  const file = path.join(dataDir, 'history', 'decisions.jsonl')
  const lines = readTailText(file, 400000).split('\n').filter((line) => line.trim() !== '')
  const entries = []
  for (const line of lines) {
    try { entries.push(JSON.parse(line)) } catch { /* partial line */ }
  }
  return entries
}
function countKind(requests, kind) {
  return (Array.isArray(requests) ? requests : []).filter((item) => item && item.kind === kind).length
}
function mockCountsOf(requests) {
  return {
    translator: countKind(requests, 'translator'),
    title: countKind(requests, 'title'),
    model: countKind(requests, 'model'),
    total: Array.isArray(requests) ? requests.length : 0,
  }
}
function serverLogOf(logPath) {
  const raw = redact(readTailText(logPath, 200000))
  const lines = raw.split('\n').map((line) => line.replace(/\s+$/, '')).filter((line) => line !== '' && !/^dsh web:/.test(line))
  return {
    lineCount: lines.length,
    lines,
    routeLines: lines.filter((line) => /route=/.test(line)),
    cardLines: lines.filter((line) => /card fp=/.test(line)),
  }
}

/* ------------------------------------------------------- worktrees/kernels */
if (!fs.existsSync(path.join(BEFORE_WT, 'dsh/plugins/sokonanoda-dsh/index.js'))) {
  if (fs.existsSync(BEFORE_WT)) throw new Error('baseline worktree has no plugin: ' + BEFORE_WT)
  fs.mkdirSync(path.dirname(BEFORE_WT), { recursive: true })
  execFileSync('git', ['-C', REPO, 'worktree', 'add', '--detach', BEFORE_WT, BEFORE_REV], { stdio: 'inherit' })
}
const BEFORE_REV_RESOLVED = git(BEFORE_WT, ['rev-parse', 'HEAD'])
const AFTER_REV_RESOLVED = git(REPO, ['rev-parse', 'HEAD'])
function dirtyPaths(worktree) {
  try {
    return execFileSync('git', ['-C', worktree, 'status', '--porcelain'], { encoding: 'utf8', timeout: 20000 })
      .split('\n').map((line) => line.trim()).filter((line) => line !== '')
      .map((line) => {
        const m = /^[A-Z?!]{1,2}\s+(.*)$/.exec(line)
        return (m ? m[1] : line).split(' -> ').pop().trim()
      })
  } catch { return [] }
}
const BEFORE_DIRTY = dirtyPaths(BEFORE_WT)
const AFTER_DIRTY = dirtyPaths(REPO)
const AFTER_REPORT_DIRTY = AFTER_DIRTY.filter((file) => file === 'reports/2026-12-26-answer-qid' || file.startsWith('reports/2026-12-26-answer-qid/'))
const AFTER_RUNTIME_DIRTY = AFTER_DIRTY.filter((file) => !(file === 'reports/2026-12-26-answer-qid' || file.startsWith('reports/2026-12-26-answer-qid/')))
const AFTER_CODE_DIRTY = AFTER_RUNTIME_DIRTY.filter((file) => /^dsh\/plugins\/sokonanoda-dsh\/(client\.js|index\.js|lib\/[^/]+\.mjs)$/.test(file))

for (const [file, side] of [[BEFORE_KERNEL, 'before'], [AFTER_KERNEL, 'after']]) {
  if (!fs.existsSync(file)) {
    throw new Error(`${side} kernel missing: ${file}; build it (cargo build -p sokonanoda-cli --bin sokonanoda --locked) or pass SOKONANODA_${side.toUpperCase()}_BIN`)
  }
}
if (typeof CAP !== 'string' || !CAP.startsWith('/tmp/ansqid') || path.resolve(CAP) === REPO) {
  throw new Error('ANSWERQID_CAP must be a scratch dir under /tmp/ansqid*, got ' + JSON.stringify(CAP))
}

const SIDE_LABEL = SIDE === 'both' ? 'both' : SIDE
if (!['before', 'after', 'both'].includes(SIDE)) throw new Error('ANSWERQID_SIDE must be before|after|both, got ' + JSON.stringify(SIDE))
const selectedRaw = (process.env.ANSWERQID_SCENARIOS || '').split(',').map((item) => item.trim()).filter((item) => item !== '')
function keyMatches(key, side) {
  if (selectedRaw.length === 0) return true
  return selectedRaw.includes(key) || selectedRaw.includes(`${side}-${key}`)
}
const sides = SIDE === 'both' ? ['before', 'after'] : [SIDE]
for (const side of sides) {
  if (!SCENARIO_KEYS.some((key) => keyMatches(key, side))) {
    throw new Error(`ANSWERQID_SCENARIOS selected no scenario for side ${side}: ` + process.env.ANSWERQID_SCENARIOS)
  }
}

/* ------------------------------------------------------- question bank */
const BANK_CACHE = new Map()
function bankFor(worktree) {
  if (!BANK_CACHE.has(worktree)) {
    const bank = JSON.parse(fs.readFileSync(path.join(worktree, 'courses/set-theory/knowledge/data/questions.json'), 'utf8'))
    const map = new Map()
    for (const q of Array.isArray(bank.questions) ? bank.questions : []) {
      if (q && typeof q.id === 'string') map.set(q.id, q)
    }
    BANK_CACHE.set(worktree, map)
  }
  return BANK_CACHE.get(worktree)
}
function bankInfo(map, qid) {
  const q = map.get(qid)
  if (!q) return null
  return {
    id: q.id,
    answer: q.answer,
    correctLetter: Number.isInteger(q.answer) && q.answer >= 1 && q.answer <= 4 ? 'ABCD'[q.answer - 1] : '',
    prompt: q.prompt,
    options: Array.isArray(q.options) ? q.options : [],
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

/* ------------------------------------------------------------- mock LLM */
/* One local mock for proof-translator, session title and the slow model.
 *   - translator requests → MOCK translator JSON
 *   - session-title requests → a short neutral title (immediate)
 *   - everything else (the slow agent model) → MOCK_MODEL_REPLY after a 9s
 *     delay when streaming (a5 uses the delay to queue a click mid-turn).
 * `kind` is decided from the system prompt, never from state. */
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
      const content = kind === 'translator'
        ? JSON.stringify({ step: "exact hwc' a", note: "用 hwc' a 收尾即可" })
        : kind === 'title' ? MOCK_TITLE_REPLY : MOCK_MODEL_REPLY
      const stream = parsed?.stream === true
      const entry = {
        at: new Date().toISOString(), kind, stream, model: String(parsed?.model ?? ''),
        systemHead: norm(system).slice(0, 160), userHead: norm(flat).slice(-220),
      }
      requests.push(entry)
      fs.appendFileSync(logFile, JSON.stringify(entry) + '\n')
      const write = () => {
        if (!stream) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            id: 'chatcmpl-ansqid-' + requests.length, object: 'chat.completion',
            created: Math.floor(Date.now() / 1000), model: entry.model || 'capture-mock',
            choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
          }))
          return
        }
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
        const base = { id: 'chatcmpl-ansqid-' + requests.length, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: entry.model || 'capture-mock' }
        res.write('data: ' + JSON.stringify(Object.assign({}, base, { choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] })) + '\n\n')
        res.write('data: ' + JSON.stringify(Object.assign({}, base, { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })) + '\n\n')
        res.write('data: [DONE]\n\n')
        res.end()
      }
      if (kind === 'model') setTimeout(write, MOCK_SLOW_DELAY_MS)
      else write()
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(sc.mockPort, '127.0.0.1', () => {
      resolve({
        server, requests, logFile,
        counts: () => mockCountsOf(requests),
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

/* Fresh isolated data dir: no quiz state file, no sessions file, no history. */
async function startScenario(sc) {
  const { home, data } = prepareHome(sc)
  const mock = await startMock(sc)
  let server = null
  try {
    server = await startServer(sc, home, data)
  } catch (error) {
    try { mock.server.close() } catch { /* best effort */ }
    throw error
  }
  return { home, data, mock, ...server }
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
  /* Full-turn screenshot: scroll the chosen user bubble to the top, grow the
   * viewport so the last assistant step (feedback + card) is fully visible,
   * capture, restore 1440×1000. DOM readings are always taken at 1440×1000. */
  const shotTurn = async (name, fromUserBack = 0) => {
    const measure = async () => evaluate(`(() => {
      const nodes = [...document.querySelectorAll('[data-chat-node-key]')];
      const users = nodes.filter((n) => n.getAttribute('data-chat-flow-kind') === 'user');
      const assists = nodes.filter((n) => n.getAttribute('data-chat-flow-kind') === 'assistant-step');
      const back = ${Number(fromUserBack) || 0};
      const u = users[Math.max(0, users.length - 1 - back)] || null;
      const a = assists[assists.length - 1] || null;
      if (u === null || a === null) return null;
      u.scrollIntoView({ block: 'start' });
      return { top: Math.round(u.getBoundingClientRect().top), bottom: Math.round(a.getBoundingClientRect().bottom), userIndex: users.indexOf(u), assistantCount: assists.length };
    })()`)
    const first = await measure()
    if (first === null) return null
    const tall = Math.min(5200, Math.max(VIEWPORT.height, first.bottom + 130))
    await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: tall, deviceScaleFactor: 1, mobile: false })
    await sleep(500)
    const second = await measure()
    await sleep(400)
    await shot(name)
    await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false })
    await sleep(500)
    return { mode: 'turn', fromUserBack: Number(fromUserBack) || 0, first, second, tall, viewport: VIEWPORT }
  }
  return { send, evaluate, navigate, shot, shotTurn }
}

/* --------------------------------------------------------- browser-side DOM */
function countAssistants() {
  return [...document.querySelectorAll('[data-chat-node-key]')]
    .filter((node) => node.getAttribute('data-chat-flow-kind') === 'assistant-step').length
}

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

/* Comprehensive reading of the conversation: all fences (code/kind/options
 * with picked/pickable state), every assistant step's full text + text with
 * `.dslc-fence` removed (feedback only), and every user bubble (innerText,
 * textContent, quote previews). */
function readDom() {
  const textOf = (node) => (node === null || node === undefined ? '' : String(node.innerText || node.textContent || '').replace(/\s+$/, '').trim())
  const attrOf = (el, name) => (el === null || el === undefined ? '' : (el.getAttribute(name) || ''))
  const feedbackOf = (node) => {
    const clone = node.cloneNode(true)
    clone.querySelectorAll('.dslc-fence').forEach((el) => el.remove())
    clone.style.position = 'fixed'
    clone.style.left = '-100000px'
    clone.style.top = '0'
    clone.style.width = Math.max(240, Math.round(node.getBoundingClientRect().width || 640)) + 'px'
    clone.style.pointerEvents = 'none'
    document.body.appendChild(clone)
    const out = String(clone.innerText || clone.textContent || '').trim()
    clone.remove()
    return out
  }
  const fences = [...document.querySelectorAll('.dslc-fence')].map((f, index) => {
    const options = [...f.querySelectorAll('.dslc-opt')].map((o) => ({
      letter: attrOf(o, 'data-letter'),
      picked: attrOf(o, 'data-picked') === '1',
      pickable: attrOf(o, 'data-pickable') === '1',
      text: textOf(o.querySelector('.dslc-opttext')),
    }))
    const codeEl = f.querySelector('.dslc-code-line')
    return {
      index,
      kind: attrOf(f, 'data-learn-card-fence'),
      code: codeEl === null ? '' : String(codeEl.innerText || codeEl.textContent || '').trim(),
      pathText: textOf(f.querySelector('.dslc-path-line')),
      stem: textOf(f.querySelector('.dslc-stem')),
      optionCount: options.length,
      options,
      picked: options.filter((o) => o.picked).map((o) => o.letter),
      pickable: options.filter((o) => o.pickable).map((o) => o.letter),
      fenceText: textOf(f),
    }
  })
  const assistants = [...document.querySelectorAll('[data-chat-node-key]')]
    .filter((n) => n.getAttribute('data-chat-flow-kind') === 'assistant-step')
    .map((n) => ({ full: textOf(n), feedback: feedbackOf(n), hasFence: n.querySelector('.dslc-fence') !== null }))
  const bubbles = [...document.querySelectorAll('[data-message-bubble]')].map((el) => {
    const quotes = [...el.querySelectorAll('[data-quote-preview]')].map((q) => String(q.innerText || q.textContent || '').trim())
    return { text: String(el.innerText || '').replace(/\s+$/, '').trim(), raw: String(el.textContent || '').trim(), quoteCount: quotes.length, quotes }
  })
  const lastFence = fences.length > 0 ? fences[fences.length - 1] : null
  const lastAssistant = assistants.length > 0 ? assistants[assistants.length - 1] : null
  return {
    fenceCount: fences.length,
    fences,
    assistants,
    assistantCount: assistants.length,
    bubbles,
    lastFence,
    lastBubble: bubbles.length > 0 ? bubbles[bubbles.length - 1] : null,
    lastFeedback: lastAssistant === null ? '' : lastAssistant.feedback,
    lastAssistantFull: lastAssistant === null ? '' : lastAssistant.full,
    bodyTail: String(document.body.innerText || '').slice(-900),
  }
}

/* ------------------------------------------------------- action helpers */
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

const findFenceJs = (code) => code === null || code === undefined
  ? `fences[fences.length - 1]`
  : `fences.find((f) => { const c = f.querySelector('.dslc-code-line'); return c !== null && (c.textContent || '').trim() === ${JSON.stringify(code)}; })`

/* Real CDP mouse click on an option row. `code === null` targets the LAST
 * fence; otherwise the fence whose `.dslc-code-line` equals `code` (old card). */
async function clickOptionInFence(d, code, letter) {
  const locate = `(() => {
    const fences = [...document.querySelectorAll('.dslc-fence')];
    const f = ${findFenceJs(code)};
    if (!f) return { error: 'fence not found', fenceCount: fences.length };
    const index = fences.indexOf(f);
    const el = f.querySelector(${JSON.stringify('.dslc-opt[data-letter="' + letter + '"]')});
    if (!el) return { error: 'option not found', index, fenceCount: fences.length };
    el.scrollIntoView({ block: 'center' });
    return { index, fenceCount: fences.length, wasLastFence: index === fences.length - 1, fenceCode: ((f.querySelector('.dslc-code-line') || {}).textContent || '').trim(), pickableBefore: el.getAttribute('data-pickable') === '1', pickedBefore: el.getAttribute('data-picked') === '1' };
  })()`
  const pre = await d.evaluate(locate)
  if (!pre || pre.error) return { clicked: false, ...pre }
  await sleep(400)
  const rect = await d.evaluate(`(() => {
    const fences = [...document.querySelectorAll('.dslc-fence')];
    const f = fences[${Number(pre.index)}];
    if (!f) return null;
    const el = f.querySelector(${JSON.stringify('.dslc-opt[data-letter="' + letter + '"]')});
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
  })()`)
  if (!rect) return { clicked: false, error: 'option rect lost', ...pre }
  await sleep(250)
  await d.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y })
  await d.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  await d.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  return { clicked: true, letter, ...pre, rect }
}

async function waitNewReply(d, beforeCount, timeoutMs = 120000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    let ready = false
    try { ready = await d.evaluate(`(${newReplyReady.toString()})(${beforeCount})`) } catch { ready = false }
    if (ready === true) return Date.now() - started
    await sleep(300)
  }
  return -1
}

/* ---------------------------------------------------------- state reads */
function stateSummary(raw) {
  const state = raw !== null && typeof raw === 'object' ? raw : {}
  const history = Array.isArray(state.history) ? state.history : []
  const skipped = Array.isArray(state.skipped) ? state.skipped : []
  return {
    issued_qid: state.issued_qid ?? null,
    issued_at: state.issued_at ?? null,
    skipped,
    history,
    history_len: history.length,
    history_qids: history.map((entry) => entry && entry.qid),
    history_entries: history.map((entry) => ({
      qid: entry && entry.qid, choice: entry && entry.choice, correct: entry && entry.correct,
      decision: entry && entry.decision, at: entry && entry.at,
    })),
    streak: state.streak ?? null,
    wrong: state.wrong ?? null,
    seen: state.seen ?? null,
    order_mode: state.order_mode ?? null,
    last_card: state.last_card ?? null,
    last_decision_qid: state.last_decision && state.last_decision.qid ? state.last_decision.qid : null,
  }
}

function feedbackLines(text) {
  return String(text || '').split('\n').map((line) => line.replace(/\u00a0/g, ' ').trim()).filter((line) => line !== '')
}
function bubbleIsBare(bubble, letter) {
  return bubble !== null && bubble !== undefined && bubble.raw === letter && bubble.text === letter && bubble.quoteCount === 0
}
function bubbleIsQuoteWith(bubble, qid, letter) {
  if (bubble === null || bubble === undefined) return false
  const rawLines = String(bubble.raw || '').split('\n').map((line) => line.trim()).filter((line) => line !== '')
  const textLines = String(bubble.text || '').split('\n').map((line) => line.trim()).filter((line) => line !== '')
  return bubble.quoteCount === 1
    && bubble.quotes[0] === qid
    && rawLines.length === 2 && rawLines[0] === qid && rawLines[1] === letter
    && textLines.length === 2 && textLines[0] === qid && textLines[1] === letter
}
function hasQidHead(feedback, qid, letter) {
  const lines = feedbackLines(feedback)
  return lines.length > 0 && lines[0] === `题号：${qid} · 你的选择：${letter}`
}
function hasNoQid(feedback) {
  return !/题号/.test(String(feedback || '')) && !/你的选择/.test(String(feedback || ''))
}
function fenceByIndex(r, index) {
  return (r.fences || []).find((fence) => fence.index === index) || null
}
function fenceByCode(r, code) {
  return (r.fences || []).find((fence) => fence.code === code) || null
}
function oldFencePicked(r, letter) {
  const old = fenceByIndex(r, r.click.index)
  return old !== null && old.code === r.q1 && old.picked.length === 1 && old.picked[0] === letter && old.pickable.length === 0
    && old.options.every((o) => o.picked === (o.letter === letter) && o.pickable === false)
}

/* --------------------------------------------------------- scenario runner */
async function snapshotAfterTurn(d, info) {
  const dom = await d.evaluate(`(${readDom.toString()})()`)
  const raw = readJson(path.join(info.data, 'quiz', 'default.json'), null)
  const decisions = readDecisions(info.data)
  const requests = info.mock.requests.slice()
  const log = serverLogOf(info.logPath)
  return { dom, raw, state: stateSummary(raw), decisions, requests, log, mockCounts: mockCountsOf(requests) }
}

async function openFresh(d, sc, info) {
  await d.navigate(info.url)
  await sleep(1000)
  await dismissDialogs(d)
  await sendText(d, '/sokonanoda-fast-think on')
  const sessionsFile = path.join(info.data, 'sessions.json')
  let enabled = false
  for (let i = 0; i < 150; i += 1) {
    if (fs.existsSync(sessionsFile) && /:\s*true/.test(fs.readFileSync(sessionsFile, 'utf8'))) { enabled = true; break }
    await sleep(200)
  }
  if (!enabled) throw new Error(`${sc.id}: fast-think session never enabled; page=` + String(await d.evaluate('document.body.innerText')).slice(-500))
  await sleep(1200)
  return { enabled: true, sessions: readJson(sessionsFile, null) }
}

/* Reach the first question card from a fresh state: `开始做题`, then `继续`
 * until the last fence is a question card (loop cap 8, like the Host tests). */
async function warmUpToQuestion(d, sc, info) {
  const decisionsBase = readDecisions(info.data).length
  const reqBase = info.mock.requests.length
  const logBase = serverLogOf(info.logPath).lineCount
  const turns = []
  let msg = '开始做题'
  let dom = null
  let raw = null
  let assistantCount = await d.evaluate(`(${countAssistants.toString()})()`)
  const startedAt = Date.now()
  for (let i = 0; i < 8; i += 1) {
    const beforeA = assistantCount
    const t0 = Date.now()
    await sendText(d, msg)
    const waitMs = await waitNewReply(d, beforeA)
    await sleep(1500)
    dom = await d.evaluate(`(${readDom.toString()})()`)
    raw = readJson(path.join(info.data, 'quiz', 'default.json'), null)
    assistantCount = await d.evaluate(`(${countAssistants.toString()})()`)
    const lf = dom.fences.length > 0 ? dom.fences[dom.fences.length - 1] : null
    turns.push({
      message: msg, waitMs, turnMs: Date.now() - t0, fenceCount: dom.fenceCount,
      lastKind: lf ? lf.kind : '', lastCode: lf ? lf.code : '',
      issued_qid: raw && raw.issued_qid ? raw.issued_qid : null,
      historyLen: raw && Array.isArray(raw.history) ? raw.history.length : 0,
      assistantCount,
    })
    if (lf !== null && lf.kind === 'question' && raw !== null && typeof raw.issued_qid === 'string' && raw.issued_qid !== '' && lf.code === raw.issued_qid) break
    msg = '继续'
  }
  const lastFence = dom && dom.fences.length > 0 ? dom.fences[dom.fences.length - 1] : null
  if (lastFence === null || lastFence.kind !== 'question') {
    throw new Error(`${sc.id}: warm-up did not reach a question card within 8 turns: ` + JSON.stringify(turns))
  }
  const q1 = lastFence.code
  if (q1 === '') throw new Error(`${sc.id}: question card has no code`)
  if (raw === null || raw.issued_qid !== q1) throw new Error(`${sc.id}: card code ${q1} != state.issued_qid ${raw && raw.issued_qid}`)
  const q1Bank = bankInfo(sc.bank, q1)
  if (q1Bank === null) throw new Error(`${sc.id}: Q1 ${q1} not in question bank`)
  const decisions = readDecisions(info.data)
  const requests = info.mock.requests.slice()
  const log = serverLogOf(info.logPath)
  return {
    q1,
    q1Bank,
    q1CorrectLetter: q1Bank.correctLetter,
    q1Card: {
      code: q1, stem: lastFence.stem, optionCount: lastFence.optionCount,
      options: lastFence.options.map((o) => ({ letter: o.letter, text: o.text })),
    },
    turns,
    totalMs: Date.now() - startedAt,
    assistantCount,
    fenceCount: dom.fenceCount,
    stateRaw: raw,
    state: stateSummary(raw),
    dom,
    decisions,
    requests,
    log,
    warmupFastEvents: decisions.slice(decisionsBase).filter((entry) => entry.event === 'fast'),
    warmupNewMockRequests: requests.slice(reqBase),
    warmupNewServerLogLines: log.lines.slice(logBase),
  }
}

function baseRecord(sc, warm) {
  return {
    id: sc.id, key: sc.key, side: sc.side, revision: sc.revision, kernel: sc.kernel,
    q1: warm.q1,
    q1Bank: warm.q1Bank,
    q1CorrectLetter: warm.q1CorrectLetter,
    q1Card: warm.q1Card,
    warmup: warm.turns,
    warmupMs: warm.totalMs,
    warmupFenceCount: warm.fenceCount,
    warmupAssistantCount: warm.assistantCount,
    warmupFastEvents: warm.warmupFastEvents,
    warmupNewMockRequests: warm.warmupNewMockRequests,
    warmupNewServerLogLines: warm.warmupNewServerLogLines,
  }
}

function actionExtras(warm, snap, decisionsBefore, reqBefore, logBefore) {
  const newDecisions = snap.decisions.slice(decisionsBefore)
  const newMock = snap.requests.slice(reqBefore)
  const newLog = snap.log.lines.slice(logBefore)
  return {
    clickFastEvents: newDecisions.filter((entry) => entry.event === 'fast'),
    newDecisions,
    newMockRequests: newMock,
    newServerLogLines: newLog,
    newTranslatorRequests: countKind(newMock, 'translator'),
    newModelRequests: countKind(newMock, 'model'),
    newTitleRequests: countKind(newMock, 'title'),
  }
}

async function captureA1(d, sc, info) {
  const app = await openFresh(d, sc, info)
  const warm = await warmUpToQuestion(d, sc, info)
  const base = baseRecord(sc, warm)
  const q1 = warm.q1
  const letter = warm.q1CorrectLetter
  const decisionsBefore = readDecisions(info.data).length
  const reqBefore = info.mock.requests.length
  const logBefore = serverLogOf(info.logPath).lineCount
  const t0 = Date.now()
  const click = await clickOptionInFence(d, null, letter)
  const clickAt = new Date().toISOString()
  const waitMs = await waitNewReply(d, warm.assistantCount)
  await sleep(1500)
  const snap = await snapshotAfterTurn(d, info)
  const extras = actionExtras(warm, snap, decisionsBefore, reqBefore, logBefore)
  const nextQid = snap.state.issued_qid
  const shot = `${sc.side}-${sc.key}.png`
  const result = {
    ...base,
    action: 'click-correct-option',
    q1Letter: letter,
    click: { ...click, at: clickAt, waitMs, turnMs: Date.now() - t0 },
    nextQid,
    nextCardCode: snap.dom.lastFence ? snap.dom.lastFence.code : '',
    dom: snap.dom,
    fences: snap.dom.fences,
    lastFence: snap.dom.lastFence,
    assistants: snap.dom.assistants,
    bubbles: snap.dom.bubbles,
    lastBubble: snap.dom.lastBubble,
    feedback: snap.dom.lastFeedback,
    feedbackLines: feedbackLines(snap.dom.lastFeedback),
    stateBeforeAction: warm.state,
    stateBeforeActionRaw: warm.stateRaw,
    stateAfterTurn: snap.state,
    stateAfterTurnRaw: snap.raw,
    decisionsAll: snap.decisions,
    mockCounts: snap.mockCounts,
    newMockRequests: extras.newMockRequests,
    newTranslatorRequests: extras.newTranslatorRequests,
    newModelRequests: extras.newModelRequests,
    clickFastEvents: extras.clickFastEvents,
    newServerLogLines: extras.newServerLogLines,
    serverLog: snap.log,
    shot,
    shotInfo: null,
  }
  result.shotInfo = await d.shotTurn(shot, 1)
  return result
}

async function captureA2(d, sc, info) {
  const app = await openFresh(d, sc, info)
  const warm = await warmUpToQuestion(d, sc, info)
  const base = baseRecord(sc, warm)
  const q1 = warm.q1
  const wrongLetter = ['B', 'C', 'D', 'A'].find((item) => item !== warm.q1CorrectLetter)
  const decisionsBefore = readDecisions(info.data).length
  const reqBefore = info.mock.requests.length
  const logBefore = serverLogOf(info.logPath).lineCount
  const t0 = Date.now()
  const click = await clickOptionInFence(d, null, wrongLetter)
  const clickAt = new Date().toISOString()
  const waitMs = await waitNewReply(d, warm.assistantCount)
  await sleep(1500)
  const snap = await snapshotAfterTurn(d, info)
  const extras = actionExtras(warm, snap, decisionsBefore, reqBefore, logBefore)
  const shot = `${sc.side}-${sc.key}.png`
  const result = {
    ...base,
    action: 'click-wrong-option',
    q1Letter: warm.q1CorrectLetter,
    wrongLetter: wrongLetter,
    click: { ...click, at: clickAt, waitMs, turnMs: Date.now() - t0 },
    nextQid: snap.state.issued_qid,
    nextCardCode: snap.dom.lastFence ? snap.dom.lastFence.code : '',
    dom: snap.dom,
    fences: snap.dom.fences,
    lastFence: snap.dom.lastFence,
    assistants: snap.dom.assistants,
    bubbles: snap.dom.bubbles,
    lastBubble: snap.dom.lastBubble,
    feedback: snap.dom.lastFeedback,
    feedbackLines: feedbackLines(snap.dom.lastFeedback),
    stateBeforeAction: warm.state,
    stateBeforeActionRaw: warm.stateRaw,
    stateAfterTurn: snap.state,
    stateAfterTurnRaw: snap.raw,
    stateChangedByAction: JSON.stringify(snap.raw) !== JSON.stringify(warm.stateRaw),
    decisionsAll: snap.decisions,
    mockCounts: snap.mockCounts,
    newMockRequests: extras.newMockRequests,
    newTranslatorRequests: extras.newTranslatorRequests,
    newModelRequests: extras.newModelRequests,
    clickFastEvents: extras.clickFastEvents,
    newServerLogLines: extras.newServerLogLines,
    serverLog: snap.log,
    shot,
    shotInfo: null,
  }
  result.shotInfo = await d.shotTurn(shot, 1)
  return result
}

async function captureA3(d, sc, info) {
  const app = await openFresh(d, sc, info)
  const warm = await warmUpToQuestion(d, sc, info)
  const base = baseRecord(sc, warm)
  const q1 = warm.q1
  const letter = warm.q1CorrectLetter

  /* Step 1: 换一题 → skips Q1, issues Q2; Q1's old card stays on screen. */
  const swapDecisionsBefore = readDecisions(info.data).length
  const swapReqBefore = info.mock.requests.length
  const swapLogBefore = serverLogOf(info.logPath).lineCount
  const swapT0 = Date.now()
  await sendText(d, '换一题')
  const swapWaitMs = await waitNewReply(d, warm.assistantCount)
  await sleep(1500)
  const snapSwap = await snapshotAfterTurn(d, info)
  const swapExtras = actionExtras(warm, snapSwap, swapDecisionsBefore, swapReqBefore, swapLogBefore)
  const q2 = snapSwap.state.issued_qid
  const q2Bank = bankInfo(sc.bank, q2)
  if (q2Bank === null) throw new Error(`${sc.id}: Q2 ${q2} not in question bank`)
  const q1FenceAfterSwap = snapSwap.dom.fences.find((fence) => fence.code === q1) || null
  const setupDoneAt = Date.now()
  const setupShot = `${sc.side}-${sc.key}-setup.png`
  const setupShotInfo = await d.shotTurn(setupShot, 1)

  /* Step 2: real-click Q1's correct option in the OLD Q1 fence. */
  const clickDecisionsBefore = snapSwap.decisions.length
  const clickReqBefore = snapSwap.requests.length
  const clickLogBefore = snapSwap.log.lineCount
  const t0 = Date.now()
  const click = await clickOptionInFence(d, q1, letter)
  const clickAt = new Date().toISOString()
  const waitMs = await waitNewReply(d, snapSwap.dom.assistantCount)
  await sleep(1500)
  const snap = await snapshotAfterTurn(d, info)
  const clickExtras = actionExtras(warm, snap, clickDecisionsBefore, clickReqBefore, clickLogBefore)
  const q2CorrectLetter = q2Bank.correctLetter
  const clickedLetterAlsoCorrectForQ2 = letter === q2CorrectLetter
  const hist = snap.state.history || []
  const gradedQ2 = hist.some((entry) => entry && entry.qid === q2)
  const outcome = snappedOutcome(snap.state, q1, q2, clickedLetterAlsoCorrectForQ2, gradedQ2)
  const shot = `${sc.side}-${sc.key}.png`
  const result = {
    ...base,
    action: 'click-old-q1-card-option',
    q1Letter: letter,
    q2,
    q2Bank,
    q2CorrectLetter,
    q2CurrentCardCodeBeforeClick: snapSwap.dom.lastFence ? snapSwap.dom.lastFence.code : '',
    clickedLetterAlsoCorrectForQ2,
    outcome,
    setup: {
      action: '换一题',
      waitMs: swapWaitMs,
      turnMs: setupDoneAt - swapT0,
      q2,
      q2Bank,
      q2CorrectLetter,
      state: snapSwap.state,
      stateRaw: snapSwap.raw,
      q1FenceAfterSwap,
      lastFenceCode: snapSwap.dom.lastFence ? snapSwap.dom.lastFence.code : '',
      lastFenceKind: snapSwap.dom.lastFence ? snapSwap.dom.lastFence.kind : '',
      fences: snapSwap.dom.fences,
      fastEvents: swapExtras.clickFastEvents,
      newMockRequests: swapExtras.newMockRequests,
      newServerLogLines: swapExtras.newServerLogLines,
      shot: setupShot,
      shotInfo: setupShotInfo,
    },
    click: { ...click, at: clickAt, waitMs, turnMs: Date.now() - t0 },
    nextQid: snap.state.issued_qid,
    nextCardCode: snap.dom.lastFence ? snap.dom.lastFence.code : '',
    dom: snap.dom,
    fences: snap.dom.fences,
    lastFence: snap.dom.lastFence,
    assistants: snap.dom.assistants,
    bubbles: snap.dom.bubbles,
    lastBubble: snap.dom.lastBubble,
    feedback: snap.dom.lastFeedback,
    feedbackLines: feedbackLines(snap.dom.lastFeedback),
    stateBeforeClick: snapSwap.state,
    stateBeforeClickRaw: snapSwap.raw,
    stateAfterTurn: snap.state,
    stateAfterTurnRaw: snap.raw,
    stateChangedByClick: JSON.stringify(snap.raw) !== JSON.stringify(snapSwap.raw),
    decisionsAll: snap.decisions,
    mockCounts: snap.mockCounts,
    newMockRequests: clickExtras.newMockRequests,
    newTranslatorRequests: clickExtras.newTranslatorRequests,
    newModelRequests: clickExtras.newModelRequests,
    clickFastEvents: clickExtras.clickFastEvents,
    newServerLogLines: clickExtras.newServerLogLines,
    serverLog: snap.log,
    shot,
    shotInfo: null,
  }
  /* a3: from 开始做题 down — shows the old Q1 card (now picked), Q2 card, the click bubble, the reply and the new last card. */
  result.shotInfo = await d.shotTurn(shot, 2)
  return result
}

/* Honest outcome classification for a3's click on the old Q1 card:
 * - Before (bare letter): graded against current Q2 (correct → history Q2,
 *   advance to Q3; wrong → retry hint, stays at Q2).
 * - After (tag Q1): stale reply, no grade, stays at Q2. */
function snappedOutcome(state, q1, q2, clickedAlsoQ2Correct, gradedQ2) {
  const historyQids = state.history_qids || []
  if (historyQids.includes(q2) && !historyQids.includes(q1)) {
    return state.issued_qid !== q2 ? 'graded-as-current-Q2' : 'graded-current-Q2-kept'
  }
  if (state.issued_qid === q2 && !historyQids.includes(q1) && !historyQids.includes(q2)) {
    return 'retry-or-stale-at-Q2'
  }
  return 'other'
}

async function captureA4(d, sc, info) {
  const app = await openFresh(d, sc, info)
  const warm = await warmUpToQuestion(d, sc, info)
  const base = baseRecord(sc, warm)
  const q1 = warm.q1
  const letter = warm.q1CorrectLetter
  const decisionsBefore = readDecisions(info.data).length
  const reqBefore = info.mock.requests.length
  const logBefore = serverLogOf(info.logPath).lineCount
  const t0 = Date.now()
  await sendText(d, letter)
  const sentAt = new Date().toISOString()
  const waitMs = await waitNewReply(d, warm.assistantCount)
  await sleep(1500)
  const snap = await snapshotAfterTurn(d, info)
  const extras = actionExtras(warm, snap, decisionsBefore, reqBefore, logBefore)
  const shot = `${sc.side}-${sc.key}.png`
  const result = {
    ...base,
    action: 'type-bare-letter',
    q1Letter: letter,
    typedLetter: letter,
    sentAt,
    waitMs,
    turnMs: Date.now() - t0,
    click: null,
    nextQid: snap.state.issued_qid,
    nextCardCode: snap.dom.lastFence ? snap.dom.lastFence.code : '',
    dom: snap.dom,
    fences: snap.dom.fences,
    lastFence: snap.dom.lastFence,
    assistants: snap.dom.assistants,
    bubbles: snap.dom.bubbles,
    lastBubble: snap.dom.lastBubble,
    feedback: snap.dom.lastFeedback,
    feedbackLines: feedbackLines(snap.dom.lastFeedback),
    stateBeforeAction: warm.state,
    stateBeforeActionRaw: warm.stateRaw,
    stateAfterTurn: snap.state,
    stateAfterTurnRaw: snap.raw,
    decisionsAll: snap.decisions,
    mockCounts: snap.mockCounts,
    newMockRequests: extras.newMockRequests,
    newTranslatorRequests: extras.newTranslatorRequests,
    newModelRequests: extras.newModelRequests,
    clickFastEvents: extras.clickFastEvents,
    newServerLogLines: extras.newServerLogLines,
    serverLog: snap.log,
    shot,
    shotInfo: null,
  }
  result.shotInfo = await d.shotTurn(shot, 1)
  return result
}

async function captureA5(d, sc, info) {
  const app = await openFresh(d, sc, info)
  const warm = await warmUpToQuestion(d, sc, info)
  const base = baseRecord(sc, warm)
  const q1 = warm.q1
  const letter = warm.q1CorrectLetter
  const decisionsBefore = readDecisions(info.data).length
  const reqBefore = info.mock.requests.length
  const logBefore = serverLogOf(info.logPath).lineCount
  const t0 = Date.now()

  /* Step 1: send a free-text message that falls through to the slow model. */
  await sendText(d, FREE_TEXT)
  const freeTextAt = new Date().toISOString()
  let modelReq = null
  const modelDeadline = Date.now() + 20000
  while (Date.now() < modelDeadline) {
    modelReq = info.mock.requests.slice(reqBefore).find((item) => item.kind === 'model') || null
    if (modelReq !== null) break
    await sleep(100)
  }
  if (modelReq === null) throw new Error(`${sc.id}: mock never received the slow model request`)
  await sleep(800)

  /* Step 2: while the slow model turn is in flight, real-click Q1's correct option. */
  const beforeClickAssistants = await d.evaluate(`(${countAssistants.toString()})()`)
  const click = await clickOptionInFence(d, null, letter)
  const clickAt = new Date().toISOString()

  /* Step 3: wait for BOTH assistant steps (slow model reply + queued click reply). */
  const targetCount = beforeClickAssistants + 2
  let readyInfo = null
  const deadline = Date.now() + 45000
  while (Date.now() < deadline) {
    let infoNow = null
    try {
      infoNow = await d.evaluate(`(() => {
        const steps = [...document.querySelectorAll('[data-chat-node-key]')].filter((n) => n.getAttribute('data-chat-flow-kind') === 'assistant-step');
        const last = steps[steps.length - 1] || null;
        return { count: steps.length, streaming: !!(last && (last.querySelector('[data-streaming]') || last.querySelector('.dslc-fence.is-streaming'))), lastHead: last ? String(last.innerText || '').slice(0, 80) : '' };
      })()`)
    } catch { infoNow = null }
    if (infoNow !== null && infoNow.count >= targetCount && infoNow.streaming === false) { readyInfo = infoNow; break }
    await sleep(400)
  }
  const waitMs = Date.now() - t0
  await sleep(1500)
  const snap = await snapshotAfterTurn(d, info)
  const extras = actionExtras(warm, snap, decisionsBefore, reqBefore, logBefore)
  const answerFastEvents = extras.clickFastEvents.filter((entry) => entry.rule === 'answer')
  const answerFastEvent = answerFastEvents.length > 0 ? answerFastEvents[answerFastEvents.length - 1] : null
  const modelReqMs = Date.parse(modelReq.at)
  const clickMs = Date.parse(clickAt)
  const answerFastEventAt = answerFastEvent ? String(answerFastEvent.time || '') : ''
  const answerFastEventMs = answerFastEventAt !== '' ? Date.parse(answerFastEventAt) : NaN
  const slowReply = snap.dom.assistants.length >= 2 ? snap.dom.assistants[snap.dom.assistants.length - 2] : null
  const shot = `${sc.side}-${sc.key}.png`
  const result = {
    ...base,
    action: 'click-correct-option-during-slow-model-turn',
    q1Letter: letter,
    freeText: FREE_TEXT,
    freeTextAt,
    modelRequest: modelReq,
    modelRequestAt: modelReq.at,
    click: { ...click, at: clickAt, waitMs },
    clickDeltaMs: clickMs - modelReqMs,
    answerFastEventAt,
    answerDeltaMs: Number.isFinite(answerFastEventMs) ? answerFastEventMs - modelReqMs : null,
    answerDeltaFromClickMs: Number.isFinite(answerFastEventMs) ? answerFastEventMs - clickMs : null,
    readyInfo,
    slowReply: slowReply === null ? null : { full: slowReply.full, feedback: slowReply.feedback },
    nextQid: snap.state.issued_qid,
    nextCardCode: snap.dom.lastFence ? snap.dom.lastFence.code : '',
    dom: snap.dom,
    fences: snap.dom.fences,
    lastFence: snap.dom.lastFence,
    assistants: snap.dom.assistants,
    bubbles: snap.dom.bubbles,
    lastBubble: snap.dom.lastBubble,
    feedback: snap.dom.lastFeedback,
    feedbackLines: feedbackLines(snap.dom.lastFeedback),
    stateBeforeAction: warm.state,
    stateBeforeActionRaw: warm.stateRaw,
    stateAfterTurn: snap.state,
    stateAfterTurnRaw: snap.raw,
    decisionsAll: snap.decisions,
    mockCounts: snap.mockCounts,
    newMockRequests: extras.newMockRequests,
    newTranslatorRequests: extras.newTranslatorRequests,
    newModelRequests: extras.newModelRequests,
    clickFastEvents: extras.clickFastEvents,
    answerFastEvents,
    newServerLogLines: extras.newServerLogLines,
    serverLog: snap.log,
    shot,
    shotInfo: null,
  }
  result.shotInfo = await d.shotTurn(shot, 1)
  return result
}

async function captureScenario(d, sc, info) {
  switch (sc.key) {
    case 'a1-click-correct': return captureA1(d, sc, info)
    case 'a2-click-wrong-retry': return captureA2(d, sc, info)
    case 'a3-old-card-click': return captureA3(d, sc, info)
    case 'a4-bare-letter-compat': return captureA4(d, sc, info)
    case 'a5-queued-click': return captureA5(d, sc, info)
    default: throw new Error('unknown scenario: ' + sc.key)
  }
}

/* ------------------------------------------------------------- assertions */
function runSideChecks(side, R) {
  const ok = (label, condition, detail) => check(`${side}-${label}`, condition === true, detail)
  for (const key of SCENARIO_KEYS) {
    const r = R[key]
    if (r === null || r === undefined || typeof r !== 'object' || typeof r.error === 'string') {
      ok(`${key}: capture completed`, false, { error: r && r.error })
      continue
    }
    const q1 = r.q1
    const q1Bank = r.q1Bank || null
    const L = r.q1CorrectLetter
    const card = r.q1Card || { code: '', stem: '', optionCount: 0, options: [] }
    const isBefore = side === 'before'

    /* Warm-up context checks (same for every scenario, both sides). */
    ok(`${key}: warm-up reached a question card within 8 turns (Q1=${q1})`,
      r.warmup.length >= 1 && r.warmup.length <= 8 && typeof q1 === 'string' && q1 !== '',
      { turns: r.warmup.map((t) => ({ message: t.message, kind: t.lastKind, code: t.lastCode, issued_qid: t.issued_qid })) })
    ok(`${key}: Q1 is the rendered bank question (4 options A–D; stem/options match questions.json; bank answer=${L})`,
      q1Bank !== null && L === 'ABCD'[Number(q1Bank.answer) - 1]
      && card.optionCount === 4 && card.options.map((o) => o.letter).join('') === 'ABCD'
      && card.options.every((o, index) => plain(o.text) === plain(q1Bank.options[index] || ''))
      && plain(card.stem) === plain(q1Bank.prompt),
      { q1, card, bank: q1Bank && { answer: q1Bank.answer, correctLetter: L, prompt: q1Bank.prompt, options: q1Bank.options } })

    if (key === 'a1-click-correct') {
      const nextQid = r.nextQid
      const expectedBubbleText = isBefore ? L : `> ${q1}\n${L}`
      const expectedFastText = isBefore ? L : `> ${q1}\n${L}`
      const expectedLastUser = isBefore ? L : `> ${q1} ${L}`
      const old = fenceByIndex(r, r.click.index)
      ok('a1: real click on the correct option of the current Q1 card sends ' + (isBefore ? 'the bare letter only' : 'the two-line tag "> Q1\\n<letter>"'),
        r.click.clicked === true && r.click.fenceCode === q1 && r.click.wasLastFence === true
        && r.clickFastEvents.length === 1 && r.clickFastEvents[0].event === 'fast' && r.clickFastEvents[0].rule === 'answer'
        && r.clickFastEvents[0].text === expectedFastText
        && r.newServerLogLines.some((line) => line.includes('route=card:answer') && line.includes(`lastUser="${expectedLastUser}"`)),
        { clicked: r.click, fastText: r.clickFastEvents.map((e) => e.text), expectedFastText, newLog: r.newServerLogLines })
      ok('a1: user bubble shows ' + (isBefore ? 'only the bare letter "' + L + '"' : 'the Q1 quote + letter (two lines; ' + JSON.stringify(`> ${q1}\n${L}`) + ' rendered as quote)'),
        isBefore ? bubbleIsBare(r.lastBubble, L) : bubbleIsQuoteWith(r.lastBubble, q1, L),
        { bubble: r.lastBubble, expectedBubbleText })
      ok('a1: feedback ' + (isBefore ? 'starts with ✅ 对了 and has NO 题号 / 你的选择 / Q1' : 'first line is "题号：Q1 · 你的选择：<letter>", then ✅ 对了'),
        isBefore
          ? r.feedbackLines.length > 0 && r.feedbackLines[0].startsWith('✅ 对了') && hasNoQid(r.feedback) && !r.feedback.includes(q1) && r.feedback.includes('正确答案：')
          : r.feedbackLines.length >= 2 && hasQidHead(r.feedback, q1, L) && r.feedbackLines[1].startsWith('✅ 对了') && r.feedback.includes('正确答案：') && r.feedback.includes('解析：') && r.feedback.includes('出处：'),
        { lines: r.feedbackLines.slice(0, 4), feedback: r.feedback.slice(0, 300) })
      ok('a1: grading + advance: history gains exactly one entry for Q1 (correct), none for Q2; issued_qid advances to the new card Q2 (' + nextQid + ')',
        nextQid !== q1 && nextQid === r.nextCardCode && r.lastFence.kind === 'question' && r.lastFence.code === nextQid
        && r.lastFence.optionCount === 4 && r.lastFence.pickable.length === 4
        && r.stateAfterTurn.history_len === 1 && r.stateAfterTurn.history[0].qid === q1 && r.stateAfterTurn.history[0].correct === true
        && !r.stateAfterTurn.history_qids.includes(nextQid)
        && r.stateAfterTurn.issued_qid === nextQid
        && !r.stateAfterTurn.skipped.includes(q1) && !r.stateAfterTurn.skipped.includes(nextQid),
        { nextQid, nextCardCode: r.nextCardCode, lastFence: r.lastFence && { kind: r.lastFence.kind, code: r.lastFence.code, options: r.lastFence.options }, state: r.stateAfterTurn })
      ok('a1: picked state kept on the clicked Q1 card (clicked option data-picked="1"; other options non-clickable; new Q2 card pickable)',
        old !== null && old.picked.length === 1 && old.picked[0] === L && old.pickable.length === 0
        && old.options.every((o) => o.picked === (o.letter === L) && o.pickable === false)
        && r.lastFence.pickable.length === 4,
        { oldFence: old && { index: old.index, code: old.code, options: old.options }, newFence: r.lastFence && { code: r.lastFence.code, options: r.lastFence.options } })
      ok('a1: fast path only (1 answer fast event; 0 translator / 0 model new mock requests) + card log kind=answer qid=' + nextQid,
        r.newTranslatorRequests === 0 && r.newModelRequests === 0
        && r.newServerLogLines.some((line) => /kind=answer/.test(line) && line.includes('qid=' + nextQid)),
        { newTranslator: r.newTranslatorRequests, newModel: r.newModelRequests, newMock: r.newMockRequests, newLog: r.newServerLogLines })
      continue
    }

    if (key === 'a2-click-wrong-retry') {
      const wrong = r.wrongLetter
      const old = fenceByIndex(r, r.click.index)
      const expectedFastText = isBefore ? wrong : `> ${q1}\n${wrong}`
      const expectedLastUser = isBefore ? wrong : `> ${q1} ${wrong}`
      ok('a2: real click on WRONG option ' + wrong + ' sends ' + (isBefore ? 'the bare letter only' : 'the two-line tag "> Q1\\n<wrong>"'),
        wrong !== L && r.click.clicked === true && r.click.fenceCode === q1 && r.click.wasLastFence === true
        && r.clickFastEvents.length === 1 && r.clickFastEvents[0].rule === 'answer' && r.clickFastEvents[0].text === expectedFastText
        && r.newServerLogLines.some((line) => line.includes('route=card:answer') && line.includes(`lastUser="${expectedLastUser}"`)),
        { wrong, expectedCorrect: L, click: r.click, fastText: r.clickFastEvents.map((e) => e.text), expectedFastText, newLog: r.newServerLogLines })
      ok('a2: user bubble shows ' + (isBefore ? 'only the bare wrong letter "' + wrong + '"' : 'the Q1 quote + wrong letter'),
        isBefore ? bubbleIsBare(r.lastBubble, wrong) : bubbleIsQuoteWith(r.lastBubble, q1, wrong),
        { bubble: r.lastBubble })
      ok('a2: first wrong attempt returns the retry hint (❌ 这个不对，再想一次 + 💡); ' + (isBefore ? 'no 题号 / 你的选择 / Q1 in feedback' : 'first line is "题号：Q1 · 你的选择：<wrong>", then ❌ + 💡'),
        isBefore
          ? r.feedbackLines.length >= 2 && r.feedbackLines[0].startsWith('❌ 这个不对，再想一次') && r.feedbackLines.some((line) => line.startsWith('💡')) && hasNoQid(r.feedback) && !r.feedback.includes(q1)
          : r.feedbackLines.length >= 3 && hasQidHead(r.feedback, q1, wrong) && r.feedbackLines[1].startsWith('❌ 这个不对，再想一次') && r.feedbackLines.some((line) => line.startsWith('💡')),
        { lines: r.feedbackLines.slice(0, 5), feedback: r.feedback.slice(0, 300) })
      ok('a2: same Q1 card is re-sent (last fence fresh Q1 with 4 pickable options; clicked old Q1 fence picked ' + wrong + ' and non-clickable)',
        r.lastFence.kind === 'question' && r.lastFence.code === q1 && r.lastFence.optionCount === 4
        && r.lastFence.pickable.length === 4 && r.lastFence.picked.length === 0
        && r.dom.fenceCount === r.warmupFenceCount + 1
        && old !== null && old.code === q1 && old.picked.length === 1 && old.picked[0] === wrong && old.pickable.length === 0,
        { fences: r.fences.map((f) => ({ index: f.index, code: f.code, picked: f.picked, pickable: f.pickable })), warmupFenceCount: r.warmupFenceCount })
      ok('a2: no grade / no advance: history stays 0, issued_qid stays Q1 (' + q1 + '), skipped unchanged, last_decision still Q1',
        r.stateAfterTurn.history_len === 0 && r.stateAfterTurn.issued_qid === q1
        && r.stateAfterTurn.last_decision_qid === q1
        && JSON.stringify(r.stateAfterTurn.skipped) === JSON.stringify(r.stateBeforeAction.skipped)
        && r.stateAfterTurn.history_qids.length === 0,
        { issued_qid: r.stateAfterTurn.issued_qid, history: r.stateAfterTurn.history, skipped: r.stateAfterTurn.skipped, before: r.stateBeforeAction, changed: r.stateChangedByAction })
      ok('a2: fast path only (1 answer fast event; 0 translator / 0 model new mock requests)',
        r.newTranslatorRequests === 0 && r.newModelRequests === 0 && r.clickFastEvents.length === 1,
        { newTranslator: r.newTranslatorRequests, newModel: r.newModelRequests, newMock: r.newMockRequests })
      continue
    }

    if (key === 'a3-old-card-click') {
      const S = r.setup
      const q2 = r.q2
      const q2Correct = r.q2CorrectLetter
      const old = fenceByIndex(r, r.click.index)
      ok('a3 setup: 换一题 skips Q1 and issues the next question Q2 (' + q2 + ' ≠ Q1); history stays empty; Q2 card shown',
        r.setup.lastFenceKind === 'question' && r.setup.lastFenceCode === q2 && q2 !== q1 && q2 !== ''
        && S.state.issued_qid === q2 && S.state.skipped.includes(q1) && S.state.history_len === 0
        && S.fastEvents.length === 1 && S.fastEvents[0].rule === 'next'
        && S.newMockRequests.every((item) => item.kind === 'title'),
        { q2, setup: S.state, fast: S.fastEvents.map((e) => ({ rule: e.rule, text: e.text })), newMock: S.newMockRequests })
      ok('a3 setup: the OLD Q1 card stays on screen and clickable (4 pickable options, not picked) while Q2 is current',
        S.q1FenceAfterSwap !== null && S.q1FenceAfterSwap.code === q1 && S.q1FenceAfterSwap.pickable.length === 4 && S.q1FenceAfterSwap.picked.length === 0,
        { q1Fence: S.q1FenceAfterSwap && { index: S.q1FenceAfterSwap.index, code: S.q1FenceAfterSwap.code, options: S.q1FenceAfterSwap.options }, fences: S.fences.map((f) => ({ index: f.index, code: f.code, picked: f.picked, pickable: f.pickable })) })
      if (isBefore) {
        const outcomeOk = r.clickedLetterAlsoCorrectForQ2
          ? (r.outcome === 'graded-as-current-Q2' && r.stateAfterTurn.history_len === 1
            && r.stateAfterTurn.history[0].qid === q2 && r.stateAfterTurn.history[0].correct === true
            && r.stateAfterTurn.issued_qid !== q2 && r.stateAfterTurn.issued_qid === r.nextQid
            && r.lastFence.kind === 'question' && r.lastFence.code === r.nextQid
            && r.feedbackLines[0].startsWith('✅ 对了'))
          : (r.outcome === 'retry-or-stale-at-Q2' && r.stateAfterTurn.history_len === 0
            && r.stateAfterTurn.issued_qid === q2 && r.lastFence.code === q2
            && r.feedbackLines[0].startsWith('❌ 这个不对'))
        ok('a3: clicking the old Q1 card\'s correct option sends the bare letter only; bubble is only "' + L + '"',
          r.click.clicked === true && r.click.fenceCode === q1 && r.click.wasLastFence === false
          && r.clickFastEvents.length === 1 && r.clickFastEvents[0].rule === 'answer' && r.clickFastEvents[0].text === L
          && r.newServerLogLines.some((line) => line.includes('route=card:answer') && line.includes(`lastUser="${L}"`))
          && bubbleIsBare(r.lastBubble, L),
          { click: r.click, fastText: r.clickFastEvents.map((e) => e.text), bubble: r.lastBubble, newLog: r.newServerLogLines })
        ok('a3: Before ignores the old card: feedback has NO 题号 and NO stale warning (no 你点的是 / 没有记分 / 当前已经换到)',
          hasNoQid(r.feedback) && !/你点的是|没有记分|当前已经换到/.test(r.feedback) && r.feedbackLines.every((line) => !line.includes(q1)),
          { lines: r.feedbackLines.slice(0, 4), feedback: r.feedback.slice(0, 260) })
        ok('a3: observed mis-grade = ' + r.outcome + ' (clickedLetter=' + L + ', correct for Q2=' + r.clickedLetterAlsoCorrectForQ2 + '): the click is applied to the CURRENT Q2, not the clicked Q1',
          outcomeOk,
          { outcome: r.outcome, clickedLetterAlsoCorrectForQ2: r.clickedLetterAlsoCorrectForQ2, q2Correct, q1, q2, history: r.stateAfterTurn.history, issued: r.stateAfterTurn.issued_qid, nextQid: r.nextQid, lastCode: r.lastFence && r.lastFence.code, lines: r.feedbackLines.slice(0, 4) })
        ok('a3: Q1 is never graded (not in history; stays in skipped), even though the user clicked Q1\'s correct option',
          !r.stateAfterTurn.history_qids.includes(q1) && r.stateAfterTurn.skipped.includes(q1)
          && r.stateAfterTurn.history_qids.every((qid) => qid !== q1),
          { history_qids: r.stateAfterTurn.history_qids, skipped: r.stateAfterTurn.skipped })
        ok('a3: old Q1 card picked state set (picked ' + L + '; non-clickable)',
          old !== null && old.picked.length === 1 && old.picked[0] === L && old.pickable.length === 0,
          { oldFence: old && { index: old.index, code: old.code, options: old.options } })
        ok('a3: fast path only (1 answer fast event; 0 translator / 0 model new mock requests)',
          r.newTranslatorRequests === 0 && r.newModelRequests === 0 && r.clickFastEvents.length === 1,
          { newTranslator: r.newTranslatorRequests, newModel: r.newModelRequests, newMock: r.newMockRequests })
      } else {
        const staleLine = `你点的是 ${q1}，但当前已经换到 ${q2} 了；这条没有记分。`
        const followLine = '下面是当前题，按它重新作答就行。'
        ok('a3: clicking the old Q1 card\'s option sends the two-line tag "> ' + q1 + '\\n' + L + '"; user bubble shows the Q1 quote + letter',
          r.click.clicked === true && r.click.fenceCode === q1 && r.click.wasLastFence === false
          && r.clickFastEvents.length === 1 && r.clickFastEvents[0].rule === 'answer' && r.clickFastEvents[0].text === `> ${q1}\n${L}`
          && r.newServerLogLines.some((line) => line.includes('route=card:answer') && line.includes(`lastUser="> ${q1} ${L}"`))
          && bubbleIsQuoteWith(r.lastBubble, q1, L),
          { click: r.click, fastText: r.clickFastEvents.map((e) => e.text), expected: `> ${q1}\n${L}`, bubble: r.lastBubble, newLog: r.newServerLogLines })
        ok('a3: stale reply names the clicked Q1 (' + q1 + '), the current Q2 (' + q2 + ') and says 没有记分, then re-sends the current card',
          r.feedbackLines.length >= 2 && r.feedbackLines[0] === staleLine && r.feedbackLines[1] === followLine
          && r.feedback.includes(q1) && r.feedback.includes(q2) && r.feedback.includes('没有记分')
          && r.lastFence.kind === 'question' && r.lastFence.code === q2,
          { lines: r.feedbackLines.slice(0, 4), expected: [staleLine, followLine], lastCode: r.lastFence && r.lastFence.code })
        ok('a3: no grade / no advance / no history: history stays 0, issued_qid stays Q2 (' + q2 + '), skipped stays ' + JSON.stringify(r.stateBeforeClick.skipped),
          r.stateAfterTurn.history_len === 0 && r.stateAfterTurn.history_qids.length === 0
          && r.stateAfterTurn.issued_qid === q2
          && r.stateAfterTurn.last_decision_qid === q2
          && JSON.stringify(r.stateAfterTurn.skipped) === JSON.stringify(r.stateBeforeClick.skipped)
          && r.stateAfterTurn.skipped.includes(q1),
          { issued_qid: r.stateAfterTurn.issued_qid, history: r.stateAfterTurn.history, skipped: r.stateAfterTurn.skipped, beforeSkipped: r.stateBeforeClick.skipped, stateChanged: r.stateChangedByClick })
        ok('a3: current Q2 question card is re-sent as the new last card (fresh 4 pickable options); old Q1 fence picked ' + L + ', non-clickable',
          r.lastFence.kind === 'question' && r.lastFence.code === q2 && r.lastFence.optionCount === 4
          && r.lastFence.pickable.length === 4 && r.lastFence.picked.length === 0
          && r.dom.fenceCount === r.setup.fences.length + 1
          && old !== null && old.code === q1 && old.picked.length === 1 && old.picked[0] === L && old.pickable.length === 0,
          { fences: r.fences.map((f) => ({ index: f.index, code: f.code, picked: f.picked, pickable: f.pickable })), setupFenceCount: r.setup.fences.length, old: old && { index: old.index, code: old.code, options: old.options } })
        ok('a3: fast path only (1 answer fast event; 0 translator / 0 model new mock requests)',
          r.newTranslatorRequests === 0 && r.newModelRequests === 0 && r.clickFastEvents.length === 1
          && r.clickFastEvents[0].rule === 'answer',
          { newTranslator: r.newTranslatorRequests, newModel: r.newModelRequests, newMock: r.newMockRequests, fast: r.clickFastEvents.map((e) => ({ rule: e.rule, text: e.text })) })
        ok('a3: Host reply is marked stale in the card log (kind=stale, stale=1, qid=Q2 ' + q2 + ') — no grade path',
          r.newServerLogLines.some((line) => /kind=stale/.test(line) && /stale=1/.test(line) && line.includes('qid=' + q2)),
          { newLog: r.newServerLogLines })
      }
      continue
    }

    if (key === 'a4-bare-letter-compat') {
      const nextQid = r.nextQid
      ok('a4: hand-typed bare letter "' + L + '" is sent verbatim (no tag, no click; decisions text = "' + L + '"; bubble = "' + L + '")',
        r.click === null && r.clickFastEvents.length === 1 && r.clickFastEvents[0].rule === 'answer' && r.clickFastEvents[0].text === L
        && r.newServerLogLines.some((line) => line.includes('route=card:answer') && line.includes(`lastUser="${L}"`))
        && bubbleIsBare(r.lastBubble, L),
        { fastText: r.clickFastEvents.map((e) => e.text), bubble: r.lastBubble, newLog: r.newServerLogLines })
      ok('a4: feedback ' + (isBefore ? 'starts with ✅ 对了 and has NO 题号 / 你的选择 / Q1' : 'first line is "题号：Q1 · 你的选择：<letter>", then ✅ 对了'),
        isBefore
          ? r.feedbackLines.length > 0 && r.feedbackLines[0].startsWith('✅ 对了') && hasNoQid(r.feedback) && !r.feedback.includes(q1) && r.feedback.includes('正确答案：')
          : r.feedbackLines.length >= 2 && hasQidHead(r.feedback, q1, L) && r.feedbackLines[1].startsWith('✅ 对了') && r.feedback.includes('正确答案：'),
        { lines: r.feedbackLines.slice(0, 4), feedback: r.feedback.slice(0, 300) })
      ok('a4: graded + advanced (history 1 entry Q1 correct; issued_qid=Q2 (' + nextQid + ') ≠ Q1; new Q2 card shown with 4 pickable options)',
        nextQid !== q1 && nextQid === r.nextCardCode && r.lastFence.kind === 'question' && r.lastFence.code === nextQid
        && r.lastFence.optionCount === 4 && r.lastFence.pickable.length === 4
        && r.stateAfterTurn.history_len === 1 && r.stateAfterTurn.history[0].qid === q1 && r.stateAfterTurn.history[0].correct === true
        && r.stateAfterTurn.issued_qid === nextQid && !r.stateAfterTurn.skipped.includes(q1) && !r.stateAfterTurn.skipped.includes(nextQid),
        { nextQid, nextCardCode: r.nextCardCode, state: r.stateAfterTurn, lastFence: r.lastFence && { kind: r.lastFence.kind, code: r.lastFence.code } })
      ok('a4: fast path only (1 answer fast event; 0 translator / 0 model new mock requests) + card log kind=answer qid=' + nextQid,
        r.newTranslatorRequests === 0 && r.newModelRequests === 0
        && r.newServerLogLines.some((line) => /kind=answer/.test(line) && line.includes('qid=' + nextQid)),
        { newTranslator: r.newTranslatorRequests, newModel: r.newModelRequests, newLog: r.newServerLogLines })
      continue
    }

    if (key === 'a5-queued-click') {
      const nextQid = r.nextQid
      const old = fenceByIndex(r, r.click.index)
      const expectedFastText = isBefore ? L : `> ${q1}\n${L}`
      const expectedLastUser = isBefore ? L : `> ${q1} ${L}`
      const answerFast = r.answerFastEvents.length > 0 ? r.answerFastEvents[r.answerFastEvents.length - 1] : null
      ok('a5: slow free-text turn went to the slow model (1 model request since warm-up; 0 translator) and its reply is visible: "' + MOCK_MODEL_REPLY + '"',
        r.mockCounts.model === 1 && r.newModelRequests === 1 && r.newTranslatorRequests === 0
        && r.newMockRequests.length === 1 && r.newMockRequests[0].kind === 'model'
        && r.slowReply !== null && norm(r.slowReply.full) === MOCK_MODEL_REPLY
        && r.assistants.length >= 3 && norm(r.assistants[r.assistants.length - 2].full) === MOCK_MODEL_REPLY,
        { mockCounts: r.mockCounts, newMock: r.newMockRequests, assistants: r.assistants.map((a) => a.full.slice(0, 90)) })
      ok('a5: the click really happened while the slow model turn was in flight (click at model-request + ' + r.clickDeltaMs + 'ms; reply delayed ' + MOCK_SLOW_DELAY_MS + 'ms)',
        r.click.clicked === true && r.click.fenceCode === q1 && r.clickDeltaMs >= 0 && r.clickDeltaMs <= 5000,
        { modelRequestAt: r.modelRequestAt, clickAt: r.click.at, clickDeltaMs: r.clickDeltaMs })
      ok('a5: the queued click was processed only AFTER the slow reply (answer fast event at model-request + ' + r.answerDeltaMs + 'ms; ' + r.answerDeltaFromClickMs + 'ms after the click)',
        answerFast !== null && Number.isFinite(r.answerDeltaMs) && r.answerDeltaMs >= 8500
        && Number.isFinite(r.answerDeltaFromClickMs) && r.answerDeltaFromClickMs >= 5000
        && r.readyInfo !== null && r.readyInfo.count >= r.warmupAssistantCount + 2,
        { modelRequestAt: r.modelRequestAt, clickAt: r.click.at, answerFastEventAt: r.answerFastEventAt, answerDeltaMs: r.answerDeltaMs, answerDeltaFromClickMs: r.answerDeltaFromClickMs, readyInfo: r.readyInfo })
      ok('a5: queued click bubble shows ' + (isBefore ? 'the bare letter "' + L + '"' : 'the Q1 quote + letter'),
        isBefore ? bubbleIsBare(r.lastBubble, L) : bubbleIsQuoteWith(r.lastBubble, q1, L),
        { bubble: r.lastBubble })
      ok('a5: queued click graded correctly against Q1 and advanced (history 1 entry Q1 correct; issued_qid=Q2 (' + nextQid + '); new Q2 card) + feedback ' + (isBefore ? 'starts ✅ 对了 with no 题号' : 'first line 题号：Q1 · 你的选择：<letter> then ✅ 对了'),
        answerFast !== null && answerFast.rule === 'answer' && answerFast.text === expectedFastText
        && nextQid !== q1 && nextQid === r.nextCardCode && r.lastFence.kind === 'question' && r.lastFence.code === nextQid
        && r.stateAfterTurn.history_len === 1 && r.stateAfterTurn.history[0].qid === q1 && r.stateAfterTurn.history[0].correct === true
        && r.stateAfterTurn.issued_qid === nextQid
        && (isBefore
          ? r.feedbackLines.length > 0 && r.feedbackLines[0].startsWith('✅ 对了') && hasNoQid(r.feedback) && !r.feedback.includes(q1)
          : r.feedbackLines.length >= 2 && hasQidHead(r.feedback, q1, L) && r.feedbackLines[1].startsWith('✅ 对了') && r.feedback.includes(q1)),
        { answerFast: answerFast && { rule: answerFast.rule, text: answerFast.text, time: answerFast.time }, expectedFastText, state: r.stateAfterTurn, lines: r.feedbackLines.slice(0, 4), nextQid, nextCardCode: r.nextCardCode })
      ok('a5: old Q1 card picked state set (picked ' + L + '; non-clickable); new Q2 card fresh and pickable; route/card log for the queued answer',
        old !== null && old.picked.length === 1 && old.picked[0] === L && old.pickable.length === 0
        && r.lastFence.pickable.length === 4
        && r.newServerLogLines.some((line) => line.includes('route=card:answer') && line.includes(`lastUser="${expectedLastUser}"`))
        && r.newServerLogLines.some((line) => /kind=answer/.test(line) && line.includes('qid=' + nextQid)),
        { oldFence: old && { index: old.index, code: old.code, options: old.options }, newFence: r.lastFence && { code: r.lastFence.code, options: r.lastFence.options }, newLog: r.newServerLogLines })
      continue
    }

    ok(`${key}: known side assertion set`, false, { key })
  }
}

/* ---------------------------------------------------------- compare checks */
function runCompareChecks(RB, RA, metaCtx) {
  const ok = (label, condition, detail) => check(label, condition === true, detail)
  const b = (key) => (RB && RB[key] && typeof RB[key] === 'object' && typeof RB[key].error !== 'string' ? RB[key] : null)
  const a = (key) => (RA && RA[key] && typeof RA[key] === 'object' && typeof RA[key].error !== 'string' ? RA[key] : null)

  ok('compare-meta: Before baseline worktree is clean and pinned to ' + metaCtx.beforeRevision.slice(0, 8),
    metaCtx.beforeWorktreeDirty.length === 0,
    { beforeRevision: metaCtx.beforeRevision, beforeWorktreeDirty: metaCtx.beforeWorktreeDirty, worktree: BEFORE_WT })
  ok('compare-meta: After runtime plugin code (client.js / index.js / lib/*.mjs) is committed & clean at capture (evidence pinned to ' + metaCtx.afterRevision.slice(0, 8) + ')',
    metaCtx.afterCodeDirty.length === 0,
    { afterRevision: metaCtx.afterRevision, afterCodeDirty: metaCtx.afterCodeDirty, afterRuntimeDirty: metaCtx.afterRuntimeDirty, afterReportDirty: metaCtx.afterReportDirty })
  ok('compare-meta: both sides use the same kernel binary (same sha256, version ' + metaCtx.beforeKernelVersion + ')',
    metaCtx.beforeKernelSha === metaCtx.afterKernelSha && metaCtx.beforeKernelVersion === metaCtx.afterKernelVersion,
    { beforeKernel: BEFORE_KERNEL, afterKernel: AFTER_KERNEL, beforeSha: metaCtx.beforeKernelSha, afterSha: metaCtx.afterKernelSha, beforeVersion: metaCtx.beforeKernelVersion, afterVersion: metaCtx.afterKernelVersion })

  {
    const rb = b('a1-click-correct')
    const ra = a('a1-click-correct')
    if (rb === null || ra === null) ok('compare-a1: both sides captured', false, { before: rb !== null, after: ra !== null })
    else {
      ok('compare-a1: both click the same correct option of Q1 (' + rb.q1 + ') and grade it correct, advancing to the same Q2 (' + rb.stateAfterTurn.issued_qid + ')',
        rb.q1 === ra.q1 && rb.q1Letter === ra.q1Letter && rb.q1Letter === rb.q1Bank.correctLetter
        && rb.stateAfterTurn.history_len === 1 && ra.stateAfterTurn.history_len === 1
        && rb.stateAfterTurn.history[0].qid === rb.q1 && ra.stateAfterTurn.history[0].qid === ra.q1
        && rb.stateAfterTurn.history[0].correct === true && ra.stateAfterTurn.history[0].correct === true
        && rb.stateAfterTurn.issued_qid === ra.stateAfterTurn.issued_qid && rb.stateAfterTurn.issued_qid !== rb.q1
        && rb.nextQid === rb.stateAfterTurn.issued_qid && ra.nextQid === ra.stateAfterTurn.issued_qid,
        { before: { q1: rb.q1, letter: rb.q1Letter, history: rb.stateAfterTurn.history_qids, issued: rb.stateAfterTurn.issued_qid }, after: { q1: ra.q1, letter: ra.q1Letter, history: ra.stateAfterTurn.history_qids, issued: ra.stateAfterTurn.issued_qid } })
      ok('compare-a1: Before bubble is the bare letter & feedback has no 题号; After bubble shows the Q1 quote + letter & feedback first line is 题号：Q1 · 你的选择：<letter>',
        bubbleIsBare(rb.lastBubble, rb.q1Letter) && hasNoQid(rb.feedback) && !rb.feedback.includes(rb.q1)
        && bubbleIsQuoteWith(ra.lastBubble, ra.q1, ra.q1Letter) && hasQidHead(ra.feedback, ra.q1, ra.q1Letter)
        && ra.feedbackLines[1].startsWith('✅ 对了') && rb.feedbackLines[0].startsWith('✅ 对了'),
        { before: { bubble: rb.lastBubble, firstLine: rb.feedbackLines[0] }, after: { bubble: ra.lastBubble, firstLine: ra.feedbackLines[0], secondLine: ra.feedbackLines[1] } })
      ok('compare-a1: picked state stays on both sides (old Q1 option data-picked=1, others non-pickable; new Q2 card 4 pickable)',
        oldFencePicked(rb, rb.q1Letter) && oldFencePicked(ra, ra.q1Letter)
        && rb.lastFence.pickable.length === 4 && ra.lastFence.pickable.length === 4,
        { beforeOld: fenceByIndex(rb, rb.click.index), afterOld: fenceByIndex(ra, ra.click.index) })
    }
  }

  {
    const rb = b('a2-click-wrong-retry')
    const ra = a('a2-click-wrong-retry')
    if (rb === null || ra === null) ok('compare-a2: both sides captured', false, { before: rb !== null, after: ra !== null })
    else {
      ok('compare-a2: both click the same WRONG option (' + rb.wrongLetter + ') on Q1 (' + rb.q1 + ') and get the retry (no grade: history 0, issued_qid Q1, same Q1 card re-sent, old option picked)',
        rb.q1 === ra.q1 && rb.wrongLetter === ra.wrongLetter && rb.wrongLetter !== rb.q1Letter
        && rb.stateAfterTurn.history_len === 0 && ra.stateAfterTurn.history_len === 0
        && rb.stateAfterTurn.issued_qid === rb.q1 && ra.stateAfterTurn.issued_qid === ra.q1
        && rb.lastFence.code === rb.q1 && ra.lastFence.code === ra.q1
        && rb.lastFence.pickable.length === 4 && ra.lastFence.pickable.length === 4
        && oldFencePicked(rb, rb.wrongLetter) && oldFencePicked(ra, ra.wrongLetter),
        { before: { wrong: rb.wrongLetter, history: rb.stateAfterTurn.history_qids, issued: rb.stateAfterTurn.issued_qid, lastCode: rb.lastFence.code }, after: { wrong: ra.wrongLetter, history: ra.stateAfterTurn.history_qids, issued: ra.stateAfterTurn.issued_qid, lastCode: ra.lastFence.code } })
      ok('compare-a2: Before bubble is bare wrong letter & retry text has no 题号; After bubble shows the Q1 quote + wrong letter & retry first line is 题号：Q1 · 你的选择：<wrong>',
        bubbleIsBare(rb.lastBubble, rb.wrongLetter) && hasNoQid(rb.feedback) && rb.feedbackLines[0].startsWith('❌ 这个不对')
        && bubbleIsQuoteWith(ra.lastBubble, ra.q1, ra.wrongLetter) && hasQidHead(ra.feedback, ra.q1, ra.wrongLetter)
        && ra.feedbackLines[1].startsWith('❌ 这个不对') && ra.feedbackLines.some((line) => line.startsWith('💡')),
        { before: { bubble: rb.lastBubble, firstLine: rb.feedbackLines[0] }, after: { bubble: ra.lastBubble, lines: ra.feedbackLines.slice(0, 3) } })
    }
  }

  {
    const rb = b('a3-old-card-click')
    const ra = a('a3-old-card-click')
    if (rb === null || ra === null) ok('compare-a3: both sides captured', false, { before: rb !== null, after: ra !== null })
    else {
      const q1 = rb.q1
      const q2 = rb.setup.q2
      ok('compare-a3: both start from the same Q1 (' + q1 + '), 换一题 to the same Q2 (' + q2 + '), and click Q1\'s correct option (' + rb.q1Letter + ') in the OLD Q1 card',
        rb.q1 === ra.q1 && rb.setup.q2 === ra.setup.q2 && rb.q2CorrectLetter === ra.q2CorrectLetter
        && rb.q1Letter === ra.q1Letter && rb.q1Letter === rb.q1Bank.correctLetter
        && rb.click.fenceCode === q1 && ra.click.fenceCode === q1 && rb.click.wasLastFence === false && ra.click.wasLastFence === false
        && rb.setup.state.skipped.includes(q1) && ra.setup.state.skipped.includes(q1)
        && rb.setup.state.issued_qid === q2 && ra.setup.state.issued_qid === q2,
        { q1, q2, letter: rb.q1Letter, q2Correct: rb.q2CorrectLetter, clickedAlsoCorrectForQ2: rb.clickedLetterAlsoCorrectForQ2, before: { skipped: rb.setup.state.skipped, issued: rb.setup.state.issued_qid }, after: { skipped: ra.setup.state.skipped, issued: ra.setup.state.issued_qid } })
      ok('compare-a3: CORE GUARD — Before sends the bare letter and it is mis-graded against current Q2 (' + q2 + '): history gets Q2, issued advances to Q3; the clicked Q1 is never graded; no stale warning, no 题号',
        rb.clickFastEvents.length === 1 && rb.clickFastEvents[0].text === rb.q1Letter
        && bubbleIsBare(rb.lastBubble, rb.q1Letter)
        && rb.outcome === 'graded-as-current-Q2' && rb.clickedLetterAlsoCorrectForQ2 === true
        && rb.stateAfterTurn.history_len === 1 && rb.stateAfterTurn.history_qids[0] === q2
        && rb.stateAfterTurn.issued_qid !== q2 && rb.stateAfterTurn.issued_qid === rb.nextQid
        && !rb.stateAfterTurn.history_qids.includes(q1)
        && hasNoQid(rb.feedback) && !/你点的是|没有记分|当前已经换到/.test(rb.feedback)
        && rb.feedbackLines[0].startsWith('✅ 对了'),
        { outcome: rb.outcome, clickedLetter: rb.q1Letter, q2Correct: rb.q2CorrectLetter, history: rb.stateAfterTurn.history_qids, issued: rb.stateAfterTurn.issued_qid, nextQid: rb.nextQid, bubble: rb.lastBubble, lines: rb.feedbackLines.slice(0, 3) })
      ok('compare-a3: CORE GUARD — After sends "> Q1\\n<letter>", gets the stale reply naming Q1 + Q2 + 没有记分, and is NOT graded: history stays 0, issued_qid stays Q2, Q2 card re-sent',
        ra.clickFastEvents.length === 1 && ra.clickFastEvents[0].text === `> ${q1}\n${ra.q1Letter}`
        && bubbleIsQuoteWith(ra.lastBubble, q1, ra.q1Letter)
        && ra.feedbackLines[0] === `你点的是 ${q1}，但当前已经换到 ${q2} 了；这条没有记分。`
        && ra.feedbackLines[1] === '下面是当前题，按它重新作答就行。'
        && ra.stateAfterTurn.history_len === 0 && ra.stateAfterTurn.issued_qid === q2
        && ra.lastFence.code === q2 && ra.lastFence.kind === 'question'
        && ra.lastFence.pickable.length === 4 && ra.lastFence.picked.length === 0,
        { fastText: ra.clickFastEvents.map((e) => e.text), bubble: ra.lastBubble, lines: ra.feedbackLines.slice(0, 3), history: ra.stateAfterTurn.history_qids, issued: ra.stateAfterTurn.issued_qid, lastCode: ra.lastFence.code })
      ok('compare-a3: the two outcomes diverge — Before recorded Q2 and moved on (' + rb.stateAfterTurn.issued_qid + '), After recorded nothing and kept Q2 (' + ra.stateAfterTurn.issued_qid + ')',
        rb.stateAfterTurn.history_len === 1 && ra.stateAfterTurn.history_len === 0
        && rb.stateAfterTurn.issued_qid !== rb.setup.q2 && ra.stateAfterTurn.issued_qid === ra.setup.q2,
        { before: { history: rb.stateAfterTurn.history_qids, issued: rb.stateAfterTurn.issued_qid }, after: { history: ra.stateAfterTurn.history_qids, issued: ra.stateAfterTurn.issued_qid } })
      ok('compare-a3: Host card-log proof of the divergence — Before card kind=answer qid=Q3 (' + rb.nextQid + '), After card kind=stale stale=1 qid=Q2 (' + q2 + ')',
        rb.newServerLogLines.some((line) => /kind=answer/.test(line) && line.includes('qid=' + rb.nextQid))
        && ra.newServerLogLines.some((line) => /kind=stale/.test(line) && /stale=1/.test(line) && line.includes('qid=' + q2)),
        { before: rb.newServerLogLines, after: ra.newServerLogLines })
    }
  }

  {
    const rb = b('a4-bare-letter-compat')
    const ra = a('a4-bare-letter-compat')
    if (rb === null || ra === null) ok('compare-a4: both sides captured', false, { before: rb !== null, after: ra !== null })
    else {
      ok('compare-a4: both hand-type the same bare correct letter (' + rb.q1Letter + '): decisions text = letter, bubble bare on both sides, graded Q1 → same Q2 (' + rb.stateAfterTurn.issued_qid + ')',
        rb.q1 === ra.q1 && rb.q1Letter === ra.q1Letter && rb.clickFastEvents[0].text === rb.q1Letter && ra.clickFastEvents[0].text === ra.q1Letter
        && bubbleIsBare(rb.lastBubble, rb.q1Letter) && bubbleIsBare(ra.lastBubble, ra.q1Letter)
        && rb.stateAfterTurn.history_len === 1 && ra.stateAfterTurn.history_len === 1
        && rb.stateAfterTurn.history[0].qid === rb.q1 && ra.stateAfterTurn.history[0].qid === ra.q1
        && rb.stateAfterTurn.history[0].correct === true && ra.stateAfterTurn.history[0].correct === true
        && rb.stateAfterTurn.issued_qid === ra.stateAfterTurn.issued_qid && rb.nextQid === rb.stateAfterTurn.issued_qid && ra.nextQid === ra.stateAfterTurn.issued_qid,
        { before: { bubble: rb.lastBubble, history: rb.stateAfterTurn.history_qids, issued: rb.stateAfterTurn.issued_qid }, after: { bubble: ra.lastBubble, history: ra.stateAfterTurn.history_qids, issued: ra.stateAfterTurn.issued_qid } })
      ok('compare-a4: Before feedback has no 题号; After feedback first line is 题号：Q1 · 你的选择：<letter> — while the user bubble stays the bare letter (compat)',
        hasNoQid(rb.feedback) && !rb.feedback.includes(rb.q1) && rb.feedbackLines[0].startsWith('✅ 对了')
        && hasQidHead(ra.feedback, ra.q1, ra.q1Letter) && ra.feedbackLines[1].startsWith('✅ 对了'),
        { before: { lines: rb.feedbackLines.slice(0, 2), bubble: rb.lastBubble }, after: { lines: ra.feedbackLines.slice(0, 2), bubble: ra.lastBubble } })
    }
  }

  {
    const rb = b('a5-queued-click')
    const ra = a('a5-queued-click')
    if (rb === null || ra === null) ok('compare-a5: both sides captured', false, { before: rb !== null, after: ra !== null })
    else {
      ok('compare-a5: both queued the click during the slow model turn (click at model-request + ' + rb.clickDeltaMs + 'ms / + ' + ra.clickDeltaMs + 'ms; answer fast event at + ' + rb.answerDeltaMs + 'ms / + ' + ra.answerDeltaMs + 'ms) and the slow reply is visible',
        rb.q1 === ra.q1 && rb.q1Letter === ra.q1Letter
        && rb.mockCounts.model === 1 && ra.mockCounts.model === 1
        && rb.clickDeltaMs >= 0 && rb.clickDeltaMs <= 5000 && ra.clickDeltaMs >= 0 && ra.clickDeltaMs <= 5000
        && rb.answerDeltaMs >= 8500 && ra.answerDeltaMs >= 8500
        && norm(rb.slowReply.full) === MOCK_MODEL_REPLY && norm(ra.slowReply.full) === MOCK_MODEL_REPLY,
        { before: { clickDeltaMs: rb.clickDeltaMs, answerDeltaMs: rb.answerDeltaMs, model: rb.mockCounts.model }, after: { clickDeltaMs: ra.clickDeltaMs, answerDeltaMs: ra.answerDeltaMs, model: ra.mockCounts.model } })
      ok('compare-a5: both queued clicks are graded correctly against Q1 after the slow reply (history Q1 correct; issued_qid same Q2 ' + rb.stateAfterTurn.issued_qid + ') — Before bare letter, After tag + 题号 feedback',
        rb.stateAfterTurn.history_len === 1 && ra.stateAfterTurn.history_len === 1
        && rb.stateAfterTurn.history[0].qid === rb.q1 && ra.stateAfterTurn.history[0].qid === ra.q1
        && rb.stateAfterTurn.history[0].correct === true && ra.stateAfterTurn.history[0].correct === true
        && rb.stateAfterTurn.issued_qid === ra.stateAfterTurn.issued_qid && rb.stateAfterTurn.issued_qid !== rb.q1
        && rb.answerFastEvents[0].text === rb.q1Letter && ra.answerFastEvents[0].text === `> ${ra.q1}\n${ra.q1Letter}`
        && bubbleIsBare(rb.lastBubble, rb.q1Letter) && bubbleIsQuoteWith(ra.lastBubble, ra.q1, ra.q1Letter)
        && hasNoQid(rb.feedback) && !rb.feedback.includes(rb.q1) && rb.feedbackLines[0].startsWith('✅ 对了')
        && hasQidHead(ra.feedback, ra.q1, ra.q1Letter) && ra.feedbackLines[1].startsWith('✅ 对了'),
        { before: { history: rb.stateAfterTurn.history_qids, issued: rb.stateAfterTurn.issued_qid, fastText: rb.answerFastEvents.map((e) => e.text), bubble: rb.lastBubble, lines: rb.feedbackLines.slice(0, 2) }, after: { history: ra.stateAfterTurn.history_qids, issued: ra.stateAfterTurn.issued_qid, fastText: ra.answerFastEvents.map((e) => e.text), bubble: ra.lastBubble, lines: ra.feedbackLines.slice(0, 2) } })
    }
  }
}

/* ------------------------------------------------------------------- main */
const browser = launchChrome()
let ws = null
let currentInfo = null
const results = {}
const capturedSides = []
try {
  ws = await connectChrome()
  const d = makeDriver(ws)
  await d.send('Page.enable')
  await d.send('Runtime.enable')
  await d.send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false })

  for (const side of sides) {
    const sideResults = {}
    const portOffset = side === 'before' ? 0 : 20
    for (let index = 0; index < SCENARIO_KEYS.length; index += 1) {
      const base = SCENARIO_KEYS[index]
      if (!keyMatches(base, side)) continue
      const sc = {
        key: base,
        side,
        id: `${side}-${base}`,
        port: PORT_BASE + portOffset + index,
        mockPort: MOCK_PORT_BASE + portOffset + index,
        kernel: side === 'before' ? BEFORE_KERNEL : AFTER_KERNEL,
        worktree: side === 'before' ? BEFORE_WT : REPO,
        revision: side === 'before' ? BEFORE_REV_RESOLVED : AFTER_REV_RESOLVED,
        bank: bankFor(side === 'before' ? BEFORE_WT : REPO),
      }
      process.stdout.write(`\n=== ${sc.id} (port ${sc.port}, mock ${sc.mockPort}, rev ${sc.revision.slice(0, 8)}) ===\n`)
      const startedAt = Date.now()
      try {
        currentInfo = await startScenario(sc)
        sideResults[base] = await captureScenario(d, sc, currentInfo)
        const r = sideResults[base]
        console.log(`  done ${Date.now() - startedAt}ms · card=${r.dom && r.dom.lastFence ? r.dom.lastFence.kind : '(none)'} code=${r.dom && r.dom.lastFence ? r.dom.lastFence.code : '-'} · Q1=${r.q1} next=${r.nextQid === undefined ? '-' : r.nextQid} · history=${r.stateAfterTurn ? r.stateAfterTurn.history_len : '-'} · translate=${r.newTranslatorRequests} model=${r.newModelRequests} fast=${r.clickFastEvents ? r.clickFastEvents.length : '-'} · bubble=${r.lastBubble ? JSON.stringify(r.lastBubble.raw).slice(0, 60) : '-'}`)
      } catch (error) {
        sideResults[base] = { key: base, side, error: String((error && error.stack) || error) }
        console.log('  ERROR ' + String((error && error.message) || error))
      } finally {
        await stopScenario(currentInfo)
        currentInfo = null
      }
    }
    results[side] = sideResults
    capturedSides.push(side)
  }

  /* Final meta (worktree state after captures; nothing in the repo was written
   * by this script except report files). */
  const FINAL_BEFORE_DIRTY = dirtyPaths(BEFORE_WT)
  const FINAL_AFTER_DIRTY = dirtyPaths(REPO)
  const FINAL_AFTER_REPORT_DIRTY = FINAL_AFTER_DIRTY.filter((file) => file === 'reports/2026-12-26-answer-qid' || file.startsWith('reports/2026-12-26-answer-qid/'))
  const FINAL_AFTER_RUNTIME_DIRTY = FINAL_AFTER_DIRTY.filter((file) => !(file === 'reports/2026-12-26-answer-qid' || file.startsWith('reports/2026-12-26-answer-qid/')))
  const FINAL_AFTER_CODE_DIRTY = FINAL_AFTER_RUNTIME_DIRTY.filter((file) => /^dsh\/plugins\/sokonanoda-dsh\/(client\.js|index\.js|lib\/[^/]+\.mjs)$/.test(file))
  const beforeKernelSha = sha256File(BEFORE_KERNEL)
  const afterKernelSha = sha256File(AFTER_KERNEL)
  const beforeKernelVersion = kernelVersion(BEFORE_KERNEL)
  const afterKernelVersion = kernelVersion(AFTER_KERNEL)
  const meta = {
    capturedAt: new Date().toISOString(),
    issue: '#359',
    harness: 'reports/2026-12-26-answer-qid/capture.mjs',
    sideEnv: SIDE_LABEL,
    dshVersion: (() => { try { return execFileSync(DSH_BIN, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim() } catch { return 'unknown' } })(),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    beforeRevision: BEFORE_REV_RESOLVED,
    afterRevision: AFTER_REV_RESOLVED,
    beforeWorktreeDirty: FINAL_BEFORE_DIRTY,
    afterWorktreeDirty: FINAL_AFTER_DIRTY,
    afterReportDirty: FINAL_AFTER_REPORT_DIRTY,
    afterRuntimeDirty: FINAL_AFTER_RUNTIME_DIRTY,
    afterCodeDirty: FINAL_AFTER_CODE_DIRTY,
    worktrees: { before: BEFORE_WT, after: REPO },
    beforeKernel: BEFORE_KERNEL,
    afterKernel: AFTER_KERNEL,
    beforeKernelVersion,
    afterKernelVersion,
    beforeKernelSha: beforeKernelSha,
    afterKernelSha: afterKernelSha,
    viewport: VIEWPORT,
    locale: LOCALE,
    theme: THEME,
    fixtures: {
      seed: 'fresh isolated data dir per scenario: no quiz/default.json, no sessions.json; order_mode defaults to sequential; 开始做题 reaches the first question card (1 turn in this engine build)',
      firstQuestion: 'read from the rendered `.dslc-code-line` (and state.issued_qid); bank = courses/set-theory/knowledge/data/questions.json; correct letter = answer 1..4 → A..D (recorded per scenario as q1/q2/Q1/Q2; no qid is hard-coded in the assertions)',
      mock: { translator: "exact hwc' a", title: MOCK_TITLE_REPLY, slowModelReply: MOCK_MODEL_REPLY, slowModelDelayMs: MOCK_SLOW_DELAY_MS },
      freeText: FREE_TEXT,
      expectedStaleReply: '你点的是 <clicked>，但当前已经换到 <current> 了；这条没有记分。\\n\\n下面是当前题，按它重新作答就行。 + current question card',
      expectedFeedbackHead: '题号：<qid> · 你的选择：<letter>',
      expectedRetryHead: '题号：<qid> · 你的选择：<letter> (then ❌ 这个不对，再想一次 + 💡 hint; Before has no 题号 line)',
    },
  }
  const metaCtx = {
    beforeRevision: BEFORE_REV_RESOLVED,
    afterRevision: AFTER_REV_RESOLVED,
    beforeWorktreeDirty: FINAL_BEFORE_DIRTY,
    afterRuntimeDirty: FINAL_AFTER_RUNTIME_DIRTY,
    afterReportDirty: FINAL_AFTER_REPORT_DIRTY,
    afterCodeDirty: FINAL_AFTER_CODE_DIRTY,
    beforeKernelSha,
    afterKernelSha,
    beforeKernelVersion,
    afterKernelVersion,
  }

  for (const side of capturedSides) runSideChecks(side, results[side])
  if (capturedSides.includes('before') && capturedSides.includes('after')) {
    runCompareChecks(results.before, results.after, metaCtx)
  }

  /* --------------------------------------------------------- verify JSONs */
  const sideOf = (label) => label.split('-')[0]
  const allChecks = Object.fromEntries([...checks.keys()].map((label) => [label, checks.get(label).ok === true]))
  const payloadFor = (side) => {
    const sideResults = Object.fromEntries(Object.entries(results[side] || {}))
    return {
      ...meta,
      side,
      revision: side === 'before' ? BEFORE_REV_RESOLVED : AFTER_REV_RESOLVED,
      kernel: side === 'before' ? BEFORE_KERNEL : AFTER_KERNEL,
      kernelVersion: side === 'before' ? beforeKernelVersion : afterKernelVersion,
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
  console.log(`\nBefore revision: ${BEFORE_REV_RESOLVED}  (worktree ${BEFORE_WT}; kernel ${BEFORE_KERNEL} ${beforeKernelVersion})`)
  console.log(`After  revision: ${AFTER_REV_RESOLVED}  (worktree ${REPO}; kernel ${AFTER_KERNEL} ${afterKernelVersion})`)
  if (FINAL_BEFORE_DIRTY.length > 0) console.log(`Before worktree dirty (${FINAL_BEFORE_DIRTY.length}): ${FINAL_BEFORE_DIRTY.join(', ')}`)
  if (FINAL_AFTER_DIRTY.length > 0) console.log(`After worktree dirty (${FINAL_AFTER_DIRTY.length}): ${FINAL_AFTER_DIRTY.join(', ')}`)
  console.log(`${failures.length === 0 ? 'ALL CHECKS PASSED' : failures.length + ' CHECK(S) FAILED'}`)
  for (const side of capturedSides) {
    for (const [key, r] of Object.entries(results[side] || {})) {
      if (r && typeof r.error === 'string') {
        console.log(`- ${side}-${key}: ERROR ${r.error.split('\n')[0]}`)
        continue
      }
      console.log(`- ${side}-${key}: Q1=${r.q1} next=${r.nextQid === undefined ? '-' : r.nextQid} outcome=${r.outcome || '-'} · card=${r.dom && r.dom.lastFence ? r.dom.lastFence.kind + ':' + r.dom.lastFence.code : '-'} · history=${r.stateAfterTurn.history_qids.join(',') || '-'} · bubble=${r.lastBubble ? JSON.stringify(r.lastBubble.raw) : '-'} · fb[0]=${r.feedbackLines && r.feedbackLines[0] ? JSON.stringify(r.feedbackLines[0]).slice(0, 80) : '-'} · translate=${r.newTranslatorRequests} model=${r.newModelRequests} fast=${r.clickFastEvents ? r.clickFastEvents.length : '-'} · clicks=${r.setup ? 'setup+click' : r.click ? (r.click.clicked ? 'click' : 'MISSING') : 'none'}`)
    }
  }
  if (failures.length > 0) process.exitCode = 1
} finally {
  try { if (ws !== null) ws.close() } catch { /* gone */ }
  try { if (currentInfo !== null) await stopScenario(currentInfo) } catch { /* best effort */ }
  try { browser.kill('SIGKILL') } catch { /* gone */ }
  await sleep(700)
}
