## 当前快照（2026-12-07 · DSH 课堂笔记远程 401 修复（#249））

课堂笔记在隧道 / LAN 页面改用 `/remote` 通道：iframe 指向 `/remote/sokonanoda-notes-view?remote=1`，页内 meta 轮询与图解改文档相对路径；本地环回仍走根绝对路径。新增 host 相对 / 绝对资源与 `?remote=1` 路由断言、client 远程 iframe 断言。

`node dsh/plugins/sokonanoda-dsh/test/run.mjs`（host 53 / client 53，0 failed）、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site`、`style_lint`（新散文抽检）均 rc=0。

## 当前快照（2026-12-07 · C9.2 I.0 收口：入门课单元⑥–⑪ 40 题）

入门课补齐单元⑥–⑪，新增 8 个 KP、40 道 choice（L1 9 / L2 18 / L3 13；53 个 `kps` 引用、12 道综合题），并补 7 张知识卡、6 条术语、6 个 lesson。全库 1898 → 1938 题，KP 449 → 457、绿 457 / 红 0，综合题 346 → 358；I.0 章 14 个 KP 全绿、67 道题、综合题 18 / 目标 7。

`validate`、`coverage`（457 绿 / 0 红）、`text_lint`（0 errors / 45 warnings，新 0）、`card-lint`（0 违例）、`lesson-preflight --all`（0 blocker）、`engine selftest` / `simulate`、`dataset build --check` 与 `check`、`notation-lint`、`docs-lint`、`status-lint`、`budgets`、`check-site` 均 rc=0。

## 当前快照（2026-12-07 · C9.2 I.0：入门课首批 27 题）

入门课第一次进题库，新增 **I.0** 章（单元①–⑤），含 6 个 KP、27 道 choice（L1 10 / L2 12 / L3 5；33 个 `kps` 引用）。全库 1871 → 1898 题，KP 443 → 449、绿 449 / 红 0，综合题 340 → 346。4 张知识卡、4 条术语、5 个 lesson，`chapters["I.0"]` 的标题是「入门课：命题、等式、函数与宇宙（单元①–⑤）」。

`validate`、`coverage`（449 绿 / 0 红）、`text_lint`（0 errors / 45 warnings，新 0）、`card-lint`（0）、`lesson-preflight --all`（0 blocker）、`engine selftest` / `simulate`、课程门禁 2191/0 与 5670/0、`dataset build --check`、`notation-lint`、`docs-lint`、`status-lint`、`budgets`、`check-site` 均 rc=0。
