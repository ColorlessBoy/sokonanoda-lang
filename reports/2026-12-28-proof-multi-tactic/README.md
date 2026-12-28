# #366 证明卡多步 tactic：一次追加多个 tactic / 跨目标计划排队+自动执行 / 末尾 meta / 批次撤销 / 部分失败 / #364 旧卡组合：Before / After 真机证据

本目录是 issue **#366**（[证明卡多步 tactic：一次追加多个 tactic（同目标多步 / 跨目标计划 / 末尾 meta / 撤销 / #364 旧卡）](https://github.com/ColorlessBoy/sokonanoda-lang/issues/366)）的
Before / After 真机对照证据，**两侧均已采集**：

- **Before** = `1a60e483`（基线，含 #364；干净工作树 `/private/tmp/proof366-before-wt`，`beforeWorktreeDirty=[]`；采集于 `2026-12-28T08:50:24Z` = 16:50:24 +08）。
- **After** = `11707b48`（worktree HEAD；提交链 5 笔：`a81d4937 feat(engine): #366 多 tactic 批次/待执行计划/批次撤销（engine + learn 桥）` → `c3a4ae4e feat(proof): #366 多步翻译/跨目标计划排队与自动执行/批次撤销/部分失败（skill flow）` → `58a57e3c feat(proof-ui): #366 待执行计划块 + 【执行计划】【取消计划】+ 反馈摘要` → `918e3626 docs(proof): #366 契约/as-built/入口/教师技能/需求与状态` → `11707b48 test(proof): #366 C 场景钉死多步 prompt 规则`；采集于 `2026-12-28T09:09:33Z`–`09:17:13Z` = 17:09–17:17 +08；`afterHeadAtEnd=11707b48`）。
- **检查计数**：`before-verify.json` **40/40 ✓**（6 `harness-*` + 20 `before-*` + 14 `compare-*`）、`after-verify.json` **62/62 ✓**（6 `harness-*` + 42 `after-*` + 14 `compare-*`）；**两边 `failures=[]`**；去重合计 82 条断言（Before 20 + After 42 + harness 6 + compare 14）。
- **工作树状态（诚实记录）**：After 采集时 `afterImplDirty=[]`、`afterDocDirty=[]`、`beforeWorktreeDirty=[]`；`afterReportDirty=['reports/2026-12-28-proof-multi-tactic/']`（仅本证据目录未跟踪）。即 **After 采集时工作树 = 已提交的 `11707b48`**，无未提交实现/文档。
- **内核**：两侧同一份 **fresh baseline-source release build** `/private/tmp/proof364-before-wt/target/release/sokonanoda`（`sokonanoda 0.100.0`，sha256 `8365323b6d50fc9b8f1ea10d1acb60931930a0e01ab7766aaa0f6dffe8e5c894`）；**本 PR 不改 Rust 内核**，两侧各跑自己 worktree 的 plugin JS + `courses/set-theory/knowledge/engine.py` + `learn/*.py`（Before 侧 `learn/*.py` 是基线版）。注意 `~/.local/share/sokonanoda/bin/sokonanoda` 缓存对 proof 测试已过期，本证据不用它。
- **运行时**：真实 `dsh 0.3.0-rc.2` Web + 真实 headless Chrome（Chromium via CDP，1440×1000 视口，zh-CN，light）+ 本地 mock LLM；Node `v24.22.3`、`darwin-arm64`；端口 Before 3990-3999 / mock 4050-4059、After 4000-4009 / mock 4060-4069、CDP 9388；隔离 `DSH_HOME`/`SOKO_DSH_DATA` 在 `/tmp/proofmultitacticcap/`（不触碰真实 `~/.dsh` 数据与 live DSH `:3082`）。

## 一句话

用户 2026-12-28 11:39 原话：**「请改成：理解我的步骤，如果是需要多个tactic，就添加多个tactic」**。
Before（`1a60e483`）：证明卡只有「一步」翻译——用户明确的多步计划被旧 4d「只做一步」压成 `intro h`、跨目标计划在目标 1/2 上执行并污染它、带末尾 `这个能改吗` 的整句被判问句丢计划、`apply Or.inr` 对非析取目标只给通用内核失败、闭合后 `撤销一步`/`撤销闭合` 只回 `last.stage-1`、多步计划某步失败没有部分落盘语义。
After（`11707b48`）：
1. **同目标多步 → 一次追加多个 tactic**：翻译器 prompt 改为 `steps:[{step,note},…]` 多步形状；学习者明确步骤按序全部追加（`proof_body` 每步一个条目），note 列出实际追加的 tactics；`c`/`e`/`f` 一次提交追加 5 步并闭合。
2. **跨目标计划 → 归属 + 排队 + 自动执行**：`a` 在 stage 3 输入原句 → 确定性 goal-shape guard 判为「目标 2/2」，**body 不变**（stage 3）、0 次翻译、计划存 `proof_pending_plan`、卡上 `[data-pending-plan]` 块 + 【执行计划】/【取消计划】；6 次单行提交闭合目标 1 后（stage 9），**同一提交内自动执行**排队计划（翻译器收到原句 + plan-auto 提示 → 5 步）→ `closed 14`，`batchStart=8`。
3. **末尾 meta 单独回答**：`b` 的 `…。这个能改吗` 先剥离 meta → plan 照常排队 → 回复尾部附 `关于「这个能改吗」：能改。现在停在第 3 步，当前目标 1/2。…`；不再 0 步丢计划。
4. **目标形态解释**：`d` 的 `apply Or.inr` 由 goal-guard 解释（当前目标 1/2 是蕴含式/还不是析取式；目标 2/2 先 `intro` 才是；可把整组计划写成一句话排队），不是通用 `apply 的目标不匹配`；`proof_last_reject.code='goal-mismatch'` 供「为什么错」。
5. **批次撤销**：一次提交 = 一个 undo 批（`proof_last_batch={start,end}`；闭合快照 `batchStart`）。`c/e`/`i`/`f` 的 5 步批 `batchStart=9` → 【撤销闭合】/闭合后 `撤销一步` 回 **9**（不是 13）；开放批次 `k`（stage 13, batch 9-13）`撤销一步` 回 **9**（`proof-batch-undo from=13 to=9`）；`a` 的「闭合步 + 自动计划」同一批 → 回 **8**。
6. **部分失败**：`k` 5 步计划第 5 步错（`exact h2`）→ repair 仍返回同批（duplicate）→ 已验证前缀 4 步落盘（stage 13, 1 goal, 留 1 步）＋ 失败步骤诊断（`step=14`、`elab-unknown-identifier`）＋ note 报第 5 步、草稿回填原句；`proof_last_reject.stage=13`。
7. **提示/下一步不清计划**：`h` 在计划排队时【提示】/`下一步` 回答当前目标 1/2（折叠建议 `intro h`）并保留计划；【执行计划】未就绪时只解释（`executed:false, reason:'not-ready'`）；【取消计划】清计划；重新提交原句可重新排队。
8. **#364 旧卡组合**：`f` 旧 stage-9 卡在 stage 10 提交多步计划 → 先 `rewind --keep-future` 回 9，再把 5 步作为**一个批次**追加 → `closed 14`（`batchStart=9`，`rewoundFrom=10`）；旧 stage-10 分支因收口不可恢复被清（`proof_future=null`，note「已回退（未保留）」与 state 一致）。

## 契约 / 选择器 / 审计字段（证据断言依赖）

**待执行计划块**（goal 卡内，goals 区之后；client.js）：
- 外层 `[data-pending-plan]` + `data-pending-plan-target="2/2"`；子元素 `[data-pending-plan-title]`（`待执行计划（目标 2/2）`）、`[data-pending-plan-status="waiting|ready"]`（`完成当前目标 1/2 后自动执行…` / `目标已轮到：点【执行计划】…`）、`[data-pending-plan-instruction]`（学习者原句）、`[data-pending-plan-goal]`（`目标 2：…`）。
- 按钮：`button[data-action="proof-plan-execute"]`（`data-execute-plan="1"`，label 执行计划）、`button[data-action="proof-plan-cancel"]`（`data-cancel-plan="1"`，label 取消计划）；顺序 **提交 → 提示 → 执行计划 → 取消计划 → 恢复第 N 步 → 换题 → 反馈**（证据断言 `hint < execute < cancel < swap`）。
- 卡片 tag：`> P · 执行计划 @s=3#hash` / `> P · 取消计划 @s=3#hash`；提交/提示/撤销闭合等沿用 `@s=<stage>#<hash>`（#364）。

**decisions fast 行（= `quiz_meta.proof`）**：
| 动作 | 关键字段 |
|---|---|
| 排队（guard） | `source:'goal-plan'`, `intent:'cross-goal-plan'`, `outcome:'note'`, `goals:{current:1,total:2}`, `goalGuard:{kind:'other-goal',shape:'or',trigger:'Or.inr',otherGoal:2,total:2}`, `pendingPlan:{target:2,total:2,instruction,replaced:false}`, `suggestion:{offered:true,step:'intro h',closes:false}`, `candidates` |
| 多步 accepted/closed（翻译） | `appendedSteps`, `batchStart`, `steps`（本批全部，≤12×200）, `translator:{steps,plan,note,evidence}`, `candidates`；closed 时 `goals` 键被移除；`closePolicy:'translated'` |
| 字面步 + 自动计划（`a` close6、`i` close6） | `source:'literal'`, `literal:true`, `appendedSteps`（含自动计划）/`batchStart`/`steps`, `planExecution:{target,total,instruction,outcome,attempts,acceptedSteps?,steps?,plan?,evidence?,note?}`；`translator` 缺省（字面路径） |
| 手动【执行计划】 | `source:'plan-execute'`, `intent:'plan-execute'`, `executed:true`, `closePolicy:'plan'`, `appendedSteps:5`, `batchStart:9`, `steps:PLAN5`, `plan:{target,total,instruction}`, `planExecution:{outcome:'accepted',attempts:1,acceptedSteps:5,steps:PLAN5,plan.closes:true}`, `candidates:{generated:0,verified:0,closes:0}`, `translatorNote` |
| 【执行计划】未就绪 | `source:'plan-execute'`, `intent:'plan-execute'`, `executed:false`, `reason:'not-ready'`, `pendingPlan:{target:2,total:2,instruction}` |
| 【取消计划】 | `source:'plan-cancel'`, `intent:'plan-cancel'`, `cancelled:true`, `pendingPlan:{target,total,instruction}` |
| 自动执行失败（`i` close6） | `outcome:'accepted'`, `source:'literal'`, `appendedSteps:1`, `batchStart:8`, `steps:[字面闭合步]`, `planExecution:{outcome:'empty-translation',attempts:1,note}` |
| 部分失败（`k`） | `outcome:'partial'`, `appendedSteps:4`, `batchStart:9`, `steps:prefix4`, `failedStepIndex:5`, `failedStep:'exact h2'`, `totalSteps:5`, `translator:{steps:PARTIAL5,note,plan,evidence}`, `candidates` |
| 目标形态守卫（`d`） | `outcome:'note'`, `source:'goal-guard'`, `intent:'wrong-target'`, `literal:true`, `goalGuard:{kind:'literal-other-goal',shape:'or',trigger:'Or.inr',otherGoal:2,total:2}`；`proof_last_reject.diagnostics[0].code='goal-mismatch'` |
| meta（`b`） | 排队字段 + `metaQuestions:['这个能改吗']` |
| 撤销/回到第 N 步 | `outcome:'open'`, `source:'rewind'`, `intent:'rewind'`, `rewoundFrom:<原 stage>`；`撤销闭合` → `outcome:'reopen'`, `source:'reopen'`, `reopened:true`, `stage:9` |

**服务日志**（关键行，`proof-*`）：`proof-plan-queue id=… stage=3 current=1/2 target=2/2 trigger=Or.inr source=guard pending=1 replaced=0 suggestion=1`；`proof-goal-guard id=… kind=other-goal trigger=Or.inr current=1/2 other=2 stage=3 literal=1`；`proof-plan-execute id=… target=2/2 source=auto|manual outcome=accepted|empty-translation [accepted=5] steps=5`；`proof-batch id=… appended=5 start=9 end=14 autoPlan=0|1`；`proof-batch-undo id=… from=13 to=9`；`proof-partial id=… appended=4 failedIndex=5 total=5`；`proof-repair id=… attempt=1 codes=elab-unknown-identifier`；`proof-try-rejected id=… attempt=2 … diag=same-step`；`proof-plan-cancel id=… stage=3 target=2/2`；`proof-card-state id=… action=proof-step cardState=current|old|closed cardStage=… currentStage=… [rewoundFrom=10]`。注：`proof-plan-execute` 的手动成功路径不另打 `proof-batch` 行（`batchStart` 在 meta 与闭合快照里）；自动计划（`a`/`i` 的 close6）仍由 `acceptedReply` 打 `proof-batch … autoPlan=1`。

## 种子与夹具（用内核实测，不靠文本假设）

用基线 `engine.py proof-from-choice --qid I.11.symdiff-4` 派生 `from-choice/I.11.symdiff-4/symmDiff_univ`（`.exercise` 写进 seed 的 `derived_proofs[P]`；否则 `proof-next`/恢复报 `unknown-proof`）。内核逐条验证（`harness-fixture-*` 6 条，两侧都跑）：
- `STAGE3 = ["unfold symmDiff","apply Set.ext","intro x\n  constructor"]` = **3 条 body**，**2 goals**（goal 1 正向蕴含；goal 2 反向蕴含→析取）。全标 14 条。
- **stage 9（goal 2 当前）** = STAGE3 + 6 条单行：`intro h` / `apply Or.elim h` / `intro h2` / `exact False.elim ((And.right h2) True.intro)` / `intro h2` / `exact And.right h2` → 9 条 body、1 goal。
  - 说明：任务书里另给过 4 条版闭合（把两支各并成一条多行块）→ 实测是 **stage 7**（不是 9）；本证据统一用 6 条单行版，使「stage 9 → +5 = **14**」与用户现场（14 步闭合）一致；两种写法都被内核接受（见 `harness-fixture-*` 与 `fixture.goal1ClosingStage`）。
- `GOAL2_PLAN = ["intro h","apply Or.inr","apply And.intro","exact True.intro","exact h"]`；`STAGE9 + PLAN = 14` 条、0 goals、`symmDiff_univ` checked、无诊断。
- stage 3 + `apply Or.inr` → 内核 `elab-tactic-failed`：`` `apply` 的目标不匹配：`Or.inr` 的结果是 `A ∨ B`… ``（Before `d` 的证据）。
- `k` 前缀 4 步（`intro h`,`apply Or.inr`,`apply And.intro`,`exact True.intro`）→ 13 条、1 goal（`¬ A x`）、无诊断；再 `exact h2` → `elab-unknown-identifier: unknown identifier h2`。

种子（`buildSeed`）：`issued_proof=P`、`proof_body` = STAGE3 或 STAGE9、`proof_stage[P]`、`proof_done={}`、`proof_skipped=[]`、`skipped=[]`、`last_card='proof'`、`history=[]`、`issued_qid=null`、`last_decision=null`、`derived_proofs={P:exercise}`、`proof_future=null`、`last_proof_close=null`、`proof_last_reject=null`、`proof_pending_suggestion=null`、`proof_pending_plan=null`、`proof_last_batch=null`（后两个是 #366 字段；基线 `load_state` 的 `base.update(state)` 让它们在 Before 侧保持惰性 `null`）。**两侧 seed 逐字节相同**（`compare-seeds`）。

## Harness 与 mock 诚实性

- **真机**：每个场景起一套独立 `DSH_HOME`/`SOKO_DSH_DATA`（`/tmp/proofmultitacticcap/`），真实 `dsh web`（`--profile web` + 插件 `dsh plugin add <side worktree>/dsh/plugins/sokonanoda-dsh`）+ 真实 headless Chrome CDP；每个动作是**真 composer 输入**（`Input.insertText`+Enter）或**真卡片 textarea + CDP 鼠标点按钮**；读数来自 DOM（1440×1000 innerText/属性）、`quiz/default.json`、`history/decisions.jsonl`、mock jsonl、Host 服务日志。
- **mock LLM 按收到的 prompt 自适应（不按 side 硬编码）**：system 含 `"steps"`/`按顺序追加`（After 多步 prompt）→ 返回 `{"steps":[…5 步…],"note":"按你的多步计划全部追加…","plan":{"uses":["h"],"closes":true},"evidence":"…"}`；旧单步 prompt（Before，仅 `"step"`）→ 返回 `{"step":"intro h","note":"本步只做了 intro h；其余请下一步继续"}`（旧 4d 规则）→ 复现事故现场。自动执行请求带 `这是在执行学习者之前记下的跨目标计划`（`planAuto=true`，prompt 含 `学习者这一步：<原句>`）。场景级覆盖：`i` 第 1 次翻译调用（自动执行）返回 `{steps:[],note:"翻译器暂时给不出步骤"}`、第 2 次（手动【执行计划】）返回 5 步；`k` 两次调用都返回 `…+ exact h2` 坏批次（repair → duplicate）。标题/慢模型请求返回固定短文本；**所有场景 `model` 请求 = 0**（无回落慢模型）。
- **可复现/断点**：每跑完一个场景把该侧结果落盘 `path.dirname(CAP)/proofmulti-<side>-results.json`（本次 `/tmp/proofmulti-after-results.json`）；`PROOFMULTI_RESUME=1`（或 `--resume`）在 side/revision/kernel/场景集合一致时复用缓存，只重跑断言+compare+写 verify（改 check 后 ~12s 出结果，不必重跑 7 分钟真机）。After 正式采集时 `afterImplDirty=[]` 已在 `after-verify.json` 证明。

## 场景证据（Before / After 实测）

截图均在 1440×1000、zh-CN、light 下；卡片高于视口时临时拉高视口（`tall`），**全部 `fits=true`**（`shotsOk` 断言 19+31 张存在且 >2KB）。每场景 Before/After seed 相同。

### a-cross-goal-queue（用户原句 A；核心场景）
- 动作：`回到证明` → 卡片输入原句 A 提交 → （After）6 次单行字面提交 `intro h`/`apply Or.elim h`/`intro h2`/`exact False.elim …`/`intro h2`/`exact And.right h2`。
- **Before**：翻译器 1 次（单步）→ 只做 `intro h`，**stage 4**（`body=STAGE3+intro h`，goal 1 被污染），计划丢失（无 `proof_pending_plan`/无计划块/无按钮）；`translation` 回复 note=`本步只做了 intro h；其余请下一步继续`；`fallback`/model=0。截图 `before-a-1-plan-queued.png`（Before 在 `queue` 后即止；`close1..close6` 为 After-only 步骤）。
- **After**：
  - `queue`：**body 保持 STAGE3**、stage 3、2 goals；**0 次翻译**；`proof_pending_plan={proofId:P, stage:3, targetIndex:2, total:2, instruction:原句A, targetGoal:goal 2, targetGoalKey:…}`；卡 `status=note`（chip 只读说明）；note：`你的这组步骤（含 Or.inr）属于目标 2/2（…），不是当前目标 1/2（…）——本子集没有 swap/跨目标跳转，现在不能直接执行。已记下你的计划：等目标 2/2 成为当前目标后按顺序自动执行（也可发「执行计划」/「取消计划」）；没有写盘。当前目标 1/2 可先做：intro h（…）`；`[data-pending-plan]` target `2/2`、status `waiting`、instruction=原句A、goal `目标 2：…`；按钮 执行计划/取消计划（在 提示 后、换题 前）；audit `source:'goal-plan', intent:'cross-goal-plan', goals:{1,2}, goalGuard:{kind:'other-goal',shape:'or',trigger:'Or.inr',otherGoal:2,total:2}, pendingPlan:{2,2,instruction,replaced:false}, suggestion:{offered:true,step:'intro h',closes:false}, candidates`；日志 `proof-plan-queue … stage=3 current=1/2 target=2/2 trigger=Or.inr source=guard pending=1 replaced=0 suggestion=1`；`proof-try` 0 行。截图 `after-a-1-plan-queued.png`。
  - `close1`–`close5`：字面步，stage 4→8（每步一个 batch `3-4`…`7-8`）；计划仍在（`plan=2/2@3`）、块 `waiting`、卡上 note 追加 `你的目标 2/2 待执行计划仍保留（先完成当前目标；提示/下一步不会清掉它，也可【取消计划】）。`；0 次翻译；`proof-plan-execute` 未触发。截图 `after-a-2-close-stage6.png`（stage 6, 3 goals）。
  - `close6`：字面 `exact And.right h2` 闭合 goal 1（stage 9）→ **同一提交内自动执行**排队计划：翻译器 1 次（`multiCapable=true, planAuto=true, instruction=原句A, replySteps=PLAN5`）→ 5 步全部落盘并闭合 → **closed 14**（`last_proof_close={stage:14, batchStart:8, body:14}`、`done={P:true}`、`proof_pending_plan=null`、`proof_last_batch=null`、`proof_future=null`、`body=[]`、`history` 1 条 mark-proof solved）。卡：stage 14、closed、0 goals、14 行（第 9–14 行 = `exact And.right h2` + PLAN5）、`撤销闭合` 按钮 `data-reopen="8"`、计划块/按钮消失、输入框消失。note：`目标 2/2 已轮到：已自动执行你记下的计划（一次追加 5 步）：intro h、apply Or.inr、apply And.intro、exact True.intro、exact h。证明闭合！本次一次追加 6 步（第 9–14 步）：exact And.right h2、intro h、apply Or.inr、apply And.intro、exact True.intro、exact h。可按【撤销闭合】整批回到第 8 步（含自动执行的计划），或【继续做题】。` audit：`outcome:'closed', source:'literal', closePolicy:'literal', literal:true, appendedSteps:6, batchStart:8, steps:[…6], planExecution:{target:2,total:2,instruction:A,outcome:'accepted',attempts:1,acceptedSteps:5,steps:PLAN5,plan:{uses:['h'],closes:true},…}`，无 `translator`/`goals` 键；日志 `proof-plan-execute … target=2/2 source=auto outcome=accepted steps=5`、`proof-batch … appended=6 start=8 end=14 autoPlan=1`、`lit=0` proof-try ×5（idx 1/5…5/5）、`lit=1` ×1。截图 `after-a-3-auto-closed.png`、`after-a-4-auto-user.png`。
- 备注：`close6` 的 `batchStart=8` 是「一次提交=一个 undo 批」的必然（该提交 = 字面闭合步 + 自动计划），与 `c`/`e`/`i`/`f` 的 `batchStart=9`（纯 5 步计划提交）不同，见 `compare-a` 与 `e`。

### b-meta-plan（原句 B = 计划 + `这个能改吗`）
- **Before**：整句带「吗」→ `analysis.question` → 只读 consult（`source:'consult'`, `consultKind:'check'`）；0 翻译、0 步；body 仍 STAGE3、无计划；note 含 `还差 2 个目标…证明还没闭合…`，**不回答 `能改`**；无计划块/按钮。截图 `before-b-1-meta-plan.png`、`before-b-2-meta-user.png`。
- **After**：meta 剥离（`metaQuestions:['这个能改吗']`）→ 剩余动作 `接着证明Or.inr。右半部分是一个And，univ就是True，然后另一个就是h` 排队（`instruction` 不含 `能改`；`goalGuard` 同上；`pendingPlan.replaced=false`）；body 仍 STAGE3、`plan=2/2@3`、0 翻译/0 model；note = 排队说明 + `关于「这个能改吗」：能改。现在停在第 3 步，当前目标 1/2。改上一步：在聊天框发「撤销一步」（整批提交会整批退回；精确回退到某一步发「回到第 K 步」），再重新提交；整题重来：「重做这题」（会先确认）。你的目标 2/2 计划还在待执行队列里（没丢）：等它成为当前目标后自动执行，也可发「执行计划」/「取消计划」。这条提问本身没有改证明体、也没有执行步骤。`；块 waiting `2/2`。截图 `after-b-1-meta-plan.png`、`after-b-2-meta-user.png`。

### c-goal2-direct（stage 9 当前 goal 2 直接多步句）
- 句子 C：`先 intro h，然后证明 Or.inr；右半部分是一个 And，用 And.intro 拆开；univ 用 True.intro；最后用 h 收尾。`（`analysis.kind=imperative-complete`，但当前目标无一步闭合候选 → 交翻译器）。
- **Before**：翻译器 1 次（单步 `intro h`）→ **stage 10**（`body=STAGE9+intro h`，1 goal，open，未闭合），1 步；无 batch/`appendedSteps`/`proof-batch`。截图 `before-c-1-direct-closed.png`、`before-c-2-direct-user.png`。
- **After**：**一次提交 5 步** → **closed 14**（`batchStart=9`、`reopen=9`）；卡 14 行、0 goals、`撤销闭合` `data-reopen="9"`；note `证明闭合！本次一次追加 5 步（第 10–14 步）：intro h、apply Or.inr、apply And.intro、exact True.intro、exact h。可按【撤销闭合】整批回到第 9 步，或【继续做题】。`；audit `outcome:'closed', source:'translator', closePolicy:'translated', appendedSteps:5, batchStart:9, steps:PLAN5, translator:{steps:PLAN5, plan.closes:true, note:'按你的多步计划全部追加（…）', evidence}, candidates`；日志 `proof-plan … steps=5`、`proof-batch … appended=5 start=9 end=14 autoPlan=0`、`lit=0` ×5；翻译器 1 次（`multiCapable=true, planAuto=false, instruction=句子C`）。截图 `after-c-1-direct-closed.png`、`after-c-2-direct-user.png`。

### d-orinr-wrong-target（stage 3 字面 `apply Or.inr`）
- **Before**：字面路径 → 内核 `elab-tactic-failed`：`apply 的目标不匹配：Or.inr 的结果是 A ∨ B，无法对齐当前目标 …`；卡 `status=rejected`、1 条诊断（`data-diag-code=elab-tactic-failed`、`step=4`、`msg` 含 `目标不匹配`）；note `你写的是明确 tactic，内核不接受；快思考不会把它换成别的策略。按诊断改一下再提交。`；`proof_last_reject={stage:3, step:'apply Or.inr', diagnostics[0].code:'elab-tactic-failed'}`；输入框保留 `apply Or.inr`；body 不变；无 `proof-goal-guard` 日志。截图 `before-d-1-wrong-target.png`。
- **After**：goal-guard 命中（**0 次翻译、0 次 proof-try**）：卡 `status=note`、`diagCount=0`、`consult.kind='meta'`（chip 只读说明）、输入框保留 `apply Or.inr`；note `当前目标 1/2 是 …，现在还不是析取式——直接 Or.inr 用不到它上面（先 intro 之后才可能对上）；目标 2/2（…）先 intro 之后才是析取式。如果是目标 2/2 的证法，请把整组计划写成一句话（如「先 intro，再 Or.inr…」），会先记下来、等那个目标轮到时自动执行；没有写盘。`；`proof_last_reject.diagnostics[0]={code:'goal-mismatch', message:'…当前目标 1/2…目标 2/2…'}`；audit `outcome:'note', source:'goal-guard', intent:'wrong-target', literal:true, goalGuard:{kind:'literal-other-goal',shape:'or',trigger:'Or.inr',otherGoal:2,total:2}`；日志 `proof-goal-guard … kind=other-goal trigger=Or.inr current=1/2 other=2 stage=3 literal=1`；state 仅元数据写（body/stage/done 不变、无 plan/batch）。截图 `after-d-1-wrong-target.png`。

### e-batch-undo（批次撤销：闭合卡 + 开放批）
- **Before**：`plan` 只加 `intro h` → stage 10（无闭合卡/无【撤销闭合】/无 batch/close）；`撤销一步`（composer）→ 普通单步 rewind **10→9**（`source:'rewind'`；无 `proof-batch-undo`）。截图 `before-e-1-plan-closed.png`、`before-e-4-undone.png`。
- **After**：
  - `plan` → closed 14（`batchStart=9`, `reopen=9`），翻译器 1 次（多步 5 步）；截图 `after-e-1-plan-closed.png`。
  - 点闭合卡【撤销闭合】（tag `> P · 撤销闭合 @s=14#f891a6d1`）→ **stage 9**（不是 13；`body=STAGE9`，1 goal，9 行；`done` 清空、`last_proof_close=null`、`history` 清掉 mark-proof、`plan/batch/future` 均 null、`issued_proof=P`）；note `已撤销闭合，回到第 9 步；可以重新提交或继续写（再闭合会重新记录一次收口）。`；audit `outcome:'reopen', source:'reopen', reopened:true, stage:9, cardState:'closed', cardStage:14, currentStage:14, stateToken:'s=14#…'`；日志 `proof-card-state … action=proof-reopen cardState=closed cardStage=14 currentStage=14 …`。截图 `after-e-2-reopened.png`。
  - 重新提交句子 C → 再次 closed 14（`batchStart=9`；翻译器第 2 次调用，多步 5 步）；截图 `after-e-3-reclosed.png`。
  - 纯文本 `撤销一步`（闭合态）→ `classifyIntent` → `proof-reopen`（`intent:'reopen', reason:'undo-close-command'`）→ **stage 9**（不是 13）；note 同上；audit `outcome:'reopen', reopened:true, stage:9, reason:'undo-close-command'`；日志 `proof-card-state … action=proof-reopen cardState=command cardStage=- currentStage=14 …`。截图 `after-e-4-undone.png`。

### f-old-card-batch（#364 旧卡 + 多步计划）
- 动作：`回到证明`（stage 9 卡）→ 在该卡提交 `intro h`（→ stage 10，旧 stage-9 卡留在聊天里）→ 在**旧 stage-9 卡**的输入框提交句子 C。
- **Before**：旧卡 token `@s=9#07160616` 解析为 old → 先 rebase 回 9（`rewoundFrom=10`）→ 旧单步翻译器只返回 `intro h` → 又回到 **stage 10**（`body=STAGE9+intro h`，与提交前相同；旧 stage-10 分支同体被丢：`proof_future=null`）；note `已回到第 9 步（旧卡）继续；原第 10–10 步（共 1 步）已回退（未保留）。 本步只做了 intro h；其余请下一步继续`；未闭合、无计划/batch/auto-plan。截图 `before-f-1-old-batch-closed.png`、`before-f-2-old-user.png`。
- **After**：旧卡提交 → rebase 9（`rewoundFrom=10`）→ **一个批次 5 步**（翻译器 1 次：`multiCapable=true, planAuto=false`，句子 C；这是当前目标 2 的直接计划，无 plan-auto 提示）→ **closed 14**（`batchStart=9`、`reopen=9`、`done={P:true}`）；旧 stage-10 分支在收口时不可恢复被清：`proof_future=null`，note `已回到第 9 步（旧卡）继续；原第 10–10 步（共 1 步）已回退（未保留）。 证明闭合！本次一次追加 5 步（第 10–14 步）：intro h、apply Or.inr、apply And.intro、exact True.intro、exact h。可按【撤销闭合】整批回到第 9 步，或【继续做题】。`（**note 的「已回退（未保留）」与 `proof_future=null` 一致**）；audit `cardState:'old', cardStage:9, currentStage:10, rewoundFrom:10, outcome:'closed', source:'translator', closePolicy:'translated', appendedSteps:5, batchStart:9, steps:PLAN5, translator:{…}, no planExecution/goals`；日志 `proof-card-state … cardState=old cardStage=9 currentStage=10 … rewoundFrom=10`、`proof-batch … appended=5 start=9 end=14 autoPlan=0`、`lit=0` ×5、`lit=1` ×0、无 `proof-plan-execute`。截图 `after-f-1-old-batch-closed.png`、`after-f-2-old-user.png`。

### g-undo-rewind（回归：`回到第 9 步` / `撤销一步`）
- 动作：stage 9 → `intro h`（10）→ `回到第 9 步`（9）→ `intro h`（10）→ `撤销一步`（9）。
- **Before / After 状态一致**：9→10→9→10→9，`body` 均 `STAGE9`/`STAGE9+intro h`；note `已回到第 9 步（截断后重新判卷）。从这里接着写。`；`rewoundFrom` 均为 10；`last_batch` rewind 后清空。
- 差异（After 新语义）：After 的 `撤销一步` 走 batch 路径（该步 batch `{9,10}`，`start=9`，同样回 9）并多一行 `proof-batch-undo id=… from=10 to=9`；显式 `回到第 9 步` 仍是精确 target（无 batch-undo 行）。Before 无 `proof-batch-undo`。截图 `before-g-1-rewind.png`/`before-g-2-undo.png`、`after-g-1-rewind.png`/`after-g-2-undo.png`。

### h-hint-pending-plan（提示/下一步保留计划；执行计划未就绪；取消；重新排队）
- **Before**：queue 同 a（stage 4、计划丢失）；`提示`（stage 4）：`status=note`、`hints=0`、note `这题没有课程提示。可以按「目标形态」从下面这句话想起：`，`suggestion.offered:false`；`下一步`（stage 4）：`还差 2 个目标…当前目标下没找到可自动验证的一步…`、`suggestion.offered:false`、`consultKind=next`；无计划块/按钮；步骤只到 `resume,queue,hint,next`。截图 `before-h-1-plan-queued.png`、`before-h-2-hint.png`、`before-h-3-next.png`。
- **After**（stage 3，计划排队中）：
  - `hint`：只读提示卡 `status=note`、`hints=0`（stage 3 无课程提示）但 **折叠建议 `intro h`**（`hintSuggestionFolded=true`, `suggestion:{offered:true,step:'intro h',closes:false}`）；note `这题没有课程提示。可以按「目标形态」从下面这句话想起： 你的目标 2/2 待执行计划仍保留（先完成当前目标；提示/下一步不会清掉它，也可【取消计划】）。`；body STAGE3、`plan=2/2@3` 不变；块 waiting `2/2` + 按钮保留；0 翻译。截图 `after-h-1-plan-queued.png`（queue 后）、`after-h-2-hint.png`（提示后）。
  - `next`（composer `下一步`）：`proof-consult`；note `… 还差 2 个目标（当前目标：…）。可选下一步：intro h（可能还留子目标）… 你的目标 2/2 待执行计划仍保留（…）。`；`suggestion:{offered:true,step:'intro h'}`；计划/块/按钮保留；0 翻译。截图 `after-h-3-next.png`。
  - `exec-wait`（点【执行计划】tag `@s=3#9d4ceeaa`）：未就绪 → `status=note`；note `待执行计划属于目标 2/2（…）；当前目标 1/2 还没完成，暂时不能执行。先完成当前目标后会自动执行，也可以发「取消计划」丢弃它。`；audit `source:'plan-execute', intent:'plan-execute', executed:false, reason:'not-ready', pendingPlan:{2,2,instruction:A}`；无 `proof-plan-execute id=` 执行日志（只有 `proof-card-state … action=proof-plan-execute cardState=current cardStage=3 currentStage=3`）；body/计划不变、块仍 waiting。截图 `after-h-4-execute-notready.png`。
  - `cancel`（点【取消计划】tag `@s=3#…`）：`proof_pending_plan=null`、body STAGE3；note `已取消待执行计划（原话：「…」）；当前证明体仍停在第 3 步，没有改动步骤。需要时把计划重新写一遍即可。`；块/按钮消失；audit `source:'plan-cancel', intent:'plan-cancel', cancelled:true, pendingPlan:{…}`；日志 `proof-plan-cancel … stage=3 target=2/2`。**`proof_pending_suggestion` 是 advisor 建议（`intro h`），不是计划，cancel 不清它**（状态里仍有，属预期）。截图 `after-h-5-cancelled.png`。
  - `requeue`（重新提交原句 A）：计划重新排队（`2/2@3`, `replaced:false`）；块 waiting；audit `source:'goal-plan'`；日志 `proof-plan-queue … stage=3 … pending=1 replaced=0 suggestion=1`；0 翻译/0 model。截图 `after-h-6-requeued.png`。

### i-plan-execute-ready（自动执行失败保留计划 → 手动【执行计划】）
- **Before**：只跑 `resume,queue`（stage 4，无计划/块/按钮/plan 日志）。截图 `before-i-1-plan-queued.png`。
- **After**（stage 3 种子）：queue（2/2@3）→ `close1..close5` 字面步（stage 4→8，计划保留、块 waiting、每步 note `待执行计划仍保留…`）→ `close6`（`exact And.right h2`）：goal 1 闭合（stage 9）但**自动执行翻译器调用失败**（`i` 策略：第 1 次翻译调用返回 `{steps:[],note:"翻译器暂时给不出步骤"}`）→ body 落 stage 9（`STAGE9`、1 goal、open、`batch=8-9`）、**计划保留且 ready**（`plan=2/2@3`；块 `status=ready`、`目标已轮到：点【执行计划】…` + 【执行计划】/【取消计划】）；note `已按你的步骤追加 1 步（第 9 步）：exact And.right h2。 目标 2/2 已轮到，但自动执行你记下的计划没有成功：翻译器没给出可执行步骤；计划仍保留（可发「执行计划」重试，或「取消计划」后重新写）。`；audit `outcome:'accepted', source:'literal', appendedSteps:1, batchStart:8, steps:['exact And.right h2'], planExecution:{outcome:'empty-translation',attempts:1,note:'翻译器暂时给不出步骤'}`；日志 `proof-plan-execute … target=2/2 source=auto outcome=empty-translation`。截图 `after-i-1-plan-queued.png`、`after-i-2-auto-fail-ready.png`、`after-i-3-auto-fail-user.png`。
  - `execute`（点【执行计划】tag `> P · 执行计划 @s=9#07160616`）：翻译器第 2 次调用（`multiCapable=true, planAuto=true, instruction=原句A`）→ 5 步 → **closed 14**（`batchStart=9`、`reopen=9`、`plan` 清空、`last_batch`/`future` null、`done={P:true}`）；note `已执行你记下的计划（目标 2/2，一次追加 5 步：intro h、apply Or.inr、apply And.intro、exact True.intro、exact h）；证明闭合！可按【撤销闭合】整批回到第 9 步，或【继续做题】。`；audit `outcome:'closed', source:'plan-execute', intent:'plan-execute', executed:true, closePolicy:'plan', appendedSteps:5, batchStart:9, steps:PLAN5, plan:{target:2,total:2,instruction:A}, planExecution:{outcome:'accepted',attempts:1,acceptedSteps:5,steps:PLAN5,plan:{uses:['h'],closes:true}}, candidates:{0,0,0}, translatorNote:'按你的多步计划全部追加（…）'`；日志 `proof-plan-execute … target=2/2 source=manual outcome=accepted accepted=5 steps=5` + `lit=0` ×5 + `proof-card-state … action=proof-plan-execute cardState=current cardStage=9 currentStage=9`（手动成功路径无独立 `proof-batch` 行）。截图 `after-i-4-manual-executed.png`、`after-i-5-manual-user.png`。

### k-partial-fail（5 步计划第 5 步失败 → 已成功前缀保留 / 批次撤销）
- 动作：stage 9 提交句子 C（`k` 策略：翻译器两次都返回 `[intro h, apply Or.inr, apply And.intro, exact True.intro, exact h2]`，第 5 步 `exact h2` 错；repair 返回同批 → duplicate）→ `撤销一步`。
- **Before**：旧单步 → `intro h` → stage 10（1 步，0 诊断，无 partial/batch）；`撤销一步` → 普通 rewind 10→9（无 batch-undo）。截图 `before-k-1-partial.png`、`before-k-2-partial-user.png`、`before-k-3-undo-batch.png`。
- **After**：
  - `plan`：已验证前缀 4 步落盘 → **stage 13**（`body=STAGE9+PLAN[:4]`、1 goal `¬ A x`、open、`batch=9-13`、`plan=null`、未闭合）；卡 13 行（第 10–13 行 = 前 4 步）、`diagCount=1`（`elab-unknown-identifier`、`step=14`、`msg` 含 `h2` / `unknown identifier`）、输入框回填原句 C；note `已先按你的步骤追加前 4 步（第 10–13 步）：intro h、apply Or.inr、apply And.intro、exact True.intro。 第 5 步 exact h2 内核不认（诊断见下）；证明体现在到第 13 步。改一下再提交剩余步骤。`；audit `outcome:'partial', source:'translator', intent:'imperative-complete', appendedSteps:4, batchStart:9, steps:PLAN[:4], failedStepIndex:5, failedStep:'exact h2', totalSteps:5, translator:{steps:PARTIAL5, note:'按步骤追加（第 5 步写错了）', plan, evidence}, candidates`；`proof_last_reject={stage:13, step:'exact h2', diagnostics[0].code:'elab-unknown-identifier', step:14}`（供「为什么错」）；翻译器 2 次（首次 5 步 + repair 同批；`translatorCalls=2`）；日志 `proof-try-rejected … attempt=1 … diag=elab-unknown-identifier…`、`proof-repair … attempt=1 codes=elab-unknown-identifier`、`proof-try-rejected … attempt=2 … diag=same-step`、`proof-partial … appended=4 failedIndex=5 total=5`、`lit=0 proof-try` ×10（5+5）、`proof-batch … appended=4 start=9 end=13 autoPlan=0`。截图 `after-k-1-partial.png`、`after-k-2-partial-user.png`。
  - `undo-batch`（composer `撤销一步`）：开放批次整批撤销 **13→9**（`body=STAGE9`、1 goal、9 行；`batch=null`、`reject=null`、`plan=null`）；note `已回到第 9 步（截断后重新判卷）。从这里接着写。`；audit `outcome:'open', source:'rewind', intent:'rewind', rewoundFrom:13`；日志 `proof-batch-undo id=… from=13 to=9`；0 翻译。截图 `after-k-3-undo-batch.png`。

## Before / After 对照速表

| 场景 | Before（`1a60e483`） | After（`11707b48`） | 备注 |
|---|---|---|---|
| a 跨目标排队 | stage 4（`intro h` 落目标 1）；计划丢；翻译 1×单步 | 目标 1 不被污染（stage 3 不变）；计划入 `proof_pending_plan`；6 步闭合后**自动执行** 5 步 → closed 14；`batchStart=8`；翻译 1×多步（仅自动执行） | 关键场景 |
| b 计划+meta | consult 只读、0 步、丢计划、不答「能改」 | 计划排队（原句去 meta）+ `关于「这个能改吗」：能改。…`；body 不变 | 0 翻译两侧 |
| c goal2 直接多步 | 1 步 `intro h` → stage 10 | 5 步一次追加 → closed 14；`batchStart=9`；`reopen=9` | 翻译 1×多步 |
| d `apply Or.inr` | rejected：内核 `apply 的目标不匹配` + `明确 tactic…`；diag rendered | note + goal-shape 解释（1/2 非析取、2/2 先 intro）；0 diag；`goal-mismatch` reject | 0 翻译两侧 |
| e 批次撤销 | 10→9 普通 rewind；无闭合卡 | closed 14 → 撤销闭合 9 → closed 14 → 撤销一步 9 | `batchStart=9` |
| f 旧卡+多步 | old 卡 rebase 后仍只 1 步 → stage 10（计划丢；future 同体丢弃） | old 卡 rebase + 5 步批 → closed 14；`rewoundFrom=10`；future 清空 + note「已回退（未保留）」一致 | `planAuto=false`（直接计划） |
| g 回归 | 9→10→9→10→9 | 同左；`撤销一步` 走 batch 路径并 `proof-batch-undo from=10 to=9` | 显式 `回到第 9 步` 精确 |
| h 提示/下一步/执行/取消 | stage 4 提示无建议、下一步无自动步；无计划/按钮 | stage 3：提示折叠建议 `intro h`、`下一步` 给 `intro h`、计划保留；未就绪说明；取消清计划；可重排 | 0 翻译 |
| i 手动执行计划 | 无计划/按钮/执行路径 | 自动执行失败 → stage 9 保留计划 ready → 【执行计划】5 步 → closed 14；`batchStart=9` | 翻译 2 次（1 空 + 1 五步） |
| k 部分失败 | 1 步 → stage 10 | 前缀 4 步 → stage 13 + 诊断 step 14；`撤销一步` 13→9 | 翻译 2 次（初始+重复 repair） |

## 复现

```bash
# 1) Before（基线干净 worktree；写 before-*.png + before-verify.json）
cd <repo> && SIDE=before node reports/2026-12-28-proof-multi-tactic/capture.mjs
# 2) After（已提交实现；写 after-*.png + after-verify.json，并回填 before-verify 的 compare-*）
SIDE=after node reports/2026-12-28-proof-multi-tactic/capture.mjs
# 3) 只重算断言/compare（复用 /tmp/proofmulti-<side>-results.json 缓存；~12s）
PROOFMULTI_RESUME=1 SIDE=after node reports/2026-12-28-proof-multi-tactic/capture.mjs
# 单场景 dry/调试（用独立端口/CAP/DIR，不碰正式目录）：
SIDE=after SCENARIOS=k-partial-fail PROOFMULTI_DIR=/tmp/proofmultidry/report \
  PROOFMULTI_REPO="$PWD" PROOFMULTI_CAP=/tmp/proofmultidry/cap PROOFMULTI_CDP_PORT=9389 \
  node reports/2026-12-28-proof-multi-tactic/capture.mjs
```

- 默认 Before worktree `/private/tmp/proof366-before-wt`（`1a60e483`）；内核默认 `/private/tmp/proof364-before-wt/target/release/sokonanoda`；`PROOFMULTI_*` 见脚本头注释。
- 校验产物：`python3 -c "import json; v=json.load(open('after-verify.json')); print(len(v['checks']), sum(v['checks'].values()), v['failures'])"` → `62 62 []`；before → `40 40 []`。

## 已知限制 / 诚实记录

1. **After 采集时 `11707b48` 为已提交实现**：`afterImplDirty=[]`、`afterDocDirty=[]`；`afterWorktreeDirty` 仅本目录（未跟踪）；`afterHeadAtEnd=11707b48`（采集期间 HEAD 未移动）。`afterImplHashes` 记录关键实现/测试文件 sha256，便于复核。
2. **mock 翻译器是确定性脚本、非真实 LLM**：它按收到的 prompt 形态决定多步/单步回复（诚实模拟「模型遵从 prompt」），且 `a`/`i` 的自动执行、`k` 的坏批次、`i` 的首次空回复是场景级脚本。真机验证的是 **flow/engine/client 契约与真实内核判卷**，不是某次真实模型输出的随机性；`test/proof-multi-tactic.test.mjs`（18/18，含新增 auto-plan partial 那条）与真实模型路径的 prompt 规则测试是另一层。
3. **`h` 的课程提示**：`proof-hint` 在 stage 3（以及 stage 4）都返回 0 条课程提示（note `这题没有课程提示。可以按「目标形态」…`）；h 场景验证的是「提示/下一步不清计划 + 折叠已验证建议 `intro h` + 未就绪/取消/重排」，不是课程提示正文。
4. **`a` 的 `batchStart=8`**：`close6` 是「字面闭合步 + 自动计划」同一提交 ⇒ 一次提交=一个 undo 批，【撤销闭合】回 8（含自动执行的计划）；`c/e/i/f` 的纯计划提交回 9。`e` 专门验证闭合批撤销 → 9；`k` 验证开放批 `撤销一步` 13→9；`g` 验证单步批 10→9 与显式 `回到第 N 步` 精确。`a` 后的【撤销闭合】→ 8 在 `after-a` 断言里以 `reopen=8`/`last_proof_close.batchStart=8` 覆盖（未单独点一次撤销；`e` 已覆盖 reopen 路径）。
5. **`f` 旧卡与 future**：收口后 `proof_future` 被清（`_proof_future_valid` 要求 `issued_proof==P`；`mark-proof` 清 `issued_proof`）→ note 写「已回退（未保留）」与 state 一致；旧 stage-10 分支不可恢复（与 #364 closed 语义一致）。
6. **未覆盖的真机路径**（单测覆盖、本证据未单独点）：纯文本发 `执行计划`/`取消计划`（`classifyIntent` 白名单 → 同 flow；真机用卡片按钮 tag 覆盖）；`自动计划部分失败`（lead 说明：现在计划会取消+草稿回填；本证据只覆盖「自动计划整批失败保留 → 手动执行」与「直接计划部分失败保留前缀」）；`撤销闭合` 的二次确认重做路径；`换题`/`继续做题`/#361 派生题说明/`为什么错` 真机（属 #361/#357 回归，本轮未纳入）。
7. **`i` 手动【执行计划】成功路径不另打 `proof-batch` 行**（只有 `proof-plan-execute … source=manual outcome=accepted accepted=5 steps=5`）；`batchStart=9` 在 meta 与 `last_proof_close.batchStart` 里；`a` 的自动计划因在同一次 `acceptedReply` 里仍有 `proof-batch … autoPlan=1`。
8. **单机/单版本**：仅 `darwin-arm64`、Node `v24.22.3`、`dsh 0.3.0-rc.2`、内核 `0.100.0`（sha `8365323b…`）、1440×1000 zh-CN light；未测移动端/深色/英文 UI。截图卡片较高时拉高视口（`tall`），DOM/按钮断言始终 1440×1000。
9. **未改产品代码**：证据 owner 只写 `reports/2026-12-28-proof-multi-tactic/`（+ `/tmp/proofmultitacticcap`、`/tmp/proofmultidry` 临时数据）；未触碰真实 `~/.dsh` 数据、live DSH `:3082`；采集脚本退出时清理自己的 dsh/mock/Chrome。
10. 与实现文档对照：本目录的审计字段/日志/交互与 `dsh/plugins/sokonanoda-dsh/docs/proof-track.md` §10.15、`proof-smart.md` 一致；如后续实现再改字段名，以 `after-verify.json` 记录的实际值为准并需重跑。
