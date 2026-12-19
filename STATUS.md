## 当前快照（2026-12-19 · 知识卡统一精简与折叠（#343））

`i11-pointwise` 精简为 15 行定义 + 4 段；`client.js` 知识卡默认折叠：`definition.code` >10 行折进 `<details class="dslc-def-details">`，`sections[]` 前 2 段外折进 `<details class="dslc-more-details">`，summary 报行数/段数；≤10 行/≤2 段不折，内容仍在 DOM、键盘可开。判据：client smoke 76、host 84、preflight 4；`validate`/`text_lint`/`card-lint`/`coverage`/`notation-lint`/`docs-lint`/`status-lint` 全绿；见 `reports/2026-12-19-cards-collapse/`。

## 当前快照（2026-12-18 · orderIso_isSup 全称形式与 SVG 图示（#341））

`i11-mono` 的 `definition.code` 补 `orderIso_isSup` 全称形式注释，首节改「全称形式（量词写全）」；新增 `demo`（`kind:"order-iso-sup"`）内联 SVG 图示（原域/像域、`b = sup A ↦ f b = sup`）。`client.js` `knowledgeDemo` 支持该 kind，`validate.py` 接受两种 demo kind。判据：client smoke 75、`validate.py`、`text_lint`（0 errors / 45 warnings）、`card-lint`、`lesson-preflight`（0 blocker / 24 warnings）、`coverage.py`、`explain` 全绿；`docs-lint`/`status-lint` 0。

## 当前快照（2026-12-18 · 精简 i11-mono 知识卡（#339））

`i11-mono` 只保留 `Monotone` / `OrderReflecting` 与 `orderIso_isSup`，新增「三条假设各管什么」「为什么单调一条不够」（`(ℚ, ≤)` 阶梯函数反例）「证明路线」「常见误区」。判据：`validate.py`、`coverage.py`、`engine.py selftest`/`simulate`、`notation-lint`、`text_lint`（0 errors / 45 warnings）、`card-lint`、`lesson-preflight --all`（0 blocker / 24 warnings）与 `--qid I.11.mono-3`（0/0）全绿；`explain` 命中 `i11-mono`；`docs-lint`/`status-lint` 0。
