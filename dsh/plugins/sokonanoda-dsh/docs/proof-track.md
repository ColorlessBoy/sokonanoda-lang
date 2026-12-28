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
- 卡片动作只有【提交】【提示】【换题】【反馈】（closed/skipped 为【继续做题】【换题】【反馈】，见 §10.4）：**不单设「跳过」**——引擎里「跳过」与「换题」都是 `mark-proof --skipped` + 取下一道，留两个按钮只会让人问「有区别吗」（2026-12-14 用户反馈）；文本/旧卡里的「跳过」tag 仍兼容，走同一条 `proof-skip` 路径。**不再出【撤销一步】/「回到第 N 步」按钮**（旧 tag 仍兼容，见 §10.1）。**所有按钮点一下自动发送**（同一条 `sendProofAction` = composer `setDraft` + `submit`，见 §10.6）：【提交】发协议 tag + 卡片内输入框内容（tag 仍是 `提交这一步`）；【反馈】点一下直接发送 `反馈证明卡 bug（<id>，阶段 N）：[最近输入：…；最后一步：…；结果：<status>；diag：N]`（proof 卡或 stage 0 不带阶段段；#355 起自动附现场摘要，见 §10.11），有补充由学习者在聊天里追一句；【反馈】不判分、不推进。闭合卡会把最后追加的那条 tactic 行高亮（`data-tactic-latest="1"` / `.dslc-tactic-row-latest`，见 §10.11）。
- **已落 tactic 的缩进规范化**（2026-12-17 用户：「证明过程的各个步骤缩进有问题，乱七八糟的」）：state 的 `proof_body` 保留 append-only 的翻译器原文；卡片显示走 `normalizeTacticText`——单 `·` bullet 展平、去公共前导空格；**无嵌套**（无 `|` 分支 / `by` 块 / 剩余 `·`）时每行对齐行首；**有嵌套**（`cases h with | inl … | inr …`、`have … := by`）时保留相对缩进。`proof` 卡（resume 时）与 `goal` 卡都走同一规范化，旧消息里的旧卡刷新后也变干净。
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
"derived_proofs": {},   // #361：现场转证明派生的证明题（id → exercise，有界 16；不进全局题库）
"flow": {"served": 0, "lastExercise": 0}  // lastExercise = 上次练习时的已答选择题数（冷却）
```

命令（stdout 一个 JSON 对象；`--state` 必填）：

| 命令 | 作用 |
|---|---|
| `proof-next [--id] [--from <选择题 qid>]` | 恢复 `issued_proof`，否则发下一道；`--id` 指定题号（题库题或 `derived_proofs` 里的派生题）；`--from` = 转证明（**现场派生**，`proof-from-choice`；不查题库、不 fallback，见 §8）。返回 `{kind:"proof", exercise, body, stage, decision}` 或 `{kind:"none", decision}`。 |
| `proof-from-choice --qid <选择题 qid> [--json]` | **#361 现场脚本化转证明**（只读）：由 `source` 行/块 + 题干/正确选项派生对应定理与独立模板；输出 `{ok, qid, kind, exercise?, match?, decision}`；public exercise 不带 solution/hints（`--json` 是显式书写，默认即 JSON）。 |
| `proof-save --proof --body <json>` | 落一条已判过的步骤（`proof_body`/`proof_stage`，不写 history）。 |
| `mark-proof --proof [--solved\|--skipped] [--stage N]` | 收口：写 `proof_done`/`proof_skipped`、清 `issued_proof`；`history` 追加 `{qid, kind:"proof", stage, solved, at}`（与选择题同表）。 |
| `skip-proof --proof` | 等价 `mark-proof --skipped`。 |
| `proof-rewind --proof --stage N` | 把 `proof_body` 截断到 N 步（撤销一步 = len-1；不存快照）；每个被接受的前缀都是判过的状态。 |
| `proof-hint --proof` | 返回课程 hints（无 hint 回退 gloss）；只读。 |

learn 后端 `POST /engine` 的白名单同样放行这 6 个命令（#307），所以 backend 模式
（`backendUrl` 非空）与本地引擎同一语义；公开 HTTP 另有 `/next {"noProof":true}`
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

**动作协议**（卡片控件 → 普通 user 消息，走 composer 的同一提交路径）：

```
> <proof-id> · 提交这一步
<这一步的自然语言 / 一条 tactic>
```

| 控件 | 发出的消息 |
|---|---|
| 提交 | 动作 tag + 卡片内输入框的内容（协议 tag 仍是 `> <id> · 提交这一步`） |
| 提示 | `> <id> · 提示` |
| 跳过（旧 tag 兼容） | `> <id> · 跳过` |
| 换题 | `> <id> · 换题` |
| 反馈 | 点一下直接发送 `反馈证明卡 bug（<id>，阶段 N）：[最近输入：…；最后一步：…；结果：<status>；diag：N]`（proof 卡或 stage 0 不带阶段段；#355 起附最小现场摘要，只含元数据，不含题面/诊断正文）；有补充在聊天里追一句。消息交主模型，不是快路径动作（§10.1 / §10.6 / §10.11） |
| 撤销一步 / 回到第 N 步（旧 tag 兼容） | `> <id> · 撤销一步` / `> <id> · 回到第 N 步`（卡面已无按钮） |
| 转证明（选择题卡，见 §8） | `> <选择题 qid> · 转证明题`（别名 `转证明`；不带 `> ` 前缀的自由文本不算动作）。**#361**：手打 `> <qid>` + 换行 + `转证明` / `转证明题` / `转证明一下` / `转成证明` / `转成证明题` 同义（`fromQid` 取 tag 题号，不取当前题）；裸 `> <qid>` 仍是 explain |
| 继续做题（闭合/跳过卡；用户也可直接输入） | 纯文本 `继续做题`（**不是证明 tag**）→ quiz 快路径 `next` + `noLesson`：当前 `issued_qid` 未作答 ⇒ 只走 `--no-proof` 恢复它、**不推进、不记 `skipped`、不碰在飞证明**（#355 P1-A）；证明在飞时第二分支也不 `advance`；闭合/跳过且无待答选择题时再出下一道选择题/代码题 |

**提交链路**（只在点【提交】时发生）：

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

引擎自检：`python3 courses/set-theory/knowledge/engine.py selftest`（含题库加载/public 白名单/
发题恢复/`--id`/收口 history/rewind/穿插 KP 与冷却闸门）。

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

### 10.14 多子目标 + 多动作自然语言（#363；2026-12-28）

用户 2026-12-28 11:18 现场：`from-choice/I.11.symdiff-4/symmDiff_univ`（`symmDiff_univ : A △ univ = Aᶜ`）
阶段 3（body = `['unfold symmDiff','apply Set.ext','intro x\n  constructor']`）**有 2 个目标**：目标
1/2（正向，`x ∈ (fun x => (A x ∧ ¬ univ x) ∨ (univ x ∧ ¬ A x)) → x ∈ ¬A x`）、目标 2/2（反向）。输入
`intro h ，接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h`。**Before**（`76860770`）：
翻译器只取 `intro h`，note 说「本步只做了 intro h；其余（用 Or.inr 构造…）请下一步继续」→ 接受，
`intro h` 落在目标 1/2 上（留下 `h : x ∈ A△univ`，当前目标是 `x ∈ ¬A x`）；但 Or.inr/And/univ/h 整套是
**目标 2/2** 的证法（目标 2 先 `intro` 后才是析取）⇒ note 的「请下一步继续」把学习者引向错目标。
阶段 4 直接 `apply Or.inr` 只得到通用 rejected（`elab-tactic-failed`）；`这个能改吗` 落通用 `check`
consult（只报原题 + 还差 2 个目标，不回答能不能改）；反馈摘要 `[最近输入：…；最后一步：intro h；
结果：open；diag：0]` 无目标上下文/无 partial。**根因**：流程只认「当前目标 = `goals[0]`」，但不知道
**一句话的计划可能属于后面的目标**；元问题（能改吗 / 一次能走多步吗）与多动作 note 都没有目标维度。

**契约**（as-built 以工作树为准；纯函数在 `lib/proof-goal-guard.mjs`（`goalHeadKind` /
`crossGoalGuard` / `editMetaNote` / `goalGuardNote`，`proof-flow.mjs` 再导出）、
`lib/proof-instruction.mjs`、`lib/proof-intent.mjs`，客户端 `client.js::proofFeedbackSummary`）：

1. **目标约定不变**：当前目标 = 第一个未完成目标 = 「当前目标 1/N」（`goals[0]`）；后续 `goals[i]` =
   「目标 (i+1)/N」。**不做目标切换、不做批量多步执行**（已知边界）：一次提交只做当前目标的一步；
   目标 2 要等目标 1 闭合后才是当前目标。
2. **跨目标守卫 `crossGoalGuard(instruction, goals)`（纯函数，先于翻译器/内核）**：句子出现明确构造子
   信号 `Or.inr` / `Or.inl` / `取右支` / `取左支`（`右支证/写/用` 等）/ `And.intro`，前面带
   `不要/别/不用/不是/不能/无需/避免…` 的否定提及跳过；**后置否定**（`Or.inr 不行，应该用 Or.elim h` /
   `Or.inr 用不到这儿`）也不算计划。`And.intro` 在当前目标（`intro` 剥箭头后）是析取式、或可经 `intro`
   变成析取式时**不拦**（`intro → Or.inr → And.intro` 是同目标后续多步，如「intro h，右半部分是一个
   And，用 And.intro」）。用 `goalHeadKind` 剥 `x ∈ (fun x => BODY)`
   与（句子/字面 tactic 带 `intro` 时）顶层 `→`，看当前目标顶层是否 `∨`（Or.*）或 `∧`（And.intro）；
   `¬`/`→`/`∧`/`↔`/`=`/`∀`/`∃` 可判，**membership / `∪` 等集合缩写算不确定 ⇒ 不守**（交翻译器/内核）。
   当前目标明显不是所需形状时：看后面哪个目标（允许先 `intro` 再剥一层或多层）符合 ⇒
   `kind:'other-goal'`、`otherIndex:k`；没有 ⇒ `kind:'not-this-goal'`。命中后**不调翻译器、不判内核、
   不写 `proof_body` / `history`**；只顺带记一条 `goal-mismatch` reject 到 ephemeral
   `proof_last_reject`（内核没被调用，如实标注；后续「为什么错」/consult `why` 据此说明「这一步与
   当前目标对不上…」；`proof-save` / `proof-rewind` 清掉它；reject 的 `step` = 显式字面原文
   （`apply Or.inr`）/ 自然语言触发词（`Or.inr`），诊断 message 用触发词照原话点名，便于
   「为什么错」引用），回 `status:'note'` 目标卡
   （`draft`/`lastInput` = 原句，`consult:{kind:'meta'}` ⇒ chip「只读说明」）；`goalGuardNote` 说明：
   没有写盘、仍停在第 stage 步/剩余 N 个目标、当前目标 1/N 的文本且不是析取/合取、触发词属于目标
   k/N（若目标 k 需先 `intro` 后才是析取/合取则点明）、若句里带 `intro` 则说明**整句都没有执行**
   （避免把目标 k 的证法套到目标 1）、出路先证完目标 1/N（或先 `撤销一步` 回到上一步 / 改成当前目标
   的一步）再写目标 k/N；**绝不出现「请下一步继续」**。`not-this-goal`（没有目标匹配）时提示「若先
   `intro` / `apply Or.inr` 等能把它变成析取/合取式，先做那步再写；否则换一步」。阶段 4 的字面 `apply Or.inr`
   与自然语言 `接着证明Or.inr` 同被拦下
   （说明当前目标 1/2 不是析取、`Or.inr` 是目标 2/2 先 `intro` 后的证法）。未命中的 `intro h`、
   `intro x 然后 constructor` 保持旧行为；`apply Or.elim h`（用假设分类讨论）、模糊措辞（`右边那支
   先放一放`）、后置否定（`Or.inr 不行，应该用 Or.elim h`）与析取目标上的 `And.intro` 多步计划
   （`intro h，右半部分是一个And，用 And.intro` / `用 Or.elim h 分情况，右支用 And.intro`）不误伤。
   **B2（NL 同目标计划）**：最后只剩 `P → (Q∨R)` 这类目标时，自然语言「接着证明 Or.inr」不拦
   （交翻译器补 `intro`；只有显式字面 `apply Or.inr` 未 `intro` 时才给「先 `intro`」解释；
   stage 3/4 的 `intro` 后仍是 `¬A x`、不变成析取 ⇒ 仍拦）。后置否定（`Or.inr 不行，应该用
   Or.elim h` / `Or.inr 用不到这儿`）不算计划；`Or.inr 是干嘛的` 按评论只读 note。
3. **翻译器自己翻出错目标步**：句子没有明显 Or/And 字样、翻译器仍给出 `apply Or.inr` 被内核拒时，
   rejected 路径保留内核诊断并把 `proof_last_reject` 写入（照旧），但 note 换成同一段守卫解释
   （不再是通用重复/失败文案），`quiz_meta.goalGuard = {kind, trigger, otherGoal}`。
4. **多动作单步的 partial note**（原条件不变：非显式 tactic、非完成请求、`hasMultipleClauses`、
   step ≤1 顶层语句）：`partialNoteOf(instruction, step, note, context)` 返回 `{note, partial}`（旧
   `withPartialNote` 保留为字符串形式）：
   - N=1：保持 #353 原文 `（本步只做了其中的一步；其余请下一步继续）`，仍标 `partial:true`；
   - N>1、翻译器 note 未提剩余：`（本步只做了其中的一步，作用于当前目标 1/N；其余请下一步继续
     ——若它们属于后面的目标，需先完成当前目标 1/N）`；
   - N>1、note 已提剩余（命中旧 `PARTIAL_NOTE_RE`）：追加 `（本步作用于当前目标 1/N；其余若属于
     后面的目标，需先完成当前目标 1/N）`；
   - 接受卡 payload 增 `partial:true`；`quiz_meta` 增 `partial:true` 与 `goals:{current:1,total:N}`
     （`goals` 只在 N>1 时出现）。
5. **元问题 `metaEdit` / `metaCapability`**（`analyzeInstruction`）：`metaEdit`（这个能改吗/能撤销吗/
   可以改吗/怎么改/怎样改/能重来吗/改不了吗/不能改吗/改一下可以吗/能改一下吗/能回到上一步吗/
   能回到第3步吗/为什么我改不了…）、`metaCapability`（一次能走多步吗/一次只走一步吗/一次能走几步/
   谁限制的/一次只能走一步吗/现在一次就能走一步 tactic 吗？谁限制的？…）都 `kind:'question'`
   （只读、永不写盘；同时命中时按能力问题回答）。`改` 后接 `成/写/为`（`可以把 h 改成 … 吗`）
   不误判成元编辑（仍走 check/next/why）。
   `stepFlow` 在任何 tactic/翻译器/advisor 之前转 `consultReply`：卡内路径与聊天框短口令路径都回
   `consult.kind:'meta'`（chip 只读说明）、`quiz_meta = {outcome:'note', source:'consult',
   intent:'question', action:'meta-edit'|'meta-capability', consultKind:'meta',
   questionKind:'meta-edit'|'meta-capability', ...}`（#361 的题目/定理元问题仍是 `action:'meta'` /
   `questionKind:'meta'`）；0 翻译 / 0 advisor / 0 写盘。`editMetaNote` 回答：「能改」；当前停在第
   stage 步 + 当前目标 1/N（引 goal 文本）；改上一步 = **在卡片输入框或聊天框发 `撤销一步`** 回到第 N-1 步
   （也可发 `回到第 K 步`），再重新提交；整题重来 `重做这题`（先确认）；**普通证明卡没有撤销按钮**
   （#318 已移除；stale 卡才可能带【回到第 N 步】）；**一次只执行当前目标的一步是快路径单步
   约定，不是内核限制**；跨目标多步计划不会自动执行；同一句里若带跨目标计划（`接着证明Or.inr。…
   这个能改吗`）说明它属于目标 k/N、不是当前目标 1/N 的下一步；同一句里若还带动作，说明「提问
   不执行动作；去掉问句再单独提交」；都明确「没有写盘」。
6. **短口令 / 卡片输入框的撤回与重置**：① 聊天框（`proof-intent.mjs` + `quiz-proxy.mjs::fastFromIntent`）：
   整句短口令 `这个能改吗`/`能撤销吗`/`可以改吗`/`怎么改`/`一次能走多步吗`/`现在一次就能走一步
   tactic吗？谁限制的？` 在 live 证明上 → `consult` action `meta-edit` / `meta-capability`
   （`fast.instruction` 带原句）；**closed / 无证明 / 长句 / `这个假设能改吗` 这类非口令句仍交模型**
   （白名单不变，live-only）。② 卡片输入框（`proof-flow.mjs::stepFlow` 开头 `parseCardRewind`，与
   composer 同语义）：`撤销`/`撤销一步`/`回到上一步`/`回退`/`退回上一步`/`后退一步`/`回退一步`/`undo` →
   回退一步；`回到第 N 步`/`回到 N 步` → 回退到第 N 步；`回到最初`/`重来`/`重新开始`/`重做这题`/
   `从头开始`/`重新做这题`/`重来一次` → 重置（`stage:0, confirm:true`；body>2 先出确认卡，短 body
   直接重置）；尾部标点忽略；`撤销闭合` 仍只走 closed 路径 / 聊天框。回退走 `proof-rewind`（清
   `proof_last_reject`），阶段 4 发 `撤销一步` 回阶段 3。
7. **反馈摘要**（`client.js::proofFeedbackSummary`）：`goals.length > 1` 时 `结果：<status>（阶段 N，
   当前目标 1/N，剩余 N 个）`；`payload.partial === true` 在 `diag：N` 之后追加 `；partial=1`；
   单目标/无 goals 的卡（closed/skipped/旧卡）保持旧格式。摘要仍只含元数据（不含题面/诊断正文）。
8. **翻译器 prompt**：规则 1 改为按「当前目标 1/N」推进 + **不得把后面目标（目标 2/N…）的动作套到
   当前目标**（当前目标不是析取却要 `Or.inr`、不是合取却要 `And.intro` 等 ⇒ `step` 回空、note 说明
   属于哪个目标、需先完成当前目标）；规则 4e 增加「只有其余动作仍属于当前目标 1/N 时才说『下一步
   继续』；属于后面目标要明说目标 k/N 并先完成当前目标」。
9. **日志 / meta**（`decisions.jsonl` 的 `proof` 字段）：守卫打 `proof-goal-guard id=… trigger=…
   current=1/N other=k stage=S`，`quiz_meta = {outcome:'note', source:'goal-guard',
   intent:'cross-goal'|'wrong-target', attempts:0, goals:{current:1,total:N}, otherGoal:k?}`；
   accepted 带 `goals:{current:1,total:N}`（N>1）与 `partial:true`；元问题如上。

**判据**（真内核；`SOKONANODA_BIN=<release 二进制> node dsh/plugins/sokonanoda-dsh/test/run.mjs`，本轮实测计数见 [README](../README.md) 测试节）：
`test/proof.test.mjs` 新增 `#363 pure`（goalHeadKind / crossGoalGuard / goalGuardNote / editMetaNote / partialNoteOf + `parseCardRewind`；含后置否定 2 条与析取目标 `And.intro` 4 条防误伤）+
服务级 4 条（阶段 3 原句 + 带 `这个能改吗`；守卫记 `goal-mismatch` reject + 后续 `为什么错` 解释「与当前目标对不上」；单动作 `intro h` 回归；
阶段 4 字面 `apply Or.inr` / 自然语言计划 / `这个能改吗` / 计划+元问题；卡片输入框 `撤销一步` 回阶段 3 并清 reject + composer `撤销一步` 回阶段 3；
两目标兼容多动作 partial；翻译器错目标 `apply Or.inr` rejected 带 `goalGuard`；聊天框短口令只读 meta）；`test/proof.test.mjs` 另加 `#363 fakeflow`（最后反向目标 NL `接着证明 Or.inr` 交翻译器补 intro /
字面 `apply Or.inr` 仍给目标解释 / 后置否定不拦）；`test/proof-intent.test.mjs` 补 14 条短口令（TABLE）
（`这个能改吗`/`能撤销吗`/`可以改吗`/`怎么改`/`改一下上一步吗`/`能不能撤销上一步`/`一次能走多步吗`/
`现在一次就能走一步tactic吗？谁限制的？`；live 路由 / closed·无证明交模型 / 非口令句 `这个假设能改吗`
不误判）；`test/client.smoke.cjs` 新增两目标反馈摘要（阶段 N + 当前目标 1/N + 剩余 N 个；
`partial=1`；单目标旧格式不变；note 卡 chip 只读说明 + `data-consult-kind="meta"`）；`test/host.test.mjs` 新增 1 条（多动作卡片提交走证明快路径 +
`这个能改吗`/`一次能走多步吗` 在 live 被拦截、closed/无证明/非口令句交模型）；`test/proof-smart.test.mjs` 跑既有回归。真机 Before/After 证据：
`reports/2026-12-28-proof-multi-goal/`（Before `76860770` vs After 本轮提交（行为提交 `6a4c0abf` +
守卫收窄 `b95d5231` + 复核收窄 `c5ec96fd`；确切修订见该目录 README）；同场景、1440×1000、
zh-CN light、真实 DSH Web + Chrome CDP + mock LLM；`README.md` 场景表 + `capture.mjs` + `before-*`/`after-*` 截图 + `before-verify.json`/`after-verify.json`；
10 场景 a–j（Before/After 各 10 场景 + 对照断言）、断言计数与修订链以该目录 README / verify 为准
（实测全 ✓、`failures=[]`；`token=` 0 次）。

**已知边界**：① **不做目标切换 / 不做批量多步**：目标 2 只能在目标 1 闭合后成为当前目标；跨目标计划守卫只给只读说明，不自动排队执行。
② 守卫是**启发式形状判断**：`Or.inr`/`Or.inl`/`取右支`/`取左支`/`And.intro` 之外的构造子写法、以及 `x ∈ A ∪ B` 这类 membership 缩写不守
（不置信 ⇒ 交翻译器/内核）；`intro` 剥箭头只看顶层，复杂目标仍可能由内核给出真实诊断。③ 非 Or/And-intro 的跨目标计划（例如目标 2 也是
`unfold`/`apply`）不触发守卫，靠翻译器 prompt 规则 1/4e + 翻译器自觉。④ 元问题只识别封闭的编辑/能力问法；自由提问仍走原 `check`/`why`/`next`/`meta`
consult 或主模型；聊天框短口令 live-only（closed/无证明交模型）；卡片输入框的撤回/重置口令只认整句短口令（尾部标点忽略），带动作的长句仍按自然语言步骤走。
⑤ 守卫**只**写 ephemeral `proof_last_reject`（`goal-mismatch`，内核未调用；供 `为什么错` 解释，`proof-save`/`proof-rewind` 清），不写 `proof_body`/
stage/history/进度；元问题不写 state/history/reject；`proof_pending_suggestion` 仍是 ephemeral 元数据；普通卡没有撤销按钮（#318）。
⑥ 测试/真机证据以 **N=2** 两目标为主（N=1 由 `#363 pure` / `#363 fakeflow` 覆盖）；N≥3（如阶段 5 `apply Or.elim h'` 后 3 个目标）
沿用同一 `1/N` 逻辑（守卫/反馈摘要用 `total=N`），未单独真机采集；真机证据的 translator 是确定性 mock（按指令生成），
翻译器自己翻出 `apply Or.inr` 被拒的 `goalGuard` 路径由服务测试覆盖。
