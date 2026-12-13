/** The restart lifecycle: drain running agents, persist what a restart interrupts, trigger the restart, and resume afterwards. */
import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { matchesAny, sleep } from './patterns.mjs'
import { MANIFEST_VERSION, ManifestStore } from './manifest.mjs'
import { newBootId, prepareMessage, resumeMessage, messageId } from './messages.mjs'

/** A no-op logger keeps the plugin quiet unless a profile wires `console`. */
const QUIET = () => {}
/** Attempts for one Session resolve, and the pause between them: a Session another bundle is still creating settles quickly. */
const RESOLVE_TRIES = 3
const RESOLVE_BACKOFF_MS = 250
/** Spacing between resume inputs so a restart restoring many Sessions does not wake every model request at once. */
const RESUME_SPACING_MS = 150
const isoNow = () => new Date().toISOString()

/**
 * One plugin instance's restart state machine.
 *
 * `prepare()` is the pre-restart half: it injects the drain notice into running agents, waits for them to reach a turn
 * boundary, and writes a manifest naming the Sessions still busy at the deadline. `restart()` adds the trigger: a detached
 * `restartCommand`, or the launcher's `ctx.appExit`. `resumePending()` is the post-restart half: it consumes the manifest
 * of the previous process and sends one continue input to each Session the restart interrupted.
 */
export class RestartCoordinator {
  /**
   * @param {object} options
   * @param {object} options.host - live harness surface: agents, sessionController, optional sessionPersistence/appExit/spawnRestart.
   * @param {object} options.config - validated configuration from {@link resolveConfig}.
   * @param {string} options.stateDir - absolute state directory.
   * @param {() => number} [options.clock] - injectable clock.
   * @param {(message: string, detail?: unknown) => void} [options.log] - diagnostics sink.
   * @param {string} [options.bootId] - injectable per-process boot identity.
   * @param {number} [options.pid] - injectable process id.
   */
  constructor({ host, config, stateDir, clock = Date.now, log = QUIET, bootId = newBootId(), pid = process.pid }) {
    this.host = host
    this.config = config
    this.clock = clock
    this.log = log
    this.bootId = bootId
    this.pid = pid
    this.store = new ManifestStore(stateDir)
    this.startedAt = isoNow()
    this.phase = 'idle'
    this.lastRestart = null
    this.lastResume = null
    this.lastError = null
    this.drain = null
    /** Owner handles for Sessions resumed through the core agent registry (profiles without `ctx.sessionController`). */
    this.resumedHandles = []
  }

  /** Running agents, as the process-exit drain sees them. */
  running() {
    const agents = this.host.agents
    const list = agents && typeof agents.list === 'function' ? agents.list() : []
    return list.filter(agent => agent && agent.status === 'running')
  }

  /** One projection of the Sessions a restart would interrupt right now, for `status` surfaces. */
  busy() {
    return this.running().map(agent => {
      const boundary = this.host.agents?.turnBoundaryOf?.(agent.session)
      return {
        sessionId: agent.id,
        turn: boundary?.lastTurn ?? null,
        step: boundary?.lastStepBoundary?.seq ?? null,
        openTurn: boundary ? boundary.openTurnStartSeq !== null : null,
      }
    })
  }

  /** Summary of the plugin state, config, busy Sessions and the last restart/resume records. */
  status() {
    const pending = this.store.read()
    return {
      plugin: 'dsh-restart',
      pid: this.pid,
      bootId: this.bootId,
      startedAt: this.startedAt,
      phase: this.phase,
      busy: this.busy(),
      config: {
        restartCommand: this.config.restartCommand === '' ? null : 'configured',
        drainTimeoutMs: this.config.drainTimeoutMs,
        resume: this.config.resume,
        resumeExclude: this.config.resumeExclude,
        notifyExclude: this.config.notifyExclude,
        http: this.config.http,
        httpPath: this.config.httpPath,
      },
      manifest: {
        pending: pending === null ? null : { at: pending.at ?? null, source: pending.source ?? null, phase: pending.phase ?? null, sessions: (pending.sessions ?? []).length },
        last: this.store.readLast(),
      },
      lastRestart: this.lastRestart,
      lastResume: this.lastResume,
      lastError: this.lastError,
    }
  }

  /** Abort the drain currently waiting for running turns; a caller's cancel leaves the process running. */
  cancel() {
    if (this.phase !== 'draining' || this.drain === null) return false
    this.drain.abort()
    return true
  }

  /**
   * Pre-restart half: announce the restart to running agents, wait for a turn boundary, and record busy Sessions.
   * @param {object} [options]
   * @param {string} [options.source] - what asked for the restart, kept in the manifest for diagnostics.
   * @param {number} [options.timeoutMs] - override of `drainTimeoutMs` for this request.
   * @param {boolean} [options.force] - skip waiting (still records the Sessions that are busy).
   * @param {boolean} [options.persist] - write the resume manifest (false for a dry-run readiness probe).
   * @returns {Promise<object>} the drain report.
   */
  async prepare({ source = 'command', timeoutMs = this.config.drainTimeoutMs, force = false, persist = true } = {}) {
    if (this.phase !== 'idle') throw new Error(`dsh-restart: a restart request is already ${this.phase}; wait for it or send "cancel"`)
    this.phase = 'draining'
    const abort = new AbortController()
    this.drain = abort
    const startedAt = this.clock()
    const deadline = startedAt + Math.max(0, timeoutMs)
    const busyAtStart = this.running().map(agent => agent.id)
    const notified = new Set()
    let aborted = false
    try {
      for (;;) {
        const running = this.running()
        for (const agent of running) {
          if (notified.has(agent.id) || matchesAny(agent.id, this.config.notifyExclude)) continue
          notified.add(agent.id)
          try {
            agent.inject(prepareMessage({ sessionId: agent.id, bootId: this.bootId }))
          } catch (error) {
            this.lastError = `inject failed for ${agent.id}: ${String(error?.message ?? error)}`
            this.log('drain notice injection failed', { sessionId: agent.id, error: this.lastError })
          }
        }
        if (abort.signal.aborted) {
          aborted = true
          break
        }
        if (force || running.length === 0) break
        if (this.clock() >= deadline) break
        await sleep(Math.min(this.config.pollIntervalMs, Math.max(1, deadline - this.clock())), abort.signal)
      }
    } catch (error) {
      if (error?.name !== 'AbortError') throw error
      aborted = true
    } finally {
      this.drain = null
      this.phase = 'idle'
    }
    const busyAtEnd = this.running().map(agent => agent.id)
    const report = {
      source,
      startedAt: new Date(startedAt).toISOString(),
      finishedAt: isoNow(),
      drainTimeoutMs: timeoutMs,
      force,
      aborted,
      drained: busyAtEnd.length === 0,
      busyAtStart,
      busyAtEnd,
      notified: [...notified],
      notifiedExcluded: busyAtEnd.filter(id => matchesAny(id, this.config.notifyExclude)),
    }
    if (persist && !aborted) this.store.write({
      version: MANIFEST_VERSION,
      pid: this.pid,
      bootId: this.bootId,
      at: report.finishedAt,
      source,
      reason: force ? 'forced restart' : 'planned restart after drain',
      phase: 'prepared',
      sessions: busyAtEnd.map(sessionId => ({ sessionId, reason: 'running at drain deadline' })),
    })
    return report
  }

  /**
   * Full restart: prepare, then hand the restart to the configured command or the launcher's exit.
   * @param {object} [options] - as {@link prepare}, plus `source`.
   * @returns {Promise<{report: object, trigger: ('command'|'exit'|'none'), cancelled?: boolean}>} what happened.
   */
  async restart(options = {}) {
    const report = await this.prepare({ ...options, persist: true })
    if (report.aborted) return { report, trigger: 'none', cancelled: true }
    const pending = this.store.read()
    if (pending !== null) {
      pending.phase = 'restarting'
      pending.triggeredAt = isoNow()
      this.store.write(pending)
    }
    this.lastRestart = {
      at: report.finishedAt,
      source: report.source,
      drained: report.drained,
      busyAtStart: report.busyAtStart,
      busyAtEnd: report.busyAtEnd,
      force: report.force,
      trigger: this.config.restartCommand === '' ? 'exit' : 'command',
    }
    const delay = this.config.triggerDelayMs
    if (this.config.restartCommand !== '') {
      setTimeout(() => {
        try {
          this.spawnRestart(this.config.restartCommand)
          this.log('restart command started', { command: this.config.restartCommand })
        } catch (error) {
          this.lastError = `could not start restartCommand: ${String(error?.message ?? error)}`
          this.log(this.lastError)
          this.store.clear()
        }
      }, delay)
      return { report, trigger: 'command' }
    }
    if (typeof this.host.appExit === 'function') {
      // Capture the launcher function now: by the time the delay ends a concurrent teardown may have removed the service.
      const exit = this.host.appExit
      setTimeout(() => {
        try {
          exit(0)
        } catch (error) {
          this.lastError = `could not request process exit: ${String(error?.message ?? error)}`
          this.log(this.lastError)
        }
      }, delay)
      return { report, trigger: 'exit' }
    }
    this.store.clear()
    this.lastRestart = null
    throw new Error('dsh-restart: neither config.restartCommand nor ctx.appExit is available; the host was drained but not restarted')
  }

  /** Run the configured restart command detached so it survives this process exiting; overridable for tests. */
  spawnRestart(command) {
    if (typeof this.host.spawnRestart === 'function') {
      this.host.spawnRestart(command)
      return
    }
    const logPath = join(this.store.dir, 'restart-command.log')
    mkdirSync(dirname(logPath), { recursive: true, mode: 0o700 })
    const fd = openSync(logPath, 'a', 0o600)
    try {
      const child = process.platform === 'win32'
        ? spawn('cmd.exe', ['/d', '/s', '/c', command], { cwd: this.host.cwd ?? process.cwd(), env: process.env, detached: true, stdio: ['ignore', fd, fd] })
        : spawn('/bin/sh', ['-c', command], { cwd: this.host.cwd ?? process.cwd(), env: process.env, detached: true, stdio: ['ignore', fd, fd] })
      child.unref()
    } finally {
      closeSync(fd)
    }
  }

  /**
   * Post-restart half: consume the previous process's manifest and send one continue input to each interrupted Session.
   * Only Sessions the manifest named and each guard still considers interrupted are woken.
   * @returns {Promise<null|object>} the resume record, or null when there was no manifest.
   */
  async resumePending() {
    const manifest = this.store.consume()
    if (manifest === null) return null
    const skip = reason => {
      this.lastResume = { at: isoNow(), manifestAt: manifest.at ?? null, restored: [], skipped: [], failed: [], reason }
      this.log('restart manifest ignored', { reason, manifestAt: manifest.at ?? null })
      return this.lastResume
    }
    if (manifest.version !== MANIFEST_VERSION) return skip('unsupported-version')
    if (!this.config.resume) return skip('resume-disabled')
    if (manifest.pid === this.pid) return skip('same-process')
    const age = this.clock() - Date.parse(manifest.at)
    if (!Number.isFinite(age) || age < 0 || age > this.config.maxResumeAgeMs) return skip('stale')
    const restored = []
    const skipped = []
    const failed = []
    for (const entry of Array.isArray(manifest.sessions) ? manifest.sessions : []) {
      const sessionId = entry?.sessionId
      if (typeof sessionId !== 'string' || sessionId === '') continue
      if (matchesAny(sessionId, this.config.resumeExclude)) {
        skipped.push({ sessionId, reason: 'excluded' })
        continue
      }
      const id = messageId('resume', manifest.bootId ?? 'unknown', sessionId)
      const live = this.host.agents?.get?.(sessionId)
      try {
        if (live && live.status === 'running') {
          skipped.push({ sessionId, reason: 'running' })
          continue
        }
        if (live && alreadyDelivered(live, id)) {
          skipped.push({ sessionId, reason: 'delivered' })
          continue
        }
        const agent = live ?? await this.resolve(sessionId)
        if (agent === null) {
          failed.push({ sessionId, reason: 'unresolved' })
          continue
        }
        if (agent.status === 'running') {
          skipped.push({ sessionId, reason: 'running' })
          continue
        }
        if (alreadyDelivered(agent, id)) {
          skipped.push({ sessionId, reason: 'delivered' })
          continue
        }
        agent.followup(resumeMessage({ sessionId, bootId: manifest.bootId ?? 'unknown', manifest }))
        restored.push(sessionId)
        await this.flush()
      } catch (error) {
        failed.push({ sessionId, reason: String(error?.message ?? error) })
      }
      if (restored.length > 0) await sleep(RESUME_SPACING_MS)
    }
    this.lastResume = {
      at: isoNow(),
      manifestAt: manifest.at ?? null,
      source: manifest.source ?? null,
      restored,
      skipped,
      failed,
    }
    this.log('restart resume finished', { restored: restored.length, skipped: skipped.length, failed: failed.length })
    return this.lastResume
  }

  /**
   * Resolve a persisted Session into a live agent.
   *
   * Prefers the Host API's `sessionController.resolveAgent` when the profile has one (the Web app and every profile built
   * on it, such as the superagent deployment): that is exactly what opening the Session in the UI does. A profile without
   * that API domain (the sdk and headless applications) resumes through the core `agents.resume` factory instead, and the
   * returned owner handle is retained so the resumed agent lives as long as this plugin fiber.
   */
  async resolve(sessionId) {
    const existing = this.host.agents?.get?.(sessionId)
    if (existing) return existing
    let last
    const controller = this.host.sessionController
    if (controller && typeof controller.resolveAgent === 'function') {
      for (let attempt = 0; attempt < RESOLVE_TRIES; attempt += 1) {
        try {
          const result = await controller.resolveAgent(sessionId)
          if (result && result.agent) return result.agent
          last = result?.error ?? result
        } catch (error) {
          last = error
        }
        if (attempt < RESOLVE_TRIES - 1) await sleep(RESOLVE_BACKOFF_MS * (attempt + 1))
      }
    }
    const registry = this.host.agents
    if (registry && typeof registry.resume === 'function') {
      try {
        const handle = await registry.resume({ resumeSessionId: sessionId })
        this.resumedHandles.push(handle)
        return handle.agent
      } catch (error) {
        last = error
      }
    }
    this.lastError = `resolve ${sessionId} failed: ${String(last?.message ?? last?.code ?? last)}`
    this.log(this.lastError)
    return null
  }

  /** Flush Session persistence after a resume input so a second crash cannot lose it. */
  async flush() {
    const persistence = this.host.sessionPersistence
    if (persistence && typeof persistence.flush === 'function') await persistence.flush()
  }
}

/** Whether the Session log or inbox already holds the plugin message with `id` (idempotent delivery across retries). */
export function alreadyDelivered(agent, id) {
  const events = typeof agent.session?.snapshotEvents === 'function' ? agent.session.snapshotEvents() : []
  if (Array.isArray(events) && events.some(event => event?.type === 'user/message' && event?.data?.id === id)) return true
  const inbox = agent.inbox ?? {}
  const pending = [...(inbox.nextTurn ?? []), ...(inbox.nextStep ?? []), ...(inbox['next-turn'] ?? []), ...(inbox['next-step'] ?? [])]
  return pending.some(message => message?.id === id)
}
