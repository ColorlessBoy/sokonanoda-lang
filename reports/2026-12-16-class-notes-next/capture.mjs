/**
 * #160 Before/After browser evidence capture.
 *
 * Serves the real plugin's notes routes twice — Before = origin/main
 * (`a3fd2ddc`, compact single-column page), After = this worktree (full two-
 * column page + review/search/export work) — against one deterministic,
 * public-data-only ledger (`fixture.mjs`). Drives headless Chrome over CDP,
 * clicks real DOM controls, and writes screenshots + machine-readable DOM
 * readings (`before-verify.json` / `after-verify.json`).
 *
 *   node reports/2026-12-16-class-notes-next/capture.mjs
 */
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildFixture, writeFixture, REPO } from './fixture.mjs'
import { localDay, notesQueryString, reviewQueueOf, searchTextOf } from '../../dsh/plugins/sokonanoda-dsh/lib/class-notes-view.mjs'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const CHROME = '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const BEFORE_PLUGIN = '/tmp/160-before-plugin/sokonanoda-dsh'
const DATA_BEFORE = '/tmp/160-data-before'
const DATA_AFTER = '/tmp/160-data-after'
const PORT_BEFORE = 3981
const PORT_AFTER = 3982
const CDP_PORT = 9341
const CHROME_DIR = '/tmp/160-chrome-capture'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const failures = []
function check(label, condition, detail) {
  if (condition === true) return true
  failures.push(label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)))
  return false
}

/* Materialize the Before plugin at origin/main. */
fs.rmSync(BEFORE_PLUGIN, { recursive: true, force: true })
fs.mkdirSync('/tmp/160-before-plugin', { recursive: true })
execFileSync('bash', ['-lc', `cd "${REPO}" && git archive origin/main dsh/plugins/sokonanoda-dsh | tar -x -C /tmp/160-before-plugin --strip-components=2`], { stdio: 'inherit' })
fs.rmSync(DATA_BEFORE, { recursive: true, force: true })
fs.rmSync(DATA_AFTER, { recursive: true, force: true })
fs.rmSync(CHROME_DIR, { recursive: true, force: true })
const fixture = buildFixture()
writeFixture(DATA_BEFORE, fixture)
writeFixture(DATA_AFTER, fixture)
fs.writeFileSync(path.join(DIR, 'fixture.json'), JSON.stringify({
  generatedAt: new Date(fixture.now).toISOString(),
  expected: fixture.expected,
  history: fixture.history,
  book: fixture.book,
}, null, 2), 'utf8')

/* ---------------------------------------------------------------- servers */
const servers = []
function startServer(plugin, data, port) {
  const child = spawn(process.execPath, [path.join(DIR, 'serve.mjs'), '--plugin', plugin, '--data', data, '--repo', REPO, '--port', String(port)], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  servers.push(child)
  let out = ''
  child.stdout.on('data', (chunk) => { out += String(chunk) })
  child.stderr.on('data', (chunk) => { out += String(chunk) })
  return (async () => {
    for (let index = 0; index < 60; index += 1) {
      if (out.includes('READY')) return
      if (child.exitCode !== null) throw new Error('server exited: ' + out)
      await sleep(150)
    }
    throw new Error('server did not become ready: ' + out)
  })()
}

/* ---------------------------------------------------------------- chrome */
let browserWs = null
const chrome = spawn(CHROME, [
  `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${CHROME_DIR}`, '--no-first-run', '--disable-gpu',
  '--hide-scrollbars', '--force-device-scale-factor=1', '--window-size=1440,900', 'about:blank',
], { stdio: 'ignore' })
process.on('exit', () => {
  try { chrome.kill('SIGKILL') } catch { /* gone */ }
  for (const child of servers) { try { child.kill('SIGKILL') } catch { /* gone */ } }
})

async function connectChrome() {
  for (let index = 0; index < 80; index += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json()
      const page = list.find((entry) => entry.type === 'page')
      if (page !== undefined) {
        const ws = new WebSocket(page.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
        return ws
      }
    } catch { /* retry */ }
    await sleep(150)
  }
  throw new Error('chrome CDP did not come up')
}

const pending = new Map()
const eventWaiters = []
let nextId = 1
function wire(ws) {
  browserWs = ws
  ws.onmessage = (event) => {
    const message = JSON.parse(String(event.data))
    if (message.id !== undefined) {
      const entry = pending.get(message.id)
      if (entry === undefined) return
      pending.delete(message.id)
      if (message.error !== undefined) entry.reject(new Error(JSON.stringify(message.error)))
      else entry.resolve(message.result)
      return
    }
    for (let index = eventWaiters.length - 1; index >= 0; index -= 1) {
      if (eventWaiters[index].method === message.method) {
        const waiter = eventWaiters.splice(index, 1)[0]
        waiter.resolve(message.params)
      }
    }
  }
}
function send(method, params = {}) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    browserWs.send(JSON.stringify({ id, method, params }))
  })
}
function once(method, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const waiter = { method, resolve }
    eventWaiters.push(waiter)
    setTimeout(() => {
      const index = eventWaiters.indexOf(waiter)
      if (index >= 0) { eventWaiters.splice(index, 1); reject(new Error('timeout waiting ' + method)) }
    }, timeoutMs)
  })
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true })
  if (result.exceptionDetails !== undefined) {
    throw new Error('evaluate failed: ' + JSON.stringify(result.exceptionDetails.exception?.description || result.exceptionDetails.text))
  }
  return result.result.value
}
async function viewport(width, height) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await sleep(120)
}
async function navigate(url) {
  const loaded = once('Page.loadEventFired')
  await send('Page.navigate', { url })
  await loaded
  await sleep(450)
  await evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true')
  await sleep(200)
}
async function reload() {
  const loaded = once('Page.loadEventFired')
  await send('Page.reload', {})
  await loaded
  await sleep(500)
}
async function shot(name) {
  const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
  fs.writeFileSync(path.join(DIR, name), Buffer.from(result.data, 'base64'))
}
async function waitFor(expression, timeoutMs = 5000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await evaluate(expression) === true) return true
    await sleep(120)
  }
  return false
}

/* DOM reading helpers (returned by value). */
const READ = `(() => {
  const notes = [...document.querySelectorAll('.cn-note')];
  const visible = notes.filter((note) => !note.hidden && !(note.closest && note.closest('.cn-chapter-group[hidden]')));
  const groups = [...document.querySelectorAll('.cn-chapter-group')];
  const count = document.getElementById('cn-filter-count');
  const toc = document.getElementById('cn-toc');
  const sticky = document.getElementById('cn-sticky-title');
  const noResult = document.getElementById('cn-no-result');
  const body = document.body;
  return {
    url: location.pathname + location.search,
    layout: body.dataset.layout || '',
    view: body.dataset.view || '',
    visibleIds: visible.map((note) => note.id),
    visibleCount: visible.length,
    visibleChapters: [...new Set(visible.map((note) => note.getAttribute('data-chapter')))],
    visibleGroups: groups.filter((group) => !group.hidden).map((group) => group.getAttribute('data-chapter') || [...group.querySelectorAll('.cn-note')][0]?.getAttribute('data-chapter') || ''),
    groupCount: groups.length,
    countText: count ? count.textContent : '',
    chips: [...document.querySelectorAll('.cn-chip')].map((chip) => ({ chapter: chip.getAttribute('data-chapter'), text: chip.textContent.trim(), active: chip.classList.contains('is-active') })),
    tabs: [...document.querySelectorAll('[data-view-tab]')].map((tab) => ({ view: tab.getAttribute('data-view-tab'), text: tab.textContent.trim(), active: tab.classList.contains('is-active') })),
    reviewVisible: !!(document.getElementById('cn-review-view') && !document.getElementById('cn-review-view').hidden),
    reviewRows: [...document.querySelectorAll('.cn-review-item')].map((row) => ({ id: row.getAttribute('data-review-note'), kind: row.getAttribute('data-review-kind'), text: row.textContent.replace(/\\s+/g, ' ').trim() })),
    marks: document.querySelectorAll('.cn-note mark.cn-hl').length,
    noResultVisible: !!(noResult && !noResult.hidden),
    noResultText: noResult ? noResult.textContent : '',
    nearest: [...document.querySelectorAll('[data-nearest-note]')].map((link) => link.getAttribute('data-nearest-note')),
    stickyText: sticky ? sticky.querySelector('[data-sticky-title]').textContent : null,
    stickyDisplay: sticky ? getComputedStyle(sticky).display : null,
    navHeight: document.getElementById('cn-nav') ? document.getElementById('cn-nav').offsetHeight : 0,
    tocVisible: !!(toc && !toc.hidden && getComputedStyle(toc).display !== 'none'),
    tocDisplay: toc ? getComputedStyle(toc).display : null,
    shellDisplay: document.querySelector('.cn-shell') ? getComputedStyle(document.querySelector('.cn-shell')).display : null,
    tocPosition: toc ? getComputedStyle(toc).position : null,
    exportCurrent: document.getElementById('cn-export-current') ? document.getElementById('cn-export-current').getAttribute('href') : null,
    exportAll: document.getElementById('cn-export-all') ? document.getElementById('cn-export-all').getAttribute('href') : null,
    printButton: !!document.getElementById('cn-print-btn'),
    copyButtons: document.querySelectorAll('.cn-copy').length,
    scrollY: window.scrollY,
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    activeElement: document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : null,
    searchValue: document.getElementById('cn-search') ? document.getElementById('cn-search').value : null,
    flashIds: [...document.querySelectorAll('.cn-note.is-flash')].map((note) => note.id),
    figureMissing: [...document.querySelectorAll('.cn-figure-missing')].map((node) => node.textContent),
    figureErrorImages: document.querySelectorAll('.cn-figure-missing[data-figure-error]').length,
    noteTopById: Object.fromEntries(notes.map((note) => [note.id, Math.round(note.getBoundingClientRect().top)])),
  };
})()`
const read = () => evaluate(READ)
const setSearch = (value) => evaluate(`(() => { const s = document.getElementById('cn-search'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
const click = (selector) => evaluate(`(() => { const node = document.querySelector(${JSON.stringify(selector)}); if (!node) return false; node.click(); return true })()`)
const key = (keyName) => evaluate(`(() => { const target = document.activeElement && document.activeElement !== document.body ? document.activeElement : document.body; target.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(keyName)}, bubbles: true, cancelable: true })); return true })()`)

async function fetchText(origin, relative) {
  const response = await fetch(origin + (relative.startsWith('/') ? '' : '/') + relative)
  return { status: response.status, disposition: response.headers.get('content-disposition') || '', text: await response.text() }
}

/* ============================================================ capture */
const bookNotes = fixture.book.notes
const chapters = fixture.expected.chapters
const chapterCount = (chapter) => bookNotes.filter((note) => (note.chapter || '未分章') === chapter).length
const review = reviewQueueOf(bookNotes, fixture.now)
const todayCount = bookNotes.filter((note) => localDay(note.lastSeenAt) === localDay(fixture.now)).length
const mistakeCount = bookNotes.filter((note) => note.mistakes.length > 0).length
const searchExpect = fixture.expected.searchCounts

const beforeOrigin = `http://127.0.0.1:${PORT_BEFORE}`
const afterOrigin = `http://127.0.0.1:${PORT_AFTER}`

const beforeStates = {}
const afterStates = {}

async function runBefore() {
  await viewport(1440, 900)
  await navigate(beforeOrigin + '/sokonanoda-notes-view')
  let state = await read()
  beforeStates['desktop-1440'] = state
  await shot('before-1440.png')
  check('before: compact single-column page (no full shell)', state.layout === '' && state.shellDisplay === null, state.layout)
  check('before: no view tabs / review / export / print / sticky', state.tabs.length === 0 && state.reviewRows.length === 0 && state.exportCurrent === null && state.printButton === false && state.stickyDisplay === null)
  check('before: all 13 fixture notes render', state.visibleCount === 13, state.visibleCount)

  await viewport(900, 1200)
  await navigate(beforeOrigin + '/sokonanoda-notes-view')
  state = await read()
  beforeStates['desktop-900'] = state
  await shot('before-900.png')

  /* Search includes chrome text on the compact page: "要点" is a section heading. */
  await setSearch('要点')
  await sleep(150)
  const chromeHits = await read()
  beforeStates['search-chrome'] = { hits: chromeHits.visibleCount, countText: chromeHits.countText, noResult: chromeHits.noResultVisible }
  await shot('before-search-chrome.png')
  check('before: 要点 matches notes because search reads full textContent', chromeHits.visibleCount === 13, chromeHits.visibleCount)

  await setSearch('zzzz')
  await sleep(150)
  const empty = await read()
  beforeStates['search-empty'] = { hits: empty.visibleCount, countText: empty.countText, noResult: empty.noResultVisible, nearest: empty.nearest, url: empty.url }
  await shot('before-search-empty.png')
  check('before: empty search only shows count, no nearest hint', empty.visibleCount === 0 && empty.noResultVisible === false && empty.nearest.length === 0, empty.countText)

  /* Click a chapter chip: the filter applies but the URL does not carry it, so reload loses it. */
  await navigate(beforeOrigin + '/sokonanoda-notes-view')
  await click('.cn-chip[data-chapter="I.2"]')
  await sleep(200)
  const filtered = await read()
  beforeStates['filter-I2'] = { visibleCount: filtered.visibleCount, visibleChapters: filtered.visibleChapters, url: filtered.url }
  await shot('before-filter-I2.png')
  await reload()
  const afterReload = await read()
  beforeStates['filter-I2-reload'] = { visibleCount: afterReload.visibleCount, url: afterReload.url, lost: afterReload.visibleCount !== filtered.visibleCount }
  check('before: reload loses the chapter filter', afterReload.visibleCount === 13 && filtered.visibleCount === chapterCount('I.2'), { before: filtered.visibleCount, afterReload: afterReload.visibleCount })

  await viewport(390, 900)
  await navigate(beforeOrigin + '/sokonanoda-notes-view')
  state = await read()
  beforeStates['mobile-390'] = { visibleCount: state.visibleCount, scrollWidth: state.scrollWidth, innerWidth: state.innerWidth, layout: state.layout, tocVisible: state.tocVisible }
  await shot('before-390.png')

  /* Print media on the compact page: no print button, no @media print rules, so
   * the navigation chrome stays in the printed flow. */
  await viewport(1024, 768)
  await navigate(beforeOrigin + '/sokonanoda-notes-view')
  await send('Emulation.setEmulatedMedia', { media: 'print' })
  await sleep(300)
  const beforePrint = await evaluate(`(() => {
    const css = (sel) => { const node = document.querySelector(sel); return node ? getComputedStyle(node).display : 'missing' }
    return {
      nav: css('#cn-nav'), toc: css('#cn-toc'), copyBtn: css('.cn-copy'),
      notesVisible: [...document.querySelectorAll('.cn-note')].filter((n) => !n.hidden).length,
      printButton: !!document.getElementById('cn-print-btn'), exportCurrent: !!document.getElementById('cn-export-current'),
    }
  })()`)
  beforeStates['print'] = beforePrint
  await shot('before-print.png')
  check('before print: no print button/export and nav chrome is not hidden for print', beforePrint.printButton === false && beforePrint.exportCurrent === false && beforePrint.nav !== 'none' && beforePrint.notesVisible === 13, beforePrint)
  await send('Emulation.setEmulatedMedia', { media: '' })
}

async function runAfter() {
  /* 1. Desktop top: full two-column shell, sticky TOC column, review tab count. */
  await viewport(1440, 900)
  await navigate(afterOrigin + '/sokonanoda-notes-view?layout=full')
  let state = await read()
  afterStates['desktop-1440'] = state
  await shot('after-1440.png')
  check('after: full layout two-column grid', state.layout === 'full' && state.shellDisplay === 'grid' && state.tocPosition === 'sticky', { layout: state.layout, shell: state.shellDisplay, toc: state.tocPosition })
  check('after: 13 notes visible in 7 chapter groups', state.visibleCount === 13 && state.visibleGroups.length === chapters.length, { notes: state.visibleCount, groups: state.visibleGroups })
  const reviewTab = state.tabs.find((tab) => tab.view === 'review')
  check('after: tabs show 笔记 / 复习 N with the derived queue count', state.tabs.length === 2 && reviewTab && reviewTab.text === `复习 ${review.length}`, state.tabs)
  check('after: 导出当前 / 导出全部 / 打印 present', state.exportCurrent === 'sokonanoda-notes.md?download=1' && state.exportAll === 'sokonanoda-notes.md?download=1' && state.printButton === true, { current: state.exportCurrent, all: state.exportAll })
  check('after: copy button per note', state.copyButtons === 13, state.copyButtons)

  /* 2. 1024 top. */
  await viewport(1024, 768)
  await navigate(afterOrigin + '/sokonanoda-notes-view?layout=full')
  state = await read()
  afterStates['desktop-1024'] = state
  await shot('after-1024.png')
  check('after 1024: still two columns, no horizontal overflow', state.shellDisplay === 'grid' && state.scrollWidth <= state.innerWidth, { shell: state.shellDisplay, scrollWidth: state.scrollWidth, innerWidth: state.innerWidth })

  /* 3. Chapter filter: click ⇒ URL state ⇒ reload keeps it. */
  await click('.cn-chip[data-chapter="I.2"]')
  await sleep(200)
  state = await read()
  afterStates['filter-I2'] = state
  await shot('after-filter-I2.png')
  check('after: chip click filters to I.2 only', state.visibleCount === chapterCount('I.2') && state.visibleChapters.length === 1 && state.visibleChapters[0] === 'I.2', { visible: state.visibleIds, chapters: state.visibleChapters })
  check('after: URL carries chapter=I.2', state.url.includes('chapter=I.2') && state.url.includes('layout=full'), state.url)
  check('after: chip count text reflects filter', state.countText === `显示 ${chapterCount('I.2')} / 13`, state.countText)
  await reload()
  state = await read()
  afterStates['filter-I2-reload'] = state
  check('after: reload keeps the URL-driven filter', state.visibleIds.length === chapterCount('I.2') && state.url.includes('chapter=I.2'), { visible: state.visibleCount, url: state.url })

  /* 4. Explicit search: hit count + <mark> + URL q; export link follows the filter. */
  await navigate(afterOrigin + '/sokonanoda-notes-view?layout=full')
  await setSearch('injective')
  await sleep(250)
  state = await read()
  afterStates['search-en'] = state
  await shot('after-search.png')
  check('after: search injective hits expected notes with <mark>', state.visibleCount === searchExpect.injective && state.marks > 0, { visible: state.visibleCount, marks: state.marks, expected: searchExpect.injective })
  check('after: hit count line says 命中 N 条', state.countText === `命中 ${searchExpect.injective} 条`, state.countText)
  check('after: URL carries q=injective', state.url.includes('q=injective'), state.url)
  check('after: export-current link follows q', state.exportCurrent === 'sokonanoda-notes.md?q=injective&download=1', state.exportCurrent)
  const exported = await fetchText(afterOrigin, state.exportCurrent)
  const exportedSections = (exported.text.match(/^## /gm) || []).length
  const exportedNotes = exportedSections - 1 /* minus the `## 目录` heading */
  check('after: export current returns exactly the visible notes (TOC + notes)', exported.text.includes('## 目录') && exportedNotes === state.visibleCount, { exportedNotes, visible: state.visibleCount })
  check('after: download=1 is an attachment', /^attachment;/.test(exported.disposition), exported.disposition)

  /* 5. A chrome label ("要点") is no longer searchable; nearest suggestions show up. */
  await viewport(900, 1200)
  await navigate(afterOrigin + '/sokonanoda-notes-view?layout=full')
  await setSearch('要点')
  await sleep(250)
  state = await read()
  afterStates['search-chrome'] = state
  await shot('after-search-chrome.png')
  check('after: chrome label 要点 returns 0 notes', state.visibleCount === 0, state.visibleCount)
  check('after: 0-hit search shows the no-result box', state.noResultVisible === true && state.noResultText.includes('没有匹配「要点」'), { box: state.noResultVisible, text: state.noResultText })
  check('after: hit count line says 命中 0 条', state.countText === '命中 0 条', state.countText)

  /* 6. A typo still gets nearest suggestions; a truly unmatchable query gets none. */
  await setSearch('injetive')
  await sleep(250)
  state = await read()
  afterStates['search-typo'] = state
  await shot('after-search-typo.png')
  check('after: typo query gets nearest suggestions, with the intended note first', state.noResultVisible === true && state.nearest[0] === 'injective', { nearest: state.nearest, text: state.noResultText })
  await setSearch('zzzz')
  await sleep(250)
  state = await read()
  afterStates['search-none'] = state
  await shot('after-search-none.png')
  check('after: unmatchable query says 没有匹配 + 0 条, no nearest links', state.noResultVisible === true && state.noResultText.includes('没有匹配') && state.nearest.length === 0 && state.countText === '命中 0 条', { text: state.noResultText, nearest: state.nearest })

  /* 7. Review tab: rows come from the derived queue; clicking a row opens the note. */
  await viewport(1024, 768)
  await navigate(afterOrigin + '/sokonanoda-notes-view?layout=full')
  await click('#cn-tab-review')
  await sleep(250)
  state = await read()
  afterStates['review-tab'] = state
  await shot('after-review.png')
  check('after: review tab shows the derived queue rows', state.view === 'review' && state.reviewVisible === true && state.reviewRows.length === review.length, { view: state.view, rows: state.reviewRows.length, expected: review.length })
  check('after: review rows carry kind + reason from the rule', state.reviewRows[0].id === review[0].id && state.reviewRows[0].kind === review[0].kind && state.reviewRows[0].text.includes(review[0].reason), state.reviewRows[0])
  check('after: review tab hides the notes list', state.visibleCount === 0, state.visibleCount)
  check('after: URL carries view=review', state.url.includes('view=review'), state.url)
  await navigate(afterOrigin + '/sokonanoda-notes-view?layout=full&view=review')
  state = await read()
  check('after: deep link ?view=review opens the review view', state.view === 'review' && state.reviewVisible === true, state.view)

  /* Review row click → notes view, filters cleared, target scrolled into view under the nav. */
  const targetId = review[0].id
  await click(`.cn-review-link[data-review-note="${targetId}"], .cn-review-item[data-review-note="${targetId}"] .cn-review-link`)
  const jumpArrived = await waitFor(`(() => { const n = document.getElementById('note-${targetId}'); if (!n) return false; return Math.abs(n.getBoundingClientRect().top - 171) < 20 })()`, 4000)
  await sleep(120)
  state = await read()
  afterStates['review-jump-arrived'] = jumpArrived
  afterStates['review-jump'] = state
  await shot('after-review-jump.png')
  const targetTop = state.noteTopById['note-' + targetId]
  check('after: review jump switches back to notes', state.view === 'notes' && state.reviewVisible === false, state.view)
  check('after: target note visible and scrolled below the sticky nav', jumpArrived === true && state.visibleIds.includes('note-' + targetId) && targetTop > state.navHeight && targetTop < 768, { arrived: jumpArrived, top: targetTop, nav: state.navHeight })
  check('after: jump clears the filter params from the URL', !/view=|chapter=|q=|mistake=|today=/.test(state.url), state.url)
  check('after: jumped note flashes + sticky title names it', state.flashIds.includes('note-' + targetId) && state.stickyText !== '' && state.stickyText !== null, { flash: state.flashIds, sticky: state.stickyText })

  /* 8. Sticky title + next/prev: j/k and the step buttons move the current note. */
  await navigate(afterOrigin + '/sokonanoda-notes-view?layout=full')
  await sleep(350)
  const start = await read()
  check('after: sticky title initialised to the first visible note', typeof start.stickyText === 'string' && start.stickyText !== '', start.stickyText)
  await key('j')
  await sleep(350)
  const next1 = await read()
  check('after: j moves to the next visible note (sticky title + scroll)', next1.stickyText !== start.stickyText || next1.scrollY > start.scrollY, { from: start.stickyText, to: next1.stickyText, scrollY: next1.scrollY })
  await click('[data-step="1"]')
  await sleep(900)
  const next2 = await read()
  afterStates['sticky-next'] = { start: start.stickyText, afterJ: next1.stickyText, afterStep: next2.stickyText, scrollY: next2.scrollY }
  await shot('after-sticky-next.png')
  check('after: next step button advances the sticky title further', next2.stickyText !== next1.stickyText, { afterJ: next1.stickyText, afterStep: next2.stickyText })
  await evaluate('document.activeElement && document.activeElement.blur ? document.activeElement.blur() : true')
  const preK = await read()
  afterStates['debug-pre-k'] = { sticky: preK.stickyText, scrollY: preK.scrollY, tops: Object.fromEntries(['note-or-elim', 'note-set-ext', 'note-rel'].map((id) => [id, preK.noteTopById[id]])), visibleCount: preK.visibleCount }
  await key('k')
  await sleep(900)
  const back = await read()
  afterStates['sticky-back'] = { beforeK: next2.stickyText, afterK: back.stickyText, scrollY: back.scrollY, tops: Object.fromEntries(['note-or-elim', 'note-set-ext', 'note-rel'].map((id) => [id, back.noteTopById[id]])) }
  check('after: k moves back to the previous note', back.stickyText === next1.stickyText, { expected: next1.stickyText, beforeK: next2.stickyText, got: back.stickyText })

  /* 9. Keyboard: / focuses search; typing j in search types (no hijack); Esc clears. */
  await navigate(afterOrigin + '/sokonanoda-notes-view?layout=full')
  await evaluate('document.body.focus()')
  await key('/')
  await sleep(120)
  const focus = await read()
  check('after: / focuses the search box', focus.activeElement === 'cn-search', focus.activeElement)
  await evaluate(`(() => { const s = document.getElementById('cn-search'); s.value = 'j'; s.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
  await sleep(200)
  const typed = await read()
  check('after: typing j in the search box searches for j (no k/j hijack)', typed.searchValue === 'j' && typed.url.includes('q=j'), { value: typed.searchValue, url: typed.url })
  await key('Escape')
  await sleep(150)
  const cleared = await read()
  check('after: Esc inside search clears the query and blurs', cleared.searchValue === '' && !cleared.url.includes('q=') && cleared.activeElement !== 'cn-search', { value: cleared.searchValue, url: cleared.url, active: cleared.activeElement })

  /* 10. Export-all is the full ledger (13 notes, TOC); current-filter export verified above. */
  const full = await fetchText(afterOrigin, '/sokonanoda-notes.md?download=1')
  const fullSections = (full.text.match(/^## /gm) || []).length
  check('after: export-all is the full ledger (TOC + 13 notes)', full.status === 200 && fullSections === 14 && full.text.includes('## 目录'), { status: full.status, sections: fullSections })
  const plain = await fetchText(afterOrigin, '/sokonanoda-notes.md')
  check('after: no query stays plain (copyable, not attachment)', plain.disposition === '' && plain.status === 200, plain.disposition)

  /* 11. Copy single note: button reports success (clipboard granted) or failure honestly. */
  try { await send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], origin: afterOrigin }) } catch { /* optional */ }
  await navigate(afterOrigin + '/sokonanoda-notes-view?layout=full')
  await click('.cn-copy[data-copy-note="injective"]')
  await sleep(400)
  const copied = await evaluate(`(() => { const b = document.querySelector('.cn-copy[data-copy-note="injective"]'); return { text: b.textContent, done: b.classList.contains('is-done') } })()`)
  afterStates['copy'] = copied
  await shot('after-copy.png')
  check('after: copy single note reports its outcome (已复制 or 复制失败)', copied.text === '已复制' || copied.text === '复制失败', copied)

  /* 12. Print media: chrome hidden, notes kept. */
  await send('Emulation.setEmulatedMedia', { media: 'print' })
  await sleep(250)
  const printState = await evaluate(`(() => {
    const css = (sel) => { const node = document.querySelector(sel); return node ? getComputedStyle(node).display : 'missing' }
    return {
      nav: css('#cn-nav'), toc: css('#cn-toc'), sticky: css('#cn-sticky-title'), exportBtn: css('#cn-export-current'),
      printBtn: css('#cn-print-btn'), copyBtn: css('.cn-copy'), shell: css('.cn-shell'), notesVisible: [...document.querySelectorAll('.cn-note')].filter((n) => !n.hidden).length,
    }
  })()`)
  afterStates['print'] = printState
  await shot('after-print.png')
  check('after print: nav, TOC, sticky title, export/print/copy chrome hidden', printState.nav === 'none' && printState.toc === 'none' && printState.sticky === 'none' && printState.exportBtn === 'none' && printState.printBtn === 'none' && printState.copyBtn === 'none', printState)
  check('after print: all notes remain, single column', printState.notesVisible === 13 && printState.shell === 'block', { notes: printState.notesVisible, shell: printState.shell })
  await send('Emulation.setEmulatedMedia', { media: '' })

  /* 13. Figure runtime fallback: block the asset route → placeholder, no broken <img>. */
  await send('Network.enable')
  await send('Network.setBlockedURLs', { urls: ['*sokonanoda-notes-asset*'] })
  await navigate(afterOrigin + '/sokonanoda-notes-view?layout=full')
  await waitFor(`document.querySelectorAll('.cn-figure-missing[data-figure-error]').length > 0`, 4000)
  const broken = await read()
  afterStates['figure-broken'] = { placeholders: broken.figureMissing, errorImages: broken.figureErrorImages }
  await evaluate(`(() => { const n = document.getElementById('note-set-ext'); if (n) n.scrollIntoView({ block: 'start', behavior: 'auto' }); return true })()`)
  await sleep(250)
  await shot('after-figure-broken.png')
  check('after: blocked figure swaps to 图解加载失败 placeholder', broken.figureErrorImages > 0 && broken.figureMissing.some((text) => text.includes('图解加载失败')), broken.figureMissing)
  check('after: no broken <img> stays inside a .cn-figure', await evaluate(`[...document.querySelectorAll('.cn-figure img')].filter((img) => img.complete && img.naturalWidth === 0).length === 0`), true)
  await send('Network.setBlockedURLs', { urls: [] })

  /* 14. Mobile 390: single column, drawer TOC, no horizontal overflow; Esc closes drawer. */
  await viewport(390, 900)
  await navigate(afterOrigin + '/sokonanoda-notes-view?layout=full')
  state = await read()
  afterStates['mobile-390'] = state
  await shot('after-390.png')
  check('after 390: single column + TOC collapsed into drawer', state.shellDisplay === 'block' && state.tocVisible === false, { shell: state.shellDisplay, toc: state.tocVisible })
  check('after 390: no horizontal overflow', state.scrollWidth <= state.innerWidth, { scrollWidth: state.scrollWidth, innerWidth: state.innerWidth })
  await click('#cn-toc-btn')
  await sleep(200)
  const drawer = await read()
  afterStates['mobile-390-toc'] = { tocVisible: drawer.tocVisible, tocDisplay: drawer.tocDisplay, url: drawer.url }
  await shot('after-390-toc.png')
  check('after 390: 目录 opens the TOC drawer', drawer.tocVisible === true && drawer.tocDisplay !== 'none', drawer.tocDisplay)
  await key('Escape')
  await sleep(200)
  const closed = await read()
  check('after 390: Esc closes the TOC drawer', closed.tocVisible === false, closed.tocVisible)

  /* 15. 900x1200 at exactly the 880 breakpoint: two columns (same viewport as before-900). */
  await viewport(900, 1200)
  await navigate(afterOrigin + '/sokonanoda-notes-view?layout=full')
  state = await read()
  afterStates['desktop-900'] = state
  await shot('after-900.png')
  check('after 900: ≥880px keeps two columns', state.shellDisplay === 'grid' && state.tocPosition === 'sticky', { shell: state.shellDisplay, toc: state.tocPosition })
}

try {
  await Promise.all([
    startServer(BEFORE_PLUGIN, DATA_BEFORE, PORT_BEFORE),
    startServer(path.join(REPO, 'dsh/plugins/sokonanoda-dsh'), DATA_AFTER, PORT_AFTER),
  ])
  const ws = await connectChrome()
  wire(ws)
  await send('Page.enable')
  await send('Runtime.enable')
  await runBefore()
  await runAfter()
} catch (error) {
  failures.push('capture crashed: ' + String(error && error.stack ? error.stack : error))
  console.error(error)
} finally {
  const generatedAt = new Date().toISOString()
  fs.writeFileSync(path.join(DIR, 'before-verify.json'), JSON.stringify({ side: 'before', commit: 'origin/main a3fd2ddc', generatedAt, fixture: fixture.expected, states: beforeStates }, null, 2), 'utf8')
  fs.writeFileSync(path.join(DIR, 'after-verify.json'), JSON.stringify({ side: 'after', commit: 'agent/resume-soko-merge-217-dcfb1045af6c', generatedAt, fixture: fixture.expected, states: afterStates, assertions: { passed: failures.length === 0, failures } }, null, 2), 'utf8')
  for (const child of servers) { try { child.kill('SIGKILL') } catch { /* gone */ } }
  try { chrome.kill('SIGKILL') } catch { /* gone */ }
  console.log(failures.length === 0 ? 'CAPTURE OK: all assertions passed' : 'CAPTURE FAILURES (' + failures.length + '):\n- ' + failures.join('\n- '))
  process.exitCode = failures.length === 0 ? 0 : 1
  setTimeout(() => process.exit(process.exitCode), 300)
}
