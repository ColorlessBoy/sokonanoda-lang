## 当前快照（2026-12-18 · orderIso_isSup 全称形式与 SVG 图示（#341））

`i11-mono` 的 `definition.code` 补 `orderIso_isSup` 全称形式注释，首节改「全称形式（量词写全）」；新增 `demo`（`kind:"order-iso-sup"`）内联 SVG 图示（原域/像域、`b = sup A ↦ f b = sup`）。`client.js` `knowledgeDemo` 支持该 kind，`validate.py` 接受两种 demo kind。判据：client smoke 75、`validate.py`、`text_lint`（0 errors / 45 warnings）、`card-lint`、`lesson-preflight`（0 blocker / 24 warnings）、`coverage.py`、`explain` 全绿；`docs-lint`/`status-lint` 0。

## 当前快照（2026-12-18 · 精简 i11-mono 知识卡（#339））

`i11-mono` 只保留 `Monotone` / `OrderReflecting` 与 `orderIso_isSup`，新增「三条假设各管什么」「为什么单调一条不够」（`(ℚ, ≤)` 阶梯函数反例）「证明路线」「常见误区」。判据：`validate.py`、`coverage.py`、`engine.py selftest`/`simulate`、`notation-lint`、`text_lint`（0 errors / 45 warnings）、`card-lint`、`lesson-preflight --all`（0 blocker / 24 warnings）与 `--qid I.11.mono-3`（0/0）全绿；`explain` 命中 `i11-mono`；`docs-lint`/`status-lint` 0。

## 当前快照（2026-12-18 · I.11.mono-2 题干自包含（#337））

`I.11.mono-2` 题干补上 `f : α → β`、`g : β → γ` 与 `hf`、`hg` 两条单调假设，读者不必猜 `f`、`g`、`s`、`t` 从哪来；答案、选项与 `why` 未改。判据：`validate.py`、`coverage.py`、`engine.py selftest`/`simulate`、记法门禁、`text_lint`（0 errors / 45 warnings）、`card-lint`、`lesson-preflight --all`（0 blocker）全绿；`docs-lint`/`status-lint` 0。
