## 当前快照（2026-12-10 · 文档读数对齐 M7-B2 后的 200 单元）

#271 把 M7-B2（极值定理）的单元199–200、`lib/RealEVT` 与重建后的数据集合入 main：分析课从 198 个单元 / 1159 道代码题变为 200 / 1166，数据集总计 323 单元 / 2142 道。README、课程 README/ROUTE、ROADMAP、数据集 README、CONTENT-PLAN、DSH 文档、技能与站点/`llms.txt` 的读数按 `manifest.json`、`course.json` 与课程门禁的实测回写；课程清单现为 3 卷 20 章。

分析课门禁 rc=0（200 单元 / 563 目标 / 5870 checked、0 rejected / 0 solutions_open / 0 lib_open；画布 open 1166 为练习），`build.py --check`、`notation-lint`、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site` 均 rc=0；本轮无 `.sokonanoda` 改动。

## 当前快照（2026-12-10 · CONTENT-PLAN 分析课读数对齐）

`courses/analysis/README.md` 把逐章读数指向 `courses/set-theory/knowledge/CONTENT-PLAN.md` §2.2，但那张表停在 2026-11-26 的规划值：II.6 只记 B2，II.2 记 56 题。本轮按 `coverage.py` 实测改为 II.2 60 题、II.6 88 题 / 22 KP，并补收口实测（282 KP / 1148 题、综合题 242 / 目标 145）与 177 单元的范围注记。

`validate.py`、`coverage.py`、`build.py --check`、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site` 均 rc=0；无 `.sokonanoda` 改动。

## 当前快照（2026-12-10 · 分析课选择题库文档收口）

`courses/analysis/README.md` 的选择题库段停在 II.1 的 34 KP / 143 题，与题库现状不符。`coverage.py` 实测分析课 16 章（II.1–III.9）已有 282 个知识点、1148 道选择题，0 红 / 0 黄，每章综合题达到目标；本段按实测改写，示例判据从只查 II.1 改成全库 `coverage.py --json`。

`validate.py` rc=0（457 KP / 280 lessons / 2311 kps 引用）、`coverage.py` rc=0（全库 457 绿 / 0 黄 / 0 红、358 道综合题；分析课 282 绿 / 1148 题）、`build.py --check` rc=0（4 个文件干净）、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site` 均 rc=0；本轮无 `.sokonanoda` 改动。
