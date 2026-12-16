/**
 * Deterministic, public-data-only ledger for the #160 Before/After evidence.
 *
 * Cards / questions come from the course repository; every timestamp and quiz
 * attempt is a synthetic seed (no real learner history is read or written).
 * `capture.mjs` calls `buildFixture()` fresh on each run so「今天」is always the
 * capture day; the generated book is also written to `fixture.json` for review.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  attachHistory,
  emptyBook,
  loadQuestionBank,
  matchNoteForQuestion,
  upsertKnowledgeCard,
} from '../../dsh/plugins/sokonanoda-dsh/lib/class-notes.mjs'
import { localDay, reviewQueueOf, searchTextOf } from '../../dsh/plugins/sokonanoda-dsh/lib/class-notes-view.mjs'

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const DAY = 86400000

/** 13 notes across 7 chapters (I.1, I.2, I.3, I.8, II.1, II.2, II.3). */
const PLAN = [
  { id: 'set-ext', seenDays: 3, questions: [] },
  { id: 'or-elim', seenDays: 5, questions: [] },
  { id: 'injective', seenNow: true, questions: [{ correct: true, days: 1 }] },
  { id: 'rel', seenDays: 8, questions: [{ correct: false, days: 6 }] },
  { id: 'inverse', seenDays: 1, questions: [{ correct: true, days: 1 }] },
  { id: 'antisymmetric', seenDays: 2, questions: [{ correct: true, days: 2 }] },
  { id: 'equiv', seenDays: 1, questions: [{ correct: true, days: 1 }] },
  { id: 'cardinal-mk', seenDays: 2, questions: [{ correct: true, days: 2 }] },
  { id: 'cardinal-le', seenDays: 1, questions: [{ correct: true, days: 1 }] },
  { id: 'int-as-quotient', seenDays: 4, questions: [{ correct: false, days: 4 }] },
  { id: 'quot-lift-well-defined', seenDays: 1, questions: [{ correct: true, days: 1 }] },
  { id: 'rat-quotient', seenDays: 10, questions: [{ correct: true, days: 10 }] },
  { id: 'rat-order', seenDays: 10, questions: [{ correct: true, days: 10 }] },
]

export function buildFixture(now = Date.now()) {
  const iso = (ms) => new Date(ms).toISOString()
  const cards = JSON.parse(fs.readFileSync(path.join(REPO, 'courses/set-theory/knowledge/data/cards.json'), 'utf8')).cards
  const cardById = new Map(cards.map((card) => [card.id, card]))
  const bank = loadQuestionBank(REPO, 'set-theory')

  const book = emptyBook('set-theory', now)
  for (const entry of PLAN) {
    const card = cardById.get(entry.id)
    if (card === undefined) throw new Error('missing fixture card ' + entry.id)
    const seenAt = entry.seenNow === true ? now : now - entry.seenDays * DAY
    if (upsertKnowledgeCard(book, card, seenAt) !== true) throw new Error('could not upsert ' + entry.id)
  }

  const history = []
  const usedQuestions = new Set()
  for (const entry of PLAN) {
    for (const want of entry.questions) {
      const candidate = bank.questions.find((question) => !usedQuestions.has(question.id)
        && matchNoteForQuestion(question, book.notes) === entry.id)
      if (candidate === undefined) continue
      usedQuestions.add(candidate.id)
      const answer = Number(candidate.answer)
      const wrongChoice = answer % 4
      const choice = want.correct === true ? answer - 1 : wrongChoice
      history.push({
        qid: candidate.id,
        choice,
        correct: want.correct === true,
        at: iso(now - want.days * DAY),
      })
    }
  }
  attachHistory(book, history, bank.byId, now)
  book.updatedAt = iso(now)

  const today = localDay(now)
  const searchCounts = {}
  for (const query of ['injective', '单射', '关系', '要点', 'zzzz']) {
    const needle = query.trim().toLowerCase()
    searchCounts[query] = book.notes.filter((note) => searchTextOf(note).includes(needle)).length
  }
  const expected = {
    notes: book.notes.length,
    chapters: [...new Set(book.notes.map((note) => (note.chapter || '未分章')))],
    today: book.notes.filter((note) => localDay(note.lastSeenAt) === today).map((note) => note.id),
    mistakes: book.notes.filter((note) => note.mistakes.length > 0).map((note) => note.id),
    review: reviewQueueOf(book.notes, now).map((item) => ({ id: item.id, kind: item.kind, reason: item.reason, title: item.title })),
    searchCounts,
    figureNote: book.notes.find((note) => Array.isArray(note.figures) && note.figures.length > 0)?.id || '',
  }
  return { now, book, history, expected }
}

export function writeFixture(dir, fixture) {
  fs.mkdirSync(path.join(dir, 'notes'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'quiz'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'notes', 'set-theory.json'), JSON.stringify(fixture.book, null, 2), 'utf8')
  fs.writeFileSync(path.join(dir, 'quiz', 'default.json'), JSON.stringify({ version: 1, history: fixture.history }), 'utf8')
  return dir
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fixture = buildFixture()
  const out = path.join(REPO, 'reports/2026-12-16-class-notes-next/fixture.json')
  fs.writeFileSync(out, JSON.stringify({ generatedAt: new Date(fixture.now).toISOString(), expected: fixture.expected, history: fixture.history, book: fixture.book }, null, 2), 'utf8')
  console.log('notes', fixture.expected.notes, 'chapters', fixture.expected.chapters.join(','))
  console.log('today', fixture.expected.today.join(','))
  console.log('mistakes', fixture.expected.mistakes.join(','))
  console.log('review', fixture.expected.review.map((r) => r.id + ':' + r.reason).join(' | '))
  console.log('searchCounts', JSON.stringify(fixture.expected.searchCounts))
  console.log('figureNote', fixture.expected.figureNote)
}
