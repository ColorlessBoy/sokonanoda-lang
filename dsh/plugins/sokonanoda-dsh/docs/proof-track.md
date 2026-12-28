# 证明题轨道（引擎第 4 条轨 · #299）

状态：**已实现**（2026-12-13，PR #301）。替代 V1 的 host 第二状态机
（`lib/vibe-proof.mjs` + `~/.dsh/state/sokonanoda-dsh/vibe/<session>/` 与插件内置精选题库，
均已删除）。范围：证明题作为与选择题/知识卡/代码题并列的一类 item，由课程引擎调度、
由快速路径发卡、由同一份引擎 state 记进度；判定只走内核。

## 1. 原则

- **一套状态**：证明题进度只写引擎 state（`quiz/<key>.json` / backend 的同一份 state）。
- **一个判据**：`scripts/soko grade --json` + `query state`。翻译器只产出候选 tactic，不判定。
- **显式动作**：只有卡片控件产生动作；聊天输入框里的自由文字**永远给主模型**，
  不 autoTag、不猜意图、不在 `decideFast` 之前全局拦截。
- **不写工作区**：判卷在系统临时目录里的临时 `.sokonanoda`，不碰 git 树。

## 2. 数据

| 项 | 说明 |
|---|---|
| 题库 | `courses/set-theory/knowledge/data/proof-exercises.json`（**221 道**；`#289` 派生 + `#316` 的 `proof_form_worthy` 证明含量筛选 519 → 221，`selection` 字段记录规则；`solution` 永不下发）。生成/门禁：`scripts/build-proof-exercises.py` 的 `--check`（派生对拍，`gate --fast`）与 `--precheck`/`--selftest`（真内核逐题判卷，完整 gate 与 CI）。 |
| 卡片字段 | **不带提示**：`public_proof_exercise` 只给 id/章/单元/难度/出处/template/initial_goal + 干净标题（题库 title 里的「思路/关键件」由 `proof_display_title` 截掉）；提示只在显式【提示】动作里由 `proof-hint` 返回。 |
| 提示 | 引擎按题号从题目集数据集（`courses/exercise-dataset/data/set-theory.json`）**懒加载**课程 hints（思路/目标形态/关键件，不含答案）；无 hint 回退 `gloss`。不改派生题库。 |
| KP 关联 | 题库 `kps` 是空表 ⇒ `engine.py` 加载时从 `questions.json` 里「同一单元文件」的选择题 kps 派生（205/221 可挂上，123 个 KP；其余按章兜底）。不重跑题库生成。 |
| 旧数据 | 旧 `vibe/` 目录不再读写（可手删）；旧内置精选 8 道的 solved 进度不迁移（#299 拍板接受）。 |

## 2.1 卡面约定

- 图标一律内联 SVG（`proofIcon`），**不用 emoji**（2026-12-14 用户要求）；
- **流式卡片**（2026-12-17 用户：「针对大模型的流式输出，设计流式渲染卡片的 UI；现在要整个输入完，才会有卡片渲染出来」）：`LearnCardFence` 不再在 `streaming` 时回退源码块——`JSON.parse` 成功（settled 或流式中 fence 已闭合）⇒ 立刻渲染真卡（流式中已可交互）；流式中 JSON 残缺 ⇒ `repairPartialCardJson` 容错解析已到字段，渲染**只读预览卡**（顶部 2px 流式进度条，标题/题面/选项/证明步骤逐字长出来；不给 composer 座位）；还解析不出可见字段 ⇒ **骨架卡**（`正在生成卡片…` + shimmer）；settled 坏 JSON 仍 fail open 到源码；详见 §10.8。
- **点击→发送的手感**（2026-12-17 用户：「点击按钮到发送，整个过程不是很丝滑」）：① `sendProofAction` 在 `submit()` 后立刻 `setDraft('')`——DSH 发送机在 Host 回执前会把 sent draft 留在可读编辑器里，按钮发的协议原文（多行 `> id · 提交这一步\n…` / 反馈前缀）会闪一下或把输入框撑高；`submit()` 已同步快照 draft/attempt，`sending` 阶段的 `draft-changed` 被状态机忽略 ⇒ 清空安全（失败时按钮可再点）。② 点击后按钮立刻进入 sending（`disabled` + `is-sending` 呼吸动画 + `aria-busy`），底部提示切「已发送，正在等结果…」（`role="status"`），1.5s 后恢复（旧卡可再点）。③ 卡片输入框 `Enter` 提交 / `Shift+Enter` 换行（输入法组合中不触发）。④ CSS：按钮 hover/active/disabled 过渡，输入框 focus 边框+光晕，卡片 `.dslc-fence` 入场 0.16s，`prefers-reduced-motion` 关闭动画/过渡。
- 卡片动作只有【提交】【提示】【换题】【反馈】（closed/skipped 为【继续做题】【换题】【反馈】，见 §10.4）：**不单设「跳过」**——引擎里「跳过」与「换题」都是 `mark-proof --skipped` + 取下一道，留两个按钮只会让人问「有区别吗」（2026-12-14 用户反馈）；文本/旧卡里的「跳过」tag 仍兼容，走同一条 `proof-skip` 路径。**不再出【撤销一步】/「回到第 N 步」按钮**（旧 tag 仍兼容，见 §10.1）。**所有按钮点一下自动发送**（同一条 `sendProofAction` = composer `setDraft` + `submit`，见 §10.6）：【提交】发协议 tag + 卡片内输入框内容（tag 仍是 `提交这一步`）；【反馈】点一下直接发送 `反馈证明卡 bug（<id>，阶段 N，@s=N#hash）：[最近输入：…；最后一步：…；结果：<status>；diag：N]`（stage 0 不带「阶段 0」只带 `@s=0#hash`；#355 起自动附现场摘要，见 §10.11；#364 起前缀带卡片 state，`最近输入` 上限 200 字，见 §10.14），有补充由学习者在聊天里追一句；【反馈】不判分、不推进。闭合卡会把最后追加的那条 tactic 行高亮（`data-tactic-latest="1"` / `.dslc-tactic-row-latest`，见 §10.11）。**#364**：所有动作按钮的 tag 首行都带卡片状态 `@s=<stage>#<hash>`；旧卡/未来卡在状态头显示徽标（`旧卡 · 第 S 步（当前第 C 步）`），有可恢复后续分支时多一个【恢复第 N 步】（`data-action="proof-restore-future"`），见 §10.14。
- **已落 tactic 的缩进规范化**（2026-12-17 用户：「证明过程的各个步骤缩进有问题，乱七八糟的」）：state 的 `proof_body` 保留 append-only 的翻译器原文；卡片显示走 `normalizeTacticText`——单 `·` bullet 展平、去公共前导空格；**无嵌套**（无 `|` 分支 / `by` 块 / 剩余 `·`）时每行对齐行首；**有嵌套**（`cases h with | inl … | inr …`、`have … := by`）时保留相对缩进。`proof` 卡（resume 时）与 `goal` 卡都走同一规范化，旧消息里的旧卡刷新后也变干净。
- **待执行计划块（#366）**：回复带 `payload.pendingPlan`（`{targetIndex, total, targetGoal, instruction, ready, stage}`；`ready = 目标已轮到`）且卡片不是 closed/skipped/confirm 时，在目标区之后、诊断/说明之前渲染 `div.dslc-pending-plan[data-pending-plan][data-pending-plan-target="2/2"]`：`[data-pending-plan-title]` = `待执行计划（目标 2/2）`、`[data-pending-plan-status="waiting"|"ready"]`（waiting：`完成当前目标 1/N 后自动执行（本子集不能跨目标跳转）；也可先发「执行计划」查看状态，或「取消计划」。`；ready：`目标已轮到：点【执行计划】立即追加这组步骤，或等它随下一步自动执行。`）、`[data-pending-plan-instruction]`（原话）、`[data-pending-plan-goal]`（`目标：<targetGoal>`）；动作按钮行在【提交】【提示】之后、`撤销闭合/继续做题`之前插入【执行计划】（`data-action="proof-plan-execute"` + `data-execute-plan="1"`）与【取消计划】（`data-action="proof-plan-cancel"` + `data-cancel-plan="1"`），点击发 `> <id> · 执行计划 @<token>` / `> <id> · 取消计划 @<token>`（无正文）。**待执行计划块只在 open/note/rejected 卡且 `pendingPlan` 存在时渲染**；旧卡/未来卡/stale/closed/skipped/confirm 不渲染死块。反馈摘要（§10.11）在 `diag：N` 后追加：`目标：1/N`（多目标卡）、`partial=1`（部分追加）、`计划：目标 k/N 待执行`（`ready` 时再加 `（已就绪）`），字段来自 `payload.goals` / `payload.partial` / `payload.pendingPlan`。
- 按钮文案保持短标签，图标只做辅助。
- **默认不限时**（2026-12-17 用户：「不应该有时限，你说的时限是啥东西」）：本地引擎/预检/判卷/compose/证明翻译/慢路径上游/快路径外层/状态查询默认全部 **0 = 不限时**，只有显式正数才限时；此前 `下一题` 实测 10.8s 被旧 8s 外层误杀成「没判上」，详见 §10.9。
- **过程卡保留题目（#324）**：goal 卡（open/rejected/note/hint/closed/skipped）在状态头下方、已落 tactic 之前，与 proof 卡同源渲染三个题面块：`dslc-proof-source`（`出处：…`）、`dslc-heading`（干净标题）、`dslc-def dslc-statement`（定理声明，高亮）。字段由 `goalCardPayload({ ..., exercise })` 带出：`source`（`exercise.source`）、`title`（`cleanProofTitle(exercise.title)`，不含「思路/关键件」）、`statement`（`statementOf(exercise.template)`）；**不带 hints 与 solution**（提示仍只在显式【提示】动作里给）。旧消息里的旧 goal 卡没有这些字段就不渲染、不造空块。

## 2.2 选型：什么题做成证明题，什么题留在选择题/代码题

用户 2026-12-14：「不是不强插证明题，而是要把稍微有点意思的题目做成证明题，不要把这么简单的题目做成证明题。」
生成脚本 `scripts/build-proof-exercises.py` 的 `proof_form_worthy()` 定下**确定性**判据（写进生成物 `selection` 字段）：

| 留下（证明题） | 排除（选择题/代码题） |
|---|---|
| tactic 体 ≥2 步且含分支/构造/经典（`have` / `cases` / `Or.elim` / `Exists.elim` / `False.elim` / `Classical.` / `Eq.subst` / `rw` / `constructor` / `·`） | 一步机械题：单个 `exact` / `intro` / `apply`（如 `mem_of_subset`、`subset_refl`） |
| 解答体 ≥2 步且声明里 ≥3 个连接词（`¬∀¬`、`∃`、`↔` 等，结论非平凡） | 只靠展开定义的浅命题（`a ∈ A → a ∈ B` 这类） |
| 项模式解答 + 声明 ≥4 个连接词（如见证提取 `¬∀¬ ⇒ ∃`） | 纯命名/展开类引理（`Set.xxx_iff` 的直接应用） |

题源 910 道 → 静态可选 899 道 → 过证明含量筛 414 道 → template/solution 自包含且内核预检 **221 道**
（难度 29/120/72）。`--check` 会对库里每条重跑 `proof_form_worthy`（机械题混进来 ⇒ 判红）。
引擎候选排序加 `complexity` 平局键（同章同难度先易后难）。

## 3. 引擎（`courses/set-theory/knowledge/engine.py`）

state 字段（`new_state` 已加；`load_state` 兼容旧文件）：

```jsonc
"issued_proof": null,   // 进行中的证明题 id
"proof_body": [],       // 已接受步骤数组（不含结尾 sorry 占位）
"proof_done": {},       // id → true
"proof_stage": {},      // id → 已接受步骤数
"proof_skipped": [],    // 跳过/换题放弃的 id
"proof_future": null,   // #364：旧卡回退时保留的被跳过后续分支（{proofId, baseStage, stage, body, at}；一次一条，不共享 trunk 即清）
"proof_pending_plan": null, // #366：跨目标待执行计划（{proofId, stage, targetIndex, total, targetGoal, targetGoalKey, instruction, at}；一条，后写覆盖）
"proof_last_batch": null,   // #366：最近一次提交批次（{proofId, start, end}；`撤销一步` 默认回 start）
"derived_proofs": {},   // #361：现场转证明派生的证明题（id → exercise，有界 16；不进全局题库）
"flow": {"served": 0, "lastExercise": 0}  // lastExercise = 上次练习时的已答选择题数（冷却）
```

命令（stdout 一个 JSON 对象；`--state` 必填）：

| 命令 | 作用 |
|---|---|
| `proof-next [--id] [--from <选择题 qid>]` | 恢复 `issued_proof`，否则发下一道；`--id` 指定题号（题库题或 `derived_proofs` 里的派生题）；`--from` = 转证明（**现场派生**，`proof-from-choice`；不查题库、不 fallback，见 §8）。返回 `{kind:"proof", exercise, body, stage, decision}` 或 `{kind:"none", decision}`。 |
| `proof-from-choice --qid <选择题 qid> [--json]` | **#361 现场脚本化转证明**（只读）：由 `source` 行/块 + 题干/正确选项派生对应定理与独立模板；输出 `{ok, qid, kind, exercise?, match?, decision}`；public exercise 不带 solution/hints（`--json` 是显式书写，默认即 JSON）。 |
| `proof-save --proof --body <json> [--batch-start N]` | 落一条已判过的步骤（`proof_body`/`proof_stage`，不写 history）。**#366**：`--batch-start N`（0 基，`0 ≤ N < 新 body 长度`）把本次提交批次记成 `proof_last_batch={proofId,start:N,end:len}`；不带该 flag 则清空 `proof_last_batch`（旧语义 `撤销一步`=len-1 仍成立）；不清 `proof_pending_plan`（收口第一步后还要自动执行计划）。 |
| `mark-proof --proof [--solved\|--skipped] [--stage N]` | 收口：写 `proof_done`/`proof_skipped`、清 `issued_proof`；`history` 追加 `{qid, kind:"proof", stage, solved, at}`（与选择题同表）。**#366**：清 `proof_pending_plan` 与 `proof_last_batch`；若本次收口提交被批次追踪，`last_proof_close` 带 `batchStart`（该提交起点）⇒ `撤销闭合` 默认整批回到它；`proof_future` 仍由 `_drop_invalid_proof_future` 收口清掉（`issued_proof=None` ⇒ 无效）。 |
| `skip-proof --proof` | 等价 `mark-proof --skipped`。 |
| `proof-rewind --proof --stage N [--keep-future]` | 把 `proof_body` 截断到 N 步（旧语义撤销一步 = len-1）；每个被接受的前缀都是判过的状态。**#364**：`--keep-future` 在 live 同题且 `N < 旧长度` 时把被截掉的当前分支存进 `proof_future`（`baseStage=N, stage=旧长度`）；返回多 `future` 视图。**#366**：批次随截断收缩——同题且 `N > batch.start` 时保留 `proof_last_batch={proofId,start,end:N}`，`N ≤ batch.start` 则清空（回退到批次起点 = 整批撤销）；计划在 `N < plan.stage` 时清空。 |
| `proof-restore-future --state [--proof]` | **#364**：恢复保留的后续分支——与当前分支**互换**（旧 future 变当前，旧当前存为新 future，可再切回）；不动 history/`proof_done`/`issued_qid`/`last_proof_close`；无有效分支 rc 1。 |
| `proof-pending-plan [--proof <id>] (--plan <json> \| --clear)` | **#366**：记录/清除跨目标待执行计划（`proof_pending_plan`；`--plan` 需 `{instruction, targetGoalKey, targetIndex, total, targetGoal?, stage?}`，各字段有界；不是进度、不写 history）。失效时机：`mark-proof` 收口、`proof-next` 换题、`proof-rewind` 回退到计划 stage **之前**（回退到 ≥ stage 仍保留）、`proof-restore-future` 分支互换、`proof-reopen` 撤销闭合、`proof-rewind` 回到 0；`proof-save` 不清。 |
| `proof-hint --proof` | 返回课程 hints（无 hint 回退 gloss）；只读。 |

learn 后端 `POST /engine` 的白名单同样放行这些证明命令（#307；#364 起 `proof-rewind` 接受 `--keep-future`、放行 `proof-restore-future`），所以 backend 模式
（`backendUrl` 非空）与本地引擎同一语义；`state` 另暴露 `proofFuture`（不含 body）。公开 HTTP 另有 `/next {"noProof":true}`
（不恢复也不穿插 proof）与 `/skip {"qid": <proof id>}`（等价 `mark-proof --skipped` 后推进）。

`next_step` 接线：

- 恢复顺序：`issued_proof` → `issued_code` → `issued_qid`；
- 穿插：**adaptive 与默认的 sequential（闯关）模式都插**。判据 = ①没有进行中的 proof/code、
  ②距上次练习的**已答选择题数** ≥ `params.proof.exerciseEvery`、③有可发题：**当前章**（优先
  当前单元的锚点题）的 ready 候选（未做/未跳过，其 KP 被 ≥ `params.proof.minChoicePerKp` 道
  已答选择题覆盖、且该 KP 还没有 proof 收口；挂不上 KP 的题按章覆盖兜底；同章优先、按难度与
  id 排序）⇒ 否；**#361**：否则用最近/当前选择题现场派生（`derive_proof_from_choice`，如
  unit46 收口 `I.11.symdiff-sdiff-1` → `sdiff_eq_inter_compl`）⇒ 否；**都没有 ⇒ 跳过穿插**
  （继续选择题；不再跨章落最简单池发 I.1）；④一次只插一道。
- 显式入口 `proof-next` 不穿插手也能要；「证明题 <id>」= 传题号。
- 默认参数（`params.json`，身份 `proof`）：`minChoicePerKp=3`、`exerciseEvery=8`；`exerciseEvery=0` 关闭穿插。

进度：`progress_snapshot`/`metrics_snapshot`/`map_snapshot` 均带证明题计数
（`proof.progress` / `metrics.proof` / `map.proof` + 每章 `proofSolved/proofTotal`），
进度卡显示「证明题 N/M」。

## 4. 服务层交互（host 不再有证明题状态）

唯一入口是 quiz service 的 `classifyFast`（`lib/proof-flow.mjs` 的 `classifyProofFast`）。
普通消息（求提示、问后台、退出、吐槽）分类为 `null` ⇒ `decideFast` 返回 `null` ⇒ `next()` 交主模型。
**证明在飞时（`issued_proof` 非空）**连 `给点提示` / `不懂` / `讲讲` 等 explain 口令也不抢答成旧选择题知识卡：
Host 在快速路径里无条件读一次在飞证明并传 `proofIssued:true`，`decideFast` 对
`proofIssued && fast.type === 'explain'` 返回 `null`（`#315`）；无在飞证明时它们仍是选择题卡的 explain 知识卡。
证明卡提示走卡片【提示】的显式 `> <id> · 提示`。

**动作协议**（卡片控件 → 普通 user 消息，走 composer 的同一提交路径）。

**#364 起每个动作 tag 首行都带卡片自己的状态指纹** `@s=<stage>#<hash>`（`s=<st>#<fnv1a32([proofId, stage, tactics])>`；放在动作词之后、一个空格；提交正文仍在下一行起）：

```
> <proof-id> · 提交这一步 @s=4#3b438605
<这一步的自然语言 / 一条 tactic>
> <proof-id> · 提示 @s=4#3b438605
```

**旧标签/手打无后缀仍接受**（legacy：按当前 stage 处理 + `stateNotice`；§10.14）。`回到第 N 步` 的 token 里 `s=` 是**卡片自己的 stage**（`stage` 解析为回退目标 N）；`恢复后续` 是 #364 新动词。解析/旧卡/未来卡/过期卡/审计见 §10.14；`提交链路` 第 0 步先做状态解析。

| 控件 | 发出的消息 |
|---|---|
| 提交 | `> <id> · 提交这一步 @s=<卡片 stage>#<hash>` + 换行 + 卡片内输入框的内容（协议 tag 仍含 `提交这一步`；旧卡提交 = 回退到卡片 stage 再应用，§10.14） |
| 提示 | `> <id> · 提示 @s=<卡片 stage>#<hash>`（旧卡/未来卡按卡片基准只读给提示） |
| 跳过（旧 tag 兼容） | `> <id> · 跳过 @s=<卡片 stage>#<hash>`（旧卡/未来卡允许，注明按旧卡/保留分支） |
| 换题 | `> <id> · 换题 @s=<卡片 stage>#<hash>` |
| 反馈 | 点一下直接发送 `反馈证明卡 bug（<id>，阶段 N，@s=N#hash）：[最近输入：…；最后一步：…；结果：<status>；diag：N]`（stage 0 不带「阶段 0」只带 `@s=`；#355 起附最小现场摘要，只含元数据，不含题面/诊断正文；#364：`最近输入` 上限 60→200 字）；有补充在聊天里追一句。消息交主模型，不是快路径动作（§10.1 / §10.6 / §10.11 / §10.14） |
| 撤销一步 / 回到第 N 步（旧 tag 兼容） | `> <id> · 撤销一步 @s=<卡片 stage>#<hash>` / `> <id> · 回到第 N 步 @s=<卡片 stage>#<hash>`（卡面已无按钮；#364：旧卡上按**卡片基准**计算——撤销一步 = `max(0, S−1)`、回到第 N 步 = `clamp(N, 0, S)`；被跳过的 C 分支保留为可恢复后续，§10.14）。**#366**：当前卡的 `撤销一步` = **批次撤销**——有同题 `proof_last_batch` 且 `end==当前长度` 时回 `batch.start`（一次多步提交整批退回一步），否则回 `len-1`；显式 `回到第 N 步` 仍精确截断到 N；`撤销闭合`/`proof-reopen` 默认回 `last_proof_close.batchStart`（无则 `stage-1`）。 |
| 恢复后续（#364 新 tag；卡面【恢复第 N 步】） | `> <id> · 恢复后续 @s=<卡片 stage>#<hash>` → `proof-restore-future`：与保留分支互换（可再切回）；仅当前卡/未来卡可用，旧卡/closed 卡不执行 |
| 执行计划 / 取消计划（#366 新 tag；卡面按钮 + 纯文本） | `> <id> · 执行计划 @s=<卡片 stage>#<hash>` / `> <id> · 取消计划 @s=<卡片 stage>#<hash>`（无正文）；纯文本 `执行计划` / `取消计划` 走状态感知意图（`plan-execute`/`plan-cancel`，需正在飞证明；Host 快路径同样放行）。只对 `current` 卡有效；旧卡/未来卡/stale/closed/skipped 一律不写盘 + 说明（计划属于当前进度）。`执行计划`：无计划 ⇒ note；未就绪（目标还不是当前目标）⇒ 说明+计划保留；就绪 ⇒ 调翻译器按原话多步校验追加（失败保留计划）；`取消计划`：清 `proof_pending_plan`（无计划也友好说明）。 |
| 回到证明 / 下一步 / 检查 / 为什么错 / 撤销闭合（#357） | `> <id> · 回到证明 @s=…` / `下一步` / `检查` / `为什么错` / `撤销闭合`（#364 起同样带 `@s=`；回到证明只回当前进度卡、不隐式回退；下一步/检查/为什么错 按卡片基准只读；撤销闭合在另一道证明在飞时不执行） |
| 转证明（选择题卡，见 §8） | `> <选择题 qid> · 转证明题`（别名 `转证明`；不带 `> ` 前缀的自由文本不算动作）。**#361**：手打 `> <qid>` + 换行 + `转证明` / `转证明题` / `转证明一下` / `转成证明` / `转成证明题` 同义（`fromQid` 取 tag 题号，不取当前题）；裸 `> <qid>` 仍是 explain |
| 继续做题（闭合/跳过卡；用户也可直接输入） | 纯文本 `继续做题`（**不是证明 tag**、不带 token）→ quiz 快路径 `next` + `noLesson`：当前 `issued_qid` 未作答 ⇒ 只走 `--no-proof` 恢复它、**不推进、不记 `skipped`、不碰在飞证明**（#355 P1-A）；证明在飞时第二分支也不 `advance`；闭合/跳过且无待答选择题时再出下一道选择题/代码题 |

**提交链路**（只在点【提交】时发生；`#364` 先做卡片状态解析）：

0. **状态解析**（`resolveCardState`，§10.14）：tag 带 `@s=<stage>#<hash>` 时按卡片状态定基准——`current` 照旧；`old`（前缀 S < C）先 `proof-rewind --stage S --keep-future` 回退到 S（被跳过的 S+1…C 保留为 `proof_future`）再走下面；`future`（S > C）/`stale`（hash 不匹配）/别题：**不写盘**，回当前卡 + 说明；`legacy`（无 token）：按当前 stage 照旧并带 `stateNotice`；`closed`/`skipped`：按各自语义（closed 提交不写盘）。旧卡被接受的 note 前缀 `已回到第 S 步（旧卡）继续；原第 S+1–C 步（共 C−S 步）已保留为可恢复的后续分支（第 C 步）。`（直接被拒则 state 已回退到 S、future 仍保留 C），`meta.rewoundFrom=C`。
1. `proof-next --id` 恢复 exercise / body / stage（body 必须属于这道题）；
2. 组临时文件：`header + body + 新步骤 + sorry`，`query state` 取当前剩余目标；
3. **显式 tactic 字面快通道（#353 P1-2）**：`looksLikeExplicitTactic` 判真（无 CJK、首个
   非空 token 是子集 tactic 关键字，或 `·` 开头的块）时**不调用翻译器**，直接把
   `[...body, instruction]` 当候选：`precheckStep` → `grade`。过 ⇒ 落账（0 次翻译）；
   旧步诊断 ⇒ stale 卡；解析/词法级失败（`unexpected-token`/`unexpected-eof`/
   `entry-parse-failed` 等）才退回下面的翻译器；真实内核错误（含 `elab-unknown-identifier`）
   ⇒ rejected 卡并**保留原意**：`快思考不会把它换成别的策略`（draft 回填，0 次翻译）。
3b. **输入归一化 + 裸 tactic 预检（#355 P1-B）**：进入字面通道/预检/翻译器之前先把
   弯引号 `‘’`→`'`、`“”`→`"`（`normalizeProofInput`；iPhone 智能标点会把 `hwc'` 写成 `hwc’`）；
   翻译器回传的 `step` 也按同一规则防御性归一化。发生转换时记 `proof-normalize … curly=N`
   （`source=translator` 标明来自翻译器）。裸 `exact`/`apply`/`cases`（整行只有关键字，可带 `·`
   或行尾注释）由 `precheckStep` 直接给可读诊断 `tactic-missing-arg`（含示例），不送内核。
4. 自然语言步骤走 Host 注入的翻译器（`proofTranslator`，`purpose:'proof-translate'`，一次辅助
   调用、不进聊天），产出**只追加**的 `{"step":"<tactic 块>","note":"..."}`；`step` 为空/
   不是步骤 ⇒ note 卡，**不改 state**。请求降档 `reasoningEffort:'low'`（会话默认 `max` 太慢；
   模型不支持 effort 时 `createProofTranslator` 自动回退不传），默认不限时（0），失败/空回复
   同 prompt 重试一次；仍 `proof-translate-empty` 且次数/预算允许 ⇒ 外层带诊断再试一次
   （最多 1 次）。
   **提示词规则（#353 增补）**：16 条 tactic 白名单 + Lean-only 黑名单（`h.elim`/`obtain`/
   `rcases`/`simp`/`rw`/`intros` 等）；**只做学习者指定的这一步，绝不抢答**——说「分情况讨论 /
   用 Or.elim 分类讨论 h」时**只输出分解行** `apply Or.elim h`（#309 后 `Or.elim` 参数序 =
   Lean 4 的 `h` 在前，恰好留下 2 个分支目标 `a → c`、`b → c`），不写分支内容、不包
   `have hgoal`；只有明说「把两支都证完 / 收尾 / 做完」才写完整块。**等式重写**只用
   `@Eq.subst`（或 `rel_subst_right`），**禁止**对等式/↔ 假设 `cases`/`match`（Eq 是公理）；
   `rfl` 只作 tactic 行、项里写 `Eq.refl`；`unfold … at h` 对已有 `intro`/`have` 假设都可用
   （不再说「不支持」）；`@` 只用于带隐式 binder 的常量；明确 tactic 只修语法/实参、不换策略。
   课程提示（`proof-hint`）只喂给翻译器当策略参考，不发给用户。
5. **确定性预检** `precheckStep`：交内核前先扫 Lean-4-only 写法（`subset-dot-elim` /
   `subset-lean-only` / `subset-rename`）、未获许可的 `sorry` 占位（`subset-sorry`）、
   等式/↔ 的 `cases`/`match`（`eq-cases`）、非假设被消去项（`cases-non-hyp`）、`rfl` 当项
   （`rfl-term`）、`@` 局部假设（`at-local`）、`tactic-missing-arg`（裸 `exact`/`apply`/`cases`，
   #355；带示例如 `` `exact` 后面需要一个项；例如 `exact hwc' a` ``）、单步指令的整段抢答
   （`over-answer`：≥5 条顶层 tactic 且没让「证完/收尾/做完」；`cases … with`/`have … := by` 算 1 条）。
   预检诊断的 `line` 在 `stepFlow` 里映射成文件行号（与内核诊断同一口径），卡片显示「第 K 步 · 第 L 行」。
6. 候选 body 与当前相同（重复提交/原样返回）⇒ 不落账、不涨阶段；同一 candidate/同一步**不
   重试**（第二次看到它就返回 rejected，不再打 `proof-repair`）。
7. `grade --json`：
   - **旧步诊断短路（#353 P0-2）**：候选诊断**全部**可归属（`line > 0`）且落在旧 body 的
     某个已接受步骤里 ⇒ **不重试、不再调翻译器**，返回 `status:'stale'` 卡：
     `stale:{step,line,code,message}`（1-based step）、`rewind = stale.step - 1`、映射后的
     `diagnostics`（每项带 `step`/`hint`）、短 note；**不带 draft**、**不改 state**（旧步不是
     这一步的错，硬修只会烧时间）。任何新步诊断或 line 0 诊断 ⇒ 不算 stale，走正常修复。
   - 新步诊断 ⇒ 把「上一轮 step + 诊断」喂回翻译器**自查重写**，最多再修 2 次（`MAX_REPAIRS
     = 2`）且总预算默认 90s（`SOKO_PROOF_REPAIR_BUDGET_MS` 可调）；超预算/同 candidate 重复
     ⇒ 立即停；`proof-repair` 只在真的还会再试时打；仍不过才出 rejected 卡（code/行/message
     原样、正文回填卡片输入框、证明体保持不变，note 说明已自动修 N 次）。
   - 无 diagnostic ⇒ `proof-save`；`decl.checked` ⇒ `mark-proof --solved`（闭合卡）；否则
     `query state` 取新目标出目标卡。
   - 每次 `proof-try` 带 `requestId=<id>#<stage>#<turnSeq>`、`attempt`、`lit=0|1`、`ms`；
     `proof-stale`/`proof-budget`/`proof-precheck` 一同记日志。回复带
     `meta:{outcome,stage,attempts[,literal][,staleStep]}` ⇒ quiz-proxy 放进非标准顶层
     `quiz_meta` ⇒ Host 记进 decisions `fast` 行的 `proof`。
8. 自然语言多子句（`然后/再/并/；…`）只做了一步（≤1 条顶层 tactic）且 translator note 没提
   剩余 ⇒ 接受的 open 卡 note 末尾补「（本步只做了其中的一步；其余请下一步继续）」。

**失败语义**：翻译失败（已重试一次）、引擎/判卷失败（或显式配置上限而超时）⇒ 说明卡（不改 state、不判分）；
证明动作类型属于 `QUIZ_TURN_TYPES` ⇒ 沿用 #284「做题回合绝不回落模型」守卫。**传输/空回复/服务明确报错
（#353 P0-4）**：证明回合由 Host 直接流一张 `status:'error'` 的 goal 错误卡（`diagnostics:
[{code:'proof-transport-error', message}]`、`durationMs`、`attempts`、`retryable`、note 含
「再点一次【提交】重试」；不带 hints/solution），**绝不 `next()` 交模型**；decisions 记
`event:'fallback', mode:'card', rule:'proof-step', text, durationMs, attempts`；用户主动停止 ⇒ 静默返回。
补卡只在服务层做：`cardNextQuestion`/`cardReplyFromNext` 处理引擎穿插发出的 `kind:"proof"`。

## 5. 卡片（client.js）

- **proof 卡**：题面 + 当前目标 + 卡片内步骤输入框 + `提交 / 提示 / 换题 / 反馈`。
- **goal 卡**：状态 chip（open/closed/rejected/note/skipped）+ 阶段 + 题面三件套（#324：`出处` /
  干净标题 / 定理声明，与 proof 卡同源；旧卡无这些字段则省略）+ 带编号的已接受步骤
  （无撤回/回退按钮；缩进经 `normalizeTacticText` 规范化）+ 目标 + 课程提示 + 诊断 + 同一组动作按钮
  （closed/skipped 为 `继续做题 / 换题 / 反馈`）。`note`/`rejected` 卡有
  `draft` 时输入框回填原文；【提交】发协议 tag + 输入框内容；【反馈】点下去直接发送
  反馈前缀 + 最小现场摘要（`setDraft` + `submit`），不再只预填草稿（#325，§10.6；摘要 #355，§10.11）。
  闭合卡的最后一条 tactic 行带 `data-tactic-latest="1"` / `.dslc-tactic-row-latest` 高亮（#355）。
- **#364 状态/徽标/恢复/提示行**：所有动作按钮的 tag 首行带 `@s=<stage>#<hash>`（`actionTag` = `> <anchor> · <verb> @<token>`；提交/建议/confirm/stale 回退同一函数/同源）；proof 卡与 goal 卡状态头（阶段 chip / 阶段行之后）渲染 `span.dslc-proof-state-badge[data-proof-state-badge][data-proof-card-state="old"|"future"]`（`旧卡 · 第 S 步（当前第 C 步）`；当前卡不显示；数据来自 `GET /sokonanoda-proof-current` 的 2.5s 轮询，仅真实浏览器）；`payload.future` 存在且非 closed/skipped/confirm 时出【恢复第 N 步】（`data-action="proof-restore-future"`、`data-restore-future="N"`，位置在提交/提示/撤销闭合之后、换题之前，发 `恢复后续 @s=<本卡 stage>#<hash>`）；legacy 回复的 `payload.stateNotice` 渲染为独立 muted 行 `p.dslc-card-state-notice[data-card-state-notice]`（`note` 原文不变）。旧消息里的旧卡没有 `future`/徽标数据时照旧渲染。
- **#366 待执行计划块**：`[data-pending-plan]`（见 §2.1）；【执行计划】/【取消计划】只在 `pendingPlan` 存在时出现，位置在【提交】【提示】之后、`撤销闭合/继续做题` 之前；发 `执行计划`/`取消计划` tag（无正文）。状态块 `data-pending-plan-status="waiting"|"ready"`；`ready` 时高亮提示「目标已轮到…」。反馈摘要追加 `目标：1/N` / `partial=1` / `计划：目标 k/N 待执行（已就绪）`（§10.11）。
- 卡片仍 display-only：没有 composer 座位（`inputActions.setDraft`+`submit`）时不出控件；
  不 autoTag、不往输入框自动插东西。

## 6. 不变量与判据

| 历史 bug（#299） | 结构上如何避免 | 回归件 |
|---|---|---|
| 假阶段（body 没变也 stage+1） | 只追加；空 step / 候选相同 ⇒ 不落账 | `test/proof.test.mjs`「empty/non-step never advances」 |
| 吞消息（每句话都进翻译） | 分类只认动作 tag；自由文字 `classifyFast=null` | `test/proof.test.mjs`「only explicit card tags are actions」「decideFast … model turn」 |
| 丢 tag 后文字 | 动作 tag 只对应动作；提交正文按定义是这一步 | 「a prefilled step + 提交 sends one tagged step message」 |
| 回合截胡（tool-result 续轮） | 沿用 `decideFast` 的最后一条非 user 守卫 | 「decideFast: tool continuations go to the model」 |
| 第二套状态机 | 证明题状态只在引擎 state；host 无 vibe 目录/分类/阶段 | 服务用例直接读写引擎 state 断言 |
| 不写工作区 | 判卷只用系统临时目录 | 「no workspace files are written」 |

**#310（2026-12-15 用户反馈）新增的守卫**：

| 现场 bug | 结构上如何避免 | 回归件 |
|---|---|---|
| `h.elim` 等 Lean 4 写法直交内核 ⇒ `unknown identifier h.elim` | `precheckStep` 白名单外写法 + Lean-only 黑名单在**交内核前**转诊断；prompt 改 16 条 tactic 白名单 | `precheckStep` 正/反例 |
| 翻译被拒一次就停，不读自己的报错 | 翻译 → 预检/判卷 → 被拒把「上一轮 step + 诊断」喂回重写（最多 2 次）；仍失败 note 说明已自动修 | 「翻译出错时先按诊断自查重写」「自动修 2 次仍然失败」 |
| 翻译 22s 撞超时（会话默认 effort=max） | 翻译请求 `reasoningEffort:'low'`（不支持时回退不传）；超时 30s；同 prompt 重试一次 | 「降档到 reasoningEffort=low」「同 prompt 重试一次」「两次都没返回」 |
| `cases … sorry` 占位冒充「分情况讨论」 | `precheckStep` 的 `subset-sorry`（学习者明说占位才放行） | 「sorry 占位会被拦」 |
| 抢答：学习者只让「用 Or.elim 分类讨论 h」，翻译器把两支 + 收尾全证完 | prompt「只做指定这一步 / 分解只输出 `apply Or.elim h`」；e2e 默认场景钉死第 3 步 `open` + 2 个目标 | 单元「Or.elim 分解只留 2 个分支目标」；闭环 `test/e2e-live.mjs` |

**#364（2026-12-28 用户反馈）新增的守卫**：

| 现场 bug | 结构上如何避免 | 回归件 |
|---|---|---|
| 旧卡输入落到当前最新 stage（stage 7 的卡被当成 stage 8 的基） | 每张卡动作 tag 带 `@s=<stage>#<hash>`（FNV-1a over `[proofId, stage, tactics]`）；`resolveCardState` 判 current/old/future/stale；旧卡提交先 `--keep-future` 回退到卡片 stage 再应用，note/审计说明 | `test/proof-state.test.mjs` 向量/解析；`test/proof-card-state.test.mjs` 旧卡提交（7→4→5）；真机 `a-old-submit` |
| 旧卡只读动作（提示/下一步/检查/为什么错）答成最新 stage | `hintFlow`/`consultFlow` 用 `resolved.base.body`（S 步前缀/保留分支 body）；old/future 不写 pending | `proof-card-state.test.mjs` old-card hint/consult；真机 `b-old-readonly` |
| 未来卡（S > C）静默跳到 S 或写盘 | `mode='future'` 的提交/回退/reopen/swap 一律不写盘 + 说明 + 回当前卡；【恢复第 N 步】走 `恢复后续` 显式互换 | `proof-card-state.test.mjs` future card；引擎 `proof-restore-future-*`；真机 `c-future-restore` |
| 旧卡/已闭卡把当前在飞证明改成别的题 | 别题旧卡 stale 说明不切题；closed 旧卡 `撤销闭合` 在别题在飞时拒绝；旧卡换题只跳同题 | `proof-card-state.test.mjs` another proof / closed reopen / swap |
| 旧标签无 state 被误当旧卡，或旧卡被静默丢弃分支 | legacy 按当前 stage + `stateNotice`；跳过的 S+1…C 存 `proof_future` 并在 note 写明（闭合/无法保留时写「已回退（未保留）」） | `proof-card-state.test.mjs` legacy；`engine.py selftest` 9 条 future；真机 `e-legacy` |
| 失效指纹（前缀被改写/未来未保留）写盘 | hash 不匹配 ⇒ `stale`（`rewritten`/`future-unsaved`/…）不写盘、回当前卡 + 说明 | `proof-card-state.test.mjs` stale fingerprints；真机 `f-stale-token` |
| 反馈/审计无法追溯用户来自哪张卡 | 反馈前缀 `阶段 N，@s=N#hash` + `最近输入` ≤200；`quiz_meta` + Host fast 行顶层审计 + `proof-card-state` 日志；徽标 | `client.smoke.cjs` feedback/badge；`host.test.mjs` 路由/审计；真机 `b-old-readonly` |

**#366（多 tactic 批量执行 + 跨目标待执行计划）新增的守卫**：

| 现场 bug | 结构上如何避免 | 回归件 |
|---|---|---|
| 用户一句给了多步计划，只做一步/多步 | 翻译器协议 `{steps:[{step,note}],note,plan,evidence}`（旧 `{step,note}` 兼容）；一次 `proof-save --batch-start` 追加 N 步 = 一个批次；`explicitMultiStepRequest` 只对「明示多动作」放宽 `over-answer` 预检；prompt 4d–4g | `proof-multi-tactic.test.mjs` C；`proof.test.mjs` prompt 契约 |
| 目标 2/2 的计划被套到当前目标 1/2（写错盘） | `crossGoalGuard` 先判「这组步骤属于后面的目标（or/and/arrow 形状 + `Or.inr`/`And.intro` 等触发词）」：自然语言 ⇒ 只排队 `proof_pending_plan`（0 翻译、不写盘、note 归属说明 + 当前目标已验证建议）；字面 tactic ⇒ 目标形状解释 note（`goal-mismatch`，不写盘、0 翻译、草稿保留） | 纯函数 `crossGoalGuard`/`goalMismatchNote`；`proof-multi-tactic` A/B/D |
| 计划永远不自动执行或重复执行 | 收口目标 1 的**同一次提交**里：`stepFlow` 先读 `pendingPlanOf`，用 `goalsOfImpl` 重算目标、`targetGoalIndexOf` 命中 ⇒ 自动 `translateAndVerify` + `proof-save --batch-start=提交前 stage`（用户步 + 计划步同一批）；成功即 `mark-proof`（清计划）；失败/部分失败保留计划（`ready:true`）+ note + 可手动重试/取消 | `proof-multi-tactic` A→close→auto、auto-fail→manual、fallback |
| 自动执行失败后计划丢了 | `mark-proof` 只在成功后清；自动执行失败分支不调 `clearPendingPlan`；`pendingPlan` 视图按 `proofId+stage+goals` 命中重算 `ready` | `proof-multi-tactic` auto-fail（state 仍存计划、卡片 `ready:true`）|
| `撤销一步` 只退最后一步、把半批提交留在账上 | `proof_last_batch` 与 `proof-save --batch-start` 同写；当前 `撤销一步` 默认回 `batch.start`；`撤销闭合` 默认回 `last_proof_close.batchStart`；显式 `回到第 N 步` 仍精确 | `proof-multi-tactic` U、C；`engine.py selftest` `proof-last-batch-*`/`proof-reopen-batch-*` |
| 多步里第 k 步错 ⇒ 整批白做 | 第 k 步（`k>0`）之前已验证前缀先用 `proof-save --batch-start` 落盘并记 status/progress，失败步诊断按 body 步号映射回卡片；`partial:true` + 原句草稿 + `proof_last_reject` 在 **新** stage（`为什么错` 可解释失败步）；前缀 0 步仍走普通 rejected（不写盘） | `proof-multi-tactic` partial；`proof.test.mjs` 既有重复/预算文案回归 |
| 中文计划/汇报问题混在一句里被当步骤或被丢掉 | `splitMetaQuestion` 只剥尾部的「能改吗/能撤销吗/能重来吗/一次能走多步吗/为什么只做了一步…」；纯问题 ⇒ 只读 meta 卡（0 翻译、不写盘）；动作用句照常执行并把 `metaAnswer` 附在 note + `meta.metaQuestions` | 纯函数 `splitMetaQuestion`/`metaQuestionAnswer`；`proof-multi-tactic` B |
| 多步 + 旧卡（#364） | 旧卡提交先 rebase 到 S 再走同一 `stepFlow`：批 `start=S`、结果 S+k、`batchStart=S`、`rewoundFrom=C`；直接闭合 ⇒ `mark-proof` 使 `proof_future` 失效并清空（note「已回退（未保留）」与 state 一致） | `proof-multi-tactic` old-card；`proof-card-state` 既有旧卡回归 |

引擎自检：`python3 courses/set-theory/knowledge/engine.py selftest`（**154 PASS**；含题库加载/public 白名单/
发题恢复/`--id`/收口 history/rewind/穿插 KP 与冷却闸门；#364 9 条 `proof-future-*`；#366 新增 `proof-pending-plan-*`、`proof-last-batch-*`、`proof-reopen-batch-*` 等 19 条）。
`learn/test_server.py` **42 tests OK**（含 `proof_pending_plan_bridge` / `--batch-start` 桥接）；插件套件 `node test/run.mjs` 全绿（见 §10.15 计数）。

## 7. 闭环检测环境（live e2e · 用户 2026-12-15 要求）

两层，各管一件事：

| 层 | 入口 | 翻译器 | 覆盖 | 何时跑 |
|---|---|---|---|---|
| **单元层** | `node test/run.mjs`（或 `npm test`） | 注入的假函数（脚本化） | 路由判定 / 状态机 / 预检与自查重写 / 判卷 / 卡片 payload / 错误语义 | 每次改代码；CI 的 `gates-fast`（已 `cargo build` 当轮内核后跑） |
| **闭环层** | `node test/e2e-live.mjs`（或 `npm run test:e2e`） | **宿主里注入的真模型**（`ctx.llm.stream`，purpose=`proof-translate`） | 「自然语言 → 翻译 → 真内核 → 引擎 state → 卡片」整条链；路由用 `decideFast` 本地复核 | 改翻译器/prompt/超时后，或用户报「翻不出来」时 |

闭环脚本做的事：

1. 从 `~/.dsh/state/sokonanoda-dsh/history/decisions.jsonl` 找**正在跑的宿主**最后一条
   `service-start` 地址（也可 `--url`）；找不到就先确认宿主在跑。
2. **快照** `quiz/default.json`，把目标证明题重置到第 0 步（`issued_proof` / `proof_body=[]` /
   删 `proof_stage[id]`）；跑完**还原**（失败也还原；`--keep-state` 可保留现场看效果）。
3. 向 quiz service 的 `/v1/chat/completions` 发与快速路径**同一份 body**：
   `model:quiz-auto` + `tools:[learn_card]` + `messages` + `proofRoute`（provider/model/effort）。
   先 `证明题 <id>` 发卡，再逐条发 `> <id> · 提交这一步\n<自然语言>`。
4. 每条打印：`route=proof-step`（`decideFast` 复核）、耗时、是否被内核接受、最后一条 tactic、
   诊断；`--json` 出完整报告。任一步 rejected/note 或状态/目标数不符 ⇒ 退出码 1。

```bash
cd dsh/plugins/sokonanoda-dsh
node test/e2e-live.mjs                                   # 默认场景：I.11 compl_inter_subset 3 步
node test/e2e-live.mjs --steps "intro x hx|对 h 分情况讨论"
node test/e2e-live.mjs --proof set-theory/I.1/unit104-classical/not_forall_imp_exists --steps "先反证"
node test/e2e-live.mjs --json                            # 机读报告
```

默认场景（`open → open → open`，目标数 `1 → 1 → 2`）：

| 步 | 学习者这句话 | 期望 |
|---|---|---|
| 1 | `intro x hx` | `open` · 1 个目标 |
| 2 | `have h : x ∈ Aᶜ ∨ x ∈ Bᶜ := hx` | `open` · 1 个目标 |
| 3 | `用 Or.elim 来分类讨论 h` | `open` · **2 个目标**（只输出 `apply Or.elim h`；#309 已把 `Or.elim` 对齐 Lean 4 的 `h` 在前） |

第 3 步检验三件事：翻译器是否产出可执行 tactic、是否**只分解不抢答**（抢答会 `closed` ⇒
`WRONG_STATE`）、是否不用 `sorry` 占位。旧 `apply @Or.elim (a)(b)(c)` 写法在 #309 后留下
**3 个目标**（`a ∨ b` 在前），`goals: 2` 会判 `WRONG_STATE`。

**不覆盖**（由别的层守）：`llm/stream` 拦截本身（`test/host.test.mjs` 的 apply + 手动聊天）、
GUI 渲染（`test/client.smoke.cjs`）。闭环脚本入口与快速路径调的是同一端点、同一 body，
所以翻译/判卷/状态这段没有第二套实现。

**已知限制**：真实翻译耗时随 relay 波动（低档 `low` effort 下秒级到十几秒；失败会重试一次，
两次失败给 note 不改状态；默认不限时，显式配置上限时才可能超时）；脚本需要宿主在跑，不能进 CI（CI 跑单元层）。

## 8. 转证明：现场脚本化（`proof-from-choice` · #361）

用户 2026-12-26 17:56（方向修正，**取代**本节初版「`--from` 题库对应 + 同章替代」）：
「转证明还是做成脚本吧，现场转证明，现场总能看到选择题题目题干的吧」。
旧路径把转证明当「从 prebuilt 证明题库找对手」：`I.11.symdiff-4`（`A △ univ = Aᶜ`）在题库里
没有对手（unit46 的 `symmDiff_univ` 是 1 步 L 类，被 `build-proof-exercises.py` 选型排除），
fallback 跨章发 I.1 `singleton_ne_empty` / `singleton_eq_singleton_iff`；改同章替代也只能发
`compl_union` 这种「别题」；用户点进卡问「题目不是这个吗？」还被当成一步证明（`open/diag 0`）。
现在改为**确定性现场脚本**：输入选择题 `qid`，从该题 `source` 的课程单元行 / 题干 + 正确选项
现场派生对应定理与独立证明模板；**不做题库匹配、不做 fallback、不跨章**；派生不出就
`no-proof` 保留当前题。18:06 追加现场：自动穿插在 unit46 收口后也落进同一 fallback 坑（发
I.1），一并改为「同章候选 → 现场派生 → 跳过穿插」。

### 8.1 触发入口（按钮与手打同一个脚本）

- 选择题卡【转证明】按钮发 `> <选择题 qid> · 转证明题`（#315/#351 头两行排版见 §8.5 测试）；
  别名 `转证明`。**不再**发自由文本「证明题」。
- **#361 手打**：`quiz-proxy.mjs::classifyFast` 在 `parseQuestionTag` 命中后，把 `rest` 归一化
  （`normalizeUserText`）并整句匹配封闭短口令 `TO_PROOF_NL_RE`：`转证明` / `转证明题` /
  `转证明一下` / `转成证明` / `转成证明题` / `转个证明题` / `把这道题转成证明` / `帮我转证明` 等
  （可带 `请/麻烦/帮我`、`这题/把这道题`、语气词与尾标点）⇒ `{type:'proof-switch', fromQid: tag.qid}`
  —— 与按钮 tag 同一个 `proof-switch` 分支、同一个 `--from` 引擎入口；`fromQid` 永远是消息里的
  题号（引用旧题卡时用该 qid 的问题记录现场派生，同时保留当前 `issued_qid` 不动）。
  长句 / 问句（`…转证明题怎么做`、`能转证明吗`）与无题号的裸 `转证明` 仍回 `null` 交模型。
  Host `decideFast` 对 `proof-switch` 是显式开局（不需 `priorStart`/在飞证明）；`quiz_meta` 记
  `{source:'proof-switch', from, derived:true, theorem, choiceQid}`。
- 失败语义：`proof-switch` 属做题回合 ⇒ 引擎出错给可重试说明，**不换题、不改状态、不交模型**。

### 8.2 现场派生脚本（`engine.py::proof-from-choice`）

CLI：`engine.py proof-from-choice --qid <qid> [--json]`（只读：输出 `{ok, qid, kind, exercise,
match, decision}`；public exercise 不含 solution/hints），与 `proof-next --from <qid>` /
learn 后端 `/engine` 共用 `derive_proof_from_choice(data, qid)`：

1. **源码定位**：拆 `question.source`（可多段 `A / B`）；只认课程单元文件
   `courses/set-theory/units/<章>/<unit>.sokonanoda`（lib / solution 文件不当习题来源）。
2. **首选：对应行定理**：按单元声明解析（`theorem|lemma`；行号 = 声明起始行）找 `source` 行
   对应定理；`I.11.symdiff-4`（`unit46:130`）→ `symmDiff_univ`；`I.11.symdiff-3`（`:104`）→
   `symmDiff_self`；`I.11.symdiff-2`（`:113`）→ `symmDiff_empty_apply`。
3. **同 source 块**：`source` 行是注释/定义（或指向 hint 注释行）时，在 `-- ─────` 分块内找
   定理，按「答案 token 覆盖 → 题干 token 覆盖 → 行距 → 行号 → 名字」取最优；
   `I.11.symdiff-sdiff-1` 两段 source：`unit46:40`（`def symmDiff` 所在块无定理）→
   `unit28:59`（28.2 块，60 行 `sdiff_eq_inter_compl`）。
4. **对照校验（可打印）**：把题干 + 正确选项做概念 token 归一（`△→symmDiff`、`ᶜ→compl`、
   `∅→empty`、`univ→univ`、`∪/∩/\`、`⊆`、`上确界/IsSup`、`上界/UpperBound` 等；theorem header
   含假设）；至少一个非通用概念 token 重叠；**数学型答案**（含 `△∪∩\ᶜ∅⊆∈=∀∃¬∧∨→↔⋃⋂`）还要
   答案 token 重叠（如 `symmDiff_univ` 覆盖 `Aᶜ`→`compl`）。`verification` 记录
   `{matched, how, theorem, statement, question:{qid,prompt,answerText,reading}, overlap,
   answerOverlap}` —— 卡前说明 / `proof-from-choice` JSON 都能直接打印对照。
5. **方程题合成兜底**：source 行/块都没有定理时（如 lib 的 `Set.ext` 公理题 `I.1.ext-2`），
   用题干内联表达式 + 正确选项合成 `E = opt`（或答案本身就是等式），要求必需 token 全被同章
   某定理 header 覆盖（且至少一个核心运算 token）；候选按「source 单元优先 → 行距 → 行号 →
   名字」确定性取。合成不出 ⇒ `no-proof`（`detail:no-theorem` / `no-equation`）。
6. **不命中即 `no-proof`**：`decision:{reason:'no-proof', from, detail?:'unknown-question'|
   'statement-mismatch'|'no-theorem'|'no-equation', chapter?}`；有定理但对不上 ⇒
   `statement-mismatch`（不换题、不再去全库乱找）；题号查不到 ⇒ `unknown-question`。
7. **独立证明模板**（不污染题库）：`imports` + 目标定理之前本单元的**定义与非练习辅助引理**
   （`def` / 无 `sorry` 的 `theorem`/`lemma` / 已证 helper） + 目标定理 `:= by sorry`；
   前面的练习定理（带 `sorry`）不进模板（否则可被当成公理用）。
   `symmDiff_univ` 模板 = 3 行 imports + `def symmDiff` + `demo_mem_union/inter/sdiff` +
   `theorem symmDiff_univ … := by sorry`（可独立 elaborate / 判卷；`apply Set.ext` 被真内核接受）。
8. **派生 exercise 形状**：`id:"from-choice/<qid>/<定理名>"`（如
   `from-choice/I.11.symdiff-4/symmDiff_univ`）、`chapter/unit/title`（`<qid> · <干净标题>`）、
   `source`（`courses/set-theory/units/...:<行>`）、`template`、`statement`（结论）、`reading`
   （`A △ univ = Aᶜ`）、`choice:{qid,prompt,options,answer,answerText,source}`、`theorem`、
   `derived:true`、`fromChoice`、`verification`、`hints`（首条「现场转出」说明 + 数据集课程
   hints）、`difficulty`（章映射）、`kps`（选择题的 kps）；**不含 `solution`**。
   挂 `state.derived_proofs`（有界 16；不写 `proof-exercises.json` / 选型 / 生成指纹 / 全局
   进度计数），`find_proof_exercise(data, id, state)` 同时认题库与 `derived_proofs` ⇒
   `proof-next --id` / `proof-save` / `proof-rewind` / `proof-hint` / `mark-proof` /
   `proof-reopen` 全部可用；`--id` 找不到派生题（state 里没有）仍 `unknown-proof`。

### 8.3 `--from` 与穿插语义

`proof-next --from <qid>`（`proof_next_step`）：`--from` 只走现场派生（不走旧题库对应）：

| 现状 | 行为 | `decision` |
|---|---|---|
| 派生成功、无在飞证明 | 发派生题：`issued_proof = derived.id`、`proof_body = []`、stage 0；`derived_proofs` 记入 | `{reason:'proof-switch', proofId, from, derived:true, theorem}` |
| 派生成功、在飞**就是**该派生题（未闭合） | **resume**：保留 `proof_body` / stage | `{reason:'resume-proof', proofId, from, derived:true, theorem}` |
| 派生成功、在飞别的证明（题库题或别的派生题） | **切到派生题**：清 `proof_body`；旧题**不**记 done/skipped；`replaced` 记旧 id | `{reason:'proof-switch', …, replaced:<旧id>}` |
| 派生失败（`no-proof`） | **不发题、不动状态**（保留在飞证明/`proof_body`/`issued_qid`/`last_card`；不写 `derived_proofs`） | `{kind:'none', decision:{reason:'no-proof', from, detail, chapter?}}` |
| 显式 `--id` 派生题 | 认 `state.derived_proofs`：切/恢复该题（`derived:true, from, theorem`） | `{reason:'proof-next-id', proofId, derived:true, …}` |
| 普通 `proof-next`（无 `--from`） | 见下（ready 候选池 → 锚点现场派生 → 全新会话最简池；有章节锚点但都没题 ⇒ `no-same-chapter-proof`，不跨章落最简单池） | `{reason:'proof-next', …}` / `{kind:'none', …}` |

- 始终**不动** `issued_qid` / `issued_code`（做完证明回来还能继续这道选择题）。
- 回话（`proof-flow.mjs::nextStep`）：派生成功时在证明卡/过程卡前加 3 行说明 —— 原选择题
  qid + 题干、正确选项（+ 读作 `reading`）、现场转出的定理 + 读法 + 目标形式陈述
  （`fromChoiceLead`）；过程卡 payload 也带 `derived/fromChoice/theorem/reading/choice`；
  `继续做题`/`回到证明`/`提示`/`撤销闭合` 回来的派生卡同样带这段说明
  （`resumeFlow`/`reopenFlow`/`hintFlow`）。
  `no-proof` 只回纯文本（不发卡、不改状态、不调翻译器）：
  - `no-theorem` / `no-equation`：`「<qid>」这道选择题没能现场转出对应的证明题（source/题库里
    没有匹配的定理）；没有换题，当前题目保持不动；可以继续当前题目，或说「证明题」另开一道。`
  - `statement-mismatch`：`「<qid>」对应的课程定理与题干/正确选项对不上，现场转证明没有生成
    题目；没有换题，当前题目保持不动。`
  - `unknown-question`：`没有在题库里找到题号「<qid>」对应的选择题，无法转证明；没有换题，
    当前题目保持不动。`
  `quiz_meta`：`{outcome:'none', stage:0, source:'proof-switch', from, detail}`；
  `last_decision` 记 `no-proof`；`last_card` 保留原值（`cmd_proof_next` 只在 `no-proof` /
  `no-same-chapter-proof` 保留，其它 none 清空）。
- **自动穿插（#361 追加现场 18:06）**：`proof_due_step` 不再跨章落最简单池 ——
  ①当前章（优先当前单元的锚点题）有 ready 候选 ⇒ 发同章候选；②没有 ⇒ 用最近/当前选择题
  `_anchor_choice_qid` 现场派生（unit46 收口：`I.11.symdiff-sdiff-1` →
  `from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl`）；③还不行 ⇒ 返回 None（跳过穿插、
  继续选择题），**不再发 I.1**。`decision` 记 `{reason:'interleave-proof', proofId, derived:true,
  from, theorem}`；`flow.lastExercise` 仅在真的发题时更新；自动穿插派生的证明卡同样带原题说明
  （`cardFromStep` → `cardReplyFromNext` 把 `proofReply.text` 并入正文）。
- **显式「证明题」/ 换题**：`proof_next_step` 无 `--from` —— 有 ready 候选（同章优先）照旧发；
  候选为空时用锚点题现场派生；全新会话（无锚点）仍走最简未做池（保持显式「证明题」行为），
  有锚点但派生不出 ⇒ `no-same-chapter-proof`（不跨章落最简单池）。`换题`（`swap`）由
  `proof-flow` 跳过当前证明后走同一 `nextStep(stateFile,'')`。

### 8.4 证明卡 meta 输入（原题/定理对照，修 `open/diag 0`）

证明卡输入框收到的疑问句/元问题不再被当成一步证明：

- `proof-instruction.mjs::analyzeInstruction`：
  - `META_QUESTION_RE`：`题目/原题/题干/题面/这题/这道题/证明卡/卡片` + `不是/不对/不一样/错/
    发错/弄错/换错/贴错/是什么/是哪/哪道`；`题目/这题/… 是`；`发错了/弄错了/换错了/贴错了`；
    `不是这个题/题不对/题目与` 等；即使没写问号也按元问题（`metaQuestion:true`，`kind:'question'`）。
  - 普通问句（`为什么`/`怎么`/`证完了吗`/`是不是` 等）仍是 `kind:'question'`（`metaQuestion:false`）。
- `proof-flow.mjs::stepFlow` 在 `analysis.question` 时**先于**字面 tactic/翻译器/advisor 处理：
  - `metaQuestion` ⇒ `consultReply(kind:'meta')`：**只读**（不写盘、不调 translator、不跑
    `suggestFor`/advisor 候选、不 proof-try），直接回单张 note 过程卡（client chip 显示
    「只读说明」`proofConsultMeta`，不再落成「这一步没落成 tactic」），说明中给出
    原选择题 qid + 题干 + 正确选项 + 当前证明定理（`symmDiff_univ` + 形式陈述）+「没有改证明体
    （仍停在第 N 步，还差 M 个目标），也没有判分、没有调用翻译器」；`lastInput` 保留输入（反馈
    摘要仍带最近输入/结果/diag）；`consult:{kind:'meta', question:{qid,prompt,answerText,
    theorem,statement,reading}}`；meta `{source:'consult', intent:'question', action:'meta',
    consultKind:'meta', candidates:{generated:0,verified:0,closes:0}, suggestion:{offered:false}}`。
  - 其它问句（`why`/`next`/`check`）仍走只读 `consultReply`（advisor 建议照旧），但说明前
    加同一段原题/当前定理对照（旧题库证明题无原选择题记录时说明「旧题库证明题，没有记录原
    选择题题号」）；不写盘、0 翻译。
- 回归：`proof-smart` 既有 `question-check-no-write` / `question-why-after-reject` 的
  `noteIncludes` 仍在（前置对照不改写原解释）；`proof.test.mjs` 新增派生卡上 `apply Set.ext`
  被接受（stage 1、逐点目标 `(x' : α) → x' ∈ symmDiff α A (@Set.univ α) ↔ x' ∈ (fun x => ¬ A x)`）
  + 元问题只读说明 + `proof_body`/`proof_last_reject`/`history` 不变 + 0 翻译 + advisor 0 候选。

### 8.5 判据

- `engine.py selftest`（126 PASS）：`proof-from-choice-symdiff-4/3`、
  `proof-from-choice-matrix`、`proof-from-choice-multi-source-block`、
  `proof-from-choice-cli`、`proof-from-choice-no-theorem`、`proof-from-choice-unknown-qid`、
  `proof-switch-from-choice`（`--from I.11.symdiff-4` → 派生 `symmDiff_univ`、`issued_qid`/
  `issued_code` 保留、`derived_proofs` 记入）、`…-resume`、`…-replaces`、`…-switches-derived`、
  `proof-switch-no-proof-preserves`（`I.1.ext-2` → 在飞证明/body/`issued_qid`/`last_card` 保留）、
  `proof-switch-unknown-qid`、`proof-derived-save-rewind-hint`（`apply Set.ext`/`intro x` 落盘 +
  rewind + hints 含「现场转出」）、`proof-derived-mark` / `proof-derived-reopen`、
  `proof-next-id-derived`、`proof-derived-resume-via-next`（在飞派生题经 `next_step` 继续做题/刷新恢复）、`proof-interleave-unit46-no-cross-chapter`（I.11 题库全做完 +
  history 末尾 `I.11.symdiff-sdiff-1` ⇒ 派生 `sdiff_eq_inter_compl`、不发 I.1/`singleton_ne_empty`）、
  `proof-interleave-skips-when-nothing-derives`（锚点派生不出 ⇒ 跳过穿插、继续选择题）、
  `proof-explicit-next-keeps-behavior` / `proof-explicit-fresh-uses-pool`，以及原
  `proof-next-issues`/`resumes`/`explicit-id`、`proof-interleave-*`、`no-proof-skips-proof-track`。
- `test/proof.test.mjs`（58）：纯函数 + #361 六条 service：按钮/手打派生 `symmDiff_univ` 且回复
  逐字一致（含原题/选项/读法/定理/模板含 `def symmDiff` 不含练习定理）、切到派生题 `replaced`
  与 resume 保 body/卡面原题、`I.11.symdiff-3`→`symmDiff_self` 与多 source `symdiff-sdiff-1`→
  `sdiff_eq_inter_compl`、`no-proof`（`I.1.ext-2`）纯文本保留状态、unknown qid、派生卡
  `apply Set.ext` 被接受 + 元问题只读说明 + 一般「为什么」带原题对照。
- `test/host.test.mjs`：`decideFast` 对手打 `> 题号`+换行+转证明放行 `proof-switch`（无
  `priorStart`/在飞证明），长句仍交模型。
- `learn/test_server.py::ProofTrackTest`：`/engine proof-from-choice --qid`、`/engine proof-next
  --from I.11.symdiff-4`（派生 `symmDiff_univ`、`issued_qid` 保留、resume、`proof-hint`
  现场转出提示）、`--from I.11.pointwise-2` 替换在飞 `monotone_comp`、`--from I.1.ext-2`
  → no-proof 保留状态。
- `test/client.smoke.cjs`（#315/#351）：头两行结构（`.dslc-question-header` →
  `.dslc-question-head` 恰 2 个控件：题号 chip + `.dslc-question-actions`（`[给点提示][转证明]`）
  + `p.dslc-path-line`；题号 chip 与两枚按钮同高 22px、`align-self:center`、两端对齐；
  两枚按钮共用 `.dslc-to-proof` 与同一 style 对象；题号 `padding:0 7px` + `margin-left:-7px`）；
  全卡种无 `⚡ 快思考` 文本与 `.dslc-fast-badge` / `.dslc-fast-row`；选项只有 4 行；
  卡头「给点提示」点击 `setDraft('给点提示')+submit`；无 composer 座位 / 回看卡无动作按钮。
- 真机 Before/After 见 `reports/2026-12-26-proof-natural/`（README 列场景/断言/计数；
  Before `1915a470` vs After 实现提交）。

## 10. 证明卡反馈与 bullet 作用域修复（#318 / #319）

> §10.1–§10.13 是各轮 as-built 的历史记录：其中的动作 tag 示例（`> <id> · 提交这一步`、`> <id> · 提示`、`> <id> · 撤销闭合`、`> <id> · 回到第 N 步` 等）与反馈前缀（`反馈证明卡 bug（<id>，阶段 N）：`）是**当时**（无状态后缀）的形状。**#364 起所有动作 tag 首行带 `@s=<stage>#<hash>`、反馈前缀带 `阶段 N，@s=N#hash`**、旧卡/未来卡/旧标签语义与审计见 §10.14；语义以各节 + §10.14 为准。

### 10.1 【反馈】按钮与主线路由（#318）

用户 2026-12-17：证明卡不需要【撤销一步】/「回到第 N 步」按钮（挪到上一张卡片发消息即可），需要【反馈】按钮把证明卡 bug 报给主模型。

- 卡面：proof / goal 卡都有【反馈】（`button.dslc-proof-btn[data-action="proof-feedback"]`，内联 SVG 气泡图标，不用 emoji；closed/skipped 卡也显示）；【撤销一步】与 tactic 行「回到第 N 步」按钮删除，`.dslc-tactic-btn` CSS、`tacticButton` 样式 token 与 `proofUndo*`/`proofRewind*` 词典键一并删掉。
- 点击【反馈】走 `sendProofAction`（composer `setDraft` + `submit`）**直接发送** `反馈证明卡 bug（<id>，阶段 <N>）：`（proof 卡或 stage 0 不带阶段段）——#325 起不再只预填草稿（#318 初版只 `setDraft`）；不调引擎、不判分、不推进；没有 composer 座位时不出控件。学习者有补充再在聊天里追一句。
- 该消息以 `反馈证明卡 bug（` 开头：`parseProofAction`、`classifyProofFast`、`classifyFast`、`decideFast` 都返回 null，`QUIZ_TURN_TYPES` 不含 `proof-feedback`（`isQuizTurnType('proof-feedback') === false`）⇒ 即使有在飞证明或 `quizOpen` 也交主模型。
- 主模型约定（`skills/sokonanoda-teacher/SKILL.md`）：看到 `反馈证明卡 bug（` 前缀不回证明卡、不追加 tactic，先复现/定位并修，再按批次规则提单。
- 旧消息兼容：`> <id> · 撤销一步` / `> <id> · 回到第 N 步` 仍由 `parseProofAction` 解析为 `rewind`，`proof-rewind` 引擎路径与 `rewindFlow` 保留，只是卡面不再出按钮。
- 判据：`test/client.smoke.cjs` 的【反馈】点一下直接发送（proof / goal / closed / skipped 的 `sent` 断言，§10.6）/ closed+skipped 仍显示/无 undo+rewind 按钮断言；`test/proof.test.mjs` 的「反馈证明卡 bug 前缀不是证明动作」；`test/host.test.mjs` 的「classifyFast: 证明卡反馈前缀走主模型」。

### 10.2 bullet 步骤后 goal state 补读（#318）

现象：点【提交】发出 `constructor\n  · intro h c` 后目标卡只显示第二支，第一支 `r c b` 与假设 `h,c` 消失。根因：`composeProofFile` 固定把末尾 `sorry` 写成 2 空格，恰好与 `  ·` 同列，`query state` 把它解析到 bullet 之外，只报下一支。

修法：`composeProofFile(template, steps, sorryIndent = 2)` 支持显式 `sorryIndent`；`goalsOf` 对同一证明体查两次 `query state` 并合并去重（goal 文本 + binders `name:ty`）：`deep = max(2, 最后一个非空步末行前导空格 + 2)` 落在最后一个 bullet 分支内拿当前焦点目标，`flat = 非空行最小前导空格` 放回顶层拿分支闭合后的下一支；顺序 deep 在前、flat 其余在后，查询失败或 `ok !== true` 跳过该位置。翻译器 prompt 改为禁止 `·` bullet 列表（多目标按顺序换行写 tactic，`cases h with | …` 分支块除外），当前证明体也按展平后的文本喂给翻译器。

### 10.3 单 bullet 展平与后续步作用域（#319）

现象：证明体是 append-only；上一步含 `·` 时，下一步（及其 `sorry`）落在 bullet 之外，`h/c` 掉出作用域（`unknown identifier h`）。真内核实测：把 `  · intro h c` 展平成 `intro h c` 后，追加 `apply And.right h c` 合法且 `goals` 保持 2 个、第 1 个目标以 `LowerBound α r (fun (_ : α) => False) c` 开头、binders 含 `h,c`。

- 新增导出 `flattenProofStep(step)`：恰好一个 `·` 行时去掉 marker 并把该分支块左移 bullet 缩进（`constructor\n  · intro h c` → `constructor\nintro h c`）；零个或多个 `·` 行原样保留（多 bullet 走 10.2 的 deep/flat 双查兜底）。
- `composeProofFile` 对每条 step 先过 `flattenProofStep` 再拼接；`buildTranslatePrompt` 的「当前证明体」同样使用展平文本，避免模型模仿 bullet。
- 引擎 state 的 `proof_body` 仍存原始步骤（append-only，卡面「已落 tactic」显示原文）；`goalsOf` 的合并按 10.2 保留。
- 已知限制：同一 step 写多个 `·` 分支时 `query state` 每个位置只报当前焦点，`goalsOf` 的 deep/flat 合并覆盖「一个 bullet」的常见情况；prompt 已禁新 bullet。
- 判据：`test/proof.test.mjs` 的 compose 展平/多 bullet 原样/显式缩进断言，以及 service 用例「bullet 步骤后 goal state 正确；下一步 apply And.right h c 不掉出 bullet 作用域」。

### 10.4 继续做题按钮 + 证明步骤缩进显示规范化（2026-12-17 用户追加）

> 用户：「增加继续做题按钮」；「证明过程的各个步骤缩进有问题，乱七八糟的，你看看刚刚的卡片」

**背景**：`inf_empty_iff_top` 闭合卡（state 10 步）的「已落 tactic」逐行显示成：
```
1 unfold IsInf
2 constructor
  · intro h c
3 apply And.right h c
...
5 intro a hFalse
  exact @False.elim (r c a) hFalse
...
10 intro c
  intro hL
  exact h c
```
state 的 `proof_body` 是 append-only 的翻译器原文：旧步带 `·` bullet、续行 2 空格、各步缩进不一；
`composeProofFile` 判卷时会 flatten 单 bullet，但**卡片显示**直接用原文 → 既残留 bullet、又 0/2
混合，看不出是一份证明；闭合卡也没有回选择题的按钮（note 只能口头说「开始做题」）。

**修法**：
- **【继续做题】**（`client.js` ProofActions；`data-action="proof-continue"`，箭头 SVG `PROOF_ICON_PATHS.continue`，
  词典 `proofContinue`/`proofContinueHint`）：**仅 closed/skipped 卡**显示，放在最前（`继续做题 / 换题 / 反馈`）；
  点击 `sendProofAction(inputActions, '继续做题')` —— 发**纯文本** `继续做题`（不是 `> id · …` 证明 tag）；
  #325 起证明卡所有按钮（提交 / 提示 / 换题 / 反馈 / 继续做题）都走同一条 composer 自动发送路径（§10.6）。
  这是既有 quiz 快路径命令：`START_ONLY_RE`/`START_RE` 命中 → `{type:'next', noLesson:true}`（`decideFast`
  不需 priorStart/quizOpen 也放行）→ quiz 服务出下一道选择题（service 用例实测闭合后发 `继续做题` 回题目卡，
  本次状态为 `I.1.compl-4`）。
  不新增 engine 动作；进行中（open）的 proof/goal 卡不显示该按钮。
- **步骤缩进显示规范化**（`client.js` `normalizeTacticText`）：不改 state / 判卷（`composeProofFile` 仍自己
  flatten），只规范显示：① 单个 `·` bullet 展平（语义同 `flattenProofStep`）；② 去整块公共前导空格；
  ③ **无嵌套**（无 `|` 分支 / 无 `by` 块 / 无剩余 `·`）⇒ 每行 trim 到行首（`constructor\nintro h c`、
  `intro a hFalse\nexact @False.elim …`）；④ **有嵌套**（`cases h with | inl … | inr …`、`have … := by`）
  ⇒ 保留相对缩进。`goal` 卡每个 tactic 行与 `proof` 卡（resume 时）的单块都调用它 ⇒ 旧卡刷新后同样干净。
- note 文案同步：closed `'证明闭合！点【继续做题】回选择题，或【换题】再来一道证明题。'`；
  skipped `'已跳过这道证明题。点【继续做题】回选择题，或说「证明题」再来一道。'`。
  （#355 起：自然语言翻译收尾的 closed note 改为「已按你的话「…」追加：<最后一步>（由你的话翻译而来）。<translator note> …」并保留 translator note；
  字面 tactic 闭合保持上面这条固定文案，见 §10.11。）

**判据**：
- `test/client.smoke.cjs`：closed 卡有 `proof-continue`（1 个内联 SVG 图标）且点击后 `sent === ['继续做题']`
  （经 composer 的 setDraft+submit），按钮顺序 `继续做题 / 换题 / 反馈`；skipped 卡同样有且点击发 `继续做题`；
  open proof/goal 卡 `proof-continue` 为 0；`proof steps display: 缩进规范化` 用上一张卡的真实 messy tactics
  断言每行文本：`constructor\nintro h c`、`intro a hFalse\nexact @False.elim (r c a) hFalse`、
  `intro c\nintro hL\nexact h c`；`cases h with | inl …` 保留嵌套；proof 卡 resume 块
  `unfold IsInf\nconstructor\nintro h c\nintro c\nintro hL\nexact h c`；词典含 `proofContinue`/`proofContinueHint`。
- `test/proof.test.mjs`：闭合 service 流程末尾发 `继续做题` → 回 `kind:"question"` 卡（不是 proof/goal），
  `issued_proof === null`。
- `test/host.test.mjs`：`decideFast` 放行 `继续做题` 为 `next`（`noLesson: true`）。

### 10.5 过程卡保留题目：出处 + 干净标题 + 定理声明（#324）

> 用户（2026-12-17）收到 `surjective_of_rightInverse` 的 proof 卡后问：「证明卡的过程卡片能把题目都保留吗」

**背景**：main（`adfb74f4d`）的 goal 卡（open/rejected/note/hint/closed/skipped）只有 `problem`（id）、
阶段、已落 tactic、目标、诊断；题面（出处 / 干净标题 / 定理声明）只在初始 proof 卡上有，提交一步后
做题做到一半就看不到在证哪条定理。

**修法**：
- `goalCardPayload({ ..., exercise })`（`lib/proof-flow.mjs`）：传 `exercise` 时补三个字段（与
  `proofCardPayload` 同源）：`source`（`exercise.source`）、`title`（`cleanProofTitle(exercise.title)`，
  不含「思路/关键件」）、`statement`（`statementOf(exercise.template)`）；**不带** hints 与 solution
  （提示仍只在显式【提示】里给），旧卡没有字段时客户端照旧渲染。
- 所有 `goalCardPayload` 调用传 `exercise`：`stepFlow`（note/rejected/open/closed）用当前 `exercise`；
  `nextStep` / `hintFlow` / `rewindFlow` / `cardFromStep` 用 `issued.exercise`（或 `step.exercise`）；
  **`skipFlow`** 新增只读 `exerciseOf(stateFile, proofId)`：本地模式把 state 复制到临时文件后跑
  `proof-next --id` 取公开题面，**不动真 state**、不切走当前在飞的另一道证明、不丢 `proof_body`；
  backend 模式 `/engine` 忽略 `--state` 并固定写后端自己的 store，因此不调用 `proof-next`，改为只读
  题库 `proof-exercises.json` 的 `source/title/template`；查不到/出错则省略三件套。
- `client.js` `goalCard`：状态头下方、已落 tactic 之前，插入与 proof 卡相同的三个块：
  `dslc-proof-source`（`出处：…`）、`dslc-heading`（title，`inlineNodes`）、`dslc-def dslc-statement`
  （statement，`highlightLean`）；旧消息里的旧 goal 卡没有这些字段就不渲染、不造空块。
- 已知限制：skip 卡本身仍是 `stage: 0` / `tactics: []`（只补题面，不改阶段语义）；backend 模式读
  本地题库文件（后端与插件同一仓库 checkout 时与 `public_proof_exercise` 同源）。

**判据**：
- `test/proof.test.mjs`（23）：close service 流程的 `stepCard`（open）/ `note` / `rejected` / `closed`、
  hint 流程的 `hint`、skip 流程的 `skipped` 的 `source/title/statement` 与 `proofCard.payload` 完全
  相等（`statement` 含 `theorem not_forall_imp_exists`）；resume 的 goal 卡保留同一题面；skip 用例先
  种另一道在飞证明与 `proof_body`，断言跳过只读查题面后两者不变。
- `test/client.smoke.cjs`（73）：新增「goal card: 过程卡保留题目（source / title / statement）；旧卡
  缺字段照旧渲染」——带三件套的 goal 卡文本含 title、`theorem surjective_of_rightInverse`、`出处`、
  source 路径，且各有 1 个 `dslc-statement` / `dslc-heading` / `dslc-proof-source`，顺序在状态头之后、
  已落 tactic 之前；旧 `PROOF_GOAL`（无三件套）不含 `出处`、0 个 `dslc-statement` / `dslc-heading` /
  `dslc-proof-source`。
- 证据：`reports/2026-12-17-goal-card-problem/`（Before/After 真机截图与读数）。

### 10.6 所有证明卡按钮点一下自动发送 + 文案「提交这一步」→「提交」（#325）

> 用户（2026-12-17）：
> 1. 「证明题卡里的所有按钮，能不能自动发送？『反馈』和『继续做题』没有自动发送；『提交这一步』有自动发送。」
> 2. 「『提交这一步』简化成『提交』」

**背景**：main 的 proof / goal 卡里，【提交】【提示】【换题】已经走 composer 的 `setDraft` + `submit`
自动发送，【继续做题】已在 #321 补齐；只有【反馈】点下去仅把 `反馈证明卡 bug（<id>，阶段 N）：`
填进输入框、还要学习者再按一次发送。按钮文案仍是「提交这一步」。

**修法**：
- **所有按钮自动发送**（`client.js` `ProofActions`，统一 `sendProofAction(inputActions, text)` =
  composer `setDraft` + `submit`）：
  - 【反馈】`proof-feedback`：点击直接发送 `反馈证明卡 bug（<id>）：`（proof 卡或 stage 0 不带阶段段；
    goal / closed / skipped 带阶段号，如 `，阶段 5`）；有补充由学习者在聊天里追一句。
    不调引擎、不判分、不推进。（#355 起前缀后自动附 `[最近输入：…；最后一步：…；结果：<status>；diag：N]`，见 §10.11。）
  - 【继续做题】`proof-continue`（closed/skipped 卡）：保持 `sendProofAction(inputActions, '继续做题')`，
    与【提交】【提示】【换题】同一条 composer 路径。
  - 词典 `proofFeedbackHint`：zh `点一下直接发送「反馈证明卡 bug（…）：」给主模型（不判分、不推进证明）；有补充再追一句`；
    en `Click to send a proof-card bug report to the main model right away (no grading, no proof step); add details in a follow-up message`。
    旧文案不再提「填进输入框」。
- **按钮文案「提交这一步」→「提交」**：
  - `client.js` 词典：`proofSubmit` zh `'提交'`、en `'Submit'`；`proofSubmitHint`「把这一步交给内核判卷；
    判不过会回诊断，证明体保持在上一步」；`ProofActions` 的默认回退文案同步。
  - `lib/proof-flow.mjs`：`STATEMENT_ASK` 改为「点【提交】内核判完回目标卡」；各 note（`nextStep` /
    `stepFlow` 空步 / 翻译超时 / `cardFromStep`）同步「点【提交】」；`lib/quiz-proxy.mjs` 证明回合超时
    提示改为「点【提交】重试」。
  - **协议 tag 不变**：客户端仍发 `> <id> · 提交这一步\n<步骤>`；`TAG_RE` / `parseProofAction` /
    `classifyProofFast` 仍认 `提交这一步`（旧消息、文档、测试兼容）；纯文本模式的协议说明仍写
    `> <id> · 提交这一步`。所以旧卡、旧消息与 `test/proof.test.mjs` 的 tag 用例都不变。
- 未改：`proof-rewind` 旧 tag 兼容、`继续做题` 的纯文本命令与 `decideFast` 语义。

**判据**：
- `test/client.smoke.cjs`：proof 卡【提交】按钮文本严格 `提交` 且卡面不含「提交这一步」；点【提示】再点
  【反馈】后 `sent[0] === '> <id> · 提示'`、`sent[1] === '反馈证明卡 bug（<id>）：'`；goal 卡点反馈
  `sent[0] === '反馈证明卡 bug（<id>，阶段 2）：'`；closed 卡带阶段 5；skipped 卡点反馈不带阶段段、
  点【继续做题】发送纯文本 `继续做题`；feedback title 含「直接发送」/「主模型」；zh/en 词典值定死，
  `proofFeedbackHint` 不含「填进输入框」。
- `test/proof.test.mjs` tag 用例（`parseProofAction` 与各 service 流程发 `> <id> · 提交这一步\n…`）不改、全绿。
- 证据：`reports/2026-12-17-proof-buttons-send/`（Before/After 真机截图与读数）。

### 10.7 点击→发送的手感（用户 2026-12-17：「点击按钮到发送，整个过程不是很丝滑」）

**手感问题**（从实现读出）：
1. 按钮走 `sendProofAction = setDraft(协议原文) + submit()`；DSH 的发送机在 Host 回执前把 sent draft 留在可读编辑器（`sending` 阶段冻结），于是点【提交】会看到多行 `> id · 提交这一步\n…` / 反馈前缀在输入框里闪一下、还可能把 2 行输入框撑高再缩回 = 视觉跳一下。
2. 点击后卡片自身没有任何即时反馈：没有按压态、没有「已发送」、按钮也不禁用（等翻译/判卷的几秒里像没点上，可连点）。
3. 输入框只支持点按钮，不支持 Enter 提交；hover/active/focus 过渡很硬。

**改法（client.js）**：
1. `sendProofAction`：`setDraft(text)` → `submit()` → 立刻 `setDraft('')`（用户输入框不闪协议原文）。
   - 依据：`submit()` 在调用时同步快照 `attempt.draftSnapshot` 并执行 `default-sink`；`sending` 阶段的 `draft-changed` 被 `SubmitMachine.followCommand` 忽略；回执成功后的 `commit-draft` 再清一次空稿（无副作用）；失败时草稿不留在框里，但按钮可再点。
2. `ProofActions` 加 `sending` state：`launch(action, fn)` 点击即 `setSending(action)`（按钮 `disabled` + `is-sending` 类 + `aria-busy`），底部 hint 切成 `role="status"` 的「已发送，正在等结果…」（`proofSent`），1.5s 后自动复位；连点/重复点击被挡住。
3. 输入框 `onKeyDown`：`Enter` 提交（`preventDefault`，走同一个 `submit()`）、`Shift+Enter` 换行、`isComposing`（含 `nativeEvent.isComposing`）不触发；placeholder 带「Enter 提交，Shift+Enter 换行」提示。
4. CSS：`.dslc-proof-btn` 加 transition / `:hover:not(:disabled)` / `:active:not(:disabled)` 按压缩放 / `.is-sending` 呼吸动画（`@keyframes dslc-btn-pulse`）/ `.dslc-proof-btn-primary:hover` 淡蓝底；`.dslc-proof-input:focus` 边框 + 光晕；`.dslc-fence` 入场 `@keyframes dslc-fence-in`（0.16s）；`@media (prefers-reduced-motion: reduce)` 关动画/过渡。

**判据**（实测 host 84 / client 74 / proof 23 / preflight 4 全绿）：
- 新增测试 `proof actions: Enter 提交 / Shift+Enter 换行 / 输入法组合中不提交；点击即发（清空输入框）`：`Shift+Enter` 不发送、不 `preventDefault`；`isComposing` 不发送；`Enter` 发送 `> <id> · 提交这一步\napply Set.ext` 且 `preventDefault`；`drafted` 末项为 `''`。
- hint / 反馈 / 继续做题 / 提交点击后 `drafted` 末项为 `''`（清空输入框，不闪原文）；closed 卡 `drafted.includes('继续做题')`。
- CSS 断言新增 `.dslc-proof-btn:active:not(:disabled)`、`.dslc-proof-btn:hover:not(:disabled)`、`.dslc-proof-btn.is-sending{`、`@keyframes dslc-btn-pulse{`、`@keyframes dslc-fence-in{`、`@media (prefers-reduced-motion: reduce)`、`.dslc-proof-input:focus{`；词典新增 `proofSent`。

### 10.8 流式渲染卡片（用户 2026-12-17：「针对大模型的流式输出，设计流式渲染卡片的 UI；现在要整个输入完才有卡片」）

**现状（改前）**：`LearnCardFence` 开头 `if (streaming) return children` ⇒ 只要整条 assistant 消息还在流式输出，
**所有** `learn-card` fence（哪怕 JSON 已经闭合）都退回原始代码块；等整条消息 `streaming=false` 才换成卡片。
快路径虽然一次性生成全文但按 160 字块吐流，也会闪一下源码块；主模型逐 token 流式时更要等到最后。

**设计（`client.js`，只看 fence 自身）**：
1. **完整即渲染**：`fenceCardOf(code)`（`JSON.parse` 全量）成功 ⇒ 立刻渲染真卡（复用现有 7 种卡 renderer）。
   `streaming` 只表示「外层消息还在流」，不再阻止卡片出现：fence 闭合在消息中段 ⇒ 这张卡先出（可交互），
   后续文本继续流；整条消息 settled 后仍是同一张卡（DSH `renderSettled` 重建，同 props）。
2. **残缺 ⇒ 容错预览**：`streaming && fullCard === null` 时 `partialFenceCardOf(code)`：
   - `repairPartialCardJson(raw)`：从第一个 `{` 扫描（字符串/转义/括号栈），停在字符串中补 `"`、去掉尾部悬空
     `:`/`,`、按栈补 `}`/`]`；失败则退到最近 `{`/`[`/`,` 切点重试（最多 160 字符）→ `JSON.parse` 得对象。
   - 只认已知 `kind`（半截 `"quest` 不渲染成未知卡占位）；`hasPartialCardContent` 至少有一个可见字段
     （标题/题面/选项/证明步骤等）才渲染预览；半截 payload 不传 `inputActions` ⇒ **只读**（选项不可点、无【提交】/【给点提示】/【转证明】）。
   - 预览卡用现有 renderer 直接画已到字段（题面按字符长出来；选项/步骤逐个完成出现），外层 `.dslc-fence` 顶上加
     2px `.dslc-stream-bar` 扫光、`data-streaming="1"`、`aria-busy="true"`。
3. **还看不出内容 ⇒ 骨架**：半截 `kind`/空 payload ⇒ `.dslc-stream-skeleton`（`正在生成卡片…` + 3 条 shimmer 行，
   `role="status"`、`aria-live="polite"`）；不再回退源码块 ⇒ 不闪原始 JSON。
4. **settled 且坏 JSON ⇒ 照旧 fail open** 到 `children` 源码块（错误可见、不装懂）；未知卡种仍占位卡。
   错误边界 `FenceBoundary` 仍包住卡片；预览 renderer 崩溃时回落骨架（流式中）或源码（settled）。
5. 流式期间每次 chunk 重渲染同 key 组件（DSH 流式解析器按源偏移给稳定 key），骨架→预览→真卡自然过渡；
   `t` 新增 `streamingCardLabel`（zh `正在生成卡片…` / en `Building card…`）。

**判据**（client 76；host 84 / proof 24 / preflight 4 全绿；docs-lint ✓）：
- `streaming fences render progressive cards/skeleton (not raw code); malformed settled fences fail open`：
  - 残 JSON 题卡（`{"kind":"question","payload":{"stem":"为什么空集的上确界只剩比每个点都小`）⇒ 预览卡已显示该 stem、
    有 `.dslc-stream-bar`、`data-streaming="1"`、`aria-busy="true"`、无选项行/无【给点提示】/无【转证明】、不显示 `RAW CODE`；
  - 半截 kind（`{"kind":"quest`）⇒ 骨架 `.dslc-stream-skeleton` + `正在生成卡片`、不显示源码；
  - 只有 `{"kind":"question","payload":{"stem":"` ⇒ 仍骨架（不渲染空壳卡）；
  - 流式中完整 JSON + `inputActions` ⇒ 真卡 4 选项 + 卡头 `[给点提示][转证明]`、`data-pickable="1"` 可点、无进度条/无 `data-streaming`；
  - 流式 proof 残 JSON ⇒ 标题 `右逆 ⇒ 满射` 与 `theorem surjective_of_rightInverse` 已流出、1 个 `dslc-statement`、
    有进度条、**无** `proof-submit`（半截不给按钮）；
  - settled `not json` ⇒ `RAW CODE`；未知 kind ⇒ 占位卡。
- CSS 断言 `.dslc-stream-bar{`/`@keyframes dslc-stream-sweep{`/`.dslc-stream-skeleton{`/`.dslc-skel-line{`/
  `@keyframes dslc-skel-shimmer{`；`prefers-reduced-motion` 同关；`zh/en.streamingCardLabel` 值。

### 10.9 默认不限时（用户 2026-12-17：「不应该有时限，你说的时限是啥东西」）

**现场**：`下一题` 回「这一步没判上：本地题库引擎没在时限内回话（超时）…」。host 日志：
`[09:09:44] route=card:next model=quiz-auto tools=1 cards=learn learn=1 lastUser="下一题"`
→ `[09:09:55] card fp=259694c5 kind=next chars=24 card=1 qid=I.11.sup-lattice-1 10803ms`。
quiz service 在 10.8s 正常发了 `I.11.sup-lattice-1`，但 `index.js` 快路径外层默认 **8s**
（`DEFAULT_TIMEOUT_MS=8000`，`callProxy` 的 `AbortSignal.timeout(settings.timeoutMs)`）先 abort ⇒
`event=fallback mode=recover` 发恢复文案；服务端随后照常算完写日志。不是引擎坏、不是题没判。

**原时限清单**：外层 `timeoutMs=8000` / `codeTimeoutMs=45000` / `stateTimeoutMs=3000`；
quiz-proxy `upstreamTimeoutMs=120000` / `engineTimeoutMs=30000` / `preflightTimeoutMs=15000` /
`codeGradeTimeoutMs=30000` / `codeComposeTimeoutMs=10000`；proof-flow GRADE 25s / QUERY 10s /
TRANSLATE 30s；code-grade 30s/10s；soko-run 默认 20s。任一步受机器负载/冷启动影响就会误杀。

**改法（默认 0 = 不限时；显式正数仍可限时）**：
- `index.js`：三默认改 `0`，`normalizeConfig` 接受 0；`callProxy` 仅 `timeoutMs>0` 才加
  `AbortSignal.timeout`（0/缺省 `signal: undefined`，用户停止/取消 signal 照旧生效）；`runSokoCommand`
  仅正数布置 timer；`createProofTranslator` 仅正数建 controller/timer（0 不给 `ctx.llm.stream` 传 signal）。
- `quiz-proxy`：`DEFAULT_UPSTREAM_TIMEOUT_MS` / `DEFAULT_ENGINE_TIMEOUT_MS` / `DEFAULT_PREFLIGHT_TIMEOUT_MS`
  改 0、code grade/compose 缺省 0；`runEngineBackend` / `forwardSlow` 仅正数建 timer；
  `runEngine` / `spawnLessonPreflight` timeout 透传 0。保留 3s `/health` 与 1.5s 启动健康探测
  （非阻塞：失败只少一条版本警告，不中断任何回答）。
- `proof-flow`：GRADE/QUERY/TRANSLATE=0；`soko-run`：默认 0、仅正数传 `timeout`；
  `code-grade`：DEFAULT_GRADE/COMPOSE=0。
- 文案：恢复文案不再说「没在时限内回话（超时）」，改「本地题库引擎这次没答上来」；
  `QUIZ_FALLBACK_*` / `CODE_FALLBACK_*` / proof note 同步。

**判据**（host 84 / client 73 / proof 23 / preflight 4；docs-lint ✓）：
- 新 `callProxy: 默认不限时（等慢引擎答完）；显式正数 timeoutMs 仍可限时`：80ms 延迟本地 HTTP
  服务，`timeoutMs:0` 与缺省都收到 `late-ok`；`timeoutMs:20` 仍 reject（TimeoutError/AbortError）。
- `normalizeConfig` 默认 `timeoutMs/codeTimeoutMs/stateTimeoutMs === 0`；显式 `1234` 保留；
  `runSokoCommand timeoutMs:0` 正常返回；显式 `250` 仍 `code:'timeout'`（既有测试）。
- 既有 #284 恢复测试仍绿（模拟引擎错误/空回复 ⇒ 不调用模型、重发引擎当前题、不 advance/history；
  文案仍含 `/没判上/`、`/以引擎为准/`）。
- 真机验证：重启后发「下一题」，日志 `route=card:next` → `card fp=… ms=…` 正常发卡，无
  `event=fallback mode=recover`。

### 10.10 证明卡快思考合集修复（#353）

**现场**：`set-theory/I.11/unit32-pointwise/isSup_pointwise` 停在阶段 19；用户提交 `exact hwc' a`
被旧第 11 步的 `elab-implicit-argument-unsolved`（在闭合时才暴露）挡住，`stepFlow` 把旧行诊断
当成新一步失败原样重试 3 次（112.7s）；同批还有 `apply`/`constructor`+`cases` 闭合判红、
`unfold … at <have>` 误报「没有假设」、304s `fetch failed` 回落模型、翻译器 `cases`/`match`
等式与抢答、card 上只给行号/巨型出路/没有恢复按钮等问题（详见 issue #353）。

**修法（六条线，测试与证据见 issue/PR/report）**：

1. **front `apply`/`constructor` 子目标 `cases` 闭合（P0-1）**：`NodeKind::Apply` 的子目标实参
   记录**创建时**的目标类型；含 `Match` 的证明包成 `let _soko_subgoal : T := proof; _soko_subgoal`
   （`by/apply_arg.rs`）给 `Match` 期望类型；`Expr::Match` 只需源级期望类型；strict 路由③ 第二趟
   的 `args.len() <= k` 守卫改为「前 `k` 个实参是否逐位贴合隐式层」（不抢 `Eq.refl.{2} Type A`
   一类旧写法，但放行 `And.right (hh a) (c a) (证明)`）。修后原始 19 步 + `exact hwc' a` 由
   `decl.checked` 闭合（阶段 19 直接解开，不必 rewind）。
2. **front `unfold … at` 支持 `have` 假设（P0-3）**：`find_binder` 认 `NodeKind::Have` 的 `ty`
   并写回；`intro`/`have` 同一份上下文。`reference/tactics/unfold.md` 增 `have` 例。
3. **`stepFlow` 旧步诊断短路 + 预算/保意图（P0-2 / P1-2）**：`proofLineMap` 把诊断行号映射到
   1-based 步骤；所有可归属诊断都在旧 body ⇒ `status:'stale'` 短路卡（`stale:{step,line,code,
   message}`、`rewind=step-1`、映射诊断带 `step`/`hint`、无 draft、不改 state、不重试）。
   显式 tactic（无 CJK、首 token 是 tactic 关键字/`·`）走字面通道、0 次翻译；真实内核错误
   ⇒ rejected 且**不换策略**；解析级失败才回落翻译器。`MAX_REPAIRS=2` + 90s 预算
   （`SOKO_PROOF_REPAIR_BUDGET_MS`）；同 candidate/同一步不重试；`proof-repair` 只在还会再试
   时打；空翻译内层 2 次后允许外层 nudge 1 次；多子句只做一步时 note 补「其余请下一步继续」。
4. **翻译 prompt / precheck（P1-1）**：等式重写只走 `@Eq.subst`/`rel_subst_right`；`rfl` 只作
   tactic 行；`unfold … at` 对 `intro`/`have` 都可用；`@` 只用于常量；明确 tactic 保原意；
   不抢答（≥5 条顶层 tactic 且没要求「证完/收尾/做完」⇒ `over-answer`）。`precheckStep` 新增
   `eq-cases` / `cases-non-hyp` / `rfl-term` / `at-local` / `over-answer`；`↔` 的 `cases` 合法
   （Iff 是 def），`match` 仍拒；`Or.elim` + 两个 `·` 分支算 1 条（整段补全的已知盲区，靠
   prompt 规则 4d 拦）。
5. **Host 传输/错误卡/决策日志（P0-4 / P2）**：`callProxy` 从 `fetch` 改 `node:http`/`node:https`
   （`PROXY_TRANSPORT_TIMEOUTS = {headersTimeout:0, bodyTimeout:0}`；无 undici 300s 默认；
   显式正 `timeoutMs` 才 destroy+`TimeoutError`；用户停止 signal 仍 abort）。证明回合的传输失败
   /空回复/服务没起来/`quiz_meta` 报错 ⇒ Host 流 `status:'error'` 的 goal 错误卡
   （`proof-transport-error`、`durationMs`、`attempts`、`retryable`、note 含可重试提示），
   **绝不 `next()` 交模型**；decisions 记 `fallback mode:'card'` + `text/durationMs/attempts`。
   回复的 `meta` 经 quiz-proxy 顶层 `quiz_meta` 透传，`fast` 行记 `proof:{outcome,stage,attempts,…}`。
   `/sokonanoda-client-report` 增可选的 `proof/status/cardstage/diags/stale` 字段（只元数据）。
6. **卡片反馈（P1-3 / P2）**：`goal` 卡支持 `stale`（`旧步骤已失效`）/`error`（`引擎没答上`）
   状态 chip；诊断带 `step` 时显示「第 K 步 · 第 L 行」（`data-diag-code/step/line/stale`；
   主诊断缺 step/line 时回退到 `stale.step/line`）；message 含 `\n出路` 或 >260 字 ⇒ 首段
   短显示、其余折进原生 `<details class="dslc-diag-details" data-diag-folded="1">`（摘要
   `查看详情 / 出路`）；>120 字的长内核 hint 折进同一 details；error 卡附 `耗时 N ms`/`已尝试
   N 次` 元数据。stale 卡出主按钮「回到第 N 步」（`data-action="proof-rewind-stale"`、
   `data-rewind`、`data-sb-proof-rewind`，发 `> <id> · 回到第 N 步`，N=0 文案「回到最初」/
   `回到第 0 步`），`提交` 降为次要且输入框保持空（stale 无 draft）。`LearnCardFence` 每次不同
   proof/goal 卡渲染上报 URL `/sokonanoda-client-report?stage=proof-card&kind=goal&problem=
   <enc>&status=<st>&cardstage=<n>&diags=<n>&stale=<0|1>`（去重键 `kind|problem|status|
   stage|diags|stale`；不传 note/诊断/题面正文）；点击回退上报
   `stage=proof-rewind&from=stale&to=<n>`（Host 路由按既有 schema 只持久化 `stage/key/kind/ua`）。
   **正常卡仍无撤销/回退按钮**；旧 tag 兼容。

**判据**：front `cargo test -p sokonanoda-front --lib` 1217/0/1（含新
`tests/proof_apply_cases.rs` 8 条）；`repros/` 六件：apply/constructor/close/unfold-at-have/
param/exact 均 `decl.checked`（`repro-open` 仍 `exercise.open`）、`L03-eq-type-level` 全 checked；
`node dsh/plugins/sokonanoda-dsh/test/run.mjs` = host 92 / client 82 / proof 45 / preflight 4 全绿。
Before/After 真机证据与读数见 `reports/2026-12-24-proof-fastpath-fix/`（主对照：同 19 步
body + `exact hwc' a`，Before 旧卡 rejected + 3 次翻译，After 闭合卡 + 0 次翻译；stale 对照：
合成 stale body，Before 旧 rejected 卡，After stale 卡 + `回到第 10 步` + 折叠出路）。

### 10.11 证明卡收尾回归修复（#355）

**现场**（2026-12-25，`isSup_pointwise` 阶段 20）：用户在证明在飞且待答选择题
`I.11.pointwise-4` 未作答时发「继续做题」⇒ 系统把该题记 `skipped`、清 `issued_qid`，又重发
stage 19 证明卡（原题丢掉）；提交 `exact hwc’ a`（iPhone 弯引号 U+2019）被内核报
`unknown identifier hwc’`；提交裸 `exact` 被报 `elab-tactic-failed … 洞不在可填写的位置`；
自然语言「证明已经在条件里了」被翻译成 `exact hwc' a` 闭合，但闭合卡只写通用 note，
翻译器 note 被丢弃、最后一步埋在 20 行列表底部；闭合卡点【反馈】只发空前缀。

**修法（四条线）**：

1. **证明在飞时「继续做题」不跳过待答选择题（P1-A，`lib/quiz-proxy.mjs`）**：
   `engineNext` 增可选 `noProof`（传 `--no-proof`）；`cardNextQuestion` 把它透传到所有
   `engineNext` 调用（含预检/卡跳过重试）；`cardNextFlow` 第一分支（当前 `issued_qid`
   未答且非「换一题」）改走 `{advance:false, noLesson:true, noProof:true}` ⇒ 引擎跳过 a2
   恢复证明、在 b 恢复 `issued_qid` 题，`issued_qid`/`skipped`/`issued_proof`/`proof_body`
   全部原样。第二分支 `advance` 改为 `fs.existsSync(stateFile) && !proofInFlight &&
   (force || currentQid==='' || currentAnswered)`：证明在飞不推进；未答当前题只有显式
   「换一题/再来一题」才推进；证明闭合后保留的待答问题照常返回。
2. **iPhone 弯引号 + 裸 tactic 可读诊断（P1-B，`lib/proof-flow.mjs`）**：
   `normalizeProofInput` 只把 `‘’`→`'`、`“”`→`"`（指令与翻译器 `step` 都归一化；记
   `proof-normalize … curly=N` / `source=translator` 日志）；`exact hwc’ a` 归一化后走进
   字面通道并闭合。`precheckStep` 新增 `tactic-missing-arg`：整行只有 `exact`/`apply`/`cases`
   （可带 `·`/行尾注释）时给可读诊断与示例（`` `exact` 后面需要一个项；例如 `exact hwc' a` ``），
   不再落到内核的「洞不在可填写的位置」；预检行号在 `stepFlow` 映射成文件行号。
3. **自然语言闭合透明化（P1-C，`lib/proof-flow.mjs` + `client.js`）**：
   翻译收尾闭合（`literal === false`）的 note 改为 `证明闭合！已按你的话「<instruction>」追加：
   <lastStep>（由你的话翻译而来）。<translator note> 点【继续做题】回选择题，或【换题】再来一道
   证明题。`（`closedTranslatedNote`；指令 ~60 字、步 ~160 字、translator note ~120 字封顶，
   换行压平、缺句末标点自动补「。」；translator note 为空不留空句）；字面 tactic 闭合保持原固定 note。
   `goalCardPayload` 增可选 `lastInput`（accepted closed/open、rejected、note、stale 都带最近一次
   输入；stale 仍不带 `draft`）。闭合卡最后一条 tactic 行加 `data-tactic-latest="1"` 与
   `.dslc-tactic-row-latest` 高亮（20 行列表里不再埋底）。
4. **反馈一键发送带最小现场摘要（P2-D，`client.js`）**：仍走 #325 的 composer 自动发送，
   前缀后附 `[最近输入：…；最后一步：…；结果：<status>；diag：N]`（`proofFeedbackSummary`；
   最近输入取当前输入框草稿 `>` `payload.lastInput` `>` `payload.draft`，截 ~60/80 字、压成单行、
   去 `[]|`；不含题面、目标、提示、诊断正文）。`feedback` 的提示文案同步说明会带现场摘要。

**判据**：

- `test/proof-next.test.mjs`（新）：真服务+真引擎——证明在飞+未答 `I.11.pointwise-4` 发
  「继续做题」⇒ 回该题题卡，`issued_qid` 仍为该题、不在 `skipped`/`history`、`issued_proof` 与
  19 步 `proof_body` 不变；闭合后再发仍回该题；无待答题时恢复 stage 19 证明卡；「换一题」仍推进。
- `test/proof.test.mjs`：`normalizeProofInput` 四引号映射；裸 `exact`/`apply`/`cases` 预检诊断
  （有示例、不带旧内核报错）；弯引号指令归一化后 0 翻译闭合（`lit=1` + `proof-normalize`）；
  翻译器弯引号 step 归一化；自然语言收尾闭合卡 note 含最后一步 + translator note + 来源说明；
  note 有界且空 translator note 不留空句；开放接受卡带 `lastInput`；字面闭合保持原 note。
- `test/client.smoke.cjs`：反馈摘要（proof/goal/closed/skipped、`lastInput`、rejected 草稿+diag、
  不含题面/诊断正文）；闭合卡仅最后一条 `data-tactic-latest="1"`；开放卡无最新行高亮；
  `proofFeedbackHint` 中英同步。
- `test/preflight.test.mjs`：4/4。
- `node test/run.mjs`（fresh kernel）：host 92 / client 84 / proof 54 / proof-next 4 / preflight 4 全绿。
- 复现与真机 Before/After 证据：`reports/2026-12-25-proof-closing-fix/`（4 组对照：继续做题、
  弯引号、裸 `exact`、自然语言闭合+反馈摘要）。引擎侧复现：`next --advance --no-lesson` 在 stage 19
  会跳题并 resume-proof，`next --no-lesson --no-proof` 保留 `issued_proof` 并恢复 `issued_qid`。

### 10.12 证明卡「聪明一档」：A 状态感知意图路由 + C 目标导向助教 + B 自然语言步骤可靠性（#357）

> 设计先行 + 完整契约/as-built 见插件 docs 子目录的 **`proof-smart.md`**（原计划另立独立 design 文档；
> 因 docs-lint 设计类字节余量仅 23 B 且新设计文档需登记预算/过期表，改落插件 docs）。前置 #353（§10.10）/
> #355（§10.11）不重做；`crates/**` 未动；实现顺序 A → C → B（C 的 advisor 被 B 复用）。

**A — 状态感知意图路由（`lib/proof-intent.mjs`，Host 与 service 共用一份 facts + 白名单）**：

- `factsOfState(state)` 抽 `proofLive/proofStage/lastClosed/pendingQid/pendingQidAnswered/lastCardWasProof/
  proofPendingSuggestion/proofLastReject`；`classifyIntent(text, facts)` 只认封闭短口令，其余 `chat`；
  显式 `> <id> · …` tag 仍由 `parseProofAction` 先判（tag 是协议，不猜）。
- `index.js::decideFast` 与 `quiz-proxy.mjs::classifyFast(model, text, facts)` 同句同 facts 同路由
  （`test/proof-intent.test.mjs` 对拍）；Host 决定拦不拦、service 权威映射 `fast`。
- 行为表（4 状态 × 命令，全表见 `proof-smart.md` §1）：`继续做题` = 待答题优先→在飞证明→下一题；
  `下一题` 在飞无待答时**出选择题并保留证明**（`--no-proof`）；`换一题` 跳过待答题且保留证明；
  `退出证明/先做选择题` 同下一题；`回到证明` 恢复 goal / 已闭转 closed 卡；`换题`（纯文本）按
  `last_card` 决定 proof-swap 或 force-next-choice；`提示` 短口令在飞走 `proof-hint`（开放式 explain
  仍交主模型，`#315` 收窄）；`下一步/检查/为什么错` 只读 consult；`撤销/回到第 N 步` live→rewind、
  closed→reopen；`重来/重做这题` 带 confirm 卡；`确认/用这个` 有匹配 pending 建议则字面步提交（0 翻译），
  否则再 consult；其余交模型。
- 引擎新字段 `last_card`（`next`/`proof-next`/`mark-proof`/`proof-rewind`/`proof-reopen`/`code-next` 写）
  支撑纯文本 `换题` 的「最近卡是不是证明卡」；`换题` 修复旧 latent bug：以前 `proof-next --id` 会把同一道
  证明重开；现在 live 先 `mark-proof --skipped` 再发下一道未做未跳过证明题，已闭证明**不被改成 skipped**。
- **新 tag**：`> <id> · 下一步` / `检查` / `为什么错` / `撤销闭合` / `回到证明`；旧 tag/旧卡兼容。
  `decisions.jsonl` 的 fast 行新增顶层 `intent` + `proof: quiz_meta`（含 `intent/source/action/candidates/
  suggestion/closePolicy/closeOrigin...`）。

**C — 目标导向助教层（`lib/proof-advisor.mjs` + `proof-flow.mjs` + `engine.py` + `client.js`）**：

- 候选生成只看当前 goal + binders（不读 `solution`）：Π/∀ 假设应用（`exact hwc' a` / `apply hwc' a`）、
  直接假设、合取投影（仅当某半就是目标；`∃ … ∧ …` 不误拆）、目标 `intro`/`constructor`/`rfl`、
  箭头结论 `apply h`；按指令点名 > closing > 家族排序，≤24 条。
- 真内核**一次批量**验证（同一模板 + 唯一 `theorem _soko_cand_<i>`；`decl.checked`→闭合、块内零诊断→有效未闭、
  诊断→丢弃；批量失败/块外诊断→`[]`）；`proof-flow` 内 LRU（proof+body+goals，60s/24 条）避免重复编译；
  日志 `proof-advisor … ms=… cache=0|1`。
- `下一步`→consult next（`exact hwc' a` + why + 剩余目标数）；`检查/证完了吗？`→只读 check（`还差 N 个目标`，
  不写盘）；`为什么错`→读 `proof_last_reject` 由 `summarizeReject` 人话解释 + 短诊断（≤3）+ 建议；
  已闭时 `检查/回到证明` 返回只读 closed 卡（带【撤销闭合】）。`提示` 保留课程 hints 在前，advisor 一步
  折叠在 `details[data-hint-suggestion="1"]`（默认收起，0 写盘）；卡片【用这一步】/【确认闭合】发
  `> id · 提交这一步\n<step>`（字面通道，0 翻译）。consult/reject 只可能写 ephemeral `proof_pending_suggestion`
  （供输入「确认」用），不改 body/history/done。
- 引擎：`mark-proof --solved` 清 body 前记 `last_proof_close:{proofId,body,stage,at}`（skipped 不写不覆盖）；
  新命令 `proof-reopen`（默认 `last.stage-1`，clamp `0..min(stage,len(body))`，删 `proof_done`/`proof_skipped`/
  最近一条 solved `mark-proof` history，恢复 body/stage/issued_proof，**保留 `issued_qid`/`issued_at`**，
  清 `last_proof_close`；无记录 `{ok:false,error:'没有可撤销的闭合记录'}` rc 1）、`proof-record-reject`、
  `proof-pending`（全部有界截断、不写 history/进度/body；save/rewind/reopen/mark-proof 清两条；
  proof-next/next 仅在 proof/stage 不匹配时清）；`cmd_state` 暴露新字段；`learn/server.py`+`worker.py`
  后端桥同步三命令（`--stage` 严格整数）。
- 客户端：闭合卡【撤销闭合】`data-action="proof-reopen"` + `data-reopen="19"`（按服务端 `reopen`/`canReopen`
  门控，旧卡不显示；按钮序 `继续做题 → 撤销闭合 → 换题 → 反馈`）；`confirm` 卡（`status:'confirm'`，
  无输入/提交/提示，`data-action="proof-confirm"` + `data-confirm-tag`）；consult 卡 chip 按 `consult.kind`
  显示 `下一步建议/检查结果/为什么错`（提示卡 `课程提示`）、`data-consult-kind`、`[data-consult-last-reject]`；
  `[data-close-origin="claim|imperative|confirm"]`；`[data-suggestion*]`/`data-hint-suggestion`；
  `hasPartialCardContent` 认新字段；zh/en keys 对齐。
- `重来/重做这题`：live 且 `body.length>2` → confirm（`回到第 0 步`）；`body<=2` 直接 rewind 0；
  已闭 → confirm（`回到第 0 步` / `撤销闭合`），确认后 reopen 到 0（`issued_qid` 保留）。

**B — 自然语言步骤可靠性（`lib/proof-instruction.mjs` + `proof-flow.mjs::stepFlow`）**：

- `analyzeInstruction`：`question`（问号/吗/呢/为什么/怎么/… 且非「帮我/请/能帮…」请求句）> `completionClaim`
  （证明已经在条件里了/已经证完/这就证完了/剩下的就是/还差最后一步/显然成立…）> `imperativeComplete`
  （收尾/证完/闭合/做完/完成/搞定/结束/「用…来」/「按…来」/裸提交）> `comment`（无动作线索，如「这个假设很强」
  「等一下」）> `single-step`。
- close policy：问句→只读 consult，**不翻译、不写盘**（旧路径会把「证完了吗？」翻成 `exact hwc' a` 误闭合）；
  评论→note 不翻译不写盘；完成声明→advisor 有闭合候选则 **0 翻译直接闭合**（`closeOrigin:'claim'`，note
  含假设依据 + 追加步 + 【撤销闭合】；无候选→不写盘 + 说明 + 可选建议）；明确收尾→候选点名匹配或唯一闭合
  候选则 0 翻译闭合（`closeOrigin:'imperative'`），多候选未点名交翻译器；单步→grounded 翻译器。
- 翻译器 prompt 增「已由内核验证的候选（含闭合/留子目标 + why）」「指令类型（close policy）」与规则 4f/4g/4h；
  返回 `{step,note,plan?,evidence?}`（旧 `{step,note}` 兼容；`plan` 记 `proof-plan` 日志）。
- 拒绝路径：写 `proof_last_reject` → `coachSuggestion` 重新批量验证候选（过滤刚被拒的同一步与已在 body 的步）
  → 卡片 `suggestion` + 写 pending + note 追加「也可以点【确认闭合/用这一步】试下面这条已通过内核验证的写法」；
  显式 tactic 仍不自动改写；stale 卡仍优先。接受→`proof-save` 自动清 reject/pending。
- 归一化：`normalizeProofTactic` 在 #355 弯引号基础上映射固定全角 ASCII 标点（`（），：；＝　【】｛｝`）+
  去零宽字符、不动数学符号；**只**用于字面 tactic 与翻译器 step，自然语言原句保留给 note/分析/prompt。
- 字面通道「确认」：`stepFlow({advisor:true})` 字面步 0 翻译；闭合 note「已用已验证的一步收尾：`step`
  （0 次翻译）…」，`intent:'confirm'`、`source:'advisor'`、`closeOrigin:'confirm'`。

**判据**（fresh kernel：`SOKONANODA_BIN=...`）：

- 新增 `test/proof-intent.test.mjs`（≥30 条纯函数 + Host/service 对拍）、`test/proof-smart.test.mjs` +
  `test/fixtures/proof-smart/cases.json`（真内核+假翻译器 eval 语料 22 条 + 1 条正则回归，含完成声明/问题不写/裸 exact
  建议/为什么错/确认/换题/撤销闭合/partial note/over-answer/grounded translator）；`test/proof-next.test.mjs`
  扩展 A/C 真服务回归；`test/client.smoke.cjs` 新增 suggestion/折叠 hint/撤销闭合/确认卡/consult 渲染；
  `test/proof.test.mjs` 54 条（#315 收窄、`quiz_meta` 新字段、完成声明改走 proof-smart）；
  `test/host.test.mjs` 92 条（#315 收窄：短提示走 proof-hint、`给点思路` 仍交主模型）。
- `python3 courses/set-theory/knowledge/engine.py selftest`：原 83 → **112 PASS**（+29：close 记录 / reopen
  默认+clamp+history 只回滚最近一条 / 再闭只记一次 / stage 0 / skipped 语义 / pending qid 保留 /
  reject+pending 有界清理 / 旧 state 兼容 / last_card / cmd_state）；`learn/test_server.py` +2（37 条）、
  `learn/test_learn.py` 9 条。
- 真机 Before/After 证据：`reports/2026-12-25-proof-smart/`（Before `62d41d99` vs After 本实现；9 组：
  A 继续做题/下一题/换一题/提示/回到证明，C 下一步→用这一步→撤销闭合，B 完成声明/问题不写/裸 exact 建议；
  同 kernel 0.100.0、1440×1000 zh-CN 浅色、真实 DSH Web + Chrome CDP + mock translator；断言 Before 27/27、
  After 36/36、`compare-*` 11/11 全 ✓，`failures=[]`）。
- 已知边界：advisor v1 不做 `∃/∨/unfold/have` 候选；建议最多 1 条；`重来`/`重做这题` 带确认卡，
  `撤销一步`/`撤销闭合` 单步直达；`proof_last_reject`/`proof_pending_suggestion` 是 ephemeral 元数据
  （写入 state 但不改进度）；独立 design 文档落为插件 `proof-smart.md`（预算原因）。

### 10.13 转证明现场脚本化 `proof-from-choice`（#361；方向修正 17:56 / 追加现场 18:06）

用户 2026-12-26 17:49 现场：引用 `> I.11.symdiff-4` 后手打「转证明」落主模型；按钮路径在
unit46 对称差没有 proof-bank 对手时 fallback 跨章发 I.1 `singleton_ne_empty` /
`singleton_eq_singleton_iff`；23:56 用户方向修正：「转证明还是做成脚本吧，现场转证明，现场总
能看到选择题题目题干的吧」（**取代**初版「`--from` 题库对应 + 同章替代」）；18:06 追加现场：
答对 `I.11.symdiff-sdiff-1`（unit46 最后一题）后自动穿插又发 I.1 证明
（`interleave-proof` → `singleton_ne_empty`），同一 fallback 坑；用户点进替代卡输入
「题目不是这个吗？A △ univ 与下面哪个集合相等？」还被当成一步证明（`open/diag 0`）。

**修法**（契约见 §8）：

- **路由**（`lib/quiz-proxy.mjs::classifyFast`）：`parseQuestionTag` 命中后 `rest` 整句匹配
  `TO_PROOF_NL_RE`（`转证明`/`转证明题`/`转证明一下`/`转成证明`/`转成证明题`/`转个证明题`/
  `把这道题转成证明`/`帮我转证明` 等）⇒ `{type:'proof-switch', fromQid: tag.qid}`；按钮
  `> qid · 转证明题` 与手打同一分支；`fromQid` 取消息题号；长句/问句/无题号裸 `转证明` 仍交模型。
- **现场派生**（`engine.py::derive_proof_from_choice` / CLI `proof-from-choice --qid`）：
  拆 `question.source` → 单元行定理（`I.11.symdiff-4` `unit46:130` → `symmDiff_univ`；
  `I.11.symdiff-3` `:104` → `symmDiff_self`）或同 `-- ─────` 块定理
  （`I.11.symdiff-sdiff-1`：`unit46:40` def → `unit28:59` 块 → `sdiff_eq_inter_compl`）；
  题干+正确选项 token 对照校验（`verification` 可打印）；无 source 定理的方程题用题干表达式 +
  正确选项合成兜底；不命中 ⇒ `no-proof`（`unknown-question` / `statement-mismatch` /
  `no-theorem` / `no-equation`）。**不再**调用旧 `--from` 题库对应/同章替代/最简单池。
- **独立模板 / 派生题**：`imports` + 目标前本单元定义与非练习辅助引理 + 目标 `:= by sorry`
  （不夹带前面练习定理）；`id:from-choice/<qid>/<定理名>`；挂 `state.derived_proofs`（有界 16）
  → `proof-next --id` / `proof-save` / `proof-rewind` / `proof-hint`（首条「现场转出」+ 课程
  hints）/ `mark-proof` / `proof-reopen` 都认；不改 `proof-exercises.json` / 选型 / 全局计数；
  public 不带 solution/hints。`--from` 成功 ⇒ `proof_body=[]` / 在飞同题 resume / 在飞别题替换
  `replaced`；`issued_qid`/`issued_code` 始终不动。
- **回话**（`lib/proof-flow.mjs`）：派生成功 ⇒ 证明卡/过程卡前 3 行（原选择题 qid+题干、正确
  选项+读法、现场转出的定理+读法+形式陈述）；`no-proof` ⇒ 纯文本说明、不发卡、不改状态；
  `no-*` 的 `last_card` 保留原值。
- **自动穿插**（`proof_due_step`）：当前章（优先锚点题同单元）ready 候选 → 否则用最近/当前
  选择题现场派生（`I.11.symdiff-sdiff-1` → `sdiff_eq_inter_compl`）→ 否则 `None` 跳过穿插
  （继续选择题）；不再跨章落最简单池/发 I.1；派生卡同样带原题说明（`cardReplyFromNext` 并入
  `proofReply.text`）。显式「证明题」/换题保持候选池→派生→最简未做池兜底（行为不回归）。
- **证明卡 meta 输入**（`proof-instruction.mjs` + `proof-flow.mjs` + `client.js`）：`META_QUESTION_RE`
  识别「题目不是这个吗？…」「这题是…」「发错了」等（`metaQuestion:true`）；`stepFlow` 在任何
  tactic/翻译器/advisor 之前转 `consultReply(kind:'meta')` 只读说明：原选择题 qid+题干+正确
  选项+当前证明定理（`symmDiff_univ` 形式陈述）+「没有改证明体…没有判分、没有调用翻译器」；
  client `consultChip` 给 `meta` 映射 `proofConsultMeta`「只读说明」（不再用 note 兜底
  「这一步没落成 tactic」）；
  不写盘、0 翻译、0 advisor 候选、不 proof-try、`proof_last_reject` 不动；一般问句（为什么/
  怎么/证完了吗）保留原 consult 解释并前置同一段原题对照。

**判据**（详见 §8.5）：`engine.py selftest` **126 PASS**；`test/proof.test.mjs` 58、
`host` 93、`client smoke` 94、`proof-next` 11、`proof-intent` 11、`proof-smart` 23、
`answer-qid` 10、`preflight` 4 全绿；`learn/test_server.py::ProofTrackTest` 10/10；真机
Before/After 见 `reports/2026-12-26-proof-natural/`（Before `1915a470`；After 实现提交；
场景：a-button / b-typed / c-no-proof / d-meta-step / e-interleave；同 kernel 0.100.0、
1440×1000 zh-CN 浅色、真实 DSH Web + Chrome CDP + mock LLM；断言与计数见该报告 README）。

**已知边界**：`unit46` 的 `symmDiff_*` 仍按 `scripts/build-proof-exercises.py` 选型不进
`proof-exercises.json`（本轮不改题库生成/选型；转证明改走现场脚本后已不需要它入库）；
显式「证明题」/换题在锚点派生不出时仍可落最简未做池（保持旧行为；自动穿插不会）；
测试/教学用的 `proof-exercises.json` 与 `scripts/build-proof-exercises.py --check` 不变。

### 10.14 证明卡动作带 state/stage（#364；旧卡回到那张卡的状态继续 + 可恢复后续分支）

> **用户 2026-12-28 11:45:48 点【反馈证明卡 bug】**：`反馈证明卡 bug（from-choice/I.11.symdiff-4/symmDiff_univ，阶段 7）：[最近输入：bug了，我在前几张卡片输入的回复，预期预期回到那张卡片的状态重新继续。 现在证明题卡片无法知道我是在哪个state发…；最后一步：apply Or.elim h'；结果：open；diag：0]`
> — issue #364：在「前几张卡片」（旧卡）里输入/点按钮的回复，应**回到那张卡的状态**重新继续；当时所有动作标签只带题目锚点 `> <id> · 提交这一步`，服务端一律按当前最新 `proof_body` 处理（旧卡提交落到 stage 8），卡片也没有「旧卡/当前第 C 步」提示。

**现场**：`isSup_pointwise` 已到 stage 7，用户回到旧 stage-4 卡输入 → 标签无 state 锚点 ⇒ 按 stage 7 追加一步（旧卡基准丢失）。同形问题覆盖所有动作（提交/撤销一步/提示/换题/重来/确认闭合/撤销闭合/回到证明/反馈）；反馈摘要只有展示用 `阶段 N`，发送 tag 不带。**期望**（issue 验收）：旧卡提交 = 以 S 为基准（保留/回退被跳过的 S+1…C 并 note 说明）；旧卡只读动作以 S 为基准；未来卡（S > C）不静默跳转、可恢复；旧标签（无 state）仍按当前 stage 并提示；无效指纹不写盘；卡片显示旧卡徽标；审计记 `cardStage/stateToken/currentStage/rewoundFrom`。

**修法（指纹 → 解析 → 各动作按基准 → 可恢复后续分支 → 徽标/审计）**：

1. **状态指纹**（`lib/proof-state.mjs` + `client.js` 各一份、向量钉死）：卡状态 = `(proofId, stage, tactics)`（`tactics` = 卡面 `payload.tactics`，即已接受证明体；`proofId = payload.problem || payload.id`）。`proofStateHash = FNV-1a 32-bit` over `JSON.stringify([String(proofId), st, arr])` 的 UTF-16 code units（`st = Number.isInteger(stage) && stage >= 0 ? stage : 0`，`arr = (Array.isArray(tactics) ? tactics : []).map(String)`），8 位小写 hex；token = `s=<stage>#<hash>`。向量：`not_forall_imp_exists` stage 0 `[]` → `s=0#ac0701ed`；`mem_of_subset` stage 2 `['apply Set.ext','intro x']` → `s=2#220b1831`；`isSup_pointwise` stage 4 前 4 步 → `s=4#3b438605`。`client.js::proofStateHash` 与 `lib/proof-state.mjs::proofStateHash` 逐字节一致（`test/proof-state.test.mjs` + `client.smoke.cjs` 双向量）。
2. **tag 格式**：动作词后一个空格 + `@<token>` 放**首行**（提交正文仍在下一行起）：`> <anchor> · 提示 @s=4#a1b2c3d4`；`> <anchor> · 提交这一步 @s=4#3b438605\n<正文>`。**所有**卡片动作按钮都带：提交/提示/换题/反馈前缀、`撤销一步`/`回到第 N 步`（token 的 stage = **卡片自己的 stage**，不是目标 N；`回到第 N 步` 解析出 `stage`=target + `cardStage`=卡片 stage）、`撤销闭合`、`回到证明`、`下一步`/`检查`/`为什么错`、`恢复后续`（新动词）、confirm 卡（`回到第 0 步`/`撤销闭合`）、stale 卡的回退按钮（`回到第 N 步`）、建议块（`用这一步`/`确认闭合` → `提交这一步 @s=<卡片 stage>#<hash>\n<step>`）。`继续做题` 仍是纯文本、不带 token。`TAG_RE` 的 `@…` 段可选：旧标签/手打无后缀仍解析（legacy）；`@` 前必须有空格、hash 必须 `[0-9a-f]{8}`，否则不算动作 tag（交模型）。
3. **反馈带 state**：`反馈证明卡 bug（<anchor>，阶段 N，@s=N#hash）：[...]`；stage 0 不写「阶段 0」只带 token：`反馈证明卡 bug（<anchor>，@s=0#ac0701ed）：[...]`。`最近输入` 片段上限 **60 → 200** 字符（`最后一步` 仍 80）；前缀后仍接最小现场摘要（§10.11）。反馈仍是**主模型消息**（不是快路径动作、不判分、不推进）；`@s=` 只是让主模型/教师知道用户来自哪张卡。
4. **解析**（`resolveCardState(rawState, {proofId, stage, hash})`）：state 类型由引擎 state 派生（无第二套状态机）—— live（`issued_proof` 非空且未 `proof_done`；body=`proof_body`）/ closed（`last_proof_close`）/ skipped（`proof_skipped`）。token 命中：
   - `current`：live 同题 `S === len(body)` 且 hash 匹配整段；或 closed 同题同 stage/hash；或 skipped 同题 stage 0/hash(`[]`)。
   - `old`：live 同题 `S < C` 且 hash 匹配前缀 `body[:S]`（旧卡；`base = {kind:'live', stage:S, body:body[:S]}`）。
   - `future`：live 同题 `S > C` 且匹配已保存 `proof_future`（同题、`future.stage === S`、hash 匹配 `future.body`）。
   - `stale`：hash 不匹配 ⇒ `reason` = `rewritten`（S ≤ C 但前缀已改写）/ `future-unsaved`（S > C 且没有对应保留分支）/ `closed` / `skipped` / `other-proof` / `none`；**不写盘**，回当前卡 + 说明（`staleCardReply`；提交类保留 `draft`/`lastInput` 原文）。
   - **legacy（无 token）**：按当前状态处理（同题 live ⇒ 当前；closed ⇒ 闭合；skipped ⇒ 跳过；锚点不是当前题/已结束 ⇒ stale 说明，不切题）；非 intent 命令的 legacy 回复带 `stateNotice`（见 7）并在 `quiz_meta` 记 `cardState:'legacy'` + `currentStage`（无 `cardStage/stateToken/rewoundFrom`）。**legacy `回到证明` 的例外**：`> <旧题> · 回到证明` 在当前在飞**另一道**证明时，`resumeFlow` 只读回**当前在飞那道**的卡（note 前缀 `这张卡属于另一道证明（\`<old>\`）；已回到当前证明（第 C 步）。`）；当前无在飞、已闭合另一道证明 ⇒ 回当前闭合卡（note 前缀 `这张卡属于另一道证明（\`<old>\`）；当前已闭合另一道证明（\`<other>\`，第 C 步）。`）；两者都不切题、不写盘，不再回「现在没有进行中的证明题」。
   - 只信 hash 不信 stage：`stage` 单独不构成可信基准（前缀内容被改写即 `rewritten`）。
   - **纯文本 intent 短口令**（`撤销一步`/`回到证明`/`提示` 等，没有卡片 tag、没有 `@s=`）不参与旧卡 rebase：按当前 state 处理、`cardState='command'`；要对旧卡操作请点旧卡按钮（或手打带 `@s=` 的 tag）。
5. **旧卡（old，S < C）按 S 基准**：
   - **提交**：先 `proof-rewind --proof <id> --stage S --keep-future`（把被跳过的当前分支 C 存进 `proof_future`），再以 S 为 base 走正常 `stepFlow`（接受 ⇒ S+1；被拒 ⇒ rejected 卡，base 仍 S，state 已回退到 S 且 future 保留 C）。note 前缀：`已回到第 S 步（旧卡）继续；原第 S+1–C 步（共 C−S 步）已保留为可恢复的后续分支（第 C 步）。`；若该步直接闭合（或把后续清掉）⇒ `…原第 S+1–C 步（共 C−S 步）已回退（未保留）。`；`meta.rewoundFrom = C`。**`preserved` 在 `stepFlow` 之后按实际 `proof_future` 重算**：`C=S+1` 且提交的正是与旧分支相同的一步 ⇒ 新 body 与旧分支逐字相同，引擎按 sameBody 清掉 `proof_future` ⇒ note 记 `已回退（未保留）`、`payload.future` 不出现、`proof_future=null`；`C=S+1` 但步骤不同 ⇒ 旧分支作为「同 stage 不同内容」的保留分支留下（note `已保留…（第 5 步）`、`future {stage:5, baseStage:4}`、可恢复互换）。`proof_body[:S]` 不变、第 S+1 步 = 新步；无 `proof_last_reject` 残留；history/`proof_done` 不动。
   - **撤销一步 / 回到第 N 步**：`rewindFlow` 走 `oldRewindFlow`：target = `撤销一步` 时 `max(0, S−1)`、`回到第 N 步` 时 `clamp(N, 0, S)`（**按卡片基准**算，不是从 C 撤）；`proof-rewind --stage target --keep-future` 把 C 分支保留；note `已按第 S 步旧卡回到第 target 步；原第 target+1–C 步（共 C−target 步）已保留为可恢复的后续分支（第 C 步）。`（若无法保留则 `已回退。`）；`rewoundFrom = C`。`target === 0`（旧卡 `回到第 0 步` / stage-1 旧卡 `撤销一步`）：返回 **`goal` stage 0 `status:'open'`**（tactics `[]`、goals 齐全、`future` 附上、`rewoundFrom=C`；chip `还差 N 个目标`，不是 `这一步没落成 tactic`），note `已按第 S 步旧卡回到第 0 步；原第 1–C 步（共 C 步）已保留为可恢复的后续分支（第 C 步）。 从这里接着写，点【提交】。`；该卡 token = `s=0#hash(pid,0,[])`，在它上面提交 = stage-0 旧卡提交（`已回到第 0 步（旧卡）继续；原第 1–C 步（共 C 步）…已保留…` → stage 1）。
   - **提示 / 下一步 / 检查 / 为什么错**：只读，按 S 的前缀 body/goals 计算（`hintFlow`/`consultFlow` 用 `resolved.base.body`）；不改 state、不写 `proof_pending_suggestion`（old/future 只读）；note 后缀 `（按第 S 步旧卡；当前最新第 C 步；只读动作不改动进度）`。
   - **换题 / 跳过**：允许（`mark-proof --skipped` 跳过当前证明再 `next`）；换题 note 前缀 `已按第 S 步旧卡换题（当前第 C 步）：跳过当前证明，发下一道。`；跳过 note `已按第 S 步旧卡跳过这道证明题（当前第 C 步）；原后续分支已回退。…`。
   - **回到证明**：不改 state；回当前进度卡 + note 说明卡是第 S 步旧卡、当前第 C 步（要回 S 请用当前卡回退，或直接在旧卡提交/撤销 = 按旧卡状态继续）。**legacy 无后缀 tag 锚在别的/已结束题时**：有在飞另一题 ⇒ 只读回当前 live 卡 + lead `这张卡属于另一道证明（P）；已回到当前证明（第 C 步）。`；无在飞但另一题已闭合（`last_proof_close`）⇒ 回当前 closed 卡 + lead `这张卡属于另一道证明（P）；当前已闭合另一道证明（Q，第 C 步）。`；旧题已完成且无闭合快照 ⇒ `现在没有进行中的证明题…`。
   - **撤销闭合 / 重来**：old 卡是 live 证明、没有闭合记录 ⇒ 不写盘、不 502；回当前卡 + note `这张卡是第 S 步的旧卡（当前最新第 C 步），没有可撤销的闭合记录；当前状态未改动。`（卡片 token 仍按 old 审计）；`重来/重做这题` 是纯文本 intent（无 `@s=`），按当前 state 走（§4/§10.12），不在旧卡上 rebase。**当前 live 卡 / 旧 closed 卡 token 重新命中 `current` 时 `撤销闭合` 无记录** ⇒ 回**当前卡**（stage C、`status:'open'`、token `s=C#…`）+ note `没有可撤销的闭合记录（可能已经撤销过，或已被新的闭合覆盖）；当前状态未改动。`（不是脱离的 stage-0 note 卡；下一步仍在 C 继续，不会 `s=0` 静默回退到 0；legacy 无 token 时 stateNotice 与卡自身 token 一致为 `已按当前第 C 步处理`）。
   - **stale 卡上的 `跳过`**：过期/已结束（`rewritten`/`future-unsaved`/`closed`/`skipped`）⇒ 不写盘 + `这张卡的状态已过期/已结束；跳过没有执行，未改动当前状态。`；`other-proof`/`none` ⇒ 走 `skipFlow` 只把**那个题号** `mark-proof --skipped`（不影响当前在飞证明）。
   - **closed 卡**（同题、S = `last_proof_close.stage` 且 hash 匹配；否则 stale(`closed`)）：提交不写盘（回闭合卡 + `证明已闭合，提交没有执行…`）；`撤销闭合`/`回到第 N 步` → `reopenFlow`（按 `fast.stage` clamp 到 `last.stage`）；若当前在飞**另一道**证明 ⇒ 不执行、不改当前状态（`这张已闭合旧卡上的撤销没有执行…`）；`换题` 同理不踩别题；`跳过`/`恢复后续` 不写盘。
6. **未来卡（future，S > C，保留分支）**：
   - **提交**（以及手打的 `撤销一步`/`回到第 N 步` 等未列动作）：**不写盘**；回当前卡 + note `这张卡是保留的第 S 步后续分支，当前在第 C 步；没有直接跳到第 S 步，也没有写入这一步/改动当前状态。要恢复该分支请点【恢复第 S 步】（当前分支会保留，可再切回）；或从当前第 C 步继续。`；state 不变；提交草稿回填（`draft`/`lastInput`）不丢；`future` 字段带出 ⇒ 客户端出【恢复第 N 步】。
   - **提示 / 下一步 / 检查 / 为什么错**：只读，按 future.body（S 步）计算；不写 pending；note 后缀 `（按保留的第 S 步后续分支；当前第 C 步；只读动作不改动进度）`（这类卡带 `future` ⇒ 也可点【恢复第 N 步】）。
   - **换题 / 跳过**：**允许且写盘**（跳过当前证明；`mark-proof --skipped` 清 `proof_future`），note 注明按保留分支：`已按保留的第 S 步后续分支换题（当前第 C 步）：跳过当前证明，发下一道。` / `已按保留的第 S 步后续分支跳过这道证明题（当前第 C 步）；…`。
   - **回到证明**：不改 state；回当前进度卡 + note `这张卡是保留的第 S 步后续分支；当前在第 C 步。已回到证明当前进度（第 C 步）；要切回第 S 步请点【恢复第 S 步】。`
   - **恢复后续**：`proof-restore-future` **交换**当前分支与保留分支：旧 future.body 成为当前 body、旧当前 body 存成新的 `proof_future`（可**再切回**）；note `已恢复保留的第 S 步后续分支（原当前第 C 步分支已保留，再点【恢复第 M 步】可切回）。`；返回的卡带新 `future`；`last_decision` 写 `{reason:'proof-restore-future', stage:恢复后, fromStage:原当前}`；`history`/`proof_done`/`issued_qid`/`last_proof_close` 不动。
   - **无保留分支/引擎业务失败**：不写盘、不 502；回当前卡 + note `恢复后续没有执行（没有可恢复的保留分支（可能已被新的操作覆盖））；当前状态未改动。`（其它失败 `恢复后续没有执行（<友好原因>）；当前状态未改动。`；`meta` 带 `source:'restore-future'`, `reason:'restore-failed'`）。
   - **撤销闭合**：未来卡是 live 证明、没有闭合记录 ⇒ 不写盘、不 502；回当前卡 + note `这张卡是保留的第 S 步后续分支（当前在第 C 步），没有可撤销的闭合记录；当前状态未改动。`
   - 旧卡/closed 卡上点【恢复后续】：不执行，回当前卡 + 说明（`这张卡（第 S 步）已不是当前卡…请点当前卡上的【恢复第 N 步】` / `证明已闭合，没有在飞分支可恢复保留后续`）。
7. **卡片 UI（client.js）**：
   - **徽标**：`span.dslc-proof-state-badge[data-proof-state-badge][data-proof-card-state="old"|"future"]`，文案 zh `旧卡 · 第 S 步（当前第 C 步）` / en `Old card · step S (current step C)`，在 proof 卡与 goal 卡的状态头（阶段 chip / 阶段行之后）。当前卡不显示；`proofStateBadge(payload, current)`：live 时同题同 stage ⇒ 无；同题 `cardStage > current.stage` 且非 closed/skipped 卡 ⇒ `future`；其余（S<C、别题、closed/skipped 旧卡）⇒ `old`；closed 时只有同题同 stage 的 closed 卡算当前；skipped 时 stage 0 且命中 `skipped`/`proofId` 算当前。`current` 来自 `GET /sokonanoda-proof-current`。
   - **轮询**：`ProofStateBadge`/`useProofCurrent` 仅在真实浏览器（`window.fetch` 存在）且卡挂载时启动：共享 cache + 单个 `setInterval` 2.5s（`unref`），无订阅者即清定时器；视图签名变化才通知；smoke 运行时（无 `window.fetch`）不 fetch、不起定时器；`__test.setProofCurrent/resetProofCurrent/proofStateBadge` 供假数据测试。
   - **【恢复第 N 步】**：`payload.future` 为对象时显示（closed/skipped/confirm 卡不显示），`data-action="proof-restore-future"`、`data-restore-future="N"`，文案 `恢复第 N 步`（en `Restore step N`）；位置在提交/提示（闭合卡若有撤销闭合）之后、换题之前；点击走 `sendProofAction` 发 `> <anchor> · 恢复后续 @s=<本卡 stage>#<hash>`。
   - **stateNotice**：`payload.stateNotice` 渲染为独立 muted 行 `p.dslc-card-state-notice[data-card-state-notice]`（proof 卡/`goal` 卡都在 stateNotice 位置），`note` 原文不变。legacy-current 回复：`未带卡片 state，已按当前第 C 步处理；从旧卡操作请点卡片上的按钮。`；legacy 标签但解析模式**不是** current（stale `other-proof`/`closed`/`skipped`）：中性 `未带卡片 state；这张旧标签没有指定旧卡状态，服务端按当前证明状态处理（不能回到旧卡）；从旧卡操作请点卡片上的按钮。`（不再声称「已按当前第 C 步处理」）。
   - 所有动作 tag 由 `actionTag(verb)` = `> <anchor> · <verb> @<token>` 生成；`feedbackDraft` 同上（`，阶段 N` 仅 stage>0 + `，@<token>`）；建议块/confirm/stale 回退同源。
8. **Host 路由 `GET /sokonanoda-proof-current`**（`index.js`，匿名、只读、同源）：读 `settings.backend?.stateFile || <quizStateDir>/default.json`，返回 `{ok:true, kind:'live'|'closed'|'skipped'|'none', proofId, stage, closed:{proofId,stage}|null, skipped:[ids], future:{proofId,stage,baseStage}|null, updatedAt}`（`currentProofView`；**不含 body 正文**，只有 id/阶段；`closed.stage`/`skipped` 截断 60 个 id）。无 state ⇒ `kind:'none', stage:0`。`GET /sokonanoda-state` 仍 owner-only（未变）。
9. **不越权/不踩当前活证**：旧卡属于另一道题 ⇒ stale 说明 + 回当前卡、不切题不写盘；已闭合旧卡【撤销闭合】在另一道证明在飞时拒绝（不 `reopen`、不改当前）；旧卡/未来卡不能把当前在飞证明改成别的题；旧卡【换题】只跳同题活证；旧卡【跳过】只 `mark-proof --skipped` 那个题号；closed 卡的提交/跳过/恢复后续不写盘（`撤销闭合` 按 5 的 closed 规则）；skipped 卡的提交/撤销/恢复/跳过不写盘；`proof-resume` on old/future 只回当前进度卡。
10. **引擎（`engine.py` + `learn/` 桥）**：
    - state 新字段 `proof_future: {proofId, baseStage, stage, body:[...], at} | null`（`new_state` 默认 `null`，旧 state 可读；`cmd_state` 暴露 `proofFuture`（不含 body：proofId/baseStage/stage/at））。
    - `proof-rewind --keep-future`：live 同题且 `target < old_len` 时把被截掉的当前 body 存入 `proof_future`（`baseStage=target, stage=old_len`）；不带该开关的常规回退只在仍兼容时保留；返回多 `future` 视图。
    - 新命令 `proof-restore-future --state [--proof]`：校验 `_proof_future_valid`（同题在飞、未 done、共享 trunk `[0, baseStage)`、确有分歧、stage 匹配）→ 与当前 body 互换（旧 future 变当前，旧当前存为新 future，`baseStage` 沿用）→ 更新 `issued_proof`/`proof_body`/`proof_stage`、清 reject/pending、`last_card='proof'`、`last_decision` 写 `{reason:'proof-restore-future', proofId, stage, fromStage}`；输出 `{ok, proof, stage, body, fromStage, restored:true, future}`；无有效分支 ⇒ `{ok:false, error:"没有可恢复的保留分支（可能已被新的操作覆盖）"}` rc 1；`--proof` 不是保留分支的题 ⇒ `保留分支属于另一道证明：<id>` rc 1。
    - **失效清理**（`_drop_invalid_proof_future`）：`proof-save`/`proof-rewind`/`mark-proof`/`proof-reopen`/`proof-next`/`next` 之后，若保留分支不再共享 trunk/不再有分歧/已闭合/换题 ⇒ 置 `null`（回退到 `baseStage` 之下、收口、换题、reopen 都清；`proof-reopen` 无条件清）。
    - 后端桥（`learn/server.py` `do_engine` + `learn/worker.py::dispatch`）：`proof-rewind` 接受 `--keep-future`（→ `keepFuture`）、放行 `proof-restore-future`（`--proof` 可选）。
    - **错误信息不泄漏内部命令/路径**：`quiz-proxy::runEngine` 对 rc=1 的业务失败先读 `error.stdout` 里的 `{ok:false,error}`，抛回既有的 `engine.py 返回失败：<error>` 契约（而不是 `execFile` 的 `Command failed: python3 <abs>/engine.py …`）；proof-flow 的失败 note 经 `engineErrorText` 去前缀、把 `Command failed|python3|engine.py|绝对路径` 折成 `引擎暂时没答上，请稍后再试`（并截 160 字）。`reopenFlow` 非「没有可撤销的闭合记录」的失败也回当前卡说明而非抛 502。
11. **审计**：`proof-flow::finalizeActionReply` 给每个证明回复写 `meta`：带 token 的动作 ⇒ `{cardState: current|old|future|closed|skipped|stale, cardStage, stateToken, currentStage, rewoundFrom?}`（`currentStage` = 动作到达时的最新 stage（rebase 前）；`rewoundFrom` 仅发生回退/换基时）；legacy（无 token、非纯文本 intent）⇒ `{cardState:'legacy', currentStage, rewoundFrom?}`；纯文本 intent 命令保持旧 meta 形状（有 `rewoundFrom` 时只加它；无 `cardState/cardStage/stateToken/currentStage`）。**`恢复后续`** 的 `meta` = `{source:'restore-future', restored:true, intent:'restore-future', stage:<恢复后>, fromStage:<原当前>, futureStage?:<切回时目标>}` + token 审计字段（`cardState` = 点击卡解析结果 `current`/`future`；证据路径从当前 stage-5 卡点【恢复第 7 步】⇒ `cardState:'current'`, `cardStage:5`, `stateToken:s=5#…`, `currentStage:5`）；**不设 `rewoundFrom`**（`rewoundFrom` 只用于旧卡 rebase/回退；证据断言 `rewoundFrom: null`）。`quiz_meta` 经 quiz-proxy 进 `decisions.jsonl` fast 行 `proof`；Host `proofCardAuditFields` 另在 fast/fallback 行顶层记 `cardStage/stateToken`（带 token 时）与 `currentStage`（所有 `proof-*` 回合，含 legacy）。Host 日志另落一行 `proof-card-state id=… action=… cardState=… cardStage=… currentStage=… stateToken=… rewoundFrom=… reason=…`：`cardState` = `current|old|future|closed|skipped|stale`（带 token）/ `legacy`（无 token 标签：`reason=legacy`，stale 旧标签记 `cardState=legacy reason=other-proof|closed|skipped|none`）/ `command`（纯文本 intent 命令）；`cardStage`/token 缺省记 `-`。
12. **判据**：
    - `test/proof-state.test.mjs`（8）：向量与 client 一致；`parseProofStateToken`；tag 解析/分类携带 `cardStage/stateHash/stateToken`（legacy 无该键）；`resolveCardState` 的 current/old/future/rewritten/future-unsaved/closed/skipped/other-proof/none/legacy；`futureInfoOf`/`currentProofView`。
    - `test/proof-card-state.test.mjs`（9，真服务+真引擎+真内核）：旧卡提交 7→4→5 且 `proof_future` 保留 5–7、note/`rewoundFrom`/`proof_body[:4]`/无 reject；未来卡提交不写 + 恢复/再切回（`rewoundFrom` 不设）；stale（改写前缀/未保留未来）不写；旧卡提示/consult 按 S 只读且不写 pending；旧卡 `撤销一步`/`回到第 N 步` 按卡片基准（4→3、4→2）并保留 C 分支，**含 target 0（`回到第 0 步` → goal stage 0 note 卡 + future）与 stage-0 旧卡提交 → stage 1**；legacy 手打无 state 仍按当前 stage + notice；旧卡属于别题不切题（**含 legacy `回到证明` 只读回当前在飞证明 / 当前闭合卡 + 中性 `stateNotice`**）；closed 旧卡 `撤销闭合` 在别题在飞时不写；旧卡换题只跳同题；未来卡 `撤销闭合`、旧 closed 卡 token 在闭合记录消失后的 `撤销闭合` 均回友好 note（不 502、不泄漏 `Command failed`/路径）；`恢复后续` 无分支回友好 note（`reason:'restore-failed'`）且不写盘。
    - `test/client.smoke.cjs`（**105**；94 → +11）：token 向量；所有按钮 tag 带 `@s=`（提交在首行）；反馈 200 字 + token；徽标 old/future 位置与文案、当前卡/别题/闭合跳过边界；【恢复第 N 步】渲染/发送/顺序；旧卡无 future/徽标数据照旧渲染；`stateNotice` 独立行；CSS + zh/en 词典；轮询（smoke 不 fetch / 真实浏览器假 `window.fetch` 2.5s 共享计时器、缓存、清理）。
    - `test/proof.test.mjs`（58；假流程 `readState` 按 live/closed 建模 #364 解析）、`test/host.test.mjs`（**95**；+2 #364：`/sokonanoda-proof-current` 路由只给 id/阶段视图、无 body 正文；旧卡提交经 `llm/stream` 快路径 rebase 后 decisions 顶层 `cardStage/stateToken/currentStage` + `proof.cardStage/stateToken/currentStage/rewoundFrom`）、`proof-next` 11、`proof-intent` 11、`proof-smart` 23、`answer-qid` 10、`preflight` 4 全绿（`SOKONANODA_BIN=… node dsh/plugins/sokonanoda-dsh/test/run.mjs`）。
    - `engine.py selftest` **135 PASS**（+9：`proof-future-rewind-keeps-branch`、`proof-future-survives-new-step`、`proof-restore-future-swaps-branches`、`proof-restore-future-toggles-back`、`proof-restore-future-rejects-wrong-proof-and-empty`、`proof-future-cleared-when-rewound-below-base`、`proof-future-cleared-on-close`、`proof-future-cleared-on-switch-proof`、`proof-future-cleared-on-reopen`）。
    - `learn/test_server.py::ProofTrackTest` +3（37 → 40）：`proof-rewind --keep-future` / `proof-restore-future` 桥往返/互换/错误与清理/`--keep-future` 在 target=当前长度时不存分支；`learn/test_learn.py` 9 条不回归。
    - `node test/run.mjs` 计数：**host 95 / client 105 / proof 58 / proof-state 8 / proof-card-state 9 / proof-next 11 / proof-intent 11 / proof-smart 23 / answer-qid 10 / preflight 4**（`SOKONANODA_BIN=… node dsh/plugins/sokonanoda-dsh/test/run.mjs`）。
    - 真机 Before/After 证据：`reports/2026-12-28-proof-card-state/`（Before `76860770` vs After `d4361c8a` = `5a05a2a5` 实现 + `fa5efbd5` 错误处理 + `e243a677` 旧标签闭合别题 `回到证明` + `d4361c8a` 无记录撤销闭合/同步骤保留分支 note/回退到 0 `open`；以 `after-verify.json` 的 `afterRevision` 为准）；同 kernel 0.100.0、1440×1000 zh-CN 浅色、真实 DSH Web + Chrome CDP + mock LLM；场景 `a-old-submit` / `b-old-readonly` / `c-future-restore` / `e-legacy` / `f-stale-token`（仅 After），反馈在 b 内；Before/After 总表、断言数与 `failures=[]` 以该目录 `README.md` + `before-verify.json`/`after-verify.json` 为准）。
13. **已知边界**：
    - **同 stage 不同内容的保留分支**：`evidence`/行为上 `future` 允许 `stage === 当前 stage` 但 body 不同（`futureInfoOf` 只要求共享 trunk 且确有分歧）；当前卡仍会出【恢复第 N 步】（N 与当前阶段相同），点它 = `恢复后续 @s=<当前 stage>#<当前 hash>` → 互换，按钮仍在（可再切回）；而**同 stage 的旧卡**（内容已被改写）按 hash 解析为 stale `rewritten`（不写盘）。旧卡在 `C=S+1` 提交与旧分支相同的一步 ⇒ 新 body ≡ 旧分支，future 被清（见 item 5，note `已回退（未保留）`）；提交不同的一步 ⇒ 保留为同 stage 不同内容分支（见上）。
    - **徽标 `旧卡 · 第 0 步（当前第 0 步）`**：当前为 skipped（stage 0）时，一张 live 型 stage-0 卡（初始证明卡）或别题卡仍按「阶段顺序」规则显示 `old`（S==C 也会把两个数字都写出来）；这是纯提示，动作仍以回复说明为准（skipped 卡提交/撤销/恢复均不写盘；初始卡提交会被 skipped 语义拒绝并说明）。
    - **Host 闸门（`decideFast`）**：任何带 `@s=` 的证明动作 tag 都交给 proof-flow（`taggedState`；`proof-next` 非 swap、`proof-switch` 除外）——即使当前没有在飞/已闭证明，也让 stale/skipped/别题旧卡得到「已过期/状态对不上」的说明卡，**不落到主模型**；无后缀旧标签仍走旧的 live/closed 闸门。
    - `goalCardPayload` 本身已带 `future`（`{stage, baseStage}`）；`finalizeActionReply` 另在 `payload.stage === 当前 stage`（或 future 卡自身）时补挂，闭合/跳过/confirm 卡不挂。
    - FNV-1a 是**完整性/归属指纹**，不是密码学防伪（手写/篡改 tag 可伪造；服务端只拿它校验「卡面内容 ↔ 引擎状态」，不鉴权）；`stage` 必须与 hash 一起才可信。
    - 一次只保留**一条** `proof_future`（同一题共享 trunk 的一个替代分支）；新操作覆盖/改写后旧 future 失效（`_drop_invalid_proof_future` 清掉或解析为 `future-unsaved`）。
    - `换题`/`跳过`/closed 卡仍按既有语义立即生效；未来卡/旧卡上的 `换题` 会跳过当前证明（`proof_future` 随 `mark-proof` 清空）。
    - 旧卡 `回到证明` 只回当前进度卡（不隐式回退）；要回旧卡状态请点旧卡提交/撤销。旧卡回退到 0 返回 `goal` stage 0 **`open`** 卡（tactics `[]`、初始 goals、chip `还差 N 个目标`；当前卡回退到 0 返回 `proof` 卡；外观差异，token 同为 `s=0#hash(pid,0,[])`）。
    - legacy 非 current 模式的 `stateNotice` 是中性提示（「未带卡片 state；这张旧标签没有指定旧卡状态，服务端按当前证明状态处理（不能回到旧卡）；…」）；只有 legacy-current 才说「已按当前第 C 步处理」。
    - 徽标按**阶段顺序**判定（S < C ⇒ old；S > C ⇒ future；不同题也显示 old），不区分「同题被改写的前缀」——stale 卡提交后才回 stale 说明；路由只给 id/阶段，不给 body。
    - 旧标签（无 `@s=`）仍按当前 stage 处理并给 `stateNotice`；这是有意兼容（手打/旧消息）——从旧卡操作请用卡片按钮。
    - 非整数 stage 经 `normalizeStage` 归 0；tactics 非数组归 `[]`；两端归一化必须一致（向量测试钉死）。
    - 后端模式（`backendUrl`）同样支持 `--keep-future` / `proof-restore-future`（learn 桥），badge 路由在 backend 模式下读 `backend.stateFile`；真机 Before/After 证据是 legacy 本地引擎模式。
    - **与 #363（多 tactic 批量）的兼容**（#363 未合入本 PR，按 issue 12:59 补充预留）：旧卡提交先 `proof-rewind --stage S --keep-future` 再调用 `stepFlow(stateFile, fast)`（token 在首行、正文 `fast.body` 原样透传），因此 #363 将来一次追加 k 个 tactic 时结果 = S+k（`meta.stage` = 结果阶段、`rewoundFrom` = 动作前 C、被跳过分支仍为原 S+1…C；直接闭合则 future 清空并 `已回退（未保留）`；`rewoundFrom`/`future` 不依赖单步）；旧卡 `撤销一步`/`回到第 N 步`/提示/下一步/检查/为什么错/反馈 已按卡片基准，不受批量提交影响。
    - 无操作/失败路径一律「不写盘 + 当前卡 + 友好说明」：`恢复后续` 无保留分支、旧卡/未来卡/当前卡无闭合记录的 `撤销闭合`、旧卡回退引擎失败、跳过失败 —— 均 200、无 502、不泄漏 `Command failed`/`python3`/绝对路径（`proof-card-state.test.mjs` 回归；verifier 的 `restore-no-future-leak` / `old-closed-card-reopen-*` 探针）。
    - 真机证据的场景清单、断言数与 `failures` 以 `reports/2026-12-28-proof-card-state/README.md` + `after-verify.json` 为准；本文只给指针与摘要。

### 10.15 多 tactic 批量执行 + 跨目标待执行计划（#366；用户 2026-12-28 11:39「多 tactic 批量执行：一次能走多步，智能判断计划」）

> 前置 #353/#355/#357/#361/#364；`crates/**` 未动；引擎/插件/客户端/证据同轮。本节是 as-built 契约；§2.1/§3/§4/§5/§6 已按本节同步。

**1. 一次提交多条 tactic（`proof_body` 仍一条 = 一步）**

- 翻译器协议升级为多步（旧 `{step,note}` 仍接受）：
  `{"steps":[{"step":"…","note":"…"}, …], "note":"…", "plan":{"uses":["h"],"closes":true,"goalIndex":2}, "evidence":"…"}`。
  `steps` 每项是一条 body 条目（与旧 `step` 同格式/同预检/同自动清理）；`note` 是一句说明；`plan.uses` 列出用到的新假设；`closes` 是翻译器对「这组步骤是否闭合」的判断（最终仍以真内核判卷为准）；`evidence` 是选这条路的依据（日志/审计用）。
- **prompt 新增（`buildTranslatePrompt`）**：4d 一条消息含多个动作/明确计划 ⇒ 必须输出完整 `steps`（不要只做第一步）；4e 每步独立可判、顺序按原计划；4f 不替学习者补完未要求的后续/收尾（只有明说「证完/收尾/做完/补全/给多步计划」才可整段）；4g `plan`/`evidence` 字段；保留 #353 既有 needle（`只**追加**`/`只做学习者指定的这一步`/`只输出分解目标的那一步`/`明确 tactic 保原意`/`不要改成 apply And.right`/`不要用 · bullet`）。旧 `step` 单步路径与文案不变（`proof.test.mjs` 钉死）。
- **`explicitMultiStepRequest`**（`proof-instruction.mjs`）：仅当用户句里**明示多个动作/步骤**（如「…，接着…」「先…再…然后…」「先 A，然后 B；C；D」「用 h 收尾/证完」）才放宽 `over-answer` 预检；"先 apply And.left hsup" 这类**单动作**句仍被预检拦（#353 反向）。`plan.goalIndex` 出现（空 steps + 归属后面的目标）走排队（见 §2）。
- **一次 `proof-save` 落整批**：`rawStepFlow` 在本地把 `steps` 拼成 `[...body, ...steps]` 一次判卷；接受后 `proof-save --proof --body <新 body 尾部（或全量）> --batch-start <stageNow>` 一次落盘；`proof_last_batch = {proofId, start: stageNow, end: stageNow + accepted.length}`。适配器 `TranslateOutcome`：`{kind:'accepted'|'partial'|'rejected'|'duplicate'|'budget'|'stale'|'empty-translation'|…, steps, acceptedSteps, failedStep, failedIndex, diagnostics, translatorCalls, repairCount, plan, evidence, note}`。
- 记录/审计：`appendedSteps`（本次提交实际追加的步数，含自动计划）、`batchStart`（本次提交前 stage）、`steps`（本次提交的 tactic 数组）、`translator:{steps, plan, note, evidence}`；`proof-try` 日志每步一行：单步旧格式不变，多步在 `step=` 前插 `idx=k/N`（`attempt=1 lit=0 ms=0 idx=2/5 step="…"`）。

**2. 目标归属：跨目标计划排队（不写盘）**

- 新模块 `lib/proof-goal-guard.mjs`（纯函数，适配 #363 的形状判定）：
  - `goalHeadKind(goal)`：剥 `∀`/binder/λ/`x ∈ … →`/`↔` 后判 head：`or`（含 `∨` / `Or`）、`and`（`∧`/`And`）、`arrow`、`other`；`arrow` 只剥一层（`intro` 一次）。
  - `crossGoalGuard(instruction, goals, {literal})`：从指令抽「要求的目标形状」——NL：`Or.inr`/`Or.inl`/取右支/取左支/析取/合取/`And.intro`/拆开合取/`And.left`/`And.right`/`constructor`/`intro` 等词 + 是否已 `intro`；字面：`apply Or.inr`（or）、`apply And.intro`/`constructor`（and）、`apply Or.elim` 等。判当前目标（`goals[0]`）是否接受：`or` 要求 head or（箭头目标需 `hasIntro` 或字面 `apply Or.…` 前有 intro 语境）；`and` 要求 head and；层层 `arrow` 只能 `intro`。不接受 ⇒ 看**后面**的目标里有没有能接受的：有 ⇒ `{kind:'other-goal', shape, trigger, hasIntro, currentIndex:1, total, currentGoal, otherIndex, otherGoal}`；没有 ⇒ `{kind:'not-this-goal', …}`。接受 ⇒ `null`。
  - NL `other-goal` ⇒ **排队计划**（下）；NL `not-this-goal` ⇒ 目标形状解释 note（不写盘，0 翻译）；字面 `other-goal`/`not-this-goal` ⇒ 目标形状解释 note（`goalMismatchNote`；`goal-mismatch` 进 `proof_last_reject` 供 `为什么错`；草稿保留；`consult.kind='meta'`；不消耗翻译）。
- **排队（`queuePlanReply`）**：`state.proof_pending_plan = {proofId, stage, targetIndex, total, targetGoal, targetGoalKey, instruction, at}`（`targetGoalKey = goal + "\0" + binders.name:type,…`；`instruction` = 去掉尾部 meta 问句的原话，≤600 字；`at` ISO）。**不写 `proof_body`、不调翻译器、不写 history**。note：`你的这组步骤（含 \`Or.inr\`）属于目标 2/2（…），不是当前目标 1/2（…）——本子集没有 swap/跨目标跳转，现在不能直接执行。已记下你的计划：等目标 2/2 成为当前目标后按顺序自动执行（也可发「执行计划」/「取消计划」）；没有写盘。…`；若 advisor 为**当前目标**验证出候选，追加 `可先做：\`intro h\`（…）。` 并把 `suggestion:{offered,step,closes}` 带上；若同句带 meta 问句，`metaNote` 拼在 note 末尾。`meta`：`outcome:'note', source:'goal-plan', intent:'cross-goal-plan', goals:{current:1,total:2}, goalGuard, pendingPlan:{target,total,instruction,replaced:false}, suggestion, candidates`；日志 `proof-plan-queue id=… requestId=… stage=3 current=1/2 target=2/2 trigger=Or.inr source=guard pending=1 replaced=0 suggestion=1`（`source=translator` 用于 §2 的 `plan.goalIndex` 回退）。
- 重复排队：同题新计划覆盖旧的（`replaced:1`）；不同题/已清则 `replaced:0`。
- 翻译器回退：`steps` 为空（或仅写归属）且 `plan.goalIndex = k (≥2)` ⇒ 也走 `queuePlanReply`（`source:'translator'`，`goalGuard.trigger:''`，note 无 `（含 …）` 片段；不把「属于后面目标」当失败重试）。

**3. 自动执行 / 手动执行 / 取消**

- **自动执行**（`acceptedReply` 内，恰好发生在「本次提交把目标 1 收口、计划目标成为当前目标」时）：`pendingPlanOf(stateFile, exercise.id)` 命中 `proofId` 且 `targetGoalKey` 在提交后目标列表中 = 索引 0 ⇒ `translateAndVerify`（指令 = 原话；prompt 带 `注意：这是在执行学习者之前记下的跨目标计划——目标已经轮到；按学习者原计划顺序输出全部 steps，不要替换成别的候选。`；`closePolicy` 沿用本次提交）→ 成功：与用户步**同一次** `proof-save --batch-start=提交前 stage`（`appendedSteps` = 用户步数 + 计划步数；`steps` 顺序 = 用户步 + 计划步）、`mark-proof`（清计划/批）；note 前缀：`目标 2/2 已轮到：已自动执行你记下的计划（一次追加 5 步）：\`intro h\`、…。` + 原闭合/接受 note + `本次一次追加 6 步（第 9–14 步）…`；`meta.planExecution = planAuditOf(plan, outcome)`（`{target,total,instruction,outcome,attempts,acceptedSteps,steps?,plan?,evidence?,note?}`）；日志 `proof-plan-execute … source=auto outcome=accepted steps=5`、`proof-batch … appended=6 start=8 end=14 autoPlan=1`。**失败**（0 步落盘）：不落计划步，计划**保留**（state 仍存，卡片 `pendingPlan.ready=true`），note：`目标 2/2 已轮到，但自动执行你记下的计划没有成功：<原因>；计划仍保留（可发「执行计划」重试，或「取消计划」后重新写）。`；`meta.outcome` 仍为本次提交的 accepted（或 closed 若用户步本身闭合），`meta.planExecution.outcome` 记 `empty-translation`/`rejected`/…；日志 `proof-plan-execute … source=auto outcome=<kind>`。**部分失败**（前缀 k>0 步落盘）：前缀保留并记 `partial:true`、诊断、`failedStepIndex/failedStep/totalSteps`（`meta.outcome:'partial'`）、`proof_last_reject` 在**新** stage（`为什么错` 可解释失败的计划步）；计划被**消费后取消**（重跑原话会重放已执行的步），`draft = 原计划原话`（可改一下再交剩余步骤或重新写计划），note：`目标 2/2 已轮到：已自动执行你记下的计划的前 k 步（…）；第 k+1 步 \`…\` 内核不认（诊断见下），其余没有执行；计划已取消（已把原计划放回输入框，可改一下后把剩余步骤重新提交，或重新写计划）。`；`meta.outcome:'partial'`、`planExecution.outcome:'partial'`。
- **手动【执行计划】**（`planExecuteFlow`；tag 或纯文本 intent；仅 `mode='current'`）：无计划 ⇒ open 卡 note `当前没有待执行计划（可能已自动执行或已取消）；没有改动状态。`（`source:'plan-execute', executed:false, reason:'no-plan'`）；计划 `proofId` 不符/目标已不在 ⇒ note + `reason:'target-gone'`，保留计划；目标还没轮到（`targetGoalIndexOf` 非 0）⇒ note `待执行计划属于目标 2/2（…）；当前目标 1/2 还没完成，暂时不能执行。先完成当前目标后会自动执行，也可以发「取消计划」丢弃它。`（`executed:false, reason:'not-ready'`，计划保留）；就绪 ⇒ `translateAndVerify`（同自动执行的 prompt 标记；`closePolicy` 由目标是否闭合决定）→ 接受：`proof-save --batch-start=stageNow` +（闭合则 `mark-proof`；否则清计划）+ note `已执行你记下的计划（目标 2/2，一次追加 5 步：…）；证明闭合！可按【撤销闭合】整批回到第 9 步，或【继续做题】。` / 开放：`已执行你记下的计划（目标 k/N，一次追加 m 步：…）；证明体现在到第 <stage> 步。`；`meta:{source:'plan-execute', intent:'plan-execute', executed:true, closePolicy:'plan'|'translated', appendedSteps, batchStart, steps, plan:{target,total,instruction}, planExecution, candidates, translatorNote?}`；整批失败（0 步落盘）：计划保留（`ready:true`），note 说明原因 + `计划仍保留（可再点【执行计划】重试，或【取消计划】后重新写）`（`executed:false`, `planExecution`）；**部分失败**：前缀保留（`partial:true` + 诊断 + `draft = 原计划原话`），计划**消费后取消**（`state.proof_pending_plan=null`；`为什么错` 解释失败步），note 说明前 k 步已落 + `计划已取消（已把原计划放回输入框…）`（`executed:false`, `partial:true`, `planExecution.outcome:'partial'`）；日志 `proof-plan-execute … source=manual outcome=<kind>`。
- **【取消计划】**（`planCancelFlow`）：有计划 ⇒ 清 `proof_pending_plan`，note `已取消待执行计划（原话：「…」）；当前证明体仍停在第 3 步，没有改动步骤。需要时把计划重新写一遍即可。`，`meta:{source:'plan-cancel', intent:'plan-cancel', cancelled:true, pendingPlan:{target,total,instruction}}`；无计划 ⇒ `当前没有待执行计划可取消；没有改动状态。`；日志 `proof-plan-cancel`。
- **只读动作保留计划**：`提示`/`下一步`/`检查`/`为什么错` 都不清 `proof_pending_plan`；命中 `proofId + stage + goals` 的 open/note/rejected 卡由 `finalizeActionReply` 附 `payload.pendingPlan = pendingPlanView(plan, payload.goals)`（`{targetIndex, total, targetGoal, instruction, ready, stage}`；`ready = targetGoalIndexOf===0`；计划已消费/取消/失效时自然无此字段，卡片不渲染计划块），且 note 未提「计划」时追加后缀：waiting ⇒ `你的目标 2/2 待执行计划仍保留（先完成当前目标；提示/下一步不会清掉它，也可【取消计划】）。`；ready ⇒ `已记下的目标 2/2 计划已就绪：点【执行计划】立即追加，或随下一步自动执行；也可【取消计划】。`；`提示`/`下一步` 照常给当前目标已验证建议（`suggestion.step`）。
- `pendingPlan` 只对 open/note/rejected 的当前卡出现；closed/skipped/confirm 即使字段在也被客户端隐藏；旧卡/未来卡/stale 的操作不执行计划（`这张卡不是当前状态…；待执行计划属于当前进度，执行计划没有执行，当前状态未改动。`）。

**4. 部分失败（`partial`）**

- 多步里首个失败步索引 `k`（0 基）：`k > 0` ⇒ 已验证前缀 `steps[0..k-1]` 先 `proof-save --batch-start=stageNow` 落盘（prefix 判卷；status/progress 按前缀；`proof_last_reject` 记在新 stage，`step = 失败步`，诊断按 body 步号映射：`step = 3 + i + 1`）；`partial:true`、`draft = 原句`、`diagnostics = outcome.diagnostics`；note：`已先按你的步骤追加前 4 步（第 10–13 步）：\`…\`。第 5 步 \`exact h2\` 内核不认（诊断见下）；证明体现在到第 13 步。改一下再提交剩余步骤。`；`meta:{outcome:'partial', appendedSteps:4, batchStart:9, steps:[前4], translator:{…}, failedStepIndex:5, failedStep, totalSteps:5, candidates}`；日志 `proof-partial … appended=4 failedIndex=5 total=5` + `proof-batch`。`k = 0` ⇒ 不落盘，走普通 rejected（note 保留 #353 预算/重复/耗尽文案）；powered by `failureNoteOf`。`为什么错` 读新 stage 的 reject 解释失败步。重复尝试（repair 后仍同批）：`duplicate` 路径也走上述拆分（前缀落盘 + partial）。

**5. 撤销 / 回溯语义（统一历史节点仍 = 一次提交一个节点）**

- `撤销一步`（当前 live，无显式 stage）：读 `raw.proof_last_batch`；同题且 `end === body.length` 且 `0 ≤ start < end` ⇒ target = `batch.start`（**整批退回**）；否则 `len-1`。显式 `回到第 N 步`：target = clamp(N, 0, len)。`proof-rewind` 同步收缩 `proof_last_batch`（`N > start` 保留 `end=N`，否则清空）。
- `撤销闭合`/`proof-reopen` 缺省：`last_proof_close.batchStart`（该次收口提交的起点；无则 `stage-1`）；显式 stage 仍精确。`proof-reopen` 清 `proof_pending_plan`/`proof_last_batch`。
- 旧卡（#364）：`撤销一步` = S−1、`回到第 N 步` = clamp(N, 0, S) 不变；旧卡提交多步：先 `proof-rewind --stage S --keep-future` 再 `stepFlow` ⇒ body 长度 S+k、`batchStart=S`、闭合时 `rewoundFrom=C`；直接闭合 ⇒ `mark-proof` 后 `issued_proof=None` 使 `proof_future` 自动清空（`proof_future=null`，note「已回退（未保留）」；`proof-reopen` 同样清）。未来卡（S>C）/stale/closed 仍只读不写盘（#364）。
- 新操作（编辑/记录撤销）在 future 存在时丢 future 仍由 #364 引擎处理；计划仍保留（`proof-rewind` 只在回退到计划 stage 之前清）。

**6. 同一句里的元问题（改/撤销/多步能力）**

- `splitMetaQuestion(text)`（`proof-instruction.mjs`）：只剥**句尾**的元问题小句（问号/句号分隔，可连续多句）：改（`这个能改吗`/`能撤销吗`/`能回到第 N 步吗`/`能重来吗`…）、能力（`一次能走多步吗`/`现在一次就能走一步tactic吗`/`谁限制的`/`为什么只做了一步`/`为什么没有全部执行`…）；`证完了吗？`/`为什么错？`/`上一步为什么错？` 与普通指令**不剥**。返回 `{actionText, metaTexts, edit, capability}`；`actionText` 去尾部标点。
- 纯 meta（`actionText === ''`）⇒ `metaOnlyFlow`：**0 翻译、不写盘**、不改 plan/日期；回 open/note 卡（`consult.kind:'meta'`，`payload.pendingPlan` 照常附）note = `metaQuestionAnswer`：`关于「这个能改吗」：能改。现在停在第 3 步（…）——…撤销一步…整批提交会整批退回…回到第 K 步只截断到 K…重做这题…` + 当前目标/计划状态 + `没有改证明体、也没有执行步骤。`；能力问句解释：一次提交可按顺序追加多个 tactic（整批执行/整批撤销；计划只自动跟到目标；`执行计划`/`取消计划`）。`meta:{outcome:'note', source:'meta', metaQuestions, goals?, pendingPlan?}`；日志 `proof-meta`。
- 动作 + meta：动作照常走（排队/翻译/…），`metaAnswer` 附到 note（排队时拼入 queued note；其它成功回复附在 note 后），`meta.metaQuestions` 记录；不额外调翻译器。

**7. 测试与证据**

- 新单测 `test/proof-multi-tactic.test.mjs`：**18 tests**（纯函数 7 + 真服务/真引擎/真内核 11：A 排队、A→闭合→自动执行→`撤销闭合` 整批回 8、B 元问题+提示/下一步保留计划+执行/取消命令、C 目标 2 直接 5 步闭合→回 9、U 开放 3 步批次 `撤销一步` 12→9 + `回到第 11 步` 精确、partial 前缀 4 步/诊断/草稿/`为什么错`、字面 `apply Or.inr` 两处目标形状解释、自动执行整批失败保留→手动【执行计划】闭合、自动执行部分失败→前缀 4 步/失败步诊断/计划取消+草稿/`为什么错`、#364 旧卡多步 rebase、翻译器 `plan.goalIndex` 回退）；`run.mjs` 已登记（11 个文件、2 路并行）。
- 引擎：`engine.py selftest` **154 PASS**（#366 新增 `proof-pending-plan-*` 9 条、`proof-last-batch-*` / `proof-reopen-batch-*` 等）；`learn/test_server.py` **42 tests OK**（`proof_pending_plan_bridge`、`--batch-start` 透传）。
- 既有套件：`proof.test.mjs`（58）、`proof-intent`（…）、`proof-state`（8）、`proof-card-state`（9）、`proof-next`、`proof-smart`、`host`（95）、`client smoke`（109）、`answer-qid`、`preflight` 同轮回归；`node test/run.mjs` 计数见 `reports/2026-12-28-proof-multi-tactic/README.md`。
- 真机 Before/After（真 `dsh web` + 真 Chrome CDP + 隔离 `DSH_HOME`/`SOKO_DSH_DATA` + mock LLM）：`reports/2026-12-28-proof-multi-tactic/`（Before 在 `1a60e483` worktree；After 在本分支；场景 a 排队→6 步闭合→自动执行→closed 14、b 同句能改吗+提示/下一步、c 直接多步、d 字面 `Or.inr` 两处、e 自动执行失败→手动【执行计划】、f 旧卡多步、h 计划后提示/下一步、i 计划保留/取消/无计划、k-partial；Before 断言失败项 = 本 ticket 要修的缺口）。
