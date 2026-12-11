# 内容版本快照：用版本号防常驻进程与磁盘漂移

状态：**部分落地**（2026-12-10 在 main 上按功能重放）。本仓库当前**没有**
`learn/` 后端（`learn/server.py` / `learn/worker.py` 在本仓库历史里从未出现）⇒
本档设计里 **worker 自愈**与 **backend `/health`** 两处随 learn 后端落地；本仓库已落地的是
`learn/snapshot.py`（+判据）、预检 `--qid` 与插件侧对账（无 backend 时 fail-open）。
起因：快路径出题前的内容预检偶发
`⚠️ 内容预检暂不可用（preflight 输出里没有当前题 …）`，实测预检猜 `I.11.distrib-3`、
实际发 `I.1.singleton-1`。

## 病根不是参数，是两份快照

- `learn/server.py` 的 worker 是**常驻进程**：`worker.py` 首次请求时 `import engine`、
  缓存 `data()`（题库），之后不再读磁盘（`worker.py:26-38`）。
- 预检 `scripts/lesson-preflight.py` 每次 `execFile` 新起 python，
  `pending_questions()` 用磁盘代码 + `deepcopy(state)` 猜「下一题」。
- 两边代码/题库版本不同 ⇒ 猜出来的题必然漂：2026-12-09 实测 worker 是 12-07 的
  旧 `learning_path.py`（无锚点跳转）+ 1844 题，磁盘是 1867 题的新版。
- 同形风险还有 UI 侧「预检说没问题、后端发的是旧内容」——**只要有两个读者各持一份
  快照，就还会有第三例**，所以修 `--qid` 之外还要有架构层守卫。

## 设计：一个确定性 id + 三处校验

`learn/snapshot.py` 定义 **内容快照 id**：

```
snapshot.id = sha256( {code: {engine.py, learning_path.py},
                      data: {questions, knowledge-points, params, cards,
                             lessons, code-exercises, lemmas, glossary}} )[:12]
```

- 只由**文件内容**决定（不掺时间/路径）⇒ 同样的内容同一串 id；任何一边改了内容就变。
- 附带 `data.counts.questions/units`，给「1844 vs 1867」这类人读对照。
- `data_stamp()/code_stamp()` 是廉价（mtime+size）变更探测，供每次请求用。

三处消费（第 1/2 处依赖 learn 后端，本仓库仅第 3 处在线；1/2 随后端落地）：

1. **worker 自愈 + 如实报告**（`learn/worker.py`）：每次 dispatch 先
   `ensure_fresh()`——数据文件 stamp 变了就重载题库（`_data=None` → `data()`，
   记 `reloadedAt`）；代码文件 stamp 变了只置 `staleCode=True`（模块无法热重载，
   只能重启）。`ping` 返回 `snapshot/staleCode/reloadedAt`。
2. **backend 暴露 loaded 版本**（`learn/server.py` `/health`，免 token）：
   `snapshot`、`staleCode`、`questions`、`worker{pid,reloadedAt}`。
3. **插件对账 + 可执行警告**（`lib/quiz-proxy.mjs`）：
   `backendHealthOf()` 取 `/health`（60s 缓存）；预检输出新增 `snapshot`（磁盘版）；
   `contentVersionMismatch()` 比对两者，不一致时把 `degraded` 换成一行
   「内容版本不一致：backend X（1844 题）≠ 磁盘 Y（1867 题）；重启 learn backend」——
   同一个 mismatch 只提示一次/进程，不是逐题刷屏。仍是 #151 的 fail-open：不阻塞出题。

## 为什么这样能防住同类问题

- 数据漂移**自愈**：worker 下次请求重载，不需重启。
- 代码漂移**必报**：`/health` 的 snapshot 与磁盘不同 ⇒ 预检降级原因直接点名版本，
  不再伪装成「预检找不到当前题」。
- 预检本身改成 `--qid`（已知题精确校验，`lesson-preflight.py`），不再依赖
  「猜下一题」；猜不出来时诚实 `exit 3`。
- 守卫有判据：`learn/test_snapshot.py`、`test/preflight.test.mjs`
  （`--qid` 模式、未知 qid exit 3、版本不一致出可执行一行）。
