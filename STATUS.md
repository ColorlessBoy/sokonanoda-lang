## 当前快照（2026-12-07 · C9.2 I.0 收口：入门课单元⑥–⑪ 40 题）

入门课补齐单元⑥–⑪，新增 8 个 KP、40 道 choice（L1 9 / L2 18 / L3 13；53 个 `kps` 引用、12 道综合题），并补 7 张知识卡、6 条术语、6 个 lesson。全库 1898 → 1938 题，KP 449 → 457、绿 457 / 红 0，综合题 346 → 358；I.0 章 14 个 KP 全绿、67 道题、综合题 18 / 目标 7。

`validate`、`coverage`（457 绿 / 0 红）、`text_lint`（0 errors / 45 warnings，新 0）、`card-lint`（0 违例）、`lesson-preflight --all`（0 blocker）、`engine selftest` / `simulate`、`dataset build --check` 与 `check`、`notation-lint`、`docs-lint`、`status-lint`、`budgets`、`check-site` 均 rc=0。

## 当前快照（2026-12-07 · C9.2 I.0：入门课首批 27 题）

入门课第一次进题库，新增 **I.0** 章（单元①–⑤），含 6 个 KP、27 道 choice（L1 10 / L2 12 / L3 5；33 个 `kps` 引用）。全库 1871 → 1898 题，KP 443 → 449、绿 449 / 红 0，综合题 340 → 346。4 张知识卡、4 条术语、5 个 lesson，`chapters["I.0"]` 的标题是「入门课：命题、等式、函数与宇宙（单元①–⑤）」。

`validate`、`coverage`（449 绿 / 0 红）、`text_lint`（0 errors / 45 warnings，新 0）、`card-lint`（0）、`lesson-preflight --all`（0 blocker）、`engine selftest` / `simulate`、课程门禁 2191/0 与 5670/0、`dataset build --check`、`notation-lint`、`docs-lint`、`status-lint`、`budgets`、`check-site` 均 rc=0。

## 当前快照（2026-12-07 · C9.3 II.2 综合题收口）

复核 16 个分析章，只有 II.2 的综合题低于目标（4 / 7）；补 4 道跨 KP choice（L1 1 / L2 2 / L3 1；8 个 `kps` 引用），II.2 综合题 4 → 8，全库 336 → 340。题库 1867 → 1871，443 个 KP 保持 0 红。3 个 lesson 的 `questionTotal` 同步为 18/5/5，新增题干与 why 在 text_lint 里 0 条新警告。

`validate`、`coverage`（443 绿 / 0 红）、`verify_batch`、`text_lint`（0/45，新 0）、`card-lint`、`preflight`（0 blocker）、`engine selftest` / `simulate`、课程门禁 2191/0 与 5670/0、`dataset build --check`、`notation-lint`、`docs-lint`、`status-lint`、`budgets`、`check-site` 均 rc=0。
