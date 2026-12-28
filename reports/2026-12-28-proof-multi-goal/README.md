# #363 多子目标 + 多动作自然语言（证明卡目标上下文 / 跨目标守卫 / partial note / 元问题「能改吗」 / 反馈摘要）：Before / After 真机证据

本目录是 issue **#363**（多子目标 + 多动作自然语言：跨目标计划守卫、元问题只读回答、`partial` 目标上下文）的
Before / After 真机对照证据，**两侧均已采集**（同一次 `SIDE=both` 运行，`capturedAt=2026-12-28T04:21:20.997Z`）。

导向以 2026-12-28 11:18 现场为准（题 `from-choice/I.11.symdiff-4/symmDiff_univ`，阶段 3 已落
`['unfold symmDiff','apply Set.ext','intro x\n  constructor']`，kernel 报 **2 个目标**）：
- 用户 11:18 在**证明卡内联输入框**提交：`intro h ，接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h`
  （消息里**没有**「这个能改吗」）。
  - **Before**：翻译器返回 `intro h` + note「本步只做了 intro h；其余（用 Or.inr 构造，并利用 univ 为真与 h 证明 And）请下一步继续。」
    → 接受，stage 3→4，`intro h` 落到目标 1/2，note 说「请下一步继续」；但后面的 Or.inr/And/univ/h 其实是目标 2/2 的证法。
    卡面无目标信息、无 partial。
  - **After**：确定性跨目标守卫在调翻译器之前命中 → **不写盘面**（`proof_body`/`proof_stage`/`proof_done`/`history` 不变，仍 stage 3 / 2 目标），
    只记一条 ephemeral `goal-mismatch` 拒绝记录（供后续「为什么错」解释）；note 说清当前目标 1/2 不是析取式、`Or.inr` 属于目标 2/2
    （那个目标先 `intro` 后才是析取式）、整句都没有执行、出路（先证完目标 1/2 或先 `撤销一步`）；0 翻译 / 0 内核判分；**不再说「请下一步继续」**。
- 阶段 4 直接提交 `apply Or.inr`（错目标）：
  - **Before**：通用 rejected 卡（`这一步内核不认`），内核诊断 `elab-tactic-failed`（`apply` 的目标不匹配：`Or.inr` 的结果是 `A ∨ B`…）。
  - **After**：只读 note 卡（`只读说明`，`diagnostics:[]`），说明当前目标 1/2 是 `x ∈ (fun (x : α) => ¬ (A x))`、不是析取式、
    `Or.inr` 是目标 2/2 的证法（先 `intro` 后才是析取式）；0 翻译、0 `proof-try`、0 内核判分；只记 ephemeral `goal-mismatch` 拒绝记录。
- 阶段 4 提交 `这个能改吗`（以及 11:22:35 的 `接着证明Or.inr。…这个能改吗`；另有阶段 3 带问句的变体 `g`）：
  - **Before**：通用 `check` consult（chip `检查结果`，note `原选择题…还差 2 个目标…证明还没闭合。`），不回答「能不能改」。
  - **After**：只读 `meta-edit` 回答：`能改` + 停在第 N 步 / 当前目标 1/2 + `撤销一步`→第 N−1 步 / `重做这题` / 一次只执行当前目标的一步 / 没有写盘；
    同一句里带 `Or.inr` 计划时附带说明它属于目标 2/2（不是当前目标 1/2 的下一步）；0 翻译、0 内核、0 写盘。
- 【反馈】摘要（阶段 4 两目标卡）：
  - **Before**：`[最近输入：…；最后一步：intro h；结果：open；diag：0]`（无目标信息 / 无 partial）。
  - **After**：`[最近输入：…；最后一步：intro h；结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0]`；partial 卡再加 `；partial=1`。
- 多动作单步（`e-partial` / `j-partial-mentioned`）：`intro h 然后先看 h 的情况` / `intro h，然后看 h 能推出什么` 不触发 Or/And 守卫，
  仍只做 `intro h`（stage 4）；Before 只有旧 partial 后缀（或无目标上下文），After note 带 `作用于当前目标 1/2` + 目标限定，`partial:true`。
- `撤销一步` 回归：composer 输入（`f-undo`）两侧都回 stage 3；**卡内输入框** `撤销一步`（`h-card-undo`）是 After 新行为——
  Before 当评论 note（不改状态），After 回 stage 3。
- `#361` 题面元问题 `题目不是这个吗？A △ univ 与下面哪个集合相等？`（`i-meta-identity`）两侧保持只读 `meta`（`不回归`）。

- **Before** = `76860770f8d54eb5663922c9a561518dfd0ce441`（`origin/main` 基线；干净工作树 `/tmp/proof363-before-wt`，`beforeWorktreeDirty=[]`）。
- **After** = 采集时 `git rev-parse HEAD` = `ec0267002e742f06c3a7f8b9a52da478b62e5a96`（HEAD 含证据采集时的最新 docs commit；**运行时代码** = `c5ec96fd46fb62522c3e80f501b6ccd8a04e1366`）。
  自基线的提交链（`76860770..HEAD`）：
  - `6a4c0abf` `fix(dsh/proof): #363 多子目标+多动作自然语言：跨目标计划守卫、元问题只读回答、partial 目标上下文`
  - `b95d5231` `fix(dsh/proof): #363 守卫收窄两处假阳性：后置否定提及、析取目标上的 And.intro 多步计划`
  - `c5ec96fd` `fix(dsh/proof): #363 按独立复核收窄守卫/补齐元问题识别（B2 + C）` ← **After 运行时**
  - `73557fbd` `docs: #363 多子目标+多动作契约与实现记录（proof-track §10.14 / teacher / README / REQUIREMENTS / STATUS）`
  - `ec026700` `docs: #363 补记 goal-mismatch reject 的 step/诊断口径（字面原文 vs 触发词；为什么错照原话引用）`
  - 采集时 `afterRuntimeDirty=[]`、`afterCodeDirty=[]`（工作树脏路径仅 `reports/2026-12-28-proof-multi-goal/`）。
- **本 PR 不改 Rust 内核**：两侧同一份 `sokonanoda 0.100.0`
  （`SOKONANODA_BIN=/Users/penglingwei/Documents/lean/sokonanoda/sokonanoda-lang/target/release/sokonanoda`，
  sha256 `033413f0b8c23385328ccb39aa7b00e23494cc7daf2a34c4fe7dc50b73a1ca78`；Dec 25 release 构建）。
  注意：默认缓存的 `~/.local/share/sokonanoda/bin/sokonanoda` 是更旧的 0.100.0 构建（连基线证明测试都会失败，如 `apply Or.elim h` 被拒），
  因此脚本把 `SOKONANODA_BIN` 注入每个隔离 DSH Web 进程，两侧一致。
- **检查计数**：`before-verify.json` **70 ✓**（70 条 `before-*` + 28 条 `compare-*`）、
  `after-verify.json` **71 ✓**（71 条 `after-*` + 28 条 `compare-*`）；两边 `failures=[]`，合计 **169 条唯一检查全 ✓**
  （70 before + 71 after + 28 compare）。verify JSON 中 `token=` 出现 0 次（已脱敏）。
- **运行时**：真实 `dsh 0.3.0-rc.2` Web + 真实 headless Chrome（Chromium via CDP，1440×1000，zh-CN，light）+ 本地 mock LLM
  （translator / title / slow model）；Node `v24.22.3`、`darwin-arm64`。

## 场景总表

10 个场景（a–j，其中 a–f 为要求的最小集合，g–j 为补充覆盖），同一套种子/10 个种子变体、同一套 mock、同一套真实输入/真实鼠标点击；
Before / After 各起一组隔离 DSH Web 实例（端口 4360–4369 / 4400–4409，mock 4460–4469 / 4500–4509，CDP 9398；每场景全新 `DSH_HOME`/`SOKO_DSH_DATA`）。

| # | 场景 | 种子（引擎状态） | 真实动作 | Before（`76860770`，实测） | After（`c5ec96fd` / HEAD `ec026700`，实测） |
|---|---|---|---|---|---|
| a | `a-multi-action` | stage 3：`proof_body=['unfold symmDiff','apply Set.ext','intro x\n  constructor']`，2 目标 | 卡内输入框输入 incident 原句 → 真点【提交】 | **1 次 translator**；接受 `intro h` → **stage 4**、body 4 步；卡 `open` / chip `还差 2 个目标`；note =「本步只做了 intro h；其余（用 Or.inr 构造，并利用 univ 为真与 h 证明 And）请下一步继续。」；无目标上下文；fast meta `{outcome:accepted, stage:4, attempts:1, intent:single-step, source:translator}` | **0 translator / 0 内核判分**（0 `proof-try`）；卡 `note` / chip `只读说明` / `diag 0`，仍 **stage 3**、2 目标、body 3 步；`proof_body`/`proof_stage`/`proof_done`/`history`/`last_decision`/`issued_proof`/`last_card` 全不变，仅 ephemeral `proof_last_reject={stage:3, step:'Or.inr', diag:'goal-mismatch'}`；note：`没有写盘…当前目标 1/2…不是析取式，Or.inr 用不到它上面。Or.inr 是目标 2/2（…——那个目标先 intro 后才是析取式）的证法…整句都没有执行。请先把目标 1/2 证完（或先 撤销一步 回到上一步 / 改成当前目标的一步），再写目标 2/2；一次只执行当前目标的一步，跨目标的多步计划不会自动执行。`；**无**「请下一步继续」；fast meta `{outcome:note, stage:3, source:goal-guard, intent:cross-goal, attempts:0, goals:{current:1,total:2}, otherGoal:2}`；日志多一条 `proof-goal-guard … current=1/2 other=2 stage=3` |
| b | `b-wrong-target` | stage 4：stage3 + `intro h`，2 目标 | 卡内输入框输入字面 `apply Or.inr` → 真点【提交】 | 通用 **rejected** 卡（chip `这一步内核不认`），内核诊断 `elab-tactic-failed · 第 5 步 · 第 27 行`：「`apply` 的目标不匹配：`Or.inr` 的结果是 `A ∨ B`，无法对齐当前目标 `x ∈ (fun (x : α) => ¬ (A x))`」；note「你写的是明确 tactic，内核不接受；快思考不会把它换成别的策略。按诊断改一下再提交。」；`proof_last_reject={stage:4, step:'apply Or.inr', diag:elab-tactic-failed}`；1 `proof-try` + 1 `proof-try-rejected`；0 translator | 只读 note 卡（chip `只读说明`、`diag 0`），仍 **stage 4**、2 目标、body 4 步；note：`没有写盘（证明还停在第 4 步，剩余 2 个目标）。当前目标 1/2 是 x ∈ (fun (x : α) => ¬ (A x))——不是析取式，Or.inr 用不到它上面。Or.inr 是目标 2/2（…）的证法——那个目标先 intro 后才是析取式。请先把目标 1/2 证完…`；`proof_last_reject={stage:4, step:'apply Or.inr', diag:'goal-mismatch'}`（`instruction='apply Or.inr'`），其余状态不变；**0 `proof-try`**（未判内核）；fast meta `{outcome:note, stage:4, source:goal-guard, intent:cross-goal, attempts:0, goals:{current:1,total:2}, otherGoal:2}` |
| c | `c-meta-question` | stage 4，2 目标 | 卡内输入框输入 `这个能改吗` → 提交；再输入 `接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗` → 提交 | 两次都 = 通用 `check` consult：chip `检查结果`、`consultKind=check`、`questionKind=check`；note = `原选择题「I.11.symdiff-4」：…；当前证明题：symmDiff_univ：…。 还差 2 个目标（当前目标：…）；证明还没闭合。`；**不回答能改/撤销/重做**，也不解释目标 2；0 translator / 0 model；fast meta `action=check` | 两次都 = 只读 `meta-edit` 回答：chip `只读说明`、`consultKind=meta`、`questionKind=meta-edit`、`metaEdit:true`、`capability:false`、`action=meta-edit`、`goals:{current:1,total:2}`、`candidates 0/0/0`；① note：`能改。证明现在停在第 4 步，当前目标 1/2：x ∈ (fun (x : α) => ¬ (A x))。改上一步：在卡片输入框或聊天框发「撤销一步」回到第 3 步（也可发「回到第 K 步」），再重新提交；整题重来：「重做这题」（会先要确认）。一次只执行当前目标的一步 tactic；一句话里写了多个动作时，其余动作请先完成当前目标后再写；跨目标的多步计划不会自动执行。没有写盘。`；② 同一句还带 `Or.inr` 计划：额外 `Or.inr 计划属于目标 2/2（…——先 intro 后才是析取式），不是当前目标 1/2（…）的下一步；先把目标 1/2 证完，再写它。没有写盘。`；两轮状态逐字节不变；0 translator / 0 model / 0 proof-try / 0 advisor |
| d | `d-feedback` | stage 4，2 目标 | 卡内输入框**只输入草稿**（不提交）→ 真点【反馈】 | 用户气泡 + 慢模型请求 = `反馈证明卡 bug（from-choice/I.11.symdiff-4/symmDiff_univ，阶段 4）：[最近输入：接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗；最后一步：intro h；结果：open；diag：0]`；**无目标信息 / 无 partial**；反馈走慢模型（0 translator / 1 model），状态不变、不发新卡 | 同一草稿同一【反馈】点击 → `[最近输入：…；最后一步：intro h；结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0]`；种子卡非 partial → **无 `partial=1`**；用户气泡与慢模型请求逐字一致；状态不变、不发新卡；0 translator / 1 model |
| e | `e-partial` | stage 3，2 目标 | 卡内输入框输入 `intro h 然后先看 h 的情况`（兼容多动作，翻译器 → `intro h` + `先引入 h。`）→ 提交；再点【反馈】 | 1 次 translator；**不触发守卫**，接受 → stage 4、2 目标、body 4 步；note = `先引入 h。 （本步只做了其中的一步；其余请下一步继续）`；**无** `作用于当前目标`/目标上下文；fast meta accepted/stage 4/attempts 1，无 `goals`/`partial`；【反馈】= `[最近输入：intro h 然后先看 h 的情况；最后一步：intro h；结果：open；diag：0]`（无 当前目标/partial=1） | 同样 1 次 translator、不触发守卫、接受 → stage 4、2 目标、body 4 步；note = `先引入 h。 （本步只做了其中的一步，作用于当前目标 1/2；其余请下一步继续——若它们属于后面的目标，需先完成当前目标 1/2）`（新 suffix 分支）；fast meta `{outcome:accepted, stage:4, attempts:1, source:translator, intent:single-step, partial:true, goals:{current:1,total:2}}`；【反馈】= `[最近输入：intro h 然后先看 h 的情况；最后一步：intro h；结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0；partial=1]` |
| f | `f-undo` | stage 4，2 目标 | composer 真实输入 `撤销一步` + Enter | fast rule `proof-rewind`；回 stage 3（2 目标、3 tactic 行、body 3 步、`proof_stage=3`）；note `已回到第 3 步（截断后重新判卷）。从这里接着写。`；0 translator / 0 model | **同 Before**（回归通过）：stage 3、2 目标、body 3 步、同 note、同 fast meta；0 translator / 0 model |
| g | `g-stage3-question` | stage 3，2 目标 | 卡内输入框输入 incident 原句 + `。这个能改吗` → 提交 | 通用 `check` consult（chip `检查结果`）：`原选择题「I.11.symdiff-4」…还差 2 个目标…证明还没闭合。`；不回答能改、不解释目标 2；0 translator / 0 model；body 3 步不变、`last_reject=null` | 只读 `meta-edit`：chip `只读说明`；note：`能改。证明现在停在第 3 步，当前目标 1/2：x ∈ (…→…)（完整目标 1 文本）。改上一步：在卡片输入框或聊天框发「撤销一步」回到第 2 步…重做这题…一次只执行当前目标的一步 tactic…。Or.inr 计划属于目标 2/2（…——先 intro 后才是析取式），不是当前目标 1/2（…）的下一步；先把目标 1/2 证完，再写它。没有写盘。`；**状态逐字节不变**（meta-edit 不写 `proof_last_reject`）、body 3 步、0 translator / 0 model / 0 proof-try / 0 advisor；fast meta `action=meta-edit, consultKind=meta, questionKind=meta-edit, metaEdit:true, goals:{current:1,total:2}` |
| h | `h-card-undo` | stage 4，2 目标 | **卡内输入框**输入 `撤销一步` → 真点【提交】 | 当成**评论 note**（chip `这一步没落成 tactic`）：`这句话不像可提交的一步（没有可执行的动作）：没有判分、也没有改状态。当前目标：x ∈ (fun (x : α) => ¬ (A x))。要提交步骤请写一条 tactic 或「用…证明…」；想聊天请直接发在聊天框。`；仍 stage 4、body 4 步、**状态逐字节不变**；fast meta `{outcome:note, stage:4, attempts:0, intent:comment, source:note}`；0 translator | **新行为**：卡内 `撤销一步` 走 rewind → stage 3（2 目标、3 tactic 行、body 3 步、`proof_stage=3`），note `已回到第 3 步（截断后重新判卷）。从这里接着写。`；fast rule `proof-step`、fast meta `{outcome:open, stage:3, source:rewind, intent:rewind}`；0 translator / 0 model / 0 proof-try |
| i | `i-meta-identity` | stage 4，2 目标 | 卡内输入框输入 `题目不是这个吗？A △ univ 与下面哪个集合相等？`（#361 元问题）→ 提交 | `#361` 只读 `meta`：chip `只读说明`；note `是的，这张证明卡就是由原选择题现场转出的同一道题：原选择题「I.11.symdiff-4」：…正确选项：B. Aᶜ，读作 A △ univ = Aᶜ…当前证明题：symmDiff_univ：… 没有改证明体（仍停在第 4 步，还差 2 个目标），也没有判分、没有调用翻译器。`；fast meta `action=meta, consultKind=meta, questionKind=meta, metaEdit:undefined`、无 `goals`；状态逐字节不变；0 translator / 0 model / 0 proof-try / 0 advisor | **不回归**：同 chip / 同 note / 同 `action=meta` / 同 `questionKind=meta` / `metaEdit:undefined`；仅 fast meta 多 `goals:{current:1,total:2}`；状态逐字节不变；0 translator / 0 model / 0 proof-try / 0 advisor |
| j | `j-partial-mentioned` | stage 3，2 目标 | 卡内输入框输入 `intro h，然后看 h 能推出什么`（翻译器 → `intro h` + note「本步只做了 intro h；其余（看 h 能推出什么）请下一步继续。」，即 note **本身已提剩余**）→ 提交；再点【反馈】 | 1 次 translator；接受 → stage 4、2 目标、body 4 步；note = 翻译器 note 原样（命中旧 `PARTIAL_NOTE_RE` → 不再追加），即 `本步只做了 intro h；其余（看 h 能推出什么）请下一步继续。`；**无** `作用于当前目标`/目标上下文；fast meta accepted/stage 4/attempts 1，无 `goals`/`partial`；【反馈】= `[最近输入：intro h，然后看 h 能推出什么；最后一步：intro h；结果：open；diag：0]` | 1 次 translator；接受 → stage 4、2 目标、body 4 步；note = 翻译器 note + 目标限定：`本步只做了 intro h；其余（看 h 能推出什么）请下一步继续。 （本步作用于当前目标 1/2；其余若属于后面的目标，需先完成当前目标 1/2）`（`PARTIAL_NOTE_RE` 分支）；fast meta `{outcome:accepted, stage:4, attempts:1, source:translator, intent:single-step, partial:true, goals:{current:1,total:2}}`；【反馈】= `[最近输入：intro h，然后看 h 能推出什么；最后一步：intro h；结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0；partial=1]` |

## Before 实测（`76860770`）

`before-verify.json`：`side='before'`，**70 条 `before-*` 全 ✓** + **28 条 `compare-*` 全 ✓**（`failures=[]`）。

### a-multi-action：incident 原句被接受为 `intro h` → stage 4，note 说「请下一步继续」

![before a-multi-action](before-a-incident.png)

- 先 `回到证明`：真实 fast `proof-resume`（`route=card:proof-resume`）打开种子 stage 3 卡（2 目标、3 tactic 行；note `已回到证明（第 3 步，2 个目标待证）；写下一步，点【提交】。`）。
- 卡内输入框真实输入 incident 原句（`Input.insertText`，`usedFallback=false`）→ 真点【提交】（`> from-choice/I.11.symdiff-4/symmDiff_univ · 提交这一步\n<intro h ，接着证明Or.inr…>`）：
  - `mock` 记录 **1 次 translator**（translator 请求 `userTail` 含完整原句）；0 model。
  - 翻译器返回 `{"step":"intro h","note":"本步只做了 intro h；其余（用 Or.inr 构造，并利用 univ 为真与 h 证明 And）请下一步继续。"}`；内核接受 → **stage 4**，`proof_body` 变 4 步（`["unfold symmDiff","apply Set.ext","intro x\n  constructor","intro h"]`），`proof_stage[symmDiff_univ]=4`。
  - 卡：`goal` / `open` / chip `还差 2 个目标` / 阶段 4 / 2 目标：目标 1/2 变成 `x ∈ (fun (x : α) => ¬ (A x))`（`h : x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x))))`），目标 2/2 仍 `x ∈ (fun (x : α) => ¬ (A x)) → x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x))))`；4 tactic 行。
  - note 原样 = `本步只做了 intro h；其余（用 Or.inr 构造，并利用 univ 为真与 h 证明 And）请下一步继续。`；**不含** `当前目标`/`作用于当前目标`/`目标 2/2`/`没有写盘`。
  - fast meta = `{outcome:'accepted', stage:4, attempts:1, intent:'single-step', source:'translator'}`（无 `goals`、无 `partial`）；无 `proof-goal-guard` 日志；1 `proof-try`。

### b-wrong-target：`apply Or.inr` → 通用 rejected + 内核 `elab-tactic-failed`

![before b-wrong-target](before-b-orinr.png)

- `回到证明` 打开种子 stage 4 卡（2 目标、4 tactic 行；note `已回到证明（第 4 步，2 个目标待证）；写下一步，点【提交】。`）。
- 卡内输入字面 `apply Or.inr` → 提交：显式 tactic 通道（0 translator），真内核判卷 → 1 条诊断：
  `elab-tactic-failed · 第 5 步 · 第 27 行`：「`apply` 的目标不匹配：`Or.inr` 的结果是 `A ∨ B`，无法对齐当前目标 `x ∈ (fun (x : α) => ¬ (A x))`」+ 提示「`by` 块里的 tactic 失败了…」。
- 卡：`goal` / **`rejected`**（chip `这一步内核不认`）/ 阶段 4 / 2 目标 / 4 tactic 行 / `diagCount=1`；note = `你写的是明确 tactic，内核不接受；快思考不会把它换成别的策略。按诊断改一下再提交。`
- `proof_last_reject = {proofId, stage:4, instruction:'apply Or.inr', step:'apply Or.inr', diagnostics:[{code:'elab-tactic-failed', …}]}`；`proof_body` 保持 4 步；1 `proof-try` + 1 `proof-try-rejected`；0 translator / 0 model。
- fast meta = `{outcome:'rejected', stage:4, attempts:0, intent:'literal-step', literal:true, source:'literal', suggestion:{offered:false}}`；无 `goalGuard` 字段。

### c-meta-question：`这个能改吗` 与带问句的组合句 → 通用 `check` consult

![before c-meta-question](before-c-edit.png)

![before c-meta-question combined](before-c-plan-edit.png)

- `这个能改吗` → 卡内提交：chip **`检查结果`**、`consultKind=check`、`diag 0`、仍 stage 4 / 2 目标 / 4 tactic 行；
  note = `原选择题「I.11.symdiff-4」：A △ univ 与下面哪个集合相等？（正确选项：B. Aᶜ，读作 A △ univ = Aᶜ）；当前证明题：symmDiff_univ：symmDiff α A (@Set.univ α) = (fun (x : α) => ¬ (A x))。 还差 2 个目标（当前目标：x ∈ (fun (x : α) => ¬ (A x))）；证明还没闭合。`
  不回答「能不能改」，也没有 `撤销一步`/`重做这题`/`一次只执行当前目标的一步`。
- 组合句 `接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗` → 同一通用 `check` consult（chip `检查结果`，同句式 note）；不解释 `Or.inr` 属于目标 2/2。
- 两轮 fast meta 都是 `{outcome:'note', stage:4, source:'consult', intent:'question', action:'check', consultKind:'check', questionKind:'check', candidates:{generated:0,verified:0,closes:0}, suggestion:{offered:false}}`；无 `metaEdit`、无 `goals`；0 translator / 0 model；状态逐字节不变（`proof_body` 4 步、`last_reject=null`）；0 `proof-try`。

### d-feedback：草稿不提交 + 【反馈】 → `结果：open；diag：0`

![before d-feedback](before-d-feedback.png)

- `回到证明` 打开 stage 4 卡（2 目标、4 tactic 行）；卡内输入框真实输入草稿
  `接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗`（不提交；`valueAfter` 逐字相等、`submitDisabled=false`、`usedFallback=false`），然后真点【反馈】。
- 用户气泡 + 慢模型请求逐字 = `反馈证明卡 bug（from-choice/I.11.symdiff-4/symmDiff_univ，阶段 4）：[最近输入：接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗；最后一步：intro h；结果：open；diag：0]`。
- 反馈落到慢 mock 模型（`model=1`、`translator=0`；无 fast 事件；无新卡；`newCard=false`）；状态逐字节不变。
- **无** `当前目标` / `剩余 2 个` / `partial=1`。

### e-partial：兼容多动作 → 接受 stage 4 + 旧 partial 后缀；反馈无目标信息

- `回到证明` 打开种子 stage 3 卡（2 目标）；卡内输入 `intro h 然后先看 h 的情况` → 提交：
  - 1 次 translator（translator 请求 `userTail` 含该句）；mock 返回 `{"step":"intro h","note":"先引入 h。"}`；**不触发**任何守卫（0 `proof-goal-guard`）；接受 → stage 4、2 目标、body 4 步、`proof_stage=4`。
  - note = `先引入 h。 （本步只做了其中的一步；其余请下一步继续）`；**无** `作用于当前目标`/`当前目标 1/2`/`若它们属于后面的目标`。
  - fast meta = `{outcome:'accepted', stage:4, attempts:1, intent:'single-step', source:'translator'}`（无 `goals`/`partial`）。
- 【反馈】= `反馈证明卡 bug（…，阶段 4）：[最近输入：intro h 然后先看 h 的情况；最后一步：intro h；结果：open；diag：0]`；慢模型收到同文；无新卡、状态不变；0 translator / 1 model。

### f-undo：composer `撤销一步` → stage 3（回归）

- `回到证明` 打开 stage 4 卡；composer 真实输入 `撤销一步` + Enter：fast rule `proof-rewind`；卡 `goal` / `open` / 阶段 3 / 2 目标（目标 1/2 回到 `x ∈ (A△univ) → x ∈ ¬A`）/ 3 tactic 行；body 3 步；`proof_stage=3`；note = `已回到第 3 步（截断后重新判卷）。从这里接着写。`；fast meta = `{outcome:'open', stage:3, source:'rewind', intent:'rewind'}`；0 translator / 0 model。

### g-stage3-question：阶段 3 + 原句 + `这个能改吗` → 仍只是通用 `check`

![before g-stage3-question](before-g-question.png)

- 卡内提交 `intro h ，接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗`（阶段 3）→ chip `检查结果`、`consultKind=check`；
  note = `原选择题「I.11.symdiff-4」：…；当前证明题：symmDiff_univ：…。 还差 2 个目标（当前目标：x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x)))) → x ∈ (fun (x : α) => ¬ (A x))）；证明还没闭合。`
  不回答能改/撤销/重做，也不解释目标 2。
- fast meta = `{outcome:'note', stage:3, source:'consult', intent:'question', action:'check', consultKind:'check', questionKind:'check', candidates:{generated:1,verified:0,closes:0}, suggestion:{offered:false}}`；`metaEdit` 不存在；0 translator / 0 model；`proof_body` 3 步不变、`last_reject=null`、0 `proof-try`。

### h-card-undo：卡内 `撤销一步` → 当评论 note，不改状态

![before h-card-undo](before-h-card-undo.png)

- `回到证明` 打开 stage 4 卡；卡内输入 `撤销一步` → 提交：Before 不识别为 undo → `note` 卡（chip `这一步没落成 tactic`）：
  note = `这句话不像可提交的一步（没有可执行的动作）：没有判分、也没有改状态。当前目标：x ∈ (fun (x : α) => ¬ (A x))。要提交步骤请写一条 tactic 或「用…证明…」；想聊天请直接发在聊天框。`
- 仍 stage 4 / 4 tactic 行 / 2 目标；`proof_body` 4 步；状态逐字节不变（`last_reject=null`）；fast meta = `{outcome:'note', stage:4, attempts:0, intent:'comment', source:'note'}`；0 translator / 0 model；0 `proof-try`。

### i-meta-identity：#361 题面元问题保持只读 `meta`

![before i-meta-identity](before-i-meta.png)

- 卡内提交 `题目不是这个吗？A △ univ 与下面哪个集合相等？` → chip `只读说明`、`consultKind=meta`；note = `是的，这张证明卡就是由原选择题现场转出的同一道题：原选择题「I.11.symdiff-4」：A △ univ 与下面哪个集合相等？（正确选项：B. Aᶜ，读作 A △ univ = Aᶜ）；当前证明题：symmDiff_univ：symmDiff α A (@Set.univ α) = (fun (x : α) => ¬ (A x))。 没有改证明体（仍停在第 4 步，还差 2 个目标），也没有判分、没有调用翻译器。`
- fast meta = `{outcome:'note', stage:4, source:'consult', intent:'question', action:'meta', consultKind:'meta', questionKind:'meta', candidates:{generated:0,verified:0,closes:0}, suggestion:{offered:false}}`；`metaEdit` 不存在、无 `goals`；状态逐字节不变；0 translator / 0 model / 0 proof-try / 0 advisor。

### j-partial-mentioned：翻译器 note 已提剩余 → Before 原样保留（无目标上下文）

- `回到证明` 打开种子 stage 3 卡；卡内输入 `intro h，然后看 h 能推出什么` → 提交：1 次 translator（translator 请求 `userTail` 含该句；mock 返回 `{"step":"intro h","note":"本步只做了 intro h；其余（看 h 能推出什么）请下一步继续。"}`）；接受 → stage 4、2 目标、body 4 步。
- Before：note = **翻译器 note 原样** `本步只做了 intro h；其余（看 h 能推出什么）请下一步继续。`（命中旧 `PARTIAL_NOTE_RE`，不追加任何后缀）；**无** `作用于当前目标` / `当前目标 1/2` / `属于后面的目标`。
- fast meta = `{outcome:'accepted', stage:4, attempts:1, intent:'single-step', source:'translator'}`（无 `goals`/`partial`）；【反馈】= `[最近输入：intro h，然后看 h 能推出什么；最后一步：intro h；结果：open；diag：0]`（无 当前目标 / partial=1）；0 translator / 0 model on feedback、状态不变。

## After 实测（运行时 `c5ec96fd`；采集 HEAD `ec026700`）

`after-verify.json`：`side='after'`，**71 条 `after-*` 全 ✓** + **28 条 `compare-*` 全 ✓**（`failures=[]`）。
After 全程 0 translator（除 `e-partial`、`j-partial-mentioned` 各 1 次外）；**守卫命中轮（a/b）0 翻译、0 内核判分、0 `proof-try`**；
meta-edit（c/g）、元问题（i）、反馈（d/e/j）、undo（f/h）都 0 翻译或仅用于 composer；全程无真实模型调用。

### a-multi-action：incident 原句被守卫拦下 → 无写盘面，note 说清当前目标 1/2 / 目标 2/2 / 整句未执行

![after a-multi-action](after-a-incident.png)

- `回到证明` 打开同一 stage 3 卡（2 目标、3 tactic 行；`openTurnOk` 与 Before 逐项相等）。
- 卡内输入 incident 原句（`usedFallback=false`）→ 真点【提交】：
  - **0 translator / 0 model**；**0 `proof-try`**（未调内核判分）；服务日志 1 条 `proof-goal-guard id=from-choice/I.11.symdiff-4/symmDiff_univ trigger=Or.inr current=1/2 other=2 stage=3`；fast rule `proof-step`。
  - 卡：`goal` / **`note`** / chip **`只读说明`** / `consultKind=meta` / **`diag 0`** / 仍 **阶段 3** / 2 目标（目标 1/2、2/2 文本与 Before 的 open 卡一致）/ 3 tactic 行；输入框保留原句（`draft`/`lastInput` = 原句）。
  - note 实际原文（DOM 渲染，无 Markdown 反引号）：

    > 没有写盘（证明还停在第 3 步，剩余 2 个目标）。当前目标 1/2 是 `x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x)))) → x ∈ (fun (x : α) => ¬ (A x))`——不是析取式，`Or.inr` 用不到它上面。`Or.inr` 是目标 2/2（`x ∈ (fun (x : α) => ¬ (A x)) → x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x))))`）的证法——那个目标先 `intro` 后才是析取式。这句里的 `intro` 在当前目标上本来可以做，但后面属于目标 2/2 的计划会把它带偏；为避免把目标 2/2 的证法套到目标 1/2 上，整句都没有执行。请先把目标 1/2 证完（或先 `撤销一步` 回到上一步 / 改成当前目标的一步），再写目标 2/2；一次只执行当前目标的一步，跨目标的多步计划不会自动执行。

    实际渲染（`noteText`，无 backtick）与上述逐字一致；**无** `请下一步继续` / `本步只做了`。
  - 状态：**盘面不动** — `proof_body` 仍 3 步、`proof_stage` 仍 `{}`、`proof_done={}`、`history` 3 条不变、`last_decision` 仍 `proof-next-id`（`derived/from/theorem`）、`issued_proof`/`last_card` 不变、`proof_pending_suggestion=null`；
    `stateSameExceptReject(stateBefore, stateAfter) === true`：**唯一状态写入** = ephemeral `proof_last_reject = {proofId, stage:3, instruction:<incident 原句>, step:'Or.inr', diagnostics:[{code:'goal-mismatch', message:'当前目标 1/2 不是 Or.inr 要证的析取式；它属于目标 2/2。'}]}`。
  - fast meta = `{outcome:'note', stage:3, source:'goal-guard', intent:'cross-goal', attempts:0, goals:{current:1,total:2}, otherGoal:2}`。
  - 为什么写 `goal-mismatch`：设计约定（lead 决策）——盘面不写，但保留一条 ephemeral 拒绝记录，使随后「为什么错」能按 `summarizeReject` 的 `goal-mismatch` 模板解释「目标不匹配」，而不是答「没有拒绝记录」；`proof-save` / `proof-rewind` 会清掉它。卡片 `diagnostics:[]` 所以反馈仍是 `diag：0`。

### b-wrong-target：`apply Or.inr` → 只读 note（不是通用 rejected、不判内核）

![after b-wrong-target](after-b-orinr.png)

- `回到证明` 打开种子 stage 4 卡（2 目标、4 tactic 行）。卡内输入字面 `apply Or.inr` → 提交：
  - 显式 tactic 通道在预检/判卷之前先过守卫（`crossGoalGuard(..., {literal:true})`）：**0 translator / 0 model**、**0 `proof-try`**、**0 `proof-try-rejected`**；日志 1 条 `proof-goal-guard … current=1/2 other=2 stage=4`；fast rule `proof-step`。
  - 卡：`goal` / **`note`** / chip **`只读说明`** / `consultKind=meta` / **`diag 0`** / 仍 **阶段 4** / 2 目标 / 4 tactic 行。
  - note 实际原文：

    > 没有写盘（证明还停在第 4 步，剩余 2 个目标）。当前目标 1/2 是 `x ∈ (fun (x : α) => ¬ (A x))`——不是析取式，`Or.inr` 用不到它上面。`Or.inr` 是目标 2/2（`x ∈ (fun (x : α) => ¬ (A x)) → x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x))))`）的证法——那个目标先 `intro` 后才是析取式。请先把目标 1/2 证完（或先 `撤销一步` 回到上一步 / 改成当前目标的一步），再写目标 2/2；一次只执行当前目标的一步，跨目标的多步计划不会自动执行。

    （DOM `noteText` 无 backtick；**无** `你写的是明确 tactic` / `内核不接受` / `按诊断改一下`。）
  - 状态：盘面不动（`proof_body` 4 步、`proof_stage={}`、`proof_done`/`history`/`last_decision` 不变、`issued_proof`/`last_card` 不变、`proof_pending_suggestion=null`）；
    `stateSameExceptReject === true`；**唯一状态写入** = `proof_last_reject = {stage:4, instruction:'apply Or.inr', step:'apply Or.inr', diagnostics:[{code:'goal-mismatch', message:'当前目标 1/2 不是 Or.inr 要证的析取式；它属于目标 2/2。'}]}`。
    注意 `step` = 字面原文 `apply Or.inr`（与 Before 的 rejected 记录同 `step`/`instruction`；后续「为什么错」照原话引用），诊断文案里的触发词是 `Or.inr`。
  - fast meta = `{outcome:'note', stage:4, source:'goal-guard', intent:'cross-goal', attempts:0, goals:{current:1,total:2}, otherGoal:2}`（无 `literal`/`rejected`）。

### c-meta-question：`这个能改吗` → 只读 `meta-edit`（能改/怎么改）；组合句附带目标 2/2 说明

![after c-meta-question](after-c-edit.png)

![after c-meta-question combined](after-c-plan-edit.png)

- ① `这个能改吗`（阶段 4）→ 卡内提交：chip **`只读说明`**、`consultKind=meta`、`diag 0`、仍 stage 4 / 2 目标 / 4 tactic 行；note 实际原文：

  > 能改。证明现在停在第 4 步，当前目标 1/2：`x ∈ (fun (x : α) => ¬ (A x))`。改上一步：在卡片输入框或聊天框发「撤销一步」回到第 3 步（也可发「回到第 K 步」），再重新提交；整题重来：「重做这题」（会先要确认）。一次只执行当前目标的一步 tactic；一句话里写了多个动作时，其余动作请先完成当前目标后再写；跨目标的多步计划不会自动执行。没有写盘。

  fast meta = `{outcome:'note', stage:4, source:'consult', intent:'question', action:'meta-edit', consultKind:'meta', questionKind:'meta-edit', metaEdit:true, capability:false, goals:{current:1,total:2}, candidates:{generated:0,verified:0,closes:0}, suggestion:{offered:false}}`；0 translator / 0 model / 0 advisor / 0 `proof-try`。
- ② 组合句 `接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗`（阶段 4）→ 同一 `meta-edit` 回答 + 跨目标计划说明：

  > 能改。证明现在停在第 4 步，当前目标 1/2：`x ∈ (fun (x : α) => ¬ (A x))`。改上一步：…（同上）…。`Or.inr` 计划属于目标 2/2（`x ∈ (fun (x : α) => ¬ (A x)) → x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x))))`——先 `intro` 后才是析取式），不是当前目标 1/2（`x ∈ (fun (x : α) => ¬ (A x))`）的下一步；先把目标 1/2 证完，再写它。没有写盘。

  fast meta 同上（`action:'meta-edit'`、`metaEdit:true`、`goals:{current:1,total:2}`）；**无** `还差 2 个目标` / `证明还没闭合`。
- 两轮状态都**逐字节不变**（`proof_body` 4 步、`proof_stage={}`、`last_reject=null`、`pending=null`、`last_decision` 不变）；0 `proof-try` / 0 `proof-advisor`；0 translator / 0 model。

### d-feedback：草稿 + 【反馈】 → `结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0`

![after d-feedback](after-d-feedback.png)

- 同一 stage 4 卡、同一草稿（只输入不提交）、同一【反馈】点击：
  用户气泡 + 慢模型请求逐字 = `反馈证明卡 bug（from-choice/I.11.symdiff-4/symmDiff_univ，阶段 4）：[最近输入：接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗；最后一步：intro h；结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0]`。
- 种子卡非 partial → **无 `partial=1`**；慢模型（`model=1`、`translator=0`）、无新卡、状态逐字节不变。

### e-partial：兼容多动作 → 作用于当前目标 1/2 的新 suffix；反馈 `；partial=1`

![after e-partial](after-e-accept.png)

![after e-partial feedback](after-e-feedback.png)

- 卡内输入 `intro h 然后先看 h 的情况` → 提交：**1 次 translator**（请求 `userTail` 含该句；mock 返回 `{"step":"intro h","note":"先引入 h。"}`）；**不触发守卫**（0 `proof-goal-guard`）；接受 → stage 4、2 目标、body 4 步、`proof_stage=4`；0 `proof-try`。
- note 实际原文 = `先引入 h。 （本步只做了其中的一步，作用于当前目标 1/2；其余请下一步继续——若它们属于后面的目标，需先完成当前目标 1/2）`（翻译器 note 未提剩余 → 走新 suffix 分支；**无** `请下一步继续）` 收尾，`其余请下一步继续` 后接 `——若它们属于后面的目标…`）。
- fast meta = `{outcome:'accepted', stage:4, attempts:1, intent:'single-step', source:'translator', partial:true, goals:{current:1,total:2}}`。
- 【反馈】= `反馈证明卡 bug（…，阶段 4）：[最近输入：intro h 然后先看 h 的情况；最后一步：intro h；结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0；partial=1]`（状态不变、无新卡；0 translator / 1 model）。

### f-undo：composer `撤销一步` → stage 3（回归）

- 与 Before 逐项一致：fast rule `proof-rewind`；卡 `goal` / `open` / 阶段 3 / 2 目标（目标文本同开卡）/ 3 tactic 行；body 3 步；`proof_stage=3`；note `已回到第 3 步（截断后重新判卷）。从这里接着写。`；fast meta `{outcome:'open', stage:3, source:'rewind', intent:'rewind'}`（另有 `action:'step', reason:'rewind-command', confidence:'high'`）；0 translator / 0 model / 0 `proof-try`。

### g-stage3-question：阶段 3 + 原句 + `这个能改吗` → 只读 `meta-edit` + 目标 2/2 说明；状态逐字节不变

![after g-stage3-question](after-g-question.png)

- 卡内提交 `intro h ，接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h。这个能改吗`（阶段 3）：
  - chip **`只读说明`**、`consultKind=meta`、`diag 0`、仍 stage 3 / 2 目标 / 3 tactic 行；0 translator / 0 model / 0 `proof-try` / 0 advisor；无 `proof-goal-guard` 日志（问句先走只读 consult，不写 reject）。
  - note 实际原文：

    > 能改。证明现在停在第 3 步，当前目标 1/2：`x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x)))) → x ∈ (fun (x : α) => ¬ (A x))`。改上一步：在卡片输入框或聊天框发「撤销一步」回到第 2 步（也可发「回到第 K 步」），再重新提交；整题重来：「重做这题」（会先要确认）。一次只执行当前目标的一步 tactic；一句话里写了多个动作时，其余动作请先完成当前目标后再写；跨目标的多步计划不会自动执行。`Or.inr` 计划属于目标 2/2（`x ∈ (fun (x : α) => ¬ (A x)) → x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x))))`——先 `intro` 后才是析取式），不是当前目标 1/2（`x ∈ (fun (x : α) => ((A x) ∧ (¬ (@Set.univ α x))) ∨ ((@Set.univ α x) ∧ (¬ (A x)))) → x ∈ (fun (x : α) => ¬ (A x))`）的下一步；先把目标 1/2 证完，再写它。没有写盘。

    **无** `请下一步继续` / `还差 2 个目标` / `证明还没闭合`。
  - fast meta = `{outcome:'note', stage:3, source:'consult', intent:'question', action:'meta-edit', consultKind:'meta', questionKind:'meta-edit', metaEdit:true, capability:false, goals:{current:1,total:2}, candidates:0/0/0, suggestion:{offered:false}}`。
  - 状态**逐字节不变**（`stateUnchanged=true`；`proof_body` 3 步、`proof_stage={}`、`last_reject=null`、`pending=null`）。

### h-card-undo：卡内 `撤销一步` → 回 stage 3（新行为）

![after h-card-undo](after-h-card-undo.png)

- `回到证明` 打开种子 stage 4 卡（2 目标、4 tactic 行）；**卡内输入框**输入 `撤销一步` → 提交：
  - fast rule `proof-step`；fast meta = `{outcome:'open', stage:3, source:'rewind', intent:'rewind'}`；0 translator / 0 model / 0 `proof-try` / 0 `proof-goal-guard`。
  - 卡 `goal` / `open` / 阶段 3 / 2 目标（目标文本同 stage 3 开卡）/ 3 tactic 行（末行 `constructor`）；body 3 步；`proof_stage=3`；note = `已回到第 3 步（截断后重新判卷）。从这里接着写。`；`last_reject=null`、`pending=null`；`issued_proof`/`last_card` 不变。
  - 与 `f-undo`（composer）结果逐项同形；区别是：**卡内输入框**的 `撤销一步` 也走 `proof-rewind`（`parseCardRewind`），Before 则只当评论 note。

### i-meta-identity：#361 题面元问题保持只读 `meta`（不回归）

![after i-meta-identity](after-i-meta.png)

- 卡内提交 `题目不是这个吗？A △ univ 与下面哪个集合相等？`（阶段 4）：chip **`只读说明`**、`consultKind=meta`、`diag 0`、stage 4 / 2 目标 / 4 tactic 行；note 与 Before **逐字相同**：
  `是的，这张证明卡就是由原选择题现场转出的同一道题：原选择题「I.11.symdiff-4」：A △ univ 与下面哪个集合相等？（正确选项：B. Aᶜ，读作 A △ univ = Aᶜ）；当前证明题：symmDiff_univ：symmDiff α A (@Set.univ α) = (fun (x : α) => ¬ (A x))。 没有改证明体（仍停在第 4 步，还差 2 个目标），也没有判分、没有调用翻译器。`
- fast meta = `{outcome:'note', stage:4, source:'consult', intent:'question', action:'meta', consultKind:'meta', questionKind:'meta', goals:{current:1,total:2}, candidates:0/0/0, suggestion:{offered:false}}`（`action` 仍是 `meta`，不是 `meta-edit`；`metaEdit` 不存在）；状态逐字节不变；0 translator / 0 model / 0 `proof-try` / 0 advisor。

### j-partial-mentioned：翻译器 note 已提剩余 → 追加目标限定；反馈 `；partial=1`

![after j-partial-mentioned](after-j-accept.png)

![after j-partial-mentioned feedback](after-j-feedback.png)

- 卡内输入 `intro h，然后看 h 能推出什么` → 提交：**1 次 translator**（请求 `userTail` 含该句；mock 返回 `{"step":"intro h","note":"本步只做了 intro h；其余（看 h 能推出什么）请下一步继续。"}`）；**不触发守卫**；接受 → stage 4、2 目标、body 4 步、`proof_stage=4`。
- note 实际原文 = `本步只做了 intro h；其余（看 h 能推出什么）请下一步继续。 （本步作用于当前目标 1/2；其余若属于后面的目标，需先完成当前目标 1/2）`（翻译器 note 已命中 `PARTIAL_NOTE_RE` → 走「追加目标限定」分支；**无** `它们`、**无** 新 suffix 的 `本步只做了其中的一步`）。
- fast meta = `{outcome:'accepted', stage:4, attempts:1, intent:'single-step', source:'translator', partial:true, goals:{current:1,total:2}}`；0 `proof-goal-guard`。
- 【反馈】= `反馈证明卡 bug（…，阶段 4）：[最近输入：intro h，然后看 h 能推出什么；最后一步：intro h；结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0；partial=1]`；慢模型收到同文；无新卡、状态不变；0 translator / 1 model。

## 对照断言（`compare-*`，28 条全 ✓）

- **修订/内核/环境（3）**：Before = `76860770…`；After = `ec0267002e742f06c3a7f8b9a52da478b62e5a96`（HEAD 含证据采集时最新 docs commit；运行时 `c5ec96fd…`；提交链含 `#363` 的 5 个 commit）；`beforeWorktreeDirty=[]`、`afterRuntimeDirty=[]`、`afterCodeDirty=[]`（脏路径仅报告目录）；两侧同一内核 `sokonanoda 0.100.0`、sha256 `033413f0…`；真实 `dsh 0.3.0-rc.2`、Node `v24.22.3`、`darwin-arm64`、1440×1000 zh-CN light。
- **种子一致（1）**：10 个场景两侧 `seedRaw` 逐字段相同（含 `derived_proofs/symmDiff_univ`、stage 3/4 body、2 目标）。
- **a（4）**：Before 经 translator 接受 `intro h` → stage 4 + body 4 步 + 1 次 translator + note「本步只做了 intro h…请下一步继续」；After 守卫拦截 → 盘面仍 stage 3 + body 3 步（`stateSameExceptReject`：仅 `goal-mismatch` 拒绝记录）+ 0 translator；只有 After 解释目标上下文（当前目标 1/2 不是析取式、`Or.inr` → 目标 2/2、整句都没有执行、撤销一步）且无「请下一步继续」；Before 1 `proof-try` / 0 guard，After 0 `proof-try` / 1 `proof-goal-guard`；fast meta 差异：accepted/translator vs goal-guard。
- **b（3）**：Before = rejected 卡 + `elab-tactic-failed` 诊断 + `proof_last_reject{step:'apply Or.inr', diag:elab-tactic-failed}` + 1 `proof-try` + 1 `proof-try-rejected`；After = note 卡（chip 只读说明、0 diag）+ 盘面不动（`stateSameExceptReject`）+ `proof_last_reject{step:'apply Or.inr', diag:goal-mismatch}` + 0 `proof-try`；两侧 `proof_body` 均 4 步；只有 After 说 当前目标 1/2 / 不是析取式 / `Or.inr` → 目标 2/2 / 先 `intro` 后才是析取式 / 没有写盘；两侧 0 translator / 0 model，fast meta 分别为 rejected/literal vs goal-guard。
- **c（2）**：`这个能改吗` 与组合句：Before 都是 `check`（chip 检查结果、原题…还差 2 个目标…证明还没闭合、无 能改/撤销一步/重做这题/目标 2/2）；After 都是 `meta-edit`（action `meta-edit`、chip 只读说明、`metaEdit:true`、能改 + 当前目标 1/2 + 撤销一步 + 重做这题 + 一次只执行当前目标的一步 + 没有写盘；组合句额外 `Or.inr` 计划属于目标 2/2、先 `intro` 后才是析取式、不是当前目标 1/2 的下一步）；两侧 0 translator/0 model/0 proof-try；Before body 仍 4 步、After 逐字节不变。
- **d（2）**：同草稿 + 同【反馈】：Before `[最近输入：…；最后一步：intro h；结果：open；diag：0]`（无目标信息），After `[最近输入：…；最后一步：intro h；结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0]`（非 partial 卡无 `partial=1`）；两侧用户气泡与慢模型请求逐字一致；均不新发卡、状态不变；0 translator / 1 model / 0 proof-try。
- **e（2）**：兼容多动作两侧都接受（1 translator、stage 4、2 目标、body 4 步、无守卫）；Before note = 旧 suffix（无目标上下文）、After = `作用于当前目标 1/2` + `若它们属于后面的目标，需先完成当前目标 1/2`（`partial:true`、`goals:{current:1,total:2}`）；反馈 Before 无 当前目标/partial，After `结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0；partial=1`。
- **f（1）**：两侧 composer `撤销一步` 都 `proof-rewind` → stage 3、2 目标、body 3 步、3 tactic 行、同 note、0 translator / 0 model。
- **g（1）**：阶段 3 + 原句 + `这个能改吗`：Before 通用 `check`（无 能改、无 目标 2/2）；After `meta-edit`（能改 + 当前目标 1/2 + `Or.inr` 属于目标 2/2 + 先 `intro` 后才是析取式 + 不是当前目标 1/2 的下一步 + 撤销一步→第 2 步 + 重做这题 + 没有写盘）；After 状态逐字节不变、`last_reject=null`；两侧 0 translator / 0 model / 0 proof-try。
- **h（2）**：卡内 `撤销一步`：Before 评论 note、stage 4、body 4 步、状态逐字节不变、fast meta `intent:comment/source:note`；After `proof-step` rewind → stage 3、body 3 步、`proof_stage=3`、2 目标、同 note、fast meta `source:rewind/intent:rewind`；两侧 0 translator / 0 model / 0 `proof-try` / 0 guard。
- **i（1）**：`#361` 题面元问题两侧都不回归：同 chip 只读说明、同 action `meta` / questionKind `meta` / `metaEdit:undefined`、同 note（原选择题/正确选项/当前证明题/没有改证明体（仍停在第 4 步，还差 2 个目标）/没有判分、没有调用翻译器）、0 translator / 0 model / 0 proof-try / 0 advisor、状态逐字节不变；仅 After 的 fast meta 多 `goals:{current:1,total:2}`。
- **j（2）**：翻译器 note 已提剩余：Before 原样保留（无 `作用于当前目标`、无 `目标 1/2`、无 `属于后面的目标`）；After 追加 `（本步作用于当前目标 1/2；其余若属于后面的目标，需先完成当前目标 1/2）`（`partial:true`、`goals:{current:1,total:2}`；无 `它们`）；反馈 Before 无 当前目标/partial，After `结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0；partial=1`；两侧 1 translator、接受 stage 4、无守卫。
- **跨场景（4）**：① translator 预算——Before 仅在 `a`/`e`/`j` 各 1 次；After 仅在 `e`/`j` 各 1 次（守卫 a/b、meta-edit c/g、meta i、feedback d、undo f/h 全 0 translator）；② `proof-goal-guard` 日志只出现在 After `a`/`b` 各 1 条（`Or.inr/current=1/2/other=2/stage=3|4`），Before 与 After 其它场景 0 条；③ 10 个场景两侧 `回到证明` 开卡逐项一致（stage 3/4 与 2 目标文本）；④ 守卫命中写入仅 `a`（stage 3）与 `b`（stage 4）的 `goal-mismatch` 拒绝记录；After 其余场景最终 `proof_last_reject=null`（c/d/e/f/g/h/i/j）。

## 复现 / 方法

```bash
# 一次跑完两侧（10 场景 × 2 侧，约 11 分钟；compare-* 只在两侧同进程采集时生成）
cd /Users/penglingwei/.dsh/state/superagent/work/multi-goal-nl-proof-322ed17dd987
SIDE=both node reports/2026-12-28-proof-multi-goal/capture.mjs

# 只跑某一侧 / 某些场景（场景键：a-multi-action,b-wrong-target,c-meta-question,d-feedback,e-partial,
#   f-undo,g-stage3-question,h-card-undo,i-meta-identity,j-partial-mentioned）
SIDE=before node reports/2026-12-28-proof-multi-goal/capture.mjs
SIDE=after  SCENARIOS=b-wrong-target,e-partial,j-partial-mentioned node reports/2026-12-28-proof-multi-goal/capture.mjs
```

- **隔离环境**：每个场景/侧独立 `DSH_HOME` 与 `SOKO_DSH_DATA`（`/tmp/proof363cap/home-*`、`data-*`）；`DSH_HOME` 是全新目录，插件从该侧 worktree 安装（`dsh plugin --profile web add <worktree>/dsh/plugins/sokonanoda-dsh`）；`~/.dsh/.credentials.yaml` 只复制到隔离 `DSH_HOME`（0600，不打印不落 verify）；mock token 为占位串。**不触碰** live DSH（`:3082`）、`~/.dsh/state/sokonanoda-dsh`、`~/.dsh/state/sudoku-board`。
- **内核**：`SOKONANODA_BIN` 指向两侧同一份 release 构建 `sokonanoda 0.100.0`（sha256 `033413f0…`，见元数据）；两侧各自运行自己 worktree 的 plugin JS（`lib/{proof-flow,proof-goal-guard,proof-instruction,proof-intent}.mjs`、`client.js`、`index.js`、`lib/quiz-proxy.mjs`）；不跑 cargo/不改 Rust。
- **种子**：`data/quiz/default.json` 直接写入；公共字段 = `order_mode='sequential'`、`history I.11.symdiff-1..3` 已答、`flow={served:0,lastExercise:0}`、`proof_done={}`、`proof_skipped=[]`、`skipped=[]`、`issued_qid=null`、`issued_code=null`、`issued_proof='from-choice/I.11.symdiff-4/symmDiff_univ'`、`last_card='proof'`、`last_decision=null`、`derived_proofs={symmDiff_univ: <engine proof-from-choice exercise>}`；stage 3 = `['unfold symmDiff','apply Set.ext','intro x\n  constructor']`，stage 4 = + `'intro h'`（2 目标）。
  `derived_proofs` 的 exercise 由各侧 `python3 courses/set-theory/knowledge/engine.py proof-from-choice --qid I.11.symdiff-4` 现算并写入种子（compare 断言两侧 `seedRaw` 完全一致）。
- **开卡**：全新隔离会话没有历史消息，所以每个场景先发一条真实 composer 消息 `回到证明`（fast `proof-resume`，`route=card:proof-resume`），由真内核 `query state` 读目标并渲染种子 stage 3/4 卡；Before/After 开卡逐项一致（`openTurnOk`）。随后所有关键动作都在**卡内联输入框**（`textarea[data-action="proof-step-input"]`，真实 `Input.insertText`，`usedFallback=false`）+ 真实 CDP 鼠标点击【提交】/【反馈】；`f-undo` 用 composer 输入 `撤销一步`；`h-card-undo` 用卡内输入框 `撤销一步`。
- **mock LLM**：本地单端口 mock 按 system prompt 区分 translator（`tactic 翻译器`）/title（`Create a concise title…`）/慢模型（流式 SSE，延迟 1400ms 后返回 `这是慢模型的通用回复（capture mock）。`）。translator 回复按**最后一条用户消息里的学习者指令**决定：含 `接着证明Or.inr` → 事故原译 `intro h` + 「本步只做了 intro h；其余（用 Or.inr 构造，并利用 univ 为真与 h 证明 And）请下一步继续。」；含 `看 h 能推出什么` → `intro h` + 「本步只做了 intro h；其余（看 h 能推出什么）请下一步继续。」；其余 → `intro h` + `先引入 h。`。【反馈】消息（`反馈证明卡 bug（…）`）不命中任何 fast 规则 → 落到慢 mock 模型，mock 记录其最后一条用户消息（verify 里 `modelRequests[*].lastUserContent` 与用户气泡双向核对）。
- **读数**：1440×1000、zh-CN、light 下渲染后的 DOM（全部 `.dslc-fence`：卡 kind、`.dslc-proof-id`/阶段、chip `statusText`/`data-status`、`goalCount` 与各 `.dslc-goal` 文本、tactic 行、`.dslc-goal-note` 首条 note、诊断、`[data-consult-kind]`、按钮、输入框值；每条 assistant 消息全文与去卡文本；每条 user 消息 bubble 文本/`textContent`/引用 chip；`data/quiz/default.json` 全量 state；`history/decisions.jsonl`（fast 行与 `proof` meta）；mock 请求记录；Host server log 新增行（按每步文件偏移切分：`route=`、`card fp=`、`proof-try`、`proof-try-rejected`、`proof-goal-guard`、`proof-advisor` 等）；截图在读数后从真实页面截取（先滚到目标用户气泡、临时拉高视口以容纳「用户气泡 + 回复 + 卡片」，再恢复 1440×1000；`shotInfo.fits=true`）。
- **断言**：`check(label, cond, detail)` 记账，失败写 `failures`；Before/After 各自断言场景行为（`before-*`/`after-*`），两侧都采集时追加 `compare-*`（修订/内核/种子/路径对照）。`SIDE=before` 或 `SIDE=after` 单独跑只写该侧 `*-verify.json`（不含 `compare-*`）；本目录两个 verify JSON 的原始读数来自同一次 `SIDE=both`（`capturedAt=2026-12-28T04:21:20.997Z`）。
- **一次断言重算（`PROOFMULTIGOAL_REPLAY=1`）**：原始 `SIDE=both` 采集里唯一失败是 `compare-b` 的**断言调用**漏传第 5 个实参（`guardRejectOk(wa, 4, 'Or.inr', WRONG_TARGET)` 应为 `(…, WRONG_TARGET, WRONG_TARGET)`，因为显式字面 `apply Or.inr` 记录的 `step` 是字面原文而非触发词；产品状态/note 均正确）。修正该断言后以 `PROOFMULTIGOAL_REPLAY=1 node reports/2026-12-28-proof-multi-goal/capture.mjs` 对**同一份已采集结果**重算断言：不重跑浏览器/DSH/内核，原始 `results` 与 `capturedAt` 原样保留，`meta.replay=true`、`meta.replayAt=2026-12-28T04:22:35.338Z` 记录重算时刻；断言逻辑与 `SIDE=both` 完全相同（同一 `runSideChecks` / `runCompareChecks`）。

## 观察与限定

1. **守卫命中 = 不写盘面 + 一条 ephemeral `goal-mismatch` 拒绝记录**（lead 最终决策，设计如此）：`proof_body` / `proof_stage` / `proof_done` / `history` / `issued_proof` / `last_card` / `last_decision` 全部不变（`stateSameExceptReject` 逐字段核对：把 `proof_last_reject`/`proof_pending_suggestion` 置 null 后两侧 state summary 完全相同），`translatorCalls=0`、无 `proof-try`（不判内核）、卡片 `diagnostics:[]` → 反馈仍 `diag：0`。唯一写入是 `proof_last_reject = {proofId, stage, instruction, step, diagnostics:[{code:'goal-mismatch', message:'当前目标 1/2 不是 Or.inr 要证的析取式；它属于目标 2/2。'}]}`：`step` 对自然语言计划 = 触发词 `Or.inr`（`a`），对显式字面 tactic = 字面原文 `apply Or.inr`（`b`，与 Before rejected 记录同 `step`/`instruction`，后续「为什么错」照原话引用）；诊断文案一律用触发词 `Or.inr`。这样后续「为什么错」由 `summarizeReject` 的 `goal-mismatch` 模板解释目标不匹配，而非「没有拒绝记录」。`proof-save`/`proof-rewind` 会清掉该 ephemeral 记录。本目录**未**单独采集「守卫后再问『为什么错』」的一轮。
2. **After 的 `partial` 有两条分支，均已真机覆盖**：`e-partial`（翻译器 note 未提剩余 → 新 suffix `（本步只做了其中的一步，作用于当前目标 1/2；其余请下一步继续——若它们属于后面的目标，需先完成当前目标 1/2）`）；`j-partial-mentioned`（翻译器 note 本身已提剩余，命中旧 `PARTIAL_NOTE_RE` → 追加 `（本步作用于当前目标 1/2；其余若属于后面的目标，需先完成当前目标 1/2）`，没有 `它们`）。两条分支 After 都是 `partial:true` + `goals:{current:1,total:2}` + 反馈末尾 `；partial=1`；Before 都不带目标上下文/partial。
3. **Before 的 `e` 与 `j` 翻译器回复是 mock 按指令生成的**：`e` 的 `先引入 h。` 与 `j` 的「本步只做了…其余…请下一步继续。」分别对应两条分支；事故原句 `a` 的 translator 回复逐字复刻现场（`intro h` + 「本步只做了 intro h；其余（用 Or.inr 构造，并利用 univ 为真与 h 证明 And）请下一步继续。」）。真实 LLM 在别的句子上可能给出别的 `step`/`note`（例如翻译器自己翻出 `apply Or.inr` 并被内核拒 → After 的 rejected 路径也有 `goal-mismatch` 解释）；这类翻译器随机性不在本次真机场景内（由 lead 的 `proof.test` fakeflow 覆盖）。
4. **元问题 `action` 字段**：`meta-edit`（c/g）的 fast meta `action='meta-edit'`、`questionKind='meta-edit'`、`consultKind='meta'`、`metaEdit:true`；#361 题面元问题（i）保持 `action='meta'`、`questionKind='meta'`、无 `metaEdit`；`goals:{current:1,total:2}` 仅在 N>1 时出现（本目录 10 个场景均为 2 目标）；`capability`（一次能走多步吗）分支未在真机场景内（lead 单测覆盖）。
5. **反馈摘要的目标上下文条件**：`client.js` 的 `proofFeedbackSummary` 仅当 `payload.goals.length > 1` 时在 `结果：<status>` 后加 `（阶段 N，当前目标 1/N，剩余 N 个）`；单目标卡保持旧形态 `结果：open`。本目录用 2 目标卡验证了前者；单目标形态由 lead 的 `client.smoke.cjs` 覆盖。
6. **`goals` 只在 N>1 时进 fast meta**：`a` 开卡 fast meta 无 `goals`（resume 路径的旧形状），accepted/guard/meta-edit 在 2 目标下都带 `goals:{current:1,total:2}`；Before 任何 fast meta 都无 `goals`/`partial`。
7. **卡内输入框的 `撤销一步`** 是 After 新行为（`parseCardRewind`，与 composer 短口令 `proof-intent.mjs` 同语义）：Before 当评论 note（`h-card-undo`）；After 回 stage 3（`h-card-undo`）。`f-undo` 用 composer 验证回归（两侧都回 stage 3）。正常卡上没有【撤销一步】按钮（#318）；`回到第 K 步` / `重做这题`（确认卡）/ `一次能走多步吗` 的卡内变体未在真机场景内（lead 单测覆盖）。
8. **未在本次 10 场景真机内覆盖**（由 After 自测覆盖，不在本目录断言内）：守卫后再问「为什么错」（`goal-mismatch` 解释）；`继续做题` / `回到证明` 组合；其它目标数（N=1 / N≥3）；`And.intro` 多步计划在析取目标上的放行（B2 收窄）与后置否定提及不拦（lead 的 `proof.test` fakeflow + 211 语料复核）；真实模型翻译器（本目录用 deterministic mock）。
9. **`after-verify.json` 的 After 修订**：采集时 `HEAD=ec026700`（含 `73557fbd`、`ec026700` 两个 docs-only commit；`73557fbd` 的 `proof-track §10.14 / README / REQUIREMENTS / STATUS` 与 `ec026700` 的 goal-mismatch 口径补记）；**运行时** = `c5ec96fd`。`afterRuntimeDirty=[]`、`afterCodeDirty=[]`；采集结束时工作树脏路径仅 `reports/2026-12-28-proof-multi-goal/`；采集后本目录随单独一笔 `docs(evidence)` 提交入库（仅 `reports/` + `proof-track` 一句备注），运行时代码 `c5ec96fd` 与采集 HEAD `ec026700` 不变。两个 verify JSON 的 `results`/`capturedAt` 来自这一次 `SIDE=both` 采集；断言在修正 `compare-b` 的一个漏传实参后用 `PROOFMULTIGOAL_REPLAY=1` 重算（见「复现 / 方法」；`meta.replay=true`、`meta.replayAt`）。
10. **截图**：真实应用 1440×1000 视口；为容纳整轮（用户气泡 + 回复 + 卡片），采集时临时把视口拉高到内容底部（`tall` 见 verify 的 `screenshots[*].shotInfo`，全部 `fits=true`），截完恢复 1440×1000。verify JSON 中 `token=` 出现 0 次（已脱敏）；`~/.dsh/.credentials.yaml` 只复制进隔离 `DSH_HOME`（0600），未触碰用户 live DSH。

## 文件清单

| 文件 | 说明 |
|---|---|
| `capture.mjs` | 真机采集脚本（10 场景 × 2 侧；场景过滤 / 侧过滤 / 端口与目录 env 见文件头） |
| `before-verify.json` | Before 侧元数据 + 10 场景全部 DOM/状态/决策/日志读数 + 检查结果（70 条 `before-*` + 28 条 `compare-*`），`failures=[]` |
| `after-verify.json` | After 侧同上 + 检查结果（71 条 `after-*` + 28 条 `compare-*`），`failures=[]` |
| `before-a-open.png` / `after-a-open.png` | a：`回到证明` 打开种子 stage 3 卡（2 目标） |
| `before-a-incident.png` / `after-a-incident.png` | a：卡内提交 incident 原句（Before：接受 `intro h` → stage 4 + 请下一步继续；After：只读 `只读说明`，盘面仍 stage 3 + 目标 1/2 / 2/2 / 整句未执行） |
| `before-b-open.png` / `after-b-open.png` | b：`回到证明` 打开种子 stage 4 卡（2 目标） |
| `before-b-orinr.png` / `after-b-orinr.png` | b：卡内提交字面 `apply Or.inr`（Before：rejected + `elab-tactic-failed`；After：只读 note，当前目标 1/2 不是析取式、`Or.inr` 属于目标 2/2） |
| `before-c-edit.png` / `after-c-edit.png` | c：卡内提交 `这个能改吗`（Before：`检查结果` 通用 check；After：`只读说明` 能改/撤销一步/重做这题） |
| `before-c-plan-edit.png` / `after-c-plan-edit.png` | c：卡内提交 `接着证明Or.inr。…这个能改吗`（Before：通用 check；After：meta-edit + `Or.inr` 计划属于目标 2/2） |
| `before-d-feedback.png` / `after-d-feedback.png` | d：草稿不提交 + 真点【反馈】（Before：`结果：open；diag：0`；After：`结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0`） |
| `before-e-accept.png` / `after-e-accept.png` | e：卡内提交 `intro h 然后先看 h 的情况` → 接受 stage 4（Before：旧 partial 后缀；After：`作用于当前目标 1/2` + 目标限定） |
| `before-e-feedback.png` / `after-e-feedback.png` | e：真点【反馈】（Before：`结果：open；diag：0`；After：`结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0；partial=1`） |
| `before-f-undo.png` / `after-f-undo.png` | f：composer `撤销一步` → stage 3（两侧同形回归） |
| `before-g-question.png` / `after-g-question.png` | g：阶段 3 + 原句 + `。这个能改吗`（Before：通用 check；After：meta-edit 能改 + `Or.inr` 属于目标 2/2，状态逐字节不变） |
| `before-h-card-undo.png` / `after-h-card-undo.png` | h：卡内 `撤销一步`（Before：评论 note，不改状态；After：rewind 到 stage 3） |
| `before-i-meta.png` / `after-i-meta.png` | i：`#361` 题面元问题（两侧同形只读 `meta`，不回归） |
| `before-j-accept.png` / `after-j-accept.png` | j：卡内提交 `intro h，然后看 h 能推出什么` → 接受 stage 4（Before：翻译器 note 原样；After：追加 `（本步作用于当前目标 1/2；其余若属于后面的目标，需先完成当前目标 1/2）`） |
| `before-j-feedback.png` / `after-j-feedback.png` | j：真点【反馈】（Before：`结果：open；diag：0`；After：`结果：open（阶段 4，当前目标 1/2，剩余 2 个）；diag：0；partial=1`） |
| `README.md` | 本报告 |
