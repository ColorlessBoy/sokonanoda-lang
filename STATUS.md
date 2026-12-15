## 当前快照（2026-12-15 · learn 公开 HTTP 补 proof 动作（#307））

`learn/server.py` 的 `/engine` 白名单放行六个 proof 命令（`proof-next`/`proof-save`/`mark-proof`/`skip-proof`/`proof-rewind`/`proof-hint`，`worker.py` 同步接线）；`/next` 加 `noProof:true`（不恢复也不穿插 proof；engine `--no-proof`）；`/skip` 兼容 `issued_proof`（等价 `mark-proof --skipped` 后推进）。判据：`ProofTrackTest` + learn 全套 unittest 全绿；engine selftest 含 `no-proof-skips-proof-track`。
## 当前快照（2026-12-14 · `apply` 反解显式 binder（#303））

`apply` 的失败边新增「结论是层变量、域是 `Prop`」一档（新模块 `crates/front/src/apply_conclusion.rs`）：裸 `apply Classical.byContradiction` 现在像 Lean 4 一样由目标反解 `p := ∃ (x : α), P x`，子目标 `¬ (∃ (x : α), P x) → False`；逃生门 `SOKO_APPLY_CONCLUSION=0`。判据：front ×1 + CLI `apply_conclusion_layer.rs` ×6 + 台账 `G-apply-conclusion-binder`（修前 red / 修后 clean）。
## 当前快照（2026-12-13 · #299 证明题并入引擎 proof 轨道）

证明题去掉 host 第二套状态机：删 `lib/vibe-proof.mjs`、每会话 `vibe/` 状态与插件内置精选题库；状态只进引擎 state（`issued_proof`/`proof_body`/`proof_done`/`proof_stage`/`proof_skipped`），新增 `proof-next [--id]`/`proof-save`/`mark-proof`/`skip-proof`/`proof-rewind`/`proof-hint`；穿插按「已答选择题数 + KP 覆盖」（`params.proof`，默认 3/8）。交互改卡片显式控件（卡片内输入框 + 提交/提示/跳过/换题/回退），聊天自由文字永远给主模型；提交只追加一条 tactic，空 step/候选不变/内核 diagnostics 都不落账。真机 Before/After 见 `reports/2026-12-13-proof-track/`。判据：engine selftest/sequential/path 全过；`test/run.mjs` 61/62/7/4 全绿；docs-lint/status-lint rc=0。
