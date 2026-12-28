/**
 * Goal-shape analysis + deterministic cross-goal guard for the proof track (#363).
 *
 * Pure functions (no I/O) shared by `proof-flow.mjs` and tests. They keep a
 * multi-action natural-language sentence from being applied to the wrong
 * subgoal: a sentence whose plan names `Or.inr`/`Or.inl`/`And.intro` cannot be
 * the next step of a current goal that is confidently not that shape (e.g. goal
 * 1/2 is `x ∈ (fun x => ¬ A x)` while the learner wrote goal 2/2's Or.inr
 * proof). When such a plan matches a later goal, the note names that goal; the
 * caller then explains and leaves the board untouched (no translator, no kernel
 * grading, no proof_body/stage/history write). `proof-flow.mjs::guardReply` only
 * records an ephemeral `goal-mismatch` reject so a follow-up 「为什么错」 explains
 * the same target mismatch.
 *
 * Boundary: set-membership abbreviations (`x ∈ A ∪ B`) and unknown heads are
 * treated as uncertain and are left to the kernel/translator; only confident
 * top-level shapes (¬ / → / ∧ / ↔ / = / ∀ / ∃) are used to reject.
 */

/** Flatten whitespace and cap one note fragment. */
function clip(value, max = 140) {
  const flat = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  return flat.slice(0, Math.max(0, max - 1)).trimEnd() + '…'
}

/* ------------------------------------------- #363 goal shape + cross-goal guard */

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
 * Top-level head of one kernel goal text (#363). `x ∈ (fun x => ...)` is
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
  { shape: 'or', trigger: '取右支', source: '(?:取|选|用)右支|右支(?:证|写|用)' },
  { shape: 'or', trigger: '取左支', source: '(?:取|选|用)左支|左支(?:证|写|用)' },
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
 * Deterministic cross-goal guard (#363).
 *
 * When the learner's sentence names an `Or.inr`/`Or.inl`/`And.intro` plan and
 * the current goal (goals[0]) is confidently not that shape (after optional
 * `intro` peeling), the plan cannot be the current goal's next step. If a later
 * goal would accept it, report which; otherwise report that it just does not fit
 * the current target. Returns null when the current goal may accept the shape
 * or when the goal's head is not confidently classifiable (e.g. set membership
 * abbreviations) — the normal translator/kernel path then decides.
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
  /* #363 verifier B2: a natural-language plan without `intro` on a goal that
   * becomes the shape after `intro` (last goal `P → (Q ∨ R)` + 「接着证明 Or.inr」)
   * is a same-goal plan; the translator can prepend the intro. Explicit literal
   * `apply Or.inr` (no intro) is still guarded with the 「先 intro」 hint. */
  if (!literal && shapeAcceptance(list[0].goal, mention.shape, true).accepts) return null
  /* A conjunction plan can be a later step *of the current goal* when that goal
   * is (or becomes) a disjunction: `intro h` → `apply Or.inr` (branch) → `And.intro`.
   * E.g. on goal 2/2 `P → (Q ∧ R)` the plan `intro h，右半部分是一个And，用 And.intro`
   * is legitimate multi-step work on the same goal and must not be blocked. */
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

/** One-sentence note for a cross-goal plan inside a meta (can-you-change-it) reply. */
function guardPlanSentence(guard) {
  const word = SHAPE_WORD[guard.shape] ?? '那种形状'
  const current = clip(guard.currentGoal, 140)
  const trigger = '`' + guard.trigger + '`'
  if (guard.otherIndex > 0) {
    const other = clip(guard.otherGoal, 140)
    const needsIntro = !shapeAcceptance(guard.otherGoal, guard.shape, false).accepts
    return `${trigger} 计划属于目标 ${guard.otherIndex}/${guard.total}（\`${other}\`${needsIntro ? `——先 \`intro\` 后才是${word}` : ''}），`
      + `不是当前目标 1/${guard.total}（\`${current}\`）的下一步；先把目标 1/${guard.total} 证完，再写它。`
  }
  return `${trigger} 用不到当前目标 1/${guard.total}（\`${current}\`）上——它不是${word}；先证当前目标，或先 \`intro\`/换一步。`
}

/**
 * Read-only note for a meta question about editing/undoing a step or about the
 * one-step submission limit (#363). Never writes state, calls the translator or
 * the kernel; optionally explains a cross-goal plan found in the same sentence.
 */
export function editMetaNote(exercise, goals, stageNow, instruction, { capability = false } = {}) {
  const list = Array.isArray(goals) ? goals.filter((goal) => goal && typeof goal.goal === 'string') : []
  const total = list.length
  const guard = crossGoalGuard(instruction, list)
  const current = total > 0 ? `当前目标 1/${total}：\`${clip(list[0].goal, 140)}\`` : '当前没有剩余目标'
  const parts = []
  if (capability) {
    parts.push('现在一次提交只执行一步 tactic，不会一次跑完多步——这是快路径的单步约定（避免抢答/跨目标误用），不是内核限制；一句话里的后续动作请在当前目标下一步写。')
  } else {
    parts.push('能改。')
  }
  parts.push(`证明现在停在第 ${stageNow} 步${total > 0 ? '，' + current : ''}。`)
  if (stageNow > 0) {
    parts.push(`改上一步：在卡片输入框或聊天框发「撤销一步」回到第 ${Math.max(0, stageNow - 1)} 步（也可发「回到第 K 步」），再重新提交；整题重来：「重做这题」（会先要确认）。`)
  } else {
    parts.push('现在还在第 0 步（初始目标）：直接重新提交一步即可；整题重来可以说「重做这题」。')
  }
  if (!capability) {
    parts.push('一次只执行当前目标的一步 tactic；一句话里写了多个动作时，其余动作请先完成当前目标后再写；跨目标的多步计划不会自动执行。')
  }
  const hasPlanAction = /\b(?:intro|apply|exact|constructor|unfold|have|cases|Or\.\w+|And\.\w+)\b/.test(String(instruction ?? ''))
  if (guard !== null) parts.push(guardPlanSentence(guard) + '没有写盘。')
  else if (hasPlanAction) parts.push('这句里还带着动作；提问只做只读说明、不会执行动作——去掉问句再单独提交这一步。没有写盘。')
  else parts.push('没有写盘。')
  return parts.join('')
}

/** Note for a cross-goal / wrong-target plan caught before translation or kernel. */
export function goalGuardNote(guard, stageNow) {
  const word = SHAPE_WORD[guard.shape] ?? '那种形状'
  const current = clip(guard.currentGoal, 150)
  const trigger = '`' + guard.trigger + '`'
  const head = `没有写盘（证明还停在第 ${stageNow} 步，剩余 ${guard.total} 个目标）。`
  const cur = `当前目标 1/${guard.total} 是 \`${current}\`——不是${word}，${trigger} 用不到它上面。`
  if (guard.otherIndex > 0) {
    const other = clip(guard.otherGoal, 150)
    const needsIntro = !shapeAcceptance(guard.otherGoal, guard.shape, false).accepts
    const act = `${trigger} 是目标 ${guard.otherIndex}/${guard.total}（\`${other}\`）的证法${needsIntro ? `——那个目标先 \`intro\` 后才是${word}` : ''}。`
    const introNote = guard.hasIntro
      ? `这句里的 \`intro\` 在当前目标上本来可以做，但后面属于目标 ${guard.otherIndex}/${guard.total} 的计划会把它带偏；为避免把目标 ${guard.otherIndex}/${guard.total} 的证法套到目标 1/${guard.total} 上，整句都没有执行。`
      : ''
    return `${head}${cur}${act}${introNote}请先把目标 1/${guard.total} 证完（或先 \`撤销一步\` 回到上一步 / 改成当前目标的一步），再写目标 ${guard.otherIndex}/${guard.total}；一次只执行当前目标的一步，跨目标的多步计划不会自动执行。`
  }
  const hint = guard.hasIntro
    ? `请先证当前目标（或换一步）；一次只执行当前目标的一步。`
    : `请先证当前目标（若先 \`intro\` / \`apply Or.inr\` 等能把它变成${word}，先做那步再写；否则换一步）；一次只执行当前目标的一步。`
  return `${head}${cur}${hint}`
}
