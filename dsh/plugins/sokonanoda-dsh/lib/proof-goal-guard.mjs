/**
 * Goal-shape analysis + cross-goal plan attribution for the proof track (#366).
 *
 * Pure functions (no I/O) shared by `proof-flow.mjs` and tests. They tell the
 * flow whether a learner's plan is for the CURRENT goal (goals[0]) or for a
 * LATER goal (e.g. goal 2/2 while goal 1/2 is still open):
 *
 *  - `crossGoalGuard` inspects shape-pinning mentions (`Or.inr` / `Or.inl` /
 *    `And.intro` / 取右支 / 取左支) and, after optional `intro` peeling, decides
 *    whether the current goal can take that shape. When it cannot but a later
 *    goal can, the plan belongs to that later goal: the caller queues it as a
 *    pending plan (`proof_pending_plan`) instead of applying it to goal 1/2 or
 *    silently dropping it.
 *  - `not-this-goal` (no later goal accepts the shape either) returns a
 *    goal-shape explanation, never a generic kernel failure.
 *  - `goalMismatchNote` / `queuedPlanNote` build the learner-facing notes.
 *
 * Boundary: set-membership abbreviations (`x ∈ A ∪ B`) and unknown heads are
 * treated as uncertain and left to the translator/kernel; only confident
 * top-level shapes (¬ / → / ∧ / ↔ / = / ∀ / ∃) are used to reject/attribute.
 */

/** Flatten whitespace and cap one note fragment. */
export function clipGoalText(value, max = 140) {
  const flat = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  return flat.slice(0, Math.max(0, max - 1)).trimEnd() + '…'
}

/* ------------------------------------------- goal shape + cross-goal guard */

/** Strip balanced outer parentheses around a whole proposition. */
function stripOuterParens(text) {
  let out = String(text ?? '').trim()
  for (;;) {
    if (!out.startsWith('(') || !out.endsWith(')')) break
    let depth = 0
    let closesAt = -1
    for (let index = 0; index < out.length; index += 1) {
      const ch = out[index]
      if (ch === '(') depth += 1
      else if (ch === ')') {
        depth -= 1
        if (depth === 0) { closesAt = index; break }
      } else if (ch === '[' || ch === '{' || ch === '⟨') depth += 1
      else if (ch === ']' || ch === '}' || ch === '⟩') depth -= 1
    }
    if (closesAt !== out.length - 1) break
    out = out.slice(1, -1).trim()
  }
  return out
}

/** Index of the first top-level (depth 0) occurrence of one of `ops`; -1 when none. */
function topLevelOpIndex(text, ops) {
  const s = String(text ?? '')
  let depth = 0
  for (let index = 0; index < s.length; index += 1) {
    const ch = s[index]
    if (ch === '(' || ch === '[' || ch === '{' || ch === '⟨') { depth += 1; continue }
    if (ch === ')' || ch === ']' || ch === '}' || ch === '⟩') { depth -= 1; continue }
    if (depth !== 0) continue
    for (const op of ops) {
      if (s.startsWith(op, index)) return index
    }
  }
  return -1
}

/** `x ∈ (fun (x : α) => BODY)` / `x ∈ fun x => BODY` → BODY (null when not that form). */
function lambdaBodyAfter(text) {
  const rhs = stripOuterParens(String(text ?? ''))
  if (!/^(?:fun|λ)\b/.test(rhs)) return null
  let depth = 0
  for (let index = 0; index < rhs.length; index += 1) {
    const ch = rhs[index]
    if (ch === '(' || ch === '[' || ch === '{') depth += 1
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1
    else if (depth === 0 && (rhs.startsWith('=>', index) || ch === '↦')) {
      const after = rhs.startsWith('=>', index) ? index + 2 : index + 1
      return rhs.slice(after).trim()
    }
  }
  return null
}

/** Unwrap membership of an inline lambda (`x ∈ (fun x => P)` → `P`) and outer parens. */
function goalCoreText(goalText) {
  let text = stripOuterParens(String(goalText ?? '').replace(/\s+/g, ' ').trim())
  for (let round = 0; round < 8; round += 1) {
    const memberAt = topLevelOpIndex(text, ['∈'])
    if (memberAt < 0) break
    const body = lambdaBodyAfter(text.slice(memberAt + 1))
    if (body === null || body === '') break
    text = stripOuterParens(body)
  }
  return text
}

/** Top-level proposition head of a goal body: or/and/arrow/iff/eq/not/forall/exists/other/membership. */
function headKindOfCore(core) {
  const text = stripOuterParens(core)
  if (text === '') return 'other'
  if (/^(?:∀|forall\b)/.test(text)) return 'forall'
  if (/^(?:∃|exists\b)/.test(text)) return 'exists'
  if (topLevelOpIndex(text, ['↔', '<->']) >= 0) return 'iff'
  if (topLevelOpIndex(text, ['→', '->']) >= 0) return 'arrow'
  if (topLevelOpIndex(text, ['∨', '\\/']) >= 0) return 'or'
  if (topLevelOpIndex(text, ['∧', '/\\']) >= 0) return 'and'
  const eqAt = topLevelOpIndex(text, ['='])
  if (eqAt >= 0) {
    const before = text[eqAt - 1] ?? ''
    const after = text[eqAt + 1] ?? ''
    if (before !== ':' && before !== '<' && before !== '>' && before !== '!' && before !== '='
      && after !== '=' && after !== '>') return 'eq'
  }
  if (/^[¬!]/.test(text)) return 'not'
  if (/^(?:fun|λ)\b/.test(text)) return 'fun'
  if (topLevelOpIndex(text, ['∈', '∉']) >= 0) return 'membership'
  return 'other'
}

/**
 * Top-level head of one kernel goal text (#366). `x ∈ (fun x => ...)` is
 * unwrapped to its body first so `Or.inr`/`And.intro` can be checked against the
 * proposition the step would actually have to prove.
 * @param goalText - `goal.goal` from `query state`.
 * @returns `'or'|'and'|'arrow'|'iff'|'eq'|'not'|'forall'|'exists'|'other'|'membership'`.
 */
export function goalHeadKind(goalText) {
  return headKindOfCore(goalCoreText(goalText))
}

/** Conclusion after the first top-level arrow of a goal core; null when no arrow. */
function arrowConclusionOf(text) {
  const core = stripOuterParens(text)
  const arrowAt = topLevelOpIndex(core, ['→', '->'])
  if (arrowAt < 0) return null
  const width = core.startsWith('→', arrowAt) ? 1 : 2
  return core.slice(arrowAt + width).trim()
}

/** How one goal accepts a constructor shape after optional `intro` peeling. */
function shapeAcceptance(goalText, shape, hasIntro) {
  let core = goalCoreText(goalText)
  for (let round = 0; round < 8; round += 1) {
    const head = headKindOfCore(core)
    if (head === shape) return { accepts: true, confident: true, head }
    if (head === 'arrow' && hasIntro) {
      const next = arrowConclusionOf(core)
      if (next === null) return { accepts: false, confident: false, head }
      core = goalCoreText(next)
      continue
    }
    /* Membership/set abbreviations could reduce definitionally to a disjunction
     * or conjunction (e.g. `x ∈ A ∪ B`): never reject on an uncertain shape. */
    const confident = head !== 'membership' && head !== 'other' && head !== 'fun'
    return { accepts: false, confident, head }
  }
  return { accepts: false, confident: false, head: 'other' }
}

/* Constructor mentions that pin the goal shape the learner's plan assumes.
 * `And.left/And.right` take a hypothesis and can apply anywhere, so only
 * `And.intro` is a shape signal. Negative mentions (`不要用 Or.inr`) are skipped. */
const SHAPE_MENTIONS = Object.freeze([
  { shape: 'or', trigger: 'Or.inr', source: '\\bOr\\.inr\\b' },
  { shape: 'or', trigger: 'Or.inl', source: '\\bOr\\.inl\\b' },
  { shape: 'or', trigger: '取右支', source: '(?:取|选|用)右支|右支(?:证|写|用|是)' },
  { shape: 'or', trigger: '取左支', source: '(?:取|选|用)左支|左支(?:证|写|用|是)' },
  { shape: 'and', trigger: 'And.intro', source: '\\bAnd\\.intro\\b' },
])
const NEGATED_MENTION_RE = /(?:不要|别|不用|不是|不能|不该|无需|不需要|避免|不使用|不写|不采用)[^，。；,;]{0,6}$/
/* Post-negation: 「Or.inr 不行，应该用 Or.elim h」/「Or.inr 用不到这儿」 are NOT plans. */
const NEGATED_AFTER_RE = /^\s*(?:不行|不对|不对的|用不了|用不上|用不到|不合适|不适用|不需要|不可以|不能|别|不要|不是)/

/** First non-negated goal-shape constructor mention in the instruction, or null. */
function shapeMentionOf(instruction) {
  const text = String(instruction ?? '')
  let best = null
  for (const item of SHAPE_MENTIONS) {
    const re = new RegExp(item.source, 'g')
    let match = re.exec(text)
    while (match !== null) {
      const prefix = text.slice(Math.max(0, match.index - 10), match.index)
      const suffix = text.slice(match.index + match[0].length, match.index + match[0].length + 10)
      if (!NEGATED_MENTION_RE.test(prefix) && !NEGATED_AFTER_RE.test(suffix)) {
        if (best === null || match.index < best.index) best = { index: match.index, shape: item.shape, trigger: item.trigger }
        break
      }
      match = re.exec(text)
    }
  }
  return best
}

/**
 * Deterministic cross-goal attribution (#366).
 *
 * When the learner's sentence names an `Or.inr`/`Or.inl`/`And.intro` plan and
 * the current goal (goals[0]) is confidently not that shape (after optional
 * `intro` peeling), the plan cannot be the current goal's next step. If a later
 * goal would accept it, the plan belongs to that later goal
 * (`kind:'other-goal'`); otherwise it is a wrong-target attempt
 * (`kind:'not-this-goal'`). Returns null when the current goal may accept the
 * shape or when the goal's head is not confidently classifiable (e.g. set
 * membership abbreviations) — the normal translator/kernel path then decides.
 * @param instruction - learner sentence (or literal tactic text).
 * @param goals - remaining kernel goals (current = goals[0]).
 * @param options - `{literal}`: true for explicit tactic text. An NL sentence on a
 *   current goal whose conclusion is the shape (e.g. last goal `P → (Q ∨ R)` with
 *   「接着证明 Or.inr」) is left to the translator, which may prepend `intro`;
 *   explicit literal `apply Or.inr` before the intro is still guarded.
 * @returns `null` or `{kind, shape, trigger, hasIntro, currentIndex, total, currentGoal, otherIndex, otherGoal}`.
 */
export function crossGoalGuard(instruction, goals, options = {}) {
  const literal = options !== null && typeof options === 'object' && options.literal === true
  const list = Array.isArray(goals) ? goals.filter((goal) => goal && typeof goal.goal === 'string') : []
  if (list.length === 0) return null
  const mention = shapeMentionOf(instruction)
  if (mention === null) return null
  /* `And.intro` / `Or.intro` / `Exists.intro` contain "intro" but do not peel an
   * arrow; only the tactic `intro` (not after a dot) or a Chinese cue does. */
  const hasIntro = /(?<![.\w])intro\b|引入|假设/.test(String(instruction ?? ''))
  const current = shapeAcceptance(list[0].goal, mention.shape, hasIntro)
  if (current.accepts || !current.confident) return null
  /* A natural-language plan without `intro` on a goal that becomes the shape
   * after `intro` (last goal `P → (Q ∨ R)` + 「接着证明 Or.inr」) is a same-goal
   * plan; the translator can prepend the intro. Explicit literal `apply Or.inr`
   * (no intro) is still guarded with the 「先 intro」 hint. */
  if (!literal && shapeAcceptance(list[0].goal, mention.shape, true).accepts) return null
  /* A conjunction plan can be a later step *of the current goal* when that goal
   * is (or becomes) a disjunction: `intro h` → `apply Or.inr` (branch) → `And.intro`.
   * E.g. on goal 2/2 `P → (Q ∧ R)` the plan `intro h，右半部分是一个And，用 And.intro`
   * is legitimate multi-step work on the same goal and must not be diverted. */
  if (mention.shape === 'and' && shapeAcceptance(list[0].goal, 'or', true).accepts) return null
  let otherIndex = 0
  for (let index = 1; index < list.length; index += 1) {
    /* A later goal is described as the plan's home even when it needs `intro`
     * first (e.g. reverse direction `P → (Q ∨ R)`: intro, then Or.inr). */
    if (shapeAcceptance(list[index].goal, mention.shape, true).accepts) {
      otherIndex = index + 1
      break
    }
  }
  return {
    kind: otherIndex > 0 ? 'other-goal' : 'not-this-goal',
    shape: mention.shape,
    trigger: mention.trigger,
    hasIntro,
    currentIndex: 1,
    total: list.length,
    currentGoal: String(list[0].goal),
    otherIndex,
    otherGoal: otherIndex > 0 ? String(list[otherIndex - 1].goal) : '',
  }
}

const SHAPE_WORD = Object.freeze({ or: '析取式', and: '合取式' })

/** Human shape label for notes. */
export function goalShapeLabel(shape) {
  if (shape === 'or') return '析取式'
  if (shape === 'and') return '合取式'
  if (shape === 'arrow') return '蕴含式'
  if (shape === 'iff') return '等价式'
  if (shape === 'not') return '否定式'
  if (shape === 'forall') return '全称式'
  if (shape === 'exists') return '存在式'
  return '这种形状'
}

function currentShapeNeedsIntro(goalText) {
  const core = goalCoreText(goalText)
  return headKindOfCore(core) === 'arrow'
}

/**
 * Goal-shape explanation when a shape-pinned step/plan cannot apply to the
 * current goal and no later goal accepts it (`not-this-goal`), or when an
 * explicit literal tactic names a later goal's shape (`literal` + `other-goal`).
 * Never a generic kernel failure; never claims the tactic was executed.
 * @param guard - `crossGoalGuard` result.
 * @param options - `{literal}` true for an explicit tactic (queue only NL plans).
 */
export function goalMismatchNote(guard, options = {}) {
  if (guard === null || typeof guard !== 'object') return ''
  const literal = options !== null && typeof options === 'object' && options.literal === true
  const word = SHAPE_WORD[guard.shape] ?? goalShapeLabel(guard.shape)
  const current = clipGoalText(guard.currentGoal, 140)
  const trigger = '`' + guard.trigger + '`'
  if (guard.otherIndex > 0) {
    const other = clipGoalText(guard.otherGoal, 150)
    const needsIntro = !shapeAcceptance(guard.otherGoal, guard.shape, false).accepts
    const where = needsIntro
      ? `目标 ${guard.otherIndex}/${guard.total}（\`${other}\`）先 \`intro\` 之后才是${word}`
      : `目标 ${guard.otherIndex}/${guard.total}（\`${other}\`）才是${word}`
    if (literal) {
      return `当前目标 1/${guard.total} 是 \`${current}\`，现在还不是${word}——直接 \`${guard.trigger}\` 用不到它上面（先 \`intro\` 之后才可能对上）；${where}。`
        + `如果是目标 ${guard.otherIndex}/${guard.total} 的证法，请把整组计划写成一句话（如「先 intro，再 ${guard.trigger}…」），会先记下来、等那个目标轮到时自动执行；没有写盘。`
    }
    return `当前目标 1/${guard.total} 是 \`${current}\`，现在还不是${word}——${trigger} 用不到它上面；${where}。先完成当前目标 1/${guard.total}；没有写盘。`
  }
  if (currentShapeNeedsIntro(guard.currentGoal)) {
    return `当前目标 1/${guard.total} 还是蕴含式（\`${current}\`）：先 \`intro\` 引入前提，再应用 \`${guard.trigger}\`（或按当前目标的形状另选一步）；没有写盘。`
  }
  return `当前目标 1/${guard.total} 是 \`${current}\`，不是${word}——${trigger} 用不到它上面；先完成当前目标，或先 \`intro\`/换一步。没有写盘。`
}

/**
 * Note for a cross-goal NL plan that has been queued as a pending plan (#366).
 * Explains attribution, says the plan is remembered + when it runs, offers a
 * current-goal next step, and never says the plan was executed.
 * @param guard - `crossGoalGuard` result (`kind:'other-goal'`).
 * @param options - `{stageNow, suggestion, metaNote, replaced}`.
 */
export function queuedPlanNote(guard, options = {}) {
  if (guard === null || typeof guard !== 'object') return ''
  const opts = options !== null && typeof options === 'object' ? options : {}
  const current = clipGoalText(guard.currentGoal, 150)
  const other = clipGoalText(guard.otherGoal, 150)
  const trigger = typeof guard.trigger === 'string' && guard.trigger !== '' ? `（含 \`${guard.trigger}\`）` : ''
  const parts = []
  parts.push(`你的这组步骤${trigger}属于目标 ${guard.otherIndex}/${guard.total}（\`${other}\`），不是当前目标 1/${guard.total}（\`${current}\`）——本子集没有 swap/跨目标跳转，现在不能直接执行。`)
  parts.push(opts.replaced === true
    ? `已用这组计划替换之前记下的待执行计划：等目标 ${guard.otherIndex}/${guard.total} 成为当前目标后按顺序自动执行（也可发「执行计划」/「取消计划」）。`
    : `已记下你的计划：等目标 ${guard.otherIndex}/${guard.total} 成为当前目标后按顺序自动执行（也可发「执行计划」/「取消计划」）；没有写盘。`)
  const suggestion = opts.suggestion !== null && typeof opts.suggestion === 'object' && typeof opts.suggestion.step === 'string'
    ? opts.suggestion : null
  if (suggestion !== null) {
    parts.push(`当前目标 1/${guard.total} 可先做：\`${suggestion.step}\`（点【用这一步】只作用于当前目标，不会动已记下的目标 ${guard.otherIndex}/${guard.total} 计划）。`)
  } else {
    parts.push(`需要当前目标 1/${guard.total} 的下一步提示，可以点【提示】或发「下一步」，不会清掉计划。`)
  }
  if (typeof opts.metaNote === 'string' && opts.metaNote !== '') parts.push(opts.metaNote)
  return parts.join('')
}

/** Read-only note for a cross-goal plan inside a meta (can-you-change-it) reply. */
export function guardPlanSentence(guard) {
  if (guard === null || typeof guard !== 'object') return ''
  const word = SHAPE_WORD[guard.shape] ?? '那种形状'
  const current = clipGoalText(guard.currentGoal, 140)
  const trigger = '`' + guard.trigger + '`'
  if (guard.otherIndex > 0) {
    const other = clipGoalText(guard.otherGoal, 140)
    const needsIntro = !shapeAcceptance(guard.otherGoal, guard.shape, false).accepts
    return `${trigger} 计划属于目标 ${guard.otherIndex}/${guard.total}（\`${other}\`${needsIntro ? `——先 \`intro\` 后才是${word}` : ''}），`
      + `不是当前目标 1/${guard.total}（\`${current}\`）的下一步；会先记下为待执行计划，等目标 ${guard.otherIndex}/${guard.total} 轮到时自动执行。`
  }
  return `${trigger} 用不到当前目标 1/${guard.total}（\`${current}\`）上——它不是${word}；先证当前目标，或先 \`intro\`/换一步。`
}
