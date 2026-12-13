# #299 证明题轨道：Before / After 真机证据

需求见 Issue #299 与 owner 2026-12-13 的拍板：去掉 host 第二套状态机、证明题并入引擎
proof 轨道；交互改成**卡片显式动作**（卡片内输入框 + 提交这一步/提示/跳过/换题/回退），
聊天里的自由文字永远给主模型。

## 场景与方法

- **两个隔离 DSH Web 实例**：各自的 `DSH_HOME`（独立 profile + 凭据副本）与
  `SOKO_DSH_DATA`（独立 quiz 状态），端口 3987/3988；插件用
  `dsh plugin --profile web add <worktree>/dsh/plugins/sokonanoda-dsh` 分别指到
  两侧的工作树。与 owner 日常 `~/.dsh` 完全隔离。
- **只换插件修订**：
  - **Before** = `origin/main` @ `965da14f`（`/tmp/proofcap/wt-before`，detached、clean）；
  - **After** = 本分支工作树（`agent/proof-single-track-9b530e207ba4`，base `965da14f`）。
- **同一场景/同一脚本**：同一台机器、同一 DSH 版本、中文 UI、浅色主题、
  视口 **1440×1000**；两边都从**全新会话 + 全新 quiz 状态**开始，走同一串输入：
  `/sokonanoda-fast-think on` → `证明题` → `给我提示` → `退出证明卡` → 一条真实步骤
  （After 侧步骤写在**卡片内输入框**里、点【提交这一步】；Before 侧只能写在聊天框）。
- 截图是**真实运行的 DSH Web**（headless Chrome 158 经 CDP 操作真 DOM），不是 mock；
  DOM 读数（卡片 kind 序列、composer 文本、卡片按钮/输入框）与截图来自同一次运行，
  原始读数在 `before-verify.json` / `after-verify.json`，快路径决策日志在
  `before-decisions.jsonl` / `after-decisions.jsonl`。

> **题库差异（如实说明）**：两边都发「最简单的一道证明题」，但题库在本次重构里换成了
> 课程派生的 519 道（不再有插件内置精选题库）⇒ Before 抽到 `proof.p01-subset-refl`
> （旧精选 8 道的 id），After 抽到 `set-theory/I.1/unit01-sets-membership/mem_of_subset`
> （派生题库第一道）。所以两边的**题目内容不同**；对比的是**交互结构**（同样的四个动作），
> 不是同一道题的同一像素。

## Before / After

### 1. 出证明题：聊天框是唯一输入 → 卡片内有输入框和显式控件

| Before（`965da14f`）：卡片只有「⌖ 从题面改」tag，步骤要打在聊天框里 | After：卡片内步骤输入框 + 提交这一步/提示/跳过/换题 |
|---|---|
| ![before proof card](before-proof-card.png) | ![after proof card](after-proof-card.png) |

Before 卡片的「可用」提示写着「用中文说这一步想做什么；我翻成 tactic…」，输入入口是
**聊天框**；After 卡片把入口收进卡片，并在下方写明「聊天框里的自由文字会交给老师模型；
证明步骤请写在上面的输入框里」。

### 2. 同一句「给我提示」：Before 被吞成假阶段，After 交给主模型

| Before：`给我提示` 被当成一步 → 新目标卡「阶段 1」，证明体一个字节没变 | After：`给我提示` 走主模型（深度求索中），不产生新卡、不涨阶段 |
|---|---|
| ![before swallow](before-hint-swallowed.png) | ![after free text](after-free-text.png) |

Before 的目标卡备注自己写着「你还没写出步骤，所以证明体保持 `sorry`」，但卡片头行已经是
**阶段 1** —— 这正是 issue 里的「假阶段」。After 的 DOM 读数：卡片数 **2 → 2**（证明卡 +
目标卡都没有新增），同一条消息进入模型回合；`after-decisions.jsonl` 里这一次没有任何
`rule:"proof-*"` 记录。

### 3. 同一句「退出证明卡」：Before 再涨一个假阶段、还往输入框塞 tag

| Before：`退出证明卡` → 目标卡「阶段 2」，composer 自动插入 `proof.p01-subset-refl · 阶段 2` |
|---|
| ![before exit](before-exit-swallowed.png) |

Before 的两次连续吞消息：卡片数 2 → 3（又一张 goal 卡），composer 被 autoTag 填上
`proof.p01-subset-refl · 阶段 2`；用户想退出却既没退出、又得先删掉输入框里的 tag。
After 没有任何 autoTag（`after-verify.json` 里每一步 composer 都是空串）——「退出/求提示」
这类自由文字不再有第二个状态机去解释。

### 4. 一条被内核接受的步骤：Before 聊天框输入；After 卡片输入 + 显式提交

| Before：在聊天框打「先把箭头拆开，intro 掉假设」 | After：卡片输入框写同一步，点【提交这一步】 |
|---|---|
| ![before step](before-step-card.png) | ![after goal card](after-goal-card.png) |

After 的目标卡显示：`还差 1 个目标 · 阶段 1`、编号的「已落 tactic」`1 intro hA`、
内核算出的假设与目标、翻译器一句话说明，以及**回到第 N 步/撤销一步**这些显式回退控件。

### 5. 卡片控件【提示】：课程 hints 走显式动作（After）

| After：点【提示】→ 目标卡附课程提示，阶段不变 |
|---|
| ![after hint](after-hint.png) |

`after-decisions.jsonl` 里这次是 `rule:"proof-hint"`，目标卡仍停在阶段 1（提示不是一步）。

## 机器读数

| 读数 | Before（`965da14f`） | After（本分支） |
|---|---|---|
| 证明卡的输入方式 | 聊天框（无卡片内输入） | 卡片内 `<textarea>` 1 个 |
| 证明卡上的显式控件 | 0 个（只有「⌖ 从题面改」tag） | 4–5 个：提交这一步 / 提示 / 跳过 / 换题（+ 撤销一步） |
| `给我提示` 后卡片数 | 1 → 2（新 goal 卡，阶段 1） | 2 → 2（无新卡，进模型回合） |
| `退出证明卡` 后卡片数 / composer | 2 → 3；composer 被 autoTag 填成 `proof.p01-subset-refl · 阶段 2` | 不重复测（同一分类路径）；composer 全程 `""` |
| 卡片后 composer 是否被自动写 tag | 会（autoTag + localStorage 记忆） | 从不（`after-verify.json` 每步 composer 均为空） |
| 证明步骤提交后的状态 | goal 卡（阶段按旧状态机计数） | goal 卡（阶段 1，编号 tactic，可回退） |

## 说明与限制

- After 的 `after-free-text.png` 截图时模型回复仍在流式（界面显示「深度求索中」）；
  该图的判据是**卡片数与阶段不变**（2 → 2），不是模型回复内容。
- Before 侧「给我提示」的翻译器仍返回了一句提示文字，但这**不改变事实**：证明体没有变，
  阶段却 +1（对比同一张卡片里的「你还没写出步骤，所以证明体保持 sorry」）。
- 两侧题目不同（题库换代，见上）；卡片尺寸/位置受题目与聊天历史长度影响，因此截图是
  **同场景同视口**而不是逐像素对齐。
- 复现方式：两个 `DSH_HOME` + 两棵工作树 + `dsh plugin --profile web add`，headless Chrome
  158 经 CDP 操作 composer（本目录只提交证据与读数，采集脚本为一次性脚本，未入库）。
