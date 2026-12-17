/**
 * #315 Before/After real-application evidence capture: 选择题卡 UI 重设计.
 *
 * Starts two isolated DSH Web instances (separate DSH_HOME + SOKO_DSH_DATA,
 * ports 3983/3984, CDP 9351) on the same machine and drives each with headless
 * Chrome over CDP through the same learner actions:
 *
 *   seed quiz state: issued_qid=I.11.lattice-void-2, history=I.11.lattice-1..4
 *   /sokonanoda-fast-think on
 *   开始做题                                  # re-shows the issued choice card
 *   read choice card DOM + Chrome Range boxes # screenshots + verified geometry
 *   hover title chip + 转证明 with a real pointer # computed :hover background/border
 *   click the last option row (real mouse)    # 我不知道 (Before) / 给点提示 (After)
 *   wait for the knowledge card               # screenshots + engine state checks
 *
 *   Before = origin/main baseline worktree (detached at 01c4c460; see
 *            before-verify.json)
 *   After  = this worktree at the #315 final PR head 59fdec76 (merge of the
 *            #315 branch with origin/main 01c4c460; #315 UI = ae9a88c1 +
 *            0f4a9da4, host gating = 956acd14, plus main's #318/#319 proof/goal
 *            changes; see after-verify.json)
 *
 * The cards are real DSH Web renders (no mockup); DOM readings, Chrome Range
 * text boxes, engine state and screenshots come from the same run and are
 * written next to this script:
 *   before-verify.json / after-verify.json
 *   before-choice-card.png / after-choice-card.png
 *   before-hint-card.png / after-hint-card.png
 *
 *   node reports/2026-12-17-question-card-ui/capture.mjs
 *
 * Env overrides:
 *   PR315_BEFORE_WT  baseline worktree (default /tmp/pr315-before-wt; created
 *                    detached at origin/main when missing)
 *   PR315_AFTER_WT   worktree under test (default: this repository)
 *   PR315_CAP        scratch dir for isolated homes/servers (default
 *                    /tmp/pr315cap-capture)
 *   PR315_SIDES      both (default) | before | after  (single-side rehearsal)
 *   PR315_PORT_BEFORE / PR315_PORT_AFTER / PR315_CDP_PORT  port overrides
 *   CHROME           headless Chrome binary (default: Playwright cache below)
 *   DSH_BIN          dsh executable (default: `dsh` from PATH)
 *   SOKONANODA_BIN   kernel binary handed to the isolated DSH instances
 *                    (default: <repo>/target/debug/sokonanoda when present)
 */
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(DIR, '../..')
const BEFORE_WT = process.env.PR315_BEFORE_WT || '/tmp/pr315-before-wt'
const AFTER_WT = process.env.PR315_AFTER_WT || REPO
const CAP = process.env.PR315_CAP || '/tmp/pr315cap-capture'
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const SIDES = process.env.PR315_SIDES || 'both'
if (!['both', 'before', 'after'].includes(SIDES)) throw new Error('PR315_SIDES must be both|before|after: ' + SIDES)
const RUN_BEFORE = SIDES !== 'after'
const RUN_AFTER = SIDES !== 'before'
const PORT_BEFORE = Number(process.env.PR315_PORT_BEFORE || 3983)
const PORT_AFTER = Number(process.env.PR315_PORT_AFTER || 3984)
const CDP_PORT = Number(process.env.PR315_CDP_PORT || 9351)
const CHOICE_QID = 'I.11.lattice-void-2'
const ANSWERED_QIDS = ['I.11.lattice-1', 'I.11.lattice-2', 'I.11.lattice-3', 'I.11.lattice-4']
/* #315 baseline = origin/main when this report was captured (merge of #320:
 * #318/#319 proof-card feedback + tactic scoping; choice card identical to
 * 23a1570b; no #315 changes). The baseline worktree must be at this commit. */
const EXPECTED_BEFORE = '01c4c46022a18ed3f58fbfbcd32ed112faac9550'
/* #315 final After (PR head) = 59fdec76ddd02451f775cddefa1dde3937454032:
 *   merge of origin/main 01c4c460 (#318/#319 proof/goal cards) into the #315
 *   branch: ae9a88c1 (question-card UI) + 0f4a9da4 (CARD_CSS injection fix)
 *   + 956acd14 (host-side proof-gating for explain phrases; index.js only)
 *   + 54c5181a (STATUS archive). Relative to 0f4a9da4, client.js changes come
 *   only from main's #318/#319 (proof feedback button / goal rewind removal /
 *   .dslc-tactic-btn rules); choice + knowledge card paths are untouched. */
const EXPECTED_AFTER = '59fdec76ddd02451f775cddefa1dde3937454032'
const TOL = 0.5
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const checks = []
const failures = []
function check(label, condition, detail) {
  const ok = condition === true
  checks.push({ label, ok, detail: ok ? undefined : detail })
  if (!ok) failures.push(label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)))
  return ok
}

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim()
}

/* ------------------------------------------------------- baseline worktree */
if (!fs.existsSync(BEFORE_WT)) {
  fs.mkdirSync(path.dirname(BEFORE_WT), { recursive: true })
  try {
    execFileSync('git', ['-C', REPO, 'fetch', 'origin'], { stdio: 'pipe', timeout: 60000 })
  } catch {
    console.warn('warning: git fetch origin failed; using the local origin/main ref')
  }
  execFileSync('git', ['-C', REPO, 'worktree', 'add', '--detach', BEFORE_WT, 'origin/main'], { stdio: 'inherit' })
}
const BEFORE_REV = git(BEFORE_WT, ['rev-parse', 'HEAD'])
if (BEFORE_REV !== EXPECTED_BEFORE) {
  throw new Error(
    'baseline worktree ' + BEFORE_WT + ' is at ' + BEFORE_REV + ', expected the #315 baseline ' + EXPECTED_BEFORE
    + '. Recreate it: git -C ' + REPO + ' worktree remove --force ' + BEFORE_WT
    + ' && git -C ' + REPO + ' worktree add --detach ' + BEFORE_WT + ' ' + EXPECTED_BEFORE)
}
if (!fs.existsSync(path.join(BEFORE_WT, 'dsh/plugins/sokonanoda-dsh/index.js'))) {
  throw new Error('baseline worktree has no plugin: ' + BEFORE_WT)
}
const AFTER_REV = RUN_AFTER ? git(AFTER_WT, ['rev-parse', 'HEAD']) : null
if (RUN_AFTER && !fs.existsSync(path.join(AFTER_WT, 'dsh/plugins/sokonanoda-dsh/index.js'))) {
  throw new Error('after worktree has no plugin: ' + AFTER_WT)
}
if (RUN_AFTER && AFTER_REV !== EXPECTED_AFTER) {
  throw new Error(
    'after worktree ' + AFTER_WT + ' is at ' + AFTER_REV + ', expected the #315 After commit ' + EXPECTED_AFTER
    + '. Check out the After commit (or set PR315_AFTER_WT to a worktree at ' + EXPECTED_AFTER + ').')
}
/* Code under test must match the commit we record (the report files themselves
 * live under reports/ and are not part of the runtime). */
const beforeDirty = git(BEFORE_WT, ['status', '--porcelain', '--', 'dsh', 'learn', 'courses'])
const afterDirty = RUN_AFTER ? git(AFTER_WT, ['status', '--porcelain', '--', 'dsh', 'learn', 'courses']) : ''

/* ------------------------------------------------------- isolated profiles */
fs.rmSync(CAP, { recursive: true, force: true })
fs.mkdirSync(CAP, { recursive: true, mode: 0o700 })
fs.chmodSync(CAP, 0o700)
const credSrc = path.join(os.homedir(), '.dsh/.credentials.yaml')
const credText = fs.readFileSync(credSrc, 'utf8')
const tokenMatch = credText.match(/^\s+MRA_RELAY_TOKEN:\s*(\S+)\s*$/m)
if (tokenMatch === null) throw new Error('MRA_RELAY_TOKEN missing from ' + credSrc)
const relayToken = tokenMatch[1]

/* One chat model config for session creation (same provider as the owner's
 * profile); the exam turns themselves are answered by the local engine. */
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

/* ------------------------------------------------------------- processes */
const servers = []
const browsers = []
let cleanedUp = false

function killTree(child, signal = 'SIGKILL') {
  if (!child || child.pid === undefined) return
  try { process.kill(-child.pid, signal) } catch {
    try { child.kill(signal) } catch { /* gone */ }
  }
}

function portOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port })
    let settled = false
    const done = (open) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(350, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

async function waitPortClosed(port, timeoutMs = 5000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (!(await portOpen(port))) return true
    await sleep(150)
  }
  return !(await portOpen(port))
}

async function cleanupAll() {
  if (cleanedUp) return
  cleanedUp = true
  for (const child of [...browsers, ...servers]) killTree(child)
  await sleep(350)
  /* Do not leave the copied relay credentials behind in the scratch homes. */
  for (const side of ['before', 'after']) {
    try { fs.rmSync(path.join(CAP, `home-${side}`, '.credentials.yaml'), { force: true }) } catch { /* already gone */ }
  }
  const ports = [CDP_PORT]
  if (RUN_BEFORE) ports.push(PORT_BEFORE)
  if (RUN_AFTER) ports.push(PORT_AFTER)
  const stillOpen = []
  for (const port of ports) {
    if (!(await waitPortClosed(port, 4000))) stillOpen.push(port)
  }
  if (stillOpen.length > 0) console.warn('warning: ports still open after cleanup: ' + stillOpen.join(', '))
}

process.on('exit', () => { for (const child of [...browsers, ...servers]) killTree(child) })
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => { cleanupAll().finally(() => process.exit(130)) })
}

function prepareHome(side, worktree) {
  const home = path.join(CAP, `home-${side}`)
  const data = path.join(CAP, `data-${side}`)
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(data, { recursive: true })
  fs.copyFileSync(credSrc, path.join(home, '.credentials.yaml'))
  fs.chmodSync(path.join(home, '.credentials.yaml'), 0o600)
  const env = { ...process.env, DSH_HOME: home }
  try {
    execFileSync(DSH_BIN, ['plugin', '--profile', 'web', 'add', path.join(worktree, 'dsh/plugins/sokonanoda-dsh')], { env, stdio: 'pipe' })
  } catch (error) {
    throw new Error(`dsh plugin add failed (${side}): ` + String(error.stderr || error.message))
  }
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
    cwd: worktree, env, stdio: ['ignore', out, out], detached: true,
  })
  servers.push(child)
  let log = ''
  const re = new RegExp(`http://127\\.0\\.0\\.1:${port}/\\?token=([A-Za-z0-9_-]+)`)
  for (let i = 0; i < 160; i += 1) {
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
  ], { stdio: 'ignore', detached: true })
  browsers.push(chrome)
  return chrome
}

async function connectChrome() {
  for (let i = 0; i < 120; i += 1) {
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
  const once = (method, timeoutMs = 30000) => new Promise((resolve, reject) => {
    let waiter
    const timer = setTimeout(() => {
      const index = eventWaiters.indexOf(waiter)
      if (index >= 0) eventWaiters.splice(index, 1)
      reject(new Error('timeout waiting ' + method))
    }, timeoutMs)
    waiter = { method, resolve: (params) => { clearTimeout(timer); resolve(params) } }
    eventWaiters.push(waiter)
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
  const mouseMove = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
  }
  const mouseClick = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 })
  }
  const waitFor = async (expression, timeoutMs = 20000) => {
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      if (await evaluate(expression) === true) return Date.now() - started
      await sleep(200)
    }
    return -1
  }
  return { send, evaluate, navigate, shot, key, mouseMove, mouseClick, waitFor }
}

/* ------------------------------------------------------------------ reads */
const PAGE_HELPERS = `
  const round = (n) => Math.round(n * 100) / 100;
  const cls = (el) => { if (!el) return ''; return typeof el.className === 'string' ? el.className : (el.getAttribute('class') || ''); };
  const rectOf = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: round(r.left), right: round(r.right), top: round(r.top), bottom: round(r.bottom), width: round(r.width), height: round(r.height), centerX: round((r.left + r.right) / 2), centerY: round((r.top + r.bottom) / 2) };
  };
  const textBox = (el) => {
    if (!el) return null;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode()) !== null) {
      const value = node.nodeValue || '';
      if (value.trim() === '') continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      if (r.width > 0 || r.height > 0) {
        return { left: round(r.left), right: round(r.right), top: round(r.top), bottom: round(r.bottom), width: round(r.width), height: round(r.height), centerY: round((r.top + r.bottom) / 2), text: value.trim() };
      }
    }
    return null;
  };
  const probeStyle = (el, prop, value, outProp) => {
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;' + prop + ':' + value;
    (el || document.body).appendChild(probe);
    const out = getComputedStyle(probe)[outProp];
    probe.remove();
    return out;
  };
  const cssRuleFor = (needle) => {
    const hits = [];
    const styleEl = document.querySelector('style[data-plugin-css="@local/dsh-learn-card/card.css"]');
    const sheets = styleEl !== null && styleEl.sheet !== null ? [styleEl.sheet] : [...document.styleSheets];
    for (const sheet of sheets) {
      let rules = null;
      try { rules = sheet.cssRules; } catch (error) { continue; }
      if (!rules) continue;
      for (const rule of [...rules]) {
        if (!rule.selectorText) continue;
        const selectors = rule.selectorText.split(',').map((s) => s.trim());
        if (selectors.includes(needle)) hits.push({ selector: rule.selectorText, cssText: rule.style.cssText });
      }
    }
    return hits;
  };
  const styleOf = (el) => {
    if (!el) return null;
    const s = getComputedStyle(el);
    return { display: s.display, alignItems: s.alignItems, alignSelf: s.alignSelf, justifyContent: s.justifyContent, flexDirection: s.flexDirection, flexWrap: s.flexWrap, gap: s.gap, rowGap: s.rowGap, columnGap: s.columnGap, height: s.height, minHeight: s.minHeight, boxSizing: s.boxSizing, paddingLeft: s.paddingLeft, paddingRight: s.paddingRight, paddingTop: s.paddingTop, paddingBottom: s.paddingBottom, marginLeft: s.marginLeft, marginTop: s.marginTop, marginBottom: s.marginBottom, borderRadius: s.borderRadius, color: s.color, backgroundColor: s.backgroundColor, borderColor: s.borderColor, borderTopColor: s.borderTopColor, borderRightColor: s.borderRightColor, borderBottomColor: s.borderBottomColor, borderLeftColor: s.borderLeftColor, borderStyle: s.borderStyle, borderWidth: s.borderWidth, fontSize: s.fontSize, fontWeight: s.fontWeight, lineHeight: s.lineHeight, letterSpacing: s.letterSpacing, fontFamily: s.fontFamily, fontVariantNumeric: s.fontVariantNumeric, whiteSpace: s.whiteSpace, position: s.position };
  };
  const desc = (el) => el === null || el === undefined ? null : { tag: el.tagName.toLowerCase(), className: cls(el), text: (el.innerText || '').trim() };
  const userEchoes = (targets) => [...document.querySelectorAll('body *')].filter((el) => el.children.length === 0 && el.closest('.dslc-fence') === null && targets.includes((el.textContent || '').trim())).map(desc);
`

const READ_CHOICE = `(() => {
  ${PAGE_HELPERS}
  const fences = [...document.querySelectorAll('.dslc-fence')];
  const fence = fences[0] || null;
  const card = fence !== null ? (fence.querySelector('.dslc-card') || fence) : null;
  const scope = card || document;
  const q = (sel) => (scope.querySelector ? scope.querySelector(sel) : null);
  const qa = (sel) => (scope.querySelectorAll ? [...scope.querySelectorAll(sel)] : []);
  const header = q('.dslc-question-header');
  const head = q('.dslc-question-head');
  const chip = q('button.dslc-code-tag') || q('.dslc-code-tag');
  const toProof = q('.dslc-to-proof');
  const pathLine = q('p.dslc-path-line');
  const lists = qa('ul.dslc-options');
  const ul = lists[0] || null;
  const skipRow = q('li.dslc-opt-skip');
  const letterHint = q('.dslc-letter-hint');
  const pluginStyle = document.querySelector('style[data-plugin-css="@local/dsh-learn-card/card.css"]');
  const pluginCssText = pluginStyle !== null ? (pluginStyle.textContent || '') : '';
  const tokens = {
    secondary: probeStyle(card, 'color', 'var(--dsw-alias-label-secondary, #4b5563)', 'color'),
    tertiary: probeStyle(card, 'color', 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary, #6b7280))', 'color'),
    hoverBg: probeStyle(card, 'background-color', 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.10))', 'backgroundColor'),
    bgBase: probeStyle(card, 'background-color', 'var(--dsw-alias-bg-base, #ffffff)', 'backgroundColor'),
    labelPrimary: probeStyle(card, 'color', 'var(--dsw-alias-label-primary, #15171a)', 'color'),
    borderL2: probeStyle(card, 'border-top', '1px solid var(--dsw-alias-border-l2, #d5d8dd)', 'borderTopColor'),
    borderL3: probeStyle(card, 'border-top', '1px solid var(--dsw-alias-border-l3, rgba(127,127,127,.38))', 'borderTopColor'),
  };
  const liOf = (list) => [...list.children].filter((c) => c.tagName === 'LI').map((li) => ({ className: cls(li), letter: li.getAttribute('data-letter') || '', text: (li.innerText || '').trim(), ariaLabel: li.getAttribute('aria-label') || '', isSkip: li.classList.contains('dslc-opt-skip') }));
  return {
    fenceCount: fences.length,
    kind: fence !== null ? (fence.getAttribute('data-learn-card-fence') || '') : '',
    cardText: fence !== null ? fence.innerText : '',
    bodyHasFastThink: document.body.innerText.includes('快思考'),
    bodyHasLightning: document.body.innerText.includes('⚡'),
    fenceRect: rectOf(fence),
    cardRect: rectOf(card),
    code: chip !== null ? chip.innerText.trim() : (q('.dslc-code-line') !== null ? q('.dslc-code-line').innerText.trim() : ''),
    styleTagPresent: document.head.innerHTML.includes('dslc-code-tag'),
    injectedStyle: {
      present: pluginStyle !== null,
      connected: pluginStyle !== null && pluginStyle.isConnected === true,
      parentTag: pluginStyle !== null && pluginStyle.parentNode !== null ? pluginStyle.parentNode.tagName : null,
      bytes: pluginCssText.length,
      hasCodeTagHover: pluginCssText.includes('.dslc-code-tag:hover{'),
      hasToProofHover: pluginCssText.includes('.dslc-to-proof:hover{'),
      hasCodeTagFocusVisible: pluginCssText.includes('.dslc-code-tag:focus-visible{'),
      hasToProofFocusVisible: pluginCssText.includes('.dslc-to-proof:focus-visible{'),
      sheetRules: pluginStyle !== null && pluginStyle.sheet !== null ? (() => { try { return pluginStyle.sheet.cssRules.length; } catch (error) { return -1; } })() : 0,
    },
    fastBadgeCount: document.querySelectorAll('.dslc-fast-badge').length,
    fastRowCount: document.querySelectorAll('.dslc-fast-row').length,
    fastBadgeTexts: [...document.querySelectorAll('.dslc-fast-badge')].map((e) => e.innerText.trim()),
    fenceHasFastThink: fences.map((f) => ({ kind: f.getAttribute('data-learn-card-fence') || '', fast: f.innerText.includes('快思考'), lightning: f.innerText.includes('⚡') })),
    header: {
      count: qa('.dslc-question-header').length,
      tag: header !== null ? header.tagName.toLowerCase() : null,
      className: cls(header),
      rect: rectOf(header),
      style: styleOf(header),
      children: header !== null ? [...header.children].map(desc) : [],
    },
    head: {
      count: qa('.dslc-question-head').length,
      tag: head !== null ? head.tagName.toLowerCase() : null,
      className: cls(head),
      rect: rectOf(head),
      style: styleOf(head),
      children: head !== null ? [...head.children].map((c) => Object.assign({ tag: c.tagName.toLowerCase(), rect: rectOf(c) }, desc(c))) : [],
    },
    titleChip: {
      present: chip !== null,
      count: qa('.dslc-code-tag').length,
      tag: chip !== null ? chip.tagName.toLowerCase() : null,
      className: cls(chip),
      text: chip !== null ? chip.innerText.trim() : '',
      dataTag: chip !== null ? (chip.getAttribute('data-tag') || '') : '',
      ariaLabel: chip !== null ? (chip.getAttribute('aria-label') || '') : '',
      rect: rectOf(chip),
      textBox: textBox(chip),
      style: styleOf(chip),
      inline: chip !== null ? { display: chip.style.display, alignSelf: chip.style.alignSelf, height: chip.style.height, background: chip.style.background, backgroundColor: chip.style.backgroundColor } : null,
    },
    toProof: {
      present: toProof !== null,
      count: qa('.dslc-to-proof').length,
      tag: toProof !== null ? toProof.tagName.toLowerCase() : null,
      className: cls(toProof),
      text: toProof !== null ? toProof.innerText.trim() : '',
      action: toProof !== null ? (toProof.getAttribute('data-action') || '') : '',
      title: toProof !== null ? (toProof.title || '') : '',
      rect: rectOf(toProof),
      style: styleOf(toProof),
      inline: toProof !== null ? { display: toProof.style.display, alignSelf: toProof.style.alignSelf, height: toProof.style.height, background: toProof.style.background, backgroundColor: toProof.style.backgroundColor, borderTopColor: toProof.style.borderTopColor } : null,
    },
    pathLine: {
      present: pathLine !== null,
      text: pathLine !== null ? pathLine.innerText.trim() : '',
      rect: rectOf(pathLine),
      textBox: textBox(pathLine),
      style: styleOf(pathLine),
    },
    tokens,
    cssRules: {
      codeTag: cssRuleFor('.dslc-code-tag'),
      pathLine: cssRuleFor('.dslc-path-line'),
      questionHeader: cssRuleFor('.dslc-question-header'),
      questionHead: cssRuleFor('.dslc-question-head'),
      toProof: cssRuleFor('.dslc-to-proof'),
      options: cssRuleFor('.dslc-options'),
    },
    options: {
      listCount: lists.length,
      lists: lists.map((l) => ({ className: cls(l), directLi: [...l.children].filter((c) => c.tagName === 'LI').length, li: liOf(l) })),
      firstListDirectLi: ul !== null ? [...ul.children].filter((c) => c.tagName === 'LI').length : 0,
      skipRowCount: qa('li.dslc-opt-skip').length,
      skipRow: skipRow !== null ? {
        tag: skipRow.tagName.toLowerCase(),
        className: cls(skipRow),
        text: (skipRow.innerText || '').trim(),
        ariaLabel: skipRow.getAttribute('aria-label') || '',
        dataLetter: skipRow.getAttribute('data-letter') || '',
        rect: rectOf(skipRow),
        letterClassName: skipRow.querySelector('.dslc-letter') !== null ? cls(skipRow.querySelector('.dslc-letter')) : '',
        letterText: skipRow.querySelector('.dslc-letter') !== null ? skipRow.querySelector('.dslc-letter').textContent.trim() : null,
        hintLetterCount: skipRow.querySelectorAll('.dslc-letter-hint').length,
      } : null,
      hintLetter: {
        count: qa('.dslc-letter-hint').length,
        textContent: letterHint !== null ? letterHint.textContent.trim() : null,
        innerText: letterHint !== null ? (letterHint.innerText || '').trim() : null,
        svgCount: letterHint !== null ? letterHint.querySelectorAll('svg').length : 0,
        iconHintCount: qa('.dslc-letter-hint svg.dslc-icon-hint').length,
        color: letterHint !== null ? getComputedStyle(letterHint).color : null,
        ariaHidden: letterHint !== null ? (letterHint.getAttribute('aria-hidden') || '') : '',
        rect: rectOf(letterHint),
        html: letterHint !== null ? letterHint.innerHTML : null,
      },
    },
    viewport: { width: window.innerWidth, height: window.innerHeight },
    locale: document.documentElement.lang || navigator.language,
    theme: {
      htmlClass: document.documentElement.className,
      bodyClass: document.body.className,
      htmlDataTheme: document.documentElement.getAttribute('data-theme') || '',
      bodyDataTheme: document.body.getAttribute('data-theme') || '',
      prefersDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
      bodyBg: getComputedStyle(document.body).backgroundColor,
    },
    userEchoesOutsideFences: userEchoes(['给点提示', '我不知道', '开始做题']),
  };
})()`

/** Computed hover read for one element; the real mouse is moved onto it first. */
function hoverProbe(selector) {
  return `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (el === null) return null;
    const s = getComputedStyle(el);
    return { matchesHover: el.matches(':hover'), backgroundColor: s.backgroundColor, borderTopColor: s.borderTopColor, color: s.color };
  })()`
}

const HOVER_TITLE_SELECTOR = '.dslc-fence .dslc-code-tag'
const HOVER_PROOF_SELECTOR = '.dslc-fence .dslc-to-proof'
const SKIP_ROW_SELECTOR = '.dslc-fence .dslc-opt-skip'

const READ_HINT = `(() => {
  ${PAGE_HELPERS}
  const fences = [...document.querySelectorAll('.dslc-fence')];
  const last = fences[fences.length - 1] || null;
  const first = fences[0] || null;
  return {
    fenceCount: fences.length,
    fenceKinds: fences.map((f) => f.getAttribute('data-learn-card-fence') || ''),
    kind: last !== null ? (last.getAttribute('data-learn-card-fence') || '') : '',
    cardText: last !== null ? last.innerText : '',
    firstKind: first !== null ? (first.getAttribute('data-learn-card-fence') || '') : '',
    firstCardText: first !== null ? first.innerText : '',
    fenceHasFastThink: fences.map((f) => ({ kind: f.getAttribute('data-learn-card-fence') || '', fast: f.innerText.includes('快思考'), lightning: f.innerText.includes('⚡') })),
    fastBadgeCount: document.querySelectorAll('.dslc-fast-badge').length,
    fastRowCount: document.querySelectorAll('.dslc-fast-row').length,
    lastRect: rectOf(last),
    userEchoesOutsideFences: userEchoes(['给点提示', '我不知道', '开始做题']),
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

async function readQuizState(dataDir) {
  const file = path.join(dataDir, 'quiz/default.json')
  for (let i = 0; i < 6; i += 1) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch { await sleep(150) }
  }
  return null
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

/** Real pointer interactions: hover the title chip, then click the last option row. */
/** Real pointer hover on one selector: scroll it to the viewport center, move
 * the CDP mouse onto its center, read computed style, then move the mouse away. */
async function hoverElement(d, selector) {
  await d.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el) el.scrollIntoView({ block: 'center' }); return true })()`)
  await sleep(350)
  const pos = await d.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el === null) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  if (pos === null) return null
  await d.mouseMove(pos.x, pos.y)
  await sleep(350)
  const reading = await d.evaluate(hoverProbe(selector))
  await d.mouseMove(8, 8)
  await sleep(250)
  return reading
}

/** Real pointer interactions: hover both header controls, then click the last option row. */
async function hoverAndClickSkip(d, side) {
  const titleChip = await hoverElement(d, HOVER_TITLE_SELECTOR)
  const toProof = await hoverElement(d, HOVER_PROOF_SELECTOR)

  // Click the last option row with a real mouse press at its center.
  const skipSelector = SKIP_ROW_SELECTOR
  await d.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(skipSelector)}); if (el) el.scrollIntoView({ block: 'center' }); return true })()`)
  await sleep(350)
  const clickPos = await d.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(skipSelector)}); if (el === null) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  if (clickPos === null) throw new Error(`${side}: skip row not found (${skipSelector})`)
  await d.mouseClick(clickPos.x, clickPos.y)
  return { hover: { titleChip, toProof }, click: { x: Math.round(clickPos.x), y: Math.round(clickPos.y), selector: skipSelector } }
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
    await d.waitFor(`(() => { const f = document.querySelector('.dslc-fence'); return f !== null && f.getAttribute('data-learn-card-fence') === 'question' })()`, 12000)
    await sleep(300)

    const choice = await d.evaluate(READ_CHOICE)
    const stateBefore = await readQuizState(dataDir)
    await d.shot(`${side}-choice-card.png`)

    /* 3) real pointer: hover the title chip, then click the last option row */
    const interaction = await hoverAndClickSkip(d, side)

    /* 4) the knowledge card must come back; then read state + screenshot */
    const hintWait = await d.waitFor(`(() => { const fs = [...document.querySelectorAll('.dslc-fence')]; if (fs.length < 2) return false; return fs[fs.length - 1].getAttribute('data-learn-card-fence') === 'knowledge' })()`, 30000)
    if (hintWait < 0) {
      throw new Error(`${side}: knowledge card never rendered after clicking the last option row; tail=` + (await d.evaluate('document.body.innerText')).slice(-900))
    }
    await sleep(1100)
    await d.evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true')
    const hint = await d.evaluate(READ_HINT)
    const stateAfter = await readQuizState(dataDir)
    await d.evaluate(`(() => { const fs = [...document.querySelectorAll('.dslc-fence')]; const last = fs[fs.length - 1]; if (last) last.scrollIntoView({ block: 'center' }); return true })()`)
    await sleep(400)
    await d.shot(`${side}-hint-card.png`)
    await sleep(300)
    return { choice, hover: interaction.hover, click: interaction.click, stateBefore, hint, stateAfter }
  } finally {
    killTree(browser)
    await sleep(300)
    await waitPortClosed(CDP_PORT, 6000)
  }
}

/* ------------------------------------------------------------- assertions */
function rectHeightIs(rect, expected) {
  return rect !== null && typeof rect.height === 'number' && Math.abs(rect.height - expected) <= 0.01
}

function approx(a, b, tol = TOL) {
  return typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol
}

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

function luminance(color) {
  const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(String(color || ''))
  if (match === null) return null
  const [r, g, b] = [Number(match[1]), Number(match[2]), Number(match[3])]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function isViewport(reading, width = 1440, height = 1000) {
  return reading.viewport.width === width && reading.viewport.height === height
}

function isZh(reading) {
  return String(reading.locale).toLowerCase().startsWith('zh')
}

function isLight(reading) {
  const lum = luminance(reading.tokens.bgBase)
  return reading.theme.prefersDark === false && lum !== null && lum > 200
}

function baseCss(rules, selector) {
  const hits = Array.isArray(rules) ? rules : []
  for (const rule of hits) {
    const selectors = String(rule.selector || '').split(',').map((s) => s.trim())
    if (selectors.includes(selector)) return String(rule.cssText || '')
  }
  return ''
}

function lineHeightRatio(style) {
  const lh = parseFloat(style.lineHeight)
  const fs = parseFloat(style.fontSize)
  if (!Number.isFinite(lh) || !Number.isFinite(fs) || fs === 0) return null
  return Math.round((lh / fs) * 1000) / 1000
}

function diffState(before, after) {
  if (before === null || after === null) return null
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
  const changed = keys.filter((key) => !sameJson(before[key], after[key]))
  const diff = {}
  for (const key of changed) diff[key] = { before: before[key], after: after[key] }
  return { changedKeys: changed, diff }
}

function assertBefore(res) {
  const b = res.choice
  const stateBefore = res.stateBefore || {}
  const stateAfter = res.stateAfter || {}
  const hint = res.hint || {}
  const echoes = hint.userEchoesOutsideFences || []

  check('before choice card rendered', b.fenceCount >= 1 && b.kind === 'question', { fenceCount: b.fenceCount, kind: b.kind })
  check('before renders the seeded choice question', b.kind === 'question' && String(b.code).includes(CHOICE_QID), { kind: b.kind, code: b.code })
  check('before state seeds issued_qid=I.11.lattice-void-2', res.stateBefore !== null && stateBefore.issued_qid === CHOICE_QID, stateBefore.issued_qid)
  check('before viewport is 1440x1000 / zh-CN / light', isViewport(b) && isZh(b) && isLight(b), { viewport: b.viewport, locale: b.locale, theme: b.theme, bgBase: b.tokens.bgBase })
  check('before worktree is clean at the baseline commit', beforeDirty === '', beforeDirty)
  check('before plugin CARD_CSS <style> is absent (pre-existing strict-mode injection bug)',
    b.injectedStyle.present === false && b.styleTagPresent === false,
    { injectedStyle: b.injectedStyle, styleTagPresent: b.styleTagPresent })
  check('before has one ⚡ 快思考 badge on the card', b.fastBadgeCount === 1 && b.fastRowCount === 1 && b.fastBadgeTexts.length === 1 && b.fastBadgeTexts[0].includes('⚡') && b.fastBadgeTexts[0].includes('快思考') && b.fenceHasFastThink.length >= 1 && b.fenceHasFastThink[0].fast === true && b.fenceHasFastThink[0].lightning === true, { fastBadgeCount: b.fastBadgeCount, fastRowCount: b.fastRowCount, fastBadgeTexts: b.fastBadgeTexts, fenceHasFastThink: b.fenceHasFastThink })
  check('before has no .dslc-question-header wrapper', b.header.count === 0, b.header.count)
  check('before old path line is 12px / secondary token', b.pathLine.style.fontSize === '12px' && b.pathLine.style.color === b.tokens.secondary, { fontSize: b.pathLine.style.fontSize, color: b.pathLine.style.color, secondary: b.tokens.secondary })
  check('before old skip row lives in a separate ul.dslc-skip-options', b.options.listCount === 2 && b.options.lists.some((l) => l.className.includes('dslc-skip-options') && l.directLi === 1) && b.options.lists.some((l) => l.className === 'dslc-options' && l.directLi === 4), b.options.lists)
  check('before old skip row shows ? in the circle and 我不知道', b.options.skipRow !== null && b.options.skipRow.letterText === '?' && String(b.options.skipRow.text).includes('我不知道') && b.options.skipRow.ariaLabel === '我不知道，显示知识卡', b.options.skipRow)
  check('before click old skip row → knowledge card appears', (hint.fenceCount || 0) >= 2 && hint.kind === 'knowledge' && hint.firstKind === 'question', { fenceCount: hint.fenceCount, kind: hint.kind, fenceKinds: hint.fenceKinds })
  check('before click old skip row → transcript shows sent 我不知道', echoes.some((e) => e.text === '我不知道'), echoes)
  check('before click old skip row → issued_qid stays I.11.lattice-void-2', res.stateAfter !== null && stateAfter.issued_qid === CHOICE_QID, stateAfter.issued_qid)
  check('before click old skip row → history unchanged (still 4 entries)', sameJson(stateBefore.history, stateAfter.history) && Array.isArray(stateAfter.history) && stateAfter.history.length === 4, { beforeLen: Array.isArray(stateBefore.history) ? stateBefore.history.length : null, afterLen: Array.isArray(stateAfter.history) ? stateAfter.history.length : null })
  check('before click old skip row → no grade recorded (wrong/streak unchanged)', sameJson(stateBefore.wrong, stateAfter.wrong) && sameJson(stateBefore.streak, stateAfter.streak), { wrong: [stateBefore.wrong, stateAfter.wrong], streak: [stateBefore.streak, stateAfter.streak] })
}

function assertAfter(res) {
  const a = res.choice
  const stateBefore = res.stateBefore || {}
  const stateAfter = res.stateAfter || {}
  const hint = res.hint || {}
  const echoes = hint.userEchoesOutsideFences || []
  const options = a.options
  const firstList = options.lists[0] || { li: [] }
  const tokenSecondary = a.tokens.secondary
  const tokenTertiary = a.tokens.tertiary
  const allFences = [...(a.fenceHasFastThink || []), ...(hint.fenceHasFastThink || [])]

  /* card + seed + viewport */
  check('after choice card rendered', a.fenceCount >= 1 && a.kind === 'question', { fenceCount: a.fenceCount, kind: a.kind })
  check('after renders the seeded choice question', a.kind === 'question' && String(a.code).includes(CHOICE_QID), { kind: a.kind, code: a.code })
  check('after state seeds issued_qid=I.11.lattice-void-2', res.stateBefore !== null && stateBefore.issued_qid === CHOICE_QID, stateBefore.issued_qid)
  check('after viewport is 1440x1000 / zh-CN / light', isViewport(a) && isZh(a) && isLight(a), { viewport: a.viewport, locale: a.locale, theme: a.theme, bgBase: a.tokens.bgBase })
  check('after worktree is clean at the After commit (dsh/ learn/ courses/)', afterDirty === '', afterDirty)

  /* header structure */
  check('after has exactly one .dslc-question-header', a.header.count === 1 && a.header.tag === 'div', { count: a.header.count, tag: a.header.tag })
  check('after has exactly one .dslc-question-head', a.head.count === 1 && a.head.tag === 'div', { count: a.head.count, tag: a.head.tag })
  check('after header direct children are .dslc-question-head then p.dslc-path-line',
    a.header.children.length === 2
    && a.header.children[0].tag === 'div' && a.header.children[0].className.includes('dslc-question-head')
    && a.header.children[1].tag === 'p' && a.header.children[1].className.includes('dslc-path-line'),
    a.header.children)
  check('after header is flex column with 2px gap',
    a.header.style.display === 'flex' && a.header.style.flexDirection === 'column'
    && (a.header.style.rowGap === '2px' || a.header.style.gap === '2px'),
    { display: a.header.style.display, flexDirection: a.header.style.flexDirection, gap: a.header.style.gap, rowGap: a.header.style.rowGap })
  check('after head children are exactly two, title chip then to-proof',
    a.head.children.length === 2
    && a.head.children[0].tag === 'button' && a.head.children[0].className.includes('dslc-code-line') && a.head.children[0].className.includes('dslc-code-tag')
    && a.head.children[1].tag === 'button' && a.head.children[1].className.includes('dslc-to-proof'),
    a.head.children)
  check('after head is flex row space-between with centered items',
    a.head.style.display === 'flex' && a.head.style.justifyContent === 'space-between' && a.head.style.alignItems === 'center',
    { display: a.head.style.display, justifyContent: a.head.style.justifyContent, alignItems: a.head.style.alignItems })

  /* title chip + to-proof controls */
  check('after title chip is button.dslc-code-line.dslc-code-tag for the seed qid',
    a.titleChip.present && a.titleChip.tag === 'button' && a.titleChip.className.includes('dslc-code-line') && a.titleChip.className.includes('dslc-code-tag')
    && a.titleChip.text === CHOICE_QID && a.titleChip.dataTag === 'question',
    { tag: a.titleChip.tag, className: a.titleChip.className, text: a.titleChip.text, dataTag: a.titleChip.dataTag })
  check('after to-proof is button.dslc-to-proof[data-action="to-proof"] labelled 转证明',
    a.toProof.present && a.toProof.tag === 'button' && a.toProof.count === 1 && a.toProof.action === 'to-proof' && a.toProof.text === '转证明',
    { tag: a.toProof.tag, count: a.toProof.count, action: a.toProof.action, text: a.toProof.text })
  check('after to-proof title names the fast path and source-line correspondence',
    typeof a.toProof.title === 'string' && a.toProof.title.includes('快路径') && a.toProof.title.includes('source 行'),
    a.toProof.title)

  /* geometry (Chrome Range text boxes + client rects) */
  const titleTextX = a.titleChip.textBox !== null ? a.titleChip.textBox.left : null
  const pathTextX = a.pathLine.textBox !== null ? a.pathLine.textBox.left : null
  const buttonRight = a.toProof.rect !== null ? a.toProof.rect.right : null
  const headRight = a.head.rect !== null ? a.head.rect.right : null
  const titleCy = a.titleChip.rect !== null ? a.titleChip.rect.centerY : null
  const buttonCy = a.toProof.rect !== null ? a.toProof.rect.centerY : null
  check('after title text left === path text left (±0.5px)', approx(titleTextX, pathTextX), { titleTextX, pathTextX, delta: titleTextX !== null && pathTextX !== null ? Math.round((titleTextX - pathTextX) * 100) / 100 : null })
  check('after to-proof right === head right (±0.5px)', approx(buttonRight, headRight), { buttonRight, headRight, delta: buttonRight !== null && headRight !== null ? Math.round((buttonRight - headRight) * 100) / 100 : null })
  check('after title chip and to-proof share the center line (±0.5px)', approx(titleCy, buttonCy), { titleCy, buttonCy, delta: titleCy !== null && buttonCy !== null ? Math.round((titleCy - buttonCy) * 100) / 100 : null })
  check('after title chip and to-proof are both 22px high', rectHeightIs(a.titleChip.rect, 22) && rectHeightIs(a.toProof.rect, 22), { titleHeight: a.titleChip.rect && a.titleChip.rect.height, buttonHeight: a.toProof.rect && a.toProof.rect.height })
  /* Chrome blockifies `display:inline-flex` to `flex` for flex items (both are
   * children of the flex `.dslc-question-head`), so the authored inline
   * declaration is checked as inline-flex and the computed value as flex. */
  const titleInlineDisplay = a.titleChip.inline !== null ? a.titleChip.inline.display : null
  const buttonInlineDisplay = a.toProof.inline !== null ? a.toProof.inline.display : null
  check('after title chip and to-proof declare inline-flex (computed flex as flex items) and align-self center',
    titleInlineDisplay === 'inline-flex' && buttonInlineDisplay === 'inline-flex'
    && ['flex', 'inline-flex'].includes(a.titleChip.style.display) && ['flex', 'inline-flex'].includes(a.toProof.style.display)
    && a.titleChip.style.alignSelf === 'center' && a.toProof.style.alignSelf === 'center',
    {
      title: { inlineDisplay: titleInlineDisplay, computedDisplay: a.titleChip.style.display, alignSelf: a.titleChip.style.alignSelf },
      button: { inlineDisplay: buttonInlineDisplay, computedDisplay: a.toProof.style.display, alignSelf: a.toProof.style.alignSelf },
    })

  /* title chip styles */
  check('after title chip horizontal padding is 7px (0 7px)',
    a.titleChip.style.paddingLeft === '7px' && a.titleChip.style.paddingRight === '7px'
    && a.titleChip.style.paddingTop === '0px' && a.titleChip.style.paddingBottom === '0px',
    { padding: [a.titleChip.style.paddingTop, a.titleChip.style.paddingRight, a.titleChip.style.paddingBottom, a.titleChip.style.paddingLeft] })
  check('after title chip margin-left is -7px', a.titleChip.style.marginLeft === '-7px', a.titleChip.style.marginLeft)
  check('after title chip border-radius is 6px', a.titleChip.style.borderRadius === '6px', a.titleChip.style.borderRadius)
  const titleLineRatio = lineHeightRatio(a.titleChip.style)
  check('after title chip line-height is ~1', titleLineRatio !== null && Math.abs(titleLineRatio - 1) <= 0.02, { fontSize: a.titleChip.style.fontSize, lineHeight: a.titleChip.style.lineHeight, ratio: titleLineRatio })
  check('after title chip color is the secondary token, distinct from the path tertiary token',
    tokenSecondary !== tokenTertiary && a.titleChip.style.color === tokenSecondary,
    { titleColor: a.titleChip.style.color, secondary: tokenSecondary, tertiary: tokenTertiary })
  check('after CARD_CSS <style data-plugin-css> is injected in the real page with hover/focus rules',
    a.injectedStyle.present === true && a.injectedStyle.connected === true && a.injectedStyle.parentTag === 'HEAD'
    && a.injectedStyle.hasCodeTagHover === true && a.injectedStyle.hasToProofHover === true
    && a.injectedStyle.hasCodeTagFocusVisible === true && a.injectedStyle.hasToProofFocusVisible === true
    && a.injectedStyle.sheetRules > 0,
    a.injectedStyle)
  const chipCss = baseCss(a.cssRules.codeTag, '.dslc-code-tag')
  check('after title chip CSS rule uses --dsw-alias-label-secondary', chipCss.includes('--dsw-alias-label-secondary'), chipCss || '(rule not found)')
  check('after title chip base background is transparent', a.titleChip.style.backgroundColor === 'rgba(0, 0, 0, 0)', a.titleChip.style.backgroundColor)
  const hoverTitle = res.hover !== null ? res.hover.titleChip : null
  const hoverProof = res.hover !== null ? res.hover.toProof : null
  check('after hovering the title chip paints the hover token background (non-transparent)',
    hoverTitle !== null && hoverTitle.matchesHover === true
    && hoverTitle.backgroundColor !== 'rgba(0, 0, 0, 0)' && hoverTitle.backgroundColor === a.tokens.hoverBg,
    { hover: hoverTitle, hoverBg: a.tokens.hoverBg })
  check('after hovering to-proof paints the hover token background (non-transparent)',
    hoverProof !== null && hoverProof.matchesHover === true
    && hoverProof.backgroundColor !== 'rgba(0, 0, 0, 0)' && hoverProof.backgroundColor === a.tokens.hoverBg,
    { hover: hoverProof, hoverBg: a.tokens.hoverBg })
  check('after to-proof border is border-l2 at rest and lightens to border-l3 on hover',
    a.toProof.style.borderTopColor === a.tokens.borderL2
    && hoverProof !== null && hoverProof.borderTopColor === a.tokens.borderL3
    && hoverProof.borderTopColor !== a.toProof.style.borderTopColor,
    {
      rest: a.toProof.style.borderTopColor,
      hover: hoverProof !== null ? hoverProof.borderTopColor : null,
      borderL2: a.tokens.borderL2,
      borderL3: a.tokens.borderL3,
    })

  /* path line styles */
  check('after path line font-size is 11.5px', a.pathLine.style.fontSize === '11.5px', a.pathLine.style.fontSize)
  check('after path line color is the tertiary token, distinct from secondary',
    tokenTertiary !== tokenSecondary && a.pathLine.style.color === tokenTertiary,
    { pathColor: a.pathLine.style.color, tertiary: tokenTertiary, secondary: tokenSecondary })
  const pathCss = baseCss(a.cssRules.pathLine, '.dslc-path-line')
  check('after path line CSS rule uses --dsw-alias-label-tertiary', pathCss.includes('--dsw-alias-label-tertiary'), pathCss || '(rule not found)')
  check('after path line uses tabular-nums', a.pathLine.style.fontVariantNumeric === 'tabular-nums', a.pathLine.style.fontVariantNumeric)

  /* no ⚡ 快思考 badge anywhere */
  check('after document has zero .dslc-fast-badge', a.fastBadgeCount === 0, a.fastBadgeCount)
  check('after document has zero .dslc-fast-row', a.fastRowCount === 0, a.fastRowCount)
  check('after no .dslc-fence text contains 快思考 or ⚡ (question + knowledge cards)',
    allFences.length >= 2 && allFences.every((f) => f.fast === false && f.lightning === false) && hint.fastBadgeCount === 0 && hint.fastRowCount === 0,
    { allFences, hintBadge: hint.fastBadgeCount, hintRow: hint.fastRowCount, bodyHasFastThink: a.bodyHasFastThink })

  /* option list: A-D + hint row in one ul */
  check('after card has exactly one ul.dslc-options', options.listCount === 1 && options.lists.length === 1, options.lists.map((l) => l.className))
  check('after ul.dslc-options has exactly 5 direct li children (A-D + hint row)', options.firstListDirectLi === 5 && firstList.directLi === 5, { firstListDirectLi: options.firstListDirectLi, directLi: firstList.directLi })
  check('after first 4 li are choices A-D and the last li is the hint row',
    firstList.li.length === 5
    && ['A', 'B', 'C', 'D'].every((letter, index) => firstList.li[index].letter === letter && firstList.li[index].isSkip === false)
    && firstList.li[4].isSkip === true && firstList.li[4].className.includes('dslc-opt-skip'),
    firstList.li)
  check('after old separate ul.dslc-skip-options is gone', options.listCount === 1 && !options.lists.some((l) => l.className.includes('dslc-skip-options')), options.lists.map((l) => l.className))
  check('after hint row is li.dslc-opt.dslc-opt-skip with text 给点提示 and not 我不知道',
    options.skipRow !== null && options.skipRow.className.includes('dslc-opt') && options.skipRow.className.includes('dslc-opt-skip')
    && String(options.skipRow.text).includes('给点提示') && !String(options.skipRow.text).includes('我不知道'),
    options.skipRow)
  check('after hint row aria-label is 给点提示，显示知识卡', options.skipRow !== null && options.skipRow.ariaLabel === '给点提示，显示知识卡', options.skipRow && options.skipRow.ariaLabel)
  check('after hint circle .dslc-letter-hint has one svg.dslc-icon-hint and no text',
    options.hintLetter.count === 1 && options.hintLetter.svgCount === 1 && options.hintLetter.iconHintCount === 1
    && options.hintLetter.textContent === '' && options.hintLetter.innerText === '' && options.hintLetter.ariaHidden === 'true'
    && options.skipRow !== null && options.skipRow.letterText === '',
    { count: options.hintLetter.count, svgCount: options.hintLetter.svgCount, iconHintCount: options.hintLetter.iconHintCount, textContent: options.hintLetter.textContent, innerText: options.hintLetter.innerText, ariaHidden: options.hintLetter.ariaHidden, letterText: options.skipRow && options.skipRow.letterText, html: options.hintLetter.html })
  check('after hint circle color is the tertiary token', options.hintLetter.color === tokenTertiary, { color: options.hintLetter.color, tertiary: tokenTertiary })

  /* click the hint row → knowledge card, no grading, no question swap */
  check('after clicking hint row → second fence appears', (hint.fenceCount || 0) >= 2, { fenceCount: hint.fenceCount, fenceKinds: hint.fenceKinds })
  check('after clicking hint row → second fence is a knowledge card, first stays question',
    hint.kind === 'knowledge' && hint.firstKind === 'question', { kind: hint.kind, firstKind: hint.firstKind, fenceKinds: hint.fenceKinds })
  check('after clicking hint row → transcript shows sent 给点提示 (and not 我不知道)',
    echoes.some((e) => e.text === '给点提示') && !echoes.some((e) => e.text === '我不知道'),
    echoes)
  check('after clicking hint row → state issued_qid stays I.11.lattice-void-2', res.stateAfter !== null && stateAfter.issued_qid === CHOICE_QID, stateAfter.issued_qid)
  check('after clicking hint row → history unchanged (still 4 entries)',
    sameJson(stateBefore.history, stateAfter.history) && Array.isArray(stateAfter.history) && stateAfter.history.length === 4,
    { beforeLen: Array.isArray(stateBefore.history) ? stateBefore.history.length : null, afterLen: Array.isArray(stateAfter.history) ? stateAfter.history.length : null })
  check('after clicking hint row → no grade recorded (wrong/streak unchanged)',
    sameJson(stateBefore.wrong, stateAfter.wrong) && sameJson(stateBefore.streak, stateAfter.streak),
    { wrong: [stateBefore.wrong, stateAfter.wrong], streak: [stateBefore.streak, stateAfter.streak] })
}

/* ------------------------------------------------------------------ run */
async function main() {
  /* port preflight: never collide with the owner's GUI or a stale capture */
  const wanted = [['CDP', CDP_PORT]]
  if (RUN_BEFORE) wanted.push(['before DSH web', PORT_BEFORE])
  if (RUN_AFTER) wanted.push(['after DSH web', PORT_AFTER])
  for (const [label, port] of wanted) {
    if (await portOpen(port)) {
      throw new Error(`port ${port} (${label}) is already in use; free it or override PR315_PORT_BEFORE / PR315_PORT_AFTER / PR315_CDP_PORT`)
    }
  }

  const beforeInfo = RUN_BEFORE ? prepareHome('before', BEFORE_WT) : null
  const afterInfo = RUN_AFTER ? prepareHome('after', AFTER_WT) : null
  if (beforeInfo !== null) seedQuizState(beforeInfo.data)
  if (afterInfo !== null) seedQuizState(afterInfo.data)

  let beforeResult = null
  let afterResult = null
  try {
    if (RUN_BEFORE) {
      const server = await startServer('before', BEFORE_WT, beforeInfo.home, beforeInfo.data, PORT_BEFORE)
      beforeResult = await captureSide('before', server.url, beforeInfo.data)
    }
    if (RUN_AFTER) {
      const server = await startServer('after', AFTER_WT, afterInfo.home, afterInfo.data, PORT_AFTER)
      afterResult = await captureSide('after', server.url, afterInfo.data)
    }
  } finally {
    await cleanupAll()
  }

  if (beforeResult !== null) {
    beforeResult.stateDelta = diffState(beforeResult.stateBefore, beforeResult.stateAfter)
    assertBefore(beforeResult)
  }
  if (afterResult !== null) {
    afterResult.stateDelta = diffState(afterResult.stateBefore, afterResult.stateAfter)
    assertAfter(afterResult)
  }

  const meta = {
    capturedAt: new Date().toISOString(),
    issue: 315,
    title: '选择题卡头两行（题号 chip + 转证明）/ 去掉快思考徽标 / 选项末行「给点提示」+ 灯泡图标',
    dshVersion: execFileSync(DSH_BIN, ['--version'], { encoding: 'utf8' }).trim(),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    kernel: hasKernel ? kernel : null,
    kernelVersion: hasKernel ? execFileSync(kernel, ['--version'], { encoding: 'utf8' }).trim() : null,
    choiceQid: CHOICE_QID,
    answeredQids: ANSWERED_QIDS,
    viewport: { width: 1440, height: 1000 },
    locale: 'zh-CN',
    theme: 'light (default)',
    sides: SIDES,
    expectedBeforeRevision: EXPECTED_BEFORE,
    expectedAfterRevision: EXPECTED_AFTER,
    beforeWorktree: BEFORE_WT,
    afterWorktree: AFTER_WT,
    beforeRevision: BEFORE_REV,
    afterRevision: RUN_AFTER ? AFTER_REV : null,
    beforeWorktreeDirty: beforeDirty,
    afterWorktreeDirty: RUN_AFTER ? afterDirty : null,
  }

  function writeVerify(side, payload) {
    const sideChecks = checks.filter((c) => c.label.startsWith(side + ' '))
    const sideFailures = sideChecks.filter((c) => !c.ok).map((c) => c.label + (c.detail === undefined ? '' : ' :: ' + JSON.stringify(c.detail)))
    const body = {
      ...meta,
      side,
      revision: side === 'before' ? BEFORE_REV : AFTER_REV,
      summary: {
        checks: sideChecks.length,
        passed: sideChecks.filter((c) => c.ok).length,
        failed: sideFailures.length,
      },
      readings: payload,
      checks: Object.fromEntries(sideChecks.map((c) => [c.label, c.ok])),
      failures: sideFailures,
    }
    fs.writeFileSync(path.join(DIR, `${side}-verify.json`), JSON.stringify(body, null, 2) + '\n', 'utf8')
    return body.summary
  }

  const summaries = []
  if (RUN_BEFORE) {
    const payload = {
      choice: beforeResult.choice,
      hover: beforeResult.hover,
      click: beforeResult.click,
      stateBefore: beforeResult.stateBefore,
      hint: beforeResult.hint,
      stateAfter: beforeResult.stateAfter,
      stateDelta: beforeResult.stateDelta,
    }
    summaries.push({ side: 'before', ...writeVerify('before', payload) })
  }
  if (RUN_AFTER) {
    const payload = {
      choice: afterResult.choice,
      hover: afterResult.hover,
      click: afterResult.click,
      stateBefore: afterResult.stateBefore,
      hint: afterResult.hint,
      stateAfter: afterResult.stateAfter,
      stateDelta: afterResult.stateDelta,
    }
    summaries.push({ side: 'after', ...writeVerify('after', payload) })
  }

  for (const c of checks) {
    console.log(`${c.ok ? '✓' : '✗'} ${c.label}${c.ok ? '' : ' :: ' + JSON.stringify(c.detail)}`)
  }
  console.log('')
  console.log(`${failures.length === 0 ? 'ALL CHECKS PASSED' : failures.length + ' CHECK(S) FAILED'} (${checks.length} checks)`)
  for (const s of summaries) console.log(`${s.side}: ${s.passed}/${s.checks} passed, ${s.failed} failed`)
  console.log(`Before revision: ${BEFORE_REV}`)
  if (RUN_AFTER) console.log(`After  revision: ${AFTER_REV}`)
  if (RUN_AFTER) {
    console.log(`titleTextX=${afterResult.choice.titleChip.textBox && afterResult.choice.titleChip.textBox.left} pathTextX=${afterResult.choice.pathLine.textBox && afterResult.choice.pathLine.textBox.left} buttonRight=${afterResult.choice.toProof.rect && afterResult.choice.toProof.rect.right} headRight=${afterResult.choice.head.rect && afterResult.choice.head.rect.right} titleCy=${afterResult.choice.titleChip.rect && afterResult.choice.titleChip.rect.centerY} buttonCy=${afterResult.choice.toProof.rect && afterResult.choice.toProof.rect.centerY} titleH=${afterResult.choice.titleChip.rect && afterResult.choice.titleChip.rect.height} buttonH=${afterResult.choice.toProof.rect && afterResult.choice.toProof.rect.height}`)
  }
  process.exit(failures.length === 0 ? 0 : 1)
}

main().catch(async (error) => {
  console.error('CAPTURE FAILED: ' + (error && error.stack ? error.stack : error))
  await cleanupAll()
  process.exit(2)
})
