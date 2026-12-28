# #364 证明卡动作带 state/stage（旧卡回退继续 / 保留后续分支 / 未来卡不写 / 过期不写 / 旧卡徽标 / 反馈带 state）：Before / After 真机证据

本目录是 issue **#364**（[证明卡动作带 state/stage：旧卡提交/提示/撤销/反馈按旧卡状态处理，保留后续分支，显示旧卡徽标](https://github.com/ColorlessBoy/sokonanoda-lang/issues/364)）的
Before / After 真机对照证据，**两侧均已采集**：

- **Before** = `76860770f8d54eb5663922c9a561518dfd0ce441`（基线；干净工作树 `/private/tmp/proof364-before-wt`，`beforeWorktreeDirty=[]`；采集于 `2026-12-28T05:20:19Z` = 13:20:19 +08）。
- **After** = `d4361c8a2b0c2c3c479d5a3680cbdf72ffd45b21`（worktree HEAD；提交链 4 笔：
  `5a05a2a5 feat(proof): #364 证明卡动作带 state/stage（旧卡按那张卡的状态继续 + 可恢复后续分支 + 旧卡徽标）` →
  `fa5efbd5 fix(proof): #364 引擎业务错误不泄漏内部命令/路径；无分支恢复后续与无记录撤销闭合回友好说明` →
  `e243a677 fix(proof): #364 旧标签「回到证明」在另一证明已闭合时回当前闭合卡（不再说没有证明题）` →
  `d4361c8a fix(proof): #364 无记录撤销闭合回当前卡（不产生 s=0 脱离卡）；同步骤保留分支 note 与实际一致；回退到 0 卡用 open`；
  采集于 `2026-12-28T05:32:35Z` = 13:32:35 +08）。
- **检查计数**：`before-verify.json` **57/57 ✓**（39 条 Before 侧 = 1 spec + 38 `before-*`，+ 18 条 `compare-*`）、`after-verify.json` **90/90 ✓**（72 条 After 侧 = 1 spec + 71 `after-*`，+ 18 条 `compare-*`）；**两边 `failures=[]`**。
- **两次采集分开跑，compare 由 After 运行对已保存的 Before 结果计算**：Before 先以 `SIDE=before` 采集（13:20，`76860770`）；After 以 `SIDE=after` 在 `d4361c8a` 采集（13:32），读取同一目录的 `before-verify.json` 的 `results`（同一基线、同一脚本、同一内核；校验 `beforeRevision`/`beforeKernelSha` 一致）运行 18 条 `compare-*` 并同时写回两个 verify JSON（`harnessMode`：before = `before-run + compare-against-after-run`；after = `after-run + compare-against-saved-before`；`beforeCapturedAt`/`afterCapturedAt`/`compareComputedAt` 均记录在文件里；Before 结果本身未改动，只在 before-verify 追加 `compare-*` 与 after 元数据）。
- **工作树状态（诚实记录）**：Before `beforeWorktreeDirty=[]`。After 采集时 `afterImplDirty=[]`（`dsh/plugins/sokonanoda-dsh/{client.js,index.js,lib/*.mjs,test/*}`、`courses/set-theory/knowledge/engine.py`、`learn/*.py` 全部干净 = 等于 `d4361c8a`）；`afterCodeDirty` **非空**，是 6 个尚未提交的文档 `.md`（`courses/set-theory/knowledge/README.md`、`dsh/README.md`、`dsh/plugins/sokonanoda-dsh/README.md`、`dsh/plugins/sokonanoda-dsh/docs/{proof-smart,proof-track,quiz-core}.md`）；`afterRuntimeDirty` 是 10 个文档 `.md`（上述 6 个 + `REQUIREMENTS.md`、`STATUS.md`、`docs/notes/learn-backend-split.md`、`skills/sokonanoda-teacher/SKILL.md`）；`afterWorktreeDirty` = 上述 10 个 + 本报告目录 `reports/2026-12-28-proof-card-state/`。即：**实现代码路径干净，只有并行撰写的 docs/*.md 与证据目录本身未提交**（docs + evidence 在采集后随即提交）。
- **内核**：两侧同一份 **fresh baseline-source release build** `/private/tmp/proof364-before-wt/target/release/sokonanoda`（`sokonanoda 0.100.0`，sha256 `8365323b6d50fc9b8f1ea10d1acb60931930a0e01ab7766aaa0f6dffe8e5c894`，2026-12-28 构建）；**本 PR 不改 Rust 内核**，两侧各跑自己 worktree 的 plugin JS + `courses/set-theory/knowledge/engine.py`。注意 `~/.local/share/sokonanoda/bin/sokonanoda`（11-27 缓存）对 proof 测试已过期（`exact hwc' a` 报 `elab-implicit-argument-unsolved`、`Or.elim` 被拒），本证据不用它；脚本默认取 fresh 构建，可用 `SOKONANODA_BIN` 覆写。
- **运行时**：真实 `dsh 0.3.0-rc.2` Web + 真实 headless Chrome（Chromium via CDP，1440×1000 视口，zh-CN，light）+ 本地 mock LLM（translator / title / slow model）；Node `v24.22.3`、`darwin-arm64`；端口 DSH Web 3990+ / mock 4020+ / CDP 9387；隔离 `DSH_HOME`/`SOKO_DSH_DATA` 在 `/tmp/proofstatecap/`（不触碰真实 `~/.dsh` 数据与 live DSH `:3082`）。

## 一句话

用户 2026-12-28 11:45 点【反馈证明卡 bug】：在「前几张卡片」（旧卡）里输入的回复，预期**回到那张卡的状态继续**，而不是接到最新 stage 上；且反馈摘要不带 state/stage。Before：所有证明卡动作 tag 不带 state（`> anchor · 提交这一步\n…`），服务端一律按**当前最新 `proof_body`** 应用；旧卡只读动作按最新 stage 回答；反馈只有 `阶段 4` 没有 state；卡片不标旧卡。After：每个证明/goal 卡动作 tag 首行带 `@s=<stage>#<hash>`（FNV-1a 32-bit over `JSON.stringify([proofId, stage, tactics])`，8 位 hex；`client.js` 与 `lib/proof-state.mjs` 同一算法 + 测试向量）；服务端按卡解析 `current/old/future/stale`（旧标签/手打无 token → legacy/current）；**旧卡提交/撤销以卡自身 base 为准**：先 `proof-rewind --keep-future` 把被跳过的后续分支存进 `proof_future`，再应用这一步；**未来卡/过期卡不写盘**并回当前卡 + 说明；旧卡只读动作按旧卡 base 回答并注明「旧卡」；卡片显示 `旧卡 · 第 S 步（当前第 C 步）` 徽标（`data-proof-state-badge` + `data-proof-card-state=old|future`）；【反馈】带 `阶段 S，@s=S#hash` 且 `最近输入` 上限 60→200；【恢复第 N 步】出现在带 `payload.future` 的卡上；`decisions` fast 行 / `proof-card-state` 服务日志带审计字段。

## 复现

```bash
cd /Users/penglingwei/.dsh/state/superagent/work/proof-card-stage-ac976283f405

# 1) Before（基线 worktree；约 5 分钟）—— 本目录 before-verify.json 即此命令产出
SOKONANODA_BIN=/private/tmp/proof364-before-wt/target/release/sokonanoda \
  SIDE=before node reports/2026-12-28-proof-card-state/capture.mjs

# 2) After（共享 worktree @ d4361c8a；约 7 分钟）—— 读取 before-verify.json 的 results 计算 compare 并写回两个 verify
SOKONANODA_BIN=/private/tmp/proof364-before-wt/target/release/sokonanoda \
  SIDE=after node reports/2026-12-28-proof-card-state/capture.mjs

# 也可一次跑两侧（约 12 分钟；compare 在同一进程内计算）：
# SIDE=both node reports/2026-12-28-proof-card-state/capture.mjs
# 只跑某侧某些场景（键：a-old-submit,b-old-readonly,c-future-restore,e-legacy,f-stale-token）：
# SIDE=before SCENARIOS=a-old-submit node reports/2026-12-28-proof-card-state/capture.mjs
```

脚本每次启动重建 `/tmp/proofstatecap/`（隔离 home/data、mock 请求 jsonl、dsh server 日志）；退出时 `SIGKILL` 自己的 Chrome / dsh 并只清理自己 CDP 端口上的进程；不写产品代码、不 `git add/commit`。

## 场景（CONTRACT §5 + 1 个补充）

共同种子 `data/quiz/default.json`（两侧逐字节相同，`compare-seeds` 断言）：`version 1; order_mode sequential; issued_qid null; issued_at null; history []; issued_code null; flow {served:0,lastExercise:0}; last_card 'proof'; last_decision null; calibration {step:0,done:false}; taught {}; issued_proof=P; proof_body=STEPS4; proof_stage {}; proof_done {}; proof_skipped []; skipped []; proof_future null`，其中 `P=set-theory/I.11/unit32-pointwise/isSup_pointwise`，
`STEPS4=["unfold IsSup","constructor","unfold UpperBound","intro f hf\nunfold PointwiseLe"]`；后续步骤 `STEP5="intro a"`、`STEP6="have hsup : IsSup β r (fun (y : β) => ∃ (f : α → β), F f ∧ (f a) = y) (h a) := hh a"`、`STEP7="apply And.left hsup (f a)\napply Exists.intro f\napply And.intro hf\nrfl"`；`STEPS7=STEPS4+[STEP5,STEP6,STEP7]`。token：`s=4#3b438605`（=契约 §1 第三个测试向量）、`s=5#521695b3`（`STEPS4+intro a`）、`s=5#224537dc`（`STEPS4+intro b`）、`s=5#b476064d`（`STEPS4+intro c`）、`s=6#441699bd`、`s=7#c4776f5d`（`STEPS7`）、`s=8#c0bf4347`（`STEPS7+intro a`）。

| # | 场景键 | 动作（每一步都是真实 composer 输入 / 卡片内联 textarea 真实 `Input.insertText` + 真实 CDP 鼠标点击） |
|---|---|---|
| a | `a-old-submit` | 输入 `回到证明` → stage-4 goal 卡留在聊天里（旧卡）；在**当前卡**（最后一张）内联输入 + 点【提交】三次：`intro a`、`have hsup : … := hh a`、4 行 `apply And.left hsup (f a) … rfl` → stage 7；再在**旧 stage-4 卡**输入 `intro a` + 点它的【提交】 |
| b | `b-old-readonly` | 同上到 stage 7 → 点**旧 stage-4 卡**【提示】→ 在旧 stage-4 卡输入 218 字草稿（`旧卡补充：` + 120×`甲` + `TAIL-364-MARK` + 80×`乙`）并点旧卡【反馈】→ 经输入框手打 `> P · 撤销一步 @s=4#3b438605` |
| c | `c-future-restore` | 同 a 到「旧 stage-4 卡提交 `intro a` → stage 5 + future 7」→ 在**旧 stage-7 卡**输入 `intro c hc` + 点它的【提交】→ 点返回卡上的【恢复第 7 步】（Before 无此按钮 → restore 步骤不执行） |
| e | `e-legacy` | 到 stage 7 → 输入框手打无 token 旧标签 `> P · 提交这一步\nintro a` → **补充（After-only 的 verifier 缺陷路径，两侧都跑）**：输入框手打 `> P · 恢复后续 @s=8#c0bf4347`（当前 stage 8、无保留分支） |
| f | `f-stale-token`（**After only**） | 到 stage 7 → 旧 stage-4 卡提交 `intro b`（→ stage 5，future = 7 步旧分支）→ 旧 stage-4 卡再提交 `intro c`（→ stage 5，future 被 `intro b` 的 stage-5 分支覆盖）→ 旧 stage-7 卡提交 `intro c hc`（token 已过期） |

## Before（基线 `76860770`）实测

| 场景 | 旧卡动作实际发出的消息 | 实际结果（state / 卡片 / 反馈 / 日志 / 徽标） |
|---|---|---|
| a | 旧 stage-4 卡【提交】→ `> P · 提交这一步\nintro a`（**无 `@s=`**） | 被应用到**最新 stage 7** → 接受为 **stage 8**（`proof_body` = 7 步 + `intro a`；8 tactics）。`proof_future=null`；无旧卡说明；无徽标；无【恢复第 N 步】 |
| b 提示 | 旧 stage-4 卡【提示】→ `> P · 提示`（无 `@s=`） | 按**当前 stage 7** 回答：stage-7 note 卡（7 tactics = `STEPS7`、1 goal = `(c : α → β) → UpperBound …`、3 条课程提示、已核验建议 `intro c`、note `课程提示（不含答案）：按「思路 → 目标形态 → 关键件」看。`）；`stateUnchanged=true`（逐字节不变）；无旧卡 note 后缀/徽标 |
| b 反馈 | 旧 stage-4 卡【反馈】（草稿 218 字）→ `反馈证明卡 bug（P，阶段 4）：[最近输入：旧卡补充：甲…（59 字）+…；最后一步：intro f hf unfold PointwiseLe；结果：open；diag：0]`（**无 `@s=`**，60 字截断 → `TAIL-364-MARK` 被截掉） | 走慢模型（`model=1`、`translator=0`、无 fast 事件、无新卡）；mock 请求 `lastUserText` 同文（也丢标记）；state 不变；旧卡草稿保留 218 字；无 `proof-card-state` 日志 |
| b 撤销 | 手打 `> P · 撤销一步 @s=4#3b438605` | **基线不解析该带 suffix 的标签**（`TAG_RE` 不匹配）→ 落慢模型（`fast=0`、`model=1`、通用回复 `这是慢模型的通用回复（capture mock）。`）；state **7→7 不变**（不是 7→6）；无 future/徽标/日志 |
| c | 旧 stage-7 卡【提交】→ `> P · 提交这一步\nintro c hc`（无 `@s=`） | 被应用到**当前 stage 8** → 接受为 **stage 9**（`proof_body` = `STEPS7` + `intro a`,`intro c hc`）；无 future 概念；全 DOM 无 `proof-restore-future`；restore 步骤不执行；0 徽标 |
| e | 手打无 token 旧标签 `> P · 提交这一步\nintro a` | 按当前 stage 7 应用 → 接受为 **stage 8**（`STEPS7+intro a`）；无审计字段、无 stateNotice、无徽标/恢复按钮/日志 |
| e 补充 | 手打 `> P · 恢复后续 @s=8#c0bf4347` | 未知动词 → 落慢模型（`fast=0`、`model=1`、通用回复、无新卡）；state 8→8 不变；无路径泄漏 |
| 统记 | 全部卡片动作（提交/提示/反馈）**0 个 `@s=`** | 4 场景全程 **0 徽标**、**0 `proof-card-state` 日志**、**0 restore 按钮**、`proof_future` 恒 null；decisions fast 行与 `proof` 均无 `cardState/cardStage/stateToken/currentStage/rewoundFrom`；mock：a/c/e `title=1, model=0`，b `title=1, model=2`（反馈 + 撤销），translator 恒 0 |

Before 关键截图（1440 宽；tall 见 verify）：

![before a old card](before-a-1-old-card.png)
![before a old submit](before-a-2-old-submit.png)
![before b old hint](before-b-1-old-hint.png)
![before b feedback](before-b-2-feedback.png)
![before b undo](before-b-3-undo.png)
![before c future submit](before-c-1-future-submit.png)
![before e legacy](before-e-1-legacy.png)

## After（`d4361c8a`）实测

| 场景 | 发出的消息（tag 带 token） | 实际结果（state / 卡片 / note / 审计 / 徽标 / 日志） |
|---|---|---|
| a | 旧 stage-4 卡【提交】→ `> P · 提交这一步 @s=4#3b438605\nintro a`（真实点击旧卡输入框 + 【提交】；`wasLastFence=false`、`fenceStage=4`） | **按旧卡 base 4 回退再应用**：`proof_body` = `STEPS4+intro a`（**stage 5**，不是 8；`goals=2`，5 tactics，open goal 卡）；note 精确 = `已回到第 4 步（旧卡）继续；原第 5–7 步（共 3 步）已保留为可恢复的后续分支（第 7 步）。`；`proof_future={proofId:P, baseStage:4, stage:7, body:STEPS7}`；`proof_last_reject=null`；新 stage-5 卡带【恢复第 7 步】（`data-action=proof-restore-future`、`data-restore-future=7`，按钮序 提交·提示·**恢复**·换题·反馈） |
| a 徽标 | — | **提交前**（badge-before，poll 454ms）：3 枚 = 旧 stage-4 `旧卡 · 第 4 步（当前第 7 步）`(old)、stage-5 `旧卡 · 第 5 步（当前第 7 步）`(old)、stage-6 `旧卡 · 第 6 步（当前第 7 步）`(old)；stage-7 当前无徽标。**提交后**：3 枚 = stage-4 `旧卡 · 第 4 步（当前第 5 步）`(old)、stage-6 `旧卡 · 第 6 步（当前第 5 步）`(future)、stage-7 `旧卡 · 第 7 步（当前第 5 步）`(future)；stage-5（新卡及与当前内容相同的老 stage-5 卡）无徽标 |
| a 审计 | — | decisions fast 行顶层 `{cardStage:4, stateToken:s=4#3b438605, currentStage:7}`（action-time）；`proof={outcome:'accepted', stage:5, intent:'literal-step', literal:true, source:'literal', rewoundFrom:7, currentStage:7, cardState:'old', cardStage:4, stateToken:'s=4#3b438605'}`；server log：`proof-card-state id=P action=proof-step cardState=old cardStage=4 currentStage=7 stateToken=s=4#3b438605 rewoundFrom=7 reason=-`；`proof-try` 含 `intro a`；0 model/translator |
| b 提示 | 旧 stage-4 卡【提示】→ `> P · 提示 @s=4#3b438605` | **按旧卡 base 4 只读回答**：stage-4 note 卡（4 tactics = `STEPS4`、**2 goals**（目标 1/2 `⊢ (a : α) → r (f a) (h a)`、目标 2/2 `⊢ (c : α → β) → UpperBound …`）、3 条课程提示、建议 `intro a`）；note 精确 = `课程提示（不含答案）：按「思路 → 目标形态 → 关键件」看。 （按第 4 步旧卡；当前最新第 7 步；只读动作不改动进度）`；**state 文件逐字节不变**（`unchanged=true`、`changedKeys=[]`）、无 proof-try、0 model/translator；审计 `{cardState:'old', cardStage:4, currentStage:7, stateToken:'s=4#3b438605'}`（无 `rewoundFrom`）；日志 `action=proof-hint cardState=old cardStage=4 currentStage=7 stateToken=s=4#3b438605 rewoundFrom=- reason=-`；徽标 4 枚：旧 stage-4 卡与提示卡均 `旧卡 · 第 4 步（当前第 7 步）`(old)，stage-5/6 old，stage-7 无 |
| b 反馈 | 旧 stage-4 卡【反馈】（草稿 218 字）→ `反馈证明卡 bug（P，阶段 4，@s=4#3b438605）：[最近输入：旧卡补充：甲×120TAIL-364-MARK乙×61…；最后一步：intro f hf unfold PointwiseLe；结果：open；diag：0]`（336 字；**200 字摘要含 `TAIL-364-MARK`**） | 走慢模型（`model=1`、`translator=0`、无新卡）；mock 请求 `lastUserText` 携带 `阶段 4，@s=4#3b438605` + 完整 200 字摘要（含标记）；state 不变；旧卡草稿保留 218 字；无 `proof-card-state` 日志 |
| b 撤销 | 手打 `> P · 撤销一步 @s=4#3b438605` | 走 fast `proof-rewind`：**按旧卡 base 4 回退** → target = 4−1 = **3**（不是 7−1=6）；`proof_body=STEPS4[:3]`；stage-3 open goal 卡（3 tactics、2 goals）；note = `已按第 4 步旧卡回到第 3 步；原第 4–7 步（共 4 步）已保留为可恢复的后续分支（第 7 步）。 从这里接着写，点【提交】。`；`proof_future={baseStage:3, stage:7, body:STEPS7}`；新 stage-3 卡带【恢复第 7 步】；审计 `{outcome:'open', stage:3, source:'rewind', intent:'rewind', rewoundFrom:7, currentStage:7, cardState:'old', cardStage:4, stateToken:'s=4#3b438605'}`；日志 `action=proof-rewind cardState=old cardStage=4 currentStage=7 stateToken=s=4#3b438605 rewoundFrom=7 reason=-`；无 proof-try、0 model；徽标 5 枚：stage-4/5/6/7 与提示卡均 `…（当前第 3 步）`(future)，新 stage-3 卡无 |
| c | 旧 stage-7 卡【提交】→ `> P · 提交这一步 @s=7#c4776f5d\nintro c hc` | 解析为 **future**（卡 7 > 当前 5）：**不写盘**（state 逐字节不变，stage 仍 5、future 仍 `{stage:7, body:STEPS7}`），无 proof-try、0 model；返回当前 stage-5 open 卡 + note `这张卡是保留的第 7 步后续分支，当前在第 5 步；没有直接跳到第 7 步，也没有写入这一步。要恢复该分支请点【恢复第 7 步】（当前分支会保留，可再切回）；或从当前第 5 步继续。`；输入框保留已键入的 `intro c hc`；**2 枚**【恢复第 7 步】（a 的旧卡提交回卡 + 本次回卡，后者在最后）；审计 `{outcome:'note', stage:5, source:'card-state', futureCard:true, reason:'future-card', currentStage:5, cardState:'future', cardStage:7, stateToken:'s=7#c4776f5d'}`；日志 `action=proof-step cardState=future cardStage=7 currentStage=5 stateToken=s=7#c4776f5d rewoundFrom=- reason=-`；旧 stage-7 卡徽标 `旧卡 · 第 7 步（当前第 5 步）`(future)，当前 stage-5 卡无 |
| c 恢复 | 点返回卡【恢复第 7 步】→ `> P · 恢复后续 @s=5#521695b3` | fast `proof-restore-future`：**换回旧分支** → stage **7**、`proof_body=STEPS7`；`proof_future={baseStage:4, stage:5, body:STEPS4+intro a}`（原 stage-5 分支保留，可再切回）；stage-7 open 卡（7 tactics、1 goal）；note `已恢复保留的第 7 步后续分支（原当前第 5 步分支已保留，再点【恢复第 5 步】可切回）。`；**3 枚**恢复按钮：2×【恢复第 7 步】+ 恢复卡上【恢复第 5 步】（`data-restore-future=5`）；审计 `{outcome:'open', stage:7, source:'restore-future', restored:true, intent:'restore-future', fromStage:5, futureStage:5, currentStage:5, cardState:'current', cardStage:5, stateToken:'s=5#521695b3'}`（`rewoundFrom` 缺省）；日志 `action=proof-restore-future cardState=current cardStage=5 currentStage=5 stateToken=s=5#521695b3 rewoundFrom=- reason=-`；无 proof-try、0 model；最终徽标 5 枚：stage-4/6 与 3 张 stage-5 卡 `旧卡 · 第 N 步（当前第 7 步）`(old)，两张 stage-7 卡（原 future 卡 + 恢复卡）无 |
| e | 手打无 token `> P · 提交这一步\nintro a` | 仍按**当前 stage 7** 应用 → 接受为 **stage 8**（`STEPS7+intro a`；无回退/无 future）；**可见 legacy notice** `.dslc-card-state-notice[data-card-state-notice=1]` = `未带卡片 state，已按当前第 7 步处理；从旧卡操作请点卡片上的按钮。`（与 note 分开；note 为空）；审计 `proof={outcome:'accepted', stage:8, intent:'literal-step', literal:true, source:'literal', currentStage:7, cardState:'legacy'}` + 顶层 `{currentStage:7}`（**无 `cardStage`/`stateToken`/`rewoundFrom`**）；日志 `action=proof-step cardState=legacy cardStage=- currentStage=7 stateToken=- rewoundFrom=- reason=legacy`；徽标 4 枚：stage-4/5/6/7 `旧卡 · 第 N 步（当前第 8 步）`(old)，stage-8 无；无 restore、0 model |
| e 补充 | 手打 `> P · 恢复后续 @s=8#c0bf4347`（无保留分支） | fast `proof-restore-future` → 引擎业务错误（非 502/非 `Command failed`）；**state 逐字节不变**、无 proof-try、0 model；200 open goal 卡（stage 8、8 tactics、1 goal）+ note 精确 = `恢复后续没有执行（没有可恢复的保留分支（可能已被新的操作覆盖））；当前状态未改动。`（**无 `Command failed`/`python3`/绝对路径/`Traceback`**）；审计 `{outcome:'open', stage:8, source:'restore-future', reason:'restore-failed', currentStage:8, cardState:'current', cardStage:8, stateToken:'s=8#c0bf4347'}`；日志 `action=proof-restore-future cardState=current cardStage=8 currentStage=8 stateToken=s=8#c0bf4347 rewoundFrom=- reason=-`；徽标 4 枚；无 restore |
| f old4-b | 旧 stage-4 卡提交 `intro b` → `> P · 提交这一步 @s=4#3b438605\nintro b` | 7→**5**：`proof_body=STEPS4+intro b`；`proof_future={baseStage:4, stage:7, body:STEPS7}`；note 精确 `已回到第 4 步（旧卡）继续；原第 5–7 步（共 3 步）已保留为可恢复的后续分支（第 7 步）。`；1 枚【恢复第 7 步】；审计 `{rewoundFrom:7, currentStage:7, cardState:'old', cardStage:4, stateToken:'s=4#3b438605'}`；日志 `… action=proof-step cardState=old cardStage=4 currentStage=7 stateToken=s=4#3b438605 rewoundFrom=7 reason=-` |
| f old4-c | 旧 stage-4 卡再提交 `intro c` → `> P · 提交这一步 @s=4#3b438605\nintro c` | 当前 5 → 回退到 4、应用 → **5**：`proof_body=STEPS4+intro c`；future 覆盖为被位移的 `intro b` 分支 `{baseStage:4, stage:5, body:STEPS4+intro b}`（旧 7 步 future 已丢弃）；note 精确 `已回到第 4 步（旧卡）继续；原第 5–5 步（共 1 步）已保留为可恢复的后续分支（第 5 步）。`；**2 枚**恢复按钮：`恢复第 7 步`（old4-b 回卡）+ `恢复第 5 步`（old4-c 回卡）；审计 `{rewoundFrom:5, currentStage:5, cardState:'old', cardStage:4, stateToken:'s=4#3b438605'}`；日志 `… cardStage=4 currentStage=5 stateToken=s=4#3b438605 rewoundFrom=5` |
| f 徽标（提交过期前） | — | 3 枚：stage-4 `旧卡 · 第 4 步（当前第 5 步）`(old)、stage-6 `旧卡 · 第 6 步（当前第 5 步）`(future)、stage-7 `旧卡 · 第 7 步（当前第 5 步）`(future)；stage-5 各卡（与当前同 stage：原 step5 卡、old4-b 回卡、old4-c 回卡）无徽标（`intro b` 卡 token 实为过期 `rewritten`，但徽标只按 stage 比较） |
| f 过期 | 旧 stage-7 卡提交 `intro c hc` → `> P · 提交这一步 @s=7#c4776f5d\nintro c hc` | token 既非当前（5 步 `intro c`）也非 future（future stage=5 且内容为 `intro b`）→ `cardState=stale`、`reason=future-unsaved`；**不写盘**（state 逐字节不变：body 仍 `STEPS4+intro c`，future 仍 `{baseStage:4, stage:5, body:STEPS4+intro b}`），无 proof-try、0 model；返回当前 stage-5 open 卡（5 tactics、2 goals）+ note 精确 `这张卡是第 7 步（比当前最新第 5 步更靠后）；该后续分支没有保留（可能已被新的回退覆盖），不能直接跳回第 7 步；没有改动状态。请从当前第 5 步继续。`；输入框保留 `intro c hc`；审计 `{outcome:'note', stage:5, source:'card-state', staleCard:true, reason:'future-unsaved', currentStage:5, cardState:'stale', cardStage:7, stateToken:'s=7#c4776f5d'}`；日志 `action=proof-step cardState=stale cardStage=7 currentStage=5 stateToken=s=7#c4776f5d rewoundFrom=- reason=future-unsaved`；徽标仍 3 枚 |

After 关键截图（1440 宽；卡片高于 1000 时 `tall` 记录实际高度，`fits=true`；`exact1000` 仅 `after-b-2-feedback.png`）：

![after a old card badge](after-a-1-old-card.png)
![after a old submit](after-a-2-old-submit.png)
![after a new card](after-a-3-new-card.png)
![after a old card after](after-a-4-old-card-after.png)

![after b old hint](after-b-1-old-hint.png)
![after b feedback](after-b-2-feedback.png)
![after b undo](after-b-3-undo.png)
![after b old4 after undo](after-b-4-old4-after-undo.png)

![after c after rebase](after-c-0-after-rebase.png)
![after c future submit](after-c-1-future-submit.png)
![after c restored](after-c-2-restored.png)

![after e legacy](after-e-1-legacy.png)
![after e restore no future](after-e-2-restore-nofuture.png)

![after f second rebase](after-f-0-second-rebase.png)
![after f old7 future badge](after-f-1-old7-future-badge.png)
![after f stale](after-f-2-stale.png)

## 审计 / 日志 / 决策字段（After）

- **卡片 tag**：`> <anchor> · <verb> @s=<stage>#<hash>`（`提交这一步` 的步骤正文换行跟在首行后；`恢复后续` 是新增动词）。After 的**每个卡片生成动作**（旧卡/当前卡提交、【提示】、旧卡【反馈】、恢复按钮）都带 `@s=<卡自身 stage>#<hash>`；`e-legacy` 手打无 token 标签与 `e` 补充的手打 `恢复后续` 是唯一无 token 的证明动作（`compare-cross-after`）。Before 所有卡片动作 0 个 `@s=`（`compare-cross-before`）。
- **decisions fast 行**：顶层 `cardStage`（卡 stage）、`stateToken`（`s=S#hash`）、`currentStage`（**action-time** 当前 stage，回退前；a/b 撤销=7、c future/stale=5、restore=5、e-2=8）；`proof`（`quiz_meta`）带 `cardState`（`current|old|future|stale|legacy`；legacy 无 `cardStage/stateToken`）、`cardStage`、`currentStage`、`stateToken`、`rewoundFrom`（仅发生回退时：a=7、b 撤销=7、f old4-b=7、f old4-c=5；其余缺省）、结果 `stage`/`outcome`；`restore` 另有 `source:'restore-future', restored:true, fromStage:5, futureStage:5`；future/stale 有 `source:'card-state', futureCard/staleCard, reason:'future-card'|'future-unsaved'`。Before 完全无这些字段。
- **`proof-card-state` 服务日志**：`proof-card-state id=<P> action=<fast-type> cardState=<current|old|future|stale|legacy|command> cardStage=<S|-> currentStage=<C> stateToken=<s=S#hash|-> rewoundFrom=<N|-> reason=<future-unsaved|legacy|->`。例：a `cardState=old cardStage=4 currentStage=7 stateToken=s=4#3b438605 rewoundFrom=7`；c future `cardState=future cardStage=7 currentStage=5 stateToken=s=7#c4776f5d`；c restore `cardState=current cardStage=5 currentStage=5 stateToken=s=5#521695b3`；f 过期 `cardState=stale cardStage=7 currentStage=5 stateToken=s=7#c4776f5d reason=future-unsaved`；e legacy `cardState=legacy cardStage=- currentStage=7 stateToken=- rewoundFrom=- reason=legacy`；纯文本 `回到证明` 记 `cardState=command`（无审计字段进入 `proof`）。Before 全程 0 条。
- **徽标**：`<span data-proof-state-badge data-proof-card-state="old|future">旧卡 · 第 S 步（当前第 C 步）</span>` 显示在 proof/goal 卡 stage 行旁；规则按 stage 序：同证明、非 closed/skipped 卡 `S<C → old`、`S>C → future`、`S===C → 无`；不同证明/closed/skipped 卡 → `old`；由 `GET /sokonanoda-proof-current` ~2.5s 轮询驱动（断言时等徽标出现；After 实测 badge 出现等待 454–481ms，Before 等 3.0s + 0.9s 两次采样均 0 枚）。
- **反馈**：`反馈证明卡 bug（<anchor>，阶段 S，@s=S#hash）：[最近输入：…（≤200 字）；最后一步：…（≤80 字）；结果：open；diag：0]`；`最近输入` 上限 60→200（`TAIL-364-MARK` 在 60 字截断下丢失、200 字下保留）；走主模型（非 fast 标签），mock 请求 `lastUserText` 与 DOM 用户气泡一致。

## 截图 / 文件清单

- 截图（28 张，全部 `fits=true`；1440 宽；`exact1000`：`before-b-2-feedback.png`、`before-b-3-undo.png`、`before-e-2-restore-nofuture.png`、`after-b-2-feedback.png`；其余因卡片/整段高于 1000 临时拉高 1440×`tall`（1154–5205），读数始终在 1440×1000 下完成，截后恢复 1440×1000）：
  - Before（12）：`before-a-1-old-card.png`（1265）、`before-a-2-old-submit.png`（2400）、`before-a-3-new-card.png`（1221）、`before-a-4-old-card-after.png`（1265）、`before-b-1-old-hint.png`（2580）、`before-b-2-feedback.png`（1000）、`before-b-3-undo.png`（1000）、`before-b-4-old4-after-undo.png`（1265）、`before-c-0-after-rebase.png`（1221）、`before-c-1-future-submit.png`（3717）、`before-e-1-legacy.png`（2400）、`before-e-2-restore-nofuture.png`（1000）。
  - After（16）：`after-a-1-old-card.png`（1265）、`after-a-2-old-submit.png`（2511）、`after-a-3-new-card.png`（1332）、`after-a-4-old-card-after.png`（1265）、`after-b-1-old-hint.png`（2663）、`after-b-2-feedback.png`（1000）、`after-b-3-undo.png`（1295）、`after-b-4-old4-after-undo.png`（1265）、`after-c-0-after-rebase.png`（1332）、`after-c-1-future-submit.png`（3867）、`after-c-2-restored.png`（2537）、`after-e-1-legacy.png`（2427）、`after-e-2-restore-nofuture.png`（1391）、`after-f-0-second-rebase.png`（1333）、`after-f-1-old7-future-badge.png`（1154）、`after-f-2-stale.png`（5205）。
- `capture.mjs` — 采集脚本（隔离 DSH/Chrome/mock、真实输入/真实鼠标点击、DOM/状态/decisions/mock/server log 读数、截图、断言；verify JSON 由脚本写入，未手改）。
- `before-verify.json`（57/57 ✓，`failures=[]`）/ `after-verify.json`（90/90 ✓，`failures=[]`）— 每次采集的原始读数（`results[*].turns[*]` 含 DOM 全文读数、fast 事件、decisions、mock 请求、server log 切片、state 前后快照、截图信息）+ `checks` + `fixtures`（步骤/期望 hash/草稿/反馈摘要）。`after-verify.json` 的 `afterRevision=d4361c8a…`、`afterCommits` 4 行；`before-verify.json` 的 `beforeRevision=76860770…`、`afterRevision=d4361c8a…`、`afterCommits` 4 行。
- `/tmp/proofstatecap/` — 运行时隔离 home/data、mock 请求 jsonl、dsh server 日志；`/tmp/proof364-before-all3.log`（Before 运行）、`/tmp/proof364-after2.log`（After 运行）。均为 `/tmp` 落盘，不入库。

## 已知限制 / 说明

1. **两侧不是同进程**：Before 在 13:20 以 `SIDE=before` 采集；After 在 13:32 以 `SIDE=after` 采集并把 compare 对已保存 Before 结果计算（见开头）；`compare-seeds` 确认两侧种子逐字节相同；Before 的原始读数未被 After 运行改写。
2. **After 采集时 docs 未提交**：`afterImplDirty=[]`、`afterCodeDirty` 非空（6 个 docs `.md`），见开头；docs/evidence 在采集后随本报告提交，实现代码 = `d4361c8a`。
3. **真机场景未覆盖（仅单测覆盖）**：当前卡/无关闭记录的 `撤销闭合`（R1：回当前卡 + `没有可撤销的闭合记录…`）、旧闭合卡 reopen、旧卡 `回到第 0 步`/旧 stage-0 卡提交（目标 0 现为 `open` goal 卡）、另一证明已闭合时手打 `回到证明`、`换题`/`重来`/确认卡、`关闭` 态卡动作。e 补充覆盖了 verifier 缺陷之一的「无保留分支 `恢复后续`」真机路径（no-op、友好文案、无路径/命令泄漏、状态不变）；其余由 `test/proof-card-state.test.mjs` / `test/proof-state.test.mjs` / `client.smoke.cjs` 守住。
4. **Before `c` 的旧 stage-7 卡提交**：在当前 stage 8 上 `intro c hc` 被内核**接受**为 stage 9（不是被拒于 8）——如实记录；两种情形都说明 Before 无 future 概念、无恢复按钮。
5. **a 的保留分支语义**：a 的新步骤 `intro a` 与原 stage-5 步骤相同，所以新 stage-5 分支 == 旧 7 步分支的前缀；`proof_future` 仍保存完整旧 7 步分支（`baseStage:4, stage:7`），c 恢复后 future 变成 stage-5 分支（`baseStage:4, stage:5`，内容即该前缀，故旧 stage-5 卡在恢复后按 stage 序是 `old` 而非 `future`）。f 中 old4-b 的 `intro b` 与 old4-c 的 `intro c` 不同，future 保存的是被位移的真分支（`baseStage:4, stage:5, body=STEPS4+intro b`）；`intro b` 的 stage-5 卡 token 实为过期 `rewritten`，但它与当前同 stage 故不显示徽标（徽标只按 stage 序，不校验内容）——f 点击的是 stage-7 卡（`future-unsaved` 过期路径）。
6. **`rewoundFrom` 位置**：只在 `proof`（`quiz_meta`）里，非顶层；未发生回退时**缺省**（不是 `null`）；`restore` 的 `rewoundFrom` 亦缺省，改由 `fromStage`/`futureStage` 说明交换。
7. **截图尺寸**：1440 宽；卡片/整段高于 1000 时临时拉高视口（`tall`），非严格 1440×1000；DOM 读数与徽标/按钮断言始终在 1440×1000 下完成；全部 `fits=true`。仅 zh-CN / light / 单一 OS-arch（`darwin-arm64`）/ 单一 dsh 与内核版本。
8. **未改产品代码**：证据 owner 只写 `reports/2026-12-28-proof-card-state/`；未触碰真实 `~/.dsh` 数据、live DSH `:3082`；采集脚本退出时清理自己的 dsh/mock/Chrome；所有隔离数据/日志在 `/tmp/proofstatecap`。
