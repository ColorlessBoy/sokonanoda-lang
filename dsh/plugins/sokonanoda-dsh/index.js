/**
 * `sokonanoda-dsh` — one language-service plugin for sokonanoda inside DSH.
 *
 * Host half:
 *  - starts the quiz fast-path service **in this process** (the course engine's
 *    state machine lives in `lib/quiz-proxy.mjs`; no separate process and no
 *    `quiz-auto` model provider);
 *  - intercepts agent-loop model calls in the `llm/stream` waterfall **only in
 *    sessions the learner explicitly opted in** via `/sokonanoda-fast-think on` (default
 *    off; control lives in `~/.dsh/state/sokonanoda-dsh/sessions.json`). Quiz
 *    turns (letters / start / continue / explain …) are answered by the local
 *    engine and streamed back as ordinary assistant text; everything else
 *    calls `next()` (the user's current model, unchanged);
 *  - turns the proxy's display-only card payloads into `learn-card` Markdown
 *    fences, so the client renders cards without adding a tool call — the
 *    underlying assistant character stream is what the model wrote/read;
 *  - registers `sokonanoda_fast_think` (status/explain/progress/log) so the model can perceive and
 *    diagnose the fast path.
 *
 * Runtime state never lives in the repository: config, quiz progress and the
 * decision history stay under `~/.dsh/state/sokonanoda-dsh/`
 * (`SOKO_DSH_DATA` overrides the whole directory).
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { classifyProofFast, parseProofAction } from './lib/proof-flow.mjs'
import { factsOfState } from './lib/proof-intent.mjs'
import { currentProofView } from './lib/proof-state.mjs'
import {
  PANEL_EXERCISE_PATH,
  PANEL_GRADE_PATH,
  handleExerciseRequest,
  handleGradeRequest,
} from './lib/exercise-panel.mjs'
import { createClassNotes, loadQuestionBank } from './lib/class-notes.mjs'
import { allowedFigureFiles, FIGURE_ROUTE } from './lib/class-notes-figures.mjs'
import { filterNotesForExport, localDay, notesHealthWarnings, renderNotesHtml, renderNotesMarkdown } from './lib/class-notes-view.mjs'

export const name = 'sokonanoda-dsh'

/** Only the tool registry is a hard dependency; the llm event is root-scoped. */
export const inject = ['tools', 'commands', 'llm']

const HERE = path.dirname(fileURLToPath(import.meta.url))
const QUIZ_CORE_FILE = path.join(HERE, 'lib', 'quiz-proxy.mjs')

/** Fence language the client half renders as a real card. */
const LEARN_CARD_FENCE = 'learn-card'
/** Minimal `learn_card` declaration: the quiz service only checks that it is declared. */
export const LEARN_CARD_TOOL_DECLARATION = {
  type: 'function',
  function: {
    name: 'learn_card',
    description: 'Display one study card (question / knowledge / lesson) in the chat.',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['question', 'knowledge', 'lesson', 'progress', 'code', 'proof', 'goal'] },
        payload: { type: 'object', additionalProperties: true },
      },
      required: ['kind', 'payload'],
      additionalProperties: false,
    },
  },
}

const START_ONLY_RE = /^\s*(?:开始做题|练几题|出题|下一题|下一道|换一题|换一道|再来一题|再来一道|继续做题|继续练习|继续答题|接着做题|继续做|继续练|next)\s*[!！。.~～?？]*\s*$/i
/* 用户 2026-12-17：「不应该有时限」——本地题库/判卷/查询默认 **0 = 不限时**，
 * 等它自然答完；只有显式配置正数（bundle / config.json / 环境变量）才启用上限。
 * 起因：`下一题` 引擎真实耗时 10.8s（host 日志 `card ... 10803ms`），旧外层 8s 先把
 * 请求 abort 掉 ⇒ 假「没判上」恢复文案，而 quiz service 随后照常把卡算完。 */
const DEFAULT_TIMEOUT_MS = 0
/** 代码题/证明题外层等待：默认同样不限时（内部各步骤也默认 0）。 */
const DEFAULT_CODE_TIMEOUT_MS = 0
const MAX_LOG_LINES = 2000
/** Read-only goal state probe: 默认不限时（冷编译/负载高都可能超过旧 3s）。 */
const DEFAULT_STATE_TIMEOUT_MS = 0
/** Cap on child output so a runaway compile can never grow the Host heap. */
const MAX_QUERY_BYTES = 8 * 1024 * 1024
/** Only the first few diagnostics travel to the preview panel. */
const MAX_STATE_DIAGNOSTICS = 3
/** Resource address prefix shared with the Sidebar document preview. */
const FILE_RESOURCE_PREFIX = 'dsh-resource://file/'
/** Same-origin read-only route the preview body polls while the cursor moves. */
const STATE_ROUTE = '/sokonanoda-state'
/** #364: read-only current proof stage for the old-card badge poll (`{ok,kind,proofId,stage,...}`). */
const PROOF_CURRENT_ROUTE = '/sokonanoda-proof-current'
/** Class-notes ledger, read-only view/Markdown and whitelisted figure assets. */
const NOTES_ROUTE = '/sokonanoda-notes'
const NOTES_VIEW_ROUTE = '/sokonanoda-notes-view'
const NOTES_MARKDOWN_ROUTE = '/sokonanoda-notes.md'
const NOTES_ASSET_ROUTE = FIGURE_ROUTE

/**
 * Repository root: the nearest ancestor that still contains the course engine.
 * @param start - directory to start walking up from.
 * @returns absolute repository root (best effort).
 */
export function findRepoRoot(start = HERE) {
  let dir = path.resolve(start)
  for (;;) {
    if (fs.existsSync(path.join(dir, 'courses', 'set-theory', 'knowledge', 'engine.py'))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return path.resolve(HERE, '..', '..')
}

const REPO = findRepoRoot()

/**
 * Default user-level data root. Never inside the repository: this directory is
 * machine-local and survives a fresh clone / a shared GitHub checkout.
 * @returns absolute data directory.
 */
export function defaultDataDir() {
  const dshHome = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : path.join(os.homedir(), '.dsh')
  return typeof process.env.SOKO_DSH_DATA === 'string' && process.env.SOKO_DSH_DATA !== ''
    ? process.env.SOKO_DSH_DATA
    : path.join(dshHome, 'state', 'sokonanoda-dsh')
}

/** Read `config.json` from the data dir; a malformed file is ignored. */
export function readFileConfig(dataDir = defaultDataDir()) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * Normalize the plugin configuration. The bundle row wins over `config.json`.
 * @param config - bundle row config.
 * @param fileConfig - parsed `config.json` (optional).
 * @returns resolved settings.
 */
export function normalizeConfig(config = {}, fileConfig = {}) {
  const merged = {
    ...(fileConfig !== null && typeof fileConfig === 'object' ? fileConfig : {}),
    ...(config !== null && typeof config === 'object' ? config : {}),
  }
  const dataDir = typeof merged.dataDir === 'string' && merged.dataDir.trim() !== ''
    ? path.resolve(merged.dataDir.trim())
    : defaultDataDir()
  const timeout = Number(merged.timeoutMs)
  const codeTimeout = Number(merged.codeTimeoutMs)
  const stateTimeout = Number(merged.stateTimeoutMs)
  const repoRoot = typeof merged.repoRoot === 'string' && merged.repoRoot.trim() !== ''
    ? path.resolve(merged.repoRoot.trim())
    : REPO
  const sokoPath = typeof merged.sokoPath === 'string' && merged.sokoPath.trim() !== ''
    ? path.resolve(merged.sokoPath.trim())
    : path.join(repoRoot, 'scripts', 'soko')
  const notesCourse = typeof merged.notesCourse === 'string' && /^[a-z0-9-]+$/.test(merged.notesCourse.trim())
    ? merged.notesCourse.trim()
    : 'set-theory'
  const orderMode = typeof merged.orderMode === 'string' && merged.orderMode.trim().toLowerCase() === 'adaptive'
    ? 'adaptive'
    : 'sequential'
  const notesFiguresDir = typeof merged.notesFiguresDir === 'string' && merged.notesFiguresDir.trim() !== ''
    ? path.resolve(merged.notesFiguresDir.trim())
    : path.join(HERE, 'docs', 'figures')
  /* 可选 backend 模式（#270 · 一个后端 · N 前端）：做题游标/历史交给
   * `learn/server.py`，插件只做前端。`backendUrl` 为空 = legacy（插件自己写
   * `quiz/*.json`）；非空但后端不可用 ⇒ engine 命令抛错（响亮失败，不静默退回
   * 本地状态 —— 那会写出第二份游标，2026-12-10 实测的 #270 现场）。 */
  const learnHome = process.env.SOKO_LEARN_HOME || path.join(os.homedir(), '.soko-learn')
  const backendUrl = typeof merged.backendUrl === 'string' ? merged.backendUrl.trim() : ''
  const backend = backendUrl === '' || merged.backendMode === false || merged.backendMode === 'off'
    ? null
    : {
        url: backendUrl,
        tokenFile: typeof merged.backendTokenFile === 'string' && merged.backendTokenFile.trim() !== ''
          ? path.resolve(merged.backendTokenFile.trim())
          : path.join(learnHome, 'token'),
        stateFile: typeof merged.backendStateFile === 'string' && merged.backendStateFile.trim() !== ''
          ? path.resolve(merged.backendStateFile.trim())
          : path.join(learnHome, 'store', 'state.json'),
        learner: typeof merged.learner === 'string' && merged.learner.trim() !== '' ? merged.learner.trim() : 'me',
      }
  return {
    enabled: merged.enabled !== false,
    dataDir,
    repoRoot,
    sokoPath,
    notesCourse,
    orderMode,
    notesFiguresDir,
    backend,
    historyPath: path.join(dataDir, 'history', 'decisions.jsonl'),
    sessionsPath: path.join(dataDir, 'sessions.json'),
    quizStateDir: path.join(dataDir, 'quiz'),
    logDir: path.join(dataDir, 'logs'),
    /* 0 = 不限时（默认）；显式正数才限时（旧配置 500+/300+ 阈值保留为正数合法性）。 */
    timeoutMs: Number.isFinite(timeout) && timeout >= 0 ? Math.floor(timeout) : DEFAULT_TIMEOUT_MS,
    codeTimeoutMs: Number.isFinite(codeTimeout) && codeTimeout >= 0
      ? Math.floor(codeTimeout)
      : DEFAULT_CODE_TIMEOUT_MS,
    stateTimeoutMs: Number.isFinite(stateTimeout) && stateTimeout >= 0
      ? Math.floor(stateTimeout)
      : DEFAULT_STATE_TIMEOUT_MS,
    decisionsLimit: Number.isFinite(Number(merged.decisionsLimit))
      ? Math.max(1, Math.min(MAX_LOG_LINES, Math.floor(Number(merged.decisionsLimit))))
      : 20,
    cards: merged.cards !== false,
  }
}

/**
 * Read the Sidebar file resource address into the Session and path it names.
 * Mirrors `dsh-util-workspace-path`'s session scope: every segment is
 * component-encoded, query/fragment suffixes are ignored, and a malformed
 * escape is not a usable address.
 * @param address - `dsh-resource://file/session/<id>/<path>` (or absolute scope).
 * @returns `{ sessionId, path }`, or null when it is not a session file address.
 */
export function parseFileResource(address) {
  if (typeof address !== 'string' || !address.startsWith(FILE_RESOURCE_PREFIX)) return null
  const end = address.search(/[?#]/)
  const tail = address.slice(FILE_RESOURCE_PREFIX.length, end === -1 ? undefined : end)
  const parts = tail.split('/')
  if (parts[0] !== 'session' || parts.length < 3) return null
  try {
    const sessionId = decodeURIComponent(parts[1])
    const filePath = parts.slice(2).map(decodeURIComponent).join('/')
    if (sessionId === '' || filePath === '') return null
    return { sessionId, path: filePath }
  } catch {
    return null
  }
}

/**
 * Whether `target` is `root` itself or sits below it (separator-aware, so
 * `/repo-other` never counts as inside `/repo`).
 * @param root - absolute container path.
 * @param target - absolute candidate path.
 * @returns true when the candidate stays inside the container.
 */
export function isPathWithin(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target))
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

/** Resolve symlinks when possible; a missing path keeps its lexical resolution. */
function realPathOf(target) {
  try {
    return typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(target) : fs.realpathSync(target)
  } catch {
    return path.resolve(target)
  }
}

/**
 * Resolve a preview resource to the one file the read-only state route may ask
 * the kernel about. A relative address resolves against the Session workspace;
 * an absolute one stays itself. The canonical file must sit inside either the
 * Session workspace or the repository, and must exist as a regular file.
 * @param options - resource address, Session workspace root and repository root.
 * @returns `{ ok: true, path, sessionId }` or `{ ok: false, code, message }`.
 */
export function resolveAllowedStatePath({ resource, workspaceRoot, repoRoot }) {
  const parsed = parseFileResource(resource)
  if (parsed === null) return { ok: false, code: 'bad-resource', message: '无法识别的文件资源地址' }
  if (!/\.sokonanoda$/i.test(parsed.path)) {
    return { ok: false, code: 'bad-resource', message: '只接受 .sokonanoda 源文件' }
  }
  if (typeof workspaceRoot !== 'string' || workspaceRoot === '') {
    return { ok: false, code: 'workspace-unavailable', message: '当前会话没有可用的工作区' }
  }
  const lexical = path.isAbsolute(parsed.path)
    ? path.resolve(parsed.path)
    : path.resolve(workspaceRoot, parsed.path)
  let info = null
  try {
    info = fs.statSync(lexical)
  } catch {
    info = null
  }
  /* A missing file is judged lexically (it cannot be read yet); an existing
   * one must also survive symlink resolution inside the real root. */
  const realTarget = info === null ? lexical : realPathOf(lexical)
  const allowedRoots = [workspaceRoot, repoRoot]
    .filter((root) => typeof root === 'string' && root !== '')
  const within = allowedRoots.some((root) => {
    if (!isPathWithin(root, lexical)) return false
    return info === null || isPathWithin(realPathOf(root), realTarget)
  })
  if (!within) return { ok: false, code: 'forbidden', message: '路径不在当前工作区或仓库内' }
  if (info === null) return { ok: false, code: 'not-found', message: '目标文件不存在' }
  if (!info.isFile()) return { ok: false, code: 'not-found', message: '目标不是普通文件' }
  return { ok: true, path: realTarget, sessionId: parsed.sessionId }
}

/**
 * Run one read-only `scripts/soko` query with an argument vector (never a
 * shell string) and a hard timeout that kills the whole child process group.
 * @param options - launcher path, working directory, arguments and timeout.
 * @returns `{ ok: true, envelope }` with the parsed JSON, or a structured error.
 */
export function runSokoCommand({ sokoPath, cwd, args, timeoutMs = DEFAULT_STATE_TIMEOUT_MS }) {
  return new Promise((resolve) => {
    if (typeof sokoPath !== 'string' || !fs.existsSync(sokoPath)) {
      resolve({ ok: false, error: { code: 'backend', message: '找不到 scripts/soko 启动器' } })
      return
    }
    const child = spawn(process.execPath, [sokoPath, ...args], {
      cwd: cwd === undefined ? path.dirname(sokoPath) : cwd,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: process.env,
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const limit = Number(timeoutMs) > 0 ? Math.floor(Number(timeoutMs)) : 0
    const finish = (result) => {
      if (settled) return
      settled = true
      if (timer !== null) clearTimeout(timer)
      resolve(result)
    }
    const killTree = (signal) => {
      try {
        if (process.platform !== 'win32' && child.pid !== undefined) process.kill(-child.pid, signal)
        else child.kill(signal)
      } catch {
        try { child.kill(signal) } catch { /* already gone */ }
      }
    }
    /* 0 = 不限时：不布置 timer，等子进程自然结束（用户 2026-12-17）。 */
    const timer = limit > 0 ? setTimeout(() => {
      killTree('SIGKILL')
      finish({ ok: false, error: { code: 'timeout', message: `状态查询超过 ${limit} ms` } })
    }, limit) : null
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      if (stdout.length > MAX_QUERY_BYTES) {
        killTree('SIGKILL')
        finish({ ok: false, error: { code: 'backend', message: '状态查询输出过大' } })
      }
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 64 * 1024) stderr += chunk
    })
    child.on('error', (error) => {
      finish({ ok: false, error: { code: 'backend', message: String(error?.message || error) } })
    })
    child.on('close', (code) => {
      const text = stdout.trim()
      if (text === '') {
        finish({
          ok: false,
          error: {
            code: code === 0 ? 'invalid-response' : 'backend',
            message: (stderr.trim() || `query 退出码 ${code}`).slice(0, 300),
          },
        })
        return
      }
      let envelope
      try {
        envelope = JSON.parse(text)
      } catch {
        finish({ ok: false, error: { code: 'invalid-response', message: 'query 输出不是 JSON' } })
        return
      }
      finish({ ok: true, envelope, code: code === null ? -1 : code })
    })
  })
}

/** Last-on-disk `query check` answer by file identity; avoids re-checking on every outside line. */
const diagnosticsCache = new Map()

/**
 * Kernel diagnostics for one file, cached by (path, mtime, size). The preview
 * uses them only to tell "cursor outside every declaration" from "the source
 * does not parse"; the answer never gates a declaration.
 * @param settings - resolved plugin settings.
 * @param file - absolute source path.
 * @returns up to {@link MAX_STATE_DIAGNOSTICS} `{ line, message }` entries.
 */
export async function diagnosticsForFile(settings, file) {
  if (diagnosticsCache.size > 40) diagnosticsCache.clear()
  let key = file
  try {
    const stat = fs.statSync(file)
    key = `${file}\u0000${stat.mtimeMs}\u0000${stat.size}`
  } catch {
    return []
  }
  if (diagnosticsCache.has(key)) return diagnosticsCache.get(key)
  const result = await runSokoCommand({
    sokoPath: settings.sokoPath,
    cwd: settings.repoRoot,
    args: ['query', 'check', '--file', file],
    timeoutMs: settings.stateTimeoutMs,
  })
  const failed = result.ok === true && result.envelope !== null && typeof result.envelope === 'object'
    ? result.envelope?.data?.failed
    : undefined
  const diagnostics = Array.isArray(failed)
    ? failed.slice(0, MAX_STATE_DIAGNOSTICS).map((item) => ({
      line: Number(item?.start_line) || 0,
      message: String(item?.message || '').slice(0, 240),
    }))
    : []
  diagnosticsCache.set(key, diagnostics)
  return diagnostics
}

/**
 * Answer one preview cursor position: a successful kernel state, or a
 * structured reason there is none (outside every declaration, file errors,
 * timeout, backend failure). The route only ever reads; nothing is written.
 * @param settings - resolved plugin settings.
 * @param file - absolute source path.
 * @param line - 1-based source line.
 * @param col - 1-based source column.
 * @returns the response body the client renders.
 */
export async function stateAnswer(settings, file, line, col) {
  const result = await runSokoCommand({
    sokoPath: settings.sokoPath,
    cwd: settings.repoRoot,
    args: ['query', 'state', '--file', file, '--line', String(line), '--col', String(col)],
    timeoutMs: settings.stateTimeoutMs,
  })
  if (result.ok !== true) return { ok: false, error: result.error }
  const envelope = result.envelope
  if (envelope !== null && typeof envelope === 'object' && envelope.ok === true
    && envelope.data !== null && typeof envelope.data === 'object') {
    return { ok: true, line, col, path: file, state: envelope.data }
  }
  const code = typeof envelope?.error?.code === 'string' ? envelope.error.code : 'invalid-response'
  const message = typeof envelope?.error?.message === 'string'
    ? envelope.error.message
    : '内核没有返回可读的状态'
  if (code === 'outside-declarations') {
    const diagnostics = await diagnosticsForFile(settings, file)
    if (diagnostics.length > 0) {
      return {
        ok: false,
        error: { code: 'file-errors', message: `源码有 ${diagnostics.length} 处错误` },
        diagnostics,
      }
    }
    return { ok: false, error: { code, message: '该位置不在任何声明内部' } }
  }
  return { ok: false, error: { code, message } }
}

/**
 * Per-session fast-path opt-in. The switch is explicit: no session is enabled
 * until the learner runs `/sokonanoda-fast-think on` there. State lives in the plugin data
 * dir (`sessions.json`), never in the repository.
 * @param file - absolute sessions.json path.
 * @returns set of enabled session ids (empty when missing/malformed).
 */
export function loadSessions(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    const out = new Set()
    for (const [sessionId, value] of Object.entries(parsed !== null && typeof parsed === 'object' ? parsed : {})) {
      if (value === true) out.add(sessionId)
    }
    return out
  } catch {
    return new Set()
  }
}

/**
 * Persist the enabled-session set atomically (tmp + rename).
 * @param file - absolute sessions.json path.
 * @param sessions - session ids currently enabled.
 */
export function saveSessions(file, sessions) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  const payload = Object.fromEntries([...sessions].sort().map((sessionId) => [sessionId, true]))
  fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
}

/**
 * One shared switch mutation for both callers: the learner's `/sokonanoda-fast-think`
 * command and the agent's `sokonanoda_fast_think` tool. Persists the session
 * allowlist and rolls back memory when the write fails.
 * @param enabledSessions - live set (mutated on success).
 * @param settings - resolved settings (sessionsPath).
 * @param sessionId - exact session to toggle.
 * @param enabled - target state.
 * @param record - decision logger.
 * @param via - 'command' | 'sokonanoda_fast_think'.
 * @returns `{ ok, enabled? , error? }`.
 */
export function setSessionEnabled(enabledSessions, settings, sessionId, enabled, record, via) {
  if (typeof sessionId !== 'string' || sessionId === '') {
    return { ok: false, error: 'session id unavailable' }
  }
  const wasEnabled = enabledSessions.has(sessionId)
  try {
    if (enabled) enabledSessions.add(sessionId)
    else enabledSessions.delete(sessionId)
    saveSessions(settings.sessionsPath, enabledSessions)
    if (typeof record === 'function') {
      record({ event: 'session', mode: enabled ? 'on' : 'off', sessionId, via: via || 'unknown' })
    }
    return { ok: true, enabled }
  } catch (error) {
    if (wasEnabled) enabledSessions.add(sessionId)
    else enabledSessions.delete(sessionId)
    return { ok: false, error: String(error?.message || error) }
  }
}

let quizCorePromise
/**
 * Load the in-process quiz service module (vendored from `.cache/quiz-proxy`).
 * @param file - absolute module path.
 * @returns the module once.
 */
export function loadQuizCore(file = QUIZ_CORE_FILE) {
  if (quizCorePromise === undefined) quizCorePromise = import(pathToFileURL(file).href)
  return quizCorePromise
}

let loopMarkerPromise
/**
 * Load `isAgentLoopRequest` from the running DSH installation when possible.
 * The marker is a module-private WeakSet, so it only works when this import
 * resolves to the same module instance the Host loaded; absence is fine.
 */
export function loadLoopMarker() {
  if (loopMarkerPromise !== undefined) return loopMarkerPromise
  const installDir = typeof process.env.DSH_INSTALL_DIR === 'string' && process.env.DSH_INSTALL_DIR !== ''
    ? process.env.DSH_INSTALL_DIR
    : ''
  if (installDir === '') {
    loopMarkerPromise = Promise.resolve(null)
    return loopMarkerPromise
  }
  const entry = path.join(installDir, 'node_modules', '@deepseek-ai', 'dsh-llm', 'lib', 'index.js')
  loopMarkerPromise = import(pathToFileURL(entry).href)
    .then((mod) => (typeof mod.isAgentLoopRequest === 'function' ? mod.isAgentLoopRequest : null))
    .catch(() => null)
  return loopMarkerPromise
}

/** True when a request looks like one agent-loop turn (not an auxiliary call). */
export function isLoopRequestShape(options) {
  return options !== null && typeof options === 'object'
    && options.purpose === undefined
    && Array.isArray(options.messages)
    && options.messages.length > 0
    && typeof options.sessionId === 'string' && options.sessionId !== ''
    && Object.isFrozen(options)
}

/** Compatible loop-request test: the exact marker when available, otherwise the shape test. */
export async function isAgentLoopRequestCompat(options) {
  if (!isLoopRequestShape(options)) return false
  const marker = await loadLoopMarker().catch(() => null)
  if (typeof marker === 'function' && marker(options) === true) return true
  return true
}

/** Collect every substantive human user text, in order. */
export function userTexts(messages, helpers) {
  const texts = []
  for (const message of Array.isArray(messages) ? messages : []) {
    if (message === null || typeof message !== 'object' || message.role !== 'user') continue
    const text = helpers.contentToText(message.content)
    if (typeof text !== 'string' || text === '') continue
    if (helpers.isRuntimeContextText(text)) continue
    texts.push(text)
  }
  return texts
}

/** Whether an earlier user message already opened a quiz session. */
export function hasPriorStart(messages, helpers) {
  const texts = userTexts(messages, helpers)
  texts.pop() // the text being classified
  return texts.some((text) => {
    const fast = helpers.classifyFast('quiz-auto', text)
    return fast !== null && fast.type === 'next'
  })
}

/**
 * Read the most recent `learn-card` question fence from assistant history.
 * @param options - loop request.
 * @param helpers - quiz-core text helpers.
 * @returns `{card, open}` for the last question card, or null.
 */
export function lastAssistantQuestionCard(options, helpers) {
  const messages = options !== null && typeof options === 'object' && Array.isArray(options.messages) ? options.messages : []
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === null || typeof message !== 'object' || message.role !== 'assistant') continue
    const content = helpers.contentToText(message.content)
    if (typeof content !== 'string' || content.trim() === '') continue
    const match = /```learn-card\s*\n([\s\S]*?)\n```/i.exec(content)
    if (!match) continue
    let card = null
    try { card = JSON.parse(match[1]) } catch { return null }
    if (card === null || typeof card !== 'object' || card.kind !== 'question') return null
    const payload = card.payload !== null && typeof card.payload === 'object' ? card.payload : {}
    const optionsList = Array.isArray(payload.options) ? payload.options : []
    const questionKind = typeof payload.questionKind === 'string' ? payload.questionKind : 'choice'
    return { card, open: questionKind !== 'choice' || optionsList.length === 0 }
  }
  return null
}

/**
 * Read the currently issued code exercise (if any) from the shared quiz state.
 * The fast path only treats a fenced-code message as a submission when the
 * engine has an `issued_code`; otherwise the message falls through to `next()`.
 * @param stateDir - quiz state directory (`settings.quizStateDir`).
 * @returns the issued code id, or ''.
 */
export function readIssuedProof(stateDirOrFile) {
  const target = String(stateDirOrFile || '')
  try {
    const file = target.endsWith('.json') ? target : path.join(target, 'default.json')
    const state = JSON.parse(fs.readFileSync(file, 'utf8'))
    return state !== null && typeof state === 'object' && typeof state.issued_proof === 'string'
      ? state.issued_proof
      : ''
  } catch {
    return ''
  }
}

/**
 * #299：证明题翻译适配器。quiz service 的 proof flow 决定「什么时候翻、翻什么」，
 * 但 LLM 调用只能在 Host 侧 —— 这里只把一次翻译请求变成流式文本（purpose 非空，
 * 不会被 `isAgentLoopRequestCompat` 当成普通回合拦截），结果不进聊天。
 * @param ctx - Host plugin context (`ctx.llm.stream`).
 * @returns `async (request) => string`.
 */
export function createProofTranslator(ctx) {
  return async function translateProofStep(request) {
    const provider = request !== null && typeof request === 'object' ? request.provider : undefined
    const model = request !== null && typeof request === 'object' ? request.model : undefined
    if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') {
      throw new Error('proof-translate-route-missing')
    }
    /* 默认不限时（0/缺省 = 无限等翻译器）；显式正数才限时（用户 2026-12-17「不应该有时限」）。 */
    const rawTimeout = request !== null && typeof request === 'object' && Number.isFinite(request.timeoutMs)
      ? Number(request.timeoutMs)
      : 0
    const timeoutMs = rawTimeout > 0 ? rawTimeout : 0
    const controller = timeoutMs > 0 ? new AbortController() : null
    const timer = controller !== null ? setTimeout(() => controller.abort(), timeoutMs) : null
    const signals = []
    if (controller !== null) signals.push(controller.signal)
    if (request.signal !== null && typeof request.signal === 'object'
      && typeof request.signal.aborted === 'boolean') signals.push(request.signal)
    /* 用户 2026-12-15：翻译老超时（22s 撞线）——会话默认 reasoningEffort 是 max，
     * 翻译一个 tactic 根本不需要它。翻译请求降档到 low；若该模型不支持 reasoningEffort，
     * 回退成不传（错误码 UNSUPPORTED_REASONING_EFFORT）。 */
    const effort = typeof request.reasoningEffort === 'string' && request.reasoningEffort !== ''
      ? request.reasoningEffort
      : undefined
    const runOnce = async (reasoningEffort) => {
      let out = ''
      const stream = ctx.llm.stream({
        provider,
        model,
        ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
        system: typeof request.system === 'string' ? request.system : '',
        messages: Array.isArray(request.messages) ? request.messages : [],
        temperature: 0,
        sessionId: typeof request.sessionId === 'string' ? request.sessionId : undefined,
        purpose: typeof request.purpose === 'string' && request.purpose !== ''
          ? request.purpose
          : 'proof-translate',
        ...(signals.length === 0 ? {} : { signal: signals.length === 1 ? signals[0] : AbortSignal.any(signals) }),
      })
      for await (const chunk of stream) {
        if (chunk !== null && typeof chunk === 'object' && chunk.type === 'text-delta'
          && typeof chunk.text === 'string') {
          out += chunk.text
        }
      }
      return out
    }
    let text = ''
    try {
      try {
        text = await runOnce(effort)
      } catch (error) {
        const message = String((error && error.message) || error)
        if (effort !== undefined && /reasoning effort|UNSUPPORTED_REASONING_EFFORT/i.test(message)) {
          text = await runOnce(undefined)
        } else {
          throw error
        }
      }
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
    if (text.trim() === '') throw new Error('proof-translate-empty')
    return text
  }
}

export function readIssuedCode(stateDirOrFile) {
  const target = String(stateDirOrFile || '')
  try {
    const file = target.endsWith('.json') ? target : path.join(target, 'default.json')
    const state = JSON.parse(fs.readFileSync(file, 'utf8'))
    return state !== null && typeof state === 'object' && typeof state.issued_code === 'string'
      ? state.issued_code
      : ''
  } catch {
    return ''
  }
}

/**
 * Read the currently issued choice question (`state.issued_qid`).
 *
 * #316：引擎状态里还留着一道已发出的题（例如重启 Host 后会话里没有「开始做题」），
 * 说明做题会话是开着的 —— 字母与「继续 / 继续做题」等做题回合可以走快路径；
 * state 缺失/坏掉一律当作没有已发题（`''`），不抛错。
 * @param stateDirOrFile - quiz state directory or state JSON file.
 * @returns the issued question id, or ''.
 */
export function readIssuedQuestion(stateDirOrFile) {
  const target = String(stateDirOrFile || '')
  try {
    const file = target.endsWith('.json') ? target : path.join(target, 'default.json')
    const state = JSON.parse(fs.readFileSync(file, 'utf8'))
    return state !== null && typeof state === 'object' && typeof state.issued_qid === 'string'
      ? state.issued_qid
      : ''
  } catch {
    return ''
  }
}

/**
 * Read the state-aware routing facts (#357 A) from the shared quiz state.
 * Host and quiz service both derive facts with `factsOfState` so the same
 * sentence reaches the same intent on both sides. Missing/broken state reads
 * as empty facts (never throws).
 * @param stateDirOrFile - quiz state directory or state JSON file.
 * @returns facts object (`proofLive`, `lastClosed`, `pendingQid`, ...).
 */
export function readQuizFacts(stateDirOrFile) {
  const target = String(stateDirOrFile || '')
  if (target === '') return factsOfState(null)
  try {
    const file = target.endsWith('.json') ? target : path.join(target, 'default.json')
    const state = JSON.parse(fs.readFileSync(file, 'utf8'))
    return factsOfState(state)
  } catch {
    return factsOfState(null)
  }
}

/** Build routing facts from `extras.facts` (full) or legacy boolean extras. */
function factsFromExtras(extras, priorStart) {
  const given = extras !== null && typeof extras === 'object'
    && extras.facts !== null && typeof extras.facts === 'object' ? extras.facts : null
  const facts = Object.assign(factsOfState(null), given !== null ? given : {})
  if (facts.hasPriorStart !== true) facts.hasPriorStart = priorStart === true
  if (facts.proofLive !== true && extras.proofIssued === true) facts.proofLive = true
  if (facts.pendingQid === '' && extras.quizOpen === true) facts.pendingQid = '?'
  if (given === null || typeof given.lastCardWasProof !== 'boolean') {
    facts.lastCardWasProof = facts.proofLive === true || facts.lastClosed !== null
  }
  if (facts.proofId === '' && (facts.proofLive === true || facts.lastClosed !== null)) {
    facts.proofId = facts.lastClosed !== null ? facts.lastClosed.proofId : '?'
  }
  return facts
}

/**
 * 引擎 `next` 的 question + decision → 客户端 question 卡 payload（#316）。
 * 形状与快路径卡一致；`decision.path` 是顺序模式的路径快照（`unitIndex` 等）。
 */
export function questionCardPayload(question, decision) {
  if (question === null || typeof question !== 'object') return null
  const pathInfo = decision !== null && typeof decision === 'object' && decision.path !== null
    && typeof decision.path === 'object' ? decision.path : {}
  const options = Array.isArray(question.options) ? question.options : []
  return {
    code: String(question.id || ''),
    chapter: String(question.chapter || ''),
    unit: String(question.unit || ''),
    unitNo: Number(pathInfo.unitIndex) || 0,
    unitTotal: Number(pathInfo.unitTotal) || 0,
    questionNo: Number(pathInfo.questionIndex) || 0,
    questionTotal: Number(pathInfo.questionTotal) || 0,
    stem: String(question.prompt || ''),
    options: options.map((text, index) => ({ key: 'ABCD'[index] || '?', text: String(text) })),
    path: pathInfo,
  }
}

/**
 * Decide whether this request is a fast-path candidate.
 * @param options - the loop request.
 * @param helpers - quiz-core helpers.
 * @param extras - `{ codeIssued, proofIssued, quizOpen, priorStart }`; `codeIssued`
 *   enables fenced-code submissions when a code exercise is issued; `proofIssued`
 *   lets proof card actions run and keeps `explain` commands (给点提示/不懂/…) on the
 *   model path while a proof is in flight (#315); `quizOpen` (engine state still has
 *   an `issued_qid`) lets letters / `继续` / `继续做题` route fast without a start
 *   phrase in the conversation (#316); `priorStart` optionally overrides the
 *   conversation scan for a quiz opener.
 * @returns `{fast, text, conversation}` or null.
 */
export function decideFast(options, helpers, extras = {}) {
  const messages = options !== null && typeof options === 'object' ? options.messages : undefined
  if (!Array.isArray(messages) || messages.length === 0) return null
  const last = messages[messages.length - 1]
  /* A tool-result continuation must reach the model; never answer it locally. */
  if (last === null || typeof last !== 'object' || last.role !== 'user') return null
  const conversation = helpers.extractConversation(messages)
  const text = conversation.lastUserText
  if (typeof text !== 'string' || text.trim() === '') return null

  const priorStart = extras.priorStart === true || hasPriorStart(messages, helpers)
  /* #357 A：Host 与 quiz service 共用 `proof-intent.mjs` 的同一份状态快照；
   * 旧调用方只传 {proofIssued, quizOpen} 布尔量时按兼容方式合成最小 facts。 */
  const facts = factsFromExtras(extras, priorStart)
  const fast = helpers.classifyFast('quiz-auto', text, facts)
  if (fast === null) {
    /* 屏幕上最后一张是开放性问答题卡：这段自由文本就是它的回答，
     * 交给本地引擎判卷（dry-run 指出缺口 / 记账后出下一卡）。 */
    const pending = lastAssistantQuestionCard(options, helpers)
    if (pending !== null && pending.open === true) {
      return { fast: { type: 'open' }, text, conversation }
    }
    /* C9.4：已发出代码题 + 围栏代码 ⇒ 真内核判卷；否则回落模型。 */
    if (extras.codeIssued === true && typeof helpers.extractFencedCode === 'function'
      && helpers.extractFencedCode(text) !== null) {
      return { fast: { type: 'code' }, text, conversation }
    }
    return null
  }
  /* #316 状态闸门：`quizOpen` 来自引擎 state 里是否还留着 `issued_qid`。
   * 会话里没出现过「开始做题」、或对话被截断/重启时，只要引擎里还有已发出的题，
   * 字母与「继续 / 继续做题」等做题回合就仍走快路径（用户肯定会有含糊的判断词，
   * 不能要求对话里必须留下固定口令）。 */
  const quizOpen = extras.quizOpen === true || facts.pendingQid !== ''
  const proofExists = facts.proofLive === true || facts.lastClosed !== null
  /* #299/#357：证明题动作是卡片显式动作（只有卡片会发这些 tag），自然语言只有
   * 白名单短口令会映射到 proof-*；没有在飞证明时只放行「证明题」开局与转证明题。
   * 已闭合的证明仍放行 撤销闭合 / 回到证明 / 检查（只读或 reopen），但 提交/提示/跳过
   * 仍要求证明在飞。
   * #364：带卡片 state 指纹（`@s=…#<hash>`）的旧卡动作一律交给证明 flow —— 即使状态
   * 已闭合/跳过/换到别的证明/没有在飞证明，也要由服务端回「已过期/状态对不上」的
   * 说明卡（不落到主模型、不写盘），而不是被闸门挡回模型。 */
  const proofTurn = typeof fast.type === 'string' && fast.type.startsWith('proof-')
  if (proofTurn) {
    const explicitStart = fast.type === 'proof-next' || fast.type === 'proof-switch'
        const needsLiveProof = fast.type === 'proof-step' || fast.type === 'proof-hint' || fast.type === 'proof-skip'
      || fast.type === 'proof-restore-future' || fast.type === 'proof-plan-execute' || fast.type === 'proof-plan-cancel'
    const taggedState = typeof fast.stateToken === 'string' && fast.stateToken !== ''
      && (fast.type !== 'proof-next' || fast.swap === true) && fast.type !== 'proof-switch'
    if (!explicitStart && !taggedState
      && !(needsLiveProof ? facts.proofLive === true : (facts.proofLive === true || proofExists))) {
      return null
    }
    return { fast, text, conversation }
  }
  /* #315（#357 收窄）：证明在飞时仅短提示命令由 proof-hint 接管（classifyFast 已先判）；
   * 其余 explain（给点思路 / 讲讲 / 为什么…）仍交主模型。 */
  if (facts.proofLive === true && fast.type === 'explain') return null
  if (fast.type === 'next') {
    const explicitOpen = START_ONLY_RE.test(helpers.normalizeUserText(text))
    const allowByState = priorStart || quizOpen || proofExists
    if (!explicitOpen && !allowByState) return null
    return { fast, text, conversation }
  } else if (!priorStart && !quizOpen && fast.type !== 'map' && fast.type !== 'code-next') {
    /* 「进度/地图」是只读快照，可以在任何会话里直接看；「代码题」也能开局；
     * 其余（字母/旧 explain/跳过…）需要已有 quiz 会话（对话里开过，或引擎里还有已发题）。
     * 证明态只放行 proof-* 动作与上面的 next（已闭证明不把旧 explain 拉回快路径）。 */
    return null
  }
  return { fast, text, conversation }
}

/**
 * Build the minimal message list the quiz service needs. The system text is a
 * per-session stable stub, so a fingerprint state key stays stable per session.
 */
export function toProxyMessages(options, helpers) {
  const sessionId = options !== null && typeof options === 'object' && typeof options.sessionId === 'string'
    ? options.sessionId
    : 'unknown'
  const out = [{ role: 'system', content: `sokonanoda-dsh/${sessionId}` }]
  for (const text of userTexts(options.messages, helpers)) out.push({ role: 'user', content: text })
  return out
}

/** Split a reply into stream chunks. */
export async function* synthesizeChunks(text, size = 160) {
  const content = typeof text === 'string' ? text : String(text ?? '')
  yield { type: 'block-start', index: 0, blockType: 'text' }
  for (let offset = 0; offset < content.length; offset += size) {
    yield { type: 'text-delta', index: 0, text: content.slice(offset, offset + size) }
  }
  yield { type: 'block-end', index: 0, block: { type: 'text', text: content } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

/**
 * Transport timeout policy for the local quiz service (#353 P0-4).
 * `node:http`/`node:https` requests have **no** default headers/body timeout —
 * unlike undici's `fetch`, whose 300s headersTimeout cut a 329s proof-step
 * call at ~302s with an opaque `fetch failed`. 0 = unlimited (matching #330);
 * an explicit positive `settings.timeoutMs`/`codeTimeoutMs` still bounds the
 * whole request from the caller. Tests assert these are not the 300s default.
 */
export const PROXY_TRANSPORT_TIMEOUTS = Object.freeze({ headersTimeout: 0, bodyTimeout: 0 })

function proxyTimeoutError(timeoutMs) {
  const error = new Error(`quiz service timeout after ${timeoutMs}ms`)
  error.name = 'TimeoutError'
  error.code = 'ETIMEDOUT'
  return error
}

function proxyAbortError() {
  const error = new Error('quiz service request aborted')
  error.name = 'AbortError'
  error.code = 'ABORT_ERR'
  return error
}

/** Wrap a transport error so the thrown message names the underlying cause/code. */
function proxyRequestError(error) {
  const code = error !== null && typeof error === 'object' && typeof error.code === 'string' ? error.code : ''
  const raw = error !== null && typeof error === 'object' && typeof error.message === 'string'
    ? error.message
    : String(error ?? 'unknown error')
  const message = raw === '' ? 'unknown error' : raw
  const wrapped = new Error(code !== '' && !message.includes(code)
    ? `quiz service request failed (${code}): ${message}`
    : `quiz service request failed: ${message}`)
  if (code !== '') wrapped.code = code
  return wrapped
}

/**
 * Call the in-process quiz service; aborts with the turn signal.
 *
 * Uses `node:http`/`node:https` rather than global `fetch`: undici imposes a
 * 300s headersTimeout/bodyTimeout that silently broke the ~329s proof-step
 * (#353 P0-4). With no explicit `settings.timeoutMs > 0` this waits as long as
 * the local service needs (`PROXY_TRANSPORT_TIMEOUTS` = 0/unlimited); a positive
 * timeout destroys the request with a `TimeoutError`, and the caller's signal
 * destroys it with an `AbortError` (already-aborted signals reject immediately).
 *
 * @param settings - resolved settings (`proxyUrl`, optional positive `timeoutMs`).
 * @param body - JSON body for `POST /v1/chat/completions`.
 * @param signal - outer turn signal (user stop).
 * @returns parsed JSON reply.
 */
export async function callProxy(settings, body, signal) {
  /* 外层默认 **0 = 不限时**：等本地 quiz service 自然答完（用户 2026-12-17
   * 「不应该有时限」）；显式正数 timeoutMs 仍可限时，用户停止信号永远生效。 */
  const config = settings !== null && typeof settings === 'object' ? settings : {}
  const outerSignal = signal !== null && typeof signal === 'object' && typeof signal.aborted === 'boolean'
    ? signal
    : null
  if (outerSignal !== null && outerSignal.aborted) throw proxyAbortError()
  const timeoutMs = Number.isFinite(config.timeoutMs) && config.timeoutMs > 0
    ? Math.floor(config.timeoutMs)
    : 0
  let url
  try {
    url = new URL(String(config.proxyUrl || ''))
  } catch {
    throw new Error(`quiz service request failed: invalid proxyUrl ${String(config.proxyUrl || '')}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`quiz service request failed: unsupported proxy protocol ${url.protocol}`)
  }
  const rawBody = JSON.stringify(body === undefined ? null : body)
  const requestBody = Buffer.from(typeof rawBody === 'string' ? rawBody : '', 'utf8')
  const transport = url.protocol === 'https:' ? https : http
  return await new Promise((resolve, reject) => {
    let settled = false
    let timer = null
    let request = null
    let onAbort = null
    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      if (outerSignal !== null && onAbort !== null) {
        outerSignal.removeEventListener('abort', onAbort)
        onAbort = null
      }
    }
    const succeed = (value) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(value)
    }
    const fail = (error, destroyRequest = true) => {
      if (settled) return
      settled = true
      cleanup()
      if (destroyRequest && request !== null) {
        try { request.destroy() } catch { /* already destroyed */ }
      }
      reject(error)
    }
    onAbort = () => fail(proxyAbortError())
    try {
      request = transport.request(url, {
        method: 'POST',
        agent: false,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'content-length': String(requestBody.length),
          accept: 'application/json',
        },
      }, (response) => {
        const chunks = []
        response.on('data', (chunk) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        })
        response.on('error', (error) => fail(proxyRequestError(error)))
        response.on('aborted', () => fail(new Error('quiz service response aborted')))
        response.on('end', () => {
          if (settled) return
          const status = Number(response.statusCode) || 0
          if (status < 200 || status >= 300) {
            fail(new Error(`quiz service HTTP ${status}`), false)
            return
          }
          const raw = Buffer.concat(chunks).toString('utf8')
          let parsed
          try {
            parsed = JSON.parse(raw)
          } catch (error) {
            fail(new Error(`quiz service returned invalid JSON: ${String(error?.message || error)}`), false)
            return
          }
          succeed(parsed)
        })
      })
    } catch (error) {
      fail(proxyRequestError(error), false)
      return
    }
    /* 0 = no socket inactivity timeout; PROXY_TRANSPORT_TIMEOUTS documents that
     * neither headers nor body has a hidden 300s default. */
    request.setTimeout(PROXY_TRANSPORT_TIMEOUTS.bodyTimeout)
    request.on('error', (error) => fail(proxyRequestError(error)))
    if (timeoutMs > 0) {
      timer = setTimeout(() => fail(proxyTimeoutError(timeoutMs)), timeoutMs)
    }
    if (outerSignal !== null) outerSignal.addEventListener('abort', onAbort, { once: true })
    request.end(requestBody)
  })
}

/** Extract the assistant text from an OpenAI chat-completions body. */
export function replyTextOf(payload) {
  const message = payload !== null && typeof payload === 'object'
    ? payload.choices?.[0]?.message
    : undefined
  const content = message !== null && typeof message === 'object' ? message.content : undefined
  return typeof content === 'string' ? content : ''
}

/**
 * Turn one quiz-service reply into the assistant text this plugin streams. It
 * keeps the proxy's feedback text and converts a `learn_card` tool call (card
 * mode) into a `learn-card` fenced block — the client renders it, and the text
 * stays an ordinary assistant character stream (no tool call, no tool result).
 */
/**
 * Resolve a card's `source` (e.g. "units/I.2/unit07-functions.sokonanoda:194")
 * into absolute + repo-relative coordinates the client can turn into a
 * `dsh-resource://file/...` address for the right-sidebar file viewer.
 * @param payload - learn-card payload; returned unchanged when no source line.
 * @returns payload with `sourceLink` added, or the original payload.
 */
export function withCardSourceLink(payload) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return payload
  if (payload.sourceLink !== undefined) return payload
  const source = typeof payload.source === 'string' ? payload.source : ''
  const match = /([A-Za-z0-9_.\/-]+\.sokonanoda):(\d+)/.exec(source)
  if (!match) return payload
  const relative = match[1]
  const line = Number(match[2])
  if (!Number.isInteger(line) || line <= 0) return payload
  const candidates = [
    path.join(REPO, 'courses', 'set-theory', relative),
    path.join(REPO, relative),
    path.resolve(REPO, relative),
  ]
  const absolute = candidates.find((candidate) => fs.existsSync(candidate))
  if (absolute === undefined) return payload
  return Object.assign({}, payload, {
    sourceLink: {
      path: absolute,
      relativePath: path.relative(REPO, absolute).split(path.sep).join('/'),
      line,
    },
  })
}

export function composeReplyText(payload) {
  const message = payload !== null && typeof payload === 'object'
    ? payload.choices?.[0]?.message
    : undefined
  if (message === null || typeof message !== 'object') return ''
  const blocks = []
  if (typeof message.content === 'string' && message.content.trim() !== '') blocks.push(message.content)
  const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : []
  for (const call of toolCalls) {
    if (call === null || typeof call !== 'object' || call.type !== 'function') continue
    const fn = call.function
    if (fn === null || typeof fn !== 'object' || fn.name !== 'learn_card' || typeof fn.arguments !== 'string') continue
    let args = null
    try { args = JSON.parse(fn.arguments) } catch { args = null }
    if (args === null || typeof args !== 'object' || typeof args.kind !== 'string' || args.kind === '') continue
    const cardPayload = withCardSourceLink(args.payload ?? {})
    blocks.push(`\`\`\`${LEARN_CARD_FENCE}\n${JSON.stringify({ kind: args.kind, payload: cardPayload })}\n\`\`\``)
  }
  return blocks.join('\n\n')
}

/**
 * #284：这次快路径决策是不是「做题回合」（出题 / 判分 / 换题 / 跳过 / 回看 / 代码题）。
 * 做题回合出错时**绝不**交给慢模型：模型会自己编一张「题号相同、题面不同」的卡片，
 * 而判分仍读真题库 ⇒ 判分错位/换题。
 * @param decision - `decideFast` 结果。
 * @param core - quiz-core（提供 `isQuizTurnType`）。
 * @returns 是否做题回合。
 */
export function isQuizTurnDecision(decision, core) {
  if (decision === null || decision === undefined || typeof decision !== 'object') return false
  const fast = decision.fast
  const type = fast !== null && typeof fast === 'object' ? fast.type : ''
  return core !== null && core !== undefined && typeof core.isQuizTurnType === 'function'
    ? core.isQuizTurnType(type)
    : false
}

/**
 * #284：做题回合在快路径超时/失败/空回复时的恢复回复（只读引擎状态：不判分、
 * 不换题、不写 history）。非做题回合返回 null，调用方照旧 `yield* next()` ——
 * 「进度 / 讲解」这类只读回合仍可 fail-open 给模型。
 *
 * 恢复文本由 quiz-core 的 `buildEngineFallbackReply` 生成（重发引擎当前题卡），
 * 这里只负责把它变成 Host 流式文本；连它都失败时用固定安全文案，绝不因此放模型进来。
 *
 * @returns `{ text, qid, card }` 或 null。
 */
export function quizFallbackRecovery(core, service, decision, messages) {
  if (!isQuizTurnDecision(decision, core)) return null
  const fast = decision.fast
  const type = fast !== null && typeof fast === 'object' && typeof fast.type === 'string' ? fast.type : ''
  const app = service !== null && service !== undefined ? service.app : undefined
  try {
    if (app !== undefined && app !== null && typeof core.buildEngineFallbackReply === 'function') {
      const reply = core.buildEngineFallbackReply(app, messages, { type })
      const message = { content: typeof reply.text === 'string' ? reply.text : '' }
      if (reply.toolCall !== null && reply.toolCall !== undefined) message.tool_calls = [reply.toolCall]
      const text = composeReplyText({ choices: [{ message }] })
      if (text.trim() !== '') {
        return {
          text,
          qid: typeof reply.qid === 'string' ? reply.qid : '',
          card: reply.card === true,
        }
      }
    }
  } catch { /* 组不出恢复回复 ⇒ 退到固定安全文案，仍然不放模型进来 */ }
  return {
    text: typeof core.QUIZ_FALLBACK_SAFE_TEXT === 'string' && core.QUIZ_FALLBACK_SAFE_TEXT !== ''
      ? core.QUIZ_FALLBACK_SAFE_TEXT
      : '这一步没判上（本地题库引擎这次没答上来），这轮没有判分。题目一律以引擎为准：回「继续」我把引擎当前题再发一遍。',
    qid: '',
    card: false,
  }
}

/** One JSONL decision line. Never let logging break a turn. */
export function makeRecorder(logPath) {
  let disabled = false
  return (entry) => {
    if (disabled) return
    try {
      fs.mkdirSync(path.dirname(logPath), { recursive: true })
      fs.appendFileSync(logPath, `${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`, 'utf8')
    } catch {
      disabled = true
    }
  }
}

/** Sanitize one query/header value for the append-only client-report log. */
function reportField(value, max) {
  const raw = value === null || value === undefined ? '' : String(value)
  return raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, Math.max(0, max))
}

/** Keep only short non-negative int-like query values (`cardstage` / `diags`). */
function reportIntLike(value, max = 8) {
  const raw = reportField(value, 32)
  return /^\d{1,8}$/.test(raw) ? raw.slice(0, max) : ''
}

/**
 * Build the `/sokonanoda-client-report` log entry from a request URL + headers.
 * Existing `stage` is the client event stage (e.g. `proof-card`); `cardstage`
 * is the proof card's own stage (P2 #353) and never overwrites `stage`.
 * Optional proof-card fields are dropped when absent/empty/invalid.
 *
 * @param requestUrl - raw request URL (with query string).
 * @param headers - request headers (`user-agent` is kept).
 * @returns sanitized log entry (without `time`).
 */
export function clientReportEntry(requestUrl, headers = {}) {
  let url
  try {
    url = new URL(String(requestUrl || '/'), 'http://dsh.invalid')
  } catch {
    url = new URL('http://dsh.invalid/')
  }
  const params = url.searchParams
  const safeHeaders = headers !== null && typeof headers === 'object' ? headers : {}
  const entry = {
    stage: reportField(params.get('stage'), 40),
    key: reportField(params.get('key'), 40),
    kind: reportField(params.get('kind'), 40),
    ua: reportField(safeHeaders['user-agent'], 120),
  }
  const problemParam = params.get('problem')
  const proof = reportField(problemParam !== null && problemParam !== '' ? problemParam : params.get('proof'), 120)
  if (proof !== '') entry.proof = proof
  const status = reportField(params.get('status'), 24)
  if (status !== '') entry.status = status
  const cardstage = reportIntLike(params.get('cardstage'), 8)
  if (cardstage !== '') entry.cardstage = cardstage
  const diags = reportIntLike(params.get('diags'), 8)
  if (diags !== '') entry.diags = diags
  const stale = reportField(params.get('stale'), 1)
  if (stale === '1' || stale === '0') entry.stale = stale
  return entry
}

function readLogTail(logPath, limit) {
  try {
    const lines = fs.readFileSync(logPath, 'utf8').split('\n').filter((line) => line.trim() !== '')
    return lines.slice(-limit).map((line) => {
      try { return JSON.parse(line) } catch { return { raw: line } }
    })
  } catch {
    return []
  }
}

/** Quiz state file for the Host half (`backend.stateFile` wins, else `stateDir/default.json`). */
function quizStateFileOf(settings) {
  const backend = settings !== null && typeof settings === 'object' ? settings.backend : null
  if (backend !== null && typeof backend === 'object' && typeof backend.stateFile === 'string'
    && backend.stateFile !== '') return backend.stateFile
  return path.join(settings.quizStateDir, 'default.json')
}

/* ------------------------------------------- proof failure cards (#353 P0-4) */

/** Diagnostic code on the Host-side proof error card (`proof-transport-error`). */
export const PROOF_ERROR_DIAGNOSTIC_CODE = 'proof-transport-error'

/** Whether a fast-path rule belongs to the proof track (`proof-step`, ...). */
export function isProofRule(rule) {
  return typeof rule === 'string' && rule.startsWith('proof-')
}

/** Parse the proof id from the composer anchor (`> <proofId> · …`). */
export function proofIdFromUserText(text) {
  if (typeof text !== 'string' || text.trim() === '') return ''
  try {
    const parsed = parseProofAction(text)
    if (parsed !== null && typeof parsed.proofId === 'string' && parsed.proofId !== '') {
      /* `转证明题` carries the question id in the same anchor slot, not a proof id. */
      if (parsed.action !== 'to-proof') return parsed.proofId
      return ''
    }
  } catch { /* fall through to a tolerant anchor regex */ }
  const match = /^\s*>\s*([A-Za-z0-9][A-Za-z0-9._/-]*)\s*·\s*/.exec(text)
  return match !== null ? match[1] : ''
}

/**
 * Read the current proof snapshot (`issued_proof` / `proof_body`) from the quiz
 * state file. A missing or malformed state file is empty, never an exception.
 * `stage` is the current accepted proof body length (0 when unreadable).
 */
export function readProofSnapshot(settings) {
  let state = null
  try {
    state = JSON.parse(fs.readFileSync(quizStateFileOf(settings), 'utf8'))
  } catch {
    state = null
  }
  const record = state !== null && typeof state === 'object' && !Array.isArray(state) ? state : {}
  const done = record.proof_done !== null && typeof record.proof_done === 'object'
    && !Array.isArray(record.proof_done) ? record.proof_done : {}
  const issued = typeof record.issued_proof === 'string' ? record.issued_proof : ''
  const live = issued !== '' && done[issued] !== true
  const lastClose = record.last_proof_close !== null && typeof record.last_proof_close === 'object'
    && !Array.isArray(record.last_proof_close) ? record.last_proof_close : null
  const liveBody = Array.isArray(record.proof_body)
    ? record.proof_body.filter((step) => typeof step === 'string')
    : []
  const closedBody = lastClose !== null && Array.isArray(lastClose.body)
    ? lastClose.body.filter((step) => typeof step === 'string')
    : []
  const closedStage = lastClose !== null && Number.isInteger(lastClose.stage) && lastClose.stage >= 0 ? lastClose.stage : 0
  /* #364: while a proof is live (even at stage 0) the live body is the snapshot;
   * the close snapshot is only the fallback when no proof is in flight. */
  const useLive = live || closedBody.length === 0
  const body = useLive ? liveBody : closedBody
  return {
    issuedProof: live
      ? issued
      : (lastClose !== null && typeof lastClose.proofId === 'string' ? lastClose.proofId : ''),
    stage: useLive ? liveBody.length : closedStage,
    tactics: body.slice(),
  }
}

/**
 * #364: proof-card audit fields for one `decisions.jsonl` row
 * (`cardStage` / `stateToken` from the clicked card, `currentStage` from the
 * live engine state). Empty for non-proof turns or tags without a state suffix.
 * `rewoundFrom` (when a rebase happened) comes from `quiz_meta` (`proof.rewoundFrom`).
 */
export function proofCardAuditFields(decision, settings) {
  const fast = decision !== null && typeof decision === 'object' && decision.fast !== null
    && typeof decision.fast === 'object' ? decision.fast : null
  const type = fast !== null && typeof fast.type === 'string' ? fast.type : ''
  if (!type.startsWith('proof-')) return {}
  const out = {}
  if (Number.isInteger(fast.cardStage) && fast.cardStage >= 0) out.cardStage = fast.cardStage
  if (typeof fast.stateToken === 'string' && fast.stateToken !== '') out.stateToken = fast.stateToken
  try {
    out.currentStage = readProofSnapshot(settings).stage
  } catch { /* best effort */ }
  return out
}

/** Non-standard top-level `quiz_meta` object on a quiz reply, or null. */
export function quizMetaOf(payload) {
  if (payload === null || typeof payload !== 'object') return null
  const meta = payload.quiz_meta
  return meta !== null && typeof meta === 'object' && !Array.isArray(meta) ? meta : null
}

/** Normalize `quiz_meta.attempts` (count or attempt array) to a count, or null. */
export function attemptsOfQuizMeta(meta) {
  if (meta === null || typeof meta !== 'object') return null
  const raw = meta.attempts
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return Math.floor(raw)
  if (Array.isArray(raw)) return raw.length
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) return Number(raw.trim())
  return null
}

/** Whether `quiz_meta` explicitly reports a failed proof step (even if text is non-empty). */
function quizMetaError(meta) {
  if (meta === null || typeof meta !== 'object') return false
  if (meta.ok === false || meta.error === true) return true
  if (typeof meta.error === 'string' && meta.error.trim() !== '') return true
  if (meta.error !== null && typeof meta.error === 'object') return true
  const outcome = typeof meta.outcome === 'string' ? meta.outcome.trim().toLowerCase() : ''
  return outcome === 'error' || outcome === 'transport-error' || outcome === 'failed' || outcome === 'failure'
}

/**
 * Build the structured `goal` error card for a proof turn that failed in
 * transport or returned an empty reply. It carries no hints and no solution;
 * the proof body stays on the previous accepted step and the learner can retry.
 */
export function buildProofErrorCard({ proofId = '', snapshot = null, reason = '', durationMs = 0, attempts = null } = {}) {
  const state = snapshot !== null && typeof snapshot === 'object'
    ? snapshot
    : { issuedProof: '', stage: 0, tactics: [] }
  const problem = typeof proofId === 'string' && proofId !== ''
    ? proofId
    : (typeof state.issuedProof === 'string' ? state.issuedProof : '')
  const cleanReason = String(reason ?? '').replace(/\s+/g, ' ').trim() || 'unknown error'
  const ms = Number.isFinite(durationMs) && durationMs >= 0 ? Math.round(durationMs) : 0
  const normalizedAttempts = typeof attempts === 'number' && Number.isFinite(attempts) && attempts >= 0
    ? Math.floor(attempts)
    : (typeof attempts === 'string' && /^\d+$/.test(attempts.trim()) ? Number(attempts.trim()) : null)
  const attemptCount = normalizedAttempts === null ? 0 : normalizedAttempts
  /* #364: only show the snapshot body when it belongs to the anchored proof;
   * an old card of another proof must not claim the current proof's steps. */
  const sameProof = typeof state.issuedProof !== 'string' || state.issuedProof === '' || state.issuedProof === problem
  const tactics = sameProof && Array.isArray(state.tactics)
    ? state.tactics.filter((step) => typeof step === 'string')
    : []
  return {
    coach: true,
    problem,
    stage: sameProof && Number.isInteger(state.stage) && state.stage >= 0 ? state.stage : 0,
    status: 'error',
    tactics,
    goals: [],
    diagnostics: [{ code: PROOF_ERROR_DIAGNOSTIC_CODE, line: 0, message: cleanReason }],
    note: `这一步没判上：${cleanReason}（耗时 ${ms}ms，已尝试 ${attemptCount} 次）；证明体保持在上一步，没有改状态。再点一次【提交】重试。`,
    retryable: true,
    durationMs: ms,
    attempts: normalizedAttempts,
  }
}

/** Render a goal error payload as the display-only learn-card fence. */
export function proofErrorCardText(payload) {
  return '```' + LEARN_CARD_FENCE + '\n' + JSON.stringify({ kind: 'goal', payload }) + '\n```'
}

/**
 * Why a proof reply had no usable card/text: prefer an explicit error message
 * from the reply payload or `quiz_meta`, else a clear empty-reply default.
 */
function proofEmptyReplyReason(payload, quizMeta) {
  const error = payload !== null && typeof payload === 'object' ? payload.error : undefined
  const errorMessage = typeof error === 'string'
    ? error
    : (error !== null && typeof error === 'object' && typeof error.message === 'string' ? error.message : '')
  if (errorMessage.trim() !== '') return errorMessage.trim()
  if (quizMeta !== null && typeof quizMeta === 'object') {
    if (quizMeta.error !== null && typeof quizMeta.error === 'object'
      && typeof quizMeta.error.message === 'string' && quizMeta.error.message.trim() !== '') {
      return quizMeta.error.message.trim()
    }
    for (const key of ['message', 'reason', 'error', 'note']) {
      if (typeof quizMeta[key] === 'string' && quizMeta[key].trim() !== '') return quizMeta[key].trim()
    }
  }
  if (quizMetaError(quizMeta)) {
    const outcome = typeof quizMeta.outcome === 'string' && quizMeta.outcome.trim() !== ''
      ? quizMeta.outcome.trim()
      : 'error'
    return `proof step failed (${outcome})`
  }
  return 'quiz service returned an empty reply'
}

/** Whether the learner stopped/cancelled this turn (must stay silent, no card/model). */
function isSignalAborted(options) {
  return options !== null && typeof options === 'object' && options.signal !== null
    && typeof options.signal === 'object' && options.signal.aborted === true
}

/**
 * Build the structured failure reply for a proof turn: card payload + fence +
 * resolved proof id. `proofId` comes from the composer anchor, then the live
 * state's `issued_proof`, then the classified action.
 */
function buildProofFailureReply({ settings, lastUserText, decision, reason, durationMs, attempts = null }) {
  const snapshot = readProofSnapshot(settings)
  const textProofId = proofIdFromUserText(lastUserText)
  const fast = decision !== null && typeof decision === 'object' && decision.fast !== null
    && typeof decision.fast === 'object' ? decision.fast : null
  const decisionProofId = fast !== null && typeof fast.proofId === 'string' ? fast.proofId : ''
  const proofId = textProofId !== ''
    ? textProofId
    : (snapshot.issuedProof !== '' ? snapshot.issuedProof : decisionProofId)
  const payload = buildProofErrorCard({ proofId, snapshot, reason, durationMs, attempts })
  return { proofId: payload.problem, payload, text: proofErrorCardText(payload) }
}

/**
 * Last user text from raw loop messages, without loading the quiz core. Only
 * the *last* message counts and it must be a user turn (mirrors `decideFast`:
 * a tool-result continuation or assistant message never becomes a fast turn).
 */
function lastUserTextOfLoop(options) {
  const messages = options !== null && typeof options === 'object' ? options.messages : undefined
  if (!Array.isArray(messages) || messages.length === 0) return ''
  const last = messages[messages.length - 1]
  if (last === null || typeof last !== 'object' || last.role !== 'user') return ''
  const content = last.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    let text = ''
    for (const part of content) {
      if (typeof part === 'string') text += part
      else if (part !== null && typeof part === 'object' && typeof part.text === 'string') text += part.text
    }
    return text
  }
  return ''
}

/**
 * Classify a proof action from the raw loop request before the quiz service is
 * reachable (service start failed / `service.url === ''`). Returns `{fast, text}`
 * for proof-* turns, else null. Read-only: uses the same classifier as the
 * service's `classifyFast`.
 */
function classifyProofTurnOf(options) {
  const text = lastUserTextOfLoop(options)
  if (text.trim() === '') return null
  try {
    const fast = classifyProofFast('quiz-auto', text)
    return fast !== null && typeof fast === 'object' && isProofRule(fast.type) ? { fast, text } : null
  } catch {
    return null
  }
}

/**
 * #353 P0-4 follow-up: the quiz service failed to start (`service.url === ''`).
 * A proof action must still not fall to the model (deployment fault); emit the
 * same structured proof error card with reason `proof service unavailable`,
 * record a `mode:'card'` fallback decision line, and keep non-proof turns on
 * the existing `next()` path. User abort stays silent.
 */
function proofServiceUnavailableStream(options, next, proofTurn, settings, record) {
  return (async function* proofUnavailable() {
    const startedAt = Date.now()
    try {
      if (!(await isAgentLoopRequestCompat(options))) {
        yield* next()
        return
      }
    } catch {
      yield* next()
      return
    }
    if (isSignalAborted(options)) return
    const sessionId = options !== null && typeof options === 'object' && typeof options.sessionId === 'string'
      ? options.sessionId
      : null
    const text = typeof proofTurn?.text === 'string' ? proofTurn.text : ''
    const fast = proofTurn !== null && typeof proofTurn === 'object' && proofTurn.fast !== null
      && typeof proofTurn.fast === 'object' ? proofTurn.fast : null
    if (fast === null || !isProofRule(fast.type)) {
      yield* next()
      return
    }
    const durationMs = Math.max(0, Date.now() - startedAt)
    const reason = 'proof service unavailable'
    const failure = buildProofFailureReply({
      settings, lastUserText: text, decision: { fast }, reason, durationMs, attempts: null,
    })
    record({
      event: 'fallback',
      mode: 'card',
      reason: 'error',
      rule: fast.type,
      sessionId,
      durationMs,
      text: text.slice(0, 80),
      attempts: null,
      qid: failure.proofId,
      card: true,
      message: reason,
    })
    yield* synthesizeChunks(failure.text)
  })()
}

/**
 * Plain-text form of a question card payload (stem + A–D options).
 * `sokonanoda_fast_think` next/answer returns both the learn-card and this text so the
 * model can read the question/options without inventing a card (#316).
 */
export function questionCardText(payload) {
  const value = payload !== null && typeof payload === 'object' ? payload : {}
  const lines = []
  const code = typeof value.code === 'string' ? value.code : ''
  if (code !== '') lines.push('题号：' + code)
  const stem = typeof value.stem === 'string' ? value.stem : ''
  if (stem !== '') lines.push(stem)
  const options = Array.isArray(value.options) ? value.options : []
  for (const option of options) {
    if (option !== null && typeof option === 'object' && typeof option.key === 'string' && typeof option.text === 'string') {
      lines.push(option.key + '. ' + option.text)
    }
  }
  return lines.join('\n')
}

/** Wrap a question payload in the display-only learn-card fence the client renders. */
export function questionCardFence(payload) {
  return '```learn-card\n' + JSON.stringify({ kind: 'question', payload }) + '\n```'
}

/** Turn an engine `next` step (a question) into the tool result; null when it is not a question. */
function fastThinkQuestionResult(core, action, step, enabled) {
  if (step === null || typeof step !== 'object' || step.kind !== 'question'
    || step.question === null || typeof step.question !== 'object') return null
  const pathInfo = step.decision !== null && typeof step.decision === 'object' ? step.decision.path : null
  const payload = core.questionCardPayload(step.question, step.position || null, pathInfo || null)
  const card = { kind: 'question', payload }
  return {
    ok: true,
    action,
    enabled,
    kind: 'question',
    qid: payload.code,
    payload,
    card,
    fence: questionCardFence(payload),
    text: questionCardText(payload),
  }
}

/** `action="next"`: engine next --no-lesson → question card + plain stem/options (#316). */
async function fastThinkNext(core, app, stateFile, enabled) {
  const step = await core.engineNext(app, stateFile, false, true)
  const result = fastThinkQuestionResult(core, 'next', step, enabled)
  if (result !== null) return result
  const kind = step !== null && typeof step === 'object' && typeof step.kind === 'string' ? step.kind : 'unknown'
  return {
    ok: false,
    action: 'next',
    enabled,
    kind,
    error: kind === 'none' ? '引擎现在没有可发的题' : '引擎这一步不是选择题（' + kind + '）；请用卡片动作或先回「开始做题」',
  }
}

/** `action="answer"`: grade the issued question by letter, then advance to the next card (#316). */
async function fastThinkAnswer(core, app, stateFile, args, enabled) {
  const qid = readIssuedQuestion(stateFile)
  const requestedQid = args !== null && typeof args === 'object' && typeof args.qid === 'string' ? args.qid.trim() : ''
  /* #359：题号校验 —— 调用方带了题号（学习者消息里 `> <题号>`）而当前已换题 ⇒ 不判分、
   * 不推进、不写 history，返回「点的是哪题、当前是哪题」的明确说明。 */
  if (requestedQid !== '' && requestedQid !== qid) {
    const staleText = typeof core.expectedQidStaleText === 'function'
      ? core.expectedQidStaleText(requestedQid, qid)
      : '你点的是 ' + requestedQid + '，但当前题号是 ' + (qid === '' ? '（无）' : qid) + '；这条没有记分。'
    return {
      ok: false,
      action: 'answer',
      enabled,
      qid,
      expectedQid: requestedQid,
      stale: true,
      error: staleText,
    }
  }
  if (qid === '') {
    return { ok: false, action: 'answer', enabled, error: '引擎里没有已发出的题；先 action="next" 发一题' }
  }
  const rawLetter = args !== null && typeof args === 'object' && typeof args.letter === 'string' ? args.letter : ''
  const trimmed = rawLetter.trim()
  let choice = 0
  if (/^[ABCDabcd]$/.test(trimmed)) choice = 'ABCD'.indexOf(trimmed.toUpperCase()) + 1
  else if (typeof core.parseChoiceLetter === 'function') choice = core.parseChoiceLetter(rawLetter)
  if (!(choice >= 1 && choice <= 4)) {
    return { ok: false, action: 'answer', enabled, qid, error: 'letter 需要 A/B/C/D 之一（收到 ' + JSON.stringify(rawLetter) + '）' }
  }
  const answer = await core.runEngineCommand(app, [
    'answer', '--state', stateFile, '--qid', qid, '--choice', String(choice),
  ])
  const feedbackText = typeof core.formatFeedback === 'function'
    ? core.formatFeedback(answer, { qid, letter: 'ABCD'[choice - 1] })
    : ''
  const nextStep = await core.engineNext(app, stateFile, true, true)
  const nextResult = fastThinkQuestionResult(core, 'answer', nextStep, enabled)
  const nextKind = nextResult !== null
    ? 'question'
    : (nextStep !== null && typeof nextStep === 'object' && typeof nextStep.kind === 'string' ? nextStep.kind : 'unknown')
  return {
    ok: true,
    action: 'answer',
    enabled,
    qid,
    letter: 'ABCD'[choice - 1],
    correct: answer.correct === true,
    feedback: answer.feedback !== undefined ? answer.feedback : null,
    feedbackText,
    kind: nextKind,
    payload: nextResult !== null ? nextResult.payload : null,
    card: nextResult !== null ? nextResult.card : null,
    fence: nextResult !== null ? nextResult.fence : '',
    text: nextResult !== null ? nextResult.text : '',
  }
}

/** `sokonanoda_fast_think` tool: let the model perceive/diagnose the fast path and drive next/answer. */
export function createFastThinkTool(settings, record, service, enabledSessions = new Set(), clientModules = undefined) {
  return {
    name: 'sokonanoda_fast_think',
    description: 'Inspect and drive the local fast-thinking path of the sokonanoda language-service plugin. Quiz turns '
      + '(letters / start / continue / explain inside a quiz session) are answered by the local course engine '
      + 'through the llm/stream waterfall, not by a model call. Use action="status" for the in-process quiz '
      + 'service state and the latest decisions, action="explain" with `text` to classify one message without '
      + 'side effects, action="log" for recent decision lines, action="progress" for the progress card payload, '
      + 'and action="next" / action="answer" (+ `letter`, optional `qid`) when the main model wants to hand an ambiguous quiz '
      + 'turn to the engine without inventing a question card. For answer, pass `qid` when the learner message carries '
      + 'a `> <qid>` tag: a mismatch with the currently issued question is NOT graded (stale error, no history). '
      + 'next/answer change quiz state; other actions are read-only.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'explain', 'progress', 'log', 'enable', 'disable', 'client', 'reload-client', 'next', 'answer'], description: 'status / explain / progress / log / enable / disable / client / next / answer.' },
        text: { type: 'string', description: 'For action="explain": the user text to classify.' },
        letter: { type: 'string', description: 'For action="answer": the chosen option letter A/B/C/D.' },
        qid: { type: 'string', description: 'For action="answer": optional question id the learner answered (from the `> <qid>` tag); defaults to the current issued question. When it is not the current issued question the answer is stale: not graded, no history, error names both question ids.' },
        limit: { type: 'number', description: 'For action="log": number of recent lines (1-100, default 10).' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string' },
          enabled: { type: 'boolean' },
          proxy: { type: 'object', additionalProperties: true },
          rule: { type: 'string' },
          candidate: { type: 'boolean' },
          entries: { type: 'array' },
          sessions: { type: 'array' },
          entry: { type: 'object', additionalProperties: true },
          clientPath: { type: 'string' },
          payload: { type: 'object', additionalProperties: true },
          card: { type: 'object', additionalProperties: true },
          fence: { type: 'string' },
          text: { type: 'string' },
          qid: { type: 'string' },
          expectedQid: { type: 'string' },
          stale: { type: 'boolean' },
          letter: { type: 'string' },
          correct: { type: 'boolean' },
          feedback: { type: 'object', additionalProperties: true },
          feedbackText: { type: 'string' },
          kind: { type: 'string' },
          sessionId: { type: 'string' },
          enabledSession: { type: 'boolean' },
          error: { type: 'string' },
        },
        required: ['ok'],
        additionalProperties: true,
      },
      render(args, value) {
        const data = value !== null && typeof value === 'object' ? value : {}
        if (data.ok !== true) return [{ type: 'text', text: `sokonanoda_fast_think 失败：${String(data.error || 'unknown')}` }]
        const lines = []
        if (data.action === 'status') {
          const proxy = data.proxy !== null && typeof data.proxy === 'object' ? data.proxy : {}
          lines.push(`快思考：${data.enabled === true ? '全局已启用' : '全局已关闭'}；本机已开启会话 ${Array.isArray(data.sessions) ? data.sessions.length : 0} 个；本地 quiz 服务 ${proxy.ok === true ? '在线' : '不可达'}`)
          const entries = Array.isArray(data.entries) ? data.entries : []
          lines.push(`最近 ${entries.length} 条决策：`)
          for (const entry of entries.slice(-5)) {
            const rule = entry && typeof entry === 'object' && typeof entry.rule === 'string' ? entry.rule : (entry?.mode || '?')
            const ms = entry && typeof entry === 'object' && Number.isFinite(entry.ms) ? `${entry.ms}ms` : ''
            const modeNote = entry?.mode === 'fallback'
              ? '（回落慢路径）'
              : entry?.mode === 'recover' ? '（已收回引擎当前题）' : ''
            lines.push(`- ${rule}${ms !== '' ? ` ${ms}` : ''}${modeNote}`)
          }
        } else if (data.action === 'explain') {
          lines.push(`分类：${data.rule || '（不命中快路径）'}；${data.candidate === true ? '是快路径候选（字母/继续等还需已有 quiz 会话）' : '不是快路径候选'}`)
        } else if (data.action === 'progress') {
          const card = data.payload !== null && typeof data.payload === 'object' ? data.payload : {}
          const summary = card.summary !== null && typeof card.summary === 'object' ? card.summary : {}
          const hotspots = Array.isArray(card.hotspots) ? card.hotspots : []
          lines.push(`进展：连对 ${summary.streak ?? 0} · 正确率 ${Math.round((Number(summary.accuracy) || 0) * 100)}% · 覆盖 ${Math.round((Number(summary.coverage) || 0) * 100)}% · 已答 ${summary.asked ?? 0}`)
          lines.push(`热点 ${hotspots.length} 个${hotspots.length > 0 ? '：' + hotspots.map((hot) => hot.label || hot.reason || '?').join(' / ') : ''}`)
        } else if (data.action === 'reload-client') {
          lines.push(data.rev ? `已请求 client 热重载 · rev=${data.rev}` : 'client 热重载未发生（rev 未变化或 client-modules 不可用）')
        } else if (data.action === 'client') {
          lines.push(data.entry === null || data.entry === undefined
            ? 'client 半不在 boot graph 里（未注册或 manifest 未被扫描）'
            : `client 半已在 boot graph：${data.entry.id} · ${data.entry.immediately === true ? 'immediately' : 'lazy'} · inject=${Array.isArray(data.entry.inject) ? data.entry.inject.join(', ') : '—'}`)
          if (typeof data.entry?.url === 'string') lines.push(`url: ${data.entry.url}`)
          if (typeof data.clientPath === 'string') lines.push(`clientPath: ${data.clientPath}`)
        } else if (data.action === 'next' || data.action === 'answer') {
          if (typeof data.feedbackText === 'string' && data.feedbackText !== '') lines.push(data.feedbackText)
          if (typeof data.fence === 'string' && data.fence !== '') lines.push(data.fence)
          if (typeof data.text === 'string' && data.text !== '') lines.push(data.text)
        } else if (data.action === 'enable' || data.action === 'disable') {
          lines.push(data.enabledSession === true
            ? '本会话快思考已开启：做题消息由本地课程引擎直接回答，其它消息仍走当前模型。'
            : '本会话快思考已关闭：所有消息都走当前模型。')
        } else {
          for (const entry of Array.isArray(data.entries) ? data.entries : []) lines.push(JSON.stringify(entry))
        }
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    async execute(args, exec) {
      const action = args !== null && typeof args === 'object' && typeof args.action === 'string' ? args.action : 'status'
      if (action === 'explain') {
        const text = args !== null && typeof args === 'object' && typeof args.text === 'string' ? args.text : ''
        const core = await loadQuizCore()
        const fast = core.classifyFast('quiz-auto', text)
        return { ok: true, action, rule: fast === null ? '' : fast.type, candidate: fast !== null, enabled: settings.enabled }
      }
      if (action === 'log') {
        const limit = Math.max(1, Math.min(100, Math.floor(Number(args?.limit) || 10)))
        return { ok: true, action, entries: readLogTail(settings.historyPath, limit), enabled: settings.enabled }
      }
      if (action === 'next' || action === 'answer') {
        const app = service !== null && typeof service === 'object' ? service.app : undefined
        if (app === undefined || app === null) {
          return { ok: false, action, error: 'quiz service not started', enabled: settings.enabled }
        }
        const core = await loadQuizCore()
        const stateFile = quizStateFileOf(settings)
        try {
          const result = action === 'next'
            ? await fastThinkNext(core, app, stateFile, settings.enabled)
            : await fastThinkAnswer(core, app, stateFile, args, settings.enabled)
          record({
            event: 'tool',
            mode: action,
            via: 'sokonanoda_fast_think',
            ...(result.ok === true ? { qid: result.qid || '' } : { error: result.error || 'unknown' }),
          })
          return result
        } catch (error) {
          return { ok: false, action, error: String(error?.message || error), enabled: settings.enabled }
        }
      }
      if (action === 'enable' || action === 'disable') {
        const sessionId = exec !== null && exec !== undefined && exec.agent !== null && exec.agent !== undefined
          && exec.agent.session !== null && exec.agent.session !== undefined
          ? exec.agent.session.id
          : undefined
        const enable = action === 'enable'
        const result = setSessionEnabled(enabledSessions, settings, sessionId, enable, record, 'sokonanoda_fast_think')
        if (result.ok !== true) return { ok: false, action, error: result.error, enabled: settings.enabled }
        return {
          ok: true,
          action,
          sessionId,
          enabledSession: enable,
          enabled: settings.enabled,
          sessions: [...enabledSessions],
        }
      }
      if (action === 'reload-client') {
        if (clientModules === undefined || clientModules === null) {
          return { ok: false, action, error: 'clientModules service unavailable', enabled: settings.enabled }
        }
        try {
          const clientPath = clientModules.clientPath('sokonanoda-dsh')
          if (typeof clientPath === 'string' && clientPath !== '') {
            const now = new Date()
            fs.utimesSync(clientPath, now, now)
          }
          const rev = clientModules.rebuilt('sokonanoda-dsh')
          let entry = null
          try {
            const graph = clientModules.graph()
            entry = (graph.entries || []).find((item) => item && item.id === 'sokonanoda-dsh') || null
          } catch { entry = null }
          return {
            ok: true,
            action,
            rev: typeof rev === 'string' ? rev : null,
            entry: entry === null ? null : { id: entry.id, url: entry.url, rev: entry.rev },
            enabled: settings.enabled,
          }
        } catch (error) {
          return { ok: false, action, error: String(error?.message || error), enabled: settings.enabled }
        }
      }
      if (action === 'client') {
        if (clientModules === undefined || clientModules === null) {
          return { ok: false, action, error: 'clientModules service unavailable', enabled: settings.enabled }
        }
        try {
          const graph = clientModules.graph()
          const entries = Array.isArray(graph.entries) ? graph.entries : []
          const entry = entries.find((item) => item && item.id === 'sokonanoda-dsh') || null
          let clientPath
          try { clientPath = clientModules.clientPath('sokonanoda-dsh') } catch { clientPath = undefined }
          return {
            ok: true,
            action,
            entry: entry === null ? null : {
              id: entry.id,
              url: entry.url,
              rev: entry.rev,
              inject: entry.inject,
              immediately: entry.immediately,
            },
            clientPath,
            enabled: settings.enabled,
          }
        } catch (error) {
          return { ok: false, action, error: String(error?.message || error), enabled: settings.enabled }
        }
      }
      if (action === 'progress') {
        if (typeof service.url !== 'string' || service.url === '' || service.app === undefined) {
          return { ok: false, action, error: 'quiz service not started', enabled: settings.enabled }
        }
        const core = await loadQuizCore()
        const card = await core.buildProgressCardPayload(
          service.app,
          settings.backend?.stateFile || path.join(settings.quizStateDir, 'default.json'),
        )
        return { ok: true, action, payload: card, enabled: settings.enabled }
      }
      let proxy = { ok: false }
      if (typeof service.url === 'string' && service.url !== '') {
        try {
          const response = await fetch(`${service.url}/health`, { signal: AbortSignal.timeout(1500) })
          proxy = response.ok === true ? await response.json() : { ok: false, status: response.status }
        } catch (error) {
          proxy = { ok: false, error: String(error?.message || error) }
        }
      } else {
        proxy = { ok: false, error: 'service not started' }
      }
      const entries = readLogTail(settings.historyPath, settings.decisionsLimit)
      record({ event: 'tool', mode: 'status', via: 'sokonanoda_fast_think' })
      return { ok: true, action: 'status', enabled: settings.enabled, proxy, entries, sessions: [...enabledSessions] }
    },
  }
}

/**
 * Plugin entry: start the in-process quiz service, register the fast path and
 * the inspection tool for this Host. Service failure never breaks Host startup:
 * the plugin stays loaded and every model call falls through to `next()`.
 * @param ctx - plugin context.
 * @param config - bundle row config (all fields optional).
 */
export async function apply(ctx, config = {}) {
  const fileConfig = readFileConfig(defaultDataDir())
  const settings = normalizeConfig(config, fileConfig)
  for (const dir of [settings.quizStateDir, settings.logDir, path.dirname(settings.historyPath), path.join(settings.dataDir, 'notes')]) {
    try { fs.mkdirSync(dir, { recursive: true }) } catch { /* the service/tool report the real error later */ }
  }
  const record = makeRecorder(settings.historyPath)
  const enabledSessions = loadSessions(settings.sessionsPath)
  /* Class notes live beside quiz progress, never in the repository. The
   * startup pass attaches questions answered before this Host loaded. */
  const notes = createClassNotes({
    dataDir: settings.dataDir,
    repoRoot: settings.repoRoot,
    /* backend 模式：历史在 learn 的 state.json 所在目录；legacy 用插件 quiz/。 */
    quizStateDir: settings.backend
      ? path.dirname(settings.backend.stateFile)
      : settings.quizStateDir,
    course: settings.notesCourse,
  })
  try {
    const reconciled = notes.reconcileHistory()
    if (reconciled.changed) record({ event: 'notes-reconcile', history: reconciled.history, course: settings.notesCourse })
  } catch (error) {
    record({ event: 'notes-error', phase: 'startup', message: String(error?.message || error) })
  }
  /* Read-only ledger health check (#160 P4): warn about structural problems a
   * page can only degrade on; never mutate or delete history. */
  try {
    const bank = loadQuestionBank(settings.repoRoot, settings.notesCourse)
    const warnings = notesHealthWarnings(notes.book(), {
      ...(bank.questions.length > 0 ? { knownQuestionIds: Object.keys(bank.byId) } : {}),
      allowedFigureFiles: Array.from(allowedFigureFiles()),
    })
    if (warnings.length > 0) console.warn('[sokonanoda-dsh] class-notes health: ' + warnings.join('; '))
  } catch { /* the health check is advisory and never blocks startup */ }
  let clientModules
  try { clientModules = ctx.get('clientModules') } catch { clientModules = undefined }
  let webServer
  try { webServer = ctx.get('webServer') } catch { webServer = undefined }

  const writeJson = (response, status, body) => {
    try {
      const text = JSON.stringify(body)
      response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      })
      response.end(text)
    } catch {
      try { response.writeHead(500); response.end() } catch { /* the socket is already gone */ }
    }
  }

  /** The Session workspace the resource address speaks for, when the Host knows it. */
  const workspaceRootOf = async (sessionId) => {
    let files
    try { files = ctx.get('workspaceFiles') } catch { files = undefined }
    if (files !== undefined && files !== null && typeof files.scopeOf === 'function') {
      try {
        const scope = await files.scopeOf(sessionId)
        if (scope !== null && scope !== undefined && typeof scope.workspaceRoot === 'string') {
          return scope.workspaceRoot
        }
      } catch { /* the sandbox fallback below still has the deployment root */ }
    }
    try {
      const policy = ctx.get('sandboxPolicy')
      if (policy !== undefined && policy !== null && typeof policy.workspaceRoot === 'string') {
        return policy.workspaceRoot
      }
    } catch { /* no policy in this composition */ }
    return null
  }

  /** GET /sokonanoda-state — owner-only, same-origin read of one cursor position. */
  const handleStateRequest = async (request, response, peer) => {
    if (peer === null || peer === undefined || peer?.principal?.kind !== 'owner') {
      writeJson(response, 403, { ok: false, error: { code: 'forbidden', message: '只接受本机所有者' } })
      return
    }
    let url
    try {
      url = new URL(String(request?.url || '/'), 'http://dsh.invalid')
    } catch {
      writeJson(response, 400, { ok: false, error: { code: 'bad-request', message: '无法解析请求地址' } })
      return
    }
    const resource = String(url.searchParams.get('resource') || '')
    const line = Number(url.searchParams.get('line'))
    const colRaw = url.searchParams.get('col')
    const col = colRaw === null ? 1 : Number(colRaw)
    if (resource === '' || !Number.isInteger(line) || line < 1 || line > 10_000_000
      || !Number.isInteger(col) || col < 1 || col > 1_000_000) {
      writeJson(response, 400, { ok: false, error: { code: 'bad-request', message: '需要 resource 与正整数 line/col' } })
      return
    }
    const parsed = parseFileResource(resource)
    if (parsed === null) {
      writeJson(response, 400, { ok: false, error: { code: 'bad-resource', message: '无法识别的文件资源地址' } })
      return
    }
    const workspaceRoot = await workspaceRootOf(parsed.sessionId)
    const target = resolveAllowedStatePath({ resource, workspaceRoot, repoRoot: settings.repoRoot })
    if (!target.ok) {
      const status = target.code === 'not-found' ? 404 : target.code === 'bad-resource' ? 400 : 403
      writeJson(response, status, { ok: false, error: { code: target.code, message: target.message } })
      return
    }
    const answer = await stateAnswer(settings, target.path, line, col)
    writeJson(response, 200, answer)
  }

  /** Owner-only read guard shared by every class-notes route. */
  const requireOwner = (response, peer) => {
    if (peer !== null && peer !== undefined && peer?.principal?.kind === 'owner') return true
    writeJson(response, 403, { ok: false, error: { code: 'forbidden', message: '只接受本机所有者' } })
    return false
  }

  const requestMethod = (request) => String(request?.method || 'GET').toUpperCase()

  const readOnlyMethod = (request, response) => {
    const method = requestMethod(request)
    if (method === 'GET' || method === 'HEAD') return method
    try {
      response.writeHead(405, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        allow: 'GET, HEAD',
      })
      response.end(JSON.stringify({ ok: false, error: { code: 'method-not-allowed', message: '只读路由只接受 GET/HEAD' } }))
    } catch { /* the socket is already gone */ }
    return ''
  }

  const writeText = (response, status, contentType, body, method, extraHeaders) => {
    try {
      response.writeHead(status, Object.assign({
        'content-type': contentType,
        'cache-control': 'no-store',
      }, extraHeaders !== undefined && extraHeaders !== null && typeof extraHeaders === 'object' ? extraHeaders : {}))
      response.end(method === 'HEAD' ? '' : body)
    } catch { /* the socket is already gone */ }
  }

  /** GET /sokonanoda-notes — owner-only JSON ledger; `?meta=1` is the poll card. */
  const handleNotesRequest = (request, response, peer) => {
    if (!requireOwner(response, peer)) return
    const method = readOnlyMethod(request, response)
    if (method === '') return
    let url
    try {
      url = new URL(String(request?.url || '/'), 'http://dsh.invalid')
    } catch {
      writeJson(response, 400, { ok: false, error: { code: 'bad-request', message: '无法解析请求地址' } })
      return
    }
    if (url.searchParams.get('meta') === '1') {
      writeJson(response, 200, { ok: true, ...notes.meta() })
      return
    }
    writeJson(response, 200, { ok: true, book: notes.book() })
  }

  /** GET /sokonanoda-notes-view — the self-contained page (compact or full layout). */
  const handleNotesViewRequest = (request, response, peer) => {
    if (!requireOwner(response, peer)) return
    const method = readOnlyMethod(request, response)
    if (method === '') return
    let relativeAssets = false
    let layout = 'compact'
    try {
      const url = new URL(String(request?.url || '/'), 'http://dsh.invalid')
      relativeAssets = url.searchParams.get('remote') === '1'
      if (url.searchParams.get('layout') === 'full') layout = 'full'
    } catch {
      relativeAssets = false
    }
    writeText(response, 200, 'text/html; charset=utf-8', renderNotesHtml(notes.book(), { relativeAssets, layout }), method)
  }

  /** GET /sokonanoda-notes.md — the same ledger for copy/export. */
  const handleNotesMarkdownRequest = (request, response, peer) => {
    if (!requireOwner(response, peer)) return
    const method = readOnlyMethod(request, response)
    if (method === '') return
    const book = notes.book()
    let filters = null
    let download = false
    try {
      const url = new URL(String(request?.url || '/'), 'http://dsh.invalid')
      const chapter = String(url.searchParams.get('chapter') || '').trim() || 'all'
      const query = String(url.searchParams.get('q') || '').trim().toLowerCase()
      const mistake = url.searchParams.get('mistake') === '1' || url.searchParams.get('mistake') === 'true'
      const onlyToday = url.searchParams.get('today') === '1' || url.searchParams.get('today') === 'true'
      download = url.searchParams.get('download') === '1'
      if (chapter !== 'all' || query !== '' || mistake || onlyToday) filters = { chapter, query, mistake, today: onlyToday }
    } catch {
      filters = null
    }
    /* No query = the whole ledger = the original export byte for byte; a query
     * applies the page's own predicate so「页面筛了、导出没筛」cannot happen. */
    const markdown = filters === null
      ? renderNotesMarkdown(book)
      : renderNotesMarkdown({ ...book, notes: filterNotesForExport(book.notes, filters, localDay(new Date())) })
    const headers = download === true
      ? { 'content-disposition': `attachment; filename="sokonanoda-notes-${book?.course || 'set-theory'}.md"` }
      : undefined
    writeText(response, 200, 'text/markdown; charset=utf-8', markdown, method, headers)
  }

  /** GET /sokonanoda-notes-asset?path=<whitelisted.png> — figures only. */
  const handleNotesAssetRequest = (request, response, peer) => {
    if (!requireOwner(response, peer)) return
    const method = readOnlyMethod(request, response)
    if (method === '') return
    let url
    try {
      url = new URL(String(request?.url || '/'), 'http://dsh.invalid')
    } catch {
      writeJson(response, 400, { ok: false, error: { code: 'bad-request', message: '无法解析请求地址' } })
      return
    }
    const raw = String(url.searchParams.get('path') || '').trim()
    if (raw === '' || raw !== path.basename(raw) || raw.includes('..') || raw.includes('/') || raw.includes('\\')
      || !/^[A-Za-z0-9._-]+\.png$/.test(raw)) {
      writeJson(response, 400, { ok: false, error: { code: 'bad-asset', message: '只接受白名单 PNG 文件名' } })
      return
    }
    if (!allowedFigureFiles().has(raw)) {
      writeJson(response, 404, { ok: false, error: { code: 'not-found', message: '图解不存在' } })
      return
    }
    const file = path.join(settings.notesFiguresDir, raw)
    if (!isPathWithin(settings.notesFiguresDir, file)) {
      writeJson(response, 403, { ok: false, error: { code: 'forbidden', message: '图解路径越界' } })
      return
    }
    let bytes
    try {
      bytes = fs.readFileSync(file)
    } catch {
      writeJson(response, 404, { ok: false, error: { code: 'not-found', message: '图解不存在' } })
      return
    }
    try {
      response.writeHead(200, {
        'content-type': 'image/png',
        'content-length': String(bytes.length),
        'cache-control': 'no-store',
      })
      response.end(method === 'HEAD' ? '' : bytes)
    } catch { /* the socket is already gone */ }
  }

  const registerWebRoutes = (server) => {
    if (server === null || server === undefined || typeof server.register !== 'function') return
    ctx.effect(() => server.register({
      kind: 'exact',
      path: '/sokonanoda-client-report',
      auth: 'anonymous',
      handler(request, response) {
        try {
          const entry = {
            time: new Date().toISOString(),
            ...clientReportEntry(request.url || '/', request.headers || {}),
          }
          fs.mkdirSync(settings.logDir, { recursive: true })
          fs.appendFileSync(path.join(settings.logDir, 'client-report.log'), `${JSON.stringify(entry)}\n`, 'utf8')
          response.writeHead(204, { 'cache-control': 'no-store' })
          response.end()
        } catch {
          try { response.writeHead(500); response.end() } catch { /* report failure stays local */ }
        }
      },
    }), 'sokonanoda-dsh: client report route')
    /* #364: read-only current proof view for the old-card badge poll. Anonymous
     * metadata only (kind / proof id / stages / future stage) — never body text. */
    ctx.effect(() => server.register({
      kind: 'exact',
      path: PROOF_CURRENT_ROUTE,
      auth: 'anonymous',
      handler(request, response) {
        try {
          let state = null
          try {
            state = JSON.parse(fs.readFileSync(quizStateFileOf(settings), 'utf8'))
          } catch { state = null }
          const payload = Object.assign({ ok: true }, currentProofView(state), { updatedAt: Date.now() })
          response.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
          })
          response.end(JSON.stringify(payload))
        } catch {
          try {
            response.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
            response.end('{"ok":false}')
          } catch { /* the socket is already gone */ }
        }
      },
    }), 'sokonanoda-dsh: proof-current read-only route')
    ctx.effect(() => server.register({
      kind: 'exact',
      path: STATE_ROUTE,
      auth: 'required',
      handler: (request, response, peer) => handleStateRequest(request, response, peer),
    }), 'sokonanoda-dsh: read-only goal state route')

    /* C9.7 侧栏做题面板：题目元数据 + 真内核判卷。两条都只读仓库、只读题目；
     * 判卷仍走 C9.4 的 compose + `scripts/soko grade --json`，没有第二套路径。 */
    ctx.effect(() => server.register({
      kind: 'exact',
      path: PANEL_EXERCISE_PATH,
      auth: 'anonymous',
      handler(request, response) {
        try {
          handleExerciseRequest(settings.repoRoot, request, response)
        } catch (error) {
          try {
            response.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
            response.end('{"ok":false,"code":"panel-failed"}')
          } catch { /* response already gone */ }
        }
      },
    }), 'sokonanoda-dsh: exercise panel metadata route')

    ctx.effect(() => server.register({
      kind: 'exact',
      path: PANEL_GRADE_PATH,
      auth: 'anonymous',
      handler(request, response) {
        handleGradeRequest(settings.repoRoot, request, response, {
          timeoutMs: settings.codeTimeoutMs,
        }).catch(() => {
          try {
            response.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
            response.end('{"ok":false,"code":"grade-failed"}')
          } catch { /* response already gone */ }
        })
      },
    }), 'sokonanoda-dsh: exercise panel grade route')
    ctx.effect(() => server.register({
      kind: 'exact',
      path: NOTES_ROUTE,
      auth: 'required',
      handler: (request, response, peer) => handleNotesRequest(request, response, peer),
    }), 'sokonanoda-dsh: class-notes ledger route')
    ctx.effect(() => server.register({
      kind: 'exact',
      path: NOTES_VIEW_ROUTE,
      auth: 'required',
      handler: (request, response, peer) => handleNotesViewRequest(request, response, peer),
    }), 'sokonanoda-dsh: class-notes view route')
    ctx.effect(() => server.register({
      kind: 'exact',
      path: NOTES_MARKDOWN_ROUTE,
      auth: 'required',
      handler: (request, response, peer) => handleNotesMarkdownRequest(request, response, peer),
    }), 'sokonanoda-dsh: class-notes markdown route')
    ctx.effect(() => server.register({
      kind: 'exact',
      path: NOTES_ASSET_ROUTE,
      auth: 'required',
      handler: (request, response, peer) => handleNotesAssetRequest(request, response, peer),
    }), 'sokonanoda-dsh: class-notes figure route')
  }

  if (webServer !== undefined && webServer !== null && typeof webServer.register === 'function') {
    registerWebRoutes(webServer)
  } else if (typeof ctx.inject === 'function') {
    /* The Web composition registers `webServer` after some plugins apply; a
     * one-shot ctx.get would silently lose both routes. Wait for the service. */
    try {
      ctx.inject(['webServer'], (scope) => {
        let server
        try { server = scope?.webServer ?? scope?.get?.('webServer') } catch { server = undefined }
        registerWebRoutes(server)
      })
    } catch { /* non-Web compositions get no routes */ }
  }
  const service = { url: '', close: null }
  try {
    const core = await loadQuizCore()
    const started = await core.startQuizService({
      repoRoot: settings.repoRoot,
      stateDir: settings.quizStateDir,
      runDir: path.join(settings.logDir, 'quiz-proxy'),
      cardsMode: settings.cards === false ? 'off' : 'learn',
      orderMode: settings.orderMode,
      backend: settings.backend,
      /* #299：证明题翻译是 proof flow 内部的一次辅助模型调用 —— LLM 只能在 Host
       * 侧，所以这里注入一个「收集流式文本」的适配器；quiz service 自己不知道
       * provider/route 从哪来（每轮由请求体带 proofRoute）。 */
      proofTranslator: createProofTranslator(ctx),
    })
    service.url = started.url
    service.close = started.close
    service.app = started.app
    record({ event: 'service-start', url: started.url, dataDir: settings.dataDir })
  } catch (error) {
    record({ event: 'service-error', message: String(error?.message || error), dataDir: settings.dataDir })
  }
  ctx.effect(function () {
    return function () { if (typeof service.close === 'function') void service.close() }
  }, 'sokonanoda-dsh: quiz service lifetime')

  /* 测试注入点（生产不设：config.json / bundle 行里放不了函数）。做法同 quiz-proxy 的
   * `preflightRunner` —— 用来确定性地模拟「引擎超时 / 空回复」，不必真的等超时。 */
  const invokeProxy = config !== null && typeof config === 'object' && typeof config.proxyCall === 'function'
    ? config.proxyCall
    : callProxy
  ctx.effect(() => ctx.on('llm/stream', (options, next) => {
    if (!settings.enabled || typeof options?.sessionId !== 'string'
      || !enabledSessions.has(options.sessionId)) return next()
    if (service.url === '') {
      /* #353 P0-4 follow-up：quiz 服务没起来（部署故障）时，证明动作也绝不回落模型 ——
       * 走同一张结构化错误卡；非证明回合保持原有 next() 行为。 */
      const proofTurn = classifyProofTurnOf(options)
      return proofTurn !== null
        ? proofServiceUnavailableStream(options, next, proofTurn, settings, record)
        : next()
    }
    return (async function* fastPath() {
      let decision = null
      let core = null
      let proxyMessages = null
      let startedAt = 0
      let lastUserText = ''
      /* #364: proof-card audit fields captured before the service runs (also visible in catch). */
      let proofAudit = {}
      try {
        if (!(await isAgentLoopRequestCompat(options))) {
          yield* next()
          return
        }
        core = await loadQuizCore()
        lastUserText = core.extractConversation(options.messages).lastUserText
        const lastUser = lastUserText
        /* #299：证明题不再在 decideFast 之前拦截 —— 它是 quiz service 的第 4 条轨道，
         * 只由卡片显式动作（或显式「证明题」命令）触发；真假判断交给分类表。 */
        const codeIssued = typeof lastUser === 'string' && lastUser.includes('```')
          ? readIssuedCode(settings.backend?.stateFile || settings.quizStateDir) !== ''
          : false
        /* #315：无条件读在飞证明 —— 证明在飞时最后一条哪怕只是「给点提示」，也要让
         * decideFast 把它交回主模型（不再抢答成旧选择题知识卡）；证明动作的放行仍由
         * decideFast 判。只在已开启会话的快速路径这里读一次小 state 文件。 */
        const proofIssued = readIssuedProof(settings.backend?.stateFile || settings.quizStateDir) !== ''
        /* #316 状态闸门：引擎里还留着已发出的题 ⇒ 做题会话仍开着（重启/截断对话
         * 之后字母与「继续」也走快路径）。每次只读一个小 JSON。 */
        const quizOpen = readIssuedQuestion(settings.backend?.stateFile || settings.quizStateDir) !== ''
        /* #357 A：一次读全量路由事实（证明在飞/已闭、待答题、last_card、pending 建议…），
         * 与 quiz service 用同一个 `factsOfState`。 */
        const facts = readQuizFacts(settings.backend?.stateFile || settings.quizStateDir)
        decision = decideFast(options, core, { codeIssued, proofIssued, quizOpen, facts })
        if (decision === null) {
          yield* next()
          return
        }
        startedAt = Date.now()
        /* 代码题/证明题要 compose + 真内核判卷（证明题还多一次辅助翻译），
         * 超时比普通问答宽（仍由 codeTimeoutMs 兜住）。 */
        const fastType = String(decision.fast.type || '')
        const codeTurn = fastType === 'code' || fastType === 'code-next'
        const proofTurn = isProofRule(fastType)
        /* #364: capture the card stage / current stage BEFORE the service runs
         * (the reply's `meta.currentStage` uses the same action-time snapshot). */
        proofAudit = proofCardAuditFields(decision, settings)
        /* 恢复时要用**同一组** messages 复算 fingerprint/stateFile，所以先算好复用。 */
        proxyMessages = toProxyMessages(options, core)
        const payload = await invokeProxy({
          ...settings,
          timeoutMs: codeTurn || proofTurn ? settings.codeTimeoutMs : settings.timeoutMs,
          proxyUrl: `${service.url}/v1/chat/completions`,
        }, {
          model: 'quiz-auto',
          stream: false,
          messages: proxyMessages,
          tools: [LEARN_CARD_TOOL_DECLARATION],
          /* #299：证明题翻译由 quiz service 内的 proof flow 发起，但 LLM 调用必须
           * 在 Host —— 把本轮的 route 带过去（不含任何对话内容）。 */
          ...(proofTurn
            ? {
              proofRoute: { provider: options.provider, model: options.model, reasoningEffort: options.reasoningEffort },
              proofSessionId: options.sessionId,
            }
            : {}),
        }, options.signal)
        const durationMs = Date.now() - startedAt
        const text = composeReplyText(payload)
        const quizMeta = quizMetaOf(payload)
        const attempts = attemptsOfQuizMeta(quizMeta)
        /* #353 P0-4：服务端明确报了错（quiz_meta outcome/error）时，证明回合同样回错误卡，
         * 不把任何文本当成功收下；用户已停止则静默返回。 */
        if (isProofRule(fastType) && quizMetaError(quizMeta)) {
          if (isSignalAborted(options)) return
          const reason = proofEmptyReplyReason(payload, quizMeta)
          const failure = buildProofFailureReply({
            settings, lastUserText: String(lastUserText || ''), decision, reason, durationMs, attempts,
          })
          record({
            event: 'fallback',
            mode: 'card',
            reason: 'error',
            rule: fastType,
            sessionId: options.sessionId,
            durationMs,
            text: String(lastUserText || '').slice(0, 80),
            attempts,
            qid: failure.proofId,
            card: true,
            message: reason,
            proof: quizMeta,
            ...proofAudit,
          })
          yield* synthesizeChunks(failure.text)
          return
        }
        /* The chat reply is the lesson; the notes ledger is the review copy.
         * Record only local quiz replies (knowledge cards + answered questions),
         * never model chatter. A ledger failure must not break the turn. */
        try {
          const recorded = notes.recordReply(payload)
          if (recorded.changed) record({ event: 'notes', cards: recorded.cards, rule: decision.fast.type, sessionId: options.sessionId })
        } catch (error) {
          record({ event: 'notes-error', phase: 'reply', message: String(error?.message || error) })
        }
        if (text.trim() === '') {
          /* 用户已停止这一轮：静默返回，不吐错误卡、不恢复、不回落模型。 */
          if (isSignalAborted(options)) return
          /* #353 P0-4：证明回合空回复也不回落模型 —— 回结构化错误卡（可重试、证明体不变）。 */
          if (isProofRule(fastType)) {
            const reason = proofEmptyReplyReason(payload, quizMeta)
            const failure = buildProofFailureReply({
              settings, lastUserText: String(lastUserText || ''), decision, reason, durationMs, attempts,
            })
            record({
              event: 'fallback',
              mode: 'card',
              reason: 'empty-reply',
              rule: fastType,
              sessionId: options.sessionId,
              durationMs,
              text: String(lastUserText || '').slice(0, 80),
              attempts,
              qid: failure.proofId,
              card: true,
              message: reason,
              ...(quizMeta !== null ? { proof: quizMeta } : {}),
              ...proofAudit,
            })
            yield* synthesizeChunks(failure.text)
            return
          }
          /* #284：空回复也属于「引擎没答上」——做题回合改为恢复引擎当前题，绝不放模型进来编题。 */
          const recovered = quizFallbackRecovery(core, service, decision, proxyMessages)
          if (recovered !== null) {
            record({
              event: 'fallback',
              mode: 'recover',
              reason: 'empty-reply',
              rule: decision.fast.type,
              sessionId: options.sessionId,
              durationMs,
              text: String(lastUserText || '').slice(0, 80),
              attempts,
              qid: recovered.qid,
              card: recovered.card,
              ...(quizMeta !== null ? { proof: quizMeta } : {}),
            })
            yield* synthesizeChunks(recovered.text)
            return
          }
          record({
            event: 'miss',
            mode: 'fallback',
            reason: 'empty-reply',
            rule: decision.fast.type,
            sessionId: options.sessionId,
            durationMs,
            text: String(lastUserText || '').slice(0, 80),
          })
          yield* next()
          return
        }
        record({
          event: 'fast',
          mode: 'fast',
          rule: decision.fast.type,
          sessionId: options.sessionId,
          ms: durationMs,
          durationMs,
          chars: text.length,
          text: decision.text.slice(0, 80),
          /* #357 A: routing intent is visible on every fast row (proof or choice track). */
          ...(quizMeta !== null && typeof quizMeta === 'object' && quizMeta.intent !== undefined
            ? { intent: quizMeta.intent }
            : {}),
          ...(quizMeta !== null ? { proof: quizMeta } : {}),
          /* #364: cardStage / stateToken / currentStage on every proof fast row. */
          ...proofAudit,
        })
        yield* synthesizeChunks(text)
      } catch (error) {
        const sessionId = options !== null && typeof options === 'object' && typeof options.sessionId === 'string'
          ? options.sessionId
          : null
        const rule = decision !== null && decision !== undefined && decision.fast !== null
          && typeof decision.fast === 'object' && typeof decision.fast.type === 'string'
          ? decision.fast.type
          : null
        const durationMs = startedAt > 0 ? Math.max(0, Date.now() - startedAt) : 0
        const rawMessage = String((error !== null && typeof error === 'object' && error.message !== undefined
          ? error.message
          : '') || error || 'unknown error')
        const userText = String(lastUserText || (decision !== null && typeof decision === 'object' && typeof decision.text === 'string'
          ? decision.text
          : ''))
        /* 用户主动停止/取消这一轮：不要恢复回复、也不要再走模型。 */
        if (isSignalAborted(options)) return
        /* #353 P0-4：证明回合传输/运行失败绝不回落模型，也不吐通用文本 —— 回结构化可重试错误卡，
         * 带上原因 / 耗时 / 尝试次数；证明体保持在上一步，不改状态。 */
        if (isProofRule(rule)) {
          const failure = buildProofFailureReply({
            settings, lastUserText: userText, decision, reason: rawMessage, durationMs, attempts: null,
          })
          record({
            event: 'fallback',
            mode: 'card',
            reason: 'error',
            rule,
            sessionId,
            durationMs,
            text: userText.slice(0, 80),
            attempts: null,
            qid: failure.proofId,
            card: true,
            message: rawMessage,
            ...proofAudit,
          })
          yield* synthesizeChunks(failure.text)
          return
        }
        /* #284：做题回合（出题/判分/换题/代码题）绝不回落模型 —— 模型会自己编题卡，
         * 判分却读真题库 ⇒ 判分错位/换题。改为只读恢复：重发引擎当前题。 */
        const recovered = quizFallbackRecovery(core, service, decision, proxyMessages)
        if (recovered !== null) {
          record({
            event: 'fallback',
            mode: 'recover',
            reason: 'error',
            rule,
            sessionId,
            durationMs,
            text: userText.slice(0, 80),
            attempts: null,
            qid: recovered.qid,
            card: recovered.card,
            message: rawMessage,
          })
          yield* synthesizeChunks(recovered.text)
          return
        }
        record({
          event: 'fallback',
          mode: 'fallback',
          reason: 'error',
          rule,
          sessionId,
          durationMs,
          text: userText.slice(0, 80),
          attempts: null,
          message: rawMessage,
        })
        yield* next()
      }
    })()
  }), 'sokonanoda-dsh: llm/stream fast path')

  ctx.effect(() => ctx.commands.register({
    name: 'sokonanoda-fast-think',
    description: '按会话开关 sokonanoda 快思考；只在上「形式化证明」学习课时开启',
    input: { hint: 'on | off | status' },
    handler(invocation) {
      const agent = invocation !== null && typeof invocation === 'object' ? invocation.agent : undefined
      const session = agent !== null && typeof agent === 'object' ? agent.session : undefined
      const sessionId = session !== null && typeof session === 'object' && typeof session.id === 'string' ? session.id : ''
      if (sessionId === '') return { kind: 'error', text: '当前会话不可用，无法切换快思考。' }
      const action = String(invocation.rawInput || '').trim().toLowerCase()
      if (action === '' || action === 'status') {
        return {
          kind: 'success',
          text: `本会话快思考：${enabledSessions.has(sessionId) ? '已开启' : '已关闭'}。用法：/sokonanoda-fast-think on | off | status`,
        }
      }
      if (action !== 'on' && action !== 'off') {
        return { kind: 'error', text: '用法：/sokonanoda-fast-think on | off | status' }
      }
      const enable = action === 'on'
      const result = setSessionEnabled(enabledSessions, settings, sessionId, enable, record, 'command')
      if (result.ok !== true) {
        return { kind: 'error', text: `保存快思考开关失败：${String(result.error || 'unknown')}` }
      }
      return {
        kind: 'success',
        text: enable
          ? '本会话快思考已开启：做题消息会由本地课程引擎直接回答，其它消息仍走当前模型。'
          : '本会话快思考已关闭：所有消息都走当前模型。',
      }
    },
  }), 'sokonanoda-dsh: /sokonanoda-fast-think command')

  ctx.effect(() => ctx.tools.register(createFastThinkTool(settings, record, service, enabledSessions, clientModules)), 'sokonanoda-dsh: sokonanoda_fast_think tool')
}
