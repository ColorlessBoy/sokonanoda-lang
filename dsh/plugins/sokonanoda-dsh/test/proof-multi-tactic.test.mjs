/**
 * #366 — 多 tactic 批量执行 + 跨目标待执行计划 + 批次撤销。
 *
 * Real in-process quiz service + real course engine + real kernel (same harness
 * as proof-smart.test.mjs), with a fake host translator whose reply is scripted
 * per scenario. Scenario seeds: `from-choice/I.11.symdiff-4/symmDiff_univ`
 * (derived proof, STAGE3 = unfold symmDiff → apply Set.ext → intro x + constructor;
 * goal 1/2 forward, goal 2/2 reverse).
 *
 * Covered:
 *  - user sentence A at stage 3 (`intro h ，接着证明Or.inr…`) → attributed to goal
 *    2/2, queued (not applied to goal 1), current-goal suggestion, state unchanged;
 *  - closing goal 1 with 6 literal steps → target goal becomes current → queued
 *    plan auto-executes as one batch and closes the proof at stage 14; 撤销闭合
 *    batch-undoes the closing submission (stage 8) ;
 *  - user sentence B (`…。这个能改吗`) → plan queued + meta answered separately;
 *    hint/下一步 give current-goal guidance and keep the plan; 执行计划 not ready;
 *    取消计划 clears; 执行计划 with no plan explains;
 *  - direct multi-step at goal 2/2 → 5 tactics appended in ONE submit, closes;
 *    撤销闭合 goes back to the batch start (9);
 *  - open multi-step batch (3 tactics) → 撤销一步 undoes the WHOLE batch (12→9),
 *    回到第 11 步 still exact;
 *  - partial failure: verified prefix committed (9→13), failing step + diagnostics
 *    reported, draft kept, 为什么错 explains the failing step;
 *  - literal `apply Or.inr` on a non-disjunction goal → goal-shape explanation
 *    (other-goal at stage 3, arrow/needs-intro at stage 9), no write, no translator;
 *  - auto plan failure (empty translation) keeps the pending plan ready →
 *    manual 执行计划 executes it and closes;
 *  - #364 combo: old stage-9 card submit at stage 10 rebases to 9 and applies the
 *    multi-tactic batch → closed 14, meta cardState=old / rewoundFrom=10;
 *  - translator fallback: empty steps + plan.goalIndex=2 queues the plan;
 *  - pure helpers: meta splitting, explicit multi-step detection, cross-goal guard,
 *    batch-undo targets, plan commands parsing/routing.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  LEARN_CARD_TOOL_DECLARATION,
  composeReplyText,
  findRepoRoot,
  loadQuizCore,
  toProxyMessages,
} from '../index.js'
import { startQuizService } from '../lib/quiz-proxy.mjs'
import {
  PROOF_ACTION_TYPES, classifyProofFast, parseProofAction,
  pendingPlanView, planAuditOf, planFailureText, proofGoalKey, reopenTargetOfClose,
  sanitizePendingPlan, stepsInlineText, targetGoalIndexOf, failureNoteOf,
} from '../lib/proof-flow.mjs'
import {
  explicitMultiStepRequest, metaQuestionAnswer, splitMetaQuestion,
} from '../lib/proof-instruction.mjs'
import {
  crossGoalGuard, goalHeadKind, goalMismatchNote, queuedPlanNote,
} from '../lib/proof-goal-guard.mjs'
import { classifyIntent, factsOfState } from '../lib/proof-intent.mjs'
import { proofStateToken } from '../lib/proof-state.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = findRepoRoot()
process.env.SOKO_DSH_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-proof-multi-home-'))

const P = 'from-choice/I.11.symdiff-4/symmDiff_univ'
const STAGE3 = ['unfold symmDiff', 'apply Set.ext', 'intro x\n  constructor']
/* Goal-1-closing literal steps used by the live scenario (#366 acceptance). */
const CLOSE6 = [
  'intro h',
  'apply Or.elim h',
  'intro h2',
  'exact False.elim ((And.right h2) True.intro)',
  'intro h2',
  'exact And.right h2',
]
const PLAN5 = ['intro h', 'apply Or.inr', 'apply And.intro', 'exact True.intro', 'exact h']
const P3 = ['intro h', 'apply Or.inr', 'apply And.intro']
const PARTIAL5 = ['intro h', 'apply Or.inr', 'apply And.intro', 'exact True.intro', 'exact h2']
const A_SENT = 'intro h ，接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h'
const B_SENT = '接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗'
const C_SENT = '先 intro h，然后证明 Or.inr；右半部分是一个 And，用 And.intro 拆开；univ 用 True.intro；最后用 h 收尾。'
const U_SENT = '先 intro h，再 apply Or.inr，然后 apply And.intro'
const PART_SENT = '先 intro h，然后 apply Or.inr，接着 apply And.intro，再 exact True.intro，最后 part 收尾'
const GOAL1 = 'x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x)))) → x ∈ (fun (x : α) => ¬ (A x))'
const GOAL2 = 'x ∈ (fun (x : α) => ¬ (A x)) → x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x))))'
const BINDERS = [{ name: 'α', ty: 'Type' }, { name: 'A', ty: 'Set α' }, { name: 'x', ty: 'α' }]
const GOALS2 = [{ goal: GOAL1, binders: BINDERS }, { goal: GOAL2, binders: BINDERS }]

const derivedExercise = (() => {
  const out = execFileSync('python3', ['courses/set-theory/knowledge/engine.py', 'proof-from-choice', '--qid', 'I.11.symdiff-4'], {
    cwd: REPO, encoding: 'utf8',
  })
  return JSON.parse(out).exercise
})()

/* ---------------------------------------------------------------- pure helpers */

test('#366 splitMetaQuestion: trailing meta questions stripped, plan/action kept; pure meta → empty action', () => {
  assert.deepEqual(splitMetaQuestion(A_SENT), { actionText: A_SENT, metaTexts: [], edit: false, capability: false })
  const b = splitMetaQuestion(B_SENT)
  assert.equal(b.actionText, '接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h')
  assert.deepEqual(b.metaTexts, ['这个能改吗'])
  assert.equal(b.edit, true)
  assert.equal(b.capability, false)

  for (const [text, edit, capability] of [
    ['这个能改吗', true, false],
    ['能撤销吗', true, false],
    ['能回到第 3 步吗', true, false],
    ['一次能走多步吗？谁限制的？', false, true],
    ['现在一次就能走一步tactic吗？谁限制的？', false, true],
    ['为什么只做了一步', false, true],
    ['为什么没有全部执行', false, true],
  ]) {
    const split = splitMetaQuestion(text)
    assert.equal(split.actionText, '', text + ' is pure meta')
    assert.equal(split.edit, edit, text + ' edit flag')
    assert.equal(split.capability, capability, text + ' capability flag')
  }
  /* Non-meta questions and ordinary instructions are untouched (trailing sentence
   * punctuation is trimmed by the action-text cleanup, as for any instruction). */
  for (const text of ['证完了吗？', '为什么错？', '上一步为什么错？', '把目标改成 X 再 apply', '先 apply And.left hsup']) {
    const split = splitMetaQuestion(text)
    assert.equal(split.metaTexts.length, 0, text + ' must not be stripped')
    assert.equal(split.actionText.replace(/[？?。.]+$/u, ''), text.replace(/[？?。.]+$/u, ''))
  }
  /* Action + meta: action kept, meta stripped. */
  const mixed = splitMetaQuestion('能改吗？然后 apply Or.inr')
  assert.equal(mixed.actionText, '然后 apply Or.inr')
  assert.deepEqual(mixed.metaTexts, ['能改吗'])
  assert.equal(mixed.edit, true)
})

test('#366 explicitMultiStepRequest: explicit multi-action plans allowed; single-action instructions not', () => {
  for (const text of [A_SENT, C_SENT, 'intro a 然后展开 PointwiseLe', '先 intro h。再 apply Or.inr。', 'intro h，然后 apply Or.inr，再 exact h']) {
    assert.equal(explicitMultiStepRequest(text), true, text)
  }
  for (const text of ['先 apply And.left hsup', '用 hc 把目标做掉', '用 hwc\' 收尾', '展开 IsInf', '把hy里的f和hf析取出来']) {
    assert.equal(explicitMultiStepRequest(text), false, text)
  }
})

test('#366 metaQuestionAnswer: answers edit/undo/capability + pending plan state without claiming a write', () => {
  const edit = metaQuestionAnswer({
    metaTexts: ['这个能改吗'], edit: true, capability: false, stageNow: 3,
    goals: GOALS2, pendingPlan: { targetIndex: 2, total: 2 },
  })
  for (const needle of ['关于「这个能改吗」：', '能改。', '现在停在第 3 步', '当前目标 1/2', '撤销一步', '整批提交会整批退回', '回到第 K 步', '重做这题', '目标 2/2 计划还在待执行队列里', '没有改证明体、也没有执行步骤']) {
    assert.ok(edit.includes(needle), 'edit meta missing ' + needle + ': ' + edit)
  }
  const cap = metaQuestionAnswer({ metaTexts: ['一次能走多步吗'], edit: false, capability: true, stageNow: 3, goals: GOALS2 })
  for (const needle of ['一次提交可以按顺序追加多个 tactic', '整批执行', '跨目标的计划会保留为待执行计划', '执行计划', '取消计划']) {
    assert.ok(cap.includes(needle), 'capability meta missing ' + needle + ': ' + cap)
  }
  assert.equal(metaQuestionAnswer({ metaTexts: [] }), '')
})

test('#366 crossGoalGuard: sentence A/B belong to goal 2/2; goal 2 current accepts; wrong-target literal explained', () => {
  assert.equal(goalHeadKind(GOAL1), 'arrow')
  assert.equal(goalHeadKind(GOAL2), 'arrow')
  const a = crossGoalGuard(A_SENT, GOALS2)
  assert.equal(a.kind, 'other-goal')
  assert.equal(a.otherIndex, 2)
  assert.equal(a.shape, 'or')
  assert.equal(a.trigger, 'Or.inr')
  assert.equal(a.total, 2)

  const b = crossGoalGuard('接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h', GOALS2)
  assert.equal(b.kind, 'other-goal')
  assert.equal(b.otherIndex, 2)
  assert.equal(b.shape, 'or')

  /* Goal 2 is current: the same plan is same-goal → not diverted. */
  assert.equal(crossGoalGuard(C_SENT, [GOALS2[1]]), null)
  assert.equal(crossGoalGuard('接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h', [GOALS2[1]]), null)

  /* Literal wrong-target at stage 3 and at stage 9. */
  const lit3 = crossGoalGuard('apply Or.inr', GOALS2, { literal: true })
  assert.equal(lit3.kind, 'other-goal')
  assert.equal(lit3.otherIndex, 2)
  const note3 = goalMismatchNote(lit3, { literal: true })
  for (const needle of ['当前目标 1/2', '还不是析取式', '目标 2/2', '先 `intro`', '整组计划', '没有写盘']) {
    assert.ok(note3.includes(needle), 'lit3 note missing ' + needle + ': ' + note3)
  }
  const lit9 = crossGoalGuard('apply Or.inr', [GOALS2[1]], { literal: true })
  assert.equal(lit9.kind, 'not-this-goal')
  const note9 = goalMismatchNote(lit9, { literal: true })
  for (const needle of ['当前目标 1/1', '还是蕴含式', '先 `intro` 引入前提', 'Or.inr', '没有写盘']) {
    assert.ok(note9.includes(needle), 'lit9 note missing ' + needle + ': ' + note9)
  }
  /* A conjunction plan on goal 1/2 (a non-conjunction arrow) is a wrong-target attempt;
   * on a goal whose head IS a conjunction (after lambda unwrap) it is same-goal. */
  const andOnGoal1 = crossGoalGuard('右半部分是一个And，用 And.intro 拆开', [GOALS2[0]])
  assert.equal(andOnGoal1.kind, 'not-this-goal')
  assert.equal(andOnGoal1.shape, 'and')
  assert.equal(crossGoalGuard('右半部分是一个And，用 And.intro 拆开', [{ goal: 'x ∈ (fun (x : α) => A x ∧ B x)', binders: BINDERS }]), null)
})

test('#366 queuedPlanNote: attribution + queue + current-goal suggestion; empty trigger renders cleanly', () => {
  const guard = crossGoalGuard(A_SENT, GOALS2)
  const withSuggestion = queuedPlanNote(guard, {
    stageNow: 3,
    suggestion: { step: 'intro h', closes: false },
    metaNote: '关于「这个能改吗」：能改。',
  })
  for (const needle of ['属于目标 2/2', '不是当前目标 1/2', '已记下你的计划', '自动执行', '执行计划', '取消计划', '可先做：`intro h`', '只作用于当前目标', '没有写盘', '关于「这个能改吗」：能改。']) {
    assert.ok(withSuggestion.includes(needle), 'queued note missing ' + needle + ': ' + withSuggestion)
  }
  const noTrigger = queuedPlanNote({
    kind: 'other-goal', shape: 'or', trigger: '', hasIntro: false, currentIndex: 1, total: 2,
    currentGoal: GOAL1, otherIndex: 2, otherGoal: GOAL2,
  }, { stageNow: 3 })
  assert.ok(noTrigger.includes('属于目标 2/2'))
  assert.ok(!noTrigger.includes('``'), 'empty trigger must not render （含 ``）: ' + noTrigger)
})

test('#366 proof-flow helpers: goal key/target index, pending-plan view, batch undo target, failure/audit text', () => {
  const plan = {
    proofId: P, stage: 3, targetIndex: 2, total: 2,
    targetGoal: GOAL2, targetGoalKey: proofGoalKey(GOALS2[1]), instruction: A_SENT, at: 't',
  }
  assert.equal(targetGoalIndexOf(plan, GOALS2), 1)
  assert.equal(targetGoalIndexOf(plan, [GOALS2[1]]), 0)
  assert.equal(targetGoalIndexOf(plan, [GOALS2[0]]), -1)
  assert.equal(pendingPlanView(plan, GOALS2).ready, false)
  assert.equal(pendingPlanView(plan, [GOALS2[1]]).ready, true)
  assert.equal(pendingPlanView(plan, [GOALS2[0]]), null)

  const sanitized = sanitizePendingPlan({ ...plan, instruction: `  ${A_SENT}  ` }, P)
  assert.equal(sanitized.instruction, A_SENT)
  assert.equal(sanitizePendingPlan({ ...plan, proofId: 'other' }, P), null)
  assert.equal(sanitizePendingPlan({ ...plan, instruction: '' }, P), null)

  /* Batch undo: closing batch 9→14 reopens at 9; legacy close without batchStart at 13. */
  assert.equal(reopenTargetOfClose({ stage: 14, batchStart: 9 }), 9)
  assert.equal(reopenTargetOfClose({ stage: 14 }), 13)
  assert.equal(reopenTargetOfClose({ stage: 0, batchStart: 0 }), 0)
  assert.equal(reopenTargetOfClose(null), 0)

  assert.equal(stepsInlineText(['intro h', 'apply Or.inr']), '`intro h`、`apply Or.inr`')
  assert.ok(stepsInlineText(['x'.repeat(80)]).endsWith('…`'))

  const dupOver = failureNoteOf({ duplicate: true, steps: ['a'], failedIndex: 0, diagnostics: [{ code: 'over-answer' }] }, { baseLen: 2 })
  assert.ok(dupOver.includes('只做学习者指定的这一步'))
  const dupMulti = failureNoteOf({ duplicate: true, steps: ['a', 'b'], failedIndex: 1, diagnostics: [{ code: 'elab-unknown-identifier' }], failedStep: 'exact h2' }, { baseLen: 2 })
  assert.ok(dupMulti.includes('第 2 步') && dupMulti.includes('整批没有写盘') && dupMulti.includes('第 2 步'))
  const budget = failureNoteOf({ budget: true, budgetMs: 1, steps: ['a'] }, { baseLen: 2 })
  assert.ok(budget.includes('1 ms') && budget.includes('证明体保持在上一步'))
  const multiReject = failureNoteOf({ steps: ['a', 'b'], failedIndex: 1, failedStep: 'exact h2', repairCount: 2 }, { baseLen: 2 })
  assert.ok(multiReject.includes('自动修 2 次') && multiReject.includes('整批没有写盘'))
  assert.equal(planFailureText({ kind: 'empty-translation' }), '翻译器没给出可执行步骤')
  assert.equal(planFailureText({ kind: 'rejected', failedIndex: 0, failedStep: 'bad' }), '第 1 步 `bad` 内核不认')
  const audit = planAuditOf(plan, { kind: 'accepted', translatorCalls: 1, steps: ['a', 'b', 'c'], plan: { closes: true }, evidence: 'e' })
  assert.equal(audit.target, 2)
  assert.equal(audit.outcome, 'accepted')
  assert.equal(audit.acceptedSteps, 3)
  assert.deepEqual(audit.steps, ['a', 'b', 'c'])
  assert.equal(audit.attempts, 1)
})

test('#366 plan commands: tags/verbs parse + route; plain-text intents require a live proof', () => {
  assert.ok(PROOF_ACTION_TYPES.includes('proof-plan-execute'))
  assert.ok(PROOF_ACTION_TYPES.includes('proof-plan-cancel'))
  const tag = `> ${P} · 执行计划 @s=3#deadbeef`
  const parsed = parseProofAction(tag)
  assert.equal(parsed.action, 'plan-execute')
  assert.equal(parsed.proofId, P)
  assert.equal(parsed.cardStage, 3)
  const fast = classifyProofFast('quiz-auto', tag)
  assert.equal(fast.type, 'proof-plan-execute')
  assert.equal(fast.cardStage, 3)
  assert.equal(fast.stateHash, 'deadbeef')
  const cancelFast = classifyProofFast('quiz-auto', `> ${P} · 取消计划 @s=3#deadbeef`)
  assert.equal(cancelFast.type, 'proof-plan-cancel')

  const facts = factsOfState({
    issued_proof: P, proof_body: ['a', 'b', 'c'], proof_done: {},
    proof_pending_plan: {
      proofId: P, stage: 3, targetIndex: 2, total: 2, targetGoal: GOAL2,
      targetGoalKey: proofGoalKey(GOALS2[1]), instruction: A_SENT, at: 't',
    },
  })
  assert.equal(facts.proofPendingPlan.targetIndex, 2)
  assert.equal(classifyIntent('执行计划', facts).kind, 'plan-execute')
  assert.equal(classifyIntent('取消计划', facts).kind, 'plan-cancel')
  /* Without a live proof the plan commands stay on the model path (chat). */
  assert.equal(classifyIntent('执行计划', factsOfState({ issued_proof: null, proof_done: {} })).kind, 'chat')
})

/* ------------------------------------------------------------- real service */

let service = null
let dir = ''
let stateFile = ''
let translatorMode = 'plan5'
let translatorCalls = []
let prompts = []

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-proof-multi-'))
  stateFile = path.join(dir, 'quiz', 'default.json')
  fs.mkdirSync(path.dirname(stateFile), { recursive: true })
  service = await startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dir, 'quiz'),
    runDir: path.join(dir, 'logs'),
    cardsMode: 'learn',
    orderMode: 'sequential',
    proofTranslator: async (request) => {
      translatorCalls.push(request)
      prompts.push(String(request?.system || ''))
      if (translatorMode === 'plan5') {
        return JSON.stringify({
          steps: PLAN5.map((step) => ({ step, note: '' })),
          note: '按你的多步计划全部追加',
          plan: { uses: ['h'], closes: true },
          evidence: 'reverse plan',
        })
      }
      if (translatorMode === 'p3') {
        return JSON.stringify({ steps: P3.map((step) => ({ step, note: '' })), note: '先做 3 步', plan: { uses: ['h'], closes: false } })
      }
      if (translatorMode === 'partial') {
        return JSON.stringify({ steps: PARTIAL5.map((step) => ({ step, note: '' })), note: '按步骤追加', plan: { closes: false } })
      }
      if (translatorMode === 'goalindex') {
        return JSON.stringify({ steps: [], note: '这组步骤属于目标 2/2，先完成当前目标。', plan: { goalIndex: 2 } })
      }
      if (translatorMode === 'fail') return JSON.stringify({ step: '', note: '翻译不了这一步' })
      return JSON.stringify({ step: '', note: '' })
    },
  })
})

after(async () => {
  if (service !== null) await service.close()
  if (dir !== '') fs.rmSync(dir, { recursive: true, force: true })
})

const text = (value) => [{ type: 'text', text: value }]
const systemMsg = () => ({ role: 'system', content: text('sokonanoda-dsh/proof-multi-eval') })
const userMsg = (value) => ({ role: 'user', content: text(value) })
const assistantMsg = (value) => ({ role: 'assistant', content: text(value) })

function seed(body, extra = {}) {
  const state = {
    session: 'proof-multi-eval',
    issued_qid: null, issued_at: null, issued_card: null, issued_code: null,
    skipped: [], history: [],
    issued_proof: P, proof_body: body, proof_done: {}, proof_stage: { [P]: body.length },
    proof_skipped: [], last_card: 'proof', last_proof_close: null,
    proof_last_reject: null, proof_pending_suggestion: null,
    proof_pending_plan: null, proof_last_batch: null, proof_future: null,
    flow: { served: 0, lastExercise: 0 }, order_mode: 'sequential',
    calibration: { step: 0, done: true }, taught: {},
    derived_proofs: { [P]: derivedExercise },
    ...extra,
  }
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2))
}

function readState() {
  return JSON.parse(fs.readFileSync(stateFile, 'utf8'))
}

async function send(history, value) {
  history.push(userMsg(value))
  const response = await fetch(`${service.url}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'quiz-auto',
      stream: false,
      tools: [LEARN_CARD_TOOL_DECLARATION],
      messages: toProxyMessages({ sessionId: 'proof-multi-eval', messages: history }, core),
      proofRoute: { provider: 'test-provider', model: 'test-model', reasoningEffort: 'max' },
      proofSessionId: 'proof-multi-eval',
    }),
  })
  const payload = await response.json()
  const reply = composeReplyText(payload)
  history.push(assistantMsg(reply))
  const match = /```learn-card\n([\s\S]*?)\n```/.exec(reply)
  const card = match === null ? null : JSON.parse(match[1])
  return { payload, card, meta: payload.quiz_meta !== undefined ? payload.quiz_meta : null, reply }
}

const freshHistory = async () => [systemMsg()]
const stepTag = (value) => `> ${P} · 提交这一步\n${value}`
const closedBodyOf = (state) => state.last_proof_close.body

let core = null
before(async () => { core = await loadQuizCore() })

/* ---- Test 1+2: sentence A queued, goal 1 untouched, closing goal 1 auto-runs the plan ---- */

test('#366 A: sentence A at stage 3 is queued for goal 2/2 (goal 1 untouched, current-goal suggestion)', async () => {
  seed(STAGE3)
  translatorMode = 'plan5'
  translatorCalls = []
  const history = await freshHistory()
  const r = await send(history, stepTag(A_SENT))
  assert.equal(r.card.kind, 'goal')
  assert.equal(r.card.payload.status, 'note')
  assert.equal(r.card.payload.stage, 3)
  assert.equal(r.card.payload.goals.length, 2)
  const state = readState()
  assert.deepEqual(state.proof_body, STAGE3, 'goal 1/2 must not be polluted by intro h')
  assert.equal(state.proof_stage[P], 3)
  assert.equal(translatorCalls.length, 0, 'cross-goal plan must not call the translator')
  /* Plan persisted + attributed to goal 2/2. */
  assert.equal(state.proof_pending_plan.proofId, P)
  assert.equal(state.proof_pending_plan.targetIndex, 2)
  assert.equal(state.proof_pending_plan.total, 2)
  assert.equal(state.proof_pending_plan.instruction, A_SENT)
  assert.equal(state.proof_pending_plan.targetGoalKey, proofGoalKey(GOALS2[1]))
  const plan = r.card.payload.pendingPlan
  assert.equal(plan.targetIndex, 2)
  assert.equal(plan.total, 2)
  assert.equal(plan.ready, false)
  assert.equal(plan.instruction, A_SENT)
  assert.ok(plan.targetGoal.includes('¬ (A x)'))
  for (const needle of ['属于目标 2/2', '不是当前目标 1/2', '已记下你的计划', '自动执行', '执行计划', '取消计划', '可先做：`intro h`', '没有写盘']) {
    assert.ok(String(r.card.payload.note).includes(needle), 'queue note missing ' + needle + ': ' + r.card.payload.note)
  }
  const suggestion = r.card.payload.suggestion
  assert.ok(suggestion !== null && suggestion.step === 'intro h', 'current-goal suggestion expected: ' + JSON.stringify(suggestion))
  /* Audit meta. */
  assert.equal(r.meta.outcome, 'note')
  assert.equal(r.meta.source, 'goal-plan')
  assert.equal(r.meta.intent, 'cross-goal-plan')
  assert.equal(r.meta.goalGuard.otherGoal, 2)
  assert.equal(r.meta.goalGuard.trigger, 'Or.inr')
  assert.equal(r.meta.pendingPlan.target, 2)
  assert.equal(r.meta.pendingPlan.replaced, false)
  assert.equal(r.meta.candidates.verified, 1)
  assert.equal(r.meta.suggestion.offered, true)
  assert.equal(r.meta.goals.current, 1)
  assert.equal(r.meta.goals.total, 2)
})

test('#366 A→close→auto: 6 literal steps close goal 1; the queued goal-2 plan runs automatically in one batch and closes at 14; 撤销闭合 batch-undoes to 8', async () => {
  /* Continues the state queued by the previous test (same stateFile). */
  assert.equal(readState().proof_pending_plan.targetIndex, 2)
  const history = await freshHistory()
  translatorMode = 'plan5'
  translatorCalls = []
  for (let index = 0; index < CLOSE6.length; index += 1) {
    const r = await send(history, stepTag(CLOSE6[index]))
    assert.equal(r.card.kind, 'goal', 'close step ' + (index + 1))
    if (index < CLOSE6.length - 1) {
      assert.equal(r.card.payload.status, 'open', 'step ' + (index + 1) + ' stays open')
      assert.equal(r.card.payload.pendingPlan.ready, false, 'plan still waiting after step ' + (index + 1))
      assert.ok(readState().proof_pending_plan !== null)
      assert.equal(translatorCalls.length, 0, 'plan must not run before its target is current')
    } else {
      /* Final close step: goal 1/2 is done → goal 2/2 current → plan auto-executes. */
      assert.equal(r.card.payload.status, 'closed')
      assert.equal(r.card.payload.stage, 14)
      assert.deepEqual(r.card.payload.goals, [])
      assert.equal(r.card.payload.reopen, 8)
      assert.equal(r.card.payload.canReopen, true)
      assert.equal(r.card.payload.pendingPlan, undefined)
      for (const needle of ['目标 2/2 已轮到', '已自动执行你记下的计划', '一次追加 5 步', '证明闭合', '整批回到第 8 步', '继续做题']) {
        assert.ok(String(r.card.payload.note).includes(needle), 'closed note missing ' + needle + ': ' + r.card.payload.note)
      }
      assert.equal(translatorCalls.length, 1, 'one translator call for the auto-executed plan')
      const planPrompt = String(translatorCalls[0]?.messages?.[0]?.content?.[0]?.text || '')
      assert.ok(planPrompt.includes('这是在执行学习者之前记下的跨目标计划'), 'plan prompt marker')
      assert.ok(planPrompt.includes(A_SENT), 'translator gets the original learner sentence')
      assert.equal(r.meta.outcome, 'closed')
      assert.equal(r.meta.appendedSteps, 6, 'closing submission = 1 literal + 5 auto plan steps')
      assert.equal(r.meta.batchStart, 8)
      assert.deepEqual(r.meta.steps, ['exact And.right h2', ...PLAN5])
      assert.equal(r.meta.planExecution.target, 2)
      assert.equal(r.meta.planExecution.outcome, 'accepted')
      assert.equal(r.meta.planExecution.acceptedSteps, 5)
      assert.deepEqual(r.meta.planExecution.steps, PLAN5)
      assert.equal(r.meta.goals, undefined, 'closed meta must not claim goals')
    }
  }
  const state = readState()
  assert.equal(state.proof_body.length, 0, 'closed state clears proof_body')
  assert.equal(state.proof_done[P], true)
  assert.equal(state.proof_pending_plan, null)
  assert.equal(state.last_proof_close.stage, 14)
  assert.equal(state.last_proof_close.batchStart, 8)
  assert.equal(state.last_proof_close.body.length, 14)
  assert.deepEqual(state.last_proof_close.body.slice(0, 3), STAGE3)
  assert.deepEqual(state.last_proof_close.body.slice(3, 9), CLOSE6)
  assert.deepEqual(state.last_proof_close.body.slice(9, 14), PLAN5)

  /* 撤销闭合 on the closed card: batch-undo to the start of the closing submission (8). */
  const closedToken = proofStateToken(P, 14, closedBodyOf(state))
  const reopened = await send(history, `> ${P} · 撤销闭合 @${closedToken}`)
  assert.equal(reopened.card.payload.status, 'open')
  assert.equal(reopened.card.payload.stage, 8)
  assert.equal(reopened.meta.outcome, 'reopen')
  const after = readState()
  assert.equal(after.proof_body.length, 8)
  assert.equal(after.proof_done[P], undefined)
  assert.equal(after.proof_pending_plan, null, 'executed plan is cleared even after reopen')
})

/* ---- Test 3: sentence B (meta + plan); hint/下一步 keep plan; plan commands ---- */

test('#366 B: sentence B queues the plan and answers 「这个能改吗」 separately; hint/下一步 keep the plan and guide goal 1; 执行计划/取消计划 behave', async () => {
  seed(STAGE3)
  translatorMode = 'plan5'
  translatorCalls = []
  const history = await freshHistory()
  let r = await send(history, stepTag(B_SENT))
  assert.equal(r.card.payload.status, 'note')
  assert.equal(r.card.payload.stage, 3)
  assert.equal(translatorCalls.length, 0)
  const note = String(r.card.payload.note)
  for (const needle of ['关于「这个能改吗」', '能改。', '现在停在第 3 步', '目标 2/2 计划还在待执行队列里', '属于目标 2/2', '已记下你的计划']) {
    assert.ok(note.includes(needle), 'B note missing ' + needle + ': ' + note)
  }
  assert.ok(String(r.card.payload.metaAnswer).includes('能改。'))
  assert.deepEqual(r.meta.metaQuestions, ['这个能改吗'])
  assert.equal(r.meta.source, 'goal-plan')
  assert.equal(r.meta.pendingPlan.target, 2)
  const planState = readState().proof_pending_plan
  assert.equal(planState.targetIndex, 2)
  assert.equal(planState.instruction, '接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h', 'stored plan excludes the meta question')
  assert.deepEqual(readState().proof_body, STAGE3)

  /* 提示: hints for the current goal (suggestion intro h) + plan block stays. */
  r = await send(history, '提示')
  assert.equal(r.card.payload.status, 'note')
  assert.equal(r.card.payload.suggestion.step, 'intro h')
  assert.equal(r.card.payload.pendingPlan.ready, false)
  assert.ok(String(r.card.payload.note).includes('待执行计划仍保留'))
  assert.equal(translatorCalls.length, 0)
  assert.deepEqual(readState().proof_body, STAGE3)
  assert.ok(readState().proof_pending_plan !== null, 'hint must not clear the pending plan')

  /* 下一步 (read-only consult): verified suggestion + plan still there. */
  r = await send(history, '下一步')
  assert.equal(r.card.payload.status, 'note')
  assert.equal(r.card.payload.suggestion.step, 'intro h')
  assert.equal(r.card.payload.pendingPlan.ready, false)
  assert.ok(String(r.card.payload.note).includes('还差 2 个目标'))
  assert.ok(readState().proof_pending_plan !== null, '下一步 must not clear the pending plan')
  assert.deepEqual(readState().proof_body, STAGE3)

  /* 【执行计划】button tag while goal 1/2 is still open: explains it cannot run yet, keeps plan. */
  const token3 = proofStateToken(P, 3, STAGE3)
  r = await send(history, `> ${P} · 执行计划 @${token3}`)
  assert.equal(r.card.payload.status, 'note')
  assert.ok(String(r.card.payload.note).includes('暂时不能执行'))
  assert.equal(r.meta.source, 'plan-execute')
  assert.equal(r.meta.executed, false)
  assert.equal(r.meta.reason, 'not-ready')
  assert.equal(r.meta.cardState, 'current')
  assert.equal(r.meta.cardStage, 3)
  assert.equal(r.meta.currentStage, 3)
  assert.ok(readState().proof_pending_plan !== null)
  assert.deepEqual(readState().proof_body, STAGE3)

  /* 取消计划: drops the queue, body untouched. */
  r = await send(history, '取消计划')
  assert.equal(r.card.payload.status, 'note')
  assert.ok(String(r.card.payload.note).includes('已取消待执行计划'))
  assert.ok(String(r.card.payload.note).includes('接着证明Or.inr'))
  assert.equal(r.meta.source, 'plan-cancel')
  assert.equal(r.meta.cancelled, true)
  assert.equal(readState().proof_pending_plan, null)
  assert.deepEqual(readState().proof_body, STAGE3)

  /* 执行计划 with no plan: friendly note, no write. */
  r = await send(history, '执行计划')
  assert.equal(r.card.payload.status, 'open')
  assert.ok(String(r.card.payload.note).includes('当前没有待执行计划'))
  assert.equal(r.meta.source, 'plan-execute')
  assert.equal(r.meta.executed, false)
  assert.deepEqual(readState().proof_body, STAGE3)
})

/* ---- Test 4: direct multi-step at goal 2/2 ---- */

test('#366 C: at goal 2/2 a multi-tactic sentence appends all 5 tactics in ONE submit and closes; undo-close returns to 9', async () => {
  const body9 = [...STAGE3, ...CLOSE6]
  seed(body9)
  translatorMode = 'plan5'
  translatorCalls = []
  prompts = []
  const history = await freshHistory()
  const r = await send(history, stepTag(C_SENT))
  assert.equal(r.card.payload.status, 'closed')
  assert.equal(r.card.payload.stage, 14)
  assert.equal(r.card.payload.reopen, 9)
  assert.equal(translatorCalls.length, 1)
  for (const needle of ['"steps"', '多步必须用 steps 数组', '不得改写或用别的策略替换', '候选不能替换它们', '用户明确给出的多步计划必须一次输出完整']) {
    assert.ok(String(prompts[0]).includes(needle), 'multi-step prompt missing ' + needle)
  }
  for (const needle of ['一次追加 5 步', '第 10–14 步', '`intro h`', '`apply Or.inr`', '`apply And.intro`', '`exact True.intro`', '`exact h`', '整批回到第 9 步']) {
    assert.ok(String(r.card.payload.note).includes(needle), 'C note missing ' + needle + ': ' + r.card.payload.note)
  }
  assert.equal(r.meta.outcome, 'closed')
  assert.equal(r.meta.intent, 'imperative-complete')
  assert.equal(r.meta.source, 'translator')
  assert.equal(r.meta.appendedSteps, 5)
  assert.equal(r.meta.batchStart, 9)
  assert.deepEqual(r.meta.steps, PLAN5)
  assert.deepEqual(r.meta.translator.steps, PLAN5)
  assert.equal(r.meta.translator.plan.closes, true)
  assert.equal(r.meta.translator.evidence, 'reverse plan')
  const state = readState()
  assert.deepEqual(state.last_proof_close.body, [...body9, ...PLAN5])
  assert.equal(state.last_proof_close.batchStart, 9)
  assert.equal(state.proof_done[P], true)

  const closedToken = proofStateToken(P, 14, closedBodyOf(state))
  const reopened = await send(history, `> ${P} · 撤销闭合 @${closedToken}`)
  assert.equal(reopened.card.payload.status, 'open')
  assert.equal(reopened.card.payload.stage, 9)
  assert.equal(reopened.card.payload.goals.length, 1)
  assert.equal(readState().proof_body.length, 9)
  assert.equal(readState().proof_last_batch, null)
})

/* ---- Test 5: open multi-step batch + batch undo + explicit 回到第 N 步 ---- */

test('#366 U: an open 3-tactic batch is undone as ONE batch by 撤销一步 (12→9); 回到第 11 步 stays exact', async () => {
  seed([...STAGE3, ...CLOSE6])
  translatorMode = 'p3'
  translatorCalls = []
  const history = await freshHistory()
  let r = await send(history, stepTag(U_SENT))
  assert.equal(r.card.payload.status, 'open')
  assert.equal(r.card.payload.stage, 12)
  assert.equal(r.card.payload.goals.length, 2)
  assert.equal(r.meta.appendedSteps, 3)
  assert.equal(r.meta.batchStart, 9)
  for (const needle of ['一次追加 3 步', '第 10–12 步', '`intro h`', '`apply Or.inr`', '`apply And.intro`']) {
    assert.ok(String(r.card.payload.note).includes(needle), 'U note missing ' + needle + ': ' + r.card.payload.note)
  }
  assert.deepEqual(readState().proof_last_batch, { proofId: P, start: 9, end: 12 })
  assert.deepEqual(readState().proof_body.slice(-3), P3)

  /* 撤销一步: one submission = one undo batch → back to stage 9 (not 11). */
  r = await send(history, '撤销一步')
  assert.equal(r.card.payload.status, 'open')
  assert.equal(r.card.payload.stage, 9)
  assert.equal(r.meta.rewoundFrom, 12)
  assert.equal(r.meta.source, 'rewind')
  assert.equal(readState().proof_body.length, 9)
  assert.equal(readState().proof_last_batch, null)

  /* Re-apply the batch, then explicit 回到第 11 步 = exact stage (not the batch start). */
  r = await send(history, stepTag(U_SENT))
  assert.equal(r.card.payload.stage, 12)
  r = await send(history, `> ${P} · 回到第 11 步`)
  assert.equal(r.card.payload.status, 'open')
  assert.equal(r.card.payload.stage, 11)
  assert.equal(readState().proof_body.length, 11)
  assert.deepEqual(readState().proof_body.slice(-2), ['intro h', 'apply Or.inr'])
  assert.deepEqual(readState().proof_last_batch, { proofId: P, start: 9, end: 11 })
})

/* ---- Test 6: partial failure keeps the verified prefix ---- */

test('#366 partial: 5-step plan with a wrong 5th step commits the verified prefix 4 (9→13), reports step 5 + diagnostics, keeps draft; 为什么错 explains it', async () => {
  seed([...STAGE3, ...CLOSE6])
  translatorMode = 'partial'
  translatorCalls = []
  const history = await freshHistory()
  const r = await send(history, stepTag(PART_SENT))
  assert.equal(r.card.payload.status, 'open')
  assert.equal(r.card.payload.stage, 13)
  assert.equal(r.card.payload.goals.length, 1)
  assert.equal(r.card.payload.partial, true)
  assert.equal(r.card.payload.draft, PART_SENT, 'draft kept for editing the rest')
  const diagnostics = r.card.payload.diagnostics
  assert.equal(diagnostics.length, 1, JSON.stringify(diagnostics))
  assert.equal(diagnostics[0].code, 'elab-unknown-identifier')
  assert.equal(diagnostics[0].step, 14, 'failing step is body step 14 (the 5th new step)')
  for (const needle of ['已先按你的步骤追加前 4 步', '第 10–13 步', '第 5 步 `exact h2` 内核不认', '证明体现在到第 13 步', '改一下再提交剩余步骤']) {
    assert.ok(String(r.card.payload.note).includes(needle), 'partial note missing ' + needle + ': ' + r.card.payload.note)
  }
  assert.equal(r.meta.outcome, 'partial')
  assert.equal(r.meta.appendedSteps, 4)
  assert.equal(r.meta.failedStepIndex, 5)
  assert.equal(r.meta.failedStep, 'exact h2')
  assert.equal(r.meta.totalSteps, 5)
  assert.deepEqual(r.meta.translator.steps, PARTIAL5)
  assert.equal(translatorCalls.length, 2, 'one rejected attempt + one duplicate repair attempt')
  const state = readState()
  assert.equal(state.proof_body.length, 13)
  assert.deepEqual(state.proof_body.slice(-4), ['intro h', 'apply Or.inr', 'apply And.intro', 'exact True.intro'])
  assert.deepEqual(state.proof_last_batch, { proofId: P, start: 9, end: 13 })
  assert.equal(state.proof_last_reject.stage, 13)
  assert.equal(state.proof_last_reject.step, 'exact h2')
  assert.equal(state.proof_last_reject.diagnostics[0].code, 'elab-unknown-identifier')

  const why = await send(history, '为什么错')
  assert.equal(why.card.payload.status, 'note')
  assert.ok(String(why.card.payload.note).includes('exact h2'))
  assert.ok(String(why.card.payload.note).includes('用到的名字没有定义'))
  assert.ok(String(why.card.payload.note).includes('还差 1 个目标'))
})

/* ---- Test 7: literal apply Or.inr wrong target → goal explanation ---- */

test('#366 D: literal `apply Or.inr` on a non-disjunction goal gives a goal-shape explanation (no write, no translator, reject recorded)', async () => {
  seed(STAGE3)
  translatorMode = 'plan5'
  translatorCalls = []
  let history = await freshHistory()
  let r = await send(history, stepTag('apply Or.inr'))
  assert.equal(r.card.payload.status, 'note')
  assert.equal(r.card.payload.stage, 3)
  assert.equal(r.card.payload.draft, 'apply Or.inr')
  assert.equal(r.card.payload.pendingPlan, undefined, 'a bare literal is not queued as a plan')
  const note3 = String(r.card.payload.note)
  for (const needle of ['当前目标 1/2', '还不是析取式', '目标 2/2', '先 `intro`', '整组计划', '没有写盘']) {
    assert.ok(note3.includes(needle), 'D3 note missing ' + needle + ': ' + note3)
  }
  assert.ok(!note3.includes('apply 的目标不匹配'), 'must not be only the raw kernel mismatch')
  assert.equal(translatorCalls.length, 0)
  assert.equal(r.meta.source, 'goal-guard')
  assert.equal(r.meta.intent, 'wrong-target')
  assert.equal(r.meta.literal, true)
  assert.equal(r.meta.goalGuard.kind, 'literal-other-goal')
  assert.equal(r.meta.goalGuard.otherGoal, 2)
  let state = readState()
  assert.deepEqual(state.proof_body, STAGE3, 'no write')
  assert.equal(state.proof_pending_plan, null)
  assert.equal(state.proof_last_reject.step, 'apply Or.inr')
  assert.equal(state.proof_last_reject.diagnostics[0].code, 'goal-mismatch')
  /* 为什么错 after the goal-guard explanation. */
  r = await send(history, '为什么错')
  assert.ok(String(r.card.payload.note).includes('apply Or.inr'))
  assert.ok(String(r.card.payload.note).includes('目标形状/归属不对'))
  assert.ok(String(r.card.payload.note).includes('还差 2 个目标'))

  /* At stage 9 (goal 2/2 current, still an arrow): explain "先 intro" instead of a generic failure. */
  seed([...STAGE3, ...CLOSE6])
  translatorCalls = []
  history = await freshHistory()
  r = await send(history, stepTag('apply Or.inr'))
  assert.equal(r.card.payload.status, 'note')
  assert.equal(r.card.payload.stage, 9)
  const note9 = String(r.card.payload.note)
  for (const needle of ['当前目标 1/1', '还是蕴含式', '先 `intro` 引入前提', 'Or.inr', '没有写盘']) {
    assert.ok(note9.includes(needle), 'D9 note missing ' + needle + ': ' + note9)
  }
  assert.ok(!note9.includes('apply 的目标不匹配'))
  assert.equal(translatorCalls.length, 0)
  assert.equal(r.meta.goalGuard.kind, 'not-this-goal')
  state = readState()
  assert.equal(state.proof_body.length, 9, 'no write')
  assert.equal(state.proof_last_reject.diagnostics[0].code, 'goal-mismatch')
})

/* ---- Test 8: auto plan failure keeps plan ready; manual 执行计划 closes ---- */

test('#366 auto-fail→manual: failed auto plan keeps the plan ready (card block ready=true) → 执行计划 runs it and closes 14', async () => {
  const body8 = [...STAGE3, ...CLOSE6.slice(0, 5)]
  const pending = {
    proofId: P, stage: 3, targetIndex: 2, total: 2,
    targetGoal: GOAL2, targetGoalKey: proofGoalKey(GOALS2[1]), instruction: A_SENT, at: '2026-12-28T00:00:00Z',
  }
  seed(body8, { proof_pending_plan: pending })
  translatorMode = 'fail'
  translatorCalls = []
  const history = await freshHistory()
  let r = await send(history, stepTag('exact And.right h2'))
  assert.equal(r.card.payload.status, 'open')
  assert.equal(r.card.payload.stage, 9)
  assert.equal(r.card.payload.goals.length, 1)
  for (const needle of ['目标 2/2 已轮到', '自动执行你记下的计划没有成功：翻译器没给出可执行步骤', '计划仍保留', '执行计划', '取消计划']) {
    assert.ok(String(r.card.payload.note).includes(needle), 'auto-fail note missing ' + needle + ': ' + r.card.payload.note)
  }
  assert.equal(r.card.payload.pendingPlan.ready, true, 'target goal is now current → plan is ready')
  assert.equal(r.meta.outcome, 'accepted')
  assert.equal(r.meta.planExecution.outcome, 'empty-translation')
  assert.equal(r.meta.planExecution.target, 2)
  assert.equal(r.meta.appendedSteps, 1)
  let state = readState()
  assert.equal(state.proof_body.length, 9)
  assert.equal(state.proof_pending_plan.proofId, P, 'failed auto plan stays queued')
  assert.equal(state.proof_done[P], undefined)

  translatorMode = 'plan5'
  translatorCalls = []
  const token9 = proofStateToken(P, 9, state.proof_body)
  r = await send(history, `> ${P} · 执行计划 @${token9}`)
  assert.equal(r.card.payload.status, 'closed')
  assert.equal(r.card.payload.stage, 14)
  assert.equal(r.card.payload.reopen, 9)
  assert.equal(r.meta.cardState, 'current')
  assert.equal(r.meta.cardStage, 9)
  assert.equal(r.meta.currentStage, 9)
  assert.equal(r.meta.stateToken, token9)
  assert.ok(String(r.card.payload.note).includes('已执行你记下的计划'))
  assert.ok(String(r.card.payload.note).includes('一次追加 5 步'))
  assert.ok(String(r.card.payload.note).includes('整批回到第 9 步'))
  assert.equal(r.meta.source, 'plan-execute')
  assert.equal(r.meta.executed, true)
  assert.equal(r.meta.appendedSteps, 5)
  assert.equal(r.meta.batchStart, 9)
  assert.deepEqual(r.meta.steps, PLAN5)
  assert.equal(r.meta.planExecution.outcome, 'accepted')
  assert.equal(r.meta.planExecution.acceptedSteps, 5)
  state = readState()
  assert.equal(state.proof_done[P], true)
  assert.equal(state.proof_pending_plan, null)
  assert.equal(state.last_proof_close.stage, 14)
  assert.equal(state.last_proof_close.batchStart, 9)
  assert.deepEqual(state.last_proof_close.body.slice(-5), PLAN5)
})

/* ---- Test 8b: auto plan partial — prefix committed, failing step diagnosed, plan dropped + draft ---- */

test('#366 auto-plan partial: verified prefix 4 committed (9→13), failing plan step diagnosed, plan dropped with draft = plan text; 为什么错 explains; 执行计划 then says no plan', async () => {
  const body8 = [...STAGE3, ...CLOSE6.slice(0, 5)]
  const pending = {
    proofId: P, stage: 3, targetIndex: 2, total: 2,
    targetGoal: GOAL2, targetGoalKey: proofGoalKey(GOALS2[1]), instruction: A_SENT, at: '2026-12-28T00:00:00Z',
  }
  seed(body8, { proof_pending_plan: pending })
  translatorMode = 'partial'
  translatorCalls = []
  const history = await freshHistory()
  let r = await send(history, stepTag('exact And.right h2'))
  assert.equal(r.card.payload.status, 'open')
  assert.equal(r.card.payload.stage, 13)
  assert.equal(r.card.payload.goals.length, 1)
  assert.equal(r.card.payload.partial, true)
  assert.equal(r.card.payload.draft, A_SENT, 'draft = original plan text so the learner can edit the remaining step')
  assert.equal(r.card.payload.pendingPlan, undefined, 'partially applied plan is dropped')
  const diagnostics = r.card.payload.diagnostics
  assert.equal(diagnostics.length, 1, JSON.stringify(diagnostics))
  assert.equal(diagnostics[0].code, 'elab-unknown-identifier')
  assert.equal(diagnostics[0].step, 14)
  for (const needle of ['目标 2/2 已轮到', '已自动执行你记下的计划的前 4 步', '`intro h`', '`exact True.intro`', '第 5 步 `exact h2` 内核不认', '其余没有执行', '计划已取消', '原计划放回输入框', '已按你的步骤追加 1 步']) {
    assert.ok(String(r.card.payload.note).includes(needle), 'auto-partial note missing ' + needle + ': ' + r.card.payload.note)
  }
  assert.equal(r.meta.outcome, 'partial')
  assert.equal(r.meta.appendedSteps, 5, '1 user step + 4 accepted plan prefix steps')
  assert.equal(r.meta.batchStart, 8)
  assert.equal(r.meta.failedStepIndex, 5)
  assert.equal(r.meta.failedStep, 'exact h2')
  assert.equal(r.meta.totalSteps, 5)
  assert.equal(r.meta.planExecution.outcome, 'partial')
  assert.equal(r.meta.planExecution.acceptedSteps, 4)
  assert.equal(r.meta.planExecution.failedStepIndex, 5)
  assert.equal(r.meta.planExecution.failedStep, 'exact h2')
  assert.equal(r.meta.goals, undefined, 'single remaining goal → no goals block')
  let state = readState()
  assert.equal(state.proof_body.length, 13)
  assert.deepEqual(state.proof_body.slice(-4), ['intro h', 'apply Or.inr', 'apply And.intro', 'exact True.intro'])
  assert.deepEqual(state.proof_last_batch, { proofId: P, start: 8, end: 13 })
  assert.equal(state.proof_pending_plan, null, 'partial plan is consumed/dropped')
  assert.equal(state.proof_last_reject.stage, 13)
  assert.equal(state.proof_last_reject.step, 'exact h2')

  const why = await send(history, '为什么错')
  assert.ok(String(why.card.payload.note).includes('exact h2'))
  assert.ok(String(why.card.payload.note).includes('用到的名字没有定义'))
  assert.ok(String(why.card.payload.note).includes('还差 1 个目标'))

  const token13 = proofStateToken(P, 13, state.proof_body)
  r = await send(history, `> ${P} · 执行计划 @${token13}`)
  assert.equal(r.card.payload.status, 'open')
  assert.ok(String(r.card.payload.note).includes('当前没有待执行计划'))
  assert.equal(r.meta.executed, false)
  assert.equal(r.meta.reason, 'no-plan')
  assert.deepEqual(readState().proof_body, state.proof_body, 'no write')
})

/* ---- Test 9: #364 combo — old card + multi-tactic batch ---- */

test('#366+#364 old-card batch: a stage-9 card submitted while at stage 10 rebases to 9, appends all 5 tactics, closes 14, audits old/rewoundFrom=10', async () => {
  const body9 = [...STAGE3, ...CLOSE6]
  seed(body9)
  translatorMode = 'plan5'
  translatorCalls = []
  const history = await freshHistory()
  let r = await send(history, stepTag('intro h'))
  assert.equal(r.card.payload.stage, 10)
  assert.deepEqual(readState().proof_body, [...body9, 'intro h'])

  const token9 = proofStateToken(P, 9, body9)
  translatorMode = 'plan5'
  r = await send(history, `> ${P} · 提交这一步 @${token9}\n${C_SENT}`)
  assert.equal(r.card.payload.status, 'closed')
  assert.equal(r.card.payload.stage, 14)
  for (const needle of ['已回到第 9 步（旧卡）继续', '一次追加 5 步', '第 10–14 步', '证明闭合']) {
    assert.ok(String(r.card.payload.note).includes(needle), 'old-card batch note missing ' + needle + ': ' + r.card.payload.note)
  }
  assert.equal(r.meta.cardState, 'old')
  assert.equal(r.meta.cardStage, 9)
  assert.equal(r.meta.rewoundFrom, 10)
  assert.equal(r.meta.goals, undefined)
  const state = readState()
  assert.equal(state.proof_done[P], true)
  assert.deepEqual(state.last_proof_close.body, [...body9, ...PLAN5], 'batch applied on the old card base (9)')
  assert.equal(state.last_proof_close.batchStart, 9)
  assert.equal(state.proof_future, null, 'closing drops the old future branch')
})

/* ---- Test 10: translator fallback plan.goalIndex ---- */

test('#366 fallback: translator returns empty steps + plan.goalIndex=2 → plan queued for goal 2/2 (source=translator, no trigger)', async () => {
  seed(STAGE3)
  translatorMode = 'goalindex'
  translatorCalls = []
  const history = await freshHistory()
  const r = await send(history, stepTag('先帮我处理右半部分，再处理 And 和 univ，最后用 h'))
  assert.equal(r.card.payload.status, 'note')
  assert.equal(r.card.payload.stage, 3)
  assert.equal(translatorCalls.length, 1)
  const note = String(r.card.payload.note)
  for (const needle of ['属于目标 2/2', '已记下你的计划', '自动执行', '没有写盘']) {
    assert.ok(note.includes(needle), 'fallback note missing ' + needle + ': ' + note)
  }
  assert.ok(!note.includes('``'), 'no empty trigger placeholder: ' + note)
  assert.equal(r.meta.source, 'goal-plan')
  assert.equal(r.meta.intent, 'cross-goal-plan')
  assert.equal(r.meta.goalGuard.trigger, '')
  assert.equal(r.meta.goalGuard.otherGoal, 2)
  const state = readState()
  assert.deepEqual(state.proof_body, STAGE3)
  assert.equal(state.proof_pending_plan.targetIndex, 2)
  assert.equal(state.proof_pending_plan.instruction, '先帮我处理右半部分，再处理 And 和 univ，最后用 h')
})
