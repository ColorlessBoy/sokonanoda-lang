/**
 * Learning-progress data for the right-sidebar progress page (sokonanoda-progress).
 *
 * Everything is computed from the **live** course bank + quiz state on each read:
 *  - choice/open questions: `courses/<course>/knowledge/data/questions.json`
 *  - proof exercises:       `courses/<course>/knowledge/data/proof-exercises.json`
 *  - code exercises:        `courses/exercise-dataset/data/<course>.json` + `.../data/code-exercises.json`
 *  - progress/map:          `engine.py state` + `engine.py map` on the live quiz state file
 *
 * The bank is dynamic by design (new choice/proof/code items may be added at any
 * time): its counts, per-chapter breakdown, `revision` and diff vs the last
 * acknowledged snapshot (`progress/seen.json`) are recomputed from the files.
 * No hardcoded totals live here.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

const execFileAsync = promisify(execFile)

export const PROGRESS_SCHEMA = 'soko.progress/1'
export const DEFAULT_DAILY_GOAL_XP = 50
export const DEFAULT_TIME_ZONE = 'Asia/Shanghai'
export const XP_TABLE = { correct: 10, wrong: 2, proof: 40, code: 30 }
export const LEVEL_STEP = 250
export const LEVEL_TITLES = [
  '新手上路', '好奇学徒', '逻辑学徒', '证明新星', '集合达人',
  '定理猎手', '公理探险家', '序数旅人', '基数大师', '无穷舵手',
  '超穷旅人', '定理宗师',
]

const REPO_FALLBACK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')
const IS_MAIN = process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

/** Locate the sokonanoda-lang checkout by walking up from this plugin. */
export function findRepoRoot(start = path.dirname(fileURLToPath(import.meta.url))) {
  let dir = path.resolve(start)
  for (;;) {
    if (fs.existsSync(path.join(dir, 'courses', 'set-theory', 'knowledge', 'engine.py'))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return REPO_FALLBACK
}

/** Same user-level data root as sokonanoda-dsh (`~/.dsh/state/sokonanoda-dsh`). */
export function defaultDataDir() {
  const dshHome = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : path.join(os.homedir(), '.dsh')
  return typeof process.env.SOKO_DSH_DATA === 'string' && process.env.SOKO_DSH_DATA !== ''
    ? process.env.SOKO_DSH_DATA
    : path.join(dshHome, 'state', 'sokonanoda-dsh')
}

/**
 * Resolve plugin settings from bundle config + optional env.
 * @param {object} config
 * @returns {{repoRoot:string, dataDir:string, stateFile:string, seenFile:string, course:string,
 *   timeZone:string, dailyGoalXp:number, timeoutMs:number}}
 */
export function normalizeConfig(config = {}) {
  const merged = config !== null && typeof config === 'object' ? config : {}
  const repoRoot = typeof merged.repoRoot === 'string' && merged.repoRoot.trim() !== ''
    ? path.resolve(merged.repoRoot.trim())
    : (typeof process.env.SOKO_REPO_ROOT === 'string' && process.env.SOKO_REPO_ROOT !== ''
        ? path.resolve(process.env.SOKO_REPO_ROOT)
        : findRepoRoot())
  const dataDir = typeof merged.dataDir === 'string' && merged.dataDir.trim() !== ''
    ? path.resolve(merged.dataDir.trim())
    : defaultDataDir()
  const stateFile = typeof merged.stateFile === 'string' && merged.stateFile.trim() !== ''
    ? path.resolve(merged.stateFile.trim())
    : (typeof process.env.SOKO_QUIZ_STATE === 'string' && process.env.SOKO_QUIZ_STATE !== ''
        ? path.resolve(process.env.SOKO_QUIZ_STATE)
        : path.join(dataDir, 'quiz', 'default.json'))
  const seenFile = typeof merged.seenFile === 'string' && merged.seenFile.trim() !== ''
    ? path.resolve(merged.seenFile.trim())
    : path.join(dataDir, 'progress', 'seen.json')
  const course = typeof merged.course === 'string' && /^[a-z0-9-]+$/.test(merged.course.trim())
    ? merged.course.trim()
    : 'set-theory'
  const rawGoal = Number(merged.dailyGoalXp)
  const rawTimeout = Number(merged.timeoutMs)
  return {
    repoRoot,
    dataDir,
    stateFile,
    seenFile,
    course,
    timeZone: typeof merged.timeZone === 'string' && merged.timeZone.trim() !== '' ? merged.timeZone.trim() : DEFAULT_TIME_ZONE,
    dailyGoalXp: Number.isFinite(rawGoal) && rawGoal > 0 ? Math.round(rawGoal) : DEFAULT_DAILY_GOAL_XP,
    timeoutMs: Number.isFinite(rawTimeout) && rawTimeout >= 0 ? Math.floor(rawTimeout) : 30_000,
  }
}

/* ------------------------------------------------------------ date helpers */

function pad2(value) {
  return String(value).padStart(2, '0')
}

/** Local calendar day `YYYY-MM-DD` in the given IANA time zone. */
export function dayStamp(value, timeZone = DEFAULT_TIME_ZONE) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date)
    const map = {}
    for (const part of parts) {
      if (part.type !== 'literal') map[part.type] = part.value
    }
    if (map.year && map.month && map.day) return `${map.year}-${map.month}-${map.day}`
  } catch {
    /* fall through to host-local parts */
  }
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

/** Shift a `YYYY-MM-DD` stamp by whole days (calendar-safe). */
export function shiftDay(stamp, delta) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(stamp || ''))
  if (!match) return ''
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + Number(delta)))
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function weekdayOf(stamp) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(stamp || ''))
  if (!match) return ''
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  return WEEKDAYS[date.getUTCDay()]
}

function localTimeLabel(value, timeZone) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone,
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date)
  } catch {
    return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  }
}

/* -------------------------------------------------------------- bank files */

function readJsonFile(file, options = {}) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    if (options.strict === true && error && error.code !== 'ENOENT') {
      const reason = error instanceof SyntaxError ? 'invalid JSON' : String(error.message || error)
      throw new Error(`bank file unreadable: ${path.basename(file)} (${reason})`)
    }
    return null
  }
}

function cleanTitle(value, fallback = '') {
  const raw = String(value ?? '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
  if (raw === '') return fallback
  return raw.length > 54 ? raw.slice(0, 53) + '…' : raw
}

function promptTitle(prompt, fallback) {
  return cleanTitle(String(prompt || '').replace(/`/g, '').split(/[。？?！!\n]/)[0], fallback)
}

/** Bank proof/code rows prefix unit labels with `单元`; map unit rows do not. */
function unitLabel(value) {
  return typeof value === 'string' ? value.replace(/^单元\s*/, '').trim() : ''
}

function naturalChapter(a, b) {
  const parse = (value) => {
    const match = /^([IVX]+)\.(\d+)$/.exec(String(value || ''))
    return match === null ? [9, String(value || '')] : [match[1].length, Number(match[2])]
  }
  const [la, na] = parse(a)
  const [lb, nb] = parse(b)
  if (la !== lb) return la - lb
  if (typeof na === 'number' && typeof nb === 'number' && na !== nb) return na - nb
  return String(a || '').localeCompare(String(b || ''))
}

/** Files that make up the dynamic bank for one course. */
export function bankFilePaths(repoRoot, course = 'set-theory') {
  return {
    questions: path.join(repoRoot, 'courses', course, 'knowledge', 'data', 'questions.json'),
    proof: path.join(repoRoot, 'courses', course, 'knowledge', 'data', 'proof-exercises.json'),
    codeLocal: path.join(repoRoot, 'courses', course, 'knowledge', 'data', 'code-exercises.json'),
    codeDataset: path.join(repoRoot, 'courses', 'exercise-dataset', 'data', `${course}.json`),
  }
}

const BANK_CACHE = new Map()

function fileSignature(files) {
  return Object.entries(files)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, file]) => {
      try {
        const stat = fs.statSync(file)
        return `${key}:${stat.size}:${stat.mtimeMs}`
      } catch {
        return `${key}:missing`
      }
    })
    .join('|')
}

/**
 * Read the live question/proof/code bank. Caches by file stats so polling is
 * cheap, but any added/changed item changes the signature and is picked up.
 * @returns {object} counts, per-chapter breakdown, ids, item index, revision, updatedAt
 */
export function readBank(repoRoot, course = 'set-theory', options = {}) {
  const files = bankFilePaths(repoRoot, course)
  const signature = fileSignature(files)
  const cacheKey = `${repoRoot}|${course}|${signature}`
  if (options.fresh !== true && BANK_CACHE.has(cacheKey)) return BANK_CACHE.get(cacheKey)

  const questionsPayload = readJsonFile(files.questions, { strict: true }) || {}
  const proofPayload = readJsonFile(files.proof, { strict: true }) || {}
  const localCodePayload = readJsonFile(files.codeLocal, { strict: true }) || {}
  const datasetPayload = readJsonFile(files.codeDataset, { strict: true }) || {}

  const questionList = Array.isArray(questionsPayload.questions) ? questionsPayload.questions : []
  const proofList = Array.isArray(proofPayload.exercises) ? proofPayload.exercises : []
  const localCode = Array.isArray(localCodePayload.exercises) ? localCodePayload.exercises : []
  const datasetCode = Array.isArray(datasetPayload.exercises) ? datasetPayload.exercises : []

  const byId = new Map()
  const chapterCounts = new Map()
  const chapterTitle = new Map()
  const ids = { questions: [], proof: [], code: [] }
  const counts = { questions: 0, choice: 0, short: 0, explain: 0, proof: 0, code: 0, total: 0 }
  let updatedMs = 0

  const bump = (chapter, field) => {
    const key = chapter || '未分章'
    const row = chapterCounts.get(key) || { chapter: key, questions: 0, choice: 0, short: 0, explain: 0, proof: 0, code: 0, total: 0 }
    if (row[field] !== undefined) row[field] += 1
    row.total += 1
    chapterCounts.set(key, row)
  }

  for (const item of questionList) {
    if (item === null || typeof item !== 'object' || typeof item.id !== 'string' || item.id === '') continue
    const kind = item.kind === 'short' || item.kind === 'explain' ? item.kind : 'choice'
    const chapter = typeof item.chapter === 'string' ? item.chapter : ''
    const entry = { id: item.id, category: 'questions', kind, chapter, title: promptTitle(item.prompt, item.id), unit: unitLabel(item.unit) }
    byId.set(item.id, entry)
    ids.questions.push(item.id)
    counts.questions += 1
    counts[kind] += 1
    bump(chapter, kind)
    if (chapter !== '' && item.unit) chapterTitle.set(chapter, chapterTitle.get(chapter) || '')
  }

  for (const item of proofList) {
    if (item === null || typeof item !== 'object' || typeof item.id !== 'string' || item.id === '') continue
    const chapter = typeof item.chapter === 'string' ? item.chapter : ''
    const entry = { id: item.id, category: 'proof', kind: 'proof', chapter, title: cleanTitle(item.title, item.id), unit: unitLabel(item.unit) }
    byId.set(item.id, entry)
    ids.proof.push(item.id)
    counts.proof += 1
    bump(chapter, 'proof')
  }

  /* The code dataset also carries the 221 proof-track theorems; proof items are
   * listed separately above and MUST win `byId` (a proof history entry must be
   * classified as proof, not code). Code counts here are the non-proof code
   * exercises only, so the three bank categories do not double-count. */
  const proofIdSet = new Set(ids.proof)
  const codeSeen = new Set()
  for (const item of [...datasetCode, ...localCode]) {
    if (item === null || typeof item !== 'object' || typeof item.id !== 'string' || item.id === '' || codeSeen.has(item.id)) continue
    codeSeen.add(item.id)
    if (proofIdSet.has(item.id)) continue
    const chapter = typeof item.chapter === 'string' ? item.chapter : ''
    const entry = {
      id: item.id,
      category: 'code',
      kind: 'code',
      chapter,
      title: cleanTitle(item.title || item.name || item.prompt, item.id),
      unit: unitLabel(item.unit),
    }
    byId.set(item.id, entry)
    ids.code.push(item.id)
    counts.code += 1
    bump(chapter, 'code')
  }
  counts.total = counts.questions + counts.proof + counts.code
  for (const file of Object.values(files)) {
    try {
      const stat = fs.statSync(file)
      if (stat.mtimeMs > updatedMs) updatedMs = stat.mtimeMs
    } catch { /* missing source contributes nothing */ }
  }
  const byChapter = [...chapterCounts.values()]
    .map((row) => ({ ...row, title: chapterTitle.get(row.chapter) || row.chapter }))
    .sort((a, b) => naturalChapter(a.chapter, b.chapter))
  /* Revision covers item content too (title/chapter/unit/kind), so editing a
   * prompt or title is visible to pollers, not just adding/removing items. */
  const fingerprint = (category) => ids[category].map((id) => {
    const entry = byId.get(id)
    return [id, entry.kind, entry.chapter, entry.unit, entry.title]
  })
  const revision = crypto.createHash('sha1')
    .update(JSON.stringify({
      questions: fingerprint('questions'),
      proof: fingerprint('proof'),
      code: fingerprint('code'),
    }))
    .digest('hex')
    .slice(0, 12)
  const bank = {
    counts,
    byChapter,
    revision,
    updatedAt: updatedMs > 0 ? new Date(updatedMs).toISOString() : '',
    files,
    ids,
    byId,
    signature,
  }
  BANK_CACHE.set(cacheKey, bank)
  // Bound the cache to the latest handful of signatures.
  if (BANK_CACHE.size > 12) {
    const first = BANK_CACHE.keys().next().value
    BANK_CACHE.delete(first)
  }
  return bank
}

/* ---------------------------------------------------------- bank diff / seen */

/** Snapshot stored in `seenFile` after the learner acknowledges an update. */
export function seenSnapshot(bank, at = new Date()) {
  return {
    version: 1,
    revision: bank.revision,
    at: at instanceof Date ? at.toISOString() : String(at),
    counts: { questions: bank.counts.questions, proof: bank.counts.proof, code: bank.counts.code, total: bank.counts.total },
    ids: { questions: [...bank.ids.questions], proof: [...bank.ids.proof], code: [...bank.ids.code] },
  }
}

export function readSeen(file) {
  const raw = readJsonFile(file)
  if (raw === null || typeof raw !== 'object' || raw.ids === null || typeof raw.ids !== 'object') return null
  return raw
}

/** Write the acknowledged bank snapshot atomically (never inside the repo). */
export function writeSeen(file, bank, at = new Date()) {
  const snapshot = seenSnapshot(bank, at)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(temp, JSON.stringify(snapshot), 'utf8')
  fs.renameSync(temp, file)
  return snapshot
}

function diffIds(currentIds, seenIds) {
  const current = Array.isArray(currentIds) ? currentIds : []
  const previous = new Set(Array.isArray(seenIds) ? seenIds : [])
  const next = new Set(current)
  return {
    added: current.filter((id) => !previous.has(id)),
    removed: [...previous].filter((id) => !next.has(id)),
  }
}

/** Compare the live bank to the acknowledged snapshot (never mutates). */
export function diffBank(bank, seen) {
  if (seen === null || seen === undefined || seen.ids === null || typeof seen.ids !== 'object') {
    return {
      firstSync: true,
      added: { total: 0, questions: 0, proof: 0, code: 0, items: [] },
      removed: { total: 0, questions: 0, proof: 0, code: 0 },
    }
  }
  const q = diffIds(bank.ids.questions, seen.ids.questions)
  const p = diffIds(bank.ids.proof, seen.ids.proof)
  const c = diffIds(bank.ids.code, seen.ids.code)
  const items = []
  for (const id of q.added) {
    const entry = bank.byId.get(id)
    if (entry) items.push({ category: 'questions', kind: entry.kind, id: entry.id, title: entry.title, chapter: entry.chapter })
  }
  for (const id of p.added) {
    const entry = bank.byId.get(id)
    if (entry) items.push({ category: 'proof', kind: 'proof', id: entry.id, title: entry.title, chapter: entry.chapter })
  }
  for (const id of c.added) {
    const entry = bank.byId.get(id)
    if (entry) items.push({ category: 'code', kind: 'code', id: entry.id, title: entry.title, chapter: entry.chapter })
  }
  return {
    firstSync: false,
    added: {
      total: items.length,
      questions: q.added.length,
      proof: p.added.length,
      code: c.added.length,
      items: items.slice(0, 8),
    },
    removed: {
      total: q.removed.length + p.removed.length + c.removed.length,
      questions: q.removed.length,
      proof: p.removed.length,
      code: c.removed.length,
    },
  }
}

/* ------------------------------------------------------------- model build */

function entryCategory(entry, bank) {
  const known = bank.byId.get(entry.qid)
  if (known) return known.category
  if (entry.kind === 'proof') return 'proof'
  if (entry.kind === 'code') return 'code'
  return 'questions'
}

function entryXp(entry, category) {
  if (entry.kind === 'proof' || category === 'proof') return entry.solved === true ? XP_TABLE.proof : 0
  if (entry.kind === 'code' || category === 'code') return entry.solved === true || entry.correct === true ? XP_TABLE.code : 0
  return entry.correct === true ? XP_TABLE.correct : (entry.correct === false ? XP_TABLE.wrong : 0)
}

function entrySucceeded(entry, category) {
  if (entry.kind === 'proof' || category === 'proof') return entry.solved === true
  return entry.correct === true
}

function streakFromDays(daySet, today) {
  const yesterday = shiftDay(today, -1)
  let cursor = daySet.has(today) ? today : (daySet.has(yesterday) ? yesterday : '')
  let current = 0
  while (cursor !== '' && daySet.has(cursor)) {
    current += 1
    cursor = shiftDay(cursor, -1)
  }
  const sorted = [...daySet].sort()
  let longest = 0
  let run = 0
  let previous = ''
  for (const stamp of sorted) {
    run = previous !== '' && shiftDay(previous, 1) === stamp ? run + 1 : 1
    if (run > longest) longest = run
    previous = stamp
  }
  return { current, longest, activeToday: daySet.has(today) }
}

/* ------------------------------------------------- per-unit bank attribution */

const UNIT_MARKER_RE = /^([①-⑳㉑-㉟㊱-㊿]|\d+)\s+/

function stripUnitLabel(value) {
  return typeof value === 'string' ? value.replace(/^单元\s*/, '').trim() : ''
}

function unitMarker(label) {
  const match = UNIT_MARKER_RE.exec(label)
  return match === null ? '' : match[1]
}

function unitTitle(label) {
  return label.replace(UNIT_MARKER_RE, '').trim()
}

function longestCommonSubstring(a, b) {
  if (a === '' || b === '') return 0
  let best = 0
  let prev = new Array(b.length + 1).fill(0)
  for (let i = 0; i < a.length; i += 1) {
    const cur = new Array(b.length + 1).fill(0)
    for (let j = 0; j < b.length; j += 1) {
      if (a[i] === b[j]) {
        cur[j + 1] = prev[j] + 1
        if (cur[j + 1] > best) best = cur[j + 1]
      }
    }
    prev = cur
  }
  return best
}

/**
 * Resolve a bank item's unit label (file-level or lesson-level) to a unit on
 * the engine map spine (lesson-level, derived from questions.json).
 *
 * Bank proof/code rows sometimes carry a file-level label that differs from
 * the spine label only by title drift while keeping the same unit number, e.g.
 * `③ 并、交、差与幂集` vs spine `③ 并、交、幂集`; there the marker matches
 * uniquely and the titles share a long substring, so it is the same unit.
 * Anything that does not resolve unambiguously stays unattributed (reported
 * per chapter as `unattributedByChapter`) instead of being guessed onto a unit.
 */
function buildUnitResolver(units) {
  const exact = new Map()
  const byMarker = new Map()
  for (const unit of units) {
    const chapter = String(unit.chapter || '')
    const label = stripUnitLabel(unit.unit)
    if (label === '') continue
    exact.set(`${chapter}\u0000${label}`, { chapter, unit: unit.unit })
    const marker = unitMarker(label)
    if (marker !== '') {
      const mkey = `${chapter}\u0000${marker}`
      const bucket = byMarker.get(mkey) || []
      bucket.push({ chapter, unit: unit.unit, label })
      byMarker.set(mkey, bucket)
    }
  }
  return (chapter, rawUnit) => {
    const label = stripUnitLabel(rawUnit)
    if (label === '') return null
    const hit = exact.get(`${chapter || ''}\u0000${label}`)
    if (hit) return hit
    const marker = unitMarker(label)
    if (marker === '') return null
    const bucket = byMarker.get(`${chapter || ''}\u0000${marker}`)
    if (!bucket || bucket.length !== 1) return null
    const candidate = bucket[0]
    if (longestCommonSubstring(unitTitle(label), unitTitle(candidate.label)) < 3) return null
    return { chapter: candidate.chapter, unit: candidate.unit }
  }
}

/**
 * Assemble the UI model from raw state + engine state/map snapshots + live bank.
 * Pure (no fs / clock) — pass `now`, `seen`, etc. for deterministic tests.
 */
export function buildProgressModel({ state, statePayload = {}, mapPayload = {}, bank, seen = null, now = new Date(), timeZone = DEFAULT_TIME_ZONE, dailyGoalXp = DEFAULT_DAILY_GOAL_XP }) {
  const rawState = state !== null && typeof state === 'object' ? state : {}
  const map = mapPayload !== null && typeof mapPayload === 'object' ? mapPayload : {}
  const engineState = statePayload !== null && typeof statePayload === 'object' ? statePayload : {}
  const history = Array.isArray(rawState.history) ? rawState.history : []
  const today = dayStamp(now, timeZone)
  const days = []
  for (let offset = 6; offset >= 0; offset -= 1) days.push(shiftDay(today, -offset))

  const perDay = new Map(days.map((stamp) => [stamp, { date: stamp, xp: 0, answered: 0, correct: 0, proof: 0 }]))
  const daySet = new Set()
  let totalXp = 0
  let choiceAnswered = 0
  let choiceCorrect = 0
  let proofsInHistory = 0

  for (const entry of history) {
    if (entry === null || typeof entry !== 'object') continue
    const category = entryCategory(entry, bank)
    const xp = entryXp(entry, category)
    totalXp += xp
    const stamp = entry.at ? dayStamp(entry.at, timeZone) : ''
    if (stamp !== '') daySet.add(stamp)
    if (category === 'questions') {
      choiceAnswered += 1
      if (entry.correct === true) choiceCorrect += 1
    }
    if (category === 'proof') proofsInHistory += 1
    if (stamp !== '' && perDay.has(stamp)) {
      const row = perDay.get(stamp)
      row.xp += xp
      row.answered += 1
      if (entrySucceeded(entry, category)) row.correct += 1
      if (category === 'proof') row.proof += 1
    }
  }
  const codeDone = rawState.code_done !== null && typeof rawState.code_done === 'object' ? rawState.code_done : {}
  const bankProofIds = new Set(bank.ids.proof)
  const codeSolvedIds = Object.entries(codeDone).filter(([, value]) => value === true).map(([id]) => id)
  /* `code_done` can contain proof ids (the code dataset carries the proof
   * theorems too); only non-proof code exercises earn code XP / the badge. */
  const codeSolvedBankIds = codeSolvedIds.filter((id) => !bankProofIds.has(id))
  totalXp += codeSolvedBankIds.length * XP_TABLE.code
  const rawProofDone = rawState.proof_done !== null && typeof rawState.proof_done === 'object' ? rawState.proof_done : {}
  /* Deduped per-chapter totals (proof ids never count as code, matching the
   * bank card and per-unit attribution). */
  const chapterProofTotals = new Map()
  const chapterCodeTotals = new Map()
  const chapterProofSolved = new Map()
  const chapterCodeSolved = new Map()
  const bumpChapter = (map, chapter) => map.set(chapter, (map.get(chapter) || 0) + 1)
  for (const item of bank.byId.values()) {
    if (item.category === 'proof') bumpChapter(chapterProofTotals, item.chapter)
    else if (item.category === 'code') bumpChapter(chapterCodeTotals, item.chapter)
  }
  for (const [id, solved] of Object.entries(rawProofDone)) {
    if (solved !== true) continue
    const item = bank.byId.get(id)
    if (item && item.category === 'proof') bumpChapter(chapterProofSolved, item.chapter)
  }
  for (const [id, stateValue] of Object.entries(codeDone)) {
    if (stateValue !== true) continue
    const item = bank.byId.get(id)
    if (item && item.category === 'code') bumpChapter(chapterCodeSolved, item.chapter)
  }
  const streak = streakFromDays(daySet, today)
  const todayRow = perDay.get(today) || { date: today, xp: 0, answered: 0, correct: 0, proof: 0 }
  const maxWeekXp = Math.max(dailyGoalXp, ...days.map((stamp) => (perDay.get(stamp) || { xp: 0 }).xp))
  const week = days.map((stamp) => {
    const row = perDay.get(stamp) || { xp: 0, answered: 0, correct: 0, proof: 0 }
    return {
      date: stamp,
      label: stamp === today ? '今天' : weekdayOf(stamp),
      xp: row.xp,
      answered: row.answered,
      correct: row.correct,
      today: stamp === today,
      height: Math.round(Math.min(100, (row.xp / maxWeekXp) * 100)),
    }
  })

  const level = Math.floor(totalXp / LEVEL_STEP) + 1
  const levelTitle = LEVEL_TITLES[Math.min(level - 1, LEVEL_TITLES.length - 1)]
  const levelXp = totalXp % LEVEL_STEP
  const levelPct = Math.round((levelXp / LEVEL_STEP) * 100)

  const coverageChapters = engineState.coverage !== null && typeof engineState.coverage === 'object' && engineState.coverage.chapters !== null
    ? engineState.coverage.chapters
    : {}
  const mapChapters = Array.isArray(map.chapters) ? map.chapters : []
  const chapters = mapChapters
    .map((row) => ({
      chapter: row.chapter,
      title: (coverageChapters[row.chapter] && coverageChapters[row.chapter].title) || row.chapter,
      unitTotal: Number(row.unitTotal) || 0,
      unitDone: Number(row.unitDone) || 0,
      kpsTotal: Number(row.kpsTotal) || 0,
      kpsSolved: Number(row.kpsSolved) || 0,
      kpsProbing: Number(row.kpsProbing) || 0,
      kpsWeak: Number(row.kpsWeak) || 0,
      kpsTodo: Number(row.kpsTodo) || 0,
      proofSolved: chapterProofSolved.get(row.chapter) || 0,
      proofTotal: chapterProofTotals.get(row.chapter) || 0,
      codeSolved: chapterCodeSolved.get(row.chapter) || 0,
      codeTotal: chapterCodeTotals.get(row.chapter) || 0,
      completion: row.unitTotal > 0 ? Math.round((Number(row.unitDone) / Number(row.unitTotal)) * 100) : 0,
    }))
    .sort((a, b) => naturalChapter(a.chapter, b.chapter))

  /* Per-unit proof/code totals: `engine.py map` repeats the chapter totals on
   * every unit row (proofSolved/proofTotal/code* are chapter-wide), which would
   * show e.g. "5/35" for a unit that owns 4 proofs. Derive real per-unit counts
   * from the live bank rows + proof_done / code_done instead; rows whose unit
   * label cannot be resolved to a spine unit are reported per chapter as
   * `unattributedByChapter` (never silently dropped or guessed). */
  const units = Array.isArray(map.units) ? map.units : []
  const resolveUnit = buildUnitResolver(units)
  const unitKey = (chapter, unit) => `${chapter || ''}|${unit || ''}`
  const unitTotals = new Map()
  const bumpUnitTotal = (chapter, unit, field) => {
    const key = unitKey(chapter, unit)
    const row = unitTotals.get(key) || { proofTotal: 0, codeTotal: 0, proofSolved: 0, codeSolved: 0 }
    row[field] += 1
    unitTotals.set(key, row)
  }
  const unattributedByChapter = {}
  const bumpUnattributed = (chapter, field) => {
    const key = String(chapter || '')
    const row = unattributedByChapter[key] || (unattributedByChapter[key] = { proof: 0, proofSolved: 0, code: 0, codeSolved: 0 })
    row[field] += 1
  }
  const attribute = (item, unitField, unattributedField) => {
    const target = resolveUnit(item.chapter, item.unit)
    if (target) bumpUnitTotal(target.chapter, target.unit, unitField)
    else bumpUnattributed(item.chapter, unattributedField)
  }
  for (const item of bank.byId.values()) {
    if (item.category === 'proof') attribute(item, 'proofTotal', 'proof')
    else if (item.category === 'code') attribute(item, 'codeTotal', 'code')
  }
  for (const [id, solved] of Object.entries(rawProofDone)) {
    if (solved !== true) continue
    const item = bank.byId.get(id)
    if (item && item.category === 'proof') attribute(item, 'proofSolved', 'proofSolved')
  }
  for (const [id, stateValue] of Object.entries(codeDone)) {
    if (stateValue !== true) continue
    const item = bank.byId.get(id)
    if (item && item.category === 'code') attribute(item, 'codeSolved', 'codeSolved')
  }

  const unitsByChapter = {}
  for (const unit of units) {
    const chapter = String(unit.chapter || '')
    if (!Array.isArray(unitsByChapter[chapter])) unitsByChapter[chapter] = []
    const own = unitTotals.get(unitKey(chapter, unit.unit)) || { proofTotal: 0, codeTotal: 0, proofSolved: 0, codeSolved: 0 }
    unitsByChapter[chapter].push({
      chapter,
      unit: unit.unit,
      status: unit.status || '未碰',
      mark: unit.mark || '·',
      touched: Number(unit.touched) || 0,
      total: Number(unit.total) || 0,
      answered: Number(unit.answered) || 0,
      mastery: Number(unit.mastery) || 0,
      current: unit.current === true,
      kpsTotal: Number(unit.kpsTotal) || 0,
      kpsSolved: Number(unit.kpsSolved) || 0,
      kpsProbing: Number(unit.kpsProbing) || 0,
      kpsWeak: Number(unit.kpsWeak) || 0,
      kpsTodo: Number(unit.kpsTodo) || 0,
      proofSolved: own.proofSolved,
      proofTotal: own.proofTotal,
      codeSolved: own.codeSolved,
      codeTotal: own.codeTotal,
    })
  }
  const currentUnit = units.find((unit) => unit.current === true) || null

  const bankChapterTitles = new Map((bank.byChapter || []).map((row) => [row.chapter, row.title]))
  const bankByChapter = (bank.byChapter || []).map((row) => ({
    chapter: row.chapter,
    title: (coverageChapters[row.chapter] && coverageChapters[row.chapter].title) || bankChapterTitles.get(row.chapter) || row.chapter,
    questions: row.questions,
    choice: row.choice,
    short: row.short,
    explain: row.explain,
    proof: row.proof,
    code: row.code,
    total: row.total,
  }))
  const added = diffBank(bank, seen)

  const recent = history.slice(-6).reverse().map((entry) => {
    const category = entryCategory(entry, bank)
    const known = bank.byId.get(entry.qid)
    const isProof = category === 'proof' || entry.kind === 'proof'
    const isCode = category === 'code' || entry.kind === 'code'
    return {
      qid: entry.qid,
      category,
      kind: isProof ? 'proof' : (isCode ? 'code' : (entry.kind === 'short' ? 'short' : (entry.kind === 'explain' ? 'explain' : 'choice'))),
      title: known ? known.title : cleanTitle(entry.qid, entry.qid),
      chapter: known ? known.chapter : '',
      correct: entrySucceeded(entry, category),
      xp: entryXp(entry, category),
      at: entry.at || '',
      when: entry.at ? localTimeLabel(entry.at, timeZone) : '',
      stage: Number.isInteger(entry.stage) ? entry.stage : null,
    }
  })

  const kps = map.kps !== null && typeof map.kps === 'object' ? map.kps : {}
  const proofDone = rawState.proof_done !== null && typeof rawState.proof_done === 'object' ? rawState.proof_done : {}
  const proofSkipped = new Set(Array.isArray(rawState.proof_skipped) ? rawState.proof_skipped : [])
  const proofSolved = bank.ids.proof.filter((id) => proofDone[id] === true).length
  const proofSkippedCount = bank.ids.proof.filter((id) => proofSkipped.has(id)).length
  const codeSkipped = bank.ids.code.filter((id) => codeDone[id] === 'skipped').length
  const codeSkippedIds = bank.ids.code.filter((id) => codeDone[id] === 'skipped')
  const proof = {
    solved: proofSolved,
    skipped: proofSkippedCount,
    total: bank.ids.proof.length,
    inFlight: typeof rawState.issued_proof === 'string' && rawState.issued_proof !== '' ? rawState.issued_proof : null,
    stage: Array.isArray(rawState.proof_body) ? rawState.proof_body.length : 0,
  }
  const code = {
    solved: codeSolvedBankIds.length,
    skipped: codeSkipped,
    total: bank.ids.code.length,
    skippedIds: codeSkippedIds,
  }
  const accuracy = choiceAnswered > 0 ? choiceCorrect / choiceAnswered : 0
  const goalPct = Math.min(100, Math.round((todayRow.xp / dailyGoalXp) * 100))
  const goalDone = todayRow.xp >= dailyGoalXp
  const goalRemaining = Math.max(0, dailyGoalXp - todayRow.xp)

  const badges = []
  if (streak.current >= 3) badges.push({ id: 'streak', label: `连续 ${streak.current} 天`, tone: 'orange' })
  if (choiceAnswered >= 20 && accuracy >= 0.9) badges.push({ id: 'sharp', label: '神准手感', tone: 'green' })
  if (Number(proof.solved) > 0) badges.push({ id: 'proof', label: `证明 ${Number(proof.solved)} 道`, tone: 'purple' })
  if (codeSolvedBankIds.length > 0) badges.push({ id: 'code', label: `代码 ${codeSolvedBankIds.length} 道`, tone: 'blue' })
  if (goalDone) badges.push({ id: 'goal', label: '今日达标', tone: 'yellow' })

  return {
    schema: PROGRESS_SCHEMA,
    ok: true,
    generatedAt: (now instanceof Date ? now : new Date(now)).toISOString(),
    timeZone,
    learner: {
      level,
      levelTitle,
      levelXp,
      levelStep: LEVEL_STEP,
      levelPct,
      xpTotal: totalXp,
      xpToday: todayRow.xp,
      dailyGoalXp,
      goalPct,
      goalDone,
      goalRemaining,
      streakDays: streak.current,
      streakLongest: streak.longest,
      activeToday: streak.activeToday,
      answered: choiceAnswered,
      correct: choiceCorrect,
      accuracy: Math.round(accuracy * 1000) / 1000,
      answeredToday: todayRow.answered,
      proofSolved,
      proofTotal: proof.total,
      codeSolved: codeSolvedBankIds.length,
      codeTotal: code.total,
    },
    today: {
      xp: todayRow.xp,
      goal: dailyGoalXp,
      pct: goalPct,
      done: goalDone,
      answered: todayRow.answered,
      correct: todayRow.correct,
      proof: todayRow.proof,
      remaining: goalRemaining,
    },
    week,
    bank: {
      counts: bank.counts,
      revision: bank.revision,
      updatedAt: bank.updatedAt,
      byChapter: bankByChapter,
      firstSync: added.firstSync,
      added: added.added,
      removed: added.removed,
      pendingAck: added.added.total > 0,
    },
    chapters,
    path: {
      unitTotal: Number(map.unitTotal) || 0,
      unitDone: Number(map.unitDone) || 0,
      currentUnit: currentUnit ? { chapter: currentUnit.chapter, unit: currentUnit.unit } : null,
      mode: map.path && map.path.mode ? map.path.mode : 'sequential',
      unitsByChapter,
      unattributedByChapter,
      order: chapters.map((row) => row.chapter),
    },
    proof: {
      solved: proof.solved,
      skipped: proof.skipped,
      total: proof.total,
      inFlight: proof.inFlight,
      stage: proof.stage,
    },
    code: {
      solved: code.solved,
      skipped: code.skipped,
      total: code.total,
    },
    kps,
    recent,
    badges,
    currentQuestion: typeof rawState.issued_qid === 'string' && rawState.issued_qid !== ''
      ? { id: rawState.issued_qid, title: (bank.byId.get(rawState.issued_qid) || {}).title || rawState.issued_qid }
      : null,
  }
}

/* --------------------------------------------------------- engine loading */

function runEngine(settings, args) {
  const enginePath = path.join(settings.repoRoot, 'courses', settings.course, 'knowledge', 'engine.py')
  const options = {
    cwd: settings.repoRoot,
    maxBuffer: 32 * 1024 * 1024,
    encoding: 'utf8',
    env: process.env,
  }
  if (settings.timeoutMs > 0) options.timeout = settings.timeoutMs
  return execFileAsync('python3', [enginePath, ...args], options).then(({ stdout }) => {
    const parsed = JSON.parse(String(stdout || '{}'))
    if (parsed === null || typeof parsed !== 'object' || parsed.ok !== true) {
      throw new Error('engine.py failed: ' + String(parsed && parsed.error ? parsed.error : 'unknown error'))
    }
    return parsed
  })
}

/**
 * Read state, bank and engine snapshots, returning the full UI model.
 * Injectable `engine` / `bank` / `now` keep tests deterministic.
 */
export async function loadProgressModel(settings, options = {}) {
  const bank = options.bank || readBank(settings.repoRoot, settings.course)
  let seen = options.seen !== undefined ? options.seen : readSeen(settings.seenFile)
  const rawState = readJsonFile(settings.stateFile) || { version: 1, history: [] }
  const engine = typeof options.engine === 'function'
    ? options.engine
    : (args) => runEngine(settings, args)
  let statePayload = options.statePayload
  let mapPayload = options.mapPayload
  if (statePayload === undefined || mapPayload === undefined) {
    const [engineState, engineMap] = await Promise.all([
      statePayload === undefined ? engine(['state', '--state', settings.stateFile]) : Promise.resolve(statePayload),
      mapPayload === undefined ? engine(['map', '--state', settings.stateFile, '--course', settings.course]) : Promise.resolve(mapPayload),
    ])
    statePayload = engineState
    mapPayload = engineMap
  }
  /* `engine.py map` wraps the snapshot in `{ok, map, lines}`; `state` is flat. */
  if (mapPayload !== null && typeof mapPayload === 'object' && mapPayload.map !== null && typeof mapPayload.map === 'object') {
    mapPayload = mapPayload.map
  }
  const clock = options.now instanceof Date ? options.now : new Date()
  /* First read (no seen snapshot yet) records the current bank as the baseline
   * so later additions — a new proof exercise, say — show up as "+N 题" instead
   * of being reported as firstSync forever. Only write if explicitly allowed;
   * a read-only data dir degrades to firstSync:true without failing the route. */
  if (options.seen === undefined && seen === null && options.initBaseline !== false) {
    try { seen = writeSeen(settings.seenFile, bank, clock) } catch { seen = null }
  }
  return buildProgressModel({
    state: rawState,
    statePayload,
    mapPayload,
    bank,
    seen,
    now: clock,
    timeZone: settings.timeZone,
    dailyGoalXp: settings.dailyGoalXp,
  })
}

/* CLI: `node lib/progress-data.mjs [--seen]` prints the live model for quick checks. */
if (IS_MAIN) {
  const settings = normalizeConfig({})
  const wantSeen = process.argv.includes('--seen')
  loadProgressModel(settings)
    .then((model) => {
      if (wantSeen) console.log(JSON.stringify(seenSnapshot(readBank(settings.repoRoot, settings.course)), null, 2))
      else console.log(JSON.stringify(model, null, 2))
    })
    .catch((error) => {
      console.error(error && error.stack ? error.stack : String(error))
      process.exitCode = 1
    })
}
