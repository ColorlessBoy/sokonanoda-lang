/**
 * #363 Before/After real-application evidence: multi-goal proof card +
 * multi-action natural-language instructions.
 *
 * The live 2026-12-28 11:18 incident happened on the derived proof exercise
 * `from-choice/I.11.symdiff-4/symmDiff_univ` (stage 3 body =
 * ["unfold symmDiff", "apply Set.ext", "intro x\n  constructor"]; the kernel
 * reports 2 goals). The learner submitted (in the proof card's inline input):
 *
 *   intro h ，接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h
 *
 * Before (baseline 76860770): the translator returns `intro h` + the note
 * 「本步只做了 intro h；其余（用 Or.inr 构造，并利用 univ 为真与 h 证明 And）请下一步继续。」
 * → accepted, stage 3→4, no goal context; the card note tells the learner to
 * continue "下一步", though the rest of the sentence is target 2/2's plan.
 *
 * After (#363): the deterministic cross-goal guard sees the Or.inr plan cannot
 * fit the current goal 1/2 (or `apply Or.inr` at stage 4) and answers with a
 * read-only note card naming 当前目标 1/2 / 目标 2/2, writes nothing and never
 * calls the translator; meta questions (「这个能改吗」) get a read-only
 * 能改/怎么改 answer; a compatible multi-action sentence still gets one step
 * plus a goal-aware partial note (`partial:true`); the 【反馈】 summary carries
 * 阶段/当前目标/剩余 and `；partial=1`.
 *
 * Seven real-app scenarios on isolated DSH Web instances per side:
 *   a-multi-action      stage 3 (2 goals): submit the incident sentence.
 *                       Before: accepted → stage 4, `intro h` applied, translator
 *                               note says 请下一步继续, no goal info.
 *                       After:  no write (stage stays 3, proof_body unchanged),
 *                               note: 当前目标 1/2 / Or.inr belongs to 目标 2/2 /
 *                               整句都没有执行; 0 translator calls.
 *   b-wrong-target      stage 4 (2 goals): submit literal `apply Or.inr`.
 *                       Before: generic rejected card, kernel `elab-tactic-failed`.
 *                       After:  note card (当前目标 1/2 is not a disjunction,
 *                               Or.inr belongs to 目标 2/2), no write, no diag.
 *   c-meta-question     stage 4: submit `这个能改吗`, then the combined
 *                       `接着证明Or.inr。…这个能改吗`.
 *                       Before: generic check consult (原题…还差 2 个目标).
 *                       After:  read-only meta-edit answers 能改/怎么改
 *                               (撤销一步→第 3 步 / 重做这题 / 一次只走一步); the
 *                               combined sentence also explains the Or.inr plan
 *                               is 目标 2/2.
 *   d-feedback          stage 4 open card: type the draft (do NOT submit), click
 *                       【反馈】.
 *                       Before: `[最近输入：…；最后一步：intro h；结果：open；diag：0]`.
 *                       After:  `结果：open（阶段 4，当前目标 1/2，剩余 2 个）`
 *                               (no partial on a seeded card).
 *   e-partial           stage 3: submit compatible multi-action
 *                       `intro h 然后先看 h 的情况` (translator → `intro h`; must
 *                       NOT trip the Or/And guard) → accepted stage 4; then click
 *                       【反馈】 on that card.
 *                       Before: old partial note (本步只做了其中的一步；其余请下一步继续);
 *                               feedback lacks goal info / partial.
 *                       After:  note has 作用于当前目标 1/2 + partial wording;
 *                               feedback shows 当前目标 1/2 + `；partial=1`.
 *   f-undo              stage 4: type `撤销一步` in the composer and send.
 *                       Both sides: rewind to stage 3 (2 goals, body = BODY3).
 *   g-stage3-question   extra: stage 3 + incident sentence + `。这个能改吗`.
 *                       Before: generic check consult.
 *                       After:  read-only meta-edit: 能改/撤销一步 + the Or.inr
 *                               plan is 目标 2/2; no write; 0 translator.
 *
 * Before = baseline commit 76860770 in /tmp/proof363-before-wt; After = this
 * ticket worktree HEAD once the lead's #363 commits are in. The kernel binary
 * is the SAME release build on both sides (SOKONANODA_BIN; recorded by sha256).
 *
 * Every scenario starts from a FRESH isolated DSH_HOME + SOKO_DSH_DATA with the
 * same seeded engine state; every action is a real card-inline textarea input
 * + real CDP click (【提交】/【反馈】), a real composer send, or a real CDP
 * click; readings come from the rendered DOM at 1440×1000 (zh-CN, light), the
 * quiz state file, `decisions.jsonl`, mock LLM request records and the Host
 * server log; screenshots are captured from the real app.
 *
 *   node reports/2026-12-28-proof-multi-goal/capture.mjs
 *
 * Env overrides (all optional; both prefixed and short names are accepted):
 *   PROOFMULTIGOAL_SIDE / SIDE        before | after | both (default both)
 *   PROOFMULTIGOAL_SCENARIOS / SCENARIOS
 *                                     comma list of keys or `<side>-<key>`, e.g.
 *                                     a-multi-action, b-wrong-target
 *   PROOFMULTIGOAL_BEFORE_WT          baseline worktree (default
 *                                     /tmp/proof363-before-wt; created from
 *                                     PROOFMULTIGOAL_BEFORE_REV if missing)
 *   PROOFMULTIGOAL_BEFORE_REV         baseline revision (default 76860770)
 *   PROOFMULTIGOAL_CAP / CAP          scratch dir under /tmp/proof363*
 *                                     (default /tmp/proof363cap)
 *   PROOFMULTIGOAL_PORT_BASE          first DSH Web port (default 4360; before
 *                                     uses +0..+6, after uses +40..+46)
 *   PROOFMULTIGOAL_MOCK_PORT_BASE     first mock LLM port (default 4460; before
 *                                     +0..+6, after +40..+46)
 *   PROOFMULTIGOAL_CDP_PORT           headless Chrome CDP port (default 9398)
 *   SOKONANODA_BEFORE_BIN / SOKONANODA_AFTER_BIN / SOKONANODA_BIN
 *                                     kernel binary (same binary both sides)
 *   CHROME                            headless Chrome binary
 *   DSH_BIN                           dsh executable (default `dsh` from PATH)
 */
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(DIR, '../..')
const REPORT_REL = 'reports/2026-12-28-proof-multi-goal'
const BEFORE_WT = process.env.PROOFMULTIGOAL_BEFORE_WT || process.env.BEFORE_WT || '/tmp/proof363-before-wt'
const BEFORE_REV = process.env.PROOFMULTIGOAL_BEFORE_REV || '76860770'
const CAP = path.resolve(process.env.PROOFMULTIGOAL_CAP || process.env.CAP || '/tmp/proof363cap')
const SIDE = String(process.env.PROOFMULTIGOAL_SIDE || process.env.SIDE || 'both').toLowerCase()
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const PORT_BASE = Number(process.env.PROOFMULTIGOAL_PORT_BASE || 4360)
const MOCK_PORT_BASE = Number(process.env.PROOFMULTIGOAL_MOCK_PORT_BASE || 4460)
const CDP_PORT = Number(process.env.PROOFMULTIGOAL_CDP_PORT || 9398)
const VIEWPORT = { width: 1440, height: 1000 }
const LOCALE = 'zh-CN'
const THEME = 'light (default)'

const DEFAULT_KERNEL = '/Users/penglingwei/Documents/lean/sokonanoda/sokonanoda-lang/target/release/sokonanoda'
const BEFORE_KERNEL = process.env.SOKONANODA_BEFORE_BIN || process.env.SOKONANODA_BIN || DEFAULT_KERNEL
const AFTER_KERNEL = process.env.SOKONANODA_AFTER_BIN || process.env.SOKONANODA_BIN || DEFAULT_KERNEL

const QID = 'I.11.symdiff-4'
const PROOF_ID = 'from-choice/I.11.symdiff-4/symmDiff_univ'
const SEED_HISTORY_QIDS = ['I.11.symdiff-1', 'I.11.symdiff-2', 'I.11.symdiff-3']

/* Stage 3 / 4 body from the live 11:18 incident (2 goals). */
const STAGE3_BODY = ['unfold symmDiff', 'apply Set.ext', 'intro x\n  constructor']
const STAGE4_BODY = [...STAGE3_BODY, 'intro h']

/* Kernel goal texts (from `query state` at the trailing `sorry`) — asserted
 * against the rendered `.dslc-goal` blocks. */
const GOAL_STAGE3 = [
  'x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x)))) → x ∈ (fun (x : α) => ¬ (A x))',
  'x ∈ (fun (x : α) => ¬ (A x)) → x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x))))',
]
const GOAL_STAGE4 = [
  'x ∈ (fun (x : α) => ¬ (A x))',
  GOAL_STAGE3[1],
]

/* Learner inputs (verbatim from the incident / issue #363). */
const INCIDENT = 'intro h ，接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h'
const INCIDENT_Q = `${INCIDENT}。这个能改吗`
const WRONG_TARGET = 'apply Or.inr'
const META_EDIT = '这个能改吗'
const PLAN_Q = '接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗'
const FEEDBACK_DRAFT = PLAN_Q
const PARTIAL_SENTENCE = 'intro h 然后先看 h 的情况'
const UNDO = '撤销一步'
const RESUME = '回到证明'
const META_IDENTITY = '题目不是这个吗？A △ univ 与下面哪个集合相等？'
const PARTIAL_MENTION_SENTENCE = 'intro h，然后看 h 能推出什么'

const MOCK_MODEL_REPLY = '这是慢模型的通用回复（capture mock）。'
const MOCK_TITLE_REPLY = '做题会话'
const INCIDENT_TRANSLATION = {
  step: 'intro h',
  note: '本步只做了 intro h；其余（用 Or.inr 构造，并利用 univ 为真与 h 证明 And）请下一步继续。',
}
const COMPATIBLE_TRANSLATION = { step: 'intro h', note: '先引入 h。' }
/* Scenario j: the translator itself says "only did intro h; the rest … 请下一步继续"
 * (the PARTIAL_NOTE_RE branch: the After partial helper appends a goal-limiting clause). */
const PARTIAL_MENTION_TRANSLATION = { step: 'intro h', note: '本步只做了 intro h；其余（看 h 能推出什么）请下一步继续。' }
const MOCK_SLOW_DELAY_MS = 1400

const SCENARIO_KEYS = ['a-multi-action', 'b-wrong-target', 'c-meta-question', 'd-feedback', 'e-partial', 'f-undo', 'g-stage3-question', 'h-card-undo', 'i-meta-identity', 'j-partial-mentioned']
const SCENARIO_DESCRIPTIONS = {
  'a-multi-action': 'stage 3 (2 goals): card inline incident sentence → 提交',
  'b-wrong-target': 'stage 4 (2 goals): card inline literal `apply Or.inr` → 提交',
  'c-meta-question': 'stage 4: card inline `这个能改吗` → 提交; then `接着证明Or.inr。…这个能改吗` → 提交',
  'd-feedback': 'stage 4 open card: type draft in textarea (no submit) → real-click 【反馈】',
  'e-partial': 'stage 3: card inline `intro h 然后先看 h 的情况` → accepted stage 4; then real-click 【反馈】',
  'f-undo': 'stage 4: composer `撤销一步` → rewind to stage 3 (regression)',
  'g-stage3-question': 'stage 3 + incident sentence + `。这个能改吗`: read-only meta-edit, no board write',
  'h-card-undo': 'stage 4: card inline `撤销一步` → 提交 (Before: comment note; After: rewind to stage 3)',
  'i-meta-identity': 'stage 4: card inline #361 meta question `题目不是这个吗？A △ univ 与下面哪个集合相等？` (regression: both sides read-only meta)',
  'j-partial-mentioned': 'stage 3: card inline `intro h，然后看 h 能推出什么` (translator note itself says 本步只做了…其余…请下一步继续) → accepted stage 4; then real-click 【反馈】',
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
    proofLines: lines.filter((line) => /proof-|proof |advisor|consult|close|rewind|reopen|interleave|goal-guard/.test(line)),
    /* `proof-try-rejected` must not count as a `proof-try` line (`\b` matches before `-`). */
    proofTries: lines.filter((line) => /\bproof-try\b(?!-)/.test(line)),
    proofTriesRejected: lines.filter((line) => /\bproof-try-rejected\b/.test(line)),
    advisors: lines.filter((line) => /\bproof-advisor/.test(line)),
    translates: lines.filter((line) => /\bproof-translat|\bproof-plan\b/.test(line)),
    guardLines: lines.filter((line) => /\bproof-goal-guard\b/.test(line)),
    slowLines: lines.filter((line) => /\bslow |guard:|route=slow/.test(line)),
  }
}
function serverLogOf(logPath) {
  const lines = logLinesSince(logPath, 0)
  return Object.assign(serverLogSlice(lines), { tail: lines.slice(-50).join('\n') })
}

/* ------------------------------------------------------- worktrees/kernels */
if (!path.isAbsolute(CAP) || !CAP.startsWith('/tmp/proof363')) {
  throw new Error('PROOFMULTIGOAL_CAP must be an absolute scratch dir under /tmp/proof363*, got ' + JSON.stringify(CAP))
}
if (!fs.existsSync(path.join(BEFORE_WT, 'dsh/plugins/sokonanoda-dsh/index.js'))) {
  if (fs.existsSync(BEFORE_WT)) throw new Error('baseline worktree has no plugin: ' + BEFORE_WT)
  fs.mkdirSync(path.dirname(BEFORE_WT), { recursive: true })
  execFileSync('git', ['-C', REPO, 'worktree', 'add', '--detach', BEFORE_WT, BEFORE_REV], { stdio: 'inherit' })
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

/* ------------------------------------------- derived exercise (same both sides) */
function derivedExerciseOf(worktree) {
  const out = execFileSync('python3', [path.join(worktree, 'courses/set-theory/knowledge/engine.py'), 'proof-from-choice', '--qid', QID], {
    cwd: worktree, encoding: 'utf8', timeout: 120000,
  })
  const parsed = JSON.parse(String(out).trim())
  if (parsed === null || parsed.ok !== true || parsed.kind !== 'proof' || parsed.exercise === null || typeof parsed.exercise !== 'object') {
    throw new Error('proof-from-choice failed in ' + worktree + ': ' + String(out).slice(0, 200))
  }
  return parsed.exercise
}
const EXERCISE_BY_SIDE = {
  before: derivedExerciseOf(BEFORE_WT),
  after: derivedExerciseOf(REPO),
}

/* --------------------------------------------------- scenario table / seeds */
const SCENARIOS = [
  {
    key: 'a-multi-action',
    stage: 3,
    steps: [
      { name: 'open', kind: 'send', text: RESUME, shot: 'a-open.png' },
      { name: 'incident', kind: 'card-submit', text: INCIDENT, shot: 'a-incident.png' },
    ],
  },
  {
    key: 'b-wrong-target',
    stage: 4,
    steps: [
      { name: 'open', kind: 'send', text: RESUME, shot: 'b-open.png' },
      { name: 'wrong-target', kind: 'card-submit', text: WRONG_TARGET, shot: 'b-orinr.png' },
    ],
  },
  {
    key: 'c-meta-question',
    stage: 4,
    steps: [
      { name: 'open', kind: 'send', text: RESUME },
      { name: 'ask-edit', kind: 'card-submit', text: META_EDIT, shot: 'c-edit.png' },
      { name: 'ask-plan-edit', kind: 'card-submit', text: PLAN_Q, shot: 'c-plan-edit.png' },
    ],
  },
  {
    key: 'd-feedback',
    stage: 4,
    steps: [
      { name: 'open', kind: 'send', text: RESUME },
      { name: 'feedback', kind: 'card-feedback', draft: FEEDBACK_DRAFT, shot: 'd-feedback.png' },
    ],
  },
  {
    key: 'e-partial',
    stage: 3,
    steps: [
      { name: 'open', kind: 'send', text: RESUME },
      { name: 'partial-step', kind: 'card-submit', text: PARTIAL_SENTENCE, shot: 'e-accept.png' },
      { name: 'feedback', kind: 'card-feedback', draft: '', shot: 'e-feedback.png' },
    ],
  },
  {
    key: 'f-undo',
    stage: 4,
    steps: [
      { name: 'open', kind: 'send', text: RESUME },
      { name: 'undo', kind: 'send', text: UNDO, shot: 'f-undo.png' },
    ],
  },
  {
    key: 'g-stage3-question',
    stage: 3,
    steps: [
      { name: 'open', kind: 'send', text: RESUME },
      { name: 'incident-question', kind: 'card-submit', text: INCIDENT_Q, shot: 'g-question.png' },
    ],
  },
  {
    key: 'h-card-undo',
    stage: 4,
    steps: [
      { name: 'open', kind: 'send', text: RESUME },
      { name: 'card-undo', kind: 'card-submit', text: UNDO, shot: 'h-card-undo.png' },
    ],
  },
  {
    key: 'i-meta-identity',
    stage: 4,
    steps: [
      { name: 'open', kind: 'send', text: RESUME },
      { name: 'meta-identity', kind: 'card-submit', text: META_IDENTITY, shot: 'i-meta.png' },
    ],
  },
  {
    key: 'j-partial-mentioned',
    stage: 3,
    steps: [
      { name: 'open', kind: 'send', text: RESUME },
      { name: 'partial-mentioned', kind: 'card-submit', text: PARTIAL_MENTION_SENTENCE, shot: 'j-accept.png' },
      { name: 'feedback', kind: 'card-feedback', draft: '', shot: 'j-feedback.png' },
    ],
  },
]
const KEYS = SCENARIOS.map((item) => item.key)

const SIDE_LABEL = SIDE === 'both' ? 'both' : SIDE
if (!['before', 'after', 'both'].includes(SIDE)) throw new Error('PROOFMULTIGOAL_SIDE must be before|after|both, got ' + JSON.stringify(SIDE))
const selectedRaw = String(process.env.PROOFMULTIGOAL_SCENARIOS || process.env.SCENARIOS || '')
  .split(',').map((item) => item.trim()).filter((item) => item !== '')
function keyMatches(key, side) {
  if (selectedRaw.length === 0) return true
  return selectedRaw.includes(key) || selectedRaw.includes(`${side}-${key}`)
}
const sides = SIDE === 'both' ? ['before', 'after'] : [SIDE]
for (const side of sides) {
  if (!KEYS.some((key) => keyMatches(key, side))) {
    throw new Error(`PROOFMULTIGOAL_SCENARIOS selected no scenario for side ${side}: ` + selectedRaw.join(','))
  }
}

/* Seed: sequential mode; three earlier I.11 answers; the derived proof
 * `symmDiff_univ` is in flight at stage 3 (or stage 4), with the exercise
 * object remembered in `derived_proofs` (as the live session had it). */
function buildSeed(key, side) {
  const sc = SCENARIOS.find((item) => item.key === key)
  const body = sc !== undefined && sc.stage === 4 ? STAGE4_BODY : STAGE3_BODY
  return {
    version: 1,
    session: '',
    order_mode: 'sequential',
    issued_qid: null,
    issued_at: null,
    issued_code: null,
    history: SEED_HISTORY_QIDS.map((qid) => ({ qid, choice: 1, correct: true, at: '2020-01-01T00:00:00Z' })),
    flow: { served: 0, lastExercise: 0 },
    issued_proof: PROOF_ID,
    proof_body: [...body],
    proof_stage: {},
    proof_done: {},
    proof_skipped: [],
    skipped: [],
    last_card: 'proof',
    last_decision: null,
    calibration: { step: 0, done: false },
    taught: {},
    derived_proofs: { [PROOF_ID]: EXERCISE_BY_SIDE[side] },
  }
}

/* ------------------------------------------------------ isolated profiles */
try { execFileSync('pkill', ['-f', `user-data-dir=${CAP}/chrome`], { stdio: 'ignore' }) } catch { /* none */ }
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
  fs.writeFileSync(path.join(home, 'profiles/web/cordis.patch.yml'), profilePatch(sc.mockPort), 'utf8')
  return { home, data }
}

/* ------------------------------------------------------------- mock LLM */
/* One local mock for the proof translator, session title and the slow model.
 *   - translator requests (system contains `tactic 翻译器`) → instruction-aware
 *     JSON: the incident sentence (contains Or.inr) gets the real translator's
 *     `intro h` + 「本步只做了…请下一步继续」 note; compatible multi-action
 *     (scenario e) gets `intro h` + a short note.
 *   - session-title requests (`Create a concise title…`) → MOCK_TITLE_REPLY.
 *   - everything else (the slow agent model, streaming SSE) → MOCK_MODEL_REPLY
 *     after MOCK_SLOW_DELAY_MS; the 【反馈】 message arrives here (real
 *     composer send) so its last-user text is recorded.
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
      const contentText = (item) => {
        const content = item?.content
        if (typeof content === 'string') return content
        if (Array.isArray(content)) return content.map((part) => (part && typeof part.text === 'string' ? part.text : '')).join(' ')
        return ''
      }
      const flat = messages.map(contentText).join('\n')
      const lastContent = messages.length > 0 ? contentText(messages[messages.length - 1]) : ''
      const isTranslate = /tactic 翻译器/.test(system) || (/sokonanoda/.test(system) && /翻译器/.test(system))
      const isTitle = !isTranslate && /^Create a concise title/.test(system)
      const kind = isTranslate ? 'translator' : (isTitle ? 'title' : 'model')
      let content = kind === 'translator'
        ? JSON.stringify(/接着证明Or\.inr/.test(lastContent)
          ? INCIDENT_TRANSLATION
          : (/看 h 能推出什么/.test(lastContent) ? PARTIAL_MENTION_TRANSLATION : COMPATIBLE_TRANSLATION))
        : (kind === 'title' ? MOCK_TITLE_REPLY : MOCK_MODEL_REPLY)
      const stream = parsed?.stream === true
      const entry = {
        at: new Date().toISOString(), kind, translator: kind === 'translator', stream,
        model: String(parsed?.model ?? ''), systemHead: norm(system).slice(0, 140),
        userHead: norm(flat).slice(0, 200),
        userTail: norm(flat).slice(-700),
        lastUserContent: norm(lastContent).slice(0, 1200),
        delayMs: kind === 'model' ? MOCK_SLOW_DELAY_MS : 0,
        reply: content,
      }
      requests.push(entry)
      fs.appendFileSync(logFile, JSON.stringify(entry) + '\n')
      const send = () => {
        if (!stream) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            id: 'chatcmpl-proofmultigoal-' + requests.length, object: 'chat.completion',
            created: Math.floor(Date.now() / 1000), model: entry.model || 'capture-mock',
            choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
          }))
          return
        }
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
        const base = { id: 'chatcmpl-proofmultigoal-' + requests.length, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: entry.model || 'capture-mock' }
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
  const seed = buildSeed(sc.key, sc.side)
  fs.mkdirSync(path.join(data, 'quiz'), { recursive: true })
  fs.writeFileSync(path.join(data, 'quiz', 'default.json'), JSON.stringify(seed, null, 2) + '\n')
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
  /* Full-turn screenshot: scroll the chosen user node to the top, grow the
   * viewport so the last assistant step (reply + card) is fully visible,
   * capture, restore 1440x1000. DOM readings are always at 1440x1000. */
  const shotTurn = async (name, userIndex = -1) => {
    const measure = async () => evaluate(`(() => {
      const nodes = [...document.querySelectorAll('[data-chat-node-key]')];
      const users = nodes.filter((n) => n.getAttribute('data-chat-flow-kind') === 'user');
      const assists = nodes.filter((n) => n.getAttribute('data-chat-flow-kind') === 'assistant-step');
      const want = ${Number(userIndex)};
      const u = users[want >= 0 ? Math.min(want, users.length - 1) : users.length - 1] || null;
      const a = assists[assists.length - 1] || null;
      if (u === null || a === null) return null;
      u.scrollIntoView({ block: 'start' });
      return { top: Math.round(u.getBoundingClientRect().top), bottom: Math.round(a.getBoundingClientRect().bottom), userIndex: users.indexOf(u), userCount: users.length, assistantCount: assists.length };
    })()`)
    const first = await measure()
    if (first === null) return null
    const tall = Math.min(5200, Math.max(VIEWPORT.height, Math.ceil(first.bottom + 150)))
    await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: tall, deviceScaleFactor: 1, mobile: false })
    await sleep(550)
    const second = await measure()
    await sleep(450)
    await shot(name)
    await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false })
    await sleep(550)
    return { mode: 'turn', requestedUserIndex: Number(userIndex), first, second, tall, viewport: VIEWPORT, fits: second !== null && second.bottom <= tall - 20 }
  }
  return { send, evaluate, navigate, shot, shotTurn, waitFor }
}

/* --------------------------------------------------------- browser-side DOM */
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
/* Comprehensive DOM reading: every card fence (kind/code/options/proof card
 * title+statement+source/proof state), every assistant step (full text + text
 * with card fences stripped), every user message (bubble text/raw/quote
 * previews) and the user chat nodes. */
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
    const options = [...f.querySelectorAll('.dslc-opt')].map((o) => ({
      letter: attrOf(o, 'data-letter'),
      picked: attrOf(o, 'data-picked') === '1',
      pickable: attrOf(o, 'data-pickable') === '1',
      text: textOf(o.querySelector('.dslc-opttext') || o),
    }))
    const rows = [...f.querySelectorAll('.dslc-tactic-row')]
    const latestRows = rows.filter((r) => attrOf(r, 'data-tactic-latest') === '1')
    const goals = [...f.querySelectorAll('.dslc-goal')].map((g) => ({
      index: attrOf(g, 'data-goal-index'),
      head: textOf(g.querySelector('.dslc-goal-head')),
      text: textOf(g),
    }))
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
      disabled: b.disabled === true,
    }))
    const noteTexts = [...f.querySelectorAll('.dslc-goal-note')].map(textOf)
    return {
      index,
      isLast: index === allFences.length - 1,
      kind,
      cardKind: cardEl === null ? '' : attrOf(cardEl, 'data-learn-card'),
      code: textOf(codeEl),
      pathText: textOf(f.querySelector('.dslc-path-line')),
      stem: textOf(f.querySelector('.dslc-stem')),
      headingText: textOf(f.querySelector('.dslc-heading')),
      statementText: textOf(f.querySelector('.dslc-statement')),
      sourceText: textOf(f.querySelector('.dslc-proof-source')),
      optionCount: options.length,
      options,
      picked: options.filter((o) => o.picked).map((o) => o.letter),
      pickable: options.filter((o) => o.pickable).map((o) => o.letter),
      proofIdText,
      proofId: proofIdText.replace(/\s*·\s*阶段\s*\d+\s*$/, '').trim(),
      statusData: attrOf(f.querySelector('.dslc-chip[data-status]'), 'data-status'),
      statusText: textOf(f.querySelector('.dslc-chip[data-status]')),
      hasProofChip: f.querySelector('.dslc-chip-proof') !== null,
      closeOrigins: [...f.querySelectorAll('[data-close-origin]')].map((el) => attrOf(el, 'data-close-origin')),
      consultKinds: [...f.querySelectorAll('[data-consult-kind]')].map((el) => attrOf(el, 'data-consult-kind')),
      goalCount: goals.length,
      goals,
      tacticRows: rows.length,
      tacticRowTexts: rows.map((r) => textOf(r)),
      latestTacticRows: latestRows.length,
      latestTacticText: latestRows.length > 0 ? textOf(latestRows[latestRows.length - 1]) : '',
      lastTacticText: rows.length > 0 ? textOf(rows[rows.length - 1]) : '',
      noteText: noteTexts.length > 0 ? noteTexts[0] : '',
      noteTexts,
      diagCount: diags.length,
      diags,
      buttons,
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
  return {
    fenceCount: fences.length,
    fences,
    lastFence,
    assistants,
    assistantCount: assistants.length,
    lastAssistant,
    users,
    userNodeCount: users.length,
    bodyTail: String(document.body.innerText || '').slice(-900),
  }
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
  await d.send('Input.insertText', { text })
  await sleep(350)
  await d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
}

/* Real CDP mouse click on an element inside a fence: `fenceCode === null`
 * targets the last fence, otherwise the fence whose `.dslc-code-line` equals
 * `fenceCode` (an OLD card can stay clickable on screen). */
async function clickInFence(d, fenceCode, selector) {
  const locate = `(() => {
    const fences = [...document.querySelectorAll('.dslc-fence')];
    const f = ${fenceCode === null || fenceCode === undefined
      ? '(fences[fences.length - 1] || null)'
      : `fences.find((el) => { const c = el.querySelector('.dslc-code-line'); return c !== null && (c.textContent || '').trim() === ${JSON.stringify(fenceCode)}; }) || null`};
    if (f === null) return { error: 'fence not found', fenceCodes: fences.map((el) => { const c = el.querySelector('.dslc-code-line'); return c === null ? '(none)' : (c.textContent || '').trim(); }) };
    const el = f.querySelector(${JSON.stringify(selector)});
    if (el === null) return { error: 'selector not found in fence', fenceCode: ${JSON.stringify(fenceCode)} };
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { index: fences.indexOf(f), fenceCount: fences.length, wasLastFence: fences.indexOf(f) === fences.length - 1, fenceCode: ((f.querySelector('.dslc-code-line') || {}).textContent || '').trim(), label: String(el.innerText || el.textContent || '').trim(), action: el.getAttribute('data-action') || '', disabled: el.disabled === true, x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
  })()`
  const pre = await d.evaluate(locate)
  if (!pre || pre.error) return { clicked: false, ...(pre || {}) }
  await sleep(450)
  const rect = await d.evaluate(`(() => {
    const fences = [...document.querySelectorAll('.dslc-fence')];
    const f = fences[${Number(pre.index)}] || null;
    if (f === null) return null;
    const el = f.querySelector(${JSON.stringify(selector)});
    if (el === null) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, top: Math.round(r.top), bottom: Math.round(r.bottom), viewportH: window.innerHeight };
  })()`)
  if (rect === null) return { clicked: false, error: 'target rect lost', ...pre }
  await sleep(200)
  await d.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y })
  await d.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  await d.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  return { clicked: true, ...pre, rect }
}

/* Type into the LAST card's inline proof textarea (`textarea[data-action=
 * "proof-step-input"]`) via real `Input.insertText` (no submit). If the first
 * insert does not reach the React textarea state, a native-value fallback is
 * applied and recorded (`usedFallback`) — checks require the real path. */
async function typeIntoLastCard(d, text) {
  const pre = await d.evaluate(`(() => {
    const fences = [...document.querySelectorAll('.dslc-fence')];
    const f = fences[fences.length - 1] || null;
    if (f === null) return { error: 'no fence' };
    const ta = f.querySelector('textarea[data-action="proof-step-input"]');
    if (ta === null) return { error: 'no proof-step-input', kind: f.getAttribute('data-learn-card-fence') || '' };
    const pidEl = f.querySelector('.dslc-proof-id');
    const pidText = pidEl ? (pidEl.innerText || pidEl.textContent || '').trim() : '';
    const proofId = pidText.replace(/\\s*·\\s*阶段\\s*\\d+\\s*$/, '').trim();
    ta.scrollIntoView({ block: 'center' });
    ta.focus();
    ta.click();
    const btn = f.querySelector('button[data-action="proof-submit"]');
    const fb = f.querySelector('button[data-action="proof-feedback"]');
    return { ok: true, fenceCount: fences.length, proofId, proofIdText: pidText, kind: f.getAttribute('data-learn-card-fence') || '', valueBefore: String(ta.value || ''), submitPresent: btn !== null, submitDisabled: btn === null ? null : btn.disabled === true, feedbackPresent: fb !== null, feedbackDisabled: fb === null ? null : fb.disabled === true };
  })()`)
  if (!pre || pre.ok !== true) return { ok: false, ...(pre || {}) }
  if (text === '') return { ok: true, ...pre, mid: { valueAfter: pre.valueBefore, submitDisabled: pre.submitDisabled, feedbackDisabled: pre.feedbackDisabled }, usedFallback: false }
  if (pre.valueBefore !== '') {
    await d.evaluate(`(() => { const f = [...document.querySelectorAll('.dslc-fence')].pop(); const ta = f ? f.querySelector('textarea[data-action="proof-step-input"]') : null; if (!ta) return false; ta.focus(); ta.select(); return true; })()`)
    await sleep(120)
    await d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    await d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    await sleep(180)
  }
  await sleep(250)
  await d.send('Input.insertText', { text })
  await sleep(450)
  let mid = await d.evaluate(`(() => {
    const f = [...document.querySelectorAll('.dslc-fence')].pop() || null;
    if (f === null) return { error: 'fence lost' };
    const ta = f.querySelector('textarea[data-action="proof-step-input"]');
    const btn = f.querySelector('button[data-action="proof-submit"]');
    const fb = f.querySelector('button[data-action="proof-feedback"]');
    return { valueAfter: ta === null ? null : String(ta.value || ''), submitPresent: btn !== null, submitDisabled: btn === null ? null : btn.disabled === true, feedbackDisabled: fb === null ? null : fb.disabled === true };
  })()`)
  let usedFallback = false
  if (mid === null || mid.error !== undefined || mid.valueAfter !== text || (mid.submitPresent === true && mid.submitDisabled !== false)) {
    /* Fallback: native value setter + input event so React's controlled
     * textarea updates. Recorded explicitly; checks require no fallback. */
    usedFallback = true
    await d.evaluate(`(() => {
      const f = [...document.querySelectorAll('.dslc-fence')].pop() || null;
      if (f === null) return false;
      const ta = f.querySelector('textarea[data-action="proof-step-input"]');
      if (ta === null) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, ${JSON.stringify(text)});
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`)
    await sleep(350)
    mid = await d.evaluate(`(() => {
      const f = [...document.querySelectorAll('.dslc-fence')].pop() || null;
      if (f === null) return { error: 'fence lost' };
      const ta = f.querySelector('textarea[data-action="proof-step-input"]');
      const btn = f.querySelector('button[data-action="proof-submit"]');
      const fb = f.querySelector('button[data-action="proof-feedback"]');
      return { valueAfter: ta === null ? null : String(ta.value || ''), submitPresent: btn !== null, submitDisabled: btn === null ? null : btn.disabled === true, feedbackDisabled: fb === null ? null : fb.disabled === true };
    })()`)
  }
  return { ok: true, ...pre, mid, usedFallback }
}

async function waitNewReply(d, beforeCount, timeoutMs = 120000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    let ready = false
    try { ready = await d.evaluate(`(${newReplyReady.toString()})(${beforeCount})`) } catch { ready = false }
    if (ready === true) { await sleep(1600); return Date.now() - started }
    await sleep(300)
  }
  return -1
}

/* ---------------------------------------------------------- state reads */
function readDecisions(dataDir) {
  const file = path.join(dataDir, 'history', 'decisions.jsonl')
  const lines = readTailText(file, 400000).split('\n').filter((line) => line.trim() !== '')
  const entries = []
  for (const line of lines) {
    try { entries.push(JSON.parse(line)) } catch { /* partial line */ }
  }
  return entries
}
function stateSummary(raw) {
  const state = raw !== null && typeof raw === 'object' ? raw : {}
  const body = Array.isArray(state.proof_body) ? state.proof_body : []
  const done = state.proof_done !== null && typeof state.proof_done === 'object' ? state.proof_done : {}
  const history = Array.isArray(state.history) ? state.history : []
  const derived = state.derived_proofs !== null && typeof state.derived_proofs === 'object' ? state.derived_proofs : {}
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
    last_proof_close: state.last_proof_close ?? null,
    proof_last_reject: state.proof_last_reject ?? null,
    proof_pending_suggestion: state.proof_pending_suggestion ?? null,
    last_decision: state.last_decision ?? null,
    last_card: state.last_card ?? null,
    flow: state.flow ?? null,
    order_mode: state.order_mode ?? null,
    calibration: state.calibration ?? null,
    taught_count: state.taught !== null && typeof state.taught === 'object' ? Object.keys(state.taught).length : 0,
  }
}
function fastSummary(fastEvents) {
  return fastEvents.map((entry) => ({
    time: entry.time,
    rule: entry.rule,
    text: entry.text,
    ms: entry.ms,
    intent: entry.intent,
    chars: entry.chars,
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
  if (step.kind === 'send') {
    turn.text = step.text
    turn.via = 'composer-Input.insertText+Enter'
    await sendText(d, step.text)
  } else if (step.kind === 'click') {
    turn.via = 'CDP-mouse-click'
    turn.selector = step.selector
    turn.fenceCodeWanted = step.fenceCode === undefined ? null : step.fenceCode
    const click = await clickInFence(d, step.fenceCode === undefined ? null : step.fenceCode, step.selector)
    turn.click = click
    if (click === null || click.clicked !== true) {
      turn.error = click && click.error ? click.error : 'click failed'
    }
  } else if (step.kind === 'card-submit') {
    turn.text = step.text
    turn.via = 'card-inline-textarea + CDP-click(proof-submit)'
    const typed = await typeIntoLastCard(d, step.text)
    const click = typed && typed.ok === true ? await clickInFence(d, null, 'button[data-action="proof-submit"]') : null
    if (typed !== null && typed !== undefined && typed.ok === true) typed.click = click
    turn.card = typed
    turn.click = click
    turn.sent = typed && typed.proofId ? `> ${typed.proofId} · 提交这一步\n${step.text}` : null
    if (typed === null || typed.ok !== true || typed.usedFallback === true || click === null || click.clicked !== true || typed.mid === null || typed.mid.valueAfter !== step.text || typed.mid.submitDisabled !== false) {
      turn.error = 'card inline submit did not complete'
    }
  } else if (step.kind === 'card-feedback') {
    turn.text = step.draft || ''
    turn.via = 'card-inline-textarea(draft only, no submit) + CDP-click(proof-feedback)'
    const typed = await typeIntoLastCard(d, step.draft || '')
    const click = typed && typed.ok === true ? await clickInFence(d, null, 'button[data-action="proof-feedback"]') : null
    if (typed !== null && typed !== undefined && typed.ok === true) typed.click = click
    turn.card = typed
    turn.click = click
    if (typed === null || typed.ok !== true || typed.usedFallback === true || click === null || click.clicked !== true || (step.draft || '') !== '' && (typed.mid === null || typed.mid.valueAfter !== step.draft)) {
      turn.error = 'card feedback click did not complete'
    }
  } else {
    turn.error = 'unknown step kind'
  }
  const startedAt = Date.now()
  let waitMs = -1
  if (turn.error === undefined) {
    waitMs = await waitNewReply(d, beforeAssist, 120000)
    if (waitMs < 0) turn.error = 'no new assistant reply within 120s'
  }
  const turnMs = Date.now() - startedAt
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
  turn.waitMs = waitMs
  turn.turnMs = turnMs
  turn.newCard = dom.fenceCount > beforeFences && lastAssistant !== null && lastAssistant.hasFence === true
  turn.dom = dom
  turn.lastFence = lastFence
  turn.proofId = lastFence !== null && lastFence.kind !== 'question' ? lastFence.proofId : ''
  turn.leadText = lastAssistant !== null ? lastAssistant.bareText : ''
  turn.assistantFull = lastAssistant !== null ? lastAssistant.full : ''
  turn.lastAssistant = lastAssistant
  turn.lastUser = lastUser
  turn.lastUserHay = lastUser === null ? '' : norm([lastUser.text, lastUser.raw, ...(lastUser.quotes || [])].join(' '))
  turn.stateBefore = stateBefore
  turn.state = stateAfter
  turn.stateUnchanged = JSON.stringify(stateAfterRaw) === JSON.stringify(stateBeforeRaw)
  turn.fastEvents = fastSummary(newFastEvents)
  turn.newDecisions = newDecisions
  turn.newMockRequests = newMockRequests
  turn.translatorRequests = newMockRequests.filter((q) => q.kind === 'translator')
  turn.modelRequests = newMockRequests.filter((q) => q.kind === 'model')
  turn.mockCounts = mockCountsOf(newMockRequests)
  turn.newServerLog = newServerLog
  const shotName = step.shot ? `${side}-${step.shot}` : null
  turn.shot = shotName
  if (shotName !== null) {
    const targetIndex = step.userIndex !== undefined ? step.userIndex : Math.min(usersBefore, Math.max(0, dom.userNodeCount - 1))
    turn.shotInfo = await d.shotTurn(shotName, targetIndex)
  }
  if (turn.proofId !== '') ctx.proofId = turn.proofId
  return turn
}

async function captureScenario(d, sc, info) {
  const { data, mock, logPath, logPath: scenarioLogPath } = info
  const stateBeforeRaw = readJson(path.join(data, 'quiz', 'default.json'), null)
  const result = {
    key: sc.key,
    side: sc.side,
    description: SCENARIO_DESCRIPTIONS[sc.key],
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
  const scenarioLogOffset = fs.existsSync(scenarioLogPath) ? fs.statSync(scenarioLogPath).size : 0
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
    const turn = await runStep(d, info, sc, step, ctx, sc.side)
    result.stepOrder.push(step.name)
    result.turns[step.name] = turn
    if (turn.shot !== null) {
      const file = path.join(DIR, turn.shot)
      const exists = fs.existsSync(file)
      const bytes = exists ? fs.statSync(file).size : 0
      result.screenshots.push({
        step: step.name,
        shot: turn.shot,
        exists,
        bytes,
        shotInfo: turn.shotInfo || null,
      })
    }
    if (turn.error !== undefined) {
      console.log(`  ! step ${step.name}: ${turn.error}`)
    } else {
      console.log(`  · ${step.name} ${turn.turnMs}ms card=${turn.lastFence ? turn.lastFence.kind + ':' + turn.lastFence.statusData : '(none)'} fast=${turn.fastEvents.map((e) => e.rule).join(',') || '-'} newMock=${JSON.stringify(turn.mockCounts)} state(body=${turn.state.proof_body_len},stage=${turn.state.proof_stage[PROOF_ID] ?? '-'},lastCard=${turn.state.last_card || '-'}) unchanged=${turn.stateUnchanged}`)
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
  result.serverLog = serverLogOf(scenarioLogPath)
  result.scenarioLogSlice = serverLogSlice(logLinesSince(scenarioLogPath, scenarioLogOffset))
  result.scenarioMs = Date.now() - (info.startedAt || Date.now())
  return result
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
function noteOf(t) { const f = L(t); return norm(f !== null ? f.noteText : '') }
function fullOf(t) { return norm(t && t.assistantFull) }
function goalTextOf(t, index) {
  const f = L(t)
  return f !== null && Array.isArray(f.goals) && f.goals[index] !== undefined ? norm(f.goals[index].text) : ''
}
function goalsMatch(t, expected) {
  const f = L(t)
  if (f === null || f.goalCount !== expected.length) return false
  return expected.every((text, index) => goalTextOf(t, index).includes(norm(text)))
}
function userHay(t) {
  const u = t && t.lastUser ? t.lastUser : null
  return u === null ? '' : norm([u.text, u.raw, ...(u.quotes || [])].join(' '))
}
function userMentions(t, parts) {
  const s = userHay(t)
  return parts.every((part) => s.includes(norm(part)))
}
function modelRequestText(t) {
  return (t && Array.isArray(t.modelRequests) ? t.modelRequests : []).map((q) => norm(q.lastUserContent)).join('\n')
}
function hasAll(text, parts) {
  const hay = norm(text)
  return parts.every((part) => hay.includes(norm(part)))
}
function hasNone(text, parts) {
  const hay = norm(text)
  return parts.every((part) => !hay.includes(norm(part)))
}
function shotsOk(r, expectedNames) {
  const shots = r && Array.isArray(r.screenshots) ? r.screenshots : []
  const names = shots.map((s) => s.shot).join(',')
  return shots.length === expectedNames.length && names === expectedNames.join(',')
    && shots.every((s) => s.exists === true && s.bytes > 5000 && s.shotInfo !== null && s.shotInfo.fits === true)
}
function sideCounts(r, translator, model) {
  return r !== null && r !== undefined && r.mockCounts.translator === translator && r.mockCounts.model === model
}
function turnCounts(t, translator, model) {
  return t !== null && t !== undefined && t.mockCounts.translator === translator && t.mockCounts.model === model
}
function openTurnOk(t, expectedStage, expectedGoals) {
  if (t === null || t === undefined) return false
  const f = L(t)
  return fastRuleOf(t) === 'proof-resume' && f !== null && f.kind === 'goal' && f.statusData === 'open'
    && t.proofId === PROOF_ID && t.state.issued_proof === PROOF_ID
    && f.goalCount === expectedGoals.length && goalsMatch(t, expectedGoals)
    && noteOf(t).includes(`已回到证明（第 ${expectedStage} 步，${expectedGoals.length} 个目标待证）`)
    && t.state.proof_body_len === expectedStage
    && fastProofOf(t) !== null && fastProofOf(t).source === 'resume' && fastProofOf(t).intent === 'resume-proof' && fastProofOf(t).outcome === 'note'
}
function bodyEquals(state, body) {
  return state !== null && state !== undefined && JSON.stringify(state.proof_body) === JSON.stringify(body)
}
/* #363: a guard hit keeps the board untouched; the ONLY state write is the
 * ephemeral `proof_last_reject` `goal-mismatch` record (for a later 「为什么错」).
 * `stateSameExceptReject` proves that: both summaries with the reject/pending
 * slots nulled must be identical. */
function stateSameExceptReject(before, after) {
  if (before === null || before === undefined || after === null || after === undefined) return false
  const strip = (s) => JSON.stringify({ ...s, proof_last_reject: null, proof_pending_suggestion: null })
  return strip(before) === strip(after)
}
/* The guard's `goal-mismatch` reject record: proofId, stage, step = trigger,
 * instruction = the learner's sentence, one diagnostic naming the target mismatch. */
function guardRejectOk(turn, stage, trigger, instruction, expectedStep = null) {
  const r = turn && turn.state ? turn.state.proof_last_reject : null
  if (r === null || typeof r !== 'object') return false
  const diags = Array.isArray(r.diagnostics) ? r.diagnostics : []
  /* NL plans record step = trigger (`Or.inr`); an explicit literal `apply Or.inr`
   * records step = the literal instruction (so a later 「为什么错」 quotes it). */
  const step = expectedStep === null ? trigger : expectedStep
  return r.proofId === PROOF_ID && r.stage === stage && r.step === step
    && norm(r.instruction) === norm(instruction)
    && diags.length === 1 && diags[0].code === 'goal-mismatch'
    && String(diags[0].message).includes(`当前目标 1/2 不是 ${trigger} 要证的析取式`)
    && String(diags[0].message).includes('它属于目标 2/2')
}
/* Meta-edit fast meta shape (both in-card and composer paths): action is
 * 'meta-edit' (or 'meta-capability'), consultKind 'meta', questionKind /
 * metaEdit set. `goals` present only when N>1 (2-goal scenarios). */
function metaEditOk(p, stage, total = 2) {
  return p !== null && p !== undefined && p.outcome === 'note' && p.stage === stage
    && p.source === 'consult' && p.intent === 'question'
    && p.action === 'meta-edit' && p.consultKind === 'meta' && p.questionKind === 'meta-edit'
    && p.metaEdit === true && p.capability === undefined
    && p.candidates && p.candidates.generated === 0 && p.candidates.verified === 0 && p.candidates.closes === 0
    && p.suggestion && p.suggestion.offered === false
    && p.goals && p.goals.current === 1 && p.goals.total === total
}

/* ------------------------------------------------------------- before side */
function runBeforeChecks(R) {
  const ok = (label, condition, detail) => check(`before-${label}`, condition, detail)

  /* ---------------------------------------------------- a-multi-action */
  {
    const r = R['a-multi-action']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('a: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const inc = turnOf(r, 'incident')
      ok('a: 回到证明 opens the seeded stage-3 card (2 goals: forward →-goal 1/2, reverse ∨-goal 2/2)', openTurnOk(open, 3, GOAL_STAGE3), { note: open && noteOf(open), goals: open && L(open) && L(open).goalCount, fast: open && fastOf(open) })
      ok('a: incident sentence reaches the translator (1 translator call in the turn; instruction sent verbatim in the prompt)', turnCounts(inc, 1, 0) && inc.translatorRequests.length === 1 && inc.translatorRequests[0].userTail.includes(norm('接着证明Or.inr')) && inc.translatorRequests[0].userTail.includes(norm('intro h ，')), { counts: inc && inc.mockCounts, translatorTail: inc && inc.translatorRequests.map((q) => q.userTail) })
      ok('a: Before accepts translator\'s `intro h` → stage 4, 2 goals, proof_body = STAGE4 ("intro h" appended)', L(inc) !== null && L(inc).kind === 'goal' && L(inc).statusData === 'open' && norm(L(inc).proofIdText).includes('阶段 4') && L(inc).goalCount === 2 && goalsMatch(inc, GOAL_STAGE4) && bodyEquals(inc.state, STAGE4_BODY) && inc.state.proof_stage[PROOF_ID] === 4 && inc.newCard === true, { card: inc && L(inc) && { kind: L(inc).kind, status: L(inc).statusData, proofIdText: L(inc).proofIdText, goalCount: L(inc).goalCount }, body: inc && inc.state.proof_body, proofStage: inc && inc.state.proof_stage })
      ok('a: card note is the translator note 「本步只做了 intro h；其余…请下一步继续」 with NO goal context (no 当前目标 / 作用于当前目标 / 目标 2/2 / 没有写盘)', hasAll(noteOf(inc), ['本步只做了 intro h', '其余', '请下一步继续']) && hasNone(noteOf(inc), ['当前目标', '作用于当前目标', '目标 2/2', '没有写盘']), { note: inc && noteOf(inc) })
      ok('a: fast proof meta = accepted/translator/stage 4/attempts 1 (no goals, no partial); fast rule proof-step', fastRuleOf(inc) === 'proof-step' && fastProofOf(inc) !== null && fastProofOf(inc).outcome === 'accepted' && fastProofOf(inc).stage === 4 && fastProofOf(inc).attempts === 1 && fastProofOf(inc).source === 'translator' && fastProofOf(inc).intent === 'single-step' && fastProofOf(inc).goals === undefined && fastProofOf(inc).partial === undefined, { fast: inc && fastOf(inc) })
      ok('a: user message really carried the full incident sentence through 提交这一步; state issued_proof/last_card preserved, proof_done still 0', inc !== null && inc.via === 'card-inline-textarea + CDP-click(proof-submit)' && inc.card && inc.card.usedFallback === false && inc.card.click && inc.card.click.clicked === true && userMentions(inc, [PROOF_ID, '提交这一步', INCIDENT]) && inc.state.issued_proof === PROOF_ID && inc.state.last_card === 'proof' && inc.state.proof_done_count === 0, { via: inc && inc.via, card: inc && inc.card && { usedFallback: inc.card.usedFallback, valueAfter: inc.card.mid && inc.card.mid.valueAfter, click: inc.card.click && inc.card.click.action, clicked: inc.card.click && inc.card.click.clicked }, user: inc && inc.lastUserHay, state: inc && { issued_proof: inc.state.issued_proof, last_card: inc.state.last_card, proof_done: inc.state.proof_done_count } })
      ok('a: screenshots captured (a-open.png, a-incident.png)', shotsOk(r, ['before-a-open.png', 'before-a-incident.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('a: totals = 1 translator / 0 model (open card itself is fast)', sideCounts(r, 1, 0) && inc.newServerLog.proofTries.length === 1 && inc.newServerLog.guardLines.length === 0, { counts: r.mockCounts, proofTries: inc && inc.newServerLog.proofTries, guards: inc && inc.newServerLog.guardLines })
    }
  }

  /* ---------------------------------------------------- b-wrong-target */
  {
    const r = R['b-wrong-target']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('b: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const w = turnOf(r, 'wrong-target')
      ok('b: 回到证明 opens the seeded stage-4 card (2 goals: current = x ∈ ¬A; goal 2 = reverse → then ∨)', openTurnOk(open, 4, GOAL_STAGE4), { note: open && noteOf(open), goals: open && L(open) && L(open).goalCount })
      ok('b: literal `apply Or.inr` takes the explicit channel (0 translator), user message carries 提交这一步 + apply Or.inr', turnCounts(w, 0, 0) && w.via === 'card-inline-textarea + CDP-click(proof-submit)' && w.card && w.card.usedFallback === false && w.card.mid.valueAfter === WRONG_TARGET && w.card.mid.submitDisabled === false && w.card.click && w.card.click.clicked === true && userMentions(w, [PROOF_ID, '提交这一步', WRONG_TARGET]) && fastRuleOf(w) === 'proof-step', { counts: w && w.mockCounts, card: w && w.card && { valueAfter: w.card.mid && w.card.mid.valueAfter, usedFallback: w.card.usedFallback }, user: w && w.lastUserHay, fast: w && fastOf(w) })
      ok('b: Before = generic rejected card; kernel diagnostics include `elab-tactic-failed` (`apply` target mismatch: Or.inr gives A ∨ B)', L(w) !== null && L(w).kind === 'goal' && L(w).statusData === 'rejected' && norm(L(w).proofIdText).includes('阶段 4') && L(w).goalCount === 2 && goalsMatch(w, GOAL_STAGE4) && L(w).diagCount >= 1 && L(w).diags.some((d) => d.code === 'elab-tactic-failed') && L(w).diags.some((d) => /Or\.inr/.test(d.msg) && /A ∨ B|析取|目标不匹配/.test(d.msg)), { status: w && L(w) && L(w).statusData, diags: w && L(w) && L(w).diags.map((d) => ({ code: d.code, msg: d.msg.slice(0, 140) })) })
      ok('b: rejected card note is the generic tactic-failure note (你写的是明确 tactic…内核不接受), not a cross-goal explanation', hasAll(noteOf(w), ['你写的是明确 tactic', '内核不接受']) && hasNone(noteOf(w), ['当前目标 1/2', '目标 2/2', '不是析取式', '没有写盘', '整句都没有执行']), { note: w && noteOf(w) })
      ok('b: rejected fast meta = {outcome rejected, stage 4, intent literal-step, literal:true, source literal, attempts 0}; no guard fields', fastProofOf(w) !== null && fastProofOf(w).outcome === 'rejected' && fastProofOf(w).stage === 4 && fastProofOf(w).intent === 'literal-step' && fastProofOf(w).literal === true && fastProofOf(w).source === 'literal' && fastProofOf(w).attempts === 0 && fastProofOf(w).goalGuard === undefined, { fast: w && fastOf(w) })
      ok('b: Before wrote a rejection record + diagnostics (`proof-try` + `proof-try-rejected` logs; proof_last_reject set) while proof_body stayed STAGE4', bodyEquals(w.state, STAGE4_BODY) && w.state.proof_last_reject !== null && typeof w.state.proof_last_reject === 'object' && w.state.proof_last_reject.step === WRONG_TARGET && w.state.proof_last_reject.stage === 4 && Array.isArray(w.state.proof_last_reject.diagnostics) && w.state.proof_last_reject.diagnostics.some((d) => d.code === 'elab-tactic-failed') && w.newServerLog.proofTries.length === 1 && w.newServerLog.proofTriesRejected.length === 1 && w.newServerLog.guardLines.length === 0 && w.state.proof_done_count === 0 && w.state.issued_proof === PROOF_ID && w.state.last_card === 'proof', { body: w && w.state.proof_body, lastReject: w && w.state.proof_last_reject && { step: w.state.proof_last_reject.step, stage: w.state.proof_last_reject.stage, diags: w.state.proof_last_reject.diagnostics }, proofTries: w && w.newServerLog.proofTries, rejected: w && w.newServerLog.proofTriesRejected, guards: w && w.newServerLog.guardLines })
      ok('b: screenshots captured (b-open.png, b-orinr.png)', shotsOk(r, ['before-b-open.png', 'before-b-orinr.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('b: totals = 0 translator / 0 model', sideCounts(r, 0, 0), { counts: r.mockCounts })
    }
  }

  /* ---------------------------------------------------- c-meta-question */
  {
    const r = R['c-meta-question']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('c: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const ask = turnOf(r, 'ask-edit'); const plan = turnOf(r, 'ask-plan-edit')
      ok('c: 回到证明 opens stage-4 card (2 goals)', openTurnOk(open, 4, GOAL_STAGE4), { note: open && noteOf(open) })
      ok('c: Before `这个能改吗` = generic read-only check consult: chip 检查结果, consultKind check, note 原选择题…还差 2 个目标…证明还没闭合, does NOT answer 能改/撤销一步/重做这题', L(ask) !== null && L(ask).kind === 'goal' && L(ask).statusData === 'note' && norm(L(ask).statusText) === '检查结果' && L(ask).consultKinds.includes('check') && L(ask).diagCount === 0 && L(ask).goalCount === 2 && hasAll(noteOf(ask), ['原选择题「I.11.symdiff-4」', '还差 2 个目标', '证明还没闭合']) && hasNone(noteOf(ask), ['能改', '撤销一步', '重做这题', '当前目标 1/2', '一次只执行当前目标的一步']), { chip: ask && L(ask) && L(ask).statusText, consult: ask && L(ask) && L(ask).consultKinds, note: ask && noteOf(ask), diags: ask && L(ask) && L(ask).diagCount })
      ok('c: Before ask fast meta = consult/check/questionKind check/candidates+optional suggestion; no goal-guard/meta-edit fields', fastProofOf(ask) !== null && fastProofOf(ask).outcome === 'note' && fastProofOf(ask).stage === 4 && fastProofOf(ask).source === 'consult' && fastProofOf(ask).intent === 'question' && fastProofOf(ask).action === 'check' && fastProofOf(ask).consultKind === 'check' && fastProofOf(ask).questionKind === 'check' && fastProofOf(ask).metaEdit === undefined && fastProofOf(ask).goals === undefined && fastProofOf(ask).candidates !== undefined, { fast: ask && fastOf(ask) })
      ok('c: Before combined `接着证明Or.inr。…这个能改吗` is ALSO a generic check consult (question wins; no 能改 answer, no Or.inr goal-2 explanation); chip 检查结果', L(plan) !== null && L(plan).kind === 'goal' && L(plan).statusData === 'note' && norm(L(plan).statusText) === '检查结果' && L(plan).consultKinds.includes('check') && hasAll(noteOf(plan), ['原选择题「I.11.symdiff-4」', '还差 2 个目标', '证明还没闭合']) && hasNone(noteOf(plan), ['能改', '撤销一步', '重做这题', '目标 2/2', '当前目标 1/2', '没有写盘']), { note: plan && noteOf(plan), chip: plan && L(plan) && L(plan).statusText, fast: plan && fastOf(plan) })
      ok('c: combined ask fast meta = consult/check/questionKind check; metaEdit undefined; 0 translator / 0 model', fastProofOf(plan) !== null && fastProofOf(plan).action === 'check' && fastProofOf(plan).consultKind === 'check' && fastProofOf(plan).questionKind === 'check' && fastProofOf(plan).metaEdit === undefined && turnCounts(ask, 0, 0) && turnCounts(plan, 0, 0), { askFast: ask && fastOf(ask), planFast: plan && fastOf(plan), planCounts: plan && plan.mockCounts })
      ok('c: neither check consult writes proof_body or a rejection (body stays STAGE4, last_reject null, proof_done 0, issued_proof/last_card preserved; 0 proof-try logs)', bodyEquals(ask.state, STAGE4_BODY) && bodyEquals(plan.state, STAGE4_BODY) && ask.state.proof_last_reject === null && plan.state.proof_last_reject === null && plan.state.proof_done_count === 0 && plan.state.issued_proof === PROOF_ID && plan.state.last_card === 'proof' && ask.newServerLog.proofTries.length === 0 && plan.newServerLog.proofTries.length === 0, { askBody: ask && ask.state.proof_body, planBody: plan && plan.state.proof_body, askLastReject: ask && ask.state.proof_last_reject, planLastReject: plan && plan.state.proof_last_reject, planBodyLen: plan && plan.state.proof_body_len })
      ok('c: user messages really carried `这个能改吗` and the combined sentence through 提交这一步 (real inline input + click)', userMentions(ask, [PROOF_ID, '提交这一步', META_EDIT]) && userMentions(plan, [PROOF_ID, '提交这一步', PLAN_Q]) && ask.card && ask.card.usedFallback === false && plan.card && plan.card.usedFallback === false, { askUser: ask && ask.lastUserHay, planUser: plan && plan.lastUserHay, askCard: ask && ask.card && { valueAfter: ask.card.mid && ask.card.mid.valueAfter }, planCard: plan && plan.card && { valueAfter: plan.card.mid && plan.card.mid.valueAfter } })
      ok('c: screenshots captured (c-edit.png, c-plan-edit.png)', shotsOk(r, ['before-c-edit.png', 'before-c-plan-edit.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('c: totals = 0 translator / 0 model', sideCounts(r, 0, 0), { counts: r.mockCounts })
    }
  }

  /* ---------------------------------------------------- d-feedback */
  {
    const r = R['d-feedback']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('d: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const fb = turnOf(r, 'feedback')
      const expectedRecent = '接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗'
      const expectedSent = `反馈证明卡 bug（${PROOF_ID}，阶段 4）：[最近输入：${expectedRecent}；最后一步：intro h；结果：open；diag：0]`
      ok('d: 回到证明 opens stage-4 card (2 goals, tactic rows 4, last tactic `intro h`)', openTurnOk(open, 4, GOAL_STAGE4) && L(open).tacticRows === 4 && norm(L(open).lastTacticText).includes('intro h'), { note: open && noteOf(open), rows: open && L(open) && L(open).tacticRows, lastTactic: open && L(open) && L(open).lastTacticText })
      ok('d: typed the draft into the inline textarea WITHOUT submitting (value matches, submit stayed enabled, no send before 反馈)', fb !== null && fb.via === 'card-inline-textarea(draft only, no submit) + CDP-click(proof-feedback)' && fb.card && fb.card.ok === true && fb.card.usedFallback === false && fb.card.mid && fb.card.mid.valueAfter === expectedRecent && fb.card.mid.submitDisabled === false && fb.card.click && fb.card.click.clicked === true && fb.card.click.action === 'proof-feedback' && norm(fb.card.click.label) === '反馈', { card: fb && fb.card && { usedFallback: fb.card.usedFallback, valueAfter: fb.card.mid && fb.card.mid.valueAfter, submitDisabled: fb.card.mid && fb.card.mid.submitDisabled, click: fb.card.click && { action: fb.card.click.action, label: fb.card.click.label, clicked: fb.card.click.clicked } } })
      ok('d: 【反馈】 sent the exact Before summary `[最近输入：…；最后一步：intro h；结果：open；diag：0]` (no goal info / no partial) in the user bubble', hasAll(userHay(fb), [expectedSent]) && hasNone(userHay(fb), ['当前目标', '剩余 2 个', 'partial=1']), { expected: expectedSent, userHay: fb && fb.lastUserHay })
      ok('d: the slow-model request received the same feedback message verbatim (composer send is real)', hasAll(modelRequestText(fb), [expectedSent]) && fb.modelRequests.length === 1, { modelLastUser: fb && modelRequestText(fb).slice(0, 500) })
      ok('d: feedback turn produces no new card (slow model generic reply), state is byte-identical to before the click, 0 translator', fb.newCard === false && (fb.lastAssistant === null || fb.lastAssistant.hasFence === false) && fb.stateUnchanged === true && turnCounts(fb, 0, 1) && fb.newServerLog.proofTries.length === 0, { newCard: fb && fb.newCard, fences: fb && fb.dom.fenceCount, unchanged: fb && fb.stateUnchanged, counts: fb && fb.mockCounts })
      ok('d: screenshots captured (d-feedback.png)', shotsOk(r, ['before-d-feedback.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('d: totals = 0 translator / 1 model', sideCounts(r, 0, 1), { counts: r.mockCounts })
    }
  }

  /* ---------------------------------------------------- e-partial */
  {
    const r = R['e-partial']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('e: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const step = turnOf(r, 'partial-step'); const fb = turnOf(r, 'feedback')
      ok('e: 回到证明 opens the seeded stage-3 card (2 goals)', openTurnOk(open, 3, GOAL_STAGE3), { note: open && noteOf(open) })
      ok('e: compatible multi-action `intro h 然后先看 h 的情况` is NOT guarded: 1 translator call (no Or/And trigger), accepted → stage 4, 2 goals, body STAGE4', turnCounts(step, 1, 0) && step.translatorRequests.length === 1 && step.translatorRequests[0].userTail.includes(norm(PARTIAL_SENTENCE)) && L(step) !== null && L(step).kind === 'goal' && L(step).statusData === 'open' && norm(L(step).proofIdText).includes('阶段 4') && L(step).goalCount === 2 && goalsMatch(step, GOAL_STAGE4) && bodyEquals(step.state, STAGE4_BODY) && step.state.proof_stage[PROOF_ID] === 4 && step.newCard === true && hasNone(noteOf(step), ['没有写盘', '当前目标 1/2']), { counts: step && step.mockCounts, translatorTail: step && step.translatorRequests.map((q) => q.userTail), note: step && noteOf(step), status: step && L(step) && L(step).statusData, body: step && step.state.proof_body })
      ok('e: Before accepted note = translator note + old partial suffix 「（本步只做了其中的一步；其余请下一步继续）」; NO goal context (no 作用于当前目标 / 目标 1/2 / 后面目标)', hasAll(noteOf(step), ['先引入 h', '本步只做了其中的一步', '其余请下一步继续']) && hasNone(noteOf(step), ['作用于当前目标', '当前目标 1/2', '若它们属于后面的目标']), { note: step && noteOf(step) })
      ok('e: Before accepted fast meta = accepted/translator/stage 4/attempts 1/single-step; no goals/partial fields', fastProofOf(step) !== null && fastProofOf(step).outcome === 'accepted' && fastProofOf(step).stage === 4 && fastProofOf(step).attempts === 1 && fastProofOf(step).source === 'translator' && fastProofOf(step).intent === 'single-step' && fastProofOf(step).goals === undefined && fastProofOf(step).partial === undefined, { fast: step && fastOf(step) })
      const expectedFb = '[最近输入：intro h 然后先看 h 的情况；最后一步：intro h；结果：open；diag：0]'
      ok('e: 【反馈】 on the accepted card sends the old summary: recent = lastInput, 结果：open, diag：0, no 当前目标 / partial=1', hasAll(userHay(fb), [`反馈证明卡 bug（${PROOF_ID}，阶段 4）：${expectedFb}`]) && hasNone(userHay(fb), ['当前目标', '剩余 2 个', 'partial=1']) && hasAll(modelRequestText(fb), [expectedFb]) && fb.modelRequests.length === 1, { expected: expectedFb, userHay: fb && fb.lastUserHay, modelLastUser: fb && modelRequestText(fb).slice(0, 400) })
      ok('e: feedback turn produces no new card, state is byte-identical to before the click, 0 translator', fb.newCard === false && (fb.lastAssistant === null || fb.lastAssistant.hasFence === false) && fb.stateUnchanged === true && turnCounts(fb, 0, 1) && fb.newServerLog.proofTries.length === 0, { newCard: fb && fb.newCard, fences: fb && fb.dom.fenceCount, unchanged: fb && fb.stateUnchanged, counts: fb && fb.mockCounts })
      ok('e: screenshots captured (e-accept.png, e-feedback.png)', shotsOk(r, ['before-e-accept.png', 'before-e-feedback.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('e: totals = 1 translator / 1 model', sideCounts(r, 1, 1), { counts: r.mockCounts })
    }
  }

  /* ---------------------------------------------------- f-undo */
  {
    const r = R['f-undo']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('f: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const undo = turnOf(r, 'undo')
      ok('f: 回到证明 opens the seeded stage-4 card (2 goals)', openTurnOk(open, 4, GOAL_STAGE4), { note: open && noteOf(open) })
      ok('f: composer `撤销一步` → fast rule proof-rewind; opens stage 3 (2 goals, body = STAGE3, 3 tactic rows, last tactic `constructor`), note 已回到第 3 步', L(undo) !== null && L(undo).kind === 'goal' && L(undo).statusData === 'open' && norm(L(undo).proofIdText).includes('阶段 3') && L(undo).goalCount === 2 && goalsMatch(undo, GOAL_STAGE3) && L(undo).tacticRows === 3 && norm(L(undo).lastTacticText).includes('constructor') && bodyEquals(undo.state, STAGE3_BODY) && undo.state.proof_stage[PROOF_ID] === 3 && hasAll(noteOf(undo), ['已回到第 3 步', '截断后重新判卷']) && undo.newCard === true, { note: undo && noteOf(undo), card: undo && L(undo) && { status: L(undo).statusData, proofIdText: L(undo).proofIdText, goals: L(undo).goalCount, rows: L(undo).tacticRows, lastTactic: L(undo).lastTacticText }, body: undo && undo.state.proof_body, proofStage: undo && undo.state.proof_stage })
      ok('f: undo fast meta = {outcome open, stage 3, source rewind, intent rewind}; user bubble is exactly `撤销一步`; 0 translator / 0 model', fastRuleOf(undo) === 'proof-rewind' && fastProofOf(undo) !== null && fastProofOf(undo).outcome === 'open' && fastProofOf(undo).stage === 3 && fastProofOf(undo).source === 'rewind' && fastProofOf(undo).intent === 'rewind' && norm(undo.lastUserHay).includes('撤销一步') && turnCounts(undo, 0, 0) && undo.newServerLog.proofTries.length === 0 && undo.state.issued_proof === PROOF_ID && undo.state.last_card === 'proof' && undo.state.proof_done_count === 0, { fast: undo && fastOf(undo), user: undo && undo.lastUserHay, counts: undo && undo.mockCounts, body: undo && undo.state.proof_body })
      ok('f: screenshots captured (f-undo.png)', shotsOk(r, ['before-f-undo.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('f: totals = 0 translator / 0 model', sideCounts(r, 0, 0), { counts: r.mockCounts })
    }
  }

  /* ---------------------------------------------------- g-stage3-question */
  {
    const r = R['g-stage3-question']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('g: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const q = turnOf(r, 'incident-question')
      ok('g: 回到证明 opens the seeded stage-3 card (2 goals)', openTurnOk(open, 3, GOAL_STAGE3), { note: open && noteOf(open) })
      ok('g: Before stage-3 incident + `这个能改吗` = generic check consult (原选择题…还差 2 个目标…证明还没闭合); does NOT answer 能改 / 撤销一步 / 重做这题 / goal-2 plan', L(q) !== null && L(q).kind === 'goal' && L(q).statusData === 'note' && norm(L(q).statusText) === '检查结果' && L(q).consultKinds.includes('check') && L(q).goalCount === 2 && goalsMatch(q, GOAL_STAGE3) && hasAll(noteOf(q), ['原选择题「I.11.symdiff-4」', '还差 2 个目标', '证明还没闭合']) && hasNone(noteOf(q), ['能改', '撤销一步', '重做这题', '目标 2/2', '当前目标 1/2', '没有写盘', '整句都没有执行']), { note: q && noteOf(q), chip: q && L(q) && L(q).statusText, consult: q && L(q) && L(q).consultKinds })
      ok('g: question is read-only in Before too (0 translator / 0 model; proof_body STAGE3 unchanged, last_reject null, proof_done 0, no proof-try)', turnCounts(q, 0, 0) && bodyEquals(q.state, STAGE3_BODY) && q.state.proof_last_reject === null && q.state.proof_done_count === 0 && q.state.issued_proof === PROOF_ID && q.state.last_card === 'proof' && q.newServerLog.proofTries.length === 0, { counts: q && q.mockCounts, body: q && q.state.proof_body, lastReject: q && q.state.proof_last_reject, proofTries: q && q.newServerLog.proofTries })
      ok('g: ask fast meta = consult/check/questionKind check/metaEdit undefined; user message carries the full incident + question', fastProofOf(q) !== null && fastProofOf(q).outcome === 'note' && fastProofOf(q).stage === 3 && fastProofOf(q).source === 'consult' && fastProofOf(q).intent === 'question' && fastProofOf(q).action === 'check' && fastProofOf(q).consultKind === 'check' && fastProofOf(q).questionKind === 'check' && fastProofOf(q).metaEdit === undefined && userMentions(q, [PROOF_ID, '提交这一步', INCIDENT_Q]), { fast: q && fastOf(q), user: q && q.lastUserHay })
      ok('g: screenshots captured (g-question.png)', shotsOk(r, ['before-g-question.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('g: totals = 0 translator / 0 model', sideCounts(r, 0, 0), { counts: r.mockCounts })
    }
  }

  /* ---------------------------------------------------- h-card-undo */
  {
    const r = R['h-card-undo']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('h: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const u = turnOf(r, 'card-undo')
      ok('h: 回到证明 opens the seeded stage-4 card (2 goals)', openTurnOk(open, 4, GOAL_STAGE4), { note: open && noteOf(open), goals: open && L(open) && L(open).goalCount })
      ok('h: Before card-input `撤销一步` is NOT understood as undo — it becomes a comment note (no action cue): status note, still stage 4, 2 goals, 4 tactic rows, 0 diagnostics, no consult chip; note 这句话不像可提交的一步…没有判分、也没有改状态…当前目标：x ∈ (fun x => ¬ A x)…', L(u) !== null && L(u).kind === 'goal' && L(u).statusData === 'note' && norm(L(u).proofIdText).includes('阶段 4') && L(u).goalCount === 2 && goalsMatch(u, GOAL_STAGE4) && L(u).tacticRows === 4 && L(u).diagCount === 0 && L(u).consultKinds.length === 0 && hasAll(noteOf(u), ['这句话不像可提交的一步', '没有可执行的动作', '没有判分、也没有改状态', '当前目标：x ∈ (fun (x : α) => ¬ (A x))', '要提交步骤请写一条 tactic']) && hasNone(noteOf(u), ['已回到第', '截断后重新判卷', '撤销']), { card: u && L(u) && { kind: L(u).kind, status: L(u).statusData, proofIdText: L(u).proofIdText, goals: L(u).goalCount, rows: L(u).tacticRows, consult: L(u).consultKinds, diag: L(u).diagCount }, note: u && noteOf(u) })
      ok('h: Before state untouched by the comment note (byte-identical: body STAGE4, proof_stage empty, last_reject/pending null, last_card/last_decision unchanged); fast rule proof-step; fast meta {outcome note, stage 4, attempts 0, intent comment, source note}; 0 translator / 0 model; no proof-try', u.stateUnchanged === true && bodyEquals(u.state, STAGE4_BODY) && u.state.proof_stage[PROOF_ID] === undefined && u.state.proof_last_reject === null && u.state.proof_pending_suggestion === null && u.state.issued_proof === PROOF_ID && u.state.last_card === 'proof' && turnCounts(u, 0, 0) && u.newServerLog.proofTries.length === 0 && fastRuleOf(u) === 'proof-step' && fastProofOf(u) !== null && fastProofOf(u).outcome === 'note' && fastProofOf(u).stage === 4 && fastProofOf(u).attempts === 0 && fastProofOf(u).intent === 'comment' && fastProofOf(u).source === 'note', { unchanged: u && u.stateUnchanged, body: u && u.state.proof_body, proofStage: u && u.state.proof_stage, lastReject: u && u.state.proof_last_reject, fast: u && fastOf(u), counts: u && u.mockCounts })
      ok('h: user message really carried 提交这一步 + 撤销一步 (real card input + click)', userMentions(u, [PROOF_ID, '提交这一步', UNDO]) && u.via === 'card-inline-textarea + CDP-click(proof-submit)' && u.card && u.card.usedFallback === false && u.card.mid && u.card.mid.valueAfter === UNDO && u.card.click && u.card.click.clicked === true, { user: u && u.lastUserHay, card: u && u.card && { usedFallback: u.card.usedFallback, valueAfter: u.card.mid && u.card.mid.valueAfter, clicked: u.card.click && u.card.click.clicked } })
      ok('h: screenshots captured (h-card-undo.png)', shotsOk(r, ['before-h-card-undo.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('h: totals = 0 translator / 0 model', sideCounts(r, 0, 0), { counts: r.mockCounts })
    }
  }

  /* ---------------------------------------------------- i-meta-identity */
  {
    const r = R['i-meta-identity']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('i: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const m = turnOf(r, 'meta-identity')
      ok('i: 回到证明 opens stage-4 card (2 goals)', openTurnOk(open, 4, GOAL_STAGE4), { note: open && noteOf(open) })
      ok('i: Before #361 problem-identity meta still works at stage 4 (2 goals): chip 只读说明, consultKind meta, 0 diagnostics, stage 4 / 2 goals kept; note 是的…原选择题「I.11.symdiff-4」…正确选项：B. Aᶜ…当前证明题：symmDiff_univ…没有改证明体（仍停在第 4 步，还差 2 个目标）…也没有判分、没有调用翻译器', L(m) !== null && L(m).kind === 'goal' && L(m).statusData === 'note' && norm(L(m).statusText) === '只读说明' && L(m).consultKinds.includes('meta') && L(m).diagCount === 0 && norm(L(m).proofIdText).includes('阶段 4') && L(m).goalCount === 2 && goalsMatch(m, GOAL_STAGE4) && hasAll(noteOf(m), ['是的，这张证明卡就是由原选择题现场转出的同一道题：', '原选择题「I.11.symdiff-4」', '正确选项：B. Aᶜ', '读作 A △ univ = Aᶜ', '当前证明题：symmDiff_univ', '没有改证明体（仍停在第 4 步，还差 2 个目标）', '也没有判分、没有调用翻译器']), { chip: m && L(m) && L(m).statusText, consult: m && L(m) && L(m).consultKinds, note: m && noteOf(m) })
      ok('i: fast meta = {outcome note, stage 4, source consult, intent question, action meta, consultKind meta, questionKind meta, candidates 0/0/0, suggestion offered:false}; metaEdit undefined; goals absent in Before; 0 translator / 0 model; no proof-try/advisor', fastProofOf(m) !== null && fastProofOf(m).outcome === 'note' && fastProofOf(m).stage === 4 && fastProofOf(m).source === 'consult' && fastProofOf(m).intent === 'question' && fastProofOf(m).action === 'meta' && fastProofOf(m).consultKind === 'meta' && fastProofOf(m).questionKind === 'meta' && fastProofOf(m).metaEdit === undefined && fastProofOf(m).goals === undefined && fastProofOf(m).candidates && fastProofOf(m).candidates.generated === 0 && fastProofOf(m).candidates.verified === 0 && fastProofOf(m).candidates.closes === 0 && fastProofOf(m).suggestion && fastProofOf(m).suggestion.offered === false && turnCounts(m, 0, 0) && m.newServerLog.proofTries.length === 0 && m.newServerLog.advisors.length === 0, { fast: m && fastOf(m), counts: m && m.mockCounts, proofTries: m && m.newServerLog.proofTries, advisors: m && m.newServerLog.advisors })
      ok('i: state byte-identical (body STAGE4, proof_stage empty, last_reject/pending null, last_card/last_decision unchanged); fast rule proof-step', m.stateUnchanged === true && bodyEquals(m.state, STAGE4_BODY) && m.state.proof_stage[PROOF_ID] === undefined && m.state.proof_last_reject === null && m.state.proof_pending_suggestion === null && m.state.issued_proof === PROOF_ID && m.state.last_card === 'proof' && fastRuleOf(m) === 'proof-step', { unchanged: m && m.stateUnchanged, body: m && m.state.proof_body, proofStage: m && m.state.proof_stage, lastReject: m && m.state.proof_last_reject, rule: fastRuleOf(m) })
      ok('i: user message really carried 提交这一步 + the #361 meta question (real inline input + click); screenshots captured (i-meta.png); totals 0 translator / 0 model', userMentions(m, [PROOF_ID, '提交这一步', META_IDENTITY]) && m.via === 'card-inline-textarea + CDP-click(proof-submit)' && m.card && m.card.usedFallback === false && m.card.mid && m.card.mid.valueAfter === META_IDENTITY && m.card.click && m.card.click.clicked === true && shotsOk(r, ['before-i-meta.png']) && sideCounts(r, 0, 0), { user: m && m.lastUserHay, card: m && m.card && { usedFallback: m.card.usedFallback, valueAfter: m.card.mid && m.card.mid.valueAfter }, counts: r.mockCounts })
    }
  }
  /* ---------------------------------------------------- j-partial-mentioned */
  {
    const r = R['j-partial-mentioned']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('j: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const step = turnOf(r, 'partial-mentioned'); const fb = turnOf(r, 'feedback')
      ok('j: 回到证明 opens the seeded stage-3 card (2 goals)', openTurnOk(open, 3, GOAL_STAGE3), { note: open && noteOf(open) })
      ok('j: compatible multi-action `intro h，然后看 h 能推出什么` is NOT guarded: 1 translator call (the translator note itself says 本步只做了…其余…请下一步继续), accepted → stage 4, 2 goals, body STAGE4, proof_stage 4', turnCounts(step, 1, 0) && step.translatorRequests.length === 1 && step.translatorRequests[0].userTail.includes(norm(PARTIAL_MENTION_SENTENCE)) && L(step) !== null && L(step).kind === 'goal' && L(step).statusData === 'open' && norm(L(step).proofIdText).includes('阶段 4') && L(step).goalCount === 2 && goalsMatch(step, GOAL_STAGE4) && bodyEquals(step.state, STAGE4_BODY) && step.state.proof_stage[PROOF_ID] === 4 && step.newCard === true && step.newServerLog.guardLines.length === 0, { counts: step && step.mockCounts, translatorTail: step && step.translatorRequests.map((q) => q.userTail), note: step && noteOf(step), body: step && step.state.proof_body })
      ok('j: Before note = translator note unchanged (本步只做了 intro h；其余（看 h 能推出什么）请下一步继续。); NO goal context (no 作用于当前目标 / 当前目标 1/2 / 属于后面的目标)', hasAll(noteOf(step), ['本步只做了 intro h', '其余（看 h 能推出什么）请下一步继续']) && hasNone(noteOf(step), ['作用于当前目标', '当前目标 1/2', '属于后面的目标']), { note: step && noteOf(step) })
      ok('j: Before accepted fast meta = accepted/translator/stage 4/attempts 1/single-step; no goals/partial fields', fastProofOf(step) !== null && fastProofOf(step).outcome === 'accepted' && fastProofOf(step).stage === 4 && fastProofOf(step).attempts === 1 && fastProofOf(step).source === 'translator' && fastProofOf(step).intent === 'single-step' && fastProofOf(step).goals === undefined && fastProofOf(step).partial === undefined, { fast: step && fastOf(step) })
      const expectedFb = '[最近输入：intro h，然后看 h 能推出什么；最后一步：intro h；结果：open；diag：0]'
      ok('j: 【反馈】 on the accepted card sends the old summary: recent = lastInput, 结果：open, diag：0, no 当前目标 / partial=1', hasAll(userHay(fb), [`反馈证明卡 bug（${PROOF_ID}，阶段 4）：${expectedFb}`]) && hasNone(userHay(fb), ['当前目标', '剩余 2 个', 'partial=1']) && hasAll(modelRequestText(fb), [expectedFb]) && fb.modelRequests.length === 1, { expected: expectedFb, userHay: fb && fb.lastUserHay, modelLastUser: fb && modelRequestText(fb).slice(0, 400) })
      ok('j: feedback turn produces no new card, state is byte-identical to before the click, 0 translator', fb.newCard === false && (fb.lastAssistant === null || fb.lastAssistant.hasFence === false) && fb.stateUnchanged === true && turnCounts(fb, 0, 1) && fb.newServerLog.proofTries.length === 0, { newCard: fb && fb.newCard, fences: fb && fb.dom.fenceCount, unchanged: fb && fb.stateUnchanged, counts: fb && fb.mockCounts })
      ok('j: screenshots captured (j-accept.png, j-feedback.png)', shotsOk(r, ['before-j-accept.png', 'before-j-feedback.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('j: totals = 1 translator / 1 model', sideCounts(r, 1, 1), { counts: r.mockCounts })
    }
  }
}

/* ------------------------------------------------------------- after side */
function runAfterChecks(R) {
  const ok = (label, condition, detail) => check(`after-${label}`, condition, detail)

  /* ---------------------------------------------------- a-multi-action */
  {
    const r = R['a-multi-action']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('a: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const inc = turnOf(r, 'incident')
      ok('a: 回到证明 opens the seeded stage-3 card (2 goals)', openTurnOk(open, 3, GOAL_STAGE3), { note: open && noteOf(open), goals: open && L(open) && L(open).goalCount })
      ok('a: cross-goal guard fires BEFORE translation: 0 translator / 0 model in the turn and in the scenario; proof-goal-guard logged; no proof-try/proof-translate', turnCounts(inc, 0, 0) && sideCounts(r, 0, 0) && inc.newServerLog.proofTries.length === 0 && inc.newServerLog.guardLines.length === 1 && inc.newServerLog.guardLines.some((line) => /Or\.inr/.test(line) && /current=1\/2/.test(line) && /other=2/.test(line) && /stage=3/.test(line)), { counts: inc && inc.mockCounts, proofTries: inc && inc.newServerLog.proofTries, guards: inc && inc.newServerLog.guardLines, totals: r.mockCounts })
      ok('a: board NOT written — stage stays 3, proof_body = STAGE3, proof_stage proof_done history last_decision issued_proof last_card unchanged (stateSameExceptReject); the ONLY state write is the ephemeral goal-mismatch reject {proofId, stage 3, step Or.inr, instruction=incident, diag 当前目标 1/2 不是 Or.inr 要证的析取式；它属于目标 2/2} (no pending suggestion)', inc.stateUnchanged === false && bodyEquals(inc.state, STAGE3_BODY) && inc.state.proof_stage[PROOF_ID] === undefined && JSON.stringify(inc.state.proof_stage) === JSON.stringify(inc.stateBefore.proof_stage) && JSON.stringify(inc.state.proof_done) === JSON.stringify(inc.stateBefore.proof_done) && JSON.stringify(inc.state.history) === JSON.stringify(inc.stateBefore.history) && JSON.stringify(inc.state.last_decision) === JSON.stringify(inc.stateBefore.last_decision) && inc.state.issued_proof === PROOF_ID && inc.state.last_card === 'proof' && inc.state.proof_done_count === 0 && inc.state.proof_pending_suggestion === null && stateSameExceptReject(inc.stateBefore, inc.state) && guardRejectOk(inc, 3, 'Or.inr', INCIDENT), { unchanged: inc && inc.stateUnchanged, body: inc && inc.state.proof_body, proofStage: inc && inc.state.proof_stage, beforeStage: inc && inc.stateBefore && inc.stateBefore.proof_stage, lastReject: inc && inc.state.proof_last_reject, rejectOk: inc && guardRejectOk(inc, 3, 'Or.inr', INCIDENT), lastDecision: inc && inc.state.last_decision, beforeDecision: inc && inc.stateBefore && inc.stateBefore.last_decision })
      ok('a: read-only note card (status note, chip 只读说明, consultKind meta, 0 diagnostics, still stage 3, still 2 goals: forward →-goal 1/2 + reverse ∨-goal 2/2)', L(inc) !== null && L(inc).kind === 'goal' && L(inc).statusData === 'note' && norm(L(inc).statusText) === '只读说明' && L(inc).consultKinds.includes('meta') && L(inc).diagCount === 0 && L(inc).tacticRows === 3 && norm(L(inc).proofIdText).includes('阶段 3') && L(inc).goalCount === 2 && goalsMatch(inc, GOAL_STAGE3) && inc.newCard === true && inc.card && inc.card.usedFallback === false && inc.card.mid && inc.card.mid.valueAfter === INCIDENT && inc.card.click && inc.card.click.clicked === true, { card: inc && L(inc) && { kind: L(inc).kind, status: L(inc).statusData, chip: L(inc).statusText, consult: L(inc).consultKinds, diag: L(inc).diagCount, rows: L(inc).tacticRows, proofIdText: L(inc).proofIdText, goals: L(inc).goalCount }, input: inc && inc.card && { usedFallback: inc.card.usedFallback, valueAfter: inc.card.mid && inc.card.mid.valueAfter, click: inc.card.click && inc.card.click.clicked } })
      ok('a: note explains 没有写盘 / 停在第 3 步 / 剩余 2 个目标 / 当前目标 1/2 不是析取式, Or.inr belongs to 目标 2/2 (先 intro 后才是析取式), 整句都没有执行, 撤销一步/改成当前目标的一步, no auto cross-goal execution; does NOT say 请下一步继续', hasAll(noteOf(inc), ['没有写盘', '证明还停在第 3 步', '剩余 2 个目标', '当前目标 1/2', '不是析取式', 'Or.inr', '目标 2/2', '先 intro 后才是析取式', '这句里的 intro', '整句都没有执行', '撤销一步', '跨目标的多步计划不会自动执行']) && hasNone(noteOf(inc), ['请下一步继续', '本步只做了']), { note: inc && noteOf(inc) })
      ok('a: fast proof meta = {outcome note, stage 3, source goal-guard, intent cross-goal, attempts 0, goals:{current:1,total:2}, otherGoal:2}; fast rule proof-step', fastRuleOf(inc) === 'proof-step' && fastProofOf(inc) !== null && fastProofOf(inc).outcome === 'note' && fastProofOf(inc).stage === 3 && fastProofOf(inc).source === 'goal-guard' && fastProofOf(inc).intent === 'cross-goal' && fastProofOf(inc).attempts === 0 && fastProofOf(inc).goals && fastProofOf(inc).goals.current === 1 && fastProofOf(inc).goals.total === 2 && fastProofOf(inc).otherGoal === 2, { fast: inc && fastOf(inc) })
      ok('a: user message really carried the full incident sentence through 提交这一步; issued_proof/last_card/proof_done preserved', userMentions(inc, [PROOF_ID, '提交这一步', INCIDENT]) && inc.via === 'card-inline-textarea + CDP-click(proof-submit)' && inc.state.issued_proof === PROOF_ID && inc.state.last_card === 'proof' && inc.state.proof_done_count === 0, { user: inc && inc.lastUserHay, via: inc && inc.via })
      ok('a: screenshots captured (a-open.png, a-incident.png)', shotsOk(r, ['after-a-open.png', 'after-a-incident.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('a: totals = 0 translator / 0 model', sideCounts(r, 0, 0), { counts: r.mockCounts })
    }
  }

  /* ---------------------------------------------------- b-wrong-target */
  {
    const r = R['b-wrong-target']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('b: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const w = turnOf(r, 'wrong-target')
      ok('b: 回到证明 opens the seeded stage-4 card (2 goals: current = x ∈ ¬A; goal 2 = reverse → then ∨)', openTurnOk(open, 4, GOAL_STAGE4), { note: open && noteOf(open), goals: open && L(open) && L(open).goalCount })
      ok('b: literal `apply Or.inr` is caught by the cross-goal guard (fast source goal-guard, 0 translator, 0 proof-try/proof-try-rejected); user message carries 提交这一步 + apply Or.inr', turnCounts(w, 0, 0) && w.card && w.card.usedFallback === false && w.card.mid.valueAfter === WRONG_TARGET && w.card.mid.submitDisabled === false && w.card.click && w.card.click.clicked === true && userMentions(w, [PROOF_ID, '提交这一步', WRONG_TARGET]) && fastRuleOf(w) === 'proof-step' && fastProofOf(w) !== null && fastProofOf(w).source === 'goal-guard' && fastProofOf(w).attempts === 0 && w.newServerLog.proofTries.length === 0 && w.newServerLog.proofTriesRejected.length === 0 && w.newServerLog.guardLines.length === 1 && w.newServerLog.guardLines.some((line) => /Or\.inr/.test(line) && /current=1\/2/.test(line) && /other=2/.test(line) && /stage=4/.test(line)), { counts: w && w.mockCounts, card: w && w.card && { valueAfter: w.card.mid && w.card.mid.valueAfter, usedFallback: w.card.usedFallback }, fast: w && fastOf(w), proofTries: w && w.newServerLog.proofTries, guards: w && w.newServerLog.guardLines, user: w && w.lastUserHay })
      ok('b: board NOT written — proof_body STAGE4, proof_stage proof_done history last_decision issued_proof last_card unchanged (stateSameExceptReject); the ONLY state write is the ephemeral goal-mismatch reject {proofId, stage 4, step=apply Or.inr, instruction=`apply Or.inr`, diag 当前目标 1/2 不是 Or.inr 要证的析取式；它属于目标 2/2}; no pending suggestion, no proof-try/proof-try-rejected, no kernel grading', w.stateUnchanged === false && bodyEquals(w.state, STAGE4_BODY) && w.state.proof_stage[PROOF_ID] === undefined && JSON.stringify(w.state.proof_stage) === JSON.stringify(w.stateBefore.proof_stage) && JSON.stringify(w.state.proof_done) === JSON.stringify(w.stateBefore.proof_done) && JSON.stringify(w.state.history) === JSON.stringify(w.stateBefore.history) && JSON.stringify(w.state.last_decision) === JSON.stringify(w.stateBefore.last_decision) && w.state.issued_proof === PROOF_ID && w.state.last_card === 'proof' && w.state.proof_done_count === 0 && w.state.proof_pending_suggestion === null && stateSameExceptReject(w.stateBefore, w.state) && guardRejectOk(w, 4, 'Or.inr', WRONG_TARGET, WRONG_TARGET), { unchanged: w && w.stateUnchanged, body: w && w.state.proof_body, lastReject: w && w.state.proof_last_reject, rejectOk: w && guardRejectOk(w, 4, 'Or.inr', WRONG_TARGET, WRONG_TARGET), pending: w && w.state.proof_pending_suggestion, proofStage: w && w.state.proof_stage, beforeStage: w && w.stateBefore && w.stateBefore.proof_stage, lastDecision: w && w.state.last_decision })
      ok('b: read-only note card (status note, chip 只读说明, consultKind meta, 0 diagnostics — NOT a rejected card), still stage 4, 2 goals, 4 tactic rows', L(w) !== null && L(w).kind === 'goal' && L(w).statusData === 'note' && norm(L(w).statusText) === '只读说明' && L(w).consultKinds.includes('meta') && L(w).diagCount === 0 && norm(L(w).proofIdText).includes('阶段 4') && L(w).goalCount === 2 && goalsMatch(w, GOAL_STAGE4) && L(w).tacticRows === 4 && w.newCard === true, { card: w && L(w) && { kind: L(w).kind, status: L(w).statusData, chip: L(w).statusText, consult: L(w).consultKinds, diag: L(w).diagCount, proofIdText: L(w).proofIdText, goals: L(w).goalCount, rows: L(w).tacticRows } })
      ok('b: note explains 没有写盘 / 停在第 4 步 / 剩余 2 个目标 / 当前目标 1/2 (x ∈ (fun x => ¬ (A x))) 不是析取式, Or.inr 属于目标 2/2 (先 intro 后才是析取式), 撤销一步; NOT generic rejected text (no 你写的是明确 tactic / 内核不接受 / elab-tactic-failed)', hasAll(noteOf(w), ['没有写盘', '证明还停在第 4 步', '剩余 2 个目标', '当前目标 1/2', 'x ∈ (fun (x : α) => ¬ (A x))', '不是析取式', 'Or.inr', '目标 2/2', '先 intro 后才是析取式', '撤销一步']) && hasNone(noteOf(w), ['你写的是明确 tactic', '内核不接受', '按诊断改一下', '请下一步继续']), { note: w && noteOf(w) })
      ok('b: fast proof meta = {outcome note, stage 4, source goal-guard, intent cross-goal, attempts 0, goals:{current:1,total:2}, otherGoal:2}; no literal/rejected outcome', fastProofOf(w) !== null && fastProofOf(w).outcome === 'note' && fastProofOf(w).stage === 4 && fastProofOf(w).source === 'goal-guard' && fastProofOf(w).intent === 'cross-goal' && fastProofOf(w).attempts === 0 && fastProofOf(w).goals && fastProofOf(w).goals.current === 1 && fastProofOf(w).goals.total === 2 && fastProofOf(w).otherGoal === 2 && fastProofOf(w).literal === undefined, { fast: w && fastOf(w) })
      ok('b: screenshots captured (b-open.png, b-orinr.png)', shotsOk(r, ['after-b-open.png', 'after-b-orinr.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('b: totals = 0 translator / 0 model', sideCounts(r, 0, 0), { counts: r.mockCounts })
    }
  }

  /* ---------------------------------------------------- c-meta-question */
  {
    const r = R['c-meta-question']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('c: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const ask = turnOf(r, 'ask-edit'); const plan = turnOf(r, 'ask-plan-edit')
      ok('c: 回到证明 opens stage-4 card (2 goals)', openTurnOk(open, 4, GOAL_STAGE4), { note: open && noteOf(open) })
      ok('c: After `这个能改吗` = read-only meta-edit answer: chip 只读说明, consultKind meta, 0 diagnostics, still stage 4 / 2 goals; 能改 + 停在第 4 步 + 当前目标 1/2 + 撤销一步→第 3 步 + 重做这题 + 一次只执行当前目标的一步 + 没有写盘', L(ask) !== null && L(ask).kind === 'goal' && L(ask).statusData === 'note' && norm(L(ask).statusText) === '只读说明' && L(ask).consultKinds.includes('meta') && L(ask).diagCount === 0 && norm(L(ask).proofIdText).includes('阶段 4') && L(ask).goalCount === 2 && goalsMatch(ask, GOAL_STAGE4) && hasAll(noteOf(ask), ['能改', '证明现在停在第 4 步', '当前目标 1/2', 'x ∈ (fun (x : α) => ¬ (A x))', '撤销一步', '回到第 3 步', '重做这题', '一次只执行当前目标的一步', '跨目标的多步计划不会自动执行', '没有写盘']) && hasNone(noteOf(ask), ['还差 2 个目标', '证明还没闭合', '请下一步继续']), { chip: ask && L(ask) && L(ask).statusText, consult: ask && L(ask) && L(ask).consultKinds, note: ask && noteOf(ask) })
      ok('c: ask fast meta = {outcome note, stage 4, source consult, intent question, action meta-edit, consultKind meta, questionKind meta-edit, metaEdit:true, goals:{current:1,total:2}, candidates 0/0/0, suggestion offered:false}; no provider/kernel call on the meta answer', fastProofOf(ask) !== null && fastProofOf(ask).outcome === 'note' && fastProofOf(ask).stage === 4 && fastProofOf(ask).source === 'consult' && fastProofOf(ask).intent === 'question' && fastProofOf(ask).action === 'meta-edit' && fastProofOf(ask).consultKind === 'meta' && fastProofOf(ask).questionKind === 'meta-edit' && fastProofOf(ask).metaEdit === true && fastProofOf(ask).goals && fastProofOf(ask).goals.current === 1 && fastProofOf(ask).goals.total === 2 && fastProofOf(ask).candidates && fastProofOf(ask).candidates.generated === 0 && fastProofOf(ask).candidates.verified === 0 && fastProofOf(ask).candidates.closes === 0 && fastProofOf(ask).suggestion && fastProofOf(ask).suggestion.offered === false && ask.newServerLog.advisors.length === 0 && turnCounts(ask, 0, 0), { fast: ask && fastOf(ask), advisors: ask && ask.newServerLog.advisors, counts: ask && ask.mockCounts })
      ok('c: state unchanged by `这个能改吗` (byte-identical: proof_body STAGE4, proof_stage empty, last_reject/pending null, no proof-try)', ask.stateUnchanged === true && bodyEquals(ask.state, STAGE4_BODY) && ask.state.proof_stage[PROOF_ID] === undefined && ask.state.proof_last_reject === null && ask.state.proof_pending_suggestion === null && ask.newServerLog.proofTries.length === 0 && ask.newServerLog.advisors.length === 0, { unchanged: ask && ask.stateUnchanged, body: ask && ask.state.proof_body, proofStage: ask && ask.state.proof_stage, lastReject: ask && ask.state.proof_last_reject, pending: ask && ask.state.proof_pending_suggestion, proofTries: ask && ask.newServerLog.proofTries, advisors: ask && ask.newServerLog.advisors })
      ok('c: combined `接着证明Or.inr。…这个能改吗` = read-only meta-edit: 能改 + 当前目标 1/2 + 撤销一步 + 没有写盘; the Or.inr plan belongs to 目标 2/2 (先 intro 后才是析取式), not 当前目标 1/2; no 还差 2 个目标 generic check text', L(plan) !== null && L(plan).kind === 'goal' && L(plan).statusData === 'note' && norm(L(plan).statusText) === '只读说明' && L(plan).consultKinds.includes('meta') && L(plan).diagCount === 0 && L(plan).goalCount === 2 && goalsMatch(plan, GOAL_STAGE4) && hasAll(noteOf(plan), ['能改', '证明现在停在第 4 步', '当前目标 1/2', 'Or.inr', '目标 2/2', '先 intro 后才是析取式', '撤销一步', '重做这题', '没有写盘']) && hasNone(noteOf(plan), ['还差 2 个目标', '证明还没闭合', '请下一步继续']), { chip: plan && L(plan) && L(plan).statusText, note: plan && noteOf(plan), fast: plan && fastOf(plan) })
      ok('c: combined fast meta = meta-edit metaEdit:true + goals; 0 translator / 0 model; state byte-identical to before it (no write, no proof-try/advisor)', fastProofOf(plan) !== null && fastProofOf(plan).outcome === 'note' && fastProofOf(plan).stage === 4 && fastProofOf(plan).source === 'consult' && fastProofOf(plan).action === 'meta-edit' && fastProofOf(plan).consultKind === 'meta' && fastProofOf(plan).questionKind === 'meta-edit' && fastProofOf(plan).metaEdit === true && fastProofOf(plan).goals && fastProofOf(plan).goals.current === 1 && fastProofOf(plan).goals.total === 2 && plan.stateUnchanged === true && bodyEquals(plan.state, STAGE4_BODY) && plan.state.proof_last_reject === null && plan.state.proof_pending_suggestion === null && turnCounts(plan, 0, 0) && plan.newServerLog.proofTries.length === 0 && plan.newServerLog.advisors.length === 0, { fast: plan && fastOf(plan), unchanged: plan && plan.stateUnchanged, body: plan && plan.state.proof_body, proofTries: plan && plan.newServerLog.proofTries, advisors: plan && plan.newServerLog.advisors, counts: plan && plan.mockCounts })
      ok('c: user messages really carried `这个能改吗` and the combined sentence through 提交这一步 (real inline input + click)', userMentions(ask, [PROOF_ID, '提交这一步', META_EDIT]) && userMentions(plan, [PROOF_ID, '提交这一步', PLAN_Q]) && ask.card && ask.card.usedFallback === false && plan.card && plan.card.usedFallback === false && ask.card.click && ask.card.click.clicked === true && plan.card.click && plan.card.click.clicked === true, { askUser: ask && ask.lastUserHay, planUser: plan && plan.lastUserHay, askCard: ask && ask.card && { usedFallback: ask.card.usedFallback, valueAfter: ask.card.mid && ask.card.mid.valueAfter }, planCard: plan && plan.card && { usedFallback: plan.card.usedFallback, valueAfter: plan.card.mid && plan.card.mid.valueAfter } })
      ok('c: screenshots captured (c-edit.png, c-plan-edit.png)', shotsOk(r, ['after-c-edit.png', 'after-c-plan-edit.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('c: totals = 0 translator / 0 model', sideCounts(r, 0, 0), { counts: r.mockCounts })
    }
  }

  /* ---------------------------------------------------- d-feedback */
  {
    const r = R['d-feedback']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('d: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const fb = turnOf(r, 'feedback')
      const expectedRecent = '接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗'
      const expectedSent = `反馈证明卡 bug（${PROOF_ID}，阶段 4）：[最近输入：${expectedRecent}；最后一步：intro h；结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0]`
      ok('d: 回到证明 opens stage-4 card (2 goals, tactic rows 4, last tactic `intro h`)', openTurnOk(open, 4, GOAL_STAGE4) && L(open).tacticRows === 4 && norm(L(open).lastTacticText).includes('intro h'), { note: open && noteOf(open), rows: open && L(open) && L(open).tacticRows, lastTactic: open && L(open) && L(open).lastTacticText })
      ok('d: typed the draft into the inline textarea WITHOUT submitting (value matches, submit stayed enabled, no send before 反馈)', fb !== null && fb.via === 'card-inline-textarea(draft only, no submit) + CDP-click(proof-feedback)' && fb.card && fb.card.ok === true && fb.card.usedFallback === false && fb.card.mid && fb.card.mid.valueAfter === expectedRecent && fb.card.mid.submitDisabled === false && fb.card.click && fb.card.click.clicked === true && fb.card.click.action === 'proof-feedback' && norm(fb.card.click.label) === '反馈', { card: fb && fb.card && { usedFallback: fb.card.usedFallback, valueAfter: fb.card.mid && fb.card.mid.valueAfter, submitDisabled: fb.card.mid && fb.card.mid.submitDisabled, click: fb.card.click && { action: fb.card.click.action, label: fb.card.click.label, clicked: fb.card.click.clicked } } })
      ok('d: 【反馈】 sends `结果：open（阶段 4，当前目标 1/2，剩余 2 个）` (with 最近输入 draft + 最后一步 intro h + diag：0) and NO partial=1 on a seeded card', hasAll(userHay(fb), [expectedSent]) && hasNone(userHay(fb), ['partial=1']), { expected: expectedSent, userHay: fb && fb.lastUserHay })
      ok('d: the slow-model request received the same feedback message verbatim (composer send is real)', hasAll(modelRequestText(fb), [expectedSent]) && fb.modelRequests.length === 1, { modelLastUser: fb && modelRequestText(fb).slice(0, 500) })
      ok('d: feedback turn produces no new card (slow model generic reply), state is byte-identical to before the click, 0 translator', fb.newCard === false && (fb.lastAssistant === null || fb.lastAssistant.hasFence === false) && fb.stateUnchanged === true && turnCounts(fb, 0, 1) && fb.newServerLog.proofTries.length === 0, { newCard: fb && fb.newCard, fences: fb && fb.dom.fenceCount, unchanged: fb && fb.stateUnchanged, counts: fb && fb.mockCounts })
      ok('d: screenshots captured (d-feedback.png)', shotsOk(r, ['after-d-feedback.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('d: totals = 0 translator / 1 model', sideCounts(r, 0, 1), { counts: r.mockCounts })
    }
  }

  /* ---------------------------------------------------- e-partial */
  {
    const r = R['e-partial']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('e: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const step = turnOf(r, 'partial-step'); const fb = turnOf(r, 'feedback')
      ok('e: 回到证明 opens the seeded stage-3 card (2 goals)', openTurnOk(open, 3, GOAL_STAGE3), { note: open && noteOf(open) })
      ok('e: compatible multi-action `intro h 然后先看 h 的情况` is NOT guarded (no Or/And trigger): 1 translator call, accepted → stage 4, 2 goals, body STAGE4, proof_stage 4', turnCounts(step, 1, 0) && step.translatorRequests.length === 1 && step.translatorRequests[0].userTail.includes(norm(PARTIAL_SENTENCE)) && L(step) !== null && L(step).kind === 'goal' && L(step).statusData === 'open' && norm(L(step).proofIdText).includes('阶段 4') && L(step).goalCount === 2 && goalsMatch(step, GOAL_STAGE4) && bodyEquals(step.state, STAGE4_BODY) && step.state.proof_stage[PROOF_ID] === 4 && step.newCard === true && step.newServerLog.guardLines.length === 0 && hasNone(noteOf(step), ['没有写盘']), { counts: step && step.mockCounts, translatorTail: step && step.translatorRequests.map((q) => q.userTail), note: step && noteOf(step), status: step && L(step) && L(step).statusData, body: step && step.state.proof_body, guards: step && step.newServerLog.guardLines })
      ok('e: accepted note = translator note + partial suffix with goal context: 本步只做了其中的一步, 作用于当前目标 1/2, 其余请下一步继续, 若它们属于后面的目标，需先完成当前目标 1/2', hasAll(noteOf(step), ['先引入 h', '本步只做了其中的一步', '作用于当前目标 1/2', '其余请下一步继续', '若它们属于后面的目标，需先完成当前目标 1/2']) && hasNone(noteOf(step), ['请下一步继续）', '其余请下一步继续）']), { note: step && noteOf(step) })
      ok('e: accepted fast meta = {outcome accepted, stage 4, attempts 1, source translator, intent single-step, partial:true, goals:{current:1,total:2}} — proof-goal-guard NOT logged', fastProofOf(step) !== null && fastProofOf(step).outcome === 'accepted' && fastProofOf(step).stage === 4 && fastProofOf(step).attempts === 1 && fastProofOf(step).source === 'translator' && fastProofOf(step).intent === 'single-step' && fastProofOf(step).partial === true && fastProofOf(step).goals && fastProofOf(step).goals.current === 1 && fastProofOf(step).goals.total === 2 && step.newServerLog.guardLines.length === 0, { fast: step && fastOf(step), guards: step && step.newServerLog.guardLines })
      const expectedFb = '[最近输入：intro h 然后先看 h 的情况；最后一步：intro h；结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0；partial=1]'
      ok('e: 【反馈】 on the accepted partial card sends 结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0；partial=1 (recent = lastInput, last step intro h)', hasAll(userHay(fb), [`反馈证明卡 bug（${PROOF_ID}，阶段 4）：${expectedFb}`]) && hasAll(modelRequestText(fb), [expectedFb]) && fb.modelRequests.length === 1, { expected: expectedFb, userHay: fb && fb.lastUserHay, modelLastUser: fb && modelRequestText(fb).slice(0, 400) })
      ok('e: feedback turn produces no new card, state is byte-identical to before the click, 0 translator', fb.newCard === false && (fb.lastAssistant === null || fb.lastAssistant.hasFence === false) && fb.stateUnchanged === true && turnCounts(fb, 0, 1) && fb.newServerLog.proofTries.length === 0, { newCard: fb && fb.newCard, fences: fb && fb.dom.fenceCount, unchanged: fb && fb.stateUnchanged, counts: fb && fb.mockCounts })
      ok('e: screenshots captured (e-accept.png, e-feedback.png)', shotsOk(r, ['after-e-accept.png', 'after-e-feedback.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('e: totals = 1 translator / 1 model', sideCounts(r, 1, 1), { counts: r.mockCounts })
    }
  }

  /* ---------------------------------------------------- f-undo */
  {
    const r = R['f-undo']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('f: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const undo = turnOf(r, 'undo')
      ok('f: 回到证明 opens the seeded stage-4 card (2 goals)', openTurnOk(open, 4, GOAL_STAGE4), { note: open && noteOf(open) })
      ok('f: composer `撤销一步` → fast rule proof-rewind; opens stage 3 (2 goals, body = STAGE3, 3 tactic rows, last tactic `constructor`), note 已回到第 3 步', L(undo) !== null && L(undo).kind === 'goal' && L(undo).statusData === 'open' && norm(L(undo).proofIdText).includes('阶段 3') && L(undo).goalCount === 2 && goalsMatch(undo, GOAL_STAGE3) && L(undo).tacticRows === 3 && norm(L(undo).lastTacticText).includes('constructor') && bodyEquals(undo.state, STAGE3_BODY) && undo.state.proof_stage[PROOF_ID] === 3 && hasAll(noteOf(undo), ['已回到第 3 步', '截断后重新判卷']) && undo.newCard === true, { note: undo && noteOf(undo), card: undo && L(undo) && { status: L(undo).statusData, proofIdText: L(undo).proofIdText, goals: L(undo).goalCount, rows: L(undo).tacticRows, lastTactic: L(undo).lastTacticText }, body: undo && undo.state.proof_body, proofStage: undo && undo.state.proof_stage })
      ok('f: undo fast meta = {outcome open, stage 3, source rewind, intent rewind}; user bubble is exactly `撤销一步`; 0 translator / 0 model', fastRuleOf(undo) === 'proof-rewind' && fastProofOf(undo) !== null && fastProofOf(undo).outcome === 'open' && fastProofOf(undo).stage === 3 && fastProofOf(undo).source === 'rewind' && fastProofOf(undo).intent === 'rewind' && norm(undo.lastUserHay).includes('撤销一步') && turnCounts(undo, 0, 0) && undo.newServerLog.proofTries.length === 0 && undo.state.issued_proof === PROOF_ID && undo.state.last_card === 'proof' && undo.state.proof_done_count === 0, { fast: undo && fastOf(undo), user: undo && undo.lastUserHay, counts: undo && undo.mockCounts, body: undo && undo.state.proof_body })
      ok('f: screenshots captured (f-undo.png)', shotsOk(r, ['after-f-undo.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('f: totals = 0 translator / 0 model', sideCounts(r, 0, 0), { counts: r.mockCounts })
    }
  }

  /* ---------------------------------------------------- g-stage3-question */
  {
    const r = R['g-stage3-question']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('g: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const q = turnOf(r, 'incident-question')
      ok('g: 回到证明 opens the seeded stage-3 card (2 goals)', openTurnOk(open, 3, GOAL_STAGE3), { note: open && noteOf(open) })
      ok('g: stage-3 incident + `这个能改吗` = read-only meta-edit (0 translator / 0 model, 0 proof-try, 0 advisor): 能改 + 停在第 3 步 + 当前目标 1/2 + 撤销一步→第 2 步 + 重做这题 + 没有写盘', turnCounts(q, 0, 0) && q.newServerLog.proofTries.length === 0 && q.newServerLog.advisors.length === 0 && fastRuleOf(q) === 'proof-step' && fastProofOf(q) !== null && fastProofOf(q).outcome === 'note' && fastProofOf(q).stage === 3 && fastProofOf(q).source === 'consult' && fastProofOf(q).action === 'meta-edit' && fastProofOf(q).consultKind === 'meta' && fastProofOf(q).questionKind === 'meta-edit' && fastProofOf(q).metaEdit === true && fastProofOf(q).goals && fastProofOf(q).goals.current === 1 && fastProofOf(q).goals.total === 2 && L(q) !== null && L(q).kind === 'goal' && L(q).statusData === 'note' && norm(L(q).statusText) === '只读说明' && L(q).consultKinds.includes('meta') && L(q).diagCount === 0 && L(q).goalCount === 2 && goalsMatch(q, GOAL_STAGE3) && hasAll(noteOf(q), ['能改', '证明现在停在第 3 步', '当前目标 1/2', 'x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x)))) → x ∈ (fun (x : α) => ¬ (A x))', '撤销一步', '回到第 2 步', '重做这题', '没有写盘']), { fast: q && fastOf(q), chip: q && L(q) && L(q).statusText, note: q && noteOf(q), counts: q && q.mockCounts })
      ok('g: the Or.inr plan in the same sentence is reported as 目标 2/2 — not 当前目标 1/2\'s next step (先 intro 后才是析取式); no 请下一步继续 / 还差 2 个目标 / 证明还没闭合', hasAll(noteOf(q), ['Or.inr', '目标 2/2', '先 intro 后才是析取式', '不是当前目标 1/2']) && hasNone(noteOf(q), ['请下一步继续', '还差 2 个目标', '证明还没闭合']), { note: q && noteOf(q) })
      ok('g: state byte-identical to before the submit (stage stays 3, proof_body STAGE3, proof_stage empty, no last_reject/pending; no 整句执行 / no write)', q.stateUnchanged === true && bodyEquals(q.state, STAGE3_BODY) && q.state.proof_stage[PROOF_ID] === undefined && q.state.proof_last_reject === null && q.state.proof_pending_suggestion === null && q.state.issued_proof === PROOF_ID && q.state.last_card === 'proof' && q.state.proof_done_count === 0, { unchanged: q && q.stateUnchanged, body: q && q.state.proof_body, proofStage: q && q.state.proof_stage, lastReject: q && q.state.proof_last_reject, pending: q && q.state.proof_pending_suggestion })
      ok('g: user message really carried the full incident sentence + 这个能改吗 through 提交这一步 (real inline input + click)', userMentions(q, [PROOF_ID, '提交这一步', INCIDENT_Q]) && q.via === 'card-inline-textarea + CDP-click(proof-submit)' && q.card && q.card.usedFallback === false && q.card.mid && q.card.mid.valueAfter === INCIDENT_Q && q.card.click && q.card.click.clicked === true, { user: q && q.lastUserHay, card: q && q.card && { usedFallback: q.card.usedFallback, valueAfter: q.card.mid && q.card.mid.valueAfter, click: q.card.click && q.card.click.clicked } })
      ok('g: screenshots captured (g-question.png)', shotsOk(r, ['after-g-question.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('g: totals = 0 translator / 0 model', sideCounts(r, 0, 0), { counts: r.mockCounts })
    }
  }

  /* ---------------------------------------------------- h-card-undo */
  {
    const r = R['h-card-undo']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('h: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const u = turnOf(r, 'card-undo')
      ok('h: 回到证明 opens the seeded stage-4 card (2 goals)', openTurnOk(open, 4, GOAL_STAGE4), { note: open && noteOf(open), goals: open && L(open) && L(open).goalCount })
      ok('h: After card-input `撤销一步` rewinds one step: card open at stage 3, 2 goals (GOAL_STAGE3), body = STAGE3, 3 tactic rows (last `constructor`), note 已回到第 3 步（截断后重新判卷）…; proof_stage[symmDiff_univ]=3, last_reject null', L(u) !== null && L(u).kind === 'goal' && L(u).statusData === 'open' && norm(L(u).proofIdText).includes('阶段 3') && L(u).goalCount === 2 && goalsMatch(u, GOAL_STAGE3) && L(u).tacticRows === 3 && norm(L(u).lastTacticText).includes('constructor') && bodyEquals(u.state, STAGE3_BODY) && u.state.proof_stage[PROOF_ID] === 3 && u.state.proof_last_reject === null && u.state.proof_pending_suggestion === null && hasAll(noteOf(u), ['已回到第 3 步', '截断后重新判卷']) && u.newCard === true, { card: u && L(u) && { kind: L(u).kind, status: L(u).statusData, proofIdText: L(u).proofIdText, goals: L(u).goalCount, rows: L(u).tacticRows, lastTactic: L(u).lastTacticText }, body: u && u.state.proof_body, proofStage: u && u.state.proof_stage, note: u && noteOf(u) })
      ok('h: card-input undo goes through the proof step path: fast rule proof-step; fast meta = {outcome open, stage 3, source rewind, intent rewind}; user message carries 提交这一步 + 撤销一步; 0 translator / 0 model; no proof-try / no guard log', fastRuleOf(u) === 'proof-step' && fastProofOf(u) !== null && fastProofOf(u).outcome === 'open' && fastProofOf(u).stage === 3 && fastProofOf(u).source === 'rewind' && fastProofOf(u).intent === 'rewind' && userMentions(u, [PROOF_ID, '提交这一步', UNDO]) && u.via === 'card-inline-textarea + CDP-click(proof-submit)' && u.card && u.card.usedFallback === false && u.card.mid && u.card.mid.valueAfter === UNDO && u.card.click && u.card.click.clicked === true && turnCounts(u, 0, 0) && u.newServerLog.proofTries.length === 0 && u.newServerLog.guardLines.length === 0 && u.state.issued_proof === PROOF_ID && u.state.last_card === 'proof' && u.state.proof_done_count === 0, { fast: u && fastOf(u), user: u && u.lastUserHay, card: u && u.card && { usedFallback: u.card.usedFallback, valueAfter: u.card.mid && u.card.mid.valueAfter, clicked: u.card.click && u.card.click.clicked }, counts: u && u.mockCounts, proofTries: u && u.newServerLog.proofTries, guards: u && u.newServerLog.guardLines })
      ok('h: screenshots captured (h-card-undo.png)', shotsOk(r, ['after-h-card-undo.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('h: totals = 0 translator / 0 model', sideCounts(r, 0, 0), { counts: r.mockCounts })
    }
  }

  /* ---------------------------------------------------- i-meta-identity */
  {
    const r = R['i-meta-identity']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('i: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const m = turnOf(r, 'meta-identity')
      ok('i: 回到证明 opens stage-4 card (2 goals)', openTurnOk(open, 4, GOAL_STAGE4), { note: open && noteOf(open) })
      ok('i: #361 problem-identity meta still works (regression): chip 只读说明, consultKind meta, 0 diagnostics, stage 4 / 2 goals kept; note 是的…原选择题「I.11.symdiff-4」…正确选项：B. Aᶜ…当前证明题：symmDiff_univ…没有改证明体（仍停在第 4 步，还差 2 个目标）…也没有判分、没有调用翻译器', L(m) !== null && L(m).kind === 'goal' && L(m).statusData === 'note' && norm(L(m).statusText) === '只读说明' && L(m).consultKinds.includes('meta') && L(m).diagCount === 0 && norm(L(m).proofIdText).includes('阶段 4') && L(m).goalCount === 2 && goalsMatch(m, GOAL_STAGE4) && hasAll(noteOf(m), ['是的，这张证明卡就是由原选择题现场转出的同一道题：', '原选择题「I.11.symdiff-4」', '正确选项：B. Aᶜ', '读作 A △ univ = Aᶜ', '当前证明题：symmDiff_univ', '没有改证明体（仍停在第 4 步，还差 2 个目标）', '也没有判分、没有调用翻译器']), { chip: m && L(m) && L(m).statusText, consult: m && L(m) && L(m).consultKinds, note: m && noteOf(m) })
      ok('i: fast meta = {outcome note, stage 4, source consult, intent question, action meta (NOT meta-edit), consultKind meta, questionKind meta, goals:{current:1,total:2}, candidates 0/0/0, suggestion offered:false}; metaEdit undefined; 0 translator / 0 model; no proof-try/advisor', fastProofOf(m) !== null && fastProofOf(m).outcome === 'note' && fastProofOf(m).stage === 4 && fastProofOf(m).source === 'consult' && fastProofOf(m).intent === 'question' && fastProofOf(m).action === 'meta' && fastProofOf(m).consultKind === 'meta' && fastProofOf(m).questionKind === 'meta' && fastProofOf(m).metaEdit === undefined && fastProofOf(m).goals && fastProofOf(m).goals.current === 1 && fastProofOf(m).goals.total === 2 && fastProofOf(m).candidates && fastProofOf(m).candidates.generated === 0 && fastProofOf(m).candidates.verified === 0 && fastProofOf(m).candidates.closes === 0 && fastProofOf(m).suggestion && fastProofOf(m).suggestion.offered === false && turnCounts(m, 0, 0) && m.newServerLog.proofTries.length === 0 && m.newServerLog.advisors.length === 0, { fast: m && fastOf(m), counts: m && m.mockCounts, proofTries: m && m.newServerLog.proofTries, advisors: m && m.newServerLog.advisors })
      ok('i: state byte-identical (body STAGE4, proof_stage empty, last_reject/pending null, last_card/last_decision unchanged); fast rule proof-step', m.stateUnchanged === true && bodyEquals(m.state, STAGE4_BODY) && m.state.proof_stage[PROOF_ID] === undefined && m.state.proof_last_reject === null && m.state.proof_pending_suggestion === null && m.state.issued_proof === PROOF_ID && m.state.last_card === 'proof' && fastRuleOf(m) === 'proof-step', { unchanged: m && m.stateUnchanged, body: m && m.state.proof_body, proofStage: m && m.state.proof_stage, lastReject: m && m.state.proof_last_reject, rule: fastRuleOf(m) })
      ok('i: user message really carried 提交这一步 + the #361 meta question (real inline input + click); screenshots captured (i-meta.png); totals 0 translator / 0 model', userMentions(m, [PROOF_ID, '提交这一步', META_IDENTITY]) && m.via === 'card-inline-textarea + CDP-click(proof-submit)' && m.card && m.card.usedFallback === false && m.card.mid && m.card.mid.valueAfter === META_IDENTITY && m.card.click && m.card.click.clicked === true && shotsOk(r, ['after-i-meta.png']) && sideCounts(r, 0, 0), { user: m && m.lastUserHay, card: m && m.card && { usedFallback: m.card.usedFallback, valueAfter: m.card.mid && m.card.mid.valueAfter }, counts: r.mockCounts })
    }
  }
  /* ---------------------------------------------------- j-partial-mentioned */
  {
    const r = R['j-partial-mentioned']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('j: capture completed', false, { error: r && r.error }); }
    else {
      const open = turnOf(r, 'open'); const step = turnOf(r, 'partial-mentioned'); const fb = turnOf(r, 'feedback')
      ok('j: 回到证明 opens the seeded stage-3 card (2 goals)', openTurnOk(open, 3, GOAL_STAGE3), { note: open && noteOf(open) })
      ok('j: compatible multi-action `intro h，然后看 h 能推出什么` is NOT guarded: 1 translator call (its note says 本步只做了…其余…请下一步继续), accepted → stage 4, 2 goals, body STAGE4, proof_stage 4', turnCounts(step, 1, 0) && step.translatorRequests.length === 1 && step.translatorRequests[0].userTail.includes(norm(PARTIAL_MENTION_SENTENCE)) && L(step) !== null && L(step).kind === 'goal' && L(step).statusData === 'open' && norm(L(step).proofIdText).includes('阶段 4') && L(step).goalCount === 2 && goalsMatch(step, GOAL_STAGE4) && bodyEquals(step.state, STAGE4_BODY) && step.state.proof_stage[PROOF_ID] === 4 && step.newCard === true && step.newServerLog.guardLines.length === 0, { counts: step && step.mockCounts, translatorTail: step && step.translatorRequests.map((q) => q.userTail), note: step && noteOf(step), body: step && step.state.proof_body })
      ok('j: translator note already mentions the remainder (PARTIAL_NOTE_RE branch) — After keeps it AND appends the goal-limiting clause （本步作用于当前目标 1/2；其余若属于后面的目标，需先完成当前目标 1/2）, no 它们', hasAll(noteOf(step), ['本步只做了 intro h', '其余（看 h 能推出什么）请下一步继续', '本步作用于当前目标 1/2', '其余若属于后面的目标，需先完成当前目标 1/2']) && hasNone(noteOf(step), ['若它们属于后面的目标', '其余请下一步继续）']), { note: step && noteOf(step) })
      ok('j: accepted fast meta = {outcome accepted, stage 4, attempts 1, source translator, intent single-step, partial:true, goals:{current:1,total:2}}; proof-goal-guard NOT logged', fastProofOf(step) !== null && fastProofOf(step).outcome === 'accepted' && fastProofOf(step).stage === 4 && fastProofOf(step).attempts === 1 && fastProofOf(step).source === 'translator' && fastProofOf(step).intent === 'single-step' && fastProofOf(step).partial === true && fastProofOf(step).goals && fastProofOf(step).goals.current === 1 && fastProofOf(step).goals.total === 2 && step.newServerLog.guardLines.length === 0, { fast: step && fastOf(step), guards: step && step.newServerLog.guardLines })
      const expectedFb = '[最近输入：intro h，然后看 h 能推出什么；最后一步：intro h；结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0；partial=1]'
      ok('j: 【反馈】 on that card sends 结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0；partial=1 (recent = lastInput, last step intro h) in the user bubble and the slow-model request', hasAll(userHay(fb), [`反馈证明卡 bug（${PROOF_ID}，阶段 4）：${expectedFb}`]) && hasAll(modelRequestText(fb), [expectedFb]) && fb.modelRequests.length === 1, { expected: expectedFb, userHay: fb && fb.lastUserHay, modelLastUser: fb && modelRequestText(fb).slice(0, 400) })
      ok('j: feedback turn produces no new card, state is byte-identical to before the click, 0 translator', fb.newCard === false && (fb.lastAssistant === null || fb.lastAssistant.hasFence === false) && fb.stateUnchanged === true && turnCounts(fb, 0, 1) && fb.newServerLog.proofTries.length === 0, { newCard: fb && fb.newCard, fences: fb && fb.dom.fenceCount, unchanged: fb && fb.stateUnchanged, counts: fb && fb.mockCounts })
      ok('j: screenshots captured (j-accept.png, j-feedback.png)', shotsOk(r, ['after-j-accept.png', 'after-j-feedback.png']), r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
      ok('j: totals = 1 translator / 1 model', sideCounts(r, 1, 1), { counts: r.mockCounts })
    }
  }
}

function runSideChecks(side, R) {
  if (side === 'before') runBeforeChecks(R)
  else runAfterChecks(R)
}

/* ---------------------------------------------------------- compare checks */
function runCompareChecks(RB, RA, metaCtx) {
  const ok = (label, condition, detail) => check(`compare-${label}`, condition, detail)
  const b = (key) => (RB && RB[key] && typeof RB[key] === 'object' && typeof RB[key].error !== 'string' ? RB[key] : null)
  const a = (key) => (RA && RA[key] && typeof RA[key] === 'object' && typeof RA[key].error !== 'string' ? RA[key] : null)

  /* meta: revisions, clean worktrees, same kernel binary, dsh version */
  ok('meta: Before = baseline 76860770; After = newer #363 commits; clean runtime worktrees (only report dir dirty)', metaCtx.beforeRevision === '76860770f8d54eb5663922c9a561518dfd0ce441' && /^[0-9a-f]{40}$/.test(metaCtx.afterRevision) && metaCtx.afterRevision !== metaCtx.beforeRevision && metaCtx.beforeWorktreeDirty.length === 0 && metaCtx.afterRuntimeDirty.length === 0 && metaCtx.afterCodeDirty.length === 0 && metaCtx.afterCommits.length >= 1 && metaCtx.afterCommits.some((line) => /#363/.test(line)), { beforeRevision: metaCtx.beforeRevision, afterRevision: metaCtx.afterRevision, beforeWorktreeDirty: metaCtx.beforeWorktreeDirty, afterRuntimeDirty: metaCtx.afterRuntimeDirty, afterCodeDirty: metaCtx.afterCodeDirty, afterCommits: metaCtx.afterCommits })
  ok('meta: same kernel binary/version both sides (no Rust kernel change; sokonanoda 0.100.0 release build 033413f0…)', metaCtx.beforeKernelSha !== '' && metaCtx.beforeKernelSha === metaCtx.afterKernelSha && metaCtx.beforeKernelVersion === metaCtx.afterKernelVersion && metaCtx.beforeKernelVersion === 'sokonanoda 0.100.0' && metaCtx.beforeKernelSha.startsWith('033413f0'), { beforeKernelSha: metaCtx.beforeKernelSha, afterKernelSha: metaCtx.afterKernelSha, beforeKernelVersion: metaCtx.beforeKernelVersion, afterKernelVersion: metaCtx.afterKernelVersion })
  ok('meta: real dsh 0.3.0-rc.2, node ' + metaCtx.node + ', ' + metaCtx.platform + ', 1440x1000 zh-CN light', metaCtx.dshVersion === '0.3.0-rc.2' && metaCtx.node === process.version && metaCtx.platform === `${process.platform}-${process.arch}` && metaCtx.viewport.width === 1440 && metaCtx.viewport.height === 1000, { dshVersion: metaCtx.dshVersion, node: metaCtx.node, platform: metaCtx.platform, viewport: metaCtx.viewport })

  const pair = (key, fn) => {
    const rb = b(key); const ra = a(key)
    if (rb !== null && ra !== null) { fn(rb, ra); return }
    const rbAny = RB && RB[key] !== undefined; const raAny = RA && RA[key] !== undefined
    if (!rbAny && !raAny) return
    ok(`${key}: both sides captured`, false, { before: rb !== null, after: ra !== null, beforeError: RB && RB[key] && RB[key].error, afterError: RA && RA[key] && RA[key].error })
  }

  /* seeds: same seed both sides (stage 3/4 body + derived exercise + 2 goals) */
  {
    const keys = SCENARIO_KEYS.filter((key) => b(key) !== null && a(key) !== null)
    if (keys.length > 0) {
      const diffs = keys.filter((key) => JSON.stringify(b(key).seedRaw) !== JSON.stringify(a(key).seedRaw))
      ok('seeds: identical seeded engine state on both sides for every scenario (derived proof symmDiff_univ, same body, same history)', diffs.length === 0 && keys.length === SCENARIO_KEYS.length, { scenarios: keys, diffs })
    }
  }

  /* a: Before accepted + translator note vs After guard + only ephemeral goal-mismatch reject */
  pair('a-multi-action', (rb, ra) => {
    const tb = turnOf(rb, 'incident'); const ta = turnOf(ra, 'incident')
    ok('a: Before accepts `intro h` via translator → stage 4 + body len 4 (translator note 请下一步继续); After guard keeps the board at stage 3 + body len 3 (stateSameExceptReject: only the ephemeral goal-mismatch reject is written) and makes 0 translator calls', tb !== null && ta !== null && fastProofOf(tb) !== null && fastProofOf(tb).outcome === 'accepted' && fastProofOf(tb).stage === 4 && bodyEquals(tb.state, STAGE4_BODY) && tb.mockCounts.translator === 1 && hasAll(noteOf(tb), ['本步只做了 intro h', '请下一步继续']) && ta.stateUnchanged === false && bodyEquals(ta.state, STAGE3_BODY) && stateSameExceptReject(ta.stateBefore, ta.state) && guardRejectOk(ta, 3, 'Or.inr', INCIDENT) && fastProofOf(ta) !== null && fastProofOf(ta).outcome === 'note' && fastProofOf(ta).stage === 3 && fastProofOf(ta).source === 'goal-guard' && ta.mockCounts.translator === 0, { before: { outcome: fastProofOf(tb) && fastProofOf(tb).outcome, stage: fastProofOf(tb) && fastProofOf(tb).stage, body: tb && tb.state.proof_body, translator: tb && tb.mockCounts.translator, note: tb && noteOf(tb) }, after: { outcome: fastProofOf(ta) && fastProofOf(ta).outcome, stage: fastProofOf(ta) && fastProofOf(ta).stage, body: ta && ta.state.proof_body, translator: ta && ta.mockCounts.translator, lastReject: ta && ta.state.proof_last_reject && ta.state.proof_last_reject.diagnostics && ta.state.proof_last_reject.diagnostics.map((d) => d.code) } })
    ok('a: only After explains target context (当前目标 1/2 不是析取式, Or.inr → 目标 2/2, 整句都没有执行, 撤销一步) and drops the misleading 请下一步继续; Before has none of it', hasNone(noteOf(tb), ['当前目标 1/2', '目标 2/2', '不是析取式', '没有写盘', '整句都没有执行']) && hasAll(noteOf(ta), ['当前目标 1/2', '不是析取式', 'Or.inr', '目标 2/2', '整句都没有执行', '撤销一步']) && hasNone(noteOf(ta), ['请下一步继续']), { beforeNote: tb && noteOf(tb), afterNote: ta && noteOf(ta) })
    ok('a: both open the same stage-3 card (2 goals) before the submit; both submit the exact same incident sentence via the real card input; Before calls the translator + kernel (1 proof-try) and logs no guard; After calls neither (0 proof-try) and logs one proof-goal-guard (stage 3, current 1/2, other 2)', openTurnOk(turnOf(rb, 'open'), 3, GOAL_STAGE3) && openTurnOk(turnOf(ra, 'open'), 3, GOAL_STAGE3) && userMentions(tb, [INCIDENT]) && userMentions(ta, [INCIDENT]) && tb.newServerLog.proofTries.length === 1 && ta.newServerLog.proofTries.length === 0 && tb.newServerLog.guardLines.length === 0 && ta.newServerLog.guardLines.length === 1 && ta.newServerLog.guardLines.some((line) => /current=1\/2/.test(line) && /other=2/.test(line) && /stage=3/.test(line)), { beforeProofTries: tb && tb.newServerLog.proofTries, afterProofTries: ta && ta.newServerLog.proofTries, beforeGuards: tb && tb.newServerLog.guardLines, afterGuards: ta && ta.newServerLog.guardLines })
    ok('a: fast meta differs only where intended — Before {outcome accepted, stage 4, attempts 1, source translator, no goals/partial}; After {outcome note, stage 3, source goal-guard, intent cross-goal, attempts 0, goals:{current:1,total:2}, otherGoal:2}', fastProofOf(tb) !== null && fastProofOf(tb).outcome === 'accepted' && fastProofOf(tb).attempts === 1 && fastProofOf(tb).goals === undefined && fastProofOf(tb).partial === undefined && fastProofOf(ta) !== null && fastProofOf(ta).outcome === 'note' && fastProofOf(ta).source === 'goal-guard' && fastProofOf(ta).attempts === 0 && fastProofOf(ta).goals && fastProofOf(ta).goals.current === 1 && fastProofOf(ta).goals.total === 2 && fastProofOf(ta).otherGoal === 2, { before: fastProofOf(tb), after: fastProofOf(ta) })
  })

  /* b: Before kernel-rejected vs After guard note + only goal-mismatch reject */
  pair('b-wrong-target', (rb, ra) => {
    const wb = turnOf(rb, 'wrong-target'); const wa = turnOf(ra, 'wrong-target')
    ok('b: Before = rejected card + kernel elab-tactic-failed diag + proof_last_reject{step:apply Or.inr, diag:elab-tactic-failed} + kernel proof-try/proof-try-rejected; After = note card (chip 只读说明, 0 diag) + board untouched (stateSameExceptReject) + proof_last_reject{step:apply Or.inr, diag:goal-mismatch} + 0 proof-try (no kernel grading); both keep proof_body = STAGE4', wb !== null && wa !== null && L(wb) !== null && L(wb).statusData === 'rejected' && L(wb).diagCount >= 1 && L(wb).diags.some((d) => d.code === 'elab-tactic-failed') && wb.state.proof_last_reject !== null && wb.state.proof_last_reject.step === WRONG_TARGET && Array.isArray(wb.state.proof_last_reject.diagnostics) && wb.state.proof_last_reject.diagnostics.some((d) => d.code === 'elab-tactic-failed') && wb.newServerLog.proofTries.length === 1 && wb.newServerLog.proofTriesRejected.length === 1 && L(wa) !== null && L(wa).statusData === 'note' && norm(L(wa).statusText) === '只读说明' && L(wa).diagCount === 0 && wa.stateUnchanged === false && stateSameExceptReject(wa.stateBefore, wa.state) && guardRejectOk(wa, 4, 'Or.inr', WRONG_TARGET, WRONG_TARGET) && wa.newServerLog.proofTries.length === 0 && wa.newServerLog.proofTriesRejected.length === 0 && bodyEquals(wb.state, STAGE4_BODY) && bodyEquals(wa.state, STAGE4_BODY), { before: { status: L(wb) && L(wb).statusData, diags: L(wb) && L(wb).diags.map((d) => d.code), lastReject: wb && wb.state.proof_last_reject && wb.state.proof_last_reject.step, lastRejectDiags: wb && wb.state.proof_last_reject && wb.state.proof_last_reject.diagnostics && wb.state.proof_last_reject.diagnostics.map((d) => d.code), proofTries: wb && wb.newServerLog.proofTries.length, rejected: wb && wb.newServerLog.proofTriesRejected.length, body: wb && wb.state.proof_body }, after: { status: L(wa) && L(wa).statusData, chip: L(wa) && L(wa).statusText, diags: L(wa) && L(wa).diagCount, lastReject: wa && wa.state.proof_last_reject && wa.state.proof_last_reject.step, lastRejectDiags: wa && wa.state.proof_last_reject && wa.state.proof_last_reject.diagnostics && wa.state.proof_last_reject.diagnostics.map((d) => d.code), proofTries: wa && wa.newServerLog.proofTries.length, unchanged: wa && wa.stateUnchanged, body: wa && wa.state.proof_body } })
    ok('b: only After names 当前目标 1/2 + 不是析取式 + Or.inr → 目标 2/2 + 没有写盘 and says 那个目标先 intro 后才是析取式; Before is the generic tactic-failure note with kernel diag', hasNone(noteOf(wb), ['当前目标 1/2', '目标 2/2', '不是析取式', '没有写盘']) && hasAll(noteOf(wb), ['你写的是明确 tactic', '内核不接受']) && hasAll(noteOf(wa), ['当前目标 1/2', 'x ∈ (fun (x : α) => ¬ (A x))', '不是析取式', 'Or.inr', '目标 2/2', '先 intro 后才是析取式', '没有写盘', '撤销一步']) && hasNone(noteOf(wa), ['你写的是明确 tactic', '内核不接受']), { beforeNote: wb && noteOf(wb), afterNote: wa && noteOf(wa) })
    ok('b: both open the same stage-4 card (2 goals), both submit literal `apply Or.inr` through the real card input with 0 translator / 0 model; fast meta differs: Before rejected/literal, After goal-guard note', openTurnOk(turnOf(rb, 'open'), 4, GOAL_STAGE4) && openTurnOk(turnOf(ra, 'open'), 4, GOAL_STAGE4) && userMentions(wb, [WRONG_TARGET]) && userMentions(wa, [WRONG_TARGET]) && turnCounts(wb, 0, 0) && turnCounts(wa, 0, 0) && fastProofOf(wb) !== null && fastProofOf(wb).outcome === 'rejected' && fastProofOf(wb).literal === true && fastProofOf(wa) !== null && fastProofOf(wa).outcome === 'note' && fastProofOf(wa).source === 'goal-guard' && fastProofOf(wa).literal === undefined && fastProofOf(wa).goals && fastProofOf(wa).goals.total === 2, { before: fastProofOf(wb), after: fastProofOf(wa), beforeCounts: wb && wb.mockCounts, afterCounts: wa && wa.mockCounts })
  })

  /* c: Before generic check vs After meta-edit */
  pair('c-meta-question', (rb, ra) => {
    const ab = turnOf(rb, 'ask-edit'); const aa = turnOf(ra, 'ask-edit')
    const pb = turnOf(rb, 'ask-plan-edit'); const pa = turnOf(ra, 'ask-plan-edit')
    ok('c: `这个能改吗` — Before generic check (action check, chip 检查结果, 原题…还差 2 个目标…证明还没闭合, no 能改/撤销一步/重做这题); After meta-edit (action meta-edit, chip 只读说明, 能改 + 当前目标 1/2 + 撤销一步→第 3 步 + 重做这题 + 一次只执行当前目标的一步 + 没有写盘); both 0 translator/0 model/0 proof-try; Before body unchanged (4), After byte-identical', L(ab) !== null && L(aa) !== null && norm(L(ab).statusText) === '检查结果' && fastProofOf(ab) !== null && fastProofOf(ab).action === 'check' && fastProofOf(ab).consultKind === 'check' && hasAll(noteOf(ab), ['还差 2 个目标', '证明还没闭合', '原选择题「I.11.symdiff-4」']) && hasNone(noteOf(ab), ['能改', '撤销一步', '重做这题']) && norm(L(aa).statusText) === '只读说明' && fastProofOf(aa) !== null && fastProofOf(aa).action === 'meta-edit' && fastProofOf(aa).consultKind === 'meta' && fastProofOf(aa).questionKind === 'meta-edit' && fastProofOf(aa).metaEdit === true && hasAll(noteOf(aa), ['能改', '当前目标 1/2', '撤销一步', '回到第 3 步', '重做这题', '一次只执行当前目标的一步', '没有写盘']) && hasNone(noteOf(aa), ['还差 2 个目标', '证明还没闭合']) && bodyEquals(ab.state, STAGE4_BODY) && aa.stateUnchanged === true && bodyEquals(aa.state, STAGE4_BODY) && turnCounts(ab, 0, 0) && turnCounts(aa, 0, 0) && ab.newServerLog.proofTries.length === 0 && aa.newServerLog.proofTries.length === 0, { before: { chip: L(ab) && L(ab).statusText, fast: fastProofOf(ab), note: ab && noteOf(ab), body: ab && ab.state.proof_body }, after: { chip: L(aa) && L(aa).statusText, fast: fastProofOf(aa), note: aa && noteOf(aa), unchanged: aa && aa.stateUnchanged, body: aa && aa.state.proof_body } })
    ok('c: combined `接着证明Or.inr。…这个能改吗` — Before generic check (no 能改, no 目标 2/2, note 还差 2 个目标); After meta-edit answers 能改 AND says the Or.inr plan is 目标 2/2 (先 intro 后才是析取式, not 当前目标 1/2, 没有写盘); both read-only (Before body unchanged, After byte-identical); 0 translator/0 model', L(pb) !== null && L(pa) !== null && norm(L(pb).statusText) === '检查结果' && fastProofOf(pb) !== null && fastProofOf(pb).action === 'check' && hasAll(noteOf(pb), ['还差 2 个目标', '证明还没闭合']) && hasNone(noteOf(pb), ['能改', '撤销一步', '重做这题', '目标 2/2', '没有写盘']) && norm(L(pa).statusText) === '只读说明' && fastProofOf(pa) !== null && fastProofOf(pa).action === 'meta-edit' && fastProofOf(pa).consultKind === 'meta' && fastProofOf(pa).questionKind === 'meta-edit' && fastProofOf(pa).metaEdit === true && hasAll(noteOf(pa), ['能改', '当前目标 1/2', 'Or.inr', '目标 2/2', '先 intro 后才是析取式', '撤销一步', '重做这题', '没有写盘']) && hasNone(noteOf(pa), ['还差 2 个目标', '证明还没闭合']) && pb.stateUnchanged === true && pa.stateUnchanged === true && bodyEquals(pb.state, STAGE4_BODY) && bodyEquals(pa.state, STAGE4_BODY) && turnCounts(pb, 0, 0) && turnCounts(pa, 0, 0) && pb.newServerLog.proofTries.length === 0 && pa.newServerLog.proofTries.length === 0, { before: { chip: L(pb) && L(pb).statusText, fast: fastProofOf(pb), note: pb && noteOf(pb), unchanged: pb && pb.stateUnchanged, body: pb && pb.state.proof_body }, after: { chip: L(pa) && L(pa).statusText, fast: fastProofOf(pa), note: pa && noteOf(pa), unchanged: pa && pa.stateUnchanged, body: pa && pa.state.proof_body } })
  })

  /* d: feedback summary Before vs After */
  pair('d-feedback', (rb, ra) => {
    const fb = turnOf(rb, 'feedback'); const fa = turnOf(ra, 'feedback')
    const recent = '接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗'
    const beforeSent = `反馈证明卡 bug（${PROOF_ID}，阶段 4）：[最近输入：${recent}；最后一步：intro h；结果：open；diag：0]`
    const afterSent = `反馈证明卡 bug（${PROOF_ID}，阶段 4）：[最近输入：${recent}；最后一步：intro h；结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0]`
    ok('d: same user draft typed (not submitted) + same 【反馈】 click; Before sends `结果：open；diag：0` (no goal info), After sends `结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0` (no partial on the seeded card); both received verbatim by the slow-model request', hasAll(userHay(fb), [beforeSent]) && hasNone(userHay(fb), ['当前目标', '剩余 2 个', 'partial=1']) && hasAll(userHay(fa), [afterSent]) && hasNone(userHay(fa), ['partial=1']) && hasAll(modelRequestText(fb), [beforeSent]) && hasAll(modelRequestText(fa), [afterSent]) && fb.card && fa.card && fb.card.usedFallback === false && fa.card.usedFallback === false && fb.card.mid && fa.card.mid && fb.card.mid.valueAfter === recent && fa.card.mid.valueAfter === recent, { beforeSent, afterSent, beforeUser: fb && fb.lastUserHay, afterUser: fa && fa.lastUserHay })
    ok('d: both sides keep the card open and the state untouched by the feedback click; both 0 translator / 1 model / 0 proof-try; Before and After both start from the same stage-4 card (2 goals)', openTurnOk(turnOf(rb, 'open'), 4, GOAL_STAGE4) && openTurnOk(turnOf(ra, 'open'), 4, GOAL_STAGE4) && fb.stateUnchanged === true && fa.stateUnchanged === true && fb.newCard === false && fa.newCard === false && turnCounts(fb, 0, 1) && turnCounts(fa, 0, 1) && fb.newServerLog.proofTries.length === 0 && fa.newServerLog.proofTries.length === 0, { before: { unchanged: fb && fb.stateUnchanged, counts: fb && fb.mockCounts, newCard: fb && fb.newCard }, after: { unchanged: fa && fa.stateUnchanged, counts: fa && fa.mockCounts, newCard: fa && fa.newCard } })
  })

  /* e: partial note + feedback partial=1 */
  pair('e-partial', (rb, ra) => {
    const sb = turnOf(rb, 'partial-step'); const sa = turnOf(ra, 'partial-step')
    const fb = turnOf(rb, 'feedback'); const fa = turnOf(ra, 'feedback')
    const beforeFb = '[最近输入：intro h 然后先看 h 的情况；最后一步：intro h；结果：open；diag：0]'
    const afterFb = '[最近输入：intro h 然后先看 h 的情况；最后一步：intro h；结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0；partial=1]'
    ok('e: compatible multi-action is accepted on BOTH sides (1 translator call, stage 4, 2 goals, body STAGE4, no guard); Before note = old suffix only (本步只做了其中的一步；其余请下一步继续, no goal context); After note = 作用于当前目标 1/2 + 若它们属于后面的目标，需先完成当前目标 1/2 (partial:true, goals:{current:1,total:2})', fastProofOf(sb) !== null && fastProofOf(sa) !== null && fastProofOf(sb).outcome === 'accepted' && fastProofOf(sa).outcome === 'accepted' && fastProofOf(sb).stage === 4 && fastProofOf(sa).stage === 4 && fastProofOf(sb).attempts === 1 && fastProofOf(sa).attempts === 1 && bodyEquals(sb.state, STAGE4_BODY) && bodyEquals(sa.state, STAGE4_BODY) && hasAll(noteOf(sb), ['本步只做了其中的一步', '其余请下一步继续']) && hasNone(noteOf(sb), ['作用于当前目标', '当前目标 1/2', '若它们属于后面的目标']) && hasAll(noteOf(sa), ['本步只做了其中的一步', '作用于当前目标 1/2', '其余请下一步继续', '若它们属于后面的目标，需先完成当前目标 1/2']) && fastProofOf(sb).partial === undefined && fastProofOf(sa).partial === true && fastProofOf(sb).goals === undefined && fastProofOf(sa).goals && fastProofOf(sa).goals.current === 1 && fastProofOf(sa).goals.total === 2 && sb.newServerLog.guardLines.length === 0 && sa.newServerLog.guardLines.length === 0, { before: { note: sb && noteOf(sb), fast: fastProofOf(sb), body: sb && sb.state.proof_body }, after: { note: sa && noteOf(sa), fast: fastProofOf(sa), body: sa && sa.state.proof_body } })
    ok('e: 【反馈】 on that card — Before `结果：open；diag：0` (no 当前目标, no partial); After `结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0；partial=1`; both received verbatim by the slow-model request; both 0 translator/1 model on the feedback turn', hasAll(userHay(fb), [`反馈证明卡 bug（${PROOF_ID}，阶段 4）：${beforeFb}`]) && hasNone(userHay(fb), ['当前目标', '剩余 2 个', 'partial=1']) && hasAll(userHay(fa), [`反馈证明卡 bug（${PROOF_ID}，阶段 4）：${afterFb}`]) && hasAll(modelRequestText(fb), [beforeFb]) && hasAll(modelRequestText(fa), [afterFb]) && turnCounts(fb, 0, 1) && turnCounts(fa, 0, 1) && fb.stateUnchanged === true && fa.stateUnchanged === true, { beforeFb, afterFb, beforeUser: fb && fb.lastUserHay, afterUser: fa && fa.lastUserHay })
  })

  /* f: undo regression */
  pair('f-undo', (rb, ra) => {
    const ub = turnOf(rb, 'undo'); const ua = turnOf(ra, 'undo')
    ok('f: undo regression — BOTH sides: composer `撤销一步` → proof-rewind → stage 3 card, 2 goals (GOAL_STAGE3), body = STAGE3, 3 tactic rows, note 已回到第 3 步…; 0 translator / 0 model', fastRuleOf(ub) === 'proof-rewind' && fastRuleOf(ua) === 'proof-rewind' && fastProofOf(ub) !== null && fastProofOf(ua) !== null && fastProofOf(ub).outcome === 'open' && fastProofOf(ua).outcome === 'open' && fastProofOf(ub).stage === 3 && fastProofOf(ua).stage === 3 && fastProofOf(ub).source === 'rewind' && fastProofOf(ua).source === 'rewind' && bodyEquals(ub.state, STAGE3_BODY) && bodyEquals(ua.state, STAGE3_BODY) && ub.state.proof_stage[PROOF_ID] === 3 && ua.state.proof_stage[PROOF_ID] === 3 && goalsMatch(ub, GOAL_STAGE3) && goalsMatch(ua, GOAL_STAGE3) && L(ub) !== null && L(ua) !== null && L(ub).goalCount === 2 && L(ua).goalCount === 2 && L(ub).tacticRows === 3 && L(ua).tacticRows === 3 && hasAll(noteOf(ub), ['已回到第 3 步', '截断后重新判卷']) && hasAll(noteOf(ua), ['已回到第 3 步', '截断后重新判卷']) && turnCounts(ub, 0, 0) && turnCounts(ua, 0, 0) && ub.newServerLog.proofTries.length === 0 && ua.newServerLog.proofTries.length === 0, { before: { fast: fastProofOf(ub), body: ub && ub.state.proof_body, goals: ub && L(ub) && L(ub).goalCount, rows: ub && L(ub) && L(ub).tacticRows, note: ub && noteOf(ub) }, after: { fast: fastProofOf(ua), body: ua && ua.state.proof_body, goals: ua && L(ua) && L(ua).goalCount, rows: ua && L(ua) && L(ua).tacticRows, note: ua && noteOf(ua) } })
  })

  /* g: stage-3 question */
  pair('g-stage3-question', (rb, ra) => {
    const qb = turnOf(rb, 'incident-question'); const qa = turnOf(ra, 'incident-question')
    ok('g: stage-3 incident + `这个能改吗` — Before generic check (原题…还差 2 个目标…证明还没闭合, no 能改, no 目标 2/2); After read-only meta-edit (能改 + 当前目标 1/2 + Or.inr plan is 目标 2/2, 先 intro 后才是析取式, 撤销一步→第 2 步, 重做这题, 没有写盘); both 0 translator/0 model; Before body unchanged (STAGE3), After byte-identical (no reject recorded on the meta-edit path)', L(qb) !== null && L(qa) !== null && norm(L(qb).statusText) === '检查结果' && fastProofOf(qb) !== null && fastProofOf(qb).action === 'check' && hasAll(noteOf(qb), ['还差 2 个目标', '证明还没闭合', '原选择题「I.11.symdiff-4」']) && hasNone(noteOf(qb), ['能改', '撤销一步', '重做这题', '目标 2/2', '没有写盘']) && norm(L(qa).statusText) === '只读说明' && fastProofOf(qa) !== null && fastProofOf(qa).action === 'meta-edit' && fastProofOf(qa).consultKind === 'meta' && fastProofOf(qa).questionKind === 'meta-edit' && fastProofOf(qa).metaEdit === true && hasAll(noteOf(qa), ['能改', '当前目标 1/2', 'Or.inr', '目标 2/2', '先 intro 后才是析取式', '不是当前目标 1/2', '撤销一步', '回到第 2 步', '重做这题', '没有写盘']) && hasNone(noteOf(qa), ['还差 2 个目标', '证明还没闭合', '请下一步继续']) && bodyEquals(qb.state, STAGE3_BODY) && qa.stateUnchanged === true && bodyEquals(qa.state, STAGE3_BODY) && qa.state.proof_last_reject === null && turnCounts(qb, 0, 0) && turnCounts(qa, 0, 0) && qb.newServerLog.proofTries.length === 0 && qa.newServerLog.proofTries.length === 0, { before: { chip: L(qb) && L(qb).statusText, fast: fastProofOf(qb), note: qb && noteOf(qb), body: qb && qb.state.proof_body }, after: { chip: L(qa) && L(qa).statusText, fast: fastProofOf(qa), note: qa && noteOf(qa), unchanged: qa && qa.stateUnchanged, body: qa && qa.state.proof_body, lastReject: qa && qa.state.proof_last_reject } })
  })

  /* h: card-input `撤销一步` — Before comment note vs After rewind */
  pair('h-card-undo', (rb, ra) => {
    const ub = turnOf(rb, 'card-undo'); const ua = turnOf(ra, 'card-undo')
    ok('h: card-input `撤销一步` contrast — Before treats it as a comment note and does nothing (stage 4, body STAGE4, state untouched, fast meta intent comment/source note); After rewinds to stage 3 (body STAGE3, 2 goals, proof_stage 3, note 已回到第 3 步…, fast meta source rewind/intent rewind, rule proof-step); both 0 translator / 0 model / 0 proof-try / 0 guard log', ub !== null && ua !== null && bodyEquals(ub.state, STAGE4_BODY) && ub.stateUnchanged === true && ub.state.proof_last_reject === null && fastProofOf(ub) !== null && fastProofOf(ub).outcome === 'note' && fastProofOf(ub).stage === 4 && fastProofOf(ub).intent === 'comment' && fastProofOf(ub).source === 'note' && bodyEquals(ua.state, STAGE3_BODY) && ua.stateUnchanged === false && ua.state.proof_stage[PROOF_ID] === 3 && ua.state.proof_last_reject === null && fastRuleOf(ua) === 'proof-step' && fastProofOf(ua) !== null && fastProofOf(ua).outcome === 'open' && fastProofOf(ua).stage === 3 && fastProofOf(ua).source === 'rewind' && fastProofOf(ua).intent === 'rewind' && turnCounts(ub, 0, 0) && turnCounts(ua, 0, 0) && ub.newServerLog.proofTries.length === 0 && ua.newServerLog.proofTries.length === 0 && ub.newServerLog.guardLines.length === 0 && ua.newServerLog.guardLines.length === 0 && goalsMatch(ub, GOAL_STAGE4) && goalsMatch(ua, GOAL_STAGE3), { before: { card: L(ub) && { status: L(ub).statusData, goalCount: L(ub).goalCount }, body: ub && ub.state.proof_body, note: ub && noteOf(ub), fast: fastProofOf(ub), unchanged: ub && ub.stateUnchanged }, after: { card: L(ua) && { status: L(ua).statusData, goalCount: L(ua).goalCount, rows: L(ua).tacticRows }, body: ua && ua.state.proof_body, note: ua && noteOf(ua), fast: fastProofOf(ua) } })
    ok('h: both open the same stage-4 card and send 提交这一步 + 撤销一步 via the real card input + click; only After rewinds (Before note: 这句话不像可提交的一步…没有判分、也没有改状态; After note: 已回到第 3 步（截断后重新判卷）)', openTurnOk(turnOf(rb, 'open'), 4, GOAL_STAGE4) && openTurnOk(turnOf(ra, 'open'), 4, GOAL_STAGE4) && userMentions(ub, [PROOF_ID, '提交这一步', UNDO]) && userMentions(ua, [PROOF_ID, '提交这一步', UNDO]) && hasAll(noteOf(ub), ['这句话不像可提交的一步', '没有判分、也没有改状态']) && hasAll(noteOf(ua), ['已回到第 3 步', '截断后重新判卷']) && L(ub) !== null && L(ub).statusData === 'note' && L(ua) !== null && L(ua).statusData === 'open', { beforeNote: ub && noteOf(ub), afterNote: ua && noteOf(ua) })
  })

  /* i: #361 problem-identity meta regression */
  pair('i-meta-identity', (rb, ra) => {
    const mb = turnOf(rb, 'meta-identity'); const ma = turnOf(ra, 'meta-identity')
    ok('i: #361 problem-identity meta is unchanged on both sides: chip 只读说明, consultKind meta, action meta (NOT meta-edit), questionKind meta, same note (原选择题「I.11.symdiff-4」/正确选项：B. Aᶜ/当前证明题：symmDiff_univ/没有改证明体（仍停在第 4 步，还差 2 个目标）/没有判分、没有调用翻译器), 0 translator / 0 model, no proof-try/advisor, state byte-identical; only After adds goals:{current:1,total:2}', mb !== null && ma !== null && norm(L(mb).statusText) === '只读说明' && norm(L(ma).statusText) === '只读说明' && fastProofOf(mb) !== null && fastProofOf(mb).action === 'meta' && fastProofOf(mb).consultKind === 'meta' && fastProofOf(mb).questionKind === 'meta' && fastProofOf(mb).metaEdit === undefined && fastProofOf(mb).goals === undefined && fastProofOf(ma) !== null && fastProofOf(ma).action === 'meta' && fastProofOf(ma).consultKind === 'meta' && fastProofOf(ma).questionKind === 'meta' && fastProofOf(ma).metaEdit === undefined && fastProofOf(ma).goals && fastProofOf(ma).goals.current === 1 && fastProofOf(ma).goals.total === 2 && hasAll(noteOf(mb), ['是的，这张证明卡就是由原选择题现场转出的同一道题：', '原选择题「I.11.symdiff-4」', '正确选项：B. Aᶜ', '当前证明题：symmDiff_univ', '没有改证明体（仍停在第 4 步，还差 2 个目标）', '也没有判分、没有调用翻译器']) && hasAll(noteOf(ma), ['是的，这张证明卡就是由原选择题现场转出的同一道题：', '原选择题「I.11.symdiff-4」', '正确选项：B. Aᶜ', '当前证明题：symmDiff_univ', '没有改证明体（仍停在第 4 步，还差 2 个目标）', '也没有判分、没有调用翻译器']) && mb.stateUnchanged === true && ma.stateUnchanged === true && bodyEquals(mb.state, STAGE4_BODY) && bodyEquals(ma.state, STAGE4_BODY) && turnCounts(mb, 0, 0) && turnCounts(ma, 0, 0) && mb.newServerLog.proofTries.length === 0 && ma.newServerLog.proofTries.length === 0 && mb.newServerLog.advisors.length === 0 && ma.newServerLog.advisors.length === 0, { before: { fast: fastProofOf(mb), note: mb && noteOf(mb), unchanged: mb && mb.stateUnchanged }, after: { fast: fastProofOf(ma), note: ma && noteOf(ma), unchanged: ma && ma.stateUnchanged } })
  })

  /* j: partial note when the translator note already mentions the remainder */
  pair('j-partial-mentioned', (rb, ra) => {
    const sb = turnOf(rb, 'partial-mentioned'); const sa = turnOf(ra, 'partial-mentioned')
    const fb = turnOf(rb, 'feedback'); const fa = turnOf(ra, 'feedback')
    const beforeFb = '[最近输入：intro h，然后看 h 能推出什么；最后一步：intro h；结果：open；diag：0]'
    const afterFb = '[最近输入：intro h，然后看 h 能推出什么；最后一步：intro h；结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0；partial=1]'
    ok('j: translator note already mentioning the remainder — Before leaves it as-is (no goal context, no 作用于当前目标); After keeps it and appends the goal-limiting clause （本步作用于当前目标 1/2；其余若属于后面的目标，需先完成当前目标 1/2）; both accepted stage 4 / 2 goals / body STAGE4 / 1 translator / no guard; fast meta partial:true + goals only on After', fastProofOf(sb) !== null && fastProofOf(sa) !== null && fastProofOf(sb).outcome === 'accepted' && fastProofOf(sa).outcome === 'accepted' && fastProofOf(sb).stage === 4 && fastProofOf(sa).stage === 4 && fastProofOf(sb).attempts === 1 && fastProofOf(sa).attempts === 1 && bodyEquals(sb.state, STAGE4_BODY) && bodyEquals(sa.state, STAGE4_BODY) && hasAll(noteOf(sb), ['本步只做了 intro h', '其余（看 h 能推出什么）请下一步继续']) && hasNone(noteOf(sb), ['作用于当前目标', '当前目标 1/2', '属于后面的目标']) && hasAll(noteOf(sa), ['本步只做了 intro h', '其余（看 h 能推出什么）请下一步继续', '本步作用于当前目标 1/2', '其余若属于后面的目标，需先完成当前目标 1/2']) && hasNone(noteOf(sa), ['若它们属于后面的目标']) && fastProofOf(sb).partial === undefined && fastProofOf(sa).partial === true && fastProofOf(sb).goals === undefined && fastProofOf(sa).goals && fastProofOf(sa).goals.current === 1 && fastProofOf(sa).goals.total === 2 && sb.newServerLog.guardLines.length === 0 && sa.newServerLog.guardLines.length === 0, { before: { note: sb && noteOf(sb), fast: fastProofOf(sb) }, after: { note: sa && noteOf(sa), fast: fastProofOf(sa) } })
    ok('j: 【反馈】 — Before `结果：open；diag：0` (no 当前目标, no partial); After `结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0；partial=1`; both received verbatim by the slow-model request; both 0 translator / 1 model on the feedback turn; state untouched', hasAll(userHay(fb), [`反馈证明卡 bug（${PROOF_ID}，阶段 4）：${beforeFb}`]) && hasNone(userHay(fb), ['当前目标', '剩余 2 个', 'partial=1']) && hasAll(userHay(fa), [`反馈证明卡 bug（${PROOF_ID}，阶段 4）：${afterFb}`]) && hasAll(modelRequestText(fb), [beforeFb]) && hasAll(modelRequestText(fa), [afterFb]) && turnCounts(fb, 0, 1) && turnCounts(fa, 0, 1) && fb.stateUnchanged === true && fa.stateUnchanged === true, { beforeFb, afterFb, beforeUser: fb && fb.lastUserHay, afterUser: fa && fa.lastUserHay })
  })

  /* cross-scenario */
  {
    const beforeTranslators = SCENARIO_KEYS.filter((key) => b(key) !== null).map((key) => [key, b(key).mockCounts.translator])
    const afterTranslators = SCENARIO_KEYS.filter((key) => a(key) !== null).map((key) => [key, a(key).mockCounts.translator])
    const allBefore = { 'a-multi-action': 1, 'b-wrong-target': 0, 'c-meta-question': 0, 'd-feedback': 0, 'e-partial': 1, 'f-undo': 0, 'g-stage3-question': 0, 'h-card-undo': 0, 'i-meta-identity': 0, 'j-partial-mentioned': 1 }
    const allAfter = { 'a-multi-action': 0, 'b-wrong-target': 0, 'c-meta-question': 0, 'd-feedback': 0, 'e-partial': 1, 'f-undo': 0, 'g-stage3-question': 0, 'h-card-undo': 0, 'i-meta-identity': 0, 'j-partial-mentioned': 1 }
    if (beforeTranslators.length === SCENARIO_KEYS.length && afterTranslators.length === SCENARIO_KEYS.length) {
      ok('cross: translator call budget — Before calls translator only in a-multi-action, e-partial and j-partial-mentioned (1 each); After calls translator ONLY in e-partial and j-partial-mentioned (1 each) — the guard (a/b), meta-edit (c/g), meta identity (i), feedback (d), undo (f/h) turns are 0 translator', JSON.stringify(Object.fromEntries(beforeTranslators)) === JSON.stringify(allBefore) && JSON.stringify(Object.fromEntries(afterTranslators)) === JSON.stringify(allAfter), { before: Object.fromEntries(beforeTranslators), after: Object.fromEntries(afterTranslators) })
    }
    const afterGuards = SCENARIO_KEYS.filter((key) => a(key) !== null).map((key) => [key, a(key).scenarioLogSlice.guardLines.length])
    const beforeGuards = SCENARIO_KEYS.filter((key) => b(key) !== null).map((key) => [key, b(key).scenarioLogSlice.guardLines.length])
    const zeroGuards = { 'a-multi-action': 0, 'b-wrong-target': 0, 'c-meta-question': 0, 'd-feedback': 0, 'e-partial': 0, 'f-undo': 0, 'g-stage3-question': 0, 'h-card-undo': 0, 'i-meta-identity': 0, 'j-partial-mentioned': 0 }
    if (afterGuards.length === SCENARIO_KEYS.length && beforeGuards.length === SCENARIO_KEYS.length) {
      ok('cross: proof-goal-guard log rows exist ONLY on After a-multi-action and b-wrong-target (1 each, with Or.inr/current=1/2/other=2/stage), never on Before and never on After c/e/f/g/h/i/j (meta-edit is a read-only consult, not a guard reply)', JSON.stringify(Object.fromEntries(beforeGuards)) === JSON.stringify(zeroGuards) && JSON.stringify(Object.fromEntries(afterGuards)) === JSON.stringify({ ...zeroGuards, 'a-multi-action': 1, 'b-wrong-target': 1 }), { before: Object.fromEntries(beforeGuards), after: Object.fromEntries(afterGuards) })
    }
    ok('cross: every goal-count-dependent outcome (2 goals, current 1/2) is identical on the two sides at the open card — all 9 scenarios open via 回到证明 on the same seeded stage-3/stage-4 body', (() => {
      const keys = SCENARIO_KEYS.filter((key) => b(key) !== null && a(key) !== null)
      return keys.length === SCENARIO_KEYS.length && keys.every((key) => {
        const ob = turnOf(b(key), 'open'); const oa = turnOf(a(key), 'open')
        const stage = b(key).seedSummary.proof_body_len === 3 ? 3 : 4
        const expected = stage === 3 ? GOAL_STAGE3 : GOAL_STAGE4
        return openTurnOk(ob, stage, expected) && openTurnOk(oa, stage, expected)
      })
    })(), { opens: SCENARIO_KEYS.map((key) => ({ key, before: b(key) && turnOf(b(key), 'open') && L(turnOf(b(key), 'open')) && L(turnOf(b(key), 'open')).goalCount, after: a(key) && turnOf(a(key), 'open') && L(turnOf(a(key), 'open')) && L(turnOf(a(key), 'open')).goalCount })) })
    ok('cross: guard-hit state writes — only a-multi-action and b-wrong-target After turns write an ephemeral proof_last_reject (goal-mismatch, stage 3 / 4); every After meta/consult/feedback/undo turn (c/d/e/f/g/h/i) never writes a reject (null last_reject)', (() => {
      const keys = SCENARIO_KEYS.filter((key) => a(key) !== null && b(key) !== null)
      if (keys.length !== SCENARIO_KEYS.length) return false
      const aa = (key) => RA[key]
      return aa('a-multi-action').finalState.proof_last_reject !== null && aa('a-multi-action').finalState.proof_last_reject.diagnostics[0].code === 'goal-mismatch'
        && aa('b-wrong-target').finalState.proof_last_reject !== null && aa('b-wrong-target').finalState.proof_last_reject.diagnostics[0].code === 'goal-mismatch'
        && aa('c-meta-question').finalState.proof_last_reject === null
        && aa('d-feedback').finalState.proof_last_reject === null
        && aa('e-partial').finalState.proof_last_reject === null
        && aa('f-undo').finalState.proof_last_reject === null
        && aa('g-stage3-question').finalState.proof_last_reject === null
        && aa('h-card-undo').finalState.proof_last_reject === null
        && aa('i-meta-identity').finalState.proof_last_reject === null
        && aa('j-partial-mentioned').finalState.proof_last_reject === null
    })(), { afterFinal: SCENARIO_KEYS.map((key) => ({ key, lastReject: a(key) && a(key).finalState && a(key).finalState.proof_last_reject && a(key).finalState.proof_last_reject.diagnostics && a(key).finalState.proof_last_reject.diagnostics.map((d) => d.code) })) })
  }

}

/* ------------------------------------------------------------------- main */
/* `PROOFMULTIGOAL_REPLAY=1` re-evaluates the check ledger + compare checks on
 * the already-captured `before-verify.json`/`after-verify.json` results (no
 * browser / DSH / kernel run; raw results and `capturedAt` are kept verbatim;
 * `replayAt` records the re-evaluation time). Used after fixing a check-only bug
 * in this harness so the evidence still comes from ONE real SIDE=both capture. */
const REPLAY = process.env.PROOFMULTIGOAL_REPLAY === '1'
const replayAt = REPLAY ? new Date().toISOString() : null
const REPLAY_PRIOR = REPLAY ? (readJson(path.join(DIR, 'after-verify.json'), null) || {}) : {}
const browser = REPLAY ? null : launchChrome()
let ws = null
let currentInfo = null
const results = {}
const capturedSides = []
try {
  if (REPLAY) {
    const bv = readJson(path.join(DIR, 'before-verify.json'), null)
    const av = readJson(path.join(DIR, 'after-verify.json'), null)
    if (bv === null || av === null || bv.results === undefined || av.results === undefined) {
      throw new Error('PROOFMULTIGOAL_REPLAY=1 needs before-verify.json + after-verify.json (with results) in ' + DIR)
    }
    results.before = bv.results
    results.after = av.results
    capturedSides.push('before', 'after')
    process.stdout.write(`\n=== REPLAY: re-evaluating checks on captured results (capturedAt=${av.capturedAt}) ===\n`)
  } else {
  ws = await connectChrome()
  const d = makeDriver(ws)
  await d.send('Page.enable')
  await d.send('Runtime.enable')
  await d.send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false })

  for (const side of sides) {
    const sideResults = {}
    const portOffset = side === 'before' ? 0 : 40
    for (let index = 0; index < SCENARIOS.length; index += 1) {
      const base = SCENARIOS[index]
      if (!keyMatches(base.key, side)) continue
      const sc = {
        key: base.key,
        steps: base.steps,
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
      process.stdout.write(`\n=== ${sc.id} (worktree ${sc.worktree}, port ${sc.port}, mock ${sc.mockPort}, rev ${sc.revision.slice(0, 8)}, kernel ${sc.kernelVersion}) ===\n`)
      const startedAt = Date.now()
      try {
        currentInfo = await startScenario(sc)
        currentInfo.startedAt = startedAt
        sideResults[base.key] = await captureScenario(d, sc, currentInfo)
        const r = sideResults[base.key]
        console.log(`  done ${Date.now() - startedAt}ms · proofId=${r.proofId || '-'} · mock=${JSON.stringify(r.mockCounts)} · fast=${r.fastEventsAll.map((e) => e.rule).join(',') || '-'}`)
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
  }

  /* Final meta (the script only writes report files; runtime code must be
   * committed before the After capture for clean evidence). */
  const FINAL_BEFORE_DIRTY = dirtyPaths(BEFORE_WT)
  const FINAL_AFTER_DIRTY = dirtyPaths(REPO)
  const isReportPath = (file) => file === REPORT_REL || file.startsWith(REPORT_REL + '/')
  const FINAL_AFTER_REPORT_DIRTY = FINAL_AFTER_DIRTY.filter(isReportPath)
  const FINAL_AFTER_RUNTIME_DIRTY = FINAL_AFTER_DIRTY.filter((file) => !isReportPath(file))
  const FINAL_AFTER_CODE_DIRTY = FINAL_AFTER_RUNTIME_DIRTY.filter((file) => /^(dsh\/|courses\/|learn\/)/.test(file))
  const beforeKernelSha = sha256File(BEFORE_KERNEL)
  const afterKernelSha = sha256File(AFTER_KERNEL)
  const beforeKernelVersion = kernelVersion(BEFORE_KERNEL)
  const afterKernelVersion = kernelVersion(AFTER_KERNEL)
  const dshVersion = (() => { try { return execFileSync(DSH_BIN, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim() } catch { return 'unknown' } })()
  const meta = {
    capturedAt: REPLAY && typeof REPLAY_PRIOR.capturedAt === 'string' && REPLAY_PRIOR.capturedAt !== '' ? REPLAY_PRIOR.capturedAt : new Date().toISOString(),
    ...(REPLAY ? { replay: true, replayAt, replayNote: 'checks re-evaluated on the captured results; raw results and capturedAt are from the original SIDE=both capture' } : {}),
    issue: '#363',
    harness: 'reports/2026-12-28-proof-multi-goal/capture.mjs',
    sideEnv: SIDE_LABEL,
    dshVersion,
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    beforeRevision: BEFORE_REV_RESOLVED,
    afterRevision: AFTER_REV_RESOLVED,
    afterCommits: AFTER_COMMITS,
    beforeWorktreeDirty: FINAL_BEFORE_DIRTY,
    afterDirtyAtStart: AFTER_DIRTY_AT_START,
    afterWorktreeDirty: FINAL_AFTER_DIRTY,
    afterReportDirty: FINAL_AFTER_REPORT_DIRTY,
    afterRuntimeDirty: FINAL_AFTER_RUNTIME_DIRTY,
    afterCodeDirty: FINAL_AFTER_CODE_DIRTY,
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
    fixtures: {
      issue: '#363 multi-goal proof card + multi-action natural-language instructions (2026-12-28 11:18 incident + 11:22:35 follow-up)',
      proofId: PROOF_ID,
      seedCommon: "order_mode='sequential'; history I.11.symdiff-1..3 answered {choice:1, correct:true}; flow={served:0,lastExercise:0}; proof_done={}; proof_skipped=[]; skipped=[]; issued_qid=null; issued_proof='from-choice/I.11.symdiff-4/symmDiff_univ'; derived_proofs={symmDiff_univ: <engine proof-from-choice exercise>}; last_card='proof'; last_decision=null",
      scenarioSeeds: {
        'a-multi-action': 'stage 3: proof_body = STAGE3 [unfold symmDiff, apply Set.ext, intro x\\n  constructor] → 2 goals',
        'b-wrong-target': 'stage 4: proof_body = STAGE3 + [intro h] → 2 goals',
        'c-meta-question': 'stage 4 (same as b)',
        'd-feedback': 'stage 4 (same as b)',
        'e-partial': 'stage 3 (same as a)',
        'f-undo': 'stage 4 (same as b)',
        'g-stage3-question': 'stage 3 (same as a)',
        'h-card-undo': 'stage 4: proof_body = STAGE3 + [intro h] → 2 goals (card-input `撤销一步` contrast)',
        'i-meta-identity': 'stage 4 (same as b): #361 problem-identity meta regression',
        'j-partial-mentioned': 'stage 3 (same as a): translator note itself mentions remainder → PARTIAL_NOTE_RE branch + feedback partial=1',
      },
      stage3Body: STAGE3_BODY,
      stage4Body: STAGE4_BODY,
      goals: { stage3: GOAL_STAGE3, stage4: GOAL_STAGE4 },
      inputs: { incident: INCIDENT, incidentQuestion: INCIDENT_Q, wrongTarget: WRONG_TARGET, metaEdit: META_EDIT, planQuestion: PLAN_Q, feedbackDraft: FEEDBACK_DRAFT, partialSentence: PARTIAL_SENTENCE, undo: UNDO, resume: RESUME, metaIdentity: META_IDENTITY, partialMentionSentence: PARTIAL_MENTION_SENTENCE },
      derivedExercise: { before: EXERCISE_BY_SIDE.before, after: EXERCISE_BY_SIDE.after },
      mock: {
        translatorIncident: INCIDENT_TRANSLATION,
        translatorCompatible: COMPATIBLE_TRANSLATION,
        translatorPartialMention: PARTIAL_MENTION_TRANSLATION,
        title: MOCK_TITLE_REPLY,
        slowModelReply: MOCK_MODEL_REPLY,
        slowModelDelayMs: MOCK_SLOW_DELAY_MS,
        note: 'translator response is chosen by the learner instruction in the user prompt (接着证明Or.inr → incident reply; 看 h 能推出什么 → note mentioning remainder; otherwise compatible intro h + 先引入 h。); the 【反馈】 message falls through to the slow model and is recorded',
      },
    },
  }
  const metaCtx = {
    beforeRevision: BEFORE_REV_RESOLVED,
    afterRevision: AFTER_REV_RESOLVED,
    afterCommits: AFTER_COMMITS,
    beforeWorktreeDirty: FINAL_BEFORE_DIRTY,
    afterWorktreeDirty: FINAL_AFTER_DIRTY,
    afterRuntimeDirty: FINAL_AFTER_RUNTIME_DIRTY,
    afterCodeDirty: FINAL_AFTER_CODE_DIRTY,
    beforeKernelSha,
    afterKernelSha,
    beforeKernelVersion,
    afterKernelVersion,
    dshVersion,
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    viewport: VIEWPORT,
  }

  for (const side of capturedSides) {
    try { runSideChecks(side, results[side]) } catch (error) {
      check(`${side}-harness: checks executed without exception`, false, { error: String((error && error.stack) || error) })
      console.log('CHECK ERROR (' + side + '): ' + String((error && error.stack) || error))
    }
  }
  if (capturedSides.includes('before') && capturedSides.includes('after')) {
    try { runCompareChecks(results.before, results.after, metaCtx) } catch (error) {
      check('compare-harness: checks executed without exception', false, { error: String((error && error.stack) || error) })
      console.log('CHECK ERROR (compare): ' + String((error && error.stack) || error))
    }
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
    const payload = payloadFor(side)
    fs.writeFileSync(path.join(DIR, `${side}-verify.json`), JSON.stringify(payload, null, 2) + '\n', 'utf8')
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
      console.log(`- ${side}-${key}: proofId=${r.proofId || '-'} · card=${last && last.lastFence ? last.lastFence.kind + ':' + last.lastFence.statusData : '(none)'} · fast=${r.fastEventsAll.map((e) => e.rule).join(',') || '-'} · mock=${JSON.stringify(r.mockCounts)} · state(body=${r.finalState.proof_body_len},stage=${r.finalState.proof_stage[PROOF_ID] ?? '-'},lastCard=${r.finalState.last_card || '-'})`)
    }
  }
  if (failures.length > 0) process.exitCode = 1
} finally {
  try { if (ws !== null) ws.close() } catch { /* gone */ }
  try { if (currentInfo !== null) await stopScenario(currentInfo) } catch { /* best effort */ }
  try { browser.kill('SIGKILL') } catch { /* gone */ }
  await sleep(700)
}
