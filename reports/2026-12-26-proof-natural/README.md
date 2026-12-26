# #361 转证明现场脚本化（`proof-from-choice`）/ 证明卡元问题只读说明 / 自动穿插不跨章：Before / After 真机证据

本目录是 issue **#361**（[转证明改为现场脚本化：从选择题题干/source 现场生成对应证明；修证明卡 meta 输入 open/diag 0](https://github.com/ColorlessBoy/sokonanoda-lang/issues/361)）的
Before / After 真机对照证据，**两侧均已采集**（同一次 `SIDE=both` 运行，`capturedAt=2026-12-26T11:50:45.039Z`）。

方向以 issue 的两次现场评论为准：
- **17:56 方向修正**：转证明不做「从证明题库找对应对手 / 同章替代 / 兜底最简单题」；改成**确定性现场脚本** `proof-from-choice`——读原选择题的 `source` 行/块（或题干 + 正确选项合成）当场派生证明题；`I.11.symdiff-4` 必须派生 `symmDiff_univ`（`A △ univ = Aᶜ`），不再出现 `compl_union` 同章替代或 I.1 `singleton_ne_empty`。
- **18:06 追加现场**：unit46 收口（`I.11.symdiff-sdiff-1` 答对）后的**自动穿插**也落进同一个 I.1 fallback 坑；自动穿插在无同章候选时不得跨章发 I.1 题。
- **证明卡 meta 输入**（用户输入「题目不是这个吗？A △ univ 与下面哪个集合相等？」被当成一步证明提交 → `open`/`diag 0`）：证明卡内提交的疑问句/元问题必须走只读说明（原选择题 qid+题干+正确选项 + 当前定理），不写盘、不判分、不调翻译器。

- **Before** = `1915a470d58419e0c15c57a40402af01589727dd`（`origin/main` 基线；干净工作树 `/tmp/proofnatural-before-wt`，`beforeWorktreeDirty=[]`）。
- **After** = `c9954894d82fb47a599d927ff052cc4dedc98291`（HEAD；提交链
  `879b3750 feat(dsh/proof): #361 转证明现场脚本化 proof-from-choice + 自动穿插不跨章 + 证明卡元问题只读说明` →
  `fb81cdd3 docs` → `1ed34802 fix`（继续做题恢复在飞派生证明 / `exerciseOf` 派生题只读查询）→
  `f9eb3a2e fix`（派生卡在继续做题/回到证明/提示/撤销闭合时保留原题说明）→
  `71f0fff3 docs`（恢复 `dsh/README.md` 被截断的表格 + `proof-track.md` §8.3 注；运行时与 `f9eb3a2e` 相同）→
  `c9954894 fix(dsh/proof): #361 meta 只读说明卡 chip 用「只读说明」`（`client.js`：`consultKind:'meta'` → `proofConsultMeta` 「只读说明」/ en `Read-only note`；`client.smoke.cjs` + `proof-track.md`；运行时只改客户端文案，其余同 `71f0fff3`）。
  工作树 = 本 ticket worktree；采集时 `afterRuntimeDirty=[]`、`afterCodeDirty=[]`，`afterWorktreeDirty` 仅 `reports/2026-12-26-proof-natural/`）。
- **本 PR 不改 Rust 内核**：两侧同一份 `sokonanoda 0.100.0`
  （`/Users/penglingwei/Documents/lean/sokonanoda/sokonanoda-lang/target/release/sokonanoda`，sha256 `033413f0b8c23385328ccb39aa7b00e23494cc7daf2a34c4fe7dc50b73a1ca78`）；两侧各自跑自己修订的 **plugin JS + `courses/set-theory/knowledge/engine.py`**（`dsh/plugins/sokonanoda-dsh/lib/{proof-flow,quiz-proxy,proof-instruction}.mjs`）。
- **检查计数**：`before-verify.json` **59/59 ✓**（32 条 `before-*` + 27 条 `compare-*`）、`after-verify.json` **65/65 ✓**（38 条 `after-*` + 27 条 `compare-*`）；
  两边 `failures=[]`，合计 **97 条唯一检查全 ✓**（32 before + 38 after + 27 compare）。verify JSON 中 `token=` 出现 0 次（已脱敏）。
- **运行时**：真实 `dsh 0.3.0-rc.2` Web + 真实 headless Chrome（Chromium via CDP，1440×1000，zh-CN，light）+ 本地 mock LLM（translator / title / slow model）；Node `v24.22.3`、`darwin-arm64`。

## 场景总表

同一个种子（**每场景全新隔离 `DSH_HOME`/`SOKO_DSH_DATA`**）、同一套 mock、同一套真实输入/真实鼠标点击；Before / After 各起一组隔离 DSH Web 实例（端口 4160–4164 / 4180–4184，mock 4260–4264 / 4280–4284，CDP 9396）。

| # | 场景 | 种子 | 动作 | Before（`1915a470`，实测） | After（`c9954894`，实测） |
|---|---|---|---|---|---|
| a | `a-button` | `issued_qid=I.11.symdiff-4`，`skipped=[]`，history `I.11.symdiff-1..3` 已答 | `继续做题` → `换一题` → **真点旧 `I.11.symdiff-4` 题卡的【转证明】按钮** | 旧卡按钮发 `> I.11.symdiff-4 · 转证明题`；快路径 `proof-switch`（`route=card:proof-switch`）→ **跨章 I.1 兜底证明卡** `set-theory/I.1/unit01-sets-membership/singleton_eq_singleton_iff`；无卡前说明；`last_decision={reason:'proof-switch', proofId:'…singleton_eq_singleton_iff', from:'I.11.symdiff-4'}`（无 `derived/from/theorem`、无 fast `proof` meta）；`issued_qid` 保持 `I.11.symdiff-sdiff-1`、`skipped=['I.11.symdiff-4']`、`issued_proof=I.1 证明`、`proof_body=[]`、`last_card='proof'`；0 翻译 / 0 模型 | 同一按钮、同一 `> I.11.symdiff-4 · 转证明题`；快路径 `proof-switch` → **现场派生 I.11 证明卡** `from-choice/I.11.symdiff-4/symmDiff_univ`（标题 `I.11.symdiff-4 · 全集是补（方程形态）`，出处 `courses/set-theory/units/I.11/unit46-symmetric-difference.sokonanoda:130`，卡面定理 `theorem symmDiff_univ … :=` / `symmDiff α A (@Set.univ α) = (fun (x : α) => ¬ (A x))`）；卡前 **3 行原题说明**（见下）；`last_decision={reason:'proof-switch', proofId:'from-choice/I.11.symdiff-4/symmDiff_univ', derived:true, from:'I.11.symdiff-4', theorem:'symmDiff_univ'}`；fast meta `{outcome:'note', stage:0, source:'proof-switch', from:'I.11.symdiff-4', derived:true, theorem:'symmDiff_univ', choiceQid:'I.11.symdiff-4'}`；`issued_qid` 保持 `I.11.symdiff-sdiff-1`、`skipped=['I.11.symdiff-4']`、`issued_proof=派生 id`、`proof_body=[]`、`last_card='proof'`、`derived_proofs=[派生 id]`；0 翻译 / 0 模型 |
| b | `b-typed` | `issued_qid=I.11.symdiff-sdiff-1`、`skipped=['I.11.symdiff-4']`、`last_card='question'`，history 同上 | 在输入框**真实手打** `> I.11.symdiff-4` + 空行 + `转证明`（`Input.insertText`，原样 `> I.11.symdiff-4\n\n转证明`）并发送 | **落慢模型**：`decisions.jsonl` 无 `fast` 行、0 fast 事件；mock 收到 `model=1`（translator 0）；只有通用回复「这是慢模型的通用回复（capture mock）。」，无题面/无证明卡（`fenceCount=0`）；状态**逐字节不变**：`issued_qid=I.11.symdiff-sdiff-1`、`skipped=['I.11.symdiff-4']`、`issued_proof=null`、`proof_body=[]`、`last_card='question'`、`last_decision=null`、`derived_proofs=[]` | 快路径 `proof-switch`；`fast.text` 为原文 `> I.11.symdiff-4\n\n转证明`；与 a 同一张派生卡 `from-choice/I.11.symdiff-4/symmDiff_univ` + 同一 3 行说明；`last_decision`/fast meta 与 a 相同；`issued_qid` 保持 `I.11.symdiff-sdiff-1`、`issued_proof=派生 id`、`proof_body=[]`、`last_card='proof'`、`derived_proofs=[派生 id]`；0 翻译 / 0 模型 |
| c | `c-no-proof` | 同 b（`issued_qid=I.11.symdiff-sdiff-1`、`skipped=['I.11.symdiff-4']`、`last_card='question'`） | 手打 `> I.1.ext-2` + 空行 + `转证明`（`Set.ext` 公理题，无可派生定理）并发送 | **落慢模型**：0 fast、`model=1`/translator 0、通用回复、无卡、无说明；状态逐字节不变（同上：`issued_qid`/`issued_proof=null`/`proof_body=[]`/`last_card='question'`/`last_decision=null`） | 快路径 `proof-switch` → **纯文本说明、无卡片**（`fenceCount=0`，`last_card` 仍 `'question'`）：`「I.1.ext-2」这道选择题没能现场转出对应的证明题（source/题库里没有匹配的定理）；没有换题，当前题目保持不动；可以继续当前题目，或说「证明题」另开一道。`；fast meta `{outcome:'none', stage:0, source:'proof-switch', from:'I.1.ext-2', detail:'no-theorem'}`；`last_decision={reason:'no-proof', from:'I.1.ext-2', detail:'no-theorem', chapter:'I.1'}`；`issued_qid` 保持 `I.11.symdiff-sdiff-1`、`skipped=['I.11.symdiff-4']`、`issued_proof` 保持 `null`、`proof_body=[]`、`last_card='question'`；0 翻译 / 0 模型；服务日志 `card fp=… kind=proof` 无 `card=1`（未发卡），无 `proof-try` |
| d | `d-meta-step` | 同 a（`issued_qid=I.11.symdiff-4`） | `继续做题` → `换一题` → 真点旧卡【转证明】→ **在证明卡内联输入框真实输入并点【提交】**：After 先 `apply Set.ext`，再 `题目不是这个吗？A △ univ 与下面哪个集合相等？`；Before 卡是 I.1 兜底卡，直接同一句元问题 → 再 `继续做题` → `回到证明` | ①旧卡【转证明】→ I.1 `singleton_eq_singleton_iff` 卡（stage 0）。②卡内输入框输入元问题并点【提交】（`proof-step`）→ **旧通用只读 `check` 说明卡**：chip `检查结果`，note `还差 1 个目标（当前目标：{a} = {b} ↔ a = b）；证明还没闭合。`，`diag 0`；fast meta `{outcome:'note', stage:0, source:'consult', intent:'question', action:'check', consultKind:'check', candidates:{generated:0,verified:0,closes:0}, suggestion:{offered:false}, questionKind:'check'}`（基线 `consultReply(kind=check)` → `suggestFor` 生成 0 候选即静默；无 `proof-try`、无 `proof-advisor` 日志）；无 `原选择题`/`I.11.symdiff-4`/`答案`/`symmDiff_univ`/`当前证明题`信息；`proof_body=[]`、`proof_last_reject=null`、`proof_pending_suggestion=null`；`issued_proof=I.1`、`last_card='proof'`、`last_decision={reason:'proof-next-id', proofId:I.1}`。③`继续做题` → 重发待答 `I.11.symdiff-sdiff-1` 题卡，lead `这道题还没作答；先完成它，或者回「换一题」跳过。 证明进度已保留在第 0 步；做完这题说「回到证明」可继续。`，I.1 证明仍在飞（body `[]`）。④`回到证明` → I.1 证明卡 stage 0（0 步、1 个初始目标、无卡前说明），proof 仍在飞；全程 0 翻译 / 0 模型 | ①旧卡【转证明】→ **派生 `from-choice/I.11.symdiff-4/symmDiff_univ` 卡 + 3 行原题说明**。②卡内输入框输入 `apply Set.ext` 并点【提交】（真内核）：`proof-try … step="apply Set.ext"` 接受 → **open goal 卡 stage 1**：状态 `还差 1 个目标`、`阶段 1`、已落 tactic `1 apply Set.ext`、1 个目标 `(x' : α) → x' ∈ symmDiff α A (@Set.univ α) ↔ x' ∈ (fun (x : α) => ¬ (A x))`；fast meta `{outcome:'accepted', stage:1, attempts:0, intent:'literal-step', literal:true, source:'literal'}`；`proof_body=['apply Set.ext']`、`issued_proof=派生 id`、`issued_qid=I.11.symdiff-sdiff-1`、`skipped=['I.11.symdiff-4']`、`last_card='proof'`、`derived_proofs=[派生 id]`。③卡内输入框输入元问题并点【提交】（`proof-step`）→ **只读 `meta` 说明卡**：`status=note`、chip `只读说明`、`data-consult-kind="meta"`、`diag 0`，note（见下）给出原题 `I.11.symdiff-4` + 题干 + 正确选项 `B. Aᶜ` + 读法 + 当前定理 `symmDiff_univ` + 陈述 + `没有改证明体（仍停在第 1 步，还差 1 个目标），也没有判分、没有调用翻译器。`；fast meta `{outcome:'note', stage:1, source:'consult', intent:'question', action:'meta', consultKind:'meta', candidates:{generated:0,verified:0,closes:0}, suggestion:{offered:0/false}, questionKind:'meta'}`；无 `proof-try`、无 `proof-advisor`、无翻译；`proof_body` 仍 `['apply Set.ext']`、`proof_last_reject=null`、`proof_pending_suggestion=null`、`last_decision` 仍 `{reason:'proof-next-id', proofId:派生 id}`、`last_card='proof'`。④`继续做题` → 重发待答 `I.11.symdiff-sdiff-1` 题卡 + lead `…证明进度已保留在第 1 步…`；`issued_proof=派生 id`、`proof_body=['apply Set.ext']` 保持。⑤`回到证明` → **open goal 卡 stage 1**（1 个目标，tactic `apply Set.ext` 仍在，note `已回到证明（第 1 步，1 个目标待证）；写下一步，点【提交】。`）+ 卡前 3 行原题说明；`proof_body=['apply Set.ext']` 保持；全程 0 翻译 / 0 模型 |
| e | `e-interleave` | history 8 = `I.1.empty-1..3` + unit46 五题（`I.11.symdiff-1..4`, `I.11.symdiff-sdiff-1`，最后是 `I.11.symdiff-sdiff-1`）；`proof_done` = 全部 35 道 I.11 题库证明题；`calibration={step:6,done:true}`、`taught` 全 280 课；`flow={served:0,lastExercise:0}`；`order_mode='sequential'`；`issued_qid=null`、`last_card=null` | `继续做题`（走 continue → 不带 `--no-proof`，允许自动穿插；**不是** `下一题`/`换一题`） | 自动穿插 → 证明卡 `set-theory/I.1/unit02-subsets-empty/singleton_ne_empty`（**I.1，18:06 现场同一道题**）；无卡前说明；fast rule `next`（intent `continue`），fast `proof` meta 只有 `{intent:'continue', reason:'continue-command', confidence:'high'}`（无 `source/derived`）；`last_decision={reason:'interleave-proof', proofId:'set-theory/I.1/unit02-subsets-empty/singleton_ne_empty'}`（无 `derived/from/theorem`）；`issued_qid=null`、`issued_proof=I.1 证明`、`proof_body=[]`、`last_card='proof'`、`flow.lastExercise=8`、history 8 保持、`derived_proofs=[]`；0 翻译 / 0 模型 | 自动穿插 → **现场派生同章证明卡 `from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl`**（标题 `I.11.symdiff-sdiff-1 · A \ B = A ∩ Bᶜ（两个方向都是"把合取的两个支换个说法"）`，出处 `courses/set-theory/units/I.11/unit28-set-algebra.sokonanoda:60`，卡面定理 `theorem sdiff_eq_inter_compl …`）；卡前 **3 行原题说明**（`原选择题「I.11.symdiff-sdiff-1」：…`，读作 `A △ B = (A ∪ B) ∩ (A ∩ B)ᶜ`，定理 `sdiff_eq_inter_compl`，`A \ B = A ∩ Bᶜ`）；fast rule `next`，fast `proof` meta `{outcome:'note', stage:0, source:'interleave', derived:true, from:'I.11.symdiff-sdiff-1', theorem:'sdiff_eq_inter_compl', intent:'continue', reason:'continue-command', confidence:'high'}`；`last_decision={reason:'interleave-proof', proofId:'from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl', derived:true, from:'I.11.symdiff-sdiff-1', theorem:'sdiff_eq_inter_compl'}`；`issued_qid=null`、`issued_proof=派生 id`、`proof_body=[]`、`last_card='proof'`、`flow.lastExercise=8`、history 8 保持、`derived_proofs=[派生 id]`；0 翻译 / 0 模型；回复/卡面不含 `singleton_ne_empty`/`singleton_eq_singleton_iff`/`set-theory/I.1/` |

> **说明 1（e 的种子）**：设计初稿的种子只有 8 条 I.11 答题（无更早的其它章答题）。在 Baseline 里 `proof_candidates()` 有 `minChoicePerKp=3` 门禁，8 条纯 I.11 答题会让候选池为空 ⇒ **Before 根本不穿插**（会发下一道 I.11 选择题 `I.11.distrib-4`），复现不了 18:06 的 I.1 现场。18:06 真实现场是已答 236 题（`flow.lastExercise=228`）的会话，其它章的覆盖早已让 I.1 证明进入候选池。因此本证据的 e 种子保留「8 条已答、`flow.lastExercise=0`、最后一条 `I.11.symdiff-sdiff-1`、unit46 五题全答、35 道 I.11 题库证明全做」的同时，把最前面 3 条换成更早的 `I.1.empty-1..3`（同属 `kp.i1.empty` ×3，使 I.1 候选就绪）：Before 就**精确**发出 `singleton_ne_empty`（18:06 现场同一道），After 仍派生 `sdiff_eq_inter_compl`，两边 `flow.lastExercise=8`。完整种子见 verify JSON 的 `seedRaw`/`fixtures`。

> **说明 2（d 的 Before/After 步骤）**：Before 的 I.1 兜底卡不是派生题，没有 `apply Set.ext` 这一步（提交它只会得到内核拒绝，不是本证据要测的行为）；所以 Before 在旧卡 stage 0 直接提交同一句元问题，After 在派生卡上先 `apply Set.ext`（stage 1）再提交元问题。`继续做题` / `回到证明` 两步两侧都执行：Before 保持 I.1 证明在飞（stage 0 / `body=[]`），After 保持派生证明在飞（stage 1 / `body=['apply Set.ext']`）——覆盖 `1ed34802`（继续做题恢复在飞派生证明）与 `f9eb3a2e`（resume 派生卡保留原题说明）。

## 复现 / 方法

```bash
# 一次跑完两侧（约 4–5 分钟，5 场景 × 2 侧；compare-* 只在两侧同进程采集时生成）
cd /Users/penglingwei/.dsh/state/superagent/work/proof-action-natural-d633538c93fe
SIDE=both node reports/2026-12-26-proof-natural/capture.mjs

# 只跑某一侧 / 某些场景（场景键：a-button,b-typed,c-no-proof,d-meta-step,e-interleave）
SIDE=before node reports/2026-12-26-proof-natural/capture.mjs
SIDE=after  SCENARIOS=d-meta-step node reports/2026-12-26-proof-natural/capture.mjs
```

- **隔离环境**：每个场景/侧独立 `DSH_HOME` 与 `SOKO_DSH_DATA`（`/tmp/proofnaturalcap/home-*`、`data-*`）；`DSH_HOME` 是全新目录，插件从该侧 worktree 安装（`dsh plugin --profile web add <worktree>/dsh/plugins/sokonanoda-dsh`）；`~/.dsh/.credentials.yaml` 只复制到隔离 `DSH_HOME`（0600，不打印不落 verify）；mock token 为占位串。
- **内核**：`SOKONANODA_BIN` 指向两侧同一份 `sokonanoda 0.100.0`（sha256 见元数据）；两侧各自运行自己 worktree 的 `engine.py`/plugin JS。
- **种子**：`data/quiz/default.json` 直接写种子（公共：`order_mode='sequential'`、history `I.11.symdiff-1..3`、`flow={served:0,lastExercise:0}`、`proof_done={}`、`proof_skipped=[]`、`skipped=[]`、`issued_code=null`、`last_card='question'`、`last_decision=null`；各场景差异见总表与 `fixtures.scenarioSeeds`）。
- **mock LLM**：本地单端口 mock 按 system prompt 区分 translator（`tactic 翻译器`）/title（`Create a concise title…`）/慢模型（流式 SSE，延迟 1400ms 后返回 `这是慢模型的通用回复（capture mock）。`）。本证据 5 场景中 After 从未调用 translator 或慢模型；Before 的 b/c 各 1 次慢模型（a/d/e 0 次）。
- **真实输入**：普通消息/口令用 composer `contenteditable` 聚焦 + `Input.insertText` + Enter（`Input.insertText` 保留 `\n\n`；`fast.text`/慢模型请求原文都证实收到 `> I.11.symdiff-4\n\n转证明`）；d 的证明卡内提交用**卡内 `<textarea data-action="proof-step-input">` 真实输入 + 真实 CDP 鼠标点击【提交】（`button[data-action="proof-submit"]`）**（`card.usedFallback=false`，即未走 JS 设值 fallback；值等于输入原文）；a/d 的旧卡【转证明】是真实 CDP 鼠标点击旧 `.dslc-fence` 内 `button[data-action="to-proof"]`（`click.wasLastFence=false`、`click.fenceCode='I.11.symdiff-4'`、`click.label='转证明'`）。
- **首次运行提示框**：全新 `DSH_HOME` 会弹出版本化的预览版说明；采集脚本轮询并用真实鼠标点击【继续】直到 `#root` 不再 inert，再发 `/sokonanoda-fast-think on`（真实输入，`sessions.json` 出现 `:true` 才继续；重试记录在 verify 的 `fastThinkTries`/`dismissed`）。
- **读数**：1440×1000、zh-CN、light 下渲染后的 DOM（全部 `.dslc-fence`：卡片 kind、`.dslc-proof-id`、标题 `.dslc-heading`、定理 `.dslc-statement`、出处 `.dslc-proof-source`、目标 `.dslc-goal` 文本、tactic 行、note、诊断、consult kind、按钮；每条 assistant 消息的全文与「去掉卡片的文本」；每条用户消息的 bubble 文本/`textContent`/引用 chip）；`data/quiz/default.json`；`data/history/decisions.jsonl`；mock 请求记录；Host server log 的新增行（按每步文件偏移切分：`route=`、`card fp=`、`proof-try`、`proof-advisor` 等）；截图在读数后从真实页面截取（先滚到目标用户气泡、临时拉高视口以容纳「用户气泡 + 回复 + 卡片」，再恢复 1440×1000；`shotInfo.fits=true`）。
- **断言**：`check(label, cond, detail)` 记账，失败写 `failures`；Before/After 各自断言场景行为（`before-*`/`after-*`），两侧都采集时追加 `compare-*`（修订/内核/种子/路径对照）。`SIDE=before` 或 `SIDE=after` 单独跑只写该侧 `*-verify.json`（不含 `compare-*`）；本目录的两个 verify JSON 来自同一次 `SIDE=both`。

## Before 实测（`1915a470`）

`before-verify.json`：`side='before'`，**32 条 `before-*` 全 ✓** + **27 条 `compare-*` 全 ✓**（`failures=[]`）。

### a-button：旧卡【转证明】→ 跨章 I.1 `singleton_eq_singleton_iff`

![before a-button](before-a-button.png)

- `继续做题` → 题卡 `I.11.symdiff-4`（4 选项，`issued_qid=I.11.symdiff-4`，fast rule `next`/intent `continue`）；`换一题` → 题卡 `I.11.symdiff-sdiff-1`（`issued_qid=I.11.symdiff-sdiff-1`、`skipped=['I.11.symdiff-4']`），旧 `I.11.symdiff-4` 卡仍在屏上且带【转证明】按钮（`isLast=false`）。
- 真点旧卡【转证明】：用户气泡 `I.11.symdiff-4 · 转证明题`（引用 chip 同文），`route=card:proof-switch … lastUser="> I.11.symdiff-4 · 转证明题"`；`card fp=… kind=proof … card=1`；回复只有证明卡，**无卡前说明**（`assistantFull` 无 `原选择题/现场转出的证明题/symmDiff_univ`）。
- 卡：`set-theory/I.1/unit01-sets-membership/singleton_eq_singleton_iff`（I.1，1 个初始目标；不是 `I.11`），`last_decision={"reason":"proof-switch","proofId":"set-theory/I.1/unit01-sets-membership/singleton_eq_singleton_iff","from":"I.11.symdiff-4"}`；fast `proof` meta 不存在；`derived_proofs=[]`。
- 状态：`issued_qid=I.11.symdiff-sdiff-1`（保持）、`skipped=['I.11.symdiff-4']`、history 3 条保持、`issued_proof=set-theory/I.1/…/singleton_eq_singleton_iff`、`proof_body=[]`、`last_card='proof'`；0 翻译 / 0 慢模型。

### b-typed / c-no-proof：手打 `> qid\n\n转证明` 全落慢模型

![before b-typed](before-b-typed.png)

![before c-no-proof](before-c-no-proof.png)

- b：用户气泡为引用 chip `I.11.symdiff-4` + `转证明`；慢模型请求原文含 `> I.11.symdiff-4\n\n转证明`；`model=1`、`translator=0`；`decisions.jsonl` 无 `fast` 行；回复只有「这是慢模型的通用回复（capture mock）。」，无题面/无卡（`fenceCount=0`）；状态**逐字节不变**（`stateUnchanged=true`：`issued_qid=I.11.symdiff-sdiff-1`、`skipped=['I.11.symdiff-4']`、`issued_proof=null`、`proof_body=[]`、`last_card='question'`、`last_decision=null`、`derived_proofs=[]`）。
- c：手打 `> I.1.ext-2\n\n转证明`（`Set.ext` 公理题）同样落慢模型：`model=1`/`translator=0`、通用回复、无卡、状态逐字节不变（同 b 的字段）。两张截图画面相同（同一句通用回复；差异只在种子/发送文本与状态读数）。

### d-meta-step：I.1 兜底卡上的同一句元问题 → 旧通用 `check` 说明

- 前 3 步同 a：`继续做题` → `I.11.symdiff-4`；`换一题` → `I.11.symdiff-sdiff-1`（`skipped=['I.11.symdiff-4']`）；点旧卡【转证明】→ I.1 `singleton_eq_singleton_iff` 卡（stage 0，`last_decision={reason:'proof-switch', proofId:I.1, from:'I.11.symdiff-4'}`）。
- 卡内输入框真实输入 `题目不是这个吗？A △ univ 与下面哪个集合相等？`（`valueAfter` 原文、`usedFallback=false`、提交按钮由 disabled 变可点）后真实点击【提交】：用户气泡 `set-theory/I.1/…/singleton_eq_singleton_iff · 提交这一步`（引用 chip）+ 元问题；`route=card:proof-step`；`card fp=… kind=goal … card=1`；0 翻译 / 0 慢模型；`proofTries=[]`、`advisors=[]`（基线 `consultReply(kind=check)` 调 `suggestFor`，候选生成为 0 即静默，无日志）。
- 卡：`goal` / `status=note` / chip `检查结果` / `阶段 0` / `data-consult-kind="check"` / 0 诊断；note 实际为 **`还差 1 个目标（当前目标：{a} = {b} ↔ a = b）；证明还没闭合。`**；**没有** `原选择题` / `I.11.symdiff-4` / `Aᶜ` / `symmDiff_univ` / `当前证明题` 信息。
- fast meta：`{"outcome":"note","stage":0,"source":"consult","intent":"question","action":"check","consultKind":"check","candidates":{"generated":0,"verified":0,"closes":0},"suggestion":{"offered":false},"questionKind":"check"}`。
- 状态：`proof_body=[]`、`proof_done={}`、`proof_last_reject=null`、`proof_pending_suggestion=null`、`issued_qid=I.11.symdiff-sdiff-1`、`skipped=['I.11.symdiff-4']`、`issued_proof=I.1`、`last_card='proof'`、`last_decision={"reason":"proof-next-id","proofId":"set-theory/I.1/…/singleton_eq_singleton_iff"}`（既有 `issue()` 行为；元问题没有改证明体/没有判分）。
- `继续做题` → 题卡 `I.11.symdiff-sdiff-1` + lead `这道题还没作答；先完成它，或者回「换一题」跳过。 证明进度已保留在第 0 步；做完这题说「回到证明」可继续。`；state `issued_qid=I.11.symdiff-sdiff-1`、`issued_proof=I.1`、`proof_body=[]`、`last_card='question'`。
- `回到证明` → I.1 证明卡 stage 0（0 步、1 个初始目标、无卡前说明），fast rule `proof-resume`，fast meta `{outcome:'note', stage:0, source:'resume', intent:'resume-proof'}`；`issued_proof=I.1`、`proof_body=[]`、`issued_qid=I.11.symdiff-sdiff-1`、`last_card='proof'`。

### e-interleave：unit46 收口自动穿插 → I.1 `singleton_ne_empty`（18:06 现场）

![before e-interleave](before-e-interleave.png)

- `继续做题` → 自动穿插（fast rule `next`、intent `continue`；`card fp=… kind=next chars=0 card=1`，自动穿插仍走 `route=card:next`）→ 证明卡 **`set-theory/I.1/unit02-subsets-empty/singleton_ne_empty`**（标题 `单元素集不是空集`，1 个初始目标）；无卡前说明（`assistantFull` 不含 `原选择题/现场转出的证明题/sdiff_eq_inter_compl`）；fast `proof` meta 只有 `{intent:'continue', reason:'continue-command', confidence:'high'}`（无 `source/derived`）。
- 状态：`issued_qid=null`、`issued_proof=set-theory/I.1/unit02-subsets-empty/singleton_ne_empty`、`proof_body=[]`、`last_card='proof'`、`flow={"served":0,"lastExercise":8}`、history 8 条保持、`derived_proofs=[]`、`last_decision={"reason":"interleave-proof","proofId":"set-theory/I.1/unit02-subsets-empty/singleton_ne_empty"}`（无 `derived/from/theorem`）；0 翻译 / 0 慢模型。

## After 实测（`c9954894`）

`after-verify.json`：`side='after'`，**38 条 `after-*` 全 ✓** + **27 条 `compare-*` 全 ✓**（`failures=[]`）。After 全程 0 translator / 0 慢模型（5 场景合计；mock 只有每会话 1 次 title 请求）。

### a-button：旧卡【转证明】→ 现场派生 `symmDiff_univ` + 3 行原题说明

![after a-button](after-a-button.png)

- 同样的 `继续做题` → `换一题` → 真点旧卡【转证明】（`> I.11.symdiff-4 · 转证明题`，`click.wasLastFence=false`）；fast rule `proof-switch`；`route=card:proof-switch`；`card fp=… kind=proof chars=188 card=1`。
- 卡前 3 行（DOM 渲染为三段；`assistantFull` 以它开头，卡紧随其后）：
  1. `原选择题「I.11.symdiff-4」：`A △ univ` 与下面哪个集合相等？`
  2. `正确选项：B. `Aᶜ`（读作 `A △ univ = Aᶜ`）`
  3. `现场转出的证明题：`symmDiff_univ`（`A △ univ = Aᶜ`）；下面证明的是原题对应的定理：`symmDiff α A (@Set.univ α) = (fun (x : α) => ¬ (A x))`。`
- 卡：`kind=proof`，`proofId=from-choice/I.11.symdiff-4/symmDiff_univ`，标题 `I.11.symdiff-4 · 全集是补（方程形态）`，出处 `courses/set-theory/units/I.11/unit46-symmetric-difference.sokonanoda:130`，定理 `.dslc-statement` = `theorem symmDiff_univ (α : Type) (A : Set α) :\n    symmDiff α A (@Set.univ α) = (fun (x : α) => ¬ (A x))`；1 个初始目标（`symmDiff α A (@Set.univ α) = (fun (x : α) => ¬ (A x))`）。
- fast `proof` meta：`{"outcome":"note","stage":0,"source":"proof-switch","from":"I.11.symdiff-4","derived":true,"theorem":"symmDiff_univ","choiceQid":"I.11.symdiff-4"}`；`last_decision={"reason":"proof-switch","proofId":"from-choice/I.11.symdiff-4/symmDiff_univ","derived":true,"from":"I.11.symdiff-4","theorem":"symmDiff_univ"}`（无 `fallback`）。
- 状态：`issued_qid=I.11.symdiff-sdiff-1`（保持）、`skipped=['I.11.symdiff-4']`、history 3 条、`issued_proof=from-choice/I.11.symdiff-4/symmDiff_univ`、`proof_body=[]`、`last_card='proof'`、`derived_proofs=['from-choice/I.11.symdiff-4/symmDiff_univ']`；0 翻译 / 0 慢模型。

### b-typed：手打 `> I.11.symdiff-4\n\n转证明` 走同一快路径 → 同一张卡 + 同一说明

![after b-typed](after-b-typed.png)

- 用户气泡：引用 chip `I.11.symdiff-4` + `转证明`；`fast.text` 为原文 `> I.11.symdiff-4\n\n转证明`；`route=card:proof-switch … lastUser="> I.11.symdiff-4 转证明"`；`card fp=… kind=proof … card=1`。
- 派生的 `from-choice/I.11.symdiff-4/symmDiff_univ` 卡、标题/出处/定理、3 行说明、fast `proof` meta 与 `last_decision` 均与 a-button 相同（`compare-typed-vs-button` 逐字段相等：proof id、规范化后的 lead 文本、`last_decision` JSON、`issued_qid`/`issued_proof`/`proof_body`/`derived_proofs`）。
- 状态：`issued_qid=I.11.symdiff-sdiff-1`（保持）、`skipped=['I.11.symdiff-4']`、history 3 条、`issued_proof=派生 id`、`proof_body=[]`、`last_card='proof'`、`derived_proofs=[派生 id]`；0 翻译 / 0 慢模型。

### c-no-proof：手打 `> I.1.ext-2\n\n转证明` → 纯文本「没转出」说明，不发卡、不换题

![after c-no-proof](after-c-no-proof.png)

- `fast.text` = `> I.1.ext-2\n\n转证明`；fast rule `proof-switch`；`route=card:proof-switch`；`card fp=… kind=proof chars=83`（**无 `card=1`**，未发卡）；`fenceCount=0`、`lastFence=null`、`lastAssistant.hasFence=false`。
- 回复原文：`「I.1.ext-2」这道选择题没能现场转出对应的证明题（source/题库里没有匹配的定理）；没有换题，当前题目保持不动；可以继续当前题目，或说「证明题」另开一道。`
- fast `proof` meta：`{"outcome":"none","stage":0,"source":"proof-switch","from":"I.1.ext-2","detail":"no-theorem"}`；`last_decision={"reason":"no-proof","from":"I.1.ext-2","detail":"no-theorem","chapter":"I.1"}`。
- 状态：`issued_qid=I.11.symdiff-sdiff-1`（保持）、`skipped=['I.11.symdiff-4']`、`issued_proof=null`（保持）、`proof_body=[]`（保持）、`last_card='question'`（保持）、history 3 条保持、`proof_done={}`、`derived_proofs=[]`；无 `proof-try`、0 翻译 / 0 慢模型。

### d-meta-step：派生卡 `apply Set.ext` 真内核通过 → 元问题只读 `meta` 说明 → 继续做题 / 回到证明保留派生证明

![after d1 proof](after-d1-proof.png)

![after d2 step](after-d2-step.png)

- 前 3 步同 a：`继续做题` → `I.11.symdiff-4`；`换一题` → `I.11.symdiff-sdiff-1`（`skipped=['I.11.symdiff-4']`）；真点旧卡【转证明】→ `from-choice/I.11.symdiff-4/symmDiff_univ` 卡 + 3 行说明（`last_decision=派生 switch`、`derived_proofs=[派生 id]`、`issued_qid=I.11.symdiff-sdiff-1`）。
- **卡内输入 `apply Set.ext` + 点【提交】**：用户气泡 `from-choice/I.11.symdiff-4/symmDiff_univ · 提交这一步`（引用 chip）+ `apply Set.ext`；`route=card:proof-step`；服务日志 `proof-try id=from-choice/I.11.symdiff-4/symmDiff_univ requestId=… attempt=0 lit=1 ms=645 step="apply Set.ext"`（真内核接受；无 translator）；`card fp=… kind=goal … card=1`。
- 接受后的 open goal 卡：`status=open`、chip `还差 1 个目标`、`from-choice/I.11.symdiff-4/symmDiff_univ · 阶段 1`、已落 tactic 行 1 = `apply Set.ext`（未闭合，`latestTacticRows=0`）、1 个目标 `(x' : α) → x' ∈ symmDiff α A (@Set.univ α) ↔ x' ∈ (fun (x : α) => ¬ (A x))`（binders `α : Type`、`A : Set α`）；fast `proof` meta `{"outcome":"accepted","stage":1,"attempts":0,"intent":"literal-step","literal":true,"source":"literal"}`。
- 状态：`proof_body=["apply Set.ext"]`、`issued_proof=派生 id`、`proof_done[派生 id]` 非 true、`issued_qid=I.11.symdiff-sdiff-1`、`skipped=['I.11.symdiff-4']`、`last_card='proof'`、`derived_proofs=[派生 id]`、`last_decision={"reason":"proof-next-id","proofId":"from-choice/I.11.symdiff-4/symmDiff_univ","derived":true,"from":"I.11.symdiff-4","theorem":"symmDiff_univ"}`（既有 `issue()` 行为）。
- **卡内输入元问题 `题目不是这个吗？A △ univ 与下面哪个集合相等？` + 点【提交】**：用户气泡 `from-choice/I.11.symdiff-4/symmDiff_univ · 提交这一步`（引用 chip）+ 元问题；`route=card:proof-step`；`card fp=… kind=goal … card=1`；`proofTries=[]`（**无 `proof-try`**）、`advisors=[]`、0 翻译 / 0 慢模型。
- 卡：`goal` / `status=note` / chip **`只读说明`**（`proofConsultMeta`，`c9954894` 修；en `Read-only note`）/ `data-consult-kind="meta"` / `阶段 1` / 0 诊断 / 1 个目标 / tactic 行 `apply Set.ext` 仍在。**note 实际原文**（`after-d3-meta.png`）：

  > 是的，这张证明卡就是由原选择题现场转出的同一道题：原选择题「I.11.symdiff-4」：`A △ univ` 与下面哪个集合相等？（正确选项：B. `Aᶜ`，读作 `A △ univ = Aᶜ`）；当前证明题：`symmDiff_univ`：`symmDiff α A (@Set.univ α) = (fun (x : α) => ¬ (A x))`。 没有改证明体（仍停在第 1 步，还差 1 个目标），也没有判分、没有调用翻译器。

- fast `proof` meta：`{"outcome":"note","stage":1,"source":"consult","intent":"question","action":"meta","consultKind":"meta","candidates":{"generated":0,"verified":0,"closes":0},"suggestion":{"offered":false},"questionKind":"meta"}`。
- 状态：`proof_body` 仍 `["apply Set.ext"]`、`proof_last_reject=null`、`proof_pending_suggestion=null`、`proof_done[派生 id]` 非 true、`issued_proof=派生 id`、`issued_qid=I.11.symdiff-sdiff-1`、`skipped=['I.11.symdiff-4']`、`history` 3 条、`last_card='proof'`、`derived_proofs=[派生 id]`、`last_decision` 仍 `{reason:'proof-next-id', proofId:派生 id, derived:true, from:'I.11.symdiff-4', theorem:'symmDiff_univ'}`（**meta 不改 last_decision**）。
- **`继续做题`**：题卡 `I.11.symdiff-sdiff-1` + lead `这道题还没作答；先完成它，或者回「换一题」跳过。 证明进度已保留在第 1 步；做完这题说「回到证明」可继续。`；state `issued_qid=I.11.symdiff-sdiff-1`、`issued_proof=派生 id`、`proof_body=["apply Set.ext"]`（**未被清空**）、`last_card='question'`、`derived_proofs=[派生 id]`；fast rule `next`/intent `continue`。
- **`回到证明`**：goal 卡 stage 1（`status=open`、`还差 1 个目标`、`阶段 1`、tactic `apply Set.ext`、1 个目标同前，note `已回到证明（第 1 步，1 个目标待证）；写下一步，点【提交】。`），**卡前再次出现 3 行原题说明**（`f9eb3a2e`）；fast rule `proof-resume`；fast `proof` meta `{"outcome":"note","stage":1,"source":"resume","intent":"resume-proof","reason":"resume-proof","confidence":"high"}`；state `issued_proof=派生 id`、`proof_body=["apply Set.ext"]`、`issued_qid=I.11.symdiff-sdiff-1`、`last_card='proof'`、`derived_proofs=[派生 id]`、`last_decision={reason:'proof-next-id', proofId:派生 id, derived:true, from:'I.11.symdiff-4', theorem:'symmDiff_univ'}`。

### e-interleave：unit46 收口自动穿插 → 现场派生同章 `sdiff_eq_inter_compl` + 3 行原题说明

![after e-interleave](after-e-interleave.png)

- `继续做题` → 自动穿插（fast rule `next`、intent `continue`；`card fp=… kind=next chars=234 card=1`）；`route=card:next … lastUser="继续做题"`。
- 卡前 3 行（`assistantFull` 以它开头，卡紧随其后）：
  1. `原选择题「I.11.symdiff-sdiff-1」：把 `A △ B` 写成 `(A ∪ B) \ (A ∩ B)` 后，再用差就是交补，得到哪个表达式？`
  2. `正确选项：C. `(A ∪ B) ∩ (A ∩ B)ᶜ`（读作 `A △ B = (A ∪ B) ∩ (A ∩ B)ᶜ`）`
  3. `现场转出的证明题：`sdiff_eq_inter_compl`（`A △ B = (A ∪ B) ∩ (A ∩ B)ᶜ`）；下面证明的是原题对应的定理：`A \ B = A ∩ Bᶜ`。`
- 卡：`kind=proof`，`proofId=from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl`，标题 `I.11.symdiff-sdiff-1 · A \ B = A ∩ Bᶜ（两个方向都是"把合取的两个支换个说法"）`，出处 `courses/set-theory/units/I.11/unit28-set-algebra.sokonanoda:60`，定理 `.dslc-statement` = `theorem sdiff_eq_inter_compl (α : Type) (A B : Set α) :\n    A \ B = A ∩ Bᶜ`；1 个初始目标。
- fast `proof` meta：`{"outcome":"note","stage":0,"source":"interleave","derived":true,"from":"I.11.symdiff-sdiff-1","theorem":"sdiff_eq_inter_compl","intent":"continue","reason":"continue-command","confidence":"high"}`；`last_decision={"reason":"interleave-proof","proofId":"from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl","derived":true,"from":"I.11.symdiff-sdiff-1","theorem":"sdiff_eq_inter_compl"}`。
- 状态：`issued_qid=null`（保持）、`skipped=[]`、`issued_proof=派生 id`、`proof_body=[]`、`last_card='proof'`、`flow={"served":0,"lastExercise":8}`、history 8 条保持、`derived_proofs=['from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl']`；0 翻译 / 0 慢模型；回复/卡面不含 `singleton_ne_empty`/`singleton_eq_singleton_iff`/`set-theory/I.1/`。

## 对照断言（`compare-*`，27 条全 ✓）

- **修订/内核/环境（3）**：Before=`1915a470…`；After=`c9954894…`（提交链含 `879b3750 feat(dsh/proof): #361 …` 至 `c9954894 fix(dsh/proof): #361 meta 只读说明卡 chip 用「只读说明」`）；`beforeWorktreeDirty=[]`、`afterRuntimeDirty=[]`、`afterCodeDirty=[]`、`afterWorktreeDirty` 仅报告目录；两侧同一内核 sha256/版本（`sokonanoda 0.100.0`）；`dsh 0.3.0-rc.2`、Node `v24.22.3`、`darwin-arm64`、1440×1000、zh-CN、light。
- **种子一致（1）**：5 个场景两侧 `seedRaw` 逐字段相同。
- **a-button（4）**：Before 跨章 I.1 `singleton_eq_singleton_iff` vs After 派生 I.11 `symmDiff_univ`；两侧都点旧卡、发同一句 `> I.11.symdiff-4 · 转证明题`、保持 `issued_qid=I.11.symdiff-sdiff-1`/`skipped=['I.11.symdiff-4']`/history；只有 After 有 3 行原题说明 + 派生 decision/meta；两侧均 0 翻译 / 0 慢模型。
- **typed-vs-button（2）**：Before 两条入口分叉（按钮 → I.1 证明卡；手打 → 慢模型通用回复，无卡）；After 收敛（同一派生卡、同一说明文本、同一 `last_decision` JSON、同一 `issued_qid`/proof 状态）。
- **b-typed（2）**：Before 慢模型（`model>=1`、无卡、`issued_proof=null`、`last_card='question'`）；After 快路径派生卡（`0 model/0 translator`）；两侧保持 `issued_qid=I.11.symdiff-sdiff-1`/`skipped=['I.11.symdiff-4']`/history。
- **c-no-proof（2）**：Before 慢模型；After 快路径纯文本说明、无卡、无兜底证明；两侧保持 `issued_qid`/`skipped`/`issued_proof=null`/`last_card='question'`/history；只有 After 记录 `no-proof`（`no-theorem`）。
- **d-meta-step（6）**：Before 在 I.1 卡上、After 在派生卡（先 `apply Set.ext` 到 stage 1）上提交同一句元问题；只有 After 有真内核 `apply Set.ext` 接受（open goal stage 1、1 个目标、`proof_body=["apply Set.ext"]`）；Before meta = 旧 `check` 说明（`action=check`、`consultKind=check`、chip `检查结果`、0/0/0 候选、`还差 1 个目标`/`证明还没闭合`、无原题信息、无 `proof-try`/无 advisor 日志）；After meta = `action=meta`/`consultKind=meta`、chip `只读说明`、0/0/0 候选、原题+选项+读法+定理+`没有改证明体…`、无 `proof-try`/无 advisor 日志；两侧 meta 都只读（goal note 卡、`status=note`、0 诊断、body 不变、`last_reject=null`、0 翻译）；两侧 `继续做题` 都重发待答 `I.11.symdiff-sdiff-1` 题卡且保留在飞证明（Before lead `第 0 步`/I.1/`body=[]`；After lead `第 1 步`/派生/`body=["apply Set.ext"]`）；两侧 `回到证明` 都恢复证明（Before I.1 证明卡 stage 0 无说明/`body=[]`；After 派生 goal 卡 stage 1 + 3 行原题说明/`body=["apply Set.ext"]`）。
- **e-interleave（4）**：Before 自动穿插 I.1 `singleton_ne_empty` vs After 派生 `sdiff_eq_inter_compl`（互不相同、Before 为 `set-theory/I.1/`、After 为 `from-choice/I.11.`）；两侧都由 `继续做题`/continue 触发自动穿插（fast rule `next`）、保持 history 8（最后 `I.11.symdiff-sdiff-1`）、`issued_qid=null`、`last_card='proof'`、`flow.lastExercise=8`；Before 无说明/plain `interleave-proof` decision/fast meta 无 source；After 有 3 行原题说明 + 派生 decision + `source:'interleave'` fast meta + `derived_proofs`；两侧 0 翻译 / 0 慢模型。
- **fallback-before（1）**：Before 的 a/d 旧卡路径都是 `singleton_eq_singleton_iff`、e 自动穿插是 `singleton_ne_empty`（全为 `set-theory/I.1/`，无 `from-choice/`）。
- **no-i1-fallback-after（1）**：After 全部证明路径（a/b/d 为 `symmDiff_univ`、e 为 `sdiff_eq_inter_compl`）都是 `from-choice/I.11.…` 派生 id；没有任何 `set-theory/I.1/`、`singleton_ne_empty`、`singleton_eq_singleton_iff`、`compl_union`。

## 观察与限定

1. **Before 的元问题不是「生成 advisor 候选」而是静默 0 候选**：基线对问句走 `consultReply(kind=check)` → `suggestFor(...)`；对 `singleton_eq_singleton_iff` stage 0 + 这句元问题，`generateCandidates` 返回 0 条，`suggestFor` 的「0 候选保持静默」分支直接返回（无 `proof-advisor` 日志、无 `proof-try`），fast meta 因此是 `candidates:{generated:0,verified:0,closes:0}`、`suggestion:{offered:false}`。实际差异在**语义与文案**：Before = `action=check` / `检查结果` / `还差 1 个目标（当前目标：…）；证明还没闭合。`（无原题/答案/定理信息）；After = `action=meta` / `consultKind=meta` / 原题+选项+读法+当前定理+「没有改证明体…没有判分、没有调用翻译器」。两侧都没有 `proof-try`、没有写 proof_body、`last_reject=null`。
2. **After meta 说明卡的 chip = 「只读说明」**（`c9954894` 修）：`status:'note'` + `data-consult-kind="meta"` → `client.js` 的 `consultChip` 把 `consultKind:'meta'` 映射到 `proofConsultMeta`（zh `只读说明` / en `Read-only note`）；修复前（`71f0fff3` 及更早）这里会落到 note 默认文案「这一步没落成 tactic」。本证据的最终 After 实测并断言为「只读说明」（Before 同位置是 `检查结果`），note 正文同时明确只读对题说明（`没有改证明体…也没有判分、没有调用翻译器`），`data-consult-kind="meta"` 仍保留。
3. **`last_decision` 与只读操作**：证明卡/过程卡的 `proof-step`、`proof-resume` 路径会经 `issue()` 调 `proof-next --id`，所以 `last_decision` 会更新为 `{reason:'proof-next-id', proofId, derived:true, from, theorem}`（Before 为 `{reason:'proof-next-id', proofId:<I.1>}`）；元问题不改变它、不改 `proof_body`/`proof_done`/`proof_last_reject`/`proof_pending_suggestion`；`继续做题` 重发待答题时 `last_decision` 为问题 resume。这些均在 verify JSON 中逐步骤记录。
4. **`继续做题` 的待答题优先**：d 中 `issued_qid=I.11.symdiff-sdiff-1` 仍未作答，所以 `继续做题` 重发题卡并保留在飞证明（lead 明说 `证明进度已保留在第 1 步`），没有 resume 证明卡；`回到证明` 才恢复 stage 1 goal 卡。这同时验证 `1ed34802`（不因 resume 查询丢失派生证明）与 `f9eb3a2e`（resume 卡保留原题说明）。
5. **e 的种子取舍**：见「说明 1」；纯 8 条 I.11 答题在 Baseline 下候选池为空（`minChoicePerKp=3`），Before 不会穿插；真实 18:06 现场是已有大量其它章答题的会话。3 条更早的 `I.1.empty-1..3` 只是让 Baseline 的候选门禁就绪，使 Before 精确复现 `singleton_ne_empty`；After 不依赖它们（同章候选为空 → 从 `I.11.symdiff-sdiff-1` 现场派生）。
6. **未在本次 5 场景真机内覆盖的同一脚本入口**（由 After 的 engine/plugin 自测覆盖，不在本目录断言内）：`I.11.symdiff-3` → `from-choice/I.11.symdiff-3/symmDiff_self`（读作 `A △ A = ∅`）、未知题号 `I.11.not-a-real-question` → `no-proof`/`unknown-question`、`提示`/`撤销闭合` 的派生卡说明、显式 `证明题` 入口。真实 `I.11.symdiff-3` 的派生结果已用 `engine.py proof-from-choice --qid I.11.symdiff-3` 在本 worktree 核对（`from-choice/I.11.symdiff-3/symmDiff_self`，`reading='A △ A = ∅'`，`statement='symmDiff α A A = (fun (_ : α) => False)'`）。
7. **不含旧方案（同章替代）证据**：本目录只保留新设计（现场脚本化）的 5 个真机场景；旧 `same-chapter` 方案的 PNG/verify 已删除。

## 文件清单

| 文件 | 说明 |
|---|---|
| `capture.mjs` | 真机采集脚本（5 场景 × 2 侧；场景过滤 / 侧过滤 / 端口与目录 env 见文件头） |
| `before-verify.json` | Before 侧元数据 + 5 场景全部 DOM/状态/决策/日志读数 + 59 条检查（32 `before-*` + 27 `compare-*`），`failures=[]` |
| `after-verify.json` | After 侧同上 + 65 条检查（38 `after-*` + 27 `compare-*`），`failures=[]` |
| `before-a-button.png` / `after-a-button.png` | a：`继续做题` → `换一题` → 真点旧卡【转证明】（Before I.1 兜底卡 / After 派生 `symmDiff_univ` 卡 + 3 行说明） |
| `before-b-typed.png` / `after-b-typed.png` | b：手打 `> I.11.symdiff-4\n\n转证明`（Before 慢模型通用回复 / After 派生卡 + 说明） |
| `before-c-no-proof.png` / `after-c-no-proof.png` | c：手打 `> I.1.ext-2\n\n转证明`（Before 慢模型通用回复 / After 纯文本 no-proof 说明、无卡） |
| `before-d1-proof.png` / `after-d1-proof.png` | d：真点旧卡【转证明】后的证明卡（Before I.1 / After 派生 `symmDiff_univ` + 说明） |
| `after-d2-step.png` | d（仅 After）：卡内 `apply Set.ext` 被真内核接受 → open goal 卡 stage 1（1 个目标，tactic `apply Set.ext`） |
| `before-d3-meta.png` / `after-d3-meta.png` | d：卡内提交元问题后的只读说明卡（Before 旧 `check` 说明 / chip `检查结果`；After `meta` 说明 / chip `只读说明`；原题+选项+读法+定理） |
| `before-d4-continue.png` / `after-d4-continue.png` | d：`继续做题` 重发待答 `I.11.symdiff-sdiff-1` 题卡并保留在飞证明（lead 分别 `第 0 步` / `第 1 步`） |
| `before-d5-resume.png` / `after-d5-resume.png` | d：`回到证明` 恢复证明（Before I.1 证明卡 stage 0 / After 派生 goal 卡 stage 1 + 原题说明） |
| `before-e-interleave.png` / `after-e-interleave.png` | e：unit46 收口 `继续做题` 自动穿插（Before I.1 `singleton_ne_empty` / After 派生 `sdiff_eq_inter_compl` + 说明） |
| `README.md` | 本报告 |

> 截图：真实应用 1440×1000 视口；为容纳整轮（用户气泡 + 回复 + 卡片），采集时临时把视口拉高到内容底部（`tall` 见 verify 的 `screenshots[*].shotInfo`，全部 `fits=true`；a/d1 的 Before 为 `tall=2034`、After 为 `tall=2075`，其余 1000），截完恢复 1440×1000。verify JSON 中的 `token=` 已脱敏为 0 次出现；`~/.dsh/.credentials.yaml` 只复制进隔离 `DSH_HOME`（0600），未触碰用户 live DSH（`:3082`）、`~/.dsh/state/sokonanoda-dsh`、`~/.dsh/state/sudoku-board`。
