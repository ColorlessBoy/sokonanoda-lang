/**
 * Host-half tests for `sokonanoda-dsh`.
 *
 * They pin the user-visible contract:
 *   - the data directory is user-level (`~/.dsh/state/sokonanoda-dsh/`) and
 *     never inside the repository;
 *   - quiz decisions match the course engine's `classifyFast` (the same helper
 *     the in-process service uses);
 *   - the in-process service answers a quiz turn and the reply becomes a
 *     `learn-card` fence (display-only);
 *   - the `llm/stream` listener short-circuits a quiz request and falls through
 *     to `next()` for everything else;
 *   - `apply()` registers exactly one fast-path listener and one `sokonanoda_fast_think`
 *     tool, and never breaks Host startup when the engine/service is missing;
 *   - the learner command and the agent tool share one per-session switch;
 *   - the question card id tag (`> <qid>`) anchors explain/grading without
 *     swallowing the learner's own text (#297).
 *
 *   node --test test/host.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

import {
  defaultDataDir,
  readFileConfig,
  normalizeConfig,
  loadQuizCore,
  readIssuedQuestion,
  questionCardPayload,
  decideFast,
  toProxyMessages,
  callProxy,
  PROXY_TRANSPORT_TIMEOUTS,
  composeReplyText,
  isLoopRequestShape,
  isQuizTurnDecision,
  quizFallbackRecovery,
  proofIdFromUserText,
  readProofSnapshot,
  buildProofErrorCard,
  clientReportEntry,
  apply,
  findRepoRoot,
  parseFileResource,
  isPathWithin,
  resolveAllowedStatePath,
  runSokoCommand,
  LEARN_CARD_TOOL_DECLARATION,
  createProofTranslator,
} from '../index.js'
import { assembleSubmission, evaluateGrade, expectedDeclarationName } from '../lib/code-grade.mjs'
import { proofStateToken } from '../lib/proof-state.mjs'
import {
  PANEL_EXERCISE_PATH,
  PANEL_GRADE_PATH,
  normalizeExerciseId,
  resolvePanelExercise,
  panelExerciseView,
  gradePanelSubmission,
  handleExerciseRequest,
  handleGradeRequest,
} from '../lib/exercise-panel.mjs'
import {
  NOTES_SCHEMA,
  NOTES_VERSION,
  attachHistory,
  emptyBook,
  extractKnowledgeCards,
  matchNoteForQuestion,
  noteFromCard,
  readLedger,
  readQuizHistory,
  upsertKnowledgeCard,
} from '../lib/class-notes.mjs'
import { filterNotesForExport, highlightRanges, latestContactOf, localDay, nearestNotesOf, noteMarkdown, noteMatchesFilters, notesHealthWarnings, notesQueryString, notesViewOf, parseNotesQuery, renderNotesHtml, renderNotesMarkdown, reviewQueueOf, scrollBehavior, searchTextOf, unresolvedMistakesOf } from '../lib/class-notes-view.mjs'
import { NOTE_FIGURES, allowedFigureFiles, figuresForNote } from '../lib/class-notes-figures.mjs'

const core = await loadQuizCore()
const REPO = findRepoRoot()

/* 本机 `~/.dsh/state/sokonanoda-dsh/config.json` 可能配了 `backendUrl`（learn 后端）。
 * host 测试必须与开发机的真实配置/进度隔离，否则「笔记挂历史」这类用例会读到真库
 * （实测：真库 3 条历史 vs 夹具 1 条）。需要验证 `SOKO_DSH_DATA` 自己的两条用例用
 * `withEnv` 临时覆盖，结束后恢复。 */
process.env.SOKO_DSH_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-test-home-'))

const text = (value) => [{ type: 'text', text: value }]
const systemMsg = (value = 'SYS') => ({ role: 'system', source: { kind: 'system-prompt' }, content: text(value) })
const userMsg = (value) => ({ role: 'user', source: { kind: 'user' }, content: text(value) })
const assistantMsg = (value) => ({ role: 'assistant', source: { kind: 'model' }, content: text(value) })
const toolMsg = (value) => ({ role: 'tool', source: { kind: 'tool' }, content: text(value) })

function withEnv(name, value, body) {
  const saved = process.env[name]
  try {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
    return body()
  } finally {
    if (saved === undefined) delete process.env[name]
    else process.env[name] = saved
  }
}

test('defaultDataDir: user-level only, never inside the repository', () => {
  withEnv('SOKO_DSH_DATA', '/tmp/sokonanoda-dsh-test-data', () => {
    assert.equal(defaultDataDir(), '/tmp/sokonanoda-dsh-test-data')
  })
  withEnv('SOKO_DSH_DATA', undefined, () => {
    const dir = defaultDataDir()
    assert.ok(dir.endsWith(path.join('state', 'sokonanoda-dsh')), 'unexpected default: ' + dir)
    assert.ok(!path.resolve(dir).startsWith(path.resolve(REPO) + path.sep), 'data dir must not be inside the repo: ' + dir)
  })
})

test('normalizeConfig: config.json is a base, the bundle row wins, paths are derived', () => {
  const settings = normalizeConfig(
    { enabled: false, timeoutMs: 1234 },
    { dataDir: '/tmp/base-data', decisionsLimit: 5, enabled: true },
  )
  assert.equal(settings.enabled, false)
  assert.equal(settings.timeoutMs, 1234)
  /* 用户 2026-12-17「不应该有时限」：默认全部 0 = 不限时；显式正数仍保留。 */
  const defaults = normalizeConfig({})
  assert.equal(defaults.timeoutMs, 0, 'fast-path wait must default to no limit')
  assert.equal(defaults.codeTimeoutMs, 0, 'code/proof fast-path wait must default to no limit')
  assert.equal(defaults.stateTimeoutMs, 0, 'goal state query must default to no limit')
  assert.equal(normalizeConfig({ timeoutMs: 0, codeTimeoutMs: 0, stateTimeoutMs: 0 }).timeoutMs, 0,
    'explicit 0 stays unlimited')
  assert.equal(settings.dataDir, path.resolve('/tmp/base-data'))
  assert.equal(settings.decisionsLimit, 5)
  assert.equal(settings.historyPath, path.join(path.resolve('/tmp/base-data'), 'history', 'decisions.jsonl'))
  assert.equal(settings.quizStateDir, path.join(path.resolve('/tmp/base-data'), 'quiz'))
  assert.equal(settings.cards, true)
  assert.equal(settings.orderMode, 'sequential', 'the path mode is the default')
  assert.equal(normalizeConfig({ orderMode: 'adaptive' }).orderMode, 'adaptive', 'adaptive is the rollback')
})

test('callProxy: 默认不限时（等慢引擎答完）；显式正数 timeoutMs 仍可限时', async () => {
  const server = http.createServer((req, res) => {
    req.resume()
    setTimeout(() => {
      if (res.destroyed) return
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: 'late-ok' } }] }))
    }, 80)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const proxyUrl = `http://127.0.0.1:${port}/v1/chat/completions`
  try {
    /* 旧默认 8s 会把 10.8s 的本地引擎等待提前 abort 掉。 */
    const unlimited = await callProxy({ proxyUrl, timeoutMs: 0 }, { model: 'quiz-auto', messages: [] }, undefined)
    assert.equal(unlimited.choices[0].message.content, 'late-ok',
      'timeoutMs 0 = no wait limit: must receive the delayed local answer')
    const omitted = await callProxy({ proxyUrl }, { model: 'quiz-auto', messages: [] }, undefined)
    assert.equal(omitted.choices[0].message.content, 'late-ok', 'missing timeoutMs also means no limit')
    await assert.rejects(
      () => callProxy({ proxyUrl, timeoutMs: 20 }, { model: 'quiz-auto', messages: [] }, undefined),
      (error) => error !== null && (error.name === 'TimeoutError' || error.name === 'AbortError'),
      'an explicit positive timeoutMs still bounds the wait',
    )
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
})

test('callProxy transport: no 300s headers timeout; delayed headers resolve; timeout/abort destroy the request (#353 P0-4)', async () => {
  /* undici fetch cut headers at 300s (the ~302s `fetch failed`); node:http has
   * no such default and the exported policy must say so. */
  assert.deepEqual(PROXY_TRANSPORT_TIMEOUTS, { headersTimeout: 0, bodyTimeout: 0 })
  assert.notEqual(PROXY_TRANSPORT_TIMEOUTS.headersTimeout, 300000)
  assert.notEqual(PROXY_TRANSPORT_TIMEOUTS.bodyTimeout, 300000)

  const state = { requests: 0, closed: [] }
  const server = http.createServer((req, res) => {
    state.requests += 1
    const index = state.requests
    res.on('close', () => {
      if (!res.writableEnded) state.closed.push(index)
    })
    req.resume()
    /* Delay the HEADERS (not just the body): that is where the old 300s cut sat. */
    setTimeout(() => {
      if (res.destroyed) return
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ choices: [{ message: { content: 'delayed-ok-' + index } }] }))
    }, 450)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const proxyUrl = `http://127.0.0.1:${port}/v1/chat/completions`
  const waitFor = async (predicate, ms = 1500) => {
    const start = Date.now()
    while (Date.now() - start < ms) {
      if (predicate()) return true
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    return predicate()
  }
  try {
    /* 1) delayed headers (~450ms) under timeoutMs 0 / omitted ⇒ resolves. */
    const unlimited = await callProxy({ proxyUrl, timeoutMs: 0 }, { model: 'quiz-auto', messages: [] }, undefined)
    assert.equal(unlimited.choices[0].message.content, 'delayed-ok-1')
    const omitted = await callProxy({ proxyUrl }, { model: 'quiz-auto', messages: [] }, undefined)
    assert.equal(omitted.choices[0].message.content, 'delayed-ok-2', 'missing timeoutMs also means no limit')

    /* 2) explicit positive timeoutMs rejects promptly and destroys the request. */
    const started = Date.now()
    let timeoutError = null
    try {
      await callProxy({ proxyUrl, timeoutMs: 40 }, { model: 'quiz-auto', messages: [] }, undefined)
    } catch (error) {
      timeoutError = error
    }
    assert.ok(timeoutError !== null, 'an explicit positive timeoutMs must reject')
    assert.equal(timeoutError.name, 'TimeoutError')
    assert.match(timeoutError.message, /timeout/i)
    assert.ok(Date.now() - started < 400, 'timeout must reject promptly, not wait for the delayed headers')
    assert.equal(await waitFor(() => state.closed.includes(3)), true, 'a timed-out call must destroy the underlying request')

    /* 3) an already-aborted outer signal rejects promptly without touching the server. */
    const beforeAborted = state.requests
    await assert.rejects(
      () => callProxy({ proxyUrl, timeoutMs: 0 }, { model: 'quiz-auto', messages: [] }, AbortSignal.abort()),
      (error) => error !== null && error.name === 'AbortError',
      'an already-aborted outer signal must reject promptly',
    )
    assert.equal(state.requests, beforeAborted, 'an already-aborted signal must not send a request')

    /* 4) aborting mid-flight rejects promptly with AbortError and destroys the request. */
    const controller = new AbortController()
    const abortStarted = Date.now()
    const pending = callProxy({ proxyUrl, timeoutMs: 0 }, { model: 'quiz-auto', messages: [] }, controller.signal)
    const expectation = assert.rejects(
      pending,
      (error) => error !== null && error.name === 'AbortError',
      'an aborted outer signal must reject with AbortError',
    )
    assert.equal(await waitFor(() => state.requests >= 4), true, 'the in-flight request must reach the server')
    controller.abort()
    await expectation
    assert.ok(Date.now() - abortStarted < 400, 'signal abort must reject promptly')
    assert.equal(await waitFor(() => state.closed.includes(4)), true, 'an aborted call must destroy the underlying request')
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
})

test('callProxy transport: UTF-8/Content-Length, non-2xx, bad JSON and connection errors are clear', async () => {
  const seen = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      seen.push({ url: req.url, raw, contentLength: req.headers['content-length'] })
      if (req.url === '/bad-json') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('not-json')
        return
      }
      if (req.url === '/http-502') {
        res.writeHead(502, { 'content-type': 'text/plain' })
        res.end('bad gateway')
        return
      }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ echo: JSON.parse(raw), contentLength: req.headers['content-length'] }))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const base = `http://127.0.0.1:${port}`
  try {
    /* UTF-8 request body + Content-Length header; UTF-8 response decodes intact. */
    const body = { model: 'quiz-auto', messages: [{ role: 'user', content: '证明 r (h a) (c a) ✓' }] }
    const echoed = await callProxy({ proxyUrl: `${base}/echo` }, body, undefined)
    assert.deepEqual(echoed.echo, body)
    assert.equal(echoed.contentLength, String(Buffer.byteLength(JSON.stringify(body), 'utf8')),
      'Content-Length must count UTF-8 bytes')
    assert.equal(seen[0].contentLength, echoed.contentLength)

    /* non-2xx keeps the exact `quiz service HTTP <status>` message. */
    await assert.rejects(
      () => callProxy({ proxyUrl: `${base}/http-502` }, { model: 'quiz-auto' }, undefined),
      (error) => error !== null && error.message === 'quiz service HTTP 502',
    )

    /* malformed JSON is a clear parse error, not a vague fetch failure. */
    await assert.rejects(
      () => callProxy({ proxyUrl: `${base}/bad-json` }, { model: 'quiz-auto' }, undefined),
      (error) => error !== null && /quiz service returned invalid JSON/.test(error.message),
    )
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
  /* Connection errors include the underlying cause/code (e.g. connect ECONNREFUSED). */
  await assert.rejects(
    () => callProxy({ proxyUrl: `http://127.0.0.1:${port}/v1/chat/completions` }, { model: 'quiz-auto' }, undefined),
    (error) => error !== null && /quiz service request failed: .*connect ECONNREFUSED/.test(error.message)
      && error.code === 'ECONNREFUSED',
  )
})

test('resolveOrderMode: sequential is the default, adaptive is explicit', () => {
  assert.equal(core.resolveOrderMode({}), 'sequential')
  assert.equal(core.resolveOrderMode({ orderMode: 'adaptive' }), 'adaptive')
  assert.equal(core.resolveOrderMode({ orderMode: 'SEQUENTIAL' }), 'sequential')
})

test('readFileConfig: missing or malformed files are ignored', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-config-'))
  assert.deepEqual(readFileConfig(dir), {})
  fs.writeFileSync(path.join(dir, 'config.json'), '{oops')
  assert.deepEqual(readFileConfig(dir), {})
  fs.writeFileSync(path.join(dir, 'config.json'), '{"enabled":false}')
  assert.deepEqual(readFileConfig(dir), { enabled: false })
})

test('decideFast: start / continue / letter gating follows the engine classifier', () => {
  assert.equal(decideFast({ messages: [systemMsg(), userMsg('开始做题')] }, core).fast.type, 'next')
  assert.equal(decideFast({ messages: [systemMsg(), userMsg('继续')] }, core), null)
  assert.equal(decideFast({ messages: [systemMsg(), userMsg('A')] }, core), null)
  const cont = decideFast({ messages: [systemMsg(), userMsg('继续做题')] }, core)
  assert.equal(cont === null ? null : cont.fast.type, 'next',
    '继续做题 is an explicit start (closed/skipped proof card button)')
  assert.equal(cont.fast.noLesson, true, '继续做题 must request a question directly')
  const answer = decideFast({
    messages: [systemMsg(), userMsg('开始做题'), assistantMsg('📝 题目…'), userMsg('B')],
  }, core)
  assert.equal(answer.fast.type, 'answer')
  assert.equal(answer.fast.letter, 'B')
  assert.equal(decideFast({
    messages: [systemMsg(), userMsg('开始做题'), assistantMsg('x'), toolMsg('tool result')],
  }, core), null)
})

test('readIssuedQuestion reads issued_qid from the engine state', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-issued-'))
  assert.equal(readIssuedQuestion(dir), '', 'missing state file reads as no issued question')
  fs.writeFileSync(path.join(dir, 'default.json'), JSON.stringify({ issued_qid: 'I.1.subset-3', issued_code: 'code.x' }))
  assert.equal(readIssuedQuestion(dir), 'I.1.subset-3', 'directory form reads default.json')
  assert.equal(readIssuedQuestion(path.join(dir, 'default.json')), 'I.1.subset-3', 'file form reads the same state')
  fs.writeFileSync(path.join(dir, 'default.json'), JSON.stringify({ issued_qid: null }))
  assert.equal(readIssuedQuestion(dir), '', 'a cleared issued_qid reads as empty')
  fs.writeFileSync(path.join(dir, 'default.json'), '{oops')
  assert.equal(readIssuedQuestion(dir), '', 'malformed state must not throw')
})

test('quiz-open state gate: letters and 继续 route fast without a start phrase', () => {
  /* 对话里没有「开始做题」（重启 / 截断历史），但引擎 state 里还留着已发出的题。 */
  const letterMessages = [systemMsg(), userMsg('B')]
  assert.equal(decideFast({ messages: letterMessages }, core), null,
    'without priorStart or quizOpen a bare letter stays with the model')
  const openLetter = decideFast({ messages: letterMessages }, core, { quizOpen: true })
  assert.ok(openLetter !== null, 'quizOpen must let the issued question be answered')
  assert.equal(openLetter.fast.type, 'answer')
  assert.equal(openLetter.fast.letter, 'B')
  assert.equal('qid' in openLetter.fast, false, 'a hand-typed bare letter must not carry a qid')

  /* #359: a tagged answer (`> <qid>\n<letter>`, what an option click sends) carries
   * the clicked qid and is gated like a bare letter (priorStart / quizOpen). */
  const taggedMessages = [systemMsg(), userMsg('> I.1.sdiff-3\nB')]
  assert.equal(decideFast({ messages: taggedMessages }, core), null,
    'without priorStart or quizOpen a tagged answer stays with the model')
  const openTagged = decideFast({ messages: taggedMessages }, core, { quizOpen: true })
  assert.ok(openTagged !== null, 'quizOpen must let a tagged answer route fast')
  assert.equal(openTagged.fast.type, 'answer')
  assert.equal(openTagged.fast.letter, 'B')
  assert.equal(openTagged.fast.index, 2)
  assert.equal(openTagged.fast.qid, 'I.1.sdiff-3', 'a tagged answer must carry the clicked qid')
  const priorStartTagged = decideFast({
    messages: [systemMsg(), userMsg('开始做题'), assistantMsg('📝 题目…'), userMsg('> I.1.sdiff-3\nB')],
  }, core)
  assert.ok(priorStartTagged !== null, 'priorStart must let a tagged answer route fast')
  assert.equal(priorStartTagged.fast.type, 'answer')
  assert.equal(priorStartTagged.fast.qid, 'I.1.sdiff-3')

  const continueMessages = [systemMsg(), userMsg('继续')]
  assert.equal(decideFast({ messages: continueMessages }, core), null,
    '没有开始口令也没有已发题时，「继续」仍交主模型')
  const openContinue = decideFast({ messages: continueMessages }, core, { quizOpen: true })
  assert.ok(openContinue !== null, 'quizOpen must let 继续 route fast')
  assert.equal(openContinue.fast.type, 'next')

  for (const word of ['继续做题', '继续练习', '继续答题', '接着做题', '继续做', '继续练']) {
    const decision = decideFast({ messages: [systemMsg(), userMsg(word)] }, core)
    assert.ok(decision !== null && decision.fast.type === 'next', word + ' must be a quiz opener')
    assert.equal(decision.fast.noLesson, true, word + ' means the learner wants a question directly')
  }

  /* 其它做题回合（explain / skip / back）同样由 priorStart 或 quizOpen 放行。 */
  assert.equal(decideFast({ messages: [systemMsg(), userMsg('给点提示')] }, core), null)
  assert.equal(decideFast({ messages: [systemMsg(), userMsg('给点提示')] }, core, { quizOpen: true }).fast.type, 'explain')
  assert.equal(decideFast({ messages: [systemMsg(), userMsg('上一题')] }, core), null)
  assert.equal(decideFast({ messages: [systemMsg(), userMsg('上一题')] }, core, { quizOpen: true }).fast.type, 'back')

  /* map / code-next still work in any session; proof actions keep their own gate. */
  assert.equal(decideFast({ messages: [systemMsg(), userMsg('进度')] }, core).fast.type, 'map')
  assert.equal(decideFast({ messages: [systemMsg(), userMsg('代码题')] }, core).fast.type, 'code-next')
  const proofHint = '> set-theory/I.11/unit30-lattices/inf_empty_iff_top · 提示'
  assert.equal(decideFast({ messages: [systemMsg(), userMsg(proofHint)] }, core, { quizOpen: true }), null,
    'a proof action still needs proofIssued even when quizOpen')
  const proofSwitch = decideFast({ messages: [systemMsg(), userMsg('> I.1.subset-1 · 转证明题')] }, core, { quizOpen: true })
  assert.equal(proofSwitch.fast.type, 'proof-switch', 'explicit proof start keeps its own gate')
  /* #361：手打「> 题号 + 换行 + 转证明」与题卡【转证明】按钮同属显式开局动作，
   * 不需要 priorStart / 在飞证明；fromQid 取消息里的题号。 */
  for (const typed of ['> I.11.symdiff-4\n\n转证明', '> I.11.symdiff-4\n转证明题', '> I.11.symdiff-4\n转成证明']) {
    const typedSwitch = decideFast({ messages: [systemMsg(), userMsg(typed)] }, core)
    assert.ok(typedSwitch !== null, JSON.stringify(typed) + ' must route fast without any prior start')
    assert.equal(typedSwitch.fast.type, 'proof-switch', JSON.stringify(typed))
    assert.equal(typedSwitch.fast.fromQid, 'I.11.symdiff-4', JSON.stringify(typed))
  }
  assert.equal(decideFast({ messages: [systemMsg(), userMsg('> I.11.symdiff-4\n转证明题怎么做')] }, core), null,
    'a question/sentence after the tag still goes to the model')
})

test('decideFast: map only on an exact short progress command, never a sentence containing 进度', () => {
  const exact = ['进度', '看看进度', '学习地图', '学到哪了']
  for (const text of exact) {
    const decision = decideFast({ messages: [systemMsg(), userMsg(text)] }, core)
    assert.ok(decision !== null && decision.fast.type === 'map', text + ' must be a map command')
  }
  const sentence = '请创建产品agent和老师agent两个人，另一个根据学生水平调整课程进度'
  assert.equal(decideFast({ messages: [systemMsg(), userMsg(sentence)] }, core), null,
    'a sentence that merely contains 进度 must fall through to the model')
  for (const text of ['下一题', '下一道', '换一题', '再来一道']) {
    const decision = decideFast({ messages: [systemMsg(), userMsg(text)] }, core)
    assert.ok(decision !== null && decision.fast.type === 'next', text + ' must open a quiz session')
    assert.equal(decision.fast.noLesson, true, text + ' should request a question directly')
  }
})

test('isLoopRequestShape: frozen, purpose-less, session-scoped requests only', () => {
  assert.equal(isLoopRequestShape(Object.freeze({ messages: [userMsg('x')], sessionId: 's1', provider: 'p', model: 'm' })), true)
  assert.equal(isLoopRequestShape({ messages: [userMsg('x')], sessionId: 's1' }), false)
  assert.equal(isLoopRequestShape(Object.freeze({ messages: [userMsg('x')], sessionId: 's1', purpose: 'compaction' })), false)
})

test('composeReplyText: learn_card tool calls become a display-only fence', () => {
  const reply = composeReplyText({
    choices: [{
      message: {
        role: 'assistant',
        content: '✅ 对了！',
        tool_calls: [{
          type: 'function',
          function: { name: 'learn_card', arguments: JSON.stringify({ kind: 'question', payload: { stem: '下一题' } }) },
        }],
      },
    }],
  })
  assert.match(reply, /^✅ 对了！\n\n```learn-card\n/)
  const json = reply.slice(reply.indexOf('```learn-card\n') + '```learn-card\n'.length, reply.lastIndexOf('\n```'))
  assert.deepEqual(JSON.parse(json), { kind: 'question', payload: { stem: '下一题' } })
  assert.equal(composeReplyText({ choices: [{ message: { content: '纯文本' } }] }), '纯文本')
  assert.equal(composeReplyText({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name: 'other' } }] } }] }), '')
})

test('createProofTranslator: 翻译降档 low，模型不支持 effort 时回退不传', async () => {
  const calls = []
  const makeCtx = (failOnEffort) => ({
    llm: {
      stream(options) {
        calls.push(options)
        return (async function* () {
          if (failOnEffort && options.reasoningEffort !== undefined) {
            throw new Error('provider "p" model "m" does not support reasoning effort "low"')
          }
          yield { type: 'text-delta', text: '{"step":"  intro x","note":"x"}' }
        })()
      },
    },
  })
  const base = { provider: 'p', model: 'm', system: 's', messages: [{ role: 'user', content: [] }], reasoningEffort: 'low' }

  const ok = await createProofTranslator(makeCtx(false))(base)
  assert.ok(ok.includes('intro x'))
  assert.equal(calls[0].reasoningEffort, 'low', 'translate must run at low effort')

  calls.length = 0
  const fallback = await createProofTranslator(makeCtx(true))(base)
  assert.ok(fallback.includes('intro x'), 'unsupported effort must fall back to the default')
  assert.equal(calls.length, 2)
  assert.equal(calls[0].reasoningEffort, 'low')
  assert.equal(calls[1].reasoningEffort, undefined)

  calls.length = 0
  await createProofTranslator(makeCtx(false))({ ...base, reasoningEffort: undefined })
  assert.equal(calls[0].reasoningEffort, undefined, 'no effort marker ⇒ do not force low')
})

test('in-process quiz service + fence reply + letter grading', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-quiz-'))
  const service = await core.startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dataDir, 'quiz'),
    runDir: path.join(dataDir, 'logs'),
    cardsMode: 'learn',
  })
  try {
    const settings = { proxyUrl: `${service.url}/v1/chat/completions`, timeoutMs: 20000 }
    const first = [systemMsg(), userMsg('开始做题')]
    assert.equal(decideFast({ messages: first }, core).fast.type, 'next')
    const startReply = composeReplyText(await callProxy(settings, {
      model: 'quiz-auto', stream: false, tools: [LEARN_CARD_TOOL_DECLARATION],
      messages: toProxyMessages({ sessionId: 'unit-test', messages: first }, core),
    }, undefined))
    assert.match(startReply, /```learn-card\n/)
    const startCard = JSON.parse(startReply.match(/```learn-card\n([\s\S]*?)\n```/)[1])
    assert.equal(startCard.kind, 'question')
    assert.equal(startCard.payload.options.length, 4)
    assert.equal(startCard.payload.path.mode, 'sequential', 'the default path mode is sequential')
    assert.ok(startCard.payload.path.level >= 1 && startCard.payload.path.levelTotal >= 1,
      'the card must carry its level')
    assert.ok(startCard.payload.path.unitTotal >= 1, 'the card must carry the unit count')

    /* Pick the actually-correct letter from the bank instead of assuming "A":
     * the bank was revised (2026-11-27) and answer positions moved. */
    const stateFile = path.join(dataDir, 'quiz', 'default.json')
    const issuedQid = JSON.parse(fs.readFileSync(stateFile, 'utf8')).issued_qid
    const bank = JSON.parse(fs.readFileSync(
      path.join(REPO, 'courses/set-theory/knowledge/data/questions.json'), 'utf8'))
    const issuedQuestion = bank.questions.find((question) => question.id === issuedQid)
    assert.ok(issuedQuestion !== undefined, 'issued question must exist in the bank: ' + issuedQid)
    const correctLetter = 'ABCD'[Number(issuedQuestion.answer) - 1]
    const second = [systemMsg(), userMsg('开始做题'), assistantMsg(startReply), userMsg(correctLetter)]
    assert.equal(decideFast({ messages: second }, core).fast.type, 'answer')
    const answerReply = composeReplyText(await callProxy(settings, {
      model: 'quiz-auto', stream: false, tools: [LEARN_CARD_TOOL_DECLARATION],
      messages: toProxyMessages({ sessionId: 'unit-test', messages: second }, core),
    }, undefined))
    assert.match(answerReply, /```learn-card\n/)

    /* Progress / hotspot card: the engine snapshots become a display-only payload. */
    const progress = await core.buildProgressCardPayload(service.app, stateFile)
    assert.ok(progress !== null, 'progress payload must exist after one answer')
    assert.ok(progress.summary.asked >= 1, 'progress must count the answered question')
    assert.ok(Array.isArray(progress.chapters) && progress.chapters.length > 0, 'chapter progress missing')
    assert.ok(Array.isArray(progress.heatRows) && progress.heatRows.length > 0, 'mastery heat rows missing')
    assert.ok(Array.isArray(progress.hotspots), 'hotspots must be an array')
    assert.ok(Array.isArray(progress.recent) && progress.recent.length >= 1, 'recent answers missing')
    /* C9.5 learning map fields come from engine.py map (one source of truth). */
    assert.ok(Number(progress.summary.kpsTotal) > 0, 'learning map KP total missing')
    /* v2（#138）：一题后该 KP 还是「探针中」，不算已解、更不算薄弱。 */
    assert.equal(Number(progress.summary.solvedKps), 0, 'one answer must not count a solved KP')
    assert.ok(Number(progress.summary.probingKps) >= 1, 'learning map must count the probing KP')
    assert.equal(Number(progress.summary.weakKps), 0, 'one answer must not count a weak KP')
    assert.ok(Number(progress.summary.codeTotal) > 0, 'learning map must merge code-exercise totals')
    assert.ok(progress.chapters.every((chapter) => 'solved' in chapter && 'todo' in chapter && 'weak' in chapter),
      'chapter progress must carry learning-map counts')

    /* 「进度」 is a fast-path map turn that returns the progress card. */
    const progressMessages = [systemMsg(), userMsg('进度')]
    assert.equal(decideFast({ messages: progressMessages }, core).fast.type, 'map')
    const progressText = composeReplyText(await callProxy(settings, {
      model: 'quiz-auto', stream: false, tools: [LEARN_CARD_TOOL_DECLARATION],
      messages: toProxyMessages({ sessionId: 'unit-test', messages: progressMessages }, core),
    }, undefined))
    const progressFence = progressText.match(/```learn-card\n([\s\S]*?)\n```/)
    assert.ok(progressFence, 'progress turn must return a learn-card fence: ' + progressText.slice(0, 200))
    const progressCard = JSON.parse(progressFence[1])
    assert.equal(progressCard.kind, 'progress')
    assert.ok(progressCard.payload.summary.asked >= 1)
  } finally {
    await service.close()
  }
})

test('stale guard self-heals a diverged issued question instead of looping (#270)', async () => {
  /* 2026-12-10 实测 #270：本地状态里 `issued_qid` 的题已在历史里答过 ⇒ 引擎恢复时把它
   * 换掉（reason 不是 resume）⇒ 判分守卫判 stale ⇒ 回「这道题已更新」并重发 ⇒ 再答再
   * stale（无限循环）。守卫必须：清掉旧 issued、发一次「状态已重置」+ 新题，且**下一次
   * 作答必须判分成功**；同一个 issued 连续第二次仍拿不到 resume ⇒ 响亮失败，不许再 stale。 */
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-stale-'))
  const service = await core.startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dataDir, 'quiz'),
    runDir: path.join(dataDir, 'logs'),
    cardsMode: 'learn',
  })
  const stateFile = path.join(dataDir, 'quiz', 'default.json')
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  const writeState = (state) => fs.writeFileSync(stateFile, JSON.stringify(state))
  const bank = JSON.parse(fs.readFileSync(
    path.join(REPO, 'courses/set-theory/knowledge/data/questions.json'), 'utf8'))
  const letterOf = (qid) => {
    const question = bank.questions.find((item) => item.id === qid)
    assert.ok(question !== undefined, 'issued question must exist in the bank: ' + qid)
    return 'ABCD'[Number(question.answer) - 1]
  }
  let history = [systemMsg()]
  const send = async (text) => {
    history = [...history, userMsg(text)]
    const reply = composeReplyText(await callProxy({
      proxyUrl: `${service.url}/v1/chat/completions`,
      timeoutMs: 20000,
    }, {
      model: 'quiz-auto', stream: false, tools: [LEARN_CARD_TOOL_DECLARATION],
      messages: toProxyMessages({ sessionId: 'stale-guard', messages: history }, core),
    }, undefined))
    history = [...history, assistantMsg(reply)]
    return reply
  }
  try {
    const start = await send('开始做题')
    assert.match(start, /```learn-card\n/, 'the first turn must issue a question card')
    const firstQid = readState().issued_qid
    assert.equal(typeof firstQid, 'string', 'the first question must be issued')
    const graded = await send(letterOf(firstQid))
    assert.match(graded, /✅/, 'the correct letter must be graded: ' + graded.slice(0, 200))
    assert.doesNotMatch(graded, /这道题已更新/, 'the fresh question must not be stale')
    let state = readState()
    assert.ok(state.history.some((entry) => entry.qid === firstQid), 'the answer must be recorded')

    /* 旧状态分叉：issued 指回一道**已答过**的题（正是 #270 的现场）。 */
    state.issued_qid = firstQid
    writeState(state)
    const reset = await send('A')
    assert.match(reset, /状态已重置/, 'a diverged issued question must be reset once: ' + reset.slice(0, 200))
    assert.doesNotMatch(reset, /这道题已更新/, 'the stale text must not be the recovery path')
    const stateAfterReset = readState()
    const retryQid = stateAfterReset.issued_qid
    assert.equal(typeof retryQid, 'string', 'the reset must issue a fresh question')
    assert.notEqual(retryQid, firstQid, 'the fresh question must replace the answered one')

    /* 同一个 issued 连续第二次拿不到 resume ⇒ 响亮失败（禁止两轮以上同一句 stale 文案）。 */
    const divergedAgain = { ...stateAfterReset, issued_qid: firstQid }
    writeState(divergedAgain)
    const loud = await send('A')
    assert.match(loud, /没能自动恢复/, 'a repeated divergence must fail loudly: ' + loud.slice(0, 200))
    assert.doesNotMatch(loud, /状态已重置/, 'the reset notice must appear at most once per divergence')

    /* 自愈后的**第二次作答必须判分成功**（修复前这里仍会 stale）。 */
    writeState(stateAfterReset)
    const gradedAfterReset = await send(letterOf(retryQid))
    assert.doesNotMatch(gradedAfterReset, /这道题已更新/, 'the answer after a reset must be graded, not stale: '
      + gradedAfterReset.slice(0, 200))
    assert.match(gradedAfterReset, /✅/, 'the answer after a reset must advance: '
      + gradedAfterReset.slice(0, 200))
    const finalState = readState()
    assert.ok(finalState.history.filter((entry) => entry.qid === retryQid).length === 1,
      'the post-reset answer must be recorded exactly once')
  } finally {
    await service.close()
  }
})

test('classifyFast: 给点提示 / 我不知道 are local explain requests, not answers (#315)', () => {
  for (const text of ['给点提示', '给个提示', '来点提示', '给点思路', '给些提示', '提示一下', '提示下', '我不知道']) {
    const fast = core.classifyFast('quiz-auto', text)
    assert.ok(fast !== null && fast.type === 'explain', text + ' must be a local explain request, got ' + JSON.stringify(fast))
  }
  for (const text of ['给点提示这题怎么做', '我不知道这题怎么做', '给点提示吧我想想这道题']) {
    assert.equal(core.classifyFast('quiz-auto', text), null, 'longer sentences must stay with the model: ' + text)
  }
})

test('classifyFast: 上一题 is a read-only review request', () => {
  for (const text of ['上一题', '回到刚才那道题', '回看上一题']) {
    const fast = core.classifyFast('quiz-auto', text)
    assert.equal(fast.type, 'back', text + ' must route to review')
  }
})

test('classifyFast: 证明卡反馈前缀走主模型', () => {
  const feedback = '反馈证明卡 bug（set-theory/I.11/unit30-lattices/inf_empty_iff_top，阶段 2）：目标里的 h 不在作用域'
  assert.equal(core.classifyFast('quiz-auto', feedback), null)
  const messages = [
    { role: 'system', content: [{ type: 'text', text: 'sokonanoda-dsh/host-test' }] },
    { role: 'user', content: [{ type: 'text', text: feedback }] },
  ]
  assert.equal(decideFast({ messages }, core, { proofIssued: true, quizOpen: true }), null,
    'feedback about a proof card must reach the main model, never the fast path')
})

test('question tag: 点编号插入的那行只做 anchor，不吞正常分类', () => {
  assert.deepEqual(core.parseQuestionTag('> I.1.sdiff-3'), { qid: 'I.1.sdiff-3', rest: '' })
  assert.deepEqual(
    core.parseQuestionTag('> I.1.sdiff-3\n\n这题为什么选 B？'),
    { qid: 'I.1.sdiff-3', rest: '这题为什么选 B？' },
  )
  assert.deepEqual(
    core.parseQuestionTag('> I.1.sdiff-3 · 题面'),
    { qid: 'I.1.sdiff-3', rest: '' },
    '题号 tag（`> <题号> · 题面`）也是题号 anchor（#297）',
  )
  assert.equal(core.parseQuestionTag('随便聊聊'), null, 'plain text is not a tag')
  assert.equal(core.parseQuestionTag('> 引用一段文字'), null, '普通引用不是题目 tag')

  const onlyTag = core.classifyFast('quiz-auto', '> I.1.sdiff-3')
  assert.deepEqual(onlyTag, { type: 'explain', qid: 'I.1.sdiff-3' }, '只发 tag 等于讲讲这道题')

  const explain = core.classifyFast('quiz-auto', '> I.1.sdiff-3\n\n讲讲这题')
  assert.equal(explain.type, 'explain')
  assert.equal(explain.qid, 'I.1.sdiff-3', 'explain must anchor the tagged question')

  const answer = core.classifyFast('quiz-auto', '> I.1.sdiff-3\n\nB')
  assert.deepEqual(answer, { type: 'answer', letter: 'B', index: 2, qid: 'I.1.sdiff-3' },
    'tag + letter must carry the tagged qid (#359)')

  /* #359: a hand-typed bare letter carries NO qid key (legacy compatibility); the
   * client only adds the tag when it actually sends `> <qid>\n<letter>`. */
  const bare = core.classifyFast('quiz-auto', 'B')
  assert.deepEqual(bare, { type: 'answer', letter: 'B', index: 2 }, 'bare letter must stay qid-less')
  assert.equal('qid' in bare, false, 'bare letter must not carry a qid key')

  assert.equal(core.classifyFast('quiz-auto', '> I.1.sdiff-3\n\n随便聊聊'), null,
    'tag + 普通闲聊仍交给模型')
})

test('formatFeedback: 题号/你的选择 first line only with details; legacy callers unchanged (#359)', () => {
  const answer = (correct, answerIndex, answerText) => ({
    kind: 'choice',
    correct,
    feedback: {
      answerIndex,
      answerText,
      why: '解析文字',
      source: 'units/I.1/unit60-compl-algebra.sokonanoda:58',
    },
  })
  const correct = answer(true, 1, '`h`')
  const wrong = answer(false, 2, '`g`')

  /* The 题号 line is its own paragraph: a blank line follows it so DSH markdown
   * (single newlines collapse) keeps it visually separate from the grade block. */
  const taggedCorrect = core.formatFeedback(correct, { qid: 'I.1.compl-4', letter: 'A' })
  const lines = taggedCorrect.split('\n')
  assert.equal(lines[0], '题号：I.1.compl-4 · 你的选择：A', 'first line must name 题号 + 你的选择')
  assert.equal(lines[1], '', 'the 题号 line must be its own paragraph (blank line after it)')
  assert.match(lines[2], /^✅ 对了！/, 'existing 对了 line must stay right after the blank line')
  assert.equal(lines[3], '正确答案：A. `h`', 'existing 正确答案 line must stay unchanged')
  assert.equal(lines[4], '解析：解析文字', 'existing 解析 line must stay unchanged')
  assert.match(lines[5], /^出处：\[units\/I\.1\/unit60-compl-algebra\.sokonanoda:58\]/,
    'existing 出处 line must stay unchanged')
  assert.equal(lines.length, 6, 'no extra lines beyond the 题号 paragraph + existing feedback block')

  const taggedWrong = core.formatFeedback(wrong, { qid: 'I.1.compl-4', letter: 'D' })
  const wrongLines = taggedWrong.split('\n')
  assert.equal(wrongLines[0], '题号：I.1.compl-4 · 你的选择：D', 'wrong feedback opens with 题号 + 你的选择')
  assert.equal(wrongLines[1], '', 'wrong feedback also keeps the 题号 paragraph separate')
  assert.match(wrongLines[2], /^差一点。/, 'existing 差一点 line must stay right after the blank line')
  assert.equal(wrongLines[3], '正确答案：B. `g`', 'existing 正确答案 line must stay unchanged')

  const qidOnly = core.formatFeedback(correct, { qid: 'I.1.compl-4' })
  const qidOnlyLines = qidOnly.split('\n')
  assert.equal(qidOnlyLines[0], '题号：I.1.compl-4', 'qid without a letter prints 题号 only')
  assert.equal(qidOnlyLines[1], '', 'qid-only 题号 line is its own paragraph too')
  assert.match(qidOnlyLines[2], /^✅ 对了！/)
  assert.doesNotMatch(qidOnly, /你的选择/, 'no letter ⇒ no 你的选择 segment')

  const legacy = core.formatFeedback(correct)
  assert.doesNotMatch(legacy, /题号：/, 'legacy callers with no details must keep the old output')
  assert.match(legacy.split('\n')[0], /^✅ 对了！/, 'legacy first line is still the 对了 line')
  assert.equal(legacy.split('\n').length, 4, 'legacy output keeps its four existing lines')
})

async function reachChoiceQuestionCard(ask, fenceOf) {
  let reply = await ask(['开始做题'])
  for (let round = 0; round < 8; round += 1) {
    const card = fenceOf(reply)
    if (card !== null && card.kind === 'question' && Array.isArray(card.payload.options) && card.payload.options.length > 0) {
      return card
    }
    reply = await ask(['继续'])
  }
  return null
}

test('question tag: 只发 tag 出知识卡（不换题/不写 history），tag+字母照常判分', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-tag-'))
  const service = await core.startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dataDir, 'quiz'),
    runDir: path.join(dataDir, 'logs'),
    cardsMode: 'learn',
  })
  const stateFile = path.join(dataDir, 'quiz', 'default.json')
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  const fenceOf = (reply) => {
    const match = reply.match(/```learn-card\n([\s\S]*?)\n```/)
    return match === null ? null : JSON.parse(match[1])
  }
  const ask = async (texts) => composeReplyText(await callProxy({
    proxyUrl: `${service.url}/v1/chat/completions`, timeoutMs: 20000,
  }, {
    model: 'quiz-auto', stream: false, tools: [LEARN_CARD_TOOL_DECLARATION],
    messages: toProxyMessages({ sessionId: 'tag-test', messages: [systemMsg(), ...texts.map((text) => userMsg(text))] }, core),
  }, undefined))
  try {
    const card = await reachChoiceQuestionCard(ask, fenceOf)
    assert.ok(card !== null, 'quiz should reach a choice question card')
    const qid = card.payload.code
    assert.match(qid, /^I\./, 'question card must carry its engine id')
    const before = readState()
    assert.equal(before.issued_qid, qid)

    /* 只发 tag：出这道题的知识卡，anchor 是 tag 里的题号；不推进、不写 history。 */
    const explainCard = fenceOf(await ask(['> ' + qid]))
    assert.ok(explainCard !== null && explainCard.kind === 'knowledge',
      '只发 tag 必须回知识卡，got ' + JSON.stringify(explainCard && explainCard.kind))
    const afterExplain = readState()
    assert.equal(afterExplain.issued_qid, before.issued_qid, '讲解不得换题')
    assert.equal(afterExplain.history.length, before.history.length, '讲解不得写 history')

    /* anchor = tag 里的题号：换一道**别的**题号，出的必须是那道题的知识卡
     * （拿引擎 explain 的同一份输出当 oracle），且 issued 题不变。 */
    const otherQid = 'I.9.family-3'
    assert.notEqual(otherQid, qid)
    const expectedOther = JSON.parse(execFileSync('python3', [
      path.join(REPO, 'courses', 'set-theory', 'knowledge', 'engine.py'),
      'explain', '--state', stateFile, '--qid', otherQid,
    ], { encoding: 'utf8' }))
    assert.equal(expectedOther.ok, true, 'engine must be able to explain ' + otherQid)
    const otherCard = fenceOf(await ask(['> ' + otherQid]))
    assert.ok(otherCard !== null && otherCard.kind === 'knowledge',
      'tag 另一个题号必须回知识卡')
    assert.equal(otherCard.payload.id, expectedOther.card.id,
      'tag explain 的 anchor 必须是 tag 里的题号，不是当前 issued 题')
    const afterOther = readState()
    assert.equal(afterOther.issued_qid, before.issued_qid, 'tag 讲别的题不得换当前题')
    assert.equal(afterOther.history.length, before.history.length, 'tag 讲别的题不得写 history')

    /* tag + 正确字母：照常判分（不吞 tag、不吞答案）。 */
    const bank = JSON.parse(fs.readFileSync(
      path.join(REPO, 'courses', 'set-theory', 'knowledge', 'data', 'questions.json'), 'utf8',
    ))
    const question = (bank.questions || bank).find((entry) => entry.id === qid)
    assert.ok(question !== undefined, 'the issued question must exist in the bank: ' + qid)
    const letter = 'ABCD'[Number(question.answer) - 1]
    const answerReply = await ask(['> ' + qid + '\n' + letter])
    assert.ok(!answerReply.includes('再想一次'), 'a correct tagged answer must grade, not hint')
    const afterAnswer = readState()
    assert.equal(afterAnswer.history.length, before.history.length + 1,
      'tag + letter must be recorded as a normal answer')
    assert.ok(afterAnswer.issued_qid !== qid || fenceOf(answerReply) !== null,
      'normal answer must advance or re-issue a question')
  } finally {
    await service.close()
  }
})

test('question tag: tag + 其它文字交给模型，不在本地当开放题作答', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-tag-model-'))
  const service = await core.startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dataDir, 'quiz'),
    runDir: path.join(dataDir, 'logs'),
    cardsMode: 'learn',
    upstream: 'http://127.0.0.1:1/v1/chat/completions', // 立刻 ECONNREFUSED ⇒ 慢路径 502
    /* CI 干净机上没有 ~/.dsh/.credentials.yaml；不给个占位 key，慢路径会在
     * `if (!app.apiKey)` 直接 500（missing_api_key），到不了 fetch ⇒ 502。 */
    apiKey: 'test-key',
  })
  const stateFile = path.join(dataDir, 'quiz', 'default.json')
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  const fenceOf = (reply) => {
    const match = reply.match(/```learn-card\n([\s\S]*?)\n```/)
    return match === null ? null : JSON.parse(match[1])
  }
  const ask = async (texts) => composeReplyText(await callProxy({
    proxyUrl: `${service.url}/v1/chat/completions`, timeoutMs: 20000,
  }, {
    model: 'quiz-auto', stream: false, tools: [LEARN_CARD_TOOL_DECLARATION],
    messages: toProxyMessages({ sessionId: 'tag-model-test', messages: [systemMsg(), ...texts.map((text) => userMsg(text))] }, core),
  }, undefined))
  try {
    const card = await reachChoiceQuestionCard(ask, fenceOf)
    assert.ok(card !== null, 'quiz should reach a choice question card')
    const qid = card.payload.code
    const before = readState()
    let forwarded = null
    try {
      await ask(['> ' + qid + '\n随便聊聊'])
      forwarded = false
    } catch (error) {
      forwarded = error
    }
    assert.ok(forwarded !== null && forwarded !== false && /502/.test(String(forwarded.message)),
      'tag + 其它文字必须交给慢模型（这里上游不可达 ⇒ 502），got ' + String(forwarded))
    const after = readState()
    assert.equal(after.issued_qid, before.issued_qid, 'tag + 其它文字不得判分/换题')
    assert.equal(after.history.length, before.history.length, 'tag + 其它文字不得写 history')
  } finally {
    await service.close()
  }
})

test('composeReplyText: card sources gain sidebar file coordinates', () => {
  const reply = composeReplyText({
    choices: [{
      message: {
        content: '',
        tool_calls: [{
          type: 'function',
          function: {
            name: 'learn_card',
            arguments: JSON.stringify({
              kind: 'knowledge',
              payload: { title: '量词换序', source: 'units/I.2/unit07-functions.sokonanoda:194' },
            }),
          },
        }],
      },
    }],
  })
  const match = reply.match(/```learn-card\n([\s\S]*?)\n```/)
  assert.ok(match !== null, 'composeReplyText must emit a learn-card fence')
  const card = JSON.parse(match[1])
  const link = card.payload.sourceLink
  assert.ok(link !== null && typeof link === 'object', 'sourceLink missing')
  assert.equal(link.line, 194)
  assert.equal(link.relativePath, 'courses/set-theory/units/I.2/unit07-functions.sokonanoda')
  assert.ok(link.path.endsWith('/courses/set-theory/units/I.2/unit07-functions.sokonanoda'))
})

test('decideFast: a freeform message is forwarded only while an open question card is on screen', () => {
  const openCard = '```learn-card\n' + JSON.stringify({
    kind: 'question',
    payload: { questionKind: 'short', stem: '用一句话解释：为什么证 `A ⊆ B` 只需要一个方向？' },
  }) + '\n```'
  const choiceCard = '```learn-card\n' + JSON.stringify({
    kind: 'question',
    payload: { stem: '选一个', options: [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }] },
  }) + '\n```'
  const openAnswer = '因为 ⊆ 展开是一条箭头，对所有元素单向推出。'
  const openDecision = decideFast({
    messages: [systemMsg(), assistantMsg(openCard), userMsg(openAnswer)],
  }, core)
  assert.equal(openDecision.fast.type, 'open', 'freeform after an open card must be graded locally')
  const choiceDecision = decideFast({
    messages: [systemMsg(), assistantMsg(choiceCard), userMsg(openAnswer)],
  }, core)
  assert.equal(choiceDecision, null, 'freeform after a choice card is not a local answer')
})

test('buildLearnQuestionCard: non-choice questions become open cards with no options', () => {
  const short = {
    id: 'I.1.open-1', kind: 'short', chapter: 'I.1', unit: '② 子集、空集与包含三律',
    prompt: '用一句话解释：为什么证 `A ⊆ B` 只需要一个方向？',
  }
  const toolCall = core.buildLearnQuestionCard(short, null)
  const args = JSON.parse(toolCall.function.arguments)
  assert.equal(args.kind, 'question')
  assert.equal(args.payload.questionKind, 'short')
  assert.deepEqual(args.payload.options, [])
  assert.equal(args.payload.stem, short.prompt)
  assert.equal(args.payload.code, short.id, 'payload.code must carry the engine question id (issue #161)')
})

test('buildLearnQuestionCard: choice cards keep the engine id as payload.code on the first line', () => {
  const choice = {
    id: 'I.9.family-3', kind: 'choice', chapter: 'I.9', unit: '⑨ 集族',
    prompt: '设 `I` 是集族，……', options: ['A 项', 'B 项', 'C 项', 'D 项'],
  }
  const args = JSON.parse(core.buildLearnQuestionCard(choice, null).function.arguments)
  assert.equal(args.payload.code, choice.id, 'payload.code must be the engine qid')
  assert.equal(Object.keys(args.payload)[0], 'code', 'code must be the first payload field (card id line)')
  assert.equal(args.payload.stem, choice.prompt)
})

test('progress numbering is unified to one layer: 章 · 单元 · 第 x/y 题', () => {
  const pathInfo = {
    mode: 'sequential', chapter: 'I.1', unit: '集合与隶属', unitIndex: 3, unitTotal: 275,
    level: 2, levelTotal: 5, levelDone: 1, levelSize: 5, questionIndex: 7, questionTotal: 12,
  }
  const line = core.formatPathLine(pathInfo)
  assert.equal(line, 'I.1 · 集合与隶属 · 第 7/12 题', 'formatPathLine must render one unified layer')
  assert.ok(!line.includes('关'), 'the old level wording must be gone: ' + line)
  assert.ok(!line.includes('/275'), 'the old unit tally must be gone: ' + line)
  assert.equal(core.formatPathLine({ ...pathInfo, mode: 'adaptive' }), '', 'only sequential mode gets a path line')
  assert.equal(core.formatPathLine(null), '')
  assert.equal(core.formatPathLine({ mode: 'sequential', chapter: 'I.1', unit: '集合与隶属' }), 'I.1 · 集合与隶属',
    'without a question tally the line keeps chapter and unit only')
  const position = core.formatPosition({ ...pathInfo, prevUnit: '上一单元', nextUnit: '下一单元' })
  assert.ok(position.startsWith('📍 集合与隶属 · 第 7/12 题'), position)
  assert.ok(position.includes('上一站：上一单元') && position.includes('下一站：下一单元'), position)
  assert.ok(!position.includes('275'), 'global unit index must not be shown: ' + position)
  const question = { id: 'I.1.q7', kind: 'choice', chapter: 'I.1', unit: '集合与隶属', prompt: '题目？', options: ['甲', '乙', '丙', '丁'] }
  const args = JSON.parse(core.buildLearnQuestionCard(question, null, pathInfo).function.arguments)
  assert.equal(args.payload.path.mode, 'sequential')
  assert.equal(args.payload.path.level, 2, 'the path object keeps level fields for other consumers')
  assert.equal(args.payload.path.questionIndex, 7)
  assert.equal(args.payload.path.questionTotal, 12)
})

test('questionCardPayload: engine question → client question card payload', () => {
  const question = {
    id: 'I.1.q7', kind: 'choice', chapter: 'I.1', unit: '集合与隶属',
    prompt: '题目？', options: ['甲项', '乙项', '丙项', '丁项'],
  }
  const position = { chapter: 'I.1', unit: '集合与隶属', unitIndex: 3, unitTotal: 275, questionIndex: 7, questionTotal: 12 }
  const pathInfo = {
    mode: 'sequential', chapter: 'I.1', unit: '集合与隶属', unitIndex: 3, unitTotal: 275,
    level: 2, levelTotal: 5, levelDone: 1, levelSize: 5, questionIndex: 7, questionTotal: 12,
  }
  const payload = core.questionCardPayload(question, position, pathInfo)
  assert.equal(payload.code, 'I.1.q7')
  assert.equal(payload.chapter, 'I.1')
  assert.equal(payload.unit, '集合与隶属')
  assert.equal(payload.stem, question.prompt)
  assert.deepEqual(payload.options, [
    { key: 'A', text: '甲项' }, { key: 'B', text: '乙项' }, { key: 'C', text: '丙项' }, { key: 'D', text: '丁项' },
  ])
  assert.equal(payload.path.mode, 'sequential')
  assert.equal(payload.path.chapter, 'I.1')
  assert.equal(payload.path.unit, '集合与隶属')
  assert.equal(payload.path.unitIndex, 3)
  assert.equal(payload.path.unitTotal, 275)
  assert.equal(payload.path.questionIndex, 7)
  assert.equal(payload.path.questionTotal, 12)
  assert.equal(payload.path.level, 2)
  const args = JSON.parse(core.buildLearnQuestionCard(question, position, pathInfo).function.arguments)
  assert.equal(args.kind, 'question')
  assert.deepEqual(args.payload.path, payload.path, 'the learn-card path payload must stay the full object')
  assert.equal(core.questionCardPayload(question, position, null).path, undefined, 'non-sequential cards carry no path')
  const open = core.questionCardPayload({ id: 'I.1.open-1', kind: 'short', prompt: '解释一下', options: [] }, null, null)
  assert.equal(open.questionKind, 'short')
  assert.deepEqual(open.options, [])
})

test('questionCardPayload (index): engine question + decision → client question card payload', () => {
  const question = {
    id: 'I.11.bounds-4',
    chapter: 'I.11',
    unit: '㉙ 上界、下界与确界',
    prompt: '用 `isSup_intro` 证 `IsSup α r A b` 必须交出什么？',
    options: ['甲', '乙', '丙', '丁'],
  }
  const decision = { path: { unitIndex: 245, unitTotal: 275, questionIndex: 4, questionTotal: 13 } }
  const payload = questionCardPayload(question, decision)
  assert.equal(payload.code, 'I.11.bounds-4')
  assert.equal(payload.stem, question.prompt)
  assert.deepEqual(payload.options.map((option) => option.key), ['A', 'B', 'C', 'D'])
  assert.equal(payload.questionNo, 4)
  assert.equal(payload.unitNo, 245)
  assert.equal(questionCardPayload(null, decision), null)
})

test('card mode: first wrong choice hints and re-sends the same card; second wrong grades and advances', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-retry-'))
  const service = await core.startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dataDir, 'quiz'),
    runDir: path.join(dataDir, 'logs'),
    cardsMode: 'learn',
  })
  const stateFile = path.join(dataDir, 'quiz', 'default.json')
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  const fenceOf = (reply) => {
    const match = reply.match(/```learn-card\n([\s\S]*?)\n```/)
    return match === null ? null : JSON.parse(match[1])
  }
  const ask = async (texts) => composeReplyText(await callProxy({
    proxyUrl: `${service.url}/v1/chat/completions`, timeoutMs: 20000,
  }, {
    model: 'quiz-auto', stream: false, tools: [LEARN_CARD_TOOL_DECLARATION],
    messages: toProxyMessages({ sessionId: 'retry-test', messages: [systemMsg(), ...texts.map((text) => userMsg(text))] }, core),
  }, undefined))
  try {
    const startReply = await ask(['开始做题'])
    const startCard = fenceOf(startReply)
    assert.equal(startCard.kind, 'question')
    let currentStem = startCard.payload.stem

    /* Find a wrong letter: on a correct answer the engine advances to the next
     * question; on the first wrong answer it must hint WITHOUT advancing. */
    let found = null
    for (let round = 0; round < 6 && found === null; round += 1) {
      for (const letter of ['A', 'B', 'C', 'D']) {
        const before = readState()
        const reply = await ask([letter])
        if (reply.includes('再想一次')) {
          found = { letter, reply, before, stem: currentStem }
          break
        }
        const nextCard = fenceOf(reply)
        if (nextCard !== null && nextCard.kind === 'question') currentStem = nextCard.payload.stem
      }
      if (found === null) {
        const nextReply = await ask(['下一题'])
        const nextCard = fenceOf(nextReply)
        if (nextCard !== null && nextCard.kind === 'question') currentStem = nextCard.payload.stem
      }
    }
    assert.ok(found !== null, 'expected at least one wrong choice to trigger the retry path')
    const afterRetry = readState()
    assert.equal(afterRetry.issued_qid, found.before.issued_qid, 'a hinted retry must not advance the issued question')
    assert.equal(afterRetry.history.length, found.before.history.length, 'a hinted retry must not record history')
    assert.match(found.reply, /💡/, 'retry feedback must carry a hint')
    const retryCard = fenceOf(found.reply)
    assert.ok(retryCard !== null && retryCard.kind === 'question', 'retry must re-send the same question card')
    assert.equal(retryCard.payload.stem, found.stem, 'retry card must be the same question')

    const secondReply = await ask([found.letter])
    assert.ok(!secondReply.includes('再想一次'), 'second wrong attempt must grade normally, not hint again')
    const afterSecond = readState()
    assert.equal(afterSecond.history.length, found.before.history.length + 1, 'second wrong attempt must be recorded')
    assert.ok(afterSecond.issued_qid !== found.before.issued_qid || fenceOf(secondReply) !== null,
      'second wrong attempt must advance or re-issue a question')
  } finally {
    await service.close()
  }
})

test('card mode: 下一题 replays an unanswered question instead of advancing', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-replay-'))
  const service = await core.startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dataDir, 'quiz'),
    runDir: path.join(dataDir, 'logs'),
    cardsMode: 'learn',
  })
  const stateFile = path.join(dataDir, 'quiz', 'default.json')
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  const fenceOf = (reply) => {
    const match = reply.match(/```learn-card\n([\s\S]*?)\n```/)
    return match === null ? null : JSON.parse(match[1])
  }
  const ask = async (texts) => composeReplyText(await callProxy({
    proxyUrl: `${service.url}/v1/chat/completions`, timeoutMs: 20000,
  }, {
    model: 'quiz-auto', stream: false, tools: [LEARN_CARD_TOOL_DECLARATION],
    messages: toProxyMessages({ sessionId: 'replay-test', messages: [systemMsg(), ...texts.map((text) => userMsg(text))] }, core),
  }, undefined))
  try {
    let startReply = await ask(['开始做题'])
    let startCard = fenceOf(startReply)
    for (let i = 0; i < 3 && (startCard === null || startCard.kind !== 'question'); i += 1) {
      startReply = await ask(['继续'])
      startCard = fenceOf(startReply)
    }
    assert.ok(startCard !== null && startCard.kind === 'question', 'quiz should reach a question')
    const firstStem = startCard.payload.stem
    const firstQid = readState().issued_qid

    const replayReply = await ask(['下一题'])
    assert.match(replayReply, /还没作答/, 'plain 下一题 must explain that the current question is still open')
    const replayCard = fenceOf(replayReply)
    assert.ok(replayCard !== null && replayCard.kind === 'question')
    assert.equal(replayCard.payload.stem, firstStem, 'plain 下一题 must replay the same question')
    assert.equal(readState().issued_qid, firstQid, 'replaying must not advance')

    const explainReply = await ask(['我不知道'])
    const explainCard = fenceOf(explainReply)
    assert.ok(explainCard !== null && explainCard.kind === 'knowledge', '我不知道 must return a knowledge card')
    const afterExplain = await ask(['下一题'])
    const afterExplainCard = fenceOf(afterExplain)
    assert.equal(afterExplainCard.payload.stem, firstStem, '下一题 after a knowledge card must return to the unanswered question')

    const forcedReply = await ask(['换一题'])
    const forcedCard = fenceOf(forcedReply)
    assert.ok(forcedCard !== null && forcedCard.kind === 'question')
    assert.notEqual(forcedCard.payload.stem, firstStem, '换一题 must advance even while the current question is open')
  } finally {
    await service.close()
  }
})

test('card mode: 上一题 re-opens the previous question as a read-only review', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-back-'))
  const service = await core.startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dataDir, 'quiz'),
    runDir: path.join(dataDir, 'logs'),
    cardsMode: 'learn',
  })
  const stateFile = path.join(dataDir, 'quiz', 'default.json')
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  const fenceOf = (reply) => {
    const match = reply.match(/```learn-card\n([\s\S]*?)\n```/)
    return match === null ? null : JSON.parse(match[1])
  }
  const ask = async (texts) => composeReplyText(await callProxy({
    proxyUrl: `${service.url}/v1/chat/completions`, timeoutMs: 20000,
  }, {
    model: 'quiz-auto', stream: false, tools: [LEARN_CARD_TOOL_DECLARATION],
    messages: toProxyMessages({ sessionId: 'back-test', messages: [systemMsg(), ...texts.map((text) => userMsg(text))] }, core),
  }, undefined))
  try {
    let first = null
    let firstCode = ''
    let reply = await ask(['开始做题'])
    for (let i = 0; i < 3; i += 1) {
      const card = fenceOf(reply)
      if (card !== null && card.kind === 'question') { first = card.payload.stem; firstCode = card.payload.code; break }
      reply = await ask(['继续'])
    }
    assert.ok(first !== null, 'quiz should reach a question card')
    assert.match(firstCode, /^I\./, 'the first question card must carry its engine id (payload.code)')
    await ask(['换一题'])
    const before = readState()
    const reviewReply = await ask(['上一题'])
    const reviewCard = fenceOf(reviewReply)
    assert.ok(reviewCard !== null && reviewCard.kind === 'question', 'review must re-send a question card')
    assert.equal(reviewCard.payload.review, true, 'previous card must be marked as a review')
    assert.equal(reviewCard.payload.stem, first, 'review must show the previous question')
    assert.equal(reviewCard.payload.code, firstCode, 'review card must keep the same id line (issue #161)')
    assert.ok(typeof reviewCard.payload.correctKey === 'string' && 'ABCD'.includes(reviewCard.payload.correctKey))
    assert.ok(typeof reviewCard.payload.why === 'string' && reviewCard.payload.why !== '', 'review must carry the explanation')
    const after = readState()
    assert.equal(after.issued_qid, before.issued_qid, 'review must not advance the issued question')
    assert.equal(after.history.length, before.history.length, 'review must not record history')
  } finally {
    await service.close()
  }
})

test('card mode: 不懂 / 给点提示 / 我不知道 return a knowledge card without advancing', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-knowledge-'))
  const service = await core.startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dataDir, 'quiz'),
    runDir: path.join(dataDir, 'logs'),
    cardsMode: 'learn',
  })
  const stateFile = path.join(dataDir, 'quiz', 'default.json')
  const ask = async (texts) => composeReplyText(await callProxy({
    proxyUrl: `${service.url}/v1/chat/completions`, timeoutMs: 20000,
  }, {
    model: 'quiz-auto', stream: false, tools: [LEARN_CARD_TOOL_DECLARATION],
    messages: toProxyMessages({ sessionId: 'knowledge-test', messages: [systemMsg(), ...texts.map((text) => userMsg(text))] }, core),
  }, undefined))
  try {
    await ask(['开始做题'])
    const before = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    const cardIds = new Set(JSON.parse(fs.readFileSync(
      path.join(REPO, 'courses', 'set-theory', 'knowledge', 'data', 'cards.json'), 'utf8',
    )).cards.map((entry) => entry.id))
    /* #315：选项末行「给点提示」与旧词「我不知道」都走 explain 知识卡；不判分、不换题。 */
    for (const phrase of ['不懂', '给点提示', '给个提示', '我不知道']) {
      const explainReply = await ask([phrase])
      assert.match(explainReply, /```learn-card\n/, phrase + ' must return a learn-card fence')
      const card = JSON.parse(explainReply.match(/```learn-card\n([\s\S]*?)\n```/)[1])
      assert.equal(card.kind, 'knowledge', phrase + ' must return a knowledge card')
      assert.equal(typeof card.payload.title, 'string')
      const keepId = typeof card.payload.id === 'string' && card.payload.id !== ''
        && (cardIds.has(card.payload.id) || /^explain-/.test(card.payload.id))
      assert.ok(keepId, 'knowledge card payload must keep its engine card id (card id line, issue #161)')
      const after = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
      assert.equal(after.issued_qid, before.issued_qid, phrase + ' must not advance the question')
      assert.equal((after.history || []).length, (before.history || []).length, phrase + ' must not record history')
    }
  } finally {
    await service.close()
  }
})

test('legacy text knowledge card renders every section and item (cards=false path)', () => {
  const card = {
    kicker: '卷 I · I.9 集族',
    title: '广义积 · Set.pi',
    oneLiner: '一句话也要留着。',
    definition: { lang: 'lean', code: 'def Set.pi (ι α : Type) (A : ι → Set α) : Set (ι → α)' },
    sections: [
      { heading: '段一', kind: 'list', items: ['a', 'b', 'c', 'd', 'e', 'f'] },
      { heading: '段二', kind: 'paragraph', text: '这一段必须出现' },
      { heading: '段三', kind: 'list', items: ['g'] },
      { heading: '段四', kind: 'table', columns: ['条件', '人话'], rows: [['非自反', '`a < a` 永远不成立'], ['传递', 'a < b、b < c ⇒ a < c']] },
    ],
    source: 'lib/SUnion.sokonanoda:115',
  }
  const rendered = core.renderKnowledgeCard({ ok: true, kind: 'knowledge-card', card })
  for (const heading of ['段一', '段二', '段三', '段四']) {
    assert.ok(rendered.includes(heading), 'text knowledge card lost section ' + heading)
  }
  for (const item of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) {
    assert.ok(rendered.includes('- ' + item), 'text knowledge card lost list item ' + item)
  }
  assert.ok(rendered.includes('这一段必须出现'), 'text knowledge card lost the paragraph section')
  assert.ok(rendered.includes('| 条件 | 人话 |') && rendered.includes('| --- | --- |'),
    'text knowledge card lost the table header')
  assert.ok(rendered.includes('| 非自反 | `a < a` 永远不成立 |'), 'text knowledge card lost table rows')
  assert.ok(rendered.includes('一句话也要留着。'), 'oneLiner must stay visible')
  assert.ok(rendered.includes('def Set.pi'), 'definition code must stay visible')
  assert.ok(rendered.includes('lib/SUnion.sokonanoda:115'), 'source must stay visible')
  assert.ok(rendered.indexOf('段一') < rendered.indexOf('段二')
    && rendered.indexOf('段二') < rendered.indexOf('段三')
    && rendered.indexOf('段三') < rendered.indexOf('段四'), 'legacy card must keep engine section order')
})

test('card mode: an open question card retries with missed points, then grades and advances', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-open-'))
  const service = await core.startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dataDir, 'quiz'),
    runDir: path.join(dataDir, 'logs'),
    cardsMode: 'learn',
  })
  const stateFile = path.join(dataDir, 'quiz', 'default.json')
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  const fenceOf = (reply) => {
    const match = reply.match(/```learn-card\n([\s\S]*?)\n```/)
    return match === null ? null : JSON.parse(match[1])
  }
  const ask = async (texts) => composeReplyText(await callProxy({
    proxyUrl: `${service.url}/v1/chat/completions`, timeoutMs: 20000,
  }, {
    model: 'quiz-auto', stream: false, tools: [LEARN_CARD_TOOL_DECLARATION],
    messages: toProxyMessages({ sessionId: 'open-test', messages: [systemMsg(), ...texts.map((text) => userMsg(text))] }, core),
  }, undefined))
  try {
    const startReply = await ask(['开始做题'])
    assert.ok(fenceOf(startReply) !== null, 'quiz should start with a question card')
    /* Seed a deterministic open question instead of relying on a random draw. */
    const seeded = readState()
    seeded.issued_qid = 'I.1.open-1'
    seeded.issued_card = null
    fs.writeFileSync(stateFile, JSON.stringify(seeded))

    const before = readState()
    const retryReply = await ask(['这是随便写的一句'])
    assert.match(retryReply, /还没答全/, 'incomplete open answer must ask for a retry')
    assert.ok(!retryReply.includes('参考：'), 'retry must not reveal the reference answer yet')
    const retryCard = fenceOf(retryReply)
    assert.ok(retryCard !== null && retryCard.kind === 'question', 'retry must re-send the open question card')
    assert.equal(retryCard.payload.questionKind, 'short')
    assert.equal(retryCard.payload.stem, '用一句话解释：为什么证 `A ⊆ B` 只需要一个方向？')
    const afterRetry = readState()
    assert.equal(afterRetry.issued_qid, 'I.1.open-1', 'open retry must not advance the question')
    assert.equal(afterRetry.history.length, before.history.length, 'open retry must not record history')

    const secondReply = await ask(['这是随便写的一句'])
    assert.ok(!secondReply.includes('还没答全'), 'second incomplete attempt must grade normally')
    assert.match(secondReply, /参考：/, 'second attempt should reveal the reference answer')
    assert.ok(fenceOf(secondReply) !== null, 'graded open answer should come with the next card')
    const afterSecond = readState()
    assert.equal(afterSecond.history.length, before.history.length + 1, 'attempts are recorded as one final answer only')
    assert.ok(afterSecond.issued_qid !== 'I.1.open-1', 'graded open answer must advance the question')
  } finally {
    await service.close()
  }
})

test('decideFast: 代码题 opens a session; fenced code is local only with an issued exercise', () => {
  const codeCommand = decideFast({ messages: [systemMsg(), userMsg('代码题')] }, core)
  assert.equal(codeCommand.fast.type, 'code-next', '代码题 must be a fast command even without prior start')
  const fence = '看我的证明：\n```lean\ntheorem foo : True := by\n  trivial\n```'
  const withoutIssued = decideFast({ messages: [systemMsg(), userMsg(fence)] }, core)
  assert.equal(withoutIssued, null, 'fenced code without an issued exercise must reach the model')
  const withIssued = decideFast({ messages: [systemMsg(), userMsg(fence)] }, core, { codeIssued: true })
  assert.equal(withIssued.fast.type, 'code', 'fenced code with an issued exercise must be graded locally')
  assert.equal(core.extractFencedCode('no fence'), null)
  assert.equal(core.extractFencedCode(fence).includes('theorem foo'), true)
})

test('card mode: 代码题 issues a real dataset exercise; wrong, retry and pass use the real kernel', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-code-'))
  const service = await core.startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dataDir, 'quiz'),
    runDir: path.join(dataDir, 'logs'),
    cardsMode: 'learn',
  })
  const stateFile = path.join(dataDir, 'quiz', 'default.json')
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  const fenceOf = (reply) => {
    const match = reply.match(/```learn-card\n([\s\S]*?)\n```/)
    return match === null ? null : JSON.parse(match[1])
  }
  const ask = async (texts) => composeReplyText(await callProxy({
    proxyUrl: `${service.url}/v1/chat/completions`, timeoutMs: 30000,
  }, {
    model: 'quiz-auto', stream: false, tools: [LEARN_CARD_TOOL_DECLARATION],
    messages: toProxyMessages({ sessionId: 'code-test', messages: [systemMsg(), ...texts.map((text) => userMsg(text))] }, core),
  }, undefined))
  try {
    const issueReply = await ask(['代码题'])
    const codeCard = fenceOf(issueReply)
    assert.ok(codeCard !== null, '代码题 must return a learn-card fence: ' + issueReply.slice(0, 200))
    assert.equal(codeCard.kind, 'code')
    assert.equal(typeof codeCard.payload.id, 'string')
    assert.ok(codeCard.payload.template.includes('sorry'), 'code card must show the template with sorry')
    assert.ok(Array.isArray(codeCard.payload.hints) && codeCard.payload.hints.length >= 1, 'code card must show hints')
    assert.equal(codeCard.payload.solution, undefined, 'the solution must never reach the card')
    const issued = codeCard.payload.id
    assert.equal(readState().issued_code, issued, 'issuing a code card must set issued_code')

    const record = datasetRecord(issued)
    assert.ok(record !== undefined, 'issued exercise must exist in the dataset: ' + issued)

    /* 1) wrong submission: kernel diagnostic, no mark-code, same exercise retryable. */
    const wrongCode = '```lean\n' + String(record.template).replace('sorry', 'exact h') + '\n```'
    const wrongReply = await ask(['代码题', wrongCode])
    assert.match(wrongReply, /还没通过/)
    assert.match(wrongReply, /诊断/)
    assert.ok(!wrongReply.includes('```learn-card\n'), 'feedback is text, not a fake card')
    const afterWrong = readState()
    assert.equal(afterWrong.issued_code, issued, 'a failed submission must keep the exercise issued')
    assert.ok(!afterWrong.code_done || afterWrong.code_done[issued] !== true, 'a failed submission must not mark it solved')

    /* 2) retry the SAME exercise with the dataset solution: real kernel passes + progress. */
    const correctCode = '```lean\n' + String(record.solution) + '\n```'
    const passReply = await ask(['代码题', wrongCode, correctCode])
    assert.match(passReply, /通过/)
    assert.match(passReply, /checked/)
    const afterPass = readState()
    assert.equal(afterPass.issued_code, null, 'a passing submission must clear issued_code')
    assert.equal(afterPass.code_done[issued], true, 'a passing submission must be recorded by mark-code')
    assert.ok(passReply.includes('已解 1 道代码练习'), 'pass feedback must show progress: ' + passReply)

    /* 3) skip the next code exercise: recorded as skipped, not solved. */
    const nextReply = await ask(['代码题'])
    const nextCard = fenceOf(nextReply)
    assert.ok(nextCard !== null && nextCard.kind === 'code')
    const nextId = nextCard.payload.id
    assert.notEqual(nextId, issued, 'the next code exercise must be different')
    const skipReply = await ask(['跳过这道代码题'])
    assert.match(skipReply, /跳过/)
    const afterSkip = readState()
    assert.equal(afterSkip.issued_code, null, 'skip-code must clear issued_code')
    assert.equal(afterSkip.code_done[nextId], 'skipped', 'skip-code must record skipped')
  } finally {
    await service.close()
  }
})

test('card mode: code grading infrastructure failure returns 503 so the Host can fall back', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-code-fail-'))
  const service = await core.startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dataDir, 'quiz'),
    runDir: path.join(dataDir, 'logs'),
    cardsMode: 'learn',
    codeGradeTimeoutMs: 1,
    codeComposeTimeoutMs: 1,
  })
  const ask = async (texts) => callProxy({
    proxyUrl: `${service.url}/v1/chat/completions`, timeoutMs: 30000,
  }, {
    model: 'quiz-auto', stream: false, tools: [LEARN_CARD_TOOL_DECLARATION],
    messages: toProxyMessages({ sessionId: 'code-fail-test', messages: [systemMsg(), ...texts.map((text) => userMsg(text))] }, core),
  }, undefined)
  try {
    const issue = await ask(['代码题'])
    const card = JSON.parse(composeReplyText(issue).match(/```learn-card\n([\s\S]*?)\n```/)[1])
    await assert.rejects(
      () => ask(['代码题', '```lean\n' + card.payload.template + '\n```']),
      /HTTP 503/,
      'grading infrastructure failure must surface as 503 (Host falls back to next())',
    )
  } finally {
    await service.close()
  }
})

test('apply(): /sokonanoda-fast-think gates the fast path per session; quiz hits fast only after opt-in', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-apply-'))
  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  try {
    assert.equal(host.listeners.length, 1, 'expected one llm/stream listener')
    assert.equal(host.tools.length, 1, 'expected one tool')
    assert.equal(host.tools[0].name, 'sokonanoda_fast_think')
    assert.equal(host.commands.length, 1, 'expected one /sokonanoda-fast-think command')
    assert.equal(host.commands[0].name, 'sokonanoda-fast-think')
    assert.ok(!JSON.stringify(host.tools).includes('learn_card'), 'cards must be display-only: no learn_card tool')

    /* Default OFF: even a quiz opener falls through to the model. */
    const quizRequest = () => Object.freeze({
      provider: 'opencode-go-7',
      model: 'deepseek-v4.1-flash',
      messages: [systemMsg(), userMsg('开始做题')],
      sessionId: 'apply-test',
      signal: new AbortController().signal,
    })
    const offSlow = slowStream()
    await collect(host.listeners[0](quizRequest(), offSlow))
    assert.equal(offSlow.called, true, 'fast path must stay off until the session opts in')

    /* Both callers share one switch: the learner's command and the agent's tool. */
    const command = (sessionId, rawInput) => host.commands[0].handler({
      agent: { session: { id: sessionId } }, rawInput,
    })
    const statusBefore = command('apply-test', ' status')
    assert.equal(statusBefore.kind, 'success')
    assert.match(statusBefore.text, /已关闭/)

    /* The agent tool cannot toggle without a session identity, and never guesses one. */
    const contextless = await host.tools[0].execute({ action: 'enable' }, {})
    assert.equal(contextless.ok, false)
    assert.match(contextless.error, /session/i)

    /* Agent toggles on the explicit learner request: sokonanoda_fast_think enable. */
    const toolEnabled = await host.tools[0].execute(
      { action: 'enable' },
      { agent: { session: { id: 'apply-test' } } },
    )
    assert.equal(toolEnabled.ok, true)
    assert.equal(toolEnabled.enabledSession, true)
    assert.equal(toolEnabled.sessionId, 'apply-test')
    const sessionsFile = path.join(dataDir, 'sessions.json')
    assert.equal(JSON.parse(fs.readFileSync(sessionsFile, 'utf8'))['apply-test'], true, 'switch must persist')
    assert.match(command('apply-test', ' status').text, /已开启/, 'the human command sees the agent toggle')

    const fastSlow = slowStream()
    const chunks = await collect(host.listeners[0](quizRequest(), fastSlow))
    const reply = chunks.filter((chunk) => chunk.type === 'text-delta').map((chunk) => chunk.text).join('')
    assert.match(reply, /```learn-card\n/)
    assert.equal(fastSlow.called, false, 'enabled quiz turn must not reach the model')
    assert.equal(chunks.at(-1).type, 'finish')

    /* Another session stays off. */
    const otherSlow = slowStream()
    await collect(host.listeners[0](Object.freeze({
      provider: 'opencode-go-7', model: 'deepseek-v4.1-flash',
      messages: [systemMsg(), userMsg('开始做题')], sessionId: 'other-session',
      signal: new AbortController().signal,
    }), otherSlow))
    assert.equal(otherSlow.called, true, 'other sessions must not inherit the switch')

    /* Ordinary text in the enabled session still goes to the model. */
    const ordinary = Object.freeze({
      provider: 'opencode-go-7',
      model: 'deepseek-v4.1-flash',
      messages: [systemMsg(), userMsg('解释一下外延公理')],
      sessionId: 'apply-test',
      signal: new AbortController().signal,
    })
    const slowAgain = slowStream()
    const fallback = await collect(host.listeners[0](ordinary, slowAgain))
    assert.equal(slowAgain.called, true, 'ordinary text must reach the model')
    assert.equal(fallback.filter((chunk) => chunk.type === 'text-delta').map((chunk) => chunk.text).join(''), 'SLOW')

    /* Command errors are explicit; /sokonanoda-fast-think off disables again. */
    assert.equal(command('apply-test', ' maybe').kind, 'error')
    assert.equal(command('apply-test', ' off').kind, 'success')
    assert.equal(JSON.parse(fs.readFileSync(sessionsFile, 'utf8'))['apply-test'], undefined)
    const afterOff = slowStream()
    await collect(host.listeners[0](quizRequest(), afterOff))
    assert.equal(afterOff.called, true, 'switch off must restore the model path')

    /* sokonanoda_fast_think status reports per-session enablement; progress reads the card payload. */
    const status = await host.tools[0].execute({ action: 'status' })
    assert.equal(status.ok, true)
    assert.ok(Array.isArray(status.sessions), 'status must list enabled sessions')
    const progressTool = await host.tools[0].execute({ action: 'progress' })
    assert.equal(progressTool.ok, true)
    assert.ok(progressTool.payload !== null && progressTool.payload !== undefined, 'progress payload missing')
    assert.ok(Array.isArray(progressTool.payload.heatRows) && progressTool.payload.heatRows.length > 0, 'progress heat rows missing')
    assert.ok(progressTool.payload.summary !== null && typeof progressTool.payload.summary === 'object', 'progress summary missing')
    assert.ok(progressTool.payload.summary.unitTotal >= 1, 'progress tool must see the course units')
  } finally {
    await host.disposeAll()
  }
})

test('sokonanoda_fast_think exposes next/answer for model-decided handoff', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-tool-next-'))
  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  try {
    const tool = host.tools[0]
    for (const action of ['next', 'answer']) {
      assert.ok(tool.parameters.properties.action.enum.includes(action), 'tool enum must expose ' + action)
    }
    assert.equal(tool.parameters.properties.letter.type, 'string')
    assert.equal(tool.parameters.properties.qid.type, 'string', 'answer must accept the clicked qid (#359)')
    assert.match(tool.description, /action="next"/)
    assert.match(tool.description, /action="answer"/)

    /* 引擎里还没有已发出的题：answer 给出可执行的错误，指向 next。 */
    const missing = await tool.execute({ action: 'answer', letter: 'A' })
    assert.equal(missing.ok, false)
    assert.match(missing.error, /没有已发出的题/)
    assert.match(missing.error, /next/)

    /* next：直接调引擎出题，返回 learn-card 卡 + 选项/题干文本。 */
    const next = await tool.execute({ action: 'next' })
    assert.equal(next.ok, true, 'next must succeed: ' + JSON.stringify(next))
    assert.equal(next.action, 'next')
    assert.equal(next.kind, 'question')
    assert.equal(next.card.kind, 'question')
    assert.equal(next.payload.code, next.card.payload.code)
    assert.equal(next.payload.options.length, 4, 'next must return a 4-option question payload')
    assert.match(next.fence, /^```learn-card\n/, 'the learn-card fence must be returned')
    assert.match(next.text, /^题号：/, 'the plain text must name the question id')
    assert.match(next.text, /A\. /, 'the plain text must list option A')
    assert.match(next.text, /D\. /, 'the plain text must list option D')
    const stateFile = path.join(dataDir, 'quiz', 'default.json')
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    assert.equal(state.issued_qid, next.payload.code, 'next must issue the question in the engine state')
    assert.equal(readIssuedQuestion(path.join(dataDir, 'quiz')), next.payload.code)

    /* answer：按字母判卷，再 advance 取下一题（反馈 + 下一张卡）。 */
    const bank = JSON.parse(fs.readFileSync(
      path.join(REPO, 'courses/set-theory/knowledge/data/questions.json'), 'utf8'))
    const issued = bank.questions.find((question) => question.id === next.payload.code)
    assert.ok(issued !== undefined, 'issued question must exist in the bank')
    const correctLetter = 'ABCD'[Number(issued.answer) - 1]
    const answered = await tool.execute({ action: 'answer', letter: correctLetter })
    assert.equal(answered.ok, true, 'answer must succeed: ' + JSON.stringify(answered))
    assert.equal(answered.action, 'answer')
    assert.equal(answered.qid, next.payload.code)
    assert.equal(answered.letter, correctLetter)
    assert.equal(answered.correct, true)
    assert.ok(answered.feedback !== null && typeof answered.feedback === 'object', 'answer must return feedback')
    assert.match(answered.feedbackText, /对了|正确答案/, 'feedback text must render the grade')
    assert.equal(answered.card.kind, 'question')
    assert.notEqual(answered.payload.code, next.payload.code, 'answer must advance to the next question')
    assert.match(answered.fence, /^```learn-card\n/)
    assert.equal(readIssuedQuestion(path.join(dataDir, 'quiz')), answered.payload.code)
    const rendered = tool.output.render({ action: 'answer' }, answered)[0].text
    assert.match(rendered, /learn-card/, 'render must carry the next card fence')
    assert.match(rendered, /对了|正确答案/, 'render must carry the grade feedback')
    assert.match(rendered, /题号：/, 'render must carry the next question text')

    /* 非法字母给出可读错误，不改状态。 */
    const bad = await tool.execute({ action: 'answer', letter: 'Z' })
    assert.equal(bad.ok, false)
    assert.match(bad.error, /A\/B\/C\/D/)
    assert.equal(readIssuedQuestion(path.join(dataDir, 'quiz')), answered.payload.code, 'bad letter must not change state')

    /* #359：qid 校验 —— 旧题号（next 已推进到下一题）不判分、不写 history、不推进；
     * 与当前 issued 一致的 qid 正常判分并在 feedbackText 首行写 题号 + 你的选择；
     * 不带 qid 沿用旧行为（按当前题判分），feedbackText 同样带题号。 */
    const currentQid = readIssuedQuestion(path.join(dataDir, 'quiz'))
    assert.equal(currentQid, answered.payload.code, 'the tool answer must leave the next question issued')
    const beforeQid = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    const stale = await tool.execute({ action: 'answer', letter: 'A', qid: next.payload.code })
    assert.equal(stale.ok, false, 'a qid mismatch must not grade: ' + JSON.stringify(stale))
    assert.equal(stale.action, 'answer')
    assert.equal(stale.stale, true)
    assert.equal(stale.expectedQid, next.payload.code, 'stale result must echo the clicked qid')
    assert.equal(stale.qid, currentQid, 'stale result must report the current qid')
    assert.ok(stale.error.includes('你点的是 ' + next.payload.code), 'stale error must name the clicked qid: ' + stale.error)
    assert.ok(stale.error.includes('当前已经换到 ' + currentQid), 'stale error must name the current qid: ' + stale.error)
    assert.ok(stale.error.includes('没有记分'), 'stale error must say 没有记分: ' + stale.error)
    const afterStale = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    assert.equal(afterStale.history.length, beforeQid.history.length, 'stale qid must not write history')
    assert.deepEqual(afterStale.history, beforeQid.history, 'stale qid must not touch history')
    assert.equal(afterStale.issued_qid, currentQid, 'stale qid must not advance')

    const currentQuestion = bank.questions.find((question) => question.id === currentQid)
    assert.ok(currentQuestion !== undefined, 'current issued question must exist in the bank')
    const currentLetter = 'ABCD'[Number(currentQuestion.answer) - 1]
    const qidGraded = await tool.execute({ action: 'answer', letter: currentLetter, qid: currentQid })
    assert.equal(qidGraded.ok, true, 'matching qid must grade: ' + JSON.stringify(qidGraded))
    assert.equal(qidGraded.action, 'answer')
    assert.equal(qidGraded.qid, currentQid)
    assert.equal(qidGraded.feedbackText.split('\n')[0], '题号：' + currentQid + ' · 你的选择：' + currentLetter,
      'matching-qid feedbackText must open with 题号 + 你的选择')
    assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).history.length, beforeQid.history.length + 1,
      'matching qid must record exactly one history entry')

    const legacyQid = readIssuedQuestion(path.join(dataDir, 'quiz'))
    assert.notEqual(legacyQid, currentQid, 'grading with qid must advance to the next question')
    const legacyQuestion = bank.questions.find((question) => question.id === legacyQid)
    assert.ok(legacyQuestion !== undefined, 'legacy question must exist in the bank')
    const legacyLetter = 'ABCD'[Number(legacyQuestion.answer) - 1]
    const legacy = await tool.execute({ action: 'answer', letter: legacyLetter })
    assert.equal(legacy.ok, true, 'answer without qid must still grade the current question: ' + JSON.stringify(legacy))
    assert.equal(legacy.qid, legacyQid)
    assert.equal(legacy.feedbackText.split('\n')[0], '题号：' + legacyQid + ' · 你的选择：' + legacyLetter,
      'legacy (no qid) feedbackText must still open with 题号 + 你的选择')
  } finally {
    await host.disposeAll()
  }
})

test('apply(): quizOpen state gate lets letters and 继续 route fast without a start phrase', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-quiz-open-'))
  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  const sessionId = 'quiz-open-gate'
  const request = (messages) => Object.freeze({
    provider: 'opencode-go-7', model: 'deepseek-v4.1-flash', messages, sessionId,
    signal: new AbortController().signal,
  })
  const textOfChunks = (chunks) => chunks
    .filter((chunk) => chunk.type === 'text-delta').map((chunk) => chunk.text).join('')
  try {
    host.commands[0].handler({ agent: { session: { id: sessionId } }, rawInput: 'on' })
    const startText = textOfChunks(await collect(host.listeners[0](
      request([systemMsg(), userMsg('开始做题')]), slowStream())))
    const startCard = JSON.parse(startText.match(/```learn-card\n([\s\S]*?)\n```/)[1])
    const qid = startCard.payload.code
    const bank = JSON.parse(fs.readFileSync(
      path.join(REPO, 'courses/set-theory/knowledge/data/questions.json'), 'utf8'))
    const issued = bank.questions.find((question) => question.id === qid)
    assert.ok(issued !== undefined, 'start card must carry a bank question id')
    const correctLetter = 'ABCD'[Number(issued.answer) - 1]

    /* 模拟重启/截断历史：对话里没有「开始做题」，但引擎 state 里还有 issued_qid。 */
    const answerSlow = slowStream()
    const answerText = textOfChunks(await collect(host.listeners[0](
      request([systemMsg(), userMsg(correctLetter)]), answerSlow)))
    assert.equal(answerSlow.called, false, 'quizOpen must route the bare letter to the fast path')
    assert.match(answerText, /```learn-card\n/, 'graded answer must return the next card')
    assert.match(answerText, /对了|正确答案/, 'graded answer must carry feedback')

    const continueSlow = slowStream()
    const continueText = textOfChunks(await collect(host.listeners[0](
      request([systemMsg(), userMsg('继续')]), continueSlow)))
    assert.equal(continueSlow.called, false, 'quizOpen must route 继续 to the fast path')
    assert.match(continueText, /```learn-card\n/, '继续 must re-send the issued question card')

    /* 反向验证：没有 quizOpen 也没有开始口令时，「继续」仍交主模型。 */
    fs.rmSync(path.join(dataDir, 'quiz', 'default.json'), { force: true })
    const controlSlow = slowStream()
    const controlText = textOfChunks(await collect(host.listeners[0](
      request([systemMsg(), userMsg('继续')]), controlSlow)))
    assert.equal(controlSlow.called, true, 'without priorStart or quizOpen, 继续 stays with the model')
    assert.equal(controlText, 'SLOW')
  } finally {
    await host.disposeAll()
  }
})

test('apply(): 证明在飞时短提示命令走 proof-hint，开放式 explain（给点思路）仍交主模型（#315/#357）', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-proof-hint-'))
  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  const sessionId = 'proof-hint-315'
  const request = (messages) => Object.freeze({
    provider: 'opencode-go-7', model: 'deepseek-v4.1-flash', messages, sessionId,
    signal: new AbortController().signal,
  })
  const textOfChunks = (chunks) => chunks
    .filter((chunk) => chunk.type === 'text-delta').map((chunk) => chunk.text).join('')
  const stateFile = path.join(dataDir, 'quiz', 'default.json')
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  try {
    host.commands[0].handler({ agent: { session: { id: sessionId } }, rawInput: 'on' })
    /* 1) 开始做题 → 选择题卡 */
    const startText = textOfChunks(await collect(host.listeners[0](
      request([systemMsg(), userMsg('开始做题')]), slowStream())))
    assert.match(startText, /```learn-card\n/)
    const startCard = JSON.parse(startText.match(/```learn-card\n([\s\S]*?)\n```/)[1])
    assert.equal(startCard.kind, 'question')
    const qid = startCard.payload.code
    assert.ok(qid !== '', 'the start turn must carry the engine question id')
    const history = [systemMsg(), userMsg('开始做题'), assistantMsg(startText)]

    /* 2) 无在飞证明：给点提示仍是本地 explain 知识卡（不交模型） */
    const hintSlow = slowStream()
    const hintText = textOfChunks(await collect(host.listeners[0](
      request([...history, userMsg('给点提示')]), hintSlow)))
    assert.equal(hintSlow.called, false, '给点提示 without a proof in flight must stay on the fast path')
    const hintCard = JSON.parse(hintText.match(/```learn-card\n([\s\S]*?)\n```/)[1])
    assert.equal(hintCard.kind, 'knowledge', '给点提示 must return a knowledge card')
    assert.equal(readState().issued_qid, qid, 'explain must keep the choice question issued')

    /* 3) 转证明 → 证明在飞（发 proof 卡），state.issued_proof 非空 */
    const switchText = textOfChunks(await collect(host.listeners[0](
      request([...history, userMsg('> ' + qid + ' · 转证明题')]), slowStream())))
    assert.match(switchText, /```learn-card\n/)
    const switchCard = JSON.parse(switchText.match(/```learn-card\n([\s\S]*?)\n```/)[1])
    assert.equal(switchCard.kind, 'proof')
    const proofId = switchCard.payload.id
    assert.ok(proofId !== '', '转证明题 must issue a proof exercise')
    assert.equal(readState().issued_proof, proofId, 'state must carry the in-flight proof')
    const proofHistory = [...history, assistantMsg(switchText)]

    /* 4) 证明在飞：#357 把 #315 的 explain 收窄为「仅短提示命令走 proof-hint」。
     * 开放式 explain（给点思路）仍交主模型，且不被 explain 抢答成旧选择题知识卡。 */
    const inProofSlow = slowStream()
    const inProofText = textOfChunks(await collect(host.listeners[0](
      request([...proofHistory, userMsg('给点思路')]), inProofSlow)))
    assert.equal(inProofSlow.called, true, '开放式 explain during an in-flight proof must fall through to the model')
    assert.equal(inProofText, 'SLOW', 'the model stream must be forwarded unchanged')
    assert.equal(readState().issued_qid, qid, 'the choice question must stay issued')
    assert.equal(readState().issued_proof, proofId, 'the proof in flight must stay issued')

    /* 5) 证明在飞：短提示命令（提示 / 给点提示）→ 本地 proof-hint 卡（0 写盘、不落模型）。 */
    const proofHintSlow = slowStream()
    const proofHintText = textOfChunks(await collect(host.listeners[0](
      request([...proofHistory, userMsg('给点提示')]), proofHintSlow)))
    assert.equal(proofHintSlow.called, false, '短提示命令 during an in-flight proof must stay on the fast path')
    assert.match(proofHintText, /```learn-card\n/, '提示 must return a learn-card')
    const proofHintCard = JSON.parse(proofHintText.match(/```learn-card\n([\s\S]*?)\n```/)[1])
    assert.equal(proofHintCard.kind, 'goal')
    assert.equal(proofHintCard.payload.problem, proofId)
    assert.equal(proofHintCard.payload.status, 'note')
    assert.ok(Array.isArray(proofHintCard.payload.hints), 'hint card carries course hints')
    assert.equal(readState().issued_qid, qid, 'proof-hint must not touch the pending choice question')
    assert.equal(readState().issued_proof, proofId, 'proof-hint must not touch the in-flight proof')
    assert.equal(readState().proof_body.length, 0, 'proof-hint must not write proof steps')
  } finally {
    await host.disposeAll()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})

/* ------------------------------------------------- #284 fallback recovery */

test('#284: quiz turns are engine-owned; the fallback reissues the engine current question without advancing', async () => {
  /* 做题回合（出题/判分/换题/跳过/回看/代码题）一律引擎所有；进度/讲解仍可 fail-open。 */
  for (const type of ['answer', 'next', 'skip', 'open', 'back', 'code', 'code-next', 'code-skip']) {
    assert.equal(core.isQuizTurnType(type), true, type + ' must be a quiz turn')
    assert.equal(isQuizTurnDecision({ fast: { type } }, core), true, type)
  }
  for (const type of ['map', 'explain', '', undefined, 'unknown']) {
    assert.equal(core.isQuizTurnType(type), false, String(type))
  }
  assert.equal(isQuizTurnDecision(null, core), false)
  assert.equal(isQuizTurnDecision({ fast: { type: 'map' } }, core), false)

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-recover-'))
  const service = await core.startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dataDir, 'quiz'),
    runDir: path.join(dataDir, 'logs'),
    cardsMode: 'learn',
  })
  try {
    /* 模拟「Host 重启过、进程内最近题缓存是空的」：恢复只能靠本地 state + 静态题库，
     * 不许再起一次引擎（那正是会超时的那一步）。 */
    const bank = JSON.parse(fs.readFileSync(
      path.join(REPO, 'courses/set-theory/knowledge/data/questions.json'), 'utf8'))
    const question = (Array.isArray(bank) ? bank : bank.questions).find((item) => item.id === 'I.1.sdiff-3')
    assert.ok(question !== undefined, 'fixture question missing: I.1.sdiff-3')
    const stateDir = path.join(dataDir, 'quiz')
    const stateFile = path.join(stateDir, 'default.json')
    fs.mkdirSync(stateDir, { recursive: true })
    fs.writeFileSync(stateFile, JSON.stringify({ version: 1, issued_qid: question.id, history: [] }))
    const messages = toProxyMessages({ sessionId: 'recover-test', messages: [systemMsg(), userMsg('继续')] }, core)

    const reply = core.buildEngineFallbackReply(service.app, messages, { type: 'answer' })
    assert.match(reply.text, /没判上/, 'the recovery text must say the turn was not graded')
    assert.match(reply.text, /以引擎为准/, 'the recovery text must defer to the engine')
    assert.equal(reply.qid, question.id)
    assert.equal(reply.card, true, 'a choice question must be re-issued as a card')
    const card = JSON.parse(reply.toolCall.function.arguments)
    assert.equal(card.kind, 'question')
    assert.equal(card.payload.code, question.id, 'the card qid must be the engine issued qid')
    assert.equal(card.payload.stem, question.prompt, 'the card must carry the real bank stem')
    assert.deepEqual(card.payload.options.map((option) => option.text), question.options,
      'the card options must be the real bank options (answer key must stay aligned)')

    const after = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    assert.equal(after.issued_qid, question.id, 'the recovery must not advance the engine question')
    assert.deepEqual(after.history, [], 'the recovery must not write quiz history')

    /* Host 半：做题回合得到恢复文本（含 learn-card 围栏），非做题回合得到 null（照旧走模型）。 */
    const recovered = quizFallbackRecovery(core, service, { fast: { type: 'answer' } }, messages)
    assert.ok(recovered !== null)
    assert.match(recovered.text, /```learn-card\n/)
    assert.equal(recovered.qid, question.id)
    assert.equal(quizFallbackRecovery(core, service, { fast: { type: 'map' } }, messages), null)
    assert.equal(quizFallbackRecovery(core, service, { fast: { type: 'explain' } }, messages), null)

    /* 代码回合：没有进程内代码题缓存时只给文本恢复（不重发选择题卡、更不交给模型）。 */
    const codeReply = core.buildEngineFallbackReply(service.app, messages, { type: 'code' })
    assert.equal(codeReply.card, false)
    assert.equal(codeReply.toolCall, null)
    assert.match(codeReply.text, /没判上/)
  } finally {
    await service.close()
  }
})

test('apply(): a timed-out quiz turn recovers to the engine current question, never the model (#284)', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-284-'))
  const host = captureHost()
  let proxyMode = 'pass'
  await apply(host.ctx, {
    dataDir,
    timeoutMs: 20000,
    /* 确定性模拟引擎超时/空回复（生产不设：config.json/bundle 里放不了函数）。 */
    proxyCall: async (settings, body, signal) => {
      if (proxyMode === 'timeout') throw new Error('The operation was aborted due to timeout')
      if (proxyMode === 'empty') return { choices: [{ message: { content: '', tool_calls: [] } }] }
      return callProxy(settings, body, signal)
    },
  })
  const sessionId = 'fallback-284'
  const request = (messages) => Object.freeze({
    provider: 'opencode-go-7', model: 'deepseek-v4.1-flash', messages, sessionId,
    signal: new AbortController().signal,
  })
  const textOfChunks = (chunks) => chunks
    .filter((chunk) => chunk.type === 'text-delta').map((chunk) => chunk.text).join('')
  const stateFile = path.join(dataDir, 'quiz', 'default.json')
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  try {
    host.commands[0].handler({ agent: { session: { id: sessionId } }, rawInput: 'on' })
    const startText = textOfChunks(await collect(host.listeners[0](
      request([systemMsg(), userMsg('开始做题')]), slowStream())))
    assert.match(startText, /```learn-card\n/)
    const startCard = JSON.parse(startText.match(/```learn-card\n([\s\S]*?)\n```/)[1])
    assert.equal(startCard.kind, 'question')
    const qid = startCard.payload.code
    assert.ok(qid !== '', 'the start turn must carry the engine qid')
    const before = readState()
    assert.equal(before.issued_qid, qid)

    const bank = JSON.parse(fs.readFileSync(
      path.join(REPO, 'courses/set-theory/knowledge/data/questions.json'), 'utf8'))
    const question = (Array.isArray(bank) ? bank : bank.questions).find((item) => item.id === qid)
    assert.ok(question !== undefined, 'issued question must exist in the bank: ' + qid)
    const letter = 'ABCD'[Number(question.answer) - 1]

    const conversation = (...msgs) => request([systemMsg(), userMsg('开始做题'), ...msgs])

    /* 1) 做题回合超时 ⇒ 不许模型兜底；重发引擎当前题（同一 qid/题面/选项），不判分不换题。 */
    proxyMode = 'timeout'
    const fallbackSlow = slowStream()
    const fallbackText = textOfChunks(await collect(host.listeners[0](
      conversation(userMsg(letter)), fallbackSlow)))
    assert.equal(fallbackSlow.called, false, 'a timed-out quiz turn must NOT fall through to the model')
    assert.doesNotMatch(fallbackText, /SLOW/)
    assert.match(fallbackText, /没判上/)
    assert.match(fallbackText, /以引擎为准/)
    const recoveredCard = JSON.parse(fallbackText.match(/```learn-card\n([\s\S]*?)\n```/)[1])
    assert.equal(recoveredCard.kind, 'question')
    assert.equal(recoveredCard.payload.code, qid, 'the recovery card must be the engine current question')
    assert.equal(recoveredCard.payload.stem, question.prompt, 'the recovery card must carry the real bank stem')
    const afterTimeout = readState()
    assert.equal(afterTimeout.issued_qid, qid, 'the fallback must not advance the question')
    assert.equal(afterTimeout.history.length, before.history.length, 'the fallback must not record history')
    const decisions = fs.readFileSync(path.join(dataDir, 'history', 'decisions.jsonl'), 'utf8')
    assert.match(decisions, /"event":"fallback"/)
    assert.match(decisions, /"mode":"recover"/)
    assert.match(decisions, /"rule":"answer"/)
    assert.ok(decisions.includes('"qid":"' + qid + '"'), 'the fallback log must name the engine qid')

    /* 2) 空回复同样恢复（不判分、不换题、不回落模型）。 */
    proxyMode = 'empty'
    const emptySlow = slowStream()
    const emptyText = textOfChunks(await collect(host.listeners[0](
      conversation(assistantMsg(fallbackText), userMsg(letter)), emptySlow)))
    assert.equal(emptySlow.called, false, 'an empty engine reply must not fall through to the model')
    const emptyCard = JSON.parse(emptyText.match(/```learn-card\n([\s\S]*?)\n```/)[1])
    assert.equal(emptyCard.payload.code, qid)

    /* 3) 超时之后继续作答仍能正常判分：题号/题面/答案键三者一致，答对会推进。 */
    proxyMode = 'pass'
    const gradeSlow = slowStream()
    const gradeText = textOfChunks(await collect(host.listeners[0](
      conversation(assistantMsg(emptyText), userMsg(letter)), gradeSlow)))
    assert.equal(gradeSlow.called, false, 'a quiz answer must be graded locally')
    assert.match(gradeText, /对了|正确答案/)
    const graded = readState()
    assert.ok(graded.history.some((entry) => entry && entry.qid === qid),
      'the answer must be recorded against the engine qid')
    assert.notEqual(graded.issued_qid, qid, 'a correct answer must advance to the next question')

    /* 4) 非做题回合（进度）仍然 fail-open 给模型 —— 边界不能被修过头。 */
    proxyMode = 'timeout'
    const mapSlow = slowStream()
    const mapText = textOfChunks(await collect(host.listeners[0](
      request([systemMsg(), userMsg('进度')]), mapSlow)))
    assert.equal(mapSlow.called, true, 'read-only turns must keep failing open to the model')
    assert.equal(mapText, 'SLOW')
  } finally {
    await host.disposeAll()
  }
})

/* --------------------------------- #353 P0-4 proof failure cards / logging */

test('proof error helpers: missing state is graceful; the error card keeps the anchor/body contract', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-proof-state-'))
  try {
    assert.deepEqual(readProofSnapshot({ quizStateDir: dir, backend: null }),
      { issuedProof: '', stage: 0, tactics: [] },
      'a missing state file is empty, never an exception')
    assert.equal(
      proofIdFromUserText('> set-theory/I.11/unit32-pointwise/isSup_pointwise · 提交这一步\napply And.left hc'),
      'set-theory/I.11/unit32-pointwise/isSup_pointwise',
      'the proof anchor must be parsed from the composer tag',
    )
    assert.equal(proofIdFromUserText('随便说点什么'), '')
    const card = buildProofErrorCard({
      proofId: '',
      snapshot: { issuedProof: 'set-theory/I.11/unit32-pointwise/isSup_pointwise', stage: 0, tactics: [] },
      reason: 'quiz service HTTP 502',
      durationMs: 12.4,
      attempts: 3,
    })
    assert.equal(card.problem, 'set-theory/I.11/unit32-pointwise/isSup_pointwise', 'proof id falls back to issued_proof')
    assert.equal(card.stage, 0)
    assert.equal(card.status, 'error')
    assert.equal(card.durationMs, 12)
    assert.equal(card.attempts, 3)
    assert.deepEqual(card.diagnostics,
      [{ code: 'proof-transport-error', line: 0, message: 'quiz service HTTP 502' }])
    assert.match(card.note, /已尝试 3 次/)
    assert.match(card.note, /再点一次【提交】重试/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('apply(): proof-step failure emits a structured goal error card, never the model, and logs text/durationMs/attempts (#353 P0-4)', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-proof-error-'))
  const proofId = 'set-theory/I.11/unit32-pointwise/isSup_pointwise'
  const bodySteps = ['unfold IsSup', 'constructor', 'intro a']
  const stateFile = writeQuizState(dataDir, {
    version: 1,
    issued_qid: 'I.11.pointwise-4',
    issued_proof: proofId,
    proof_body: bodySteps,
    proof_stage: { [proofId]: bodySteps.length },
    history: [],
  })
  const stateBefore = fs.readFileSync(stateFile, 'utf8')
  let proxyMode = 'fail'
  const host = captureHost()
  await apply(host.ctx, {
    dataDir,
    /* Deterministic proof-turn failure (production: the proxy transport throws). */
    proxyCall: async () => {
      if (proxyMode === 'fail') throw new Error('fetch failed')
      if (proxyMode === 'error-meta') {
        return {
          choices: [{ message: { content: '服务端错误文本，不应被当成成功卡片' } }],
          quiz_meta: { outcome: 'error', stage: 3, attempts: 3, message: 'translator crashed' },
        }
      }
      return { choices: [{ message: { content: '', tool_calls: [] } }], quiz_meta: { outcome: 'note', stage: 3, attempts: 2 } }
    },
  })
  const sessionId = 'proof-error-353'
  const request = (messages, signal = new AbortController().signal) => Object.freeze({
    provider: 'opencode-go-7',
    model: 'deepseek-v4.1-flash',
    messages,
    sessionId,
    signal,
  })
  const submitText = '> ' + proofId + ' · 提交这一步\napply And.right (hh a) (c a)'
  try {
    host.commands[0].handler({ agent: { session: { id: sessionId } }, rawInput: 'on' })

    /* 1) transport throw: error card instead of generic text or the model. */
    const slow = slowStream()
    const chunks = await collect(host.listeners[0](request([systemMsg(), userMsg(submitText)]), slow))
    assert.equal(slow.called, false, 'a failed proof turn must never fall through to the model')
    const reply = collectText(chunks)
    const fence = reply.match(/```learn-card\n([\s\S]*?)\n```/)
    assert.ok(fence !== null, 'the reply must carry a learn-card fence')
    assert.equal(fence[1].includes('\n'), false, 'the card JSON must stay single-line valid')
    const card = JSON.parse(fence[1])
    assert.equal(card.kind, 'goal')
    const payload = card.payload
    assert.equal(payload.coach, true)
    assert.equal(payload.problem, proofId)
    assert.equal(payload.stage, bodySteps.length, 'stage is the current accepted proof body length')
    assert.equal(payload.status, 'error')
    assert.deepEqual(payload.tactics, bodySteps, 'the current proof body stays visible on the error card')
    assert.deepEqual(payload.goals, [])
    assert.equal(payload.diagnostics.length, 1)
    assert.equal(payload.diagnostics[0].code, 'proof-transport-error')
    assert.equal(payload.diagnostics[0].line, 0)
    assert.match(payload.diagnostics[0].message, /fetch failed/)
    assert.equal(payload.retryable, true)
    assert.ok(typeof payload.durationMs === 'number' && payload.durationMs >= 0)
    assert.equal(payload.attempts, null, 'transport failure has no quiz_meta attempts')
    assert.match(payload.note, /这一步没判上/)
    assert.match(payload.note, /fetch failed/)
    assert.match(payload.note, /已尝试 0 次/)
    assert.match(payload.note, /证明体保持在上一步，没有改状态/)
    assert.match(payload.note, /再点一次【提交】重试/)
    assert.equal(payload.hints, undefined, 'error cards must not leak hints')
    assert.equal(payload.solution, undefined, 'error cards must not leak a solution')
    assert.equal(chunks.at(-1).type, 'finish')

    /* State is untouched: proof_body stays at the previous accepted step. */
    assert.equal(fs.readFileSync(stateFile, 'utf8'), stateBefore, 'the failure must not modify the quiz state')
    let decisions = readDecisions(dataDir)
    let fallback = decisions.filter((entry) => entry.event === 'fallback').at(-1)
    assert.ok(fallback !== undefined, 'a fallback decision line must be recorded')
    assert.equal(fallback.mode, 'card', 'proof errors are logged as card mode, not as silent model fallback')
    assert.equal(fallback.reason, 'error')
    assert.equal(fallback.rule, 'proof-step')
    assert.equal(fallback.sessionId, sessionId)
    assert.equal(fallback.text, submitText.slice(0, 80))
    assert.ok(typeof fallback.durationMs === 'number' && fallback.durationMs >= 0)
    assert.equal(fallback.attempts, null)
    assert.equal(fallback.message, 'fetch failed')
    assert.equal(fallback.card, true)
    assert.equal(fallback.qid, proofId)
    assert.equal(decisions.filter((entry) => entry.event === 'fast').length, 0,
      'a failed proof turn must not be logged as fast')

    /* 2) empty proof reply with quiz_meta: same error card, attempts from quiz_meta. */
    proxyMode = 'empty'
    const emptySlow = slowStream()
    const emptyChunks = await collect(host.listeners[0](request([systemMsg(), userMsg(submitText)]), emptySlow))
    assert.equal(emptySlow.called, false, 'an empty proof reply must never fall through to the model')
    const emptyCard = JSON.parse(collectText(emptyChunks).match(/```learn-card\n([\s\S]*?)\n```/)[1])
    assert.equal(emptyCard.kind, 'goal')
    assert.equal(emptyCard.payload.status, 'error')
    assert.equal(emptyCard.payload.stage, bodySteps.length)
    assert.equal(emptyCard.payload.attempts, 2)
    assert.match(emptyCard.payload.diagnostics[0].message, /empty reply/i)
    assert.match(emptyCard.payload.note, /已尝试 2 次/)
    assert.equal(fs.readFileSync(stateFile, 'utf8'), stateBefore, 'an empty reply must not modify the quiz state')
    decisions = readDecisions(dataDir)
    fallback = decisions.filter((entry) => entry.event === 'fallback').at(-1)
    assert.equal(fallback.mode, 'card')
    assert.equal(fallback.reason, 'empty-reply')
    assert.equal(fallback.rule, 'proof-step')
    assert.equal(fallback.attempts, 2)
    assert.equal(fallback.text, submitText.slice(0, 80))
    assert.ok(typeof fallback.durationMs === 'number')
    assert.deepEqual(fallback.proof, { outcome: 'note', stage: 3, attempts: 2 })

    /* 2b) a reply that explicitly reports an error outcome (even with text) → error card, not fast text. */
    proxyMode = 'error-meta'
    const errorMetaSlow = slowStream()
    const errorMetaChunks = await collect(host.listeners[0](request([systemMsg(), userMsg(submitText)]), errorMetaSlow))
    assert.equal(errorMetaSlow.called, false, 'an error-outcome proof reply must never fall through to the model')
    const errorMetaText = collectText(errorMetaChunks)
    assert.doesNotMatch(errorMetaText, /服务端错误文本/, 'the service error text must not be treated as a successful proof reply')
    const errorMetaCard = JSON.parse(errorMetaText.match(/```learn-card\n([\s\S]*?)\n```/)[1])
    assert.equal(errorMetaCard.kind, 'goal')
    assert.equal(errorMetaCard.payload.status, 'error')
    assert.equal(errorMetaCard.payload.attempts, 3)
    assert.match(errorMetaCard.payload.diagnostics[0].message, /translator crashed/)
    assert.equal(fs.readFileSync(stateFile, 'utf8'), stateBefore, 'an error-outcome reply must not modify the quiz state')
    decisions = readDecisions(dataDir)
    fallback = decisions.filter((entry) => entry.event === 'fallback').at(-1)
    assert.equal(fallback.mode, 'card')
    assert.equal(fallback.reason, 'error')
    assert.equal(fallback.attempts, 3)
    assert.deepEqual(fallback.proof, { outcome: 'error', stage: 3, attempts: 3, message: 'translator crashed' })

    /* 3) user abort: silent return, no error card, no model, no fallback decision. */
    for (const mode of ['fail', 'empty']) {
      proxyMode = mode
      const beforeAborted = readDecisions(dataDir).length
      const abortedSlow = slowStream()
      const abortedChunks = await collect(host.listeners[0](
        request([systemMsg(), userMsg(submitText)], AbortSignal.abort()), abortedSlow))
      assert.equal(abortedSlow.called, false, 'an aborted proof turn must not call the model (' + mode + ')')
      assert.equal(collectText(abortedChunks), '', 'an aborted proof turn must stay silent (' + mode + ')')
      assert.equal(readDecisions(dataDir).length, beforeAborted, 'an aborted turn must not add a fallback decision (' + mode + ')')
    }
  } finally {
    await host.disposeAll()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})

test('apply(): proof actions emit the structured error card when the quiz service failed to start (#353 P0-4 follow-up)', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-proof-down-'))
  /* Make `dataDir/quiz` a regular file: createQuizProxy's mkdirSync(stateDir) throws,
   * startQuizService rejects, and the real service.url stays ''. No test-only hook. */
  fs.writeFileSync(path.join(dataDir, 'quiz'), 'not-a-directory')
  const proofId = 'set-theory/I.11/unit32-pointwise/isSup_pointwise'
  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  const sessionId = 'proof-down-353'
  const request = (messages, signal = new AbortController().signal) => Object.freeze({
    provider: 'opencode-go-7',
    model: 'deepseek-v4.1-flash',
    messages,
    sessionId,
    signal,
  })
  const submitText = '> ' + proofId + ' · 提交这一步\napply And.left hc'
  try {
    /* The service failed to start; the listener is still registered. */
    assert.equal(host.listeners.length, 1)
    assert.equal(host.commands.length, 1)
    const serviceError = readDecisions(dataDir).find((entry) => entry.event === 'service-error')
    assert.ok(serviceError !== undefined, 'the fixture must actually fail service start')
    host.commands[0].handler({ agent: { session: { id: sessionId } }, rawInput: 'on' })

    /* 1) proof-step tag with the service down -> structured goal error card, never next(). */
    const slow = slowStream()
    const chunks = await collect(host.listeners[0](request([systemMsg(), userMsg(submitText)]), slow))
    assert.equal(slow.called, false, 'a proof action must never fall through to the model when the service is down')
    const reply = collectText(chunks)
    const fence = reply.match(/```learn-card\n([\s\S]*?)\n```/)
    assert.ok(fence !== null, 'the reply must carry a learn-card fence')
    assert.equal(fence[1].includes('\n'), false, 'the card JSON must stay single-line valid')
    const card = JSON.parse(fence[1])
    assert.equal(card.kind, 'goal')
    assert.equal(card.payload.status, 'error')
    assert.equal(card.payload.problem, proofId)
    /* No readable state file in this fault fixture: missing state degrades to 0 / []. */
    assert.equal(card.payload.stage, 0)
    assert.deepEqual(card.payload.tactics, [])
    assert.equal(card.payload.attempts, null)
    assert.equal(card.payload.retryable, true)
    assert.ok(typeof card.payload.durationMs === 'number' && card.payload.durationMs >= 0)
    assert.equal(card.payload.diagnostics[0].code, 'proof-transport-error')
    assert.equal(card.payload.diagnostics[0].line, 0)
    assert.equal(card.payload.diagnostics[0].message, 'proof service unavailable')
    assert.match(card.payload.note, /这一步没判上：proof service unavailable/)
    assert.match(card.payload.note, /已尝试 0 次/)
    assert.match(card.payload.note, /再点一次【提交】重试/)
    assert.equal(chunks.at(-1).type, 'finish')

    let decisions = readDecisions(dataDir)
    let fallback = decisions.filter((entry) => entry.event === 'fallback').at(-1)
    assert.ok(fallback !== undefined, 'service-down proof failure must record a fallback decision line')
    assert.equal(fallback.mode, 'card')
    assert.equal(fallback.reason, 'error')
    assert.equal(fallback.rule, 'proof-step')
    assert.equal(fallback.sessionId, sessionId)
    assert.equal(fallback.text, submitText.slice(0, 80))
    assert.ok(typeof fallback.durationMs === 'number' && fallback.durationMs >= 0)
    assert.equal(fallback.attempts, null)
    assert.equal(fallback.qid, proofId)
    assert.equal(fallback.card, true)
    assert.equal(fallback.message, 'proof service unavailable')
    assert.equal(decisions.filter((entry) => entry.event === 'fast').length, 0)

    /* 2) proof-* classification without a tag (`证明题` explicit start) also gets the error card. */
    const startSlow = slowStream()
    const startText = collectText(await collect(host.listeners[0](
      request([systemMsg(), userMsg('证明题')]), startSlow)))
    assert.equal(startSlow.called, false, 'an explicit proof start must not fall through to the model when the service is down')
    const startCard = JSON.parse(startText.match(/```learn-card\n([\s\S]*?)\n```/)[1])
    assert.equal(startCard.kind, 'goal')
    assert.equal(startCard.payload.status, 'error')
    assert.equal(startCard.payload.diagnostics[0].message, 'proof service unavailable')
    fallback = readDecisions(dataDir).filter((entry) => entry.event === 'fallback').at(-1)
    assert.equal(fallback.rule, 'proof-next')
    assert.equal(fallback.mode, 'card')
    assert.equal(fallback.text, '证明题')

    /* 3) user abort stays silent: no card, no next(), no fallback line. */
    const beforeAbort = readDecisions(dataDir).length
    const abortedSlow = slowStream()
    const abortedChunks = await collect(host.listeners[0](
      request([systemMsg(), userMsg(submitText)], AbortSignal.abort()), abortedSlow))
    assert.equal(abortedSlow.called, false, 'an aborted proof turn must not call the model')
    assert.equal(collectText(abortedChunks), '', 'an aborted proof turn must stay silent')
    assert.equal(readDecisions(dataDir).length, beforeAbort, 'an aborted turn must not add a fallback decision')

    /* 4) non-proof turns keep the existing fail-open next() behaviour when the service is down. */
    const quizSlow = slowStream()
    const quizText = collectText(await collect(host.listeners[0](
      request([systemMsg(), userMsg('开始做题')]), quizSlow)))
    assert.equal(quizSlow.called, true, 'non-proof quiz turns must keep falling open when the service is down')
    assert.equal(quizText, 'SLOW')
    const chatSlow = slowStream()
    const chatText = collectText(await collect(host.listeners[0](
      request([systemMsg(), userMsg('解释一下外延公理')]), chatSlow)))
    assert.equal(chatSlow.called, true, 'ordinary chat must keep reaching the model when the service is down')
    assert.equal(chatText, 'SLOW')
    assert.equal(fs.statSync(path.join(dataDir, 'quiz')).isFile(), true,
      'a service-down proof error must not write quiz state')
  } finally {
    await host.disposeAll()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})

test('apply(): a fast proof reply logs quiz_meta (outcome/stage/attempts) and durationMs on the fast decision line (#353 P2)', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-proof-fast-'))
  const proofId = 'set-theory/I.11/unit32-pointwise/isSup_pointwise'
  const stateFile = writeQuizState(dataDir, {
    version: 1,
    issued_proof: proofId,
    proof_body: ['unfold IsSup'],
    proof_stage: { [proofId]: 1 },
    history: [],
  })
  const stateBefore = fs.readFileSync(stateFile, 'utf8')
  const quizMeta = { outcome: 'accepted', stage: 2, attempts: 2 }
  const host = captureHost()
  await apply(host.ctx, {
    dataDir,
    proxyCall: async () => ({
      choices: [{
        message: {
          content: '',
          tool_calls: [{
            type: 'function',
            function: {
              name: 'learn_card',
              arguments: JSON.stringify({
                kind: 'goal',
                payload: {
                  coach: true,
                  problem: proofId,
                  stage: 2,
                  status: 'open',
                  tactics: ['unfold IsSup', 'constructor'],
                  goals: [{ goal: '⊢ True' }],
                  diagnostics: [],
                },
              }),
            },
          }],
        },
      }],
      quiz_meta: quizMeta,
    }),
  })
  const sessionId = 'proof-fast-353'
  const userText = '> ' + proofId + ' · 提交这一步\nconstructor'
  try {
    host.commands[0].handler({ agent: { session: { id: sessionId } }, rawInput: 'on' })
    const slow = slowStream()
    const chunks = await collect(host.listeners[0](Object.freeze({
      provider: 'opencode-go-7',
      model: 'deepseek-v4.1-flash',
      messages: [systemMsg(), userMsg(userText)],
      sessionId,
      signal: new AbortController().signal,
    }), slow))
    assert.equal(slow.called, false, 'a proof step is answered locally')
    const reply = collectText(chunks)
    assert.match(reply, /```learn-card\n/)
    const card = JSON.parse(reply.match(/```learn-card\n([\s\S]*?)\n```/)[1])
    assert.equal(card.kind, 'goal')
    assert.equal(card.payload.stage, 2)
    assert.equal(fs.readFileSync(stateFile, 'utf8'), stateBefore, 'the Host must not write proof state on a reply')
    const fast = readDecisions(dataDir).filter((entry) => entry.event === 'fast').at(-1)
    assert.ok(fast !== undefined, 'a fast decision line must be logged')
    assert.equal(fast.rule, 'proof-step')
    assert.equal(fast.sessionId, sessionId)
    assert.deepEqual(fast.proof, quizMeta, 'quiz_meta must be recorded on the fast line')
    assert.ok(typeof fast.durationMs === 'number' && fast.durationMs >= 0)
    assert.equal(fast.ms, fast.durationMs)
    assert.equal(fast.text, userText.slice(0, 80))
    assert.equal(fast.chars, reply.length)
    assert.equal(readDecisions(dataDir).filter((entry) => entry.event === 'fallback').length, 0)
  } finally {
    await host.disposeAll()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})

test('code-grade: self-contained bank templates get their name from a multi-line template', () => {
  const exercise = {
    id: 'code.i1.subset-trans',
    template: 'import lib.Set\n\ntheorem subset_trans (α : Type) (A B C : Set α)\n    (h1 : A ⊆ B) (h2 : B ⊆ C) : A ⊆ C := by\n  sorry\n',
    anonymous: false,
  }
  assert.equal(expectedDeclarationName(exercise), 'subset_trans')
  const assembled = assembleSubmission(exercise.template, 'by\n  intro x hx\n  exact h2 x (h1 x hx)', {
    expectedName: 'subset_trans',
  })
  assert.equal(assembled.ok, true)
  assert.ok(assembled.text.startsWith('import lib.Set'), 'trusted prefix must stay')
  assert.ok(!assembled.text.includes('sorry'), 'user proof must replace the sorry')
  const passed = evaluateGrade([
    { type: 'decl.checked', name: 'subset_trans' },
  ], exercise, 'subset_trans')
  assert.equal(passed.passed, true)
  const failed = evaluateGrade([
    { type: 'decl.checked', name: 'subset_trans' },
    { type: 'diagnostic', code: 'x', message: 'bad' },
  ], exercise, 'subset_trans')
  assert.equal(failed.passed, false, 'any diagnostic must block a pass')
})

test('apply(): a fenced code submission is graded locally when a code exercise is issued', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-apply-code-'))
  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  const request = (messages) => Object.freeze({
    provider: 'opencode-go-7',
    model: 'deepseek-v4.1-flash',
    messages,
    sessionId: 'apply-code-test',
    signal: new AbortController().signal,
  })
  const textOfChunks = (chunks) => chunks
    .filter((chunk) => chunk.type === 'text-delta')
    .map((chunk) => chunk.text).join('')
  try {
    host.commands[0].handler({ agent: { session: { id: 'apply-code-test' } }, rawInput: 'on' })
    const issued = await collect(host.listeners[0](request([systemMsg(), userMsg('代码题')]), slowStream()))
    const issuedText = textOfChunks(issued)
    const card = JSON.parse(issuedText.match(/```learn-card\n([\s\S]*?)\n```/)[1])
    assert.equal(card.kind, 'code')
    const record = datasetRecord(card.payload.id)
    assert.ok(record !== undefined)

    const wrongCode = '```lean\n' + String(record.template).replace('sorry', 'exact h') + '\n```'
    const wrongSlow = slowStream()
    const wrongChunks = await collect(host.listeners[0](request([
      systemMsg(), userMsg('代码题'), userMsg(wrongCode),
    ]), wrongSlow))
    const wrongText = textOfChunks(wrongChunks)
    assert.match(wrongText, /还没通过/, 'code submission must be answered locally: ' + wrongText.slice(0, 200))
    assert.equal(wrongSlow.called, false, 'a code submission must not reach the model')

    const correctCode = '```lean\n' + String(record.solution) + '\n```'
    const passSlow = slowStream()
    const passChunks = await collect(host.listeners[0](request([
      systemMsg(), userMsg('代码题'), userMsg(wrongCode), userMsg(correctCode),
    ]), passSlow))
    assert.match(textOfChunks(passChunks), /通过/)
    assert.equal(passSlow.called, false, 'a passing code submission must not reach the model')
  } finally {
    await host.disposeAll()
  }
})

/* ------------------------------------------------------- exercise panel */

test('exercise panel: the exercise comes from the repository, never the client, and never leaks the solution', () => {
  const id = 'set-theory/I.1/unit01-sets-membership/mem_of_subset'
  const resolved = resolvePanelExercise(REPO, id)
  assert.equal(resolved.ok, true, 'dataset exercise must resolve')
  assert.equal(resolved.exercise.dataset, true, 'dataset exercise must carry the compose path flag')
  assert.match(resolved.exercise.template, /mem_of_subset/)
  assert.match(resolved.exercise.template, /sorry/)
  assert.equal(resolved.exercise.solution, undefined, 'internal exercise must not carry the solution')
  assert.ok(resolved.exercise.hints.length > 0, 'trusted hints must survive')
  const view = panelExerciseView(resolved.exercise)
  assert.equal(view.id, id)
  assert.ok(!JSON.stringify(view).includes('solution'), 'panel view must never carry the solution')
  assert.ok(!JSON.stringify(view).includes('fun (ha : a ∈ A)'), 'the answer proof must not be sent to the client')

  const bank = resolvePanelExercise(REPO, 'code.i1.subset-trans')
  assert.equal(bank.ok, true, 'engine-bank exercise must resolve')
  assert.equal(bank.exercise.dataset, false, 'engine-bank template is self-contained')
  assert.match(bank.exercise.template, /theorem subset_trans/)

  assert.equal(normalizeExerciseId('../etc/passwd'), null, 'path traversal must be rejected')
  assert.equal(normalizeExerciseId('set-theory/../../x'), null, 'relative segments must be rejected')
  assert.equal(resolvePanelExercise(REPO, 'set-theory/nope/nope').code, 'not-found')
  assert.equal(resolvePanelExercise(REPO, '').code, 'bad-id')
})

test('exercise panel: real-kernel grading rejects a wrong proof and passes the course solution', async () => {
  const id = 'set-theory/I.1/unit01-sets-membership/mem_of_subset'
  const record = datasetRecord(id)
  assert.ok(record !== undefined, 'fixture missing: ' + id)
  const wrong = '```lean\n' + String(record.template).replace('sorry', 'exact h') + '\n```'
  const rejected = await gradePanelSubmission(REPO, { exerciseId: id, code: wrong })
  assert.equal(rejected.ok, true, 'a kernel rejection is a completed attempt, not an infrastructure failure')
  assert.equal(rejected.result.ok, true)
  assert.equal(rejected.result.passed, false, 'the wrong proof must not pass')
  assert.ok(rejected.result.diagnostics.length > 0, 'the kernel diagnostic must be reported')
  assert.ok(!JSON.stringify(rejected).includes(record.solution), 'the response must not embed the solution')

  const accepted = await gradePanelSubmission(REPO, { exerciseId: id, code: String(record.solution) })
  assert.equal(accepted.ok, true)
  assert.equal(accepted.result.passed, true, 'the course solution must pass: ' + JSON.stringify(accepted.result.diagnostics))
  assert.equal(accepted.result.target, 'mem_of_subset')

  const tooLarge = await gradePanelSubmission(REPO, { exerciseId: id, code: 'x'.repeat(70 * 1024) })
  assert.equal(tooLarge.ok, true, 'oversize input is a user error, not a service failure')
  assert.equal(tooLarge.result.ok, false)
  assert.equal(tooLarge.result.code, 'too-large')
})

test('exercise panel routes: metadata, content-type, body limits and grading', async () => {
  const id = 'set-theory/I.1/unit01-sets-membership/mem_of_subset'
  const record = datasetRecord(id)

  const meta = await callPanelRoute(handleExerciseRequest, {
    method: 'GET', url: '/sokonanoda-exercise?id=' + encodeURIComponent(id),
  })
  assert.equal(meta.status, 200)
  assert.equal(meta.json.ok, true)
  assert.equal(meta.json.exercise.id, id)
  assert.ok(!JSON.stringify(meta.json).includes('solution'), 'metadata must not leak the solution')

  const missing = await callPanelRoute(handleExerciseRequest, { method: 'GET', url: '/sokonanoda-exercise?id=nope' })
  assert.equal(missing.status, 404)
  assert.equal(missing.json.ok, false)

  const wrongMethod = await callPanelRoute(handleExerciseRequest, { method: 'POST', url: '/sokonanoda-exercise' })
  assert.equal(wrongMethod.status, 405)

  const wrongType = await callPanelRoute(handleGradeRequest, {
    method: 'POST', url: '/sokonanoda-grade', headers: { 'content-type': 'text/plain' }, body: '{}',
  })
  assert.equal(wrongType.status, 415)

  const badJson = await callPanelRoute(handleGradeRequest, {
    method: 'POST', url: '/sokonanoda-grade', headers: { 'content-type': 'application/json' }, body: '{oops',
  })
  assert.equal(badJson.status, 400)
  assert.equal(badJson.json.ok, false)

  const graded = await callPanelRoute(handleGradeRequest, {
    method: 'POST',
    url: '/sokonanoda-grade',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ exerciseId: id, code: String(record.solution) }),
  })
  assert.equal(graded.status, 200)
  assert.equal(graded.json.ok, true)
  assert.equal(graded.json.result.passed, true, 'route grading must come from the real kernel')
  assert.equal(graded.json.exercise.id, id)
})

test('apply(): the Host registers both exercise-panel routes when the web server exists', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-panel-routes-'))
  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  try {
    const paths = host.webServer.routes.map((route) => route.path)
    assert.ok(paths.includes(PANEL_EXERCISE_PATH), 'metadata route missing: ' + JSON.stringify(paths))
    assert.ok(paths.includes(PANEL_GRADE_PATH), 'grade route missing: ' + JSON.stringify(paths))
    for (const path of [PANEL_EXERCISE_PATH, PANEL_GRADE_PATH]) {
      const route = host.webServer.routes.find((candidate) => candidate.path === path)
      assert.equal(route.kind, 'exact')
      assert.equal(route.auth, 'anonymous')
      assert.equal(typeof route.handler, 'function')
    }
  } finally {
    await host.disposeAll()
  }
})

/* ---------------------------------------------------------------- helpers */

/** Drive one panel route handler with a fake Node request/response. */
async function callPanelRoute(handler, input) {
  const request = new EventEmitter()
  request.method = input.method || 'GET'
  request.url = input.url || '/'
  request.headers = input.headers || {}
  const response = {
    status: 0,
    headers: {},
    body: '',
    writeHead(status, headers) {
      this.status = status
      this.headers = headers || {}
    },
    end(body) {
      this.body += typeof body === 'string' ? body : ''
    },
  }
  if (input.method === 'POST') {
    const body = input.body === undefined ? '' : input.body
    process.nextTick(() => {
      if (body !== '') request.emit('data', Buffer.from(body))
      request.emit('end')
    })
  }
  await handler(REPO, request, response)
  let json = null
  try { json = JSON.parse(response.body) } catch { json = null }
  return { status: response.status, headers: response.headers, body: response.body, json }
}

/** One dataset record by id (fresh read; exercises are generated, not hand-edited). */
function datasetRecord(id) {
  const course = String(id).split('/')[0]
  const payload = JSON.parse(fs.readFileSync(
    path.join(REPO, 'courses', 'exercise-dataset', 'data', course + '.json'), 'utf8'))
  return (payload.exercises || []).find((exercise) => exercise.id === id)
}

function captureHost(options = {}) {
  const listeners = []
  const tools = []
  const commands = []
  const disposers = []
  const services = { ...(options.services || {}) }
  const webServer = options.webServer || captureWebServer()
  if (options.deferWebServer !== true && services.webServer === undefined) services.webServer = webServer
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
      return services[name]
    },
    inject(deps, callback) {
      if (options.deferWebServer === true && deps.includes('webServer')) callback({ webServer })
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

/** Fake named-route table: registration order is preserved for route lookup. */
function captureWebServer() {
  const routes = []
  return {
    routes,
    register(route) {
      routes.push(route)
      return () => {
        const index = routes.indexOf(route)
        if (index >= 0) routes.splice(index, 1)
      }
    },
  }
}

/** Drive one route handler with a minimal IncomingMessage/ServerResponse pair. */
function callRouteUrl(route, url, peer, method = 'GET') {
  const request = { url, method, headers: {} }
  return new Promise((resolve) => {
    let settled = false
    const response = {
      status: 0,
      headers: null,
      body: '',
      writeHead(status, headers) { this.status = status; this.headers = headers },
      end(text) {
        if (settled) return
        settled = true
        this.body = text === undefined ? '' : String(text)
        resolve(this)
      },
    }
    const result = route.handler(request, response, peer)
    if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
      result.catch(() => {
        if (settled) return
        settled = true
        resolve(response)
      })
    }
  })
}

/** State-route shortcut kept for the existing preview tests. */
function callRoute(route, params, peer) {
  return callRouteUrl(route, '/sokonanoda-state?' + new URLSearchParams(params).toString(), peer)
}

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

/** Text deltas of a collected stream. */
function collectText(chunks) {
  return chunks
    .filter((chunk) => chunk.type === 'text-delta').map((chunk) => chunk.text).join('')
}

/** Write one quiz engine state file under `<dataDir>/quiz/default.json`. */
function writeQuizState(dataDir, state) {
  const stateDir = path.join(dataDir, 'quiz')
  fs.mkdirSync(stateDir, { recursive: true })
  const stateFile = path.join(stateDir, 'default.json')
  fs.writeFileSync(stateFile, JSON.stringify(state))
  return stateFile
}

/** Parsed `history/decisions.jsonl` entries (oldest first). */
function readDecisions(dataDir) {
  try {
    return fs.readFileSync(path.join(dataDir, 'history', 'decisions.jsonl'), 'utf8')
      .split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line))
  } catch {
    return []
  }
}

test('apply(): routes wait for a webServer that registers after the plugin', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-late-web-'))
  const host = captureHost({ deferWebServer: true })
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  try {
    const paths = host.webServer.routes.map((route) => route.path)
    assert.ok(paths.includes('/sokonanoda-client-report'), 'late webServer must still get the report route')
    assert.ok(paths.includes('/sokonanoda-state'), 'late webServer must still get the read-only state route')
  } finally {
    await host.disposeAll()
  }
})

/* ------------------------------------ #353 P2 client-report proof fields */

test('clientReportEntry: sanitizes proof-card fields, maps problem→proof, drops junk and caps lengths', () => {
  const longProblem = 'p/' + 'x'.repeat(200)
  const entry = clientReportEntry(
    '/sokonanoda-client-report?stage=proof-card&kind=goal&problem=' + encodeURIComponent(longProblem)
      + '&status=' + encodeURIComponent('s'.repeat(40)) + '&cardstage=19&diags=2&stale=1&key=k1',
    { 'user-agent': 'UA ' + 'u'.repeat(200) },
  )
  assert.equal(entry.stage, 'proof-card', 'entry.stage stays the client event stage')
  assert.equal(entry.kind, 'goal')
  assert.equal(entry.key, 'k1')
  assert.equal(entry.proof.length, 120, 'proof is capped at 120 chars')
  assert.equal(entry.status.length, 24, 'status is capped at 24 chars')
  assert.equal(entry.cardstage, '19')
  assert.equal(entry.diags, '2')
  assert.equal(entry.stale, '1')
  assert.equal(entry.ua.length, 120, 'ua is capped at 120 chars')

  /* `proof` is accepted as an alias; stale is only 0/1; int-like fields reject junk/negatives. */
  const alias = clientReportEntry(
    '/sokonanoda-client-report?stage=proof-card&proof=set-theory%2Fx&stale=2&cardstage=19abc&diags=-3&status=error%0Ainjected',
    {},
  )
  assert.equal(alias.proof, 'set-theory/x')
  assert.equal(alias.stale, undefined)
  assert.equal(alias.cardstage, undefined)
  assert.equal(alias.diags, undefined)
  assert.equal(alias.status, 'error injected', 'control characters are flattened')
  assert.equal(alias.stage, 'proof-card')

  /* legacy report shape has none of the optional proof fields */
  const legacy = clientReportEntry('/sokonanoda-client-report?stage=fence-loaded&key=learn-card&kind=goal', {})
  assert.equal(legacy.stage, 'fence-loaded')
  assert.equal(legacy.proof, undefined)
  assert.equal(legacy.status, undefined)
  assert.equal(legacy.cardstage, undefined)
  assert.equal(legacy.diags, undefined)
  assert.equal(legacy.stale, undefined)
})

test('apply(): /sokonanoda-client-report records sanitized proof-card fields without overwriting stage (#353 P2)', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-report-'))
  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  try {
    const route = host.webServer.routes.find((item) => item.path === '/sokonanoda-client-report')
    assert.ok(route !== undefined, 'client-report route must be registered')
    const proofId = 'set-theory/I.11/unit32-pointwise/isSup_pointwise'
    const url = '/sokonanoda-client-report?stage=proof-card&kind=goal&problem=' + encodeURIComponent(proofId)
      + '&status=stale&cardstage=19&diags=1&stale=1'
    const response = await callRouteUrl(route, url, undefined)
    assert.equal(response.status, 204)
    const logLines = fs.readFileSync(path.join(dataDir, 'logs', 'client-report.log'), 'utf8').trim().split('\n')
    const entry = JSON.parse(logLines.at(-1))
    assert.equal(entry.stage, 'proof-card', 'entry.stage stays the client event stage')
    assert.equal(entry.kind, 'goal')
    assert.equal(entry.proof, proofId)
    assert.equal(entry.status, 'stale')
    assert.equal(entry.cardstage, '19')
    assert.equal(entry.diags, '1')
    assert.equal(entry.stale, '1')
    assert.ok(typeof entry.time === 'string' && entry.time !== '')
    assert.equal(entry.key, '')
    assert.equal(entry.ua, '')
  } finally {
    await host.disposeAll()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})

/* ------------------------------------------------ read-only goal state route */

/** Write a fake `scripts/soko` driven by the queried file's basename. */
function writeFakeSoko(root) {
  const scripts = path.join(root, 'scripts')
  fs.mkdirSync(scripts, { recursive: true })
  const file = path.join(scripts, 'soko')
  fs.writeFileSync(file, `#!/usr/bin/env node
const args = process.argv.slice(2)
const file = args[args.indexOf('--file') + 1] || ''
const base = file.split('/').pop()
if (args[1] === 'state') {
  if (base.startsWith('outside') || base.startsWith('broken')) {
    console.log(JSON.stringify({ schema: 'soko.query/1', op: 'state', version: 1, ok: false, error: { code: 'outside-declarations', message: 'outside' } }))
  } else {
    console.log(JSON.stringify({ schema: 'soko.query/1', op: 'state', version: 1, ok: true, data: { decl: { name: 'demo', kind: 'theorem', status: 'checked' }, binders: [], goals: [{ goal: 'True', goal_runs: [{ text: 'True', kind: 'keyword' }], binders: [] }], goal: 'True', goal_runs: [{ text: 'True', kind: 'keyword' }], step: 1, total: 2, messages: [] } }))
  }
  process.exit(0)
}
if (args[1] === 'check') {
  const failed = base.startsWith('broken') ? [{ start_line: 3, message: 'unexpected token' }] : []
  console.log(JSON.stringify({ ok: true, data: { failed, warnings: [], counts: {} } }))
  process.exit(0)
}
console.log(JSON.stringify({ ok: false, error: { code: 'bad', message: 'unexpected op' } }))
`, 'utf8')
  return file
}

test('state route helpers: address parsing and separator-aware containment', () => {
  const parsed = parseFileResource('dsh-resource://file/session/s1/courses/a.sokonanoda?x=1')
  assert.deepEqual(parsed, { sessionId: 's1', path: 'courses/a.sokonanoda' })
  assert.deepEqual(
    parseFileResource('dsh-resource://file/session/s1//tmp/a.sokonanoda'),
    { sessionId: 's1', path: '/tmp/a.sokonanoda' },
    'an absolute session path keeps its leading slash',
  )
  assert.deepEqual(
    parseFileResource('dsh-resource://file/session/s1/a%20b/c.sokonanoda'),
    { sessionId: 's1', path: 'a b/c.sokonanoda' },
  )
  assert.equal(parseFileResource('dsh-resource://file/absolute/tmp/a.sokonanoda'), null)
  assert.equal(parseFileResource('https://example.com/a'), null)
  assert.equal(parseFileResource('dsh-resource://file/session/s1/%E0%A4%A'), null, 'a malformed escape is not an address')
  assert.equal(isPathWithin('/repo', '/repo/a.sokonanoda'), true)
  assert.equal(isPathWithin('/repo', '/repo'), true)
  assert.equal(isPathWithin('/repo', '/repo-other/a.sokonanoda'), false)
  assert.equal(isPathWithin('/repo', '/etc/passwd'), false)
})

test('state route helpers: only existing files inside the workspace/repo resolve', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-state-root-'))
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-state-outside-'))
  fs.writeFileSync(path.join(root, 'demo.sokonanoda'), 'theorem demo : True := by\n  trivial\n')
  fs.writeFileSync(path.join(outside, 'secret.sokonanoda'), 'theorem secret : True := by\n  trivial\n')
  const resource = (value) => 'dsh-resource://file/session/s1/' + value.split('/').map(encodeURIComponent).join('/')
  const inside = resolveAllowedStatePath({ resource: resource('demo.sokonanoda'), workspaceRoot: root, repoRoot: root })
  assert.equal(inside.ok, true)
  assert.equal(inside.path, fs.realpathSync(path.join(root, 'demo.sokonanoda')))
  const escape = resolveAllowedStatePath({ resource: resource('../' + path.basename(outside) + '/secret.sokonanoda'), workspaceRoot: root, repoRoot: root })
  assert.equal(escape.ok, false)
  assert.equal(escape.code, 'forbidden')
  const absolute = resolveAllowedStatePath({
    resource: 'dsh-resource://file/session/s1/' + outside.split('/').map(encodeURIComponent).join('/'),
    workspaceRoot: root,
    repoRoot: root,
  })
  assert.equal(absolute.ok, false, 'an absolute path outside both roots must be refused')
  const symlink = path.join(root, 'link.sokonanoda')
  fs.symlinkSync(path.join(outside, 'secret.sokonanoda'), symlink)
  const throughLink = resolveAllowedStatePath({ resource: resource('link.sokonanoda'), workspaceRoot: root, repoRoot: root })
  assert.equal(throughLink.ok, false, 'a symlink must not escape the workspace')
  assert.equal(throughLink.code, 'forbidden')
  assert.equal(resolveAllowedStatePath({ resource: resource('missing.sokonanoda'), workspaceRoot: root, repoRoot: root }).code, 'not-found')
  assert.equal(resolveAllowedStatePath({ resource: resource('demo.sokonanoda'), workspaceRoot: undefined, repoRoot: root }).code, 'workspace-unavailable')
})

test('runSokoCommand: JSON envelope, invalid output and a hard timeout', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-soko-cmd-'))
  const okScript = path.join(root, 'ok.js')
  fs.writeFileSync(okScript, 'console.log(JSON.stringify({ok:true,n:1}))\n')
  const ok = await runSokoCommand({ sokoPath: okScript, cwd: root, args: [], timeoutMs: 2000 })
  assert.equal(ok.ok, true)
  assert.equal(ok.envelope.n, 1)
  const unlimited = await runSokoCommand({ sokoPath: okScript, cwd: root, args: [], timeoutMs: 0 })
  assert.equal(unlimited.ok, true, 'timeoutMs 0 = no limit, not an immediate timeout')
  const badScript = path.join(root, 'bad.js')
  fs.writeFileSync(badScript, "console.log('not json')\n")
  const bad = await runSokoCommand({ sokoPath: badScript, cwd: root, args: [], timeoutMs: 2000 })
  assert.equal(bad.ok, false)
  assert.equal(bad.error.code, 'invalid-response')
  const slowScript = path.join(root, 'slow.js')
  fs.writeFileSync(slowScript, 'setTimeout(() => console.log(JSON.stringify({ok:true})), 5000)\n')
  const started = Date.now()
  const slow = await runSokoCommand({ sokoPath: slowScript, cwd: root, args: [], timeoutMs: 250 })
  assert.equal(slow.ok, false)
  assert.equal(slow.error.code, 'timeout')
  assert.ok(Date.now() - started < 3000, 'timeout must kill the query promptly')
})

test('GET /sokonanoda-state: owner only, workspace-contained, structured answers', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-state-route-'))
  const soko = writeFakeSoko(root)
  for (const name of ['demo.sokonanoda', 'outside.sokonanoda', 'broken.sokonanoda']) {
    fs.writeFileSync(path.join(root, name), 'theorem demo : True := by\n  trivial\n')
  }
  const host = captureHost({
    services: {
      workspaceFiles: {
        async scopeOf(sessionId) {
          return sessionId === 's1' ? { sessionId, workspaceRoot: root } : undefined
        },
      },
    },
  })
  await apply(host.ctx, {
    dataDir: path.join(root, 'data'),
    repoRoot: root,
    sokoPath: soko,
    stateTimeoutMs: 2000,
  })
  const route = host.webServer.routes.find((candidate) => candidate.path === '/sokonanoda-state')
  assert.ok(route !== undefined, 'the read-only state route must register')
  assert.equal(route.auth, 'required', 'the route must require a live Peer')
  const owner = { principal: { kind: 'owner' } }
  const resource = (name) => 'dsh-resource://file/session/s1/' + encodeURIComponent(name)
  try {
    const answered = await callRoute(route, { resource: resource('demo.sokonanoda'), line: '2', col: '1' }, owner)
    assert.equal(answered.status, 200)
    const body = JSON.parse(answered.body)
    assert.equal(body.ok, true)
    assert.equal(body.line, 2)
    assert.equal(body.state.decl.name, 'demo')
    assert.equal(body.state.step, 1)

    const anonymous = await callRoute(route, { resource: resource('demo.sokonanoda'), line: '2' }, { principal: { kind: 'guest' } })
    assert.equal(anonymous.status, 403, 'only the Host owner may read goal state')

    const notAnAddress = await callRoute(route, { resource: '../etc/passwd', line: '1' }, owner)
    assert.equal(notAnAddress.status, 400, 'a non-resource string is a bad request')
    const escaped = await callRoute(route, { resource: resource('../../etc/passwd.sokonanoda'), line: '1' }, owner)
    assert.equal(escaped.status, 403, 'a traversal inside a session address must be refused')
    const wrongFile = await callRoute(route, { resource: resource('../../etc/passwd'), line: '1' }, owner)
    assert.equal(wrongFile.status, 400, 'the read-only route only serves .sokonanoda source files')

    const outside = await callRoute(route, { resource: resource('outside.sokonanoda'), line: '1' }, owner)
    assert.equal(JSON.parse(outside.body).error.code, 'outside-declarations')

    const broken = await callRoute(route, { resource: resource('broken.sokonanoda'), line: '1' }, owner)
    const brokenBody = JSON.parse(broken.body)
    assert.equal(brokenBody.error.code, 'file-errors')
    assert.equal(brokenBody.diagnostics[0].line, 3)

    const badLine = await callRoute(route, { resource: resource('demo.sokonanoda'), line: '0' }, owner)
    assert.equal(badLine.status, 400)
    const missingParam = await callRoute(route, { line: '1' }, owner)
    assert.equal(missingParam.status, 400)
  } finally {
    await host.disposeAll()
  }
})

/* ---------------------------------------------------------- class notes */

const OWNER = { principal: { kind: 'owner' } }

function courseCards() {
  return JSON.parse(fs.readFileSync(
    path.join(REPO, 'courses', 'set-theory', 'knowledge', 'data', 'cards.json'), 'utf8')).cards
}

function courseQuestions() {
  return JSON.parse(fs.readFileSync(
    path.join(REPO, 'courses', 'set-theory', 'knowledge', 'data', 'questions.json'), 'utf8')).questions
}

function cardPayload(id) {
  const card = courseCards().find((candidate) => candidate.id === id)
  assert.ok(card !== undefined, 'missing fixture card ' + id)
  const payload = {
    choices: [{
      message: {
        content: '',
        tool_calls: [{
          type: 'function',
          function: { name: 'learn_card', arguments: JSON.stringify({ kind: 'knowledge', payload: card }) },
        }],
      },
    }],
  }
  return { card, payload }
}

function routeOf(host, routePath) {
  const route = host.webServer.routes.find((candidate) => candidate.path === routePath)
  assert.ok(route !== undefined, 'missing route ' + routePath)
  return route
}

/**
 * A ledger written by the removed `plw/solution` class-notes implementation
 * (the exact shape behind #158): note `image-elim` carries the old figure
 * entry without a `file` field, an unmapped/retired card keeps a figure whose
 * asset the route will never serve, and one note has no `figures` key at all.
 */
function legacyLedger() {
  const note = (id, title, figures) => ({
    id,
    chapter: 'I.3',
    title,
    kicker: '',
    oneLiner: '',
    keyPoints: [],
    definition: null,
    questions: [],
    mistakes: [],
    ...(figures === undefined ? {} : { figures }),
    sources: [],
    tags: [],
    firstSeenAt: '2026-11-27T01:00:00.000Z',
    lastSeenAt: '2026-11-27T01:00:00.000Z',
  })
  return {
    schema: 'soko.class-notes/1',
    version: 1,
    course: 'set-theory',
    updatedAt: '2026-11-27T00:00:00.000Z',
    notes: [
      note('image-elim', '像的成员：构造与消去（mem_image_intro / mem_image_elim）', [{
        id: 'image-elim-figure',
        title: '像的成员与单调性',
        alt: '像的成员刻画与 image_mono 图解',
        src: '/sokonanoda-notes-asset?path=thm-tikz-image-mono.png',
      }]),
      note('retired-card', '已下线的卡片', [{
        id: 'retired-figure',
        title: '旧图',
        alt: '',
        src: '/sokonanoda-notes-asset?path=retired.png',
      }]),
      note('injective', '单射 · Injective'),
    ],
  }
}

function writeLegacyLedger(dataDir) {
  fs.mkdirSync(path.join(dataDir, 'notes'), { recursive: true })
  const file = path.join(dataDir, 'notes', 'set-theory.json')
  fs.writeFileSync(file, JSON.stringify(legacyLedger(), null, 2) + '\n', 'utf8')
  return file
}

test('path panel routes stay unregistered (#268)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-path-gone-'))
  const host = captureHost({})
  await apply(host.ctx, {
    dataDir: path.join(root, 'data'),
    repoRoot: REPO,
    cards: false,
    orderMode: 'adaptive',
  })
  try {
    const paths = host.webServer.routes.map((candidate) => candidate.path)
    assert.ok(!paths.includes('/sokonanoda-path-data'), 'the path data route must not be registered')
    assert.ok(!paths.includes('/sokonanoda-path-view'), 'the path view route must not be registered')
  } finally {
    await host.disposeAll()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('class-notes figures: image-elim is mapped and every whitelisted file exists as a real PNG', () => {
  /* #158 acceptance: the ledger note image-elim must get this exact asset back. */
  const imageElim = figuresForNote('image-elim')
  assert.equal(imageElim.length, 1, 'image-elim must be back in the figure whitelist')
  assert.equal(imageElim[0].file, 'thm-tikz-image-mono.png')
  assert.equal(imageElim[0].src, '/sokonanoda-notes-asset?path=thm-tikz-image-mono.png')
  assert.equal(imageElim[0].title, '像的成员与单调性')
  assert.equal(imageElim[0].alt, '像的成员刻画与 image_mono 图解')
  assert.ok(allowedFigureFiles().has('thm-tikz-image-mono.png'))

  /* #316：i11-sup 的上确界阶梯图登记在同一个白名单里。 */
  const i11Sup = figuresForNote('i11-sup')
  assert.equal(i11Sup.length, 1, 'i11-sup must map its class-notes figure')
  assert.equal(i11Sup[0].file, 'i11-sup.png')
  assert.equal(i11Sup[0].width, 1147)
  assert.equal(i11Sup[0].height, 588)
  assert.ok(allowedFigureFiles().has('i11-sup.png'))

  /* Gate: every file the whitelist can serve must exist under the route's
   * configured directory and be a real PNG. Deleting the PNG while keeping the
   * mapping (the #158 root cause) fails here instead of 404-ing in the page. */
  const settings = normalizeConfig({})
  for (const [noteId, figures] of Object.entries(NOTE_FIGURES)) {
    assert.ok(figures.length > 0, noteId + ' must map at least one figure')
    for (const figure of figures) {
      assert.equal(figure.file, path.basename(figure.file), noteId + ': `file` must be a basename')
      assert.ok(/^[A-Za-z0-9._-]+\.png$/.test(figure.file), noteId + ': only PNG assets are allowed')
      const file = path.join(settings.notesFiguresDir, figure.file)
      assert.ok(fs.existsSync(file), 'whitelisted figure is missing on disk: ' + file)
      const head = fs.readFileSync(file).subarray(0, 8)
      assert.deepEqual([...head], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'not a PNG: ' + file)
    }
  }
})

test('class-notes: a seen knowledge card becomes one note with tags, points and a whitelisted figure', () => {
  const { card, payload } = cardPayload('injective')
  const extracted = extractKnowledgeCards(payload)
  assert.equal(extracted.length, 1)
  assert.equal(extracted[0].id, 'injective')

  const book = emptyBook('set-theory', Date.parse('2026-11-27T00:00:00Z'))
  assert.equal(upsertKnowledgeCard(book, extracted[0], Date.parse('2026-11-27T00:00:00Z')), true)
  assert.equal(book.notes.length, 1)
  const note = book.notes[0]
  assert.equal(note.id, 'injective')
  assert.deepEqual(note.tags, ['function', 'injective'])
  assert.ok(note.keyPoints.length >= 3, 'one-liner + list sections must become review points')
  assert.equal(note.figures.length, 1)
  assert.equal(note.figures[0].file, 'injective.png')
  assert.equal(note.figures[0].src, '/sokonanoda-notes-asset?path=injective.png')
  assert.ok(allowedFigureFiles().has('injective.png'))
  assert.equal(noteFromCard(card, Date.parse('2026-11-27T00:00:00Z')).title, card.title)

  /* Seeing the same card again refreshes it without duplicating the note. */
  assert.equal(upsertKnowledgeCard(book, extracted[0], Date.parse('2026-11-27T01:00:00Z')), true)
  assert.equal(book.notes.length, 1)
  assert.equal(book.notes[0].firstSeenAt, '2026-11-27T00:00:00.000Z')
  assert.equal(book.notes[0].lastSeenAt, '2026-11-27T01:00:00.000Z')

  /* Unknown knowledge kinds never create notes. */
  const questionPayload = {
    choices: [{ message: { content: '', tool_calls: [{
      type: 'function',
      function: { name: 'learn_card', arguments: JSON.stringify({ kind: 'question', payload: { id: 'x' } }) },
    }] } }],
  }
  assert.deepEqual(extractKnowledgeCards(questionPayload), [])
})

test('class-notes: questions attach only to notes whose card the learner saw; latest answer wins', () => {
  const { payload } = cardPayload('injective')
  const book = emptyBook('set-theory', Date.parse('2026-11-27T00:00:00Z'))
  upsertKnowledgeCard(book, extractKnowledgeCards(payload)[0], Date.parse('2026-11-27T00:00:00Z'))
  const questions = courseQuestions()
  const byId = Object.fromEntries(questions.map((question) => [question.id, question]))
  const injectiveQuestion = byId['I.2.inj-1']
  assert.ok(injectiveQuestion !== undefined)
  assert.equal(matchNoteForQuestion(injectiveQuestion, book.notes), 'injective')
  /* A membership question has no shared specific tag with the injective note. */
  assert.equal(matchNoteForQuestion(byId['I.1.mem-1'], book.notes), '')

  const history = [
    { qid: 'I.2.inj-1', choice: 2, correct: false, at: '2026-11-27T01:00:00Z' },
    { qid: 'I.2.inj-1', choice: 1, correct: true, at: '2026-11-27T02:00:00Z' },
    { qid: 'I.1.mem-1', choice: 2, correct: false, at: '2026-11-27T03:00:00Z' },
  ]
  assert.equal(attachHistory(book, history, byId, Date.parse('2026-11-27T04:00:00Z')), true)
  assert.equal(book.notes[0].questions.length, 1, 'only the seen-card question is attached')
  assert.equal(book.notes[0].questions[0].questionId, 'I.2.inj-1')
  assert.equal(book.notes[0].questions[0].correct, true)
  assert.equal(book.notes[0].questions[0].answer, 'A')
  assert.equal(book.notes[0].questions[0].chosen, 'A')
  assert.equal(book.notes[0].mistakes.length, 1, 'a wrong attempt stays in 易错 after a later correct one')
  assert.equal(book.notes[0].mistakes[0].questionId, 'I.2.inj-1')

  /* Flip the latest answer: the same question moves into 易错. */
  assert.equal(attachHistory(book, [
    { qid: 'I.2.inj-1', choice: 2, correct: false, at: '2026-11-27T05:00:00Z' },
  ], byId, Date.parse('2026-11-27T06:00:00Z')), true)
  assert.equal(book.notes[0].questions[0].correct, false)
  assert.equal(book.notes[0].mistakes.length, 1)
  assert.equal(book.notes[0].mistakes[0].questionId, 'I.2.inj-1')
})

test('class-notes: readQuizHistory keeps a wrong attempt after a later correct replay', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-notes-history-'))
  fs.writeFileSync(path.join(dir, 'default.json'), JSON.stringify({
    history: [
      { qid: 'I.2.inj-1', choice: 2, correct: false, at: '2026-11-27T01:00:00Z' },
      { qid: 'I.2.inj-1', choice: 1, correct: true, at: '2026-11-27T02:00:00Z' },
    ],
  }), 'utf8')
  fs.writeFileSync(path.join(dir, 'fingerprint.json'), JSON.stringify({
    history: [{ qid: 'I.2.inj-1', choice: 2, correct: false, at: '2026-11-27T01:00:00Z' }],
  }), 'utf8')
  const history = readQuizHistory(dir)
  assert.equal(history.length, 2, 'both attempts survive; the duplicate across state files is dropped once')
  const { payload } = cardPayload('injective')
  const book = emptyBook('set-theory')
  upsertKnowledgeCard(book, extractKnowledgeCards(payload)[0])
  const byId = Object.fromEntries(courseQuestions().map((question) => [question.id, question]))
  attachHistory(book, history, byId)
  assert.equal(book.notes[0].questions[0].correct, true, 'the latest attempt is the question status')
  assert.equal(book.notes[0].mistakes[0].questionId, 'I.2.inj-1', 'the earlier wrong attempt stays in 易错')
})

test('class-notes: readLedger migrates stale/old-schema figures and heals the file', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-notes-migrate-'))
  const file = writeLegacyLedger(dataDir)
  const book = readLedger(file, 'set-theory', Date.parse('2026-11-29T00:00:00Z'))
  const byId = Object.fromEntries(book.notes.map((note) => [note.id, note]))

  assert.equal(book.version, NOTES_VERSION, 'a v1 ledger must be migrated to the current version')
  assert.deepEqual(byId['image-elim'].figures, figuresForNote('image-elim'),
    'the old figure entry must be rebuilt from the whitelist (file + src + title/alt)')
  assert.equal(byId['image-elim'].figures[0].file, 'thm-tikz-image-mono.png')
  assert.deepEqual(byId['retired-card'].figures, [],
    'a figure the whitelist no longer serves must be dropped, never served as a dead link')
  assert.deepEqual(byId['injective'].figures.map((figure) => figure.file), ['injective.png'],
    'a mapped card gains its figure even when the v1 note had no figures key')

  /* The on-disk ledger is healed atomically on read: another reader never
   * keeps seeing the stale entry, and a second read is a no-op. */
  const healed = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(healed.version, NOTES_VERSION)
  assert.equal(healed.updatedAt, '2026-11-29T00:00:00.000Z')
  assert.ok(!JSON.stringify(healed).includes('retired.png'), 'the dead asset must not survive on disk')
  assert.equal(healed.notes.find((note) => note.id === 'image-elim').figures[0].file,
    'thm-tikz-image-mono.png')
  const again = readLedger(file, 'set-theory', Date.parse('2026-11-30T00:00:00Z'))
  assert.equal(again.updatedAt, '2026-11-29T00:00:00.000Z', 'an already-migrated ledger must not be rewritten')
  assert.deepEqual(again.notes.find((note) => note.id === 'image-elim').figures,
    figuresForNote('image-elim'))
})

test('class-notes: HTML and Markdown render ✓/×, why and the figure', () => {
  const { payload } = cardPayload('injective')
  const book = emptyBook('set-theory', Date.parse('2026-11-27T00:00:00Z'))
  upsertKnowledgeCard(book, extractKnowledgeCards(payload)[0], Date.parse('2026-11-27T00:00:00Z'))
  const byId = Object.fromEntries(courseQuestions().map((question) => [question.id, question]))
  attachHistory(book, [
    { qid: 'I.2.inj-1', choice: 1, correct: true, at: '2026-11-27T01:00:00Z' },
  ], byId, Date.parse('2026-11-27T02:00:00Z'))

  const html = renderNotesHtml(book)
  assert.match(html, /课堂笔记/)
  assert.match(html, /\/sokonanoda-notes-asset\?path=injective\.png/, 'default assets stay root-absolute')
  const remoteHtml = renderNotesHtml(book, { relativeAssets: true })
  assert.match(remoteHtml, /sokonanoda-notes-asset\?path=injective\.png/)
  assert.equal(/["']\/sokonanoda-notes-asset\?path=/.test(remoteHtml), false, 'remote mode must not emit root-absolute asset URLs')
  assert.match(remoteHtml, /window\.fetch\('sokonanoda-notes\?meta=1'/,
    'remote mode must poll the ledger through a document-relative URL')
  assert.equal(remoteHtml.includes("window.fetch('/sokonanoda-notes?meta=1'"), false,
    'remote mode must not poll the root-absolute ledger URL')
  assert.match(html, /单射 · Injective/)
  assert.match(html, /\/sokonanoda-notes-asset\?path=injective\.png/)
  assert.match(html, /data-state="correct"/)
  assert.match(html, /单射 = 不同输入不会撞到同一输出/)
  assert.match(html, /sokonanoda-notes\?meta=1/, 'the page must poll updatedAt')
  assert.equal(renderNotesHtml({ ...book, notes: [] }).includes('还没有课堂笔记'), true)

  const markdown = renderNotesMarkdown(book)
  assert.match(markdown, /^# 课堂笔记 · set-theory/m)
  assert.match(markdown, /!\[[^\]]*\]\(\/sokonanoda-notes-asset\?path=injective\.png\)/)
  assert.match(markdown, /✅/)
})

/**
 * Deterministic multi-chapter ledger built from the public course cards:
 * I.1 / I.2 (two notes, one with a mistake) / II.1 / 未分章 (no chapter).
 * `injective` is re-seen at runtime `now`, so it is the「今天」note;
 * every other stamp is fixed in 2001 so the today filter can never collide.
 */
function demoNotesBook(now = Date.now()) {
  const cards = Object.fromEntries(courseCards().map((card) => [card.id, card]))
  const book = emptyBook('set-theory', now)
  const seen = [
    ['set-ext', '2001-02-03T02:00:00Z'],
    ['injective', '2001-02-04T02:00:00Z'],
    ['rel', '2001-02-05T02:00:00Z'],
    ['int-as-quotient', '2001-02-06T02:00:00Z'],
    ['types-101', '2001-02-07T02:00:00Z'],
  ]
  for (const [id, stamp] of seen) {
    assert.ok(cards[id] !== undefined, 'missing fixture card ' + id)
    assert.equal(upsertKnowledgeCard(book, cards[id], Date.parse(stamp)), true)
  }
  /* Seeing the same card again refreshes `lastSeenAt` only: that is today's note. */
  assert.equal(upsertKnowledgeCard(book, cards.injective, now), true)
  const byId = Object.fromEntries(courseQuestions().map((question) => [question.id, question]))
  attachHistory(book, [
    { qid: 'I.2.inj-1', choice: 1, correct: true, at: '2026-11-29T02:30:00Z' },
    { qid: 'I.2.rel-1', choice: 2, correct: false, at: '2026-11-29T02:40:00Z' },
  ], byId, now)
  return book
}

/** Decode the entities `escapeHtml` writes into a double-quoted attribute value. */
function decodeHtmlAttr(value) {
  return String(value)
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
}

/** Rendered articles as the page script sees them: `data-*` attributes + text. */
function articleViewsOf(html) {
  return [...html.matchAll(/<article class="cn-note"([^>]*)>([\s\S]*?)<\/article>/g)].map(([, attributes, body]) => ({
    chapter: /data-chapter="([^"]*)"/.exec(attributes)[1],
    hasMistake: /data-has-mistake="1"/.test(attributes),
    updated: /data-updated="([^"]*)"/.exec(attributes)[1],
    searchText: decodeHtmlAttr((/data-search="([^"]*)"/.exec(attributes) || [])[1] || ''),
    text: body.replace(/<[^>]+>/g, ' '),
  }))
}

test('class-notes: chapter groups carry tallies and a two-level TOC above the book', () => {
  const html = renderNotesHtml(demoNotesBook())

  /* The fixed nav: chapter chips, search, the two toggles, the TOC button. */
  assert.match(html, /<nav class="cn-nav" id="cn-nav" aria-label="笔记导航">/)
  assert.match(html, /<input id="cn-search" class="cn-search" type="search"/)
  assert.match(html, /data-toggle="mistake"/)
  assert.match(html, /data-toggle="today"/)
  assert.match(html, /id="cn-toc-btn"/)

  const chips = [...html.matchAll(/class="cn-chip(?: is-active)?" data-chapter="([^"]*)" aria-pressed="(?:true|false)">([^<]*) <b>(\d+)<\/b>/g)]
    .map(([, chapter, label, count]) => ({ chapter, label: label.trim(), count: Number(count) }))
  assert.deepEqual(chips, [
    { chapter: 'all', label: '全部', count: 5 },
    { chapter: 'I.1', label: 'I.1', count: 1 },
    { chapter: 'I.2', label: 'I.2', count: 2 },
    { chapter: 'II.1', label: 'II.1', count: 1 },
    { chapter: '未分章', label: '未分章', count: 1 },
  ])

  /* One section per chapter, ordered I.1 < I.2 < II.1 < 未分章. */
  const groups = [...html.matchAll(/<section class="cn-chapter-group" id="cn-chapter-([^"]*)" data-chapter="([^"]*)">/g)]
    .map(([, , chapter]) => chapter)
  assert.deepEqual(groups, ['I.1', 'I.2', 'II.1', '未分章'])
  assert.ok(html.indexOf('data-chapter="I.1">') < html.indexOf('data-chapter="I.2">'))

  /* 章头 = N 个知识点 · M 题 · K 错 */
  assert.match(html, /<span class="cn-chapter-stats">2 个知识点 · 2 题 · <b class="cn-bad">1 错<\/b>/)
  assert.equal((html.match(/<span class="cn-chapter-stats">1 个知识点 · 0 题/g) || []).length, 3)

  const views = articleViewsOf(html)
  const perChapter = {}
  for (const view of views) perChapter[view.chapter] = (perChapter[view.chapter] || 0) + 1
  assert.deepEqual(perChapter, { 'I.1': 1, 'I.2': 2, 'II.1': 1, '未分章': 1 })

  /* Overlay TOC: 章 → 笔记 anchors, chapter counts on the chapter row. */
  assert.match(html, /<aside class="cn-toc" id="cn-toc" hidden aria-label="笔记目录">/)
  assert.match(html, /href="#cn-chapter-I\.2">I\.2 <span class="cn-toc-count">2<\/span>/)
  assert.match(html, /href="#note-injective">单射 · Injective/)
  assert.match(html, /class="cn-top" id="cn-top"/)
  /* TOC anchors scroll under a sticky nav — keep the offset that clears it. */
  assert.match(html, /\.cn-chapter-group,\.cn-note\{scroll-margin-top:90px\}/)
  assert.match(html, /\.cn-chapter-group,\.cn-note\{scroll-margin-top:145px\}/)

  /* An empty ledger keeps the pre-nav empty state (no dead controls). */
  assert.equal(renderNotesHtml(emptyBook('set-theory')).includes('id="cn-nav"'), false)
})

test('class-notes: 章节 / 只看有错题 / 搜索 / 今天更新 hide exactly the unmatched notes', () => {
  const html = renderNotesHtml(demoNotesBook())
  /* The page embeds the very predicates these assertions run — no second copy. */
  assert.equal(html.includes(String(noteMatchesFilters)), true, 'the page must run the tested filter')
  assert.equal(html.includes(String(localDay)), true, 'the page must run the tested local-day helper')

  const views = articleViewsOf(html)
  const today = localDay(new Date())
  const filter = (overrides) => ({ chapter: 'all', query: '', mistake: false, today: false, ...overrides })

  /* A chapter chip hides every other section: the page hides a group when no
   * article survives its predicate. */
  const onlyI2 = views.filter((view) => noteMatchesFilters(view, filter({ chapter: 'I.2' }), today))
  assert.equal(onlyI2.length, 2)
  assert.deepEqual([...new Set(onlyI2.map((view) => view.chapter))], ['I.2'])
  for (const chapter of ['I.1', 'II.1', '未分章']) {
    assert.equal(onlyI2.some((view) => view.chapter === chapter), false, chapter + ' must be hidden')
  }

  /* Regression: 未分章 is a real chip, not a dead one (`data-chapter` used to be ''). */
  const ungrouped = views.filter((view) => noteMatchesFilters(view, filter({ chapter: '未分章' }), today))
  assert.equal(ungrouped.length, 1)
  assert.equal(ungrouped[0].chapter, '未分章')

  /* 只看有错题 keeps only the note with a mistake; the tally comes from `mistakes`. */
  const withMistake = views.filter((view) => noteMatchesFilters(view, filter({ mistake: true }), today))
  assert.equal(withMistake.length, 1)
  assert.equal(withMistake[0].hasMistake, true)
  assert.equal(withMistake[0].chapter, 'I.2')

  /* Search matches the rendered note text (title / 要点 / 题目). */
  const searched = views.filter((view) => noteMatchesFilters(view, filter({ query: 'injective' }), today))
  assert.equal(searched.length, 1)
  assert.match(searched[0].text, /单射/)

  /* 今天更新 keeps the note seen today and drops the fixed 2001 stamps. */
  const todayViews = views.filter((view) => noteMatchesFilters(view, filter({ today: true }), today))
  assert.equal(todayViews.length, 1)
  assert.equal(todayViews[0].chapter, 'I.2')
})

test('class-notes: localDay uses the local calendar day (not a UTC date slice)', () => {
  assert.equal(localDay(new Date(2026, 10, 29, 0, 30)), '2026-11-29')
  assert.equal(localDay(new Date(2026, 10, 29, 23, 30)), '2026-11-29')
  /* 00:30 local is still the previous UTC day west of UTC and the same day east of it. */
  assert.equal(localDay(new Date(2026, 10, 29, 0, 30).toISOString()), '2026-11-29')
  assert.equal(localDay(''), '')
  assert.equal(localDay('not-a-date'), '')

  const view = (updated) => ({ chapter: 'I.2', hasMistake: false, updated, text: 'x' })
  const today = { chapter: 'all', query: '', mistake: false, today: true }
  assert.equal(noteMatchesFilters(view('2026-11-29'), today, '2026-11-29'), true)
  assert.equal(noteMatchesFilters(view('2026-11-28'), today, '2026-11-29'), false)
})

test('class-notes: full layout renders a two-column shell with a sticky TOC column (#160 P1)', () => {
  const full = renderNotesHtml(demoNotesBook(), { layout: 'full' })
  assert.match(full, /<body data-layout="full" data-view="notes">/)
  /* header → sticky topbar → grid shell (TOC column + main), unlike compact. */
  const shellAt = full.indexOf('<div class="cn-shell">')
  assert.ok(shellAt > full.indexOf('<nav class="cn-nav"'), 'the full shell follows the topbar')
  const tocAt = full.indexOf('<aside class="cn-toc" id="cn-toc" hidden aria-label="笔记目录">')
  assert.ok(tocAt > shellAt, 'TOC is the shell left column')
  assert.ok(full.indexOf('<main class="cn-main">') > tocAt, 'content is the right column')
  assert.equal((full.match(/<article class="cn-note"/g) || []).length, 5, 'all notes stay in the full page')
  assert.match(full, /body\[data-layout="full"\] \.cn-shell\{[^}]*display:grid;grid-template-columns:236px minmax\(0,1fr\)/)
  assert.match(full, /@media \(min-width: 880px\)\{[\s\S]*body\[data-layout="full"\] \.cn-toc\{display:block!important;position:sticky/)
  assert.match(full, /@media \(max-width: 879px\)\{[\s\S]*body\[data-layout="full"\] \.cn-shell\{display:block/)
  assert.match(full, /body\[data-layout="full"\] \.cn-chapter-group,body\[data-layout="full"\] \.cn-note\{scroll-margin-top:calc\(var\(--cn-nav-h,90px\) \+ 18px\)\}/)

  /* Compact stays the original single-column page; empty full page has no dead nav. */
  const compact = renderNotesHtml(demoNotesBook())
  assert.match(compact, /<body data-layout="compact" data-view="notes">/)
  assert.ok(compact.indexOf('<main>') < compact.indexOf('<nav class="cn-nav"'), 'compact keeps nav inside main')
  const emptyFull = renderNotesHtml(emptyBook('set-theory'), { layout: 'full' })
  assert.equal(emptyFull.includes('id="cn-nav"'), false)
  assert.match(emptyFull, /<main class="cn-main">/)
  assert.ok(emptyFull.includes('还没有课堂笔记'))
})

test('class-notes: URL state round-trips filters and scroll behavior honors reduced motion (#160 P1)', () => {
  const defaults = { view: 'notes', chapter: 'all', query: '', mistake: false, today: false }
  assert.deepEqual(parseNotesQuery(''), defaults)
  const parsed = parseNotesQuery('?view=review&chapter=I.2&mistake=1&today=1&q=%E5%8D%95%E5%B0%84&layout=full&remote=1')
  assert.deepEqual(parsed, { view: 'review', chapter: 'I.2', query: '单射', mistake: true, today: true })
  assert.equal(notesQueryString(parsed), 'view=review&chapter=I.2&mistake=1&today=1&q=%E5%8D%95%E5%B0%84')
  assert.equal(notesQueryString(defaults), '')
  assert.deepEqual(parseNotesQuery('?chapter=&q=+Injective+'), { ...defaults, query: 'injective' })
  assert.equal(parseNotesQuery('?view=other').view, 'notes')
  assert.equal(scrollBehavior(true), 'auto')
  assert.equal(scrollBehavior(false), 'smooth')
  assert.equal(scrollBehavior(undefined), 'smooth')

  const html = renderNotesHtml(demoNotesBook())
  assert.ok(html.includes(String(parseNotesQuery)), 'the page must run the tested URL parser')
  assert.ok(html.includes(String(notesQueryString)), 'the page must run the tested URL serializer')
  assert.ok(html.includes(String(scrollBehavior)), 'the page must run the tested scroll rule')
  assert.match(html, /behavior: scrollBehavior\(reducedMotion\(\)\)/, '回到顶部 must honor reduced motion')
  assert.ok(html.includes('replaceState'), 'filter changes must write URL state')
  assert.ok(html.lastIndexOf('applyFilters();') < html.indexOf('restoreScroll();'),
    'saved scroll must be restored after the URL filters are applied')
})

test('class-notes: latestContactOf / unresolvedMistakesOf derive the review clock and open errors (#160 P2)', () => {
  const day = 86400000
  const now = Date.parse('2026-12-16T04:00:00Z')
  const iso = (ms) => new Date(ms).toISOString()
  const note = {
    id: 'n1',
    lastSeenAt: iso(now - 10 * day),
    questions: [
      { questionId: 'fixed', correct: true, at: iso(now - 1 * day) },
      { questionId: 'still-wrong', correct: false, at: iso(now - 2 * day) },
    ],
    mistakes: [
      { questionId: 'fixed', at: iso(now - 9 * day) },
      { questionId: 'still-wrong', at: iso(now - 2 * day) },
      { questionId: 'still-wrong', at: iso(now - 8 * day) },
    ],
  }
  assert.equal(latestContactOf(note), now - 1 * day, '最新作答题 at beats lastSeenAt')
  assert.equal(unresolvedMistakesOf(note), 1, 'only the question whose latest answer is still wrong counts')
  /* A corrected question stays in history but no longer counts as open. */
  assert.equal(unresolvedMistakesOf({
    questions: [{ questionId: 'q', correct: true, at: iso(now) }],
    mistakes: [{ questionId: 'q', at: iso(now - day) }, { questionId: 'q', at: iso(now - 2 * day) }],
  }), 0)
  assert.equal(latestContactOf({ lastSeenAt: '', questions: [], mistakes: [] }), 0)
})

test('class-notes: reviewQueueOf puts unresolved mistakes first, skips today + corrected notes, caps at 12 (#160 P2)', () => {
  const day = 86400000
  const now = Date.parse('2026-12-16T04:00:00Z')
  const iso = (ms) => new Date(ms).toISOString()
  const notes = [
    { id: 'today', chapter: 'I.1', title: '今天看过', lastSeenAt: iso(now - 3600e3), questions: [], mistakes: [] },
    { id: 'wrong', chapter: 'I.2', title: '还错着', lastSeenAt: iso(now - 5 * day),
      questions: [{ questionId: 'q1', correct: false, at: iso(now - 5 * day) }],
      mistakes: [{ questionId: 'q1', at: iso(now - 5 * day) }] },
    { id: 'fixed', chapter: 'I.3', title: '已改正', lastSeenAt: iso(now - 10 * day),
      questions: [{ questionId: 'q2', correct: true, at: iso(now - 4 * day) }],
      mistakes: [{ questionId: 'q2', at: iso(now - 9 * day) }] },
    { id: 'stale', chapter: 'I.1', title: '三天没见', lastSeenAt: iso(now - 3 * day), questions: [], mistakes: [] },
    { id: 'recent', chapter: 'I.2', title: '刚见过', lastSeenAt: iso(now - 2 * day), questions: [], mistakes: [] },
    { id: 'never', chapter: 'I.1', title: '无时间', lastSeenAt: '', questions: [], mistakes: [] },
  ]
  const queue = reviewQueueOf(notes, now)
  assert.deepEqual(queue.map((item) => item.id), ['wrong', 'fixed', 'stale'],
    'mistake first, then stale by days desc; today/recent/never excluded; corrected question is stale not mistake')
  assert.equal(queue[0].kind, 'mistake')
  assert.ok(queue[0].reason.includes('还错着') && queue[0].reason.includes('1 道未消'), 'reason names the open mistakes')
  assert.equal(queue[0].unresolved, 1)
  assert.equal(queue[1].kind, 'stale')
  assert.ok(queue[1].reason.includes('4 天没见'), 'stale reason is the days since latest contact (the corrected answer, not lastSeenAt)')
  assert.equal(queue[1].unresolved, 0, '更正后的题不算未消错题')
  assert.equal(queue[2].reason, '3 天没见')
  /* Cap 12. */
  const many = Array.from({ length: 15 }, (_, index) => ({
    id: 'n' + index, chapter: 'I.1', title: 'T' + index, lastSeenAt: iso(now - (index + 4) * day), questions: [], mistakes: [],
  }))
  assert.equal(reviewQueueOf(many, now).length, 12, 'review queue is capped at 12')
})

test('class-notes: review tab renders the queue with reasons, 最近接触 and jump links (#160 P2)', () => {
  const now = Date.parse('2026-12-16T04:00:00Z')
  const book = demoNotesBook(now)
  const queue = reviewQueueOf(book.notes, now)
  assert.deepEqual(queue.map((item) => item.id), ['rel', 'set-ext', 'int-as-quotient', 'types-101'])
  const html = renderNotesHtml(book, { layout: 'full', now })

  /* Tabs + queue count; 笔记 is the default, 复习 carries the derived count. */
  assert.match(html, /data-view-tab="notes" aria-selected="true">笔记</)
  assert.match(html, /data-view-tab="review" aria-selected="false">复习 <b>4<\/b></)
  assert.match(html, /<body data-layout="full" data-view="notes">/)
  assert.match(html, /<section class="cn-review" id="cn-review-view" hidden aria-label="今天该复习">/)
  assert.match(html, /今天该复习 <b id="cn-review-count">4<\/b> 条/)
  assert.match(html, /规则：还错着的题优先（未消错题）；≥3 天没见的笔记；今天已接触过的不排队；最多 12 条/)
  assert.equal((html.match(/class="cn-review-item"/g) || []).length, 4, 'one row per queue entry')
  assert.match(html, /data-review-note="rel" data-review-kind="mistake"/)
  assert.match(html, /还错着 · 1 道未消/)
  assert.match(html, /data-review-note="set-ext" data-review-kind="stale"/)
  assert.match(html, /天没见/)
  /* Every jump target exists as a note anchor, and rows are links to it. */
  for (const item of queue) {
    assert.ok(html.includes(`href="#note-${item.id}"`), 'review row must link to the note: ' + item.id)
    assert.ok(html.includes(`id="note-${item.id}"`), 'note anchor missing: ' + item.id)
  }
  /* 「最近接触」 wording replaces the old「上次复习」label. */
  assert.ok(html.includes('最近接触'), 'the note meta must read 最近接触')
  assert.equal(html.includes('上次复习'), false, 'no stale 上次复习 wording')
  /* CSS hides the notes-only filter rows on the review view and styles the queue. */
  assert.match(html, /body\[data-view="review"\] \.cn-chapters,body\[data-view="review"\] \.cn-tools\{display:none\}/)
  assert.match(html, /\.cn-tabs\{/)
  assert.match(html, /\.cn-review-link\{/)
  /* Page script: tab switch, review jump (clears filters → scrolls to anchor), URL state. */
  assert.ok(html.includes('function setView(view)'), 'the page must switch views')
  assert.ok(html.includes('function openNote(id)'), 'review rows must open the note')
  assert.ok(html.includes("scrollIntoView({ block: 'start', behavior: scrollBehavior(reducedMotion()) })"),
    'review jump must scroll to the note and honor reduced motion')
  assert.ok(html.includes('state.view = view === \'review\' ? \'review\' : \'notes\''), 'URL state carries the view')

  /* Empty queue: explicit empty state; queue recomputes when time moves on. */
  const allToday = { ...book, notes: book.notes.map((note) => ({ ...note, lastSeenAt: new Date(now).toISOString() })) }
  assert.deepEqual(reviewQueueOf(allToday.notes, now), [])
  const emptyHtml = renderNotesHtml(allToday, { layout: 'full', now })
  assert.match(emptyHtml, /今天没有要复习的/)
  assert.match(emptyHtml, /今天该复习 <b id="cn-review-count">0<\/b> 条/)
  const later = renderNotesHtml(book, { layout: 'full', now: now + 5 * 86400000 })
  assert.match(later, /今天该复习 <b id="cn-review-count">5<\/b> 条/,
    'five days later the today note re-enters the queue (recomputed, not stored)')
})

test('class-notes: searchTextOf is explicit and highlightRanges/nearestNotesOf are deterministic (#160 P3)', () => {
  const note = {
    id: 'n', chapter: 'I.2', title: '单射 · Injective', oneLiner: '不同输入不撞同一个输出',
    keyPoints: ['唯一洞察甲'], sources: [{ label: '出处丙' }],
    questions: [{ questionId: 'q', prompt: '题干乙', why: '解析丁', options: ['选项不搜'] }],
    mistakes: [{ questionId: 'q', prompt: '易错题干戊', why: '易错解析己' }],
    figures: [{ title: '图题庚' }],
  }
  const text = searchTextOf(note)
  for (const needle of ['单射', 'injective', '唯一洞察甲', '题干乙', '解析丁', '易错题干戊', '易错解析己']) {
    assert.ok(text.includes(needle.toLowerCase()), 'searchTextOf must include ' + needle)
  }
  for (const chrome of ['要点', '出处丙', '选项不搜', '图题庚', 'I.2']) {
    assert.equal(text.includes(chrome), false, 'searchTextOf must not include chrome/unsupported text: ' + chrome)
  }
  assert.equal(searchTextOf(null), '')
  assert.equal(searchTextOf({ title: ' X ' }), 'x')

  assert.deepEqual(highlightRanges('单射与单射', '单射'), [[0, 2], [3, 5]])
  assert.deepEqual(highlightRanges('Injective injective', 'INJECTIVE'), [[0, 9], [10, 19]])
  assert.deepEqual(highlightRanges('abc', ''), [])
  assert.deepEqual(highlightRanges(null, 'a'), [])
  assert.deepEqual(highlightRanges('abc', 'zz'), [])

  const book = demoNotesBook()
  const html = renderNotesHtml(book)
  assert.ok(html.includes(String(highlightRanges)), 'the page must run the tested highlight ranges')
  assert.ok(html.includes(String(nearestNotesOf)), 'the page must run the tested nearest helper')
  const candidates = book.notes.map((entry) => ({ id: entry.id, title: entry.title, searchText: searchTextOf(entry) }))
  const typo = nearestNotesOf(candidates, 'injetive', 2)
  assert.ok(typo.length > 0 && typo[0].id === 'injective', 'a one-character typo still suggests the closest note')
  assert.ok(typo.every((item, index) => index === 0 || typo[index - 1].score >= item.score), 'nearest scores are descending')
  assert.equal(nearestNotesOf(candidates, 'injective', 1)[0].id, 'injective')
  assert.deepEqual(nearestNotesOf(candidates, 'zzzz', 3), [])
  assert.deepEqual(nearestNotesOf(candidates, '', 3), [])
  assert.ok(nearestNotesOf(candidates, '单射', 10).length <= book.notes.length)
})

test('class-notes: search matches explicit text only, reveals hit count, <mark> and nearest suggestions (#160 P3)', () => {
  const html = renderNotesHtml(demoNotesBook(), { layout: 'full' })
  const views = articleViewsOf(html)
  const today = localDay(new Date())
  const filter = (overrides) => ({ chapter: 'all', query: '', mistake: false, today: false, ...overrides })

  /* Articles carry the explicit search text; chrome/section labels never do. */
  assert.ok(views.every((view) => typeof view.searchText === 'string' && view.searchText !== ''))
  assert.ok(views.some((view) => view.searchText.includes('injective')))
  assert.equal(views.some((view) => view.searchText.includes('要点')), false, 'section label 要点 must not be searchable')
  assert.equal(views.some((view) => view.searchText.includes('目录')), false, 'nav/TOC text must not be searchable')
  assert.equal(views.filter((view) => noteMatchesFilters(view, filter({ query: '要点' }), today)).length, 0,
    'searching a chrome label must return zero hits now')
  assert.equal(views.filter((view) => noteMatchesFilters(view, filter({ query: 'injective' }), today)).length, 1)
  /* Fallback for callers that only pass text; searchText wins when present. */
  assert.equal(noteMatchesFilters({ chapter: 'all', hasMistake: false, updated: '', text: 'XYZ' }, filter({ query: 'xyz' }), today), true)
  assert.equal(noteMatchesFilters({ chapter: 'all', hasMistake: false, updated: '', text: 'abc', searchText: 'zzz' }, filter({ query: 'abc' }), today), false)

  /* Layout: sticky title + prev/next inside the full <main> before the notes; not in compact. */
  const mainAt = html.indexOf('<main class="cn-main">')
  const stickyAt = html.indexOf('<div class="cn-sticky-title" id="cn-sticky-title"')
  assert.ok(mainAt > 0 && stickyAt > mainAt && stickyAt < html.indexOf('<section class="cn-chapter-group"'), 'sticky title precedes the notes in main')
  assert.ok(html.includes('data-step="-1"') && html.includes('data-step="1"'), 'prev/next step buttons')
  assert.ok(html.includes('aria-label="上一条"') && html.includes('aria-label="下一条"'))
  assert.equal(renderNotesHtml(demoNotesBook()).includes('id="cn-sticky-title"'), false, 'compact layout has no sticky title bar')
  assert.ok(html.includes('<div class="cn-no-result" id="cn-no-result" hidden></div>'), 'no-result slot present for empty searches')

  /* CSS + script hooks for hit count, highlight marks, chip counts, keyboard. */
  assert.ok(html.includes('mark.cn-hl{'))
  assert.ok(html.includes('命中 '), 'the page must show the hit count')
  assert.ok(html.includes('function refreshChipCounts()'), 'chip counts must follow the filters')
  assert.ok(html.includes('function applyHighlights()'), 'the page must wrap matches in <mark>')
  assert.ok(html.includes('createTreeWalker'), 'highlights walk text nodes only')
  assert.ok(html.includes('function jumpToStep(delta)'), 'j/k and buttons share the step mover')
  assert.ok(html.includes("event.key === 'j'") && html.includes("event.key === 'k'"), 'j/k navigation')
  assert.ok(html.includes("event.key === '/'"), '/ focuses the search box')
  assert.ok(html.includes("event.key === 'Escape'"), 'Esc clears the search / closes the drawer')
  assert.ok(html.includes('target.isContentEditable === true'), 'typing in inputs is never hijacked')
  assert.ok(html.includes('event.metaKey || event.ctrlKey || event.altKey'), 'modifier chords are never hijacked')
  assert.ok(html.includes('nearestNotesOf(candidates, state.query, 3)'), 'no-result uses the tested nearest helper')
  assert.ok(html.includes('body[data-layout="full"] .cn-sticky-title{display:flex;position:sticky'), 'sticky title CSS')
  /* The embedded page script is valid JavaScript (template literal escapes checked). */
  assert.doesNotThrow(() => new Function(/<script>([\s\S]*?)<\/script>/.exec(html)[1]))
})

test('class-notes: export filtering reuses the page predicate and noteMarkdown is the single-note unit (#160 P4)', () => {
  const book = demoNotesBook()
  const today = localDay(new Date())
  assert.deepEqual(filterNotesForExport(book.notes, { chapter: 'I.2' }, today).map((note) => note.id), ['injective', 'rel'])
  assert.deepEqual(filterNotesForExport(book.notes, { mistake: true }, today).map((note) => note.id), ['rel'])
  assert.deepEqual(filterNotesForExport(book.notes, { today: true }, today).map((note) => note.id), ['injective'])
  assert.deepEqual(filterNotesForExport(book.notes, { query: 'injective' }, today).map((note) => note.id), ['injective'])
  assert.deepEqual(filterNotesForExport(book.notes, { chapter: 'I.2', query: '单射' }, today).map((note) => note.id), ['injective'])
  assert.deepEqual(filterNotesForExport(book.notes, {}, today).map((note) => note.id), book.notes.map((note) => note.id))
  /* The same filters must select the same notes the page's DOM predicate selects. */
  const views = articleViewsOf(renderNotesHtml(book))
  const viewById = new Map(book.notes.map((note, index) => [note.id, views[index]]))
  for (const filters of [{ chapter: 'I.2' }, { mistake: true }, { today: true }, { query: 'injective' }]) {
    const fromExport = filterNotesForExport(book.notes, filters, today).map((note) => note.id)
    const normalized = { chapter: 'all', query: '', mistake: false, today: false, ...filters, query: String(filters.query || '').trim().toLowerCase() }
    const fromPage = book.notes.filter((note) => noteMatchesFilters(viewById.get(note.id), normalized, today)).map((note) => note.id)
    assert.deepEqual(fromExport, fromPage, 'export and page filters must agree for ' + JSON.stringify(filters))
  }
  /* One note = one Markdown block; the full export embeds those blocks verbatim. */
  const single = noteMarkdown(book.notes.find((note) => note.id === 'injective'))
  assert.match(single, /^## I\.2 · 单射 · Injective/m)
  assert.match(single, /\*\*做过的题\*\*/)
  assert.ok(renderNotesMarkdown(book).includes(single), 'the full export must contain the single-note block')
})

test('class-notes: notesHealthWarnings reports structural problems read-only (#160 P4)', () => {
  assert.deepEqual(notesHealthWarnings({ notes: [] }), [])
  const demoWarnings = notesHealthWarnings(demoNotesBook())
  assert.deepEqual(demoWarnings, ['note types-101: missing chapter (shown as 未分章)'],
    'the chapterless fixture note is the only structural warning')
  const chaptered = demoNotesBook()
  chaptered.notes = chaptered.notes.filter((note) => note.chapter !== '')
  assert.deepEqual(notesHealthWarnings(chaptered), [])
  const warnings = notesHealthWarnings({
    notes: [
      { id: 'dup', chapter: '', questions: [{ questionId: '', correct: true }], mistakes: [{ questionId: 'ghost', at: '' }], figures: [{ src: '', file: '' }, { src: '/etc/passwd', file: 'x.png' }, { src: '/sokonanoda-notes-asset?path=missing.png', file: 'missing.png' }, { src: '/sokonanoda-notes-asset?path=ok.png', file: 'ok.png' }] },
      { id: 'dup', chapter: 'I.1', questions: [{ questionId: 'not-in-bank', correct: false }], mistakes: [], figures: [] },
    ],
  }, { knownQuestionIds: ['known'], allowedFigureFiles: ['ok.png'] })
  const joined = warnings.join('\n')
  assert.ok(joined.includes('duplicate note id: dup'))
  assert.ok(joined.includes('missing chapter'))
  assert.ok(joined.includes('question with empty questionId'))
  assert.ok(joined.includes('mistake questionId not in bank: ghost'))
  assert.equal(notesHealthWarnings({ notes: [{ id: 'm', chapter: 'I.1', questions: [], mistakes: [{ questionId: '' }], figures: [] }] })
    .some((line) => line.includes('mistake with empty questionId')), true)
  assert.ok(joined.includes('figure missing src'))
  assert.ok(joined.includes('figure src outside the asset route: /etc/passwd'))
  assert.ok(joined.includes('figure not servable (not whitelisted): missing.png'))
  assert.ok(joined.includes('questionId not in bank: not-in-bank'))
  /* Read-only: the input fixture is untouched (no auto-deletion). */
  const fixture = { notes: [{ id: 'x', chapter: '', questions: [], mistakes: [], figures: [] }] }
  const before = JSON.stringify(fixture)
  notesHealthWarnings(fixture)
  assert.equal(JSON.stringify(fixture), before, 'the health check must never mutate the ledger')
  assert.equal(notesViewOf({ id: 'n', lastSeenAt: '2026-12-16T00:30:00Z', mistakes: [{ questionId: 'q' }] }).hasMistake, true)
})

test('class-notes: page renders export links, print button, copy-single payload and figure fallback (#160 P4)', () => {
  const book = demoNotesBook()
  const html = renderNotesHtml(book, { layout: 'full' })
  assert.match(html, /id="cn-export-current" href="sokonanoda-notes\.md\?download=1" download>导出当前（5 条）</)
  assert.match(html, /id="cn-export-all" href="sokonanoda-notes\.md\?download=1" download>导出全部（5 条）</)
  assert.match(html, /id="cn-print-btn"/)
  assert.equal((html.match(/class="cn-copy"/g) || []).length, 5, 'one copy button per note')
  assert.ok(html.includes('data-copy-note="injective"'), 'copy button names the note id')
  /* Copy-single payload: a JSON script map id → Markdown, safe inside <script>. */
  const mapMatch = /<script type="application\/json" id="cn-note-md">([\s\S]*?)<\/script>/.exec(html)
  assert.ok(mapMatch !== null, 'the copy payload script must exist')
  assert.equal(mapMatch[1].includes('</script>'), false, 'the JSON payload must not break out of its script tag')
  const mdMap = JSON.parse(mapMatch[1])
  assert.deepEqual(Object.keys(mdMap).sort(), book.notes.map((note) => note.id).sort())
  assert.match(mdMap.injective, /^## I\.2 · 单射 · Injective/m)

  /* Export links follow the current filter; print + copy + fallback handlers exist. */
  assert.ok(html.includes('function refreshExportLinks(shown)'))
  assert.ok(html.includes("currentLink.href = 'sokonanoda-notes.md?'"))
  assert.ok(html.includes("currentLink.textContent = '导出当前（' + shown + ' 条）'"))
  assert.ok(html.includes("printButton.addEventListener('click', function () { try { window.print()"))
  assert.ok(html.includes('navigator.clipboard.writeText'), 'copy uses the async clipboard first')
  assert.ok(html.includes("button.textContent = ok ? '已复制' : '复制失败'"), 'copy reports its outcome in the button')
  assert.ok(html.includes('function markFigureBroken(img)'), 'runtime figure fallback exists')
  assert.ok(html.includes("placeholder.textContent = '图解加载失败'"), 'figure failure text')
  assert.ok(html.includes("img.addEventListener('error', function () { markFigureBroken(img); })"), 'broken figures are caught')

  /* Print CSS: hides chrome, keeps the notes, avoids splitting notes across pages. */
  assert.ok(html.includes('@media print{'))
  assert.ok(html.includes('body[data-layout="full"] .cn-toc,body[data-layout="full"] .cn-sticky-title{display:none!important}'))
  assert.ok(html.includes('.cn-note,.cn-chapter-group{break-inside:avoid;page-break-inside:avoid}'))
  assert.ok(html.includes('.cn-copy{'))
  assert.ok(html.includes('.cn-figure-missing{'))
  assert.ok(html.includes('.cn-chapter-group.is-collapsed .cn-chapter-body{display:block}'), 'print expands collapsed chapters')

  /* Missing-src figure (renderer-level) ⇒ 「图解缺失」 placeholder, no broken img. */
  const missingBook = {
    course: 'set-theory',
    updatedAt: '2026-12-16T00:00:00Z',
    notes: [{ id: 'fig', chapter: 'I.1', title: '图题', oneLiner: '', keyPoints: [], questions: [], mistakes: [], sources: [], lastSeenAt: '2026-12-01T00:00:00Z',
      figures: [{ id: 'gone', file: '', src: '', alt: '缺失图', title: '' }] }],
  }
  const missingHtml = renderNotesHtml(missingBook)
  assert.ok(missingHtml.includes('图解缺失：缺失图'))
  assert.ok(missingHtml.includes('data-figure-missing="1"'))
  assert.equal(missingHtml.includes('<img src=""'), false, 'a figure without src must not render an empty <img>')
  assert.ok(html.includes('data-figure-state="ok"') || html.includes('<figure class="cn-figure"'), 'normal figures keep their <img>')
})

test('class-notes: figures reserve their aspect ratio, sticky title hides on 0 hits, scroll-spy replaced IO (#160 P4)', () => {
  const withFigure = demoNotesBook().notes.find((note) => note.id === 'set-ext')
  assert.equal(withFigure.figures[0].width, 1128)
  assert.equal(withFigure.figures[0].height, 626)
  const injective = figuresForNote('injective')[0]
  assert.equal(injective.width, 1128)
  assert.equal(injective.height, 600)
  const mono = figuresForNote('image-elim')[0]
  assert.equal(mono.width, 1147)
  assert.equal(mono.height, 588)
  const html = renderNotesHtml(demoNotesBook(), { layout: 'full' })
  assert.ok(html.includes('alt="A ⊆ B 与 B ⊆ A 同时成立时两个集合重合" width="1128" height="626"'),
    'the figure img must carry intrinsic width/height so lazy loading cannot shift the jump target')
  /* No empty sticky bar on a 0-hit search, and no IntersectionObserver race. */
  assert.ok(html.includes('stickyTitle.hidden = note === null'))
  assert.ok(html.includes('body[data-layout="full"] .cn-sticky-title[hidden]{display:none!important}'))
  assert.equal(html.includes('IntersectionObserver'), false, 'current-note tracking is deterministic scroll-spy now')
  assert.ok(html.includes('function refreshCurrentByScroll()'))
  assert.ok(html.includes('function holdCurrent(note)'))
  assert.ok(html.includes("window.addEventListener('scroll'"))
  assert.ok(html.includes('window.ResizeObserver(syncNavHeight).observe(nav)'), 'nav height changes must refresh --cn-nav-h')
  assert.ok(html.includes('document.fonts.ready.then(syncNavHeight)'), 'fonts change nav height; scroll margins follow')
})

test('class-notes: Markdown export opens with a chapter TOC and keeps the book body after it', () => {
  const markdown = renderNotesMarkdown(demoNotesBook())
  const toc = markdown.indexOf('## 目录')
  const firstNote = markdown.indexOf('## I.1 · ')
  assert.ok(toc > 0, 'the export must have a 目录 section')
  assert.ok(toc < firstNote, '目录 comes before the notes')

  assert.match(markdown, /- \*\*I\.1\*\*（1 个知识点 · 0 题）\n  - 集合相等 · Set\.ext/)
  assert.match(markdown, /- \*\*I\.2\*\*（2 个知识点 · 2 题）\n  - 单射 · Injective\n  - 关系 · Rel/)
  assert.match(markdown, /- \*\*II\.1\*\*（1 个知识点 · 0 题）\n  - 整数 · Int = Quot intRel/)
  assert.match(markdown, /- \*\*未分章\*\*（1 个知识点 · 0 题）/)

  /* The TOC chapter order is the body order: I.1 < I.2 < II.1 < 未分章. */
  const order = ['**I.1**', '**I.2**', '**II.1**', '**未分章**'].map((label) => markdown.indexOf(label))
  assert.deepEqual([...order].sort((left, right) => left - right), order)
})


test('GET /sokonanoda-notes*: owner-only, read-only and whitelisted PNG assets', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-notes-routes-'))
  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  try {
    const paths = host.webServer.routes.map((route) => route.path)
    for (const routePath of ['/sokonanoda-notes', '/sokonanoda-notes-view', '/sokonanoda-notes.md', '/sokonanoda-notes-asset']) {
      assert.ok(paths.includes(routePath), 'missing notes route ' + routePath)
    }

    const ledgerRoute = routeOf(host, '/sokonanoda-notes')
    const mine = await callRouteUrl(ledgerRoute, '/sokonanoda-notes', OWNER)
    assert.equal(mine.status, 200)
    const body = JSON.parse(mine.body)
    assert.equal(body.ok, true)
    assert.equal(body.book.schema, NOTES_SCHEMA)
    assert.deepEqual(body.book.notes, [])

    const meta = await callRouteUrl(ledgerRoute, '/sokonanoda-notes?meta=1', OWNER)
    assert.equal(meta.status, 200)
    assert.equal(JSON.parse(meta.body).ok, true)
    assert.equal(typeof JSON.parse(meta.body).updatedAt, 'string')
    assert.equal(JSON.parse(meta.body).count, 0)

    const forbidden = await callRouteUrl(ledgerRoute, '/sokonanoda-notes', { principal: { kind: 'visitor' } })
    assert.equal(forbidden.status, 403)
    const method = await callRouteUrl(ledgerRoute, '/sokonanoda-notes', OWNER, 'POST')
    assert.equal(method.status, 405)
    assert.match(method.headers.allow || '', /GET/)

    const view = await callRouteUrl(routeOf(host, '/sokonanoda-notes-view'), '/sokonanoda-notes-view', OWNER)
    assert.equal(view.status, 200)
    assert.match(view.headers['content-type'], /text\/html/)
    assert.match(view.body, /课堂笔记/)
    assert.match(view.body, /sokonanoda-notes\?meta=1/)
    assert.match(view.body, /<body data-layout="compact" data-view="notes">/)
    /* #160: the main-area panel iframe asks for the full two-column layout. */
    const fullView = await callRouteUrl(routeOf(host, '/sokonanoda-notes-view'), '/sokonanoda-notes-view?layout=full', OWNER)
    assert.equal(fullView.status, 200)
    assert.match(fullView.body, /<body data-layout="full" data-view="notes">/)

    const markdown = await callRouteUrl(routeOf(host, '/sokonanoda-notes.md'), '/sokonanoda-notes.md', OWNER)
    assert.equal(markdown.status, 200)
    assert.match(markdown.headers['content-type'], /text\/markdown/)
    assert.match(markdown.body, /^# 课堂笔记/m)

    const assetRoute = routeOf(host, '/sokonanoda-notes-asset')
    const png = await callRouteUrl(assetRoute, '/sokonanoda-notes-asset?path=injective.png', OWNER)
    assert.equal(png.status, 200)
    assert.equal(png.headers['content-type'], 'image/png')
    assert.ok(Number(png.headers['content-length']) > 1000, 'real PNG bytes expected')
    const traversal = await callRouteUrl(assetRoute, '/sokonanoda-notes-asset?path=' + encodeURIComponent('../injective.png'), OWNER)
    assert.equal(traversal.status, 400)
    const outside = await callRouteUrl(assetRoute, '/sokonanoda-notes-asset?path=hero-vscode.png', OWNER)
    assert.equal(outside.status, 404)
    const notPng = await callRouteUrl(assetRoute, '/sokonanoda-notes-asset?path=notes.txt', OWNER)
    assert.equal(notPng.status, 400)
    const assetForbidden = await callRouteUrl(assetRoute, '/sokonanoda-notes-asset?path=injective.png', { principal: { kind: 'visitor' } })
    assert.equal(assetForbidden.status, 403)
    const assetPost = await callRouteUrl(assetRoute, '/sokonanoda-notes-asset?path=injective.png', OWNER, 'POST')
    assert.equal(assetPost.status, 405)
  } finally {
    await host.disposeAll()
  }
})

test('GET /sokonanoda-notes*: every figure of a legacy ledger is served as image/png (#158)', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-notes-legacy-routes-'))
  writeLegacyLedger(dataDir)
  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  try {
    const response = await callRouteUrl(routeOf(host, '/sokonanoda-notes'), '/sokonanoda-notes', OWNER)
    assert.equal(response.status, 200)
    const book = JSON.parse(response.body).book
    const figures = book.notes.flatMap((note) => note.figures || [])
    assert.ok(figures.some((figure) => figure.file === 'thm-tikz-image-mono.png'),
      'the served ledger must carry the migrated image-elim figure: ' + JSON.stringify(figures))

    /* Every figure the page can render must come back 200 image/png — the
     * assertion whose absence let the #158 dead link ship. */
    const assetRoute = routeOf(host, '/sokonanoda-notes-asset')
    for (const figure of figures) {
      assert.ok(allowedFigureFiles().has(figure.file), 'served figure is not whitelisted: ' + figure.file)
      const png = await callRouteUrl(assetRoute, figure.src, OWNER)
      assert.equal(png.status, 200, 'figure must be served: ' + figure.src)
      assert.equal(png.headers['content-type'], 'image/png')
      assert.ok(Number(png.headers['content-length']) > 1000, 'real PNG bytes expected: ' + figure.src)
    }
    const imageMono = await callRouteUrl(assetRoute,
      '/sokonanoda-notes-asset?path=thm-tikz-image-mono.png', OWNER)
    assert.equal(imageMono.status, 200, '#158 acceptance: the figure path must no longer 404')
    assert.equal(imageMono.headers['content-type'], 'image/png')

    /* The iframe page renders the same migrated figure. */
    const view = await callRouteUrl(routeOf(host, '/sokonanoda-notes-view'), '/sokonanoda-notes-view', OWNER)
    assert.equal(view.status, 200)
    assert.match(view.body, /\/sokonanoda-notes-asset\?path=thm-tikz-image-mono\.png/)
    assert.ok(!view.body.includes('retired.png'), 'no dead figure may reach the page')

    /* Remote (tunnel / LAN) pages ask for relative assets so the iframe and
     * its polling stay under the gated `/remote` channel instead of hitting
     * the tunnel root with a 401. */
    const remoteView = await callRouteUrl(routeOf(host, '/sokonanoda-notes-view'),
      '/sokonanoda-notes-view?remote=1', OWNER)
    assert.equal(remoteView.status, 200)
    assert.match(remoteView.body, /sokonanoda-notes-asset\?path=thm-tikz-image-mono\.png/)
    assert.equal(/["']\/sokonanoda-notes-asset\?path=/.test(remoteView.body), false,
      'remote view must not emit root-absolute asset URLs')
    assert.match(remoteView.body, /window\.fetch\('sokonanoda-notes\?meta=1'/)
  } finally {
    await host.disposeAll()
  }
})

test('GET /sokonanoda-notes.md: filters follow page state, download=1 is an attachment, no query stays full (#160 P4)', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-notes-export-'))
  const book = demoNotesBook()
  fs.mkdirSync(path.join(dataDir, 'notes'), { recursive: true })
  fs.writeFileSync(path.join(dataDir, 'notes', 'set-theory.json'), JSON.stringify(book), 'utf8')
  /* Startup reconciliation rebuilds attached questions/mistakes from the quiz
   * history: seed the same two attempts the fixture attached by hand. */
  fs.mkdirSync(path.join(dataDir, 'quiz'), { recursive: true })
  fs.writeFileSync(path.join(dataDir, 'quiz', 'default.json'), JSON.stringify({
    version: 1,
    history: [
      { qid: 'I.2.inj-1', choice: 1, correct: true, at: '2026-11-29T02:30:00Z' },
      { qid: 'I.2.rel-1', choice: 2, correct: false, at: '2026-11-29T02:40:00Z' },
    ],
  }), 'utf8')
  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  try {
    const route = routeOf(host, '/sokonanoda-notes.md')
    const served = JSON.parse((await callRouteUrl(routeOf(host, '/sokonanoda-notes'), '/sokonanoda-notes', OWNER)).body).book
    const full = await callRouteUrl(route, '/sokonanoda-notes.md', OWNER)
    assert.equal(full.status, 200)
    assert.match(full.headers['content-type'], /text\/markdown/)
    assert.equal(full.headers['content-disposition'], undefined, 'plain export stays copyable, not an attachment')
    assert.equal(full.body, renderNotesMarkdown(served), 'no query = the whole ledger, byte for byte')

    const onlyI2 = await callRouteUrl(route, '/sokonanoda-notes.md?chapter=I.2', OWNER)
    assert.equal(onlyI2.status, 200)
    assert.ok(onlyI2.body.includes('## I.2 · 单射 · Injective'))
    assert.ok(onlyI2.body.includes('## I.2 · 关系 · Rel'))
    assert.equal(onlyI2.body.includes('## I.1 · '), false, 'chapter filter drops other chapters')
    assert.ok(onlyI2.body.includes('2 个知识点'), 'the count line follows the filtered notes')

    const onlySearch = await callRouteUrl(route, '/sokonanoda-notes.md?q=injective', OWNER)
    assert.ok(onlySearch.body.includes('## I.2 · 单射 · Injective'))
    assert.equal(onlySearch.body.includes('## I.2 · 关系 · Rel'), false)

    const onlyMistake = await callRouteUrl(route, '/sokonanoda-notes.md?mistake=1', OWNER)
    assert.ok(onlyMistake.body.includes('## I.2 · 关系 · Rel'))
    assert.equal(onlyMistake.body.includes('## I.2 · 单射 · Injective'), false)

    const onlyToday = await callRouteUrl(route, '/sokonanoda-notes.md?today=1', OWNER)
    assert.ok(onlyToday.body.includes('## I.2 · 单射 · Injective'))
    assert.equal(onlyToday.body.includes('## I.2 · 关系 · Rel'), false)

    /* The page's own predicate picks the same notes for the same filter. */
    const today = localDay(new Date())
    const views = articleViewsOf(renderNotesHtml(served))
    const pageIds = served.notes
      .filter((note, index) => noteMatchesFilters(views[index], { chapter: 'all', query: 'injective', mistake: false, today: false }, today))
      .map((note) => note.id)
    assert.deepEqual(pageIds, ['injective'])
    assert.ok(onlySearch.body.includes('## I.2 · 单射 · Injective'))

    const download = await callRouteUrl(route, '/sokonanoda-notes.md?download=1', OWNER)
    assert.equal(download.status, 200)
    assert.match(download.headers['content-disposition'] || '', /^attachment; filename="sokonanoda-notes-set-theory\.md"$/)
    const downloadFiltered = await callRouteUrl(route, '/sokonanoda-notes.md?chapter=I.2&download=1', OWNER)
    assert.match(downloadFiltered.headers['content-disposition'] || '', /^attachment;/)
    assert.equal(downloadFiltered.body.includes('## I.1 · '), false)

    const forbidden = await callRouteUrl(route, '/sokonanoda-notes.md?chapter=I.2', { principal: { kind: 'visitor' } })
    assert.equal(forbidden.status, 403)
    const post = await callRouteUrl(route, '/sokonanoda-notes.md?download=1', OWNER, 'POST')
    assert.equal(post.status, 405)
  } finally {
    await host.disposeAll()
  }
})

test('apply(): startup reconciliation attaches questions answered before this Host loaded', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-notes-startup-'))
  fs.mkdirSync(path.join(dataDir, 'quiz'), { recursive: true })
  fs.writeFileSync(path.join(dataDir, 'quiz', 'default.json'), JSON.stringify({
    version: 1,
    history: [{ qid: 'I.2.inj-1', choice: 2, correct: false, at: '2026-11-27T01:00:00Z' }],
  }), 'utf8')
  const { payload } = cardPayload('injective')
  const book = emptyBook('set-theory')
  upsertKnowledgeCard(book, extractKnowledgeCards(payload)[0])
  fs.mkdirSync(path.join(dataDir, 'notes'), { recursive: true })
  fs.writeFileSync(path.join(dataDir, 'notes', 'set-theory.json'), JSON.stringify(book), 'utf8')

  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  try {
    const response = await callRouteUrl(routeOf(host, '/sokonanoda-notes'), '/sokonanoda-notes', OWNER)
    assert.equal(response.status, 200)
    const body = JSON.parse(response.body)
    assert.equal(body.book.notes.length, 1)
    assert.equal(body.book.notes[0].questions.length, 1)
    assert.equal(body.book.notes[0].questions[0].questionId, 'I.2.inj-1')
    assert.equal(body.book.notes[0].questions[0].correct, false)
    assert.equal(body.book.notes[0].mistakes.length, 1)
    const ledger = readLedger(path.join(dataDir, 'notes', 'set-theory.json'), 'set-theory')
    assert.equal(ledger.notes[0].questions[0].questionId, 'I.2.inj-1', 'reconciliation must persist')
  } finally {
    await host.disposeAll()
  }
})

test('apply(): a fast knowledge-card reply lands in the class-notes ledger', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-notes-fast-'))
  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  try {
    const command = (rawInput) => host.commands[0].handler({
      agent: { session: { id: 'notes-fast' } }, rawInput,
    })
    assert.equal(command('on').kind, 'success')
    const base = {
      provider: 'opencode-go-7',
      model: 'deepseek-v4.1-flash',
      sessionId: 'notes-fast',
    }
    /* Turn 1 opens the quiz (the service persists issued_qid). */
    const opened = await collect(host.listeners[0](Object.freeze({
      ...base,
      messages: [systemMsg(), userMsg('开始做题')],
      signal: new AbortController().signal,
    }), slowStream()))
    assert.ok(opened.some((chunk) => chunk.type === 'text-delta'), 'quiz opener must answer locally')
    /* Turn 2 asks for the explanation card of the issued question. */
    const request = Object.freeze({
      ...base,
      messages: [systemMsg(), userMsg('开始做题'), assistantMsg('…'), userMsg('不懂')],
      signal: new AbortController().signal,
    })
    const slow = slowStream()
    const chunks = await collect(host.listeners[0](request, slow))
    const reply = chunks.filter((chunk) => chunk.type === 'text-delta').map((chunk) => chunk.text).join('')
    assert.match(reply, /```learn-card\n/, '快路径 must answer locally: ' + reply.slice(0, 200))
    assert.equal(slow.called, false)

    const response = await callRouteUrl(routeOf(host, '/sokonanoda-notes'), '/sokonanoda-notes', OWNER)
    assert.equal(response.status, 200)
    const body = JSON.parse(response.body)
    assert.ok(body.book.notes.length >= 1, 'a seen knowledge card must create a note')
    const note = body.book.notes[0]
    assert.ok(note.id !== '' && typeof note.title === 'string' && note.title !== '')
    assert.ok(Array.isArray(note.keyPoints) && note.keyPoints.length > 0, 'review points must be extracted')
    assert.ok(fs.existsSync(path.join(dataDir, 'notes', 'set-theory.json')), 'ledger must persist on disk')
  } finally {
    await host.disposeAll()
  }
})

// ───────────────────── 会话预检（issue #151） ─────────────────────

/** 起一个只用于预检测试的服务（临时 state；注入 runner/日志）。 */
async function startPreflightService(options = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-preflight-'))
  const logs = []
  const service = await core.startQuizService({
    repoRoot: REPO,
    stateDir: path.join(dataDir, 'quiz'),
    runDir: path.join(dataDir, 'logs'),
    cardsMode: 'learn',
    log: (line) => logs.push(String(line)),
    ...options,
  })
  const stateFile = path.join(dataDir, 'quiz', 'default.json')
  const ask = async (texts) => composeReplyText(await callProxy({
    proxyUrl: `${service.url}/v1/chat/completions`, timeoutMs: 20000,
  }, {
    model: 'quiz-auto', stream: false, tools: [LEARN_CARD_TOOL_DECLARATION],
    messages: toProxyMessages({ sessionId: 'preflight-test', messages: [systemMsg(), ...texts.map((text) => userMsg(text))] }, core),
  }, undefined))
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  return { service, stateFile, logs, ask, readState }
}

test('preflight: blocker ⇒ 不发坏题（跳过 + preflight-blocked 日志），下一道好题照常发', async () => {
  const calls = []
  const runner = async ({ qid }) => {
    calls.push(qid)
    if (calls.length === 1) {
      return {
        ok: true,
        blocked: [{ code: 'X11', field: 'prompt', name: '', note: '自造术语「落点」' }],
        warnings: [],
      }
    }
    return { ok: true, blocked: [], warnings: [] }
  }
  const { service, logs, ask, readState } = await startPreflightService({ preflightRunner: runner })
  try {
    const reply = await ask(['开始做题'])
    assert.ok(calls.length >= 2, '预检必须真的被调用（blocker 后要继续取下一道）')
    const blockedQid = calls[0]
    const state = readState()
    assert.notEqual(state.issued_qid, blockedQid, '被拦下的题绝不能成为 issued')
    assert.equal(state.issued_qid, calls[1], '跳过后发的必须是下一道题')
    assert.ok(Array.isArray(state.skipped) && state.skipped.includes(blockedQid),
      '被拦下的题要记进 skipped（引擎 advance 的唯一跳过通道）')
    assert.ok(logs.some((line) => line.startsWith('preflight-blocked ' + blockedQid + ':')),
      '内部日志必须写明「跳过 qid + 原因」')
    assert.ok(logs.some((line) => line.includes('X11')), '日志要带 blocker 原因')
    assert.match(reply, /```learn-card\n/, '好题照常出卡片')
  } finally {
    await service.close()
  }
})

test('preflight: exit 3 / 预检不可用 ⇒ fail-open（照常出题 + 一行警告，不静默）', async () => {
  const runner = async () => ({ ok: false, degraded: 'preflight exit 3（前提缺失）：boom' })
  const { service, logs, ask, readState } = await startPreflightService({ preflightRunner: runner })
  try {
    const reply = await ask(['开始做题'])
    assert.match(reply, /内容预检暂不可用/, '预检不可用要给用户一行可见警告')
    assert.match(reply, /```learn-card\n/, '预检不可用绝不能打断正常出题')
    assert.ok(logs.some((line) => line.startsWith('preflight-degraded ')), '降级要写日志')
    assert.equal(typeof readState().issued_qid, 'string', '正常流程仍要发出题')
  } finally {
    await service.close()
  }
})

test('preflight: 连续被拦 ⇒ 可读维护提示，不发题也不崩', async () => {
  const runner = async () => ({
    ok: true,
    blocked: [{ code: 'card', field: '', name: 'foo_lemma', note: '选项点名的引理没出现在推送卡里' }],
    warnings: [],
  })
  const { service, logs, ask } = await startPreflightService({ preflightRunner: runner })
  try {
    const reply = await ask(['开始做题'])
    assert.match(reply, /暂停出题/, '全被拦下要给可读维护提示（不是报错栈）')
    assert.ok(!reply.includes('```learn-card'), '全被拦下时不能发题卡')
    assert.ok(logs.filter((line) => line.startsWith('preflight-blocked ')).length >= core.PREFLIGHT_MAX_SKIPS,
      '每次跳过都要留日志')
  } finally {
    await service.close()
  }
})

test('preflight: 真脚本 + 真 state 跑通（#151 接口），缺脚本时诚实降级', async () => {
  const { service, stateFile, readState } = await startPreflightService({})
  try {
    await composeReplyText(await callProxy({
      proxyUrl: `${service.url}/v1/chat/completions`, timeoutMs: 20000,
    }, {
      model: 'quiz-auto', stream: false, tools: [LEARN_CARD_TOOL_DECLARATION],
      messages: toProxyMessages({ sessionId: 'preflight-real', messages: [systemMsg(), userMsg('开始做题')] }, core),
    }, undefined))
    const qid = readState().issued_qid
    const verdict = await core.runLessonPreflight(service.app, stateFile, qid, { fresh: true })
    assert.equal(verdict.ok, true, '真脚本必须能跑：' + JSON.stringify(verdict))
    assert.deepEqual(verdict.blocked, [], '当前题库的 learner path 不应有 blocker')
    const missing = await core.runLessonPreflight(
      { ...service.app, preflightScript: path.join(stateFile, '..', 'missing-preflight.py') },
      stateFile, qid, { fresh: true })
    assert.equal(missing.ok, false, '缺脚本必须诚实降级')
    assert.match(missing.degraded, /找不到预检脚本/)
  } finally {
    await service.close()
  }
})


/* --------------------------------------- #364 proof card state/stage audit */

test('apply(): /sokonanoda-proof-current exposes only the current proof stage view (no body content)', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-proof-current-'))
  const proofId = 'set-theory/I.11/unit32-pointwise/isSup_pointwise'
  const body = ['unfold IsSup', 'constructor', 'unfold UpperBound']
  writeQuizState(dataDir, {
    version: 1,
    issued_proof: proofId,
    proof_body: body,
    proof_done: {},
    proof_stage: { [proofId]: body.length },
    proof_skipped: [],
    last_proof_close: null,
    proof_future: null,
    history: [],
  })
  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 20000 })
  try {
    const route = host.webServer.routes.find((item) => item.path === '/sokonanoda-proof-current')
    assert.ok(route !== undefined, 'the proof-current route must be registered')
    assert.equal(route.auth, 'anonymous', 'the read-only proof stage badge route is same-origin anonymous')
    const live = await callRouteUrl(route, '/sokonanoda-proof-current', {})
    assert.equal(live.status, 200)
    assert.equal(live.headers['cache-control'], 'no-store')
    const view = JSON.parse(live.body)
    assert.deepEqual(
      { ok: view.ok, kind: view.kind, proofId: view.proofId, stage: view.stage, closed: view.closed, skipped: view.skipped, future: view.future },
      { ok: true, kind: 'live', proofId, stage: 3, closed: null, skipped: [], future: null },
    )
    assert.ok(typeof view.updatedAt === 'number' && view.updatedAt > 0)
    assert.equal(JSON.stringify(view).includes('unfold IsSup'), false, 'route must never expose proof body content')
    assert.equal('tactics' in view, false)
    assert.equal('values' in view, false)

    /* Closed proof + preserved branch view. */
    writeQuizState(dataDir, {
      version: 1,
      issued_proof: null,
      proof_body: [],
      proof_done: { [proofId]: true },
      proof_stage: { [proofId]: 5 },
      proof_skipped: ['set-theory/I.1/unit104-classical/not_forall_imp_exists'],
      last_proof_close: { proofId, body: body.slice(0, 2), stage: 2, at: 't' },
      proof_future: { proofId, baseStage: 1, stage: 3, body: body.slice(0, 3), at: 't' },
    })
    const closedView = JSON.parse((await callRouteUrl(route, '/sokonanoda-proof-current', {})).body)
    assert.equal(closedView.kind, 'closed')
    assert.equal(closedView.proofId, proofId)
    assert.equal(closedView.stage, 2)
    assert.deepEqual(closedView.closed, { proofId, stage: 2 })
    assert.deepEqual(closedView.skipped, ['set-theory/I.1/unit104-classical/not_forall_imp_exists'])
    assert.equal(closedView.future, null, 'a closed proof has no live future branch view')

    /* No state file ⇒ kind none (never a 500). */
    fs.rmSync(path.join(dataDir, 'quiz', 'default.json'), { force: true })
    const noneView = JSON.parse((await callRouteUrl(route, '/sokonanoda-proof-current', {})).body)
    assert.equal(noneView.ok, true)
    assert.equal(noneView.kind, 'none')
  } finally {
    await host.disposeAll()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})

test('#364 apply(): old-card submit over the fast path rebases to that card and audits cardStage/stateToken/currentStage/rewoundFrom in decisions', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sokonanoda-dsh-card-state-'))
  const proofId = 'set-theory/I.11/unit32-pointwise/isSup_pointwise'
  const B4 = ['unfold IsSup', 'constructor', 'unfold UpperBound', 'intro f hf\nunfold PointwiseLe']
  const B7 = B4.concat([
    'intro a',
    'have hsup : IsSup β r (fun (y : β) => ∃ (f : α → β), F f ∧ (f a) = y) (h a) := hh a',
    'apply And.left hsup (f a)\napply Exists.intro f\napply And.intro hf\nrfl',
  ])
  const oldToken = proofStateToken(proofId, 4, B4)
  const state = (body, stage) => ({
    version: 1,
    issued_qid: null,
    issued_at: null,
    issued_code: null,
    history: [],
    flow: { served: 0, lastExercise: 0 },
    issued_proof: proofId,
    proof_body: body.slice(),
    proof_done: {},
    proof_stage: { [proofId]: stage },
    proof_skipped: [],
    last_card: 'proof',
    last_proof_close: null,
    last_decision: null,
  })
  writeQuizState(dataDir, state(B7, 7))
  const host = captureHost()
  await apply(host.ctx, { dataDir, timeoutMs: 30000 })
  const sessionId = 'card-state-364'
  const request = (messages) => Object.freeze({
    provider: 'opencode-go-7',
    model: 'deepseek-v4.1-flash',
    messages,
    sessionId,
    signal: new AbortController().signal,
  })
  try {
    host.commands[0].handler({ agent: { session: { id: sessionId } }, rawInput: 'on' })
    const slow = slowStream()
    const text = collectText(await collect(host.listeners[0](
      request([systemMsg(), userMsg('> ' + proofId + ' · 提交这一步 @' + oldToken + '\nintro a')]), slow)))
    assert.equal(slow.called, false, 'an old-card proof step must stay on the fast path')
    const fence = text.match(/```learn-card\n([\s\S]*?)\n```/)
    assert.ok(fence !== null, 'old-card submit must return a learn-card fence')
    const card = JSON.parse(fence[1])
    assert.equal(card.kind, 'goal')
    assert.equal(card.payload.stage, 5, 'old stage-4 card lands at 4+1=5, not 8')
    assert.deepEqual(card.payload.tactics, B4.concat(['intro a']))
    assert.ok(String(card.payload.note).startsWith('已回到第 4 步（旧卡）继续；'), card.payload.note)
    assert.ok(String(card.payload.note).includes('原第 5–7 步（共 3 步）已保留为可恢复的后续分支（第 7 步）'), card.payload.note)
    assert.deepEqual(card.payload.future, { stage: 7, baseStage: 4 })
    assert.equal(card.payload.stateNotice, undefined, 'tagged card action carries its own state')

    const after = JSON.parse(fs.readFileSync(path.join(dataDir, 'quiz', 'default.json'), 'utf8'))
    assert.deepEqual(after.proof_body, B4.concat(['intro a']))
    assert.equal(after.proof_future.stage, 7)
    assert.equal(after.proof_future.baseStage, 4)
    assert.deepEqual(after.proof_future.body, B7)

    const decisions = readDecisions(dataDir)
    const fast = decisions.filter((entry) => entry.event === 'fast').at(-1)
    assert.ok(fast !== undefined, 'a fast decision row must be recorded')
    assert.equal(fast.rule, 'proof-step')
    assert.equal(fast.cardStage, 4, 'top-level audit: clicked card stage')
    assert.equal(fast.stateToken, oldToken, 'top-level audit: state token')
    assert.equal(fast.currentStage, 7, 'top-level audit: latest stage BEFORE the action')
    assert.equal(fast.proof.cardState, 'old')
    assert.equal(fast.proof.cardStage, 4)
    assert.equal(fast.proof.stateToken, oldToken)
    assert.equal(fast.proof.currentStage, 7)
    assert.equal(fast.proof.rewoundFrom, 7)
    assert.equal(fast.proof.stage, 5)
    assert.equal(fast.proof.outcome, 'accepted')
    assert.equal(fast.proof.rewoundFrom, 7)
  } finally {
    await host.disposeAll()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})
