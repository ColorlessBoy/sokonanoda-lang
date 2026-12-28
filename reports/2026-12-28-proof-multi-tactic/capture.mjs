/**
 * #366 Before/After real-application evidence: proof-card multi-tactic execution.
 *
 * Scenarios (each starts from a FRESH isolated data dir with the same seeded
 * engine state on both sides; every action is a real composer send, a real
 * in-card textarea + CDP mouse click, or a real CDP mouse click; readings come
 * from the rendered DOM at 1440x1000 (zh-CN, light), the quiz state file,
 * `decisions.jsonl`, the mock LLM request records and the Host server log):
 *
 *   a-cross-goal-queue     seed proof P=from-choice/I.11.symdiff-4/symmDiff_univ
 *                          at stage 3 (2 goals). Submit the learner's sentence A
 *                          (`intro h ，接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h`)
 *                          in the card textarea; then close goal 1 with six
 *                          literal single-line steps (`intro h`, `apply Or.elim h`,
 *                          `intro h2`, `exact False.elim ...`, `intro h2`,
 *                          `exact And.right h2` → stage 9, goal 2 current).
 *                          Before: translator answers one step `intro h` → stage 4
 *                                  (goal 1 polluted), plan lost.
 *                          After:  sentence A is attributed to goal 2/2; state
 *                                  body stays at stage 3, plan queued in
 *                                  `proof_pending_plan`, card shows the pending
 *                                  block + 【执行计划】/【取消计划】; when goal 1
 *                                  closes on submission #6 the queued plan runs
 *                                  automatically (translator multi-step prompt →
 *                                  5 steps) → closed stage 14; batchStart=8.
 *   b-meta-plan            seed stage 3. Submit sentence B (sentence A + `。这个能改吗`).
 *                          Before: whole sentence is a question → read-only consult
 *                                  (0 translator, 0 steps, plan dropped, `能改` not
 *                                  answered).
 *                          After:  meta question stripped + answered (`能改。…`);
 *                                  plan queued (goal 2/2), body unchanged.
 *   c-goal2-direct         seed stage 9 (goal 2 current). Submit the multi-step
 *                          sentence C (`先 intro h，然后证明 Or.inr；…；最后用 h 收尾。`).
 *                          Before: translator answers one step `intro h` → stage 10.
 *                          After:  one submission appends all 5 steps → closed 14.
 *   d-orinr-wrong-target   seed stage 3. Submit literal `apply Or.inr`.
 *                          Before: kernel diagnostic `apply` 的目标不匹配 + generic
 *                                  "明确 tactic…" note; no write.
 *                          After:  goal-shape explanation (current goal 1/2 is not
 *                                  a disjunction; goal 2/2 is, after `intro`);
 *                                  no generic kernel failure; no write.
 *   e-batch-undo           seed stage 9. Submit sentence C (one batch → closed 14),
 *                          click 【撤销闭合】 → batch start 9 (not 13); submit C
 *                          again → closed 14; send `撤销一步` → 9 (not 13).
 *                          Before: sentence C → stage 10 (1 step); no closed card;
 *                                  `撤销一步` → stage 9 (single-step undo).
 *   f-old-card-batch       seed stage 9; `回到证明` → stage-9 card; submit
 *                          `intro h` on it → stage 10; then submit sentence C in
 *                          the OLD stage-9 card.
 *                          Before: old card rebases to 9, translator one step
 *                                  `intro h` → stage 10 again; plan lost; no
 *                                  future branch.
 *                          After:  rebase to 9 (old stage-10 branch kept in
 *                                  `proof_future`), multi-step batch runs → closed
 *                                  14; note starts 已回到第 9 步（旧卡）继续.
 *   g-undo-rewind          regression: stage 9 → `intro h` → 10; `回到第 9 步` → 9;
 *                          `intro h` → 10; `撤销一步` → 9 (both sides).
 *   h-hint-pending-plan    seed stage 3; queue sentence A; click 【提示】; send
 *                          `下一步`; click 【执行计划】 before the target is ready;
 *                          click 【取消计划】; re-queue sentence A.
 *                          After: hint/next answer for goal 1 (suggestion
 *                                  `intro h`), plan kept + card pending block;
 *                                  execute-not-ready explains + keeps plan;
 *                                  cancel drops the plan; re-queue works.
 *                          Before: sentence A → stage 4; hint/next at stage 4;
 *                                  no pending block/buttons.
 *   i-plan-execute-ready   seed stage 3; queue sentence A; close goal 1 with six
 *                          literal steps, but the mock translator fails the
 *                          auto-exec call (empty steps) → stage 9, plan kept and
 *                          ready; then click 【执行计划】 → translator returns the
 *                          5 steps → closed 14; batchStart=9.
 *                          Before: sentence A → stage 4; no plan/buttons.
 *   k-partial-fail         seed stage 9. Submit sentence C; translator returns 5
 *                          steps whose 5th is wrong (`exact h2`), repair returns
 *                          the same batch (duplicate) → verified prefix 4 is
 *                          committed (stage 13), failing step + diagnostics shown,
 *                          plan/body consistent. Before: 1 step `intro h` → 10.
 *
 *   node reports/2026-12-28-proof-multi-tactic/capture.mjs
 *
 * Env overrides (all optional):
 *   PROOFMULTI_SIDE / SIDE          before | after | both (default both)
 *   PROOFMULTI_SCENARIOS / SCENARIOS comma list of keys or `<side>-<key>`
 *   PROOFMULTI_BEFORE_WT            baseline worktree (default /private/tmp/proof366-before-wt)
 *   PROOFMULTI_BEFORE_REV           baseline revision (default 1a60e483)
 *   PROOFMULTI_CAP / CAP            scratch dir under /tmp/proofmulti* (default /tmp/proofmultitacticcap)
 *   PROOFMULTI_PORT_BASE            first DSH Web port (default 3990; before +0..+9, after +10..+19)
 *   PROOFMULTI_MOCK_PORT_BASE       first mock LLM port (default 4050; before +0..+9, after +10..+19)
 *   PROOFMULTI_CDP_PORT             headless Chrome CDP port (default 9388)
 *   PROOFMULTI_RESUME=1 / --resume  reuse `/tmp/proofmulti-<side>-results.json`
 *                                   (written after every scenario) and only re-run
 *                                   checks + compare + verify JSON
 *   SOKONANODA_BIN                  kernel binary for BOTH sides (default fresh
 *                                   baseline build /private/tmp/proof364-before-wt/target/release/sokonanoda;
 *                                   the cached ~/.local/share/sokonanoda/bin binary is stale for proof tests)
 *   SOKONANODA_BEFORE_BIN / SOKONANODA_AFTER_BIN   per-side kernel override
 *   CHROME                          headless Chrome binary
 *   DSH_BIN                         dsh executable (default `dsh` from PATH)
 */
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = process.env.PROOFMULTI_DIR ? path.resolve(process.env.PROOFMULTI_DIR) : path.dirname(fileURLToPath(import.meta.url))
const REPO = process.env.PROOFMULTI_REPO ? path.resolve(process.env.PROOFMULTI_REPO) : path.resolve(DIR, '../..')
const REPORT_REL = 'reports/2026-12-28-proof-multi-tactic'
const BEFORE_WT = process.env.PROOFMULTI_BEFORE_WT || process.env.BEFORE_WT || '/private/tmp/proof366-before-wt'
const BEFORE_REV = process.env.PROOFMULTI_BEFORE_REV || '1a60e483'
const CAP = path.resolve(process.env.PROOFMULTI_CAP || process.env.CAP || '/tmp/proofmultitacticcap')
const SIDE = String(process.env.PROOFMULTI_SIDE || process.env.SIDE || 'both').toLowerCase()
/* PROOFMULTI_RESUME=1 / --resume: reuse the per-side per-scenario cache written
 * next to the scratch dir (`/tmp/proofmulti-<side>-results.json`) and only
 * re-run checks + compare + verify JSON (same side/revision/kernel required). */
const RESUME = /^(?:1|true|yes)$/i.test(String(process.env.PROOFMULTI_RESUME || '')) || process.argv.includes('--resume')
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const PORT_BASE = Number(process.env.PROOFMULTI_PORT_BASE || 3990)
const MOCK_PORT_BASE = Number(process.env.PROOFMULTI_MOCK_PORT_BASE || 4050)
const CDP_PORT = Number(process.env.PROOFMULTI_CDP_PORT || 9388)
const VIEWPORT = { width: 1440, height: 1000 }
const LOCALE = 'zh-CN'
const THEME = 'light (default)'
const PYTHON = process.env.PYTHON || 'python3'

/* The fresh baseline-source release build (2026-12-28) — the cached
 * ~/.local/share/sokonanoda/bin binary is stale for proof tests (see README). */
const DEFAULT_KERNEL = '/private/tmp/proof364-before-wt/target/release/sokonanoda'
const BEFORE_KERNEL = process.env.SOKONANODA_BEFORE_BIN || process.env.SOKONANODA_BIN || DEFAULT_KERNEL
const AFTER_KERNEL = process.env.SOKONANODA_AFTER_BIN || process.env.SOKONANODA_BIN || DEFAULT_KERNEL

/* ---------------------------------------------------------- #366 fixtures */
const PROOF = 'from-choice/I.11.symdiff-4/symmDiff_univ'
const UNFOLD = 'unfold symmDiff'
const EXT = 'apply Set.ext'
const INTRO_X = 'intro x\n  constructor'
const STAGE3 = [UNFOLD, EXT, INTRO_X]
/* Goal-1 closing as SIX single-line literal steps (3 → 9; goal 2 becomes current). */
const GOAL1_CLOSING = [
  'intro h',
  'apply Or.elim h',
  'intro h2',
  'exact False.elim ((And.right h2) True.intro)',
  'intro h2',
  'exact And.right h2',
]
const STAGE9 = [...STAGE3, ...GOAL1_CLOSING]
/* Goal-2 reverse plan (5 steps; 9 → 14, proof closes). */
const GOAL2_PLAN = ['intro h', 'apply Or.inr', 'apply And.intro', 'exact True.intro', 'exact h']
const FULL14 = [...STAGE9, ...GOAL2_PLAN]

/* The user's original sentences (2026-12-28 11:39 incident). */
const SENTENCE_A = 'intro h ，接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h'
const SENTENCE_B = '接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗'
const SENTENCE_C = '先 intro h，然后证明 Or.inr；右半部分是一个 And，用 And.intro 拆开；univ 用 True.intro；最后用 h 收尾。'
const LITERAL_ORINR = 'apply Or.inr'

/* Mock translator replies. The mock follows whichever prompt it receives:
 *   - multi-step prompt (`"steps"` / `按顺序追加` in the After system prompt)
 *     → the 5-step goal-2 plan (honest "model obeys the multi-step instruction");
 *   - old one-step prompt (Before) → `{"step":"intro h",...}` (the old 4d
 *     one-step rule that produced the incident). */
const MOCK_MULTI_PLAN = {
  steps: [
    { step: 'intro h', note: '引入前提 h' },
    { step: 'apply Or.inr', note: '目标是析取，取右支' },
    { step: 'apply And.intro', note: '右半部分是合取，拆成两个子目标' },
    { step: 'exact True.intro', note: 'univ 那一支由 True.intro 证' },
    { step: 'exact h', note: '另一支用 h 收尾' },
  ],
  note: '按你的多步计划全部追加（intro h → apply Or.inr → apply And.intro → exact True.intro → exact h）',
  plan: { uses: ['h'], closes: true },
  evidence: '目标 2/2 是析取；右支是 And(univ, ¬A)，分别用 True.intro 和 h 证。',
}
const MOCK_ONE_STEP = { step: 'intro h', note: '本步只做了 intro h；其余请下一步继续' }
const MOCK_BAD_BATCH = {
  steps: [
    { step: 'intro h', note: '引入前提 h' },
    { step: 'apply Or.inr', note: '取右支' },
    { step: 'apply And.intro', note: '拆合取' },
    { step: 'exact True.intro', note: 'univ 用 True.intro' },
    { step: 'exact h2', note: '用 h2 收尾（错误步骤）' },
  ],
  note: '按步骤追加（第 5 步写错了）',
  plan: { uses: ['h'], closes: true },
  evidence: '按目标 2/2 的步骤计划。',
}
const MOCK_EMPTY_TRANSLATION = { steps: [], note: '翻译器暂时给不出步骤' }
const MOCK_MODEL_REPLY = '这是慢模型的通用回复（capture mock）。'
const MOCK_TITLE_REPLY = '做题会话'
const MOCK_SLOW_DELAY_MS = 350

const LAST = { last: true }

/* THE `#366`-specific seed fields (After only; Before's engine keeps unknown keys
 * as inert data because `load_state` does `base.update(state)`). */
const SEED_EXTRA_KEYS = ['proof_pending_plan', 'proof_last_batch']


/* --- extracted #364 harness infra (CDP driver / isolated home / server / actions) --- */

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
    .replace(/token=[A-Za-z0-9_-]+/g, 'token:[redacted]')
}
function kernelVersion(file) {
  try { return execFileSync(file, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim() } catch { return 'unknown' }
}
function sha256File(file) {
  try { return execFileSync('shasum', ['-a', '256', file], { encoding: 'utf8', timeout: 20000 }).trim().split(/\s+/)[0] || '' } catch { return '' }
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
function logLinesSince(logPath, offset) {
  try {
    const buf = fs.readFileSync(logPath)
    const text = redact(buf.slice(Math.max(0, Number(offset) || 0)).toString('utf8'))
    return text.split('\n').map((line) => line.replace(/\s+$/, '')).filter((line) => line !== '' && !/^dsh web:/.test(line))
  } catch { return [] }
}
function serverLogSlice(lines) {
  return {
    lineCount: lines.length,
    routeLines: lines.filter((line) => /route=/.test(line)),
    cardLines: lines.filter((line) => /card fp=/.test(line)),
    proofLines: lines.filter((line) => /proof-|proof |advisor|consult|close|rewind|reopen|interleave/.test(line)),
    proofTries: lines.filter((line) => /\bproof-try\b/.test(line)),
    proofTriesRejected: lines.filter((line) => /\bproof-try-rejected\b/.test(line)),
    proofCardStateLines: lines.filter((line) => /\bproof-card-state\b/.test(line)),
    advisors: lines.filter((line) => /\bproof-advisor/.test(line)),
    translates: lines.filter((line) => /\bproof-translat|\bproof-plan\b/.test(line)),
    slowLines: lines.filter((line) => /\bslow |guard:|route=slow/.test(line)),
  }
}
function serverLogOf(logPath) {
  const lines = logLinesSince(logPath, 0)
  return Object.assign(serverLogSlice(lines), { tail: lines.slice(-50).join('\n') })
}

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
  if (typeof data !== 'string' || !path.isAbsolute(data) || !data.startsWith(CAP)) {
    throw new Error('bad isolated SOKO_DSH_DATA: ' + JSON.stringify(data))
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
  fs.mkdirSync(path.join(home, 'profiles/web'), { recursive: true })
  fs.writeFileSync(path.join(home, 'profiles/web/cordis.patch.yml'), profilePatch(sc.mockPort), 'utf8')
  return { home, data }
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
  for (let i = 0; i < 300; i += 1) {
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
  const seed = buildSeed(sc.key)
  fs.mkdirSync(path.join(data, 'quiz'), { recursive: true })
  fs.writeFileSync(path.join(data, 'quiz', 'default.json'), JSON.stringify(seed, null, 2) + '\n')
  const mock = await startMock(sc, typeof sc.mock === 'function' ? sc.mock() : (sc.mock || {}))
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
  await sleep(450)
}

/* -------------------------------------------------------------- CDP client */
function launchChrome() {
  const dir = path.join(CAP, 'chrome')
  fs.mkdirSync(dir, { recursive: true })
  return spawn(CHROME, [
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${dir}`, '--no-first-run', '--disable-gpu',
    '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${VIEWPORT.width},${VIEWPORT.height}`, '--lang=zh-CN', 'about:blank',
  ], { stdio: 'ignore' })
}

async function connectChrome() {
  for (let i = 0; i < 160; i += 1) {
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
      try { if (await evaluate(expression) === true) return Date.now() - started } catch { /* navigating */ }
      await sleep(stepMs)
    }
    return -1
  }
  /* 1440x1000 viewport screenshot of one fence (scrolled to the top of the
   * chat viewport; DOM readings are always taken at 1440x1000 first). */
  const shotViewport = async (name, target) => {
    const pre = await evaluate(`(() => {
      const meta = (${pageLocateFence.toString()})(${JSON.stringify(target || { last: true })});
      if (!meta.match) return { error: 'fence not found', metas: meta.metas };
      const fences = [...document.querySelectorAll('.dslc-fence')];
      fences[meta.match.index].scrollIntoView({ block: 'start' });
      return { meta: meta.match };
    })()`)
    if (pre === null || pre.error !== undefined) return { mode: 'viewport', name, error: pre && pre.error, pre }
    await sleep(700)
    const measure = async () => evaluate(`(() => {
      const fences = [...document.querySelectorAll('.dslc-fence')];
      const f = fences[${Number(pre.meta.index)}] || null;
      if (f === null) return null;
      const r = f.getBoundingClientRect();
      const badges = [...f.querySelectorAll('[data-proof-state-badge]')].map((el) => ({ text: String(el.textContent || '').trim(), state: el.getAttribute('data-proof-card-state') || '' }));
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height), viewportW: window.innerWidth, viewportH: window.innerHeight, badges };
    })()`)
    const rect0 = await measure()
    if (rect0 === null) return { mode: 'viewport', name, target: pre.meta, error: 'measure failed' }
    /* Grow the 1440-wide viewport only when the target card is taller than 1000. */
    const tall = Math.min(5600, Math.max(VIEWPORT.height, Math.ceil(rect0.bottom + 130)))
    if (tall > VIEWPORT.height) {
      await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: tall, deviceScaleFactor: 1, mobile: false })
      await sleep(650)
    }
    const rect = await measure()
    await sleep(380)
    await shot(name)
    if (tall > VIEWPORT.height) {
      await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false })
      await sleep(600)
    }
    return {
      mode: 'viewport', name, target: pre.meta,
      tall,
      exact1000: tall === VIEWPORT.height,
      rect,
      fits: rect !== null && rect.top >= 0 && rect.bottom <= tall - 20 && rect.viewportW === VIEWPORT.width,
      viewport: VIEWPORT,
    }
  }
  /* 1440x1000 viewport screenshot scrolled to the last (or chosen) user bubble,
   * showing the sent message + the reply below it. */
  const shotUser = async (name, userIndex = -1) => {
    const pre = await evaluate(`(() => {
      const nodes = [...document.querySelectorAll('[data-chat-node-key]')];
      const users = nodes.filter((n) => n.getAttribute('data-chat-flow-kind') === 'user');
      const want = ${Number(userIndex)};
      const u = users[want >= 0 ? Math.min(want, users.length - 1) : users.length - 1] || null;
      if (u === null) return null;
      u.scrollIntoView({ block: 'start' });
      return { userIndex: users.indexOf(u), userCount: users.length };
    })()`)
    if (pre === null) return { mode: 'user', name, error: 'no user node' }
    await sleep(700)
    const measure = async () => evaluate(`(() => {
      const nodes = [...document.querySelectorAll('[data-chat-node-key]')];
      const users = nodes.filter((n) => n.getAttribute('data-chat-flow-kind') === 'user');
      const assists = nodes.filter((n) => n.getAttribute('data-chat-flow-kind') === 'assistant-step');
      const u = users[${Number(pre.userIndex)}] || null;
      const a = assists[assists.length - 1] || null;
      if (u === null) return null;
      const ur = u.getBoundingClientRect();
      const ar = a === null ? null : a.getBoundingClientRect();
      return { userTop: Math.round(ur.top), userBottom: Math.round(ur.bottom), lastAssistantTop: ar === null ? null : Math.round(ar.top), lastAssistantBottom: ar === null ? null : Math.round(ar.bottom), viewportW: window.innerWidth, viewportH: window.innerHeight };
    })()`)
    const m0 = await measure()
    if (m0 === null) return { mode: 'user', name, error: 'measure failed' }
    const tall = Math.min(5600, Math.max(VIEWPORT.height, Math.ceil((m0.lastAssistantBottom === null ? m0.userBottom : m0.lastAssistantBottom) + 130)))
    if (tall > VIEWPORT.height) {
      await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: tall, deviceScaleFactor: 1, mobile: false })
      await sleep(650)
    }
    const rect = await measure()
    await sleep(380)
    await shot(name)
    if (tall > VIEWPORT.height) {
      await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false })
      await sleep(600)
    }
    return {
      mode: 'user', name,
      pre,
      tall,
      exact1000: tall === VIEWPORT.height,
      rect,
      fits: rect !== null && rect.userTop >= 0 && rect.lastAssistantBottom !== null && rect.lastAssistantBottom <= tall - 20 && rect.viewportW === VIEWPORT.width,
      viewport: VIEWPORT,
    }
  }
  /* Tall span screenshot: scroll `from` fence to the top, grow the 1440-wide
   * viewport to the bottom of the last fence, capture, restore 1440x1000. */
  const shotSpan = async (name, fromTarget) => {
    const pre = await evaluate(`(() => {
      const from = (${pageLocateFence.toString()})(${JSON.stringify(fromTarget || {})});
      if (!from.match) return { error: 'from fence not found', metas: from.metas };
      const fences = [...document.querySelectorAll('.dslc-fence')];
      fences[from.match.index].scrollIntoView({ block: 'start' });
      return { from: from.match, lastIndex: fences.length - 1 };
    })()`)
    if (pre === null || pre.error !== undefined) return { mode: 'span', name, error: pre && pre.error, pre }
    await sleep(650)
    const measure = async () => evaluate(`(() => {
      const fences = [...document.querySelectorAll('.dslc-fence')];
      const first = fences[${Number(pre.from.index)}] || null;
      const last = fences[fences.length - 1] || null;
      if (first === null || last === null) return null;
      const fr = first.getBoundingClientRect();
      const lr = last.getBoundingClientRect();
      const textOf = (node) => (node === null || node === undefined ? '' : String(node.innerText || node.textContent || '').replace(/\\s+$/, '').trim());
      const label = (f) => {
        const stageText = textOf(f.querySelector('.dslc-proof-id'));
        const m = /阶段\\s*(\\d+)/.exec(stageText);
        return { stage: m ? Number(m[1]) : null, stageText, badge: textOf(f.querySelector('[data-proof-state-badge]')) };
      };
      return { firstTop: Math.round(fr.top), firstBottom: Math.round(fr.bottom), lastTop: Math.round(lr.top), lastBottom: Math.round(lr.bottom), firstFence: label(first), lastFence: label(last), viewportW: window.innerWidth, viewportH: window.innerHeight, docHeight: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight) };
    })()`)
    const first = await measure()
    if (first === null) return { mode: 'span', name, error: 'measure failed', pre }
    const tall = Math.min(5600, Math.max(VIEWPORT.height, Math.ceil(first.lastBottom + 150)))
    await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: tall, deviceScaleFactor: 1, mobile: false })
    await sleep(650)
    const second = await measure()
    await sleep(450)
    await shot(name)
    await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false })
    await sleep(600)
    return {
      mode: 'span', name, tall,
      from: pre.from,
      first, second,
      fits: second !== null && second.viewportW === VIEWPORT.width && second.firstTop >= -4 && second.lastBottom <= tall - 20,
      viewport: VIEWPORT,
    }
  }
  return { send, evaluate, navigate, shot, shotViewport, shotUser, shotSpan, waitFor }
}

function countAssistants() {
  return [...document.querySelectorAll('[data-chat-node-key]')]
    .filter((node) => node.getAttribute('data-chat-flow-kind') === 'assistant-step').length
}
function countUsers() {
  return [...document.querySelectorAll('[data-chat-node-key]')]
    .filter((node) => node.getAttribute('data-chat-flow-kind') === 'user').length
}
/* A new turn is complete when a new assistant-step exists, is non-empty, and is
 * no longer streaming (neither the markdown root nor a card fence is streaming). */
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

/* Locate one fence by `{last:true}`, `{index:-1|-2|N}`, or `{stage,status,kind,proofId}`
 * (+ `which:'first'|'last'`). A negative index counts from the end. */
function pageLocateFence(target) {
  const t = target !== null && typeof target === 'object' ? target : { last: true }
  const textOf = (node) => (node === null || node === undefined ? '' : String(node.innerText || node.textContent || '').replace(/\s+$/, '').trim())
  const attrOf = (el, name) => (el === null || el === undefined ? '' : (el.getAttribute(name) || ''))
  const fences = [...document.querySelectorAll('.dslc-fence')]
  const metas = fences.map((f, index) => {
    const stageText = textOf(f.querySelector('.dslc-proof-id'))
    const m = /阶段\s*(\d+)/.exec(stageText)
    const statusEl = f.querySelector('.dslc-chip[data-status]')
    return {
      index,
      kind: attrOf(f, 'data-learn-card-fence'),
      stage: m !== null ? Number(m[1]) : null,
      stageText,
      proofId: stageText.replace(/\s*·\s*阶段\s*\d+\s*$/, '').trim(),
      status: attrOf(statusEl, 'data-status'),
      badges: [...f.querySelectorAll('[data-proof-state-badge]')].map((el) => ({ text: textOf(el), state: attrOf(el, 'data-proof-card-state') })),
    }
  })
  let matches = metas
  if (t.last === true || t.index === -1) {
    matches = metas.slice(-1)
  } else if (t.index !== undefined) {
    const want = Number(t.index) < 0 ? metas.length + Number(t.index) : Number(t.index)
    matches = metas.filter((m) => m.index === want)
  } else {
    matches = metas.filter((m) => (t.stage === undefined || m.stage === t.stage)
      && (t.status === undefined || m.status === t.status)
      && (t.kind === undefined || m.kind === t.kind)
      && (t.proofId === undefined || m.proofId === t.proofId))
    if (t.which === 'last') matches = matches.slice(-1)
    else matches = matches.slice(0, 1)
  }
  return { total: metas.length, matchCount: matches.length, match: matches[0] || null, metas }
}

/* ------------------------------------------------------- action helpers */
/* Dismiss product dialogs (the versioned preview notice / onboarding) with a
 * real mouse click. The notice can mount a moment after Page.loadEventFired,
 * so poll until the matching button is gone AND #root is no longer inert. */
async function dismissDialogs(d, timeoutMs = 15000) {
  const labels = ['继续', 'Continue', '知道了', '开始使用', 'Get started']
  const started = Date.now()
  let clicks = 0
  let lastInfo = null
  while (Date.now() - started < timeoutMs) {
    const info = await d.evaluate(`(() => {
      const labels = ${JSON.stringify(labels)};
      const btns = [...document.querySelectorAll('button')].filter((btn) => labels.includes((btn.innerText || '').trim()));
      const root = document.getElementById('root');
      return { count: btns.length, labels: btns.map((b) => (b.innerText || '').trim()), disabled: btns.map((b) => b.disabled === true), inert: root ? root.inert === true : false };
    })()`)
    lastInfo = info
    if (info.count === 0 && info.inert === false) {
      if (clicks > 0 || Date.now() - started > 1200) return { clicks, waitedMs: Date.now() - started, info }
      await sleep(300)
      continue
    }
    if (info.count > 0) {
      const rect = await d.evaluate(`(() => {
        const labels = ${JSON.stringify(labels)};
        const b = [...document.querySelectorAll('button')].find((btn) => labels.includes((btn.innerText || '').trim()) && btn.disabled !== true);
        if (!b) return null;
        b.scrollIntoView({ block: 'center' });
        const r = b.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: (b.innerText || '').trim() };
      })()`)
      if (rect !== null) {
        await sleep(150)
        await d.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y })
        await d.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
        await d.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
        clicks += 1
      }
    }
    await sleep(500)
  }
  return { clicks, timedOut: true, waitedMs: Date.now() - started, info: lastInfo }
}

function fastThinkEnabled(dataDir) {
  try { return /:\s*true/.test(fs.readFileSync(path.join(dataDir, 'sessions.json'), 'utf8')) } catch { return false }
}

/* Enable the local fast path for this fresh session. The slash command can be
 * swallowed while the client is still booting or a product dialog is open, so:
 * dismiss dialogs, wait for the client to settle, send the command, and retry
 * (up to 3 attempts) with a second Enter when the text is still sitting in the
 * composer or the session flag never flipped. Every attempt is recorded. */
async function enableFastThink(d, dataDir) {
  const tries = []
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const dismissed = await dismissDialogs(d, 6000)
    await sleep(attempt === 1 ? 2200 : 1300)
    const leftover = await d.evaluate(`(() => { const el = document.querySelector('[contenteditable="true"][role="textbox"]'); return el ? String(el.innerText || el.textContent || '').trim() : ''; })()`)
    if (leftover !== '') {
      await d.evaluate(`(() => {
        const el = document.querySelector('[contenteditable="true"][role="textbox"]');
        if (!el) return false;
        el.focus();
        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      })()`)
      await sleep(150)
      await d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
      await d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
      await sleep(250)
    }
    await sendText(d, '/sokonanoda-fast-think on')
    let enabled = false
    for (let i = 0; i < 45; i += 1) { if (fastThinkEnabled(dataDir)) { enabled = true; break } await sleep(200) }
    const record = { attempt, dismissedClicks: dismissed.clicks, leftoverBefore: leftover.slice(0, 80), enabledAfterFirstEnter: enabled, secondEnter: false }
    tries.push(record)
    if (enabled) return { enabled: true, tries }
    await d.evaluate(`(() => { const el = document.querySelector('[contenteditable="true"][role="textbox"]'); if (el) { el.focus(); el.click(); } return true; })()`)
    await sleep(300)
    await d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    await d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    for (let i = 0; i < 25; i += 1) { if (fastThinkEnabled(dataDir)) { enabled = true; break } await sleep(200) }
    record.secondEnter = enabled
    if (enabled) return { enabled: true, tries }
  }
  return { enabled: false, tries }
}

async function sendText(d, text) {
  const focused = await d.evaluate(`(() => { const el = document.querySelector('[contenteditable="true"][role="textbox"]'); if (!el) return false; el.focus(); el.click(); return true })()`)
  if (focused !== true) throw new Error('composer not found')
  await sleep(300)
  const existing = await d.evaluate(`(() => { const el = document.querySelector('[contenteditable="true"][role="textbox"]'); return el ? String(el.innerText || el.textContent || '').trim() : ''; })()`)
  if (existing !== '') {
    await d.evaluate(`(() => {
      const el = document.querySelector('[contenteditable="true"][role="textbox"]');
      if (!el) return false;
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return true;
    })()`)
    await sleep(120)
    await d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    await d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    await sleep(250)
  }
  await d.send('Input.insertText', { text })
  await sleep(350)
  await d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
}

/* Real CDP mouse click on a control inside one fence. The fence is located by
 * `target` (see pageLocateFence): an OLD card can stay clickable on screen. */
async function clickInFence(d, target, selector) {
  const pre = await d.evaluate(`(() => {
    const meta = (${pageLocateFence.toString()})(${JSON.stringify(target || { last: true })});
    if (!meta.match) return { error: 'fence not found', metas: meta.metas };
    const fences = [...document.querySelectorAll('.dslc-fence')];
    const f = fences[meta.match.index];
    const el = f.querySelector(${JSON.stringify(selector)});
    if (el === null) return { error: 'selector not found in fence', target: meta.match, buttons: [...f.querySelectorAll('button[data-action]')].map((b) => b.getAttribute('data-action')) };
    el.scrollIntoView({ block: 'center' });
    return {
      meta: meta.match, matchCount: meta.matchCount, total: meta.total,
      label: String(el.innerText || el.textContent || '').trim(),
      action: el.getAttribute('data-action') || '',
      restoreFuture: el.getAttribute('data-restore-future') || '',
      disabled: el.disabled === true,
    };
  })()`)
  if (pre === null || pre.error !== undefined) return { clicked: false, ...(pre || {}) }
  if (pre.disabled === true) return { clicked: false, error: 'target disabled', ...pre }
  await sleep(500)
  const rect = await d.evaluate(`(() => {
    const fences = [...document.querySelectorAll('.dslc-fence')];
    const f = fences[${Number(pre.meta.index)}] || null;
    if (f === null) return null;
    const el = f.querySelector(${JSON.stringify(selector)});
    if (el === null) return null;
    const r = el.getBoundingClientRect();
    const stageText = (() => { const e = f.querySelector('.dslc-proof-id'); return e ? String(e.textContent || '').trim() : ''; })();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, top: Math.round(r.top), bottom: Math.round(r.bottom), viewportH: window.innerHeight, stageText };
  })()`)
  if (rect === null) return { clicked: false, error: 'target rect lost', ...pre }
  await sleep(200)
  await d.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y })
  await d.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  await d.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  return {
    clicked: true,
    target: pre.meta,
    wasLastFence: pre.meta.index === pre.total - 1,
    matchCount: pre.matchCount,
    fenceStage: pre.meta.stage,
    fenceStatus: pre.meta.status,
    fenceBadges: pre.meta.badges,
    label: pre.label,
    action: pre.action,
    restoreFuture: pre.restoreFuture,
    rect,
  }
}

/* Type into one fence's inline proof textarea with real `Input.insertText`
 * (a native-value fallback is recorded as `usedFallback=true` and is NOT the
 * preferred path). Does not submit. */
async function typeInFence(d, target, text) {
  const pre = await d.evaluate(`(() => {
    const meta = (${pageLocateFence.toString()})(${JSON.stringify(target || { last: true })});
    if (!meta.match) return { error: 'fence not found', metas: meta.metas };
    const fences = [...document.querySelectorAll('.dslc-fence')];
    const f = fences[meta.match.index];
    const ta = f.querySelector('textarea[data-action="proof-step-input"]');
    if (ta === null) return { error: 'no proof-step-input in fence', fence: meta.match };
    ta.scrollIntoView({ block: 'center' });
    ta.focus();
    ta.click();
    return { fence: meta.match, matchCount: meta.matchCount, total: meta.total, valueBefore: String(ta.value || '') };
  })()`)
  if (pre === null || pre.error !== undefined) return { ok: false, ...(pre || {}) }
  if (pre.valueBefore !== '') {
    await d.evaluate(`(() => {
      const fences = [...document.querySelectorAll('.dslc-fence')];
      const f = fences[${Number(pre.fence.index)}] || null;
      if (f === null) return false;
      const ta = f.querySelector('textarea[data-action="proof-step-input"]');
      if (ta === null) return false;
      ta.focus(); ta.select(); return true;
    })()`)
    await sleep(140)
    await d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    await d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    await sleep(200)
  }
  await sleep(260)
  await d.send('Input.insertText', { text })
  await sleep(480)
  const readValue = () => d.evaluate(`(() => {
    const fences = [...document.querySelectorAll('.dslc-fence')];
    const f = fences[${Number(pre.fence.index)}] || null;
    if (f === null) return { error: 'fence lost' };
    const ta = f.querySelector('textarea[data-action="proof-step-input"]');
    const btns = [...f.querySelectorAll('button[data-action]')].map((b) => ({ action: b.getAttribute('data-action') || '', disabled: b.disabled === true, label: String(b.innerText || b.textContent || '').trim() }));
    return { valueAfter: ta === null ? null : String(ta.value || ''), buttons: btns };
  })()`)
  let mid = await readValue()
  let usedFallback = false
  if (mid === null || mid.error !== undefined || mid.valueAfter !== text) {
    usedFallback = true
    await d.evaluate(`(() => {
      const fences = [...document.querySelectorAll('.dslc-fence')];
      const f = fences[${Number(pre.fence.index)}] || null;
      if (f === null) return false;
      const ta = f.querySelector('textarea[data-action="proof-step-input"]');
      if (ta === null) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, ${JSON.stringify(text)});
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`)
    await sleep(380)
    mid = await readValue()
  }
  return {
    ok: mid !== null && mid.error === undefined && mid.valueAfter === text,
    fence: pre.fence,
    matchCount: pre.matchCount,
    valueBefore: pre.valueBefore,
    valueAfter: mid !== null && mid.error === undefined ? mid.valueAfter : null,
    buttonsBeforeClick: mid !== null && mid.error === undefined ? mid.buttons : [],
    usedFallback,
  }
}

/* Type into one fence's inline textarea, then real-click the chosen button in
 * the SAME fence (【提交】 / 【反馈】). */
async function typeInFenceAndClick(d, target, text, selector) {
  const typed = await typeInFence(d, target, text)
  if (typed.ok !== true) return { ok: false, error: 'typing failed', typed }
  await sleep(260)
  const click = await clickInFence(d, target, selector)
  return { ok: click !== null && click.clicked === true, typed, click }
}

async function waitNewReply(d, beforeCount, timeoutMs = 180000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    let ready = false
    try { ready = await d.evaluate(`(${newReplyReady.toString()})(${beforeCount})`) } catch { ready = false }
    if (ready === true) { await sleep(1500); return Date.now() - started }
    await sleep(300)
  }
  return -1
}

/* ===================================================================== #366 */
/* --------------------------------------- worktrees / kernels / exercise */
if (!path.isAbsolute(CAP) || !CAP.startsWith('/tmp/proofmulti')) {
  throw new Error('PROOFMULTI_CAP must be an absolute scratch dir under /tmp/proofmulti*, got ' + JSON.stringify(CAP))
}
if (!fs.existsSync(path.join(BEFORE_WT, 'dsh/plugins/sokonanoda-dsh/index.js'))) {
  throw new Error('baseline worktree has no plugin: ' + BEFORE_WT)
}
const BEFORE_REV_RESOLVED = git(BEFORE_WT, ['rev-parse', 'HEAD'])
const AFTER_REV_RESOLVED = git(REPO, ['rev-parse', 'HEAD'])
if (!BEFORE_REV_RESOLVED.startsWith(BEFORE_REV)) {
  throw new Error(`baseline worktree ${BEFORE_WT} is at ${BEFORE_REV_RESOLVED}, expected ${BEFORE_REV}*`)
}
const AFTER_COMMITS = (() => {
  try { return git(REPO, ['log', '--oneline', `${BEFORE_REV_RESOLVED}..${AFTER_REV_RESOLVED}`]).split('\n').filter(Boolean) } catch { return [] }
})()
const AFTER_DIRTY_AT_START = dirtyPaths(REPO)

/* Derive the exercise JSON from the BASELINE engine (same fixture both sides). */
const EXERCISE = (() => {
  const wt = BEFORE_WT
  const out = execFileSync(PYTHON, [
    path.join(wt, 'courses/set-theory/knowledge/engine.py'),
    '--data-dir', path.join(wt, 'courses/set-theory/knowledge/data'),
    'proof-from-choice', '--qid', 'I.11.symdiff-4',
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 60000 })
  const parsed = JSON.parse(out)
  if (parsed === null || typeof parsed !== 'object' || parsed.ok !== true || parsed.exercise === null) {
    throw new Error('proof-from-choice fixture failed: ' + out.slice(0, 300))
  }
  return parsed.exercise
})()

/* -------------------------------------------- kernel fixture verification */
const FIXTURE_FILE = path.join(CAP, 'fixture', 'proof.sokonanoda')
fs.mkdirSync(path.dirname(FIXTURE_FILE), { recursive: true })
function composeProof(steps) {
  const lines = String(EXERCISE.template ?? '').split('\n')
  const byIndex = lines.findIndex((line) => line.includes(':= by'))
  if (byIndex < 0) throw new Error('template has no := by')
  const body = []
  for (const step of steps) for (const line of String(step).split('\n')) body.push(line)
  return [...lines.slice(0, byIndex + 1), ...body, '  sorry'].join('\n') + '\n'
}
function gradeFixture(steps) {
  fs.writeFileSync(FIXTURE_FILE, composeProof(steps))
  let out = ''
  let rc = 0
  try {
    out = execFileSync(BEFORE_KERNEL, ['grade', '--root', path.join(BEFORE_WT, 'courses/set-theory'), FIXTURE_FILE, '--json'], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, timeout: 120000 })
  } catch (error) {
    out = String(error.stdout || '')
    rc = error.status === undefined ? 1 : error.status
  }
  const events = out.split('\n').filter((line) => line.trim().startsWith('{')).map((line) => { try { return JSON.parse(line) } catch { return {} } })
  const diagnostics = events.filter((event) => event.type === 'diagnostic')
  const checked = events.filter((event) => event.type === 'decl.checked').map((event) => event.name)
  return { rc, diagnostics, checked }
}
function queryFixtureGoals(steps) {
  const text = composeProof(steps)
  fs.writeFileSync(FIXTURE_FILE, text)
  const lines = text.split('\n')
  let hit = null
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const match = /\bsorry\b/.exec(lines[index])
    if (match !== null) { hit = [index + 1, match.index + match[0].length]; break }
  }
  if (hit === null) return { goals: [], ok: false }
  const out = execFileSync(BEFORE_KERNEL, ['query', 'state', '--root', path.join(BEFORE_WT, 'courses/set-theory'), '--file', FIXTURE_FILE, '--line', String(hit[0]), '--col', String(hit[1])], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, timeout: 120000 })
  const parsed = JSON.parse(out)
  return { ok: parsed.ok === true, goals: Array.isArray(parsed.data?.goals) ? parsed.data.goals : [] }
}
const GOALS3 = queryFixtureGoals(STAGE3).goals
const GOALS9 = queryFixtureGoals(STAGE9).goals
const FULL_GRADE = gradeFixture(FULL14)
const FULL_GOALS = queryFixtureGoals(FULL14).goals
const WRONG_GRADE = gradeFixture([...STAGE3, LITERAL_ORINR])
const PREFIX_GRADE = gradeFixture([...STAGE9, ...GOAL2_PLAN.slice(0, 4)])
const PREFIX_GOALS = queryFixtureGoals([...STAGE9, ...GOAL2_PLAN.slice(0, 4)]).goals
const PREFIX_BAD_GRADE = gradeFixture([...STAGE9, ...GOAL2_PLAN.slice(0, 4), 'exact h2'])
const GOALS3_TEXT = GOALS3.map((goal) => String(goal.goal ?? ''))
const GOALS9_TEXT = GOALS9.map((goal) => String(goal.goal ?? ''))
const FIXTURE = {
  proof: PROOF,
  stage3: STAGE3,
  goal1Closing: GOAL1_CLOSING,
  stage9: STAGE9,
  goal2Plan: GOAL2_PLAN,
  full14: FULL14,
  sentenceA: SENTENCE_A,
  sentenceB: SENTENCE_B,
  sentenceC: SENTENCE_C,
  literalOrInr: LITERAL_ORINR,
  goals3: GOALS3.map((goal) => String(goal.goal ?? '')),
  goals9: GOALS9.map((goal) => String(goal.goal ?? '')),
  goals13: PREFIX_GOALS.map((goal) => String(goal.goal ?? '')),
  goal1ClosingStage: 'stage 7 if goal-1 closed as 4 body entries (lead sequence); stage 9 with the 6 single-line steps used here',
}
const HARNESS_CHECKS = [
  { label: 'harness-fixture-derived', ok: EXERCISE.id === PROOF && /theorem symmDiff_univ\b/.test(String(EXERCISE.template ?? '')), detail: { id: EXERCISE.id, templateHead: String(EXERCISE.template ?? '').slice(0, 120) } },
  { label: 'harness-fixture-stage3', ok: STAGE3.length === 3 && GOALS3.length === 2 && GOALS3[0].goal.includes('→') && GOALS3[0].goal.includes('¬') && GOALS3_TEXT[1].includes('→') && GOALS3_TEXT[1].includes('∨'), detail: { entries: STAGE3.length, goals: GOALS3.length, goalTexts: GOALS3.map((g) => String(g.goal ?? '').slice(0, 110)) } },
  { label: 'harness-fixture-stage9', ok: STAGE9.length === 9 && GOALS9.length === 1 && GOALS9[0].goal.includes('→') && GOALS9[0].goal.includes('∨'), detail: { entries: STAGE9.length, goals: GOALS9.length, goalTexts: GOALS9.map((g) => String(g.goal ?? '').slice(0, 110)) } },
  { label: 'harness-fixture-full14', ok: FULL14.length === 14 && FULL_GRADE.diagnostics.length === 0 && FULL_GRADE.checked.includes('symmDiff_univ') && FULL_GOALS.length === 0, detail: { entries: FULL14.length, diagnostics: FULL_GRADE.diagnostics.length, checked: FULL_GRADE.checked, goals: FULL_GOALS.length } },
  { label: 'harness-fixture-wrong-target', ok: WRONG_GRADE.diagnostics.length >= 1 && WRONG_GRADE.diagnostics.some((d) => d.code === 'elab-tactic-failed' && /目标不匹配/.test(String(d.message ?? ''))), detail: WRONG_GRADE.diagnostics.map((d) => ({ code: d.code, message: String(d.message ?? '').slice(0, 140) })) },
  { label: 'harness-fixture-partial-prefix', ok: PREFIX_GRADE.diagnostics.length === 0 && PREFIX_GOALS.length === 1 && PREFIX_GOALS[0].goal.includes('¬') && PREFIX_BAD_GRADE.diagnostics.some((d) => d.code === 'elab-unknown-identifier' && /h2/.test(String(d.message ?? ''))), detail: { prefixEntries: STAGE9.length + 4, prefixGoals: PREFIX_GOALS.map((g) => String(g.goal ?? '').slice(0, 100)), bad: PREFIX_BAD_GRADE.diagnostics.map((d) => ({ code: d.code, message: String(d.message ?? '').slice(0, 120) })) } },
]

/* ------------------------------------------------------------- seeds */
const STAGE9_KEYS = new Set(['c-goal2-direct', 'e-batch-undo', 'f-old-card-batch', 'g-undo-rewind', 'k-partial-fail'])
const ALL_KEYS = ['a-cross-goal-queue', 'b-meta-plan', 'c-goal2-direct', 'd-orinr-wrong-target', 'e-batch-undo', 'f-old-card-batch', 'g-undo-rewind', 'h-hint-pending-plan', 'i-plan-execute-ready', 'k-partial-fail']
function buildSeed(key) {
  const body = STAGE9_KEYS.has(key) ? STAGE9.slice() : STAGE3.slice()
  return {
    version: 1,
    session: '',
    order_mode: 'sequential',
    issued_qid: null,
    issued_at: null,
    issued_code: null,
    history: [],
    flow: { served: 0, lastExercise: 0 },
    issued_proof: PROOF,
    proof_body: body,
    proof_stage: { [PROOF]: body.length },
    proof_done: {},
    proof_skipped: [],
    skipped: [],
    last_card: 'proof',
    last_decision: null,
    calibration: { step: 0, done: false },
    taught: {},
    /* #361: P is a from-choice derived proof — the engine resolves it from state. */
    derived_proofs: { [PROOF]: EXERCISE },
    proof_future: null,
    last_proof_close: null,
    proof_last_reject: null,
    proof_pending_suggestion: null,
    /* #366 (After only; inert data for the baseline engine). */
    proof_pending_plan: null,
    proof_last_batch: null,
  }
}

/* ------------------------------------------------------------- mock LLM */
function instructionFromPrompt(flat) {
  const match = /学习者这一步：\n([\s\S]*?)(?:\n\n上一轮尝试（被内核拒绝）：|$)/.exec(String(flat ?? ''))
  return match === null ? '' : match[1].trim()
}
/* One local mock for the proof translator, session title and the slow model.
 * `kind` is decided from the system prompt, never from state/side. The
 * translator reply follows the multi-step capability advertised by the prompt:
 *   multi-step prompt → policy.translator(ctx) / policy.multi (default 5-step plan)
 *   old one-step prompt → policy.oneStep (default `intro h` only — the old 4d rule) */
function startMock(sc, policy = {}) {
  const logFile = path.join(CAP, `mock-${sc.id}.jsonl`)
  const requests = []
  let translatorCount = 0
  const flatten = (content) => {
    if (typeof content === 'string') return content
    if (Array.isArray(content)) return content.map((part) => (part && typeof part.text === 'string' ? part.text : '')).join('\n')
    return ''
  }
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => { raw += chunk })
    req.on('end', () => {
      let parsed = null
      try { parsed = JSON.parse(raw) } catch { /* non-JSON */ }
      const messages = Array.isArray(parsed?.messages) ? parsed.messages : []
      const system = flatten(messages[0]?.content ?? '')
      const flat = messages.map((item) => flatten(item?.content)).join('\n')
      const lastUserMsg = [...messages].reverse().find((item) => item && item.role === 'user') || null
      const lastUserText = norm(lastUserMsg === null ? '' : flatten(lastUserMsg.content))
      const isTranslate = /tactic 翻译器/.test(system) || (/sokonanoda/.test(system) && /翻译器/.test(system))
      const isTitle = !isTranslate && /^Create a concise title/.test(system)
      const kind = isTranslate ? 'translator' : (isTitle ? 'title' : 'model')
      const multiCapable = /按顺序追加|"steps"\s*:/.test(system)
      const instruction = instructionFromPrompt(flat)
      const planAuto = /这是在执行学习者之前记下的跨目标计划/.test(flat)
      const stream = parsed?.stream === true
      let content = ''
      const entry = {
        at: new Date().toISOString(), kind, translator: kind === 'translator', stream,
        model: String(parsed?.model ?? ''), systemHead: norm(system).slice(0, 160), userHead: norm(flat).slice(-260),
        lastUserText: lastUserText.slice(0, 4000), instruction, multiCapable, planAuto,
        delayMs: kind === 'model' ? MOCK_SLOW_DELAY_MS : 0,
      }
      if (kind === 'translator') {
        translatorCount += 1
        entry.callIndex = translatorCount
        let obj
        if (multiCapable) {
          obj = typeof policy.translator === 'function'
            ? policy.translator({ system, flat, instruction, lastUserText, callIndex: translatorCount })
            : (policy.multi !== undefined ? policy.multi : MOCK_MULTI_PLAN)
        } else {
          obj = policy.oneStep !== undefined ? policy.oneStep : MOCK_ONE_STEP
        }
        content = typeof obj === 'string' ? obj : JSON.stringify(obj)
        entry.replySteps = obj !== null && typeof obj === 'object' && Array.isArray(obj.steps)
          ? obj.steps.map((item) => (typeof item === 'string' ? item : (item && typeof item.step === 'string' ? item.step : '')))
          : (obj !== null && typeof obj === 'object' && typeof obj.step === 'string' ? [obj.step] : [])
        entry.replyNote = obj !== null && typeof obj === 'object' && typeof obj.note === 'string' ? obj.note.slice(0, 160) : ''
        entry.replyHead = content.slice(0, 700)
      } else if (kind === 'title') {
        content = typeof policy.title === 'string' ? policy.title : MOCK_TITLE_REPLY
        entry.replyHead = content.slice(0, 120)
      } else {
        content = typeof policy.model === 'string' ? policy.model : MOCK_MODEL_REPLY
        entry.replyHead = content.slice(0, 160)
      }
      requests.push(entry)
      fs.appendFileSync(logFile, JSON.stringify(entry) + '\n')
      const send = () => {
        if (!stream) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            id: 'chatcmpl-proofmulti-' + requests.length, object: 'chat.completion',
            created: Math.floor(Date.now() / 1000), model: entry.model || 'capture-mock',
            choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
          }))
          return
        }
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
        const base = { id: 'chatcmpl-proofmulti-' + requests.length, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: entry.model || 'capture-mock' }
        res.write('data: ' + JSON.stringify(Object.assign({}, base, { choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] })) + '\n\n')
        res.write('data: ' + JSON.stringify(Object.assign({}, base, { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })) + '\n\n')
        res.write('data: [DONE]\n\n')
        res.end()
      }
      if (kind === 'model' && MOCK_SLOW_DELAY_MS > 0) setTimeout(send, MOCK_SLOW_DELAY_MS)
      else send()
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(sc.mockPort, '127.0.0.1', () => {
      resolve({ server, requests, logFile, counts: () => mockCountsOf(requests) })
    })
  })
}

/* ----------------------------------------------------- browser-side DOM */
/* Comprehensive DOM reading: every card fence (kind/stage/status/proof id/
 * badges/buttons incl. #366 plan buttons/pending-plan block/note/hints/goals/
 * tactics/diags/input), every assistant step and every user message. */
function readDom() {
  const textOf = (node) => (node === null || node === undefined ? '' : String(node.innerText || node.textContent || '').replace(/\s+$/, '').trim())
  const attrOf = (el, name) => (el === null || el === undefined ? '' : (el.getAttribute(name) || ''))
  const stripFences = (node) => {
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
  const allFences = [...document.querySelectorAll('.dslc-fence')]
  const readFence = (f, index) => {
    const cardEl = f.querySelector('[data-learn-card]')
    const kind = attrOf(f, 'data-learn-card-fence')
    const codeEl = f.querySelector('.dslc-code-line')
    const proofIdEl = f.querySelector('.dslc-proof-id')
    const proofIdText = textOf(proofIdEl)
    const stageMatch = /阶段\s*(\d+)/.exec(proofIdText)
    const stage = stageMatch !== null ? Number(stageMatch[1]) : null
    const badges = [...f.querySelectorAll('[data-proof-state-badge]')].map((el) => ({ text: textOf(el), state: attrOf(el, 'data-proof-card-state') }))
    const rows = [...f.querySelectorAll('.dslc-tactic-row')]
    const latestRows = rows.filter((r) => attrOf(r, 'data-tactic-latest') === '1')
    const goals = [...f.querySelectorAll('.dslc-goal')].map((g) => ({ index: attrOf(g, 'data-goal-index'), head: textOf(g.querySelector('.dslc-goal-head')), text: textOf(g) }))
    const diags = [...f.querySelectorAll('.dslc-diag')].map((row) => ({
      code: attrOf(row, 'data-diag-code') || textOf(row.querySelector('.dslc-diag-code')),
      step: attrOf(row, 'data-diag-step'),
      line: attrOf(row, 'data-diag-line'),
      msg: textOf(row.querySelector('.dslc-diag-msg')),
      text: textOf(row),
    }))
    const buttons = [...f.querySelectorAll('button[data-action]')].map((b) => ({
      action: attrOf(b, 'data-action'),
      label: textOf(b),
      reopen: attrOf(b, 'data-reopen'),
      restoreFuture: attrOf(b, 'data-restore-future'),
      executePlan: attrOf(b, 'data-execute-plan'),
      cancelPlan: attrOf(b, 'data-cancel-plan'),
      disabled: b.disabled === true,
    }))
    const noteEls = [...f.querySelectorAll('.dslc-goal-note')]
    const actionHintEls = noteEls.filter((el) => el.closest('[data-action="proof-actions"]') !== null)
    const serverNoteEls = noteEls.filter((el) => el.closest('[data-action="proof-actions"]') === null)
    const noteTexts = serverNoteEls.map(textOf)
    const actionHintText = actionHintEls.length > 0 ? textOf(actionHintEls[0]) : ''
    const stateNotices = [...f.querySelectorAll('[data-card-state-notice]')].map(textOf)
    const stateNoticeText = stateNotices.length > 0 ? stateNotices[0] : ''
    const hints = [...f.querySelectorAll('.dslc-proof-hint')].map(textOf)
    const pendingBlocks = [...f.querySelectorAll('[data-pending-plan]')].map((el) => ({
      target: attrOf(el, 'data-pending-plan-target'),
      title: textOf(el.querySelector('[data-pending-plan-title]')),
      status: attrOf(el.querySelector('[data-pending-plan-status]'), 'data-pending-plan-status'),
      statusText: textOf(el.querySelector('[data-pending-plan-status]')),
      instruction: textOf(el.querySelector('[data-pending-plan-instruction]')),
      goal: textOf(el.querySelector('[data-pending-plan-goal]')),
      text: textOf(el),
    }))
    return {
      index,
      isLast: index === allFences.length - 1,
      kind,
      cardKind: cardEl === null ? '' : attrOf(cardEl, 'data-learn-card'),
      stage,
      stageText: proofIdText,
      code: textOf(codeEl),
      pathText: textOf(f.querySelector('.dslc-path-line')),
      stem: textOf(f.querySelector('.dslc-stem')),
      headingText: textOf(f.querySelector('.dslc-heading')),
      statementText: textOf(f.querySelector('.dslc-statement')),
      sourceText: textOf(f.querySelector('.dslc-proof-source')),
      proofIdText,
      proofId: proofIdText.replace(/\s*·\s*阶段\s*\d+\s*$/, '').trim(),
      statusData: attrOf(f.querySelector('.dslc-chip[data-status]'), 'data-status'),
      statusText: textOf(f.querySelector('.dslc-chip[data-status]')),
      closeOrigins: [...f.querySelectorAll('[data-close-origin]')].map((el) => attrOf(el, 'data-close-origin')),
      consultKinds: [...f.querySelectorAll('[data-consult-kind]')].map((el) => attrOf(el, 'data-consult-kind')),
      goalCount: goals.length,
      goals,
      tacticRows: rows.length,
      tacticRowTexts: rows.map((r) => textOf(r.querySelector('.dslc-tactics-code') || r)),
      tacticRowFullTexts: rows.map((r) => textOf(r)),
      latestTacticRows: latestRows.length,
      latestTacticText: latestRows.length > 0 ? textOf(latestRows[latestRows.length - 1].querySelector('.dslc-tactics-code') || latestRows[latestRows.length - 1]) : '',
      lastTacticText: rows.length > 0 ? textOf(rows[rows.length - 1].querySelector('.dslc-tactics-code') || rows[rows.length - 1]) : '',
      noteText: noteTexts.length > 0 ? noteTexts[0] : '',
      noteTexts,
      actionHintText,
      stateNoticeText,
      stateNotices,
      hints,
      hintCount: hints.length,
      hintSuggestionFolded: f.querySelector('[data-hint-suggestion="1"]') !== null,
      pendingBlocks,
      pendingBlockCount: pendingBlocks.length,
      badges,
      diagCount: diags.length,
      diags,
      buttons,
      futureButtons: buttons.filter((b) => b.action === 'proof-restore-future'),
      reopenButtons: buttons.filter((b) => b.action === 'proof-reopen'),
      planExecuteButtons: buttons.filter((b) => b.action === 'proof-plan-execute'),
      planCancelButtons: buttons.filter((b) => b.action === 'proof-plan-cancel'),
      inputPresent: f.querySelector('[data-action="proof-step-input"]') !== null,
      inputValue: f.querySelector('[data-action="proof-step-input"]') === null ? null : String(f.querySelector('[data-action="proof-step-input"]').value || ''),
      fenceText: textOf(f),
      cardText: cardEl === null ? textOf(f) : textOf(cardEl),
    }
  }
  const fences = allFences.map((f, index) => readFence(f, index))
  const assistantNodes = [...document.querySelectorAll('[data-chat-node-key]')]
    .filter((node) => node.getAttribute('data-chat-flow-kind') === 'assistant-step')
  const assistants = assistantNodes.map((node) => ({
    full: textOf(node),
    bareText: stripFences(node),
    hasFence: node.querySelector('.dslc-fence') !== null,
    fenceCount: node.querySelectorAll('.dslc-fence').length,
  }))
  const userNodes = [...document.querySelectorAll('[data-chat-node-key]')]
    .filter((node) => node.getAttribute('data-chat-flow-kind') === 'user')
  const users = userNodes.map((node) => {
    const bubble = node.querySelector('[data-message-bubble]')
    const el = bubble === null ? node : bubble
    const quotes = [...el.querySelectorAll('[data-quote-preview]')].map((q) => String(q.innerText || q.textContent || '').trim())
    return {
      text: String(el.innerText || '').replace(/\s+$/, '').trim(),
      raw: String(el.textContent || '').trim(),
      quoteCount: quotes.length,
      quotes,
    }
  })
  const lastFence = fences.length > 0 ? fences[fences.length - 1] : null
  const lastAssistant = assistants.length > 0 ? assistants[assistants.length - 1] : null
  const allBadges = fences.flatMap((f) => f.badges.map((b) => ({ fence: f.index, stage: f.stage, ...b })))
  return {
    fenceCount: fences.length,
    fences,
    allBadges,
    badgeCount: allBadges.length,
    lastFence,
    assistants,
    assistantCount: assistants.length,
    lastAssistant,
    users,
    userNodeCount: users.length,
    bodyTail: String(document.body.innerText || '').slice(-900),
  }
}

/* ---------------------------------------------------------- state reads */
function readDecisions(dataDir) {
  const file = path.join(dataDir, 'history', 'decisions.jsonl')
  const lines = readTailText(file, 2000000).split('\n').filter((line) => line.trim() !== '')
  const entries = []
  for (const line of lines) {
    try { entries.push(JSON.parse(line)) } catch { /* partial line */ }
  }
  return entries
}
function stateSummary(raw) {
  const state = raw !== null && typeof raw === 'object' ? raw : {}
  const body = Array.isArray(state.proof_body) ? state.proof_body.map((item) => String(item)) : []
  const done = state.proof_done !== null && typeof state.proof_done === 'object' ? state.proof_done : {}
  const history = Array.isArray(state.history) ? state.history : []
  const derived = state.derived_proofs !== null && typeof state.derived_proofs === 'object' ? state.derived_proofs : {}
  const close = state.last_proof_close !== null && typeof state.last_proof_close === 'object' && !Array.isArray(state.last_proof_close)
    ? state.last_proof_close : null
  return {
    issued_qid: state.issued_qid ?? null,
    issued_at: state.issued_at ?? null,
    issued_code: state.issued_code ?? null,
    issued_proof: state.issued_proof ?? null,
    proof_body: body,
    proof_body_len: body.length,
    proof_done: done,
    proof_done_count: Object.keys(done).filter((id) => done[id] === true).length,
    proof_stage: state.proof_stage ?? {},
    proof_skipped: Array.isArray(state.proof_skipped) ? state.proof_skipped : [],
    skipped: Array.isArray(state.skipped) ? state.skipped : [],
    history,
    history_len: history.length,
    history_qids: history.map((entry) => entry && entry.qid),
    derived_proofs: Object.keys(derived),
    derived_proofs_count: Object.keys(derived).length,
    last_proof_close: close,
    last_proof_close_batch_start: close !== null && Number.isInteger(close.batchStart) ? close.batchStart : null,
    last_proof_close_stage: close !== null && Number.isInteger(close.stage) ? close.stage : null,
    proof_last_reject: state.proof_last_reject ?? null,
    proof_pending_suggestion: state.proof_pending_suggestion ?? null,
    proof_future: state.proof_future ?? null,
    proof_pending_plan: state.proof_pending_plan ?? null,
    proof_last_batch: state.proof_last_batch ?? null,
    last_decision: state.last_decision ?? null,
    last_card: state.last_card ?? null,
    flow: state.flow ?? null,
    order_mode: state.order_mode ?? null,
    calibration: state.calibration ?? null,
    taught_count: state.taught !== null && typeof state.taught === 'object' ? Object.keys(state.taught).length : 0,
  }
}
function changedKeys(before, after) {
  const a = before !== null && typeof before === 'object' ? before : {}
  const b = after !== null && typeof after === 'object' ? after : {}
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  const changed = []
  for (const key of keys) {
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) changed.push(key)
  }
  return changed.sort()
}
function fastSummary(fastEvents) {
  return fastEvents.map((entry) => ({
    time: entry.time,
    rule: entry.rule,
    text: entry.text,
    ms: entry.ms,
    intent: entry.intent,
    chars: entry.chars,
    cardStage: entry.cardStage,
    stateToken: entry.stateToken,
    currentStage: entry.currentStage,
    cardState: entry.cardState,
    rewoundFrom: entry.rewoundFrom,
    proof: entry.proof,
  }))
}

/* --------------------------------------------------------- scenario runner */
async function runStep(d, info, sc, step, ctx, side) {
  const { data, mock, logPath } = info
  const beforeAssist = await d.evaluate(`(${countAssistants.toString()})()`)
  const usersBefore = await d.evaluate(`(${countUsers.toString()})()`)
  const beforeFences = await d.evaluate('document.querySelectorAll(".dslc-fence").length')
  const decisionsBase = readDecisions(data).length
  const requestsBase = mock.requests.length
  const stateBeforeRaw = readJson(path.join(data, 'quiz', 'default.json'), null)
  const stateBefore = stateSummary(stateBeforeRaw)
  const logOffset = fs.existsSync(logPath) ? fs.statSync(logPath).size : 0
  const turn = {
    name: step.name,
    kind: step.kind,
    userIndex: step.userIndex !== undefined ? step.userIndex : usersBefore,
    usersBefore,
    beforeFences,
    beforeAssistants: beforeAssist,
  }
  const startedAt = Date.now()
  let waitMs = -1
  if (step.kind === 'send') {
    turn.text = step.text
    turn.via = 'composer-Input.insertText+Enter'
    await sendText(d, step.text)
    waitMs = await waitNewReply(d, beforeAssist, 180000)
    if (waitMs < 0) turn.error = 'no new assistant reply within 180s'
  } else if (step.kind === 'card-click') {
    turn.via = 'CDP-mouse-click'
    turn.selector = step.selector
    turn.target = step.target
    const click = await clickInFence(d, step.target, step.selector)
    turn.click = click
    turn.card = { ok: click !== null && click.clicked === true, click }
    if (click === null || click.clicked !== true) turn.error = click && click.error ? click.error : 'click failed'
    if (turn.error === undefined) {
      waitMs = await waitNewReply(d, beforeAssist, 180000)
      if (waitMs < 0) turn.error = 'no new assistant reply within 180s'
    }
  } else if (step.kind === 'card-submit') {
    turn.via = 'card-inline-textarea + CDP-click(' + (step.selector || 'proof-submit') + ')'
    turn.target = step.target
    turn.text = step.text
    const res = await typeInFenceAndClick(d, step.target, step.text, step.selector || 'button[data-action="proof-submit"]')
    turn.card = res
    if (res.ok !== true) turn.error = 'card inline submit did not complete'
    if (turn.error === undefined) {
      waitMs = await waitNewReply(d, beforeAssist, 180000)
      if (waitMs < 0) turn.error = 'no new assistant reply within 180s'
    }
  } else {
    turn.error = 'unknown step kind'
  }
  turn.waitMs = waitMs
  turn.turnMs = Date.now() - startedAt
  const dom = await d.evaluate(`(${readDom.toString()})()`)
  const stateAfterRaw = readJson(path.join(data, 'quiz', 'default.json'), null)
  const stateAfter = stateSummary(stateAfterRaw)
  const decisionsAll = readDecisions(data)
  const newDecisions = decisionsAll.slice(decisionsBase)
  const newMockRequests = mock.requests.slice(requestsBase)
  const newFastEvents = newDecisions.filter((entry) => entry.event === 'fast')
  const lastFence = dom.lastFence
  const lastUser = dom.users.length > 0 ? dom.users[dom.users.length - 1] : null
  const lastAssistant = dom.lastAssistant
  const newServerLog = serverLogSlice(logLinesSince(logPath, logOffset))
  turn.dom = dom
  turn.lastFence = lastFence
  turn.proofId = lastFence !== null && lastFence.kind !== 'question' ? lastFence.proofId : ''
  turn.leadText = lastAssistant !== null ? lastAssistant.bareText : ''
  turn.assistantFull = lastAssistant !== null ? lastAssistant.full : ''
  turn.lastUser = lastUser
  turn.stateBefore = stateBefore
  turn.state = stateAfter
  turn.stateUnchanged = JSON.stringify(stateAfterRaw) === JSON.stringify(stateBeforeRaw)
  turn.stateChangedKeys = changedKeys(stateBeforeRaw, stateAfterRaw)
  turn.fastEvents = fastSummary(newFastEvents)
  turn.newDecisions = newDecisions
  turn.newMockRequests = newMockRequests
  turn.mockCounts = mockCountsOf(newMockRequests)
  turn.newServerLog = newServerLog
  turn.newCard = dom.fenceCount > beforeFences && lastAssistant !== null && lastAssistant.hasFence === true
  turn.shots = []
  for (const sh of step.shots || []) {
    const name = `${side}-${sh.name}`
    let shotInfo = null
    if (sh.kind === 'viewport') shotInfo = await d.shotViewport(name, sh.target || { last: true })
    else if (sh.kind === 'span') shotInfo = await d.shotSpan(name, sh.from || {})
    else if (sh.kind === 'user') shotInfo = await d.shotUser(name, sh.userIndex === undefined ? -1 : sh.userIndex)
    if (shotInfo !== null) { shotInfo.name = name; turn.shots.push(shotInfo) }
  }
  if (turn.proofId !== '') ctx.proofId = turn.proofId
  return turn
}

async function captureScenario(d, sc, info) {
  const { data, mock } = info
  const stateBeforeRaw = readJson(path.join(data, 'quiz', 'default.json'), null)
  const result = {
    key: sc.key,
    side: sc.side,
    description: sc.description,
    revision: sc.revision,
    kernel: sc.kernel,
    kernelVersion: sc.kernelVersion,
    kernelSha: sc.kernelSha,
    worktree: sc.worktree,
    seedRaw: stateBeforeRaw,
    seedSummary: stateSummary(stateBeforeRaw),
    stepOrder: [],
    turns: {},
    screenshots: [],
  }
  await d.navigate(info.url)
  await sleep(600)
  const dismissed = await dismissDialogs(d)
  result.dismissed = dismissed
  if (dismissed.timedOut === true) throw new Error(`${sc.id}: product dialog did not dismiss: ` + JSON.stringify(dismissed))
  const composerReady = await d.waitFor(`(() => { const root = document.getElementById('root'); const el = document.querySelector('[contenteditable="true"][role="textbox"]'); return el !== null && (root === null || root.inert !== true); })()`, 30000)
  if (composerReady < 0) throw new Error(`${sc.id}: composer never became ready; page=` + (await d.evaluate('document.body.innerText')).slice(-500))
  await sleep(500)

  const enable = await enableFastThink(d, data)
  result.enabledFastThink = enable.enabled
  result.fastThinkTries = enable.tries
  if (!enable.enabled) throw new Error(`${sc.id}: fast-think session never enabled; tries=` + JSON.stringify(enable.tries) + '; page=' + (await d.evaluate('document.body.innerText')).slice(-500))
  await sleep(1200)

  const ctx = { proofId: '', side: sc.side, key: sc.key }
  for (const step of sc.steps) {
    if (step.only !== undefined && step.only !== sc.side) continue
    if (step.onlyBefore !== undefined && step.onlyBefore === sc.side) continue
    const turn = await runStep(d, info, sc, step, ctx, sc.side)
    result.stepOrder.push(step.name)
    result.turns[step.name] = turn
    for (const shot of turn.shots || []) {
      const file = path.join(DIR, shot.name)
      const exists = fs.existsSync(file)
      const bytes = exists ? fs.statSync(file).size : 0
      result.screenshots.push({ step: step.name, shot: shot.name, exists, bytes, info: shot })
    }
    if (turn.error !== undefined) {
      console.log(`  ! step ${step.name}: ${turn.error}`)
    } else {
      console.log(`  · ${step.name} ${turn.turnMs}ms card=${turn.lastFence ? turn.lastFence.kind + ':' + (turn.lastFence.stage ?? '-') + ':' + (turn.lastFence.statusData || '-') : '(none)'} fast=${turn.fastEvents.map((e) => e.rule).join(',') || '-'} mock=${JSON.stringify(turn.mockCounts)} state(stage=${turn.state.proof_body_len},closed=${turn.state.proof_done_count > 0 ? 'y' : 'n'},plan=${turn.state.proof_pending_plan ? turn.state.proof_pending_plan.targetIndex + '/' + turn.state.proof_pending_plan.total : '-'},batch=${turn.state.proof_last_batch ? turn.state.proof_last_batch.start + '-' + turn.state.proof_last_batch.end : '-'},future=${turn.state.proof_future ? turn.state.proof_future.stage : '-'},body=${turn.state.proof_body_len})`)
    }
  }
  result.proofId = ctx.proofId || ''
  result.finalStateRaw = readJson(path.join(data, 'quiz', 'default.json'), null)
  result.finalState = stateSummary(result.finalStateRaw)
  const decisionsAll = readDecisions(data)
  result.decisionsAll = decisionsAll
  result.fastEventsAll = fastSummary(decisionsAll.filter((entry) => entry.event === 'fast'))
  result.mockRequests = mock.requests.slice()
  result.mockCounts = mockCountsOf(result.mockRequests)
  result.serverLog = serverLogOf(sc.logPath)
  result.scenarioMs = Date.now() - (info.startedAt || Date.now())
  return result
}



/* --------------------------------------------------- scenario table */
const SCENARIO_DESCRIPTIONS = {
  'a-cross-goal-queue': 'sentence A at stage 3: cross-goal plan queued (After) / one step intro h accepted on goal 1 (Before); then 6 literal steps close goal 1 and the queued goal-2 plan auto-executes (After only)',
  'b-meta-plan': 'sentence B (plan + trailing meta `这个能改吗`) at stage 3: meta answered + plan queued (After) / read-only consult drops the plan (Before)',
  'c-goal2-direct': 'sentence C at stage 9 (goal 2 current): 5 steps appended in one submission (After) / one step intro h only (Before)',
  'd-orinr-wrong-target': 'literal `apply Or.inr` at stage 3: goal-shape explanation (After) / generic kernel `apply 的目标不匹配` rejection (Before)',
  'e-batch-undo': 'one-submission 5-step batch at stage 9 → closed 14; 【撤销闭合】 → batch start 9; resubmit → closed 14; `撤销一步` → 9',
  'f-old-card-batch': 'stage 9 → intro h → stage 10; submit sentence C in the OLD stage-9 card: rebase + multi-step batch → closed 14 (After) / one step intro h → stage 10 again (Before)',
  'g-undo-rewind': 'regression: stage 9 → intro h → 10; `回到第 9 步` → 9; intro h → 10; `撤销一步` → 9',
  'h-hint-pending-plan': 'queued plan at stage 3: 【提示】 / `下一步` answer goal 1 and keep the plan; 【执行计划】 before ready explains + keeps; 【取消计划】 drops the plan; re-queue works',
  'i-plan-execute-ready': 'queued plan ready from closing goal 1; auto-exec translator fails (empty) → plan kept + ready; 【执行计划】 runs 5 steps → closed 14',
  'k-partial-fail': 'one submission of 5 planned steps where step 5 is wrong (`exact h2`): verified prefix 4 committed (stage 13) + failing step diagnostics (After) / one step intro h (Before)',
}

const iMock = () => {
  let calls = 0
  return {
    translator: () => {
      calls += 1
      return calls === 1 ? MOCK_EMPTY_TRANSLATION : MOCK_MULTI_PLAN
    },
  }
}
const kMock = () => ({ translator: () => MOCK_BAD_BATCH })

const SCENARIOS = [
  {
    key: 'a-cross-goal-queue',
    mock: () => ({}),
    steps: [
      { name: 'resume', kind: 'send', text: '回到证明' },
      {
        name: 'queue',
        kind: 'card-submit',
        target: LAST,
        text: SENTENCE_A,
        shots: [{ kind: 'viewport', target: LAST, name: 'a-1-plan-queued.png' }],
      },
      { name: 'close1', kind: 'card-submit', target: LAST, text: GOAL1_CLOSING[0], only: 'after' },
      { name: 'close2', kind: 'card-submit', target: LAST, text: GOAL1_CLOSING[1], only: 'after' },
      {
        name: 'close3',
        kind: 'card-submit',
        target: LAST,
        text: GOAL1_CLOSING[2],
        only: 'after',
        shots: [{ kind: 'viewport', target: LAST, name: 'a-2-close-stage6.png' }],
      },
      { name: 'close4', kind: 'card-submit', target: LAST, text: GOAL1_CLOSING[3], only: 'after' },
      { name: 'close5', kind: 'card-submit', target: LAST, text: GOAL1_CLOSING[4], only: 'after' },
      {
        name: 'close6',
        kind: 'card-submit',
        target: LAST,
        text: GOAL1_CLOSING[5],
        only: 'after',
        shots: [
          { kind: 'viewport', target: LAST, name: 'a-3-auto-closed.png' },
          { kind: 'user', name: 'a-4-auto-user.png' },
        ],
      },
    ],
  },
  {
    key: 'b-meta-plan',
    mock: () => ({}),
    steps: [
      { name: 'resume', kind: 'send', text: '回到证明' },
      {
        name: 'meta',
        kind: 'card-submit',
        target: LAST,
        text: SENTENCE_B,
        shots: [
          { kind: 'viewport', target: LAST, name: 'b-1-meta-plan.png' },
          { kind: 'user', name: 'b-2-meta-user.png' },
        ],
      },
    ],
  },
  {
    key: 'c-goal2-direct',
    mock: () => ({}),
    steps: [
      { name: 'resume', kind: 'send', text: '回到证明' },
      {
        name: 'plan',
        kind: 'card-submit',
        target: LAST,
        text: SENTENCE_C,
        shots: [
          { kind: 'viewport', target: LAST, name: 'c-1-direct-closed.png' },
          { kind: 'user', name: 'c-2-direct-user.png' },
        ],
      },
    ],
  },
  {
    key: 'd-orinr-wrong-target',
    mock: () => ({}),
    steps: [
      { name: 'resume', kind: 'send', text: '回到证明' },
      {
        name: 'wrong',
        kind: 'card-submit',
        target: LAST,
        text: LITERAL_ORINR,
        shots: [{ kind: 'viewport', target: LAST, name: 'd-1-wrong-target.png' }],
      },
    ],
  },
  {
    key: 'e-batch-undo',
    mock: () => ({}),
    steps: [
      { name: 'resume', kind: 'send', text: '回到证明' },
      {
        name: 'plan',
        kind: 'card-submit',
        target: LAST,
        text: SENTENCE_C,
        shots: [{ kind: 'viewport', target: LAST, name: 'e-1-plan-closed.png' }],
      },
      {
        name: 'reopen',
        kind: 'card-click',
        target: LAST,
        selector: 'button[data-action="proof-reopen"]',
        only: 'after',
        shots: [{ kind: 'viewport', target: LAST, name: 'e-2-reopened.png' }],
      },
      {
        name: 'plan2',
        kind: 'card-submit',
        target: LAST,
        text: SENTENCE_C,
        only: 'after',
        shots: [{ kind: 'viewport', target: LAST, name: 'e-3-reclosed.png' }],
      },
      {
        name: 'undo-step',
        kind: 'send',
        text: '撤销一步',
        shots: [{ kind: 'viewport', target: LAST, name: 'e-4-undone.png' }],
      },
    ],
  },
  {
    key: 'f-old-card-batch',
    mock: () => ({}),
    steps: [
      { name: 'resume', kind: 'send', text: '回到证明' },
      { name: 'step10', kind: 'card-submit', target: LAST, text: 'intro h' },
      {
        name: 'old-submit',
        kind: 'card-submit',
        target: { stage: 9, status: 'open', which: 'first' },
        text: SENTENCE_C,
        shots: [
          { kind: 'viewport', target: LAST, name: 'f-1-old-batch-closed.png' },
          { kind: 'user', name: 'f-2-old-user.png' },
        ],
      },
    ],
  },
  {
    key: 'g-undo-rewind',
    mock: () => ({}),
    steps: [
      { name: 'resume', kind: 'send', text: '回到证明' },
      { name: 'step1', kind: 'card-submit', target: LAST, text: 'intro h' },
      {
        name: 'rewind-stage',
        kind: 'send',
        text: '回到第 9 步',
        shots: [{ kind: 'viewport', target: LAST, name: 'g-1-rewind.png' }],
      },
      { name: 'step2', kind: 'card-submit', target: LAST, text: 'intro h' },
      {
        name: 'undo',
        kind: 'send',
        text: '撤销一步',
        shots: [{ kind: 'viewport', target: LAST, name: 'g-2-undo.png' }],
      },
    ],
  },
  {
    key: 'h-hint-pending-plan',
    mock: () => ({}),
    steps: [
      { name: 'resume', kind: 'send', text: '回到证明' },
      {
        name: 'queue',
        kind: 'card-submit',
        target: LAST,
        text: SENTENCE_A,
        shots: [{ kind: 'viewport', target: LAST, name: 'h-1-plan-queued.png' }],
      },
      {
        name: 'hint',
        kind: 'card-click',
        target: LAST,
        selector: 'button[data-action="proof-hint"]',
        shots: [{ kind: 'viewport', target: LAST, name: 'h-2-hint.png' }],
      },
      {
        name: 'next',
        kind: 'send',
        text: '下一步',
        shots: [{ kind: 'viewport', target: LAST, name: 'h-3-next.png' }],
      },
      {
        name: 'exec-wait',
        kind: 'card-click',
        target: LAST,
        selector: 'button[data-action="proof-plan-execute"]',
        only: 'after',
        shots: [{ kind: 'viewport', target: LAST, name: 'h-4-execute-notready.png' }],
      },
      {
        name: 'cancel',
        kind: 'card-click',
        target: LAST,
        selector: 'button[data-action="proof-plan-cancel"]',
        only: 'after',
        shots: [{ kind: 'viewport', target: LAST, name: 'h-5-cancelled.png' }],
      },
      {
        name: 'requeue',
        kind: 'card-submit',
        target: LAST,
        text: SENTENCE_A,
        only: 'after',
        shots: [{ kind: 'viewport', target: LAST, name: 'h-6-requeued.png' }],
      },
    ],
  },
  {
    key: 'i-plan-execute-ready',
    mock: iMock,
    steps: [
      { name: 'resume', kind: 'send', text: '回到证明' },
      {
        name: 'queue',
        kind: 'card-submit',
        target: LAST,
        text: SENTENCE_A,
        shots: [{ kind: 'viewport', target: LAST, name: 'i-1-plan-queued.png' }],
      },
      { name: 'close1', kind: 'card-submit', target: LAST, text: GOAL1_CLOSING[0], only: 'after' },
      { name: 'close2', kind: 'card-submit', target: LAST, text: GOAL1_CLOSING[1], only: 'after' },
      { name: 'close3', kind: 'card-submit', target: LAST, text: GOAL1_CLOSING[2], only: 'after' },
      { name: 'close4', kind: 'card-submit', target: LAST, text: GOAL1_CLOSING[3], only: 'after' },
      { name: 'close5', kind: 'card-submit', target: LAST, text: GOAL1_CLOSING[4], only: 'after' },
      {
        name: 'close6',
        kind: 'card-submit',
        target: LAST,
        text: GOAL1_CLOSING[5],
        only: 'after',
        shots: [
          { kind: 'viewport', target: LAST, name: 'i-2-auto-fail-ready.png' },
          { kind: 'user', name: 'i-3-auto-fail-user.png' },
        ],
      },
      {
        name: 'execute',
        kind: 'card-click',
        target: LAST,
        selector: 'button[data-action="proof-plan-execute"]',
        only: 'after',
        shots: [
          { kind: 'viewport', target: LAST, name: 'i-4-manual-executed.png' },
          { kind: 'user', name: 'i-5-manual-user.png' },
        ],
      },
    ],
  },
  {
    key: 'k-partial-fail',
    mock: kMock,
    steps: [
      { name: 'resume', kind: 'send', text: '回到证明' },
      {
        name: 'plan',
        kind: 'card-submit',
        target: LAST,
        text: SENTENCE_C,
        shots: [
          { kind: 'viewport', target: LAST, name: 'k-1-partial.png' },
          { kind: 'user', name: 'k-2-partial-user.png' },
        ],
      },
      {
        name: 'undo-batch',
        kind: 'send',
        text: '撤销一步',
        shots: [{ kind: 'viewport', target: LAST, name: 'k-3-undo-batch.png' }],
      },
    ],
  },
]
const SCENARIO_KEYS = SCENARIOS.map((item) => item.key)

const SIDE_LABEL = SIDE === 'both' ? 'both' : SIDE
if (!['before', 'after', 'both'].includes(SIDE)) throw new Error('PROOFMULTI_SIDE must be before|after|both, got ' + JSON.stringify(SIDE))
const selectedRaw = String(process.env.PROOFMULTI_SCENARIOS || process.env.SCENARIOS || '')
  .split(',').map((item) => item.trim()).filter((item) => item !== '')
function keyMatches(key, side) {
  if (selectedRaw.length === 0) return true
  return selectedRaw.includes(key) || selectedRaw.includes(`${side}-${key}`)
}
const sides = SIDE === 'both' ? ['before', 'after'] : [SIDE]
for (const side of sides) {
  if (!SCENARIOS.some((base) => keyMatches(base.key, side))) {
    throw new Error(`PROOFMULTI_SCENARIOS selected no scenario for side ${side}: ` + selectedRaw.join(','))
  }
}



/* ------------------------------------------------------------- assertions */
function turnOf(r, name) { return r && r.turns ? r.turns[name] : null }
function lastTurnOf(r) {
  if (!r || !Array.isArray(r.stepOrder) || r.stepOrder.length === 0) return null
  return r.turns[r.stepOrder[r.stepOrder.length - 1]]
}
function L(t) { return t && t.lastFence ? t.lastFence : null }
function fastOf(t) { return t && Array.isArray(t.fastEvents) ? t.fastEvents : [] }
function fastRuleOf(t) { const f = fastOf(t); return f.length === 1 ? String(f[0].rule || '') : '' }
function fastProofOf(t) { const f = fastOf(t); return f.length === 1 && f[0].proof !== null && typeof f[0].proof === 'object' ? f[0].proof : null }
function auditOf(t) { return fastProofOf(t) || {} }
function topAudit(t) { const f = fastOf(t); return f.length === 1 ? f[0] : {} }
function leadOf(t) { return norm(t && t.leadText) }
function fullOf(t) { return norm(t && t.assistantFull) }
function noteOf(t) { const f = L(t); return norm(f !== null ? f.noteText : '') }
function rawOf(t) { const u = t && t.lastUser ? t.lastUser : null; return u === null ? '' : norm(u.raw) }
function hayOf(t) {
  const u = t && t.lastUser ? t.lastUser : null
  return u === null ? '' : norm([u.text, u.raw, ...(u.quotes || [])].join(' '))
}
function fencesOf(t) { return t && t.dom && Array.isArray(t.dom.fences) ? t.dom.fences : [] }
function pendingBlocksOf(t) { const f = L(t); return f && Array.isArray(f.pendingBlocks) ? f.pendingBlocks : [] }
function planOf(t) { return t && t.state ? t.state.proof_pending_plan : null }
function translatorOf(t) { return (t && Array.isArray(t.newMockRequests) ? t.newMockRequests : []).filter((q) => q.kind === 'translator') }
function modelOf(t) { return (t && Array.isArray(t.newMockRequests) ? t.newMockRequests : []).filter((q) => q.kind === 'model') }
function proofLinesOf(t) { return t && t.newServerLog && Array.isArray(t.newServerLog.proofLines) ? t.newServerLog.proofLines : [] }
function linesOf(t, re) { return proofLinesOf(t).filter((line) => re.test(line)) }
function decisionsFastOf(t) { return (t && Array.isArray(t.newDecisions) ? t.newDecisions : []).filter((entry) => entry.event === 'fast') }
function tacticNorms(f) { return (f && Array.isArray(f.tacticRowTexts) ? f.tacticRowTexts : []).map(norm) }
function sameSteps(f, steps) {
  return f !== null && f !== undefined && Array.isArray(f.tacticRowTexts)
    && f.tacticRowTexts.length === steps.length
    && tacticNorms(f).join('\u0001') === steps.map(norm).join('\u0001')
}
function bodyEq(t, steps) { return t !== undefined && t !== null && JSON.stringify(t.state.proof_body) === JSON.stringify(steps) }
function bodyIsPrefix(t, full, len) { return t !== undefined && t !== null && t.state.proof_body_len === len && JSON.stringify(t.state.proof_body) === JSON.stringify(full.slice(0, len)) }
function planEq(actual, expected) {
  if (actual === null || actual === undefined || expected === null || expected === undefined) return false
  return actual.proofId === expected.proofId && actual.stage === expected.stage
    && actual.targetIndex === expected.targetIndex && actual.total === expected.total
    && actual.instruction === expected.instruction
    && (expected.targetGoal === undefined || actual.targetGoal === expected.targetGoal)
}
function bodyUnchangedExceptMeta(t) {
  const keys = t && Array.isArray(t.stateChangedKeys) ? t.stateChangedKeys : []
  return keys.every((key) => !['proof_body', 'proof_stage', 'proof_done', 'proof_last_close', 'history', 'proof_pending_plan', 'proof_last_batch', 'issued_proof'].includes(key))
}
function shotsOk(r, names) {
  const list = (r && Array.isArray(r.screenshots) ? r.screenshots : [])
  return names.every((name) => {
    const hit = list.find((item) => item.shot === `${r.side}-${name}` || item.shot === name)
    return hit !== undefined && hit.exists === true && hit.bytes > 2000
  })
}
function shotsDetail(r) {
  return (r && Array.isArray(r.screenshots) ? r.screenshots : []).map((item) => ({ shot: item.shot, bytes: item.bytes, mode: item.info && item.info.mode, tall: item.info && item.info.tall, fits: item.info && item.info.fits }))
}
function reopenOf(dom) {
  const fences = dom && Array.isArray(dom.fences) ? dom.fences : []
  return fences.flatMap((f) => (f.reopenButtons || []).map((b) => ({ fence: f.index, stage: f.stage, reopen: b.reopen, label: b.label })))
}
function planButtonOrder(f) { return (f && Array.isArray(f.buttons) ? f.buttons : []).map((b) => b.action) }
function pendingWait(pb, target, instruction) {
  return pb !== undefined && pb.target === target && pb.status === 'waiting' && pb.instruction === instruction
    && pb.title.includes('待执行计划') && pb.statusText.includes('完成当前目标 1/2 后自动执行')
}
function pendingReady(pb, target, instruction) {
  return pb !== undefined && pb.target === target && pb.status === 'ready' && pb.instruction === instruction
    && pb.title.includes('待执行计划') && pb.statusText.includes('目标已轮到')
}
function singleFast(t) { const f = fastOf(t); return f.length === 1 ? f[0] : null }

/* --------------------------------------------------------- Before checks */
function runBeforeChecks(R) {
  const ok = (label, condition, detail) => check(`before-${label}`, condition, detail)
  const r = (key) => (R && R[key] && typeof R[key].error !== 'string' ? R[key] : null)

  /* ---- a-cross-goal-queue ---- */
  {
    const rb = r('a-cross-goal-queue')
    const tb = turnOf(rb, 'queue')
    const lf = L(tb)
    const tr = translatorOf(tb)
    ok('a-cross-goal-queue: Before translator is called with the OLD one-step prompt and answers only `intro h`; goal 1/2 is polluted → stage 4 = STAGE3 + intro h (2 goals); plan lost',
      tb !== undefined && tr.length === 1 && tr[0].multiCapable === false && tr[0].planAuto === false
        && JSON.stringify(tr[0].replySteps) === JSON.stringify(['intro h'])
        && bodyEq(tb, [...STAGE3, 'intro h']) && tb.state.proof_stage[PROOF] === 4 && tb.state.proof_done_count === 0
        && tb.state.proof_pending_plan === null && tb.state.proof_last_batch === null && tb.state.proof_future === null
        && lf !== null && lf.stage === 4 && lf.statusData === 'open' && lf.goalCount === 2 && lf.tacticRows === 4,
      { translator: tr.map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', replySteps: q.replySteps, planAuto: q.planAuto })), body: tb && tb.state.proof_body, stage: lf && lf.stage, status: lf && lf.statusData, goals: lf && lf.goalCount, pendingPlan: tb && tb.state.proof_pending_plan })
    ok('a-cross-goal-queue: Before note announces the old one-step hand-off (`本步只做了 intro h；其余请下一步继续`); no pending-plan block, no 【执行计划】/【取消计划】, no goal-plan audit/log; plan steps never applied',
      tb !== undefined && noteOf(tb).includes('本步只做了 intro h') && noteOf(tb).includes('其余请下一步继续')
        && pendingBlocksOf(tb).length === 0 && (lf.planExecuteButtons || []).length === 0 && (lf.planCancelButtons || []).length === 0
        && auditOf(tb).source === 'translator' && auditOf(tb).intent === 'single-step' && auditOf(tb).pendingPlan === undefined && auditOf(tb).goalGuard === undefined
        && linesOf(tb, /proof-plan-queue/).length === 0
        && !hayOf(tb).includes('apply Or.inr') && !hayOf(tb).includes('And.intro') && !hayOf(tb).includes('exact True.intro')
        && tb.state.proof_body.every((step) => !/Or\.inr|And\.intro|True\.intro|exact h$/.test(step)),
      { note: noteOf(tb), pendingBlocks: pendingBlocksOf(tb).length, audit: auditOf(tb), planQueueLogs: linesOf(tb, /proof-plan-queue/).length, body: tb && tb.state.proof_body })
    ok('a-cross-goal-queue: Before runs the fast path only (0 model / 0 plan logs) and `resume` renders the stage-3 card first', rb !== null && rb.stepOrder.join(',') === 'resume,queue' && rb.mockCounts.model === 0 && turnOf(rb, 'resume') !== undefined && L(turnOf(rb, 'resume')).stage === 3 && tb !== undefined && tb.mockCounts.translator === 1, { stepOrder: rb && rb.stepOrder, mockCounts: rb && rb.mockCounts, resumeStage: rb && turnOf(rb, 'resume') && L(turnOf(rb, 'resume')).stage })
  }

  /* ---- b-meta-plan ---- */
  {
    const rb = r('b-meta-plan')
    const tb = turnOf(rb, 'meta')
    const lf = L(tb)
    ok('b-meta-plan: Before treats the whole sentence as a question → read-only consult (0 translator, 0 steps, body stays STAGE3, no plan queued, no pending block/buttons) and does NOT answer `这个能改吗`',
      tb !== undefined && translatorOf(tb).length === 0 && bodyEq(tb, STAGE3) && tb.state.proof_pending_plan === null
        && lf !== null && lf.stage === 3 && lf.statusData === 'note' && lf.goalCount === 2
        && noteOf(tb).includes('还差 2 个目标') && noteOf(tb).includes('证明还没闭合') && !noteOf(tb).includes('能改') && !noteOf(tb).includes('改上一步')
        && pendingBlocksOf(tb).length === 0 && (lf.planExecuteButtons || []).length === 0 && (lf.planCancelButtons || []).length === 0
        && auditOf(tb).source === 'consult' && auditOf(tb).consultKind === 'check' && auditOf(tb).pendingPlan === undefined
        && linesOf(tb, /proof-plan-queue/).length === 0,
      { note: noteOf(tb), body: tb && tb.state.proof_body, pendingPlan: tb && tb.state.proof_pending_plan, audit: auditOf(tb), pendingBlocks: pendingBlocksOf(tb).length })
    ok('b-meta-plan: Before user bubble keeps the full sentence (incl. `这个能改吗`) and the reply is a plain consult note; 0 model requests; plan kept nowhere (no proof_pending_plan / proof_pending_suggestion unrelated)',
      tb !== undefined && rawOf(tb).includes('这个能改吗') && rawOf(tb).includes('接着证明Or.inr') && rb.mockCounts.model === 0 && rb.mockCounts.translator === 0 && (tb.state.proof_pending_plan === null || tb.state.proof_pending_plan === undefined), { raw: rawOf(tb), mockCounts: rb && rb.mockCounts })
  }

  /* ---- c-goal2-direct ---- */
  {
    const rb = r('c-goal2-direct')
    const tb = turnOf(rb, 'plan')
    const lf = L(tb)
    const tr = translatorOf(tb)
    ok('c-goal2-direct: Before translator (old one-step prompt) answers only `intro h` → stage 10 = STAGE9 + intro h (1 step, goal still open, proof not closed); plan lost',
      tb !== undefined && tr.length === 1 && tr[0].multiCapable === false && tr[0].planAuto === false
        && JSON.stringify(tr[0].replySteps) === JSON.stringify(['intro h'])
        && bodyEq(tb, [...STAGE9, 'intro h']) && tb.state.proof_stage[PROOF] === 10 && tb.state.proof_done_count === 0
        && tb.state.proof_pending_plan === null && tb.state.proof_last_batch === null
        && lf !== null && lf.stage === 10 && lf.statusData === 'open' && lf.goalCount === 1 && lf.tacticRows === 10 && norm(lf.tacticRowTexts[9]) === 'intro h'
        && noteOf(tb).includes('本步只做了 intro h'),
      { translator: tr.map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', replySteps: q.replySteps })), body: tb && tb.state.proof_body, stage: lf && lf.stage, status: lf && lf.statusData, goals: lf && lf.goalCount, note: noteOf(tb) })
    ok('c-goal2-direct: Before is one step, not a batch (no appendedSteps/batchStart/steps/planExecution audit, no proof-batch log, no batch tracking); 0 model',
      tb !== undefined && auditOf(tb).source === 'translator' && auditOf(tb).appendedSteps === undefined && auditOf(tb).batchStart === undefined && auditOf(tb).steps === undefined && auditOf(tb).planExecution === undefined
        && linesOf(tb, /proof-batch/).length === 0 && linesOf(tb, /proof-plan-execute/).length === 0
        && tb.state.proof_last_batch === null && rb.mockCounts.model === 0,
      { audit: auditOf(tb), batchLogs: linesOf(tb, /proof-batch/).length, lastBatch: tb && tb.state.proof_last_batch })
  }

  /* ---- d-orinr-wrong-target ---- */
  {
    const rb = r('d-orinr-wrong-target')
    const tb = turnOf(rb, 'wrong')
    const lf = L(tb)
    const reject = tb && tb.state ? tb.state.proof_last_reject : null
    ok('d-orinr-wrong-target: Before literal `apply Or.inr` hits the kernel → rejected card with the generic `apply 的目标不匹配` diagnostic + `明确 tactic…不会把它换成别的策略` note; no write, draft kept',
      tb !== undefined && translatorOf(tb).length === 0 && bodyEq(tb, STAGE3) && tb.state.proof_pending_plan === null
        && lf !== null && lf.stage === 3 && lf.statusData === 'rejected' && lf.goalCount === 2 && lf.diagCount >= 1
        && lf.diags[0].code === 'elab-tactic-failed' && lf.diags[0].msg.includes('目标不匹配') && lf.diags[0].msg.includes('Or.inr')
        && noteOf(tb).includes('明确 tactic') && noteOf(tb).includes('不会把它换成别的策略')
        && lf.inputValue === LITERAL_ORINR && pendingBlocksOf(tb).length === 0
        && reject !== null && reject.proofId === PROOF && reject.stage === 3 && reject.step === LITERAL_ORINR
        && Array.isArray(reject.diagnostics) && reject.diagnostics[0] && reject.diagnostics[0].code === 'elab-tactic-failed' && reject.diagnostics[0].message.includes('目标不匹配'),
      { note: noteOf(tb), diags: lf && lf.diags, reject, inputValue: lf && lf.inputValue, body: tb && tb.state.proof_body })
    ok('d-orinr-wrong-target: Before audit = literal-step / source literal / outcome rejected (no goalGuard, no goal-guard log); only `proof-try` + `proof-try-rejected`; state keys changed are metadata only (no body/stage/done/plan write)',
      tb !== undefined && auditOf(tb).source === 'literal' && auditOf(tb).intent === 'literal-step' && auditOf(tb).outcome === 'rejected' && auditOf(tb).literal === true && auditOf(tb).goalGuard === undefined
        && linesOf(tb, /proof-goal-guard/).length === 0 && linesOf(tb, /proof-try .*lit=1/).length === 1 && linesOf(tb, /proof-try-rejected/).length === 1
        && bodyUnchangedExceptMeta(tb) && tb.state.proof_stage[PROOF] === 3 && tb.state.proof_done_count === 0 && rb.mockCounts.model === 0 && rb.mockCounts.translator === 0,
      { audit: auditOf(tb), changedKeys: tb && tb.stateChangedKeys, goalGuardLogs: linesOf(tb, /proof-goal-guard/).length, tryLogs: linesOf(tb, /proof-try/).map((l) => l.slice(0, 90)), mockCounts: rb && rb.mockCounts })
  }

  /* ---- e-batch-undo ---- */
  {
    const rb = r('e-batch-undo')
    const tp = turnOf(rb, 'plan')
    const tu = turnOf(rb, 'undo-step')
    ok('e-batch-undo: Before `plan` turn only appends `intro h` → stage 10 open (no closed card, no 【撤销闭合】, no batch/close snapshot, translator 1 single)',
      tp !== undefined && bodyEq(tp, [...STAGE9, 'intro h']) && tp.state.proof_done_count === 0 && tp.state.proof_last_batch === null && tp.state.last_proof_close === null
        && L(tp).stage === 10 && L(tp).statusData === 'open' && (L(tp).reopenButtons || []).length === 0
        && reopenOf(tp.dom).length === 0 && translatorOf(tp).length === 1 && translatorOf(tp)[0].multiCapable === false
        && noteOf(tp).includes('本步只做了 intro h'),
      { body: tp && tp.state.proof_body, stage: L(tp) && L(tp).stage, status: L(tp) && L(tp).statusData, close: tp && tp.state.last_proof_close, reopenButtons: reopenOf(tp && tp.dom), translator: translatorOf(tp).map((q) => q.replySteps) })
    ok('e-batch-undo: Before `撤销一步` is a plain one-step rewind 10 → 9 (body STAGE9); no reopen involved; no batch/last_proof_close/future; fast rule proof-rewind, intent rewind',
      tu !== undefined && bodyEq(tu, STAGE9) && tu.state.proof_done_count === 0 && tu.state.last_proof_close === null && tu.state.proof_last_batch === null && tu.state.proof_future === null
        && L(tu).stage === 9 && L(tu).statusData === 'open' && (L(tu).reopenButtons || []).length === 0
        && noteOf(tu).includes('已回到第 9 步') && fastRuleOf(tu) === 'proof-rewind' && auditOf(tu).source === 'rewind' && auditOf(tu).intent === 'rewind'
        && linesOf(tu, /proof-batch/).length === 0 && linesOf(tu, /proof-plan-execute/).length === 0
        && rb.stepOrder.join(',') === 'resume,plan,undo-step',
      { body: tu && tu.state.proof_body, note: noteOf(tu), audit: auditOf(tu), stepOrder: rb && rb.stepOrder, close: tu && tu.state.last_proof_close, batch: tu && tu.state.proof_last_batch })
  }

  /* ---- f-old-card-batch ---- */
  {
    const rb = r('f-old-card-batch')
    const t10 = turnOf(rb, 'step10')
    const tb = turnOf(rb, 'old-submit')
    const lf = L(tb)
    const tr = translatorOf(tb)
    ok('f-old-card-batch: Before `step10` puts the live proof at stage 10 = STAGE9 + intro h (1 goal, open); 0 translator',
      t10 !== undefined && bodyEq(t10, [...STAGE9, 'intro h']) && t10.state.proof_stage[PROOF] === 10 && t10.state.proof_done_count === 0
        && L(t10).stage === 10 && L(t10).statusData === 'open' && L(t10).goalCount === 1 && L(t10).tacticRows === 10
        && translatorOf(t10).length === 0,
      { body: t10 && t10.state.proof_body, stage: L(t10) && L(t10).stage, status: L(t10) && L(t10).statusData })
    ok('f-old-card-batch: Before old stage-9 card submit rebases to 9, then the old translator answers only `intro h` → stage 10 again (body STAGE9 + intro h; plan never runs; not closed; future dropped as same-body; no auto-plan log)',
      tb !== undefined && tr.length === 1 && tr[0].multiCapable === false && tr[0].planAuto === false
        && JSON.stringify(tr[0].replySteps) === JSON.stringify(['intro h'])
        && bodyEq(tb, [...STAGE9, 'intro h']) && tb.state.proof_stage[PROOF] === 10 && tb.state.proof_done_count === 0
        && tb.state.proof_future === null && tb.state.proof_pending_plan === null && tb.state.last_proof_close === null && tb.state.proof_last_batch === null
        && lf !== null && lf.stage === 10 && lf.statusData === 'open' && lf.goalCount === 1 && lf.tacticRows === 10 && norm(lf.tacticRowTexts[9]) === 'intro h'
        && noteOf(tb).startsWith('已回到第 9 步（旧卡）继续；') && noteOf(tb).includes('已回退（未保留）') && noteOf(tb).includes('本步只做了 intro h')
        && linesOf(tb, /proof-plan-execute/).length === 0 && linesOf(tb, /proof-batch/).length === 0,
      { translator: tr.map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', replySteps: q.replySteps })), body: tb && tb.state.proof_body, future: tb && tb.state.proof_future, note: noteOf(tb), audit: auditOf(tb), planExecLogs: linesOf(tb, /proof-plan-execute/).length })
    ok('f-old-card-batch: Before old-card audit = cardState old / cardStage 9 / currentStage 10 / rewoundFrom 10 (source translator, intent imperative-complete) and the old-card token is sent; plan is lost (no pending plan, no pending block, no plan buttons)',
      tb !== undefined && hayOf(tb).includes('@s=9#') && auditOf(tb).cardState === 'old' && auditOf(tb).cardStage === 9 && auditOf(tb).currentStage === 10 && auditOf(tb).rewoundFrom === 10
        && topAudit(tb).cardStage === 9 && topAudit(tb).currentStage === 10 && /^s=9#[0-9a-f]{8}$/.test(String(topAudit(tb).stateToken || ''))
        && auditOf(tb).source === 'translator' && auditOf(tb).intent === 'imperative-complete'
        && linesOf(tb, /proof-card-state .*cardState=old cardStage=9 currentStage=10 .*rewoundFrom=10/).length >= 1
        && pendingBlocksOf(tb).length === 0 && (lf.planExecuteButtons || []).length === 0 && (lf.planCancelButtons || []).length === 0,
      { raw: rawOf(tb).slice(0, 160), audit: auditOf(tb), top: topAudit(tb), stateLines: linesOf(tb, /proof-card-state/), pendingBlocks: pendingBlocksOf(tb).length })
  }

  /* ---- g-undo-rewind ---- */
  {
    const rb = r('g-undo-rewind')
    const t1 = turnOf(rb, 'step1')
    const tr = turnOf(rb, 'rewind-stage')
    const t2 = turnOf(rb, 'step2')
    const tu = turnOf(rb, 'undo')
    ok('g-undo-rewind: Before regression path is intact: intro h → stage 10; `回到第 9 步` → stage 9 (exact, body STAGE9, no future/batch); intro h → 10; `撤销一步` → 9',
      t1 !== undefined && bodyEq(t1, [...STAGE9, 'intro h']) && L(t1).stage === 10 && L(t1).statusData === 'open'
        && tr !== undefined && bodyEq(tr, STAGE9) && L(tr).stage === 9 && L(tr).statusData === 'open' && L(tr).goalCount === 1
        && noteOf(tr).includes('已回到第 9 步（截断后重新判卷）') && fastRuleOf(tr) === 'proof-rewind' && auditOf(tr).source === 'rewind' && auditOf(tr).intent === 'rewind'
        && tr.state.proof_last_batch === null && tr.state.proof_future === null
        && t2 !== undefined && bodyEq(t2, [...STAGE9, 'intro h']) && L(t2).stage === 10
        && tu !== undefined && bodyEq(tu, STAGE9) && L(tu).stage === 9 && L(tu).statusData === 'open' && noteOf(tu).includes('已回到第 9 步')
        && tu.state.proof_last_batch === null && tu.state.proof_future === null && tu.state.proof_done_count === 0
        && turnOf(rb, 'resume') !== undefined && L(turnOf(rb, 'resume')).stage === 9
        && rb.mockCounts.translator === 0 && rb.mockCounts.model === 0,
      { step1: t1 && { body: t1.state.proof_body, stage: L(t1) && L(t1).stage }, rewind: tr && { body: tr.state.proof_body, note: noteOf(tr), audit: auditOf(tr), batch: tr.state.proof_last_batch }, step2: t2 && { stage: L(t2) && L(t2).stage }, undo: tu && { body: tu.state.proof_body, note: noteOf(tu), audit: auditOf(tu) } })
  }

  /* ---- h-hint-pending-plan ---- */
  {
    const rb = r('h-hint-pending-plan')
    const tq = turnOf(rb, 'queue')
    const th = turnOf(rb, 'hint')
    const tn = turnOf(rb, 'next')
    ok('h-hint-pending-plan: Before queue turn is the same old path (stage 4 = STAGE3 + intro h, plan lost); hint at stage 4 is a read-only note for the polluted goal 1 (no course hints / no verified suggestion there; no pending block); `下一步` at stage 4 finds no auto-verified step (`当前目标下没找到可自动验证的一步`) + `还差 2 个目标`; no pending plan anywhere; 0 translator on hint/next',
      tq !== undefined && bodyEq(tq, [...STAGE3, 'intro h']) && tq.state.proof_pending_plan === null && translatorOf(tq).length === 1
        && th !== undefined && bodyEq(th, [...STAGE3, 'intro h']) && L(th).stage === 4 && L(th).statusData === 'note' && L(th).goalCount === 2
        && (noteOf(th).includes('这题没有课程提示') || noteOf(th).includes('课程提示（不含答案）'))
        && pendingBlocksOf(th).length === 0 && translatorOf(th).length === 0 && auditOf(th).source === 'hint'
        && auditOf(th).suggestion !== undefined && auditOf(th).suggestion.offered === false && L(th).hintSuggestionFolded === false
        && tn !== undefined && bodyEq(tn, [...STAGE3, 'intro h']) && L(tn).stage === 4 && L(tn).statusData === 'note' && L(tn).goalCount === 2
        && noteOf(tn).includes('还差 2 个目标')
        && (noteOf(tn).includes('当前目标下没找到可自动验证的一步') || noteOf(tn).includes('可选下一步'))
        && pendingBlocksOf(tn).length === 0
        && translatorOf(tn).length === 0 && auditOf(tn).source === 'consult' && auditOf(tn).consultKind === 'next'
        && auditOf(tn).suggestion !== undefined && auditOf(tn).suggestion.offered === false
        && rb.stepOrder.join(',') === 'resume,queue,hint,next' && rb.mockCounts.model === 0 && rb.mockCounts.translator === 1,
      { queue: tq && { body: tq.state.proof_body, plan: tq.state.proof_pending_plan }, hint: th && { stage: L(th) && L(th).stage, note: noteOf(th), hints: L(th) && L(th).hintCount, audit: auditOf(th) }, next: tn && { stage: L(tn) && L(tn).stage, note: noteOf(tn), audit: auditOf(tn) }, stepOrder: rb && rb.stepOrder })
  }

  /* ---- i-plan-execute-ready ---- */
  {
    const rb = r('i-plan-execute-ready')
    const tq = turnOf(rb, 'queue')
    ok('i-plan-execute-ready: Before only runs resume + queue (stage 4, plan lost, no pending block, no 【执行计划】/【取消计划】 buttons, no plan logs); the ready-execute path does not exist',
      rb !== null && rb.stepOrder.join(',') === 'resume,queue'
        && tq !== undefined && bodyEq(tq, [...STAGE3, 'intro h']) && tq.state.proof_pending_plan === null
        && pendingBlocksOf(tq).length === 0 && (L(tq).planExecuteButtons || []).length === 0 && (L(tq).planCancelButtons || []).length === 0
        && translatorOf(tq).length === 1 && translatorOf(tq)[0].multiCapable === false
        && rb.finalState.proof_body_len === 4 && rb.finalState.proof_done_count === 0 && rb.finalState.proof_pending_plan === null
        && rb.fastEventsAll.every((e) => !/plan-execute|plan-cancel/.test(String(e.rule || '')))
        && linesOf(tq, /proof-plan-/).length === 0,
      { stepOrder: rb && rb.stepOrder, state: rb && rb.finalState && { body: rb.finalState.proof_body, plan: rb.finalState.proof_pending_plan, done: rb.finalState.proof_done_count }, pendingBlocks: pendingBlocksOf(tq).length, audit: auditOf(tq), planLogs: linesOf(tq, /proof-plan-/).length })
  }

  /* ---- k-partial-fail ---- */
  {
    const rb = r('k-partial-fail')
    const tb = turnOf(rb, 'plan')
    const tr = translatorOf(tb)
    ok('k-partial-fail: Before translator answers only `intro h` → stage 10 (1 step, open, 0 diagnostics, no partial/prefix); not closed; 0 model',
      tb !== undefined && tr.length === 1 && tr[0].multiCapable === false && JSON.stringify(tr[0].replySteps) === JSON.stringify(['intro h'])
        && bodyEq(tb, [...STAGE9, 'intro h']) && tb.state.proof_stage[PROOF] === 10 && tb.state.proof_done_count === 0
        && tb.state.proof_last_batch === null && tb.state.proof_last_reject === null
        && L(tb).stage === 10 && L(tb).statusData === 'open' && L(tb).goalCount === 1 && L(tb).tacticRows === 10 && L(tb).diagCount === 0
        && noteOf(tb).includes('本步只做了 intro h') && auditOf(tb).outcome === 'accepted' && auditOf(tb).partial === undefined
        && linesOf(tb, /proof-partial/).length === 0 && linesOf(tb, /proof-batch/).length === 0 && rb.mockCounts.model === 0,
      { translator: tr.map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', replySteps: q.replySteps })), body: tb && tb.state.proof_body, stage: L(tb) && L(tb).stage, note: noteOf(tb), audit: auditOf(tb) })
  }

  /* ---- cross-scenario invariants (Before) ---- */
  {
    const rs = ['a-cross-goal-queue', 'b-meta-plan', 'c-goal2-direct', 'd-orinr-wrong-target', 'e-batch-undo', 'f-old-card-batch', 'g-undo-rewind', 'h-hint-pending-plan', 'i-plan-execute-ready', 'k-partial-fail'].map((key) => r(key)).filter((x) => x !== null)
    const planQueueLines = rs.flatMap((sc) => Object.entries(sc.turns).flatMap(([name, t]) => linesOf(t, /proof-plan-queue/).map((line) => `${sc.key}/${name}: ${line}`)))
    const planExecLines = rs.flatMap((sc) => Object.entries(sc.turns).flatMap(([name, t]) => linesOf(t, /proof-plan-execute/).map((line) => `${sc.key}/${name}: ${line}`)))
    const batchLines = rs.flatMap((sc) => Object.entries(sc.turns).flatMap(([name, t]) => linesOf(t, /proof-batch/).map((line) => `${sc.key}/${name}: ${line}`)))
    ok('cross-before: no Before scenario ever logs a #366 queue / plan-execute / batch line, never writes proof_pending_plan/proof_last_batch/last_proof_close.batchStart, and never renders a pending block or 【执行计划】/【取消计划】 button',
      rs.length === 10 && planQueueLines.length === 0 && planExecLines.length === 0 && batchLines.length === 0
        && rs.every((sc) => sc.finalState && (sc.finalState.proof_pending_plan === null || sc.finalState.proof_pending_plan === undefined) && (sc.finalState.proof_last_batch === null || sc.finalState.proof_last_batch === undefined)
          && (sc.finalState.last_proof_close === null || sc.finalState.last_proof_close.batchStart === undefined))
        && rs.every((sc) => Object.values(sc.turns).every((t) => pendingBlocksOf(t).length === 0 && (L(t) ? (L(t).planExecuteButtons || []).length === 0 && (L(t).planCancelButtons || []).length === 0 : true)))
        && rs.every((sc) => sc.fastEventsAll.every((e) => !['proof-plan-execute', 'proof-plan-cancel'].includes(String(e.rule || '')) && e.proof !== undefined && (e.proof.pendingPlan === undefined || e.proof.pendingPlan === null) && (e.proof.goalGuard === undefined) && (e.proof.planExecution === undefined))),
      { scenarios: rs.length, planQueueLines, planExecLines, batchLines, finalPending: rs.map((sc) => ({ key: sc.key, plan: sc.finalState && sc.finalState.proof_pending_plan, batch: sc.finalState && sc.finalState.proof_last_batch, close: sc.finalState && sc.finalState.last_proof_close })) })
  }
}



function closedOf(t) { return t && t.state && t.state.last_proof_close ? t.state.last_proof_close : null }
function isClosedFull(t) {
  const close = closedOf(t)
  return t !== undefined && t !== null && close !== null && close.proofId === PROOF && close.stage === 14
    && Array.isArray(close.body) && JSON.stringify(close.body) === JSON.stringify(FULL14)
    && t.state.proof_done_count === 1 && t.state.proof_done[PROOF] === true && t.state.proof_body_len === 0 && t.state.issued_proof === null
}
/* --------------------------------------------------------- After checks */
function runAfterChecks(R) {
  const ok = (label, condition, detail) => check(`after-${label}`, condition, detail)
  const r = (key) => (R && R[key] && typeof R[key].error !== 'string' ? R[key] : null)

  /* ---- a-cross-goal-queue ---- */
  {
    const ra = r('a-cross-goal-queue')
    const tq = turnOf(ra, 'queue')
    const lfq = L(tq)
    const c1 = turnOf(ra, 'close1')
    const c3 = turnOf(ra, 'close3')
    const c6 = turnOf(ra, 'close6')
    const lf6 = L(c6)
    const tr6 = translatorOf(c6)
    const planQ = planOf(tq)
    ok('a-cross-goal-queue: After sentence A is attributed to goal 2/2 → body UNCHANGED at stage 3, 0 translator calls, plan persisted in proof_pending_plan (target 2/2, original sentence A, targetGoal = goal 2/2); goal 1 is not polluted',
      tq !== undefined && bodyEq(tq, STAGE3) && tq.state.proof_stage[PROOF] === 3 && tq.state.proof_done_count === 0
        && planEq(planQ, { proofId: PROOF, stage: 3, targetIndex: 2, total: 2, instruction: SENTENCE_A, targetGoal: GOALS3_TEXT[1] })
        && planQ !== null && typeof planQ.targetGoalKey === 'string' && planQ.targetGoalKey.startsWith(GOALS3_TEXT[1] + '\u0000')
        && tq.state.proof_last_batch === null && tq.state.proof_future === null && tq.state.proof_done_count === 0
        && translatorOf(tq).length === 0 && tq.mockCounts.translator === 0 && tq.mockCounts.model === 0
        && lfq !== null && lfq.stage === 3 && lfq.statusData === 'note' && lfq.goalCount === 2 && lfq.tacticRows === 3 && lfq.diagCount === 0,
      { body: tq && tq.state.proof_body, stage: lfq && lfq.stage, status: lfq && lfq.statusData, plan: planQ, translator: tq && tq.mockCounts, goals: lfq && lfq.goalCount })
    ok('a-cross-goal-queue: After reply explains attribution + queue (`属于目标 2/2`, `不是当前目标 1/2`, `已记下你的计划`, auto-run after goal 1, `没有写盘`) and offers goal-1 next step `intro h`; card renders [data-pending-plan] waiting 2/2 with sentence A + 【执行计划】/【取消计划】 buttons (order 提交→提示→执行计划→取消计划→换题→反馈)',
      tq !== undefined && noteOf(tq).includes('属于目标 2/2') && noteOf(tq).includes('不是当前目标 1/2') && noteOf(tq).includes('已记下你的计划')
        && noteOf(tq).includes('等目标 2/2 成为当前目标后按顺序自动执行') && noteOf(tq).includes('没有写盘') && noteOf(tq).includes('当前目标 1/2 可先做') && noteOf(tq).includes('intro h')
        && pendingBlocksOf(tq).length === 1 && pendingWait(pendingBlocksOf(tq)[0], '2/2', SENTENCE_A)
        && pendingBlocksOf(tq)[0].goal.startsWith('目标 2：')
        && (lfq.planExecuteButtons || []).length === 1 && lfq.planExecuteButtons[0].label === '执行计划' && lfq.planExecuteButtons[0].executePlan === '1'
        && (lfq.planCancelButtons || []).length === 1 && lfq.planCancelButtons[0].label === '取消计划' && lfq.planCancelButtons[0].cancelPlan === '1'
        && (() => { const actions = planButtonOrder(lfq); const iHint = actions.indexOf('proof-hint'); const iEx = actions.indexOf('proof-plan-execute'); const iCan = actions.indexOf('proof-plan-cancel'); const iSwap = actions.indexOf('proof-swap'); return iHint >= 0 && iHint < iEx && iEx < iCan && iCan < iSwap })(),
      { note: noteOf(tq), pendingBlocks: pendingBlocksOf(tq), buttons: lfq && planButtonOrder(lfq), planButtons: lfq && { execute: lfq.planExecuteButtons, cancel: lfq.planCancelButtons } })
    ok('a-cross-goal-queue: After queue audit = goal-plan/cross-goal-plan with goalGuard other-goal Or.inr→goal 2, pendingPlan {target:2,total:2,instruction:A,replaced:false}, suggestion {offered,step:intro h,closes:false}, goals 1/2; token @s=3#…; log `proof-plan-queue … stage=3 current=1/2 target=2/2 trigger=Or.inr source=guard pending=1 replaced=0 suggestion=1`; 0 proof-try / 0 model',
      tq !== undefined && auditOf(tq).source === 'goal-plan' && auditOf(tq).intent === 'cross-goal-plan' && auditOf(tq).outcome === 'note'
        && auditOf(tq).goalGuard !== undefined && auditOf(tq).goalGuard.kind === 'other-goal' && auditOf(tq).goalGuard.shape === 'or' && auditOf(tq).goalGuard.trigger === 'Or.inr' && auditOf(tq).goalGuard.otherGoal === 2 && auditOf(tq).goalGuard.total === 2
        && auditOf(tq).pendingPlan !== undefined && auditOf(tq).pendingPlan.target === 2 && auditOf(tq).pendingPlan.total === 2 && auditOf(tq).pendingPlan.instruction === SENTENCE_A && auditOf(tq).pendingPlan.replaced === false
        && auditOf(tq).suggestion !== undefined && auditOf(tq).suggestion.offered === true && auditOf(tq).suggestion.step === 'intro h' && auditOf(tq).suggestion.closes === false
        && auditOf(tq).goals !== undefined && auditOf(tq).goals.current === 1 && auditOf(tq).goals.total === 2
        && auditOf(tq).attempts === 0 && auditOf(tq).literal === undefined
        && topAudit(tq).cardStage === 3 && topAudit(tq).currentStage === 3 && /^s=3#[0-9a-f]{8}$/.test(String(topAudit(tq).stateToken || ''))
        && linesOf(tq, /proof-plan-queue id=/).length === 1
        && linesOf(tq, /proof-plan-queue id=.* stage=3 current=1\/2 target=2\/2 trigger=Or\.inr source=guard pending=1 replaced=0 suggestion=1/).length === 1
        && linesOf(tq, /proof-try id=/).length === 0 && linesOf(tq, /proof-goal-guard id=/).length === 0
        && hayOf(tq).includes('@s=3#') && rawOf(tq).includes(SENTENCE_A),
      { audit: auditOf(tq), top: { cardStage: topAudit(tq).cardStage, stateToken: topAudit(tq).stateToken, currentStage: topAudit(tq).currentStage, cardState: topAudit(tq).cardState }, queueLogs: linesOf(tq, /proof-plan-queue/), raw: rawOf(tq).slice(0, 160) })
    ok('a-cross-goal-queue: After goal-1 closing steps 1–5 are literal and keep the plan queued (stage 4→8; body = STAGE3 + first 5 closing steps; pendingPlan still on the card + `待执行计划仍保留`; 0 translator; no auto-execute log yet)',
      c1 !== undefined && c3 !== undefined && bodyEq(c1, [...STAGE3, GOAL1_CLOSING[0]]) && c1.state.proof_stage[PROOF] === 4
        && bodyEq(c3, [...STAGE3, ...GOAL1_CLOSING.slice(0, 3)]) && c3.state.proof_stage[PROOF] === 6
        && planEq(planOf(c3), { proofId: PROOF, stage: 3, targetIndex: 2, total: 2, instruction: SENTENCE_A })
        && pendingBlocksOf(c3).length === 1 && pendingWait(pendingBlocksOf(c3)[0], '2/2', SENTENCE_A)
        && noteOf(c3).includes('待执行计划仍保留') && noteOf(c3).includes('提示/下一步不会清掉它')
        && c3.state.proof_last_batch !== null && c3.state.proof_last_batch.start === 5 && c3.state.proof_last_batch.end === 6
        && translatorOf(c1).length === 0 && translatorOf(c3).length === 0 && c3.mockCounts.translator === 0
        && linesOf(c3, /proof-plan-execute id=/).length === 0 && auditOf(c3).source === 'literal' && auditOf(c3).literal === true,
      { close1: c1 && { body: c1.state.proof_body, batch: c1.state.proof_last_batch, translator: c1.mockCounts.translator }, close3: c3 && { body: c3.state.proof_body, batch: c3.state.proof_last_batch, plan: planOf(c3), note: noteOf(c3), pendingBlocks: pendingBlocksOf(c3), audit: auditOf(c3) } })
    ok('a-cross-goal-queue: After submission #6 (the literal goal-1 closer) auto-runs the queued plan in the SAME batch: translator multi-step prompt with original sentence A + plan-auto notice returns 5 steps; proof closes at stage 14 = STAGE3 + 6 closing steps + 5 plan steps; plan cleared; batchStart=8',
      c6 !== undefined && isClosedFull(c6)
        && closedOf(c6).batchStart === 8
        && tr6.length === 1 && tr6[0].multiCapable === true && tr6[0].planAuto === true && tr6[0].instruction === SENTENCE_A && JSON.stringify(tr6[0].replySteps) === JSON.stringify(GOAL2_PLAN)
        && c6.mockCounts.model === 0
        && c6.state.proof_pending_plan === null && c6.state.proof_last_batch === null && c6.state.proof_future === null
        && c6.state.history_len === 1 && c6.state.history[0].qid === PROOF && c6.state.history[0].decision === 'mark-proof' && c6.state.history[0].solved === true
        && lf6 !== null && lf6.stage === 14 && lf6.statusData === 'closed' && lf6.goalCount === 0 && lf6.tacticRows === 14
        && sameSteps(lf6, FULL14) && pendingBlocksOf(c6).length === 0 && (lf6.planExecuteButtons || []).length === 0
        && lf6.inputPresent === false,
      { state: c6 && { bodyLen: c6.state.proof_body_len, stage: c6.state.proof_stage[PROOF], done: c6.state.proof_done, close: closedOf(c6) && { stage: closedOf(c6).stage, batchStart: closedOf(c6).batchStart, bodyLen: Array.isArray(closedOf(c6).body) ? closedOf(c6).body.length : -1 }, plan: c6.state.proof_pending_plan, batch: c6.state.proof_last_batch, future: c6.state.proof_future, history: c6.state.history }, translator: tr6.map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', planAuto: q.planAuto, instruction: q.instruction, replySteps: q.replySteps })), card: lf6 && { stage: lf6.stage, status: lf6.statusData, goals: lf6.goalCount, rows: lf6.tacticRows, lastTactic: lf6.lastTacticText } })
    ok('a-cross-goal-queue: After closed-card note = `目标 2/2 已轮到：已自动执行你记下的计划（一次追加 5 步）：…。证明闭合！本次一次追加 6 步（第 9–14 步）：…。可按【撤销闭合】整批回到第 8 步（含自动执行的计划），或【继续做题】。`; reopen = 8; 【撤销闭合】button present',
      c6 !== undefined && noteOf(c6).startsWith('目标 2/2 已轮到：已自动执行你记下的计划（一次追加 5 步）')
        && noteOf(c6).includes('一次追加 5 步）：intro h、apply Or.inr、apply And.intro、exact True.intro、exact h')
        && noteOf(c6).includes('证明闭合！本次一次追加 6 步（第 9–14 步）：exact And.right h2、intro h、apply Or.inr、apply And.intro、exact True.intro、exact h')
        && noteOf(c6).includes('整批回到第 8 步') && noteOf(c6).includes('含自动执行的计划')
        && (lf6.reopenButtons || []).length === 1 && lf6.reopenButtons[0].reopen === '8' && lf6.reopenButtons[0].label === '撤销闭合',
      { note: noteOf(c6), reopenButtons: lf6 && lf6.reopenButtons })
    ok('a-cross-goal-queue: After close6 audit = closed / source literal / closePolicy literal / appendedSteps 6 / batchStart 8 / steps [closing-step-6 + 5 plan steps] / translator absent (literal+auto) / planExecution {target:2,total:2,instruction:A,outcome:accepted,attempts:1,acceptedSteps:5,steps:PLAN5,plan.closes:true} / no goals key; logs `proof-plan-execute … target=2/2 source=auto outcome=accepted steps=5`, `proof-batch … appended=6 start=8 end=14 autoPlan=1`, 5 lit=0 proof-try idx lines',
      c6 !== undefined && auditOf(c6).outcome === 'closed' && auditOf(c6).source === 'literal' && auditOf(c6).closePolicy === 'literal' && auditOf(c6).literal === true
        && auditOf(c6).stage === 14 && auditOf(c6).appendedSteps === 6 && auditOf(c6).batchStart === 8
        && JSON.stringify(auditOf(c6).steps) === JSON.stringify([GOAL1_CLOSING[5], ...GOAL2_PLAN])
        && auditOf(c6).translator === undefined && auditOf(c6).goals === undefined
        && auditOf(c6).planExecution !== undefined && auditOf(c6).planExecution.target === 2 && auditOf(c6).planExecution.total === 2
        && auditOf(c6).planExecution.instruction === SENTENCE_A && auditOf(c6).planExecution.outcome === 'accepted' && auditOf(c6).planExecution.attempts === 1
        && auditOf(c6).planExecution.acceptedSteps === 5 && JSON.stringify(auditOf(c6).planExecution.steps) === JSON.stringify(GOAL2_PLAN)
        && auditOf(c6).planExecution.plan !== undefined && auditOf(c6).planExecution.plan.closes === true
        && linesOf(c6, /proof-plan-execute id=.* target=2\/2 source=auto outcome=accepted steps=5/).length === 1
        && linesOf(c6, /proof-batch id=.* appended=6 start=8 end=14 autoPlan=1/).length === 1
        && linesOf(c6, /proof-try id=.* lit=0/).length === 5
        && linesOf(c6, /proof-try id=.* idx=1\/5/).length === 1 && linesOf(c6, /proof-try id=.* idx=5\/5/).length === 1
        && linesOf(c6, /proof-try id=.* lit=1 .*exact And\.right h2/).length === 1
        && linesOf(c6, /proof-plan-queue id=/).length === 0 && c6.state.proof_last_reject === null,
      { audit: auditOf(c6), logs: { planExec: linesOf(c6, /proof-plan-execute/), batch: linesOf(c6, /proof-batch/), tries: linesOf(c6, /proof-try/).map((l) => l.slice(0, 110)) } })
    ok('a-cross-goal-queue: After scenario-wide translator requests = 1 (only the auto-run on close6; multi+planAuto+instruction=A, 5 steps); steps 1–5 are literal with 0 translator; shots a-1/a-2/a-3/a-4 exist',
      ra !== null && ra.mockRequests.filter((q) => q.kind === 'translator').length === 1
        && ra.stepOrder.join(',') === 'resume,queue,close1,close2,close3,close4,close5,close6'
        && shotsOk(ra, ['a-1-plan-queued.png', 'a-2-close-stage6.png', 'a-3-auto-closed.png', 'a-4-auto-user.png']),
      { translatorRequests: ra && ra.mockRequests.filter((q) => q.kind === 'translator').map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', planAuto: q.planAuto, instruction: q.instruction, replySteps: q.replySteps, callIndex: q.callIndex })), stepOrder: ra && ra.stepOrder, shots: shotsDetail(ra) })
  }

  /* ---- b-meta-plan ---- */
  {
    const ra = r('b-meta-plan')
    const tb = turnOf(ra, 'meta')
    const lf = L(tb)
    const plan = planOf(tb)
    ok('b-meta-plan: After strips the trailing meta `这个能改吗`, keeps the plan (goal 2/2) and leaves the body at STAGE3; plan instruction = action text only (no `能改`); 0 translator / 0 model',
      tb !== undefined && bodyEq(tb, STAGE3) && tb.state.proof_stage[PROOF] === 3 && tb.state.proof_done_count === 0
        && planEq(plan, { proofId: PROOF, stage: 3, targetIndex: 2, total: 2, instruction: '接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h', targetGoal: GOALS3_TEXT[1] })
        && plan !== null && !plan.instruction.includes('能改') && plan.instruction.includes('接着证明Or.inr')
        && translatorOf(tb).length === 0 && tb.mockCounts.translator === 0 && tb.mockCounts.model === 0
        && lf !== null && lf.stage === 3 && lf.statusData === 'note' && lf.goalCount === 2 && lf.tacticRows === 3,
      { body: tb && tb.state.proof_body, plan, translator: tb && tb.mockCounts, stage: lf && lf.stage, status: lf && lf.statusData })
    ok('b-meta-plan: After note = queue attribution (`已记下你的计划`, goal 2/2) + separate meta answer (`关于「这个能改吗」：能改。现在停在第 3 步，当前目标 1/2。…「撤销一步」…「回到第 K 步」…「重做这题」… 你的目标 2/2 计划还在待执行队列里 … 这条提问本身没有改证明体`); pending block waiting 2/2 + buttons',
      tb !== undefined && noteOf(tb).includes('属于目标 2/2') && noteOf(tb).includes('已记下你的计划')
        && noteOf(tb).includes('关于「这个能改吗」') && noteOf(tb).includes('能改。') && noteOf(tb).includes('现在停在第 3 步') && noteOf(tb).includes('当前目标 1/2')
        && noteOf(tb).includes('「撤销一步」') && noteOf(tb).includes('回到第 K 步') && noteOf(tb).includes('重做这题')
        && noteOf(tb).includes('你的目标 2/2 计划还在待执行队列里') && noteOf(tb).includes('这条提问本身没有改证明体')
        && pendingBlocksOf(tb).length === 1 && pendingWait(pendingBlocksOf(tb)[0], '2/2', '接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h')
        && (lf.planExecuteButtons || []).length === 1 && (lf.planCancelButtons || []).length === 1,
      { note: noteOf(tb), pendingBlocks: pendingBlocksOf(tb), buttons: lf && planButtonOrder(lf) })
    ok('b-meta-plan: After audit = goal-plan/cross-goal-plan + metaQuestions [这个能改吗] + goalGuard/pendingPlan/suggestion; log `proof-plan-queue … stage=3 current=1/2 target=2/2 trigger=Or.inr source=guard pending=1 replaced=0 suggestion=1`; raw bubble keeps full sentence B; 0 proof-try',
      tb !== undefined && auditOf(tb).source === 'goal-plan' && auditOf(tb).intent === 'cross-goal-plan'
        && Array.isArray(auditOf(tb).metaQuestions) && auditOf(tb).metaQuestions.length === 1 && auditOf(tb).metaQuestions[0] === '这个能改吗'
        && auditOf(tb).goalGuard !== undefined && auditOf(tb).goalGuard.kind === 'other-goal' && auditOf(tb).goalGuard.trigger === 'Or.inr' && auditOf(tb).goalGuard.otherGoal === 2
        && auditOf(tb).pendingPlan !== undefined && auditOf(tb).pendingPlan.replaced === false
        && auditOf(tb).suggestion !== undefined && auditOf(tb).suggestion.offered === true && auditOf(tb).suggestion.step === 'intro h'
        && topAudit(tb).cardStage === 3 && topAudit(tb).currentStage === 3 && /^s=3#[0-9a-f]{8}$/.test(String(topAudit(tb).stateToken || ''))
        && linesOf(tb, /proof-plan-queue id=/).length === 1
        && linesOf(tb, /proof-plan-queue id=.* stage=3 current=1\/2 target=2\/2 trigger=Or\.inr source=guard pending=1 replaced=0 suggestion=1/).length === 1
        && linesOf(tb, /proof-try id=/).length === 0 && linesOf(tb, /proof-meta|proof-plan-execute|proof-goal-guard/).length === 0
        && hayOf(tb).includes('@s=3#') && rawOf(tb).includes('这个能改吗') && rawOf(tb).includes('接着证明Or.inr')
        && shotsOk(ra, ['b-1-meta-plan.png', 'b-2-meta-user.png']),
      { audit: auditOf(tb), top: { cardStage: topAudit(tb).cardStage, stateToken: topAudit(tb).stateToken, currentStage: topAudit(tb).currentStage }, logs: linesOf(tb, /proof-/).map((l) => l.slice(0, 110)), raw: rawOf(tb).slice(0, 160), shots: shotsDetail(ra) })
  }

  /* ---- c-goal2-direct ---- */
  {
    const ra = r('c-goal2-direct')
    const tb = turnOf(ra, 'plan')
    const lf = L(tb)
    const tr = translatorOf(tb)
    ok('c-goal2-direct: After ONE submission at stage 9 appends all 5 planned steps → proof closes at stage 14 = STAGE9 + GOAL2_PLAN; body=[] after close; last_proof_close {stage:14, batchStart:9, body:14}; done {P:true}; history 1 solved; plan/last_batch/future all null',
      tb !== undefined && isClosedFull(tb) && closedOf(tb).batchStart === 9
        && tb.state.proof_pending_plan === null && tb.state.proof_last_batch === null && tb.state.proof_future === null
        && tb.state.history_len === 1 && tb.state.history[0].qid === PROOF && tb.state.history[0].decision === 'mark-proof' && tb.state.history[0].solved === true
        && tb.state.proof_stage[PROOF] === 14,
      { state: tb && { body: tb.state.proof_body, stage: tb.state.proof_stage[PROOF], done: tb.state.proof_done, close: closedOf(tb) && { stage: closedOf(tb).stage, batchStart: closedOf(tb).batchStart, bodyLen: closedOf(tb).body.length }, plan: tb.state.proof_pending_plan, batch: tb.state.proof_last_batch, history: tb.state.history } })
    ok('c-goal2-direct: After card = closed at stage 14, 0 goals, 14 tactic rows with rows 10–14 = GOAL2_PLAN; note lists the appended tactics and `整批回到第 9 步`; reopen button = 9',
      tb !== undefined && lf !== null && lf.stage === 14 && lf.statusData === 'closed' && lf.goalCount === 0 && lf.tacticRows === 14
        && sameSteps(lf, FULL14) && norm(lf.tacticRowTexts[9]) === 'intro h' && norm(lf.tacticRowTexts[13]) === 'exact h'
        && lf.latestTacticRows === 1 && norm(lf.latestTacticText) === 'exact h'
        && noteOf(tb).startsWith('证明闭合！本次一次追加 5 步（第 10–14 步）：')
        && noteOf(tb).includes('一次追加 5 步（第 10–14 步）：intro h、apply Or.inr、apply And.intro、exact True.intro、exact h')
        && noteOf(tb).includes('整批回到第 9 步') && (lf.reopenButtons || []).length === 1 && lf.reopenButtons[0].reopen === '9',
      { card: lf && { stage: lf.stage, status: lf.statusData, goals: lf.goalCount, rows: lf.tacticRows, rows9to13: lf.tacticRowTexts.slice(9), note: noteOf(tb), reopen: lf.reopenButtons } })
    ok('c-goal2-direct: After translator = 1 request, multi-step prompt (capable, planAuto=false), original sentence C, returns 5 steps; 0 model; audit = closed / translator / closePolicy translated / appendedSteps 5 / batchStart 9 / steps GOAL2_PLAN / translator {steps:PLAN5, plan.closes:true, note, evidence} / candidates / no goals key; logs `proof-batch … appended=5 start=9 end=14 autoPlan=0`, 5 lit=0 proof-try idx lines, `proof-plan … steps=5`',
      tb !== undefined && tr.length === 1 && tr[0].multiCapable === true && tr[0].planAuto === false && tr[0].instruction === SENTENCE_C && JSON.stringify(tr[0].replySteps) === JSON.stringify(GOAL2_PLAN)
        && tb.mockCounts.model === 0
        && auditOf(tb).outcome === 'closed' && auditOf(tb).source === 'translator' && auditOf(tb).closePolicy === 'translated' && auditOf(tb).literal === undefined
        && auditOf(tb).stage === 14 && auditOf(tb).appendedSteps === 5 && auditOf(tb).batchStart === 9
        && JSON.stringify(auditOf(tb).steps) === JSON.stringify(GOAL2_PLAN)
        && auditOf(tb).translator !== undefined && JSON.stringify(auditOf(tb).translator.steps) === JSON.stringify(GOAL2_PLAN)
        && auditOf(tb).translator.plan !== undefined && auditOf(tb).translator.plan.closes === true
        && typeof auditOf(tb).translator.note === 'string' && auditOf(tb).translator.note.includes('按你的多步计划全部追加')
        && auditOf(tb).candidates !== undefined && typeof auditOf(tb).candidates.generated === 'number'
        && auditOf(tb).goals === undefined && auditOf(tb).planExecution === undefined
        && topAudit(tb).cardStage === 9 && topAudit(tb).currentStage === 9 && /^s=9#[0-9a-f]{8}$/.test(String(topAudit(tb).stateToken || ''))
        && linesOf(tb, /proof-batch id=.* appended=5 start=9 end=14 autoPlan=0/).length === 1
        && linesOf(tb, /proof-try id=.* lit=0/).length === 5
        && linesOf(tb, /proof-try id=.* idx=1\/5/).length === 1 && linesOf(tb, /proof-try id=.* idx=5\/5/).length === 1
        && linesOf(tb, /proof-plan id=.* steps=5/).length === 1
        && linesOf(tb, /proof-plan-execute id=/).length === 0
        && tb.state.proof_last_reject === null
        && hayOf(tb).includes('@s=9#') && rawOf(tb).includes(SENTENCE_C)
        && shotsOk(ra, ['c-1-direct-closed.png', 'c-2-direct-user.png']),
      { translator: tr.map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', planAuto: q.planAuto, instruction: q.instruction, replySteps: q.replySteps, replyNote: q.replyNote })), audit: auditOf(tb), logs: { batch: linesOf(tb, /proof-batch/), plan: linesOf(tb, /proof-plan id=/), tries: linesOf(tb, /proof-try/).length }, shots: shotsDetail(ra) })
  }

  /* ---- d-orinr-wrong-target ---- */
  {
    const ra = r('d-orinr-wrong-target')
    const tb = turnOf(ra, 'wrong')
    const lf = L(tb)
    const reject = tb && tb.state ? tb.state.proof_last_reject : null
    ok('d-orinr-wrong-target: After literal `apply Or.inr` is answered by the goal-shape guard, NOT the kernel: status note, 0 kernel diagnostics, body STAGE3 unchanged, plan null; note explains goal 1/2 is not a disjunction, `apply Or.inr` cannot hit it, goal 2/2 is (after `intro`), invites the plan sentence, mentions auto-run queue; draft kept',
      tb !== undefined && translatorOf(tb).length === 0 && bodyEq(tb, STAGE3) && tb.state.proof_pending_plan === null && tb.state.proof_done_count === 0
        && lf !== null && lf.stage === 3 && lf.statusData === 'note' && lf.goalCount === 2 && lf.tacticRows === 3 && lf.diagCount === 0
        && noteOf(tb).includes('当前目标 1/2') && noteOf(tb).includes('还不是析取式') && noteOf(tb).includes('Or.inr') && noteOf(tb).includes('用不到它上面')
        && noteOf(tb).includes('目标 2/2') && noteOf(tb).includes('先 intro 之后才是析取式')
        && noteOf(tb).includes('先 intro') && noteOf(tb).includes('再 Or.inr') && noteOf(tb).includes('会先记下来、等那个目标轮到时自动执行') && noteOf(tb).includes('没有写盘')
        && !noteOf(tb).includes('明确 tactic') && !noteOf(tb).includes('内核不接受') && !noteOf(tb).includes('不会把它换成别的策略')
        && lf.inputValue === LITERAL_ORINR && pendingBlocksOf(tb).length === 0 && (lf.planExecuteButtons || []).length === 0
        && (lf.consultKinds || []).includes('meta')
        && reject !== null && reject.proofId === PROOF && reject.stage === 3 && reject.step === LITERAL_ORINR
        && Array.isArray(reject.diagnostics) && reject.diagnostics[0] && reject.diagnostics[0].code === 'goal-mismatch' && reject.diagnostics[0].message.includes('当前目标 1/2') && reject.diagnostics[0].message.includes('目标 2/2'),
      { note: noteOf(tb), diags: lf && lf.diags, diagCount: lf && lf.diagCount, inputValue: lf && lf.inputValue, consultKinds: lf && lf.consultKinds, reject, body: tb && tb.state.proof_body })
    ok('d-orinr-wrong-target: After audit = note / source goal-guard / intent wrong-target / goalGuard {kind:literal-other-goal,shape:or,trigger:Or.inr,otherGoal:2,total:2} / literal true / attempts 0; log `proof-goal-guard … kind=other-goal trigger=Or.inr current=1/2 other=2 stage=3 literal=1`; 0 proof-try / 0 plan-queue; state metadata-only write, 0 model',
      tb !== undefined && auditOf(tb).outcome === 'note' && auditOf(tb).source === 'goal-guard' && auditOf(tb).intent === 'wrong-target'
        && auditOf(tb).goalGuard !== undefined && auditOf(tb).goalGuard.kind === 'literal-other-goal' && auditOf(tb).goalGuard.shape === 'or' && auditOf(tb).goalGuard.trigger === 'Or.inr' && auditOf(tb).goalGuard.otherGoal === 2 && auditOf(tb).goalGuard.total === 2
        && auditOf(tb).literal === true && auditOf(tb).attempts === 0
        && topAudit(tb).cardStage === 3 && topAudit(tb).currentStage === 3 && /^s=3#[0-9a-f]{8}$/.test(String(topAudit(tb).stateToken || ''))
        && linesOf(tb, /proof-goal-guard id=.* kind=other-goal trigger=Or\.inr current=1\/2 other=2 stage=3 literal=1/).length === 1
        && linesOf(tb, /proof-try id=/).length === 0 && linesOf(tb, /proof-plan-queue id=/).length === 0 && linesOf(tb, /proof-plan-execute id=/).length === 0
        && bodyUnchangedExceptMeta(tb) && tb.state.proof_stage[PROOF] === 3 && ra.mockCounts.model === 0 && ra.mockCounts.translator === 0
        && hayOf(tb).includes('@s=3#') && rawOf(tb).includes(LITERAL_ORINR)
        && shotsOk(ra, ['d-1-wrong-target.png']),
      { audit: auditOf(tb), top: { cardStage: topAudit(tb).cardStage, stateToken: topAudit(tb).stateToken, currentStage: topAudit(tb).currentStage }, changedKeys: tb && tb.stateChangedKeys, logs: linesOf(tb, /proof-/).map((l) => l.slice(0, 120)), raw: rawOf(tb).slice(0, 140), shots: shotsDetail(ra) })
  }

  /* ---- e-batch-undo ---- */
  {
    const ra = r('e-batch-undo')
    const tp = turnOf(ra, 'plan')
    const tr = turnOf(ra, 'reopen')
    const tp2 = turnOf(ra, 'plan2')
    const tu = turnOf(ra, 'undo-step')
    ok('e-batch-undo: After `plan` = one-submission 5-step batch → closed 14 (batchStart 9, reopen button 9); note `证明闭合！本次一次追加 5 步（第 10–14 步）：…整批回到第 9 步`; audit closed/translator/appendedSteps 5/batchStart 9/translator/candidates',
      tp !== undefined && isClosedFull(tp) && closedOf(tp).batchStart === 9
        && (L(tp).reopenButtons || []).length === 1 && L(tp).reopenButtons[0].reopen === '9'
        && noteOf(tp).startsWith('证明闭合！本次一次追加 5 步（第 10–14 步）：') && noteOf(tp).includes('整批回到第 9 步')
        && auditOf(tp).outcome === 'closed' && auditOf(tp).source === 'translator' && auditOf(tp).appendedSteps === 5 && auditOf(tp).batchStart === 9
        && JSON.stringify(auditOf(tp).steps) === JSON.stringify(GOAL2_PLAN) && auditOf(tp).translator !== undefined && auditOf(tp).planExecution === undefined
        && linesOf(tp, /proof-batch id=.* appended=5 start=9 end=14 autoPlan=0/).length === 1 && tp.mockCounts.model === 0,
      { state: tp && { close: closedOf(tp) && { stage: closedOf(tp).stage, batchStart: closedOf(tp).batchStart }, done: tp.state.proof_done, plan: tp.state.proof_pending_plan }, audit: auditOf(tp), note: noteOf(tp).slice(0, 160) })
    ok('e-batch-undo: After clicking 【撤销闭合】 → back to the BATCH START stage 9 (not 13): body STAGE9, goal 2 current (1 goal), 9 tactic rows, done cleared, last_proof_close null, history mark-proof removed, plan/last_batch/future null, 0 translator; note `已撤销闭合，回到第 9 步；…`; token on the clicked closed card @s=14#… (resolved cardState=closed)',
      tr !== undefined && bodyEq(tr, STAGE9) && tr.state.proof_stage[PROOF] === 9 && tr.state.proof_done_count === 0
        && tr.state.last_proof_close === null && tr.state.proof_last_batch === null && tr.state.proof_future === null && tr.state.proof_pending_plan === null
        && tr.state.history_len === 0 && tr.state.issued_proof === PROOF
        && L(tr) !== null && L(tr).stage === 9 && L(tr).statusData === 'open' && L(tr).goalCount === 1 && L(tr).tacticRows === 9 && sameSteps(L(tr), STAGE9)
        && noteOf(tr).includes('已撤销闭合，回到第 9 步') && (L(tr).reopenButtons || []).length === 0
        && fastRuleOf(tr) === 'proof-reopen' && auditOf(tr).source === 'reopen' && auditOf(tr).reopened === true && auditOf(tr).stage === 9
        && topAudit(tr).cardStage === 14 && topAudit(tr).currentStage === 14 && /^s=14#[0-9a-f]{8}$/.test(String(topAudit(tr).stateToken || ''))
        && hayOf(tr).includes('撤销闭合 @s=14#')
        && linesOf(tr, /proof-card-state id=.* action=proof-reopen cardState=closed cardStage=14 currentStage=14 /).length === 1
        && translatorOf(tr).length === 0,
      { body: tr && tr.state.proof_body, close: tr && tr.state.last_proof_close, history: tr && tr.state.history, note: noteOf(tr), audit: auditOf(tr), top: { cardStage: topAudit(tr).cardStage, stateToken: topAudit(tr).stateToken, currentStage: topAudit(tr).currentStage }, raw: rawOf(tr).slice(0, 140), logs: linesOf(tr, /proof-card-state|proof-reopen/).map((l) => l.slice(0, 130)) })
    ok('e-batch-undo: After re-submitting sentence C on the reopened stage-9 card → closed 14 again (batchStart 9), translator called again (multi, 5 steps); then plain-text `撤销一步` at the closed state → reopen to batch start 9 (not 13), fast rule proof-reopen, intent reopen, reason undo-close-command, token-less command log cardState=command currentStage=14; done cleared, history removed, plan/last_batch/future null',
      tp2 !== undefined && isClosedFull(tp2) && closedOf(tp2).batchStart === 9
        && translatorOf(tp2).length === 1 && translatorOf(tp2)[0].multiCapable === true && translatorOf(tp2)[0].planAuto === false && translatorOf(tp2)[0].instruction === SENTENCE_C
        && JSON.stringify(translatorOf(tp2)[0].replySteps) === JSON.stringify(GOAL2_PLAN)
        && auditOf(tp2).outcome === 'closed' && auditOf(tp2).appendedSteps === 5 && auditOf(tp2).batchStart === 9
        && (L(tp2).reopenButtons || []).length === 1 && L(tp2).reopenButtons[0].reopen === '9'
        && tu !== undefined && bodyEq(tu, STAGE9) && tu.state.proof_stage[PROOF] === 9 && tu.state.proof_done_count === 0
        && tu.state.last_proof_close === null && tu.state.proof_last_batch === null && tu.state.proof_pending_plan === null && tu.state.proof_future === null && tu.state.history_len === 0
        && L(tu) !== null && L(tu).stage === 9 && L(tu).statusData === 'open' && L(tu).goalCount === 1 && L(tu).tacticRows === 9
        && noteOf(tu).includes('已撤销闭合，回到第 9 步') && fastRuleOf(tu) === 'proof-reopen'
        && auditOf(tu).source === 'reopen' && auditOf(tu).reopened === true && auditOf(tu).stage === 9 && auditOf(tu).intent === 'reopen' && auditOf(tu).reason === 'undo-close-command'
        && topAudit(tu).currentStage === 14 && topAudit(tu).cardStage === undefined && topAudit(tu).stateToken === undefined
        && linesOf(tu, /proof-card-state id=.* action=proof-reopen cardState=command cardStage=- currentStage=14 /).length === 1
        && translatorOf(tu).length === 0 && tu.mockCounts.model === 0
        && ra.stepOrder.join(',') === 'resume,plan,reopen,plan2,undo-step'
        && shotsOk(ra, ['e-1-plan-closed.png', 'e-2-reopened.png', 'e-3-reclosed.png', 'e-4-undone.png']),
      { plan2: tp2 && { close: closedOf(tp2) && { stage: closedOf(tp2).stage, batchStart: closedOf(tp2).batchStart }, translator: translatorOf(tp2).map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', replySteps: q.replySteps, callIndex: q.callIndex })), audit: auditOf(tp2) }, undo: tu && { body: tu.state.proof_body, done: tu.state.proof_done, note: noteOf(tu), audit: auditOf(tu), top: { cardStage: topAudit(tu).cardStage, stateToken: topAudit(tu).stateToken, currentStage: topAudit(tu).currentStage }, logs: linesOf(tu, /proof-card-state/).map((l) => l.slice(0, 130)), raw: rawOf(tu).slice(0, 120) }, stepOrder: ra && ra.stepOrder, shots: shotsDetail(ra) })
  }

  /* ---- f-old-card-batch ---- */
  {
    const ra = r('f-old-card-batch')
    const t9 = turnOf(ra, 'resume')
    const t10 = turnOf(ra, 'step10')
    const tb = turnOf(ra, 'old-submit')
    const lf = L(tb)
    const tr = translatorOf(tb)
    ok('f-old-card-batch: After resume → stage-9 card; `intro h` → stage 10 = STAGE9 + intro h (1 goal, open, literal; last_batch {9,10}); old stage-9 card stays in chat',
      t9 !== undefined && bodyEq(t9, STAGE9) && L(t9).stage === 9 && L(t9).statusData === 'open' && L(t9).goalCount === 1 && L(t9).tacticRows === 9
        && t10 !== undefined && bodyEq(t10, [...STAGE9, 'intro h']) && t10.state.proof_stage[PROOF] === 10 && t10.state.proof_done_count === 0
        && L(t10).stage === 10 && L(t10).statusData === 'open' && L(t10).goalCount === 1 && L(t10).tacticRows === 10
        && t10.state.proof_last_batch !== null && t10.state.proof_last_batch.start === 9 && t10.state.proof_last_batch.end === 10
        && translatorOf(t10).length === 0 && shotsOk(ra, ['f-1-old-batch-closed.png', 'f-2-old-user.png']),
      { resume: t9 && { stage: L(t9) && L(t9).stage, body: t9.state.proof_body }, step10: t10 && { body: t10.state.proof_body, stage: L(t10) && L(t10).stage, batch: t10.state.proof_last_batch, audit: auditOf(t10) } })
    ok('f-old-card-batch: After old stage-9 card submit re-bases to 9 with `rewoundFrom=10`, then runs the multi-step plan as ONE batch → closed 14; ALL 5 steps appended (not 1) in a single translator call (multi, direct plan on current goal 2 so planAuto=false, original sentence C); proof closes; old stage-10 branch NOT kept (proof_future null; note says `已回退（未保留）`) — consistent with state',
      tb !== undefined && isClosedFull(tb) && closedOf(tb).batchStart === 9
        && tb.state.proof_future === null && tb.state.proof_pending_plan === null && tb.state.proof_last_batch === null
        && tr.length === 1 && tr[0].multiCapable === true && tr[0].planAuto === false && tr[0].instruction === SENTENCE_C && JSON.stringify(tr[0].replySteps) === JSON.stringify(GOAL2_PLAN)
        && tb.mockCounts.model === 0
        && lf !== null && lf.stage === 14 && lf.statusData === 'closed' && lf.goalCount === 0 && lf.tacticRows === 14 && sameSteps(lf, FULL14)
        && (lf.reopenButtons || []).length === 1 && lf.reopenButtons[0].reopen === '9'
        && noteOf(tb).startsWith('已回到第 9 步（旧卡）继续；原第 10–10 步（共 1 步）已回退（未保留）。')
        && noteOf(tb).includes('证明闭合！本次一次追加 5 步（第 10–14 步）') && noteOf(tb).includes('整批回到第 9 步'),
      { state: tb && { close: closedOf(tb) && { stage: closedOf(tb).stage, batchStart: closedOf(tb).batchStart, bodyLen: closedOf(tb).body.length }, done: tb.state.proof_done, future: tb.state.proof_future, plan: tb.state.proof_pending_plan, batch: tb.state.proof_last_batch, history: tb.state.history }, translator: tr.map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', planAuto: q.planAuto, instruction: q.instruction, replySteps: q.replySteps })), note: noteOf(tb), card: lf && { stage: lf.stage, status: lf.statusData, rows: lf.tacticRows } })
    ok('f-old-card-batch: After old-card audit = cardState old / cardStage 9 / currentStage 10 (action-time) / rewoundFrom 10 / top-level cardStage 9 + stateToken s=9#… + currentStage 10; proof = {outcome:closed, source:translator, closePolicy:translated, appendedSteps:5, batchStart:9, steps:PLAN5, translator:{steps:PLAN5, closes:true}, no planExecution, no goals, rewoundFrom:10}; log `proof-card-state … cardState=old cardStage=9 currentStage=10 … rewoundFrom=10`; `proof-batch … appended=5 start=9 end=14 autoPlan=0`; no plan-execute log',
      tb !== undefined && hayOf(tb).includes('@s=9#') && rawOf(tb).includes('提交这一步') && rawOf(tb).includes(SENTENCE_C)
        && auditOf(tb).cardState === 'old' && auditOf(tb).cardStage === 9 && auditOf(tb).currentStage === 10 && auditOf(tb).rewoundFrom === 10
        && topAudit(tb).cardStage === 9 && topAudit(tb).currentStage === 10 && /^s=9#[0-9a-f]{8}$/.test(String(topAudit(tb).stateToken || ''))
        && auditOf(tb).outcome === 'closed' && auditOf(tb).source === 'translator' && auditOf(tb).closePolicy === 'translated' && auditOf(tb).literal === undefined
        && auditOf(tb).stage === 14 && auditOf(tb).appendedSteps === 5 && auditOf(tb).batchStart === 9
        && JSON.stringify(auditOf(tb).steps) === JSON.stringify(GOAL2_PLAN)
        && auditOf(tb).translator !== undefined && JSON.stringify(auditOf(tb).translator.steps) === JSON.stringify(GOAL2_PLAN) && auditOf(tb).translator.plan !== undefined && auditOf(tb).translator.plan.closes === true
        && auditOf(tb).planExecution === undefined && auditOf(tb).goals === undefined
        && linesOf(tb, /proof-card-state id=.* action=proof-step cardState=old cardStage=9 currentStage=10 .*rewoundFrom=10/).length === 1
        && linesOf(tb, /proof-batch id=.* appended=5 start=9 end=14 autoPlan=0/).length === 1
        && linesOf(tb, /proof-plan-execute id=/).length === 0
        && linesOf(tb, /proof-try id=.* lit=0/).length === 5 && linesOf(tb, /proof-try id=.* lit=1/).length === 0,
      { raw: rawOf(tb).slice(0, 160), audit: auditOf(tb), top: { cardStage: topAudit(tb).cardStage, stateToken: topAudit(tb).stateToken, currentStage: topAudit(tb).currentStage, cardState: topAudit(tb).cardState }, logs: { state: linesOf(tb, /proof-card-state/).map((l) => l.slice(0, 140)), batch: linesOf(tb, /proof-batch/), tries: linesOf(tb, /proof-try/).map((l) => l.slice(0, 90)) } })
  }

  /* ---- g-undo-rewind ---- */
  {
    const ra = r('g-undo-rewind')
    const t1 = turnOf(ra, 'step1')
    const trw = turnOf(ra, 'rewind-stage')
    const t2 = turnOf(ra, 'step2')
    const tu = turnOf(ra, 'undo')
    ok('g-undo-rewind: After regression is intact: intro h → 10 (last_batch {9,10}); explicit `回到第 9 步` → 9 (exact; note `已回到第 9 步（截断后重新判卷）`; rewoundFrom 10; last_batch cleared; no batch-undo log); intro h → 10 (batch {9,10}); `撤销一步` → 9 (batch start; `proof-batch-undo id=… from=10 to=9`; rewoundFrom 10); 0 model/translator',
      t1 !== undefined && bodyEq(t1, [...STAGE9, 'intro h']) && t1.state.proof_last_batch !== null && t1.state.proof_last_batch.start === 9 && t1.state.proof_last_batch.end === 10 && L(t1).stage === 10 && L(t1).statusData === 'open'
        && trw !== undefined && bodyEq(trw, STAGE9) && trw.state.proof_last_batch === null && trw.state.proof_future === null && trw.state.proof_done_count === 0
        && L(trw).stage === 9 && L(trw).statusData === 'open' && L(trw).goalCount === 1 && noteOf(trw).includes('已回到第 9 步（截断后重新判卷）')
        && fastRuleOf(trw) === 'proof-rewind' && auditOf(trw).source === 'rewind' && auditOf(trw).intent === 'rewind' && auditOf(trw).rewoundFrom === 10
        && linesOf(trw, /proof-batch-undo id=/).length === 0
        && t2 !== undefined && bodyEq(t2, [...STAGE9, 'intro h']) && t2.state.proof_last_batch !== null && t2.state.proof_last_batch.start === 9 && t2.state.proof_last_batch.end === 10 && L(t2).stage === 10
        && tu !== undefined && bodyEq(tu, STAGE9) && L(tu).stage === 9 && L(tu).statusData === 'open' && noteOf(tu).includes('已回到第 9 步（截断后重新判卷）')
        && tu.state.proof_last_batch === null && tu.state.proof_future === null && tu.state.proof_done_count === 0 && tu.state.proof_pending_plan === null
        && fastRuleOf(tu) === 'proof-rewind' && auditOf(tu).source === 'rewind' && auditOf(tu).intent === 'rewind' && auditOf(tu).rewoundFrom === 10
        && linesOf(tu, /proof-batch-undo id=.* from=10 to=9/).length === 1
        && ra.mockCounts.translator === 0 && ra.mockCounts.model === 0
        && shotsOk(ra, ['g-1-rewind.png', 'g-2-undo.png']),
      { step1: t1 && { body: t1.state.proof_body, batch: t1.state.proof_last_batch }, rewind: trw && { body: trw.state.proof_body, audit: auditOf(trw), batch: trw.state.proof_last_batch, logs: linesOf(trw, /proof-batch-undo/) }, step2: t2 && { batch: t2.state.proof_last_batch }, undo: tu && { body: tu.state.proof_body, audit: auditOf(tu), batch: tu.state.proof_last_batch, logs: linesOf(tu, /proof-batch-undo/) }, shots: shotsDetail(ra) })
  }

  /* ---- h-hint-pending-plan ---- */
  {
    const ra = r('h-hint-pending-plan')
    const tq = turnOf(ra, 'queue')
    const th = turnOf(ra, 'hint')
    const tn = turnOf(ra, 'next')
    const te = turnOf(ra, 'exec-wait')
    const tc = turnOf(ra, 'cancel')
    const tq2 = turnOf(ra, 'requeue')
    const planQ = planOf(tq)
    ok('h-hint-pending-plan: After 【提示】 while a plan is queued answers the CURRENT goal 1/2 — read-only hint card with folded verified suggestion `intro h` (stage 3 has no course hints: note `这题没有课程提示…`, suggestion offered:true) — keeps body STAGE3 & the pending plan intact, and re-attaches the pending block + note suffix `你的目标 2/2 待执行计划仍保留（先完成当前目标；提示/下一步不会清掉它，也可【取消计划】）。`; 0 translator',
      th !== undefined && bodyEq(th, STAGE3) && planEq(planOf(th), { proofId: PROOF, stage: 3, targetIndex: 2, total: 2, instruction: SENTENCE_A })
        && JSON.stringify(planOf(th)) === JSON.stringify(planQ)
        && L(th) !== null && L(th).stage === 3 && L(th).statusData === 'note' && L(th).goalCount === 2 && L(th).hintSuggestionFolded === true
        && (noteOf(th).includes('这题没有课程提示') || noteOf(th).includes('课程提示（不含答案）'))
        && noteOf(th).includes('你的目标 2/2 待执行计划仍保留') && noteOf(th).includes('提示/下一步不会清掉它')
        && pendingBlocksOf(th).length === 1 && pendingWait(pendingBlocksOf(th)[0], '2/2', SENTENCE_A)
        && (L(th).planExecuteButtons || []).length === 1 && (L(th).planCancelButtons || []).length === 1
        && translatorOf(th).length === 0 && auditOf(th).source === 'hint' && auditOf(th).intent === 'hint'
        && auditOf(th).suggestion !== undefined && auditOf(th).suggestion.offered === true && auditOf(th).suggestion.step === 'intro h' && auditOf(th).suggestion.closes === false
        && linesOf(th, /proof-plan-queue id=/).length === 0 && linesOf(th, /proof-plan-execute id=/).length === 0,
      { body: th && th.state.proof_body, plan: planOf(th), note: noteOf(th), hints: L(th) && { count: L(th).hintCount, list: L(th).hints }, pendingBlocks: pendingBlocksOf(th), audit: auditOf(th), translator: th && th.mockCounts.translator })
    ok('h-hint-pending-plan: After `下一步` answers the current goal 1/2 (suggestion `intro h`), keeps the plan intact + pending block + same note suffix; 0 translator; audit consult/next/suggestion',
      tn !== undefined && bodyEq(tn, STAGE3) && JSON.stringify(planOf(tn)) === JSON.stringify(planQ)
        && L(tn) !== null && L(tn).stage === 3 && L(tn).statusData === 'note' && L(tn).goalCount === 2
        && noteOf(tn).includes('还差 2 个目标') && noteOf(tn).includes('可选下一步：intro h')
        && noteOf(tn).includes('你的目标 2/2 待执行计划仍保留') && noteOf(tn).includes('提示/下一步不会清掉它')
        && pendingBlocksOf(tn).length === 1 && pendingWait(pendingBlocksOf(tn)[0], '2/2', SENTENCE_A)
        && (L(tn).planExecuteButtons || []).length === 1
        && translatorOf(tn).length === 0 && fastRuleOf(tn) === 'proof-consult' && auditOf(tn).source === 'consult' && auditOf(tn).consultKind === 'next'
        && auditOf(tn).suggestion !== undefined && auditOf(tn).suggestion.offered === true && auditOf(tn).suggestion.step === 'intro h'
        && linesOf(tn, /proof-plan-queue id=/).length === 0 && linesOf(tn, /proof-plan-execute id=/).length === 0,
      { body: tn && tn.state.proof_body, plan: planOf(tn), note: noteOf(tn), audit: auditOf(tn), pendingBlocks: pendingBlocksOf(tn) })
    ok('h-hint-pending-plan: After 【执行计划】 before the target is ready explains `待执行计划属于目标 2/2…当前目标 1/2 还没完成，暂时不能执行`, keeps plan + body STAGE3, pending block stays waiting; audit source plan-execute / intent plan-execute / executed false / reason not-ready / pendingPlan {target:2,total:2,instruction:A}; no proof-plan-execute execution log; tag @s=3#…',
      te !== undefined && bodyEq(te, STAGE3) && JSON.stringify(planOf(te)) === JSON.stringify(planQ)
        && L(te) !== null && L(te).stage === 3 && L(te).statusData === 'note' && L(te).goalCount === 2
        && noteOf(te).includes('待执行计划属于目标 2/2') && noteOf(te).includes('当前目标 1/2 还没完成，暂时不能执行') && noteOf(te).includes('先完成当前目标后会自动执行')
        && pendingBlocksOf(te).length === 1 && pendingWait(pendingBlocksOf(te)[0], '2/2', SENTENCE_A)
        && (L(te).planExecuteButtons || []).length === 1 && (L(te).planCancelButtons || []).length === 1
        && translatorOf(te).length === 0 && hayOf(te).includes('执行计划 @s=3#')
        && auditOf(te).source === 'plan-execute' && auditOf(te).intent === 'plan-execute' && auditOf(te).executed === false && auditOf(te).reason === 'not-ready'
        && auditOf(te).pendingPlan !== undefined && auditOf(te).pendingPlan.target === 2 && auditOf(te).pendingPlan.total === 2 && auditOf(te).pendingPlan.instruction === SENTENCE_A
        && linesOf(te, /proof-plan-execute id=/).length === 0
        && linesOf(te, /proof-card-state id=.* action=proof-plan-execute cardState=current cardStage=3 currentStage=3 /).length === 1,
      { body: te && te.state.proof_body, plan: planOf(te), note: noteOf(te), audit: auditOf(te), pendingBlocks: pendingBlocksOf(te), logs: linesOf(te, /proof-card-state|proof-plan-execute/).map((l) => l.slice(0, 130)) })
    ok('h-hint-pending-plan: After 【取消计划】 drops the plan (state proof_pending_plan null), body stays STAGE3, pending block/buttons disappear; note `已取消待执行计划（原话：「…」）…仍停在第 3 步`; audit source plan-cancel / intent plan-cancel / cancelled true; log `proof-plan-cancel id=… stage=3 target=2/2`',
      tc !== undefined && bodyEq(tc, STAGE3) && tc.state.proof_pending_plan === null
        && L(tc) !== null && L(tc).stage === 3 && L(tc).statusData === 'note' && L(tc).goalCount === 2
        && noteOf(tc).includes('已取消待执行计划') && noteOf(tc).includes('原话') && noteOf(tc).includes(SENTENCE_A) && noteOf(tc).includes('仍停在第 3 步')
        && pendingBlocksOf(tc).length === 0 && (L(tc).planExecuteButtons || []).length === 0 && (L(tc).planCancelButtons || []).length === 0
        && translatorOf(tc).length === 0 && hayOf(tc).includes('取消计划 @s=3#')
        && auditOf(tc).source === 'plan-cancel' && auditOf(tc).intent === 'plan-cancel' && auditOf(tc).cancelled === true
        && auditOf(tc).pendingPlan !== undefined && auditOf(tc).pendingPlan.target === 2 && auditOf(tc).pendingPlan.total === 2 && auditOf(tc).pendingPlan.instruction === SENTENCE_A
        && linesOf(tc, /proof-plan-cancel id=.* stage=3 target=2\/2/).length === 1,
      { body: tc && tc.state.proof_body, plan: tc && tc.state.proof_pending_plan, note: noteOf(tc), audit: auditOf(tc), pendingBlocks: pendingBlocksOf(tc), logs: linesOf(tc, /proof-plan-cancel/).map((l) => l.slice(0, 130)) })
    ok('h-hint-pending-plan: After re-submitting sentence A queues the plan again (target 2/2, replaced=false), pending block waiting returns; audit goal-plan / pendingPlan.replaced false; log `proof-plan-queue … stage=3 current=1/2 target=2/2 trigger=Or.inr source=guard pending=1 replaced=0 suggestion=1`; 0 translator / 0 model; shots h-1..h-6 exist',
      tq2 !== undefined && bodyEq(tq2, STAGE3) && planEq(planOf(tq2), { proofId: PROOF, stage: 3, targetIndex: 2, total: 2, instruction: SENTENCE_A, targetGoal: GOALS3_TEXT[1] })
        && pendingBlocksOf(tq2).length === 1 && pendingWait(pendingBlocksOf(tq2)[0], '2/2', SENTENCE_A)
        && (L(tq2).planExecuteButtons || []).length === 1 && (L(tq2).planCancelButtons || []).length === 1
        && translatorOf(tq2).length === 0
        && auditOf(tq2).source === 'goal-plan' && auditOf(tq2).intent === 'cross-goal-plan' && auditOf(tq2).pendingPlan !== undefined && auditOf(tq2).pendingPlan.replaced === false
        && linesOf(tq2, /proof-plan-queue id=.* stage=3 current=1\/2 target=2\/2 trigger=Or\.inr source=guard pending=1 replaced=0 suggestion=1/).length === 1
        && ra.stepOrder.join(',') === 'resume,queue,hint,next,exec-wait,cancel,requeue'
        && ra.mockCounts.translator === 0 && ra.mockCounts.model === 0
        && shotsOk(ra, ['h-1-plan-queued.png', 'h-2-hint.png', 'h-3-next.png', 'h-4-execute-notready.png', 'h-5-cancelled.png', 'h-6-requeued.png']),
      { body: tq2 && tq2.state.proof_body, plan: planOf(tq2), pendingBlocks: pendingBlocksOf(tq2), audit: auditOf(tq2), logs: linesOf(tq2, /proof-plan-queue/).map((l) => l.slice(0, 140)), stepOrder: ra && ra.stepOrder, mock: ra && ra.mockCounts, shots: shotsDetail(ra) })
  }

  /* ---- i-plan-execute-ready ---- */
  {
    const ra = r('i-plan-execute-ready')
    const tq = turnOf(ra, 'queue')
    const c1 = turnOf(ra, 'close1')
    const c5 = turnOf(ra, 'close5')
    const c6 = turnOf(ra, 'close6')
    const lf6 = L(c6)
    const tr6 = translatorOf(c6)
    const tx = turnOf(ra, 'execute')
    const lfx = L(tx)
    const trx = translatorOf(tx)
    ok('i-plan-execute-ready: After queue + closing steps 1–5 keep the plan (target 2/2 queued at stage 3 before the closing steps); body advances STAGE3→8 by literal steps; block stays waiting 2/2; 0 translator through step 5',
      tq !== undefined && bodyEq(tq, STAGE3) && planEq(planOf(tq), { proofId: PROOF, stage: 3, targetIndex: 2, total: 2, instruction: SENTENCE_A })
        && c1 !== undefined && bodyEq(c1, [...STAGE3, GOAL1_CLOSING[0]]) && c1.state.proof_last_batch !== null && c1.state.proof_last_batch.start === 3 && c1.state.proof_last_batch.end === 4
        && planEq(planOf(c1), { proofId: PROOF, stage: 3, targetIndex: 2, total: 2, instruction: SENTENCE_A })
        && pendingBlocksOf(c1).length === 1 && pendingWait(pendingBlocksOf(c1)[0], '2/2', SENTENCE_A) && noteOf(c1).includes('待执行计划仍保留')
        && c5 !== undefined && bodyEq(c5, [...STAGE3, ...GOAL1_CLOSING.slice(0, 5)]) && c5.state.proof_stage[PROOF] === 8
        && planEq(planOf(c5), { proofId: PROOF, stage: 3, targetIndex: 2, total: 2, instruction: SENTENCE_A })
        && pendingBlocksOf(c5).length === 1 && pendingWait(pendingBlocksOf(c5)[0], '2/2', SENTENCE_A) && noteOf(c5).includes('待执行计划仍保留')
        && translatorOf(c1).length === 0 && translatorOf(c5).length === 0 && c5.mockCounts.translator === 0
        && linesOf(c5, /proof-plan-execute id=/).length === 0 && linesOf(c5, /proof-plan-queue id=/).length === 0,
      { queue: tq && { body: tq.state.proof_body, plan: planOf(tq) }, close1: c1 && { body: c1.state.proof_body, batch: c1.state.proof_last_batch, plan: planOf(c1), note: noteOf(c1) }, close5: c5 && { body: c5.state.proof_body, batch: c5.state.proof_last_batch, plan: planOf(c5), pendingBlocks: pendingBlocksOf(c5), note: noteOf(c5) } })
    ok('i-plan-execute-ready: After submission #6: goal 1 closes (stage 9 = STAGE9, goal 2 current) but the auto-run translator call fails (empty steps) → body committed at stage 9 (1 goal), plan KEPT and READY, pending block shows `目标已轮到` + 【执行计划】/【取消计划】; note `目标 2/2 已轮到，但自动执行你记下的计划没有成功：翻译器没给出可执行步骤；计划仍保留（可发「执行计划」重试，或「取消计划」后重新写）。`',
      c6 !== undefined && bodyEq(c6, STAGE9) && c6.state.proof_stage[PROOF] === 9 && c6.state.proof_done_count === 0 && c6.state.last_proof_close === null
        && planEq(planOf(c6), { proofId: PROOF, stage: 3, targetIndex: 2, total: 2, instruction: SENTENCE_A })
        && c6.state.proof_last_batch !== null && c6.state.proof_last_batch.start === 8 && c6.state.proof_last_batch.end === 9
        && tr6.length === 1 && tr6[0].multiCapable === true && tr6[0].planAuto === true && tr6[0].instruction === SENTENCE_A && JSON.stringify(tr6[0].replySteps) === JSON.stringify([])
        && lf6 !== null && lf6.stage === 9 && lf6.statusData === 'open' && lf6.goalCount === 1 && lf6.tacticRows === 9 && sameSteps(lf6, STAGE9)
        && noteOf(c6).includes('目标 2/2 已轮到') && noteOf(c6).includes('自动执行你记下的计划没有成功') && noteOf(c6).includes('翻译器没给出可执行步骤') && noteOf(c6).includes('计划仍保留') && noteOf(c6).includes('发「执行计划」重试')
        && pendingBlocksOf(c6).length === 1 && pendingReady(pendingBlocksOf(c6)[0], '2/2', SENTENCE_A)
        && (lf6.planExecuteButtons || []).length === 1 && (lf6.planCancelButtons || []).length === 1
        && linesOf(c6, /proof-plan-execute id=.* target=2\/2 source=auto outcome=empty-translation/).length === 1
        && linesOf(c6, /proof-try id=.* lit=0/).length === 0 && linesOf(c6, /proof-batch id=/).length === 0,
      { state: c6 && { body: c6.state.proof_body, plan: planOf(c6), batch: c6.state.proof_last_batch, done: c6.state.proof_done }, translator: tr6.map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', planAuto: q.planAuto, instruction: q.instruction, replySteps: q.replySteps })), note: noteOf(c6), pendingBlocks: pendingBlocksOf(c6), audit: auditOf(c6), logs: linesOf(c6, /proof-plan-execute|proof-batch|proof-try/).map((l) => l.slice(0, 130)) })
    ok('i-plan-execute-ready: After auto-fail audit: outcome accepted / source literal / appendedSteps 1 / batchStart 8 / steps [exact And.right h2] / literal true / no translator / planExecution {target:2,total:2,instruction:A,outcome:empty-translation,attempts:1,note:翻译器暂时给不出步骤} (no acceptedSteps); 0 model',
      c6 !== undefined && auditOf(c6).outcome === 'accepted' && auditOf(c6).source === 'literal' && auditOf(c6).literal === true && auditOf(c6).stage === 9
        && auditOf(c6).appendedSteps === 1 && auditOf(c6).batchStart === 8 && JSON.stringify(auditOf(c6).steps) === JSON.stringify([GOAL1_CLOSING[5]])
        && auditOf(c6).translator === undefined && auditOf(c6).planExecution !== undefined
        && auditOf(c6).planExecution.target === 2 && auditOf(c6).planExecution.total === 2 && auditOf(c6).planExecution.instruction === SENTENCE_A
        && auditOf(c6).planExecution.outcome === 'empty-translation' && auditOf(c6).planExecution.attempts === 1
        && auditOf(c6).planExecution.note === MOCK_EMPTY_TRANSLATION.note && auditOf(c6).planExecution.acceptedSteps === undefined
        && c6.mockCounts.model === 0 && c6.state.proof_last_reject === null
        && topAudit(c6).cardStage === 8 && topAudit(c6).currentStage === 8,
      { audit: auditOf(c6), top: { cardStage: topAudit(c6).cardStage, currentStage: topAudit(c6).currentStage, stateToken: topAudit(c6).stateToken } })
    ok('i-plan-execute-ready: After clicking 【执行计划】 on the ready stage-9 card runs the plan: 5 steps appended in one batch → closed 14 (batchStart 9), plan cleared; translator call #2 (multi, planAuto, instruction=A) returns 5 steps; note `已执行你记下的计划（目标 2/2，一次追加 5 步：intro h、apply Or.inr、apply And.intro、exact True.intro、exact h）；证明闭合！可按【撤销闭合】整批回到第 9 步，或【继续做题】。`; reopen=9',
      tx !== undefined && isClosedFull(tx) && closedOf(tx).batchStart === 9
        && tx.state.proof_pending_plan === null && tx.state.proof_last_batch === null && tx.state.proof_future === null
        && tx.state.history_len === 1 && tx.state.history[0].qid === PROOF && tx.state.history[0].decision === 'mark-proof'
        && trx.length === 1 && trx[0].multiCapable === true && trx[0].planAuto === true && trx[0].instruction === SENTENCE_A && trx[0].callIndex === 2 && JSON.stringify(trx[0].replySteps) === JSON.stringify(GOAL2_PLAN)
        && lfx !== null && lfx.stage === 14 && lfx.statusData === 'closed' && lfx.goalCount === 0 && lfx.tacticRows === 14 && sameSteps(lfx, FULL14)
        && noteOf(tx).startsWith('已执行你记下的计划（目标 2/2，一次追加 5 步：') && noteOf(tx).includes('证明闭合！') && noteOf(tx).includes('整批回到第 9 步')
        && noteOf(tx).includes('一次追加 5 步：intro h、apply Or.inr、apply And.intro、exact True.intro、exact h')
        && pendingBlocksOf(tx).length === 0 && (lfx.reopenButtons || []).length === 1 && lfx.reopenButtons[0].reopen === '9'
        && hayOf(tx).includes('执行计划 @s=9#') && fastRuleOf(tx) === 'proof-plan-execute',
      { state: tx && { close: closedOf(tx) && { stage: closedOf(tx).stage, batchStart: closedOf(tx).batchStart, bodyLen: closedOf(tx).body.length }, done: tx.state.proof_done, plan: tx.state.proof_pending_plan, batch: tx.state.proof_last_batch, history: tx.state.history }, translator: trx.map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', planAuto: q.planAuto, instruction: q.instruction, replySteps: q.replySteps, callIndex: q.callIndex })), note: noteOf(tx), raw: rawOf(tx).slice(0, 140) })
    ok('i-plan-execute-ready: After manual-execute audit = outcome closed / rule proof-plan-execute / source plan-execute / intent plan-execute / executed true / closePolicy plan / appendedSteps 5 / batchStart 9 / steps GOAL2_PLAN / plan {target:2,total:2,instruction:A} / planExecution {outcome:accepted,attempts:1,acceptedSteps:5,steps:PLAN5,plan.closes:true} / candidates {0,0,0} / translatorNote; top audit cardStage 9/currentStage 9; logs `proof-plan-execute … target=2/2 source=manual outcome=accepted accepted=5 steps=5`, 5 lit=0 proof-try idx lines (no separate proof-batch line on the manual-execute path; batch start is in meta/close), `proof-card-state … action=proof-plan-execute cardState=current cardStage=9 currentStage=9`; scenario translator total 2; shots i-1..i-5',
      tx !== undefined && auditOf(tx).outcome === 'closed' && auditOf(tx).source === 'plan-execute' && auditOf(tx).intent === 'plan-execute' && auditOf(tx).executed === true && auditOf(tx).closePolicy === 'plan'
        && auditOf(tx).appendedSteps === 5 && auditOf(tx).batchStart === 9 && JSON.stringify(auditOf(tx).steps) === JSON.stringify(GOAL2_PLAN)
        && auditOf(tx).plan !== undefined && auditOf(tx).plan.target === 2 && auditOf(tx).plan.total === 2 && auditOf(tx).plan.instruction === SENTENCE_A
        && auditOf(tx).planExecution !== undefined && auditOf(tx).planExecution.outcome === 'accepted' && auditOf(tx).planExecution.attempts === 1 && auditOf(tx).planExecution.acceptedSteps === 5 && JSON.stringify(auditOf(tx).planExecution.steps) === JSON.stringify(GOAL2_PLAN)
        && auditOf(tx).planExecution.plan !== undefined && auditOf(tx).planExecution.plan.closes === true
        && auditOf(tx).candidates !== undefined && auditOf(tx).candidates.generated === 0 && auditOf(tx).candidates.verified === 0 && auditOf(tx).candidates.closes === 0
        && typeof auditOf(tx).translatorNote === 'string' && auditOf(tx).translatorNote.includes('按你的多步计划全部追加')
        && auditOf(tx).goals === undefined && auditOf(tx).translator === undefined
        && topAudit(tx).cardStage === 9 && topAudit(tx).currentStage === 9 && /^s=9#[0-9a-f]{8}$/.test(String(topAudit(tx).stateToken || ''))
        && linesOf(tx, /proof-plan-execute id=.* target=2\/2 source=manual outcome=accepted accepted=5 steps=5/).length === 1
        && linesOf(tx, /proof-try id=.* lit=0/).length === 5 && linesOf(tx, /proof-try id=.* idx=5\/5/).length === 1
        && linesOf(tx, /proof-card-state id=.* action=proof-plan-execute cardState=current cardStage=9 currentStage=9 /).length === 1
        && ra.mockRequests.filter((q) => q.kind === 'translator').length === 2
        && ra.stepOrder.join(',') === 'resume,queue,close1,close2,close3,close4,close5,close6,execute'
        && shotsOk(ra, ['i-1-plan-queued.png', 'i-2-auto-fail-ready.png', 'i-3-auto-fail-user.png', 'i-4-manual-executed.png', 'i-5-manual-user.png']),
      { audit: auditOf(tx), top: { cardStage: topAudit(tx).cardStage, stateToken: topAudit(tx).stateToken, currentStage: topAudit(tx).currentStage }, logs: { planExec: linesOf(tx, /proof-plan-execute/), batch: linesOf(tx, /proof-batch/), state: linesOf(tx, /proof-card-state/).map((l) => l.slice(0, 140)), tries: linesOf(tx, /proof-try/).length }, translatorTotal: ra && ra.mockRequests.filter((q) => q.kind === 'translator').map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', planAuto: q.planAuto, callIndex: q.callIndex, instruction: q.instruction })), shots: shotsDetail(ra) })
  }

  /* ---- k-partial-fail ---- */
  {
    const ra = r('k-partial-fail')
    const tp = turnOf(ra, 'plan')
    const lf = L(tp)
    const tr = translatorOf(tp)
    const tu = turnOf(ra, 'undo-batch')
    ok('k-partial-fail: After 5-step batch with a wrong step 5 (`exact h2`): repair re-asks with diagnostics, mock repeats the same batch → duplicate; verified prefix 4 is committed: body = STAGE9 + 4 valid steps (stage 13, 1 goal `¬ A x`), NOT closed, no plan; batch {9,13}; reject recorded at stage 13 step `exact h2`',
      tp !== undefined && bodyEq(tp, [...STAGE9, ...GOAL2_PLAN.slice(0, 4)]) && tp.state.proof_stage[PROOF] === 13 && tp.state.proof_done_count === 0
        && tp.state.last_proof_close === null && tp.state.proof_pending_plan === null
        && tp.state.proof_last_batch !== null && tp.state.proof_last_batch.start === 9 && tp.state.proof_last_batch.end === 13
        && tp.state.proof_last_reject !== null && tp.state.proof_last_reject.proofId === PROOF && tp.state.proof_last_reject.stage === 13
        && tp.state.proof_last_reject.step === 'exact h2' && tp.state.proof_last_reject.instruction === SENTENCE_C
        && Array.isArray(tp.state.proof_last_reject.diagnostics) && tp.state.proof_last_reject.diagnostics[0] && tp.state.proof_last_reject.diagnostics[0].code === 'elab-unknown-identifier'
        && tp.state.proof_last_reject.diagnostics[0].step === 14 && tp.state.proof_last_reject.diagnostics[0].message.includes('h2')
        && tr.length === 2 && tr[0].multiCapable === true && tr[0].planAuto === false && tr[0].instruction === SENTENCE_C
        && JSON.stringify(tr[0].replySteps) === JSON.stringify([...GOAL2_PLAN.slice(0, 4), 'exact h2'])
        && JSON.stringify(tr[1].replySteps) === JSON.stringify([...GOAL2_PLAN.slice(0, 4), 'exact h2'])
        && tp.mockCounts.model === 0,
      { state: tp && { body: tp.state.proof_body, stage: tp.state.proof_stage[PROOF], done: tp.state.proof_done, batch: tp.state.proof_last_batch, reject: tp.state.proof_last_reject, plan: tp.state.proof_pending_plan }, translator: tr.map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', replySteps: q.replySteps, instruction: q.instruction, callIndex: q.callIndex })) })
    ok('k-partial-fail: After card = open stage 13, 1 goal, 13 tactic rows (rows 10–13 = valid prefix), diagnostics[0] = {code:elab-unknown-identifier, step:14} rendered; note `已先按你的步骤追加前 4 步（第 10–13 步）：…。第 5 步 \\`exact h2\\` 内核不认（诊断见下）；证明体现在到第 13 步。改一下再提交剩余步骤。`; draft = sentence C; pending block/buttons absent',
      tp !== undefined && lf !== null && lf.stage === 13 && lf.statusData === 'open' && lf.goalCount === 1 && lf.tacticRows === 13
        && sameSteps(lf, [...STAGE9, ...GOAL2_PLAN.slice(0, 4)])
        && lf.diagCount >= 1 && lf.diags[0].code === 'elab-unknown-identifier' && lf.diags[0].step === '14' && lf.diags[0].msg.includes('h2') && lf.diags[0].msg.includes('unknown identifier')
        && noteOf(tp).includes('已先按你的步骤追加前 4 步（第 10–13 步）：intro h、apply Or.inr、apply And.intro、exact True.intro') && noteOf(tp).includes('第 5 步 exact h2 内核不认（诊断见下）')
        && noteOf(tp).includes('证明体现在到第 13 步') && noteOf(tp).includes('改一下再提交剩余步骤')
        && lf.inputValue === SENTENCE_C && pendingBlocksOf(tp).length === 0 && (lf.planExecuteButtons || []).length === 0 && (lf.planCancelButtons || []).length === 0,
      { card: lf && { stage: lf.stage, status: lf.statusData, goals: lf.goalCount, rows: lf.tacticRows, rows9to12: lf.tacticRowTexts.slice(9), diags: lf.diags, inputValue: lf.inputValue }, note: noteOf(tp) })
    ok('k-partial-fail: After audit = outcome partial / source translator / intent imperative-complete / appendedSteps 4 / batchStart 9 / steps prefix4 / failedStepIndex 5 / failedStep exact h2 / totalSteps 5 / translator {steps:PARTIAL5, note:`按步骤追加（第 5 步写错了）`} / candidates; no goals key; logs `proof-partial … appended=4 failedIndex=5 total=5`, `proof-repair … attempt=1 codes=elab-unknown-identifier`, `proof-try-rejected … attempt=2 … diag=same-step`, `proof-batch … appended=4 start=9 end=13 autoPlan=0`; 10 lit=0 proof-try lines (5 + 5)',
      tp !== undefined && auditOf(tp).outcome === 'partial' && auditOf(tp).source === 'translator' && auditOf(tp).intent === 'imperative-complete'
        && auditOf(tp).stage === 13 && auditOf(tp).appendedSteps === 4 && auditOf(tp).batchStart === 9
        && JSON.stringify(auditOf(tp).steps) === JSON.stringify(GOAL2_PLAN.slice(0, 4))
        && auditOf(tp).failedStepIndex === 5 && auditOf(tp).failedStep === 'exact h2' && auditOf(tp).totalSteps === 5
        && auditOf(tp).translator !== undefined && JSON.stringify(auditOf(tp).translator.steps) === JSON.stringify([...GOAL2_PLAN.slice(0, 4), 'exact h2'])
        && auditOf(tp).translator.note === '按步骤追加（第 5 步写错了）'
        && auditOf(tp).candidates !== undefined && auditOf(tp).goals === undefined && auditOf(tp).planExecution === undefined
        && topAudit(tp).cardStage === 9 && topAudit(tp).currentStage === 9 && /^s=9#[0-9a-f]{8}$/.test(String(topAudit(tp).stateToken || ''))
        && linesOf(tp, /proof-partial id=.* appended=4 failedIndex=5 total=5/).length === 1
        && linesOf(tp, /proof-repair id=.* attempt=1 codes=elab-unknown-identifier/).length === 1
        && linesOf(tp, /proof-try-rejected id=.* attempt=2 .*diag=same-step/).length === 1
        && linesOf(tp, /proof-batch id=.* appended=4 start=9 end=13 autoPlan=0/).length === 1
        && linesOf(tp, /proof-try id=.* lit=0/).length === 10
        && hayOf(tp).includes('@s=9#') && rawOf(tp).includes(SENTENCE_C),
      { audit: auditOf(tp), top: { cardStage: topAudit(tp).cardStage, stateToken: topAudit(tp).stateToken, currentStage: topAudit(tp).currentStage }, logs: { partial: linesOf(tp, /proof-partial/), repair: linesOf(tp, /proof-repair/), rejected: linesOf(tp, /proof-try-rejected/).map((l) => l.slice(0, 130)), batch: linesOf(tp, /proof-batch/), tryCount: linesOf(tp, /proof-try id=/).length }, raw: rawOf(tp).slice(0, 140) })
    ok('k-partial-fail: After `撤销一步` on the open partial batch undoes the WHOLE batch 13 → 9 (batch start, not 12): body STAGE9, goal 2 current (1 goal), 9 rows, reject cleared, batch null; note `已回到第 9 步（截断后重新判卷）`; audit rewind/rewoundFrom 13; log `proof-batch-undo id=… from=13 to=9`; 0 translator at undo',
      tu !== undefined && bodyEq(tu, STAGE9) && tu.state.proof_stage[PROOF] === 9 && tu.state.proof_done_count === 0 && tu.state.proof_last_reject === null
        && tu.state.proof_last_batch === null && tu.state.proof_pending_plan === null && tu.state.proof_future === null && tu.state.last_proof_close === null
        && L(tu) !== null && L(tu).stage === 9 && L(tu).statusData === 'open' && L(tu).goalCount === 1 && L(tu).tacticRows === 9 && sameSteps(L(tu), STAGE9)
        && noteOf(tu).includes('已回到第 9 步（截断后重新判卷）') && fastRuleOf(tu) === 'proof-rewind'
        && auditOf(tu).source === 'rewind' && auditOf(tu).intent === 'rewind' && auditOf(tu).rewoundFrom === 13
        && topAudit(tu).currentStage === 13
        && linesOf(tu, /proof-batch-undo id=.* from=13 to=9/).length === 1 && translatorOf(tu).length === 0
        && ra.stepOrder.join(',') === 'resume,plan,undo-batch' && ra.mockCounts.translator === 2
        && shotsOk(ra, ['k-1-partial.png', 'k-2-partial-user.png', 'k-3-undo-batch.png']),
      { body: tu && tu.state.proof_body, note: noteOf(tu), audit: auditOf(tu), top: { currentStage: topAudit(tu).currentStage, cardStage: topAudit(tu).cardStage, stateToken: topAudit(tu).stateToken }, batch: tu && tu.state.proof_last_batch, reject: tu && tu.state.proof_last_reject, logs: linesOf(tu, /proof-batch-undo|proof-rewind/).map((l) => l.slice(0, 130)), raw: rawOf(tu).slice(0, 100), shots: shotsDetail(ra) })
  }

  /* ---- cross-scenario invariants (After) ---- */
  {
    const keys = ['a-cross-goal-queue', 'b-meta-plan', 'c-goal2-direct', 'd-orinr-wrong-target', 'e-batch-undo', 'f-old-card-batch', 'g-undo-rewind', 'h-hint-pending-plan', 'i-plan-execute-ready', 'k-partial-fail']
    const rs = keys.map((key) => r(key)).filter((x) => x !== null)
    const allTurns = rs.flatMap((sc) => Object.entries(sc.turns).map(([name, t]) => ({ key: sc.key, name, t })))
    const cardActionTurns = allTurns.filter(({ t }) => ['card-submit', 'card-click'].includes(t.kind))
    ok('cross-after: every card-generated proof action carries the card state token `@s=<stage>#<hash>` on line 1; every proof-step/plan-execute/plan-cancel/reopen/rewind/consult/hint card turn is a fast turn (no model fallback; model requests 0 in every scenario)',
      cardActionTurns.length >= 20 && cardActionTurns.every(({ t }) => hayOf(t).includes('@s=') || hayOf(t).includes(' @s='))
        && rs.every((sc) => sc.mockCounts.model === 0)
        && rs.every((sc) => sc.fastEventsAll.every((e) => ['proof-step', 'proof-reopen', 'proof-rewind', 'proof-consult', 'proof-hint', 'proof-plan-execute', 'proof-plan-cancel', 'proof-resume'].includes(String(e.rule || '')))),
      { cardActionCount: cardActionTurns.length, noToken: cardActionTurns.filter(({ t }) => !hayOf(t).includes('@s=')).map(({ key, name }) => `${key}/${name}`), modelCounts: rs.map((sc) => ({ key: sc.key, mock: sc.mockCounts })), rules: rs.flatMap((sc) => sc.fastEventsAll.map((e) => `${sc.key}:${e.rule}`)) })
    const auditRows = rs.flatMap((sc) => sc.fastEventsAll.map((e) => ({ key: sc.key, rule: e.rule, top: { cardStage: e.cardStage, stateToken: e.stateToken, currentStage: e.currentStage }, proof: e.proof || {} })))
    const queueRows = auditRows.filter((x) => x.proof.source === 'goal-plan')
    const planRows = auditRows.filter((x) => x.proof.source === 'plan-execute')
    const execRows = planRows.filter((x) => x.proof.executed === true)
    const waitRows = planRows.filter((x) => x.proof.executed === false && x.proof.reason === 'not-ready')
    const cancelRows = auditRows.filter((x) => x.proof.source === 'plan-cancel')
    const guardRows = auditRows.filter((x) => x.proof.source === 'goal-guard')
    ok('cross-after: decisions fast rows carry the #366 audit: queue rows have goalGuard + pendingPlan; plan-execute executed rows have plan + planExecution.outcome accepted + translatorNote; plan-execute not-ready rows have pendingPlan {2,2} + executed false + reason not-ready; cancel rows have cancelled; guard rows have goalGuard; every token-bearing row has top-level cardStage/stateToken/currentStage matching proof.cardStage/stateToken/currentStage',
      queueRows.length >= 4 && queueRows.every((x) => x.proof.goalGuard !== undefined && x.proof.pendingPlan !== undefined && x.proof.pendingPlan.target === 2 && x.proof.pendingPlan.total === 2 && x.top.cardStage !== undefined && x.top.stateToken !== undefined && x.top.currentStage !== undefined && x.proof.cardStage === x.top.cardStage && x.proof.stateToken === x.top.stateToken && x.proof.currentStage === x.top.currentStage)
        && execRows.length >= 1 && execRows.every((x) => x.proof.plan !== undefined && x.proof.plan.target === 2 && x.proof.planExecution !== undefined && x.proof.planExecution.outcome === 'accepted' && typeof x.proof.translatorNote === 'string')
        && waitRows.length >= 1 && waitRows.every((x) => x.proof.pendingPlan !== undefined && x.proof.pendingPlan.target === 2 && x.proof.pendingPlan.total === 2)
        && cancelRows.length === 1 && cancelRows[0].proof.cancelled === true
        && guardRows.length === 1 && guardRows[0].proof.goalGuard !== undefined && guardRows[0].proof.goalGuard.kind === 'literal-other-goal'
        && auditRows.filter((x) => x.proof.cardState !== undefined && x.proof.cardState !== 'legacy' && x.proof.cardState !== 'command').every((x) => x.top.cardStage !== undefined && x.top.stateToken !== undefined && x.top.currentStage !== undefined && x.proof.cardStage === x.top.cardStage && x.proof.stateToken === x.top.stateToken && x.proof.currentStage === x.top.currentStage),
      { queueRows: queueRows.map((x) => ({ key: x.key, rule: x.rule, goalGuard: x.proof.goalGuard, pendingPlan: x.proof.pendingPlan })), execRows: execRows.map((x) => ({ key: x.key, rule: x.rule, source: x.proof.source, executed: x.proof.executed, outcome: x.proof.planExecution && x.proof.planExecution.outcome, steps: x.proof.steps })), waitRows: waitRows.map((x) => ({ key: x.key, rule: x.rule, executed: x.proof.executed, reason: x.proof.reason, pendingPlan: x.proof.pendingPlan })), cancelRows: cancelRows.map((x) => ({ key: x.key, cancelled: x.proof.cancelled })), guardRows: guardRows.map((x) => ({ key: x.key, goalGuard: x.proof.goalGuard })), totalRows: auditRows.length })
    const planQueueLogs = allTurns.flatMap(({ key, name, t }) => linesOf(t, /proof-plan-queue id=/).map((line) => ({ where: `${key}/${name}`, line })))
    const batchLogs = allTurns.flatMap(({ key, name, t }) => linesOf(t, /proof-batch id=/).map((line) => ({ where: `${key}/${name}`, line })))
    const batchUndoLogs = allTurns.flatMap(({ key, name, t }) => linesOf(t, /proof-batch-undo id=/).map((line) => ({ where: `${key}/${name}`, line })))
    ok('cross-after: server logs cover the full #366 lifecycle — plan queue (a/b/h/i), batch (c/e/f/i/k), batch-undo (g/k), auto plan execution (a/i), manual plan execution (i), partial (k), goal guard (d); every queue line carries stage/current/target/trigger/source/pending/replaced; every batch line carries appended/start/end/autoPlan',
      planQueueLogs.length >= 5 && planQueueLogs.every((x) => /stage=\d+ current=1\/\d+ target=\d+\/\d+ trigger=\S+ source=(guard|translator) pending=1 replaced=[01] suggestion=[01]/.test(x.line))
        && batchLogs.length >= 6 && batchLogs.every((x) => /appended=\d+ start=\d+ end=\d+ autoPlan=[01]/.test(x.line))
        && batchUndoLogs.length >= 2 && batchUndoLogs.every((x) => /from=\d+ to=\d+/.test(x.line))
        && allTurns.some(({ t }) => linesOf(t, /proof-plan-execute id=.* source=auto outcome=accepted steps=5/).length === 1)
        && allTurns.some(({ t }) => linesOf(t, /proof-plan-execute id=.* source=auto outcome=empty-translation/).length === 1)
        && allTurns.some(({ t }) => linesOf(t, /proof-plan-execute id=.* source=manual outcome=accepted accepted=5 steps=5/).length === 1)
        && allTurns.some(({ t }) => linesOf(t, /proof-partial id=/).length === 1)
        && allTurns.some(({ t }) => linesOf(t, /proof-goal-guard id=.* kind=other-goal/).length === 1)
        && allTurns.some(({ t }) => linesOf(t, /proof-plan-cancel id=/).length === 1),
      { planQueueLogs: planQueueLogs.map((x) => `${x.where} :: ${x.line.slice(0, 140)}`), batchLogs: batchLogs.map((x) => `${x.where} :: ${x.line.slice(0, 110)}`), batchUndoLogs: batchUndoLogs.map((x) => `${x.where} :: ${x.line.slice(0, 90)}`), counts: { planQueue: planQueueLogs.length, batch: batchLogs.length, batchUndo: batchUndoLogs.length } })
  }
}


/* #366 implementation identity: committed chain OR the final uncommitted
 * worktree (pinned by sha256 in verify JSON). Never the untouched baseline. */
function afterImplVerdict(metaCtx) {
  const dirty = Array.isArray(metaCtx.afterImplDirty) ? metaCtx.afterImplDirty : []
  const hashes = metaCtx.afterImplHashes !== null && typeof metaCtx.afterImplHashes === 'object' ? metaCtx.afterImplHashes : {}
  const keyFiles = [
    'dsh/plugins/sokonanoda-dsh/client.js',
    'dsh/plugins/sokonanoda-dsh/index.js',
    'dsh/plugins/sokonanoda-dsh/lib/proof-flow.mjs',
    'dsh/plugins/sokonanoda-dsh/lib/proof-goal-guard.mjs',
    'dsh/plugins/sokonanoda-dsh/lib/proof-instruction.mjs',
    'dsh/plugins/sokonanoda-dsh/lib/proof-intent.mjs',
    'dsh/plugins/sokonanoda-dsh/lib/quiz-proxy.mjs',
    'courses/set-theory/knowledge/engine.py',
  ]
  const committed = metaCtx.afterRevision !== metaCtx.beforeRevision && (metaCtx.afterCommits || []).some((line) => /#366/.test(line)) && dirty.length === 0
  const uncommitted = dirty.length >= 8 && keyFiles.every((file) => dirty.includes(file) && /^[0-9a-f]{64}$/.test(String(hashes[file] || '')))
  return {
    ok: committed || uncommitted,
    mode: committed ? 'committed-on-baseline' : (uncommitted ? 'uncommitted-final-worktree-sha256-pinned' : 'unexpected'),
    committed,
    uncommitted,
    keyFiles,
    dirty,
    hashes,
  }
}

/* ---------------------------------------------------------- compare checks */
function runCompareChecks(RB, RA, metaCtx) {
  const ok = (label, condition, detail) => check(`compare-${label}`, condition, detail)
  const b = (key) => (RB && RB[key] && typeof RB[key].error !== 'string' ? RB[key] : null)
  const a = (key) => (RA && RA[key] && typeof RA[key].error !== 'string' ? RA[key] : null)
  const t = (r, name) => turnOf(r, name)

  /* meta */
  const afterVerdict = afterImplVerdict(metaCtx)
  ok('meta: Before = clean baseline 1a60e483; After = #366 implementation (either committed on top of baseline with #366 in the commit chain + clean impl paths, OR the final uncommitted worktree pinned by sha256 in this file); docs/evidence may be dirty and are recorded; never the untouched baseline code',
    metaCtx.beforeRevision.startsWith('1a60e483') && /^[0-9a-f]{40}$/.test(metaCtx.afterRevision) && metaCtx.beforeWorktreeDirty.length === 0 && afterVerdict.ok,
    { beforeRevision: metaCtx.beforeRevision, afterRevision: metaCtx.afterRevision, beforeWorktreeDirty: metaCtx.beforeWorktreeDirty, afterImplDirty: metaCtx.afterImplDirty, afterDocDirty: metaCtx.afterDocDirty, afterWorktreeDirty: metaCtx.afterWorktreeDirty, afterCommits: metaCtx.afterCommits, afterImplMode: afterVerdict.mode, afterImplHashes: afterVerdict.hashes })
  ok('meta: same kernel binary/version both sides (fresh baseline-source release build; sokonanoda 0.100.0; no Rust kernel change)',
    metaCtx.beforeKernelSha !== '' && metaCtx.beforeKernelSha === metaCtx.afterKernelSha && metaCtx.beforeKernelVersion === metaCtx.afterKernelVersion && metaCtx.beforeKernelVersion === 'sokonanoda 0.100.0',
    { beforeKernel: metaCtx.beforeKernel, afterKernel: metaCtx.afterKernel, beforeKernelSha: metaCtx.beforeKernelSha, afterKernelSha: metaCtx.afterKernelSha, beforeKernelVersion: metaCtx.beforeKernelVersion, afterKernelVersion: metaCtx.afterKernelVersion })
  ok('meta: real dsh 0.3.0-rc.2, node ' + metaCtx.node + ', ' + metaCtx.platform + ', 1440x1000 zh-CN light',
    metaCtx.dshVersion === '0.3.0-rc.2' && metaCtx.node === process.version && metaCtx.platform === `${process.platform}-${process.arch}`,
    { dshVersion: metaCtx.dshVersion, node: metaCtx.node, platform: metaCtx.platform })

  /* identical seeds both sides */
  {
    const keys = SCENARIO_KEYS.filter((key) => (b(key) !== null || a(key) !== null))
    const diffs = keys.filter((key) => {
      const rb = b(key); const ra = a(key)
      return rb === null || ra === null || JSON.stringify(rb.seedRaw) !== JSON.stringify(ra.seedRaw)
    })
    ok('seeds: identical seeded engine state both sides for every scenario (all 10 keys; incl. derived_proofs + #366 seed fields), and each seed carries derived_proofs[P] so proof-next/resume resolves the from-choice proof',
      keys.length === SCENARIO_KEYS.length && diffs.length === 0 && keys.every((key) => b(key) !== null && a(key) !== null && b(key).seedRaw.derived_proofs !== undefined && b(key).seedRaw.derived_proofs[PROOF] !== undefined),
      { scenarios: keys, diffs })
  }

  /* a */
  ok('a-cross-goal-queue: Before appends only `intro h` on goal 1 (stage 4, plan lost) vs After keeps body at stage 3 + queues the goal-2 plan; After auto-runs the plan on the 6th (closing) submission → closed 14, Before ends at stage 4 with no close/plan/batch; translator: Before 1×one-step `intro h`, After 1×multi 5-step planAuto on the auto-run only',
    b('a-cross-goal-queue') !== null && a('a-cross-goal-queue') !== null && (() => {
      const rb = b('a-cross-goal-queue'); const ra = a('a-cross-goal-queue')
      const tb = t(rb, 'queue'); const ta = t(ra, 'queue'); const c6 = t(ra, 'close6')
      return bodyEq(tb, [...STAGE3, 'intro h']) && bodyEq(ta, STAGE3)
        && tb.state.proof_pending_plan === null && ta.state.proof_pending_plan !== null
        && tb.state.proof_done_count === 0 && ta.state.proof_done_count === 0 && isClosedFull(c6) && ra.finalState.proof_done_count === 1
        && rb.mockRequests.filter((q) => q.kind === 'translator').length === 1
        && ra.mockRequests.filter((q) => q.kind === 'translator').length === 1
        && rb.mockRequests.filter((q) => q.kind === 'translator')[0].multiCapable === false && JSON.stringify(rb.mockRequests.filter((q) => q.kind === 'translator')[0].replySteps) === JSON.stringify(['intro h'])
        && ra.mockRequests.filter((q) => q.kind === 'translator')[0].multiCapable === true && ra.mockRequests.filter((q) => q.kind === 'translator')[0].planAuto === true && JSON.stringify(ra.mockRequests.filter((q) => q.kind === 'translator')[0].replySteps) === JSON.stringify(GOAL2_PLAN)
        && !t(rb, 'close6') && t(ra, 'close1') !== undefined && t(ra, 'close5') !== undefined
        && rb.finalState.proof_body_len === 4 && rb.finalState.proof_done_count === 0 && rb.finalState.last_proof_close === null
        && ra.finalState.proof_done_count === 1 && ra.finalState.last_proof_close.stage === 14 && ra.finalState.last_proof_close.batchStart === 8
    })(), {
      before: (() => { const rb = b('a-cross-goal-queue'); return rb && { queueBody: t(rb, 'queue') && t(rb, 'queue').state.proof_body, finalBody: rb.finalState.proof_body, closed: rb.finalState.proof_done_count, translator: rb.mockRequests.filter((q) => q.kind === 'translator').map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', steps: q.replySteps })) } })(),
      after: (() => { const ra = a('a-cross-goal-queue'); return ra && { queueBody: t(ra, 'queue') && t(ra, 'queue').state.proof_body, queuePlan: t(ra, 'queue') && t(ra, 'queue').state.proof_pending_plan, finalClose: ra.finalState.last_proof_close && { stage: ra.finalState.last_proof_close.stage, batchStart: ra.finalState.last_proof_close.batchStart, len: ra.finalState.last_proof_close.body.length }, translator: ra.mockRequests.filter((q) => q.kind === 'translator').map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', planAuto: q.planAuto, steps: q.replySteps })) } })(),
    })

  /* b */
  ok('b-meta-plan: both stay at stage 3 with 0 translator; Before = question/consult (`还差 2 个目标`, no `能改`, no plan) vs After = plan queued (instruction without `能改`) + meta answer (`关于「这个能改吗」：能改。…`) + pending block/buttons; 0 model both',
    b('b-meta-plan') !== null && a('b-meta-plan') !== null && (() => {
      const rb = b('b-meta-plan'); const ra = a('b-meta-plan')
      const tb = t(rb, 'meta'); const ta = t(ra, 'meta')
      return bodyEq(tb, STAGE3) && bodyEq(ta, STAGE3) && rb.mockCounts.translator === 0 && ra.mockCounts.translator === 0 && rb.mockCounts.model === 0 && ra.mockCounts.model === 0
        && tb.state.proof_pending_plan === null && ta.state.proof_pending_plan !== null && ta.state.proof_pending_plan.instruction === '接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h'
        && noteOf(tb).includes('还差 2 个目标') && !noteOf(tb).includes('能改') && pendingBlocksOf(tb).length === 0
        && noteOf(ta).includes('能改。') && noteOf(ta).includes('关于「这个能改吗」') && pendingBlocksOf(ta).length === 1
        && auditOf(tb).source === 'consult' && auditOf(tb).consultKind === 'check' && auditOf(ta).source === 'goal-plan' && Array.isArray(auditOf(ta).metaQuestions) && auditOf(ta).metaQuestions[0] === '这个能改吗'
    })(), {
      before: (() => { const rb = b('b-meta-plan'); const tb = rb && t(rb, 'meta'); return rb && { body: tb.state.proof_body, note: noteOf(tb), pending: tb.state.proof_pending_plan, translator: rb.mockCounts.translator } })(),
      after: (() => { const ra = a('b-meta-plan'); const ta = ra && t(ra, 'meta'); return ra && { body: ta.state.proof_body, plan: ta.state.proof_pending_plan, note: noteOf(ta), translator: ra.mockCounts.translator } })(),
    })

  /* c */
  ok('c-goal2-direct: Before = 1 step `intro h` → stage 10 open (not closed, 1 translator one-step); After = 5 steps in one submission → closed 14 (3/9/12/14 counts: stage 9 → 14; last 5 = PLAN5; batchStart 9; reopen 9); 1 translator each, Before single vs After multi (planAuto false)',
    b('c-goal2-direct') !== null && a('c-goal2-direct') !== null && (() => {
      const rb = b('c-goal2-direct'); const ra = a('c-goal2-direct')
      const tb = t(rb, 'plan'); const ta = t(ra, 'plan')
      const qb = rb.mockRequests.filter((q) => q.kind === 'translator'); const qa = ra.mockRequests.filter((q) => q.kind === 'translator')
      return bodyEq(tb, [...STAGE9, 'intro h']) && tb.state.proof_done_count === 0 && tb.state.last_proof_close === null
        && tb.state.proof_last_batch === null && L(tb).stage === 10 && L(tb).statusData === 'open' && L(tb).tacticRows === 10
        && isClosedFull(ta) && ta.state.last_proof_close.batchStart === 9 && L(ta).stage === 14 && L(ta).statusData === 'closed' && L(ta).tacticRows === 14 && sameSteps(L(ta), FULL14)
        && qb.length === 1 && qb[0].multiCapable === false && JSON.stringify(qb[0].replySteps) === JSON.stringify(['intro h'])
        && qa.length === 1 && qa[0].multiCapable === true && qa[0].planAuto === false && JSON.stringify(qa[0].replySteps) === JSON.stringify(GOAL2_PLAN)
        && rb.finalState.proof_body_len === 10 && rb.finalState.proof_done_count === 0
        && ra.finalState.proof_done_count === 1 && ra.finalState.last_proof_close.stage === 14
    })(), {
      before: (() => { const rb = b('c-goal2-direct'); return rb && { body: rb.finalState.proof_body, stage: rb.finalState.proof_stage[PROOF], closed: rb.finalState.proof_done_count, translator: rb.mockRequests.filter((q) => q.kind === 'translator').map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', steps: q.replySteps })) } })(),
      after: (() => { const ra = a('c-goal2-direct'); return ra && { close: ra.finalState.last_proof_close && { stage: ra.finalState.last_proof_close.stage, batchStart: ra.finalState.last_proof_close.batchStart, len: ra.finalState.last_proof_close.body.length }, last5: ra.finalState.last_proof_close && ra.finalState.last_proof_close.body.slice(-5), closed: ra.finalState.proof_done_count, translator: ra.mockRequests.filter((q) => q.kind === 'translator').map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', steps: q.replySteps })) } })(),
    })

  /* d */
  ok('d-orinr-wrong-target: both leave body STAGE3 unwritten & 0 translator; Before = kernel `elab-tactic-failed` (apply 的目标不匹配) + `明确 tactic` note + rendered diag; After = goal-guard note (goal 1/2 not a disjunction; goal 2/2 after intro; no kernel diag) + `goal-mismatch` reject; both keep draft `apply Or.inr`',
    b('d-orinr-wrong-target') !== null && a('d-orinr-wrong-target') !== null && (() => {
      const rb = b('d-orinr-wrong-target'); const ra = a('d-orinr-wrong-target')
      const tb = t(rb, 'wrong'); const ta = t(ra, 'wrong')
      return bodyEq(tb, STAGE3) && bodyEq(ta, STAGE3) && rb.mockCounts.translator === 0 && ra.mockCounts.translator === 0
        && L(tb).statusData === 'rejected' && L(tb).diagCount >= 1 && L(tb).diags[0].code === 'elab-tactic-failed' && L(tb).diags[0].msg.includes('目标不匹配')
        && noteOf(tb).includes('明确 tactic') && !noteOf(tb).includes('还不是析取式')
        && L(ta).statusData === 'note' && L(ta).diagCount === 0 && !noteOf(ta).includes('明确 tactic') && noteOf(ta).includes('还不是析取式') && noteOf(ta).includes('目标 2/2')
        && tb.state.proof_last_reject.diagnostics[0].code === 'elab-tactic-failed' && ta.state.proof_last_reject.diagnostics[0].code === 'goal-mismatch'
        && L(tb).inputValue === LITERAL_ORINR && L(ta).inputValue === LITERAL_ORINR
        && auditOf(tb).source === 'literal' && auditOf(tb).goalGuard === undefined && auditOf(ta).source === 'goal-guard' && auditOf(ta).goalGuard.kind === 'literal-other-goal'
    })(), {
      before: (() => { const rb = b('d-orinr-wrong-target'); const tb = rb && t(rb, 'wrong'); return rb && { status: tb.lastFence.statusData, diag: tb.lastFence.diags, note: noteOf(tb), reject: tb.state.proof_last_reject && { step: tb.state.proof_last_reject.step, code: tb.state.proof_last_reject.diagnostics[0].code }, body: tb.state.proof_body } })(),
      after: (() => { const ra = a('d-orinr-wrong-target'); const ta = ra && t(ra, 'wrong'); return ra && { status: ta.lastFence.statusData, diagCount: ta.lastFence.diagCount, note: noteOf(ta), reject: ta.state.proof_last_reject && { step: ta.state.proof_last_reject.step, code: ta.state.proof_last_reject.diagnostics[0].code }, audit: auditOf(ta), body: ta.state.proof_body } })(),
    })

  /* e */
  ok('e-batch-undo: Before = 1-step plan turn (stage 10, no closed card/【撤销闭合】) then `撤销一步` 10→9; After = closed 14 (batchStart 9) → 【撤销闭合】 → 9 (not 13) → closed 14 again → `撤销一步` → 9 (not 13); both end at stage 9/body STAGE9/done 0; Before rewind is plain one-step, After undo is reopen-to-batch-start',
    b('e-batch-undo') !== null && a('e-batch-undo') !== null && (() => {
      const rb = b('e-batch-undo'); const ra = a('e-batch-undo')
      const bp = t(rb, 'plan'); const bu = t(rb, 'undo-step'); const ap = t(ra, 'plan'); const ar = t(ra, 'reopen'); const ap2 = t(ra, 'plan2'); const au = t(ra, 'undo-step')
      return bodyEq(bp, [...STAGE9, 'intro h']) && bp.state.proof_done_count === 0 && bp.state.last_proof_close === null && reopenOf(bp.dom).length === 0
        && bodyEq(bu, STAGE9) && bu.state.proof_done_count === 0 && fastRuleOf(bu) === 'proof-rewind' && !t(rb, 'reopen') && !t(rb, 'plan2')
        && isClosedFull(ap) && ap.state.last_proof_close.batchStart === 9
        && bodyEq(ar, STAGE9) && ar.state.proof_done_count === 0 && ar.state.history_len === 0 && fastRuleOf(ar) === 'proof-reopen'
        && isClosedFull(ap2) && ap2.state.last_proof_close.batchStart === 9
        && bodyEq(au, STAGE9) && au.state.proof_done_count === 0 && au.state.history_len === 0 && fastRuleOf(au) === 'proof-reopen'
        && rb.finalState.proof_body_len === 9 && rb.finalState.proof_body_len === 9 && ra.finalState.proof_body_len === 9
        && JSON.stringify(rb.finalState.proof_body) === JSON.stringify(STAGE9) && JSON.stringify(ra.finalState.proof_body) === JSON.stringify(STAGE9)
        && rb.finalState.proof_done_count === 0 && ra.finalState.proof_done_count === 0 && rb.finalState.last_proof_close === null && ra.finalState.last_proof_close === null
        && rb.finalState.proof_last_batch === null && ra.finalState.proof_last_batch === null
    })(), {
      before: (() => { const rb = b('e-batch-undo'); return rb && { plan: t(rb, 'plan') && { body: t(rb, 'plan').state.proof_body, stage: L(t(rb, 'plan')).stage, status: L(t(rb, 'plan')).statusData }, undo: t(rb, 'undo-step') && { body: t(rb, 'undo-step').state.proof_body, rule: fastRuleOf(t(rb, 'undo-step')), audit: auditOf(t(rb, 'undo-step')) }, final: { body: rb.finalState.proof_body, done: rb.finalState.proof_done_count } } })(),
      after: (() => { const ra = a('e-batch-undo'); return ra && { plan: t(ra, 'plan') && { close: t(ra, 'plan').state.last_proof_close && { stage: t(ra, 'plan').state.last_proof_close.stage, batchStart: t(ra, 'plan').state.last_proof_close.batchStart }, done: t(ra, 'plan').state.proof_done_count }, reopen: t(ra, 'reopen') && { body: t(ra, 'reopen').state.proof_body, done: t(ra, 'reopen').state.proof_done_count, rule: fastRuleOf(t(ra, 'reopen')), audit: auditOf(t(ra, 'reopen')) }, plan2: t(ra, 'plan2') && { close: t(ra, 'plan2').state.last_proof_close && { stage: t(ra, 'plan2').state.last_proof_close.stage, batchStart: t(ra, 'plan2').state.last_proof_close.batchStart } }, undo: t(ra, 'undo-step') && { body: t(ra, 'undo-step').state.proof_body, done: t(ra, 'undo-step').state.proof_done_count, rule: fastRuleOf(t(ra, 'undo-step')), audit: auditOf(t(ra, 'undo-step')) }, final: { body: ra.finalState.proof_body, done: ra.finalState.proof_done_count, history: ra.finalState.history_len } } })(),
    })

  /* f */
  ok('f-old-card-batch: both start stage 9 → `intro h` → stage 10; old stage-9 card submit: Before = 1 step `intro h` again → stage 10 (plan lost, future null, not closed); After = rebase (rewoundFrom 10) + 5-step batch in one submission → closed 14 (batchStart 9, old stage-10 branch rolled back: future null + note `已回退（未保留）`, consistently); both send the old-card token `@s=9#…`; 1 translator each: Before single `intro h`, After multi 5 steps (direct plan on current goal 2 → planAuto=false)',
    b('f-old-card-batch') !== null && a('f-old-card-batch') !== null && (() => {
      const rb = b('f-old-card-batch'); const ra = a('f-old-card-batch')
      const bt = t(rb, 'old-submit'); const at = t(ra, 'old-submit')
      const qb = rb.mockRequests.filter((q) => q.kind === 'translator'); const qa = ra.mockRequests.filter((q) => q.kind === 'translator')
      return bodyEq(t(rb, 'step10'), [...STAGE9, 'intro h']) && bodyEq(t(ra, 'step10'), [...STAGE9, 'intro h'])
        && bodyEq(bt, [...STAGE9, 'intro h']) && bt.state.proof_done_count === 0 && bt.state.proof_future === null && bt.state.last_proof_close === null
        && L(bt).stage === 10 && L(bt).statusData === 'open' && L(bt).tacticRows === 10
        && noteOf(bt).startsWith('已回到第 9 步（旧卡）继续；原第 10–10 步（共 1 步）已回退（未保留）。')
        && isClosedFull(at) && at.state.proof_future === null && at.state.last_proof_close.batchStart === 9
        && noteOf(at).startsWith('已回到第 9 步（旧卡）继续；原第 10–10 步（共 1 步）已回退（未保留）。') && noteOf(at).includes('已自动执行') === false
        && noteOf(at).includes('证明闭合！本次一次追加 5 步（第 10–14 步）') && noteOf(at).includes('整批回到第 9 步')
        && L(at).stage === 14 && L(at).statusData === 'closed' && L(at).tacticRows === 14
        && hayOf(bt).includes('@s=9#') && hayOf(at).includes('@s=9#')
        && auditOf(bt).rewoundFrom === 10 && auditOf(at).rewoundFrom === 10 && auditOf(bt).cardState === 'old' && auditOf(at).cardState === 'old'
        && qb.length === 1 && qb[0].multiCapable === false && JSON.stringify(qb[0].replySteps) === JSON.stringify(['intro h'])
        && qa.length === 1 && qa[0].multiCapable === true && qa[0].planAuto === false && JSON.stringify(qa[0].replySteps) === JSON.stringify(GOAL2_PLAN)
        && rb.finalState.proof_body_len === 10 && rb.finalState.proof_done_count === 0
        && ra.finalState.proof_done_count === 1 && ra.finalState.proof_future === null && ra.finalState.last_proof_close.stage === 14
    })(), {
      before: (() => { const rb = b('f-old-card-batch'); const bt = rb && t(rb, 'old-submit'); return rb && { body: bt.state.proof_body, note: noteOf(bt), future: bt.state.proof_future, closed: bt.state.proof_done_count, audit: { rewoundFrom: auditOf(bt).rewoundFrom, cardState: auditOf(bt).cardState, source: auditOf(bt).source, appendedSteps: auditOf(bt).appendedSteps }, translator: rb.mockRequests.filter((q) => q.kind === 'translator').map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', steps: q.replySteps })) } })(),
      after: (() => { const ra = a('f-old-card-batch'); const at = ra && t(ra, 'old-submit'); return ra && { close: at.state.last_proof_close && { stage: at.state.last_proof_close.stage, batchStart: at.state.last_proof_close.batchStart, bodyLen: at.state.last_proof_close.body.length }, future: at.state.proof_future, note: noteOf(at), audit: { rewoundFrom: auditOf(at).rewoundFrom, cardState: auditOf(at).cardState, source: auditOf(at).source, appendedSteps: auditOf(at).appendedSteps, batchStart: auditOf(at).batchStart }, translator: ra.mockRequests.filter((q) => q.kind === 'translator').map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', planAuto: q.planAuto, steps: q.replySteps })) } })(),
    })

  /* g */
  ok('g-undo-rewind: both sides: intro h → 10, `回到第 9 步` → 9 (exact), intro h → 10, `撤销一步` → 9; same final body STAGE9; After additionally logs `proof-batch-undo from=10 to=9` on `撤销一步` and keeps last_batch consistent (null after rewind), Before has no batch logs',
    b('g-undo-rewind') !== null && a('g-undo-rewind') !== null && (() => {
      const rb = b('g-undo-rewind'); const ra = a('g-undo-rewind')
      const bt = t(rb, 'rewind-stage'); const at = t(ra, 'rewind-stage'); const bu = t(rb, 'undo'); const au = t(ra, 'undo')
      return bodyEq(bt, STAGE9) && bodyEq(at, STAGE9) && bodyEq(bu, STAGE9) && bodyEq(au, STAGE9)
        && bt.state.proof_last_batch === null && at.state.proof_last_batch === null && bu.state.proof_last_batch === null && au.state.proof_last_batch === null
        && fastRuleOf(bt) === 'proof-rewind' && fastRuleOf(at) === 'proof-rewind' && fastRuleOf(bu) === 'proof-rewind' && fastRuleOf(au) === 'proof-rewind'
        && linesOf(bt, /proof-batch-undo id=/).length === 0 && linesOf(bu, /proof-batch-undo id=/).length === 0
        && linesOf(at, /proof-batch-undo id=/).length === 0 && linesOf(au, /proof-batch-undo id=.* from=10 to=9/).length === 1
        && JSON.stringify(rb.finalState.proof_body) === JSON.stringify(STAGE9) && JSON.stringify(ra.finalState.proof_body) === JSON.stringify(STAGE9)
        && rb.finalState.proof_body_len === ra.finalState.proof_body_len && rb.mockCounts.translator === 0 && ra.mockCounts.translator === 0
    })(), {
      before: (() => { const rb = b('g-undo-rewind'); return rb && { rewind: t(rb, 'rewind-stage') && { body: t(rb, 'rewind-stage').state.proof_body, audit: auditOf(t(rb, 'rewind-stage')) }, undo: t(rb, 'undo') && { body: t(rb, 'undo').state.proof_body, audit: auditOf(t(rb, 'undo')) }, batchUndoLogs: Object.values(rb.turns).flatMap((x) => linesOf(x, /proof-batch-undo/)).length } })(),
      after: (() => { const ra = a('g-undo-rewind'); return ra && { rewind: t(ra, 'rewind-stage') && { body: t(ra, 'rewind-stage').state.proof_body, audit: auditOf(t(ra, 'rewind-stage')) }, undo: t(ra, 'undo') && { body: t(ra, 'undo').state.proof_body, audit: auditOf(t(ra, 'undo')), logs: linesOf(t(ra, 'undo'), /proof-batch-undo/).map((l) => l.slice(0, 100))}, batchUndoLogs: Object.values(ra.turns).flatMap((x) => linesOf(x, /proof-batch-undo/)).length } })(),
    })

  /* h */
  ok('h-hint-pending-plan: Before runs queue→hint→next at stage 4 (plan lost, no pending block); After runs the full 7-step lifecycle at stage 3 (plan queued → hint → next → execute-not-ready → cancel → re-queue) with the plan preserved through hint/next/execute-not-ready and dropped only on cancel; Before gets no suggestion at the polluted stage-4 goal 1 (offered:false), After gets goal-1 suggestion `intro h` at stage 3 (offered:true); 0 translator on hint/next in both; After uses plan buttons, Before has none',
    b('h-hint-pending-plan') !== null && a('h-hint-pending-plan') !== null && (() => {
      const rb = b('h-hint-pending-plan'); const ra = a('h-hint-pending-plan')
      const bh = t(rb, 'hint'); const ah = t(ra, 'hint'); const bn = t(rb, 'next'); const an = t(ra, 'next')
      return bodyEq(bh, [...STAGE3, 'intro h']) && bodyEq(ah, STAGE3) && bodyEq(bn, [...STAGE3, 'intro h']) && bodyEq(an, STAGE3)
        && L(bh).stage === 4 && L(ah).stage === 3 && L(bn).stage === 4 && L(an).stage === 3
        && pendingBlocksOf(bh).length === 0 && pendingBlocksOf(ah).length === 1 && pendingBlocksOf(bn).length === 0 && pendingBlocksOf(an).length === 1
        && bh.state.proof_pending_plan === null && ah.state.proof_pending_plan !== null && an.state.proof_pending_plan !== null
        && auditOf(bh).suggestion !== undefined && auditOf(bh).suggestion.offered === false && auditOf(ah).suggestion !== undefined && auditOf(ah).suggestion.step === 'intro h' && auditOf(ah).suggestion.offered === true
        && auditOf(bn).suggestion !== undefined && auditOf(bn).suggestion.offered === false && auditOf(an).suggestion !== undefined && auditOf(an).suggestion.step === 'intro h' && auditOf(an).suggestion.offered === true
        && translatorOf(bh).length === 0 && translatorOf(ah).length === 0 && translatorOf(bn).length === 0 && translatorOf(an).length === 0
        && rb.stepOrder.join(',') === 'resume,queue,hint,next' && ra.stepOrder.join(',') === 'resume,queue,hint,next,exec-wait,cancel,requeue'
        && t(ra, 'cancel').state.proof_pending_plan === null && t(ra, 'requeue').state.proof_pending_plan !== null
        && rb.finalState.proof_pending_plan === null && ra.finalState.proof_pending_plan !== null
    })(), {
      before: (() => { const rb = b('h-hint-pending-plan'); const bh = rb && t(rb, 'hint'); const bn = rb && t(rb, 'next'); return rb && { steps: rb.stepOrder, hint: bh && { stage: L(bh).stage, note: noteOf(bh), suggestion: auditOf(bh).suggestion, pendingBlocks: pendingBlocksOf(bh).length }, next: bn && { stage: L(bn).stage, note: noteOf(bn), suggestion: auditOf(bn).suggestion }, finalPlan: rb.finalState.proof_pending_plan } })(),
      after: (() => { const ra = a('h-hint-pending-plan'); return ra && { steps: ra.stepOrder, hint: t(ra, 'hint') && { stage: L(t(ra, 'hint')).stage, note: noteOf(t(ra, 'hint')).slice(0, 180), suggestion: auditOf(t(ra, 'hint')).suggestion, pendingBlocks: pendingBlocksOf(t(ra, 'hint')).length, planKept: t(ra, 'hint').state.proof_pending_plan !== null }, next: t(ra, 'next') && { stage: L(t(ra, 'next')).stage, note: noteOf(t(ra, 'next')).slice(0, 180), suggestion: auditOf(t(ra, 'next')).suggestion, planKept: t(ra, 'next').state.proof_pending_plan !== null }, execWait: t(ra, 'exec-wait') && { note: noteOf(t(ra, 'exec-wait')), audit: { source: auditOf(t(ra, 'exec-wait')).source, executed: auditOf(t(ra, 'exec-wait')).executed, reason: auditOf(t(ra, 'exec-wait')).reason }, planKept: t(ra, 'exec-wait').state.proof_pending_plan !== null }, cancel: t(ra, 'cancel') && { note: noteOf(t(ra, 'cancel')), plan: t(ra, 'cancel').state.proof_pending_plan }, requeue: t(ra, 'requeue') && { plan: t(ra, 'requeue').state.proof_pending_plan, audit: { source: auditOf(t(ra, 'requeue')).source, replaced: auditOf(t(ra, 'requeue')).pendingPlan && auditOf(t(ra, 'requeue')).pendingPlan.replaced } } } })(),
    })

  /* i */
  ok('i-plan-execute-ready: Before = resume + queue only (stage 4, plan lost, no pending block/buttons); After = queue at stage 3 → 6 literal closers → auto-run translator fails → stage 9 open with plan kept+ready (block ready 2/2) → 【执行计划】 runs 5 steps → closed 14 (batchStart 9, reopen 9); 2 translator calls: #1 empty (auto), #2 5-step plan (manual); 0 model both',
    b('i-plan-execute-ready') !== null && a('i-plan-execute-ready') !== null && (() => {
      const rb = b('i-plan-execute-ready'); const ra = a('i-plan-execute-ready')
      const bc = t(ra, 'close6'); const ax = t(ra, 'execute')
      const qb = rb.mockRequests.filter((q) => q.kind === 'translator'); const qa = ra.mockRequests.filter((q) => q.kind === 'translator')
      return rb.stepOrder.join(',') === 'resume,queue' && bodyEq(t(rb, 'queue'), [...STAGE3, 'intro h']) && rb.finalState.proof_pending_plan === null && rb.finalState.proof_body_len === 4
        && ra.stepOrder.join(',') === 'resume,queue,close1,close2,close3,close4,close5,close6,execute'
        && bodyEq(bc, STAGE9) && bc.state.proof_done_count === 0 && bc.state.proof_pending_plan !== null && bc.state.last_proof_close === null
        && pendingBlocksOf(bc).length === 1 && pendingReady(pendingBlocksOf(bc)[0], '2/2', SENTENCE_A)
        && isClosedFull(ax) && ax.state.last_proof_close.batchStart === 9 && ax.state.proof_pending_plan === null
        && qb.length === 1 && qb[0].multiCapable === false && JSON.stringify(qb[0].replySteps) === JSON.stringify(['intro h'])
        && qa.length === 2 && qa[0].multiCapable === true && qa[0].planAuto === true && JSON.stringify(qa[0].replySteps) === JSON.stringify([])
        && qa[1].multiCapable === true && qa[1].planAuto === true && JSON.stringify(qa[1].replySteps) === JSON.stringify(GOAL2_PLAN)
        && rb.finalState.proof_done_count === 0 && ra.finalState.proof_done_count === 1 && ra.finalState.last_proof_close.stage === 14
    })(), {
      before: (() => { const rb = b('i-plan-execute-ready'); return rb && { steps: rb.stepOrder, body: rb.finalState.proof_body, plan: rb.finalState.proof_pending_plan, translator: rb.mockRequests.filter((q) => q.kind === 'translator').map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', steps: q.replySteps })) } })(),
      after: (() => { const ra = a('i-plan-execute-ready'); const bc = ra && t(ra, 'close6'); const ax = ra && t(ra, 'execute'); return ra && { steps: ra.stepOrder, autoFail: bc && { body: bc.state.proof_body, plan: bc.state.proof_pending_plan && { target: bc.state.proof_pending_plan.targetIndex, total: bc.state.proof_pending_plan.total, stage: bc.state.proof_pending_plan.stage }, batch: bc.state.proof_last_batch, pendingBlocks: pendingBlocksOf(bc), note: noteOf(bc), audit: { outcome: auditOf(bc).outcome, appendedSteps: auditOf(bc).appendedSteps, batchStart: auditOf(bc).batchStart, planExecution: auditOf(bc).planExecution && { outcome: auditOf(bc).planExecution.outcome, attempts: auditOf(bc).planExecution.attempts } } }, manual: ax && { close: ax.state.last_proof_close && { stage: ax.state.last_proof_close.stage, batchStart: ax.state.last_proof_close.batchStart, bodyLen: ax.state.last_proof_close.body.length }, note: noteOf(ax).slice(0, 200), audit: { source: auditOf(ax).source, executed: auditOf(ax).executed, closePolicy: auditOf(ax).closePolicy, appendedSteps: auditOf(ax).appendedSteps, batchStart: auditOf(ax).batchStart, planExecution: auditOf(ax).planExecution && { outcome: auditOf(ax).planExecution.outcome, acceptedSteps: auditOf(ax).planExecution.acceptedSteps } } }, translator: ra.mockRequests.filter((q) => q.kind === 'translator').map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', planAuto: q.planAuto, steps: q.replySteps, callIndex: q.callIndex })) } })(),
    })

  /* k */
  ok('k-partial-fail: Before = 1 step `intro h` → stage 10 open (no partial/diagnostics); After = partial batch: 4-step verified prefix committed → stage 13 open with `exact h2` diagnostics, reject at stage 13, batch {9,13}; then `撤销一步` undoes the whole batch 13→9 (After batch-undo log; Before 10→9 plain); both end at body STAGE9; translator Before 1×single, After 2×multi (initial + duplicate repair)',
    b('k-partial-fail') !== null && a('k-partial-fail') !== null && (() => {
      const rb = b('k-partial-fail'); const ra = a('k-partial-fail')
      const bt = t(rb, 'plan'); const bu = t(rb, 'undo-batch'); const at = t(ra, 'plan'); const au = t(ra, 'undo-batch')
      const qb = rb.mockRequests.filter((q) => q.kind === 'translator'); const qa = ra.mockRequests.filter((q) => q.kind === 'translator')
      return bodyEq(bt, [...STAGE9, 'intro h']) && bt.state.proof_last_batch === null && bt.state.proof_last_reject === null && bt.state.proof_done_count === 0
        && bodyEq(bu, STAGE9) && bu.state.proof_last_batch === null && fastRuleOf(bu) === 'proof-rewind' && linesOf(bu, /proof-batch-undo id=/).length === 0
        && bodyEq(at, [...STAGE9, ...GOAL2_PLAN.slice(0, 4)]) && at.state.proof_done_count === 0 && at.state.proof_last_batch !== null && at.state.proof_last_batch.start === 9 && at.state.proof_last_batch.end === 13
        && at.state.proof_last_reject !== null && at.state.proof_last_reject.stage === 13 && at.state.proof_last_reject.step === 'exact h2'
        && bodyEq(au, STAGE9) && au.state.proof_last_batch === null && au.state.proof_last_reject === null && au.state.proof_done_count === 0 && fastRuleOf(au) === 'proof-rewind' && linesOf(au, /proof-batch-undo id=.* from=13 to=9/).length === 1
        && qb.length === 1 && qb[0].multiCapable === false && JSON.stringify(qb[0].replySteps) === JSON.stringify(['intro h'])
        && qa.length === 2 && qa[0].multiCapable === true && qa[1].multiCapable === true && JSON.stringify(qa[0].replySteps) === JSON.stringify([...GOAL2_PLAN.slice(0, 4), 'exact h2']) && JSON.stringify(qa[1].replySteps) === JSON.stringify([...GOAL2_PLAN.slice(0, 4), 'exact h2'])
        && JSON.stringify(rb.finalState.proof_body) === JSON.stringify(STAGE9) && JSON.stringify(ra.finalState.proof_body) === JSON.stringify(STAGE9)
        && rb.finalState.proof_body_len === 9 && ra.finalState.proof_body_len === 9
    })(), {
      before: (() => { const rb = b('k-partial-fail'); return rb && { plan: t(rb, 'plan') && { body: t(rb, 'plan').state.proof_body, stage: L(t(rb, 'plan')).stage, diagCount: L(t(rb, 'plan')).diagCount, note: noteOf(t(rb, 'plan')) }, undo: t(rb, 'undo-batch') && { body: t(rb, 'undo-batch').state.proof_body, audit: auditOf(t(rb, 'undo-batch')) }, translator: rb.mockRequests.filter((q) => q.kind === 'translator').map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', steps: q.replySteps })) } })(),
      after: (() => { const ra = a('k-partial-fail'); return ra && { plan: t(ra, 'plan') && { body: t(ra, 'plan').state.proof_body, stage: L(t(ra, 'plan')).stage, goals: L(t(ra, 'plan')).goalCount, rows: L(t(ra, 'plan')).tacticRows, diag: L(t(ra, 'plan')).diags, note: noteOf(t(ra, 'plan')), batch: t(ra, 'plan').state.proof_last_batch, reject: t(ra, 'plan').state.proof_last_reject && { stage: t(ra, 'plan').state.proof_last_reject.stage, step: t(ra, 'plan').state.proof_last_reject.step, code: t(ra, 'plan').state.proof_last_reject.diagnostics[0].code }, audit: { outcome: auditOf(t(ra, 'plan')).outcome, appendedSteps: auditOf(t(ra, 'plan')).appendedSteps, batchStart: auditOf(t(ra, 'plan')).batchStart, failedStepIndex: auditOf(t(ra, 'plan')).failedStepIndex, failedStep: auditOf(t(ra, 'plan')).failedStep, steps: auditOf(t(ra, 'plan')).steps } }, undo: t(ra, 'undo-batch') && { body: t(ra, 'undo-batch').state.proof_body, audit: auditOf(t(ra, 'undo-batch')), logs: linesOf(t(ra, 'undo-batch'), /proof-batch-undo/).map((l) => l.slice(0, 100)) }, translator: ra.mockRequests.filter((q) => q.kind === 'translator').map((q) => ({ mode: q.multiCapable ? 'multi' : 'single', steps: q.replySteps })) } })(),
    })
}



/* --------------------------------------------------------------- main */
const EXPECTED_KERNEL_SHA = '8365323b6d50fc9b8f1ea10d1acb60931930a0e01ab7766aaa0f6dffe8e5c894'
const isReportPath = (file) => file === REPORT_REL || file.startsWith(REPORT_REL + '/')
const isImplPath = (file) => /^dsh\/plugins\/sokonanoda-dsh\/(client\.js|index\.js|lib\/[^/]+\.mjs|test\/[^/]+\.(?:mjs|cjs))$/.test(file)
  || /^courses\/set-theory\/knowledge\/engine\.py$/.test(file)
  || /^learn\/[^/]+\.py$/.test(file)

function runSideChecks(side, R, metaCtx) {
  for (const h of HARNESS_CHECKS) check(h.label, h.ok === true, h.detail)
  const ok = (label, condition, detail) => check(`${side}-${label}`, condition, detail)
  const kernel = side === 'before' ? metaCtx.beforeKernel : metaCtx.afterKernel
  const kernelSha = side === 'before' ? metaCtx.beforeKernelSha : metaCtx.afterKernelSha
  const kernelVersion = side === 'before' ? metaCtx.beforeKernelVersion : metaCtx.afterKernelVersion
  const rev = side === 'before' ? metaCtx.beforeRevision : metaCtx.afterRevision
  const dirty = side === 'before' ? metaCtx.beforeWorktreeDirty : metaCtx.afterWorktreeDirty
  ok('meta: immutable baseline worktree clean and at baseline revision 1a60e483; kernel = fresh baseline-source release build sokonanoda 0.100.0 (sha 8365323b…); 1440x1000 zh-CN light; dsh 0.3.0-rc.2; node ' + process.version + ' ' + process.platform + '-' + process.arch,
    kernelSha === EXPECTED_KERNEL_SHA && kernelVersion === 'sokonanoda 0.100.0'
      && metaCtx.dshVersion === '0.3.0-rc.2' && metaCtx.node === process.version && metaCtx.platform === `${process.platform}-${process.arch}`
      && (side === 'before' ? (rev.startsWith(BEFORE_REV) && dirty.length === 0) : true),
    { side, revision: rev, kernel, kernelSha, kernelVersion, dshVersion: metaCtx.dshVersion, node: metaCtx.node, platform: metaCtx.platform, beforeWorktreeDirty: side === 'before' ? dirty : undefined })
  if (side === 'before') runBeforeChecks(R)
  else {
    const verdict = afterImplVerdict(metaCtx)
    ok('meta: After worktree = #366 implementation (committed on baseline OR final uncommitted worktree pinned by sha256 in this file; key impl files ' + verdict.keyFiles.length + ' present; docs/evidence may be dirty and are recorded)',
      verdict.ok,
      { beforeRevision: metaCtx.beforeRevision, afterRevision: metaCtx.afterRevision, afterCommits: metaCtx.afterCommits, afterImplMode: verdict.mode, afterImplDirty: metaCtx.afterImplDirty, afterImplHashes: verdict.hashes, afterDocDirty: metaCtx.afterDocDirty, afterWorktreeDirty: metaCtx.afterWorktreeDirty })
    runAfterChecks(R)
  }
}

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
    const sideRevision = side === 'before' ? BEFORE_REV_RESOLVED : AFTER_REV_RESOLVED
    const sideKernelSha = sha256File(side === 'before' ? BEFORE_KERNEL : AFTER_KERNEL)
    const cacheFile = path.join(path.dirname(CAP), `proofmulti-${side}-results.json`)
    const expectedKeys = SCENARIO_KEYS.filter((key) => keyMatches(key, side))
    if (RESUME) {
      const cached = readJson(cacheFile, null)
      if (cached !== null && typeof cached === 'object' && cached.side === side && cached.revision === sideRevision
        && cached.kernelSha === sideKernelSha && cached.results !== null && typeof cached.results === 'object'
        && expectedKeys.every((key) => cached.results[key] !== undefined && typeof cached.results[key].error !== 'string')) {
        console.log(`\n=== resumed ${side} from ${cacheFile} (${expectedKeys.length} scenarios, saved ${cached.savedAt}, rev ${sideRevision.slice(0, 8)}, kernel ${sideKernelSha.slice(0, 10)}) ===`)
        results[side] = cached.results
        capturedSides.push(side)
        continue
      }
      console.log(`\nWARN: PROOFMULTI_RESUME set but no matching cache at ${cacheFile} — running scenarios`)
    }
    const sideResults = {}
    const portOffset = side === 'before' ? 0 : 10
    for (let index = 0; index < SCENARIOS.length; index += 1) {
      const base = SCENARIOS[index]
      if (!keyMatches(base.key, side)) continue
      const sc = {
        key: base.key,
        description: SCENARIO_DESCRIPTIONS[base.key],
        steps: base.steps,
        mock: base.mock,
        side,
        id: `${side}-${base.key}`,
        port: PORT_BASE + portOffset + index,
        mockPort: MOCK_PORT_BASE + portOffset + index,
        kernel: side === 'before' ? BEFORE_KERNEL : AFTER_KERNEL,
        worktree: side === 'before' ? BEFORE_WT : REPO,
        revision: side === 'before' ? BEFORE_REV_RESOLVED : AFTER_REV_RESOLVED,
        kernelVersion: kernelVersion(side === 'before' ? BEFORE_KERNEL : AFTER_KERNEL),
        kernelSha: sha256File(side === 'before' ? BEFORE_KERNEL : AFTER_KERNEL),
      }
      process.stdout.write(`\n=== ${sc.id} (worktree ${sc.worktree}, port ${sc.port}, mock ${sc.mockPort}, rev ${sc.revision.slice(0, 8)}, kernel ${sc.kernelVersion} ${sc.kernelSha.slice(0, 10)}) ===\n`)
      const startedAt = Date.now()
      try {
        currentInfo = await startScenario(sc)
        currentInfo.startedAt = startedAt
        sideResults[base.key] = await captureScenario(d, sc, currentInfo)
        const r = sideResults[base.key]
        console.log(`  done ${Date.now() - startedAt}ms · proofId=${r.proofId || '-'} · mock=${JSON.stringify(r.mockCounts)} · fast=${r.fastEventsAll.map((e) => e.rule).join(',') || '-'} · stage=${r.finalState.proof_stage[PROOF]} closed=${r.finalState.proof_done_count > 0 ? 'y' : 'n'} plan=${r.finalState.proof_pending_plan ? r.finalState.proof_pending_plan.targetIndex + '/' + r.finalState.proof_pending_plan.total : '-'} batch=${r.finalState.proof_last_batch ? r.finalState.proof_last_batch.start + '-' + r.finalState.proof_last_batch.end : '-'}`)
        /* checkpoint: one scenario is ~30-90s; reuse cached results for check/compare fixes. */
        try {
          fs.writeFileSync(cacheFile, JSON.stringify({ side, revision: sideRevision, kernelSha: sideKernelSha, savedAt: new Date().toISOString(), results: sideResults }, null, 2) + '\n', 'utf8')
          console.log(`  cache ${cacheFile}`)
        } catch (error) { console.log('  cache write failed: ' + String((error && error.message) || error)) }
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

  const AFTER_HEAD_AT_END = (() => { try { return git(REPO, ['rev-parse', 'HEAD']) } catch { return '' } })()
  const FINAL_BEFORE_DIRTY = dirtyPaths(BEFORE_WT)
  const FINAL_AFTER_DIRTY = dirtyPaths(REPO)
  const FINAL_AFTER_RUNTIME_DIRTY = FINAL_AFTER_DIRTY.filter((file) => !isReportPath(file))
  const FINAL_AFTER_CODE_DIRTY = FINAL_AFTER_RUNTIME_DIRTY.filter((file) => /^(dsh\/|courses\/|learn\/)/.test(file))
  const FINAL_AFTER_IMPL_DIRTY = FINAL_AFTER_RUNTIME_DIRTY.filter(isImplPath)
  const FINAL_AFTER_DOC_DIRTY = FINAL_AFTER_RUNTIME_DIRTY.filter((file) => !isImplPath(file))
  const AFTER_IMPL_KEY_FILES = [
    'dsh/plugins/sokonanoda-dsh/client.js',
    'dsh/plugins/sokonanoda-dsh/index.js',
    'dsh/plugins/sokonanoda-dsh/lib/proof-flow.mjs',
    'dsh/plugins/sokonanoda-dsh/lib/proof-goal-guard.mjs',
    'dsh/plugins/sokonanoda-dsh/lib/proof-instruction.mjs',
    'dsh/plugins/sokonanoda-dsh/lib/proof-intent.mjs',
    'dsh/plugins/sokonanoda-dsh/lib/proof-state.mjs',
    'dsh/plugins/sokonanoda-dsh/lib/proof-advisor.mjs',
    'dsh/plugins/sokonanoda-dsh/lib/quiz-proxy.mjs',
    'dsh/plugins/sokonanoda-dsh/test/client.smoke.cjs',
    'dsh/plugins/sokonanoda-dsh/test/proof-multi-tactic.test.mjs',
    'dsh/plugins/sokonanoda-dsh/test/run.mjs',
    'courses/set-theory/knowledge/engine.py',
    'learn/server.py',
    'learn/worker.py',
    'learn/test_server.py',
  ]
  const afterImplHashes = Object.fromEntries([...new Set([...FINAL_AFTER_IMPL_DIRTY, ...AFTER_IMPL_KEY_FILES])]
    .map((file) => [file, sha256File(path.join(REPO, file))]))
  const beforeKernelSha = sha256File(BEFORE_KERNEL)
  const afterKernelSha = sha256File(AFTER_KERNEL)
  const beforeKernelVersion = kernelVersion(BEFORE_KERNEL)
  const afterKernelVersion = kernelVersion(AFTER_KERNEL)
  const dshVersion = (() => { try { return execFileSync(DSH_BIN, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim() } catch { return 'unknown' } })()
  const meta = {
    capturedAt: new Date().toISOString(),
    issue: '#366',
    issueUrl: 'https://github.com/ColorlessBoy/sokonanoda-lang/issues/366',
    harness: 'reports/2026-12-28-proof-multi-tactic/capture.mjs',
    sideEnv: SIDE_LABEL,
    dshVersion,
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    beforeRevision: BEFORE_REV_RESOLVED,
    afterRevision: AFTER_REV_RESOLVED,
    afterHeadAtEnd: AFTER_HEAD_AT_END,
    afterCommits: AFTER_COMMITS,
    beforeWorktreeDirty: FINAL_BEFORE_DIRTY,
    afterDirtyAtStart: AFTER_DIRTY_AT_START,
    afterWorktreeDirty: FINAL_AFTER_DIRTY,
    afterReportDirty: FINAL_AFTER_DIRTY.filter(isReportPath),
    afterRuntimeDirty: FINAL_AFTER_RUNTIME_DIRTY,
    afterCodeDirty: FINAL_AFTER_CODE_DIRTY,
    afterImplDirty: FINAL_AFTER_IMPL_DIRTY,
    afterImplHashes,
    afterDocDirty: FINAL_AFTER_DOC_DIRTY,
    worktrees: { before: BEFORE_WT, after: REPO },
    beforeKernel: BEFORE_KERNEL,
    afterKernel: AFTER_KERNEL,
    beforeKernelVersion,
    afterKernelVersion,
    beforeKernelSha,
    afterKernelSha,
    viewport: VIEWPORT,
    locale: LOCALE,
    theme: THEME,
    fixtures: FIXTURE,
    harnessChecks: HARNESS_CHECKS.map((h) => ({ label: h.label, ok: h.ok === true, detail: h.detail })),
    mockPolicy: {
      multiStepPrompt: 'system contains `"steps"` / `按顺序追加` → returns {steps:[{step,note}…], note, plan:{uses,closes}, evidence}',
      oneStepPrompt: 'old prompt (only `"step"`) → returns {step:"intro h", note:"本步只做了 intro h；其余请下一步继续"}',
      goal2Plan: MOCK_MULTI_PLAN,
      badBatch: MOCK_BAD_BATCH,
      emptyTranslation: MOCK_EMPTY_TRANSLATION,
      title: MOCK_TITLE_REPLY,
      slowModelReply: MOCK_MODEL_REPLY,
    },
  }
  const metaCtx = {
    beforeRevision: BEFORE_REV_RESOLVED,
    afterRevision: AFTER_REV_RESOLVED,
    afterHeadAtEnd: AFTER_HEAD_AT_END,
    afterCommits: AFTER_COMMITS,
    beforeWorktreeDirty: FINAL_BEFORE_DIRTY,
    afterWorktreeDirty: FINAL_AFTER_DIRTY,
    afterRuntimeDirty: FINAL_AFTER_RUNTIME_DIRTY,
    afterCodeDirty: FINAL_AFTER_CODE_DIRTY,
    afterImplDirty: FINAL_AFTER_IMPL_DIRTY,
    afterImplHashes,
    afterDocDirty: FINAL_AFTER_DOC_DIRTY,
    beforeKernel: BEFORE_KERNEL,
    afterKernel: AFTER_KERNEL,
    beforeKernelSha,
    afterKernelSha,
    beforeKernelVersion,
    afterKernelVersion,
    dshVersion,
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
  }

  /* If only After was captured in this process, load the saved Before results
   * (same baseline revision / kernel / script) so the compare checks still run
   * and land in both files. */
  let beforeLoaded = null
  if (!capturedSides.includes('before') && capturedSides.includes('after')) {
    const saved = readJson(path.join(DIR, 'before-verify.json'), null)
    if (saved !== null && typeof saved === 'object' && saved.side === 'before' && saved.results !== null && typeof saved.results === 'object'
      && saved.beforeRevision === BEFORE_REV_RESOLVED && saved.beforeKernelSha === beforeKernelSha) {
      beforeLoaded = saved
      results.before = saved.results
      metaCtx.beforeRevision = saved.beforeRevision
      metaCtx.beforeWorktreeDirty = Array.isArray(saved.beforeWorktreeDirty) ? saved.beforeWorktreeDirty : []
    } else {
      console.log('WARN: no saved before-verify.json matching baseline/kernel — compare checks skipped')
    }
  }
  for (const side of capturedSides) runSideChecks(side, results[side], metaCtx)
  if (capturedSides.includes('before') && capturedSides.includes('after')) {
    runCompareChecks(results.before, results.after, metaCtx)
  } else if (beforeLoaded !== null) {
    runCompareChecks(results.before, results.after, metaCtx)
  }

  /* --------------------------------------------------------- verify JSONs */
  const sideOf = (label) => (label.startsWith('harness-') ? 'harness' : label.split('-')[0])
  const allChecks = Object.fromEntries([...checks.keys()].map((label) => [label, checks.get(label).ok === true]))
  const harnessChecks = Object.fromEntries(Object.entries(allChecks).filter(([label]) => label.startsWith('harness-')))
  const harnessFailures = failures.filter((item) => item.startsWith('harness-'))
  const payloadFor = (side) => {
    const sideResults = Object.fromEntries(Object.entries(results[side] || {}))
    return {
      ...meta,
      side,
      revision: side === 'before' ? BEFORE_REV_RESOLVED : AFTER_REV_RESOLVED,
      kernel: side === 'before' ? BEFORE_KERNEL : AFTER_KERNEL,
      kernelVersion: side === 'before' ? beforeKernelVersion : afterKernelVersion,
      results: sideResults,
      checks: Object.fromEntries(Object.entries(allChecks).filter(([label]) => sideOf(label) === side || label.startsWith('compare-') || label.startsWith('harness-'))),
      failures: [...harnessFailures, ...failures.filter((item) => item.startsWith(side + '-') || item.startsWith('compare-'))],
    }
  }
  const compareChecks = Object.fromEntries(Object.entries(allChecks).filter(([label]) => label.startsWith('compare-')))
  const compareFailures = failures.filter((item) => item.startsWith('compare-'))
  for (const side of capturedSides) {
    const payload = payloadFor(side)
    if (beforeLoaded !== null) {
      payload.harnessMode = 'after-run + compare-against-saved-before'
      payload.beforeCapturedAt = beforeLoaded.capturedAt
      payload.compareComputedAt = new Date().toISOString()
    } else if (capturedSides.length === 1) {
      payload.harnessMode = side === 'before' ? 'before-run' : 'after-run'
    } else {
      payload.harnessMode = 'before+after same run (compare computed in-process)'
    }
    fs.writeFileSync(path.join(DIR, `${side}-verify.json`), JSON.stringify(payload, null, 2) + '\n', 'utf8')
  }
  if (beforeLoaded !== null) {
    const baseBeforeChecks = Object.fromEntries(Object.entries(beforeLoaded.checks || {}).filter(([label]) => !label.startsWith('compare-')))
    const baseBeforeFailures = (Array.isArray(beforeLoaded.failures) ? beforeLoaded.failures : []).filter((item) => !String(item).startsWith('compare-'))
    const merged = Object.assign({}, beforeLoaded, {
      checks: Object.assign({}, baseBeforeChecks, compareChecks),
      failures: [...baseBeforeFailures, ...compareFailures],
      harnessMode: 'before-run + compare-against-after-run',
      afterRevision: AFTER_REV_RESOLVED,
      afterHeadAtEnd: AFTER_HEAD_AT_END,
      afterCommits: AFTER_COMMITS,
      afterCapturedAt: meta.capturedAt,
      afterImplDirty: FINAL_AFTER_IMPL_DIRTY,
      afterImplHashes,
      afterDocDirty: FINAL_AFTER_DOC_DIRTY,
      compareComputedAt: new Date().toISOString(),
    })
    fs.writeFileSync(path.join(DIR, 'before-verify.json'), JSON.stringify(merged, null, 2) + '\n', 'utf8')
  }

  /* ------------------------------------------------------------- printing */
  for (const [label, entry] of checks) {
    const failed = entry.ok !== true
    console.log(`${failed ? '✗' : '✓'} ${label}${failed ? ' :: ' + entry.fails.map((item) => JSON.stringify(item)).join('; ') : ''}`)
  }
  console.log(`\nBefore revision: ${BEFORE_REV_RESOLVED}  (worktree ${BEFORE_WT}; kernel ${BEFORE_KERNEL} ${beforeKernelVersion} sha ${beforeKernelSha.slice(0, 12)})`)
  console.log(`After  revision: ${AFTER_REV_RESOLVED}  (worktree ${REPO}; kernel ${AFTER_KERNEL} ${afterKernelVersion} sha ${afterKernelSha.slice(0, 12)})`)
  if (AFTER_COMMITS.length > 0) console.log(`After commits since baseline: ${AFTER_COMMITS.join(' | ')}`)
  if (FINAL_BEFORE_DIRTY.length > 0) console.log(`Before worktree dirty (${FINAL_BEFORE_DIRTY.length}): ${FINAL_BEFORE_DIRTY.join(', ')}`)
  if (FINAL_AFTER_DIRTY.length > 0) console.log(`After worktree dirty (${FINAL_AFTER_DIRTY.length}): ${FINAL_AFTER_DIRTY.join(', ')}`)
  if (FINAL_AFTER_RUNTIME_DIRTY.length > 0) console.log(`After runtime dirty (${FINAL_AFTER_RUNTIME_DIRTY.length}): ${FINAL_AFTER_RUNTIME_DIRTY.join(', ')}`)
  console.log(`${failures.length === 0 ? 'ALL CHECKS PASSED' : failures.length + ' CHECK(S) FAILED'}`)
  for (const side of capturedSides) {
    for (const [key, r] of Object.entries(results[side] || {})) {
      if (r && typeof r.error === 'string') {
        console.log(`- ${side}-${key}: ERROR ${r.error.split('\n')[0]}`)
        continue
      }
      const last = lastTurnOf(r)
      console.log(`- ${side}-${key}: last=${last && last.lastFence ? last.lastFence.kind + ':' + last.lastFence.stage + ':' + (last.lastFence.statusData || '-') : '(none)'} · fast=${r.fastEventsAll.map((e) => e.rule).join(',') || '-'} · mock=${JSON.stringify(r.mockCounts)} · state(stage=${r.finalState.proof_stage[PROOF]}, body=${r.finalState.proof_body_len}, closed=${r.finalState.proof_done_count > 0 ? 'y' : 'n'}, plan=${r.finalState.proof_pending_plan ? r.finalState.proof_pending_plan.targetIndex + '/' + r.finalState.proof_pending_plan.total : '-'}, batch=${r.finalState.proof_last_batch ? r.finalState.proof_last_batch.start + '-' + r.finalState.proof_last_batch.end : '-'}, future=${r.finalState.proof_future ? r.finalState.proof_future.stage : '-'})`)
    }
  }
  if (failures.length > 0) process.exitCode = 1
} finally {
  try { if (ws !== null) ws.close() } catch { /* gone */ }
  try { if (currentInfo !== null) await stopScenario(currentInfo) } catch { /* best effort */ }
  try { browser.kill('SIGKILL') } catch { /* gone */ }
  await sleep(700)
  try { execFileSync('pkill', ['-f', `remote-debugging-port=${CDP_PORT}`], { stdio: 'ignore' }) } catch { /* none */ }
}
