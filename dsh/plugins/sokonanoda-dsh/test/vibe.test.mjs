/**
 * Host-half tests for the vibe proof service.
 *
 * The real kernel is not invoked here: `runSoko` and `llmStream` are injected,
 * so the tests pin the contract (classification, stage machine, rejected cards,
 * rewind) without paying a compile per case. Host integration with the real
 * kernel is covered by the live fast-path turn.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  classifyVibe,
  courseBankPath,
  createVibeProof,
  declNameOf,
  learnCardFence,
  loadBank,
  loadDefaultBank,
  parseTag,
  pickProblem,
  splitProof,
  statementOf,
  tacticsOf,
} from '../lib/vibe-proof.mjs'

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.join(TEST_DIR, '..', '..', '..', '..')

const TEMPLATE_A = 'import lib.Rel\nimport lib.Set\n\ntheorem probe_a (α : Type) (A B : Set α) :\n    A ∪ (A ∩ B) = A := by\n  sorry\n'
const TEMPLATE_B = 'import lib.Set\n\ntheorem probe_b (α : Type) (A : Set α) :\n    A ⊆ A := by\n  sorry\n'

function makeBank(dir) {
  const bank = {
    exercises: [
      {
        id: 'proof.probe-a', title: '吸收律', gloss: '并上自己的子集还是自己。',
        source: 'test', difficulty: 1, template: TEMPLATE_A,
      },
      {
        id: 'proof.probe-b', title: '自反', gloss: 'A ⊆ A。',
        source: 'test', difficulty: 2, template: TEMPLATE_B,
      },
    ],
  }
  const file = path.join(dir, 'bank.json')
  fs.writeFileSync(file, JSON.stringify(bank))
  return file
}

function fenceOf(text) {
  const match = /```learn-card\n([\s\S]*?)\n```/.exec(String(text))
  assert.ok(match !== null, 'reply must be one learn-card fence')
  return JSON.parse(match[1])
}

function makeService(t, script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const bankPath = makeBank(dir)
  const calls = []
  const runSoko = async (args) => {
    calls.push(args)
    if (args[0] === 'grade') {
      if (script.grade === 'checked') {
        return { ok: true, code: 0, timedOut: false, stdout: '{"type":"decl.checked","name":"probe_a"}\n', stderr: '' }
      }
      if (script.grade === 'diagnostic') {
        return {
          ok: false, code: 1, timedOut: false, stderr: '',
          stdout: JSON.stringify({
            type: 'diagnostic', code: 'elab-tactic-failed', message: '类型不匹配',
            span: { start: { line: 7, column: 3 } },
          }) + '\n',
        }
      }
      return { ok: true, code: 0, timedOut: false, stdout: '{"type":"exercise.open","name":"probe_a"}\n', stderr: '' }
    }
    if (args[0] === 'query') {
      const goals = script.goals ?? [{ goal: 'A ∪ A ∩ B = A', binders: [{ name: 'A', ty: 'Set α' }] }]
      return { ok: true, code: 0, timedOut: false, stdout: JSON.stringify({ ok: true, data: { goals } }), stderr: '' }
    }
    return { ok: false, code: 2, timedOut: false, stdout: '', stderr: 'unexpected' }
  }
  const llmStream = async function* () {
    yield { type: 'text-delta', text: script.body ?? '{"body":"  apply Set.ext\\n  intro x\\n  sorry","note":"外延"}' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
  const service = createVibeProof({
    dataDir: path.join(dir, 'data'),
    repoRoot: dir,
    sokoPath: path.join(dir, 'scripts', 'soko'),
    bankPath,
    sessionId: 'session-test',
    runSoko,
    llmStream,
    log: () => {},
  })
  return { service, calls, dir }
}

/* ------------------------------------------------------------------- pure */

test('parseTag reads the composer tag and leaves the instruction', () => {
  const tag = parseTag('> proof.p05-union-absorb · 阶段 2\n\n先用外延')
  assert.equal(tag.problem, 'proof.p05-union-absorb')
  assert.equal(tag.stage, 2)
  assert.equal(tag.rest, '先用外延')
  assert.equal(parseTag('> proof.p05-union-absorb · 题面').stage, 0)
  assert.equal(parseTag('没有 tag'), null)
})

test('classifyVibe routes controls, tags and steps', () => {
  assert.equal(classifyVibe('证明题', false).kind, 'start')
  assert.equal(classifyVibe('下一题', false), null)
  assert.equal(classifyVibe('跳过这道证明题', false), null)
  assert.equal(classifyVibe('下一题', true).kind, 'next')
  assert.equal(classifyVibe('跳过这道证明题', true).kind, 'skip')
  assert.equal(classifyVibe('> proof.p05-union-absorb · 阶段 1', true).kind, 'tag')
  assert.equal(classifyVibe('> proof.p05-union-absorb · 阶段 1', false), null)
  assert.equal(classifyVibe('先用外延性', true).kind, 'step')
  assert.equal(classifyVibe('先用外延性', false), null)
  assert.equal(classifyVibe('进度', true), null)
  assert.equal(classifyVibe('/help', true), null)
})

test('proof file helpers split the statement and keep bullets', () => {
  assert.equal(statementOf(TEMPLATE_A), 'theorem probe_a (α : Type) (A B : Set α) :\n    A ∪ (A ∩ B) = A')
  const split = splitProof(TEMPLATE_A)
  assert.deepEqual(split.body, ['  sorry', ''])
  assert.deepEqual(tacticsOf('x := by\n  apply Set.ext\n  constructor\n    · exact h\n    · sorry\n'),
    ['apply Set.ext', 'constructor', '· exact h'])
})

test('the generated course bank feeds the proof track (ids, difficulties, no repeats)', () => {
  const bankPath = courseBankPath(REPO_ROOT)
  assert.ok(fs.existsSync(bankPath), 'the derived bank must be committed: ' + bankPath)
  const generated = loadBank(bankPath)
  assert.ok(generated.length >= 100, 'bank must serve at least 100 real exercises, got ' + generated.length)
  const ids = generated.map((exercise) => exercise.id)
  assert.equal(new Set(ids).size, ids.length, 'bank ids must be unique')
  assert.ok(
    ids.includes('set-theory/I.1/unit02-subsets-empty/subset_refl'),
    'bank must expose dataset exercise ids',
  )
  for (const exercise of generated) {
    assert.ok(exercise.statement.length > 0, exercise.id + ': statement comes from the template')
    assert.ok([1, 2, 3].includes(exercise.difficulty), exercise.id + ': difficulty is 1/2/3')
    assert.ok(exercise.template.includes('sorry'), exercise.id + ': template keeps the hole')
    assert.ok(exercise.template.includes(':= by'), exercise.id + ': template is a tactic proof')
    const goals = exercise.initial_goal
    assert.ok(goals !== null && typeof goals === 'object', exercise.id + ': initial_goal')
    assert.ok(String(goals.goal ?? '').length > 0, exercise.id + ': initial_goal.goal')
  }
  // 难度递增：先出最简单的，做过一道之后不重复、不降级
  const first = pickProblem(generated, {})
  assert.equal(first.difficulty, 1)
  const second = pickProblem(generated, { solved: [first.id] })
  assert.notEqual(second.id, first.id)
  assert.ok(second.difficulty >= first.difficulty)
})

test('the curated featured bank wins over the generated duplicate', () => {
  const merged = loadDefaultBank(REPO_ROOT)
  assert.ok(merged.some((exercise) => exercise.id === 'proof.p01-subset-refl'))
  assert.ok(merged.length > 8, 'featured eight + generated exercises must merge')
  const subsetRefl = merged.filter(
    (exercise) => exercise.chapter === 'I.1' && declNameOf(exercise.statement) === 'subset_refl',
  )
  assert.equal(subsetRefl.length, 1, 'same declaration+chapter must appear once (curated wins)')
  assert.equal(subsetRefl[0].id, 'proof.p01-subset-refl')
})

test('pickProblem prefers the lowest difficulty and skips solved ones', () => {
  const bank = [
    { id: 'b', difficulty: 3 },
    { id: 'a', difficulty: 1 },
    { id: 'c', difficulty: 2 },
  ]
  assert.equal(pickProblem(bank, {}).id, 'a')
  assert.equal(pickProblem(bank, { solved: ['a'] }).id, 'c')
})

test('learnCardFence is one parseable fence', () => {
  const text = learnCardFence('goal', { coach: true, status: 'open', stage: 1 })
  const fence = fenceOf(text)
  assert.equal(fence.kind, 'goal')
  assert.equal(fence.payload.stage, 1)
})

/* ----------------------------------------------------------------- service */

test('start issues a proof card and snapshots stage 0', async (t) => {
  const { service, dir } = makeService(t, { grade: 'open' })
  const card = fenceOf(await service.start())
  assert.equal(card.kind, 'proof')
  assert.equal(card.payload.id, 'proof.probe-a')
  assert.equal(card.payload.autoTag, true)
  assert.equal(card.payload.goals.length, 1)
  assert.ok(fs.existsSync(path.join(dir, 'data', 'vibe', 'session-test', 'stages', 'stage-0.sokonanoda')))
})

test('a step that leaves goals open advances one stage and returns a goal card', async (t) => {
  const { service } = makeService(t, { grade: 'open', goals: [{ goal: 'A ∪ A ∩ B = A', binders: [] }] })
  await service.start()
  const card = fenceOf(await service.step('先用外延性，再取任意 x', { provider: 'p', model: 'm', signal: null }))
  assert.equal(card.kind, 'goal')
  assert.equal(card.payload.stage, 1)
  assert.equal(card.payload.status, 'open')
  assert.equal(card.payload.autoTag, true)
  assert.ok(card.payload.tactics.includes('apply Set.ext'))
})

test('a kernel rejection keeps the last good stage and returns a rejected card', async (t) => {
  const script = { grade: 'diagnostic' }
  const { service, calls } = makeService(t, script)
  await service.start()
  const card = fenceOf(await service.step('这一步是错的', { provider: 'p', model: 'm', signal: null }))
  assert.equal(card.payload.status, 'rejected')
  assert.equal(card.payload.stage, 0)
  assert.equal(card.payload.diagnostics[0].code, 'elab-tactic-failed')
  assert.equal(card.payload.diagnostics[0].line, 7)
  const current = fs.readFileSync(path.join(service.dir, 'current.sokonanoda'), 'utf8')
  assert.ok(current.includes('sorry'), 'the rejected attempt must not stay in the working file')
  assert.ok(calls.some((args) => args[0] === 'grade'))
})

test('a translation that is not JSON yields the rejected card, not a kernel run', async (t) => {
  const script = { grade: 'open', body: '我想不出来' }
  const { service, calls } = makeService(t, script)
  await service.start()
  const card = fenceOf(await service.step('随便', { provider: 'p', model: 'm', signal: null }))
  assert.equal(card.payload.status, 'rejected')
  assert.equal(card.payload.diagnostics[0].code, 'vibe-translate-failed')
  assert.equal(calls.filter((args) => args[0] === 'grade').length, 0)
})

test('a checked proof closes the stage and records the problem as solved', async (t) => {
  const { service, dir } = makeService(t, {
    grade: 'checked',
    body: '{"body":"  apply Set.ext\\n  intro x\\n  constructor\\n    · intro h\\n      exact Or.elim (fun ha => ha) (fun hab => And.left hab) h\\n    · intro ha\\n      exact Or.inl ha","note":"收尾"}',
  })
  await service.start()
  const card = fenceOf(await service.step('收尾', { provider: 'p', model: 'm', signal: null }))
  assert.equal(card.payload.status, 'closed')
  assert.equal(card.payload.goals.length, 0)
  const done = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'vibe', 'session-test', 'done.json'), 'utf8'))
  assert.deepEqual(done.solved, ['proof.probe-a'])
})

test('rewinding to the statement restores stage 0 and returns the proof card', async (t) => {
  const { service } = makeService(t, { grade: 'open' })
  await service.start()
  await service.step('先外延', { provider: 'p', model: 'm', signal: null })
  const card = fenceOf(await service.rewind({ problem: 'proof.probe-a', stage: 0 }))
  assert.equal(card.kind, 'proof')
  const current = fs.readFileSync(path.join(service.dir, 'current.sokonanoda'), 'utf8')
  assert.ok(!current.includes('apply Set.ext'), 'rewind must drop later tactics')
})
