## 当前快照（2026-12-10 · #267 重放四块）

按 #267 重放：① **闯关 V3**（过关门槛+错题重出）；② **进度卡闯关行**（`buildProgressCardPayload.path`+`dslc-path`）；③ **内容版本快照+预检 `--qid`**（`learn/snapshot.py`、qid 校验/未知 exit 3、插件对账 fail-open）；④ **vibe proof 快路径**（中文证明步→判卷→proof/goal 卡）。本仓库无 `learn/` 后端。

判据：engine/test_sequential/test_path_snapshot、lesson-preflight --selftest、插件 run.mjs、docs-lint/status-lint rc=0；vibe e2e 通过。

## 当前快照（2026-12-11 · 接手路径 §2 计划索引对齐实测）

`docs/ONBOARDING.md` §2 的四处状态格与实测不符：`plan.py list` 已是 66/66（旧格记 63/66，批次 N 的 T-N13–T-N15 早已勾）、`tactic-docs` 与 `notation-subset` 两份活文件自 2026-10-17 起只剩归档 stub、`v077-kernel-deficiencies` 的 G-56/58/59 在 `docs/gaps/ledger.jsonl` 里均为 `fixed`、`ROUTE.md` §9 的 M7 已随 #186–#188 收口。本轮按脚本、台账与归档 stub 回写这些格子，并把「现在在哪」的版本死格改为指向 `STATUS.md` 与 `Cargo.toml`。

`docs-lint`（design 584936 / 585000 B）、`status-lint`、`docs-expiry-check --check`、`check-budgets --layer attention` 均 rc=0；`style_lint --selftest` 通过。本轮无 `.sokonanoda` 改动。

## 当前快照（2026-12-11 · M7 收口后的 208 单元）

#277 把 M7-C（实数层积分与 Newton–Leibniz）的单元203–208、`lib.RealIntegral` 与 `lib.RealNewtonLeibniz` 合入 main：分析课从 202/1174 变为 208/1201，数据集总计 331/2177；#186–#188 全部关闭。全仓读数按 `manifest.json`、`course.json` 与课程门禁实测回写。

分析课门禁 rc=0（208 单元 / 583 目标 / 6032 checked、0 rejected / 0 solutions_open / 0 lib_open），`build.py --check`、`notation-lint`、`docs-lint`、`status-lint`、`check-budgets`、`check-site` 均 rc=0；无 `.sokonanoda` 改动。
