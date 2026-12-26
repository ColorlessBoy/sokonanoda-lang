/**
 * #361 Before/After real-application evidence: 转证明 becomes a deterministic
 * live script (`proof-from-choice`), no proof-bank matching/fallback; the proof
 * card's meta question is a read-only explanation; auto-interleave no longer
 * falls across chapters to an unrelated I.1 proof.
 *
 * Five real-app scenarios on isolated DSH Web instances per side (Before =
 * baseline commit 1915a470 in /tmp/proofnatural-before-wt; After = the ticket
 * worktree HEAD at capture time: 879b3750 feat → fb81cdd3 docs → 1ed34802 fix
 * (derived-proof resume) → f9eb3a2e fix (resumed derived cards keep the
 * original-question lead)). Each scenario
 * starts from a FRESH isolated data dir with the same seeded engine state;
 * every action is a real composer send, a real proof-card inline input + submit
 * click, or a real CDP mouse click; readings come from the rendered DOM at
 * 1440x1000 (zh-CN, light theme), the quiz state file, `decisions.jsonl`, mock
 * LLM request records and the Host server log; screenshots are captured from
 * the real app.
 *
 *   a-button                seed issued_qid=I.11.symdiff-4; `继续做题` → the
 *                           question card; `换一题` → I.11.symdiff-sdiff-1 (old
 *                           I.11.symdiff-4 card stays on screen); real-click the
 *                           OLD card's 【转证明】 button.
 *                           Before: proof card = cross-chapter I.1 fallback
 *                                   (set-theory/I.1/.../singleton_eq_singleton_iff),
 *                                   no original-question lead.
 *                           After:  live-derived I.11 card
 *                                   from-choice/I.11.symdiff-4/symmDiff_univ
 *                                   (title `I.11.symdiff-4 · 全集是补（方程形态）`,
 *                                   source unit46:130, target theorem statement,
 *                                   `def symmDiff` + demo lemmas in template) with
 *                                   the 3-line original-question lead before it.
 *   b-typed                 seed issued_qid=I.11.symdiff-sdiff-1,
 *                           skipped=['I.11.symdiff-4'], last_card='question';
 *                           hand-type the exact message `> I.11.symdiff-4\n\n转证明`.
 *                           Before: slow mock model reply only (no card, no fast
 *                                   event, model=1, translator=0, state untouched).
 *                           After:  fast proof-switch → same derived card + lead
 *                                   as a-button, 0 model / 0 translator.
 *   c-no-proof              same seed as b-typed; type `> I.1.ext-2\n\n转证明`
 *                           (Set.ext axiom question, no derivable theorem).
 *                           Before: slow mock model reply only.
 *                           After:  fast proof-switch, NO card, text-only notice
 *                                   (`「I.1.ext-2」这道选择题没能现场转出对应的证明题…`),
 *                                   0 model / 0 translator; issued_qid / issued_proof /
 *                                   proof_body / last_card preserved, last_decision
 *                                   no-proof. Not a fallback to any other proof.
 *   d-meta-step             same as a-button → old I.11.symdiff-4 【转证明】 card.
 *                           After:  card inline input + 【提交】 `apply Set.ext` →
 *                                   real kernel accepts → open goal card stage 1
 *                                   (1 goal, `(x' : α) → x' ∈ symmDiff α A (@Set.univ α) ↔
 *                                   x' ∈ (fun (x : α) => ¬ (A x))`, proof_body
 *                                   ["apply Set.ext"]); then card inline input +
 *                                   【提交】 the meta question `题目不是这个吗？A △ univ
 *                                   与下面哪个集合相等？` → read-only goal note
 *                                   (`action:meta`, candidates 0, no proof-try, no
 *                                   translator, body/reject unchanged) naming the
 *                                   original question + answer + current theorem.
 *                           Before: old card is the I.1 fallback; the same meta
 *                                   question gets the old generic read-only check
 *                                   note (no I.11.symdiff-4 / answer / theorem info;
 *                                   advisor candidates were generated).
 *   e-interleave            unit46 closure: all I.11 bank proofs done, 8 answered
 *                           questions with LAST = I.11.symdiff-sdiff-1, calibration
 *                           done, all lessons taught, issued_qid=null; send
 *                           `继续做题` (continue → no --no-proof, so proof
 *                           interleaving runs).
 *                           Before: auto-interleave emits the cross-chapter I.1
 *                                   fallback `set-theory/I.1/unit02-subsets-empty/
 *                                   singleton_ne_empty` (the 18:06 incident).
 *                           After:  auto-interleave derives the same-chapter card
 *                                   from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl
 *                                   with the 3-line lead starting `原选择题
 *                                   「I.11.symdiff-sdiff-1」：…`; flow.lastExercise 8.
 *
 * NOTE on the e-interleave seed: the lead's first draft seed had 8 I.11 answers
 * only; in Baseline `proof_candidates()` is gated on `minChoicePerKp=3`, so 8
 * I.11-only answers leave the candidate pool EMPTY and Before does not
 * interleave at all (it emits the next I.11 choice question `I.11.distrib-4`).
 * To reproduce the real 18:06 incident (where earlier answers from other
 * chapters had already made the I.1 proofs "ready"), the seed keeps the 8
 * answered questions and `flow.lastExercise=0` but uses 3 earlier answered
 * `I.1.empty-1..3` (kp.i1.empty ×3) + the 5 unit46 questions ending in
 * `I.11.symdiff-sdiff-1`. With that seed Before emits EXACTLY
 * `singleton_ne_empty` (the incident's proof id) and After derives
 * `sdiff_eq_inter_compl`; `flow.lastExercise` is 8 on both sides.
 *
 *   node reports/2026-12-26-proof-natural/capture.mjs
 *
 * Env overrides (all optional; both prefixed and short names are accepted):
 *   PROOFNATURAL_SIDE / SIDE          before | after | both (default both)
 *   PROOFNATURAL_SCENARIOS / SCENARIOS comma list of keys or `<side>-<key>`, e.g.
 *                                     a-button,e-interleave
 *                                     before-d-meta-step,after-d-meta-step
 *   PROOFNATURAL_BEFORE_WT            baseline worktree (default
 *                                     /tmp/proofnatural-before-wt; created from
 *                                     PROOFNATURAL_BEFORE_REV if missing)
 *   PROOFNATURAL_BEFORE_REV           baseline revision (default 1915a470)
 *   PROOFNATURAL_CAP / CAP            scratch dir under /tmp/proofnatural*
 *                                     (default /tmp/proofnaturalcap)
 *   PROOFNATURAL_PORT_BASE            first DSH Web port (default 4160; before
 *                                     uses +0..+4, after uses +20..+24)
 *   PROOFNATURAL_MOCK_PORT_BASE       first mock LLM port (default 4260; before
 *                                     +0..+4, after +20..+24)
 *   PROOFNATURAL_CDP_PORT             headless Chrome CDP port (default 9396)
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
const REPORT_REL = 'reports/2026-12-26-proof-natural'
const BEFORE_WT = process.env.PROOFNATURAL_BEFORE_WT || process.env.BEFORE_WT || '/tmp/proofnatural-before-wt'
const BEFORE_REV = process.env.PROOFNATURAL_BEFORE_REV || '1915a470'
const CAP = path.resolve(process.env.PROOFNATURAL_CAP || process.env.CAP || '/tmp/proofnaturalcap')
const SIDE = String(process.env.PROOFNATURAL_SIDE || process.env.SIDE || 'both').toLowerCase()
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const PORT_BASE = Number(process.env.PROOFNATURAL_PORT_BASE || 4160)
const MOCK_PORT_BASE = Number(process.env.PROOFNATURAL_MOCK_PORT_BASE || 4260)
const CDP_PORT = Number(process.env.PROOFNATURAL_CDP_PORT || 9396)
const VIEWPORT = { width: 1440, height: 1000 }
const LOCALE = 'zh-CN'
const THEME = 'light (default)'

const DEFAULT_KERNEL = '/Users/penglingwei/Documents/lean/sokonanoda/sokonanoda-lang/target/release/sokonanoda'
const BEFORE_KERNEL = process.env.SOKONANODA_BEFORE_BIN || process.env.SOKONANODA_BIN || DEFAULT_KERNEL
const AFTER_KERNEL = process.env.SOKONANODA_AFTER_BIN || process.env.SOKONANODA_BIN || DEFAULT_KERNEL

const QID = 'I.11.symdiff-4'
const SDIFF_QID = 'I.11.symdiff-sdiff-1'
const NO_PROOF_QID = 'I.1.ext-2'
const META_QUESTION = '题目不是这个吗？A △ univ 与下面哪个集合相等？'
const APPLY_STEP = 'apply Set.ext'
const TYPED_TO_PROOF = `> ${QID}\n\n转证明`
const BUTTON_TO_PROOF = `> ${QID} · 转证明题`
const TYPED_NO_PROOF = `> ${NO_PROOF_QID}\n\n转证明`
const SEED_HISTORY_QIDS = ['I.11.symdiff-1', 'I.11.symdiff-2', 'I.11.symdiff-3']
/* e-interleave: 3 earlier I.1 answers (kp.i1.empty ×3, so Baseline's proof
 * candidate gate is ready) + the 5 unit46 questions ending in sdiff-1. */
const INTERLEAVE_HISTORY = [
  'I.1.empty-1', 'I.1.empty-2', 'I.1.empty-3',
  'I.11.symdiff-1', 'I.11.symdiff-2', 'I.11.symdiff-3', 'I.11.symdiff-4', 'I.11.symdiff-sdiff-1',
]

const DERIVED = {
  symdiff4: {
    qid: QID,
    id: 'from-choice/I.11.symdiff-4/symmDiff_univ',
    theorem: 'symmDiff_univ',
    title: 'I.11.symdiff-4 · 全集是补（方程形态）',
    source: 'courses/set-theory/units/I.11/unit46-symmetric-difference.sokonanoda:130',
    statement: 'symmDiff α A (@Set.univ α) = (fun (x : α) => ¬ (A x))',
    reading: 'A △ univ = Aᶜ',
    formal: 'symmDiff α A (@Set.univ α) = (fun (x : α) => ¬ (A x))',
    prompt: '`A △ univ` 与下面哪个集合相等？',
    answerLabel: 'B',
    answerText: '`Aᶜ`',
  },
  sdiff1: {
    qid: SDIFF_QID,
    id: 'from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl',
    theorem: 'sdiff_eq_inter_compl',
    titlePrefix: 'I.11.symdiff-sdiff-1 · A \\ B = A ∩ Bᶜ',
    source: 'courses/set-theory/units/I.11/unit28-set-algebra.sokonanoda:60',
    statement: 'A \\ B = A ∩ Bᶜ',
    reading: 'A △ B = (A ∪ B) ∩ (A ∩ B)ᶜ',
    answerLabel: 'C',
    answerText: '(A ∪ B) ∩ (A ∩ B)ᶜ',
    promptBits: ['把 A △ B 写成', '得到哪个表达式'],
  },
}
const BEFORE_I1_FALLBACK = 'set-theory/I.1/unit01-sets-membership/singleton_eq_singleton_iff'
const BEFORE_INTERLEAVE = 'set-theory/I.1/unit02-subsets-empty/singleton_ne_empty'

const MOCK_MODEL_REPLY = '这是慢模型的通用回复（capture mock）。'
const MOCK_TITLE_REPLY = '做题会话'
const MOCK_TRANSLATOR_REPLY = JSON.stringify({ step: "exact hwc' a", note: "用 hwc' a 收尾即可" })
const MOCK_SLOW_DELAY_MS = 1400

const SCENARIO_KEYS = ['a-button', 'b-typed', 'c-no-proof', 'd-meta-step', 'e-interleave']
const SCENARIO_DESCRIPTIONS = {
  'a-button': '继续做题 → 换一题 → real-click the OLD I.11.symdiff-4 card 【转证明】 button',
  'b-typed': 'hand-type `> I.11.symdiff-4\\n\\n转证明` and submit',
  'c-no-proof': 'hand-type `> I.1.ext-2\\n\\n转证明` (no derivable theorem; current question preserved)',
  'd-meta-step': 'same as a-button → card inline `apply Set.ext` → card inline meta question `题目不是这个吗？…`',
  'e-interleave': 'unit46 closure seed → 继续做题 (auto-interleave; no --no-proof)',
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
    proofLines: lines.filter((line) => /proof-|proof |advisor|consult|close|rewind|reopen|interleave/.test(line)),
    proofTries: lines.filter((line) => /\bproof-try\b/.test(line)),
    proofTriesRejected: lines.filter((line) => /\bproof-try-rejected\b/.test(line)),
    advisors: lines.filter((line) => /\bproof-advisor/.test(line)),
    translates: lines.filter((line) => /\bproof-translat|\bproof-plan\b/.test(line)),
    slowLines: lines.filter((line) => /\bslow |guard:|route=slow/.test(line)),
  }
}
function serverLogOf(logPath) {
  const lines = logLinesSince(logPath, 0)
  return Object.assign(serverLogSlice(lines), { tail: lines.slice(-50).join('\n') })
}

/* ------------------------------------------------------- worktrees/kernels */
if (!path.isAbsolute(CAP) || !CAP.startsWith('/tmp/proofnatural')) {
  throw new Error('PROOFNATURAL_CAP must be an absolute scratch dir under /tmp/proofnatural*, got ' + JSON.stringify(CAP))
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

/* --------------------------------------------------- scenario table / seeds */
const SCENARIOS = [
  {
    key: 'a-button',
    steps: [
      { name: 'continue', kind: 'send', text: '继续做题' },
      { name: 'swap', kind: 'send', text: '换一题' },
      { name: 'to-proof', kind: 'click', fenceCode: QID, selector: 'button[data-action="to-proof"]', shot: 'a-button.png', userIndex: 0 },
    ],
  },
  {
    key: 'b-typed',
    steps: [
      { name: 'typed', kind: 'send', text: TYPED_TO_PROOF, shot: 'b-typed.png', userIndex: 0 },
    ],
  },
  {
    key: 'c-no-proof',
    steps: [
      { name: 'typed', kind: 'send', text: TYPED_NO_PROOF, shot: 'c-no-proof.png', userIndex: 0 },
    ],
  },
  {
    key: 'd-meta-step',
    steps: [
      { name: 'continue', kind: 'send', text: '继续做题' },
      { name: 'swap', kind: 'send', text: '换一题' },
      { name: 'to-proof', kind: 'click', fenceCode: QID, selector: 'button[data-action="to-proof"]', shot: 'd1-proof.png', userIndex: 0 },
      { name: 'apply-step', kind: 'card-submit', text: APPLY_STEP, only: 'after', shot: 'd2-step.png' },
      { name: 'meta-question', kind: 'card-submit', text: META_QUESTION, shot: 'd3-meta.png' },
      { name: 'continue-after-meta', kind: 'send', text: '继续做题', shot: 'd4-continue.png' },
      { name: 'resume-proof', kind: 'send', text: '回到证明', shot: 'd5-resume.png' },
    ],
  },
  {
    key: 'e-interleave',
    steps: [
      { name: 'continue', kind: 'send', text: '继续做题', shot: 'e-interleave.png', userIndex: 0 },
    ],
  },
]
const KEYS = SCENARIOS.map((item) => item.key)

const SIDE_LABEL = SIDE === 'both' ? 'both' : SIDE
if (!['before', 'after', 'both'].includes(SIDE)) throw new Error('PROOFNATURAL_SIDE must be before|after|both, got ' + JSON.stringify(SIDE))
const selectedRaw = String(process.env.PROOFNATURAL_SCENARIOS || process.env.SCENARIOS || '')
  .split(',').map((item) => item.trim()).filter((item) => item !== '')
function keyMatches(key, side) {
  if (selectedRaw.length === 0) return true
  return selectedRaw.includes(key) || selectedRaw.includes(`${side}-${key}`)
}
const sides = SIDE === 'both' ? ['before', 'after'] : [SIDE]
for (const side of sides) {
  if (!KEYS.some((key) => keyMatches(key, side))) {
    throw new Error(`PROOFNATURAL_SCENARIOS selected no scenario for side ${side}: ` + selectedRaw.join(','))
  }
}

function allI11ProofIds(worktree) {
  const bank = readJson(path.join(worktree, 'courses/set-theory/knowledge/data/proof-exercises.json'), {})
  return (Array.isArray(bank.exercises) ? bank.exercises : [])
    .filter((item) => item && item.chapter === 'I.11' && typeof item.id === 'string')
    .map((item) => item.id)
}
function allLessonKeys(worktree) {
  const data = readJson(path.join(worktree, 'courses/set-theory/knowledge/data/lessons.json'), {})
  return (Array.isArray(data.lessons) ? data.lessons : [])
    .filter((item) => item && typeof item.chapter === 'string' && typeof item.unit === 'string')
    .map((item) => `${item.chapter}|${item.unit}`)
}
const I11_PROOF_IDS_BY_SIDE = { before: allI11ProofIds(BEFORE_WT), after: allI11ProofIds(REPO) }
const LESSON_KEYS_BY_SIDE = { before: allLessonKeys(BEFORE_WT), after: allLessonKeys(REPO) }
const LESSON_KEYS = LESSON_KEYS_BY_SIDE.before
const I11_PROOF_IDS = I11_PROOF_IDS_BY_SIDE.before

/* Common seed: sequential mode; history symdiff-1..3 answered; no proof in
 * flight; no code issued; skipped=[]; proof_done {}; last_card='question'. */
function buildSeed(key, side) {
  const state = {
    version: 1,
    session: '',
    order_mode: 'sequential',
    issued_qid: null,
    issued_at: null,
    issued_code: null,
    history: SEED_HISTORY_QIDS.map((qid) => ({ qid, choice: 1, correct: true, at: '2020-01-01T00:00:00Z' })),
    flow: { served: 0, lastExercise: 0 },
    issued_proof: null,
    proof_body: [],
    proof_stage: {},
    proof_done: {},
    proof_skipped: [],
    skipped: [],
    last_card: 'question',
    last_decision: null,
    calibration: { step: 0, done: false },
    taught: {},
  }
  if (key === 'a-button' || key === 'd-meta-step') {
    state.issued_qid = QID
    state.issued_at = '2026-12-26T00:00:00Z'
  }
  if (key === 'b-typed' || key === 'c-no-proof' || key === 'e-interleave') {
    if (key !== 'e-interleave') {
      state.issued_qid = SDIFF_QID
      state.issued_at = '2026-12-26T00:00:00Z'
      state.skipped = [QID]
    }
  }
  if (key === 'e-interleave') {
    state.issued_qid = null
    state.issued_at = null
    state.last_card = null
    state.history = INTERLEAVE_HISTORY.map((qid) => ({ qid, choice: 1, correct: true, at: '2020-01-01T00:00:00Z' }))
    state.flow = { served: 0, lastExercise: 0 }
    state.proof_done = Object.fromEntries((I11_PROOF_IDS_BY_SIDE[side] || []).map((id) => [id, true]))
    state.calibration = { step: 6, done: true }
    state.taught = Object.fromEntries((LESSON_KEYS_BY_SIDE[side] || []).map((k) => [k, true]))
  }
  return state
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
/* One local mock for proof-translator, session title and the slow model.
 *   - translator requests (system contains `tactic 翻译器`) → MOCK_TRANSLATOR_REPLY
 *   - session-title requests (`Create a concise title…`) → MOCK_TITLE_REPLY (immediate)
 *   - everything else (the slow agent model, streaming SSE) → MOCK_MODEL_REPLY
 *     after MOCK_SLOW_DELAY_MS.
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
      const kind = isTranslate ? 'translator' : (isTitle ? 'title' : 'model')
      const content = kind === 'translator' ? MOCK_TRANSLATOR_REPLY : (kind === 'title' ? MOCK_TITLE_REPLY : MOCK_MODEL_REPLY)
      const stream = parsed?.stream === true
      const entry = {
        at: new Date().toISOString(), kind, translator: kind === 'translator', stream,
        model: String(parsed?.model ?? ''), systemHead: norm(system).slice(0, 140), userHead: norm(flat).slice(-200),
        delayMs: kind === 'model' ? MOCK_SLOW_DELAY_MS : 0,
      }
      requests.push(entry)
      fs.appendFileSync(logFile, JSON.stringify(entry) + '\n')
      const send = () => {
        if (!stream) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            id: 'chatcmpl-proofnatural-' + requests.length, object: 'chat.completion',
            created: Math.floor(Date.now() / 1000), model: entry.model || 'capture-mock',
            choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
          }))
          return
        }
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
        const base = { id: 'chatcmpl-proofnatural-' + requests.length, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: entry.model || 'capture-mock' }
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
 * "proof-step-input"]`) and real-click its 【提交】 button (`button[data-action=
 * "proof-submit"]`). This is the real "submit in the card" path: the button
 * sends `> <proofId> · 提交这一步\n<text>` through the composer. If the first
 * `Input.insertText` does not reach the React textarea state, a native-value
 * fallback is applied and recorded (`usedFallback`) — checks require the real
 * path (usedFallback=false) for the final evidence. */
async function typeInCardAndSubmit(d, text) {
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
    return { ok: true, fenceCount: fences.length, proofId, proofIdText: pidText, kind: f.getAttribute('data-learn-card-fence') || '', valueBefore: String(ta.value || ''), submitPresent: btn !== null, submitDisabled: btn === null ? null : btn.disabled === true };
  })()`)
  if (!pre || pre.ok !== true) return { ok: false, ...(pre || {}) }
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
    return { valueAfter: ta === null ? null : String(ta.value || ''), submitPresent: btn !== null, submitDisabled: btn === null ? null : btn.disabled === true };
  })()`)
  let usedFallback = false
  if (mid === null || mid.error !== undefined || mid.valueAfter !== text || mid.submitDisabled !== false) {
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
      return { valueAfter: ta === null ? null : String(ta.value || ''), submitPresent: btn !== null, submitDisabled: btn === null ? null : btn.disabled === true };
    })()`)
  }
  const click = await clickInFence(d, null, 'button[data-action="proof-submit"]')
  return { ok: true, ...pre, mid, usedFallback, click }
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
    const card = await typeInCardAndSubmit(d, step.text)
    turn.card = card
    turn.sent = card && card.proofId ? `> ${card.proofId} · 提交这一步\n${step.text}` : null
    if (card === null || card.ok !== true || card.click === null || card.click.clicked !== true || card.mid === null || card.mid.valueAfter !== step.text || card.mid.submitDisabled !== false) {
      turn.error = 'card inline submit did not complete'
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
  turn.lastUser = lastUser
  turn.stateBefore = stateBefore
  turn.state = stateAfter
  turn.stateUnchanged = JSON.stringify(stateAfterRaw) === JSON.stringify(stateBeforeRaw)
  turn.fastEvents = fastSummary(newFastEvents)
  turn.newDecisions = newDecisions
  turn.newMockRequests = newMockRequests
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
      console.log(`  · ${step.name} ${turnMsLabel(turn)} card=${turn.lastFence ? turn.lastFence.kind : '(none)'}${turn.lastFence && turn.lastFence.proofId ? ':' + turn.lastFence.proofId : ''} fast=${turn.fastEvents.map((e) => e.rule).join(',') || '-'} newMock=${JSON.stringify(turn.mockCounts)} state(qid=${turn.state.issued_qid || '-'},proof=${turn.state.issued_proof || '-'},body=${turn.state.proof_body_len},lastCard=${turn.state.last_card || '-'})`)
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

function turnMsLabel(turn) {
  return `${turn.turnMs}ms`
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
function leadOf(t) { return norm(t && t.leadText) }
function fullOf(t) { return norm(t && t.assistantFull) }
function noteOf(t) { const f = L(t); return norm(f !== null ? f.noteText : '') }
function goalTextOf(t) { const f = L(t); return f !== null && Array.isArray(f.goals) && f.goals.length > 0 ? norm(f.goals[0].text) : '' }
function userHay(t) {
  const u = t && t.lastUser ? t.lastUser : null
  return u === null ? '' : norm([u.text, u.raw, ...(u.quotes || [])].join(' '))
}
function userMentions(t, parts) {
  const s = userHay(t)
  return parts.every((part) => s.includes(norm(part)))
}
function lastProofId(t) { const f = L(t); return f !== null ? String(f.proofId || '') : '' }
function isProofCard(t, expectedId) { const f = L(t); return f !== null && f.kind === 'proof' && f.proofId === expectedId }
function proofInFlight(st, pid, bodyLen) {
  return st !== null && st !== undefined && st.issued_proof === pid && st.proof_body_len === bodyLen && st.proof_done[pid] !== true
}
function historyOk(st, key) {
  const expected = key === 'e-interleave' ? INTERLEAVE_HISTORY : SEED_HISTORY_QIDS
  return st !== null && st !== undefined && st.history_len === expected.length && st.history_qids.join(',') === expected.join(',')
    && st.history.every((entry) => entry && entry.correct === true && entry.choice === 1)
}
function skippedQidOk(st) {
  return st !== null && st !== undefined && Array.isArray(st.skipped) && st.skipped.length === 1 && st.skipped[0] === QID
}
function derivedStateOk(st, expected) {
  return st !== null && st !== undefined && st.issued_proof === expected.id && st.proof_body_len === 0
    && Array.isArray(st.derived_proofs) && st.derived_proofs.includes(expected.id) && st.last_card === 'proof'
}
function decisionDerivedSwitchOk(st, expected, fromQid) {
  const d = st !== null && st !== undefined ? st.last_decision : null
  return d !== null && typeof d === 'object' && d.reason === 'proof-switch' && d.proofId === expected.id
    && d.derived === true && d.from === fromQid && d.theorem === expected.theorem && d.fallback === undefined
}
function fastProofDerivedOk(t, expected, fromQid) {
  const p = fastProofOf(t)
  return p !== null && p.outcome === 'note' && p.stage === 0 && p.source === 'proof-switch'
    && p.from === fromQid && p.derived === true && p.theorem === expected.theorem && p.choiceQid === fromQid
}
function fastProofNoProofOk(t, qid, detail) {
  const p = fastProofOf(t)
  return p !== null && p.outcome === 'none' && p.stage === 0 && p.source === 'proof-switch'
    && p.from === qid && p.detail === detail
}
function decisionNoProofOk(st, qid, detail) {
  const d = st !== null && st !== undefined ? st.last_decision : null
  return d !== null && typeof d === 'object' && d.reason === 'no-proof' && d.from === qid && d.detail === detail
}
function proofCardSymDiff4Ok(t) {
  const f = L(t)
  if (f === null || f.kind !== 'proof' || f.proofId !== DERIVED.symdiff4.id) return false
  const heading = norm(f.headingText)
  const statement = norm(f.statementText)
  const source = norm(f.sourceText)
  return heading.includes(DERIVED.symdiff4.title)
    && statement.includes('theorem symmDiff_univ') && statement.includes(DERIVED.symdiff4.statement)
    && source.includes(DERIVED.symdiff4.source)
}
function leadSymDiff4Ok(t) {
  const s = leadOf(t)
  return s.includes('原选择题「I.11.symdiff-4」：') && s.includes('A △ univ 与下面哪个集合相等？')
    && s.includes('正确选项：B. Aᶜ（读作 A △ univ = Aᶜ）')
    && s.includes('现场转出的证明题：symmDiff_univ（A △ univ = Aᶜ）')
    && s.includes('下面证明的是原题对应的定理：symmDiff α A (@Set.univ α) = (fun (x : α) => ¬ (A x))')
}
function proofCardSdiff1Ok(t) {
  const f = L(t)
  if (f === null || f.kind !== 'proof' || f.proofId !== DERIVED.sdiff1.id) return false
  const heading = norm(f.headingText)
  const statement = norm(f.statementText)
  const source = norm(f.sourceText)
  return heading.includes(DERIVED.sdiff1.titlePrefix)
    && statement.includes('theorem sdiff_eq_inter_compl') && statement.includes('A \\ B = A ∩ Bᶜ')
    && source.includes(DERIVED.sdiff1.source)
}
function leadSdiff1Ok(t) {
  const s = leadOf(t)
  return s.includes('原选择题「I.11.symdiff-sdiff-1」：')
    && s.includes('把 A △ B 写成') && s.includes('得到哪个表达式')
    && s.includes('正确选项：C. (A ∪ B) ∩ (A ∩ B)ᶜ（读作 A △ B = (A ∪ B) ∩ (A ∩ B)ᶜ）')
    && s.includes('现场转出的证明题：sdiff_eq_inter_compl（A △ B = (A ∪ B) ∩ (A ∩ B)ᶜ）')
    && s.includes('下面证明的是原题对应的定理：A \\ B = A ∩ Bᶜ')
}
function leadBeforeCard(t) {
  const lead = leadOf(t)
  const full = fullOf(t)
  return lead !== '' && full.startsWith(lead)
}
function noticeNoProofOk(t) {
  const s = leadOf(t)
  return s.includes(`「${NO_PROOF_QID}」这道选择题没能现场转出对应的证明题`)
    && s.includes('source/题库里没有匹配的定理')
    && s.includes('没有换题，当前题目保持不动')
    && s.includes('可以继续当前题目，或说「证明题」另开一道')
}
function metaNoteAfterOk(t) {
  const s = noteOf(t)
  return s.includes('是的，这张证明卡就是由原选择题现场转出的同一道题：')
    && s.includes('原选择题「I.11.symdiff-4」：A △ univ 与下面哪个集合相等？')
    && s.includes('正确选项：B. Aᶜ，读作 A △ univ = Aᶜ')
    && s.includes('当前证明题：symmDiff_univ：symmDiff α A (@Set.univ α) = (fun (x : α) => ¬ (A x))')
    && s.includes('没有改证明体（仍停在第 1 步，还差 1 个目标）')
    && s.includes('也没有判分、没有调用翻译器')
}
function metaNoteBeforeOk(t) {
  const s = noteOf(t)
  return s.includes('还差 1 个目标') && s.includes('证明还没闭合')
    && !s.includes('原选择题') && !s.includes('I.11.symdiff-4') && !s.includes('symmDiff_univ') && !s.includes('当前证明题')
}
function editedNoneOf(s, needles) {
  const hay = norm(s)
  return needles.every((needle) => !hay.includes(norm(needle)))
}
function turnClickOk(t) {
  return t !== null && t !== undefined && t.click !== undefined && t.click.clicked === true && t.error === undefined
}
function turnFastOk(t, rule) { return fastOf(t).length === 1 && fastRuleOf(t) === rule }
function shotsOk(r, expectedCount) {
  const shots = r && Array.isArray(r.screenshots) ? r.screenshots : []
  return shots.length === expectedCount && shots.every((s) => s.exists === true && s.bytes > 5000 && s.shotInfo !== null && s.shotInfo.fits === true)
}
function sideModelZero(r) {
  return r !== null && r !== undefined && r.mockCounts.translator === 0 && r.mockCounts.model === 0
}
function sideNoProofSwitchFast(r) {
  return r !== null && r !== undefined && Array.isArray(r.fastEventsAll) && r.fastEventsAll.every((entry) => entry.rule !== 'proof-switch')
    && Array.isArray(r.serverLog?.routeLines) && r.serverLog.routeLines.every((line) => !/route=(?:card|fast):proof-switch/.test(line))
}
function serverHasRoute(r, regex) {
  return r !== null && r !== undefined && Array.isArray(r.serverLog?.routeLines) && r.serverLog.routeLines.some((line) => regex.test(line))
}
function noCardLogOk(t) {
  const cards = t && t.newServerLog ? t.newServerLog.cardLines : []
  return cards.length === 1 && !/card=1/.test(cards[0])
}
function cardLogOk(t, kind) {
  const cards = t && t.newServerLog ? t.newServerLog.cardLines : []
  return cards.length === 1 && /card=1/.test(cards[0]) && cards[0].includes(`kind=${kind}`)
}

function runBeforeChecks(R) {
  const ok = (label, condition, detail) => check(`before-${label}`, condition, detail)

  /* ---------------------------------------------------------- a-button */
  {
    const r = R['a-button']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('a-button: capture completed', false, { error: r && r.error }); }
    else {
      const c = turnOf(r, 'continue'); const sw = turnOf(r, 'swap'); const tp = turnOf(r, 'to-proof')
      const fc = c !== undefined ? L(c) : null
      ok('a-button: 继续做题 re-issues the seeded question I.11.symdiff-4', fc !== null && fc.kind === 'question' && fc.code === QID && fc.optionCount === 4 && c.state.issued_qid === QID && fastRuleOf(c) === 'next', { kind: fc && fc.kind, code: fc && fc.code, options: fc && fc.optionCount, issued_qid: c && c.state.issued_qid, fast: c && fastOf(c) })
      const fsw = sw !== undefined ? L(sw) : null
      const oldCard = sw !== undefined ? (sw.dom.fences || []).find((f) => f.kind === 'question' && f.code === QID) || null : null
      ok('a-button: 换一题 skips I.11.symdiff-4 → I.11.symdiff-sdiff-1, old I.11.symdiff-4 card stays with a 【转证明】 button', fsw !== null && fsw.kind === 'question' && fsw.code === SDIFF_QID && fsw.optionCount === 4 && oldCard !== null && oldCard.isLast === false && oldCard.buttons.some((b) => b.action === 'to-proof' && b.label.includes('转证明')) && sw.state.issued_qid === SDIFF_QID && skippedQidOk(sw.state) && historyOk(sw.state, 'a-button'), { last: fsw && { kind: fsw.kind, code: fsw.code, options: fsw.optionCount }, oldCard: oldCard && { code: oldCard.code, isLast: oldCard.isLast, buttons: oldCard.buttons.map((b) => b.action + ':' + b.label) }, issued_qid: sw && sw.state.issued_qid, skipped: sw && sw.state.skipped })
      ok('a-button: real-click on the OLD card 转证明 sends "> I.11.symdiff-4 · 转证明题"', turnClickOk(tp) && tp.click.wasLastFence === false && tp.click.fenceCode === QID && tp.click.action === 'to-proof' && tp.click.label === '转证明' && userMentions(tp, [QID, '转证明题']) && fastOf(tp).length === 1 && norm(fastOf(tp)[0].text) === norm(BUTTON_TO_PROOF), { click: tp && tp.click, lastUser: tp && tp.lastUser, fastText: fastOf(tp).map((e) => e.text) })
      ok('a-button: 【转证明】 falls back to the cross-chapter I.1 proof card (no live derivation)', turnFastOk(tp, 'proof-switch') && isProofCard(tp, BEFORE_I1_FALLBACK) && tp.newCard === true && L(tp).proofId.startsWith('set-theory/I.1/') && L(tp).proofId !== DERIVED.symdiff4.id, { kind: L(tp) && L(tp).kind, proofId: lastProofId(tp), fast: tp && fastOf(tp) })
      ok('a-button: no original-question lead; plain decision (no derived/from/theorem), no fast proof meta', leadOf(tp) === '' && editedNoneOf(fullOf(tp), ['原选择题', '现场转出的证明题', 'symmDiff_univ']) && decisionPlainSwitchOk(tp.state, BEFORE_I1_FALLBACK) && fastProofOf(tp) === null && tp.state.derived_proofs.length === 0, { lead: tp && tp.leadText, last_decision: tp && tp.state.last_decision, fastProof: fastProofOf(tp), derived: tp && tp.state.derived_proofs })
      ok('a-button: issued_qid stays I.11.symdiff-sdiff-1; cross-chapter proof in flight; history/skipped unchanged', tp.state.issued_qid === SDIFF_QID && skippedQidOk(tp.state) && historyOk(tp.state, 'a-button') && proofInFlight(tp.state, BEFORE_I1_FALLBACK, 0) && tp.state.last_card === 'proof', { issued_qid: tp && tp.state.issued_qid, skipped: tp && tp.state.skipped, issued_proof: tp && tp.state.issued_proof, body: tp && tp.state.proof_body_len, last_card: tp && tp.state.last_card })
      ok('a-button: fast path only (0 translator / 0 model calls)', sideModelZero(r) && serverHasRoute(r, /route=card:proof-switch/), { mockCounts: r.mockCounts, routes: r.serverLog.routeLines })
      ok('a-button: screenshots captured (a-button.png)', shotsOk(r, 1), r.screenshots)
    }
  }

  /* ---------------------------------------------------------- b-typed */
  {
    const r = R['b-typed']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('b-typed: capture completed', false, { error: r && r.error }); }
    else {
      const t = turnOf(r, 'typed'); const f = t !== undefined ? L(t) : null
      ok('b-typed: hand-typed "> I.11.symdiff-4\\n\\n转证明" falls through to the slow mock model (no fast event)', t !== undefined && fastOf(t).length === 0 && t.newMockRequests.some((q) => q.kind === 'model') && t.newMockRequests.every((q) => q.kind !== 'translator') && t.mockCounts.model >= 1 && t.mockCounts.translator === 0 && leadOf(t).includes(norm(MOCK_MODEL_REPLY)) && sideNoProofSwitchFast(r), { fast: t && fastOf(t), newMock: t && t.newMockRequests.map((q) => q.kind), lead: t && t.leadText.slice(0, 120), routes: r.serverLog.routeLines })
      ok('b-typed: slow model reply shows no proof card (no fence, no 转证明 card)', t !== undefined && t.newCard === false && f === null && t.dom.fenceCount === 0 && (t.dom.lastAssistant === null || t.dom.lastAssistant.hasFence === false), { newCard: t && t.newCard, fences: t && t.dom.fenceCount, lastKind: f && f.kind })
      ok('b-typed: user message really carried I.11.symdiff-4 + 转证明', userMentions(t, [QID, '转证明']), { lastUser: t && t.lastUser })
      ok('b-typed: state untouched (issued_proof null, issued_qid stays I.11.symdiff-sdiff-1, skipped/history intact, byte-identical)', t !== undefined && t.stateUnchanged === true && t.state.issued_proof === null && t.state.proof_body_len === 0 && t.state.issued_qid === SDIFF_QID && skippedQidOk(t.state) && historyOk(t.state, 'b-typed') && t.state.last_decision === null && t.state.derived_proofs.length === 0, { unchanged: t && t.stateUnchanged, issued_qid: t && t.state.issued_qid, issued_proof: t && t.state.issued_proof, skipped: t && t.state.skipped, last_decision: t && t.state.last_decision })
      ok('b-typed: screenshots captured (b-typed.png)', shotsOk(r, 1), r.screenshots)
    }
  }

  /* ---------------------------------------------------------- c-no-proof */
  {
    const r = R['c-no-proof']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('c-no-proof: capture completed', false, { error: r && r.error }); }
    else {
      const t = turnOf(r, 'typed'); const f = t !== undefined ? L(t) : null
      ok('c-no-proof: hand-typed "> I.1.ext-2\\n\\n转证明" falls through to the slow mock model (no fast event)', t !== undefined && fastOf(t).length === 0 && t.newMockRequests.some((q) => q.kind === 'model') && t.newMockRequests.every((q) => q.kind !== 'translator') && t.mockCounts.model >= 1 && t.mockCounts.translator === 0 && leadOf(t).includes(norm(MOCK_MODEL_REPLY)) && sideNoProofSwitchFast(r), { fast: t && fastOf(t), newMock: t && t.newMockRequests.map((q) => q.kind), lead: t && t.leadText.slice(0, 120), routes: r.serverLog.routeLines })
      ok('c-no-proof: slow model reply shows no proof card (no fence, no notice)', t !== undefined && t.newCard === false && f === null && t.dom.fenceCount === 0 && (t.dom.lastAssistant === null || t.dom.lastAssistant.hasFence === false), { newCard: t && t.newCard, fences: t && t.dom.fenceCount, lastKind: f && f.kind })
      ok('c-no-proof: state untouched (issued_qid/issued_proof/proof_body/last_card preserved, byte-identical)', t !== undefined && t.stateUnchanged === true && t.state.issued_qid === SDIFF_QID && skippedQidOk(t.state) && t.state.issued_proof === null && t.state.proof_body_len === 0 && t.state.last_card === 'question' && historyOk(t.state, 'c-no-proof') && !decisionNoProofOk(t.state, NO_PROOF_QID, 'no-theorem'), { unchanged: t && t.stateUnchanged, issued_qid: t && t.state.issued_qid, issued_proof: t && t.state.issued_proof, last_card: t && t.state.last_card, last_decision: t && t.state.last_decision })
      ok('c-no-proof: screenshots captured (c-no-proof.png)', shotsOk(r, 1), r.screenshots)
    }
  }

  /* --------------------------------------------------------- d-meta-step */
  {
    const r = R['d-meta-step']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('d-meta-step: capture completed', false, { error: r && r.error }); }
    else {
      const tp = turnOf(r, 'to-proof'); const meta = turnOf(r, 'meta-question'); const apply = turnOf(r, 'apply-step')
      const cont = turnOf(r, 'continue-after-meta'); const resume = turnOf(r, 'resume-proof')
      const ftp = tp !== undefined ? L(tp) : null
      const fmeta = meta !== undefined ? L(meta) : null
      ok('d-meta-step: old-card 【转证明】 still yields the cross-chapter I.1 fallback proof card (no derived live card)', ftp !== null && ftp.kind === 'proof' && lastProofId(tp) === BEFORE_I1_FALLBACK && turnFastOk(tp, 'proof-switch') && tp.state.issued_qid === SDIFF_QID && skippedQidOk(tp.state) && tp.state.derived_proofs.length === 0, { proofId: lastProofId(tp), kind: ftp && ftp.kind, fast: tp && fastOf(tp), issued_qid: tp && tp.state.issued_qid, derived: tp && tp.state.derived_proofs })
      ok('d-meta-step: Before has no apply-step (I.1 fallback card cannot run the derived `apply Set.ext` step); meta is submitted in the card inline input at stage 0', apply === undefined && meta !== undefined && meta.kind === 'card-submit' && meta.card && meta.card.ok === true && meta.card.usedFallback === false && meta.card.proofId === BEFORE_I1_FALLBACK && meta.card.mid && meta.card.mid.valueAfter === META_QUESTION && meta.card.click && meta.card.click.clicked === true, { stepOrder: r.stepOrder, card: meta && meta.card, apply: apply === undefined ? 'absent' : apply.name })
      ok('d-meta-step: Before meta question is treated as a question → old generic read-only check card (advisor candidates, no I.11/answer/theorem info)', fmeta !== null && fmeta.kind === 'goal' && fmeta.statusData === 'note' && fmeta.consultKinds.includes('check') && fmeta.diagCount === 0 && fmeta.goalCount === 1 && fmeta.tacticRows === 0 && meta.newCard === true && turnFastOk(meta, 'proof-step') && metaNoteBeforeOk(meta) && noteOf(meta).includes('还差 1 个目标') && noteOf(meta).includes('证明还没闭合') && noteOf(meta).includes('当前目标') && fmeta.proofId === BEFORE_I1_FALLBACK && meta.lastUser !== null && meta.lastUser.raw.includes('题目不是这个吗') && userMentions(meta, [BEFORE_I1_FALLBACK, '提交这一步', '题目不是这个吗', 'A △ univ']), { kind: fmeta && fmeta.kind, status: fmeta && fmeta.statusData, consult: fmeta && fmeta.consultKinds, diag: fmeta && fmeta.diagCount, note: meta && noteOf(meta), fast: meta && fastOf(meta), user: meta && meta.lastUser })
      const fproof = fastProofOf(meta) || {}
      ok('d-meta-step: Before fast proof meta shows the old question/check path (action=check, consultKind=check, candidates 0/0/0, suggestion offered:false; no proof-try, no translator, no advisor log because the generator produced 0 candidates)', fproof.action === 'check' && fproof.consultKind === 'check' && fproof.source === 'consult' && fproof.candidates && fproof.candidates.generated === 0 && fproof.candidates.verified === 0 && fproof.candidates.closes === 0 && fproof.suggestion && fproof.suggestion.offered === false && fmeta !== null && fmeta.consultKinds.includes('check') && norm(fmeta.statusText) === '检查结果' && meta.newServerLog.advisors.length === 0 && meta.newServerLog.proofTries.length === 0 && meta.newServerLog.translates.length === 0, { fastProof: fproof, statusText: fmeta && fmeta.statusText, advisors: meta && meta.newServerLog.advisors, proofTries: meta && meta.newServerLog.proofTries, translates: meta && meta.newServerLog.translates })
      ok('d-meta-step: Before meta does NOT write the proof body / last_reject (body stays [], last_reject null, status note, no diagnostics)', meta !== undefined && meta.state.proof_body_len === 0 && JSON.stringify(meta.state.proof_body) === JSON.stringify([]) && meta.state.proof_last_reject === null && meta.state.proof_done_count === 0 && fmeta !== null && fmeta.diagCount === 0 && meta.state.issued_qid === SDIFF_QID && skippedQidOk(meta.state) && historyOk(meta.state, 'd-meta-step') && meta.state.issued_proof === BEFORE_I1_FALLBACK && meta.state.last_card === 'proof', { body: meta && meta.state.proof_body, last_reject: meta && meta.state.proof_last_reject, pending: meta && meta.state.proof_pending_suggestion, last_decision: meta && meta.state.last_decision, issued_qid: meta && meta.state.issued_qid, issued_proof: meta && meta.state.issued_proof })
      const fcont = cont !== undefined ? L(cont) : null
      const fres = resume !== undefined ? L(resume) : null
      ok('d-meta-step: Before 继续做题 (pending I.11.symdiff-sdiff-1 still unanswered) re-issues the question card and keeps the I.1 proof in flight at stage 0 (lead says 证明进度已保留在第 0 步)', cont !== undefined && fcont !== null && fcont.kind === 'question' && fcont.code === SDIFF_QID && fcont.optionCount === 4 && turnFastOk(cont, 'next') && leadOf(cont).includes('这道题还没作答') && leadOf(cont).includes('证明进度已保留在第 0 步') && leadOf(cont).includes('回到证明') && cont.state.issued_qid === SDIFF_QID && cont.state.issued_proof === BEFORE_I1_FALLBACK && cont.state.proof_body_len === 0 && cont.state.last_card === 'question' && cont.state.last_decision && cont.state.last_decision.reason === 'resume' && skippedQidOk(cont.state) && historyOk(cont.state, 'd-meta-step'), { kind: fcont && fcont.kind, code: fcont && fcont.code, lead: cont && cont.leadText, issued_qid: cont && cont.state.issued_qid, issued_proof: cont && cont.state.issued_proof, body: cont && cont.state.proof_body_len, last_card: cont && cont.state.last_card, fast: cont && fastOf(cont) })
      ok('d-meta-step: Before 回到证明 resumes the same I.1 fallback proof card at stage 0 (0 tactics, 1 initial goal, no original-question lead; proof still in flight)', resume !== undefined && fres !== null && fres.kind === 'proof' && fres.proofId === BEFORE_I1_FALLBACK && fres.tacticRows === 0 && fres.goalCount === 1 && leadOf(resume) === '' && turnFastOk(resume, 'proof-resume') && fastProofOf(resume) !== null && fastProofOf(resume).source === 'resume' && fastProofOf(resume).intent === 'resume-proof' && fastProofOf(resume).outcome === 'note' && fastProofOf(resume).stage === 0 && resume.state.issued_proof === BEFORE_I1_FALLBACK && resume.state.proof_body_len === 0 && resume.state.issued_qid === SDIFF_QID && resume.state.last_card === 'proof' && resume.state.proof_done_count === 0 && skippedQidOk(resume.state) && historyOk(resume.state, 'd-meta-step'), { kind: fres && fres.kind, proofId: fres && fres.proofId, rows: fres && fres.tacticRows, goals: fres && fres.goalCount, lead: resume && resume.leadText, fast: resume && fastOf(resume), issued_proof: resume && resume.state.issued_proof, body: resume && resume.state.proof_body_len, issued_qid: resume && resume.state.issued_qid, last_card: resume && resume.state.last_card })
      ok('d-meta-step: fast path only (0 translator / 0 model calls)', sideModelZero(r), { mockCounts: r.mockCounts })
      ok('d-meta-step: screenshots captured (d1-proof.png, d3-meta.png, d4-continue.png, d5-resume.png; no apply step on Before)', shotsOk(r, 4) && r.screenshots.map((s) => s.shot).join(',') === 'before-d1-proof.png,before-d3-meta.png,before-d4-continue.png,before-d5-resume.png', r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
    }
  }

  /* -------------------------------------------------------- e-interleave */
  {
    const r = R['e-interleave']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('e-interleave: capture completed', false, { error: r && r.error }); }
    else {
      const t = turnOf(r, 'continue'); const f = t !== undefined ? L(t) : null
      const seed = r.seedSummary
      ok('e-interleave: seed = 8 answered (3×I.1.empty + 5 unit46 ending I.11.symdiff-sdiff-1), all 35 I.11 bank proofs done, calibration done, 280 lessons taught, issued_qid null', seed.history_len === 8 && seed.history_qids.join(',') === INTERLEAVE_HISTORY.join(',') && seed.proof_done_count === 35 && seed.calibration && seed.calibration.done === true && seed.taught_count === 280 && seed.issued_qid === null && seed.issued_proof === null && seed.flow && seed.flow.lastExercise === 0, { history: seed.history_qids, proof_done_count: seed.proof_done_count, calibration: seed.calibration, taught: seed.taught_count, issued_qid: seed.issued_qid, flow: seed.flow })
      ok('e-interleave: 继续做题 triggers auto-interleave → cross-chapter I.1 fallback set-theory/I.1/unit02-subsets-empty/singleton_ne_empty (the 18:06 incident)', f !== null && f.kind === 'proof' && f.proofId === BEFORE_INTERLEAVE && f.proofId.startsWith('set-theory/I.1/') && !f.proofId.startsWith('set-theory/I.11/') && norm(f.headingText).includes('单元素集不是空集') && t.newCard === true && turnFastOk(t, 'next') && fastOf(t)[0].intent === 'continue', { kind: f && f.kind, proofId: f && f.proofId, heading: f && f.headingText, fast: t && fastOf(t) })
      ok('e-interleave: no original-question lead and no derived marker (plain interleave-proof decision); proof card is the bank I.1 proof', leadOf(t) === '' && editedNoneOf(fullOf(t), ['原选择题', '现场转出的证明题', 'sdiff_eq_inter_compl']) && t.state.derived_proofs.length === 0 && t.state.last_decision && t.state.last_decision.reason === 'interleave-proof' && t.state.last_decision.proofId === BEFORE_INTERLEAVE && t.state.last_decision.derived === undefined && fastProofOf(t) !== null && fastProofOf(t).source === undefined && fastProofOf(t).derived !== true, { lead: t && t.leadText, last_decision: t && t.state.last_decision, fastProof: fastProofOf(t), derived: t && t.state.derived_proofs })
      ok('e-interleave: state issued_qid null, issued_proof = I.1 fallback, proof_body [], last_card proof, flow.lastExercise 8, history intact', t.state.issued_qid === null && t.state.issued_proof === BEFORE_INTERLEAVE && t.state.proof_body_len === 0 && t.state.last_card === 'proof' && t.state.flow && t.state.flow.lastExercise === 8 && historyOk(t.state, 'e-interleave') && skippedQidOk(t.state) === false && t.state.skipped.length === 0, { issued_qid: t && t.state.issued_qid, issued_proof: t && t.state.issued_proof, body: t && t.state.proof_body_len, last_card: t && t.state.last_card, flow: t && t.state.flow, history: t && t.state.history_qids })
      ok('e-interleave: fast path only (0 translator / 0 model calls)', sideModelZero(r), { mockCounts: r.mockCounts })
      ok('e-interleave: screenshots captured (e-interleave.png)', shotsOk(r, 1), r.screenshots)
    }
  }
}

function decisionPlainSwitchOk(st, proofId) {
  const d = st !== null && st !== undefined ? st.last_decision : null
  return d !== null && typeof d === 'object' && d.reason === 'proof-switch' && d.proofId === proofId && d.from === QID
    && d.derived === undefined && d.theorem === undefined
}

function runAfterChecks(R) {
  const ok = (label, condition, detail) => check(`after-${label}`, condition, detail)

  /* ---------------------------------------------------------- a-button */
  {
    const r = R['a-button']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('a-button: capture completed', false, { error: r && r.error }); }
    else {
      const c = turnOf(r, 'continue'); const sw = turnOf(r, 'swap'); const tp = turnOf(r, 'to-proof')
      const fc = c !== undefined ? L(c) : null
      ok('a-button: 继续做题 re-issues the seeded question I.11.symdiff-4', fc !== null && fc.kind === 'question' && fc.code === QID && fc.optionCount === 4 && c.state.issued_qid === QID && fastRuleOf(c) === 'next', { kind: fc && fc.kind, code: fc && fc.code, options: fc && fc.optionCount, issued_qid: c && c.state.issued_qid })
      const fsw = sw !== undefined ? L(sw) : null
      const oldCard = sw !== undefined ? (sw.dom.fences || []).find((f) => f.kind === 'question' && f.code === QID) || null : null
      ok('a-button: 换一题 skips I.11.symdiff-4 → I.11.symdiff-sdiff-1, old card stays with a 【转证明】 button', fsw !== null && fsw.kind === 'question' && fsw.code === SDIFF_QID && oldCard !== null && oldCard.isLast === false && oldCard.buttons.some((b) => b.action === 'to-proof') && sw.state.issued_qid === SDIFF_QID && skippedQidOk(sw.state) && historyOk(sw.state, 'a-button'), { last: fsw && { kind: fsw.kind, code: fsw.code }, oldCard: oldCard && { code: oldCard.code, isLast: oldCard.isLast, buttons: oldCard.buttons.map((b) => b.action + ':' + b.label) }, issued_qid: sw && sw.state.issued_qid, skipped: sw && sw.state.skipped })
      ok('a-button: real-click on the OLD card 转证明 sends "> I.11.symdiff-4 · 转证明题"', turnClickOk(tp) && tp.click.wasLastFence === false && tp.click.fenceCode === QID && tp.click.action === 'to-proof' && tp.click.label === '转证明' && userMentions(tp, [QID, '转证明题']) && fastOf(tp).length === 1 && norm(fastOf(tp)[0].text) === norm(BUTTON_TO_PROOF), { click: tp && tp.click, lastUser: tp && tp.lastUser, fastText: fastOf(tp).map((e) => e.text) })
      ok('a-button: live-derived same-chapter I.11 proof card = from-choice/I.11.symdiff-4/symmDiff_univ (title/source/target theorem on card)', proofCardSymDiff4Ok(tp) && turnFastOk(tp, 'proof-switch') && tp.newCard === true && L(tp).proofId.startsWith('from-choice/I.11.') && L(tp).proofId !== BEFORE_I1_FALLBACK && norm(L(tp).statementText).includes('theorem symmDiff_univ') && norm(L(tp).statementText).includes(DERIVED.symdiff4.statement), { kind: L(tp) && L(tp).kind, proofId: lastProofId(tp), heading: L(tp) && L(tp).headingText, statement: L(tp) && norm(L(tp).statementText).slice(0, 160), source: L(tp) && L(tp).sourceText, fast: tp && fastOf(tp) })
      ok('a-button: visible 3-line lead names the original question + correct option + reading + derived theorem, before the card', leadSymDiff4Ok(tp) && leadBeforeCard(tp), { lead: tp && tp.leadText, assistantFull: tp && fullOf(tp).slice(0, 420) })
      ok('a-button: fast proof meta = {outcome:note, stage:0, source:proof-switch, from, derived:true, theorem, choiceQid}; last_decision has derived/from/theorem, no fallback', fastProofDerivedOk(tp, DERIVED.symdiff4, QID) && decisionDerivedSwitchOk(tp.state, DERIVED.symdiff4, QID), { fastProof: fastProofOf(tp), last_decision: tp && tp.state.last_decision })
      ok('a-button: issued_qid stays I.11.symdiff-sdiff-1; derived I.11 proof in flight; derived_proofs holds it; history/skipped unchanged', tp.state.issued_qid === SDIFF_QID && skippedQidOk(tp.state) && historyOk(tp.state, 'a-button') && derivedStateOk(tp.state, DERIVED.symdiff4) && tp.state.proof_done[DERIVED.symdiff4.id] !== true, { issued_qid: tp && tp.state.issued_qid, skipped: tp && tp.state.skipped, issued_proof: tp && tp.state.issued_proof, body: tp && tp.state.proof_body_len, last_card: tp && tp.state.last_card, derived: tp && tp.state.derived_proofs })
      ok('a-button: fast path only (0 translator / 0 model calls)', sideModelZero(r) && serverHasRoute(r, /route=card:proof-switch/) && cardLogOk(tp, 'proof'), { mockCounts: r.mockCounts, routes: r.serverLog.routeLines, cards: tp && tp.newServerLog.cardLines })
      ok('a-button: screenshots captured (a-button.png)', shotsOk(r, 1), r.screenshots)
    }
  }

  /* ---------------------------------------------------------- b-typed */
  {
    const r = R['b-typed']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('b-typed: capture completed', false, { error: r && r.error }); }
    else {
      const t = turnOf(r, 'typed'); const f = t !== undefined ? L(t) : null
      ok('b-typed: hand-typed "> I.11.symdiff-4\\n\\n转证明" takes the fast path (rule=proof-switch; exact raw message in fast.text; no slow model reply)', turnFastOk(t, 'proof-switch') && norm(fastOf(t)[0].text) === norm(TYPED_TO_PROOF) && sideModelZero(r) && !leadOf(t).includes(norm(MOCK_MODEL_REPLY)) && userMentions(t, [QID, '转证明']) && serverHasRoute(r, /route=card:proof-switch/), { fast: t && fastOf(t), mockCounts: r.mockCounts, lead: t && t.leadText.slice(0, 120), lastUser: t && t.lastUser, routes: r.serverLog.routeLines })
      ok('b-typed: same live-derived I.11 card as the button path = from-choice/I.11.symdiff-4/symmDiff_univ', proofCardSymDiff4Ok(t) && t.newCard === true, { kind: f && f.kind, proofId: f && f.proofId, heading: f && f.headingText, statement: f && norm(f.statementText).slice(0, 160), source: f && f.sourceText })
      ok('b-typed: visible 3-line lead same as the button path, before the card', leadSymDiff4Ok(t) && leadBeforeCard(t), { lead: t && t.leadText, assistantFull: t && fullOf(t).slice(0, 420) })
      ok('b-typed: fast proof meta = {outcome:note, stage:0, source:proof-switch, from, derived:true, theorem, choiceQid}; last_decision derived switch', fastProofDerivedOk(t, DERIVED.symdiff4, QID) && decisionDerivedSwitchOk(t.state, DERIVED.symdiff4, QID), { fastProof: fastProofOf(t), last_decision: t && t.state.last_decision })
      ok('b-typed: issued_qid stays I.11.symdiff-sdiff-1; derived I.11 proof in flight; derived_proofs holds it; skipped/history intact', t.state.issued_qid === SDIFF_QID && skippedQidOk(t.state) && historyOk(t.state, 'b-typed') && derivedStateOk(t.state, DERIVED.symdiff4) && t.state.proof_done[DERIVED.symdiff4.id] !== true, { issued_qid: t && t.state.issued_qid, skipped: t && t.state.skipped, issued_proof: t && t.state.issued_proof, body: t && t.state.proof_body_len, last_card: t && t.state.last_card, derived: t && t.state.derived_proofs })
      ok('b-typed: user message really carried I.11.symdiff-4 + 转证明 (real composer typing, no click)', userMentions(t, [QID, '转证明']) && t.via === 'composer-Input.insertText+Enter', { via: t && t.via, lastUser: t && t.lastUser })
      ok('b-typed: screenshots captured (b-typed.png)', shotsOk(r, 1), r.screenshots)
    }
  }

  /* ---------------------------------------------------------- c-no-proof */
  {
    const r = R['c-no-proof']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('c-no-proof: capture completed', false, { error: r && r.error }); }
    else {
      const t = turnOf(r, 'typed'); const f = t !== undefined ? L(t) : null
      ok('c-no-proof: hand-typed "> I.1.ext-2\\n\\n转证明" takes the fast path → text-only notice (NO card, no fence; 0 translator / 0 model)', turnFastOk(t, 'proof-switch') && sideModelZero(r) && t.newCard === false && f === null && t.dom.fenceCount === 0 && !leadOf(t).includes(norm(MOCK_MODEL_REPLY)) && userMentions(t, [NO_PROOF_QID, '转证明']) && serverHasRoute(r, /route=card:proof-switch/) && noCardLogOk(t), { fast: t && fastOf(t), mockCounts: r.mockCounts, newCard: t && t.newCard, fences: t && t.dom.fenceCount, lead: t && t.leadText, cards: t && t.newServerLog.cardLines })
      ok('c-no-proof: notice explains no live derivation from I.1.ext-2, no swap, current question preserved (no card fence, not a fallback proof)', noticeNoProofOk(t) && (t.dom.lastAssistant === null || t.dom.lastAssistant.hasFence === false) && editedNoneOf(fullOf(t), ['set-theory/I.1/', 'set-theory/I.11/', 'from-choice/', '原选择题', '证明题 · ']), { lead: t && t.leadText, assistantFull: t && fullOf(t) })
      ok('c-no-proof: fast proof meta = {outcome:none, stage:0, source:proof-switch, from:I.1.ext-2, detail:no-theorem}; last_decision no-proof (no fallback proof)', fastProofNoProofOk(t, NO_PROOF_QID, 'no-theorem') && decisionNoProofOk(t.state, NO_PROOF_QID, 'no-theorem') && t.state.last_decision.chapter === 'I.1' && t.state.derived_proofs.length === 0, { fastProof: fastProofOf(t), last_decision: t && t.state.last_decision, derived: t && t.state.derived_proofs })
      ok('c-no-proof: issued_qid stays I.11.symdiff-sdiff-1, issued_proof stays null, proof_body [], last_card stays question, history/skipped intact', t.state.issued_qid === SDIFF_QID && skippedQidOk(t.state) && t.state.issued_proof === null && t.state.proof_body_len === 0 && t.state.last_card === 'question' && t.state.issued_proof !== BEFORE_I1_FALLBACK && historyOk(t.state, 'c-no-proof') && t.state.proof_done_count === 0, { issued_qid: t && t.state.issued_qid, skipped: t && t.state.skipped, issued_proof: t && t.state.issued_proof, body: t && t.state.proof_body_len, last_card: t && t.state.last_card, proof_done_count: t && t.state.proof_done_count })
      ok('c-no-proof: screenshots captured (c-no-proof.png)', shotsOk(r, 1), r.screenshots)
    }
  }

  /* --------------------------------------------------------- d-meta-step */
  {
    const r = R['d-meta-step']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('d-meta-step: capture completed', false, { error: r && r.error }); }
    else {
      const tp = turnOf(r, 'to-proof'); const apply = turnOf(r, 'apply-step'); const meta = turnOf(r, 'meta-question')
      const cont = turnOf(r, 'continue-after-meta'); const resume = turnOf(r, 'resume-proof')
      const ftp = tp !== undefined ? L(tp) : null
      const fapply = apply !== undefined ? L(apply) : null
      const fmeta = meta !== undefined ? L(meta) : null
      const seed = r.seedSummary
      ok('d-meta-step: seed issued_qid=I.11.symdiff-4; old-card 【转证明】 yields the live-derived I.11 card + 3-line lead', seed.issued_qid === QID && proofCardSymDiff4Ok(tp) && turnFastOk(tp, 'proof-switch') && leadSymDiff4Ok(tp) && leadBeforeCard(tp) && fastProofDerivedOk(tp, DERIVED.symdiff4, QID) && decisionDerivedSwitchOk(tp.state, DERIVED.symdiff4, QID) && tp.state.issued_qid === SDIFF_QID && skippedQidOk(tp.state) && derivedStateOk(tp.state, DERIVED.symdiff4), { seedQid: seed.issued_qid, proofId: lastProofId(tp), lead: tp && tp.leadText, last_decision: tp && tp.state.last_decision, issued_qid: tp && tp.state.issued_qid })
      ok('d-meta-step: card inline input + real-click 【提交】 with `apply Set.ext` → real kernel accepts: open goal card stage 1, 1 goal `(x\' : α) → x\' ∈ symmDiff α A (@Set.univ α) ↔ x\' ∈ (fun (x : α) => ¬ (A x))`', apply !== undefined && apply.card && apply.card.ok === true && apply.card.usedFallback === false && apply.card.proofId === DERIVED.symdiff4.id && apply.card.mid && apply.card.mid.valueAfter === APPLY_STEP && apply.card.mid.submitDisabled === false && apply.card.click && apply.card.click.clicked === true && userMentions(apply, [DERIVED.symdiff4.id, '提交这一步', APPLY_STEP]) && turnFastOk(apply, 'proof-step') && fapply !== null && fapply.kind === 'goal' && fapply.statusData === 'open' && norm(fapply.statusText) === '还差 1 个目标' && fapply.goalCount === 1 && fapply.proofId === DERIVED.symdiff4.id && norm(fapply.proofIdText).includes('阶段 1') && fapply.tacticRows === 1 && fapply.latestTacticRows === 0 && norm(fapply.lastTacticText).includes(APPLY_STEP) && goalTextOf(apply).includes("(x' : α) → x' ∈ symmDiff α A (@Set.univ α) ↔ x' ∈ (fun (x : α) => ¬ (A x))") && apply.newCard === true, { card: apply && apply.card, kind: fapply && fapply.kind, status: fapply && fapply.statusData, statusText: fapply && fapply.statusText, goals: fapply && fapply.goalCount, goalText: apply && goalTextOf(apply), proofIdText: fapply && fapply.proofIdText, rows: fapply && fapply.tacticRows, lastTactic: fapply && fapply.lastTacticText, fast: apply && fastOf(apply) })
      const fproofApply = apply !== undefined ? fastProofOf(apply) : null
      ok('d-meta-step: apply fast proof meta = accepted/literal stage 1; proof-try log has apply Set.ext; state proof_body = ["apply Set.ext"], derived proof in flight, 0 translator', fproofApply !== null && fproofApply.outcome === 'accepted' && fproofApply.stage === 1 && fproofApply.source === 'literal' && fproofApply.literal === true && fproofApply.attempts === 0 && apply.newServerLog.proofTries.length === 1 && norm(apply.newServerLog.proofTries[0]).includes('apply Set.ext') && apply.newServerLog.translates.length === 0 && apply.state.proof_body_len === 1 && JSON.stringify(apply.state.proof_body) === JSON.stringify([APPLY_STEP]) && proofInFlight(apply.state, DERIVED.symdiff4.id, 1) && apply.state.issued_qid === SDIFF_QID && skippedQidOk(apply.state) && historyOk(apply.state, 'd-meta-step') && apply.state.issued_proof === DERIVED.symdiff4.id && apply.state.last_card === 'proof' && apply.state.derived_proofs.includes(DERIVED.symdiff4.id), { fastProof: fproofApply, proofTries: apply && apply.newServerLog.proofTries, body: apply && apply.state.proof_body, issued_proof: apply && apply.state.issued_proof, derived: apply && apply.state.derived_proofs })
      ok('d-meta-step: card inline input + real-click 【提交】 with the meta question is read-only: goal note card, status note, chip 只读说明, consultKind meta, 0 diagnostics, goals/tactics kept (stage 1 / 1 goal)', meta !== undefined && meta.card && meta.card.ok === true && meta.card.usedFallback === false && meta.card.proofId === DERIVED.symdiff4.id && meta.card.mid && meta.card.mid.valueAfter === META_QUESTION && meta.card.mid.submitDisabled === false && meta.card.click && meta.card.click.clicked === true && userMentions(meta, [DERIVED.symdiff4.id, '提交这一步', '题目不是这个吗', 'A △ univ']) && turnFastOk(meta, 'proof-step') && fmeta !== null && fmeta.kind === 'goal' && fmeta.statusData === 'note' && norm(fmeta.statusText) === '只读说明' && fmeta.consultKinds.includes('meta') && fmeta.diagCount === 0 && fmeta.goalCount === 1 && fmeta.tacticRows === 1 && norm(fmeta.lastTacticText).includes(APPLY_STEP) && fmeta.proofId === DERIVED.symdiff4.id && norm(fmeta.proofIdText).includes('阶段 1') && meta.newCard === true, { card: meta && meta.card, kind: fmeta && fmeta.kind, status: fmeta && fmeta.statusData, statusText: fmeta && fmeta.statusText, consult: fmeta && fmeta.consultKinds, diag: fmeta && fmeta.diagCount, goals: fmeta && fmeta.goalCount, rows: fmeta && fmeta.tacticRows, proofIdText: fmeta && fmeta.proofIdText, user: meta && meta.lastUser })
      ok('d-meta-step: visible meta note names the original question/answer/reading + current theorem + `没有改证明体（仍停在第 1 步，还差 1 个目标）`/`没有判分、没有调用翻译器`', metaNoteAfterOk(meta) && noteOf(meta).includes('原选择题「I.11.symdiff-4」') && fullOf(meta).includes(noteOf(meta).slice(0, 40)) && editedNoneOf(noteOf(meta), ['还差 1 个目标（当前目标', '可选下一步']), { note: meta && noteOf(meta), assistantFull: meta && fullOf(meta).slice(0, 520) })
      const fproofMeta = meta !== undefined ? fastProofOf(meta) : null
      ok('d-meta-step: meta fast proof meta = {intent:question, action:meta, consultKind:meta, source:consult, candidates 0/0/0, suggestion offered:false}; no proof-try, no advisor, no translator; proof_body/last_reject/pending unchanged', fproofMeta !== null && fproofMeta.action === 'meta' && fproofMeta.consultKind === 'meta' && fproofMeta.source === 'consult' && fproofMeta.intent === 'question' && fproofMeta.candidates && fproofMeta.candidates.generated === 0 && fproofMeta.candidates.verified === 0 && fproofMeta.candidates.closes === 0 && fproofMeta.suggestion && fproofMeta.suggestion.offered === false && meta.newServerLog.proofTries.length === 0 && meta.newServerLog.advisors.length === 0 && meta.newServerLog.translates.length === 0 && meta.state.proof_body_len === 1 && JSON.stringify(meta.state.proof_body) === JSON.stringify([APPLY_STEP]) && meta.state.proof_last_reject === null && meta.state.proof_pending_suggestion === null && meta.state.proof_done_count === 0 && meta.state.issued_qid === SDIFF_QID && skippedQidOk(meta.state) && historyOk(meta.state, 'd-meta-step') && meta.state.issued_proof === DERIVED.symdiff4.id && meta.state.last_card === 'proof' && meta.state.derived_proofs.includes(DERIVED.symdiff4.id) && norm(fastOf(meta)[0].text).includes('题目不是这个吗') && norm(fastOf(meta)[0].text).includes(DERIVED.symdiff4.id), { fastProof: fproofMeta, proofTries: meta && meta.newServerLog.proofTries, advisors: meta && meta.newServerLog.advisors, translates: meta && meta.newServerLog.translates, body: meta && meta.state.proof_body, last_reject: meta && meta.state.proof_last_reject, pending: meta && meta.state.proof_pending_suggestion, last_decision: meta && meta.state.last_decision, derived: meta && meta.state.derived_proofs })
      const fcont = cont !== undefined ? L(cont) : null
      const fres = resume !== undefined ? L(resume) : null
      ok('d-meta-step: After 继续做题 (pending I.11.symdiff-sdiff-1 still unanswered) re-issues the question card and KEEPS the derived proof in flight at stage 1, proof_body ["apply Set.ext"] (lead says 证明进度已保留在第 1 步; no resume-clear)', cont !== undefined && fcont !== null && fcont.kind === 'question' && fcont.code === SDIFF_QID && fcont.optionCount === 4 && turnFastOk(cont, 'next') && leadOf(cont).includes('这道题还没作答') && leadOf(cont).includes('证明进度已保留在第 1 步') && leadOf(cont).includes('回到证明') && cont.state.issued_qid === SDIFF_QID && cont.state.issued_proof === DERIVED.symdiff4.id && cont.state.proof_body_len === 1 && JSON.stringify(cont.state.proof_body) === JSON.stringify([APPLY_STEP]) && cont.state.last_card === 'question' && cont.state.last_decision && cont.state.last_decision.reason === 'resume' && cont.state.derived_proofs.includes(DERIVED.symdiff4.id) && skippedQidOk(cont.state) && historyOk(cont.state, 'd-meta-step'), { kind: fcont && fcont.kind, code: fcont && fcont.code, lead: cont && cont.leadText, issued_qid: cont && cont.state.issued_qid, issued_proof: cont && cont.state.issued_proof, body: cont && cont.state.proof_body, last_card: cont && cont.state.last_card, derived: cont && cont.state.derived_proofs, fast: cont && fastOf(cont) })
      ok('d-meta-step: After 回到证明 resumes the derived I.11 proof at stage 1 (goal card, 1 goal, tactic apply Set.ext, body kept) and keeps the original-question 3-line lead before the card', resume !== undefined && fres !== null && fres.kind === 'goal' && fres.statusData === 'open' && norm(fres.statusText) === '还差 1 个目标' && fres.proofId === DERIVED.symdiff4.id && norm(fres.proofIdText).includes('阶段 1') && fres.tacticRows === 1 && norm(fres.lastTacticText).includes(APPLY_STEP) && fres.goalCount === 1 && goalTextOf(resume).includes("(x' : α) → x' ∈ symmDiff α A (@Set.univ α) ↔ x' ∈ (fun (x : α) => ¬ (A x))") && noteOf(resume).includes('已回到证明（第 1 步，1 个目标待证）') && leadSymDiff4Ok(resume) && leadBeforeCard(resume) && turnFastOk(resume, 'proof-resume') && fastProofOf(resume) !== null && fastProofOf(resume).source === 'resume' && fastProofOf(resume).intent === 'resume-proof' && fastProofOf(resume).outcome === 'note' && fastProofOf(resume).stage === 1 && resume.state.issued_proof === DERIVED.symdiff4.id && resume.state.proof_body_len === 1 && JSON.stringify(resume.state.proof_body) === JSON.stringify([APPLY_STEP]) && resume.state.issued_qid === SDIFF_QID && resume.state.last_card === 'proof' && resume.state.proof_done_count === 0 && resume.state.derived_proofs.includes(DERIVED.symdiff4.id) && skippedQidOk(resume.state) && historyOk(resume.state, 'd-meta-step'), { kind: fres && fres.kind, status: fres && fres.statusData, proofId: fres && fres.proofId, proofIdText: fres && fres.proofIdText, rows: fres && fres.tacticRows, lastTactic: fres && fres.lastTacticText, goals: fres && fres.goalCount, goalText: resume && goalTextOf(resume), note: resume && noteOf(resume), lead: resume && resume.leadText, fast: resume && fastOf(resume), issued_proof: resume && resume.state.issued_proof, body: resume && resume.state.proof_body, issued_qid: resume && resume.state.issued_qid, last_card: resume && resume.state.last_card })
      ok('d-meta-step: fast path only (0 translator / 0 model calls)', sideModelZero(r), { mockCounts: r.mockCounts })
      ok('d-meta-step: screenshots captured (d1-proof.png, d2-step.png, d3-meta.png, d4-continue.png, d5-resume.png)', shotsOk(r, 5) && r.screenshots.map((s) => s.shot).join(',') === 'after-d1-proof.png,after-d2-step.png,after-d3-meta.png,after-d4-continue.png,after-d5-resume.png', r.screenshots.map((s) => ({ shot: s.shot, bytes: s.bytes, fits: s.shotInfo && s.shotInfo.fits })))
    }
  }

  /* -------------------------------------------------------- e-interleave */
  {
    const r = R['e-interleave']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('e-interleave: capture completed', false, { error: r && r.error }); }
    else {
      const t = turnOf(r, 'continue'); const f = t !== undefined ? L(t) : null
      const seed = r.seedSummary
      ok('e-interleave: seed = 8 answered (3×I.1.empty + 5 unit46 ending I.11.symdiff-sdiff-1), all 35 I.11 bank proofs done, calibration done, 280 lessons taught, issued_qid null', seed.history_len === 8 && seed.history_qids.join(',') === INTERLEAVE_HISTORY.join(',') && seed.proof_done_count === 35 && seed.calibration && seed.calibration.done === true && seed.taught_count === 280 && seed.issued_qid === null && seed.issued_proof === null && seed.flow && seed.flow.lastExercise === 0, { history: seed.history_qids, proof_done_count: seed.proof_done_count, calibration: seed.calibration, taught: seed.taught_count, issued_qid: seed.issued_qid, flow: seed.flow })
      ok('e-interleave: 继续做题 triggers auto-interleave → live-derived same-chapter I.11 card from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl (NOT I.1 / singleton_ne_empty / singleton_eq_singleton_iff)', f !== null && f.kind === 'proof' && f.proofId === DERIVED.sdiff1.id && f.proofId.startsWith('from-choice/I.11.') && proofCardSdiff1Ok(t) && t.newCard === true && turnFastOk(t, 'next') && fastOf(t)[0].intent === 'continue' && editedNoneOf(fullOf(t), ['singleton_ne_empty', 'singleton_eq_singleton_iff']) && editedNoneOf(r.finalState.issued_proof || '', ['set-theory/I.1/']), { kind: f && f.kind, proofId: f && f.proofId, heading: f && f.headingText, statement: f && norm(f.statementText).slice(0, 160), source: f && f.sourceText, fast: t && fastOf(t) })
      ok('e-interleave: visible 3-line lead starts `原选择题「I.11.symdiff-sdiff-1」：…` (original question + option C + reading + derived theorem), before the card', leadSdiff1Ok(t) && leadBeforeCard(t), { lead: t && t.leadText, assistantFull: t && fullOf(t).slice(0, 480) })
      ok('e-interleave: fast proof meta source=interleave/derived/from/theorem; last_decision = {reason:interleave-proof, proofId, derived:true, from, theorem}; last_card proof', fastProofOf(t) !== null && fastProofOf(t).source === 'interleave' && fastProofOf(t).derived === true && fastProofOf(t).from === SDIFF_QID && fastProofOf(t).theorem === 'sdiff_eq_inter_compl' && fastProofOf(t).outcome === 'note' && fastProofOf(t).stage === 0 && t.state.last_decision && t.state.last_decision.reason === 'interleave-proof' && t.state.last_decision.proofId === DERIVED.sdiff1.id && t.state.last_decision.derived === true && t.state.last_decision.from === SDIFF_QID && t.state.last_decision.theorem === 'sdiff_eq_inter_compl' && t.state.last_card === 'proof', { fastProof: fastProofOf(t), last_decision: t && t.state.last_decision, last_card: t && t.state.last_card })
      ok('e-interleave: state issued_qid null, issued_proof = derived id, proof_body [], derived_proofs holds it, flow.lastExercise 8, history intact', t.state.issued_qid === null && derivedStateOk(t.state, DERIVED.sdiff1) && t.state.flow && t.state.flow.lastExercise === 8 && historyOk(t.state, 'e-interleave') && t.state.skipped.length === 0, { issued_qid: t && t.state.issued_qid, issued_proof: t && t.state.issued_proof, body: t && t.state.proof_body_len, last_card: t && t.state.last_card, flow: t && t.state.flow, derived: t && t.state.derived_proofs, history: t && t.state.history_qids })
      ok('e-interleave: fast path only (0 translator / 0 model calls)', sideModelZero(r), { mockCounts: r.mockCounts })
      ok('e-interleave: screenshots captured (e-interleave.png)', shotsOk(r, 1), r.screenshots)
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
  ok('meta: Before = baseline 1915a470; After = newer feature+docs commits; clean runtime worktrees (only report dir dirty)', metaCtx.beforeRevision === '1915a470d58419e0c15c57a40402af01589727dd' && /^[0-9a-f]{40}$/.test(metaCtx.afterRevision) && metaCtx.afterRevision !== metaCtx.beforeRevision && metaCtx.beforeWorktreeDirty.length === 0 && metaCtx.afterRuntimeDirty.length === 0 && metaCtx.afterCodeDirty.length === 0 && metaCtx.afterCommits.length >= 1 && metaCtx.afterCommits.some((line) => /feat\(dsh\/proof\): #361/.test(line)), { beforeRevision: metaCtx.beforeRevision, afterRevision: metaCtx.afterRevision, beforeWorktreeDirty: metaCtx.beforeWorktreeDirty, afterRuntimeDirty: metaCtx.afterRuntimeDirty, afterCodeDirty: metaCtx.afterCodeDirty, afterCommits: metaCtx.afterCommits })
  ok('meta: same kernel binary/version both sides (no Rust kernel change; sokonanoda 0.100.0)', metaCtx.beforeKernelSha !== '' && metaCtx.beforeKernelSha === metaCtx.afterKernelSha && metaCtx.beforeKernelVersion === metaCtx.afterKernelVersion && metaCtx.beforeKernelVersion === 'sokonanoda 0.100.0', { beforeKernelSha: metaCtx.beforeKernelSha, afterKernelSha: metaCtx.afterKernelSha, beforeKernelVersion: metaCtx.beforeKernelVersion, afterKernelVersion: metaCtx.afterKernelVersion })
  ok('meta: real dsh 0.3.0-rc.2, node ' + metaCtx.node + ', ' + metaCtx.platform + ', 1440x1000 zh-CN light', metaCtx.dshVersion === '0.3.0-rc.2' && metaCtx.node === process.version && metaCtx.platform === `${process.platform}-${process.arch}`, { dshVersion: metaCtx.dshVersion, node: metaCtx.node, platform: metaCtx.platform })

  const pair = (key, fn) => {
    const rb = b(key); const ra = a(key)
    if (rb !== null && ra !== null) { fn(rb, ra); return }
    const rbAny = RB && RB[key] !== undefined; const raAny = RA && RA[key] !== undefined
    if (!rbAny && !raAny) return
    ok(`${key}: both sides captured`, false, { before: rb !== null, after: ra !== null, beforeError: RB && RB[key] && RB[key].error, afterError: RA && RA[key] && RA[key].error })
  }

  /* seeds: same seed both sides */
  {
    const keys = SCENARIO_KEYS.filter((key) => b(key) !== null && a(key) !== null)
    if (keys.length > 0) {
      const diffs = keys.filter((key) => JSON.stringify(b(key).seedRaw) !== JSON.stringify(a(key).seedRaw))
      ok('seeds: identical seeded engine state on both sides for every scenario', diffs.length === 0, { scenarios: keys, diffs })
    }
  }

  /* a-button: Before I.1 fallback vs After live-derived symmDiff_univ */
  pair('a-button', (rb, ra) => {
    const tb = turnOf(rb, 'to-proof'); const ta = turnOf(ra, 'to-proof')
    const pb = lastProofId(tb); const pa = lastProofId(ta)
    ok('a-button: Before shows cross-chapter I.1 fallback ' + BEFORE_I1_FALLBACK + '; After shows live-derived I.11 ' + DERIVED.symdiff4.id, pb === BEFORE_I1_FALLBACK && pa === DERIVED.symdiff4.id && turnFastOk(tb, 'proof-switch') && turnFastOk(ta, 'proof-switch') && tb.newCard === true && ta.newCard === true, { beforeProof: pb, afterProof: pa, beforeFast: fastOf(tb), afterFast: fastOf(ta) })
    ok('a-button: both click the OLD I.11.symdiff-4 card and send the same "> I.11.symdiff-4 · 转证明题"; both keep issued_qid=I.11.symdiff-sdiff-1, skipped=[I.11.symdiff-4] and history', turnClickOk(tb) && turnClickOk(ta) && tb.click.wasLastFence === false && ta.click.wasLastFence === false && norm(fastOf(tb)[0]?.text || '') === norm(BUTTON_TO_PROOF) && norm(fastOf(ta)[0]?.text || '') === norm(BUTTON_TO_PROOF) && tb.state.issued_qid === SDIFF_QID && ta.state.issued_qid === SDIFF_QID && skippedQidOk(tb.state) && skippedQidOk(ta.state) && historyOk(tb.state, 'a-button') && historyOk(ta.state, 'a-button'), { beforeClick: tb && tb.click, afterClick: ta && ta.click, beforeQid: tb && tb.state.issued_qid, afterQid: ta && ta.state.issued_qid })
    ok('a-button: only After carries the original-question 3-line lead + derived decision/meta; Before has no lead and a plain proof-switch decision', leadOf(tb) === '' && !/原选择题|现场转出的证明题/.test(fullOf(tb)) && decisionPlainSwitchOk(tb.state, pb) && fastProofOf(tb) === null && tb.state.derived_proofs.length === 0 && leadSymDiff4Ok(ta) && leadBeforeCard(ta) && fastProofDerivedOk(ta, DERIVED.symdiff4, QID) && decisionDerivedSwitchOk(ta.state, DERIVED.symdiff4, QID) && ta.state.derived_proofs.includes(DERIVED.symdiff4.id) && proofCardSymDiff4Ok(ta), { beforeLead: tb && tb.leadText, afterLead: ta && ta.leadText, beforeDecision: tb && tb.state.last_decision, afterDecision: ta && ta.state.last_decision, afterFastProof: fastProofOf(ta) })
    ok('a-button: both sides run on the fast path only (0 translator / 0 model calls)', sideModelZero(rb) && sideModelZero(ra), { before: rb.mockCounts, after: ra.mockCounts })
  })

  /* b-typed: Before slow model vs After fast derived card */
  pair('b-typed', (rb, ra) => {
    const tb = turnOf(rb, 'typed'); const ta = turnOf(ra, 'typed')
    ok('b-typed: Before falls to the slow mock model (generic reply, no card, model>=1); After takes fast proof-switch → live-derived I.11 ' + DERIVED.symdiff4.id + ' (0 model / 0 translator)', fastOf(tb).length === 0 && tb.newMockRequests.some((q) => q.kind === 'model') && leadOf(tb).includes(norm(MOCK_MODEL_REPLY)) && tb.newCard === false && tb.dom.fenceCount === 0 && turnFastOk(ta, 'proof-switch') && sideModelZero(ra) && proofCardSymDiff4Ok(ta) && ta.newCard === true && leadSymDiff4Ok(ta), { before: { newMock: tb.newMockRequests.map((q) => q.kind), lead: leadOf(tb).slice(0, 80), fences: tb.dom.fenceCount, fast: fastOf(tb) }, after: { fast: fastOf(ta), proofId: lastProofId(ta), model: ra.mockCounts.model, translator: ra.mockCounts.translator } })
    ok('b-typed: both keep issued_qid=I.11.symdiff-sdiff-1, skipped=[I.11.symdiff-4], history, last_card (Before question / After proof); only After starts the derived proof', tb.state.issued_qid === SDIFF_QID && ta.state.issued_qid === SDIFF_QID && skippedQidOk(tb.state) && skippedQidOk(ta.state) && historyOk(tb.state, 'b-typed') && historyOk(ta.state, 'b-typed') && tb.state.issued_proof === null && tb.state.last_card === 'question' && tb.state.last_decision === null && tb.state.derived_proofs.length === 0 && derivedStateOk(ta.state, DERIVED.symdiff4) && decisionDerivedSwitchOk(ta.state, DERIVED.symdiff4, QID), { beforeIssuedProof: tb.state.issued_proof, beforeLastCard: tb.state.last_card, beforeDecision: tb.state.last_decision, afterIssuedProof: ta.state.issued_proof, afterDecision: ta.state.last_decision, afterDerived: ta.state.derived_proofs })
  })

  /* typed vs button: Before diverges; After converges */
  {
    const ab = b('a-button'); const bb = b('b-typed'); const aa = a('a-button'); const abt = a('b-typed')
    if (ab !== null && bb !== null) {
      const tpB = turnOf(ab, 'to-proof'); const tpB2 = turnOf(bb, 'typed')
      ok('typed-vs-button: Before diverges — button → I.1 proof card, typed → slow model reply (no card); both keep issued_qid=I.11.symdiff-sdiff-1', tpB !== undefined && tpB2 !== undefined && lastProofId(tpB) === BEFORE_I1_FALLBACK && fastOf(tpB).length === 1 && fastOf(tpB2).length === 0 && tpB2.dom.fenceCount === 0 && leadOf(tpB2).includes(norm(MOCK_MODEL_REPLY)) && tpB.state.issued_qid === SDIFF_QID && tpB2.state.issued_qid === SDIFF_QID, { button: { proofId: tpB && lastProofId(tpB), fast: tpB && fastOf(tpB) }, typed: { fast: tpB2 && fastOf(tpB2), lead: tpB2 && leadOf(tpB2).slice(0, 90), fences: tpB2 && tpB2.dom.fenceCount } })
    }
    if (aa !== null && abt !== null) {
      const tpA = turnOf(aa, 'to-proof'); const tpA2 = turnOf(abt, 'typed')
      if (tpA !== undefined && tpA2 !== undefined) {
        const sameDecision = JSON.stringify(tpA.state.last_decision) === JSON.stringify(tpA2.state.last_decision)
        ok('typed-vs-button: After converges — same derived I.11 card, same 3-line lead, same last_decision, same issued_qid/proof state', lastProofId(tpA) === DERIVED.symdiff4.id && lastProofId(tpA2) === DERIVED.symdiff4.id && leadOf(tpA) === leadOf(tpA2) && leadSymDiff4Ok(tpA) && sameDecision && fastProofDerivedOk(tpA, DERIVED.symdiff4, QID) && fastProofDerivedOk(tpA2, DERIVED.symdiff4, QID) && tpA.state.issued_qid === SDIFF_QID && tpA2.state.issued_qid === SDIFF_QID && skippedQidOk(tpA.state) && skippedQidOk(tpA2.state) && proofInFlight(tpA.state, DERIVED.symdiff4.id, 0) && proofInFlight(tpA2.state, DERIVED.symdiff4.id, 0), { button: { proofId: lastProofId(tpA), decision: tpA.state.last_decision }, typed: { proofId: lastProofId(tpA2), decision: tpA2.state.last_decision }, sameLead: leadOf(tpA) === leadOf(tpA2) })
      }
    }
  }

  /* c-no-proof: Before slow model vs After text-only no-proof notice */
  pair('c-no-proof', (rb, ra) => {
    const tb = turnOf(rb, 'typed'); const ta = turnOf(ra, 'typed')
    ok('c-no-proof: Before falls to the slow mock model (generic reply); After takes fast proof-switch → text-only notice with NO card, 0 model / 0 translator, and no fallback proof', fastOf(tb).length === 0 && tb.newMockRequests.some((q) => q.kind === 'model') && leadOf(tb).includes(norm(MOCK_MODEL_REPLY)) && tb.newCard === false && tb.dom.fenceCount === 0 && turnFastOk(ta, 'proof-switch') && sideModelZero(ra) && ta.newCard === false && ta.dom.fenceCount === 0 && noticeNoProofOk(ta) && noCardLogOk(ta) && editedNoneOf(fullOf(ta), ['set-theory/I.1/', 'set-theory/I.11/', 'from-choice/']), { before: { newMock: tb.newMockRequests.map((q) => q.kind), lead: leadOf(tb).slice(0, 80), fences: tb.dom.fenceCount }, after: { lead: leadOf(ta), fast: fastOf(ta), fences: ta.dom.fenceCount, cards: ta.newServerLog.cardLines } })
    ok('c-no-proof: both keep issued_qid=I.11.symdiff-sdiff-1, issued_proof=null, proof_body=[], last_card=question, skipped=[I.11.symdiff-4] and history; only After records no-proof (no-theorem)', tb.state.issued_qid === SDIFF_QID && ta.state.issued_qid === SDIFF_QID && skippedQidOk(tb.state) && skippedQidOk(ta.state) && tb.state.issued_proof === null && ta.state.issued_proof === null && tb.state.proof_body_len === 0 && ta.state.proof_body_len === 0 && tb.state.last_card === 'question' && ta.state.last_card === 'question' && historyOk(tb.state, 'c-no-proof') && historyOk(ta.state, 'c-no-proof') && tb.state.derived_proofs.length === 0 && ta.state.derived_proofs.length === 0 && tb.state.last_decision === null && decisionNoProofOk(ta.state, NO_PROOF_QID, 'no-theorem') && fastProofNoProofOk(ta, NO_PROOF_QID, 'no-theorem'), { before: { issued_qid: tb.state.issued_qid, issued_proof: tb.state.issued_proof, last_card: tb.state.last_card, last_decision: tb.state.last_decision }, after: { issued_qid: ta.state.issued_qid, issued_proof: ta.state.issued_proof, last_card: ta.state.last_card, last_decision: ta.state.last_decision, fastProof: fastProofOf(ta) } })
  })

  /* d-meta-step: Before old I.1 card + old check note vs After derived card + real step + meta explanation */
  pair('d-meta-step', (rb, ra) => {
    const tpb = turnOf(rb, 'to-proof'); const tpa = turnOf(ra, 'to-proof')
    const apply = turnOf(ra, 'apply-step'); const mb = turnOf(rb, 'meta-question'); const ma = turnOf(ra, 'meta-question')
    ok('d-meta-step: Before runs the meta question on the I.1 fallback card; After runs it on the live-derived I.11 symmDiff_univ card (after accepting `apply Set.ext` at stage 1)', lastProofId(tpb) === BEFORE_I1_FALLBACK && lastProofId(tpa) === DERIVED.symdiff4.id && proofCardSymDiff4Ok(tpa) && leadSymDiff4Ok(tpa) && decisionDerivedSwitchOk(tpa.state, DERIVED.symdiff4, QID) && apply !== undefined && turnOf(rb, 'apply-step') === undefined && mb !== undefined && ma !== undefined && mb.card && ma.card && mb.card.proofId === BEFORE_I1_FALLBACK && ma.card.proofId === DERIVED.symdiff4.id, { beforeProof: lastProofId(tpb), afterProof: lastProofId(tpa), beforeSteps: rb.stepOrder, afterSteps: ra.stepOrder, beforeMetaCard: mb && mb.card && mb.card.proofId, afterMetaCard: ma && ma.card && ma.card.proofId })
    ok('d-meta-step: only After has the accepted real-kernel `apply Set.ext` step (open goal stage 1, 1 goal, proof_body ["apply Set.ext"]); Before card cannot run it and goes straight to the meta question at stage 0 (body [])', apply !== undefined && L(apply) !== null && L(apply).kind === 'goal' && L(apply).statusData === 'open' && norm(L(apply).statusText) === '还差 1 个目标' && L(apply).goalCount === 1 && L(apply).tacticRows === 1 && JSON.stringify(apply.state.proof_body) === JSON.stringify([APPLY_STEP]) && mb !== undefined && mb.state.proof_body_len === 0 && L(mb) !== null && L(mb).tacticRows === 0, { before: { body: mb && mb.state.proof_body, rows: mb && L(mb) && L(mb).tacticRows }, after: { body: apply && apply.state.proof_body, rows: apply && L(apply) && L(apply).tacticRows, statusText: apply && L(apply) && L(apply).statusText, goal: apply && goalTextOf(apply) } })
    const fb = fastProofOf(mb) || {}; const fa = fastProofOf(ma) || {}
    ok('d-meta-step: Before meta = old generic read-only check note (action=check, consultKind=check, candidates 0/0/0, `还差 1 个目标`/`证明还没闭合`, no I.11.symdiff-4/answer/theorem info, no proof-try/advisor log); After meta = dedicated read-only explanation (action=meta, consultKind=meta, chip 只读说明, candidates 0/0/0, original question/answer/reading + current theorem + no-write/no-translator note, no proof-try/advisor log; Before chip 检查结果)', fb.action === 'check' && fb.consultKind === 'check' && fb.candidates && fb.candidates.generated === 0 && fb.suggestion && fb.suggestion.offered === false && mb !== undefined && mb.newServerLog.advisors.length === 0 && mb.newServerLog.proofTries.length === 0 && metaNoteBeforeOk(mb) && fa.action === 'meta' && fa.consultKind === 'meta' && fa.candidates && fa.candidates.generated === 0 && fa.candidates.verified === 0 && fa.suggestion && fa.suggestion.offered === false && ma !== undefined && ma.newServerLog.advisors.length === 0 && ma.newServerLog.proofTries.length === 0 && metaNoteAfterOk(ma) && norm(L(mb).statusText) === '检查结果' && norm(L(ma).statusText) === '只读说明', { before: { fastProof: fb, chip: L(mb) && L(mb).statusText, note: mb && noteOf(mb).slice(0, 260), advisors: mb && mb.newServerLog.advisors, proofTries: mb && mb.newServerLog.proofTries }, after: { fastProof: fa, chip: L(ma) && L(ma).statusText, note: ma && noteOf(ma).slice(0, 300), advisors: ma && ma.newServerLog.advisors, proofTries: ma && ma.newServerLog.proofTries } })
    ok('d-meta-step: both meta turns are read-only — goal note card (status note, 0 diagnostics), proof body unchanged (Before [] / After ["apply Set.ext"]), last_reject null, 0 translator; Before runs no proof-try, After runs no proof-try/advisor on the meta turn', mb !== undefined && ma !== undefined && L(mb) !== null && L(mb).kind === 'goal' && L(mb).statusData === 'note' && L(mb).diagCount === 0 && L(ma) !== null && L(ma).kind === 'goal' && L(ma).statusData === 'note' && L(ma).diagCount === 0 && mb.state.proof_body_len === 0 && JSON.stringify(ma.state.proof_body) === JSON.stringify([APPLY_STEP]) && mb.state.proof_last_reject === null && ma.state.proof_last_reject === null && mb.newServerLog.proofTries.length === 0 && ma.newServerLog.proofTries.length === 0 && ma.newServerLog.advisors.length === 0 && sideModelZero(rb) && sideModelZero(ra), { before: { kind: L(mb) && L(mb).kind, status: L(mb) && L(mb).statusData, diag: L(mb) && L(mb).diagCount, body: mb && mb.state.proof_body, lastReject: mb && mb.state.proof_last_reject, proofTries: mb && mb.newServerLog.proofTries, advisors: mb && mb.newServerLog.advisors }, after: { kind: L(ma) && L(ma).kind, status: L(ma) && L(ma).statusData, diag: L(ma) && L(ma).diagCount, body: ma && ma.state.proof_body, lastReject: ma && ma.state.proof_last_reject, proofTries: ma && ma.newServerLog.proofTries, advisors: ma && ma.newServerLog.advisors } })
    ok('d-meta-step: both sides keep issued_qid=I.11.symdiff-sdiff-1, skipped=[I.11.symdiff-4], history, last_card proof; After keeps the derived proof in flight (body unchanged, derived_proofs intact, last_decision stays proof-next-id)', mb.state.issued_qid === SDIFF_QID && ma.state.issued_qid === SDIFF_QID && skippedQidOk(mb.state) && skippedQidOk(ma.state) && historyOk(mb.state, 'd-meta-step') && historyOk(ma.state, 'd-meta-step') && mb.state.last_card === 'proof' && ma.state.last_card === 'proof' && mb.state.issued_proof === BEFORE_I1_FALLBACK && ma.state.issued_proof === DERIVED.symdiff4.id && ma.state.derived_proofs.includes(DERIVED.symdiff4.id) && ma.state.last_decision && ma.state.last_decision.reason === 'proof-next-id' && ma.state.last_decision.proofId === DERIVED.symdiff4.id && ma.state.derived_proofs.length === 1 && mb.state.derived_proofs.length === 0, { before: { issued_qid: mb.state.issued_qid, issued_proof: mb.state.issued_proof, last_card: mb.state.last_card, derived: mb.state.derived_proofs, last_decision: mb.state.last_decision }, after: { issued_qid: ma.state.issued_qid, issued_proof: ma.state.issued_proof, last_card: ma.state.last_card, derived: ma.state.derived_proofs, last_decision: ma.state.last_decision } })
    const cb = turnOf(rb, 'continue-after-meta'); const ca = turnOf(ra, 'continue-after-meta')
    const ub = turnOf(rb, 'resume-proof'); const ua = turnOf(ra, 'resume-proof')
    ok('d-meta-step: both sides 继续做题 re-issue the pending I.11.symdiff-sdiff-1 question card and keep the proof in flight — Before I.1 at stage 0 ([], lead 证明进度已保留在第 0 步), After derived at stage 1 (["apply Set.ext"], lead 证明进度已保留在第 1 步)', cb !== undefined && ca !== undefined && L(cb) !== null && L(ca) !== null && L(cb).kind === 'question' && L(ca).kind === 'question' && L(cb).code === SDIFF_QID && L(ca).code === SDIFF_QID && turnFastOk(cb, 'next') && turnFastOk(ca, 'next') && leadOf(cb).includes('证明进度已保留在第 0 步') && leadOf(ca).includes('证明进度已保留在第 1 步') && cb.state.issued_qid === SDIFF_QID && ca.state.issued_qid === SDIFF_QID && cb.state.issued_proof === BEFORE_I1_FALLBACK && ca.state.issued_proof === DERIVED.symdiff4.id && cb.state.proof_body_len === 0 && JSON.stringify(ca.state.proof_body) === JSON.stringify([APPLY_STEP]) && ca.state.derived_proofs.includes(DERIVED.symdiff4.id) && cb.state.last_card === 'question' && ca.state.last_card === 'question', { before: { code: L(cb) && L(cb).code, lead: cb && cb.leadText, issued_proof: cb && cb.state.issued_proof, body: cb && cb.state.proof_body, last_card: cb && cb.state.last_card }, after: { code: L(ca) && L(ca).code, lead: ca && ca.leadText, issued_proof: ca && ca.state.issued_proof, body: ca && ca.state.proof_body, last_card: ca && ca.state.last_card } })
    ok('d-meta-step: both sides 回到证明 resume their proof — Before I.1 proof card stage 0 (0 tactics, 1 goal, no lead); After derived goal card stage 1 (1 goal, apply Set.ext kept) with the original-question lead before the card', ub !== undefined && ua !== undefined && L(ub) !== null && L(ua) !== null && L(ub).kind === 'proof' && L(ub).proofId === BEFORE_I1_FALLBACK && L(ub).tacticRows === 0 && L(ub).goalCount === 1 && leadOf(ub) === '' && L(ua).kind === 'goal' && L(ua).statusData === 'open' && L(ua).proofId === DERIVED.symdiff4.id && L(ua).tacticRows === 1 && norm(L(ua).lastTacticText).includes(APPLY_STEP) && L(ua).goalCount === 1 && leadSymDiff4Ok(ua) && leadBeforeCard(ua) && turnFastOk(ub, 'proof-resume') && turnFastOk(ua, 'proof-resume') && ub.state.issued_proof === BEFORE_I1_FALLBACK && ub.state.proof_body_len === 0 && ua.state.issued_proof === DERIVED.symdiff4.id && JSON.stringify(ua.state.proof_body) === JSON.stringify([APPLY_STEP]) && ua.state.derived_proofs.includes(DERIVED.symdiff4.id) && ub.state.issued_qid === SDIFF_QID && ua.state.issued_qid === SDIFF_QID && ub.state.last_card === 'proof' && ua.state.last_card === 'proof' && sideModelZero(rb) && sideModelZero(ra), { before: { kind: L(ub) && L(ub).kind, proofId: L(ub) && L(ub).proofId, rows: L(ub) && L(ub).tacticRows, goals: L(ub) && L(ub).goalCount, lead: ub && ub.leadText, issued_proof: ub && ub.state.issued_proof, body: ub && ub.state.proof_body, fast: ub && fastOf(ub) }, after: { kind: L(ua) && L(ua).kind, proofId: L(ua) && L(ua).proofId, rows: L(ua) && L(ua).tacticRows, goals: L(ua) && L(ua).goalCount, lead: ua && ua.leadText, issued_proof: ua && ua.state.issued_proof, body: ua && ua.state.proof_body, fast: ua && fastOf(ua) } })
  })

  /* e-interleave: Before cross-chapter I.1 singleton_ne_empty vs After derived sdiff_eq_inter_compl */
  pair('e-interleave', (rb, ra) => {
    const tb = turnOf(rb, 'continue'); const ta = turnOf(ra, 'continue')
    const pb = lastProofId(tb); const pa = lastProofId(ta)
    ok('e-interleave: Before auto-interleave = cross-chapter I.1 ' + BEFORE_INTERLEAVE + ' (the 18:06 incident); After = derived same-chapter I.11 ' + DERIVED.sdiff1.id + '; neither is the other', pb === BEFORE_INTERLEAVE && pa === DERIVED.sdiff1.id && pb !== pa && pb.startsWith('set-theory/I.1/') && pa.startsWith('from-choice/I.11.') && turnFastOk(tb, 'next') && turnFastOk(ta, 'next') && tb.newCard === true && ta.newCard === true && proofCardSdiff1Ok(ta) && editedNoneOf(fullOf(ta), ['singleton_ne_empty', 'singleton_eq_singleton_iff', 'set-theory/I.1/']), { beforeProof: pb, afterProof: pa, beforeHeading: tb && L(tb) && L(tb).headingText, afterHeading: ta && L(ta) && L(ta).headingText, beforeFast: fastOf(tb), afterFast: fastOf(ta) })
    ok('e-interleave: both entered via 继续做题/continue → auto-interleave (fast rule next, intent continue; not 下一题/换一题); both keep history 8 with last I.11.symdiff-sdiff-1, issued_qid null, last_card proof, flow.lastExercise 8', turnFastOk(tb, 'next') && turnFastOk(ta, 'next') && fastOf(tb)[0].intent === 'continue' && fastOf(ta)[0].intent === 'continue' && historyOk(tb.state, 'e-interleave') && historyOk(ta.state, 'e-interleave') && tb.state.history_qids[7] === SDIFF_QID && ta.state.history_qids[7] === SDIFF_QID && tb.state.issued_qid === null && ta.state.issued_qid === null && tb.state.last_card === 'proof' && ta.state.last_card === 'proof' && tb.state.flow && ta.state.flow && tb.state.flow.lastExercise === 8 && ta.state.flow.lastExercise === 8 && tb.state.proof_body_len === 0 && ta.state.proof_body_len === 0, { before: { history: tb.state.history_qids, lastExercise: tb.state.flow && tb.state.flow.lastExercise, issued_qid: tb.state.issued_qid, last_card: tb.state.last_card }, after: { history: ta.state.history_qids, lastExercise: ta.state.flow && ta.state.flow.lastExercise, issued_qid: ta.state.issued_qid, last_card: ta.state.last_card } })
    ok('e-interleave: Before plain interleave decision (no lead/derived/from/theorem); After 3-line original-question lead + derived decision/meta (source interleave, from I.11.symdiff-sdiff-1, theorem sdiff_eq_inter_compl) + derived_proofs', leadOf(tb) === '' && editedNoneOf(fullOf(tb), ['原选择题', '现场转出的证明题', 'sdiff_eq_inter_compl']) && tb.state.last_decision && tb.state.last_decision.reason === 'interleave-proof' && tb.state.last_decision.proofId === BEFORE_INTERLEAVE && tb.state.last_decision.derived === undefined && tb.state.derived_proofs.length === 0 && fastProofOf(tb) !== null && fastProofOf(tb).source === undefined && leadSdiff1Ok(ta) && leadBeforeCard(ta) && fastProofOf(ta) !== null && fastProofOf(ta).source === 'interleave' && fastProofOf(ta).derived === true && fastProofOf(ta).from === SDIFF_QID && fastProofOf(ta).theorem === 'sdiff_eq_inter_compl' && ta.state.last_decision && ta.state.last_decision.reason === 'interleave-proof' && ta.state.last_decision.proofId === DERIVED.sdiff1.id && ta.state.last_decision.derived === true && ta.state.last_decision.from === SDIFF_QID && ta.state.last_decision.theorem === 'sdiff_eq_inter_compl' && ta.state.derived_proofs.includes(DERIVED.sdiff1.id), { before: { lead: tb && tb.leadText, decision: tb.state.last_decision, fastProof: fastProofOf(tb), derived: tb.state.derived_proofs }, after: { lead: ta && ta.leadText, decision: ta.state.last_decision, fastProof: fastProofOf(ta), derived: ta.state.derived_proofs } })
    ok('e-interleave: both sides run auto-interleave on the fast path only (0 translator / 0 model calls)', sideModelZero(rb) && sideModelZero(ra), { before: rb.mockCounts, after: ra.mockCounts })
  })

  /* cross-scenario "no I.1 fallback after" + Before fallback consistency */
  {
    const beforeProofs = []
    if (b('a-button') !== null) beforeProofs.push(lastProofId(turnOf(b('a-button'), 'to-proof')))
    if (b('d-meta-step') !== null) beforeProofs.push(lastProofId(turnOf(b('d-meta-step'), 'to-proof')))
    if (b('e-interleave') !== null) beforeProofs.push(lastProofId(turnOf(b('e-interleave'), 'continue')))
    if (beforeProofs.length > 0) {
      ok('fallback-before: Before always falls to a cross-chapter set-theory/I.1 proof on the old card / interleave path (a=d=singleton_eq_singleton_iff, e=singleton_ne_empty); no from-choice/ derivation exists in Baseline', beforeProofs.every((id) => id.startsWith('set-theory/I.1/')) && beforeProofs.includes(BEFORE_I1_FALLBACK) && beforeProofs.includes(BEFORE_INTERLEAVE) && beforeProofs.every((id) => !id.startsWith('from-choice/')), { beforeProofs })
    }
    const afterProofs = []
    if (a('a-button') !== null) afterProofs.push(lastProofId(turnOf(a('a-button'), 'to-proof')))
    if (a('b-typed') !== null) afterProofs.push(lastProofId(turnOf(a('b-typed'), 'typed')))
    if (a('d-meta-step') !== null) afterProofs.push(lastProofId(turnOf(a('d-meta-step'), 'to-proof')))
    if (a('e-interleave') !== null) afterProofs.push(lastProofId(turnOf(a('e-interleave'), 'continue')))
    if (afterProofs.length > 0) {
      ok('no-i1-fallback-after: every After proof card is a live-derived `from-choice/I.11/...` exercise (a/b/d=symmDiff_univ, e=sdiff_eq_inter_compl); no set-theory/I.1/ fallback, no singleton_ne_empty/singleton_eq_singleton_iff, no compl_union same-chapter substitute', afterProofs.every((id) => id.startsWith('from-choice/I.11.')) && afterProofs.includes(DERIVED.symdiff4.id) && afterProofs.includes(DERIVED.sdiff1.id) && afterProofs.every((id) => !/set-theory\/I\.1\/|singleton_ne_empty|singleton_eq_singleton_iff|compl_union/.test(id)), { afterProofs })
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
    capturedAt: new Date().toISOString(),
    issue: '#361',
    issueUrl: 'https://github.com/ColorlessBoy/sokonanoda-lang/issues/361',
    harness: 'reports/2026-12-26-proof-natural/capture.mjs',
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
      issueComments: 'direction correction 2026-12-26 17:56 + 18:06 incident (proof-from-choice live script; meta question; auto-interleave no cross-chapter I.1 fallback)',
      seedCommon: "order_mode='sequential'; history symdiff-1..3 answered {choice:1, correct:true}; flow={served:0,lastExercise:0}; proof_done={}; proof_skipped=[]; skipped=[]; issued_code=null; no proof in flight; last_card='question'; last_decision=null",
      scenarioSeeds: {
        'a-button': "issued_qid='I.11.symdiff-4', skipped=[]",
        'b-typed': "issued_qid='I.11.symdiff-sdiff-1', skipped=['I.11.symdiff-4']",
        'c-no-proof': "issued_qid='I.11.symdiff-sdiff-1', skipped=['I.11.symdiff-4']",
        'd-meta-step': "issued_qid='I.11.symdiff-4', skipped=[]",
        'e-interleave': "issued_qid=null, last_card=null; history=" + JSON.stringify(INTERLEAVE_HISTORY) + "; proof_done={all 35 I.11 bank proof ids:true}; calibration={step:6,done:true}; taught={all 280 lesson keys:true}; flow={served:0,lastExercise:0}",
      },
      i11ProofIds: I11_PROOF_IDS,
      lessonKeyCount: LESSON_KEYS.length,
      interleaveSeedNote: '3 earlier answered I.1.empty-1..3 (kp.i1.empty x3) + the 5 unit46 questions ending I.11.symdiff-sdiff-1: needed so Baseline proof_candidates() is ready and actually emits singleton_ne_empty (with 8 I.11-only answers Baseline does not interleave at all)',
      typedToProofMessage: TYPED_TO_PROOF,
      buttonToProofMessage: BUTTON_TO_PROOF,
      typedNoProofMessage: TYPED_NO_PROOF,
      metaQuestion: META_QUESTION,
      applyStep: APPLY_STEP,
      derived: DERIVED,
      expectedBefore: {
        a: BEFORE_I1_FALLBACK,
        d: BEFORE_I1_FALLBACK,
        e: BEFORE_INTERLEAVE,
        cNoProof: 'slow model (typed 转证明 is not fast in Baseline)',
        bTyped: 'slow model (hand-typed 转证明 is not fast in Baseline)',
      },
      mock: {
        translator: MOCK_TRANSLATOR_REPLY,
        title: MOCK_TITLE_REPLY,
        slowModelReply: MOCK_MODEL_REPLY,
        slowModelDelayMs: MOCK_SLOW_DELAY_MS,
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
      console.log(`- ${side}-${key}: proofId=${r.proofId || '-'} · card=${last && last.lastFence ? last.lastFence.kind + (last.lastFence.proofId ? ':' + last.lastFence.proofId : '') : '(none)'} · fast=${r.fastEventsAll.map((e) => e.rule).join(',') || '-'} · mock=${JSON.stringify(r.mockCounts)} · state(qid=${r.finalState.issued_qid || '-'}, proof=${r.finalState.issued_proof || '-'}, body=${r.finalState.proof_body_len}, lastCard=${r.finalState.last_card || '-'}, derived=${r.finalState.derived_proofs.length})`)
    }
  }
  if (failures.length > 0) process.exitCode = 1
} finally {
  try { if (ws !== null) ws.close() } catch { /* gone */ }
  try { if (currentInfo !== null) await stopScenario(currentInfo) } catch { /* best effort */ }
  try { browser.kill('SIGKILL') } catch { /* gone */ }
  await sleep(700)
}
