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
import {
  generateCandidates, identifiersOf, verifyCandidates, rankVerified, publicSuggestion,
} from './proof-advisor.mjs'
import { analyzeInstruction, summarizeReject } from './proof-instruction.mjs'
import { proofStateOf, resolveCardState, futureInfoOf } from './proof-state.mjs'

/** Fast-path action types this flow answers (also added to QUIZ_TURN_TYPES). */
export const PROOF_ACTION_TYPES = Object.freeze([
  'proof-step', 'proof-hint', 'proof-skip', 'proof-next', 'proof-rewind', 'proof-switch',
  'proof-consult', 'proof-reopen', 'proof-resume', 'proof-restore-future',
])

/* #357：新增只读助教/撤销闭合/回到证明 tag；旧 tag 原样兼容。
 * #364：显式动作 tag 可带卡片状态指纹 `@s=<stage>#<hash>`（仅首行；放在动作词之后）。
 * 旧标签 / 手打无指纹仍认（legacy：按当前状态处理）。 */
const TAG_RE = /^\s*>\s*(?<proofId>[A-Za-z0-9][A-Za-z0-9._/-]*)\s*·\s*(?<verb>提交这一步|提示|跳过|换题|转证明题|转证明|撤销一步|撤销闭合|回到证明|下一步|检查|为什么错|恢复后续|回到第\s*(?<target>\d+)\s*步)(?:\s+@(?<token>s=(?<stage>\d+)#(?<hash>[0-9a-f]{8})))?\s*(?:\n(?<body>[\s\S]*))?$/
/** User-facing engine failure text: strip the `engine.py 返回失败：` prefix and never
 * leak the spawn command / absolute paths (`Command failed: python3 …`); long kernel
 * errors are shortened. */
function engineErrorText(error, fallback = '引擎暂时没答上，请稍后再试') {
  const raw = String((error && error.message) || error).replace(/^engine\.py 返回失败：/, '').trim()
  if (raw === '' || /Command failed|python3|engine\.py|spawn|ENOENT|ETIMEDOUT|\/Users\/|\/tmp\/|\/var\//.test(raw)) return fallback
  return raw.length > 160 ? raw.slice(0, 159) + '…' : raw
}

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

/* #357 B §5.5：字面 tactic / 翻译器 step 的局部归一化（自然语言 instruction 不套这层）。
 * 固定表：全角 ASCII 标点/符号 + 全角空格 + 零宽字符；数学符号（∀ → ∧ ∨ ∃）保持原样。 */
const FULLWIDTH_MAP = Object.freeze({
  '\uff08': '(', '\uff09': ')', '\uff1d': '=', '\uff0c': ',', '\uff1a': ':', '\uff1b': ';',
  '\u3000': ' ', '\u3010': '[', '\u3011': ']', '\uff5b': '{', '\uff5d': '}',
})
const FULLWIDTH_RE = /[\uff08\uff09\uff1d\uff0c\uff1a\uff1b\u3000\u3010\u3011\uff5b\uff5d]/g
const ZERO_WIDTH_RE = /[\u200b-\u200d\ufeff]/g

/**
 * Normalize one tactic/step text (#357 B): curly quotes (#355), fixed
 * full-width ASCII punctuation/symbols, full-width space and zero-width chars.
 * Never applied to natural-language instructions (which keep the learner's
 * original wording for notes/analysis) and never touches math symbols.
 */
export function normalizeProofTactic(text) {
  return normalizeProofInput(String(text ?? ''))
    .replace(ZERO_WIDTH_RE, '')
    .replace(FULLWIDTH_RE, (ch) => FULLWIDTH_MAP[ch] || ch)
}

/* ------------------------------------------------------------ message parse */

/**
 * Parse the explicit card action carried by a composer message.
 *
 * #364: the first line may carry the card's state fingerprint
 * (`@s=4#a1b2c3d4`, see `proof-state.mjs`); it is returned as
 * `cardStage`/`stateHash`/`stateToken` and passed through `classifyProofFast`
 * so the flow resolves the base state from the card the learner clicked.
 * Tags without a fingerprint keep the historical shape (legacy = current state).
 *
 * @param text - raw user text.
 * @returns `{action, proofId, body, stage?, cardStage?, stateHash?, stateToken?}` or null.
 */
export function parseProofAction(text) {
  if (typeof text !== 'string') return null
  const match = TAG_RE.exec(text)
  if (match === null) return null
  const groups = match.groups || {}
  const proofId = String(groups.proofId || '')
  const verb = String(groups.verb || '')
  const body = typeof groups.body === 'string' ? groups.body.trim() : ''
  const cardFields = typeof groups.token === 'string' && groups.token !== ''
    ? {
      cardStage: Number(groups.stage),
      stateHash: String(groups.hash || ''),
      stateToken: String(groups.token),
    }
    : {}
  const withCard = (out) => Object.assign(out, cardFields)
  if (verb === '提交这一步') return withCard({ action: 'step', proofId, body })
  if (verb === '提示') return withCard({ action: 'hint', proofId, body: '' })
  if (verb === '跳过') return withCard({ action: 'skip', proofId, body: '' })
  if (verb === '换题') return withCard({ action: 'swap', proofId, body: '' })
  if (verb === '转证明题' || verb === '转证明') return withCard({ action: 'to-proof', proofId, body: '' })
  if (verb === '撤销一步') return withCard({ action: 'rewind', proofId, body: '' })
  if (verb === '撤销闭合') return withCard({ action: 'reopen', proofId, body: '' })
  if (verb === '回到证明') return withCard({ action: 'resume', proofId, body: '' })
  if (verb === '下一步') return withCard({ action: 'consult', kind: 'next', proofId, body: '' })
  if (verb === '检查') return withCard({ action: 'consult', kind: 'check', proofId, body: '' })
  if (verb === '为什么错') return withCard({ action: 'consult', kind: 'why', proofId, body: '' })
  if (verb === '恢复后续') return withCard({ action: 'restore-future', proofId, body: '' })
  const stage = Number(groups.target)
  return withCard({
    action: 'rewind', proofId, body: '',
    stage: Number.isInteger(stage) && stage >= 0 ? stage : 0,
  })
}

/**
 * Classify an explicit proof command/action for the fast path.
 * @param model - request model; proof actions only exist for `quiz-auto`.
 * @param text - raw user text.
 * @returns `{type, proofId, body, stage?, cardStage?, stateHash?, stateToken?}` or null.
 */
export function classifyProofFast(model, text) {
  if (model !== 'quiz-auto') return null
  const action = parseProofAction(text)
  if (action !== null) {
    /* #364: carry the card state fingerprint (if any) on every proof action. */
    const card = {}
    if (typeof action.cardStage === 'number' && typeof action.stateToken === 'string') {
      card.cardStage = action.cardStage
      card.stateHash = action.stateHash
      card.stateToken = action.stateToken
    }
    const withCard = (out) => Object.assign(out, card)
    if (action.action === 'step') return withCard({ type: 'proof-step', proofId: action.proofId, body: action.body })
    if (action.action === 'hint') return withCard({ type: 'proof-hint', proofId: action.proofId })
    if (action.action === 'skip') return withCard({ type: 'proof-skip', proofId: action.proofId })
    if (action.action === 'swap') return withCard({ type: 'proof-next', proofId: action.proofId, swap: true })
    if (action.action === 'to-proof') return withCard({ type: 'proof-switch', fromQid: action.proofId })
    if (action.action === 'consult') return withCard({ type: 'proof-consult', proofId: action.proofId, kind: action.kind })
    if (action.action === 'reopen') return withCard({ type: 'proof-reopen', proofId: action.proofId })
    if (action.action === 'resume') return withCard({ type: 'proof-resume', proofId: action.proofId })
    if (action.action === 'restore-future') return withCard({ type: 'proof-restore-future', proofId: action.proofId })
    return withCard({ type: 'proof-rewind', proofId: action.proofId, stage: action.stage })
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
  /* #361：现场派生的模板前面带本单元 def / 已证辅助引理 —— statement 取**目标定理**
   * （`sorry` 所在声明），不是前面第一个 def。 */
  const sorryIndex = lines.findIndex((line) => /\bsorry\b/.test(line))
  let start = lines.findIndex((line) => /^(theorem|def|lemma|example)\b/.test(line))
  if (sorryIndex >= 0) {
    for (let index = sorryIndex; index >= 0; index -= 1) {
      if (/^(theorem|def|lemma|example)\b/.test(lines[index])) { start = index; break }
    }
  }
  if (start < 0) return ''
  const kept = []
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index]
    kept.push(line)
    if (line.includes(':=')) break
  }
  return kept.join('\n').replace(/\s*:=\s*by\s*$/, '').trim()
}

/** Declaration name of the target declaration (the one holding `sorry` when present). */
export function declNameOf(source) {
  const lines = String(source ?? '').split('\n')
  const sorryIndex = lines.findIndex((line) => /\bsorry\b/.test(line))
  if (sorryIndex >= 0) {
    for (let index = sorryIndex; index >= 0; index -= 1) {
      const match = /^(?:theorem|def|lemma|example)\s+([^\s(:]+)/.exec(lines[index])
      if (match !== null) return match[1]
    }
  }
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
  const payload = {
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
  /* #361：现场转出的证明题带上原选择题/定理对照，卡面与 payload 都能核对同一道题。 */
  for (const key of ['derived', 'fromChoice', 'theorem', 'reading', 'choice']) {
    if (exercise !== null && typeof exercise === 'object' && exercise[key] !== undefined) payload[key] = exercise[key]
  }
  return payload
}

/**
 * Goal/status card payload (`#353` adds `stale` + `rewind` for stale-body cards;
 * `#357` adds the advisor/consult/reopen/confirm fields — all optional so old
 * cards keep rendering unchanged).
 */
export function goalCardPayload({
  proof, stage, status, tactics, goals, diagnostics, note, hints, draft, lastInput, stale, rewind, available, exercise,
  suggestion, suggestions, consult, closeOrigin, reopen, canReopen, confirm, hintSuggestionFolded, future,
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
  if (future !== null && typeof future === 'object' && Number.isInteger(future.stage)) {
    payload.future = { stage: future.stage, ...(Number.isInteger(future.baseStage) ? { baseStage: future.baseStage } : {}) }
  }
  if (exercise !== null && typeof exercise === 'object') {
    payload.source = exercise.source
    payload.title = cleanProofTitle(exercise.title)
    payload.statement = statementOf(exercise.template)
    /* #361：派生证明题的过程卡同样携带原选择题/定理对照（旧题库题无这些字段照旧）。 */
    for (const key of ['derived', 'fromChoice', 'theorem', 'reading', 'choice']) {
      if (exercise[key] !== undefined) payload[key] = exercise[key]
    }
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
  /* #357 C：已验证的一步建议 / 只读 consult / 闭合来源 / 撤销闭合 / 重来确认。 */
  if (suggestion !== null && typeof suggestion === 'object') payload.suggestion = suggestion
  if (Array.isArray(suggestions) && suggestions.length > 0) payload.suggestions = suggestions
  if (consult !== null && typeof consult === 'object') payload.consult = consult
  if (typeof closeOrigin === 'string' && closeOrigin !== '') payload.closeOrigin = closeOrigin
  if (Number.isInteger(reopen) && reopen >= 0) payload.reopen = reopen
  if (canReopen === true) payload.canReopen = true
  if (confirm !== null && typeof confirm === 'object') payload.confirm = confirm
  if (hintSuggestionFolded === true) payload.hintSuggestionFolded = true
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
      /* #357：等式判定只看「顶层头部」；`∃ x, P x ∧ x = y` / `A ∧ x = y` 的头部是
       * 量词/合取（不是等式），不能因为里面出现 `=` 就把 `cases h` 误判成 `eq-cases`。 */
      if (ch === '∃' || ch === '∀' || ch === '∧' || ch === '∨' || ch === '→' || ch === '¬' || ch === ',') return ''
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
  /* #357 C §4.1: verified-candidate LRU (60s), keyed by proof + body + goals.
   * Same stage asked by 下一步 / 提示 / a step turn reuses one kernel batch. */
  const advisorCache = new Map()
  const ADVISOR_CACHE_TTL_MS = 60_000
  const ADVISOR_CACHE_MAX = 24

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

  /** Raw engine `proof-next` step: `{kind:'proof'|'none', decision?, ...}` or null on engine failure. */
  async function issueStep(stateFile, proofId, fromQid = '') {
    const args = ['proof-next', '--state', stateFile]
    if (typeof proofId === 'string' && proofId !== '') args.push('--id', proofId)
    if (typeof fromQid === 'string' && fromQid !== '') args.push('--from', fromQid)
    const step = await runEngine(args)
    return step !== null && typeof step === 'object' ? step : null
  }

  /** Engine resume/issue of one proof (optionally pinned to an id / a choice qid). */
  async function issue(stateFile, proofId, fromQid = '') {
    const step = await issueStep(stateFile, proofId, fromQid)
    if (step === null || step.kind !== 'proof') return null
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

  /** `from-choice/<qid>/<定理名>` → qid（#361 派生题；qid 本身不含 `/`）。 */
  function derivedQidOf(proofId) {
    if (typeof proofId !== 'string' || !proofId.startsWith('from-choice/')) return ''
    const rest = proofId.slice('from-choice/'.length)
    const cut = rest.indexOf('/')
    return cut > 0 ? rest.slice(0, cut) : ''
  }

  /** Read-only lookup of a derived proof by re-running the deterministic script (no state write). */
  async function derivedExerciseOf(proofId) {
    const qid = derivedQidOf(proofId)
    if (qid === '') return null
    try {
      const task = await runEngine(['proof-from-choice', '--qid', qid])
      if (task === null || typeof task !== 'object' || task.kind !== 'proof') return null
      return task.exercise !== null && typeof task.exercise === 'object' ? task.exercise : null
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
   * #361: derived `from-choice/<qid>/<name>` proofs are re-derived read-only via
   * `proof-from-choice --qid` (bank lookup / temp state both cover it), so goal/
   * closed/skip cards keep title/source/statement/choice.
   * Unknown/errored lookups return null ⇒ the card omits the three fields.
   */
  async function exerciseOf(stateFile, proofId) {
    if (typeof proofId !== 'string' || proofId === '') return null
    if (backendMode) {
      const bank = bankExerciseOf(proofId)
      return bank !== null ? bank : derivedExerciseOf(proofId)
    }
    let dir = ''
    try {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soko-proof-exercise-'))
      const tempState = path.join(dir, 'state.json')
      if (typeof stateFile === 'string' && stateFile !== '' && fs.existsSync(stateFile)) {
        fs.copyFileSync(stateFile, tempState)
      }
      const step = await runEngine(['proof-next', '--state', tempState, '--id', proofId])
      if (step !== null && typeof step === 'object' && step.kind === 'proof'
        && step.exercise !== null && typeof step.exercise === 'object') {
        return step.exercise
      }
      return await derivedExerciseOf(proofId)
    } catch (error) {
      return await derivedExerciseOf(proofId)
    } finally {
      try { if (dir !== '') fs.rmSync(dir, { recursive: true, force: true }) } catch (error) { /* temp only */ }
    }
  }

  /* ------------------------------------------- #357 C: advisor & metadata */

  /** Structured reply meta without the per-turn translator counters. */
  const flowMeta = (outcome, stage, extra = {}) => Object.assign({ outcome, stage }, extra)

  /** Raw engine state as a plain object (null when unreadable). */
  function rawStateOf(stateFile) {
    try {
      const raw = typeof deps.readState === 'function' ? deps.readState(stateFile) : null
      return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : null
    } catch (error) {
      return null
    }
  }

  /** All binders visible in the current goals (duplicates kept: shadowed names matter). */
  function bindersOfGoals(goals) {
    const out = []
    for (const goal of Array.isArray(goals) ? goals : []) {
      for (const binder of Array.isArray(goal?.binders) ? goal.binders : []) {
        if (binder !== null && typeof binder === 'object' && typeof binder.name === 'string') out.push(binder)
      }
    }
    return out
  }

  /** Real kernel batch grader for advisor candidates (one `grade --json` run). */
  function advisorBatchGrade() {
    return async (text) => {
      const dir = tmpDir()
      try {
        const file = path.join(dir, 'candidates.sokonanoda')
        fs.writeFileSync(file, text)
        const result = await runSoko(sokoPath, ['grade', '--root', courseRoot, file, '--json'],
          { cwd: repoRoot, timeoutMs: GRADE_TIMEOUT_MS })
        return parseGradeEvents(result.stdout)
      } finally {
        try { fs.rmSync(dir, { recursive: true, force: true }) } catch (error) { /* temp only */ }
      }
    }
  }

  /**
   * Generate + batch-verify next-step candidates for the current goal.
   * Never throws: any failure degrades to "no suggestion" (existing translator /
   * hints still work). Returns `{generated, verified}` in ranked order.
   */
  async function suggestFor(exercise, body, goals, instruction = '') {
    if (!Array.isArray(goals) || goals.length === 0) return { generated: 0, verified: [] }
    const startedAt = performance.now()
    const bodyKey = (Array.isArray(body) ? body : []).map((step) => String(step ?? '')).join('\u0000')
    let bodyHash = 2166136261
    for (let index = 0; index < bodyKey.length; index += 1) {
      bodyHash ^= bodyKey.charCodeAt(index)
      bodyHash = Math.imul(bodyHash, 16777619)
    }
    const cacheKey = [exercise.id || '', (Array.isArray(body) ? body : []).length, (bodyHash >>> 0).toString(36),
      goals.map((goal) => String(goal?.goal ?? '')).join('\u0001')].join('|')
    const cached = advisorCache.get(cacheKey)
    if (cached !== undefined && Date.now() - cached.at < ADVISOR_CACHE_TTL_MS) {
      log(`proof-advisor id=${exercise.id} generated=${cached.generated} verified=${cached.verified.length} closes=${cached.verified.filter((c) => c.closes === true).length} ms=${Math.round(performance.now() - startedAt)} cache=1`)
      return { generated: cached.generated, verified: rankVerified(cached.verified, instruction) }
    }
    try {
      const candidates = generateCandidates({
        goals, binders: bindersOfGoals(goals), body, instruction,
      })
      if (candidates.length === 0) {
        /* No candidates: stay silent (keeps proof-try the first log line for simple flows). */
        return { generated: 0, verified: [] }
      }
      const batchGrade = typeof deps.advisorBatch === 'function'
        ? deps.advisorBatch
        : advisorBatchGrade()
      const verified = await verifyCandidates({
        exercise, body, candidates, gradeBatch: batchGrade, flattenStep: flattenProofStep,
      })
      if (advisorCache.size >= ADVISOR_CACHE_MAX) {
        const oldest = advisorCache.keys().next().value
        if (oldest !== undefined) advisorCache.delete(oldest)
      }
      advisorCache.set(cacheKey, { at: Date.now(), generated: candidates.length, verified })
      log(`proof-advisor id=${exercise.id} goals=${goals.length} generated=${candidates.length} verified=${verified.length} closes=${verified.filter((c) => c.closes === true).length} ms=${Math.round(performance.now() - startedAt)} cache=0`)
      return { generated: candidates.length, verified: rankVerified(verified, instruction) }
    } catch (error) {
      log(`proof-advisor-error ${String((error && error.message) || error)}`)
      return { generated: 0, verified: [] }
    }
  }

  /** Persist the ephemeral pending suggestion so typed 「确认/用这个」 can submit it. */
  async function rememberSuggestion(stateFile, proofId, stage, suggestion) {
    try {
      if (suggestion === null || typeof suggestion !== 'object' || typeof suggestion.step !== 'string' || suggestion.step.trim() === '') {
        await runEngine(['proof-pending', '--state', stateFile, '--clear'])
        return
      }
      await runEngine(['proof-pending', '--state', stateFile, '--proof', proofId, '--stage', String(stage),
        '--suggestion', JSON.stringify({
          step: suggestion.step,
          why: suggestion.why || '',
          closes: suggestion.closes === true,
          family: suggestion.family || '',
          source: 'advisor',
        })])
    } catch (error) { /* metadata only; never break the card */ }
  }

  /** Persist the last rejected step so 「为什么错」 can explain it after refresh. */
  async function recordReject(stateFile, proofId, stage, instruction, step, diagnostics) {
    try {
      const trimmed = (Array.isArray(diagnostics) ? diagnostics : []).slice(0, 3).map((item) => {
        const entry = {
          code: String(item?.code ?? ''),
          message: String(item?.message ?? ''),
        }
        if (Number.isInteger(item?.step) && item.step >= 0) entry.step = item.step
        if (Number.isInteger(item?.line) && item.line >= 0) entry.line = item.line
        if (typeof item?.hint === 'string' && item.hint !== '') entry.hint = item.hint
        return entry
      })
      await runEngine(['proof-record-reject', '--state', stateFile, '--proof', proofId,
        '--stage', String(stage), '--instruction', String(instruction ?? ''),
        '--step', String(step ?? ''), '--diagnostics', JSON.stringify(trimmed)])
    } catch (error) { /* metadata only; never break the card */ }
  }

  /**
   * Diagnostic coach (#357 B §5.4): one kernel-verified candidate to try after a
   * rejection. Never the rejected step itself and never an already-accepted
   * body step; returns null when nothing verified applies.
   */
  async function coachSuggestion(exercise, body, goals, instruction, rejectedStep) {
    if (!Array.isArray(goals) || goals.length === 0) return null
    try {
      const rejected = String(rejectedStep ?? '').trim()
      const bodySteps = new Set((Array.isArray(body) ? body : []).map((step) => String(step ?? '').trim()))
      const candidates = generateCandidates({
        goals, binders: bindersOfGoals(goals), body, instruction: String(instruction ?? ''),
      }).filter((candidate) => {
        const clean = String(candidate.step ?? '').trim()
        return clean !== '' && clean !== rejected && !bodySteps.has(clean)
      })
      if (candidates.length === 0) return null
      const batchGrade = typeof deps.advisorBatch === 'function' ? deps.advisorBatch : advisorBatchGrade()
      const verified = await verifyCandidates({
        exercise, body, candidates, gradeBatch: batchGrade, flattenStep: flattenProofStep,
      })
      const ranked = rankVerified(verified, instruction)
      return ranked.length > 0 ? publicSuggestion(ranked[0]) : null
    } catch (error) {
      return null
    }
  }

  /** Read-only closed card for an already-closed proof (never re-issues / clears state). */
  async function closedProofReply(stateFile, proofId) {
    const state = rawStateOf(stateFile) || {}
    const lastClose = state.last_proof_close !== null && typeof state.last_proof_close === 'object'
      && !Array.isArray(state.last_proof_close) ? state.last_proof_close : null
    const id = typeof proofId === 'string' && proofId !== '' ? proofId : ''
    if (lastClose === null || lastClose.proofId !== id) {
      const exercise = id !== '' ? await exerciseOf(stateFile, id) : null
      return reply('goal', goalCardPayload({
        proof: id, stage: 0, status: 'note', tactics: [], goals: [], diagnostics: [],
        note: '这道证明已经闭合，没有剩余目标；说「换题」再来一道证明题。',
        exercise,
      }), '', flowMeta('note', 0, { source: 'closed-guard', closed: true }))
    }
    const exercise = await exerciseOf(stateFile, id)
    const body = Array.isArray(lastClose.body) ? lastClose.body.map((item) => String(item)) : []
    const stage = Number.isInteger(lastClose.stage) ? lastClose.stage : body.length
    return reply('goal', goalCardPayload({
      proof: id, stage, status: 'closed', tactics: body, goals: [], diagnostics: [],
      note: `这道证明已在第 ${stage} 步闭合；可按【撤销闭合】回到第 ${Math.max(0, stage - 1)} 步，或【继续做题】/【换题】。`,
      reopen: Math.max(0, stage - 1), canReopen: true, exercise,
    }), '', flowMeta('note', stage, { source: 'closed-guard', closed: true }))
  }

  const NO_PROOF_TEXT = '现在没有进行中的证明题。说「证明题」来一道，或「开始做题」继续选择题。'

  /* ------------------------------------------------------------- actions */

  /** #361：原选择题 qid+题干+正确选项 + 现场转出的定理/读法/形式陈述（卡前说明与原题对照）。 */
  function fromChoiceLead(exercise) {
    if (exercise === null || typeof exercise !== 'object' || exercise.derived !== true) return ''
    const choice = exercise.choice !== null && typeof exercise.choice === 'object' && !Array.isArray(exercise.choice)
      ? exercise.choice
      : null
    if (choice === null) return ''
    const qid = typeof choice.qid === 'string' && choice.qid !== ''
      ? choice.qid
      : (typeof exercise.fromChoice === 'string' ? exercise.fromChoice : '')
    const prompt = typeof choice.prompt === 'string' ? choice.prompt : ''
    const answer = typeof choice.answerText === 'string' ? choice.answerText.trim() : ''
    const index = Number(choice.answer)
    const label = Number.isInteger(index) && index >= 1 && index <= 26 ? String.fromCharCode(64 + index) : ''
    const reading = typeof exercise.reading === 'string' && exercise.reading !== '' ? exercise.reading : ''
    const theorem = typeof exercise.theorem === 'string' && exercise.theorem !== ''
      ? exercise.theorem
      : declNameOf(exercise.template)
    const formal = typeof exercise.statement === 'string' && exercise.statement !== ''
      ? exercise.statement
      : statementOf(exercise.template)
    const lines = []
    lines.push(`原选择题「${qid}」：${prompt}`)
    lines.push(`正确选项：${label !== '' ? label + '. ' : ''}${answer}`
      + (reading !== '' ? `（读作 \`${reading}\`）` : ''))
    lines.push(`现场转出的证明题：\`${theorem}\`${reading !== '' ? `（\`${reading}\`）` : ''}；`
      + `下面证明的是原题对应的定理：\`${formal}\`。`)
    return lines.join('\n')
  }

  /** 只读对题说明：原选择题 qid+题干+正确选项 + 当前证明定理（旧题库证明题给当前定理）。 */
  function choiceContextLine(exercise) {
    if (exercise === null || typeof exercise !== 'object') return ''
    if (exercise.derived === true && exercise.choice !== null && typeof exercise.choice === 'object'
      && !Array.isArray(exercise.choice)) {
      const choice = exercise.choice
      const index = Number(choice.answer)
      const label = Number.isInteger(index) && index >= 1 && index <= 26 ? String.fromCharCode(64 + index) : ''
      const reading = typeof exercise.reading === 'string' && exercise.reading !== '' ? exercise.reading : ''
      const theorem = typeof exercise.theorem === 'string' && exercise.theorem !== ''
        ? exercise.theorem
        : declNameOf(exercise.template)
      const formal = typeof exercise.statement === 'string' && exercise.statement !== ''
        ? exercise.statement
        : statementOf(exercise.template)
      return `原选择题「${choice.qid}」：${choice.prompt}（正确选项：${label !== '' ? label + '. ' : ''}`
        + `${choice.answerText || ''}${reading !== '' ? `，读作 \`${reading}\`` : ''}）；`
        + `当前证明题：\`${theorem}\`：\`${formal}\`。`
    }
    const theorem = declNameOf(exercise.template) || String(exercise.id || '')
    const formal = statementOf(exercise.template)
    return `当前证明题：\`${theorem}\`${formal !== '' ? `：\`${formal}\`` : ''}`
      + '（旧题库证明题，没有记录原选择题题号）。'
  }

  /** 元问题/对题面的疑问的只读说明（不写盘、不调翻译器、不跑助教候选/内核判分）。 */
  function metaQuestionNote(exercise, goals, stageNow, instruction) {
    const context = choiceContextLine(exercise)
    const goalCount = Array.isArray(goals) ? goals.length : 0
    const body = `没有改证明体（仍停在第 ${stageNow} 步${goalCount > 0 ? `，还差 ${goalCount} 个目标` : ''}），`
      + '也没有判分、没有调用翻译器。'
    const saysNotThis = /不是这个|不是这题|题目不对|发错|弄错|换错|贴错|题不对|原题是|这题是|这道题是/.test(String(instruction || ''))
    return (saysNotThis ? '是的，这张证明卡就是由原选择题现场转出的同一道题：' : '这张证明卡对应：') + context + ' ' + body
  }

  /** 转证明没成功（no-proof）：纯文本说明原因，不发卡、不换题、不改状态。 */
  function switchUnavailableReply(fromQid, decision) {
    const detail = decision !== null && typeof decision === 'object' && typeof decision.detail === 'string'
      ? decision.detail
      : ''
    const messages = {
      'unknown-question': `没有在题库里找到题号「${fromQid}」对应的选择题，无法转证明；没有换题，当前题目保持不动。`,
      'statement-mismatch': `「${fromQid}」对应的课程定理与题干/正确选项对不上，现场转证明没有生成题目；没有换题，当前题目保持不动。`,
      'no-theorem': `「${fromQid}」这道选择题没能现场转出对应的证明题（source/题库里没有匹配的定理）；没有换题，当前题目保持不动；可以继续当前题目，或说「证明题」另开一道。`,
      'no-equation': `「${fromQid}」这道选择题的题干/正确选项不足以现场合成对应的证明题（没有可匹配的等价定理）；没有换题，当前题目保持不动；可以继续当前题目，或说「证明题」另开一道。`,
    }
    return {
      kind: 'proof',
      text: messages[detail] || `「${fromQid}」暂时没能现场转出对应的证明题；没有换题，当前题目保持不动；可以继续当前题目，或说「证明题」另开一道。`,
      toolCall: null,
      meta: {
        outcome: 'none',
        stage: 0,
        source: 'proof-switch',
        from: fromQid,
        detail: detail || 'no-proof',
      },
    }
  }

  /** reply() that keeps the legacy non-card text complete when a card + lead-in are both present. */
  function replyWithLead(kind, payload, lead, meta = null) {
    if (lead === '') return reply(kind, payload, '', meta)
    if (cardMode) return reply(kind, payload, lead, meta)
    const body = payloadText(kind, payload)
    return reply(kind, payload, body !== '' ? lead + '\n\n' + body : lead, meta)
  }

  async function nextStep(stateFile, proofId, fromQid = '') {
    const step = await issueStep(stateFile, proofId, fromQid)
    if (step === null) {
      return { kind: 'proof', text: '证明题题库里暂时没有可发的题目。', toolCall: null }
    }
    if (step.kind !== 'proof') {
      const decision = step.decision !== null && typeof step.decision === 'object' ? step.decision : {}
      if (typeof fromQid === 'string' && fromQid !== '') return switchUnavailableReply(fromQid, decision)
      return { kind: 'proof', text: '证明题题库里暂时没有可发的题目。', toolCall: null }
    }
    const issued = {
      exercise: step.exercise,
      body: Array.isArray(step.body) ? step.body.map((item) => String(item)) : [],
      stage: Number.isInteger(step.stage) ? step.stage : 0,
      decision: step.decision !== null && typeof step.decision === 'object' ? step.decision : {},
    }
    const lead = fromChoiceLead(issued.exercise)
    const derivedMeta = issued.exercise !== null && typeof issued.exercise === 'object' && issued.exercise.derived === true
      ? {
        derived: true,
        theorem: issued.exercise.theorem,
        choiceQid: issued.exercise.fromChoice || fromQid,
      }
      : {}
    const fromMeta = typeof fromQid === 'string' && fromQid !== ''
      ? flowMeta(issued.stage > 0 ? 'open' : 'note', issued.stage, {
        source: 'proof-switch',
        from: fromQid,
        ...derivedMeta,
      })
      : null
    const goals = await goalsOfImpl(issued.exercise, issued.body)
    if (issued.stage > 0) {
      return replyWithLead('goal', goalCardPayload({
        proof: issued.exercise.id,
        stage: issued.stage,
        status: 'open',
        tactics: issued.body,
        goals,
        diagnostics: [],
        note: '接着上次的进度继续；在卡片里写下一步，点【提交】。',
        exercise: issued.exercise,
      }), lead, fromMeta)
    }
    return replyWithLead('proof', proofCardPayload(issued.exercise, {
      goals, tactics: issued.body, stage: issued.stage,
    }), lead, fromMeta)
  }

  function buildTranslatePrompt(exercise, body, goals, instruction, repair = null, hintText = '', verified = [], policy = null) {
    const system = [
      '你是 sokonanoda（Lean 4 教学子集）的 tactic 翻译器。只输出一个 JSON 对象 {"step":"<要追加的 tactic 块>","note":"<一句话>","plan":{"uses":["<用到的假设名>"],"closes":true|false},"evidence":"<一句话依据>"}，不要解释、不要 Markdown 围栏。plan/evidence 可选但推荐。',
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
      '4f) 若给了「已由内核验证的候选」，它们是当前目标下**确定可用**的写法：能用就优先直接选用（step 照抄那一行），不要改写成别的策略；不适用就忽略。标了「闭合」的候选可一步收尾。',
      '4g) 问句/评论不翻成收尾：学习者只是问「证完了吗 / 还差什么 / 这个假设…」时 step 返回空字符串，note 说明；绝不要替他把证明闭合。',
      '4h) 候选里有闭合步且学习者明确要求收尾（收尾 / 证完 / 闭合 / 做完 / 完成）时，优先选闭合候选；只有指令明确要求证完才可返回闭合步，否则仍遵守 4d 只做一步。',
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
    if (Array.isArray(verified) && verified.length > 0) {
      user.push('已由内核验证的候选（可直接选用；不适用就忽略；「闭合」= 这一步后没有剩余目标）：')
      for (const candidate of verified.slice(0, 8)) {
        user.push(`- ${candidate.step}   （${candidate.closes === true ? '闭合' : '留子目标'}；${candidate.why || ''}）`)
      }
      user.push('')
    }
    if (hintText !== '') user.push('课程提示（仅供参考，帮你想该用哪条策略；不要把提示原文复述给用户）：', hintText, '')
    if (policy !== null && typeof policy === 'object' && typeof policy.kind === 'string' && policy.kind !== '') {
      user.push('指令类型（close policy）：' + policy.kind, '')
    }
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
    const out = { step: parsed.step.trim(), note: typeof parsed.note === 'string' ? parsed.note : '' }
    /* #357 B §5.2: plan/evidence are optional provenance fields; old {step,note} stays valid. */
    if (parsed.plan !== null && typeof parsed.plan === 'object' && !Array.isArray(parsed.plan)) {
      const plan = {}
      if (Array.isArray(parsed.plan.uses)) plan.uses = parsed.plan.uses.filter((item) => typeof item === 'string').slice(0, 8)
      if (typeof parsed.plan.closes === 'boolean') plan.closes = parsed.plan.closes
      if (Object.keys(plan).length > 0) out.plan = plan
    }
    if (typeof parsed.evidence === 'string' && parsed.evidence.trim() !== '') out.evidence = parsed.evidence.trim().slice(0, 300)
    return out
  }

  async function stepFlow(stateFile, fast) {
    const rawInstruction = typeof fast.body === 'string' ? fast.body.trim() : ''
    /* #355 P1-B：iPhone 智能标点会把 `'` 变成 `’`；instruction 先归一化弯引号。
     * #357 B §5.5：字面 tactic / 翻译器 step 另走固定表的全角+零宽归一化（自然语言原句保留）。 */
    const instruction = normalizeProofInput(rawInstruction)
    const literalText = normalizeProofTactic(rawInstruction)
    const curlyQuotes = countCurlyQuotes(rawInstruction)
    /* #357 safety: a closed proof is never re-issued/cleared by a step tag. */
    const anchorProofId = typeof fast.proofId === 'string' ? fast.proofId : ''
    if (anchorProofId !== '') {
      const snapshot = rawStateOf(stateFile) || {}
      if (snapshot.proof_done !== undefined && snapshot.proof_done !== null
        && snapshot.proof_done[anchorProofId] === true) {
        return closedProofReply(stateFile, anchorProofId)
      }
    }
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
      }), '', { outcome: 'note', stage: stageNow, attempts: 0, source: 'note', intent: 'empty' })
    }
    const goals = await goalsOfImpl(exercise, body)
    const template = exercise.template
    /* 旧 body 的行→步映射：新步从 oldMap.bodyEndLine + 1 开始（#353 P0-2）。 */
    const oldMap = proofLineMap(template, body)
    const explicit = looksLikeExplicitTactic(literalText)
    requestSeq += 1
    const requestId = `${exercise.id}#${stageNow}#${requestSeq}`
    /* 只有真正用于判卷的文本被归一化时才记 proof-normalize：字面 tactic 看
     * literalText，自然语言看 instruction（全角逗号等不应在 NL 路径触发日志）。 */
    if (explicit ? literalText !== rawInstruction : instruction !== rawInstruction) {
      log(`proof-normalize id=${exercise.id} curly=${curlyQuotes} requestId=${requestId}`)
    }
    let translatorCalls = 0
    const sourceForLiteral = fast.advisor === true ? 'advisor' : 'literal'
    /* #357 §5.7: one intent label on every proof meta row (literal-step / single-step /
     * completion-claim / imperative-complete / comment / question / confirm / ...). */
    let requestIntent = fast.advisor === true ? 'confirm' : (explicit ? 'literal-step' : 'single-step')

    const metaOf = (outcome, stage, extra = {}) => {
      const meta = { outcome, stage, attempts: translatorCalls, intent: requestIntent }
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
      }), '', metaOf('stale', stageNow, { staleStep: stale.primary.step, source: explicit ? sourceForLiteral : 'translator' }))
    }

    /* 拒绝卡（#357 B §5.4）：写 proof_last_reject + 诊断教练候选（已验证、非刚才的同一步）。 */
    const buildRejected = async (mapped, note, rejectedStep, extraMeta = {}) => {
      const diagnostics = (Array.isArray(mapped) ? mapped : []).slice(0, 3)
      const source = explicit ? sourceForLiteral : 'translator'
      await recordReject(stateFile, exercise.id, stageNow, instruction, rejectedStep, diagnostics)
      const suggestion = await coachSuggestion(exercise, body, goals, instruction, rejectedStep)
      if (suggestion !== null) await rememberSuggestion(stateFile, exercise.id, stageNow, suggestion)
      const withSuggestion = suggestion !== null
        ? `${note} 也可以点【${suggestion.closes ? '确认闭合' : '用这一步'}】试下面这条已通过内核验证的写法：\`${suggestion.step}\`。`
        : note
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage: stageNow, status: 'rejected', tactics: body, goals,
        diagnostics, draft: instruction, lastInput: instruction,
        note: withSuggestion,
        ...(suggestion !== null ? { suggestion } : {}),
        exercise,
      }), '', metaOf('rejected', stageNow, Object.assign({
        source,
        suggestion: suggestion !== null
          ? { offered: true, step: suggestion.step, closes: suggestion.closes === true }
          : { offered: false },
      }, extraMeta)))
    }

    const noteCard = (note, extra = {}) => reply('goal', goalCardPayload({
      proof: exercise.id, stage: stageNow, status: 'note', tactics: body, goals,
      diagnostics: [], draft: instruction,
      lastInput: instruction,
      note,
      exercise,
      ...(extra.payload !== undefined ? extra.payload : {}),
    }), '', metaOf('note', stageNow, Object.assign({ source: 'note' }, extra.meta !== undefined ? extra.meta : {})))

    /* 接受：保存 body → 闭合则 mark-proof，否则返回后续目标。仅此路径改状态。 */
    const acceptedReply = async (candidate, graded, { literal, note, source = 'translator', closeOrigin = '', closedNote = '' }) => {
      await runEngine(['proof-save', '--state', stateFile, '--proof', exercise.id,
        '--body', JSON.stringify(candidate)])
      const stageAfter = candidate.length
      if (graded.closed) {
        await runEngine(['mark-proof', '--state', stateFile, '--proof', exercise.id,
          '--solved', '--stage', String(stageAfter)])
        /* #355 P1-C：自然语言翻出的收尾步必须在闭合卡上说明「追加了什么、来自你的话」并保留
         * 翻译器 note；显式 tactic 的闭合卡保持原固定文案；#357 advisor 闭合有自己的 note。 */
        const finalNote = closedNote !== ''
          ? closedNote
          : (literal
            ? '证明闭合！点【继续做题】回选择题，或【换题】再来一道证明题。'
            : closedTranslatedNote(instruction, candidate[candidate.length - 1], note))
        const closePolicy = closeOrigin !== '' ? closeOrigin : (literal ? 'literal' : 'translated')
        return reply('goal', goalCardPayload({
          proof: exercise.id, stage: stageAfter, status: 'closed', tactics: candidate,
          goals: [], diagnostics: [],
          note: finalNote,
          lastInput: instruction,
          reopen: Math.max(0, stageAfter - 1),
          canReopen: true,
          ...(closeOrigin !== '' ? { closeOrigin } : {}),
          exercise,
        }), '', metaOf('closed', stageAfter, {
          source,
          closePolicy,
          ...(closeOrigin !== '' ? { closeOrigin } : {}),
        }))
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
      }), '', metaOf('accepted', stageAfter, { source }))
    }

    /* ---- 显式 tactic 字面快通道（P1-2）：不经翻译器，直接预检 + 判卷 ---- */
    if (explicit) {
      const candidate = [...body, literalText]
      const candidateMap = proofLineMap(template, candidate)
      const startedAt = performance.now()
      const precheck = precheckStep(literalText, literalText, goals)
      if (precheck.length > 0) {
        const diagnostics = withPrecheckStep(precheck, candidate.length, candidateMap)
        const ms = Math.round(performance.now() - startedAt)
        log(`proof-try id=${exercise.id} requestId=${requestId} attempt=0 lit=1 ms=${ms} step=${JSON.stringify(literalText.slice(0, 200))}`)
        log(`proof-try-rejected id=${exercise.id} requestId=${requestId} attempt=0 ms=${ms} diag=${diagLogOf(diagnostics)}`)
        return await buildRejected(diagnostics, '这一步没有通过预检（未调用翻译器）；按诊断改一下再提交，证明体保持在上一步。', literalText)
      }
      const graded = await gradeBodyImpl(exercise, candidate)
      const ms = Math.round(performance.now() - startedAt)
      log(`proof-try id=${exercise.id} requestId=${requestId} attempt=0 lit=1 ms=${ms} step=${JSON.stringify(literalText.slice(0, 200))}`)
      if (graded.diagnostics.length === 0) {
        if (fast.advisor === true) {
          /* #357 C: typed 「确认/用这个」 submits the verified suggestion as a literal
           * step; the closed card says which verified step was used and offers 撤销闭合. */
          const confirmNote = `证明闭合！已用已验证的一步收尾：${literalText}（0 次翻译）。可按【撤销闭合】回到第 ${stageNow} 步，或【继续做题】。`
          return acceptedReply(candidate, graded, {
            literal: true, note: '', source: 'advisor', closeOrigin: 'confirm',
            closedNote: graded.closed ? confirmNote : '',
          })
        }
        return acceptedReply(candidate, graded, { literal: true, note: '', source: sourceForLiteral })
      }
      const mapped = mapDiagnosticsToSteps(graded.diagnostics, candidateMap)
      log(`proof-try-rejected id=${exercise.id} requestId=${requestId} attempt=0 ms=${ms} diag=${diagLogOf(mapped)}`)
      const stale = staleReply(graded.diagnostics, candidateMap)
      if (stale !== null) return stale
      if (!isLiteralSyntaxFailure(mapped)) {
        /* 真实内核错误（类型/tactic/未知标识符等）：明确 tactic 不能被翻译器改写。 */
        return await buildRejected(mapped, '你写的是明确 tactic，内核不接受；快思考不会把它换成别的策略。按诊断改一下再提交。', literalText)
      }
      /* 连 tactic 块都没解析成（parse/lex 级）⇒ 退回下面的正常翻译器路径。 */
    }

    /* ---- 自然语言路径：先分析指令 + close policy（#357 B），再由 advisor 候选 grounding ---- */
    const binders = bindersOfGoals(goals)
    const analysis = analyzeInstruction(instruction, { goals, binders })
    requestIntent = analysis.kind
    const goalLine = goals.length > 0 ? String(goals[0].goal ?? '') : ''
    const goalSnippet = goalLine.length > 80 ? goalLine.slice(0, 79) + '…' : goalLine
    const adviceCounts = (advice) => ({
      generated: advice.generated,
      verified: advice.verified.length,
      closes: advice.verified.filter((candidate) => candidate.closes === true).length,
    })

    /* 问句：绝不写盘/绝不交给翻译器/绝不 proof-try；只读 consult。
     * #361：元问题（「题目不是这个吗？…」「这题是…」「你是不是发错了」）走 `meta`：
     * 不跑助教候选/内核判分，直接回原题 qid+题干+当前证明定理 + 「没有改证明体」。
     * 其余问句（为什么/怎么/证完了吗）也带同一段原题对照，再给 consult 解释/建议。 */
    if (analysis.question) {
      const metaQ = analysis.metaQuestion === true
      const whyQ = /为什么|为何|哪里错|错在哪|怎么错/.test(instruction)
      const nextQ = /怎么|如何|下一步|怎么做|怎么写|怎么证|该做什么/.test(instruction)
      const kind = metaQ ? 'meta' : (whyQ ? 'why' : (nextQ ? 'next' : 'check'))
      return await consultReply({
        stateFile, exercise, body, goals, kind, instruction,
        intent: 'question', extraMeta: { questionKind: kind },
      })
    }

    /* 纯评论/无动作：不猜、不翻译、不写盘。 */
    if (analysis.kind === 'comment') {
      return noteCard(
        `这句话不像可提交的一步（没有可执行的动作）：没有判分、也没有改状态。${goalLine !== '' ? `当前目标：\`${goalSnippet}\`。` : ''}要提交步骤请写一条 tactic 或「用…证明…」；想聊天请直接发在聊天框。`,
        { meta: { source: 'note', intent: 'comment' } },
      )
    }

    /* 先算已验证候选（completion-claim / imperative-complete 的短路；single-step 的 grounded 翻译）。 */
    let advisorResult = { generated: 0, verified: [] }
    if (analysis.kind === 'single-step' || analysis.kind === 'completion-claim' || analysis.kind === 'imperative-complete') {
      advisorResult = await suggestFor(exercise, body, goals, instruction)
    }
    const adviceMeta = adviceCounts(advisorResult)

    /* 完成声明（「证明已经在条件里了」「已经证完了」）：有已验证闭合候选就 0 翻译直接收尾 + 撤销闭合；否则不写盘。 */
    if (analysis.kind === 'completion-claim') {
      const closing = advisorResult.verified.filter((candidate) => candidate.closes === true)
      const chosen = closing.length > 0 ? closing[0] : null
      if (chosen !== null) {
        const candidate = [...body, chosen.step]
        const closedNote = `证明闭合！你说「${boundedNoteText(instruction, 60)}」——${chosen.why}；已追加：${chosen.step}（已验证；0 次翻译）。可按【撤销闭合】回到第 ${stageNow} 步，或【继续做题】。`
        return acceptedReply(candidate, { diagnostics: [], closed: chosen.closes === true }, {
          literal: false, note: chosen.why, source: 'advisor', closeOrigin: 'claim', closedNote,
        })
      }
      const fallback = advisorResult.verified.find((candidate) => candidate.closes !== true) || null
      const suggestion = fallback !== null ? publicSuggestion(fallback) : null
      if (suggestion !== null) await rememberSuggestion(stateFile, exercise.id, stageNow, suggestion)
      const note = `听着像可以收尾，但当前目标下我没找到一步闭合的写法${goalLine !== '' ? `（当前目标：\`${goalSnippet}\`）` : ''}；没有写盘。${suggestion !== null ? `可以先试下面这条已通过内核验证的一步：\`${suggestion.step}\`。` : '可以点【提示】看课程提示，或把你想用的写法写出来。'}`
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage: stageNow, status: 'note', tactics: body, goals, diagnostics: [],
        note, lastInput: instruction,
        ...(suggestion !== null ? { suggestion } : {}),
        consult: { kind: 'next', goals: goals.map((goal) => String(goal.goal ?? '')), lastReject: null },
        exercise,
      }), '', metaOf('note', stageNow, {
        source: 'advisor', intent: 'completion-claim', closePolicy: 'claim-no-closing',
        candidates: adviceMeta,
        suggestion: suggestion !== null
          ? { offered: true, step: suggestion.step, closes: suggestion.closes === true }
          : { offered: false },
      }))
    }

    /* 明确要求收尾（收尾/证完/闭合/做完/完成）：有已验证闭合候选且（指令点名了对应假设 或 只有一个闭合候选）⇒ 0 翻译短路；否则交翻译器在候选中选。 */
    if (analysis.kind === 'imperative-complete') {
      const closing = advisorResult.verified.filter((candidate) => candidate.closes === true)
      /* Name matching uses the identifiers in the instruction (not only the goal
       * binders): a `have`-introduced local may be missing from a flat goal read,
       * while `candidate.mentions` still carries the names it uses. */
      const mentionedNames = new Set([...analysis.mentions, ...identifiersOf(instruction)])
      const mentioned = closing.find((candidate) => Array.isArray(candidate.mentions)
        && candidate.mentions.some((name) => mentionedNames.has(name))) || null
      const chosen = mentioned !== null ? mentioned : (closing.length === 1 ? closing[0] : null)
      if (chosen !== null) {
        const candidate = [...body, chosen.step]
        const closedNote = `证明闭合！已按你的话「${boundedNoteText(instruction, 60)}」用已验证的一步收尾：${chosen.step}（${chosen.why}；0 次翻译）。可按【撤销闭合】回到第 ${stageNow} 步，或【继续做题】。`
        return acceptedReply(candidate, { diagnostics: [], closed: chosen.closes === true }, {
          literal: false, note: chosen.why, source: 'advisor', closeOrigin: 'imperative', closedNote,
        })
      }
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
     * #353：旧 body 诊断短路；同一步不重试；总预算 repairBudgetMs；空翻译可再外层重试一次。
     * #357 B：把已验证候选与指令类型作为 grounding 带进 prompt。 */
    const repairBudgetMs = readRepairBudgetMs()
    const loopStartedAt = performance.now()
    let repair = null
    let translateNote = ''
    let translatePlan = null
    let accepted = false
    let acceptedCandidate = null
    let acceptedGraded = null
    let previousDiagnostics = []
    let lastRejectedStep = ''
    const triedCandidates = new Map()
    const triedSteps = new Map()
    let usedRepairs = 0
    let emptyOuterRetryUsed = false

    const exhaustedNote = () => `内核仍不接受这一步（快思考已按诊断自动修 ${usedRepairs} 次）；证明体保持在上一步。可以换个说法或直接写一条 tactic。`
    const budgetStop = async () => {
      const elapsed = Math.round(performance.now() - loopStartedAt)
      log(`proof-budget id=${exercise.id} requestId=${requestId} elapsed=${elapsed}ms budget=${repairBudgetMs}ms`)
      return await buildRejected(previousDiagnostics,
        `快思考本轮自动修复已到时间预算（${repairBudgetMs} ms），停止重试；证明体保持在上一步，请按诊断改一下再提交或换个说法。`,
        lastRejectedStep)
    }
    /* proof-repair 只在真的还会再跑一次翻译时打（最后一次失败后不打）。 */
    const logRepair = (attempt) => {
      log(`proof-repair id=${exercise.id} requestId=${requestId} attempt=${attempt + 1} codes=${previousDiagnostics.map((d) => d.code).join(',')}`)
      usedRepairs += 1
    }

    for (let attempt = 0; attempt <= MAX_REPAIRS; attempt += 1) {
      if (attempt > 0 && performance.now() - loopStartedAt >= repairBudgetMs) return budgetStop()
      const prompt = buildTranslatePrompt(exercise, body, goals, instruction, repair, hintText, advisorResult.verified, { kind: analysis.kind })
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
      if (translated.plan !== undefined) translatePlan = translated.plan
      /* #355 P1-B + #357 B §5.5：翻译器也可能带回弯引号/全角标点——防御性归一化。 */
      const cleanedStep = normalizeProofTactic(translated.step)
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
          ? '快思考上次已经试过完全相同的步骤，不再原样重试。只做学习者指定的这一步，不要替学习者补完后续多步/整段证明（只有学习者明确说「证完/收尾/做完」才可整段收尾）。'
          : '快思考上次已经试过完全相同的步骤，不再原样重试。证明体保持在上一步；请按诊断改一下再提交。'
        return await buildRejected(duplicateDiagnostics, sameStepNote, cleanedStep, { duplicate: true })
      }
      const candidateMap = proofLineMap(template, candidate)
      const precheck = precheckStep(cleanedStep, instruction, goals)
      if (precheck.length > 0) {
        log(`proof-precheck id=${exercise.id} requestId=${requestId} attempt=${attempt + 1} codes=${precheck.map((d) => d.code).join(',')}`)
        const mapped = withPrecheckStep(precheck, candidate.length, candidateMap)
        previousDiagnostics = mapped
        lastRejectedStep = cleanedStep
        triedSteps.set(cleanedStep, mapped)
        triedCandidates.set(candidateKey, mapped)
        repair = { previousStep: cleanedStep, diagnostics: mapped.slice(0, 3) }
        if (attempt < MAX_REPAIRS) {
          if (performance.now() - loopStartedAt >= repairBudgetMs) return budgetStop()
          logRepair(attempt)
          continue
        }
        return await buildRejected(mapped, exhaustedNote(), cleanedStep)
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
      lastRejectedStep = cleanedStep
      triedSteps.set(cleanedStep, mapped)
      triedCandidates.set(candidateKey, mapped)
      repair = { previousStep: cleanedStep, diagnostics: mapped.slice(0, 3) }
      if (attempt < MAX_REPAIRS) {
        if (performance.now() - loopStartedAt >= repairBudgetMs) return budgetStop()
        logRepair(attempt)
        continue
      }
      return await buildRejected(mapped, exhaustedNote(), cleanedStep)
    }
    if (!accepted || acceptedCandidate === null || acceptedGraded === null) {
      return await buildRejected(previousDiagnostics, exhaustedNote(), lastRejectedStep)
    }
    if (translatePlan !== null) {
      log(`proof-plan id=${exercise.id} requestId=${requestId} closes=${translatePlan.closes === true ? 1 : 0} uses=${(translatePlan.uses || []).join(',')}`)
    }
    return acceptedReply(acceptedCandidate, acceptedGraded, { literal: false, note: translateNote, source: 'translator' })
  }

  /**
   * Read-only consult reply (#357 C): `next` (verified next step), `check`
   * (how many goals remain) or `why` (explain the last rejection). Never
   * changes proof body / history; only the ephemeral pending suggestion may be
   * recorded so a typed 「确认/用这个」 can submit it.
   */
  async function consultReply({
    stateFile, exercise, body, goals, kind, instruction = '', intent = 'consult', extraMeta = {},
    stateNote = '', allowPending = true,
  }) {
    const stageNow = Array.isArray(body) ? body.length : 0
    const goalList = Array.isArray(goals) ? goals : []
    const goalLine = goalList.length > 0 ? String(goalList[0].goal ?? '') : ''
    const contextLine = choiceContextLine(exercise)
    /* #361 元问题：只读说明原题/当前定理；不跑助教候选（0 内核判分/0 翻译）、不写盘。 */
    if (kind === 'meta') {
      const note = metaQuestionNote(exercise, goalList, stageNow, instruction)
      const questionInfo = exercise !== null && typeof exercise === 'object' && exercise.choice !== null
        && typeof exercise.choice === 'object' && !Array.isArray(exercise.choice)
        ? {
          qid: exercise.choice.qid,
          prompt: exercise.choice.prompt,
          answerText: exercise.choice.answerText,
          theorem: exercise.theorem || declNameOf(exercise.template),
          statement: exercise.statement || statementOf(exercise.template),
          reading: exercise.reading || '',
        }
        : {
          qid: '',
          prompt: '',
          answerText: '',
          theorem: declNameOf(exercise.template) || String(exercise.id || ''),
          statement: statementOf(exercise.template),
          reading: '',
        }
      const meta = Object.assign(flowMeta('note', stageNow, {
        source: 'consult',
        intent: intent || 'question',
        action: 'meta',
        consultKind: 'meta',
        candidates: { generated: 0, verified: 0, closes: 0 },
        suggestion: { offered: false },
      }), extraMeta)
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage: stageNow, status: 'note', tactics: body, goals: goalList,
        diagnostics: [], note, lastInput: instruction,
        consult: { kind: 'meta', goals: goalList.map((goal) => String(goal.goal ?? '')), question: questionInfo },
        exercise,
      }), '', meta)
    }
    const advice = await suggestFor(exercise, body, goalList, instruction)
    const suggestion = advice.verified.length > 0 ? publicSuggestion(advice.verified[0]) : null
    let diagnostics = []
    let note = ''
    let lastInputText = instruction
    const consult = { kind, goals: goalList.map((goal) => String(goal.goal ?? '')) }
    if (kind === 'why') {
      const raw = rawStateOf(stateFile) || {}
      const record = raw.proof_last_reject !== null && typeof raw.proof_last_reject === 'object' ? raw.proof_last_reject : null
      const matches = record !== null && record.proofId === exercise.id && record.stage === stageNow ? record : null
      const explained = summarizeReject(matches, goalList)
      consult.lastReject = matches !== null
        ? {
          step: typeof matches.step === 'string' ? matches.step : '',
          instruction: typeof matches.instruction === 'string' ? matches.instruction : '',
          stage: matches.stage,
          diagnostics: (Array.isArray(matches.diagnostics) ? matches.diagnostics : []).slice(0, 3),
        }
        : null
      consult.explanation = explained.summary
      note = explained.summary
      diagnostics = explained.items.map((item) => {
        const entry = { code: item.code, line: Number.isInteger(item.line) ? item.line : 0, message: item.message }
        if (Number.isInteger(item.step) && item.step > 0) entry.step = item.step
        return entry
      })
      if (suggestion !== null) note += ` 可以先试下面这条已通过内核验证的一步：\`${suggestion.step}\`。`
      else note += ' 可以说「提示」看课程提示，或「下一步」让我再找一条已验证的一步。'
      if (lastInputText === '' && matches !== null && typeof matches.instruction === 'string') {
        lastInputText = matches.instruction
      }
    } else if (kind === 'check') {
      const raw = rawStateOf(stateFile) || {}
      const record = raw.proof_last_reject !== null && typeof raw.proof_last_reject === 'object' ? raw.proof_last_reject : null
      const hasRecentReject = record !== null && record.proofId === exercise.id && record.stage === stageNow
      note = `还差 ${goalList.length} 个目标${goalLine !== '' ? `（当前目标：\`${goalLine}\`）` : ''}；证明还没闭合。`
      if (hasRecentReject) note += ' 最近一步被拒过，说「为什么错」看解释。'
      if (suggestion !== null) {
        note += ` 可选下一步：\`${suggestion.step}\`${suggestion.closes === true ? '（可以闭合）' : '（可能还留子目标）'}。`
      }
      consult.lastReject = hasRecentReject
        ? { step: typeof record.step === 'string' ? record.step : '', stage: record.stage }
        : null
    } else {
      /* next */
      if (suggestion !== null) {
        note = `还差 ${goalList.length} 个目标${goalLine !== '' ? `（当前目标：\`${goalLine}\`）` : ''}。可选下一步：\`${suggestion.step}\`${suggestion.closes === true ? '（这一步可以闭合）' : '（可能还留子目标）'}——${suggestion.why || ''}`
      } else {
        note = `还差 ${goalList.length} 个目标${goalLine !== '' ? `（当前目标：\`${goalLine}\`）` : ''}。当前目标下没找到可自动验证的一步；可以点【提示】看课程提示，或直接写下你想做的一步。`
      }
    }
    if (contextLine !== '') note = contextLine + ' ' + note
    if (stateNote !== '') note = note + ' ' + stateNote
    if (suggestion !== null && allowPending) await rememberSuggestion(stateFile, exercise.id, stageNow, suggestion)
    const meta = Object.assign(flowMeta('note', stageNow, {
      source: 'consult',
      intent,
      action: kind,
      consultKind: kind,
      candidates: {
        generated: advice.generated,
        verified: advice.verified.length,
        closes: advice.verified.filter((candidate) => candidate.closes === true).length,
      },
      suggestion: suggestion !== null
        ? { offered: true, step: suggestion.step, closes: suggestion.closes === true }
        : { offered: false },
    }), extraMeta)
    return reply('goal', goalCardPayload({
      proof: exercise.id, stage: stageNow, status: 'note', tactics: body, goals: goalList,
      diagnostics, note, lastInput: lastInputText,
      ...(suggestion !== null ? { suggestion } : {}),
      consult, exercise,
    }), '', meta)
  }

  /** Typed 「确认/用这个」: submit the persisted advisor suggestion as a literal step (0 translation). */
  async function confirmSuggestionFlow(stateFile, fast, exercise, body, goals) {
    const state = rawStateOf(stateFile) || {}
    const stageNow = body.length
    const pending = state.proof_pending_suggestion !== null && typeof state.proof_pending_suggestion === 'object'
      ? state.proof_pending_suggestion : null
    const step = pending !== null && pending.proofId === exercise.id && pending.stage === stageNow
      && pending.suggestion !== null && typeof pending.suggestion === 'object'
      && typeof pending.suggestion.step === 'string' ? pending.suggestion.step.trim() : ''
    if (step === '') {
      return consultReply({ stateFile, exercise, body, goals, kind: 'next', instruction: '', intent: 'confirm-no-pending' })
    }
    return stepFlow(stateFile, { type: 'proof-step', proofId: exercise.id, body: step, advisor: true })
  }

  /** Read-only note describing a non-current base (old card / future branch). */
  function readOnlyBaseNote(resolved) {
    if (resolved.mode === 'old') {
      return `（按第 ${resolved.cardStage} 步旧卡；当前最新第 ${resolved.currentStage} 步；只读动作不改动进度）`
    }
    if (resolved.mode === 'future') {
      return `（按保留的第 ${resolved.cardStage} 步后续分支；当前第 ${resolved.currentStage} 步；只读动作不改动进度）`
    }
    return ''
  }

  /**
   * Read-only proof-consult action: 下一步 / 检查 / 为什么错. #364: resolved from
   * the clicked card's base (current live, old prefix, future branch, or closed);
   * old/future bases never write the ephemeral pending suggestion.
   */
  async function consultFlow(stateFile, fast, resolved) {
    const kind = typeof fast.kind === 'string' && ['next', 'check', 'why', 'confirm'].includes(fast.kind) ? fast.kind : 'next'
    if (resolved.mode === 'closed') {
      const closed = resolved.closed
      if (closed === null) return { kind: 'proof', text: NO_PROOF_TEXT, toolCall: null }
      const exercise = await exerciseOf(stateFile, closed.proofId)
      const stage = closed.stage
      return reply('goal', goalCardPayload({
        proof: closed.proofId, stage, status: 'closed', tactics: closed.body, goals: [], diagnostics: [],
        note: `这道证明已在第 ${stage} 步闭合，没有剩余目标；可按【撤销闭合】回到第 ${Math.max(0, stage - 1)} 步继续修改。`,
        reopen: Math.max(0, stage - 1), canReopen: true, exercise,
      }), '', flowMeta('note', stage, { source: 'consult', intent: kind, closed: true }))
    }
    if (resolved.mode === 'skipped') {
      return { kind: 'proof', text: '这道证明已跳过，没有剩余目标；可以点【换题】再来一道，或从当前进度继续。', toolCall: null }
    }
    const proofId = resolved.proofId
    const exercise = await exerciseOf(stateFile, proofId)
    if (exercise === null) return { kind: 'proof', text: NO_PROOF_TEXT, toolCall: null }
    const body = resolved.base !== null ? resolved.base.body : []
    const goals = await goalsOfImpl(exercise, body)
    const readOnly = resolved.mode === 'old' || resolved.mode === 'future'
    if (kind === 'confirm' && !readOnly) return confirmSuggestionFlow(stateFile, fast, exercise, body, goals)
    if (kind === 'confirm') {
      return consultReply({
        stateFile, exercise, body, goals, kind: 'next', instruction: '', intent: 'confirm-no-pending',
        stateNote: readOnlyBaseNote(resolved), allowPending: false,
      })
    }
    return consultReply({
      stateFile, exercise, body, goals, kind, instruction: '',
      intent: typeof fast.intent === 'string' && fast.intent !== '' ? fast.intent : kind,
      stateNote: readOnlyBaseNote(resolved), allowPending: !readOnly,
    })
  }

  /** 撤销闭合 (closed → open at the pre-close step or an explicit stage). */
  async function reopenFlow(stateFile, fast) {
    const state = rawStateOf(stateFile) || {}
    const lastClose = state.last_proof_close !== null && typeof state.last_proof_close === 'object'
      && !Array.isArray(state.last_proof_close) ? state.last_proof_close : null
    const anchor = typeof fast.proofId === 'string' && fast.proofId !== '' ? fast.proofId : ''
    const lastId = lastClose !== null && typeof lastClose.proofId === 'string' ? lastClose.proofId : ''
    const proofId = anchor !== '' ? anchor : lastId
    const args = ['proof-reopen', '--state', stateFile]
    if (proofId !== '') args.push('--proof', proofId)
    if (Number.isInteger(fast.stage) && fast.stage >= 0) args.push('--stage', String(fast.stage))
    let result = null
    let reopenFailure = ''
    try {
      result = await runEngine(args)
    } catch (error) {
      const message = engineErrorText(error)
      if (/没有可撤销的闭合记录/.test(message)) result = null
      else reopenFailure = message
    }
    if (reopenFailure !== '') {
      return currentStateReply(stateFile, `撤销闭合没有执行（${reopenFailure}）；当前状态未改动。`,
        { extraMeta: { source: 'reopen', reopened: false, reason: 'reopen-failed' } })
    }
    if (result === null || result.ok !== true || typeof result.proof !== 'string') {
      /* No close record to undo: return the CURRENT state card + note. A detached
       * stage-0 note card would carry `s=0#…`, so the next submit on it would rebase
       * to stage 0 (e.g. old closed-card token re-resolving `current` after reopen +
       * re-progress). Never change state here. */
      return currentStateReply(stateFile, '没有可撤销的闭合记录（可能已经撤销过，或已被新的闭合覆盖）；当前状态未改动。',
        { extraMeta: { source: 'reopen', reopened: false } })
    }
    const reopenedBody = Array.isArray(result.body) ? result.body.map((item) => String(item)) : []
    const stage = Number.isInteger(result.stage) ? result.stage : reopenedBody.length
    const exercise = await exerciseOf(stateFile, result.proof)
    const lead = fromChoiceLead(exercise)
    if (stage === 0) {
      const goals = exercise !== null ? await goalsOfImpl(exercise, []) : []
      const base = exercise !== null ? exercise : { id: result.proof, title: '', source: '', template: '' }
      return replyWithLead('proof', proofCardPayload(base, { goals, tactics: reopenedBody, stage: 0 }), lead,
        flowMeta('note', 0, { source: 'reopen', reopened: true }))
    }
    const goals = exercise !== null ? await goalsOfImpl(exercise, reopenedBody) : []
    return replyWithLead('goal', goalCardPayload({
      proof: result.proof, stage, status: 'open', tactics: reopenedBody, goals, diagnostics: [],
      note: `已撤销闭合，回到第 ${stage} 步；可以重新提交或继续写（再闭合会重新记录一次收口）。`,
      exercise,
    }), lead, flowMeta('reopen', stage, { source: 'reopen', reopened: true, intent: 'reopen' }))
  }

  /**
   * 回到证明: current live → open goal card at the current stage; closed → read-only
   * closed card (with 撤销闭合). #364: an old/future card's `回到证明` never rewinds
   * state by itself — it returns the current progress card with an explicit note;
   * submitting/rewinding on the old card is what rebases to its state.
   */
  async function resumeFlow(stateFile, fast, resolved) {
    if (resolved.mode === 'old' || resolved.mode === 'future') {
      const note = resolved.mode === 'old'
        ? `这张卡是第 ${resolved.cardStage} 步的旧卡；当前证明已到第 ${resolved.currentStage} 步。已回到证明当前进度（第 ${resolved.currentStage} 步）；要回到第 ${resolved.cardStage} 步请用当前卡上的【回到第 N 步】，或直接在该旧卡提交/撤销（会按旧卡状态继续）。`
        : `这张卡是保留的第 ${resolved.cardStage} 步后续分支；当前在第 ${resolved.currentStage} 步。已回到证明当前进度（第 ${resolved.currentStage} 步）；要切回第 ${resolved.cardStage} 步请点【恢复第 ${resolved.cardStage} 步】。`
      return currentStateReply(stateFile, note, { extraMeta: { intent: 'resume-proof' } })
    }
    if (resolved.mode === 'skipped') {
      return { kind: 'proof', text: '这道证明已跳过；可以说「证明题」再来一道，或「继续做题」回选择题。', toolCall: null }
    }
    if (resolved.mode === 'closed' && resolved.closed !== null) {
      const lastClose = resolved.closed
      const exercise = await exerciseOf(stateFile, lastClose.proofId)
      const body = lastClose.body
      const stage = lastClose.stage
      return replyWithLead('goal', goalCardPayload({
        proof: lastClose.proofId, stage, status: 'closed', tactics: body, goals: [], diagnostics: [],
        note: `这道证明已在第 ${stage} 步闭合，没有剩余目标；可按【撤销闭合】回到第 ${Math.max(0, stage - 1)} 步继续修改，或【继续做题】/【换题】。`,
        reopen: Math.max(0, stage - 1), canReopen: true, exercise,
      }), fromChoiceLead(exercise), flowMeta('note', stage, { source: 'resume', intent: 'resume-proof', closed: true }))
    }
    let live = null
    let liveProofId = resolved.proofId
    let noteLead = ''
    if (resolved.mode === 'current' && resolved.base !== null && resolved.base.kind === 'live') {
      live = resolved.base
    } else if (resolved.mode === 'stale') {
      /* Legacy no-suffix `> <old-proof> · 回到证明` whose anchor is not the current
       * proof: show whatever proof IS current (live, else closed) read-only with a
       * lead note — never claim there is no proof in flight when one is closed. */
      const st = proofStateOf(rawStateOf(stateFile))
      const c = st.closed
      if (st.live !== null && st.live.proofId !== resolved.proofId) {
        live = { stage: st.live.stage, body: st.live.body }
        liveProofId = st.live.proofId
        noteLead = `这张卡属于另一道证明（\`${resolved.proofId}\`）；已回到当前证明（第 ${st.live.stage} 步）。`
      } else if (c !== null) {
        const cExercise = await exerciseOf(stateFile, c.proofId)
        const cLead = c.proofId !== resolved.proofId
          ? `这张卡属于另一道证明（\`${resolved.proofId}\`）；当前已闭合另一道证明（\`${c.proofId}\`，第 ${c.stage} 步）。`
          : `当前已闭合证明（第 ${c.stage} 步）。`
        return replyWithLead('goal', goalCardPayload({
          proof: c.proofId, stage: c.stage, status: 'closed', tactics: c.body, goals: [], diagnostics: [],
          note: cLead + `这道证明已在第 ${c.stage} 步闭合，没有剩余目标；可按【撤销闭合】回到第 ${Math.max(0, c.stage - 1)} 步继续修改，或【继续做题】/【换题】。`,
          reopen: Math.max(0, c.stage - 1), canReopen: true, exercise: cExercise,
        }), fromChoiceLead(cExercise), flowMeta('note', c.stage, { source: 'resume', intent: 'resume-proof', closed: true }))
      }
    }
    if (live === null) return { kind: 'proof', text: NO_PROOF_TEXT, toolCall: null }
    const exercise = await exerciseOf(stateFile, liveProofId)
    if (exercise === null) return { kind: 'proof', text: NO_PROOF_TEXT, toolCall: null }
    const goals = await goalsOfImpl(exercise, live.body)
    const lead = fromChoiceLead(exercise)
    if (live.stage > 0) {
      return replyWithLead('goal', goalCardPayload({
        proof: exercise.id, stage: live.stage, status: 'open', tactics: live.body,
        goals, diagnostics: [],
        note: noteLead + `已回到证明（第 ${live.stage} 步，${goals.length} 个目标待证）；写下一步，点【提交】。`,
        exercise,
      }), lead, flowMeta('note', live.stage, { source: 'resume', intent: 'resume-proof' }))
    }
    const out = replyWithLead('proof', proofCardPayload(exercise, { goals, tactics: live.body, stage: 0 }), lead,
      flowMeta('note', 0, { source: 'resume', intent: 'resume-proof' }))
    if (noteLead !== '') annotateCardReply(out, { textPrefix: noteLead })
    return out
  }

  /** Confirm card for destructive reset (`重来` / `重做这题`). */
  function confirmCardReply({ proofId, stage, body, goals, exercise, actions, note }) {
    return reply('goal', goalCardPayload({
      proof: proofId, stage, status: 'confirm', tactics: body, goals, diagnostics: [],
      note, confirm: { actions }, exercise,
    }), '', flowMeta('confirm', stage, { source: 'confirm', intent: 'reset' }))
  }

  /* ------------------------------------------------ #364 card state helpers */

  /** Card state descriptor carried by `fast` (or `{}` for legacy/no-suffix tags). */
  function cardDescriptorOf(fast) {
    const proofId = typeof fast.proofId === 'string' ? fast.proofId : ''
    const stage = Number.isInteger(fast.cardStage) && fast.cardStage >= 0 ? fast.cardStage : null
    const hash = typeof fast.stateHash === 'string' && /^[0-9a-f]{8}$/.test(fast.stateHash) ? fast.stateHash : null
    return { proofId, stage, hash }
  }

  /** Text for a `state` that could not be resolved (stale card / legacy mismatch). */
  function staleCardNote(resolved) {
    const C = resolved.currentStage
    const S = resolved.cardStage !== null ? resolved.cardStage : '?'
    const pid = resolved.proofId || ''
    switch (resolved.reason) {
      case 'rewritten':
        return `这张卡的状态已经过期：第 ${S} 步对应的内容在当前分支里已被改写（当前最新第 ${C} 步）；没有提交/改动状态。当前最新卡在下面，请从第 ${C} 步继续。`
      case 'future-unsaved':
        return `这张卡是第 ${S} 步（比当前最新第 ${C} 步更靠后）；该后续分支没有保留（可能已被新的回退覆盖），不能直接跳回第 ${S} 步；没有改动状态。请从当前第 ${C} 步继续。`
      case 'closed': {
        const closedStage = resolved.closed !== null && resolved.closed.proofId === pid ? resolved.closed.stage : null
        return (closedStage !== null
          ? `这道证明已在第 ${closedStage} 步闭合；这张卡是第 ${S} 步，不能继续提交/撤销；没有改动状态。`
          : '这道证明已闭合（闭合快照已不在当前记录中）；没有改动状态。')
          + ' 请点闭合卡上的【撤销闭合】重新打开，或用【换题】/【继续做题】。'
      }
      case 'skipped':
        return '这张卡对应的证明已跳过；没有改动当前进度。可以点【换题】再来一道，或从当前进度继续。'
      case 'other-proof': {
        const cur = resolved.live !== null
          ? `当前在做另一道证明（\`${resolved.live.proofId}\`，第 ${resolved.currentStage} 步）`
          : (resolved.closed !== null
            ? `当前已闭合另一道证明（\`${resolved.closed.proofId}\`，第 ${resolved.currentStage} 步）`
            : `当前最新第 ${resolved.currentStage} 步`)
        return `这张卡属于另一道证明${pid !== '' ? `（\`${pid}\`）` : ''}；${cur}；没有改动当前状态。请以最新卡为准继续。`
      }
      default:
        return `现在没有进行中的证明题（当前第 ${C} 步）；这张卡（第 ${S} 步）无法应用，没有改动状态。可以点最新卡，或说「证明题」来一道。`
    }
  }

  /** Apply a `note`/`text` prefix (and optional meta) to an existing reply in place. */
  function annotateCardReply(out, opts = {}) {
    if (out === null || typeof out !== 'object') return out
    const notePrefix = typeof opts.notePrefix === 'string' ? opts.notePrefix : ''
    const noteSuffix = typeof opts.noteSuffix === 'string' ? opts.noteSuffix : ''
    const textPrefix = typeof opts.textPrefix === 'string' ? opts.textPrefix : ''
    const payload = out.payload !== null && typeof out.payload === 'object' && !Array.isArray(out.payload)
      ? out.payload : null
    if (payload !== null) {
      const existing = typeof payload.note === 'string' ? payload.note : ''
      const parts = [notePrefix, existing, noteSuffix].filter((part) => part !== '')
      if (parts.length > 0) payload.note = parts.join(' ')
      if (textPrefix !== '') {
        out.text = textPrefix + (typeof out.text === 'string' && out.text !== '' ? '\n\n' + out.text : '')
      }
    } else if (textPrefix !== '' || notePrefix !== '') {
      const lead = [textPrefix, notePrefix].filter((part) => part !== '').join(' ')
      out.text = lead + (typeof out.text === 'string' && out.text !== '' ? '\n\n' + out.text : '')
    }
    if (opts.meta !== undefined && opts.meta !== null && typeof opts.meta === 'object') {
      out.meta = Object.assign({}, out.meta !== null && typeof out.meta === 'object' ? out.meta : {}, opts.meta)
    }
    return out
  }

  /**
   * Return a card for the CURRENT state with an explanatory note (no state write).
   * Used for stale/future cards and old-card `回到证明`: the learner lands back on
   * the latest card instead of a dead end; `future` adds the restore button.
   */
  async function currentStateReply(stateFile, note, opts = {}) {
    const raw = rawStateOf(stateFile)
    const st = proofStateOf(raw)
    const future = futureInfoOf(raw)
    const extra = opts.extraMeta !== null && typeof opts.extraMeta === 'object' ? opts.extraMeta : {}
    const draft = typeof opts.draft === 'string' && opts.draft !== '' ? opts.draft : ''
    const lastInput = typeof opts.lastInput === 'string' && opts.lastInput !== '' ? opts.lastInput : ''
    if (st.live !== null) {
      const exercise = await exerciseOf(stateFile, st.live.proofId)
      const goals = exercise !== null ? await goalsOfImpl(exercise, st.live.body) : []
      /* Live target = ready to continue: `open` even at stage 0 (chip 还差 N 个目标,
       * not the fallback `这一步没落成 tactic`). */
      const status = 'open'
      return replyWithLead('goal', goalCardPayload({
        proof: st.live.proofId, stage: st.live.stage, status, tactics: st.live.body,
        goals, diagnostics: [], note,
        ...(draft !== '' ? { draft } : {}),
        ...(lastInput !== '' ? { lastInput } : {}),
        ...(future !== null ? { future } : {}),
        exercise,
      }), fromChoiceLead(exercise), Object.assign(flowMeta(status === 'open' ? 'open' : 'note', st.live.stage, { source: 'card-state' }), extra))
    }
    if (st.closed !== null) {
      const exercise = await exerciseOf(stateFile, st.closed.proofId)
      const stage = st.closed.stage
      return replyWithLead('goal', goalCardPayload({
        proof: st.closed.proofId, stage, status: 'closed', tactics: st.closed.body,
        goals: [], diagnostics: [], note,
        reopen: Math.max(0, stage - 1), canReopen: true, exercise,
      }), fromChoiceLead(exercise), Object.assign(flowMeta('note', stage, { source: 'card-state', closed: true }), extra))
    }
    if (st.skipped.length > 0) {
      const pid = typeof opts.proofId === 'string' && opts.proofId !== '' ? opts.proofId : st.skipped[st.skipped.length - 1]
      const exercise = await exerciseOf(stateFile, pid)
      return reply('goal', goalCardPayload({
        proof: pid, stage: 0, status: 'skipped', tactics: [], goals: [], diagnostics: [], note, exercise,
      }), '', Object.assign(flowMeta('note', 0, { source: 'card-state' }), extra))
    }
    return { kind: 'proof', text: note, toolCall: null, meta: Object.assign(flowMeta('note', 0, { source: 'card-state' }), extra) }
  }

  /** Stale/contradictory card action: never writes; shows the current card + why. */
  async function staleCardReply(stateFile, fast, resolved) {
    const note = staleCardNote(resolved)
    const isStep = fast.type === 'proof-step' && typeof fast.body === 'string' && fast.body.trim() !== ''
    return currentStateReply(stateFile, note, {
      draft: isStep ? fast.body : '',
      lastInput: isStep ? fast.body : '',
      proofId: resolved.proofId,
      extraMeta: { outcome: 'note', staleCard: true, reason: resolved.reason || 'stale' },
    })
  }

  /** #364: old-card rewind (`撤销一步` / `回到第 N 步`) rebases to the card's base. */
  async function oldRewindFlow(stateFile, fast, resolved) {
    const C = resolved.currentStage
    const S = resolved.cardStage
    const target = Number.isInteger(fast.stage)
      ? Math.max(0, Math.min(fast.stage, S))
      : Math.max(0, S - 1)
    const result = await runEngine(['proof-rewind', '--state', stateFile, '--proof', resolved.proofId,
      '--stage', String(target), '--keep-future'])
    const rawAfter = rawStateOf(stateFile)
    const stAfter = proofStateOf(rawAfter)
    const steps = stAfter.live !== null ? stAfter.live.body : resolved.base.body.slice(0, target)
    const exercise = await exerciseOf(stateFile, resolved.proofId)
    const future = futureInfoOf(rawAfter)
    const kept = future !== null && future.stage === C
    const futureNote = kept
      ? `原第 ${target + 1}–${C} 步（共 ${C - target} 步）已保留为可恢复的后续分支（第 ${C} 步）。`
      : `原第 ${target + 1}–${C} 步（共 ${C - target} 步）已回退。`
    const note = `已按第 ${S} 步旧卡回到第 ${target} 步；${futureNote}`
    const intent = typeof fast.intent === 'string' && fast.intent !== '' ? fast.intent : 'rewind'
    if (target === 0) {
      const goals = exercise !== null ? await goalsOfImpl(exercise, []) : []
      return reply('goal', goalCardPayload({
        proof: resolved.proofId, stage: 0, status: 'open', tactics: [], goals,
        diagnostics: [], note: note + ' 从这里接着写，点【提交】。',
        ...(future !== null ? { future } : {}), exercise,
      }), '', flowMeta('note', 0, { source: 'rewind', intent, rewoundFrom: C }))
    }
    return reply('goal', goalCardPayload({
      proof: resolved.proofId, stage: target, status: 'open', tactics: steps,
      goals: exercise !== null ? await goalsOfImpl(exercise, steps) : [],
      diagnostics: [], note: note + ' 从这里接着写，点【提交】。',
      ...(future !== null ? { future } : {}), exercise,
    }), '', flowMeta('open', target, { source: 'rewind', intent, rewoundFrom: C }))
  }

  /** #364: restore the preserved future branch (swap with the current branch). */
  async function restoreFutureFlow(stateFile, fast, resolved) {
    const proofId = resolved.proofId
    const args = ['proof-restore-future', '--state', stateFile]
    if (proofId !== '') args.push('--proof', proofId)
    let result = null
    try {
      result = await runEngine(args)
    } catch (error) {
      const message = engineErrorText(error)
      const reason = /没有可恢复的保留分支/.test(message) ? '没有可恢复的保留分支（可能已被新的操作覆盖）' : message
      return currentStateReply(stateFile, `恢复后续没有执行（${reason}）；当前状态未改动。`,
        { extraMeta: { source: 'restore-future', reason: 'restore-failed' } })
    }
    const body = Array.isArray(result.body) ? result.body.map((item) => String(item)) : []
    const stage = Number.isInteger(result.stage) ? result.stage : body.length
    const exercise = await exerciseOf(stateFile, result.proof)
    const future = futureInfoOf(rawStateOf(stateFile))
    const fromStage = Number.isInteger(result.fromStage) ? result.fromStage : null
    const note = `已恢复保留的第 ${stage} 步后续分支`
      + (fromStage !== null
        ? `（原当前第 ${fromStage} 步分支已保留${future !== null ? `，再点【恢复第 ${future.stage} 步】可切回` : ''}）`
        : '') + '。'
    return replyWithLead('goal', goalCardPayload({
      proof: result.proof, stage, status: 'open', tactics: body,
      goals: exercise !== null ? await goalsOfImpl(exercise, body) : [],
      diagnostics: [], note,
      ...(future !== null ? { future } : {}), exercise,
    }), fromChoiceLead(exercise), flowMeta(stage > 0 ? 'open' : 'note', stage, {
      source: 'restore-future', restored: true, intent: 'restore-future',
      ...(fromStage !== null ? { fromStage } : {}),
      ...(future !== null ? { futureStage: future.stage } : {}),
    }))
  }

  /** 换题: skip the live proof (never un-solve a closed one), then issue the NEXT proof. */
  async function swapProof(stateFile, fast, resolved) {
    const state = rawStateOf(stateFile) || {}
    const done = state.proof_done !== null && typeof state.proof_done === 'object' ? state.proof_done : {}
    const issued = typeof state.issued_proof === 'string' ? state.issued_proof : ''
    const proofId = typeof fast.proofId === 'string' && fast.proofId !== ''
      ? fast.proofId : (resolved.proofId || '')
    const live = proofId !== '' && done[proofId] !== true && (issued === proofId || issued === '')
    if (live) {
      try {
        await runEngine(['mark-proof', '--state', stateFile, '--proof', proofId, '--skipped'])
      } catch (error) { /* best effort */ }
    }
    const out = await nextStep(stateFile, '')
    const prefix = resolved.mode === 'old'
      ? `已按第 ${resolved.cardStage} 步旧卡换题（当前第 ${resolved.currentStage} 步）：跳过当前证明，发下一道。`
      : resolved.mode === 'future'
        ? `已按保留的第 ${resolved.cardStage} 步后续分支换题（当前第 ${resolved.currentStage} 步）：跳过当前证明，发下一道。`
        : ''
    if (prefix !== '') {
      const hasNote = out !== null && typeof out === 'object' && out.payload !== null && typeof out.payload === 'object'
        && typeof out.payload.note === 'string' && out.payload.note !== ''
      annotateCardReply(out, hasNote ? { notePrefix: prefix } : { textPrefix: prefix })
    }
    return out
  }

  /** Attach #364 audit fields + `future`/legacy notice to every proof reply. */
  function finalizeActionReply(stateFile, fast, resolved, out) {
    if (out === null || typeof out !== 'object') return out
    const freshRaw = rawStateOf(stateFile)
    const freshState = proofStateOf(freshRaw)
    const future = futureInfoOf(freshRaw)
    const payload = out.payload !== null && typeof out.payload === 'object' && !Array.isArray(out.payload)
      ? out.payload : null
    if (payload !== null && future !== null && payload.status !== 'closed' && payload.status !== 'skipped'
      && payload.status !== 'confirm'
      && (payload.stage === freshState.currentStage
        || (resolved.mode === 'future' && payload.stage === resolved.cardStage))) {
      payload.future = future
    }
    const isIntentCommand = typeof fast.intent === 'string' && fast.intent !== ''
    if (payload !== null && !resolved.token && !isIntentCommand) {
      payload.stateNotice = resolved.mode === 'current'
        ? `未带卡片 state，已按当前第 ${resolved.currentStage} 步处理；从旧卡操作请点卡片上的按钮。`
        : '未带卡片 state；这张旧标签没有指定旧卡状态，服务端按当前证明状态处理（不能回到旧卡）；从旧卡操作请点卡片上的按钮。'
    }
    const meta = out.meta !== null && typeof out.meta === 'object' ? out.meta : {}
    const rewoundFrom = Number.isInteger(meta.rewoundFrom) ? meta.rewoundFrom : null
    /* `currentStage` = the latest stage when the action arrived (before any
     * rebase); the reply's own `meta.stage` is the resulting stage. Token-bearing
     * card actions carry the #364 audit fields on quiz_meta; legacy (no suffix) /
     * plain-text intent replies keep their historical meta shape unchanged (the
     * `proof-card-state` log line still records the audit fields). */
    if (resolved.token) {
      out.meta = Object.assign({}, meta, {
        currentStage: resolved.currentStage,
        cardState: resolved.mode,
        ...(resolved.cardStage !== null ? { cardStage: resolved.cardStage } : {}),
        ...(resolved.stateToken !== null ? { stateToken: resolved.stateToken } : {}),
        ...(rewoundFrom !== null ? { rewoundFrom } : {}),
      })
    } else if (!isIntentCommand) {
      /* Hand-typed / pre-#364 tag without a state suffix: audit it as
       * `cardState: 'legacy'` (current stage at action time) and show the notice. */
      out.meta = Object.assign({}, meta, {
        currentStage: resolved.currentStage,
        cardState: 'legacy',
        ...(rewoundFrom !== null ? { rewoundFrom } : {}),
      })
    } else if (rewoundFrom !== null) {
      out.meta = Object.assign({}, meta, { rewoundFrom })
    }
    /* `reply()` serializes the card payload into `toolCall.function.arguments`
     * eagerly; the old/future/stale annotations above mutate the payload after
     * that, so rebuild the tool call from the final payload. */
    if (payload !== null && out.toolCall !== null && out.toolCall !== undefined
      && cardMode && cardToolCall !== null) {
      out.toolCall = cardToolCall(out.kind, payload)
    }
    const auditState = isIntentCommand ? 'command' : (resolved.token ? resolved.mode : 'legacy')
    log(`proof-card-state id=${resolved.proofId || '-'} action=${String(fast.type || '')}`
      + ` cardState=${auditState}`
      + ` cardStage=${resolved.cardStage !== null ? resolved.cardStage : '-'}`
      + ` currentStage=${resolved.currentStage}`
      + ` stateToken=${resolved.stateToken !== null ? resolved.stateToken : '-'}`
      + ` rewoundFrom=${rewoundFrom !== null ? rewoundFrom : '-'}`
      + ` reason=${resolved.reason || '-'}`)
    return out
  }

  async function hintFlow(stateFile, fast, resolved) {
    if (resolved.mode === 'closed') {
      return closedProofReply(stateFile, resolved.proofId
        || (resolved.closed !== null ? resolved.closed.proofId : ''))
    }
    if (resolved.mode === 'skipped') {
      return { kind: 'proof', text: '这道证明已跳过，没有可提示的步骤；可以点【换题】再来一道，或从当前进度继续。', toolCall: null }
    }
    const proofId = resolved.proofId
    const exercise = await exerciseOf(stateFile, proofId)
    if (exercise === null) return { kind: 'proof', text: NO_PROOF_TEXT, toolCall: null }
    const body = resolved.base !== null ? resolved.base.body : []
    const stageNow = body.length
    const goals = await goalsOfImpl(exercise, body)
    const hint = await runEngine(['proof-hint', '--state', stateFile, '--proof', exercise.id])
    const hints = Array.isArray(hint.hints) ? hint.hints : []
    const readOnlyNote = readOnlyBaseNote(resolved)
    const baseNote = hints.length === 0
      ? '这题没有课程提示。可以按「目标形态」从下面这句话想起：' + String(hint.gloss || '')
      : '课程提示（不含答案）：按「思路 → 目标形态 → 关键件」看。'
    const note = baseNote + (readOnlyNote !== '' ? ' ' + readOnlyNote : '')
    /* #357 C §4.3: hint keeps the course hints first; the verified next step is
     * folded by the client (`<details data-hint-suggestion="1">`) and never
     * written until the learner clicks 【用这一步】. No pending/metadata write. */
    const advice = await suggestFor(exercise, body, goals, '')
    const suggestion = advice.verified.length > 0 ? publicSuggestion(advice.verified[0]) : null
    return replyWithLead('goal', goalCardPayload({
      proof: exercise.id,
      stage: stageNow,
      status: 'note',
      tactics: body,
      goals,
      diagnostics: [],
      hints,
      note,
      ...(suggestion !== null ? { suggestion, hintSuggestionFolded: true } : {}),
      exercise,
    }), fromChoiceLead(exercise), flowMeta('note', stageNow, {
      source: 'hint',
      intent: 'hint',
      candidates: {
        generated: advice.generated,
        verified: advice.verified.length,
        closes: advice.verified.filter((candidate) => candidate.closes === true).length,
      },
      suggestion: suggestion !== null
        ? { offered: true, step: suggestion.step, closes: suggestion.closes === true }
        : { offered: false },
    }))
  }

  async function skipFlow(stateFile, fast, resolved) {
    if (resolved.mode === 'closed' || resolved.mode === 'skipped') {
      return currentStateReply(stateFile, '这张卡对应的证明已结束（闭合/跳过），跳过没有执行，未改动当前状态。')
    }
    const proofId = typeof fast.proofId === 'string' && fast.proofId !== '' ? fast.proofId : resolved.proofId
    if (proofId === '') return { kind: 'proof', text: NO_PROOF_TEXT, toolCall: null }
    const exercise = await exerciseOf(stateFile, proofId)
    try {
      await runEngine(['mark-proof', '--state', stateFile, '--proof', proofId, '--skipped'])
    } catch (error) {
      return currentStateReply(stateFile, `跳过没有执行（${engineErrorText(error)}）；当前状态未改动。`)
    }
    const note = resolved.mode === 'old'
      ? `已按第 ${resolved.cardStage} 步旧卡跳过这道证明题（当前第 ${resolved.currentStage} 步）；原后续分支已回退。点【继续做题】回选择题，或说「证明题」再来一道。`
      : resolved.mode === 'future'
        ? `已按保留的第 ${resolved.cardStage} 步后续分支跳过这道证明题（当前第 ${resolved.currentStage} 步）；点【继续做题】回选择题，或说「证明题」再来一道。`
        : resolved.mode === 'stale'
          ? '已跳过这张旧卡对应的证明题（不影响当前进行中的证明）。点【继续做题】回选择题，或说「证明题」再来一道。'
          : '已跳过这道证明题。点【继续做题】回选择题，或说「证明题」再来一道。'
    return reply('goal', goalCardPayload({
      proof: proofId, stage: 0, status: 'skipped', tactics: [], goals: [], diagnostics: [],
      note, exercise,
    }), '', flowMeta('note', 0, { source: 'skip' }))
  }

  async function rewindFlow(stateFile, fast, resolved) {
    if (resolved.mode === 'old') return oldRewindFlow(stateFile, fast, resolved)
    if (resolved.mode === 'closed') {
      if (resolved.liveOther !== null) {
        return currentStateReply(stateFile, `当前正在做另一道证明（\`${resolved.liveOther.proofId}\`，第 ${resolved.liveOther.stage} 步）；这张闭合卡上的撤销没有执行，未改动当前状态。请先完成/换题后再撤销闭合。`)
      }
      const lastClose = resolved.closed
      if (lastClose === null) return { kind: 'proof', text: NO_PROOF_TEXT, toolCall: null }
      if (fast.confirm === true) {
        const exercise = await exerciseOf(stateFile, lastClose.proofId)
        return confirmCardReply({
          proofId: lastClose.proofId, stage: lastClose.stage, body: lastClose.body, goals: [], exercise,
          actions: [
            { label: '回到第 0 步', tag: '回到第 0 步', action: 'proof-confirm', primary: true },
            { label: '撤销闭合', tag: '撤销闭合', action: 'proof-confirm', primary: false },
          ],
          note: `这道证明已在第 ${lastClose.stage} 步闭合。要重做这题（回到最初，第 0 步）吗？点【回到第 0 步】确认；或点【撤销闭合】只退回闭合前一步（第 ${Math.max(0, lastClose.stage - 1)} 步）。`,
        })
      }
      return reopenFlow(stateFile, {
        proofId: lastClose.proofId,
        ...(Number.isInteger(fast.stage) ? { stage: Math.max(0, Math.min(fast.stage, lastClose.stage)) } : {}),
      })
    }
    if (resolved.mode === 'skipped') {
      return currentStateReply(stateFile, '这道证明已跳过，没有可撤销的步骤；未改动当前状态。')
    }
    const before = resolved.base
    if (before === null || before.kind !== 'live') return { kind: 'proof', text: NO_PROOF_TEXT, toolCall: null }
    const body = before.body
    const proofId = resolved.proofId
    /* Live proof: natural-language 重来/重做这题 asks for confirmation when the
     * body is non-trivial (>2 steps); short bodies reset directly. */
    if (fast.confirm === true && body.length > 2) {
      const exercise = await exerciseOf(stateFile, proofId)
      const goals = exercise !== null ? await goalsOfImpl(exercise, body) : []
      return confirmCardReply({
        proofId, stage: body.length, body, goals, exercise,
        actions: [{ label: '回到第 0 步', tag: '回到第 0 步', action: 'proof-confirm', primary: true }],
        note: `要回到最初（清空当前 ${body.length} 步）吗？点【回到第 0 步】确认；或说「撤销一步」只退一步。`,
      })
    }
    const target = Number.isInteger(fast.stage)
      ? Math.max(0, Math.min(fast.stage, body.length))
      : Math.max(0, body.length - 1)
    await runEngine(['proof-rewind', '--state', stateFile, '--proof', proofId,
      '--stage', String(target)])
    const rawAfter = rawStateOf(stateFile)
    const stAfter = proofStateOf(rawAfter)
    const steps = stAfter.live !== null ? stAfter.live.body : body.slice(0, target)
    const exercise = await exerciseOf(stateFile, proofId)
    if (steps.length === 0) {
      const base = exercise !== null ? exercise : { id: proofId, title: '', source: '', template: '' }
      return reply('proof', proofCardPayload(base, {
        goals: exercise !== null ? await goalsOfImpl(exercise, []) : [], tactics: [], stage: 0,
      }), '', flowMeta('note', 0, {
        source: 'rewind',
        intent: typeof fast.intent === 'string' && fast.intent !== '' ? fast.intent : 'rewind',
      }))
    }
    return reply('goal', goalCardPayload({
      proof: proofId, stage: steps.length, status: 'open', tactics: steps,
      goals: exercise !== null ? await goalsOfImpl(exercise, steps) : [], diagnostics: [],
      note: '已回到第 ' + steps.length + ' 步（截断后重新判卷）。从这里接着写。',
      exercise,
    }), '', flowMeta('open', steps.length, {
      source: 'rewind',
      intent: typeof fast.intent === 'string' && fast.intent !== '' ? fast.intent : 'rewind',
    }))
  }

  async function handle(stateFile, fast) {
    const type = fast.type
    const isIntentCommand = typeof fast.intent === 'string' && fast.intent !== ''
    /* Explicit starts / 转证明 carry no card state: keep the original entry points. */
    if (type === 'proof-switch') {
      return nextStep(stateFile, '', typeof fast.fromQid === 'string' ? fast.fromQid : '')
    }
    if (type === 'proof-next' && fast.swap !== true) {
      return nextStep(stateFile, fast.proofId)
    }
    const rawNow = rawStateOf(stateFile)
    const resolved = resolveCardState(rawNow, cardDescriptorOf(fast))
    const mode = resolved.mode
    const settle = (out) => finalizeActionReply(stateFile, fast, resolved, out)
    /* Plain-text `换题` intent: keep the historical behavior (skip live proof, next). */
    if (type === 'proof-next' && fast.swap === true && isIntentCommand) {
      return settle(await swapProof(stateFile, fast, resolved))
    }
    /* `跳过` on an old card / another proof: marks THAT proof skipped without touching
     * the current in-flight proof (existing #324 behavior); closed/skipped/expired
     * targets never write. */
    if (type === 'proof-skip') {
      if (mode === 'stale' && resolved.reason !== 'other-proof' && resolved.reason !== 'none') {
        return settle(await currentStateReply(stateFile, '这张卡的状态已过期/已结束；跳过没有执行，未改动当前状态。'))
      }
      return settle(await skipFlow(stateFile, fast, resolved))
    }
    /* Legacy (no token) hand-typed tag whose anchor is not the current proof: do not
     * switch proofs; explain and show the current state instead (`回到证明` still works). */
    if (!resolved.token && mode === 'stale') {
      if (type === 'proof-resume') return settle(await resumeFlow(stateFile, fast, resolved))
      return settle(await staleCardReply(stateFile, fast, resolved))
    }
    if (mode === 'stale') return settle(await staleCardReply(stateFile, fast, resolved))
    if (mode === 'future') {
      if (type === 'proof-restore-future') return settle(await restoreFutureFlow(stateFile, fast, resolved))
      if (type === 'proof-hint') return settle(await hintFlow(stateFile, fast, resolved))
      if (type === 'proof-consult') return settle(await consultFlow(stateFile, fast, resolved))
      if (type === 'proof-resume') return settle(await resumeFlow(stateFile, fast, resolved))
      if (type === 'proof-skip') return settle(await skipFlow(stateFile, fast, resolved))
      if (type === 'proof-next' && fast.swap === true) return settle(await swapProof(stateFile, fast, resolved))
      if (type === 'proof-reopen') {
        return settle(await currentStateReply(stateFile,
          `这张卡是保留的第 ${resolved.cardStage} 步后续分支（当前在第 ${resolved.currentStage} 步），没有可撤销的闭合记录；当前状态未改动。`))
      }
      const note = `这张卡是保留的第 ${resolved.cardStage} 步后续分支，当前在第 ${resolved.currentStage} 步；没有直接跳到第 ${resolved.cardStage} 步，也没有${type === 'proof-step' ? '写入这一步' : '改动当前状态'}。要恢复该分支请点【恢复第 ${resolved.cardStage} 步】（当前分支会保留，可再切回）；或从当前第 ${resolved.currentStage} 步继续。`
      return settle(await currentStateReply(stateFile, note, {
        draft: type === 'proof-step' && typeof fast.body === 'string' ? fast.body : '',
        lastInput: type === 'proof-step' && typeof fast.body === 'string' ? fast.body : '',
        extraMeta: { outcome: 'note', futureCard: true, reason: 'future-card' },
      }))
    }
    if (mode === 'old') {
      if (type === 'proof-step') {
        const C = resolved.currentStage
        const S = resolved.cardStage
        try {
          await runEngine(['proof-rewind', '--state', stateFile, '--proof', resolved.proofId,
            '--stage', String(S), '--keep-future'])
        } catch (error) {
          return settle(await currentStateReply(stateFile, `没能回到第 ${S} 步（旧卡）继续（${engineErrorText(error)}）；当前状态未改动。`))
        }
        const result = await stepFlow(stateFile, fast)
        const closedNow = result !== null && typeof result === 'object'
          && result.payload !== null && typeof result.payload === 'object'
          && (result.payload.status === 'closed' || result.payload.status === 'skipped')
        /* Recompute after the step: if the new body reproduces the displaced branch
         * exactly (C === S+1 and the same step), the engine drops `proof_future` as
         * sameBody — the note must then say 已回退（未保留）, not 已保留. */
        const futureAfter = futureInfoOf(rawStateOf(stateFile))
        const preserved = futureAfter !== null && futureAfter.stage === C && !closedNow
        const notePrefix = `已回到第 ${S} 步（旧卡）继续；` + (preserved
          ? `原第 ${S + 1}–${C} 步（共 ${C - S} 步）已保留为可恢复的后续分支（第 ${C} 步）。`
          : `原第 ${S + 1}–${C} 步（共 ${C - S} 步）已回退（未保留）。`)
        annotateCardReply(result, { notePrefix, meta: { rewoundFrom: C } })
        return settle(result)
      }
      if (type === 'proof-rewind') return settle(await rewindFlow(stateFile, fast, resolved))
      if (type === 'proof-hint') return settle(await hintFlow(stateFile, fast, resolved))
      if (type === 'proof-consult') return settle(await consultFlow(stateFile, fast, resolved))
      if (type === 'proof-resume') return settle(await resumeFlow(stateFile, fast, resolved))
      if (type === 'proof-skip') return settle(await skipFlow(stateFile, fast, resolved))
      if (type === 'proof-next' && fast.swap === true) return settle(await swapProof(stateFile, fast, resolved))
      if (type === 'proof-reopen') {
        return settle(await currentStateReply(stateFile,
          `这张卡是第 ${resolved.cardStage} 步的旧卡（当前最新第 ${resolved.currentStage} 步），没有可撤销的闭合记录；当前状态未改动。`))
      }
      if (type === 'proof-restore-future') {
        return settle(await currentStateReply(stateFile,
          `这张卡（第 ${resolved.cardStage} 步）已不是当前卡（当前第 ${resolved.currentStage} 步）；没有按旧卡恢复保留分支，当前状态未改动。请点当前卡上的【恢复第 N 步】。`))
      }
      return settle(await currentStateReply(stateFile, '这张旧卡的动作没有执行，当前状态未改动。'))
    }
    if (mode === 'closed') {
      const closed = resolved.closed
      if (type === 'proof-step') {
        /* Old open card at the closed stage / hand-written submit on a closed proof:
         * never write; explain and point at the closed card. */
        const closedReply = await closedProofReply(stateFile, resolved.proofId)
        annotateCardReply(closedReply, {
          notePrefix: closed !== null && resolved.cardStage !== null && resolved.cardStage !== closed.stage
            ? `这张卡是第 ${resolved.cardStage} 步；证明已在第 ${closed.stage} 步闭合，提交没有执行（未改动状态）。`
            : '证明已闭合，提交没有执行（未改动状态）。',
        })
        return settle(closedReply)
      }
      if (type === 'proof-hint') return settle(await hintFlow(stateFile, fast, resolved))
      if (type === 'proof-consult') return settle(await consultFlow(stateFile, fast, resolved))
      if (type === 'proof-resume') return settle(await resumeFlow(stateFile, fast, resolved))
      if (type === 'proof-skip') {
        return settle(await currentStateReply(stateFile, '这道证明已闭合，跳过没有执行（未改动状态）；可用【撤销闭合】重新打开，或【换题】/【继续做题】。'))
      }
      if (type === 'proof-next' && fast.swap === true) {
        if (resolved.liveOther !== null) {
          return settle(await currentStateReply(stateFile,
            `当前正在做另一道证明（第 ${resolved.liveOther.stage} 步）；这张已闭合旧卡上的【换题】没有执行，未改动当前状态。`))
        }
        return settle(await swapProof(stateFile, fast, resolved))
      }
      if (type === 'proof-rewind' || type === 'proof-reopen') return settle(await rewindFlow(stateFile, fast, resolved))
      if (type === 'proof-restore-future') {
        return settle(await currentStateReply(stateFile, '证明已闭合，没有在飞分支可恢复保留后续；当前状态未改动。'))
      }
      return settle(await currentStateReply(stateFile, '这张闭合卡的动作没有执行，当前状态未改动。'))
    }
    if (mode === 'skipped') {
      if (type === 'proof-next' && fast.swap === true) return settle(await swapProof(stateFile, fast, resolved))
      if (type === 'proof-skip') return settle(await skipFlow(stateFile, fast, resolved))
      if (type === 'proof-resume') return settle(await resumeFlow(stateFile, fast, resolved))
      return settle(await currentStateReply(stateFile, '这道证明已跳过，没有剩余步骤；没有执行该动作，未改动当前状态。可以点【换题】再来一道，或从当前进度继续。'))
    }
    /* mode === 'current' (live current, or legacy tag whose anchor is the current proof). */
    if (type === 'proof-step') return settle(await stepFlow(stateFile, fast))
    if (type === 'proof-hint') return settle(await hintFlow(stateFile, fast, resolved))
    if (type === 'proof-consult') return settle(await consultFlow(stateFile, fast, resolved))
    if (type === 'proof-rewind') return settle(await rewindFlow(stateFile, fast, resolved))
    if (type === 'proof-reopen') return settle(await reopenFlow(stateFile, fast))
    if (type === 'proof-resume') return settle(await resumeFlow(stateFile, fast, resolved))
    if (type === 'proof-restore-future') return settle(await restoreFutureFlow(stateFile, fast, resolved))
    if (type === 'proof-skip') return settle(await skipFlow(stateFile, fast, resolved))
    if (type === 'proof-next' && fast.swap === true) return settle(await swapProof(stateFile, fast, resolved))
    return settle(await currentStateReply(stateFile, '这个证明卡动作没有执行，当前状态未改动。'))
  }

  /** Card/short text for a `next`-issued proof (used by the generic next flows). */
  async function cardFromStep(stateFile, step) {
    const exercise = step.exercise || {}
    const body = Array.isArray(step.body) ? step.body.map((item) => String(item)) : []
    const stage = Number.isInteger(step.stage) ? step.stage : 0
    const goals = await goalsOfImpl(exercise, body)
    const lead = fromChoiceLead(exercise)
    const derived = exercise !== null && typeof exercise === 'object' && exercise.derived === true
    const meta = derived
      ? { outcome: stage > 0 ? 'open' : 'note', stage, source: 'interleave', derived: true,
        from: exercise.fromChoice, theorem: exercise.theorem }
      : null
    if (stage > 0) {
      return replyWithLead('goal', goalCardPayload({
        proof: exercise.id, stage, status: 'open', tactics: body, goals, diagnostics: [],
        note: '接着上次的进度继续；写下一步，点【提交】。',
        exercise: step.exercise,
      }), lead, meta)
    }
    return replyWithLead('proof', proofCardPayload(exercise, { goals, tactics: body, stage }), lead, meta)
  }

  /** Plain-text rendering for the legacy non-card mode. */
  function textOf(step) {
    const exercise = step.exercise || {}
    const lines = []
    const lead = fromChoiceLead(exercise)
    if (lead !== '') lines.push(lead, '')
    lines.push('证明题 · ' + String(exercise.id || ''))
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
