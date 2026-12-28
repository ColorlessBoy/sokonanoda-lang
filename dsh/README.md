# DeepSeek Harness 接入（`dsh/`）

这里是 **DeepSeek Harness (DSH)** 的接入文件。设计、证据与完整差距清单见
`docs/design/deepseek-harness.md`；本文只讲**怎么用**。

## 一分钟接入

```bash
# 1) 环境（版本锁定的 CLI + LSP → 缓存；幂等；零 cargo）
scripts/soko setup
scripts/soko doctor --json     # 期望 "ready": true

# 2) 让 DSH 认识这张画布（LSP：hover / 跳定义 / 找引用）
cd <这个仓库>
SOKO_REPO=$PWD dsh web --patch ./dsh/cordis.patch.yml
```

**做题插件另装**（本地题库卡片 + 代码题真内核判卷；不改上面的 LSP 接线）：

```bash
dsh plugin --profile web add "$PWD/dsh/plugins/sokonanoda-dsh"
dsh web      # 重启后在新会话里 /sokonanoda-fast-think on → 「开始做题」
```

**画册插件另装**（连讲几张图时用 `dsh-images` 围栏；与做题插件互不依赖）：

```bash
dsh plugin --profile web add "$PWD/dsh/plugins/dsh-inline-image"
```

聊天里发 `dsh-images` JSON 即可左右翻页；点页开全屏，双指/滚轮缩放、拖拽、
`Esc` 关闭。用法、7 页样例与回归测试见 `dsh/plugins/dsh-inline-image/README.md`。

**页面更新提示另装**（可选：Host 的插件图 rev 变了就提示刷新；与上面两个插件互不依赖）：

```bash
dsh plugin --profile web add "$PWD/dsh/plugins/dsh-update-notice"
```

页面可见时每 30s 探测 Host 当前 boot graph rev，与页面已应用的 rev 不同就在输入框
上方显示「有新版本，刷新以加载」；跨 release 的 `entries.releaseChange` 同样触发。
自动刷新只在页面可见 + 输入框为空 + 未 dismiss + 60s 冷却外执行（探测失败
fail-open，不刷新）。契约与测试见 `dsh/plugins/dsh-update-notice/README.md`。

**标准重启插件另装**（可选：重启前让在跑的会话收尾、重启后自动续跑被中断的会话；与上面三个插件互不依赖）：

```bash
dsh plugin --profile web add "$PWD/dsh/plugins/dsh-restart"
```

装完重启一次生效；之后在聊天框用 `/restart`（`status` / `now` / `cancel` 子命令），
或对进程发 `kill -USR2 <pid>`，或在 loopback 上调 `/dsh-restart/api/*`。对
dsh-superagent 工单要配 `restartCommand` 并让 `resumeExclude` 继续排除
`worker-*`/`orchestrator-*`（工单由 superagent 自己续跑）。机制、配置表与边界
（崩溃/`kill -9` 不在覆盖范围、后台 job 不续跑）见 `dsh/plugins/dsh-restart/README.md`。

完整安装、开关、数据目录、代码题提交与排障见
`dsh/plugins/sokonanoda-dsh/README.md`（干净机器一条路）。

- **工作区必须是本仓库根**：`lsp` 工具只在会话 workspace 内解析 `file_path`，
  DSH 启动目录默认就是 workspace root，所以"`cd` 进仓库再启动"即可；
  从别处启动时用 `SOKO_REPO=<仓库绝对路径>` 告诉 patch 去哪找 `scripts/soko`。
- patch 里的 `!!js` 路径表达式**必须单行**、且**不能用 `baseUrl`**
  （DSH 的 `baseUrl` 是 `$DSH_HOME/profiles/`，不是 patch 文件目录）——
  这两条都是实测踩出来的，见 `docs/design/deepseek-harness.md` §1.2 D24。

技能与斜杠命令**不需要任何配置**：DSH 自动扫仓库根的 `.agents/skills/`，
技能名就是命令。打开会话后直接输入 `/sokonanoda-teacher` 开始上课；
`/sokonanoda-update` 与 `/sokonanoda-doctor` 是两个人工运维命令（环境过期 /
就绪诊断），模型目录里看不到它们——那是刻意的。

## 你会得到什么 / 不会得到什么

| 能力 | DSH | 说明 |
|---|---|---|
| `/sokonanoda-teacher`、`/sokonanoda-dev`、`/sokonanoda-ci` | ✅ 零配置 | 技能名的斜杠命令；模型目录也能自动发现 |
| `/sokonanoda-update`、`/sokonanoda-doctor` | ✅ 零配置 | **人工**运维命令（`disable-model-invocation`）：刷新缓存 / 只读就绪诊断。DSH 命令名不允许 `/`，所以 opencode 的 `/sokonanoda/update` 在这里写作 `/sokonanoda-update`。`update` 的退出码有语义：`0` = 缓存写成了，**`3` = 缓存没写成**（stderr 给 `download:` 原因，即使有可用回退也照报）——DSH 的沙箱常让 `~/.local/share` 不可写，这时按 `skills/sokonanoda-update/SKILL.md` 的"常见失败"处置 |
| **多页画册 `dsh-images`（翻页 / 放大 / 移动端）** | ✅ 装插件 | `dsh/plugins/dsh-inline-image`：把一组同画布的图渲染成可左右滑动的画册，点页开全屏 lightbox（双指/滚轮缩放、拖拽、`Esc`），首屏只 eager 第一页、相邻页预加载，失败保留路径并可重试。规范见 `sokonanoda-figure` §9，回归测试 `node test/run.mjs` |
| **标准重启 `dsh-restart`（可选）** | ✅ 装插件 | `dsh/plugins/dsh-restart`：`/restart`/loopback API/SIGUSR2 三入口；重启前给在跑会话注入收尾通知并等 turn 边界，写下重启清单；重启后 `appReady` 时续跑被中断的会话（稳定消息 id，重试不重复）。对 superagent 工单用 `resumeExclude` 让 superagent 自己续跑。回归测试 `node test/run.mjs` |
| **页面更新提示 `dsh-update-notice`（可选）** | ✅ 装插件 | `dsh/plugins/dsh-update-notice`：Host 插件图 rev 变了（跨 release / HMR 没接上）就在输入框上方提示「有新版本，刷新以加载」；自动刷新受控（页面可见 + 输入框为空 + 未 dismiss + 60s 冷却外），探测失败 fail-open。回归测试 `node test/run.mjs` |
| **做题卡 + 代码题真内核判卷** | ✅ 装插件 | `dsh/plugins/sokonanoda-dsh`（`dsh plugin --profile web add …`）：本地题库出选择题卡；代码题贴围栏 ⇒ `compose.py` + `scripts/soko grade --json`。开关是按会话的 `/sokonanoda-fast-think on`，默认关闭。**#359**：点选项发 `> <题号>\n<字母>`（用户气泡可见）；服务端按当前 `issued_qid` 校验，旧卡/排队晚到 ⇒ 回「你点的是 <旧>，但当前已经换到 <新> 了；这条没有记分。」不判分、不推进、不写 history；判卷反馈与首次答错提示首行都是 `题号：<qid> · 你的选择：<字母>`；手打裸字母仍按当前题判 |
| **证明题轨道（卡片显式动作 → 真内核判卷，`#299`）** | ✅ 装插件 | `dsh/plugins/sokonanoda-dsh`：聊天说「证明题」出 proof 卡；在**卡片内输入框**写一步（或一条 tactic）后点【提交】，host 侧辅助模型翻成 tactic、**真内核判卷**后回 goal 卡（阶段 / 已接受步骤 / 剩余目标 / 课程提示 / 诊断；`#324` 起过程卡保留题面：出处 / 干净标题 / 定理声明，与 proof 卡同源，旧卡缺字段照旧渲染）。流式输出时卡片骨架→预览→真卡渐进渲染（不再等整条消息流完、不闪源码块）；提示/换题/反馈是卡片按钮，闭合/跳过卡多一个【继续做题】（发纯文本 `继续做题` 走 quiz 快路径回选择题；#355：待答 `issued_qid` 未作答时只恢复该题、不推进、不记 `skipped`、不碰在飞证明）；已落 tactic 显示时规范缩进（旧「撤销一步 / 回到第 N 步」tag 仍兼容，卡面已无按钮）。点击按钮后输入框立即清空（不闪协议原文）、按钮进入 sending 态并提示「已发送，正在等结果…」、卡片输入框 Enter 提交 / Shift+Enter 换行、按钮/输入框/卡片带按压与入场微动效（`prefers-reduced-motion` 关闭）。**所有按钮点一下自动发送**（composer `setDraft` + `submit`）：【提交】发协议 tag `> <id> · 提交这一步 @s=<stage>#<hash>` + 输入框内容（tag 仍是 `提交这一步`，按钮文案 `提交`）；【反馈】点一下直接发送 `反馈证明卡 bug（<id>，阶段 N，@s=N#hash）：` + 最小现场摘要 `[最近输入：…；最后一步：…；结果：<status>；diag：N]` 交主模型（只含元数据；不判分、不推进，有补充再追一句；#364：stage 0 不带「阶段 0」、`最近输入` 上限 200 字）；选择题卡【转证明】与手打 `> 题号`+换行+`转证明`（等短口令）都走现场脚本 `proof-from-choice`（按 `source` 单元行/同块定理派生对应证明题、卡前说明原题+答案+转出的定理；不查题库/不 fallback；派生不出只回文本保留当前题；自动穿插同章候选→现场派生→跳过，不跨章发 I.1）；**#361**：转证明现场脚本化（`proof-from-choice`）：按钮/手打短口令同一 `proof-switch`，按 `source` 单元行/同块定理派生（`I.11.symdiff-4`→`symmDiff_univ`；`I.11.symdiff-sdiff-1`→`sdiff_eq_inter_compl`）并卡前说明原题+正确选项+转出的定理/形式陈述；派生不出 ⇒ `no-proof` 纯文本、不改状态；自动穿插不再跨章落最简单池（同章候选→锚点现场派生→跳过）；证明卡元问题（「题目不是这个吗？…」）只读说明原题/当前定理、不写盘/0 翻译；契约见 `proof-track.md` §8 / §10.13；**#364 证明卡动作带 state/stage**：每张 proof/goal 卡的动作 tag 首行带自己的状态指纹 `@s=<stage>#<hash>`（FNV-1a over `[proofId, stage, tactics]`；`client.js` 与 `lib/proof-state.mjs` 各一份、向量钉死）；**旧卡输入回到那张卡的状态继续**——旧卡（stage S < 当前 C）提交先 `proof-rewind --stage S --keep-future` 再应用（→ S+1 不是 C+1），被跳过的 S+1…C 存 `state.proof_future` 为可恢复后续分支（note 写明 `已回到第 S 步（旧卡）继续；原第 S+1–C 步（共 C−S 步）已保留为可恢复的后续分支（第 C 步）。`；直接闭合/无法保留 ⇒ `已回退（未保留）`），旧卡 `撤销一步`/`回到第 N 步` 按卡片基准、`提示/下一步/检查/为什么错` 按卡片基准只读；**未来卡**（S > C，保留分支）提交/回退不写盘、回当前卡 + 说明 + 【恢复第 N 步】（换题/跳过仍按保留分支记录并跳过当前证明）（`恢复后续 @s=…` → 引擎 `proof-restore-future` 与当前分支互换、可再切回）；**stale**（hash 不匹配：`rewritten`/`future-unsaved`/`closed`/`skipped`/`other-proof`/`none`）不写盘；**旧标签无 state** 仍按当前 stage + `stateNotice` 独立提示行（`未带卡片 state，已按当前第 C 步处理；从旧卡操作请点卡片上的按钮。`）；旧卡/已闭卡不改动别题在飞证明；卡片状态头显示徽标 `旧卡 · 第 S 步（当前第 C 步）`（`data-proof-state-badge` + `data-proof-card-state="old"|"future"`；当前卡不显示），来自匿名只读路由 `GET /sokonanoda-proof-current`（只给 id/阶段/保留分支阶段，**不含正文**；仅真实浏览器 2.5s 轮询）；引擎新增 `proof_future` / `proof-rewind --keep-future` / `proof-restore-future`（`learn/` 后端桥同步）；`decisions.jsonl` fast 行 `proof` 带 `cardState/cardStage/stateToken/currentStage/rewoundFrom`、顶层 `cardStage/stateToken/currentStage`，另落 `proof-card-state` 日志；契约见 `proof-track.md` §10.14，真机证据 `reports/2026-12-28-proof-card-state/`；**#366 多 tactic 批量执行**：多步计划一次追加整批（`steps`/`appendedSteps`/`batchStart`、`撤销一步` 整批退回）；属于后面目标的计划不写盘、存 `proof_pending_plan` 排队（卡上【执行计划】【取消计划】；目标轮到时同一次提交自动执行）；部分失败先落已验证前缀并报失败步/诊断；句尾「能改吗/一次能走多步吗」单独回答；`提示`/`下一步` 保留计划并给当前目标建议；契约见 `proof-track.md` §10.15，真机证据 `reports/2026-12-28-proof-multi-tactic/`。**聊天输入框的自由文字永远给主模型**。状态只有引擎 state 一份（无第二套会话目录），回合内不产生 tool call、不写工作区；**#353**：明确 tactic 字面直通内核（0 次翻译、不换策略）、旧步诊断短路成 `stale` 卡（带「回到第 N 步」恢复按钮，不重试）、传输/服务异常出结构化错误卡（不回落模型）、步骤号+折叠长出路、结论日志带 `proof:{outcome,stage,attempts}`；**#355**：证明在飞时「继续做题」先回待答选择题且不跳题/不丢证明、弯引号 `‘’`→`'` 归一化、裸 `exact` 可读预检诊断（`tactic-missing-arg`）、自然语言翻译闭合卡写明最后一步来源并保留 translator note、最后一条 tactic 行高亮、反馈带现场摘要；**#357 聪明一档**：A 状态感知意图路由（`继续做题/下一题/换一题/退出证明/回到证明/提示/下一步/检查/为什么错/撤销/回到第 N 步/撤销闭合/重来/确认` 按 state 归位；`换题` 跳过当前证明并发下一道）、C 目标导向助教（已验证一步建议 + 提示折叠建议 + 只读 consult + 闭合卡【撤销闭合】/confirm 卡 + 引擎 `last_proof_close`/`proof-reopen`/reject/pending）、B 自然语言步骤可靠性（问句不写盘、完成声明 0 翻译闭合+可撤销、纯评论不猜、拒绝诊断教练、全角/零宽归一化）；契约见插件 docs 子目录的 `proof-track.md` §10.12 与 `proof-smart.md` |
| 模型的 `lsp` 工具 hover `.sokonanoda` | ✅ 需 `--patch` | hover 文本来自内核 pretty printer（真类型/真目标态） |
| 跳定义 / 找引用 / 找实现 | ✅ 需 `--patch` | 比纯文本 grep 精确 |
| **编辑器内诊断（`publishDiagnostics`）** | ❌ | DSH 的 LSP host 明确忽略服务端通知（`packages/lsp/lsp-stdio/src/connection.ts`） |
| **只读源码预览 + 光标 goal 面板** | ✅ 装插件 | 右侧侧栏打开 `.sokonanoda`：绝对行号、Lean 高亮、复制、点「出处」跳到真实行（懒加载页到齐后再定位），`↑/↓`（或点击行）移动光标行，下方面板显示该位置的声明、假设、`step/total` 与目标；数据走 `scripts/soko query state`（CLI），只读、owner-only、路径限制在会话工作区/仓库内 |
| **课堂笔记（右侧栏复习账本）** | ✅ 装插件 | 看过的知识卡、做过的题、卡片图解自动沉淀到右栏「课堂笔记」：题目带 ✓/×，答错的进「易错」；iframe 轮询 `updatedAt` 自动刷新，首次变化自动打开。页内顶部导航（章节 chips / 搜索 / 只看有错题 / 今天更新 / 目录抽屉 / 折叠），正文按章分组，Markdown 导出带目录。账本在 `~/.dsh/state/sokonanoda-dsh/notes/`，四条只读路由 owner-only、图片只服务白名单 PNG。设计见插件 `dsh/plugins/sokonanoda-dsh/class-notes-design.md` |
| **学习进度看板「形式化证明」（右侧栏）** | ✅ 装插件 | `dsh/plugins/sokonanoda-progress`：右侧栏独立 page tab「形式化证明」（guide 入口 order 24，页面副标题「学习进度 · 动态题库」），多邻国风格**只读**看板：原创猫头鹰「芽芽」、今日 XP 圆环、连续学习 / 正确率 / 等级三卡、动态题库卡（总数 + 选择·开放 / 证明 / 代码三分与按章分布，可点跳转）、SVG 闯关路径（已稳 / 在学 / 当前 / 未碰锁 + 点节点看单元详情）、本周 XP 柱状图 + 每日目标线、知识点掌握、最近学习；数字滚动 / 圆环生长 / 彩纸 / Toast、深色模式与 `prefers-reduced-motion`。题库每次读取现算（不写死总数），页面 6 秒轮询；新增题弹「题库更新啦！+N 道新题」+ 彩纸，点「知道啦」POST 确认（题库又变 409 不吞新题）。回归测试 `node test/run.mjs`；数据口径 / 动态题库契约 / 路由 / 配置见插件 README |
| **LSP 自定义请求 `soko/goals`、`soko/stateAt`、`soko/nextHole`、`soko/hints`** | ❌ | 宿主 LSP 仍不消费自定义请求；预览面板不走 LSP，改走 CLI `query state`（见上一行）。其余见设计文档 H5 backlog |
| 判卷（内核判定 + 结构化事件） | ✅ 走 CLI | `scripts/soko grade playground.sokonanoda --json` |

> **判卷永远走 CLI `--json` 或 `query`**，别等 LSP 诊断。这是 DSH 与
> opencode/VS Code 最大的能力差异，`AGENTS.md`、三个技能与设计文档都已写明。

## 内核真相查询（`query` 与 MCP）

判卷有两种粒度，都是**同一个内核**产出的（`front::query` 是唯一真相）：

```bash
# 摘要/单点查询：一个 JSON 对象，agent 一次解析
scripts/soko query check  --file playground.sokonanoda
scripts/soko query state  --file playground.sokonanoda --line 327 --col 4
scripts/soko query holes  --file playground.sokonanoda --direction next --offset 20460
scripts/soko query hints  --file playground.sokonanoda --line 323 --col 3
scripts/soko query reduce --file playground.sokonanoda --expr '1 + 1'

# 全量事件流（既有通道，opencode/CI/脚本在用）
scripts/soko grade playground.sokonanoda --json
```

**两个视图的计数由契约测试钉死一致**（`crates/cli/tests/query.rs`），所以不会
出现"两套真相"。`query` 的契约见 `docs/protocol.md`（信封 `soko.query/1`、
退出码语义、"`ok:false` 不是空结果"的区分）。

要给**模型**用（而不是你自己跑 shell），`dsh/cordis.patch.yml` 里的 MCP 行把它
包成七个工具：

| MCP 工具（DSH 里看到的名字） | 转发到 |
|---|---|
| `mcp__sokonanoda__check` | `query check` |
| `mcp__sokonanoda__state` | `query state`（Lean `goalsAt?` 语义） |
| `mcp__sokonanoda__goals` | `query goals` |
| `mcp__sokonanoda__holes` | `query holes`（稳定 id + 导航 + `redundant` 标记） |
| `mcp__sokonanoda__hints` | `query hints`（`-- soko:hint` 阶梯） |
| `mcp__sokonanoda__reduce` | `query reduce` |
| `mcp__sokonanoda__project` | `query project`（项目闭包：根/清单/模块状态） |

实测（本机 DSH headless）：模型调用 `mcp__sokonanoda__state`
（`playground.sokonanoda:327:4`）拿到 `Exists Person P` —— 目标文本由内核渲染，
模型不需要自己扫源码猜。

**多文件项目（0.57.0）走 MCP 时用 `file:` 而不是 `text:`**：`import Foo` 的解析
需要真实路径（模块根 = 最近 `sokonanoda.toml`，否则该文件所在目录）；`text:` 是
stdin 语义，带 `import` 时会明确报错而不是猜目录。七个工具与 `query` 一样接受
`file`（仓库根相对路径），所以 `mcp__sokonanoda__check {"file":
"courses/quick-start/unit11-project/Exercises.sokonanoda"}` 会编译整个闭包，诊断里带
`file`/`module` 字段指出是谁的错。CLI 侧的对应形式：

```bash
scripts/soko query check --file courses/quick-start/unit11-project/Exercises.sokonanoda
scripts/soko query check --file <入口> --root <模块根>     # 清单之外的显式根
```

**信任边界（要知情）**：MCP server 是 DSH 沙箱之外的**可信可执行代码**
（`@deepseek-ai/dsh-mcp-client` 用 SDK 直接 spawn），所以它默认**关闭**，
需要上面那行 `--patch` 才生效；只想要 LSP 的话删掉 `mcp-sokonanoda` 块即可。
server 本身只是 JSON 转发器（`dsh/mcp/server.js`，零依赖、无 Lean 逻辑），
且 MCP 工具仍走常规工具流水线，guard/hook 可以按 `mcp__sokonanoda__*` 名字拦。

## 常驻安装（可选）

一次性 `--patch` 每次启动都要带。想常驻，把 `dsh/cordis.patch.yml` 里的
`insert:` 列表**整体**复制进：

```
$DSH_HOME/profiles/web/cordis.patch.yml     # 只影响 web profile
$DSH_HOME/cordis.patch.yml                  # 影响所有 profile
```

三个注意点（都是 DSH 的语义，别踩）：

1. **`- id:` 覆写是整块替换** —— 覆写某行的 `config` 不会深合并，而且会丢掉
   其中的 `!!js` 表达式；所以复制 `insert:` 列表，别写覆写行；
2. patch 文件**不能为空或只有注释** —— 会让 DSH 启动失败；要禁用这一层写 `[]`；
3. 自查是否生效：`dsh --profile web --dump-config` 会打印每行由哪个文件提供、
   被哪些 overlay 改过。

## sokonanoda 语言服务插件（`dsh/plugins/sokonanoda-dsh`）

`dsh/plugins/` 下是**仓库自带、需要显式安装**的 DSH 插件。语言服务侧只有一个统一插件
`sokonanoda-dsh`：它把「自动快思考」和「卡片渲染 / Lean 高亮」收在一个包里，
**不再**需要 `learn-card`、`fast-think`、`quiz-keeper` 这类分散插件，也不需要
`local-quiz/quiz-auto` model provider 或独立的 `quiz-proxy` 进程。

```bash
# 在 DSH 会话里安装（需要批准；无 build scripts）
plugin_manager({ action: "install_bundle", target: "<仓库>/dsh/plugins/sokonanoda-dsh" })
cd dsh/plugins/sokonanoda-dsh && node test/run.mjs
```

它做什么：

- **快思考**：在 `llm/stream` waterfall 里拦截 agent-loop 的做题消息（字母 / 带题号作答 / 开始 /
  继续 / 不懂 / 地图…），交给**进程内**的本地课程引擎作答；不换模型、不新增
  provider、不改变普通消息的走向。命中失败、服务没起来（或显式配置了上限而超时）都回落 `next()`。
- **卡片**：快路径回复里的 ```learn-card 围栏被客户端渲染成 question / knowledge /
  lesson / **progress（进展热点）** / **code（代码练习）** 卡片；```lean / ```sokonanoda 渲染成高亮代码。
  题目卡含选择题与问答题（问答题直接打字判分）；「不懂」出知识讲解卡；进展热点卡含连对/正确率/覆盖/章节进度/单元掌握热力与建议关注；快路径卡片不显示徽标（原 `⚡ 快思考` 标记已移除），是否走快路径看会话开关（`/sokonanoda-fast-think on|off|status`）。
  当前题未作答时「下一题 / 继续」重发当前题（「换一题 / 再来一题」才推进）；
  「上一题 / 回看刚才那题」出只读回顾卡（正确答案绿色高亮 + 解析，不计分、不推进）。
- **代码题真内核判卷**：说「代码题」发一道来自 `courses/exercise-dataset` 的代码练习卡
  （题干 + 提示 + 带 `sorry` 的模板）；把目标声明贴回围栏里 → 插件用 `compose.py`
  组装完整 `.sokonanoda` → `scripts/soko grade --json` → 只有目标声明 checked 且无诊断
  才显示「通过」，否则显示首条内核诊断并支持同题重试；通过后 `engine.py mark-code`
  记进度，放弃用 `skip-code`。用户代码不进日志/仓库；判卷失败或工具缺失回落 `next()`（默认不限时）。
- **侧栏做题面板（C9.7）**：代码练习卡的「在侧栏面板中打开」在右栏开一个带编辑器的
  `sokonanoda-exercise` 页面（题目 + 提示 + 编辑器 + 运行）。面板只把 `exerciseId`
  交给 Host，模板/签名由 Host 从仓库题目集取（答案从不下发）；运行仍走上面同一条
  `compose.py` + `scripts/soko grade --json` 判卷桥，只有 `passed:true` 显示通过，
  服务异常显示「不可用」。没有右栏服务时按钮不渲染，聊天提交路径不变；
  面板运行不写课程进度（`mark-code` 留在聊天路径）。
- **显式开关**：快思考**默认关闭**，只在学习会话里执行 `/sokonanoda-fast-think on` 后才接管
  （`/sokonanoda-fast-think off` 关闭，`status` 查看）。开关按 session 持久化在
  `~/.dsh/state/sokonanoda-dsh/sessions.json`，普通会话不会触发。
- **题目卡可点击**：点选项 → 发一条带题号的**普通作答消息** `> <题号>\n<字母>`（#359；与打字同一 composer 提交路径，用户气泡可见题号 + 字母；无 `code` 的老卡/手工卡回退裸字母；手打裸字母仍按当前 `issued_qid` 判）。服务端校验消息题号：≠ 当前 `issued_qid`（点旧卡 / 排队点击晚到）⇒ 不判分、不推进、不写 history，回「你点的是 <旧>，但当前已经换到 <新> 了；这条没有记分。」+ 当前题卡（`x-quiz-stale:1`）；判卷反馈与首次答错提示首行都带 `题号：<qid> · 你的选择：<字母>`（开放题 `题号：<qid>`）；选择题卡头两行（#315/#351）：第一行左=可点题号 chip、右=动作组 `[给点提示] [转证明]`（两枚同款幽灵 pill，同高 22px、同一中心线、两端对齐；无 composer 座位 / 回看卡 / 已点选字母时不出现，空题号时只留「给点提示」），第二行是路径行（顺序模式：`章 · 单元 · 第 x/y 题`，如 `I.1 · ① 集合与隶属 · 第 7/8 题`；#316 起统一一层，不再显示「第 x/y 关 · 本关 … 题 · 单元 …」；11.5px tertiary / tabular-nums）；选项下不再有「给点提示」虚线行，点卡头「给点提示」发送 `给点提示` → 回知识卡（不判分、不换题；旧词 `我不知道` 仍兼容）。知识卡 / 课卡 / 进展卡仍然纯展示；知识卡可带可选内联 SVG 演示块（`knowledgeDemo(t, demo)`，不用 emoji / 外链图；`i11-sup` 的上确界阶梯即第一个例子）。
- **感知/开关**：注册 `sokonanoda_fast_think` 工具（status / explain / progress / log / enable / disable / next / answer），
  模型可查看快路径状态与决策历史、对一段话做 dry-run 分类；分类不明确时用 `next` / `answer`（+ `letter`；`answer` 可选 `qid`：与当前 issued 题不符 ⇒ 返回 `stale:true`、不判分不推进，匹配时 `feedbackText` 首行带 `题号：<qid> · 你的选择：<字母>`）显式驱动引擎出题/判卷（返回卡片 + 题干/选项文本，不外编题卡）；学习者明确要求时可切换当前会话开关。`quizOpen` 状态闸门（引擎 `issued_qid` 非空）让重启/截断对话后的字母与「继续」仍走快路径（#316）。

**题目集与代码题（C9）**：插件不内置题目，只读仓库里的两份派生物——
选择题库 `courses/set-theory/knowledge/data/questions.json`（1938 道 / 1929 可服务，
同时服务卷 I、卷 II 与卷 III）与代码题数据集 `courses/exercise-dataset/data/*.json`
（2177 道 / 331 单元，三门课程门禁判过的练习）。课程源是唯一真相：改题改课程源，
再跑 `build.py --check` / `validate.py`；插件从不写回仓库。代码题提交只取**证明体**
并贴回课程模板的可信签名，判卷结论只有内核的 `decl.checked` / `exercise.open` /
`diagnostic`。数据入口与校验命令见 `courses/exercise-dataset/README.md` 与
`courses/set-theory/knowledge/README.md`。

**运行时数据不在仓库里**（仓库会公开分享）：

```
~/.dsh/state/sokonanoda-dsh/     # SOKO_DSH_DATA 可覆盖
├── config.json                  # 可选；bundle 行 config 覆盖它
├── quiz/                        # 做题进度（旧 quiz-proxy/state/ 迁入）
├── history/decisions.jsonl      # 快/回落决策与 sokonanoda_fast_think 记录（证明：fast/proof 字段 + fallback mode=card）
└── logs/quiz-proxy/             # 进程内 quiz service 日志
```

设计/调研：`dsh/plugins/sokonanoda-dsh/README.md`；插件 `docs/` 目录下的
`research.md` 与 `cards-research.md`。

## 学习进度看板插件（`dsh/plugins/sokonanoda-progress`）

右侧栏的**只读**学习进度页：独立 page tab「形式化证明」（guide 入口 order 24），
Host 半只注册 3 条 owner-only 路由（`GET/HEAD /sokonanoda-progress`、
`GET/HEAD /sokonanoda-progress-view`、`POST /sokonanoda-progress-seen`），
Client 半只负责注册 tab / guide 与 iframe；与 `sokonanoda-dsh` 互不依赖，
可单独启用/禁用，不判卷、不注册模型工具、不改做题状态。

```bash
# 在 DSH 里安装（装完重启一次 dsh web 生效；已在运行的 Host 可用 plugin_manager 即时应用）
dsh plugin --profile superagent add "$PWD/dsh/plugins/sokonanoda-progress"
cd dsh/plugins/sokonanoda-progress && node test/run.mjs   # 17 项契约测试（真 engine.py）

# 或会话里：
plugin_manager({ action: "install_bundle", target: "<仓库>/dsh/plugins/sokonanoda-progress" })
```

动态题库是一等公民：每次读取实时合算 `courses/set-theory/knowledge/data/questions.json`、
`proof-exercises.json` 与代码题库（与证明题去重），并对照已确认基线
`~/.dsh/state/sokonanoda-dsh/progress/seen.json` 报增量；页面每 6 秒轮询，
新增题弹横幅 + 彩纸，点「知道啦」POST 确认（期间题库又变返回 409，不吞新题）。
数据口径、动态题库契约、配置与安装细节见
[`dsh/plugins/sokonanoda-progress/README.md`](plugins/sokonanoda-progress/README.md)。

## 技能入口形态（`.agents/skills/`）

DSH 扫的根只有 `<repo>/.dsh/skills` 与 `<repo>/.agents/skills`（不递归），
所以本仓库在 `.agents/skills/<name>/SKILL.md` 放了**薄入口**：合法 frontmatter +
一句"正文在 `skills/<name>/SKILL.md`，按仓库根解析"。

- 正文唯一源仍是 `skills/<name>/SKILL.md`（opencode / Claude Code 走同一份）；
- 入口与正文的对应关系、frontmatter 键的合法性、`scripts/soko` 的解析链、
  本目录 patch 文件的形状，全部由 `crates/cli/tests/dsh.rs` 守住；
- 三个入口的 `description` 是**模型唯一可见的路由字段**（DSH 的 `whenToUse`
  只进人类 `/` 选单），所以路由词写在 `description` 里。

## 禁用官方 Lean 工具链（硬规则落地）

`REQUIREMENTS.md` §2 第 2 条禁止调用 `lean`/`lake`/`lean4export`/`leanc`/`elan`。
opencode 用 `opencode.json` 的权限规则强制；**DSH 没有命令模式策略**，等价手段是
Claude Code 风格的 `PreToolUse` hook：

仓库已自带 `dsh/hooks/hooks.json` + `dsh/hooks/refuse-lean-toolchain.js`
（命中即退出码 2，理由回给模型）。但 DSH 的 hooks 桥**只读一个进程级
`configPath`，不做项目发现**，所以要用户在 profile 里加一行：

```yaml
# $DSH_HOME/profiles/web/cordis.patch.yml   （或 $DSH_HOME/cordis.patch.yml）
- insert:
    - id: hooks-claude-code
      name: '@deepseek-ai/dsh-hooks-claude-code'
      config:
        configPath: /abs/path/to/sokonanoda-lang/dsh/hooks/hooks.json
        projectDir: /abs/path/to/sokonanoda-lang
```

一行验证（应退出码 2 并给出理由）：

```bash
echo '{"tool_name":"bash","tool_input":{"command":"lake build"}}' | node dsh/hooks/refuse-lean-toolchain.js; echo "EXIT=$?"
```

匹配的是**命令位**的 `lean|lake|leanc|lean4export|elan`（可带 `.exe`），
所以 `grep -rn lean docs/`、`ls lean-toolchain` 这类**不会**被误拦。

**口径（2026-10-15 修 `SUB-toolchain-guard-code-fence-false-positive`，用户亲报）**：
硬规则 2 禁的是**调用**、**引用**必须放行 —— 否则守卫会挡住本仓自己要求的动作
（「卡住 ⇒ 先读 Lean 4 源码，先交 3–6 行『Lean 4 对照』⇒ **落 commit message**」，
2026-10-05 拍板）。旧口径把**反引号**当命令位 ⇒ markdown 围栏（三反引号 + 语言标签）
与行内引用全命中 ✗（实测：`--submit` 被拒两次、最后靠 `sed` 替换词才过 ✗；
最近 2000 笔 commit message 里那笔真·「Lean 4 对照」也被拦 ✗）。新口径两步：

1. **先剥文档块载荷**：围栏块（三个反引号 / 三个波浪号）与 markdown 表格行
   （行首 `|`）—— 它们不是 shell 语法，里面的行首工具链名是「引用」；
2. **命令位 = shell 的语句起点**：串首 / 换行 / `;` `|` `&` / `$(` / `<(` / `>(` /
   保留字后的子壳 / 分组 `(` `{`（**分组符自己也得在命令位上** —— shell 里
   `foo (x)` 是语法错误）。**反引号不算命令位**（markdown 里它是引用语法），
   现代写法 `$( … )` 照旧拦 ✓（`cd x && lake …` 也照旧拦 ✓）。

边界由自检钉住（**改口径必须同时改它**；跑的是真程序 + 真协议，不是把正则抄一遍）：

```bash
node dsh/hooks/refuse-lean-toolchain.test.js    # 52 条用例 ⇒ rc=0
```

**残余误报**（已知、有意留着，逐条理由写在自检里）：`)` 后的散文（修它会丢掉
`f() { … }` / `case a) …` 两个真形状）· 缩进代码块（缩进在 shell 里不改变命令位）·
**行内**表格行（与真管道 `a | b` 无法区分）· 围栏开头**不在行首**（紧跟引号 ⇒ 按
markdown 规则它不是围栏；把围栏写到行首即可）。**已知缺口**（旧口径也有）：
绝对路径、`env`、`bash -c` 这类间接调用 —— 本守卫是**绊线**，不是沙箱。

没开这个 hook 时，这条硬规则在 DSH 里退回为文档纪律（`AGENTS.md` 硬规则速记）。

## 换 harness 时怎么办

| 你用什么 | 环境 | 技能 | 诊断反馈 |
|---|---|---|---|
| DeepSeek Harness | `scripts/soko` | 自动（`.agents/skills/`）+ `/sokonanoda-*` | 仅 hover/跳转；判卷走 CLI |
| opencode | 启动插件自动 provision + PATH；或 `scripts/soko` | 自动（`opencode.json` 的 `skills.paths`）+ `/sokonanoda/*` | 完整 LSP 诊断 |
| VS Code | `scripts/soko` 或扩展内置二进制 | 不适用（人用） | 完整 LSP 诊断 + Infoview |
| 其他 / headless | `scripts/soko` | 手动加载 `skills/<name>/SKILL.md` | 判卷走 CLI `--json` |

**题库卡片与代码题判卷只有 DSH 插件通道**；opencode / VS Code 走画布 + `scripts/soko grade`。
`scripts/soko` 是**所有 harness 通用**的那一条命令：它解析版本匹配的二进制
（仓库构建 → 缓存 → VS Code 扩展自带 → 版本锁定下载），缓存过期就拒绝运行。
