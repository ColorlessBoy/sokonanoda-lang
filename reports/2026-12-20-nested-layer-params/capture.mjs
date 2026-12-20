/**
 * #347 Before/After real-application evidence capture: `apply` 结论实参里嵌套层参数实例化.
 *
 * Starts two isolated DSH Web instances (separate DSH_HOME + SOKO_DSH_DATA,
 * ports 3995/3996, CDP 9375) on the same machine and drives each with headless
 * Chrome over CDP through the same learner actions:
 *
 *   seed quiz state: issued_proof=set-theory/I.11/unit31-monotone/monotone_comp,
 *                    proof_body=["unfold Monotone", "intro a' b h", "apply hg"],
 *                    proof_stage=3 (the mid-proof state after apply hg)
 *   /sokonanoda-fast-think on
 *   证明题 set-theory/I.11/unit31-monotone/monotone_comp
 *
 *   Before = origin/main baseline worktree /tmp/pr347-before-wt + its release binary
 *   After  = this worktree's release binary (implementation commit; see after-verify.json)
 *
 * The cards are real DSH Web renders (no mockup); DOM readings and screenshots
 * come from the same run and are written next to this script:
 * before-verify.json / after-verify.json / before-goal-card.png /
 * after-goal-card.png.
 *
 *   node reports/2026-12-20-nested-layer-params/capture.mjs
 *
 * Env overrides:
 *   PR347_BEFORE_WT  baseline worktree (default /tmp/pr347-before-wt)
 *   PR347_CAP        scratch dir for isolated homes/servers (default /tmp/pr347cap-capture)
 *   CHROME           headless Chrome binary (default: Playwright cache below)
 *   DSH_BIN          dsh executable (default: `dsh` from PATH)
 *   SOKONANODA_BIN   kernel binary override for both sides (default: per-side release build)
 */
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(DIR, '../..')
const BEFORE_WT = process.env.PR347_BEFORE_WT || '/tmp/pr347-before-wt'
const CAP = process.env.PR347_CAP || '/tmp/pr347cap-capture'
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const PORT_BEFORE = 3995
const PORT_AFTER = 3996
const CDP_PORT = 9375
const EXERCISE = 'set-theory/I.11/unit31-monotone/monotone_comp'
const EXERCISE_SOURCE = 'courses/set-theory/units/I.11/unit31-monotone.sokonanoda:68'
const APPROVED_STEPS = ['unfold Monotone', "intro a' b h", 'apply hg']
const EXPECTED_BEFORE_GOAL = 's a b'
const EXPECTED_AFTER_GOAL = "s (f a') (f b)"
const EXPECTED_TITLE_PART = '单调的合成'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const failures = []
function check(label, condition, detail) {
  if (condition === true) return true
  failures.push(label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)))
  return false
}

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim()
}

/* ------------------------------------------------------- baseline worktree */
if (!fs.existsSync(BEFORE_WT)) {
  fs.mkdirSync(path.dirname(BEFORE_WT), { recursive: true })
  execFileSync('git', ['-C', REPO, 'worktree', 'add', '--detach', BEFORE_WT, 'origin/main'], { stdio: 'inherit' })
}
const BEFORE_REV = git(BEFORE_WT, ['rev-parse', 'HEAD'])
const AFTER_REV = git(REPO, ['rev-parse', 'HEAD'])
if (!fs.existsSync(path.join(BEFORE_WT, 'dsh/plugins/sokonanoda-dsh/index.js'))) {
  throw new Error('baseline worktree has no plugin: ' + BEFORE_WT)
}

/* ------------------------------------------------------- isolated profiles */
fs.rmSync(CAP, { recursive: true, force: true })
fs.mkdirSync(CAP, { recursive: true })
const credSrc = path.join(os.homedir(), '.dsh/.credentials.yaml')
const credText = fs.readFileSync(credSrc, 'utf8')
const tokenMatch = credText.match(/^\s+MRA_RELAY_TOKEN:\s*(\S+)\s*$/m)
if (tokenMatch === null) throw new Error('MRA_RELAY_TOKEN missing from ' + credSrc)
const relayToken = tokenMatch[1]

/* One chat model config for session creation (same provider as the owner's
 * profile); the proof turns themselves are answered by the local engine. */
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

const kernelFor = (side) => {
  if (process.env.SOKONANODA_BIN) return process.env.SOKONANODA_BIN
  return side === 'before'
    ? path.join(BEFORE_WT, 'target/release/sokonanoda')
    : path.join(REPO, 'target/release/sokonanoda')
}
for (const side of ['before', 'after']) {
  const k = kernelFor(side)
  if (!fs.existsSync(k)) throw new Error(`no repo-built kernel for ${side}: ${k}`)
}

const servers = []
const browserProcs = []
process.on('exit', () => {
  for (const child of browserProcs) { try { child.kill('SIGKILL') } catch { /* gone */ } }
  for (const child of servers) { try { child.kill('SIGKILL') } catch { /* gone */ } }
})

function prepareHome(side, worktree) {
  const home = path.join(CAP, `home-${side}`)
  const data = path.join(CAP, `data-${side}`)
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(data, { recursive: true })
  fs.copyFileSync(credSrc, path.join(home, '.credentials.yaml'))
  fs.chmodSync(path.join(home, '.credentials.yaml'), 0o600)
  const env = { ...process.env, DSH_HOME: home }
  execFileSync(DSH_BIN, ['plugin', '--profile', 'web', 'add', path.join(worktree, 'dsh/plugins/sokonanoda-dsh')], { env, stdio: 'pipe' })
  fs.writeFileSync(path.join(home, 'profiles/web/cordis.patch.yml'), PROFILE_PATCH, 'utf8')
  return { home, data }
}

async function startServer(side, worktree, home, data, port) {
  const logPath = path.join(CAP, `${side}-server.log`)
  const out = fs.openSync(logPath, 'w')
  const env = {
    ...process.env,
    DSH_HOME: home,
    SOKO_DSH_DATA: data,
    MRA_RELAY_TOKEN: relayToken,
    LANG: 'zh_CN.UTF-8',
  }
  env.SOKONANODA_BIN = kernelFor(side)
  const child = spawn(DSH_BIN, ['--profile', 'web', '--no-open', '--port', String(port)], {
    cwd: worktree, env, stdio: ['ignore', out, out],
  })
  servers.push(child)
  let log = ''
  const re = new RegExp(`http://127\\.0\\.0\\.1:${port}/\\?token=([A-Za-z0-9_-]+)`)
  for (let i = 0; i < 120; i += 1) {
    log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : ''
    const match = log.match(re)
    if (match !== null) return { child, url: `http://127.0.0.1:${port}/?token=${match[1]}`, logPath }
    if (child.exitCode !== null) throw new Error(`dsh web (${side}) exited: ` + log)
    await sleep(250)
  }
  throw new Error(`dsh web (${side}) did not print its token URL: ` + log)
}

/* -------------------------------------------------------------- CDP client */
function launchBrowser(side) {
  const dir = path.join(CAP, `chrome-${side}`)
  fs.mkdirSync(dir, { recursive: true })
  const chrome = spawn(CHROME, [
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${dir}`, '--no-first-run', '--disable-gpu',
    '--hide-scrollbars', '--force-device-scale-factor=1', '--window-size=1440,1000', '--lang=zh-CN', 'about:blank',
  ], { stdio: 'ignore' })
  browserProcs.push(chrome)
  return chrome
}

async function connectChrome() {
  for (let i = 0; i < 100; i += 1) {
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

function makeDriver(ws) {
  const pending = new Map()
  const eventWaiters = []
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
  const once = (method, timeoutMs = 20000) => new Promise((resolve, reject) => {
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
    await loaded
    await sleep(500)
    await evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true')
    await sleep(200)
  }
  const shot = async (name) => {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    fs.writeFileSync(path.join(DIR, name), Buffer.from(result.data, 'base64'))
  }
  const key = async (keyName) => {
    const vk = keyName === 'Enter' ? 13 : 0
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: keyName, code: keyName, windowsVirtualKeyCode: vk })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: keyName, code: keyName, windowsVirtualKeyCode: vk })
  }
  const waitFor = async (expression, timeoutMs = 20000) => {
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      if (await evaluate(expression) === true) return Date.now() - started
      await sleep(200)
    }
    return -1
  }
  return { send, evaluate, navigate, shot, key, waitFor }
}

/* ------------------------------------------------------------------ reads */
const READ_GOAL = `(() => {
  const fences = [...document.querySelectorAll('.dslc-fence')];
  const fence = fences[fences.length - 1] || null;
  if (fence === null) return { fenceCount: 0, tail: document.body.innerText.slice(-500) };
  const all = [...fence.querySelectorAll('*')];
  const indexOf = (selector) => {
    const node = fence.querySelector(selector);
    return node === null ? -1 : all.indexOf(node);
  };
  const textOf = (selector) => {
    const node = fence.querySelector(selector);
    return node === null ? '' : node.innerText.trim();
  };
  return {
    fenceCount: fences.length,
    kind: fence.getAttribute('data-learn-card-fence') || '',
    cardText: fence.innerText,
    sourceCount: fence.querySelectorAll('.dslc-proof-source').length,
    headingCount: fence.querySelectorAll('.dslc-heading').length,
    statementCount: fence.querySelectorAll('.dslc-statement').length,
    sourceText: textOf('.dslc-proof-source'),
    headingText: textOf('.dslc-heading'),
    statementText: textOf('.dslc-statement'),
    headText: textOf('.dslc-proof-head'),
    tacticsText: textOf('.dslc-tactics'),
    tacticRowCount: fence.querySelectorAll('.dslc-tactic-row').length,
    goalCount: fence.querySelectorAll('.dslc-goal').length,
    goalTys: [...fence.querySelectorAll('.dslc-goal-ty')].map((n) => n.innerText.trim()),
    goalTexts: [...fence.querySelectorAll('.dslc-goal-text')].map((n) => n.innerText.trim()),
    buttonActions: [...fence.querySelectorAll('button[data-action]')].map((b) => b.getAttribute('data-action')),
    order: {
      head: indexOf('.dslc-proof-head'),
      source: indexOf('.dslc-proof-source'),
      heading: indexOf('.dslc-heading'),
      statement: indexOf('.dslc-statement'),
      tactics: indexOf('.dslc-tactics'),
    },
    viewport: { width: window.innerWidth, height: window.innerHeight },
    theme: (document.documentElement.dataset.theme || document.body.dataset.theme || ''),
    locale: document.documentElement.lang || navigator.language,
  };
})()`

/* ------------------------------------------------------------- scenario */
const COMPOSER = `document.querySelector('[contenteditable="true"][role="textbox"]')`

async function dismissDialogs(d) {
  for (let i = 0; i < 6; i += 1) {
    const clicked = await d.evaluate(`(() => {
      for (const btn of [...document.querySelectorAll('button')]) {
        const t = (btn.innerText || '').trim();
        if (['继续', 'Continue', '知道了', '开始使用', 'Get started'].includes(t)) { btn.click(); return t; }
      }
      return null;
    })()`)
    if (clicked === null) break
    await sleep(700)
  }
}

async function sendText(d, text) {
  await d.evaluate(`(() => { const el = ${COMPOSER}; if (!el) return false; el.focus(); el.click(); return true })()`)
  await sleep(250)
  await d.send('Input.insertText', { text })
  await sleep(300)
  await d.key('Enter')
}

function readQuizState(dataDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, 'quiz/default.json'), 'utf8'))
  } catch { return null }
}

/** Seed the mid-proof engine state: one accepted step of surjective_of_rightInverse. */
function seedQuizState(dataDir) {
  const quizDir = path.join(dataDir, 'quiz')
  fs.mkdirSync(quizDir, { recursive: true })
  const state = {
    version: 1,
    session: '',
    order_mode: 'sequential',
    issued_qid: null,
    issued_code: null,
    history: [],
    flow: { served: 0, lastExercise: 0 },
    issued_proof: EXERCISE,
    proof_body: [...APPROVED_STEPS],
    proof_done: {},
    proof_stage: { [EXERCISE]: APPROVED_STEPS.length },
    proof_skipped: [],
  }
  fs.writeFileSync(path.join(quizDir, 'default.json'), JSON.stringify(state, null, 2) + '\n')
}

async function captureSide(side, url, dataDir) {
  const browser = launchBrowser(side)
  try {
    const ws = await connectChrome()
    const d = makeDriver(ws)
    await d.send('Page.enable')
    await d.send('Runtime.enable')
    await d.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
    await d.navigate(url)
    await sleep(800)
    await dismissDialogs(d)

    /* 1) enable the local fast path for this session */
    await sendText(d, '/sokonanoda-fast-think on')
    const sessionsFile = path.join(dataDir, 'sessions.json')
    let enabled = false
    for (let i = 0; i < 150; i += 1) {
      if (fs.existsSync(sessionsFile) && /:\s*true/.test(fs.readFileSync(sessionsFile, 'utf8'))) { enabled = true; break }
      await sleep(200)
    }
    if (!enabled) throw new Error(`${side}: fast-think session never enabled; page=` + (await d.evaluate('document.body.innerText')).slice(-400))
    // the first send creates the session; wait until the chat view is mounted
    await d.waitFor(`document.body.innerText.includes('轨迹')`, 15000)
    await sleep(1600)

    /* 2) ask for the mid-proof exercise (stage 1, body kept) ⇒ goal card */
    await sendText(d, '证明题 ' + EXERCISE)
    let fenceWait = await d.waitFor(`document.querySelectorAll('.dslc-fence').length > 0`, 30000)
    if (fenceWait < 0) {
      // one retry for a lost first message on a freshly created session
      await sendText(d, '证明题 ' + EXERCISE)
      fenceWait = await d.waitFor(`document.querySelectorAll('.dslc-fence').length > 0`, 30000)
    }
    if (fenceWait < 0) {
      throw new Error(`${side}: goal card never rendered; tail=` + (await d.evaluate('document.body.innerText')).slice(-800))
    }
    await sleep(1200)
    await d.evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true')
    await sleep(300)
    await d.evaluate(`(() => {
      const fences = [...document.querySelectorAll('.dslc-fence')];
      const last = fences[fences.length - 1];
      if (last) last.scrollIntoView({ block: 'center' });
      return true;
    })()`)
    await sleep(400)
    const card = await d.evaluate(READ_GOAL)
    const state = readQuizState(dataDir)
    await d.shot(`${side}-goal-card.png`)
    await sleep(300)
    return { card, state }
  } finally {
    try { browser.kill('SIGKILL') } catch { /* gone */ }
    // let the CDP port and child processes drain before the next side
    await sleep(1200)
  }
}

/* ------------------------------------------------------------------ run */
const beforeInfo = prepareHome('before', BEFORE_WT)
const afterInfo = prepareHome('after', REPO)
seedQuizState(beforeInfo.data)
seedQuizState(afterInfo.data)
const beforeServer = await startServer('before', BEFORE_WT, beforeInfo.home, beforeInfo.data, PORT_BEFORE)
const afterServer = await startServer('after', REPO, afterInfo.home, afterInfo.data, PORT_AFTER)

let beforeResult = null
let afterResult = null
try {
  beforeResult = await captureSide('before', beforeServer.url, beforeInfo.data)
  afterResult = await captureSide('after', afterServer.url, afterInfo.data)
} finally {
  for (const child of browserProcs) { try { child.kill('SIGKILL') } catch { /* gone */ } }
}

/* ------------------------------------------------------------- assertions */
const b = beforeResult.card
const a = afterResult.card
const bState = beforeResult.state || {}
const aState = afterResult.state || {}

check('before goal card rendered', b.fenceCount >= 1, b.fenceCount)
check('before goal card kind is goal', b.kind === 'goal', b.kind)
check('before goal card shows stage 3 and the exercise id',
  String(b.headText).includes(EXERCISE) && String(b.headText).includes('阶段 3'), b.headText)
check('before goal card shows the settled tactics',
  String(b.tacticsText).includes('unfold Monotone') && String(b.tacticsText).includes('apply hg'), b.tacticsText)
check('before goal panel keeps the un-instantiated s a b',
  b.goalCount >= 1 && (b.goalTys || []).includes(EXPECTED_BEFORE_GOAL),
  { goalCount: b.goalCount, goalTys: b.goalTys, goalTexts: b.goalTexts })
check('before state keeps the seeded body',
  JSON.stringify(bState.proof_body) === JSON.stringify(APPROVED_STEPS), bState.proof_body)
check('before state keeps the seeded stage',
  Number((bState.proof_stage || {})[EXERCISE]) === APPROVED_STEPS.length, bState.proof_stage)

check('after goal card rendered', a.fenceCount >= 1, a.fenceCount)
check('after goal card kind is goal', a.kind === 'goal', a.kind)
check('after goal card shows stage 3 and the exercise id',
  String(a.headText).includes(EXERCISE) && String(a.headText).includes('阶段 3'), a.headText)
check('after goal card shows the settled tactics',
  String(a.tacticsText).includes('unfold Monotone') && String(a.tacticsText).includes('apply hg'), a.tacticsText)
check('after goal panel instantiates nested layer params as s (f a\') (f b)',
  a.goalCount >= 1 && (a.goalTys || []).includes(EXPECTED_AFTER_GOAL)
  && !(a.goalTys || []).includes(EXPECTED_BEFORE_GOAL),
  { goalCount: a.goalCount, goalTys: a.goalTys, goalTexts: a.goalTexts })
check('after renders exactly one source / heading / statement block',
  a.sourceCount === 1 && a.headingCount === 1 && a.statementCount === 1,
  { source: a.sourceCount, heading: a.headingCount, statement: a.statementCount })
check('after source line is the engine source path',
  String(a.sourceText).includes('出处：' + EXERCISE_SOURCE), a.sourceText)
check('after heading is the clean title', String(a.headingText).includes(EXPECTED_TITLE_PART), a.headingText)
check('after statement carries the theorem declaration',
  String(a.statementText).includes('theorem monotone_comp')
  && !String(a.statementText).includes(':= by') && !String(a.statementText).includes('sorry'),
  a.statementText)
check('after card text has no solution leak',
  !String(a.cardText).includes('monotone_apply') && !String(a.cardText).includes('soko:hint'), a.cardText)
check('after state keeps the seeded body',
  JSON.stringify(aState.proof_body) === JSON.stringify(APPROVED_STEPS), aState.proof_body)
check('after state keeps the seeded stage',
  Number((aState.proof_stage || {})[EXERCISE]) === APPROVED_STEPS.length, aState.proof_stage)

const meta = {
  capturedAt: new Date().toISOString(),
  dshVersion: execFileSync(DSH_BIN, ['--version'], { encoding: 'utf8' }).trim(),
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  kernels: { before: kernelFor('before'), after: kernelFor('after') },
  exerciseId: EXERCISE,
  seededProofBody: APPROVED_STEPS,
  engineSource: EXERCISE_SOURCE,
  viewport: { width: 1440, height: 1000 },
  locale: 'zh-CN',
  theme: 'light (default)',
  beforeRevision: BEFORE_REV,
  afterRevision: AFTER_REV,
}

const CHECK_LABELS = [
  'before goal card rendered',
  'before goal card kind is goal',
  'before goal card shows stage 3 and the exercise id',
  'before goal card shows the settled tactics',
  'before goal panel keeps the un-instantiated s a b',
  'before state keeps the seeded body',
  'before state keeps the seeded stage',
  'after goal card rendered',
  'after goal card kind is goal',
  'after goal card shows stage 3 and the exercise id',
  'after goal card shows the settled tactics',
  "after goal panel instantiates nested layer params as s (f a') (f b)",
  'after renders exactly one source / heading / statement block',
  'after source line is the engine source path',
  'after heading is the clean title',
  'after statement carries the theorem declaration',
  'after card text has no solution leak',
  'after state keeps the seeded body',
  'after state keeps the seeded stage',
]

function writeVerify(side, payload) {
  const labels = CHECK_LABELS.filter((label) => label.startsWith(side))
  fs.writeFileSync(path.join(DIR, `${side}-verify.json`), JSON.stringify({
    ...meta,
    side,
    revision: side === 'before' ? BEFORE_REV : AFTER_REV,
    readings: payload,
    checks: Object.fromEntries(labels.map((label) => [label, !failures.some((f) => f.startsWith(label))])),
    failures: failures.filter((f) => f.startsWith(side)),
  }, null, 2) + '\n', 'utf8')
}

writeVerify('before', { card: beforeResult.card, state: beforeResult.state })
writeVerify('after', { card: afterResult.card, state: afterResult.state })

for (const label of CHECK_LABELS) {
  const failed = failures.some((f) => f.startsWith(label))
  console.log(`${failed ? '✗' : '✓'} ${label}${failed ? ' :: ' + failures.filter((f) => f.startsWith(label)).join('; ') : ''}`)
}
console.log(`\n${failures.length === 0 ? 'ALL CHECKS PASSED' : failures.length + ' CHECK(S) FAILED'}`)
console.log(`Before revision: ${BEFORE_REV}`)
console.log(`After  revision: ${AFTER_REV}`)
process.exit(failures.length === 0 ? 0 : 1)
