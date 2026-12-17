/**
 * #314 Before/After real-application evidence capture: 「转证明」快速通道.
 *
 * Starts two isolated DSH Web instances (separate DSH_HOME + SOKO_DSH_DATA,
 * ports 3981/3982, CDP 9346) on the same machine and DSH 0.3.0-rc.2, and
 * drives each with headless Chrome over CDP through the same learner actions:
 *
 *   seed quiz state: issued_qid=I.11.lattice-void-2, history=I.11.lattice-1..4
 *   /sokonanoda-fast-think on
 *   开始做题                         # re-shows the issued choice card
 *   (After only) click 【转证明】    # sends `> I.11.lattice-void-2 · 转证明题`
 *
 *   Before = origin/main plugin/repo (baseline commit; see before-verify.json)
 *   After  = this worktree (the implementation commit; see after-verify.json)
 *
 * The cards are real DSH Web renders (no mockup); DOM readings and screenshots
 * come from the same run and are written next to this script:
 * before-verify.json / after-verify.json / before-choice-card.png /
 * after-choice-card.png / after-switched-proof-card.png.
 *
 *   node reports/2026-12-17-proof-fast-channel/capture.mjs
 *
 * Env overrides:
 *   PR314_BEFORE_WT  baseline worktree (default /tmp/pr314-before-wt; created
 *                    detached at origin/main when missing)
 *   PR314_CAP        scratch dir for isolated homes/servers (default
 *                    /tmp/pr314cap-capture)
 *   CHROME           headless Chrome binary (default: Playwright cache below)
 *   DSH_BIN          dsh executable (default: `dsh` from PATH)
 *   SOKONANODA_BIN   kernel binary handed to the isolated DSH instances
 */
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(DIR, '../..')
const BEFORE_WT = process.env.PR314_BEFORE_WT || '/tmp/pr314-before-wt'
const CAP = process.env.PR314_CAP || '/tmp/pr314cap-capture'
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const PORT_BEFORE = 3981
const PORT_AFTER = 3982
const CDP_PORT = 9346
const CHOICE_QID = 'I.11.lattice-void-2'
const PROOF_ID = 'set-theory/I.11/unit30-lattices/inf_empty_iff_top'
const OTHER_PROOF_ID = 'set-theory/I.11/unit30-lattices/upper_bound_mono'
const ANSWERED_QIDS = ['I.11.lattice-1', 'I.11.lattice-2', 'I.11.lattice-3', 'I.11.lattice-4']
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

const kernel = process.env.SOKONANODA_BIN || path.join(REPO, 'target/debug/sokonanoda')
const hasKernel = fs.existsSync(kernel)
if (!hasKernel) {
  console.warn('warning: no repo-built kernel at ' + kernel + '; scripts/soko falls back to its cache')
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
  if (hasKernel) env.SOKONANODA_BIN = kernel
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
const READ_CHOICE = `(() => {
  const fences = [...document.querySelectorAll('.dslc-fence')];
  const fence = fences[0] || null;
  if (fence === null) return { fenceCount: 0, tail: document.body.innerText.slice(-500) };
  const head = fence.querySelector('.dslc-question-head');
  const proof = fence.querySelector('.dslc-to-proof');
  return {
    fenceCount: fences.length,
    kind: fence.getAttribute('data-learn-card-fence') || '',
    cardText: fence.innerText,
    code: (fence.querySelector('.dslc-code-line') || {}).innerText || '',
    optionCount: fence.querySelectorAll('li.dslc-opt').length,
    headCount: head === null ? 0 : 1,
    headChildren: head === null ? [] : [...head.children].map((x) => x.className || x.tagName),
    toProofCount: fence.querySelectorAll('.dslc-to-proof').length,
    toProof: proof === null ? null : {
      text: proof.innerText.trim(),
      action: proof.getAttribute('data-action') || '',
      title: proof.title || '',
      height: Math.round(proof.getBoundingClientRect().height),
    },
    viewport: { width: window.innerWidth, height: window.innerHeight },
    theme: (document.documentElement.dataset.theme || document.body.dataset.theme || ''),
    locale: document.documentElement.lang || navigator.language,
  };
})()`

const READ_LAST = `(() => {
  const fences = [...document.querySelectorAll('.dslc-fence')];
  const fence = fences[fences.length - 1] || null;
  if (fence === null) return { fenceCount: 0 };
  const idNode = fence.querySelector('.dslc-proof-id');
  const sourceNode = fence.querySelector('.dslc-proof-source');
  return {
    fenceCount: fences.length,
    kind: fence.getAttribute('data-learn-card-fence') || '',
    cardText: fence.innerText,
    proofId: idNode === null ? '' : idNode.innerText.trim(),
    source: sourceNode === null ? '' : sourceNode.innerText.trim(),
    buttons: [...fence.querySelectorAll('button')].map((b) => b.getAttribute('data-action') || ''),
    viewport: { width: window.innerWidth, height: window.innerHeight },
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

/** Seed the engine state so the choice card is I.11.lattice-void-2 (with lattice-1..4 answered). */
function seedQuizState(dataDir) {
  const quizDir = path.join(dataDir, 'quiz')
  fs.mkdirSync(quizDir, { recursive: true })
  const state = {
    version: 1,
    session: '',
    order_mode: 'sequential',
    issued_qid: CHOICE_QID,
    issued_code: null,
    history: ANSWERED_QIDS.map((qid) => ({ qid, choice: 1, correct: true, at: '2020-01-01T00:00:00Z' })),
    flow: { served: 0, lastExercise: 0 },
    issued_proof: null,
    proof_body: [],
    proof_done: {},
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

  /* 2) re-show the issued choice question from the seeded engine state */
  await sendText(d, '开始做题')
  let fenceWait = await d.waitFor(`document.querySelectorAll('.dslc-fence').length > 0`, 25000)
  if (fenceWait < 0) {
    // one retry for a lost first message on a freshly created session
    await sendText(d, '开始做题')
    fenceWait = await d.waitFor(`document.querySelectorAll('.dslc-fence').length > 0`, 30000)
  }
  if (fenceWait < 0) {
    throw new Error(`${side}: choice card never rendered; tail=` + (await d.evaluate('document.body.innerText')).slice(-800))
  }
  await sleep(1200)
  await d.evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true')
  await sleep(300)
  const choice = await d.evaluate(READ_CHOICE)
  const stateBefore = readQuizState(dataDir)
  await d.shot(`${side}-choice-card.png`)

  let switched = null
  let stateAfter = null
  if (side === 'after') {
    const clicked = await d.evaluate(`(() => { const b = document.querySelector('.dslc-to-proof'); if (!b) return false; b.click(); return true })()`)
    if (!clicked) throw new Error('after: .dslc-to-proof button not found')
    const switchedWait = await d.waitFor(`document.querySelectorAll('.dslc-fence').length >= 2`, 30000)
    if (switchedWait < 0) {
      throw new Error('after: switched proof card never rendered; tail=' + (await d.evaluate('document.body.innerText')).slice(-800))
    }
    await sleep(1000)
    await d.evaluate(`(() => { const fs = [...document.querySelectorAll('.dslc-fence')]; const last = fs[fs.length - 1]; if (last) last.scrollIntoView({ block: 'center' }); return true })()`)
    await sleep(350)
    switched = await d.evaluate(READ_LAST)
    stateAfter = readQuizState(dataDir)
    await d.shot('after-switched-proof-card.png')
  }
  await sleep(500)
  return { choice, stateBefore, switched, stateAfter }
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
const b = beforeResult.choice
const a = afterResult.choice
const stateBeforeAfter = afterResult.stateBefore || {}
const switched = afterResult.switched || {}
const stateAfter = afterResult.stateAfter || {}

check('before choice card rendered', b.fenceCount >= 1, b.fenceCount)
check('before renders the seeded choice question',
  b.kind === 'question' && String(b.code).includes(CHOICE_QID), { kind: b.kind, code: b.code })
check('before has no 转证明 control', b.toProofCount === 0, b.toProofCount)
check('before has no .dslc-question-head row', b.headCount === 0, b.headCount)
check('before state seeds issued_qid=I.11.lattice-void-2',
  beforeResult.stateBefore !== null && beforeResult.stateBefore.issued_qid === CHOICE_QID,
  beforeResult.stateBefore && beforeResult.stateBefore.issued_qid)

check('after choice card rendered', a.fenceCount >= 1, a.fenceCount)
check('after renders the seeded choice question',
  a.kind === 'question' && String(a.code).includes(CHOICE_QID), { kind: a.kind, code: a.code })
check('after shows one 转证明 control in the head row', a.toProofCount === 1 && a.headCount === 1,
  { toProof: a.toProofCount, head: a.headCount })
check('after control is button.dslc-to-proof[data-action="to-proof"] with label 转证明',
  a.toProof !== null && a.toProof.action === 'to-proof' && a.toProof.text === '转证明', a.toProof)
check('after control title names the source-line correspondence',
  a.toProof !== null && String(a.toProof.title).includes('source 行'), a.toProof && a.toProof.title)
check('after head row puts id and 转证明 on opposite ends',
  JSON.stringify(a.headChildren) === JSON.stringify(['dslc-code-line dslc-code-tag', 'dslc-to-proof']),
  a.headChildren)
check('after control is 22px high', a.toProof !== null && a.toProof.height === 22, a.toProof && a.toProof.height)
check('after click state still keeps issued_qid',
  stateBeforeAfter.issued_qid === CHOICE_QID, stateBeforeAfter.issued_qid)
check('after clicked → second card appears', (switched.fenceCount || 0) >= 2, switched.fenceCount)
check('after clicked → proof card kind', switched.kind === 'proof', switched.kind)
check('after clicked → proof id is inf_empty_iff_top', switched.proofId === PROOF_ID, switched.proofId)
check('after clicked → proof source is same line :92',
  String(switched.source).endsWith(':92'), switched.source)
check('after click state issued_proof is inf_empty_iff_top',
  stateAfter.issued_proof === PROOF_ID, stateAfter.issued_proof)
check('after click state issued_qid still I.11.lattice-void-2',
  stateAfter.issued_qid === CHOICE_QID, stateAfter.issued_qid)
check('after click state proof_body reset empty',
  Array.isArray(stateAfter.proof_body) && stateAfter.proof_body.length === 0, stateAfter.proof_body)
check('after click decision is proof-switch from I.11.lattice-void-2',
  stateAfter.last_decision !== null && stateAfter.last_decision.reason === 'proof-switch'
  && stateAfter.last_decision.from === CHOICE_QID, stateAfter.last_decision)
check('after click did not record upper_bound_mono done/skipped',
  !(stateAfter.proof_done && stateAfter.proof_done[OTHER_PROOF_ID])
  && !(stateAfter.proof_skipped || []).includes(OTHER_PROOF_ID),
  { done: stateAfter.proof_done, skipped: stateAfter.proof_skipped })

const meta = {
  capturedAt: new Date().toISOString(),
  dshVersion: execFileSync(DSH_BIN, ['--version'], { encoding: 'utf8' }).trim(),
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  kernel: hasKernel ? kernel : null,
  choiceQid: CHOICE_QID,
  proofId: PROOF_ID,
  replacedProofId: OTHER_PROOF_ID,
  viewport: { width: 1440, height: 1000 },
  locale: 'zh-CN',
  theme: 'light (default)',
  beforeRevision: BEFORE_REV,
  afterRevision: AFTER_REV,
}

const CHECK_LABELS = [
  'before choice card rendered',
  'before renders the seeded choice question',
  'before has no 转证明 control',
  'before has no .dslc-question-head row',
  'before state seeds issued_qid=I.11.lattice-void-2',
  'after choice card rendered',
  'after renders the seeded choice question',
  'after shows one 转证明 control in the head row',
  'after control is button.dslc-to-proof[data-action="to-proof"] with label 转证明',
  'after control title names the source-line correspondence',
  'after head row puts id and 转证明 on opposite ends',
  'after control is 22px high',
  'after click state still keeps issued_qid',
  'after clicked → second card appears',
  'after clicked → proof card kind',
  'after clicked → proof id is inf_empty_iff_top',
  'after clicked → proof source is same line :92',
  'after click state issued_proof is inf_empty_iff_top',
  'after click state issued_qid still I.11.lattice-void-2',
  'after click state proof_body reset empty',
  'after click decision is proof-switch from I.11.lattice-void-2',
  'after click did not record upper_bound_mono done/skipped',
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

writeVerify('before', {
  choice: beforeResult.choice,
  stateBefore: beforeResult.stateBefore,
})
writeVerify('after', {
  choice: afterResult.choice,
  stateBefore: afterResult.stateBefore,
  switched: afterResult.switched,
  stateAfter: afterResult.stateAfter,
})

for (const label of CHECK_LABELS) {
  const failed = failures.some((f) => f.startsWith(label))
  console.log(`${failed ? '✗' : '✓'} ${label}${failed ? ' :: ' + failures.filter((f) => f.startsWith(label)).join('; ') : ''}`)
}
console.log(`\n${failures.length === 0 ? 'ALL CHECKS PASSED' : failures.length + ' CHECK(S) FAILED'}`)
console.log(`Before revision: ${BEFORE_REV}`)
console.log(`After  revision: ${AFTER_REV}`)
process.exit(failures.length === 0 ? 0 : 1)
