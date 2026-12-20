/**
 * Client half of `sokonanoda-progress` — registers the right-sidebar page tab
 * "形式化证明" (Duolingo-style learning progress dashboard) plus its guide entry.
 *
 * The tab body is a same-origin iframe served by the Host
 * (`/sokonanoda-progress-view`); the page polls `/sokonanoda-progress` itself,
 * so the React half stays a thin, display-only frame with no timers of its own.
 */
window.__ModuleLoader__.load({
  id: 'sokonanoda-progress',
  factory: function (require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'dshProgressView'

    const zh = {
      progressTabTitle: '形式化证明',
      progressFrameTitle: '形式化证明 · 学习进度',
      progressPanelAria: '形式化证明学习进度面板',
      progressGuideDesc: '学习进度看板 · 连胜、XP、闯关路径与动态题库实时同步',
    }
    const en = {
      progressTabTitle: 'Formal Proof',
      progressFrameTitle: 'Formal Proof · Progress',
      progressPanelAria: 'Formal Proof progress panel',
      progressGuideDesc: 'Progress dashboard · streak, XP, unit path and live dynamic bank',
    }

    const PROGRESS_KIND = 'sokonanoda-progress'
    const PROGRESS_TYPE_ID = 'sokonanoda-progress/view'

    /* Remote (tunnel / LAN) pages reach plugin routes through the gated
     * `/remote` channel; the iframe is rooted there and every in-page URL is
     * document-relative so polling stays under the same prefix. */
    function remoteChannelPrefix() {
      try {
        const host = String(window.location.hostname || '')
        const local = host === '' || host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]'
        return local ? '' : '/remote'
      } catch {
        return ''
      }
    }
    const REMOTE_CHANNEL_PREFIX = remoteChannelPrefix()
    const PROGRESS_VIEW_SRC = REMOTE_CHANNEL_PREFIX + '/sokonanoda-progress-view' + (REMOTE_CHANNEL_PREFIX === '' ? '' : '?remote=1')

    function makeT(props) {
      const t = props !== null && props !== undefined && typeof props.t === 'function' ? props.t : null
      return function (key, fallback) {
        if (t !== null) {
          try {
            const value = t(key, fallback)
            if (value !== undefined && value !== null && String(value) !== '') return String(value)
          } catch { /* fall back below */ }
        }
        const table = props !== null && props !== undefined && props.locale === 'en' ? en : zh
        return table[key] !== undefined ? table[key] : fallback
      }
    }

    function ProgressPanel(props) {
      const t = makeT(props || {})
      return h('div', {
        className: 'dslc-progress-body',
        'data-sokonanoda-progress': 'panel',
        style: {
          display: 'flex', flexDirection: 'column', flex: '1 1 auto', width: '100%', height: '100%',
          minHeight: 0, background: 'var(--dsw-alias-bg-base,#fff)',
        },
      },
        h('iframe', {
          className: 'dslc-progress-frame',
          src: PROGRESS_VIEW_SRC,
          title: t('progressFrameTitle', '形式化证明 · 学习进度'),
          loading: 'eager',
          referrerPolicy: 'no-referrer',
          allow: '',
          'data-sokonanoda-progress': 'frame',
          style: {
            display: 'block', flex: '1 1 auto', width: '100%', height: '100%',
            minWidth: 0, minHeight: 0, border: 0, background: 'transparent',
          },
        }))
    }

    function ProgressPanelTitle(props) {
      const t = makeT(props || {})
      return h('span', { className: 'dslc-progress-chip', 'data-sokonanoda-progress': 'chip' }, t('progressTabTitle', '形式化证明'))
    }

    /** Register the page type + its guide entry + the pane body/title seats. */
    function registerProgress(ctx) {
      let tabs = null
      try { tabs = ctx.sidebarRightTabs !== undefined ? ctx.sidebarRightTabs : null } catch { tabs = null }
      if (tabs === null || tabs === undefined) {
        try { tabs = typeof ctx.get === 'function' ? ctx.get('sidebarRightTabs') : undefined } catch { tabs = null }
      }
      if (tabs === null || tabs === undefined || typeof tabs.register !== 'function') return false
      try {
        ctx.effect(function () {
          return tabs.register({
            id: PROGRESS_TYPE_ID,
            kind: PROGRESS_KIND,
            multiple: false,
            keepMounted: true,
            priority: 'extension',
            title: function () { return '形式化证明' },
            guide: [{
              id: 'progress',
              order: 24,
              title: function () { return '形式化证明' },
              description: function () { return '学习进度看板 · 连胜、XP、闯关路径与动态题库实时同步' },
            }],
          })
        }, 'sokonanoda-progress: tab type')
        ctx.effect(function () {
          return ctx.slots.inject('sidebar.right.pane.tab', function () {
            return ctx.slots.register({ name: 'sidebar.right.pane.tab', key: PROGRESS_TYPE_ID, locale: NS }, ProgressPanel)
          })
        }, 'sokonanoda-progress: panel body')
        ctx.effect(function () {
          return ctx.slots.inject('sidebar.right.pane.tab.title', function () {
            return ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: PROGRESS_TYPE_ID, locale: NS }, ProgressPanelTitle)
          })
        }, 'sokonanoda-progress: panel title')
        return true
      } catch (error) {
        try {
          if (typeof console !== 'undefined' && console.warn) console.warn('[sokonanoda-progress] register failed', error)
        } catch { /* ignore */ }
        return false
      }
    }

    function apply(ctx) {
      try {
        if (ctx.locale !== undefined && ctx.locale !== null && typeof ctx.locale.register === 'function') {
          ctx.effect(function () { return ctx.locale.register(NS, { zh: zh, en: en }) }, 'sokonanoda-progress: dictionaries')
        }
      } catch { /* locale is optional for the frame */ }
      registerProgress(ctx)
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs'],
      apply: apply,
      __test: {
        ProgressPanel: ProgressPanel,
        ProgressPanelTitle: ProgressPanelTitle,
        registerProgress: registerProgress,
        PROGRESS_KIND: PROGRESS_KIND,
        PROGRESS_TYPE_ID: PROGRESS_TYPE_ID,
        PROGRESS_VIEW_SRC: PROGRESS_VIEW_SRC,
        zh: zh,
        en: en,
        NS: NS,
      },
    }
  },
})
