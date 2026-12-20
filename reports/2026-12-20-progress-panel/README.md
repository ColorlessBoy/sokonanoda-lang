# #349 右侧栏「形式化证明」学习进度插件（Duolingo 风格 · 动态题库感知）：Before / After 真机证据

Issue [#349](https://github.com/ColorlessBoy/sokonanoda-lang/issues/349)：在 DeepSeek Harness
右侧栏新增 **形式化证明** 学习进度看板——`+` 引导入口（guide order 24，页面副标题
「学习进度 · 动态题库」）、iframe 面板（`/sokonanoda-progress-view`）、多邻国风格
看板（今日目标 Hero/吉祥物、连续学习/正确率/等级、动态题库总数与三分类/按章分布、
闯关路径、本周 XP、知识点掌握、最近学习），以及**每 6 秒轮询**的题库动态感知
（「题库更新啦！+N 道新题」横幅 + 知道啦确认）。

本目录保存**真实运行的 DSH Web 整窗 Before/After 证据**：`capture.mjs` 一条命令起两个
隔离实例、用无头 Chrome（CDP）走同一套用户动作、截图并落盘 DOM 读数与布尔断言。

| Before（`e7efdc6d`，无该插件）：引导只有内置两项 | After（`93c3c350`）：引导多出「形式化证明」 |
|---|---|
| ![before guide](before-guide.png) | ![after guide](after-guide.png) |

| After：从引导打开「形式化证明」的看板（1440×1000） | After：窄侧栏 1024×1000 响应式 | After：动态题库 +1 题实时横幅（临时改题库，已按字节恢复） |
|---|---|---|
| ![after board](after-board.png) | ![after board narrow](after-board-narrow.png) | ![after dynamic banner](after-dynamic-banner.png) |

## 场景与方法

- **两个隔离的 DSH Web 实例**：`DSH_HOME=/tmp/pr349cap/home-{before,after}`、
  `SOKO_DSH_DATA=/tmp/pr349cap/data-{before,after}`，端口 3997/3998，CDP 9376；
  凭据只复制进隔离 home，**不触碰** owner 日常 `~/.dsh`、运行中的 Host（127.0.0.1:3082）
  或 `~/.dsh/profiles/superagent`。DSH `0.3.0-rc.2` + Playwright 缓存的
  `chrome-headless-shell-1217`（`--lang=zh-CN`），`1440×1000`（窄栏另测 `1024×1000`）、浅色主题。
- **只换修订（与插件集合）**：
  - **Before** = 基线 `origin/main` @ `e7efdc6d`（detached worktree
    `/tmp/pr349-before-wt`，无 `dsh/plugins/sokonanoda-progress`）；隔离 profile =
    `dsh plugin --profile web install`（空插件表，只有内置 `dsh-base` + `dsh-web-app`）。
  - **After** = 本分支 @ `93c3c350`（`dsh/plugins/sokonanoda-progress` 已提交；含评审修正
    `93c3c350`：`code_done` 混入证明 id 不重复计 XP/徽章/代码计数、逐单元证明/代码归因
    + 未归属桶 + 单元 note、章级总数去重、`timeoutMs 0`、iframe 不可见时暂停轮询、
    损坏题库文件报错）。隔离 profile 同样先 `install`，再
    `dsh plugin --profile web add <repo>/dsh/plugins/sokonanoda-progress`。两侧唯一差异
    就是这个插件（`dsh/` 工作树在截图时干净，`afterDirty=""`；证据提交本身只加 `reports/`）。
  - 两侧写入同一份 profile patch（zh locale + owner 的 pool 配置，取自
    `reports/2026-12-20-nested-layer-params/`）；**不创建会话、不调用模型**，
    页面停在新会话页（右侧栏在该页同样可用，与参考真机截图一致）。
- **同一份做题状态**（起服前写入两侧 `data-<side>/quiz/default.json`，日期按截图日
  Asia/Shanghai 相对生成，保证「今天」/连胜语义可复跑）：3 天连续记录（-2 天 12 XP、
  -1 天 50 XP 含 1 道证明、今天 20 XP）、`issued_qid=I.11.pointwise-2`、
  `issued_proof=set-theory/I.11/unit31-monotone/monotone_comp`（阶段 1，进行中）、
  `proof_done` = `pointwiseLe_trans`（当前单元 ㉜）、`code_done` =
  `unit28-set-algebra/sdiff_eq_inter_compl`（非证明代码题；`code_done` 里**没有**证明 id，
  证明 id 去重口径由插件 `test/run.mjs` 覆盖）。精确时间戳与派生期望见
  `before-verify.json` / `after-verify.json` 的 `seed` / `derived` 字段。
- **同一套用户动作**（Before/After 对称；由 `capture.mjs` 经 CDP 在页面上真实点击）：
  打开页面 → 关掉「预览版说明」→ 点 `[data-sidebar-right-expand]` 展开右侧栏
  （新会话页默认落在引导「开始」页，即 `+` 打开的同一个 guide）→（After）点引导里的
  「形式化证明」→ 等 iframe `#pv-app[data-ready="1"]` 与数字动画结束。
  After 另做：点 `+` 复开同一 guide → 切到 I.3 验证未归属 note / `—` 兜底再切回 I.11 →
  `1024×1000` 窄栏 → 动态题库 +1 题横幅与「知道啦」。
- **截图**是 CDP `Page.captureScreenshot` 的真实整窗画面，不是 mockup；DOM 读数、
  iframe 读数、控制台/异常采集与截图来自同一次运行。

## 读数（真机 DOM / iframe）

| 读数 | Before（`e7efdc6d`） | After（`93c3c350`） |
|---|---|---|
| 右侧栏展开 | `[data-sidebar-right-open="true"]`，648px | 同左 |
| 引导条目（`[data-sidebar-right-guide-entry]`，按 order 排序） | `files`（工作区文件）、`terminal`（新建终端） | `files`、`terminal`、**`sokonanoda-progress`（形式化证明）** |
| 引导条目顺序 / guide order | files(10) → terminal(20) | files(10) → terminal(20) → **形式化证明(24)**（插件源码 `order: 24`；位于 20 之后、视觉中心 Y 递增） |
| 引导文本含「形式化证明」 | **否** | 是（标题「形式化证明」+ 描述「学习进度看板 · 连胜、XP、闯关路径与动态题库实时同步」） |
| 进度插件标记 / iframe | 0 个 `[data-sokonanoda-progress]`、无 iframe、`data-before/progress/seen.json` 未生成 | 面板内嵌 iframe `src=/sokonanoda-progress-view` |
| `+` 控件（`[data-dockkit-add-tab]`） | 展开后 guide 为当前页（无 `+`）；无内容标签页 | 打开「形式化证明」后 `+` 出现；点击 `+` 打开同一 guide（标签页 `形式化证明` + `开始`），条目同 `files, terminal, sokonanoda-progress` |
| 页/iframe 标题 | — | `document.title=形式化证明 · 学习进度`、`.pv-title=形式化证明`、`.pv-sub=学习进度 · 动态题库`、`#pv-app[data-ready="1"]`、`data-revision=097cea9673fe`（初始） |
| 动态题库总数 | — | **2854**（`.pv-bank-total` 与 `data-count` 均 2854；`动态题库实时同步 · 共 2854 题`；与实时题库文件独立计数 1938+221+695 一致） |
| 三分类（选择/开放 · 证明 · 代码） | — | **1938**（选择 1930 · 开放 8，题库内 choice/short/explain=1930/5/3）· **221**（已解 1 · 进行中）· **695**（已解 1 · 不含证明题） |
| 按章分布 | — | I.11 = 118 题；当前章高亮 `I.11 118 题`；按章横条共 30 章 |
| 当前章节 / 单元 | — | `I.11 集合代数（单元㉘–㉜）`；当前节点 **㉜ 函数空间上的逐点序**（`从这里继续`）；`0 / 275 单元稳`、`0 / 7`、`1 / 11 知识点已解`、`118 本章题库` |
| 当前单元详情 | — | 本单元已答 3 题、知识点 1/2、**证明 1/9**、**代码 0/1**、掌握度 50%；**无** `.pv-unit-note`（I.11 无未归属条目，见下） |
| Hero / 今日目标 | — | 猫头鹰 +「今天也来学一点吧！」「今天已答 2 题，还差 30 XP 达标」、`连续 3 天`、`Lv.1 新手上路`、圆环 `20 / 50 XP`、`今日目标` |
| 三张统计卡 | — | 连续学习 3 天（最长连续 3 天 · 今天已打卡）· 正确率 80%（4 / 5 题答对）· 等级经验 1 级（新手上路 · 距下一级 138 XP） |
| 本周 XP（近 7 天） | — | 周五 12 / 周六 50 / 今天 20，其余 0；`本周共 82 XP · 日均 12 XP`、`今日 20 XP` |
| 知识点掌握 | — | 覆盖 2 / 457 个知识点（0%）；已解 1 · 探针中 1 · 薄弱 0 · 待做 455；**证明题 1 / 221**、**代码题 1 / 695** |
| 最近学习 | — | 6 条（倒序）：选择 +10、选择 +10、**证明「陪域传递 ⇒ 逐点序传递。」3 步 +40 XP**、选择 +10、选择 +2、选择 +10 |
| 卡片顺序 | — | 动态题库 → 闯关路径 → 本周 XP → 知识点掌握 → 最近学习 |
| 横向溢出（1440） | — | 顶层 `scrollWidth=1440 ≤ innerWidth=1440`；iframe 内 `647 ≤ 647`（app `647 ≤ 647`）；`.pv-hero` 计算样式 `flex`，统计/题库 3 列 |
| 窄栏（1024） | — | 侧栏 343px（<480 断点）：iframe `343 ≤ 343`、顶层 `1024 ≤ 1024`；`.pv-hero` 计算样式 `display=grid`；统计/题库仍 3 列；总数仍 2854 |
| JS 异常 / console error/warning | 0 / 0 | 0 / 0（CDP 事件 + 页与 iframe 的 `error`/`unhandledrejection` 采集器均为空） |

## 单元归因闭合与新的未归属 note / `—` 兜底（评审 A2 修正）

After 页面的 `#pv-data` 内嵌模型（`readings.board.embedded`）与实时题库独立计数对照：

- **I.11 完全归入 7 个课级单元，无未归属条目**：实时题库 I.11 = **35 证明 / 33 代码**
  （raw 计数）；模型 7 个单元 `proofTotal` 之和 = **35**、`codeTotal` 之和 = **33**；
  `unattributedByChapter` 无 `I.11` 键。因此 **I.11 单元详情没有 `.pv-unit-note`**，
  当前单元 ㉜ 仍为 `证明 1/9`、`代码 0/1`（`metaSpans` 5 项，与读数表一致）。
- **未归属桶真实存在**：`unattributedByChapter` 出现在
  `I.1, I.2, I.3, I.6, I.8, I.9, I.10, I.13`。以 **I.3** 为例：实时题库 I.3 = 22 证明 /
  101 代码；8 个单元合计 = 9 证明 / 8 代码；未归属 = **13 证明 / 93 代码**；
  `9 + 13 = 22`、`8 + 93 = 101`，精确闭合。
- **note 文本与模型一致**（在 After 看板上真实点章条/单元验证）：
  - 点 I.3 章条（`.pv-chapter-mini[data-chapter="I.3"]`）→ 默认选中 **⑧ 像与原像**
    （`证明 0/4`、`代码 0/6`）；出现
    `本章另有 13 道证明 / 93 道代码按小节标注、未归入课级单元（已计入章级总数）`
    （`data-pv-unit-note="1"`；与从内嵌模型 `unattributedByChapter.I.3` 独立拼出的期望逐字相等）。
  - 点单元 **⑩ 基数初步**（本单元 0 证明 / 0 代码，章内有未归属）→ 计数显示
    `证明 —`、`代码 —`（不再显示误导性的 `0/0`），同一 note 保留。
  - 再点 I.11 章条 → 恢复 **㉜ 函数空间上的逐点序**、`证明 1/9`、`代码 0/1`，
    `.pv-unit-note` 消失（`null`），并滚回顶部供后续横幅截图。

## 动态题库感知（After，真实 6 秒轮询）

脚本在**本工作树**临时向 `courses/set-theory/knowledge/data/proof-exercises.json` 的
`exercises` 追加一道证明题（克隆 `pointwiseLe_trans`，新 id
`set-theory/I.11/unit32-pointwise/pr349_dynamic_probe`，标题
「动态题库探针（PR #349）：新增一道证明题」）；Before 用独立 worktree，不受影响。
（`finally` + 进程退出钩子双保险恢复原始字节；`git status --porcelain` 针对该文件在
改动前后均为空。）实测：

| 阶段 | 读数 |
|---|---|
| 写入后等轮询 | **5.26s** 后（≤ 6s 轮询周期内，`bannerWaitMs=5264`）出现横幅：**「题库更新啦！+1 道新题」** /「证明题 +1 · 新证明：动态题库探针（PR #349）：新增一道证明题」/「知道啦」按钮；实时条变「题库有更新 +1 题 · 共 2855 题」；总数 **2855**；证明 **222**；选择 1938、代码 695；本章题库 **119**；当前单元 **证明 1/10**、代码 0/1；toast「题库更新：+1 题已入库」+ 彩纸 |
| 点「知道啦」 | **0.20s** 后横幅消失；实时条回到「动态题库实时同步 · 共 2855 题」；`data-after/progress/seen.json` 写入 `counts={questions:1938,proof:222,code:695,total:2855}`，`revision=f8fd6a2ab778` 与页面 `data-revision` 一致 |
| 再等一个 6 秒轮询 | 横幅不再出现（`added=0`），仍 2855 题 |
| 恢复题库 | 恢复后 `sha256=b2852f52…fe09` 与改动前逐字节相同；`git status --porcelain` 为空；页面下一轮轮询（4.46s 后）回到 **2854**、证明 221、动态题库实时同步 |

## 断言（`before-verify.json` / `after-verify.json`）

`capture.mjs` 跑完即写两份 JSON：`checks` 为标签→布尔，`failures` 为空数组，
`readings` 是原始 DOM/iframe 读数，`seed`/`bank`/`derived` 是独立推导的期望值。
本次运行（22:32:59–22:33:48，wall 约 50s）：**Before 7/7 + After 31/31 = 38/38 全部通过，
脚本 exit 0**。

- **Before（7 条）**：引导展开且为右侧栏 648px；条目仅 `files, terminal`（含 `更多工具`）；
  无 `sokonanoda-progress` / 「形式化证明」条目与文本；无进度标记/iframe；未生成
  `progress/seen.json`；无 JS 异常/console 错误。
- **After（31 条）**：引导展开；条目含 `形式化证明`（标题+描述）；顺序
  `files(10) → terminal(20) → 形式化证明(24)`；`+` 打开同一 guide；点引导条目打开页签并
  挂载 iframe（位于右侧栏面板内）；iframe `data-ready=1` 与标题/副标题；总数 2854 与
  三分类 1938/221/695（与独立 raw 计数、分类文案、和校验一致）；实时条无待确认横幅；
  当前章/单元 I.11·㉜ 与逐单元 证明 1/9 · 代码 0/1、本章 118 题、0/275；**I.11 归因闭合
  （35/33、无未归属、无 note）**；**I.3 归因闭合（单元 9/8 + 未归属 13/93 = 22/101）**；
  **I.3 ⑧ 像与原像的 note 文本 = 模型未归属桶**；**⑩ 基数初步显示 `证明 —` / `代码 —`
  且 note 保留**；**切回 I.11 恢复 ㉜ 1/9 · 0/1 且无 note**；Hero 20/50 XP、连续 3 天、
  Lv.1 新手上路；三张统计卡精确值；本周 12/50/20、共 82 XP；掌握度 1/221、1/695、
  覆盖 2/457；最近 6 条含证明 3 步 +40 XP；五张卡片顺序；1440 无横向溢出且 hero flex /
  3 列；1024 无横向溢出且 hero 变 grid；动态题库 +1 横幅与计数、逐单元 1/10 与本章 119；
  知道啦后横幅消失/保持消失/seen 落盘/revision 一致；题库文件按字节恢复（sha256 相同 +
  git status 干净）且页面回到 2854；页与 iframe 无 JS 异常与 console error/warning。

## 复跑

```bash
# 需要：dsh 0.3.0-rc.2、pnpm、Playwright 缓存的 chrome-headless-shell、origin/main 已 fetch
# 基线 worktree 不存在时脚本会自行 `git worktree add --detach /tmp/pr349-before-wt origin/main`
node reports/2026-12-20-progress-panel/capture.mjs
```

脚本默认：`/tmp/pr349-before-wt`（`PR349_BEFORE_WT`）、`/tmp/pr349cap`（`PR349_CAP`，
每次运行先清空；隔离 home/data/日志/`seen.json` 留在里面）、`CHROME`、`DSH_BIN` 可覆盖。
运行约 50 秒；结束自动杀掉两侧 `dsh web` 与 Chrome，退出码 0/1。截图与 verify JSON
直接写回本目录。

## 限制与说明

- **不是 owner 的真实 profile / 真实历史**：两侧都是隔离空 profile + 同一份种子状态；
  不涉及真实 `~/.dsh` 数据，不创建会话，也不调用模型（profile patch 只为让新会话页
  正常渲染；provider 从未被请求）。
- **修订**：After 截图/读数是针对代码提交 `93c3c350`（`dsh/` 干净；`afterDirty=""`）；
  本证据提交只新增 `reports/`。若之后 `dsh/plugins/sokonanoda-progress` 再变，应重跑
  本脚本刷新证据。
- **`.pv-unit-note` 在 I.11 不出现是当前题库的真实行为**：I.11 的 35 证明 / 33 代码都已
  归入 7 个课级单元（`unattributedByChapter` 无 I.11），所以 `after-board.png` 与
  `readings.board.path` 里 I.11 ㉜ 没有 note 行；note 与 `—` 兜底只在有未归属条目的章
  （I.1/I.2/I.3/I.6/I.8/I.9/I.10/I.13）出现，脚本在 I.3 上验证（见上节），并切回 I.11
  确认无残留。若希望 I.11 也出现 note，需要题库标注变化或插件再改（不属于本证据范围）。
- **题库数字是运行时实测**：脚本既断言 2854 = 1938 + 221 + 695 / 221 / 695（以及逐单元
  9、1、本章 118）这些当前 live 题库值，也从题库原始 JSON 独立重算后与 DOM 比对；
  若题库文件后续增减，固定值断言会提醒重跑/更新证据，而不是静默漂移。
- **guide order 24 的判定**：`data-sidebar-right-guide-entry` 的 DOM 顺序 + 条目中心 Y
  递增，对照声明值 `files:10`、`terminal:20`、`sokonanoda-progress:24`（内置值取自
  安装的 DSH 包源码，progress 值运行时从插件 `client.js` 读取 `order: 24`）；本 profile
  未装 order 120 的「课堂笔记」等其它插件，所以 24 的位置表现为「在 terminal(20) 之后」。
  另：新会话页展开右侧栏直接落在这个 guide（标题「开始」），点 `+` 打开的也是它——两种
  入口在 After 侧都验证了同一组条目。
- **`+` 控件**：guide 为当前页时 DSH 不渲染 `+`；只有存在内容页签（如「形式化证明」）时
  `+` 才出现，点击后新增一个「开始」guide 页签。Before 侧没有内容页签可开，因此
  before-guide 是展开后的同一 guide，而不是点 `+` 的瞬间。
- **未覆盖**：深色主题、`prefers-reduced-motion`、remote `/remote` 通道（`?remote=1`）、
  其它侧栏 tab/终端、以及「题库只改标题（revision 变、added=0）」的 toast 分支；iframe
  隐藏时暂停轮询的行为也只由插件 `test/run.mjs` 覆盖。这些由插件自带
  `node dsh/plugins/sokonanoda-progress/test/run.mjs`（17 项）覆盖。
- **动态横幅截图**在横幅出现约 0.9s 时抓取，因此画面带有彩纸与 toast（真实动效），
  且左侧当前仍是新会话页；横幅正文可读。`知道啦` 后的状态见 `after-verify.json` 的
  `readings.dynamic.afterAckView` / `afterAckNextPollView`，不另存截图。
- 运行后 `/tmp/pr349cap` 保留隔离 home/data、服务器与 Chrome 日志以及 Before 侧的
  `data-before/progress/`（不存在）；临时题库副本不在仓库内。
