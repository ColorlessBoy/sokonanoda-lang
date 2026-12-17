# #315 选择题卡 UI 重设计：Before / After 真机证据

2026-12-16 用户三条 UI/文案反馈（issue #315）：

> 「证明按钮 ui 重新设计，和题号要对齐；快思考按钮去掉」
> 「"我不知道"改成"给点提示"，前面的圆圈里符号也重新设计」
> 「I.11.lattice-void-2 / 转证明 / I.11 · ㉚ 格与对偶：确界的代数 · 第 6/8 题 这三个元素排版不太标准，你再研究研究」
> 「选择题的选项里的"我不知道"诶，你是不是忘记有这个了」

本 PR 把选择题卡改成头两行（第一行：可点题号 chip + 右端【转证明】；第二行：路径行紧贴其下
2px），去掉所有卡上的 `⚡ 快思考` 徽标，把选项末行「我不知道」改成「给点提示」+ 内联 SVG
灯泡图标并与 A–D 同处一个 `ul.dslc-options`；同时在真机取证中抓到并修掉一个 **pre-existing
的 CARD_CSS 注入 bug**（`:hover` / `:focus-visible` 等规则在真 DSH Web 页面从未生效）。

## 场景与方法

- **两个隔离的 DSH Web 0.3.0-rc.2 实例**（`DSH_HOME` / `SOKO_DSH_DATA` 各自独立，端口
  3983 / 3984，Chrome CDP 9351），只把 `sokonanoda-dsh` 插件分别 link 到两侧工作树；与
  owner 日常 `~/.dsh` 完全隔离。`MRA_RELAY_TOKEN` 只从 `~/.dsh/.credentials.yaml` 读入
  进程内存/隔离 home 用于建会话，不写进仓库或证据文件、不打印。
- **只换修订**：
  - **Before** = `origin/main` @ `01c4c46022a18ed3f58fbfbcd32ed112faac9550`（PR #320 合入
    #318/#319：证明卡反馈按钮 + tactic 作用域修复；与旧基线 `23a1570b` 相比只多 #318/#319，
    **choice 卡完全相同**，无 #315 改动）；工作树 `/tmp/pr315-before-wt`（detached）。
  - **After** = `59fdec76ddd02451f775cddefa1dde3937454032` = **最终 PR head**（把
    `origin/main` `01c4c460` 合入 #315 分支的合并 commit）：
    - `ae9a88c1` #315 UI 实现（头两行 / 去徽标 / 给点提示）；
    - `0f4a9da4` CARD_CSS 注入修复；
    - `cb6b10e7` 首次提交本证据目录（纯 docs）；
    - `956acd14` 证明在飞时 explain 口令交主模型（**只改 host `index.js`** + 测试/文档）；
    - `54c5181a` 归档 #160 快照；`7b41981b` 证据按 `54c5181a` 重采（纯 docs）；
    - `59fdec76` 合并 `origin/main` `01c4c460`（带入 main 的 #318/#319 proof/goal 卡改动 +
      冲突解决）。
    其中 `client.js` 相对 `0f4a9da4` 的差异**仅来自 main #318/#319**（proof 卡反馈按钮 /
    去撤销与 rewind、goal 卡去 rewind、删除 3 条 `.dslc-tactic-btn` CSS 规则），**不涉及
    choice / knowledge 卡路径**；截图对照可证：`54c5181a`→`59fdec76` 的 hint 图 **0 px**
    （sha256 相同 `538b5f87…`）、choice 仅时钟 + composer 光标竖线（见 §5）。采集时
    `dsh/ learn/ courses/` 在 `59fdec76` 下干净，脚本 pin 两 SHA。
- **同一场景、同一道题**：两侧起服前都先写同一份引擎 state
  `issued_qid=I.11.lattice-void-2`、已答 `I.11.lattice-1..4`（顺序模式）；页面里都发
  `/sokonanoda-fast-think on` → `开始做题`（引擎按 resume 重发当前题卡），然后：
  1. 读选择题卡 DOM / Chrome Range 文字盒 / computed style，截整窗图；
  2. 用 **CDP 真实鼠标**（`Input.dispatchMouseEvent` `mouseMoved`）分别悬停题号 chip 和
     【转证明】，读 `getComputedStyle` 的 hover 背景/边框；
  3. 用 **CDP 真实鼠标点击**选项末行中心（Before 发 `我不知道`，After 发 `给点提示`），
     等 knowledge 卡出现，读 transcript 用户气泡、引擎 state，并截整窗图。
- 两侧都是 **1440×1000、中文（zh-CN）、浅色主题**（`prefersDark=false`、
  `--dsw-alias-bg-base` 实测 `rgb(255, 255, 255)`、`bodyBg = rgb(255,255,255)`）。
- 截图是**真实运行的 DSH Web 整窗画面**（CDP `Page.captureScreenshot`，1440×1000 PNG），
  不是 mockup；DOM 读数、Chrome Range 文字盒、computed style、引擎 state 与截图来自**同一次
  运行**，原始数据在 [`before-verify.json`](before-verify.json) /
  [`after-verify.json`](after-verify.json)。
- 内核：仓库构建 `target/debug/sokonanoda`（`sokonanoda 0.100.0`，含 #309 Or.elim 修复），
  通过 `SOKONANODA_BIN` 传给两侧实例（Before worktree 没有 `target/`）。
- 断言：**67 条全部 true，`failures: []`**——Before 16/16、After 51/51。
- 环境：DSH `0.3.0-rc.2`、Node `v24.22.3`、`darwin-arm64`、Playwright 缓存的
  `chrome-headless-shell`（Chromium 147）。

## Before / After

### 1. 选择题卡：旧卡头 + `⚡ 快思考` + 旧 skip 行 → 头两行 + 无徽标 + 「给点提示」

| Before（`01c4c460`）：题号/转证明/路径行三级同权挤在一起，右上 `⚡ 快思考`，末行 `? 我不知道` | After（最终 `59fdec76`，UI = `ae9a88c1`+`0f4a9da4`）：第一行题号 chip（左）+ 转证明（右），第二行路径行紧贴其下 2px，无徽标，末行灯泡图标 + `给点提示`（与 A–D 同列） |
|---|---|
| ![before choice card](before-choice-card.png) | ![after choice card](after-choice-card.png) |

同一次运行的关键 DOM/样式读数对照：

| 读数 | Before（`01c4c460`） | After（`59fdec76`） |
|---|---|---|
| 卡片 kind / 题号 | `question` / `I.11.lattice-void-2` | `question` / `I.11.lattice-void-2` |
| `.dslc-question-header` | **0** | **1**（`display:flex; flex-direction:column; gap:2px`） |
| header 直接子元素 | — | `[div.dslc-question-head, p.dslc-path-line]`（恰 2 个，此顺序） |
| `.dslc-question-head` | 1 个（旧布局里直接挂在卡片上，`gap:6px 8px`，题号/转证明两端） | 1 个（包在 header 里；`display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:6px 8px; min-height:24px`） |
| head 子元素 | `[button.dslc-code-line.dslc-code-tag, button.dslc-to-proof]` | `[button.dslc-code-line.dslc-code-tag, button.dslc-to-proof]`（恰 2 个，题号在前） |
| 题号 chip 形态 | `align-self:flex-start; height:17.39px; padding:0; margin-left:0; border-radius:4px; line-height:17.4px; color:tertiary` | `inline-flex`（inline 声明，computed `flex`）/ `align-self:center` / `height:22px` / `padding:0 7px` / `margin-left:-7px` / `border-radius:6px` / `line-height:12px`（≈1）/ `color:secondary` |
| `.dslc-to-proof` | 1 个，`转证明`，`data-action="to-proof"`，h=22，`align-self:auto` | 1 个，`转证明`，`data-action="to-proof"`，h=22，`inline-flex`（inline 声明）/ `align-self:center` |
| `.dslc-path-line` | 12px / secondary `rgb(97,102,107)` / tabular-nums | **11.5px** / **tertiary `rgb(129,133,140)`** / tabular-nums（`line-height:16.675px`） |
| 路径行与题号行距 | 旧卡主 gap（10px） | 头两行同一 header 内 **gap 2px**（header 高 42.67 = head 24 + 2 + path 16.67） |
| `.dslc-fast-badge` / `.dslc-fast-row` | **1 / 1**（`⚡ 快思考`，`.dslc-fence` innerText 含 `⚡`、`快思考`） | **0 / 0**；question + knowledge 两张 `.dslc-fence` 文本均无 `快思考`/`⚡` |
| `ul.dslc-options` | **2** 个：`dslc-options`（4 li）+ `dslc-options dslc-skip-options`（1 li） | **1** 个：直接 `li` **5** 个 = A/B/C/D + 末行 `li.dslc-opt.dslc-opt-skip` |
| 末行文案 / 圆圈 | 文案 `我不知道`；圆圈文本 `?`；`aria-label="我不知道，显示知识卡"`；`.dslc-letter-hint` 0 个 | 文案 `给点提示`（innerText 恰为 `给点提示`，不含 `我不知道`）；`aria-label="给点提示，显示知识卡"`；`.dslc-letter-hint` **1** 个（26×26，tertiary 色，`aria-hidden="true"`，textContent/innerText 为 `""`） |
| 末行圆圈图标 | — | 内含 **1** 个 `svg.dslc-icon-hint`（`class="dslc-icon dslc-icon-hint"`，14×14 灯泡路径） |
| CARD_CSS `<style>` | **不存在**（旧注入 bug） | 存在：`style[data-plugin-css="@local/dsh-learn-card/card.css"]`，挂在 `HEAD`，25,170 bytes / 200 条规则，含 `.dslc-code-tag:hover{`、`.dslc-to-proof:hover{`、`.dslc-code-tag:focus-visible{`、`.dslc-to-proof:focus-visible{` |
| 题号 chip hover 背景 | `rgba(0,0,0,0)`（`matches(':hover')=true`，规则未加载） | **`rgba(38, 49, 72, 0.06)`**（= `--dsw-alias-interactive-bg-hover`，非透明） |
| 【转证明】hover 背景 / 边框 | `rgba(0,0,0,0)` / `rgba(0,0,0,0.1)`（不变） | **`rgba(38, 49, 72, 0.06)`** / 边框 `rgba(0,0,0,0.1)` → **`rgba(0,0,0,0.12)`**（border-l2 → border-l3 提亮） |

> `--dsw-alias-label-secondary` 实测 `rgb(97, 102, 107)`；`--dsw-alias-label-tertiary` 实测
> `rgb(129, 133, 140)`；`--dsw-alias-interactive-bg-hover` = `rgba(38, 49, 72, 0.06)`；
> `--dsw-alias-border-l2` = `rgba(0, 0, 0, 0.1)`；`--dsw-alias-border-l3` = `rgba(0, 0, 0, 0.12)`。
> 页面顶部 `sokonanoda-fast-think` 系统提示 banner 仍有「快思考」字样
> （`bodyHasFastThink=true`），所以「无徽标」断言全部 **scope 到 `.dslc-fence`/卡片**；
> `bodyHasLightning=false`（Before 的 `⚡` 只在卡内）。Before 基线 `01c4c460` 相对旧基线
> `23a1570b` 只多 #318/#319（proof/goal 卡）；两次 Before choice 截图逐像素对比 **230 px
> 差异全部是两处时钟时间戳**，choice 卡完全一致（见 §5）。

### 2. 点选项末行：Before 发 `我不知道` / After 发 `给点提示` → 知识卡回来、不判分、不换题

| Before（`01c4c460`）：真鼠标点旧 skip 行（中心 714,700）→ knowledge 卡 | After（`59fdec76`）：真鼠标点 `给点提示`（中心 714,671）→ knowledge 卡 |
|---|---|
| ![before hint card](before-hint-card.png) | ![after hint card](after-hint-card.png) |

同一次运行的 DOM + 引擎 state 读数：

| 读数 | Before | After |
|---|---|---|
| `fenceKinds` | `[question, knowledge]`（1 → 2） | `[question, knowledge]`（1 → 2，第一张仍是选择题卡） |
| transcript 用户气泡（`.dslc-fence` 外的 leaf 元素） | 含 `我不知道`（且无 `给点提示`） | 含 **`给点提示`**（且无 `我不知道`） |
| 服务端 `*-server.log` 对应行 | `route=card:explain … lastUser="我不知道"` | `route=card:explain … lastUser="给点提示"` |
| `state.issued_qid` | `I.11.lattice-void-2`（前后不变） | `I.11.lattice-void-2`（前后不变） |
| `state.history` | 4 条不变 | 4 条不变 |
| `wrong` / `streak` | 不变 | 不变 |
| `stateDelta.changedKeys` | `["confusions"]`：`{}` → `{"I.11.lattice-void-2": 1}` | `["confusions"]`：`{}` → `{"I.11.lattice-void-2": 1}` |

> `confusions[qid] += 1` 是引擎 `explain` 子命令的既有行为（`courses/set-theory/knowledge/engine.py`
> 的 `cmd_explain`，发知识卡时记一次困惑计数），**不是判分**；`history` / `wrong` /
> `streak` / `issued_qid` 均未动，也没有新题发出。`给点提示` 在 After 走新增的
> `EXPLAIN_RE` 分支（旧词 `我不知道` 保留兼容），Before/After 都返回 `kind=knowledge` 卡片。
> 最终 After 还含 `956acd14`（证明在飞时 explain 口令交主模型，只改 host `index.js`）；
> 本场景**无在飞证明**，实测点 `给点提示` 仍走本地 explain → knowledge 卡、`issued_qid`
> 不变、`stateDelta` 仅 `confusions`（证明在飞时的转主模型分支由 `test/host.test.mjs` /
> `test/proof.test.mjs` 覆盖）。

### 3. 真 GUI 几何读数（After `59fdec76`，Chrome Range 文字盒 + client rect，单位 px；choice/knowledge 视觉与 `0f4a9da4` 等价）

| 读数 | 实测值 |
|---|---|
| 题号文字 Range 左缘 `titleTextX` | **359.61** |
| 路径行文字 Range 左缘 `pathTextX` | **359.61**（Δ = **0**，容差 ±0.5） |
| 题号 chip rect | left `352.61` / right `503.89` / top `321` / bottom `343` / h **22** / centerY **332** |
| （说明）chip 向左探出 7px | left 352.61 + padding-left 7 = 359.61 = 文字左缘；`margin-left:-7px` 抵消，视觉不左移 |
| 【转证明】rect | left `1010.8` / right **1068** / top `321` / bottom `343` / h **22** / centerY **332** |
| `.dslc-question-head` rect | left `359.61` / right **1068** / top `320` / bottom `344` / h `24` / centerY **332** |
| 转证明 right ↔ head right | `1068` === `1068`（Δ = **0**，容差 ±0.5） |
| chip centerY ↔ 转证明 centerY | `332` === `332`（Δ = **0**，容差 ±0.5） |
| 两者高度 | `22` / `22` |
| `display` / `align-self` | inline 声明 `display:inline-flex`、`align-self:center`；computed display 为 `flex`（见下方 blockification 说明） |
| `.dslc-question-header` rect | left `359.61` / right `1068` / top `320` / bottom `362.67` / h `42.67` |
| `.dslc-path-line` rect | left `359.61` / right `1068` / top `346` / bottom `362.67` / h `16.67`（head 底 344 + gap 2 = 346） |

### 4. Hover 与 CARD_CSS 注入：抓到的 pre-existing bug 与修复（修复提交 `0f4a9da4`）

**现象（`ae9a88c1` 真机实测）**：CDP 真实鼠标移到 chip / 转证明上，`el.matches(':hover')`
为 `true`，但 `.dslc-code-tag` hover 背景仍是 `rgba(0,0,0,0)`；`.dslc-to-proof` hover 背景
仍透明、`borderTopColor` 仍 `rgba(0,0,0,0.1)`。页面里 `document.head.innerHTML` 不含
`dslc-code-tag`；241 个 stylesheet 里 0 条 `.dslc-code-tag` 规则、0 条 `:hover` 规则；
`<style data-plugin-css="@local/dsh-learn-card/card.css">` 不存在。Before 侧同样如此
（旧 `.dslc-to-proof:hover` 也从未生效）。

**根因**：`client.js` 的 CARD_CSS 注入块在 `'use strict'` factory 里先写了
`tag.dataset = tag.dataset || {}`。真 DOM 的 `dataset` 是 getter-only 属性，严格模式下赋值抛
`TypeError: Cannot set property dataset of #<HTMLElement> which has only a getter`，被外层
`catch` 吞掉 ⇒ 后面的 `document.head.appendChild(tag)` 永不执行。这正好解释了代码里
2026-11-23 的注释「stylesheet injection silently failed in one real page
(`<style data-plugin>` absent)」：卡片其余样式能显示是因为全走 inline style，但
`:hover` / `:focus-visible` / `.dslc-opt-skip .dslc-letter` 一类 CSS 规则在真页面全是死的。
我用 headless Chrome 最小页验证了这条严格模式赋值确实 `THROW`。

**一次性验证 probe**（在 `ae9a88c1` 的真页面上手工把真实 CARD_CSS 注入 `<head>` 后再 hover）：

| 读数（真实鼠标 hover） | 手工注入前 | 手工注入真实 CARD_CSS 后 |
|---|---|---|
| chip `backgroundColor` | `rgba(0, 0, 0, 0)` | **`rgba(38, 49, 72, 0.06)`** |
| 转证明 `backgroundColor` | `rgba(0, 0, 0, 0)` | **`rgba(38, 49, 72, 0.06)`** |
| 转证明 `borderTopColor` | `rgba(0, 0, 0, 0.1)` | **`rgba(0, 0, 0, 0.12)`** |
| 页面 `:hover` 规则 | `[]` | `.dslc-code-tag:hover` / `.dslc-to-proof:hover` 等（ae9a88c1 时注入 203 条规则；最终 `59fdec76` 实测 200 条） |

⇒ hover CSS 规则本身没问题，唯一堵点是注入。

**修复（`0f4a9da4`）**：注入块改用
`tag.setAttribute('data-plugin', '@local/dsh-learn-card')` /
`tag.setAttribute('data-plugin-css', styleId)`，删掉 `tag.dataset = …`；测试 stub 改成
getter-only `dataset` + `setAttribute` 并新增注入断言（修复提交时 `client.smoke.cjs` 69 项
全绿；合并 main 后全量测试由主 agent 跑绿）。

修复后真机实测（`after-verify.json`，最终 After `59fdec76`）：

- 注入：`style[data-plugin-css="@local/dsh-learn-card/card.css"]` 存在、connected、父节点
  `HEAD`、**25,170 bytes、200 条规则**，含 `.dslc-code-tag:hover{`、`.dslc-to-proof:hover{`、
  `.dslc-code-tag:focus-visible{`、`.dslc-to-proof:focus-visible{`。规则数 203→200 是因为
  合并 main #318/#319 删掉了 3 条 `.dslc-tactic-btn` CSS 规则（`0f4a9da4`/`54c5181a` 时为
  25,682 bytes / 203 条；`CARD_CSS` 条目逐一比对确认无新增、仅删这 3 条）。
- hover：chip `matchesHover=true`、bg `rgba(38,49,72,0.06)`（= hover token）；
  转证明 `matchesHover=true`、bg `rgba(38,49,72,0.06)`、border `rgba(0,0,0,0.1)`
  （border-l2，静止）→ `rgba(0,0,0,0.12)`（border-l3，hover）。
- CSS 规则来源：`.dslc-code-tag` 规则含 `color: var(--dsw-alias-label-secondary,#4b5563)`；
  `.dslc-path-line` 规则含
  `color: var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,#6b7280))`；
  `.dslc-code-tag` 规则 `display:inline-flex; align-items:center; height:22px;
  align-self:center; padding:0px 7px; margin-left:-7px; border-radius:6px; line-height:1`。

**Before 对照**（只记录，不作 After 判据）：`matchesHover=true`，chip / 转证明背景均
`rgba(0,0,0,0)`，转证明边框保持 `rgba(0,0,0,0.1)`；`injectedStyle.present=false`。

### 5. 视觉回归核对（真加载 CARD_CSS + 合并 #318/#319 后没有意外回归）

原始数据：[`visual-regression.json`](visual-regression.json)。版本对照：`run1` = `ae9a88c1`
（CARD_CSS 未加载、pre-#318/#319）；`run2` = 最终 After `59fdec76`（CARD_CSS 已加载、含
#318/#319）；另保留 `54c5181a`（合并前最终 After）与旧 Before `23a1570b` 的相邻修订对照；
受控 on/off probe 跑在 `0f4a9da4`（CARD_CSS 已加载、pre-#318/#319；其 choice/knowledge
CSS 与最终 `59fdec76` 相同——#318/#319 只动 proof/goal 卡与 `.dslc-tactic-btn` 规则）。

1. **相邻修订对照（先隔离变量）**：
   - **Before 旧 `23a1570b` vs 新 `01c4c460`（choice）**：**230 px**，只有两处时钟时间戳
     （用户气泡 x 1021–1036/y 185–195 123 px；反馈行 x 505–519/y 763–773 107 px）⇒
     **#318/#319 未改 choice 卡**，新旧 Before choice 图像素级一致。
   - **`54c5181a` vs `59fdec76`（合并 #318/#319 前后，choice / hint）**：hint **0 px**
     （sha256 同为 `538b5f87…`）；choice 336 px = 两处时钟 `12:37→12:53`（217+102 px）
     + composer 占位符起点 1px 竖线（17 px，x 341/y 886–902）⇒ **合并 #318/#319 未改
     choice/knowledge 卡**。
   - **`ae9a88c1`（CARD_CSS 未加载）vs 最终 `59fdec76`（已加载）**：
     - `after-choice-card.png`：**378 px（0.03%）** = 两处时钟 `12:01→12:53`（用户气泡
       x 1004–1036/y 185–195 255 px；卡下反馈行 x 505–519/y 734–744 106 px）+ 17 px
       composer 占位符起点竖线（x 341/y 886–902，光标/占位符首列时序差异，跨 run 间歇
       出现，与卡片无关）。**卡片本体 0 像素差**。
     - `after-hint-card.png`：**57,248 px（3.98%）**，bbox x 343–1084 / y 76–869；与
       `0f4a9da4`、`54c5181a` 两次采集完全相同（三次 hint 图 sha256 均 `538b5f87…`）。
2. **同页受控 on/off 对照**（同一页面、同一次运行：CARD_CSS on → `style.disabled=true` →
   再 on；同时逐元素对比 39 个 computed style 属性；probe 页面跑在 `0f4a9da4`）：
   - `hint-with-css` vs `hint-with-css-again`：**0 px**（截图确定可复现）。
   - `hint` on vs off：**57,248 px**——与 run1→run2 的数字完全一致，证明上面的
     knowledge 图差异 100% 是 CARD_CSS 生效所致。
   - `choice` on vs off：卡片区 0 px；仅 17 px 是 composer 占位符起点 x=341、y 886–902
     的 1px 竖线（与卡片无关）；**choice 卡 computed style 差异 = 0**（base inline style
     保持不变）。
   - **knowledge 卡 computed style 差异 = 16 个元素，全部是 CSS-only polish**：
     `.dslc-sheading` / `.dslc-slist` 的 `max-width: none → 100%`；`li` 的
     `margin-bottom: 0 → 2px`（2 个列表共 5 个 li）；knowledge 卡高度
     `1083.09 → 1087.09px`（+4px）⇒ `scrollIntoView({block:'center'})` 的提示卡截图整体
     约 2px 位移并重栅格化文本，所以 run1→run2 的提示卡像素差看起来很大。没有任何 inline
     base style 被改变。
3. 结论：**choice 卡零视觉回归**（只有时钟时间戳 + composer 光标/占位符起点那 1px 竖线）；
   **knowledge 卡差异全部来自 CARD_CSS 加载后的 max-width / 列表项 2px 间距 polish（卡高
   +4px）**；**#318/#319 的 proof/goal 卡改动对 choice/knowledge 零影响**（hint 0 px、
   choice 仅时钟）。hover / focus-visible 等交互规则随修复生效。

## 断言清单（67 checks，全部 true，`failures: []`）

- **Before（16 条）**——基线 sanity + 旧布局对照标记：卡片渲染 / 种子题号 / state 种子 /
  1440×1000·zh-CN·浅色 / 工作树干净 / **旧注入 bug（CARD_CSS 不存在）** / 1 个 `⚡ 快思考`
  徽标 / 无 `.dslc-question-header` / 旧路径行 12px+secondary / 旧 skip 在独立
  `ul.dslc-skip-options` 且圆圈 `?` + `我不知道` / 点旧行回 knowledge 卡 / transcript 出现
  `我不知道` / `issued_qid` 不变 / `history` 4 条不变 / `wrong`+`streak` 不变。
- **After（51 条）**——`after-verify.json` 的 `checks` 逐项列出，覆盖：
  - 种子/视口/浅色/工作树干净；header 存在且唯一、直接子元素 = head + `p.dslc-path-line`、
    flex column + gap 2px；head 唯一、flex `space-between`/`align-items:center`、子元素恰
    2 个（题号 chip 在前、转证明在后）；
  - 题号 chip 是 `button.dslc-code-line.dslc-code-tag[data-tag="question"]`；转证明是
    `button.dslc-to-proof[data-action="to-proof"]`、文案 `转证明`、title 说明快路径与
    source 行对应；
  - 几何：`titleTextX === pathTextX`（±0.5）、`toProof.right === head.right`（±0.5）、
    centerY 相等（±0.5）、两者 h=22、inline 声明 `inline-flex` + computed `flex`
    （blockified）+ `align-self:center`；
  - chip computed `padding 0 7px` / `margin-left:-7px` / `border-radius:6px` /
    `line-height≈1`（12px/12px）/ color=secondary（≠ tertiary）；CSS 规则含
    `--dsw-alias-label-secondary`；静止背景透明、hover 背景 = hover token 且非透明；
  - 转证明 hover：背景 = hover token 且非透明；边框静止 = border-l2、hover = border-l3
    且与静止不同；
  - CARD_CSS `<style>` 已注入且含 hover/focus-visible 规则；`.dslc-path-line` 11.5px /
    tertiary / tabular-nums；CSS 规则含 `--dsw-alias-label-tertiary`；
  - document 无 `.dslc-fast-badge` / `.dslc-fast-row`；question + knowledge 两张
    `.dslc-fence` 文本均无 `快思考`/`⚡`；
  - 选项：`ul.dslc-options` 恰 1 个、直接 `li` 恰 5 个、前 4 个为 A–D、第 5 个
    `li.dslc-opt.dslc-opt-skip`；旧 `ul.dslc-skip-options` 不存在；末行文本含 `给点提示`、
    不含 `我不知道`；`aria-label` 恰为 `给点提示，显示知识卡`；`.dslc-letter-hint` 恰 1 个、
    内含恰 1 个 `svg.dslc-icon-hint`、textContent/innerText 空、`aria-hidden="true"`、
    `letterText` 空、颜色 = tertiary；
  - 点击末行：第二张 fence 出现且为 `knowledge`（第一张仍 `question`）；transcript 出现
    `给点提示` 且无 `我不知道`；`issued_qid` 仍 `I.11.lattice-void-2`；`history` 4 条不变；
    `wrong` / `streak` 不变。

## 复跑

```bash
cd /Users/penglingwei/.dsh/state/superagent/work/quiz-card-ui-e408606ba97e

# 1) Before 基线 worktree（若 /tmp/pr315-before-wt 已存在则 checkout 到基线）
git fetch origin
git worktree add --detach /tmp/pr315-before-wt 01c4c46022a18ed3f58fbfbcd32ed112faac9550
#   已存在时：git -C /tmp/pr315-before-wt checkout --detach 01c4c46022a18ed3f58fbfbcd32ed112faac9550

# 2) 内核：仓库构建（Before worktree 没有 target/，脚本用 SOKONANODA_BIN 传给两侧）
cargo build -p sokonanoda-cli --locked

# 3) 完整 Before + After 采集（约 2 分钟）
node reports/2026-12-17-question-card-ui/capture.mjs
```

- 脚本默认 `PR315_AFTER_WT` = 当前仓库；**要求 After worktree 的 HEAD 恰为
  `59fdec76ddd02451f775cddefa1dde3937454032`（最终 After/PR head）、Before worktree 恰为
  `01c4c46022a18ed3f58fbfbcd32ed112faac9550`（`origin/main`）**，否则提前报错并提示
  checkout/重建（防止证据与 commit 对不上）。复跑时若主分支已前进，在 `59fdec76` 的
  worktree 上跑（`PR315_AFTER_WT=/tmp/pr315-after-wt`）或先 checkout 到该 commit。
- 环境变量：`PR315_BEFORE_WT`（默认 `/tmp/pr315-before-wt`）、`PR315_AFTER_WT`（默认仓库）、
  `PR315_CAP`（默认 `/tmp/pr315cap-capture`）、`PR315_SIDES=both|before|after`（单侧演练）、
  `PR315_PORT_BEFORE`（3983）、`PR315_PORT_AFTER`（3984）、`PR315_CDP_PORT`（9351）、
  `CHROME`、`DSH_BIN`、`SOKONANODA_BIN`。
- 脚本启动前做端口预检（占用即报错）；结束时按进程组 `SIGKILL` 杀掉自己起的 dsh / chrome
  并轮询端口直到释放（本次运行结束后 3983/3984/9351 均无监听）。
- 产物：`before-choice-card.png` / `after-choice-card.png` /
  `before-hint-card.png` / `after-hint-card.png` / `before-verify.json` /
  `after-verify.json`；退出码 0 当且仅当 failures 为空。
- 首次运行自动建隔离 `DSH_HOME`/`SOKO_DSH_DATA` 于 `PR315_CAP`（含一份 chmod 600 的
  credentials 副本给隔离实例用），并自动把 `sokonanoda-dsh` 插件 link 到两侧工作树；
  采集结束、进程组杀掉后脚本会**删除**这份 credentials 副本（本次运行后已删）。脚本
  不把 `MRA_RELAY_TOKEN` 写进仓库/证据文件、不打印。

## 说明与限制

- **路径行文案未改（如实记录）**：真机路径行文案仍是
  `第 2/2 关 · 本关 0/5 题 · 单元 246/275`（Before 与 After 相同），**不是** issue 结构
  示例里的 `I.11 · ㉚ 格与对偶：确界的代数 · 第 6/8 题`。#315「要做什么」对
  `.dslc-path-line` 只要求 11.5px / tertiary / tabular-nums + 紧贴题号下方 2px；
  当前 main 的文案来自 `payload.path`（顺序模式 `第 x/y 关 · 本关 a/b 题 · 单元 i/n`），
  改文案属于另一项内容/产品决定，不在本 issue 可执行范围；本 PR 只按规格改样式/位置/层级。
- **`display` 的 computed 值**：chip 与【转证明】是 `.dslc-question-head`（`display:flex`）
  的 flex item，Chrome 会把 `display:inline-flex` **blockify（块化）成 computed `flex`**。
  两者 inline style 与 CSS 规则声明的都是 `display:inline-flex`，`align-self:center`；
  断言检查「inline 声明 `inline-flex` + computed `inline-flex|flex` + `align-self:center`」，
  **不硬要求 computed 字面 `inline-flex`**（真 Chrome 对 flex item 做不到）。
- **Before 的题号文字左缘**：旧 chip 无 padding/margin，所以 Before 的 `titleTextX`
  也已是 `359.61`（= `pathTextX`）；#315 的改动是让 chip 变成 22px 高可点胶囊
  （`padding:0 7px; margin-left:-7px`），**在向左探出 7px 做 hover 底的同时保持文字左缘
  与路径行重合**，并与转证明同高同中心线（Before 两者中心 y 差 3.3px、chip 高 17.39px）。
- **本证据只覆盖** 1440×1000 / zh-CN / 浅色一档：未覆盖 en 文案（`To proof` /
  `Give me a hint`）与窄屏换行；未覆盖键盘 `:focus-visible` 的实际截图（只断言规则已随
  CARD_CSS 注入，focus-visible 样式存在）；hover 用 CDP 真实鼠标而非触摸。
- **CARD_CSS 修复的附带效应（reviewer 提示，如实记录）**：修复注入后同时激活了既有但
  此前未生效的 CSS 规则，例如只读源码预览行的 `[data-source-active]` 高亮 / `:hover`、
  proof / 面板按钮的 `:disabled` 透明态等；本次真机截图只覆盖 choice / hint 卡，这些属于
  原有 CSS 意图、未单独截图（其规则来源 = 本次修复后注入的同一份 CARD_CSS；最终 `59fdec76`
  为 25,170 bytes / 200 条规则，合并 #318/#319 删掉了 3 条 `.dslc-tactic-btn` 规则）。
- **最终 After 还包含的其它改动（均不触及 choice/knowledge 卡）**：
  - `956acd14`（证明在飞时 explain 口令交主模型）只改 host `index.js`；本场景无在飞证明，
    实测仍走本地 explain 知识卡（见 §2 注）；证明在飞时的主模型分支由
    `test/host.test.mjs`、`test/proof.test.mjs` 覆盖。
  - 合并 `origin/main` `01c4c460` 带入 #318/#319（proof 卡反馈按钮 / 去撤销与 rewind、
    goal 卡去 rewind、删 3 条 `.dslc-tactic-btn` CSS）；代码差异只在 proof/goal 路径，
    截图对照（`54c5181a`→`59fdec76` hint 0 px、choice 仅时钟 + 光标竖线）证明
    choice/knowledge 视觉不变。
- **交互覆盖面**：本证据只点末行（`给点提示` / `我不知道`）；A–D 点选判分、【转证明】点击
  跳题、回看卡无【转证明】/无末行、无 composer 座位的 display-only 卡、`给点提示` 在证明
  语境不拦截、旧词 `我不知道` 兼容等由 `dsh/plugins/sokonanoda-dsh/test/{client.smoke.cjs,
  host.test.mjs,proof.test.mjs}` 分层覆盖（同一份插件/引擎代码）。
- **知识卡内容**由引擎 `explain` 返回，本证据不比较其内容正确性（Before/After 同一道题、
  同一 seed state 下两张 knowledge 卡内容一致）；提示卡截图是 `scrollIntoView({block:'center'})`
  后的中间视口（长卡顶部标题在视口外），choice 卡截图是 `开始做题` 后的默认视口。
- 采集时 `dsh/ learn/ courses/` 在 Before/After commit 下干净（脚本断言）。本目录报告
  文件曾先按 `0f4a9da4`、再按 `54c5181a` 提交（`cb6b10e7`、`7b41981b`）；最终按合并
  commit `59fdec76` 重采并更新本 README / verify / 图：**Before = `01c4c460`（origin/main，
  含 #318/#319；choice 与 `23a1570b` 相同）、After = `59fdec76`**，`after-verify.json` 的
  `afterRevision` / `expectedAfterRevision` = `59fdec76…`，`before-verify.json` 的
  `revision` = `01c4c460…`。与 #314 证据 `reports/2026-12-17-proof-fast-channel/` 相比，
  本报告是同一卡面的 #315 重设计版本（#314 只钉转证明行为与最小可点控件）。
