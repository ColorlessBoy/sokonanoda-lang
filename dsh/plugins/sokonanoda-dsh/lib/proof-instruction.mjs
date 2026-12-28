/**
 * Natural-language instruction analysis + rejection explanation for the proof
 * track (#357 B). Pure functions (no I/O) so they can be unit-tested directly
 * and reused by the advisor / close policy in `proof-flow.mjs`.
 *
 * Why: a single blind translation used to turn questions ("证完了吗？"),
 * comments ("这个假设很强") and completion claims ("证明已经在条件里了") into
 * submitted tactics. `analyzeInstruction` classifies the learner's sentence
 * BEFORE any translator call, so the close policy can:
 *   - never write on questions (read-only consult / hint);
 *   - auto-close on a completion claim ONLY via a kernel-verified closing
 *     candidate from the advisor (0 translation + undo);
 *   - send single-step imperatives to the grounded translator;
 *   - refuse pure comments without guessing.
 */
import { identifiersOf } from './proof-advisor.mjs'

const COMPLETION_CLAIM_PATTERNS = [
  /(?:证明|这|它|目标|结论|剩下|后面|最后|这一步)[^，。；,;!?！？]{0,8}(?:已经|已|就|都)[^，。；,;!?！？]{0,6}(?:在条件|在假设|证完|完成|闭合|成立|有了|够了|可以了|齐了)/,
  /(?:已经|已)(?:证完|完成|闭合|结束)/,
  /(?:这就|这就算|算是)(?:证完了|够了|行了|完成|闭合|结束)/,
  /剩下的?(?:就是|只用|只需|只要)/,
  /(?:还差(?:最后)?一步|只差(?:最后)?一步|就差(?:最后)?一步|差一步就)/,
  /(?:显然成立|显然可得|显然是对的|显然正确)/,
  /(?:证完了|证完啦|闭合了|搞定了|做完了|完成了)[!！。.~～\s]*$/,
]

/* Imperative "finish it" requests: 收尾 / 证完 / 闭合 / 做完 / 完成 / 搞定 / 结束 /
 * "用 X 收尾" / "按 X 来" / bare 提交. */
const IMPERATIVE_COMPLETE_RE = /(?:收尾|证完|闭合|做完|完成|搞定|结束)|(?:用.{1,40}(?:来|收尾|证完|做|写))|(?:按.{1,30}(?:来|做|写))|^(?:提交|帮我提交)$/

/* Action cues: a sentence is only a "step" when it names an action to perform.
 * Deliberately excludes 假设/条件/显然 so pure comments like「这个假设很强」are
 * not sent to the translator. */
const ACTION_CUE_RE = /用|把|给|将|证明|展开|引入|应用|构造|填|写|取|做|加|改|试|继续|带入|替换|消去|析取|拆|分解|分类|讨论|假设一下|(?<!假)设(?=[\sA-Za-z`'"(:：])|记(?![得了住])|(?<!命)令|换|代|套用|化简|整理|使用|利用|通过|引用|调用|重写|改写|推|证|收尾|完成/
const QUESTION_WORD_RE = /(?:吗|呢|为什么|怎么|如何|怎样|是不是|能否|可以吗|能不能|可不可以|对不对|行不行|有没有|几步|谁限制|谁定的|谁规定)/
/* #361：证明卡输入框里的「题目不是这个吗？…」「这题是…」「你是不是发错了」等
 * 元问题/对题面的疑问 —— 只读说明（原题 qid+题干+当前证明定理），绝不当作一步证明。
 * 即使没写问号（如「题目不是这个」「这题发错了」）也按元问题处理。 */
const META_QUESTION_RE = /(?:题目|原题|题干|题面|这题|这道题|证明卡|卡片).{0,16}(?:不是|不对|不一样|错了|发错|弄错|换错|贴错|是什么|是啥|哪道|是哪)|(?:题目|原题|题干|题面|这题|这道题|证明卡|卡片).{0,4}是|(?:发错|弄错|换错|贴错)了|不是这个题|题不对|题目与|与题目不/
const REQUEST_CUE_RE = /(?:帮我|帮忙|麻烦你|请你|请帮|能帮|可以帮|直接帮|你帮我|给我)/
const TACTIC_WORD_RE = /\b(?:intro|exact|apply|assumption|rfl|unfold|match|constructor|left|right|use|exfalso|cases|have|sorry)\b/
/* #363：问「这一步能不能改 / 撤销 / 重来」的元问题（只读、不写盘），例如
 * 「这个能改吗」「能撤销吗」「可以改吗」「怎么改」「能重来吗」。只在 question 为真时使用。 */
const META_EDIT_RE = /(?:这个|这步|这一步|这句|刚才|上一步|现在|这里|它|整题|题目|我).{0,8}(?:能|可以|能否|能不能|可不可以|还能|还可以|怎么|如何|怎样|想|要|改|撤销|撤回|撤掉|重来|重做).{0,6}(?:改|修改|撤销|撤回|撤掉|重来|重做)|(?:能|可以|能否|能不能|可不可以|还能|还可以|怎么|如何|怎样)(?:改|修改|撤销|撤回|撤掉|重来|重做)(?!成|写|为)(?:一下|一遍|这步|这一步|上一步|刚才|掉)?(?:可以吗|行吗|行不行|好吗|成吗|吗|么|呢|不|得|了)?|(?:改|修改|撤销|撤回|撤掉|重来|重做)(?:一下|一遍)?(?:这步|这一步|上一步|刚才)?(?:可以吗|行吗|行不行|好吗|成吗|吗|么|呢)|(?:改不了|改不掉|不能改|无法改|没法改|撤不了|不能撤|不能撤销|无法撤销)|(?:能|可以|能否|能不能|可不可以|还能|还能不能|怎么|如何|怎样)?回到(?:上一步|第?\s*\d+\s*步)(?:吗|么|呢|不|行吗|可以吗)?/
/* #363：问「一次能走多步吗 / 一次只走一步吗 / 谁限制的」的元能力问题（只读）。 */
const META_CAPABILITY_RE = /(?:一次|单次|一句|一轮|每步|现在).{0,10}(?:走|做|执行|提交|写|翻|给).{0,6}(?:多步|几步|一步|两步|多动作|多个动作|多条|一条|tactic)|(?:只能|只收|只做|最多|限制).{0,8}(?:一步|单步|一条|多步|动作|tactic)|(?:多步|多动作|多个动作|批量|一次多).{0,8}(?:吗|么|支持|可以|能|行)|(?:谁|什么|为啥|为什么|为何).{0,8}限制/

/* Rejection codes → one human sentence (the "coach" part of #357 B). */
const REJECT_TEMPLATES = Object.freeze({
  'tactic-missing-arg': '少了实参：`exact` / `apply` / `cases` 后面要跟一个项、引理或假设名，所以内核没法判这一步。',
  'elab-unknown-identifier': '用到的名字没有定义（或拼写/弯引号不对）：内核找不到这个标识符，先从当前假设里核对名字。',
  'elab-implicit-argument-unsolved': '隐式实参补不出来：把需要点名的常量写全（如 `@Eq.subst …`），或先 `unfold` 展开定义。',
  'elab-tactic-failed': 'tactic 没把目标合上（类型或形状不匹配）：对照诊断里的「期望 / 实际」改这一步。',
  'over-answer': '只做了一步的指令却给了整段多步证明：只保留当前这一步，其余下一步再写。',
  'subset-sorry': '这一步用 `sorry` 占位了：把这一支真正写完（或明确说「占位」）。',
  'subset-dot-elim': '`h.elim` 是 Lean 4 写法，本子集不支持：分情况用 `apply Or.elim h` 或 `cases h with …`。',
  'subset-lean-only': '这是 Lean 4 的写法，本子集不支持：只能用 16 条 tactic。',
  'subset-rename': '本子集没有 `rw` / `rewrite` / `intros`：展开用 `unfold`，引入假设用 `intro`。',
  'eq-cases': '等式/等价关系不是归纳类型，不能用 `cases` / `match` 消去；重写等式只用 `@Eq.subst`。',
  'cases-non-hyp': '`cases` / `match` 的被消去项必须是一个局部假设名（如 `cases h`）。',
  'rfl-term': '`rfl` 只能单独作一条 tactic 行；项里请写 `Eq.refl`。',
  'at-local': '`@` 只用于带隐式 binder 的常量；局部假设直接写名字，不要写 `@hc`。',
  /* #363: deterministic cross-goal guard (the kernel was not called: the plan is
   * another goal's proof / the current goal is not that shape). */
  'goal-mismatch': '这一步与当前目标对不上（跨目标/形状不符）：当前目标 1/N 不是它要证的析取/合取式，不能直接套用；先证当前目标，或先 `撤销一步`/换一步。',
})

/** Compact one-line snippet (used in notes / why). */
function snippet(value, max = 48) {
  const flat = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  return flat.slice(0, Math.max(0, max - 1)) + '…'
}

/**
 * Classify one learner instruction (the body of `提交这一步`, or a free-form
 * step candidate) BEFORE translation.
 *
 * Order matters:
 *   1. empty → empty;
 *   2. question (ends with ?/？ or has a question word, and is not a request
 *      like「能帮我收尾吗」) → `question` (never write);
 *   3. completion claim（已经证完/已经在条件里/还差一步/显然成立…）→
 *      `completionClaim` (advisor close policy);
 *   4. imperative finish request（收尾/证完/闭合/做完/…）→ `imperativeComplete`;
 *   5. pure comment with no action cue → `comment` (never write, never translate);
 *   6. otherwise → `singleStep` (grounded translator).
 *
 * `explicitTactic` is decided earlier by `looksLikeExplicitTactic` (literal
 * channel); this function only describes natural-language instructions.
 *
 * @param text - the learner's instruction text (already curly-quote normalized).
 * @param options - `{goals, binders}` for mention extraction.
 * @returns `{kind, question, completionClaim, imperativeComplete, mentions, clauses, explicitTactic}`
 */
export function analyzeInstruction(text, { goals, binders } = {}) {
  const raw = String(text ?? '').trim()
  const compact = raw.replace(/\s+/g, ' ')
  const base = {
    question: false,
    metaQuestion: false,
    metaEdit: false,
    metaCapability: false,
    completionClaim: false,
    imperativeComplete: false,
    mentions: [],
    clauses: [],
    explicitTactic: false,
  }
  if (raw === '') return { ...base, kind: 'empty' }
  const hasQuestionMark = /[?？]\s*$/.test(raw)
  const hasQuestionWord = QUESTION_WORD_RE.test(compact)
  const requestCue = REQUEST_CUE_RE.test(compact)
  const metaQuestion = META_QUESTION_RE.test(compact)
  const question = (hasQuestionMark || hasQuestionWord || metaQuestion) && !requestCue
  /* #363: questions about editing/undoing the current step or about the one-step
   * limit stay read-only (never a proof step); metaCapability wins the questionKind
   * when both appear so the note explains the one-step rule first. */
  const metaEdit = question && META_EDIT_RE.test(compact)
  const metaCapability = question && META_CAPABILITY_RE.test(compact)
  const completionClaim = !question && COMPLETION_CLAIM_PATTERNS.some((re) => re.test(compact))
  const imperativeComplete = !question && !completionClaim && IMPERATIVE_COMPLETE_RE.test(compact)
  const hasActionCue = ACTION_CUE_RE.test(compact) || TACTIC_WORD_RE.test(compact)
  const clauses = compact.split(/[，,；;。]/).map((part) => part.trim()).filter((part) => part !== '')
  /* Mentioned local names (binders whose identifier appears in the instruction). */
  const localNames = new Set()
  for (const goal of Array.isArray(goals) ? goals : []) {
    for (const binder of Array.isArray(goal?.binders) ? goal.binders : []) {
      if (typeof binder?.name === 'string' && binder.name !== '') localNames.add(binder.name)
    }
  }
  for (const binder of Array.isArray(binders) ? binders : []) {
    if (typeof binder?.name === 'string' && binder.name !== '') localNames.add(binder.name)
  }
  const mentions = identifiersOf(raw).filter((name) => localNames.has(name))
  let kind
  if (question) kind = 'question'
  else if (completionClaim) kind = 'completion-claim'
  else if (imperativeComplete) kind = 'imperative-complete'
  else if (!hasActionCue) kind = 'comment'
  else kind = 'single-step'
  return {
    ...base,
    kind,
    question,
    metaQuestion,
    metaEdit,
    metaCapability,
    completionClaim,
    imperativeComplete,
    mentions,
    clauses,
  }
}

/**
 * Turn one stored `proof_last_reject` record into a human explanation.
 * @param reject - `state.proof_last_reject` (or null).
 * @param goals - current goal list (for the remaining-goal count).
 * @returns `{summary, items: [{code, step, line, message}], hasRecord}`.
 */
export function summarizeReject(reject, goals = []) {
  const goalCount = Array.isArray(goals) ? goals.length : 0
  if (reject === null || typeof reject !== 'object') {
    return {
      summary: `最近没有拒绝记录；当前还差 ${goalCount} 个目标${goalCount > 0 ? '，可以点【下一步】看建议' : ''}。`,
      items: [],
      hasRecord: false,
    }
  }
  const diagnostics = Array.isArray(reject.diagnostics) ? reject.diagnostics : []
  const codes = diagnostics.map((item) => String(item?.code ?? '')).filter((code) => code !== '')
  const templates = []
  for (const code of codes) {
    const line = REJECT_TEMPLATES[code]
    if (line !== undefined && !templates.includes(line)) templates.push(line)
  }
  const stepText = snippet(reject.step, 60)
  const stepLabel = stepText !== '' ? `「${stepText}」` : '这一步'
  const summaryHead = templates.length > 0
    ? `上一步 ${stepLabel} 被拒：${templates.join(' ')}`
    : `上一步 ${stepLabel} 没通过内核检查（${codes[0] ?? '未给出诊断码'}）。`
  const tail = goalCount > 0
    ? ` 证明体仍停在第 ${Number.isInteger(reject.stage) ? reject.stage : '?'} 步，还差 ${goalCount} 个目标。`
    : ''
  const items = diagnostics.slice(0, 3).map((item) => {
    const entry = {
      code: String(item?.code ?? ''),
      message: snippet(item?.message, 180),
    }
    if (Number.isInteger(item?.step) && item.step > 0) entry.step = item.step
    if (Number.isInteger(item?.line) && item.line > 0) entry.line = item.line
    return entry
  })
  return { summary: summaryHead + tail, items, hasRecord: true }
}
