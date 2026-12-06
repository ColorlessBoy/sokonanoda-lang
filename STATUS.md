## 当前快照（2026-12-07 · C9.3 II.2 综合题收口）

复核 16 个分析章，只有 II.2 的综合题低于目标（4 / 7）；补 4 道跨 KP choice（L1 1 / L2 2 / L3 1；8 个 `kps` 引用），II.2 综合题 4 → 8，全库 336 → 340。题库 1867 → 1871，443 个 KP 保持 0 红。3 个 lesson 的 `questionTotal` 同步为 18/5/5，新增题干与 why 在 text_lint 里 0 条新警告。

`validate`、`coverage`（443 绿 / 0 红）、`verify_batch`、`text_lint`（0/45，新 0）、`card-lint`、`preflight`（0 blocker）、`engine selftest` / `simulate`、课程门禁 2191/0 与 5670/0、`dataset build --check`、`notation-lint`、`docs-lint`、`status-lint`、`budgets`、`check-site` 的退出码都是 0。

## 当前快照（2026-12-07 · C9.2 B18：I.13 收口 23 题）

卷 I.13 单元㊶㊺ 落 23 道 choice（L1 4 / L2 9 / L3 10；23 个 `kps` 引用），覆盖良基与极小元、良基的保持、良基归纳的边界、单值性与函数图。I.13 14 绿 / 0 红、综合 7/7；全库红 4 → 0，绿 439 → 443。2 张知识卡、5 条术语，2 个 lesson 的 `questionTotal` 同步为 17/6。

`validate`、`coverage`（443 绿 / 0 红）、`card-lint`、`preflight`（0 blocker）、`engine selftest` / `simulate`、课程门禁 2191/0 与 5670/0、`dataset build --check`、`notation-lint`、`docs-lint`、`status-lint`、`budgets`、`check-site` 的退出码都是 0；`text_lint` 0 errors / 45 warnings（新 0）。

## 当前快照（2026-12-07 · C9.2 B17：I.13 首波 40 题）

卷 I.13 五个单元㊱㊲㊳㊴㊵ 落 40 道 choice（L1 12 / L2 17 / L3 11；47 个 `kps` 引用、综合题 7），覆盖复合、逆、恒等、性质的代数形态、偏序、像与原像、等价核与传递闭包。I.13 10 绿 / 4 红（B18 收口）、综合 7/7；全库红 14 → 4，绿 429 → 439。5 卡、5 术语，5 个 lesson 的 `questionTotal` 同步为 11/9/5/11/4。

`validate`、`card-lint`、`preflight --all`、`engine selftest`（55）、`simulate`、课程门禁（2191 / 0 rejected）、`dataset build --check`、`notation-lint`、`docs-lint`、`status-lint`、`budgets`、`check-site` 的退出码都是 0；`text_lint` 0 errors / 45 warnings（新 0）。I.13 余下 4 红归 B18
