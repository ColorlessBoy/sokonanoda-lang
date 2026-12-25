# #355 证明卡收尾回归修复：Before / After 真机证据

本 PR 修复 issue #355 的四条线（`dsh/plugins/sokonanoda-dsh`）：

| | 修复前（`origin/main` `d9ddbffb`） | 修复后（本 PR 实现提交 `35b3fe53`） |
|---|---|---|
| **对照 1（P1-A）** 证明在飞（stage 19）+ 待答选择题 `I.11.pointwise-4` 时发「继续做题」 | 又回 stage 19 证明卡；`I.11.pointwise-4` 被记 `skipped`、`issued_qid` 清空（原题丢掉） | 回 `I.11.pointwise-4` 选择题卡（`还没作答` 提示）；`issued_qid`/`skipped`/`issued_proof`/19 步 `proof_body` 全部原样 |
| **对照 2（P1-B）** 提交 `exact hwc’ a`（U+2019 弯引号） | `这一步内核不认`：`elab-unknown-identifier`，`unknown identifier hwc’` | `证明闭合` · 阶段 20：归一化成 `exact hwc' a` 后走字面通道闭合（0 次翻译），日志 `proof-normalize … curly=1` |
| **对照 3（P1-B）** 提交裸 `exact` | `这一步内核不认`：`elab-tactic-failed`「`exact` 判定失败：洞不在可填写的位置」 | 可读预检 `tactic-missing-arg · 第 20 步 · 第 33 行`：「`exact` 后面需要一个项；例如 `exact hwc' a`（结论已经由假设给出时可写 `exact <假设名>`）。」 |
| **对照 4（P1-C / P2-D）** 自然语言「证明已经在条件里了」收尾闭合 + 点【反馈】 | 闭合卡只有通用 note（translator note 丢弃、不说最后一步来源，第 20 行无高亮）；反馈消息只有空前缀 `反馈证明卡 bug（…）：` | 闭合卡 note 写明「已按你的话「证明已经在条件里了」追加：`exact hwc' a`（由你的话翻译而来）。用 `hwc' a` 收尾即可。」；第 20 行高亮；反馈消息带 `[最近输入：证明已经在条件里了；最后一步：exact hwc' a；结果：closed；diag：0]` |

> 说明：`35b3fe53` 是本 PR 的**实现提交**（`quiz-proxy.mjs` / `proof-flow.mjs` / `client.js` + 测试）；
> 文档、本报告与截图在其后的文档提交里（与仓库既有 Before/After 报告口径一致）。
> 本 PR **不改 Rust 内核**：两侧用同一份 `sokonanoda` 0.100.0（基于 `d9ddbffb` 树构建的 release 二进制）。

## 场景与方法

- **8 个隔离的 DSH Web 0.3.0-rc.2 实例**（4 组对照 × Before/After；每个实例独立 `DSH_HOME` /
  `SOKO_DSH_DATA`，全部在 `/tmp/pr355cap/` 下；端口 3981–3988；每侧一个本地 mock 翻译端口
  3991–3998；CDP 9386）。与 owner 日常 `~/.dsh` 完全隔离；截图来自真实运行的 DSH Web 整窗
  （CDP `Page.captureScreenshot`），不是 mockup。
- **两侧各自跑自己修订的插件**：
  - **Before** = `origin/main` @ `d9ddbffbcd0ab145c3aba2bafa07551d91fee3db`
    （工作树 `/tmp/pr355-before-wt`）；
  - **After** = 本 PR 实现提交 `35b3fe5315b04b4fb48336aae70a3f9d975bf29b`（工作树 = 本 worktree）。
  - 两侧内核同一份：`/Users/penglingwei/Documents/lean/sokonanoda/sokonanoda-lang/target/release/sokonanoda`
    （0.100.0，由 `82c7dcbf` / tree `d9ddbffb` 构建）。
- **起始状态**（四组相同）：`quiz/default.json` 为 2026-12-25 现场 stage 19 备份的等价种子：
  `issued_qid='I.11.pointwise-4'`（未作答、不在 `history`/`skipped`）、
  `issued_proof='set-theory/I.11/unit32-pointwise/isSup_pointwise'`、`proof_body` = 19 步真实证明体、
  `proof_done={}`、`order_mode='sequential'`。
- **stub translator**：profile 的 `opencode-go-pool` 指向脚本内本地 HTTP mock
  （`CAP_MOCK_TOKEN=capture-mock-token`，非真实凭据）；对 `proof-translate` 请求返回
  `{"step":"exact hwc' a","note":"用 hwc' a 收尾即可"}`，其余请求返回普通文本。
  对照 1/2/3 实际 0 次翻译调用；对照 4 恰 1 次。
- **动作**（每组 before/after 发同一句；页面先发 `/sokonanoda-fast-think on`）：
  1. `继续做题`
  2. `> set-theory/I.11/unit32-pointwise/isSup_pointwise · 提交这一步` + 换行 + `exact hwc’ a`（U+2019）
  3. 同上 + 换行 + `exact`
  4. 同上 + 换行 + `证明已经在条件里了`；闭合卡渲染后再**真实鼠标点击** `button[data-action="proof-feedback"]` 并截反馈气泡。
- 两侧都是 **1440×1000、zh-CN、浅色主题**；卡片比 1000px 高时截图临时拉高视口（完整显示 19–20 步与 note/动作），
  DOM 读数在 1440×1000 下采集，见 `before-verify.json` / `after-verify.json`。

## 对照 1（P1-A）：证明在飞时「继续做题」不跳过待答选择题

| Before（`d9ddbffb`）：重发 stage 19 证明卡；`I.11.pointwise-4` 进 `skipped`、`issued_qid=null` | After（`35b3fe53`）：回 `I.11.pointwise-4` 选择题卡；`issued_qid`/证明原样 |
|---|---|
| ![before 1 continue](before-1-continue.png) | ![after 1 continue](after-1-continue.png) |

- Before 卡面：`还差 1 个目标` · `set-theory/I.11/unit32-pointwise/isSup_pointwise · 阶段 19`；
  `已落 tactic` 1–19；note「接着上次的进度继续；写下一步，点【提交】。」；
  状态文件 `issued_qid=null`、`skipped` 含 `I.11.pointwise-4`、`issued_proof` 仍在、`proof_body` 19 步。
- After 卡面：`I.11.pointwise-4` 题卡（4 个选项、`给点提示 / 转证明`），正文 lead
  「这道题还没作答；先完成它，或者回「换一题」跳过。」；
  状态文件 `issued_qid='I.11.pointwise-4'`、`skipped` 不含它、`history` 没有它、
  `issued_proof='set-theory/I.11/unit32-pointwise/isSup_pointwise'`、`proof_body` 仍 19 步。
- 代码根因与修法：`cardNextFlow` 第一分支走 `--no-proof` 恢复待答 `issued_qid`；第二分支
  `advance = stateFile 存在 && !proofInFlight && (force || currentQid==='' || currentAnswered)`，
  证明在飞不推进、未答当前题只有显式「换一题/再来一题」才推进（`quiz-proxy.mjs`）。

## 对照 2（P1-B）：iPhone 弯引号 `exact hwc’ a` 归一化后闭合

| Before（`d9ddbffb`）：`elab-unknown-identifier`，`unknown identifier hwc’` | After（`35b3fe53`）：`证明闭合` · 阶段 20，第 20 步 `exact hwc' a` 高亮 |
|---|---|
| ![before 2 curly](before-2-curly.png) | ![after 2 curly](after-2-curly.png) |

- Before 诊断：`elab-unknown-identifier · 第 20 步 · 第 33 行`；正文「`exact` 判定失败：unknown identifier `hwc’`（你是不是想写 `hwc` / `hwc'` / `hc`？）」；
  输入框回填原文 `exact hwc’ a`；`proof_body` 保持 19 步。
- After：`证明闭合` · 阶段 20；`已落 tactic` 1–20（第 20 步 `exact hwc' a`，绿色高亮）；
  `proof_done[proof]=true`、`issued_proof=null`、0 次翻译；Host 日志
  `proof-normalize … curly=1` + `proof-try … lit=1 … step="exact hwc' a"`。
- 修法：`normalizeProofInput` 只映射 `‘’`→`'`、`“”`→`"`（指令进入字面/预检/翻译前先归一化；
  翻译器回传 `step` 也防御性归一化，记 `proof-normalize … source=translator` 日志）。

## 对照 3（P1-B）：裸 `exact` 的可读预检诊断

| Before（`d9ddbffb`）：`elab-tactic-failed`「洞不在可填写的位置」 | After（`35b3fe53`）：`tactic-missing-arg · 第 20 步 · 第 33 行` + 示例 |
|---|---|
| ![before 3 bare](before-3-bare.png) | ![after 3 bare](after-3-bare.png) |

- Before：`这一步内核不认`；诊断 `elab-tactic-failed · 第 20 步 · 第 33 行` 正文
  「`exact` 判定失败：洞不在可填写的位置」；输入框回填 `exact`；`proof_body` 保持 19 步。
- After：`这一步内核不认`；诊断 `tactic-missing-arg · 第 20 步 · 第 33 行` 正文
  「`exact` 后面需要一个项；例如 `exact hwc' a`（结论已经由假设给出时可写 `exact <假设名>`）。」；
  note「这一步没有通过预检（未调用翻译器）；按诊断改一下再提交，证明体保持在上一步。」；
  0 次翻译、`proof_body` 保持 19 步（`line` 映射成合成证明文件行号，与内核诊断同口径）。

## 对照 4（P1-C / P2-D）：自然语言收尾闭合透明化 + 反馈现场摘要

| Before（`d9ddbffb`）：通用闭合 note，第 20 行无高亮 | After（`35b3fe53`）：note 明示翻译来源 + translator note；第 20 行高亮 |
|---|---|
| ![before 4 closure](before-4-closure.png) | ![after 4 closure](after-4-closure.png) |

- Before 卡面：`证明闭合` · 阶段 20；note 仅「证明闭合！点【继续做题】回选择题，或【换题】再来一道证明题。」；
  第 20 行 `exact hwc' a` 与其他 19 行同色（无 `data-tactic-latest`）；1 次 `proof-translate` 调用；
  `translator note`「用 hwc' a 收尾即可」未出现在卡面。
- After 卡面：note「证明闭合！已按你的话「证明已经在条件里了」追加：`exact hwc' a`（由你的话翻译而来）。
  用 `hwc' a` 收尾即可。点【继续做题】回选择题，或【换题】再来一道证明题。」；
  第 20 行带 `data-tactic-latest="1"` / `.dslc-tactic-row-latest` 绿色高亮；1 次翻译调用（与 Before 同）。
  `payload.lastInput='证明已经在条件里了'`。

| 点闭合卡【反馈】后的用户消息：Before 只有空前缀 | After：自动附最小现场摘要 |
|---|---|
| ![before 4 feedback](before-4-feedback.png) | ![after 4 feedback](after-4-feedback.png) |

- Before 气泡：`反馈证明卡 bug（set-theory/I.11/unit32-pointwise/isSup_pointwise，阶段 20）：`
  （正文为空，主模型只能翻日志）。
- After 气泡：`反馈证明卡 bug（set-theory/I.11/unit32-pointwise/isSup_pointwise，阶段 20）：[最近输入：证明已经在条件里了；最后一步：exact hwc' a；结果：closed；diag：0]`
  （仍是一键发送，经同一条 composer 路径；摘要只含元数据，不含题面/目标/提示/诊断正文；
  最近输入取输入框草稿 › `payload.lastInput` › `payload.draft`，截断 60/80 字并压成单行）。

## 机器读数

DOM 读数取自每张卡渲染完成后、点击反馈前（`before-4-feedback` 的反馈气泡另读）；完整原始读数见
`before-verify.json` / `after-verify.json`（`checks` 15/15、17/17 全 ✓；`failures` 均为空）。

| 读数 | 对照 1 Before | 对照 1 After | 对照 2 Before | 对照 2 After | 对照 3 Before | 对照 3 After | 对照 4 Before | 对照 4 After |
|---|---|---|---|---|---|---|---|---|
| 卡种 / 状态 | `goal` / `open` | `question` | `goal` / `rejected` | `goal` / `closed` | `goal` / `rejected` | `goal` / `rejected` | `goal` / `closed` | `goal` / `closed` |
| 阶段 | 19 | —（题卡） | 19 | 20 | 19 | 19 | 20 | 20 |
| 题号 / 选项数 | — | `I.11.pointwise-4` / 4 | — | — | — | — | — | — |
| `已落 tactic` 行数 / 高亮行 | 19 / 0 | — | 19 / 0 | 20 / 1（第 20） | 19 / 0 | 19 / 0 | 20 / 0 | 20 / 1（第 20） |
| 诊断 code · 位置 | — | — | `elab-unknown-identifier` · 第 20 步 · 第 33 行 | — | `elab-tactic-failed` · 第 20 步 · 第 33 行 | `tactic-missing-arg` · 第 20 步 · 第 33 行 | — | — |
| `issued_qid` | `null` | `I.11.pointwise-4` | `I.11.pointwise-4` | `I.11.pointwise-4` | `I.11.pointwise-4` | `I.11.pointwise-4` | `I.11.pointwise-4` | `I.11.pointwise-4` |
| `I.11.pointwise-4` ∈ `skipped` | **true** | **false** | false | false | false | false | false | false |
| `issued_proof` | 证明 id（在飞） | 证明 id（在飞，body 19） | 证明 id | `null`（已闭合） | 证明 id | 证明 id | `null` | `null` |
| `proof_body` 步数 / `proof_done` | 19 / 未完成 | 19 / 未完成 | 19 / 未完成 | 0 / true | 19 / 未完成 | 19 / 未完成 | 0 / true | 0 / true |
| `proof-translate` 调用次数 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 |
| 闭合卡 note 含 translator note / 来源 | — | — | — | — | — | — | 否 / 否 | 是 / 是 |
| 反馈气泡 | — | — | — | — | — | — | 空前缀 | `[最近输入：…；最后一步：…；结果：closed；diag：0]` |
| 回合耗时（墙钟，含引擎查询/判卷） | ≈6.8s | ≈3.6s | ≈6.1s | ≈5.7s | ≈6.0s | ≈4.4s | ≈5.7s | ≈5.7s |

### 原始日志切片

对照 1 After（Host 日志：回题目卡 `qid=I.11.pointwise-4`）：

```text
route=card:next model=quiz-auto … lastUser="继续做题"
card fp=… kind=next chars=24 card=1 qid=I.11.pointwise-4 1010ms
```

对照 1 Before（同一动作回证明卡 `kind=next chars=0`，状态 `issued_qid=null`、`skipped` 含该题）：

```text
route=card:next model=quiz-auto … lastUser="继续做题"
card fp=… kind=next chars=0 card=1 3895ms
```

对照 2 After（`proof-normalize` + 字面通道 0 翻译）：

```text
proof-normalize id=set-theory/I.11/unit32-pointwise/isSup_pointwise curly=1 requestId=…#19#1
proof-try id=… requestId=…#19#1 attempt=0 lit=1 ms=… step="exact hwc' a"
```

对照 2 Before：

```text
proof-try-rejected id=… attempt=0 ms=… diag=elab-unknown-identifier:`exact` 判定失败：unknown identifier `hwc’`（你是不是想写 `hwc` / `hwc'` / `hc`…）
```

对照 3 Before / After：

```text
proof-try-rejected id=… attempt=0 ms=… diag=elab-tactic-failed:`exact` 判定失败：洞不在可填写的位置
proof-try-rejected id=… attempt=0 ms=1 diag=tactic-missing-arg:`exact` 后面需要一个项；例如 `exact hwc' a`（结论已经由假设给出时可写 `exact <假设名>`）
```

对照 4 After（自然语言 1 次翻译后闭合；第 20 行高亮由 DOM `data-tactic-latest="1"` 读出）：

```text
route=card:proof-step … lastUser="> set-theory/I.11/unit32-pointwise/isSup_pointwise · 提交这一步 证"
proof-try id=… requestId=…#19#1 attempt=1 lit=0 ms=6 step="exact hwc' a"
card fp=… kind=goal chars=0 card=1 3185ms
```

## 引擎复现与 19 步 + `exact hwc' a` 判卷

`engine-repro.txt` 记录（同一 stage 19 备份状态副本）：

- `next --advance --no-lesson`（旧 `cardNextFlow` 第二分支实际走的引擎调用）→
  `kind=proof reason=resume-proof stage=19`，`issued_qid=None`，`skipped` 含 `I.11.pointwise-4`；
- `next --no-proof --no-lesson`（新第一分支的引擎调用）→
  `kind=question question="I.11.pointwise-4" reason=resume`，`issued_qid` 保留、
  `skipped` 不含它、`issued_proof` 保留、`proof_body` 仍 19 步；
- `scripts/soko grade --root courses/set-theory <19 步 + exact hwc' a 的合成证明文件> --json`
  → exit 0，`decl.checked isSup_pointwise`（`composeProofFile` 追加的尾部 `sorry` 只报冗余 warning）。

## 复跑与测试

```bash
# 真机 Before/After（需要 dsh、Chrome；Before 工作树自动建在 /tmp/pr355-before-wt）
node reports/2026-12-25-proof-closing-fix/capture.mjs

# 插件契约（fresh kernel；本机缓存二进制早于 #354 内核改动，必须用仓库当前树构建的二进制）
SOKONANODA_BIN=<repo-build>/sokonanoda node dsh/plugins/sokonanoda-dsh/test/run.mjs
# → host 92 / client 84 / proof 54 / proof-next 4 / preflight 4，全部 fail 0
```

- `node dsh/plugins/sokonanoda-dsh/test/run.mjs` → **EXIT:0**（host 92/92、client smoke 84/84、
  proof 54/54、proof-next 4/4、preflight 4/4）。
- `node reports/2026-12-25-proof-closing-fix/capture.mjs` → **ALL CHECKS PASSED**（Before 15/15、
  After 17/17、`compare-*` 4 组全 ✓）。
- `python3 scripts/docs-lint.py` ✓ · `python3 scripts/status-lint.py` ✓。
