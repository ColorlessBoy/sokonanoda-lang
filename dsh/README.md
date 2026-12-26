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
| **证明题轨道（卡片显式动作 → 真内核判卷，`#299`）** | ✅ 装插件 | `dsh/plugins/sokonanoda-dsh`：聊天说「证明题」出 proof 卡；在**卡片内输入框**写一步（或一条 tactic）后点【提交】，host 侧辅助模型翻成 tactic、**真内核判卷**后回 goal 卡（阶段 / 已接受步骤 / 剩余目标 / 课程提示 / 诊断；`#324` 起过程卡保留题面：出处 / 干净标题 / 定理声明，与 proof 卡同源，旧卡缺字段照旧渲染）。流式输出时卡片骨架→预览→真卡渐进渲染（不再等整条消息流完、不闪源码块）；提示/换题/反馈是卡片按钮，闭合/跳过卡多一个【继续做题】（发纯文本 `继续做题` 走 quiz 快路径回选择题；#355：待答 `issued_qid` 未作答时只恢复该题、不推进、不记 `skipped`、不碰在飞证明）；已落 tactic 显示时规范缩进（旧「撤销一步 / 回到第 N 步」tag 仍兼容，卡面已无按钮）。点击按钮后输入框立即清空（不闪协议原文）、按钮进入 sending 态并提示「已发送，正在等结果…」、卡片输入框 Enter 提交 / Shift+Enter 换行、按钮/输入框/卡片带按压与入场微动效（`prefers-reduced-motion` 关闭）。**所有按钮点一下自动发送**（composer `setDraft` + `submit`）：【提交】发协议 tag `> <id> · 提交这一步` + 输入框内容（tag 不变，按钮文案 `提交`）；【反馈】点一下直接发送 `反馈证明卡 bug（<id>，阶段 N）：` + 最小现场摘要 `[最近输入：…；最后一步：…；结果：<status>；diag：N]` 交主模型（只含元数据；不判分、不推进，有补充再追一句）；选择题卡【转证明】与手打 `> 题号`+换行+`转证明`（等短口令）都走现场脚本 `proof-from-choice`（按 `source` 单元行/同块定理派生对应证明题、卡前说明原题+答案+转出的定理；不查题库/不 fallback；派生不出只回文本保留当前题；自动穿插同章候选→现场派生→跳过，不跨章发 I.1）；**聊天输入框的自由文字永远给主模型**。状态只有引擎 state 一份（无第二套会话目录），回合内不产生 tool call、不写工作区；**#353**：明确 tactic 字面直通内核（0 次翻译、不换策略）、旧步诊断短路成 `stale` 卡（带「回到第 N 步」恢复按钮，不重试）、传输/服务异常出结构化错误卡（不回落模型）、步骤号+折叠长出路、结论日志带 `proof:{outcome,stage,attempts}`；**#355**：证明在飞时「继续做题」先回待答选择题且不跳题/不丢证明、弯引号 `‘’`→`'` 归一化、裸 `exact` 可读预检诊断（`tactic-missing-arg`）、自然语言翻译闭合卡写明最后一步来源并保留 translator note、最后一条 tactic 行高亮、反馈带现场摘要；**#357 聪明一档**：A 状态感知意图路由（`继续做题/下一题/换一题/退出证明/回到证明/提示/下一步/检查/为什么错/撤销/回到第 N 步/撤销闭合/重来/确认` 按 state 归位；`换题` 跳过当前证明并发下一道）、C 目标导向助教（已验证一步建议 + 提示折叠建议 + 只读 consult + 闭合卡【撤销闭合】/confirm 卡 + 引擎 `last_proof_close`/`proof-reopen`/reject/pending）、B 自然语言步骤可靠性（问句不写盘、完成声明 0 翻译闭合+可撤销、纯评论不猜、拒绝诊断教练、全角/零宽归一化）；契约见插件 docs 子目录的 `proof-track.md` §10.12 与 `proof-smart.md`；**#361**：转证明现场脚本化（`proof-from-choice`）：按钮/手打短口令同一 `proof-switch`，按 `source` 单元行/同块定理派生（`I.11.symdiff-4`→`symmDiff_univ`；`I.11.symdiff-sdiff-1`→`sdiff_eq_inter_compl`）并卡前说明原题+正确选项+转出的定理/形式陈述；派生不出 ⇒ `no-proof` 纯文本、不改状态；自动穿插不再跨章落最简单池（同章候选→锚点现场派生→跳过）；证明卡元问题（「题目不是这个吗？…」）只读说明原题/当前定理、不写盘/0 翻译；契约见 `proof-track.md` §8 / §10.13 |