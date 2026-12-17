/**
 * Proof track flow (#299): the single place that turns an explicit card action
 * into engine state + a kernel-judged card. It is wired into the quiz service
 * (the same service that owns `question` / `card` / `code` tracks), so there is
 * no second state machine and no host-side session files.
 *
 * Invariants (the historical bugs this guards against):
 *  - only explicit card actions reach this module; chat free text never does
 *    (classification lives in `classifyFast` and only matches action tags);
 *  - translation may only APPEND one step; an empty step or a candidate equal
 *    to the current body changes no state (no fake stages);
 *  - the kernel (`scripts/soko grade --json` / `query state`) is the only judge;
 *    diagnostics are shown and the body is not persisted;
 *  - grading happens on temp files under the OS temp dir (no workspace writes).
 *
 * State lives in the course engine's state file: `issued_proof`, `proof_body`,
 * `proof_done`, `proof_stage`, `proof_skipped` (see engine.py).
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { runSoko } from './soko-run.mjs'

/** Fast-path action types this flow answers (also added to QUIZ_TURN_TYPES). */
export const PROOF_ACTION_TYPES = Object.freeze([
  'proof-step', 'proof-hint', 'proof-skip', 'proof-next', 'proof-rewind', 'proof-switch',
])

const TAG_RE = /^\s*>\s*([A-Za-z0-9][A-Za-z0-9._/-]*)\s*·\s*(提交这一步|提示|跳过|换题|转证明题|转证明|撤销一步|回到第\s*(\d+)\s*步)\s*(?:\n([\s\S]*))?$/
const PROOF_START_RE = /^\s*(?:(?:给|帮)我)?\s*(?:出|来|给|要|看)?\s*(?:一?道|个)?\s*(?:证明题|证明练习|proof)\s*(?:([A-Za-z0-9][A-Za-z0-9._/-]*))?\s*[!！。.~～?？]*\s*$/i
/* 默认 0 = 不限时（用户 2026-12-17「不应该有时限」）；显式正数才限时。 */
const GRADE_TIMEOUT_MS = 0
const QUERY_TIMEOUT_MS = 0
const TRANSLATE_TIMEOUT_MS = 0

/* ------------------------------------------------------------ message parse */

/**
 * Parse the explicit card action carried by a composer message.
 * @param text - raw user text.
 * @returns `{action, proofId, body, stage?}` or null (ordinary chat text).
 */
export function parseProofAction(text) {
  if (typeof text !== 'string') return null
  const match = TAG_RE.exec(text)
  if (match === null) return null
  const proofId = match[1]
  const verb = match[2]
  const body = typeof match[4] === 'string' ? match[4].trim() : ''
  if (verb === '提交这一步') return { action: 'step', proofId, body }
  if (verb === '提示') return { action: 'hint', proofId, body: '' }
  if (verb === '跳过') return { action: 'skip', proofId, body: '' }
  if (verb === '换题') return { action: 'swap', proofId, body: '' }
  if (verb === '转证明题' || verb === '转证明') return { action: 'to-proof', proofId, body: '' }
  if (verb === '撤销一步') return { action: 'rewind', proofId, body: '' }
  const stage = Number(match[3])
  return { action: 'rewind', proofId, body: '', stage: Number.isInteger(stage) && stage >= 0 ? stage : 0 }
}

/**
 * Classify an explicit proof command/action for the fast path.
 * @param model - request model; proof actions only exist for `quiz-auto`.
 * @param text - raw user text.
 * @returns `{type, proofId, body, stage?}` or null.
 */
export function classifyProofFast(model, text) {
  if (model !== 'quiz-auto') return null
  const action = parseProofAction(text)
  if (action !== null) {
    if (action.action === 'step') return { type: 'proof-step', proofId: action.proofId, body: action.body }
    if (action.action === 'hint') return { type: 'proof-hint', proofId: action.proofId }
    if (action.action === 'skip') return { type: 'proof-skip', proofId: action.proofId }
    if (action.action === 'swap') return { type: 'proof-next', proofId: action.proofId, swap: true }
    if (action.action === 'to-proof') return { type: 'proof-switch', fromQid: action.proofId }
    return { type: 'proof-rewind', proofId: action.proofId, stage: action.stage }
  }
  const start = PROOF_START_RE.exec(typeof text === 'string' ? text : '')
  if (start !== null) {
    return { type: 'proof-next', proofId: typeof start[1] === 'string' ? start[1] : '', explicit: true }
  }
  return null
}

/* --------------------------------------------------------------- card text */

const STATEMENT_ASK = '在下面写下这一步想做什么（中文或一条 tactic 都行），点【提交】内核判完回目标卡；点【提示】看课程提示。'

function slimRuns(runs) {
  if (!Array.isArray(runs)) return []
  const out = []
  for (const run of runs) {
    if (run === null || typeof run !== 'object' || typeof run.text !== 'string') continue
    const item = { text: run.text }
    if (typeof run.kind === 'string') item.kind = run.kind
    out.push(item)
  }
  return out
}

/** Kernel goal → card payload shape (runs kept for source-notation colors). */
export function slimGoal(goal) {
  const binders = []
  if (Array.isArray(goal?.binders)) {
    for (const binder of goal.binders) {
      if (binder === null || typeof binder !== 'object') continue
      binders.push({
        name: String(binder.name ?? ''),
        ty: String(binder.ty ?? ''),
        ty_runs: slimRuns(binder.ty_runs),
      })
    }
  }
  return {
    goal: String(goal?.goal ?? ''),
    goal_runs: slimRuns(goal?.goal_runs),
    binders,
  }
}

/** Declaration statement from a template (`:= by` tail dropped). */
export function statementOf(template) {
  const lines = String(template ?? '').split('\n')
  const start = lines.findIndex((line) => /^(theorem|def|lemma|example)\b/.test(line))
  if (start < 0) return ''
  const kept = []
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index]
    kept.push(line)
    if (line.includes(':=')) break
  }
  return kept.join('\n').replace(/\s*:=\s*by\s*$/, '').trim()
}

/** Declaration name from a statement/template first line. */
export function declNameOf(source) {
  const match = /^(?:theorem|def|lemma|example)\s+([^\s(:]+)/m.exec(String(source ?? ''))
  return match === null ? '' : match[1]
}

const PROOF_HINT_MARK = /(?:思路|关键件|提示|做法|要点)\s*[:：]/

/** 题库 title 里常混着「思路/关键件」⇒ 卡片标题只留第一句（与 engine 同口径，双保险）。 */
export function cleanProofTitle(value) {
  const raw = String(value ?? '').trim()
  const stripped = raw.replace(/^练习\s*\d*\s*[（(][^）)]*[)）]\s*[:：]?\s*/, '')
  const first = PROOF_HINT_MARK.test(stripped) ? stripped.split(PROOF_HINT_MARK)[0] : stripped
  return first.trim().replace(/[。.;；]+$/, '').slice(0, 80)
}

export function proofCardPayload(exercise, { goals, tactics, stage }) {
  return {
    coach: true,
    id: exercise.id,
    source: exercise.source,
    title: cleanProofTitle(exercise.title),
    statement: statementOf(exercise.template),
    goals,
    tactics: Array.isArray(tactics) ? tactics : [],
    stage: Number.isInteger(stage) ? stage : 0,
    available: [
      'tactic：intro / exact / apply / assumption / rfl / unfold / match / constructor / left / right / use / exfalso / cases / have / sorry / ·',
      '库：lib.Set 的 ∈ ⊆ ∪ ∩ \\ ᶜ、Set.ext；Classical.byContradiction / Classical.em 可用',
    ],
    ask: STATEMENT_ASK,
  }
}

export function goalCardPayload({ proof, stage, status, tactics, goals, diagnostics, note, hints, draft, available, exercise }) {
  const payload = {
    coach: true,
    problem: proof,
    stage: Number.isInteger(stage) && stage >= 0 ? stage : 0,
    status: typeof status === 'string' ? status : 'open',
    tactics: Array.isArray(tactics) ? tactics : [],
    goals: Array.isArray(goals) ? goals : [],
    diagnostics: Array.isArray(diagnostics) ? diagnostics : [],
  }
  /* #324 过程卡保留题目：与 proofCardPayload 同源（出处/干净标题/定理声明）；
   * 不带 hints 与 solution（提示仍只在显式【提示】动作里给），旧卡无这些字段照旧渲染。 */
  if (exercise !== null && typeof exercise === 'object') {
    payload.source = exercise.source
    payload.title = cleanProofTitle(exercise.title)
    payload.statement = statementOf(exercise.template)
  }
  if (typeof note === 'string' && note !== '') payload.note = note
  if (Array.isArray(hints) && hints.length > 0) payload.hints = hints
  if (typeof draft === 'string' && draft !== '') payload.draft = draft
  if (Array.isArray(available) && available.length > 0) payload.available = available
  return payload
}

/* --------------------------------------------------------- kernel channel */

/** One proof file: template header + accepted steps + a trailing `sorry`. */
export function composeProofFile(template, steps, sorryIndent = 2) {
  const lines = String(template ?? '').split('\n')
  const byIndex = lines.findIndex((line) => line.includes(':= by'))
  if (byIndex < 0) return null
  const header = lines.slice(0, byIndex + 1)
  const body = []
  for (const step of Array.isArray(steps) ? steps : []) {
    const text = flattenProofStep(String(step ?? ''))
    for (const line of text.split('\n')) body.push(line)
  }
  const indent = Number.isInteger(sorryIndent) && sorryIndent >= 0 ? sorryIndent : 2
  return [...header, ...body, ' '.repeat(indent) + 'sorry'].join('\n') + '\n'
}

/**
 * Flatten one explicit `·` bullet branch to top-level tactics (#319).
 *
 * The proof body is append-only and new steps land after every accepted step,
 * so a step keeping its bullet would put later steps outside the branch scope
 * (`h`/`c` become unknown identifiers). A step with exactly one bullet drops
 * the marker and shifts its branch block left by the bullet indent; zero or
 * multiple bullets are left verbatim (multi-branch steps keep their shape).
 * @param step - one accepted/translated tactic block.
 * @returns the step with its single bullet branch flattened.
 */
export function flattenProofStep(step) {
  const raw = String(step ?? '')
  const lines = raw.split('\n')
  const bullets = []
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^(\s*)·[ \t]*(.*)$/.exec(lines[index])
    if (match !== null) bullets.push({ index, indent: match[1].length, rest: match[2] })
  }
  if (bullets.length !== 1) return raw
  const bullet = bullets[0]
  const out = []
  for (let index = 0; index < lines.length; index += 1) {
    if (index < bullet.index) {
      out.push(lines[index])
      continue
    }
    if (index === bullet.index) {
      out.push(bullet.rest)
      continue
    }
    const line = lines[index]
    if (line.trim() === '') {
      out.push('')
      continue
    }
    const leading = /^[ \t]*/.exec(line)[0].length
    if (leading >= bullet.indent) {
      out.push(line.slice(bullet.indent))
      continue
    }
    for (let rest = index; rest < lines.length; rest += 1) out.push(lines[rest])
    break
  }
  return out.join('\n')
}

/** Parse one `grade --json` event stream. */
export function parseGradeEvents(stdout) {
  const events = []
  for (const raw of String(stdout).split('\n')) {
    const line = raw.trim()
    if (!line.startsWith('{')) continue
    try {
      const event = JSON.parse(line)
      if (event !== null && typeof event === 'object' && !Array.isArray(event)) events.push(event)
    } catch (error) { /* non-event line */ }
  }
  return events
}

export function verdictOf(events) {
  const checked = []
  const diagnostics = []
  for (const event of events) {
    if (event.type === 'decl.checked' && typeof event.name === 'string') checked.push(event.name)
    if (event.type === 'diagnostic') {
      const start = event.span !== null && typeof event.span === 'object' && event.span.start !== null
        && typeof event.span.start === 'object' ? event.span.start : {}
      diagnostics.push({
        code: String(event.code ?? ''),
        line: Number.isInteger(start.line) ? start.line : 0,
        message: String(event.message ?? ''),
      })
    }
  }
  return { checked, diagnostics }
}

/* ----------------------------------------------------------- the flow */

function readJsonText(raw) {
  try {
    const parsed = JSON.parse(String(raw))
    return parsed !== null && typeof parsed === 'object' ? parsed : null
  } catch (error) {
    return null
  }
}

/* ------------------------------------------------- subset syntax precheck */

/** 已知的「Lean 4 合法但本子集不支持」写法：判卷前先自查，直接进 repair 循环。 */
const UNSUPPORTED = [
  { re: /(^|[^A-Za-z0-9_])((?!(?:Or|Exists|False|And|Not)\b)[A-Za-z_][A-Za-z0-9_']*)\.elim\b/, code: 'subset-dot-elim',
    message: '点记法消去（h.elim）是 Lean 4 写法，本子集不支持。分情况用 `apply Or.elim h`（h 是 `a ∨ b` 假设，正好留下 2 个分支目标），或用 `cases h with | inl hA => … | inr hB => …`（放进 `have` 里，不要作最后一步）。' },
  { re: /\b(obtain|rcases|rintro|calc|tauto|aesop)\b|\b(?:exact|apply)\?/, code: 'subset-lean-only',
    message: '这是 Lean 4 的写法，本子集不支持；只能用 16 条 tactic（intro/exact/apply/assumption/rfl/unfold/match/constructor/left/right/use/exfalso/cases/have/sorry/·）。' },
  { re: /\b(simp|simpa|omega|linarith|rwa)\b/, code: 'subset-lean-only',
    message: '本子集没有 simp/omega/linarith 这类自动化 tactic；请按定义展开（unfold / cases / exact / apply）一步步写。' },
  { re: /\b(rw|rewrite|intros)\b/, code: 'subset-rename',
    message: '本子集没有 rw/rewrite/intros：展开用 `unfold`，引入假设用 `intro`（或重复 intro）。' },
]

/**
 * Deterministic subset-syntax precheck, run before the kernel.
 * Catches Lean-4-only forms the teaching subset does not implement, plus
 * `sorry` placeholders that would pose as "分情况讨论" and can never be
 * repaired by an append-only body.
 * @param step - translated tactic block.
 * @param instruction - the learner's own words (explicit placeholder requests are honoured).
 * @returns kernel-shaped diagnostics (`{code, line, message}`); empty when the step looks legal.
 */
export function precheckStep(step, instruction = '') {
  const diagnostics = []
  for (const rule of UNSUPPORTED) {
    if (rule.re.test(step)) diagnostics.push({ code: rule.code, line: 0, message: rule.message })
  }
  /* 用户 2026-12-15：翻译器拿 `cases … sorry` 占位冒充「分情况讨论」，append-only 的
   * 证明体之后补不回来。除非学习者明说要占位，否则 step 里不许出现 sorry。 */
  if (/\bsorry\b/.test(step) && !/(sorry|占位|跳过|不会|放弃|先不|暂不)/i.test(String(instruction || ''))) {
    diagnostics.push({
      code: 'subset-sorry',
      line: 0,
      message: '不要在 step 里用 sorry 占位（除非学习者明确要求）；每支都要给出收尾，或把能写完的整块写出来。',
    })
  }
  return diagnostics
}

/**
 * Build the proof flow bound to one quiz service.
 * @param deps - `{repoRoot, runEngine, readState, cardToolCall, getTranslator, log, backend}`.
 *   `runEngine(args)` runs one engine command through the service transport
 *   (local or backend) and returns its parsed JSON; `readState(file)` reads the
 *   raw engine state file; `cardToolCall(kind, payload)` builds the
 *   `learn_card` tool call; `getTranslator()` returns the host-injected
 *   streaming translator (or null); `backend` is the configured learn backend
 *   object (truthy ⇒ `/engine` ignores `--state`).
 */
export function createProofFlow(deps = {}) {
  const repoRoot = typeof deps.repoRoot === 'string' && deps.repoRoot !== '' ? deps.repoRoot : process.cwd()
  const courseRoot = path.join(repoRoot, 'courses', 'set-theory')
  const sokoPath = path.join(repoRoot, 'scripts', 'soko')
  const runEngine = typeof deps.runEngine === 'function' ? deps.runEngine : async () => { throw new Error('proof-engine-missing') }
  const cardToolCall = typeof deps.cardToolCall === 'function' ? deps.cardToolCall : null
  const getTranslator = typeof deps.getTranslator === 'function' ? deps.getTranslator : () => null
  const log = typeof deps.log === 'function' ? deps.log : () => {}
  const cardMode = deps.cardMode === true
  const backendMode = deps.backend !== null && typeof deps.backend === 'object'

  /** Plain-text rendering for the legacy non-card mode (never used by DSH). */
  function payloadText(kind, payload) {
    if (kind === 'proof') {
      const lines = ['证明题 · ' + String(payload.id || '')]
      if (typeof payload.title === 'string' && payload.title !== '') lines.push(payload.title)
      if (typeof payload.statement === 'string' && payload.statement !== '') lines.push('', payload.statement)
      lines.push('', '在输入框写：> ' + String(payload.id || '') + ' · 提交这一步，然后换行写你的这一步。')
      return lines.join('\n')
    }
    const status = typeof payload.status === 'string' ? payload.status : 'open'
    const lines = ['证明题 · ' + String(payload.problem || '') + ' · 阶段 ' + String(payload.stage || 0)
      + (status === 'closed' ? ' · 证明闭合' : '')]
    const tactics = Array.isArray(payload.tactics) ? payload.tactics : []
    for (const step of tactics) lines.push('  ' + step)
    const goals = Array.isArray(payload.goals) ? payload.goals : []
    for (const goal of goals) lines.push('⊢ ' + String(goal.goal || ''))
    if (typeof payload.note === 'string' && payload.note !== '') lines.push('', payload.note)
    return lines.join('\n')
  }

  const reply = (kind, payload, text = '') => {
    const toolCall = cardMode && cardToolCall !== null ? cardToolCall(kind, payload) : null
    return {
      kind,
      text: cardMode ? text : (text !== '' ? text : payloadText(kind, payload)),
      toolCall,
      payload,
    }
  }

  function tmpDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'soko-proof-'))
  }

  function writeProofFile(dir, exercise, steps, sorryIndent = 2) {
    const text = composeProofFile(exercise.template, steps, sorryIndent)
    if (text === null) return null
    const file = path.join(dir, 'proof.sokonanoda')
    fs.writeFileSync(file, text)
    return file
  }

  /** Kernel verdict for one candidate body; infra failures throw. */
  async function gradeBody(exercise, steps) {
    const dir = tmpDir()
    try {
      const file = writeProofFile(dir, exercise, steps)
      if (file === null) throw new Error('proof-template-has-no-by')
      const result = await runSoko(sokoPath, ['grade', '--root', courseRoot, file, '--json'],
        { cwd: repoRoot, timeoutMs: GRADE_TIMEOUT_MS })
      const events = parseGradeEvents(result.stdout)
      if (events.length === 0) throw new Error('proof-grade-no-events')
      const verdict = verdictOf(events)
      const decl = declNameOf(exercise.template)
      return {
        diagnostics: verdict.diagnostics,
        closed: decl !== '' && verdict.checked.includes(decl),
      }
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch (error) { /* temp only */ }
    }
  }

  /** Leading spaces of one line (tabs are not used by translated steps). */
  function leadingSpaces(line) {
    const match = /^ */.exec(String(line ?? ''))
    return match === null ? 0 : match[0].length
  }

  /** One `query state` read at the trailing `sorry` composed with `sorryIndent`. */
  async function queryGoalsAt(exercise, steps, sorryIndent) {
    const dir = tmpDir()
    try {
      const file = writeProofFile(dir, exercise, steps, sorryIndent)
      if (file === null) return []
      const lines = fs.readFileSync(file, 'utf8').split('\n')
      let hit = null
      for (let index = lines.length - 1; index >= 0; index -= 1) {
        const match = /\bsorry\b/.exec(lines[index])
        if (match !== null) {
          hit = [index + 1, match.index + match[0].length]
          break
        }
      }
      if (hit === null) return []
      const result = await runSoko(sokoPath, ['query', 'state', '--root', courseRoot, '--file', file,
        '--line', String(hit[0]), '--col', String(hit[1])], { cwd: repoRoot, timeoutMs: QUERY_TIMEOUT_MS })
      const parsed = readJsonText(result.stdout)
      if (parsed === null || parsed.ok !== true) return []
      return (parsed.data?.goals ?? []).map(slimGoal)
    } catch (error) {
      return []
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch (error) { /* temp only */ }
    }
  }

  /** Identity of one goal for merging the focused and top-level reads. */
  function goalKey(goal) {
    const binders = Array.isArray(goal?.binders)
      ? goal.binders.map((binder) => String(binder?.name ?? '') + ':' + String(binder?.ty ?? '')).join(',')
      : ''
    return String(goal?.goal ?? '') + '\u0000' + binders
  }

  /**
   * Remaining goals at the trailing `sorry` of the current body.
   *
   * #318: a bullet step hides the sibling goals inside the focused branch, so
   * query twice — once with the `sorry` indent inside the last branch (`deep`,
   * current focus) and once at the top-level indent (`flat`, the next branch
   * after the bullet closes) — and merge the two reads without duplicates.
   */
  async function goalsOf(exercise, steps) {
    const list = Array.isArray(steps) ? steps.map((step) => String(step ?? '')) : []
    const nonEmpty = list.filter((step) => step.trim() !== '')
    if (nonEmpty.length === 0) return queryGoalsAt(exercise, steps, 2)
    const lastLines = nonEmpty[nonEmpty.length - 1].split('\n').filter((line) => line.trim() !== '')
    const deep = Math.max(2, leadingSpaces(lastLines[lastLines.length - 1]) + 2)
    const flat = Math.min(...nonEmpty.flatMap((step) => step.split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => leadingSpaces(line))))
    const deepGoals = await queryGoalsAt(exercise, steps, deep)
    const flatGoals = flat === deep ? deepGoals : await queryGoalsAt(exercise, steps, flat)
    const merged = []
    const seen = new Set()
    for (const goal of [...deepGoals, ...flatGoals]) {
      const key = goalKey(goal)
      if (seen.has(key)) continue
      seen.add(key)
      merged.push(goal)
    }
    return merged
  }

  /** Engine resume/issue of one proof (optionally pinned to an id / a choice qid). */
  async function issue(stateFile, proofId, fromQid = '') {
    const args = ['proof-next', '--state', stateFile]
    if (typeof proofId === 'string' && proofId !== '') args.push('--id', proofId)
    if (typeof fromQid === 'string' && fromQid !== '') args.push('--from', fromQid)
    const step = await runEngine(args)
    if (step === null || typeof step !== 'object' || step.kind !== 'proof') return null
    return {
      exercise: step.exercise,
      body: Array.isArray(step.body) ? step.body.map((item) => String(item)) : [],
      stage: Number.isInteger(step.stage) ? step.stage : 0,
      decision: step.decision || {},
    }
  }

  /** Public title/source/template of one proof straight from the bank (read-only). */
  function bankExerciseOf(proofId) {
    try {
      const bankPath = path.join(repoRoot, 'courses', 'set-theory', 'knowledge', 'data', 'proof-exercises.json')
      const bank = JSON.parse(fs.readFileSync(bankPath, 'utf8'))
      const list = Array.isArray(bank?.exercises) ? bank.exercises : []
      const found = list.find((item) => item !== null && typeof item === 'object' && item.id === proofId)
      if (found === undefined) return null
      return { source: found.source, title: found.title, template: found.template }
    } catch (error) {
      return null
    }
  }

  /**
   * Read-only public exercise lookup for #324 (skip 卡不再持有 exercise）。
   *
   * Local engine: copy the state to a temp file and run `proof-next --id` there,
   * so the real state's `issued_proof`/`proof_body` stay untouched and another
   * in-flight proof is not switched away. Backend mode: `/engine` ignores
   * `--state` and always writes the backend's own store, so never call
   * proof-next there — read the public fields straight from the proof bank.
   * Unknown/errored lookups return null ⇒ the card omits the three fields.
   */
  async function exerciseOf(stateFile, proofId) {
    if (typeof proofId !== 'string' || proofId === '') return null
    if (backendMode) return bankExerciseOf(proofId)
    let dir = ''
    try {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soko-proof-exercise-'))
      const tempState = path.join(dir, 'state.json')
      if (typeof stateFile === 'string' && stateFile !== '' && fs.existsSync(stateFile)) {
        fs.copyFileSync(stateFile, tempState)
      }
      const step = await runEngine(['proof-next', '--state', tempState, '--id', proofId])
      if (step === null || typeof step !== 'object' || step.kind !== 'proof') return null
      return step.exercise !== null && typeof step.exercise === 'object' ? step.exercise : null
    } catch (error) {
      return null
    } finally {
      try { if (dir !== '') fs.rmSync(dir, { recursive: true, force: true }) } catch (error) { /* temp only */ }
    }
  }

  const NO_PROOF_TEXT = '现在没有进行中的证明题。说「证明题」来一道，或「开始做题」继续选择题。'

  /* ------------------------------------------------------------- actions */

  async function nextStep(stateFile, proofId, fromQid = '') {
    const issued = await issue(stateFile, proofId, fromQid)
    if (issued === null) {
      return { kind: 'proof', text: '证明题题库里暂时没有可发的题目。', toolCall: null }
    }
    const goals = await goalsOf(issued.exercise, issued.body)
    if (issued.stage > 0) {
      return reply('goal', goalCardPayload({
        proof: issued.exercise.id,
        stage: issued.stage,
        status: 'open',
        tactics: issued.body,
        goals,
        diagnostics: [],
        note: '接着上次的进度继续；在卡片里写下一步，点【提交】。',
        exercise: issued.exercise,
      }))
    }
    return reply('proof', proofCardPayload(issued.exercise, {
      goals, tactics: issued.body, stage: issued.stage,
    }))
  }

  function buildTranslatePrompt(exercise, body, goals, instruction, repair = null, hintText = '') {
    const system = [
      '你是 sokonanoda（Lean 4 教学子集）的 tactic 翻译器。只输出一个 JSON 对象 {"step":"<要追加的 tactic 块>","note":"<一句话>"}，不要解释、不要 Markdown 围栏。',
      '1) 只**追加**一步（可多行，2 空格缩进）；已有步骤一个字都别改；按「当前第一个未完成目标」推进。不要用 `·` bullet 列表——多目标按顺序换行写 tactic（`cases h with | …` 分支块除外）。',
      '2) 本子集只有 16 条 tactic：intro / exact / apply / assumption / rfl / unfold / match / constructor / left / right / use / exfalso / cases / have / sorry / ·，',
      '   以及库引理（lib.Set 的 ∈ ⊆ ∪ ∩ \\ ᶜ、Set.ext、And.left/And.right、Or.elim、Exists.intro/elim、False.elim、Classical.byContradiction、Classical.em）。',
      '3) Lean 4 有但本子集没有（不要写）：h.elim 点记法、hab.1 / hab.left 点投影、obtain、rcases、calc、simp/simpa、omega/linarith、rw/rewrite、intros。',
      '4) **只做学习者指定的这一步，绝不抢答**：说「用 have 记 h」就只写那一行；说「用 Or.elim 分类讨论 h / 分情况讨论 / 拆目标」时**只输出分解目标的那一步** `apply Or.elim h`（见 4b），**不写分支内容**，也不要包 `have hgoal …`；分支目标由内核留下、学习者下一步自己写。**不要顺手把后续目标证完**——即使剩余目标一步可证，也不要替学习者做。只有学习者明确说「把两支都证完 / 帮我做完 / 收尾」时，才写完整块。',
      '4b) 本子集 `Or.elim` 是 Lean 4 参数序：`Or.elim (h : a ∨ b) (f : a → c) (g : b → c) : c`——**主前提 h 在最前**。`apply Or.elim h` 正好留下 **2 个目标**：`a → c`、`b → c`（每支先 `intro` 再 `exact`）；h 必须是 `have h : a ∨ b := …` 这种析取假设，不是 `hx : x ∈ A ∪ B`。不要写 `h.elim`，也不要用旧的 `@Or.elim (a) (b) (c)` 三实参写法（#309 后那会留下 3 个目标、`a ∨ b` 在前）。',
      '   完整收尾时用：`apply Or.elim h` / `· intro hA` / `  <收尾第一支>` / `· intro hB` / `  <收尾第二支>`；例：`apply Or.elim h` / `· intro hA` / `  intro hab` / `  exact hA (And.left hab)` / `· intro hB` / `  intro hab` / `  exact hB (And.right hab)`。',
      '5) 反证用 `apply Classical.byContradiction`（`p` 由目标反解；写全实参 `apply Classical.byContradiction (<当前目标>)` 也可），新的目标是 `¬ 目标 → False`，通常下一步 `intro hne`。',
      '6) 不要在 step 里用 sorry 占位（除非学习者明确说「占位/先跳过/不会」）；只有学习者要求证完时，一个动作才写完整块（每支收尾），但不要多做学习者没要求的事。',
      '7) 若给了「上一轮被拒 + 内核诊断」，逐条针对诊断修正后重写，不要原样重试。',
      '8) 学习者的话不是可执行步骤（求提示/聊天/退出）时，step 返回空字符串，note 说明原因。',
    ].join('\n')
    const goalText = goals.length === 0
      ? '（没有剩余目标）'
      : goals.map((goal, index) => {
        const hyps = goal.binders.map((binder) => binder.name + ' : ' + binder.ty).join('\n')
        return (goals.length > 1 ? '目标 ' + (index + 1) + '/' + goals.length + '\n' : '')
          + (hyps !== '' ? hyps + '\n' : '') + '⊢ ' + goal.goal
      }).join('\n\n')
    const flattenedBody = body.map((step) => flattenProofStep(step))
    const user = [
      '题目（声明）：', statementOf(exercise.template), '',
      '当前证明体（已接受的步骤，按顺序）：', flattenedBody.length > 0 ? flattenedBody.join('\n') : '（空）', '',
      '剩余目标：', goalText, '',
    ]
    if (hintText !== '') user.push('课程提示（仅供参考，帮你想该用哪条策略；不要把提示原文复述给用户）：', hintText, '')
    user.push('学习者这一步：', instruction)
    if (repair !== null) {
      user.push('', '上一轮尝试（被内核拒绝）：', repair.previousStep || '（未产出合法步骤）')
      user.push('内核诊断：')
      for (const item of repair.diagnostics || []) {
        user.push(`- ${item.code || 'error'}（第 ${item.line ?? '?'} 行）：${item.message || ''}`)
      }
      user.push('请针对上面的诊断自查并修正这一步；只输出新的 JSON（step 仍只是要追加的一步）。')
    }
    return { system, user: user.join('\n') }
  }

  function parseTranslation(raw) {
    const text = String(raw ?? '')
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    let parsed = null
    try { parsed = JSON.parse(text.slice(start, end + 1)) } catch (error) { return null }
    if (parsed === null || typeof parsed !== 'object') return null
    if (typeof parsed.step !== 'string') return null
    return { step: parsed.step.trim(), note: typeof parsed.note === 'string' ? parsed.note : '' }
  }

  async function stepFlow(stateFile, fast) {
    const instruction = typeof fast.body === 'string' ? fast.body.trim() : ''
    const issued = await issue(stateFile, fast.proofId)
    if (issued === null) return { kind: 'proof', text: NO_PROOF_TEXT, toolCall: null }
    const exercise = issued.exercise
    const body = issued.body
    const stageNow = body.length
    if (instruction === '') {
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage: stageNow, status: 'note', tactics: body,
        goals: await goalsOf(exercise, body), diagnostics: [],
        note: '先在卡片的输入框写下这一步，再点【提交】。',
        exercise,
      }))
    }
    const goals = await goalsOf(exercise, body)
    const translator = getTranslator()
    if (typeof translator !== 'function') {
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage: stageNow, status: 'note', tactics: body, goals,
        diagnostics: [], draft: instruction,
        note: '翻译器不可用（host 没注入），这一步没有判分、也没有改状态。可以改用一条 tactic 试试。',
        exercise,
      }))
    }
    /* 课程提示（思路/目标形态/关键件）只给翻译器当策略参考，不发给用户；取不到就空。 */
    let hintText = ''
    try {
      const hint = await runEngine(['proof-hint', '--state', stateFile, '--proof', exercise.id])
      const hints = Array.isArray(hint.hints) ? hint.hints.filter((item) => typeof item === 'string' && item !== '') : []
      hintText = hints.length > 0 ? hints.join('；') : (typeof hint.gloss === 'string' ? hint.gloss : '')
    } catch { hintText = '' }
    /* 翻译 → 预检/判卷 → 被拒就带着诊断让翻译器自查重写（最多再修 MAX_REPAIRS 次）。
     * 用户 2026-12-15：「让快思考自己先检查一下报错信息，它的问题它自己修」。 */
    const MAX_REPAIRS = 2
    let translated = null
    let cleanedStep = ''
    let candidate = null
    let graded = null
    let repair = null
    let translateNote = ''
    for (let attempt = 0; attempt <= MAX_REPAIRS; attempt += 1) {
      const prompt = buildTranslatePrompt(exercise, body, goals, instruction, repair, hintText)
      const callTranslator = (system, user, timeoutMs) => translator({
        provider: fast.proofRoute?.provider,
        model: fast.proofRoute?.model,
        /* 会话默认 effort 可能是 max；翻译是机械活，降档 low（route 没有 effort 标记时不传）。 */
        reasoningEffort: fast.proofRoute?.reasoningEffort ? 'low' : undefined,
        sessionId: typeof fast.proofSessionId === 'string' ? fast.proofSessionId : undefined,
        purpose: 'proof-translate',
        timeoutMs,
        system,
        messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
      })
      let raw = ''
      let translateError = ''
      for (let transport = 0; transport < 2; transport += 1) {
        try {
          raw = await callTranslator(prompt.system, prompt.user, TRANSLATE_TIMEOUT_MS)
          translateError = ''
          break
        } catch (error) {
          translateError = String((error && error.message) || error)
          log(`proof-translate-error id=${exercise.id} attempt=${attempt + 1} try=${transport + 1} ${translateError}`)
        }
      }
      if (translateError !== '') {
        return reply('goal', goalCardPayload({
          proof: exercise.id, stage: stageNow, status: 'note', tactics: body, goals,
          diagnostics: [], draft: instruction,
          note: `翻译模型没返回（${translateError}；已重试一次）：没有判分、也没有改状态。再点一次【提交】或换个说法。`,
          exercise,
        }))
      }
      translated = parseTranslation(raw)
      if (translated === null) {
        if (attempt < MAX_REPAIRS) {
          repair = { previousStep: '', diagnostics: [{ code: 'translate-json', line: 0, message: '上一轮输出不是合法 JSON：必须只输出 {"step":"…","note":"…"}' }] }
          continue
        }
        return reply('goal', goalCardPayload({
          proof: exercise.id, stage: stageNow, status: 'note', tactics: body, goals,
          diagnostics: [], draft: instruction,
          note: '这一步没翻成合法 JSON 步骤：没有判分、也没有改状态。换个说法再提交。',
          exercise,
        }))
      }
      if (translated.step === '') {
        return reply('goal', goalCardPayload({
          proof: exercise.id, stage: stageNow, status: 'note', tactics: body, goals,
          diagnostics: [], draft: instruction,
          note: translated.note !== '' ? translated.note : '这一步没翻成可执行的 tactic：没有判分、也没有改状态。',
          exercise,
        }))
      }
      translateNote = translated.note
      cleanedStep = translated.step
      log(`proof-try id=${exercise.id} attempt=${attempt + 1} step=${JSON.stringify(cleanedStep.slice(0, 200))}`)
      candidate = [...body, cleanedStep]
      if (candidate.join('\n') === body.join('\n')) {
        return reply('goal', goalCardPayload({
          proof: exercise.id, stage: stageNow, status: 'note', tactics: body, goals,
          diagnostics: [], draft: instruction,
          note: '这一步和当前证明体一样：不落账、不涨阶段。',
          exercise,
        }))
      }
      const precheck = precheckStep(cleanedStep, instruction)
      if (precheck.length > 0) {
        repair = { previousStep: cleanedStep, diagnostics: precheck.slice(0, 3) }
        log(`proof-precheck id=${exercise.id} attempt=${attempt + 1} codes=${precheck.map((d) => d.code).join(',')}`)
        graded = { diagnostics: precheck, closed: false }
        continue
      }
      graded = await gradeBody(exercise, candidate)
      if (graded.diagnostics.length === 0) break
      log(`proof-try-rejected id=${exercise.id} attempt=${attempt + 1} diag=${graded.diagnostics.map((d) => d.code + ':' + String(d.message || '').slice(0, 60)).join(' | ')}`)
      repair = { previousStep: cleanedStep, diagnostics: graded.diagnostics.slice(0, 3) }
      log(`proof-repair id=${exercise.id} attempt=${attempt + 1} codes=${graded.diagnostics.map((d) => d.code).join(',')}`)
    }
    if (graded === null || graded.diagnostics.length > 0) {
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage: stageNow, status: 'rejected', tactics: body, goals,
        diagnostics: (graded?.diagnostics || []).slice(0, 3), draft: instruction,
        note: `内核仍不接受这一步（快思考已按诊断自动修 ${MAX_REPAIRS} 次）；证明体保持在上一步。可以换个说法或直接写一条 tactic。`,
        exercise,
      }))
    }
    await runEngine(['proof-save', '--state', stateFile, '--proof', exercise.id,
      '--body', JSON.stringify(candidate)])
    if (graded.closed) {
      await runEngine(['mark-proof', '--state', stateFile, '--proof', exercise.id,
        '--solved', '--stage', String(candidate.length)])
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage: candidate.length, status: 'closed', tactics: candidate,
        goals: [], diagnostics: [],
        note: '证明闭合！点【继续做题】回选择题，或【换题】再来一道证明题。',
        exercise,
      }))
    }
    return reply('goal', goalCardPayload({
      proof: exercise.id, stage: candidate.length, status: 'open', tactics: candidate,
      goals: await goalsOf(exercise, candidate), diagnostics: [],
      note: translateNote,
      exercise,
    }))
  }

  async function hintFlow(stateFile, fast) {
    const issued = await issue(stateFile, fast.proofId)
    if (issued === null) return { kind: 'proof', text: NO_PROOF_TEXT, toolCall: null }
    const hint = await runEngine(['proof-hint', '--state', stateFile, '--proof', issued.exercise.id])
    const hints = Array.isArray(hint.hints) ? hint.hints : []
    const note = hints.length === 0
      ? '这题没有课程提示。可以按「目标形态」从下面这句话想起：' + String(hint.gloss || '')
      : '课程提示（不含答案）：按「思路 → 目标形态 → 关键件」看。'
    return reply('goal', goalCardPayload({
      proof: issued.exercise.id,
      stage: issued.stage,
      status: 'note',
      tactics: issued.body,
      goals: await goalsOf(issued.exercise, issued.body),
      diagnostics: [],
      hints,
      note,
      exercise: issued.exercise,
    }))
  }

  async function skipFlow(stateFile, fast) {
    const state = typeof deps.readState === 'function' ? deps.readState(stateFile) : null
    const proofId = typeof fast.proofId === 'string' && fast.proofId !== ''
      ? fast.proofId
      : (state && typeof state.issued_proof === 'string' ? state.issued_proof : '')
    if (proofId === '') return { kind: 'proof', text: NO_PROOF_TEXT, toolCall: null }
    const exercise = await exerciseOf(stateFile, proofId)
    await runEngine(['mark-proof', '--state', stateFile, '--proof', proofId, '--skipped'])
    return reply('goal', goalCardPayload({
      proof: proofId, stage: 0, status: 'skipped', tactics: [], goals: [], diagnostics: [],
      note: '已跳过这道证明题。点【继续做题】回选择题，或说「证明题」再来一道。',
      exercise,
    }))
  }

  async function rewindFlow(stateFile, fast) {
    const issued = await issue(stateFile, fast.proofId)
    if (issued === null) return { kind: 'proof', text: NO_PROOF_TEXT, toolCall: null }
    const body = issued.body
    const target = Number.isInteger(fast.stage)
      ? Math.max(0, Math.min(fast.stage, body.length))
      : Math.max(0, body.length - 1)
    await runEngine(['proof-rewind', '--state', stateFile, '--proof', issued.exercise.id,
      '--stage', String(target)])
    const after = await issue(stateFile, issued.exercise.id)
    const steps = after !== null ? after.body : body.slice(0, target)
    if (steps.length === 0) {
      return reply('proof', proofCardPayload(issued.exercise, { goals: await goalsOf(issued.exercise, []), tactics: [], stage: 0 }))
    }
    return reply('goal', goalCardPayload({
      proof: issued.exercise.id, stage: steps.length, status: 'open', tactics: steps,
      goals: await goalsOf(issued.exercise, steps), diagnostics: [],
      note: '已回到第 ' + steps.length + ' 步（截断后重新判卷）。从这里接着写。',
      exercise: issued.exercise,
    }))
  }

  async function handle(stateFile, fast) {
    if (fast.type === 'proof-step') return stepFlow(stateFile, fast)
    if (fast.type === 'proof-hint') return hintFlow(stateFile, fast)
    if (fast.type === 'proof-skip') return skipFlow(stateFile, fast)
    if (fast.type === 'proof-rewind') return rewindFlow(stateFile, fast)
    if (fast.type === 'proof-switch') {
      return nextStep(stateFile, '', typeof fast.fromQid === 'string' ? fast.fromQid : '')
    }
    if (fast.type === 'proof-next') {
      if (fast.swap === true && typeof fast.proofId === 'string' && fast.proofId !== '') {
        try { await runEngine(['mark-proof', '--state', stateFile, '--proof', fast.proofId, '--skipped']) } catch (error) { /* best effort */ }
      }
      return nextStep(stateFile, fast.proofId)
    }
    return null
  }

  /** Card/short text for a `next`-issued proof (used by the generic next flows). */
  async function cardFromStep(stateFile, step) {
    const exercise = step.exercise || {}
    const body = Array.isArray(step.body) ? step.body.map((item) => String(item)) : []
    const stage = Number.isInteger(step.stage) ? step.stage : 0
    const goals = await goalsOf(exercise, body)
    if (stage > 0) {
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage, status: 'open', tactics: body, goals, diagnostics: [],
        note: '接着上次的进度继续；写下一步，点【提交】。',
        exercise: step.exercise,
      }))
    }
    return reply('proof', proofCardPayload(exercise, { goals, tactics: body, stage }))
  }

  /** Plain-text rendering for the legacy non-card mode. */
  function textOf(step) {
    const exercise = step.exercise || {}
    const lines = ['证明题 · ' + String(exercise.id || '')]
    if (typeof exercise.title === 'string' && exercise.title !== '') lines.push(exercise.title)
    const statement = statementOf(exercise.template)
    if (statement !== '') lines.push('', statement)
    const body = Array.isArray(step.body) ? step.body : []
    if (body.length > 0) lines.push('', '已落步骤：', ...body.map((item) => '  ' + item))
    lines.push('', '在输入框写：> ' + String(exercise.id || '') + ' · 提交这一步，然后换行写你的这一步。')
    return lines.join('\n')
  }

  return { handle, cardFromStep, textOf, parseProofAction, classifyProofFast }
}
