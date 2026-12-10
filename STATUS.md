## 当前快照（2026-12-11 · 接手路径 §2 计划索引对齐实测）

`docs/ONBOARDING.md` §2 的四处状态格与实测不符：`plan.py list` 已是 66/66（旧格记 63/66，批次 N 的 T-N13–T-N15 早已勾）、`tactic-docs` 与 `notation-subset` 两份活文件自 2026-10-17 起只剩归档 stub、`v077-kernel-deficiencies` 的 G-56/58/59 在 `docs/gaps/ledger.jsonl` 里均为 `fixed`、`ROUTE.md` §9 的 M7 已随 #186–#188 收口。本轮按脚本、台账与归档 stub 回写这些格子，并把「现在在哪」的版本死格改为指向 `STATUS.md` 与 `Cargo.toml`。

`docs-lint`（design 584936 / 585000 B）、`status-lint`、`docs-expiry-check --check`、`check-budgets --layer attention` 均 rc=0；`style_lint --selftest` 通过。本轮无 `.sokonanoda` 改动。

## 当前快照（2026-12-11 · M7 收口后的 208 单元）

#277 把 M7-C（实数层积分与 Newton–Leibniz）的单元203–208、`lib.RealIntegral` 与 `lib.RealNewtonLeibniz` 合入 main：分析课从 202/1174 变为 208/1201，数据集总计 331/2177；#186–#188 全部关闭。全仓读数按 `manifest.json`、`course.json` 与课程门禁实测回写。

分析课门禁 rc=0（208 单元 / 583 目标 / 6032 checked、0 rejected / 0 solutions_open / 0 lib_open），`build.py --check`、`notation-lint`、`docs-lint`、`status-lint`、`check-budgets`、`check-site` 均 rc=0；无 `.sokonanoda` 改动。

## 当前快照（2026-12-10 · 文档读数对齐 M7-B3 上半后的 201 单元）

#274 把 M7-B3 上半（Rolle 定理）的单元201、`lib/RealMVT` 与重建后的数据集合入 main：分析课从 200 / 1166 变为 201 / 1169，课程清单 3 卷 21 章，数据集总计 324 / 2145。README、课程 README/ROUTE、ROADMAP、数据集 README、DSH 文档、技能与站点/`llms.txt` 的读数按 `manifest.json`、`course.json` 与课程门禁的实测回写；中值定理未完成，#187 仍开启。

分析课门禁 rc=0（201 单元 / 566 目标 / 5906 checked、0 rejected / 0 solutions_open / 0 lib_open），`build.py --check`、`notation-lint`、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site` 均 rc=0；无 `.sokonanoda` 改动。
