/**
 * #359 E2E regression tests: option clicks carry their question id
 * (`> <qid>\n<letter>`), the server validates it against the current
 * `issued_qid`, and feedback names the question + the user's choice.
 *
 * Covered here (real in-process quiz service + real course engine; all state
 * lives in temp dirs, never ~/.dsh/state/sokonanoda-dsh/):
 *   (a) tagged answer for the current question → grades, advances, feedback 题号;
 *   (b) tagged answer for an OLD question → no history, no advance, explicit
 *       stale text naming the clicked + current question, current card re-sent;
 *       and the no-current-question variant;
 *   (c) hand-typed bare letter (compat) → grades the current question, feedback
 *       题号 + 你的选择 (correct and second-time wrong);
 *   (d) first wrong tagged answer → retry hint with 题号 + 你的选择, no advance;
 *       second wrong grades normally;
 *   (e) explicit handle (`x-quiz-qid`/`x-quiz-nonce`) replay is idempotent;
 *       old tag + current handle and old handle + old tag are stale (no mis-grade);
 *   (f) `sokonanoda_fast_think` `{action:'answer', qid}` validates the qid;
 *   (g) the Host `llm/stream` fast path renders the tagged answer, the stale
 *       explanation and the hand-typed bare letter end to end.
 *
 *   node --test test/answer-qid.test.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  LEARN_CARD_TOOL_DECLARATION,
  apply,
  composeReplyText,
  findRepoRoot,
  loadQuizCore,
  toProxyMessages,
} from '../index.js'
import { startQuizService } from '../lib/quiz-proxy.mjs'

const core = await loadQuizCore()
const REPO = findRepoRoot()

/* Isolate any user-level state a library call might read (`apply` reads config.json
 * from defaultDataDir(); the E2E must never touch the real ~/.dsh/state). */
process.env.SOKO_DSH_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-answer-qid-home-'))

const bank = JSON.parse(fs.readFileSync(
  path.join(REPO, 'courses/set-theory/knowledge/data/questions.json'), 'utf8'))
const questions = Array.isArray(bank.questions) ? bank.questions : bank

function letterOf(qid) {
  const question = questions.find((item) => item && item.id === qid)
  assert.ok(question !== undefined, 'question ' + qid + ' must exist in the question bank')
  return 'ABCD'[Number(question.answer) - 1]
}
function wrongLetterOf(qid) {
  const correct = letterOf(qid)
  return ['A', 'B', 'C', 'D'].find((letter) => letter !== correct)
}

const text = (value) => [{ type: 'text', text: value }]
const systemMsg = (value = 'sokonanoda-dsh/answer-qid-test') => ({ role: 'system', source: { kind: 'system-prompt' }, content: text(value) })
const userMsg = (value) => ({ role: 'user', source: { kind: 'user' }, content: text(value) })
const assistantMsg = (value) => ({ role: 'assistant', source: { kind: 'model' }, content: text(value) })

function fenceOf(reply) {
  const match = /```learn-card\n([\s\S]*?)\n```/.exec(String(reply))
  return match === null ? null : JSON.parse(match[1])
}
function firstLine(value) {
  return String(value).split('\n')[0]
}

/**
 * Real in-process quiz service on a temp dir. `post` keeps one user-history like
 * the Host proxy messages; `request` sends a raw body/headers pair (for the
 * exact-replay idempotency test).
 */
async function startService(t, sessionId = 'answer-qid-test', cardsMode = 'learn') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-answer-qid-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const service = await startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dir, 'quiz'),
    runDir: path.join(dir, 'logs'),
    cardsMode,
    orderMode: 'adaptive',
  })
  t.after(() => service.close())
  const stateFile = path.join(dir, 'quiz', 'default.json')
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  const writeState = (state) => fs.writeFileSync(stateFile, JSON.stringify(state))
  const history = [systemMsg()]
  const request = async (body, headers = {}) => {
    const response = await fetch(`${service.url}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    })
    const responseHeaders = Object.fromEntries(response.headers.entries())
    const reply = composeReplyText(await response.json())
    return { reply, headers: responseHeaders, status: response.status }
  }
  const post = async (value, headers = {}) => {
    history.push(userMsg(value))
    const body = JSON.stringify({
      model: 'quiz-auto',
      stream: false,
      tools: [LEARN_CARD_TOOL_DECLARATION],
      messages: toProxyMessages({ sessionId, messages: history }, core),
    })
    const response = await request(body, headers)
    history.push(assistantMsg(response.reply))
    return { ...response, body }
  }
  return { service, stateFile, readState, writeState, post, request, dir }
}

/** Reach the first real choice-question card (`开始做题` → maybe 继续 a few times). */
async function reachQuestion(branch) {
  let response = await branch.post('开始做题')
  for (let round = 0; round < 8; round += 1) {
    const card = fenceOf(response.reply)
    if (card !== null && card.kind === 'question'
      && Array.isArray(card.payload?.options) && card.payload.options.length > 0) {
      const state = branch.readState()
      assert.equal(card.payload.code, state.issued_qid, 'the question card must carry the current issued_qid')
      return { response, card, qid: card.payload.code }
    }
    response = await branch.post('继续')
  }
  assert.fail('could not reach a choice question card')
}

/** Text mode (cards off): reach an issued question from state (no learn-card fence). */
async function reachTextQuestion(branch) {
  let response = await branch.post('开始做题')
  for (let round = 0; round < 8; round += 1) {
    if (fs.existsSync(branch.stateFile)) {
      const state = branch.readState()
      if (typeof state.issued_qid === 'string' && state.issued_qid !== '') {
        return { response, qid: state.issued_qid }
      }
    }
    response = await branch.post('继续')
  }
  assert.fail('could not reach an issued question in text mode')
}

/** `换一题` → a DIFFERENT choice-question card (Q2), with the response headers. */
async function nextQuestion(branch, oldQid) {
  let response = await branch.post('换一题')
  for (let round = 0; round < 8; round += 1) {
    const card = fenceOf(response.reply)
    if (card !== null && card.kind === 'question'
      && Array.isArray(card.payload?.options) && card.payload.options.length > 0) {
      const state = branch.readState()
      assert.notEqual(card.payload.code, oldQid, '换一题 must issue a different question')
      assert.equal(state.issued_qid, card.payload.code, '换一题 must move issued_qid to the new question')
      return { response, card, qid: card.payload.code }
    }
    response = await branch.post('继续')
  }
  assert.fail('换一题 did not produce a new choice question')
}

/** A graded answer: one history entry for `qid`, and the issued question moves on. */
function assertGraded(branch, response, qid, before, label) {
  const after = branch.readState()
  assert.equal(after.history.length, before.history.length + 1, label + ': exactly one history entry must be recorded')
  const entry = after.history[after.history.length - 1]
  assert.equal(entry.qid, qid, label + ': the history entry must belong to the answered question')
  assert.notEqual(after.issued_qid, qid, label + ': the answered question must no longer be issued')
  const card = fenceOf(response.reply)
  assert.ok(card !== null, label + ': grading must be followed by a next card')
  if (card.kind === 'question') {
    assert.equal(card.payload.code, after.issued_qid, label + ': the next question card must be the new issued question')
  }
  return { after, card }
}

/** A stale / hint turn must not touch issued_qid, history or skipped. */
function assertUnchanged(branch, before, label) {
  const after = branch.readState()
  assert.equal(after.issued_qid, before.issued_qid, label + ': issued_qid must not change')
  assert.equal(after.history.length, before.history.length, label + ': history must not gain an entry')
  assert.deepEqual(after.history, before.history, label + ': existing history must be untouched')
  assert.deepEqual(after.skipped, before.skipped, label + ': skipped must not change')
  return after
}

/* ------------------------------------------------------------------ (a) */

test('#359 (a): tagged answer for the current issued question grades, advances, and feedback names 题号 + 你的选择', async (t) => {
  const branch = await startService(t)
  const { qid } = await reachQuestion(branch)
  const letter = letterOf(qid)
  const before = branch.readState()

  const response = await branch.post(`> ${qid}\n${letter}`)
  assert.doesNotMatch(response.reply, /再想一次/, 'a correct tagged answer must grade, not hint')
  assert.equal(firstLine(response.reply), `题号：${qid} · 你的选择：${letter}`,
    'feedback must open with 题号 + 你的选择, got: ' + firstLine(response.reply))
  assert.match(response.reply, /✅ 对了！/, 'correct feedback must keep the ✅ line')
  assert.match(response.reply, /正确答案：/, 'existing 正确答案 line must stay')
  assert.equal(response.headers['x-quiz-stale'], undefined, 'a graded tagged answer is not stale')
  const { card } = assertGraded(branch, response, qid, before, 'tagged correct')
  if (card.kind === 'question') {
    assert.notEqual(card.payload.code, qid, 'the next question card must be the new question')
  }
})

/* ------------------------------------------------------------------ (b) */

test('#359 (b): old-qid tag after 换一题 is stale — no history, no advance, current Q2 card re-sent', async (t) => {
  const branch = await startService(t)
  const first = await reachQuestion(branch)
  const q1 = first.qid
  const second = await nextQuestion(branch, q1)
  const q2 = second.qid
  const before = branch.readState()
  assert.equal(before.issued_qid, q2)

  /* Even the letter that is CORRECT for the clicked old q1 must not be graded. */
  const response = await branch.post(`> ${q1}\n${letterOf(q1)}`)
  for (const needle of [`你点的是 ${q1}`, `当前已经换到 ${q2}`, '没有记分']) {
    assert.ok(response.reply.includes(needle),
      'stale reply must say ' + JSON.stringify(needle) + ', got: ' + response.reply.slice(0, 300))
  }
  assert.ok(response.reply.includes('下面是当前题'), 'stale reply must point at the re-sent current question')
  assert.ok(!response.reply.includes('✅ 对了'), 'a stale tag must never render a grade')
  assert.equal(response.headers['x-quiz-stale'], '1', 'stale reply must carry the x-quiz-stale marker')
  assert.equal(response.headers['x-quiz-qid'], q2, 'the stale reply must carry the current question handle')
  const staleCard = fenceOf(response.reply)
  assert.ok(staleCard !== null && staleCard.kind === 'question', 'stale reply must re-send the current question card')
  assert.equal(staleCard.payload.code, q2, 'the re-sent card must be the current question Q2')
  assertUnchanged(branch, before, 'old-qid tag')
})

test('#359 (b2): old-qid tag when no question is issued is stale and says so (no history, no invented card)', async (t) => {
  const branch = await startService(t)
  const first = await reachQuestion(branch)
  const oldQid = first.qid
  const before = branch.readState()
  /* Seed the documented "no current question" state: issued_qid cleared. */
  branch.writeState({ ...before, issued_qid: null, issued_at: null })

  const response = await branch.post(`> ${oldQid}\nA`)
  for (const needle of [`你点的是 ${oldQid}`, '当前已经没有在作答的题', '没有记分', '回「继续做题」取当前题再答']) {
    assert.ok(response.reply.includes(needle),
      'no-current stale reply must say ' + JSON.stringify(needle) + ', got: ' + response.reply.slice(0, 300))
  }
  const card = fenceOf(response.reply)
  assert.ok(card === null || card.kind !== 'question', 'no current question card may be invented')
  const after = branch.readState()
  assert.equal(after.issued_qid, null, 'a stale tag with no issued question must not issue one')
  assert.equal(after.history.length, before.history.length, 'a stale tag must not write history')
  assert.deepEqual(after.history, before.history, 'existing history must be untouched')
})

test('#359 (b3): text mode (cards off) also validates qid — tagged answer names 题号, old qid is stale without history/advance', async (t) => {
  const branch = await startService(t, 'answer-qid-text', 'off')
  const first = await reachTextQuestion(branch)
  const q1 = first.qid
  const letter1 = letterOf(q1)
  const before = branch.readState()

  const tagged = await branch.post(`> ${q1}\n${letter1}`)
  assert.equal(firstLine(tagged.reply), `题号：${q1} · 你的选择：${letter1}`,
    'text-mode feedback must open with 题号 + 你的选择')
  assert.match(tagged.reply, /✅ 对了！/, 'text-mode tagged answer must be graded')
  assert.ok(!tagged.reply.includes('```learn-card'), 'text mode must not emit learn cards')
  const afterTagged = branch.readState()
  assert.equal(afterTagged.history.length, before.history.length + 1, 'text-mode tagged answer must be recorded once')
  assert.equal(afterTagged.history[afterTagged.history.length - 1].qid, q1)
  const q2 = afterTagged.issued_qid
  assert.notEqual(q2, q1, 'text-mode tagged answer must advance to the next question')

  const beforeStale = branch.readState()
  const stale = await branch.post(`> ${q1}\nA`)
  for (const needle of [`你点的是 ${q1}`, `当前已经换到 ${q2}`, '没有记分']) {
    assert.ok(stale.reply.includes(needle),
      'text-mode stale reply must say ' + JSON.stringify(needle) + ', got: ' + stale.reply.slice(0, 300))
  }
  assert.ok(!stale.reply.includes('✅ 对了'), 'text-mode stale tag must never render a grade')
  assert.equal(stale.headers['x-quiz-stale'], '1', 'text-mode stale reply must carry x-quiz-stale')
  const afterStale = branch.readState()
  assert.equal(afterStale.history.length, beforeStale.history.length, 'text-mode stale tag must not write history')
  assert.deepEqual(afterStale.history, beforeStale.history, 'text-mode stale tag must not touch history')
  assert.equal(afterStale.issued_qid, q2, 'text-mode stale tag must not advance')

  const letter2 = letterOf(q2)
  const bare = await branch.post(letter2)
  assert.equal(firstLine(bare.reply), `题号：${q2} · 你的选择：${letter2}`,
    'text-mode bare-letter feedback must name 题号 + 你的选择')
  assert.match(bare.reply, /✅ 对了！/, 'text-mode bare letter must still grade the current question')
  assert.equal(branch.readState().history.length, beforeStale.history.length + 1,
    'text-mode bare letter must be recorded once')
})

/* ------------------------------------------------------------------ (c) */

test('#359 (c): hand-typed bare letter still grades the current question; feedback names 题号 + 你的选择', async (t) => {
  const branch = await startService(t)
  const first = await reachQuestion(branch)
  const q1 = first.qid
  const letter1 = letterOf(q1)
  const beforeCorrect = branch.readState()

  const correct = await branch.post(letter1)
  assert.match(correct.reply, /✅ 对了！/, 'a bare correct letter must still be graded')
  assert.equal(firstLine(correct.reply), `题号：${q1} · 你的选择：${letter1}`,
    'bare-letter feedback must still name 题号 + 你的选择')
  assertGraded(branch, correct, q1, beforeCorrect, 'bare correct')

  /* Next question: first wrong bare letter ⇒ hint (no history/no advance); second wrong ⇒ graded. */
  const second = await nextQuestion(branch, q1)
  const q2 = second.qid
  const wrong = wrongLetterOf(q2)
  const beforeWrong = branch.readState()

  const hint = await branch.post(wrong)
  assert.ok(hint.reply.includes('❌ 这个不对，再想一次'), 'first wrong bare letter must still hint, got: ' + hint.reply.slice(0, 200))
  assert.ok(hint.reply.includes('💡'), 'retry hint must carry a 💡 hint')
  assert.equal(firstLine(hint.reply), `题号：${q2} · 你的选择：${wrong}`,
    'the retry hint must name 题号 + 你的选择')
  const hintCard = fenceOf(hint.reply)
  assert.ok(hintCard !== null && hintCard.kind === 'question', 'retry must re-send the same question card')
  assert.equal(hintCard.payload.code, q2, 'retry card must be the same question')
  assertUnchanged(branch, beforeWrong, 'bare first wrong')

  const secondWrong = await branch.post(wrong)
  assert.ok(!secondWrong.reply.includes('再想一次'), 'second wrong bare letter must grade, not hint again')
  assert.equal(firstLine(secondWrong.reply), `题号：${q2} · 你的选择：${wrong}`,
    'second-wrong feedback must name 题号 + 你的选择')
  assert.ok(secondWrong.reply.includes('差一点。'), 'second wrong must show the wrong feedback')
  assert.ok(secondWrong.reply.includes('正确答案：'), 'second wrong must reveal the correct answer')
  assertGraded(branch, secondWrong, q2, beforeWrong, 'bare second wrong')
})

/* ------------------------------------------------------------------ (d) */

test('#359 (d): first wrong tagged answer hints with 题号 + 你的选择 and does not advance; second wrong grades', async (t) => {
  const branch = await startService(t)
  const { qid } = await reachQuestion(branch)
  const wrong = wrongLetterOf(qid)
  const before = branch.readState()

  const hint = await branch.post(`> ${qid}\n${wrong}`)
  assert.equal(firstLine(hint.reply), `题号：${qid} · 你的选择：${wrong}`,
    'the retry hint must open with 题号 + 你的选择')
  assert.ok(hint.reply.includes('❌ 这个不对，再想一次'), 'first wrong tagged answer must hint')
  assert.ok(hint.reply.includes('💡'), 'retry hint must carry a 💡 hint')
  assert.equal(hint.headers['x-quiz-stale'], undefined, 'a retry hint is not a stale qid')
  const hintCard = fenceOf(hint.reply)
  assert.ok(hintCard !== null && hintCard.kind === 'question', 'retry must re-send the same question card')
  assert.equal(hintCard.payload.code, qid, 'retry card must be the same question')
  assertUnchanged(branch, before, 'tagged first wrong')

  const second = await branch.post(`> ${qid}\n${wrong}`)
  assert.ok(!second.reply.includes('再想一次'), 'second wrong tagged answer must grade, not hint again')
  assert.equal(firstLine(second.reply), `题号：${qid} · 你的选择：${wrong}`,
    'second-wrong feedback must name 题号 + 你的选择')
  assert.ok(second.reply.includes('差一点。'), 'second wrong must show the wrong feedback')
  assert.ok(second.reply.includes('正确答案：'), 'second wrong must reveal the correct answer')
  assertGraded(branch, second, qid, before, 'tagged second wrong')
})

/* ------------------------------------------------------------------ (e) */

test('#359 (e): explicit handle replay is idempotent — same reply, one history entry, no double advance', async (t) => {
  const branch = await startService(t)
  const warm = await reachQuestion(branch)
  const q1 = warm.qid
  const handle = {
    'x-quiz-qid': warm.response.headers['x-quiz-qid'],
    'x-quiz-nonce': warm.response.headers['x-quiz-nonce'],
  }
  assert.equal(handle['x-quiz-qid'], q1, 'the question response must carry the issued question handle')
  assert.match(handle['x-quiz-nonce'], /^[0-9a-f]+$/, 'the question response must carry the question nonce')

  const letter = letterOf(q1)
  const before = branch.readState()
  const graded = await branch.post(`> ${q1}\n${letter}`, handle)
  assert.match(graded.reply, /✅ 对了！/, 'the handle-bearing tagged answer must be graded')
  assert.equal(firstLine(graded.reply), `题号：${q1} · 你的选择：${letter}`)
  const { after } = assertGraded(branch, graded, q1, before, 'handle-graded tagged correct')
  const q2 = after.issued_qid
  assert.equal(graded.headers['x-quiz-qid'], q2, 'the graded reply must carry the next question handle')

  /* Replay the EXACT same HTTP request (identical body + identical handle headers). */
  const replay = await branch.request(graded.body, handle)
  assert.equal(replay.reply, graded.reply, 'replaying the same handle request must return the identical reply')
  assert.equal(replay.headers['x-quiz-qid'], q2, 'the replay must still name the current question handle')
  assert.equal(replay.headers['x-quiz-nonce'], graded.headers['x-quiz-nonce'], 'the replay must carry the same next-question nonce')
  const afterReplay = branch.readState()
  assert.equal(afterReplay.history.length, after.history.length, 'the replay must not add a second history entry')
  assert.equal(afterReplay.issued_qid, q2, 'the replay must not advance the issued question again')
  assert.deepEqual(afterReplay.history, after.history, 'the replay must leave history untouched')
})

test('#359 (e2): old-qid tag with the current handle, and an old handle with an old tag, are stale — never mis-graded', async (t) => {
  const branch = await startService(t)
  const warm = await reachQuestion(branch)
  const q1 = warm.qid
  const oldHandle = {
    'x-quiz-qid': warm.response.headers['x-quiz-qid'],
    'x-quiz-nonce': warm.response.headers['x-quiz-nonce'],
  }
  const moved = await nextQuestion(branch, q1)
  const q2 = moved.qid
  const currentHandle = {
    'x-quiz-qid': moved.response.headers['x-quiz-qid'],
    'x-quiz-nonce': moved.response.headers['x-quiz-nonce'],
  }
  assert.equal(currentHandle['x-quiz-qid'], q2, 'the moved-to question response must carry the current handle')
  const before = branch.readState()
  assert.equal(before.issued_qid, q2)

  /* Case 1: message tag names the OLD q1, headers carry the CURRENT Q2 handle.
   * Message qid wins: it is a stale-qid reply, NEVER a grade against Q2. */
  const oldTag = await branch.post(`> ${q1}\n${letterOf(q1)}`, currentHandle)
  for (const needle of [`你点的是 ${q1}`, `当前已经换到 ${q2}`, '没有记分']) {
    assert.ok(oldTag.reply.includes(needle),
      'old tag + current handle must be stale qid: missing ' + JSON.stringify(needle) + ' in ' + oldTag.reply.slice(0, 300))
  }
  assert.ok(!oldTag.reply.includes('✅ 对了'), 'old tag + current handle must never render a grade')
  assert.equal(oldTag.headers['x-quiz-stale'], '1', 'old tag + current handle must carry x-quiz-stale')
  assert.equal(oldTag.headers['x-quiz-qid'], q2, 'the stale reply must carry the current question handle')
  const oldTagCard = fenceOf(oldTag.reply)
  assert.ok(oldTagCard !== null && oldTagCard.kind === 'question' && oldTagCard.payload.code === q2,
    'the stale reply must re-send the current question card (Q2)')
  assertUnchanged(branch, before, 'old tag + current handle')

  /* Case 2: an OLD handle (q1) with an old tag (`> q1\nA`) and NO cache entry for
   * that nonce (q1 was skipped by 换一题, never graded) ⇒ stale, not a mis-grade. */
  const oldHandleReply = await branch.post(`> ${q1}\nA`, oldHandle)
  for (const needle of [`你点的是 ${q1}`, `当前已经换到 ${q2}`, '没有记分']) {
    assert.ok(oldHandleReply.reply.includes(needle),
      'old handle + old tag must be stale: missing ' + JSON.stringify(needle) + ' in ' + oldHandleReply.reply.slice(0, 300))
  }
  assert.ok(!oldHandleReply.reply.includes('✅ 对了'), 'old handle + old tag must never render a grade')
  assert.equal(oldHandleReply.headers['x-quiz-stale'], '1', 'old handle + old tag must carry x-quiz-stale')
  const oldHandleCard = fenceOf(oldHandleReply.reply)
  assert.ok(oldHandleCard !== null && oldHandleCard.kind === 'question' && oldHandleCard.payload.code === q2,
    'the stale reply must re-send the current question card (Q2)')
  assertUnchanged(branch, before, 'old handle + old tag')
})

/* ------------------------------------------------------------------ (f) */

/** Minimal Host harness for `apply()` (same shape as host.test.mjs `captureHost`). */
function captureHost() {
  const listeners = []
  const tools = []
  const commands = []
  const disposers = []
  const routes = []
  const webServer = {
    register(route) {
      routes.push(route)
      return () => {
        const index = routes.indexOf(route)
        if (index >= 0) routes.splice(index, 1)
      }
    },
  }
  const ctx = {
    effect(callback) {
      const disposer = callback()
      disposers.push(typeof disposer === 'function' ? disposer : () => {})
      return () => {}
    },
    on(event, listener) {
      if (event === 'llm/stream') listeners.push(listener)
      return () => {}
    },
    get(name) {
      return name === 'webServer' ? webServer : undefined
    },
    inject() {
      return () => {}
    },
    commands: {
      register(definition) {
        commands.push(definition)
        return () => {}
      },
    },
    tools: {
      register(definition) {
        tools.push(definition)
        return () => {}
      },
    },
  }
  return {
    ctx,
    listeners,
    tools,
    commands,
    webServer,
    async disposeAll() {
      for (const disposer of disposers.reverse()) {
        try { disposer() } catch { /* best effort */ }
      }
      await new Promise((resolve) => setTimeout(resolve, 30))
    },
  }
}

test('#359 (f): sokonanoda_fast_think answer validates qid — matching grades with 题号 feedback, mismatching is stale without history', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-answer-qid-tool-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const dataDir = path.join(dir, 'data')
  const stateFile = path.join(dataDir, 'quiz', 'default.json')
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  try {
    const tool = host.tools[0]
    assert.ok(tool !== undefined, 'apply must register the sokonanoda_fast_think tool')
    assert.equal(tool.parameters.properties.qid.type, 'string', 'answer must accept the clicked qid')

    const next = await tool.execute({ action: 'next' })
    assert.equal(next.ok, true, 'next must issue a question: ' + JSON.stringify(next))
    const q1 = next.payload.code
    assert.equal(readState().issued_qid, q1)

    /* Matching qid: grades, names 题号 + 你的选择, advances, history +1. */
    const letter1 = letterOf(q1)
    const graded = await tool.execute({ action: 'answer', letter: letter1, qid: q1 })
    assert.equal(graded.ok, true, 'matching qid must grade: ' + JSON.stringify(graded))
    assert.equal(graded.action, 'answer')
    assert.equal(graded.qid, q1)
    assert.equal(firstLine(graded.feedbackText), `题号：${q1} · 你的选择：${letter1}`,
      'matching-qid feedbackText must open with 题号 + 你的选择')
    assert.match(graded.feedbackText, /✅ 对了！/)
    const afterFirst = readState()
    assert.equal(afterFirst.history.length, 1, 'grading with qid must add one history entry')
    assert.equal(afterFirst.history[0].qid, q1)
    const q2 = afterFirst.issued_qid
    assert.notEqual(q2, q1, 'grading must advance to the next question')

    /* Mismatching qid (old q1 while current is q2): stale, no history, no advance. */
    const stale = await tool.execute({ action: 'answer', letter: letterOf(q1), qid: q1 })
    assert.equal(stale.ok, false, 'a qid mismatch must not grade: ' + JSON.stringify(stale))
    assert.equal(stale.action, 'answer')
    assert.equal(stale.stale, true)
    assert.equal(stale.expectedQid, q1)
    assert.equal(stale.qid, q2)
    for (const needle of [`你点的是 ${q1}`, `当前已经换到 ${q2}`, '没有记分']) {
      assert.ok(String(stale.error).includes(needle),
        'stale error must name the clicked/current question: missing ' + JSON.stringify(needle) + ' in ' + String(stale.error))
    }
    const afterStale = readState()
    assert.equal(afterStale.history.length, 1, 'stale qid must not write history')
    assert.deepEqual(afterStale.history, afterFirst.history, 'stale qid must not touch history')
    assert.equal(afterStale.issued_qid, q2, 'stale qid must not advance')

    /* Without qid: legacy behavior — grade the current question, feedback still names 题号. */
    const letter2 = letterOf(q2)
    const legacy = await tool.execute({ action: 'answer', letter: letter2 })
    assert.equal(legacy.ok, true, 'answer without qid must still grade the current question: ' + JSON.stringify(legacy))
    assert.equal(legacy.qid, q2)
    assert.equal(firstLine(legacy.feedbackText), `题号：${q2} · 你的选择：${letter2}`,
      'legacy (no qid) feedbackText must still open with 题号 + 你的选择')
    assert.equal(readState().history.length, 2)

    /* Mismatch when no question is issued: stale, still no history. */
    const beforeNull = readState()
    fs.writeFileSync(stateFile, JSON.stringify({ ...beforeNull, issued_qid: null, issued_at: null }))
    const noCurrent = await tool.execute({ action: 'answer', letter: 'A', qid: q2 })
    assert.equal(noCurrent.ok, false, 'a qid mismatch with no current question must not grade')
    assert.equal(noCurrent.stale, true)
    assert.equal(noCurrent.expectedQid, q2)
    assert.equal(noCurrent.qid, '')
    for (const needle of [`你点的是 ${q2}`, '当前已经没有在作答的题', '没有记分']) {
      assert.ok(String(noCurrent.error).includes(needle),
        'no-current stale error must say ' + JSON.stringify(needle) + ', got: ' + String(noCurrent.error))
    }
    assert.equal(readState().history.length, beforeNull.history.length, 'no-current stale must not write history')
  } finally {
    await host.disposeAll()
  }
})

/* ------------------------------------------------------------------ (g) */

function slowStream() {
  const holder = { called: false }
  const next = () => (async function* () {
    holder.called = true
    yield { type: 'text-delta', index: 0, text: 'SLOW' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })()
  Object.defineProperty(next, 'called', { get: () => holder.called })
  return next
}
async function collect(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}
function collectText(chunks) {
  return chunks.filter((chunk) => chunk.type === 'text-delta').map((chunk) => chunk.text).join('')
}

test('#359 (g): Host llm/stream renders the tagged answer + 题号 feedback, the stale old-qid explanation and the hand-typed bare letter', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-answer-qid-host-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const dataDir = path.join(dir, 'data')
  const stateFile = path.join(dataDir, 'quiz', 'default.json')
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  try {
    const sessionId = 'answer-qid-host'
    host.commands[0].handler({ agent: { session: { id: sessionId } }, rawInput: 'on' })
    const request = (messages) => Object.freeze({
      provider: 'opencode-go-7', model: 'deepseek-v4.1-flash', messages, sessionId,
      signal: new AbortController().signal,
    })

    const startSlow = slowStream()
    const startText = collectText(await collect(host.listeners[0](
      request([systemMsg(), userMsg('开始做题')]), startSlow)))
    assert.equal(startSlow.called, false, '开始做题 must stay on the Host fast path')
    const startCard = fenceOf(startText)
    assert.ok(startCard !== null && startCard.kind === 'question', '开始做题 must render a question card')
    const q1 = startCard.payload.code
    assert.equal(q1, readState().issued_qid, 'the rendered card must match the issued question')
    const history = [systemMsg(), userMsg('开始做题'), assistantMsg(startText)]

    /* The user clicks an option: the composer sends `> q1\n<letter>` (the tag is visible in the chat). */
    const letter1 = letterOf(q1)
    const beforeTagged = readState()
    const taggedSlow = slowStream()
    const taggedText = collectText(await collect(host.listeners[0](
      request([...history, userMsg(`> ${q1}\n${letter1}`)]), taggedSlow)))
    assert.equal(taggedSlow.called, false, 'the tagged answer must stay on the Host fast path')
    assert.equal(firstLine(taggedText), `题号：${q1} · 你的选择：${letter1}`,
      'the Host must render the 题号 + 你的选择 feedback first')
    assert.match(taggedText, /✅ 对了！/, 'the Host must render the correct feedback')
    const afterTagged = readState()
    assert.equal(afterTagged.history.length, beforeTagged.history.length + 1, 'the tagged answer must be recorded once')
    assert.equal(afterTagged.history[afterTagged.history.length - 1].qid, q1)
    const q2 = afterTagged.issued_qid
    assert.notEqual(q2, q1, 'the tagged answer must advance to a new question')
    const nextCard = fenceOf(taggedText)
    assert.ok(nextCard !== null, 'the graded reply must render the next card')
    if (nextCard.kind === 'question') assert.equal(nextCard.payload.code, q2)

    /* Old card clicked after the question changed: `> q1\n...` is stale — the Host renders
     * the clicked/current explanation + the current Q2 card, and records nothing. */
    const taggedHistory = [...history, userMsg(`> ${q1}\n${letter1}`), assistantMsg(taggedText)]
    const beforeStale = readState()
    const staleSlow = slowStream()
    const staleText = collectText(await collect(host.listeners[0](
      request([...taggedHistory, userMsg(`> ${q1}\nA`)]), staleSlow)))
    assert.equal(staleSlow.called, false, 'the old-qid tag must stay on the Host fast path')
    for (const needle of [`你点的是 ${q1}`, `当前已经换到 ${q2}`, '没有记分']) {
      assert.ok(staleText.includes(needle),
        'the Host must render the stale explanation: missing ' + JSON.stringify(needle) + ' in ' + staleText.slice(0, 300))
    }
    assert.ok(!staleText.includes('✅ 对了'), 'the stale old-qid tag must never render a grade')
    const staleCard = fenceOf(staleText)
    assert.ok(staleCard !== null && staleCard.kind === 'question', 'the stale reply must render the current question card')
    assert.equal(staleCard.payload.code, q2, 'the stale reply card must be the current question Q2')
    assert.equal(readState().history.length, beforeStale.history.length, 'the stale old-qid tag must write no history')
    assert.equal(readState().issued_qid, q2, 'the stale old-qid tag must not advance')

    /* Hand-typed bare letter (no tag) still grades the current question through the Host. */
    const letter2 = letterOf(q2)
    const bareHistory = [...taggedHistory, userMsg(`> ${q1}\nA`), assistantMsg(staleText)]
    const bareSlow = slowStream()
    const bareText = collectText(await collect(host.listeners[0](
      request([...bareHistory, userMsg(letter2)]), bareSlow)))
    assert.equal(bareSlow.called, false, 'the hand-typed bare letter must stay on the Host fast path')
    assert.equal(firstLine(bareText), `题号：${q2} · 你的选择：${letter2}`,
      'bare-letter feedback through the Host must name 题号 + 你的选择')
    assert.match(bareText, /✅ 对了！/, 'the Host must render the bare-letter grade')
    const afterBare = readState()
    assert.equal(afterBare.history.length, beforeStale.history.length + 1, 'the bare letter must be recorded once')
    assert.equal(afterBare.history[afterBare.history.length - 1].qid, q2)
  } finally {
    await host.disposeAll()
  }
})
