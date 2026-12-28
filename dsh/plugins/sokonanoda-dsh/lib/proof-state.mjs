/**
 * Proof card state identity + resolution (#364).
 *
 * Every proof/goal card is rendered at a concrete proof state:
 * `(proofId, stage, tactics)` where `tactics` is the accepted body shown on the
 * card. A card action carries a short state token `s=<stage>#<hash>` in its tag
 * (`> <anchor> · 提交这一步 @s=4#a1b2c3d4`), so the server can tell which card
 * the learner acted on instead of always applying to the latest stage.
 *
 * The hash is FNV-1a 32-bit over the UTF-16 code units of
 * `JSON.stringify([proofId, stage, tactics])`; `client.js` embeds the exact same
 * arithmetic (`proofStateHash`), and both sides are pinned by test vectors.
 *
 * State kinds (all derived from the engine state, no second state machine):
 *  - live:    `issued_proof` set and not in `proof_done`; body = `proof_body`
 *  - closed:  `last_proof_close` snapshot (`{proofId, stage, body}`)
 *  - skipped: a proof id in `proof_skipped` (stage 0, empty body)
 * A card token resolves to:
 *  - `current`: exactly the latest live/closed/skipped state
 *  - `old`:     a prefix of the live body at `stage < current stage` (old card)
 *  - `future`:  the preserved `proof_future` branch at `stage > current stage`
 *  - `stale`:   the fingerprint no longer matches anything (`reason` says why)
 */

/** Normalize a stage value the same way client.js does (non-negative integer or 0). */
function normalizeStage(stage) {
  return Number.isInteger(stage) && stage >= 0 ? stage : 0
}

/** Normalize a tactics array the same way client.js does (strings). */
function normalizeTactics(tactics) {
  return (Array.isArray(tactics) ? tactics : []).map((item) => String(item))
}

/**
 * FNV-1a 32-bit hash (8 lowercase hex chars) of the canonical state tuple.
 * MUST stay byte-identical to `client.js::proofStateHash` (pinned by vectors).
 * @param proofId - proof exercise id (card anchor).
 * @param stage - accepted step count shown on the card.
 * @param tactics - accepted step strings shown on the card.
 * @returns 8 lowercase hex characters.
 */
export function proofStateHash(proofId, stage, tactics) {
  const st = normalizeStage(stage)
  const arr = normalizeTactics(tactics)
  const input = JSON.stringify([String(proofId), st, arr])
  let h = 0x811c9dc5 >>> 0
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** Canonical state token `s=<stage>#<hash>` for one card state. */
export function proofStateToken(proofId, stage, tactics) {
  const st = normalizeStage(stage)
  return 's=' + st + '#' + proofStateHash(proofId, st, tactics)
}

/**
 * Parse a bare state token (`s=4#a1b2c3d4`) or a hash on its own.
 * @param value - token text.
 * @returns `{stage, hash, token}` or null.
 */
export function parseProofStateToken(value) {
  if (typeof value !== 'string') return null
  const match = /^\s*(?:@)?s=(\d+)#([0-9a-f]{8})\s*$/.exec(value)
  if (match === null) return null
  const stage = Number(match[1])
  if (!Number.isInteger(stage) || stage < 0) return null
  return { stage, hash: match[2], token: 's=' + stage + '#' + match[2] }
}

/**
 * Normalize the engine state into the proof-relevant fields. Missing/broken
 * fields read as empty (never throws).
 */
export function proofStateOf(rawState) {
  const state = rawState !== null && typeof rawState === 'object' && !Array.isArray(rawState) ? rawState : {}
  const done = state.proof_done !== null && typeof state.proof_done === 'object' && !Array.isArray(state.proof_done)
    ? state.proof_done : {}
  const issued = typeof state.issued_proof === 'string' ? state.issued_proof : ''
  const live = issued !== '' && done[issued] !== true
  const body = Array.isArray(state.proof_body) ? state.proof_body.map((item) => String(item)) : []
  const rawClose = state.last_proof_close !== null && typeof state.last_proof_close === 'object'
    && !Array.isArray(state.last_proof_close) ? state.last_proof_close : null
  const closed = rawClose !== null && typeof rawClose.proofId === 'string' && rawClose.proofId !== ''
    ? {
      proofId: rawClose.proofId,
      stage: Number.isInteger(rawClose.stage) && rawClose.stage >= 0
        ? rawClose.stage
        : (Array.isArray(rawClose.body) ? rawClose.body.length : 0),
      body: Array.isArray(rawClose.body) ? rawClose.body.map((item) => String(item)) : [],
      ...(Number.isInteger(rawClose.batchStart) && rawClose.batchStart >= 0 ? { batchStart: rawClose.batchStart } : {}),
    }
    : null
  const skipped = Array.isArray(state.proof_skipped)
    ? state.proof_skipped.filter((item) => typeof item === 'string' && item !== '')
    : []
  const rawFuture = state.proof_future !== null && typeof state.proof_future === 'object'
    && !Array.isArray(state.proof_future) ? state.proof_future : null
  const future = rawFuture !== null && typeof rawFuture.proofId === 'string' && rawFuture.proofId !== ''
    && Array.isArray(rawFuture.body)
    ? {
      proofId: rawFuture.proofId,
      baseStage: Number.isInteger(rawFuture.baseStage) && rawFuture.baseStage >= 0 ? rawFuture.baseStage : 0,
      stage: Number.isInteger(rawFuture.stage) && rawFuture.stage >= 0
        ? rawFuture.stage
        : rawFuture.body.length,
      body: rawFuture.body.map((item) => String(item)),
    }
    : null
  const liveState = live ? { proofId: issued, stage: body.length, body } : null
  const currentKind = liveState !== null ? 'live' : (closed !== null ? 'closed' : (skipped.length > 0 ? 'skipped' : 'none'))
  const currentStage = liveState !== null ? liveState.stage : (closed !== null ? closed.stage : 0)
  const currentProofId = liveState !== null ? liveState.proofId : (closed !== null ? closed.proofId : '')
  return { done, issued, live: liveState, closed, skipped, future, currentKind, currentStage, currentProofId }
}

/**
 * Lightweight current-proof view for the Host route / client badge (#364).
 * No content (body text) leaves the Host here — only ids and stages.
 */
export function currentProofView(rawState) {
  const st = proofStateOf(rawState)
  /* Only a usable alternative branch on the live proof shows up here; a leftover
   * `proof_future` on a closed/skipped/diverged state is not restorable. */
  const future = futureInfoOf(rawState)
  return {
    kind: st.currentKind,
    proofId: st.currentProofId,
    stage: st.currentStage,
    closed: st.closed !== null ? { proofId: st.closed.proofId, stage: st.closed.stage } : null,
    skipped: st.skipped.slice(0, 60),
    future: future !== null && st.live !== null
      ? { proofId: st.live.proofId, stage: future.stage, baseStage: future.baseStage }
      : null,
  }
}

/** Prefix-equality helper (the shared trunk of a rebase / preserved branch). */
export function samePrefix(a, b, length) {
  const left = Array.isArray(a) ? a : []
  const right = Array.isArray(b) ? b : []
  const n = Math.max(0, Math.min(Number.isInteger(length) ? length : 0, left.length, right.length))
  for (let i = 0; i < n; i += 1) {
    if (String(left[i]) !== String(right[i])) return false
  }
  return left.length >= n && right.length >= n
}

/**
 * Whether the saved `proof_future` branch is still a valid alternative to the
 * current live branch, and its public card info `{stage, baseStage}`.
 *
 * A preserved branch shares the trunk `[0, baseStage)` with the current body and
 * differs from it somewhere after the trunk (same length with a different step
 * still counts as a distinct branch).
 */
/** Whether `future` is a valid alternative branch of the live proof `cur`. */
function futureUsable(cur, future) {
  if (cur === null || future === null || future === undefined) return false
  if (future.proofId !== cur.proofId) return false
  if (!Number.isInteger(future.baseStage) || future.baseStage < 0) return false
  if (future.baseStage > cur.stage || future.baseStage > future.stage) return false
  if (!samePrefix(cur.body, future.body, future.baseStage)) return false
  const sameBody = cur.stage === future.stage && samePrefix(cur.body, future.body, Math.max(cur.stage, future.stage))
  return !sameBody
}

export function futureInfoOf(rawState) {
  const st = proofStateOf(rawState)
  if (st.live === null || st.future === null) return null
  if (!futureUsable(st.live, st.future)) return null
  return { stage: st.future.stage, baseStage: st.future.baseStage }
}

/**
 * Resolve a card's `(proofId, stage, hash)` against the current engine state.
 *
 * @param rawState - engine state file content (or null).
 * @param card - `{proofId, stage?, hash?}`; `stage`/`hash` absent ⇒ legacy tag
 *   without a state suffix (acts on the current state, never switches proofs).
 * @returns resolution object (see module doc); `mode` is one of
 *   `current | old | future | closed | skipped | stale`; `token` is whether the
 *   card carried a fingerprint; `currentStage`/`currentKind` always describe the
 *   latest engine state for notes and audit fields.
 */
export function resolveCardState(rawState, card) {
  const st = proofStateOf(rawState)
  const proofId = typeof card?.proofId === 'string' ? card.proofId : ''
  const rawStage = card !== null && typeof card === 'object' ? card.stage : undefined
  const rawHash = card !== null && typeof card === 'object' ? card.hash : undefined
  const token = Number.isInteger(rawStage) && typeof rawHash === 'string' && /^[0-9a-f]{8}$/.test(rawHash)
  const cardStage = token ? rawStage : null
  const stateToken = token ? 's=' + rawStage + '#' + rawHash : null
  const liveOther = st.live !== null && st.live.proofId !== proofId
    ? { proofId: st.live.proofId, stage: st.live.stage }
    : null
  const base = {
    token,
    proofId,
    cardStage,
    stateToken,
    currentKind: st.currentKind,
    currentStage: st.currentStage,
    currentProofId: st.currentProofId,
    live: st.live,
    closed: st.closed,
    skipped: st.skipped,
    future: st.future,
    liveOther,
    reason: '',
    mode: 'stale',
    base: null,
  }
  const stale = (reason) => Object.assign(base, { mode: 'stale', reason })
  const matched = (mode, reason, baseState) => Object.assign(base, {
    mode, reason, base: baseState,
    /* Stale-free resolutions always carry the proof/base for the handler. */
  })

  if (!token) {
    /* Legacy / hand-typed tag: acts on the current state only when its anchor is
     * the current proof. It never switches the live proof to another id. */
    if (st.live !== null && st.live.proofId === proofId) {
      return matched('current', 'legacy', { kind: 'live', stage: st.live.stage, body: st.live.body })
    }
    if (st.closed !== null && st.closed.proofId === proofId) {
      return matched('closed', 'legacy', { kind: 'closed', stage: st.closed.stage, body: st.closed.body })
    }
    if (st.live === null && st.skipped.includes(proofId) && proofId !== '') {
      return matched('skipped', 'legacy', { kind: 'skipped', stage: 0, body: [] })
    }
    if (st.live !== null) return stale('other-proof')
    if (st.done[proofId] === true) return stale('closed')
    if (st.skipped.includes(proofId)) return stale('skipped')
    if (st.closed !== null) return stale('other-proof')
    return stale('none')
  }

  const S = cardStage
  const H = rawHash
  /* 1) Live proof with the same id: current, old prefix, or a preserved future branch. */
  if (st.live !== null && st.live.proofId === proofId) {
    const C = st.live.stage
    const B = st.live.body
    if (S <= C) {
      const prefix = B.slice(0, S)
      if (proofStateHash(proofId, S, prefix) === H) {
        if (S === C) return matched('current', '', { kind: 'live', stage: C, body: B })
        return matched('old', '', { kind: 'live', stage: S, body: prefix })
      }
      return stale('rewritten')
    }
    if (st.future !== null && st.future.proofId === proofId && st.future.stage === S
      && futureUsable(st.live, st.future) && proofStateHash(proofId, S, st.future.body) === H) {
      return matched('future', '', { kind: 'live', stage: S, body: st.future.body })
    }
    return stale('future-unsaved')
  }
  /* 2) Closed proof (`last_proof_close` snapshot). */
  if (st.closed !== null && st.closed.proofId === proofId) {
    if (S === st.closed.stage && proofStateHash(proofId, S, st.closed.body) === H) {
      return matched('closed', '', { kind: 'closed', stage: st.closed.stage, body: st.closed.body })
    }
    return stale('closed')
  }
  /* 3) Skipped proof (stage 0, empty body). */
  if (st.live === null && st.skipped.includes(proofId) && S === 0
    && proofStateHash(proofId, 0, []) === H) {
    return matched('skipped', '', { kind: 'skipped', stage: 0, body: [] })
  }
  /* 4) Anything else is stale; pick the most helpful reason for the note. */
  if (st.done[proofId] === true) return stale('closed')
  if (st.skipped.includes(proofId)) return stale('skipped')
  if (st.live !== null) return stale('other-proof')
  if (st.closed !== null) return stale('other-proof')
  return stale('none')
}
