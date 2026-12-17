/**
 * Shared `scripts/soko` runner for host-side kernel work (code grading, proof track).
 *
 * The launcher is a Node script, so it is executed with the current Node binary.
 * Failures are data, not exceptions: callers decide whether a non-zero exit or a
 * timeout degrades gracefully (see `code-grade.mjs` and `proof-flow.mjs`).
 */
import { execFile } from 'node:child_process'

const MAX_BUFFER = 16 * 1024 * 1024

/**
 * Run the repository launcher once.
 * @param sokoPath - absolute `scripts/soko` path.
 * @param args - launcher arguments.
 * @param options - `{cwd, timeoutMs}`.
 * @returns `{ok, code, timedOut, stdout, stderr}`; never throws for a failed run.
 */
export function runSoko(sokoPath, args, options = {}) {
  const cwd = typeof options.cwd === 'string' && options.cwd !== '' ? options.cwd : process.cwd()
  /* 默认 0 = 不限时（用户 2026-12-17「不应该有时限」）；显式正数才限时。 */
  const rawTimeout = Number(options.timeoutMs)
  const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? Math.floor(rawTimeout) : 0
  return new Promise((resolve) => {
    execFile(process.execPath, [sokoPath, ...args], {
      cwd,
      ...(timeoutMs > 0 ? { timeout: timeoutMs } : {}),
      maxBuffer: MAX_BUFFER,
      env: process.env,
    }, (error, stdout, stderr) => {
      if (error === null || error === undefined) {
        resolve({ ok: true, code: 0, timedOut: false, stdout: String(stdout), stderr: String(stderr) })
        return
      }
      const timedOut = error.killed === true || error.signal === 'SIGTERM'
      resolve({
        ok: false,
        code: typeof error.code === 'number' ? error.code : 1,
        timedOut,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
      })
    })
  })
}
