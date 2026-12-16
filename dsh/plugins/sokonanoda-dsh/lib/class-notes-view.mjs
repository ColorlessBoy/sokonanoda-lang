/**
 * Read-only renderings of the class-notes ledger.
 *
 * `/sokonanoda-notes-view` serves this self-contained HTML page inside the
 * right-sidebar tab: it mirrors the Host's theme tokens (same origin), polls
 * the ledger's `updatedAt` once a second and reloads itself when a note or an
 * answered question changed. `/sokonanoda-notes.md` serves the same book as
 * Markdown for copy/export.
 *
 * Everything is escaped here: card text comes from the course repository, but
 * the ledger is user state and a future card could contain markup.
 */

const SYNC_MS = 1000
const SCROLL_KEY = 'sokonanoda-notes-scroll'
const UNGROUPED_CHAPTER = '未分章'
const THEME_TOKENS = [
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-bg-layer-2',
  '--dsw-alias-bg-module-platform',
  '--dsw-alias-label-primary',
  '--dsw-alias-label-secondary',
  '--dsw-alias-label-tertiary',
  '--dsw-alias-border-l1',
  '--dsw-alias-border-l2',
  '--dsw-alias-state-business-primary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-error-primary',
  '--dsw-alias-state-warn-primary',
  '--dsw-alias-markdown-code-block',
  '--dsw-alias-markdown-inline-code',
  '--dsw-alias-interactive-bg-hover',
]

/** HTML-escape one text node. */
export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** Escape and render the inline subset card text uses: `code` and **bold**. */
export function inlineHtml(value) {
  const escaped = escapeHtml(value)
  return escaped
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
}

function timeLabel(iso) {
  if (typeof iso !== 'string' || iso === '') return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  try {
    return date.toLocaleString('zh-CN', { hour12: false })
  } catch {
    return iso
  }
}

/**
 * Local calendar day (`YYYY-MM-DD`) of one Date or ISO timestamp; `''` when
 * unparsable. The nav's「今天更新」chip compares local days: an ISO stamp is
 * UTC, so slicing it would hide a note seen this morning in Asia/Shanghai.
 * Embedded into the page script with `toString()` — keep it self-contained.
 */
export function localDay(value) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (number) => String(number).padStart(2, '0')
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
}

/**
 * Scroll behavior that respects the viewer's reduced-motion preference. Pure
 * and embedded into the page script so the host tests exercise the same rule.
 */
export function scrollBehavior(reduceMotion) {
  return reduceMotion === true ? 'auto' : 'smooth'
}

/**
 * Parse the page's own URL state (`view / chapter / mistake / today / q`) out
 * of a query string. Unknown parameters (host-owned ones such as `layout` or
 * `remote`) are ignored here and preserved by the page when it rewrites the
 * URL. Embedded verbatim into the page script.
 */
export function parseNotesQuery(search) {
  const state = { view: 'notes', chapter: 'all', query: '', mistake: false, today: false }
  let raw = typeof search === 'string' ? search : ''
  if (raw.charAt(0) === '?') raw = raw.slice(1)
  if (raw === '') return state
  const parts = raw.split('&')
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]
    if (part === '') continue
    const equals = part.indexOf('=')
    let key = equals < 0 ? part : part.slice(0, equals)
    let value = equals < 0 ? '' : part.slice(equals + 1)
    try {
      key = decodeURIComponent(key)
      value = decodeURIComponent(value.replace(/\+/g, ' '))
    } catch (error) { continue }
    if (key === 'view') state.view = value === 'review' ? 'review' : 'notes'
    else if (key === 'chapter') state.chapter = value === '' ? 'all' : value
    else if (key === 'q') state.query = value.trim().toLowerCase()
    else if (key === 'mistake') state.mistake = value === '1' || value === 'true'
    else if (key === 'today') state.today = value === '1' || value === 'true'
  }
  return state
}

/**
 * Serialize the page's own filter state back into a canonical query string
 * (defaults omitted). The page keeps any other parameters it does not own.
 * Embedded verbatim into the page script.
 */
export function notesQueryString(state) {
  const value = state !== null && typeof state === 'object' ? state : {}
  const parts = []
  if (value.view === 'review') parts.push('view=review')
  const chapter = typeof value.chapter === 'string' && value.chapter !== '' && value.chapter !== 'all' ? value.chapter : ''
  if (chapter !== '') parts.push('chapter=' + encodeURIComponent(chapter))
  if (value.mistake === true) parts.push('mistake=1')
  if (value.today === true) parts.push('today=1')
  const query = typeof value.query === 'string' ? value.query.trim().toLowerCase() : ''
  if (query !== '') parts.push('q=' + encodeURIComponent(query))
  return parts.join('&')
}

/**
 * Most recent contact of one note in ms since epoch: `lastSeenAt` or any
 * answered question / mistake attempt, whichever is later; `0` when none is
 * parseable. The page shows this as「最近接触」instead of pretending
 * `lastSeenAt` alone is the review time (it is when the card was last shown).
 * Embedded verbatim into the page script.
 */
export function latestContactOf(note) {
  let best = 0
  const stamp = (value) => {
    if (typeof value !== 'string' || value === '') return 0
    const time = Date.parse(value)
    return Number.isFinite(time) ? time : 0
  }
  const source = note !== null && note !== undefined ? note : {}
  const seen = stamp(source.lastSeenAt)
  if (seen > best) best = seen
  const lists = [
    Array.isArray(source.questions) ? source.questions : [],
    Array.isArray(source.mistakes) ? source.mistakes : [],
  ]
  for (const list of lists) {
    for (const item of list) {
      const time = stamp(item !== null && item !== undefined ? item.at : '')
      if (time > best) best = time
    }
  }
  return best
}

/**
 * Distinct question ids whose latest answer is still wrong (未消错题): a
 * question listed in `mistakes` counts only while `questions` still carries
 * `correct: false` for it — a corrected question stays in mistake history but
 * stops being an open error. Embedded verbatim into the page script.
 */
export function unresolvedMistakesOf(note) {
  const source = note !== null && note !== undefined ? note : {}
  const questions = Array.isArray(source.questions) ? source.questions : []
  const mistakes = Array.isArray(source.mistakes) ? source.mistakes : []
  const latest = new Map()
  for (const question of questions) {
    if (question === null || question === undefined) continue
    const id = String(question.questionId || '')
    if (id !== '') latest.set(id, question.correct === true)
  }
  const unresolved = new Set()
  for (const mistake of mistakes) {
    if (mistake === null || mistake === undefined) continue
    const id = String(mistake.questionId || '')
    if (id !== '' && latest.get(id) === false) unresolved.add(id)
  }
  return unresolved.size
}

/**
 * The review queue (#160 P2, rule R1 — no schema change, fully derived):
 *   - unresolved mistakes first (`还错着 · N 道未消`), then notes not contacted
 *     for >= 3 days (`N 天没见`);
 *   - notes contacted today (local calendar day) never enter the queue;
 *   - order: unresolved mistakes desc, days desc, chapter rank, title; cap 12.
 * `now` is injectable so tests pin the day boundaries; `localDay` is defined in
 * the same module scope and the page script embeds both. Self-contained apart
 * from `localDay`/`latestContactOf`/`unresolvedMistakesOf`.
 */
export function reviewQueueOf(notes, now) {
  const list = Array.isArray(notes) ? notes : []
  const current = Number.isFinite(Number(now)) ? Number(now) : Date.now()
  const today = localDay(new Date(current))
  const queue = []
  const chapterOf = (note) => (typeof note.chapter === 'string' && note.chapter !== '' ? note.chapter : '未分章')
  function rank(chapter) {
    const match = /^(I{1,3}|IV)\.(\d+)$/.exec(String(chapter || ''))
    const roman = { I: 1, II: 2, III: 3, IV: 4 }
    return match === null ? 999 : (roman[match[1]] || 9) * 100 + Number(match[2])
  }
  for (const note of list) {
    if (note === null || note === undefined) continue
    const contact = latestContactOf(note)
    if (contact <= 0) continue
    if (localDay(new Date(contact)) === today) continue
    const days = Math.max(0, Math.floor((current - contact) / 86400000))
    const unresolved = unresolvedMistakesOf(note)
    let kind = ''
    let reason = ''
    if (unresolved > 0) {
      kind = 'mistake'
      reason = '还错着 · ' + unresolved + ' 道未消'
    } else if (days >= 3) {
      kind = 'stale'
      reason = days + ' 天没见'
    } else {
      continue
    }
    const id = String(note.id || '')
    queue.push({
      id,
      title: typeof note.title === 'string' && note.title !== '' ? note.title : id,
      chapter: chapterOf(note),
      kind,
      reason,
      unresolved,
      days,
      contact,
    })
  }
  queue.sort((left, right) => {
    const leftMistake = left.kind === 'mistake' ? 1 : 0
    const rightMistake = right.kind === 'mistake' ? 1 : 0
    if (leftMistake !== rightMistake) return rightMistake - leftMistake
    if (left.unresolved !== right.unresolved) return right.unresolved - left.unresolved
    if (left.days !== right.days) return right.days - left.days
    const leftRank = rank(left.chapter)
    const rightRank = rank(right.chapter)
    if (leftRank !== rightRank) return leftRank - rightRank
    return left.title.localeCompare(right.title)
  })
  return queue.slice(0, 12)
}

/**
 * The explicit searchable text of one note (#160 P3): title, one-liner, key
 * points, question stems + explanations, mistake stems + explanations. Nav
 * labels, section headings, counts and source lines are deliberately left out so
 * a search cannot hit chrome text. Lower-cased for the page's substring match.
 */
export function searchTextOf(note) {
  const source = note !== null && note !== undefined ? note : {}
  const parts = []
  const push = (value) => {
    if (typeof value === 'string' && value.trim() !== '') parts.push(value.trim())
  }
  push(source.title)
  push(source.oneLiner)
  if (Array.isArray(source.keyPoints)) for (const point of source.keyPoints) push(point)
  if (Array.isArray(source.questions)) {
    for (const question of source.questions) {
      if (question === null || question === undefined) continue
      push(question.prompt)
      push(question.why)
    }
  }
  if (Array.isArray(source.mistakes)) {
    for (const mistake of source.mistakes) {
      if (mistake === null || mistake === undefined) continue
      push(mistake.prompt)
      push(mistake.why)
    }
  }
  return parts.join(' ').toLowerCase()
}

/**
 * Non-overlapping `[start, end)` ranges of `query` inside `text`
 * (case-insensitive, whole-query substring). The page walks text nodes and
 * wraps exactly these ranges in `<mark class="cn-hl">`; the host tests pin the
 * ranges, and the source is embedded verbatim into the page script.
 */
export function highlightRanges(text, query) {
  const source = typeof text === 'string' ? text : ''
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : ''
  if (source === '' || needle === '') return []
  const haystack = source.toLowerCase()
  const ranges = []
  let from = 0
  while (from <= haystack.length - needle.length) {
    const at = haystack.indexOf(needle, from)
    if (at < 0) break
    ranges.push([at, at + needle.length])
    from = at + needle.length
  }
  return ranges
}

/**
 * Deterministic "nearest" suggestions for an empty search (#160 P3): shared
 * character bigrams between the query and each note's explicit search text
 * (bigram hit ratio; a one-character query falls back to a character match).
 * Sharing only a stray character is not a suggestion — a one-character typo
 * in a longer word still shares most bigrams, while a query with no shared
 * bigram returns nothing instead of picking notes by coincidence. Returns up
 * to `limit` (default 3) entries sorted by score desc, title asc. Pure;
 * embedded into the page script.
 */
export function nearestNotesOf(notes, query, limit) {
  const list = Array.isArray(notes) ? notes : []
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : ''
  if (needle === '') return []
  const bigramsOf = (text) => {
    const set = new Set()
    for (let index = 0; index < text.length - 1; index += 1) set.add(text.slice(index, index + 2))
    return set
  }
  const needleGrams = bigramsOf(needle)
  const single = needle.length === 1 ? needle : ''
  const scored = []
  for (const note of list) {
    if (note === null || note === undefined) continue
    const haystack = (typeof note.searchText === 'string'
      ? note.searchText
      : String(note.title || '') + ' ' + String(note.id || '')).toLowerCase()
    let score = 0
    if (single !== '') {
      score = haystack.indexOf(single) >= 0 ? 1 : 0
    } else {
      let hit = 0
      for (const gram of needleGrams) if (haystack.indexOf(gram) >= 0) hit += 1
      score = needleGrams.size > 0 ? hit / needleGrams.size : 0
    }
    if (score <= 0) continue
    scored.push({
      id: String(note.id || ''),
      title: String(note.title || note.id || ''),
      score: Math.round(score * 1000) / 1000,
    })
  }
  scored.sort((left, right) => right.score - left.score || left.title.localeCompare(right.title))
  const cap = Number.isFinite(Number(limit)) ? Math.max(1, Math.floor(Number(limit))) : 3
  return scored.slice(0, cap)
}

/**
 * The note fields the page's filter predicates read, derived from one ledger
 * note: the same values the rendered article carries in its `data-*`
 * attributes. Used by the Markdown export so「页面筛了、导出没筛」cannot happen.
 */
export function notesViewOf(note) {
  const source = note !== null && note !== undefined ? note : {}
  const mistakes = Array.isArray(source.mistakes) ? source.mistakes : []
  return {
    chapter: typeof source.chapter === 'string' && source.chapter !== '' ? source.chapter : UNGROUPED_CHAPTER,
    hasMistake: mistakes.length > 0,
    updated: localDay(typeof source.lastSeenAt === 'string' ? source.lastSeenAt : ''),
    searchText: searchTextOf(source),
  }
}

/**
 * Filter notes with the page's predicate for the Markdown export (#160 P4).
 * `filters` mirrors the URL state: `{chapter, query, mistake, today}`; `today`
 * is the local calendar day `YYYY-MM-DD` supplied by the caller.
 */
export function filterNotesForExport(notes, filters, today) {
  const list = Array.isArray(notes) ? notes : []
  const input = filters !== null && typeof filters === 'object' ? filters : {}
  const normalized = {
    chapter: typeof input.chapter === 'string' && input.chapter !== '' ? input.chapter : 'all',
    query: typeof input.query === 'string' ? input.query.trim().toLowerCase() : '',
    mistake: input.mistake === true,
    today: input.today === true,
  }
  return list.filter((note) => noteMatchesFilters(notesViewOf(note), normalized, today))
}

/**
 * Read-only health check of one ledger (#160 P4): structural problems the page
 * can only show as a degraded state. Never mutates or deletes history — it
 * returns human-readable warnings for a `console.warn` and fixture assertions.
 * `options.knownQuestionIds` (optional) enables the "not in the question bank"
 * check; `options.allowedFigureFiles` (optional) enables the whitelist check.
 */
export function notesHealthWarnings(book, options = {}) {
  const notes = Array.isArray(book?.notes) ? book.notes : []
  const input = options !== null && typeof options === 'object' ? options : {}
  const known = input.knownQuestionIds !== undefined && input.knownQuestionIds !== null
    ? new Set(Array.from(input.knownQuestionIds, (id) => String(id)))
    : null
  const allowedFigures = input.allowedFigureFiles !== undefined && input.allowedFigureFiles !== null
    ? new Set(Array.from(input.allowedFigureFiles, (name) => String(name)))
    : null
  const warnings = []
  const seenIds = new Set()
  for (const note of notes) {
    if (note === null || typeof note !== 'object') continue
    const id = String(note.id || '')
    if (id === '') warnings.push('note with empty id')
    else if (seenIds.has(id)) warnings.push('duplicate note id: ' + id)
    else seenIds.add(id)
    if (typeof note.chapter !== 'string' || note.chapter === '') warnings.push('note ' + (id || '?') + ': missing chapter (shown as 未分章)')
    const questions = Array.isArray(note.questions) ? note.questions : []
    const mistakes = Array.isArray(note.mistakes) ? note.mistakes : []
    const questionIds = new Set()
    for (const question of questions) {
      if (question === null || typeof question !== 'object') continue
      const qid = String(question.questionId || '')
      if (qid === '') { warnings.push('note ' + (id || '?') + ': question with empty questionId'); continue }
      questionIds.add(qid)
      if (known !== null && !known.has(qid)) warnings.push('note ' + (id || '?') + ': questionId not in bank: ' + qid)
    }
    for (const mistake of mistakes) {
      if (mistake === null || typeof mistake !== 'object') continue
      const qid = String(mistake.questionId || '')
      if (qid === '') { warnings.push('note ' + (id || '?') + ': mistake with empty questionId'); continue }
      if (known !== null && !known.has(qid) && !questionIds.has(qid)) warnings.push('note ' + (id || '?') + ': mistake questionId not in bank: ' + qid)
    }
    const figures = Array.isArray(note.figures) ? note.figures : []
    for (const figure of figures) {
      if (figure === null || typeof figure !== 'object') { warnings.push('note ' + (id || '?') + ': malformed figure'); continue }
      const src = typeof figure.src === 'string' ? figure.src : ''
      if (src === '') warnings.push('note ' + (id || '?') + ': figure missing src')
      else if (!/^\/?sokonanoda-notes-asset\?path=/.test(src)) warnings.push('note ' + (id || '?') + ': figure src outside the asset route: ' + src)
      else if (typeof figure.file !== 'string' || figure.file === '') warnings.push('note ' + (id || '?') + ': figure missing file name')
      else if (allowedFigures !== null && !allowedFigures.has(figure.file)) warnings.push('note ' + (id || '?') + ': figure not servable (not whitelisted): ' + figure.file)
    }
  }
  return warnings
}

/**
 * The nav's filter predicate, used by the page script (embedded verbatim) and
 * by the host tests. `noteView` mirrors the rendered `data-*` attributes of one
 * article (`searchText` = the explicit `data-search` text; `text` is only a
 * fallback for callers that do not pass it); `filters` is
 * `{chapter, query, mistake, today}` with the query already trimmed/lower-cased.
 * Keep it self-contained: no imports, no closure.
 */
export function noteMatchesFilters(noteView, filters, today) {
  if (filters.chapter !== 'all' && noteView.chapter !== filters.chapter) return false
  if (filters.mistake && noteView.hasMistake !== true) return false
  if (filters.today && noteView.updated !== today) return false
  const query = typeof filters.query === 'string' ? filters.query : ''
  if (query !== '') {
    const haystack = typeof noteView.searchText === 'string'
      ? noteView.searchText
      : (typeof noteView.text === 'string' ? noteView.text.toLowerCase() : '')
    if (haystack.indexOf(query) < 0) return false
  }
  return true
}

function answerLine(question) {
  const answer = question.answer !== '' ? `答案 ${question.answer}` : ''
  const chosen = question.chosen !== '' ? `你选 ${question.chosen}` : ''
  return [answer, chosen].filter((part) => part !== '').join(' · ')
}

function questionItem(question) {
  const mark = question.correct === true ? '✓' : '×'
  const state = question.correct === true ? 'correct' : 'wrong'
  const line = answerLine(question)
  return [
    `<li class="cn-q" data-state="${state}">`,
    `<span class="cn-mark" aria-hidden="true">${mark}</span>`,
    '<div class="cn-q-body">',
    `<p class="cn-q-prompt">${inlineHtml(question.prompt)}</p>`,
    line !== '' ? `<p class="cn-q-answer">${escapeHtml(line)}</p>` : '',
    question.why !== '' ? `<p class="cn-q-why">${inlineHtml(question.why)}</p>` : '',
    '</div>',
    '</li>',
  ].join('')
}

function figureBlock(figure) {
  const src = typeof figure?.src === 'string' ? figure.src : ''
  const title = typeof figure.title === 'string' ? figure.title : ''
  const alt = typeof figure.alt === 'string' && figure.alt !== '' ? figure.alt : title
  /* Missing source: a visible「图解缺失」placeholder instead of a broken image
   * (#160 P4). Runtime load errors are swapped by the page script. */
  if (src === '') {
    return `<div class="cn-figure-missing" data-figure-missing="1">图解缺失${alt !== '' ? `：${escapeHtml(alt)}` : ''}</div>`
  }
  const width = Number(figure.width)
  const height = Number(figure.height)
  const size = Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0
    ? ` width="${Math.round(width)}" height="${Math.round(height)}"`
    : ''
  return [
    '<figure class="cn-figure" data-figure-state="ok">',
    `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${size} loading="lazy" decoding="async">`,
    title !== '' ? `<figcaption>${inlineHtml(title)}</figcaption>` : '',
    '</figure>',
  ].join('')
}

function noteBlock(note, index) {
  /* `groupNotes` files a missing chapter under 未分章; the article must expose
   * the same value or that chapter's chip would filter every note away. */
  const chapterName = typeof note.chapter === 'string' && note.chapter !== '' ? note.chapter : UNGROUPED_CHAPTER
  const chapter = typeof note.chapter === 'string' && note.chapter !== ''
    ? `<span class="cn-chapter">${escapeHtml(note.chapter)}</span>` : ''
  const points = Array.isArray(note.keyPoints) ? note.keyPoints : []
  const figures = Array.isArray(note.figures) ? note.figures : []
  const questions = Array.isArray(note.questions) ? note.questions : []
  const mistakes = Array.isArray(note.mistakes) ? note.mistakes : []
  const sources = Array.isArray(note.sources) ? note.sources : []
  const correctCount = questions.filter((question) => question.correct === true).length
  /* A corrected question stays in 易错, so the tally follows the mistake list,
   * not the latest score of each question. */
  const wrongCount = mistakes.length
  const lastSeen = typeof note.lastSeenAt === 'string' ? note.lastSeenAt : ''
  const updatedDay = localDay(lastSeen)
  /* 「最近接触」= max(lastSeenAt, 最近作答 at, 最近错题 at) — the review clock, not
   * only when the card was last shown. `data-updated` keeps lastSeenAt so
   * 「今天更新」still means「a card seen today」. */
  const lastContact = latestContactOf(note)
  const contactText = lastContact > 0 ? timeLabel(new Date(lastContact).toISOString()) : timeLabel(lastSeen)
  return [
    `<article class="cn-note" id="note-${escapeHtml(note.id)}" data-note-index="${index}" data-chapter="${escapeHtml(chapterName)}" data-has-mistake="${wrongCount > 0 ? '1' : '0'}" data-updated="${escapeHtml(updatedDay)}" data-search="${escapeHtml(searchTextOf(note))}">`,
    '<header class="cn-note-head">',
    chapter,
    `<h2>${inlineHtml(note.title || note.id)}</h2>`,
    `<button type="button" class="cn-copy" data-copy-note="${escapeHtml(note.id)}" aria-label="复制这条笔记的 Markdown">复制</button>`,
    '</header>',
    contactText !== ''
      ? `<p class="cn-note-meta">最近接触 ${escapeHtml(contactText)}${wrongCount > 0 ? ` · <span class="cn-bad">${wrongCount} 道进易错</span>` : ''}</p>`
      : (wrongCount > 0 ? `<p class="cn-note-meta"><span class="cn-bad">${wrongCount} 道进易错</span></p>` : ''),
    note.oneLiner !== '' ? `<p class="cn-lead">${inlineHtml(note.oneLiner)}</p>` : '',
    points.length > 0
      ? `<section class="cn-section"><h3>要点</h3><ul class="cn-points">${points.map((point) => `<li>${inlineHtml(point)}</li>`).join('')}</ul></section>`
      : '',
    figures.length > 0
      ? `<section class="cn-section"><h3>图解</h3>${figures.map(figureBlock).join('')}</section>`
      : '',
    questions.length > 0
      ? `<section class="cn-section"><h3>做过的题 <span class="cn-tally"><b class="cn-ok">${correctCount}</b> 对 · <b class="cn-bad">${wrongCount}</b> 错</span></h3><ul class="cn-questions">${questions.map(questionItem).join('')}</ul></section>`
      : '',
    mistakes.length > 0
      ? `<section class="cn-section cn-mistakes"><h3>易错</h3><ul class="cn-mistake-list">${mistakes.map((mistake) => `<li><span class="cn-q-prompt">${inlineHtml(mistake.prompt)}</span>${mistake.why !== '' ? `<span class="cn-q-why">${inlineHtml(mistake.why)}</span>` : ''}</li>`).join('')}</ul></section>`
      : '',
    sources.length > 0
      ? `<footer class="cn-sources">出处：${sources.map((source) => escapeHtml(source.label)).join('；')}</footer>`
      : '',
    '</article>',
  ].join('')
}

/** Chapter ordering: I.1 < I.2 < ... < II.1 < III.1. */
function chapterRank(chapter) {
  const match = /^(I{1,3}|IV)\.(\d+)$/.exec(String(chapter || ''))
  const roman = { I: 1, II: 2, III: 3, IV: 4 }
  if (match === null) return [9, 99]
  return [roman[match[1]] || 9, Number(match[2])]
}

function chapterCounts(notes) {
  let questions = 0
  let mistakes = 0
  for (const note of notes) {
    if (Array.isArray(note.questions)) questions += note.questions.length
    if (Array.isArray(note.mistakes)) mistakes += note.mistakes.length
  }
  return { questions, mistakes }
}

/** Group the ledger by chapter, sorted, with per-chapter tallies. */
function groupNotes(notes) {
  const byChapter = new Map()
  for (const note of notes) {
    const chapter = typeof note.chapter === 'string' && note.chapter !== '' ? note.chapter : UNGROUPED_CHAPTER
    if (!byChapter.has(chapter)) byChapter.set(chapter, [])
    byChapter.get(chapter).push(note)
  }
  return Array.from(byChapter.entries())
    .sort((left, right) => {
      const a = chapterRank(left[0])
      const b = chapterRank(right[0])
      return a[0] - b[0] || a[1] - b[1] || left[0].localeCompare(right[0])
    })
    .map(([chapter, items]) => ({ chapter, notes: items, ...chapterCounts(items) }))
}

function chapterGroupHtml(group) {
  const stats = `${group.notes.length} 个知识点 · ${group.questions} 题${group.mistakes > 0 ? ` · <b class="cn-bad">${group.mistakes} 错</b>` : ''}`
  return [
    `<section class="cn-chapter-group" id="cn-chapter-${escapeHtml(group.chapter)}" data-chapter="${escapeHtml(group.chapter)}">`,
    `<button type="button" class="cn-chapter-head" aria-expanded="true" data-chapter-toggle="${escapeHtml(group.chapter)}">`,
    `<span class="cn-chapter-code">${escapeHtml(group.chapter)}</span>`,
    `<span class="cn-chapter-stats">${stats} <span class="cn-chapter-visible" data-visible-count></span></span>`,
    '<span class="cn-chapter-chevron" aria-hidden="true">▾</span>',
    '</button>',
    `<div class="cn-chapter-body">${group.notes.map(noteBlock).join('')}</div>`,
    '</section>',
  ].join('')
}

function tocHtml(groups) {
  const items = groups.map((group) => [
    `<li class="cn-toc-chapter" data-toc-chapter="${escapeHtml(group.chapter)}">`,
    `<a href="#cn-chapter-${escapeHtml(group.chapter)}">${escapeHtml(group.chapter)} <span class="cn-toc-count">${group.notes.length}</span></a>`,
    '<ol>',
    group.notes.map((note) => `<li data-toc-chapter="${escapeHtml(group.chapter)}"><a href="#note-${escapeHtml(note.id)}">${inlineHtml(note.title || note.id)}</a></li>`).join(''),
    '</ol></li>',
  ].join(''))
  return [
    '<aside class="cn-toc" id="cn-toc" hidden aria-label="笔记目录">',
    '<div class="cn-toc-head"><span>目录</span><button type="button" class="cn-toc-close" id="cn-toc-close" aria-label="关闭目录">×</button></div>',
    `<ol class="cn-toc-list">${items.join('')}</ol>`,
    '</aside>',
  ].join('')
}

/** One review-queue row: title, chapter badge, reason, latest contact. */
function reviewItemHtml(item) {
  return [
    `<li class="cn-review-item" data-review-note="${escapeHtml(item.id)}" data-review-kind="${escapeHtml(item.kind)}">`,
    `<a class="cn-review-link" href="#note-${escapeHtml(item.id)}">`,
    `<span class="cn-review-title">${inlineHtml(item.title)}</span>`,
    item.chapter !== '' ? `<span class="cn-chapter">${escapeHtml(item.chapter)}</span>` : '',
    `<span class="cn-review-reason cn-${item.kind === 'mistake' ? 'bad' : 'warn'}">${escapeHtml(item.reason)}</span>`,
    `<span class="cn-review-meta">最近接触 ${escapeHtml(timeLabel(new Date(item.contact).toISOString()))}</span>`,
    '</a>',
    '</li>',
  ].join('')
}

/**
 * The 复习 tab's body (#160 P2): the derived review queue + the rule sentence.
 * Rendered from `reviewQueueOf` at page render time; the poller reloads the
 * page whenever the ledger changes, so the queue is recomputed on every write.
 */
function reviewHtml(queue) {
  const items = Array.isArray(queue) ? queue : []
  const head = [
    '<section class="cn-review" id="cn-review-view" hidden aria-label="今天该复习">',
    '<div class="cn-review-head">',
    `<h2>今天该复习 <b id="cn-review-count">${items.length}</b> 条</h2>`,
    '<p class="cn-review-rule">规则：还错着的题优先（未消错题）；≥3 天没见的笔记；今天已接触过的不排队；最多 12 条。点条目回到对应笔记。</p>',
    '</div>',
  ].join('')
  if (items.length === 0) {
    return head + '<div class="cn-empty cn-review-empty"><h2>今天没有要复习的</h2><p>今天接触过的笔记先不排队；有新错题或 3 天没见的笔记会自动出现在这里。</p></div></section>'
  }
  return head + `<ol class="cn-review-list">${items.map(reviewItemHtml).join('')}</ol></section>`
}

/** Sticky current-note title bar + prev/next buttons (full layout, wide only). */
function stickyTitleHtml() {
  return [
    '<div class="cn-sticky-title" id="cn-sticky-title" aria-hidden="true">',
    '<span class="cn-chapter" data-sticky-chapter></span>',
    '<span class="cn-sticky-text" data-sticky-title></span>',
    '<span class="cn-sticky-actions">',
    '<button type="button" class="cn-step" data-step="-1" aria-label="上一条">↑ 上一条</button>',
    '<button type="button" class="cn-step" data-step="1" aria-label="下一条">下一条 ↓</button>',
    '</span>',
    '</div>',
  ].join('')
}

function navHtml(groups, reviewCount) {
  const reviewTotal = Number.isFinite(Number(reviewCount)) ? Number(reviewCount) : 0
  const totalNotes = groups.reduce((sum, group) => sum + group.notes.length, 0)
  const chips = groups.map((group) => `<button type="button" class="cn-chip" data-chapter="${escapeHtml(group.chapter)}" aria-pressed="false">${escapeHtml(group.chapter)} <b>${group.notes.length}</b></button>`).join('')
  return [
    '<nav class="cn-nav" id="cn-nav" aria-label="笔记导航">',
    '<div class="cn-nav-row cn-viewrow">',
    '<div class="cn-tabs" role="tablist" aria-label="笔记视图">',
    '<button type="button" class="cn-tab is-active" role="tab" id="cn-tab-notes" data-view-tab="notes" aria-selected="true">笔记</button>',
    `<button type="button" class="cn-tab" role="tab" id="cn-tab-review" data-view-tab="review" aria-selected="false">复习 <b>${reviewTotal}</b></button>`,
    '</div>',
    '<div class="cn-view-actions">',
    '<span class="cn-filter-count" id="cn-filter-count" aria-live="polite"></span>',
    `<a class="cn-export" id="cn-export-current" href="sokonanoda-notes.md?download=1" download>导出当前（${totalNotes} 条）</a>`,
    `<a class="cn-export" id="cn-export-all" href="sokonanoda-notes.md?download=1" download>导出全部（${totalNotes} 条）</a>`,
    '<button type="button" class="cn-print" id="cn-print-btn" aria-label="打印当前筛选结果">打印</button>',
    '</div>',
    '</div>',
    '<div class="cn-nav-row cn-chapters" role="group" aria-label="按章节筛选">',
    `<button type="button" class="cn-chip is-active" data-chapter="all" aria-pressed="true">全部 <b>${totalNotes}</b></button>`,
    chips,
    '</div>',
    '<div class="cn-nav-row cn-tools">',
    '<input id="cn-search" class="cn-search" type="search" placeholder="搜索知识点 / 要点 / 题目" aria-label="搜索笔记">',
    '<button type="button" class="cn-toggle" data-toggle="mistake" aria-pressed="false">只看有错题</button>',
    '<button type="button" class="cn-toggle" data-toggle="today" aria-pressed="false">今天更新</button>',
    '<button type="button" class="cn-toc-btn" id="cn-toc-btn" aria-expanded="false">目录</button>',
    '</div>',
    '</nav>',
  ].join('')
}

/** The page shell: mirror theme tokens, then poll the ledger's updatedAt. */
function pageScript(updatedAt) {
  return `<script>
(function () {
  var TOKENS = ${JSON.stringify(THEME_TOKENS)};
  var STAMP = ${JSON.stringify(updatedAt)};
  var SYNC_MS = ${SYNC_MS};
  var SCROLL_KEY = ${JSON.stringify(SCROLL_KEY)};
  /* These two helpers live in the module and are embedded verbatim, so the
   * host tests exercise exactly the predicate this page runs. */
  var localDay = ${localDay.toString()};
  var noteMatchesFilters = ${noteMatchesFilters.toString()};
  var highlightRanges = ${highlightRanges.toString()};
  var nearestNotesOf = ${nearestNotesOf.toString()};
  var scrollBehavior = ${scrollBehavior.toString()};
  var parseNotesQuery = ${parseNotesQuery.toString()};
  var notesQueryString = ${notesQueryString.toString()};
  function reducedMotion() {
    try {
      return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (error) { return false; }
  }
  function syncNavHeight() {
    try {
      var nav = document.getElementById('cn-nav');
      if (nav) document.documentElement.style.setProperty('--cn-nav-h', String(nav.offsetHeight || 0) + 'px');
    } catch (error) { /* layout not measurable */ }
  }
  function syncTheme() {
    var dark = null;
    try {
      var body = window.parent && window.parent !== window ? window.parent.document.body : null;
      if (body) {
        dark = body.hasAttribute('data-ds-dark-theme');
        var style = window.parent.getComputedStyle(body);
        for (var i = 0; i < TOKENS.length; i += 1) {
          var value = style.getPropertyValue(TOKENS[i]);
          if (value && value.trim() !== '') document.documentElement.style.setProperty(TOKENS[i], value.trim());
        }
        /* Custom properties keep their raw var(...) text; copy the resolved
         * family so the frame uses the same sans-serif face as the app. */
        if (style.fontFamily) document.documentElement.style.setProperty('--cn-font', style.fontFamily);
        if (style.fontSize) document.documentElement.style.setProperty('--cn-font-size', style.fontSize);
      }
    } catch (error) { /* standalone view: fall back to the OS preference */ }
    if (dark === null && typeof window.matchMedia === 'function') {
      dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  }
  function restoreScroll() {
    try {
      var value = Number(window.sessionStorage.getItem(SCROLL_KEY) || 0);
      if (Number.isFinite(value) && value > 0) {
        window.sessionStorage.removeItem(SCROLL_KEY);
        window.scrollTo(0, value);
      }
    } catch (error) { /* storage unavailable */ }
  }
  function setSync(text, ok) {
    var node = document.querySelector('[data-sync-state]');
    if (!node) return;
    node.textContent = text;
    node.dataset.state = ok ? 'ok' : 'offline';
  }
  var busy = false;
  function tick() {
    if (busy || typeof window.fetch !== 'function') return;
    busy = true;
    window.fetch('sokonanoda-notes?meta=1', { cache: 'no-store' })
      .then(function (response) { return response.ok ? response.json() : null })
      .then(function (meta) {
        if (meta && meta.ok === true && meta.updatedAt && meta.updatedAt !== STAMP) {
          try { window.sessionStorage.setItem(SCROLL_KEY, String(window.scrollY || 0)); } catch (error) { /* ignore */ }
          window.location.reload();
          return;
        }
        setSync('实时同步', true);
      })
      .catch(function () { setSync('同步暂不可用', false); })
      .then(function () { busy = false; });
  }
  syncTheme();
  /* 图解运行时降级：坏图 / 404 ⇒ 「图解加载失败」占位（不出现裂图）。 */
  function markFigureBroken(img) {
    try {
      var figure = img.closest ? img.closest('.cn-figure') : null;
      if (!figure) return;
      figure.setAttribute('data-figure-state', 'error');
      var placeholder = document.createElement('div');
      placeholder.className = 'cn-figure-missing';
      placeholder.setAttribute('data-figure-error', '1');
      var alt = img.getAttribute('alt') || '';
      placeholder.textContent = '图解加载失败' + (alt !== '' ? '：' + alt : '');
      if (img.parentNode) img.parentNode.replaceChild(placeholder, img);
    } catch (error) { /* graceful degradation only */ }
  }
  (function () {
    var images = document.querySelectorAll('.cn-figure img');
    for (var index = 0; index < images.length; index += 1) {
      (function (img) {
        img.addEventListener('error', function () { markFigureBroken(img); });
        if (img.complete === true && img.naturalWidth === 0) markFigureBroken(img);
      })(images[index]);
    }
  })();
  try {
    var observer = new window.MutationObserver(syncTheme);
    if (window.parent && window.parent !== window) {
      observer.observe(window.parent.document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme', 'class', 'style'] });
    }
  } catch (error) { /* parent is not observable (standalone) */ }
  window.setInterval(tick, SYNC_MS);
  window.setInterval(syncTheme, 5000);
  /* 章节筛选 / 搜索 / 只看错题 / 今天更新 / 目录 / 折叠 / 回到顶部。 */
  (function () {
    var nav = document.getElementById('cn-nav');
    if (!nav) return;
    var groups = Array.prototype.slice.call(document.querySelectorAll('.cn-chapter-group'));
    var notes = Array.prototype.slice.call(document.querySelectorAll('.cn-note'));
    var chips = Array.prototype.slice.call(document.querySelectorAll('.cn-chip'));
    var toggles = Array.prototype.slice.call(document.querySelectorAll('.cn-toggle'));
    var tocLinks = Array.prototype.slice.call(document.querySelectorAll('.cn-toc a'));
    var tocItems = Array.prototype.slice.call(document.querySelectorAll('.cn-toc li[data-toc-chapter]'));
    var search = document.getElementById('cn-search');
    var countEl = document.getElementById('cn-filter-count');
    var toc = document.getElementById('cn-toc');
    var tocBtn = document.getElementById('cn-toc-btn');
    var tocClose = document.getElementById('cn-toc-close');
    var topBtn = document.getElementById('cn-top');
    var viewTabs = Array.prototype.slice.call(document.querySelectorAll('[data-view-tab]'));
    var reviewView = document.getElementById('cn-review-view');
    /* URL 状态：view / chapter / mistake / today / q（宿主参数 layout / remote 原样保留）。 */
    var state = parseNotesQuery(window.location.search);
    var today = localDay(new Date());
    var knownChapters = chips.map(function (chip) { return chip.getAttribute('data-chapter') || 'all'; });
    if (state.chapter !== 'all' && knownChapters.indexOf(state.chapter) < 0) state.chapter = 'all';

    function writeUrl() {
      try {
        var managed = ['view', 'chapter', 'mistake', 'today', 'q'];
        var raw = String(window.location.search || '').replace(/^\\?/, '');
        var kept = raw === '' ? [] : raw.split('&').filter(function (part) {
          if (part === '') return false;
          var key = part.split('=')[0];
          try { key = decodeURIComponent(key); } catch (error) { return true; }
          return managed.indexOf(key) < 0;
        });
        var own = notesQueryString(state);
        var next = kept.join('&') + (own !== '' ? (kept.length > 0 ? '&' : '') + own : '');
        var url = window.location.pathname + (next !== '' ? '?' + next : '') + window.location.hash;
        if (window.history && typeof window.history.replaceState === 'function') window.history.replaceState(null, '', url);
      } catch (error) { /* URL rewriting is an enhancement */ }
    }

    chips.forEach(function (chip) {
      var active = (chip.getAttribute('data-chapter') || 'all') === state.chapter;
      chip.classList.toggle('is-active', active);
      chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    toggles.forEach(function (button) {
      var key = button.getAttribute('data-toggle');
      var active = state[key] === true;
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
      button.classList.toggle('is-active', active);
    });
    if (search) search.value = state.query;

    function noteViewOf(note) {
      return {
        chapter: note.getAttribute('data-chapter') || '',
        hasMistake: note.getAttribute('data-has-mistake') === '1',
        updated: note.getAttribute('data-updated') || '',
        searchText: note.getAttribute('data-search') || '',
      };
    }

    function visibleByFilters(note) {
      return noteMatchesFilters(noteViewOf(note), state, today);
    }

    var stickyTitle = document.getElementById('cn-sticky-title');
    var currentNoteId = '';
    var pendingTargetId = '';
    var pendingTimer = null;
    var noteMdMap = {};
    try {
      var mdNode = document.getElementById('cn-note-md');
      if (mdNode) noteMdMap = JSON.parse(mdNode.textContent || '{}') || {};
    } catch (error) { noteMdMap = {}; }

    /* 导出链接跟当前筛选走：导出当前 = 页面所见（Markdown 路由用同一份过滤）。 */
    function refreshExportLinks(shown) {
      var currentLink = document.getElementById('cn-export-current');
      if (!currentLink) return;
      var own = notesQueryString({ view: 'notes', chapter: state.chapter, query: state.query, mistake: state.mistake, today: state.today });
      currentLink.href = 'sokonanoda-notes.md?' + (own === '' ? '' : own + '&') + 'download=1';
      currentLink.textContent = '导出当前（' + shown + ' 条）';
    }

    function copyText(text) {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        return navigator.clipboard.writeText(text);
      }
      return Promise.reject(new Error('clipboard unavailable'));
    }

    Array.prototype.slice.call(document.querySelectorAll('[data-copy-note]')).forEach(function (button) {
      button.addEventListener('click', function () {
        var id = button.getAttribute('data-copy-note') || '';
        var text = typeof noteMdMap[id] === 'string' ? noteMdMap[id] : '';
        if (text === '') return;
        function done(ok) {
          button.textContent = ok ? '已复制' : '复制失败';
          button.classList.toggle('is-done', ok);
          window.setTimeout(function () { button.textContent = '复制'; button.classList.remove('is-done'); }, 1200);
        }
        copyText(text).then(function () { done(true); }).catch(function () {
          try {
            var area = document.createElement('textarea');
            area.value = text;
            area.setAttribute('readonly', '');
            area.style.position = 'fixed';
            area.style.opacity = '0';
            document.body.appendChild(area);
            if (typeof area.select === 'function') area.select();
            var ok = typeof document.execCommand === 'function' && document.execCommand('copy');
            document.body.removeChild(area);
            done(ok === true);
          } catch (error) { done(false); }
        });
      });
    });
    var printButton = document.getElementById('cn-print-btn');
    if (printButton) {
      printButton.addEventListener('click', function () { try { window.print(); } catch (error) { /* print unavailable */ } });
    }

    function clearHighlights() {
      var marks = document.querySelectorAll('.cn-note mark.cn-hl');
      for (var index = 0; index < marks.length; index += 1) {
        var mark = marks[index];
        var parent = mark.parentNode;
        if (!parent) continue;
        parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
        if (parent.normalize) parent.normalize();
      }
    }

    /* Wrap every case-insensitive hit of the query in <mark class="cn-hl">
     * inside the visible notes (text nodes only; never script/style/mark). */
    function applyHighlights() {
      clearHighlights();
      if (state.query === '' || state.view !== 'notes' || typeof document.createTreeWalker !== 'function') return;
      notes.forEach(function (note) {
        if (note.hidden || (note.closest && note.closest('[hidden]'))) return;
        var walker = document.createTreeWalker(note, NodeFilter.SHOW_TEXT, null);
        var textNodes = [];
        var node = walker.nextNode();
        while (node) {
          var parent = node.parentNode;
          var parentTag = parent && parent.nodeName ? String(parent.nodeName).toLowerCase() : '';
          if (parentTag !== 'script' && parentTag !== 'style' && parentTag !== 'mark') textNodes.push(node);
          node = walker.nextNode();
        }
        textNodes.forEach(function (textNode) {
          var text = textNode.nodeValue || '';
          var ranges = highlightRanges(text, state.query);
          if (ranges.length === 0) return;
          var fragment = document.createDocumentFragment();
          var cursor = 0;
          ranges.forEach(function (range) {
            if (range[0] > cursor) fragment.appendChild(document.createTextNode(text.slice(cursor, range[0])));
            var mark = document.createElement('mark');
            mark.className = 'cn-hl';
            mark.textContent = text.slice(range[0], range[1]);
            fragment.appendChild(mark);
            cursor = range[1];
          });
          if (cursor < text.length) fragment.appendChild(document.createTextNode(text.slice(cursor)));
          if (textNode.parentNode) textNode.parentNode.replaceChild(fragment, textNode);
        });
      });
    }

    /* Empty search result: say 0 hits and offer the nearest notes (clicking
     * one clears the filters and jumps to it). Built with DOM APIs only. */
    function refreshNoResult(shown) {
      var box = document.getElementById('cn-no-result');
      if (!box) return;
      var show = state.view === 'notes' && state.query !== '' && shown === 0;
      box.hidden = !show;
      while (box.firstChild) box.removeChild(box.firstChild);
      if (!show) return;
      var line = document.createElement('p');
      line.className = 'cn-no-result-line';
      line.textContent = '没有匹配「' + state.query + '」的笔记（0 条）。';
      box.appendChild(line);
      var candidates = notes.map(function (note) {
        var heading = note.querySelector('.cn-note-head h2');
        return {
          id: note.id.indexOf('note-') === 0 ? note.id.slice(5) : note.id,
          title: heading ? String(heading.textContent || '') : '',
          searchText: note.getAttribute('data-search') || '',
        };
      });
      var nearest = nearestNotesOf(candidates, state.query, 3);
      if (nearest.length === 0) return;
      var hint = document.createElement('p');
      hint.className = 'cn-no-result-hint';
      hint.appendChild(document.createTextNode('最接近：'));
      nearest.forEach(function (item, index) {
        if (index > 0) hint.appendChild(document.createTextNode('、'));
        var link = document.createElement('a');
        link.href = '#note-' + item.id;
        link.className = 'cn-nearest-link';
        link.setAttribute('data-nearest-note', item.id);
        link.textContent = item.title || item.id;
        link.addEventListener('click', function (event) {
          event.preventDefault();
          openNote(item.id);
        });
        hint.appendChild(link);
      });
      box.appendChild(hint);
    }

    /* Chapter chips carry live counts: with the other filters applied, each
     * chip shows how many notes its chapter would contribute. */
    function refreshChipCounts() {
      var other = { chapter: 'all', query: state.query, mistake: state.mistake, today: state.today };
      var perChapter = {};
      var total = 0;
      notes.forEach(function (note) {
        if (!noteMatchesFilters(noteViewOf(note), other, today)) return;
        total += 1;
        var chapter = note.getAttribute('data-chapter') || '未分章';
        perChapter[chapter] = (perChapter[chapter] || 0) + 1;
      });
      chips.forEach(function (chip) {
        var chapter = chip.getAttribute('data-chapter') || 'all';
        var badge = chip.querySelector('b');
        if (badge) badge.textContent = String(chapter === 'all' ? total : (perChapter[chapter] || 0));
      });
    }

    function applyFilters() {
      var inReview = state.view === 'review';
      var shown = 0;
      notes.forEach(function (note) {
        var visible = visibleByFilters(note);
        if (visible) shown += 1;
        note.hidden = !visible;
      });
      groups.forEach(function (group) {
        var all = group.querySelectorAll('.cn-note').length;
        var visible = group.querySelectorAll('.cn-note:not([hidden])').length;
        group.hidden = inReview || visible === 0;
        var badge = group.querySelector('[data-visible-count]');
        if (badge) badge.textContent = visible === all ? '' : ' · 显示 ' + visible;
      });
      tocItems.forEach(function (item) {
        var chapter = item.getAttribute('data-toc-chapter');
        item.hidden = state.chapter !== 'all' && chapter !== state.chapter;
      });
      if (reviewView) reviewView.hidden = !inReview;
      document.body.dataset.view = inReview ? 'review' : 'notes';
      viewTabs.forEach(function (tab) {
        var active = tab.getAttribute('data-view-tab') === state.view;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      refreshChipCounts();
      refreshNoResult(shown);
      applyHighlights();
      /* Nav rows wrap/hide with the view (review hides chapters/tools): keep
       * --cn-nav-h synchronously current so anchor scroll-margins are right. */
      syncNavHeight();
      if (countEl) {
        if (inReview || shown === notes.length) countEl.textContent = '';
        else if (state.query !== '') countEl.textContent = '命中 ' + shown + ' 条';
        else countEl.textContent = '显示 ' + shown + ' / ' + notes.length;
      }
      refreshExportLinks(shown);
      /* Keep the sticky title on a visible note; fall back to the first one. */
      if (state.view === 'notes') {
        var current = currentNoteId !== '' ? document.getElementById(currentNoteId) : null;
        if (current === null || current.hidden === true || (current.closest && current.closest('[hidden]'))) {
          var fallback = visibleNotes()[0] || null;
          setCurrentNote(fallback);
        }
      }
    }

    function visibleNotes() {
      return notes.filter(function (note) { return note.hidden !== true; });
    }

    function updateSticky(note) {
      if (!stickyTitle) return;
      /* No visible note (0-hit search) ⇒ no empty title bar floating around. */
      stickyTitle.hidden = note === null || note === undefined;
      var heading = note ? note.querySelector('.cn-note-head h2') : null;
      var chapter = note ? (note.getAttribute('data-chapter') || '') : '';
      var chapterEl = stickyTitle.querySelector('[data-sticky-chapter]');
      var titleEl = stickyTitle.querySelector('[data-sticky-title]');
      if (chapterEl) { chapterEl.textContent = chapter; chapterEl.hidden = chapter === ''; }
      if (titleEl) titleEl.textContent = heading ? String(heading.textContent || '') : '';
    }

    function setCurrentNote(note) {
      currentNoteId = note ? note.id : '';
      updateSticky(note);
    }

    function noteLine() {
      return (nav ? nav.offsetHeight || 0 : 0) + 56;
    }

    /* 阅读位置对应的当前条目 = sticky 标题线下最后一条可见笔记；滚动或筛选
     * 后重算（确定性 scroll-spy，平滑滚动经过中间条目时不会把当前条目带偏）。
     * 程序跳转时先「按住」目标，等它到达标题线再交给 scroll-spy。 */
    function refreshCurrentByScroll() {
      if (state.view !== 'notes') return;
      var list = visibleNotes();
      if (list.length === 0) { setCurrentNote(null); return; }
      var line = noteLine();
      if (pendingTargetId !== '') {
        var held = document.getElementById(pendingTargetId);
        if (held !== null && held.hidden !== true) {
          var heldTop = held.getBoundingClientRect ? held.getBoundingClientRect().top : 0;
          if (Math.abs(heldTop - line) > 28) { setCurrentNote(held); return; }
        }
        pendingTargetId = '';
      }
      var picked = list[0];
      for (var at = 0; at < list.length; at += 1) {
        var top = list[at].getBoundingClientRect ? list[at].getBoundingClientRect().top : 0;
        if (top <= line + 28 && top >= line - 72) { picked = list[at]; break; }
        if (top <= line + 28) picked = list[at]; else break;
      }
      setCurrentNote(picked);
      if (currentNoteId !== '') {
        for (var linkAt = 0; linkAt < tocLinks.length; linkAt += 1) {
          var href = tocLinks[linkAt].getAttribute('href') || '';
          tocLinks[linkAt].classList.toggle('is-current', href === '#' + currentNoteId);
        }
      }
    }

    function holdCurrent(note) {
      if (!note) return;
      setCurrentNote(note);
      pendingTargetId = note.id;
      if (pendingTimer !== null) window.clearTimeout(pendingTimer);
      pendingTimer = window.setTimeout(function () {
        pendingTimer = null;
        pendingTargetId = '';
        refreshCurrentByScroll();
      }, 1800);
    }

    function jumpToStep(delta) {
      if (state.view !== 'notes') return;
      var list = visibleNotes();
      if (list.length === 0) return;
      var index = -1;
      for (var at = 0; at < list.length; at += 1) if (list[at].id === currentNoteId) { index = at; break; }
      if (index < 0) {
        var line = noteLine();
        var best = 0;
        var bestDistance = Infinity;
        for (var scan = 0; scan < list.length; scan += 1) {
          var top = list[scan].getBoundingClientRect ? list[scan].getBoundingClientRect().top : 0;
          var distance = Math.abs(top - line);
          if (distance < bestDistance) { bestDistance = distance; best = scan; }
        }
        index = best;
      }
      var next = Math.min(list.length - 1, Math.max(0, index + (delta > 0 ? 1 : -1)));
      var target = list[next];
      if (!target) return;
      holdCurrent(target);
      target.scrollIntoView({ block: 'start', behavior: scrollBehavior(reducedMotion()) });
    }

    function setView(view) {
      state.view = view === 'review' ? 'review' : 'notes';
      if (state.view === 'review') closeToc();
      writeUrl();
      applyFilters();
    }

    /* 复习条目 → 切回笔记、清掉筛选（保证目标条目可见）、滚到它的锚点。 */
    function openNote(id) {
      if (id === '') return;
      state.view = 'notes';
      state.chapter = 'all';
      state.query = '';
      state.mistake = false;
      state.today = false;
      if (search) search.value = '';
      chips.forEach(function (chip) {
        var active = (chip.getAttribute('data-chapter') || 'all') === 'all';
        chip.classList.toggle('is-active', active);
        chip.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      toggles.forEach(function (button) {
        button.setAttribute('aria-pressed', 'false');
        button.classList.remove('is-active');
      });
      writeUrl();
      applyFilters();
      var target = document.getElementById('note-' + id);
      if (target) {
        holdCurrent(target);
        target.scrollIntoView({ block: 'start', behavior: scrollBehavior(reducedMotion()) });
        target.classList.add('is-flash');
        window.setTimeout(function () { target.classList.remove('is-flash'); }, 2000);
      }
    }

    viewTabs.forEach(function (tab) {
      tab.addEventListener('click', function () { setView(tab.getAttribute('data-view-tab') || 'notes'); });
    });
    Array.prototype.slice.call(document.querySelectorAll('.cn-review-link')).forEach(function (link) {
      link.addEventListener('click', function (event) {
        event.preventDefault();
        var item = link.closest ? link.closest('.cn-review-item') : null;
        openNote(item ? (item.getAttribute('data-review-note') || '') : '');
      });
    });
    Array.prototype.slice.call(document.querySelectorAll('[data-step]')).forEach(function (button) {
      button.addEventListener('click', function () {
        var delta = Number(button.getAttribute('data-step')) || 1;
        jumpToStep(delta > 0 ? 1 : -1);
      });
    });

    /* 键盘：j/k 上一条 / 下一条，/ 聚焦搜索，Esc 清搜索 / 关抽屉；输入框内与修饰键不劫持。 */
    document.addEventListener('keydown', function (event) {
      try {
        var target = event.target || {};
        var tag = target.tagName ? String(target.tagName).toLowerCase() : '';
        var editing = tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable === true;
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (editing) {
          if (event.key === 'Escape' && search && document.activeElement === search) {
            if (state.query !== '') { state.query = ''; search.value = ''; writeUrl(); applyFilters(); }
            search.blur();
          }
          return;
        }
        if (event.key === '/') {
          if (search) { event.preventDefault(); search.focus(); if (typeof search.select === 'function') search.select(); }
          return;
        }
        if (event.key === 'j') { event.preventDefault(); jumpToStep(1); return; }
        if (event.key === 'k') { event.preventDefault(); jumpToStep(-1); return; }
        if (event.key === 'Escape') {
          if (state.query !== '') {
            state.query = '';
            if (search) search.value = '';
            writeUrl();
            applyFilters();
            return;
          }
          if (toc && !toc.hasAttribute('hidden')) { closeToc(); if (tocBtn) tocBtn.focus(); }
        }
      } catch (error) { /* keyboard shortcuts never break the page */ }
    });

    chips.forEach(function (chip) {
      chip.addEventListener('click', function () {
        state.chapter = chip.getAttribute('data-chapter') || 'all';
        chips.forEach(function (other) {
          var active = other === chip;
          other.classList.toggle('is-active', active);
          other.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        writeUrl();
        applyFilters();
      });
    });

    toggles.forEach(function (button) {
      button.addEventListener('click', function () {
        var key = button.getAttribute('data-toggle');
        var active = button.getAttribute('aria-pressed') !== 'true';
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
        button.classList.toggle('is-active', active);
        state[key] = active;
        writeUrl();
        applyFilters();
      });
    });

    if (search) {
      search.addEventListener('input', function () {
        state.query = String(search.value || '').trim().toLowerCase();
        writeUrl();
        applyFilters();
      });
    }

    Array.prototype.slice.call(document.querySelectorAll('[data-chapter-toggle]')).forEach(function (head) {
      head.addEventListener('click', function () {
        var group = head.parentNode;
        var collapsed = group.classList.toggle('is-collapsed');
        head.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      });
    });

    function closeToc() {
      if (toc) toc.setAttribute('hidden', '');
      if (tocBtn) tocBtn.setAttribute('aria-expanded', 'false');
    }

    if (tocBtn && toc) {
      tocBtn.addEventListener('click', function () {
        var open = toc.hasAttribute('hidden');
        if (open) toc.removeAttribute('hidden'); else toc.setAttribute('hidden', '');
        tocBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    }
    if (tocClose) tocClose.addEventListener('click', closeToc);
    tocLinks.forEach(function (link) { link.addEventListener('click', closeToc); });

    if (topBtn) {
      window.addEventListener('scroll', function () {
        topBtn.hidden = window.scrollY < 420;
      }, { passive: true });
      topBtn.addEventListener('click', function () {
        window.scrollTo({ top: 0, behavior: scrollBehavior(reducedMotion()) });
      });
    }
    window.addEventListener('resize', syncNavHeight);
    /* Below 880px the full page falls back to the drawer; close it when the
     * layout narrows so it never sits open over the notes. */
    if (typeof window.matchMedia === 'function') {
      try {
        var wideOnly = window.matchMedia('(min-width: 880px)');
        if (typeof wideOnly.addEventListener === 'function') {
          wideOnly.addEventListener('change', function () { if (!wideOnly.matches) closeToc(); });
        }
      } catch (error) { /* older engines: no matchMedia listener */ }
    }

    var scrollQueued = false;
    window.addEventListener('scroll', function () {
      if (scrollQueued) return;
      scrollQueued = true;
      var run = function () { scrollQueued = false; refreshCurrentByScroll(); };
      if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(run);
      else window.setTimeout(run, 30);
    }, { passive: true });

    applyFilters();
    var firstVisible = visibleNotes()[0];
    if (firstVisible) setCurrentNote(firstVisible);
    refreshCurrentByScroll();
  })();

  /* Restore after the URL filters are applied, otherwise the saved offset can
   * exceed the document height and clamp to the wrong place. */
  restoreScroll();
  syncNavHeight();
  /* Fonts / wrapping change the nav height after first paint; keep
   * --cn-nav-h (sticky top + scroll-margin) in step with the real box so
   * anchor jumps are not hidden under the nav. */
  try {
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(syncNavHeight).catch(function () { /* optional */ });
    window.addEventListener('load', syncNavHeight);
    if (typeof window.ResizeObserver === 'function' && nav) new window.ResizeObserver(syncNavHeight).observe(nav);
  } catch (error) { /* optional enhancement */ }

  document.addEventListener('visibilitychange', function () { if (!document.hidden) tick(); });
})();
</script>`
}

const PAGE_CSS = `
:root{
  color-scheme: light;
  --cn-bg: var(--dsw-alias-bg-base, #ffffff);
  --cn-surface: var(--dsw-alias-bg-layer-1, #f7f8fa);
  --cn-surface-2: var(--dsw-alias-bg-layer-2, #eef0f4);
  --cn-text: var(--dsw-alias-label-primary, #17181c);
  --cn-text-2: var(--dsw-alias-label-secondary, #4b5058);
  --cn-text-3: var(--dsw-alias-label-tertiary, #70757e);
  --cn-border: var(--dsw-alias-border-l1, #e6e8ec);
  --cn-border-strong: var(--dsw-alias-border-l2, #d6d9df);
  --cn-accent: var(--dsw-alias-state-business-primary, #2f6fed);
  --cn-ok: var(--dsw-alias-state-success-primary, #0f7b4a);
  --cn-bad: var(--dsw-alias-state-error-primary, #c0392b);
  --cn-warn: var(--dsw-alias-state-warn-primary, #9a5b00);
  --cn-code: var(--dsw-alias-markdown-code-block, #f2f3f5);
  --cn-inline-code: var(--dsw-alias-markdown-inline-code, #eef0f3);
  --cn-font: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif);
  --cn-mono: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
}
:root[data-theme="dark"]{
  color-scheme: dark;
  --cn-bg: #16171a;
  --cn-surface: #1d1f23;
  --cn-surface-2: #24272c;
  --cn-text: #f2f3f5;
  --cn-text-2: #c3c7ce;
  --cn-text-3: #969ba4;
  --cn-border: rgba(255,255,255,.09);
  --cn-border-strong: rgba(255,255,255,.16);
  --cn-accent: #6f9dff;
  --cn-ok: #4ed17e;
  --cn-bad: #f2736a;
  --cn-warn: #f7ad31;
  --cn-code: #202226;
  --cn-inline-code: #2a2d33;
}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:var(--cn-bg);color:var(--cn-text)}
body{font:var(--cn-font-size,14px)/1.62 var(--cn-font);padding:18px 18px 32px;overflow-wrap:anywhere}
a{color:var(--cn-accent)}
code{font:11.5px/1.55 var(--cn-mono);background:var(--cn-inline-code);border-radius:5px;padding:1px 4px}
.cn-head{padding:2px 2px 14px;border-bottom:1px solid var(--cn-border);margin-bottom:16px}
.cn-kicker{font-size:11.5px;letter-spacing:.12em;color:var(--cn-accent);text-transform:uppercase;font-weight:600}
.cn-head h1{font-size:20px;line-height:1.35;margin:6px 0 4px;letter-spacing:-.01em}
.cn-meta{margin:0;color:var(--cn-text-3);font-size:12px}
.cn-meta strong{color:var(--cn-text-2);font-weight:600}
[data-sync-state][data-state="offline"]{color:var(--cn-warn)}
.cn-note{border:1px solid var(--cn-border);background:var(--cn-surface);border-radius:14px;padding:16px 16px 14px;margin:0 0 14px}
.cn-note-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin:0 0 6px}
.cn-note-head h2{font-size:16px;line-height:1.4;margin:0;letter-spacing:-.01em}
.cn-chapter{font:600 10.5px/1.6 var(--cn-mono);color:var(--cn-accent);background:color-mix(in srgb, var(--cn-accent) 12%, transparent);border-radius:999px;padding:1px 8px;flex:none}
.cn-lead{margin:0 0 10px;color:var(--cn-text-2);font-size:13.5px}
.cn-section{margin-top:12px}
.cn-section h3{font-size:12px;line-height:1.4;letter-spacing:.04em;color:var(--cn-text-3);text-transform:uppercase;margin:0 0 6px;font-weight:600}
.cn-points{margin:0;padding-left:18px}
.cn-points li{margin:0 0 5px;color:var(--cn-text-2)}
.cn-figure{margin:8px 0 4px;padding:10px;background:var(--cn-bg);border:1px solid var(--cn-border);border-radius:10px}
.cn-figure img{display:block;width:100%;height:auto;border-radius:6px}
.cn-figure figcaption{margin-top:7px;color:var(--cn-text-3);font-size:12px;text-align:center}
.cn-tally{margin-left:8px;text-transform:none;letter-spacing:0;font-weight:500;color:var(--cn-text-3)}
.cn-ok{color:var(--cn-ok)}
.cn-bad{color:var(--cn-bad)}
.cn-questions,.cn-mistake-list{list-style:none;margin:0;padding:0}
.cn-q{display:flex;gap:9px;padding:9px 10px;border-radius:10px;background:var(--cn-bg);border:1px solid var(--cn-border);margin:0 0 8px}
.cn-q[data-state="correct"]{border-left:3px solid var(--cn-ok)}
.cn-q[data-state="wrong"]{border-left:3px solid var(--cn-bad)}
.cn-mark{flex:none;width:18px;height:18px;line-height:18px;text-align:center;border-radius:50%;font-size:11px;font-weight:700;margin-top:2px;color:#fff}
.cn-q[data-state="correct"] .cn-mark{background:var(--cn-ok)}
.cn-q[data-state="wrong"] .cn-mark{background:var(--cn-bad)}
.cn-q-body{min-width:0;flex:1}
.cn-q-prompt{margin:0;font-size:13px;line-height:1.55}
.cn-q-answer{margin:4px 0 0;font-size:11.5px;color:var(--cn-text-3)}
.cn-q-why{margin:4px 0 0;font-size:12px;color:var(--cn-text-2)}
.cn-mistakes{border-top:1px dashed var(--cn-border-strong);padding-top:10px}
.cn-mistakes h3{color:var(--cn-bad)}
.cn-mistake-list li{padding:6px 0;border-bottom:1px solid var(--cn-border)}
.cn-mistake-list li:last-child{border-bottom:0}
.cn-mistake-list .cn-q-prompt{display:block}
.cn-mistake-list .cn-q-why{color:var(--cn-text-3);display:block}
.cn-sources{margin-top:12px;color:var(--cn-text-3);font-size:11.5px}
.cn-empty{border:1px dashed var(--cn-border-strong);border-radius:14px;padding:24px 18px;color:var(--cn-text-2);background:var(--cn-surface)}
.cn-empty h2{margin:0 0 6px;font-size:15px;color:var(--cn-text)}
.cn-empty p{margin:0;font-size:13px}
.cn-foot{margin:18px 2px 0;color:var(--cn-text-3);font-size:11.5px}
.cn-nav{position:sticky;top:0;z-index:15;margin:-18px -18px 14px;padding:10px 18px 8px;background:color-mix(in srgb,var(--cn-bg) 92%,transparent);backdrop-filter:blur(10px);border-bottom:1px solid var(--cn-border)}
.cn-nav-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.cn-nav-row+.cn-nav-row{margin-top:7px}
.cn-chapters{gap:5px}
.cn-chip{appearance:none;border:1px solid var(--cn-border);background:var(--cn-surface);color:var(--cn-text-2);font:600 11.5px/1 var(--cn-font);border-radius:999px;padding:5px 9px;display:inline-flex;align-items:center;gap:5px;cursor:pointer}
.cn-chip b{font:600 10.5px/1 var(--cn-mono);color:var(--cn-text-3)}
.cn-chip.is-active{background:color-mix(in srgb,var(--cn-accent) 14%,transparent);border-color:color-mix(in srgb,var(--cn-accent) 45%,transparent);color:var(--cn-accent)}
.cn-chip.is-active b{color:var(--cn-accent)}
.cn-search{flex:1 1 120px;min-width:0;height:28px;border:1px solid var(--cn-border);border-radius:8px;background:var(--cn-bg);color:var(--cn-text);font:12px/1.4 var(--cn-font);padding:0 9px}
.cn-search:focus{outline:2px solid color-mix(in srgb,var(--cn-accent) 45%,transparent);outline-offset:1px}
.cn-toggle{appearance:none;border:1px solid var(--cn-border);background:var(--cn-bg);color:var(--cn-text-3);font:11px/1 var(--cn-font);border-radius:7px;padding:5px 8px;cursor:pointer}
.cn-toggle.is-active{background:color-mix(in srgb,var(--cn-warn) 14%,transparent);border-color:color-mix(in srgb,var(--cn-warn) 45%,transparent);color:var(--cn-text-2)}
.cn-toc-btn{appearance:none;border:1px solid var(--cn-border);background:var(--cn-surface);color:var(--cn-text-2);font:11px/1 var(--cn-font);border-radius:7px;padding:5px 8px;cursor:pointer}
.cn-filter-count{font:11px/1 var(--cn-mono);color:var(--cn-text-3)}
.cn-chapter-group{margin:0 0 18px}
/* The nav stickies over the page: TOC anchors must not land the title under it. */
.cn-chapter-group,.cn-note{scroll-margin-top:90px}
.cn-chapter-group[hidden]{display:none}
.cn-chapter-head{display:flex;align-items:baseline;gap:8px;width:100%;appearance:none;border:0;background:transparent;color:inherit;font:inherit;padding:6px 2px;cursor:pointer;text-align:left}
.cn-chapter-code{font:700 11px/1 var(--cn-mono);color:var(--cn-accent);letter-spacing:.06em}
.cn-chapter-stats{flex:1;color:var(--cn-text-3);font-size:11.5px}
.cn-chapter-visible{color:var(--cn-accent)}
.cn-chapter-chevron{color:var(--cn-text-3);font-size:12px;transition:transform .15s ease}
.cn-chapter-group.is-collapsed .cn-chapter-chevron{transform:rotate(-90deg)}
.cn-chapter-group.is-collapsed .cn-chapter-body{display:none}
.cn-chapter-body{padding-top:2px}
.cn-note-meta{margin:0 0 8px;color:var(--cn-text-3);font-size:11px}
.cn-note[hidden]{display:none}
.cn-toc{position:fixed;top:0;right:0;bottom:0;width:min(78%,300px);z-index:30;background:var(--cn-bg);border-left:1px solid var(--cn-border-strong);box-shadow:-8px 0 24px color-mix(in srgb,var(--cn-text) 12%,transparent);overflow:auto;padding:14px 16px 24px}
.cn-toc[hidden]{display:none}
.cn-toc-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:8px;border-bottom:1px solid var(--cn-border);font:600 12px/1.4 var(--cn-font);letter-spacing:.04em;color:var(--cn-text-3);text-transform:uppercase}
.cn-toc-close{appearance:none;border:0;background:transparent;color:var(--cn-text-3);font-size:16px;line-height:1;cursor:pointer;padding:2px 4px}
.cn-toc-list{list-style:none;margin:10px 0 0;padding:0}
.cn-toc-list>li{margin:0 0 8px}
.cn-toc-list a{display:block;padding:3px 0;color:var(--cn-text);text-decoration:none;font-size:12.5px;line-height:1.45;border-radius:5px}
.cn-toc-list a:hover{color:var(--cn-accent)}
.cn-toc-list a.is-current{color:var(--cn-accent);font-weight:600}
.cn-toc-chapter>a{font:700 11px/1.5 var(--cn-mono);color:var(--cn-accent);letter-spacing:.04em}
.cn-toc-chapter ol{list-style:none;margin:1px 0 0;padding:0 0 0 10px;border-left:1px solid var(--cn-border)}
.cn-toc-chapter ol a{font-size:12px;color:var(--cn-text-2)}
.cn-toc-count{font:10.5px/1 var(--cn-mono);color:var(--cn-text-3);margin-left:4px}
.cn-toc li[hidden]{display:none}
.cn-top{position:fixed;right:14px;bottom:14px;z-index:10;width:34px;height:34px;border-radius:50%;border:1px solid var(--cn-border-strong);background:var(--cn-surface);color:var(--cn-text-2);font-size:15px;line-height:1;cursor:pointer;box-shadow:0 2px 8px color-mix(in srgb,var(--cn-text) 14%,transparent)}
.cn-top[hidden]{display:none}
@media (max-width: 460px){.cn-nav{margin:-14px -12px 12px;padding:9px 12px 7px}.cn-chapter-group,.cn-note{scroll-margin-top:145px}.cn-nav-row.cn-tools{gap:6px}.cn-search{flex:1 1 100%;order:-1}.cn-filter-count{margin-left:auto}body{padding:14px 12px 24px}.cn-note{padding:13px 12px}.cn-note-head h2{font-size:15px}}
@media (prefers-reduced-motion: reduce){*{scroll-behavior:auto;transition:none!important;animation:none!important}}

/* ---- full-page two-column layout (#160 P1): sticky topbar, TOC column, content ---- */
body[data-layout="full"]{padding:0}
body[data-layout="full"] .cn-head{max-width:1180px;margin:0 auto;padding:22px 28px 12px;border-bottom:0}
body[data-layout="full"] .cn-nav{margin:0;padding:10px 28px 8px;position:sticky;top:0;z-index:20;background:color-mix(in srgb,var(--cn-bg) 94%,transparent);backdrop-filter:blur(10px);border-bottom:1px solid var(--cn-border)}
body[data-layout="full"] .cn-shell{max-width:1180px;margin:0 auto;padding:18px 28px 40px;display:grid;grid-template-columns:236px minmax(0,1fr);gap:26px;align-items:start}
body[data-layout="full"] .cn-main{min-width:0}
body[data-layout="full"] .cn-foot{max-width:1180px;margin:0 auto;padding:0 28px 30px}
body[data-layout="full"] .cn-chapter-group,body[data-layout="full"] .cn-note{scroll-margin-top:calc(var(--cn-nav-h,90px) + 18px)}
body[data-layout="full"] .cn-top{right:24px;bottom:24px}
body[data-layout="full"] .cn-review{max-width:760px}
@media (min-width: 880px){
  body[data-layout="full"] .cn-toc{display:block!important;position:sticky;top:calc(var(--cn-nav-h,90px) + 14px);right:auto;bottom:auto;left:auto;width:auto;max-height:calc(100vh - var(--cn-nav-h,90px) - 30px);overflow:auto;z-index:1;background:transparent;border:0;border-radius:0;box-shadow:none;padding:2px 0;margin:0}
  body[data-layout="full"] .cn-toc-head{border-bottom:1px solid var(--cn-border);margin-bottom:6px}
  body[data-layout="full"] .cn-toc-close{display:none}
  body[data-layout="full"] .cn-toc-btn{display:none}
  body[data-layout="full"] .cn-toc-list>li{margin:0 0 6px}
  body[data-layout="full"] .cn-toc-list a{padding:4px 6px;border-radius:6px}
  body[data-layout="full"] .cn-toc-list a:hover{background:var(--cn-surface)}
  body[data-layout="full"] .cn-toc-list a.is-current{background:color-mix(in srgb,var(--cn-accent) 12%,transparent)}
  body[data-layout="full"][data-view="review"] .cn-toc{display:none!important}
  body[data-layout="full"][data-view="review"] .cn-shell{grid-template-columns:minmax(0,1fr)}
}
@media (max-width: 879px){
  body[data-layout="full"] .cn-head{padding:16px 16px 8px}
  body[data-layout="full"] .cn-nav{padding:9px 16px 8px}
  body[data-layout="full"] .cn-shell{display:block;padding:14px 16px 32px}
  body[data-layout="full"] .cn-foot{padding:0 16px 24px}
}

/* ---- 复习 tab (#160 P2): view tabs, review queue, 最近接触 flash ---- */
.cn-viewrow{justify-content:space-between}
.cn-tabs{display:inline-flex;gap:4px;padding:2px;background:var(--cn-surface);border:1px solid var(--cn-border);border-radius:9px;flex:none}
.cn-tab{appearance:none;border:0;background:transparent;color:var(--cn-text-3);font:600 12px/1 var(--cn-font);padding:6px 10px;border-radius:7px;cursor:pointer}
.cn-tab b{font:600 10.5px/1 var(--cn-mono);margin-left:3px;color:var(--cn-text-3)}
.cn-tab.is-active{background:var(--cn-bg);color:var(--cn-text);box-shadow:0 1px 3px color-mix(in srgb,var(--cn-text) 14%,transparent)}
.cn-tab.is-active b{color:var(--cn-accent)}
body[data-view="review"] .cn-chapters,body[data-view="review"] .cn-tools{display:none}
.cn-review{max-width:860px}
body[data-layout="full"] .cn-review{max-width:760px}
.cn-review-head{margin:2px 0 14px}
.cn-review-head h2{font-size:17px;line-height:1.4;margin:0 0 5px;letter-spacing:-.01em}
.cn-review-head h2 b{color:var(--cn-accent)}
.cn-review-rule{margin:0;color:var(--cn-text-3);font-size:12px;line-height:1.6}
.cn-review-list{list-style:none;margin:0;padding:0}
.cn-review-item{margin:0 0 8px}
.cn-review-link{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;padding:11px 13px;border:1px solid var(--cn-border);background:var(--cn-surface);border-radius:12px;text-decoration:none;color:var(--cn-text)}
.cn-review-link:hover{border-color:var(--cn-border-strong);background:var(--cn-surface-2)}
.cn-review-title{font-weight:600;font-size:13.5px}
.cn-review-reason{font-size:11.5px;font-weight:600}
.cn-review-reason.cn-bad{color:var(--cn-bad)}
.cn-review-reason.cn-warn{color:var(--cn-warn)}
.cn-review-meta{margin-left:auto;color:var(--cn-text-3);font-size:11px}
.cn-note.is-flash{outline:2px solid color-mix(in srgb,var(--cn-accent) 55%,transparent);outline-offset:2px}

/* ---- 搜索升级 + 阅读效率 (#160 P3): sticky title, prev/next, <mark>, no-result ---- */
.cn-sticky-title{display:none}
.cn-sticky-text{flex:1 1 auto;min-width:0;font-weight:600;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cn-sticky-actions{display:inline-flex;gap:4px;flex:none}
.cn-step{appearance:none;border:1px solid var(--cn-border);background:var(--cn-surface);color:var(--cn-text-2);font:11px/1 var(--cn-font);border-radius:7px;padding:5px 8px;cursor:pointer}
.cn-step:hover{border-color:var(--cn-border-strong);color:var(--cn-text)}
mark.cn-hl{background:color-mix(in srgb,var(--cn-warn) 34%,transparent);color:inherit;border-radius:3px;padding:0 1px}
.cn-no-result{border:1px dashed var(--cn-border-strong);border-radius:12px;padding:14px 16px;background:var(--cn-surface);margin:0 0 14px}
.cn-no-result .cn-no-result-line{margin:0 0 6px;font-size:13.5px;color:var(--cn-text)}
.cn-no-result .cn-no-result-hint{margin:0;font-size:12px;color:var(--cn-text-2)}
.cn-no-result a{color:var(--cn-accent);margin:0 2px;text-decoration:none}
.cn-no-result a:hover{text-decoration:underline}
body[data-view="review"] .cn-sticky-title,body[data-layout="full"] .cn-sticky-title[hidden]{display:none!important}
@media (min-width: 880px){
  body[data-layout="full"] .cn-sticky-title{display:flex;position:sticky;top:var(--cn-nav-h,90px);z-index:14;align-items:center;gap:8px;height:38px;margin:0 0 10px;padding:0 10px;background:color-mix(in srgb,var(--cn-bg) 94%,transparent);backdrop-filter:blur(8px);border:1px solid var(--cn-border);border-radius:10px}
  body[data-layout="full"] .cn-chapter-group,body[data-layout="full"] .cn-note{scroll-margin-top:calc(var(--cn-nav-h,90px) + 56px)}
}

/* ---- 导出/打印 + 降级 (#160 P4) ---- */
.cn-view-actions{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}
.cn-export{font:11px/1 var(--cn-font);color:var(--cn-text-2);text-decoration:none;border:1px solid var(--cn-border);background:var(--cn-bg);border-radius:7px;padding:5px 8px;white-space:nowrap}
.cn-export:hover{color:var(--cn-accent);border-color:color-mix(in srgb,var(--cn-accent) 45%,transparent)}
.cn-print{appearance:none;border:1px solid var(--cn-border);background:var(--cn-bg);color:var(--cn-text-3);font:11px/1 var(--cn-font);border-radius:7px;padding:5px 8px;cursor:pointer}
.cn-print:hover{color:var(--cn-text);border-color:var(--cn-border-strong)}
.cn-copy{appearance:none;margin-left:auto;border:1px solid var(--cn-border);background:var(--cn-bg);color:var(--cn-text-3);font:10.5px/1 var(--cn-font);border-radius:6px;padding:4px 7px;cursor:pointer;flex:none}
.cn-copy:hover{color:var(--cn-text);border-color:var(--cn-border-strong)}
.cn-copy.is-done{color:var(--cn-ok);border-color:color-mix(in srgb,var(--cn-ok) 45%,transparent)}
.cn-figure-missing{margin:8px 0 4px;padding:14px 12px;border:1px dashed var(--cn-border-strong);border-radius:10px;background:var(--cn-surface);color:var(--cn-text-3);font-size:12px;text-align:center}
@media (max-width: 460px){.cn-view-actions{width:100%;justify-content:flex-start}.cn-copy{margin-left:0}}
@media print{
  :root,:root[data-theme="dark"]{--cn-bg:#ffffff;--cn-surface:#ffffff;--cn-surface-2:#f5f5f5;--cn-text:#111111;--cn-text-2:#333333;--cn-text-3:#555555;--cn-border:#d8d8d8;--cn-border-strong:#b8b8b8;--cn-accent:#1a56c4;--cn-ok:#0b6b3a;--cn-bad:#a5281c;--cn-warn:#7a4a00;--cn-code:#f4f4f4;--cn-inline-code:#f0f0f0}
  html,body{background:#fff!important;color:#111!important}
  body{padding:0!important}
  body[data-layout="full"] .cn-shell{display:block!important;max-width:none!important;padding:0!important}
  body[data-layout="full"] .cn-head,body[data-layout="full"] .cn-foot{max-width:none!important;padding:0 0 8px!important}
  .cn-nav,.cn-viewrow,.cn-toc,.cn-toc-btn,.cn-top,.cn-sticky-title,.cn-export,.cn-print,.cn-copy,.cn-step,.cn-tabs{display:none!important}
  body[data-layout="full"] .cn-toc,body[data-layout="full"] .cn-sticky-title{display:none!important}
  .cn-note,.cn-chapter-group{break-inside:avoid;page-break-inside:avoid}
  .cn-note{border-color:#d8d8d8;background:#fff;box-shadow:none}
  .cn-chapter-head{display:block}
  .cn-chapter-chevron{display:none}
  .cn-chapter-group.is-collapsed .cn-chapter-body{display:block}
  .cn-chapter-group[hidden],.cn-note[hidden],.cn-review[hidden],.cn-no-result{display:none!important}
  .cn-review{max-width:none}
}
`

/** JSON that is safe to embed inside a <script type="application/json"> element. */
function scriptJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/**
 * Render the complete iframe document.
 * @param book - ledger snapshot.
 */
export function renderNotesHtml(book, options = {}) {
  const relativeAssets = options !== null && typeof options === 'object' && options.relativeAssets === true
  /* `layout: 'full'` is the main-area page (#160): a two-column shell with the
   * chapter→note TOC as a sticky sidebar. The compact default is the original
   * single-column page (TOC drawer, narrow right-sidebar width). */
  const layout = options !== null && typeof options === 'object' && options.layout === 'full' ? 'full' : 'compact'
  const notes = Array.isArray(book?.notes) ? book.notes : []
  /* `now` is injectable so the review queue's day boundaries are testable. */
  const now = options !== null && typeof options === 'object' && typeof options.now === 'number' && Number.isFinite(options.now)
    ? options.now
    : Date.now()
  const updatedAt = typeof book?.updatedAt === 'string' ? book.updatedAt : ''
  const course = typeof book?.course === 'string' && book.course !== '' ? book.course : 'set-theory'
  const noteCount = notes.length
  const questionCount = notes.reduce((sum, note) => sum + (Array.isArray(note.questions) ? note.questions.length : 0), 0)
  const wrongCount = notes.reduce((sum, note) => sum + (Array.isArray(note.mistakes) ? note.mistakes.length : 0), 0)
  const groups = groupNotes(notes)
  const reviewQueue = reviewQueueOf(notes, now)
  const empty = `<section class="cn-empty"><h2>还没有课堂笔记</h2><p>做几道题，或点「不懂」看一张知识卡；看过的知识卡和答过的题会自动沉淀到这里，闲聊不会进来。</p></section>`
  const notesHtml = groups.map(chapterGroupHtml).join('')
  const noResult = '<div class="cn-no-result" id="cn-no-result" hidden></div>'
  const content = notes.length === 0
    ? (layout === 'full' ? `<main class="cn-main">${empty}</main>` : empty)
    : layout === 'full'
      ? navHtml(groups, reviewQueue.length) + `<div class="cn-shell">${tocHtml(groups)}<main class="cn-main">${stickyTitleHtml()}${noResult}${notesHtml}${reviewHtml(reviewQueue)}</main></div>`
      : navHtml(groups, reviewQueue.length) + noResult + notesHtml + tocHtml(groups) + reviewHtml(reviewQueue)
  const html = `<!doctype html>
<html lang="zh-CN" data-theme="light" data-updated-at="${escapeHtml(updatedAt)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>课堂笔记</title>
<style>${PAGE_CSS}</style>
</head>
<body data-layout="${layout}" data-view="notes">
<header class="cn-head">
  <div class="cn-kicker">课堂笔记 · ${escapeHtml(course)}</div>
  <h1>这节课的复习账本</h1>
  <p class="cn-meta"><strong>${noteCount}</strong> 个知识点 · <strong>${questionCount}</strong> 道做过的题${wrongCount > 0 ? ` · <strong class="cn-bad">${wrongCount}</strong> 道进易错` : ''} · 更新于 ${escapeHtml(timeLabel(updatedAt))} · <span data-sync-state data-state="ok">实时同步</span></p>
</header>
${layout === 'full' ? content : `<main>${content}</main>`}
<footer class="cn-foot">只读 · 数据在 ~/.dsh/state/sokonanoda-dsh/notes/，不在仓库里；闲聊不进笔记。</footer>
<button type="button" class="cn-top" id="cn-top" hidden aria-label="回到顶部">↑</button>
<script type="application/json" id="cn-note-md">${scriptJson(Object.fromEntries(notes.map((note) => [String(note.id || ''), noteMarkdown(note)])))}</script>
${pageScript(updatedAt)}
</body>
</html>`
  return relativeAssets === true ? html.replaceAll('"/sokonanoda-notes-asset?', '"sokonanoda-notes-asset?') : html
}

/** Markdown of one note: the copy-single payload and the export body unit. */
export function noteMarkdown(note) {
  const source = note !== null && note !== undefined ? note : {}
  const lines = []
  const heading = typeof source.title === 'string' && source.title !== '' ? source.title : source.id
  const title = typeof source.chapter === 'string' && source.chapter !== '' ? `${source.chapter} · ${heading}` : heading
  lines.push(`## ${title}`, '')
  if (source.oneLiner !== '') lines.push(source.oneLiner, '')
  if (Array.isArray(source.keyPoints) && source.keyPoints.length > 0) {
    lines.push('**要点**', '')
    for (const point of source.keyPoints) lines.push(`- ${point}`)
    lines.push('')
  }
  if (Array.isArray(source.figures) && source.figures.length > 0) {
    for (const figure of source.figures) lines.push(`![${figure.alt || figure.title}](${figure.src})`, '')
  }
  if (Array.isArray(source.questions) && source.questions.length > 0) {
    lines.push('**做过的题**', '')
    for (const question of source.questions) {
      const mark = question.correct === true ? '✅' : '❌'
      lines.push(`- ${mark} ${question.prompt}（${answerLine(question)}）`)
      if (question.why !== '') lines.push(`  - ${question.why}`)
    }
    lines.push('')
  }
  if (Array.isArray(source.mistakes) && source.mistakes.length > 0) {
    lines.push('**易错**', '')
    for (const mistake of source.mistakes) {
      lines.push(`- ${mistake.prompt}`)
      if (mistake.why !== '') lines.push(`  - ${mistake.why}`)
    }
    lines.push('')
  }
  if (Array.isArray(source.sources) && source.sources.length > 0) {
    lines.push(`> 出处：${source.sources.map((entry) => entry.label).join('；')}`, '')
  }
  return lines.join('\n')
}

/** Markdown rendering of the same ledger (copy/export route). */
export function renderNotesMarkdown(book) {
  const notes = Array.isArray(book?.notes) ? book.notes : []
  const course = typeof book?.course === 'string' && book.course !== '' ? book.course : 'set-theory'
  const lines = [`# 课堂笔记 · ${course}`, '']
  lines.push(`> 更新于 ${timeLabel(book?.updatedAt)} · ${notes.length} 个知识点`, '')
  if (notes.length === 0) {
    lines.push('还没有课堂笔记：做几道题，或点「不懂」看一张知识卡。', '')
    return lines.join('\n')
  }
  lines.push('## 目录', '')
  for (const group of groupNotes(notes)) {
    lines.push(`- **${group.chapter}**（${group.notes.length} 个知识点 · ${group.questions} 题）`)
    for (const note of group.notes) lines.push(`  - ${note.title || note.id}`)
  }
  lines.push('')
  for (const note of notes) lines.push(noteMarkdown(note))
  return lines.join('\n')
}
