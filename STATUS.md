## 当前快照（2026-12-10 · #267 重放四块：闯关 V3 / 版本快照+预检 --qid / vibe proof）

按 #267 在 main 上按功能重放：① **闯关 V3**（过关门槛+错题重出；`snapshot()` 带 levelDone/levelNeed/levelAsked/levelPassed，`map_snapshot` 带 `path`）；② **进度卡闯关行**（`buildProgressCardPayload.path` + client `dslc-path`）；③ **内容版本快照+预检 `--qid`**（`learn/snapshot.py`、已知 qid 精确校验/未知 exit 3、插件对账 fail-open）；④ **vibe proof 快路径**（中文证明步→tactic→真内核判卷→proof/goal 卡）。本仓库无 `learn/` 后端 ⇒ `/health` 与 worker 自愈无落点。

判据：engine/test_sequential/test_path_snapshot selftest · 新 unit test（10+3）· lesson-preflight --selftest（19）+`--all` · 插件 run.mjs 全绿 · docs-lint/status-lint rc=0；真内核 vibe e2e 通过。

## 当前快照（2026-12-10 · 文档读数对齐 M7-B2 后的 200 单元）

#271 把 M7-B2（极值定理）的单元199–200、`lib/RealEVT` 与重建后的数据集合入 main：分析课从 198 个单元 / 1159 道代码题变为 200 / 1166，数据集总计 323 单元 / 2142 道。README、课程 README/ROUTE、ROADMAP、数据集 README、CONTENT-PLAN、DSH 文档、技能与站点/`llms.txt` 的读数按 `manifest.json`、`course.json` 与课程门禁的实测回写；课程清单现为 3 卷 20 章。

分析课门禁 rc=0（200 单元 / 563 目标 / 5870 checked、0 rejected / 0 solutions_open / 0 lib_open；画布 open 1166 为练习），`build.py --check`、`notation-lint`、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site` 均 rc=0；本轮无 `.sokonanoda` 改动。

## 当前快照（2026-12-10 · CONTENT-PLAN 分析课读数对齐）

`courses/analysis/README.md` 把逐章读数指向 `courses/set-theory/knowledge/CONTENT-PLAN.md` §2.2，但那张表停在 2026-11-26 的规划值：II.6 只记 B2，II.2 记 56 题。本轮按 `coverage.py` 实测改为 II.2 60 题、II.6 88 题 / 22 KP，并补收口实测（282 KP / 1148 题、综合题 242 / 目标 145）与 177 单元的范围注记。

`validate.py`、`coverage.py`、`build.py --check`、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site` 均 rc=0；无 `.sokonanoda` 改动。
