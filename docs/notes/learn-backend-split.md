# learn 后端 · DSH 插件：状态源决策与契约（#270）

> 位置说明：本文件是**决策/契约笔记**（`docs/design/**` 已到该类预算上限，按
> `AGENTS.md`「设计与调研笔记在 `docs/notes/`」落在这里；规格本身仍是唯一出处）。
> 状态：**已定 A（恢复插件 backend 模式）**，2026-12-10，issue #270。

## 0. 为什么有这份文件

2026-12-10 实测（#270）：合并 `main` 后插件丢了 backend 传输 ⇒ 插件回退本地状态
`~/.dsh/state/sokonanoda-dsh/quiz/default.json`，与 learn 后端 store
`~/.soko-learn/store/state.json` 分叉；旧本地状态里 `issued_qid` 的题**已在历史里答过**
⇒ 引擎恢复时把题换掉（`next --advance=false` 的 `reason` 从 `resume` 变成 `sequential`）
⇒ 插件的判分守卫判 stale ⇒ 回「这道题已更新」并重发当前题 ⇒ 再答再 stale ⇒
**无限 stale，阻断学习**。

根因有两层：① 状态源分叉（插件没走 backend）；② 守卫把「引擎换了题」当成「重发一次就好」，
没有出口。本决策把两层都定死。

## 1. 决策（A/B 二选一 · 选 A）

* **A（采用）**：恢复插件 backend 模式 ——「一个后端 · N 前端」是既有设计；唯一游标在
  learn 后端，插件只做前端。插件侧要补的传输只有几十行，回退成本最低。
* **B（不采用）**：正式退役 learn 后端、把 backend store 一次性迁移进插件本地状态。
  它需要迁移脚本 + 删服务 + 双份状态再存活一段时间，且与既有的单后端设计相反。

本文不删/不停任何后端服务，也不迁移任何状态文件。

## 2. 契约（插件侧）

| 项 | 约定 |
|---|---|
| 模式声明 | `config.json` 或 bundle 行 `backendUrl` **非空** ⇒ backend 模式；`backendMode: false \| "off"` 只用于回滚 |
| token | `backendTokenFile`（默认 `$SOKO_LEARN_HOME/token`，默认 `~/.soko-learn/token`，0600） |
| 游标 | `stateFileOf()` → `backendStateFile`（默认 `$SOKO_LEARN_HOME/store/state.json`，**只读**） |
| 写路径 | 只走 `POST {backendUrl}/engine`：`{"args": ["next" \| "answer" \| "state" \| "map" \| …]}`，响应与 `engine.py --json` 同形 |
| 证明题（#299） | `proof-next` / `proof-save` / `mark-proof` / `skip-proof` / `proof-rewind` / `proof-hint` 也走同一 `runEngine` 传输，后端须跑同一版 `engine.py`；缺命令时 proof flow 回可读提示，**绝不**静默退回本地状态（否则又分叉）。 |
| 失败语义 | **backend 模式缺席 = 配置错误**：`backendUrl` 非空但 token 缺失 / 连不上 / `/engine` 报错 ⇒ engine 命令**响亮报错**，**禁止**静默退回本地状态（那会写第二份游标 ⇒ 分叉，正是 #270 现场） |

## 3. 实现位置（main 仓的边界，如实）

* main 仓只有**插件侧传输 + 契约**：`dsh/plugins/sokonanoda-dsh/lib/quiz-proxy.mjs` 的
  `runEngineBackend()` / `stateFileOf()` / `createQuizProxy` 的 `backend` 选项，
  `index.js` 的 `normalizeConfig().backend`、notes/progress 的 state 路径。
* learn 后端的**实现**（`learn/server.py` / `worker.py` / `store.py` / `snapshot.py` /
  `cli.py` / `migrate_dsh.py`）目前在部署分支 `plw/solution`，**尚未进 main**
  （main 历史里从未出现过 `learn/`）⇒ 从 main 直接跑 backend 模式需要先取得那份后端实现。
  本决策只保证 main 的插件传输**不再被 merge 覆盖丢掉**；后端源码回 main 另立工作在办。
* 部署（DSH profile）里插件指向作者 checkout；合并 main 后传输代码即随更新回归。

## 4. 判分不再允许 stale 死循环（守卫）

* **触发**：`currentIssuedQuestion` 拿不到 `resume`（引擎把 issued 换掉：
  `next --advance=false` 的 `reason` 非空且 ≠ `resume`）。
* **处置**：清掉本地对旧 issued 的句柄/待答卡 → `next --advance` 持久化新 issued →
  回**一次**「状态已重置，这是新题」+ 新题；下一次作答必须正常判分。
* **上限**：两次重置之间必须有**一次成功判分**；窗口内没等到判分又 stale ⇒ **响亮失败**
  （「本地做题状态没能自动恢复…重启 dsh web 后再试」），禁止连续两轮以上同一句文案 /
  反复「状态已重置」（连续次数按 stateKey 计，不按 qid —— 引擎每轮换不同 issued 也不放行）。
* **反向（不许把正常路径改成重置）**：句柄对不上但引擎仍 `resume`（用户点了旧卡）⇒
  保持原来的「这道题已更新，请按屏幕上的题重答」；未作答的 issued 照常 `resume`。
* **回归**：`test/host.test.mjs` 的 `stale guard self-heals a diverged issued question
  instead of looping (#270)`（修前红、修后绿）；引擎侧
  `test_sequential.py::test_resume_retry_question`（错题重出可 resume + 两条反向）。

## 5. 判据（现跑）

```bash
node dsh/plugins/sokonanoda-dsh/test/run.mjs          # host 61 + client 62 + proof 7 + preflight 4
python3 courses/set-theory/knowledge/test_sequential.py
python3 courses/set-theory/knowledge/engine.py selftest
python3 scripts/docs-lint.py
```

## 6. 风险与回滚

* backend 不可用 ⇒ 学习停顿（**响亮报错**），不是静默双写；这是有意的取舍。
* 回滚：`backendMode: false`（或清空 `backendUrl`）后重启 `dsh web`，旧 `quiz/*.json`
  保持冻结可用。
* 本决策**不写**任何状态目录（`~/.soko-learn` / `~/.dsh/...`），没有迁移步骤，
  因此也没有「迁移写坏进度」的风险。
* 已知限制：backend 的内容版本对账（`/health` 的 snapshot ⇄ 预检 disk snapshot）不在
  本决策范围，随 #272 的预检 `--qid` / `snapshot` 一起落；本文件只定状态源与 stale 守卫。
