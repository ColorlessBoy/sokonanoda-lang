/**
 * dsh-update-notice — Client half.
 *
 * A page boots against one plugin graph (`window.__DSH_BOOT__.rev`). DSH's HMR
 * replaces same-release plugin modules automatically; a *different* graph
 * revision (new plugin row, failed HMR delivery, a stale page shell behind a
 * tunnel) leaves the page on old code. This bundle only adds a quiet way out:
 *
 * - read the page graph revision from `ctx.modules.manifest.rev`;
 * - re-read the Host's current boot graph from the page HTML while visible;
 * - when the two differ, show a small notice in `conversation.composer.dock`;
 * - optionally reload, but only when the composer is empty, the page is
 *   visible, the notice was not dismissed, and no reload happened recently.
 *
 * The probe never fabricates: an unreadable Host revision means no notice.
 */
window.__ModuleLoader__.load({
  id: 'dsh-update-notice',
  factory(require) {
    'use strict'

    const React = require('react')
    const h = React.createElement

    const PROBE_INTERVAL_MS = 30000
    const AUTO_RELOAD_DELAY_MS = 3000
    const RELOAD_COOLDOWN_MS = 60000
    const RELOAD_KEY = 'dsh-update-notice:last-reload'
    const DISMISS_PREFIX = 'dsh-update-notice:dismissed:'

    function text(key) {
      let zh = true
      try {
        zh = String(document.documentElement.lang || 'zh').toLowerCase().indexOf('zh') === 0
      } catch { /* keep the Chinese default */ }
      const dictionary = {
        notice: zh ? '有新版本，刷新以加载' : 'A new version is ready',
        reload: zh ? '刷新' : 'Reload',
        dismiss: zh ? '稍后' : 'Later',
        auto: zh ? '页面空闲时会自动刷新' : 'Reloads automatically when idle',
        release: zh ? '服务端版本已更新，需要刷新页面' : 'The server release changed; reload to continue',
      }
      return dictionary[key] || key
    }

    /** Read the Host graph revision out of one rendered app HTML document. */
    function parseBootRev(html) {
      if (typeof html !== 'string' || html === '') return ''
      const match = /__DSH_BOOT__"\]\s*=\s*\{\s*"rev":"([0-9a-fA-F]+)"/.exec(html)
      return match === null ? '' : match[1]
    }

    /** Pure auto-reload gate: tests pin every branch here. */
    function decideReload(input) {
      const state = input !== null && typeof input === 'object' ? input : {}
      if (state.stale !== true) return 'none'
      if (state.autoReload !== true) return 'notice'
      if (state.visible !== true) return 'notice'
      if (state.draft === true) return 'notice'
      if (state.dismissed !== '') return 'notice'
      const now = Number(state.now) || 0
      const last = Number(state.lastReloadAt) || 0
      if (now - last < RELOAD_COOLDOWN_MS) return 'notice'
      return 'reload'
    }

    function readStorage(key, fallback) {
      try {
        const value = window.sessionStorage.getItem(key)
        return value === null ? fallback : value
      } catch {
        return fallback
      }
    }

    function writeStorage(key, value) {
      try { window.sessionStorage.setItem(key, value) } catch { /* storage is optional */ }
    }

    /** True while the composer holds unsent text. */
    function composerHasDraft() {
      try {
        const areas = document.querySelectorAll('textarea, [contenteditable="true"]')
        for (const area of areas) {
          const value = typeof area.value === 'string' ? area.value : String(area.textContent || '')
          if (value.trim() !== '') return true
        }
        return false
      } catch {
        return true
      }
    }

    function pageRevision(modules) {
      try {
        const rev = modules !== null && modules !== undefined && modules.manifest !== null && modules.manifest !== undefined
          ? String(modules.manifest.rev || '')
          : ''
        return rev
      } catch {
        return ''
      }
    }

    function bootRevision() {
      try {
        const boot = window.__DSH_BOOT__
        return boot !== null && typeof boot === 'object' ? String(boot.rev || '') : ''
      } catch {
        return ''
      }
    }

    /** Fetch the Host's current app HTML and read its graph revision. */
    async function probeHostRevision() {
      try {
        const url = new URL(window.location.href)
        url.searchParams.set('__dsh_graph_probe', String(Date.now()))
        const response = await window.fetch(url.toString(), {
          cache: 'no-store',
          credentials: 'same-origin',
          headers: { accept: 'text/html' },
        })
        if (response === null || response === undefined || response.ok !== true || typeof response.text !== 'function') return ''
        return parseBootRev(await response.text())
      } catch {
        return ''
      }
    }

    function reloadPage() {
      try {
        writeStorage(RELOAD_KEY, String(Date.now()))
        window.location.reload()
      } catch { /* the notice stays available */ }
    }

    /** The dock control: notice, reload button, dismiss. */
    function UpdateNotice(props) {
      const modules = props !== null && typeof props === 'object' ? props.modules : undefined
      const autoReload = props !== null && typeof props === 'object' && props.autoReload === false ? false : true
      const [stale, setStale] = React.useState('')
      const [releaseChanged, setReleaseChanged] = React.useState(false)
      const pageRevRef = React.useRef('')
      const dismissedRef = React.useRef('')

      React.useEffect(() => {
        const pageRev = pageRevision(modules) || bootRevision()
        pageRevRef.current = pageRev
        dismissedRef.current = readStorage(DISMISS_PREFIX + pageRev, '')
        let disposed = false
        let timer = null
        const check = () => {
          if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return Promise.resolve()
          return probeHostRevision().then((hostRev) => {
            if (disposed) return
            if (hostRev !== '' && pageRev !== '' && hostRev !== pageRev) setStale(hostRev)
          })
        }
        const gate = modules !== null && modules !== undefined && modules.entries !== null && modules.entries !== undefined
          ? modules.entries.releaseChange
          : undefined
        let unsubscribe = null
        if (gate !== null && gate !== undefined && typeof gate.subscribe === 'function') {
          try {
            unsubscribe = gate.subscribe((snapshot) => {
              if (snapshot !== null && snapshot !== undefined) setReleaseChanged(true)
            })
          } catch { /* no release gate: graph probe still works */ }
        }
        const onVisible = () => { void check() }
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onVisible)
        }
        void check()
        timer = window.setInterval(check, PROBE_INTERVAL_MS)
        return () => {
          disposed = true
          if (timer !== null) window.clearInterval(timer)
          if (typeof unsubscribe === 'function') unsubscribe()
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onVisible)
          }
        }
      }, [modules])

      const staleNow = stale !== '' || releaseChanged
      React.useEffect(() => {
        if (staleNow !== true) return
        const action = decideReload({
          stale: true,
          autoReload,
          visible: typeof document !== 'undefined' && document.visibilityState === 'visible',
          draft: composerHasDraft(),
          dismissed: dismissedRef.current,
          now: Date.now(),
          lastReloadAt: Number(readStorage(RELOAD_KEY, '0')) || 0,
        })
        if (action !== 'reload') return
        const timer = window.setTimeout(reloadPage, AUTO_RELOAD_DELAY_MS)
        return () => window.clearTimeout(timer)
      }, [staleNow, autoReload, stale, releaseChanged])

      if (staleNow !== true) return null
      const style = {
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        margin: '6px 12px 0',
        padding: '7px 10px',
        borderRadius: '10px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.35))',
        background: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,.10))',
        color: 'var(--dsw-alias-label-primary, #1b1b1b)',
        font: '12.5px/1.45 system-ui, -apple-system, "PingFang SC", sans-serif',
      }
      const button = {
        appearance: 'none',
        border: '1px solid var(--dsw-alias-border-l3, rgba(127,127,127,.45))',
        borderRadius: '8px',
        background: 'transparent',
        color: 'inherit',
        font: 'inherit',
        padding: '3px 10px',
        cursor: 'pointer',
      }
      const message = releaseChanged ? text('release') : text('notice')
      return h('div', { className: 'dsh-update-notice', role: 'status', style },
        h('span', { className: 'dsh-update-notice-text', style: { flex: '1 1 auto', minWidth: 0 } },
          message,
          autoReload === true ? h('span', { style: { opacity: 0.7 } }, ' · ' + text('auto')) : null),
        h('button', { type: 'button', style: button, onClick: reloadPage }, text('reload')),
        h('button', {
          type: 'button',
          style: Object.assign({}, button, { opacity: 0.75 }),
          onClick: () => {
            dismissedRef.current = '1'
            writeStorage(DISMISS_PREFIX + pageRevRef.current, '1')
            setStale('')
            setReleaseChanged(false)
          },
        }, text('dismiss')))
    }

    function apply(ctx) {
      ctx.effect(() => ctx.slots.inject('conversation.composer.dock', () => {
        return ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'dsh-update-notice',
          order: 90,
        }, () => {
          let modules
          try {
            modules = typeof ctx.get === 'function' ? ctx.get('modules') : undefined
          } catch {
            modules = undefined
          }
          return h(UpdateNotice, { modules })
        })
      }), 'dsh-update-notice: composer dock')
    }

    return {
      inject: ['slots'],
      apply,
      __test: {
        UpdateNotice,
        parseBootRev,
        decideReload,
        composerHasDraft,
        pageRevision,
        bootRevision,
        probeHostRevision,
        reloadPage,
        PROBE_INTERVAL_MS,
        RELOAD_COOLDOWN_MS,
        RELOAD_KEY,
        DISMISS_PREFIX,
      },
    }
  },
})
