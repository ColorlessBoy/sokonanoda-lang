## 当前快照（2026-12-12 · GitHub 恢复核查 + main 红收口）

GitHub 连通恢复（`git fetch`/`ls-remote`/`push --dry-run`/`gh api` 实测正常）；卡住的远程 401 PR #217（owner 12-09 要求合入）已按授权合入，Issue #215 关闭。合入后 main 两个簿记 job 红：`ux-queue --selftest` ⑥ 在 combined-diff merge（`845260e3`）上假红 ⇒ 改为「非 None」对所有形状 + 「与 HEAD 一致」只对非 combined-diff merge（撤销修复仍红）；attention ratchet 空转 89>80 ⇒ 开第 12→13 轮（0.73→0.71 / 24.4%→23.4%，用户面读数 `editor/vscode/test-extension-host.js ⇒ 82/82`）。三种 HEAD 形状与 board/budgets 全部步骤、docs-lint/status-lint/frozen-headroom/attention 复跑 rc=0。

## 当前快照（2026-12-12 · 教师技能分析课读数对齐）

`scripts/soko course "$PWD/courses/analysis/course.json" --json` 实测 `units=208` / `volumes=3` / `chapters=23` / `failed=0`（855 checked、1201 open）；`skills/sokonanoda-teacher/SKILL.md` 的命令注释从「卷 II/III：171 单元」改为「卷 II–IV：208 单元」。同文件的题库读数（1938 道 / 457 KP；代码题 2177 道 / 331 单元）与 `questions.json`、`knowledge-points.json` 和数据集 `manifest.json` 的实测计数一致，保留。`docs-lint`、`status-lint`、`check-budgets --layer attention` 均 rc=0。

## 当前快照（2026-12-11 · DSH 插件测试读数对齐）

`node dsh/plugins/sokonanoda-dsh/test/run.mjs` 现跑 host 58 + client 62 + vibe 11 + preflight 4，全部通过。插件 README 与 `docs/notes/learn-backend-split.md` §5 的命令注释此前停留在 host 56 + client 53（#272 与 #284 加过测试），已按实测对齐；`docs/quiz-core.md` 的 host 24 + client 22 标注了 2026-11-23，是历史读数，保留。同批复跑 `courses/set-theory/tools/check.py --json`（258 目标 / 2191 checked / 0 rejected / 0 solutions_open / 0 lib_open）、`courses/exercise-dataset/build.py --check`（4 文件 clean）、`docs-lint`、`status-lint`、`check-site`（10/10）、`notation-lint --root courses/analysis` 与 `check-drift.py`，均 rc=0。
