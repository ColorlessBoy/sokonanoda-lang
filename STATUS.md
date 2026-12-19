## 当前快照（2026-12-19 · 转证明 `--from` 不再被 KP 门禁滤掉（#345））

显式 `--from` 先在完整未做池找档位 ≤2 对手（0 同 source 行 / 1 同单元同 KP 行 / 2 同 KP），按 `(档位, difficulty, complexity, id)` 直接发，不受 `minChoicePerKp` 限制；无对手才回落 ready 候选池/fallback，自动穿插不变。实测 `--from I.11.pointwise-2` ⇒ `pointwiseLe_trans`（`:77`，replaced `monotone_comp`）；`selftest` 加 `proof-switch-counterpart-not-ready`/`-gated`，DSH 全套与 `learn/test_server.py` 35、`docs-lint`/`status-lint` 绿。

## 当前快照（2026-12-19 · 知识卡统一精简与折叠（#343））

`i11-pointwise` 精简为 15 行定义 + 4 段；`client.js` 知识卡默认折叠：`definition.code` >10 行折进 `<details class="dslc-def-details">`，`sections[]` 前 2 段外折进 `<details class="dslc-more-details">`，summary 报行数/段数；≤10 行/≤2 段不折，内容仍在 DOM、键盘可开。判据：client smoke 76、host 84、preflight 4；`validate`/`text_lint`/`card-lint`/`coverage`/`notation-lint`/`docs-lint`/`status-lint` 全绿；见 `reports/2026-12-19-cards-collapse/`。

## 当前快照（2026-12-18 · orderIso_isSup 全称形式与 SVG 图示（#341））

`i11-mono` 的 `definition.code` 补 `orderIso_isSup` 全称形式注释，首节改「全称形式（量词写全）」；新增 `demo`（`kind:"order-iso-sup"`）内联 SVG 图示（原域/像域、`b = sup A ↦ f b = sup`）。`client.js` `knowledgeDemo` 支持该 kind，`validate.py` 接受两种 demo kind。判据：client smoke 75、`validate.py`、`text_lint`（0 errors / 45 warnings）、`card-lint`、`lesson-preflight`（0 blocker / 24 warnings）、`coverage.py`、`explain` 全绿；`docs-lint`/`status-lint` 0。
