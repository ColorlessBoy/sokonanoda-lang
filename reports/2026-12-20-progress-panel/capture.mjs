/**
 * #349 Before/After real-application evidence: right-sidebar 「形式化证明」 learning-progress plugin.
 *
 * Starts two isolated DSH Web instances (separate DSH_HOME + SOKO_DSH_DATA under
 * /tmp, ports 3997/3998, CDP 9376) and drives each with headless Chrome over CDP
 * through the same learner actions on the new-session page:
 *
 *   expand right sidebar → guide ("开始", the same guide the `+` control opens)
 *   After only: click the 「形式化证明」 guide entry → progress iframe → board
 *   After only: `+` control → guide again (order check) → back to board
 *   After only: 1024×1000 narrow viewport (responsive check)
 *   After only: temporarily append 1 proof exercise to the workspace bank,
 *               wait for the 6 s poll to show 「题库更新啦！+1 道新题」, click
 *               「知道啦」, verify the banner stays gone, then restore the file
 *               byte-identically (sha256 + `git status --porcelain`).
 *
 *   Before = origin/main baseline worktree /tmp/pr349-before-wt (no progress plugin)
 *   After  = this worktree (progress plugin installed in the isolated profile)
 *
 * Both sides get the same seeded quiz state (data-<side>/quiz/default.json) and
 * the same profile patch (locale zh + model provider; no session is ever sent
 * on either side). The bank is read from the live repo files on each poll.
 *
 *   node reports/2026-12-20-progress-panel/capture.mjs
 *
 * Env overrides:
 *   PR349_BEFORE_WT   baseline worktree (default /tmp/pr349-before-wt)
 *   PR349_CAP         scratch dir for isolated homes/servers (default /tmp/pr349cap)
 *   CHROME            headless Chrome binary (default: Playwright cache below)
 *   DSH_BIN           dsh executable (default: `dsh` from PATH)
 */
import { spawn, execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(DIR, '../..')
const BEFORE_WT = process.env.PR349_BEFORE_WT || '/tmp/pr349-before-wt'
const CAP = process.env.PR349_CAP || '/tmp/pr349cap'
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const PORT_BEFORE = 3997
const PORT_AFTER = 3998
const CDP_PORT = 9376
const WIDE = { width: 1440, height: 1000 }
const NARROW = { width: 1024, height: 1000 }

/* Seed: one in-flight proof in unit ㉛, one solved proof + one solved code item,
 * a 3-day streak, and today's 20 XP. Dates are generated relative to the capture
 * day in Asia/Shanghai (+08:00) so reruns keep "今天"/streak semantics. */
const PROOF_SOLVED = 'set-theory/I.11/unit32-pointwise/pointwiseLe_trans'
const CODE_SOLVED = 'set-theory/I.11/unit28-set-algebra/sdiff_eq_inter_compl'
const CURRENT_QID = 'I.11.pointwise-2'
const ISSUED_PROOF = 'set-theory/I.11/unit31-monotone/monotone_comp'
const CURRENT_UNIT = '㉜ 函数空间上的逐点序'
const CURRENT_CHAPTER = 'I.11'
const PROOF_FILE_REL = 'courses/set-theory/knowledge/data/proof-exercises.json'
const PROBE_PROOF_ID = 'set-theory/I.11/unit32-pointwise/pr349_dynamic_probe'
const PROBE_PROOF_TITLE = '**动态题库探针（PR #349）**：新增一道证明题'
const TZ_OFFSET_MS = 8 * 3600 * 1000

/* Guide orders declared by the installed DSH 0.3.0-rc.2 packages / our plugin.
 * files = @deepseek-ai/dsh-client-ui-sidebar-files/src/client/definition.tsx:36
 * terminal = @deepseek-ai/dsh-client-ui-sidebar-terminal/src/client/index.ts:74
 * progress = dsh/plugins/sokonanoda-progress/client.js (read below at runtime)
 * (sokonanoda-dsh's class-notes entry uses 120, but it is not part of this profile.) */
const BUILTIN_GUIDE_ORDERS = { files: 10, terminal: 20 }

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const pad2 = (value) => String(value).padStart(2, '0')
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

/* ------------------------------------------------------------- check ledger */
const checks = []
function check(side, label, ok, detail) {
  const pass = ok === true
  checks.push({ side, label, ok: pass, detail: pass ? undefined : detail })
  return pass
}

const servers = []
const browserProcs = []
let pendingRestore = null
function cleanupSync() {
  if (typeof pendingRestore === 'function') {
    try { pendingRestore() } catch { /* best effort */ }
  }
  for (const child of browserProcs) { try { child.kill('SIGKILL') } catch { /* gone */ } }
  for (const child of servers) { try { child.kill('SIGKILL') } catch { /* gone */ } }
}
process.on('exit', cleanupSync)
process.on('SIGINT', () => { cleanupSync(); process.exit(130) })
process.on('SIGTERM', () => { cleanupSync(); process.exit(143) })

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 20000 }).trim()
}

/* --------------------------------------------------- seed + bank derivation */
function localStamp(nowMs, offsetDays, hhmm) {
  const day = new Date(nowMs + TZ_OFFSET_MS + offsetDays * 86400000)
  const [hour, minute] = hhmm.split(':').map(Number)
  return `${day.getUTCFullYear()}-${pad2(day.getUTCMonth() + 1)}-${pad2(day.getUTCDate())}T${pad2(hour)}:${pad2(minute)}:00+08:00`
}

function makeSeed(nowMs) {
  const at = (offsetDays, hhmm) => localStamp(nowMs, offsetDays, hhmm)
  return {
    version: 1,
    session: 'pr349-capture',
    order_mode: 'sequential',
    issued_qid: CURRENT_QID,
    issued_code: null,
    history: [
      { qid: 'I.11.pointwise-1', choice: 2, correct: true, at: at(-2, '09:00') },
      { qid: 'I.11.mono-1', choice: 1, correct: false, at: at(-2, '09:05') },
      { qid: 'I.11.pointwise-1', choice: 2, correct: true, at: at(-1, '09:00') },
      { qid: PROOF_SOLVED, kind: 'proof', stage: 3, solved: true, at: at(-1, '09:10') },
      { qid: 'I.11.pointwise-1', choice: 2, correct: true, at: at(0, '09:00') },
      { qid: 'I.11.mono-1', choice: 2, correct: true, at: at(0, '09:05') },
    ],
    proof_done: { [PROOF_SOLVED]: true },
    code_done: { [CODE_SOLVED]: true },
    issued_proof: ISSUED_PROOF,
    proof_body: ['unfold Monotone'],
    proof_stage: { [ISSUED_PROOF]: 1 },
    proof_skipped: [],
  }
}

/** Independently count the live repo bank (questions / proof / non-proof code). */
function rawBank(repoRoot) {
  const read = (rel) => JSON.parse(fs.readFileSync(path.join(repoRoot, rel), 'utf8'))
  const questions = read('courses/set-theory/knowledge/data/questions.json').questions || []
  const proofs = read('courses/set-theory/knowledge/data/proof-exercises.json').exercises || []
  const localCode = read('courses/set-theory/knowledge/data/code-exercises.json').exercises || []
  const datasetCode = read('courses/exercise-dataset/data/set-theory.json').exercises || []
  const proofIds = new Set(proofs.map((item) => item.id))
  const seenCode = new Set()
  const codeItems = []
  for (const item of [...datasetCode, ...localCode]) {
    if (item === null || typeof item !== 'object' || typeof item.id !== 'string' || item.id === '' || seenCode.has(item.id)) continue
    seenCode.add(item.id)
    if (proofIds.has(item.id)) continue
    codeItems.push(item)
  }
  const kinds = { choice: 0, short: 0, explain: 0 }
  for (const item of questions) {
    if (item === null || typeof item !== 'object' || typeof item.id !== 'string' || item.id === '') continue
    const kind = item.kind === 'short' || item.kind === 'explain' ? item.kind : 'choice'
    kinds[kind] += 1
  }
  const unitOf = (item) => String(item.unit || '').replace(/^单元\s*/, '').trim()
  const inChapter = (item) => item.chapter === CURRENT_CHAPTER
  const inUnit = (item) => inChapter(item) && unitOf(item) === CURRENT_UNIT
  const unitProofIds = proofs.filter(inUnit).map((item) => item.id)
  const unitCodeIds = codeItems.filter(inUnit).map((item) => item.id)
  const unitProofTotal = unitProofIds.length
  const unitCodeTotal = unitCodeIds.length
  const chapterI11 = questions.filter(inChapter).length + proofs.filter(inChapter).length + codeItems.filter(inChapter).length
  const chapterProofCode = {}
  for (const item of proofs) {
    const key = item.chapter || ''
    const row = chapterProofCode[key] || (chapterProofCode[key] = { proof: 0, code: 0 })
    row.proof += 1
  }
  for (const item of codeItems) {
    const key = item.chapter || ''
    const row = chapterProofCode[key] || (chapterProofCode[key] = { proof: 0, code: 0 })
    row.code += 1
  }
  return {
    source: {
      questions: 'courses/set-theory/knowledge/data/questions.json',
      proof: 'courses/set-theory/knowledge/data/proof-exercises.json',
      codeLocal: 'courses/set-theory/knowledge/data/code-exercises.json',
      codeDataset: 'courses/exercise-dataset/data/set-theory.json',
    },
    questions: kinds.choice + kinds.short + kinds.explain,
    choice: kinds.choice,
    short: kinds.short,
    explain: kinds.explain,
    open: kinds.short + kinds.explain,
    proof: proofs.length,
    code: codeItems.length,
    total: kinds.choice + kinds.short + kinds.explain + proofs.length + codeItems.length,
    proofIds: [...proofIds],
    unitProofIds,
    unitCodeIds,
    unitProofTotal,
    unitCodeTotal,
    chapterI11,
    chapterProofCode,
  }
}

/** Recompute the UI's documented numbers from seed + bank (independent of DOM). */
function deriveExpectations(seed, bank, nowMs) {
  const proofIds = new Set(bank.proofIds)
  const dayInTz = (value) => {
    const d = new Date(new Date(value).getTime() + TZ_OFFSET_MS)
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
  }
  const shiftDay = (stamp, delta) => {
    const [y, m, d] = stamp.split('-').map(Number)
    const date = new Date(Date.UTC(y, m - 1, d + delta))
    return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
  }
  const today = dayInTz(nowMs)
  const days = Array.from({ length: 7 }, (_, index) => shiftDay(today, -(6 - index)))
  const perDay = new Map(days.map((day) => [day, { xp: 0, answered: 0, correct: 0 }]))
  const daySet = new Set()
  let xpTotal = 0
  let choiceAnswered = 0
  let choiceCorrect = 0
  for (const entry of seed.history) {
    const isProof = entry.kind === 'proof'
    const isCode = entry.kind === 'code'
    const xp = isProof ? (entry.solved === true ? 40 : 0) : isCode ? (entry.correct === true || entry.solved === true ? 30 : 0) : (entry.correct === true ? 10 : 2)
    xpTotal += xp
    if (!isProof && !isCode) {
      choiceAnswered += 1
      if (entry.correct === true) choiceCorrect += 1
    }
    const stamp = entry.at ? dayInTz(entry.at) : ''
    if (stamp) daySet.add(stamp)
    if (stamp && perDay.has(stamp)) {
      const row = perDay.get(stamp)
      row.xp += xp
      row.answered += 1
      if (entry.correct === true || entry.solved === true) row.correct += 1
    }
  }
  const proofSolved = Object.entries(seed.proof_done || {}).filter(([id, value]) => value === true && proofIds.has(id)).length
  const codeSolved = Object.entries(seed.code_done || {}).filter(([id, value]) => value === true && !proofIds.has(id)).length
  xpTotal += codeSolved * 30
  let cursor = daySet.has(today) ? today : (daySet.has(shiftDay(today, -1)) ? shiftDay(today, -1) : '')
  let current = 0
  while (cursor !== '' && daySet.has(cursor)) { current += 1; cursor = shiftDay(cursor, -1) }
  let longest = 0
  let run = 0
  let previous = ''
  for (const stamp of [...daySet].sort()) {
    run = previous !== '' && shiftDay(previous, 1) === stamp ? run + 1 : 1
    if (run > longest) longest = run
    previous = stamp
  }
  const todayRow = perDay.get(today)
  const level = Math.floor(xpTotal / 250) + 1
  const levelXp = xpTotal % 250
  const titles = ['新手上路', '好奇学徒', '逻辑学徒', '证明新星', '集合达人', '定理猎手', '公理探险家', '序数旅人', '基数大师', '无穷舵手', '超穷旅人', '定理宗师']
  const weekXp = days.map((day) => perDay.get(day).xp)
  return {
    xpTotal,
    level,
    levelTitle: titles[Math.min(level - 1, titles.length - 1)],
    levelXp,
    levelRemaining: 250 - levelXp,
    levelPct: Math.round((levelXp / 250) * 100),
    xpToday: todayRow.xp,
    dailyGoalXp: 50,
    goalPct: Math.round((todayRow.xp / 50) * 100),
    goalRemaining: Math.max(0, 50 - todayRow.xp),
    answeredToday: todayRow.answered,
    streakDays: current,
    streakLongest: longest,
    activeToday: daySet.has(today),
    answered: choiceAnswered,
    correct: choiceCorrect,
    accuracyPct: Math.round((choiceCorrect / choiceAnswered) * 100),
    proofSolved,
    codeSolved,
    weekXpTotal: weekXp.reduce((sum, value) => sum + value, 0),
    weekXp,
    today,
    weekDays: days,
    unitProofSolved: Object.entries(seed.proof_done || {}).filter(([id, value]) => value === true && bank.unitProofIds.includes(id)).length,
    unitCodeSolved: Object.entries(seed.code_done || {}).filter(([id, value]) => value === true && bank.unitCodeIds.includes(id)).length,
  }
}

/* ------------------------------------------------------- isolated DSH homes */
function prepareHome(side, worktree, addPlugin) {
  const home = path.join(CAP, `home-${side}`)
  const data = path.join(CAP, `data-${side}`)
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(path.join(data, 'quiz'), { recursive: true })
  const credSrc = path.join(os.homedir(), '.dsh/.credentials.yaml')
  fs.copyFileSync(credSrc, path.join(home, '.credentials.yaml'))
  fs.chmodSync(path.join(home, '.credentials.yaml'), 0o600)
  const env = { ...process.env, DSH_HOME: home }
  const run = (args, logName) => {
    const logPath = path.join(CAP, logName)
    const out = fs.openSync(logPath, 'w')
    try {
      execFileSync(DSH_BIN, args, { cwd: worktree, env, stdio: ['ignore', out, out], timeout: 300000 })
    } catch (error) {
      const tail = fs.readFileSync(logPath, 'utf8').slice(-2000)
      throw new Error(`dsh ${args.join(' ')} (${side}) failed: ${error.message}\n${tail}`)
    } finally {
      fs.closeSync(out)
    }
  }
  run(['plugin', '--profile', 'web', 'install'], `${side}-plugin-install.log`)
  if (addPlugin) run(['plugin', '--profile', 'web', 'add', addPlugin], `${side}-plugin-add.log`)
  const profileDir = path.join(home, 'profiles/web')
  fs.writeFileSync(path.join(profileDir, 'cordis.patch.yml'), PROFILE_PATCH, 'utf8')
  const pkg = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'))
  return { home, data, profileDir, bundles: (pkg.dsh && pkg.dsh.profile && pkg.dsh.profile.bundles) || [] }
}

/* Same patch as reports/2026-12-20-nested-layer-params/capture.mjs: zh locale +
 * the owner's pool config. No session is created; the provider is never called. */
const PROFILE_PATCH = `- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      opencode-go-pool:
        displayName: OpenCode Go 统一账号池
        apiKeyEnv: MRA_RELAY_TOKEN
        api: openai-completions
        baseURL: http://127.0.0.1:8790/v1
        reasoning: high
        headers:
          x-opencode-session: dsh-penglingwei
        models:
          - id: deepseek-v4.1-flash
            contextWindow: 1000000
            maxTokens: 384000
            compat:
              thinkingFormat: deepseek
              maxTokensField: max_tokens
              requiresReasoningContentOnAssistantMessages: true
            reasoningEfforts:
              off: null
              low: low
              high: high
              max: max

- id: agent-default-model
  name: '@deepseek-ai/dsh-agent-default-model'
  config:
    provider: opencode-go-pool
    model: deepseek-v4.1-flash
    reasoningEffort: max

- id: locale
  name: '@deepseek-ai/dsh-client-locale'
  config:
    preference: zh
`

async function startServer(side, worktree, home, data, port, extraEnv) {
  const credText = fs.readFileSync(path.join(home, '.credentials.yaml'), 'utf8')
  const tokenMatch = credText.match(/^\s+MRA_RELAY_TOKEN:\s*(\S+)\s*$/m)
  if (tokenMatch === null) throw new Error('MRA_RELAY_TOKEN missing from credentials')
  const logPath = path.join(CAP, `${side}-server.log`)
  const out = fs.openSync(logPath, 'w')
  const env = {
    ...process.env,
    DSH_HOME: home,
    SOKO_DSH_DATA: data,
    MRA_RELAY_TOKEN: tokenMatch[1],
    LANG: 'zh_CN.UTF-8',
    ...extraEnv,
  }
  const child = spawn(DSH_BIN, ['--profile', 'web', '--no-open', '--port', String(port)], {
    cwd: worktree, env, stdio: ['ignore', out, out],
  })
  servers.push(child)
  let log = ''
  const re = new RegExp(`http://127\\.0\\.0\\.1:${port}/\\?token=([A-Za-z0-9_-]+)`)
  for (let i = 0; i < 160; i += 1) {
    log = fs.readFileSync(logPath, 'utf8')
    const match = log.match(re)
    if (match !== null) return { child, url: `http://127.0.0.1:${port}/?token=${match[1]}`, logPath }
    if (child.exitCode !== null) throw new Error(`dsh web (${side}) exited early: ` + log.slice(-1200))
    await sleep(250)
  }
  throw new Error(`dsh web (${side}) did not print its token URL: ` + log.slice(-1200))
}

/* -------------------------------------------------------------- CDP driver */
function launchBrowser(side) {
  const dir = path.join(CAP, `chrome-${side}`)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const chrome = spawn(CHROME, [
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${dir}`, '--no-first-run', '--disable-gpu',
    '--hide-scrollbars', '--force-device-scale-factor=1', '--window-size=1440,1000', '--lang=zh-CN', 'about:blank',
  ], { stdio: 'ignore' })
  browserProcs.push(chrome)
  return chrome
}

async function closeBrowser(browser) {
  try { browser.kill('SIGKILL') } catch { /* gone */ }
  await new Promise((resolve) => {
    let done = false
    const finish = () => { if (!done) { done = true; resolve() } }
    browser.once('exit', finish)
    setTimeout(finish, 2500)
  })
  /* Wait for the CDP port to close so the next side's Chrome can bind it. */
  for (let i = 0; i < 50; i += 1) {
    try {
      await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`, { signal: AbortSignal.timeout(400) })
      await sleep(100)
    } catch { break }
  }
  await sleep(250)
}

async function connectChrome() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`, { signal: AbortSignal.timeout(800) })).json()
      const page = list.find((entry) => entry.type === 'page')
      if (page !== undefined) {
        const ws = new WebSocket(page.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
        return ws
      }
    } catch { /* retry */ }
    await sleep(150)
  }
  throw new Error('Chrome CDP did not come up')
}

function makeDriver(ws) {
  const pending = new Map()
  const eventWaiters = []
  const events = []
  let nextId = 1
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
    events.push(message)
    for (let index = eventWaiters.length - 1; index >= 0; index -= 1) {
      if (eventWaiters[index].method === message.method) {
        eventWaiters.splice(index, 1)[0].resolve(message.params)
      }
    }
  }
  const send = (method, params = {}) => {
    const id = nextId++
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }
  const once = (method, timeoutMs = 25000) => new Promise((resolve, reject) => {
    const waiter = { method, resolve }
    eventWaiters.push(waiter)
    setTimeout(() => {
      const index = eventWaiters.indexOf(waiter)
      if (index >= 0) { eventWaiters.splice(index, 1); reject(new Error('timeout waiting ' + method)) }
    }, timeoutMs)
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true })
    if (result.exceptionDetails !== undefined) {
      throw new Error('evaluate failed: ' + JSON.stringify(result.exceptionDetails.exception?.description || result.exceptionDetails.text))
    }
    return result.result.value
  }
  const navigate = async (url) => {
    const loaded = once('Page.loadEventFired')
    await send('Page.navigate', { url })
    try { await loaded } catch { /* SPA can still be driven after a missed load event */ }
    await sleep(900)
    try { await evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true') } catch { /* ignore */ }
    await sleep(300)
  }
  const shot = async (name) => {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    fs.writeFileSync(path.join(DIR, name), Buffer.from(result.data, 'base64'))
  }
  const waitFor = async (expression, timeoutMs = 20000) => {
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      try { if (await evaluate(expression) === true) return Date.now() - started } catch { /* context may be mid-swap */ }
      await sleep(200)
    }
    return -1
  }
  return { send, evaluate, navigate, shot, waitFor, events }
}

/* --------------------------------------------- browser-side read expressions */
const ERROR_COLLECTOR = `(() => {
  window.__pr349Errors = [];
  window.addEventListener('error', function (e) { try { window.__pr349Errors.push(String((e && (e.message || (e.error && e.error.message))) || 'error')) } catch (_) {} });
  window.addEventListener('unhandledrejection', function (e) { try { window.__pr349Errors.push('unhandledrejection: ' + String((e && e.reason && (e.reason.message || e.reason)) || 'rejection')) } catch (_) {} });
})()`

const READ_GUIDE = `(() => {
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] };
  const entries = [...document.querySelectorAll('[data-sidebar-right-guide-entry]')].map((el) => {
    const lines = (el.innerText || '').trim().split(/\\n+/).map((s) => s.trim()).filter(Boolean);
    const r = el.getBoundingClientRect();
    return { kind: el.getAttribute('data-sidebar-right-guide-entry'), title: lines[0] || '', description: lines.slice(1).join(' | '), lines, rect: rectOf(el), centerY: Math.round(r.top + r.height / 2) };
  });
  const guideEl = document.querySelector('[data-sidebar-right-guide]');
  const openEl = document.querySelector('[data-sidebar-right-open="true"]');
  const panelEl = document.querySelector('[data-sidebar-right-open]');
  const allTabs = [...document.querySelectorAll('[data-sidebar-right-tab]')];
  return {
    open: openEl !== null,
    guidePresent: guideEl !== null,
    panelRect: panelEl ? rectOf(panelEl) : null,
    guideRect: guideEl ? rectOf(guideEl) : null,
    entries,
    entryKinds: entries.map((e) => e.kind),
    guideText: guideEl ? guideEl.innerText : '',
    hasMoreTools: guideEl !== null && guideEl.innerText.includes('更多工具'),
    tabTitles: allTabs.filter((el) => el.tagName === 'SPAN').map((el) => (el.innerText || '').trim()),
    tabRaw: allTabs.map((el) => (el.innerText || '').trim().split(/\\n+/)[0]),
    addTabPresent: document.querySelector('[data-dockkit-add-tab]') !== null,
    iframes: [...document.querySelectorAll('iframe')].map((f) => ({ src: f.getAttribute('src'), marker: f.getAttribute('data-sokonanoda-progress') })),
    progressMarkers: document.querySelectorAll('[data-sokonanoda-progress]').length,
    bodyHasFormalProof: (document.body.innerText || '').includes('形式化证明'),
    viewport: { width: window.innerWidth, height: window.innerHeight },
    theme: { source: document.documentElement.getAttribute('data-ds-theme-source'), dark: window.matchMedia('(prefers-color-scheme: dark)').matches },
    locale: { htmlLang: document.documentElement.lang || '', navigator: navigator.language || '' },
    errors: { top: (window.__pr349Errors || []).slice(), collector: Array.isArray(window.__pr349Errors) },
  };
})()`

const READ_BOARD = `(() => {
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] };
  const frame = document.querySelector('[data-sokonanoda-progress="frame"]');
  const panel = document.querySelector('[data-sokonanoda-progress="panel"]');
  const out = { framePresent: frame !== null, panelPresent: panel !== null };
  if (!frame || !frame.contentDocument) { out.missing = true; return out; }
  const d = frame.contentDocument;
  const w = frame.contentWindow;
  const q = (sel) => d.querySelector(sel);
  const all = (sel) => [...d.querySelectorAll(sel)];
  const t = (sel) => { const el = q(sel); return el ? el.innerText.trim() : null };
  const lines = (sel) => { const el = q(sel); return el ? el.innerText.trim().split(/\\n+/).map((s) => s.trim()).filter(Boolean) : null };
  const lineList = (el) => el.innerText.trim().split(/\\n+/).map((s) => s.trim()).filter(Boolean);
  const app = q('#pv-app');
  const fr = frame.getBoundingClientRect();
  const hero = q('.pv-hero');
  const stats = q('.pv-stats');
  const bankGrid = q('.pv-bank-grid');
  const cs = w.getComputedStyle;
  const allTabs = [...document.querySelectorAll('[data-sidebar-right-tab]')];
  out.frame = { src: frame.getAttribute('src'), marker: frame.getAttribute('data-sokonanoda-progress'), rect: rectOf(frame), panelRect: panel ? rectOf(panel) : null };
  out.iframeReady = app !== null && app.getAttribute('data-ready') === '1';
  out.revision = app ? app.getAttribute('data-revision') : null;
  out.title = d.title;
  out.headings = { pvTitle: t('.pv-title'), pvSub: t('.pv-sub') };
  out.live = t('.pv-live-text');
  out.liveTime = t('.pv-live-time');
  out.banner = q('[data-pv-banner]') ? lineList(q('[data-pv-banner]')) : null;
  out.hero = {
    speechTitle: t('.pv-speech-title'), speechSub: t('.pv-speech-sub'),
    pills: all('.pv-pill-text').map((el) => el.innerText.trim()),
    ringNum: t('.pv-ring-num'), ringUnit: t('.pv-ring-unit'), goalLabel: t('.pv-goal-label'),
  };
  out.stats = all('.pv-stat').map(lineList);
  out.bank = {
    totalText: t('.pv-bank-total'),
    totalDataCount: q('.pv-bank-total') ? q('.pv-bank-total').getAttribute('data-count') : null,
    updated: t('.pv-bank-updated'),
    cells: all('.pv-bank-cell').map(lineList),
    chapterCurrent: q('.pv-chapter-mini.is-current') ? lineList(q('.pv-chapter-mini.is-current')) : null,
    chapterCount: all('.pv-chapter-mini').length,
  };
  out.path = {
    progress: t('.pv-path-progress'),
    currentPill: lines('.pv-chapters .pv-chapter-pill.is-current'),
    chapterHead: lines('.pv-path-chapter'),
    summary: lines('.pv-chapter-summary'),
    currentNode: t('.pv-node-wrap.is-current .pv-node-label'),
    currentStart: t('.pv-node-wrap.is-current .pv-node-start'),
    unitDetail: lines('.pv-unit-detail'),
    unitDetailAttr: q('.pv-unit-detail') ? q('.pv-unit-detail').getAttribute('data-pv-unit-detail') : null,
    unitMetaSpans: all('.pv-unit-meta span').map((el) => el.innerText.trim()),
    unitNote: t('.pv-unit-note'),
    unitNoteAttr: q('.pv-unit-note') ? q('.pv-unit-note').getAttribute('data-pv-unit-note') : null,
  };
  out.embedded = (() => {
    try {
      const node = q('#pv-data');
      const json = node ? JSON.parse(node.textContent) : null;
      if (!json || json.ok !== true) return { parseError: 'missing or not ok' };
      const units = {};
      for (const [chapter, rows] of Object.entries((json.path && json.path.unitsByChapter) || {})) {
        units[chapter] = (rows || []).map((row) => ({ unit: row.unit, proofSolved: row.proofSolved, proofTotal: row.proofTotal, codeSolved: row.codeSolved, codeTotal: row.codeTotal }));
      }
      return {
        revision: json.bank && json.bank.revision,
        counts: json.bank && json.bank.counts,
        unattributedByChapter: (json.path && json.path.unattributedByChapter) || {},
        units,
        currentUnit: json.path && json.path.currentUnit,
      };
    } catch (error) { return { parseError: String(error && error.message ? error.message : error) }; }
  })();
  out.week = {
    title: t('#pv-week-title'),
    weekXpLine: lines('.pv-week-foot'),
    cols: all('.pv-week-col').map(lineList),
    aria: q('.pv-week') ? q('.pv-week').getAttribute('aria-label') : null,
  };
  out.mastery = {
    title: t('#pv-mastery-title'),
    headText: q('#pv-mastery-title') && q('#pv-mastery-title').parentElement ? lineList(q('#pv-mastery-title').parentElement) : null,
    rows: all('.pv-progress-row').map(lineList),
    legend: q('.pv-kp-legend') ? lineList(q('.pv-kp-legend')) : null,
  };
  out.recent = all('.pv-recent-row').map(lineList);
  out.cards = all('.pv-card-title').map((el) => el.innerText.trim());
  out.bodyText = (d.body.innerText || '').slice(0, 4000);
  out.layout = {
    heroDisplay: hero ? cs(hero).display : null,
    statsDisplay: stats ? cs(stats).display : null,
    statsCols: stats ? cs(stats).gridTemplateColumns.split(' ').length : null,
    bankGridDisplay: bankGrid ? cs(bankGrid).display : null,
    bankGridCols: bankGrid ? cs(bankGrid).gridTemplateColumns.split(' ').length : null,
    heroRect: hero ? rectOf(hero) : null,
    narrowMedia480: w.matchMedia('(max-width: 480px)').matches,
  };
  out.overflow = {
    docScrollWidth: d.documentElement.scrollWidth, docClientWidth: d.documentElement.clientWidth,
    innerWidth: w.innerWidth, bodyScrollWidth: d.body.scrollWidth,
    appScrollWidth: app ? app.scrollWidth : null, appClientWidth: app ? app.clientWidth : null,
    scrollHeight: d.documentElement.scrollHeight, frameHeight: Math.round(fr.height),
  };
  out.top = {
    docScrollWidth: document.documentElement.scrollWidth, docClientWidth: document.documentElement.clientWidth,
    innerWidth: window.innerWidth, bodyScrollWidth: document.body.scrollWidth,
  };
  out.theme = { dark: w.matchMedia('(prefers-color-scheme: dark)').matches, appTheme: app ? app.getAttribute('data-theme') : null };
  out.sidebar = {
    open: document.querySelector('[data-sidebar-right-open="true"]') !== null,
    frameInsidePanel: frame.closest('[data-sidebar-right-panel]') !== null,
    frameInsideSession: frame.closest('[data-sidebar-right-session]') !== null,
    frameInsideOpen: frame.closest('[data-sidebar-right-open="true"]') !== null,
  };
  out.tabs = {
    titles: allTabs.filter((el) => el.tagName === 'SPAN').map((el) => (el.innerText || '').trim()),
    addTabPresent: document.querySelector('[data-dockkit-add-tab]') !== null,
  };
  out.errors = {
    top: (window.__pr349Errors || []).slice(),
    frame: (w.__pr349Errors || []).slice(),
    topCollector: Array.isArray(window.__pr349Errors),
    frameCollector: Array.isArray(w.__pr349Errors),
  };
  return out;
})()`

const ERRORS_READ = `(() => {
  const f = document.querySelector('[data-sokonanoda-progress="frame"]');
  let frame = null;
  let frameCollector = false;
  try { frameCollector = !!(f && f.contentWindow && Array.isArray(f.contentWindow.__pr349Errors)); frame = f && f.contentWindow ? (f.contentWindow.__pr349Errors || []).slice() : null } catch (e) { frame = ['collector-inaccessible: ' + String(e && e.message)] }
  return { top: (window.__pr349Errors || []).slice(), frame, topCollector: Array.isArray(window.__pr349Errors), frameCollector };
})()`

const FRAME_READY_EXPR = `(() => { const f = document.querySelector('[data-sokonanoda-progress="frame"]'); if (!f || !f.contentDocument) return false; const a = f.contentDocument.getElementById('pv-app'); return !!(a && a.getAttribute('data-ready') === '1' && f.contentDocument.querySelector('.pv-bank-total')) })()`
const BOARD_TOTAL_EXPR = `(() => { const f = document.querySelector('[data-sokonanoda-progress="frame"]'); if (!f || !f.contentDocument) return false; const el = f.contentDocument.querySelector('.pv-bank-total'); return !!(el && el.innerText.trim() === '${'__TOTAL__'}') })()`
const BANNER_PRESENT_EXPR = `(() => { const f = document.querySelector('[data-sokonanoda-progress="frame"]'); if (!f || !f.contentDocument) return false; return !!f.contentDocument.querySelector('[data-pv-banner]') })()`
const BANNER_GONE_EXPR = `(() => { const f = document.querySelector('[data-sokonanoda-progress="frame"]'); if (!f || !f.contentDocument) return false; return !f.contentDocument.querySelector('[data-pv-banner]') })()`
const ACK_EXPR = `(() => { const f = document.querySelector('[data-sokonanoda-progress="frame"]'); if (!f || !f.contentDocument) return false; const b = f.contentDocument.querySelector('[data-action="ack"]'); if (!b) return false; b.click(); return true })()`

const ATTACH_IFRAME_COLLECTOR = `(() => {
  const f = document.querySelector('[data-sokonanoda-progress="frame"]');
  if (!f || !f.contentWindow) return false;
  const w = f.contentWindow;
  if (Array.isArray(w.__pr349Errors)) return true;
  w.__pr349Errors = [];
  w.addEventListener('error', function (e) { try { w.__pr349Errors.push(String((e && (e.message || (e.error && e.error.message))) || 'error')) } catch (_) {} });
  w.addEventListener('unhandledrejection', function (e) { try { w.__pr349Errors.push('unhandledrejection: ' + String((e && e.reason && (e.reason.message || e.reason)) || 'rejection')) } catch (_) {} });
  return true;
})()`

/* ------------------------------------------------------------- shared flows */
async function dismissDialogs(d) {
  const clicked = []
  for (let i = 0; i < 8; i += 1) {
    const hit = await d.evaluate(`(() => {
      for (const btn of [...document.querySelectorAll('button')]) {
        const t = (btn.innerText || '').trim();
        if (['继续', 'Continue', '知道了', '开始使用', 'Get started'].includes(t)) { btn.click(); return t; }
      }
      return null;
    })()`)
    if (hit === null) break
    clicked.push(hit)
    await sleep(700)
  }
  return clicked
}

function summarizeConsole(events) {
  const errors = []
  const warnings = []
  let totalEvents = 0
  for (const ev of events) {
    totalEvents += 1
    if (ev.method === 'Runtime.exceptionThrown') {
      const details = ev.params && ev.params.exceptionDetails
      const text = String((details && (details.exception && (details.exception.description || details.exception.value))) || (details && details.text) || 'exception').slice(0, 400)
      errors.push({ source: 'exception', text })
    } else if (ev.method === 'Runtime.consoleAPICalled') {
      const type = ev.params && ev.params.type
      const text = ((ev.params && ev.params.args) || []).map((arg) => (arg.value !== undefined ? String(arg.value) : String(arg.description || ''))).join(' ').slice(0, 400)
      if (type === 'error' || type === 'assert') errors.push({ source: 'console.' + type, text })
      else if (type === 'warning') warnings.push({ source: 'console.warning', text })
    } else if (ev.method === 'Log.entryAdded') {
      const entry = (ev.params && ev.params.entry) || {}
      const record = { source: 'log.' + (entry.level || 'info'), text: String(entry.text || '').slice(0, 400), url: entry.url || '' }
      if (entry.level === 'error') errors.push(record)
      else warnings.push(record)
    }
  }
  return { totalEvents, errors, warnings, counts: { errors: errors.length, warnings: warnings.length } }
}

async function openSidebarGuide(d) {
  const expandWaitMs = await d.waitFor(`document.querySelector('[data-sidebar-right-expand]') !== null`, 20000)
  const expanded = await d.evaluate(`(() => { const el = document.querySelector('[data-sidebar-right-expand]'); if (!el) return false; el.click(); return true })()`)
  const guideWaitMs = await d.waitFor(`document.querySelector('[data-sidebar-right-guide]') !== null && document.querySelector('[data-sidebar-right-open="true"]') !== null`, 15000)
  await sleep(1100)
  try { await d.evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true') } catch { /* ignore */ }
  await sleep(300)
  return { expandWaitMs, expanded, guideWaitMs }
}

/** Drop the bulky embedded-model / body-text copies from secondary board views;
 * the full embedded model stays on `readings.board`, and every assertion that
 * needs unattributed buckets reads it from there. */
function compactView(view) {
  if (view === null || typeof view !== 'object') return view
  const copy = { ...view }
  delete copy.embedded
  delete copy.bodyText
  return copy
}

/* --------------------------------------------------------------- Before side */
async function captureBefore(url, dataDir) {
  const browser = launchBrowser('before')
  try {
    const ws = await connectChrome()
    const d = makeDriver(ws)
    await d.send('Page.enable')
    await d.send('Runtime.enable')
    await d.send('Log.enable')
    await d.send('Page.addScriptToEvaluateOnNewDocument', { source: ERROR_COLLECTOR })
    await d.send('Emulation.setDeviceMetricsOverride', { width: WIDE.width, height: WIDE.height, deviceScaleFactor: 1, mobile: false })
    await d.navigate(url)
    await sleep(1400)
    const dialogs = await dismissDialogs(d)
    const expand = await openSidebarGuide(d)
    const guide = await d.evaluate(READ_GUIDE)
    await d.shot('before-guide.png')
    await sleep(400)
    return {
      dialogs,
      expand,
      guide,
      console: summarizeConsole(d.events),
      seenFile: { path: 'data-before/progress/seen.json', exists: fs.existsSync(path.join(dataDir, 'progress', 'seen.json')) },
    }
  } finally {
    await closeBrowser(browser)
  }
}

/* ---------------------------------------------------------------- After side */
async function runDynamicBanner(d, dataDir, bank) {
  const proofPath = path.join(REPO, PROOF_FILE_REL)
  const result = {
    proofFile: PROOF_FILE_REL,
    addedId: PROBE_PROOF_ID,
    addedTitle: '动态题库探针（PR #349）：新增一道证明题',
    sha256Before: null,
    sha256WhileEdited: null,
    gitStatusBefore: null,
    edited: false,
    bannerWaitMs: -1,
    ackClicked: false,
    ackWaitMs: -1,
    bannerView: null,
    afterAckView: null,
    afterAckNextPollView: null,
    afterRestore: null,
    seen: null,
    seenPath: 'data-after/progress/seen.json',
    restore: null,
  }
  const backup = fs.readFileSync(proofPath)
  result.sha256Before = sha256(proofPath)
  result.gitStatusBefore = git(REPO, ['status', '--porcelain', '--', PROOF_FILE_REL])
  pendingRestore = () => {
    if (result.edited) {
      fs.writeFileSync(proofPath, backup)
      result.edited = false
      result.restore = {
        restoredByExitHook: true,
        sha256After: sha256(proofPath),
        byteIdentical: sha256(proofPath) === result.sha256Before,
      }
    }
  }
  try {
    if (result.gitStatusBefore !== '') {
      throw new Error(`${PROOF_FILE_REL} was already dirty before the temporary edit: ${result.gitStatusBefore}`)
    }
    const payload = JSON.parse(backup.toString('utf8'))
    const template = (payload.exercises || []).find((item) => item.id === 'set-theory/I.11/unit32-pointwise/pointwiseLe_trans')
    if (template === undefined) throw new Error('template proof exercise missing from bank')
    const probe = JSON.parse(JSON.stringify(template))
    probe.id = PROBE_PROOF_ID
    probe.title = PROBE_PROOF_TITLE
    probe.gloss = PROBE_PROOF_TITLE.replace(/\*\*/g, '')
    probe.prompt = '练习：**动态题库探针（PR #349）** —— 临时新增一道证明题以验证 6 秒轮询横幅；脚本结束前会按字节恢复题库。'
    probe.source = 'courses/set-theory/units/I.11/unit32-pointwise.sokonanoda:77'
    payload.exercises.push(probe)
    fs.writeFileSync(proofPath, JSON.stringify(payload, null, 2) + '\n', 'utf8')
    result.edited = true
    result.sha256WhileEdited = sha256(proofPath)

    result.bannerWaitMs = await d.waitFor(BANNER_PRESENT_EXPR, 15000)
    await sleep(900)
    result.bannerView = compactView(await d.evaluate(READ_BOARD))
    await d.shot('after-dynamic-banner.png')

    result.ackClicked = await d.evaluate(ACK_EXPR)
    result.ackWaitMs = await d.waitFor(BANNER_GONE_EXPR, 10000)
    await sleep(800)
    result.afterAckView = compactView(await d.evaluate(READ_BOARD))
    /* One full poll interval after the ack: the banner must not come back. */
    await sleep(6600)
    result.afterAckNextPollView = compactView(await d.evaluate(READ_BOARD))

    const seenPath = path.join(dataDir, 'progress', 'seen.json')
    if (fs.existsSync(seenPath)) {
      const seen = JSON.parse(fs.readFileSync(seenPath, 'utf8'))
      result.seen = { revision: seen.revision, at: seen.at, counts: seen.counts }
    }
  } catch (error) {
    result.error = String(error && error.message ? error.message : error)
  } finally {
    try {
      fs.writeFileSync(proofPath, backup)
      result.edited = false
      const shaAfter = sha256(proofPath)
      const gitAfter = git(REPO, ['status', '--porcelain', '--', PROOF_FILE_REL])
      result.restore = {
        sha256Before: result.sha256Before,
        sha256After: shaAfter,
        byteIdentical: shaAfter === result.sha256Before,
        gitStatusBefore: result.gitStatusBefore,
        gitStatusAfter: gitAfter,
        gitClean: gitAfter === '',
      }
    } catch (error) {
      result.restore = { error: String(error && error.message ? error.message : error) }
    } finally {
      pendingRestore = null
    }
  }
  if (result.restore && result.restore.byteIdentical === true) {
    try {
      const waitMs = await d.waitFor(`(() => {
        const f = document.querySelector('[data-sokonanoda-progress="frame"]');
        if (!f || !f.contentDocument) return false;
        const el = f.contentDocument.querySelector('.pv-bank-total');
        return !!(el && el.innerText.trim() === '${bank.total}' && !f.contentDocument.querySelector('[data-pv-banner]'));
      })()`, 10000)
      await sleep(500)
      const view = await d.evaluate(READ_BOARD)
      result.afterRestore = {
        waitMs,
        totalText: view.bank.totalText,
        live: view.live,
        banner: view.banner,
        cells: view.bank.cells,
      }
    } catch (error) {
      result.afterRestore = { error: String(error && error.message ? error.message : error) }
    }
  }
  return result
}

async function readUnitNote(d) {
  return d.evaluate(`(() => {
    const f = document.querySelector('[data-sokonanoda-progress="frame"]');
    if (!f || !f.contentDocument) return null;
    const doc = f.contentDocument;
    const q = (sel) => doc.querySelector(sel);
    const t = (sel) => { const el = q(sel); return el ? el.innerText.trim() : null };
    const lines = (sel) => { const el = q(sel); return el ? el.innerText.trim().split(/\\n+/).map((s) => s.trim()).filter(Boolean) : null };
    return {
      unitDetailAttr: q('.pv-unit-detail') ? q('.pv-unit-detail').getAttribute('data-pv-unit-detail') : null,
      unitDetail: lines('.pv-unit-detail'),
      unitMetaSpans: [...doc.querySelectorAll('.pv-unit-meta span')].map((el) => el.innerText.trim()),
      unitNote: t('.pv-unit-note'),
      unitNoteAttr: q('.pv-unit-note') ? q('.pv-unit-note').getAttribute('data-pv-unit-note') : null,
      chapterPill: lines('.pv-chapters .pv-chapter-pill.is-current'),
      bankChapterCurrent: lines('.pv-chapter-mini.is-current'),
    };
  })()`)
}

/**
 * The new `.pv-unit-note` (unattributed bank rows) and the `—` fallback only
 * render for chapters that actually have unattributed rows; I.11 is fully
 * attributed. Probe I.3 (13 proof / 93 code unattributed in this bank): its
 * first unit ⑧ 像与原像 shows the note, and its zero-own-total unit ⑩ 基数初步
 * shows `—` instead of `0/0`; then return to I.11 and scroll back to the top.
 */
async function runUnitNoteProbe(d) {
  const result = { clickedChapterI3: false, clickedUnit1: false, clickedChapterI11: false }
  result.clickedChapterI3 = await d.evaluate(`(() => {
    const f = document.querySelector('[data-sokonanoda-progress="frame"]');
    const el = f && f.contentDocument ? f.contentDocument.querySelector('.pv-chapter-mini[data-chapter="I.3"]') : null;
    if (!el) return false;
    el.click();
    return true;
  })()`)
  await sleep(1150)
  result.i3Unit0 = await readUnitNote(d)
  result.clickedUnit1 = await d.evaluate(`(() => {
    const f = document.querySelector('[data-sokonanoda-progress="frame"]');
    const el = f && f.contentDocument ? f.contentDocument.querySelector('.pv-nodes [data-unit="1"]') : null;
    if (!el) return false;
    el.click();
    return true;
  })()`)
  await sleep(900)
  result.i3ZeroUnit = await readUnitNote(d)
  result.clickedChapterI11 = await d.evaluate(`(() => {
    const f = document.querySelector('[data-sokonanoda-progress="frame"]');
    const el = f && f.contentDocument ? f.contentDocument.querySelector('.pv-chapter-mini[data-chapter="I.11"]') : null;
    if (!el) return false;
    el.click();
    return true;
  })()`)
  await sleep(1150)
  await d.evaluate(`(() => { const f = document.querySelector('[data-sokonanoda-progress="frame"]'); if (f && f.contentWindow) f.contentWindow.scrollTo(0, 0); return true })()`)
  await sleep(500)
  result.backToI11 = await readUnitNote(d)
  return result
}

async function captureAfter(url, dataDir, bank) {
  const browser = launchBrowser('after')
  try {
    const ws = await connectChrome()
    const d = makeDriver(ws)
    await d.send('Page.enable')
    await d.send('Runtime.enable')
    await d.send('Log.enable')
    await d.send('Page.addScriptToEvaluateOnNewDocument', { source: ERROR_COLLECTOR })
    await d.send('Emulation.setDeviceMetricsOverride', { width: WIDE.width, height: WIDE.height, deviceScaleFactor: 1, mobile: false })
    await d.navigate(url)
    await sleep(1400)
    const dialogs = await dismissDialogs(d)
    const expand = await openSidebarGuide(d)
    const guide = await d.evaluate(READ_GUIDE)
    await d.shot('after-guide.png')
    await sleep(400)

    /* Open 「形式化证明」 from the guide. */
    const entryClicked = await d.evaluate(`(() => {
      const el = document.querySelector('[data-sidebar-right-guide-entry="sokonanoda-progress"]');
      if (!el) return false;
      el.click();
      return true;
    })()`)
    const frameWaitMs = await d.waitFor(FRAME_READY_EXPR, 25000)
    const attachCollector = await d.evaluate(ATTACH_IFRAME_COLLECTOR)
    const totalWaitMs = await d.waitFor(BOARD_TOTAL_EXPR.replace('__TOTAL__', String(bank.total)), 15000)
    await sleep(2600)
    const board = await d.evaluate(READ_BOARD)
    await d.shot('after-board.png')

    /* New note / `—` fallback (unattributed bucket) on a chapter that has one. */
    const unitNoteProbe = await runUnitNoteProbe(d)

    /* The `+` control: after a content tab exists, clicking `+` opens the guide. */
    const plusClicked = await d.evaluate(`(() => {
      const el = document.querySelector('[data-dockkit-add-tab]');
      if (!el) return false;
      el.click();
      return true;
    })()`)
    await sleep(1100)
    const plusGuide = await d.evaluate(READ_GUIDE)
    if (plusGuide.entryKinds.includes('sokonanoda-progress')) {
      await d.evaluate(`(() => {
        const el = document.querySelector('[data-sidebar-right-guide-entry="sokonanoda-progress"]');
        if (el) el.click();
        return !!el;
      })()`)
      await d.waitFor(FRAME_READY_EXPR, 20000)
      await sleep(1500)
    }

    /* Narrow viewport (1024×1000): sidebar shrinks below the 480px hero breakpoint. */
    await d.send('Emulation.setDeviceMetricsOverride', { width: NARROW.width, height: NARROW.height, deviceScaleFactor: 1, mobile: false })
    await sleep(1700)
    const narrow = compactView(await d.evaluate(READ_BOARD))
    await d.shot('after-board-narrow.png')

    /* Back to the wide viewport for the dynamic-bank banner. */
    await d.send('Emulation.setDeviceMetricsOverride', { width: WIDE.width, height: WIDE.height, deviceScaleFactor: 1, mobile: false })
    await sleep(1400)
    const dynamic = await runDynamicBanner(d, dataDir, bank)
    const finalErrors = await d.evaluate(ERRORS_READ)

    return {
      dialogs,
      expand,
      guide,
      entryClicked,
      frameWaitMs,
      totalWaitMs,
      attachCollector,
      board,
      unitNoteProbe,
      plusClicked,
      plusGuide,
      narrow,
      dynamic,
      finalErrors,
      console: summarizeConsole(d.events),
    }
  } finally {
    await closeBrowser(browser)
  }
}

/* -------------------------------------------------------------- assertions */
function runAssertions(beforeResult, afterResult, bank, derived, guideOrders, nowMs) {
  /* Before (origin/main): guide open, built-in entries only, no progress plugin. */
  const bg = beforeResult.guide
  check('before', 'before guide is open on the right sidebar', bg.open === true && bg.guidePresent === true && bg.panelRect !== null && bg.panelRect[2] >= 300, { open: bg.open, guidePresent: bg.guidePresent, panelRect: bg.panelRect })
  check('before', 'before guide lists only the built-in entries files, terminal', JSON.stringify(bg.entryKinds) === JSON.stringify(['files', 'terminal']) && bg.hasMoreTools === true, { entryKinds: bg.entryKinds, entries: bg.entries, hasMoreTools: bg.hasMoreTools })
  check('before', 'before guide has no 形式化证明 / sokonanoda-progress entry', !bg.entryKinds.includes('sokonanoda-progress') && !bg.entries.some((entry) => entry.kind === 'sokonanoda-progress' || entry.title === '形式化证明'), { entryKinds: bg.entryKinds, entries: bg.entries })
  check('before', 'before guide text has no 形式化证明', !bg.guideText.includes('形式化证明'), bg.guideText)
  check('before', 'before page has no progress plugin markers or view iframe', bg.progressMarkers === 0 && bg.iframes.filter((frame) => String(frame.src || '').includes('sokonanoda-progress')).length === 0 && bg.bodyHasFormalProof === false, { progressMarkers: bg.progressMarkers, iframes: bg.iframes, bodyHasFormalProof: bg.bodyHasFormalProof })
  check('before', 'before run leaves no progress seen snapshot', beforeResult.seenFile.exists === false, beforeResult.seenFile)
  check('before', 'before page has no JS exceptions or console errors', beforeResult.console.counts.errors === 0 && bg.errors.top.length === 0 && bg.errors.collector === true, { console: beforeResult.console, errors: bg.errors })

  /* After: guide adds 「形式化证明」 at order 24 (files 10 → terminal 20 → progress 24). */
  const ag = afterResult.guide
  const b = afterResult.board
  const n = afterResult.narrow
  const plus = afterResult.plusGuide
  const dyn = afterResult.dynamic
  const expectedGuideKinds = ['files', 'terminal', 'sokonanoda-progress']
  const progressEntry = ag.entries.find((entry) => entry.kind === 'sokonanoda-progress')
  check('after', 'after guide is open on the right sidebar', ag.open === true && ag.guidePresent === true && ag.panelRect !== null && ag.panelRect[2] >= 300, { open: ag.open, guidePresent: ag.guidePresent, panelRect: ag.panelRect })
  check('after', 'after guide lists sokonanoda-progress entry titled 形式化证明', progressEntry !== undefined && progressEntry.title === '形式化证明' && progressEntry.description.includes('学习进度看板') && progressEntry.description.includes('动态题库'), { entries: ag.entries })
  check('after', 'after guide order is files(10) → terminal(20) → 形式化证明(24)', JSON.stringify(ag.entryKinds) === JSON.stringify(expectedGuideKinds) && ag.entries.every((entry, index) => index === 0 || ag.entries[index - 1].centerY < entry.centerY) && guideOrders['sokonanoda-progress'] === 24 && guideOrders.files === 10 && guideOrders.terminal === 20, { entryKinds: ag.entryKinds, declaredOrders: guideOrders, centers: ag.entries.map((entry) => entry.centerY) })
  check('after', 'after + control opens the same guide with the same entries', afterResult.plusClicked === true && plus.entryKinds.includes('sokonanoda-progress') && JSON.stringify(plus.entryKinds) === JSON.stringify(expectedGuideKinds) && plus.guidePresent === true, { clicked: afterResult.plusClicked, entryKinds: plus.entryKinds, tabs: plus.tabTitles, guidePresent: plus.guidePresent })

  /* After: tab opened from the guide; iframe panel sits inside the right sidebar. */
  check('after', 'after progress tab is opened from the guide and hosts the view iframe', afterResult.entryClicked === true && b.framePresent === true && b.panelPresent === true && b.frame.src === '/sokonanoda-progress-view' && b.frame.marker === 'frame' && b.sidebar.open === true && b.sidebar.frameInsidePanel === true && b.sidebar.frameInsideSession === true && b.sidebar.frameInsideOpen === true, { entryClicked: afterResult.entryClicked, frame: b.frame, sidebar: b.sidebar })
  check('after', 'after board iframe is ready and titled 形式化证明', b.iframeReady === true && b.title === '形式化证明 · 学习进度' && b.headings.pvTitle === '形式化证明' && b.headings.pvSub === '学习进度 · 动态题库' && b.frame.rect[2] >= 500 && b.frame.rect[2] <= 720 && b.frame.rect[3] >= 800 && afterResult.frameWaitMs >= 0, { iframeReady: b.iframeReady, title: b.title, headings: b.headings, frame: b.frame, frameWaitMs: afterResult.frameWaitMs, totalWaitMs: afterResult.totalWaitMs })

  /* After: dynamic bank counts (live repo bank + DOM). */
  check('after', 'after bank counts match the live repo bank (1938 + 221 + 695 = 2854)', bank.questions === 1938 && bank.proof === 221 && bank.code === 695 && bank.total === 2854 && b.bank.totalText === '2854' && b.bank.totalDataCount === '2854' && Number(b.bank.cells[0][1]) + Number(b.bank.cells[1][1]) + Number(b.bank.cells[2][1]) === 2854, { expectedBank: { questions: bank.questions, proof: bank.proof, code: bank.code, total: bank.total, choice: bank.choice, short: bank.short, explain: bank.explain }, dom: { totalText: b.bank.totalText, totalDataCount: b.bank.totalDataCount, cells: b.bank.cells } })
  check('after', 'after bank cells show 1938 / 221 / 695 with split text', JSON.stringify(b.bank.cells) === JSON.stringify([
    ['选择 / 开放', String(bank.questions), `选择 ${bank.choice} · 开放 ${bank.open}`],
    ['证明题', String(bank.proof), '已解 1 · 进行中'],
    ['代码题', String(bank.code), '已解 1 · 不含证明题'],
  ]), { cells: b.bank.cells, expected: { questions: bank.questions, choice: bank.choice, short: bank.short, explain: bank.explain, open: bank.open, proof: bank.proof, code: bank.code } })
  check('after', 'after live strip shows 2854 and no pending-ack banner', b.live === '动态题库实时同步 · 共 2854 题' && b.banner === null && b.bank.chapterCurrent !== null && b.bank.chapterCurrent.join(' ').includes('I.11') && b.bank.chapterCount >= 20, { live: b.live, banner: b.banner, chapterCurrent: b.bank.chapterCurrent, chapterCount: b.bank.chapterCount })

  /* After: current chapter/unit + per-unit proof/code counts. */
  const unitDetail = (b.path.unitDetail || []).join(' ')
  check('after', 'after current chapter/unit is I.11 · ㉜ 函数空间上的逐点序', b.path.currentNode === CURRENT_UNIT && b.path.currentStart === '从这里继续' && b.path.unitDetailAttr === CURRENT_UNIT && (b.path.currentPill || []).join(' ').includes(CURRENT_CHAPTER) && (b.path.chapterHead || []).join(' ').includes(CURRENT_CHAPTER) && (b.path.chapterHead || []).join(' ').includes('集合代数'), { currentNode: b.path.currentNode, currentStart: b.path.currentStart, currentPill: b.path.currentPill, chapterHead: b.path.chapterHead, unitDetailAttr: b.path.unitDetailAttr })
  check('after', 'after per-unit counts show 证明 1/9 · 代码 0/1 (seed + live bank)', bank.unitProofTotal === 9 && bank.unitCodeTotal === 1 && b.path.unitDetailAttr === CURRENT_UNIT && unitDetail.includes(`证明 ${derived.unitProofSolved}/${bank.unitProofTotal}`) && unitDetail.includes(`代码 ${derived.unitCodeSolved}/${bank.unitCodeTotal}`) && unitDetail.includes('本单元已答 3 题') && unitDetail.includes('知识点 1/2') && unitDetail.includes('掌握度 50%'), { unitDetail: b.path.unitDetail, expected: { unitProofSolved: derived.unitProofSolved, unitProofTotal: bank.unitProofTotal, unitCodeSolved: derived.unitCodeSolved, unitCodeTotal: bank.unitCodeTotal } })
  /* Attribution closure + new `.pv-unit-note` / `—` fallback (review A2 fix). */
  const emb = b.embedded || {}
  const embUnits = emb.units || {}
  const embRest = emb.unattributedByChapter || {}
  const rawChapter = bank.chapterProofCode || {}
  const sumField = (rows, field) => (rows || []).reduce((sum, row) => sum + Number(row[field] || 0), 0)
  const i11Rest = embRest[CURRENT_CHAPTER] || { proof: 0, code: 0 }
  const i11RestTotal = Number(i11Rest.proof || 0) + Number(i11Rest.code || 0)
  const i11Raw = rawChapter[CURRENT_CHAPTER] || { proof: 0, code: 0 }
  check('after', 'after I.11 per-unit attribution closes to the live bank (35 proof / 33 code, no unattributed rows)', emb.parseError === undefined && sumField(embUnits[CURRENT_CHAPTER], 'proofTotal') === i11Raw.proof && sumField(embUnits[CURRENT_CHAPTER], 'codeTotal') === i11Raw.code && i11Raw.proof === 35 && i11Raw.code === 33 && i11RestTotal === 0 && b.path.unitNote === null && b.path.unitNoteAttr === null, { rawI11: i11Raw, unitSums: { proof: sumField(embUnits[CURRENT_CHAPTER], 'proofTotal'), code: sumField(embUnits[CURRENT_CHAPTER], 'codeTotal') }, unattributedI11: i11Rest, note: b.path.unitNote, embeddedError: emb.parseError })
  const np = afterResult.unitNoteProbe || {}
  const i3Rest = embRest['I.3'] || { proof: 0, code: 0 }
  const i3ExpectedNote = `本章另有 ${Number(i3Rest.proof || 0)} 道证明 / ${Number(i3Rest.code || 0)} 道代码按小节标注、未归入课级单元（已计入章级总数）`
  const i3Raw = rawChapter['I.3'] || { proof: 0, code: 0 }
  const i3Units = embUnits['I.3'] || []
  check('after', 'after I.3 attribution closes to the live bank (unit rows + unattributed bucket = chapter totals)', (Number(i3Rest.proof || 0) + Number(i3Rest.code || 0)) > 0 && sumField(i3Units, 'proofTotal') + Number(i3Rest.proof || 0) === i3Raw.proof && sumField(i3Units, 'codeTotal') + Number(i3Rest.code || 0) === i3Raw.code, { i3Raw, i3Rest, unitSums: { proof: sumField(i3Units, 'proofTotal'), code: sumField(i3Units, 'codeTotal') } })
  check('after', 'after I.3 unit detail shows the unattributed-bucket note (rendered text = model bucket)', np.clickedChapterI3 === true && np.i3Unit0 !== undefined && np.i3Unit0 !== null && np.i3Unit0.unitDetailAttr === '⑧ 像与原像' && np.i3Unit0.unitNote === i3ExpectedNote && np.i3Unit0.unitNoteAttr === '1' && (np.i3Unit0.unitMetaSpans || []).includes('证明 0/4') && (np.i3Unit0.unitMetaSpans || []).includes('代码 0/6'), { observed: np.i3Unit0, expectedNote: i3ExpectedNote, i3Rest })
  check('after', 'after zero-own-total unit shows — instead of 0/0 and keeps the note', np.clickedUnit1 === true && np.i3ZeroUnit !== undefined && np.i3ZeroUnit !== null && np.i3ZeroUnit.unitDetailAttr === '⑩ 基数初步' && (np.i3ZeroUnit.unitMetaSpans || []).includes('证明 —') && (np.i3ZeroUnit.unitMetaSpans || []).includes('代码 —') && np.i3ZeroUnit.unitNote === i3ExpectedNote && np.i3ZeroUnit.unitNoteAttr === '1', { observed: np.i3ZeroUnit, expectedNote: i3ExpectedNote })
  check('after', 'after switching back to I.11 restores ㉜ 证明 1/9 · 代码 0/1 with no note', np.clickedChapterI11 === true && np.backToI11 !== undefined && np.backToI11 !== null && np.backToI11.unitDetailAttr === CURRENT_UNIT && (np.backToI11.unitMetaSpans || []).includes(`证明 ${derived.unitProofSolved}/${bank.unitProofTotal}`) && (np.backToI11.unitMetaSpans || []).includes(`代码 ${derived.unitCodeSolved}/${bank.unitCodeTotal}`) && np.backToI11.unitNote === null && np.backToI11.unitNoteAttr === null, { observed: np.backToI11 })
  check('after', 'after chapter summary shows I.11 0/7 units and 118 exercises', JSON.stringify(b.path.summary) === JSON.stringify(['0 / 7', '单元稳', '1 / 11', '知识点已解', String(bank.chapterI11), '本章题库']) && bank.chapterI11 === 118 && b.path.progress === '0 / 275 单元稳', { summary: b.path.summary, chapterI11: bank.chapterI11, progress: b.path.progress })

  /* After: hero / stats / level / streak / week / mastery / recent. */
  check('after', 'after hero shows today 20/50 XP, 3-day streak and Lv.1 新手上路', b.hero.speechTitle === '今天也来学一点吧！' && b.hero.speechSub === '今天已答 2 题，还差 30 XP 达标' && JSON.stringify(b.hero.pills) === JSON.stringify(['连续 3 天', 'Lv.1 新手上路']) && b.hero.ringNum === String(derived.xpToday) && b.hero.ringUnit === `/ ${derived.dailyGoalXp} XP` && b.hero.goalLabel === '今日目标', { hero: b.hero, expected: { xpToday: derived.xpToday, dailyGoalXp: derived.dailyGoalXp } })
  check('after', 'after stats show streak 3, accuracy 80% and Lv.1 距下一级 138 XP', JSON.stringify(b.stats) === JSON.stringify([
    ['连续学习', `${derived.streakDays}天`, `最长连续 ${derived.streakLongest} 天 · 今天已打卡`],
    ['正确率', `${derived.accuracyPct}%`, `${derived.correct} / ${derived.answered} 题答对`],
    ['等级经验', `${derived.level}级`, `${derived.levelTitle} · 距下一级 ${derived.levelRemaining} XP`],
  ]), { stats: b.stats, derived: { streakDays: derived.streakDays, streakLongest: derived.streakLongest, accuracyPct: derived.accuracyPct, correct: derived.correct, answered: derived.answered, level: derived.level, levelTitle: derived.levelTitle, levelRemaining: derived.levelRemaining } })
  check('after', 'after week chart shows 12 / 50 / 20 XP and 82 XP total', b.week.title === '本周 XP' && (b.week.weekXpLine || []).join(' ').includes('本周共 82 XP') && (b.week.weekXpLine || []).join(' ').includes('今日 20 XP') && b.week.cols.length === 7 && b.week.cols[6].includes('今天') && b.week.cols[6].includes(String(derived.weekXp[6])) && b.week.cols[5].includes(String(derived.weekXp[5])) && b.week.cols[4].includes(String(derived.weekXp[4])) && b.week.cols.slice(0, 4).every((col) => col.length === 1) && (b.week.aria || '').includes('近 7 天 XP'), { week: b.week, expected: { weekXp: derived.weekXp, weekXpTotal: derived.weekXpTotal } })
  check('after', 'after mastery shows 证明题 1 / 221 and 代码题 1 / 695', JSON.stringify(b.mastery.rows) === JSON.stringify([['证明题', '1 / 221'], ['代码题', '1 / 695']]) && (b.mastery.headText || []).join(' ').includes('覆盖 2 / 457 个知识点') && (b.mastery.legend || []).join(' ').includes('已解 1') && (b.mastery.legend || []).join(' ').includes('探针中 1') && b.mastery.title === '知识点掌握', { mastery: b.mastery })
  check('after', 'after recent list shows the 6 seeded entries incl. the proof (+40 XP, 3 步)', b.recent.length === 6 && b.recent[0].join(' ').includes('Monotone α β r s f 展开后是哪条命题') && b.recent[2].join(' ').includes('陪域传递 ⇒ 逐点序传递。') && b.recent[2].join(' ').includes('证明') && b.recent[2].join(' ').includes('3 步') && b.recent[2].join(' ').includes('+40 XP') && b.recent[4].join(' ').includes('+2 XP') && JSON.stringify(b.cards) === JSON.stringify(['动态题库', '闯关路径', '本周 XP', '知识点掌握', '最近学习']), { recent: b.recent, cards: b.cards })

  /* After: layout / overflow at 1440 and 1024. */
  check('after', 'after wide board has no horizontal overflow (1440×1000)', b.top.innerWidth === WIDE.width && b.top.docScrollWidth <= b.top.innerWidth && b.top.bodyScrollWidth <= b.top.innerWidth && b.overflow.docScrollWidth <= b.overflow.innerWidth && b.overflow.bodyScrollWidth <= b.overflow.docClientWidth && b.overflow.appScrollWidth <= b.overflow.appClientWidth && b.layout.narrowMedia480 === false, { top: b.top, overflow: b.overflow, layout: b.layout })
  check('after', 'after wide board uses flex hero and 3-column stat/bank grids', b.layout.heroDisplay === 'flex' && b.layout.statsDisplay === 'grid' && b.layout.statsCols === 3 && b.layout.bankGridCols === 3, { layout: b.layout })
  check('after', 'after narrow board (1024×1000) has no horizontal overflow and uses the ≤480px hero grid', n.top.innerWidth === NARROW.width && n.overflow.innerWidth < 480 && n.layout.narrowMedia480 === true && n.layout.heroDisplay === 'grid' && n.top.docScrollWidth <= n.top.innerWidth && n.top.bodyScrollWidth <= n.top.innerWidth && n.overflow.docScrollWidth <= n.overflow.innerWidth && n.overflow.bodyScrollWidth <= n.overflow.docClientWidth && n.overflow.appScrollWidth <= n.overflow.appClientWidth && n.frame.rect[0] + n.frame.rect[2] === NARROW.width && n.bank.totalText === String(bank.total), { frame: n.frame, overflow: n.overflow, top: n.top, layout: n.layout, totalText: n.bank.totalText })

  /* After: dynamic-bank perception (temporary +1 proof exercise, restored). */
  const bv = dyn.bannerView
  const av = dyn.afterAckView
  const nv = dyn.afterAckNextPollView
  check('after', 'after dynamic bank: the 6s poll shows 「题库更新啦！+1 道新题」 for a new proof exercise', bv !== null && dyn.bannerWaitMs >= 0 && dyn.bannerWaitMs <= 12000 && bv.banner !== null && bv.banner.join(' ').includes('题库更新啦！+1 道新题') && bv.banner.join(' ').includes('证明题 +1') && bv.banner.join(' ').includes('动态题库探针（PR #349）') && bv.banner.join(' ').includes('知道啦') && bv.live === '题库有更新 +1 题 · 共 2855 题' && bv.bank.totalText === String(bank.total + 1) && bv.bank.cells[1][1] === String(bank.proof + 1) && bv.bank.cells[0][1] === String(bank.questions) && bv.bank.cells[2][1] === String(bank.code), { bannerWaitMs: dyn.bannerWaitMs, banner: bv && bv.banner, live: bv && bv.live, totalText: bv && bv.bank.totalText, cells: bv && bv.bank.cells })
  const bvUnit = (bv && bv.path.unitDetail ? bv.path.unitDetail.join(' ') : '')
  check('after', 'after dynamic bank: per-unit/chapter counts follow the new exercise (证明 1/10, 本章题库 119)', bvUnit.includes(`证明 ${derived.unitProofSolved}/${bank.unitProofTotal + 1}`) && (bv.path.summary || []).includes(String(bank.chapterI11 + 1)) && bv.path.currentNode === CURRENT_UNIT, { unitDetail: bv && bv.path.unitDetail, summary: bv && bv.path.summary, expected: { unitProofTotal: bank.unitProofTotal + 1, chapterI11: bank.chapterI11 + 1 } })
  check('after', 'after dynamic bank: clicking 「知道啦」 clears the banner, persists seen, and it stays gone after the next poll', dyn.ackClicked === true && dyn.ackWaitMs >= 0 && av !== null && av.banner === null && av.live === `动态题库实时同步 · 共 ${bank.total + 1} 题` && av.bank.totalText === String(bank.total + 1) && av.bank.cells[1][1] === String(bank.proof + 1) && nv !== null && nv.banner === null && nv.live === `动态题库实时同步 · 共 ${bank.total + 1} 题` && nv.bank.totalText === String(bank.total + 1) && dyn.seen !== null && dyn.seen.counts !== undefined && dyn.seen.counts.total === bank.total + 1 && dyn.seen.counts.proof === bank.proof + 1 && dyn.seen.counts.questions === bank.questions && dyn.seen.counts.code === bank.code && dyn.seen.revision === av.revision, { ackClicked: dyn.ackClicked, ackWaitMs: dyn.ackWaitMs, afterAck: av && { live: av.live, banner: av.banner, totalText: av.bank.totalText, cells: av.bank.cells, revision: av.revision }, afterAckNextPoll: nv && { live: nv.live, banner: nv.banner, totalText: nv.bank.totalText }, seen: dyn.seen })
  const ar = dyn.afterRestore
  check('after', 'after dynamic bank: proof-exercises.json is restored byte-identically (sha256 + git status clean)', dyn.restore !== null && dyn.restore.byteIdentical === true && dyn.restore.sha256After === dyn.sha256Before && dyn.restore.gitClean === true && dyn.restore.gitStatusBefore === '' && dyn.restore.gitStatusAfter === '' && dyn.sha256WhileEdited !== dyn.sha256Before, { restore: dyn.restore, sha256WhileEdited: dyn.sha256WhileEdited, proofFile: dyn.proofFile })
  check('after', 'after dynamic bank: page returns to 2854 after the restore', ar !== null && ar.totalText === String(bank.total) && ar.live === `动态题库实时同步 · 共 ${bank.total} 题` && ar.banner === null, { afterRestore: ar, expectedTotal: bank.total })

  /* After: no JS exceptions / console errors anywhere (page + iframe). */
  const fe = afterResult.finalErrors || {}
  check('after', 'after page and iframe have no JS exceptions or console errors', afterResult.console.counts.errors === 0 && afterResult.console.counts.warnings === 0 && ag.errors.top.length === 0 && b.errors.top.length === 0 && b.errors.frame.length === 0 && b.errors.topCollector === true && b.errors.frameCollector === true && (fe.top || []).length === 0 && (fe.frame || []).length === 0 && fe.topCollector === true && fe.frameCollector === true, { console: afterResult.console, guideErrors: ag.errors, boardErrors: b.errors, finalErrors: fe })
}

/* -------------------------------------------------------------------- meta */
const meta = {
  ticket: '#349',
  feature: 'right-sidebar 「形式化证明」 learning-progress plugin (Duolingo-style, dynamic-bank aware)',
  dshVersion: null,
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  chrome: CHROME,
  beforeRevision: null,
  afterRevision: null,
  originMainRevision: null,
  beforeWorktree: BEFORE_WT,
  isolation: { scratch: CAP, beforeHome: path.join(CAP, 'home-before'), afterHome: path.join(CAP, 'home-after'), beforeData: path.join(CAP, 'data-before'), afterData: path.join(CAP, 'data-after') },
  viewport: { wide: WIDE, narrow: NARROW },
  locale: 'zh-CN',
  theme: 'light (system default in headless Chrome)',
  seed: null,
  bank: null,
  derived: null,
  guide: null,
  dynamicProofProbe: { file: PROOF_FILE_REL, addedId: PROBE_PROOF_ID, addedTitle: PROBE_PROOF_TITLE, template: 'set-theory/I.11/unit32-pointwise/pointwiseLe_trans' },
  rerun: 'node reports/2026-12-20-progress-panel/capture.mjs',
}

function writeVerify(side, payload, captureError) {
  const sideChecks = checks.filter((entry) => entry.side === side)
  const out = {
    ...meta,
    capturedAt: new Date().toISOString(),
    side,
    revision: side === 'before' ? meta.beforeRevision : meta.afterRevision,
    readings: payload === null || payload === undefined ? null : payload,
    checks: Object.fromEntries(sideChecks.map((entry) => [entry.label, entry.ok])),
    failures: sideChecks.filter((entry) => !entry.ok).map((entry) => ({ label: entry.label, detail: entry.detail })),
    captureError: captureError === null || captureError === undefined ? undefined : captureError,
    allChecksPassed: (captureError === null || captureError === undefined) && sideChecks.length > 0 && sideChecks.every((entry) => entry.ok),
  }
  fs.writeFileSync(path.join(DIR, `${side}-verify.json`), JSON.stringify(out, null, 2) + '\n', 'utf8')
}

/* --------------------------------------------------------------------- main */
async function main() {
  meta.dshVersion = execFileSync(DSH_BIN, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim()
  /* Baseline worktree = origin/main, changed revision = this worktree. */
  const originMain = git(REPO, ['rev-parse', 'origin/main'])
  if (!fs.existsSync(BEFORE_WT)) {
    fs.mkdirSync(path.dirname(BEFORE_WT), { recursive: true })
    execFileSync('git', ['-C', REPO, 'worktree', 'add', '--detach', BEFORE_WT, 'origin/main'], { stdio: 'pipe', timeout: 60000 })
  }
  const beforeRev = git(BEFORE_WT, ['rev-parse', 'HEAD'])
  if (beforeRev !== originMain) {
    throw new Error(`baseline worktree ${BEFORE_WT} is at ${beforeRev} but origin/main is ${originMain}; remove it and rerun`)
  }
  if (fs.existsSync(path.join(BEFORE_WT, 'dsh/plugins/sokonanoda-progress'))) {
    throw new Error('baseline worktree unexpectedly contains the progress plugin')
  }
  if (!fs.existsSync(path.join(REPO, 'dsh/plugins/sokonanoda-progress/client.js'))) {
    throw new Error('changed revision has no progress plugin at dsh/plugins/sokonanoda-progress')
  }
  const afterRev = git(REPO, ['rev-parse', 'HEAD'])
  const afterDirty = git(REPO, ['status', '--porcelain', '--', 'dsh/'])
  meta.beforeRevision = beforeRev
  meta.afterRevision = afterRev
  meta.originMainRevision = originMain
  meta.afterDirty = afterDirty
  if (afterDirty !== '') throw new Error('dsh/ has uncommitted changes; the After evidence must come from a committed revision: ' + afterDirty)

  /* Progress guide order declared in the plugin source (runtime order checked in DOM). */
  const progressClient = fs.readFileSync(path.join(REPO, 'dsh/plugins/sokonanoda-progress/client.js'), 'utf8')
  const orderMatch = progressClient.match(/id:\s*'progress'[\s\S]{0,120}?order:\s*(\d+)/)
  const progressOrder = orderMatch === null ? null : Number(orderMatch[1])
  const guideOrders = { ...BUILTIN_GUIDE_ORDERS, 'sokonanoda-progress': progressOrder }
  meta.guide = {
    declaredOrders: guideOrders,
    sources: {
      files: '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/definition.tsx:36 (order: 10)',
      terminal: '@deepseek-ai/dsh-client-ui-sidebar-terminal/src/client/index.ts:74 (order: 20)',
      'sokonanoda-progress': 'dsh/plugins/sokonanoda-progress/client.js (order: 24)',
    },
    profileBundles: {},
  }

  /* Fresh scratch dir; isolated homes/data. */
  fs.rmSync(CAP, { recursive: true, force: true })
  fs.mkdirSync(CAP, { recursive: true })
  for (const port of [PORT_BEFORE, PORT_AFTER]) {
    try {
      await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(400) })
      throw new Error(`port ${port} is already serving; stop the previous run before capturing`)
    } catch (error) {
      if (String(error && error.message).includes('already serving')) throw error
    }
  }
  try {
    await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`, { signal: AbortSignal.timeout(400) })
    throw new Error(`CDP port ${CDP_PORT} is already in use; stop the stale Chrome before capturing`)
  } catch (error) {
    if (String(error && error.message).includes('already in use')) throw error
  }

  const beforeInfo = prepareHome('before', BEFORE_WT, null)
  const afterInfo = prepareHome('after', REPO, path.join(REPO, 'dsh/plugins/sokonanoda-progress'))
  meta.guide.profileBundles = { before: beforeInfo.bundles, after: afterInfo.bundles }

  /* Same seed on both sides, written before the servers start. */
  const nowMs = Date.now()
  const seed = makeSeed(nowMs)
  for (const info of [beforeInfo, afterInfo]) {
    fs.writeFileSync(path.join(info.data, 'quiz/default.json'), JSON.stringify(seed, null, 2) + '\n', 'utf8')
  }
  const bank = rawBank(REPO)
  const derived = deriveExpectations(seed, bank, nowMs)
  meta.seed = { now: new Date(nowMs).toISOString(), stateFile: 'data-<side>/quiz/default.json', state: seed, runDate: derived.today, weekDays: derived.weekDays }
  meta.bank = { ...bank, proofIds: undefined, unitProofIds: undefined, unitCodeIds: undefined, counts: { questions: bank.questions, choice: bank.choice, short: bank.short, explain: bank.explain, open: bank.open, proof: bank.proof, code: bank.code, total: bank.total }, unit: { chapter: CURRENT_CHAPTER, name: CURRENT_UNIT, proofTotal: bank.unitProofTotal, codeTotal: bank.unitCodeTotal }, chapterI11: bank.chapterI11 }
  meta.derived = derived

  const beforeServer = await startServer('before', BEFORE_WT, beforeInfo.home, beforeInfo.data, PORT_BEFORE, {})
  const afterServer = await startServer('after', REPO, afterInfo.home, afterInfo.data, PORT_AFTER, { SOKO_REPO_ROOT: REPO })
  meta.servers = { before: { port: PORT_BEFORE, cwd: BEFORE_WT, log: 'before-server.log' }, after: { port: PORT_AFTER, cwd: REPO, log: 'after-server.log' } }

  const beforeResult = await captureBefore(beforeServer.url, beforeInfo.data)
  const afterResult = await captureAfter(afterServer.url, afterInfo.data, bank)
  runAssertions(beforeResult, afterResult, bank, derived, guideOrders, nowMs)
  return { beforeResult, afterResult }
}

let beforeResult = null
let afterResult = null
let captureError = null
try {
  const captured = await main()
  beforeResult = captured.beforeResult
  afterResult = captured.afterResult
} catch (error) {
  captureError = String(error && error.stack ? error.stack : error)
  console.error('CAPTURE ERROR: ' + captureError)
}
cleanupSync()
writeVerify('before', beforeResult, captureError)
writeVerify('after', afterResult, captureError)

for (const entry of checks) {
  const failed = entry.ok !== true
  console.log(`${failed ? '✗' : '✓'} ${entry.label}${failed && entry.detail !== undefined ? ' :: ' + JSON.stringify(entry.detail).slice(0, 600) : ''}`)
}
const failedCount = checks.filter((entry) => !entry.ok).length + (captureError === null ? 0 : 1)
console.log(`\n${failedCount === 0 ? 'ALL CHECKS PASSED' : failedCount + ' CHECK(S) FAILED'} (${checks.length} checks)`)
console.log(`Before revision: ${meta.beforeRevision}`)
console.log(`After  revision: ${meta.afterRevision}`)
process.exit(failedCount === 0 ? 0 : 1)
