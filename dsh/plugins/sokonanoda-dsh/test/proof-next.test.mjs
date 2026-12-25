/**
 * #355 P1-A regression tests: 「继续做题」 while a proof is in flight must return
 * the pending choice question instead of advancing/skipping it and re-sending
 * the stage-19 proof card.
 *
 * Real in-process quiz service + real course engine; all state lives in a temp
 * directory (never ~/.dsh/state/sokonanoda-dsh/quiz/default.json).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  LEARN_CARD_TOOL_DECLARATION,
  composeReplyText,
  findRepoRoot,
  loadQuizCore,
  toProxyMessages,
} from '../index.js'
import { startQuizService } from '../lib/quiz-proxy.mjs'

const core = await loadQuizCore()
const REPO = findRepoRoot()

/* Isolate any user-level state a library call might read. */
process.env.SOKO_DSH_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-proof-next-home-'))

const QID = 'I.11.pointwise-4'
const PROOF_ID = 'set-theory/I.11/unit32-pointwise/isSup_pointwise'
/* The 19 accepted steps of the stage-19 proof from the 2026-12-25 live state. */
const PROOF_BODY = [
  'unfold IsSup',
  'constructor',
  'unfold UpperBound',
  'intro f hf\nunfold PointwiseLe',
  'intro a',
  'have hsup : IsSup β r (fun (y : β) => ∃ (f : α → β), F f ∧ (f a) = y) (h a) := hh a',
  'apply And.left hsup (f a)\napply Exists.intro f\napply And.intro hf\nrfl',
  'intro c hc',
  'unfold PointwiseLe',
  'intro a',
  'apply And.right (hh a) (c a)',
  'unfold UpperBound',
  'intro a\'\nintro hy',
  'have hle : r a\' (h a) := And.left (hh a) a\' hy',
  'cases hy',
  'apply @Eq.subst β (fun (x : β) => r x (c a)) (w a) a\' (And.right h)',
  'unfold UpperBound at hc',
  'have hwc : PointwiseLe α β r w c := hc w (And.left h)',
  'have hwc\' : ∀ (a : α), r (w a) (c a) := hwc',
]

const bank = JSON.parse(fs.readFileSync(
  path.join(REPO, 'courses/set-theory/knowledge/data/questions.json'), 'utf8'))
const QUESTION = (Array.isArray(bank.questions) ? bank.questions : []).find((item) => item && item.id === QID)
assert.ok(QUESTION, 'question ' + QID + ' must exist in the question bank')

const text = (value) => [{ type: 'text', text: value }]
const systemMsg = (value = 'sokonanoda-dsh/proof-next-test') => ({ role: 'system', content: text(value) })
const userMsg = (value) => ({ role: 'user', content: text(value) })
const assistantMsg = (value) => ({ role: 'assistant', content: text(value) })

function cardOf(replyText) {
  const match = /```learn-card\n([\s\S]*?)\n```/.exec(String(replyText))
  return match === null ? null : JSON.parse(match[1])
}

/** Number of solved `mark-proof` history entries (the close record, #357 C). */
function markProofSolvedCount(state) {
  const history = Array.isArray(state.history) ? state.history : []
  return history.filter((entry) => entry && entry.decision === 'mark-proof' && entry.solved === true).length
}

async function startService(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-proof-next-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  let translatorCalls = 0
  const service = await startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dir, 'quiz'),
    runDir: path.join(dir, 'logs'),
    cardsMode: 'learn',
    orderMode: 'adaptive',
    proofTranslator: async () => {
      translatorCalls += 1
      return '{"step":"","note":""}'
    },
  })
  t.after(() => service.close())
  const stateFile = path.join(dir, 'quiz', 'default.json')
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  const writeState = (state) => fs.writeFileSync(stateFile, JSON.stringify(state))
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
        messages: toProxyMessages({ sessionId: 'proof-next-test', messages: history }, core),
        proofRoute: { provider: 'test-provider', model: 'test-model', reasoningEffort: 'max' },
        proofSessionId: 'proof-next-test',
      }),
    })).json()
    const reply = composeReplyText(payload)
    history.push(assistantMsg(reply))
    return reply
  }
  return { service, stateFile, readState, writeState, send, dir, translatorCalls: () => translatorCalls }
}

/** Reach a real question card first so the state file exists and is valid. */
async function warmUpQuestion(branch) {
  let reply = await branch.send('开始做题')
  for (let i = 0; i < 3 && cardOf(reply)?.kind !== 'question'; i += 1) {
    reply = await branch.send('继续')
  }
  const card = cardOf(reply)
  assert.ok(card !== null && card.kind === 'question', 'warm-up must reach a question card')
  assert.ok(fs.existsSync(branch.stateFile), 'warm-up must create the state file')
  return { reply, card }
}

/**
 * Seed the reproduced stage-19 state: proof in flight + unanswered pending
 * choice question (and no history/skipped trace of that question).
 *
 * `stage` (default 19 = the full live proof body) and `last_card` let #357
 * tests start from any stage / card kind; the #357 ephemeral slots are reset
 * so a warm-up turn can never leak a stale suggestion/reject/close record.
 */
function seedProofWithPendingQuestion(branch, { includeQid = true, stage = PROOF_BODY.length, lastCard = 'proof' } = {}) {
  const state = branch.readState()
  state.issued_qid = includeQid ? QID : null
  state.issued_at = includeQid ? new Date().toISOString() : null
  state.issued_card = null
  state.issued_code = null
  state.skipped = (Array.isArray(state.skipped) ? state.skipped : []).filter((qid) => qid !== QID)
  state.history = (Array.isArray(state.history) ? state.history : [])
    .filter((entry) => !entry || entry.qid !== QID)
  state.issued_proof = PROOF_ID
  state.proof_body = PROOF_BODY.slice(0, stage)
  state.proof_done = state.proof_done && typeof state.proof_done === 'object' ? state.proof_done : {}
  delete state.proof_done[PROOF_ID]
  state.proof_stage = state.proof_stage && typeof state.proof_stage === 'object' ? state.proof_stage : {}
  state.proof_stage[PROOF_ID] = state.proof_body.length
  state.last_card = lastCard
  state.last_proof_close = null
  state.proof_last_reject = null
  state.proof_pending_suggestion = null
  branch.writeState(state)
  return state
}

test('#355: 继续做题 returns the pending choice question while a proof is in flight', async (t) => {
  const branch = await startService(t)
  await warmUpQuestion(branch)
  const seeded = seedProofWithPendingQuestion(branch)
  const oldBody = seeded.proof_body.slice()

  const reply = await branch.send('继续做题')
  const card = cardOf(reply)
  assert.ok(card !== null, 'reply must contain a learn-card: ' + reply.slice(0, 200))
  assert.equal(card.kind, 'question', 'must return the pending question card, not a proof/goal card')
  assert.equal(card.payload.code, QID, 'card must carry the pending question id')
  assert.equal(card.payload.stem, QUESTION.prompt, 'card must carry that pending question stem')
  assert.match(reply, /还没作答/, 'reply must keep the unanswered-question lead')
  assert.match(reply, /回到证明/, 'reply must tell the learner that 回到证明 keeps the in-flight proof')

  const state = branch.readState()
  assert.equal(state.issued_qid, QID, 'issued_qid must stay the pending question')
  assert.ok(!(Array.isArray(state.skipped) ? state.skipped : []).includes(QID),
    'pending question must not be recorded in skipped')
  assert.ok(!(Array.isArray(state.history) ? state.history : []).some((entry) => entry && entry.qid === QID),
    'pending question must not get a history entry')
  assert.equal(state.issued_proof, PROOF_ID, 'the in-flight proof must stay issued')
  assert.deepEqual(state.proof_body, oldBody, 'proof body must be unchanged')
  assert.notEqual(state.proof_done?.[PROOF_ID], true, 'the proof must still be open')
  assert.equal(state.proof_stage?.[PROOF_ID], PROOF_BODY.length, 'proof stage must stay 19')
})

test('#355: 继续做题 returns the preserved question after the proof closes', async (t) => {
  const branch = await startService(t)
  await warmUpQuestion(branch)
  seedProofWithPendingQuestion(branch)

  /* Simulate the proof closing while the pending question is kept. */
  const closing = branch.readState()
  closing.proof_done = closing.proof_done && typeof closing.proof_done === 'object' ? closing.proof_done : {}
  closing.proof_done[PROOF_ID] = true
  closing.issued_proof = null
  closing.proof_body = []
  closing.issued_qid = QID
  closing.issued_at = new Date().toISOString()
  branch.writeState(closing)

  const reply = await branch.send('继续做题')
  const card = cardOf(reply)
  assert.ok(card !== null && card.kind === 'question', 'closed proof must return the preserved question card')
  assert.equal(card.payload.code, QID, 'card must carry the preserved question id')
  assert.equal(card.payload.stem, QUESTION.prompt, 'card must carry the preserved question stem')

  const state = branch.readState()
  assert.equal(state.issued_qid, QID, 'issued_qid must stay the preserved question')
  assert.ok(!(Array.isArray(state.skipped) ? state.skipped : []).includes(QID),
    'preserved question must not be recorded in skipped')
})

test('#355: 继续做题 resumes an in-flight proof when no pending question exists', async (t) => {
  const branch = await startService(t)
  await warmUpQuestion(branch)
  seedProofWithPendingQuestion(branch, { includeQid: false })
  const before = branch.readState()

  const reply = await branch.send('继续做题')
  const card = cardOf(reply)
  assert.ok(card !== null, 'reply must contain a learn-card: ' + reply.slice(0, 200))
  assert.equal(card.kind, 'goal', 'must resume the in-flight proof as an open goal card')
  assert.equal(card.payload.problem, PROOF_ID, 'resumed goal card must belong to the in-flight proof')
  assert.equal(card.payload.stage, PROOF_BODY.length, 'resumed proof must stay at stage 19')
  assert.equal(card.payload.status, 'open')
  assert.deepEqual(card.payload.tactics, PROOF_BODY, 'resumed proof must keep all 19 steps')

  const state = branch.readState()
  assert.equal(state.issued_proof, PROOF_ID, 'proof must stay issued')
  assert.deepEqual(state.proof_body, before.proof_body, 'proof body must not be dropped on resume')
  assert.equal(state.issued_qid ?? null, null, 'no pending question should be invented')
})

test('#355: 换一题 still advances past an unanswered question when no proof is in flight', async (t) => {
  const branch = await startService(t)
  const warm = await warmUpQuestion(branch)
  const oldQid = warm.card.payload.code
  const clean = branch.readState()
  clean.issued_proof = null
  clean.proof_body = []
  clean.issued_code = null
  clean.issued_card = null
  branch.writeState(clean)

  const reply = await branch.send('换一题')
  const card = cardOf(reply)
  assert.ok(card !== null && card.kind === 'question', '换一题 must return a question card')
  const state = branch.readState()
  assert.ok(Array.isArray(state.skipped) && state.skipped.includes(oldQid),
    '换一题 must record the skipped question in skipped')
  assert.notEqual(state.issued_qid, oldQid, '换一题 must advance to another question')
  assert.equal(card.payload.code, state.issued_qid, 'card must carry the newly issued question id')
})

/* ------------------------------------------------------------------ #357 A */
/* State-aware routing while a proof is in flight: 下一题 / 换一题 / 退出证明 /
 * 回到证明 / 提示 must never drop, advance, or close the in-flight proof, and
 * must keep the unanswered pending choice question where the intent says so. */

test('#357 A: 下一题 while a proof is in flight (no pending question) issues a choice card and keeps the proof', async (t) => {
  const branch = await startService(t)
  await warmUpQuestion(branch)
  const seeded = seedProofWithPendingQuestion(branch, { includeQid: false })
  const oldBody = seeded.proof_body.slice()

  const reply = await branch.send('下一题')
  const card = cardOf(reply)
  assert.ok(card !== null, 'reply must contain a learn-card: ' + reply.slice(0, 200))
  assert.equal(card.kind, 'question', '下一题 must issue a choice question card, not the proof goal card')
  assert.ok(typeof card.payload.code === 'string' && card.payload.code !== '', 'choice card must carry a question id')
  assert.notEqual(card.payload.code, PROOF_ID, 'choice card must not be the proof id')

  const state = branch.readState()
  assert.equal(state.issued_qid, card.payload.code, 'issued_qid must be the newly issued choice question')
  assert.equal(state.issued_proof, PROOF_ID, 'the in-flight proof must stay issued')
  assert.deepEqual(state.proof_body, oldBody, 'proof body must stay at 19 steps')
  assert.equal(state.proof_stage?.[PROOF_ID], PROOF_BODY.length, 'proof stage must stay 19')
  assert.notEqual(state.proof_done?.[PROOF_ID], true, 'the proof must still be open')
  assert.ok(!(Array.isArray(state.skipped) ? state.skipped : []).includes(PROOF_ID),
    '下一题 must not record the proof as skipped')
  assert.equal(branch.translatorCalls(), 0, '下一题 must not call the translator')
})

test('#357 A: 换一题 while a proof is in flight and a question is pending skips the pending question and keeps the proof', async (t) => {
  const branch = await startService(t)
  await warmUpQuestion(branch)
  const seeded = seedProofWithPendingQuestion(branch)
  const oldBody = seeded.proof_body.slice()

  const reply = await branch.send('换一题')
  const card = cardOf(reply)
  assert.ok(card !== null, 'reply must contain a learn-card: ' + reply.slice(0, 200))
  assert.equal(card.kind, 'question', '换一题 must issue a choice question card')
  assert.notEqual(card.payload.code, QID, '换一题 must advance past the pending question')
  assert.notEqual(card.payload.code, PROOF_ID, 'choice card must not be the proof id')

  const state = branch.readState()
  assert.ok(Array.isArray(state.skipped) && state.skipped.includes(QID),
    '换一题 must record the pending question in skipped')
  assert.equal(state.issued_qid, card.payload.code, 'issued_qid must be the newly issued question')
  assert.notEqual(state.issued_qid, QID, 'the pending question must not stay issued')
  assert.ok(!(Array.isArray(state.skipped) ? state.skipped : []).includes(PROOF_ID),
    '换一题 must not record the proof as skipped')
  assert.ok(!(Array.isArray(state.history) ? state.history : []).some((entry) => entry && entry.qid === QID),
    'skipping the pending question must not write a history entry for it')
  assert.equal(state.issued_proof, PROOF_ID, 'the in-flight proof must stay issued')
  assert.deepEqual(state.proof_body, oldBody, 'proof body must stay at 19 steps')
  assert.notEqual(state.proof_done?.[PROOF_ID], true, 'the proof must still be open')
  assert.equal(branch.translatorCalls(), 0, '换一题 must not call the translator')
})

test('#357 A: 退出证明 while a proof is in flight and a question is pending returns the pending card and keeps the proof', async (t) => {
  const branch = await startService(t)
  await warmUpQuestion(branch)
  const seeded = seedProofWithPendingQuestion(branch)
  const oldBody = seeded.proof_body.slice()

  const reply = await branch.send('退出证明')
  const card = cardOf(reply)
  assert.ok(card !== null, 'reply must contain a learn-card: ' + reply.slice(0, 200))
  assert.equal(card.kind, 'question', '退出证明 must return the pending choice question card')
  assert.equal(card.payload.code, QID, '退出证明 must re-send the pending question (not skip or advance it)')
  assert.equal(card.payload.stem, QUESTION.prompt, 'card must carry the pending question stem')

  const state = branch.readState()
  assert.equal(state.issued_qid, QID, 'issued_qid must stay the pending question')
  assert.ok(!(Array.isArray(state.skipped) ? state.skipped : []).includes(QID),
    '退出证明 must not record the pending question in skipped')
  assert.ok(!(Array.isArray(state.skipped) ? state.skipped : []).includes(PROOF_ID),
    '退出证明 must not record the proof as skipped')
  assert.equal(state.issued_proof, PROOF_ID, 'the in-flight proof must stay issued')
  assert.deepEqual(state.proof_body, oldBody, 'proof body must stay at 19 steps')
  assert.notEqual(state.proof_done?.[PROOF_ID], true, 'the proof must still be open')
  assert.equal(branch.translatorCalls(), 0, '退出证明 must not call the translator')
})

test('#357 A: 回到证明 while a proof is in flight and a question is pending reopens the stage-19 goal and keeps the pending question', async (t) => {
  const branch = await startService(t)
  await warmUpQuestion(branch)
  seedProofWithPendingQuestion(branch)

  const reply = await branch.send('回到证明')
  const card = cardOf(reply)
  assert.ok(card !== null, 'reply must contain a learn-card: ' + reply.slice(0, 200))
  assert.equal(card.kind, 'goal', '回到证明 must return the open goal card')
  assert.equal(card.payload.problem, PROOF_ID)
  assert.equal(card.payload.status, 'open')
  assert.equal(card.payload.stage, PROOF_BODY.length, 'resumed proof must stay at stage 19')
  assert.deepEqual(card.payload.tactics, PROOF_BODY, 'resumed proof must keep all 19 steps')
  assert.ok(Array.isArray(card.payload.goals) && card.payload.goals.length > 0,
    'resumed goal card must carry the remaining goal(s)')
  assert.equal(branch.translatorCalls(), 0, '回到证明 must not call the translator')

  const state = branch.readState()
  assert.equal(state.issued_qid, QID, 'the pending question must stay issued')
  assert.equal(state.issued_proof, PROOF_ID, 'the proof must stay issued')
  assert.equal(state.proof_body.length, PROOF_BODY.length, 'proof body must stay at 19 steps')
  assert.notEqual(state.proof_done?.[PROOF_ID], true, 'the proof must still be open')
  assert.ok(!(Array.isArray(state.skipped) ? state.skipped : []).includes(QID),
    'the pending question must not be skipped')
})

test('#357 A: 提示 while a proof is in flight returns the course hints + folded verified next step with 0 translator calls', async (t) => {
  const branch = await startService(t)
  await warmUpQuestion(branch)
  seedProofWithPendingQuestion(branch)

  const reply = await branch.send('提示')
  const card = cardOf(reply)
  assert.ok(card !== null, 'reply must contain a learn-card: ' + reply.slice(0, 200))
  assert.equal(card.kind, 'goal')
  assert.equal(card.payload.status, 'note')
  assert.ok(Array.isArray(card.payload.hints) && card.payload.hints.length > 0,
    'hint card must carry the course hints')
  assert.equal(card.payload.hintSuggestionFolded, true,
    'the verified next step must be folded under the hints (think first)')
  assert.equal(card.payload.suggestion.step, "exact hwc' a", 'hint card must carry the verified closing step')
  assert.equal(card.payload.suggestion.closes, true)
  assert.equal(card.payload.suggestion.source, 'advisor')
  assert.equal(card.payload.stage, PROOF_BODY.length)
  assert.equal(branch.translatorCalls(), 0, '提示 must not call the translator')

  const state = branch.readState()
  assert.equal(state.proof_body.length, PROOF_BODY.length, '提示 must not change the proof body')
  assert.notEqual(state.proof_done?.[PROOF_ID], true, '提示 must not close the proof')
  assert.equal(state.issued_qid, QID, '提示 must keep the pending question')
  assert.equal(state.issued_proof, PROOF_ID, '提示 must keep the proof issued')
  assert.ok(!(Array.isArray(state.skipped) ? state.skipped : []).includes(QID),
    '提示 must not skip the pending question')
})

/* ------------------------------------------------------------------ #357 C */
/* 撤销闭合 / 重来 confirm / read-only consult flows (real engine + real kernel). */

test('#357 C: 撤销闭合 reopens stage 19, keeps the pending question, rolls back history; re-closing records once; 重来 confirm → 回到第 0 步', async (t) => {
  const branch = await startService(t)
  await warmUpQuestion(branch)
  seedProofWithPendingQuestion(branch)

  const closed = await branch.send("> " + PROOF_ID + " · 提交这一步\nexact hwc' a")
  let card = cardOf(closed)
  assert.ok(card !== null, 'closed reply must contain a learn-card: ' + closed.slice(0, 200))
  assert.equal(card.kind, 'goal')
  assert.equal(card.payload.status, 'closed')
  assert.equal(card.payload.stage, 20)
  assert.equal(card.payload.reopen, 19, 'closed card must offer 撤销闭合 back to stage 19')
  assert.equal(card.payload.canReopen, true)
  assert.equal(card.payload.closeOrigin, undefined, 'a literal step close is neither a claim nor an imperative close')
  let state = branch.readState()
  assert.equal(state.proof_done?.[PROOF_ID], true, 'closing must mark the proof done')
  assert.equal(state.issued_qid, QID, 'the pending question must survive closure')
  assert.equal(state.last_proof_close?.stage, 20, 'closing must snapshot last_proof_close')
  assert.equal(markProofSolvedCount(state), 1, 'closing must record exactly one solved mark-proof')
  assert.equal(branch.translatorCalls(), 0, 'a literal step must not call the translator')
  const closedBody = state.last_proof_close.body.slice()
  assert.equal(closedBody.length, 20)

  const reopened = await branch.send('> ' + PROOF_ID + ' · 撤销闭合')
  card = cardOf(reopened)
  assert.ok(card !== null, 'reopen reply must contain a learn-card: ' + reopened.slice(0, 200))
  assert.equal(card.kind, 'goal')
  assert.equal(card.payload.status, 'open')
  assert.equal(card.payload.stage, 19, '撤销闭合 must reopen at stage 19 (one step before the close)')
  assert.deepEqual(card.payload.tactics, PROOF_BODY, 'reopen must restore the 19 accepted steps')
  state = branch.readState()
  assert.notEqual(state.proof_done?.[PROOF_ID], true, 'reopen must remove proof_done')
  assert.equal(state.issued_qid, QID, 'reopen must keep the pending question')
  assert.equal(state.issued_proof, PROOF_ID, 'reopen must re-issue the proof')
  assert.equal(state.proof_body.length, PROOF_BODY.length, 'reopen must restore body length 19')
  assert.equal(state.last_proof_close ?? null, null, 'reopen must clear last_proof_close')
  assert.equal(markProofSolvedCount(state), 0, 'reopen must roll back the solved mark-proof history entry')
  assert.equal(branch.translatorCalls(), 0, 'reopen must not call the translator')

  const reclosed = await branch.send("> " + PROOF_ID + " · 提交这一步\nexact hwc' a")
  card = cardOf(reclosed)
  assert.ok(card !== null, 're-close reply must contain a learn-card: ' + reclosed.slice(0, 200))
  assert.equal(card.payload.status, 'closed')
  assert.equal(card.payload.stage, 20)
  state = branch.readState()
  assert.equal(state.proof_done?.[PROOF_ID], true, 're-closing must mark the proof done again')
  assert.deepEqual(state.last_proof_close?.body, closedBody, 're-closing must snapshot the same 20-step body')
  assert.equal(markProofSolvedCount(state), 1, 're-closing must record exactly one solved mark-proof (no duplicate)')
  assert.equal(state.issued_qid, QID, 're-closing must keep the pending question')
  assert.equal(branch.translatorCalls(), 0)

  /* 重来 on a closed proof: confirm card first, only the explicit tag resets. */
  const confirmReply = await branch.send('重来')
  card = cardOf(confirmReply)
  assert.ok(card !== null, '重来 reply must contain a learn-card: ' + confirmReply.slice(0, 200))
  assert.equal(card.kind, 'goal')
  assert.equal(card.payload.status, 'confirm', '重来 on a closed proof must ask for confirmation')
  assert.equal(card.payload.stage, 20)
  assert.ok(card.payload.confirm !== null && typeof card.payload.confirm === 'object', 'confirm card must carry confirm')
  assert.ok(Array.isArray(card.payload.confirm.actions), 'confirm card must carry confirm.actions')
  const resetAction = card.payload.confirm.actions.find((item) => item && item.tag === '回到第 0 步')
  assert.ok(resetAction !== undefined, 'confirm actions must include 回到第 0 步, got '
    + JSON.stringify(card.payload.confirm.actions))
  assert.equal(resetAction.action, 'proof-confirm')
  assert.equal(resetAction.primary, true, '回到第 0 步 must be the primary confirm action')
  state = branch.readState()
  assert.equal(state.proof_body.length, 0, '重来 alone must not reset the proof (confirm card is read-only)')
  assert.equal(state.proof_done?.[PROOF_ID], true, '重来 alone must keep the proof closed until confirmed')
  assert.equal(markProofSolvedCount(state), 1, '重来 alone must not touch history')
  assert.equal(branch.translatorCalls(), 0)

  const reset = await branch.send('> ' + PROOF_ID + ' · 回到第 0 步')
  card = cardOf(reset)
  assert.ok(card !== null, 'reset reply must contain a learn-card: ' + reset.slice(0, 200))
  assert.equal(card.kind, 'proof', '回到第 0 步 must return the initial proof card')
  assert.equal(card.payload.stage, 0)
  assert.deepEqual(card.payload.tactics, [])
  state = branch.readState()
  assert.equal(state.proof_body.length, 0, '回到第 0 步 must clear the proof body')
  assert.notEqual(state.proof_done?.[PROOF_ID], true, '回到第 0 步 must clear proof_done')
  assert.equal(state.issued_qid, QID, '回到第 0 步 must keep the pending question')
  assert.equal(state.issued_proof, PROOF_ID, '回到第 0 步 must re-issue the proof at stage 0')
  assert.equal(state.last_proof_close ?? null, null, '回到第 0 步 must clear last_proof_close')
  assert.equal(markProofSolvedCount(state), 0, '回到第 0 步 must roll back the solved mark-proof entry')
  assert.equal(branch.translatorCalls(), 0)
})

test('#357 C: 为什么错 / 下一步 / 检查 are read-only consults (rejected 诊断 explained; 0 write, 0 translator)', async (t) => {
  const branch = await startService(t)
  await warmUpQuestion(branch)
  seedProofWithPendingQuestion(branch)

  /* Bare `exact`: precheck rejection that records proof_last_reject + a coach suggestion. */
  const bare = await branch.send('> ' + PROOF_ID + ' · 提交这一步\nexact')
  let card = cardOf(bare)
  assert.ok(card !== null, 'rejected reply must contain a learn-card: ' + bare.slice(0, 200))
  assert.equal(card.payload.status, 'rejected')
  assert.equal(card.payload.stage, PROOF_BODY.length, 'rejected card stays at stage 19')
  assert.ok(Array.isArray(card.payload.diagnostics)
    && card.payload.diagnostics.some((item) => item.code === 'tactic-missing-arg'),
  'bare exact must be rejected with tactic-missing-arg, got ' + JSON.stringify(card.payload.diagnostics))
  assert.equal(card.payload.suggestion?.step, "exact hwc' a", 'rejected card must coach the verified next step')
  assert.equal(branch.translatorCalls(), 0, 'bare exact is rejected by precheck before the translator')
  let state = branch.readState()
  assert.equal(state.proof_body.length, PROOF_BODY.length, 'a rejected step must not change the proof body')
  assert.notEqual(state.proof_done?.[PROOF_ID], true, 'a rejected step must not close the proof')
  assert.equal(state.proof_last_reject?.step, 'exact', 'reject metadata must be recorded')
  assert.equal(state.proof_last_reject?.stage, PROOF_BODY.length)

  /* 为什么错: human explanation of the stored reject + the verified suggestion; read-only. */
  const why = await branch.send('> ' + PROOF_ID + ' · 为什么错')
  card = cardOf(why)
  assert.ok(card !== null, '为什么错 reply must contain a learn-card: ' + why.slice(0, 200))
  assert.equal(card.kind, 'goal')
  assert.equal(card.payload.status, 'note')
  assert.equal(card.payload.consult?.kind, 'why', '为什么错 must be a consult/why card')
  assert.equal(card.payload.consult?.lastReject?.step, 'exact', 'consult.lastReject must name the rejected step')
  assert.match(String(card.payload.note), /少了实参/, '为什么错 must explain the missing argument')
  assert.match(String(card.payload.note), /还差 1 个目标/, '为什么错 must state the remaining goal count')
  assert.equal(card.payload.suggestion?.step, "exact hwc' a", '为什么错 must carry the verified suggestion')
  assert.equal(card.payload.stage, PROOF_BODY.length)
  assert.equal(branch.translatorCalls(), 0)
  state = branch.readState()
  assert.deepEqual(state.proof_body, PROOF_BODY, '为什么错 must not change the proof body')
  assert.notEqual(state.proof_done?.[PROOF_ID], true, '为什么错 must not close the proof')
  assert.equal(state.issued_qid, QID, '为什么错 must keep the pending question')

  /* 下一步: verified suggestion, read-only. */
  const next = await branch.send('> ' + PROOF_ID + ' · 下一步')
  card = cardOf(next)
  assert.ok(card !== null, '下一步 reply must contain a learn-card: ' + next.slice(0, 200))
  assert.equal(card.kind, 'goal')
  assert.equal(card.payload.status, 'note')
  assert.equal(card.payload.consult?.kind, 'next', '下一步 must be a consult/next card')
  assert.equal(card.payload.suggestion?.step, "exact hwc' a", '下一步 must suggest the verified closing step')
  assert.equal(card.payload.suggestion?.closes, true)
  assert.match(String(card.payload.note), /还差 1 个目标/)
  assert.equal(card.payload.stage, PROOF_BODY.length)
  assert.equal(branch.translatorCalls(), 0)
  state = branch.readState()
  assert.deepEqual(state.proof_body, PROOF_BODY, '下一步 must not change the proof body')
  assert.notEqual(state.proof_done?.[PROOF_ID], true, '下一步 must not close the proof')
  assert.equal(state.issued_qid, QID, '下一步 must keep the pending question')

  /* 检查: read-only status consult, read-only. */
  const check = await branch.send('> ' + PROOF_ID + ' · 检查')
  card = cardOf(check)
  assert.ok(card !== null, '检查 reply must contain a learn-card: ' + check.slice(0, 200))
  assert.equal(card.kind, 'goal')
  assert.equal(card.payload.status, 'note')
  assert.equal(card.payload.consult?.kind, 'check', '检查 must be a consult/check card')
  assert.match(String(card.payload.note), /还差 1 个目标/)
  assert.equal(card.payload.stage, PROOF_BODY.length)
  assert.equal(branch.translatorCalls(), 0)
  state = branch.readState()
  assert.deepEqual(state.proof_body, PROOF_BODY, '检查 must not change the proof body')
  assert.notEqual(state.proof_done?.[PROOF_ID], true, '检查 must not close the proof')
  assert.equal(state.issued_qid, QID, '检查 must keep the pending question')
})
