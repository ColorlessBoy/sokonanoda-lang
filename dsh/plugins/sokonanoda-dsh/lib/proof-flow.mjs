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
  'proof-step', 'proof-hint', 'proof-skip', 'proof-next', 'proof-rewind',
])

const TAG_RE = /^\s*>\s*([A-Za-z0-9][A-Za-z0-9._/-]*)\s*·\s*(提交这一步|提示|跳过|换题|撤销一步|回到第\s*(\d+)\s*步)\s*(?:\n([\s\S]*))?$/
const PROOF_START_RE = /^\s*(?:(?:给|帮)我)?\s*(?:出|来|给|要|看)?\s*(?:一?道|个)?\s*(?:证明题|证明练习|proof)\s*(?:([A-Za-z0-9][A-Za-z0-9._/-]*))?\s*[!！。.~～?？]*\s*$/i
const GRADE_TIMEOUT_MS = 25_000
const QUERY_TIMEOUT_MS = 10_000
const TRANSLATE_TIMEOUT_MS = 22_000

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
    return { type: 'proof-rewind', proofId: action.proofId, stage: action.stage }
  }
  const start = PROOF_START_RE.exec(typeof text === 'string' ? text : '')
  if (start !== null) {
    return { type: 'proof-next', proofId: typeof start[1] === 'string' ? start[1] : '', explicit: true }
  }
  return null
}

/* --------------------------------------------------------------- card text */

const STATEMENT_ASK = '在下面写下这一步想做什么（中文或一条 tactic 都行），点【提交这一步】内核判完回目标卡；点【提示】看课程提示。'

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
      'tactic：intro / exact / apply / constructor / have / cases / rw / rfl / sorry',
      '库：lib.Set 的 ∈ ⊆ ∪ ∩ \\ ᶜ、Set.ext；Classical.byContradiction / Classical.em 可用',
    ],
    ask: STATEMENT_ASK,
  }
}

export function goalCardPayload({ proof, stage, status, tactics, goals, diagnostics, note, hints, draft, available }) {
  const payload = {
    coach: true,
    problem: proof,
    stage: Number.isInteger(stage) && stage >= 0 ? stage : 0,
    status: typeof status === 'string' ? status : 'open',
    tactics: Array.isArray(tactics) ? tactics : [],
    goals: Array.isArray(goals) ? goals : [],
    diagnostics: Array.isArray(diagnostics) ? diagnostics : [],
  }
  if (typeof note === 'string' && note !== '') payload.note = note
  if (Array.isArray(hints) && hints.length > 0) payload.hints = hints
  if (typeof draft === 'string' && draft !== '') payload.draft = draft
  if (Array.isArray(available) && available.length > 0) payload.available = available
  return payload
}

/* --------------------------------------------------------- kernel channel */

/** One proof file: template header + accepted steps + a trailing `sorry`. */
export function composeProofFile(template, steps) {
  const lines = String(template ?? '').split('\n')
  const byIndex = lines.findIndex((line) => line.includes(':= by'))
  if (byIndex < 0) return null
  const header = lines.slice(0, byIndex + 1)
  const body = []
  for (const step of Array.isArray(steps) ? steps : []) {
    const text = String(step ?? '')
    for (const line of text.split('\n')) body.push(line)
  }
  return [...header, ...body, '  sorry'].join('\n') + '\n'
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

/**
 * Build the proof flow bound to one quiz service.
 * @param deps - `{repoRoot, runEngine, readState, cardToolCall, getTranslator, log}`.
 *   `runEngine(args)` runs one engine command through the service transport
 *   (local or backend) and returns its parsed JSON; `readState(file)` reads the
 *   raw engine state file; `cardToolCall(kind, payload)` builds the
 *   `learn_card` tool call; `getTranslator()` returns the host-injected
 *   streaming translator (or null).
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

  function writeProofFile(dir, exercise, steps) {
    const text = composeProofFile(exercise.template, steps)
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

  /** Remaining goals at the trailing `sorry` of the current body. */
  async function goalsOf(exercise, steps) {
    const dir = tmpDir()
    try {
      const file = writeProofFile(dir, exercise, steps)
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
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch (error) { /* temp only */ }
    }
  }

  /** Engine resume/issue of one proof (optionally pinned to an id). */
  async function issue(stateFile, proofId) {
    const args = ['proof-next', '--state', stateFile]
    if (typeof proofId === 'string' && proofId !== '') args.push('--id', proofId)
    const step = await runEngine(args)
    if (step === null || typeof step !== 'object' || step.kind !== 'proof') return null
    return {
      exercise: step.exercise,
      body: Array.isArray(step.body) ? step.body.map((item) => String(item)) : [],
      stage: Number.isInteger(step.stage) ? step.stage : 0,
      decision: step.decision || {},
    }
  }

  const NO_PROOF_TEXT = '现在没有进行中的证明题。说「证明题」来一道，或「开始做题」继续选择题。'

  /* ------------------------------------------------------------- actions */

  async function nextStep(stateFile, proofId) {
    const issued = await issue(stateFile, proofId)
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
        note: '接着上次的进度继续；在卡片里写下一步，点【提交这一步】。',
      }))
    }
    return reply('proof', proofCardPayload(issued.exercise, {
      goals, tactics: issued.body, stage: issued.stage,
    }))
  }

  function buildTranslatePrompt(exercise, body, goals, instruction) {
    const system = [
      '你是 sokonanoda（Lean 4 教学子集）的 tactic 翻译器。',
      '只输出一个 JSON 对象，形如 {"step":"<要追加的 tactic 块>","note":"<一句话>"}，不要解释、不要 Markdown 围栏、不要工具调用。',
      '规则：',
      '1) 只**追加**一步：已有步骤一个字都不要改写/删除；step 会拼在当前证明体后面（再补 sorry 判卷）。',
      '2) 允许 2 空格缩进与 `·` 分目标；按「当前第一个未完成目标」推进。',
      '3) 只能用这些 tactic：intro / exact / apply / assumption / constructor / have / cases / · / sorry / rfl / rw，',
      '   以及库引理（lib.Set 的 ∈ ⊆ ∪ ∩ \\ ᶜ、Set.ext）与 Classical.byContradiction / Classical.em（已提供）。',
      '4) 已知限制：`cases ... with` 不能作为 by 块最后一步（需要时改用 Or.elim 项，或放进 have）。',
      '4b) **显式 binder 的引理必须写全实参**（本子集的 `apply` 不能由目标反解显式参数，见 issue #303）：',
      '    反证写 `apply Classical.byContradiction (∃ (x : α), P x)`（把当前目标原样贴上）；',
      '    矛盾消去写 `exact False.elim <目标命题> h`；`Or.elim` 的动机位也写全。',
      '    学习者只说「反证」「apply byContradiction」时，也必须补上这个实参。',
      '5) 如果学习者这句话不是一个可执行的证明步骤（求提示/聊天/退出/问题），step 返回空字符串，并在 note 里说明原因。',
    ].join('\n')
    const goalText = goals.length === 0
      ? '（没有剩余目标）'
      : goals.map((goal, index) => {
        const hyps = goal.binders.map((binder) => binder.name + ' : ' + binder.ty).join('\n')
        return (goals.length > 1 ? '目标 ' + (index + 1) + '/' + goals.length + '\n' : '')
          + (hyps !== '' ? hyps + '\n' : '') + '⊢ ' + goal.goal
      }).join('\n\n')
    const user = [
      '题目（声明）：', statementOf(exercise.template), '',
      '当前证明体（已接受的步骤，按顺序）：', body.length > 0 ? body.join('\n') : '（空）', '',
      '剩余目标：', goalText, '',
      '学习者这一步：', instruction,
    ].join('\n')
    return { system, user }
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
        note: '先在卡片的输入框写下这一步，再点【提交这一步】。',
      }))
    }
    const goals = await goalsOf(exercise, body)
    const translator = getTranslator()
    if (typeof translator !== 'function') {
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage: stageNow, status: 'note', tactics: body, goals,
        diagnostics: [], draft: instruction,
        note: '翻译器不可用（host 没注入），这一步没有判分、也没有改状态。可以改用一条 tactic 试试。',
      }))
    }
    const prompt = buildTranslatePrompt(exercise, body, goals, instruction)
    let raw = ''
    try {
      raw = await translator({
        provider: fast.proofRoute?.provider,
        model: fast.proofRoute?.model,
        sessionId: typeof fast.proofSessionId === 'string' ? fast.proofSessionId : undefined,
        purpose: 'proof-translate',
        timeoutMs: TRANSLATE_TIMEOUT_MS,
        system: prompt.system,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt.user }] }],
      })
    } catch (error) {
      log(`proof-translate-error id=${exercise.id} ${String((error && error.message) || error)}`)
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage: stageNow, status: 'note', tactics: body, goals,
        diagnostics: [], draft: instruction,
        note: '这一步没翻成 tactic（翻译超时/不可用）：没有判分、也没有改状态。换个说法再提交。',
      }))
    }
    const translated = parseTranslation(raw)
    if (translated === null) {
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage: stageNow, status: 'note', tactics: body, goals,
        diagnostics: [], draft: instruction,
        note: '这一步没翻成合法 JSON 步骤：没有判分、也没有改状态。换个说法再提交。',
      }))
    }
    if (translated.step === '') {
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage: stageNow, status: 'note', tactics: body, goals,
        diagnostics: [], draft: instruction,
        note: translated.note !== '' ? translated.note : '这一步没翻成可执行的 tactic：没有判分、也没有改状态。',
      }))
    }
    const candidate = [...body, translated.step]
    if (candidate.join('\n') === body.join('\n')) {
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage: stageNow, status: 'note', tactics: body, goals,
        diagnostics: [], draft: instruction,
        note: '这一步和当前证明体一样：不落账、不涨阶段。',
      }))
    }
    const graded = await gradeBody(exercise, candidate)
    if (graded.diagnostics.length > 0) {
      return reply('goal', goalCardPayload({
        proof: exercise.id, stage: stageNow, status: 'rejected', tactics: body, goals,
        diagnostics: graded.diagnostics.slice(0, 3), draft: instruction,
        note: '内核不接受这一步，证明体保持在上一步。改一下再提交。',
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
        note: '证明闭合！换题继续，或「开始做题」回选择题。',
      }))
    }
    return reply('goal', goalCardPayload({
      proof: exercise.id, stage: candidate.length, status: 'open', tactics: candidate,
      goals: await goalsOf(exercise, candidate), diagnostics: [],
      note: translated.note,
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
    }))
  }

  async function skipFlow(stateFile, fast) {
    const state = typeof deps.readState === 'function' ? deps.readState(stateFile) : null
    const proofId = typeof fast.proofId === 'string' && fast.proofId !== ''
      ? fast.proofId
      : (state && typeof state.issued_proof === 'string' ? state.issued_proof : '')
    if (proofId === '') return { kind: 'proof', text: NO_PROOF_TEXT, toolCall: null }
    await runEngine(['mark-proof', '--state', stateFile, '--proof', proofId, '--skipped'])
    return reply('goal', goalCardPayload({
      proof: proofId, stage: 0, status: 'skipped', tactics: [], goals: [], diagnostics: [],
      note: '已跳过这道证明题。说「证明题」再来一道，或「开始做题」继续选择题。',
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
    }))
  }

  async function handle(stateFile, fast) {
    if (fast.type === 'proof-step') return stepFlow(stateFile, fast)
    if (fast.type === 'proof-hint') return hintFlow(stateFile, fast)
    if (fast.type === 'proof-skip') return skipFlow(stateFile, fast)
    if (fast.type === 'proof-rewind') return rewindFlow(stateFile, fast)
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
        note: '接着上次的进度继续；写下一步，点【提交这一步】。',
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
