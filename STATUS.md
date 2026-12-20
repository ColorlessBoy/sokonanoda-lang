## 当前快照（2026-12-20 · 选择题卡「给点提示」移到「转证明」旁边（#351））

`client.js` 选择题卡头改为动作组 `.dslc-question-actions` = `[给点提示] [转证明]`（同款 `.dslc-to-proof` pill）；「给点提示」仍发 `给点提示` → 知识卡，选项下旧虚线行与相关 CSS 已删；同步文档与技能。判据：`test/run.mjs` host 84 / client 76 / proof 24 / preflight 4 全绿；`docs-lint`/`status-lint` ✓。

## 当前快照（2026-12-20 · `apply` 嵌套层参数实例化（#347））

`unify_spine` 收结论实参里**嵌套**的层参数（新模块 `spine_layers.rs`：`match_nested_layers` + 迁出的 `conclusion_arg_compatible`；`spine.rs` 1945→1843 行）：`apply hg` 目标从 `s a b` 变 `s (f a') (f b)`，`exact hf a' b h` 判绿；层参数位代入后校验、先看 `same_ignoring_span`，Rel.ext 记法不变。判据：front 1209/0/1 · CLI `apply_nested_layer` 4/4 · 全课程 258/2191/0 判负 · `docs-lint`/`status-lint` ✓；Before/After 见 `reports/2026-12-20-nested-layer-params/`。

## 当前快照（2026-12-19 · 转证明 `--from` 不再被 KP 门禁滤掉（#345））

显式 `--from` 先在完整未做池找档位 ≤2 对手（0 同 source 行 / 1 同单元同 KP 行 / 2 同 KP），按 `(档位, difficulty, complexity, id)` 直接发，不受 `minChoicePerKp` 限制；无对手才回落 ready 候选池/fallback，自动穿插不变。实测 `--from I.11.pointwise-2` ⇒ `pointwiseLe_trans`（`:77`，replaced `monotone_comp`）；`selftest` 加 `proof-switch-counterpart-not-ready`/`-gated`，DSH 全套与 `learn/test_server.py` 35、`docs-lint`/`status-lint` 绿。
