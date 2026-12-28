/**
 * Client half of `sokonanoda-dsh` — display-only cards and Lean highlighting.
 *
 * It registers three `conversation.chat.markdown.fence` layers:
 *   - `learn-card`: a fenced `{kind,payload}` JSON block becomes a real card
 *     (this is what the Host fast path emits) — the underlying Markdown text is
 *     left exactly as the model wrote it; only the rendering changes;
 *   - `lean` / `sokonanoda`: highlighted Lean code.
 *
 * Cards are display-first: the learner can still answer by typing in the
 * composer. Question cards additionally make their option rows clickable — a
 * click sends the option's letter as an ordinary user message (same composer
 * submission as typing), so the character stream stays the single source of
 * truth. Knowledge / lesson / progress cards have no interaction.
 *
 *   question   stem (bold) → optional plain-words line → A–D option rows
 *   knowledge  title → one-line summary → definition block → ≤2 points → source
 *   lesson     title → goal → knowledge points → intuition
 *
 * Option rows are the only boxes: a 2-column grid (`26px` letter badge + `1fr`
 * text), 6px apart, 48px minimum height, top-aligned so a two-line option keeps
 * its badge aligned with the first line.
 *
 * Content source (real DSH shapes, verified against
 * `@deepseek-ai/dsh-client-ui-conversation` contract/records.d.ts and
 * `@deepseek-ai/dsh-client-ui-tool`): the settled owner supplies
 * `{phase, block, toolName, callId, t, ...}` where `block` is a
 * `ToolResultNode` with `block.call.argsRaw` (the tool-call arguments, exactly
 * `{kind, payload}`), `block.content` (the rendered result text) and no
 * `output` field. The view reads `block.call.argsRaw` first, then
 * `block.argsRaw` (start phase), then defensively JSON in `block.output` /
 * `block.content` for a window-truncated call.
 */
window.__ModuleLoader__.load({
  id: 'sokonanoda-dsh',
  factory(require) {
    'use strict'
    const React = require('react')
    const h = React.createElement

    /* Closed-loop diagnostic: tell the local Host that this client half actually
     * loaded and how far its fence registration got. Anonymous local route,
     * append-only log under the plugin data dir; never carries card content. */
    function report(stage, extra) {
      try {
        if (typeof fetch !== 'function') return
        const suffix = extra === undefined ? '' : '&' + extra
        fetch('/sokonanoda-client-report?stage=' + encodeURIComponent(stage) + suffix, { cache: 'no-store' })
          .catch(() => {})
      } catch (error) { /* diagnostics never break the UI */ }
    }

    /** Keep one bad card payload from taking down the Chat view; report the real error. */
    const FenceBoundary = typeof React.Component === 'function'
      ? class FenceBoundary extends React.Component {
        constructor(props) {
          super(props)
          this.state = { failed: false }
        }

        static getDerivedStateFromError() {
          return { failed: true }
        }

        componentDidCatch(error) {
          report('render-error', 'message=' + encodeURIComponent(String(error && error.message ? error.message : error).slice(0, 200)))
        }

        render() {
          return this.state.failed === true ? this.props.fallback : this.props.children
        }
      }
      : null

    let sidebarRight = null
    /* The owning Cordis context, kept so a source link can resolve the Sidebar
     * service even when the card was clicked before its late injection ran. */
    let hostCtx = null
    let sourcePreviewReady = false
    const SOURCE_PREVIEW_ID = 'sokonanoda-dsh/source'

    /* C9.7 exercise panel: a page-type tab in the right sidebar. The card deep
     * link opens the kind; the body reads the exercise id from navigation
     * params, and every Run goes through the Host's C9.4 grading bridge. */
    const PANEL_KIND = 'sokonanoda-exercise'
    const PANEL_TYPE_ID = 'sokonanoda-dsh/exercise-panel'
    const PANEL_FETCH_TIMEOUT_MS = 90_000

    /* Class notes: the right-sidebar page tab below is legacy (kept in code,
     * not registered: #268/#279 removed every right-sidebar panel from this
     * plugin). Since #160 the notes page is a full-page main-area panel plus a
     * left-sidebar entry — `ClassNotesMainPanel` / `registerClassNotesMain`. */
    const NOTES_KIND = 'sokonanoda-notes'
    const NOTES_TYPE_ID = 'sokonanoda-dsh/class-notes'
    /* Main-area panel key (also the `sidebar.panellist` entry id). */
    const NOTES_PANEL_ID = 'sokonanoda-notes'
    /* Remote (tunnel / LAN) pages reach plugin routes through the gated
     * `/remote` channel; the notes iframe must be rooted there or the Host
     * route answers 401. Inside the frame every URL is document-relative, so
     * it stays under the same prefix. */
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
    const NOTES_VIEW_SRC = REMOTE_CHANNEL_PREFIX + '/sokonanoda-notes-view' + (REMOTE_CHANNEL_PREFIX === '' ? '' : '?remote=1')
    const NOTES_VIEW_FULL_SRC = REMOTE_CHANNEL_PREFIX + '/sokonanoda-notes-view?layout=full' + (REMOTE_CHANNEL_PREFIX === '' ? '' : '&remote=1')
    const NOTES_META_SRC = REMOTE_CHANNEL_PREFIX + '/sokonanoda-notes?meta=1'
    const NOTES_SYNC_MS = 1500
    let notesWatcher = null
    let notesAutoOpenDone = false

    const NS = 'dshLearnCard'
    const KINDS = ['question', 'knowledge', 'lesson', 'progress', 'code', 'proof', 'goal']
    const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']
    /* 知识卡默认精简（#343）：`definition.code` 超过 10 行折进 `<details>`；
     * `sections[]` 默认只显示前 2 段，其余折进第二个 `<details>`。折叠只是
     * 默认收起——原内容仍在 DOM、顺序不变（原生 details 可点可键盘展开）。 */
    const KNOWLEDGE_CODE_COLLAPSE_LINES = 10
    const KNOWLEDGE_SECTION_PREVIEW = 2

    /* --------------------------------------------------------------- styles */

    /**
     * Content-only CSS. No rule paints an outer card: `.dslc-card` is a plain
     * flex column so the transcript surface stays visible. All colors use
     * `--dsw-alias-*` theme tokens with light-theme fallbacks. Font sizes are
     * explicit so the card does not drift with inherited chat typography.
     */
    const CARD_CSS = [
      '.dslc-card{display:flex;flex-direction:column;gap:10px;width:100%;max-width:100%;min-width:0;box-sizing:border-box;padding:0;border:0;background:transparent;border-radius:0;color:var(--dsw-alias-label-primary,#15171a);font-size:15px;line-height:1.55;overflow-wrap:anywhere;word-break:break-word}',
      '.dslc-stem{margin:0;font-size:15px;line-height:1.55;font-weight:600;overflow-wrap:anywhere}',
      '.dslc-plain{margin:0;font-size:13px;line-height:1.55;color:var(--dsw-alias-label-secondary,#4b5563);overflow-wrap:anywhere}',
      /* Card id line: engine question id / knowledge card id, first line of the card. */
      '.dslc-code-line{margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.45;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280));overflow-wrap:anywhere}',
      /* 题号 chip（#297/#315）：沿用 `.dslc-code-line` 的字体，做成 22px 高的可点 chip；
       * padding 7 + margin-left -7 让题号文字左缘与下一行路径行文字左缘对齐（hover 底色探进卡内边距 7px）。
       * hover 底色走局部变量：inline style 的 background 优先级高于 CSS 规则，变量才能让 hover 真正生效。 */
      '.dslc-code-tag{display:inline-flex;align-items:center;height:22px;box-sizing:border-box;align-self:center;padding:0 7px;margin-left:-7px;border-radius:6px;line-height:1;color:var(--dsw-alias-label-secondary,#4b5563);cursor:pointer;background:var(--dslc-code-tag-bg,transparent);border:0;text-align:left}',
      '.dslc-code-tag:hover{--dslc-code-tag-bg:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.10))}',
      '.dslc-code-tag:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#0b57d0);outline-offset:2px}',
      /* #315/#351：选择题卡头两行——第一行题号 chip + 右端动作组 [给点提示][转证明]
       * （两枚同款幽灵 pill、同高 22px 同中心线），第二行路径行紧贴其下 2px。 */
      '.dslc-question-header{display:flex;flex-direction:column;gap:2px;min-width:0}',
      '.dslc-question-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 8px;min-width:0;min-height:24px}',
      '.dslc-question-actions{display:inline-flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:6px;margin-left:auto;min-width:0}',
      '.dslc-to-proof{display:inline-flex;align-items:center;justify-content:center;height:22px;box-sizing:border-box;align-self:center;padding:0 10px;border:1px solid var(--dslc-to-proof-border,var(--dsw-alias-border-l2,#d5d8dd));border-radius:999px;background:var(--dslc-to-proof-bg,transparent);color:var(--dsw-alias-label-secondary,#4b5563);font:inherit;font-size:11.5px;line-height:1;letter-spacing:.02em;white-space:nowrap;cursor:pointer}',
      '.dslc-to-proof:hover{--dslc-to-proof-bg:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.10));--dslc-to-proof-border:var(--dsw-alias-border-l3,rgba(127,127,127,.38))}',
      '.dslc-to-proof:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#0b57d0);outline-offset:2px}',
      '.dslc-path-line{margin:0;font-size:11.5px;line-height:1.45;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280));font-variant-numeric:tabular-nums}',
      '.dslc-code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.92em;padding:1px 4px;border-radius:5px;background:var(--dsw-alias-markdown-code-block,#f2f3f5);overflow-wrap:anywhere}',
      '.dslc-bold{font-weight:700}',
      '.dslc-options{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none;min-width:0}',
      '.dslc-opt{display:grid;grid-template-columns:26px minmax(0,1fr);align-items:start;column-gap:10px;width:100%;max-width:100%;min-width:0;min-height:48px;box-sizing:border-box;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);border-radius:10px;background:var(--dsw-alias-bg-layer-2,#f7f8fa);color:inherit;overflow-wrap:anywhere}',
      '.dslc-opt-correct{border:1px solid var(--dsw-alias-state-success-primary,#0f7b4a);background:rgba(15,123,74,.10)}',
      '.dslc-review{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border-radius:8px;background:rgba(127,127,127,.06)}',
      '.dslc-review-note{margin:0;font-size:12.5px;font-weight:600;color:var(--dsw-alias-state-success-primary,#0f7b4a)}',
      '.dslc-letter{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);border-radius:50%;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-secondary,#4b5563);font-size:12.5px;font-weight:700;line-height:1}',
      '.dslc-opttext{min-width:0;font-size:14px;line-height:1.5;overflow-wrap:anywhere;word-break:break-word}',
      '.dslc-heading{margin:0;font-size:15px;line-height:1.5;font-weight:700;overflow-wrap:anywhere}',
      '.dslc-summary{margin:0;min-width:0;max-width:100%;font-size:13.5px;line-height:1.6;overflow-wrap:anywhere;word-break:break-word}',
      '.dslc-def{margin:0;max-width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;background:var(--dsw-alias-markdown-code-block,#f2f3f5);color:var(--dsw-alias-label-primary,#15171a);font:12.5px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow-x:auto;overflow-wrap:anywhere}',
      /* #343：知识卡默认精简——长定义与后续段落折进原生 <details>。 */
      '.dslc-def-details{margin:0;min-width:0;max-width:100%}',
      '.dslc-def-details>summary{cursor:pointer;margin:0 0 6px;font-size:12px;font-weight:600;line-height:1.5;color:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dslc-more-details{margin:0;min-width:0;max-width:100%;display:flex;flex-direction:column;gap:6px}',
      '.dslc-more-details>summary{cursor:pointer;font-size:12px;font-weight:600;line-height:1.5;color:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dslc-section{display:flex;flex-direction:column;gap:4px;min-width:0;max-width:100%}',
      '.dslc-section>*{min-width:0;max-width:100%}',
      '.dslc-sheading{margin:0;font-size:12px;font-weight:700;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))}',
      '.dslc-ptext{margin:0;min-width:0;max-width:100%;font-size:13.5px;line-height:1.6;overflow-wrap:anywhere;word-break:break-word}',
      '.dslc-slist{margin:0;padding-left:18px;font-size:13.5px;line-height:1.6;min-width:0}',
      '.dslc-slist li{overflow-wrap:anywhere;margin:0 0 2px}',
      '.dslc-table{width:100%;max-width:100%;box-sizing:border-box;border-collapse:collapse;border-spacing:0;font-size:12.5px;line-height:1.5;overflow-wrap:anywhere;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);border-radius:8px}',
      '.dslc-table th{text-align:left;vertical-align:top;padding:6px 8px;font-weight:600;background:rgba(127,127,127,.08);border-bottom:1px solid var(--dsw-alias-border-l1,#e6e8ec);overflow-wrap:anywhere}',
      '.dslc-table td{vertical-align:top;padding:6px 8px;border-top:1px solid rgba(127,127,127,.16);overflow-wrap:anywhere}',
      '.dslc-source{margin:0;font-size:11.5px;line-height:1.45;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280));overflow-wrap:anywhere}',
      /* #316：知识卡可选演示块（inline SVG，无 emoji / 无外链图）。 */
      '.dslc-demo{margin:0;display:flex;flex-direction:column;gap:6px;min-width:0;max-width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);border-radius:10px;background:var(--dsw-alias-bg-layer-2,#f7f8fa)}',
      '.dslc-demo-svg{display:block;width:100%;height:auto;max-width:100%;overflow:visible}',
      '.dslc-demo-title{font-size:13px;font-weight:700;fill:var(--dsw-alias-label-primary,#15171a)}',
      '.dslc-demo-axis{stroke:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280));stroke-width:1.5}',
      '.dslc-demo-axis-label{font-size:11px;fill:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dslc-demo-arrow-head{fill:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dslc-demo-node{stroke-width:1.5}',
      '.dslc-demo-node-member{fill:var(--dslc-demo-member-bg,#e8f0fe);stroke:var(--dsw-alias-state-business-primary,#0b57d0)}',
      '.dslc-demo-node-sup{fill:var(--dslc-demo-sup-bg,#e6f5ec);stroke:var(--dsw-alias-state-success-primary,#0f7b4a);stroke-width:2}',
      '.dslc-demo-node-upper{fill:var(--dslc-demo-upper-bg,#fff4e5);stroke:var(--dsw-alias-state-warn-primary,#9a5b00)}',
      '.dslc-demo-node-lower{fill:var(--dslc-demo-lower-bg,#f3e8ff);stroke:var(--dsw-alias-state-business-primary,#6b21a8)}',
      '.dslc-demo-node-target{fill:var(--dslc-demo-target-bg,#e6f5ec);stroke:var(--dsw-alias-state-success-primary,#0f7b4a);stroke-width:2}',
      '.dslc-demo-node-label{font-size:11.5px;fill:var(--dsw-alias-label-primary,#15171a)}',
      '.dslc-demo-edge{stroke:var(--dsw-alias-label-secondary,#4b5563);stroke-width:1.25}',
      '.dslc-demo-edge-label{font-size:10.5px;fill:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dslc-demo-goal{font-size:11px;fill:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dslc-demo-caption{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dslc-link{color:var(--dsw-alias-link,var(--dsw-alias-brand-primary,#0b6bcb));text-decoration:underline;overflow-wrap:anywhere}',
      '.dslc-placeholder{margin:0;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-secondary,#6b7280);overflow-wrap:anywhere}',
      /* Fence cards: the surface lives here (the inner .dslc-card stays chrome-free). */
      '.dslc-fence{position:relative;display:flex;flex-direction:column;gap:10px;width:100%;max-width:100%;min-width:0;box-sizing:border-box;padding:14px 16px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);border-radius:14px;background:var(--dsw-alias-bg-layer-2,#f7f8fa);color:var(--dsw-alias-label-primary,#15171a);overflow-wrap:anywhere}',
      /* Highlighted Lean code blocks. */
      '.dslc-lean-wrap{width:100%;max-width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);border-radius:12px;background:var(--dsw-alias-markdown-code-block,#f2f3f5);overflow:hidden}',
      '.dslc-lean{margin:0;padding:10px 12px;overflow-x:auto;font:12.5px/1.7 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre;color:var(--dsw-alias-label-primary,#15171a)}',
      '.dslc-hl-kw{color:var(--dsw-alias-state-business-primary,#0b57d0);font-weight:600}',
      '.dslc-hl-tactic{color:var(--dsw-alias-state-warn-primary,#9a5b00)}',
      '.dslc-hl-type{color:var(--dsw-alias-label-primary,#15171a);font-weight:600}',
      '.dslc-hl-str{color:var(--dsw-alias-state-success-primary,#0f7b4a)}',
      '.dslc-hl-com{color:var(--dsw-alias-label-tertiary,#6b7280);font-style:italic}',
      '.dslc-hl-num{color:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dslc-hl-op{color:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dslc-progress-head{display:flex;flex-direction:column;gap:4px}',
      '.dslc-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}',
      '.dslc-map{margin:0;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary,#4b5563);overflow-wrap:anywhere}',
      '.dslc-stat{display:flex;flex-direction:column;align-items:center;gap:2px;padding:8px 4px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);border-radius:10px;background:var(--dsw-alias-bg-base,rgba(127,127,127,0.06));min-width:0}',
      '.dslc-stat-value{font-size:17px;font-weight:700;line-height:1.1}',
      '.dslc-stat-label{font-size:10.5px;color:var(--dsw-alias-label-secondary,#4b5563);white-space:nowrap}',
      '.dslc-chapters{display:flex;flex-direction:column;gap:6px}',
      '.dslc-chapter{display:grid;grid-template-columns:minmax(0,1fr) 72px 36px;align-items:center;column-gap:8px;font-size:12px}',
      '.dslc-chapter-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
      '.dslc-bar{display:block;height:6px;border-radius:999px;background:rgba(127,127,127,0.18);overflow:hidden}',
      '.dslc-bar-fill{display:block;height:100%;border-radius:999px;background:var(--dsw-alias-state-business-primary,#0b57d0)}',
      '.dslc-chapter-pct{text-align:right;font-size:11px;color:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dslc-heat{display:flex;flex-direction:column;gap:5px}',
      '.dslc-heat-row{display:grid;grid-template-columns:minmax(72px,0.9fr) minmax(0,1.6fr);gap:8px;align-items:center}',
      '.dslc-heat-name{font-size:11px;color:var(--dsw-alias-label-secondary,#4b5563);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dslc-heat-cells{display:flex;flex-wrap:wrap;gap:3px}',
      '.dslc-cell{display:inline-block;width:14px;height:14px;border-radius:4px;background:rgba(127,127,127,0.16)}',
      '.dslc-cell[data-level="1"]{background:#f3c76b}',
      '.dslc-cell[data-level="2"]{background:#8fb8f0}',
      '.dslc-cell[data-level="3"]{background:#4f83d6}',
      '.dslc-cell[data-level="4"]{background:#0f7b4a}',
      '.dslc-legend{display:flex;flex-wrap:wrap;gap:8px;font-size:10px;color:var(--dsw-alias-label-secondary,#6b7280);margin:0}',
      '.dslc-hotspots{display:flex;flex-direction:column;gap:5px}',
      '.dslc-hot{display:grid;grid-template-columns:minmax(0,1fr) auto 64px;gap:8px;align-items:center;font-size:12px}',
      '.dslc-hot-name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dslc-hot-reason{font-size:10px;color:var(--dsw-alias-state-warn-primary,#9a5b00);background:rgba(154,91,0,0.10);padding:1px 6px;border-radius:999px;white-space:nowrap}',
      '.dslc-recent{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
      '.dslc-dots{display:inline-flex;gap:3px;flex-wrap:wrap}',
      '.dslc-dot{display:inline-block;width:10px;height:10px;border-radius:50%}',
      '.dslc-dot[data-correct="1"]{background:#0f7b4a}',
      '.dslc-dot[data-correct="0"]{background:#c4553d}',
      '.dslc-opt[data-pickable="1"]{cursor:pointer}',
      '.dslc-opt[data-picked="1"]{border-color:var(--dsw-alias-state-business-primary,#0b57d0);background:rgba(11,87,208,0.08)}',
      '.dslc-opt:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#0b57d0);outline-offset:2px}',
      /* proof cards (#299): explicit controls, in-card step input, feedback (#318). */
      '.dslc-proof-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}',
      '.dslc-proof-id{font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:11px;color:var(--dsw-alias-label-tertiary,#6b7280)}',
      /* #364：卡片不是当前盘面时的状态徽标（旧卡 / 保留的后续分支）。 */
      '.dslc-proof-state-badge{display:inline-flex;align-items:center;padding:0 7px;border-radius:999px;border:1px dashed var(--dsw-alias-state-warn-primary,#9a5b00);background:rgba(154,91,0,.08);color:var(--dsw-alias-state-warn-primary,#9a5b00);font-size:10.5px;line-height:17px;white-space:nowrap}',
      '.dslc-proof-source{margin:0;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280));overflow-wrap:anywhere}',
      '.dslc-chip{display:inline-flex;align-items:center;padding:0 7px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-secondary,#4b5563);font-size:10.5px;line-height:17px;white-space:nowrap}',
      '.dslc-chip-proof{color:var(--dsw-alias-state-business-primary,#0b57d0);border-color:var(--dsw-alias-state-business-primary,#0b57d0)}',
      '.dslc-chip-open{color:var(--dsw-alias-state-warn-primary,#9a5b00);border-color:var(--dsw-alias-state-warn-primary,#9a5b00)}',
      '.dslc-chip-ok{color:var(--dsw-alias-state-success-primary,#0f7b4a);border-color:var(--dsw-alias-state-success-primary,#0f7b4a)}',
      '.dslc-chip-bad{color:var(--dsw-alias-state-error-primary,#c4553d);border-color:var(--dsw-alias-state-error-primary,#c4553d)}',
      '.dslc-chip-note{color:var(--dsw-alias-label-secondary,#4b5563);border-color:var(--dsw-alias-border-l2,#d5d8dd);background:var(--dsw-alias-bg-layer-2,#f7f8fa)}',
      '.dslc-chip-skip{color:var(--dsw-alias-label-secondary,#4b5563);border-color:var(--dsw-alias-border-l2,#d5d8dd)}',
      '.dslc-goal-section{display:flex;flex-direction:column;gap:4px;min-width:0}',
      '.dslc-goal{display:flex;flex-direction:column;gap:2px;min-width:0;padding:6px 0}',
      '.dslc-goal+.dslc-goal{border-top:1px dashed var(--dsw-alias-border-l1,#e6e8ec)}',
      '.dslc-goal-head{margin:0;font-size:10.5px;font-weight:700;color:var(--dsw-alias-label-tertiary,#6b7280)}',
      '.dslc-hyps{display:flex;flex-direction:column;gap:1px;min-width:0}',
      '.dslc-hyp{display:flex;gap:5px;min-width:0;align-items:baseline;overflow-wrap:anywhere}',
      '.dslc-hyp-name{flex:none;font-weight:600}',
      '.dslc-hyp-sep{flex:none;color:var(--dsw-alias-label-tertiary,#6b7280)}',
      '.dslc-hyp-ty{min-width:0;font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:12px;overflow-wrap:anywhere}',
      '.dslc-goal-text{display:flex;gap:5px;min-width:0;align-items:baseline}',
      '.dslc-turnstile{flex:none;color:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dslc-goal-ty{min-width:0;font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:12px;font-weight:600;overflow-wrap:anywhere}',
      '.dslc-tactics{display:flex;flex-direction:column;gap:4px;min-width:0}',
      '.dslc-tactic-list{display:flex;flex-direction:column;gap:3px;min-width:0}',
      '.dslc-tactic-row{display:flex;gap:6px;align-items:flex-start;min-width:0}',
      '.dslc-tactic-no{flex:none;min-width:16px;text-align:right;color:var(--dsw-alias-label-tertiary,#6b7280);font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:11px;line-height:1.6}',
      '.dslc-tactic-row-latest{padding:1px 6px 1px 4px;margin:0 -6px 0 -4px;border-radius:6px;background:rgba(15,123,74,.08);box-shadow:inset 2px 0 0 var(--dsw-alias-state-success-primary,#0f7b4a)}',
      '.dslc-proof-actions{display:flex;flex-direction:column;gap:6px;min-width:0;margin-top:2px}',
      '.dslc-proof-input{width:100%;box-sizing:border-box;resize:vertical;min-height:44px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);border-radius:8px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#15171a);font:inherit;font-size:13px;line-height:1.45;transition:border-color .12s ease,box-shadow .12s ease}',
      '.dslc-proof-input:focus{border-color:var(--dsw-alias-state-business-primary,#0b57d0);box-shadow:0 0 0 3px rgba(11,87,208,.12);outline:none}',
      '.dslc-proof-input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#0b57d0);outline-offset:1px}',
      '.dslc-proof-buttons{display:flex;flex-wrap:wrap;gap:6px}',
      '.dslc-proof-btn{display:inline-flex;align-items:center;min-height:28px;box-sizing:border-box;padding:0 10px;border:1px solid var(--dsw-alias-border-l2,#d5d8dd);border-radius:999px;background:transparent;color:var(--dsw-alias-label-primary,#15171a);font-family:inherit;font-size:12px;line-height:1.4;cursor:pointer;white-space:nowrap;transition:background-color .12s ease,border-color .12s ease,color .12s ease,transform .08s ease,opacity .12s ease}',
      '.dslc-proof-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.10))}',
      '.dslc-proof-btn:active:not(:disabled){transform:translateY(1px) scale(.98)}',
      '.dslc-proof-btn:disabled{opacity:.45;cursor:not-allowed}',
      '.dslc-proof-btn.is-sending{animation:dslc-btn-pulse .5s ease-in-out infinite alternate}',
      '.dslc-proof-btn-primary{border-color:var(--dsw-alias-state-business-primary,#0b57d0);color:var(--dsw-alias-state-business-primary,#0b57d0)}',
      '.dslc-proof-btn-primary:hover:not(:disabled){background:rgba(11,87,208,.08)}',
      '.dslc-proof-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#0b57d0);outline-offset:2px}',
      '@keyframes dslc-btn-pulse{from{opacity:.55}to{opacity:1}}',
      '@keyframes dslc-fence-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}',
      '.dslc-fence{animation:dslc-fence-in .16s ease-out}',
      '@media (prefers-reduced-motion: reduce){.dslc-fence,.dslc-proof-btn.is-sending,.dslc-stream-bar,.dslc-skel-line{animation:none}.dslc-proof-btn{transition:none}}',
      '.dslc-proof-hints{display:flex;flex-direction:column;gap:4px;min-width:0}',
      '.dslc-proof-hint{margin:0;padding:6px 9px;border-radius:8px;border:1px dashed var(--dsw-alias-border-l1,#e6e8ec);background:var(--dsw-alias-bg-base,rgba(127,127,127,.06));font-size:12.5px;line-height:1.5;overflow-wrap:anywhere}',
      '.dslc-diagnostics{display:flex;flex-direction:column;gap:5px;min-width:0}',
      '.dslc-diag{display:flex;flex-direction:column;gap:2px;margin:0;padding:7px 10px;border:1px solid var(--dsw-alias-state-error-primary,#c4553d);border-radius:8px;background:rgba(196,85,61,.07);min-width:0}',
      '.dslc-diag-code{margin:0;font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:10.5px;line-height:1.45;color:var(--dsw-alias-state-error-primary,#c4553d);overflow-wrap:anywhere}',
      '.dslc-diag-msg{margin:0;font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-primary,#15171a);overflow-wrap:anywhere}',
      '.dslc-diag-hint{margin:0;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary,#4b5563);overflow-wrap:anywhere}',
      '.dslc-diag-details{margin:0;min-width:0}',
      '.dslc-diag-details-summary{cursor:pointer;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#4b5563);user-select:none}',
      '.dslc-diag-details-summary:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#0b57d0);outline-offset:1px}',
      '.dslc-diag-details-body{margin:4px 0 0;padding:6px 8px;border-radius:6px;background:var(--dsw-alias-bg-layer-2,#f7f8fa);font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#4b5563);white-space:pre-wrap;overflow-wrap:anywhere}',
      '.dslc-suggestions{display:flex;flex-direction:column;gap:6px;min-width:0}',
      '.dslc-suggestion{display:flex;flex-direction:column;gap:4px;padding:7px 10px;border:1px solid var(--dsw-alias-state-business-primary,#0b57d0);border-radius:8px;background:rgba(11,87,208,.05);min-width:0}',
      '.dslc-suggestion-step{margin:0;font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-primary,#15171a);white-space:pre-wrap;overflow-wrap:anywhere}',
      '.dslc-suggestion-why{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary,#4b5563);overflow-wrap:anywhere}',
      /* #366：跨目标待执行计划块——虚线边框比 suggestion（实线=已通过的下一步建议）更轻，
       * 和「待执行」语义对齐；正文 pre 保留换行，长目标/长指令都允许任意断行。 */
      '.dslc-pending-plan{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border:1px dashed var(--dsw-alias-state-business-primary,#0b57d0);border-radius:8px;background:rgba(11,87,208,.04);min-width:0}',
      '.dslc-pending-plan-text{margin:0;font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-primary,#15171a);white-space:pre-wrap;overflow-wrap:anywhere}',
      '.dslc-pending-plan-goal{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary,#4b5563);overflow-wrap:anywhere}',
      '.dslc-pending-plan-status{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary,#4b5563);overflow-wrap:anywhere}',
      '.dslc-pending-plan-status[data-pending-plan-status="ready"]{color:var(--dsw-alias-state-business-primary,#0b57d0);font-weight:600}',
      '.dslc-hint-suggestion{margin:0;min-width:0}',
      '.dslc-hint-suggestion-summary{cursor:pointer;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary,#4b5563);user-select:none}',
      '.dslc-consult{display:flex;flex-direction:column;gap:3px;min-width:0}',
      '.dslc-consult-reject{margin:0;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#6b7280);overflow-wrap:anywhere}',
      '.dslc-confirm-actions{display:flex;flex-wrap:wrap;gap:6px;min-width:0}',
      '.dslc-goal-meta{margin:0;font-size:11px;line-height:1.45;color:var(--dsw-alias-label-tertiary,#6b7280);overflow-wrap:anywhere}',
      /* #364：旧标签/手打标签（未带 state）的只读提示——比 note 更轻的一行。 */
      '.dslc-card-state-notice{margin:0;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#6b7280);overflow-wrap:anywhere}',
      '.dslc-goal-note{margin:0;font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-secondary,#4b5563);overflow-wrap:anywhere}',
      '.dslc-goal-empty{margin:0;font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dslc-open-hint{margin:0;padding:8px 10px;border-radius:8px;border:1px dashed var(--dsw-alias-border-l1,#e6e8ec);background:var(--dsw-alias-bg-base,rgba(127,127,127,0.06));color:var(--dsw-alias-label-secondary,#4b5563);font-size:12.5px;line-height:1.5;overflow-wrap:anywhere}',
      '.dslc-code-hint{margin:0;padding:8px 10px;border-radius:8px;border:1px dashed var(--dsw-alias-border-l1,#e6e8ec);background:var(--dsw-alias-bg-base,rgba(127,127,127,0.06));color:var(--dsw-alias-label-secondary,#4b5563);font-size:12.5px;line-height:1.5;overflow-wrap:anywhere}',
      '.dslc-code-meta{margin:0;font-size:11.5px;line-height:1.45;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280));overflow-wrap:anywhere}',
      /* Read-only source preview: active cursor row + goal panel. */
      '.dsls-source-scroll:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#0b57d0);outline-offset:-2px}',
      '.dsls-source-toolbar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex:none;box-sizing:border-box;padding:3px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,#e6e8ec);background:var(--dsw-alias-bg-layer-2,#f7f8fa);color:var(--dsw-alias-label-secondary,#4b5563);font-family:var(--dsw-font-family,inherit);font-size:11.5px;line-height:1.4}',
      '.dsls-source-meta{font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:11px;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))}',
      '.dsls-source-copy{flex:none;padding:1px 8px;border:1px solid var(--dsw-alias-border-l2,#d5d8dd);border-radius:var(--dsw-radius-sm,6px);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#15171a);font:inherit;cursor:pointer}',
      '.dsls-source-copy:disabled{cursor:default;color:var(--dsw-alias-label-tertiary,#6b7280)}',
      '.dsls-source-copy[data-copy-state="failed"]{color:var(--dsw-alias-state-error-primary,#c4553d);border-color:var(--dsw-alias-state-error-primary,#c4553d)}',
      '.dsls-source-empty{margin:0;padding:18px 12px;color:var(--dsw-alias-label-secondary,#4b5563);text-align:center;font-size:12.5px;line-height:1.6}',
      '.dsls-source-line[data-textpreview-target]{background:var(--dsw-alias-interactive-bg-hover-accent,rgba(11,87,208,.12))}',
      '.dsls-source-line[data-source-active="1"]{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14));box-shadow:inset 3px 0 0 var(--dsw-alias-state-business-primary,#0b57d0)}',
      '.dsls-source-line:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}',
      '.dsls-source-panel{display:flex;flex-direction:column;gap:6px;flex:0 0 auto;max-height:44%;overflow-y:auto;box-sizing:border-box;padding:8px 12px 10px;border-top:1px solid var(--dsw-alias-border-l1,#e6e8ec);background:var(--dsw-alias-bg-layer-2,#f7f8fa);color:var(--dsw-alias-label-primary,#15171a);font-family:var(--dsw-font-family,inherit);font-size:12px;line-height:1.5}',
      '.dsls-state-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0;font-size:11.5px;color:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dsls-state-line{font-weight:700;color:var(--dsw-alias-label-primary,#15171a);font-variant-numeric:tabular-nums;white-space:nowrap}',
      '.dsls-state-decl{font-weight:600;color:var(--dsw-alias-label-primary,#15171a);overflow-wrap:anywhere}',
      '.dsls-state-chip{display:inline-flex;align-items:center;padding:0 6px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);background:var(--dsw-alias-bg-base,#fff);font-size:10.5px;line-height:16px;white-space:nowrap}',
      '.dsls-state-chip[data-status="checked"]{color:var(--dsw-alias-state-success-primary,#0f7b4a);border-color:var(--dsw-alias-state-success-primary,#0f7b4a)}',
      '.dsls-state-chip[data-status="failed"]{color:var(--dsw-alias-state-error-primary,#c4553d);border-color:var(--dsw-alias-state-error-primary,#c4553d)}',
      '.dsls-state-chip[data-status="open"]{color:var(--dsw-alias-state-warn-primary,#9a5b00);border-color:var(--dsw-alias-state-warn-primary,#9a5b00)}',
      '.dsls-state-updating{color:var(--dsw-alias-label-tertiary,#6b7280);white-space:nowrap}',
      '.dsls-state-body{display:flex;flex-direction:column;gap:5px;min-width:0}',
      '.dsls-state-hint,.dsls-state-note{margin:0;color:var(--dsw-alias-label-secondary,#4b5563);overflow-wrap:anywhere}',
      '.dsls-state-note[data-kind="closed"]{color:var(--dsw-alias-state-success-primary,#0f7b4a);font-weight:600}',
      '.dsls-state-note[data-kind="error"]{color:var(--dsw-alias-state-error-primary,#c4553d)}',
      '.dsls-goal{display:flex;flex-direction:column;gap:2px;min-width:0;padding:5px 0}',
      '.dsls-goal+.dsls-goal{border-top:1px dashed var(--dsw-alias-border-l1,#e6e8ec)}',
      '.dsls-goal-head{margin:0;font-size:10.5px;font-weight:700;color:var(--dsw-alias-label-tertiary,#6b7280)}',
      '.dsls-hyp{display:flex;gap:5px;min-width:0;align-items:baseline;overflow-wrap:anywhere}',
      '.dsls-hyp-name{flex:none;font-weight:600;color:var(--dsw-alias-label-primary,#15171a)}',
      '.dsls-hyp-ty{min-width:0;font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:12px;overflow-wrap:anywhere}',
      '.dsls-goal-text{display:flex;gap:5px;min-width:0;align-items:baseline}',
      '.dsls-turnstile{flex:none;color:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dsls-goal-ty{min-width:0;font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:12px;font-weight:600;overflow-wrap:anywhere}',
      '.dsls-run-name{color:var(--dsw-alias-state-business-primary,#0b57d0);font-weight:600}',
      '.dsls-run-use{color:var(--dsw-alias-state-business-primary,#0b57d0)}',
      '.dsls-run-binder{color:var(--dsw-alias-label-primary,#15171a)}',
      '.dsls-run-sort{color:var(--dsw-alias-label-primary,#15171a);font-weight:600}',
      '.dsls-run-hole{color:var(--dsw-alias-state-warn-primary,#9a5b00);font-weight:600}',
      '.dsls-run-num{color:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dsls-run-keyword{color:var(--dsw-alias-state-business-primary,#0b57d0);font-weight:600}',
      '.dsls-run-unknown{color:var(--dsw-alias-state-warn-primary,#9a5b00)}',
      '.dsls-state-diag{margin:0;color:var(--dsw-alias-state-error-primary,#c4553d);overflow-wrap:anywhere}',
      /* C9.7 side-panel exercise surface. */
      '.dslc-panel{display:flex;flex-direction:column;gap:10px;width:100%;max-width:100%;min-height:100%;min-width:0;box-sizing:border-box;padding:12px;color:var(--dsw-alias-label-primary,#15171a);font-size:13.5px;line-height:1.55;overflow-wrap:anywhere;word-break:break-word}',
      '.dslc-panel-meta{margin:0;font-size:11.5px;line-height:1.45;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))}',
      '.dslc-panel-title{margin:0;font-size:15px;line-height:1.45;font-weight:700;overflow-wrap:anywhere}',
      '.dslc-panel-prompt{margin:0;font-size:13px;line-height:1.55;color:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dslc-panel-hints{margin:0;padding-left:18px;font-size:12.5px;line-height:1.55}',
      '.dslc-panel-hints li{margin:0 0 3px;overflow-wrap:anywhere}',
      '.dslc-panel-editor{display:block;width:100%;max-width:100%;min-width:0;min-height:220px;box-sizing:border-box;padding:10px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);border-radius:10px;background:var(--dsw-alias-markdown-code-block,#f2f3f5);color:var(--dsw-alias-label-primary,#15171a);font:12.5px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;tab-size:2;resize:vertical;white-space:pre;overflow:auto}',
      '.dslc-panel-editor:focus{outline:2px solid var(--dsw-alias-state-business-primary,#0b57d0);outline-offset:1px}',
      '.dslc-panel-toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}',
      '.dslc-panel-run,.dslc-panel-reset,.dslc-panel-open{min-height:32px;box-sizing:border-box;padding:5px 12px;border-radius:8px;font-size:12.5px;line-height:1.2;cursor:pointer}',
      '.dslc-panel-run{border:1px solid var(--dsw-alias-state-business-primary,#0b57d0);background:var(--dsw-alias-state-business-primary,#0b57d0);color:#fff;font-weight:600}',
      '.dslc-panel-run:disabled{opacity:.55;cursor:progress}',
      '.dslc-panel-reset{border:1px solid var(--dsw-alias-border-l1,#e6e8ec);background:transparent;color:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dslc-panel-open{border:1px solid var(--dsw-alias-border-l1,#e6e8ec);background:var(--dsw-alias-bg-base,rgba(127,127,127,0.06));color:var(--dsw-alias-label-primary,#15171a);font-weight:600}',
      '.dslc-panel-hint{margin:0;font-size:11.5px;line-height:1.45;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))}',
      '.dslc-panel-result{display:flex;flex-direction:column;gap:5px;padding:10px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);background:rgba(127,127,127,0.06);font-size:12.5px;line-height:1.55}',
      '.dslc-panel-result[data-state="pass"]{border-color:var(--dsw-alias-state-success-primary,#0f7b4a);background:rgba(15,123,74,.10)}',
      '.dslc-panel-result[data-state="fail"]{border-color:var(--dsw-alias-state-danger-primary,#c4553d);background:rgba(196,85,61,.08)}',
      '.dslc-panel-result[data-state="error"]{border-color:var(--dsw-alias-state-warn-primary,#9a5b00);background:rgba(154,91,0,.08)}',
      '.dslc-panel-result-title{margin:0;font-weight:700;font-size:13px;line-height:1.4}',
      '.dslc-panel-result[data-state="pass"] .dslc-panel-result-title{color:var(--dsw-alias-state-success-primary,#0f7b4a)}',
      '.dslc-panel-result[data-state="fail"] .dslc-panel-result-title{color:var(--dsw-alias-state-danger-primary,#c4553d)}',
      '.dslc-panel-result[data-state="error"] .dslc-panel-result-title{color:var(--dsw-alias-state-warn-primary,#9a5b00)}',
      '.dslc-panel-line{margin:0;overflow-wrap:anywhere}',
      '.dslc-panel-diag{margin:0;padding-left:16px;font-size:12px;line-height:1.5}',
      '.dslc-panel-diag li{margin:0 0 3px;overflow-wrap:anywhere}',
      '.dslc-panel-placeholder{margin:0;font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-secondary,#6b7280)}',
      /* Class-notes page tab: one same-origin iframe owns the scroll and polling. */
      '.dslc-notes-body{display:flex;flex-direction:column;width:100%;height:100%;min-height:0;background:var(--dsw-alias-bg-base,#fff)}',
      '.dslc-notes-frame{display:block;flex:1 1 auto;width:100%;height:100%;min-width:0;min-height:0;border:0;background:transparent}',
      '.dslc-notes-chip{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      /* 流式卡片（用户 2026-12-17）：进度条 + 骨架 shimmer（半截 JSON 已可预览真卡时只走进度条） */
      '.dslc-stream-bar{position:absolute;left:0;right:0;top:0;height:2px;border-radius:14px 14px 0 0;pointer-events:none;background:linear-gradient(90deg,transparent,rgba(11,87,208,.55),transparent);background-size:45% 100%;background-repeat:no-repeat;animation:dslc-stream-sweep 1.1s linear infinite}',
      '@keyframes dslc-stream-sweep{from{background-position:-45% 0}to{background-position:145% 0}}',
      '.dslc-stream-skeleton{display:flex;flex-direction:column;gap:8px;padding:2px 0}',
      '.dslc-stream-kind{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary,#4b5563)}',
      '.dslc-skel-line{height:10px;border-radius:999px;background:linear-gradient(90deg,rgba(127,127,127,.12),rgba(127,127,127,.24),rgba(127,127,127,.12));background-size:200% 100%;animation:dslc-skel-shimmer 1.2s ease-in-out infinite}',
      '@keyframes dslc-skel-shimmer{from{background-position:200% 0}to{background-position:-200% 0}}',
    ]

    /* Inject the stylesheet once per page; HMR removes this module's styles
     * before executing the new factory, so the tag is fresh after a reload. */
    try {
      const styleId = '@local/dsh-learn-card/card.css'
      if (typeof document !== 'undefined' && document !== null
        && typeof document.createElement === 'function' && document.head !== undefined && document.head !== null) {
        const existing = typeof document.querySelector === 'function'
          ? document.querySelector('style[data-plugin-css="' + styleId + '"]')
          : null
        if (existing === null) {
          const tag = document.createElement('style')
          /* #315：真 DOM 的 `dataset` 是只读 getter，而 factory 是 `'use strict'` ——
           * 旧代码给 `dataset` 整体赋值会抛 TypeError 被下面 catch 吞掉
           * ⇒ CARD_CSS 从未注入，hover / focus-visible 等规则全不生效。改用 setAttribute。 */
          if (typeof tag.setAttribute === 'function') {
            tag.setAttribute('data-plugin', '@local/dsh-learn-card')
            tag.setAttribute('data-plugin-css', styleId)
          }
          tag.textContent = CARD_CSS.join('')
          document.head.appendChild(tag)
        }
      }
    } catch (error) {
      /* A missing document (tests, headless render) only means no stylesheet. */
    }

    /* -------------------------------------------------------------- locales */

    const zh = {
      pointsLabel: '要点',
      knowledgePointsLabel: '知识点',
      goalLabel: '目标',
      intuitionLabel: '直觉',
      sourceLabel: '出处',
      knowledgeCardCode: '知识卡',
      knowledgeDemoLabel: '知识卡示意图',
      knowledgeCodeToggle: '展开定义 / 定理（{n} 行）',
      knowledgeMoreToggle: '展开其余 {n} 段',
      cardPreparing: '卡片准备中…',
      cardUnavailable: '这张卡片的内容暂时不可用。',
      unsupportedKind: '未知卡片类型',
      progressTitle: '学习进展',
      progressCurrent: '当前：',
      progressStreak: '连对',
      progressAccuracy: '正确率',
      progressCoverage: '知识点覆盖',
      progressAsked: '已答题',
      progressChapters: '章节进展',
      progressHeat: '掌握热力（单元）',
      progressHotspots: '建议关注',
      progressRecent: '最近',
      progressMapProof: '证明',
      progressLevel0: '未接触',
      progressLevel1: '刚起步',
      progressLevel2: '有点感觉',
      progressLevel3: '比较稳',
      progressLevel4: '很熟',
      progressPathTitle: '闯关',
      progressPathLevel: '关',
      progressPathDone: '本关',
      progressPathNeed: '过关需',
      progressPathUnit: '本单元',
      progressPathQuestion: '题',
      progressMapTitle: '学习地图',
      progressMapSolved: '已解',
      progressMapProbing: '探针中',
      progressMapTodo: '待做',
      progressMapWeak: '薄弱',
      progressMapCode: '代码',
      openAnswerHint: '直接在输入框写下你的回答，不用选字母。',
      questionTagTitle: '点一下，把这道题的 tag 插到输入框（只插入，不发送）',
      toProof: '转证明',
      toProofHint: '动作 tag 走快路径，引擎挑与这道题对应的证明题（同 source 行优先；当前选择题不丢）',
      codeLabel: '代码练习',
      codeTemplateLabel: '模板',
      codeSubmitHint: '把完整声明贴回来（从 theorem/def 那行到证明结束），我用真内核判卷；想放弃回「跳过这道代码题」。',
      codeOpenPanel: '在侧栏面板中打开',
      panelTitle: '做题面板',
      panelLoading: '题目加载中…',
      panelLoadError: '题目加载失败',
      panelEmpty: '从聊天里的代码练习卡点「在侧栏面板中打开」开始。',
      panelRetry: '重试',
      panelEditorLabel: '编辑声明（把 sorry 换成证明）',
      panelRun: '运行（真内核判卷）',
      panelRunning: '判卷中…',
      panelReset: '恢复模板',
      panelRunHint: '⌘/Ctrl + Enter 运行',
      panelPass: '通过（真内核判卷）',
      panelFail: '还没通过（真内核判卷）',
      panelTarget: '目标',
      panelChecked: 'checked',
      panelOpenCount: 'open',
      panelDiagnosticCount: 'diagnostic',
      panelDiagnostics: '诊断',
      panelSorry: '目标里还是 sorry：把证明补完再运行。',
      panelNoChecked: '内核没有 checked 目标声明：检查证明体。',
      panelServiceError: '判卷服务不可用',
      panelEmptyCode: '没有可判的代码：把目标声明完整写在编辑器里。',
      panelNameMismatch: '声明名对不上：这道题要求',
      panelTooLarge: '代码太长，只保留目标声明即可。',
      panelRetryLoad: '重新加载',
      dontKnowLabel: '给点提示',
      hintTitle: '给点提示：发送「给点提示」走快路径 explain，显示知识卡（不判卷、不记答案）',
      hintAriaLabel: '给点提示，显示知识卡',
      whyLabel: '解析',
      notesTabTitle: '课堂笔记',
      notesFrameTitle: '课堂笔记',
      notesGuideTitle: '课堂笔记',
      notesGuideDescription: '看过的知识卡 · 做过的题 · 易错',
      stateLine: '第 {line} 行',
      stateNoLine: '未选择行',
      stateIdleHint: '↑/↓ 移动光标行，点击任意行查看该位置的 goal',
      stateLoading: '正在读取内核状态…',
      stateUpdating: '更新中…',
      stateOutside: '光标不在任何声明内',
      stateFileErrors: '源码有错误',
      stateClosed: '已无目标（证明完成）',
      stateNoGoals: '当前没有目标',
      stateError: '状态后端不可用',
      stateStep: '步骤',
      stateGoal: '目标',
      stateStatusChecked: '已检查',
      stateStatusOpen: '待证明',
      stateStatusFailed: '失败',
      stateAria: '只读源码预览：上下方向键移动光标行并显示该位置的 goal',
      stateLoadMore: '文件较长：先滚动到底部加载更多行',
      sourceCopy: '复制',
      sourceCopied: '已复制',
      sourceCopyFailed: '复制失败',
      sourceEmpty: '空文件（0 行）',
      sourceToolbarLabel: 'Lean · 只读',
      proofChip: '证明题',
      proofInitialGoal: '当前目标',
      proofAvailable: '可用',
      proofStage: '阶段 {n}',
      proofSubmit: '提交',
      proofSubmitHint: '把这一步交给内核判卷；判不过会回诊断，证明体保持在上一步',
      proofHint: '提示',
      proofHintHint: '看这道题的课程提示（不含答案）',
      proofSkip: '跳过',
      proofSkipHint: '放弃这道证明题，记为跳过',
      proofSwap: '换题',
      proofSwapHint: '换一道证明题',
      proofContinue: '继续做题',
      proofContinueHint: '回到普通做题（选择题）；证明已记录',
      proofReopen: '撤销闭合',
      proofReopenHint: '回到闭合前一步（第 {n} 步），证明重新打开；可再提交/修改',
      proofUseSuggestion: '用这一步',
      proofConfirmClose: '确认闭合',
      proofUseSuggestionHint: '把这条已通过内核验证的一步填进输入并提交（0 次翻译；不自动执行任何别的步骤）',
      proofHintFoldSummary: '可选下一步（1 步）',
      proofHintFoldHint: '先按课程提示想；需要时展开',
      proofConsultNext: '下一步建议',
      proofConsultCheck: '检查结果',
      proofConsultWhy: '为什么错',
      proofConsultMeta: '只读说明',
      proofHintCard: '课程提示',
      proofConfirmHint: '确认后才会执行；不会自动清空进度',
      proofLastRejectLabel: '上次被拒：',
      proofSent: '已发送，正在等结果…',
      streamingCardLabel: '正在生成卡片…',
      proofFeedback: '反馈',
      proofFeedbackHint: '点一下直接发送「反馈证明卡 bug（…）：」+ 现场摘要给主模型（不判分、不推进证明）；有补充再追一句',
      proofStepPlaceholder: '在这里写这一步想做什么（中文或一条 tactic；Enter 提交，Shift+Enter 换行）',
      proofActionHint: '聊天框里的自由文字会交给老师模型；证明步骤请写在上面的输入框里。',
      proofHintsTitle: '课程提示',
      pendingPlanTitle: '待执行计划（目标 {k}/{n}）',
      pendingPlanReady: '目标已轮到：点【执行计划】立即追加这组步骤，或等它随下一步自动执行。',
      pendingPlanWait: '完成当前目标 1/{n} 后自动执行（本子集不能跨目标跳转）；也可先发「执行计划」查看状态，或「取消计划」。',
      pendingPlanTarget: '目标 {k}：',
      proofPlanExecute: '执行计划',
      proofPlanExecuteHint: '立即按顺序执行已记下的待执行计划；目标还没轮到时会说明当前还差什么',
      proofPlanCancel: '取消计划',
      proofPlanCancelHint: '丢弃已记下的待执行计划；当前证明步骤不受影响',
      goalTactics: '已落 tactic',
      goalStage: '阶段 {n}',
      goalStatusOpen: '还差 {n} 个目标',
      goalStatusClosed: '证明闭合',
      goalStatusRejected: '这一步内核不认',
      goalStatusNote: '这一步没落成 tactic',
      goalStatusSkipped: '已跳过这道题',
      goalStatusStale: '旧步骤已失效',
      goalStatusError: '引擎没答上',
      goalStatusConfirm: '请确认',
      proofStaleRewind: '回到第 {n} 步',
      proofStaleRewindStart: '回到最初',
      proofStaleRewindHint: '丢弃失效的后续步骤，回到第 {n} 步，再换一种写法提交',
      proofStaleRewindStartHint: '回到这道证明的最初状态，从头再写',
      proofStateBadge: '旧卡 · 第 {s} 步（当前第 {c} 步）',
      proofRestoreFuture: '恢复第 {n} 步',
      proofRestoreFutureHint: '切换到保留的第 {n} 步后续分支；当前分支会保留，可随时切回',
      goalStep: '第 {n} 步',
      goalElapsedMs: '耗时 {n} ms',
      goalAttempts: '尝试 {n} 次',
      diagDetails: '查看详情 / 出路',
      diagHintLabel: '提示',
      goalClosedNote: '没有剩余目标。',
      goalDiagnostics: '诊断',
      goalLine: '第 {n} 行',
      goalIndex: '目标',
    }

    const en = {
      pointsLabel: 'Key points',
      knowledgePointsLabel: 'Knowledge points',
      goalLabel: 'Goal',
      intuitionLabel: 'Intuition',
      sourceLabel: 'Source',
      knowledgeCardCode: 'Knowledge card',
      knowledgeDemoLabel: 'Knowledge card figure',
      knowledgeCodeToggle: 'Show definition / theorem ({n} lines)',
      knowledgeMoreToggle: 'Show {n} more sections',
      cardPreparing: 'Preparing the card…',
      cardUnavailable: 'This card has no readable content.',
      unsupportedKind: 'Unknown card kind',
      progressTitle: 'Progress',
      progressCurrent: 'Now: ',
      progressStreak: 'Streak',
      progressAccuracy: 'Accuracy',
      progressCoverage: 'Coverage',
      progressAsked: 'Answered',
      progressChapters: 'Chapters',
      progressHeat: 'Mastery heat (units)',
      progressHotspots: 'Focus',
      progressRecent: 'Recent',
      progressMapProof: 'Proof',
      progressLevel0: 'new',
      progressLevel1: 'starting',
      progressLevel2: 'getting it',
      progressLevel3: 'solid',
      progressLevel4: 'strong',
      progressPathTitle: 'Path',
      progressPathLevel: 'level',
      progressPathDone: 'this level',
      progressPathNeed: 'pass needs',
      progressPathUnit: 'unit',
      progressPathQuestion: 'questions',
      progressMapTitle: 'Learning map',
      progressMapSolved: 'solved',
      progressMapProbing: 'probing',
      progressMapTodo: 'todo',
      progressMapWeak: 'weak',
      progressMapCode: 'code',
      openAnswerHint: 'Type your answer in the composer — no letter needed.',
      questionTagTitle: 'Click to insert this question tag into the composer (insert only, no send)',
      toProof: 'To proof',
      toProofHint: 'Sends an action tag on the fast path; the engine picks the proof matching this question (same source line first; this choice question stays current)',
      codeLabel: 'Code exercise',
      codeTemplateLabel: 'Template',
      codeSubmitHint: 'Paste the full declaration back (from the theorem/def line to the end of the proof); the real kernel grades it. Say 「跳过这道代码题」 to skip.',
      codeOpenPanel: 'Open in side panel',
      panelTitle: 'Exercise panel',
      panelLoading: 'Loading the exercise…',
      panelLoadError: 'Could not load the exercise',
      panelEmpty: 'Open a code-exercise card in chat and choose “Open in side panel”.',
      panelRetry: 'Retry',
      panelEditorLabel: 'Edit the declaration (replace sorry with your proof)',
      panelRun: 'Run (real kernel)',
      panelRunning: 'Grading…',
      panelReset: 'Reset template',
      panelRunHint: '⌘/Ctrl + Enter to run',
      panelPass: 'Passed (real kernel)',
      panelFail: 'Not passed yet (real kernel)',
      panelTarget: 'Target',
      panelChecked: 'checked',
      panelOpenCount: 'open',
      panelDiagnosticCount: 'diagnostic',
      panelDiagnostics: 'Diagnostics',
      panelSorry: 'The target is still `sorry`: finish the proof and run again.',
      panelNoChecked: 'The kernel did not check the target declaration: inspect the proof.',
      panelServiceError: 'Grading service unavailable',
      panelEmptyCode: 'Nothing to grade: put the full declaration in the editor.',
      panelNameMismatch: 'Declaration name mismatch: this exercise expects',
      panelTooLarge: 'The code is too long; keep only the target declaration.',
      panelRetryLoad: 'Reload',
      dontKnowLabel: 'Give me a hint',
      hintTitle: 'Ask for a hint: sends 给点提示 through the fast-path explain and shows the knowledge card (no grading, no answer marked)',
      hintAriaLabel: 'Hint: show the knowledge card',
      whyLabel: 'Why',
      notesTabTitle: 'Class notes',
      notesFrameTitle: 'Class notes',
      notesGuideTitle: 'Class notes',
      notesGuideDescription: 'Knowledge cards you opened · questions you answered · mistakes',
      stateLine: 'Line {line}',
      stateNoLine: 'No line',
      stateIdleHint: 'Use ↑/↓ to move the cursor line; click any line to show its goal',
      stateLoading: 'Reading kernel state…',
      stateUpdating: 'Updating…',
      stateOutside: 'The cursor is outside every declaration',
      stateFileErrors: 'The source has errors',
      stateClosed: 'No goals left (proof complete)',
      stateNoGoals: 'No goals here',
      stateError: 'Goal state backend unavailable',
      stateStep: 'Step',
      stateGoal: 'Goal',
      stateStatusChecked: 'checked',
      stateStatusOpen: 'open',
      stateStatusFailed: 'failed',
      stateAria: 'Read-only source preview: arrow keys move the cursor line and show its goal',
      stateLoadMore: 'Long file: scroll to the bottom to load more lines',
      sourceCopy: 'Copy',
      sourceCopied: 'Copied',
      sourceCopyFailed: 'Copy failed',
      sourceEmpty: 'Empty file (0 lines)',
      sourceToolbarLabel: 'Lean · read-only',
      proofChip: 'Proof',
      proofInitialGoal: 'Current goal',
      proofAvailable: 'Available',
      proofStage: 'Stage {n}',
      proofSubmit: 'Submit',
      proofSubmitHint: 'Send this step to the kernel; a rejection keeps the last good body',
      proofHint: 'Hint',
      proofHintHint: 'Show this exercise course hints (no answer)',
      proofSkip: 'Skip',
      proofSkipHint: 'Give up this proof exercise and record it as skipped',
      proofSwap: 'Another one',
      proofSwapHint: 'Switch to another proof exercise',
      proofContinue: 'Continue quiz',
      proofContinueHint: 'Go back to the regular quiz (choice questions); the proof is already recorded',
      proofReopen: 'Undo close',
      proofReopenHint: 'Go back to the step before closing (step {n}) and reopen the proof for another edit',
      proofUseSuggestion: 'Use this step',
      proofConfirmClose: 'Confirm close',
      proofUseSuggestionHint: 'Put this kernel-verified step into the composer and submit it (no translation; nothing else runs automatically)',
      proofHintFoldSummary: 'Optional next step (1 step)',
      proofHintFoldHint: 'Think with the course hints first; expand when needed',
      proofConsultNext: 'Next-step advice',
      proofConsultCheck: 'Check result',
      proofConsultWhy: 'Why it failed',
      proofConsultMeta: 'Read-only note',
      proofHintCard: 'Course hints',
      proofConfirmHint: 'Nothing runs until you confirm; progress is not cleared automatically',
      proofLastRejectLabel: 'Last rejected: ',
      proofSent: 'Sent — waiting for the result…',
      streamingCardLabel: 'Building card…',
      proofFeedback: 'Feedback',
      proofFeedbackHint: 'Click to send a proof-card bug report plus a short site summary to the main model right away (no grading, no proof step); add details in a follow-up message',
      proofStepPlaceholder: 'Describe this step (Chinese or one tactic; Enter submits, Shift+Enter adds a line)',
      proofActionHint: 'Free text in the composer goes to the tutor model; write proof steps in the input above.',
      proofHintsTitle: 'Course hints',
      pendingPlanTitle: 'Pending plan (goal {k}/{n})',
      pendingPlanReady: 'The target goal is now current: click Execute plan to append these steps now, or let it run with your next submission.',
      pendingPlanWait: 'Runs automatically once goal 1/{n} is done (this subset cannot jump across goals); you can also send Execute plan to check status or Cancel plan.',
      pendingPlanTarget: 'Goal {k}: ',
      proofPlanExecute: 'Execute plan',
      proofPlanExecuteHint: 'Append the recorded pending plan in order now; if the target goal is not current yet it explains what is still missing',
      proofPlanCancel: 'Cancel plan',
      proofPlanCancelHint: 'Drop the recorded pending plan; the current proof step is untouched',
      goalTactics: 'Tactics so far',
      goalStage: 'Stage {n}',
      goalStatusOpen: '{n} goal(s) left',
      goalStatusClosed: 'Proof closed',
      goalStatusRejected: 'The kernel rejected this step',
      goalStatusNote: 'This step did not become a tactic',
      goalStatusSkipped: 'This proof was skipped',
      goalStatusStale: 'Earlier step is stale',
      goalStatusError: 'Engine did not answer',
      goalStatusConfirm: 'Please confirm',
      proofStaleRewind: 'Rewind to step {n}',
      proofStaleRewindStart: 'Back to start',
      proofStaleRewindHint: 'Drop the stale steps and go back to step {n}, then submit a different step',
      proofStaleRewindStartHint: 'Go back to the start of this proof and try again',
      proofStateBadge: 'Old card · step {s} (current step {c})',
      proofRestoreFuture: 'Restore step {n}',
      proofRestoreFutureHint: 'Switch to the preserved step-{n} branch; the current branch is kept so you can switch back',
      goalStep: 'step {n}',
      goalElapsedMs: '{n} ms',
      goalAttempts: '{n} attempt(s)',
      diagDetails: 'Details / workaround',
      diagHintLabel: 'Hint',
      goalClosedNote: 'No goals left.',
      goalDiagnostics: 'Diagnostics',
      goalLine: 'line {n}',
      goalIndex: 'Goal',
    }

    /* -------------------------------------------------------------- helpers */

    function isRecord(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value)
    }

    function textOf(value) {
      return typeof value === 'string' ? value.trim() : ''
    }

    /** `props.t` is the locale-bound seat; fall back to the Chinese default. */
    function makeT(props) {
      const raw = isRecord(props) && typeof props.t === 'function' ? props.t : null
      return function t(key, fallback) {
        if (raw !== null) {
          let value
          try {
            value = raw(key)
          } catch (error) {
            value = undefined
          }
          if (typeof value === 'string' && value !== '' && value !== key) return value
        }
        return fallback
      }
    }

    function parseObject(raw) {
      if (typeof raw !== 'string' || raw.trim() === '') return null
      try {
        const parsed = JSON.parse(raw)
        return isRecord(parsed) ? parsed : null
      } catch (error) {
        return null
      }
    }

    function cardFromArgsObject(args) {
      if (args === null) return null
      const payload = isRecord(args.payload) ? args.payload : {}
      if (typeof args.kind !== 'string' || args.kind === '') return null
      if (KINDS.includes(args.kind)) return { kind: args.kind, payload }
      return { kind: 'unsupported', payload, unsupportedKind: args.kind }
    }

    function normalizeOptions(raw) {
      if (!Array.isArray(raw)) return []
      const options = []
      for (let index = 0; index < raw.length && index < LETTERS.length; index++) {
        const item = raw[index]
        if (typeof item === 'string') {
          options.push({ key: LETTERS[index], text: item })
          continue
        }
        if (isRecord(item)) {
          const key = textOf(item.key) !== '' ? textOf(item.key).slice(0, 2) : LETTERS[index]
          const text = textOf(item.text) !== '' ? textOf(item.text) : textOf(item.label)
          options.push({ key, text })
        }
      }
      return options
    }

    function normalizePoints(raw) {
      if (!Array.isArray(raw)) return []
      const points = []
      for (const item of raw) {
        if (typeof item === 'string' && item.trim() !== '') points.push(item.trim())
        else if (isRecord(item) && textOf(item.text) !== '') points.push(textOf(item.text))
        else if (isRecord(item) && textOf(item.title) !== '') points.push(textOf(item.title))
      }
      return points
    }

    /**
     * Normalize an engine knowledge card's ordered `sections[]`. Engine cards
     * carry `{heading, kind}` plus `{text}` (paragraph), `{items}`, or
     * `{columns, rows}` (table, same shape the course poster renderer uses).
     * The card renders every entry in order, so a `paragraph` text or a whole
     * table must survive too (the old renderer kept only the first list's two
     * items). Unknown kinds keep whichever of those bodies they carry instead
     * of disappearing.
     */
    function normalizeSections(raw) {
      if (!Array.isArray(raw)) return []
      const sections = []
      for (const section of raw) {
        if (!isRecord(section)) continue
        const heading = textOf(section.heading)
        const text = textOf(section.text)
        const items = Array.isArray(section.items) ? normalizePoints(section.items) : []
        const columns = Array.isArray(section.columns) ? section.columns.map(textOf).filter((column) => column !== '') : []
        const rows = []
        if (Array.isArray(section.rows)) {
          for (const row of section.rows) {
            if (!Array.isArray(row)) continue
            const cells = row.map(textOf)
            if (cells.length > 0) rows.push(cells)
          }
        }
        if (text === '' && items.length === 0 && rows.length === 0) continue
        sections.push({ heading: heading, text: text, items: items, columns: columns, rows: rows })
      }
      return sections
    }

    /** Encode a path for a dsh-resource://file/... address. */
    function encodeResourcePath(value) {
      return String(value || '').replace(/\\/g, '/').replace(/^\/+/, '')
        .split('/').filter((segment) => segment !== '').map(encodeURIComponent).join('/')
    }

    /**
     * Read the Sidebar service, retrying through the owning context. A plugin
     * can apply before the Sidebar's client service exists; the late `inject`
     * in {@link apply} normally fills it, and this covers a click in between.
     * @returns the service, or null when this host has none.
     */
    function resolveSidebarRight() {
      if (sidebarRight !== null) return sidebarRight
      if (hostCtx === null) return null
      try {
        const service = hostCtx.sidebarRight !== undefined
          ? hostCtx.sidebarRight
          : (typeof hostCtx.get === 'function' ? hostCtx.get('sidebarRight') : undefined)
        if (service !== undefined && service !== null) sidebarRight = service
      } catch (error) { /* service not available in this host */ }
      return sidebarRight
    }

    /** Build the sidebar address for one source link, preferring the session scope. */
    function sourceAddress(link) {
      if (link === null || typeof link !== 'object') return ''
      let sessionId = ''
      const service = resolveSidebarRight()
      try {
        if (service !== null && service.mounted !== undefined && typeof service.mounted.getSnapshot === 'function') {
          sessionId = service.mounted.getSnapshot() || ''
        }
      } catch (error) { sessionId = '' }
      if (sessionId !== '' && typeof link.relativePath === 'string' && link.relativePath !== '') {
        return 'dsh-resource://file/session/' + encodeURIComponent(sessionId) + '/' + encodeResourcePath(link.relativePath)
      }
      if (typeof link.path === 'string' && link.path !== '') {
        return 'dsh-resource://file/absolute/' + encodeResourcePath(link.path)
      }
      return ''
    }

    /** Open a card source in the right-sidebar file viewer at its line. */
    function openSourceLink(link) {
      if (link === null || typeof link !== 'object') return
      const address = sourceAddress(link)
      if (address === '') return
      const service = resolveSidebarRight()
      try {
        if (service !== null && typeof service.openResource === 'function') {
          /* The file resource params are `{ line }` (SidebarRightResourceParamsMap
           * `file: WorkspaceFileParams`); a nested `{ file: { line } }` is ignored. */
          const line = Number(link.line)
          const params = Number.isFinite(line) && line > 0 ? { line } : undefined
          if (sourcePreviewReady) {
            try {
              service.openResource(address, { kind: SOURCE_PREVIEW_ID, params })
              return
            } catch (error) { /* fall back to the stock preview type */ }
          }
          service.openResource(address, params === undefined ? {} : { params })
          return
        }
      } catch (error) {
        report('source-open-error', 'message=' + encodeURIComponent(String(error && error.message ? error.message : error).slice(0, 200)))
      }
      report('source-open-missing', 'key=' + encodeURIComponent(address.slice(0, 120)))
    }

        function sourceOf(raw, link) {
      const sourceLink = link !== null && typeof link === 'object' && typeof link.path === 'string' ? link : null
      const address = sourceLink === null ? '' : sourceAddress(sourceLink)
      if (typeof raw === 'string' && raw.trim() !== '') {
        return { label: raw.trim(), url: address, link: sourceLink }
      }
      if (isRecord(raw)) {
        const label = textOf(raw.label) !== '' ? textOf(raw.label) : (textOf(raw.text) !== '' ? textOf(raw.text) : textOf(raw.title))
        const rawUrl = /^https?:\/\//i.test(textOf(raw.url)) ? textOf(raw.url) : ''
        const url = rawUrl !== '' ? rawUrl : address
        if (label !== '' || url !== '') return { label: label !== '' ? label : url, url, link: sourceLink }
      }
      if (sourceLink !== null && address !== '') return { label: textOf(sourceLink.path), url: address, link: sourceLink }
      return null
    }

    /** Split `inline code` spans into React text and `<code>` nodes. */
    function inlineNodes(text) {
      const value = typeof text === 'string' ? text : ''
      if (value === '') return []
      /* Card data (questions/cards/lessons) uses inline markdown: `code` and
       * **bold**. Parse both here; a bare `**` pair must become <strong>, not
       * leak literal asterisks into the card. */
      const pattern = /(`[^`]*`|\*\*[\s\S]*?\*\*)/g
      const nodes = []
      let last = 0
      let index = 0
      let match = pattern.exec(value)
      while (match !== null) {
        if (match.index > last) nodes.push(value.slice(last, match.index))
        const token = match[0]
        if (token.length >= 2 && token.startsWith('`') && token.endsWith('`')) {
          nodes.push(h('code', { className: 'dslc-code', key: 'code-' + index, style: S.code }, token.slice(1, -1)))
        } else {
          const inner = token.slice(2, -2)
          nodes.push(h('strong', { className: 'dslc-bold', key: 'bold-' + index, style: S.bold }, inlineNodes(inner)))
        }
        index += 1
        last = match.index + token.length
        match = pattern.exec(value)
      }
      if (last < value.length) nodes.push(value.slice(last))
      return nodes
    }

    function section(t, key, heading, body) {
      return h('div', { className: 'dslc-section', key: key, style: S.section },
        h('p', { className: 'dslc-sheading', style: S.sheading }, heading),
        body,
      )
    }

    /* Inline styles (2026-11-23): the stylesheet injection silently failed in one
     * real page (`<style data-plugin>` absent), so the card rendered as plain
     * paragraphs. Every visible part now carries its own style object; the CSS
     * stylesheet stays as a nicer polish when it does load. */
    const S = {
      card: { display: 'flex', flexDirection: 'column', gap: '10px', width: '100%', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box', color: 'var(--dsw-alias-label-primary,#15171a)', fontSize: '15px', lineHeight: 1.55, overflowWrap: 'anywhere', wordBreak: 'break-word' },
      stem: { margin: 0, fontSize: '15px', lineHeight: 1.55, fontWeight: 600, overflowWrap: 'anywhere' },
      plain: { margin: 0, fontSize: '13px', lineHeight: 1.55, color: 'var(--dsw-alias-label-secondary,#4b5563)', overflowWrap: 'anywhere' },
      codeLine: { margin: 0, fontFamily: 'ui-monospace,SFMono-Regular,Menlo,monospace', fontSize: '12px', lineHeight: 1.45, color: 'var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))', overflowWrap: 'anywhere' },
      pathLine: { margin: 0, fontSize: '11.5px', lineHeight: 1.45, color: 'var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))', fontVariantNumeric: 'tabular-nums' },
      /* 题号 chip（#297/#315）：沿用 `.dslc-code-line` 的字体，22px 高的可点 chip；
       * padding 7 + margin-left -7 让题号文字左缘与下一行路径行文字左缘对齐。 */
      codeTag: { display: 'inline-flex', alignItems: 'center', height: '22px', boxSizing: 'border-box', alignSelf: 'center', padding: '0 7px', marginLeft: '-7px', borderRadius: '6px', lineHeight: 1, color: 'var(--dsw-alias-label-secondary,#4b5563)', cursor: 'pointer', background: 'var(--dslc-code-tag-bg, transparent)', border: 0, textAlign: 'left' },
      questionHeader: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
      questionHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px 8px', minWidth: 0, minHeight: '24px' },
      questionActions: { display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: '6px', marginLeft: 'auto', minWidth: 0 },
      toProof: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', height: '22px', boxSizing: 'border-box', alignSelf: 'center', padding: '0 10px', border: '1px solid var(--dslc-to-proof-border, var(--dsw-alias-border-l2,#d5d8dd))', borderRadius: '999px', background: 'var(--dslc-to-proof-bg, transparent)', color: 'var(--dsw-alias-label-secondary,#4b5563)', fontFamily: 'inherit', fontSize: '11.5px', lineHeight: 1, letterSpacing: '.02em', whiteSpace: 'nowrap', cursor: 'pointer' },
      code: { fontFamily: 'ui-monospace,SFMono-Regular,Menlo,monospace', fontSize: '0.92em', padding: '1px 4px', borderRadius: '5px', background: 'rgba(127,127,127,0.10)', overflowWrap: 'anywhere' },
      bold: { fontWeight: 700 },
      list: { display: 'flex', flexDirection: 'column', gap: '6px', margin: 0, padding: 0, listStyle: 'none' },
      option: { display: 'grid', gridTemplateColumns: '26px minmax(0,1fr)', alignItems: 'start', columnGap: '10px', width: '100%', maxWidth: '100%', minWidth: 0, minHeight: '48px', boxSizing: 'border-box', padding: '10px 12px', border: '1px solid rgba(127,127,127,0.28)', borderRadius: '10px', background: 'rgba(127,127,127,0.08)', overflowWrap: 'anywhere' },
      optionCorrect: { border: '1px solid var(--dsw-alias-state-success-primary,#0f7b4a)', background: 'rgba(15,123,74,0.10)' },
      review: { display: 'flex', flexDirection: 'column', gap: '4px', padding: '8px 10px', borderRadius: '8px', background: 'rgba(127,127,127,0.06)' },
      reviewNote: { margin: 0, fontSize: '12.5px', fontWeight: 600, color: 'var(--dsw-alias-state-success-primary,#0f7b4a)' },
      letter: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '26px', height: '26px', boxSizing: 'border-box', border: '1px solid rgba(127,127,127,0.32)', borderRadius: '50%', background: 'rgba(127,127,127,0.12)', color: 'var(--dsw-alias-label-secondary,#4b5563)', fontSize: '12.5px', fontWeight: 700, lineHeight: 1 },
      opttext: { minWidth: 0, fontSize: '14px', lineHeight: 1.5, overflowWrap: 'anywhere', wordBreak: 'break-word' },
      heading: { margin: 0, fontSize: '15px', lineHeight: 1.5, fontWeight: 700, overflowWrap: 'anywhere' },
      body: { margin: 0, minWidth: 0, maxWidth: '100%', fontSize: '13.5px', lineHeight: 1.6, overflowWrap: 'anywhere', wordBreak: 'break-word' },
      section: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0, maxWidth: '100%' },
      sheading: { margin: 0, fontSize: '12px', fontWeight: 700, letterSpacing: '.02em', color: 'var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))' },
      slist: { margin: 0, paddingLeft: '18px', fontSize: '13.5px', lineHeight: 1.6, minWidth: 0 },
      table: { width: '100%', maxWidth: '100%', boxSizing: 'border-box', borderCollapse: 'collapse', borderSpacing: 0, fontSize: '12.5px', lineHeight: 1.5, overflowWrap: 'anywhere', border: '1px solid rgba(127,127,127,0.22)' },
      th: { textAlign: 'left', verticalAlign: 'top', padding: '6px 8px', fontWeight: 600, background: 'rgba(127,127,127,0.08)', borderBottom: '1px solid rgba(127,127,127,0.22)', overflowWrap: 'anywhere' },
      td: { verticalAlign: 'top', padding: '6px 8px', borderTop: '1px solid rgba(127,127,127,0.14)', overflowWrap: 'anywhere' },
      def: { margin: 0, maxWidth: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '10px', background: 'rgba(127,127,127,0.10)', color: 'var(--dsw-alias-label-primary,#15171a)', font: '12.5px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace', whiteSpace: 'pre-wrap', overflowX: 'auto', overflowWrap: 'anywhere' },
      defDetails: { margin: 0, minWidth: 0, maxWidth: '100%' },
      moreDetails: { margin: 0, minWidth: 0, maxWidth: '100%', display: 'flex', flexDirection: 'column', gap: '6px' },
      detailsSummary: { cursor: 'pointer', fontSize: '12px', fontWeight: 600, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary,#4b5563)' },
      source: { margin: 0, fontSize: '11.5px', lineHeight: 1.45, color: 'var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))', overflowWrap: 'anywhere' },
      placeholder: { margin: 0, fontSize: '13px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary,#6b7280)', overflowWrap: 'anywhere' },
      fence: { display: 'flex', flexDirection: 'column', gap: '10px', width: '100%', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box', padding: '14px 16px', border: '1px solid var(--dsw-alias-border-l1,#e6e8ec)', borderRadius: '14px', background: 'var(--dsw-alias-bg-layer-2,#f7f8fa)', color: 'var(--dsw-alias-label-primary,#15171a)', overflowWrap: 'anywhere' },
      leanWrap: { width: '100%', maxWidth: '100%', boxSizing: 'border-box', border: '1px solid var(--dsw-alias-border-l1,#e6e8ec)', borderRadius: '12px', background: 'var(--dsw-alias-markdown-code-block,#f2f3f5)', overflow: 'hidden' },
      lean: { margin: 0, padding: '10px 12px', overflowX: 'auto', font: '12.5px/1.7 ui-monospace,SFMono-Regular,Menlo,monospace', whiteSpace: 'pre', color: 'var(--dsw-alias-label-primary,#15171a)' },
      sourceRoot: { display: 'flex', flexDirection: 'column', width: '100%', height: '100%', minHeight: 0, background: 'var(--dsw-alias-bg-base,#fff)', color: 'var(--dsw-alias-label-primary,#15171a)' },
      sourceToolbar: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flex: '0 0 auto', boxSizing: 'border-box', padding: '3px 10px', borderBottom: '1px solid var(--dsw-alias-border-l1,#e6e8ec)', background: 'var(--dsw-alias-bg-layer-2,#f7f8fa)', color: 'var(--dsw-alias-label-secondary,#4b5563)', fontSize: '11.5px', lineHeight: 1.4 },
      sourceMeta: { fontFamily: 'var(--dsw-font-mono,ui-monospace,monospace)', fontSize: '11px', color: 'var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))' },
      sourceCopy: { flex: '0 0 auto', padding: '1px 8px', border: '1px solid var(--dsw-alias-border-l2,#d5d8dd)', borderRadius: '6px', background: 'var(--dsw-alias-bg-base,#fff)', color: 'var(--dsw-alias-label-primary,#15171a)', font: 'inherit', cursor: 'pointer' },
      sourceCopyDisabled: { cursor: 'default', opacity: 0.6 },
      sourceEmpty: { margin: 0, padding: '18px 12px', color: 'var(--dsw-alias-label-secondary,#4b5563)', textAlign: 'center', fontSize: '12.5px', lineHeight: 1.6 },
      sourceScroll: { flex: 1, minHeight: 0, position: 'relative', overflowY: 'auto', font: '12.5px/1.7 ui-monospace,SFMono-Regular,Menlo,monospace' },
      sourceLines: { display: 'flex', flexDirection: 'column', minWidth: 'max-content', padding: '8px 0' },
      sourceLine: { display: 'flex', alignItems: 'flex-start', minHeight: '1.7em' },
      sourceLineFlash: { background: 'rgba(255,206,84,0.25)' },
      sourceNo: { flex: '0 0 auto', boxSizing: 'border-box', padding: '0 12px 0 10px', textAlign: 'right', color: 'var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#9aa0a6))', userSelect: 'none' },
      sourceText: { flex: '1 1 auto', minWidth: 0, paddingRight: '12px', whiteSpace: 'inherit' },
      hlKw: { color: 'var(--dsw-alias-state-business-primary,#0b57d0)', fontWeight: 600 },
      hlTactic: { color: 'var(--dsw-alias-state-warn-primary,#9a5b00)' },
      hlType: { color: 'var(--dsw-alias-label-primary,#15171a)', fontWeight: 600 },
      hlStr: { color: 'var(--dsw-alias-state-success-primary,#0f7b4a)' },
      hlCom: { color: 'var(--dsw-alias-label-tertiary,#6b7280)', fontStyle: 'italic' },
      hlNum: { color: 'var(--dsw-alias-label-secondary,#4b5563)' },
      hlOp: { color: 'var(--dsw-alias-label-secondary,#4b5563)' },
      sourcePanel: { display: 'flex', flexDirection: 'column', gap: '6px', flex: '0 0 auto', maxHeight: '44%', overflowY: 'auto', boxSizing: 'border-box', padding: '8px 12px 10px', borderTop: '1px solid var(--dsw-alias-border-l1,#e6e8ec)', background: 'var(--dsw-alias-bg-layer-2,#f7f8fa)' },
      sourcePanelHead: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', minWidth: 0, fontSize: '11.5px', color: 'var(--dsw-alias-label-secondary,#4b5563)' },
      sourcePanelBody: { display: 'flex', flexDirection: 'column', gap: '5px', minWidth: 0 },
      sourcePanelLineStyle: { fontWeight: 700, color: 'var(--dsw-alias-label-primary,#15171a)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
      sourcePanelDecl: { fontWeight: 600, color: 'var(--dsw-alias-label-primary,#15171a)', overflowWrap: 'anywhere' },
      sourceGoalHead: { margin: 0, fontSize: '10.5px', fontWeight: 700, color: 'var(--dsw-alias-label-tertiary,#6b7280)' },
      sourceHint: { margin: 0, color: 'var(--dsw-alias-label-secondary,#4b5563)', overflowWrap: 'anywhere' },
      sourceGoal: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0, padding: '5px 0' },
      sourceHyp: { display: 'flex', gap: '5px', minWidth: 0, alignItems: 'baseline', overflowWrap: 'anywhere' },
      sourceHypName: { flex: 'none', fontWeight: 600 },
      sourceHypTy: { minWidth: 0, fontFamily: 'var(--dsw-font-mono,ui-monospace,monospace)', fontSize: '12px', overflowWrap: 'anywhere' },
      sourceGoalText: { display: 'flex', gap: '5px', minWidth: 0, alignItems: 'baseline' },
      sourceTurnstile: { flex: 'none', color: 'var(--dsw-alias-label-secondary,#4b5563)' },
      sourceGoalTy: { minWidth: 0, fontFamily: 'var(--dsw-font-mono,ui-monospace,monospace)', fontSize: '12px', fontWeight: 600, overflowWrap: 'anywhere' },
      sourceDiag: { margin: 0, color: 'var(--dsw-alias-state-error-primary,#c4553d)', overflowWrap: 'anywhere' },
      /* proof cards (#299): explicit controls, in-card step input, feedback (#318). */
      proofHead: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', minWidth: 0 },
      proofId: { fontFamily: 'var(--dsw-font-mono,ui-monospace,monospace)', fontSize: '11px', color: 'var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))' },
      proofStateBadge: { display: 'inline-flex', alignItems: 'center', padding: '0 7px', borderRadius: '999px', border: '1px dashed var(--dsw-alias-state-warn-primary,#9a5b00)', background: 'rgba(154,91,0,.08)', color: 'var(--dsw-alias-state-warn-primary,#9a5b00)', fontSize: '10.5px', lineHeight: '17px', whiteSpace: 'nowrap' },
      proofSource: { margin: 0, fontSize: '11.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))', overflowWrap: 'anywhere' },
      chip: { display: 'inline-flex', alignItems: 'center', padding: '0 7px', borderRadius: '999px', border: '1px solid var(--dsw-alias-border-l1,#e6e8ec)', background: 'var(--dsw-alias-bg-base,#fff)', color: 'var(--dsw-alias-label-secondary,#4b5563)', fontSize: '10.5px', lineHeight: '17px', whiteSpace: 'nowrap' },
      chipProof: { color: 'var(--dsw-alias-state-business-primary,#0b57d0)', borderColor: 'var(--dsw-alias-state-business-primary,#0b57d0)' },
      chipOpen: { color: 'var(--dsw-alias-state-warn-primary,#9a5b00)', borderColor: 'var(--dsw-alias-state-warn-primary,#9a5b00)' },
      chipOk: { color: 'var(--dsw-alias-state-success-primary,#0f7b4a)', borderColor: 'var(--dsw-alias-state-success-primary,#0f7b4a)' },
      chipBad: { color: 'var(--dsw-alias-state-error-primary,#c4553d)', borderColor: 'var(--dsw-alias-state-error-primary,#c4553d)' },
      chipNote: { color: 'var(--dsw-alias-label-secondary,#4b5563)', borderColor: 'var(--dsw-alias-border-l2,#d5d8dd)', background: 'var(--dsw-alias-bg-layer-2,#f7f8fa)' },
      chipSkip: { color: 'var(--dsw-alias-label-secondary,#4b5563)', borderColor: 'var(--dsw-alias-border-l2,#d5d8dd)' },
      goalSection: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 },
      goalBlock: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0, padding: '6px 0' },
      goalHead: { margin: 0, fontSize: '10.5px', fontWeight: 700, color: 'var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))' },
      hyps: { display: 'flex', flexDirection: 'column', gap: '1px', minWidth: 0 },
      hyp: { display: 'flex', gap: '5px', minWidth: 0, alignItems: 'baseline', overflowWrap: 'anywhere' },
      hypName: { flex: 'none', fontWeight: 600 },
      hypSep: { flex: 'none', color: 'var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))' },
      hypTy: { minWidth: 0, fontFamily: 'var(--dsw-font-mono,ui-monospace,monospace)', fontSize: '12px', overflowWrap: 'anywhere' },
      goalText: { display: 'flex', gap: '5px', minWidth: 0, alignItems: 'baseline' },
      turnstile: { flex: 'none', color: 'var(--dsw-alias-label-secondary,#4b5563)' },
      goalTy: { minWidth: 0, fontFamily: 'var(--dsw-font-mono,ui-monospace,monospace)', fontSize: '12px', fontWeight: 600, overflowWrap: 'anywhere' },
      tactics: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 },
      tacticList: { display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 },
      tacticRow: { display: 'flex', gap: '6px', alignItems: 'flex-start', minWidth: 0 },
      tacticNo: { flex: 'none', minWidth: '16px', textAlign: 'right', color: 'var(--dsw-alias-label-tertiary,#6b7280)', fontFamily: 'var(--dsw-font-mono,ui-monospace,monospace)', fontSize: '11px', lineHeight: 1.6 },
      proofActionsWrap: { display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0, marginTop: '2px' },
      proofInput: { width: '100%', boxSizing: 'border-box', resize: 'vertical', minHeight: '44px', padding: '8px 10px', border: '1px solid var(--dsw-alias-border-l1,#e6e8ec)', borderRadius: '8px', background: 'var(--dsw-alias-bg-base,#fff)', color: 'var(--dsw-alias-label-primary,#15171a)', fontFamily: 'inherit', fontSize: '13px', lineHeight: 1.45 },
      proofButtons: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
      proofButton: { display: 'inline-flex', alignItems: 'center', minHeight: '28px', boxSizing: 'border-box', padding: '0 10px', border: '1px solid var(--dsw-alias-border-l2,#d5d8dd)', borderRadius: '999px', background: 'transparent', color: 'var(--dsw-alias-label-primary,#15171a)', fontFamily: 'inherit', fontSize: '12px', lineHeight: 1.4, cursor: 'pointer', whiteSpace: 'nowrap' },
      proofButtonPrimary: { display: 'inline-flex', alignItems: 'center', minHeight: '28px', boxSizing: 'border-box', padding: '0 10px', border: '1px solid var(--dsw-alias-state-business-primary,#0b57d0)', borderRadius: '999px', background: 'transparent', color: 'var(--dsw-alias-state-business-primary,#0b57d0)', fontFamily: 'inherit', fontSize: '12px', lineHeight: 1.4, cursor: 'pointer', whiteSpace: 'nowrap' },
      hints: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 },
      hint: { margin: 0, padding: '6px 9px', borderRadius: '8px', border: '1px dashed var(--dsw-alias-border-l1,#e6e8ec)', background: 'var(--dsw-alias-bg-base,rgba(127,127,127,.06))', fontSize: '12.5px', lineHeight: 1.5, overflowWrap: 'anywhere' },
      diagnostics: { display: 'flex', flexDirection: 'column', gap: '5px', minWidth: 0 },
      diag: { display: 'flex', flexDirection: 'column', gap: '2px', margin: 0, padding: '7px 10px', border: '1px solid var(--dsw-alias-state-error-primary,#c4553d)', borderRadius: '8px', background: 'rgba(196,85,61,0.07)', minWidth: 0 },
      diagCode: { margin: 0, fontFamily: 'var(--dsw-font-mono,ui-monospace,monospace)', fontSize: '10.5px', lineHeight: 1.45, color: 'var(--dsw-alias-state-error-primary,#c4553d)', overflowWrap: 'anywhere' },
      diagMsg: { margin: 0, fontSize: '12.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-primary,#15171a)', overflowWrap: 'anywhere' },
      diagHint: { margin: 0, fontSize: '11.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary,#4b5563)', overflowWrap: 'anywhere' },
      diagDetails: { margin: 0, minWidth: 0 },
      diagDetailsSummary: { cursor: 'pointer', fontSize: '11px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary,#4b5563)', userSelect: 'none' },
      diagDetailsBody: { margin: '4px 0 0', padding: '6px 8px', borderRadius: '6px', background: 'var(--dsw-alias-bg-layer-2,#f7f8fa)', fontFamily: 'var(--dsw-font-mono,ui-monospace,monospace)', fontSize: '11px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary,#4b5563)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
      suggestions: { display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 },
      suggestion: { display: 'flex', flexDirection: 'column', gap: '4px', padding: '7px 10px', border: '1px solid var(--dsw-alias-state-business-primary,#0b57d0)', borderRadius: '8px', background: 'rgba(11,87,208,0.05)', minWidth: 0 },
      suggestionStep: { margin: 0, fontFamily: 'var(--dsw-font-mono,ui-monospace,monospace)', fontSize: '12.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-primary,#15171a)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
      suggestionWhy: { margin: 0, fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary,#4b5563)', overflowWrap: 'anywhere' },
      /* #366：待执行计划块（虚线框，比 suggestion 更轻；CSS 规则同款，内联兜底）。 */
      pendingPlan: { display: 'flex', flexDirection: 'column', gap: '4px', padding: '8px 10px', border: '1px dashed var(--dsw-alias-state-business-primary,#0b57d0)', borderRadius: '8px', background: 'rgba(11,87,208,0.04)', minWidth: 0 },
      pendingPlanText: { margin: 0, fontFamily: 'var(--dsw-font-mono,ui-monospace,monospace)', fontSize: '12.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-primary,#15171a)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
      pendingPlanGoal: { margin: 0, fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary,#4b5563)', overflowWrap: 'anywhere' },
      pendingPlanStatus: { margin: 0, fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary,#4b5563)', overflowWrap: 'anywhere' },
      hintSuggestion: { margin: 0, minWidth: 0 },
      hintSuggestionSummary: { cursor: 'pointer', fontSize: '11.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary,#4b5563)', userSelect: 'none' },
      consult: { display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 },
      consultReject: { margin: 0, fontSize: '11.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-tertiary,#6b7280)', overflowWrap: 'anywhere' },
      confirmActions: { display: 'flex', flexWrap: 'wrap', gap: '6px', minWidth: 0 },
      goalMeta: { margin: 0, fontSize: '11px', lineHeight: 1.45, color: 'var(--dsw-alias-label-tertiary,#6b7280)', overflowWrap: 'anywhere' },
      goalNote: { margin: 0, fontSize: '12.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary,#4b5563)', overflowWrap: 'anywhere' },
      cardStateNotice: { margin: 0, fontSize: '11.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-tertiary,#6b7280)', overflowWrap: 'anywhere' },
      goalEmpty: { margin: 0, fontSize: '12.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary,#4b5563)' },
      progressHead: { display: 'flex', flexDirection: 'column', gap: '4px' },
      statsGrid: { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: '8px' },
      stat: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px', padding: '8px 4px', border: '1px solid rgba(127,127,127,0.25)', borderRadius: '10px', background: 'rgba(127,127,127,0.06)', minWidth: 0 },
      statValue: { fontSize: '17px', fontWeight: 700, lineHeight: 1.1 },
      statLabel: { fontSize: '10.5px', color: 'var(--dsw-alias-label-secondary,#4b5563)', whiteSpace: 'nowrap' },
      mapLine: { margin: 0, fontSize: '11.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary,#4b5563)', overflowWrap: 'anywhere' },
      chapterList: { display: 'flex', flexDirection: 'column', gap: '6px' },
      chapterRow: { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 72px 36px', alignItems: 'center', columnGap: '8px', fontSize: '12px' },
      chapterName: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
      bar: { display: 'block', height: '6px', borderRadius: '999px', background: 'rgba(127,127,127,0.18)', overflow: 'hidden' },
      barFill: { display: 'block', height: '100%', borderRadius: '999px', background: 'var(--dsw-alias-state-business-primary,#0b57d0)' },
      chapterPct: { textAlign: 'right', fontSize: '11px', color: 'var(--dsw-alias-label-secondary,#4b5563)' },
      heatList: { display: 'flex', flexDirection: 'column', gap: '5px' },
      heatRow: { display: 'grid', gridTemplateColumns: 'minmax(72px,0.9fr) minmax(0,1.6fr)', gap: '8px', alignItems: 'center' },
      heatName: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary,#4b5563)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      heatCells: { display: 'flex', flexWrap: 'wrap', gap: '3px' },
      cell: { display: 'inline-block', width: '14px', height: '14px', borderRadius: '4px', background: 'rgba(127,127,127,0.16)' },
      cellLevels: [
        { background: 'rgba(127,127,127,0.16)' },
        { background: '#f3c76b' },
        { background: '#8fb8f0' },
        { background: '#4f83d6' },
        { background: '#0f7b4a' },
      ],
      legend: { display: 'flex', flexWrap: 'wrap', gap: '8px', fontSize: '10px', color: 'var(--dsw-alias-label-secondary,#6b7280)', margin: 0 },
      legendItem: { display: 'inline-flex', alignItems: 'center', gap: '3px' },
      hotList: { display: 'flex', flexDirection: 'column', gap: '5px' },
      hotRow: { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto 64px', gap: '8px', alignItems: 'center', fontSize: '12px' },
      hotName: { fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      hotReason: { fontSize: '10px', color: 'var(--dsw-alias-state-warn-primary,#9a5b00)', background: 'rgba(154,91,0,0.10)', padding: '1px 6px', borderRadius: '999px', whiteSpace: 'nowrap' },
      recentRow: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' },
      dots: { display: 'inline-flex', gap: '3px', flexWrap: 'wrap' },
      dot: { display: 'inline-block', width: '10px', height: '10px', borderRadius: '50%' },
      dotOk: { background: '#0f7b4a' },
      dotMiss: { background: '#c4553d' },
      openHint: { margin: 0, padding: '8px 10px', borderRadius: '8px', border: '1px dashed rgba(127,127,127,0.32)', background: 'rgba(127,127,127,0.06)', color: 'var(--dsw-alias-label-secondary,#4b5563)', fontSize: '12.5px', lineHeight: 1.5, overflowWrap: 'anywhere' },
      codeHint: { margin: 0, padding: '8px 10px', borderRadius: '8px', border: '1px dashed rgba(127,127,127,0.32)', background: 'rgba(127,127,127,0.06)', color: 'var(--dsw-alias-label-secondary,#4b5563)', fontSize: '12.5px', lineHeight: 1.5, overflowWrap: 'anywhere' },
      codeMeta: { margin: 0, fontSize: '11.5px', lineHeight: 1.45, color: 'var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))', overflowWrap: 'anywhere' },
      panel: { display: 'flex', flexDirection: 'column', gap: '10px', width: '100%', maxWidth: '100%', minWidth: 0, minHeight: '100%', boxSizing: 'border-box', padding: '12px', color: 'var(--dsw-alias-label-primary,#15171a)', fontSize: '13.5px', lineHeight: 1.55, overflowWrap: 'anywhere', wordBreak: 'break-word' },
      panelMeta: { margin: 0, fontSize: '11.5px', lineHeight: 1.45, color: 'var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))' },
      panelTitle: { margin: 0, fontSize: '15px', lineHeight: 1.45, fontWeight: 700, overflowWrap: 'anywhere' },
      panelPrompt: { margin: 0, fontSize: '13px', lineHeight: 1.55, color: 'var(--dsw-alias-label-secondary,#4b5563)' },
      panelHints: { margin: 0, paddingLeft: '18px', fontSize: '12.5px', lineHeight: 1.55 },
      panelEditor: { display: 'block', width: '100%', maxWidth: '100%', minWidth: 0, minHeight: '220px', boxSizing: 'border-box', padding: '10px', border: '1px solid rgba(127,127,127,0.28)', borderRadius: '10px', background: 'rgba(127,127,127,0.08)', color: 'var(--dsw-alias-label-primary,#15171a)', fontFamily: 'ui-monospace,SFMono-Regular,Menlo,monospace', fontSize: '12.5px', lineHeight: 1.6, tabSize: 2, resize: 'vertical', whiteSpace: 'pre', overflow: 'auto' },
      panelToolbar: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' },
      panelRun: { minHeight: '32px', boxSizing: 'border-box', padding: '5px 12px', borderRadius: '8px', border: '1px solid var(--dsw-alias-state-business-primary,#0b57d0)', background: 'var(--dsw-alias-state-business-primary,#0b57d0)', color: '#fff', font: '600 12.5px/1.2 inherit', cursor: 'pointer' },
      panelButton: { minHeight: '32px', boxSizing: 'border-box', padding: '5px 12px', borderRadius: '8px', border: '1px solid rgba(127,127,127,0.28)', background: 'transparent', color: 'var(--dsw-alias-label-secondary,#4b5563)', font: '12.5px/1.2 inherit', cursor: 'pointer' },
      panelOpenButton: { minHeight: '32px', boxSizing: 'border-box', padding: '5px 12px', borderRadius: '8px', border: '1px solid rgba(127,127,127,0.28)', background: 'rgba(127,127,127,0.06)', color: 'var(--dsw-alias-label-primary,#15171a)', font: '600 12.5px/1.2 inherit', cursor: 'pointer' },
      panelHint: { margin: 0, fontSize: '11.5px', lineHeight: 1.45, color: 'var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))' },
      panelResult: { display: 'flex', flexDirection: 'column', gap: '5px', padding: '10px 12px', borderRadius: '10px', border: '1px solid rgba(127,127,127,0.28)', background: 'rgba(127,127,127,0.06)', fontSize: '12.5px', lineHeight: 1.55 },
      panelResultPass: { borderColor: 'var(--dsw-alias-state-success-primary,#0f7b4a)', background: 'rgba(15,123,74,.10)' },
      panelResultFail: { borderColor: 'var(--dsw-alias-state-danger-primary,#c4553d)', background: 'rgba(196,85,61,.08)' },
      panelResultError: { borderColor: 'var(--dsw-alias-state-warn-primary,#9a5b00)', background: 'rgba(154,91,0,.08)' },
      panelResultTitle: { margin: 0, fontWeight: 700, fontSize: '13px', lineHeight: 1.4 },
      panelLine: { margin: 0, overflowWrap: 'anywhere' },
      panelDiag: { margin: 0, paddingLeft: '16px', fontSize: '12px', lineHeight: 1.5 },
      panelPlaceholder: { margin: 0, fontSize: '12.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary,#6b7280)' },
      optionPick: { cursor: 'pointer' },
      optionPicked: { borderColor: 'var(--dsw-alias-state-business-primary,#0b57d0)', background: 'rgba(11,87,208,0.08)' },
    }

    function cardShell(kind, children) {
      return h('div', {
        className: 'dslc-card',
        'data-learn-card': kind,
        'data-kind': kind,
        role: 'group',
        style: S.card,
      }, children)
    }

    /* ------------------------------------------------------------- renderers */

    function questionCard(payload, onPick, picked, t, onHint, inputActions) {
      const code = textOf(payload.code)
      const stem = textOf(payload.stem) !== '' ? textOf(payload.stem) : textOf(payload.prompt)
      const plain = textOf(payload.plain)
      const options = normalizeOptions(payload.options)
      const questionKind = textOf(payload.questionKind)
      const review = payload.review === true
      const correctKey = textOf(payload.correctKey)
      const reviewWhy = textOf(payload.why)
      const pathInfo = isRecord(payload.path) ? payload.path : null
      /* #316：路径行只渲染一层统一编号：`章 · 单元 · 第 x/y 题`（与
       * quiz-proxy 的 `formatPathLine` 同口径）；不再叠「第 x/y 关 · 本关 … 题 ·
       * 单元 …」。`payload.path` 对象仍保留完整字段（level 等供别处消费）。 */
      const pathParts = []
      if (pathInfo !== null && pathInfo.mode === 'sequential') {
        const chapter = textOf(pathInfo.chapter)
        const unit = textOf(pathInfo.unit)
        if (chapter !== '') pathParts.push(chapter)
        if (unit !== '') pathParts.push(unit)
        const questionIndex = Number(pathInfo.questionIndex) || 0
        const questionTotal = Number(pathInfo.questionTotal) || 0
        if (questionIndex > 0 && questionTotal > 0) pathParts.push('第 ' + questionIndex + '/' + questionTotal + ' 题')
      }
      const pathText = pathParts.join(' · ')
      const open = options.length === 0 && questionKind !== '' && questionKind !== 'choice'
      const clickable = !review && typeof onPick === 'function'
      const openHint = open
        ? h('p', { className: 'dslc-open-hint', key: 'open-hint', style: S.openHint },
          t !== undefined && typeof t === 'function' ? t('openAnswerHint', '直接在输入框写下你的回答，不用选字母。') : '直接在输入框写下你的回答，不用选字母。')
        : null
      /* 题号 = 题目 tag 按钮（#297）：点一下只往输入框插一行 `> <题号>`（composer 的
       * quote 座位负责 `> ` 前缀，模型看到的就是 `> <题号>`），**不发送**。没有 composer
       * 座位时保持纯文本（卡片仍是 display-only，不出现死控件）。 */
      const tagSeat = isRecord(inputActions) && typeof inputActions.insertQuote === 'function'
      const canTag = code !== '' && tagSeat
      const tagTitle = t !== undefined && typeof t === 'function'
        ? t('questionTagTitle', '点一下，把这道题的 tag 插到输入框（只插入，不发送）')
        : '点一下，把这道题的 tag 插到输入框（只插入，不发送）'
      const codeNode = code === ''
        ? null
        : canTag
          ? h('button', {
            className: 'dslc-code-line dslc-code-tag',
            key: 'code',
            type: 'button',
            title: tagTitle,
            'aria-label': tagTitle,
            'data-tag': 'question',
            style: Object.assign({}, S.codeLine, S.codeTag),
            onClick: () => {
              /* insertQuote 自己会加 Markdown 引用前缀；传题号本身，不传 `> `。 */
              try { inputActions.insertQuote(code) } catch (error) { /* composer unavailable: stay display-only */ }
            },
          }, code)
          : h('p', { className: 'dslc-code-line', key: 'code', style: S.codeLine }, code)
      /* 给点提示（#351）：一个求助出口、不是答案——放到题卡头「转证明」旁边，
       * 共用 .dslc-to-proof 幽灵 pill 样式；发「给点提示」→ 快路径 explain → 知识卡；
       * 不判卷、不标记任何选项。只在可点选择题上出现（无 composer 座位、回看卡、
       * 已点选字母时 onHint 为 null，不出现）；空题号时仍可出现。 */
      const hintTitle = t !== undefined && typeof t === 'function'
        ? t('hintTitle', '给点提示：发送「给点提示」走快路径 explain，显示知识卡（不判卷、不记答案）')
        : '给点提示：发送「给点提示」走快路径 explain，显示知识卡（不判卷、不记答案）'
      const hintNode = options.length > 0 && !review && typeof onHint === 'function'
        ? h('button', {
          className: 'dslc-to-proof',
          key: 'hint',
          type: 'button',
          'data-action': 'hint',
          title: hintTitle,
          'aria-label': t !== undefined && typeof t === 'function'
            ? t('hintAriaLabel', '给点提示，显示知识卡')
            : '给点提示，显示知识卡',
          style: S.toProof,
          onClick: onHint,
        }, t !== undefined && typeof t === 'function' ? t('dontKnowLabel', '给点提示') : '给点提示')
        : null
      /* #314：【转证明】只发动作 tag（不再发自由文本「证明题」）。只在真正可点的
       * 选择题卡上出现：有选项、非回看、未点选字母、有题号、有 composer 座位。 */
      const proofSeat = isRecord(inputActions)
        && typeof inputActions.setDraft === 'function'
        && typeof inputActions.submit === 'function'
      const canProof = options.length > 0 && !review && picked === null && code !== '' && proofSeat
      const toProofTitle = t !== undefined && typeof t === 'function'
        ? t('toProofHint', '动作 tag 走快路径，引擎挑与这道题对应的证明题（同 source 行优先；当前选择题不丢）')
        : '动作 tag 走快路径，引擎挑与这道题对应的证明题（同 source 行优先；当前选择题不丢）'
      const toProofNode = canProof
        ? h('button', {
          className: 'dslc-to-proof',
          key: 'to-proof',
          type: 'button',
          'data-action': 'to-proof',
          title: toProofTitle,
          'aria-label': toProofTitle,
          style: S.toProof,
          onClick: () => {
            try {
              inputActions.setDraft('> ' + code + ' · 转证明题')
              inputActions.submit()
            } catch (error) { /* composer unavailable: stay display-only */ }
          },
        }, t !== undefined && typeof t === 'function' ? t('toProof', '转证明') : '转证明')
        : null
      const actionButtons = [hintNode, toProofNode].filter((node) => node !== null && node !== undefined)
      const actionsNode = actionButtons.length > 0
        ? h('div', { className: 'dslc-question-actions', key: 'actions', style: S.questionActions }, actionButtons)
        : null
      const headNode = codeNode === null && actionsNode === null
        ? null
        : h('div', { className: 'dslc-question-head', key: 'head', style: S.questionHead }, [codeNode, actionsNode])
      const pathNode = pathText !== ''
        ? h('p', { className: 'dslc-path-line', key: 'path', style: S.pathLine }, pathText)
        : null
      /* #315/#351：头两行——第一行题号 chip + 右端动作组 [给点提示][转证明]，第二行路径行紧贴其下 2px（与题干间距仍由卡片主 gap 给）。 */
      const headerNode = headNode === null && pathNode === null
        ? null
        : h('div', { className: 'dslc-question-header', key: 'header', style: S.questionHeader }, [headNode, pathNode])
      return cardShell('question', [
        headerNode,
        stem !== '' ? h('p', { className: 'dslc-stem', key: 'stem', style: S.stem }, inlineNodes(stem)) : null,
        plain !== '' ? h('p', { className: 'dslc-plain', key: 'plain', style: S.plain }, inlineNodes(plain)) : null,
        openHint,
        options.length > 0
          ? h('ul', { className: 'dslc-options', key: 'options', style: S.list },
            options.map((option, index) => {
              const active = clickable && picked === null && !review
              const isCorrect = review && correctKey !== '' && option.key === correctKey
              return h('li', {
                className: isCorrect ? 'dslc-opt dslc-opt-correct' : 'dslc-opt',
                key: 'option-' + index,
                'data-letter': option.key,
                'data-pickable': active ? '1' : undefined,
                'data-picked': picked === option.key ? '1' : undefined,
                role: active ? 'button' : undefined,
                tabIndex: active ? 0 : undefined,
                'aria-label': active ? '发送选项 ' + option.key : undefined,
                style: isCorrect
                  ? Object.assign({}, S.option, S.optionCorrect)
                  : picked === option.key
                    ? Object.assign({}, S.option, S.optionPick, S.optionPicked)
                    : active ? Object.assign({}, S.option, S.optionPick) : S.option,
                onClick: active ? () => onPick(option.key) : undefined,
                onKeyDown: active ? (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onPick(option.key)
                  }
                } : undefined,
              },
              h('span', { className: 'dslc-letter', style: S.letter }, option.key),
              h('span', { className: 'dslc-opttext', style: S.opttext }, inlineNodes(option.text)))
            }))
          : null,
        review
          ? h('div', { className: 'dslc-review', key: 'review', style: S.review },
            h('p', { className: 'dslc-review-note', style: S.reviewNote },
              '回看 · ' + (correctKey !== '' ? '正确答案 ' + correctKey : '开放题') + '（不计分）'),
            reviewWhy !== ''
              ? h('p', { className: 'dslc-plain', style: S.plain },
                (t !== undefined && typeof t === 'function' ? t('whyLabel', '解析') : '解析') + '：',
                inlineNodes(reviewWhy))
              : null)
          : null,
      ])
    }

    /**
     * Every engine knowledge-card section, in engine order: heading + paragraph
     * text and/or list items. Text always goes through {@link inlineNodes} so
     * inline code/bold keeps rendering; long cards simply flow and the chat
     * scrolls instead of dropping content.
     */
    function knowledgeSections(t, sections) {
      return sections.map((entry, index) => {
        const body = []
        if (entry.text !== '') {
          body.push(h('p', { className: 'dslc-ptext', key: 'text', style: S.body }, inlineNodes(entry.text)))
        }
        if (entry.items.length > 0) {
          body.push(h('ul', { className: 'dslc-slist', key: 'items', style: S.slist }, entry.items.map((item, itemIndex) =>
            h('li', { key: 'item-' + itemIndex }, inlineNodes(item)))))
        }
        if (entry.rows.length > 0) {
          const header = entry.columns.length > 0
            ? h('thead', { key: 'head' }, h('tr', {}, entry.columns.map((column, columnIndex) =>
              h('th', { key: 'th-' + columnIndex, style: S.th }, inlineNodes(column)))))
            : null
          body.push(h('table', { className: 'dslc-table', key: 'table', style: S.table }, [
            header,
            h('tbody', { key: 'body' }, entry.rows.map((row, rowIndex) =>
              h('tr', { key: 'row-' + rowIndex }, row.map((cell, cellIndex) =>
                h('td', { key: 'cell-' + cellIndex, style: S.td }, inlineNodes(cell)))))),
          ]))
        }
        return entry.heading !== ''
          ? section(t, 'section-' + index, entry.heading, body)
          : h('div', { className: 'dslc-section', key: 'section-' + index, style: S.section }, body)
      })
    }

    /**
     * #343：知识卡 `sections[]` 默认精简。前 2 段照旧直接渲染；第 3 段起整体
     * 折进原生 `<details class="dslc-more-details">`（summary 写「展开其余 N 段」），
     * 内容仍在 DOM、保持引擎顺序，点击或键盘可展开；≤2 段的小卡不折。
     */
    function knowledgeSectionBlocks(t, sections) {
      const shown = sections.slice(0, KNOWLEDGE_SECTION_PREVIEW)
      const folded = sections.slice(KNOWLEDGE_SECTION_PREVIEW)
      const nodes = knowledgeSections(t, shown)
      if (folded.length === 0) return nodes
      nodes.push(h('details', { className: 'dslc-more-details', key: 'more-sections', style: S.moreDetails },
        h('summary', { className: 'dslc-more-summary', style: S.detailsSummary },
          fillVars(t('knowledgeMoreToggle', '展开其余 {n} 段'), { n: folded.length })),
        knowledgeSections(t, folded)))
      return nodes
    }

    /* 知识卡的可选「演示/图示」块（#316）：纯内联 SVG，不用 emoji、不引外部资源。
     * 数据契约（`cards.json` 的 `demo`）：`kind: "sup-ladder"`，
     * `{caption, setLabel, bounds: [{label, note, least?}]}`；`kind: "order-iso-sup"`
     * （#341，2026-12-18）：`{caption}`，画 orderIso_isSup 保上确界的直观图；
     * 缺 `demo` 的卡不渲染空框。 */
    function knowledgeDemo(t, demo) {
      if (!isRecord(demo)) return null
      const kind = textOf(demo.kind)
      const caption = textOf(demo.caption)
      const label = caption !== '' ? caption : '图示'
      /* 序同构保上确界（#341，2026-12-18 用户：「图像演示 orderIso_isSup 想表达的东西」）：
       * 左原域 (α,r)、右像域 (β,s)，绿点 = 确界 b 与 f b，虚线 a₀↦c 来自满射 + 序反射。 */
      if (kind === 'order-iso-sup') {
        const ink = 'var(--dsw-alias-label-primary,#15171a)'
        const muted = 'var(--dsw-alias-label-secondary,#6b7280)'
        const faint = 'var(--dsw-alias-border-l2,#d5d8dd)'
        const green = 'var(--dsw-alias-state-success-primary,#0f7b4a)'
        const paper = 'var(--dsw-alias-bg-layer-1,#fff)'
        const serif = 'STIX Two Text, Times New Roman, serif'
        const rows = [
          h('defs', { key: 'defs' }, [
            h('marker', { key: 'green', id: 'dslc-iso-arrow', markerWidth: 7, markerHeight: 7, refX: 6, refY: 3.5, orient: 'auto' },
              h('path', { d: 'M0,0 L7,3.5 L0,7 Z', fill: green })),
            h('marker', { key: 'muted', id: 'dslc-iso-arrow-muted', markerWidth: 7, markerHeight: 7, refX: 6, refY: 3.5, orient: 'auto' },
              h('path', { d: 'M0,0 L7,3.5 L0,7 Z', fill: muted })),
          ]),
          h('text', { key: 'lt', x: 16, y: 23, fontSize: 12.5, fill: muted, fontWeight: 600 }, '原域 (α, r)'),
          h('text', { key: 'ct', x: 310, y: 23, fontSize: 12.5, fill: ink, fontWeight: 600, textAnchor: 'middle' }, 'f : α → β'),
          h('text', { key: 'rt', x: 388, y: 23, fontSize: 12.5, fill: muted, fontWeight: 600 }, '像域 (β, s)'),
          h('text', { key: 'ct2', x: 310, y: 46, fontSize: 11.5, fill: green, fontWeight: 600, textAnchor: 'middle' }, 'f 保上确界'),
          h('rect', { key: 'lp', x: 6, y: 34, width: 256, height: 184, rx: 10, fill: 'none', stroke: faint, strokeWidth: 1.2, strokeDasharray: '4 3' }),
          h('rect', { key: 'rp', x: 358, y: 34, width: 256, height: 184, rx: 10, fill: 'none', stroke: faint, strokeWidth: 1.2, strokeDasharray: '4 3' }),
          h('line', { key: 'e1', x1: 77, y1: 160, x2: 106, y2: 138, stroke: muted, strokeWidth: 1.3 }),
          h('line', { key: 'e2', x1: 169, y1: 160, x2: 130, y2: 138, stroke: muted, strokeWidth: 1.3 }),
          h('line', { key: 'e3', x1: 134, y1: 113, x2: 201, y2: 84, stroke: green, strokeWidth: 1.3, strokeDasharray: '4 3' }),
          h('line', { key: 'e4', x1: 425, y1: 159, x2: 454, y2: 138, stroke: muted, strokeWidth: 1.3 }),
          h('line', { key: 'e5', x1: 511, y1: 159, x2: 482, y2: 138, stroke: muted, strokeWidth: 1.3 }),
          h('line', { key: 'e6', x1: 482, y1: 112, x2: 557, y2: 84, stroke: green, strokeWidth: 1.3, strokeDasharray: '4 3' }),
          h('line', { key: 'm1', x1: 230, y1: 74, x2: 553, y2: 74, stroke: green, strokeWidth: 1.3, strokeDasharray: '5 4', markerEnd: 'url(#dslc-iso-arrow)' }),
          h('text', { key: 'm1t', x: 310, y: 65, fontSize: 11.5, fill: green, textAnchor: 'middle' }, 'f a₀ = c'),
          h('line', { key: 'm2', x1: 136, y1: 126, x2: 449, y2: 126, stroke: muted, strokeWidth: 1.3, strokeDasharray: '5 4', markerEnd: 'url(#dslc-iso-arrow-muted)' }),
          h('text', { key: 'm2t', x: 310, y: 117, fontSize: 11.5, fill: muted, textAnchor: 'middle' }, 'b ↦ f b'),
          h('circle', { key: 'n-a1', cx: 66, cy: 172, r: 15, fill: paper, stroke: muted, strokeWidth: 1.5 }),
          h('text', { key: 't-a1', x: 66, y: 177, fontSize: 13, textAnchor: 'middle', fill: ink, fontFamily: serif, fontStyle: 'italic' }, 'a₁'),
          h('circle', { key: 'n-a2', cx: 180, cy: 172, r: 15, fill: paper, stroke: muted, strokeWidth: 1.5 }),
          h('text', { key: 't-a2', x: 180, y: 177, fontSize: 13, textAnchor: 'middle', fill: ink, fontFamily: serif, fontStyle: 'italic' }, 'a₂'),
          h('circle', { key: 'n-b', cx: 118, cy: 126, r: 16, fill: green, stroke: green, strokeWidth: 1.5 }),
          h('text', { key: 't-b', x: 118, y: 131, fontSize: 14, textAnchor: 'middle', fill: '#fff', fontFamily: serif, fontStyle: 'italic', fontWeight: 700 }, 'b'),
          h('circle', { key: 'n-a0', cx: 214, cy: 74, r: 14, fill: paper, stroke: green, strokeWidth: 1.5, strokeDasharray: '4 3' }),
          h('text', { key: 't-a0', x: 214, y: 79, fontSize: 12.5, textAnchor: 'middle', fill: green, fontFamily: serif, fontStyle: 'italic' }, 'a₀'),
          h('text', { key: 'l-b', x: 16, y: 116, fontSize: 11.5, fill: green, fontWeight: 600 }, 'b = sup A'),
          h('text', { key: 'l-a0', x: 214, y: 48, fontSize: 11, fill: green, textAnchor: 'middle' }, 'a₀：A 的上界'),
          h('text', { key: 'l-A', x: 18, y: 206, fontSize: 11.5, fill: muted }, 'A = {a₁, a₂}'),
          h('circle', { key: 'n-fa1', cx: 410, cy: 172, r: 16, fill: paper, stroke: muted, strokeWidth: 1.5 }),
          h('text', { key: 't-fa1', x: 410, y: 177, fontSize: 11.5, textAnchor: 'middle', fill: ink, fontFamily: serif, fontStyle: 'italic' }, 'f a₁'),
          h('circle', { key: 'n-fa2', cx: 526, cy: 172, r: 16, fill: paper, stroke: muted, strokeWidth: 1.5 }),
          h('text', { key: 't-fa2', x: 526, y: 177, fontSize: 11.5, textAnchor: 'middle', fill: ink, fontFamily: serif, fontStyle: 'italic' }, 'f a₂'),
          h('circle', { key: 'n-fb', cx: 468, cy: 126, r: 17, fill: green, stroke: green, strokeWidth: 1.5 }),
          h('text', { key: 't-fb', x: 468, y: 131, fontSize: 13, textAnchor: 'middle', fill: '#fff', fontFamily: serif, fontStyle: 'italic', fontWeight: 700 }, 'f b'),
          h('circle', { key: 'n-c', cx: 570, cy: 74, r: 14, fill: paper, stroke: green, strokeWidth: 1.5, strokeDasharray: '4 3' }),
          h('text', { key: 't-c', x: 570, y: 79, fontSize: 12.5, textAnchor: 'middle', fill: green, fontFamily: serif, fontStyle: 'italic' }, 'c'),
          h('text', { key: 'l-fb', x: 374, y: 116, fontSize: 11.5, fill: green, fontWeight: 600 }, 'f b = sup'),
          h('text', { key: 'l-c', x: 568, y: 48, fontSize: 11, fill: green, textAnchor: 'end' }, 'c：像族的上界'),
          h('text', { key: 'l-img', x: 468, y: 206, fontSize: 11.5, fill: muted, textAnchor: 'middle' }, '像族 = {f a₁, f a₂}'),
        ]
        return h('figure', { className: 'dslc-demo', key: 'demo', style: S.demo },
          h('svg', {
            className: 'dslc-demo-svg',
            viewBox: '0 0 620 226',
            role: 'img',
            'aria-label': label,
            style: S.demoSvg,
          }, rows),
          caption !== ''
            ? h('figcaption', { className: 'dslc-demo-caption', key: 'caption', style: S.demoCaption }, inlineNodes(caption))
            : null)
      }
      if (kind !== 'sup-ladder') return null
      const bounds = Array.isArray(demo.bounds) ? demo.bounds.filter(isRecord) : []
      if (bounds.length === 0) return null
      const stroke = 'var(--dsw-alias-label-secondary,#6b7280)'
      const accent = 'var(--dsw-alias-state-success-primary,#0f7b4a)'
      const rows = []
      const top = 22
      const gap = 26
      bounds.forEach((bound, index) => {
        const least = bound.least === true
        const y = top + index * gap
        rows.push(h('line', {
          key: 'bound-' + index,
          x1: 34, x2: 214, y1: y, y2: y,
          stroke: least ? accent : stroke,
          'stroke-width': least ? 2.5 : 1.2,
          'stroke-dasharray': least ? undefined : '4 3',
        }))
        rows.push(h('text', {
          key: 'label-' + index,
          x: 222, y: y + 4,
          fill: least ? accent : stroke,
          'font-size': least ? 13 : 12,
          'font-weight': least ? 700 : 400,
        }, textOf(bound.label)))
      })
      const baselineY = top + bounds.length * gap + 18
      rows.push(h('line', { key: 'baseline', x1: 34, x2: 214, y1: baselineY, y2: baselineY, stroke: stroke, 'stroke-width': 1.2 }))
      for (let index = 0; index < 3; index += 1) {
        rows.push(h('circle', { key: 'dot-' + index, cx: 70 + index * 42, cy: baselineY, r: 4, fill: stroke }))
      }
      rows.push(h('text', { key: 'set-label', x: 222, y: baselineY + 4, fill: stroke, 'font-size': 12 }, textOf(demo.setLabel) || 'A'))
      return h('figure', { className: 'dslc-demo', key: 'demo', style: S.demo },
        h('svg', {
          className: 'dslc-demo-svg',
          viewBox: '0 0 300 ' + (baselineY + 12),
          role: 'img',
          'aria-label': label,
          style: S.demoSvg,
        }, rows),
        caption !== ''
          ? h('figcaption', { className: 'dslc-demo-caption', key: 'caption', style: S.demoCaption }, inlineNodes(caption))
          : null)
    }

    function knowledgeCard(t, payload) {
      const code = textOf(payload.id) !== '' ? textOf(payload.id) : textOf(payload.code)
      const title = textOf(payload.title)
      const summary = textOf(payload.summary) !== '' ? textOf(payload.summary) : textOf(payload.oneLiner)
      const definition = textOf(payload.definition) !== ''
        ? textOf(payload.definition)
        : (isRecord(payload.definition) ? textOf(payload.definition.code) : '')
      const rawPoints = normalizePoints(payload.points)
      const sections = normalizeSections(payload.sections)
      const source = sourceOf(payload.source, payload.sourceLink)
      /* #316：可选演示块；没有 demo 的知识卡渲染结果与之前完全一致。 */
      const demoNode = payload.demo !== undefined && payload.demo !== null
        ? knowledgeDemo(t, payload.demo)
        : null
      /* #343：长定义（> 10 行）折进原生 <details>，summary 给出总行数；
       * 短定义保持原样直接展示。 */
      let definitionNode = null
      if (definition !== '') {
        const codeBlock = h('pre', { className: 'dslc-def', key: 'definition', style: S.def },
          h('code', {}, highlightLean(definition)))
        const lineCount = definition.split('\n').length
        if (lineCount > KNOWLEDGE_CODE_COLLAPSE_LINES) {
          definitionNode = h('details', { className: 'dslc-def-details', key: 'definition', style: S.defDetails },
            h('summary', { className: 'dslc-def-summary', style: S.detailsSummary },
              fillVars(t('knowledgeCodeToggle', '展开定义 / 定理（{n} 行）'), { n: lineCount })),
            codeBlock)
        } else {
          definitionNode = codeBlock
        }
      }
      return cardShell('knowledge', [
        code !== '' ? h('p', { className: 'dslc-code-line', key: 'code', style: S.codeLine },
          t('knowledgeCardCode', '知识卡') + ' ' + code) : null,
        title !== '' ? h('p', { className: 'dslc-heading', key: 'title', style: S.heading }, inlineNodes(title)) : null,
        summary !== '' ? h('p', { className: 'dslc-summary', key: 'summary', style: S.body }, inlineNodes(summary)) : null,
        definitionNode,
        demoNode,
        /* Engine cards carry the full ordered story in `sections[]`; render all
         * of it (paragraph + list) before the legacy `points` fallback. The
         * first two sections stay visible; the rest are folded (#343). */
        sections.length > 0 ? knowledgeSectionBlocks(t, sections) : null,
        rawPoints.length > 0
          ? section(t, 'points', t('pointsLabel', '要点'),
            h('ul', { className: 'dslc-slist', style: S.slist }, rawPoints.map((point, index) =>
              h('li', { key: 'point-' + index }, inlineNodes(point)))))
          : null,
        source !== null
          ? h('p', { className: 'dslc-source', key: 'source', style: S.source },
            t('sourceLabel', '出处') + '：',
            source.url !== ''
              ? (source.link !== null && source.link !== undefined
                ? h('a', {
                  className: 'dslc-link',
                  href: source.url,
                  title: source.link.line !== undefined
                    ? '在右侧栏打开并定位到第 ' + source.link.line + ' 行'
                    : '在右侧栏打开',
                  onClick: (event) => {
                    if (typeof event.preventDefault === 'function') event.preventDefault()
                    openSourceLink(source.link)
                  },
                }, source.label)
                : h('a', { className: 'dslc-link', href: source.url }, source.label))
              : source.label)
          : null,
      ])
    }

    function lessonCard(t, payload) {
      const title = textOf(payload.title)
      const goal = textOf(payload.goal)
      const intuition = textOf(payload.intuition)
      const rawLessonPoints = normalizePoints(payload.points)
      const points = rawLessonPoints.length > 0 ? rawLessonPoints : normalizePoints(payload.knowledgePoints)
      return cardShell('lesson', [
        title !== '' ? h('p', { className: 'dslc-heading', key: 'title', style: S.heading }, inlineNodes(title)) : null,
        goal !== ''
          ? section(t, 'goal', t('goalLabel', '目标'), h('p', { className: 'dslc-ptext', style: S.body }, inlineNodes(goal)))
          : null,
        points.length > 0
          ? section(t, 'points', t('knowledgePointsLabel', '知识点'),
            h('ul', { className: 'dslc-slist', style: S.slist }, points.map((point, index) =>
              h('li', { key: 'point-' + index }, inlineNodes(point)))))
          : null,
        intuition !== ''
          ? section(t, 'intuition', t('intuitionLabel', '直觉'), h('p', { className: 'dslc-ptext', style: S.body }, inlineNodes(intuition)))
          : null,
      ])
    }

    /** 进展热点卡：把引擎的进度/覆盖/掌握热力/薄弱单元渲染成纯展示卡片。 */
    function progressCard(t, payload) {
      const summary = isRecord(payload.summary) ? payload.summary : {}
      const chapters = Array.isArray(payload.chapters) ? payload.chapters : []
      const heatRows = Array.isArray(payload.heatRows) ? payload.heatRows : []
      const hotspots = Array.isArray(payload.hotspots) ? payload.hotspots : []
      const recent = Array.isArray(payload.recent) ? payload.recent : []
      const pct = (value) => Math.round((Number(value) || 0) * 100)
      const stats = [
        { key: 'streak', value: summary.streak, label: t('progressStreak', '连对') },
        { key: 'accuracy', value: pct(summary.accuracy) + '%', label: t('progressAccuracy', '正确率') },
        { key: 'coverage', value: pct(summary.coverage) + '%', label: t('progressCoverage', '知识点覆盖') },
        { key: 'asked', value: summary.asked, label: t('progressAsked', '已答题') },
      ]
      const legend = [0, 1, 2, 3, 4].map((level) => h('span', {
        className: 'dslc-legend-item', key: 'legend-' + level, style: S.legendItem,
      },
      h('span', { className: 'dslc-cell', 'data-level': level, style: Object.assign({}, S.cell, S.cellLevels[level]) }, ''),
      h('span', {}, t('progressLevel' + level, ['未接触', '刚起步', '有点感觉', '比较稳', '很熟'][level]))))
      /* C9.5 学习地图：与 engine.py map 同一份结构计数（已解/探针中/待做/薄弱 + 代码题）。 */
      const showMap = Number(summary.kpsTotal) > 0
      const mapParts = [
        t('progressMapSolved', '已解') + ' ' + (Number(summary.solvedKps) || 0),
        t('progressMapProbing', '探针中') + ' ' + (Number(summary.probingKps) || 0),
        t('progressMapTodo', '待做') + ' ' + (Number(summary.todoKps) || 0),
        t('progressMapWeak', '薄弱') + ' ' + (Number(summary.weakKps) || 0),
      ]
      if (Number(summary.codeTotal) > 0) {
        mapParts.push(t('progressMapCode', '代码') + ' ' + (Number(summary.codeSolved) || 0)
          + '/' + Number(summary.codeTotal))
      }
      if (Number(summary.proofTotal) > 0) {
        mapParts.push(t('progressMapProof', '证明') + ' ' + (Number(summary.proofSolved) || 0)
          + '/' + Number(summary.proofTotal))
      }
      const mapLine = showMap
        ? h('p', { className: 'dslc-map', key: 'map', style: S.mapLine },
          t('progressMapTitle', '学习地图') + '：' + mapParts.join(' · '))
        : null
      /* 闯关视角（C9.6）：当前单元 + 本单元第 x/y 题（#316 统一成一层，不再显示关卡与全局单元号）。 */
      const pathSnap = isRecord(payload.path) ? payload.path : null
      const pathLine = pathSnap !== null && textOf(pathSnap.unit) !== '' && pathSnap.pathDone !== true
        ? h('p', { className: 'dslc-path', key: 'path', style: S.mapLine },
          t('progressPathTitle', '闯关') + '：' + [
            textOf(pathSnap.unit),
            (Number(pathSnap.questionIndex) || 0) + '/' + (Number(pathSnap.questionTotal) || 0)
              + ' ' + t('progressPathQuestion', '题'),
          ].join(' · '))
        : null
      return cardShell('progress', [
        h('div', { className: 'dslc-progress-head', key: 'head', style: S.progressHead },
          h('p', { className: 'dslc-heading', style: S.heading }, '📈 ' + t('progressTitle', '学习进展')),
          summary.currentUnit
            ? h('p', { className: 'dslc-plain', style: S.plain }, t('progressCurrent', '当前：') + summary.currentUnit)
            : null),
        h('div', { className: 'dslc-stats', key: 'stats', style: S.statsGrid }, stats.map((stat) =>
          h('div', { className: 'dslc-stat', key: stat.key, style: S.stat },
            h('span', { className: 'dslc-stat-value', style: S.statValue }, String(stat.value)),
            h('span', { className: 'dslc-stat-label', style: S.statLabel }, stat.label)))),
        mapLine,
        pathLine,
        chapters.length > 0
          ? h('div', { className: 'dslc-chapters', key: 'chapters', style: S.chapterList },
            h('p', { className: 'dslc-sheading', style: S.sheading }, t('progressChapters', '章节进展')),
            chapters.map((chapter, index) => h('div', {
              className: 'dslc-chapter', key: 'chapter-' + index, style: S.chapterRow,
            },
            h('span', { className: 'dslc-chapter-name', style: S.chapterName }, (chapter.id || '') + ' ' + (chapter.title || '')),
            h('span', { className: 'dslc-bar', style: S.bar },
              h('span', { className: 'dslc-bar-fill', style: Object.assign({}, S.barFill, { width: pct(chapter.completion) + '%' }) }, '')),
            h('span', { className: 'dslc-chapter-pct', style: S.chapterPct }, pct(chapter.completion) + '%'))))
          : null,
        heatRows.length > 0
          ? h('div', { className: 'dslc-heat', key: 'heat', style: S.heatList },
            h('p', { className: 'dslc-sheading', style: S.sheading }, t('progressHeat', '掌握热力（单元）')),
            heatRows.map((row, index) => h('div', { className: 'dslc-heat-row', key: 'heat-' + index, style: S.heatRow },
              h('span', { className: 'dslc-heat-name', style: S.heatName }, (row.chapter || '') + ' ' + (row.title || '')),
              h('span', { className: 'dslc-heat-cells', style: S.heatCells },
                (Array.isArray(row.units) ? row.units : []).map((unit, unitIndex) => {
                  const level = Math.max(0, Math.min(4, Number(unit.level) || 0))
                  return h('span', {
                    className: 'dslc-cell',
                    key: 'cell-' + unitIndex,
                    'data-level': level,
                    title: String(unit.unit || '') + ' · ' + (Number(unit.touched) || 0) + '/' + (Number(unit.total) || 0),
                    style: Object.assign({}, S.cell, S.cellLevels[level]),
                  }, '')
                })))),
            h('p', { className: 'dslc-legend', key: 'legend', style: S.legend }, legend))
          : null,
        hotspots.length > 0
          ? h('div', { className: 'dslc-hotspots', key: 'hotspots', style: S.hotList },
            h('p', { className: 'dslc-sheading', style: S.sheading }, t('progressHotspots', '建议关注')),
            hotspots.map((hot, index) => h('div', { className: 'dslc-hot', key: 'hot-' + index, style: S.hotRow },
              h('span', { className: 'dslc-hot-name', style: S.hotName }, String(hot.label || '')),
              h('span', { className: 'dslc-hot-reason', style: S.hotReason }, String(hot.reason || '')),
              Number.isFinite(Number(hot.mastery))
                ? h('span', { className: 'dslc-bar', style: S.bar },
                  h('span', { className: 'dslc-bar-fill', style: Object.assign({}, S.barFill, { width: pct(hot.mastery) + '%' }) }, ''))
                : h('span', {}))))
          : null,
        recent.length > 0
          ? h('div', { className: 'dslc-recent', key: 'recent', style: S.recentRow },
            h('span', { className: 'dslc-sheading', style: S.sheading }, t('progressRecent', '最近')),
            h('span', { className: 'dslc-dots', style: S.dots }, recent.map((entry, index) => h('span', {
              className: 'dslc-dot',
              key: 'dot-' + index,
              'data-correct': entry.correct === true ? '1' : '0',
              title: String(entry.qid || ''),
              style: Object.assign({}, S.dot, entry.correct === true ? S.dotOk : S.dotMiss),
            }, ''))))
          : null,
      ])
    }

    /** 代码练习卡：题干 + 提示 + 可信模板（带 sorry）；提交仍在输入框里贴围栏代码。 */
    function codeCard(t, payload) {
      const title = textOf(payload.title)
      const prompt = textOf(payload.prompt)
      const chapter = [textOf(payload.chapter), textOf(payload.unit)].filter((part) => part !== '').join(' · ')
      const template = textOf(payload.template)
      const hints = (Array.isArray(payload.hints) ? payload.hints : []).slice(0, 4).map((hint) => (
        typeof hint === 'string' ? { label: '', body: hint } : hint
      )).filter(isRecord)
      const submitHint = textOf(payload.submitHint)
        || (t !== undefined && typeof t === 'function' ? t('codeSubmitHint', '') : '')
      const panelOpenAvailable = textOf(payload.id) !== ''
        && sidebarRight !== null && typeof sidebarRight.openTab === 'function'
      return cardShell('code', [
        chapter !== ''
          ? h('p', { className: 'dslc-code-meta', key: 'meta', style: S.codeMeta },
            '🧩 ' + (t !== undefined && typeof t === 'function' ? t('codeLabel', '代码练习') : '代码练习') + ' · ' + chapter)
          : null,
        title !== '' ? h('p', { className: 'dslc-heading', key: 'title', style: S.heading }, inlineNodes(title)) : null,
        prompt !== '' ? h('p', { className: 'dslc-plain', key: 'prompt', style: S.plain }, inlineNodes(prompt)) : null,
        panelOpenAvailable
          ? h('div', { className: 'dslc-panel-open-row', key: 'panel-open-row', style: S.panelToolbar },
            h('button', {
              type: 'button',
              className: 'dslc-panel-open',
              style: S.panelOpenButton,
              'data-action': 'open-exercise-panel',
              'data-exercise-id': textOf(payload.id),
              onClick: function () { openExercisePanel(payload) },
            }, '▤ ' + (t !== undefined && typeof t === 'function' ? t('codeOpenPanel', '在侧栏面板中打开') : '在侧栏面板中打开')))
          : null,
        hints.length > 0
          ? section(t, 'hints', t !== undefined && typeof t === 'function' ? t('pointsLabel', '提示') : '提示',
            h('ul', { className: 'dslc-slist', style: S.slist }, hints.map((hint, index) => {
              const label = textOf(hint.label)
              const body = textOf(hint.body)
              return h('li', { key: 'hint-' + index }, (label !== '' ? label + '：' : '') + body)
            })))
          : null,
        template !== ''
          ? section(t, 'template', t !== undefined && typeof t === 'function' ? t('codeTemplateLabel', '模板') : '模板',
            h('pre', { className: 'dslc-def', key: 'template', style: S.def },
              h('code', {}, highlightLean(template))))
          : null,
        submitHint !== ''
          ? h('p', { className: 'dslc-code-hint', key: 'submit-hint', style: S.codeHint }, submitHint)
          : null,
      ])
    }

    /* ------------------------------------------------- C9.7 exercise panel
     * The panel is a right-sidebar page: the card deep link opens
     * `PANEL_KIND` with `{exerciseId}` params; the body fetches the trusted
     * exercise from the Host, edits the template, and every Run posts back to
     * the Host's C9.4 grading bridge. There is no client-side judgement here:
     * a pass exists only when the Host returns `result.passed === true`, and a
     * service failure is displayed as unavailable, never as a pass. */

    /** Fetch JSON with a hard timeout; resolves `{ok, status, payload}`. */
    function fetchPanelJson(url, init) {
      if (typeof fetch !== 'function') return Promise.reject(new Error('fetch-unavailable'))
      const controller = typeof AbortController === 'function' ? new AbortController() : null
      let timer = null
      if (controller !== null && typeof setTimeout === 'function') {
        timer = setTimeout(function () {
          try { controller.abort() } catch (error) { /* already settled */ }
        }, PANEL_FETCH_TIMEOUT_MS)
      }
      const options = Object.assign({ cache: 'no-store' }, init || {})
      if (controller !== null) options.signal = controller.signal
      return fetch(url, options).then(function (response) {
        if (timer !== null) clearTimeout(timer)
        return response.json().then(function (payload) {
          return { ok: response.ok === true, status: response.status, payload: payload }
        }, function () {
          return { ok: response.ok === true, status: response.status, payload: null }
        })
      }, function (error) {
        if (timer !== null) clearTimeout(timer)
        throw error
      })
    }

    /** Human message for a Host failure payload; never a judgement. */
    function panelFailureMessage(payload) {
      if (isRecord(payload)) {
        const message = textOf(payload.message)
        if (message !== '') return message
        const code = textOf(payload.code)
        if (code !== '') return code
      }
      return 'request-failed'
    }

    /** One result box; states: running / pass / fail / error. */
    function panelResult(t, attempt) {
      if (!isRecord(attempt)) return null
      if (attempt.phase === 'running') {
        return h('div', {
          className: 'dslc-panel-result', key: 'result', 'data-panel-result': 'running', 'data-state': 'running', style: S.panelResult,
        }, h('p', { className: 'dslc-panel-result-title', style: S.panelResultTitle }, '⏳ ' + t('panelRunning', '判卷中…')))
      }
      if (attempt.phase === 'error') {
        return h('div', {
          className: 'dslc-panel-result', key: 'result', 'data-panel-result': 'error', 'data-state': 'error', style: Object.assign({}, S.panelResult, S.panelResultError),
        },
        h('p', { className: 'dslc-panel-result-title', style: S.panelResultTitle }, '⚠️ ' + t('panelServiceError', '判卷服务不可用')),
        h('p', { className: 'dslc-panel-line', style: S.panelLine }, textOf(attempt.message) || 'request-failed'))
      }
      const result = isRecord(attempt.result) ? attempt.result : {}
      if (result.ok !== true) {
        const code = textOf(result.code)
        let message = t('panelEmptyCode', '没有可判的代码：把目标声明完整写在编辑器里。')
        if (code === 'name-mismatch') {
          message = t('panelNameMismatch', '声明名对不上：这道题要求') + ' `' + textOf(result.expectedName) + '`'
        } else if (code === 'too-large') {
          message = t('panelTooLarge', '代码太长，只保留目标声明即可。')
        } else if (code === 'empty' || code === 'no-target' || code === 'no-target-value') {
          message = t('panelEmptyCode', '没有可判的代码：把目标声明完整写在编辑器里。')
        }
        return h('div', {
          className: 'dslc-panel-result', key: 'result', 'data-panel-result': 'fail', 'data-state': 'fail', style: Object.assign({}, S.panelResult, S.panelResultFail),
        },
        h('p', { className: 'dslc-panel-result-title', style: S.panelResultTitle }, '❌ ' + t('panelFail', '还没通过（真内核判卷）')),
        h('p', { className: 'dslc-panel-line', style: S.panelLine }, message))
      }
      const target = textOf(result.target)
      const open = Array.isArray(result.open) ? result.open : []
      const allDiagnostics = Array.isArray(result.diagnostics) ? result.diagnostics : []
      const diagnostics = allDiagnostics.slice(0, 3)
      if (result.passed === true) {
        return h('div', {
          className: 'dslc-panel-result', key: 'result', 'data-panel-result': 'pass', 'data-state': 'pass', style: Object.assign({}, S.panelResult, S.panelResultPass),
        },
        h('p', { className: 'dslc-panel-result-title', style: Object.assign({}, S.panelResultTitle, { color: 'var(--dsw-alias-state-success-primary,#0f7b4a)' }) }, '✅ ' + t('panelPass', '通过（真内核判卷）')),
        target !== ''
          ? h('p', { className: 'dslc-panel-line', style: S.panelLine }, t('panelChecked', 'checked') + '：`' + target + '` · ' + t('panelOpenCount', 'open') + '：0 · ' + t('panelDiagnosticCount', 'diagnostic') + '：0')
          : h('p', { className: 'dslc-panel-line', style: S.panelLine }, t('panelChecked', 'checked') + ' · ' + t('panelOpenCount', 'open') + '：0 · ' + t('panelDiagnosticCount', 'diagnostic') + '：0'))
      }
      const failed = h('div', {
        className: 'dslc-panel-result', key: 'result', 'data-panel-result': 'fail', 'data-state': 'fail', style: Object.assign({}, S.panelResult, S.panelResultFail),
      },
      h('p', { className: 'dslc-panel-result-title', style: Object.assign({}, S.panelResultTitle, { color: 'var(--dsw-alias-state-danger-primary,#c4553d)' }) }, '❌ ' + t('panelFail', '还没通过（真内核判卷）')),
      target !== '' ? h('p', { className: 'dslc-panel-line', style: S.panelLine }, t('panelTarget', '目标') + '：`' + target + '`') : null,
      diagnostics.length > 0
        ? h('ul', { className: 'dslc-panel-diag', style: S.panelDiag }, diagnostics.map(function (diagnostic, index) {
          const line = Number.isFinite(Number(diagnostic && diagnostic.line)) ? '（第 ' + Number(diagnostic.line) + ' 行）' : ''
          return h('li', { key: 'diag-' + index },
            '`' + textOf(diagnostic && diagnostic.code) + '`' + line + ' ' + textOf(diagnostic && diagnostic.message))
        }))
        : h('p', { className: 'dslc-panel-line', style: S.panelLine },
          open.length > 0 && open.includes(target)
            ? t('panelSorry', '目标里还是 sorry：把证明补完再运行。')
            : t('panelNoChecked', '内核没有 checked 目标声明：检查证明体。')),
      h('p', { className: 'dslc-panel-hint', style: S.panelHint },
        t('panelOpenCount', 'open') + '：' + open.length + ' · ' + t('panelDiagnosticCount', 'diagnostic') + '：' + allDiagnostics.length))
      return failed
    }

    /**
     * Pure panel view (exported for the smoke test): the component's state is
     * passed in, so the user-visible contract can be asserted without a browser.
     * @param input - `{t, phase, exercise, code, attempt, busy, errorMessage, onCode, onRun, onReset, onRetry}`.
     */
    function exercisePanelView(input) {
      const value = isRecord(input) ? input : {}
      const t = typeof value.t === 'function' ? value.t : makeT(null)
      const phase = textOf(value.phase)
      const exercise = isRecord(value.exercise) ? value.exercise : null
      if (phase !== 'ready' || exercise === null) {
        const failed = phase === 'error'
        return h('div', { className: 'dslc-panel', 'data-panel-state': phase === '' ? 'empty' : phase, style: S.panel },
          h('p', { className: 'dslc-panel-meta', style: S.panelMeta }, '🧩 ' + t('codeLabel', '代码练习')),
          failed
            ? h('p', { className: 'dslc-panel-result-title', style: S.panelResultTitle }, '⚠️ ' + t('panelLoadError', '题目加载失败'))
            : h('p', { className: 'dslc-panel-placeholder', style: S.panelPlaceholder },
              phase === 'loading' ? t('panelLoading', '题目加载中…') : t('panelEmpty', '从聊天里的代码练习卡点「在侧栏面板中打开」开始。')),
          failed && textOf(value.errorMessage) !== ''
            ? h('p', { className: 'dslc-panel-line', style: S.panelLine }, textOf(value.errorMessage))
            : null,
          typeof value.onRetry === 'function'
            ? h('div', { className: 'dslc-panel-toolbar', style: S.panelToolbar },
              h('button', { type: 'button', className: 'dslc-panel-reset', style: S.panelButton, 'data-action': 'retry-exercise-load', onClick: value.onRetry },
                t('panelRetryLoad', '重新加载')))
            : null)
      }
      const hints = (Array.isArray(exercise.hints) ? exercise.hints : []).slice(0, 4).filter(isRecord)
      const meta = [textOf(exercise.chapter), textOf(exercise.unit)].filter(function (part) { return part !== '' }).join(' · ')
      const code = typeof value.code === 'string' ? value.code : ''
      const running = value.busy === true
      return h('div', { className: 'dslc-panel', 'data-panel-state': 'ready', 'data-exercise-id': textOf(exercise.id), style: S.panel },
        h('p', { className: 'dslc-panel-meta', style: S.panelMeta }, '🧩 ' + t('codeLabel', '代码练习') + (meta !== '' ? ' · ' + meta : '')),
        textOf(exercise.title) !== ''
          ? h('p', { className: 'dslc-panel-title', style: S.panelTitle }, textOf(exercise.title))
          : null,
        textOf(exercise.prompt) !== ''
          ? h('p', { className: 'dslc-panel-prompt', style: S.panelPrompt }, inlineNodes(textOf(exercise.prompt)))
          : null,
        hints.length > 0
          ? h('ul', { className: 'dslc-panel-hints', style: S.panelHints }, hints.map(function (hint, index) {
            const label = textOf(hint.label)
            return h('li', { key: 'panel-hint-' + index }, (label !== '' ? label + '：' : '') + textOf(hint.body))
          }))
          : null,
        h('p', { className: 'dslc-sheading', style: S.sheading }, t('panelEditorLabel', '编辑声明（把 sorry 换成证明）')),
        h('textarea', {
          className: 'dslc-panel-editor',
          style: S.panelEditor,
          value: code,
          spellCheck: false,
          'data-exercise-editor': '1',
          onChange: typeof value.onCode === 'function'
            ? function (event) { value.onCode(event !== null && event !== undefined && event.target !== undefined ? event.target.value : '') }
            : undefined,
          onKeyDown: function (event) {
            if (value.onRun === undefined || typeof value.onRun !== 'function') return
            if (event !== null && event !== undefined && event.key === 'Enter' && (event.metaKey === true || event.ctrlKey === true)) {
              try { event.preventDefault() } catch (error) { /* synthetic event without preventDefault */ }
              value.onRun()
            }
          },
        }),
        h('div', { className: 'dslc-panel-toolbar', style: S.panelToolbar },
          h('button', {
            type: 'button',
            className: 'dslc-panel-run',
            style: S.panelRun,
            'data-action': 'run-exercise',
            disabled: running,
            onClick: typeof value.onRun === 'function' ? value.onRun : undefined,
          }, running ? '⏳ ' + t('panelRunning', '判卷中…') : '▶ ' + t('panelRun', '运行（真内核判卷）')),
          h('button', {
            type: 'button',
            className: 'dslc-panel-reset',
            style: S.panelButton,
            'data-action': 'reset-exercise',
            disabled: running,
            onClick: typeof value.onReset === 'function' ? value.onReset : undefined,
          }, t('panelReset', '恢复模板')),
          h('p', { className: 'dslc-panel-hint', style: S.panelHint }, t('panelRunHint', '⌘/Ctrl + Enter 运行'))),
        panelResult(t, value.attempt))
    }

    /** Panel body: loads the trusted exercise and runs the Host grading bridge. */
    function ExercisePanel(props) {
      const t = makeT(props)
      const info = isRecord(props) && typeof props.useTabInfo === 'function' ? props.useTabInfo() : null
      const navigation = info !== null && info !== undefined && isRecord(info.tab) ? info.tab.navigation : null
      const params = navigation !== null && navigation !== undefined && isRecord(navigation.params) ? navigation.params : null
      const exerciseId = textOf(params !== null ? params.exerciseId : '')
      const revision = navigation !== null && navigation !== undefined && Number.isFinite(Number(navigation.revision))
        ? Number(navigation.revision) : 0
      const [exercise, setExercise] = React.useState(null)
      const [code, setCode] = React.useState('')
      const [phase, setPhase] = React.useState(exerciseId === '' ? 'empty' : 'loading')
      const [errorMessage, setErrorMessage] = React.useState('')
      const [attempt, setAttempt] = React.useState(null)
      const [reloadKey, setReloadKey] = React.useState(0)
      React.useEffect(function () {
        if (exerciseId === '') {
          setExercise(null)
          setCode('')
          setPhase('empty')
          setAttempt(null)
          return undefined
        }
        let alive = true
        setPhase('loading')
        setErrorMessage('')
        setAttempt(null)
        fetchPanelJson('/sokonanoda-exercise?id=' + encodeURIComponent(exerciseId)).then(function (response) {
          if (!alive) return
          const payload = response.payload
          if (response.ok === true && isRecord(payload) && payload.ok === true && isRecord(payload.exercise)) {
            setExercise(payload.exercise)
            setCode(textOf(payload.exercise.template))
            setPhase('ready')
            return
          }
          setErrorMessage(panelFailureMessage(payload) + (payload === null ? ' (HTTP ' + response.status + ')' : ''))
          setPhase('error')
        }, function () {
          if (!alive) return
          setErrorMessage('network')
          setPhase('error')
        })
        return function () { alive = false }
      }, [exerciseId, revision, reloadKey])
      const busy = isRecord(attempt) && attempt.phase === 'running'
      const run = function () {
        if (!isRecord(exercise) || busy || phase !== 'ready') return
        const id = textOf(exercise.id)
        if (id === '') return
        setAttempt({ phase: 'running' })
        fetchPanelJson('/sokonanoda-grade', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ exerciseId: id, code: code }),
        }).then(function (response) {
          const payload = response.payload
          if (response.ok === true && isRecord(payload) && payload.ok === true && isRecord(payload.result)) {
            setAttempt({ phase: 'done', result: payload.result })
            return
          }
          setAttempt({ phase: 'error', message: panelFailureMessage(payload) })
        }, function () {
          setAttempt({ phase: 'error', message: 'network' })
        })
      }
      return exercisePanelView({
        t: t,
        phase: phase,
        exercise: exercise,
        code: code,
        attempt: attempt,
        busy: busy,
        errorMessage: errorMessage,
        onCode: function (next) { setCode(typeof next === 'string' ? next : '') },
        onRun: run,
        onReset: function () {
          if (isRecord(exercise)) setCode(textOf(exercise.template))
        },
        onRetry: function () { setReloadKey(function (value) { return Number(value) + 1 }) },
      })
    }

    /** Chip title: the exercise title from navigation params, else the panel name. */
    function ExercisePanelTitle(props) {
      const t = makeT(props)
      const info = isRecord(props) && typeof props.useTabInfo === 'function' ? props.useTabInfo() : null
      const navigation = info !== null && info !== undefined && isRecord(info.tab) ? info.tab.navigation : null
      const params = navigation !== null && navigation !== undefined && isRecord(navigation.params) ? navigation.params : null
      const title = textOf(params !== null ? params.title : '')
      return h('span', { className: 'dslc-panel-chip' }, title !== '' ? title : t('panelTitle', '做题面板'))
    }

    /**
     * Deep link: open (or reveal) the sidebar panel on one exercise. Returns
     * false when the sidebar service is missing (non-web host) or the card has
     * no dataset id; the card keeps its chat path either way.
     */
    function openExercisePanel(payload) {
      if (!isRecord(payload)) return false
      const exerciseId = textOf(payload.id)
      if (exerciseId === '' || sidebarRight === null || typeof sidebarRight.openTab !== 'function') return false
      try {
        sidebarRight.openTab(PANEL_KIND, {
          params: {
            exerciseId: exerciseId,
            course: textOf(payload.course),
            title: textOf(payload.title),
          },
        })
        return true
      } catch (error) {
        report('exercise-panel-open-error', 'message=' + encodeURIComponent(String(error && error.message ? error.message : error).slice(0, 180)))
        return false
      }
    }

    /** Register the page type + body/title seats; absence of the service is not an error. */
    function registerExercisePanel(ctx) {
      let tabs = null
      try {
        tabs = ctx.sidebarRightTabs !== undefined ? ctx.sidebarRightTabs : null
      } catch (error) { tabs = null }
      if (tabs === null || tabs === undefined) {
        try {
          tabs = typeof ctx.get === 'function' ? ctx.get('sidebarRightTabs') : undefined
        } catch (error) { tabs = null }
      }
      if (tabs === null || tabs === undefined || typeof tabs.register !== 'function') {
        report('exercise-panel', 'key=no-tabs')
        return
      }
      try {
        ctx.effect(function () {
          return tabs.register({
            id: PANEL_TYPE_ID,
            kind: PANEL_KIND,
            keepMounted: true,
            title: function () { return '做题面板' },
          })
        }, 'sokonanoda-dsh: exercise panel tab type')
        ctx.effect(function () {
          return ctx.slots.inject('sidebar.right.pane.tab', function () {
            return ctx.slots.register({ name: 'sidebar.right.pane.tab', key: PANEL_TYPE_ID, locale: NS }, ExercisePanel)
          })
        }, 'sokonanoda-dsh: exercise panel body')
        ctx.effect(function () {
          return ctx.slots.inject('sidebar.right.pane.tab.title', function () {
            return ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: PANEL_TYPE_ID, locale: NS }, ExercisePanelTitle)
          })
        }, 'sokonanoda-dsh: exercise panel chip title')
        report('exercise-panel', 'key=registered')
      } catch (error) {
        report('exercise-panel-error', 'message=' + encodeURIComponent(String(error && error.message ? error.message : error).slice(0, 180)))
      }
    }


    /* ------------------------------------ proof cards: proof / goal (#299) */

    /** Fill `{name}` placeholders in a card label (plain replacement, no ICU). */
    function fillVars(text, vars) {
      return String(text).replace(/\{(\w+)\}/g, function (whole, name) {
        return isRecord(vars) && vars[name] !== undefined ? String(vars[name]) : whole
      })
    }

    /** Engine exercise id carried by a proof/goal card. */
    function proofAnchorOf(payload) {
      if (!isRecord(payload)) return ''
      const problem = textOf(payload.problem)
      return problem !== '' ? problem : textOf(payload.id)
    }

    /* #364：一张 proof/goal 卡的状态是 `(proofId, stage, tactics)`（tactics = 卡面
     * 展示的已接受证明体）。每个动作 tag 末尾带 `@s=<stage>#<hash>`，服务端据此
     * 解析「用户点的是哪张卡」。`proofStateHash` 必须与 `lib/proof-state.mjs`
     * 逐字节一致（两边都有向量测试钉死）。 */
    function proofStateHash(proofId, stage, tactics) {
      const st = Number.isInteger(stage) && stage >= 0 ? stage : 0
      const arr = (Array.isArray(tactics) ? tactics : []).map(function (item) { return String(item) })
      const input = JSON.stringify([String(proofId), st, arr])
      let h = 0x811c9dc5 >>> 0
      for (let i = 0; i < input.length; i += 1) {
        h ^= input.charCodeAt(i)
        h = Math.imul(h, 0x01000193) >>> 0
      }
      return (h >>> 0).toString(16).padStart(8, '0')
    }

    /** Canonical state token `s=<stage>#<hash>` (same shape as lib/proof-state.mjs). */
    function proofStateToken(proofId, stage, tactics) {
      const st = Number.isInteger(stage) && stage >= 0 ? stage : 0
      return 's=' + st + '#' + proofStateHash(proofId, st, tactics)
    }

    /** Normalize a card payload's `stage` the same way the hash does. */
    function proofStageOf(payload) {
      const raw = isRecord(payload) ? Number(payload.stage) : 0
      return Number.isInteger(raw) && raw >= 0 ? raw : 0
    }

    /** State token `s=<stage>#<hash>` of one proof/goal card payload. */
    function proofStateTokenOf(payload) {
      const source = isRecord(payload) ? payload : {}
      return proofStateToken(proofAnchorOf(source), proofStageOf(source), source.tactics)
    }

    /** Token anchored on the exact tag anchor (problem || id fallback). */
    function proofStateTokenFor(anchor, payload) {
      const source = isRecord(payload) ? payload : {}
      const id = textOf(anchor) !== '' ? textOf(anchor) : proofAnchorOf(source)
      return proofStateToken(id, proofStageOf(source), source.tactics)
    }

    /** `<anchor> · <verb> @<token>` — first line of every proof-card action tag. */
    function proofActionTag(anchor, payload, verb) {
      return '> ' + anchor + ' · ' + verb + ' @' + proofStateTokenFor(anchor, payload)
    }

    /** Submit tag: the state suffix rides the first line, before the step body. */
    function proofSubmitTag(anchor, payload, step) {
      return proofActionTag(anchor, payload, '提交这一步') + '\n' + step
    }

    /**
     * #364 old/future badge: which state is this card relative to the current
     * engine state? `current` is the `/sokonanoda-proof-current` view
     * (`{ok, kind:'live'|'closed'|'skipped'|'none', proofId, stage,
     * closed:{proofId,stage}|null, skipped:[ids], future:{proofId,stage,baseStage}|null}`).
     * Returns `null` when the card is genuinely current (or current is absent /
     * malformed), else `{state:'old'|'future', stage, currentStage}`:
     *  - live: a live-type card (not closed/skipped) on the current proof at the
     *    current stage is current; a live-type card on the same proof beyond the
     *    current stage is `future` (the preserved-branch case, S > C); every
     *    other card is `old` (S < C, another proof, or a closed/skipped card);
     *  - closed: only a closed card on the closed proof at the closed stage is
     *    current; everything else is `old` (no future branch exists when closed);
     *  - skipped: only a skipped card on the skipped proof at stage 0 is current;
     *    everything else is `old` with current stage 0.
     * `current.future` is tolerated on the route but not used for gating: the
     * badge follows stage order, matching the evidence expectations (a stage-6
     * card is `future` when the live stage is 5 and a 7-step branch is saved).
     */
    function proofStateBadge(payload, current) {
      if (!isRecord(payload) || !isRecord(current)) return null
      if (current.ok === false) return null
      const kind = textOf(current.kind)
      if (kind !== 'live' && kind !== 'closed' && kind !== 'skipped') return null
      const anchor = proofAnchorOf(payload)
      if (anchor === '') return null
      const status = textOf(payload.status) || 'open'
      const cardClosed = status === 'closed'
      const cardSkipped = status === 'skipped'
      const liveType = !cardClosed && !cardSkipped
      const cardStage = proofStageOf(payload)
      const oldBadge = function (currentStage) {
        return { state: 'old', stage: cardStage, currentStage: currentStage }
      }
      if (kind === 'live') {
        const currentId = textOf(current.proofId)
        const rawStage = Number(current.stage)
        const currentStage = Number.isInteger(rawStage) && rawStage >= 0 ? rawStage : NaN
        if (currentId === '' || !Number.isInteger(currentStage)) return null
        const sameProof = anchor === currentId
        if (sameProof && liveType && cardStage === currentStage) return null
        if (sameProof && liveType && cardStage > currentStage) {
          return { state: 'future', stage: cardStage, currentStage: currentStage }
        }
        return oldBadge(currentStage)
      }
      if (kind === 'closed') {
        const closed = isRecord(current.closed) ? current.closed : {}
        const currentId = textOf(closed.proofId) || textOf(current.proofId)
        const rawStage = Number(closed.stage !== undefined ? closed.stage : current.stage)
        const currentStage = Number.isInteger(rawStage) && rawStage >= 0 ? rawStage : NaN
        if (currentId === '' || !Number.isInteger(currentStage)) return null
        if (cardClosed && anchor === currentId && cardStage === currentStage) return null
        return oldBadge(currentStage)
      }
      /* skipped: the skipped state is stage 0 (empty body); the skipped proof id
       * rides `current.skipped` (or `current.proofId` when the route sets it). */
      const skipped = Array.isArray(current.skipped)
        ? current.skipped.filter(function (item) { return typeof item === 'string' && item !== '' })
        : []
      const currentId = textOf(current.proofId)
      if (cardSkipped && cardStage === 0 && (anchor === currentId || skipped.includes(anchor))) return null
      return oldBadge(0)
    }

    /** `payload.future` is `{stage, baseStage}` when a recoverable branch exists. */
    function proofFutureStageOf(payload) {
      if (!isRecord(payload) || !isRecord(payload.future)) return -1
      const stage = Number(payload.future.stage)
      return Number.isInteger(stage) && stage >= 0 ? stage : -1
    }

    /* ---- #364 current-proof poller: GET /sokonanoda-proof-current (~2.5s) ----
     * Real browser only (`window.fetch`); the smoke-test runtime has no
     * `window.fetch`, so it never fetches and never starts a timer. One shared
     * cache + timer + subscriber list across every mounted proof/goal card. */
    const PROOF_CURRENT_URL = '/sokonanoda-proof-current'
    const PROOF_CURRENT_POLL_MS = 2500
    let proofCurrentCache = null
    let proofCurrentTimer = null
    let proofCurrentSubscribers = []
    let proofCurrentFetching = false
    let proofCurrentEpoch = 0

    function proofCurrentPollingSupported() {
      return typeof window !== 'undefined' && typeof window.fetch === 'function'
    }

    /** Only the fields the badge compares — a poll with the same view is silent. */
    function proofCurrentSignature(current) {
      if (!isRecord(current)) return ''
      const closed = isRecord(current.closed) ? current.closed : {}
      const future = isRecord(current.future) ? current.future : null
      const skipped = Array.isArray(current.skipped) ? current.skipped.join(',') : ''
      return [
        textOf(current.kind),
        textOf(current.proofId),
        current.stage === undefined ? '' : String(current.stage),
        textOf(closed.proofId),
        closed.stage === undefined ? '' : String(closed.stage),
        skipped,
        future === null ? '' : textOf(future.proofId),
        future === null || future.stage === undefined ? '' : String(future.stage),
        future === null || future.baseStage === undefined ? '' : String(future.baseStage),
      ].join('|')
    }

    function notifyProofCurrent() {
      const snapshot = proofCurrentCache
      proofCurrentSubscribers.slice().forEach(function (listener) {
        try { listener(snapshot) } catch (error) { /* a subscriber never breaks polling */ }
      })
    }

    function fetchProofCurrent() {
      if (!proofCurrentPollingSupported() || proofCurrentFetching) return
      proofCurrentFetching = true
      const epoch = proofCurrentEpoch
      let request = null
      try {
        request = window.fetch(PROOF_CURRENT_URL, { cache: 'no-store' })
      } catch (error) {
        proofCurrentFetching = false
        return
      }
      if (request === null || request === undefined || typeof request.then !== 'function') {
        proofCurrentFetching = false
        return
      }
      let chain = null
      try {
        chain = request.then(function (response) {
          if (response === null || response === undefined || response.ok !== true) return null
          if (typeof response.json !== 'function') return null
          return response.json()
        })
      } catch (error) {
        proofCurrentFetching = false
        return
      }
      if (chain === null || chain === undefined || typeof chain.then !== 'function') {
        proofCurrentFetching = false
        return
      }
      chain.then(function (data) {
        if (epoch !== proofCurrentEpoch) return
        proofCurrentFetching = false
        if (!isRecord(data) || data.ok !== true) return
        const previous = proofCurrentSignature(proofCurrentCache)
        proofCurrentCache = data
        if (proofCurrentSignature(data) !== previous) notifyProofCurrent()
      }, function () {
        if (epoch === proofCurrentEpoch) proofCurrentFetching = false
      })
    }

    function subscribeProofCurrent(listener) {
      if (typeof listener !== 'function') return function () {}
      proofCurrentSubscribers.push(listener)
      if (proofCurrentPollingSupported() && proofCurrentTimer === null) {
        fetchProofCurrent()
        proofCurrentTimer = setInterval(fetchProofCurrent, PROOF_CURRENT_POLL_MS)
        if (proofCurrentTimer !== null && proofCurrentTimer !== undefined
          && typeof proofCurrentTimer.unref === 'function') proofCurrentTimer.unref()
      }
      return function unsubscribeProofCurrent() {
        const index = proofCurrentSubscribers.indexOf(listener)
        if (index >= 0) proofCurrentSubscribers.splice(index, 1)
        if (proofCurrentSubscribers.length === 0 && proofCurrentTimer !== null) {
          clearInterval(proofCurrentTimer)
          proofCurrentTimer = null
        }
      }
    }

    /** Shared current-proof view for mounted proof/goal cards (real browser only). */
    function useProofCurrent() {
      const [current, setCurrent] = React.useState(proofCurrentCache)
      React.useEffect(function () {
        if (!proofCurrentPollingSupported()) return undefined
        return subscribeProofCurrent(function (value) { setCurrent(value) })
      }, [])
      return current
    }

    /** Test hook: seed the shared cache without a network (smoke tests). */
    function setProofCurrent(current) {
      proofCurrentCache = isRecord(current) ? current : null
      notifyProofCurrent()
    }

    /** Test hook: clear cache + subscribers + timer. */
    function resetProofCurrent() {
      proofCurrentEpoch += 1
      proofCurrentCache = null
      proofCurrentSubscribers = []
      proofCurrentFetching = false
      if (proofCurrentTimer !== null) {
        clearInterval(proofCurrentTimer)
        proofCurrentTimer = null
      }
    }

    /**
     * #364 state badge rendered next to the stage id on proof/goal cards.
     * Subscribes to the shared poller only while the card is mounted; renders
     * nothing when the card matches the current state (or is not comparable).
     */
    function ProofStateBadge(props) {
      const current = useProofCurrent()
      const payload = isRecord(props) && isRecord(props.payload) ? props.payload : {}
      const badge = proofStateBadge(payload, current)
      if (badge === null) return null
      const t = isRecord(props) && typeof props.t === 'function'
        ? props.t
        : function (key, fallback) { return fallback }
      const label = fillVars(t('proofStateBadge', '旧卡 · 第 {s} 步（当前第 {c} 步）'), {
        s: badge.stage,
        c: badge.currentStage,
      })
      return h('span', {
        className: 'dslc-proof-state-badge',
        key: 'proof-state-badge',
        style: S.proofStateBadge,
        'data-proof-state-badge': '1',
        'data-proof-card-state': badge.state,
      }, label)
    }

    /** Flatten + cap one snippet for the one-line feedback site summary. */
    function proofFeedbackSnippet(value, max) {
      const limit = Number.isInteger(max) && max > 0 ? max : 200
      const cleaned = String(value === null || value === undefined ? '' : value)
        .replace(/\s+/g, ' ').replace(/[\[\]|]/g, ' ').trim()
      if (cleaned === '') return ''
      return cleaned.length > limit ? cleaned.slice(0, limit - 1) + '…' : cleaned
    }

    /**
     * #355 P2: 【反馈】 is one-tap send (#325), so an empty prefix leaves the
     * main model with no scene at all. Attach a compact site summary —
     * recent input / last step / status / diagnostics count — and nothing
     * else (no statement, goals, hints or diagnostics body).
     * #364: `最近输入` keeps up to 200 chars (was 60); `最后一步` stays 80.
     * #366: append-only context after `diag：N` — `目标：1/N` (multi-goal cards),
     * `partial=1` (partial plan subset), `计划：目标 k/N 待执行` (+`（已就绪）` when
     * ready). Counts/indexes only; never the plan/instruction or target-goal body.
     */
    function proofFeedbackSummary(payload, currentDraft) {
      const source = isRecord(payload) ? payload : {}
      const tactics = normalizePoints(source.tactics)
      const lastStep = proofFeedbackSnippet(tactics.length > 0 ? tactics[tactics.length - 1] : '', 80)
      const typed = typeof currentDraft === 'string' ? currentDraft.trim() : ''
      const recent = proofFeedbackSnippet(typed !== '' ? typed : (textOf(source.lastInput) || textOf(source.draft)), 200)
      const status = textOf(source.status) || 'open'
      const rawDiagCount = Array.isArray(source.diagnostics) ? source.diagnostics.filter(isRecord).length : 0
      const diagCount = rawDiagCount > 0 ? rawDiagCount : (isRecord(source.stale) ? 1 : 0)
      const parts = []
      if (recent !== '') parts.push('最近输入：' + recent)
      if (lastStep !== '') parts.push('最后一步：' + lastStep)
      parts.push('结果：' + status)
      parts.push('diag：' + diagCount)
      /* #366：多目标卡当前只呈现 goals[0]（目标 1），带出 1/N 让主模型知道不是只剩一个目标。 */
      if (Array.isArray(source.goals) && source.goals.length > 1) {
        parts.push('目标：1/' + source.goals.length)
      }
      if (source.partial === true) parts.push('partial=1')
      if (isRecord(source.pendingPlan)) {
        const plan = source.pendingPlan
        const rawTarget = Number(plan.targetIndex)
        const rawTotal = Number(plan.total)
        const target = Number.isInteger(rawTarget) && rawTarget > 0 ? rawTarget : 1
        const total = Number.isInteger(rawTotal) && rawTotal > 0 ? rawTotal : target
        parts.push('计划：目标 ' + target + '/' + total + ' 待执行' + (plan.ready === true ? '（已就绪）' : ''))
      }
      return '[' + parts.join('；') + ']'
    }

    /* P2（#353）：goal / proof 卡每次内容变化渲染时上报一条**元数据**（kind / problem /
     * status / cardstage / diags 计数 / stale 标志；绝不含 note、诊断正文或题面）。
     * 同一内容（去重 key）重复渲染不重复上报；流式半截预览不上报。 */
    let lastProofCardReportKey = ''
    function reportProofCard(card) {
      if (!isRecord(card) || (card.kind !== 'goal' && card.kind !== 'proof')) return
      const payload = isRecord(card.payload) ? card.payload : {}
      const problemId = proofAnchorOf(payload)
      if (problemId === '') return
      const status = textOf(payload.status) || 'open'
      const stageNum = Number(payload.stage)
      const stage = Number.isInteger(stageNum) && stageNum >= 0 ? stageNum : 0
      const rawDiagCount = Array.isArray(payload.diagnostics) ? payload.diagnostics.filter(isRecord).length : 0
      const diagCount = rawDiagCount > 0 ? rawDiagCount : (isRecord(payload.stale) ? 1 : 0)
      const stale = status === 'stale' ? 1 : 0
      const key = card.kind + '|' + problemId + '|' + status + '|' + stage + '|' + diagCount + '|' + stale
      if (key === lastProofCardReportKey) return
      lastProofCardReportKey = key
      report('proof-card', 'kind=' + encodeURIComponent(card.kind)
        + '&problem=' + encodeURIComponent(problemId)
        + '&status=' + encodeURIComponent(status)
        + '&cardstage=' + encodeURIComponent(String(stage))
        + '&diags=' + diagCount
        + '&stale=' + stale)
    }

    /**
     * Send one explicit proof action through the composer seat (the same path a
     * typed message takes). Cards stay display-only: without the seat nothing is
     * rendered (never a dead control).
     */
    function sendProofAction(inputActions, text) {
      if (!isRecord(inputActions)) return false
      if (typeof inputActions.setDraft !== 'function' || typeof inputActions.submit !== 'function') return false
      try {
        inputActions.setDraft(text)
        inputActions.submit()
        /* 用户 2026-12-17：「点击按钮到发送，整个过程不是很丝滑」——DSH 的发送机在 Host
         * 回执前会把 sent draft 留在可读编辑器里；按钮发的都是协议原文（`> id · 提交这一步\n…`
         * 多行、或 `反馈证明卡 bug（…）：`），会在输入框闪一下/撑高再清空。`submit()` 已在
         * 调用时快照了 draft 与 attempt，随后 `setDraft('')` 立即清空编辑器（`sending` 阶段
         * 的 `draft-changed` 被状态机忽略；回执成功后它再 commit 一次空稿，无副作用）⇒
         * 点击后输入框不闪原文、不跳高度；失败时按钮可再点（草稿不再留框里）。 */
        if (typeof inputActions.setDraft === 'function') inputActions.setDraft('')
        return true
      } catch (error) {
        return false
      }
    }

    function proofActionButton(label, title, action, onClick, state, extra) {
      const opts = isRecord(state) ? state : {}
      const busy = opts.busy === true
      const primary = opts.primary === true
      return h('button', Object.assign({
        type: 'button',
        key: action,
        className: 'dslc-proof-btn' + (primary ? ' dslc-proof-btn-primary' : '') + (busy ? ' is-sending' : ''),
        style: primary ? S.proofButtonPrimary : S.proofButton,
        'data-action': action,
        title: title,
        'aria-busy': busy ? 'true' : undefined,
        disabled: opts.disabled === true ? true : undefined,
        onClick: onClick,
      }, isRecord(extra) ? extra : {}), label)
    }

    /** Normalize `suggestion` / `suggestions` / `consult.suggestions` into one list (#357 C). */
    function suggestionListOf(payload) {
      const out = []
      const add = function (raw) {
        if (!isRecord(raw)) return
        const step = textOf(raw.step)
        if (step === '') return
        if (out.some(function (item) { return item.step === step })) return
        out.push({
          step: step,
          why: textOf(raw.why),
          closes: raw.closes === true,
          family: textOf(raw.family),
          source: textOf(raw.source) || 'advisor',
        })
      }
      if (isRecord(payload)) {
        add(payload.suggestion)
        if (Array.isArray(payload.suggestions)) payload.suggestions.forEach(add)
        const consult = isRecord(payload.consult) ? payload.consult : null
        if (consult !== null) {
          add(consult.suggestion)
          if (Array.isArray(consult.suggestions)) consult.suggestions.forEach(add)
        }
      }
      return out
    }

    /**
     * Advisor suggestion block (#357 C): verified step + why + 【用这一步】 /
     * 【确认闭合】. `payload.hintSuggestionFolded === true` renders the block
     * inside `<details data-hint-suggestion="1">` (hint cards: think first,
     * expand only if needed). The button sends `> <id> · 提交这一步 @s=...#...\n<step>`
     * (#364: the card's state token rides the first line) — the literal channel,
     * 0 translation — and only when clicked.
     */
    function SuggestionBlock(props) {
      const t = props.t
      const payload = isRecord(props.payload) ? props.payload : {}
      const inputActions = props.inputActions
      const [sending, setSending] = React.useState('')
      const items = suggestionListOf(payload)
      if (items.length === 0) return null
      const anchor = textOf(props.anchor) || proofAnchorOf(payload)
      if (anchor === '') return null
      const folded = payload.hintSuggestionFolded === true && props.allowFold !== false
      const canSend = isRecord(inputActions)
        && typeof inputActions.setDraft === 'function'
        && typeof inputActions.submit === 'function'
      const sendOne = function (item, index) {
        if (sending !== '' || !canSend || item.step === '') return
        setSending(String(index))
        let ok = false
        try {
          ok = sendProofAction(inputActions, proofSubmitTag(anchor, payload, item.step))
        } catch (error) { ok = false }
        if (!ok) setSending('')
        else if (typeof setTimeout === 'function') setTimeout(function () { setSending('') }, 1500)
        if (ok) report('proof-use-suggestion', 'index=' + index + '&closes=' + (item.closes ? 1 : 0))
      }
      const blocks = items.map(function (item, index) {
        const label = item.closes ? t('proofConfirmClose', '确认闭合') : t('proofUseSuggestion', '用这一步')
        return h('div', {
          className: 'dslc-suggestion',
          key: 'suggestion-' + index,
          style: S.suggestion,
          'data-suggestion': '1',
          'data-suggestion-closes': item.closes ? '1' : undefined,
        }, [
          h('pre', { className: 'dslc-suggestion-step', key: 'step', style: S.suggestionStep, 'data-suggestion-step': '1' },
            h('code', {}, highlightLean(item.step))),
          item.why !== ''
            ? h('p', { className: 'dslc-suggestion-why', key: 'why', style: S.suggestionWhy, 'data-suggestion-why': '1' }, inlineNodes(item.why))
            : null,
          canSend
            ? proofActionButton([proofIcon('submit'), ' ' + label],
              t('proofUseSuggestionHint', '把这条已通过内核验证的一步填进输入并提交（0 次翻译；不自动执行任何别的步骤）'),
              'proof-use-suggestion',
              function () { sendOne(item, index) },
              { busy: sending === String(index), disabled: sending !== '', primary: item.closes === true },
              { key: 'use-suggestion-' + index, 'data-suggestion-index': String(index), 'data-closes': item.closes ? '1' : '0' })
            : null,
        ])
      })
      if (folded) {
        return h('details', {
          className: 'dslc-hint-suggestion',
          key: 'hint-suggestion',
          style: S.hintSuggestion,
          'data-hint-suggestion': '1',
        }, [
          h('summary', { className: 'dslc-hint-suggestion-summary', key: 'summary', style: S.hintSuggestionSummary },
            t('proofHintFoldSummary', '可选下一步（1 步）') + ' · ' + t('proofHintFoldHint', '先按课程提示想；需要时展开')),
          ...blocks,
        ])
      }
      return h('div', { className: 'dslc-suggestions', key: 'suggestions', style: S.suggestions, 'data-suggestions': '1' }, blocks)
    }

    /**
     * In-card step input + explicit action buttons.
     *
     * #299: the chat composer's free text is never interpreted as a proof step
     * (it goes to the main model). The learner writes the step HERE and clicks
     * 【提交】; the click sends one tagged user message, exactly like
     * typing, so the character stream stays the single source of truth.
     * #325: every button goes through the same composer path (setDraft +
     * submit) — 【反馈】 sends its bug-report prefix right away instead of
     * only prefilling the composer.
     */
    function ProofActions(props) {
      const t = props.t
      const payload = isRecord(props.payload) ? props.payload : {}
      const inputActions = props.inputActions
      const anchor = proofAnchorOf(payload)
      /* #364: every action tag carries the card's own state token on the first
       * line (`> anchor · 提示 @s=2#220b1831`) so the server resolves the base
       * from the card the learner clicked, not from the latest stage. */
      const token = proofStateTokenFor(anchor, payload)
      const actionTag = function (verb) { return '> ' + anchor + ' · ' + verb + ' @' + token }
      const status = textOf(payload.status) || 'open'
      const closed = status === 'closed'
      const skipped = status === 'skipped'
      const stale = status === 'stale'
      const rewindTarget = Number(payload.rewind)
      const canRewind = stale && Number.isInteger(rewindTarget) && rewindTarget >= 0
      /* #357: confirm card (重来/重做这题) + closed-card 撤销闭合 (gated on the
       * server-provided `reopen`/`canReopen` so old cards never show a dead button). */
      const confirm = isRecord(payload.confirm) ? payload.confirm : null
      /* #366：跨目标待执行计划由服务端挂在目标卡 payload 上（open/note/rejected）；
       * 闭合/跳过/确认卡按契约不带，即使旧卡带着也不出按钮。编号沿用入队时的
       * `目标 k/N`（当前目标视图恒为 1，k 是计划要执行的那一个）。 */
      const pendingPlan = isRecord(payload.pendingPlan) ? payload.pendingPlan : null
      const pendingRawTarget = pendingPlan !== null ? Number(pendingPlan.targetIndex) : 0
      const pendingRawTotal = pendingPlan !== null ? Number(pendingPlan.total) : 0
      const pendingTarget = Number.isInteger(pendingRawTarget) && pendingRawTarget > 0 ? pendingRawTarget : 1
      const pendingTotal = Number.isInteger(pendingRawTotal) && pendingRawTotal > 0 ? pendingRawTotal : pendingTarget
      const reopenRaw = Number(payload.reopen)
      const canReopen = (Number.isInteger(reopenRaw) && reopenRaw >= 0) || payload.canReopen === true
      const reopenTarget = Number.isInteger(reopenRaw) && reopenRaw >= 0
        ? reopenRaw
        : Math.max(0, (Number.isInteger(Number(payload.stage)) ? Number(payload.stage) : 1) - 1)
      const canSend = isRecord(inputActions)
        && typeof inputActions.setDraft === 'function'
        && typeof inputActions.submit === 'function'
      const draftValue = textOf(payload.draft)
      const [draft, setDraft] = React.useState(draftValue)
      /* 点击即反馈（用户 2026-12-17：「点击按钮到发送，整个过程不是很丝滑」）：
       * 点击后按钮立刻进入 sending（禁用 + 轻微呼吸态），底部提示换成「已发送，正在等结果…」；
       * 1.5s 后自动恢复（旧卡还能再点；新卡通常已回来）。测试环境的 useState setter 是
       * no-op ⇒ 同步测试里 sending 恒为 ''，点击行为不受影响。 */
      const [sending, setSending] = React.useState('')
      React.useEffect(function () { setDraft(draftValue) }, [draftValue])
      if (!canSend || anchor === '') return null
      const send = function (suffix) { return sendProofAction(inputActions, actionTag(suffix)) }
      const launch = function (action, run) {
        if (sending !== '') return false
        setSending(action)
        let ok = false
        try { ok = run() === true } catch (error) { ok = false }
        if (!ok) setSending('')
        else if (typeof setTimeout === 'function') setTimeout(function () { setSending('') }, 1500)
        return ok
      }
      const buttonState = function (action) { return { busy: sending === action, disabled: sending !== '' } }
      const submit = function () {
        const step = String(draft).trim()
        if (step === '') return
        launch('submit', function () {
          const ok = sendProofAction(inputActions, actionTag('提交这一步') + '\n' + step)
          if (ok) setDraft('')
          return ok
        })
      }
      const stage = proofStageOf(payload)
      /* #355 P2：一键发送也带上最小现场摘要（最近输入 / 最后一步 / 结果 / diag），
       * 主模型不必再翻日志还原现场；仍是同一条 composer 自动发送路径（#325）。
       * #364：反馈带阶段 + 状态 token；stage 0 不写「阶段 0」，只带 token。 */
      const feedbackDraft = '反馈证明卡 bug（' + anchor
        + (stage > 0 ? '，阶段 ' + stage : '') + '，@' + token + '）：'
        + proofFeedbackSummary(payload, draft)
      const buttons = []
      if (confirm !== null && Array.isArray(confirm.actions)) {
        confirm.actions.forEach(function (item, index) {
          if (!isRecord(item) || textOf(item.tag) === '') return
          const tag = textOf(item.tag)
          const action = textOf(item.action) || 'proof-confirm'
          const key = 'confirm-' + index
          buttons.push(proofActionButton(textOf(item.label) || tag,
            t('proofConfirmHint', '确认后才会执行；不会自动清空进度'), action,
            function () {
              launch(key, function () {
                const ok = sendProofAction(inputActions, actionTag(tag))
                if (ok) report('proof-confirm', 'tag=' + encodeURIComponent(tag))
                return ok
              })
            }, { busy: sending === key, disabled: sending !== '', primary: item.primary === true },
            { key: key, 'data-confirm-tag': tag }))
        })
      }
      if (!closed && !skipped && confirm === null) {
        /* 旧步骤失效（#353 P1-3）：恢复动作优先——先回到失效步之前的已判前缀，
         * 再换一种写法提交；按钮回退 tag 沿用 `回到第 N 步`（0 = 回到最初）。 */
        if (canRewind) {
          const rewindLabel = rewindTarget === 0
            ? t('proofStaleRewindStart', '回到最初')
            : fillVars(t('proofStaleRewind', '回到第 {n} 步'), { n: rewindTarget })
          const rewindTitle = rewindTarget === 0
            ? t('proofStaleRewindStartHint', '回到这道证明的最初状态，从头再写')
            : fillVars(t('proofStaleRewindHint', '丢弃失效的后续步骤，回到第 {n} 步，再换一种写法提交'), { n: rewindTarget })
          buttons.push(proofActionButton([proofIcon('undo'), ' ' + rewindLabel], rewindTitle,
            'proof-rewind-stale', function () {
              launch('rewind', function () {
                const ok = sendProofAction(inputActions, actionTag('回到第 ' + rewindTarget + ' 步'))
                if (ok) report('proof-rewind', 'from=stale&to=' + rewindTarget)
                return ok
              })
            }, { busy: sending === 'rewind', disabled: sending !== '', primary: true },
            { 'data-rewind': String(rewindTarget) }))
        }
        buttons.push(h('button', {
          type: 'button',
          key: 'submit',
          className: 'dslc-proof-btn' + (stale ? '' : ' dslc-proof-btn-primary') + (sending === 'submit' ? ' is-sending' : ''),
          style: stale ? S.proofButton : S.proofButtonPrimary,
          'data-action': 'proof-submit',
          disabled: String(draft).trim() === '' || sending !== '',
          'aria-busy': sending === 'submit' ? 'true' : undefined,
          title: t('proofSubmitHint', '把这一步交给内核判卷；判不过会回诊断，证明体保持在上一步'),
          onClick: submit,
        }, [proofIcon('submit'), ' ' + t('proofSubmit', '提交')]))
        buttons.push(proofActionButton([proofIcon('hint'), ' ' + t('proofHint', '提示')],
          t('proofHintHint', '看这道题的课程提示（不含答案）'), 'proof-hint',
          function () { launch('hint', function () { return send('提示') }) }, buttonState('hint')))
        /* #366：待执行计划按钮紧跟在【提示】之后、换题/反馈之前——按钮顺序保持
         * 提交 → 提示 → [执行计划, 取消计划] → [恢复第 N 步] → 换题 → 反馈。
         * 两者都走同一 action tag 通道（`> anchor · 执行计划 @token`），无正文。 */
        if (pendingPlan !== null) {
          buttons.push(proofActionButton([proofIcon('submit'), ' ' + t('proofPlanExecute', '执行计划')],
            t('proofPlanExecuteHint', '立即按顺序执行已记下的待执行计划；目标还没轮到时会说明当前还差什么'),
            'proof-plan-execute',
            function () {
              launch('plan-execute', function () {
                const ok = send('执行计划')
                if (ok) report('proof-plan-execute', 'target=' + pendingTarget + '/' + pendingTotal)
                return ok
              })
            }, buttonState('plan-execute'), { 'data-execute-plan': '1' }))
          buttons.push(proofActionButton(t('proofPlanCancel', '取消计划'),
            t('proofPlanCancelHint', '丢弃已记下的待执行计划；当前证明步骤不受影响'),
            'proof-plan-cancel',
            function () {
              launch('plan-cancel', function () {
                const ok = send('取消计划')
                if (ok) report('proof-plan-cancel', 'target=' + pendingTarget + '/' + pendingTotal)
                return ok
              })
            }, buttonState('plan-cancel'), { 'data-cancel-plan': '1' }))
        }
      }
      /* 「继续做题」（用户 2026-12-17）：闭合/跳过卡给按钮回选择题——发**纯文本** `继续做题`
       * （不是证明 tag：quiz 快路径把它当 `next` + noLesson 直接出下一道选择题/代码题；
       * 证明已记录/已跳过，issued_proof 已清）。证明还在飞时不给（继续写下一步即可）。 */
      if (closed || skipped) {
        buttons.push(proofActionButton([proofIcon('continue'), ' ' + t('proofContinue', '继续做题')],
          t('proofContinueHint', '回到普通做题（选择题）；证明已记录'), 'proof-continue',
          function () { launch('continue', function () { return sendProofAction(inputActions, '继续做题') }) },
          buttonState('continue')))
      }
      if (closed && canReopen) {
        buttons.push(proofActionButton([proofIcon('undo'), ' ' + t('proofReopen', '撤销闭合')],
          fillVars(t('proofReopenHint', '回到闭合前一步（第 {n} 步），证明重新打开；可再提交/修改'), { n: reopenTarget }),
          'proof-reopen',
          function () {
            launch('reopen', function () {
              const ok = sendProofAction(inputActions, actionTag('撤销闭合'))
              if (ok) report('proof-reopen', 'to=' + reopenTarget)
              return ok
            })
          }, buttonState('reopen'), { 'data-reopen': String(reopenTarget) }))
      }
      /* #364：有保留的后续分支（payload.future = {stage, baseStage}）时给【恢复第 N 步】。
       * 发 `恢复后续`（带本卡 stage/token）→ 引擎交换当前分支与保留分支；当前分支会存成
       * 新的 future，所以可再切回。闭合/跳过卡不显示。 */
      const futureStage = proofFutureStageOf(payload)
      if (futureStage >= 0 && !closed && !skipped && confirm === null) {
        buttons.push(proofActionButton(
          [proofIcon('undo'), ' ' + fillVars(t('proofRestoreFuture', '恢复第 {n} 步'), { n: futureStage })],
          fillVars(t('proofRestoreFutureHint', '切换到保留的第 {n} 步后续分支；当前分支会保留，可随时切回'), { n: futureStage }),
          'proof-restore-future',
          function () {
            launch('restore-future', function () {
              const ok = sendProofAction(inputActions, actionTag('恢复后续'))
              if (ok) report('proof-restore-future', 'to=' + futureStage)
              return ok
            })
          }, buttonState('restore-future'), { 'data-restore-future': String(futureStage) }))
      }
      buttons.push(proofActionButton([proofIcon('swap'), ' ' + t('proofSwap', '换题')],
        t('proofSwapHint', '换一道证明题'), 'proof-swap',
        function () { launch('swap', function () { return send('换题') }) }, buttonState('swap')))
      buttons.push(proofActionButton([proofIcon('feedback'), ' ' + t('proofFeedback', '反馈')],
        t('proofFeedbackHint', '点一下直接发送「反馈证明卡 bug（…）：」+ 现场摘要给主模型（不判分、不推进证明）；有补充再追一句'), 'proof-feedback',
        function () { launch('feedback', function () { return sendProofAction(inputActions, feedbackDraft) }) },
        buttonState('feedback')))
      const inputRow = (!closed && !skipped && confirm === null)
        ? h('textarea', {
          className: 'dslc-proof-input',
          key: 'input',
          style: S.proofInput,
          rows: 2,
          value: draft,
          'data-action': 'proof-step-input',
          placeholder: t('proofStepPlaceholder', '在这里写这一步想做什么（中文或一条 tactic；Enter 提交，Shift+Enter 换行）'),
          onChange: function (event) {
            setDraft(event !== null && event !== undefined && event.target ? String(event.target.value) : '')
          },
          /* Enter 直接提交（Shift+Enter 换行；输入法组合中不触发）——和聊天框手感一致 */
          onKeyDown: function (event) {
            if (event === null || event === undefined || event.key !== 'Enter') return
            if (event.shiftKey === true || event.isComposing === true) return
            if (event.nativeEvent !== null && event.nativeEvent !== undefined && event.nativeEvent.isComposing === true) return
            if (typeof event.preventDefault === 'function') event.preventDefault()
            submit()
          },
        })
        : null
      return h('div', {
        className: 'dslc-proof-actions',
        'data-action': 'proof-actions',
        style: S.proofActionsWrap,
      }, [
        inputRow,
        h('div', { className: 'dslc-proof-buttons', key: 'buttons', style: S.proofButtons }, buttons),
        h('p', { className: 'dslc-goal-note', key: 'hint', style: S.goalNote, role: 'status' },
          sending !== ''
            ? t('proofSent', '已发送，正在等结果…')
            : t('proofActionHint', '聊天框里的自由文字会交给老师模型；证明步骤请写在上面的输入框里。')),
      ])
    }

    /** Kernel goal objects → hypotheses + ⊢ blocks (same runs as the sidebar panel). */
    function goalBlocks(t, rawGoals) {
      const goals = Array.isArray(rawGoals) ? rawGoals.filter(isRecord) : []
      return goals.map(function (goal, index) {
        const binders = Array.isArray(goal.binders) ? goal.binders.filter(isRecord) : []
        return h('div', { className: 'dslc-goal', key: 'goal-' + index, 'data-goal-index': index, style: S.goalBlock },
          goals.length > 1
            ? h('p', { className: 'dslc-goal-head', key: 'head', style: S.goalHead },
              t('goalIndex', '目标') + ' ' + (index + 1) + '/' + goals.length)
            : null,
          binders.length > 0
            ? h('div', { className: 'dslc-hyps', key: 'hyps', style: S.hyps },
              binders.map(function (binder, binderIndex) {
                return h('div', { className: 'dslc-hyp', key: 'hyp-' + binderIndex, style: S.hyp },
                  h('span', { className: 'dslc-hyp-name', style: S.hypName }, String(binder.name || '')),
                  h('span', { className: 'dslc-hyp-sep', style: S.hypSep }, ' : '),
                  h('span', { className: 'dslc-hyp-ty', style: S.hypTy },
                    semanticRuns(binder.ty_runs, binder.ty)))
              }))
            : null,
          h('div', { className: 'dslc-goal-text', key: 'goal-text', style: S.goalText },
            h('span', { className: 'dslc-turnstile', style: S.turnstile }, '⊢ '),
            h('span', { className: 'dslc-goal-ty', style: S.goalTy },
              semanticRuns(goal.goal_runs, goal.goal))))
      })
    }

    /** 做题卡：题面、初始目标、显式动作（输入框 + 提交/提示/跳过/换题）。 */
    /* #299 反馈：按钮上用内联 SVG 图标，不用 emoji（2026-12-14 用户要求）。 */
    const PROOF_ICON_PATHS = {
      submit: 'M20 6L9 17l-5-5',
      hint: 'M9 18h6M10 22h4M12 2a7 7 0 1 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z',
      skip: 'M5 4l10 8-10 8V4zM19 5v14',
      swap: 'M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3',
      feedback: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
      undo: 'M3 7v6h6M3 13a9 9 0 1 0 3-7.7L3 8',
      continue: 'M5 12h14M12 5l7 7-7 7',
    }

    function proofIcon(name) {
      const d = PROOF_ICON_PATHS[name] ?? ''
      if (d === '') return null
      return h('svg', {
        className: 'dslc-icon dslc-icon-' + name,
        key: 'icon-' + name,
        width: 14,
        height: 14,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
        style: { flex: '0 0 auto', verticalAlign: '-2px' },
      }, h('path', { d: d }))
    }

    function proofCard(t, payload, inputActions) {
      const id = textOf(payload.id)
      const source = textOf(payload.source)
      const title = textOf(payload.title)
      const gloss = textOf(payload.gloss)
      const statement = textOf(payload.statement)
      const ask = textOf(payload.ask)
      const stateNotice = textOf(payload.stateNotice)
      const available = normalizePoints(payload.available)
      const tactics = normalizePoints(payload.tactics)
      const goals = Array.isArray(payload.goals) ? payload.goals.filter(isRecord) : []
      const stage = Number(payload.stage)
      const hasStage = Number.isInteger(stage) && stage > 0
      /* #364: the tag anchor is the id (fall back to `problem` for id-less cards);
       * badge + action token use the same anchor so the hash matches the tag. */
      const anchor = id !== '' ? id : proofAnchorOf(payload)
      const statePayload = Object.assign({}, payload, { problem: anchor })
      return cardShell('proof', [
        h('div', { className: 'dslc-proof-head', key: 'head', style: S.proofHead },
          h('span', { className: 'dslc-chip dslc-chip-proof', key: 'kind', style: Object.assign({}, S.chip, S.chipProof) },
            t('proofChip', '证明题')),
          id !== '' ? h('span', { className: 'dslc-proof-id', key: 'id', style: S.proofId }, id) : null,
          hasStage
            ? h('span', { className: 'dslc-chip dslc-chip-open', key: 'stage', style: Object.assign({}, S.chip, S.chipOpen) },
              fillVars(t('proofStage', '阶段 {n}'), { n: stage }))
            : null,
          h(ProofStateBadge, { key: 'state-badge', payload: statePayload, t: t })),
        source !== ''
          ? h('p', { className: 'dslc-proof-source', key: 'source', style: S.proofSource },
            t('sourceLabel', '出处') + '：' + source)
          : null,
        title !== '' ? h('p', { className: 'dslc-heading', key: 'title', style: S.heading }, inlineNodes(title)) : null,
        gloss !== '' ? h('p', { className: 'dslc-plain', key: 'gloss', style: S.plain }, inlineNodes(gloss)) : null,
        statement !== ''
          ? h('pre', { className: 'dslc-def dslc-statement', key: 'statement', style: S.def },
            h('code', {}, highlightLean(statement)))
          : null,
        tactics.length > 0
          ? h('div', { className: 'dslc-tactics', key: 'tactics', style: S.tactics },
            h('p', { className: 'dslc-sheading', key: 'tactics-head', style: S.sheading },
              t('goalTactics', '已落 tactic')),
            h('pre', { className: 'dslc-def dslc-tactics-code', key: 'tactics-code', style: S.def },
              h('code', {}, highlightLean(tactics.map(normalizeTacticText).filter((text) => text !== '').join('\n')))))
          : null,
        goals.length > 0
          ? h('div', { className: 'dslc-goal-section', key: 'goals', style: S.goalSection },
            h('p', { className: 'dslc-sheading', key: 'goals-head', style: S.sheading },
              t('proofInitialGoal', '当前目标')),
            goalBlocks(t, goals))
          : null,
        available.length > 0
          ? h('p', { className: 'dslc-goal-note', key: 'available', style: S.goalNote },
            t('proofAvailable', '可用') + '：' + available.join(' · '))
          : null,
        ask !== '' ? h('p', { className: 'dslc-code-hint', key: 'ask', style: S.codeHint }, ask) : null,
        stateNotice !== ''
          ? h('p', { className: 'dslc-card-state-notice', key: 'state-notice', 'data-card-state-notice': '1', style: S.cardStateNotice },
            inlineNodes(stateNotice))
          : null,
        h(ProofActions, {
          key: 'actions',
          t: t,
          payload: Object.assign({}, payload, { problem: anchor, status: textOf(payload.status) || 'open' }),
          inputActions: inputActions,
        }),
      ])
    }

    /** 诊断消息折叠（#353 P1-3）：`elab-implicit-argument-unsolved` 等消息把 >1k 字的
     * `出路 ① …` 整段塞在正文里；正文只留第一段（或截到 ~180 字），其余收进
     * `<details class="dslc-diag-details">`，默认折叠。 */
    const DIAG_FOLD_CHARS = 180
    function foldDiagnosticMessage(message) {
      const text = String(message).replace(/\r\n/g, '\n')
      const workaround = /\n\s*(?:出路|【出路】|Workaround|Way out)/i.exec(text)
      if (workaround !== null && workaround.index > 0) {
        const summary = text.slice(0, workaround.index).trim()
        const detail = text.slice(workaround.index).trim()
        if (summary !== '' && detail !== '') return { summary: summary, detail: detail, folded: true }
      }
      if (text.length > 260) {
        let cut = text.search(/\n\s*\n/)
        if (cut < 20 || cut > DIAG_FOLD_CHARS + 40) cut = DIAG_FOLD_CHARS
        const summary = text.slice(0, cut).trim()
        const detail = text.slice(cut).trim()
        if (summary !== '' && detail !== '') return { summary: summary + '…', detail: detail, folded: true }
      }
      return { summary: text, detail: '', folded: false }
    }

    /** 目标卡：阶段判决、已接受步骤（带回退）、剩余目标、提示、诊断、显式动作。 */
    function goalCard(t, payload, inputActions) {
      const status = textOf(payload.status) || 'open'
      const stage = Number(payload.stage)
      const hasStage = Number.isInteger(stage) && stage >= 0
      /* #324 过程卡保留题目：与 proof 卡同源的出处 / 干净标题 / 定理声明；
       * 旧消息里的旧 goal 卡没有这些字段 ⇒ 不渲染、不造空块。 */
      const source = textOf(payload.source)
      const title = textOf(payload.title)
      const statement = textOf(payload.statement)
      const tactics = normalizePoints(payload.tactics)
      /* #357 C: read-only consult payloads (`consult.goals` may be plain strings). */
      const consult = isRecord(payload.consult) ? payload.consult : null
      const consultKind = consult !== null ? textOf(consult.kind) : ''
      const consultGoals = consult !== null && Array.isArray(consult.goals)
        ? consult.goals.map(function (item) {
          return typeof item === 'string' ? { goal: item, goal_runs: [], binders: [] } : item
        }).filter(isRecord)
        : []
      const rawGoals = Array.isArray(payload.goals) ? payload.goals.filter(isRecord) : []
      const goals = rawGoals.length > 0 ? rawGoals : consultGoals
      const closeOrigin = textOf(payload.closeOrigin)
      const stale = isRecord(payload.stale) ? payload.stale : null
      const rawDiagnostics = Array.isArray(payload.diagnostics) ? payload.diagnostics.filter(isRecord) : []
      /* 旧步骤失效卡（#353）：`stale` 是主诊断；即使 diagnostics 为空也把它渲染出来。 */
      const diagnostics = rawDiagnostics.length > 0
        ? rawDiagnostics
        : (stale !== null && (textOf(stale.message) !== '' || textOf(stale.code) !== '') ? [stale] : [])
      const hints = Array.isArray(payload.hints) ? payload.hints.filter(isRecord) : []
      const note = textOf(payload.note)
      const stateNotice = textOf(payload.stateNotice)
      /* #366：跨目标待执行计划（服务端在目标卡上挂 `pendingPlan`）。有 instruction
       * 才渲染计划块；编号沿用入队时的 `目标 k/N`（当前目标视图恒为 1）。 */
      const pendingPlan = isRecord(payload.pendingPlan) ? payload.pendingPlan : null
      const pendingInstruction = pendingPlan !== null ? textOf(pendingPlan.instruction) : ''
      const pendingRawTarget = pendingPlan !== null ? Number(pendingPlan.targetIndex) : 0
      const pendingRawTotal = pendingPlan !== null ? Number(pendingPlan.total) : 0
      const pendingTarget = Number.isInteger(pendingRawTarget) && pendingRawTarget > 0 ? pendingRawTarget : 1
      const pendingTotal = Number.isInteger(pendingRawTotal) && pendingRawTotal > 0 ? pendingRawTotal : pendingTarget
      const pendingReady = pendingPlan !== null && pendingPlan.ready === true
      const pendingTargetGoal = pendingPlan !== null ? textOf(pendingPlan.targetGoal) : ''
      const problemId = proofAnchorOf(payload)
      const closed = status === 'closed'
      const consultChip = consultKind === 'meta'
        ? t('proofConsultMeta', '只读说明')
        : consultKind === 'next'
          ? t('proofConsultNext', '下一步建议')
          : consultKind === 'check'
            ? t('proofConsultCheck', '检查结果')
            : consultKind === 'why'
              ? t('proofConsultWhy', '为什么错')
              : ''
      const statusText = closed
        ? t('goalStatusClosed', '证明闭合')
        : status === 'stale'
          ? t('goalStatusStale', '旧步骤已失效')
          : status === 'error'
            ? t('goalStatusError', '引擎没答上')
            : status === 'rejected'
              ? t('goalStatusRejected', '这一步内核不认')
              : status === 'note'
                ? (consultChip !== ''
                  ? consultChip
                  : (hints.length > 0 ? t('proofHintCard', '课程提示') : t('goalStatusNote', '这一步没落成 tactic')))
                : status === 'confirm'
                  ? t('goalStatusConfirm', '请确认')
                  : status === 'skipped'
                    ? t('goalStatusSkipped', '已跳过这道题')
                    : fillVars(t('goalStatusOpen', '还差 {n} 个目标'), { n: goals.length })
      const statusStyle = closed
        ? Object.assign({}, S.chip, S.chipOk)
        : status === 'stale'
          ? Object.assign({}, S.chip, S.chipOpen)
          : status === 'error'
            ? Object.assign({}, S.chip, S.chipBad)
            : status === 'rejected'
              ? Object.assign({}, S.chip, S.chipBad)
              : status === 'note'
                ? Object.assign({}, S.chip, S.chipNote)
                : status === 'skipped'
                  ? Object.assign({}, S.chip, S.chipSkip)
                  : Object.assign({}, S.chip, S.chipOpen)
      /* Host 失败卡（#353）：耗时 / 尝试次数是元数据，不含任何盘面或诊断正文。 */
      const durationMs = Number(payload.durationMs)
      const attempts = Number(payload.attempts)
      const metaParts = []
      if (status === 'error') {
        if (Number.isFinite(durationMs) && durationMs >= 0) {
          metaParts.push(fillVars(t('goalElapsedMs', '耗时 {n} ms'), { n: Math.round(durationMs) }))
        }
        if (Number.isInteger(attempts) && attempts > 0) {
          metaParts.push(fillVars(t('goalAttempts', '尝试 {n} 次'), { n: attempts }))
        }
      }
      const metaText = metaParts.join(' · ')
      const stageText = hasStage ? fillVars(t('goalStage', '阶段 {n}'), { n: stage }) : ''
      const stageDisplay = (problemId !== '' ? problemId + ' · ' : '') + stageText
      const tacticsBlock = tactics.length > 0
        ? h('div', { className: 'dslc-tactics', key: 'tactics', style: S.tactics },
          h('p', { className: 'dslc-sheading', key: 'tactics-head', style: S.sheading },
            t('goalTactics', '已落 tactic')),
          h('div', { className: 'dslc-tactic-list', key: 'tactics-list', style: S.tacticList },
            tactics.map(function (line, index) {
              /* #355 P1-C：闭合卡把最后追加的那一步高亮出来——20 行列表里
               * 新落的 tactic 原本埋在底部，卡面像「系统自己闭合了」。 */
              const latest = closed && index === tactics.length - 1
              return h('div', {
                className: 'dslc-tactic-row' + (latest ? ' dslc-tactic-row-latest' : ''),
                key: 'tactic-' + index,
                style: S.tacticRow,
                'data-tactic-latest': latest ? '1' : undefined,
              },
                h('span', { className: 'dslc-tactic-no', style: S.tacticNo }, String(index + 1)),
                h('pre', { className: 'dslc-def dslc-tactics-code', key: 'code', style: S.def },
                  h('code', {}, highlightLean(normalizeTacticText(line)))))
            })))
        : null
      const hintsBlock = hints.length > 0
        ? h('div', { className: 'dslc-proof-hints', key: 'hints', style: S.hints },
          h('p', { className: 'dslc-sheading', key: 'hints-head', style: S.sheading },
            t('proofHintsTitle', '课程提示')),
          hints.map(function (hint, index) {
            const label = textOf(hint.label)
            const body = textOf(hint.body)
            if (body === '') return null
            return h('p', { className: 'dslc-proof-hint', key: 'hint-' + index, style: S.hint },
              (label !== '' ? '【' + label + '】' : '') + body)
          }))
        : null
      /* #366：待执行计划块——放在目标区之后、诊断/说明之前，和「还差哪些目标」紧挨着；
       * 指令保留换行（pre，纯文本，不做 Lean 高亮）；目标行任意断行。闭合/跳过/确认卡
       * 按契约不带 pendingPlan；即使旧卡带着，也不渲染一个没有【执行计划】按钮的死块。 */
      const pendingPlanBlock = pendingPlan !== null && pendingInstruction !== ''
        && !closed && status !== 'skipped' && !isRecord(payload.confirm)
        ? h('div', {
          className: 'dslc-pending-plan',
          key: 'pending-plan',
          style: S.pendingPlan,
          'data-pending-plan': '1',
          'data-pending-plan-target': pendingTarget + '/' + pendingTotal,
        },
          h('p', {
            className: 'dslc-sheading',
            key: 'title',
            style: S.sheading,
            'data-pending-plan-title': '1',
          }, fillVars(t('pendingPlanTitle', '待执行计划（目标 {k}/{n}）'), { k: pendingTarget, n: pendingTotal })),
          h('p', {
            className: 'dslc-pending-plan-status',
            key: 'status',
            style: S.pendingPlanStatus,
            'data-pending-plan-status': pendingReady ? 'ready' : 'waiting',
          }, pendingReady
            ? t('pendingPlanReady', '目标已轮到：点【执行计划】立即追加这组步骤，或等它随下一步自动执行。')
            : fillVars(t('pendingPlanWait', '完成当前目标 1/{n} 后自动执行（本子集不能跨目标跳转）；也可先发「执行计划」查看状态，或「取消计划」。'), { n: pendingTotal })),
          h('pre', {
            className: 'dslc-pending-plan-text',
            key: 'instruction',
            style: S.pendingPlanText,
            'data-pending-plan-instruction': '1',
          }, pendingInstruction),
          pendingTargetGoal !== ''
            ? h('p', {
              className: 'dslc-pending-plan-goal',
              key: 'goal',
              style: S.pendingPlanGoal,
              'data-pending-plan-goal': '1',
            }, fillVars(t('pendingPlanTarget', '目标 {k}：'), { k: pendingTarget }) + pendingTargetGoal)
            : null)
        : null
      return cardShell('goal', [
        h('div', {
          className: 'dslc-proof-head',
          key: 'head',
          style: S.proofHead,
          'data-close-origin': closeOrigin !== '' ? closeOrigin : undefined,
          'data-consult-kind': consultKind !== '' ? consultKind : undefined,
        },
          h('span', { className: 'dslc-chip', key: 'status', 'data-status': status, style: statusStyle }, statusText),
          stageDisplay !== '' ? h('span', { className: 'dslc-proof-id', key: 'stage', style: S.proofId }, stageDisplay) : null,
          h(ProofStateBadge, { key: 'state-badge', payload: payload, t: t })),
        metaText !== ''
          ? h('p', { className: 'dslc-goal-meta', key: 'meta', 'data-goal-meta': 'error', style: S.goalMeta }, metaText)
          : null,
        source !== ''
          ? h('p', { className: 'dslc-proof-source', key: 'source', style: S.proofSource },
            t('sourceLabel', '出处') + '：' + source)
          : null,
        title !== '' ? h('p', { className: 'dslc-heading', key: 'title', style: S.heading }, inlineNodes(title)) : null,
        statement !== ''
          ? h('pre', { className: 'dslc-def dslc-statement', key: 'statement', style: S.def },
            h('code', {}, highlightLean(statement)))
          : null,
        tacticsBlock,
        hintsBlock,
        goals.length > 0
          ? h('div', { className: 'dslc-goal-section', key: 'goals', style: S.goalSection }, goalBlocks(t, goals))
          : (closed
            ? h('p', { className: 'dslc-goal-empty', key: 'empty', style: S.goalEmpty },
              t('goalClosedNote', '没有剩余目标。'))
            : null),
        pendingPlanBlock,
        diagnostics.length > 0
          ? h('div', { className: 'dslc-diagnostics', key: 'diagnostics', style: S.diagnostics },
            h('p', { className: 'dslc-sheading', key: 'diag-head', style: S.sheading },
              t('goalDiagnostics', '诊断')),
            diagnostics.map(function (diagnostic, index) {
              const code = textOf(diagnostic.code)
              const message = textOf(diagnostic.message)
              const hint = textOf(diagnostic.hint)
              const line = Number(diagnostic.line)
              const step = Number(diagnostic.step)
              const hasStep = Number.isInteger(step) && step > 0
              const hasLine = Number.isFinite(line) && line > 0
              /* 旧步骤失效卡：诊断自身没带 step/line 时，用 `stale` 主诊断补上（1-based）。 */
              const staleStep = stale !== null ? Number(stale.step) : 0
              const staleLine = stale !== null ? Number(stale.line) : 0
              const isStalePrimary = stale !== null
                && (diagnostic === stale || (message !== '' && message === textOf(stale.message)))
              const shownStep = hasStep ? step : (isStalePrimary && Number.isInteger(staleStep) && staleStep > 0 ? staleStep : 0)
              const shownLine = hasLine ? line : (isStalePrimary && Number.isFinite(staleLine) && staleLine > 0 ? staleLine : 0)
              const meta = []
              if (shownStep > 0) meta.push(fillVars(t('goalStep', '第 {n} 步'), { n: shownStep }))
              if (shownLine > 0) meta.push(fillVars(t('goalLine', '第 {n} 行'), { n: shownLine }))
              const metaText = meta.join(' · ')
              const fold = foldDiagnosticMessage(message)
              /* 内核 hint 也可能很长（如 strict 隐式参数说明 ~240 字）：超过一小段就一并折叠。 */
              const longHint = hint !== '' && hint.length > 120
              const detailParts = []
              if (fold.folded) detailParts.push(fold.detail)
              if (longHint) detailParts.push(hint)
              const detailText = detailParts.join('\n\n')
              return h('div', {
                className: 'dslc-diag',
                key: 'diag-' + index,
                style: S.diag,
                'data-diag-code': code !== '' ? code : undefined,
                'data-diag-step': shownStep > 0 ? String(shownStep) : undefined,
                'data-diag-line': shownLine > 0 ? String(shownLine) : undefined,
                'data-diag-stale': isStalePrimary ? '1' : undefined,
              },
              code !== '' || metaText !== ''
                ? h('p', { className: 'dslc-diag-code', key: 'code', style: S.diagCode },
                  code + (metaText !== '' ? (code !== '' ? ' · ' : '') + metaText : ''))
                : null,
              message !== ''
                ? h('p', { className: 'dslc-diag-msg', key: 'message', style: S.diagMsg }, inlineNodes(fold.summary))
                : null,
              hint !== '' && !longHint
                ? h('p', { className: 'dslc-diag-hint', key: 'hint', style: S.diagHint },
                  t('diagHintLabel', '提示') + '：' + hint)
                : null,
              detailText !== ''
                ? h('details', { className: 'dslc-diag-details', key: 'details', 'data-diag-folded': '1', style: S.diagDetails },
                  h('summary', { className: 'dslc-diag-details-summary', key: 'summary', style: S.diagDetailsSummary },
                    t('diagDetails', '查看详情 / 出路')),
                  h('p', { className: 'dslc-diag-details-body', key: 'body', style: S.diagDetailsBody },
                    inlineNodes(detailText)))
                : null)
            }))
          : null,
        consult !== null
          ? h('div', {
            className: 'dslc-consult',
            key: 'consult',
            style: S.consult,
            'data-consult-kind': consultKind !== '' ? consultKind : undefined,
          }, [
            (textOf(consult.explanation) !== '' && !note.includes(textOf(consult.explanation)))
              ? h('p', { className: 'dslc-consult-explanation', key: 'explanation', style: S.suggestionWhy, 'data-consult-explanation': '1' },
                inlineNodes(textOf(consult.explanation)))
              : null,
            (isRecord(consult.lastReject) && textOf(consult.lastReject.step) !== '')
              ? h('p', { className: 'dslc-consult-reject', key: 'last-reject', style: S.consultReject, 'data-consult-last-reject': '1' },
                t('proofLastRejectLabel', '上次被拒：') + '`' + textOf(consult.lastReject.step) + '`')
              : null,
          ])
          : null,
        note !== '' ? h('p', { className: 'dslc-goal-note', key: 'note', style: S.goalNote }, inlineNodes(note)) : null,
        stateNotice !== ''
          ? h('p', { className: 'dslc-card-state-notice', key: 'state-notice', 'data-card-state-notice': '1', style: S.cardStateNotice },
            inlineNodes(stateNotice))
          : null,
        h(SuggestionBlock, {
          key: 'suggestion',
          t: t,
          payload: payload,
          anchor: problemId,
          inputActions: inputActions,
        }),
        h(ProofActions, {
          key: 'actions',
          t: t,
          payload: Object.assign({}, payload, { problem: problemId }),
          inputActions: inputActions,
        }),
      ])
    }

    function placeholderCard(t, phase, unsupportedKind) {
      const message = unsupportedKind !== undefined
        ? t('unsupportedKind', '未知卡片类型') + ' · ' + unsupportedKind
        : (phase === 'preparing' || phase === 'start'
          ? t('cardPreparing', '卡片准备中…')
          : t('cardUnavailable', '这张卡片的内容暂时不可用。'))
      return cardShell(unsupportedKind !== undefined ? 'unsupported' : 'pending', [
        h('p', { className: 'dslc-placeholder', key: 'message', style: S.placeholder }, message),
      ])
    }

    /* -------------------------------------------------- Lean syntax highlight */

    const LEAN_KEYWORDS = ['theorem', 'lemma', 'def', 'example', 'import', 'open', 'namespace',
      'section', 'end', 'variable', 'axiom', 'inductive', 'structure', 'class', 'instance',
      'where', 'match', 'with', 'fun', 'let', 'in', 'if', 'then', 'else', 'by', 'have', 'show',
      'from', 'calc', 'at', 'this', 'deriving', 'universe', 'noncomputable', 'private',
      'protected', 'local', 'scoped', 'attribute', 'notation', 'infix', 'infixl', 'infixr',
      'prefix', 'postfix', 'mutual', 'partial', 'termination_by', 'decreasing_by', 'set_option',
      'export', 'abbrev', 'opaque', 'syntax', 'macro', 'elab', 'include']
    const LEAN_TACTICS = ['apply', 'exact', 'intro', 'intros', 'rw', 'simp', 'omega', 'linarith',
      'nlinarith', 'ring', 'norm_num', 'constructor', 'cases', 'induction', 'ext', 'funext',
      'rfl', 'trivial', 'assumption', 'contradiction', 'exfalso', 'sorry', 'decide', 'positivity',
      'gcongr', 'field_simp', 'ring_nf', 'push_neg', 'congr', 'subst', 'injection', 'fin_cases',
      'norm_cast', 'exact_mod_cast', 'use', 'refine', 'obtain', 'rcases', 'specialize', 'symm',
      'trans', 'change', 'convert', 'generalize', 'clear', 'rename_i', 'repeat', 'first', 'try',
      'all_goals', 'any_goals', 'focus', 'rotate_left', 'swap', 'haveI', 'letI']
    const LEAN_TYPES = ['Prop', 'Type', 'Sort', 'Nat', 'Int', 'Rat', 'Real', 'Complex', 'Set',
      'List', 'Finset', 'Multiset', 'Bool', 'String', 'Char', 'Option', 'Array', 'Vector',
      'Subtype', 'Sigma', 'PSet', 'ENat', 'ENNReal', 'NNReal', 'Finset', 'Nonempty']
    const LEAN_SYMBOLS = ['∀', '∃', '→', '↔', '∧', '∨', '¬', '≠', '≤', '≥', '∈', '∉', '⊆', '⊂',
      '∪', '∩', '∅', 'λ', 'Π', 'Σ', '∘', '≈', '≡', '⟨', '⟩', '↦', '⊢', '⊨', 'ℕ', 'ℤ', 'ℚ',
      'ℝ', 'ℂ']

    function escapeRegExp(value) {
      return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    }
    function alternation(words) {
      return words.slice().sort(function (a, b) { return b.length - a.length }).map(escapeRegExp).join('|')
    }
    /* Comments and strings first; then declarations, tactics, types, symbols, numbers, operators. */
    const LEAN_TOKEN_RE = new RegExp(
      '(/\\-[\\s\\S]*?\\-/)|(--[^\\n]*)|("(?:[^"\\\\]|\\\\.)*")|(\\b(?:' + alternation(LEAN_KEYWORDS) + ')\\b)'
      + '|(\\b(?:' + alternation(LEAN_TACTICS) + ')\\b)|(\\b(?:' + alternation(LEAN_TYPES) + ')\\b)'
      + '|(' + alternation(LEAN_SYMBOLS) + ')|(\\b\\d+(?:\\.\\d+)?\\b)|([=<>+\\-*/^!?&|:]+)',
      'g',
    )

    /**
     * 证明步骤显示规范化（用户 2026-12-17：「证明过程的各个步骤缩进有问题，乱七八糟的」）。
     *
     * state 里的 `proof_body` 是 append-only 的翻译器原文：续行带 2 空格、旧步里有 `·`
     * bullet、不同批次缩进不一致——逐字拼出来就不是一份像样的证明。显示时（不改 state /
     * 判卷，`composeProofFile` 仍自己 flatten）：
     *  1. 单个 `·` bullet 展平（与 `lib/proof-flow.mjs` 的 flattenProofStep 同语义）；
     *  2. 去掉整块公共前导空格；
     *  3. **无嵌套结构**（无 `|` 分支 / 无 `by` 块 / 无剩余 `·`）⇒ 每行对齐行首；
     *  4. 有嵌套结构（`cases h with | inl … | inr …`、`have … := by` 块等）⇒ 保留相对缩进。
     * @param step - 一条已接受步骤的原文。
     * @returns 规范化后的多行文本。
     */
    function normalizeTacticText(step) {
      const lines = String(step ?? '').replace(/\r\n?/g, '\n').split('\n').map((line) => line.replace(/\s+$/, ''))
      while (lines.length > 0 && lines[0].trim() === '') lines.shift()
      while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
      if (lines.length === 0) return ''
      const bullets = []
      for (let index = 0; index < lines.length; index += 1) {
        if (/^\s*·(?:\s|$)/.test(lines[index])) bullets.push(index)
      }
      let work = lines.slice()
      if (bullets.length === 1) {
        const at = bullets[0]
        const lead = /^(\s*)/.exec(work[at])[1].length
        const out = work.slice(0, at)
        for (let index = at; index < work.length; index += 1) {
          let line = work[index]
          if (lead > 0) {
            let cut = 0
            while (cut < lead && line[cut] === ' ') cut += 1
            line = line.slice(cut)
          }
          if (index === at) line = line.replace(/^·\s?/, '')
          out.push(line)
        }
        work = out
      }
      let minLead = null
      for (const line of work) {
        if (line.trim() === '') continue
        const lead = /^(\s*)/.exec(line)[1].length
        minLead = minLead === null ? lead : Math.min(minLead, lead)
      }
      const dedented = work.map((line) => {
        if (minLead === null || minLead <= 0 || line.trim() === '') return line
        return line.slice(Math.min(minLead, /^(\s*)/.exec(line)[1].length))
      })
      const nested = dedented.some((line) => /^\s*(?:\||·)(?:\s|$)/.test(line) || /\bby\s*$/.test(line.trim()))
      if (nested) return dedented.join('\n')
      return dedented.map((line) => line.trim()).filter((line) => line !== '').join('\n')
    }

    /**
     * Tokenize Lean-ish source into React spans (no dependency, no HTML parsing).
     * A plain-text fallback keeps the code readable for unknown constructs.
     * @param code - fence/definition source.
     * @returns text nodes and highlighted spans.
     */
    function highlightLean(code) {
      const value = typeof code === 'string' ? code : ''
      if (value === '') return []
      const nodes = []
      let last = 0
      let key = 0
      LEAN_TOKEN_RE.lastIndex = 0
      let match
      while ((match = LEAN_TOKEN_RE.exec(value)) !== null) {
        const token = match[0]
        if (token === '') continue
        if (match.index > last) nodes.push(value.slice(last, match.index))
        let style = null
        if (match[1] !== undefined || match[2] !== undefined) style = S.hlCom
        else if (match[3] !== undefined) style = S.hlStr
        else if (match[4] !== undefined) style = S.hlKw
        else if (match[5] !== undefined) style = S.hlTactic
        else if (match[6] !== undefined) style = S.hlType
        else if (match[7] !== undefined) style = S.hlType
        else if (match[8] !== undefined) style = S.hlNum
        else if (match[9] !== undefined) style = S.hlOp
        nodes.push(h('span', {
          key: 'hl-' + (key++),
          className: 'dslc-hl ' + (style === S.hlCom ? 'dslc-hl-com'
            : style === S.hlStr ? 'dslc-hl-str'
              : style === S.hlKw ? 'dslc-hl-kw'
                : style === S.hlTactic ? 'dslc-hl-tactic'
                  : style === S.hlNum ? 'dslc-hl-num'
                    : style === S.hlOp ? 'dslc-hl-op' : 'dslc-hl-type'),
          style: style,
        }, token))
        last = match.index + token.length
      }
      if (last < value.length) nodes.push(value.slice(last))
      return nodes
    }

    /* -------------------------------------------------------------- fence cards */

    function fenceCardOf(code) {
      return cardFromArgsObject(parseObject(code))
    }

    /**
     * 流式卡片（用户 2026-12-17：「针对大模型的流式输出，设计流式渲染卡片的 UI；现在要
     * 整个输入完才有卡片渲染出来」）：残 JSON 容错修复（**只用于 streaming 展示**，
     * settled 判据仍是 `JSON.parse` 全量）。
     *
     * 从第一个 `{` 扫字符串/转义/括号栈：停在字符串中间补 `"`、丢尾部悬空 `:`/`,`，再按栈补
     * `}`/`]`；补不出就回退到最近的 `{`/`[`/`,` 切点重试（最多 160 字符）。返回对象或 null。
     */
    function repairPartialCardJson(raw) {
      const text = typeof raw === 'string' ? raw : ''
      const start = text.indexOf('{')
      if (start < 0) return null
      const body = text.slice(start)
      const closeAt = (source) => {
        const stack = []
        let inString = false
        let escape = false
        for (let index = 0; index < source.length; index += 1) {
          const ch = source[index]
          if (inString) {
            if (escape) escape = false
            else if (ch === '\\') escape = true
            else if (ch === '"') inString = false
            continue
          }
          if (ch === '"') { inString = true; continue }
          if (ch === '{' || ch === '[') { stack.push(ch); continue }
          if (ch === '}' || ch === ']') { if (stack.length > 0) stack.pop(); continue }
        }
        let out = escape ? source.slice(0, -1) : source
        if (inString) out += '"'
        out = out.replace(/\s+$/, '')
        while (out !== '' && /[:,]$/.test(out)) out = out.slice(0, -1).replace(/\s+$/, '')
        for (let index = stack.length - 1; index >= 0; index -= 1) out += stack[index] === '{' ? '}' : ']'
        return out
      }
      const attempt = (source) => {
        try {
          const parsed = JSON.parse(closeAt(source))
          return isRecord(parsed) ? parsed : null
        } catch (error) { return null }
      }
      const direct = attempt(body)
      if (direct !== null) return direct
      /* 裸 token 残缺（`tru` / 半个 key / 悬空 `:`）⇒ 退到最近切点再补括号 */
      for (let cut = body.length - 1; cut >= Math.max(0, body.length - 160); cut -= 1) {
        const ch = body[cut]
        if (ch === ',' || ch === '{' || ch === '[') {
          const parsed = attempt(body.slice(0, cut + 1))
          if (parsed !== null) return parsed
        }
      }
      return null
    }

    /** 流式残 JSON → 可预览的 `{kind, payload}`（只认已知卡种；半截/未知 kind 返回 null）。 */
    function partialFenceCardOf(code) {
      const args = repairPartialCardJson(code)
      if (args === null) return null
      if (typeof args.kind !== 'string' || !KINDS.includes(args.kind)) return null
      return { kind: args.kind, payload: isRecord(args.payload) ? args.payload : {} }
    }

    /** 半截 payload 已有可展示内容吗？（空壳卡不如骨架） */
    function hasPartialCardContent(card) {
      if (card === null || typeof card !== 'object') return false
      const p = isRecord(card.payload) ? card.payload : {}
      const text = (...keys) => keys.some((key) => typeof p[key] === 'string' && p[key] !== '')
      const list = (...keys) => keys.some((key) => Array.isArray(p[key]) && p[key].length > 0)
      if (card.kind === 'question') return text('code', 'stem', 'prompt', 'plain') || list('options', 'path')
      if (card.kind === 'knowledge') return text('id', 'code', 'title', 'summary', 'oneLiner', 'definition') || list('points', 'sections')
      if (card.kind === 'lesson') return text('title', 'goal', 'intuition') || list('points', 'knowledgePoints')
      if (card.kind === 'progress') return isRecord(p.summary) || list('chapters', 'heatRows', 'hotspots', 'recent')
      if (card.kind === 'code') return text('id', 'title', 'prompt', 'template', 'chapter', 'unit') || list('hints')
      if (card.kind === 'proof') return text('id', 'title', 'statement', 'ask') || list('goals', 'available')
      if (card.kind === 'goal') return text('problem', 'title', 'statement', 'note', 'source') || list('tactics', 'goals', 'diagnostics') || isRecord(p.suggestion) || isRecord(p.consult) || isRecord(p.confirm)
      return false
    }

    /** 还看不出卡种/字段的流式骨架（不再回退源码块，避免闪原始 JSON）。 */
    function streamingCardSkeleton(t, card) {
      const kind = card !== null && typeof card === 'object' && typeof card.kind === 'string' ? card.kind : ''
      const label = t('streamingCardLabel', '正在生成卡片…')
      return h('div', {
        className: 'dslc-stream-skeleton',
        key: 'streaming-skeleton',
        role: 'status',
        'aria-live': 'polite',
        'data-streaming-skeleton': kind !== '' ? kind : undefined,
      }, [
        h('p', { className: 'dslc-stream-kind', key: 'kind' }, label),
        h('div', { className: 'dslc-skel-line', key: 'line-1', style: { width: '58%' } }),
        h('div', { className: 'dslc-skel-line', key: 'line-2', style: { width: '92%' } }),
        h('div', { className: 'dslc-skel-line', key: 'line-3', style: { width: '74%' } }),
      ])
    }

    /**
     * Hoc layer for ```` ```learn-card {kind,payload} ``` ```` in assistant Markdown.
     *
     * 流式（用户 2026-12-17：「针对大模型的流式输出，设计流式渲染卡片的 UI；现在要整个
     * 输入完，才会有卡片渲染出来」）：
     *  - JSON 已完整（settled 或流式中已闭合）⇒ **立刻渲染真卡**（流式中也可交互）；
     *  - 流式中 JSON 还残缺 ⇒ 容错解析出已到的字段，渲染**只读预览卡**（顶部 2px 流式
     *    进度条；标题/题面/选项/证明步骤逐字长出来；半截 payload 不给 composer 座位，
     *    避免半截题面/选项被点）；
     *  - 还解析不出可见字段（半截 kind / 空 payload）⇒ 骨架卡（`正在生成卡片…` + shimmer），
     *    不再回退源码块 ⇒ 不闪原始 JSON、不等全文结束；
     *  - settled 且 JSON 坏 ⇒ 照旧 fail open 到 children 源码（错误可见、不装懂）。
     */
    function LearnCardFence(props) {
      const [picked, setPicked] = React.useState(null)
      const reported = React.useRef(false)
      const code = isRecord(props) && typeof props.code === 'string' ? props.code : ''
      const streaming = isRecord(props) && props.streaming === true
      const children = isRecord(props) ? props.children : undefined
      const fullCard = fenceCardOf(code)
      if (fullCard === null && !streaming) return children === undefined ? null : children
      const partialCard = fullCard === null && streaming ? partialFenceCardOf(code) : null
      const preview = fullCard === null && streaming && partialCard !== null && hasPartialCardContent(partialCard)
      const card = fullCard !== null ? fullCard : (preview ? partialCard : null)
      const t = makeT(props)
      /* 预览阶段不给 composer 座位（半截题面/选项/证明体不能点）；完整即真实座位。 */
      const inputActions = fullCard !== null && isRecord(props) ? props.inputActions : undefined
      let body = null
      if (card !== null) {
        if (reported.current !== true) {
          reported.current = true
          report('fence-rendered', 'key=' + encodeURIComponent(card.kind + '|boundary=' + (FenceBoundary === null ? 'null' : 'ok')
            + (fullCard === null ? '|streaming=1' : '')))
        }
        const isReviewCard = isRecord(card.payload) && card.payload.review === true
        /* #359：选项点击把题号一起发出去（`> <题号>\n<字母>`，复用题目 tag 约定）——
         * 消息里看得见点的是哪道题，服务端也按题号校验（旧卡/排队时不会记到当前题）。
         * 没有题号的老卡/手工卡回退裸字母。 */
        const pickQid = card.kind === 'question' && isRecord(card.payload) ? textOf(card.payload.code) : ''
        const canSend = card.kind === 'question' && !isReviewCard && picked === null
          && inputActions !== undefined
          && typeof inputActions.setDraft === 'function'
          && typeof inputActions.submit === 'function'
        const onPick = canSend
          ? (key) => {
            setPicked(key)
            try {
              inputActions.setDraft(pickQid !== '' ? '> ' + pickQid + '\n' + key : key)
              inputActions.submit()
            } catch (error) {
              setPicked(null)
            }
          }
          : null
        /* 「给点提示」 is a support exit, not an answer: send the phrase so the
         * fast path returns a knowledge card; do not mark any letter as picked.
         * #351: shown in the question header next to 转证明. */
        const onHint = canSend
          ? () => {
            try {
              inputActions.setDraft('给点提示')
              inputActions.submit()
            } catch (error) { /* composer unavailable: stay display-only */ }
          }
          : null
        try {
          body = card.kind === 'question' ? questionCard(card.payload, onPick, picked, t, onHint, inputActions)
            : card.kind === 'knowledge' ? knowledgeCard(t, card.payload)
              : card.kind === 'lesson' ? lessonCard(t, card.payload)
                : card.kind === 'progress' ? progressCard(t, card.payload)
                  : card.kind === 'code' ? codeCard(t, card.payload)
                    : card.kind === 'proof' ? proofCard(t, card.payload, inputActions)
                      : card.kind === 'goal' ? goalCard(t, card.payload, inputActions)
                        : placeholderCard(t, '', card.unsupportedKind)
        } catch (error) {
          report('render-error', 'kind=' + encodeURIComponent(card.kind) + '&message=' + encodeURIComponent(String(error && error.message ? error.message : error).slice(0, 180)))
          body = null
        }
      }
      const showStreaming = streaming && (fullCard === null || body === null)
      if (fullCard !== null && body !== null) reportProofCard(fullCard)
      if (fullCard !== null && body === null && !streaming) return children === undefined ? null : children
      const shown = body !== null
        ? body
        : streamingCardSkeleton(t, fullCard !== null ? fullCard : partialCard)
      /* #315：卡片不显示任何徽标；是否走快路径看会话开关。 */
      const content = h('div', {
        className: 'dslc-fence' + (showStreaming ? ' is-streaming' : ''),
        'data-learn-card-fence': body !== null && card !== null ? card.kind : 'streaming',
        'data-streaming': showStreaming ? '1' : undefined,
        'aria-busy': showStreaming ? 'true' : undefined,
        style: S.fence,
        ref: function (node) {
          if (node === null || node === undefined) return
          let count = -1
          try {
            const doc = node.ownerDocument
            if (doc !== null && doc !== undefined && typeof doc.querySelectorAll === 'function') {
              count = doc.querySelectorAll('.dslc-card').length
            }
          } catch (error) { /* diagnostics */ }
          report('ref-attached', 'key=' + encodeURIComponent(card !== null ? card.kind : 'streaming') + ';cards=' + count)
        },
      }, [
        showStreaming
          ? h('div', { className: 'dslc-stream-bar', key: 'stream-bar', 'aria-hidden': 'true' })
          : null,
        shown,
      ])
      if (FenceBoundary !== null) {
        return h(FenceBoundary, { fallback: children === undefined ? null : children }, content)
      }
      return content
    }

    /** Hoc layer for `lean` / `sokonanoda` fences: highlighted code, streaming-safe. */
    function LeanFence(props) {
      const children = isRecord(props) ? props.children : undefined
      if (isRecord(props) && props.streaming === true) return children === undefined ? null : children
      const code = isRecord(props) && typeof props.code === 'string' ? props.code : ''
      return h('div', { className: 'dslc-lean-wrap', style: S.leanWrap },
        h('pre', { className: 'dslc-lean', style: S.lean }, h('code', {}, highlightLean(code))))
    }

    /* ------------------------------------------------- right-sidebar source body
     * `.sokonanoda` is not in DSH's built-in code-highlight extension list, so the
     * stock preview falls back to plain text (no gutter, no Lean highlighting).
     * This document-preview body gives the extension a real code view: line
     * numbers, the fence highlighter, wrapping, source-line navigation, and a
     * read-only cursor: ↑/↓ (or a click) picks the active line and the panel
     * below shows the kernel goal at that exact position. */

    /** Semantic run kind → presentation class (the run text is never re-tokenized). */
    const RUN_CLASSES = {
      keyword: 'dsls-run-keyword',
      sort: 'dsls-run-sort',
      number: 'dsls-run-num',
      hole: 'dsls-run-hole',
      def_name: 'dsls-run-name',
      theorem_name: 'dsls-run-name',
      axiom_name: 'dsls-run-name',
      inductive_name: 'dsls-run-name',
      ctor_name: 'dsls-run-name',
      def_use: 'dsls-run-use',
      theorem_use: 'dsls-run-use',
      axiom_use: 'dsls-run-use',
      inductive_use: 'dsls-run-use',
      ctor_use: 'dsls-run-use',
      binder: 'dsls-run-binder',
      unknown_ident: 'dsls-run-unknown',
    }

    /**
     * Render kernel semantic runs in place of plain goal/hypothesis text. The
     * runs must concatenate back to the field text byte-for-byte; otherwise the
     * plain text wins, so a drifted wire shape can never garble a goal.
     * @param runs - `goal_runs` / `ty_runs` from `soko/stateAt`.
     * @param text - the field's own text.
     * @returns React nodes or the original text.
     */
    function semanticRuns(runs, text) {
      const value = typeof text === 'string' ? text : ''
      if (value === '' || !Array.isArray(runs) || runs.length === 0) return value
      let joined = ''
      for (const run of runs) {
        if (!isRecord(run) || typeof run.text !== 'string') return value
        joined += run.text
      }
      if (joined !== value) return value
      const nodes = []
      for (let index = 0; index < runs.length; index++) {
        const run = runs[index]
        if (run.text === '') continue
        const className = RUN_CLASSES[run.kind]
        nodes.push(className === undefined
          ? run.text
          : h('span', { className: className, key: 'run-' + index, 'data-run-kind': run.kind }, run.text))
      }
      return nodes.length === 0 ? value : nodes
    }

    /** Localized label for a declaration status (`checked` / `open` / `failed`). */
    function statusLabelOf(t, status) {
      if (status === 'checked') return t('stateStatusChecked', '已检查')
      if (status === 'open') return t('stateStatusOpen', '待证明')
      if (status === 'failed') return t('stateStatusFailed', '失败')
      return typeof status === 'string' && status !== '' ? status : ''
    }

    /** Goals as a list; older `goal`/`binders` fields are the single-goal fallback. */
    function goalsOf(state) {
      if (!isRecord(state)) return []
      if (Array.isArray(state.goals)) return state.goals.filter(isRecord)
      if (typeof state.goal === 'string' && state.goal !== '') {
        return [{ goal: state.goal, goal_runs: state.goal_runs, binders: state.binders }]
      }
      return []
    }

    /**
     * Read-only goal panel: declaration name/kind/status, step/total, hypotheses
     * and the goal, all rendered from kernel semantic runs.
     * @param props - `line`, `phase`, last `state`, `error`, diagnostics and `t`.
     * @returns the panel element.
     */
    function SourceGoalPanel(props) {
      const input = isRecord(props) ? props : {}
      const rawT = typeof input.t === 'function' ? input.t : null
      const t = function (key, fallback, vars) {
        let text = fallback
        if (rawT !== null) {
          let value
          try {
            value = vars === undefined ? rawT(key) : rawT(key, vars)
          } catch (error) {
            value = undefined
          }
          if (typeof value === 'string' && value !== '' && value !== key) text = value
        }
        if (isRecord(vars)) {
          text = String(text).replace(/\{(\w+)\}/g, function (whole, name) {
            return vars[name] === undefined ? whole : String(vars[name])
          })
        }
        return text
      }
      const line = Number.isFinite(Number(input.line)) ? Number(input.line) : 0
      const phase = typeof input.phase === 'string' ? input.phase : 'idle'
      const state = isRecord(input.state) ? input.state : null
      const error = isRecord(input.error) ? input.error : null
      const diagnostics = Array.isArray(input.diagnostics) ? input.diagnostics.filter(isRecord) : []
      const decl = state !== null && isRecord(state.decl) ? state.decl : null
      const goals = goalsOf(state)
      const step = state !== null ? Number(state.step) : NaN
      const total = state !== null ? Number(state.total) : NaN
      const stepText = Number.isInteger(step) && Number.isInteger(total) && total > 0
        ? t('stateStep', '步骤') + ' ' + step + '/' + total
        : ''
      const updating = phase === 'loading' && state !== null
      const status = decl !== null && typeof decl.status === 'string' ? decl.status : ''
      const statusLabel = statusLabelOf(t, status)
      const head = h('div', { className: 'dsls-state-head', key: 'state-head', style: S.sourcePanelHead },
        h('span', { className: 'dsls-state-line', style: S.sourcePanelLineStyle },
          line > 0 ? t('stateLine', '第 {line} 行', { line }) : t('stateNoLine', '未选择行')),
        decl !== null && typeof decl.name === 'string' && decl.name !== ''
          ? h('span', { className: 'dsls-state-decl', key: 'decl', style: S.sourcePanelDecl }, decl.name)
          : null,
        decl !== null && typeof decl.kind === 'string' && decl.kind !== ''
          ? h('span', { className: 'dsls-state-chip', key: 'kind', 'data-kind': decl.kind }, decl.kind)
          : null,
        statusLabel !== ''
          ? h('span', {
            className: 'dsls-state-chip',
            key: 'status',
            'data-status': status,
            'data-state-status': status,
          }, statusLabel)
          : null,
        stepText !== ''
          ? h('span', { className: 'dsls-state-step', key: 'step' }, stepText)
          : null,
        updating
          ? h('span', { className: 'dsls-state-updating', key: 'updating' }, t('stateUpdating', '更新中…'))
          : null)
      let body = null
      if (phase === 'idle') {
        body = [h('p', { className: 'dsls-state-hint', key: 'hint', style: S.sourceHint },
          t('stateIdleHint', '↑/↓ 移动光标行，点击任意行查看该位置的 goal'))]
      } else if (phase === 'loading' && state === null) {
        body = [h('p', { className: 'dsls-state-note', key: 'loading', style: S.sourceHint }, t('stateLoading', '正在读取内核状态…'))]
      } else if (phase === 'outside') {
        body = [h('p', { className: 'dsls-state-note', key: 'outside', style: S.sourceHint }, t('stateOutside', '光标不在任何声明内'))]
      } else if (phase === 'file-errors') {
        body = [
          h('p', { className: 'dsls-state-note', key: 'file-errors', 'data-kind': 'error', style: S.sourceHint },
            (error !== null && typeof error.message === 'string' && error.message !== '')
              ? error.message
              : t('stateFileErrors', '源码有错误')),
          diagnostics.map(function (item, index) {
            const where = Number(item.line) > 0 ? '第 ' + Number(item.line) + ' 行：' : ''
            return h('p', { className: 'dsls-state-diag', key: 'diag-' + index, style: S.sourceDiag },
              where + String(item.message || ''))
          }),
        ]
      } else if (phase === 'error') {
        const message = error !== null && typeof error.message === 'string' && error.message !== ''
          ? error.message
          : t('stateError', '状态后端不可用')
        body = [h('p', { className: 'dsls-state-note', key: 'error', 'data-kind': 'error', style: S.sourceHint }, message)]
      } else if (state === null) {
        body = [h('p', { className: 'dsls-state-hint', key: 'hint', style: S.sourceHint },
          t('stateIdleHint', '↑/↓ 移动光标行，点击任意行查看该位置的 goal'))]
      } else if (goals.length === 0) {
        const closed = status === 'checked'
        body = [h('p', {
          className: 'dsls-state-note',
          key: 'closed',
          'data-kind': closed ? 'closed' : 'empty',
          style: S.sourceHint,
        }, closed ? t('stateClosed', '已无目标（证明完成）') : t('stateNoGoals', '当前没有目标'))]
      } else {
        body = goals.map(function (goal, index) {
          const binders = Array.isArray(goal.binders) ? goal.binders.filter(isRecord) : []
          const label = goals.length > 1
            ? h('p', { className: 'dsls-goal-head', key: 'goal-head', style: S.sourceGoalHead },
              t('stateGoal', '目标') + ' ' + (index + 1) + '/' + goals.length)
            : null
          const hyps = binders.length > 0
            ? h('div', { className: 'dsls-hyps', key: 'hyps' },
              binders.map(function (binder, binderIndex) {
                return h('div', { className: 'dsls-hyp', key: 'hyp-' + binderIndex, style: S.sourceHyp },
                  h('span', { className: 'dsls-hyp-name', style: S.sourceHypName }, String(binder.name || '')),
                  h('span', { className: 'dsls-hyp-sep' }, ' : '),
                  h('span', { className: 'dsls-hyp-ty', style: S.sourceHypTy },
                    semanticRuns(binder.ty_runs, binder.ty)))
              }))
            : null
          return h('div', { className: 'dsls-goal', key: 'goal-' + index, 'data-goal-index': index, style: S.sourceGoal },
            label,
            hyps,
            h('div', { className: 'dsls-goal-text', key: 'goal-text', style: S.sourceGoalText },
              h('span', { className: 'dsls-turnstile', style: S.sourceTurnstile }, '⊢ '),
              h('span', { className: 'dsls-goal-ty', style: S.sourceGoalTy },
                semanticRuns(goal.goal_runs, goal.goal))))
        })
      }
      if (input.loadHint === true) {
        body = (Array.isArray(body) ? body : [body]).concat([
          h('p', { className: 'dsls-state-hint', key: 'load-more', style: S.sourceHint },
            t('stateLoadMore', '文件较长：先滚动到底部加载更多行')),
        ])
      }
      return h('div', {
        className: 'dsls-source-panel dsls-state-panel',
        style: S.sourcePanel,
        'data-state-panel': phase,
        'data-line': line > 0 ? line : undefined,
      }, [
        head,
        h('div', { className: 'dsls-state-body', key: 'state-body', style: S.sourcePanelBody }, body),
      ])
    }

    /**
     * One loaded page's source lines. A zero-line page is how the Host reports
     * an empty file, so it contributes no rows; a one-line empty page keeps the
     * blank line it stands for.
     * @param page - document page `{offset, text, lines}`.
     * @returns its lines in source order.
     */
    function linesOfPage(page) {
      if (!isRecord(page)) return []
      const lines = Number(page.lines)
      if (Number.isFinite(lines) && Math.floor(lines) <= 0) return []
      const text = typeof page.text === 'string' ? page.text : ''
      return text === '' ? [''] : text.split('\n')
    }

    /**
     * Flatten the owner's loaded pages into absolute-numbered rows. A page's
     * offset is the file's real 1-based line, so a lazily appended page keeps
     * every row's true number instead of restarting at 1. `content.text` is only
     * a fallback for a host that delivers no page table; it is never re-split
     * when pages are present.
     * @param content - document content delivered to the body.
     * @returns rows and the loaded prefix's last line number.
     */
    function sourceRowsOf(content) {
      const rows = []
      if (isRecord(content) && Array.isArray(content.pages) && content.pages.length > 0) {
        const pages = content.pages.slice().sort(function (left, right) {
          const a = isRecord(left) ? Number(left.offset) : NaN
          const b = isRecord(right) ? Number(right.offset) : NaN
          return (Number.isFinite(a) ? a : 0) - (Number.isFinite(b) ? b : 0)
        })
        for (const page of pages) {
          if (!isRecord(page)) continue
          const offset = Number(page.offset)
          const start = Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 1
          const lines = linesOfPage(page)
          for (let index = 0; index < lines.length; index += 1) {
            rows.push({ number: start + index, text: lines[index] })
          }
        }
      } else if (isRecord(content) && typeof content.text === 'string') {
        const lines = content.text.split('\n')
        for (let index = 0; index < lines.length; index += 1) rows.push({ number: index + 1, text: lines[index] })
      }
      return { rows: rows, lastLine: rows.length === 0 ? 0 : rows[rows.length - 1].number }
    }

    /**
     * Classic selection copy, used when the async Clipboard API is unavailable
     * or refused. Nothing is left in the document.
     * @param value - text to copy.
     * @param doc - owning document.
     * @returns whether the copy command reported success.
     */
    function legacyCopySource(value, doc) {
      if (doc === undefined || doc === null || typeof doc.createElement !== 'function') return false
      try {
        const area = doc.createElement('textarea')
        area.value = value
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.top = '0'
        area.style.opacity = '0'
        doc.body.appendChild(area)
        area.select()
        const copied = typeof doc.execCommand === 'function' && doc.execCommand('copy') === true
        doc.body.removeChild(area)
        return copied
      } catch (error) {
        return false
      }
    }

    /**
     * Copy the loaded source (the same text the native code body copies) and
     * report success instead of failing silently.
     * @param value - loaded source text.
     * @returns resolves to whether any copy path succeeded.
     */
    function copySourceText(value) {
      const doc = typeof document !== 'undefined' ? document : undefined
      try {
        if (typeof navigator !== 'undefined' && navigator !== null && navigator.clipboard !== undefined
          && typeof navigator.clipboard.writeText === 'function') {
          return navigator.clipboard.writeText(value).then(
            function () { return true },
            function () { return legacyCopySource(value, doc) },
          )
        }
      } catch (error) { /* fall through to the selection path */ }
      return Promise.resolve(legacyCopySource(value, doc))
    }

    /**
     * Clamp one arrow-key move to loaded source lines.
     * @param current - active line (0 = none yet).
     * @param direction - +1 down / -1 up.
     * @param lineCount - loaded source lines.
     * @returns the next active line (0 when nothing is loaded).
     */
    function nextActiveLine(current, direction, lineCount) {
      const count = Number.isFinite(Number(lineCount)) ? Math.max(0, Math.floor(Number(lineCount))) : 0
      if (count === 0) return 0
      if (!Number.isInteger(current) || current <= 0) return direction >= 0 ? 1 : count
      const next = current + (direction >= 0 ? 1 : -1)
      return Math.max(1, Math.min(count, next))
    }

    function SokonanodaSourceBody(props) {
      const input = isRecord(props) ? props : {}
      const tabInfo = typeof input.useTabInfo === 'function' ? input.useTabInfo() : null
      const navigation = tabInfo !== null && tabInfo.tab !== undefined ? tabInfo.tab.navigation : null
      const params = navigation !== null && navigation !== undefined ? navigation.params : null
      const targetLine = params !== null && params !== undefined && Number.isFinite(Number(params.line))
        ? Math.max(0, Math.floor(Number(params.line)))
        : 0
      const navRevision = navigation !== null && navigation !== undefined ? navigation.revision : undefined
      const content = input.content
      /* Rows keep the file's absolute line numbers; `lastLine` is the loaded
       * prefix's end, used to clamp arrow moves and to grow the gutter. */
      const source = sourceRowsOf(content)
      const rows = source.rows
      const lastLine = source.lastLine
      const resourceAddress = typeof input.resourceAddress === 'string' ? input.resourceAddress : ''
      const bodyRef = React.useRef(null)
      const navApplied = React.useRef(null)
      const copyTimer = React.useRef(0)
      const requestSeq = React.useRef(0)
      const [activeLine, setActiveLine] = React.useState(targetLine > 0 ? targetLine : 0)
      const [flashLine, setFlashLine] = React.useState(0)
      const [loadHint, setLoadHint] = React.useState(false)
      const [copyState, setCopyState] = React.useState('idle')
      const [panel, setPanel] = React.useState({ phase: 'idle', state: null, error: null, diagnostics: [] })
      const attach = function (node) {
        bodyRef.current = node
        if (typeof input.scrollportRef === 'function') input.scrollportRef(node)
      }
      /* Rows carry `data-textpreview-line`, the anchor the document owner's
       * `scrollToLine`/`markLine` use; `data-source-line` stays for the cursor
       * panel and older tests. */
      const lineRow = function (body, number) {
        if (body === null || body === undefined || typeof body.querySelector !== 'function') return null
        const row = body.querySelector('[data-textpreview-line="' + number + '"]')
        if (row !== null && row !== undefined) return row
        return body.querySelector('[data-source-line="' + number + '"]')
      }
      const revealLine = function (number) {
        const port = bodyRef.current
        const row = lineRow(port, number)
        if (row === null || row === undefined || typeof row.getBoundingClientRect !== 'function'
          || port === null || typeof port.getBoundingClientRect !== 'function') return
        const rowRect = row.getBoundingClientRect()
        const portRect = port.getBoundingClientRect()
        if (rowRect.top < portRect.top) port.scrollTop -= (portRect.top - rowRect.top)
        else if (rowRect.bottom > portRect.bottom) port.scrollTop += (rowRect.bottom - portRect.bottom)
      }
      /* A new navigation target (source link / hole) moves the active cursor and
       * flashes the line once. The document owner reveals the same target
       * through the loaded pages, so this body must not scroll a not-yet-loaded
       * line itself; it waits for the row and re-runs when a page arrives. */
      React.useEffect(function () {
        if (targetLine <= 0) return undefined
        const row = lineRow(bodyRef.current, targetLine)
        if (row === null || row === undefined) return undefined
        const marker = navRevision === undefined ? 'line:' + targetLine : 'rev:' + navRevision
        if (navApplied.current === marker) return undefined
        navApplied.current = marker
        setActiveLine(targetLine)
        setLoadHint(false)
        setFlashLine(targetLine)
        const timer = setTimeout(function () { setFlashLine(0) }, 2000)
        return function () { clearTimeout(timer) }
      }, [targetLine, navRevision, content])
      /* Debounced, single-flight cursor probe; a newer active line aborts the
       * older request and its sequence number drops any late answer. */
      React.useEffect(function () {
        if (activeLine <= 0 || resourceAddress === '' || typeof fetch !== 'function') {
          setPanel(function (previous) {
            return previous.phase === 'idle' ? previous : { phase: 'idle', state: null, error: null, diagnostics: [] }
          })
          return undefined
        }
        const seq = ++requestSeq.current
        let stopped = false
        let controller = null
        setPanel(function (previous) {
          return { phase: 'loading', state: previous.state, error: null, diagnostics: [] }
        })
        const timer = setTimeout(function () {
          if (stopped) return
          const url = '/sokonanoda-state?resource=' + encodeURIComponent(resourceAddress)
            + '&line=' + activeLine + '&col=1'
          const options = { cache: 'no-store' }
          if (typeof AbortController === 'function') {
            controller = new AbortController()
            options.signal = controller.signal
          }
          fetch(url, options)
            .then(function (response) {
              return response.json().then(function (body) { return { status: response.status, body: body } })
            })
            .then(function (result) {
              if (stopped || seq !== requestSeq.current) return
              const body = isRecord(result.body) ? result.body : null
              if (body === null) {
                setPanel({ phase: 'error', state: null, error: { code: 'invalid-response', message: '状态接口没有返回 JSON' }, diagnostics: [] })
                return
              }
              if (body.ok === true && isRecord(body.state)) {
                setPanel({ phase: 'ready', state: body.state, error: null, diagnostics: [] })
                return
              }
              const code = isRecord(body.error) && typeof body.error.code === 'string' ? body.error.code : 'error'
              const message = isRecord(body.error) && typeof body.error.message === 'string'
                ? body.error.message
                : '状态接口返回错误'
              const diagnostics = Array.isArray(body.diagnostics) ? body.diagnostics : []
              if (code === 'outside-declarations') {
                setPanel({ phase: 'outside', state: null, error: { code, message }, diagnostics: [] })
              } else if (code === 'file-errors') {
                setPanel({ phase: 'file-errors', state: null, error: { code, message }, diagnostics })
              } else {
                setPanel({ phase: 'error', state: null, error: { code, message }, diagnostics: [] })
              }
            })
            .catch(function (error) {
              if (stopped || seq !== requestSeq.current) return
              if (error !== null && typeof error === 'object' && error.name === 'AbortError') return
              setPanel({
                phase: 'error',
                state: null,
                error: { code: 'network', message: String(error?.message || error) },
                diagnostics: [],
              })
            })
        }, 120)
        return function () {
          stopped = true
          clearTimeout(timer)
          if (controller !== null) {
            try { controller.abort() } catch (error) { /* already settled */ }
          }
        }
      }, [activeLine, resourceAddress])
      const moveLine = function (direction) {
        const next = nextActiveLine(activeLine, direction, lastLine)
        if (next === activeLine || next === 0) {
          if (direction > 0 && content !== null && content !== undefined && content.eof === false) {
            setLoadHint(true)
            const port = bodyRef.current
            /* Programmatic bottom scroll reaches the owner's paged reader, which
             * requests the next page; the target-line effect then re-runs. */
            if (port !== null && port !== undefined) port.scrollTop = port.scrollHeight
          }
          return
        }
        setLoadHint(false)
        setActiveLine(next)
      }
      /* Keep the active line visible after the panel changes the code area's
       * height (a panel opens/closes on the first arrow), not only at the move. */
      React.useEffect(function () {
        if (activeLine > 0) revealLine(activeLine)
      }, [activeLine, panel.phase, content])
      React.useEffect(function () {
        return function () {
          if (copyTimer.current !== 0) {
            try { clearTimeout(copyTimer.current) } catch (error) { /* no timer */ }
          }
        }
      }, [])
      const t = makeT(input)
      const onCopy = function () {
        if (rows.length === 0) return
        const text = rows.map(function (row) { return row.text }).join('\n')
        copySourceText(text).then(function (ok) {
          setCopyState(ok ? 'copied' : 'failed')
          if (copyTimer.current !== 0) {
            try { clearTimeout(copyTimer.current) } catch (error) { /* no timer */ }
          }
          copyTimer.current = setTimeout(function () { setCopyState('idle') }, 1500)
        })
      }
      const onKeyDown = function (event) {
        if (event === null || typeof event !== 'object') return
        /* Never steal browser/OS chords (Cmd/Ctrl/Alt/Shift + arrows). */
        if (event.ctrlKey === true || event.metaKey === true || event.altKey === true || event.shiftKey === true) return
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        if (typeof event.preventDefault === 'function') event.preventDefault()
        moveLine(event.key === 'ArrowDown' ? 1 : -1)
      }
      const onLineClick = function (number) {
        let selected = ''
        try {
          if (typeof window !== 'undefined' && typeof window.getSelection === 'function') {
            selected = String(window.getSelection() || '')
          }
        } catch (error) { /* no selection API */ }
        if (selected !== '') return
        setLoadHint(false)
        setActiveLine(number)
        if (bodyRef.current !== null && bodyRef.current !== undefined && typeof bodyRef.current.focus === 'function') {
          /* Focusing must not jump the scroller back to its top. */
          try {
            bodyRef.current.focus({ preventScroll: true })
          } catch (error) {
            bodyRef.current.focus()
          }
        }
      }
      if (!isRecord(content) || content.kind !== 'text') return null
      const wrapped = input.wrap === true
      /* Gutter width follows the loaded prefix's largest real line number. */
      const gutter = Math.max(2, String(Math.max(lastLine, 1)).length)
      const copyLabel = copyState === 'copied'
        ? t('sourceCopied', '已复制')
        : copyState === 'failed'
          ? t('sourceCopyFailed', '复制失败')
          : t('sourceCopy', '复制')
      const empty = rows.length === 0
      return h('div', {
        className: 'dsls-source',
        style: S.sourceRoot,
        'data-active-line': activeLine > 0 ? activeLine : undefined,
      },
      h('div', { className: 'dsls-source-toolbar', key: 'toolbar', style: S.sourceToolbar, 'data-source-toolbar': '1' },
        h('span', { className: 'dsls-source-meta', key: 'meta', style: S.sourceMeta },
          t('sourceToolbarLabel', 'Lean · 只读')),
        h('button', {
          className: 'dsls-source-copy',
          key: 'copy',
          type: 'button',
          'data-copy-state': copyState,
          'aria-label': copyLabel,
          disabled: empty,
          style: empty ? Object.assign({}, S.sourceCopy, S.sourceCopyDisabled) : S.sourceCopy,
          onClick: empty ? undefined : onCopy,
        }, copyLabel)),
      h('div', {
        className: 'dsls-source-scroll',
        key: 'scroll',
        ref: attach,
        tabIndex: 0,
        role: 'region',
        'aria-label': t('stateAria', '只读源码预览：上下方向键移动光标行并显示该位置的 goal'),
        onKeyDown: onKeyDown,
        style: Object.assign({}, S.sourceScroll, {
          whiteSpace: wrapped ? 'pre-wrap' : 'pre',
          overflowX: wrapped ? 'hidden' : 'auto',
        }),
      },
      empty
        ? h('p', { className: 'dsls-source-empty', key: 'empty', style: S.sourceEmpty },
          t('sourceEmpty', '空文件（0 行）'))
        : h('div', { className: 'dsls-source-lines', key: 'lines', style: S.sourceLines },
          rows.map(function (row) {
            const number = row.number
            const marked = number === flashLine
            return h('div', {
              className: 'dsls-source-line',
              key: 'source-line-' + number,
              'data-source-line': number,
              'data-textpreview-line': number,
              'data-textpreview-target': number === targetLine ? number : undefined,
              'data-source-active': number === activeLine ? '1' : undefined,
              onClick: function () { onLineClick(number) },
              style: marked ? Object.assign({}, S.sourceLine, S.sourceLineFlash) : S.sourceLine,
            },
            h('span', { className: 'dsls-source-no', style: Object.assign({}, S.sourceNo, { minWidth: gutter + 'ch' }) }, String(number)),
            h('span', { className: 'dsls-source-text', style: S.sourceText },
              row.text === '' ? ' ' : highlightLean(row.text)))
          }))),
      h(SourceGoalPanel, {
        line: activeLine,
        phase: panel.phase,
        state: panel.state,
        error: panel.error,
        diagnostics: panel.diagnostics,
        loadHint: loadHint,
        t: input.t,
      }))
    }

    /* --------------------------------------------------- class-notes tab
     * A page type in the right sidebar. The page is served by the Host and
     * owns its own polling (`updatedAt`), so this component stays a frame.
     * Opening is passive: the guide entry and the one-shot auto-open below. */

    function ClassNotesPanel(props) {
      const t = makeT(props)
      return h('div', {
        className: 'dslc-notes-body',
        style: {
          display: 'flex',
          flexDirection: 'column',
          flex: '1 1 auto',
          width: '100%',
          height: '100%',
          minHeight: 0,
          background: 'var(--dsw-alias-bg-base,#fff)',
        },
      },
        h('iframe', {
          className: 'dslc-notes-frame',
          src: NOTES_VIEW_SRC,
          title: t('notesFrameTitle', '课堂笔记'),
          loading: 'eager',
          referrerPolicy: 'no-referrer',
          allow: '',
          style: {
            display: 'block',
            flex: '1 1 auto',
            width: '100%',
            height: '100%',
            minWidth: 0,
            minHeight: 0,
            border: 0,
            background: 'transparent',
          },
        }))
    }

    function ClassNotesPanelTitle(props) {
      const t = makeT(props)
      return h('span', { className: 'dslc-notes-chip' }, t('notesTabTitle', '课堂笔记'))
    }

    /** Whether this session already shows the notes tab (avoid a focus steal). */
    function notesTabOpen() {
      if (sidebarRight === null || typeof sidebarRight !== 'object') return false
      try {
        const inventory = sidebarRight.openTabs
        const tabs = inventory !== null && inventory !== undefined && typeof inventory.getSnapshot === 'function'
          ? inventory.getSnapshot()
          : null
        if (!Array.isArray(tabs)) return false
        const mounted = sidebarRight.mounted !== null && sidebarRight.mounted !== undefined
          && typeof sidebarRight.mounted.getSnapshot === 'function'
          ? sidebarRight.mounted.getSnapshot()
          : undefined
        return tabs.some(function (tab) {
          return tab !== null && tab !== undefined && tab.kind === NOTES_KIND
            && (mounted === undefined || mounted === null || tab.sessionId === mounted)
        })
      } catch (error) {
        return false
      }
    }

    /** Register the page type, its guide entry and the frame/title seats. */
    function registerClassNotes(ctx) {
      let tabs = null
      try { tabs = ctx.sidebarRightTabs !== undefined ? ctx.sidebarRightTabs : null } catch (error) { tabs = null }
      if (tabs === null || tabs === undefined) {
        try { tabs = typeof ctx.get === 'function' ? ctx.get('sidebarRightTabs') : undefined } catch (error) { tabs = null }
      }
      if (tabs === null || tabs === undefined || typeof tabs.register !== 'function') {
        report('class-notes', 'key=no-tabs')
        return
      }
      try {
        ctx.effect(function () {
          return tabs.register({
            id: NOTES_TYPE_ID,
            kind: NOTES_KIND,
            keepMounted: true,
            title: function () { return '课堂笔记' },
            guide: [{
              id: 'open',
              order: 120,
              title: function () { return '课堂笔记' },
              description: function () { return '看过的知识卡 · 做过的题 · 易错' },
            }],
          })
        }, 'sokonanoda-dsh: class-notes tab type')
        ctx.effect(function () {
          return ctx.slots.inject('sidebar.right.pane.tab', function () {
            return ctx.slots.register({ name: 'sidebar.right.pane.tab', key: NOTES_TYPE_ID, locale: NS }, ClassNotesPanel)
          })
        }, 'sokonanoda-dsh: class-notes body')
        ctx.effect(function () {
          return ctx.slots.inject('sidebar.right.pane.tab.title', function () {
            return ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: NOTES_TYPE_ID, locale: NS }, ClassNotesPanelTitle)
          })
        }, 'sokonanoda-dsh: class-notes chip title')
        report('class-notes', 'key=registered')
      } catch (error) {
        report('class-notes-error', 'message=' + encodeURIComponent(String(error && error.message ? error.message : error).slice(0, 180)))
      }
    }

    /**
     * One automatic reveal per page load: after the first new note, open the
     * tab so the learner sees the review copy appear without hunting the guide.
     * The baseline is captured on the first poll, so notes that already existed
     * before this page loaded never pop the sidebar open. If the tab is already
     * open, only its body's own poll runs.
     */
    function startClassNotesWatcher(ctx) {
      if (notesWatcher !== null) return
      if (typeof fetch !== 'function' || typeof setInterval !== 'function') return
      if (sidebarRight === null || typeof sidebarRight.openTab !== 'function') return
      let baseline = null
      const timer = setInterval(function () {
        if (notesAutoOpenDone) {
          clearInterval(timer)
          if (notesWatcher === timer) notesWatcher = null
          return
        }
        fetch(NOTES_META_SRC, { cache: 'no-store' }).then(function (response) {
          return response.ok === true ? response.json() : null
        }).then(function (meta) {
          if (meta === null || meta === undefined || meta.ok !== true || typeof meta.updatedAt !== 'string') return
          if (baseline === null) { baseline = meta.updatedAt; return }
          if (meta.updatedAt === baseline || !(Number(meta.count) > 0)) return
          baseline = meta.updatedAt
          notesAutoOpenDone = true
          if (notesTabOpen()) return
          try {
            sidebarRight.openTab(NOTES_KIND)
            report('class-notes-open', 'key=auto')
          } catch (error) {
            report('class-notes-open-error', 'message=' + encodeURIComponent(String(error && error.message ? error.message : error).slice(0, 180)))
          }
        }).catch(function () { /* local ledger poll; a miss retries next tick */ })
      }, NOTES_SYNC_MS)
      notesWatcher = timer
      try {
        ctx.effect(function () {
          return function () {
            if (notesWatcher !== null) clearInterval(notesWatcher)
            notesWatcher = null
          }
        }, 'sokonanoda-dsh: class-notes watcher')
      } catch (error) { /* non-effect test context */ }
    }

    /* ----------------------------------------- class-notes full-page main panel
     * #160: the notes page is a whole main-area panel. Registering `main` by
     * `NOTES_PANEL_ID` and the `sidebar.panellist` entry with the same id is
     * the shipped panel pattern (cf. the official Plugins / Schedules pages):
     * clicking the left-sidebar「课堂笔记」entry runs
     * `ctx.layout.selectPanel(NOTES_PANEL_ID)` inside the sidebar service, so
     * this plugin needs no `layout` injection. The body is the Host's
     * self-contained page in full layout (same renderer / polling / theme). */

    function ClassNotesMainPanel() {
      return h('div', {
        className: 'dslc-notes-main',
        style: {
          display: 'flex',
          flexDirection: 'column',
          flex: '1 1 auto',
          width: '100%',
          height: '100%',
          minHeight: 0,
          background: 'var(--dsw-alias-bg-base,#fff)',
        },
      },
        h('iframe', {
          className: 'dslc-notes-full-frame',
          src: NOTES_VIEW_FULL_SRC,
          title: '课堂笔记',
          loading: 'eager',
          referrerPolicy: 'no-referrer',
          allow: '',
          style: {
            display: 'block',
            flex: '1 1 auto',
            width: '100%',
            height: '100%',
            minWidth: 0,
            minHeight: 0,
            border: 0,
            background: 'transparent',
          },
        }))
    }

    /** Left-sidebar entry glyph: the panellist slot renders an icon; the text
     * label comes from the registration options. */
    function ClassNotesPanelIcon(props) {
      const size = props !== null && typeof props === 'object' && Number(props.size) > 0 ? Number(props.size) : 16
      return h('svg', {
        className: 'dslc-notes-icon',
        width: size,
        height: size,
        viewBox: '0 0 20 20',
        fill: 'none',
        'aria-hidden': 'true',
        style: { display: 'block' },
      },
        h('rect', { x: 4, y: 3, width: 12, height: 14, rx: 2.2, stroke: 'currentColor', strokeWidth: 1.5 }),
        h('path', { d: 'M7.2 7.2h5.6M7.2 10h5.6M7.2 12.8h3.6', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }))
    }

    /**
     * Register the full-page notes panel and its left-sidebar entry. Optional
     * enhancement: when the host has no `main` slot (or `ctx.slots` is
     * absent / inject throws), the registrations simply do not happen and the
     * notes routes stay reachable directly; nothing else depends on them.
     */
    function registerClassNotesMain(ctx) {
      try {
        let slots = ctx !== null && ctx !== undefined && ctx.slots !== undefined ? ctx.slots : null
        if (slots === null && ctx !== null && ctx !== undefined && typeof ctx.get === 'function') {
          try { slots = ctx.get('slots') } catch (error) { slots = null }
        }
        if (slots === null || slots === undefined || typeof slots.inject !== 'function' || typeof slots.register !== 'function') {
          report('class-notes-main', 'key=no-slots')
          return
        }
        let registered = 0
        try {
          ctx.effect(function () {
            return slots.inject('main', function () {
              registered += 1
              return slots.register({ name: 'main', key: NOTES_PANEL_ID }, ClassNotesMainPanel)
            })
          }, 'sokonanoda-dsh: class-notes main panel')
        } catch (error) {
          report('class-notes-main-error', 'message=' + encodeURIComponent(String(error && error.message ? error.message : error).slice(0, 180)))
        }
        try {
          ctx.effect(function () {
            return slots.inject('sidebar.panellist', function () {
              registered += 1
              return slots.register({
                name: 'sidebar.panellist',
                id: NOTES_PANEL_ID,
                order: 20,
                label: function () { return '课堂笔记' },
              }, ClassNotesPanelIcon)
            })
          }, 'sokonanoda-dsh: class-notes sidebar entry')
        } catch (error) {
          report('class-notes-main-error', 'message=' + encodeURIComponent(String(error && error.message ? error.message : error).slice(0, 180)))
        }
        report('class-notes-main', 'key=' + (registered > 0 ? 'registered' : 'no-slot'))
      } catch (error) { /* optional enhancement; notes routes stay reachable directly */ }
    }

        const CLIENT_BUILD = '2026-12-16T1200'

    function apply(ctx) {
      hostCtx = ctx
      try {
        if (ctx.sidebarRight !== undefined && ctx.sidebarRight !== null) sidebarRight = ctx.sidebarRight
      } catch (error) { /* service not injected in this host */ }
      if (sidebarRight === null) {
        try {
          const service = ctx.get('sidebarRight')
          if (service !== undefined && service !== null) sidebarRight = service
        } catch (error) { /* service not available */ }
      }
      report('sidebar-right', 'key=' + (sidebarRight === null ? 'missing' : 'ok'))
      let documentPreviews = null
      try {
        if (ctx.documentPreviews !== undefined && ctx.documentPreviews !== null) documentPreviews = ctx.documentPreviews
      } catch (error) { /* service not injected */ }
      if (documentPreviews === null) {
        try {
          const service = typeof ctx.get === 'function' ? ctx.get('documentPreviews') : undefined
          if (service !== undefined && service !== null) documentPreviews = service
        } catch (error) { /* service not available */ }
      }
      report('document-preview', 'key=' + (documentPreviews === null ? 'missing' : 'ok'))
      const registerSourcePreview = function (service) {
        if (sourcePreviewReady || service === null || service === undefined || typeof service.register !== 'function') return
        try {
          ctx.effect(function () {
            return service.register({
              id: SOURCE_PREVIEW_ID,
              extensions: ['sokonanoda'],
              priority: 'extension',
              title: function () { return 'Sokonanoda' },
              loading: 'text-pages',
              wrap: true,
              sourceLines: true,
            })
          }, 'sokonanoda-dsh: .sokonanoda code preview')
          ctx.effect(function () {
            return ctx.slots.inject('sidebar.right.tab.document', function () {
              return ctx.slots.register({
                name: 'sidebar.right.tab.document',
                key: SOURCE_PREVIEW_ID,
                locale: NS,
              }, SokonanodaSourceBody)
            })
          }, 'sokonanoda-dsh: .sokonanoda code body')
          sourcePreviewReady = true
          report('document-preview-body', 'key=registered')
        } catch (error) {
          report('document-preview-error', 'message=' + encodeURIComponent(String(error && error.message ? error.message : error).slice(0, 180)))
        }
      }
      if (sidebarRight === null && typeof ctx.inject === 'function') {
        /* A card source link must open the right-sidebar viewer; that service
         * can also register after this plugin applies. */
        try {
          ctx.inject(['sidebarRight'], function (scope) {
            let service
            try { service = scope?.sidebarRight ?? scope?.get?.('sidebarRight') } catch { service = undefined }
            if (service !== undefined && service !== null) {
              sidebarRight = service
            }
          })
        } catch (error) { /* non-Web client: links stay display-only */ }
      }
      if (documentPreviews !== null) {
        registerSourcePreview(documentPreviews)
      } else if (typeof ctx.inject === 'function') {
        /* The Sidebar document-preview service can register after this plugin
         * applies; wait for it instead of losing the body registration. */
        try {
          ctx.inject(['documentPreviews'], function (scope) {
            let service
            try { service = scope?.documentPreviews ?? scope?.get?.('documentPreviews') } catch { service = undefined }
            registerSourcePreview(service)
          })
        } catch (error) { /* non-Web client: the stock preview still works */ }
      }
      /* C9.7: the exercise panel is a page-type tab in the right sidebar. When
       * the sidebar service is absent (non-web host) the card keeps its chat
       * path: no deep-link button, no panel registration, nothing breaks. */
      registerExercisePanel(ctx)
      /* #160: full-page class-notes panel + left-sidebar entry (optional main slot). */
      registerClassNotesMain(ctx)
      /* A client update can land in an already-open page through the HMR carrier,
       * but markdown nodes mounted by the previous module instance keep their old
       * component. Bump CLIENT_BUILD when a release needs the page to reconcile;
       * one reload per build per tab, then normal loads are untouched. */
      try {
        const key = 'sokonanoda-client-build'
        if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(key) !== CLIENT_BUILD) {
          sessionStorage.setItem(key, CLIENT_BUILD)
          if (typeof location !== 'undefined' && typeof location.reload === 'function') {
            location.reload()
            return
          }
        }
      } catch (error) { /* storage unavailable: continue without the one-shot reload */ }
      report('apply', 'key=' + encodeURIComponent('probe=' + CLIENT_BUILD
        + ';comp=' + (typeof React.Component === 'function' ? '1' : '0')
        + ';st=' + (typeof setTimeout === 'function' ? '1' : '0')
        + ';pr=' + (typeof Promise === 'function' ? '1' : '0')
        + ';qm=' + (typeof queueMicrotask === 'function' ? '1' : '0')
        + ';raf=' + (typeof requestAnimationFrame === 'function' ? '1' : '0')
        + ';doc=' + (typeof document !== 'undefined' ? '1' : '0')))
      try {
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('error', function (event) {
            report('window-error', 'message=' + encodeURIComponent(String(event && event.message ? event.message : event).slice(0, 180)))
          })
        }
      } catch (error) { /* diagnostics only */ }
      ctx.effect(function () {
        return ctx.locale.register(NS, { zh: zh, en: en })
      }, 'sokonanoda-dsh: dictionaries')
      /**
       * Register one language layer on the Chat Markdown fence hoc slot.
       * @param key - lowercased fence language.
       * @param id - stable layer id (hoc layers are addressed by id).
       * @param component - the layer component.
       * @param label - diagnostics label.
       * @param withLocale - attach the card locale namespace.
       */
      function fence(key, id, component, label, withLocale) {
        ctx.effect(function () {
          return ctx.slots.inject('conversation.chat.markdown.fence', function () {
            report('slot-ready', 'key=' + encodeURIComponent(key))
            const options = { name: 'conversation.chat.markdown.fence', key: key, id: id }
            if (withLocale === true) options.locale = NS
            const dispose = ctx.slots.register(options, component)
            report('fence-registered', 'key=' + encodeURIComponent(key))
            return dispose
          })
        }, label)
      }
      fence('learn-card', 'sokonanoda-dsh/fence/card', LearnCardFence, 'sokonanoda-dsh: card fence', true)
      fence('lean', 'sokonanoda-dsh/fence/lean', LeanFence, 'sokonanoda-dsh: lean fence')
      fence('sokonanoda', 'sokonanoda-dsh/fence/sokonanoda', LeanFence, 'sokonanoda-dsh: sokonanoda fence')
    }

    return {
      /* `sidebarRight` / `sidebarRightTabs` are the Web app's navigation and tab
       * registries (see DSH `subsystems/sidebar-right.md`). Declaring them as
       * services makes the panel available at activation time, the same way
       * every shipped sidebar tab package does. */
      inject: ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs'],
      apply: apply,
      __test: {
        LearnCardFence: LearnCardFence,
        LeanFence: LeanFence,
        highlightLean: highlightLean,
        fenceCardOf: fenceCardOf,
        progressCard: progressCard,
        SokonanodaSourceBody: SokonanodaSourceBody,
        SourceGoalPanel: SourceGoalPanel,
        semanticRuns: semanticRuns,
        nextActiveLine: nextActiveLine,
        linesOfPage: linesOfPage,
        sourceRowsOf: sourceRowsOf,
        copySourceText: copySourceText,
        ExercisePanel: ExercisePanel,
        ExercisePanelTitle: ExercisePanelTitle,
        exercisePanelView: exercisePanelView,
        openExercisePanel: openExercisePanel,
        PANEL_KIND: PANEL_KIND,
        PANEL_TYPE_ID: PANEL_TYPE_ID,
        ClassNotesPanel: ClassNotesPanel,
        ClassNotesPanelTitle: ClassNotesPanelTitle,
        ClassNotesMainPanel: ClassNotesMainPanel,
        ClassNotesPanelIcon: ClassNotesPanelIcon,
        NOTES_PANEL_ID: NOTES_PANEL_ID,
        NOTES_VIEW_FULL_SRC: NOTES_VIEW_FULL_SRC,
        registerClassNotesMain: registerClassNotesMain,
        registerClassNotes: registerClassNotes,
        startClassNotesWatcher: startClassNotesWatcher,
        notesTabOpen: notesTabOpen,
        NOTES_KIND: NOTES_KIND,
        resetSidebarRight: function () {
          sidebarRight = null
          hostCtx = null
          notesAutoOpenDone = false
          if (notesWatcher !== null) clearInterval(notesWatcher)
          notesWatcher = null
        },
        resetProofCardReport: function () { lastProofCardReportKey = '' },
        /* #364: proof-card state token + old/future badge hooks. */
        proofStateHash: proofStateHash,
        proofStateToken: proofStateToken,
        proofStateTokenOf: proofStateTokenOf,
        proofStateBadge: proofStateBadge,
        setProofCurrent: setProofCurrent,
        resetProofCurrent: resetProofCurrent,
        cardCss: CARD_CSS.join(''),
        zh: zh,
        en: en,
        NS: NS,
      },
    }
  },
})
