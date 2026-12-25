/**
 * #357 B/C eval corpus — real in-process quiz service + real course engine +
 * real kernel, with a fake translator standing in for the host slow model.
 *
 * Fixture: `test/fixtures/proof-smart/cases.json` (2026-12-24/25 real scenarios:
 * claim auto-close, question never writes, bare exact + suggestion + why + confirm,
 * reopen, partial notes, over-answer, explicit tactic not rewritten, grounded
 * translator prompt, hint fold, resume, closed read-only, reset confirm).
 *
 * Isolation: one temp state directory per run; the seeded `default.json` is
 * rewritten before every case; a single service instance serves all cases (proof
 * flows keep no per-case caches beyond the advisor LRU keyed by proof+body+goals).
 */
import assert from 'node:assert/strict'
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
import { generateCandidates, identifiersOf, rankVerified } from '../lib/proof-advisor.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = findRepoRoot()
process.env.SOKO_DSH_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-proof-smart-home-'))

const FIXTURE = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'proof-smart', 'cases.json'), 'utf8'))
const PROOF_ID = FIXTURE.proofId
const QID = FIXTURE.pendingQid
const CASES = FIXTURE.cases

const core = await loadQuizCore()

/* The 19 accepted steps of the stage-19 `isSup_pointwise` proof (2026-12-25 live state). */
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
  "intro a'\nintro hy",
  "have hle : r a' (h a) := And.left (hh a) a' hy",
  'cases hy',
  "apply @Eq.subst β (fun (x : β) => r x (c a)) (w a) a' (And.right h)",
  'unfold UpperBound at hc',
  'have hwc : PointwiseLe α β r w c := hc w (And.left h)',
  "have hwc' : ∀ (a : α), r (w a) (c a) := hwc",
]
const CLOSING_STEP = "exact hwc' a"

const text = (value) => [{ type: 'text', text: value }]
const systemMsg = () => ({ role: 'system', content: text('sokonanoda-dsh/proof-smart-eval') })
const userMsg = (value) => ({ role: 'user', content: text(value) })
const assistantMsg = (value) => ({ role: 'assistant', content: text(value) })
const cardOf = (replyText) => {
  const match = /```learn-card\n([\s\S]*?)\n```/.exec(String(replyText))
  return match === null ? null : JSON.parse(match[1])
}

let service = null
let dir = ''
let stateFile = ''
let translatorCalls = 0
let prompts = []
let fakeTranslator = null

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-proof-smart-'))
  stateFile = path.join(dir, 'quiz', 'default.json')
  fs.mkdirSync(path.dirname(stateFile), { recursive: true })
  service = await startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dir, 'quiz'),
    runDir: path.join(dir, 'logs'),
    cardsMode: 'learn',
    orderMode: 'sequential',
    proofTranslator: async (request) => {
      translatorCalls += 1
      prompts.push(JSON.stringify(request && request.messages !== undefined ? request.messages : request))
      const fake = fakeTranslator
      if (fake !== null && typeof fake === 'object' && typeof fake.step === 'string') {
        return JSON.stringify({ step: fake.step, note: typeof fake.note === 'string' ? fake.note : '' })
      }
      return JSON.stringify({ step: '', note: '' })
    },
  })
})

after(async () => {
  if (service !== null) await service.close()
  if (dir !== '') fs.rmSync(dir, { recursive: true, force: true })
})

function seedState(spec) {
  const stage = Number.isInteger(spec.stage) ? spec.stage : 19
  const closed = spec.closed === true
  const pending = spec.pending === true
  const body = PROOF_BODY.slice(0, stage)
  const closedBody = closed ? [...body, CLOSING_STEP] : null
  const now = '2026-12-25T00:00:00Z'
  const state = {
    session: 'proof-smart-eval',
    issued_qid: pending ? QID : null,
    issued_at: pending ? now : null,
    issued_card: null,
    issued_code: null,
    skipped: [],
    history: closed
      ? [{ qid: PROOF_ID, kind: 'proof', stage: closedBody.length, solved: true, decision: 'mark-proof', at: now }]
      : [],
    issued_proof: closed ? null : PROOF_ID,
    proof_body: closed ? [] : body,
    proof_done: closed ? { [PROOF_ID]: true } : {},
    proof_stage: { [PROOF_ID]: closed ? closedBody.length : body.length },
    proof_skipped: [],
    last_card: 'proof',
    last_proof_close: closed ? { proofId: PROOF_ID, stage: closedBody.length, body: closedBody, at: now } : null,
    proof_last_reject: spec.lastReject !== undefined && spec.lastReject !== null
      ? {
        proofId: PROOF_ID,
        stage,
        instruction: spec.lastReject.instruction,
        step: spec.lastReject.step,
        diagnostics: spec.lastReject.diagnostics,
        at: now,
      }
      : null,
    proof_pending_suggestion: spec.pendingSuggestion !== undefined && spec.pendingSuggestion !== null
      ? { proofId: PROOF_ID, stage, suggestion: spec.pendingSuggestion, at: now }
      : null,
    flow: { served: 0, lastExercise: 0 },
    order_mode: 'sequential',
    calibration: { step: 0, done: true },
    taught: {},
  }
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2))
}

function readState() {
  return JSON.parse(fs.readFileSync(stateFile, 'utf8'))
}

function effectiveBodyLen(state) {
  if (Array.isArray(state.proof_body) && state.proof_body.length > 0) return state.proof_body.length
  if (state.last_proof_close !== null && typeof state.last_proof_close === 'object'
    && Array.isArray(state.last_proof_close.body)) return state.last_proof_close.body.length
  return 0
}

function stateAfterOf(state) {
  return {
    bodyLen: effectiveBodyLen(state),
    closed: state.proof_done !== null && typeof state.proof_done === 'object' && state.proof_done[PROOF_ID] === true,
    historyProofSolved: (Array.isArray(state.history) ? state.history : [])
      .filter((entry) => entry && entry.qid === PROOF_ID && entry.decision === 'mark-proof' && entry.solved === true).length,
    pendingQid: typeof state.issued_qid === 'string' && state.issued_qid !== '' ? state.issued_qid : null,
  }
}

function stepText(step, first) {
  const mode = step.mode !== undefined ? step.mode : (first ? 'step' : 'chat')
  const raw = step.text !== undefined ? String(step.text) : String(step.instruction !== undefined ? step.instruction : '')
  const filled = raw.replace(/\{id\}/g, PROOF_ID)
  if (mode === 'step') {
    const instruction = step.instruction !== undefined ? String(step.instruction) : filled
    return `> ${PROOF_ID} · 提交这一步\n${instruction}`
  }
  if (mode === 'tag') return filled.startsWith('>')
    ? filled
    : `> ${PROOF_ID} · ${filled}`
  return filled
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
      messages: toProxyMessages({ sessionId: 'proof-smart-eval', messages: history }, core),
      proofRoute: { provider: 'test-provider', model: 'test-model', reasoningEffort: 'max' },
      proofSessionId: 'proof-smart-eval',
    }),
  })
  const payload = await response.json()
  const reply = composeReplyText(payload)
  history.push(assistantMsg(reply))
  return { payload, reply, card: cardOf(reply) }
}

function checkExpectation(expect, actual, label) {
  const { card, payload, meta, stateAfter, calls, promptList } = actual
  if (expect.cardKind !== undefined) {
    assert.ok(card !== null, `${label}: expected a learn-card, got reply without one`)
    assert.equal(card.kind, expect.cardKind, `${label}: card kind`)
  }
  const cardPayload = card !== null && card.payload !== null && typeof card.payload === 'object' ? card.payload : {}
  const metaObj = meta !== null && typeof meta === 'object' ? meta : {}
  if (expect.status !== undefined) assert.equal(cardPayload.status, expect.status, `${label}: status`)
  if (expect.stage !== undefined) assert.equal(cardPayload.stage, expect.stage, `${label}: stage`)
  if (expect.source !== undefined) assert.equal(metaObj.source, expect.source, `${label}: meta.source`)
  if (expect.intent !== undefined) assert.equal(metaObj.intent, expect.intent, `${label}: meta.intent`)
  if (expect.closePolicy !== undefined) assert.equal(metaObj.closePolicy, expect.closePolicy, `${label}: meta.closePolicy`)
  if (expect.closeOrigin !== undefined) assert.equal(cardPayload.closeOrigin, expect.closeOrigin, `${label}: payload.closeOrigin`)
  if (expect.literal !== undefined) assert.equal(metaObj.literal === true, expect.literal, `${label}: meta.literal`)
  if (expect.consultKind !== undefined) {
    assert.equal(cardPayload.consult && cardPayload.consult.kind, expect.consultKind, `${label}: payload.consult.kind`)
    assert.equal(metaObj.consultKind, expect.consultKind, `${label}: meta.consultKind`)
  }
  if (expect.hintSuggestionFolded !== undefined) {
    assert.equal(cardPayload.hintSuggestionFolded === true, expect.hintSuggestionFolded, `${label}: hintSuggestionFolded`)
  }
  if (expect.hintsAtLeast !== undefined) {
    assert.ok(Array.isArray(cardPayload.hints) && cardPayload.hints.length >= expect.hintsAtLeast,
      `${label}: hints count (${Array.isArray(cardPayload.hints) ? cardPayload.hints.length : 'none'})`)
  }
  if (expect.reopen !== undefined) assert.equal(cardPayload.reopen, expect.reopen, `${label}: payload.reopen`)
  if (expect.canReopen !== undefined) assert.equal(cardPayload.canReopen, expect.canReopen, `${label}: payload.canReopen`)
  if (expect.suggestion !== undefined) {
    assert.ok(cardPayload.suggestion !== null && typeof cardPayload.suggestion === 'object',
      `${label}: expected payload.suggestion`)
    for (const key of Object.keys(expect.suggestion)) {
      assert.equal(cardPayload.suggestion[key], expect.suggestion[key], `${label}: suggestion.${key}`)
    }
  }
  if (expect.confirmTags !== undefined) {
    const tags = (cardPayload.confirm && Array.isArray(cardPayload.confirm.actions) ? cardPayload.confirm.actions : [])
      .map((item) => item && item.tag)
    assert.deepEqual(tags, expect.confirmTags, `${label}: confirm.actions tags`)
  }
  if (expect.diagnosticsInclude !== undefined) {
    const codes = (Array.isArray(cardPayload.diagnostics) ? cardPayload.diagnostics : []).map((item) => item && item.code)
    for (const code of expect.diagnosticsInclude) {
      assert.ok(codes.includes(code), `${label}: diagnostics must include ${code} (got ${JSON.stringify(codes)})`)
    }
  }
  if (expect.diagnosticsAtLeast !== undefined) {
    assert.ok(Array.isArray(cardPayload.diagnostics) && cardPayload.diagnostics.length >= expect.diagnosticsAtLeast,
      `${label}: diagnostics count`)
  }
  const note = String(cardPayload.note !== undefined ? cardPayload.note : '')
  for (const needle of expect.noteIncludes || []) {
    assert.ok(note.includes(needle), `${label}: note must include ${JSON.stringify(needle)}; note=${JSON.stringify(note)}`)
  }
  for (const needle of expect.noteExcludes || []) {
    assert.ok(!note.includes(needle), `${label}: note must NOT include ${JSON.stringify(needle)}; note=${JSON.stringify(note)}`)
  }
  if (expect.translatorCalls !== undefined) {
    assert.equal(calls, expect.translatorCalls, `${label}: translator calls`)
  }
  for (const needle of expect.promptIncludes || []) {
    assert.ok(promptList.some((item) => item.includes(needle)),
      `${label}: translator prompt must include ${JSON.stringify(needle)}`)
  }
  for (const needle of expect.promptExcludes || []) {
    assert.ok(promptList.every((item) => !item.includes(needle)),
      `${label}: translator prompt must NOT include ${JSON.stringify(needle)}`)
  }
  if (expect.stateAfter !== undefined) {
    for (const key of Object.keys(expect.stateAfter)) {
      assert.deepEqual(stateAfter[key], expect.stateAfter[key], `${label}: stateAfter.${key}`)
    }
  }
}

test('proof-advisor: identifier regex stays stateless after generateCandidates (regression)', () => {
  /* The `/g` identifier regex was once shared with `.test()`: the first candidate
   * generation advanced `lastIndex`, so later `identifiersOf` / `rankVerified` calls
   * silently saw no instruction identifiers → 「用 hwc' 收尾」 missed its named
   * closing candidate (flaky by call order / advisor-cache TTL). */
  const instruction = "用 hwc' 收尾"
  const goals = [{
    goal: 'r (w a) (c a)',
    binders: [{ name: "hwc'", ty: '(a : α) → r (w a) (c a)' }, { name: 'a', ty: 'α' }],
  }]
  assert.deepEqual(identifiersOf(instruction), ["hwc'"])
  const candidates = generateCandidates({ goals, binders: goals[0].binders, body: [], instruction })
  assert.deepEqual(candidates.map((candidate) => candidate.step), ["exact hwc' a", "apply hwc' a"])
  assert.deepEqual(identifiersOf(instruction), ["hwc'"], 'identifiersOf must not be affected by earlier generation')
  const ranked = rankVerified([
    { step: 'exact hwc\' a', closes: true, family: 'pi-exact', mentions: ["hwc'", 'a'] },
    { step: 'apply hwc\' a', closes: true, family: 'pi-apply', mentions: ["hwc'", 'a'] },
  ], instruction)
  assert.deepEqual(ranked.map((candidate) => candidate.step), ["exact hwc' a", "apply hwc' a"],
    'instruction mentions must still win ranking after generation')
})

for (const fixture of CASES) {
  test(`${fixture.id}: ${fixture.title}`, async () => {
    seedState(fixture.state || {})
    translatorCalls = 0
    prompts = []
    fakeTranslator = fixture.fakeTranslator !== undefined ? fixture.fakeTranslator : null
    const history = [systemMsg()]

    /* First turn: the fixture's own `mode`/`instruction` (or `text` for tag cases). */
    const first = fixture.mode === 'tag'
      ? { mode: 'tag', text: fixture.text !== undefined ? fixture.text : fixture.instruction }
      : { mode: fixture.mode || 'step', instruction: fixture.instruction, text: fixture.text }
    const steps = [{ ...first, expect: fixture.expect }, ...(Array.isArray(fixture.then) ? fixture.then : [])]
    for (let index = 0; index < steps.length; index += 1) {
      const step = steps[index]
      const label = `${fixture.id} step ${index + 1}`
      const value = stepText(step, index === 0)
      const result = await send(history, value)
      const stateAfter = stateAfterOf(readState())
      checkExpectation(step.expect || {}, {
        card: result.card,
        payload: result.payload,
        meta: result.payload.quiz_meta !== undefined ? result.payload.quiz_meta : null,
        stateAfter,
        calls: translatorCalls,
        promptList: prompts,
      }, label)
    }
  })
}
