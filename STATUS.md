## 当前快照（2026-12-15 · `Or.elim` 参数序对齐 Lean 4（#309））

prelude 的 `Or.elim` 改为 Lean 4 序 `(h : Or a b) (f : a -> c) (g : b -> c)`；`apply Or.elim h` 拆两支（旧式 `apply @Or.elim P Q R` 首目标变 `P ∨ Q`）。脚本迁移 127 个 `.sokonanoda`（186 `@Or.elim` + 186 裸 `Or.elim`，含嵌套与行尾 `soko:notation-ok`）；同步 prelude 镜像、题库/课程文档/证明翻译 prompt 4b、派生数据。判据：front、CLI `apply_or_elim` ×3、课程门禁、数据集/题库、`text_lint`/`notation-lint`/`docs-lint` 全绿。

## 当前快照（2026-12-15 · learn 公开 HTTP 补 proof 动作（#307））

`learn/server.py` 的 `/engine` 白名单放行六个 proof 命令（`proof-next`/`proof-save`/`mark-proof`/`skip-proof`/`proof-rewind`/`proof-hint`，`worker.py` 同步接线）；`/next` 加 `noProof:true`（不恢复也不穿插 proof；engine `--no-proof`）；`/skip` 兼容 `issued_proof`（等价 `mark-proof --skipped` 后推进）。判据：`ProofTrackTest` + learn 全套 unittest 全绿；engine selftest 含 `no-proof-skips-proof-track`。

## 当前快照（2026-12-14 · `apply` 反解显式 binder（#303））

`apply` 的失败边新增「结论是层变量、域是 `Prop`」一档（新模块 `crates/front/src/apply_conclusion.rs`）：裸 `apply Classical.byContradiction` 现在像 Lean 4 一样由目标反解 `p := ∃ (x : α), P x`，子目标 `¬ (∃ (x : α), P x) → False`；逃生门 `SOKO_APPLY_CONCLUSION=0`。判据：front ×1 + CLI `apply_conclusion_layer.rs` ×6 + 台账 `G-apply-conclusion-binder`（修前 red / 修后 clean）。
