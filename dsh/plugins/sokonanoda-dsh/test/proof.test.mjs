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
import { classifyProofFast, composeProofFile, parseProofAction, precheckStep, proofCardPayload, statementOf } from '../lib/proof-flow.mjs'
import { QUIZ_TURN_TYPES, isQuizTurnType, startQuizService } from '../lib/quiz-proxy.mjs'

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

test('#315: 给点提示 / 给个提示 stay ordinary chat during a proof', () => {
  /* 真实教学流：历史里已有「开始做题」，证明在飞时再打「给点提示」（不再只是全新会话）。 */
  const active = (value) => [
    systemMsg(), userMsg('开始做题'),
    assistantMsg('```learn-card\n{"kind":"question","payload":{}}\n```'), userMsg(value),
  ]
  for (const value of ['给点提示', '给个提示', '来点提示', '给点思路', '给些提示', '提示一下', '提示下']) {
    assert.equal(parseProofAction(value), null, value + ' must not parse as a proof action')
    assert.equal(classifyProofFast('quiz-auto', value), null, value + ' must not classify as proof fast')
    /* 新会话（无前置 开始做题）：本来就不进快路径。 */
    assert.equal(decideFast({ messages: [systemMsg(), userMsg(value)] }, core, { proofIssued: true }), null,
      value + ' must be a model turn in a fresh session')
    /* 已开启会话 + 证明在飞：同样是模型回合（不许被 explain 抢答成旧选择题知识卡）。 */
    assert.equal(decideFast({ messages: active(value) }, core, { proofIssued: true }), null,
      value + ' must be a model turn even while a proof is in flight')
    /* 没有在飞证明时，已开启会话里仍是 explain 知识卡（选择题卡上的正常路径）。 */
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
    '证明题卡片的后台是不是有问题', '给点提示', '给个提示']) {
    /* 用已开启会话的历史（不是空会话）——否则 `!priorStart` 分支会让本断言空转。 */
    const decision = decideFast({ messages: active(value) }, core, { proofIssued: true })
    assert.equal(decision, null, value + ' must be a model turn even when a proof is in flight')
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

async function startService(t, translate) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-proof-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const service = await startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dir, 'quiz'),
    runDir: path.join(dir, 'logs'),
    cardsMode: 'learn',
    orderMode: 'adaptive',
    proofTranslator: translate,
  })
  t.after(() => service.close())
  const stateFile = path.join(dir, 'quiz', 'default.json')
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  const history = [systemMsg()]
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
    const reply = composeReplyText(payload)
    history.push(assistantMsg(reply))
    return reply
  }
  return { service, stateFile, readState, send, dir }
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

/* #314 转证明快速通道：选择题卡动作 tag → proof-next --from 按 source 行对应。 */
const LATTICE_HISTORY = ['I.11.lattice-1', 'I.11.lattice-2', 'I.11.lattice-3', 'I.11.lattice-4']
  .map((qid) => ({ qid, choice: 1, correct: true, at: '2020-01-01T00:00:00Z' }))

function seedState(stateFile, extra) {
  fs.mkdirSync(path.dirname(stateFile), { recursive: true })
  fs.writeFileSync(stateFile, JSON.stringify(Object.assign({
    issued_qid: 'I.11.lattice-void-2',
    issued_code: null,
    history: LATTICE_HISTORY,
    flow: { served: 0, lastExercise: 0 },
    issued_proof: null,
    proof_body: [],
    proof_done: {},
    proof_skipped: [],
  }, extra)))
}

test('service: 转证明题 tag → 同 source 行对应证明题（inf_empty_iff_top，:92），issued_qid 保留', async (t) => {
  let translatorCalls = 0
  const branch = await startService(t, async () => {
    translatorCalls += 1
    return '{"step":"","note":""}'
  })
  const { stateFile, readState, send } = branch
  seedState(stateFile, {})
  const card = fenceCard(await send('> I.11.lattice-void-2 · 转证明题'))
  assert.equal(card.kind, 'proof')
  assert.equal(card.payload.id, 'set-theory/I.11/unit30-lattices/inf_empty_iff_top')
  assert.ok(String(card.payload.source).endsWith(':92'),
    'proof source must be the same source line :92, got ' + String(card.payload.source))
  const state = readState()
  assert.equal(state.issued_qid, 'I.11.lattice-void-2', 'issued_qid must stay on the choice question')
  assert.equal(state.issued_proof, 'set-theory/I.11/unit30-lattices/inf_empty_iff_top')
  assert.deepEqual(state.proof_body, [])
  assert.equal(state.last_decision.reason, 'proof-switch')
  assert.equal(state.last_decision.from, 'I.11.lattice-void-2')
  assert.equal(state.last_decision.proofId, 'set-theory/I.11/unit30-lattices/inf_empty_iff_top')
  assert.equal(translatorCalls, 0, '转证明题 is an engine switch; it must not call the translator')
})

test('service: 在飞别的证明被切到对应题（stage 0 + replaced），再发同一 tag ⇒ resume 保 body', async (t) => {
  let translatorCalls = 0
  const branch = await startService(t, async () => {
    translatorCalls += 1
    return '{"step":"","note":""}'
  })
  const { stateFile, readState, send } = branch
  const other = 'set-theory/I.11/unit30-lattices/upper_bound_mono'
  seedState(stateFile, { issued_proof: other, proof_body: ['intro x'] })

  const switched = fenceCard(await send('> I.11.lattice-void-2 · 转证明题'))
  assert.equal(switched.kind, 'proof')
  assert.equal(switched.payload.id, 'set-theory/I.11/unit30-lattices/inf_empty_iff_top')
  assert.equal(switched.payload.stage, 0)
  let state = readState()
  assert.equal(state.issued_proof, 'set-theory/I.11/unit30-lattices/inf_empty_iff_top')
  assert.deepEqual(state.proof_body, [], 'switching to the counterpart clears the old body')
  assert.equal(state.issued_qid, 'I.11.lattice-void-2')
  assert.equal(state.last_decision.reason, 'proof-switch')
  assert.equal(state.last_decision.replaced, other)
  assert.equal(state.last_decision.from, 'I.11.lattice-void-2')
  assert.ok(!(state.proof_done || {})[other], 'the replaced proof must not be marked done')
  assert.ok(!(state.proof_skipped || []).includes(other), 'the replaced proof must not be marked skipped')

  /* 对应题上已有一步（模拟学习者提交过），再发同一 tag ⇒ resume，body/stage 保留、不换题。 */
  state = readState()
  state.issued_proof = 'set-theory/I.11/unit30-lattices/inf_empty_iff_top'
  state.proof_body = ['  intro x']
  fs.writeFileSync(stateFile, JSON.stringify(state))
  const resumed = fenceCard(await send('> I.11.lattice-void-2 · 转证明题'))
  assert.equal(resumed.kind, 'goal')
  assert.equal(resumed.payload.problem, 'set-theory/I.11/unit30-lattices/inf_empty_iff_top')
  assert.equal(resumed.payload.source, switched.payload.source, 'resume goal card keeps source')
  assert.equal(resumed.payload.title, switched.payload.title, 'resume goal card keeps title')
  assert.equal(resumed.payload.statement, switched.payload.statement, 'resume goal card keeps statement')
  assert.equal(resumed.payload.stage, 1)
  assert.deepEqual(resumed.payload.tactics, ['  intro x'])
  /* #325：恢复 goal 卡的提示同步短文案【提交】，不再出现旧标签。 */
  assert.ok(String(resumed.payload.note).includes('点【提交】'), 'resume goal note must point at the short 提交 label: ' + resumed.payload.note)
  assert.ok(!String(resumed.payload.note).includes('提交这一步'), 'resume goal note must not use the old label: ' + resumed.payload.note)
  state = readState()
  assert.equal(state.issued_proof, 'set-theory/I.11/unit30-lattices/inf_empty_iff_top')
  assert.deepEqual(state.proof_body, ['  intro x'], 'resume keeps the accepted body')
  assert.equal(state.issued_qid, 'I.11.lattice-void-2')
  assert.equal(state.last_decision.reason, 'resume-proof')
  assert.equal(state.last_decision.from, 'I.11.lattice-void-2')
  assert.equal(translatorCalls, 0)
})

/* #345：目标单元 KP 还没答够（被 minChoicePerKp 门禁滤掉）、别单元已 ready 时，
 * 显式 --from 仍应发同 source 行的对应对手，而不是候选池里别的单元的题。 */
test('service: #345 对应证明题被 KP 门禁滤掉时仍按同 source 行发（pointwise-2 → pointwiseLe_trans）', async (t) => {
  let translatorCalls = 0
  const branch = await startService(t, async () => {
    translatorCalls += 1
    return '{"step":"","note":""}'
  })
  const { stateFile, readState, send } = branch
  const notReadyHistory = ['I.11.mono-1', 'I.11.mono-2', 'I.11.mono-3',
    'I.11.mono-4', 'I.11.mono-bounds-1', 'I.11.pointwise-1']
    .map((qid) => ({ qid, choice: 1, correct: true, at: '2020-01-01T00:00:00Z' }))
  seedState(stateFile, {
    issued_qid: 'I.11.pointwise-2',
    history: notReadyHistory,
    issued_proof: 'set-theory/I.11/unit31-monotone/monotone_comp',
    proof_body: ['  intro x'],
  })
  const card = fenceCard(await send('> I.11.pointwise-2 · 转证明题'))
  assert.equal(card.kind, 'proof')
  assert.equal(card.payload.id, 'set-theory/I.11/unit32-pointwise/pointwiseLe_trans')
  assert.ok(String(card.payload.source).endsWith(':77'),
    'proof source must be the same source line :77, got ' + String(card.payload.source))
  assert.equal(card.payload.stage, 0)
  const state = readState()
  assert.equal(state.issued_qid, 'I.11.pointwise-2', 'issued_qid must stay on the choice question')
  assert.equal(state.issued_proof, 'set-theory/I.11/unit32-pointwise/pointwiseLe_trans')
  assert.deepEqual(state.proof_body, [], 'switching to the counterpart clears the old body')
  assert.equal(state.last_decision.reason, 'proof-switch')
  assert.equal(state.last_decision.from, 'I.11.pointwise-2')
  assert.equal(state.last_decision.proofId, 'set-theory/I.11/unit32-pointwise/pointwiseLe_trans')
  assert.equal(state.last_decision.replaced, 'set-theory/I.11/unit31-monotone/monotone_comp')
  assert.ok(!(state.proof_done || {})['set-theory/I.11/unit31-monotone/monotone_comp'],
    'the replaced proof must not be marked done')
  assert.ok(!(state.proof_skipped || []).includes('set-theory/I.11/unit31-monotone/monotone_comp'),
    'the replaced proof must not be marked skipped')
  assert.equal(translatorCalls, 0, '转证明题 is an engine switch; it must not call the translator')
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
  let calls = 0
  const branch = await startService(t, async () => { calls += 1; return '{"step":"  exact h.elim","note":""}' })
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
  assert.equal(calls, 2)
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
