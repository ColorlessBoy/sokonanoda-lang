# vibe proof 接进「快思考」：设计（草案）

状态：**V1 已实现**（2026-12-09，host 侧）。范围：把已经跑通的 vibe proof 闭环（自然语言 → tactic →
内核 → 目标卡）接进 `sokonanoda-dsh` 的 fast-path 框架，并规定**聊天里只出现卡片**。

## 1. 目标与不变量

- 学习者**只说自然语言**；翻译成 tactic 是系统的活。判定永远来自内核
  （`scripts/soko grade --json` / `query state`），翻译不参与判定。
- 快思考开关仍然**按会话**（`/sokonanoda-fast-think on`），默认关闭。
- **聊天里只有卡片**：不出现「收到/好的/我这就…」这类搭话，也不出现
  「已编辑 N 个文件」这类工具行。
- 阶段可回退：tag 指向的阶段一定是**内核判过的好状态**。

## 2. 用户可见流程

| 学习者说 | 谁处理 | 回什么 |
|---|---|---|
| `证明题` / `出一题` | 本地（题库 + 内核取初始 goal） | `proof` 做题卡（含初始目标） |
| `> vibe-07 · 阶段 2` + 一段自然语言 | host 状态机 + 一次**辅助模型调用**翻译 | `goal` 目标卡（新阶段）或 `rejected` 卡 |
| `下一题` / `换一题` | 本地 | 下一张 `proof` 卡 |
| `进度` / `不懂` | 本地（沿用 quiz 服务） | 原有卡片 |

没有「vibe 会话」时说「出一题」⇒ 先出一题并建会话；已有会话时默认接着当前阶段走。
**默认不把消息交给主模型**；翻译是一次内部调用，不占聊天回合。

## 3. 消息为什么能干净

现有 fast path 已经是「拦截 `llm/stream` + 合成 assistant 文本」：

- **不产生 tool call**（host 自己调 `scripts/soko`）⇒ 不会有「已编辑 N 个文件」；
- **回复文本只包含一个 `learn-card` 围栏**（host 拼装）⇒ 不会有「收到」；
- 翻译用辅助模型调用（`ctx.llm.prepareCall`，session-title 同款写法），
  其输出**不进聊天**，host 解析成 tactic 后自己落盘、判卷、出卡。

回退（辅助调用不可用/超时/连续两次不是合法 JSON）：**不出 `next()`**——主模型会
去调工具、在工作区落文件，工具行与本轮改动卡就会回到聊天。统一回一张
`status:"rejected"` 的目标卡（诊断/原因写在卡里），历史标 `translation-failed`。
只有「这句话本来就不是证明步骤」（`decideVibe` 返回 null）才交给 `next()`；
基础设施级异常沿用现有 `catch → record('fallback') → next()`。

## 4. 状态机（host 侧，用户态）

目录：`~/.dsh/state/sokonanoda-dsh/vibe/<sessionId>/`

```text
problem.json          # {id, title, statement, source, difficulty, created, stage}
current.sokonanoda    # 当前工作文件（题面 + 已落 tactic + 剩余 sorry）
stages/stage-<n>.sokonanoda   # 每个判过的好状态（stage 0 = 题面）
```

- **阶段**：`0` = 题面；每成功落一次 +1；非法 tactic 不建阶段（卡上 `rejected`，
  tag 指最后一个好阶段）。
- **回退**：收到 `> <problem> · 阶段 N` 时把 `stages/stage-N` 复制回
  `current`，出该阶段目标卡；后续操作从那里接。
- 会话之间互不影响；题目 id 形如 `vibe-07`，同时写进卡片 payload 的
  `problem`/`stage`，供 tag 显示。

## 5. 一次翻译的完整闭环

1. host 读 `current` + 目标状态（`query state` 的 goals/binders）+
   学习者原话（去掉 tag 行）。
2. 辅助模型调用，system = 翻译器规则（只输出 JSON；只用本子集 tactic；
   已知坑：`cases` 不能收尾、`⊆` 假设要 λ 绑定、`Or.inl` 的 expected type…），
   user = 题目 + 当前证明 + 目标 + 学习者的话。
3. host 把返回的 tactic 追加到 `current`，跑 `grade --json`（诊断行号是
   **1 基原值**，不要再 +1——实测第 6 行报 `span.start.line=6`）：
   - `decl.checked` ⇒ 建新阶段 + `closed` 目标卡；
   - 无 diagnostic 但还 open ⇒ 建新阶段 + `open` 目标卡（剩余目标来自 `query state`）；
   - 有 diagnostic ⇒ **不建阶段**，`rejected` 目标卡（code/行/message 原样），
     `current` 保留失败尝试供回看；tag 指最后一个好阶段。
4. **至多一次**修复回合：把诊断回给辅助模型要求只改错的那步；仍红就出
   `rejected` 卡并提示「换个说法/点 tag 回到某阶段」。
5. 回复 = 一张 `goal`/`proof` 卡的围栏文本；没有任何其它行。

## 6. 题库

- 仓库内主库是 `courses/set-theory/knowledge/data/proof-exercises.json`
  （`soko.proof-exercises/1`，519 道生成题，由 `scripts/build-proof-exercises.py`
  从题目集数据集生成）。插件按仓库根读它，再与精选 8 道按「声明名 + 章」去重，
  实际可服务 517 道。
- 独立安装、仓库里没有生成物时，退回插件包 `data/vibe-proof-problems.json`
  的 8 道精选。两条来源的每条都带 `source` 指回课程文件，课程仍是唯一真相。
- 每条字段：`id / chapter / unit / title / prompt / gloss / difficulty /
  source / kps / template / solution / initial_goal`。`template` 是带 `sorry`
  的题面，服务端用它起题；`solution` 只用于预检与回归判据，**不进聊天、不给学习者**。
- 预检照 issue #151 的口径：生成时对模板和解答逐题跑内核（`--precheck`），
  `checked` 才发；`--check` 对派生字段与数据集逐字节对拍，`--selftest`
  反向验证改坏一道必红。
- 选题按难度从全库抽，最易者先发，覆盖 I.1–I.13；难度由章节映射表给出，
  不按 tactic 条数。

## 7. 判据

- host 单测：分类（出题/步骤/tag/下一题）、阶段机、非法 tactic 不建阶段、
  非 JSON 至多一次修复、**回复文本只含一个围栏**。
- 真机：fast-think on → 「出一题」→ 一步 → 目标卡；聊天里除卡片无其它行。
- 题库：逐题 `scripts/soko grade --root courses/set-theory <file> --json`
  全部 `decl.checked` 且 0 diagnostic。

## 8. 实现落点（调研结论）

- **唯一入口**：`index.js` 的 `llm/stream` 监听器（约 1366–1437 行）。在
  `decideFast` 之前加 `decideVibe(options, core, vibeCtx)`；命中就 `yield*` 自己的
  卡片文本并 return，`null` 就走原路径。会话开关仍由现有 `enabledSessions` 守。
- **不递归**：辅助调用带 `purpose:'vibe-proof-translate'`；`isAgentLoopRequestCompat`
  只放行 `purpose` 为空且请求 frozen 的 loop 请求（约 546–555 行），所以辅助调用
  不会被自己拦。
- **辅助调用**：`inject` 加 `'llm'`；route 直接从拦截到的 `options.provider` /
  `options.model` 取；`ctx.llm.stream({...route, system, messages:[{role:'user',
  content:[{type:'text',text}]}], sessionId, purpose, signal})`，只收 `text-delta`。
  超时用 `AbortSignal.timeout` + `AbortSignal.any([..., options.signal])`（现有
  699–711 行同款）。失败 ⇒ `rejected` 卡（见 §3）。
- **出题/判卷**：`lib/code-grade.mjs` 的 `parseGradeEvents` / `evaluateGrade` 复用；
  其 `runProcess` 是模块私有 ⇒ 抽 `lib/soko-run.mjs`（timeout / ENOENT /
  allowFailure 只写一遍）。判卷用**用户态的 current**，不写仓库。
- **出卡**：host 直接拼 `{"kind":"proof"|"goal","payload":{…}}` 加 `learn-card`
  围栏，用 `synthesizeChunks`（688 行）输出；**不要走 quiz 代理的
  `composeReplyText`**（760–779 行会把 proxy 的 `message.content` 拼进去 ⇒ 闲聊从
  这条缝回来）。`payload.coach:true` 才不显示 ⚡。
- **状态**：`~/.dsh/state/sokonanoda-dsh/vibe/<sessionId>/`（与 `quiz/`
  平级、互不覆盖；quiz 的 stateDir 归它独管，别混）。目录名白名单化
  `/[^A-Za-z0-9_-]/g → '_'`。「未完成题」扫各 `history/index.json` 末条即可。
- **聊天干净的两个结构性前提**（实测）：
  1. 本回合**不写工作区 git 树**——「已编辑 N 个文件」是每轮 `workspace/changes`
     的 git diff 卡，不是工具行；host 直接写 `~/.dsh/state/…` 不触发，写仓库
     （含未跟踪的 `.vibe/`）一定触发。仓库里的 `.vibe/` 演示目录要么搬出去，
     要么进 `.gitignore`。
  2. 回复文本只含围栏；**不要**复用 `composeReplyText`。
- **客户端**已有 `proof` / `goal` 卡与 tag（`client.js` 112 / 1675–1855 行），
  这一步不需要改；`index.js` 改动需重启 `dsh web`（client 走 bundle 轮询热换）。

## 9. 不做

- 不做卡片内编辑器（vibe proof 的输入永远是聊天里的自然语言）。
- 不在 fast path 里跑主模型回合当常态（工具行/客套话会回去）。
- 不改 kernel、不改课程、不写课程数据。


## 10. V1 落地清单（已实现）

- `lib/vibe-proof.mjs`：会话状态机（`problem.json` / `current.sokonanoda` /
  `stages/stage-<n>.sokonanoda` / `index.json` / `done.json`）、辅助模型翻译
  （`purpose: 'vibe-proof-translate'`）、真内核判卷、卡 payload、tag 回退。
- `lib/soko-run.mjs`：`scripts/soko` 的共用执行器（超时/失败即数据）。
- `index.js`：`inject` 加 `llm`；`llm/stream` 在 `decideFast` 前调
  `maybeHandle`，命中就只 yield 一张卡的围栏文本（无 tool call、无工作区写）。
- `data/vibe-proof-problems.json`：8 道精选（独立安装时的兜底；仓库内主库见 §6；
  `solution` 不进客户端）。
- `client.js`：`proof` / `goal` 卡 + 阶段 tag 按钮 + `autoTag`（新卡/半做的
  卡在**空输入框**里自动插入 `vibe-xx · 题面` / `· 阶段 N`，localStorage 去重）。
- 触发词：`证明题` / `出证明题`、`下一题`、`跳过`、tag 行；其余自然语言在
  有进行中证明题时按一步翻译。
- 测试：`test/vibe.test.mjs`（11 条）+ `client.smoke.cjs`（62 条）。
- **未做**：选择题 ↔ 证明题的引擎穿插（`proof-exercises` 轨道）是下一片；
  V1 的证明题是 on-demand 出题。
