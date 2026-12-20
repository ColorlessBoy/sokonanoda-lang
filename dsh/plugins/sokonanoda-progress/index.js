/**
 * `sokonanoda-progress` — Host half of the right-sidebar "学习进度" plugin.
 *
 * Routes (all owner-only, read-only except the acknowledgement POST):
 *   GET  /sokonanoda-progress        live JSON model (engine state/map + dynamic bank)
 *   GET  /sokonanoda-progress-view   self-contained HTML page framed by the right sidebar tab
 *   POST /sokonanoda-progress-seen   acknowledge the current bank diff ("知道啦")
 *
 * The model is recomputed from the live bank files on every read — new choice,
 * proof or code items change counts / per-chapter bars / revision, and the page
 * polls the JSON route to stay in sync and show "题库更新 +N 题" banners.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import {
  findRepoRoot,
  normalizeConfig,
  readBank,
  writeSeen,
  loadProgressModel,
} from './lib/progress-data.mjs'
import { renderProgressHtml } from './lib/progress-view.mjs'

export const name = 'sokonanoda-progress'
export const inject = []

export const PROGRESS_ROUTE = '/sokonanoda-progress'
export const PROGRESS_VIEW_ROUTE = '/sokonanoda-progress-view'
export const PROGRESS_SEEN_ROUTE = '/sokonanoda-progress-seen'

const execFileAsync = promisify(execFile)

/** Resolve the checkout root (plugin lives in <repo>/dsh/plugins/sokonanoda-progress). */
export function resolveRepoRoot(config = {}) {
  if (typeof config.repoRoot === 'string' && config.repoRoot.trim() !== '') return path.resolve(config.repoRoot.trim())
  const here = path.resolve(fileURLToPath(new URL('.', import.meta.url)))
  return findRepoRoot(here)
}

/** Engine runner used by the route (exported for tests/injection). */
export function makeEngineRunner(settings) {
  return function runEngine(args) {
    const enginePath = path.join(settings.repoRoot, 'courses', settings.course, 'knowledge', 'engine.py')
    const options = { cwd: settings.repoRoot, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8', env: process.env }
    if (settings.timeoutMs > 0) options.timeout = settings.timeoutMs
    return execFileAsync('python3', [enginePath, ...args], options).then(({ stdout }) => {
      const parsed = JSON.parse(String(stdout || '{}'))
      if (parsed === null || typeof parsed !== 'object' || parsed.ok !== true) {
        throw new Error('engine.py failed: ' + String(parsed && parsed.error ? parsed.error : 'unknown error'))
      }
      return parsed
    })
  }
}

function writeJson(response, status, body, headOnly = false) {
  try {
    const text = JSON.stringify(body)
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': String(Buffer.byteLength(text)),
    })
    response.end(headOnly ? '' : text)
  } catch {
    try { response.writeHead(500); response.end() } catch { /* socket gone */ }
  }
}

function writeText(response, status, contentType, body, headOnly = false) {
  try {
    const text = String(body ?? '')
    response.writeHead(status, {
      'content-type': contentType,
      'cache-control': 'no-store',
      'content-length': String(Buffer.byteLength(text)),
    })
    response.end(headOnly ? '' : text)
  } catch {
    try { response.writeHead(500); response.end() } catch { /* socket gone */ }
  }
}

function requestMethod(request) {
  return String(request && request.method ? request.method : 'GET').toUpperCase()
}

function readOnlyMethod(request, response) {
  const method = requestMethod(request)
  if (method === 'GET' || method === 'HEAD') return method
  try {
    const text = JSON.stringify({ ok: false, error: { code: 'method-not-allowed', message: '只读路由只接受 GET/HEAD' } })
    response.writeHead(405, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      allow: 'GET, HEAD',
    })
    response.end(text)
  } catch { /* socket gone */ }
  return ''
}

function requireOwner(response, peer) {
  if (peer !== null && peer !== undefined && peer?.principal?.kind === 'owner') return true
  writeJson(response, 403, { ok: false, error: { code: 'forbidden', message: '只接受本机所有者' } })
  return false
}

/**
 * Plugin entry. `config` may override repoRoot/dataDir/stateFile/seenFile/course/
 * timeZone/dailyGoalXp/timeoutMs; tests inject `engine` (a fake engine runner).
 */
export async function apply(ctx, config = {}) {
  const settings = normalizeConfig({ ...config, repoRoot: resolveRepoRoot(config || {}) })
  const engine = typeof config.engine === 'function' ? config.engine : undefined
  const now = typeof config.now === 'function' ? config.now : undefined

  const modelOptions = async () => {
    const options = {}
    if (engine) options.engine = engine
    if (now) options.now = now()
    return options
  }

  const handleProgress = async (request, response, peer) => {
    if (!requireOwner(response, peer)) return
    const method = readOnlyMethod(request, response)
    if (method === '') return
    try {
      const model = await loadProgressModel(settings, await modelOptions())
      writeJson(response, 200, model, method === 'HEAD')
    } catch (error) {
      writeJson(response, 500, { ok: false, error: String(error && error.message ? error.message : error) })
    }
  }

  const handleView = async (request, response, peer) => {
    if (!requireOwner(response, peer)) return
    const method = readOnlyMethod(request, response)
    if (method === '') return
    let remote = false
    try {
      const url = new URL(String(request?.url || '/'), 'http://dsh.invalid')
      remote = url.searchParams.get('remote') === '1'
    } catch { remote = false }
    try {
      const model = await loadProgressModel(settings, await modelOptions())
      writeText(response, 200, 'text/html; charset=utf-8', renderProgressHtml(model, { remote }), method === 'HEAD')
    } catch (error) {
      writeText(response, 200, 'text/html; charset=utf-8', renderProgressHtml({
        ok: false,
        error: String(error && error.message ? error.message : error),
      }, { remote }), method === 'HEAD')
    }
  }

  const handleSeen = (request, response, peer) => {
    if (!requireOwner(response, peer)) return
    if (requestMethod(request) !== 'POST') {
      try {
        response.writeHead(405, { 'content-type': 'application/json; charset=utf-8', allow: 'POST', 'cache-control': 'no-store' })
        response.end(JSON.stringify({ ok: false, error: { code: 'method-not-allowed', message: '该路由只接受 POST' } }))
      } catch { /* socket gone */ }
      return
    }
    try {
      const bank = readBank(settings.repoRoot, settings.course)
      /* Optional optimistic guard: the page acks the revision it displayed.
       * If a new item landed in the meantime, refuse (409) so it is not
       * silently swallowed; the page refreshes and shows the newer banner. */
      let expected = ''
      try { expected = new URL(String(request?.url || '/'), 'http://dsh.invalid').searchParams.get('revision') || '' } catch { expected = '' }
      if (expected !== '' && expected !== bank.revision) {
        writeJson(response, 409, {
          ok: false,
          revision: bank.revision,
          error: { code: 'revision-changed', message: '题库刚刚又有更新，请查看新内容后再确认' },
        })
        return
      }
      const snapshot = writeSeen(settings.seenFile, bank, now ? now() : new Date())
      writeJson(response, 200, {
        ok: true,
        revision: snapshot.revision,
        counts: snapshot.counts,
        ackedAt: snapshot.at,
      })
    } catch (error) {
      writeJson(response, 500, { ok: false, error: String(error && error.message ? error.message : error) })
    }
  }

  const registerWebRoutes = (server) => {
    if (server === null || server === undefined || typeof server.register !== 'function') return
    ctx.effect(() => server.register({
      kind: 'exact',
      path: PROGRESS_ROUTE,
      auth: 'required',
      handler: (request, response, peer) => handleProgress(request, response, peer),
    }), 'sokonanoda-progress: progress JSON route')
    ctx.effect(() => server.register({
      kind: 'exact',
      path: PROGRESS_VIEW_ROUTE,
      auth: 'required',
      handler: (request, response, peer) => handleView(request, response, peer),
    }), 'sokonanoda-progress: progress view route')
    ctx.effect(() => server.register({
      kind: 'exact',
      path: PROGRESS_SEEN_ROUTE,
      auth: 'required',
      handler: (request, response, peer) => handleSeen(request, response, peer),
    }), 'sokonanoda-progress: progress seen route')
  }

  let webServer
  try { webServer = ctx.get ? ctx.get('webServer') : undefined } catch { webServer = undefined }
  if (webServer !== undefined && webServer !== null && typeof webServer.register === 'function') {
    registerWebRoutes(webServer)
  } else if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['webServer'], (scope) => {
        let server
        try { server = scope?.webServer ?? (typeof scope?.get === 'function' ? scope.get('webServer') : undefined) } catch { server = undefined }
        registerWebRoutes(server)
      })
    } catch { /* non-Web compositions */ }
  }
  /* No return value: Cordis async apply treats a resolved non-undefined value
   * as an effect handle and rejects it with `Invalid effect` (same reason the
   * existing plugins end with `ctx.effect(...)` and return nothing). */
}

export default { name, inject, apply }
