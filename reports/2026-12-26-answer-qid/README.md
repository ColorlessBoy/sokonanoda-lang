# #359 选择题点选项带题号 / 服务端校验 / 反馈题号：Before / After 真机证据

本目录是 issue **#359**（[【quiz/cards】选择题点选项只发裸字母、反馈不带题号：旧卡/排队时无法确认答的是哪题](https://github.com/ColorlessBoy/sokonanoda-lang/issues/359)）的
Before / After 真机对照证据，**两侧均已采集**（同一次运行，`capturedAt=2026-12-26T04:10:48.856Z` = 12:10:48 +08）。

- **Before** = `9aab61c46d50a2c1bd5c26c9f1fa99932e0f69ea`（`origin/main` @ 采集时；干净基线工作树 `/tmp/ansqid-before-wt`，`beforeWorktreeDirty=[]`）。
- **After** = `8eb23adca7b88c1a8579576e0260d0680b8c6677`（`da846d53 feat(dsh/cards): #359 选择题点选项带题号 + 服务端校验 + 反馈题号` + `8eb23adc docs: #359 …`；工作树 = 本 ticket worktree）。
  采集时 runtime 代码干净：`afterRuntimeDirty=[]`、`afterCodeDirty=[]`；`afterWorktreeDirty` 只剩未跟踪的 `reports/2026-12-26-answer-qid/`（本报告目录，由 lead 在采集后提交）。
- **两侧内核同一份**：`sokonanoda 0.100.0`（`/Users/penglingwei/Documents/lean/sokonanoda/sokonanoda-lang/target/release/sokonanoda`，
  sha256 `033413f0b8c23385328ccb39aa7b00e23494cc7daf2a34c4fe7dc50b73a1ca78`，经 `SOKONANODA_BEFORE_BIN` / `SOKONANODA_AFTER_BIN` 传入）；`dsh 0.3.0-rc.2`、Node `v24.22.3`、`darwin-arm64`。
- **检查计数**：`before-verify.json` **57 条全 ✓**（40 条 `before-*` + 17 条 `compare-*`）、`after-verify.json` **57 条全 ✓**（40 条 `after-*` + 17 条 `compare-*`）；
  两边 `failures=[]`，合计 **97 条唯一检查全 ✓**（40 before + 40 after + 17 compare）。`before-verify.json` / `after-verify.json` 中 `token=` 出现 0 次（已脱敏）。

## 场景总表

同一个种子（**每场景全新隔离数据目录、无 quiz state**）、同一套 mock 引擎、同一套真实鼠标点击/真实输入框发送；Before / After 各起一组隔离 DSH Web 实例。
起始题号由**真实渲染的 `.dslc-code-line`** 与 `state.issued_qid` 读出，正确选项由 `courses/set-theory/knowledge/data/questions.json` 的 `answer`（1..4 → A..D）查出；
本次实际 qid：**Q1 = `I.1.subset-1`（答案 A）**，`换一题` 后 **Q2 = `I.1.subset-2`（答案 A）**，再下一题 **Q3 = `I.1.subset-3`**（断言不硬编码 qid，`compare-*` 核对两侧同题；实际值全部记入 verify JSON）。

| # | 场景 | 起始 / 动作 | Before（`9aab61c4`，实测） | After（`8eb23adc`，实测） |
|---|---|---|---|---|
| a1 | `a1-click-correct` | 全新 → `开始做题` 得 Q1 `I.1.subset-1` → **真实点击正确选项 A** | 发送裸 `A`；用户气泡只有 `A`；反馈 `✅ 对了！…`（无 `题号`）；判 Q1 对 → history `[I.1.subset-1]`、`issued_qid → I.1.subset-2`；点过的 A 保持 picked、其余不可点；新 Q2 卡可点 | 发送 **`> I.1.subset-1\nA`**；气泡渲染为 Q1 引用 + `A`（DOM 文本 `I.1.subset-1\nA`）；反馈首段 **`题号：I.1.subset-1 · 你的选择：A`**，次段 `✅ 对了！…`；同样判 Q1 对 → history `[I.1.subset-1]`、`issued_qid → I.1.subset-2`；picked 行为不变 |
| a2 | `a2-click-wrong-retry` | 全新 → Q1 → **真实点击错误选项 B**（Q1 正确答案 A，首次答错） | 发送裸 `B`；气泡 `B`；重试提示 `❌ 这个不对，再想一次…` + `💡 …`（无 `题号`）；同一张 Q1 卡重发；不记分不推进（history `[]`、`issued_qid` 仍 Q1） | 发送 **`> I.1.subset-1\nB`**；气泡 Q1 引用 + `B`；提示首段 **`题号：I.1.subset-1 · 你的选择：B`**，随后 `❌ 这个不对…` + `💡 …`；同一张 Q1 卡重发；不记分不推进（history `[]`、`issued_qid` 仍 Q1） |
| a3 | `a3-old-card-click` | 全新 → Q1 → `换一题` 得 Q2 `I.1.subset-2`（`skipped=['I.1.subset-1']`，旧 Q1 卡仍在屏上可点）→ **真实点击旧 Q1 卡的正确选项 A** | 发送裸 `A`；气泡 `A`；被当成**当前 Q2** 判分：`✅ 对了！… 正确答案：A. intro x`（Q2 的答案）→ **history `[I.1.subset-2]`（记到 Q2）**、`issued_qid → I.1.subset-3`；Q1 从未记分（留在 `skipped`）；无 stale 提示、无 `题号`；card 日志 `kind=answer qid=I.1.subset-3` | 发送 **`> I.1.subset-1\nA`**；气泡 Q1 引用 + `A`；回复 **`你点的是 I.1.subset-1，但当前已经换到 I.1.subset-2 了；这条没有记分。`** + `下面是当前题，按它重新作答就行。` + 当前 Q2 卡（重发）；**不记分不推进**：history 仍 `[]`、`issued_qid` 仍 `I.1.subset-2`、`skipped` 仍 `['I.1.subset-1']`；旧 Q1 卡 picked A 不可点，新 Q2 卡可点；card 日志 `kind=stale … qid=I.1.subset-2 stale=1` |
| a4 | `a4-bare-letter-compat` | 全新 → Q1 → **在输入框手打裸字母 `A` 并发送**（不点卡片） | 发送裸 `A`；气泡 `A`；反馈 `✅ 对了！…`（无 `题号`）；判 Q1 对 → history `[I.1.subset-1]`、`issued_qid → I.1.subset-2` | 发送仍是裸 `A`（服务端不改写用户消息）；气泡仍只有 `A`；反馈首段 **`题号：I.1.subset-1 · 你的选择：A`**；判 Q1 对 → history `[I.1.subset-1]`、`issued_qid → I.1.subset-2` |
| a5 | `a5-queued-click` | 全新 → Q1 → 发自由文本 `这道题背后的知识点能展开讲讲吗？`（走慢模型；mock 延迟 9s 才流式回复）→ **模型回合进行中真实点击 Q1 正确选项 A**（DSH 排队）→ 慢回复结束后处理排队消息 | 慢回复 `这是慢模型的通用回复（capture mock）。` 可见（`用时 9 秒`）；随后排队的裸 `A` 判 Q1 对：气泡 `A`、反馈无 `题号`；history `[I.1.subset-1]`、`issued_qid → I.1.subset-2` | 慢回复可见；随后排队的 **`> I.1.subset-1\nA`** 判 Q1 对：气泡 Q1 引用 + `A`、反馈首段 **`题号：I.1.subset-1 · 你的选择：A`**；history `[I.1.subset-1]`、`issued_qid → I.1.subset-2` |

> **渲染备注（用户气泡里的题号 chip）**：After 直接把 `> <qid>\n<letter>` 交给 DSH 输入框；DSH 的 message-quotes 把首行渲染成用户气泡里一个紧凑的**引用 chip**，在右对齐窄气泡里视觉上会**省略**（截图里是 `“I.1.sub...`，见 `after-a1-click-correct.png` / `after-a3-old-card-click.png`）。
> 题号的**完整值**仍在两处可见/可核：① 消息内容本身是 `> I.1.subset-1\nA`（DOM `bubble.raw === "I.1.subset-1\nA"`、`quoteText === "I.1.subset-1"`，复制该消息即得全文）；
> ② 回复第一段完整印出 `题号：I.1.subset-1 · 你的选择：A`；a3 的 stale 回复还把两个完整题号都写出来（`I.1.subset-1` / `I.1.subset-2`）。
> 本报告只如实记录 DSH 引用 chip 的默认渲染，未改 DSH 客户端样式；断言取 DOM 全文（`bubble.raw` / `bubble.text` / `quotes[0]`）与反馈原文。a4 手打裸字母不经过引用渲染，气泡仍只有 `A`。

## 方法

- **隔离**：5 场景 × 每侧 1 组全新隔离 DSH Web 实例（`dsh 0.3.0-rc.2`；独立 `DSH_HOME` / `SOKO_DSH_DATA` 在 `/tmp/ansqidcap/` 下；`~/.dsh/.credentials.yaml` 仅在存在时拷进隔离 `DSH_HOME`，mock provider 用 `CAP_MOCK_TOKEN`）；
  Before 端口 `4100–4104`（DSH Web）/ `4200–4204`（mock LLM），After 端口 `4120–4124` / `4220–4224`，Chrome CDP `9395`（headless Chromium 1217，1440×1000、zh-CN、浅色主题）。
  不触碰用户 live `~/.dsh/state/sokonanoda-dsh`，也不触碰用户运行中的 DSH Web（:3082）。
- **两侧各自跑自己修订的插件 + 题库**：
  - Before = `origin/main` @ `9aab61c46d50a2c1bd5c26c9f1fa99932e0f69ea`（`/tmp/ansqid-before-wt`；采集后仍 0 dirty）；
  - After = `8eb23adca7b88c1a8579576e0260d0680b8c6677`（ticket worktree = 本仓库目录；采集时 runtime 代码干净，见顶部）；
  - 两侧内核同一份二进制同一 sha256（见顶部；`compare-meta` 断言）。
- **起始种子**：每场景一个全新数据目录（无 `quiz/default.json`、无 `sessions.json`、无 history）；`order_mode` 默认 `sequential`。
  open 后先发 `/sokonanoda-fast-think on`（等 `data/sessions.json` 出现 `: true`），再发 `开始做题`；若最后一张 fence 不是 `question` 卡则继续发 `继续`（上限 8 轮，同 Host 测试；本次 mock/引擎下 `开始做题` 首轮即出 Q1 题卡）。
  Q1 = 渲染的 `.dslc-code-line` 文本 = `state.issued_qid`；正确字母 = 题库 `answer`；同时断言渲染的 4 个选项文本/题干与题库一致。
- **mock（`capture.mjs::startMock`，本地 `http://127.0.0.1:<mockPort>/v1`）** 按 system prompt 分类、**不读状态**：
  - `kind=translator`（`tactic 翻译器`）→ `{"step":"exact hwc' a","note":"…"}`（本次 5 场景都不触发翻译）；
  - `kind=title`（`Create a concise title…`）→ `做题会话`（立即）；
  - `kind=model`（其余慢模型/agent 请求）→ 流式 SSE 延迟 **9000ms** 后回 `这是慢模型的通用回复（capture mock）。`（a5 用这个延迟把点击排进队列；a1–a4 不触发 model 请求）。
- **动作**：
  - 发送文本 / 裸字母：聚焦 `[contenteditable="true"][role="textbox"]`，CDP `Input.insertText` + Enter；`/sokonanoda-fast-think on` 同法。
  - 点选项：**真实 CDP 鼠标事件**（`Input.dispatchMouseEvent` `mouseMoved` / `mousePressed` / `mouseReleased`），坐标取选项行 `.dslc-opt[data-letter="X"]` 的 `getBoundingClientRect()` 中心（先 `scrollIntoView`，再重测）；a1/a2/a5 点最后一张 fence，a3 用 `.dslc-code-line === Q1` **定位旧 Q1 fence**（非最后一张）。
- **读数**（DOM 读数一律在 **1440×1000** 视口下采集）：
  - 全部 `.dslc-fence`：`data-learn-card-fence`（kind）、`.dslc-code-line`（题号）、`.dslc-stem`、`.dslc-path-line`、每个 `.dslc-opt` 的 `data-letter` / `data-picked` / `data-pickable`；
  - 每条 `assistant-step`：`full` 文本 + **去掉 `.dslc-fence` 后的 feedback 文本**（离屏 clone 求 `innerText`，保留换行；断言按非空行）；
  - 每个用户气泡 `[data-message-bubble]`：`innerText`、`textContent`（raw）、`[data-quote-preview]` 数量与文本（`quotes`）；
  - 状态文件 `data/quiz/default.json`（保存 structured summary + raw）、`data/history/decisions.jsonl`（全量；`fast` 事件 `rule` / `text` / `time` / `ms`）、mock 请求记录（kind / at / stream / model）、Host server log 的 `route=` / `card fp=` 行（token 已脱敏）。
- **截屏**：真实应用截屏（`Page.captureScreenshot`）；为在一张图里同时看到题卡 + 用户气泡 + 反馈 + 新卡，`shotTurn` 临时把视口拉高（实际高度记在 `shotInfo.tall`，Before `1000–1823` / After `1000–1838`），截完恢复 1440×1000；DOM 断言不依赖拉高后的视口。
- **检查**：`capture.mjs` 内置断言表（`runSideChecks` + `runCompareChecks`），失败写入 `<side>-verify.json` 的 `failures`；`ALL CHECKS PASSED` 才 exit 0。

## Before 实测（`9aab61c4`）

`before-verify.json`：`side='before'`，**40 条 `before-*` 全 ✓**（另含 17 条 `compare-*`，见后文）。

### a1：点 Q1 正确选项 → 只发裸 `A`，反馈无题号

![before a1 click correct](before-a1-click-correct.png)

- 动作：真实点击 Q1 `I.1.subset-1` 的 A 行（`fence.index=0`, `wasLastFence=true`, `pickableBefore=true`）。
- 意图消息：`decisions.jsonl` `fast` 事件 `rule=answer, text="A"`；server log `route=card:answer … lastUser="A"`；`card … kind=answer chars=166 card=1 qid=I.1.subset-2`（新卡 Q2）。
- 气泡：`{text:"A", raw:"A", quoteCount:0}` —— 只有孤零零的字母。
- 反馈（去 fence）：`✅ 对了！继续这样推下去就好。 正确答案：A. ∀ (x : α), x ∈ A → x ∈ B 解析：子集的定义是一条全称箭头：Set.subset_def。证包含只需一个方向。 出处：lib/Set.sokonanoda:159` —— 无 `题号`、无 `你的选择`、无 Q1。
- 状态：`history=[{qid:I.1.subset-1, choice:1, correct:true}]`（1 条）、`issued_qid=I.1.subset-2`、`skipped=[]`。
- 卡面：旧 Q1 卡 `picked=['A']`、其余 3 项不可点；最后一张 Q2 `I.1.subset-2` 4 项可点。
- mock：0 translator / 0 model（仅 `开始做题` 的 1 次 title）；`newMockRequests=[]`。

### a2：点错误选项 B → 首次答错提示，无题号、不记分

![before a2 click wrong retry](before-a2-click-wrong-retry.png)

- 动作：真实点击 Q1 的 B 行（正确答案 A → 首次答错）。
- 意图消息：`fast rule=answer text="B"`；server log `lastUser="B"`；`card … kind=answer chars=64 card=1 qid=I.1.subset-1`（重发 Q1 卡）。
- 气泡：`{text:"B", raw:"B", quoteCount:0}`。
- 反馈（非空行）：`❌ 这个不对，再想一次 —— 先看提示，别急着换题：` / `💡 能把 A ⊆ B 展开成一条全称箭头，并判断何时只需单向成立。` —— 无 `题号`/`你的选择`/Q1。
- 卡面：旧 Q1 卡 `picked=['B']`、不可点；最后一张是**重发的 Q1** `I.1.subset-1`（4 项可点、无 picked）；fence 数 1 → 2。
- 状态：`history=[]`、`issued_qid=I.1.subset-1`、`skipped=[]`、`last_decision.qid=I.1.subset-1`（不记分不推进；只有 `last_decision.reason` 由 `sequential` 被 dry-run 探针翻成 `resume`，见「实现观察」）。
- mock：0 translator / 0 model；`newMockRequests=[]`。

### a3：换一题后点旧 Q1 卡的正确 A → 被判成当前 Q2（误记分）

| 点之前（`换一题` 后：Q1 卡仍在、Q2 已发出） | 点旧 Q1 的 A 后（误判到 Q2，推进到 Q3） |
|---|---|
| ![before a3 setup](before-a3-old-card-click-setup.png) | ![before a3 old card click](before-a3-old-card-click.png) |

- 准备：`换一题` → `fast rule=next text="换一题"`；日志 `route=card:next … lastUser="换一题"` → `card … kind=next chars=0 card=1 qid=I.1.subset-2`；
  状态 `issued_qid=I.1.subset-2`、`skipped=['I.1.subset-1']`、`history=[]`；旧 Q1 卡在屏上仍 4 项可点（未 picked）。
- 动作：真实点击**旧 Q1 fence** 的 A 行（`fence.index=0`, `wasLastFence=false`, `fenceCode=I.1.subset-1`）。
- 意图消息：`fast rule=answer text="A"`（裸字母）；日志 `route=card:answer … lastUser="A"`；`card … kind=answer chars=168 card=1 qid=I.1.subset-3`。
- 气泡：`{text:"A", raw:"A", quoteCount:0}`。
- 反馈：`✅ 对了！继续这样推下去就好。 正确答案：A. intro x 解析：⊆ 展开是 ∀ x, …，所以先 intro x 把「任意 x」拿进语境；Set.ext 是证相等的。 出处：lib/Set.sokonanoda:159`
  —— 这是 **Q2 (`I.1.subset-2`) 的答案与解析**；无 `题号`、无 `你点的是`/`没有记分`/`当前已经换到` 任何 stale 提示。
- 状态（**核心误记分实测**）：`outcome=graded-as-current-Q2`；`history=[{qid:I.1.subset-2, choice:1, correct:true}]`（1 条，记到**当前 Q2**）、`issued_qid=I.1.subset-3`、`skipped=['I.1.subset-1']`；
  **Q1 从未进入 history**（用户点的正是 Q1 的正确 A）。点过的旧 Q1 卡 `picked=['A']`、不可点；最后一张 `I.1.subset-3` 4 项可点。
- 说明：本次 Q1 与 Q2 的正确答案都是 A（`clickedLetterAlsoCorrectForQ2=true`），所以裸 `A` 直接被判成 Q2 正确并推进；`capture.mjs` 的断言按 `clickedLetterAlsoCorrectForQ2` 分支（若不巧为 false 则断言「对 Q2 的 ❌ 重试且停在 Q2」），并如实记录 `outcome`。两种情形都证明同一件事：**Before 把旧卡点击应用到了当前题**。
- mock：0 translator / 0 model。

### a4：手打裸 `A` → 兼容判分，反馈无题号，气泡仍裸字母

![before a4 bare letter](before-a4-bare-letter-compat.png)

- 动作：输入框手打 `A` + Enter（无点击，`click=null`）。
- 意图消息：`fast rule=answer text="A"`；日志 `route=card:answer … lastUser="A"`；`card … kind=answer chars=163 card=1 qid=I.1.subset-2`。
- 气泡：`{text:"A", raw:"A", quoteCount:0}`；未点卡片 → 旧 Q1 卡仍未 picked。
- 反馈：`✅ 对了！保持这个节奏。 正确答案：A. ∀ (x : α), x ∈ A → x ∈ B 解析：… 出处：lib/Set.sokonanoda:159`（无 `题号`）。
- 状态：`history=[{qid:I.1.subset-1, correct:true}]`、`issued_qid=I.1.subset-2`、`skipped=[]`；新 Q2 卡 4 项可点。
- mock：0 translator / 0 model。

### a5：慢模型回合中点击 → 排队；慢回复后裸 `A` 判 Q1 对

![before a5 queued click](before-a5-queued-click.png)

- 慢回合：发 `这道题背后的知识点能展开讲讲吗？` → 转为慢模型（`kind=model` 请求 1 次，`at=2026-12-26T04:08:45.562Z`；mock 延迟 9s）；回复 `这是慢模型的通用回复（capture mock）。` 作为第 2 个 assistant-step 可见（`用时 9 秒`）。
- 点击时机：**在慢模型回合进行中**真实点击 Q1 的 A 行 —— 点击时刻 = model 请求 **+1534ms**（`clickAt=2026-12-26T04:08:47.096Z`），慢回复要到 +9s 才结束。点击后当时用户气泡尚未出现（排队中）。
- 排队处理：慢回复结束后 DSH 处理排队的 `A`：`fast rule=answer text="A"` 于 model 请求 **+11078ms**（点击后 **+9544ms**）；日志 `route=card:answer … lastUser="A"`；`card … kind=answer chars=163 card=1 qid=I.1.subset-2`。
- 气泡：最后一条用户气泡 `{text:"A", raw:"A", quoteCount:0}`（点击排队后出现）；反馈 `✅ 对了！…` 无 `题号`。
- 状态：`history=[{qid:I.1.subset-1, correct:true}]`、`issued_qid=I.1.subset-2`；旧 Q1 卡 `picked=['A']` 不可点，新 Q2 卡 4 项可点。
- mock：`model=1`、translator 0；`title=1`（`开始做题` 时）；`newMockRequests=[model @ 04:08:45.562Z]`。

## After 实测（`8eb23adc`）

`after-verify.json`：`side='after'`，**40 条 `after-*` 全 ✓**（另含 17 条 `compare-*`）。下面「真实点击」均为 CDP 鼠标事件。

### a1：点 Q1 正确选项 → 发送 `> I.1.subset-1\nA`，气泡带 Q1 引用，反馈首段带题号

![after a1 click correct](after-a1-click-correct.png)

- 动作：真实点击 Q1 `I.1.subset-1` 的 A 行（最后一张 fence）。
- 意图消息：`fast rule=answer text="> I.1.subset-1\nA"`；server log `route=card:answer … lastUser="> I.1.subset-1 A"`；`card … kind=answer chars=189 card=1 qid=I.1.subset-2`。
- 用户气泡：`{text:"I.1.subset-1\n\nA", raw:"I.1.subset-1\nA", quoteCount:1, quotes:["I.1.subset-1"]}` —— 两条可见行：Q1 引用 chip + `A`（渲染备注见上：chip 在窄气泡里省略显示为 `“I.1.sub...`；DOM 全文与复制文本完整）。
- 反馈（非空行）：[0] **`题号：I.1.subset-1 · 你的选择：A`**，[1] `✅ 对了！思路已经对了。 正确答案：A. ∀ (x : α), x ∈ A → x ∈ B 解析：子集的定义是一条全称箭头：Set.subset_def。证包含只需一个方向。 出处：lib/Set.sokonanoda:159`（截图中两段分开渲染）。
- 状态：`history=[{qid:I.1.subset-1, choice:1, correct:true}]`（恰 1 条，只有 Q1）、`issued_qid=I.1.subset-2`、`skipped=[]`。
- 卡面：旧 Q1 卡 `picked=['A']`、其余 3 项不可点；最后一张 Q2 `I.1.subset-2` 4 项可点。
- mock：0 translator / 0 model；`newMockRequests=[]`。

### a2：点错误选项 B → 重试提示首行带题号，不记分、不推进

![after a2 click wrong retry](after-a2-click-wrong-retry.png)

- 动作：真实点击 Q1 的 B 行（Q1 正确答案 A → 首次答错）。
- 意图消息：`fast rule=answer text="> I.1.subset-1\nB"`；日志 `route=card:answer … lastUser="> I.1.subset-1 B"`；`card … kind=answer chars=90 card=1 qid=I.1.subset-1`（重发 Q1 卡）。
- 气泡：`{text:"I.1.subset-1\n\nB", raw:"I.1.subset-1\nB", quoteCount:1, quotes:["I.1.subset-1"]}`。
- 反馈（非空行）：[0] **`题号：I.1.subset-1 · 你的选择：B`**，[1] `❌ 这个不对，再想一次 —— 先看提示，别急着换题：`，[2] `💡 能把 A ⊆ B 展开成一条全称箭头，并判断何时只需单向成立。`（截图里 `题号…` 自成一段）。
- 卡面：旧 Q1 卡 `picked=['B']` 不可点；最后一张是重发的 Q1 `I.1.subset-1`（4 项可点、无 picked）；fence 数 2。
- 状态：`history=[]`、`issued_qid=I.1.subset-1`、`skipped=[]`、`last_decision.qid=I.1.subset-1`（不记分不推进；仅 `last_decision.reason` 由 `sequential` 被探针翻成 `resume`）。
- mock：0 translator / 0 model；`newMockRequests=[]`。

### a3：换一题后点旧 Q1 卡的正确 A → stale 拒判，不记分、留在 Q2

| 点之前（`换一题` 后：Q1 卡仍在、Q2 已发出） | 点旧 Q1 的 A 后（`你点的是 I.1.subset-1，但当前已经换到 I.1.subset-2 了；这条没有记分。` + Q2 卡重发） |
|---|---|
| ![after a3 setup](after-a3-old-card-click-setup.png) | ![after a3 old card click](after-a3-old-card-click.png) |

- 准备：`换一题` → `fast rule=next text="换一题"`；日志 `route=card:next … lastUser="换一题"` → `card … kind=next chars=0 card=1 qid=I.1.subset-2`；
  状态 `issued_qid=I.1.subset-2`、`skipped=['I.1.subset-1']`、`history=[]`；旧 Q1 卡在屏上仍 4 项可点（未 picked）。
- 动作：真实点击**旧 Q1 fence** 的 A 行（`fence.index=0`, `wasLastFence=false`, `fenceCode=I.1.subset-1`）。
- 意图消息：`fast rule=answer text="> I.1.subset-1\nA"`；日志 `route=card:answer … lastUser="> I.1.subset-1 A"`；
  `card fp=8e7acefa kind=stale chars=66 card=1 qid=I.1.subset-2 stale=1 150ms`（Host 明确标记 stale）。
- 气泡：`{text:"I.1.subset-1\n\nA", raw:"I.1.subset-1\nA", quoteCount:1, quotes:["I.1.subset-1"]}`；点过的旧 Q1 卡 `picked=['A']` 不可点；新 Q2 卡 4 项可点。
- 反馈（非空行，完整题号）：
  - [0] **`你点的是 I.1.subset-1，但当前已经换到 I.1.subset-2 了；这条没有记分。`**
  - [1] `下面是当前题，按它重新作答就行。`
  - 随后是最后一张 fence：**当前 Q2 `I.1.subset-2` 题卡**（重新发出，4 项可点）。
- 状态（**不记分/不推进**）：`history=[]`（仍 0，Q1/Q2 都不在）、`issued_qid=I.1.subset-2`（仍 Q2）、`skipped=['I.1.subset-1']`、`last_decision.qid=I.1.subset-2`；
  与点击前逐字段比较只有 `last_decision.reason` 被只读探针由 `sequential` 翻成 `resume`（`stateChangedByClick=true` 仅此一项；`history`/`issued_qid`/`issued_at`/`skipped`/`theta` 等全不变）。
- mock：0 translator / 0 model；`newMockRequests=[]`。

### a4：手打裸 `A` → 仍兼容判分；气泡不变，反馈带题号

![after a4 bare letter](after-a4-bare-letter-compat.png)

- 动作：输入框手打 `A` + Enter（`click=null`；未点击）。
- 意图消息：`fast rule=answer text="A"`（**仍是裸字母**）；日志 `route=card:answer … lastUser="A"`；`card … kind=answer chars=193 card=1 qid=I.1.subset-2`。
- 气泡：`{text:"A", raw:"A", quoteCount:0}` —— 用户气泡保持裸字母（服务端没有改写/补题号）。
- 反馈（非空行）：[0] **`题号：I.1.subset-1 · 你的选择：A`**，[1] `✅ 对了！很好，就这样一点点来。 正确答案：A. ∀ (x : α), x ∈ A → x ∈ B 解析：… 出处：lib/Set.sokonanoda:159`。
- 状态：`history=[{qid:I.1.subset-1, correct:true}]`、`issued_qid=I.1.subset-2`、`skipped=[]`；新 Q2 卡 4 项可点；旧 Q1 卡未 picked（未点卡片）。
- mock：0 translator / 0 model；`newMockRequests=[]`。

### a5：慢模型回合中点击 → 排队 `> I.1.subset-1\nA`；慢回复后判 Q1 对并带题号

![after a5 queued click](after-a5-queued-click.png)

- 慢回合：发 `这道题背后的知识点能展开讲讲吗？` → `kind=model` 请求 1 次（`at=2026-12-26T04:10:33.614Z`；mock 延迟 9s）；回复 `这是慢模型的通用回复（capture mock）。` 为第 2 个 assistant-step（`用时 9 秒`）。
- 点击时机：**慢模型回合进行中**真实点击 Q1 的 A 行 —— 点击 = model 请求 **+1565ms**（`clickAt=2026-12-26T04:10:35.179Z`）；DSH 把 `> I.1.subset-1\nA` 排队。
- 排队处理：慢回复结束后处理排队消息：`fast rule=answer text="> I.1.subset-1\nA"` 于 model 请求 **+11182ms**（点击后 **+9617ms**）；日志 `route=card:answer … lastUser="> I.1.subset-1 A"`；`card … kind=answer chars=189 card=1 qid=I.1.subset-2`。
- 气泡：最后一条用户气泡 `{text:"I.1.subset-1\n\nA", raw:"I.1.subset-1\nA", quoteCount:1, quotes:["I.1.subset-1"]}`；反馈 [0] `题号：I.1.subset-1 · 你的选择：A`，[1] `✅ 对了！保持这个节奏。 正确答案：A. ∀ …`。
- 状态：`history=[{qid:I.1.subset-1, choice:1, correct:true}]`、`issued_qid=I.1.subset-2`；旧 Q1 卡 `picked=['A']` 不可点；新 Q2 卡 4 项可点。
- assistant 顺序：[`Q1 题卡`, `这是慢模型的通用回复（capture mock）。`, `题号：I.1.subset-1 · 你的选择：A` + 反馈 + Q2 卡]。
- mock：`model=1`、translator 0；`newMockRequests=[model @ 04:10:33.614Z]`。

## Before ↔ After 对照结果（17 条 `compare-*`，全 ✓）

同一次运行里两侧都采集到时生成；逐条对应上表差异（实际 qid：Q1=`I.1.subset-1`、Q2=`I.1.subset-2`、Q3=`I.1.subset-3`）。

| 对照 | 断言要点（实测） |
|---|---|
| `compare-meta` ×3 | ① Before 基线工作树干净且钉在 `9aab61c4`；② After runtime 插件代码（`client.js`/`index.js`/`lib/*.mjs`）在采集时已提交且干净（`afterCodeDirty=[]`，dirty 仅报告目录；证据钉在 `8eb23adc`）；③ 两侧同内核 sha256 `033413f0…`、同版本 `sokonanoda 0.100.0` |
| `compare-a1` ×3 | 两侧点同一题 Q1 的同一正确选项 A，都判对并推进到同一 Q2；Before 气泡裸 `A` + 反馈无题号，After 气泡 Q1 引用 + `A` + 反馈首行 `题号：I.1.subset-1 · 你的选择：A`；两侧 picked 状态都保留（旧卡 A `data-picked=1` 其余不可点、新卡 4 项可点） |
| `compare-a2` ×2 | 两侧点同一错误选项 B，都走首次答错重试（history 0、`issued_qid` 仍 Q1、同一 Q1 卡重发、旧选项 picked B 不可点）；Before 气泡裸 `B` + 重试文本无题号；After 气泡 Q1 引用 + `B` + 重试首行 `题号：I.1.subset-1 · 你的选择：B` |
| `compare-a3` ×5 | 两侧同 Q1/Q2、同 `换一题` 跳过 Q1、同点旧 Q1 的 A；**Before** 裸 `A` 被误判到当前 Q2：history 得 Q2、`issued_qid` 推进到 Q3、点过的 Q1 永不记分、无 stale 提示无题号；**After** `> I.1.subset-1\nA` → stale 回复点名 Q1/Q2/`没有记分` 且不记分：history 0、`issued_qid` 仍 Q2、Q2 卡重发；结果分叉（Before 记了 Q2 并走到 Q3，After 什么都没记并留在 Q2）；日志分叉（Before `kind=answer qid=I.1.subset-3`，After `kind=stale stale=1 qid=I.1.subset-2`） |
| `compare-a4` ×2 | 两侧都手打裸 `A`（`decisions text="A"`、气泡都只有 `A`、Q1 正确 → 同一 Q2）；Before 反馈无题号；After 反馈首行 `题号：I.1.subset-1 · 你的选择：A` 而气泡保持裸字母（兼容） |
| `compare-a5` ×2 | 两侧都在 9s 慢模型回合进行中点击（+1534ms / +1565ms），都等慢回复结束后才判分（+11078ms / +11182ms）；两侧排队的点击都正确判 Q1 对并推进到同一 Q2；Before 排队消息是裸字母 + 反馈无题号，After 是 `> I.1.subset-1\nA` + 气泡 Q1 引用 + 反馈首行 `题号：I.1.subset-1 · 你的选择：A` |

## 机器读数汇总

### Before（`9aab61c4`）

| 读数 | a1 | a2 | a3 | a4 | a5 |
|---|---|---|---|---|---|
| 首题 / 正确答案 | `I.1.subset-1` / A | `I.1.subset-1` / A | `I.1.subset-1` / A（`换一题` → `I.1.subset-2` / A） | `I.1.subset-1` / A | `I.1.subset-1` / A |
| 动作 | 点正确 A | 点错误 B | 点旧 Q1 卡正确 A | 手打裸 `A` | 慢回合中点正确 A（排队） |
| 意图消息（decisions `fast.text`） | `A` | `B` | `A` | `A` | `A` |
| 用户气泡（raw） | `A` | `B` | `A` | `A` | `A` |
| 反馈（去 fence 首行） | `✅ 对了！…`（无题号） | `❌ 这个不对…`（无题号） | `✅ 对了！… 正确答案：A. intro x`（**Q2 的**；无题号/无 stale） | `✅ 对了！…`（无题号） | `✅ 对了！…`（无题号） |
| 判分结果 / `outcome` | Q1 对 | 首次答错重试 | `graded-as-current-Q2`（**误记到 Q2**） | Q1 对 | Q1 对（排队后） |
| `history`（qid…） | `[I.1.subset-1]` correct | `[]` | **`[I.1.subset-2]` correct** | `[I.1.subset-1]` correct | `[I.1.subset-1]` correct |
| `issued_qid` | `I.1.subset-2` | `I.1.subset-1`（不变） | `I.1.subset-3`（推进） | `I.1.subset-2` | `I.1.subset-2` |
| `skipped` | `[]` | `[]` | `['I.1.subset-1']` | `[]` | `[]` |
| 最后一张卡 | Q2 `I.1.subset-2` 4 可点 | Q1 `I.1.subset-1` 重发 4 可点 | Q3 `I.1.subset-3` 4 可点 | Q2 `I.1.subset-2` 4 可点 | Q2 `I.1.subset-2` 4 可点 |
| 旧/点过的卡 picked | Q1 `[A]`，0 可点 | Q1 `[B]`，0 可点 | Q1 `[A]`，0 可点 | Q1 无 picked（未点） | Q1 `[A]`，0 可点 |
| card 日志 | `kind=answer qid=I.1.subset-2` | `kind=answer qid=I.1.subset-1`（重发） | `kind=answer qid=I.1.subset-3` | `kind=answer qid=I.1.subset-2` | `kind=answer qid=I.1.subset-2` |
| 新 mock 请求 | `[]` | `[]` | `[]`（`换一题` 也 `[]`） | `[]` | `[model]`（1 次；9s 延迟） |
| translator / model（全程） | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 1 |
| fast 事件（点击/动作） | 1（`answer`） | 1（`answer`） | 1（`answer`；setup `next`） | 1（`answer`） | 1（`answer`；慢回合无 fast 行） |
| 状态文件是否变化（语义） | 是（记分+推进） | 否（仅 `last_decision.reason`） | 是（误记 Q2+推进） | 是（记分+推进） | 是（记分+推进） |
| a5 时间线（相对 model 请求） | — | — | — | — | click +1534ms；answer fast 事件 +11078ms（点击后 +9544ms） |
| 截图（宽×高） | 1440×1289 | 1440×1283 | setup 1440×1221；结果 1440×1823 | 1440×1289 | 1440×1000 |

### After（`8eb23adc`）

| 读数 | a1 | a2 | a3 | a4 | a5 |
|---|---|---|---|---|---|
| 首题 / 正确答案 | `I.1.subset-1` / A | `I.1.subset-1` / A | `I.1.subset-1` / A（`换一题` → `I.1.subset-2` / A） | `I.1.subset-1` / A | `I.1.subset-1` / A |
| 动作 | 点正确 A | 点错误 B | 点旧 Q1 卡正确 A | 手打裸 `A` | 慢回合中点正确 A（排队） |
| 意图消息（decisions `fast.text`） | `> I.1.subset-1\nA` | `> I.1.subset-1\nB` | `> I.1.subset-1\nA` | `A`（裸字母兼容） | `> I.1.subset-1\nA` |
| 用户气泡（raw → 渲染） | `I.1.subset-1\nA`（Q1 引用 + A） | `I.1.subset-1\nB` | `I.1.subset-1\nA` | `A`（裸） | `I.1.subset-1\nA` |
| 反馈（去 fence 首行） | `题号：I.1.subset-1 · 你的选择：A` → `✅ 对了！…` | `题号：I.1.subset-1 · 你的选择：B` → `❌ 这个不对…` → `💡…` | `你点的是 I.1.subset-1，但当前已经换到 I.1.subset-2 了；这条没有记分。` → `下面是当前题，按它重新作答就行。` | `题号：I.1.subset-1 · 你的选择：A` → `✅ 对了！…` | `题号：I.1.subset-1 · 你的选择：A` → `✅ 对了！…` |
| 判分结果 / `outcome` | Q1 对 | 首次答错重试 | `retry-or-stale-at-Q2`（**stale 拒判**） | Q1 对 | Q1 对（排队后） |
| `history`（qid…） | `[I.1.subset-1]` correct | `[]` | `[]`（**无新增**） | `[I.1.subset-1]` correct | `[I.1.subset-1]` correct |
| `issued_qid` | `I.1.subset-2` | `I.1.subset-1`（不变） | `I.1.subset-2`（**不变**） | `I.1.subset-2` | `I.1.subset-2` |
| `skipped` | `[]` | `[]` | `['I.1.subset-1']` | `[]` | `[]` |
| 最后一张卡 | Q2 `I.1.subset-2` 4 可点 | Q1 `I.1.subset-1` 重发 4 可点 | Q2 `I.1.subset-2` 重发 4 可点 | Q2 `I.1.subset-2` 4 可点 | Q2 `I.1.subset-2` 4 可点 |
| 旧/点过的卡 picked | Q1 `[A]`，0 可点 | Q1 `[B]`，0 可点 | Q1 `[A]`，0 可点 | Q1 无 picked（未点） | Q1 `[A]`，0 可点 |
| card 日志 | `kind=answer qid=I.1.subset-2` | `kind=answer qid=I.1.subset-1`（重发） | **`kind=stale … qid=I.1.subset-2 stale=1`** | `kind=answer qid=I.1.subset-2` | `kind=answer qid=I.1.subset-2` |
| 新 mock 请求 | `[]` | `[]` | `[]`（`换一题` 也 `[]`） | `[]` | `[model]`（1 次；9s 延迟） |
| translator / model（全程） | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 1 |
| fast 事件（点击/动作） | 1（`answer`） | 1（`answer`） | 1（`answer`；setup `next`） | 1（`answer`） | 1（`answer`；慢回合无 fast 行） |
| 状态文件是否变化（语义） | 是（记分+推进） | 否（仅 `last_decision.reason`） | 否（仅 `last_decision.reason`；不记分不推进） | 是（记分+推进） | 是（记分+推进） |
| a5 时间线（相对 model 请求） | — | — | — | — | click +1565ms；answer fast 事件 +11182ms（点击后 +9617ms） |
| 截图（宽×高） | 1440×1351 | 1440×1345 | setup 1440×1221；结果 1440×1838 | 1440×1329 | 1440×1034 |

> 日志里的 `lastUser` 由 quiz 服务把换行折成空格后打印：`> I.1.subset-1 A`；`decisions.jsonl` 的 `fast.text` 保留原始换行 `"> I.1.subset-1\nA"`。墙钟只作参考，证据以 DOM 读数、状态、`decisions`、mock 请求与 server log 为准。

## 原始日志切片

**Before**（`decisions.jsonl` 的 `fast` 行 + server log `route=`/`card fp=` 行，节选；完整在 `before-verify.json` 各场景的 `clickFastEvents` / `newServerLogLines` / `setup`）：

```text
a1  route=card:answer … lastUser="A"            → card … kind=answer chars=166 card=1 qid=I.1.subset-2
    fast {rule:"answer", text:"A", ms:1960}      history [I.1.subset-1] · issued I.1.subset-2
a2  route=card:answer … lastUser="B"            → card … kind=answer chars=64  card=1 qid=I.1.subset-1  (重发 Q1)
    fast {rule:"answer", text:"B", ms:382}       history [] · issued I.1.subset-1
a3  route=card:next   … lastUser="换一题"        → card … kind=next   chars=0   card=1 qid=I.1.subset-2
    route=card:answer … lastUser="A"            → card … kind=answer chars=168 card=1 qid=I.1.subset-3
    fast {rule:"answer", text:"A", ms:1754}      history [I.1.subset-2] · issued I.1.subset-3 · skipped [I.1.subset-1]
a4  route=card:answer … lastUser="A"            → card … kind=answer chars=163 card=1 qid=I.1.subset-2
    fast {rule:"answer", text:"A", ms:1734}      history [I.1.subset-1] · issued I.1.subset-2
a5  model 请求 @04:08:45.562Z（9s 延迟）→ 04:08:47.096Z 点击（+1534ms）
    route=card:answer … lastUser="A"            → card … kind=answer chars=163 card=1 qid=I.1.subset-2
    fast {rule:"answer", text:"A", ms:1999} @04:08:56.640Z（+11078ms）  history [I.1.subset-1] · issued I.1.subset-2
```

**After**：

```text
a1  route=card:answer … lastUser="> I.1.subset-1 A" → card … kind=answer chars=189 card=1 qid=I.1.subset-2
    fast {rule:"answer", text:"> I.1.subset-1\nA", ms:1578}     history [I.1.subset-1] · issued I.1.subset-2
a2  route=card:answer … lastUser="> I.1.subset-1 B" → card … kind=answer chars=90  card=1 qid=I.1.subset-1  (重发 Q1)
    fast {rule:"answer", text:"> I.1.subset-1\nB", ms:454}      history [] · issued I.1.subset-1
a3  route=card:next   … lastUser="换一题"            → card … kind=next   chars=0   card=1 qid=I.1.subset-2
    route=card:answer … lastUser="> I.1.subset-1 A" → card … kind=stale  chars=66  card=1 qid=I.1.subset-2 stale=1
    fast {rule:"answer", text:"> I.1.subset-1\nA", ms:151}      history [] · issued I.1.subset-2 · skipped [I.1.subset-1]
a4  route=card:answer … lastUser="A"                → card … kind=answer chars=193 card=1 qid=I.1.subset-2
    fast {rule:"answer", text:"A", ms:1544}                     history [I.1.subset-1] · issued I.1.subset-2
a5  model 请求 @04:10:33.614Z（9s 延迟）→ 04:10:35.179Z 点击（+1565ms）
    route=card:answer … lastUser="> I.1.subset-1 A" → card … kind=answer chars=189 card=1 qid=I.1.subset-2
    fast {rule:"answer", text:"> I.1.subset-1\nA", ms:1812} @04:10:44.796Z（+11182ms）  history [I.1.subset-1] · issued I.1.subset-2
```

## Live 场景回放（`live-replay.mjs` / `live-replay.json`）

> 本小节是两个文件由 lead 在隔离副本上生成并放进本目录的**现场场景回放**：`live-replay.mjs` 把真实 live 状态
> `~/.dsh/state/sokonanoda-dsh/quiz/default.json` **只读复制**到临时目录后跑 quiz 服务；**从未写过 live 状态**，`capture.mjs` 也不读写 live 目录。

- **现场上下文**（用户 2026-12-26 11:26:14 点 `I.11.symdiff-2` 的 A；当时主模型在跑上一条回合，`A` 被排队）：后来排队的 `A` 在 03:35:41Z 被快路径正确判分——
  11:55 的 live `history` 已含 `I.11.symdiff-2`（choice 1, correct true, at `2026-12-26T03:35:41Z`）与 `I.11.symdiff-3`（choice 4, correct true）；
  `decisions.jsonl` 有 `fast rule=answer text="A"`。issue 里「当前状态」那句写于 11:35（当时 `symdiff-2` 尚未记分）；live `issued_qid` 之后自然推进（回放复制时 `issued_qid=I.11.symdiff-4`、history 237 条、`oldQidInLiveHistory=true`）。
- **回放消息**：修复后客户端会发的 `> I.11.symdiff-2\nA`（`live-replay.json` 的 `at=2026-12-26T04:06:07.725Z`；运行方式 `node reports/2026-12-26-answer-qid/live-replay.mjs [--json]`）。
- **Case 1 — 当前 live 状态原样**（`issued_qid=I.11.symdiff-4`，`symdiff-2` 已在 history 里）：
  - 回复首行 **`你点的是 I.11.symdiff-2，但当前已经换到 I.11.symdiff-4 了；这条没有记分。`**，随后 `下面是当前题，按它重新作答就行。` + 当前题卡（`replyCardCode=I.11.symdiff-4`）；
  - `replyHasGrade=false`、`replyHasStaleText=true`、`x-quiz-stale: 1`；`history 237 → 237`、`issued I.11.symdiff-4 → I.11.symdiff-4`；最后一条 history 仍是 `I.11.symdiff-3`（不写盘、不推进、不误记）。
- **Case 2 — 点击时刻的还原副本**（`issued_qid` 放回 `I.11.symdiff-2`，并从 history 摘掉之后的 `I.11.symdiff-2`、`I.11.symdiff-3` 两条 → 235 条）：
  - 回复首行 **`题号：I.11.symdiff-2 · 你的选择：A`**，随后 `✅ 对了！这一步很稳。` / `正确答案：A. A △ ∅ = A` / 解析 / 出处，再接下一题卡（`replyCardCode=I.11.symdiff-3`）；
  - `replyHasGrade=true`、`replyHasStaleText=false`、无 `x-quiz-stale` 头；`history 235 → 236`（末条 `{qid:I.11.symdiff-2, choice:1, correct:true}`）、`issued I.11.symdiff-2 → I.11.symdiff-3`。
- 结论：同一句 `> I.11.symdiff-2\nA` 在**当前**状态是 stale 拒判（不记分、给当前题），在**点击时刻**的状态正常判对并带题号。回放脚本只读 live（复制到 `/tmp` 后删临时目录），live 状态未被写入；live 复制时是 `issued_qid=I.11.symdiff-4` / 237 条（`live-replay.json` 记录 `source` 与 `liveStateAtCopy`），之后 live 仍由用户正常做题自行推进。

## 断言调整与实现观察

- **qid 不硬编码**：Q1/Q2/Q3（`I.1.subset-1` / `I.1.subset-2` / `I.1.subset-3`）均从渲染的 `.dslc-code-line` + `state.issued_qid` 读取并记入 verify JSON；`compare-*` 核对两侧同题；正确字母由题库 `answer` 查出。
- **a3 Before 的结局按实测记录**：Q1 与 Q2 正确答案都是 A，所以旧 Q1 的 A 被当成当前 Q2 的正确 A：`outcome='graded-as-current-Q2'`（history `[I.1.subset-2]`、`issued → I.1.subset-3`）。断言按 `clickedLetterAlsoCorrectForQ2` 分支（若为 false 则断言对 Q2 的 ❌ 重试且停在 Q2），两种都断言 Q1 永不记分、无 stale 文案、无题号；实际分支与读数写入 verify JSON。
- **反馈行解析**：After 的 `题号：…` 与 `✅/❌` 之间有空行（`da846d53` 的 `formatFeedback` 调整，使其在聊天 markdown 里自成一段）；断言用「非空行」列表（`feedbackLines[0]` = `题号：…`，`feedbackLines[1]` = `✅/❌…`），截图可见两段分开渲染。Before 无 `题号` 行。
- **鼓励语是随机的**：`pickEncouragement()` 每次运行措辞不同（如 a1 Before 首次探针是「保持这个节奏」，最终采集是「继续这样推下去就好」）；断言只检查 `✅ 对了` / `❌ 这个不对` 前缀与行结构，README 引的是**最终采集**原文。
- **「不记分/不推进」≠ 状态文件逐字节不变**：a2（重试）与 a3 After（stale）里，只读探针（`engineNext` / `currentIssuedQuestion`）会把 `last_decision.reason` 从 `sequential` 翻成 `resume`；`history`、`issued_qid`、`issued_at`、`skipped`、`theta` 等语义字段全部不变。断言按语义字段核（`stateChangedByAction`/`stateChangedByClick` 仅作记录）；Before 的 a3 则是真正写盘（history + issued 都变）。
- **a4 兼容**：手打裸字母时用户气泡保持 `A`（两侧一致），服务端只在反馈里补 `题号：I.1.subset-1 · 你的选择：A`；`decisions`/server log 的 `lastUser` 仍是 `A`，与 a1/a5 的 tag 消息形成对照。
- **a5 排队**：慢模型 mock 延迟 9s；点击确实发生在慢回合进行中（+1.5s），排队消息在慢回复结束后才被判（+11.1~11.2s）；Before 的排队消息是裸 `A`、After 是 `> I.1.subset-1\nA`，两者都判到正确的 Q1。该场景验证的是「消息带 qid 后延后判卷仍对得上」，未测试 issue §4 的「忙碌时直接快答/UI 提示已排队」调度改进（不在本契约内）。
- **引用 chip 渲染**：见「场景总表」下的渲染备注（DSH 把 `> <qid>` 渲染为紧凑引用 chip，右对齐窄气泡里视觉省略；DOM/复制文本与反馈里的题号完整）。
- **After 的 `kind=stale` 标记**：Host 卡日志出现 `kind=stale … stale=1`（Before 同位置是 `kind=answer qid=Q3`）；`compare-a3` 把这条日志分叉也作为检查项。

## 未覆盖 / 边界

- a5 用本地 mock 慢模型（9s 延迟）模拟「主模型回合进行中」；DSH 的 inbox 排队路径与现场一致，但不是真实主模型/工具回合。
- 现场 11:26:14 那次排队的原始回合已由 live 记录收尾（03:35:41Z 已判 `I.11.symdiff-2` 对）；`live-replay` 是对**当前 live 副本**与**重建的点击时刻副本**回放，不是重放原始排队回合。
- 无 `code` 的旧卡/手工卡回退裸字母（`client.js` 的 fallback）、`formatOpenFeedback` 的开放题 `题号：<qid>`、第二次答错路径、其它工具（填数/候选/链/着色等）与混沌棋盘行为不在本 5 场景内，由 `dsh/plugins/sokonanoda-dsh/test/`（`client.smoke.cjs`、`answer-qid.test.mjs`、`quiz-proxy` 等）覆盖。
- 回放脚本不写 live、`capture.mjs` 不读写 live（各自使用隔离目录）；未触碰用户 `~/.dsh/state/sokonanoda-dsh` 与运行中的 Web（:3082）。

## 复跑与命令

```bash
# 全量 Before + After + compare（推荐；约 4 分钟；Before 基线工作树缺省自动建在 /tmp/ansqid-before-wt @ 9aab61c4）
SOKONANODA_BEFORE_BIN=/Users/penglingwei/Documents/lean/sokonanoda/sokonanoda-lang/target/release/sokonanoda \
SOKONANODA_AFTER_BIN=/Users/penglingwei/Documents/lean/sokonanoda/sokonanoda-lang/target/release/sokonanoda \
  node reports/2026-12-26-answer-qid/capture.mjs

# 只跑一侧（不产生 compare-*；只重写对应 <side>-verify.json / 截图）
ANSWERQID_SIDE=before node reports/2026-12-26-answer-qid/capture.mjs
ANSWERQID_SIDE=after  node reports/2026-12-26-answer-qid/capture.mjs

# 单场景调试（会只写所选场景的 verify；最终证据请重跑全量）
ANSWERQID_SCENARIOS=a1-click-correct,a3-old-card-click node reports/2026-12-26-answer-qid/capture.mjs
ANSWERQID_SCENARIOS=before-a3-old-card-click,after-a3-old-card-click node reports/2026-12-26-answer-qid/capture.mjs

# live 场景回放（lead 的脚本；默认只读 live、写临时副本；重写 live-replay.json 可用 --json）
node reports/2026-12-26-answer-qid/live-replay.mjs --json
```

- 环境变量：`ANSWERQID_SIDE`（`before|after|both`，默认 `both`）、`ANSWERQID_SCENARIOS`（key 或 `<side>-<key>`，逗号分隔）、
  `ANSWERQID_BEFORE_WT`（默认 `/tmp/ansqid-before-wt`）、`ANSWERQID_BEFORE_REV`（默认 `9aab61c4`）、`ANSWERQID_CAP`（默认 `/tmp/ansqidcap`，须在 `/tmp/ansqid*` 下）、
  `ANSWERQID_PORT_BASE`（4100；Before +0..+4、After +20..+24）、`ANSWERQID_MOCK_PORT_BASE`（4200；同偏移）、`ANSWERQID_CDP_PORT`（9395）、
  `SOKONANODA_BEFORE_BIN` / `SOKONANODA_AFTER_BIN` / `SOKONANODA_BIN`、`CHROME`、`DSH_BIN`。
- 本次最终采集命令即上面的 `both` 版本（2026-12-26 12:07–12:10 +08；Before `9aab61c4` 干净基线、After `8eb23adc` 已提交工作树）；Before `40+17` ✓、After `40+17` ✓、`failures=[]`、`ALL CHECKS PASSED`。
- 采集时工作树状态：Before `/tmp/ansqid-before-wt` `0 dirty`；After 工作树 `afterWorktreeDirty=['reports/2026-12-26-answer-qid/']`（未跟踪报告目录），`afterRuntimeDirty=[]`、`afterCodeDirty=[]`（runtime 代码已全部提交在 `8eb23adc`；报告目录由 lead 随后提交）。
- 复跑注意：重跑会重写 `before-verify.json` / `after-verify.json` 与全部截图；After 侧请确保工作树 HEAD 仍是 `8eb23adc`（`afterRevision` 取 `git rev-parse HEAD`）；随机鼓励语可能不同（断言只核前缀）。
- 生成的截屏（`reports/2026-12-26-answer-qid/`）：
  - Before 6 张：`before-a1-click-correct.png`、`before-a2-click-wrong-retry.png`、`before-a3-old-card-click-setup.png`、`before-a3-old-card-click.png`、`before-a4-bare-letter-compat.png`、`before-a5-queued-click.png`；
  - After 6 张：`after-a1-click-correct.png`、`after-a2-click-wrong-retry.png`、`after-a3-old-card-click-setup.png`、`after-a3-old-card-click.png`、`after-a4-bare-letter-compat.png`、`after-a5-queued-click.png`。
- 临时/scratch：`/tmp/ansqid-before-wt`（Before 基线，`9aab61c4`，干净）、`/tmp/ansqidcap`（5×2 组隔离 home/data/server/mock 日志 + chrome profile）、`/tmp/ansqid-*.log`（运行日志）。
- 判据依据库规「用户动作 ⇒ 用户可见结果」：每条 ✓ 都绑真实动作（真实鼠标点击 / 真实输入框发送）与屏幕读数（题卡/气泡/反馈 DOM）、状态、decisions、mock 请求、Host 日志；`compare-*` 把 Before 的裸字母/无题号/误记分与 After 的带题号/题号反馈/stale 拒判逐条对照。
