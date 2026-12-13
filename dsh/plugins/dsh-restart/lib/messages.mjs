/** Message construction for the two moments dsh-restart writes into a Session: the pre-restart drain notice and the post-restart resume input. */
import { randomUUID } from 'node:crypto'

/** The merge-extensible message-source kind this plugin declares for the content it injects. */
export const MESSAGE_SOURCE_KIND = 'dsh-restart'
/** One-line account bound for the durable `notice` form (`CONTEXT_SUMMARY_MAX_CHARS` is 120). */
const SUMMARY_MAX_CHARS = 120

/** Freeze one detached value in place, recursively, mirroring the harness's own message immutability rule. */
export function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value
  for (const entry of Object.values(value)) deepFreeze(entry)
  return Object.freeze(value)
}

/** A Schema-free `freezeMessage`: a detached, deeply frozen message the Session may retain. */
export function freezeMessage(message) {
  return deepFreeze(structuredClone(message))
}

/** Truncate a durable one-line notice summary the way the harness bounds it. */
export function boundSummary(text) {
  return text.length <= SUMMARY_MAX_CHARS ? text : `${text.slice(0, SUMMARY_MAX_CHARS - 1)}…`
}

/** A stable identity for one plugin message: equal inputs deliver at most once across retries. */
export function messageId(phase, bootId, sessionId) {
  return `dsh-restart:${phase}:${bootId.slice(0, 8)}:${sessionId}`
}

/** Context the model sees at its next step while a planned restart is draining. */
export const PREPARE_TEXT = 'The dsh-restart plugin reports a planned DeepSeek Harness host restart. Finish the current step and leave durable state: '
  + 'commit or save what is needed now. Do not start new long-running commands or external operations that a restart would cut off. If this '
  + 'turn does not finish before the drain window closes, it is interrupted and resumes automatically after the restart.'

/** Input the plugin delivers to a Session whose turn a restart interrupted. */
export function resumeText(manifest) {
  const when = typeof manifest.at === 'string' ? ` at ${manifest.at}` : ''
  const reason = typeof manifest.reason === 'string' && manifest.reason ? ` (${manifest.reason})` : ''
  return `The DeepSeek Harness host restarted${when}${reason} and the previous turn was interrupted before it finished. Continue the work from `
    + 'where it stopped: first check the current files, git state and any external system (pull request, CI, deployment) for what already '
    + 'happened; do not repeat operations that completed; then finish the remaining work and report your status as usual. A '
    + 'restart-pending notice from before the restart, if it is still in context, is obsolete.'
}

/** Build the drain notice injected into a running Session. */
export function prepareMessage({ sessionId, bootId }) {
  return freezeMessage({
    id: messageId('prepare', bootId, sessionId),
    role: 'user',
    content: [{ type: 'text', text: PREPARE_TEXT }],
    source: { kind: MESSAGE_SOURCE_KIND, form: 'notice', summary: boundSummary('Host restart pending: finish the current step') },
  })
}

/** Build the resume input delivered after a restart. */
export function resumeMessage({ sessionId, bootId, manifest }) {
  return freezeMessage({
    id: messageId('resume', bootId, sessionId),
    role: 'user',
    content: [{ type: 'text', text: resumeText(manifest) }],
    source: { kind: MESSAGE_SOURCE_KIND, form: 'notice', summary: boundSummary('Host restarted: resume the interrupted turn') },
  })
}

/** A random per-process boot identity, so a plugin reload in one process never looks like the next boot. */
export const newBootId = () => randomUUID()
