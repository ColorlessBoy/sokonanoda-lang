## 当前快照（2026-12-10 · #267 重放四块）

按 #267 重放：① **闯关 V3**（过关门槛+错题重出）；② **进度卡闯关行**（`buildProgressCardPayload.path`+`dslc-path`）；③ **内容版本快照+预检 `--qid`**（`learn/snapshot.py`、qid 校验/未知 exit 3、插件对账 fail-open）；④ **vibe proof 快路径**（中文证明步→判卷→proof/goal 卡）。本仓库无 `learn/` 后端。

判据：engine/test_sequential/test_path_snapshot、lesson-preflight --selftest、插件 run.mjs、docs-lint/status-lint rc=0；vibe e2e 通过。
## 当前快照（2026-12-10 · 文档读数对齐 M7-B3 上半后的 201 单元）

#274 把 M7-B3 上半（Rolle 定理）的单元201、`lib/RealMVT` 与重建后的数据集合入 main：分析课从 200 / 1166 变为 201 / 1169，课程清单 3 卷 21 章，数据集总计 324 / 2145。README、课程 README/ROUTE、ROADMAP、数据集 README、DSH 文档、技能与站点/`llms.txt` 的读数按 `manifest.json`、`course.json` 与课程门禁的实测回写；中值定理未完成，#187 仍开启。

分析课门禁 rc=0（201 单元 / 566 目标 / 5906 checked、0 rejected / 0 solutions_open / 0 lib_open），`build.py --check`、`notation-lint`、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site` 均 rc=0；无 `.sokonanoda` 改动。

## 当前快照（2026-12-10 · 文档读数对齐 M7-B2 后的 200 单元）

#271 把 M7-B2（极值定理）的单元199–200、`lib/RealEVT` 与重建后的数据集合入 main：分析课从 198 个单元 / 1159 道代码题变为 200 / 1166，数据集总计 323 单元 / 2142 道。README、课程 README/ROUTE、ROADMAP、数据集 README、CONTENT-PLAN、DSH 文档、技能与站点/`llms.txt` 的读数按 `manifest.json`、`course.json` 与课程门禁的实测回写；课程清单现为 3 卷 20 章。

分析课门禁 rc=0（200 单元 / 563 目标 / 5870 checked、0 rejected / 0 solutions_open / 0 lib_open；画布 open 1166 为练习），`build.py --check`、`notation-lint`、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site` 均 rc=0；本轮无 `.sokonanoda` 改动。
