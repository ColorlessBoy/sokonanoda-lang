/**
 * dsh-restart — a standard, coordinated restart for DeepSeek Harness.
 *
 * A plain restart interrupts every in-flight turn and kills process-local background work. This plugin adds the missing
 * two halves around that restart:
 *
 *  - before it, `/restart` (or the loopback API, or SIGUSR2 with `signal: true`) injects one drain notice into every
 *    running agent, waits for the turns to reach a turn boundary, and persists a manifest of whatever is still busy;
 *  - after it, the next boot consumes that manifest and sends one continue input to each Session the restart interrupted,
 *    so unfinished work is pulled up again instead of waiting for a person to type "continue".
 *
 * Sessions owned by another bundle that resumes them itself (the dsh-superagent worker and orchestrator Sessions) are
 * excluded from the resume path by the default `resumeExclude` globs; they are still awaited by the drain.
 *
 * Runtime state never lives in the repository: the manifest sits under `$DSH_HOME/state/dsh-restart/` and the
 * restart-command log beside it.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { resolveConfig } from './lib/config.mjs'
import { RestartCoordinator } from './lib/coordinator.mjs'
import { installManagementRoutes } from './lib/http.mjs'

export const name = 'dsh-restart'
/** The core agent registry is the one hard dependency; the Session API domain, command service, Web server and launcher hooks are optional. */
export const inject = ['agents']

const USAGE = '用法：/restart （立即准备并重启）| /restart status（查看在跑会话）| /restart now（不停等，记录后立即重启）| /restart cancel（取消正在进行的准备）'

/** One-line stderr diagnostic: stdout belongs to the application protocol (SDK stdio, Web RPC), so the plugin never writes there. */
function log(message, detail) {
  let suffix = ''
  if (detail !== undefined) {
    try {
      suffix = ' ' + JSON.stringify(detail)
    } catch {
      suffix = ' ' + String(detail)
    }
  }
  process.stderr.write(`[dsh-restart] ${message}${suffix}\n`)
}

/** Resolve the Harness home the launcher booted with, falling back to the documented default. */
function resolveHome(ctx) {
  const profile = ctx.get('profileContext')
  if (profile !== null && typeof profile === 'object' && typeof profile.home === 'string' && profile.home !== '') return profile.home
  if (typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME !== '') return process.env.DSH_HOME
  return join(homedir(), '.dsh')
}

/** Human-readable drain/restart summary for the command result and logs. */
function restartText(result) {
  if (result.cancelled) return '已取消本次重启准备；进程继续运行。'
  const report = result.report ?? {}
  const waited = Math.max(0, Date.parse(report.finishedAt ?? '') - Date.parse(report.startedAt ?? ''))
  const seconds = Number.isFinite(waited) ? (waited / 1000).toFixed(1) : '?'
  const trigger = result.trigger === 'command'
    ? '已启动配置的重启命令'
    : result.trigger === 'exit'
      ? '进程将以退出码 0 退出，由外部守护重启'
      : '未触发重启'
  const parts = [
    `重启已开始：${((report.busyAtStart ?? []).length)} 个在跑会话，等待 ${seconds}s 后 ${((report.busyAtEnd ?? []).length)} 个仍未收尾。`,
    `${trigger}。`,
  ]
  if ((report.busyAtEnd ?? []).length > 0) {
    const ids = report.busyAtEnd.slice(0, 5).join('、')
    parts.push(`被中断的会话（${ids}${report.busyAtEnd.length > 5 ? ' 等' : ''}）重启后会自动续跑，除非命中 resumeExclude。`)
  }
  if ((report.notified ?? []).length > 0) parts.push(`已通知 ${report.notified.length} 个会话收尾。`)
  return parts.join('')
}

/** Render the `status` view: current state, busy Sessions, and the last restart/resume records. */
function statusText(coordinator) {
  const state = coordinator.status()
  const lines = [`dsh-restart ${state.phase === 'idle' ? '空闲' : state.phase}（boot ${state.bootId.slice(0, 8)}，pid ${state.pid}）`]
  const busy = state.busy.length === 0
    ? '当前没有在跑的会话'
    : `当前在跑 ${state.busy.length} 个会话：${state.busy.map(entry => `${entry.sessionId}${entry.turn === null ? '' : `（第 ${entry.turn} 轮）`}`).join('、')}`
  lines.push(busy)
  lines.push(`触发方式：${state.config.restartCommand === null ? 'ctx.appExit（依赖外部守护重启）' : '配置的重启命令'}；drain 上限 ${state.config.drainTimeoutMs / 1000}s；续跑：${state.config.resume ? '开' : '关'}（排除 ${state.config.resumeExclude.join(', ') || '无'}）`)
  if (state.manifest.pending !== null) lines.push(`待处理的重启清单：${state.manifest.pending.sessions} 个会话（${state.manifest.pending.at ?? '未知时间'}，${state.manifest.pending.phase ?? '未知阶段'}）`)
  if (state.lastResume !== null && Array.isArray(state.lastResume.restored)) {
    lines.push(`上次重启续跑：恢复 ${state.lastResume.restored.length} 个、跳过 ${state.lastResume.skipped.length} 个、失败 ${state.lastResume.failed.length} 个（${state.lastResume.at}）`)
  }
  if (state.lastRestart !== null) lines.push(`上次重启请求：${state.lastRestart.at}（${state.lastRestart.source}，${state.lastRestart.busyAtEnd.length} 个会话被中断）`)
  if (state.lastError !== null) lines.push(`最近错误：${state.lastError}`)
  return lines.join('\n')
}

/** `/restart` grammar: bare restarts, `status`, `now`, `cancel`, `help`. */
async function handleCommand(coordinator, invocation) {
  const input = String(invocation?.rawInput ?? '').trim().toLowerCase()
  if (input === 'status') return { kind: 'success', text: statusText(coordinator) }
  if (input === 'help' || input === '?') return { kind: 'success', text: USAGE }
  if (input === 'cancel') {
    return coordinator.cancel()
      ? { kind: 'success', text: '已取消本次重启准备；进程继续运行。' }
      : { kind: 'success', text: '当前没有进行中的重启准备。' }
  }
  try {
    if (input === '' || input === 'start') return { kind: 'success', text: restartText(await coordinator.restart({ source: 'command' })) }
    if (input === 'now' || input === 'force') return { kind: 'success', text: restartText(await coordinator.restart({ source: 'command-now', timeoutMs: 0, force: true })) }
    return { kind: 'error', text: USAGE }
  } catch (error) {
    return { kind: 'error', text: String(error?.message ?? error) }
  }
}

/** Register `/restart` when the profile composes the human-command service. */
function installCommand(ctx, coordinator) {
  ctx.inject(['commands'], child => {
    child.effect(() => {
      try {
        return child.commands.register({
          name: 'restart',
          description: '标准重启：先让在跑的会话收尾并记录，再重启 DeepSeek Harness；重启后自动续跑被中断的会话',
          input: { hint: '[status|now|cancel]' },
          handler: invocation => handleCommand(coordinator, invocation),
        })
      } catch (error) {
        log('could not register the /restart command', { error: String(error?.message ?? error) })
        return () => {}
      }
    })
  })
}

/**
 * Resume after a successful startup. `ctx.appReady` fires after the whole tree is up, so other bundles (such as
 * dsh-superagent) have already claimed the Sessions they resume themselves before this plugin looks at the manifest.
 */
function installResume(ctx, coordinator) {
  const run = () => {
    coordinator.resumePending().catch(error => log('resume after restart failed', { error: String(error?.message ?? error) }))
  }
  const ready = ctx.get('appReady')
  if (ready !== null && typeof ready === 'object' && typeof ready.onReady === 'function') {
    ctx.effect(() => ready.onReady(run))
    return
  }
  // An embedding without the launcher's readiness hook: give other bundles a moment to publish their startup work.
  ctx.effect(() => {
    const timer = setTimeout(run, 1000)
    return () => clearTimeout(timer)
  })
}

/** Serve the loopback status/prepare/restart API on the profile's Web server, when there is one. */
function installHttp(ctx, coordinator, config) {
  ctx.inject(['webServer'], child => {
    child.effect(() => installManagementRoutes({ webServer: child.webServer, coordinator, config, log }))
  })
}

/** Let a supervising script ask for a restart with `kill -USR2 <pid>` instead of parsing the HTTP API. */
function installSignal(ctx, coordinator, config) {
  if (!config.signal || process.platform === 'win32') return
  ctx.effect(() => {
    const onSignal = () => {
      if (coordinator.phase !== 'idle') {
        log('ignoring SIGUSR2: another restart request is in progress')
        return
      }
      coordinator.restart({ source: 'signal' })
        .then(result => log('restart requested by SIGUSR2', { trigger: result.trigger, busy: (result.report?.busyAtEnd ?? []).length }))
        .catch(error => log('SIGUSR2 restart failed', { error: String(error?.message ?? error) }))
    }
    process.on('SIGUSR2', onSignal)
    return () => process.off('SIGUSR2', onSignal)
  })
}

/**
 * Mount the plugin.
 * @param {object} ctx - the Cordis context of the plugin row.
 * @param {object} [rawConfig] - the row's `config` object, validated by {@link resolveConfig}.
 */
export function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)
  const home = resolveHome(ctx)
  const stateDir = config.stateDir === '' ? join(home, 'state', 'dsh-restart') : config.stateDir
  const host = {
    agents: ctx.get('agents'),
    sessionController: ctx.get('sessionController'),
    get sessionPersistence() {
      return ctx.get('sessionPersistence')
    },
    get appExit() {
      const exit = ctx.get('appExit')
      return typeof exit === 'function' ? exit : undefined
    },
    cwd: process.cwd(),
  }
  const coordinator = new RestartCoordinator({ host, config, stateDir, log })
  installResume(ctx, coordinator)
  installCommand(ctx, coordinator)
  installHttp(ctx, coordinator, config)
  installSignal(ctx, coordinator, config)
  return coordinator
}

/** Internals exposed for the plain-Node test harness (no DSH imports there). */
export const __test = { handleCommand, restartText, statusText, resolveHome, USAGE }
