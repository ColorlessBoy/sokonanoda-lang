## 当前快照（2026-12-28 · 多 tactic 批量执行 + 跨目标待执行计划（#366））

**多 tactic**：一句多步计划一次校验、一次 `proof-save --batch-start` 落盘整批（`撤销一步` 整批回退、`回到第 N 步` 精确）；部分失败先落已验证前缀+失败步/诊断+草稿。**跨目标**：计划属于后面目标 ⇒ `proof_pending_plan` 排队（0 翻译/不写盘，卡上【执行计划】【取消计划】）；目标轮到同次提交自动执行，失败保留可手动执行/取消；提示/下一步保留计划并给当前目标建议。句尾元问题单独答；字面 `apply Or.inr` 打错目标给形状解释；旧卡多步按 #364 rebase。
判据：`run.mjs` 全绿（client 109 / host 95 / proof 58 / proof-state 8 / proof-card-state 9 / proof-next 11 / proof-intent 11 / proof-smart 23 / answer-qid 10 / preflight 4 / multi 18）；`engine.py selftest` 154、`learn/test_server.py` 42、`docs-lint` ✓；证据 `reports/2026-12-28-proof-multi-tactic/`。契约 `proof-track.md` §10.15。
