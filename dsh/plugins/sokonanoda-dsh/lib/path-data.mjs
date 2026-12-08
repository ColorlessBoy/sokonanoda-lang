/**
 * Read-only learning-path snapshot for the sidebar panel (issue #256 P1).
 *
 * The course engine owns the path definition (`learning_path.py`); this module
 * only runs `path_snapshot.py` and caches its JSON for a short window. It never
 * writes the course, the question bank, or user state.
 */

import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export const PATH_SNAPSHOT_REL = path.join('courses', 'set-theory', 'knowledge', 'path_snapshot.py')
export const PATH_SNAPSHOT_SCHEMA = 'soko.learning-path-snapshot/1'
const DEFAULT_TIMEOUT_MS = 5000
const DEFAULT_MAX_BUFFER = 8 * 1024 * 1024
const CACHE_TTL_MS = 1500

const cache = new Map()

/** Clear the short-lived cache (tests and explicit refreshes). */
export function clearPathSnapshotCache() {
  cache.clear()
}

function cacheKey(repoRoot, stateDir, course) {
  return [path.resolve(repoRoot), path.resolve(stateDir), course].join('\u0000')
}

/**
 * Parse one snapshot stdout. A malformed or non-snapshot payload throws, so the
 * route can answer 503 instead of rendering a half-empty path.
 */
export function parsePathSnapshot(stdout) {
  let parsed
  try {
    parsed = JSON.parse(String(stdout || ''))
  } catch (error) {
    throw new Error('path_snapshot.py 输出不是 JSON')
  }
  if (parsed === null || typeof parsed !== 'object' || parsed.ok !== true) {
    throw new Error('path_snapshot.py 返回失败')
  }
  if (parsed.schema !== PATH_SNAPSHOT_SCHEMA) {
    throw new Error('path_snapshot.py schema 不匹配：' + String(parsed.schema || ''))
  }
  if (!Array.isArray(parsed.chapters) || !Array.isArray(parsed.units) || !Array.isArray(parsed.levels)) {
    throw new Error('path_snapshot.py 缺少 chapters/units/levels')
  }
  return parsed
}

/**
 * Load the snapshot. `runner` is injectable for tests; the default spawns the
 * course script with a hard timeout.
 */
export async function loadPathSnapshot(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || '.')
  const stateDir = path.resolve(options.stateDir || path.join(repoRoot, '.cache', 'quiz-proxy', 'state'))
  const course = typeof options.course === 'string' && options.course !== '' ? options.course : 'set-theory'
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS
  const key = cacheKey(repoRoot, stateDir, course)
  const now = Date.now()
  const hit = cache.get(key)
  if (hit !== undefined && now - hit.at < CACHE_TTL_MS && options.fresh !== true) return hit.value
  const runner = typeof options.runner === 'function'
    ? options.runner
    : async () => {
      const script = path.join(repoRoot, PATH_SNAPSHOT_REL)
      try {
        const result = await execFileAsync('python3', [script, '--state-dir', stateDir, '--course', course], {
          timeout: timeoutMs,
          maxBuffer: DEFAULT_MAX_BUFFER,
          windowsHide: true,
        })
        return result.stdout
      } catch (error) {
        const detail = String((error && error.stderr) || (error && error.message) || error).slice(0, 300)
        throw new Error('path_snapshot.py 执行失败：' + detail)
      }
    }
  const value = parsePathSnapshot(await runner())
  cache.set(key, { at: now, value })
  return value
}
