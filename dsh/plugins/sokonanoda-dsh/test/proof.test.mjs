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

const PROOF_ID = 'set-theory/I.1/unit01-sets-membership/mem_of_subset'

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

test('parseProofAction: only explicit card tags are actions', () => {
  assert.deepEqual(parseProofAction('> ' + PROOF_ID + ' · 提交这一步\n先拆箭头'),
    { action: 'step', proofId: PROOF_ID, body: '先拆箭头' })
  assert.equal(parseProofAction('> ' + PROOF_ID + ' · 提示').action, 'hint')
  assert.equal(parseProofAction('> ' + PROOF_ID + ' · 跳过').action, 'skip')
  assert.equal(parseProofAction('> ' + PROOF_ID + ' · 换题').action, 'swap')
  assert.equal(parseProofAction('> ' + PROOF_ID + ' · 撤销一步').action, 'rewind')
  assert.deepEqual(parseProofAction('> ' + PROOF_ID + ' · 回到第 2 步'),
    { action: 'rewind', proofId: PROOF_ID, body: '', stage: 2 })
  /* #299 现场：这些话以前全被当一步翻译、每句涨一阶段。 */
  for (const value of ['给我提示', '我不知道', '走慢思考', '退出证明卡', '放弃',
    '证明题卡片的后台是不是有问题', '进度', '这题怎么做？']) {
    assert.equal(parseProofAction(value), null, value + ' must not be a proof action')
    assert.equal(classifyProofFast('quiz-auto', value), null, value + ' must fall through to the model')
  }
  assert.equal(parseProofAction('> ' + PROOF_ID + ' · 随便说说'), null)
})

test('classifyProofFast: explicit commands only, other models pass through', () => {
  assert.equal(classifyProofFast('quiz-auto', '证明题').type, 'proof-next')
  assert.equal(classifyProofFast('quiz-auto', '出证明题').type, 'proof-next')
  assert.equal(classifyProofFast('quiz-auto', '证明题 ' + PROOF_ID).proofId, PROOF_ID)
  assert.equal(classifyProofFast('quiz-auto', '给我来道证明题').type, 'proof-next')
  assert.equal(classifyProofFast('quiz-auto', '证明题卡片的后台是不是有问题'), null)
  assert.equal(classifyProofFast('slow-model', '证明题'), null)
  assert.ok(QUIZ_TURN_TYPES.includes('proof-step'))
  assert.ok(isQuizTurnType('proof-step'))
  assert.ok(isQuizTurnType('proof-next'))
})

test('composeProofFile: header + accepted steps + a trailing sorry', () => {
  const template = 'import lib.Set\n\ntheorem t (A : Set Nat) : A ⊆ A := by\n  sorry\n'
  const file = composeProofFile(template, ['  intro x hx', '  exact hx'])
  assert.ok(file.trimEnd().endsWith('exact hx\n  sorry'))
  assert.ok(file.includes(':= by\n  intro x hx\n  exact hx'))
  assert.equal(statementOf(template), 'theorem t (A : Set Nat) : A ⊆ A')
})

test('decideFast: free text and tool continuations go to the model; actions need a proof in flight', () => {
  const only = (value) => [systemMsg(), userMsg(value)]
  for (const value of ['给我提示', '走慢思考', '我不懂', '退出证明卡', '放弃',
    '证明题卡片的后台是不是有问题']) {
    const decision = decideFast({ messages: only(value) }, core, { proofIssued: true })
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
  let translation = '{"step":"  intro ha","note":"先拆目标"}'
  const branch = await startService(t, async (request) => {
    calls.push(request)
    return translation
  })
  const { readState, send } = branch

  const proofCard = fenceCard(await send('证明题'))
  assert.equal(proofCard.kind, 'proof')
  assert.equal(proofCard.payload.id, PROOF_ID)
  assert.equal(proofCard.payload.stage, 0)
  assert.ok(proofCard.payload.statement.includes('theorem mem_of_subset'))
  assert.equal(readState().issued_proof, PROOF_ID)

  const stepCard = fenceCard(await send('> ' + PROOF_ID + ' · 提交这一步\n先把箭头拆开'))
  assert.equal(stepCard.kind, 'goal')
  assert.equal(stepCard.payload.status, 'open')
  assert.equal(stepCard.payload.stage, 1)
  assert.deepEqual(readState().proof_body, ['intro ha'])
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
  assert.deepEqual(readState().proof_body, before.proof_body)
  assert.equal((readState().proof_stage || {})[PROOF_ID], 1)

  /* a kernel-rejected step keeps the last good body */
  translation = '{"step":"  exact no_such_lemma","note":""}'
  const beforeReject = readState()
  const rejected = fenceCard(await send('> ' + PROOF_ID + ' · 提交这一步\n乱写一个'))
  assert.equal(rejected.payload.status, 'rejected')
  assert.ok((rejected.payload.diagnostics || []).length >= 1)
  assert.deepEqual(readState().proof_body, beforeReject.proof_body)

  /* finishing the proof: closed card + history entry on the same table */
  translation = '{"step":"  exact h a ha","note":"收尾"}'
  const closed = fenceCard(await send('> ' + PROOF_ID + ' · 提交这一步\n用假设直接喂'))
  assert.equal(closed.payload.status, 'closed')
  assert.equal(closed.payload.tactics.length, 2)
  const after = readState()
  assert.equal(after.proof_done[PROOF_ID], true)
  assert.equal(after.issued_proof, null)
  assert.deepEqual(after.proof_body, [])
  const entry = after.history.filter((item) => item.kind === 'proof').pop()
  assert.equal(entry.qid, PROOF_ID)
  assert.equal(entry.solved, true)
  assert.equal(entry.stage, 2)
})

test('service: hint / rewind / skip are explicit actions on the same engine state', async (t) => {
  const branch = await startService(t, async () => '{"step":"  intro ha","note":""}')
  const { readState, send } = branch
  const proofCard = fenceCard(await send('证明题'))
  const proofId = proofCard.payload.id

  const hint = fenceCard(await send('> ' + proofId + ' · 提示'))
  assert.equal(hint.kind, 'goal')
  assert.ok(Array.isArray(hint.payload.hints))
  assert.ok(hint.payload.hints.length >= 1, 'course hints are served from the dataset')

  await send('> ' + proofId + ' · 提交这一步\n先拆')
  assert.equal((readState().proof_stage || {})[proofId] || 0, 1)
  const rewound = fenceCard(await send('> ' + proofId + ' · 撤销一步'))
  assert.equal(rewound.payload.stage, 0)
  assert.deepEqual(readState().proof_body, [])
  const backToStatement = fenceCard(await send('> ' + proofId + ' · 撤销一步'))
  assert.equal(backToStatement.kind, 'proof')

  const skipped = fenceCard(await send('> ' + proofId + ' · 跳过'))
  assert.equal(skipped.payload.status, 'skipped')
  assert.ok(readState().proof_skipped.includes(proofId))
  assert.equal(readState().issued_proof, null)
})

test('service: 翻译出错时先按诊断自查重写（最多 2 次），之后才报 rejected', async (t) => {
  const scripts = [
    JSON.stringify({ step: '  exact h.elim', note: '先消去' }),   // 子集不支持 → precheck 拦
    JSON.stringify({ step: '  intro ha', note: '先拆箭头' }),     // 按诊断修正后通过
    JSON.stringify({ step: '  exact h a ha', note: '收尾' }),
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
    return JSON.stringify({ step: '  intro ha', note: '拆箭头' })
  })
  const { send } = branch
  fenceCard(await send('证明题 ' + PROOF_ID))
  const card = fenceCard(await send('> ' + PROOF_ID + ' · 提交这一步\n先拆箭头'))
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
    return JSON.stringify({ step: '  intro ha', note: '拆箭头' })
  })
  const { send } = branch
  fenceCard(await send('证明题 ' + PROOF_ID))
  const card = fenceCard(await send('> ' + PROOF_ID + ' · 提交这一步\n先拆箭头'))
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
  const branch = await startService(t, async () => '{"step":"  intro ha","note":""}')
  const { send } = branch
  const proofCard = fenceCard(await send('证明题'))
  await send('> ' + proofCard.payload.id + ' · 提交这一步\n先拆')
  const after = fs.readdirSync(REPO).sort().join('\n')
  assert.equal(after, before, 'proof grading must stay in the OS temp dir')
})
