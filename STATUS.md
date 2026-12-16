## 当前快照（2026-12-15 · 证明卡快路径修复 #310）

翻译器 prompt 改 16 条 tactic 白名单 + Lean-only 黑名单；`precheckStep` 交内核前拦 `h.elim`/`simp`/`rw` 与 `sorry` 占位；预检/内核拒绝带诊断自动重写最多 2 次；翻译降档 `reasoningEffort:'low'`（不支持回退；超时 30s、失败重试一次）；「只做指定这一步 / 分解只输出 `apply Or.elim h`（#309 后 2 个目标）」；课程提示只喂翻译器；新增闭环 `test/e2e-live.mjs`（`open(1)→open(1)→open(2)`）；单元层进 CI `gates-fast`（`changes` 增 `dsh` 组）。判据：`node test/run.mjs` host 62 / client 62 / proof 15 / preflight 4。

## 当前快照（2026-12-14 · 证明卡不剧透 + 图标去 emoji）

证明卡两处修复（用户反馈）：① 卡面不再泄漏提示——`public_proof_exercise` 去掉 `prompt`/`gloss`，标题用 `proof_display_title` 截到第一句，提示只走显式【提示】动作；② 按钮/文本行去 emoji，改内联 SVG 图标；卡片去掉与「换题」重复的「跳过」按钮（引擎语义相同）。判据：`test_learning_path.py` 11 OK、合并 main 后插件套件 host 62 · client 63 · proof 16 · preflight 4 全绿、`engine.py selftest` 通过。

## 当前快照（2026-12-14 · `apply` 反解显式 binder（#303））

`apply` 的失败边新增「结论是层变量、域是 `Prop`」一档（新模块 `crates/front/src/apply_conclusion.rs`）：裸 `apply Classical.byContradiction` 现在像 Lean 4 一样由目标反解 `p := ∃ (x : α), P x`，子目标 `¬ (∃ (x : α), P x) → False`；逃生门 `SOKO_APPLY_CONCLUSION=0`。判据：front ×1 + CLI `apply_conclusion_layer.rs` ×6 + 台账 `G-apply-conclusion-binder`（修前 red / 修后 clean）。
