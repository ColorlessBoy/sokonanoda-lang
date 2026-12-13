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
  const timeoutMs = Number.isFinite(Number(options.timeoutMs)) ? Math.max(500, Number(options.timeoutMs)) : 20000
  return new Promise((resolve) => {
    execFile(process.execPath, [sokoPath, ...args], {
      cwd,
      timeout: timeoutMs,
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
