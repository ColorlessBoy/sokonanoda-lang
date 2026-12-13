# dsh-restart —— 标准重启：重启前就绪 + 重启后续跑

一个 **Host-only** 的 DeepSeek Harness（DSH）插件。它把「重启 DSH」变成一条有协议的动作，而不是直接
`kill`：

1. **重启前就绪**：给每个正在跑的会话注入一条 drain 通知（"host 要重启，先收尾，别开长任务"），等这些
   回合到达 turn 边界；超时仍未收尾的会话被记录进**重启清单**（manifest）。
2. **触发重启**：按配置执行重启命令（例如 `scripts/dsh-superagent restart`，脱离旧进程存活），或请求
   启动器 `ctx.appExit(0)`（由外部守护重启）。
3. **重启后续跑**：下一次启动、`appReady` 之后读取清单，对每个被中断的会话 `resolveAgent` 并投递一条
   「继续」输入（稳定消息 id，重试不重复），所以没做完的活会被主动拉起来，不用人再说"继续"。

除此之外它是**通用**的：不依赖 dsh-superagent，任何 DSH profile 都可以装；对由别的 bundle（如
dsh-superagent 的 worker / orchestrator 会话）自己负责续跑的会话，用 `resumeExclude` 排除，避免重复拉起。

## 安装

```bash
cd <这个仓库>                                    # 或任何一个 checkout
dsh plugin --profile <profile> add "$PWD/dsh/plugins/dsh-restart"
dsh --profile <profile> --dump-config | grep -A2 dsh-restart   # 确认层已挂上
```

装完需要**重启一次**让插件生效（这一次还没有插件可用，用原来的重启方式）。之后的每次重启都可以用
`/restart`、loopback API 或 `kill -USR2`。

### superagent（3082）实例的推荐配置

在 `~/.dsh/profiles/superagent/cordis.patch.yml` 里覆写这一行的 `config`：

```yaml
- id: dsh-restart
  config:
    # 由 dsh-superagent 的守护脚本重启（tmux + 健康检查 + launchd 兜底都走这条既有路径）
    restartCommand: 'cd /Users/penglingwei/src/dsh-superagent && scripts/dsh-superagent restart --profile superagent --url http://127.0.0.1:3082'
    # 工单由 dsh-superagent 自己续跑，这里不要再投一次「继续」
    resumeExclude: ['worker-*', 'orchestrator-*']
```

`restartCommand` 会在 drain 结束、manifest 落盘之后以 **detached** 方式启动（stdout/stderr 追加到
`<stateDir>/restart-command.log`），所以它比本进程活得久；它负责停掉旧进程并拉起新进程。

## 使用

### 人类命令（Web UI 聊天框）

| 命令 | 行为 |
|---|---|
| `/restart` | 完整重启：drain → 写清单 → 触发重启命令/退出。返回本次 drain 摘要 |
| `/restart status` | 当前在跑会话、drain 上限、续跑开关与排除项、上次重启/续跑记录、最近错误 |
| `/restart now` | 不等 turn 边界，立即写清单并触发（仍然先注入一次收尾通知） |
| `/restart cancel` | 取消正在进行的 drain，进程继续跑（不会触发重启） |
| `/restart help` | 用法 |

命令结果是一段纯文本，直接显示在聊天里，不产生模型回合、不写会话事件。

### Loopback 管理 API（脚本/自动化用）

只在 `ctx.webServer.host` 是 loopback（`127.0.0.1` / `localhost` / `::1`）且 `http: true` 时注册；每
个请求必须带 `x-dsh-restart: 1` 头（浏览器跨站无法在不触发 preflight 的情况下携带它，本服务不答
preflight）。响应都是 JSON。

```bash
BASE=http://127.0.0.1:3082/dsh-restart/api
H='x-dsh-restart: 1'
curl -s -H "$H" "$BASE/state" | python3 -m json.tool
curl -s -H "$H" -X POST "$BASE/prepare" -d '{"timeoutMs": 20000}'     # 只 drain，不重启（就绪探针）
curl -s -H "$H" -X POST "$BASE/restart" -d '{"timeoutMs": 20000}'     # drain + 触发重启
curl -s -H "$H" -X POST "$BASE/cancel"
```

`/api/prepare` 不写 manifest（因为它不承诺重启），适合"现在能不能安全重启？"的探针；`/api/restart`
写 manifest 并触发。

### 信号（守护脚本用）

`signal: true`（默认）时，`kill -USR2 <dsh pid>` 等价 `/restart`；比解析 HTTP 简单。Windows 上没有
SIGUSR2，该触发自动关闭。

## 配置

| 键 | 默认 | 含义 |
|---|---|---|
| `restartCommand` | `''` | drain 后 detached 执行的 shell 命令；空 = 用 `ctx.appExit(0)` 退出，等外部守护重启 |
| `drainTimeoutMs` | `30000` | 等待运行回合到达 turn 边界的上限；到点仍记录的会话重启后续跑 |
| `resume` | `true` | 下一次启动是否续跑被中断的会话 |
| `resumeExclude` | `['worker-*', 'orchestrator-*']` | 续跑时跳过的会话 id glob（由别人的 bundle 负责续跑的会话） |
| `notifyExclude` | `[]` | drain 时不注入收尾通知的会话 id glob（仍会等待、仍会记录）；例如担心打断受监管 worker |
| `maxResumeAgeMs` | 6h | 超过这个年龄的 manifest 视为「重启其实没发生」的陈旧清单，不续跑 |
| `pollIntervalMs` | `250` | drain 期间轮询 turn 边界的间隔 |
| `http` | `true` | 是否在 loopback Web server 上挂管理 API |
| `httpPath` | `/dsh-restart` | 管理 API 前缀 |
| `signal` | `true` | 是否接受 `SIGUSR2` 触发 |
| `stateDir` | `''` | 状态目录；空 = `$DSH_HOME/state/dsh-restart` |
| `triggerDelayMs` | `300` | 写清单到真正触发之间的延迟，让命令/HTTP 的结果先回到调用方 |

未知键、类型不对、路径不对都会在插件加载时直接报错（fail loud），避免 `drainTimeout` 这类拼写错误静默
失效。

## 状态文件

```
$DSH_HOME/state/dsh-restart/
├── pending-restart.json   # 本次重启写下的清单；下一次启动 consume（改名）后只处理一次
├── last-restart.json      # 已消费的清单，只作诊断
└── restart-command.log    # detached restartCommand 的 stdout/stderr
```

manifest 字段：`version`、`pid`、`bootId`、`at`、`source`、`reason`、`phase`
（`prepared`/`restarting`）、`triggeredAt`、`sessions[]`（在 drain 结束时仍在跑的会话）。

## 边界与已知限制

- **只覆盖「经过本插件」的重启**：没有 manifest 的崩溃/`kill -9` 不会自动续跑（清单里没有"哪些会话正在跑"
  这个事实）。`kill -9` 之后想恢复的会话仍然需要在 UI 里点开并说一句继续。**正常**关停（本插件的
  `appExit` 或 `SIGINT`）会把在跑的回合以 `aborted` 收尾，这不影响续跑：清单已经记下了这些会话，重启后
  照样投递「继续」，因为它们的回合确实被这次重启打断了。
- **`restartCommand` 是推荐形态**：没有它时插件用 `ctx.appExit(0)` 请求优雅退出，由外部守护重启；这对
  Web profile 成立，但像 SDK 这种以 stdin 绑定生命周期的宿主，`appExit` 后还需要外部关闭 stdin 或由守护
  进程重启，否则进程可能留在事件循环里。部署时优先配 `restartCommand`。
- **后台 job / PTY 终端不续跑**：它们是进程内状态，重启即终止（DSH 的 jobs/terminal 契约如此）；插件在
  drain 时只等**回合**，不等长跑 job。需要保留长跑构建就等它结束再 `/restart`，或看 `/restart status`。
- **续跑只投递输入，不越过审批**：被续跑的会话仍受 profile 的权限/审批策略约束；没有审批应答方的 profile
  （如纯 SDK）里，需要审批的动作会被拒绝，这是 DSH 的既有行为。
- **排除项是 glob**：`worker-*` 这类模式匹配整个会话 id；`resumeExclude` 与 `notifyExclude` 是两件事，
  默认只排除续跑，不排除收尾通知——工单 worker 也会收到「host 要重启，先收尾」的上下文。
- **非 loopback 部署没有管理 API**：远程访问场景请用 `/restart` 命令或 SIGUSR2，避免把重启控制暴露给网络。
- **同进程插件热重载不触发续跑**：manifest 里的 `pid` 相同即忽略（HMR 重载不是重启）。

## 测试

```bash
node dsh/plugins/dsh-restart/test/run.mjs
```

纯 Node、无第三方依赖：用 stub ctx / stub agent / 临时状态目录覆盖配置校验、manifest 原子写与单次消费、
drain 的「安静/等待/超时/排除/注入失败/force/取消/并发」决策、两种触发、续跑的「版本/pid/年龄/排除/运行中/
已投递/已收尾/解析失败」分支、loopback API 的鉴权与方法/参数校验、`/restart` 文法，以及 `apply` 的挂载与
卸载（命令、路由、SIGUSR2 监听器都随插件卸载消失）。

## 端到端验证（隔离实例，2026-12-13 实测）

单元测试覆盖决策，但「重启前真的注入了通知 / 重启后真的续跑了」必须在真 DSH 上验。做法是**隔离
DSH_HOME**（`DSH_HOME=/tmp/...`，不碰 `~/.dsh`、不占 3080/3082），用 `--from-default-profile` 造测试
profile，`dsh plugin --profile <name> add <插件目录>` 挂上本插件，再用 stdio JSON-RPC 驱动会话：

- **sdk profile（真实模型回合，13/13 通过）**
  - 安静重启：`SIGUSR2` → 清单（`sessions: []`、`phase: restarting`）→ 退出码 0 → 下一轮启动
    `consume` 清单一次并留下 `last-restart.json`；
  - 忙时重启：让模型发起 `bash sleep 120` 的回合 → `SIGUSR2` → 2s drain 后清单点名该会话、drain
    notice 已进入会话 → 退出 → 下一轮启动投递 `dsh-restart:resume:*` 继续输入（内容含
    `interrupted`/`Continue`）、`restored: 1`、清单只消费一次。
- **web profile（loopback API + 退出路径，全部通过）**
  - 无 `x-dsh-restart: 1` 头 → 403，错误方法 → 405；
  - `POST /dsh-restart/api/prepare` 只 drain 不写清单；`POST /dsh-restart/api/restart` 写清单
    （`trigger: exit`）后进程以优雅路径退出；下一轮启动消费清单、`/api/state` 返回 `lastResume`。

复现要一份可用的模型 provider（sdk 那段）或只跑 web 那段（不需要模型）；两个实例都用临时
`DSH_HOME`，结束后删掉即可。

## 文件

```
dsh/plugins/dsh-restart/
├── package.json          # dsh.bundle.patch；Host-only，无 Client half
├── cordis.patch.yml      # 一行 insert
├── index.js              # apply：挂 resume/命令/HTTP/信号
├── lib/config.mjs        # 配置契约与校验
├── lib/coordinator.mjs   # drain / manifest / 触发 / 续跑状态机
├── lib/manifest.mjs      # 清单的原子写、单次消费
├── lib/messages.mjs      # 冻结消息、drain/续跑文案、稳定消息 id
├── lib/patterns.mjs      # 会话 id glob
├── lib/http.mjs          # loopback 管理 API
└── test/run.mjs          # 纯 Node 回归
```
