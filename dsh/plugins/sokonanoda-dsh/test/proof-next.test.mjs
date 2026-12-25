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

async function startService(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-proof-next-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const service = await startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dir, 'quiz'),
    runDir: path.join(dir, 'logs'),
    cardsMode: 'learn',
    orderMode: 'adaptive',
    proofTranslator: async () => '{"step":"","note":""}',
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
  return { service, stateFile, readState, writeState, send, dir }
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
 */
function seedProofWithPendingQuestion(branch, { includeQid = true } = {}) {
  const state = branch.readState()
  state.issued_qid = includeQid ? QID : null
  state.issued_at = includeQid ? new Date().toISOString() : null
  state.issued_card = null
  state.issued_code = null
  state.skipped = (Array.isArray(state.skipped) ? state.skipped : []).filter((qid) => qid !== QID)
  state.history = (Array.isArray(state.history) ? state.history : [])
    .filter((entry) => !entry || entry.qid !== QID)
  state.issued_proof = PROOF_ID
  state.proof_body = PROOF_BODY.slice()
  state.proof_done = state.proof_done && typeof state.proof_done === 'object' ? state.proof_done : {}
  delete state.proof_done[PROOF_ID]
  state.proof_stage = state.proof_stage && typeof state.proof_stage === 'object' ? state.proof_stage : {}
  state.proof_stage[PROOF_ID] = PROOF_BODY.length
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
