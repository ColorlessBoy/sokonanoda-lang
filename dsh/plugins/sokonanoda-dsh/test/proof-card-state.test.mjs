/**
 * #364: proof-card actions carry their own state (`@s=<stage>#<hash>`); acting on
 * an old card rebases to that card's state instead of landing on the latest
 * stage. Real in-process quiz service + real course engine + real kernel; all
 * state lives in a temp dir (never ~/.dsh state).
 *
 * Covered:
 *  - old-card submit (stage 4 card while current is stage 7): rewinds to 4,
 *    applies the step → stage 5 (NOT stage 8), preserves the skipped branch in
 *    `proof_future`, notes the rebase, audits cardStage/stateToken/currentStage/
 *    rewoundFrom; `proof_body[:4]` unchanged; no `proof_last_reject`/history churn;
 *  - old-card hint / consult: read-only at the card's stage, state untouched;
 *  - old-card `撤销一步` / `回到第 N 步`: computed against the card's base;
 *  - future card submit: no write, explains + offers the restore action;
 *  - `恢复后续`: swaps the branches; second restore toggles back;
 *  - stale fingerprints (rewritten / future-unsaved) never write;
 *  - legacy hand-typed tags without a state: act on the current stage + notice;
 *  - old card of another proof, and closed-card 撤销闭合 while another proof is
 *    live: never clobber the current live proof.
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
import { proofStateToken, resolveCardState } from '../lib/proof-state.mjs'

const core = await loadQuizCore()
const REPO = findRepoRoot()

process.env.SOKO_DSH_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-card-state-home-'))

const PROOF_ID = 'set-theory/I.11/unit32-pointwise/isSup_pointwise'
const OTHER_PROOF = 'set-theory/I.1/unit104-classical/not_forall_imp_exists'
/* The 7 accepted steps of the real live proof (from test/proof-next.test.mjs). */
const BODY = [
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
  "intro a'\nintro hy",
  "have hle : r a' (h a) := And.left (hh a) a' hy",
  'cases hy',
  "apply @Eq.subst β (fun (x : β) => r x (c a)) (w a) a' (And.right h)",
  'unfold UpperBound at hc',
  'have hwc : PointwiseLe α β r w c := hc w (And.left h)',
  "have hwc' : ∀ (a : α), r (w a) (c a) := hwc",
]
const B4 = BODY.slice(0, 4)
const B7 = BODY.slice(0, 7)

const text = (value) => [{ type: 'text', text: value }]
const systemMsg = (value = 'sokonanoda-dsh/card-state-test') => ({ role: 'system', content: text(value) })
const userMsg = (value) => ({ role: 'user', content: text(value) })
const assistantMsg = (value) => ({ role: 'assistant', content: text(value) })

function fenceCard(replyText) {
  const match = /```learn-card\n([\s\S]*?)\n```/.exec(String(replyText))
  assert.ok(match !== null, 'reply must contain one learn-card fence: ' + String(replyText).slice(0, 240))
  return JSON.parse(match[1])
}

function seedState(stateFile, extra = {}) {
  fs.mkdirSync(path.dirname(stateFile), { recursive: true })
  fs.writeFileSync(stateFile, JSON.stringify(Object.assign({
    issued_qid: null,
    issued_at: null,
    issued_code: null,
    history: [],
    flow: { served: 0, lastExercise: 0 },
    issued_proof: PROOF_ID,
    proof_body: B7.slice(),
    proof_done: {},
    proof_stage: { [PROOF_ID]: B7.length },
    proof_skipped: [],
    last_card: 'proof',
    last_proof_close: null,
    last_decision: null,
  }, extra)))
}

function liveAt(body, { issued = PROOF_ID, future = undefined, done = {}, lastClose = null, skipped = [] } = {}) {
  return {
    issued_proof: issued,
    proof_body: body.slice(),
    proof_done: done,
    proof_stage: { [issued]: body.length },
    proof_skipped: skipped,
    issued_qid: null,
    issued_at: null,
    history: [],
    last_card: 'proof',
    last_proof_close: lastClose,
    proof_last_reject: null,
    proof_pending_suggestion: null,
    ...(future !== undefined ? { proof_future: future } : {}),
  }
}

async function startService(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-card-state-test-'))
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
  const writeState = (value) => fs.writeFileSync(stateFile, JSON.stringify(value))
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
        messages: toProxyMessages({ sessionId: 'card-state-test', messages: history }, core),
        proofRoute: { provider: 'test-provider', model: 'test-model', reasoningEffort: 'max' },
        proofSessionId: 'card-state-test',
      }),
    })).json()
    const reply = composeReplyText(payload)
    history.push(assistantMsg(reply))
    return { reply, payload, card: fenceCard(reply), meta: payload.quiz_meta || null }
  }
  return { service, stateFile, readState, writeState, send, translatorCalls: () => translatorCalls, dir }
}

/* ============================================================ old-card submit */

test('#364 old-card submit: stage-4 card while state is at 7 → rewinds to 4, applies → 5; displaces 5–7 into proof_future', async (t) => {
  const branch = await startService(t)
  const { stateFile, readState, writeState, send, translatorCalls } = branch
  seedState(stateFile, liveAt(B4))
  /* The stage-4 card in chat (as if rendered when the learner was at stage 4). */
  const back = await send('回到证明')
  assert.equal(back.card.kind, 'goal')
  assert.equal(back.card.payload.stage, 4)
  assert.deepEqual(back.card.payload.tactics, B4)
  const tok4 = proofStateToken(PROOF_ID, 4, B4)
  assert.equal(back.card.payload.future, undefined, 'no future branch yet')

  /* The learner advanced to stage 7 (three more accepted steps). */
  writeState(liveAt(B7))
  const before = readState()

  /* Submit a step on the OLD stage-4 card: `intro a` is valid at stage 4. */
  const oldSubmit = await send('> ' + PROOF_ID + ' · 提交这一步 @' + tok4 + '\nintro a')
  assert.equal(oldSubmit.card.kind, 'goal')
  assert.equal(oldSubmit.card.payload.status, 'open')
  assert.equal(oldSubmit.card.payload.stage, 5, 'old card submit must land at 4+1=5, not 8')
  assert.deepEqual(oldSubmit.card.payload.tactics, B4.concat(['intro a']))
  const note = String(oldSubmit.card.payload.note)
  assert.ok(note.startsWith('已回到第 4 步（旧卡）继续；'), 'old-card note must lead with the rebase: ' + note)
  assert.ok(note.includes('原第 5–7 步（共 3 步）已保留为可恢复的后续分支（第 7 步）'), note)
  assert.deepEqual(oldSubmit.card.payload.future, { stage: 7, baseStage: 4 })
  /* #364 audit trail on the reply meta (quiz_meta): action-time stages + rebase. */
  assert.equal(oldSubmit.meta.outcome, 'accepted')
  assert.equal(oldSubmit.meta.stage, 5)
  assert.equal(oldSubmit.meta.currentStage, 7, 'currentStage = latest stage when the action arrived')
  assert.equal(oldSubmit.meta.cardStage, 4)
  assert.equal(oldSubmit.meta.stateToken, tok4)
  assert.equal(oldSubmit.meta.rewoundFrom, 7)
  assert.equal(oldSubmit.meta.cardState, 'old')

  /* State: prefix 1–4 untouched, 5th = new step, skipped branch preserved. */
  const after = readState()
  assert.deepEqual(after.proof_body, B4.concat(['intro a']))
  assert.deepEqual(after.proof_body.slice(0, 4), before.proof_body.slice(0, 4), 'first 4 steps unchanged')
  assert.equal(after.issued_proof, PROOF_ID)
  assert.equal((after.proof_stage || {})[PROOF_ID], 5)
  assert.deepEqual(after.proof_future, {
    proofId: PROOF_ID, baseStage: 4, stage: 7, body: B7, at: after.proof_future.at,
  })
  assert.equal(after.proof_last_reject, null, 'accepted old-card step leaves no reject')
  assert.equal(after.proof_last_reject, null)
  assert.deepEqual(after.history, [], 'history is not written by a step')
  assert.deepEqual(after.proof_done, {})
  assert.equal(translatorCalls(), 0, 'explicit tactic literal channel: 0 translator calls')

  /* C = S+1: submitting the SAME step as the displaced branch reproduces it exactly;
   * the engine drops `proof_future` as sameBody ⇒ note must say 已回退（未保留） and
   * no `future` is reported (matches docs "直接闭合/把后续清掉 ⇒ 已回退（未保留）"). */
  const B5 = B4.concat(['intro a'])
  seedState(stateFile, liveAt(B5))
  const same = await send('> ' + PROOF_ID + ' · 提交这一步 @' + tok4 + '\nintro a')
  assert.equal(same.card.payload.stage, 5)
  assert.deepEqual(same.card.payload.tactics, B5)
  assert.equal(same.card.payload.future, undefined, 'no future reported when the branch is identical')
  const sameNote = String(same.card.payload.note)
  assert.ok(sameNote.startsWith('已回到第 4 步（旧卡）继续；'), sameNote)
  assert.ok(sameNote.includes('原第 5–5 步（共 1 步）已回退（未保留）'), sameNote)
  assert.equal(readState().proof_future, null)
  assert.deepEqual(readState().proof_body, B5)
  assert.equal(same.meta.rewoundFrom, 5)
  assert.equal(same.meta.currentStage, 5)

  /* Same C=S+1 but a DIFFERENT step: the displaced stage-5 branch is genuinely
   * recoverable (same stage, different content) and is reported as 已保留. */
  seedState(stateFile, liveAt(B4.concat(['intro z'])))
  const different = await send('> ' + PROOF_ID + ' · 提交这一步 @' + tok4 + '\nintro a')
  assert.equal(different.card.payload.stage, 5)
  assert.deepEqual(different.card.payload.tactics, B5)
  assert.deepEqual(different.card.payload.future, { stage: 5, baseStage: 4 })
  const diffNote = String(different.card.payload.note)
  assert.ok(diffNote.startsWith('已回到第 4 步（旧卡）继续；'), diffNote)
  assert.ok(diffNote.includes('原第 5–5 步（共 1 步）已保留为可恢复的后续分支（第 5 步）'), diffNote)
  assert.deepEqual(readState().proof_future, {
    proofId: PROOF_ID, baseStage: 4, stage: 5, body: B4.concat(['intro z']), at: readState().proof_future.at,
  })
  assert.deepEqual(readState().proof_body, B5)
})

test('#364 future card submit: no write, explains + offers restore; restore swaps branches and toggles back', async (t) => {
  const branch = await startService(t)
  const { stateFile, readState, writeState, send } = branch
  const body5 = B4.concat(['intro a'])
  const futureBranch = { proofId: PROOF_ID, baseStage: 4, stage: 7, body: B7, at: 't' }
  seedState(stateFile, liveAt(body5, { future: futureBranch }))
  const tok7 = proofStateToken(PROOF_ID, 7, B7)
  const tok5 = proofStateToken(PROOF_ID, 5, body5)

  /* Old stage-7 card's submit: it is a preserved future branch ⇒ prompt, never jump to 8. */
  const futSubmit = await send('> ' + PROOF_ID + ' · 提交这一步 @' + tok7 + '\nintro c')
  assert.equal(futSubmit.card.payload.stage, 5, 'stays on the current branch')
  assert.equal(futSubmit.meta.cardState, 'future')
  assert.equal(futSubmit.meta.currentStage, 5)
  assert.equal(futSubmit.meta.cardStage, 7)
  assert.equal(futSubmit.meta.outcome, 'note')
  assert.equal(futSubmit.meta.rewoundFrom, undefined, 'no rebase happened')
  const futNote = String(futSubmit.card.payload.note)
  assert.ok(futNote.includes('保留的第 7 步后续分支'), futNote)
  assert.ok(futNote.includes('没有直接跳到第 7 步'), futNote)
  assert.ok(futNote.includes('恢复第 7 步'), futNote)
  assert.equal(futSubmit.card.payload.draft, 'intro c', 'typed step is preserved in the input')
  assert.deepEqual(futSubmit.card.payload.future, { stage: 7, baseStage: 4 })
  assert.deepEqual(readState().proof_body, body5, 'future-card submit must not write')
  assert.equal(readState().proof_future.stage, 7)

  /* Future card `撤销闭合`: no close record ⇒ friendly note on the current card, no write. */
  const futReopen = await send('> ' + PROOF_ID + ' · 撤销闭合 @' + tok7)
  assert.equal(futReopen.card.payload.stage, 5)
  assert.equal(futReopen.meta.cardState, 'future')
  const futReopenNote = String(futReopen.card.payload.note)
  assert.ok(futReopenNote.includes('没有可撤销的闭合记录'), futReopenNote)
  assert.ok(futReopenNote.includes('保留的第 7 步后续分支'), futReopenNote)
  assert.deepEqual(futReopen.card.payload.future, { stage: 7, baseStage: 4 })
  assert.deepEqual(readState().proof_body, body5, 'future-card 撤销闭合 must not write')

  /* Restore → stage 7 (old branch), current 5-step branch preserved as the new future. */
  const restored = await send('> ' + PROOF_ID + ' · 恢复后续 @' + tok5)
  assert.equal(restored.card.payload.status, 'open')
  assert.equal(restored.card.payload.stage, 7)
  assert.deepEqual(restored.card.payload.tactics, B7)
  assert.ok(String(restored.card.payload.note).startsWith('已恢复保留的第 7 步后续分支'), restored.card.payload.note)
  assert.deepEqual(restored.card.payload.future, { stage: 5, baseStage: 4 })
  assert.equal(restored.meta.source, 'restore-future')
  assert.equal(restored.meta.restored, true)
  assert.equal(restored.meta.fromStage, 5)
  assert.equal(restored.meta.futureStage, 5)
  assert.equal(restored.meta.cardState, 'current')
  const afterRestore = readState()
  assert.deepEqual(afterRestore.proof_body, B7)
  assert.deepEqual(afterRestore.proof_future.body, body5)
  assert.equal(afterRestore.proof_future.baseStage, 4)
  assert.equal(afterRestore.proof_future.stage, 5)
  assert.equal((afterRestore.proof_stage || {})[PROOF_ID], 7)

  /* Token of the old stage-7 card is current again. The stage-5 token happens to be
   * an exact prefix of the restored branch (`intro a` was the original step 5), so
   * resolving it yields `old` (rebasing there is still correct); the restore button
   * on the returned card sends the current stage-7 token. */
  assert.equal(resolveCardState(afterRestore, { proofId: PROOF_ID, stage: 7, hash: tok7.split('#')[1] }).mode, 'current')
  assert.equal(resolveCardState(afterRestore, { proofId: PROOF_ID, stage: 5, hash: tok5.split('#')[1] }).mode, 'old')

  /* Toggle back: the restored card's restore button sends its own (stage-7) token. */
  const back = await send('> ' + PROOF_ID + ' · 恢复后续 @' + tok7)
  assert.equal(back.card.payload.stage, 5)
  const afterBack = readState()
  assert.deepEqual(afterBack.proof_body, body5)
  assert.deepEqual(afterBack.proof_future.body, B7)
  assert.equal(afterBack.proof_future.stage, 7)
})

test('#364 stale fingerprints never write: rewritten prefix and unsaved future branch', async (t) => {
  const branch = await startService(t)
  const { stateFile, readState, writeState, send } = branch

  /* Rewritten prefix: the stage-5 card's step 5 content no longer matches the live branch. */
  const rewrittenLive = B4.concat(['different step'])
  seedState(stateFile, liveAt(rewrittenLive))
  const oldTok5 = proofStateToken(PROOF_ID, 5, B4.concat(['intro a']))
  const stale1 = await send('> ' + PROOF_ID + ' · 提交这一步 @' + oldTok5 + '\nintro c')
  assert.equal(stale1.meta.cardState, 'stale')
  assert.equal(stale1.meta.reason, 'rewritten')
  assert.equal(stale1.meta.outcome, 'note')
  assert.equal(stale1.meta.cardStage, 5)
  assert.equal(stale1.meta.currentStage, 5)
  assert.equal(stale1.card.payload.stage, 5, 'returns the current card')
  assert.deepEqual(stale1.card.payload.tactics, rewrittenLive)
  const note1 = String(stale1.card.payload.note)
  assert.ok(note1.includes('已经过期') && note1.includes('已被改写'), note1)
  assert.equal(stale1.card.payload.draft, 'intro c')
  assert.deepEqual(readState().proof_body, rewrittenLive, 'stale submit must not write')
  assert.equal(readState().proof_last_reject, null)

  /* Future-unsaved: an old stage-6 card exists, but only stage 7 is preserved. */
  const body5 = B4.concat(['intro a'])
  seedState(stateFile, liveAt(body5, { future: { proofId: PROOF_ID, baseStage: 4, stage: 7, body: B7, at: 't' } }))
  const oldTok6 = proofStateToken(PROOF_ID, 6, B7.slice(0, 6))
  const stale2 = await send('> ' + PROOF_ID + ' · 提交这一步 @' + oldTok6 + '\nintro c')
  assert.equal(stale2.meta.cardState, 'stale')
  assert.equal(stale2.meta.reason, 'future-unsaved')
  assert.equal(stale2.meta.outcome, 'note')
  assert.equal(stale2.meta.cardStage, 6)
  assert.equal(stale2.meta.currentStage, 5)
  assert.equal(stale2.card.payload.stage, 5)
  assert.ok(String(stale2.card.payload.note).includes('没有保留'), stale2.card.payload.note)
  assert.equal(stale2.card.payload.draft, 'intro c')
  assert.deepEqual(readState().proof_body, body5)
})

/* ================================================================ read-only */

test('#364 old-card hint / consult: answered at the card stage (read-only, no state or pending write)', async (t) => {
  const branch = await startService(t)
  const { stateFile, readState, writeState, send } = branch
  seedState(stateFile, liveAt(B7))
  const before = JSON.stringify(readState())
  const tok4 = proofStateToken(PROOF_ID, 4, B4)

  const hint = await send('> ' + PROOF_ID + ' · 提示 @' + tok4)
  assert.equal(hint.card.kind, 'goal')
  assert.equal(hint.card.payload.stage, 4, 'hint is answered for the old card stage, not stage 7')
  assert.deepEqual(hint.card.payload.tactics, B4)
  const hintNote = String(hint.card.payload.note)
  assert.ok(hintNote.includes('按第 4 步旧卡'), hintNote)
  assert.ok(hintNote.includes('当前最新第 7 步'), hintNote)
  assert.ok(hintNote.includes('只读动作不改动进度'), hintNote)
  assert.equal(hint.meta.cardState, 'old')
  assert.equal(hint.meta.cardStage, 4)
  assert.equal(hint.meta.currentStage, 7)
  assert.equal(hint.meta.stage, 4, 'meta.stage is the base stage of the answered hint')
  assert.equal(hint.meta.rewoundFrom, undefined, 'a read-only hint does not rebase')
  assert.equal(JSON.stringify(readState()), before, 'hint on an old card must not touch state')
  assert.equal(readState().proof_future ?? null, null)

  /* Suggestion buttons on the hint card submit against the card's own stage. */
  const suggestion = hint.card.payload.suggestion
  if (suggestion !== null && suggestion !== undefined) {
    assert.ok(typeof suggestion.step === 'string' && suggestion.step !== '')
  }

  const consult = await send('> ' + PROOF_ID + ' · 下一步 @' + tok4)
  assert.equal(consult.card.payload.stage, 4)
  assert.deepEqual(consult.card.payload.tactics, B4)
  assert.ok(String(consult.card.payload.note).includes('按第 4 步旧卡'), consult.card.payload.note)
  assert.equal(consult.meta.cardState, 'old')
  assert.equal(JSON.stringify(readState()), before, 'consult on an old card must not touch state')

  /* Current-card hint is unchanged: stage 7. */
  const curTok = proofStateToken(PROOF_ID, 7, B7)
  const curHint = await send('> ' + PROOF_ID + ' · 提示 @' + curTok)
  assert.equal(curHint.card.payload.stage, 7)
  assert.equal(curHint.meta.cardState, 'current')
  assert.ok(!String(curHint.card.payload.note).includes('旧卡'))
  assert.equal(JSON.stringify(readState()), before, 'current hint stays read-only')

  /* `恢复后续` with no preserved branch: friendly note, no internal command/path leak. */
  const noFuture = await send('> ' + PROOF_ID + ' · 恢复后续 @' + curTok)
  const noFutureNote = String(noFuture.card.payload.note)
  assert.equal(noFuture.card.payload.stage, 7)
  assert.ok(noFutureNote.includes('恢复后续没有执行'), noFutureNote)
  assert.ok(noFutureNote.includes('没有可恢复的保留分支'), noFutureNote)
  assert.equal(/Command failed|python3|engine\.py|\/Users\/|\/tmp\//.test(noFutureNote), false, noFutureNote)
  assert.equal(noFuture.meta.reason, 'restore-failed')
  assert.equal(noFuture.meta.cardState, 'current')
  assert.equal(JSON.stringify(readState()), before, 'failed restore must not touch state')
})

/* ========================================================= old-card rewinds */

test('#364 old-card 撤销一步 / 回到第 N 步 use the card base (4 → 3, 4 → 2), preserving the displaced branch', async (t) => {
  const branch = await startService(t)
  const { stateFile, readState, writeState, send } = branch
  const tok4 = proofStateToken(PROOF_ID, 4, B4)

  seedState(stateFile, liveAt(B7))
  const undo = await send('> ' + PROOF_ID + ' · 撤销一步 @' + tok4)
  assert.equal(undo.card.payload.stage, 3, 'old stage-4 card undo → 3, not 7-1=6')
  assert.deepEqual(undo.card.payload.tactics, B4.slice(0, 3))
  const undoNote = String(undo.card.payload.note)
  assert.ok(undoNote.startsWith('已按第 4 步旧卡回到第 3 步；'), undoNote)
  assert.ok(undoNote.includes('原第 4–7 步（共 4 步）已保留为可恢复的后续分支（第 7 步）'), undoNote)
  assert.deepEqual(undo.card.payload.future, { stage: 7, baseStage: 3 })
  assert.equal(undo.meta.outcome, 'open')
  assert.equal(undo.meta.stage, 3)
  assert.equal(undo.meta.currentStage, 7)
  assert.equal(undo.meta.cardStage, 4)
  assert.equal(undo.meta.rewoundFrom, 7)
  assert.equal(undo.meta.cardState, 'old')
  assert.deepEqual(readState().proof_body, B4.slice(0, 3))
  assert.equal(readState().proof_future.baseStage, 3)
  assert.equal(readState().proof_future.stage, 7)

  seedState(stateFile, liveAt(B7))
  const jump = await send('> ' + PROOF_ID + ' · 回到第 2 步 @' + tok4)
  assert.equal(jump.card.payload.stage, 2)
  assert.deepEqual(jump.card.payload.tactics, B4.slice(0, 2))
  assert.ok(String(jump.card.payload.note).startsWith('已按第 4 步旧卡回到第 2 步；'), jump.card.payload.note)
  assert.equal(jump.meta.rewoundFrom, 7)
  assert.equal(jump.meta.cardStage, 4)
  assert.equal(jump.meta.currentStage, 7)
  assert.deepEqual(readState().proof_body, B4.slice(0, 2))
  assert.deepEqual(readState().proof_future, {
    proofId: PROOF_ID, baseStage: 2, stage: 7, body: B7, at: readState().proof_future.at,
  })

  /* `回到第 9 步` on a stage-4 old card clamps to the card base (4): never jumps ahead. */
  seedState(stateFile, liveAt(B7))
  const clamp = await send('> ' + PROOF_ID + ' · 回到第 9 步 @' + tok4)
  assert.equal(clamp.card.payload.stage, 4)
  assert.equal(clamp.meta.rewoundFrom, 7)
  assert.deepEqual(readState().proof_body, B4)
  assert.equal(readState().proof_future.stage, 7)
  assert.equal(readState().proof_future.baseStage, 4)

  /* Target 0: old stage-4 card `回到第 0 步` → note card at stage 0 + future = old 7-step branch. */
  seedState(stateFile, liveAt(B7))
  const zero = await send('> ' + PROOF_ID + ' · 回到第 0 步 @' + tok4)
  assert.equal(zero.card.kind, 'goal')
  assert.equal(zero.card.payload.stage, 0)
  assert.equal(zero.card.payload.status, 'open', 'rewind-to-0 card is open/ready (chip 还差 N 个目标, not 没落成 tactic)')
  assert.deepEqual(zero.card.payload.tactics, [])
  assert.ok(Array.isArray(zero.card.payload.goals) && zero.card.payload.goals.length > 0)
  assert.ok(String(zero.card.payload.note).startsWith('已按第 4 步旧卡回到第 0 步；'), zero.card.payload.note)
  assert.ok(String(zero.card.payload.note).includes('原第 1–7 步（共 7 步）已保留为可恢复的后续分支（第 7 步）'), zero.card.payload.note)
  assert.deepEqual(zero.card.payload.future, { stage: 7, baseStage: 0 })
  assert.equal(zero.meta.cardState, 'old')
  assert.equal(zero.meta.cardStage, 4)
  assert.equal(zero.meta.currentStage, 7)
  assert.equal(zero.meta.rewoundFrom, 7)
  assert.equal(zero.meta.stage, 0)
  assert.deepEqual(readState().proof_body, [])
  assert.equal(readState().proof_future.stage, 7)
  assert.equal(readState().proof_future.baseStage, 0)

  /* Old stage-0 card (the initial proof card) submit: re-base to 0 → apply → stage 1. */
  seedState(stateFile, liveAt(B7))
  const tok0 = proofStateToken(PROOF_ID, 0, [])
  const first = await send('> ' + PROOF_ID + ' · 提交这一步 @' + tok0 + '\nunfold IsSup')
  assert.equal(first.card.payload.stage, 1)
  assert.deepEqual(first.card.payload.tactics, ['unfold IsSup'])
  assert.ok(String(first.card.payload.note).startsWith('已回到第 0 步（旧卡）继续；'), first.card.payload.note)
  assert.ok(String(first.card.payload.note).includes('原第 1–7 步（共 7 步）已保留为可恢复的后续分支（第 7 步）'), first.card.payload.note)
  assert.deepEqual(first.card.payload.future, { stage: 7, baseStage: 0 })
  assert.deepEqual(readState().proof_body, ['unfold IsSup'])
  assert.equal(readState().proof_future.stage, 7)
  assert.equal(readState().proof_future.baseStage, 0)
  assert.equal(first.meta.cardState, 'old')
  assert.equal(first.meta.cardStage, 0)
  assert.equal(first.meta.currentStage, 7)
  assert.equal(first.meta.rewoundFrom, 7)
  assert.equal(first.meta.stage, 1)
})

/* ============================================ legacy / other proof / closed */

test('#364 legacy hand-typed tag (no state): still applies at the current stage with a visible notice', async (t) => {
  const branch = await startService(t)
  const { stateFile, readState, send } = branch
  seedState(stateFile, liveAt(B7))
  const typed = await send('> ' + PROOF_ID + ' · 提交这一步\nintro c')
  const card = typed.card
  assert.equal(card.payload.stage, 8, 'legacy tag applies on the current stage 7 → 8')
  assert.deepEqual(readState().proof_body, B7.concat(['intro c']))
  assert.equal(readState().proof_future, null, 'legacy tag never creates a future branch')
  assert.ok(String(card.payload.stateNotice).includes('未带卡片 state，已按当前第 7 步处理'), card.payload.stateNotice)
  assert.equal(typed.meta.cardState, 'legacy', 'no-suffix tag is audited as legacy')
  assert.equal(typed.meta.currentStage, 7)
  assert.equal(typed.meta.cardStage, undefined, 'no cardStage for a no-suffix tag')
  assert.equal(typed.meta.stateToken, undefined)
  assert.equal(typed.meta.rewoundFrom, undefined)
})

test('#364 old card of ANOTHER proof: no switch, no write, explains + returns the current card', async (t) => {
  const branch = await startService(t)
  const { stateFile, readState, send } = branch
  seedState(stateFile, liveAt(B7))
  const before = JSON.stringify(readState())
  const otherTok = proofStateToken(OTHER_PROOF, 1, ['x'])
  const reply = await send('> ' + OTHER_PROOF + ' · 提交这一步 @' + otherTok + '\nx')
  assert.equal(reply.meta.cardState, 'stale')
  assert.equal(reply.meta.cardStage, 1)
  assert.equal(reply.meta.currentStage, 7)
  assert.equal(reply.card.kind, 'goal')
  assert.equal(reply.card.payload.problem, PROOF_ID, 'reply shows the current proof card')
  assert.equal(reply.card.payload.stage, 7)
  assert.deepEqual(reply.card.payload.tactics, B7)
  assert.ok(String(reply.card.payload.note).includes('属于另一道证明'), reply.card.payload.note)
  assert.equal(reply.card.payload.draft, 'x')
  assert.equal(JSON.stringify(readState()), before, 'old card of another proof must not write')

  /* Legacy no-suffix `> <old-proof> · 回到证明` while another proof is live: shows the
   * live proof read-only with a lead note (never "no proof in flight"). */
  const lease = await send('> ' + OTHER_PROOF + ' · 回到证明')
  assert.equal(lease.card.payload.problem, PROOF_ID, 'shows the actually-live proof')
  assert.equal(lease.card.payload.stage, 7)
  assert.equal(lease.card.payload.status, 'open')
  assert.ok(String(lease.card.payload.note).includes('属于另一道证明'), lease.card.payload.note)
  assert.ok(String(lease.card.payload.note).includes('已回到当前证明（第 7 步）'), lease.card.payload.note)
  assert.equal(lease.meta.cardState, 'legacy')
  assert.equal(lease.meta.currentStage, 7)
  assert.equal(lease.meta.cardStage, undefined)
  assert.ok(String(lease.card.payload.stateNotice).includes('没有指定旧卡状态'), lease.card.payload.stateNotice)
  assert.equal(JSON.stringify(readState()), before, 'legacy 回到证明 is read-only')

  /* Legacy stale submit on another proof: no write; neutral stateNotice does not claim
   * it applied on the current stage (the note says nothing was applied). */
  const legStale = await send('> ' + OTHER_PROOF + ' · 提交这一步\nx')
  assert.equal(legStale.card.payload.problem, PROOF_ID)
  assert.equal(legStale.meta.cardState, 'legacy')
  assert.ok(String(legStale.card.payload.note).includes('没有改动当前状态'), legStale.card.payload.note)
  assert.ok(String(legStale.card.payload.stateNotice).includes('没有指定旧卡状态'), legStale.card.payload.stateNotice)
  assert.equal(String(legStale.card.payload.stateNotice).includes('已按当前第'), false)
  assert.equal(JSON.stringify(readState()), before, 'legacy stale submit must not write')

  /* Closed-card `撤销闭合` when the close record is already gone but the live branch's
   * prefix still matches the old closed card: old-card path ⇒ friendly note, never 502
   * and never a leaked `Command failed: python3 …` path. */
  const staleCloseTok = proofStateToken(PROOF_ID, 5, B7.slice(0, 5))
  const lateReopen = await send('> ' + PROOF_ID + ' · 撤销闭合 @' + staleCloseTok)
  assert.equal(lateReopen.meta.cardState, 'old')
  assert.equal(lateReopen.meta.cardStage, 5)
  assert.equal(lateReopen.meta.currentStage, 7)
  assert.equal(lateReopen.card.payload.stage, 7)
  const lateNote = String(lateReopen.card.payload.note)
  assert.ok(lateNote.includes('没有可撤销的闭合记录'), lateNote)
  assert.ok(lateNote.includes('旧卡'), lateNote)
  assert.equal(/Command failed|python3|engine\.py|\/Users\/|\/tmp\//.test(lateNote), false, lateNote)
  assert.equal(JSON.stringify(readState()), before, 'no-record reopen must not write')

  /* Legacy `> <older done proof> · 回到证明` while ANOTHER proof is the closed current
   * one: show that closed card + lead note (never "no proof in flight"). */
  seedState(stateFile, {
    issued_proof: null,
    proof_body: [],
    proof_done: { [PROOF_ID]: true, [OTHER_PROOF]: true },
    proof_stage: { [PROOF_ID]: 7, [OTHER_PROOF]: 5 },
    proof_skipped: [],
    last_card: 'proof',
    last_proof_close: { proofId: OTHER_PROOF, body: ['a', 'b', 'c', 'd', 'e'], stage: 5, at: 't' },
    history: [],
  })
  const beforeClosed = JSON.stringify(readState())
  const closeResume = await send('> ' + PROOF_ID + ' · 回到证明')
  assert.equal(closeResume.card.kind, 'goal')
  assert.equal(closeResume.card.payload.problem, OTHER_PROOF, 'shows the currently closed proof')
  assert.equal(closeResume.card.payload.status, 'closed')
  assert.equal(closeResume.card.payload.stage, 5)
  const closeResumeNote = String(closeResume.card.payload.note)
  assert.ok(closeResumeNote.includes('属于另一道证明'), closeResumeNote)
  assert.ok(closeResumeNote.includes('当前已闭合另一道证明'), closeResumeNote)
  assert.equal(closeResumeNote.includes('没有进行中的证明题'), false)
  assert.equal(closeResume.meta.cardState, 'legacy')
  assert.equal(closeResume.meta.currentStage, 5)
  assert.equal(JSON.stringify(readState()), beforeClosed, 'legacy 回到证明 is read-only')

  /* R1: an old closed-card token matches the live branch again (reopen → re-progress
   * to the same stage/body) ⇒ resolves `current`; `撤销闭合` must return the current
   * stage-5 card + note (NOT a detached s=0 note card), so the next submit continues
   * 5→6 instead of silently rebasing to 0. */
  const B5 = B4.concat(['intro a'])
  seedState(stateFile, liveAt(B5))
  const b5Tok = proofStateToken(PROOF_ID, 5, B5)
  const beforeR1 = JSON.stringify(readState())
  const curReopen = await send('> ' + PROOF_ID + ' · 撤销闭合 @' + b5Tok)
  assert.equal(curReopen.meta.cardState, 'current')
  assert.equal(curReopen.meta.currentStage, 5)
  assert.equal(curReopen.card.payload.stage, 5, 'current card, not a stage-0 note card')
  assert.equal(curReopen.card.payload.status, 'open')
  assert.deepEqual(curReopen.card.payload.tactics, B5)
  assert.ok(String(curReopen.card.payload.note).includes('没有可撤销的闭合记录'), curReopen.card.payload.note)
  assert.equal(JSON.stringify(readState()), beforeR1, 'no-record reopen must not write')

  /* Legacy hand-typed `> P · 撤销闭合` on the live card: same current card + legacy
   * notice that now agrees with the card's own stage/token. */
  const legReopen = await send('> ' + PROOF_ID + ' · 撤销闭合')
  assert.equal(legReopen.card.payload.stage, 5)
  assert.equal(legReopen.card.payload.status, 'open')
  assert.equal(legReopen.meta.cardState, 'legacy')
  assert.equal(legReopen.meta.currentStage, 5)
  assert.ok(String(legReopen.card.payload.stateNotice).includes('未带卡片 state，已按当前第 5 步处理'), legReopen.card.payload.stateNotice)
  assert.ok(String(legReopen.card.payload.note).includes('没有可撤销的闭合记录'), legReopen.card.payload.note)
  assert.equal(JSON.stringify(readState()), beforeR1, 'legacy no-record reopen must not write')

  /* Next submit from that current card's token continues at the current stage 5→6. */
  const cont = await send('> ' + PROOF_ID + ' · 提交这一步 @' + b5Tok + '\n' + B7[5])
  assert.equal(cont.card.payload.stage, 6, 'next submit continues at the current stage')
  assert.deepEqual(readState().proof_body, B5.concat([B7[5]]))
  assert.equal(readState().proof_future ?? null, null)
})

test('#364 closed card 撤销闭合 while another proof is live: no write; closed card of another proof is stale', async (t) => {
  const branch = await startService(t)
  const { stateFile, readState, send } = branch
  const closedBody = B7.slice(0, 5)
  const closedState = liveAt(['q1', 'q2'], {
    issued: OTHER_PROOF,
    done: { [PROOF_ID]: true },
    lastClose: { proofId: PROOF_ID, body: closedBody, stage: 5, at: 't' },
  })
  seedState(stateFile, closedState)
  const before = JSON.stringify(readState())
  const closedTok = proofStateToken(PROOF_ID, 5, closedBody)

  const reopen = await send('> ' + PROOF_ID + ' · 撤销闭合 @' + closedTok)
  assert.equal(reopen.meta.cardState, 'closed')
  assert.equal(reopen.meta.currentStage, 2)
  assert.equal(reopen.card.payload.problem, OTHER_PROOF, 'reply shows the live other proof card')
  assert.equal(reopen.card.payload.stage, 2)
  assert.ok(String(reopen.card.payload.note).includes('当前正在做另一道证明'), reopen.card.payload.note)
  assert.equal(JSON.stringify(readState()), before, 'old closed card must not clobber the live proof')

  /* Controlled reopen (no other live proof): closed card token reopens at closed-1. */
  seedState(stateFile, {
    issued_proof: null,
    proof_body: [],
    proof_done: { [PROOF_ID]: true },
    proof_stage: { [PROOF_ID]: 5 },
    proof_skipped: [],
    last_card: 'proof',
    last_proof_close: { proofId: PROOF_ID, body: closedBody, stage: 5, at: 't' },
    history: [{ qid: PROOF_ID, kind: 'proof', stage: 5, solved: true, at: 't', decision: 'mark-proof' }],
  })
  const reopened = await send('> ' + PROOF_ID + ' · 撤销闭合 @' + closedTok)
  assert.equal(reopened.card.payload.status, 'open')
  assert.equal(reopened.card.payload.stage, 4)
  assert.deepEqual(reopened.card.payload.tactics, closedBody.slice(0, 4))
  assert.equal(reopened.meta.cardState, 'closed')
  assert.equal(reopened.meta.currentStage, 5)
  assert.equal(reopened.meta.cardStage, 5)
  assert.equal(reopened.meta.rewoundFrom, undefined)
  const after = readState()
  assert.equal(after.issued_proof, PROOF_ID)
  assert.deepEqual(after.proof_body, closedBody.slice(0, 4))
  assert.equal(after.proof_done[PROOF_ID], undefined)
  assert.equal(after.last_proof_close, null)
  assert.deepEqual(after.history, [], 'reopen rolls back the solved mark-proof history entry')

  /* The old closed card (stage 5 token) is stale after reopen: the branch at
   * stage 5 was not preserved, so it must not reopen / write anything. */
  const reopenedState = readState()
  const stale = await send('> ' + PROOF_ID + ' · 撤销闭合 @' + closedTok)
  assert.equal(stale.meta.cardState, 'stale')
  assert.equal(stale.meta.reason, 'future-unsaved')
  assert.equal(stale.meta.currentStage, 4)
  assert.equal(stale.card.payload.stage, 4)
  assert.deepEqual(readState().proof_body, reopenedState.proof_body)
  assert.equal(readState().last_proof_close, null)
})

test('#364 old-card 换题: skips the live proof (same proof), old card of another proof does not touch the live one', async (t) => {
  const branch = await startService(t)
  const { stateFile, readState, send } = branch
  seedState(stateFile, liveAt(B7))
  const tok4 = proofStateToken(PROOF_ID, 4, B4)
  const swapped = await send('> ' + PROOF_ID + ' · 换题 @' + tok4)
  const after = readState()
  assert.ok((after.proof_skipped || []).includes(PROOF_ID), '换题 on the live proof marks it skipped')
  assert.notEqual(after.issued_proof, PROOF_ID, 'a new proof is issued (never the same id again)')
  assert.equal(after.proof_future, null, 'skipping clears any preserved future branch')
  assert.equal(swapped.meta.cardState, 'old')
  assert.equal(swapped.meta.cardStage, 4)

  /* Old card of another proof while a proof is live: 换题 must not skip the live proof. */
  seedState(stateFile, liveAt(B7))
  const before = JSON.stringify(readState())
  const otherTok = proofStateToken(OTHER_PROOF, 2, ['a', 'b'])
  const blocked = await send('> ' + OTHER_PROOF + ' · 换题 @' + otherTok)
  assert.equal(blocked.meta.cardState, 'stale')
  assert.equal(JSON.stringify(readState()), before, 'old card of another proof must not skip the live proof')
  assert.ok(String(blocked.card.payload.note).includes('属于另一道证明'), blocked.card.payload.note)
})
