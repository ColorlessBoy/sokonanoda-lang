## 当前快照（2026-12-20 · `apply` 嵌套层参数实例化（#347））

`unify_spine` 收结论实参里**嵌套**的层参数（新模块 `spine_layers.rs`：`match_nested_layers` + 迁出的 `conclusion_arg_compatible`；`spine.rs` 1945→1843 行）：`apply hg` 目标从 `s a b` 变 `s (f a') (f b)`，`exact hf a' b h` 判绿；层参数位代入后校验、先看 `same_ignoring_span`，Rel.ext 记法不变。判据：front 1209/0/1 · CLI `apply_nested_layer` 4/4 · 全课程 258/2191/0 判负 · `docs-lint`/`status-lint` ✓；Before/After 见 `reports/2026-12-20-nested-layer-params/`。

## 当前快照（2026-12-19 · 转证明 `--from` 不再被 KP 门禁滤掉（#345））

显式 `--from` 先在完整未做池找档位 ≤2 对手（0 同 source 行 / 1 同单元同 KP 行 / 2 同 KP），按 `(档位, difficulty, complexity, id)` 直接发，不受 `minChoicePerKp` 限制；无对手才回落 ready 候选池/fallback，自动穿插不变。实测 `--from I.11.pointwise-2` ⇒ `pointwiseLe_trans`（`:77`，replaced `monotone_comp`）；`selftest` 加 `proof-switch-counterpart-not-ready`/`-gated`，DSH 全套与 `learn/test_server.py` 35、`docs-lint`/`status-lint` 绿。

## 当前快照（2026-12-19 · 知识卡统一精简与折叠（#343））

`i11-pointwise` 精简为 15 行定义 + 4 段；`client.js` 知识卡默认折叠：`definition.code` >10 行折进 `<details class="dslc-def-details">`，`sections[]` 前 2 段外折进 `<details class="dslc-more-details">`，summary 报行数/段数；≤10 行/≤2 段不折，内容仍在 DOM、键盘可开。判据：client smoke 76、host 84、preflight 4；`validate`/`text_lint`/`card-lint`/`coverage`/`notation-lint`/`docs-lint`/`status-lint` 全绿；见 `reports/2026-12-19-cards-collapse/`。
