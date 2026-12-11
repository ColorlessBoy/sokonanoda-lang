## 当前快照（2026-12-11 · M7 收口后的现状读数对齐）

`README.md`、`ROADMAP.md` §10.2、分析课 README 与 ROUTE 把现状统一到 M6 与 M7 均已收口，分析课 208 单元。2026-12-11 全量课程门禁复跑：583 个目标 / 6032 checked / 0 rejected / 0 solutions_open / 0 lib_open；`docs-lint`、`status-lint`、`check-site`（10/10）、`notation-lint` 与数据集 `build.py --check` 均 rc=0。

## 当前快照（2026-12-11 · 修 #270 stale 死循环：引擎 resume 重出题 + 插件 stale 自愈 + backend 传输恢复）

`#270` 两层根因：顺序模式「错题重出」的题已答过 ⇒ 引擎恢复分支清 issued（reason ≠ resume）⇒ 插件判 stale ⇒ 重发 ⇒ 死循环；合并 main 后插件丢 backend 传输 ⇒ 本地状态与 learn 后端分叉。修：引擎对「`next_question` 正是 issued 那道重出题」允许 `resume`；插件恢复 `backendUrl` 传输（`runEngineBackend` / `stateFileOf` / `config.backend`，backend 缺席 = 响亮报错）；stale 守卫清 issued + advance 一次 + 回一次「状态已重置」+ 新题，两次重置之间必须有成功判分，否则响亮失败。状态源决策见 `docs/notes/learn-backend-split.md`（选 A）。

判据（现跑）：`test_sequential.py` 新增 `test_resume_retry_question`（修前红 / 修后绿 + 两条反向）· 插件 `test/run.mjs` host 56 + client 53 绿（新增 stale 自愈回归）· `docs-lint` / `docs-expiry-check` rc=0。无 `.sokonanoda` 改动。

## 当前快照（2026-12-11 · main 清理复核：#269 已知红 / 读数 / 归属）

`#269` 复核：第 1 项由 #279 落地（host 55 + client 53、两条 `/sokonanoda-path-*` 路由不再注册）；第 3 项两处已知红在现行 main 不复现（`courses/exercise-dataset/build.py --check` rc=0 · `courses/set-theory/tools/check.py` rc=0）；第 4 项在 `cfed508a` 干净 checkout 复核 `queue-frozen-proof` / `check-guard-bite --check --all` rc=0；第 6 项 PNG 13 张已跟踪，远程分支清理待 owner。`docs-lint` / `status-lint` rc=0。

