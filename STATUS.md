## 当前快照（2026-12-26 · 转证明现场脚本化 `proof-from-choice`（#361））

`proof-from-choice`：按钮/手打短口令 → `proof-switch` → 现场按 `source` 派生（`I.11.symdiff-4`→`symmDiff_univ` 等）；派生题挂 `state.derived_proofs`（不进题库）；卡前 3 行给原题+正确选项+定理；`no-proof` 只回文本保留当前题；自动穿插同章候选→现场派生→跳过（unit46 不发 I.1）；卡内元问题只读说明原题/定理（不写盘/0 翻译/不 proof-try）。判据：`run.mjs` 全绿（host 93/client 94/proof 58/其余同前）；selftest 126 PASS；learn 10 ✓；证据 `reports/2026-12-26-proof-natural/`。
