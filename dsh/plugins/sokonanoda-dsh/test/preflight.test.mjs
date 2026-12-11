/**
 * Regression guard for the `--qid` preflight fix (issue #151 follow-up).
 *
 * The learner-path preflight used to *guess* the next question and then look for
 * the served qid in its output. A long-running backend worker caches old engine
 * code and question data, while preflight starts a fresh python process reading
 * the disk, so the two drifted and every question produced
 * `⚠️ 内容预检暂不可用（preflight 输出里没有当前题 …）`.
 *
 * These tests pin the contract that removes the guess:
 *   1. `--qid Q` checks exactly Q (mode=question, no state read);
 *   2. an unknown qid is an honest precondition failure (exit 3), not a silent pass;
 *   3. the plugin actually passes the known qid to the script.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { contentVersionMismatch } from '../lib/quiz-proxy.mjs'

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN = path.resolve(TEST_DIR, '..')
const REPO = path.resolve(PLUGIN, '..', '..', '..')
const SCRIPT = path.join(REPO, 'scripts', 'lesson-preflight.py')
const QUESTIONS = path.join(REPO, 'courses', 'set-theory', 'knowledge', 'data', 'questions.json')

function runPreflight(args) {
  try {
    const stdout = execFileSync('python3', [SCRIPT, ...args], {
      cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { code: 0, stdout }
  } catch (error) {
    return {
      code: typeof error.status === 'number' ? error.status : 1,
      stdout: String(error.stdout ?? ''),
      stderr: String(error.stderr ?? ''),
    }
  }
}

function firstQuestionId() {
  const bank = JSON.parse(fs.readFileSync(QUESTIONS, 'utf8'))
  const questions = Array.isArray(bank.questions) ? bank.questions : []
  assert.ok(questions.length > 0, 'question bank must not be empty')
  return String(questions[0].id)
}

test('preflight --qid checks exactly that question and reports no degrade', () => {
  const qid = firstQuestionId()
  const result = runPreflight(['--json', '--qid', qid, '--limit', '1'])
  assert.equal(result.code, 0, 'a known qid must pass preflight, stderr: ' + result.stderr)
  const payload = JSON.parse(result.stdout.trim())
  assert.equal(payload.mode, 'question', '--qid must use the question mode, not the guess mode')
  assert.equal(payload.qid, qid)
  assert.deepEqual(payload.questions.map((item) => item.qid), [qid])
  assert.deepEqual(payload.degraded, [], 'checking a known question must not degrade')
  assert.ok(payload.snapshot && typeof payload.snapshot.id === 'string' && payload.snapshot.id !== '',
    'preflight must report the disk content snapshot, so the plugin can diff it against the backend')
  assert.ok(payload.snapshot.data.counts.questions > 0, 'snapshot must carry the question count')
})

test('preflight --qid on an unknown question fails honestly (exit 3)', () => {
  const result = runPreflight(['--json', '--qid', 'no.such.question.id', '--limit', '1'])
  assert.equal(result.code, 3, 'unknown qid = precondition missing, not a silent pass')
  assert.match(result.stderr, /题库里没有这道题/)
})

test('the plugin hands the known qid to lesson-preflight instead of guessing', () => {
  const source = fs.readFileSync(path.join(PLUGIN, 'lib', 'quiz-proxy.mjs'), 'utf8')
  assert.ok(source.includes("'--qid', qid"),
    'spawnLessonPreflight must pass --qid: the served question is known, never guess it')
})

test('version handshake: a drifted backend yields one actionable line', () => {
  const disk = { id: 'aaaa11112222', data: { counts: { questions: 1867 } } }
  const loaded = { snapshot: { id: 'bbbb33334444', data: { counts: { questions: 1844 } } } }
  const line = contentVersionMismatch(loaded, disk)
  assert.match(line, /内容版本不一致/)
  assert.match(line, /backend bbbb33334444/)
  assert.match(line, /1867/)
  assert.match(line, /重启 learn backend/)
  assert.equal(contentVersionMismatch(loaded, { id: 'bbbb33334444' }), '',
    'same snapshot id means consistent, no warning')
  assert.equal(contentVersionMismatch(null, disk), '', 'no backend health means no version claim')
  assert.equal(contentVersionMismatch(loaded, null), '', 'no disk snapshot means no version claim')
})
