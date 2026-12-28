# 证明卡「聪明一档」：A 状态感知意图路由 + B 自然语言步骤可靠性 + C 目标导向助教层（#357）

> 设计先行 + as-built。对应 issue #357；前置 #353（PR #354）与 #355（PR #356）已完成，
> 本文件只记录本轮增量与契约。实现顺序：A → C → B（C 的 advisor 被 B 复用）。
>（原计划另立独立 design 文档 `proof-fastpath-smart`；`docs-lint` 的设计类字节余量只剩 23 B、
> 新设计文档默认 ≤150 行且需登记预算/过期表，故按仓库 docs 纪律落在插件 docs 子目录，并在
> `proof-track.md §10.12` 留摘要与指针。）

## 0. 硬原则（不变）

- **一套状态**：引擎 state（`quiz/default.json`）是唯一真相；Host / quiz service 不持有第二套证明状态。
- **一个判据**：内核 `soko query state` / `soko grade --json` 是唯一判官；advisor / 翻译器只出候选。
- **显式动作**：自由聊天不自动当证明步骤；步骤只从 `> <id> · 提交这一步` tag 或显式动作按钮进入。
- **不读 `solution`、不写工作区、不抢答、不剧透**；候选只来自当前 goal + binders。
- 旧 tag / 旧卡片兼容；`crates/**` 不动。

## 1. 方案 A：状态感知的意图路由（`lib/proof-intent.mjs`）

**一份纯函数，Host 与 service 共用**：`factsOfState(state)` 从引擎 state 抽出路由事实
（`proofLive` / `proofStage` / `lastClosed` / `pendingQid` / `pendingQidAnswered` /
`lastCardWasProof` / `proofPendingSuggestion` / `lastProofReject`）；`classifyIntent(text, facts)`
只认一份**封闭短口令白名单**，其余一律 `kind:'chat'`。显式 `> <id> · …` tag 在更早的
`parseProofAction` / `classifyProofFast` 里判掉（tag 是协议，不是自然语言猜测）。

**调用链**：
- Host：`index.js::readQuizFacts` 读一次 state → `decideFast(options, core, {codeIssued, proofIssued, quizOpen, facts})`
  → `core.classifyFast('quiz-auto', text, facts)`（兼容：只传旧布尔量的调用方由 `factsFromExtras` 合成最小 facts）。
- Service：`quiz-proxy.mjs::handleChat` 先算 fingerprint → 读 state → `classifyFast(model, lastUserText, facts)`
  → `fastFromIntent` 映射成 `fast` 动作 → `cardFastReply` / `fastReply`。
- 两边同句同 state 得到同一路由（`test/proof-intent.test.mjs` 对拍）；Host 负责「拦不拦」，
  service 权威决定动作。

**状态表**（`在飞` = `issued_proof` 且 `proof_done` 非真；`待答` = `issued_qid` 且 history 无该题）：

| 用户说 | 在飞 + 待答 | 在飞 + 无待答 | 已闭 + 待答 | 已闭 + 无待答 |
|---|---|---|---|---|
| `继续做题/继续/开始做题/继续练习/继续答题/接着做题/继续做/继续练` | 回待答题卡（note 追加「证明进度已保留在第 N 步；做完这题说『回到证明』可继续」）；不推进/不跳题/不碰证明 | 恢复证明 goal 卡（不 advance） | 回待答题卡 | 下一道选择题（advance） |
| `下一题/下一道` | 重发待答题卡（不推进） | 下一道选择题；`--no-proof` 保留在飞证明 | 待答题卡 | 下一道选择题 |
| `换一题/换一道/再来一题/再来一道` | 跳过待答题（记 `skipped`）、下一道选择题；保留在飞证明 | 下一道选择题；保留证明 | 跳过待答题出下一道 | 下一道选择题 |
| `退出证明/先做选择题/回去做选择题/做选择题` | 同「下一题」（待答题卡） | 下一道选择题；保留证明 | 待答题卡 | 下一道选择题 |
| `回到证明/继续证明/回到证明题/看证明` | 恢复证明 goal 卡（第 N 步） | 恢复证明 goal 卡 | 若 `last_proof_close` 存在 → closed 卡（带【撤销闭合】） | 同左；无闭合记录 → 交模型 |
| `换题`（纯文本） | 卡片来源：`last_card==='proof'`（或旧 state 回退到在飞/已闭）→ **proof-swap**（跳过在飞证明、发下一道未做证明题）；否则 `force-next-choice` | 同左 | 同左 | 同左；无会话/无证明 → 交模型 |
| `换一道证明题/换一道证明/换证明题` | proof-swap（跳在飞证明 → 下一道证明题） | 同左 | 下一道证明题（不把已闭证明改回 skipped） | 同左 |
| `证明题` | 走旧 `PROOF_START_RE`：当前在飞则 resume、无则下一道 | 同左 | 下一道 | 下一道 |
| `提示/给点提示/给个提示/来点提示/看提示/提示一下/提示下` | **proof-hint**（课程 hints + 折叠 advisor 一步；0 翻译） | 同左 | 交模型 | 交模型 |
| `下一步` | **proof-consult next**（只读） | 同左 | 交模型 | 交模型 |
| `检查/证完了吗/还差什么/还差几步/完成了吗/…` | **proof-consult check**（只读；不写盘） | 同左 | 只读 closed 卡（带【撤销闭合】） | 只读 closed 卡 |
| `为什么错/哪里错了/上一步错在哪/…` | **proof-consult why**（读 `proof_last_reject`；只读） | 同左 | 交模型 | 交模型 |
| `撤销/撤销一步/回到上一步/回退` | proof-rewind 到 `max(0, body.length-1)`（0 步→初始证明卡） | 同左 | **proof-reopen**（= 撤销闭合，回到 `last.stage-1`） | 同左；无 close 记录→交模型 |
| `回到第 N 步/回到 N 步` | proof-rewind 到 N（clamp） | 同左 | proof-reopen 到 N（clamp `min(last.stage, len(body))`） | 同左 |
| `回到最初/重来/重新开始/重做这题` | 若 `body.length>2` → **confirm 卡**（按钮 `> id · 回到第 0 步`）；否则直接 rewind 0 | 同左 | **confirm 卡**（按钮 `回到第 0 步` / `撤销闭合`）；确认后 reopen 到 0 | 同左；无 close 记录→交模型 |
| `撤销闭合/回到闭合前` | 交模型 | 交模型 | **proof-reopen**（默认 `last.stage-1`） | 同左 |
| `确认/用这个/按建议来/好，就它/就按这个来/…` | pending 建议匹配当前 proof+stage → **confirm**（作为字面步提交，0 翻译）；否则 consult next | 同左 | 交模型 | 交模型 |
| 自由提问/聊天/评论/字母/题号 tag | `chat`（主模型） | `chat` | `chat` | `chat` |

**路由细节**：
- 短提示命令的边界（#315 → #357）：证明在飞时短提示走 `proof-hint`；`给点思路 / 给些提示`
  与其它开放式 explain 仍交主模型（Host `decideFast` 在 `facts.proofLive` 时继续拦 `explain`）。
- `继续做题` 与 `下一题` 的分野：无待答题时前者**恢复在飞证明**，后者**出下一道选择题并保留证明**；
  `换一题` 还额外跳过待答题并记 `skipped`。`cardNextFlow` 按 intent 选 `advance` 与
  `--no-proof`（`--no-proof` 同时抑制证明恢复与证明穿插；证明在飞时选择题轨道永不 advance 证明）。
- `换题` 修复（旧 latent bug）：以前 `proof-next` 带同一 `--id` 会把同一道证明重开；现在
  live 时先 `mark-proof --skipped` 再 `proof-next`（无 `--id`）发下一道未做未跳过的证明题；
  已闭合的证明**不会**被改成 skipped，也**不会**被重新签发。
- 门控：Host `decideFast` 对 `proof-*`：`proof-step/proof-hint/proof-skip` 要求 `proofLive`；
  `proof-next/proof-switch` 是显式开局（总是放行）；`proof-consult/proof-reopen/proof-resume/proof-rewind`
  允许 live 或已闭（reopen 由 flow 再查 `last_proof_close`）；`next` 需 `START_ONLY_RE` /
  `priorStart` / `quizOpen` / 证明态之一（裸 `继续`、裸 `换题` 在空会话仍交模型）。
- `last_card`（引擎新字段）：`next` 写 step kind（`question/proof/...`），`proof-next` /
  `mark-proof` / `proof-rewind` / `proof-reopen` 写 `proof`，`code-next` 写 `code`；供纯文本
  `换题` 判断「最近卡是不是证明卡」（旧 state 无该字段时回退到在飞/已闭证明）。
- 日志：`quiz_meta` 带字符串 `intent`（`continue`/`next-choice`/`proof-swap`/`consult`/`literal-step`/
  `single-step`/`completion-claim`/`imperative-complete`/`confirm`/`reset`/`reopen`/…）与
  `action`/`reason`/`confidence`；Host `decisions.jsonl` 的 fast 行同时写顶层 `intent` 与 `proof: quiz_meta`。

## 2. 方案 C：目标导向助教层

### 2.1 `lib/proof-advisor.mjs`（纯函数 + 一次批量内核验证）

- `generateCandidates({goals, binders, body, instruction})` → ≤24 个确定性候选（只看当前目标 + binders）：
  - Π/∀ 假设结论与目标结构相同 → `exact h <局部实参>` / `apply h <局部实参>`（1–2 个参数，按参数类型从局部 binder 选；如 `hwc' : (a : α) → r (w a) (c a)` + `a : α` → `exact hwc' a`）；
  - 类型与目标相同的假设 → `exact h` / `apply h`；
  - 合取假设（仅当某一半结构上就是目标）→ `exact/apply And.left|And.right h`（`∃ … ∧ …` 不会被误拆）；
  - 目标是 ∀/命名 Π/箭头 → `intro <fresh>`；目标是 `∧` → `constructor`；目标 `x = x` → `rfl`；目标是 `False` 且有 `¬…` 假设 → `exact h`；
  - 箭头假设尾部结论 = 目标 → `apply h`（可能留子目标）。
  - 排序：指令点名的假设优先（`mentions`）> closing 家族 > 家族分 > 生成序。
- `buildBatchProof(exercise, body, candidates)`：把候选合成为**一个**合成文件（同一模板头 + 唯一
  `theorem _soko_cand_<i>`，每个块 = 已接受 body + 候选 + 末尾 `sorry`）；`verifyCandidates`
  一次 `soko grade --json`：`decl.checked` → `closes:true`；本块零 diagnostic → 有效但未闭；
  本块有 diagnostic → 丢弃；块外（头/解析）诊断或批量失败 → 返回 `[]`（宁可不给，不给错）。
- 缓存（`proof-flow.mjs` 内）：按 `proofId + bodyLen + bodyHash + goals` 的 LRU（24 条 / 60s）
  复用同一步的批量结果；`consult`/`hint`/`step` 同 stage 只编译一次。
- 不做（v1 边界）：`∃/∨` 构造、`unfold` 候选、`have` 候选、`apply` 带前提链的复杂组合；
  漏报不影响既有翻译器/提示，不阻塞。

### 2.2 流程（`lib/proof-flow.mjs`）

- **`consultReply` / `consultFlow`**（`下一步` / `检查` / `为什么错`）：
  - `next`：`还差 N 个目标（当前目标：`g`）。可选下一步：`step`（这一步可以闭合 / 可能还留子目标）——why`；
  - `check`：`还差 N 个目标…；证明还没闭合。`（若有最近被拒：提示「为什么错」）；可附 suggestion；
  - `why`：读 `state.proof_last_reject`（同 proof + 同 stage）→ `summarizeReject` 人话解释 +
    短诊断（≤3 条）+ 可附 suggestion；无记录时说明「最近没有拒绝记录；当前还差 N 个目标」；
  - **只读**：不改 proof body / history / done / stage；只可写一条 ephemeral `proof_pending_suggestion`
    让随后输入的「确认」可用。已闭合时返回只读 closed 卡（带【撤销闭合】）。
- **`hintFlow`**：课程 hints 在前；advisor 候选放在 `suggestion` + `hintSuggestionFolded:true`，
  客户端折叠在 `<details data-hint-suggestion="1">` 里（先按课程提示想；需要时展开）。0 写盘。
- **`resumeFlow`**（`回到证明`）：live → 恢复 goal 卡（注「已回到证明（第 N 步…）」）；已闭 →
  只读 closed 卡（带 reopen）；不 `issue` 已闭证明。
- **`reopenFlow`**（`撤销闭合` / 已闭的 `撤销/回到第 N 步` / `重来→回到第 0 步`）：调用引擎
  `proof-reopen`；成功后按 `stage` 返回 open goal 卡（stage 0 → 初始 proof 卡），note
  「已撤销闭合，回到第 N 步；可以重新提交或继续写…」；无 close 记录 → note 说明（不写盘、不抛错）。
- **`confirmSuggestionFlow`**（输入「确认/用这个」）：`proof_pending_suggestion` 匹配当前 proof+stage
  → 以字面步 `stepFlow(..., {advisor:true})` 提交（0 翻译、0 重试）；不匹配 → consult next 重新给建议。
- **`rewindFlow`**：live → 现有截断语义；`confirm`（自然语言重来/重做这题）且 `body.length>2` →
  `confirm` 卡；已闭 → 转 `reopenFlow`（`重来/重做这题` 先给 confirm 卡，按钮发 `回到第 0 步` /
  `撤销闭合`）。
- **`closedProofReply`**：`提交/提示` tag 落到已闭证明时只读返回 closed 卡，绝不 `proof-next --id`
  重开/清空 body。

### 2.3 引擎（`courses/set-theory/knowledge/engine.py`）

- 新 state 字段（全部可选、单对象、`new_state` 默认 `None`，旧 state 由 `load_state` 补齐）：
  - `last_proof_close: {proofId, body:[...], stage, at}`：`mark-proof --solved` 在清 `proof_body`
    **之前**记录（只保留最近一次；`--skipped` 不写不覆盖）。
  - `proof_last_reject: {proofId, stage, instruction, step, diagnostics:[{code,step?,line?,message,hint?}], at}`
    （≤3 条诊断，message ≤400，hint ≤600，instruction ≤300，step ≤400；不写 history/进度/body）。
  - `proof_pending_suggestion: {proofId, stage, suggestion:{step,why,closes,family,source}, at}`。
  - `last_card: 'question'|'proof'|...`。
- 新命令：
  - `proof-reopen --state --proof [--stage N]`：要求 `proof_done[proofId]===true` 且
    `last_proof_close.proofId===proofId`，否则 `{ok:false,error:"没有可撤销的闭合记录"}` rc 1；
    默认 target `last.stage-1`，clamp `0..min(last.stage,len(body))`；删除 `proof_done[proofId]`、
    从 `proof_skipped` 移除、删除**最近一条** `qid==proofId && decision=='mark-proof' && solved` 的
    history（不重复计进度）；恢复 `issued_proof`/`proof_body`/`proof_stage`，**保留**
    `issued_qid`/`issued_at`；`last_proof_close=null`；输出 `{ok:true, proof, stage, body, reopened:true}`。
  - `proof-record-reject --state --proof [--stage N] [--instruction ...] [--step ...] [--diagnostics JSON] [--clear]`。
  - `proof-pending --state --proof [--stage N] [--suggestion JSON] [--clear]`。
  - ephemeral 失效：`proof-save`/`proof-rewind`/`proof-reopen`/`mark-proof` 清空两条；`proof-next`/`next`
    仅在记录与当前 live proof + body 长度不匹配时清空（同 stage 的 `issue` 不丢「为什么错」/「确认」）。
  - `cmd_state` 增 `lastProofClose`（不含 body）/`proofLastReject`/`proofPendingSuggestion`/`lastCard`。
- 后端桥（`learn/server.py` `do_engine` + `learn/worker.py`）同步放行三个新命令；`--stage` 严格整数
  （`0` 合法、缺省为 `None`、非整数 400）。

### 2.4 客户端（`client.js`）

- 新属性/选择器：
  - 建议块：`[data-suggestion="1"]`（根，`data-suggestion-closes="1"` 当闭合）、
    `[data-suggestion-step="1"]`（Lean 高亮 + 原文 step）、`[data-suggestion-why="1"]`、
    `button[data-action="proof-use-suggestion"]`（文案 `确认闭合` / `用这一步`，`data-suggestion-index`、
    `data-closes`）；点击发 `> <id> · 提交这一步\n<step>`（字面通道，0 翻译）。
  - 提示折叠：`details[data-hint-suggestion="1"]` + `summary`（「可选下一步（1 步）· 先按课程提示想；
    需要时展开」），内部同一建议块；只在 `hintSuggestionFolded===true` 时折叠。
  - 闭合卡【撤销闭合】：`button[data-action="proof-reopen"]` + `data-reopen="<N>"`（文案 `撤销闭合`/
    `Undo close`，title「回到闭合前一步（第 N 步）…」）；位置在【继续做题】之后、【换题】之前
    （`['proof-continue','proof-reopen','proof-swap','proof-feedback']`）；仅在服务端给
    `reopen`/`canReopen` 时出现，旧闭合卡无此字段→不显示死按钮；点击发 `> <id> · 撤销闭合`。
  - 确认卡（`status:'confirm'`）：chip「请确认」；无输入框/提交/提示；`confirm.actions[]` 渲染为
    `button[data-action="proof-confirm"]` + `data-confirm-tag`，点击发 `> <id> · <tag>`。
  - Consult 卡：chip 按 `consult.kind` 显示 `下一步建议`/`检查结果`/`为什么错`（提示卡显示 `课程提示`）；
    head 带 `data-consult-kind`；`.dslc-consult` 根带 `data-consult-kind`，`[data-consult-explanation]`
    （仅当 note 未含解释）、`[data-consult-last-reject]`（上次被拒 step）；`consult.goals` 作为无
    `payload.goals` 时的目标回退。
  - 闭合来源：head 带 `data-close-origin="claim"|"imperative"|"confirm"`（普通翻译/字面闭合无该属性）。
  - `hasPartialCardContent` 认 `suggestion`/`consult`/`confirm`（流式预览不闪骨架）。
- 新 zh/en locale keys：`proofReopen(+Hint)`、`proofUseSuggestion(+Hint)`、`proofConfirmClose`、
  `proofHintFoldSummary/Hint`、`proofConsultNext/Check/Why`、`proofHintCard`、`proofConfirmHint`、
  `goalStatusConfirm`、`proofLastRejectLabel`（zh/en 对齐由 smoke 测试强制）。

## 3. 方案 B：自然语言 → 证明步骤的可靠性

### 3.1 `lib/proof-instruction.mjs`（纯函数）

`analyzeInstruction(text, {goals, binders})` → `{kind, question, completionClaim, imperativeComplete, mentions, clauses}`：
1. `question`（问号/吗/呢/为什么/怎么/如何/是不是/能否/可以吗/…，且不是「帮我/请/麻烦/能帮/可以帮」请求句）；
2. `completionClaim`（已经证完/已经在条件里/这就证完了/剩下的就是/还差最后一步/显然成立/…）；
3. `imperativeComplete`（收尾/证完/闭合/做完/完成/搞定/结束/「用…来/收尾」/「按…来」/裸「提交」）；
4. `comment`（无任何动作线索，如「这个假设很强」「等一下」）；
5. `single-step`（其余有动作线索的指令）。
`summarizeReject(reject, goals)`：拒绝码 → 人话模板（`tactic-missing-arg` / `elab-unknown-identifier` /
`elab-implicit-argument-unsolved` / `elab-tactic-failed` / `over-answer` / `subset-*` / `eq-cases` /
`cases-non-hyp` / `rfl-term` / `at-local`）+ 剩余目标数 + 短诊断。

### 3.2 Close policy（`proof-flow.mjs::stepFlow`）

- `question` → 只读 consult（`why`/`next`/`check` 按问句关键词）；**不调用翻译器、不写盘**。
- `comment` → note 卡说明「不像可提交的一步」；不翻译、不写盘。
- `completionClaim` → 先跑 advisor：
  - 有已验证闭合候选 → **0 翻译直接闭合**（`source:'advisor'`, `closeOrigin:'claim'`,
    `closePolicy:'claim'`, `reopen=stage`）；note「证明闭合！你说「…」——<why>；已追加：`step`（已验证；0 次翻译）。
    可按【撤销闭合】回到第 N 步，或【继续做题】。」；
  - 没有闭合候选 → 不写盘；note「听着像可以收尾，但当前目标下我没找到一步闭合的写法（当前目标：`g`）；没有写盘。」
    + 有非闭合已验证候选则展示为 suggestion（并记 pending 供「确认」）；否则提示看提示/自己写。
- `imperativeComplete` → 有闭合候选且（指令点名了对应假设 或 只有唯一闭合候选）→ 0 翻译闭合
  （`closeOrigin:'imperative'`）；多候选且未点名 → 交翻译器在候选中选。
- `single-step` → grounded 翻译器；`advisor` 候选（含「闭合/留子目标」与 why）与指令类型写进
  prompt；翻译器返回 `{step,note,plan?,evidence?}`（旧 `{step,note}` 兼容）。
- 仍保留既有预检（`tactic-missing-arg`、`over-answer`、`@`/`rfl`/`cases` 限制）、自查重写
  （MAX_REPAIRS=2、90s 预算、同一步/同一 candidate 不重试）、stale 短路（先于一切拒绝处理）。
- 拒绝路径（字面预检 / 字面内核拒绝 / 翻译器重写耗尽 / 重复步）：
  1. 写 `proof_last_reject`（`proof-record-reject`，同 stage；`proof-save` 接受后自动清）；
  2. `coachSuggestion`：重新生成并批量验证候选，过滤掉**刚被拒的同一步**与已在 body 里的步
     （避免诱导重复），取排序第一 → 卡片 `suggestion` + 写 pending；
  3. note 追加「也可以点【确认闭合/用这一步】试下面这条已通过内核验证的写法：`step`。」；
     显式 tactic 仍不被自动改写（只有用户点击/输入「确认」才提交）；stale 卡仍优先。
- 字面通道 `exact hwc’ a` 归一化保持原行为；**「确认」提交**走字面步、`intent:'confirm'`、
  `source:'advisor'`、闭合 note「已用已验证的一步收尾：`step`（0 次翻译）…」。

### 3.3 输入归一化（§5.5）

- `normalizeProofInput`（#355）：只映射四个弯引号（`‘’`→`'`、`“”`→`"`），用于 instruction 原句。
- `normalizeProofTactic`（#357 新）：在弯引号基础上再映射固定表的全角 ASCII 标点/符号
  （`（），：；＝　【】｛｝`）并去零宽字符（`U+200B–200D`、`U+FEFF`）；**不动数学符号**
  （`∀ → ∧ ∨ ∃`）。
- 只对「字面 tactic」和「翻译器 step」套全角表；自然语言 instruction 保持原句用于 note/分析/prompt
  （translator prompt 收到的是弯引号归一化后的原句）。字面通道判定 `looksLikeExplicitTactic(normalizeProofTactic(raw))`。

### 3.4 日志（§5.7）

`quiz_meta`（→ `decisions.jsonl` 的 `proof` 字段 + Host 顶层 `intent`）：
`{outcome, stage, attempts, literal?, intent, source: 'literal|advisor|translator|consult|hint|reopen|resume|rewind|confirm|note', closePolicy?, closeOrigin?, consultKind?, action?, candidates:{generated,verified,closes}, suggestion:{offered, step?, closes?}, staleStep?, reopened?, ...}`。
advisor 每次运行/缓存命中另记 `proof-advisor id=… generated=N verified=M closes=K ms=… cache=0|1`。
目标：字面/advisor 短路 ≤2s（含内核）；`next/consult/hint` ≤2s（同 stage 缓存命中时 ~0.5s）；
NL 翻译 p50 ≤8s / p95 ≤30s（90s 预算）。

## 4. 测试与证据

- `test/proof-intent.test.mjs`：11 个测试（34 条命令 × 4 状态表驱动 = 136 行 + 聊天/字母/标签不误判、标点/全角变体）
  + Host/service 同句同 facts 对拍。
- `test/proof-smart.test.mjs` + `test/fixtures/proof-smart/cases.json`：真内核 + 假翻译器 eval 语料
  （22 条真实场景 + 1 条 `/g` 正则 `lastIndex` 回归：完成声明、问题不写、裸 exact 建议、为什么错、确认、换题、
  撤销闭合、多子句 partial note、over-answer、显式 tactic 不被改写、归一化、grounded translator…）。
- `test/proof-next.test.mjs`：真服务+真引擎的 A/C 回归（继续做题/下一题/换一题/退出证明/回到证明/提示/
  下一步/检查/为什么错/撤销闭合/重来/重新闭合）。
- `test/proof.test.mjs`：既有 54 条 + 更新（短提示收窄、`quiz_meta` 新字段、完成声明改走
  proof-smart）；`test/host.test.mjs`：92 条（#315 收窄为「短提示走 proof-hint、开放式 explain 仍交主模型」）。
- `test/client.smoke.cjs`：suggestion 块/折叠 hint/撤销闭合/确认卡/consult 渲染/display-only/CSS/中英。
- `engine.py selftest`：原 83 条 + 29 条（close 记录、reopen 默认/clamp/history 精确回滚、再次闭合只记一次、
  stage 0、skipped 语义、pending qid 保留、reject/pending 有界与清理、旧 state 兼容、last_card、cmd_state）。
- `learn/test_server.py`：后端桥新命令（HTTP 200/400、stage 校验、清除、字段回显）。
- Before/After 真机证据：`reports/2026-12-25-proof-smart/`（Before `62d41d99` vs After `ac3c7940`；9 组场景：
  A 继续做题 / 下一题 / 换一题 / 提示 / 回到证明，C 下一步→用这一步→撤销闭合，B 完成声明 / 问题不写 /
  裸 exact 建议；同 kernel 0.100.0、1440×1000 zh-CN 浅色、真实 DSH Web + Chrome CDP + mock translator；
  断言 Before 27/27、After 36/36、compare 11/11 全 ✓）。

## 5. 已知边界与默认决定

- 完成声明默认自动闭合（仅当内核验证过闭合候选、且非问句），note 明示并给【撤销闭合】；问句/无候选绝不写。
  `重来`/`重做这题` 带确认卡；`撤销一步`/`撤销闭合` 单步直达。
- 建议最多 1 条（< 计划上限 2）；候选只来自当前目标+假设，不做求解器、不承诺全局最优。
- `少陪`：非 DSH（opencode/VS Code）不涉及；`learn/` 后端桥已同步新命令；`crates/**` 未动。
- 「为什么错」/「确认」依赖 `proof_last_reject` / `proof_pending_suggestion` 两个 ephemeral 元数据；
  它们**不影响**证明进度（body/stage/done/history），但会出现在 state 文件里（plan §4.4 明确选择
  state 而非 sidecar 文件）。
- 旧 state（无新字段）可读；旧快照/旧 tag 兼容；独立 design 文档因 docs-lint 预算改落本文档（见文首）。

## 6. #363 增补（2026-12-28，多子目标 + 多动作自然语言）

> 现场、完整契约与判据见 `proof-track.md` §10.14；本节只记对本文 A/B/C 三块的增量（不重写上文）。

- **B 分类**（`lib/proof-instruction.mjs`）：`analyzeInstruction` 增 `metaEdit`（这个能改吗/能撤销吗/
  可以改吗/怎么改/能重来吗…）与 `metaCapability`（一次能走多步吗/一次只走一步吗/谁限制的…），
  两者都 `kind:'question'`（只读、不写盘；同时命中按能力问题回答）；`metaQuestion`（#361 题目/定理
  身份问）保持原样。
- **B 守卫**（`lib/proof-goal-guard.mjs`；`proof-flow.mjs` 调用并再导出）：`crossGoalGuard(instruction,
  goals)` 在**翻译器/内核之前**判「`Or.inr`/`Or.inl`/`取右支`/`取左支`/`And.intro` + `intro` 剥箭头后
  的当前目标顶层形状」；当前目标明显不是所需形状 ⇒ 只读 note（`status:'note'`,
  `consult:{kind:'meta'}`, `draft/lastInput` 保留，不写 `proof_body`/history，0 翻译 0 内核），
  说明属于目标 k/N 或当前目标不适用；守卫顺带记一条 `goal-mismatch` reject 到 ephemeral
  `proof_last_reject`（内核没被调用；后续「为什么错」据此解释「与当前目标对不上」，`proof-save`/
  `proof-rewind` 清掉它）。翻译器自己翻出错目标步被拒时，保留内核诊断但 note 换守卫解释 +
  `quiz_meta.goalGuard`。未命中/不确定（membership 缩写）交原路径。`goalHeadKind` 是纯函数，可单测。
- **B partial note**：`partialNoteOf(instruction, step, note, {goalCount})` → `{note, partial}`；
  N=1 保持 #353 原文；N>1 加「作用于当前目标 1/N」+「其余若属于后面的目标，需先完成当前目标 1/N」；
  接受卡 payload 增 `partial:true`（N>1 时 `quiz_meta.goals:{current:1,total:N}`）。
- **B prompt**：规则 1 = 按当前目标 1/N + 不得把后面目标动作套到当前目标；规则 4e = 只有其余动作
  属于当前目标 1/N 才说「下一步继续」。
- **A 路由**（`lib/proof-intent.mjs` + `quiz-proxy.mjs::fastFromIntent`）：聊天框整句短口令
  `这个能改吗`/`能撤销吗`/`可以改吗`/`怎么改` → `consult(meta-edit)`、`一次能走多步吗`/
  `现在一次就能走一步tactic吗？谁限制的？` → `consult(meta-capability)`（live-only；closed/无证明/
  长句/非口令句仍交模型）；`fast.instruction` 带原句。
- **C / 元问题 consult**：`meta-edit`/`meta-capability` 走只读 `consultReply`（`questionKind` =
  `meta-edit`/`meta-capability`，`quiz_meta.action` 同值，`consultKind:'meta'` ⇒ chip 只读说明），
  `editMetaNote` 回答能改 + **在卡片输入框或聊天框发 `撤销一步`/`回到第 K 步`** 回退、`重做这题`
  整题重来（先确认）+ 单步是快路径约定不是内核限制 + 同句跨目标计划归属；普通卡无撤销按钮
  （#318；stale 卡才可能带【回到第 N 步】）。卡片输入框的 `撤销`/`撤销一步`/`回到第 N 步`/`重来`/
  `重做这题` 由 `stepFlow` 开头 `parseCardRewind` 收成同类回退/确认（与聊天框短口令 `proof-intent`
  同语义；`撤销闭合` 仍只走 closed 路径）。#361 的 `meta` 仍 `action:'meta'`。
- **客户端**：`proofFeedbackSummary` 在 `goals.length > 1` 时输出 `结果：<status>（阶段 N，当前目标
  1/N，剩余 N 个）`，`partial:true` 追加 `；partial=1`；单目标/无 goals 保持旧格式。
