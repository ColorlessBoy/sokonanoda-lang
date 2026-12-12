## 当前快照（2026-12-12 · 教师技能分析课读数对齐）

`scripts/soko course "$PWD/courses/analysis/course.json" --json` 实测 `units=208` / `volumes=3` / `chapters=23` / `failed=0`（855 checked、1201 open）；`skills/sokonanoda-teacher/SKILL.md` 的命令注释从「卷 II/III：171 单元」改为「卷 II–IV：208 单元」。同文件的题库读数（1938 道 / 457 KP；代码题 2177 道 / 331 单元）与 `questions.json`、`knowledge-points.json` 和数据集 `manifest.json` 的实测计数一致，保留。`docs-lint`、`status-lint`、`check-budgets --layer attention` 均 rc=0。

## 当前快照（2026-12-11 · DSH 插件测试读数对齐）

`node dsh/plugins/sokonanoda-dsh/test/run.mjs` 现跑 host 58 + client 62 + vibe 11 + preflight 4，全部通过。插件 README 与 `docs/notes/learn-backend-split.md` §5 的命令注释此前停留在 host 56 + client 53（#272 与 #284 加过测试），已按实测对齐；`docs/quiz-core.md` 的 host 24 + client 22 标注了 2026-11-23，是历史读数，保留。同批复跑 `courses/set-theory/tools/check.py --json`（258 目标 / 2191 checked / 0 rejected / 0 solutions_open / 0 lib_open）、`courses/exercise-dataset/build.py --check`（4 文件 clean）、`docs-lint`、`status-lint`、`check-site`（10/10）、`notation-lint --root courses/analysis` 与 `check-drift.py`，均 rc=0。

## 当前快照（2026-12-11 · 修 #284 快路径超时兜底不再编题）

`#284`：做题回合（出题/判分/换题/跳过/回看/代码题）快路径超时、失败或空回复时**不再** `next()`（模型会自编同号不同面的题卡 ⇒ 判分错位/换题），改为只读恢复：按 state 的 `issued_qid` 从最近题缓存（缺失查静态题库）重发**同一道引擎题**，不判分/不 advance/不写 history；日志 `event=fallback mode=recover`。只读回合（进度/讲解）仍 fail-open。

判据：插件 host 58 + client 62 + vibe 11 + preflight 4 绿；清空 `QUIZ_TURN_TYPES` 的两条 #284 回归会红（已反向验证）。
