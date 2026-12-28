/**
 * #357 A: state-aware intent routing — pure table + Host↔service parity.
 *
 * Covers: factsOfState derivation; classifyIntent across the 4 state columns
 * (live/closed × pending/no-pending); chat/letter/tag/punctuation non-commands;
 * pending-suggestion matching for 「确认」; Host `decideFast` ↔ service
 * `classifyFast` agreement on the same (text, facts).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { classifyIntent, emptyFacts, factsOfState, matchingLastReject, matchingPendingSuggestion, normalizeIntentText } from '../lib/proof-intent.mjs'
import { classifyFast } from '../lib/quiz-proxy.mjs'
import { decideFast, loadQuizCore } from '../index.js'

const PROOF = 'set-theory/I.11/unit32-pointwise/isSup_pointwise'
const QID = 'I.11.pointwise-4'
const TEXT = { type: 'text', text: 'sokonanoda-dsh/proof-intent-test' }
const systemMsg = () => ({ role: 'system', content: [TEXT] })
const userMsg = (value) => ({ role: 'user', content: [{ type: 'text', text: value }] })

/* --- state fixtures (engine state JSON shapes; only the fields factsOfState reads matter) */

function liveState({ pending = true } = {}) {
  return {
    issued_qid: pending ? QID : null,
    issued_at: pending ? '2026-12-25T00:00:00Z' : null,
    issued_proof: PROOF,
    proof_body: ['unfold IsSup', 'constructor', 'unfold UpperBound'],
    proof_done: {},
    proof_stage: { [PROOF]: 3 },
    proof_skipped: [],
    last_card: 'proof',
    last_proof_close: null,
    proof_last_reject: null,
    proof_pending_suggestion: null,
    /* Engine `history` only records answered/skipped turns; a pending question
     * has no entry yet (same rule `engine.py` uses for `answered`). */
    history: [],
    skipped: [],
  }
}

function closedState({ pending = true } = {}) {
  return {
    issued_qid: pending ? QID : null,
    issued_at: pending ? '2026-12-25T00:00:00Z' : null,
    issued_proof: null,
    proof_body: [],
    proof_done: { [PROOF]: true },
    proof_stage: { [PROOF]: 3 },
    proof_skipped: [],
    last_card: 'proof',
    last_proof_close: { proofId: PROOF, stage: 3, body: ['unfold IsSup', 'constructor', 'unfold UpperBound'], at: '2026-12-25T00:01:00Z' },
    proof_last_reject: null,
    proof_pending_suggestion: null,
    history: [
      { qid: PROOF, kind: 'proof', stage: 3, solved: true, decision: 'mark-proof', at: '2026-12-25T00:01:00Z' },
    ],
    skipped: [],
  }
}

const STATES = {
  livePending: factsOfState(liveState({ pending: true })),
  livePlain: factsOfState(liveState({ pending: false })),
  closedPending: factsOfState(closedState({ pending: true })),
  closedPlain: factsOfState(closedState({ pending: false })),
  pendingChoice: factsOfState({ issued_qid: QID, issued_at: '2026-12-25T00:00:00Z', history: [], skipped: [], last_card: 'question' }),
  empty: emptyFacts(),
}

const PENDING_SUGGESTION = { step: "exact hwc' a", why: '假设 hwc\' 对 a 正好给出目标。', closes: true, family: 'pi-exact', source: 'advisor' }

function liveWithSuggestion(stage = 3) {
  const state = liveState({ pending: false })
  state.proof_stage = { [PROOF]: stage }
  state.proof_body = ['a', 'b', 'c'].slice(0, stage)
  state.proof_pending_suggestion = { proofId: PROOF, stage, suggestion: PENDING_SUGGESTION, at: '2026-12-25T00:02:00Z' }
  return factsOfState(state)
}

/* --- factsOfState */

test('factsOfState: live / closed / pending / last_card derivation', () => {
  const live = STATES.livePending
  assert.equal(live.proofLive, true)
  assert.equal(live.proofId, PROOF)
  assert.equal(live.proofStage, 3)
  assert.deepEqual(live.lastClosed, null)
  assert.equal(live.pendingQid, QID)
  assert.equal(live.pendingQidAnswered, false)
  assert.equal(live.lastCardWasProof, true)
  assert.equal(live.hasPriorStart, false)

  const liveNoPending = STATES.livePlain
  assert.equal(liveNoPending.pendingQid, '')
  assert.equal(liveNoPending.proofLive, true)

  const closed = STATES.closedPending
  assert.equal(closed.proofLive, false)
  assert.equal(closed.lastClosed.proofId, PROOF)
  assert.equal(closed.lastClosed.stage, 3)
  assert.equal(closed.pendingQid, QID)
  assert.equal(closed.lastCardWasProof, true)

  const answered = factsOfState({ issued_qid: QID, history: [{ qid: QID, kind: 'question', correct: true }], skipped: [] })
  assert.equal(answered.pendingQidAnswered, true)
  const skippedQid = factsOfState({ issued_qid: QID, history: [], skipped: [QID] })
  assert.equal(skippedQid.pendingQidSkipped, true)

  const pendingChoice = STATES.pendingChoice
  assert.equal(pendingChoice.proofLive, false)
  assert.deepEqual(pendingChoice.lastClosed, null)
  assert.equal(pendingChoice.lastCardWasProof, false)
  assert.equal(pendingChoice.pendingQid, QID)

  /* Old state without last_card: fall back to live/closed proof presence. */
  const oldLive = factsOfState({ issued_proof: 'P', proof_body: ['a'], proof_done: {} })
  assert.equal(oldLive.lastCardWasProof, true)
  const oldClosed = factsOfState({ proof_done: { P: true }, last_proof_close: { proofId: 'P', stage: 1, body: ['a'] } })
  assert.equal(oldClosed.lastCardWasProof, true)
  const oldChoice = factsOfState({ issued_qid: 'Q' })
  assert.equal(oldChoice.lastCardWasProof, false)
  /* Malformed / null → empty facts, never throws. */
  assert.deepEqual(factsOfState(null), emptyFacts())
  assert.deepEqual(factsOfState('nope'), emptyFacts())
  assert.deepEqual(factsOfState([]), emptyFacts())
})

test('factsOfState: pending suggestion / last reject are sanitized and stage-matched', () => {
  const live = liveWithSuggestion(3)
  assert.equal(live.proofPendingSuggestion.suggestion.step, "exact hwc' a")
  assert.equal(live.proofPendingSuggestion.suggestion.closes, true)
  const matched = matchingPendingSuggestion(live)
  assert.ok(matched !== null && matched.step === "exact hwc' a", 'same proof + stage matches')
  assert.equal(matchingPendingSuggestion({ ...live, proofStage: 4 }), null, 'different stage does not match')
  assert.equal(matchingPendingSuggestion(STATES.livePlain), null, 'no pending → null')

  const rejected = factsOfState({
    ...liveState({ pending: false }),
    proof_last_reject: { proofId: PROOF, stage: 3, instruction: 'exact', step: 'exact', diagnostics: [{ code: 'tactic-missing-arg', message: '缺少实参' }], at: '2026-12-25T00:03:00Z' },
  })
  assert.equal(rejected.lastProofReject.step, 'exact')
  assert.ok(matchingLastReject(rejected) !== null)
  assert.equal(matchingLastReject({ ...rejected, proofStage: 2 }), null)
  assert.equal(matchingLastReject(factsOfState(null)), null)
  /* Oversized diagnostic lists are bounded to 3; non-string junk is dropped. */
  const big = factsOfState({
    ...liveState({ pending: false }),
    proof_last_reject: {
      proofId: PROOF, stage: 3, instruction: 'x'.repeat(999), step: 'y'.repeat(999),
      diagnostics: [{ code: 'a' }, { code: 'b' }, { code: 'c' }, { code: 'd' }, null, 7],
    },
  })
  assert.equal(big.lastProofReject.diagnostics.length, 3)
  assert.equal(big.lastProofReject.instruction.length, 300)
  assert.equal(big.lastProofReject.step.length, 400)
})

/* --- table: 4 state columns × commands (≥30 rows) */

const TABLE = [
  /* text, livePending, livePlain, closedPending, closedPlain, extra */
  ['继续做题', 'continue', 'continue', 'continue', 'continue'],
  ['继续练习', 'continue', 'continue', 'continue', 'continue'],
  ['继续', 'continue', 'continue', 'continue', 'continue'],
  ['开始做题', 'continue', 'continue', 'continue', 'continue'],
  ['下一题', 'next-choice', 'next-choice', 'next-choice', 'next-choice'],
  ['下一道', 'next-choice', 'next-choice', 'next-choice', 'next-choice'],
  ['换一题', 'force-next-choice', 'force-next-choice', 'force-next-choice', 'force-next-choice'],
  ['再来一题', 'force-next-choice', 'force-next-choice', 'force-next-choice', 'force-next-choice'],
  ['退出证明', 'exit-proof', 'exit-proof', 'exit-proof', 'exit-proof'],
  ['先做选择题', 'exit-proof', 'exit-proof', 'exit-proof', 'exit-proof'],
  ['回到证明', 'resume-proof', 'resume-proof', 'resume-proof', 'resume-proof'],
  ['继续证明', 'resume-proof', 'resume-proof', 'resume-proof', 'resume-proof'],
  ['换题', 'proof-swap', 'proof-swap', 'proof-swap', 'proof-swap'],
  ['换一道证明题', 'proof-swap', 'proof-swap', 'proof-swap', 'proof-swap'],
  ['提示', 'proof-hint', 'proof-hint', 'chat', 'chat'],
  ['给点提示', 'proof-hint', 'proof-hint', 'chat', 'chat'],
  ['看提示', 'proof-hint', 'proof-hint', 'chat', 'chat'],
  ['提示一下', 'proof-hint', 'proof-hint', 'chat', 'chat'],
  ['下一步', 'consult:next', 'consult:next', 'chat', 'chat'],
  ['下一步做什么', 'consult:next', 'consult:next', 'chat', 'chat'],
  ['检查', 'consult:check', 'consult:check', 'consult:check', 'consult:check'],
  ['证完了吗？', 'consult:check', 'consult:check', 'consult:check', 'consult:check'],
  ['还差什么', 'consult:check', 'consult:check', 'consult:check', 'consult:check'],
  ['为什么错', 'consult:why', 'consult:why', 'chat', 'chat'],
  ['哪里错了', 'consult:why', 'consult:why', 'chat', 'chat'],
  ['撤销', 'rewind:step', 'rewind:step', 'reopen', 'reopen'],
  ['撤销一步', 'rewind:step', 'rewind:step', 'reopen', 'reopen'],
  ['回到第 2 步', 'rewind:2', 'rewind:2', 'reopen:2', 'reopen:2'],
  ['回到 2 步', 'rewind:2', 'rewind:2', 'reopen:2', 'reopen:2'],
  ['撤销闭合', 'chat', 'chat', 'reopen', 'reopen'],
  ['回到闭合前', 'chat', 'chat', 'reopen', 'reopen'],
  ['回到最初', 'reset:live', 'reset:live', 'reset:closed', 'reset:closed'],
  ['重来', 'reset:live', 'reset:live', 'reset:closed', 'reset:closed'],
  ['重做这题', 'reset:live', 'reset:live', 'reset:closed', 'reset:closed'],
  /* #363: read-only meta questions on a live proof; closed / no proof → chat. */
  ['这个能改吗', 'consult:meta-edit', 'consult:meta-edit', 'chat', 'chat'],
  ['能撤销吗', 'consult:meta-edit', 'consult:meta-edit', 'chat', 'chat'],
  ['可以改吗', 'consult:meta-edit', 'consult:meta-edit', 'chat', 'chat'],
  ['怎么改', 'consult:meta-edit', 'consult:meta-edit', 'chat', 'chat'],
  ['改一下上一步吗', 'consult:meta-edit', 'consult:meta-edit', 'chat', 'chat'],
  ['能不能撤销上一步', 'consult:meta-edit', 'consult:meta-edit', 'chat', 'chat'],
  ['改不了吗', 'consult:meta-edit', 'consult:meta-edit', 'chat', 'chat'],
  ['能改一下吗', 'consult:meta-edit', 'consult:meta-edit', 'chat', 'chat'],
  ['改一下可以吗', 'consult:meta-edit', 'consult:meta-edit', 'chat', 'chat'],
  ['能回到上一步吗', 'consult:meta-edit', 'consult:meta-edit', 'chat', 'chat'],
  ['能回到第3步吗', 'consult:meta-edit', 'consult:meta-edit', 'chat', 'chat'],
  ['一次只能走一步吗', 'consult:meta-capability', 'consult:meta-capability', 'chat', 'chat'],
  ['一次能走多步吗', 'consult:meta-capability', 'consult:meta-capability', 'chat', 'chat'],
  ['现在一次就能走一步tactic吗？谁限制的？', 'consult:meta-capability', 'consult:meta-capability', 'chat', 'chat'],
]

function expectedOf(token) {
  const [kind, action] = token.split(':')
  return { kind, action }
}

function describe(intent) {
  if (intent.kind === 'chat') return 'chat'
  if (intent.kind === 'rewind' || intent.kind === 'reopen') {
    if (intent.kind === 'rewind' && intent.action === 'stage') return 'rewind:' + intent.stage
    if (intent.kind === 'reopen' && Number.isInteger(intent.stage)) return 'reopen:' + intent.stage
    if (intent.kind === 'rewind') return 'rewind:step'
    return 'reopen'
  }
  if (intent.kind === 'reset') return 'reset:' + intent.action
  if (intent.kind === 'consult') return 'consult:' + intent.action
  return intent.kind
}

test('classifyIntent: 34 commands × 4 state columns (live/closed × pending/no-pending)', () => {
  for (const [text, ...expected] of TABLE) {
    const columns = ['livePending', 'livePlain', 'closedPending', 'closedPlain']
    columns.forEach((column, index) => {
      const intent = classifyIntent(text, STATES[column])
      assert.equal(describe(intent), expected[index],
        `「${text}」 in ${column}: expected ${expected[index]}, got ${describe(intent)} (${JSON.stringify(intent)})`)
    })
  }
})

test('classifyIntent: pending suggestion makes 「确认/用这个」 a confirm; otherwise re-consult', () => {
  const facts = liveWithSuggestion(3)
  for (const text of ['确认', '用这个', '按建议来', '就它', '确认提交', '用这个吧']) {
    const intent = classifyIntent(text, facts)
    assert.equal(intent.kind, 'consult', text)
    assert.equal(intent.action, 'confirm', text)
    assert.equal(intent.suggestion.step, "exact hwc' a")
    assert.equal(intent.confidence, 'high')
  }
  /* No pending → consult next (not a no-op confirm). */
  for (const text of ['确认', '用这个']) {
    const intent = classifyIntent(text, STATES.livePlain)
    assert.equal(intent.kind, 'consult')
    assert.equal(intent.action, 'next')
    assert.equal(intent.reason, 'confirm-without-pending')
  }
  /* Closed / no proof → chat (the old / model path). */
  assert.equal(classifyIntent('确认', STATES.closedPending).kind, 'chat')
  assert.equal(classifyIntent('确认', STATES.closedPlain).kind, 'chat')
  /* Stale pending (stage mismatch) falls back to consult next. */
  const stale = { ...facts, proofStage: 4 }
  assert.equal(classifyIntent('确认', stale).action, 'next')
})

test('classifyIntent: 「换题」 depends on the last card (proof card vs choice card)', () => {
  assert.equal(describe(classifyIntent('换题', STATES.livePlain)), 'proof-swap')
  assert.equal(describe(classifyIntent('换题', STATES.closedPlain)), 'proof-swap')
  assert.equal(describe(classifyIntent('换题', STATES.pendingChoice)), 'force-next-choice')
  assert.equal(describe(classifyIntent('换题', STATES.empty)), 'force-next-choice')
  /* Fresh empty state is NOT a proof turn: Host must not intercept it (see parity below). */
})

test('classifyIntent: chat / letters / tags / words containing command substrings stay chat', () => {
  const chatTexts = [
    '为什么这里要 intro', '这题怎么做？', '这个假设很强', '等一下', '帮我看看这个想法',
    '这个假设能改吗', '把目标改成什么', '能改一下这个吗', '撤回上一步',
    '继续把这个思路讲讲', '提示一下这里为什么用 hc', '下一步该怎么想？', '为什么这一步不对？',
    '我卡住了', '证明题卡片的后台是不是有问题', '走慢思考', '我不懂', '放弃', '给点思路', '给些提示',
    'A', 'B', 'C', 'D', 'a',
    '> I.1.sdiff-3', '> ' + PROOF + ' · 提示', '> ' + PROOF + ' · 提交这一步\nexact hwc\' a',
    '> ' + PROOF + ' · 下一步', '> ' + PROOF + ' · 撤销闭合', '> ' + PROOF + ' · 换题',
    '进度', '代码题', '证明题', '换一道代码题',
  ]
  for (const text of chatTexts) {
    assert.equal(classifyIntent(text, STATES.livePending).kind, 'chat', JSON.stringify(text) + ' must stay chat')
    assert.equal(classifyIntent(text, STATES.closedPlain).kind, 'chat', JSON.stringify(text) + ' must stay chat (closed)')
  }
  /* Known non-command edge: 「退出证明卡」 is NOT an alias (issue #315 test guards it). */
  assert.equal(classifyIntent('退出证明卡', STATES.livePlain).kind, 'chat')
  /* Empty / whitespace / bare punctuation. */
  for (const text of ['', '   ', '。', '？？？']) {
    assert.equal(classifyIntent(text, STATES.livePending).kind, 'chat')
  }
})

test('classifyIntent: full-width / punctuation / spacing / markdown-wrapped variants normalize', () => {
  assert.equal(normalizeIntentText('　下一题！　'), '下一题')
  assert.equal(normalizeIntentText('**继续做题**。'), '继续做题')
  assert.equal(normalizeIntentText('回到第２步？'), '回到第2步')
  assert.equal(normalizeIntentText('`撤销闭合`~'), '撤销闭合')
  const variants = [
    ['继续做题！', 'continue'], ['　继续做题　', 'continue'], ['**继续做题**', 'continue'],
    ['下一题。', 'next-choice'], ['下一道？', 'next-choice'],
    ['换一题！', 'force-next-choice'],
    ['回到证明。', 'resume-proof'],
    ['提示！', 'proof-hint'], ['给点提示~', 'proof-hint'],
    ['检查？', 'consult:check'], ['证完了吗！', 'consult:check'],
    ['下一步。', 'consult:next'], ['为什么错？', 'consult:why'],
    ['撤销一步！', 'rewind:step'], ['回到第 2 步。', 'rewind:2'],
    ['重来。', 'reset:live'],
    ['确认！', 'consult:next'],
  ]
  for (const [text, expected] of variants) {
    assert.equal(describe(classifyIntent(text, STATES.livePending)), expected, JSON.stringify(text))
  }
  /* 撤销闭合 is a closed-only command; punctuation normalizes the same way there. */
  for (const text of ['撤销闭合！', '　撤销闭合　', '**撤销闭合**。']) {
    assert.equal(describe(classifyIntent(text, STATES.closedPlain)), 'reopen', JSON.stringify(text))
  }
  /* Full-width digits in 「回到第 N 步」 (NFKC). */
  assert.equal(describe(classifyIntent('回到第２步', STATES.livePending)), 'rewind:2')
  assert.equal(describe(classifyIntent('回到第２步', STATES.closedPlain)), 'reopen:2')
  /* Curly quotes inside a step tag never reach intent; a tagged step is chat here and
   * classified by classifyProofFast instead (asserted below). */
  assert.equal(classifyIntent("> " + PROOF + " · 提交这一步\nexact hwc’ a", STATES.livePending).kind, 'chat')
})

/* --- Host ↔ service parity */

const INTENT_TO_FAST = {
  continue: 'next',
  'next-choice': 'next',
  'force-next-choice': 'next',
  'exit-proof': 'next',
  'proof-swap': 'proof-next',
  'resume-proof': 'proof-resume',
  'proof-hint': 'proof-hint',
  consult: 'proof-consult',
  rewind: 'proof-rewind',
  reopen: 'proof-reopen',
  reset: 'proof-rewind',
}

test('classifyFast: state-aware whitelist maps to the expected fast actions', () => {
  const cases = [
    ['继续做题', 'livePending', 'next', { noLesson: true, forceNext: false }],
    ['继续', 'livePending', 'next', { noLesson: false, forceNext: false }],
    ['下一题', 'livePlain', 'next', { noLesson: true, noProof: true, forceNext: false }],
    ['换一题', 'livePending', 'next', { noLesson: true, noProof: true, forceNext: true }],
    ['退出证明', 'livePending', 'next', { noLesson: true, noProof: true, forceNext: false }],
    ['回到证明', 'livePlain', 'proof-resume', { proofId: PROOF }],
    ['换题', 'livePlain', 'proof-next', { proofId: PROOF, swap: true }],
    ['换题', 'pendingChoice', 'next', { noLesson: true, noProof: true, forceNext: true }],
    ['提示', 'livePlain', 'proof-hint', { proofId: PROOF }],
    ['下一步', 'livePlain', 'proof-consult', { proofId: PROOF, kind: 'next' }],
    ['检查', 'closedPlain', 'proof-consult', { proofId: PROOF, kind: 'check' }],
    ['为什么错', 'livePlain', 'proof-consult', { proofId: PROOF, kind: 'why' }],
    ['确认', 'livePlain', 'proof-consult', { kind: 'next' }],
    ['撤销', 'livePlain', 'proof-rewind', { proofId: PROOF }],
    ['回到第 2 步', 'livePlain', 'proof-rewind', { proofId: PROOF, stage: 2 }],
    ['撤销闭合', 'closedPlain', 'proof-reopen', { proofId: PROOF }],
    ['回到第 2 步', 'closedPlain', 'proof-reopen', { proofId: PROOF, stage: 2 }],
    ['重来', 'livePlain', 'proof-rewind', { stage: 0, confirm: true }],
    ['重来', 'closedPlain', 'proof-rewind', { stage: 0, confirm: true }],
    ['这个能改吗', 'livePlain', 'proof-consult', { proofId: PROOF, kind: 'meta-edit' }],
    ['能撤销吗', 'livePending', 'proof-consult', { proofId: PROOF, kind: 'meta-edit' }],
    ['改不了吗', 'livePlain', 'proof-consult', { proofId: PROOF, kind: 'meta-edit' }],
    ['能改一下吗', 'livePlain', 'proof-consult', { proofId: PROOF, kind: 'meta-edit' }],
    ['改一下可以吗', 'livePlain', 'proof-consult', { proofId: PROOF, kind: 'meta-edit' }],
    ['能回到第3步吗', 'livePlain', 'proof-consult', { proofId: PROOF, kind: 'meta-edit' }],
    ['一次能走多步吗', 'livePlain', 'proof-consult', { proofId: PROOF, kind: 'meta-capability' }],
    ['一次只能走一步吗', 'livePlain', 'proof-consult', { proofId: PROOF, kind: 'meta-capability' }],
    ['现在一次就能走一步tactic吗？谁限制的？', 'livePlain', 'proof-consult', { proofId: PROOF, kind: 'meta-capability' }],
  ]
  for (const [text, stateName, type, fields] of cases) {
    const fast = classifyFast('quiz-auto', text, STATES[stateName])
    assert.ok(fast !== null, `「${text}」 in ${stateName} must classify`)
    assert.equal(fast.type, type, `「${text}」 in ${stateName}`)
    for (const [key, value] of Object.entries(fields)) {
      assert.deepEqual(fast[key], value, `「${text}」 in ${stateName}: fast.${key}`)
    }
  }
  /* Closed-card 「重来」 carries resetMode so the flow knows it came from a closed proof. */
  assert.equal(classifyFast('quiz-auto', '重来', STATES.closedPlain).resetMode, 'closed')
  assert.equal(classifyFast('quiz-auto', '重来', STATES.livePlain).resetMode, 'live')
  /* Plain hint command in closed state falls back to the legacy explain classifier
   * (Host decides whether to intercept via its explain gating). */
  assert.equal(classifyFast('quiz-auto', '给点提示', STATES.closedPlain).type, 'explain')
  /* 「确认」 with pending suggestion carries kind=confirm. */
  const confirmFast = classifyFast('quiz-auto', '确认', liveWithSuggestion(3))
  assert.equal(confirmFast.type, 'proof-consult')
  assert.equal(confirmFast.kind, 'confirm')
})

test('decideFast ↔ classifyFast parity on the same (text, facts) matrix', async () => {
  const core = await loadQuizCore()
  const messages = (text) => [systemMsg(), userMsg(text)]
  const columns = ['livePending', 'livePlain', 'closedPending', 'closedPlain']
  const texts = [
    '继续做题', '继续', '开始做题', '下一题', '下一道', '换一题', '退出证明', '先做选择题',
    '回到证明', '换题', '换一道证明题', '提示', '给点提示', '下一步', '检查', '证完了吗？',
    '为什么错', '撤销', '回到第 2 步', '撤销闭合', '重来', '重做这题', '确认', '给点思路',
    '这个能改吗', '能撤销吗', '怎么改', '一次能走多步吗', '这个假设能改吗',
    '改不了吗', '能改一下吗', '改一下可以吗', '能回到第3步吗', '一次只能走一步吗',
    '这个假设很强', 'A', '进度', '证明题',
  ]
  for (const column of columns) {
    const facts = STATES[column]
    for (const text of texts) {
      const intent = classifyIntent(text, facts)
      const serviceFast = classifyFast('quiz-auto', text, facts)
      const host = decideFast({ messages: messages(text) }, core, { facts })
      /* 1) service mapping agrees with the pure intent table. */
      if (intent.kind !== 'chat') {
        assert.equal(serviceFast.type, INTENT_TO_FAST[intent.kind],
          `service mapping for 「${text}」 in ${column} (intent ${intent.kind})`)
        if (intent.kind === 'consult') assert.equal(serviceFast.kind, intent.action)
      }
      /* 2) whenever Host intercepts, it routes to the exact same fast action. */
      if (host !== null) {
        assert.ok(serviceFast !== null, `Host intercepted 「${text}」 in ${column} but service classifies null`)
        assert.equal(host.fast.type, serviceFast.type, `type parity for 「${text}」 in ${column}`)
        if (serviceFast.type === 'next') {
          assert.equal(host.fast.noLesson, serviceFast.noLesson, `noLesson parity for 「${text}」 in ${column}`)
          assert.equal(host.fast.forceNext, serviceFast.forceNext, `forceNext parity for 「${text}」 in ${column}`)
          assert.equal(host.fast.noProof, serviceFast.noProof, `noProof parity for 「${text}」 in ${column}`)
        }
        if (serviceFast.kind !== undefined) assert.equal(host.fast.kind, serviceFast.kind, `kind parity for 「${text}」 in ${column}`)
      }
    }
  }
})

test('decideFast gating: proof actions require live/closed state; open explain stays with the model', async () => {
  const core = await loadQuizCore()
  const messages = (text) => [systemMsg(), userMsg(text)]
  const decide = (text, extras) => decideFast({ messages: messages(text) }, core, extras)

  /* Fresh session, no facts/extras: only explicit starts / readonly map / code open. */
  for (const text of ['继续做题', '开始做题', '下一题', '换一题', '换一道证明题', '证明题', '进度', '代码题']) {
    assert.ok(decide(text, {}) !== null, 'fresh session should intercept ' + text)
  }
  for (const text of ['继续', '换题', '提示', '给点提示', '下一步', '检查', '撤销', '撤销闭合', '重来', '确认',
    '这个能改吗', '能撤销吗', '一次能走多步吗']) {
    assert.equal(decide(text, {}), null, 'fresh session must send ' + text + ' to the model')
  }

  /* State-aware facts: the same commands are intercepted when the state admits them. */
  assert.equal(decide('换题', { facts: STATES.pendingChoice }).fast.type, 'next')
  assert.equal(decide('换题', { facts: STATES.livePlain }).fast.type, 'proof-next')
  assert.equal(decide('继续', { facts: STATES.livePending }).fast.type, 'next')
  assert.equal(decide('给点提示', { facts: STATES.livePending }).fast.type, 'proof-hint')
  assert.equal(decide('给点提示', { facts: STATES.closedPlain }), null, 'closed proof + fresh explain must go to the model')
  assert.equal(decide('给点提示', { facts: STATES.closedPending }).fast.type, 'explain',
    'closed proof + pending question keeps the quiz explain path')
  assert.equal(decide('给点思路', { facts: STATES.livePending }), null, 'open explain stays with the model while a proof is live')
  assert.equal(decide('给点思路', { facts: STATES.closedPending }).fast.type, 'explain')
  assert.equal(decide('下一步', { facts: STATES.closedPending }), null, '下一步 is live-only')
  assert.equal(decide('这个能改吗', { facts: STATES.livePlain }).fast.type, 'proof-consult')
  assert.equal(decide('这个能改吗', { facts: STATES.livePlain }).fast.kind, 'meta-edit')
  assert.equal(decide('这个能改吗', { facts: STATES.livePlain }).fast.instruction, '这个能改吗')
  assert.equal(decide('这个能改吗', { facts: STATES.closedPlain }), null, 'meta-edit is live-only (closed falls to the model)')
  assert.equal(decide('一次能走多步吗', { facts: STATES.livePending }).fast.kind, 'meta-capability')
  assert.equal(decide('能回到第3步吗', { facts: STATES.livePlain }).fast.kind, 'meta-edit')
  assert.equal(decide('改不了吗', { facts: STATES.livePlain }).fast.kind, 'meta-edit')
  assert.equal(decide('一次只能走一步吗', { facts: STATES.livePlain }).fast.kind, 'meta-capability')
  assert.equal(decide('这个假设能改吗', { facts: STATES.livePlain }), null, 'non-command question stays with the model')
  assert.equal(decide('检查', { facts: STATES.closedPending }).fast.type, 'proof-consult')
  assert.equal(decide('撤销闭合', { facts: STATES.closedPending }).fast.type, 'proof-reopen')
  assert.equal(decide('撤销闭合', { facts: STATES.livePending }), null, '撤销闭合 is closed-only')
  assert.equal(decide('A', { facts: STATES.livePending }).fast.type, 'answer', 'pending qid opens the quiz session')
  assert.equal(decide('A', { facts: STATES.livePlain }), null, 'letter needs an open quiz session (no pending qid / prior start)')

  /* Legacy extras (no `facts`) keep working: proofIssued gates proof actions, quizOpen gates letters. */
  assert.equal(decide('> ' + PROOF + ' · 提交这一步\nexact hwc\' a', { proofIssued: false }), null)
  assert.equal(decide('> ' + PROOF + ' · 提交这一步\nexact hwc\' a', { proofIssued: true }).fast.type, 'proof-step')
  assert.equal(decide('> ' + PROOF + ' · 提示', { proofIssued: false }), null)
  assert.equal(decide('> ' + PROOF + ' · 提示', { proofIssued: true }).fast.type, 'proof-hint')
  assert.equal(decide('> ' + PROOF + ' · 撤销闭合', { proofIssued: false }), null,
    'legacy proofIssued only does not prove a close record exists')
  assert.equal(decide('> ' + PROOF + ' · 撤销闭合', { facts: STATES.closedPlain }).fast.type, 'proof-reopen')
  assert.equal(decide('A', { quizOpen: true }).fast.type, 'answer')
  assert.equal(decide('给点提示', { proofIssued: true }).fast.type, 'proof-hint')
  assert.equal(decide('给点思路', { proofIssued: true }), null)
  assert.equal(decide('给点提示', { quizOpen: true }).fast.type, 'explain')
  assert.equal(decide('换题', { proofIssued: true }).fast.type, 'proof-next',
    'legacy proofIssued implies the last card was a proof → proof-swap')
})

test('decideFast: tagged proof actions are protocol and bypass the natural-language whitelist', async () => {
  const core = await loadQuizCore()
  const messages = (text) => [systemMsg(), userMsg(text)]
  const live = STATES.livePlain
  const closed = STATES.closedPlain
  const cases = [
    ['> ' + PROOF + ' · 下一步', live, 'proof-consult'],
    ['> ' + PROOF + ' · 检查', live, 'proof-consult'],
    ['> ' + PROOF + ' · 为什么错', live, 'proof-consult'],
    ['> ' + PROOF + ' · 撤销闭合', closed, 'proof-reopen'],
    ['> ' + PROOF + ' · 回到证明', closed, 'proof-resume'],
    ['> ' + PROOF + ' · 回到第 2 步', live, 'proof-rewind'],
    /* Tag `回到第 0 步` is a rewind tag; rewindFlow reopens a closed proof at stage 0. */
    ['> ' + PROOF + ' · 回到第 0 步', closed, 'proof-rewind'],
    ['> ' + PROOF + ' · 换题', live, 'proof-next'],
  ]
  for (const [text, facts, type] of cases) {
    const decision = decideFast({ messages: messages(text) }, core, { facts })
    assert.ok(decision !== null, text + ' must be intercepted')
    assert.equal(decision.fast.type, type, text)
  }
  /* `下一步`/`为什么错` tags on a closed proof stay read-only consult (the flow
   * returns a closed card with 【撤销闭合】, never writes); step/hint tags need live. */
  for (const text of ['> ' + PROOF + ' · 下一步', '> ' + PROOF + ' · 为什么错']) {
    const decision = decideFast({ messages: messages(text) }, core, { facts: closed })
    assert.ok(decision !== null && decision.fast.type === 'proof-consult', text)
  }
  for (const text of ['> ' + PROOF + ' · 提示', '> ' + PROOF + ' · 提交这一步\nexact hwc\' a']) {
    assert.equal(decideFast({ messages: messages(text) }, core, { facts: closed }), null, text)
  }
})
