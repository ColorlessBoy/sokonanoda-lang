/**
 * #364 proof card state identity + resolution (pure functions).
 *
 * The token is `s=<stage>#<fnv1a32([proofId, stage, tactics])>`; both client.js
 * and `lib/proof-state.mjs` must produce the same hash (vectors pinned here and
 * in test/client.smoke.cjs). Resolution decides whether a card action targets
 * the current state, an old prefix (rebase), a preserved future branch, a
 * closed/skipped state, or must be rejected as stale.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  currentProofView,
  futureInfoOf,
  parseProofStateToken,
  proofStateHash,
  proofStateOf,
  proofStateToken,
  resolveCardState,
} from '../lib/proof-state.mjs'
import { classifyProofFast, parseProofAction } from '../lib/proof-flow.mjs'

const PID = 'set-theory/I.11/unit32-pointwise/isSup_pointwise'
const PID2 = 'set-theory/I.1/unit104-classical/not_forall_imp_exists'
const B7 = ['s1', 's2', 's3', 's4', 's5', 's6', 's7']
const B5_NEW = ['s1', 's2', 's3', 's4', 'n5']

function liveState({ pid = PID, body = B7, extra = {} } = {}) {
  return {
    issued_proof: pid,
    proof_body: body,
    proof_done: {},
    proof_skipped: [],
    last_proof_close: null,
    proof_stage: { [pid]: body.length },
    ...extra,
  }
}

function tokenOf(pid, stage, tactics) {
  return proofStateToken(pid, stage, tactics)
}

function cardOf(pid, stage, tactics) {
  return { proofId: pid, stage, hash: proofStateHash(pid, stage, tactics) }
}

/* -------------------------------------------------------------- token */

test('#364 state token: exact vectors shared with client.js', () => {
  assert.equal(proofStateHash('set-theory/I.1/unit104-classical/not_forall_imp_exists', 0, []), 'ac0701ed')
  assert.equal(proofStateToken('set-theory/I.1/unit104-classical/not_forall_imp_exists', 0, []), 's=0#ac0701ed')
  assert.equal(
    proofStateHash('set-theory/I.1/unit01-sets-membership/mem_of_subset', 2, ['apply Set.ext', 'intro x']),
    '220b1831')
  assert.equal(
    proofStateToken('set-theory/I.1/unit01-sets-membership/mem_of_subset', 2, ['apply Set.ext', 'intro x']),
    's=2#220b1831')
  assert.equal(
    proofStateToken('set-theory/I.11/unit32-pointwise/isSup_pointwise', 4,
      ['unfold IsSup', 'constructor', 'unfold UpperBound', 'intro f hf\nunfold PointwiseLe']),
    's=4#3b438605')
  /* normalize like the client: non-integer stage → 0; tactics → strings */
  assert.equal(proofStateToken(PID, -3, null), proofStateToken(PID, 0, []))
  assert.equal(proofStateToken(PID, 1, ['a', 'b']), proofStateToken(PID, 1, ['a', 'b']))
  assert.notEqual(proofStateToken(PID, 1, ['a', 'b']), proofStateToken(PID, 1, ['a', 'c']))
  assert.notEqual(proofStateToken(PID, 1, ['a']), proofStateToken(PID2, 1, ['a']))
})

test('parseProofStateToken: bare token forms only', () => {
  assert.deepEqual(parseProofStateToken('s=4#a1b2c3d4'),
    { stage: 4, hash: 'a1b2c3d4', token: 's=4#a1b2c3d4' })
  assert.deepEqual(parseProofStateToken('@s=0#ac0701ed'),
    { stage: 0, hash: 'ac0701ed', token: 's=0#ac0701ed' })
  for (const bad of ['s=4#abc', 's=x#a1b2c3d4', 's=-1#a1b2c3d4', 'x=4#a1b2c3d4', '', null]) {
    assert.equal(parseProofStateToken(bad), null, JSON.stringify(bad))
  }
})

/* ----------------------------------------------------------- parse/classify */

test('#364 parseProofAction/classifyProofFast carry the card state suffix', () => {
  const parsed = parseProofAction('> ' + PID + ' · 提交这一步 @s=4#a1b2c3d4\nintro a')
  assert.equal(parsed.action, 'step')
  assert.equal(parsed.proofId, PID)
  assert.equal(parsed.body, 'intro a')
  assert.equal(parsed.cardStage, 4)
  assert.equal(parsed.stateHash, 'a1b2c3d4')
  assert.equal(parsed.stateToken, 's=4#a1b2c3d4')

  const hint = parseProofAction('> ' + PID + ' · 提示 @s=7#0e4e6104')
  assert.equal(hint.action, 'hint')
  assert.equal(hint.cardStage, 7)
  assert.equal(hint.stateToken, 's=7#0e4e6104')

  /* `回到第 N 步`: stage = explicit target, cardStage = the card's own base. */
  const rewind = parseProofAction('> ' + PID + ' · 回到第 3 步 @s=4#3b438605')
  assert.deepEqual(rewind, {
    action: 'rewind', proofId: PID, body: '', stage: 3,
    cardStage: 4, stateHash: '3b438605', stateToken: 's=4#3b438605',
  })
  const plainRewind = parseProofAction('> ' + PID + ' · 回到第 2 步')
  assert.deepEqual(plainRewind, { action: 'rewind', proofId: PID, body: '', stage: 2 })

  const restore = parseProofAction('> ' + PID + ' · 恢复后续 @s=5#aaaaaaaa')
  assert.equal(restore.action, 'restore-future')
  assert.equal(restore.cardStage, 5)

  const fast = classifyProofFast('quiz-auto', '> ' + PID + ' · 提交这一步 @s=4#3b438605\nintro a')
  assert.equal(fast.type, 'proof-step')
  assert.equal(fast.cardStage, 4)
  assert.equal(fast.stateHash, '3b438605')
  assert.equal(fast.stateToken, 's=4#3b438605')
  assert.equal(classifyProofFast('quiz-auto', '> ' + PID + ' · 恢复后续 @s=4#3b438605').type, 'proof-restore-future')
  /* no suffix ⇒ legacy shape unchanged (no cardStage/stateToken keys) */
  const legacy = classifyProofFast('quiz-auto', '> ' + PID + ' · 提示')
  assert.deepEqual(legacy, { type: 'proof-hint', proofId: PID })
  /* malformed suffix is not an action tag; the turn falls to the model */
  assert.equal(parseProofAction('> ' + PID + ' · 提示 @s=4#xyz'), null)
  /* suffix without the space is not accepted either */
  assert.equal(parseProofAction('> ' + PID + ' · 提示@s=4#a1b2c3d4'), null)
})

/* -------------------------------------------------------------- resolution */

test('#364 resolve: current / old prefix / rewritten hash', () => {
  const state = liveState()
  const cur = resolveCardState(state, cardOf(PID, 7, B7))
  assert.equal(cur.mode, 'current')
  assert.equal(cur.token, true)
  assert.equal(cur.cardStage, 7)
  assert.equal(cur.currentStage, 7)
  assert.deepEqual(cur.base, { kind: 'live', stage: 7, body: B7 })

  const old = resolveCardState(state, cardOf(PID, 4, B7.slice(0, 4)))
  assert.equal(old.mode, 'old')
  assert.equal(old.cardStage, 4)
  assert.equal(old.currentStage, 7)
  assert.deepEqual(old.base, { kind: 'live', stage: 4, body: B7.slice(0, 4) })
  assert.equal(old.stateToken, tokenOf(PID, 4, B7.slice(0, 4)))

  /* same stage but different body content ⇒ expired fingerprint */
  const rewrittenSameStage = resolveCardState(state, cardOf(PID, 7, ['x', 'y']))
  assert.equal(rewrittenSameStage.mode, 'stale')
  assert.equal(rewrittenSameStage.reason, 'rewritten')
  const rewrittenPrefix = resolveCardState(state, cardOf(PID, 4, ['s1', 's2', 's3', 'zzz']))
  assert.equal(rewrittenPrefix.mode, 'stale')
  assert.equal(rewrittenPrefix.reason, 'rewritten')
  /* a plain stage number without a matching whole prefix is not trusted */
  const wrongPrefix = resolveCardState(state, { proofId: PID, stage: 4, hash: 'deadbeef' })
  assert.equal(wrongPrefix.mode, 'stale')
  assert.equal(wrongPrefix.reason, 'rewritten')
})

test('#364 resolve: preserved future branch and future-unsaved', () => {
  const state = liveState({ body: B5_NEW, extra: { proof_future: { proofId: PID, baseStage: 4, stage: 7, body: B7, at: 't' } } })
  const future = resolveCardState(state, cardOf(PID, 7, B7))
  assert.equal(future.mode, 'future')
  assert.equal(future.cardStage, 7)
  assert.equal(future.currentStage, 5)
  assert.deepEqual(future.base, { kind: 'live', stage: 7, body: B7 })
  assert.ok(future.future !== null)

  /* future card hash that does not match the saved snapshot ⇒ future-unsaved */
  const unsaved = resolveCardState(state, cardOf(PID, 9, ['x', 'y']))
  assert.equal(unsaved.mode, 'stale')
  assert.equal(unsaved.reason, 'future-unsaved')
  const stateNoFuture = liveState({ body: B5_NEW })
  const none = resolveCardState(stateNoFuture, cardOf(PID, 7, B7))
  assert.equal(none.mode, 'stale')
  assert.equal(none.reason, 'future-unsaved')

  /* a current-hash card still resolves current while a future branch exists */
  const cur = resolveCardState(state, cardOf(PID, 5, B5_NEW))
  assert.equal(cur.mode, 'current')
})

test('#364 resolve: closed / skipped / other proof / none', () => {
  const closedBody = B7.slice(0, 5)
  const closed = {
    issued_proof: null,
    proof_body: [],
    proof_done: { [PID]: true, [PID2]: true },
    proof_stage: { [PID]: 5, [PID2]: 3 },
    last_proof_close: { proofId: PID, body: closedBody, stage: 5, at: 't' },
    proof_skipped: [],
  }
  const cur = resolveCardState(closed, cardOf(PID, 5, closedBody))
  assert.equal(cur.mode, 'closed')
  assert.equal(cur.currentKind, 'closed')
  assert.equal(cur.currentStage, 5)
  assert.deepEqual(cur.base, { kind: 'closed', stage: 5, body: closedBody })

  /* old open card at the closed stage (same body hash) resolves closed, never live */
  const openAtClosed = resolveCardState(closed, cardOf(PID, 5, closedBody))
  assert.equal(openAtClosed.mode, 'closed')
  /* closed card from another proof / closed snapshot overwritten ⇒ stale closed */
  const otherClosed = resolveCardState(closed, cardOf(PID2, 3, ['s1', 's2', 's3']))
  assert.equal(otherClosed.mode, 'stale')
  assert.equal(otherClosed.reason, 'closed')
  const oldOpen = resolveCardState(closed, cardOf(PID, 4, closedBody.slice(0, 4)))
  assert.equal(oldOpen.mode, 'stale')
  assert.equal(oldOpen.reason, 'closed')

  /* skipped state */
  const skipped = {
    issued_proof: null, proof_body: [], proof_done: {},
    last_proof_close: null, proof_skipped: [PID, PID2],
  }
  const sk = resolveCardState(skipped, cardOf(PID, 0, []))
  assert.equal(sk.mode, 'skipped')
  assert.equal(sk.currentKind, 'skipped')
  assert.deepEqual(sk.base, { kind: 'skipped', stage: 0, body: [] })
  const skBad = resolveCardState(skipped, cardOf(PID, 2, ['a', 'b']))
  assert.equal(skBad.mode, 'stale')
  assert.equal(skBad.reason, 'skipped')

  /* live other proof: card belongs to another proof ⇒ stale other-proof */
  const liveOther = resolveCardState(liveState(), cardOf(PID2, 2, ['a', 'b']))
  assert.equal(liveOther.mode, 'stale')
  assert.equal(liveOther.reason, 'other-proof')
  assert.equal(liveOther.liveOther.proofId, PID)
  /* closed card while another live proof runs: resolution is closed + liveOther */
  const closedWithLive = {
    issued_proof: PID2, proof_body: ['q1'], proof_done: { [PID]: true },
    last_proof_close: { proofId: PID, body: closedBody, stage: 5, at: 't' },
  }
  const cwl = resolveCardState(closedWithLive, cardOf(PID, 5, closedBody))
  assert.equal(cwl.mode, 'closed')
  assert.equal(cwl.liveOther.proofId, PID2)
  assert.equal(cwl.liveOther.stage, 1)

  /* empty state */
  assert.equal(resolveCardState(null, cardOf(PID, 0, [])).mode, 'stale')
  assert.equal(resolveCardState(null, cardOf(PID, 0, [])).reason, 'none')
})

test('#364 resolve: legacy (no suffix) acts on the current proof only', () => {
  const state = liveState()
  const legacyCur = resolveCardState(state, { proofId: PID, stage: null, hash: null })
  assert.equal(legacyCur.mode, 'current')
  assert.equal(legacyCur.token, false)
  assert.equal(legacyCur.cardStage, null)
  assert.equal(legacyCur.stateToken, null)
  assert.deepEqual(legacyCur.base, { kind: 'live', stage: 7, body: B7 })

  const legacyOther = resolveCardState(state, { proofId: PID2, stage: null, hash: null })
  assert.equal(legacyOther.mode, 'stale')
  assert.equal(legacyOther.reason, 'other-proof')

  const closed = {
    issued_proof: null, proof_body: [], proof_done: { [PID]: true },
    last_proof_close: { proofId: PID, body: B7.slice(0, 5), stage: 5, at: 't' },
    proof_skipped: [],
  }
  assert.equal(resolveCardState(closed, { proofId: PID }).mode, 'closed')
  /* another proof that was never closed here ⇒ other-proof; a done one ⇒ closed */
  assert.equal(resolveCardState(closed, { proofId: PID2 }).reason, 'other-proof')
  assert.equal(resolveCardState({
    issued_proof: null, proof_body: [], proof_done: { [PID]: true, [PID2]: true },
    last_proof_close: { proofId: PID, body: B7.slice(0, 5), stage: 5, at: 't' },
    proof_skipped: [],
  }, { proofId: PID2 }).reason, 'closed')
  const skipped = { issued_proof: null, proof_body: [], proof_done: {}, last_proof_close: null, proof_skipped: [PID] }
  assert.equal(resolveCardState(skipped, { proofId: PID }).mode, 'skipped')
  assert.equal(resolveCardState(null, { proofId: PID }).reason, 'none')
})

test('#364 futureInfoOf + currentProofView', () => {
  const state = liveState({ body: B5_NEW, extra: { proof_future: { proofId: PID, baseStage: 4, stage: 7, body: B7, at: 't' } } })
  assert.deepEqual(futureInfoOf(state), { stage: 7, baseStage: 4 })
  /* trunk broken (base stage step differs) ⇒ not a valid alternative */
  const broken = liveState({ body: ['s1', 's2', 's3', 'ZZ', 'n5'], extra: { proof_future: { proofId: PID, baseStage: 4, stage: 7, body: B7, at: 't' } } })
  assert.equal(futureInfoOf(broken), null)
  /* identical branch ⇒ nothing to restore */
  const same = liveState({ body: B7, extra: { proof_future: { proofId: PID, baseStage: 4, stage: 7, body: B7, at: 't' } } })
  assert.equal(futureInfoOf(same), null)
  /* future for another proof / closed / skipped ⇒ null */
  assert.equal(futureInfoOf(liveState({ extra: { proof_future: { proofId: PID2, baseStage: 0, stage: 2, body: ['a', 'b'], at: 't' } } })), null)
  assert.equal(futureInfoOf({
    issued_proof: null, proof_body: [], proof_done: { [PID]: true },
    last_proof_close: { proofId: PID, body: B7, stage: 7, at: 't' },
    proof_future: { proofId: PID, baseStage: 4, stage: 7, body: B7, at: 't' },
  }), null)

  assert.deepEqual(proofStateOf(state).currentKind, 'live')
  const view = currentProofView(state)
  assert.deepEqual(view, {
    kind: 'live', proofId: PID, stage: 5,
    closed: null, skipped: [], future: { proofId: PID, stage: 7, baseStage: 4 },
  })
  const viewClosed = currentProofView({
    issued_proof: null, proof_body: [], proof_done: { [PID]: true },
    last_proof_close: { proofId: PID, body: B7.slice(0, 5), stage: 5, at: 't' },
    proof_skipped: ['x'],
  })
  assert.deepEqual(viewClosed, {
    kind: 'closed', proofId: PID, stage: 5,
    closed: { proofId: PID, stage: 5 }, skipped: ['x'], future: null,
  })
  assert.deepEqual(currentProofView(null), { kind: 'none', proofId: '', stage: 0, closed: null, skipped: [], future: null })
})
