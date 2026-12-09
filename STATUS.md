## 当前快照（2026-12-10 · CONTENT-PLAN 分析课读数对齐）

`courses/analysis/README.md` 把逐章读数指向 `courses/set-theory/knowledge/CONTENT-PLAN.md` §2.2，但那张表停在 2026-11-26 的规划值：II.6 只记 B2，II.2 记 56 题。本轮按 `coverage.py` 实测改为 II.2 60 题、II.6 88 题 / 22 KP，并补收口实测（282 KP / 1148 题、综合题 242 / 目标 145）与 177 单元的范围注记。

`validate.py`、`coverage.py`、`build.py --check`、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site` 均 rc=0；无 `.sokonanoda` 改动。

## 当前快照（2026-12-10 · 分析课选择题库文档收口）

`courses/analysis/README.md` 的选择题库段停在 II.1 的 34 KP / 143 题，与题库现状不符。`coverage.py` 实测分析课 16 章（II.1–III.9）已有 282 个知识点、1148 道选择题，0 红 / 0 黄，每章综合题达到目标；本段按实测改写，示例判据从只查 II.1 改成全库 `coverage.py --json`。

`validate.py` rc=0（457 KP / 280 lessons / 2311 kps 引用）、`coverage.py` rc=0（全库 457 绿 / 0 黄 / 0 红、358 道综合题；分析课 282 绿 / 1148 题）、`build.py --check` rc=0（4 个文件干净）、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site` 均 rc=0；本轮无 `.sokonanoda` 改动。

## 当前快照（2026-12-10 · 文档读数对齐题库与数据集）

题库 1938 题 / 457 个知识点（457 绿，9 题排除 ⇒ 1929 可服务），代码题 2135 道 / 321 单元（入门课 11/66、集合论 112/910、实分析 198/1159）。README、DSH 文档、备课与教学技能、数据集 README、站点与 `llms.txt` 的旧读数（2022 道 / 298 单元、893 / 884、286 个、197 单元）已按实测回写；`launch/` 与 v0.100.0 的 CHANGELOG 保持发布时快照。

`build.py --check`、`validate.py`、`coverage.py`、set-theory 门禁（258 目标 / 2191 checked，0 rejected / 0 open）、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site` 均 rc=0；本轮无 `.sokonanoda` 改动。
