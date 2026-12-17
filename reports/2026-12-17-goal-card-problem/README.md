# #324 过程卡保留题目：Before / After 真机证据

用户（2026-12-17）收到 `surjective_of_rightInverse` 的 proof 卡后问：

> 「证明卡的过程卡片能把题目都保留吗」

main（`adfb74f4d`）的 goal 卡（open/rejected/note/hint/closed/skipped）只有 `problem`（id）、
阶段、已落 tactic、目标、诊断；题面（出处 / 干净标题 / 定理声明）只在初始 proof 卡上有，
提交一步后做题做到一半就看不到在证哪条定理。本 PR 让所有 goal 卡保留同一份题面。

## 场景与方法

- **两个隔离的 DSH Web 0.3.0-rc.2 实例**（`DSH_HOME` / `SOKO_DSH_DATA` 各自独立，端口
  3971 / 3972，CDP 9345），只把 `sokonanoda-dsh` 插件分别 link 到两侧工作树；与 owner
  日常 `~/.dsh` 完全隔离。两侧使用**同一份仓库构建内核** `target/debug/sokonanoda`。
- **只换修订**：
  - **Before** = `origin/main` @ `00d0a2204e0bb330474cceb86ffd2b603a94a233`；
  - **After** = 本 PR 实现 commit `6294a309915bf4bb661082fb904a3e09cb760d8c`。
- **同一场景、同一道题、同一 UI 状态**：两侧起服前都写入同一份**做到一半**的引擎 state
  （`issued_proof=set-theory/I.2/unit07-functions/surjective_of_rightInverse`、
  `proof_body=['intro y']`、`proof_stage=1`——即已接受第一步后的 goal 卡状态）；页面里都发
  `/sokonanoda-fast-think on` → `证明题 set-theory/I.2/unit07-functions/surjective_of_rightInverse`
  （引擎 `proof-next --id` 恢复出阶段 1 的 goal 卡，不调用翻译器，两侧确定性一致）。
  两侧都是 **1440×1000、中文（zh-CN）、浅色主题**。
- 截图是**真实运行的 DSH Web 整窗画面**（CDP `Page.captureScreenshot`），不是 mockup；
  DOM 读数、引擎 state 与截图来自同一次运行，原始数据在 `before-verify.json` /
  `after-verify.json`（各 8 / 12 条断言全部 true，`failures: []`）。

## Before / After

| Before（`00d0a220`）：goal 卡只有状态 / 阶段 / 已落 tactic / 目标 / 诊断，看不到在证哪条定理 | After（`6294a309`）：状态头下方、已落 tactic 之前出现出处 / 干净标题 / 定理声明 |
|---|---|
| ![before goal card](before-goal-card.png) | ![after goal card](after-goal-card.png) |

Before 卡面从 chip「还差 1 个目标」直接跳到题号 +「阶段 1」，随后是「已落 tactic」；
看不到标题、出处或声明。After 卡面在同一个位置依次显示：

1. `出处：courses/set-theory/units/I.2/unit07-functions.sokonanoda:145`
2. `右逆 ⇒ 满射（另一半同样要选择公理）。这条是第 6 题要用的引理`
3. Lean 高亮的声明块
   `theorem surjective_of_rightInverse (α β : Type) (f : α → β) (g : β → α)`
   `(h : Function.RightInverse α β g f) : Function.Surjective α β f`

之后仍是原来的「已落 tactic / 目标 / 输入框 / 动作按钮」，卡面不含 `solution` 或课程提示原文。

## 机器读数（`before-verify.json` / `after-verify.json`）

| 读数 | Before（`00d0a220`） | After（`6294a309`） |
|---|---|---|
| 卡片 kind | `goal` | `goal` |
| 状态头（`.dslc-proof-head`） | `还差 1 个目标` · `…/surjective_of_rightInverse · 阶段 1` | 同左（不变） |
| `.dslc-proof-source` 数 / 文本 | **0** / 空 | **1** / `出处：courses/set-theory/units/I.2/unit07-functions.sokonanoda:145` |
| `.dslc-heading` 数 / 文本 | **0** / 空 | **1** / `右逆 ⇒ 满射（另一半同样要选择公理）。这条是第 6 题要用的引理` |
| `.dslc-statement` 数 / 文本 | **0** / 空 | **1** / 含 `theorem surjective_of_rightInverse`，无 `:= by` / `sorry` |
| 卡面是否含 `出处` | 否 | 是 |
| 卡面是否泄漏 solution / `soko:hint` | 否 | 否 |
| 题面块顺序（文档序） | `source=-1 heading=-1 statement=-1` | `head=1 < source=4 < heading=5 < statement=6 < tactics=17` |
| 已落 tactic / 目标数 / 控件 | `intro y` / 1 个目标 / `提交这一步,提示,换题,反馈` | 同左（不变） |
| 引擎 state | `issued_proof=surjective_of_rightInverse`、`proof_body=['intro y']`、阶段 1 | 同左（不变） |

`before-verify.json` / `after-verify.json` 的 `checks` 为逐条断言的布尔结果（全部 true，
`failures: []`）；两份读数都记录了 `beforeRevision` / `afterRevision`、`dshVersion`、
`kernel`、`viewport`、`locale`、`theme`。

## 复跑

```bash
# 需要：DSH CLI、仓库构建内核（cargo build -p sokonanoda-cli --bin sokonanoda）、
# Playwright 缓存的 chrome-headless-shell、以及 origin/main 已被 fetch
cargo build -p sokonanoda-cli --bin sokonanoda --locked
node reports/2026-12-17-goal-card-problem/capture.mjs
```

脚本会在 `/tmp/pr324-before-wt` 创建/复用 `origin/main` 的分离工作树，在
`/tmp/pr324cap-capture` 起两个隔离实例并采集。可用 `PR324_BEFORE_WT` / `PR324_CAP` /
`CHROME` / `DSH_BIN` / `SOKONANODA_BIN` 覆盖。
