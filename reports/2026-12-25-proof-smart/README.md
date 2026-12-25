# #357 证明卡「聪明一档」（A 意图路由 / B 自然语言可靠性 / C 目标导向助教）：Before / After 真机证据

本目录是 issue **#357**（[证明卡快思考「聪明一档」方案](https://github.com/ColorlessBoy/sokonanoda-lang/issues/357)）的
Before / After 真机对照证据，**两侧均已采集**（同一次运行，`capturedAt=2026-12-25T06:44:55.219Z`）。

- **Before** = `origin/main` @ `62d41d99`（已含 #354/#355/#356；干净基线工作树 `/tmp/pr357-before-wt`）。
- **After** = `ac3c7940`（`c413d1cb` engine/backend + `ac3c7940` plugin/client/tests；工作树 = 本 worktree）。
  采集时 runtime 代码干净；`afterWorktreeDirty` 只剩 8 个文档/报告路径（`STATUS.md`、`dsh/README.md`、`dsh/plugins/sokonanoda-dsh/README.md`、
  `docs/proof-track.md`、`docs/quiz-core.md`、`skills/sokonanoda-teacher/SKILL.md`、`docs/proof-smart.md`、`reports/2026-12-25-proof-smart/`）。
- **本 PR 不改 Rust 内核**：两侧同一份 `sokonanoda 0.100.0`
  （`/Users/penglingwei/Documents/lean/sokonanoda/sokonanoda-lang/target/release/sokonanoda`）；两侧各自跑自己修订的
  **plugin JS + `courses/set-theory/knowledge/engine.py`**。
- **检查计数**：`before-verify.json` **38/38 ✓**（27 条 `before-*` + 11 条 `compare-*`）、
  `after-verify.json` **47/47 ✓**（36 条 `after-*` + 11 条 `compare-*`）；两边 `failures=[]`，合计 74 条唯一检查全 ✓。

## 场景总表

同一个种子、同一句话、同一套 mock；Before/After 各起一组隔离的 DSH Web 实例。

| # | 场景 | 种子 | 动作 | Before（`62d41d99`，实测） | After（`ac3c7940`，实测） |
|---|---|---|---|---|---|
| a1 | `a1-continue` | 证明在飞 stage 19 + 待答 `I.11.pointwise-4` | `继续做题` | 返回 `I.11.pointwise-4` 题卡；lead 只有「这道题还没作答；先完成它，或者回「换一题」跳过。」；`issued_qid`/证明 19 步保持；0 翻译 | 返回同一题卡，**lead 追加**「证明进度已保留在第 19 步；做完这题说「回到证明」可继续。」；`issued_qid`/`skipped`/证明 19 步保持；intent=`continue`；0 翻译 |
| a2 | `a2-next` | 证明在飞 stage 19，无待答题 | `下一题` | **resume stage-19 证明 goal 卡**（`还差 1 个目标`，19 行）；状态不变；0 翻译 | 返回**下一道选择题题卡 `I.1.subset-1`**（4 选项）；`issued_qid=I.1.subset-1`、`skipped=[]`、证明 19 步保持；intent=`next-choice`；0 翻译 |
| a3 | `a3-swap` | 证明在飞 stage 19 + 待答 `I.11.pointwise-4` | `换一题` | 仍 resume stage-19 证明 goal 卡；待答 `I.11.pointwise-4` **原样**（不在 `skipped`、`issued_qid` 保持）；0 翻译 | **跳过待答题**：`skipped=['I.11.pointwise-4']`，发**下一道选择题题卡 `I.11.pointwise-1`**；`issued_qid=I.11.pointwise-1`、证明 19 步保持；intent=`force-next-choice`；0 翻译 |
| a4 | `a4-hint` | 证明在飞 stage 19 | `提示` | **落到慢模型**：无卡片，通用 mock 回复「这是慢模型的通用回复（capture mock）。」；不写盘；0 翻译 | 返回 hint goal 卡（chip `课程提示`，status `note`）：3 条课程提示（思路/目标形态/关键件）+ 折叠的 `details[data-hint-suggestion="1"]`（summary `可选下一步（1 步） · 先按课程提示想；需要时展开`），内含已验证 `exact hwc' a` + `[data-action="proof-use-suggestion"]`【确认闭合】；真实点击 summary 后展开可见；0 写盘、0 翻译、0 慢模型；intent=`hint` |
| a5 | `a5-resume` | 证明在飞 stage 19 + 待答 `I.11.pointwise-4` | `回到证明` | **落到慢模型**：无卡片，通用 mock 回复；状态不变（`issued_qid` 仍 `I.11.pointwise-4`、证明 19 步）；0 翻译 | 返回 stage-19 打开态 goal 卡（`还差 1 个目标`，19 行；note「已回到证明（第 19 步，1 个目标待证）…」）；`issued_qid=I.11.pointwise-4` 保持、证明 19 步；intent=`resume-proof`；0 翻译 |
| c1 | `c1-next-close-reopen` | 证明在飞 stage 19，无待答题 | `下一步` → 点【确认闭合】→ 点【撤销闭合】 | **落到慢模型**：无卡片，通用 mock 回复；无任何 suggestion/consult 标记；状态不变；0 翻译 | 第一步返回只读 consult 卡（chip `下一步建议`，`data-consult-kind="next"`；note「还差 1 个目标…可选下一步：`exact hwc' a`（这一步可以闭合）——假设…」+ `[data-suggestion="1"]` +【确认闭合】），只写 ephemeral `proof_pending_suggestion`、证明 19 步；真实点击【确认闭合】→ stage 20 闭合（20 行、第 20 行 `data-tactic-latest="1"`、`last_proof_close(20)`、history mark-proof ×1、`[data-action="proof-reopen"][data-reopen="19"]`）；真实点击【撤销闭合】→ 回到 stage 19 打开态（`proof_done` 清除、body 19、`last_proof_close=null`、mark-proof 回滚为 0、输入框回归）；全程 0 翻译、0 慢模型 |
| b1 | `b1-claim` | 证明在飞 stage 19 | `> <id> · 提交这一步` + 换行 + `证明已经在条件里了` | **1 次翻译调用** → 翻译器给 `exact hwc' a` → 闭合 stage 20；note 是 #355 的翻译说明（「已按你的话…追加…由你的话翻译而来」）；**没有** `data-close-origin`、**没有**【撤销闭合】按钮；`last_proof_close` 不存在 | **0 次翻译调用**（`proof-advisor generated=2 verified=2 closes=2`）→ advisor 直接闭合 stage 20；note「证明闭合！你说「证明已经在条件里了」——假设 `hwc'` 对 `a` 正好给出目标 `r (w a) (c a)`。；已追加：`exact hwc' a`（已验证；0 次翻译）。可按【撤销闭合】回到第 19 步，或【继续做题】。」；`data-close-origin="claim"`；按钮顺序 `继续做题 / 撤销闭合 / 换题 / 反馈`（`data-reopen="19"`）；状态闭合 + `last_proof_close(20)` + mark-proof ×1、20 行且第 20 行高亮；真实点击【撤销闭合】→ stage 19 打开态、`last_proof_close` 清除、mark-proof 回滚为 0 |
| b2 | `b2-question` | 证明在飞 stage 19 | 同上 tag，body = `证完了吗？` | **1 次翻译调用** → 翻译器给 `exact hwc' a` → **把证明闭合了（误写盘）**：stage 20 closed，note「已按你的话「证完了吗？」追加…」；`proof_done=true`、body 清空、history mark-proof ×1 | **0 次翻译调用**、**不闭合**：返回只读 consult/check 卡（chip `检查结果`，`data-consult-kind="check"`；note「还差 1 个目标（当前目标：`r (w a) (c a)`）；证明还没闭合。 可选下一步：`exact hwc' a`（可以闭合）。」+【确认闭合】建议块，但**未自动应用**）；`proof_body` 保持 19、`proof_done={}`、无 `last_proof_close`、无 mark-proof；仅写 ephemeral `proof_pending_suggestion`；intent=`question` |
| b3 | `b3-bare-exact` | 证明在飞 stage 19 | 同上 tag，body = `exact` | 0 翻译；rejected goal 卡；诊断 `tactic-missing-arg · 第 20 步 · 第 33 行`；输入框回填 `exact`；**无** suggestion 块 / 无 use 按钮；证明保持 19 步 | 同样 rejected + `tactic-missing-arg` + draft `exact`（不自动替换），**并**带 `[data-suggestion="1"]`（已验证 `exact hwc' a`、why、`source:'advisor'`）+【确认闭合】；note 末尾「也可以点【确认闭合】试下面这条已通过内核验证的写法：`exact hwc' a`。」；真实点击【确认闭合】→ stage 20 闭合（20 行、第 20 行高亮、`last_proof_close(20)`、mark-proof ×1）；全程 0 翻译、0 慢模型 |

> Before 的 c1 不发任何点击（当时没有可点的 suggestion / reopen 元素）；After 的点击都是**真实鼠标事件**（CDP `Input.dispatchMouseEvent`，`mouseClickLast` 作用在最后一张 fence 内），`a4` 的展开是真实点击 `<summary>`（只读，不点【确认闭合】）。

## 方法

- **9 个场景 × 每侧 1 个隔离的 DSH Web 实例**（`dsh 0.3.0-rc.2`，逐场景起停；独立 `DSH_HOME` / `SOKO_DSH_DATA` 在
  `/tmp/pr357cap/` 下；端口 `3990–3998`（DSH Web）、`4000–4008`（本地 mock LLM）、CDP `9387`）。
  与 owner 日常 `~/.dsh` 完全隔离；`~/.dsh/.credentials.yaml` 只在存在时拷进隔离 `DSH_HOME`；verify JSON 不含任何 token
  （server log 的 `?token=…` 与 `token=` 一律脱敏；grep `token=` = 0）。
- **两侧各自跑自己修订的插件 + 引擎**：
  - Before = `origin/main` @ `62d41d99f8e70277538b1c1e617d1d6dd39e88e0`（`/tmp/pr357-before-wt`；干净基线）；
  - After = `ac3c7940a59d2d69e142310ae62f71db5d4ce74b`（`capture.mjs` 记录 `git rev-parse HEAD` 与 `afterWorktreeDirty`；见顶部）；
  - 两侧内核同一份：`sokonanoda 0.100.0`（路径见 `meta.beforeKernel` / `meta.afterKernel`）。
- **起始种子**（写 `data/quiz/default.json`）：`order_mode='sequential'`、
  `issued_proof='set-theory/I.11/unit32-pointwise/isSup_pointwise'`、`proof_body` = 真实 19 步证明体（同 #355）、
  `proof_done={}`、`history=[]`、`skipped=[]`；**仅 a1/a3/a5** 额外带 `issued_qid='I.11.pointwise-4'` + `issued_at`（未作答）。
  其它场景 `issued_qid=null`（无待答题）。每场景一份全新种子。
- **mock translator / model**（`capture.mjs::startMock`，本地 `http://127.0.0.1:<mockPort>/v1`）按请求的 system prompt 分类，**不读状态**：
  - `kind=translator`（`tactic 翻译器`）→ `{"step":"exact hwc' a","note":"用 hwc' a 收尾即可"}`；
  - `kind=title`（`Create a concise title…`）→ `做题会话`（不计入 translator / model）；
  - `kind=model`（其余慢模型/agent 请求）→ `这是慢模型的通用回复（capture mock）。`
  因此「0 次翻译」= 没有 `translator` 请求；「落到慢模型」= 收到 `kind=model` 请求且页面上出现该通用回复。
- **动作**：页面先发 `/sokonanoda-fast-think on`（等 `data/sessions.json` 出现 `: true`），再发场景消息；
  回合完成的判据 = 新增 `[data-chat-flow-kind="assistant-step"]` 节点且非 streaming。After 的点击用真实鼠标事件。
- **读数**（每次 DOM 读数在 **1440×1000** 视口下采集）：最后一个 `.dslc-fence` 的
  `data-learn-card-fence` / `.dslc-chip[data-status]` / `.dslc-proof-id` / `.dslc-tactic-row` + `[data-tactic-latest="1"]` /
  `.dslc-goal-note` / `.dslc-diag` / `.dslc-proof-hint` / 按钮 `data-action` / `[data-suggestion]` / `details` /
  `[data-consult-kind]` / `[data-close-origin]` / `[data-reopen]` / 输入框值；以及最后一条 `assistant-step` 的整段文字
  （题卡 lead、模型回复、note 都在这段里）。状态保存 `stateAfterTurn`（结构化摘要 + 原始 JSON）与每次点击后的状态；
  `decisions.jsonl`（`fast` 事件 + 全量）、mock 请求分类计数与 Host server log 切片（含点击回合的 route/card/proof 行）一并入 verify JSON。
- **截屏**：卡片比 1000px 高时临时拉高视口以完整显示最后一张卡（`shotInfo.tall` 记录实际高度），DOM 读数仍来自 1440×1000；
  模型回复场景截 1440×1000 整窗。zh-CN、浅色主题、1440×1000。

## Before 实测（`62d41d99`）

`before-verify.json`：`side='before'`，**27 条 `before-*` 检查全 ✓**（另含 11 条 `compare-*`，见后文）。截图均在 1440×1000（高卡按上条拉高）。

### a1-continue：继续做题 → 待答题卡（证明保持；但**不说**「回到证明」）

![before a1 continue](before-a1-continue.png)

- 卡面：`question` 卡 `I.11.pointwise-4`（4 个选项，题干含「上确界」），lead 只有
  「这道题还没作答；先完成它，或者回「换一题」跳过。」——**没有**「证明进度已保留在第 19 步；做完这题说「回到证明」可继续」。
- 状态：`issued_qid='I.11.pointwise-4'`、`skipped=[]`、`history=[]`、`issued_proof` 仍在、`proof_body` 19 步、`proof_done={}`。
- 路径：`fast` 事件 1 条（`rule=next`，`text=继续做题`）；0 翻译、0 慢模型请求（仅标题请求）。日志：`route=card:next … lastUser="继续做题"` / `card fp=… kind=next chars=24 card=1 qid=I.11.pointwise-4`。

### a2-next：下一题 → 反而 resume 证明卡

![before a2 next](before-a2-next.png)

- 卡面：`goal` / `open` / `还差 1 个目标` / `… · 阶段 19`；`已落 tactic` 19 行、最新行高亮 0；note「接着上次的进度继续；写下一步，点【提交】。」。
- 状态：`issued_qid=null`、`skipped=[]`、`issued_proof` 仍在、`proof_body` 19 步、`proof_done={}`。
- `fast` 事件 1 条（`rule=next`，`text=下一题`）；0 翻译、0 慢模型请求。

### a3-swap：换一题 → 仍 resume 证明卡，待答题原样未动

![before a3 swap](before-a3-swap.png)

- 卡面同 a2（`goal` / `open` / 阶段 19 / 19 行）；note「接着上次的进度继续；写下一步，点【提交】。」。
- 状态：`issued_qid='I.11.pointwise-4'`（**保持**）、`skipped=[]`（**没被跳过**）、`history_has_qid=false`、
  `issued_proof` 仍在、`proof_body` 19 步——即「换一题」在 Before 里既没换题也没丢待答题。
- `fast` 事件 1 条（`rule=next`，`text=换一题`）；0 翻译、0 慢模型请求。

### a4-hint / a5-resume / c1-next-close-reopen：全部落到慢模型（无卡）

a4（`提示`）：

![before a4 hint](before-a4-hint.png)

a5（`回到证明`）：

![before a5 resume](before-a5-resume.png)

c1（`下一步`）：

![before c1 next](before-c1-next-close-reopen.png)

- 三场景页面都只有一条 assistant 文本「这是慢模型的通用回复（capture mock）。」——**没有** `.dslc-fence` 卡片、
  **没有** hint/consult/suggestion 标记；mock 先收 1 次 `title`，再收 1 次 `kind=model`（a4/a5/c1 各 1）。
- 状态文件逐字节不变（`stateUnchanged=true`）：a4 `issued_qid=null`；a5 `issued_qid='I.11.pointwise-4'`；c1 `issued_qid=null`；
  三者 `proof_body` 19、`proof_done={}`、`skipped=[]`、`last_proof_close=null`。
- `fast` 事件 0 条；翻译调用 0 次；Host 日志无 `route=`/`card fp=` 行（整轮由主模型路径回答）。

### b1-claim：`证明已经在条件里了` → 1 次翻译后闭合（无【撤销闭合】）

![before b1 claim](before-b1-claim.png)

- 卡面：`goal` / **已闭合** / `证明闭合` / `… · 阶段 20`；`已落 tactic` 20 行（第 20 行 `exact hwc' a` 带
  `[data-tactic-latest="1"]` 高亮）；note：
  「证明闭合！已按你的话「证明已经在条件里了」追加：`exact hwc' a`（由你的话翻译而来）。用 `hwc' a` 收尾即可。点【继续做题】回选择题，或【换题】再来一道证明题。」
- 按钮只有 `继续做题` / `换题` / `反馈`：**没有** `[data-action="proof-reopen"]`，全卡 **没有** `[data-close-origin]`。
- mock：1 次 `kind=translator`，0 次 `kind=model`；状态：`proof_done[proof]=true`、`issued_proof=null`、`proof_body=[]`、
  `history` 1 条 `{mark-proof, solved:true, stage:20}`、**无 `last_proof_close` 字段**。
- `fast` 事件 1 条（`rule=proof-step`）；Host 日志 `proof-try … attempt=0 lit=0 … step="exact hwc' a"`。

### b2-question：`证完了吗？` → 1 次翻译后**把证明闭合了（误写盘）**

![before b2 question](before-b2-question.png)

- 卡面与 b1 同为 `proof closed` / 阶段 20 / 20 行（第 20 行高亮）；差别只在 note 里的原话变成
  「已按你的话「证完了吗？」追加：`exact hwc' a`（由你的话翻译而来）」——问句被当成要收尾的步骤。
- mock：1 次 `kind=translator`、0 次 `kind=model`；状态：`proof_done[proof]=true`、`issued_proof=null`、`proof_body=[]`、
  `history` 1 条 `mark-proof / solved / stage 20`；`last_proof_close` 不存在（Before 引擎无此字段）。
- `fast` 事件 1 条（`rule=proof-step`）。

### b3-bare-exact：裸 `exact` → 可读诊断，但没有任何建议

![before b3 bare exact](before-b3-bare-exact.png)

- 卡面：`goal` / `rejected` / `这一步内核不认` / `… · 阶段 19`；诊断 `tactic-missing-arg · 第 20 步 · 第 33 行`：
  「`exact` 后面需要一个项；例如 `exact hwc' a`（结论已经由假设给出时可写 `exact <假设名>`）。」；
  note「这一步没有通过预检（未调用翻译器）；按诊断改一下再提交，证明体保持在上一步。」；输入框回填 `exact`。
- **无** `[data-suggestion]` 块、**无** `[data-action="proof-use-suggestion"]` 按钮；按钮只有 提交/提示/换题/反馈。
- 状态：`proof_body` 仍 19 步、`proof_done={}`、`issued_proof` 仍在、`skipped=[]`；0 翻译；`fast` 事件 1 条（`rule=proof-step`）。

## After 实测（`ac3c7940`）

`after-verify.json`：`side='after'`，**36 条 `after-*` 检查全 ✓**（另含 11 条 `compare-*`）。下面的「真实点击」均为 CDP 鼠标事件。

### a1-continue：继续做题 → 待答题卡 + 保留证明的提示

![after a1 continue](after-a1-continue.png)

- 卡面：仍是 `question` 卡 `I.11.pointwise-4`（4 选项）；lead 变为
  「这道题还没作答；先完成它，或者回「换一题」跳过。**证明进度已保留在第 19 步；做完这题说「回到证明」可继续。**」
- 状态：`issued_qid='I.11.pointwise-4'`、`skipped=[]`、`history=[]`、`issued_proof` 仍在、`proof_body` 19 步、`proof_done={}`。
- 决策：`fast` 1 条（`rule=next`、`intent=continue`）；mock 只有 1 次 `title`（0 translator / 0 model）；Host `card … kind=next chars=55 … qid=I.11.pointwise-4`。

### a2-next：下一题 → 下一道选择题（`I.1.subset-1`），证明保留

![after a2 next](after-a2-next.png)

- 卡面：`question` 卡 **`I.1.subset-1`**（4 选项；`I.1 · ② 子集、空集与包含三律 · 第 1/22 题`），**不是**证明卡、也没 resume 证明。
- 状态：`issued_qid='I.1.subset-1'`、`skipped=[]`、`history=[]`、`issued_proof` 仍在、`proof_body` 19 步、`proof_done={}`。
- 决策：`fast` 1 条（`rule=next`、`intent=next-choice`）；0 翻译 / 0 慢模型；`card … kind=next chars=0 … qid=I.1.subset-1`。
- **qid 说明**：无待答题时引擎 sequential `--advance --no-lesson --no-proof` 从第一题起取 `I.1.subset-1`（引擎探针与 After 实测一致；
  见 `meta.expectedNextQid`）。原始计划随笔里写的 `I.11.pointwise-1` 只适用于 a3（有待答题被跳过时）；断言已按实测改正（见「断言调整」）。

### a3-swap：换一题 → 跳过待答题，发下一道选择题（`I.11.pointwise-1`），证明保留

![after a3 swap](after-a3-swap.png)

- 卡面：`question` 卡 **`I.11.pointwise-1`**（4 选项；`I.11 · ㉜ 函数空间上的逐点序 · 第 1/5 题`）。
- 状态：`skipped=['I.11.pointwise-4']`（`qid_skipped=true`）、`history_has_qid=false`（未作答）、`issued_qid='I.11.pointwise-1'`、
  `issued_proof` 仍在、`proof_body` 19 步、`proof_done={}`、`proof_skipped=[]`。
- 决策：`fast` 1 条（`rule=next`、`intent=force-next-choice`）；0 翻译 / 0 慢模型；`card … kind=next chars=0 … qid=I.11.pointwise-1`。

### a4-hint：提示 → 课程提示 goal 卡 + 折叠的已验证一步（只读）

| 折叠（默认） | 真实点击 summary 展开后 |
|---|---|
| ![after a4 hint](after-a4-hint.png) | ![after a4 hint expanded](after-a4-hint-expanded.png) |

- 卡面：`goal` / `note` / chip `课程提示` / 阶段 19；note「课程提示（不含答案）：按「思路 → 目标形态 → 关键件」看。」；
  3 条课程提示（`.dslc-proof-hint`：思路 / 目标形态 / 关键件）。
- 折叠块：`details[data-hint-suggestion="1"]`（默认 `open=false`；summary「可选下一步（1 步） · 先按课程提示想；需要时展开」）；
  内部 `[data-suggestion="1"]`：`exact hwc' a` + why「假设 `hwc'` 对 `a` 正好给出目标 `r (w a) (c a)`。」+【确认闭合】（`data-action="proof-use-suggestion"`，因为 `closes=true`）。
- 真实点击 `<summary>` 后 `open=true`，可见文本含 `exact hwc' a`；**未点【确认闭合】**（保持只读）。
- 状态：无写盘（`stateUnchanged=true`；`proof_pending_suggestion=null`）、`issued_qid=null`、`proof_body` 19 步、`proof_done={}`；
  0 翻译 / 0 慢模型。决策：`fast` 1 条（`rule=proof-hint`、`intent=hint`）；Host 日志
  `proof-advisor id=… goals=1 generated=2 verified=2 closes=2 ms=1339 cache=0`。

### a5-resume：回到证明 → stage-19 打开态证明 goal 卡（待答题保持）

![after a5 resume](after-a5-resume.png)

- 卡面：`goal` / `open` / `还差 1 个目标` / 阶段 19；19 行；note「已回到证明（第 19 步，1 个目标待证）；写下一步，点【提交】。」；
  输入框可用；无 reopen（证明本来就没闭合）。
- 状态：`issued_qid='I.11.pointwise-4'` 保持、`skipped=[]`、`history_has_qid=false`、`issued_proof` 仍在、`proof_body` 19 步、`proof_done={}`。
- 决策：`fast` 1 条（`rule=proof-resume`、`intent=resume-proof`）；0 翻译 / 0 慢模型；`card … kind=goal … `。

### c1-next-close-reopen：下一步 consult → 【确认闭合】→【撤销闭合】

| 第一步：`下一步` → consult `next` 卡（只读） | 点【确认闭合】→ closed 阶段 20 | 点【撤销闭合】→ open 阶段 19 |
|---|---|---|
| ![after c1 next](after-c1-next-close-reopen.png) | ![after c1 closed](after-c1-closed.png) | ![after c1 reopen](after-c1-reopen.png) |

- 第一步（只读）：`goal` / `note` / chip `下一步建议` / 阶段 19；`consultKinds=['next','next']`（head + `.dslc-consult`）；
  note「还差 1 个目标（当前目标：`r (w a) (c a)`）。可选下一步：`exact hwc' a`（这一步可以闭合）——假设 `hwc'` 对 `a` 正好给出目标 `r (w a) (c a)`。」；
  `[data-suggestion="1"]`：step `exact hwc' a`、why 同上、use 按钮文案 **`确认闭合`**。
  状态：证明进度不变（body 19、`proof_done={}`、无 `last_proof_close`、mark-proof 0）；仅写 ephemeral `proof_pending_suggestion`（`stage=19`、step `exact hwc' a`、closes true）。
  决策：`fast` `rule=proof-consult`、`intent=consult`、`proof.action=next`、`source=consult`、`candidates={generated:2,verified:2,closes:2}`、`suggestion.offered=true`；0 翻译 / 0 慢模型。
- 真实点击 `button[data-action="proof-use-suggestion"]`（label `确认闭合`）：发送 `> id · 提交这一步\nexact hwc' a`（fast `literal-step`，0 翻译）。
  新卡：`goal` / `closed` / 阶段 20 / 20 行、第 20 行 `[data-tactic-latest="1"]`（`exact hwc' a`）、closed 按钮顺序
  `继续做题 / 撤销闭合 / 换题 / 反馈`，`button[data-action="proof-reopen"][data-reopen="19"]`（label `撤销闭合`）。
  状态：`proof_done[proof]=true`、`issued_proof=null`、`proof_body=[]`、`history` 1 条 `mark-proof/solved/stage 20`、
  `last_proof_close={proofId, stage:20, body:[…20 步…]}`、`proof_pending_suggestion=null`、`issued_qid=null`。
- 真实点击 `button[data-action="proof-reopen"]`（发送 `> id · 撤销闭合`；fast `rule=proof-reopen`、`intent=reopen`，0 翻译）：
  新卡：`goal` / `open` / 阶段 19 / 19 行；note「已撤销闭合，回到第 19 步；可以重新提交或继续写（再闭合会重新记录一次收口）。」；输入框回归；无 reopen 按钮。
  状态：`proof_done={}`、`issued_proof=proof`、`proof_body` 19 步、`proof_stage=19`、`history=[]`（mark-proof 0）、`last_proof_close=null`、`issued_qid=null`、`skipped=[]`。
- 全程 0 翻译 / 0 慢模型；mock 只有 `title`。Host 日志含 3 条 route：`proof-consult` / `proof-step` / `proof-reopen`（见原始切片）。

### b1-claim：`证明已经在条件里了` → 0 翻译 advisor 闭合 + 撤销闭合

| 闭合卡（`data-close-origin="claim"` + 第 20 行高亮 + 撤销闭合） | 点【撤销闭合】→ open 阶段 19 |
|---|---|
| ![after b1 claim](after-b1-claim.png) | ![after b1 reopen](after-b1-reopen.png) |

- 卡面：`goal` / `closed` / `证明闭合` / 阶段 20；20 行、第 20 行 `[data-tactic-latest="1"]`（`exact hwc' a`）；`closeOrigins=['claim']`（`.dslc-proof-head[data-close-origin="claim"]`）；
  按钮顺序 `继续做题 / 撤销闭合 / 换题 / 反馈`（`data-reopen="19"`）。
- note 全文（卡面）：「证明闭合！你说「证明已经在条件里了」——假设 `hwc'` 对 `a` 正好给出目标 `r (w a) (c a)`。；已追加：`exact hwc' a`（已验证；0 次翻译）。可按【撤销闭合】回到第 19 步，或【继续做题】。」
  （`why` 自带句号 + 模板的分号 → 出现 `。；`；见「实现观察」，不影响断言）。
- 决策：`fast` `rule=proof-step`、`intent=completion-claim`、`proof.outcome=closed`、`attempts=0`、`source=advisor`、`closePolicy=claim`、`closeOrigin=claim`；
  Host 日志 `proof-advisor … generated=2 verified=2 closes=2 ms=1636 cache=0`；**0 次 `proof-try`（没调翻译器）**；mock 只有 `title`（0 translator / 0 model）。
- 状态：`proof_done[proof]=true`、`issued_proof=null`、`proof_body=[]`、`history` 1 条 `mark-proof/solved/stage 20`、
  `last_proof_close={proofId, stage:20, body:[…19 步…, "exact hwc' a"]}`、`proof_pending_suggestion=null`。
- 真实点击 `button[data-action="proof-reopen"]`（发送 `> id · 撤销闭合`；fast `rule=proof-reopen`、`intent=reopen`）：
  新卡 `goal` / `open` / 阶段 19 / 19 行；note「已撤销闭合，回到第 19 步；可以重新提交或继续写（再闭合会重新记录一次收口）。」；输入框回归；
  状态：`proof_done={}`、`issued_proof=proof`、`proof_body` 19 步、`proof_stage=19`、`history=[]`（mark-proof 0）、`last_proof_close=null`；0 翻译 / 0 慢模型。
- Host 日志：`route=card:proof-step …`（claim，`proof-advisor`）→ `route=card:proof-reopen …`（点击）。

### b2-question：`证完了吗？` → 只读 consult/check（不写盘、不闭合）

![after b2 question](after-b2-question.png)

- 卡面：`goal` / `note` / chip `检查结果` / 阶段 19；`consultKinds=['check','check']`；
  note「还差 1 个目标（当前目标：`r (w a) (c a)`）；证明还没闭合。 可选下一步：`exact hwc' a`（可以闭合）。」；
  卡面也渲染了 `[data-suggestion="1"]`（`exact hwc' a` +【确认闭合】），但**没有自动应用**，也没有闭合。
- 状态：`proof_body` 保持 19 步、`proof_done={}`、`issued_proof=proof`、`history=[]`（mark-proof 0）、`last_proof_close=null`、
  `skipped=[]`；只有 ephemeral `proof_pending_suggestion`（`stage=19`、step `exact hwc' a`、closes true）——证明进度零变化。
- 决策：`fast` `rule=proof-step`、`intent=question`、`proof.outcome=note`、`action=check`、`consultKind=check`、`questionKind=check`、`source=consult`；
  Host 日志 `proof-advisor … generated=2 verified=2 closes=2 ms=1245 cache=0`；**0 翻译 / 0 慢模型**；mock 只有 `title`。

### b3-bare-exact：裸 `exact` → rejected + 已验证建议；点击建议 → 闭合

| rejected + suggestion（draft `exact` 保留；0 翻译） | 点【确认闭合】→ closed 阶段 20 |
|---|---|
| ![after b3 bare](after-b3-bare-exact.png) | ![after b3 closed](after-b3-closed.png) |

- 第一回合：`goal` / `rejected` / 阶段 19；诊断 `tactic-missing-arg · 第 20 步 · 第 33 行`（文案同 Before）；draft `exact`（**未被自动替换**）；
  `[data-suggestion="1"]`：step `exact hwc' a`、why「假设 `hwc'` 对 `a` 正好给出目标 `r (w a) (c a)`。」、use 按钮【确认闭合】；
  note 末尾「也可以点【确认闭合】试下面这条已通过内核验证的写法：`exact hwc' a`。」；无自动写盘到证明进度。
- 状态（第一回合后）：`proof_body` 仍 19、`proof_done={}`、`issued_proof=proof`、`history_proof_entries=[]`、`last_proof_close=null`；
  仅 ephemeral `proof_pending_suggestion`（`stage=19`）。
- 决策：`fast` `rule=proof-step`、`intent=literal-step`、`proof.outcome=rejected`、`literal=true`、`attempts=0`、`source=literal`、`suggestion={offered:true, step:"exact hwc' a", closes:true}`；
  Host 日志 `proof-try … attempt=0 lit=1 ms=1 step="exact"` + `proof-try-rejected … diag=tactic-missing-arg:…`；**0 翻译 / 0 慢模型**。
- 真实点击 `button[data-action="proof-use-suggestion"]`（label `确认闭合`；发送 `> id · 提交这一步\nexact hwc' a`，fast `literal-step`，0 翻译）：
  新卡 `goal` / `closed` / 阶段 20 / 20 行、第 20 行 `[data-tactic-latest="1"]`、`撤销闭合` 按钮 `data-reopen="19"`；
  状态：`proof_done[proof]=true`、`issued_proof=null`、`proof_body=[]`、`history` 1 条 `mark-proof/solved/stage 20`、`last_proof_close(stage 20)`、`proof_pending_suggestion=null`。

## Before ↔ After 对照结果（11 条 `compare-*`，全 ✓）

同一次运行里两侧都采集到时生成；逐条对应上表差异：

| 对照 | 断言要点（实测） |
|---|---|
| compare-a1 | 两侧都回 `I.11.pointwise-4` 题卡、都保持待答 + 证明在飞；**只有 After** 回复含「回到证明」/证明进度保留（Before 不含） |
| compare-a2 | Before = stage-19 open 证明卡；After = 下一道选择题 `I.1.subset-1`；两侧证明 19 步保持 |
| compare-a3 | Before = 证明卡且 `I.11.pointwise-4` 仍在 (not skipped)；After = 题卡 `I.11.pointwise-1` + `I.11.pointwise-4 ∈ skipped`；两侧证明 19 步保持 |
| compare-a4 | Before = 慢模型通用回复（`model=1`、无卡）；After = hint goal 卡 + 折叠 suggestion（`model=0`）；两侧翻译 0、证明进度不变（19 步，无闭合/mark-proof/last_proof_close） |
| compare-a5 | Before = 慢模型通用回复；After = stage-19 open 证明卡且 `issued_qid=I.11.pointwise-4` 保持 |
| compare-c1 | Before = 慢模型、无 suggestion；After = consult `next` + suggestion → 点击闭合 → 点击 reopen 回 stage 19；After 撤销后 `proof_done` 清除、mark-proof 回滚 |
| compare-b1 | Before = 1 翻译闭合（无 reopen、无 close-origin）；After = 0 翻译、`closeOrigin=claim`、note 含 `exact hwc' a`、reopen 可用且点击后回 stage 19 |
| compare-b2 | Before = 1 翻译把证明闭合（误写盘）；After = 0 翻译、consult `check`、证明保持 19 步未闭合、无 `last_proof_close`/mark-proof |
| compare-b3 | 两侧都是 `tactic-missing-arg` + 0 翻译；Before 无 suggestion、After 有已验证 `exact hwc' a`（`data-suggestion="1"`）且点击后闭合 stage 20 |

## 机器读数汇总

### Before（`62d41d99`）

| 读数 | a1 | a2 | a3 | a4 | a5 | c1 | b1 | b2 | b3 |
|---|---|---|---|---|---|---|---|---|---|
| 卡种 / 状态 | `question` / — | `goal` / `open` | `goal` / `open` | 无卡（慢模型） | 无卡（慢模型） | 无卡（慢模型） | `goal` / `closed` | `goal` / `closed` | `goal` / `rejected` |
| 阶段 | —（题卡） | 19 | 19 | — | — | — | 20 | 20 | 19 |
| 题号 / 选项数 | `I.11.pointwise-4` / 4 | — | — | — | — | — | — | — | — |
| 已落 tactic 行 / 高亮行 | — | 19 / 0 | 19 / 0 | — | — | — | 20 / 1（第 20） | 20 / 1（第 20） | 19 / 0 |
| 诊断 | — | — | — | — | — | — | — | — | `tactic-missing-arg` · 第 20 步 · 第 33 行 |
| suggestion 块 / use 按钮 | — | — | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| consult 标记 | — | — | — | 0 | 0 | 0 | — | — | — |
| `[data-close-origin]` / reopen 按钮 | — | — | — | — | — | — | 0 / 0 | 0 / 0 | — |
| `issued_qid` | `I.11.pointwise-4` | `null` | `I.11.pointwise-4` | `null` | `I.11.pointwise-4` | `null` | `null` | `null` | `null` |
| `issued_qid ∈ skipped` | false | false | **false** | false | false | false | false | false | false |
| `issued_proof` | 在飞 | 在飞 | 在飞 | 在飞 | 在飞 | 在飞 | `null` | `null` | 在飞 |
| `proof_body` 步数 / `proof_done` | 19 / 未完成 | 19 / 未完成 | 19 / 未完成 | 19 / 未完成 | 19 / 未完成 | 19 / 未完成 | 0 / **true** | 0 / **true** | 19 / 未完成 |
| `history` mark-proof | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 | 0 |
| `last_proof_close` | 不存在 | 不存在 | 不存在 | 不存在 | 不存在 | 不存在 | 不存在 | 不存在 | 不存在 |
| 翻译调用（`kind=translator`） | 0 | 0 | 0 | 0 | 0 | 0 | **1** | **1** | 0 |
| 慢模型调用（`kind=model`，不含 title） | 0 | 0 | 0 | **1** | **1** | **1** | 0 | 0 | 0 |
| `fast` 事件（rule） | 1（`next`） | 1（`next`） | 1（`next`） | 0 | 0 | 0 | 1（`proof-step`） | 1（`proof-step`） | 1（`proof-step`） |
| 状态文件逐字节不变 | 否（resume） | 否（resume） | 否（resume） | **是** | **是** | **是** | — | — | — |
| 回合墙钟（含等卡 settle） | ≈3.6s | ≈4.7s | ≈4.7s | ≈2.6s | ≈2.6s | ≈2.6s | ≈6.1s | ≈6.1s | ≈5.1s |

### After（`ac3c7940`）

| 读数 | a1 | a2 | a3 | a4 | a5 | c1 | b1 | b2 | b3 |
|---|---|---|---|---|---|---|---|---|---|
| 卡种 / 状态 | `question` / — | `question` / — | `question` / — | `goal` / `note` | `goal` / `open` | `goal` / `note` → 点击 `closed` → `open` | `goal` / `closed` → 点击 `open` | `goal` / `note` | `goal` / `rejected` → 点击 `closed` |
| chip / 阶段 | —（题卡） | —（题卡） | —（题卡） | `课程提示` / 19 | `还差 1 个目标` / 19 | `下一步建议` / 19 → `证明闭合` / 20 → `还差 1 个目标` / 19 | `证明闭合` / 20 → `还差 1 个目标` / 19 | `检查结果` / 19 | `这一步内核不认` / 19 → `证明闭合` / 20 |
| 题号 / 选项数 | `I.11.pointwise-4` / 4 | **`I.1.subset-1`** / 4 | **`I.11.pointwise-1`** / 4 | — | — | — | — | — | — |
| 已落 tactic 行 / 高亮行 | — | — | — | 19 / 0 | 19 / 0 | 19 / 0 → 20 / 1（第 20）→ 19 / 0 | 20 / 1（第 20）→ 19 / 0 | 19 / 0 | 19 / 0 → 20 / 1（第 20） |
| 诊断 | — | — | — | — | — | — | — | — | `tactic-missing-arg` · 第 20 步 · 第 33 行（同 Before） |
| suggestion 块 / use 按钮 | — | — | — | 折叠 `details` 内：`exact hwc' a` + `确认闭合` | — | `[data-suggestion="1"]` + `确认闭合` | — | `[data-suggestion="1"]` + `确认闭合`（未自动应用） | `[data-suggestion="1"]` + `确认闭合` |
| consult 标记 | — | — | — | — | — | `next` | — | `check` | — |
| `[data-close-origin]` / reopen 按钮 | — | — | — | — | — | closed：— / 1（`19`, 撤销闭合） | closed：**`claim`** / 1（`19`, 撤销闭合） | — / 0 | closed：— / 1（`19`, 撤销闭合） |
| `issued_qid` | `I.11.pointwise-4` | `I.1.subset-1` | `I.11.pointwise-1` | `null` | `I.11.pointwise-4` | `null` → `null` → `null` | `null` | `null` | `null` |
| `issued_qid ∈ skipped` | false | false | **true** | false | false | false | false | false | false |
| `issued_proof` | 在飞 | 在飞 | 在飞 | 在飞 | 在飞 | 在飞 → `null` → 在飞 | `null` → 在飞 | 在飞 | 在飞 → `null` |
| `proof_body` 步数 / `proof_done` | 19 / 未完成 | 19 / 未完成 | 19 / 未完成 | 19 / 未完成 | 19 / 未完成 | 19 / 未完成 → 0 / **true** → 19 / 未完成 | 0 / **true** → 19 / 未完成 | 19 / 未完成 | 19 / 未完成 → 0 / **true** |
| `history` mark-proof | 0 | 0 | 0 | 0 | 0 | 0 → 1 → **0** | 1 → **0** | 0 | 0 → 1 |
| `last_proof_close` | 无 | 无 | 无 | 无 | 无 | 无 → **stage 20** → **无** | **stage 20** → **无** | 无 | 无 → **stage 20** |
| `proof_pending_suggestion`（ephemeral） | 无 | 无 | 无 | 无 | 无 | consult 后 `stage=19`（step `exact hwc' a`）；闭合/撤销后清空 | 无 | `stage=19`（只读 consult 的待确认建议） | 拒绝后 `stage=19`；点击闭合后清空 |
| 翻译调用（`kind=translator`） | 0 | 0 | 0 | 0 | 0 | 0（全程） | 0（全程） | 0 | 0（全程） |
| 慢模型调用（`kind=model`） | 0 | 0 | 0 | 0 | 0 | 0（全程） | 0（全程） | 0 | 0（全程） |
| `fast` 事件（rule / intent） | `next` / `continue` | `next` / `next-choice` | `next` / `force-next-choice` | `proof-hint` / `hint` | `proof-resume` / `resume-proof` | `proof-consult`/`consult` → `proof-step`/`literal-step` → `proof-reopen`/`reopen` | `proof-step`/`completion-claim` → `proof-reopen`/`reopen` | `proof-step` / `question` | `proof-step`/`literal-step` → `proof-step`/`literal-step` |
| 回合墙钟（首回合，含等卡 settle） | ≈3.6s | ≈3.6s | ≈3.6s | ≈6.2s | ≈4.7s | ≈6.1s（+点击 ≈3.5s / ≈2.5s） | ≈6.1s（+点击 ≈2.5s） | ≈6.5s | ≈6.1s（+点击 ≈3.2s） |

> 墙钟是本次 verify JSON 的 `turnMs`（首回合；点击回合的 `waitMs` 另记在 `clicks[*].waitMs`），只作参考；证据以 DOM 读数、状态快照、decisions 与 mock 请求分类为准。
> 两侧所有场景的 mock 请求里都只有 1 次 `title`（Before 的 a4/a5/c1 另加 1 次 `model`；Before b1/b2 另加 1 次 `translator`；After 全场景无 translator/model，除 title 外 0 请求）。

### 原始日志切片

**Before**：

```text
a1  route=card:next … lastUser="继续做题"      →  card … kind=next chars=24 card=1 qid=I.11.pointwise-4
a2  route=card:next … lastUser="下一题"        →  card … kind=next chars=0 card=1
a3  route=card:next … lastUser="换一题"        →  card … kind=next chars=0 card=1
b1  route=card:proof-step …                    →  proof-try … attempt=0 lit=0 … step="exact hwc' a"  (1 次翻译)
b2  route=card:proof-step …                    →  proof-try … attempt=0 lit=0 … step="exact hwc' a"  (1 次翻译，误闭合)
b3  route=card:proof-step …                    →  proof-try … attempt=0 lit=1 ms=1 step="exact"
                                                →  proof-try-rejected … diag=tactic-missing-arg:`exact` 后面需要一个项；例如 `exact hwc' a`…
a4/a5/c1                                        →  无 route=/card fp= 行；mock 收到 kind=model
```

**After**：

```text
a1  route=card:next … lastUser="继续做题"        intent=continue → card kind=next chars=55 qid=I.11.pointwise-4
a2  route=card:next … lastUser="下一题"          intent=next-choice → card kind=next chars=0 qid=I.1.subset-1
a3  route=card:next … lastUser="换一题"          intent=force-next-choice → card kind=next chars=0 qid=I.11.pointwise-1
a4  route=card:proof-hint … lastUser="提示"      proof-advisor … goals=1 generated=2 verified=2 closes=2 ms=1339 cache=0
                                                → card kind=goal chars=0
c1  route=card:proof-consult … lastUser="下一步"  proof-advisor … generated=2 verified=2 closes=2 ms=1248 cache=0
    → 点击【确认闭合】: route=card:proof-step … lastUser="> … · 提交这一步 e" ; proof-try … lit=1 … step="exact hwc' a" ; card kind=goal
    → 点击【撤销闭合】: route=card:proof-reopen … lastUser="> … · 撤销闭合" ; card kind=goal
b1  route=card:proof-step … lastUser="> … · 提交这一步 证"
    → proof-advisor … goals=1 generated=2 verified=2 closes=2 ms=1636 cache=0   （无 proof-try / 无翻译）
    → 点击【撤销闭合】: route=card:proof-reopen … lastUser="> … · 撤销闭合"
b2  route=card:proof-step … lastUser="> … · 提交这一步 证"
    → proof-advisor … goals=1 generated=2 verified=2 closes=2 ms=1245 cache=0   （无 proof-try / 无翻译；proof 保持 19）
b3  route=card:proof-step … lastUser="> … · 提交这一步 e"
    → proof-try … attempt=0 lit=1 ms=1 step="exact"
    → proof-try-rejected … diag=tactic-missing-arg:`exact` 后面需要一个项；例如 `exact hwc' a`…
    → 点击【确认闭合】: route=card:proof-step … lastUser="> … · 提交这一步 e" ; proof-try … lit=1 … step="exact hwc' a" ; card kind=goal
```

`decisions.jsonl` 关键行（After，节选；完整在 `after-verify.json` 的 `fastEvents` / `clicks.*.fastEvents`）：

```json
{"event":"fast","rule":"proof-step","intent":"completion-claim","text":"> … · 提交这一步\n证明已经在条件里了","proof":{"outcome":"closed","stage":20,"attempts":0,"source":"advisor","closePolicy":"claim","closeOrigin":"claim"}}
{"event":"fast","rule":"proof-consult","intent":"consult","text":"下一步","proof":{"outcome":"note","stage":19,"source":"consult","action":"next","consultKind":"next","candidates":{"generated":2,"verified":2,"closes":2},"suggestion":{"offered":true,"step":"exact hwc' a","closes":true}}}
{"event":"fast","rule":"proof-step","intent":"question","text":"> … · 提交这一步\n证完了吗？","proof":{"outcome":"note","stage":19,"source":"consult","action":"check","consultKind":"check","questionKind":"check"}}
{"event":"fast","rule":"proof-reopen","intent":"reopen","text":"> … · 撤销闭合","proof":{"outcome":"reopen","stage":19,"source":"reopen","reopened":true}}
```

## 断言调整与实现观察

- **断言调整（仅 1 处，vs 最初计划）**：`a2` 的下一题 qid 从计划笔记里的 `I.11.pointwise-1` 改为 **`I.1.subset-1`**。
  原因：无待答 `issued_qid` 时 sequential `--advance --no-lesson --no-proof` 从第一题起取（先用引擎探针复现，再由 After 实跑确认）；
  `a3` 有待答题被跳过时仍是 `I.11.pointwise-1`。`capture.mjs` 用 `NEXT_QID_A2='I.1.subset-1'`、`NEXT_QID_A3='I.11.pointwise-1'`，
  `meta.expectedNextQid` 记录两者；其余 After 断言按最初契约原样通过（未放宽其他条件）。
- **`state`「逐字节不变」只用于纯模型/只读场景**：After 的 consult/check/已有建议路径会写 ephemeral `proof_pending_suggestion`（`c1`/`b2`/`b3`），
  reject 路径写 `proof_last_reject`（`b3`）；因此 After 的只读断言只要求**证明进度不变**（body 19、`proof_done={}`、无 `last_proof_close`、无 mark-proof、`history_proof_entries=[]`），
  并记录 `stateUnchanged` 供报告引用。`a4`（hint）实测 `stateUnchanged=true`。
- **b2 的 consult/check 卡也渲染了 `[data-suggestion="1"]` +【确认闭合】**：按设计 consult 可带建议；关键断言是它**没有自动应用**（`proof_body` 19、
  `proof_done={}`、无 `last_proof_close`、无 mark-proof、0 翻译）。Before 是直接把证明闭合了（误写盘），对照成立。
- **b1 note 的标点小瑕疵（不影响行为）**：`why` 自带句号 + 模板分号 → note 出现「… `r (w a) (c a)`。；已追加：…」。
  若后续要修，可在 `proof-flow.mjs` 拼 `closedNote` 时去掉 `why` 末尾的 `。`；本报告按实测记录，未改源码。
- **a1 的 `stateUnchanged=false`（Before/After 都是）**：resume 走引擎 `next`（`--no-proof`），会写 `last_decision`/`issued_at`，
  但 `issued_qid`、`skipped`、`history`、`proof_body` 等语义字段全部保持（断言按字段核）。
- **旧字段/旧卡兼容**：Before 的 a1/a2/a3/b1/b2/b3 断言全过；After 未破坏 #355 的 `data-tactic-latest`、`closedTranslatedNote` 等旧路径（b1 的 `literal`/`claim` 闭合仍有第 20 行高亮与 reopen 扩展）。
- **未覆盖**：`重来`/`重做这题` 的确认卡（`[data-action="proof-confirm"]`）、`为什么错`、`用 hwc' 收尾`、`确认` 纯文本、多步/抢答拦截等属于 issue #357 其它验收项，
  由实现方测试（`proof-intent`/`proof-smart`/`proof-next`/`client.smoke` 等）覆盖；本报告只覆盖上述 9 个真机场景。

## 复跑与命令

```bash
# 全量 Before + After + compare（推荐；约 4–5 分钟；Before 基线工作树自动建在 /tmp/pr357-before-wt）
node reports/2026-12-25-proof-smart/capture.mjs

# 只跑一侧（不产生 compare-* 检查；只写对应 <side>-verify.json）
PR357_SIDE=after  node reports/2026-12-25-proof-smart/capture.mjs
PR357_SIDE=before node reports/2026-12-25-proof-smart/capture.mjs

# 单场景调试（会写只含该场景的 <side>-verify.json；最终证据请重跑全量）
PR357_SIDE=after PR357_SCENARIOS=c1-next-close-reopen node reports/2026-12-25-proof-smart/capture.mjs
PR357_SCENARIOS=a1-continue,a4-hint node reports/2026-12-25-proof-smart/capture.mjs
```

- 环境变量：`PR357_SIDE`（`before|after|both`，默认 `both`）、`PR357_SCENARIOS`（key 或 `<side>-<key>` 逗号列表）、
  `PR357_BEFORE_WT`（默认 `/tmp/pr357-before-wt`）、`PR357_BEFORE_REV`（默认 `62d41d99`）、`PR357_CAP`（默认 `/tmp/pr357cap`，须在 `/tmp/pr357*` 下）、
  `PR357_PORT_BASE`（3990）、`PR357_MOCK_PORT_BASE`（4000）、`PR357_CDP_PORT`（9387）、`SOKONANODA_BEFORE_BIN` / `SOKONANODA_AFTER_BIN`、`CHROME`、`DSH_BIN`。
- 最终 After 证据采集前，请确保 runtime 代码已提交（`afterRevision` 取 `git rev-parse HEAD`，`afterWorktreeDirty` 应只剩文档/报告）；
  本次最终采集：Before `62d41d99`、After `ac3c7940a59d2d69e142310ae62f71db5d4ce74b`（`c413d1cb` engine/backend + `ac3c7940` plugin/client/tests），
  内核同为 `sokonanoda 0.100.0`。
- 复跑后核对：`before-verify.json` 的 `checks` 38/38、`after-verify.json` 的 `checks` 47/47；`failures=[]`；`ALL CHECKS PASSED`；9 个 `compare-*` 组全 ✓。
- 生成的截屏（`reports/2026-12-25-proof-smart/`）：Before 9 张（`before-a1-continue.png`、`before-a2-next.png`、`before-a3-swap.png`、`before-a4-hint.png`、
  `before-a5-resume.png`、`before-b1-claim.png`、`before-b2-question.png`、`before-b3-bare-exact.png`、`before-c1-next-close-reopen.png`）；
  After 14 张（`after-a1-continue.png`、`after-a2-next.png`、`after-a3-swap.png`、`after-a4-hint.png`、`after-a4-hint-expanded.png`、`after-a5-resume.png`、
  `after-b1-claim.png`、`after-b1-reopen.png`、`after-b2-question.png`、`after-b3-bare-exact.png`、`after-b3-closed.png`、`after-c1-next-close-reopen.png`、
  `after-c1-closed.png`、`after-c1-reopen.png`）。
- 临时/scratch 目录：`/tmp/pr357-before-wt`（Before 基线，`62d41d99`，干净）、`/tmp/pr357cap`（9 组隔离 home/data/server/mock 日志）、`/tmp/pr357probe`（探针与运行日志）。
- 判据依据库规「用户动作 ⇒ 用户可见结果」：每条 ✓ 都绑真实动作（发送消息 / 真实鼠标点击 / 真实 `<summary>` 点击）与屏幕读数（DOM），
  以及状态、decisions、mock 请求计数；不用「接口返回了字段」代替用户可见结果。
