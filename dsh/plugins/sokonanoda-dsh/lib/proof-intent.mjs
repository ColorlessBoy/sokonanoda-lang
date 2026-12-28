/**
 * State-aware intent routing for the proof track (#357 A).
 *
 * One pure module shared by BOTH sides of the fast path so the Host gate
 * (`index.js::decideFast`) and the quiz service (`quiz-proxy.mjs::classifyFast`)
 * reach the same decision for the same sentence + engine state:
 *   - the Host decides "intercept locally or hand to the main model";
 *   - the service is authoritative and maps the intent to a `fast` action.
 *
 * Scope: only a closed whitelist of short commands is recognized; everything
 * else returns `kind: 'chat'` (the main model handles free-form questions,
 * comments, code questions, ...). Explicit card tags (`> <id> · …`) are parsed
 * by `proof-flow.mjs` BEFORE this module is consulted, so a tag never becomes a
 * natural-language guess.
 *
 * Invariants:
 *   - no I/O, no React, no globals; `classifyIntent(text, facts)` is total;
 *   - `facts` is derived from the engine state by `factsOfState(state)`, so the
 *     Host and the service read the same truth;
 *   - commands that need a live/closed proof only fire when the state has one
 *     (a command typed in an empty session falls through to `chat`/legacy);
 *   - "ask" intents (下一步 / 还差什么 / 为什么错 ...) are read-only: routing never
 *     writes state.
 */

/** Neutral facts for an absent/unreadable state (old tests, fresh session). */
export function emptyFacts() {
  return {
    proofId: '',
    proofLive: false,
    proofStage: 0,
    proofDone: false,
    lastClosed: null,
    pendingQid: '',
    pendingQidAnswered: false,
    pendingQidSkipped: false,
    issuedCode: '',
    issuedCard: null,
    proofPendingSuggestion: null,
    proofPendingPlan: null,
    lastProofReject: null,
    lastCardWasProof: false,
    lastCardKind: '',
    hasPriorStart: false,
  }
}

/** Keep the bounded ephemeral suggestion record (or null). */
export function sanitizePendingSuggestion(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const suggestion = raw.suggestion
  if (suggestion === null || typeof suggestion !== 'object' || Array.isArray(suggestion)) return null
  const step = typeof suggestion.step === 'string' ? suggestion.step.trim() : ''
  if (step === '') return null
  return {
    proofId: typeof raw.proofId === 'string' ? raw.proofId : '',
    stage: Number.isInteger(raw.stage) && raw.stage >= 0 ? raw.stage : 0,
    suggestion: {
      step,
      why: typeof suggestion.why === 'string' ? suggestion.why : '',
      closes: suggestion.closes === true,
      family: typeof suggestion.family === 'string' ? suggestion.family : '',
      source: 'advisor',
    },
    at: typeof raw.at === 'string' ? raw.at : '',
  }
}

/** Keep the bounded ephemeral last-reject record (or null). */
export function sanitizeLastReject(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const proofId = typeof raw.proofId === 'string' ? raw.proofId : ''
  if (proofId === '') return null
  const diagnostics = Array.isArray(raw.diagnostics)
    ? raw.diagnostics.filter((item) => item !== null && typeof item === 'object' && !Array.isArray(item))
      .slice(0, 3)
      .map((item) => {
        const entry = {
          code: typeof item.code === 'string' ? item.code : '',
          message: typeof item.message === 'string' ? item.message : '',
        }
        if (Number.isInteger(item.step) && item.step >= 0) entry.step = item.step
        if (Number.isInteger(item.line) && item.line >= 0) entry.line = item.line
        if (typeof item.hint === 'string' && item.hint !== '') entry.hint = item.hint
        return entry
      })
    : []
  return {
    proofId,
    stage: Number.isInteger(raw.stage) && raw.stage >= 0 ? raw.stage : 0,
    /* Same bounds as `engine.py::cmd_proof_record_reject` (defence in depth when
     * a state file is hand-edited/legacy). */
    instruction: typeof raw.instruction === 'string' ? raw.instruction.slice(0, 300) : '',
    step: typeof raw.step === 'string' ? raw.step.slice(0, 400) : '',
    diagnostics,
    at: typeof raw.at === 'string' ? raw.at : '',
  }
}

/**
 * Derive the routing facts from one engine state object.
 * Tolerates missing/old/malformed fields (old states have no new keys).
 * @param state - parsed engine state (`quiz/default.json`), or null.
 * @returns facts object consumed by `classifyIntent`.
 */
export function factsOfState(state) {
  const record = state !== null && typeof state === 'object' && !Array.isArray(state) ? state : {}
  const done = record.proof_done !== null && typeof record.proof_done === 'object' && !Array.isArray(record.proof_done)
    ? record.proof_done
    : {}
  const issuedProof = typeof record.issued_proof === 'string' ? record.issued_proof : ''
  const proofLive = issuedProof !== '' && done[issuedProof] !== true
  const body = Array.isArray(record.proof_body)
    ? record.proof_body.filter((item) => typeof item === 'string' && item !== '')
    : []
  const lastClosedRaw = record.last_proof_close !== null && typeof record.last_proof_close === 'object'
    && !Array.isArray(record.last_proof_close) ? record.last_proof_close : null
  const lastClosed = lastClosedRaw !== null && typeof lastClosedRaw.proofId === 'string' && lastClosedRaw.proofId !== ''
    ? {
      proofId: lastClosedRaw.proofId,
      stage: Number.isInteger(lastClosedRaw.stage) && lastClosedRaw.stage >= 0
        ? lastClosedRaw.stage
        : (Array.isArray(lastClosedRaw.body) ? lastClosedRaw.body.length : 0),
    }
    : null
  const pendingQid = typeof record.issued_qid === 'string' ? record.issued_qid : ''
  const history = Array.isArray(record.history) ? record.history : []
  const pendingQidAnswered = pendingQid !== '' && history.some((entry) => entry && typeof entry === 'object' && entry.qid === pendingQid)
  const skipped = Array.isArray(record.skipped) ? record.skipped : []
  const proofId = issuedProof !== '' ? issuedProof : (lastClosed !== null ? lastClosed.proofId : '')
  const lastCardKind = typeof record.last_card === 'string' ? record.last_card : ''
  const lastCardWasProof = lastCardKind !== ''
    ? lastCardKind === 'proof'
    : (proofLive || lastClosed !== null)
  return {
    proofId,
    proofLive,
    proofStage: body.length,
    proofDone: proofId !== '' && done[proofId] === true,
    lastClosed,
    pendingQid,
    pendingQidAnswered,
    pendingQidSkipped: pendingQid !== '' && skipped.includes(pendingQid),
    issuedCode: typeof record.issued_code === 'string' ? record.issued_code : '',
    issuedCard: record.issued_card !== undefined ? record.issued_card : null,
    proofPendingSuggestion: sanitizePendingSuggestion(record.proof_pending_suggestion),
    proofPendingPlan: sanitizePendingPlanFacts(record.proof_pending_plan),
    lastProofReject: sanitizeLastReject(record.proof_last_reject),
    lastCardWasProof,
    lastCardKind,
    hasPriorStart: false,
  }
}

/** Keep the bounded pending cross-goal plan record (or null). */
export function sanitizePendingPlanFacts(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const proofId = typeof raw.proofId === 'string' ? raw.proofId : ''
  const instruction = typeof raw.instruction === 'string' ? raw.instruction.trim() : ''
  if (proofId === '' || instruction === '') return null
  const targetIndex = Number.isInteger(raw.targetIndex) && raw.targetIndex >= 1 ? raw.targetIndex : 2
  const total = Number.isInteger(raw.total) && raw.total >= 1 ? raw.total : targetIndex
  return {
    proofId,
    stage: Number.isInteger(raw.stage) && raw.stage >= 0 ? raw.stage : 0,
    targetIndex,
    total,
    targetGoal: typeof raw.targetGoal === 'string' ? raw.targetGoal.slice(0, 300) : '',
    targetGoalKey: typeof raw.targetGoalKey === 'string' ? raw.targetGoalKey.slice(0, 600) : '',
    instruction: instruction.slice(0, 600),
  }
}

/** Whether a live proof has a pending cross-goal plan (with its target still named). */
export function matchingPendingPlan(facts) {
  const plan = facts !== null && typeof facts === 'object' ? facts.proofPendingPlan : null
  if (plan === null || plan === undefined) return null
  if (facts.proofLive !== true) return null
  if (plan.proofId !== facts.proofId) return null
  return plan
}

/** Whether a live proof has a pending suggestion that matches its current stage. */
export function matchingPendingSuggestion(facts) {
  const p = facts !== null && typeof facts === 'object' ? facts.proofPendingSuggestion : null
  if (p === null || p === undefined) return null
  if (facts.proofLive !== true) return null
  if (p.proofId !== facts.proofId || p.stage !== facts.proofStage) return null
  if (p.suggestion === null || typeof p.suggestion !== 'object') return null
  if (typeof p.suggestion.step !== 'string' || p.suggestion.step.trim() === '') return null
  return p.suggestion
}

/** Whether a live proof has a last-reject record that matches its current stage. */
export function matchingLastReject(facts) {
  const record = facts !== null && typeof facts === 'object' ? facts.lastProofReject : null
  if (record === null || record === undefined) return null
  if (facts.proofLive !== true) return null
  if (record.proofId !== facts.proofId || record.stage !== facts.proofStage) return null
  return record
}

/* ------------------------------------------------------------- normalize */

/**
 * Normalize one short command for matching: NFKC (full-width → ASCII),
 * drop markdown emphasis markers, collapse spaces, strip trailing punctuation.
 * @param text - raw user text.
 * @returns normalized command text ('' for empty).
 */
export function normalizeIntentText(text) {
  return String(text === null || text === undefined ? '' : text)
    .normalize('NFKC')
    .replace(/[`*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[!！。.~～?？,，;；:：、]+$/u, '')
    .trim()
}

/* ---------------------------------------------------------------- rules */

const TAIL_QUESTION_MARK_RE = /[?？]\s*$/

const CONTINUE_RE = /^(?:继续做题|继续练习|继续答题|接着做题|继续做|继续练|继续|开始做题|练几题|出题|next)$/i
const NEXT_CHOICE_RE = /^(?:下一题|下一道(?:题)?)$/
const FORCE_NEXT_CHOICE_RE = /^(?:换一题|换一道(?:题)?|再来一题|再来一道(?:题)?)$/
const EXIT_PROOF_RE = /^(?:退出证明|退出证明题|先做选择题|回去做选择题|做选择题|回选择题|去做选择题)$/
const PROOF_SWAP_RE = /^(?:换一道证明题|换一道证明|换证明题)$/
const SWAP_RE = /^换题$/
const RESUME_PROOF_RE = /^(?:回到证明|继续证明|回到证明题|看证明|回到证明卡|回证明)$/
const PROOF_HINT_RE = /^(?:提示|给点提示|给个提示|看提示|看下提示|提示一下|提示下|来点提示)$/
const CONSULT_NEXT_RE = /^(?:下一步|下一步做什么|下一步写什么|下一步该怎么写|接下来做什么|接下来写什么|接下来怎么做|该怎么走下一步)$/
const CONSULT_CHECK_RE = /^(?:检查|证完了吗|证完了没|证完了没有|还差什么|还差几步|还差多少|完成了吗|做完了吗|已经证完了吗|这样可以吗|这样行吗|能不能收尾)$/
const CONSULT_WHY_RE = /^(?:为什么错|哪里错了|哪错了|为什么不行|为什么被拒|上一步为什么不行|为什么没过|上一步错在哪|错在哪|为什么这一步不行)$/
const REWIND_RE = /^(?:撤销|撤销一步|回到上一步|回退|退回上一步|后退一步|回退一步)$/
const REWIND_STAGE_RE = /^(?:回到第?\s*(\d+)\s*步|回到\s*(\d+)\s*步)$/
const REOPEN_RE = /^(?:撤销闭合|回到闭合前|撤销闭合回到上一步|撤销闭合一步)$/
const RESET_RE = /^(?:回到最初|重来|重新开始|重做这题|从头开始|重新做这题|重来一次)$/
const CONFIRM_RE = /^(?:确认|用这个|按建议来|好[，,]?就它|就它|用这个建议|确认提交|好就这个|用这个吧|就按这个来|按这个来)$/
/* #366: pending cross-goal plan commands (only while a live proof exists). */
const PLAN_EXECUTE_RE = /^(?:执行计划|执行待执行计划|执行那个计划|按计划执行|运行计划|跑计划|把计划执行了)$/
const PLAN_CANCEL_RE = /^(?:取消计划|清除计划|放弃计划|删掉计划|不要这个计划|不要计划了|取消待执行计划)$/

const chat = (reason = 'no-command-match') => ({ kind: 'chat', reason, confidence: 'high' })

/**
 * Classify one natural-language user sentence against the current engine state.
 *
 * Only short whitelisted commands are recognized; free-form questions/comments
 * (including anything that merely contains a command word mid-sentence) return
 * `{kind:'chat'}`. Explicit tags (`> <id> · …`) are never routed here.
 *
 * @param text - raw user text.
 * @param facts - `factsOfState(state)` output (missing fields tolerated).
 * @returns `{kind, action?, proofId?, stage?, reason, confidence}`.
 */
export function classifyIntent(text, facts) {
  const raw = String(text === null || text === undefined ? '' : text)
  const trimmed = raw.trim()
  if (trimmed === '') return chat('empty')
  /* A composer anchor tag is protocol, not natural language: let
   * `parseProofAction` / legacy classifiers handle it (or send it to the model). */
  if (/^>\s*[A-Za-z0-9][A-Za-z0-9._/-]*\s*·\s*/u.test(trimmed)) return chat('tag')
  const f = Object.assign(emptyFacts(), facts !== null && typeof facts === 'object' ? facts : {})
  const t = normalizeIntentText(trimmed)
  if (t === '') return chat('empty')
  const hasProof = f.proofLive === true
  const closed = f.lastClosed !== null && f.lastClosed !== undefined
  const proofId = typeof f.proofId === 'string' ? f.proofId : ''

  /* --- #366: 执行计划 / 取消计划 (live proof, pending plan; read the facts snapshot) */
  if (PLAN_EXECUTE_RE.test(t)) {
    if (hasProof) return { kind: 'plan-execute', proofId, reason: 'plan-execute-command', confidence: 'high' }
    return chat('plan-execute-without-proof')
  }
  if (PLAN_CANCEL_RE.test(t)) {
    if (hasProof) return { kind: 'plan-cancel', proofId, reason: 'plan-cancel-command', confidence: 'high' }
    return chat('plan-cancel-without-proof')
  }

  /* --- 撤销闭合 / 回到闭合前 (closed only; never reopen an older close while another proof is live) */
  if (REOPEN_RE.test(t)) {
    if (!hasProof && closed) {
      return { kind: 'reopen', proofId: proofId || f.lastClosed.proofId, reason: 'reopen-command', confidence: 'high' }
    }
    return chat('reopen-without-close')
  }

  /* --- 回到第 N 步 / 回到 N 步 (open → rewind; closed → reopen to N) */
  const stageMatch = REWIND_STAGE_RE.exec(t)
  if (stageMatch !== null) {
    const stage = Number(stageMatch[1] !== undefined ? stageMatch[1] : stageMatch[2])
    if (!Number.isInteger(stage) || stage < 0) return chat('bad-stage')
    if (hasProof) {
      return { kind: 'rewind', action: 'stage', proofId, stage, reason: 'rewind-stage', confidence: 'high' }
    }
    if (closed) {
      return { kind: 'reopen', proofId: proofId || f.lastClosed.proofId, stage, reason: 'reopen-stage', confidence: 'high' }
    }
    return chat('rewind-without-proof')
  }

  /* --- 撤销 / 撤销一步 / 回到上一步 (open → rewind one; closed → reopen one) */
  if (REWIND_RE.test(t)) {
    if (hasProof) {
      return { kind: 'rewind', action: 'step', proofId, reason: 'rewind-command', confidence: 'high' }
    }
    if (closed) {
      return { kind: 'reopen', proofId: proofId || f.lastClosed.proofId, reason: 'undo-close-command', confidence: 'high' }
    }
    return chat('rewind-without-proof')
  }

  /* --- 回到最初 / 重来 / 重做这题: destructive → confirm card (unless very short body) */
  if (RESET_RE.test(t)) {
    if (hasProof) {
      return { kind: 'reset', action: 'live', proofId, stage: 0, reason: 'reset-command', confidence: 'high' }
    }
    if (closed) {
      return { kind: 'reset', action: 'closed', proofId: proofId || f.lastClosed.proofId, stage: 0, reason: 'reset-closed', confidence: 'high' }
    }
    return chat('reset-without-proof')
  }

  /* --- 确认 / 用这个 / 按建议来: submit the persisted advisor suggestion, else re-consult */
  if (CONFIRM_RE.test(t)) {
    if (!hasProof) return chat('confirm-without-proof')
    const pending = matchingPendingSuggestion(f)
    if (pending !== null) {
      return { kind: 'consult', action: 'confirm', proofId, reason: 'confirm-pending', confidence: 'high', suggestion: pending }
    }
    return { kind: 'consult', action: 'next', proofId, reason: 'confirm-without-pending', confidence: 'normal' }
  }

  /* --- 下一步 / 检查 / 为什么错: read-only consult */
  if (CONSULT_NEXT_RE.test(t)) {
    if (hasProof) return { kind: 'consult', action: 'next', proofId, reason: 'consult-next', confidence: 'high' }
    return chat('consult-next-without-live-proof')
  }
  if (CONSULT_CHECK_RE.test(t)) {
    if (hasProof || closed) {
      return { kind: 'consult', action: 'check', proofId, reason: 'consult-check', confidence: 'high' }
    }
    return chat('consult-without-proof')
  }
  if (CONSULT_WHY_RE.test(t)) {
    if (hasProof) return { kind: 'consult', action: 'why', proofId, reason: 'consult-why', confidence: 'high' }
    return chat('consult-why-without-live-proof')
  }

  /* --- 提示: short hint command → proof-hint while a proof is live (open explain stays with the model) */
  if (PROOF_HINT_RE.test(t)) {
    if (hasProof) return { kind: 'proof-hint', proofId, reason: 'hint-command', confidence: 'high' }
    return chat('hint-without-live-proof')
  }

  /* --- 回到证明 / 继续证明 (live → open card; closed → closed card if a close record exists) */
  if (RESUME_PROOF_RE.test(t)) {
    if (hasProof || closed) {
      return { kind: 'resume-proof', proofId, reason: 'resume-proof', confidence: 'high' }
    }
    return chat('resume-without-proof')
  }

  /* --- 换题 (plain): proof card → proof-swap; otherwise force next choice question */
  if (SWAP_RE.test(t)) {
    if (f.lastCardWasProof === true) {
      return { kind: 'proof-swap', proofId, reason: 'swap-proof-card', confidence: 'high' }
    }
    return { kind: 'force-next-choice', reason: 'swap-choice-card', confidence: 'high' }
  }
  if (PROOF_SWAP_RE.test(t)) {
    return { kind: 'proof-swap', proofId, reason: 'proof-swap-command', confidence: 'high' }
  }

  /* --- 继续做题 etc. (continue the current task: pending choice first, else proof, else next question) */
  if (CONTINUE_RE.test(t)) {
    return { kind: 'continue', reason: 'continue-command', confidence: 'high' }
  }
  /* --- 下一题 / 下一道 (choice track; never advance/skip a pending question; keep in-flight proof) */
  if (NEXT_CHOICE_RE.test(t)) {
    return { kind: 'next-choice', reason: 'next-choice-command', confidence: 'high' }
  }
  /* --- 退出证明 / 先做选择题 (same choice-track semantics as 下一题) */
  if (EXIT_PROOF_RE.test(t)) {
    if (hasProof || closed || f.pendingQid !== '') {
      return { kind: 'exit-proof', reason: 'exit-proof-command', confidence: 'high' }
    }
    return chat('exit-proof-without-proof')
  }
  /* --- 换一题 / 再来一题 (skip the current choice question; keep in-flight proof) */
  if (FORCE_NEXT_CHOICE_RE.test(t)) {
    return { kind: 'force-next-choice', reason: 'force-next-choice-command', confidence: 'high' }
  }

  return chat(TAIL_QUESTION_MARK_RE.test(trimmed) ? 'question-to-model' : 'no-command-match')
}
