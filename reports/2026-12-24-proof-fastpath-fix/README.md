# #353 证明卡快路径修复：Before / After 真机证据

用户（2026-12-24 23:16）反馈 `set-theory/I.11/unit32-pointwise/isSup_pointwise` 阶段 19
卡死，并要求把整条证明卡交互记录整理成 issue（#353）。本 PR 的卡片侧修复（P0-2 旧步骤诊断
短路 stale 卡、P1-2 显式 tactic 字面通道、P1-3 步骤号/折叠出路/回到第 N 步、P2 proof-card
客户端上报），加上前端内核修复，最终效果是两条真实 DSH Web 交互：

| | 修复前（`origin/main` `9e3eb442`） | 修复后（本 PR `98de473a`） |
|---|---|---|
| **对照 1（主线：阶段 19 闭合）**：真实 19 步证明体 + 提交 `exact hwc' a` | `这一步内核不认`：诊断只有 `elab-implicit-argument-unsolved · 第 23 行`，626 字的 `出路 ①`（把整段剩余证明塞进 `@And.right`）整段摊在卡上；3 次原样重试（3 次 translator 调用）；证明体停在 19 步 | `证明闭合` · 阶段 20：`exact hwc' a` 走显式 tactic 字面通道（0 次 translator 调用）→ 内核 `decl.checked`；`proof_done` 落下、`issued_proof` 清空；卡上出现 `继续做题 / 换题 / 反馈` |
| **对照 2（stale 体 UI）**：同一 19 步体、第 11 步改为 `apply And.right (hh a) a`（第 23 行） | `这一步内核不认` + `第 23 行`，`出路 ①/②` 摊开，无任何回退入口，仍 3 次重试 | `旧步骤已失效`（stale）卡：诊断 `elab-implicit-argument-unsolved · 第 11 步 · 第 23 行`，正文只留摘要，`出路 ①/②` + 长内核 hint 收进 `<details>`（默认折叠，`查看详情 / 出路`）；主按钮 `回到第 10 步`（`data-rewind=10`）→ 点击发送 `> <id> · 回到第 10 步`，阶段降到 10、证明体截到 10 步；0 次 translator 调用 |

> 说明：`98de473a` 是本 PR 的**实现提交**（4 个代码 commit）；文档/报告（`STATUS.md`、`docs/`、本目录）
> 在实现提交之后单独提交，与仓库既有 Before/After 报告口径一致。

> 对照 2 的 stale 证明体是**为展示 stale 卡而构造的合成夹具**（`apply And.right (hh a) a`，
> 在两个内核版本下都在第 23 行报同一个 `elab-implicit-argument-unsolved`）。真实 19 步体在
> 修复后的内核下已能闭合，就是对照 1；两处都在 `capture.mjs` 顶部常量与 `before/after-verify.json`
> 的 `fixtures` 里写明。

## 场景与方法

- **4 个隔离的 DSH Web 0.3.0-rc.2 实例**（每个场景各自独立的 `DSH_HOME` / `SOKO_DSH_DATA`，
  全部在 `/tmp/pr353cap/` 下；端口 3981–3984；每侧一个本地 mock translator 端口 3991–3994；
  CDP 9385）。与 owner 日常 `~/.dsh` 完全隔离；截图来自真实运行的 DSH Web 整窗（CDP
  `Page.captureScreenshot`），不是 mockup。
- **两侧各自跑自己修订的插件 + 内核**（同机、同 DSH）：
  - **Before** = `origin/main` @ `9e3eb4424d749ad92e26a77df789fd540edba6b7`
    （工作树 `/tmp/pr353-before-wt`，内核由该工作树 `cargo build -p sokonanoda-cli --bin sokonanoda --locked` 构建）；
  - **After** = 本 PR 最终实现提交 `98de473a5217acaab431548f25b6cbf272edf9e0`
    （4 个代码 commit，基于 `9e3eb442`；工作树 = 本 worktree，内核 = 本 worktree 的
    `target/debug/sokonanoda`）。
  - 两侧内核都是 `sokonanoda 0.100.0`；修复前/后内核差异即本 PR 的 front 修复。
- **同一套学习者动作**（每侧 2 个独立实例 = 2 个场景）：
  1. 起服前写入引擎 `quiz/default.json`：`issued_proof=set-theory/I.11/unit32-pointwise/isSup_pointwise`、
     `proof_body` = `quiz-state-excerpt.json` 的 19 步（对照 2 把第 11 步换成
     `apply And.right (hh a) a`）、`proof_stage[proofId]=19`、`issued_qid=I.11.pointwise-4`；
  2. 页面里发 `/sokonanoda-fast-think on`；
  3. 发 `> set-theory/I.11/unit32-pointwise/isSup_pointwise · 提交这一步\nexact hwc' a`
     （`提交这一步` + 换行 + 显式 tactic）；
  4. 读 DOM、状态文件、`decisions.jsonl`、Host 日志、`client-report.log`，并截图。
- **stub translator**：profile 的 `opencode-go-pool` 指向脚本内起的本地 HTTP mock
  （`CAP_MOCK_TOKEN=capture-mock-token`，非真实凭据）；对系统提示含 `翻译器` 的
  `proof-translate` 请求返回 `{"step":"exact hwc' a","note":""}`（与用户写的显式 tactic 相同），
  其余请求（仅会话标题）返回普通文本。**translator 计数只数 `proof-translate` 请求**；
  会话标题请求每侧各 1 次、不计入。
- 两侧都是 **1440×1000、zh-CN、浅色主题**。DOM 读数全部在 1440×1000 视口下采集；由于
  goal 卡（19 步 tactic + 目标 + 诊断 + 动作）比 1000px 高，截图时临时把视口高度加到能放下
  整张卡（1440×1497 / 1497… 各图尺寸见下），截完立刻恢复 1440×1000；侧栏/顶栏与卡片同屏，
  完整显示状态 chip 与动作按钮。

## 对照 1：阶段 19 闭合（真实 19 步体）

| Before（`9e3eb442`）：旧 rejected 卡（`第 23 行`、巨型 `出路` 摊开、输入框回填、3 次重试） | After（`98de473a`）：`证明闭合` 阶段 20、`exact hwc' a` 已落、0 次 translator 调用 |
|---|---|
| ![before comp1 rejected](before-1-rejected.png) | ![after comp1 closed](after-1-closed.png) |

- Before 卡面：`这一步内核不认`（红）· 阶段 19；`已落 tactic` 1–19；诊断
  `elab-implicit-argument-unsolved · 第 23 行`，正文里 `出路 ①` 把**整段剩余证明**
  （`fun (a' : β) => … let hwc' … hwc' a`）塞进 `@And.right (hh a) (c a) (…)`，全部摊开；
  note 写「内核仍不接受这一步（快思考已按诊断自动修 2 次）；证明体保持在上一步。」；
  输入框仍回填 `exact hwc' a` 诱导再试；无回退按钮。
- After 卡面：`证明闭合`（绿）· 阶段 20；`已落 tactic` 1–20（第 20 步 `exact hwc' a`）；
  `没有剩余目标。`；note「证明闭合！点【继续做题】回选择题，或【换题】再来一道证明题。」；
  动作只剩 `继续做题 / 换题 / 反馈`（不再有输入框/提交）。

## 对照 2：stale 体卡（合成夹具，第 11 步 `apply And.right (hh a) a`）

| Before（`9e3eb442`）：rejected 卡，诊断 `第 23 行`，`出路 ①/②` 摊开，无恢复入口 | After（`98de473a`）：stale 卡，`第 11 步 · 第 23 行`，折叠 `出路`，主按钮 `回到第 10 步` |
|---|---|
| ![before comp2 rejected](before-2-rejected.png) | ![after comp2 stale](after-2-stale.png) |

| After（`98de473a`）：点击 `回到第 10 步` 后的新 open 卡（阶段 10，证明体截到 10 步） |
|---|
| ![after comp2 rewound](after-2-rewound.png) |

- After stale 卡面：`旧步骤已失效`（黄）· 阶段 19；诊断行
  `elab-implicit-argument-unsolved · 第 11 步 · 第 23 行`；正文只留第一段（175 字）；
  其下 `▶ 查看详情 / 出路` 是原生 `<details>`（`open=false`，摘要 `查看详情 / 出路`，
  内容 318 字 = `出路 ①`（`@And.right (hh a) a`）+ `出路 ②` + 长内核 hint）；note
  「当前证明体的第 11 步（第 23 行）在当前内核下已失效：…；建议先回到第 10 步再继续。」；
  动作顺序 `回到第 10 步`（主，蓝圈，`data-rewind="10"`）→ `提交`（次要，空输入时禁用）→
  `提示` → `换题` → `反馈`；输入框为空（stale 卡不带 `draft`）。
- 真鼠标点击 `回到第 10 步`：发出 `> <id> · 回到第 10 步`（用户气泡可见）；新卡为
  `还差 1 个目标`（黄）· 阶段 10，`已落 tactic` 1–10，note「已回到第 10 步（截断后重新判卷）。
  从这里接着写。」；`proof_body` 截到 10 步、`proof_stage=10`；translator 调用仍为 0。

## 机器读数

DOM 读数取自每张卡渲染完成后、`before-2` 点击回退前（`results.*.dom`）；完整原始读数见
`before-verify.json` / `after-verify.json`。

| 读数 | 对照 1 Before | 对照 1 After | 对照 2 Before | 对照 2 After |
|---|---|---|---|---|
| 状态 chip（`data-status` / 文案） | `rejected` / `这一步内核不认` | `closed` / `证明闭合` | `rejected` / `这一步内核不认` | `stale` / `旧步骤已失效` |
| 阶段（`.dslc-proof-id`） | `… · 阶段 19` | `… · 阶段 20` | `… · 阶段 19` | `… · 阶段 19` |
| 诊断行 `.dslc-diag-code` | `elab-implicit-argument-unsolved · 第 23 行` | —（0 条） | `elab-implicit-argument-unsolved · 第 23 行` | `elab-implicit-argument-unsolved · 第 11 步 · 第 23 行` |
| `data-diag-code/step/line` | 旧 client：无 data 属性 | — | 旧 client：无 data 属性 | `elab-implicit-argument-unsolved` / `11` / `23`（`data-diag-stale=1`） |
| `.dslc-diag-msg` 文本长度 | 594（`出路 ①/②` 摊在正文里） | — | 278（`出路 ①/②` 摊在正文里） | 175（只留第一段，不含 `出路`） |
| `<details class="dslc-diag-details">` | 无 | 无 | 无 | 有；`open=false`；摘要 `查看详情 / 出路`；`body` 318 字，含 `出路 ①/②` + 内核 hint |
| 回退按钮 | 无（`proof-submit/proof-hint/proof-swap/proof-feedback`） | 无（`proof-continue/proof-swap/proof-feedback`） | 无（同 Before 对照 1） | `proof-rewind-stale`，`data-rewind="10"`，文案 `回到第 10 步`，`dslc-proof-btn-primary`（主） |
| 提交按钮 | `提交`，主按钮，输入框回填 `exact hwc' a` | 无（已闭合：无输入框/提交） | `提交`，主按钮，输入框回填 `exact hwc' a` | `提交`，**次要**按钮，输入框为空（`draft` 不带） |
| `已落 tactic` 行数 / 目标数 | 19 / 1 个目标 | 20 / 0 个目标（`没有剩余目标。`） | 19 / 1 个目标 | 19 / 1 个目标 |
| **translator（`proof-translate`）调用** | **3** | **0** | **3** | **0** |
| Host `proof-try` 日志行数 | 3（`attempt=1/2/3`，同一句 `exact hwc' a`） | 1（`attempt=0 lit=1`） | 3（`attempt=1/2/3`） | 1（`attempt=0 lit=1`） |
| Host `proof-stale` 日志 | 0 | 0 | 0 | 1（`fromStep=11 line=23 code=elab-implicit-argument-unsolved`） |
| `decisions.jsonl` 的 `proof` 字段 | 无（旧 Host 不写结构化 proof） | `{outcome:"closed", stage:20, attempts:0, literal:true}` | 无 | `{outcome:"stale", stage:19, attempts:0, literal:true, staleStep:11}`（随后 `rule:"proof-rewind"`，`text` 为 `… · 回到第 10 步`） |
| `client-report.log` 的 `stage=proof-card` | 0 条（旧 client 不上报） | 1 条：`kind=goal, proof=…, status=closed, cardstage=20, diags=0, stale=0` | 0 条 | 首次 stale 后 1 条：`kind=goal, status=stale, cardstage=19, diags=1, stale=1`；回退后 1 条：`status=open, cardstage=10, diags=0, stale=0` |
| `client-report.log` 的 `stage=proof-rewind` | 0 | 0 | 0 | 1 条（点击回退触发；路由只持久化 `stage`，`from/to` 只随 URL 发出） |
| 回合后引擎 state | `issued_proof=…`、`proof_body` 19 步、`proof_done={}`、`proof_stage=19` | `issued_proof=null`、`proof_body=[]`、`proof_done[id]=true`、`proof_stage=20` | 同 Before 对照 1 | 回合后 `issued_proof=…`、`proof_body` 19 步（第 11 步仍是 `apply And.right (hh a) a`）；**点击回退后** `proof_body` 10 步、`proof_stage=10` |
| 回合耗时（墙钟） | ≈26s（3×内核判卷 + 3×mock 翻译 + hint） | ≈16s（1×内核判卷，无翻译器） | ≈32s | ≈20s（1×内核判卷，无翻译器） |

### 原始日志切片

Before 对照 1（`decisions.jsonl` 无 `proof` 字段；Host 3 次 `proof-try`）：

```json
{"time":"2026-12-24T16:32:35.879Z","event":"fast","mode":"fast","rule":"proof-step","sessionId":"…","ms":25461,"durationMs":25461,"chars":1475,"text":"> set-theory/I.11/unit32-pointwise/isSup_pointwise · 提交这一步\nexact hwc' a"}
```
```
proof-try id=… attempt=1 step="exact hwc' a"
proof-try id=… attempt=2 step="exact hwc' a"
proof-try id=… attempt=3 step="exact hwc' a"
```

After 对照 1（`literal:true`，`attempts:0`，1 次 `proof-try` `lit=1`，无 rejected）：

```json
{"time":"2026-12-24T16:33:01.438Z","event":"fast","mode":"fast","rule":"proof-step","sessionId":"…","ms":15264,"durationMs":15264,"chars":1475,"text":"> set-theory/I.11/unit32-pointwise/isSup_pointwise · 提交这一步\nexact hwc' a","proof":{"outcome":"closed","stage":20,"attempts":0,"literal":true}}
```
```
proof-try id=set-theory/I.11/unit32-pointwise/isSup_pointwise requestId=…#19#1 attempt=0 lit=1 ms=5065 step="exact hwc' a"
```

After 对照 2（stale 短路，无 `proof-repair`/重试；点回退后 `proof-rewind` 行）：

```json
{"time":"2026-12-24T16:34:11.503Z","event":"fast","mode":"fast","rule":"proof-step","sessionId":"…","ms":18470,"durationMs":18470,"chars":1475,"text":"> … · 提交这一步\nexact hwc' a","proof":{"outcome":"stale","stage":19,"attempts":0,"literal":true,"staleStep":11}}
{"time":"2026-12-24T16:34:23.049Z","event":"fast","mode":"fast","rule":"proof-rewind","sessionId":"…","ms":8263,"durationMs":8263,"chars":…,"text":"> set-theory/I.11/unit32-pointwise/isSup_pointwise · 回到第 10 步"}
```
```
proof-try id=… requestId=…#19#1 attempt=0 lit=1 ms=5983 step="exact hwc' a"
proof-stale id=… requestId=…#19#1 fromStep=11 line=23 code=elab-implicit-argument-unsolved
```

`client-report.log`（After）：

```json
{"time":"2026-12-24T16:34:11.542Z","stage":"proof-card","key":"","kind":"goal","ua":"…","proof":"set-theory/I.11/unit32-pointwise/isSup_pointwise","status":"stale","cardstage":"19","diags":"1","stale":"1"}
{"time":"2026-12-24T16:34:14.741Z","stage":"proof-rewind","key":"","kind":"","ua":"…"}
{"time":"2026-12-24T16:34:23.073Z","stage":"proof-card","key":"","kind":"goal","ua":"…","proof":"set-theory/I.11/unit32-pointwise/isSup_pointwise","status":"open","cardstage":"10","diags":"0","stale":"0"}
```

上报 URL 形状（`check`/诊断只带计数与元数据，不含 note/诊断正文/题面）：

```
/sokonanoda-client-report?stage=proof-card&kind=goal&problem=<urlencoded id>&status=stale&cardstage=19&diags=1&stale=1
/sokonanoda-client-report?stage=proof-rewind&from=stale&to=10
```

## 断言（`before-verify.json` / `after-verify.json`）

- `capture.mjs` 逐条断言 51 项，全过、`failures: []`：
  - Before 侧 21 项（含 `compare-1` / `compare-2` 两条跨侧对比断言）；
  - After 侧 30 项（含 `compare-1` / `compare-2`；两条对比断言在两侧 checks 里各出现一次）；
  - 其余 49 条为单侧断言（Before 19 + After 28）。
- 关键断言：对照 1 Before `rejected`+`第 23 行`+`出路` 摊开+无回退+3 次翻译+body 19；
  After `closed`+阶段 20+0 次翻译+1 次 `lit=1`+`proof_done`+`proof:closed`+client-report；
  对照 2 Before `rejected`+无回退+3 次翻译；After `stale`+`第 11 步 · 第 23 行`+
  `details.open=false`+`data-rewind=10`+主按钮+0 次翻译+`proof:stale`+client-report；
  点击回退后阶段 10/body 10/用户气泡 `回到第 10 步`/新 open 卡。
- 客户端层另有 `node dsh/plugins/sokonanoda-dsh/test/client.smoke.cjs` 的 6 个新用例
  （stale 卡文字/折叠/按钮/发送、rewind 0 → `回到最初`+`回到第 0 步`、en 文案、长 hint 折叠、
  普通 open/rejected 无回退、error 卡文字/元数据/重试、P2 client-report 字段与去重/不泄漏正文）。

## 复跑

```bash
# 需要：DSH CLI（0.3.0-rc.2）、Playwright 缓存的 chrome-headless-shell、cargo、
# 以及 origin/main 已被 fetch（Before 工作树默认从 origin/main 建）。
node reports/2026-12-24-proof-fastpath-fix/capture.mjs
```

脚本自包含：默认 `/tmp/pr353-before-wt` 不存在时自动 `git worktree add --detach … origin/main`；
任一侧内核（`<worktree>/target/debug/sokonanoda`）缺失时自动在该工作树里
`cargo build -p sokonanoda-cli --bin sokonanoda --locked`（After 用当前工作树，
Before 用 `origin/main` 工作树）。随后清空/复用 `/tmp/pr353cap`（隔离的 `DSH_HOME`、
`SOKO_DSH_DATA`、mock 日志、服务日志），顺序跑 4 个场景，写出
`before-verify.json` / `after-verify.json` 与全部截图；默认不需要任何手工准备。

环境覆盖：`PR353_BEFORE_WT`（默认 `/tmp/pr353-before-wt`）、`PR353_CAP`（默认 `/tmp/pr353cap`，
必须是仓库外的绝对路径）、`PR353_SCENARIOS`（默认 4 个全跑，例如 `before-2,after-2`）、
`SOKONANODA_BEFORE_BIN` / `SOKONANODA_AFTER_BIN`、`CHROME`、`DSH_BIN`。
跑完 `git status --short` 应只有本目录的新文件；隔离数据全部留在 `/tmp/pr353cap`。

## 边界与说明

- **对照 2 是合成 stale 夹具**：真实 19 步体在修复后内核下闭合（对照 1），所以用「第 11 步
  改成 `apply And.right (hh a) a`」的同一 19 步体展示 stale 卡；两内核对该体都在第 23 行报
  `elab-implicit-argument-unsolved`（`出路 ①` 只内嵌 `@And.right (hh a) a`，故原始诊断 310 字、
  Before 卡面 `innerText` 278 字，而不是对照 1 Before 的 626/594 字）。
- 对照 1 Before 的 `出路 ①` 内嵌 626 字（整段剩余证明）；#353 issue 里按当时构建写「>1k 字」，
  本机 0.100.0 实测 626 字，因此折叠阈值按实际长度（正文 >260 字或 `\n出路` 时折叠）。
- 截图是**整卡可见**的 1440 宽图（临时调高视口高度到卡片高度 + 边距，截完恢复 1440×1000）：
  `before-1-rejected.png` 1440×2175、`after-1-closed.png` 1440×1497、
  `before-2-rejected.png` 1440×1925、`after-2-stale.png` 1440×1920、
  `after-2-rewound.png` 1440×1345。DOM 读数与视口断言均在 1440×1000 下采集。
- stale 卡的长内核 hint（240 字）与 `出路` 一起折叠进 `<details>`（`>120` 字阈值），
  所以诊断正文只剩 2 行；Before 旧卡只渲染诊断 `message`（`出路 ①/②` 全摊开），不渲染
  `hint`，也没有任何折叠。
- `proof-rewind` 的 `from=stale&to=10` 只随 client-report URL 发出；Host 路由按既有 schema
  只持久化 `time/stage/key/kind/ua`（`stage=proof-rewind` 一条），不回写 `from/to`。
- 隔离实例使用本地 mock provider + 占位 token（`CAP_MOCK_TOKEN=capture-mock-token`），
  不调用真实模型；`~/.dsh/.credentials.yaml` 只被复制进 `/tmp/pr353cap/home-*/` 供 DSH
  凭据服务存在性检查，绝不进入仓库、报告或截图。
