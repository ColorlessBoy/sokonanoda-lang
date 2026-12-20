/**
 * Tests for `sokonanoda-progress`: pure model/diff logic, live dynamic-bank
 * reads, HTML renderer, Host routes (auth/methods/ack/delta) and the Client
 * tab registration + iframe body.
 *
 *   node test/run.mjs       # 0 = all PASS
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'

import {
  PROGRESS_SCHEMA,
  bankFilePaths,
  buildProgressModel,
  dayStamp,
  diffBank,
  findRepoRoot,
  loadProgressModel,
  normalizeConfig,
  readBank,
  readSeen,
  seenSnapshot,
  shiftDay,
  writeSeen,
} from '../lib/progress-data.mjs'
import { renderProgressHtml, safeInlineJson } from '../lib/progress-view.mjs'
import { apply as hostApply, PROGRESS_ROUTE, PROGRESS_SEEN_ROUTE, PROGRESS_VIEW_ROUTE } from '../index.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN = path.resolve(HERE, '..')
const REPO = path.resolve(PLUGIN, '..', '..', '..')
const CLIENT_SRC = fs.readFileSync(path.join(PLUGIN, 'client.js'), 'utf8')

let passed = 0
const failures = []
async function test(name, body) {
  try {
    await body()
    passed += 1
    console.log('PASS  ' + name)
  } catch (error) {
    failures.push({ name, error })
    console.error('FAIL  ' + name)
    console.error('      ' + (error && error.stack ? error.stack.split('\n').slice(0, 4).join('\n      ') : String(error)))
  }
}
function tmpDir(prefix = 'soko-progress-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8')
}

/* ------------------------------------------------------------- pure fixtures */

function fixtureBank(ids = {}, extra = {}) {
  const all = {
    questions: ids.questions || ['q.1', 'q.2'],
    proof: ids.proof || ['p.1'],
    code: ids.code || ['c.1'],
    ...extra.ids,
  }
  const byId = new Map()
  for (const id of all.questions) byId.set(id, { id, category: 'questions', kind: 'choice', chapter: 'I.1', title: '选择 ' + id, unit: '① 集合' })
  for (const id of all.proof) byId.set(id, { id, category: 'proof', kind: 'proof', chapter: 'I.1', title: '证明 ' + id, unit: '① 集合' })
  for (const id of all.code) byId.set(id, { id, category: 'code', kind: 'code', chapter: 'I.1', title: '代码 ' + id, unit: '① 集合' })
  return {
    counts: {
      questions: all.questions.length,
      choice: all.questions.length,
      short: 0,
      explain: 0,
      proof: all.proof.length,
      code: all.code.length,
      total: all.questions.length + all.proof.length + all.code.length,
    },
    byChapter: [{ chapter: 'I.1', title: 'I.1', questions: all.questions.length, choice: all.questions.length, short: 0, explain: 0, proof: all.proof.length, code: all.code.length, total: all.questions.length + all.proof.length + all.code.length }],
    revision: extra.revision || 'rev-fixture',
    updatedAt: '2026-12-20T10:00:00.000Z',
    ids: all,
    byId,
    signature: 'fixture',
  }
}

const FAKE_MAP = {
  ok: true,
  map: {
    units: [
      { chapter: 'I.11', unit: '㉛ 单调函数与序同构', mark: '✅', status: '稳', touched: 2, total: 2, answered: 8, mastery: 0.8, current: false, kpsTotal: 2, kpsSolved: 1, kpsProbing: 0, kpsWeak: 1, kpsTodo: 0, proofSolved: 1, proofTotal: 2, codeSolved: 1, codeTotal: 3 },
      { chapter: 'I.11', unit: '㉜ 函数空间上的逐点序', mark: '◐', status: '在学', touched: 1, total: 2, answered: 2, mastery: 0.5, current: true, kpsTotal: 1, kpsSolved: 0, kpsProbing: 1, kpsWeak: 0, kpsTodo: 0, proofSolved: 0, proofTotal: 2, codeSolved: 0, codeTotal: 2 },
    ],
    unitTotal: 2,
    unitDone: 1,
    currentUnit: '㉜ 函数空间上的逐点序',
    chapters: [{ chapter: 'I.11', unitTotal: 2, unitDone: 1, kpsTotal: 2, kpsSolved: 1, kpsProbing: 1, kpsWeak: 0, kpsTodo: 0 }],
    kps: { total: 2, withQuestions: 2, covered: 2, coverage: 1, solved: 1, probing: 1, weak: 0, todo: 0 },
    proof: { solved: 1, skipped: 0, total: 2, inFlight: null, stage: 0 },
    code: { solved: 1, skipped: 0, total: 5 },
    path: { mode: 'sequential' },
  },
}
const FAKE_STATE = { ok: true, coverage: { chapters: { 'I.11': { title: '集合代数（单元㉘–㉜）' } } } }

function fakeEngineFactory() {
  return async function engine(args) {
    if (args[0] === 'state') return FAKE_STATE
    if (args[0] === 'map') return FAKE_MAP
    throw new Error('unexpected engine args ' + args.join(' '))
  }
}

/* -------------------------------------------------------------------- tests */

await test('dayStamp/shiftDay respect the configured time zone', () => {
  assert.equal(dayStamp('2026-12-20T00:30:00Z', 'Asia/Shanghai'), '2026-12-20')
  assert.equal(dayStamp('2026-12-20T15:59:00Z', 'Asia/Shanghai'), '2026-12-20')
  assert.equal(dayStamp('2026-12-20T16:00:00Z', 'Asia/Shanghai'), '2026-12-21')
  assert.equal(dayStamp('2026-12-20T15:59:00Z', 'UTC'), '2026-12-20')
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01')
  assert.equal(shiftDay('2026-03-01', -1), '2026-02-28')
})

await test('buildProgressModel: XP, daily goal, streak, week, proof/code counts and recent rows', () => {
  const bank = fixtureBank({ questions: ['q.1', 'q.2'], proof: ['p.1', 'p.2'], code: ['c.1', 'c.2'] })
  const state = {
    history: [
      { qid: 'q.1', correct: true, at: '2026-12-18T09:00:00Z' },   // 12-18 +10
      { qid: 'q.2', correct: true, at: '2026-12-19T09:00:00Z' },   // 12-19 +10
      { qid: 'q.1', correct: false, at: '2026-12-19T10:00:00Z' },  // 12-19 +2
      { qid: 'p.1', kind: 'proof', solved: true, stage: 2, at: '2026-12-19T11:00:00Z' }, // 12-19 +40
      { qid: 'q.2', correct: true, at: '2026-12-20T09:00:00Z' },   // today +10
      { qid: 'p.2', kind: 'proof', solved: true, stage: 1, at: '2026-12-20T10:00:00Z' }, // today +40
    ],
    proof_done: { 'p.1': true, 'p.2': true },
    code_done: { 'c.1': true, 'p.1': true, 'c.2': 'skipped' },
    issued_qid: 'q.2',
    issued_proof: null,
  }
  const model = buildProgressModel({
    state,
    statePayload: FAKE_STATE,
    mapPayload: FAKE_MAP.map,
    bank,
    seen: null,
    now: new Date('2026-12-20T12:00:00Z'),
    timeZone: 'Asia/Shanghai',
    dailyGoalXp: 50,
  })
  assert.equal(model.schema, PROGRESS_SCHEMA)
  assert.equal(model.bank.counts.total, 6)
  assert.equal(model.bank.firstSync, true)
  assert.equal(model.bank.added.total, 0)
  assert.equal(model.today.xp, 50)
  assert.equal(model.today.done, true)
  assert.equal(model.learner.streakDays, 3)
  assert.equal(model.learner.streakLongest, 3)
  assert.equal(model.learner.activeToday, true)
  assert.equal(model.learner.answered, 4)
  assert.equal(model.learner.correct, 3)
  assert.equal(model.learner.accuracy, 0.75)
  assert.equal(model.learner.proofSolved, 2)
  assert.equal(model.learner.proofTotal, 2)
  assert.equal(model.learner.codeTotal, 2)
  // `code_done` carries a proof id (`p.1`); only non-proof code XP counts (+30 for c.1).
  assert.equal(model.learner.xpTotal, 142)
  assert.equal(model.learner.codeSolved, 1)
  assert.ok(model.badges.some((badge) => badge.id === 'code' && badge.label === '代码 1 道'))
  assert.equal(model.path.unitTotal, 2)
  assert.equal(model.path.unitsByChapter['I.11'].length, 2)
  assert.equal(model.path.currentUnit.unit, '㉜ 函数空间上的逐点序')
  assert.equal(model.chapters[0].title, '集合代数（单元㉘–㉜）')
  assert.equal(model.recent[0].qid, 'p.2')
  assert.equal(model.recent[0].kind, 'proof')
  assert.equal(model.recent[0].xp, 40)
  assert.equal(model.recent[1].qid, 'q.2')
  assert.deepEqual(model.week.map((row) => row.xp), [0, 0, 0, 0, 10, 52, 50])
  assert.equal(model.week[6].today, true)
  assert.equal(model.currentQuestion.id, 'q.2')
  assert.ok(model.learner.level >= 1)
})

await test('streak survives yesterday activity until today starts, breaks on a gap', () => {
  const bank = fixtureBank()
  const mk = (history) => buildProgressModel({
    state: { history },
    mapPayload: { units: [], chapters: [], kps: {}, proof: {}, code: {} },
    bank,
    seen: null,
    now: new Date('2026-12-20T08:00:00Z'),
    timeZone: 'Asia/Shanghai',
  })
  const yesterday = mk([
    { qid: 'q.1', correct: true, at: '2026-12-18T09:00:00Z' },
    { qid: 'q.2', correct: true, at: '2026-12-19T09:00:00Z' },
  ])
  assert.equal(yesterday.learner.streakDays, 2)
  assert.equal(yesterday.learner.activeToday, false)
  const gap = mk([{ qid: 'q.1', correct: true, at: '2026-12-18T09:00:00Z' }])
  assert.equal(gap.learner.streakDays, 0)
  assert.equal(gap.learner.streakLongest, 1)
})

await test('diffBank reports added/removed items by kind; seenSnapshot round-trips', () => {
  const smaller = fixtureBank({ questions: ['q.1'], proof: ['p.1'], code: ['c.1', 'c.2'] }, { revision: 'r1' })
  const bigger = fixtureBank({ questions: ['q.1', 'q.2'], proof: ['p.1', 'p.2'], code: ['c.1', 'c.2'] }, { revision: 'r2' })
  const seen = seenSnapshot(smaller, new Date('2026-12-19T00:00:00Z'))
  const diff = diffBank(bigger, seen)
  assert.equal(diff.firstSync, false)
  assert.equal(diff.added.total, 2)
  assert.equal(diff.added.questions, 1)
  assert.equal(diff.added.proof, 1)
  assert.equal(diff.added.code, 0)
  assert.deepEqual(diff.added.items.map((item) => item.id).sort(), ['p.2', 'q.2'])
  assert.equal(diff.added.items.find((item) => item.id === 'p.2').category, 'proof')
  assert.equal(diff.removed.total, 0)
  assert.equal(diffBank(bigger, null).firstSync, true)
  assert.equal(diffBank(smaller, seenSnapshot(bigger)).removed.total, 2)
  const file = path.join(tmpDir(), 'progress', 'seen.json')
  writeSeen(file, bigger, new Date('2026-12-20T01:02:03Z'))
  assert.equal(readSeen(file).revision, 'r2')
  assert.deepEqual(readSeen(file).ids.proof, ['p.1', 'p.2'])
})

await test('readBank reads a live bank and notices a newly added proof exercise (dynamic perception)', () => {
  const root = tmpDir('soko-progress-bank-')
  const course = 'test-course'
  const files = bankFilePaths(root, course)
  writeJson(files.questions, { questions: [
    { id: 'q.1', chapter: 'I.1', prompt: '第一道选择题？' },
    { id: 'q.2', chapter: 'I.1', kind: 'short', prompt: '一道简答题。' },
  ] })
  writeJson(files.proof, { exercises: [{ id: 'p.1', chapter: 'I.2', title: '**证明一**。' }] })
  writeJson(files.codeLocal, { exercises: [{ id: 'local.1', chapter: 'I.1', title: '本地代码' }] })
  writeJson(files.codeDataset, { exercises: [
    { id: 'code.1', chapter: 'I.1', title: '数据集代码' },
    { id: 'p.1', chapter: 'I.2', title: '证明也在数据集里' }, // proof overlap must not double-count
  ] })
  const first = readBank(root, course, { fresh: true })
  assert.deepEqual(
    { questions: first.counts.questions, choice: first.counts.choice, short: first.counts.short, proof: first.counts.proof, code: first.counts.code, total: first.counts.total },
    { questions: 2, choice: 1, short: 1, proof: 1, code: 2, total: 5 },
  )
  assert.equal(first.byChapter.find((row) => row.chapter === 'I.2').proof, 1)
  assert.equal(first.byChapter.find((row) => row.chapter === 'I.1').code, 2)
  const firstRev = first.revision

  // Bank grows: add one proof exercise and one choice question.
  writeJson(files.questions, { questions: [
    { id: 'q.1', chapter: 'I.1', prompt: '第一道选择题？' },
    { id: 'q.2', chapter: 'I.1', kind: 'short', prompt: '一道简答题。' },
    { id: 'q.3', chapter: 'I.3', prompt: '新增选择题？' },
  ] })
  writeJson(files.proof, { exercises: [
    { id: 'p.1', chapter: 'I.2', title: '**证明一**。' },
    { id: 'p.2', chapter: 'I.3', title: '**新增证明题**。' },
  ] })
  const second = readBank(root, course, { fresh: true })
  assert.equal(second.counts.questions, 3)
  assert.equal(second.counts.proof, 2)
  assert.equal(second.counts.total, 7)
  assert.notEqual(second.revision, firstRev)
  const diff = diffBank(second, seenSnapshot(first))
  assert.equal(diff.added.total, 2)
  assert.equal(diff.added.proof, 1)
  assert.equal(diff.added.questions, 1)
  assert.ok(diff.added.items.some((item) => item.id === 'p.2' && item.title.includes('新增证明题')))

  // Editing a proof title (no new ids) must still change the revision so pollers refresh.
  writeJson(files.proof, { exercises: [
    { id: 'p.1', chapter: 'I.2', title: '**证明一**。' },
    { id: 'p.2', chapter: 'I.3', title: '**改名后的证明题**。' },
  ] })
  const edited = readBank(root, course, { fresh: true })
  assert.equal(edited.counts.total, second.counts.total)
  assert.notEqual(edited.revision, second.revision)
  const contentDiff = diffBank(edited, seenSnapshot(second))
  assert.equal(contentDiff.added.total, 0)
  assert.equal(contentDiff.removed.total, 0)
})

await test('readBank on the real repo bank matches the live question/proof/code split', () => {
  const bank = readBank(REPO, 'set-theory', { fresh: true })
  const questions = JSON.parse(fs.readFileSync(path.join(REPO, 'courses/set-theory/knowledge/data/questions.json'), 'utf8')).questions
  const proofs = JSON.parse(fs.readFileSync(path.join(REPO, 'courses/set-theory/knowledge/data/proof-exercises.json'), 'utf8')).exercises
  assert.equal(bank.counts.questions, questions.length)
  assert.equal(bank.counts.proof, proofs.length)
  assert.equal(bank.counts.total, bank.counts.questions + bank.counts.proof + bank.counts.code)
  assert.ok(bank.counts.code > 0)
  assert.match(bank.revision, /^[0-9a-f]{12}$/)
  const i11 = bank.byChapter.find((row) => row.chapter === 'I.11')
  assert.ok(i11 && i11.choice > 0 && i11.proof > 0 && i11.code > 0)
})

await test('loadProgressModel with the real engine runs state+map and unwraps the map snapshot', async () => {
  const dir = tmpDir('soko-progress-engine-')
  const stateFile = path.join(dir, 'state.json')
  writeJson(stateFile, {
    version: 1,
    history: [{ qid: 'I.11.pointwise-1', choice: 2, correct: true, at: '2026-12-20T09:00:00Z' }],
    issued_qid: 'I.11.pointwise-2',
  })
  const settings = normalizeConfig({ dataDir: dir, stateFile, repoRoot: REPO, timeZone: 'Asia/Shanghai' })
  const model = await loadProgressModel(settings, { now: new Date('2026-12-20T12:00:00Z') })
  assert.equal(model.ok, true)
  assert.equal(model.path.unitTotal, 275)
  assert.equal(model.path.currentUnit.chapter, 'I.11')
  assert.ok(model.chapters.length >= 20)
  assert.ok(model.bank.counts.total > 1000)
  assert.equal(model.today.xp, 10)
  assert.equal(model.learner.streakDays, 1)
  assert.equal(model.currentQuestion.id, 'I.11.pointwise-2')
  // Per-unit proof/code counts must be the unit's own (not repeated chapter totals).
  const current = model.path.unitsByChapter['I.11'].find((unit) => unit.current === true)
  assert.equal(current.unit, '㉜ 函数空间上的逐点序')
  assert.equal(current.proofSolved, 0)
  assert.equal(current.codeSolved, 0)
  assert.ok(current.proofTotal > 0 && current.proofTotal < 35, 'must not copy the chapter-wide 35 proof total onto one unit')
  // Per-unit totals are derived from the live bank, so adding exercises to this
  // unit keeps the test green: compare against the bank rows the unit owns.
  const liveBank = readBank(REPO, 'set-theory', { fresh: true })
  const ownRows = [...liveBank.byId.values()].filter((item) => item.chapter === 'I.11'
    && item.unit.replace(/^单元\s*/, '') === current.unit)
  assert.equal(current.proofTotal, ownRows.filter((item) => item.category === 'proof').length)
  assert.equal(current.codeTotal, ownRows.filter((item) => item.category === 'code').length)
  // Unit rows + unattributed bucket must close to the chapter totals.
  const chapter = model.chapters.find((row) => row.chapter === 'I.11')
  const unitsSum = (field) => model.path.unitsByChapter['I.11'].reduce((sum, unit) => sum + unit[field], 0)
  const rest = model.path.unattributedByChapter['I.11'] || { proof: 0, code: 0 }
  assert.equal(unitsSum('proofTotal') + rest.proof, chapter.proofTotal)
  assert.equal(unitsSum('codeTotal') + rest.code, chapter.codeTotal)
})

await test('loadProgressModel establishes a baseline on first read and then senses a newly added proof', async () => {
  const root = tmpDir('soko-progress-baseline-repo-')
  const course = 'test-course'
  const files = bankFilePaths(root, course)
  writeJson(files.questions, { questions: [{ id: 'q.1', chapter: 'I.1', prompt: '唯一一道选择题？' }] })
  writeJson(files.proof, { exercises: [{ id: 'p.1', chapter: 'I.1', unit: '单元① 集合', title: '证明一。' }] })
  writeJson(files.codeLocal, { exercises: [] })
  writeJson(files.codeDataset, { exercises: [{ id: 'c.1', chapter: 'I.1', unit: '单元① 集合', title: '代码一。' }] })
  const dir = tmpDir('soko-progress-baseline-data-')
  const stateFile = path.join(dir, 'state.json')
  writeJson(stateFile, { version: 1, history: [{ qid: 'q.1', correct: true, at: '2026-12-20T09:00:00Z' }] })
  const settings = normalizeConfig({ dataDir: dir, stateFile, repoRoot: root, course, timeZone: 'Asia/Shanghai' })
  const engine = fakeEngineFactory()
  const seenFile = path.join(dir, 'progress', 'seen.json')

  const first = await loadProgressModel(settings, { engine, now: new Date('2026-12-20T12:00:00Z') })
  assert.equal(first.bank.counts.total, 3)
  assert.equal(first.bank.added.total, 0)
  assert.equal(first.bank.firstSync, false)
  assert.equal(first.bank.pendingAck, false)
  assert.ok(fs.existsSync(seenFile), 'first read should persist the dynamic-bank baseline')

  // A proof exercise is added to the bank; the next read must report it.
  writeJson(files.proof, { exercises: [
    { id: 'p.1', chapter: 'I.1', unit: '单元① 集合', title: '证明一。' },
    { id: 'p.2', chapter: 'I.11', unit: '单元㉜ 函数空间上的逐点序', title: '新增证明：序同构的逆也保确界。' },
  ] })
  const second = await loadProgressModel(settings, { engine, now: new Date('2026-12-20T12:05:00Z') })
  assert.equal(second.bank.counts.proof, 2)
  assert.equal(second.bank.counts.total, 4)
  assert.equal(second.bank.firstSync, false)
  assert.equal(second.bank.pendingAck, true)
  assert.equal(second.bank.added.total, 1)
  assert.equal(second.bank.added.proof, 1)
  assert.equal(second.bank.added.items[0].id, 'p.2')
  assert.equal(second.bank.added.items[0].category, 'proof')
  assert.ok(second.bank.added.items[0].title.includes('新增证明'))
  assert.notEqual(second.bank.revision, first.bank.revision)

  // Acknowledging the new revision clears the delta without hiding the item.
  writeSeen(settings.seenFile, readBank(root, course, { fresh: true }), new Date('2026-12-20T12:06:00Z'))
  const third = await loadProgressModel(settings, { engine, now: new Date('2026-12-20T12:07:00Z') })
  assert.equal(third.bank.counts.proof, 2)
  assert.equal(third.bank.added.total, 0)
  assert.equal(third.bank.pendingAck, false)
})

await test('repo-root resolution works from a checkout path containing spaces', async () => {
  const root = path.join(tmpDir('soko-progress-space-'), 'my repo')
  fs.mkdirSync(path.join(root, 'courses', 'set-theory', 'knowledge'), { recursive: true })
  fs.writeFileSync(path.join(root, 'courses', 'set-theory', 'knowledge', 'engine.py'), '')
  const pluginDir = path.join(root, 'dsh', 'plugins', 'sokonanoda-progress')
  fs.cpSync(PLUGIN, pluginDir, { recursive: true })
  const host = await import(pathToFileURL(path.join(pluginDir, 'index.js')).href)
  const data = await import(pathToFileURL(path.join(pluginDir, 'lib', 'progress-data.mjs')).href)
  // Module URLs carry the realpath (`/private/var/...` on macOS), so compare against it too.
  const realRoot = fs.realpathSync(root)
  assert.ok(host.resolveRepoRoot({}).endsWith('my repo'))
  assert.equal(host.resolveRepoRoot({}), realRoot)
  assert.equal(data.findRepoRoot(), realRoot)
  assert.equal(data.normalizeConfig({}).repoRoot, realRoot)
})

await test('per-unit proof/code attribution normalizes drifted labels and reports the unattributed remainder', () => {
  const bank = fixtureBank({ questions: [], proof: ['p1', 'p2', 'p3'], code: ['c1', 'c2'] })
  bank.byId.get('p1').unit = '④ 外延性与集合等式' // drifted title + same marker -> ④ 外延性与集合恒等式
  bank.byId.get('p2').unit = '④ 外延性与集合恒等式' // exact
  bank.byId.get('p3').unit = '104 排中律与经典推论' // no spine unit -> chapter unattributed
  bank.byId.get('c1').unit = '③ 并、交、差与幂集' // drifted title + same marker -> ③ 并、交、幂集
  bank.byId.get('c2').unit = '65 并的差分配律与减法反变' // unattributed
  const mapPayload = {
    units: [
      { chapter: 'I.1', unit: '③ 并、交、幂集' },
      { chapter: 'I.1', unit: '④ 外延性与集合恒等式' },
    ],
    chapters: [],
    kps: {},
  }
  const model = buildProgressModel({
    state: { history: [], proof_done: { p1: true, p2: true, p3: true }, code_done: { c1: true, c2: true } },
    mapPayload,
    bank,
    seen: null,
    now: new Date('2026-12-20T12:00:00Z'),
  })
  const [u3, u4] = model.path.unitsByChapter['I.1']
  assert.equal(u3.unit, '③ 并、交、幂集')
  assert.equal(u3.proofTotal, 0)
  assert.equal(u3.codeTotal, 1)
  assert.equal(u3.codeSolved, 1)
  assert.equal(u4.unit, '④ 外延性与集合恒等式')
  assert.equal(u4.proofTotal, 2)
  assert.equal(u4.proofSolved, 2)
  assert.equal(u4.codeTotal, 0)
  // Unresolvable bank rows are never guessed onto a unit: they stay in the chapter bucket.
  assert.deepEqual(model.path.unattributedByChapter['I.1'], { proof: 1, proofSolved: 1, code: 1, codeSolved: 1 })
  // Chapter/global totals still count every row.
  assert.equal(model.proof.total, 3)
  assert.equal(model.proof.solved, 3)
  assert.equal(model.learner.codeSolved, 2)
})

await test('repo-root fallback resolves to the checkout, timeoutMs 0 is unlimited, and corrupted bank files fail loudly', () => {
  // No ancestor has courses/.../engine.py (e.g. plugin copied outside the repo): the
  // module fallback must be this checkout (4 levels up from lib/), not its parent.
  assert.equal(findRepoRoot('/tmp/definitely-nowhere-pr349'), path.resolve(PLUGIN, '..', '..', '..'))
  assert.equal(normalizeConfig({ timeoutMs: 0 }).timeoutMs, 0)
  assert.equal(normalizeConfig({}).timeoutMs, 30_000)
  const root = tmpDir('soko-progress-broken-')
  const files = bankFilePaths(root, 'test-course')
  fs.mkdirSync(path.dirname(files.questions), { recursive: true })
  fs.writeFileSync(files.questions, '{"questions": [', 'utf8')
  assert.throws(() => readBank(root, 'test-course', { fresh: true }), /bank file unreadable: questions\.json/)
  // Missing files stay an empty category (e.g. an optional local code bank).
  const empty = tmpDir('soko-progress-missing-')
  assert.equal(readBank(empty, 'test-course', { fresh: true }).counts.total, 0)
})

await test('renderProgressHtml is self-contained, escapes inline JSON and wires local/remote endpoints', () => {
  const model = buildProgressModel({
    state: { history: [] },
    statePayload: { coverage: { chapters: {} } },
    mapPayload: { units: [], chapters: [], kps: {}, proof: {}, code: {} },
    bank: fixtureBank(),
    seen: null,
    now: new Date('2026-12-20T12:00:00Z'),
  })
  const local = renderProgressHtml(model)
  assert.ok(local.startsWith('<!doctype html>'))
  assert.ok(local.includes('data-api="/sokonanoda-progress"'))
  assert.ok(local.includes('data-ack="/sokonanoda-progress-seen"'))
  assert.ok(local.includes('id="pv-data"'))
  assert.ok(local.includes('形式化证明'))
  assert.ok(local.includes('学习进度'))
  assert.ok(!/https?:\/\//.test(local), 'page must not reference external resources')
  assert.ok(!/<link\b/i.test(local) && !/<img\b/i.test(local), 'no external stylesheet/image tags')
  const remote = renderProgressHtml(model, { remote: true })
  assert.ok(remote.includes('data-api="sokonanoda-progress"'))
  assert.ok(remote.includes('data-ack="sokonanoda-progress-seen"'))
  assert.ok(!remote.includes('data-api="/sokonanoda-progress"'))
  const hostile = safeInlineJson({ text: '</script><script>alert(1)</script>\u2028' })
  assert.ok(!hostile.includes('</script>'))
  assert.ok(!hostile.includes('\u2028'))
  assert.ok(hostile.includes('\\u003c/script'))
})

/* ------------------------------------------------------------- Host routes */

function captureHost() {
  const routes = []
  const disposers = []
  const webServer = {
    routes,
    register(route) {
      routes.push(route)
      return () => { const i = routes.indexOf(route); if (i >= 0) routes.splice(i, 1) }
    },
  }
  const services = { webServer }
  const ctx = {
    effect(callback) {
      const cleanup = callback()
      disposers.push(typeof cleanup === 'function' ? cleanup : () => {})
      return () => {}
    },
    get(name) { return services[name] },
    inject(deps, callback) {
      if (deps.includes('webServer')) callback({ webServer, get: (name) => services[name] })
      return () => {}
    },
  }
  return {
    ctx,
    webServer,
    routes,
    dispose() { for (const fn of disposers.reverse()) { try { fn() } catch { /* ignore */ } } },
  }
}
const OWNER = { principal: { kind: 'owner' } }
const VISITOR = { principal: { kind: 'visitor' } }
function routeOf(host, routePath) {
  const route = host.routes.find((candidate) => candidate.path === routePath)
  assert.ok(route, 'missing route ' + routePath)
  return route
}
function callRoute(route, url, peer, method = 'GET') {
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
    const result = route.handler({ url, method, headers: {} }, response, peer)
    if (result && typeof result.then === 'function') result.catch(() => { if (!settled) { settled = true; resolve(response) } })
  })
}

await test('Host routes: owner-only, GET/HEAD/POST guards, live delta and seen acknowledgement', async () => {
  const dataDir = tmpDir('soko-progress-routes-')
  const stateFile = path.join(dataDir, 'quiz', 'default.json')
  writeJson(stateFile, {
    version: 1,
    history: [
      { qid: 'I.11.pointwise-1', choice: 2, correct: true, at: '2026-12-20T09:00:00Z' },
      { qid: 'set-theory/I.11/unit32-pointwise/pointwiseLe_trans', kind: 'proof', stage: 3, solved: true, at: '2026-12-20T10:00:00Z' },
    ],
    proof_done: { 'set-theory/I.11/unit32-pointwise/pointwiseLe_trans': true },
    issued_qid: 'I.11.pointwise-2',
  })
  // Pretend the learner acknowledged everything except the last proof exercise.
  const bank = readBank(REPO, 'set-theory', { fresh: true })
  const seenFile = path.join(dataDir, 'progress', 'seen.json')
  writeJson(seenFile, {
    version: 1,
    revision: 'old',
    at: '2026-12-19T00:00:00Z',
    counts: { questions: bank.counts.questions, proof: bank.counts.proof - 1, code: bank.counts.code, total: bank.counts.total - 1 },
    ids: { questions: bank.ids.questions, proof: bank.ids.proof.slice(0, -1), code: bank.ids.code },
  })
  const host = captureHost()
  await hostApply(host.ctx, {
    dataDir,
    stateFile,
    repoRoot: REPO,
    timeZone: 'Asia/Shanghai',
    engine: fakeEngineFactory(),
    now: () => new Date('2026-12-20T12:00:00Z'),
  })
  try {
    assert.deepEqual(
      host.routes.map((route) => route.path).sort(),
      [PROGRESS_ROUTE, PROGRESS_VIEW_ROUTE, PROGRESS_SEEN_ROUTE].sort(),
    )
    for (const route of host.routes) assert.equal(route.auth, 'required')

    const jsonRoute = routeOf(host, PROGRESS_ROUTE)
    const denied = await callRoute(jsonRoute, PROGRESS_ROUTE, VISITOR)
    assert.equal(denied.status, 403)
    const owner = await callRoute(jsonRoute, PROGRESS_ROUTE, OWNER)
    assert.equal(owner.status, 200)
    const model = JSON.parse(owner.body)
    assert.equal(model.ok, true)
    assert.equal(model.bank.counts.total, bank.counts.total)
    assert.equal(model.bank.added.proof, 1)
    assert.equal(model.bank.pendingAck, true)
    assert.equal(model.bank.added.items[0].id, bank.ids.proof[bank.ids.proof.length - 1])
    assert.equal(model.today.xp, 50)
    assert.equal(model.learner.streakDays, 1)
    assert.equal(model.path.currentUnit.unit, '㉜ 函数空间上的逐点序')
    const head = await callRoute(jsonRoute, PROGRESS_ROUTE, OWNER, 'HEAD')
    assert.equal(head.status, 200)
    assert.equal(head.body, '')
    const notAllowed = await callRoute(jsonRoute, PROGRESS_ROUTE, OWNER, 'POST')
    assert.equal(notAllowed.status, 405)
    assert.equal(notAllowed.headers.allow, 'GET, HEAD')

    const viewRoute = routeOf(host, PROGRESS_VIEW_ROUTE)
    assert.equal((await callRoute(viewRoute, PROGRESS_VIEW_ROUTE, VISITOR)).status, 403)
    const view = await callRoute(viewRoute, PROGRESS_VIEW_ROUTE, OWNER)
    assert.equal(view.status, 200)
    assert.match(view.headers['content-type'], /^text\/html/)
    assert.ok(view.body.includes('id="pv-data"'))
    assert.ok(view.body.includes('"pendingAck":true'))
    const remoteView = await callRoute(viewRoute, PROGRESS_VIEW_ROUTE + '?remote=1', OWNER)
    assert.ok(remoteView.body.includes('data-api="sokonanoda-progress"'))
    assert.equal((await callRoute(viewRoute, PROGRESS_VIEW_ROUTE, OWNER, 'HEAD')).body, '')

    const seenRoute = routeOf(host, PROGRESS_SEEN_ROUTE)
    assert.equal((await callRoute(seenRoute, PROGRESS_SEEN_ROUTE, VISITOR, 'POST')).status, 403)
    assert.equal((await callRoute(seenRoute, PROGRESS_SEEN_ROUTE, OWNER, 'GET')).status, 405)
    // A stale revision (the page saw older content than the bank) must not swallow the new item.
    const stale = await callRoute(seenRoute, PROGRESS_SEEN_ROUTE + '?revision=rev-from-before', OWNER, 'POST')
    assert.equal(stale.status, 409)
    assert.equal(JSON.parse(stale.body).error.code, 'revision-changed')
    assert.equal(readSeen(seenFile).revision, 'old', 'stale ack must not rewrite the seen snapshot')
    const ack = await callRoute(seenRoute, PROGRESS_SEEN_ROUTE + '?revision=' + encodeURIComponent(bank.revision), OWNER, 'POST')
    assert.equal(ack.status, 200)
    const ackBody = JSON.parse(ack.body)
    assert.equal(ackBody.ok, true)
    assert.equal(ackBody.revision, bank.revision)
    assert.equal(readSeen(seenFile).revision, bank.revision)
    assert.equal(readSeen(seenFile).ids.proof.length, bank.ids.proof.length)
    // After ack the same GET no longer reports the proof as new.
    const after = JSON.parse((await callRoute(jsonRoute, PROGRESS_ROUTE, OWNER)).body)
    assert.equal(after.bank.added.total, 0)
    assert.equal(after.bank.pendingAck, false)
  } finally {
    host.dispose()
  }
})

await test('Host view route survives engine failure with an explanatory HTML page', async () => {
  const dataDir = tmpDir('soko-progress-fail-')
  const host = captureHost()
  await hostApply(host.ctx, {
    dataDir,
    stateFile: path.join(dataDir, 'quiz', 'default.json'),
    repoRoot: REPO,
    engine: async () => { throw new Error('engine boom') },
  })
  try {
    const json = await callRoute(routeOf(host, PROGRESS_ROUTE), PROGRESS_ROUTE, OWNER)
    assert.equal(json.status, 500)
    assert.match(JSON.parse(json.body).error, /engine boom/)
    const view = await callRoute(routeOf(host, PROGRESS_VIEW_ROUTE), PROGRESS_VIEW_ROUTE, OWNER)
    assert.equal(view.status, 200)
    assert.ok(view.body.includes('"ok":false'))
    assert.ok(view.body.includes('engine boom'))
  } finally {
    host.dispose()
  }
})

await test('Mascot is an original inline vector owl with face/sprout/lemma-card details and blink/wave hooks', () => {
  const js = fs.readFileSync(path.join(PLUGIN, 'lib', 'progress-view-client.js'), 'utf8')
  const css = fs.readFileSync(path.join(PLUGIN, 'lib', 'progress-view.css'), 'utf8')
  const start = js.indexOf('function mascotSvg()')
  const end = js.indexOf('header */', start)
  assert.ok(start > 0 && end > start)
  const block = js.slice(start, end)
  assert.ok(block.includes('<svg class="pv-mascot" viewBox="0 0 120 120" role="img"'))
  assert.ok(block.includes('aria-label="绿色猫头鹰学习伙伴，挥翅问好"'))
  assert.ok(block.includes('class="pv-eyes"'))
  assert.ok(block.includes('class="pv-wing"'))
  assert.ok(block.includes('#fff8de')) // cream face/belly
  assert.ok(block.includes('#ff9600')) // orange beak/feet
  assert.ok(!/<(script|image|foreignObject)\b/i.test(block), 'no scripts/images in mascot SVG')
  assert.ok(!/\b(id|href|style)=/i.test(block), 'no ids/hrefs/inline styles in mascot SVG')
  assert.ok(!/url\(/i.test(block), 'no external defs references')
  assert.ok(css.includes('.pv-mascot .pv-wing') && css.includes('transform-origin: 88px 78px'))
  assert.ok(css.includes('.pv-mascot-shadow { background: rgba(0, 0, 0, .4); }'))
  assert.ok(css.includes('@media (max-width: 480px)'))
  assert.ok(css.includes('.pv-pill-text'))
})

await test('Plugin display metadata is named 形式化证明 (Formal Proof in English)', () => {
  const zhMeta = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'locale', 'zh.json'), 'utf8')).meta
  const enMeta = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'locale', 'en.json'), 'utf8')).meta
  const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'package.json'), 'utf8'))
  assert.equal(zhMeta.title, '形式化证明')
  assert.ok(zhMeta.description.startsWith('形式化证明 · 学习进度看板'))
  assert.equal(enMeta.title, 'Formal Proof')
  assert.ok(pkg.description.includes('形式化证明'))
  assert.ok(CLIENT_SRC.includes("progressTabTitle: '形式化证明'"))
  assert.ok(CLIENT_SRC.includes("progressGuideDesc: '学习进度看板"))
})

/* ------------------------------------------------------------ Client half */

function evalClientHalf(hostname) {
  let loaded = null
  const previousWindow = globalThis.window
  globalThis.window = {
    __ModuleLoader__: { load(module) { loaded = module } },
    location: { hostname },
  }
  try {
    // eslint-disable-next-line no-eval
    ;(0, eval)(CLIENT_SRC)
    let required = null
    const plugin = loaded.factory((name) => {
      required = name
      return { createElement(type, props, ...children) { return { type, props: props || {}, children } }, Fragment: 'Fragment' }
    })
    return { loaded, plugin, required }
  } finally {
    globalThis.window = previousWindow
  }
}

await test('Client half registers the 形式化证明 right-sidebar page tab + guide and renders the iframe', async () => {
  const { loaded, plugin, required } = evalClientHalf('127.0.0.1')
  assert.ok(loaded && loaded.id === 'sokonanoda-progress')
  assert.equal(required, 'react')
  assert.deepEqual(plugin.inject, ['slots', 'locale', 'sidebarRightTabs'])

  const tabRegistrations = []
  const slotRegistrations = []
  const dictionaries = {}
  const ctx = {
    effect(callback) { const cleanup = callback(); return typeof cleanup === 'function' ? cleanup : () => {} },
    get(name) { return name === 'sidebarRightTabs' ? tabsService : undefined },
    sidebarRightTabs: { register(definition) { tabRegistrations.push(definition); return () => {} } },
    locale: { register(ns, dict) { dictionaries[ns] = dict; return () => {} } },
    slots: {
      inject(name, callback) { callback(); return () => {} },
      register(definition, component) { slotRegistrations.push({ definition, component }); return () => {} },
    },
  }
  const tabsService = ctx.sidebarRightTabs
  plugin.apply(ctx)
  assert.equal(tabRegistrations.length, 1)
  const tab = tabRegistrations[0]
  assert.equal(tab.id, 'sokonanoda-progress/view')
  assert.equal(tab.kind, 'sokonanoda-progress')
  assert.equal(tab.keepMounted, true)
  assert.equal(tab.multiple, false)
  assert.equal(tab.priority, 'extension')
  assert.equal(tab.title(), '形式化证明')
  assert.ok(Array.isArray(tab.guide) && tab.guide.length === 1)
  assert.equal(tab.guide[0].id, 'progress')
  assert.equal(tab.guide[0].order, 24)
  assert.equal(tab.guide[0].title(), '形式化证明')
  assert.ok(tab.guide[0].description().includes('动态题库'))
  assert.ok(tab.guide[0].description().includes('学习进度看板'))
  assert.ok(dictionaries.dshProgressView && dictionaries.dshProgressView.zh.progressTabTitle === '形式化证明')
  assert.ok(dictionaries.dshProgressView.en.progressTabTitle === 'Formal Proof')
  const bodyReg = slotRegistrations.find((entry) => entry.definition.name === 'sidebar.right.pane.tab')
  const titleReg = slotRegistrations.find((entry) => entry.definition.name === 'sidebar.right.pane.tab.title')
  assert.ok(bodyReg && bodyReg.definition.key === 'sokonanoda-progress/view')
  assert.ok(titleReg && titleReg.definition.key === 'sokonanoda-progress/view')

  const t = (key, fallback) => (dictionaries.dshProgressView.zh[key] !== undefined ? dictionaries.dshProgressView.zh[key] : fallback)
  const panel = bodyReg.component({ t })
  assert.equal(panel.props.className, 'dslc-progress-body')
  const iframe = panel.children[0]
  assert.equal(iframe.type, 'iframe')
  assert.equal(iframe.props.src, '/sokonanoda-progress-view')
  assert.equal(iframe.props.title, '形式化证明 · 学习进度')
  assert.equal(iframe.props.className, 'dslc-progress-frame')
  const chip = titleReg.component({ t })
  assert.equal(chip.children[0], '形式化证明')
  assert.equal(plugin.__test.PROGRESS_VIEW_SRC, '/sokonanoda-progress-view')
  // Remote (LAN / tunnel) pages go through the gated `/remote` channel; loopback stays local.
  const lan = evalClientHalf('192.168.31.175')
  assert.equal(lan.plugin.__test.PROGRESS_VIEW_SRC, '/remote/sokonanoda-progress-view?remote=1')
  const local = evalClientHalf('localhost')
  assert.equal(local.plugin.__test.PROGRESS_VIEW_SRC, '/sokonanoda-progress-view')
})

console.log('\n' + (failures.length === 0 ? 'ALL PASS' : 'FAILED') + ' — ' + passed + ' passed, ' + failures.length + ' failed')
if (failures.length > 0) process.exitCode = 1
