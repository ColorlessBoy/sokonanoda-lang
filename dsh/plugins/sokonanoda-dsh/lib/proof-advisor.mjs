/**
 * Proof advisor (#357 C): "one verified next step" candidates for the current
 * goal, derived ONLY from the goal + its binders (never `solution`, never the
 * future steps). Generation is pure/deterministic; every candidate is verified
 * against the real kernel in ONE batch grade before it is shown.
 *
 * v1 candidate families (narrow on purpose — fewer wrong suggestions):
 *   - direct hypothesis (`exact h` / `apply h`) when its type is the goal;
 *   - Π/∀ hypothesis applied to local arguments (`exact hwc' a` / `apply hwc' a`);
 *   - conjunction hypothesis projections (`exact And.left h`, `And.right`, ...);
 *   - goal shape: `intro <fresh>` for ∀/→ goals, `constructor` for `∧`, `rfl`
 *     when both sides of `=` are the same;
 *   - arrow-ending hypotheses applied to the goal (`apply h`, may leave goals).
 *
 * Verification: one synthetic file with one theorem `_soko_cand_<i>` per
 * candidate (prefix imports + theorem signature with a unique name + accepted
 * body + candidate + trailing `sorry`). Kernel `decl.checked` ⇒ closes;
 * zero diagnostic in the block ⇒ valid but open; any diagnostic in the block ⇒
 * dropped. Batch failure/timeout returns `[]` (never fails the card).
 */

const TACTIC_KEYWORDS = new Set([
  'intro', 'exact', 'apply', 'assumption', 'rfl', 'unfold', 'match', 'constructor',
  'left', 'right', 'use', 'exfalso', 'cases', 'have', 'sorry',
])
const IDENTIFIER_RE = /[A-Za-z_][A-Za-z0-9_']*/g
/* Non-global twin for `.test()` only: the `/g` regex is stateful (`lastIndex`),
 * and a `.test()` on it used to advance `lastIndex` so later `identifiersOf` /
 * `rankVerified` calls silently saw no instruction identifiers (#357 regression). */
const HAS_IDENTIFIER_RE = /[A-Za-z_][A-Za-z0-9_']*/

/** Remove balanced outer parentheses around a whole type/goal. */
function stripOuterParens(text) {
  let inner = String(text ?? '').trim()
  for (;;) {
    if (!inner.startsWith('(')) break
    const close = closingParen(inner, 0)
    if (close !== inner.length - 1) break
    inner = inner.slice(1, -1).trim()
  }
  return inner
}

/** Compact form used only for structural equality of types/goals. */
export function compactType(value) {
  return stripOuterParens(String(value ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ''))
}

/** Identifiers of a Lean snippet, in order, deduped; tactic keywords removed. */
export function identifiersOf(text) {
  const out = []
  const seen = new Set()
  IDENTIFIER_RE.lastIndex = 0
  for (const match of String(text ?? '').replace(/[\u2018\u2019]/g, "'").matchAll(IDENTIFIER_RE)) {
    const name = match[0]
    if (TACTIC_KEYWORDS.has(name) || seen.has(name)) continue
    seen.add(name)
    out.push(name)
  }
  return out
}

/** Local binder names visible in the current goal(s). */
export function localBindersOf(goals) {
  const out = []
  const seen = new Set()
  for (const goal of Array.isArray(goals) ? goals : []) {
    for (const binder of Array.isArray(goal?.binders) ? goal.binders : []) {
      if (binder === null || typeof binder !== 'object') continue
      const name = String(binder.name ?? '').trim()
      if (name === '' || seen.has(name)) continue
      seen.add(name)
      out.push({ name, ty: String(binder.ty ?? '') })
    }
  }
  return out
}

/** Find the matching closing paren of an opening paren at `start`. */
function closingParen(text, start) {
  if (text[start] !== '(') return -1
  let depth = 0
  for (let index = start; index < text.length; index += 1) {
    const ch = text[index]
    if (ch === '(') depth += 1
    else if (ch === ')') {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return -1
}

/** Split one binder group `(name : ty)` at its top-level `:`; null when not one. */
function parseBinderGroup(inner) {
  let depth = 0
  for (let index = 0; index < inner.length; index += 1) {
    const ch = inner[index]
    if (ch === '(' || ch === '[' || ch === '{') depth += 1
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1
    else if (ch === ':' && depth === 0) {
      const name = inner.slice(0, index).trim()
      const ty = inner.slice(index + 1).trim()
      if (/^[A-Za-z_][A-Za-z0-9_']*$/.test(name) && ty !== '') return { name, ty }
      return null
    }
  }
  return null
}

/**
 * Parse leading named Π/∀ binders of a hypothesis type.
 * Handles `(a : α) → r (w a) (c a)`, `∀ (a : α), …`, `∀ (a : α) (b : β), …`.
 * @returns `{params: [{name, ty}], conclusion}`; `params` empty when not Π-headed.
 */
export function parsePiType(type) {
  let rest = String(type ?? '').trim()
  const params = []
  for (let guard = 0; guard < 6; guard += 1) {
    let cursor = 0
    const hadForall = rest.startsWith('∀') || rest.startsWith('Π')
    if (hadForall) {
      cursor = 1
      while (cursor < rest.length && /\s/.test(rest[cursor])) cursor += 1
    }
    if (rest[cursor] !== '(') break
    const close = closingParen(rest, cursor)
    if (close < 0) break
    const group = parseBinderGroup(rest.slice(cursor + 1, close))
    if (group === null) break
    let after = close + 1
    while (after < rest.length && /\s/.test(rest[after])) after += 1
    const arrow = rest[after] === '→'
    const comma = rest[after] === ',' || rest[after] === '，'
    if (!arrow && !comma) break
    if (!arrow && !hadForall) break
    params.push(group)
    rest = rest.slice(after + 1).trim()
  }
  return { params, conclusion: rest }
}

/**
 * Top-level head `A` / `B` of `A ∧ B`; null when the type is not one conjunction.
 * A leading/looser connective (`∃`, `∀`, `→`, `↔`) at depth 0 means the head is
 * NOT `∧` (e.g. `∃ (f : …), F f ∧ f a = a'` or `A ∧ B → C`), so no split.
 */
export function splitConjunction(type) {
  const text = String(type ?? '').trim()
  let depth = 0
  let andAt = -1
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index]
    if (ch === '(' || ch === '[' || ch === '{') depth += 1
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1
    else if (depth === 0) {
      if (ch === '∃' || ch === '∀' || ch === '→' || ch === '↔' || ch === 'Π') return null
      if (ch === '∧' && andAt < 0) andAt = index
    }
  }
  if (andAt < 0) return null
  return { left: text.slice(0, andAt).trim(), right: text.slice(andAt + 1).trim() }
}

/** Top-level `∧` at depth 0 of a goal string. */
export function goalIsConjunction(goal) {
  return splitConjunction(goal) !== null
}

/** Top-level `=` with identical sides (compact) — `rfl` closes it. */
export function goalIsRefl(goal) {
  const text = String(goal ?? '').trim()
  let depth = 0
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index]
    if (ch === '(' || ch === '[' || ch === '{') depth += 1
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1
    else if (depth === 0) {
      /* The head must be `=`; looser connectives before it mean it is not. */
      if (ch === '∃' || ch === '∀' || ch === '→' || ch === '↔' || ch === '∧' || ch === '∨' || ch === 'Π') return false
      if (ch === '=') {
        const prev = text[index - 1] ?? ''
        const next = text[index + 1] ?? ''
        if (next === '>' || next === '=' || prev === '!' || prev === '<' || prev === '>' || prev === ':' || prev === '=') continue
        const left = text.slice(0, index).trim()
        const right = text.slice(index + 1).trim()
        return left !== '' && right !== '' && compactType(left) === compactType(right)
      }
    }
  }
  return false
}

/** Trailing conclusion of an arrow type (after the last top-level `→`). */
export function arrowConclusion(type) {
  const text = String(type ?? '').trim()
  let depth = 0
  let lastArrow = -1
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index]
    if (ch === '(' || ch === '[' || ch === '{') depth += 1
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1
    else if (ch === '→' && depth === 0) lastArrow = index
  }
  if (lastArrow < 0) return null
  return text.slice(lastArrow + 1).trim()
}

const FAMILY_ORDER = Object.freeze({
  'pi-exact': 60,
  'direct-exact': 55,
  'and-exact': 50,
  'goal-rfl': 48,
  'pi-apply': 44,
  'direct-apply': 42,
  'and-apply': 40,
  'goal-constructor': 30,
  'goal-intro': 20,
  'apply-arrow': 18,
  'false-hyp': 62,
})

/** Priority of one candidate family (higher = suggested first). */
export function familyScore(family) {
  return FAMILY_ORDER[family] ?? 0
}

/** Fresh local name: prefer `wanted`, append `_1`, `_2`, ... on collision. */
function freshName(wanted, taken) {
  const base = /^[A-Za-z_][A-Za-z0-9_']*$/.test(wanted) ? wanted : 'h'
  if (!taken.has(base)) return base
  for (let index = 1; index < 20; index += 1) {
    const candidate = base + '_' + index
    if (!taken.has(candidate)) return candidate
  }
  return base + '_x'
}

/**
 * Generate ≤24 candidate next steps from the CURRENT goal + binders only.
 * Deterministic; no kernel call here (see `verifyCandidates`).
 *
 * @param {object} input - `{goals, binders, body, instruction}`; `binders` optional
 *   (falls back to union of `goals[].binders`).
 * @returns {Array<{step, why, family, mentions}>} ranked candidates.
 */
export function generateCandidates({ goals, binders, body, instruction } = {}) {
  const goalList = (Array.isArray(goals) ? goals : [])
    .filter((goal) => goal !== null && typeof goal === 'object' && typeof goal.goal === 'string' && goal.goal.trim() !== '')
  if (goalList.length === 0) return []
  const goal = goalList[0].goal.trim()
  const goalCompact = compactType(goal)
  const locals = Array.isArray(binders) && binders.length > 0
    ? binders.filter((b) => b !== null && typeof b === 'object' && typeof b.name === 'string' && b.name !== '')
    : localBindersOf(goalList)
  const localNames = new Set(locals.map((b) => b.name))
  const instructionText = String(instruction ?? '')
  const instructionTokens = new Set(HAS_IDENTIFIER_RE.test(instructionText)
    ? identifiersOf(instructionText) : [])
  const out = []
  const seenSteps = new Set()
  const push = (step, why, family) => {
    const clean = String(step ?? '').trim()
    if (clean === '' || seenSteps.has(clean)) return
    seenSteps.add(clean)
    const mentions = identifiersOf(clean).filter((name) => localNames.has(name))
    out.push({ step: clean, why, family, mentions })
  }
  /* Local arguments of one binder type: same compact type, ordered as in the goal. */
  const argsForType = (ty) => {
    const wanted = compactType(ty)
    return locals.filter((b) => compactType(b.ty) === wanted).map((b) => b.name)
  }
  const goalWords = goal.slice(0, 80)

  for (const binder of locals) {
    const ty = String(binder.ty ?? '').trim()
    if (ty === '') continue
    const tyCompact = compactType(ty)
    /* 1) direct match: the hypothesis type is the goal */
    if (tyCompact === goalCompact) {
      push('exact ' + binder.name, `假设 \`${binder.name}\` 与目标完全相同，直接 \`exact ${binder.name}\` 收尾。`, 'direct-exact')
      push('apply ' + binder.name, `假设 \`${binder.name}\` 与目标完全相同（\`apply ${binder.name}\` 也可）。`, 'direct-apply')
      continue
    }
    /* 2) Pi/∀ hypothesis: apply it to local arguments when its conclusion is the goal */
    const pi = parsePiType(ty)
    if (pi.params.length > 0) {
      if (compactType(pi.conclusion) === goalCompact && pi.params.length <= 2) {
        const pools = pi.params.map((param) => argsForType(param.ty))
        if (pools.every((pool) => pool.length > 0)) {
          let combos = []
          if (pools.length === 1) {
            combos = pools[0].slice(0, 3).map((name) => [name])
          } else {
            for (const first of pools[0].slice(0, 3)) {
              for (const second of pools[1].slice(0, 3)) {
                combos.push([first, second])
                if (combos.length >= 3) break
              }
              if (combos.length >= 3) break
            }
          }
          for (const combo of combos) {
            const args = combo.join(' ')
            const why = pi.params.length === 1
              ? `假设 \`${binder.name}\` 对 \`${combo[0]}\` 正好给出目标 \`${goalWords}\`。`
              : `假设 \`${binder.name}\` 对 \`${combo.join('`、`')}\` 正好给出目标 \`${goalWords}\`。`
            push(`exact ${binder.name} ${args}`, why, 'pi-exact')
            push(`apply ${binder.name} ${args}`, `假设 \`${binder.name}\` 的结论正好是目标，\`apply ${binder.name} ${args}\` 也可。`, 'pi-apply')
          }
        }
      }
      /* If the Pi conclusion is itself a conjunction, project after application is v2. */
      continue
    }
    /* 3) conjunction hypothesis: And.left / And.right — only for a side that
     * structurally matches the goal (blind projections would just generate
     * wrong candidates and slow kernel errors). */
    const and = splitConjunction(ty)
    if (and !== null) {
      const leftMatch = compactType(and.left) === goalCompact
      const rightMatch = compactType(and.right) === goalCompact
      const sides = []
      if (leftMatch) sides.push('left')
      if (rightMatch) sides.push('right')
      for (const side of sides) {
        const fn = side === 'left' ? 'And.left' : 'And.right'
        push(`exact ${fn} ${binder.name}`, `假设 \`${binder.name}\` 是合取，取${side === 'left' ? '左' : '右'}半 \`${fn} ${binder.name}\` 正好得到目标。`, 'and-exact')
        push(`apply ${fn} ${binder.name}`, `假设 \`${binder.name}\` 是合取，用 \`apply ${fn} ${binder.name}\` 取${side === 'left' ? '左' : '右'}半。`, 'and-apply')
      }
      continue
    }
    /* 4) arrow hypothesis whose conclusion is the goal: `apply h` (may leave premises) */
    const conclusion = arrowConclusion(ty)
    if (conclusion !== null && compactType(conclusion) === goalCompact) {
      push('apply ' + binder.name, `假设 \`${binder.name}\` 的结论正好是目标，\`apply ${binder.name}\` 可能还留子目标。`, 'apply-arrow')
    }
  }

  /* 5) goal shape: ∀ / named Π / arrow → intro; ∧ → constructor; x = x → rfl */
  const goalPi = parsePiType(goal)
  const goalStartsArrow = (() => {
    let depth = 0
    for (let index = 0; index < goal.length; index += 1) {
      const ch = goal[index]
      if (ch === '(' || ch === '[' || ch === '{') depth += 1
      else if (ch === ')' || ch === ']' || ch === '}') depth -= 1
      else if (ch === '→' && depth === 0) return true
    }
    return false
  })()
  if (goalPi.params.length > 0) {
    const wanted = goalPi.params[0].name
    const name = freshName(wanted, localNames)
    push('intro ' + name, `目标还是全称/蕴含，先 \`intro ${name}\` 把参数引入上下文。`, 'goal-intro')
  } else if (goalStartsArrow && !goal.trim().startsWith('(')) {
    const name = freshName('h', localNames)
    push('intro ' + name, `目标还是蕴含，先 \`intro ${name}\` 把前提引入上下文。`, 'goal-intro')
  }
  if (goalIsConjunction(goal)) {
    push('constructor', '目标是合取（∧），用 `constructor` 拆成两个子目标。', 'goal-constructor')
  }
  if (goalIsRefl(goal)) {
    push('rfl', '目标两边相同，`rfl` 直接收尾。', 'goal-rfl')
  }
  /* `False` goal: any False hypothesis already covered by direct match; ¬P hypothesis? */
  if (/^False$/.test(goal.trim())) {
    for (const binder of locals) {
      if (/^(?:¬|Not\b)/.test(String(binder.ty ?? '').trim())) {
        push('exact ' + binder.name, `假设 \`${binder.name}\` 是 \`False\` 的证明，直接 \`exact ${binder.name}\`。`, 'false-hyp')
      }
    }
  }

  /* Rank: instruction-mentioned binders first, then closing families, then generation order. */
  const mentionBonus = (candidate) => (candidate.mentions.some((name) => instructionTokens.has(name)) ? 1000 : 0)
  const ranked = out
    .map((candidate, index) => ({ candidate, index, score: mentionBonus(candidate) + familyScore(candidate.family) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((item) => item.candidate)
  return ranked.slice(0, 24)
}

/** Max candidates sent through one batch grade (keeps consult latency bounded). */
export const BATCH_MAX = 12

/**
 * Build ONE synthetic proof file with one theorem per candidate.
 * @param exercise - `{template}` from the proof bank (contains `theorem … := by`).
 * @param body - accepted body steps.
 * @param candidates - `[{step, ...}]`.
 * @param flattenStep - optional step flattener (same semantics as the flow).
 * @returns `{text, blocks: [{index, name, startLine, endLine}]}` or null.
 */
export function buildBatchProof(exercise, body, candidates, flattenStep = (step) => String(step ?? '')) {
  const template = String(exercise?.template ?? '')
  const lines = template.split('\n')
  const byIndex = lines.findIndex((line) => line.includes(':= by'))
  if (byIndex < 0) return null
  /* #366: pick the LAST declaration head at/before `:= by` — derived templates
   * (`from-choice/...`) start with the unit-local `def symmDiff` + demo lemmas,
   * so the FIRST declaration head is NOT the theorem that owns the `by` block
   * (renaming `symmDiff` broke every candidate → verified=0). */
  let headIndex = -1
  for (let index = byIndex; index >= 0; index -= 1) {
    if (/^(?:theorem|lemma|def|example)\b/.test(lines[index])) { headIndex = index; break }
  }
  if (headIndex < 0) return null
  const declHead = lines.slice(headIndex, byIndex + 1).join('\n')
  const nameMatch = /^(?:theorem|lemma|def|example)\s+([^\s(:]+)/.exec(declHead)
  if (nameMatch === null) return null
  const originalName = nameMatch[1]
  const prefix = lines.slice(0, headIndex)
  const bodyLines = []
  for (const step of Array.isArray(body) ? body : []) {
    bodyLines.push(...String(flattenStep(step)).split('\n'))
  }
  const buffer = prefix.slice()
  const blocks = []
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index]
    if (buffer.length > 0 && buffer[buffer.length - 1].trim() !== '') buffer.push('')
    const startLine = buffer.length + 1
    const name = '_soko_cand_' + index
    const headLines = declHead.replace(originalName, name).split('\n')
    buffer.push(...headLines)
    buffer.push(...bodyLines)
    buffer.push(...String(flattenStep(candidate.step)).split('\n'))
    buffer.push('  sorry')
    const endLine = buffer.length
    blocks.push({ index, name, startLine, endLine })
  }
  return { text: buffer.join('\n') + '\n', blocks }
}

/** Parse `grade --json` events into `{checked, diagnostics}` (minimal local copy). */
function verdictsOfEvents(events) {
  const checked = []
  const diagnostics = []
  for (const event of Array.isArray(events) ? events : []) {
    if (event === null || typeof event !== 'object') continue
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

/**
 * Verify a batch of generated candidates with ONE kernel invocation.
 *
 * `gradeBatch(fileText)` must run the real kernel on the synthetic file and
 * resolve to the parsed `grade --json` events (or throw / resolve null on
 * infrastructure failure). Only candidates with zero diagnostics in their
 * block are returned; `closes` is true when the kernel emitted `decl.checked`
 * for that block's unique theorem name.
 *
 * @returns verified candidates (`[...candidate, verified:true, closes]`), [] on failure.
 */
export async function verifyCandidates({ exercise, body, candidates, gradeBatch, flattenStep } = {}) {
  const list = (Array.isArray(candidates) ? candidates : []).slice(0, BATCH_MAX)
  if (list.length === 0 || typeof gradeBatch !== 'function') return []
  const batch = buildBatchProof(exercise, body, list, typeof flattenStep === 'function' ? flattenStep : undefined)
  if (batch === null) return []
  let events
  try {
    events = await gradeBatch(batch.text)
  } catch (error) {
    return []
  }
  if (!Array.isArray(events) || events.length === 0) return []
  const { checked, diagnostics } = verdictsOfEvents(events)
  const checkedSet = new Set(checked)
  /* A diagnostic outside every candidate block (header/import/parse) means the
   * whole batch is untrustworthy → show nothing rather than a false "verified". */
  const inBlock = (line) => batch.blocks.some((block) => line >= block.startLine && line <= block.endLine)
  if (diagnostics.some((item) => item.line <= 0 || !inBlock(item.line))) return []
  const verified = []
  for (const block of batch.blocks) {
    const candidate = list[block.index]
    if (candidate === undefined) continue
    const blockDiags = diagnostics.filter((item) => item.line >= block.startLine && item.line <= block.endLine)
    if (blockDiags.length > 0) continue
    verified.push({
      ...candidate,
      verified: true,
      closes: checkedSet.has(block.name),
    })
  }
  return verified
}

/** Rank verified candidates: instruction mentions, closing, family, then generation order. */
export function rankVerified(verified, instruction = '') {
  const instructionTokens = new Set(identifiersOf(instruction))
  return (Array.isArray(verified) ? verified : [])
    .map((candidate, index) => {
      const mentioned = Array.isArray(candidate.mentions)
        && candidate.mentions.some((name) => instructionTokens.has(name))
      const score = (mentioned ? 1000 : 0) + (candidate.closes === true ? 100 : 0) + familyScore(candidate.family)
      return { candidate, index, score }
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((item) => item.candidate)
}

/** Card-facing projection of one verified candidate (no internal fields). */
export function publicSuggestion(candidate) {
  if (candidate === null || typeof candidate !== 'object') return null
  const step = typeof candidate.step === 'string' ? candidate.step.trim() : ''
  if (step === '') return null
  return {
    step,
    why: typeof candidate.why === 'string' ? candidate.why : '',
    closes: candidate.closes === true,
    family: typeof candidate.family === 'string' ? candidate.family : '',
    source: 'advisor',
  }
}
