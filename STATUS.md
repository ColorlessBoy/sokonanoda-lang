## 当前快照（2026-12-11 · DSH 插件测试读数对齐）

`node dsh/plugins/sokonanoda-dsh/test/run.mjs` 现跑 host 58 + client 62 + vibe 11 + preflight 4，全部通过。插件 README 与 `docs/notes/learn-backend-split.md` §5 的命令注释此前停留在 host 56 + client 53（#272 与 #284 加过测试），已按实测对齐；`docs/quiz-core.md` 的 host 24 + client 22 标注了 2026-11-23，是历史读数，保留。同批复跑 `courses/set-theory/tools/check.py --json`（258 目标 / 2191 checked / 0 rejected / 0 solutions_open / 0 lib_open）、`courses/exercise-dataset/build.py --check`（4 文件 clean）、`docs-lint`、`status-lint`、`check-site`（10/10）、`notation-lint --root courses/analysis` 与 `check-drift.py`，均 rc=0。

## 当前快照（2026-12-11 · 修 #284 快路径超时兜底不再编题）

`#284`：做题回合（出题/判分/换题/跳过/回看/代码题）快路径超时、失败或空回复时**不再** `next()`（模型会自编同号不同面的题卡 ⇒ 判分错位/换题），改为只读恢复：按 state 的 `issued_qid` 从最近题缓存（缺失查静态题库）重发**同一道引擎题**，不判分/不 advance/不写 history；日志 `event=fallback mode=recover`。只读回合（进度/讲解）仍 fail-open。

判据：插件 host 58 + client 62 + vibe 11 + preflight 4 绿；清空 `QUIZ_TURN_TYPES` 的两条 #284 回归会红（已反向验证）。

## 当前快照（2026-12-11 · M7 收口后的现状读数对齐）

`README.md`、`ROADMAP.md` §10.2、分析课 README 与 ROUTE 把现状统一到 M6 与 M7 均已收口，分析课 208 单元。2026-12-11 全量课程门禁复跑：583 个目标 / 6032 checked / 0 rejected / 0 solutions_open / 0 lib_open；`docs-lint`、`status-lint`、`check-site`（10/10）、`notation-lint` 与数据集 `build.py --check` 均 rc=0。
