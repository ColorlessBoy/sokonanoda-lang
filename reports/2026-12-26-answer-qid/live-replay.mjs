#!/usr/bin/env node
/**
 * #359 Live-scenario replay (isolated copies of the real live quiz state).
 *
 * The 2026-12-26 incident: the learner clicked option A on `I.11.symdiff-2` while
 * a main-model turn was running, so the bare `A` was queued and graded later; the
 * chat only showed a lonely `A` and the feedback had no question id.
 *
 * This script NEVER writes the live state (`~/.dsh/state/sokonanoda-dsh/quiz/default.json`).
 * It copies it into two temp dirs and runs the quiz service against the copies:
 *
 *   1. current-live-state: the real live state as-is. Replaying the click message
 *      that the fixed client would have sent (`> I.11.symdiff-2\nA`) must be a
 *      stale-qid reply (the live issued question has long moved on) — no history
 *      write, no advance, current question card re-sent.
 *   2. pre-answer copy: the live state reconstructed to the moment of the click —
 *      `issued_qid` put back to `I.11.symdiff-2`, and the answers recorded after it
 *      (`I.11.symdiff-2` itself and the later `I.11.symdiff-3`) removed from
 *      `history`. The same message must be graded correct with a
 *      `题号：I.11.symdiff-2 · 你的选择：A` feedback first line, one history entry
 *      (`I.11.symdiff-2`, choice 1, correct true), and advance to `I.11.symdiff-3`.
 *
 *   node reports/2026-12-26-answer-qid/live-replay.mjs [--json]
 *
 * Output: prints a JSON report and rewrites `live-replay.json` next to this file
 * (set LIVE_REPLAY_NO_WRITE=1 to only print). Set `SOKO_DSH_DATA` to override the
 * live data dir; the default is `~/.dsh/state/sokonanoda-dsh`.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(DIR, '../..')
const DATA_DIR = process.env.SOKO_DSH_DATA
  ? path.resolve(process.env.SOKO_DSH_DATA)
  : path.join(os.homedir(), '.dsh', 'state', 'sokonanoda-dsh')
const LIVE_STATE = path.join(DATA_DIR, 'quiz', 'default.json')
const OLD_QID = 'I.11.symdiff-2'
const MESSAGE = '> ' + OLD_QID + '\nA'

const { loadQuizCore, composeReplyText, toProxyMessages, LEARN_CARD_TOOL_DECLARATION } =
  await import(path.join(REPO, 'dsh/plugins/sokonanoda-dsh/index.js'))
const { startQuizService } = await import(path.join(REPO, 'dsh/plugins/sokonanoda-dsh/lib/quiz-proxy.mjs'))

const core = await loadQuizCore()
const text = (value) => [{ type: 'text', text: value }]

function cardOf(reply) {
  const match = /```learn-card\n([\s\S]*?)\n```/.exec(reply)
  return match === null ? null : JSON.parse(match[1])
}

async function runCase(name, mutate) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ansqid-live-replay-'))
  const quizDir = path.join(dir, 'quiz')
  fs.mkdirSync(quizDir, { recursive: true })
  const live = JSON.parse(fs.readFileSync(LIVE_STATE, 'utf8'))
  const seeded = mutate(JSON.parse(JSON.stringify(live)))
  fs.writeFileSync(path.join(quizDir, 'default.json'), JSON.stringify(seeded, null, 2) + '\n')
  const service = await startQuizService({
    repoRoot: REPO,
    stateDir: quizDir,
    runDir: path.join(dir, 'logs'),
    cardsMode: 'learn',
  })
  try {
    const before = JSON.parse(fs.readFileSync(path.join(quizDir, 'default.json'), 'utf8'))
    const messages = [
      { role: 'system', content: text('sokonanoda-dsh/live-replay') },
      /* A prior quiz opener so the Host gate would also route this turn fast. */
      { role: 'user', content: text('开始做题') },
      { role: 'user', content: text(MESSAGE) },
    ]
    const res = await fetch(service.url + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'quiz-auto',
        stream: false,
        tools: [LEARN_CARD_TOOL_DECLARATION],
        messages: toProxyMessages({ sessionId: 'live-replay', messages }, core),
      }),
    })
    const payload = await res.json()
    const reply = composeReplyText(payload)
    const after = JSON.parse(fs.readFileSync(path.join(quizDir, 'default.json'), 'utf8'))
    const card = cardOf(reply)
    const last = (after.history || []).slice(-1)[0] || null
    return {
      case: name,
      liveStateAtCopy: {
        issued_qid: live.issued_qid ?? null,
        historyLen: Array.isArray(live.history) ? live.history.length : 0,
        oldQidInLiveHistory: (live.history || []).some((entry) => entry && entry.qid === OLD_QID),
      },
      seed: {
        issued_qid: seeded.issued_qid ?? null,
        historyLen: Array.isArray(seeded.history) ? seeded.history.length : 0,
      },
      userMessage: MESSAGE,
      replyFirstLine: reply.split('\n')[0],
      replyHasGrade: /✅ 对了|差一点/.test(reply),
      replyHasStaleText: reply.includes('你点的是 ' + OLD_QID) && reply.includes('没有记分'),
      replyText: reply.replace(/\n```learn-card[\s\S]*?```/g, '\n[learn-card fence]'),
      replyCardCode: card === null ? null : (card.payload && card.payload.code) || null,
      staleHeader: res.headers.get('x-quiz-stale'),
      historyBefore: Array.isArray(before.history) ? before.history.length : 0,
      historyAfter: Array.isArray(after.history) ? after.history.length : 0,
      issuedBefore: before.issued_qid ?? null,
      issuedAfter: after.issued_qid ?? null,
      lastHistoryEntry: last === null ? null : { qid: last.qid, choice: last.choice, correct: last.correct },
    }
  } finally {
    await service.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const report = {
  at: new Date().toISOString(),
  source: LIVE_STATE,
  message: MESSAGE,
  cases: [
    await runCase('current-live-state (as-is: issued has moved on; stale-qid guard)', (state) => state),
    await runCase('pre-answer copy (issued put back to I.11.symdiff-2; the two later answers removed from history)', (state) => {
      /* Reconstruct the state at the moment of the 11:26:14 click: `I.11.symdiff-2`
       * was just issued; the answers that came after it (`symdiff-2` itself and the
       * later `symdiff-3`, both recorded after the incident) are removed. */
      state.issued_qid = OLD_QID
      state.issued_at = new Date().toISOString()
      state.history = (state.history || []).filter(
        (entry) => entry && entry.qid !== OLD_QID && entry.qid !== 'I.11.symdiff-3',
      )
      delete state.pending_card
      return state
    }),
  ],
}
const out = JSON.stringify(report, null, 2) + '\n'
if (process.env.LIVE_REPLAY_NO_WRITE !== '1') {
  fs.writeFileSync(path.join(DIR, 'live-replay.json'), out)
}
process.stdout.write(out)
