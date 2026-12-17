# #302 证明卡不剧透 + 内联 SVG 图标 + 去掉重复「跳过」：Before / After 真机证据

用户反馈（2026-12-14）：① 证明卡一出来就把「思路/关键件」全暴露了；② 按钮用的是
常规 emoji（✅ 💡 ⏭️ 🔄 ↩️），应该用更精致的 icon；③「跳过」与「换题」语义重复，
卡面只留一个。

## 场景与方法

- **两个隔离的 DSH Web 实例**（`DSH_HOME` / `SOKO_DSH_DATA` 各自独立，端口 3991 /
  3992），只把 `sokonanoda-dsh` 插件分别 link 到两侧工作树；与 owner 日常 `~/.dsh`
  完全隔离。DSH 版本 `0.3.0-rc.2`，同一台机器。
- **只换修订**：
  - **Before** = `origin/main` @ `b0850ca4`（`git worktree add --detach /tmp/pr302-before-wt origin/main`）；
  - **After** = 本 PR 分支 `fix/proof-card-hints-icons` @ `a0c84bb6`（已并入 `b0850ca4`）。
- **同一场景、同一道题**：两侧都从全新会话 + 全新 quiz 状态开始；用 headless
  Chrome 158（CDP）打开带 token 的页面 → 发送 `/sokonanoda-fast-think on` →
  发送 `证明题 set-theory/I.1/unit104-classical/not_forall_imp_exists`（显式题号，
  题库同一道题；该题 `title`/`gloss` 含「思路/关键件」）。做题回合走本地快路径，
  不调用模型；两侧都是 **1440×1000、中文（zh-CN）、浅色主题**。
- 截图是**真实运行的 DSH Web 整窗画面**（`Page.captureScreenshot`），不是 mockup；
  DOM 读数与截图来自同一次运行，原始数据在 `before-verify.json` / `after-verify.json`。

## Before / After

### 1. 证明卡默认态（同题 `not_forall_imp_exists`，1440×1000，浅色，中文）

| Before（`b0850ca4`）：标题带「思路/关键件」+ gloss 整段提示 + 4 个 emoji 按钮（含「跳过」） | After（`a0c84bb6`）：干净标题、无 gloss 提示、3 个内联 SVG 图标按钮 |
|---|---|
| ![before proof card](before-proof-card.png) | ![after proof card](after-proof-card.png) |

Before 卡面直接显示：标题「见证提取（…）。**思路**：用 `Classical.byContradiction`；
假设"不存在 P 的点"，则每个点都 `¬ P`，与前提冲突。**关键件**：`Classical.b…`」，
外加 gloss 段「练习 6（L 类，旗舰二）：… 思路：… 关键件：`Classical.byContradiction` ·
`Exists.intro`（写全 ✓）· 把假设当函数作用」。After 卡面只剩首句标题「见证提取
（¬ (∀x, ¬ P x) ⇒ ∃x, P x）」——与初始目标一致——没有任何「思路/关键件」字样，
gloss 段不存在。

按钮对照（同一次运行的 DOM 读数）：

| 控件 | Before | After |
|---|---|---|
| 提交这一步 | `✅ 提交这一步`（0 个 svg） | `提交这一步`（1 个内联 `<svg>`） |
| 提示 | `💡 提示`（0 个 svg） | `提示`（1 个内联 `<svg>`） |
| 跳过 | `⏭️ 跳过` | **不存在**（旧 tag 仍兼容，只是不再提供按钮） |
| 换题 | `🔄 换题`（0 个 svg） | `换题`（1 个内联 `<svg>`） |
| 卡面 emoji 字符 | `✓✅💡🔄`（另有 `⏭️` 拆出的 `⏭`+VS16） | 无 |

### 2. 提示只在显式【提示】动作里给（After 点【提示】）

| After：点【提示】后出现的提示卡（未点前卡面不显示） |
|---|
| ![after hint](after-hint.png) |

After 点【提示】才出现新目标卡；本题**没有三层课程 hints**，引擎按既有回退给出
gloss，并如实写「这题没有课程提示。可以按『目标形态』从下面这句话想起：…」。
即：默认卡面不剧透，**只有用户明确点【提示】** 才看到提示内容（与 #299 的
`proof-hint` 动作同一条路，`hints` 仍只由 `proof-hint` 返回）。

## 机器读数（`before-verify.json` / `after-verify.json`）

| 读数 | Before（`b0850ca4`） | After（`a0c84bb6`） |
|---|---|---|
| 卡片标题（`.dslc-heading`） | 含「思路：… 关键件：`Classical.b…`」（且被 80 字截断） | `见证提取（¬ (∀x, ¬ P x) ⇒ ∃x, P x）` |
| gloss 段（`.dslc-plain`）数 | 1（含完整思路/关键件） | 0 |
| 卡面是否含「思路」/「关键件」/「把假设当函数作用」 | 是 / 是 / 是 | 否 / 否 / 否 |
| 按钮 `data-action` 序列 | `proof-submit, proof-hint, proof-skip, proof-swap` | `proof-submit, proof-hint, proof-swap` |
| 每个按钮的内联 `<svg>` 数 | 0, 0, 0, 0 | 1, 1, 1 |
| 卡面 `<svg>` 总数 | 0 | 3 |
| 卡面 emoji 字符 | `✓✅💡🔄` | 空 |
| 点【提示】前卡面显示提示内容 | 是（默认就显示） | 否 |
| 点【提示】后 `.dslc-fence` 数 | — | 1 → 2（新目标卡含提示/回退句） |

`before-verify.json` / `after-verify.json` 的 `checks` 为 22 条断言的逐条结果
（全部 true，`failures: []`）；两份读数都记录了 `beforeRevision` / `afterRevision`、
`dshVersion`、`viewport`、`locale`、`theme` 与内核路径。

## 复跑

```bash
# 需要：DSH CLI、Playwright 缓存的 chrome-headless-shell、以及 origin/main 已被 fetch
# 首次跑前先建基线工作树 + 仓库内核（发题走 Python 引擎，提交步骤才用内核）：
git worktree add --detach /tmp/pr302-before-wt origin/main
cargo build -p sokonanoda-cli --locked
node reports/2026-12-16-proof-card-no-spoiler/capture.mjs
```

脚本会自动建两个隔离 `DSH_HOME`（`/tmp/pr302cap-capture`，脚本结束即清理进程序；
`MRA_RELAY_TOKEN` 读本机 `~/.dsh/.credentials.yaml` 只用于会话创建，不落盘到仓库）。
环境变量可改：`PR302_BEFORE_WT` / `PR302_CAP` / `CHROME` / `DSH_BIN` /
`SOKONANODA_BIN`。

## 说明与限制

- 两侧截图都是**同一窗口**（1440×1000）；Before 会话头显示「已完成，用时 7 秒」、
  After 显示「已完成，用时 6 秒」，左上会话标题因首句不同而略不同（Before 取到
  「…not_forall…」）；卡片位置、字号、主题、语言一致，比较的是卡面内容与控件。
- 两侧的「1 轮 1 步」计数一致（发题本身不产生步骤）；After 点【提示】后是「2 轮 2 步」。
- 本题 `not_forall_imp_exists` 无三层课程 `hints`，所以点【提示】走的是引擎既有
  gloss 回退路径（note 如实说明「这题没有课程提示」）；三层 hints 的路径由
  `test/proof.test.mjs` 的显式动作用例覆盖。
- 题库 519 道里有 61 道 `title` 含「思路/关键件」（正则截断后无残留）；其中 12 道
  `title` 本身纯是提示，After 卡面不再有标题行（仍有题号、出处、statement 与目标）——
  这是有意取舍：宁可少一行标题，也不把提示当标题下发。
- 低层契约（payload 不带 `prompt`/`gloss`、`title` 截断、无 emoji、每个按钮 1 个
  `<svg>`、`跳过` 控件不存在）另由 `courses/set-theory/knowledge/test_learning_path.py`
  与 `dsh/plugins/sokonanoda-dsh/test/{proof,client.smoke}.mjs` 钉住；本报告只补
  「用户在真实 DSH Web 里看到什么」这一层。
