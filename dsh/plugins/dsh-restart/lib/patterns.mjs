/** Session-id pattern matching and small time helpers shared by the drain and resume paths. */

/** Convert one operator pattern such as `worker-*` into an anchored regular expression; `*` matches any run of characters. */
export function patternToRegExp(pattern) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[\\s\\S]*')
  return new RegExp('^' + escaped + '$')
}

/** Whether a session id matches any of the configured patterns (an empty list matches nothing). */
export function matchesAny(sessionId, patterns) {
  if (!Array.isArray(patterns) || patterns.length === 0) return false
  return patterns.some(pattern => patternToRegExp(pattern).test(sessionId))
}

/** Resolve after `ms` milliseconds, or reject with an AbortError when `signal` aborts first. */
export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError())
    const timer = setTimeout(() => {
      cleanup()
      resolve()
    }, Math.max(0, ms))
    const onAbort = () => {
      cleanup()
      reject(abortError())
    }
    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** A DOMException-shaped AbortError without importing the harness's error types. */
export function abortError() {
  const error = new Error('The operation was aborted')
  error.name = 'AbortError'
  return error
}

/** ISO timestamp helper kept in one place so tests can substitute a clock. */
export const isoNow = () => new Date().toISOString()
