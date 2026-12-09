## 当前快照（2026-12-10 · 文档读数对齐题库与数据集）

题库 1938 题 / 457 个知识点（457 绿，9 题排除 ⇒ 1929 可服务），代码题 2135 道 / 321 单元（入门课 11/66、集合论 112/910、实分析 198/1159）。README、DSH 文档、备课与教学技能、数据集 README、站点与 `llms.txt` 的旧读数（2022 道 / 298 单元、893 / 884、286 个、197 单元）已按实测回写；`launch/` 与 v0.100.0 的 CHANGELOG 保持发布时快照。

`build.py --check`、`validate.py`、`coverage.py`、set-theory 门禁（258 目标 / 2191 checked，0 rejected / 0 open）、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site` 均 rc=0；本轮无 `.sokonanoda` 改动。

## 当前快照（2026-12-10 · 分析课单元计数对齐）

M7-B1 的单元198 在 2026-12-02 落库后，`courses/analysis/course.json` 与 `units/` 都是 198 个单元（卷 II 72、卷 III 105、卷 IV 21；19 章），但根 `README.md`、`ROADMAP.md` §10.2、`courses/analysis/ROUTE.md` 与 `docs/CI-FAILURES.md` 仍写 197（卷 IV 20、18 章）。本轮把四处读数改写为 198，不动课程源、题库与生成产物。

计数由 `course.json` 的 `volumes[].chapters[].units[]` 汇总，`units/` 排除 `solutions/` 后同为 198 个入口文件；`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site` 均 rc=0。本轮没有 `.sokonanoda` 改动，`style_lint` 只扫描 `.sokonanoda`，Markdown 不进入它的判据。

## 当前快照（2026-12-09 · gates-course 超时契约对齐）

main run 48204824333 在 `gates-course` 的 75 分钟上限被取消，analysis 门禁已跑 70m47s。analysis 步骤写着 90 分钟，job 上限只有 75，预算到不了。本轮把上限抬到 100，并在 `scripts/ci-yml-lint.py` 加判据 ④：job 的 `timeout-minutes` 不得小于自己的 step 上限，自检用 75/90 负向夹具。

analysis 的 `.sokonanoda` 实测 22 GB（compiled 19 GB），超过 GitHub 缓存 10 GB 上限，不能照搬 set-theory 缓存。`ci-yml-lint` 12/12 与全量 rc=0；`docs-lint`、`status-lint`、`budgets`、`notation-lint` 均 rc=0；analysis 门禁 rc=0（556 目标 / 5670 checked）。
