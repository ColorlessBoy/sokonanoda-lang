# sokonanoda-dsh — 统一的 DSH 语言服务插件

一个插件同时提供 **自动快思考**、**卡片渲染 / Lean 高亮** 与 **侧栏做题面板**，
替代此前分离的
`@local/dsh-learn-card`、`@local/dsh-fast-think`、`@local/dsh-quiz-keeper` 三个
插件和 `quiz-auto` model provider / 独立 `quiz-proxy` 进程。

```
                 ┌───────────────────── DSH Host（本插件 host 半）─────────────────────┐
用户消息 ──────► │ agent loop → ctx.llm.stream(request)                              │
                 │   └─ llm/stream waterfall                                          │
                 │        ├─ 命中 quiz 会话（开始/字母/继续/不懂/地图…）                │
                 │        │    → 进程内 quiz service（lib/quiz-proxy.mjs，本地课程引擎）│
                 │        │    → 回复转成 assistant 文本（含 ```learn-card 围栏）      │
                 │        └─ 其它 / 工具结果 / 辅助调用 / 异常 → next()（当前模型）    │
                 └──────────────────────────────┬────────────────────────────────────┘
                                                │ 普通 assistant/message（字符流不变）
                 ┌──────────────────────────────▼──── DSH Web（本插件 client 半）──────┐
                 │ conversation.chat.markdown.fence                                  │
                 │   key=learn-card → question / knowledge / lesson / code / proof / goal 卡片 │
                 │   key=lean / sokonanoda → 自定义语法高亮                           │
                 │ 右栏 page tab（sokonanoda-exercise）→ 编辑器 + 运行 + 真内核结果   │
                 └───────────────────────────────────────────────────────────────────┘
```

- **快路径不换模型、不新增 provider**：同一 provider/model，前缀 cache 不受影响；
  命中时无需模型调用。**做题回合**（出题/判分/换题/跳过/回看/代码题）失败或
  空回复（默认不限时；只有显式配置正数上限才可能超时）⇒ 回「这道题没判上，题目以引擎为准」并**重发引擎当前题**，**绝不**交给慢
  模型（否则模型会自己编一张同号不同面的题卡 ⇒ 判分错位/换题，#284）；只读回合
  （进度/讲解）仍回落 `next()`。
- **卡片是纯展示**：不注册工具、不加 tool call / tool result；交互仍然是在输入框打字。
  底层字符流（assistant 文本）就是卡片数据的来源，历史重放、fork、复制都按文本走。
- **数据不进仓库**：配置、做题进度、决策历史全部在用户目录（见下）。

## 数学图 skill

插件包内附一份 **`sokonanoda-figure`** 作图规范（TikZ + 中文/数学字体搭配、
对比度 token、grid、标签/箭头避让、PDF 文字框 lint）：

```text
dsh/plugins/sokonanoda-dsh/skills/sokonanoda-figure/SKILL.md
```

DSH 的发现入口是对应的
`.agents/skills/sokonanoda-figure/SKILL.md`（指向仓库根下的 canonical 入口）。
作图前先读它，不要手摆 HTML/SVG 坐标冒充数学图。

## 只读源码预览（行号 / 高亮 / 跳行 + 光标 + goal 面板）

右侧辅助侧栏打开 `.sokonanoda` 文件时，插件注册自己的文件预览（不是纯文本回退），
行为对齐普通代码语言的 `CodeBody`：

- **绝对行号 gutter**：行号按 owner 分页的 `page.offset + index` 计算，不是把当前切片
  从 1 重排；懒加载追加页后行号继续增长、滚回顶部也不重置。gutter 宽度按当前最大
  绝对行号算（三位数不会挤断）。
- **Lean 高亮**：复用插件的 `highlightLean`，逐行着色，不改动源文本。
- **点「出处」跳到真实行**：行元素挂 `data-textpreview-line`（原生 owner 的
  `scrollToLine`/`markLine` 直接命中），并保留 `data-source-line` 给光标面板；
  目标行滚动到可见位置并闪一下。目标行所在页尚未加载时，由 owner 先加载下一页，
  到页后再定位。
- **懒加载**：按 owner 的 `text-pages` 分页读取，不把整份 `content.text` 重新
  `split('\n')`；滚动到底自动加载下一页，面板在文件未读完时提示「滚动到底部加载更多」。
- **空文件 / 加载中 / 读失败**：加载中与读失败由文档预览 owner 显示；0 行文件由
  本预览显示「空文件（0 行）」，不伪造第 1 行。
- **复制**：对齐原生代码预览，复制已加载的源码（与懒加载范围一致），成功显示
  「已复制」，失败显示「复制失败」。
- **↑/↓ 移动光标行**（`Ctrl`/`Cmd`/`Alt`/`Shift` 组合键照旧交给浏览器），点击任意行也能定位；
  当前行有背景高亮，预览获得焦点后才响应方向键，不会抢输入框。
- 下方面板实时显示**声明名 / kind / 状态 / `步骤 step/total` / 假设 / `⊢ goal`**；goal 与假设
  使用内核 `query state` 的 `goal_runs`/`ty_runs` 上色，**不重新分词**。没有活动行时只显示操作提示。
- 面板区分 **`光标不在任何声明内`**、**源码有错误（前 3 条诊断）**、**编译/查询失败（显式设了 `stateTimeoutMs` 才可能超时）**、
  **后端不可用** 和 **已无目标（证明完成）**；切换行时保留上一条 goal 并标「更新中…」。
- **只读**：没有编辑、保存、`didChange`；不写文件、不写仓库。Host 路由
  `GET /sokonanoda-state` 只接受**本机 owner**，路径必须落在当前会话工作区或仓库内
  （拒绝 `..`、绝对路径逃逸与符号链接逃逸），并用参数数组调用
  `scripts/soko query state`（不拼 shell、默认不限时；显式 `stateTimeoutMs` 正数时才限时并杀整个子进程组）。
- 客户端请求去抖 120 ms、单飞（新行会 abort 旧请求），并用序号丢弃过期回答；
  内核每次热态约 0.12 s，命中编译缓存。

> 预览的文件内容仍由 DSH 文档预览按页提供；光标行只在已加载的行内移动。文件超过一页时，
> 滚动到底部会加载下一页（面板会给提示）。

## 课堂笔记（左栏入口 → 主区全页复习账本）

聊天里看过的**知识卡**、做过的**题**、卡片自带的**图解**会自动沉淀成「课堂笔记」；
闲聊不进笔记。默认入口是左栏 `sidebar.panellist` 的「课堂笔记」+ 主区 `main` 面板
（iframe 指向 `/sokonanoda-notes-view?layout=full`）；**不恢复右栏 tab**（#160 拍板）。
完整数据模型、匹配规则与信任边界见 `dsh/plugins/sokonanoda-dsh/class-notes-design.md`。

- 知识卡来自快路径的 `learn_card(kind=knowledge)`，按卡 id upsert；同一张卡重复看
  只刷新，不重复建笔记。
- 题目来自 `quiz/*.json` 的 `history`：**最新一次作答**是题目状态，**任意一次答错**
  留在「易错」——先错后对的题显示 ✓，同时仍出现在「易错」。
- 归属是**标签启发式**（与 `engine.py explain_for` 同规则：≥2 个共享标签，或至少
  1 个非通用标签）；匹配不到的题跳过，不硬塞。
- **入口（#160）**：左栏「课堂笔记」`sidebar.panellist`（`id/order/label`）+ 主区
  `main` 槽面板（key 同名）；点左栏项由宿主 sidebar service 调 `layout.selectPanel`，
  本插件不注入 `layout`。body 是 same-origin iframe，每秒轮询账本 `updatedAt`；
  变化时保留滚动位置重载。右栏 page tab `sokonanoda-notes` 与自动打开逻辑**保留在
  代码里但默认不注册**（#256 P1 起；#268 后不注册任何右侧栏 tab）。
- **结构化导航（方案 A，#159）**：页内 sticky 导航条 = 章节 chips（带知识点计数）+
  搜索 + `只看有错题` / `今天更新` + `目录` 抽屉（章 → 笔记两级锚点）+ `显示 N / M`；
  正文按章分组、章头 `N 个知识点 · M 题 · K 错` 可折叠；Markdown 导出先给 `## 目录`。
  设计见 `class-notes-design.md` §6.1。
- **#160 下一轮（2026-12-16）**：`?layout=full` 为「左目录 sticky + 右正文」全页两栏
  （<880px 单列 + 目录抽屉），筛选/视图写进 URL（刷新保持）；页头 `笔记 | 复习 N`
  tab，复习队列按「未消错题 → ≥3 天没见」推导（不落盘、今天接触过不排、最多 12 条）；
  搜索只匹配笔记自身文本、命中 `<mark>` 高亮、`命中 N 条`、空结果给最近建议；每条
  「复制」Markdown，`导出当前` 跟随筛选（`download=1` 只加 attachment），`导出全部`
  恒全量；`打印` + `@media print` 隐藏 chrome；缺图/加载失败有占位；每条笔记标
  「最近接触」；`j/k`、`/`、`Esc` 键盘操作；启动时 `notesHealthWarnings()` 只读
  体检并 `console.warn`。设计见 `class-notes-design.md` §6.2，Before/After 证据见
  `reports/2026-12-16-class-notes-next/`。
- 只读路由（都只接受本机 owner）：
  - `GET /sokonanoda-notes`：JSON 账本；`?meta=1` 只回 `{updatedAt,count}`；
  - `GET /sokonanoda-notes-view`：自包含 HTML（`?layout=full` 全页两栏）；
  - `GET /sokonanoda-notes.md`：Markdown 导出；可带 `chapter=` / `q=` / `mistake=1` /
    `today=1` 筛选（与页面判据 `filterNotesForExport` 一致），`download=1` 追加
    `Content-Disposition: attachment`；不带筛选时输出与旧版逐字节一致；
  - `GET /sokonanoda-notes-asset?path=<name>.png`：图解，**只服务白名单文件**
    （`lib/class-notes-figures.mjs`），`..` / 其它后缀 / 白名单外一律拒绝。
- **远程页面**（隧道 / LAN）的页面地址不是本机环回时，iframe 走 `/remote` 通道，
  页内 meta 轮询与图解使用文档相对路径，不会落到隧道根路径被挡成 401；本机
  `127.0.0.1` / `localhost` 仍用原来的根绝对路径。
- 数据在 `$DSH_HOME/state/sokonanoda-dsh/notes/<course>.json`；图解源文件在
  `docs/figures/`（TikZ 源码 + 220 dpi PNG，生成命令见该目录 README）。
- **归属与消费者（#269 复核）**：课堂笔记的**唯一实现就在本仓**——账本
  `lib/class-notes.mjs`、视图 `lib/class-notes-view.mjs`、白名单图解
  `lib/class-notes-figures.mjs`，以及上面四条只读路由；`sokonanoda-app/plugin-frontend`
  只维护「闯关」面板，其 `client.js` 是 2026-12-08 的上游快照（仅作参考），**不维护
  课堂笔记** ⇒ 没有第二份实现、无需去重。右栏 page tab 仍默认不注册；#160 起本仓的
  消费者就是左栏「课堂笔记」入口 + 主区面板，外部消费方（如 app）仍可直接读
  `GET /sokonanoda-notes` / `GET /sokonanoda-notes-view`。

## 右侧栏面板（已移除，#268）

右侧栏的「闯关」面板已从本插件**移除**（2026-12-10，#268）：不再注册 path tab，
删掉 `GET /sokonanoda-path-data` / `GET /sokonanoda-path-view` 两条路由、`lib/path-*`
页面与对应测试，也删掉 `pathCourse` 配置。面板方向（多邻国式闯关）**移交
`sokonanoda-app` 维护**，不在本仓库继续；不要再恢复 path 路由或 tab —— 需要面板请去
app 仓库。

保留的部分与面板无关：

- 引擎的顺序出题：quiz service 每次 `next` 都带 `--order-mode sequential`，绕开校准、
  教学卡、primer、探针与代码题插队；配置里写 `"orderMode": "adaptive"` 可回滚。
  题卡会多一行统一路径行：`章 · 单元 · 第 x/y 题`（如 `I.1 · ① 集合与隶属 · 第 7/8 题`；
  #316 起不再叠「第 x/y 关 · 本关 … 题 · 单元 …」）。
- 课堂笔记的账本与只读路由保留（见上一节），**右栏** page tab 仍默认不注册；
  #160 起入口在主区面板 + 左栏「课堂笔记」。
- 课程侧 `path_snapshot.py` 只读快照脚本与其测试保留，供 app 侧复用。

## 证明题轨道（引擎第 4 条轨，显式卡片动作）

证明题与选择题/知识卡/代码题并列，由课程引擎调度、由快速路径发卡、由**同一份引擎 state**
记进度（`#299`）：说「证明题」出一张 **proof 卡**（题面 + 当前目标 + 卡片内步骤输入框）；
在卡片里写下这一步（「先 intro 拆开目标」「用 exact 把假设交出去」）后点【提交】，
host 侧辅助模型把它翻成一条 tactic、**真内核判卷**，回 **goal 卡**（阶段、已接受步骤、
剩余目标、课程提示、诊断；`#324` 起过程卡也保留题面——出处 / 干净标题 / 定理声明，
与 proof 卡同源，旧消息里的旧 goal 卡缺字段照旧渲染）。「提示 / 换题 / 反馈」是卡片按钮，闭合/跳过卡最前再加
【继续做题】（发纯文本 `继续做题`，quiz 快路径回选择题；`#355`：当前 `issued_qid` 未作答时只恢复它、不推进、
不记 `skipped`、不碰在飞证明；证明在飞时也不 `advance`）；已落 tactic 显示时规范缩进
（旧「撤销一步 / 回到第 N 步」tag 仍兼容，卡面不再出按钮）。点击按钮即发送并立刻清空输入框
（不闪协议原文）、按钮进入 sending 态与「已发送」提示、卡片输入框 Enter 提交 / Shift+Enter 换行、
按钮/输入框/卡片带过渡微动效。**流式渲染**：fence JSON 完整即出真卡，残缺时容错解析已到字段
渲染只读预览卡（顶部流式进度条），还看不出内容时渲染骨架卡，不再回退源码块等整条消息结束。
**所有按钮点一下自动发送**
（同一条 composer 路径）：【提交】发协议 tag `> <id> · 提交这一步 @s=<stage>#<hash>` + 输入框内容（tag 仍是
`提交这一步`；#364 起首行带卡片状态，旧标签无后缀仍兼容）；【反馈】点一下直接发送
`反馈证明卡 bug（<id>，阶段 N，@s=N#hash）：` + 最小现场摘要
`[最近输入：…；最后一步：…；结果：<status>；diag：N]` 给主模型（#355 P2：只含元数据，不含题面/诊断正文；
#364：stage 0 不带「阶段 0」只带 `@s=`、`最近输入` 上限 60→200 字；不判分、不推进；有补充再追一句）；
**聊天输入框里的自由文字永远交给老师模型**，不会被当成证明步骤（#357：短口令白名单除外——
`继续做题/下一题/换一题/退出证明/回到证明/提示/下一步/检查/为什么错/撤销/回到第 N 步/撤销闭合/重来/确认`
等由状态感知路由处理；自由提问与 `给点思路` 这类开放式 explain 仍交主模型）。

- **多 tactic 批量执行 + 跨目标待执行计划（#366）**：一句里给出多步计划（如「先 intro h，然后证明 Or.inr；右半部分是一个 And，用 And.intro 拆开；univ 用 True.intro；最后用 h 收尾」）⇒ 翻译器一次返回 `steps`，服务端一次校验、一次落盘追加整批（一个批次、一个历史节点；`appendedSteps`/`batchStart`/`steps` 审计）；`撤销一步` 整批退回（不是只退最后一步），显式 `回到第 N 步` 仍精确。**计划属于后面的目标**（当前目标 1/2 时先写目标 2/2 的 `Or.inr` 步骤）⇒ 不写盘、不调翻译器，作为**待执行计划**排队（state `proof_pending_plan`；卡上出「待执行计划（目标 2/2）」块 + 当前目标已验证建议；`提示`/`下一步` 给当前目标建议且不会清掉计划）；当前目标收口、目标 2/2 成为当前目标时**在同一次提交里自动执行**计划（一次追加整批并闭合）；自动执行整批失败（一步未落）保留计划（卡片 `ready=true`），可点【执行计划】重试或【取消计划】丢弃；部分失败（已落前缀）则计划取消、原计划放回输入框草稿；纯文本 `执行计划`/`取消计划` 同义。**部分失败**：第 k>0 步错 ⇒ 先落已验证前缀（如 4 步）、报失败步与诊断、保留原句草稿，`为什么错` 解释失败步。同句尾巴的「这个能改吗」「一次能走多步吗」被单独回答（纯问句只读、不写盘、0 翻译），不进翻译；字面 `apply Or.inr` 打在非析取/非当前目标上 ⇒ 目标形状解释（不写盘、0 翻译，草稿保留）。旧卡多步提交仍按 #364 先 rebase 到卡片 stage 再整批应用。契约见 `docs/proof-track.md` §10.15。
- 整个回合**不产生 tool call、不写工作区**，聊天里不会出现「已编辑 N 个文件」；
  与 quiz 快路径同一形状（`llm/stream` 里 yield 一张 learn-card 围栏）。
- 状态在**引擎 state**（`issued_proof` / `proof_body` / `proof_done` / `proof_stage` /
  `proof_skipped`；`quiz/<key>.json`），没有第二套会话/阶段目录；引擎命令见
  `courses/set-theory/knowledge/README.md` 与插件 docs 子目录的 `proof-track.md`。
- 只追加：翻译器只能追加一步；空 step / 候选与原证明体相同 ⇒ **不落账、不涨阶段**；
  内核 diagnostics ⇒ rejected 卡且证明体保持不变（不会静默改文件）。判卷只用系统临时目录。
- **显式 tactic 字面快通道（#353）**：输入是无中文、以子集 tactic 关键字（或 `·`）开头的
  明确 tactic 时，先原样交内核（0 次翻译）：过 ⇒ 直接落账/闭合（`exact hwc' a` 之类不再
  等翻译器）；**内核类型错也不换策略**（rejected 且 draft 回填）；只有解析级失败才回落翻译器。
- **输入归一化与裸 tactic 诊断（#355 P1-B）**：进字面/预检/翻译前把 iPhone 弯引号 `‘’`→`'`、
  `“”`→`"`（`normalizeProofInput`；翻译器回传的 `step` 也归一化；记 `proof-normalize … curly=N`
  / `source=translator` 日志）；`exact hwc’ a` 归一化成 `exact hwc' a` 后正常闭合。裸
  `exact`/`apply`/`cases`（整行只有关键字，可带 `·` 或行尾注释）由 `precheckStep` 给可读
  `tactic-missing-arg`（含示例，如 `` `exact` 后面需要一个项；例如 `exact hwc' a` ``），不再送内核
  报「洞不在可填写的位置」；预检行号映射成文件行号。
- **自然语言闭合透明化（#355 P1-C）**：翻译收尾闭合的 note 改为「证明闭合！已按你的话「…」
  追加：`<lastStep>`（由你的话翻译而来）。`<translator note>` 点【继续做题】…」并保留 translator
  note（指令/步/note 封顶，空 note 不留空句）；字面 tactic 闭合保持原固定 note。闭合卡最后一条
  tactic 行带 `data-tactic-latest="1"` / `.dslc-tactic-row-latest` 高亮；open 接受卡带 `lastInput`
  （反馈摘要的「最近输入」）。
- **聪明一档（#357 · A 状态感知意图路由 / C 目标导向助教 / B 自然语言步骤可靠性）**：
  - **A**：`lib/proof-intent.mjs` 一份纯函数（`factsOfState` + 封闭短口令白名单 `classifyIntent`）供
    Host `decideFast` 与 service `classifyFast` 共用；`continue`（待答题优先→在飞证明→下一题）、
    `next-choice`（在飞无待答时出选择题、`--no-proof` 保留证明）、`force-next-choice`（跳待答题、保留证明）、
    `exit-proof`、`resume-proof`（`回到证明`）、`proof-hint`（短提示命令；开放式 explain 仍交主模型）、
    `consult`（`下一步/检查/为什么错` 只读）、`rewind`/`reopen`（`撤销/回到第 N 步` 按 live/closed 归位）、
    `reset`（`重来/重做这题` → confirm 卡）、`confirm`（`确认/用这个` 用 pending 建议字面步提交）分别归位；
    `换题` 修复：live 先 `skipped` 再发下一道未做证明题，已闭证明不被改成 skipped/重开；引擎 `last_card`
    支撑「最近卡是不是证明卡」；`decisions.jsonl` fast 行带顶层 `intent`。新 tag：`下一步` / `检查` /
    `为什么错` / `撤销闭合` / `回到证明`（旧 tag 兼容）。
  - **C**：`lib/proof-advisor.mjs` 只看当前 goal+binders 生成 ≤24 个候选（Π 假设应用 `exact hwc' a`、
    直接假设、合取投影、`intro/constructor/rfl`、箭头 `apply`），**一次批量**真内核验证（`decl.checked`
    →闭合；块内零诊断→有效未闭；诊断→丢弃），`proof-flow` 60s LRU；`下一步` 给已验证 1 步（why+闭合标记）、
    `检查/证完了吗？` 只读剩余目标数、`为什么错` 读 `proof_last_reject` 人话解释 + 短诊断 + 建议；`提示`
    保留课程 hints，advisor 一步折叠在 `<details data-hint-suggestion="1">`；建议块【用这一步】/【确认闭合】发
    `> id · 提交这一步\n<step>`（0 翻译）。引擎 `last_proof_close` + `proof-reopen`（默认 `last.stage-1`、
    clamp、只回滚最近一条 solved `mark-proof` history、保留 `issued_qid`）+ 后端桥同步；闭合卡新增
    【撤销闭合】`data-action="proof-reopen"` + `data-reopen="N"`（按钮序 继续做题 → 撤销闭合 → 换题 → 反馈）；
    `重来/重做这题` 带 confirm 卡（`data-action="proof-confirm"` + `data-confirm-tag`）；consult 卡 chip
    `下一步建议/检查结果/为什么错`。
  - **B**：`lib/proof-instruction.mjs`：问句/完成声明/收尾请求/纯评论/单步分类；**问句不写盘不翻译**
    （旧路径会把「证完了吗？」翻成 `exact hwc' a` 误闭合）；**完成声明**有已验证闭合候选 → 0 翻译直接闭合
    （note 写明假设依据 + 【撤销闭合】+ `data-close-origin="claim"`），无候选 → 不写盘 + 说明；纯评论
    （「这个假设很强」）→ note 不猜不写；明确收尾（收尾/证完/闭合/做完/完成）候选点名或唯一闭合 → 0 翻译，
    多候选交翻译器在候选中选。翻译器 prompt 带「已验证候选 + 指令类型」；拒绝路径写 `proof_last_reject`
    + 诊断教练建议（过滤刚被拒同一步/旧步）+ note 提示【确认闭合/用这一步】；接受即清；显式 tactic 仍不
    自动改写。归一化 `normalizeProofTactic`：弯引号 + 固定全角 ASCII 标点/全角空格 + 零宽字符（不动数学
    符号），只用于字面 tactic 与翻译器 step。完整契约见插件 `docs/` 子目录的 `proof-smart.md` / `proof-track.md §10.12`。
- **旧步诊断短路（#353）**：闭合时才暴露的旧步骤诊断（全部可归属且落在旧 body 的步骤里）
  ⇒ 返回 `stale` 卡（`第 K 步 · 第 L 行`、`回到第 N 步` 主按钮、`rewind=K-1`），**不重试、
  不再调翻译器、不改 state**；`回到第 N 步` 发原有 `> <id> · 回到第 N 步` tag（0 显示
  「回到最初」）。新步诊断/line 0 仍走正常修复。
- **快路径自查与翻译（#310 / #353）**：翻译器 prompt 只给 16 条 tactic 白名单 + Lean-only
  黑名单；**等式重写只走 `@Eq.subst`/`rel_subst_right`（禁 cases/match 等式）**、`rfl` 只作
  tactic 行、`unfold … at` 对 `intro`/`have` 假设都可用、`@` 只用于带隐式 binder 的常量；
  `precheckStep` 在交内核前拦 `h.elim`/`simp`/`rw`、未获许可的 `sorry`（`subset-sorry`）、
  等式 `cases`/`match`（`eq-cases`）、非假设被消去项（`cases-non-hyp`）、`rfl` 当项
  （`rfl-term`）、`@` 局部假设（`at-local`）、单步指令整段抢答（`over-answer`）。被拒时把
  「上一轮 step + 诊断」喂回翻译器**自动重写最多 2 次（`MAX_REPAIRS=2`）**，总预算默认 90s
  （`SOKO_PROOF_REPAIR_BUDGET_MS` 可调）；同 candidate/同一步不重试；`proof-repair` 只在真的
  还会再试时打；仍不过才 rejected（note 说明已自动修 N 次）。翻译请求降档
  `reasoningEffort:'low'`、默认不限时、失败/空回复同 prompt 重试一次（空翻译外层可再 nudge
  一次）。**只做指定这一步、绝不抢答**：说「用 Or.elim 分类讨论 h」只输出分解行
  `apply Or.elim h`，分支由学习者自己写；只有明说「把两支都证完 / 收尾 / 做完」才写完整块；
  多子句只做了一步时 note 补「其余请下一步继续」。课程提示只喂翻译器当策略参考，不发给用户。
- **失败不落模型（#353）**：证明回合的传输失败 / 空回复 / 服务没起来 / 服务明确报错 ⇒ Host
  直接流 `status:'error'` 的 goal 错误卡（`proof-transport-error`、`耗时 N ms`、`已尝试 N 次`、
  可重试 note），**绝不 `next()` 交给模型**；用户主动停止 ⇒ 静默返回。
- **证明卡诊断展示（#353）**：诊断带 `step` 时显示 `第 K 步 · 第 L 行`（`data-diag-code/step/
  line/stale`）；message 含 `\n出路` 或 >260 字、长 kernel hint >120 字 ⇒ 折进
  `<details class="dslc-diag-details">`（摘要 `查看详情 / 出路`）；stale 主按钮 `回到第 N 步`
  （N=0 显示 `回到最初`），`提交` 次要、输入框空；error 卡带耗时/尝试次数元数据。
  `/sokonanoda-client-report` 上报 `/sokonanoda-client-report?stage=proof-card&kind=goal&problem=
  <enc>&status=<st>&cardstage=<n>&diags=<n>&stale=<0|1>`（去重、不含正文）与
  `stage=proof-rewind&from=stale&to=<n>`。
- 穿插：默认的 sequential（闯关）与 adaptive 模式都会在「已答选择题够 N 道 + KP 覆盖够」
  时插一道证明题收口（`params.json` 的 `proof.minChoicePerKp=3` / `proof.exerciseEvery=8`，
  `exerciseEvery=0` 关闭）；显式「证明题」入口不依赖穿插。
- **转证明现场脚本化（#361；取代 #314 题库对应 / 同章替代）**：选择题卡的【转证明】按钮（#315 起在头一行右端；#351 起与
  【给点提示】并排成动作组 `[给点提示] [转证明]`，两枚同款 pill、与题号 chip 同高 22px、
  同一中心线、两端对齐；见「行为边界」）与手打 `> <题号>` + 换行 + `转证明`（/`转证明题`/
  `转证明一下`/`转成证明`/`转成证明题` 等短口令；长句/问句/无题号裸 `转证明` 仍交模型）都走
  同一个 `proof-switch` → `proof-next --from <qid>` → **现场脚本 `proof-from-choice`**：从该题
  `source` 的课程单元行/同块定理现场派生对应定理（`I.11.symdiff-4` → `symmDiff_univ`；
  `I.11.symdiff-sdiff-1` 多 source → `sdiff_eq_inter_compl`），不做题库匹配、不跨章回退、
  不发无关 I.1；卡前 3 行说明原题 qid+题干+正确选项+读法+现场转出的定理/形式陈述；派生题
  id `from-choice/<qid>/<定理名>` 挂 `state.derived_proofs`（不进全局题库），`--id`/`proof-save`/
  `proof-hint`（首条「现场转出」）/`mark-proof`/`proof-reopen` 都认；在飞别的证明被切到派生题
  （`replaced`），同题 resume 保 body；`issued_qid`/`issued_code` 始终不动。派生不出
  （如 `I.1.ext-2` 无 source 定理）⇒ 纯文本 `no-proof` 说明（`no-theorem`/`no-equation`/
  `statement-mismatch`/`unknown-question`），不发卡、不改状态、保留在飞证明与当前题。
  自动穿插同样不再跨章落最简单池：同章（优先锚点同单元）ready 候选 → 最近/当前选择题现场
  派生（unit46 收口 `I.11.symdiff-sdiff-1` → `sdiff_eq_inter_compl`）→ 跳过穿插继续选择题。
  证明卡输入框里的疑问句/元问题（「题目不是这个吗？…」「这题是…」「你是不是发错了」）走只读
  `consult(kind:'meta')`：给原题 qid+题干+正确选项+当前证明定理 +「没有改证明体」，不写盘、
  0 翻译、不跑 advisor 候选、不 proof-try；一般问句（为什么/怎么/证完了吗）保留原 consult
  解释并前置同一段原题对照。
  设计/契约见插件 docs 子目录的 `proof-track.md` §8 / §10.13。
- **证明卡动作带 state/stage（#364）**：每张 proof/goal 卡的动作 tag 首行带自己的状态指纹
  `@s=<stage>#<hash>`（`hash = FNV-1a 32-bit over [proofId, stage, tactics]`，`client.js` 与
  `lib/proof-state.mjs` 各一份、向量钉死：`s=0#ac0701ed` / `s=2#220b1831` / `s=4#3b438605`）。
  `resolveCardState` 判 `current / old / future / stale`（closed/skipped/legacy 各归位）：
  **旧卡**（stage S < 当前 C）提交 = 先 `proof-rewind --stage S --keep-future` 回到 S 再应用
  （→ S+1，不是 C+1），被跳过的 S+1…C 存进 `state.proof_future` 作为**可恢复后续分支**，note 写明
  `已回到第 S 步（旧卡）继续；原第 S+1–C 步（共 C−S 步）已保留为可恢复的后续分支（第 C 步）。`
  （直接闭合/无法保留 ⇒ `已回退（未保留）`）；旧卡 `撤销一步`/`回到第 N 步` 按卡片基准计算、
  提示/下一步/检查/为什么错 按卡片基准只读（不写 pending）；**未来卡**（S > C，保留分支）提交/
  回退/reopen **不写盘**，回当前卡 + 说明 + `future` ⇒ 客户端出【恢复第 N 步】
  （`data-action="proof-restore-future"`，发 `恢复后续 @s=<本卡 stage>#<hash>` → 引擎
  `proof-restore-future` 与当前分支**互换**、可再切回；换题/跳过仍按保留分支记录并跳过当前证明，
  `proof_future` 随 `mark-proof` 清空）；**stale**（hash 不再匹配：`rewritten` /
  `future-unsaved` / `closed` / `skipped` / `other-proof` / `none`）不写盘；**legacy**（手打/旧标签
  无后缀）仍按当前 stage + 卡片独立提示行 `stateNotice`：legacy-current 为
  `未带卡片 state，已按当前第 C 步处理；从旧卡操作请点卡片上的按钮。`；若解析模式不是 current
  （stale `other-proof`/`closed`/`skipped`）则用中性提示 `未带卡片 state；这张旧标签没有指定旧卡状态，服务端按当前证明状态处理（不能回到旧卡）；从旧卡操作请点卡片上的按钮。`；
  legacy `回到证明` 指向旧题而当前在飞另一道证明时，只读回**当前在飞那道**的卡（note 前缀
  `这张卡属于另一道证明（<old>）；已回到当前证明（第 C 步）。`；当前无在飞而已闭合另一道证明 ⇒ 回当前闭合卡 + 同类前缀）。
  旧卡/已闭卡不会改动别题在飞证明（别题旧卡 stale 不切题；闭合旧卡【撤销闭合】在另一题在飞时拒绝）。
  Host 闸门：任何带 `@s=` 的证明动作 tag 都交给 proof-flow（即使当前没有在飞/已闭证明）⇒ stale/skipped/别题
  旧卡得到说明卡、**不落主模型**；无后缀旧标签仍走旧 live/closed 闸门。同 stage 不同内容的保留分支也显示
  【恢复第 N 步】（N 与当前阶段相同；恢复=互换、可切回；同 stage 旧卡按 hash 解析为 stale `rewritten`）。
  旧卡 `回到第 0 步`/stage-1 旧卡 `撤销一步` 返回 `goal` stage 0 **`open`** 卡（tactics `[]` + 初始 goals + `future`，chip `还差 N 个目标`，token `s=0#hash(pid,0,[])`），
  在它上面提交 = stage-0 旧卡提交 → stage 1。旧卡提交 `preserved` 在 `stepFlow` 之后按实际 `proof_future` 重算：`C=S+1` 且提交与旧分支相同的一步 ⇒ 引擎判 sameBody 清掉 future，note `已回退（未保留）`、无 `future`；步骤不同 ⇒ 保留为同 stage 不同内容分支（`已保留…（第 5 步）`、`future {stage:5,baseStage:4}`）。
  **无操作/失败路径一律 200 + 当前卡 + 友好 note（不写盘、不 502、不泄漏内部命令/路径）**：`恢复后续` 无保留分支
  ⇒ `恢复后续没有执行（没有可恢复的保留分支（可能已被新的操作覆盖））；当前状态未改动。`（`reason:'restore-failed'`）；
  旧卡/未来卡/当前卡无闭合记录的 `撤销闭合` ⇒ 当前卡 + `…没有可撤销的闭合记录；当前状态未改动。`（当前卡/旧 closed 卡 token 重新命中 `current` 时回 stage C `open` 卡 + token `s=C#…`，下一步仍在 C 继续；此前会 502 或返回脱离的 stage-0 note 卡）；
  `quiz-proxy::runEngine` 对 rc=1 业务失败先读 stdout JSON 再抛 `engine.py 返回失败：<error>`，
  `proof-flow::engineErrorText` 去前缀并把 `Command failed|python3|engine.py|绝对路径` 折成 `引擎暂时没答上，请稍后再试`（截 160 字）。
  卡片状态头显示徽标 `旧卡 · 第 S 步（当前第 C 步）`（`span.dslc-proof-state-badge[data-proof-state-badge]`
  + `data-proof-card-state="old"|"future"`；当前卡不显示），来自匿名只读路由
  `GET /sokonanoda-proof-current`（只返回 `{ok,kind,proofId,stage,closed,skipped,future,updatedAt}`，
  **不含 body 正文**；客户端仅真实浏览器挂卡时 2.5s 轮询、共享缓存/计时器）。引擎新增 state 字段
  `proof_future`、`proof-rewind --keep-future`、`proof-restore-future --state [--proof]`、
  `state.proofFuture` 视图与 `learn/` 后端桥；失效清理：回退到 base 之下/收口/换题/reopen 都清 future。
  审计：`quiz_meta` 带 `cardState/cardStage/stateToken/currentStage/rewoundFrom`（legacy 无 token ⇒
  `cardState:'legacy'` + `currentStage`；纯文本 intent 命令不记；`恢复后续` 另带
  `source:'restore-future', restored:true, fromStage, futureStage?`，**不设 `rewoundFrom`**——它只用于旧卡
  rebase/回退），Host `decisions.jsonl` fast 行 `proof` + 顶层 `cardStage/stateToken/currentStage`，
  日志另落 `proof-card-state id=… action=… cardState=… cardStage=… currentStage=… stateToken=… rewoundFrom=… reason=…`
  （legacy 标签记 `cardState=legacy` + `reason=legacy`；stale 旧标签记 `cardState=legacy` + `reason=other-proof|closed|skipped|none`；
  纯文本 intent 命令记 `cardState=command`）。Host fast 行**顶层 `currentStage` 对所有 `proof-*` 回合都记**（含 legacy/纯文本 intent；`cardStage`/`stateToken` 仅带 token 时）；
  徽标按阶段顺序：当前为 skipped（stage 0）时 live 型 stage-0 卡/别题卡仍显示 `旧卡 · 第 0 步（当前第 0 步）`（纯提示，动作以回复说明为准）。
  与 #363（多 tactic 批量，尚未合入）兼容：旧卡提交先 rebase 到 S 再交给 `stepFlow(fast)`，将来一次追加 k 步时结果 = S+k、`rewoundFrom` 仍为动作前 C、future 仍为原 S+1…C（闭合则清空）；`撤销/提示/反馈` 已按卡基准。
  契约/判据/边界见插件 docs 子目录的 `proof-track.md` §10.14；真机证据 `reports/2026-12-28-proof-card-state/`。
- 题库读仓库内的 `courses/set-theory/knowledge/data/proof-exercises.json`（**221 道**派生题：
  `#289` 519 道经 `#316` 的 `proof_form_worthy` 证明含量筛选——保留有分支/构造/经典步骤或
  声明逻辑结构足够的题，排除一步机械题与纯展开/纯重写；`selection` 字段记录规则，选型表
  见本插件 `proof-track.md` §2.2；`solution` 永不下发）；课程 hint 由引擎按题号从题目集
  数据集懒加载，无 hint 回退 gloss。
- 设计/契约档：插件 docs 子目录的 `proof-track.md`（数据/引擎/交互/卡片/不变量与判据）。
- 判据：`node test/proof.test.mjs`（分类只认显式动作 / 自由文字与 tool 续轮交回模型 /
  真内核链路：发题 → 追加一步 → 空 step 不涨阶段 → diagnostics 不落账 → 闭合写 history →
  提示/旧 tag 回退/跳过；预检 + 诊断驱动自查重写 / 降档 low / 超时重试 / `Or.elim` 分解只留 2 个目标；
  bullet 步骤后 goal state 恢复 + 单 bullet 展平后 `apply And.right h c` 不掉出作用域；
  闭合后 `继续做题` 回选择题；tactic 缩进规范化；#355：证明在飞+待答 qid 时 `继续做题` 回该题卡
  且 `issued_qid`/`skipped`/`issued_proof`/`proof_body` 不变、闭合后仍回该题、无待答题时恢复证明、
  `换一题` 仍推进（`test/proof-next.test.mjs`）；弯引号归一化闭合、裸 `exact` 可读诊断、
  自然语言闭合卡 note 含最后一步+translator note、`lastInput`（`test/proof.test.mjs`）；
  #361 转证明现场脚本化：手打「`> 题号` + 换行 + 转证明/转证明题/转成证明 等」与按钮
  `> qid · 转证明题` 逐字一致 → `symmDiff_univ`（原题 qid+题干+正确选项+读法+定理/模板含
  `def symmDiff` 不含练习定理）；`I.11.symdiff-3`→`symmDiff_self`、多 source
  `I.11.symdiff-sdiff-1`→`sdiff_eq_inter_compl`；在飞切换 `replaced`/派生题 resume 保 body/
  卡面仍带原题；`I.1.ext-2` ⇒ `no-proof` 纯文本保留状态；unknown qid；派生卡 `apply Set.ext`
  被接受（stage 1 逐点目标）+ 元问题只读说明（原题/定理、`proof_body`/`proof_last_reject`/
  history 不动、0 翻译、advisor 0 候选）+ 一般「为什么」带原题对照；
  反馈前缀交主模型 / 判卷不写工作区；#324 过程卡保留题面：open/note/rejected/closed/hint/skip/resume
  goal 卡的 `source/title/statement` 与 proof 卡相等，skip 只读查题面不切走在飞证明、不丢 `proof_body`；
  #364 新增 `test/proof-state.test.mjs`（8）、`test/proof-card-state.test.mjs`（9，真服务+真引擎+真内核：
  旧卡提交/回退/提示只读/未来卡不写+恢复互换/stale/legacy/别题/闭合换题/旧卡换题）、`host.test.mjs` +2
  （`/sokonanoda-proof-current` 只给 id/阶段无正文；旧卡提交 decisions 审计字段）、`test/run.mjs` 增两项）
  与 `node test/client.smoke.cjs` 的 proof/goal 控件断言
  （含所有按钮点一下自动发送（【反馈】直接发 `反馈证明卡 bug（…）：` + 现场摘要
  （最近输入/最后一步/结果/diag，均按各夹具算出；rejected 草稿与 diag 计数；不含题面/诊断正文），
  proof/goal/closed/skipped 阶段段；闭合卡仅最后一条 tactic 行 `data-tactic-latest="1"`、open 卡无）、
  【提交】按钮文本严格「提交」且协议 tag 仍是 `提交这一步`、闭合/跳过卡的【继续做题】、无撤销/回退按钮、
  tactic 缩进规范化、过程卡保留题目与旧卡缺字段照旧渲染；#364：每个按钮 tag 带 `@s=…`（提交首行）、
  反馈带 token/200 字摘要、徽标 old/future 位置+文案、【恢复第 N 步】渲染/发送/顺序、`stateNotice` 独立行、
  轮询（smoke 不 fetch / 假 `window.fetch` 共享 2.5s 计时器+缓存+清理）、CSS/词典）与选择题卡【转证明】、
  以及 #315/#351 头两行 / 无徽标 /「给点提示」断言（题号 chip 与右端动作组
  `[给点提示][转证明]` 同高 22px、两端对齐；两枚按钮共用 `.dslc-to-proof` 与同一 style
  对象；全卡种 0 个 `⚡ 快思考` 徽标；卡头「给点提示」发送 `给点提示`，选项下无旧虚线行）。
- 闭环层：`node test/e2e-live.mjs`（`npm run test:e2e`，需宿主在跑）把自然语言步骤送进真宿主
  → 真翻译 → 真内核 → 卡片；默认场景钉死 `open(1) → open(1) → open(2)`（只分解不抢答）。
  设计/边界见插件 docs 子目录的 `proof-track.md` §7。

## 数据目录（唯一位置）

```
$DSH_HOME/state/sokonanoda-dsh/       # 默认 ~/.dsh；SOKO_DSH_DATA 可覆盖整个目录
├── config.json                       # 可选配置（bundle 行 config 覆盖它）
├── sessions.json                     # /sokonanoda-fast-think on 的会话白名单（默认空）
├── quiz/                             # 课程引擎状态（等价旧 quiz-proxy/state/；#364 `proof_future` 存旧卡回退保留的后续分支）
├── notes/set-theory.json             # 课堂笔记账本（知识点 / 题目 / 易错 / 图解）
├── history/
│   └── decisions.jsonl               # 快/回落/恢复/开关决策 + sokonanoda_fast_think 调用记录
│                                     # 证明：fast 行带 proof:{outcome,stage,attempts}；传输/空回复
│                                     # 失败为 fallback mode=card（带 text/durationMs/attempts）
│                                     # #364：proof 另带 cardState/cardStage/stateToken/currentStage/rewoundFrom，
│                                     # 顶层另带 cardStage/stateToken/currentStage
└── logs/quiz-proxy/                  # 进程内 quiz service 的运行日志
```

**不在仓库里**（`SOKO_DSH_DATA` 或 `~/.dsh/state/sokonanoda-dsh/`）：把 GitHub
仓库交给别人时不会带上你的做题记录。旧位置的记录迁移命令见本文件末尾。

## 隐私边界（仓库会公开分享）

- 用户代码只在系统临时目录里落一份，判完即删；**不进** `history/decisions.jsonl`、
  不进插件日志、不进仓库。
- 做题进度、会话开关、决策历史、**课堂笔记账本**只在
  `$DSH_HOME/state/sokonanoda-dsh/`（`SOKO_DSH_DATA` 可整体搬走）；分享 `git clone`
  不会带上这些记录。笔记路由只接受本机 owner，图片只服务白名单 PNG。
- 插件对课程/数据集**只读**；`compose.py` 的产物也只落临时目录。
- 证明卡状态徽标路由 `GET /sokonanoda-proof-current` 是匿名只读、同源，只返回当前 proof id / 阶段 / 保留分支阶段（`kind/proofId/stage/closed/skipped/future/updatedAt`），**不含证明体正文**；客户端只在真实浏览器且 proof/goal 卡挂载时轮询。
- 公开材料（README / 技能 / 站点）只写路径与命令，不写个人目录、密钥或真实做题记录。

## 行为边界

- 只有**显式开启**的会话才拦截（`/sokonanoda-fast-think on`）：`开始做题 / 练几题 / 出题`
  可以在已开启会话里开始；字母/继续/不懂/跳过 需要同一会话先有 quiz 状态（对话里出现过
  开局口令，**或引擎 state 里还留着已发出的题** `issued_qid` —— #316 的 `quizOpen` 状态闸门，
  Host 每次经 `readIssuedQuestion` 读小 `state` 文件）。普通会话里既没有开局口令、引擎里也没
  已发题时，说「继续」「A」不会被劫持。
- 「继续做题 / 继续练习 / 继续答题 / 接着做题 / 继续做 / 继续练」与「下一题 / 换一题」同义：
  我就要题，跳过教学环节与 primer 卡（`START_RE` / `START_ONLY_RE` / `wantsQuestion` 同步；
  #316）。
- 「下一题 / 继续」在当前 issued 题**还没作答**时重发当前题、不推进（中间看知识卡、
  聊别的、隔多少页都不影响）；想明确跳题用「换一题 / 再来一题 / 换一道」。
- 「上一题 / 回看刚才那题」是**只读回顾**：正确选项绿色高亮 + `why` 解析，
  不计分、不推进、不写 history。
- **卡片首行显示编号**：题卡 = 引擎题号（= `state.issued_qid`，如 `I.9.family-3`），
  知识卡 = 「知识卡 <id>」。编号随 payload 走（`question.code` / `knowledge.id`），
  复习卡与手工 `learn-card` 围栏同样生效；长编号用等宽小字换行、不截断、不撑破卡片。
  **卡片不显示任何徽标**：原右上角 `⚡ 快思考` 标记已移除，是否走快路径看会话开关
  （`/sokonanoda-fast-think on|off|status`）。
- **编号可点**（#297）：点一下题卡左上角编号 = 往输入框插入一行题目 tag `> <题号>`
  （composer 的 quote 座位负责 `> ` 前缀；只插入、不发送）。语义：只发 tag ⇒ 讲讲
  **那道题**（anchor 是 tag 里的题号，不是当前 issued 题；不推进、不写 history）；
  tag + 字母 ⇒ 照常作答；tag + 其它文字 ⇒ 交给模型（tag 只做 anchor，不把那段文字当
  开放题作答）。**#359**：点选项本身也发带题号的作答 `> <题号>\n<字母>`（用户气泡显示
  题号行 + 字母；无 `code` 的老卡/手工卡回退裸字母）；消息里 qid 与当前 `issued_qid`
  不一致（点旧卡 / 排队后才到 / 换题后）⇒ 不判分、不推进、不写 history，回
  `你点的是 <旧题>，但当前已经换到 <新题> 了；这条没有记分。` + 当前题卡（详见下一条）；
  手打裸字母仍按当前题判（兼容）。实现：客户端 `questionCard` 的编号按钮 +
  `LearnCardFence` 的 `onPick` + `lib/quiz-proxy.mjs` 的 `parseQuestionTag` /
  `classifyFast` / `answerFlow` / `cardAnswerByLetterFlow`（`qid` 透传到 `explainReply` /
  `cardExplainFlow` / 判分校验）。
  没有 composer 座位时编号保持纯文本（卡片仍是 display-only，不出现死控件）。
- **点选项作答与判卷反馈（#359）**：点题卡任一选项 ⇒ composer 发 `> <题号>\n<字母>`
  （与打字同一 `setDraft` + `submit` 路径；所点选项标 `data-picked`、其余不可再点，`picked`
  行为不变）；`classifyFast` 对带 tag 的字母返回 `{type:'answer', letter, index, qid}`，
  手打裸字母不带 qid、仍判当前 `issued_qid`（兼容）。服务端在 I3 显式句柄缓存之后校验
  消息 qid：与 `state.issued_qid` 不一致 ⇒ **不判分、不推进、不写 history、不走 #270
  自愈 reset**；回 `你点的是 <点的那题>，但当前已经换到 <当前题> 了；这条没有记分。` +
  `下面是当前题，按它重新作答就行。` + 当前题卡（文本模式为 `📝 当前题` + 当前题文本；
  当前没有在作答的题 ⇒ `你点的是 <点的那题>，但当前已经没有在作答的题了；这条没有记分。`
  + `回「继续做题」取当前题再答。`），响应头 `x-quiz-stale: 1`、`decisions.jsonl` 行带
  `kind=stale … stale=1`。**判卷反馈**首行 `题号：<qid> · 你的选择：<字母>`
  （开放题 `题号：<qid>`），其后 `✅ 对了！…` / `差一点。…`、`正确答案：…`、`解析：…`、
  `出处：…` 不变；**首次答错**只回 `题号：<qid> · 你的选择：<字母>` + `❌ 这个不对，
  再想一次 —— 先看提示，别急着换题：` + `💡 <hint>`（文本模式）/ 同题卡（卡片模式），
  不写 history、不推进；`answer` 卡工具调用（`cardAnswerFromToolFlow`）同样带首行题号。
- **选择题卡头两行（#315/#351）**：`.dslc-question-header`（flex column, gap 2px）包
  `.dslc-question-head`（flex, space-between；左=可点题号 chip
  `button.dslc-code-line.dslc-code-tag`，右=动作组 `.dslc-question-actions` =
  `[给点提示] [转证明]`（两枚 `button.dslc-to-proof`，同款幽灵 pill））+ 第二行
  `p.dslc-path-line`（11.5px / tertiary 字色 / tabular-nums）。题号 chip 与两枚按钮同高
  22px、同一中心线（`inline-flex` / `align-items:center` / `height:22px`
  / `align-self:center`）；题号 chip 为 `padding:0 7px; margin-left:-7px`，文字左缘与
  路径行左缘对齐。**转证明**只在「非回看 · 有 composer 座位 · 未点选字母 · `code`
  非空」时出现；无 composer 座位时题号保持只读 `<p class="dslc-code-line">`、不出现
  动作按钮；回看卡与已点选字母后动作按钮隐藏（空 `code` 时只留「给点提示」）。
- **路径行统一成一层（#316）**：路径行只显示 `<章> · <单元> · 第 <x>/<y> 题`
  （如 `I.1 · ① 集合与隶属 · 第 7/8 题`），不再叠「第 x/y 关 · 本关 … 题 · 单元 …」。
  `formatPathLine(pathInfo)` 与客户端题卡同口径；`questionCardPayload`/`buildLearnQuestionCard`
  的 `payload.path` 仍保留完整对象（`level` 等字段供其它消费者），但题卡渲染只用统一行。
- **卡头「给点提示」（#351，原 #315 的选项末行）**：与「转证明」并排的 `[给点提示]`
  按钮（`button.dslc-to-proof[data-action="hint"]`，共用 `.dslc-to-proof` 与同一
  `S.toProof` style），文案「给点提示」（en `Give me a hint`；旧文案「我不知道」已替换）。
  点击发送 `给点提示`（`setDraft` + `submit`，与作答同一提交路径）→ explain 知识卡
  （不判分、不换题）；无 composer 座位 / 回看卡 / 已点选字母时不出现，空 `code` 时只留
  这一枚。选项列表只有 A–D 四行；旧虚线行与灯泡圆圈（`.dslc-opt-skip` /
  `.dslc-skip-options` / `.dslc-letter-hint` 在选项区）已删，`proofIcon('hint')` 仍留给
  证明卡【提示】。旧词 `我不知道` 仍兼容：`lib/quiz-proxy.mjs` 的 `EXPLAIN_RE` 保留它，并增补
  `给点提示|给个提示|来点提示|给点思路|给些提示|提示一下|提示下`；长句（如
  `给点提示这题怎么做`）仍返回 `null` 交模型；**证明在飞**（`issued_proof` 非空）时，自由文本
  `给点提示` / `不懂` / `讲讲` 也不再抢答成旧选择题知识卡，而是交主模型（证明卡提示仍走
  `> <id> · 提示`；Host 快速路径无条件读在飞证明，`decideFast` 对 `proofIssued && explain`
  返回 `null`）；无在飞证明时它们仍是选择题卡的 explain 知识卡。
- 「进度/学习地图」是只读快照：已开启会话里直接出进展热点卡；未开启会话走模型
  （模型可通过 `sokonanoda_fast_think` 工具读取同一份 payload）。C9.5 起卡的摘要行
  显示学习地图的**已解 / 探针中 / 待做 / 薄弱**知识点数与代码题 `已解/总数`（作答 1–2 题的 KP
  记「探针中」，`engine.py map` 的调度 v2 口径），数字来自
  `engine.py map`（与聊天里「学习地图」命令同一份快照）；不做云同步、不新增账号。
- **主模型显式接快路径（#316）**：`sokonanoda_fast_think` 增加 `action="next"` /
  `action="answer"`（+ `letter: A-D`，可选 `qid`）。`next` 调引擎 `next --no-lesson` 发下一题，返回
  `questionCardPayload` 的 learn-card 卡 + 题干/选项文本；`answer` 先读
  `readIssuedQuestion`（无已发题报「引擎里没有已发出的题；先 action="next" 发一题」），
  按字母判卷（`engine answer --choice`）再 `next --advance --no-lesson` 取下一题，
  返回判分反馈 + 下一张卡；`feedbackText` 首行 `题号：<qid> · 你的选择：<字母>`。
  **#359**：传了 `qid` 且它 ≠ 当前已发题 ⇒ 不判分、不推进、不写 history，返回
  `{ok:false, action:'answer', qid:<当前题>, expectedQid:<点的那题>, stale:true,
  error:'你点的是 …；这条没有记分。'}`（不给 `qid` 或与当前一致时照旧判分）。
  分类不明确时由主模型显式驱动快路径，不再自己编题卡；
  `next/answer` 会改做题状态，其余 action 只读。
- **知识卡可选演示块（#316）**：卡片数据可带可选 `demo`（`i11-sup` 是
  `kind:"sup-ladder"`：`caption` + `setLabel` + `bounds[{label,note,least?}]`，三条上界线
  里 `least:true` 的是最小上界；`i11-mono` 是 `kind:"order-iso-sup"`（#341，2026-12-18）：
  `caption`，画 `orderIso_isSup` 保上确界——原域 `(α,r)` / 像域 `(β,s)`、绿点
  `b = sup A` 与 `f b = sup`、虚线 `a₀ ↦ c` 来自满射 + 序反射）。`client.js` 的
  `knowledgeDemo(t, demo)` 渲染 `<figure class="dslc-demo">` 内联 SVG
  （`.dslc-demo-svg`、`viewBox`、`role="img"` + `aria-label`、可选
  `figcaption.dslc-demo-caption`），**不用 emoji、不用外链图片**；
  无 `demo` 的知识卡渲染不变。CSS `.dslc-demo*` 在卡片样式表；课堂笔记图解白名单同步
  登记 `i11-sup.png`（TikZ 源 `docs/figures/i11-sup.tex`）。
- **知识卡默认精简（#343，2026-12-19）**：`knowledgeCard` 把长定义与后续段落折进原生
  `<details>`，默认只露首屏——`definition.code` 超过 **10 行**整块折进
  `<details class="dslc-def-details">`，`<summary>` 写「展开定义 / 定理（N 行）」；
  `sections[]` 默认只显示前 **2 段**，第 3 段起折进
  `<details class="dslc-more-details">`，`<summary>` 写「展开其余 N 段」。
  ≤10 行的定义与 ≤2 段的小卡不折；折叠内容仍在 DOM、保持原顺序、不截断；
  原生 `<details>` 可点击/键盘展开（样式 `.dslc-def-details*` / `.dslc-more-details*`，
  inline style 同步）。英文 locale 用 `knowledgeCodeToggle` / `knowledgeMoreToggle`。
- 「代码题 / 来道代码题 / 写代码」发一道**代码练习卡**：题干 + 提示 + 可信模板
  （带 `sorry`）。把目标声明完整贴回围栏里（` ```lean ` / ` ```sokonanoda `）⇒
  插件组装完整 `.sokonanoda` 并调 `scripts/soko grade --json`，只有目标声明
  `decl.checked`、无 `exercise.open`、无 `diagnostic` 才显示「通过」；否则显示首条
  内核诊断并可**同题重试**。「跳过这道代码题」调 `engine.py skip-code` 记 skipped。
  通过后调 `engine.py mark-code --solved` 记进度。用户代码/诊断**不写日志**；判卷
  失败、缺 `compose.py`/`scripts/soko` 时 503，Host 侧按 #284 给**文本恢复**（重发
  代码题卡/提示重试），不把做题回合交给模型。
- **侧栏做题面板（C9.7）**：代码练习卡的「在侧栏面板中打开」在右栏开一个
  `sokonanoda-exercise` page tab（题目 + 提示 + 编辑器 + 运行）。面板只把
  `exerciseId` 交给 Host，签名/模板由 Host 从仓库题目集取（**答案从不下发**），
  「运行」仍走 C9.4 的 `compose.py` + `scripts/soko grade --json`；只有
  `passed:true` 才显示通过，`diagnostic/sorry` 显示失败，服务异常显示「不可用」。
  没有右栏服务时按钮不出现，聊天提交路径（上一条）原样保留。面板运行**不写**
  课程进度（`mark-code` 仍在聊天路径）；详见 `dsh/plugins/sokonanoda-dsh/exercise-panel.md`。
- 最后一条消息必须是 user（工具结果触发的续轮一律 `next()`）。
- 非 agent-loop 调用（`purpose` 非空，如 compaction / session-title / auto-review）
  一律放行；loop 请求深度冻结，只读、不修改。
- `llm/stream` 合成流会被 agent loop 当作普通模型流落盘，后续慢请求能在历史里看到。
- 卡片语言词：`learn-card`（卡片 JSON）、`lean` / `sokonanoda`（高亮）。
  流式中 fence 层渲染原始代码块，settled 后替换；解析失败 fail-open 回原始代码块。
- 服务启动失败（引擎缺失、端口异常）不会阻断 Host 启动，插件保持 loaded，所有请求
  回落慢路径。

## 从零安装（干净机器，一条路）

前置：`git`、`node`（DSH 自带同版本即可）、`python3`（题库引擎与
`compose.py` 用它）。**不需要 Rust/cargo**：`scripts/soko` 会按版本钉取已发布
二进制（或复用仓库构建），插件本身只读课程与数据集。

```bash
git clone https://github.com/ColorlessBoy/sokonanoda-lang.git
cd sokonanoda-lang

# 1) 环境：版本锁定的 CLI + LSP（幂等；零 cargo）
scripts/soko setup
scripts/soko doctor --json            # 期望 "ready": true

# 2) 装进 web profile（等价于会话里的 plugin_manager；用别的 profile 就换名字）
dsh plugin --profile web add "$PWD/dsh/plugins/sokonanoda-dsh"

# 3) 启动并开一个会话
dsh web
```

安装是 pnpm 本地路径安装（**不需要网络**），产物在 `$DSH_HOME/profiles/web/`
（`DSH_HOME` 未设时默认 `~/.dsh`）。`--profile` 必须与你启动的 profile 一致
（`dsh web` 默认 `web`；自定义如 `superagent` 就换成 `superagent`），否则插件不会挂载。
装好后按顺序自查（缺一条就不是装好了）：

1. `dsh plugin --profile web list` 能看到 `sokonanoda-dsh`；
   `dsh --profile web --dump-config | grep -A1 sokonanoda-dsh` 有该行；
2. 新会话里 `sokonanoda_fast_think status` 能返回（工具已挂）；
3. 输入 `/sokonanoda-fast-think on`，再说「开始做题」→ 1 秒内出题卡；
   说「代码题」→ 代码练习卡；卡片上的「在侧栏面板中打开」→ 右栏面板
   （题目 + 编辑器 + 运行），运行结果同样来自真内核，服务不可用时明确报错、不显示通过。

Host 半改动需要**重启 `dsh web`**；只改 `client.js` 时由 client HMR 热替换，
没有 HMR 的安装刷新一次页面即可。

### 在会话里安装 / 升级 / 卸载

```bash
# 会话内（需要批准；无 build scripts；与 CLI 等价）
plugin_manager({ action: "install_bundle", target: "<repo>/dsh/plugins/sokonanoda-dsh" })
```

升级：`git pull` 后重跑一次 `dsh plugin --profile web add "$PWD/dsh/plugins/sokonanoda-dsh"`，
再重启 `dsh web`（client 半刷新页面）。卸载：
`dsh plugin --profile web remove sokonanoda-dsh`。数据目录（见下）不随卸载删除；
要一并清掉就删 `$DSH_HOME/state/sokonanoda-dsh/`。

## 题库与代码题（数据从哪来）

插件**不内置题目**，只消费仓库里的两份派生物；课程源是唯一真相，插件只读：

| 题目类型 | 数据入口 | 当前基数（2026-12-10） |
|---|---|---|
| 选择题 / 问答题 | `courses/set-theory/knowledge/data/questions.json`（`engine.py` 调度） | 1938 道（1929 可服务；choice 1930 / short 5 / explain 3） |
| 知识点 | `courses/set-theory/knowledge/data/knowledge-points.json` | 457 个（457 绿 / 0 红） |
| 代码题 | `courses/exercise-dataset/data/*.json`（`compose.py` 组装） | 2177 道 / 331 单元（三门课门禁判过的练习，解答 100%） |

- 选择题库同时服务卷 I、卷 II 与卷 III（分析课）；章节覆盖 I.0–I.13、II.1–II.7 与 III.1–III.9。
- **改题改课程源**：数据集/题库都是派生物。改完课程画布/解答后跑
  `python3 courses/exercise-dataset/build.py --check` 与
  `python3 courses/set-theory/knowledge/validate.py`；不要手改生成物。
- 代码题按 `engine.py code-next` 的确定顺序发放（默认 `set-theory`），同一道题
  未完成时重复要「代码题」会重发当前题；「跳过这道代码题」记为 skipped。
- 相关入口：`courses/exercise-dataset/README.md`（数据集 schema 与校验）、
  `courses/set-theory/knowledge/README.md`（题库与调度引擎）、`sokonanoda-prep`
  技能（备课/扩题流程）。

### 代码题怎么提交

1. 说「代码题」→ 卡片给出**题干 + 提示 + 带 `sorry` 的模板**；
2. 在编辑器里补完目标声明，把它整条贴回聊天（` ```lean ` 或 ` ```sokonanoda `
   围栏；只贴证明体也可以）；
3. 插件只取**证明体**，贴回课程模板的可信签名（改签名/换命题不会生效），用
   `compose.py` 组装完整文件，再跑 `scripts/soko grade --root courses/<course>
   --json`；
4. 只有目标声明 `decl.checked`、目标无 `exercise.open`、且 0 个 `diagnostic`
   才显示「通过」并记 `mark-code`；否则显示首条内核诊断，可同题重试。

判卷需要 `python3`、`courses/exercise-dataset/compose.py` 与 `scripts/soko`
（都在仓库里）。判卷失败（工具缺失/进程出错/显式设了上限）会 503；Host 给**文本恢复**
（#284：不回落模型、**不会**把基础设施失败伪装成「没过」）。

## 配置

`config.json`（用户目录）或 bundle 行的 `config`（行内优先）：

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 总开关（关闭后全部 `next()`） |
| `dataDir` | `$DSH_HOME/state/sokonanoda-dsh/`（默认 `~/.dsh/...`） | 数据根目录 |
| `repoRoot` | 自动向上查找 | 含 `courses/set-theory/knowledge/engine.py` 的目录 |
| `timeoutMs` | `0` | 快路径外层等待上限；**0 = 不限时（默认）**，显式正数才限时（超时 ⇒ 重发引擎当前题）。`callProxy` 走 `node:http`/`node:https`（无 fetch/undici 的 300s headersTimeout；`PROXY_TRANSPORT_TIMEOUTS={0,0}`）；证明回合同样绝不回落模型 |
| `codeTimeoutMs` | `0` | 代码题/证明题快路径外层 + 判卷/引擎上限；**0 = 不限时（默认）**，显式正数才限时 |
| `stateTimeoutMs` | `0` | 只读 goal 面板 `query state` / `query check` 上限；**0 = 不限时（默认）**，显式正数才限时 |
| `sokoPath` | `<repoRoot>/scripts/soko` | 只读 goal 面板与代码题判卷共用的启动器路径 |
| `decisionsLimit` | `20` | `sokonanoda_fast_think status` 默认返回条数 |
| `cards` | `true` | 让 quiz service 产出卡片 payload；关闭则退回纯文本快路径 |
| `notesCourse` | `set-theory` | 课堂笔记账本的课程键（`notes/<course>.json`） |
| `orderMode` | `sequential` | 出题顺序；`adaptive` 回滚到原探针/自适应算法 |
| `notesFiguresDir` | `<plugin>/docs/figures` | 白名单图解 PNG 所在目录（测试可指到临时目录） |
| `backendUrl` | `""`（legacy） | 非空即启用 backend 模式：engine 命令转给 learn 后端的 `POST /engine`，插件不再 spawn 引擎、不写 `quiz/*.json`（#270） |
| `backendMode` | 自动（`backendUrl` 非空即开） | `false` / `"off"` 强制 legacy；只用于回滚 |
| `backendTokenFile` | `$SOKO_LEARN_HOME/token`（默认 `~/.soko-learn/token`） | 后端 Bearer token；由 `learn/server.py` 生成（0600） |
| `backendStateFile` | `$SOKO_LEARN_HOME/store/state.json` | backend 模式下只读共享的游标/历史（**写只走** `/engine`） |
| `learner` | `me` | 单用户 learner 键；多前端时后端按 learner 分库 |

> **默认不限时（用户 2026-12-17「不应该有时限」）**：快路径外层、本地引擎、预检、判卷、compose、
> 证明翻译、慢路径上游、状态查询默认全部 **0 = 不限时**，等它自然答完；只有显式配置正数才启用上限
> （config.json / bundle 行 / 对应环境变量）。用户点「停止」仍会 abort 请求。只有 1.5–3s 的非阻塞
> 健康探测保持短超时（失败只少一条版本警告，不中断任何回答）。

### backend 模式（一个后端 · N 前端，#270）

默认 legacy：插件自己 spawn `engine.py`、写 `$DSH_HOME/state/sokonanoda-dsh/quiz/`。
把 `backendUrl` 指向 learn 后端（例如 `http://127.0.0.1:8791`）后：

- `lib/quiz-proxy.mjs` 的 `runEngine()` 把同一组 engine 参数 POST 给后端的 `/engine`
  （Bearer token 读 `backendTokenFile`），返回体与本地 `engine.py --json` 同形，
  卡片/流程代码不改；
- `stateFileOf()` 指向 `backendStateFile`（只读），所以「讲解 / 进度 / 回看」看到的是
  同一个游标；插件不再写本地 `quiz/*.json`；
- **backend 模式必须显式声明**：`backendUrl` 非空但后端不可用（连不上 / token 缺失 /
  `/engine` 报错）⇒ engine 命令**响亮报错**，**绝不**静默退回本地状态 —— 那会写出
  第二份游标、两边进度分叉（2026-12-10 实测 #270 的死循环现场）；
- 回滚：`backendMode: false` 或清空 `backendUrl`，重启 `dsh web`；旧 `quiz/*.json` 保持冻结。

状态源决策与契约见 [`docs/notes/learn-backend-split.md`](../../../docs/notes/learn-backend-split.md)。

## 排障（先看这张表）

| 症状 | 先查 | 处置 |
|---|---|---|
| 说了「开始做题」但模型直接回答 | 会话开关 | `sokonanoda_fast_think status`；`/sokonanoda-fast-think on`。普通/新会话默认关闭是设计 |
| 卡片、工具都找不到 | 插件行是否挂上 | `dsh --profile web --dump-config \| grep sokonanoda-dsh`；没装就重跑安装；改过 Host 半要重启 `dsh web` |
| 卡片出现但选项点不动 / 样式丢失 | client 半未加载 | 刷新页面；`client.js` 改动靠 HMR 或页面重载 |
| 代码题提交后只回「这次代码没判上」 | 判卷依赖 / 进程出错（默认不限时） | `scripts/soko doctor --json`；`python3 courses/exercise-dataset/compose.py --help`；缓存过期跑 `scripts/soko update`（#284 后判卷失败**不再**回落模型） |
| 答题回合回「这道题没判上 … 题目以引擎为准」 | 引擎报错 / 空回复（`decisions.jsonl` 的 `event=fallback mode=recover`；默认不限时，不再有 8s 误杀） | 这是**恢复**不是故障：卡上是引擎当前题，这轮没判分、没换题，按卡再答一次；频繁出现查 `decisions.jsonl` 与引擎错误日志 |
| 证明卡回「这一步没判上：…（耗时 …ms，已尝试 … 次）」 | 证明传输/服务异常（`decisions.jsonl` 的 `fallback mode=card`、`rule=proof-*`、`message`；`service-error` 看 quiz 服务是否起来） | 这是**结构化错误卡**不是模型文案：证明体没变，按卡 note 再点一次【提交】；仍失败查 `decisions.jsonl` 的 `text/durationMs/attempts` 与 quiz 服务日志 |
| 证明卡说「旧步骤已失效」 | 旧 body 某步在当前内核下闭合判红（stale 卡，`stale.step`；`decisions.jsonl` fast 行 `proof.outcome=stale`） | 这不是当前步的错：点卡上的「回到第 N 步」或发 `> <id> · 回到第 N 步` 回到旧步之前，再重写那一步 |
| 判卷通过但进度没变 | 数据目录权限 | `mark-code` 写失败**不改变内核判定**；检查 `$DSH_HOME/state/sokonanoda-dsh/quiz/` 可写 |
| goal 面板一直「状态后端不可用」 | 只读预览依赖 | 确认 `scripts/soko doctor --json` 就绪；改了 Host 半要重启 `dsh web`；默认不限时，冷编译会等完；仍怀疑卡住再显式设正数 `stateTimeoutMs` |
| 进度 / 答题记录像丢了 | 数据目录被换 | `DSH_HOME` / `SOKO_DSH_DATA` 变了；记录在 `$DSH_HOME/state/sokonanoda-dsh/` |
| 设置了 `backendUrl` 却报「learn backend … 失败 / token 缺失」 | backend 模式硬失败（设计） | 先起后端（`python3 learn/server.py start`）；token 在 `$SOKO_LEARN_HOME/token`；不想要后端就清空 `backendUrl`（或 `backendMode:false`）重启 |
| 点选项回「你点的是 `<旧题>`，但当前已经换到 `<当前题>` 了；这条没有记分。」 | 消息里的题号 ≠ 当前 `issued_qid`（点了旧卡 / 排队后才到的点击 / 换题后；#359） | 正常防线：这条**没判分、没推进、没写 history**，也不是 #270 的「这道题已更新」自愈；回复里附了当前题卡（无当前题时提示回「继续做题」），按当前卡重新作答即可；手打裸字母仍按当前题判 |
| 答完题回「这道题已更新，请按屏幕上的题重答」 | 本地状态与题库分叉（#270） | 修好后第一次会回「状态已重置」+ 新题并自愈（两次重置之间必须有成功判分）；仍重复就重启 `dsh web`；backend 模式请重启 learn 后端让 worker 重载 |
| `dsh plugin add` 失败 | 路径 / 包结构 | 目标目录必须有 `package.json` 与 `dsh.bundle.patch`；本地安装不需要网络 |
| 引擎 / 题库报路径错 | 仓库根 | 从仓库目录启动 `dsh web`（或设 `repoRoot`）；插件向上找 `courses/set-theory/knowledge/engine.py` |

运行日志在 `~/.dsh/state/sokonanoda-dsh/logs/`；代码题判卷的决策行只记题目 id、
通过与否、字节数与耗时，**不记**用户代码。

## 内部结构

| 文件 | 作用 |
|---|---|
| `index.js` | Host 半：数据目录、进程内 quiz service、`llm/stream` 快路径、`sokonanoda_fast_think` 工具、只读 `GET /sokonanoda-state`；#364 匿名只读 `GET /sokonanoda-proof-current`（只给当前证明 id/阶段视图，无 body）+ `proofCardAuditFields`（fast/fallback 行顶层 `cardStage/stateToken/currentStage`） |
| `client.js` | Client 半：`learn-card` / `lean` / `sokonanoda` 三个 fence 层 + 卡片表面 CSS + `.sokonanoda` 只读预览（光标行 / goal 面板） |
| `lib/quiz-proxy.mjs` | 从旧 `quiz-proxy/server.mjs` 迁入的本地题库服务（`startQuizService` 在进程内起 loopback 端口）；保留 I2/I3/I4 正确性不变量；`app.backend` 存在时 `runEngine()` 走 learn 后端 `POST /engine`，stale 守卫按「可自愈 / 响亮失败」两档处置（#270） |
| `lib/code-grade.mjs` | C9.4 判卷桥：围栏提取 / 只取证明体贴回可信签名 / `scripts/soko grade --json` 事件判定；失败抛 `code` 交调用方 fail-open |
| `lib/proof-flow.mjs` | #299 证明题轨道：显式动作分类 / 引擎命令 / 临时文件判卷 + `query state` 取目标 / 卡片 payload；翻译由 Host 注入（LLM 只在 Host 侧）；#364 按卡片 state 解析基准（旧卡 rebase/`--keep-future`、未来卡只读+恢复、stale/legacy）+ 审计/`proof-card-state` 日志 |
| `lib/proof-state.mjs` | #364 卡状态指纹：`proofStateHash`（FNV-1a over `[proofId, stage, tactics]`，与 `client.js` 逐字节一致）/`proofStateToken`/`parseProofStateToken`/`resolveCardState`/`futureInfoOf`/`currentProofView` |
| `lib/exercise-panel.mjs` | C9.7 面板的 Host 桥：可信题目解析（数据集 / 引擎小题库，白名单不含答案）、两条 loopback 路由、请求体上限；判卷复用 `code-grade.mjs` |
| `lib/class-notes.mjs` | 课堂笔记账本：知识卡提取/upsert、quiz history 对账、标签匹配、原子写 |
| `lib/class-notes-view.mjs` | 课堂笔记 HTML / Markdown 渲染（全页两栏/复习/搜索/导出/打印）、轮询与主题镜像 |
| `lib/class-notes-figures.mjs` | 知识卡 → 白名单 PNG 图解映射 |
| `docs/figures/` | 课堂笔记图解（TikZ + PNG + 生成说明） |
| `test/host.test.mjs` | Host 契约：数据目录、判定、fence 转换、进程内服务、llm/stream 放行、只读 state 路由（owner/越权/超时）、面板路由、课堂笔记账本/对账/四条路由；#359 带题号作答分类 `{type:'answer', letter, index, qid}` / 裸字母不带 `qid`、`formatFeedback` 题号首行（传 details 才加、旧调用不变）、`sokonanoda_fast_think` `action="answer"` 的 `qid` 参数与 stale 不判分/不写 history |
| `test/client.smoke.cjs` | Client 渲染契约：3 个 fence 层、卡片/高亮、fail-open、CSS、光标行与 goal 面板、面板 deep link 与结果状态、课堂笔记 page tab/guide/iframe、主区面板与左栏入口；#315/#351 选择题卡头两行（题号 chip + 动作组 `[给点提示][转证明]` 同高 22px 两端对齐）、全卡种无快思考徽标、卡头「给点提示」发送 `给点提示`、选项下无旧虚线行；#359 点选项发 `> <题号>\n<字母>`（无 `code` 回退裸字母）、`picked` 高亮不变 |
| `test/proof.test.mjs` | 证明题契约：显式动作分类、自由文字/tool 续轮不拦截、真内核链路（追加/诊断不落账/闭合 history/提示/回退/跳过）、预检 + 自查重写 / 降档 low / 超时重试 / `Or.elim` 2 目标分解、判卷不写工作区；#355 弯引号归一化、裸 tactic 诊断、自然语言闭合卡 note/`lastInput`；#361 转证明现场脚本化（按钮/手打 → `symmDiff_univ`，`symmDiff_self`/`sdiff_eq_inter_compl`，派生题切换/resume，`no-proof` 保留状态，unknown qid，派生卡 `apply Set.ext` + 元问题只读说明/一般问句原题对照） |
| `test/proof-state.test.mjs` / `test/proof-card-state.test.mjs` | #364：向量/解析/legacy/closed/skipped/future 纯函数（8）；真服务+真引擎+真内核的旧卡提交 rebase、未来卡不写+恢复互换、stale 不写、旧卡只读/回退按基准、legacy 提示、别题/闭合旧卡不踩当前活证（9） |
| `test/proof-next.test.mjs` | #355 P1-A 回归 + #357 A/C（真服务+真引擎）：证明在飞+待答 qid 发 `继续做题` 回该题卡且不跳题；闭合后仍回该题；无待答题恢复证明；#357：`下一题`/`换一题` 保留在飞证明、`回到证明`、`提示` 折叠建议、`撤销闭合`（回滚 history/proof_done、保留 pending qid）、重来 confirm、`检查`/`为什么错` 只读 |
| `test/proof-intent.test.mjs` | #357 A 纯函数表驱动（≥30 条：4 状态 × 命令 / 聊天·字母·tag 不误判 / 标点全角变体）+ `factsOfState` + Host `decideFast` ↔ service `classifyFast` 同句同 facts 对拍 |
| `test/proof-smart.test.mjs` + `test/fixtures/proof-smart/cases.json` | #357 B/C eval 语料（真内核+假翻译器，22 条真实场景 + 1 条正则 `lastIndex` 回归）：完成声明 0 翻译闭合+撤销、问题不写、裸 exact 建议→为什么错→确认、换题、下一步/检查、多子句 partial note、over-answer、显式 tactic 不改写、归一化、grounded translator |
| `test/answer-qid.test.mjs` | #359 真服务+真引擎回归（临时 state，不碰 `~/.dsh`）：带题号命中当前题 → 判分/推进/反馈首行 `题号：<qid> · 你的选择：<字母>`；旧题号（换题后 / 无当前题）→ 不判分、不推进、不写 history、回 stale 说明 + 当前题卡；手打裸字母按当前题判且反馈带题号；首次答错提示带题号不推进、第二次才判；显式句柄重放幂等、旧 tag+当前句柄 / 旧句柄+旧 tag 都不误判；`answer` 工具 `qid` 校验；Host `llm/stream` 端到端 |
| `test/e2e-live.mjs` | 闭环层（需宿主在跑）：真模型翻译 → 真内核 → 引擎 state → 卡片；默认 `open(1) → open(1) → open(2)`，不符即 `WRONG_STATE` 退出 1；`--json` 机读 |
| `docs/` 下的 `research.md` | 快思考方案调研（llm/stream、生态对照） |
| `docs/` 下的 `cards-research.md` | 卡片渲染方案调研（fence 层、action-cards、槽位） |
| `exercise-panel.md`（插件目录根） | C9.7 侧栏面板：表面、两条路由、信任边界、结果状态、已知限制 |

## 测试

```bash
cd dsh/plugins/sokonanoda-dsh
node test/run.mjs        # host 95 + client 105 + proof 58 + proof-state 8 + proof-card-state 9 + proof-next 11 + proof-intent 11 + proof-smart 23 + answer-qid 10 + preflight 4（CI gates-fast 也跑；fresh kernel 设 SOKONANODA_BIN；默认 2 路并行，SOKO_TEST_JOBS=1 顺序）
node test/e2e-live.mjs   # 闭环层：需正在跑的宿主（真翻译 + 真内核）；node test/e2e-live.mjs --help
```

## 迁移与清理（一次性，2026-11-23）

旧实现（已删除）：`.cache/dsh-learn-card`、`.cache/dsh-fast-think`、
`.cache/dsh-quiz-keeper`、`.cache/quiz-proxy`、profile 里的 `local-quiz` provider。
记录迁移：

```bash
mkdir -p ~/.dsh/state/sokonanoda-dsh/{quiz,history,logs}
cp -R .cache/quiz-proxy/state/. ~/.dsh/state/sokonanoda-dsh/quiz/
cp .cache/dsh-fast-think/decisions.jsonl ~/.dsh/state/sokonanoda-dsh/history/ 2>/dev/null || true
```

迁移后删掉 `.cache/quiz-proxy` 与旧插件目录即可；本插件不再读取它们。
（2026-11-23 已完成：旧插件 bundle、`local-quiz` provider、独立 proxy 进程与
`.cache` 草稿目录均已移除；做题记录已复制到上述数据目录。）
安装/迁移后请**刷新 Web 页面**加载新的 client 半，并**重启 DSH** 让 Host 半新代码生效；
旧会话若曾把模型选成 `local-quiz/quiz-auto`，重启后请在模型选择器里切回默认模型。
升级后记得在形式化证明学习会话里先 `/sokonanoda-fast-think on`。
