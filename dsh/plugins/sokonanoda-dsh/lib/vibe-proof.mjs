/**
 * vibe proof host service: turn a learner's natural-language proof steps into
 * sokonanoda tactics, grade them with the real kernel, and answer with a
 * display-only card. Runs inside the `llm/stream` fast path, so a turn produces
 * no tool call and no workspace write: the chat only gains one card.
 *
 * Contract: the translation never decides anything. `scripts/soko grade` /
 * `query state` are the only judges; a failed translation produces a `rejected`
 * card, never a silent edit.
 *
 * State lives under `<dataDir>/vibe/<sessionId>/` (never in the workspace):
 *   problem.json                     {id, stage, status, created}
 *   current.sokonanoda               working file (header + body with sorry)
 *   stages/stage-<n>.sokonanoda      every kernel-accepted state (0 = statement)
 *   index.json                       [{stage, status, tactics, at}]
 *   done.json                        {solved: [id], skipped: [id]}
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { runSoko as defaultRunSoko } from './soko-run.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_BANK = path.join(HERE, '..', 'data', 'vibe-proof-problems.json')
/** Derived bytes of the course bank, relative to the repository root. */
const COURSE_BANK = ['courses', 'set-theory', 'knowledge', 'data', 'proof-exercises.json']
const TRANSLATE_TIMEOUT_MS = 20000

const TACTIC_LINES = [
  'intro x',
  'exact h',
  'apply Set.ext',
  'constructor',
  'have h : T := t',
  'cases h with',
  '· tactic',
  'sorry',
]

/* --------------------------------------------------------------- card text */

/** One `learn-card` fence: the whole assistant reply of a vibe turn. */
export function learnCardFence(kind, payload) {
  return '```learn-card\n' + JSON.stringify({ kind, payload }) + '\n```'
}

const STATEMENT_ASK = '用中文说这一步想做什么；我翻成 tactic 落进后台文件，内核判完回目标卡。想回某阶段点右上角 ⌖。'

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

/** Kernel goal → the card payload shape (runs kept for source-notation colors). */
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

export function proofCardPayload(exercise, goals) {
  return {
    coach: true,
    autoTag: true,
    id: exercise.id,
    source: exercise.source,
    title: exercise.title,
    gloss: exercise.gloss,
    statement: exercise.statement,
    goals,
    available: [
      'tactic：intro / exact / apply / constructor / have / cases',
      '库：lib.Set 的 ∈ ⊆ ∪ ∩ \\ ᶜ，以及 Set.ext',
    ],
    ask: STATEMENT_ASK,
  }
}

export function goalCardPayload({ problem, stage, status, tactics, goals, diagnostics, note }) {
  const payload = {
    coach: true,
    problem,
    stage,
    status,
    tactics,
    goals,
    diagnostics,
  }
  if (status === 'open') payload.autoTag = true
  if (typeof note === 'string' && note !== '') payload.note = note
  return payload
}

/* ------------------------------------------------------------ message parse */

/**
 * Read the composer tag block: `> proof.p05-union-absorb · 阶段 2` / `> proof.p05-union-absorb · 题面`.
 * Returns the anchor plus the remaining instruction text.
 */
export function parseTag(text) {
  const value = typeof text === 'string' ? text : ''
  const match = /^>\s*([A-Za-z0-9._-]+)\s*·\s*(题面|阶段\s*(\d+))\s*$/m.exec(value)
  if (match === null) return null
  const problem = match[1]
  const stage = match[2] === '题面' ? 0 : Number(match[3])
  if (!Number.isInteger(stage) || stage < 0) return null
  const rest = value.replace(match[0], '').trim()
  return { problem, stage, rest }
}

const NON_STEP = /^(进度|地图|不懂|讲讲|讲解|为什么|怎么|什么是|什么是|解释)/
const START = /^(证明题|出(一道)?证明题|来(一道)?证明题|换(一道)?证明题|出一道?证明)$/
const NEXT = /^(下一题|下一道|换一题|换一道|再来一题)$/
const SKIP = /^(跳过(这道)?(证明题)?|不做了?|退出|算了)$/

/**
 * Decide what a user message means for the vibe track.
 * @param text - raw user text.
 * @param active - whether this session has an unfinished proof.
 * @returns `{kind:'start'|'next'|'skip'|'step'|'tag', tag?, body}` or null.
 */
export function classifyVibe(text, active) {
  const value = typeof text === 'string' ? text.trim() : ''
  if (value === '') return null
  if (START.test(value)) return { kind: 'start', body: value }
  const tag = parseTag(value)
  if (tag !== null) {
    /* A tag only anchors a proof that is already in flight; without one the
     * message belongs to the ordinary quiz/model path. */
    return active === true ? { kind: 'tag', tag, body: tag.rest } : null
  }
  if (active !== true) return null
  if (NEXT.test(value)) return { kind: 'next', body: value }
  if (SKIP.test(value)) return { kind: 'skip', body: value }
  if (value.startsWith('/') || NON_STEP.test(value)) return null
  return { kind: 'step', body: value }
}

/* --------------------------------------------------------- proof file split */

/** Header (imports + declaration up to `:= by`) and body lines of one proof. */
export function splitProof(source) {
  const lines = String(source).split('\n')
  const byIndex = lines.findIndex((line) => line.includes(':= by'))
  if (byIndex < 0) return null
  return { header: lines.slice(0, byIndex + 1), body: lines.slice(byIndex + 1) }
}

export function composeProof(header, body) {
  const lines = String(body).split('\n').map((line) => (/^\s*$/.test(line) ? '' : line))
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return [...header, ...lines].join('\n') + '\n'
}

/** Declaration statement (imports dropped, `:= by` dropped) from a template. */
/** Declaration name from the statement's first line (`theorem foo` → `foo`). */
export function declNameOf(statement) {
  const match = /^(?:theorem|def|lemma|example)\s+([^\s(:]+)/m.exec(String(statement ?? ''))
  return match === null ? '' : match[1]
}

export function statementOf(source) {
  const lines = String(source).split('\n')
  const start = lines.findIndex((line) => /^(theorem|def|lemma|example)\b/.test(line))
  if (start < 0) return ''
  const kept = []
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index]
    kept.push(line)
    if (line.includes(':= by')) break
  }
  return kept.join('\n').replace(/\s*:=\s*by\s*$/, '').trim()
}

/** Tactic text of a proof body (comments/blank/sorry dropped, bullets kept). */
export function tacticsOf(source) {
  const split = splitProof(source)
  if (split === null) return []
  const tactics = []
  for (const raw of split.body) {
    const line = raw.trim()
    if (line === '' || line.startsWith('--')) continue
    if (/^·?\s*sorry$/.test(line)) continue
    tactics.push(line)
  }
  return tactics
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

/* -------------------------------------------------------------- bank access */

export function loadBank(file = DEFAULT_BANK) {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  const exercises = Array.isArray(parsed.exercises) ? parsed.exercises : []
  return exercises
    .filter((exercise) => exercise !== null && typeof exercise === 'object' && typeof exercise.id === 'string')
    .map((exercise) => ({
      ...exercise,
      statement: statementOf(exercise.template ?? ''),
    }))
}

/** Path of the generated course bank (single source of truth) under a repo root. */
export function courseBankPath(repoRoot) {
  return path.join(String(repoRoot ?? '.'), ...COURSE_BANK)
}

/**
 * Merge the curated featured list with the generated course bank.
 * The curated eight keep their `proof.p0x` ids (so existing solved/skipped
 * progress stays valid) and win over the generated exercise with the same
 * declaration name in the same chapter.
 */
export function mergeBanks(featured, generated) {
  const keyOf = (exercise) => declNameOf(exercise.statement) + '|' + String(exercise.chapter ?? '')
  const curated = new Set(featured.map(keyOf))
  return [...featured, ...generated.filter((exercise) => !curated.has(keyOf(exercise)))]
}

/**
 * The bank the proof track serves: the generated course bank when the
 * repository ships one, else the packaged curated eight (standalone plugin).
 */
export function loadDefaultBank(repoRoot) {
  const featured = loadBank(DEFAULT_BANK)
  const generated = courseBankPath(repoRoot)
  if (!fs.existsSync(generated)) return featured
  return mergeBanks(featured, loadBank(generated))
}

/** First unsolved problem by difficulty, then by bank order. */
export function pickProblem(bank, done = {}) {
  const solved = done.solved ?? []
  const skipped = done.skipped ?? []
  const open = bank.filter((exercise) => !solved.includes(exercise.id))
  const pool = open.length > 0 ? open : bank
  const fresh = pool.filter((exercise) => !skipped.includes(exercise.id))
  const ordered = (fresh.length > 0 ? fresh : pool).slice().sort((left, right) => {
    const a = Number(left.difficulty ?? 2)
    const b = Number(right.difficulty ?? 2)
    return a - b
  })
  return ordered[0] ?? null
}

/* ------------------------------------------------------------ the service */

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    return fallback
  }
}

function writeFileAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, text)
  fs.renameSync(tmp, file)
}

function safeSession(sessionId) {
  return String(sessionId ?? 'unknown').replace(/[^A-Za-z0-9_-]/g, '_')
}

/**
 * Create the per-session vibe service.
 * @param options - `{dataDir, repoRoot, sokoPath, sessionId, runSoko?, llmStream?, log?}`.
 * @returns the service with `maybeHandle`, `start`, `step`, `rewind`, `skip`.
 */
export function createVibeProof(options = {}) {
  const dataDir = typeof options.dataDir === 'string' && options.dataDir !== ''
    ? options.dataDir
    : path.join(process.env.HOME ?? '.', '.dsh', 'state', 'sokonanoda-dsh')
  const repoRoot = typeof options.repoRoot === 'string' && options.repoRoot !== '' ? options.repoRoot : process.cwd()
  const sokoPath = typeof options.sokoPath === 'string' && options.sokoPath !== ''
    ? options.sokoPath
    : path.join(repoRoot, 'scripts', 'soko')
  const courseRoot = path.join(repoRoot, 'courses', 'set-theory')
  const sessionId = typeof options.sessionId === 'string' ? options.sessionId : 'unknown'
  const dir = path.join(dataDir, 'vibe', safeSession(sessionId))
  const runSoko = typeof options.runSoko === 'function'
    ? options.runSoko
    : (args, runOptions) => defaultRunSoko(sokoPath, args, runOptions)
  const llmStream = typeof options.llmStream === 'function' ? options.llmStream : null
  const log = typeof options.log === 'function' ? options.log : () => {}

  let bankCache = null
  const bank = () => {
    if (bankCache === null) {
      bankCache = typeof options.bankPath === 'string' && options.bankPath !== ''
        ? loadBank(options.bankPath)
        : loadDefaultBank(repoRoot)
    }
    return bankCache
  }

  const stateFile = () => path.join(dir, 'problem.json')
  const currentFile = () => path.join(dir, 'current.sokonanoda')
  const indexFile = () => path.join(dir, 'index.json')
  const doneFile = () => path.join(dir, 'done.json')
  const stageFile = (stage) => path.join(dir, 'stages', `stage-${stage}.sokonanoda`)

  const loadState = () => {
    const state = readJson(stateFile(), null)
    if (state === null || typeof state !== 'object' || typeof state.id !== 'string') return null
    return { stage: Number.isInteger(state.stage) ? state.stage : 0, status: state.status ?? 'open', ...state }
  }
  const loadIndex = () => {
    const index = readJson(indexFile(), [])
    return Array.isArray(index) ? index.filter((entry) => entry !== null && typeof entry === 'object') : []
  }
  const loadDone = () => {
    const done = readJson(doneFile(), {})
    return {
      solved: Array.isArray(done.solved) ? done.solved : [],
      skipped: Array.isArray(done.skipped) ? done.skipped : [],
    }
  }
  const saveDone = (done) => writeFileAtomic(doneFile(), JSON.stringify(done, null, 1))

  const grade = async (file) => {
    const result = await runSoko(['grade', '--root', courseRoot, file, '--json'], { cwd: repoRoot, timeoutMs: 20000 })
    return { ...verdictOf(parseGradeEvents(result.stdout)), ok: result.ok, timedOut: result.timedOut }
  }

  const goalsAt = async (file) => {
    let source
    try { source = fs.readFileSync(file, 'utf8') } catch (error) { return [] }
    const lines = source.split('\n')
    const hits = []
    for (let index = 0; index < lines.length; index += 1) {
      const match = /\bsorry\b/.exec(lines[index])
      if (match !== null) hits.push([index + 1, match.index + match[0].length])
    }
    if (hits.length === 0) return []
    const seen = new Set()
    const goals = []
    for (const [line, col] of hits) {
      const result = await runSoko(['query', 'state', '--file', file, '--root', courseRoot,
        '--line', String(line), '--col', String(col)], { cwd: repoRoot, timeoutMs: 8000 })
      const parsed = readJsonText(result.stdout)
      if (parsed === null || parsed.ok !== true) continue
      for (const goal of parsed.data?.goals ?? []) {
        const slim = slimGoal(goal)
        const key = slim.goal + '|' + slim.binders.map((binder) => binder.name + ':' + binder.ty).join(',')
        if (seen.has(key)) continue
        seen.add(key)
        goals.push(slim)
      }
    }
    return goals
  }

  const restore = (stage) => {
    try { return fs.readFileSync(stageFile(stage), 'utf8') } catch (error) { return null }
  }

  const recordStage = (stage, text, status, tactics) => {
    writeFileAtomic(stageFile(stage), text)
    const index = loadIndex().filter((entry) => Number(entry.stage) <= stage)
    index.push({ stage, status, tactics, at: new Date().toISOString() })
    writeFileAtomic(indexFile(), JSON.stringify(index, null, 1))
  }

  const start = async () => {
    const exercise = pickProblem(bank(), loadDone())
    if (exercise === null) return '题库里还没有证明题。'
    writeFileAtomic(currentFile(), exercise.template)
    writeFileAtomic(stateFile(), JSON.stringify({
      id: exercise.id, stage: 0, status: 'open', created: new Date().toISOString(),
    }, null, 1))
    recordStage(0, exercise.template, 'open', [])
    const goals = await goalsAt(currentFile())
    log('vibe-start', { id: exercise.id, goals: goals.length })
    return learnCardFence('proof', proofCardPayload(exercise, goals))
  }

  const finishCurrent = async (exercise, bodySource, status, tactics) => {
    const state = loadState()
    const stage = (state?.stage ?? 0) + 1
    writeFileAtomic(currentFile(), bodySource)
    recordStage(stage, bodySource, status, tactics)
    writeFileAtomic(stateFile(), JSON.stringify({
      id: exercise.id, stage, status, created: state?.created ?? new Date().toISOString(),
    }, null, 1))
    const done = loadDone()
    if (status === 'closed' && !done.solved.includes(exercise.id)) {
      done.solved.push(exercise.id)
      saveDone(done)
    }
    return stage
  }

  const translate = async ({ exercise, header, body, goals, instruction, provider, model, signal }) => {
    if (llmStream === null) throw new Error('translation-unavailable')
    const goalText = goals.length === 0
      ? '（没有剩余目标）'
      : goals.map((goal, index) => {
        const hyps = goal.binders.map((binder) => binder.name + ' : ' + binder.ty).join('\n')
        return (goals.length > 1 ? `目标 ${index + 1}/${goals.length}\n` : '') + (hyps !== '' ? hyps + '\n' : '') + '⊢ ' + goal.goal
      }).join('\n\n')
    const system = [
      '你是 sokonanoda（Lean 4 教学子集）的 tactic 翻译器。',
      '只输出一个 JSON 对象，形如 {"body":"<完整证明体>","note":"<一句话>"}，不要解释、不要 Markdown 围栏、不要工具调用。',
      'body 是 `:= by` 之后到文件结尾的全部内容（含缩进，2 空格一级），必须：',
      '1) 保留学习者已经落下的步骤，只补/改这一步；',
      '2) 未完成的分支写 `sorry`（可以多个），不要写 `:=`、不要写 import/theorem；',
      '3) 只能用这些 tactic：intro / exact / apply / assumption / constructor / have / cases / · / sorry / rfl，以及点名引理；',
      '4) 已知限制：`cases ... with` 不能作为 by 块最后一步（需要时改用 Or.elim 项，或放在 have 里）；',
      "5) `h : A ⊆ B` 不能直接 `h x`（隐式参数补不出来）：先 λ 绑定或 `have h' : ∀ (y : α), A y → B y := h`；",
      '6) Or.inl/Or.inr 在 expected type 不明确时用 `@Or.inl (A x) (B x) h` 或 `apply Or.inl` 再 exact。',
      '如果学习者这句话不是一个可翻译的证明步骤，就原样返回当前 body，并在 note 里说明。',
    ].join('\n')
    const user = [
      '题目（声明）：',
      exercise.statement,
      '',
      '当前证明体（:= by 之后）：',
      body,
      '',
      '剩余目标：',
      goalText,
      '',
      '学习者这一步：',
      instruction,
    ].join('\n')
    const signals = [AbortSignal.timeout(TRANSLATE_TIMEOUT_MS)]
    if (signal !== null && typeof signal === 'object' && typeof signal.aborted === 'boolean') signals.push(signal)
    const composed = signals.length === 1 ? signals[0] : AbortSignal.any(signals)
    const options = {
      provider,
      model,
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
      temperature: 0,
      sessionId,
      purpose: 'vibe-proof-translate',
      signal: composed,
    }
    let text = ''
    for await (const chunk of llmStream(options)) {
      if (chunk !== null && typeof chunk === 'object' && chunk.type === 'text-delta' && typeof chunk.text === 'string') {
        text += chunk.text
      }
    }
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    let parsed
    try { parsed = JSON.parse(text.slice(start, end + 1)) } catch (error) { return null }
    if (parsed === null || typeof parsed !== 'object' || typeof parsed.body !== 'string') return null
    if (/^\s*(import|theorem|def|lemma|example)\b/m.test(parsed.body) || parsed.body.includes(':=')) return null
    return { body: parsed.body, note: typeof parsed.note === 'string' ? parsed.note : '' }
  }

  const step = async (text, { provider, model, signal }) => {
    const state = loadState()
    if (state === null) return null
    const exercise = bank().find((entry) => entry.id === state.id)
    if (exercise === undefined) return null
    let current
    try { current = fs.readFileSync(currentFile(), 'utf8') } catch (error) { return null }
    const split = splitProof(current)
    if (split === null) return null
    const goals = await goalsAt(currentFile())
    const tacticLines = tacticsOf(current)
    let translated = null
    try {
      translated = await translate({
        exercise, header: split.header, body: split.body.join('\n'), goals,
        instruction: text, provider, model, signal,
      })
    } catch (error) {
      translated = null
    }
    if (translated === null) {
      log('vibe-translate-failed', { id: exercise.id, stage: state.stage })
      return learnCardFence('goal', goalCardPayload({
        problem: exercise.id,
        stage: state.stage,
        status: 'rejected',
        tactics: tacticLines,
        goals,
        diagnostics: [{ code: 'vibe-translate-failed', line: 0, message: '这一步我没翻成合法 tactic（模型没有给出 JSON 证明体）。换个说法，或点 tag 回到某个阶段。' }],
      }))
    }
    const candidate = composeProof(split.header, translated.body)
    writeFileAtomic(currentFile(), candidate)
    const graded = await grade(currentFile())
    if (graded.diagnostics.length > 0) {
      const lastGood = restore(state.stage)
      if (lastGood !== null) writeFileAtomic(currentFile(), lastGood)
      log('vibe-rejected', { id: exercise.id, stage: state.stage, code: graded.diagnostics[0]?.code })
      return learnCardFence('goal', goalCardPayload({
        problem: exercise.id,
        stage: state.stage,
        status: 'rejected',
        tactics: tacticsOf(candidate),
        goals,
        diagnostics: graded.diagnostics,
      }))
    }
    const declName = declNameOf(exercise.statement)
    const checked = declName !== '' && graded.checked.includes(declName)
    const status = checked ? 'closed' : 'open'
    const stage = await finishCurrent(exercise, candidate, status, tacticsOf(candidate))
    log(status === 'closed' ? 'vibe-closed' : 'vibe-stage', { id: exercise.id, stage })
    if (status === 'closed') {
      return learnCardFence('goal', goalCardPayload({
        problem: exercise.id, stage, status, tactics: tacticsOf(candidate), goals: [], diagnostics: [],
        note: '证明闭合。说「下一题」出下一道。',
      }))
    }
    const remaining = await goalsAt(currentFile())
    return learnCardFence('goal', goalCardPayload({
      problem: exercise.id, stage, status, tactics: tacticsOf(candidate), goals: remaining, diagnostics: [],
      note: translated.note,
    }))
  }

  const rewind = async (tag) => {
    const state = loadState()
    if (state === null || tag.problem !== state.id) return null
    const target = tag.stage
    const text = restore(target)
    if (text === null) return null
    writeFileAtomic(currentFile(), text)
    const index = loadIndex().filter((entry) => Number(entry.stage) <= target)
    writeFileAtomic(indexFile(), JSON.stringify(index, null, 1))
    writeFileAtomic(stateFile(), JSON.stringify({
      id: state.id, stage: target, status: 'open', created: state.created,
    }, null, 1))
    const exercise = bank().find((entry) => entry.id === state.id)
    if (exercise === undefined) return null
    if (target === 0) {
      return learnCardFence('proof', proofCardPayload(exercise, await goalsAt(currentFile())))
    }
    return learnCardFence('goal', goalCardPayload({
      problem: exercise.id, stage: target, status: 'open',
      tactics: tacticsOf(text), goals: await goalsAt(currentFile()), diagnostics: [],
      note: `已回到阶段 ${target}。下面的操作从这里接。`,
    }))
  }

  const skip = () => {
    const state = loadState()
    if (state !== null) {
      const done = loadDone()
      if (!done.skipped.includes(state.id)) done.skipped.push(state.id)
      saveDone(done)
    }
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch (error) { /* ignore */ }
    return '已跳过这道证明题。说「证明题」再出一道。'
  }

  const maybeHandle = async ({ text, provider, model, signal }) => {
    const state = loadState()
    const intent = classifyVibe(text, state !== null && state.status !== 'closed')
    if (intent === null) return null
    if (intent.kind === 'start' || intent.kind === 'next') return await start()
    if (intent.kind === 'skip') return skip()
    if (intent.kind === 'tag') {
      const reply = await rewind(intent.tag)
      return reply ?? '这个阶段没有快照。说「证明题」重新出一道。'
    }
    if (state === null) return null
    return await step(intent.body, { provider, model, signal })
  }

  return { maybeHandle, start, step, rewind, skip, classify: classifyVibe, state: loadState, dir }
}

function readJsonText(raw) {
  try {
    const parsed = JSON.parse(String(raw))
    return parsed !== null && typeof parsed === 'object' ? parsed : null
  } catch (error) {
    return null
  }
}
