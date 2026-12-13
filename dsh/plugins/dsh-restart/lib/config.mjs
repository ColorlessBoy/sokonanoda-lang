/** Configuration contract and validation for the dsh-restart plugin row. */

/** Every configuration field the row accepts, with the value applied when the key is absent. */
export const DEFAULTS = Object.freeze({
  /** Shell command run detached once the drain finishes, so it survives this process exiting; empty means "exit through ctx.appExit". */
  restartCommand: '',
  /** How long the drain may wait for running turns to reach a turn boundary before triggering the restart anyway. */
  drainTimeoutMs: 30_000,
  /** Whether the next boot resumes the Sessions a restart interrupted. */
  resume: true,
  /** Session-id globs the resume path never wakes (their owner, such as the superagent bundle, resumes them itself). */
  resumeExclude: ['worker-*', 'orchestrator-*'],
  /** Session-id globs the drain never injects the pre-restart notice into; they are still awaited. */
  notifyExclude: [],
  /** A restart manifest older than this is stale (the restart never happened) and is not resumed. */
  maxResumeAgeMs: 6 * 60 * 60 * 1000,
  /** Poll interval while waiting for running turns to reach a turn boundary. */
  pollIntervalMs: 250,
  /** Whether to serve the loopback management API on the existing Web server. */
  http: true,
  /** Whether `kill -USR2 <pid>` requests a restart (unsupported on Windows). */
  signal: true,
  /** Path prefix of the management API. */
  httpPath: '/dsh-restart',
  /** State directory; empty means `<DSH_HOME>/state/dsh-restart`. */
  stateDir: '',
  /** Extra delay between writing the restart manifest and performing the restart, so a command/HTTP result reaches the caller first. */
  triggerDelayMs: 300,
})

const NUMBER_FIELDS = ['drainTimeoutMs', 'maxResumeAgeMs', 'pollIntervalMs', 'triggerDelayMs']
const BOOLEAN_FIELDS = ['resume', 'http', 'signal']
const STRING_FIELDS = ['restartCommand', 'httpPath', 'stateDir']
const PATTERN_FIELDS = ['resumeExclude', 'notifyExclude']

/** Reject a configuration value that cannot be honored, naming the key so a profile typo fails loudly at load. */
function invalid(key, expected, value) {
  const shown = typeof value === 'string' ? JSON.stringify(value) : String(value)
  throw new Error(`dsh-restart: config.${key} must be ${expected} (got ${shown})`)
}

/** Validate and merge one row's configuration; unknown keys are rejected so a misspelled override cannot silently do nothing. */
export function resolveConfig(raw) {
  if (raw === undefined || raw === null) raw = {}
  if (typeof raw !== 'object' || Array.isArray(raw)) invalid('', 'an object', raw)
  for (const key of Object.keys(raw)) {
    if (!(key in DEFAULTS)) throw new Error(`dsh-restart: unknown config key "${key}"`)
  }
  const config = { ...DEFAULTS, ...raw }
  for (const key of NUMBER_FIELDS) {
    if (typeof config[key] !== 'number' || !Number.isFinite(config[key]) || config[key] < 0) invalid(key, 'a non-negative number', config[key])
  }
  for (const key of BOOLEAN_FIELDS) if (typeof config[key] !== 'boolean') invalid(key, 'a boolean', config[key])
  for (const key of STRING_FIELDS) if (typeof config[key] !== 'string') invalid(key, 'a string', config[key])
  for (const key of PATTERN_FIELDS) {
    if (!Array.isArray(config[key]) || config[key].some(pattern => typeof pattern !== 'string' || pattern.length === 0)) {
      invalid(key, 'an array of non-empty glob strings', config[key])
    }
  }
  if (config.httpPath !== '' && !config.httpPath.startsWith('/')) invalid('httpPath', 'a path starting with "/"', config.httpPath)
  if (config.httpPath.endsWith('/')) invalid('httpPath', 'a path without a trailing slash', config.httpPath)
  return Object.freeze({ ...config, resumeExclude: Object.freeze([...config.resumeExclude]), notifyExclude: Object.freeze([...config.notifyExclude]) })
}
