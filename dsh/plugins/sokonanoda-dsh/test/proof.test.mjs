/**
 * Proof track tests (#299).
 *
 * Three layers:
 *  - pure classification: only explicit card actions are proof actions; ordinary
 *    chat text is never intercepted (the historical "every message became a
 *    step and advanced a stage" bug);
 *  - host decision gating: free text / tool-result continuations go to the
 *    model, proof actions only run while a proof is in flight;
 *  - the in-process service with the real course engine + real kernel:
 *    issue → append-only steps → kernel diagnostics keep the last good body →
 *    close records history → hint / rewind / skip; empty or non-step
 *    translations never advance a stage (no fake stages, #299).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  LEARN_CARD_TOOL_DECLARATION,
  composeReplyText,
  decideFast,
  findRepoRoot,
  loadQuizCore,
  toProxyMessages,
} from '../index.js'
import {
  asksToComplete,
  classifyProofFast,
  closedTranslatedNote,
  composeProofFile,
  countTopLevelStatements,
  createProofFlow,
  crossGoalGuard,
  editMetaNote,
  goalGuardNote,
  goalHeadKind,
  hasMultipleClauses,
  looksLikeExplicitTactic,
  mapDiagnosticsToSteps,
  normalizeProofInput,
  parseCardRewind,
  parseProofAction,
  partialNoteOf,
  precheckStep,
  proofCardPayload,
  proofLineMap,
  staleBodyOfDiagnostics,
  statementOf,
  stepOfLine,
  verdictOf,
  withPartialNote,
} from '../lib/proof-flow.mjs'
import { QUIZ_TURN_TYPES, isQuizTurnType, startQuizService } from '../lib/quiz-proxy.mjs'
import { analyzeInstruction } from '../lib/proof-instruction.mjs'

const core = await loadQuizCore()
const REPO = findRepoRoot()

/* Isolate any user-level state a library call might read. */
process.env.SOKO_DSH_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-proof-home-'))

const PROOF_ID = 'set-theory/I.1/unit104-classical/not_forall_imp_exists'

const text = (value) => [{ type: 'text', text: value }]
const systemMsg = (value = 'sokonanoda-dsh/proof-test') => ({ role: 'system', content: text(value) })
const userMsg = (value) => ({ role: 'user', content: text(value) })
const assistantMsg = (value) => ({ role: 'assistant', content: text(value) })
const toolMsg = (value) => ({ role: 'tool', content: text(value) })

/* ----------------------------------------------------------------- pure */

test('proof card payload never carries the course hints (思路/关键件)', () => {
  const payload = proofCardPayload({
    id: 'set-theory/I.1/unit104-classical/not_forall_imp_exists',
    title: '练习 6（L 类）：见证提取。 思路：用 Classical.byContradiction；关键件：Exists.intro',
    gloss: '练习 6：思路：假设不存在 P 的点',
    source: 'courses/set-theory/units/I.1/unit104-classical.sokonanoda:65',
    template: 'theorem not_forall_imp_exists : True := by\n  sorry',
  }, { goals: [], tactics: [], stage: 0 })
  assert.equal(payload.gloss, undefined, 'card must not carry the gloss (it holds hints)')
  const text = JSON.stringify(payload)
  assert.ok(!text.includes('思路') && !text.includes('关键件'), 'card payload must not leak hints: ' + text)
  assert.ok(!text.includes('假设不存在 P 的点'), 'card payload must not leak the hint body')
  assert.equal(payload.title, '见证提取', 'title must be trimmed to its first sentence')
})

test('proof bank keeps only proof-worthy exercises', () => {
  const bank = JSON.parse(fs.readFileSync(
    path.join(REPO, 'courses/set-theory/knowledge/data/proof-exercises.json'), 'utf8'))
  const ids = new Set((bank.exercises || []).map((exercise) => exercise.id))
  assert.equal(bank.exercises.length, 221, 'the proof bank keeps 221 proof-worthy exercises (#316)')
  assert.equal(bank.selection.rule,
    '(steps >= 2 AND markers >= 1) OR (steps >= 2 AND head_connectives >= 3) OR (term-mode AND head_connectives >= 4)')
  assert.equal(bank.selection.min_steps, 3)
  assert.ok(Array.isArray(bank.selection.markers) && bank.selection.markers.includes('Or.elim'))
  for (const kept of [
    'set-theory/I.1/unit104-classical/not_forall_imp_exists',
    'set-theory/I.1/unit03-union-inter-powerset/union_subset_iff',
    'set-theory/I.11/unit30-lattices/inf_empty_iff_top',
    'set-theory/I.11/unit30-lattices/sup_empty_iff_bot',
    'set-theory/I.11/unit30-lattices/sup_of_upperBounds_inf',
    'set-theory/I.11/unit30-lattices/sUnion_subset_iff',
    'set-theory/I.11/unit30-lattices/subset_sInter_iff',
  ]) {
    assert.ok(ids.has(kept), kept + ' must stay in the proof bank')
  }
  assert.ok(!ids.has('set-theory/I.1/unit01-sets-membership/mem_of_subset'),
    'a one-step exact exercise is a choice/code exercise, not a proof card')
  assert.ok(!ids.has('set-theory/I.1/unit02-subsets-empty/subset_refl'),
    'subset_refl (intro + exact) is mechanical and must be excluded')
  assert.equal([...ids].filter((id) => id.includes('/unit30-lattices/')).length, 7,
    'unit30-lattices keeps 7 proof-worthy exercises')
})

test('parseProofAction: only explicit card tags are actions', () => {
  assert.deepEqual(parseProofAction('> ' + PROOF_ID + ' · 提交这一步\n先拆箭头'),
    { action: 'step', proofId: PROOF_ID, body: '先拆箭头' })
  assert.equal(parseProofAction('> ' + PROOF_ID + ' · 提示').action, 'hint')
  assert.equal(parseProofAction('> ' + PROOF_ID + ' · 跳过').action, 'skip')
  assert.equal(parseProofAction('> ' + PROOF_ID + ' · 换题').action, 'swap')
  assert.equal(parseProofAction('> ' + PROOF_ID + ' · 撤销一步').action, 'rewind')
  assert.deepEqual(parseProofAction('> ' + PROOF_ID + ' · 回到第 2 步'),
    { action: 'rewind', proofId: PROOF_ID, body: '', stage: 2 })
  /* #314 转证明：选择题卡动作 tag（两个动词都认），不是自由文本「证明题」。 */
  assert.deepEqual(parseProofAction('> I.11.lattice-void-2 · 转证明题'),
    { action: 'to-proof', proofId: 'I.11.lattice-void-2', body: '' })
  assert.deepEqual(parseProofAction('> I.11.lattice-void-2 · 转证明'),
    { action: 'to-proof', proofId: 'I.11.lattice-void-2', body: '' })
  /* #299 现场：这些话以前全被当一步翻译、每句涨一阶段。 */
  for (const value of ['给我提示', '我不知道', '走慢思考', '退出证明卡', '放弃',
    '证明题卡片的后台是不是有问题', '进度', '这题怎么做？', '转证明', '转证明题',
    /* #315：选项末行「给点提示」等 explain 口令在证明语境里也不是证明动作。 */
    '给点提示', '给个提示', '来点提示', '给点思路', '给些提示', '提示一下', '提示下']) {
    assert.equal(parseProofAction(value), null, value + ' must not be a proof action')
    assert.equal(classifyProofFast('quiz-auto', value), null, value + ' must fall through to the model')
  }
  assert.equal(parseProofAction('> ' + PROOF_ID + ' · 随便说说'), null)
})

test('#315/#357: 短提示命令在证明在飞时走 proof-hint；开放式 explain 仍交主模型', () => {
  /* 真实教学流：历史里已有「开始做题」，证明在飞时再打短提示命令（不再只是全新会话）。 */
  const active = (value) => [
    systemMsg(), userMsg('开始做题'),
    assistantMsg('```learn-card\n{"kind":"question","payload":{}}\n```'), userMsg(value),
  ]
  /* #357 §3.2：短提示命令（提示/给点提示/看提示/提示一下…）在飞时走 proof-hint。 */
  for (const value of ['提示', '给点提示', '给个提示', '来点提示', '提示一下', '提示下']) {
    assert.equal(parseProofAction(value), null, value + ' must not parse as a proof action tag')
    assert.equal(classifyProofFast('quiz-auto', value), null, value + ' is state-aware intent, not a tag action')
    const decision = decideFast({ messages: active(value) }, core, { proofIssued: true })
    assert.ok(decision !== null && decision.fast.type === 'proof-hint',
      value + ' must route to proof-hint while a proof is in flight, got ' + JSON.stringify(decision === null ? null : decision.fast))
    const choice = decideFast({ messages: active(value) }, core, { proofIssued: false })
    if (value === '提示') {
      /* 裸「提示」只在证明在飞时是 proof-hint；无证明时不是旧 explain 口令（交主模型；
       * 测试夹具的空 options 题卡可能被当成开放题作答，故只要求不是 proof-hint/explain）。 */
      assert.ok(choice === null || choice.fast.type === 'open',
        '裸 提示 without a proof must not be a proof/explain fast turn, got ' + JSON.stringify(choice && choice.fast))
    } else {
      assert.ok(choice !== null && choice.fast.type === 'explain',
        value + ' must stay an explain turn when no proof is in flight, got ' + JSON.stringify(choice && choice.fast))
    }
  }
  /* 开放式 explain（给点思路 / 给些提示）仍交主模型（#315 边界保留）。 */
  for (const value of ['给点思路', '给些提示']) {
    assert.equal(parseProofAction(value), null, value + ' must not parse as a proof action')
    assert.equal(classifyProofFast('quiz-auto', value), null, value + ' must fall through to the model')
    assert.equal(decideFast({ messages: active(value) }, core, { proofIssued: true }), null,
      value + ' must stay a model turn even while a proof is in flight')
    const choice = decideFast({ messages: active(value) }, core, { proofIssued: false })
    assert.ok(choice !== null && choice.fast.type === 'explain',
      value + ' must stay an explain turn when no proof is in flight, got ' + JSON.stringify(choice && choice.fast))
  }
})

test('classifyProofFast: explicit commands only, other models pass through', () => {
  assert.equal(classifyProofFast('quiz-auto', '证明题').type, 'proof-next')
  assert.equal(classifyProofFast('quiz-auto', '出证明题').type, 'proof-next')
  assert.equal(classifyProofFast('quiz-auto', '证明题 ' + PROOF_ID).proofId, PROOF_ID)
  assert.equal(classifyProofFast('quiz-auto', '给我来道证明题').type, 'proof-next')
  assert.equal(classifyProofFast('quiz-auto', '证明题卡片的后台是不是有问题'), null)
  assert.equal(classifyProofFast('slow-model', '证明题'), null)
  /* #314 转证明题 ≡ 显式开局动作；裸 `> qid` 仍是 explain，不是 proof-switch。 */
  assert.deepEqual(classifyProofFast('quiz-auto', '> I.11.lattice-void-2 · 转证明题'),
    { type: 'proof-switch', fromQid: 'I.11.lattice-void-2' })
  assert.deepEqual(classifyProofFast('quiz-auto', '> I.11.lattice-void-2 · 转证明'),
    { type: 'proof-switch', fromQid: 'I.11.lattice-void-2' })
  assert.equal(classifyProofFast('slow-model', '> I.11.lattice-void-2 · 转证明题'), null)
  assert.equal(classifyProofFast('quiz-auto', '> I.11.lattice-void-2'), null)
  assert.equal(core.classifyFast('quiz-auto', '> I.11.lattice-void-2').type, 'explain')
  assert.ok(QUIZ_TURN_TYPES.includes('proof-step'))
  assert.ok(isQuizTurnType('proof-step'))
  assert.ok(isQuizTurnType('proof-next'))
  assert.ok(QUIZ_TURN_TYPES.includes('proof-switch'))
  assert.ok(isQuizTurnType('proof-switch'))
})

test('#361 手打「> <题号> + 换行 + 转证明」= 题卡【转证明】按钮：proof-switch，fromQid 来自题号', () => {
  const facts = {
    proofId: '', proofLive: false, proofStage: 0, proofDone: false, lastClosed: null,
    pendingQid: 'I.11.symdiff-sdiff-1', pendingQidAnswered: false, pendingQidSkipped: false,
    issuedCode: '', issuedCard: null, proofPendingSuggestion: null, lastProofReject: null,
    lastCardWasProof: false, lastCardKind: '', hasPriorStart: true,
  }
  const typed = [
    '> I.11.symdiff-4\n\n转证明',
    '> I.11.symdiff-4\n转证明',
    '> I.11.symdiff-4\n\n转证明题',
    '> I.11.symdiff-4\n转证明一下',
    '> I.11.symdiff-4\n转成证明',
    '> I.11.symdiff-4\n转成证明题',
    '> I.11.symdiff-4\n把这道题转成证明',
    '> I.11.symdiff-4\n转证明题吧！',
    '> I.11.symdiff-4\n转个证明题',
    '> I.11.symdiff-4\n帮我转证明',
  ]
  for (const text of typed) {
    assert.deepEqual(core.classifyFast('quiz-auto', text, facts),
      { type: 'proof-switch', fromQid: 'I.11.symdiff-4' }, JSON.stringify(text))
    assert.deepEqual(core.classifyFast('quiz-auto', text, null),
      { type: 'proof-switch', fromQid: 'I.11.symdiff-4' },
      'the no-facts Host/service call must route the same way: ' + JSON.stringify(text))
  }
  /* 按钮单行 tag 不回归；裸 tag 仍是 explain；长句/问句/无题号仍交模型。 */
  assert.deepEqual(core.classifyFast('quiz-auto', '> I.11.symdiff-4 · 转证明题', facts),
    { type: 'proof-switch', fromQid: 'I.11.symdiff-4' })
  assert.deepEqual(core.classifyFast('quiz-auto', '> I.11.symdiff-4 · 转证明', facts),
    { type: 'proof-switch', fromQid: 'I.11.symdiff-4' })
  assert.deepEqual(core.classifyFast('quiz-auto', '> I.11.symdiff-4', facts),
    { type: 'explain', qid: 'I.11.symdiff-4' })
  for (const text of [
    '> I.11.symdiff-4\n转证明题怎么做',
    '> I.11.symdiff-4\n转证明和反证有什么区别',
    '> I.11.symdiff-4\n能转证明吗',
    '转证明',
  ]) {
    assert.equal(core.classifyFast('quiz-auto', text, facts), null,
      JSON.stringify(text) + ' must stay off the fast path')
  }
})

test('composeProofFile: header + accepted steps + a trailing sorry', () => {
  const template = 'import lib.Set\n\ntheorem t (A : Set Nat) : A ⊆ A := by\n  sorry\n'
  const file = composeProofFile(template, ['  intro x hx', '  exact hx'])
  assert.ok(file.trimEnd().endsWith('exact hx\n  sorry'))
  assert.ok(file.includes(':= by\n  intro x hx\n  exact hx'))
  assert.equal(statementOf(template), 'theorem t (A : Set Nat) : A ⊆ A')
})

test('composeProofFile: 单 bullet 步骤展平（#319），多 bullet 原样，显式 sorry 缩进', () => {
  const template = 'import lib.Set\n\ntheorem t (A : Set Nat) : A ⊆ A := by\n  sorry\n'
  const flat = composeProofFile(template, ['constructor', '  · intro h c', 'apply And.right h c'])
  assert.ok(flat.includes('constructor\nintro h c\napply And.right h c'))
  assert.ok(!flat.includes('·'), 'a single bullet branch must be flattened out of the body')
  const multi = composeProofFile(template, ['constructor\n  · intro h c\n  · intro h2 c2'])
  assert.ok(multi.includes('constructor\n  · intro h c\n  · intro h2 c2'),
    'multiple bullets must stay verbatim for goalsOf deep/flat reads')
  const indented = composeProofFile(template, ['constructor', '  · intro h c'], 4)
  assert.ok(indented.trimEnd().endsWith('intro h c\n    sorry'),
    'an explicit sorryIndent must place the trailing sorry: ' + JSON.stringify(indented))
})

test('反馈证明卡 bug 前缀不是证明动作：不进快路径，交给主模型', () => {
  const feedback = '反馈证明卡 bug（' + PROOF_ID + '，阶段 2）：目标里的 h 不在作用域'
  assert.equal(parseProofAction(feedback), null)
  assert.equal(classifyProofFast('quiz-auto', feedback), null)
  assert.equal(core.classifyFast('quiz-auto', feedback), null)
  assert.equal(decideFast({ messages: [systemMsg(), userMsg(feedback)] }, core,
    { proofIssued: true, quizOpen: true }), null)
  assert.equal(isQuizTurnType('proof-feedback'), false)
})

test('decideFast: free text and tool continuations go to the model; actions need a proof in flight', () => {
  const only = (value) => [systemMsg(), userMsg(value)]
  const active = (value) => [systemMsg(), userMsg('开始做题'), assistantMsg('…'), userMsg(value)]
  for (const value of ['给我提示', '走慢思考', '我不懂', '退出证明卡', '放弃',
    '证明题卡片的后台是不是有问题', '给点思路', '给些提示']) {
    /* 用已开启会话的历史（不是空会话）——否则 `!priorStart` 分支会让本断言空转。 */
    const decision = decideFast({ messages: active(value) }, core, { proofIssued: true })
    assert.equal(decision, null, value + ' must be a model turn even when a proof is in flight')
  }
  /* #357：短提示命令在证明在飞时是本地 proof-hint（见上一条测试），不再落到模型。 */
  for (const value of ['给点提示', '给个提示']) {
    const decision = decideFast({ messages: active(value) }, core, { proofIssued: true })
    assert.ok(decision !== null && decision.fast.type === 'proof-hint',
      value + ' must route to proof-hint while a proof is in flight')
  }
  const action = only('> ' + PROOF_ID + ' · 提交这一步\n先拆')
  assert.equal(decideFast({ messages: action }, core, { proofIssued: false }), null,
    'an action without an in-flight proof must not run')
  const withProof = decideFast({ messages: action }, core, { proofIssued: true })
  assert.equal(withProof === null ? null : withProof.fast.type, 'proof-step')
  const start = only('证明题')
  const startDecision = decideFast({ messages: start }, core, { proofIssued: false })
  assert.equal(startDecision === null ? null : startDecision.fast.type, 'proof-next')
  /* #314：转证明题是显式开局动作——没有在飞证明也放行。 */
  const switchTurn = only('> I.11.lattice-void-2 · 转证明题')
  const switchDecision = decideFast({ messages: switchTurn }, core, { proofIssued: false })
  assert.equal(switchDecision === null ? null : switchDecision.fast.type, 'proof-switch')
  assert.equal(switchDecision.fast.fromQid, 'I.11.lattice-void-2')
  const toolTurn = [systemMsg(), toolMsg('{"ok":true}')]
  assert.equal(decideFast({ messages: toolTurn }, core, { proofIssued: true }), null)
})

test('precheckStep: Lean 4 写法（h.elim / simp / rw）在子集里直接被点名', () => {
  /* 用户 2026-12-15：`h.elim` 是 Lean 4 语法，但本子集不支持；快思考要先自查再交内核。 */
  assert.deepEqual(precheckStep('exact h.elim').map((d) => d.code), ['subset-dot-elim'])
  assert.deepEqual(precheckStep('exact Or.elim h (fun a => a) (fun b => b)'), [],
    'Or.elim 的显式应用必须放行')
  assert.deepEqual(precheckStep('cases h with\n  | inl hA => exact hA\n  | inr hB => exact hB'), [],
    'cases … with 必须放行')
  assert.deepEqual(precheckStep('exact And.left h'), [], 'And.left 不是 dot-elim')
  assert.deepEqual(precheckStep('exact Exists.elim h (fun x hx => hx)'), [], 'Exists.elim 不是 dot-elim')
  assert.deepEqual(precheckStep('exact Not.elim h ha'), [], 'Not.elim 不是 dot-elim')
  assert.deepEqual(precheckStep('exact False.elim h'), [], 'False.elim 不是 dot-elim')
  assert.deepEqual(precheckStep('simp').map((d) => d.code), ['subset-lean-only'])
  assert.deepEqual(precheckStep('exact? h').map((d) => d.code), ['subset-lean-only'])
  assert.deepEqual(precheckStep('apply? h').map((d) => d.code), ['subset-lean-only'])
  assert.deepEqual(precheckStep('rw [h]').map((d) => d.code), ['subset-rename'])
  assert.deepEqual(precheckStep('intro x hx'), [])
})

test('precheckStep: 翻译器拿 sorry 占位「分情况讨论」会被拦（除非学习者明说占位）', () => {
  const step = 'have hgoal : x ∈ (A ∩ B)ᶜ := by\n  cases h with\n  | inl hA => sorry\n  | inr hB => sorry'
  assert.deepEqual(precheckStep(step, '对 h 分情况讨论').map((d) => d.code), ['subset-sorry'])
  assert.deepEqual(precheckStep(step, '先 sorry 占位吧').map((d) => d.code), [],
    'learner explicitly asked for a placeholder ⇒ allowed')
  assert.deepEqual(precheckStep(step, '').map((d) => d.code), ['subset-sorry'])
})

/* ------------------------------------------------------------ service */

function fenceCard(replyText) {
  const match = /```learn-card\n([\s\S]*?)\n```/.exec(String(replyText))
  assert.ok(match !== null, 'reply must contain one learn-card fence: ' + String(replyText).slice(0, 200))
  const card = JSON.parse(match[1])
  assert.ok(card.kind === 'proof' || card.kind === 'goal', 'unexpected card kind ' + card.kind)
  return card
}

/** #324：过程卡（goal）与初始 proof 卡保留同一份题面（出处 / 干净标题 / 定理声明）。 */
function assertGoalKeepsProblem(goalCard, proofCard) {
  assert.equal(goalCard.kind, 'goal')
  for (const field of ['source', 'title', 'statement']) {
    assert.equal(goalCard.payload[field], proofCard.payload[field],
      'goal card must keep ' + field + ' identical to the proof card')
  }
}

async function startService(t, translate, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-proof-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const service = await startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dir, 'quiz'),
    runDir: path.join(dir, 'logs'),
    cardsMode: 'learn',
    orderMode: options.orderMode || 'adaptive',
    proofTranslator: translate,
  })
  t.after(() => service.close())
  const stateFile = path.join(dir, 'quiz', 'default.json')
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  const history = [systemMsg()]
  const payloads = []
  const send = async (value) => {
    history.push(userMsg(value))
    const payload = await (await fetch(`${service.url}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'quiz-auto',
        stream: false,
        tools: [LEARN_CARD_TOOL_DECLARATION],
        messages: toProxyMessages({ sessionId: 'proof-test', messages: history }, core),
        proofRoute: { provider: 'test-provider', model: 'test-model', reasoningEffort: 'max' },
        proofSessionId: 'proof-test',
      }),
    })).json()
    payloads.push(payload)
    const reply = composeReplyText(payload)
    history.push(assistantMsg(reply))
    return reply
  }
  return { service, stateFile, readState, send, dir, payloads }
}

test('service: issue → append-only steps → close records history; empty/non-step never advances', async (t) => {
  const calls = []
  let translation = JSON.stringify({ step: '  apply Classical.byContradiction (∃ (x : α), P x)\n  intro hne', note: '反证' })
  const branch = await startService(t, async (request) => {
    calls.push(request)
    return translation
  })
  const { readState, send } = branch

  const proofCard = fenceCard(await send('证明题 ' + PROOF_ID))
  assert.equal(proofCard.kind, 'proof')
  assert.equal(proofCard.payload.id, PROOF_ID)
  assert.equal(proofCard.payload.stage, 0)
  assert.ok(proofCard.payload.statement.includes('theorem not_forall_imp_exists'))
  /* #325：按钮文案简化为【提交】，题面提示同步；协议 tag 仍是 提交这一步（下面的 send 不变）。 */
  assert.ok(String(proofCard.payload.ask).includes('点【提交】'), 'proof ask must point at the short 提交 label: ' + proofCard.payload.ask)
  assert.ok(!String(proofCard.payload.ask).includes('提交这一步'), 'proof ask must not use the old 提交这一步 label: ' + proofCard.payload.ask)
  assert.equal(readState().issued_proof, PROOF_ID)

  const stepCard = fenceCard(await send('> ' + PROOF_ID + ' · 提交这一步\n先反证'))
  assert.equal(stepCard.kind, 'goal')
  assert.equal(stepCard.payload.status, 'open')
  assert.equal(stepCard.payload.stage, 1)
  /* #324：过程卡保留题面（与 proof 卡同源），且不夹带 hints / solution。 */
  assertGoalKeepsProblem(stepCard, proofCard)
  assert.ok(String(stepCard.payload.statement).includes('theorem not_forall_imp_exists'))
  assert.equal(stepCard.payload.hints, undefined, 'goal card must not carry course hints by default')
  assert.equal(stepCard.payload.solution, undefined, 'goal card must never carry the solution')
  assert.deepEqual(readState().proof_body, ['apply Classical.byContradiction (∃ (x : α), P x)\n  intro hne'])
  assert.equal((readState().proof_stage || {})[PROOF_ID], 1)
  assert.ok(calls.length >= 1, 'the flow must ask the host translator once')
  assert.equal(calls[0].provider, 'test-provider')
  assert.equal(calls[0].purpose, 'proof-translate')
  assert.ok(String(calls[0].system).includes('只**追加**'), 'translator prompt pins append-only')
  /* #309: Or.elim argument order is Lean 4's (h first); the prompt teaches the new tactic form */
  assert.ok(String(calls[0].system).includes('apply Or.elim h'), 'translator prompt teaches Lean-4 Or.elim order')
  assert.ok(!String(calls[0].system).includes('apply @Or.elim'), 'translator prompt must not teach the old @Or.elim workaround')
  /* #310: subset whitelist + one-step-only + decompose-only */
  assert.ok(String(calls[0].system).includes('只做学习者指定的这一步'), 'translator prompt pins one-step-only')
  assert.ok(String(calls[0].system).includes('只输出分解目标的那一步'), 'translator prompt pins decompose-only for 分情况讨论')
  assert.ok(String(calls[0].system).includes('h.elim'), 'translator prompt blacklists Lean-4 dot-elim')
  assert.ok(!String(calls[0].system).includes('rw / rfl'), 'translator prompt must not whitelist rw (not in the subset)')

  /* historical bug: a non-step ("给我讲讲") must not advance a stage */
  translation = '{"step":"","note":"这不是一步"}'
  const before = readState()
  const noteCard = fenceCard(await send('> ' + PROOF_ID + ' · 提交这一步\n给我讲讲'))
  assert.equal(noteCard.payload.status, 'note')
  assertGoalKeepsProblem(noteCard, proofCard)
  assert.deepEqual(readState().proof_body, before.proof_body)
  assert.equal((readState().proof_stage || {})[PROOF_ID], 1)

  /* a kernel-rejected step keeps the last good body */
  translation = '{"step":"  exact no_such_lemma","note":""}'
  const beforeReject = readState()
  const rejected = fenceCard(await send('> ' + PROOF_ID + ' · 提交这一步\n乱写一个'))
  assert.equal(rejected.payload.status, 'rejected')
  assertGoalKeepsProblem(rejected, proofCard)
  assert.ok((rejected.payload.diagnostics || []).length >= 1)
  assert.deepEqual(readState().proof_body, beforeReject.proof_body)

  /* finishing the proof: closed card + history entry on the same table */
  translation = JSON.stringify({ step: '  apply h\n  intro x hpx\n  exact hne (Exists.intro x hpx)', note: '收尾' })
  const closed = fenceCard(await send('> ' + PROOF_ID + ' · 提交这一步\n用两个假设收尾'))
  assert.equal(closed.payload.status, 'closed')
  assertGoalKeepsProblem(closed, proofCard)
  assert.ok(String(closed.payload.statement).includes('theorem not_forall_imp_exists'))
  assert.equal(closed.payload.tactics.length, 2)
  const after = readState()
  assert.equal(after.proof_done[PROOF_ID], true)
  assert.equal(after.issued_proof, null)
  assert.deepEqual(after.proof_body, [])
  const entry = after.history.filter((item) => item.kind === 'proof').pop()
  assert.equal(entry.qid, PROOF_ID)
  assert.equal(entry.solved, true)
  assert.equal(entry.stage, 2)

  /* 用户 2026-12-17：「增加继续做题按钮」——闭合卡按钮发**纯文本** `继续做题`（quiz 快路径
   * `next` + noLesson），回到普通做题（选择题），不是再发一张证明卡。 */
  const nextReply = await send('继续做题')
  const nextMatch = /```learn-card\n([\s\S]*?)\n```/.exec(nextReply)
  assert.ok(nextMatch !== null, '继续做题 after a closed proof must return a card: ' + String(nextReply).slice(0, 200))
  const nextCard = JSON.parse(nextMatch[1])
  assert.equal(nextCard.kind, 'question', '继续做题 must return to a choice question, got ' + nextCard.kind)
  assert.equal(readState().issued_proof, null, 'no proof in flight after 继续做题')
})

test('service: hint / rewind / skip are explicit actions on the same engine state', async (t) => {
  /* 提示要从课程数据集读——`not_forall_imp_exists` 的 dataset hints 是空表（它的说明在单元注释里），
   * 所以这条用 union_subset_iff：它有完整三层课程提示，同时也在新题库里（有证明含量）。 */
  const HINT_PROOF_ID = 'set-theory/I.1/unit03-union-inter-powerset/union_subset_iff'
  const branch = await startService(t, async () => '{"step":"","note":""}')
  const { stateFile, readState, send } = branch
  const proofCard = fenceCard(await send('证明题 ' + HINT_PROOF_ID))
  const proofId = proofCard.payload.id
  assert.equal(proofId, HINT_PROOF_ID)

  const hint = fenceCard(await send('> ' + proofId + ' · 提示'))
  assert.equal(hint.kind, 'goal')
  assertGoalKeepsProblem(hint, proofCard)
  assert.ok(Array.isArray(hint.payload.hints))
  assert.ok(hint.payload.hints.length >= 1, 'course hints are served from the dataset')

  const rewound = fenceCard(await send('> ' + proofId + ' · 撤销一步'))
  assert.equal(rewound.kind, 'proof')
  assert.deepEqual(readState().proof_body, [])

  /* #324：skip 卡的题面查询必须只读——不切走当前在飞的另一道证明、不丢它的 proof_body。 */
  const OTHER = 'set-theory/I.1/unit104-classical/not_forall_imp_exists'
  const seeded = readState()
  seeded.issued_proof = OTHER
  seeded.proof_body = ['  intro x']
  fs.writeFileSync(stateFile, JSON.stringify(seeded))

  const skipped = fenceCard(await send('> ' + proofId + ' · 跳过'))
  assert.equal(skipped.payload.status, 'skipped')
  assertGoalKeepsProblem(skipped, proofCard)
  assert.ok(readState().proof_skipped.includes(proofId))
  const afterSkip = readState()
  assert.equal(afterSkip.issued_proof, OTHER,
    'skip read-only lookup must not switch away the in-flight proof')
  assert.deepEqual(afterSkip.proof_body, ['  intro x'],
    'skip read-only lookup must not drop the in-flight proof_body')
})

function seedState(stateFile, extra) {
  fs.mkdirSync(path.dirname(stateFile), { recursive: true })
  fs.writeFileSync(stateFile, JSON.stringify(Object.assign({
    issued_qid: 'I.11.symdiff-sdiff-1',
    issued_code: null,
    history: [],
    flow: { served: 0, lastExercise: 0 },
    issued_proof: null,
    proof_body: [],
    proof_done: {},
    proof_skipped: [],
  }, extra)))
}

/* #361 现场脚本化转证明（proof-from-choice）：选择题 qid → source/题干+正确选项
 * 现场派生定理（I.11.symdiff-4 → symmDiff_univ），不做题库对应/同章替代/跨章 fallback。 */
const SYMDIFF_HISTORY = ['I.11.symdiff-1', 'I.11.symdiff-2', 'I.11.symdiff-3']
  .map((qid) => ({ qid, choice: 1, correct: true, at: '2020-01-01T00:00:00Z' }))
const SYMDIFF_SEED = {
  order_mode: 'sequential',
  issued_qid: 'I.11.symdiff-sdiff-1',
  issued_code: null,
  history: SYMDIFF_HISTORY,
  flow: { served: 0, lastExercise: 0 },
  issued_proof: null,
  proof_body: [],
  proof_done: {},
  proof_skipped: [],
  skipped: ['I.11.symdiff-4'],
}
const SYMDIFF_TYPED = '> I.11.symdiff-4\n\n转证明'
const SYMDIFF_BUTTON = '> I.11.symdiff-4 · 转证明题'
const SYMDIFF_DERIVED = 'from-choice/I.11.symdiff-4/symmDiff_univ'

test('#361 service: 按钮与手打转证明 → 现场派生 symmDiff_univ（原题 qid+题干+正确选项+定理），逐字一致', async (t) => {
  let translatorCalls = 0
  const branch = await startService(t, async () => {
    translatorCalls += 1
    return '{"step":"","note":""}'
  })
  const { stateFile, readState, send, payloads } = branch
  seedState(stateFile, SYMDIFF_SEED)
  const typedReply = await send(SYMDIFF_TYPED)
  const typedCard = fenceCard(typedReply)
  assert.equal(typedCard.kind, 'proof')
  assert.equal(typedCard.payload.id, SYMDIFF_DERIVED)
  assert.equal(typedCard.payload.derived, true)
  assert.equal(typedCard.payload.fromChoice, 'I.11.symdiff-4')
  assert.equal(typedCard.payload.theorem, 'symmDiff_univ')
  assert.equal(typedCard.payload.reading, 'A △ univ = Aᶜ')
  assert.equal(typedCard.payload.title, 'I.11.symdiff-4 · 全集是补（方程形态）')
  assert.ok(String(typedCard.payload.source).endsWith('unit46-symmetric-difference.sokonanoda:130'),
    'source must be the chosen theorem line: ' + typedCard.payload.source)
  assert.ok(String(typedCard.payload.statement).includes('theorem symmDiff_univ'))
  assert.ok(String(typedCard.payload.statement).includes('symmDiff α A (@Set.univ α)'))
  const choice = typedCard.payload.choice
  assert.equal(choice.qid, 'I.11.symdiff-4')
  assert.ok(String(choice.prompt).includes('A △ univ'), 'choice.prompt keeps original stem')
  assert.ok(String(choice.answerText).includes('Aᶜ'), 'choice.answerText keeps correct option')
  /* 卡前说明：原题 qid + 题干 + 正确选项 + 现场转出的定理/读法；不再有「暂无对应 / 同章替代」。 */
  for (const part of [
    '原选择题「I.11.symdiff-4」：', '`A △ univ` 与下面哪个集合相等？', '正确选项：B. `Aᶜ`',
    '读作 `A △ univ = Aᶜ`', '现场转出的证明题：`symmDiff_univ`', '下面证明的是原题对应的定理',
  ]) {
    assert.ok(String(typedReply).includes(part), 'lead-in must include ' + part + ': ' + String(typedReply).slice(0, 260))
  }
  assert.ok(!/暂无对应|同章替代|I\.1\//.test(String(typedReply)), 'must not be the old fallback/substitute: ' + String(typedReply).slice(0, 260))
  let state = readState()
  assert.equal(state.issued_qid, 'I.11.symdiff-sdiff-1', 'issued_qid must stay on the choice question')
  assert.equal(state.issued_proof, SYMDIFF_DERIVED)
  assert.deepEqual(state.proof_body, [])
  assert.equal(state.last_decision.reason, 'proof-switch')
  assert.equal(state.last_decision.from, 'I.11.symdiff-4')
  assert.equal(state.last_decision.proofId, SYMDIFF_DERIVED)
  assert.equal(state.last_decision.derived, true)
  assert.equal(state.last_decision.theorem, 'symmDiff_univ')
  assert.equal(state.last_decision.fallback, undefined, 'no same-chapter fallback marker')
  assert.equal(state.last_card, 'proof')
  assert.ok(state.derived_proofs && state.derived_proofs[SYMDIFF_DERIVED], 'derived proof is stashed in state.derived_proofs')
  const derivedTpl = state.derived_proofs[SYMDIFF_DERIVED].template
  assert.ok(String(derivedTpl).includes('def symmDiff'),
    'derived template must include the unit-local def symmDiff so it elaborates')
  assert.ok(!String(derivedTpl).includes('symmDiff_univ_apply'),
    'earlier exercise lemmas must not be smuggled into the template')
  assert.ok(!String(derivedTpl).includes('symmDiff_self'),
    'earlier exercise lemmas must not be smuggled into the template')
  const typedMeta = payloads.at(-1).quiz_meta
  assert.equal(typedMeta.source, 'proof-switch')
  assert.equal(typedMeta.from, 'I.11.symdiff-4')
  assert.equal(typedMeta.derived, true)
  assert.equal(typedMeta.theorem, 'symmDiff_univ')
  assert.equal(typedMeta.choiceQid, 'I.11.symdiff-4')
  assert.equal(translatorCalls, 0, '转证明 is an engine script; it must not call the translator')

  /* 题卡【转证明】按钮发的是同一动作（单行 `> qid · 转证明题`）：同 seed 下回复与状态一致。 */
  seedState(stateFile, SYMDIFF_SEED)
  const buttonReply = await send(SYMDIFF_BUTTON)
  assert.equal(buttonReply, typedReply, '手打「tag + 换行 + 转证明」与按钮 tag 的回复必须逐字一致')
  assert.equal(fenceCard(buttonReply).payload.id, SYMDIFF_DERIVED)
  const buttonState = readState()
  assert.equal(buttonState.issued_qid, 'I.11.symdiff-sdiff-1')
  assert.equal(buttonState.issued_proof, SYMDIFF_DERIVED)
  assert.equal(buttonState.last_decision.reason, 'proof-switch')
  assert.equal(buttonState.last_decision.from, 'I.11.symdiff-4')
  assert.equal(buttonState.last_decision.derived, true)
  assert.equal(translatorCalls, 0)

  /* 其它现场：I.11.symdiff-3（source 行 104）→ symmDiff_self；多 source I.11.symdiff-sdiff-1
   * （unit46:40 是 def；第二段 unit28:59 同块 60 行）→ sdiff_eq_inter_compl（block）。 */
  seedState(stateFile, { ...SYMDIFF_SEED, issued_qid: 'I.11.symdiff-sdiff-1' })
  const selfReply = await send('> I.11.symdiff-3\n\n转证明')
  const selfCard = fenceCard(selfReply)
  assert.equal(selfCard.payload.id, 'from-choice/I.11.symdiff-3/symmDiff_self')
  assert.equal(selfCard.payload.reading, 'A △ A = ∅')
  assert.ok(String(selfReply).includes('原选择题「I.11.symdiff-3」'))
  assert.ok(String(selfReply).includes('正确选项：D. `∅`'))
  assert.ok(String(selfReply).includes('现场转出的证明题：`symmDiff_self`（`A △ A = ∅`）'))
  assert.ok(String(selfReply).includes('symmDiff α A A = (fun (_ : α) => False)'))
  seedState(stateFile, { ...SYMDIFF_SEED })
  const multiReply = await send('> I.11.symdiff-sdiff-1 · 转证明题')
  const multiCard = fenceCard(multiReply)
  assert.equal(multiCard.payload.id, 'from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl')
  assert.equal(multiCard.payload.theorem, 'sdiff_eq_inter_compl')
  assert.equal(multiCard.payload.reading, 'A △ B = (A ∪ B) ∩ (A ∩ B)ᶜ')
  assert.ok(String(multiReply).includes('原选择题「I.11.symdiff-sdiff-1」'))
  assert.ok(String(multiReply).includes('把 `A △ B` 写成'))
  assert.ok(String(multiReply).includes('现场转出的证明题：`sdiff_eq_inter_compl`（`A △ B = (A ∪ B) ∩ (A ∩ B)ᶜ`）'))
  const multiState = readState()
  assert.equal(multiState.issued_qid, 'I.11.symdiff-sdiff-1')
  assert.equal(multiState.issued_proof, 'from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl')
  assert.equal(multiState.last_decision.reason, 'proof-switch')
  assert.equal(multiState.last_decision.from, 'I.11.symdiff-sdiff-1')
  assert.equal(multiState.last_decision.derived, true)
  assert.equal(multiState.last_decision.theorem, 'sdiff_eq_inter_compl')
  assert.equal(translatorCalls, 0)
})

test('#361 service: 在飞别的证明被切到派生题（replaced）；再发同一 tag ⇒ resume 保 body，卡面仍带原题', async (t) => {
  let translatorCalls = 0
  const branch = await startService(t, async () => {
    translatorCalls += 1
    return '{"step":"","note":""}'
  })
  const { stateFile, readState, send } = branch
  const other = 'set-theory/I.11/unit31-monotone/monotone_comp'
  seedState(stateFile, { ...SYMDIFF_SEED, issued_proof: other, proof_body: ['  intro x'] })

  const switched = fenceCard(await send(SYMDIFF_BUTTON))
  assert.equal(switched.kind, 'proof')
  assert.equal(switched.payload.id, SYMDIFF_DERIVED)
  assert.equal(switched.payload.stage, 0)
  let state = readState()
  assert.equal(state.issued_proof, SYMDIFF_DERIVED)
  assert.deepEqual(state.proof_body, [], 'switching to the derived proof clears the old body')
  assert.equal(state.issued_qid, 'I.11.symdiff-sdiff-1')
  assert.equal(state.last_decision.reason, 'proof-switch')
  assert.equal(state.last_decision.replaced, other)
  assert.equal(state.last_decision.from, 'I.11.symdiff-4')
  assert.equal(state.last_decision.derived, true)
  assert.ok(!(state.proof_done || {})[other], 'the replaced proof must not be marked done')
  assert.ok(!(state.proof_skipped || []).includes(other), 'the replaced proof must not be marked skipped')

  /* 派生题上已有一行（模拟学习者提交过），再发同一 tag ⇒ resume，body/stage 保留；
   * 过程卡仍保留 title/statement/choice/reading（同一道原题）。 */
  state = readState()
  state.issued_proof = SYMDIFF_DERIVED
  state.proof_body = ['  apply Set.ext']
  fs.writeFileSync(stateFile, JSON.stringify(state))
  const resumed = fenceCard(await send(SYMDIFF_BUTTON))
  assert.equal(resumed.kind, 'goal')
  assert.equal(resumed.payload.problem, SYMDIFF_DERIVED)
  assert.equal(resumed.payload.source, switched.payload.source, 'resume goal card keeps source')
  assert.equal(resumed.payload.title, switched.payload.title, 'resume goal card keeps title')
  assert.equal(resumed.payload.statement, switched.payload.statement, 'resume goal card keeps statement')
  assert.equal(resumed.payload.choice.qid, 'I.11.symdiff-4')
  assert.equal(resumed.payload.reading, 'A △ univ = Aᶜ')
  assert.equal(resumed.payload.stage, 1)
  assert.deepEqual(resumed.payload.tactics, ['  apply Set.ext'])
  assert.ok(String(resumed.payload.note).includes('点【提交】'), 'resume goal note must point at the short 提交 label: ' + resumed.payload.note)
  state = readState()
  assert.equal(state.issued_proof, SYMDIFF_DERIVED)
  assert.deepEqual(state.proof_body, ['  apply Set.ext'], 'resume keeps the accepted body')
  assert.equal(state.issued_qid, 'I.11.symdiff-sdiff-1')
  assert.equal(state.last_decision.reason, 'resume-proof')
  assert.equal(state.last_decision.from, 'I.11.symdiff-4')
  assert.equal(state.last_decision.derived, true)
  assert.equal(state.last_decision.theorem, 'symmDiff_univ')

  /* 换一个题号：切到该题号的派生题（replaced 记旧派生题；旧题不记 done/skipped）。 */
  const changed = fenceCard(await send('> I.11.symdiff-3 · 转证明题'))
  assert.equal(changed.kind, 'proof')
  assert.equal(changed.payload.id, 'from-choice/I.11.symdiff-3/symmDiff_self')
  assert.equal(changed.payload.stage, 0)
  state = readState()
  assert.equal(state.issued_proof, 'from-choice/I.11.symdiff-3/symmDiff_self')
  assert.deepEqual(state.proof_body, [])
  assert.equal(state.last_decision.reason, 'proof-switch')
  assert.equal(state.last_decision.replaced, SYMDIFF_DERIVED)
  assert.equal(state.last_decision.from, 'I.11.symdiff-3')
  assert.equal(state.last_decision.derived, true)
  assert.ok(!(state.proof_done || {})[SYMDIFF_DERIVED])
  assert.equal(translatorCalls, 0)
})

test('#361 service: no-proof（I.1.ext-2 无 source 定理）⇒ 纯文本说明、不换题/不改状态（保留在飞证明与选择题）', async (t) => {
  let translatorCalls = 0
  const branch = await startService(t, async () => {
    translatorCalls += 1
    return '{"step":"","note":""}'
  })
  const { stateFile, readState, send, payloads } = branch
  const keepProof = 'set-theory/I.11/unit28-set-algebra/compl_union'
  seedState(stateFile, {
    ...SYMDIFF_SEED,
    issued_proof: keepProof,
    proof_body: ['  intro x'],
    last_card: 'proof',
  })
  /* 引用旧题号 I.1.ext-2（Set.ext 公理题，现场没有可派生定理）；当前 issued_qid 仍是
   * I.11.symdiff-sdiff-1 —— 派不出来就保留当前题与在飞证明，不发卡、不跨章回退。 */
  const reply = await send('> I.1.ext-2\n\n转证明')
  assert.ok(!String(reply).includes('```learn-card'), 'no-proof must not issue a proof card: ' + String(reply).slice(0, 200))
  assert.ok(String(reply).includes('「I.1.ext-2」'), reply)
  assert.ok(String(reply).includes('没能现场转出对应的证明题'), reply)
  assert.ok(String(reply).includes('没有换题，当前题目保持不动'), reply)
  const state = readState()
  assert.equal(state.issued_qid, 'I.11.symdiff-sdiff-1', 'current choice question stays issued')
  assert.equal(state.issued_proof, keepProof, 'the in-flight proof must be preserved')
  assert.deepEqual(state.proof_body, ['  intro x'], 'the in-flight proof body must be preserved')
  assert.equal(state.last_card, 'proof', 'last_card must stay on the preserved proof')
  assert.equal(state.last_decision.reason, 'no-proof')
  assert.equal(state.last_decision.from, 'I.1.ext-2')
  assert.equal(state.last_decision.detail, 'no-theorem')
  assert.equal(state.last_decision.fallback, undefined)
  assert.deepEqual(state.derived_proofs || {}, {}, 'no derived proof is stashed on no-proof')
  const meta = payloads.at(-1).quiz_meta
  assert.equal(meta.outcome, 'none')
  assert.equal(meta.source, 'proof-switch')
  assert.equal(meta.from, 'I.1.ext-2')
  assert.equal(meta.detail, 'no-theorem')
  assert.equal(translatorCalls, 0)
})

test('#361 service: 题号查不到 ⇒ 纯文本说明（no-proof/unknown-question），不猜章节、不改状态', async (t) => {
  let translatorCalls = 0
  const branch = await startService(t, async () => {
    translatorCalls += 1
    return '{"step":"","note":""}'
  })
  const { stateFile, readState, send } = branch
  seedState(stateFile, SYMDIFF_SEED)
  const reply = await send('> I.11.not-a-real-question\n\n转证明')
  assert.ok(!String(reply).includes('```learn-card'), 'unknown qid must not issue a proof card')
  assert.ok(String(reply).includes('没有在题库里找到题号「I.11.not-a-real-question」对应的选择题'), reply)
  assert.ok(String(reply).includes('没有换题，当前题目保持不动'), reply)
  const state = readState()
  assert.equal(state.issued_qid, 'I.11.symdiff-sdiff-1')
  assert.equal(state.issued_proof, null)
  assert.equal(state.last_decision.reason, 'no-proof')
  assert.equal(state.last_decision.detail, 'unknown-question')
  assert.equal(state.last_decision.from, 'I.11.not-a-real-question')
  assert.equal(translatorCalls, 0)
})

test('#361 service: unit46 收口后「继续做题」自动穿插 → 现场派生 sdiff_eq_inter_compl（I.11），不发 I.1', async (t) => {
  let translatorCalls = 0
  const branch = await startService(t, async () => {
    translatorCalls += 1
    return '{"step":"","note":""}'
  }, { orderMode: 'sequential' })
  const { stateFile, readState, send } = branch
  const bank = JSON.parse(fs.readFileSync(
    path.join(REPO, 'courses/set-theory/knowledge/data/proof-exercises.json'), 'utf8'))
  const i11Done = Object.fromEntries((bank.exercises || [])
    .filter((exercise) => exercise.chapter === 'I.11')
    .map((exercise) => [exercise.id, true]))
  assert.equal(Object.keys(i11Done).length, 35, 'the I.11 proof bank has 35 exercises')
  const lessons = JSON.parse(fs.readFileSync(
    path.join(REPO, 'courses/set-theory/knowledge/data/lessons.json'), 'utf8'))
  const taught = Object.fromEntries((lessons.lessons || []).map((lesson) => [
    String(lesson.chapter) + '|' + String(lesson.unit), true,
  ]))
  /* 现场 18:06：答对 unit46 最后一题 I.11.symdiff-sdiff-1（history 末尾 = 最近作答锚点）；
   * I.11 题库证明全部做完 ⇒ 旧逻辑 candidates 为空 → 落最简单池发 I.1。 */
  const closureHistory = ['I.11.symdiff-1', 'I.11.symdiff-2', 'I.11.symdiff-3', 'I.11.symdiff-4',
    'I.11.lattice-1', 'I.11.lattice-2', 'I.11.lattice-3', 'I.11.symdiff-sdiff-1']
    .map((qid) => ({ qid, choice: 1, correct: true, at: '2020-01-01T00:00:00Z' }))
  seedState(stateFile, {
    order_mode: 'sequential',
    issued_qid: null,
    issued_code: null,
    history: closureHistory,
    flow: { served: 0, lastExercise: 0 },
    issued_proof: null,
    proof_body: [],
    proof_done: i11Done,
    proof_skipped: [],
    calibration: { step: 6, done: true },
    taught,
  })
  const reply = await send('继续做题')
  const card = fenceCard(reply)
  assert.equal(card.kind, 'proof')
  assert.equal(card.payload.id, 'from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl')
  assert.equal(card.payload.derived, true)
  assert.equal(card.payload.fromChoice, 'I.11.symdiff-sdiff-1')
  assert.equal(card.payload.theorem, 'sdiff_eq_inter_compl')
  assert.equal(card.payload.reading, 'A △ B = (A ∪ B) ∩ (A ∩ B)ᶜ')
  assert.ok(String(card.payload.source).includes('/I.11/'), 'derived source stays in I.11: ' + card.payload.source)
  assert.ok(!String(card.payload.source).includes('/I.1/'), 'must not be a cross-chapter I.1 proof: ' + card.payload.source)
  assert.ok(String(reply).includes('原选择题「I.11.symdiff-sdiff-1」：'), 'auto-interleave derived card keeps the original question lead: ' + String(reply).slice(0, 260))
  assert.ok(String(reply).includes('现场转出的证明题：`sdiff_eq_inter_compl`'), String(reply).slice(0, 320))
  assert.ok(!/singleton_ne_empty|set-theory\/I\.1\//.test(String(reply)), 'must not emit the old cross-chapter I.1 fallback: ' + String(reply).slice(0, 320))
  const state = readState()
  assert.equal(state.issued_proof, 'from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl')
  assert.deepEqual(state.proof_body, [])
  assert.equal(state.last_card, 'proof')
  assert.equal(state.last_decision.reason, 'interleave-proof')
  assert.equal(state.last_decision.proofId, 'from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl')
  assert.equal(state.last_decision.derived, true)
  assert.equal(state.last_decision.from, 'I.11.symdiff-sdiff-1')
  assert.equal(state.last_decision.theorem, 'sdiff_eq_inter_compl')
  assert.equal(state.flow.lastExercise, 8)
  assert.ok(state.derived_proofs && state.derived_proofs[state.issued_proof], 'derived interleave proof is stashed in state')
  assert.equal(translatorCalls, 0, 'auto-interleave is a deterministic engine script; 0 translator calls')
})

test('#361 service: 派生卡上提交 Set.ext 被接受；卡内「题目不是这个吗？…」只读说明原题+当前定理，不改 proof_body / 不设 last_reject / 0 翻译', async (t) => {
  let translatorCalls = 0
  const branch = await startService(t, async () => {
    translatorCalls += 1
    return '{"step":"","note":""}'
  }, { orderMode: 'sequential' })
  const { stateFile, readState, send, payloads } = branch
  seedState(stateFile, SYMDIFF_SEED)
  const card = fenceCard(await send(SYMDIFF_TYPED))
  assert.equal(card.payload.id, SYMDIFF_DERIVED)

  /* 字面 tactic 通道：`apply Set.ext` 真内核接受（stage 1、开放 goal；不调翻译器）。 */
  const stepReply = await send('> ' + SYMDIFF_DERIVED + ' · 提交这一步\napply Set.ext')
  const stepCard = fenceCard(stepReply)
  assert.equal(stepCard.kind, 'goal')
  assert.equal(stepCard.payload.status, 'open')
  assert.equal(stepCard.payload.stage, 1)
  assert.equal(stepCard.payload.proof, undefined)
  assert.equal(stepCard.payload.problem, SYMDIFF_DERIVED)
  assert.ok(stepCard.payload.goals.length >= 1, 'apply Set.ext must leave the pointwise goal')
  assert.ok(String(stepCard.payload.goals[0].goal).includes('↔'), 'pointwise goal after apply Set.ext: ' + JSON.stringify(stepCard.payload.goals[0].goal))
  assert.ok(String(stepCard.payload.goals[0].goal).includes('symmDiff α A (@Set.univ α)'), 'pointwise goal after apply Set.ext: ' + JSON.stringify(stepCard.payload.goals[0].goal))
  assert.ok(String(stepCard.payload.goals[0].goal).includes('∈'), 'pointwise goal after apply Set.ext: ' + JSON.stringify(stepCard.payload.goals[0].goal))
  assert.equal(stepCard.payload.choice.qid, 'I.11.symdiff-4', 'goal card keeps original choice qid')
  assert.equal(stepCard.payload.reading, 'A △ univ = Aᶜ')
  assert.deepEqual(readState().proof_body, ['apply Set.ext'])
  assert.equal(readState().proof_last_reject, null)
  assert.equal(translatorCalls, 0, 'literal tactic step must not call the translator')

  /* 卡内输入疑问句/元问题：只读说明（原题 qid+题干+正确选项+当前证明定理）；不写盘、
   * 不调 translator、不跑助教候选/内核判分；proof_body / proof_last_reject 不变。 */
  const beforeMeta = readState()
  const metaText = '题目不是这个吗？A △ univ 与下面哪个集合相等？'
  const metaReply = await send('> ' + SYMDIFF_DERIVED + ' · 提交这一步\n' + metaText)
  const metaCard = fenceCard(metaReply)
  assert.equal(metaCard.kind, 'goal')
  assert.equal(metaCard.payload.status, 'note')
  assert.equal(metaCard.payload.stage, 1, 'meta question keeps stage 1')
  assert.deepEqual(metaCard.payload.tactics, ['apply Set.ext'], 'meta question keeps the body')
  for (const part of [
    'I.11.symdiff-4', '`A △ univ` 与下面哪个集合相等？', '正确选项：B. `Aᶜ`',
    'symmDiff_univ', 'symmDiff α A (@Set.univ α) = (fun (x : α) => ¬ (A x))',
    '没有改证明体', '第 1 步', '还差 1 个目标', '没有判分', '没有调用翻译器',
  ]) {
    assert.ok(String(metaCard.payload.note).includes(part), 'meta note must include ' + part + ': ' + String(metaCard.payload.note))
  }
  assert.ok(String(metaCard.payload.lastInput).includes(metaText), 'meta card keeps lastInput for the feedback summary')
  assert.equal(metaCard.payload.consult.kind, 'meta')
  assert.equal(metaCard.payload.consult.question.qid, 'I.11.symdiff-4')
  assert.equal(metaCard.payload.consult.question.theorem, 'symmDiff_univ')
  const metaMeta = payloads.at(-1).quiz_meta
  assert.equal(metaMeta.source, 'consult')
  assert.equal(metaMeta.intent, 'question')
  assert.equal(metaMeta.action, 'meta')
  assert.equal(metaMeta.consultKind, 'meta')
  assert.equal(metaMeta.candidates.generated, 0, 'meta question must not run advisor candidates')
  assert.equal(metaMeta.candidates.verified, 0)
  assert.equal(metaMeta.suggestion.offered, false)
  let state = readState()
  assert.deepEqual(state.proof_body, ['apply Set.ext'], 'meta question must not change proof_body')
  assert.equal(state.proof_last_reject, null, 'meta question must not set proof_last_reject')
  assert.equal(state.issued_proof, SYMDIFF_DERIVED)
  assert.equal(state.issued_qid, 'I.11.symdiff-sdiff-1')
  assert.deepEqual(state.last_decision, beforeMeta.last_decision, 'meta question must not overwrite last_decision')
  assert.equal(state.history.length, SYMDIFF_HISTORY.length, 'meta question must not write history')
  assert.equal(translatorCalls, 0, 'meta question must not call the translator')

  /* 一般疑问句（为什么）：仍是只读 consult（有原题对照 + 解释），不写盘、0 翻译。 */
  const whyReply = await send('> ' + SYMDIFF_DERIVED + ' · 提交这一步\n为什么第一步要先用 Set.ext？')
  const whyCard = fenceCard(whyReply)
  assert.equal(whyCard.kind, 'goal')
  assert.equal(whyCard.payload.status, 'note')
  assert.equal(whyCard.payload.stage, 1)
  assert.deepEqual(whyCard.payload.tactics, ['apply Set.ext'])
  assert.ok(String(whyCard.payload.note).includes('原选择题「I.11.symdiff-4」'), 'why consult carries the original choice context: ' + String(whyCard.payload.note))
  assert.ok(String(whyCard.payload.note).includes('当前证明题：`symmDiff_univ`'), 'why consult names the current theorem')
  const whyMeta = payloads.at(-1).quiz_meta
  assert.equal(whyMeta.source, 'consult')
  assert.equal(whyMeta.intent, 'question')
  assert.equal(whyMeta.consultKind, 'why')
  state = readState()
  assert.deepEqual(state.proof_body, ['apply Set.ext'])
  assert.equal(state.proof_last_reject, null)
  assert.equal(state.history.length, SYMDIFF_HISTORY.length)
  assert.equal(translatorCalls, 0)

  /* 继续做题（#361 追加现场修复）：待答选择题优先（I.11.symdiff-sdiff-1 仍未作答）⇒ 重发该题，
   * 但在飞派生证明与 body/stage 必须保留（next_step 的 a2 恢复要认 derived_proofs，不能被清掉）。 */
  const continueReply = await send('继续做题')
  const continueMatch = /```learn-card\n([\s\S]*?)\n```/.exec(String(continueReply))
  assert.ok(continueMatch !== null, '继续做题 reply must contain a learn-card fence: ' + String(continueReply).slice(0, 200))
  const continueCard = JSON.parse(continueMatch[1])
  assert.equal(continueCard.kind, 'question')
  assert.equal(continueCard.payload.code, 'I.11.symdiff-sdiff-1')
  assert.ok(String(continueReply).includes('这道题还没作答'), '继续做题 keeps the pending-question lead: ' + String(continueReply).slice(0, 240))
  assert.ok(String(continueReply).includes('证明进度已保留在第 1 步'), '继续做题 must report the in-flight derived proof progress: ' + String(continueReply).slice(0, 260))
  state = readState()
  assert.equal(state.issued_qid, 'I.11.symdiff-sdiff-1')
  assert.equal(state.issued_proof, SYMDIFF_DERIVED, '继续做题 must keep the in-flight derived proof')
  assert.deepEqual(state.proof_body, ['apply Set.ext'], '继续做题 must keep the in-flight derived body/stage')
  assert.equal(state.last_card, 'question')
  /* 「回到证明」：认 state.derived_proofs 恢复派生题 stage 1 + 原题说明（卡面仍是同一道原题）。 */
  const backReply = await send('> ' + SYMDIFF_DERIVED + ' · 回到证明')
  const backCard = fenceCard(backReply)
  assert.equal(backCard.kind, 'goal')
  assert.equal(backCard.payload.status, 'open')
  assert.equal(backCard.payload.stage, 1)
  assert.equal(backCard.payload.problem, SYMDIFF_DERIVED)
  assert.deepEqual(backCard.payload.tactics, ['apply Set.ext'])
  assert.equal(backCard.payload.choice.qid, 'I.11.symdiff-4')
  assert.equal(backCard.payload.reading, 'A △ univ = Aᶜ')
  assert.ok(String(backReply).includes('原选择题「I.11.symdiff-4」'), 'resumed derived goal card keeps the original-question lead: ' + String(backReply).slice(0, 260))
  assert.ok(String(backReply).includes('已回到证明（第 1 步'), 'resume note: ' + String(backReply).slice(0, 260))
  state = readState()
  assert.equal(state.issued_proof, SYMDIFF_DERIVED)
  assert.deepEqual(state.proof_body, ['apply Set.ext'])
  assert.equal(state.issued_qid, 'I.11.symdiff-sdiff-1')
  assert.equal(translatorCalls, 0)
})

test('service: 翻译出错时先按诊断自查重写（最多 2 次），之后才报 rejected', async (t) => {
  const scripts = [
    JSON.stringify({ step: '  exact h.elim', note: '先消去' }),   // 子集不支持 → precheck 拦
    JSON.stringify({ step: '  apply Classical.byContradiction (∃ (x : α), P x)\n  intro hne', note: '先反证' }),
    JSON.stringify({ step: '  apply h\n  intro x hpx\n  exact hne (Exists.intro x hpx)', note: '收尾' }),
  ]
  let index = 0
  const requests = []
  const branch = await startService(t, async (request) => {
    requests.push(request)
    return scripts[Math.min(index++, scripts.length - 1)]
  })
  const { send } = branch
  const card = fenceCard(await send('证明题 ' + PROOF_ID))
  assert.equal(card.kind, 'proof')

  const first = fenceCard(await send('> ' + PROOF_ID + ' · 提交这一步\n消去 h'))
  assert.equal(first.payload.status, 'open', 'self-repair must recover from h.elim: ' + JSON.stringify(first.payload.diagnostics))
  assert.equal(first.payload.stage, 1)
  assert.ok(requests.length >= 2, 'translator must be called again after the precheck rejection')
  const secondUser = JSON.stringify(requests[1].messages)
  assert.ok(secondUser.includes('h.elim') || secondUser.includes('subset-dot-elim') || secondUser.includes('上一轮'),
    'retry prompt must carry the previous attempt + diagnostics: ' + secondUser.slice(0, 200))

  const done = fenceCard(await send('> ' + PROOF_ID + ' · 提交这一步\n用假设直接喂'))
  assert.equal(done.payload.status, 'closed')
})

test('service: 自动修 2 次仍然失败 ⇒ rejected，且提示说明已自动修过', async (t) => {
  /* #353：同一步不再原样重试（见下面的「同一步不重试」测试），所以这里让翻译器
   * 每次给出**不同**的非法步骤，才能走满 1 次初始 + 2 次自动修。 */
  const badSteps = ['  exact h.elim', '  simp', '  apply? h']
  let calls = 0
  const branch = await startService(t, async () => {
    const step = badSteps[Math.min(calls, badSteps.length - 1)]
    calls += 1
    return JSON.stringify({ step, note: '' })
  })
  const { send, readState } = branch
  fenceCard(await send('证明题 ' + PROOF_ID))
  const before = readState().proof_body
  const card = fenceCard(await send('> ' + PROOF_ID + ' · 提交这一步\n消去 h'))
  assert.equal(card.payload.status, 'rejected')
  assert.equal(calls, 3, 'one initial attempt + two self-repairs')
  assert.ok(String(card.payload.note || '').includes('自动修'), 'note must say the translator already retried: ' + card.payload.note)
  assert.deepEqual(readState().proof_body, before, 'a rejected step must not change the body')
})

test('service: 翻译请求降档到 reasoningEffort=low（会话默认 max 太慢，22s 撞线）', async (t) => {
  const seen = []
  const branch = await startService(t, async (request) => {
    seen.push(request)
    return JSON.stringify({ step: '  apply Classical.byContradiction (∃ (x : α), P x)', note: '反证' })
  })
  const { send } = branch
  fenceCard(await send('证明题 ' + PROOF_ID))
  const card = fenceCard(await send('> ' + PROOF_ID + ' · 提交这一步\n先反证'))
  assert.equal(card.payload.status, 'open')
  assert.equal(seen[0]?.reasoningEffort, 'low', 'translate calls must drop to low effort: ' + JSON.stringify(seen[0]?.reasoningEffort))
})

test('service: 翻译超时/空回复 ⇒ 同 prompt 重试一次（用户 16:08/16:10 连续两次撞超时）', async (t) => {
  let calls = 0
  const systems = []
  const branch = await startService(t, async (request) => {
    calls += 1
    systems.push(String(request?.system || ''))
    if (calls === 1) throw new Error('proof-translate-empty')
    return JSON.stringify({ step: '  apply Classical.byContradiction (∃ (x : α), P x)', note: '反证' })
  })
  const { send } = branch
  fenceCard(await send('证明题 ' + PROOF_ID))
  const card = fenceCard(await send('> ' + PROOF_ID + ' · 提交这一步\n先反证'))
  assert.equal(card.payload.status, 'open', 'the retry must turn a failed translation into a step: ' + JSON.stringify(card.payload))
  assert.equal(calls, 2, 'one failed attempt + one retry')
  assert.ok(systems[0].includes('只输出一个 JSON') && systems[0] === systems[1], 'retry uses the same concise prompt')
})

test('service: 两次都没返回 ⇒ note 说明已重试、不改状态', async (t) => {
  /* #353：空翻译在内层 2 次尝试之后还会带 nudge 做一次外层重试（2+2 次调用），
   * 都失败才回 note（预算/次数上限保证不会无限重试）。 */
  let calls = 0
  const branch = await startService(t, async () => { calls += 1; throw new Error('proof-translate-empty') })
  const { send, readState } = branch
  fenceCard(await send('证明题 ' + PROOF_ID))
  const before = readState().proof_body
  const card = fenceCard(await send('> ' + PROOF_ID + ' · 提交这一步\n先反证'))
  assert.equal(card.payload.status, 'note')
  assert.ok(String(card.payload.note || '').includes('翻译模型没返回'), 'note must explain the translator never answered: ' + card.payload.note)
  assert.ok(String(card.payload.note || '').includes('【提交】'), 'timeout note must point at the short 提交 label: ' + card.payload.note)
  assert.ok(!String(card.payload.note || '').includes('提交这一步'), 'timeout note must not use the old label: ' + card.payload.note)
  assert.equal(calls, 4, 'two inner transport tries + one nudge outer retry (two more tries)')
  assert.deepEqual(readState().proof_body, before)
})

test('service: Or.elim 分解只留 2 个分支目标（#309 参数序；分解不抢答）', async (t) => {
  const proofId = 'set-theory/I.11/unit28-set-algebra/compl_inter_subset'
  const scripts = [
    JSON.stringify({ step: '  intro x hx', note: '拆包含' }),
    JSON.stringify({ step: '  have h : x ∈ Aᶜ ∨ x ∈ Bᶜ := hx', note: '记 h' }),
    JSON.stringify({ step: '  apply Or.elim h', note: '分类讨论' }),
  ]
  let index = 0
  const branch = await startService(t, async () => scripts[Math.min(index++, scripts.length - 1)])
  const { send, readState } = branch
  const card = fenceCard(await send('证明题 ' + proofId))
  assert.equal(card.kind, 'proof')
  const s1 = fenceCard(await send('> ' + proofId + ' · 提交这一步\nintro x hx'))
  assert.equal(s1.payload.status, 'open')
  assert.equal(s1.payload.goals.length, 1)
  const s2 = fenceCard(await send('> ' + proofId + ' · 提交这一步\n记 h'))
  assert.equal(s2.payload.status, 'open')
  assert.equal(s2.payload.goals.length, 1)
  const s3 = fenceCard(await send('> ' + proofId + ' · 提交这一步\n用 Or.elim 来分类讨论 h'))
  assert.equal(s3.payload.status, 'open', 'decompose-only: must not answer both branches for the learner')
  assert.equal(s3.payload.goals.length, 2, 'apply Or.elim h leaves exactly 2 goals under #309')
  assert.equal(s3.payload.tactics[s3.payload.tactics.length - 1], 'apply Or.elim h')
  assert.deepEqual(readState().proof_body, ['intro x hx', 'have h : x ∈ Aᶜ ∨ x ∈ Bᶜ := hx', 'apply Or.elim h'])
})

test('service: no workspace files are written while grading a proof step', async (t) => {
  const before = fs.readdirSync(REPO).sort().join('\n')
  const branch = await startService(t, async () => '{"step":"  apply Classical.byContradiction (∃ (x : α), P x)","note":""}')
  const { send } = branch
  const proofCard = fenceCard(await send('证明题 ' + PROOF_ID))
  await send('> ' + proofCard.payload.id + ' · 提交这一步\n先反证')
  const after = fs.readdirSync(REPO).sort().join('\n')
  assert.equal(after, before, 'proof grading must stay in the OS temp dir')
})

test('service: bullet 步骤后 goal state 正确；下一步 apply And.right h c 不掉出 bullet 作用域', async (t) => {
  const proofId = 'set-theory/I.11/unit30-lattices/inf_empty_iff_top'
  const scripts = [
    JSON.stringify({ step: 'unfold IsInf', note: '展开 IsInf' }),
    JSON.stringify({ step: 'constructor\n  · intro h c', note: '拆两支，第一支 intro' }),
    JSON.stringify({ step: 'apply And.right h c', note: '对第一支用 And.right' }),
  ]
  let index = 0
  const requests = []
  const branch = await startService(t, async (request) => {
    requests.push(request)
    return scripts[Math.min(index++, scripts.length - 1)]
  })
  const { send, readState } = branch
  const card = fenceCard(await send('证明题 ' + proofId))
  assert.equal(card.kind, 'proof')
  assert.equal(card.payload.id, proofId)

  const s1 = fenceCard(await send('> ' + proofId + ' · 提交这一步\n展开 IsInf'))
  assert.equal(s1.payload.status, 'open')
  assert.equal(s1.payload.stage, 1)
  assert.equal(s1.payload.goals.length, 1)
  assert.ok(String(requests[0].system).includes('不要用 `·` bullet'), 'translator prompt bans bullet lists')

  const s2 = fenceCard(await send('> ' + proofId + ' · 提交这一步\n拆成两支，第一支 intro h c'))
  assert.equal(s2.payload.status, 'open')
  assert.equal(s2.payload.stage, 2)
  assert.equal(s2.payload.goals.length, 2)
  assert.equal(s2.payload.goals[0].goal, 'r c b')
  assert.deepEqual(s2.payload.goals[0].binders.map((binder) => binder.name), ['α', 'r', 'b', 'h', 'c'])
  assert.ok(String(s2.payload.goals[1].goal).startsWith('((c : α) → r c b) → LowerBound'),
    'second goal must be the remaining branch: ' + s2.payload.goals[1].goal)
  assert.deepEqual(readState().proof_body, ['unfold IsInf', 'constructor\n  · intro h c'])

  const s3 = fenceCard(await send('> ' + proofId + ' · 提交这一步\n对第一支用 And.right h c'))
  assert.equal(s3.kind, 'goal')
  assert.equal(s3.payload.status, 'open')
  assert.equal(s3.payload.stage, 3)
  assert.deepEqual(s3.payload.diagnostics, [])
  assert.equal(s3.payload.goals.length, 2)
  assert.ok(String(s3.payload.goals[0].goal).startsWith('LowerBound α r (fun (_ : α) => False) c'),
    'first goal must stay inside the bullet scope: ' + s3.payload.goals[0].goal)
  assert.ok(s3.payload.goals[0].binders.some((binder) => binder.name === 'h')
    && s3.payload.goals[0].binders.some((binder) => binder.name === 'c'), 'h and c stay in scope')
  assert.deepEqual(readState().proof_body,
    ['unfold IsInf', 'constructor\n  · intro h c', 'apply And.right h c'])
  const thirdPrompt = JSON.stringify(requests[2]?.messages ?? '')
  assert.ok(thirdPrompt.includes('constructor\\nintro h c'),
    'translator prompt must show the flattened body: ' + thirdPrompt.slice(0, 300))
  assert.ok(!thirdPrompt.includes('  · intro h c'), 'translator prompt must not echo the bullet back')
})

/* ============================================================ #353 P0-2 / P1-1 / P1-2 */

/* Fake flow harness: createProofFlow with injected translator/goals/grader so
 * stale-body / budget / same-step cases are deterministic and engine-free.
 * Line map for the default template: header lines 1–3; body steps start at
 * line 4; the trailing `sorry` sits at bodyEndLine + 1. */
const FAKE_TEMPLATE = 'import lib.Set\n\ntheorem t : True := by\n  sorry\n'
const FAKE_ID = 'set-theory/test/fake_proof'

function makeFakeFlow(options = {}) {
  const template = options.template || FAKE_TEMPLATE
  const exercise = {
    id: FAKE_ID,
    source: 'courses/set-theory/test.sokonanoda:1',
    title: '练习 1：假证明。 思路：测试快思考',
    template,
  }
  const state = {
    body: Array.isArray(options.body) ? options.body.slice() : [],
    saved: [],
    done: false,
  }
  const logs = []
  const translatorCalls = []
  const translator = options.translator || (async () => JSON.stringify({ step: 'intro x', note: '' }))
  const defaultGoals = [{ goal: 'P', binders: [{ name: 'hAnd', ty: 'A ∧ B' }] }]
  const runEngine = async (args) => {
    const cmd = args[0]
    if (cmd === 'proof-next') {
      return {
        kind: 'proof', exercise, body: state.body.slice(), stage: state.body.length,
        decision: { reason: 'resume-proof' },
      }
    }
    if (cmd === 'proof-hint') return { hints: [], gloss: '' }
    if (cmd === 'proof-save') {
      state.body = JSON.parse(args[args.indexOf('--body') + 1])
      state.saved.push(state.body.slice())
      return { ok: true }
    }
    if (cmd === 'mark-proof') { state.done = true; return { ok: true } }
    return { ok: true }
  }
  const flow = createProofFlow({
    repoRoot: REPO,
    runEngine,
    /* #357：真实实现用真内核批量验证 advisor 候选；engine-free 假流程默认返回
     * 空批（等价「没有已验证候选」），需要建议的用例可注入 advisorBatch。 */
    advisorBatch: options.advisorBatch || (async () => []),
    readState: () => ({ proof_body: state.body.slice() }),
    getTranslator: () => async (request) => {
      translatorCalls.push(request)
      return translator(request, translatorCalls.length)
    },
    gradeBody: options.gradeBody || (async () => ({ diagnostics: [], closed: false })),
    goalsOf: async () => (typeof options.goals === 'function' ? options.goals(state) : (options.goals || defaultGoals)),
    log: (line) => logs.push(line),
  })
  const send = async (body) => flow.handle('/tmp/fake-proof-state.json', {
    type: 'proof-step', proofId: FAKE_ID, body,
  })
  return { flow, state, logs, translatorCalls, send, exercise }
}

test('proofLineMap/stepOfLine/mapDiagnosticsToSteps: header, body steps, new step, sorry, line 0', () => {
  const template = 'import lib.Set\n\ntheorem t : True := by\n  sorry\n'
  const steps = ['intro x', 'cases h with\n| inl hA =>\n  exact hA', 'constructor\n  · intro h c']
  const map = proofLineMap(template, steps)
  assert.equal(map.headerLines, 3)
  assert.deepEqual(map.steps, [
    { step: 1, startLine: 4, endLine: 4 },
    { step: 2, startLine: 5, endLine: 7 },
    { step: 3, startLine: 8, endLine: 9 },
  ])
  assert.equal(map.bodyEndLine, 9)
  assert.equal(map.sorryLine, 10)
  const file = composeProofFile(template, steps).split('\n')
  assert.equal(file[3], 'intro x')
  assert.equal(file[4], 'cases h with')
  assert.equal(file[5], '| inl hA =>')
  assert.equal(file[6], '  exact hA')
  assert.equal(file[7], 'constructor')
  assert.equal(file[8], 'intro h c', 'a single bullet step is flattened before line mapping')
  assert.equal(file[9], '  sorry')
  const empty = proofLineMap(template, [])
  assert.deepEqual(empty.steps, [])
  assert.equal(empty.bodyEndLine, 3)
  assert.equal(empty.sorryLine, 4)
  assert.equal(proofLineMap('theorem t : True := sorry', []), null, 'no `:= by` line → no map')

  assert.equal(stepOfLine(map, 0), 0, 'line 0 is not attributable')
  assert.equal(stepOfLine(map, 2), 0, 'header line is not a body step')
  assert.equal(stepOfLine(map, 4), 1)
  assert.equal(stepOfLine(map, 5), 2)
  assert.equal(stepOfLine(map, 7), 2)
  assert.equal(stepOfLine(map, 8), 3)
  assert.equal(stepOfLine(map, 9), 3)
  assert.equal(stepOfLine(map, 10), 0, 'the trailing sorry is not a step')
  assert.equal(stepOfLine(map, 11), 0, 'a line past the sorry is not a step')
  assert.equal(stepOfLine(null, 4), 0)

  const mapped = mapDiagnosticsToSteps([
    { code: 'elab-tactic-failed', line: 4, message: 'm1' },
    { code: 'elab-implicit-argument-unsolved', line: 8, message: 'm2', hint: 'kernel hint' },
    { code: 'elab-match-no-expected-type', line: 0, message: 'm3' },
    { code: 'elab-x', line: 10, message: 'm4' },
  ], map)
  assert.deepEqual(mapped, [
    { code: 'elab-tactic-failed', line: 4, message: 'm1', step: 1 },
    { code: 'elab-implicit-argument-unsolved', line: 8, message: 'm2', hint: 'kernel hint', step: 3 },
    { code: 'elab-match-no-expected-type', line: 0, message: 'm3' },
    { code: 'elab-x', line: 10, message: 'm4' },
  ])
})

test('staleBodyOfDiagnostics: only ALL-attributable old-body diagnostics are stale', () => {
  const template = 'import lib.Set\n\ntheorem t : True := by\n  sorry\n'
  /* Old body: step 1 at line 4, step 2 at line 5; new candidate step would be line 6. */
  const oldMap = proofLineMap(template, ['intro x', 'exact hx'])
  assert.equal(oldMap.bodyEndLine, 5)
  const oldDiag = { code: 'elab-implicit-argument-unsolved', line: 5, message: '旧第 2 步失效' }
  const firstStepDiag = { code: 'elab-tactic-failed', line: 4, message: '旧第 1 步失效' }
  const newStepDiag = { code: 'elab-tactic-failed', line: 6, message: '新步错误' }
  const lineZero = { code: 'elab-match-no-expected-type', line: 0, message: 'line 0 不可归属' }

  const staleOld = staleBodyOfDiagnostics([oldDiag], oldMap)
  assert.equal(staleOld.primary.step, 2)
  assert.equal(staleOld.primary.line, 5)
  assert.equal(staleOld.primary.code, 'elab-implicit-argument-unsolved')
  assert.equal(staleBodyOfDiagnostics([firstStepDiag], oldMap).primary.step, 1)
  assert.equal(staleBodyOfDiagnostics([firstStepDiag, oldDiag], oldMap).primary.step, 1, 'primary = first diagnostic')
  assert.equal(staleBodyOfDiagnostics([newStepDiag], oldMap), null, 'new-step diagnostic is not stale')
  assert.equal(staleBodyOfDiagnostics([lineZero], oldMap), null, 'line 0 is not attributable')
  assert.equal(staleBodyOfDiagnostics([oldDiag, newStepDiag], oldMap), null, 'mixed old+new is not stale')
  assert.equal(staleBodyOfDiagnostics([oldDiag, lineZero], oldMap), null, 'old diagnostic plus line 0 is not stale')
  assert.equal(staleBodyOfDiagnostics([], oldMap), null)
  assert.equal(staleBodyOfDiagnostics([oldDiag], null), null, 'no map → no stale classification')
  /* Empty old body: oldMap.bodyEndLine is the header end (3); a line-4 diagnostic is the NEW step. */
  const emptyOld = proofLineMap(template, [])
  assert.equal(staleBodyOfDiagnostics([{ code: 'x', line: 4, message: '新步' }], emptyOld), null)
})

test('verdictOf: keeps the kernel hint when the event carries a string hint', () => {
  const verdict = verdictOf([
    { type: 'decl.checked', name: 't' },
    { type: 'diagnostic', code: 'elab-tactic-failed', message: 'bad', hint: '内核短提示', span: { start: { line: 7 } } },
    { type: 'diagnostic', code: 'elab-x', message: 'no hint', hint: '', span: { start: { line: 0 } } },
  ])
  assert.deepEqual(verdict.checked, ['t'])
  assert.deepEqual(verdict.diagnostics, [
    { code: 'elab-tactic-failed', line: 7, message: 'bad', hint: '内核短提示' },
    { code: 'elab-x', line: 0, message: 'no hint' },
  ])
})

test('looksLikeExplicitTactic: explicit tactics vs natural language', () => {
  for (const value of [
    'intro x',
    "exact hwc' a",
    'apply And.left hc',
    'cases h with\n| inl hA => exact hA\n| inr hB => exact hB',
    'constructor\n  · intro h c',
    '· intro hA',
    'rfl',
    'have h : a := ha',
    'unfold UpperBound\nunfold PointwiseLe',
    "apply @Eq.subst β (fun (x : β) => r x (c a)) (w a) a' (And.right h)",
  ]) {
    assert.equal(looksLikeExplicitTactic(value), true, value + ' must be an explicit tactic')
  }
  for (const value of [
    '', '   ', '用 And.left hc', 'intro a 然后展开', '证明 r (h a) (c a)',
    '先 apply h', 'apply And.left hc 吧', 'apply the hypothesis\nbecause it works',
    'intro a\n然后展开',
  ]) {
    assert.equal(looksLikeExplicitTactic(value), false, value + ' must be natural language')
  }
})

test('countTopLevelStatements: arms, bullets and by-blocks belong to their parent', () => {
  assert.equal(countTopLevelStatements('intro x'), 1)
  assert.equal(countTopLevelStatements('  intro x\n  exact hx'), 2)
  assert.equal(countTopLevelStatements('cases h with\n| inl hA => exact hA\n| inr hB => exact hB'), 1)
  assert.equal(countTopLevelStatements('cases h with\n  | inl hA => exact hA\n  | inr hB => exact hB'), 1)
  assert.equal(countTopLevelStatements('have h : a := by\n  intro x\n  exact x\nexact h'), 2)
  assert.equal(countTopLevelStatements('constructor\n  · intro h c'), 1)
  assert.equal(countTopLevelStatements('apply Or.elim h\n· intro hA\n  exact hA\n· intro hB\n  exact hB'), 1)
  assert.equal(countTopLevelStatements('· intro hA\n  exact hA\n· intro hB\n  exact hB'), 2, 'bullet-only block counts its bullets')
  assert.equal(countTopLevelStatements(''), 0)
})

test('precheckStep: 抢答整段证明（>=5 条顶层 tactic）被拒；明确要求证完才放行', () => {
  const six = [
    'intro a',
    'apply And.left hsup (f a)',
    'apply Exists.intro f',
    'apply And.intro hf',
    'apply And.intro hg',
    'rfl',
  ].join('\n')
  const codes = precheckStep(six, '用 hc 把目标做掉').map((d) => d.code)
  assert.ok(codes.includes('over-answer'), 'six top-level tactics must be flagged: ' + codes.join(','))
  const over = precheckStep(six, '用 hc 把目标做掉')
  assert.equal(over[0].code, 'over-answer')
  assert.ok(over[0].message.includes('只做学习者指定的这一步'))
  assert.deepEqual(precheckStep(six, '证完'), [], 'explicit 证完 allows a full block')
  assert.deepEqual(precheckStep(six, '收尾'), [], 'explicit 收尾 allows a full block')
  assert.deepEqual(precheckStep(six, '补全这个证明'), [], 'explicit 补全 allows a full block')
  assert.deepEqual(precheckStep('  cases h with\n  | inl hA => exact hA\n  | inr hB => exact hB', '分情况讨论'), [],
    'cases … with arms count as ONE statement')
  assert.deepEqual(precheckStep('have h : a ∧ b := by\n  apply And.intro\n  exact ha\n  exact hb\nexact h', '记 h 然后收尾'), [],
    'have … := by counts as one statement')
  assert.deepEqual(precheckStep(six, six), [], 'an explicit tactic block is never over-answer')
  assert.equal(asksToComplete('帮我做完'), true)
  assert.equal(asksToComplete('先 intro'), false)
})

test('precheckStep: 等式/等价 cases·match、非假设表达式、rfl 项、@ 局部假设', () => {
  const goals = [{
    goal: 'P b',
    binders: [
      { name: 'hEq', ty: '(f a) = y' },
      { name: 'hiff', ty: 'A ↔ B' },
      { name: 'hAnd', ty: 'A ∧ B' },
      { name: 'hOr', ty: 'A ∨ B' },
      { name: 'hConjEq', ty: '(a = b) ∧ P' },
    ],
  }]
  /* (a) Eq-headed binder: cases or match are rejected. */
  assert.deepEqual(precheckStep('cases hEq', '', goals).map((d) => d.code), ['eq-cases'])
  assert.deepEqual(precheckStep('match hEq with\n| refl => exact hp', '', goals).map((d) => d.code), ['eq-cases'])
  const eqMessage = precheckStep('cases hEq', '', goals)[0].message
  assert.ok(eqMessage.includes('@Eq.subst') && eqMessage.includes('rel_subst_right'), eqMessage)
  /* cases on ↔ is accepted by the kernel (Iff is a def ⇒ And) ⇒ NOT rejected;
   * match on ↔ is not inductive ⇒ rejected. */
  assert.deepEqual(precheckStep('cases hiff with\n| intro hmp hmpr => exact hmp', '', goals), [])
  assert.deepEqual(precheckStep('match hiff with\n| Iff.intro hmp hmpr => exact hmp', '', goals).map((d) => d.code), ['eq-cases'])
  /* Valid inductive cases stay legal, including a conjunction whose type mentions `=`. */
  assert.deepEqual(precheckStep('cases hAnd with\n| intro h1 h2 => exact h1', '', goals), [])
  assert.deepEqual(precheckStep('cases hOr with\n| inl h1 => exact h1\n| inr h2 => exact h2', '', goals), [])
  assert.deepEqual(precheckStep('cases hConjEq with\n| intro he hp => exact hp', '', goals), [])
  /* (b) Instruction mentions 等式/Eq/替换/重写: any cases/match is rejected. */
  assert.deepEqual(precheckStep('cases hAnd with\n| intro h1 h2 => exact h1', '用等式替换目标里的 a', goals).map((d) => d.code), ['eq-cases'])
  assert.deepEqual(precheckStep('match hAnd with\n| And.intro h1 h2 => exact h1', '重写这个等式', goals).map((d) => d.code), ['eq-cases'])
  /* (c) Non-identifier scrutinee. */
  assert.deepEqual(precheckStep('cases And.right h', '', goals).map((d) => d.code), ['cases-non-hyp'])
  assert.deepEqual(precheckStep('cases And.right h', '用这个等式把目标重写', goals).map((d) => d.code),
    ['cases-non-hyp', 'eq-cases'], 'an equation-rewriting instruction also points at @Eq.subst')
  assert.deepEqual(precheckStep('match (And.right h) with\n| intro x y => exact x', '', goals).map((d) => d.code), ['cases-non-hyp'])
  /* rfl only as a standalone tactic line. */
  assert.deepEqual(precheckStep('exact And.left hsup (f a) (Exists.intro f (And.intro hf rfl))', '', goals).map((d) => d.code), ['rfl-term'])
  assert.deepEqual(precheckStep('exact rfl', '', goals).map((d) => d.code), ['rfl-term'])
  assert.deepEqual(precheckStep('apply h\nrfl', '', goals), [], 'rfl as a standalone tactic line is fine')
  assert.deepEqual(precheckStep('  · rfl', '', goals), [], 'rfl as a standalone bullet tactic line is fine')
  assert.deepEqual(precheckStep('exact Eq.refl _', '', goals), [], 'Eq.refl is the term form')
  /* @ on a local hypothesis (goal binder, or intro/have in the same step). */
  const withHc = [{ goal: 'D', binders: [{ name: 'hc', ty: 'C → D' }] }]
  assert.deepEqual(precheckStep('apply @hc w (And.left h)', '', withHc).map((d) => d.code), ['at-local'])
  assert.deepEqual(precheckStep('intro hx\napply @hx w', '', []).map((d) => d.code), ['at-local'], 'intro-introduced name is local')
  assert.deepEqual(precheckStep('have hh : P := hp\napply @hh', '', []).map((d) => d.code), ['at-local'], 'have-introduced name is local')
  assert.deepEqual(precheckStep('apply @And.right h', '', [{ goal: 'B', binders: [{ name: 'h', ty: 'A ∧ B' }] }]), [],
    '@ on a constant with implicit binders is legal')
  assert.deepEqual(precheckStep("apply @Eq.subst β (fun (x : β) => r x (c a)) (w a) a' (And.right h)", '', []), [],
    '@Eq.subst with explicit universe/type args is legal')
})

test('hasMultipleClauses / withPartialNote: 多子句只翻一步时补说明', () => {
  assert.equal(hasMultipleClauses('intro a 然后展开 PointwiseLe'), true)
  assert.equal(hasMultipleClauses('intro a；再拆两支'), true)
  assert.equal(hasMultipleClauses('w 和 And.left h 能带入 hc，隐变量你就用隐变量的方式'), true)
  assert.equal(hasMultipleClauses("用And.right h的等式替换掉目标里的a'，用Eq.subst，这里你经常犯错，rec算子你好好研究研究写法"), true)
  assert.equal(hasMultipleClauses('intro a'), false)
  assert.equal(hasMultipleClauses('展开 IsSup'), false)
  const suffix = '（本步只做了其中的一步；其余请下一步继续）'
  assert.equal(withPartialNote('intro a 然后展开', 'intro a', ''), suffix)
  assert.equal(withPartialNote('intro a 然后展开', 'intro a', '先引入 a'), '先引入 a ' + suffix)
  assert.equal(withPartialNote('intro a 然后展开', 'intro a\nexact h', '先引入 a'), '先引入 a',
    'a multi-statement step is not "only one of them"')
  assert.equal(withPartialNote('intro a 然后展开', 'intro a', '其余下一步继续'), '其余下一步继续',
    'note already mentions what remains')
  assert.equal(withPartialNote('intro a 然后证完', 'intro a', ''), '', 'completion request skips the suffix')
  assert.equal(withPartialNote('intro a', 'intro a', ''), '', 'explicit tactic skips the suffix')
})

test('#353 P0-2: 旧 body 诊断 ⇒ stale 卡（只翻 1 次、不修、不改状态、不带 draft）', async () => {
  const body = ['intro a', 'apply And.right (hh a) (c a)']
  const longMessage = '`And.right` 的签名 `{a : Prop} -> {b : Prop} -> (h : And a b) -> b` 里，前 2 个形参是隐式的，你写了 3 个位置实参'
  const fake = makeFakeFlow({
    body,
    translator: async () => JSON.stringify({ step: "exact hwc' a", note: '收尾' }),
    gradeBody: async () => ({
      diagnostics: [{ code: 'elab-implicit-argument-unsolved', line: 5, message: longMessage, hint: 'kernel hint text' }],
      closed: false,
    }),
    goals: [{ goal: 'r (w a) (c a)', binders: [{ name: 'hc', ty: 'PointwiseLe α β r w c' }] }],
  })
  const reply = await fake.send("用 hc 收尾，exact hwc' a")
  assert.equal(reply.meta.outcome, 'stale')
  assert.equal(reply.meta.stage, 2)
  assert.equal(reply.meta.attempts, 1)
  assert.equal(reply.meta.staleStep, 2)
  const payload = reply.payload
  assert.equal(payload.status, 'stale')
  assert.equal(payload.problem, FAKE_ID)
  assert.equal(payload.stage, 2, 'stage stays at the accepted body length')
  assert.deepEqual(payload.tactics, body)
  assert.equal(payload.goals.length, 1)
  assert.equal(payload.goals[0].goal, 'r (w a) (c a)')
  assert.deepEqual(payload.stale, {
    step: 2, line: 5, code: 'elab-implicit-argument-unsolved', message: longMessage,
  })
  assert.equal(payload.rewind, 1, 'rewind = stale.step - 1')
  assert.equal(payload.draft, undefined, 'stale card must not induce resending the same step')
  assert.equal(payload.diagnostics.length, 1)
  assert.equal(payload.diagnostics[0].step, 2)
  assert.equal(payload.diagnostics[0].line, 5)
  assert.equal(payload.diagnostics[0].hint, 'kernel hint text')
  assert.ok(payload.note.includes('第 2 步') && payload.note.includes('第 5 行'), payload.note)
  assert.ok(payload.note.includes('回到第 1 步'), payload.note)
  assert.ok(payload.note.length < 160, 'note stays concise: ' + payload.note)
  assert.ok(!payload.note.includes('kernel hint text'), 'stale note must not paste the kernel hint')
  assert.equal(fake.translatorCalls.length, 1, 'stale short-circuit: no repair/translator retry')
  assert.equal(fake.state.saved.length, 0, 'stale card must not save state')
  assert.equal(fake.logs.filter((line) => line.startsWith('proof-repair ')).length, 0)
  assert.equal(fake.logs.filter((line) => line.startsWith('proof-stale ')).length, 1)
  const staleLog = fake.logs.find((line) => line.startsWith('proof-stale '))
  assert.ok(/proof-stale id=\S+ .*fromStep=2 line=5 code=elab-implicit-argument-unsolved/.test(staleLog), staleLog)
  assert.ok(/proof-try id=\S+ requestId=\S+#2#\d+ attempt=1 lit=0 ms=\d+ /.test(fake.logs[0]), fake.logs[0])
})

test('#353 P0-2: 旧第 1 步失效 ⇒ rewind=0（回到最初）；stale 卡不落账', async () => {
  const fake = makeFakeFlow({
    body: ['apply And.right (hh a) (c a)'],
    translator: async () => JSON.stringify({ step: 'intro a', note: '' }),
    gradeBody: async () => ({ diagnostics: [{ code: 'elab-tactic-failed', line: 4, message: '第一步现在坏了' }], closed: false }),
  })
  const reply = await fake.send('先引入 a')
  assert.equal(reply.payload.status, 'stale')
  assert.equal(reply.payload.stale.step, 1)
  assert.equal(reply.payload.stale.line, 4)
  assert.equal(reply.payload.rewind, 0)
  assert.ok(reply.payload.note.includes('回到第 0 步'), reply.payload.note)
  assert.equal(fake.translatorCalls.length, 1)
  assert.equal(fake.state.saved.length, 0)
})

test('#353 P0-2: 旧步诊断 + 新步/line 0 诊断混合 ⇒ 不标 stale，照常修复/拒绝', async () => {
  const body = ['intro a', 'apply And.right (hh a) (c a)']
  const replyFor = (diagnostics) => makeFakeFlow({
    body,
    translator: async () => JSON.stringify({ step: "exact hwc' a", note: '' }),
    gradeBody: async () => ({ diagnostics, closed: false }),
  })
  /* old line 5 + new line 6: the new step is at fault too → normal repair path. */
  const mixed = replyFor([
    { code: 'elab-implicit-argument-unsolved', line: 5, message: '旧步问题' },
    { code: 'elab-tactic-failed', line: 6, message: '新步问题' },
  ])
  const mixedReply = await mixed.send('收尾')
  assert.equal(mixedReply.payload.status, 'rejected')
  assert.equal(mixedReply.meta.outcome, 'rejected')
  assert.equal(mixedReply.payload.stale, undefined)
  assert.equal(mixedReply.payload.rewind, undefined)
  assert.equal(mixedReply.payload.draft, '收尾')
  assert.equal(mixed.translatorCalls.length, 2, 'repair tried once, then identical step is not retried')
  assert.equal(mixed.logs.filter((line) => line.startsWith('proof-stale ')).length, 0)
  assert.equal(mixed.state.saved.length, 0)
  const diagSteps = mixedReply.payload.diagnostics.map((d) => d.step)
  assert.ok(diagSteps.includes(2) && diagSteps.includes(3), JSON.stringify(mixedReply.payload.diagnostics))
  /* old line 5 + line 0: line 0 is not attributable to a step → not stale. */
  const withLineZero = replyFor([
    { code: 'elab-implicit-argument-unsolved', line: 5, message: '旧步问题' },
    { code: 'elab-match-no-expected-type', line: 0, message: 'line 0 错误' },
  ])
  const zeroReply = await withLineZero.send('收尾')
  assert.equal(zeroReply.payload.status, 'rejected')
  assert.equal(zeroReply.payload.stale, undefined)
  assert.ok(!zeroReply.payload.diagnostics.some((d) => d.step !== undefined && d.line === 0),
    'a kernel line-0 diagnostic is not given a step')
})

test('#353 P0-2: 同一步不原样重试（always-same translator ⇒ 2 次调用即停、rejected）', async () => {
  const body = ['intro a']
  const fake = makeFakeFlow({
    body,
    translator: async () => JSON.stringify({ step: "exact hwc' a", note: '' }),
    gradeBody: async () => ({
      diagnostics: [{ code: 'elab-tactic-failed', line: 5, message: '新步类型不对' }],
      closed: false,
    }),
  })
  const reply = await fake.send('收尾')
  assert.equal(reply.payload.status, 'rejected')
  assert.equal(reply.meta.outcome, 'rejected')
  assert.equal(reply.meta.attempts, 2)
  assert.equal(fake.translatorCalls.length, 2,
    'one initial try + one repair try; the identical second candidate is not graded or retried a third time')
  assert.equal(reply.payload.draft, '收尾', 'rejected card keeps the draft so the learner can edit it')
  assert.ok(String(reply.payload.note).includes('快思考上次已经试过完全相同的步骤，不再原样重试。'), reply.payload.note)
  assert.equal(fake.state.saved.length, 0)
  assert.equal(fake.logs.filter((line) => line.startsWith('proof-try ')).length, 2)
  assert.equal(fake.logs.filter((line) => line.startsWith('proof-try-rejected ')).length, 2)
  const repairLogs = fake.logs.filter((line) => line.startsWith('proof-repair '))
  assert.equal(repairLogs.length, 1, 'only the repair that actually ran is logged')
  assert.ok(fake.logs.some((line) => line.includes('diag=same-step')), 'identical retry is visible in the log')
})

test('#353 P1-2: MAX_REPAIRS=2（3 次尝试）且 proof-repair 只在真的会再试时打', async () => {
  const steps = ['  exact h.elim', '  simp', '  apply? h', '  exact other.elim']
  let index = 0
  const fake = makeFakeFlow({
    translator: async () => JSON.stringify({ step: steps[Math.min(index++, steps.length - 1)], note: '' }),
  })
  const reply = await fake.send('一步把它证掉')
  assert.equal(reply.payload.status, 'rejected')
  assert.equal(reply.meta.outcome, 'rejected')
  assert.equal(reply.meta.attempts, 3)
  assert.equal(fake.translatorCalls.length, 3, 'one initial attempt + two self-repairs')
  const repairLogs = fake.logs.filter((line) => line.startsWith('proof-repair '))
  assert.equal(repairLogs.length, 2, 'proof-repair must not be logged after the last attempt')
  assert.ok(repairLogs[0].includes('attempt=1') && repairLogs[1].includes('attempt=2'), repairLogs.join(' | '))
  assert.equal(fake.logs.filter((line) => line.startsWith('proof-try ')).length, 3)
  assert.ok(String(reply.payload.note).includes('自动修 2 次'), reply.payload.note)
  assert.ok(!fake.logs.some((line) => line.includes('other.elim')), 'no fourth attempt after MAX_REPAIRS')
})

test('#353 P1-2: 修复总预算 SOKO_PROOF_REPAIR_BUDGET_MS=1 ⇒ 第一次失败后即停（不再调用翻译器）', async () => {
  const previousBudget = process.env.SOKO_PROOF_REPAIR_BUDGET_MS
  process.env.SOKO_PROOF_REPAIR_BUDGET_MS = '1'
  try {
    let calls = 0
    const fake = makeFakeFlow({
      translator: async () => {
        calls += 1
        await new Promise((resolve) => setTimeout(resolve, 12))
        return JSON.stringify({ step: calls === 1 ? '  exact h.elim' : '  simp', note: '' })
      },
    })
    const reply = await fake.send('消去 h')
    assert.equal(reply.payload.status, 'rejected')
    assert.equal(reply.meta.outcome, 'rejected')
    assert.equal(fake.translatorCalls.length, 1, 'budget is checked before starting any repair attempt')
    assert.equal(calls, 1)
    assert.ok(String(reply.payload.note).includes('预算'), reply.payload.note)
    assert.ok(String(reply.payload.note).includes('1 ms'), reply.payload.note)
    assert.equal(fake.logs.filter((line) => line.startsWith('proof-repair ')).length, 0,
      'no proof-repair when the next attempt will not run')
    assert.equal(fake.logs.filter((line) => line.startsWith('proof-budget ')).length, 1)
    assert.ok(reply.payload.diagnostics.some((d) => d.code === 'subset-dot-elim'), JSON.stringify(reply.payload.diagnostics))
    assert.equal(fake.state.saved.length, 0)
  } finally {
    if (previousBudget === undefined) delete process.env.SOKO_PROOF_REPAIR_BUDGET_MS
    else process.env.SOKO_PROOF_REPAIR_BUDGET_MS = previousBudget
  }
})

test('#353 P0-2: 单步指令返回 6 行整段证明 ⇒ over-answer 拒收、不落账', async () => {
  const six = [
    'intro a',
    'apply And.left hsup (f a)',
    'apply Exists.intro f',
    'apply And.intro hf',
    'apply And.intro hg',
    'rfl',
  ].join('\n')
  const same = makeFakeFlow({
    translator: async () => JSON.stringify({ step: six, note: '整段证明' }),
    gradeBody: async () => ({ diagnostics: [], closed: true }),
  })
  const reply = await same.send('先 apply And.left hsup')
  assert.equal(reply.payload.status, 'rejected')
  assert.equal(reply.meta.outcome, 'rejected')
  assert.equal(same.translatorCalls.length, 2, 'attempt 1 is rejected by precheck; the identical retry stops')
  assert.equal(same.state.saved.length, 0, 'over-answer must never be accepted/saved')
  assert.equal(same.state.done, false)
  const over = reply.payload.diagnostics.find((d) => d.code === 'over-answer')
  assert.ok(over !== undefined, JSON.stringify(reply.payload.diagnostics))
  assert.equal(over.step, 1, 'precheck diagnostic belongs to the would-be new step')
  assert.ok(String(reply.payload.note).includes('只做学习者指定的这一步'), reply.payload.note)
  assert.equal(same.logs.filter((line) => line.startsWith('proof-repair ')).length, 1)

  /* Distinct 6-line over-answers walk all 3 attempts and still never get accepted. */
  const distinct = ['intro a', 'intro b', 'intro c'].map((head) => six.replace(/^intro a/, head))
  let index = 0
  const other = makeFakeFlow({
    translator: async () => JSON.stringify({ step: distinct[Math.min(index++, distinct.length - 1)], note: '' }),
    gradeBody: async () => ({ diagnostics: [], closed: true }),
  })
  const second = await other.send('先 apply And.left hsup')
  assert.equal(second.payload.status, 'rejected')
  assert.equal(other.translatorCalls.length, 3)
  assert.equal(other.state.saved.length, 0)
  assert.ok(second.payload.diagnostics.some((d) => d.code === 'over-answer'), JSON.stringify(second.payload.diagnostics))
  assert.ok(String(second.payload.note).includes('自动修 2 次'), second.payload.note)
})

test('#353 P1-1: 多子句指令只翻出一步 ⇒ accepted note 追加「本步只做了其中的一步」', async () => {
  const clean = makeFakeFlow({
    translator: async () => JSON.stringify({ step: 'intro a', note: '' }),
    gradeBody: async () => ({ diagnostics: [], closed: false }),
  })
  const accepted = await clean.send('intro a 然后展开 PointwiseLe')
  assert.equal(accepted.payload.status, 'open')
  assert.equal(accepted.meta.outcome, 'accepted')
  assert.equal(accepted.meta.stage, 1)
  assert.equal(accepted.meta.attempts, 1)
  assert.equal(accepted.meta.literal, undefined)
  assert.ok(String(accepted.payload.note).includes('（本步只做了其中的一步；其余请下一步继续）'), accepted.payload.note)

  /* Translator already says what remains → no duplicate suffix. */
  const explicitNote = makeFakeFlow({
    translator: async () => JSON.stringify({ step: 'intro a', note: '本步只做了 intro a；其余下一步继续' }),
    gradeBody: async () => ({ diagnostics: [], closed: false }),
  })
  const kept = await explicitNote.send('intro a 然后展开 PointwiseLe')
  assert.equal(kept.payload.note, '本步只做了 intro a；其余下一步继续')

  /* Single-clause NL instruction → no suffix. */
  const single = makeFakeFlow({
    translator: async () => JSON.stringify({ step: 'intro a', note: '' }),
    gradeBody: async () => ({ diagnostics: [], closed: false }),
  })
  const plain = await single.send('先展开 IsSup')
  assert.equal(plain.payload.status, 'open')
  assert.equal(plain.payload.note, undefined)

  /* Explicit tactic literal → no suffix, no translator. */
  const literal = makeFakeFlow({
    translator: async () => JSON.stringify({ step: 'intro a', note: '' }),
    gradeBody: async () => ({ diagnostics: [], closed: false }),
  })
  const direct = await literal.send('intro a')
  assert.equal(direct.payload.status, 'open')
  assert.equal(direct.payload.note, undefined)
  assert.equal(direct.meta.outcome, 'accepted')
  assert.equal(direct.meta.literal, true)
  assert.equal(direct.meta.attempts, 0)
  assert.equal(literal.translatorCalls.length, 0)
})

test('#353 P1-1: 空翻译第 3 次成功（2 次内层 + 1 次带 nudge 的外层重试）', async () => {
  let calls = 0
  const requests = []
  const fake = makeFakeFlow({
    translator: async (request) => {
      calls += 1
      requests.push(request)
      if (calls <= 2) throw new Error('proof-translate-empty')
      return JSON.stringify({ step: 'intro x', note: '' })
    },
    gradeBody: async () => ({ diagnostics: [], closed: false }),
  })
  const reply = await fake.send('先引入 x')
  assert.equal(reply.payload.status, 'open')
  assert.equal(reply.meta.outcome, 'accepted')
  assert.equal(reply.meta.attempts, 3)
  assert.equal(calls, 3, 'two inner transport tries + one nudge outer try')
  const nudgePrompt = String(requests[2].messages[0].content[0].text)
  assert.ok(nudgePrompt.includes('上一轮输出为空；请只输出 {"step":"…","note":"…"} 的 JSON'), nudgePrompt.slice(-400))
  assert.equal(fake.logs.filter((line) => line.startsWith('proof-repair ')).length, 1)
  assert.ok(fake.logs.some((line) => line.startsWith('proof-try ') && line.includes('attempt=2') && line.includes('lit=0')))
})

test('#353 P1-2: 显式 tactic 字面快通道保原意（旧第 23 行不再拖死正确的新步）', async () => {
  /* Body accepted at stage 2; the OLD step 2 is now stale; user writes the correct
   * literal `exact hwc' a`: literal grading sees the old-body diagnostic → stale card,
   * ZERO translator calls (would be 112s of retries before #353). */
  const body = ['intro a', 'apply And.right (hh a) (c a)']
  const fake = makeFakeFlow({
    body,
    translator: async () => { throw new Error('translator must not be called for explicit tactics') },
    gradeBody: async () => ({
      diagnostics: [{ code: 'elab-implicit-argument-unsolved', line: 5, message: '旧第 2 步的隐式实参问题' }],
      closed: false,
    }),
  })
  const reply = await fake.send("exact hwc' a")
  assert.equal(reply.payload.status, 'stale')
  assert.equal(reply.payload.stale.step, 2)
  assert.equal(reply.payload.rewind, 1)
  assert.equal(fake.translatorCalls.length, 0)
  assert.equal(reply.meta.outcome, 'stale')
  assert.equal(reply.meta.attempts, 0)
  assert.equal(reply.meta.literal, true)
  assert.equal(reply.payload.draft, undefined)
  const tryLog = fake.logs.find((line) => line.startsWith('proof-try '))
  assert.ok(tryLog.includes('attempt=0 lit=1 ms='), tryLog)
})

test('#353 P1-2: 显式 tactic 字面快通道（真内核）— 有效 `unfold IsInf` 接受且 0 次翻译；`exact no_such_lemma` 直接拒、0 次翻译', async (t) => {
  const proofId = 'set-theory/I.11/unit30-lattices/inf_empty_iff_top'
  let translatorCalls = 0
  const branch = await startService(t, async () => {
    translatorCalls += 1
    return '{"step":"  apply And.right h c","note":"x"}'
  })
  const { send, readState, payloads } = branch
  const proofCard = fenceCard(await send('证明题 ' + proofId))
  assert.equal(proofCard.payload.id, proofId)

  /* valid literal tactic: accepted with ZERO translator calls */
  const accepted = fenceCard(await send('> ' + proofId + ' · 提交这一步\nunfold IsInf'))
  assert.equal(accepted.payload.status, 'open')
  assert.equal(accepted.payload.stage, 1)
  assert.deepEqual(readState().proof_body, ['unfold IsInf'])
  assert.equal(translatorCalls, 0, 'literal tactic must not call the translator')
  assert.equal(accepted.payload.draft, undefined)
  assert.equal(accepted.payload.note, undefined, 'explicit tactic accepted note may be empty')
  const acceptedJson = payloads[payloads.length - 1]
  assert.deepEqual(acceptedJson.quiz_meta,
    { outcome: 'accepted', stage: 1, attempts: 0, intent: 'literal-step', literal: true, source: 'literal' },
    'quiz_meta must reach the HTTP JSON reply as a top-level field (#357 adds intent/source)')
  assert.equal(acceptedJson.choices[0].finish_reason, 'tool_calls', 'existing completion fields stay unchanged')

  /* invalid literal tactic: unknown identifier is a real literal failure (option A),
   * NOT rewritten by the translator and NOT falling through to NL translation. */
  const before = readState().proof_body
  const rejected = fenceCard(await send('> ' + proofId + ' · 提交这一步\nexact no_such_lemma'))
  assert.equal(rejected.payload.status, 'rejected')
  assert.equal(rejected.payload.draft, 'exact no_such_lemma', 'the literal intent is preserved in draft')
  assert.ok(String(rejected.payload.note).includes('你写的是明确 tactic'), rejected.payload.note)
  assert.ok(String(rejected.payload.note).includes('不会把它换成别的策略'), rejected.payload.note)
  assert.ok((rejected.payload.diagnostics || []).some((d) => d.code === 'elab-unknown-identifier'),
    JSON.stringify(rejected.payload.diagnostics))
  assert.equal(rejected.payload.diagnostics[0].step, 2, 'kernel diagnostic on the new step maps to step 2')
  assert.equal(translatorCalls, 0, 'invalid literal must not call the translator (unknown identifier ≠ parse error)')
  assert.deepEqual(readState().proof_body, before, 'a rejected literal must not change the body')
  const rejectedJson = payloads[payloads.length - 1]
  const rejectedMeta = rejectedJson.quiz_meta
  assert.equal(rejectedMeta.outcome, 'rejected')
  assert.equal(rejectedMeta.stage, 1)
  assert.equal(rejectedMeta.attempts, 0)
  assert.equal(rejectedMeta.literal, true)
  assert.equal(rejectedMeta.source, 'literal')
  assert.equal(rejectedMeta.intent, 'literal-step')
  assert.ok(rejectedMeta.suggestion !== null && typeof rejectedMeta.suggestion === 'object',
    'rejected literal carries the diagnostic-coach suggestion metadata (#357 B)')
  assert.equal(typeof rejectedMeta.suggestion.offered, 'boolean')
})

test('service #353: 预检拦截（非假设 cases / @局部假设 / rfl 项）不调用翻译器', async (t) => {
  /* Literal cases on an expression, `@` on a local hypothesis and `rfl` as a term are
   * rejected by precheck before grading, with 0 translator calls. */
  const proofId = 'set-theory/I.1/unit104-classical/not_forall_imp_exists'
  let translatorCalls = 0
  const branch = await startService(t, async () => {
    translatorCalls += 1
    return '{"step":"  apply Classical.byContradiction","note":"反证"}'
  })
  const { send, readState } = branch
  fenceCard(await send('证明题 ' + proofId))
  const before = readState().proof_body
  const nonHyp = fenceCard(await send('> ' + proofId + ' · 提交这一步\ncases And.right h'))
  assert.equal(nonHyp.payload.status, 'rejected')
  assert.ok(nonHyp.payload.diagnostics.some((d) => d.code === 'cases-non-hyp'), JSON.stringify(nonHyp.payload.diagnostics))
  assert.equal(nonHyp.payload.diagnostics[0].step, 1, 'precheck diagnostic is tagged with the would-be new step')
  assert.equal(translatorCalls, 0)
  const atCard = fenceCard(await send('> ' + proofId + ' · 提交这一步\napply @h'))
  assert.equal(atCard.payload.status, 'rejected')
  assert.ok(atCard.payload.diagnostics.some((d) => d.code === 'at-local'), JSON.stringify(atCard.payload.diagnostics))
  assert.equal(translatorCalls, 0)
  const rflCard = fenceCard(await send('> ' + proofId + ' · 提交这一步\nexact rfl'))
  assert.equal(rflCard.payload.status, 'rejected')
  assert.ok(rflCard.payload.diagnostics.some((d) => d.code === 'rfl-term'), JSON.stringify(rflCard.payload.diagnostics))
  assert.equal(translatorCalls, 0)
  assert.deepEqual(readState().proof_body, before, 'precheck rejections never change the body')
})

test('service #353: 翻译器 prompt 含新规则（等式只用 @Eq.subst / rfl 项 / @ 常量 / 保原意 / 单步 / 半句 note）', async (t) => {
  let requests = []
  const branch = await startService(t, async (request) => {
    requests.push(request)
    return JSON.stringify({ step: '  apply Classical.byContradiction (∃ (x : α), P x)', note: '' })
  })
  const { send } = branch
  fenceCard(await send('证明题 ' + PROOF_ID))
  fenceCard(await send('> ' + PROOF_ID + ' · 提交这一步\n先反证'))
  assert.equal(requests.length, 1)
  const system = String(requests[0].system)
  for (const needle of [
    '只**追加**',
    'apply Or.elim h',
    '只做学习者指定的这一步',
    '只输出分解目标的那一步',
    'h.elim',
    '只输出一个 JSON 对象',
    '@Eq.subst',
    'rel_subst_right',
    "apply @Eq.subst β (fun (x : β) => r x (c a)) (w a) a' (And.right h)",
    'rfl` 只能单独作一条 tactic 行',
    'Eq.refl',
    '绝不写** `@hc`',
    'unfold … at h',
    '不要声称本子集不支持',
    '明确 tactic 保原意',
    '不要改成 `apply And.right',
    '证完 / 收尾 / 做完 / 补全',
    '本步只做了…；其余（…）请下一步继续',
  ]) {
    assert.ok(system.includes(needle), 'translator prompt must include: ' + needle)
  }
  assert.ok(!system.includes('apply @Or.elim'), 'must not teach the old @Or.elim workaround')
  assert.ok(!system.includes('rw / rfl'), 'must not whitelist rw / rfl')
})

/* ============================================================ #355 P1-B / P1-C */

test('#355 P1-B: normalizeProofInput 只把四个弯引号映射成 ASCII，其它文字不动', () => {
  assert.equal(normalizeProofInput('exact hwc\u2019 a'), "exact hwc' a")
  assert.equal(normalizeProofInput('\u2018hwc\u2019'), "'hwc'")
  assert.equal(normalizeProofInput('\u201cA\u201d'), '"A"')
  assert.equal(normalizeProofInput("exact hwc' a"), "exact hwc' a", 'ASCII quotes stay untouched')
  assert.equal(normalizeProofInput('  前后空白  '), '  前后空白  ', 'spacing and CJK stay untouched')
  assert.equal(normalizeProofInput('a \u2032 b \u2033 c \u2018\u2019\u201c\u201d'), "a \u2032 b \u2033 c ''\"\"",
    'only the four curly quote characters are mapped')
  assert.equal(normalizeProofInput('证明已经在条件里了'), '证明已经在条件里了')
  assert.equal(normalizeProofInput(''), '')
  assert.equal(normalizeProofInput(null), '')
})

test('#355 P1-B: 裸 exact/apply/cases 预检给可读诊断；带实参的写法不误伤', () => {
  const exact = precheckStep('exact')
  assert.deepEqual(exact.map((d) => d.code), ['tactic-missing-arg'], 'bare exact must not reach the kernel')
  assert.equal(exact[0].line, 1, 'diagnostic line is the 1-based offending line in the step')
  assert.ok(exact[0].message.includes('exact'), exact[0].message)
  assert.ok(exact[0].message.includes("exact hwc' a"), 'exact diagnostic must carry a concrete example: ' + exact[0].message)
  assert.ok(!exact[0].message.includes('洞不在可填写的位置'), 'must not be the old confusing kernel error')

  const apply = precheckStep('apply')
  assert.deepEqual(apply.map((d) => d.code), ['tactic-missing-arg'])
  assert.ok(apply[0].message.includes('apply') && apply[0].message.includes('apply Set.ext'), apply[0].message)

  const cases = precheckStep('cases')
  assert.deepEqual(cases.map((d) => d.code), ['tactic-missing-arg'],
    'bare cases reports missing-arg only, not a stacked cases-non-hyp')
  assert.ok(cases[0].message.includes('cases') && cases[0].message.includes('cases h'), cases[0].message)

  /* bullet + indented lines: the offending line is located */
  assert.deepEqual(precheckStep('intro h\n· exact').map((d) => ({ code: d.code, line: d.line })),
    [{ code: 'tactic-missing-arg', line: 2 }])
  assert.deepEqual(precheckStep('intro h\n  apply').map((d) => ({ code: d.code, line: d.line })),
    [{ code: 'tactic-missing-arg', line: 2 }])
  assert.deepEqual(precheckStep('  exact -- 待补').map((d) => d.code), ['tactic-missing-arg'],
    'a trailing comment does not make bare exact valid')

  /* tactics with their argument are clean */
  assert.deepEqual(precheckStep("exact hwc' a"), [])
  assert.deepEqual(precheckStep('apply Set.ext'), [])
  assert.deepEqual(precheckStep('cases h'), [])
  assert.deepEqual(precheckStep('intro h\n  exact h'), [], 'indented exact with an item is fine')
})

test('#355 P1-B: 弯引号指令 `exact hwc’ a` 归一化后走字面通道并闭合（0 次翻译、日志留痕）', async () => {
  const gradedSteps = []
  const fake = makeFakeFlow({
    translator: async () => { throw new Error('translator must not be called for explicit tactics') },
    gradeBody: async (exercise, steps) => {
      gradedSteps.push(steps[steps.length - 1])
      return { diagnostics: [], closed: true }
    },
  })
  const reply = await fake.send('exact hwc\u2019 a')
  assert.equal(reply.payload.status, 'closed')
  assert.equal(reply.meta.outcome, 'closed')
  assert.equal(reply.meta.literal, true, 'normalized text is still an explicit tactic')
  assert.equal(reply.meta.attempts, 0)
  assert.equal(fake.translatorCalls.length, 0, 'a curly quote must not derail the explicit literal path')
  assert.deepEqual(gradedSteps, ["exact hwc' a"], 'the grader must see the ASCII apostrophe')
  assert.equal(reply.payload.tactics[reply.payload.tactics.length - 1], "exact hwc' a")
  assert.equal(reply.payload.lastInput, "exact hwc' a")
  /* literal close keeps the existing fixed note */
  assert.equal(reply.payload.note, '证明闭合！点【继续做题】回选择题，或【换题】再来一道证明题。')
  const normalizeLog = fake.logs.find((line) => line.startsWith('proof-normalize '))
  assert.ok(normalizeLog !== undefined, 'curly normalization must leave a log line: ' + fake.logs.join(' | '))
  assert.ok(normalizeLog.includes('id=' + FAKE_ID) && normalizeLog.includes('curly=1'), normalizeLog)
  const tryLog = fake.logs.find((line) => line.startsWith('proof-try '))
  assert.ok(tryLog.includes("exact hwc' a"), tryLog)
})

test('#355 P1-B: 预检 line 映射到合成证明的文件行号（裸 exact 在第 2 步 ⇒ 文件第 5 行）', async () => {
  const fake = makeFakeFlow({
    body: ['intro x'],
    translator: async () => { throw new Error('translator must not be called for explicit tactics') },
    gradeBody: async () => ({ diagnostics: [], closed: false }),
  })
  const reply = await fake.send('exact')
  assert.equal(reply.payload.status, 'rejected')
  const diagnostic = reply.payload.diagnostics.find((d) => d.code === 'tactic-missing-arg')
  assert.ok(diagnostic !== undefined, JSON.stringify(reply.payload.diagnostics))
  assert.equal(diagnostic.step, 2, 'diagnostic belongs to the would-be new step')
  /* FAKE_TEMPLATE: 3 header lines; step 1 at line 4 ⇒ new step 2 at line 5. */
  assert.equal(diagnostic.line, 5, 'precheck line is mapped to the composed proof file line')
})

test('#355 P1-B: 指令与翻译器产出的弯引号都先归一化，再进翻译 prompt / 判卷', async () => {
  const gradedSteps = []
  const fake = makeFakeFlow({
    translator: async () => JSON.stringify({ step: 'exact hwc\u2019 a', note: '收尾' }),
    gradeBody: async (exercise, steps) => {
      gradedSteps.push(steps[steps.length - 1])
      return { diagnostics: [], closed: true }
    },
  })
  const reply = await fake.send('用 hwc\u2019 a 收尾')
  assert.equal(reply.payload.status, 'closed')
  assert.equal(reply.meta.literal, undefined)
  const promptUser = String(fake.translatorCalls[0].messages[0].content[0].text)
  assert.ok(promptUser.includes("用 hwc' a 收尾"), 'translator prompt must receive normalized learner words: ' + promptUser.slice(-160))
  assert.ok(!promptUser.includes('\u2019'), 'translator prompt must not echo curly quotes: ' + promptUser.slice(-160))
  assert.deepEqual(gradedSteps, ["exact hwc' a"], 'translator-produced curly quotes are normalized before grading')
  assert.equal(reply.payload.tactics[reply.payload.tactics.length - 1], "exact hwc' a")
  assert.ok(fake.logs.some((line) => line.startsWith('proof-normalize ') && line.includes('curly=1') && !line.includes('source=translator')),
    'instruction normalization logged: ' + fake.logs.join(' | '))
  assert.ok(fake.logs.some((line) => line.startsWith('proof-normalize ') && line.includes('curly=1') && line.includes('source=translator')),
    'translator step normalization logged: ' + fake.logs.join(' | '))
})

test('#355 P1-C: 自然语言翻译收尾闭合 ⇒ 闭合卡说明最后一步来自翻译并保留 translator note', async () => {
  /* #357 B：完成声明（「证明已经在条件里了」）改为 advisor close-policy（见 proof-smart.test.mjs）；
   * 这里用普通单步指令走 grounded 翻译器，验证闭合卡的翻译来源说明仍成立。 */
  const words = "用 exact hwc' a 把最后一步接上"
  const fake = makeFakeFlow({
    translator: async () => JSON.stringify({ step: "exact hwc' a", note: "用 hwc' a 收尾即可" }),
    gradeBody: async () => ({ diagnostics: [], closed: true }),
  })
  const reply = await fake.send(words)
  assert.equal(reply.payload.status, 'closed')
  assert.equal(reply.meta.outcome, 'closed')
  assert.equal(reply.meta.literal, undefined)
  assert.equal(reply.meta.source, 'translator')
  assert.equal(reply.meta.closePolicy, 'translated')
  const note = String(reply.payload.note || '')
  for (const needle of ['证明闭合！', "exact hwc' a", "用 hwc' a 收尾即可", words, '由你的话翻译', '继续做题', '换题']) {
    assert.ok(note.includes(needle), 'closed note must include ' + needle + ': ' + note)
  }
  assert.equal(reply.payload.lastInput, words)
  assert.equal(reply.payload.tactics[reply.payload.tactics.length - 1], "exact hwc' a")
  /* #357 C：闭合卡带 reopen / canReopen（【撤销闭合】按钮的 data-reopen）。 */
  assert.equal(reply.payload.reopen, 0, 'stage 1 closure can undo back to step 0')
  assert.equal(reply.payload.canReopen, true)
})

test('#355 P1-C: 闭合卡 note 有界；translator note 为空时不留空句', () => {
  const longWords = '请'.repeat(80)
  const longNote = '说'.repeat(200)
  const withNote = closedTranslatedNote(longWords, "exact hwc' a", longNote)
  assert.ok(withNote.startsWith('证明闭合！'), withNote)
  assert.ok(withNote.includes('请'.repeat(59) + '…'), 'instruction is capped at ~60 chars: ' + withNote)
  assert.ok(withNote.includes('说'.repeat(119) + '…'), 'translator note is capped at ~120 chars: ' + withNote)
  assert.ok(withNote.length < 320, 'closed note stays bounded: ' + withNote.length)
  assert.ok(withNote.includes('继续做题') && withNote.includes('换题'))
  const empty = closedTranslatedNote('证明已经在条件里了', "exact hwc' a", '')
  assert.equal(empty,
    "证明闭合！已按你的话「证明已经在条件里了」追加：exact hwc' a（由你的话翻译而来）。点【继续做题】回选择题，或【换题】再来一道证明题。")
  /* 翻译器 note 没有句末标点 ⇒ 自动补「。」再接下句；已有标点/省略号则不重复补。 */
  const bareNote = closedTranslatedNote('证明已经在条件里了', "exact hwc' a", "用 hwc' a 收尾即可")
  assert.ok(bareNote.includes("用 hwc' a 收尾即可。 点【继续做题】"), bareNote)
  const punctuated = closedTranslatedNote('证明已经在条件里了', "exact hwc' a", "用 hwc' a 收尾即可。")
  assert.ok(punctuated.includes("用 hwc' a 收尾即可。 点【继续做题】"), punctuated)
  assert.ok(!punctuated.includes('。。'), 'existing sentence punctuation is not doubled: ' + punctuated)
})

test('#355 P1-C: 开放接受卡带 lastInput；字面闭合卡保持原固定 note', async () => {
  const open = makeFakeFlow({
    translator: async () => JSON.stringify({ step: 'intro x', note: '引入 x' }),
    gradeBody: async () => ({ diagnostics: [], closed: false }),
  })
  const accepted = await open.send('先引入 x')
  assert.equal(accepted.payload.status, 'open')
  assert.equal(accepted.payload.lastInput, '先引入 x')

  const literalClosed = makeFakeFlow({
    translator: async () => { throw new Error('translator must not be called') },
    gradeBody: async () => ({ diagnostics: [], closed: true }),
  })
  const closed = await literalClosed.send('rfl')
  assert.equal(closed.payload.status, 'closed')
  assert.equal(closed.payload.note, '证明闭合！点【继续做题】回选择题，或【换题】再来一道证明题。')
  assert.equal(closed.payload.lastInput, 'rfl')
  assert.equal(literalClosed.translatorCalls.length, 0)
})

test('service #355 P1-B: 裸 `exact` 返回可读 rejected（不再「洞不在可填写的位置」），证明体不变', async (t) => {
  const proofId = 'set-theory/I.11/unit30-lattices/inf_empty_iff_top'
  let translatorCalls = 0
  const branch = await startService(t, async () => {
    translatorCalls += 1
    return '{"step":"  unfold IsInf","note":"x"}'
  })
  const { send, readState } = branch
  fenceCard(await send('证明题 ' + proofId))
  const before = readState().proof_body
  const card = fenceCard(await send('> ' + proofId + ' · 提交这一步\nexact'))
  assert.equal(card.payload.status, 'rejected')
  const diagnostic = (card.payload.diagnostics || []).find((item) => item.code === 'tactic-missing-arg')
  assert.ok(diagnostic !== undefined, JSON.stringify(card.payload.diagnostics))
  assert.ok(diagnostic.message.includes('exact'), diagnostic.message)
  assert.ok(diagnostic.message.includes("exact hwc' a"), diagnostic.message)
  assert.ok(!String(diagnostic.message).includes('洞不在可填写的位置'), diagnostic.message)
  assert.equal(card.payload.draft, 'exact')
  assert.equal(card.payload.lastInput, 'exact')
  assert.equal(card.payload.stage, 0)
  assert.equal(diagnostic.step, 1, 'precheck diagnostic belongs to the would-be new step')
  /* inf_empty_iff_top 模板有 7 行头（import×4、空行、theorem 两行）⇒ 第 1 步从文件第 8 行起。 */
  assert.equal(diagnostic.line, 8, 'precheck line maps to the composed proof file line, like kernel diagnostics')
  assert.equal(translatorCalls, 0, 'bare exact is caught by precheck before the translator')
  assert.deepEqual(readState().proof_body, before, 'a rejected bare exact must not change the body')
})

/* ============================================================ #363 多子目标 + 多动作 */

test('#363 pure: goalHeadKind / crossGoalGuard / goalGuardNote / editMetaNote / partialNoteOf', () => {
  const FORWARD = 'x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x)))) → x ∈ (fun (x : α) => ¬ (A x))'
  const REVERSE = 'x ∈ (fun (x : α) => ¬ (A x)) → x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x))))'
  const AFTER_INTRO = 'x ∈ (fun (x : α) => ¬ (A x))'
  const goals3 = [{ goal: FORWARD, binders: [] }, { goal: REVERSE, binders: [] }]
  const goals4 = [{ goal: AFTER_INTRO, binders: [{ name: 'h', ty: 'x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x))))' }] }, { goal: REVERSE, binders: [] }]

  assert.equal(goalHeadKind(FORWARD), 'arrow')
  assert.equal(goalHeadKind(REVERSE), 'arrow')
  assert.equal(goalHeadKind(AFTER_INTRO), 'not')
  assert.equal(goalHeadKind('x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x))))'), 'or')
  assert.equal(goalHeadKind('(A x ∧ B x)'), 'and')
  assert.equal(goalHeadKind('a = b'), 'eq')
  assert.equal(goalHeadKind('A ↔ B'), 'iff')
  assert.equal(goalHeadKind('x ∈ A ∪ B'), 'membership', 'set-union membership is not a confident ∨ goal text')
  assert.equal(goalHeadKind('a ∈ A → a ∈ B'), 'arrow')

  /* Incident sentence at stage 3: Or.inr cannot fit goal 1; it is goal 2's plan. */
  const incident = 'intro h ，接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h'
  const g3 = crossGoalGuard(incident, goals3)
  assert.equal(g3.kind, 'other-goal')
  assert.equal(g3.trigger, 'Or.inr')
  assert.equal(g3.total, 2)
  assert.equal(g3.otherIndex, 2)
  assert.equal(g3.hasIntro, true)
  /* Stage 4 `apply Or.inr`: no intro in the sentence, yet goal 2 (intro then disjunction) is identified. */
  const g4 = crossGoalGuard('apply Or.inr', goals4)
  assert.equal(g4.kind, 'other-goal')
  assert.equal(g4.otherIndex, 2)
  assert.equal(g4.hasIntro, false)
  /* Goal 2 is the current (only) goal and the plan starts with intro → Or.inr fits it: no guard. */
  assert.equal(crossGoalGuard('intro h 然后证明Or.inr', [{ goal: REVERSE, binders: [] }]), null)
  /* Legit current-goal multi-action / Or.elim on a hypothesis / negated mention / vague wording → no guard. */
  assert.equal(crossGoalGuard('intro x 然后 constructor 分成两个目标', goals3), null)
  assert.equal(crossGoalGuard('用 Or.elim 来分类讨论 h', goals4), null)
  assert.equal(crossGoalGuard('不要用 Or.inr，改用别的', goals3), null)
  assert.equal(crossGoalGuard('Or.inr 不行，应该用 Or.elim h', goals3), null, 'post-negation is not a plan')
  assert.equal(crossGoalGuard('Or.inr 用不到这儿，用 Or.elim', goals4), null, 'post-negation is not a plan')
  assert.equal(crossGoalGuard('右边那支先放一放', goals4), null)
  /* B2: NL plan without intro on a goal that becomes the shape after intro (last goal
   * `P → (Q ∨ R)` + 「接着证明 Or.inr」) is left to the translator (it can prepend intro);
   * an explicit literal `apply Or.inr` before the intro is still guarded with the hint. */
  assert.equal(crossGoalGuard('接着证明 Or.inr', [{ goal: REVERSE, binders: [] }]), null)
  assert.equal(crossGoalGuard('接着证明 Or.inr', goals4).kind, 'other-goal',
    'stage 4 goal 1 (¬A x) does not become a disjunction even after intro → still guarded')
  const litGuard = crossGoalGuard('apply Or.inr', [{ goal: REVERSE, binders: [] }], { literal: true })
  assert.equal(litGuard.kind, 'not-this-goal')
  assert.ok(goalGuardNote(litGuard, 8).includes('先 `intro`'), 'literal guard hint teaches intro first')
  /* And.intro on a goal that (after intro) is a disjunction can be a later step of the
   * same goal (intro → Or.inr → And.intro): legitimate multi-step plan, never blocked. */
  assert.equal(crossGoalGuard('intro h，右半部分是一个And，用 And.intro', [{ goal: REVERSE, binders: [] }]), null)
  assert.equal(crossGoalGuard('右半部分是一个And，用 And.intro', [{ goal: REVERSE, binders: [] }]), null)
  assert.equal(crossGoalGuard('intro h，右支用 And.intro', [{ goal: REVERSE, binders: [] }]), null)
  assert.equal(crossGoalGuard('用 Or.elim h 分情况，右支用 And.intro', [{ goal: 'A ∨ B', binders: [] }]), null)
  assert.equal(crossGoalGuard('apply Or.inr', [{ goal: 'x ∈ A ∪ B', binders: [] }]), null,
    'uncertain membership shape is left to the kernel/translator')
  /* And.intro on a non-conjunction goal with no later conjunction goal → not-this-goal. */
  const gAnd = crossGoalGuard('接着 apply And.intro', goals4)
  assert.equal(gAnd.kind, 'not-this-goal')
  assert.equal(gAnd.trigger, 'And.intro')

  const note3 = goalGuardNote(g3, 3)
  for (const part of ['没有写盘', '第 3 步', '剩余 2 个目标', '当前目标 1/2', '不是析取式', '目标 2/2', '整句都没有执行', '撤销一步']) {
    assert.ok(note3.includes(part), 'guard note missing ' + part + ': ' + note3)
  }
  assert.ok(!note3.includes('请下一步继续'), 'guard note must not promise 下一步继续: ' + note3)
  const note4 = goalGuardNote(g4, 4)
  for (const part of ['没有写盘', '第 4 步', '当前目标 1/2', '不是析取式', '目标 2/2', 'Or.inr', '先 `intro` 后才是析取式']) {
    assert.ok(note4.includes(part), 'guard note 4 missing ' + part + ': ' + note4)
  }

  const edit = editMetaNote({}, goals4, 4, '这个能改吗')
  for (const part of ['能改', '第 4 步', '当前目标 1/2', '撤销一步', '回到第 3 步', '一次只执行当前目标的一步', '没有写盘']) {
    assert.ok(edit.includes(part), 'edit meta note missing ' + part + ': ' + edit)
  }
  /* Meta regex coverage (verifier C): edit variants / step-back questions / capability wording. */
  const editVariants = ['改一下可以吗', '修改一下可以吗', '能改一下吗', '改不了吗', '不能改吗', '怎样改',
    '能回到上一步吗', '能回到第3步吗', '可以回到上一步吗', '为什么我改不了', '能不能撤销上一步']
  for (const text of editVariants) {
    const info = analyzeInstruction(text, {})
    assert.equal(info.kind, 'question', text + ' must be a question: ' + JSON.stringify(info))
    assert.equal(info.metaEdit, true, text + ' must be metaEdit')
  }
  for (const text of ['为什么只能一步', '谁限制的', '现在一次能走几步', '一次只能走一步吗']) {
    const info = analyzeInstruction(text, {})
    assert.equal(info.kind, 'question', text + ' must be a question: ' + JSON.stringify(info))
    assert.equal(info.metaCapability, true, text + ' must be metaCapability')
  }
  /* How-to / rewrite questions must NOT be swept into meta-edit. */
  for (const text of ['用 h 改写目标，可以吗', '可以把 h 改成 And.left h 吗', '用 h 改写目标吗']) {
    assert.equal(analyzeInstruction(text, {}).metaEdit, false, text + ' must not be metaEdit')
  }
  const editPlan = editMetaNote({}, goals4, 4, '接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗')
  for (const part of ['能改', '目标 2/2', 'Or.inr', '不是当前目标 1/2', '没有写盘']) {
    assert.ok(editPlan.includes(part), 'edit meta note plan missing ' + part + ': ' + editPlan)
  }
  const cap = editMetaNote({}, goals4, 4, '现在一次就能走一步tactic吗？谁限制的？', { capability: true })
  for (const part of ['一步 tactic', '不是内核限制', '撤销一步', '当前目标 1/2', '没有写盘']) {
    assert.ok(cap.includes(part), 'capability note missing ' + part + ': ' + cap)
  }

  /* partial notes: N=1 keeps the #353 wording; N>1 adds goal context + later-goal warning. */
  const oldSuffix = '（本步只做了其中的一步；其余请下一步继续）'
  assert.deepEqual(partialNoteOf('intro a 然后展开', 'intro a', '', { goalCount: 1 }), { note: oldSuffix, partial: true })
  assert.deepEqual(partialNoteOf('intro a 然后展开', 'intro a', '', { goalCount: 0 }), { note: oldSuffix, partial: true })
  assert.equal(partialNoteOf('intro a 然后展开', 'intro a', '', { goalCount: 2 }).note,
    '（本步只做了其中的一步，作用于当前目标 1/2；其余请下一步继续——若它们属于后面的目标，需先完成当前目标 1/2）')
  const keptMulti = partialNoteOf('intro a 然后展开', 'intro a', '只做了 intro a；其余请下一步继续', { goalCount: 2 })
  assert.ok(keptMulti.note.startsWith('只做了 intro a；其余请下一步继续'), keptMulti.note)
  assert.ok(keptMulti.note.includes('本步作用于当前目标 1/2'), keptMulti.note)
  assert.equal(keptMulti.partial, true)
  assert.equal(partialNoteOf('intro a 然后证完', 'intro a', '', { goalCount: 2 }).partial, false)

  /* Undo/reset commands typed in the card input box. */
  assert.deepEqual(parseCardRewind('撤销一步'), {})
  assert.deepEqual(parseCardRewind('撤销一步。'), {})
  assert.deepEqual(parseCardRewind('撤销'), {})
  assert.deepEqual(parseCardRewind('回到第 2 步'), { stage: 2 })
  assert.deepEqual(parseCardRewind('回到 2 步'), { stage: 2 })
  assert.deepEqual(parseCardRewind('重做这题'), { stage: 0, confirm: true })
  assert.equal(parseCardRewind('intro h'), null)
  assert.equal(parseCardRewind('证明右边'), null)
  assert.equal(parseCardRewind('撤销闭合'), null, 'closed-only reopen stays with the closed-card path')
})

const SYMDIFF_S3 = ['unfold symmDiff', 'apply Set.ext', 'intro x\n  constructor']
const SYMDIFF_STEPS = [...SYMDIFF_S3, 'intro h']

/** Derive `symmDiff_univ` via the real #361 script and advance to the requested stage. */
async function seedSymdiffStage(branch, stage) {
  const { stateFile, readState, send } = branch
  seedState(stateFile, SYMDIFF_SEED)
  fenceCard(await send(SYMDIFF_TYPED))
  for (const step of SYMDIFF_STEPS.slice(0, stage)) {
    const card = fenceCard(await send('> ' + SYMDIFF_DERIVED + ' · 提交这一步\n' + step))
    assert.equal(card.payload.status, 'open', 'seed step failed: ' + step + ' => ' + JSON.stringify(card.payload.diagnostics || card.payload.note))
  }
  assert.deepEqual(readState().proof_body, SYMDIFF_STEPS.slice(0, stage))
}

test('#363 service: stage 3 两目标多动作句（intro h + Or.inr 计划）不写盘、说明属于目标 2/2；末尾元问题回答能改；stage 4 apply Or.inr 有目标解释；撤销一步回 stage 3', async (t) => {
  let translatorCalls = 0
  const branch = await startService(t, async () => {
    translatorCalls += 1
    return JSON.stringify({ step: 'intro h', note: '本步只做了 intro h；其余（用 Or.inr 构造，并利用 univ 为真与 h 证明 And）请下一步继续。' })
  })
  const { send, readState, payloads } = branch
  await seedSymdiffStage(branch, 3)
  translatorCalls = 0

  const incident = 'intro h ，接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h'
  const beforeStage3 = readState()
  const card = fenceCard(await send('> ' + SYMDIFF_DERIVED + ' · 提交这一步\n' + incident))
  assert.equal(card.kind, 'goal')
  assert.equal(card.payload.status, 'note')
  assert.equal(card.payload.stage, 3)
  assert.deepEqual(card.payload.tactics, SYMDIFF_S3)
  assert.equal(card.payload.goals.length, 2)
  const note = String(card.payload.note)
  for (const part of ['没有写盘', '第 3 步', '剩余 2 个目标', '当前目标 1/2', '不是析取式', '目标 2/2', 'Or.inr', '整句都没有执行', '撤销一步']) {
    assert.ok(note.includes(part), 'incident note missing ' + part + ': ' + note)
  }
  assert.ok(!note.includes('请下一步继续'), 'guard note must not say 请下一步继续: ' + note)
  assert.equal(card.payload.draft, incident)
  assert.equal(card.payload.lastInput, incident)
  assert.equal(card.payload.partial, undefined)
  assert.equal(card.payload.consult.kind, 'meta')
  const guardMeta = payloads.at(-1).quiz_meta
  assert.equal(guardMeta.outcome, 'note')
  assert.equal(guardMeta.source, 'goal-guard')
  assert.equal(guardMeta.intent, 'cross-goal')
  assert.deepEqual(guardMeta.goals, { current: 1, total: 2 })
  assert.equal(guardMeta.otherGoal, 2)
  assert.equal(guardMeta.attempts, 0)
  let state = readState()
  assert.deepEqual(state.proof_body, beforeStage3.proof_body, 'guard must not write proof_body')
  /* The guard records a `goal-mismatch` reject (kernel not called) so 「为什么错」 explains it. */
  assert.equal(state.proof_last_reject.stage, 3)
  assert.equal(state.proof_last_reject.diagnostics[0].code, 'goal-mismatch')
  assert.equal(state.history.length, beforeStage3.history.length)
  assert.equal(translatorCalls, 0, 'cross-goal guard must not call the translator')
  /* Follow-up 「为什么错」: read-only consult explains the target mismatch from that record. */
  const whyCard = fenceCard(await send('> ' + SYMDIFF_DERIVED + ' · 提交这一步\n为什么错'))
  assert.equal(whyCard.payload.status, 'note')
  assert.ok(String(whyCard.payload.note).includes('与当前目标对不上'), 'why consult must explain goal-mismatch: ' + String(whyCard.payload.note))
  assert.equal(translatorCalls, 0)

  /* Same sentence with the trailing 「这个能改吗」: read-only meta reply answers it + explains the plan. */
  const withQ = incident + '。这个能改吗'
  const qCard = fenceCard(await send('> ' + SYMDIFF_DERIVED + ' · 提交这一步\n' + withQ))
  assert.equal(qCard.payload.status, 'note')
  assert.equal(qCard.payload.stage, 3)
  assert.deepEqual(qCard.payload.tactics, SYMDIFF_S3)
  const qNote = String(qCard.payload.note)
  for (const part of ['能改', '第 3 步', '回到第 2 步', '当前目标 1/2', '目标 2/2', 'Or.inr', '没有写盘']) {
    assert.ok(qNote.includes(part), 'meta+plan note missing ' + part + ': ' + qNote)
  }
  assert.ok(!qNote.includes('请下一步继续'), qNote)
  const qMeta = payloads.at(-1).quiz_meta
  assert.equal(qMeta.source, 'consult')
  assert.equal(qMeta.intent, 'question')
  assert.equal(qMeta.action, 'meta-edit')
  assert.equal(qMeta.consultKind, 'meta')
  assert.equal(qMeta.questionKind, 'meta-edit')
  assert.deepEqual(qMeta.goals, { current: 1, total: 2 })
  assert.equal(translatorCalls, 0)

  /* Single-action regression: literal `intro h` still applies to goal 1 (stage 3 → 4), no partial note. */
  const stepCard = fenceCard(await send('> ' + SYMDIFF_DERIVED + ' · 提交这一步\nintro h'))
  assert.equal(stepCard.payload.status, 'open')
  assert.equal(stepCard.payload.stage, 4)
  assert.equal(stepCard.payload.goals.length, 2)
  assert.equal(stepCard.payload.tactics[3], 'intro h')
  assert.equal(stepCard.payload.note, undefined, 'single-action intro h keeps no partial note')
  assert.equal(stepCard.payload.partial, undefined)
  const stepMeta = payloads.at(-1).quiz_meta
  assert.equal(stepMeta.outcome, 'accepted')
  assert.equal(stepMeta.intent, 'literal-step')
  assert.deepEqual(stepMeta.goals, { current: 1, total: 2 })
  assert.equal(stepMeta.partial, undefined)

  /* Stage 4 + literal `apply Or.inr`: target explanation (current goal is not a disjunction), not a generic rejection. */
  const stage4 = readState()
  const wtCard = fenceCard(await send('> ' + SYMDIFF_DERIVED + ' · 提交这一步\napply Or.inr'))
  assert.equal(wtCard.payload.status, 'note')
  assert.equal(wtCard.payload.stage, 4)
  assert.deepEqual(wtCard.payload.tactics, stage4.proof_body)
  assert.equal(wtCard.payload.draft, 'apply Or.inr')
  const wtNote = String(wtCard.payload.note)
  for (const part of ['没有写盘', '当前目标 1/2', '不是析取式', '目标 2/2', 'Or.inr', '先 `intro` 后才是析取式', '撤销一步']) {
    assert.ok(wtNote.includes(part), 'wrong-target note missing ' + part + ': ' + wtNote)
  }
  assert.ok(!wtNote.includes('内核不接受'), 'must not be the generic kernel rejection: ' + wtNote)
  const wtMeta = payloads.at(-1).quiz_meta
  assert.equal(wtMeta.outcome, 'note')
  assert.equal(wtMeta.source, 'goal-guard')
  assert.equal(wtMeta.intent, 'cross-goal')
  assert.deepEqual(wtMeta.goals, { current: 1, total: 2 })
  assert.equal(wtMeta.otherGoal, 2)
  assert.equal(translatorCalls, 0)
  state = readState()
  assert.deepEqual(state.proof_body, stage4.proof_body)
  assert.equal(state.proof_last_reject.stage, 4)
  assert.equal(state.proof_last_reject.diagnostics[0].code, 'goal-mismatch')

  /* Stage 4 + NL plan only for goal 2: same guard, no translator, no write. */
  const planCard = fenceCard(await send('> ' + SYMDIFF_DERIVED + ' · 提交这一步\n接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h'))
  assert.equal(planCard.payload.status, 'note')
  assert.equal(planCard.payload.stage, 4)
  const planNote = String(planCard.payload.note)
  for (const part of ['没有写盘', '当前目标 1/2', '不是析取式', '目标 2/2', 'Or.inr']) {
    assert.ok(planNote.includes(part), 'stage-4 plan note missing ' + part + ': ' + planNote)
  }
  assert.equal(translatorCalls, 0)
  assert.deepEqual(readState().proof_body, stage4.proof_body)

  /* Stage 4 + bare 「这个能改吗」: meta-edit reply answers can-change/undo, no translator, no write. */
  const metaCard = fenceCard(await send('> ' + SYMDIFF_DERIVED + ' · 提交这一步\n这个能改吗'))
  assert.equal(metaCard.payload.status, 'note')
  assert.equal(metaCard.payload.stage, 4)
  assert.deepEqual(metaCard.payload.tactics, stage4.proof_body)
  const metaNote = String(metaCard.payload.note)
  for (const part of ['能改', '第 4 步', '当前目标 1/2', '撤销一步', '回到第 3 步', '没有写盘']) {
    assert.ok(metaNote.includes(part), 'stage-4 meta note missing ' + part + ': ' + metaNote)
  }
  const metaEdit = payloads.at(-1).quiz_meta
  assert.equal(metaEdit.source, 'consult')
  assert.equal(metaEdit.intent, 'question')
  assert.equal(metaEdit.action, 'meta-edit')
  assert.equal(metaEdit.consultKind, 'meta')
  assert.equal(metaEdit.questionKind, 'meta-edit')
  assert.deepEqual(metaEdit.goals, { current: 1, total: 2 })
  assert.equal(translatorCalls, 0)
  assert.deepEqual(readState().proof_body, stage4.proof_body)

  /* Stage 4 + plan + trailing meta question: answers 能改 AND says Or.inr belongs to goal 2. */
  const bothCard = fenceCard(await send('> ' + SYMDIFF_DERIVED + ' · 提交这一步\n接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗'))
  assert.equal(bothCard.payload.status, 'note')
  assert.equal(bothCard.payload.stage, 4)
  const bothNote = String(bothCard.payload.note)
  for (const part of ['能改', '目标 2/2', 'Or.inr', '不是当前目标 1/2', '没有写盘']) {
    assert.ok(bothNote.includes(part), 'plan+meta note missing ' + part + ': ' + bothNote)
  }
  assert.equal(translatorCalls, 0)
  assert.deepEqual(readState().proof_body, stage4.proof_body)

  /* 「撤销一步」typed in the card input box also rewinds (same as the composer command;
   * normal cards have no undo button — the meta note tells the learner to type it). */
  const cardUndo = fenceCard(await send('> ' + SYMDIFF_DERIVED + ' · 提交这一步\n撤销一步'))
  assert.equal(cardUndo.kind, 'goal')
  assert.equal(cardUndo.payload.status, 'open')
  assert.equal(cardUndo.payload.stage, 3)
  assert.deepEqual(cardUndo.payload.tactics, SYMDIFF_S3)
  assert.ok(String(cardUndo.payload.note).includes('已回到第 3 步'), String(cardUndo.payload.note))
  assert.deepEqual(readState().proof_body, SYMDIFF_S3)
  /* 撤销一步（proof-rewind）clears ephemeral reject metadata. */
  assert.equal(readState().proof_last_reject, null)
  /* Re-apply `intro h` (stage 4), then plain composer `撤销一步` returns to stage 3 too. */
  fenceCard(await send('> ' + SYMDIFF_DERIVED + ' · 提交这一步\nintro h'))
  assert.equal(readState().proof_body.length, 4)
  const rewound = fenceCard(await send('撤销一步'))
  assert.equal(rewound.kind, 'goal')
  assert.equal(rewound.payload.status, 'open')
  assert.equal(rewound.payload.stage, 3)
  assert.deepEqual(readState().proof_body, SYMDIFF_S3)
})

test('#363 service: 两目标 stage 3 兼容的多动作句只做第一步 ⇒ note 带「作用于当前目标 1/2」+ partial（反馈摘要由 client 断言）', async (t) => {
  let translatorCalls = 0
  const branch = await startService(t, async () => {
    translatorCalls += 1
    return JSON.stringify({ step: 'intro h', note: '先做 intro h' })
  })
  const { send, readState, payloads } = branch
  await seedSymdiffStage(branch, 3)
  translatorCalls = 0
  const card = fenceCard(await send('> ' + SYMDIFF_DERIVED + ' · 提交这一步\nintro h 然后先看 h 的情况'))
  assert.equal(card.payload.status, 'open')
  assert.equal(card.payload.stage, 4)
  assert.equal(card.payload.goals.length, 2)
  assert.equal(card.payload.partial, true)
  assert.equal(card.payload.tactics[3], 'intro h')
  const note = String(card.payload.note)
  for (const part of ['先做 intro h', '本步只做了其中的一步', '作用于当前目标 1/2', '其余请下一步继续', '若它们属于后面的目标，需先完成当前目标 1/2']) {
    assert.ok(note.includes(part), 'partial note missing ' + part + ': ' + note)
  }
  const meta = payloads.at(-1).quiz_meta
  assert.equal(meta.outcome, 'accepted')
  assert.equal(meta.partial, true)
  assert.deepEqual(meta.goals, { current: 1, total: 2 })
  assert.equal(translatorCalls, 1, 'compatible current-goal multi-action still uses the grounded translator')
  assert.deepEqual(readState().proof_body, [...SYMDIFF_S3, 'intro h'])
})

test('#363 service: 翻译器自己给出错目标的 apply Or.inr ⇒ rejected 也带跨目标解释（不是通用失败）', async (t) => {
  let translatorCalls = 0
  const branch = await startService(t, async () => {
    translatorCalls += 1
    return JSON.stringify({ step: 'apply Or.inr', note: '用 Or.inr' })
  })
  const { send, readState, payloads } = branch
  await seedSymdiffStage(branch, 4)
  translatorCalls = 0
  const before = readState()
  const card = fenceCard(await send('> ' + SYMDIFF_DERIVED + ' · 提交这一步\n接着证明右半边'))
  assert.equal(card.payload.status, 'rejected')
  assert.equal(card.payload.stage, 4)
  assert.deepEqual(card.payload.tactics, before.proof_body)
  const note = String(card.payload.note)
  for (const part of ['当前目标 1/2', '不是析取式', '目标 2/2', 'Or.inr']) {
    assert.ok(note.includes(part), 'rejected wrong-target note missing ' + part + ': ' + note)
  }
  assert.ok(!note.includes('快思考上次已经试过完全相同的步骤'), 'must not fall back to the generic duplicate note: ' + note)
  const meta = payloads.at(-1).quiz_meta
  assert.equal(meta.outcome, 'rejected')
  assert.equal(meta.goalGuard.kind, 'other-goal')
  assert.equal(meta.goalGuard.otherGoal, 2)
  assert.deepEqual(readState().proof_body, before.proof_body)
  assert.equal(readState().proof_last_reject.stage, 4)
  assert.ok(translatorCalls >= 1)
})

test('#363 service: 聊天框短口令「这个能改吗 / 一次能走多步吗」在飞证明上走只读 meta（0 翻译、不写盘）', async (t) => {
  let translatorCalls = 0
  const branch = await startService(t, async () => {
    translatorCalls += 1
    return '{"step":"","note":""}'
  })
  const { send, readState, payloads } = branch
  await seedSymdiffStage(branch, 4)
  translatorCalls = 0
  const before = readState()

  const editCard = fenceCard(await send('这个能改吗'))
  assert.equal(editCard.payload.status, 'note')
  assert.equal(editCard.payload.stage, 4)
  const editNote = String(editCard.payload.note)
  for (const part of ['能改', '第 4 步', '当前目标 1/2', '撤销一步', '回到第 3 步', '没有写盘']) {
    assert.ok(editNote.includes(part), 'composer meta note missing ' + part + ': ' + editNote)
  }
  const editMeta = payloads.at(-1).quiz_meta
  assert.equal(editMeta.source, 'consult')
  assert.equal(editMeta.intent, 'question')
  /* Composer short command: withIntentMeta exposes the routing action (meta-edit);
   * the in-card question branch (test above) uses action 'meta'. */
  assert.equal(editMeta.action, 'meta-edit')
  assert.equal(editMeta.questionKind, 'meta-edit')
  assert.equal(translatorCalls, 0)
  assert.deepEqual(readState().proof_body, before.proof_body)

  const capCard = fenceCard(await send('现在一次就能走一步tactic吗？谁限制的？'))
  assert.equal(capCard.payload.status, 'note')
  assert.equal(capCard.payload.stage, 4)
  const capNote = String(capCard.payload.note)
  for (const part of ['一步 tactic', '不是内核限制', '撤销一步', '当前目标 1/2', '没有写盘']) {
    assert.ok(capNote.includes(part), 'capability note missing ' + part + ': ' + capNote)
  }
  const capMeta = payloads.at(-1).quiz_meta
  assert.equal(capMeta.action, 'meta-capability')
  assert.equal(capMeta.questionKind, 'meta-capability')
  assert.equal(translatorCalls, 0)
  assert.deepEqual(readState().proof_body, before.proof_body)
})


test('#363 fakeflow: 最后只剩反向目标（P → Q∨R）时 NL「接着证明 Or.inr」交翻译器补 intro；字面 apply Or.inr 仍给目标解释；后置否定不拦', async () => {
  const REVERSE = 'x ∈ (fun (x : α) => ¬ (A x)) → x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x))))'
  const singleGoal = async () => [{ goal: REVERSE, binders: [] }]
  /* NL without intro: the translator may prepend `intro h` then `apply Or.inr` — accepted. */
  const nl = makeFakeFlow({
    goals: singleGoal,
    translator: async () => JSON.stringify({ step: 'intro h\napply Or.inr', note: '先 intro 再取右支' }),
  })
  const nlReply = await nl.send('接着证明 Or.inr')
  assert.equal(nlReply.payload.status, 'open')
  assert.equal(nlReply.meta.outcome, 'accepted')
  assert.equal(nl.translatorCalls.length, 1, 'NL same-goal plan must reach the translator')
  assert.equal(nlReply.payload.tactics[0], 'intro h\napply Or.inr')
  /* Explicit literal `apply Or.inr` before intro: guarded with the intro hint, 0 translator. */
  const lit = makeFakeFlow({ goals: singleGoal })
  const litReply = await lit.send('apply Or.inr')
  assert.equal(litReply.payload.status, 'note')
  assert.equal(lit.translatorCalls.length, 0)
  assert.ok(String(litReply.payload.note).includes('先 `intro`'), 'literal guard must teach intro first: ' + litReply.payload.note)
  assert.equal(lit.logs.filter((line) => line.startsWith('proof-goal-guard ')).length, 1)
  /* Post-negation: 「Or.inr 不行，应该用 Or.elim h」 is not a plan; translator handles Or.elim. */
  const neg = makeFakeFlow({
    goals: singleGoal,
    translator: async () => JSON.stringify({ step: 'apply Or.elim h', note: '对 h 分类讨论' }),
  })
  const negReply = await neg.send('Or.inr 不行，应该用 Or.elim h')
  assert.equal(neg.translatorCalls.length, 1, 'post-negation mention must not be guarded')
  assert.equal(negReply.meta.outcome, 'accepted')
  assert.equal(negReply.payload.tactics[0], 'apply Or.elim h')
})
