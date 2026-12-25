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
/* #353 P1-2：修复循环硬上限 —— 1 次初始翻译 + 最多再修 MAX_REPAIRS 次；
 * 总预算默认 90s（SOKO_PROOF_REPAIR_BUDGET_MS 可为测试覆写为任意正整数）。 */
const MAX_REPAIRS = 2
const DEFAULT_REPAIR_BUDGET_MS = 90_000

/** Repair-loop wall-clock budget in ms (env override for tests; 0/absent/invalid = default). */
function readRepairBudgetMs() {
  const raw = Number(process.env.SOKO_PROOF_REPAIR_BUDGET_MS)
  return Number.isInteger(raw) && raw > 0 ? raw : DEFAULT_REPAIR_BUDGET_MS
}

/** Short kernel reason for stale cards/notes (never paste the giant kernel hint). */
function shortReasonOf(message) {
  const clean = String(message ?? '').replace(/\s+/g, ' ').replace(/[`*]/g, '').trim()
  if (clean === '') return '内核诊断指向旧步骤'
  return clean.length > 56 ? clean.slice(0, 56) + '…' : clean
}

/** Compact `code:message` list for proof-try-rejected logs. */
function diagLogOf(diagnostics) {
  return (Array.isArray(diagnostics) ? diagnostics : [])
    .map((item) => String(item?.code ?? '') + ':' + String(item?.message ?? '').slice(0, 60))
    .join(' | ')
}

/** Literal-tactic diagnostics that mean "not even a tactic block" → NL translator fallback. */
function isLiteralSyntaxFailure(diagnostics) {
  if (!Array.isArray(diagnostics) || diagnostics.length === 0) return false
  return diagnostics.every((item) => LITERAL_SYNTAX_FALLTHROUGH_RE.test(String(item?.code ?? '')))
}

/* ------------------------------------------------------- input normalize */

const CURLY_QUOTE_MAP = Object.freeze({
  '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"',
})
const CURLY_QUOTE_RE = /[\u2018\u2019\u201c\u201d]/g

/**
 * Normalize typographic quotes from iOS smart punctuation in proof input (#355 P1-B).
 *
 * Maps only `‘’` → `'` and `“”` → `"`; every other character is left untouched.
 * The tactic subset has no string literals, so curly quotes can never be valid
 * Lean here (the kernel only reports them as `unknown identifier hwc’`).
 * @param text - raw learner instruction, translator step, or any proof text.
 * @returns the text with the four curly quote characters replaced by ASCII.
 */
export function normalizeProofInput(text) {
  return String(text ?? '').replace(CURLY_QUOTE_RE, (ch) => CURLY_QUOTE_MAP[ch] || ch)
}

/** Number of curly quote characters `normalizeProofInput` maps (for logs). */
function countCurlyQuotes(text) {
  const matches = String(text ?? '').match(/[\u2018\u2019\u201c\u201d]/g)
  return matches === null ? 0 : matches.length
}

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

/** Goal/status card payload (`#353` adds `stale` + `rewind` for stale-body cards). */
export function goalCardPayload({
  proof, stage, status, tactics, goals, diagnostics, note, hints, draft, lastInput, stale, rewind, available, exercise,
}) {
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
  /* #355 P1-C：学习者最近一次输入（反馈按钮现场摘要读 payload.lastInput || payload.draft）。 */
  if (typeof lastInput === 'string' && lastInput !== '') payload.lastInput = lastInput
  /* #353：stale-body 短路卡 —— 哪一旧步失效（1-based step/line/code/message）+
   * 建议回退到的 stage（`rewind = stale.step - 1`）；不带 draft（避免诱导重发同一步）。 */
  if (stale !== null && typeof stale === 'object') payload.stale = stale
  if (Number.isInteger(rewind) && rewind >= 0) payload.rewind = rewind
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

/* ------------------------------------------------ line → step mapping (#353) */

/**
 * 1-based line ranges of a composed proof file: header lines, each accepted
 * step's body range, `bodyEndLine` (the line before the trailing `sorry`) and
 * `sorryLine`. Mirrors `composeProofFile` exactly (each step is flattened and
 * its lines appended after the header).
 * @param template - exercise template containing `:= by`.
 * @param steps - accepted body steps (same order as `composeProofFile`).
 * @param sorryIndent - kept for symmetry with `composeProofFile` (no effect on line counts).
 * @returns `{headerLines, bodyEndLine, sorryLine, steps: [{step, startLine, endLine}]}` or null.
 */
export function proofLineMap(template, steps, sorryIndent = 2) {
  const lines = String(template ?? '').split('\n')
  const byIndex = lines.findIndex((line) => line.includes(':= by'))
  if (byIndex < 0) return null
  const headerLines = byIndex + 1
  const ranges = []
  let cursor = headerLines
  for (const [index, step] of (Array.isArray(steps) ? steps : []).entries()) {
    const count = flattenProofStep(String(step ?? '')).split('\n').length
    ranges.push({ step: index + 1, startLine: cursor + 1, endLine: cursor + count })
    cursor += count
  }
  return { headerLines, bodyEndLine: cursor, sorryLine: cursor + 1, steps: ranges }
}

/**
 * 1-based accepted-step index containing a 1-based kernel diagnostic line.
 * Header / trailing-sorry / line-0 diagnostics return 0 (not attributable).
 */
export function stepOfLine(lineMap, line) {
  if (lineMap === null || !Number.isInteger(line) || line <= 0) return 0
  for (const range of lineMap.steps) {
    if (line >= range.startLine && line <= range.endLine) return range.step
  }
  return 0
}

/**
 * Add a 1-based `step` to every kernel diagnostic whose `line` falls in a body
 * step (`line` 0 / header lines get no `step`). Keeps `code`/`line`/`message`
 * and the kernel `hint` when present.
 */
export function mapDiagnosticsToSteps(diagnostics, lineMap) {
  return (Array.isArray(diagnostics) ? diagnostics : []).map((item) => {
    const mapped = {
      code: String(item?.code ?? ''),
      line: Number.isInteger(item?.line) ? item.line : 0,
      message: String(item?.message ?? ''),
    }
    if (typeof item?.hint === 'string' && item.hint !== '') mapped.hint = item.hint
    const step = stepOfLine(lineMap, mapped.line)
    if (step > 0) mapped.step = step
    return mapped
  })
}

/**
 * Stale-body classification (#353 P0-2): every kernel diagnostic is
 * attributable (`line > 0`) to an OLD accepted body step (`line <=
 * oldLineMap.bodyEndLine`), with at least one such diagnostic. A diagnostic in
 * the newly appended step, or at line 0 (not attributable to any step), means
 * the new step itself is at fault → null (normal rejection/repair path).
 * @param diagnostics - raw kernel diagnostics for the candidate body.
 * @param oldLineMap - `proofLineMap(template, body)` of the OLD accepted body.
 * @returns `{primary: {step, line, code, message}, diagnostics}` or null.
 */
export function staleBodyOfDiagnostics(diagnostics, oldLineMap) {
  if (oldLineMap === null || !Array.isArray(diagnostics) || diagnostics.length === 0) return null
  const mapped = mapDiagnosticsToSteps(diagnostics, oldLineMap)
  for (const item of mapped) {
    if (item.line <= 0 || item.line > oldLineMap.bodyEndLine) return null
    if (!Number.isInteger(item.step) || item.step <= 0) return null
  }
  const first = mapped[0]
  return {
    primary: { step: first.step, line: first.line, code: first.code, message: first.message },
    diagnostics: mapped,
  }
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
      const item = {
        code: String(event.code ?? ''),
        line: Number.isInteger(start.line) ? start.line : 0,
        message: String(event.message ?? ''),
      }
      /* #353：内核事件带的 hint 原样保留给卡片（长提示由前端折叠）。 */
      if (typeof event.hint === 'string' && event.hint !== '') item.hint = event.hint
      diagnostics.push(item)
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

/** Tactic keywords of the teaching subset (order irrelevant). */
const TACTIC_KEYWORDS = Object.freeze([
  'intro', 'exact', 'apply', 'assumption', 'rfl', 'unfold', 'match', 'constructor',
  'left', 'right', 'use', 'exfalso', 'cases', 'have', 'sorry',
])
const TACTIC_KEYWORD_SET = new Set(TACTIC_KEYWORDS)
const TACTIC_LINE_RE = new RegExp('^\\s*(?:·\\s*)?(' + TACTIC_KEYWORDS.join('|') + ')\\b')
const STMT_KEYWORD_RE = new RegExp('^(?:' + TACTIC_KEYWORDS.join('|') + ')\\b')
const HAN_RE = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u
/** 学习者明说「整段收尾」才算允许整段证明（#353）。 */
const COMPLETION_RE = /证完|收尾|做完|完成|补全|整段|全部|完整|都证|整个证明|证出来/
/** 已说明还有剩余/只做了一部分（partial note 不再重复追加）。 */
const PARTIAL_NOTE_RE = /剩|其余|后半|下一步|只做|只翻|未做|另一步/
/** 多子句指令：并列连接词、分号，或逗号后另起一个动作。 */
const MULTI_CLAUSE_JOIN_RE = /然后|接着|并且|同时|再(?!见|次)|；|;/
const ACTION_CUE_RE = /用|把|给|将|证明|展开|引入|应用|构造|填|写|取|做|加|改|试|继续|带入|替换|消去|析取|拆|收尾|完成|再|并/
/** 显式 tactic 判卷：只有语法/词法/解析失败才退回翻译器；`elab-unknown-identifier` 视为真实失败（保原意）。 */
const LITERAL_SYNTAX_FALLTHROUGH_RE = /^(?:unexpected-token|unexpected-eof|entry-parse-failed|parse-|token-|lex-|entry-parse-)/

/** First ASCII identifier of one tactic line (after an optional `·`). */
function firstTacticToken(line) {
  const match = /^·?\s*([A-Za-z_][A-Za-z0-9_']*)/.exec(String(line ?? '').trim())
  return match === null ? '' : match[1]
}

/**
 * Explicit-tactic literal detection (#353 P1-2): the trimmed instruction has
 * no CJK characters and starts with a subset tactic keyword (or `·`); a
 * multi-line block must be made only of tactic/arm/indented continuation lines.
 */
export function looksLikeExplicitTactic(instruction) {
  const raw = String(instruction ?? '').trim()
  if (raw === '') return false
  if (HAN_RE.test(raw)) return false
  const lines = raw.split('\n')
  const nonEmpty = []
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].trim() !== '') nonEmpty.push({ line: lines[index], index })
  }
  if (nonEmpty.length === 0) return false
  const first = nonEmpty[0].line.trim()
  if (!/^·/.test(first) && !TACTIC_KEYWORD_SET.has(firstTacticToken(first))) return false
  for (const item of nonEmpty.slice(1)) {
    const line = item.line.trim()
    if (TACTIC_KEYWORD_SET.has(firstTacticToken(line)) || /^[·|]/.test(line)) continue
    if (/^[ \t]/.test(lines[item.index])) continue
    if (/^[()\]]/.test(line)) continue
    return false
  }
  return true
}

/** Instruction explicitly asks to finish / complete the whole proof. */
export function asksToComplete(instruction) {
  return COMPLETION_RE.test(String(instruction ?? ''))
}

/**
 * Number of top-level tactic statements in one step (over-answer guard, #353).
 * Statements are lines at the minimal non-zero/zero base indent that start a
 * subset tactic keyword; `cases/with` arms (`|`), bullets (`·`), indented
 * continuation lines and `by` blocks count as part of their parent statement.
 * A bullet-only step counts its bullets.
 */
export function countTopLevelStatements(step) {
  const lines = String(step ?? '').split('\n')
  const nonEmpty = []
  for (const raw of lines) {
    const withoutComment = raw.replace(/--.*$/, '')
    if (withoutComment.trim() === '') continue
    const indent = (/^[ \t]*/.exec(withoutComment)[0]).replace(/\t/g, '  ').length
    nonEmpty.push({ trim: withoutComment.trim(), indent })
  }
  if (nonEmpty.length === 0) return 0
  const base = Math.min(...nonEmpty.map((item) => item.indent))
  let count = 0
  let hasBaseStatement = false
  for (const item of nonEmpty) {
    if (item.indent !== base) continue
    if (item.trim.startsWith('·')) {
      if (!hasBaseStatement) count += 1
      continue
    }
    if (item.trim.startsWith('|')) continue
    if (STMT_KEYWORD_RE.test(item.trim)) {
      count += 1
      hasBaseStatement = true
    }
  }
  return count
}

/** Does the instruction carry multiple clauses / actions? (#353 partial note) */
export function hasMultipleClauses(instruction) {
  const text = String(instruction ?? '').trim()
  if (text === '') return false
  if (MULTI_CLAUSE_JOIN_RE.test(text)) return true
  const clauses = text.split(/[，,]/).slice(1)
  for (const clause of clauses) {
    const rest = clause.trim()
    if (rest !== '' && ACTION_CUE_RE.test(rest)) return true
  }
  return false
}

/**
 * Append the "only one of several actions was done" note suffix when the
 * learner's sentence has multiple clauses and the accepted step only advances
 * one tactic statement (#353 P1-1). Skipped for explicit tactics, completion
 * requests, and notes that already mention what remains.
 */
export function withPartialNote(instruction, step, note) {
  const base = String(note ?? '')
  if (looksLikeExplicitTactic(instruction)) return base
  if (asksToComplete(instruction)) return base
  if (!hasMultipleClauses(instruction)) return base
  if (countTopLevelStatements(step) > 1) return base
  if (PARTIAL_NOTE_RE.test(base)) return base
  const suffix = '（本步只做了其中的一步；其余请下一步继续）'
  return base === '' ? suffix : base + ' ' + suffix
}

/** Flatten newlines and cap one note fragment so long inputs never blow up the closed card (#355 P1-C). */
function boundedNoteText(value, max) {
  const flat = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  return flat.slice(0, Math.max(0, max - 1)).trimEnd() + '…'
}

/**
 * Closed-card note for a step translated from the learner's words (#355 P1-C).
 *
 * The closed card must say what was appended, that it was translated from the
 * learner's words, and keep the translator's own note (when non-empty); the
 * literal-tactic closed note stays the existing fixed sentence.
 * @param instruction - the learner's words for this turn.
 * @param lastStep - the last appended tactic (candidate[candidate.length - 1]).
 * @param translatorNote - the translator's `note` field (may be empty).
 */
export function closedTranslatedNote(instruction, lastStep, translatorNote) {
  const words = boundedNoteText(instruction, 60)
  const step = boundedNoteText(lastStep, 160)
  const extra = boundedNoteText(translatorNote, 120)
  const head = `证明闭合！已按你的话「${words}」追加：${step}（由你的话翻译而来）。`
  const tail = '点【继续做题】回选择题，或【换题】再来一道证明题。'
  if (extra === '') return head + tail
  /* 翻译器 note 常是不带句号的短句；补一个句末标点，避免和后面的「点【继续做题】…」粘成一句。 */
  const extraSentence = /[。！？.!?…]$/.test(extra) ? extra : extra + '。'
  return head + ' ' + extraSentence + ' ' + tail
}

/**
 * Top-level head kind of a binder type: `'eq'`, `'iff'` or `''`.
 * Only the head matters (e.g. `(a = b) ∧ P` has head `∧`, so `cases h` is
 * legal); outer parens are unwrapped and `=`/`↔` at depth 0 are inspected.
 */
function headKindOfType(ty) {
  let inner = String(ty ?? '').trim()
  if (inner === '') return ''
  for (;;) {
    if (!inner.startsWith('(')) break
    let depth = 0
    let closesAt = -1
    for (let index = 0; index < inner.length; index += 1) {
      const ch = inner[index]
      if (ch === '(') depth += 1
      else if (ch === ')') {
        depth -= 1
        if (depth === 0) { closesAt = index; break }
      }
    }
    if (closesAt === inner.length - 1) inner = inner.slice(1, -1).trim()
    else break
  }
  let depth = 0
  for (let index = 0; index < inner.length; index += 1) {
    const ch = inner[index]
    if (ch === '(' || ch === '[' || ch === '{') depth += 1
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1
    else if (depth === 0) {
      if (ch === '↔') return 'iff'
      if (ch === '=') {
        const prev = inner[index - 1] ?? ''
        const next = inner[index + 1] ?? ''
        if (next === '>' || next === '=' || prev === '!' || prev === '<' || prev === '>' || prev === ':' || prev === '=') continue
        return 'eq'
      }
    }
  }
  if (/^@?Eq(?:\.|\b)/.test(inner)) return 'eq'
  if (/^@?Iff(?:\.|\b)/.test(inner)) return 'iff'
  return ''
}

/* #355 P1-B：tactic 行只有关键字、没有实参（可带 `·` bullet）时给可读预检诊断，
 * 而不是把裸 `exact` 丢给内核得到「洞不在可填写的位置」。 */
const MISSING_ARG_MESSAGES = Object.freeze({
  exact: '`exact` 后面需要一个项；例如 `exact hwc\' a`（结论已经由假设给出时可写 `exact <假设名>`）。',
  apply: '`apply` 后面需要一条引理或假设；例如 `apply Set.ext`。',
  cases: '`cases` 后面需要一个局部假设名；例如 `cases h`。',
})
const BARE_ARG_TACTIC_RE = /^\s*(?:·\s*)?(exact|apply|cases)\s*$/

/** Scrutinees of `cases`/`match` in a step: `[{kind:'cases'|'match', text, identifier}]`. */
function scrutineesOf(step) {
  const found = []
  for (const raw of String(step ?? '').split('\n')) {
    const line = raw.replace(/--.*$/, '')
    const casesMatch = /\bcases\b(.*)$/.exec(line)
    if (casesMatch !== null) {
      let rest = casesMatch[1]
      const withIndex = rest.search(/\bwith\b/)
      if (withIndex >= 0) rest = rest.slice(0, withIndex)
      const text = rest.trim().replace(/[,;]+$/, '').trim()
      /* #355 P1-B：裸 `cases` 由缺实参规则报可读错，不再叠一条 cases-non-hyp。 */
      if (!(text === '' && BARE_ARG_TACTIC_RE.test(line))) {
        found.push({ kind: 'cases', text, identifier: /^[A-Za-z_][A-Za-z0-9_']*$/.test(text) })
      }
    }
    const matchRe = /\bmatch\b(.*)$/g
    let matchHit = matchRe.exec(line)
    while (matchHit !== null) {
      let rest = matchHit[1]
      const withIndex = rest.search(/\bwith\b/)
      if (withIndex >= 0) rest = rest.slice(0, withIndex)
      const text = rest.trim().replace(/[,;]+$/, '').trim()
      if (text !== '') found.push({ kind: 'match', text, identifier: /^[A-Za-z_][A-Za-z0-9_']*$/.test(text) })
      matchHit = matchRe.exec(line)
    }
  }
  return found
}

/** Local hypotheses visible to `@`: goal binders + names introduced by intro/have/arms in the step. */
function localBinderNames(step, goals) {
  const names = new Set()
  for (const goal of Array.isArray(goals) ? goals : []) {
    for (const binder of Array.isArray(goal?.binders) ? goal.binders : []) {
      if (typeof binder?.name === 'string' && binder.name !== '') names.add(binder.name)
    }
  }
  for (const raw of String(step ?? '').split('\n')) {
    const line = raw.replace(/--.*$/, '')
    const have = /^\s*(?:·\s*)?have\s+([A-Za-z_][A-Za-z0-9_']*)/.exec(line)
    if (have !== null) names.add(have[1])
    const intro = /^\s*(?:·\s*)?intro\s+(.+)$/.exec(line)
    if (intro !== null) {
      for (const token of intro[1].trim().split(/\s+/)) {
        if (/^[A-Za-z_][A-Za-z0-9_']*$/.test(token)) names.add(token)
      }
    }
    const arm = /^\s*\|\s*(?:intro\s+)?(.+?)\s*=>/.exec(line)
    if (arm !== null) {
      for (const token of arm[1].trim().split(/\s+/)) {
        if (/^[A-Za-z_][A-Za-z0-9_']*$/.test(token)) names.add(token)
      }
    }
  }
  return names
}

/** `rfl` used anywhere except as a standalone tactic line. */
function hasRflTermUse(step) {
  for (const raw of String(step ?? '').split('\n')) {
    const line = raw.replace(/--.*$/, '')
    if (/^\s*(?:·\s*)?rfl\s*$/.test(line)) continue
    if (/\brfl\b/.test(line)) return true
  }
  return false
}

/** `@<name>` where `<name>` is a local hypothesis (rejected: `@` is for constants). */
function atAppliedToLocal(step, goals) {
  const locals = localBinderNames(step, goals)
  if (locals.size === 0) return ''
  const atRe = /(?:^|[^A-Za-z0-9_'])@([A-Za-z_][A-Za-z0-9_']*)/g
  for (const raw of String(step ?? '').split('\n')) {
    const line = raw.replace(/--.*$/, '')
    let hit = atRe.exec(line)
    while (hit !== null) {
      if (locals.has(hit[1])) return hit[1]
      hit = atRe.exec(line)
    }
  }
  return ''
}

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
 *
 * Catches Lean-4-only forms the teaching subset does not implement, `sorry`
 * placeholders, equation/equivalence `cases`/`match`, `rfl` in term position,
 * `@` on local hypotheses, and multi-statement over-answers (#353).
 *
 * Backward compatible: `precheckStep(step)` and `precheckStep(step, instruction)`
 * work as before; `goals` (the kernel's `{goal, binders:[{name, ty}]}` list)
 * enables the binder-type rules.
 * @param step - translated (or literal) tactic block.
 * @param instruction - the learner's own words.
 * @param goals - current goals with binder names/types.
 * @returns kernel-shaped diagnostics (`{code, line, message}`); empty when legal.
 */
export function precheckStep(step, instruction = '', goals = []) {
  const diagnostics = []
  const text = String(step ?? '')
  const words = String(instruction ?? '')
  for (const rule of UNSUPPORTED) {
    if (rule.re.test(text)) diagnostics.push({ code: rule.code, line: 0, message: rule.message })
  }
  /* 用户 2026-12-15：翻译器拿 `cases … sorry` 占位冒充「分情况讨论」，append-only 的
   * 证明体之后补不回来。除非学习者明说要占位，否则 step 里不许出现 sorry。 */
  if (/\bsorry\b/.test(text) && !/(sorry|占位|跳过|不会|放弃|先不|暂不)/i.test(words)) {
    diagnostics.push({
      code: 'subset-sorry',
      line: 0,
      message: '不要在 step 里用 sorry 占位（除非学习者明确要求）；每支都要给出收尾，或把能写完的整块写出来。',
    })
  }
  /* #355 P1-B：裸 `exact` / `apply` / `cases` 缺实参——直接给示例，别让内核报
   * 「洞不在可填写的位置」这类对学习者不可读的诊断。`line` 为 step 内的 1-based 行号。 */
  const stepLines = text.split('\n')
  for (let index = 0; index < stepLines.length; index += 1) {
    const bare = BARE_ARG_TACTIC_RE.exec(stepLines[index].replace(/--.*$/, ''))
    if (bare === null) continue
    diagnostics.push({
      code: 'tactic-missing-arg',
      line: index + 1,
      message: MISSING_ARG_MESSAGES[bare[1]],
    })
  }
  /* #353 P1-1：等式/等价不是归纳类型。`cases` 对 Eq 报「不在归纳表里」、`match`
   * 对 Eq/Iff 报 elab-match-not-inductive（`cases` 对 ↔ 会化成 And，合法，不拦）。
   * 指令提到等式/Eq/替换/重写时，任何 cases/match 都判为走错工具。
   * 被消去项必须是局部假设名（`cases And.right h` 不是）。 */
  const eqInstruction = /等式|\bEq\b|替换|重写/.test(words)
  const eqMessage = '等式/等价关系不是归纳类型，不能用 cases/match 消去；重写等式只用 `@Eq.subst`（或 `rel_subst_right`）。'
  const iffMessage = '`match` 只能匹配归纳类型；↔/Iff 不是归纳类型，请用 `cases h`（会化成 And 的两个分支）或 `Iff.mp`/`Iff.mpr`。'
  const binderTypes = new Map()
  for (const goal of Array.isArray(goals) ? goals : []) {
    for (const binder of Array.isArray(goal?.binders) ? goal.binders : []) {
      if (typeof binder?.name === 'string' && binder.name !== '' && !binderTypes.has(binder.name)) {
        binderTypes.set(binder.name, String(binder?.ty ?? ''))
      }
    }
  }
  const scrutinees = scrutineesOf(text)
  let flaggedEq = false
  let flaggedNonHyp = false
  for (const item of scrutinees) {
    if (!item.identifier) {
      if (!flaggedNonHyp) {
        diagnostics.push({
          code: 'cases-non-hyp',
          line: 0,
          message: '`cases`/`match` 的被消去项必须是一个局部假设名（例如 `cases h` / `match h with`）；不能直接消去 `And.right h` 这样的表达式——先用 `have h : … := And.right h` 起个名字。',
        })
        flaggedNonHyp = true
      }
      /* 指令本身在讲等式/重写：直接点破该用 @Eq.subst，别让 repair 先绕道起名字。 */
      if (eqInstruction && !flaggedEq) {
        diagnostics.push({ code: 'eq-cases', line: 0, message: eqMessage })
        flaggedEq = true
      }
      continue
    }
    const head = headKindOfType(binderTypes.get(item.text) ?? '')
    if (item.kind === 'cases' && head === 'eq') {
      if (!flaggedEq) { diagnostics.push({ code: 'eq-cases', line: 0, message: eqMessage }); flaggedEq = true }
    } else if (item.kind === 'cases' && eqInstruction) {
      if (!flaggedEq) { diagnostics.push({ code: 'eq-cases', line: 0, message: eqMessage }); flaggedEq = true }
    } else if (item.kind === 'match' && head === 'eq') {
      if (!flaggedEq) { diagnostics.push({ code: 'eq-cases', line: 0, message: eqMessage }); flaggedEq = true }
    } else if (item.kind === 'match' && head === 'iff') {
      if (!flaggedEq) { diagnostics.push({ code: 'eq-cases', line: 0, message: iffMessage }); flaggedEq = true }
    } else if (item.kind === 'match' && eqInstruction) {
      if (!flaggedEq) { diagnostics.push({ code: 'eq-cases', line: 0, message: eqMessage }); flaggedEq = true }
    }
  }
  /* #353 P1-1：`rfl` 只能单独作一条 tactic 行；项里写 `Eq.refl`。 */
  if (hasRflTermUse(text)) {
    diagnostics.push({
      code: 'rfl-term',
      line: 0,
      message: '`rfl` 只能作一条 tactic 行；项里请写 `Eq.refl`。',
    })
  }
  /* #353 P1-1：`@` 只用于带隐式 binder 的常量，不能写 `@hc` 这类局部假设。 */
  const atLocal = atAppliedToLocal(text, goals)
  if (atLocal !== '') {
    diagnostics.push({
      code: 'at-local',
      line: 0,
      message: '`@` 只用于带隐式 binder 的常量；局部假设（如 hc）直接写名字，不要写 `@hc`。',
    })
  }
  /* #353 P0-2 / P1-1 抢答守卫：单步指令不许替学习者补全后续多步/整段证明。 */
  if (countTopLevelStatements(text) >= 5 && !asksToComplete(words) && !looksLikeExplicitTactic(words)) {
    diagnostics.push({
      code: 'over-answer',
      line: 0,
      message: '只做学习者指定的这一步，不要替学习者补全后续多步/整段证明（只有学习者明确说「证完/收尾/做完」才可整段收尾）。',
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
 *   object (truthy ⇒ `/engine` ignores `--state`). Optional test seams (#353):
 *   `gradeBody(exercise, steps)` overrides the real kernel grading and
 *   `goalsOf(exercise, steps)` overrides the `query state` goal read.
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
  /* #353 test seams: production passes neither (real kernel + real query state). */
  const gradeBodyImpl = typeof deps.gradeBody === 'function' ? deps.gradeBody : gradeBody
  const goalsOfImpl = typeof deps.goalsOf === 'function' ? deps.goalsOf : goalsOf
  /* Per-flow turn counter for `requestId` in proof logs (#353 P2). */
  let requestSeq = 0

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

  const reply = (kind, payload, text = '', meta = null) => {
    const toolCall = cardMode && cardToolCall !== null ? cardToolCall(kind, payload) : null
    const out = {
      kind,
      text: cardMode ? text : (text !== '' ? text : payloadText(kind, payload)),
      toolCall,
      payload,
    }
    /* #353：结构化回复元数据（render 不需要；quiz-proxy 透传成顶层 `quiz_meta` 供 Host 记日志）。 */
    if (meta !== null && typeof meta === 'object') out.meta = meta
    return out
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
    const goals = await goalsOfImpl(issued.exercise, issued.body)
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
      '3b) 等式/等价假设不是归纳类型：**绝不要**对等式（`=`/`Eq`）或 `↔`/`Iff` 假设写 `cases` 或 `match`（内核会报「不在归纳表里 / 不是已知的归纳类型」）；重写等式只用 `@Eq.subst`（模板 import 了 lib.Rel 时也可用 `rel_subst_right`），例如：`apply @Eq.subst β (fun (x : β) => r x (c a)) (w a) a\' (And.right h)`。',
      '3c) `rfl` 只能单独作一条 tactic 行；项里写 `Eq.refl`（不要写 `exact … rfl`、`And.intro hf rfl` 这类项）。',
      '3d) `@` 只用于带隐式 binder 的常量（如 `@Eq.subst`、`@And.right`、`@Or.elim`、`@Exists.intro`、`@Eq.refl`）；局部假设（如 `hc`、`h`）直接写名字，**绝不写** `@hc`。',
      '3e) `unfold … at h` 对 `intro` 假设和已在上下文里的 `have` 假设都可用，不要声称本子集不支持；若同一 step 里刚 `have h` 紧接着 `unfold … at h` 仍报「没有假设 `h`」，把 `unfold … at h` 放到下一步。',
      '4) **只做学习者指定的这一步，绝不抢答**：说「用 have 记 h」就只写那一行；说「用 Or.elim 分类讨论 h / 分情况讨论 / 拆目标」时**只输出分解目标的那一步** `apply Or.elim h`（见 4b），**不写分支内容**，也不要包 `have hgoal …`；分支目标由内核留下、学习者下一步自己写。**不要顺手把后续目标证完**——即使剩余目标一步可证，也不要替学习者做。只有学习者明确说「把两支都证完 / 帮我做完 / 收尾」时，才写完整块。',
      '4b) 本子集 `Or.elim` 是 Lean 4 参数序：`Or.elim (h : a ∨ b) (f : a → c) (g : b → c) : c`——**主前提 h 在最前**。`apply Or.elim h` 正好留下 **2 个目标**：`a → c`、`b → c`（每支先 `intro` 再 `exact`）；h 必须是 `have h : a ∨ b := …` 这种析取假设，不是 `hx : x ∈ A ∪ B`。不要写 `h.elim`，也不要用旧的 `@Or.elim (a) (b) (c)` 三实参写法（#309 后那会留下 3 个目标、`a ∨ b` 在前）。',
      '   完整收尾时用：`apply Or.elim h` / `· intro hA` / `  <收尾第一支>` / `· intro hB` / `  <收尾第二支>`；例：`apply Or.elim h` / `· intro hA` / `  intro hab` / `  exact hA (And.left hab)` / `· intro hB` / `  intro hab` / `  exact hB (And.right hab)`。',
      '4c) **明确 tactic 保原意**：学习者直接写的 tactic（如独占一行的 `apply And.left hc`、`exact hwc\' a`、`cases h`）只修语法/实参，**绝不**换成另一条 tactic 或另一种策略（例：他写 `apply And.left hc`，不要改成 `apply And.right …`）。',
      '4d) **单步规则（加强）**：除非学习者明确说「证完 / 收尾 / 做完 / 补全」，**绝不**自动补全剩余多步或整段证明——即使剩余目标一步可证；分情况讨论只输出分解那一步（`apply Or.elim h` 或 `cases … with`）就停。`cases h with | …` 的分支体、`have … := by` 的 by 块都算那一步的一部分。',
      '4e) 若学习者一句话有多个动作、而这一步只翻出其中一部分，note 必须明说「本步只做了…；其余（…）请下一步继续」，不要默默丢掉后半句。',
      '5) 反证用 `apply Classical.byContradiction`（`p` 由目标反解；写全实参 `apply Classical.byContradiction (<当前目标>)` 也可），新的目标是 `¬ 目标 → False`，通常下一步 `intro hne`。',
      '6) 不要在 step 里用 sorry 占位（除非学习者明确说「占位/先跳过/不会」）；只有学习者要求证完时，一个动作才写完整块（每支收尾），但不要多做学习者没要求的事。',
      '7) 若给了「上一轮被拒 + 内核诊断」，逐条针对诊断修正后重写，不要原样重试（同一 step 不要重复提交）。',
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
    const rawInstruction = typeof fast.body === 'string' ? fast.body.trim() : ''
    /* #355 P1-B：iPhone 智能标点会把 `'` 变成 `’`；进入字面/预检/翻译前先归一化弯引号。 */
    const instruction = normalizeProofInput(rawInstruction)
    const curlyQuotes = countCurlyQuotes(rawInstruction)
    const issued = await issue(stateFile, fast.proofId)
    if (issued === null) return { kind: 'proof', text: NO_PROOF_TEXT, toolCall: null }
    const exercise = issued.exercise
    const body = issued.body
    const stageNow = body.length
    if (instruction === '') {
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage: stageNow, status: 'note', tactics: body,
        goals: await goalsOfImpl(exercise, body), diagnostics: [],
        note: '先在卡片的输入框写下这一步，再点【提交】。',
        exercise,
      }), '', { outcome: 'note', stage: stageNow, attempts: 0 })
    }
    const goals = await goalsOfImpl(exercise, body)
    const template = exercise.template
    /* 旧 body 的行→步映射：新步从 oldMap.bodyEndLine + 1 开始（#353 P0-2）。 */
    const oldMap = proofLineMap(template, body)
    const explicit = looksLikeExplicitTactic(instruction)
    requestSeq += 1
    const requestId = `${exercise.id}#${stageNow}#${requestSeq}`
    if (instruction !== rawInstruction) {
      log(`proof-normalize id=${exercise.id} curly=${curlyQuotes} requestId=${requestId}`)
    }
    let translatorCalls = 0

    const metaOf = (outcome, stage, extra = {}) => {
      const meta = { outcome, stage, attempts: translatorCalls }
      if (explicit) meta.literal = true
      return Object.assign(meta, extra)
    }
    /* 预检诊断（由本模块合成）明确属于“要追加的新步” ⇒ 带 step = candidate.length；
     * precheckStep 的 `line` 是 step 内的 1-based 行号，这里映射成合成证明的文件行号
     * （与内核诊断同口径：`第 20 步 · 第 33 行`，不是 `第 20 步 · 第 1 行`）。 */
    const withPrecheckStep = (diagnostics, stepIndex, candidateMap = null) => diagnostics.map((item) => {
      const mapped = item.step === undefined ? { ...item, step: stepIndex } : item
      if (candidateMap !== null && Number.isInteger(item.line) && item.line > 0) {
        const range = Array.isArray(candidateMap.steps) ? candidateMap.steps[stepIndex - 1] : null
        if (range !== null && range !== undefined) mapped.line = range.startLine + item.line - 1
      }
      return mapped
    })

    /* P0-2 stale-body 短路：所有可归属诊断都落在旧 body 步骤 ⇒ 直接返回 stale 卡，
     * 不重试、不再调用翻译器；不改状态、不带 draft。 */
    const staleReply = (rawDiagnostics, candidateMap) => {
      const stale = staleBodyOfDiagnostics(rawDiagnostics, oldMap)
      if (stale === null) return null
      const rewind = Math.max(0, stale.primary.step - 1)
      log(`proof-stale id=${exercise.id} requestId=${requestId} fromStep=${stale.primary.step} line=${stale.primary.line} code=${stale.primary.code}`)
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage: stageNow, status: 'stale', tactics: body, goals,
        diagnostics: mapDiagnosticsToSteps(rawDiagnostics, candidateMap),
        stale: stale.primary,
        rewind,
        note: `当前证明体的第 ${stale.primary.step} 步（第 ${stale.primary.line} 行）在当前内核下已失效：${shortReasonOf(stale.primary.message)}；建议先回到第 ${rewind} 步再继续。`,
        lastInput: instruction,
        exercise,
      }), '', metaOf('stale', stageNow, { staleStep: stale.primary.step }))
    }

    const rejectedCard = (diagnostics, note) => reply('goal', goalCardPayload({
      proof: exercise.id, stage: stageNow, status: 'rejected', tactics: body, goals,
      diagnostics: (Array.isArray(diagnostics) ? diagnostics : []).slice(0, 3),
      draft: instruction,
      lastInput: instruction,
      note,
      exercise,
    }), '', metaOf('rejected', stageNow))

    const noteCard = (note) => reply('goal', goalCardPayload({
      proof: exercise.id, stage: stageNow, status: 'note', tactics: body, goals,
      diagnostics: [], draft: instruction,
      lastInput: instruction,
      note,
      exercise,
    }), '', metaOf('note', stageNow))

    /* 接受：保存 body → 闭合则 mark-proof，否则返回后续目标。仅此路径改状态。 */
    const acceptedReply = async (candidate, graded, { literal, note }) => {
      await runEngine(['proof-save', '--state', stateFile, '--proof', exercise.id,
        '--body', JSON.stringify(candidate)])
      const stageAfter = candidate.length
      if (graded.closed) {
        await runEngine(['mark-proof', '--state', stateFile, '--proof', exercise.id,
          '--solved', '--stage', String(stageAfter)])
        /* #355 P1-C：自然语言翻出的收尾步必须在闭合卡上说明「追加了什么、来自你的话」并保留
         * 翻译器 note；显式 tactic 的闭合卡保持原固定文案。 */
        const closedNote = literal
          ? '证明闭合！点【继续做题】回选择题，或【换题】再来一道证明题。'
          : closedTranslatedNote(instruction, candidate[candidate.length - 1], note)
        return reply('goal', goalCardPayload({
          proof: exercise.id, stage: stageAfter, status: 'closed', tactics: candidate,
          goals: [], diagnostics: [],
          note: closedNote,
          lastInput: instruction,
          exercise,
        }), '', metaOf('closed', stageAfter))
      }
      const acceptedNote = literal
        ? note
        : withPartialNote(instruction, candidate[candidate.length - 1], note)
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage: stageAfter, status: 'open', tactics: candidate,
        goals: await goalsOfImpl(exercise, candidate), diagnostics: [],
        note: acceptedNote,
        lastInput: instruction,
        exercise,
      }), '', metaOf('accepted', stageAfter))
    }

    /* ---- 显式 tactic 字面快通道（P1-2）：不经翻译器，直接预检 + 判卷 ---- */
    if (explicit) {
      const candidate = [...body, instruction]
      const candidateMap = proofLineMap(template, candidate)
      const startedAt = performance.now()
      const precheck = precheckStep(instruction, instruction, goals)
      if (precheck.length > 0) {
        const diagnostics = withPrecheckStep(precheck, candidate.length, candidateMap)
        const ms = Math.round(performance.now() - startedAt)
        log(`proof-try id=${exercise.id} requestId=${requestId} attempt=0 lit=1 ms=${ms} step=${JSON.stringify(instruction.slice(0, 200))}`)
        log(`proof-try-rejected id=${exercise.id} requestId=${requestId} attempt=0 ms=${ms} diag=${diagLogOf(diagnostics)}`)
        return rejectedCard(diagnostics, '这一步没有通过预检（未调用翻译器）；按诊断改一下再提交，证明体保持在上一步。')
      }
      const graded = await gradeBodyImpl(exercise, candidate)
      const ms = Math.round(performance.now() - startedAt)
      log(`proof-try id=${exercise.id} requestId=${requestId} attempt=0 lit=1 ms=${ms} step=${JSON.stringify(instruction.slice(0, 200))}`)
      if (graded.diagnostics.length === 0) {
        return acceptedReply(candidate, graded, { literal: true, note: '' })
      }
      const mapped = mapDiagnosticsToSteps(graded.diagnostics, candidateMap)
      log(`proof-try-rejected id=${exercise.id} requestId=${requestId} attempt=0 ms=${ms} diag=${diagLogOf(mapped)}`)
      const stale = staleReply(graded.diagnostics, candidateMap)
      if (stale !== null) return stale
      if (!isLiteralSyntaxFailure(mapped)) {
        /* 真实内核错误（类型/tactic/未知标识符等）：明确 tactic 不被翻译器改写。 */
        return rejectedCard(mapped, '你写的是明确 tactic，内核不接受；快思考不会把它换成别的策略。按诊断改一下再提交。')
      }
      /* 连 tactic 块都没解析成（parse/lex 级）⇒ 退回下面的正常翻译器路径。 */
    }

    const translator = getTranslator()
    if (typeof translator !== 'function') {
      return noteCard('翻译器不可用（host 没注入），这一步没有判分、也没有改状态。可以改用一条 tactic 试试。')
    }
    /* 课程提示（思路/目标形态/关键件）只给翻译器当策略参考，不发给用户；取不到就空。 */
    let hintText = ''
    try {
      const hint = await runEngine(['proof-hint', '--state', stateFile, '--proof', exercise.id])
      const hints = Array.isArray(hint.hints) ? hint.hints.filter((item) => typeof item === 'string' && item !== '') : []
      hintText = hints.length > 0 ? hints.join('；') : (typeof hint.gloss === 'string' ? hint.gloss : '')
    } catch { hintText = '' }
    /* 翻译 → 预检/判卷 → 被拒就带着诊断让翻译器自查重写（最多再修 MAX_REPAIRS 次）。
     * 用户 2026-12-15：「让快思考自己先检查一下报错信息，它的问题它自己修」。
     * #353：旧 body 诊断短路；同一步不重试；总预算 repairBudgetMs；空翻译可再外层重试一次。 */
    const repairBudgetMs = readRepairBudgetMs()
    const loopStartedAt = performance.now()
    let repair = null
    let translateNote = ''
    let accepted = false
    let acceptedCandidate = null
    let acceptedGraded = null
    let previousDiagnostics = []
    const triedCandidates = new Map()
    const triedSteps = new Map()
    let usedRepairs = 0
    let emptyOuterRetryUsed = false

    const exhaustedNote = () => `内核仍不接受这一步（快思考已按诊断自动修 ${usedRepairs} 次）；证明体保持在上一步。可以换个说法或直接写一条 tactic。`
    const budgetStop = () => {
      const elapsed = Math.round(performance.now() - loopStartedAt)
      log(`proof-budget id=${exercise.id} requestId=${requestId} elapsed=${elapsed}ms budget=${repairBudgetMs}ms`)
      return rejectedCard(previousDiagnostics, `快思考本轮自动修复已到时间预算（${repairBudgetMs} ms），停止重试；证明体保持在上一步，请按诊断改一下再提交或换个说法。`)
    }
    /* proof-repair 只在真的还会再跑一次翻译时打（最后一次失败后不打）。 */
    const logRepair = (attempt) => {
      log(`proof-repair id=${exercise.id} requestId=${requestId} attempt=${attempt + 1} codes=${previousDiagnostics.map((d) => d.code).join(',')}`)
      usedRepairs += 1
    }

    for (let attempt = 0; attempt <= MAX_REPAIRS; attempt += 1) {
      if (attempt > 0 && performance.now() - loopStartedAt >= repairBudgetMs) return budgetStop()
      const prompt = buildTranslatePrompt(exercise, body, goals, instruction, repair, hintText)
      const startedAt = performance.now()
      const callTranslator = (system, user, timeoutMs) => {
        translatorCalls += 1
        return translator({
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
      }
      let raw = ''
      let translateError = ''
      for (let transport = 0; transport < 2; transport += 1) {
        try {
          raw = await callTranslator(prompt.system, prompt.user, TRANSLATE_TIMEOUT_MS)
          translateError = ''
          break
        } catch (error) {
          translateError = String((error && error.message) || error)
          log(`proof-translate-error id=${exercise.id} requestId=${requestId} attempt=${attempt + 1} try=${transport + 1} ${translateError}`)
        }
      }
      const translateMs = Math.round(performance.now() - startedAt)
      if (translateError !== '') {
        /* 空翻译：内层已试 2 次；预算/次数允许时，带诊断 nudge 再给外层一次机会（仅一次）。 */
        const emptyTranslation = /proof-translate-empty/.test(translateError)
        if (emptyTranslation && !emptyOuterRetryUsed && attempt < MAX_REPAIRS) {
          if (performance.now() - loopStartedAt >= repairBudgetMs) return budgetStop()
          emptyOuterRetryUsed = true
          previousDiagnostics = [{ code: 'translate-empty', line: 0, message: '上一轮输出为空；请只输出 {"step":"…","note":"…"} 的 JSON' }]
          repair = { previousStep: '', diagnostics: previousDiagnostics }
          logRepair(attempt)
          continue
        }
        return noteCard(`翻译模型没返回（${translateError}；已重试）：没有判分、也没有改状态。再点一次【提交】或换个说法。`)
      }
      const translated = parseTranslation(raw)
      if (translated === null) {
        if (attempt < MAX_REPAIRS) {
          if (performance.now() - loopStartedAt >= repairBudgetMs) return budgetStop()
          previousDiagnostics = [{ code: 'translate-json', line: 0, message: '上一轮输出不是合法 JSON：必须只输出 {"step":"…","note":"…"}' }]
          repair = { previousStep: '', diagnostics: previousDiagnostics }
          logRepair(attempt)
          continue
        }
        return noteCard('这一步没翻成合法 JSON 步骤：没有判分、也没有改状态。换个说法再提交。')
      }
      if (translated.step === '') {
        return noteCard(translated.note !== '' ? translated.note : '这一步没翻成可执行的 tactic：没有判分、也没有改状态。')
      }
      translateNote = translated.note
      /* #355 P1-B：翻译器也可能带回弯引号（`hwc’`）——子集里没有字符串字面量，防御性归一化。 */
      const cleanedStep = normalizeProofInput(translated.step)
      if (cleanedStep !== translated.step) {
        log(`proof-normalize id=${exercise.id} curly=${countCurlyQuotes(translated.step)} source=translator requestId=${requestId}`)
      }
      log(`proof-try id=${exercise.id} requestId=${requestId} attempt=${attempt + 1} lit=0 ms=${translateMs} step=${JSON.stringify(cleanedStep.slice(0, 200))}`)
      const candidate = [...body, cleanedStep]
      const candidateKey = candidate.join('\n')
      if (candidateKey === body.join('\n')) {
        return noteCard('这一步和当前证明体一样：不落账、不涨阶段。')
      }
      /* 同一 candidate / 同一步不重试（#353：exact hwc' a 三次原样重试烧 112s）。 */
      const duplicateDiagnostics = triedCandidates.has(candidateKey)
        ? triedCandidates.get(candidateKey)
        : (triedSteps.has(cleanedStep) ? triedSteps.get(cleanedStep) : null)
      if (duplicateDiagnostics !== null) {
        log(`proof-try-rejected id=${exercise.id} requestId=${requestId} attempt=${attempt + 1} ms=${translateMs} diag=same-step`)
        const dupOverAnswer = Array.isArray(duplicateDiagnostics) && duplicateDiagnostics.some((d) => d.code === 'over-answer')
        const sameStepNote = dupOverAnswer
          ? '快思考上次已经试过完全相同的步骤，不再原样重试。只做学习者指定的这一步，不要替学习者补全后续多步/整段证明（只有学习者明确说「证完/收尾/做完」才可整段收尾）。'
          : '快思考上次已经试过完全相同的步骤，不再原样重试。证明体保持在上一步；请按诊断改一下再提交。'
        return rejectedCard(duplicateDiagnostics, sameStepNote)
      }
      const candidateMap = proofLineMap(template, candidate)
      const precheck = precheckStep(cleanedStep, instruction, goals)
      if (precheck.length > 0) {
        log(`proof-precheck id=${exercise.id} requestId=${requestId} attempt=${attempt + 1} codes=${precheck.map((d) => d.code).join(',')}`)
        const mapped = withPrecheckStep(precheck, candidate.length, candidateMap)
        previousDiagnostics = mapped
        triedSteps.set(cleanedStep, mapped)
        triedCandidates.set(candidateKey, mapped)
        repair = { previousStep: cleanedStep, diagnostics: mapped.slice(0, 3) }
        if (attempt < MAX_REPAIRS) {
          if (performance.now() - loopStartedAt >= repairBudgetMs) return budgetStop()
          logRepair(attempt)
          continue
        }
        return rejectedCard(mapped, exhaustedNote())
      }
      const graded = await gradeBodyImpl(exercise, candidate)
      if (graded.diagnostics.length === 0) {
        accepted = true
        acceptedCandidate = candidate
        acceptedGraded = graded
        break
      }
      const mapped = mapDiagnosticsToSteps(graded.diagnostics, candidateMap)
      log(`proof-try-rejected id=${exercise.id} requestId=${requestId} attempt=${attempt + 1} ms=${translateMs} diag=${diagLogOf(mapped)}`)
      const stale = staleReply(graded.diagnostics, candidateMap)
      if (stale !== null) return stale
      previousDiagnostics = mapped
      triedSteps.set(cleanedStep, mapped)
      triedCandidates.set(candidateKey, mapped)
      repair = { previousStep: cleanedStep, diagnostics: mapped.slice(0, 3) }
      if (attempt < MAX_REPAIRS) {
        if (performance.now() - loopStartedAt >= repairBudgetMs) return budgetStop()
        logRepair(attempt)
        continue
      }
      return rejectedCard(mapped, exhaustedNote())
    }
    if (!accepted || acceptedCandidate === null || acceptedGraded === null) {
      return rejectedCard(previousDiagnostics, exhaustedNote())
    }
    return acceptedReply(acceptedCandidate, acceptedGraded, { literal: false, note: translateNote })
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
      goals: await goalsOfImpl(issued.exercise, issued.body),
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
      return reply('proof', proofCardPayload(issued.exercise, { goals: await goalsOfImpl(issued.exercise, []), tactics: [], stage: 0 }))
    }
    return reply('goal', goalCardPayload({
      proof: issued.exercise.id, stage: steps.length, status: 'open', tactics: steps,
      goals: await goalsOfImpl(issued.exercise, steps), diagnostics: [],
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
    const goals = await goalsOfImpl(exercise, body)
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
