> **状态（2026-11-23 迁移）**：这份文档原本描述独立的 `quiz-proxy` 进程 / `local-quiz/quiz-auto`
> model provider。现在它的实现已内嵌进 `sokonanoda-dsh`（`lib/quiz-proxy.mjs`，
> 由插件进程内 `startQuizService()` 在 loopback 临时端口启动），不再有独立进程，
> 也不再是 model provider。运行状态目录见插件 README 的
> `~/.dsh/state/sokonanoda-dsh/quiz/`；本文保留的是引擎接口、I2/I3/I4 不变量与
> 排障口径，仍然适用。

# quiz-proxy —— 本地中转模型站（做题快路径 + opencode-go 慢路径）

给 DeepSeek Harness 用的**本地 OpenAI 兼容中转服务**：

- **做题类消息**（选字母、开始做题）→ 直接调用仓库里的**本地题库引擎**
  `courses/set-theory/knowledge/engine.py`，**不调用任何模型**（实测 60–160ms）；
- **卡片模式**（`QUIZ_PROXY_CARDS=learn` + DSH 装了真卡片插件 `@local/dsh-learn-card`）：
  代理直接以 assistant 身份发 `learn_card` 的 tool_call ⇒ DSH 聊天里渲染**真卡片**
  （选择题 / 知识卡 / 教学环节）；工具执行完的回显按 `tool_call_id` 认领并回空 stop
  （不再走慢模型）；用户点选项（客户端发带题号的消息 `> <题号>\n<字母>`）或手打字母
  → 本地判卷 → 再发下一张卡片。
  卡片 + 零模型延迟，全程不经过慢思考模型；**默认关闭**（安全档是纯文本快路径）；
- **其它消息** → 原样转发到 `https://opencode.ai/zen/go/v1/chat/completions`
  （用你自己的 `OPENCODE_GO_API_KEY_6`，慢思考不改变）。

DSH 只需要把 provider 的 `baseURL` 指向 `http://127.0.0.1:3090/v1`、模型选 `quiz-auto`。

- 零依赖：单个 `server.mjs`，Node ≥ 20（实测 Node 24.20 / macOS）。
- 只监听 `127.0.0.1`；日志写 stderr；**从不打印 API key**。

## 文件

| 路径 | 作用 |
|---|---|
| `server.mjs` | 服务本体（HTTP 路由 / 快路径 / 慢路径 / SSE / per-fingerprint 串行锁） |
| `start.sh` / `stop.sh` | 后台 nohup 启动 / 停止；pid、端口、日志在 `run/` |
| `test/quiz-proxy.test.mjs` | `node --test` 端到端测试（mock 上游，62 个用例） |
| `state/<fingerprint>.json` | 每个对话一份的题库引擎状态（引擎原生格式，运行时生成） |
| `run/quiz-proxy.log` · `run/quiz-proxy.pid` · `run/quiz-proxy.port` | 日志 / pid / 端口（运行时生成） |

## 启动 / 停止

```bash
cd .cache/quiz-proxy
./start.sh                       # 后台启动（默认 127.0.0.1:3090）
curl -s http://127.0.0.1:3090/health
# {"ok":true,"fastturns":0,"slowturns":0,"cards":false,"cardsMode":"off"}
./stop.sh                        # 停止
```

换端口：`QUIZ_PROXY_PORT=3091 ./start.sh`。启动脚本会等 `/health` 就绪才返回 0，
失败时打印日志末尾。重复 `./start.sh` 是幂等的（已在运行就提示并退出 0）。

## curl 自测

```bash
# 0) 存活 / 模型列表
curl -s http://127.0.0.1:3090/health
curl -s http://127.0.0.1:3090/v1/models

# 1) 出题（快路径，不调模型）
curl -sS -X POST http://127.0.0.1:3090/v1/chat/completions \
  -H 'content-type: application/json' \
  -d '{"model":"quiz-auto","stream":false,"messages":[{"role":"system","content":"你是题库助教"},{"role":"user","content":"开始做题"}]}'

# 2) 判卷（快路径）：带上同一对话的历史（system + 第一条 user 不变 ⇒ 同一 fingerprint）
#    把上一步的回复放进 assistant，再追加 {"role":"user","content":"D"}
curl -sS -X POST http://127.0.0.1:3090/v1/chat/completions \
  -H 'content-type: application/json' \
  -d '{"model":"quiz-auto","stream":false,"messages":[
        {"role":"system","content":"你是题库助教"},
        {"role":"user","content":"开始做题"},
        {"role":"assistant","content":"（上一步返回的题目）"},
        {"role":"user","content":"D"}]}'
#    → 题号：<qid> · 你的选择：D + 差一点。/✅ 对了！ + 正确答案 X. … + 解析：… + 出处：… + --- + 📝 下一题

# 3) 流式（快路径也是 SSE：delta.content 分块 → finish_reason stop → [DONE]）
curl -sN -X POST http://127.0.0.1:3090/v1/chat/completions \
  -H 'content-type: application/json' \
  -d '{"model":"quiz-auto","stream":true,"messages":[{"role":"system","content":"你是题库助教"},{"role":"user","content":"开始做题"}]}'

# 4) 慢路径：非做题消息自动转发 opencode-go（需要 key，见下）
curl -sS -X POST http://127.0.0.1:3090/v1/chat/completions \
  -H 'content-type: application/json' \
  -d '{"model":"quiz-auto","stream":false,"messages":[{"role":"user","content":"用一句话解释外延公理"}]}'
```

判卷/出题两种模板：

```text
📝 题目（I.1 · ④ 外延性与集合恒等式）

<题干>

A. …  B. …  C. …  D. …

（回复字母作答：A / B / C / D；点选项发 `> <题号>\n<字母>` 也照常判）
```

```text
题号：I.1.empty-1 · 你的选择：B
差一点。保持这个节奏。
正确答案：B. <答案文本>
解析：<why>
出处：<source>

---

📝 下一题（…）

<题干 + A/B/C/D>

（回复字母作答：A / B / C / D；点选项发 `> <题号>\n<字母>` 也照常判）
```

## 正确性不变量（I2 题目句柄 / I3 幂等与单一写者 / I4 模型不自作题 / I5 兜底不出题）

背景事故：代理把「出题」和「判分」拆成两次请求，屏幕上的题、engine 的
`state.issued_qid`、模型上下文里的题可能不是同一道 ⇒ 用户看到 A 题却被记到 B 题。
现在用四条不变量堵住：

### I2 题目句柄（qid + nonce）

- **消息题号校验（#359，新的一层，先于句柄/issued 对齐）**：点选项发的作答带
  `> <题号>\n<字母>`（`parseQuestionTag` 取 qid，`classifyFast` 返回
  `{type:'answer', letter, index, qid}`）；消息里的 qid 与 `state.issued_qid` 不一致
  （旧卡被点 / 排队点击晚到 / 换题后）⇒ **不判分、不推进、不写 history**，也不走
  #270 的 stale 自愈 reset；回「你点的是 <旧题>，但当前已经换到 <新题> 了；这条没有
  记分。」+ 当前题（卡片模式重发当前卡 / 文本模式给当前题文本；无当前题回「回『继续
  做题』取当前题再答。」），响应头 `x-quiz-stale: 1`。手打裸字母（无 tag）仍按当前
  `issued_qid` 判分（兼容），反馈照样带题号。
- `nonce = sha1(qid + plain/prompt + 选项).slice(0,16)`，**可由 engine 题面随时复算**。
- 每次出题（文本题 / learn_card / ask 卡片）都记录 `stateKey → {qid, nonce}`，
  并在**响应头**随题返回（对用户不可见、DSH 忽略）：
  `x-quiz-qid: I.1.empty-1`、`x-quiz-nonce: 3f2a…`。SSE/JSON 两种响应都有。
- 再对齐「屏幕上的题（句柄）」和 engine 当前 issued 题；**对不上 ⇒ 不记分**，返回
  「这道题已更新，请按屏幕上的题重答。」+ engine 当前题（不 advance、不写历史、
  响应头 `x-quiz-stale: 1` 带当前题句柄）。消息 qid 校验通过后才走这一层。
- 高级用法：消息 tag 已是题号的主载体（用户可见、可审计）；判分请求仍可回显句柄
  （`x-quiz-qid`/`x-quiz-nonce` 头，或 body `quiz_handle:{qid,nonce}`）用于**显式
  句柄的幂等缓存/自愈**（I3），不再作为认题的唯一依据；不回显也安全（代理用
  per-state-key 的出题记录对齐 engine issued 题 + 消息 tag 校验）。

### I3 幂等 + 单一写者

- 锁的键 = **state key**（不是 fingerprint）：同一状态文件同一时刻只有一个写者；
  `perConversation: true` 时 state key 退化为每个对话的 fingerprint（隔离/调试用）。
- 同一 `(qid, nonce)` 的显式句柄重试判分**幂等**：返回第一次结果，历史只 +1、θ 不变。
  （不带句柄且不带 tag 的旧式裸字母作答保持原语义：每封答案判当前题。）
- **#359 顺序**：显式句柄缓存 → 消息 tag 的 qid 校验（不匹配 ⇒ stale-qid 回复：不判分、
  不推进、不写 history）→ I2 句柄/issued 对齐 → 判分；句柄缓存先查（重试时 engine
  已推进到下一题，缓存里能取回第一次结果）。

### I4 模型不得产出题目

- 慢路径转发前若「当前有未答选择题」，会监控上游回复：出现「题干 + ≥2 行
  `A./B./C./D.` 选项」的保守结构 ⇒ **整段丢弃**，改回 engine 当前题，
  日志 `guard:model-question`，响应头 `x-quiz-guard: model-question`。
- 只有有未答题时生效；流式慢回复此路径会先缓冲再判定（正确性优先）。
- 判定刻意保守（至少两个独立选项行 + ≥8 字非选项文字），普通解释里的列表不会误拦。

### I5 快路径兜底不得出题 / 换题（#284）

- 2026-12-11 现场：做题回合快路径超时（`event=fallback mode=fallback reason=error`，
  `The operation was aborted due to timeout`）⇒ 回合交给慢模型 ⇒ 模型在「接着做题」
  上下文里**自己编了一张题卡**（`I.1.sdiff-3`，与题库**同号不同面**）。判分仍读
  真题库 ⇒ 玩家答对却「❌ 不对」并换题（判分错位；该次作答没有写 history）。
- 现口径：**做题回合**（`answer` / `next` / `skip` / `open` / `back` / `code` /
  `code-next` / `code-skip`）超时、失败或空回复时**绝不** `next()`，改为**只读恢复**：
  读出本地 state 的 `issued_qid`，用进程内「最近发出的题」缓存（缺失时查静态题库）
  **重发同一道引擎题**，日志 `event=fallback mode=recover`（带 `qid` / `card`）。
  不判分、不 advance、不写 history、不再起引擎（再起一次正是会超时的那一步）。
- 非做题回合（`map` 进度 / `explain` 讲解）仍是 fail-open：失败回退 `next()`。
- **2026-12-17 起默认不限时**（用户：「不应该有时限」）：`timeoutMs` / `codeTimeoutMs` / `engineTimeoutMs` /
  `preflightTimeoutMs` / `codeGradeTimeoutMs` / `codeComposeTimeoutMs` / `upstreamTimeoutMs` 默认 **0 = 不限时**；
  只有显式正数（config/bundle/env）才启用上限。恢复守卫仍守真实错误/空回复/显式超时。
  现场：`下一题` 真实耗时 10.8s（host 日志 `card fp=259694c5 kind=next chars=24 card=1 qid=I.11.sup-lattice-1 10803ms`），
  旧默认 8s 外层先 abort ⇒ 假「没判上」恢复文案；现等它答完并正常发卡。
- 判定集合的唯一出处：`QUIZ_TURN_TYPES` / `isQuizTurnType()`；Host 侧还有
  `isQuizTurnDecision()` 与 `quizFallbackRecovery()`（`index.js`）。
- 回归：`test/host.test.mjs` 的 #284 两条（做题回合超时/空回复 ⇒ 无模型调用 +
  重发同一 qid + 不 advance/不写 history；非做题回合仍 fail-open）。把
  `isQuizTurnType` 的集合清空会红（反向验证过）。
- **#353 增补（证明回合）**：证明动作（`proof-step`/`proof-hint`/…）失败/空回复/**quiz 服务没起来**
  时也不 `next()`，改为由 Host 直接流一张 `status:'error'` 的 `goal` 错误卡
  （`diagnostics:[{code:'proof-transport-error',message}]`、`durationMs`、`attempts`、
  `retryable`、note 可重试；状态不变）；`decisions.jsonl` 记
  `event:'fallback', mode:'card', rule:'proof-*', text, durationMs, attempts, qid, card:true`
  （与旧 `mode:'recover'` 的做题恢复区分）。低层传输 `callProxy` 改为 `node:http`/`node:https`
  （无 fetch/undici 300s headersTimeout；`PROXY_TRANSPORT_TIMEOUTS={headersTimeout:0,bodyTimeout:0}`；
  显式正 `timeoutMs` 才 destroy；外层 signal 仍 abort；已 abort ⇒ 静默无卡/无 fallback）。
  正常证明回复可带顶层 `quiz_meta:{outcome,stage,attempts[,literal][,staleStep]}`，Host 记进
  `fast` 行的 `proof`。回归：`test/host.test.mjs` 的 #353 组（慢 headers 传输、超时/abort、
  传输 throw/空回复/`quiz_meta` 报错/服务没起来 ⇒ 错误卡且不调用模型、fallback 字段）。

## 卡片模式（真卡片插件 `@local/dsh-learn-card`）

**前置**：DSH 已安装并 applied `@local/dsh-learn-card`（工具名 `learn_card`，
请求的 `tools` 里会出现）。代理用 `QUIZ_PROXY_CARDS=learn` 启动才启用；默认 `off`
（纯文本快路径，安全档）。`QUIZ_PROXY_CARDS=1` 保留旧的 `ask_user_question` 点选卡片（legacy）。

```bash
QUIZ_PROXY_CARDS=learn ./start.sh     # 启用 learn_card 真卡片
./start.sh                            # 默认：纯文本快路径
```

事件序列（`learn_card` 是**只读展示**工具：不注册可执行工具、不判卷、不经过 tool
call 认领；用户**点选项**时客户端发一条带题号的普通消息 `> <题号>\n<字母>`，手打裸
字母也照常作答）：

```text
① 用户：「开始做题」
   ← assistant：content=""，
     tool_calls=[learn_card({
       kind: "lesson" | "question",
       payload: { code, chapter, unit, unitNo, unitTotal, questionNo, questionTotal,
                  stem, plain?, options: [{key:"A", text:"<选项原文>"}, …] } })]
   DSH 执行该工具 → 聊天里渲染真卡片（教学环节 / 选择题）

② DSH 执行完会再请求一次模型，最后一条是 {role:"tool", tool_call_id:"call_…"}
   ← 代理按 tool_call_id 匹配前面 assistant 的 learn_card 调用认领，
     直接回 content=""、tool_calls:[]、finish_reason:"stop"
     —— 绝不转发慢路径（否则每张卡后面都会多一条慢模型回复、还要花 key）

③ 用户点选项（发 `> <题号>\n<字母>`；无 `code` 的老卡/手工卡发裸字母）或手打「A/B/C/D」
   ← 本地 engine 判卷：content="题号：<qid> · 你的选择：<字母> + ✅ 对了！/ 差一点 +
     正确答案 + 解析 + 出处"
     · 首次答错：只回「题号：… + ❌ 这个不对，再想一次 … + 💡 <hint>」+ 同题卡
       （不写 history、不推进）
     · 消息题号 ≠ 当前 `issued_qid`（点旧卡 / 排队晚到 / 换题后）：不判分、不推进、
       不写 history，回「你点的是 <旧>，但当前已经换到 <新> 了；这条没有记分。」
       + 当前题卡（`x-quiz-stale: 1`）
     同一条响应再发下一张 learn_card（新单元的 lesson / primer 知识卡会先出卡，
     用户回「继续」或「开始做题」再出题）
```

payload 形状（照 card-dev README §Exact proxy change spec，逐条对齐）：

- **question**：`{code, chapter, unit, unitNo, unitTotal, questionNo, questionTotal, stem, plain?,
  options:[{key:"A", text}, …]}`；`code` = 引擎题号（`question.id`，即 `state.issued_qid`），
  客户端在卡片首行渲染（空则不出空行）；`unitNo/questionNo` 来自 engine `next` 的
  `position`（`unitIndex/questionIndex`），`stem` 是题干原文，`options` 不带 A/B/C/D 前缀。
- **knowledge**：`我不懂 / 讲讲 / 解释一下 / 给点提示 / 给个提示 / 来点提示 / 给点思路 / 给些提示 / 提示一下 / 提示下`（旧词 `我不知道` 保留兼容）→ engine `explain` 的 card 对象原样透传
  （`id` 原样保留，客户端在卡片首行渲染「知识卡 <id>」；另认 `oneLiner` /
  `definition.code` / `sections[].items` 等别名）。`sections[]`
  **按引擎顺序全部渲染**：`list` 全部 items、`paragraph` 的 `text`、`table` 的
  `columns`/`rows`（与课程海报渲染器同形）；标题 / 一句话 / `definition.code` /
  `source` 位置不变，长卡片换行 + 聊天滚动，不静默截断。**#343 起默认精简**：
  `definition.code` 超过 10 行折进 `<details class="dslc-def-details">`（summary
  写「展开定义 / 定理（N 行）」）；`sections[]` 默认只显示前 2 段，第 3 段起折进
  `<details class="dslc-more-details">`（summary 写「展开其余 N 段」）。≤10 行与
  ≤2 段不折；折叠内容仍在 DOM、保持原顺序，原生 `<details>` 可展开/键盘可达。
  可选 `demo`（知识卡图示，
  `client.js` 内联 SVG）：`{kind, caption, …}`，目前 `sup-ladder`（`i11-sup`）与
  `order-iso-sup`（`i11-mono`，2026-12-18：原域/像域、`b = sup A ↦ f b = sup`、
  `a₀ ↦ c` 虚线）；`role="img"` + `aria-label`，无外链资源。
- **lesson**：engine `next` 的 lesson 对象原样透传（`goal` / `knowledgePoints[].title` /
  `intuition`）；教学环节先出卡，题目排在「继续」之后。

要点：

- **正文留空**：题目/知识都在 `payload` 里，`content` 只放判卷反馈（避免和卡片重复）。
- **回显认领靠 `tool_call_id`**，不解析 tool result 的 content（那只是 Host `render()` 的一行说明）。
- **回退**：`tools` 里没有 `learn_card` ⇒ 自动退回纯文本快路径；state 里没有 issued 题目时
  「不懂」给文本引导；简答/解释走文本（learn_card 只渲染选择题）；证明题是本服务第 4 条轨（`proof-track.md`（本目录），卡片显式动作，不走文本作答）。
- 日志：`route=card:*`、`route=card:echo`、`cards=learn learn=1`、`card echo call=…`；
  `/health` 的 `cards` / `cardsMode` 可确认开关。

> 兼容性已验证（DSH 实际使用的 pi-ai `openai-completions` 客户端）：
> R1 `stopReason=toolUse`、`learn_card` 参数可解析（lesson payload 完整）；
> R2 工具回显 → `stopReason=stop`、`content=[]`（没有多余模型回复）；
> R3 用户「继续」→ 下一张 `question` 卡片，payload 的
> `unitNo/unitTotal/questionNo/questionTotal` 齐全。见 `.cache/quiz-proxy/test/` 与交付报告。

## 代码练习：真内核判卷（C9.4）

代码题不再交给慢模型：**发卡 → 用户贴围栏代码 → compose 完整文件 → `scripts/soko grade --json` → checked/open/diagnostic → `mark-code`**。

```text
用户：「代码题」
  → engine.py code-next：恢复未完成的 issued_code，否则按确定顺序
    从 courses/exercise-dataset/data/<course>.json（默认 set-theory）发一道；
    没有数据集时退回 data/code-exercises.json 的自包含 template。
  → learn-card {kind:"code", payload:{id,course,chapter,unit,title,prompt,
    hints,template,submitHint}}（卡片纯展示，模板带 sorry）

用户：```lean <完整声明> ```
  → 命中 state.issued_code 才判；只取用户声明的**证明体**，贴回课程模板的
    **可信签名**之后（用户写的签名一律丢弃 ⇒ 换签名/换命题骗不过判卷）。
    数据集题用 courses/exercise-dataset/compose.py 组装前缀；小题库用自包含 template。
  → scripts/soko grade --root courses/<course> <临时文件> --json
  → 通过 = 目标声明 decl.checked + 目标无 exercise.open + 0 diagnostic
    （exit 0 本身不算通过：模板里的 sorry 也 exit 0）
  → 通过：engine.py mark-code --solved（code_done[id]=true，清 issued_code），
    显示 checked/open/diagnostic 计数与已解题数；
    未过：保留 issued_code，显示目标 + 首条诊断（code/message/行号），可同题重试。
  → compose/soko 缺失、超时、输出不可解析 ⇒ 抛 code 错误 ⇒ 503，
    Host 捕获后回落 next()（不伪造「没过」；用户代码写错仍是 diagnostic）。
```

- 命令：「代码题 / 来道代码题 / 写代码」发题；「跳过这道代码题」调 `skip-code` 记 skipped。
- 临时文件只在系统临时目录，判完即删；用户代码不进日志、不进仓库。
- 上课发题路径不变：`params.flow.codeEvery` 仍可控制瀑布流里插代码题（默认 0）；
  C9.4 只增加显式 `code-next`，不改题目瀑布。

## DSH 接入

1. 先启动本服务：`cd .cache/quiz-proxy && ./start.sh`，确认
   `curl -s http://127.0.0.1:3090/health` 里有 `"ok":true`。
   要用真卡片：`QUIZ_PROXY_CARDS=learn ./start.sh`（需要 DSH 已 applied `@local/dsh-learn-card`）；
   不装插件时保持默认，代理自动走纯文本快路径。
2. 在 DSH profile 的 `cordis.patch.yml`（本机是
   `~/.dsh/profiles/web/cordis.patch.yml`）里，找到 **`llm-pi-ai`** 条目，
   在它的 `config.providers` 下**加一条**（`opencode-go-6` 原样保留）：

   ```yaml
   - id: llm-pi-ai
     name: "@deepseek-ai/dsh-llm-pi-ai"
     config:
       providers:
         opencode-go-6:
           # ……原有配置保持不动……
         local-quiz:                       # ← 新增一条 provider
           displayName: 本地题库（快路径）
           apiKeyEnv: OPENCODE_GO_API_KEY_6  # 复用已有凭证；本地代理不校验它
           api: openai-completions
           baseURL: http://127.0.0.1:3090/v1
           models:
             - id: quiz-auto
               contextWindow: 1000000
               maxTokens: 32000
               # 可选但推荐：把 opencode-go 的思考配置抄过来，
               # 慢路径转发出去的请求就与以前直连 opencode-go 完全一致。
               reasoningEfforts:
                 off: null
                 low: low
                 high: high
                 max: max
               compat:
                 thinkingFormat: deepseek
                 maxTokensField: max_tokens
                 requiresReasoningContentOnAssistantMessages: true
   ```

   > 说明：`llm-pi-ai` 的 provider 配置里**没有 `apiKey` 字段**，它只认
   > **`apiKeyEnv`（凭证引用名）**。最省事的是复用你已经有的
   > `OPENCODE_GO_API_KEY_6`（`~/.dsh/.credentials.yaml` 的 `refs:` 里已经有它）；
   > 本地代理对请求里的 `Authorization` 不校验，慢路径会用自己解析到的 key 转发。
   > 想更干净也可以新建一个凭证（在 **设置 → 模型** 里添加 provider 时，API Key
   > 随便填 `local`，UI 会自动生成 `apiKeyEnv` 并写进 `credentials.yaml`）。

3. 想让它成为默认模型，再改 `agent-default-model` 条目：

   ```yaml
   - id: agent-default-model
     name: "@deepseek-ai/dsh-agent-default-model"
     config:
       provider: local-quiz        # 原来是 opencode-go-6
       model: quiz-auto            # 原来是 deepseek-v4.1-flash
       reasoningEffort: max        # 与原来一致（quiz-auto 声明了 max 档；
                                   # 快路径忽略它，慢路径按它思考）
   ```

4. **重启 DSH Web**（改 patch 后要重启才生效；也可以不重启，直接在
   **设置 → 模型** 里把默认模型切到 `local-quiz / quiz-auto`）。
   重启后先问一句「开始做题」：应当在 **< 1s** 内回一道题；问别的问题仍走 opencode-go。

> 提示 1：opencode-go 的慢路径要求请求带 `x-opencode-session` 头（缺失会 400：
> `Request is missing x-opencode-session…`）。本代理默认补
> `x-opencode-session: quiz-proxy`；若 DSH 的 provider 配置里写了
> `headers.x-opencode-session`，会原样转发过去（可用环境变量
> `QUIZ_PROXY_OPENCODE_SESSION` 覆盖默认值）。
>
> 提示 2：DSH 的 `agent-default-model` 只是起点；在 GUI 里随时可以切回
> `opencode-go-6 / deepseek-v4.1-flash` 做慢思考（下次切回来时题库状态还在）。
>
> 提示 3：如果「快路径 + 慢路径混合」的对话里慢路径报 400 且信息与
> `reasoning_content` 有关，把 `compat.requiresReasoningContentOnAssistantMessages`
> 这行删掉再试（快路径回复没有思考内容，某些上游对空串比较敏感）。

## 分流规则（model = `quiz-auto` 时）

| 最后一条 user 消息 | 行为（无工具声明 / 卡片模式） |
|---|---|
| `A` / `B` / `C` / `D`（大小写、两侧空白都行；手打裸字母）或 `> <题号>\n<字母>`（点选项发的带题号作答；#359） | 快路径判卷：首行 `题号：<qid> · 你的选择：<字母>` → 正确答案 + 解析 + 出处 + **自动附下一题**（卡片模式：下一题作为卡片 tool_call 发出）；首次答错只给 `题号：…` + 提示 + 同题（不推进、不写 history）；带题号且 ≠ 当前 `issued_qid` ⇒ 不判分、不推进、不写 history，回「你点的是 <旧>，但当前已经换到 <新> 了；这条没有记分。」+ 当前题（`x-quiz-stale:1`） |
| `开始做题` / `练几题` / `出题` / `下一题` / `继续` / `再来一题` / `next` | 快路径出题（新对话新建 state；已有对话推进一题；卡片模式发卡片）；**#357**：`继续做题` 待答题优先→在飞证明→下一题；`下一题` 在飞无待答时 `--no-proof` 出选择题并保留在飞证明；`换一题` 跳过待答题且保留证明；`退出证明/先做选择题` 同 `下一题` 选择题轨；`换题` 按 `last_card` 决定 proof-swap 或 force-next-choice |
| `> <题号>` + 换行 + `转证明`（/`转证明题`/`转证明一下`/`转成证明`/`转成证明题` 等短口令；#361；题卡【转证明】按钮发 `> <题号> · 转证明题` 同义） | 快路径 `proof-switch`（`fromQid` = 消息里的题号，不取 `issued_qid`）→ 现场脚本 `proof-from-choice`（不查证明题库、不 fallback）：按 `source` 单元行/同块定理派生（`I.11.symdiff-4`→`symmDiff_univ`）+ 题干/答案 token 对照校验，卡前 3 行说明原题+正确选项+现场转出的定理/形式陈述；派生题 id `from-choice/<qid>/<定理名>` 挂 `state.derived_proofs`，`issued_qid`/`issued_code` 不动；派生不出（`no-proof`）⇒ 纯文本说明原因、不发卡、不改状态。自动穿插也不跨章落最简单池：同章候选 → 最近/当前题现场派生 → 跳过穿插；显式「证明题」/换题保持候选池→派生→最简池兜底。证明卡输入框疑问句/元问题 ⇒ 只读说明（原题 qid+题干+正确选项+当前定理，不写盘/0 翻译/不 proof-try） |
| `代码题` / `来道代码题` / `写代码` | 快路径发代码练习卡（`engine.py code-next`；不调模型） |
| `跳过这道代码题` | 快路径 `engine.py skip-code`（记 skipped，清 issued_code） |
| 已发代码题 + 带围栏代码 | 快路径 `scripts/soko grade` 真内核判卷（通过 `mark-code`；失败显示诊断可重试） |
| `不懂` / `讲讲` / `解释一下` / `知识卡` / `给点提示`（题卡头 `[给点提示] [转证明]` 动作组里，与转证明同款 pill；不再放选项下）/ `给个提示` / `来点提示` / `给点思路` / `给些提示` / `提示一下` / `提示下` … | 快路径给**知识卡文本**（`engine explain`，不判卷、不换题；卡片模式下再附一张原题卡片；`EXPLAIN_RE` 保留旧词 `我不知道`，长句如 `给点提示这题怎么做` 仍走慢路径） |
| 最后一条是 `role=tool` 且 `id` 前缀 `quiz-` | **旧 ask 卡被点**（legacy；`learn_card` 不产生此类 tool call，答案走上一条 user 消息）：按 `selected` 的 label 判卷 → 反馈文本 + 下一张卡片 |
| 最后一条是 `role=tool` 但 `id` 不是 `quiz-` | 慢路径：原样转发 opencode-go（其它工具的结果） |
| 其它任何文本 | **慢路径**：原样转发 opencode-go |
| `model` 不是 `quiz-auto` | 慢路径（该请求不参与分流） |

- 题卡头「给点提示」按钮（与「转证明」并排的幽灵 pill，`data-action="hint"`）点一下 = 发一条
  `给点提示` 文本（与字母同一 composer 提交路径）→ 走上表 explain 行出知识卡；它不判分、
  不换题；选项下不再有虚线行（旧 `.dslc-opt-skip` / `.dslc-skip-options` 已删）。
  **#357 收窄**：证明在飞（`issued_proof` 且在飞）时，短提示命令 `提示/给点提示/给个提示/来点提示/
  看提示/提示一下/提示下` 由 `lib/proof-intent.mjs` 路由为 `proof-hint`（课程 hints + 折叠 advisor
  一步，0 翻译）；`给点思路/给些提示/不懂/讲讲` 等开放式 explain 仍交模型（`decideFast` 对
  `proofLive && explain` 返回 `null`）；无在飞证明时这些短提示仍出知识卡（裸 `提示` 只在证明在飞时是
  `proof-hint`，否则交模型）。证明卡提示也可走 `> <id> · 提示` tag（见 `proof-track.md` §4/§10.12）。
- **状态感知意图路由（#357 A）**：Host `decideFast` 与 service `classifyFast(model, text, facts)` 共用
  `lib/proof-intent.mjs` 的 `factsOfState(state)` + 封闭短口令白名单 `classifyIntent`。除上表外：
  `回到证明`→`proof-resume`（回 goal 卡；已闭→只读 closed 卡）；`下一步/检查/证完了吗？/为什么错`→
  `proof-consult`（只读，不写盘）；`撤销/撤销一步/回到第 N 步`→ live `proof-rewind` / closed `proof-reopen`；
  `撤销闭合/回到闭合前`→`proof-reopen`；`重来/重做这题`→`proof-rewind(confirm)`（confirm 卡，按钮
  `回到第 0 步`/`撤销闭合`）；`确认/用这个`→有匹配 pending 建议则字面步提交（0 翻译），否则再 consult；
  `换一道证明题`→`proof-swap`；`证明题`→旧 `PROOF_START_RE`。其余自由文本仍交模型。显式动作 tag
  新增 `> <id> · 下一步` / `检查` / `为什么错` / `撤销闭合` / `回到证明`（旧 tag 兼容）。
  `decisions.jsonl` fast 行带顶层 `intent` 与 `proof: quiz_meta`。
- **证明卡动作带 state/stage（#364）**：所有证明卡动作 tag 首行带卡片状态 `@s=<stage>#<hash>`（`> <id> · 提交这一步 @s=4#3b438605`；新动词 `恢复后续`；建议/confirm/stale 回退/反馈前缀同）；`proof-flow` 按卡片基准解析：旧卡（S < C）提交/回退先 `proof-rewind --stage S --keep-future` 再继续、被跳过的 S+1…C 存 `proof_future` 可恢复；旧卡提示/下一步/检查/为什么错 按 S 步只读；未来卡（S > C）不写盘 + 卡上【恢复第 N 步】→ `恢复后续`（`proof-restore-future` 互换分支）；stale（hash 不匹配）不写盘；旧标签无 state 仍按当前 stage + `stateNotice`。**纯文本 intent 短口令（`撤销一步`/`提示`/`回到证明` 等）不带卡片 state，按当前 state 处理**；旧卡请点卡上按钮。`decisions.jsonl` fast 行 `proof` 另带 `cardState/cardStage/stateToken/currentStage/rewoundFrom`、顶层 `cardStage/stateToken/currentStage`；`GET /sokonanoda-proof-current` 匿名只读（只给当前证明 id/阶段/保留分支阶段，无正文）供卡片徽标 `旧卡 · 第 S 步（当前第 C 步）` 轮询。详见 `proof-track.md` §10.14。
- **多 tactic 批量执行 + 跨目标待执行计划（#366）**：翻译器协议 `{steps:[{step,note}],note,plan,evidence}`（旧 `{step,note}` 兼容）；一次提交追加 N 步 = 一个批次（`proof-save --batch-start=N0` → `proof_last_batch`；`撤销一步` 默认回批次起点；`撤销闭合` 默认回 `last_proof_close.batchStart`；`回到第 N 步` 仍精确）；`explicitMultiStepRequest` 只对明示多动作句放宽 `over-answer`。自然语言计划属于后面目标时先过 `crossGoalGuard`（or/and/arrow 形状 + `Or.inr`/`And.intro`/intro 等；字面 tactic 给目标形状解释 `goal-mismatch`）⇒ 作 `proof_pending_plan` 排队（0 翻译、不写盘、note 说明+当前目标建议）；目标轮到（`targetGoalKey` 命中 goals[0]）时同一次提交自动执行计划（`planExecution`）；整批失败保留计划（`ready:true`）、部分失败落前缀后取消计划并把原话放回草稿，手动 `执行计划`/`取消计划`（tag 或纯文本 intent `plan-execute`/`plan-cancel`，仅 current 卡；`withIntentMeta` 保留 flow 的 `reason` 如 `not-ready`）；多步部分失败保留已验证前缀（`partial:true`+诊断+草稿+`proof_last_reject` 在新 stage）；尾部元问题（能改吗/一次能走多步吗…）由 `splitMetaQuestion` 剥离并单独回答（纯问题只读、0 翻译）。日志 `proof-plan-queue/execute/cancel/drop`、`proof-batch/partial/plan/steps/goal-guard/meta`、`proof-batch-undo`。详见 `proof-track.md` §10.15。
- 快路径只认**最后一条** user 消息；状态按 fingerprint 隔离。
- fingerprint = `sha1(system 内容 + "\n" + 第一条 user 内容)`：DSH 每次都会带完整历史，
  所以同一对话始终落到同一个 `state/<fp>.json`；新对话天然隔离。
- 同一 fingerprint 的并发请求**串行处理**（内部锁），不会互相踩状态。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `QUIZ_PROXY_PORT` | `3090` | 监听端口 |
| `QUIZ_PROXY_HOST` | `127.0.0.1` | 监听地址（**不要**改成 0.0.0.0） |
| `QUIZ_PROXY_REPO` | 自动向上查找 | 仓库根（须含 `courses/set-theory/knowledge/engine.py`） |
| `QUIZ_PROXY_STATE_DIR` | `<repo>/.cache/quiz-proxy/state` | 题库状态目录 |
| `QUIZ_PROXY_UPSTREAM` | `https://opencode.ai/zen/go/v1/chat/completions` | 慢路径上游 |
| `QUIZ_PROXY_UPSTREAM_MODEL` | `deepseek-v4.1-flash` | `quiz-auto` 映射到的上游模型名 |
| `QUIZ_PROXY_OPENCODE_SESSION` | `quiz-proxy` | 慢路径默认 `x-opencode-session` 值 |
| `QUIZ_PROXY_CARDS` | `0`（off） | `learn` = learn_card 真卡片；`1` = 旧 ask 点选卡片（legacy）；其它/默认 = 纯文本 |
| `QUIZ_PROXY_MAX_BODY_BYTES` | `8388608`（8MB） | 请求体上限 |
| `QUIZ_PROXY_UPSTREAM_TIMEOUT_MS` | `0` | 慢路径上游超时；**0 = 不限时** |
| `QUIZ_PROXY_ENGINE_TIMEOUT_MS` | `0` | python 引擎子进程超时；**0 = 不限时** |
| `QUIZ_PROXY_PREFLIGHT_TIMEOUT_MS` | `0` | 出题预检子进程超时；**0 = 不限时**（默认） |
| `QUIZ_PROXY_CODE_GRADE_TIMEOUT_MS` | `0` | 代码题 `scripts/soko grade` 超时；**0 = 不限时**（正数超时 fail-open 到 `next()`） |
| `QUIZ_PROXY_CODE_COMPOSE_TIMEOUT_MS` | `0` | 代码题 `compose.py` 超时；**0 = 不限时** |
| `QUIZ_PROXY_CREDENTIALS` | `~/.dsh/.credentials.yaml` | 读 key 的文件（**只读**） |
| `OPENCODE_GO_API_KEY_6` | — | key 优先从环境变量取；没有才解析 credentials 文件 |

## 测试

```bash
cd dsh/plugins/sokonanoda-dsh
node test/run.mjs                 # host 24 + client 22（2026-11-23 当时；现读数见插件 README）
node --test test/host.test.mjs    # 或只跑一半
```

测试覆盖：快路径出题/判卷/自动下一题、「不懂」/「给点提示」知识卡（旧词 `我不知道` 兼容、长句交模型；#357：证明在飞短提示→proof-hint、开放式 explain 交主模型）、状态感知意图路由与 Host/service 对拍（`test/proof-intent.test.mjs`）、无效字母与未知消息走慢路径、
共享学习流与并发串行锁、快路径 SSE、慢路径 JSON/SSE 透传（model 映射 / Authorization /
x-opencode 头）、上游错误映射、坏 JSON / 缺 messages / 请求体超限 / 缺 key / 上游超时、
credentials 解析（断言日志不泄露 key）；**卡片模式**的 learn_card 真卡片（payload 形状、
tool_call_id 回显认领、knowledge/lesson 卡、字母判卷 + 下一张卡、默认 off 回归）；
**#359 题号作答**（`test/answer-qid.test.mjs` + 真服务用例）：带题号命中当前题 → 正常判分/推进、
反馈首行 `题号：<qid> · 你的选择：<字母>`；带题号指向旧题 → 不判分、不推进、不写 history、
回 stale 说明 + 当前题；手打裸字母按当前题判且反馈带题号；首次答错提示带题号；句柄幂等不回归；
**正确性不变量**（I2 句柄 / I3 幂等 / I4 模型不自作题 / I5 兜底不出题）；以及 **C9.4 代码题**：
`代码题` 命令发数据集题卡（带 `sorry` 模板、无 solution）、错误提交显示内核诊断且
`issued_code` 不变、同题重试用数据集 solution 通过并 `mark-code` 记进度、`skip-code`
记 skipped、判卷基础设施失败返回 503（Host 侧按 I5 改为文本恢复，不再交给模型）。

## 排错

| 现象 | 排查 |
|---|---|
| `start.sh` 提示端口占用 | `lsof -nP -iTCP:3090 -sTCP:LISTEN`；或换 `QUIZ_PROXY_PORT` |
| `/health` 通、问做题没反应 | 确认消息文本完全落在「分流规则」里；看 `run/quiz-proxy.log` 的 `fast ...` / `slow ...` 行 |
| 慢路径 401/403 | key 过期或无权限：检查 `~/.dsh/.credentials.yaml` 的 `OPENCODE_GO_API_KEY_6`（不要打印内容） |
| 慢路径 400 `missing x-opencode-session` | 设置 `QUIZ_PROXY_OPENCODE_SESSION`（或给 DSH provider 配置 `headers.x-opencode-session`） |
| 快路径报 `engine_error` | 先手动跑 `python3 courses/set-theory/knowledge/engine.py next --state /tmp/q.json` 看引擎是否正常 |
| 聊天里看不到真卡片（还是文本题目） | 看 `/health` 的 `cardsMode` 是不是 `off`（默认；用 `QUIZ_PROXY_CARDS=learn ./start.sh` 开启）；看日志 `route=` 行里的 `learn=1` —— `learn=0` 说明本次请求 `tools` 里没有 `learn_card`（插件未 applied / 该请求来自无工具子 agent）；`learn=1` 但 `route=slow` 说明消息没被判定为做题 |
| 每张卡后面都多一条慢模型回复 | 正常不该有：看日志是否有 `route=card:echo`；没有说明回显走了慢路径（旧代理 / 没识别 tool_call_id），工具回显必须回空 stop |
| 点卡片后提示工具错误/无反应 | 点选项是客户端发带题号消息（`> <题号>\n<字母>`，普通 composer 提交，不走工具调用）；也可在输入框手打字母。若工具报 schema 错误，检查 payload 形状（`{kind, payload}`）；卡片点不动看 client 半是否加载（刷新页面） |
| 判分提示「这道题已更新，请按屏幕上的题重答」 | 正常防线：屏幕上的题与 engine 当前 issued 题不一致（换题/并发/模型自作题）。按提示重答即可；响应头 `x-quiz-stale:1` |
| 点选项回「你点的是 <旧题>，但当前已经换到 <新题> 了；这条没有记分。」 | 正常防线（#359）：消息里的题号与当前 `issued_qid` 不一致（点了旧卡 / 排队点击晚到 / 换题后）。这条不判分、不推进、不写 history，也不是「这道题已更新」的 #270 自愈；按回复里的当前题卡/当前题重新作答即可；响应头 `x-quiz-stale:1` |
| 日志出现 `guard:model-question` | 慢模型自己出了道题，被代理拦下并改回引擎题（正常防线，不记分） |
| 想重置某个对话 | 删掉 `state/default.json`（共享学习流；fp 见日志里的 `fp=xxxxxxxx`） |

## 已知限制

- 快路径处理**选择题字母 / 带题号作答**、出题口令与证明题卡片动作；简答/解释会被提示「直接写回答」，
  随后由慢路径的 opencode-go 接手（不做本地判分）。证明题见 `proof-track.md`（本目录）。
- 不做工具调用（tools / function calling）转发加工；慢路径为纯透传。
- 状态目录按 fingerprint 累积，长期使用可定期清理 `state/`（不影响 DSH 对话历史）。
- 本服务只做本地中转：无鉴权、无 TLS，**只应监听 127.0.0.1**。
