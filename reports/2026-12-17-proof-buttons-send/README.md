# #325 证明卡按钮全部自动发送 + 「提交」文案：Before / After 真机证据

用户（2026-12-17）：

> 1. 「证明题卡里的所有按钮，能不能自动发送？『反馈』和『继续做题』没有自动发送；『提交这一步』有自动发送。」
> 2. 「『提交这一步』简化成『提交』」

main 的 proof / goal 卡里，【反馈】点下去只把 `反馈证明卡 bug（<id>，阶段 N）：` 填进输入框、
还要学习者再按一次发送；按钮文案仍是「提交这一步」。本 PR 让所有证明卡按钮点一下自动发送
（统一 `sendProofAction` = composer `setDraft` + `submit`），并把按钮文案简化为「提交」
（协议 tag 仍是 `> <id> · 提交这一步`）。

## 场景与方法

- **两个隔离的 DSH Web 0.3.0-rc.2 实例 / 场景**（`DSH_HOME` / `SOKO_DSH_DATA` 各自独立）：
  proof 场景用端口 3971 / 3972，goal 场景用 3973 / 3974，CDP 9345；只把 `sokonanoda-dsh`
  插件分别 link 到两侧工作树；与 owner 日常 `~/.dsh` 完全隔离。两侧使用**同一份仓库构建内核**
  `target/debug/sokonanoda`。
- **只换修订**：
  - **Before** = `origin/main` @ `6d6df65bd4ab90a8003a90fc7f32e2a3d124dc30`（与本 PR 分支的 merge-base）；
  - **After** = 本 PR 实现 commit `3bd8711b96353f842557b2a3819b081b1bce74e2`。
- **两个场景、同一套动作**：
  - **proof 卡**：不种 state，`/sokonanoda-fast-think on` → `证明题 set-theory/I.2/unit07-functions/surjective_of_rightInverse`
    （引擎 `proof-next --id` 发 stage 0 的 proof 卡）；
  - **goal 卡**：两侧起服前写入同一份**做到一半**的引擎 state（`issued_proof=set-theory/I.2/unit07-functions/surjective_of_rightInverse`、
    `proof_body=['intro y']`、阶段 1）→ 恢复成阶段 1 的 goal 卡；
  - 卡片里都做一次**真鼠标点击** `button[data-action="proof-feedback"]`（CDP `Input.dispatchMouseEvent`），
    用于对比点击后的行为。
  - 两侧都是 **1440×1000、中文（zh-CN）、浅色主题**。
- 截图是**真实运行的 DSH Web 整窗画面**（CDP `Page.captureScreenshot`），不是 mockup；
  DOM 读数、引擎 state 与截图来自同一次运行，原始数据在 `before-verify.json` / `after-verify.json`
  （19 条断言全部 true，`failures: []`）。

## Before / After

### 1. proof 卡：按钮文案与题面提示

| Before（`6d6df65b`）：按钮「提交这一步」，提示「点【提交这一步】」 | After（`3bd8711b`）：按钮「提交」，提示「点【提交】」 |
|---|---|
| ![before proof card](before-proof-card.png) | ![after proof card](after-proof-card.png) |

### 2. proof 卡点【反馈】：只填输入框 vs 点一下直接发送

| Before（`6d6df65b`）：点【反馈】只把前缀填进输入框，聊天里没有发出消息 | After（`3bd8711b`）：点【反馈】直接发出反馈消息，输入框清空，主模型开始处理 |
|---|---|
| ![before proof feedback](before-proof-feedback.png) | ![after proof feedback](after-proof-feedback.png) |

### 3. goal 卡（阶段 1）：按钮文案与提示

| Before（`6d6df65b`）：按钮「提交这一步」，提示「点【提交这一步】」 | After（`3bd8711b`）：按钮「提交」，提示「点【提交】」 |
|---|---|
| ![before goal card](before-goal-card.png) | ![after goal card](after-goal-card.png) |

### 4. goal 卡点【反馈】：带阶段段；只填输入框 vs 点一下直接发送

| Before（`6d6df65b`）：点【反馈】只填输入框 `反馈证明卡 bug（…，阶段 1）：` | After（`3bd8711b`）：点【反馈】直接发出带阶段段的反馈消息，输入框清空 |
|---|---|
| ![before goal feedback](before-goal-feedback.png) | ![after goal feedback](after-goal-feedback.png) |

## 机器读数（`before-verify.json` / `after-verify.json`）

| 读数 | Before（`6d6df65b`） | After（`3bd8711b`） |
|---|---|---|
| proof 卡 `proof-submit` 按钮文本 | `提交这一步` | `提交` |
| proof 卡是否含 `提交这一步` | 是（按钮 + ask） | 否 |
| proof 卡 ask | `…点【提交这一步】内核判完回目标卡；点【提示】看课程提示。` | `…点【提交】内核判完回目标卡；点【提示】看课程提示。` |
| goal 卡 `proof-submit` 按钮文本 | `提交这一步` | `提交` |
| goal 卡 note | `接着上次的进度继续；在卡片里写下一步，点【提交这一步】。` | `接着上次的进度继续；在卡片里写下一步，点【提交】。` |
| feedback title | 含「主模型」 | 含「直接发送」「主模型」 |
| proof 点反馈后 composer | `反馈证明卡 bug（set-theory/I.2/unit07-functions/surjective_of_rightInverse）：` | 空 |
| proof 点反馈后已发送用户消息（`[data-message-bubble]`） | 0 条 | 1 条，含 `反馈证明卡 bug（set-theory/I.2/unit07-functions/surjective_of_rightInverse）：` |
| goal 点反馈后 composer | `反馈证明卡 bug（…，阶段 1）：` | 空 |
| goal 点反馈后已发送用户消息 | 0 条 | 1 条，含 `反馈证明卡 bug（…，阶段 1）：` |
| 引擎 state（两侧） | proof：`issued_proof=…`、`proof_body=[]`；goal：`issued_proof=…`、`proof_body=['intro y']`、阶段 1 | 同左（反馈不调引擎、不判分、不推进） |

`before-verify.json` / `after-verify.json` 的 `checks` 为逐条断言的布尔结果（全部 true，
`failures: []`）；两份读数都记录了 `beforeRevision` / `afterRevision`、`dshVersion`、
`kernel`、`viewport`、`locale`、`theme`。

## 复跑

```bash
# 需要：DSH CLI、仓库构建内核（cargo build -p sokonanoda-cli --bin sokonanoda --locked）、
# Playwright 缓存的 chrome-headless-shell、以及 origin/main 已被 fetch
cargo build -p sokonanoda-cli --bin sokonanoda --locked
node reports/2026-12-17-proof-buttons-send/capture.mjs
```

脚本会在 `/tmp/pr325-before-wt` 创建/复用 merge-base 的分离工作树，在
`/tmp/pr325cap-capture` 起隔离实例并采集。可用 `PR325_BEFORE_WT` / `PR325_CAP` /
`CHROME` / `DSH_BIN` / `SOKONANODA_BIN` 覆盖。
