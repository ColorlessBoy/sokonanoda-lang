## 当前快照（2026-12-10 · #267 重放四块：闯关 V3 / 版本快照+预检 --qid / vibe proof）

按 #267 在 main 上按功能重放：① **闯关 V3**（过关门槛+错题重出；`snapshot()` 带 levelDone/levelNeed/levelAsked/levelPassed，`map_snapshot` 带 `path`）；② **进度卡闯关行**（`buildProgressCardPayload.path` + client `dslc-path`）；③ **内容版本快照+预检 `--qid`**（`learn/snapshot.py`、已知 qid 精确校验/未知 exit 3、插件对账 fail-open）；④ **vibe proof 快路径**（中文证明步→tactic→真内核判卷→proof/goal 卡）。本仓库无 `learn/` 后端 ⇒ `/health` 与 worker 自愈无落点。

判据：engine/test_sequential/test_path_snapshot selftest · 新 unit test（10+3）· lesson-preflight --selftest（19）+`--all` · 插件 run.mjs 全绿 · docs-lint/status-lint rc=0；真内核 vibe e2e 通过。

## 当前快照（2026-12-10 · CONTENT-PLAN 分析课读数对齐）

`courses/analysis/README.md` 把逐章读数指向 `courses/set-theory/knowledge/CONTENT-PLAN.md` §2.2，但那张表停在 2026-11-26 的规划值：II.6 只记 B2，II.2 记 56 题。本轮按 `coverage.py` 实测改为 II.2 60 题、II.6 88 题 / 22 KP，并补收口实测（282 KP / 1148 题、综合题 242 / 目标 145）与 177 单元的范围注记。

`validate.py`、`coverage.py`、`build.py --check`、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site` 均 rc=0；无 `.sokonanoda` 改动。

## 当前快照（2026-12-10 · 分析课选择题库文档收口）

`courses/analysis/README.md` 的选择题库段停在 II.1 的 34 KP / 143 题，与题库现状不符。`coverage.py` 实测分析课 16 章（II.1–III.9）已有 282 个知识点、1148 道选择题，0 红 / 0 黄，每章综合题达到目标；本段按实测改写，示例判据从只查 II.1 改成全库 `coverage.py --json`。

`validate.py` rc=0（457 KP / 280 lessons / 2311 kps 引用）、`coverage.py` rc=0（全库 457 绿 / 0 黄 / 0 红、358 道综合题；分析课 282 绿 / 1148 题）、`build.py --check` rc=0（4 个文件干净）、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site` 均 rc=0；本轮无 `.sokonanoda` 改动。

