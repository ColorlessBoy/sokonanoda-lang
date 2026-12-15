## 当前快照（2026-12-15 · 证明卡快路径修复 #310）

翻译器 prompt 改 16 条 tactic 白名单 + Lean-only 黑名单；`precheckStep` 交内核前拦 `h.elim`/`simp`/`rw` 与 `sorry` 占位；预检/内核拒绝带诊断自动重写最多 2 次；翻译降档 `reasoningEffort:'low'`（不支持回退；超时 30s、失败重试一次）；「只做指定这一步 / 分解只输出 `apply Or.elim h`（#309 后 2 个目标）」；课程提示只喂翻译器；新增闭环 `test/e2e-live.mjs`（`open(1)→open(1)→open(2)`）；单元层进 CI `gates-fast`（`changes` 增 `dsh` 组）。判据：`node test/run.mjs` host 62 / client 62 / proof 15 / preflight 4。

## 当前快照（2026-12-15 · `Or.elim` 参数序对齐 Lean 4（#309））

prelude 的 `Or.elim` 改为 Lean 4 序 `(h : Or a b) (f : a -> c) (g : b -> c)`；`apply Or.elim h` 拆两支（旧式 `apply @Or.elim P Q R` 首目标变 `P ∨ Q`）。脚本迁移 127 个 `.sokonanoda`（186 `@Or.elim` + 186 裸 `Or.elim`，含嵌套与行尾 `soko:notation-ok`）；同步 prelude 镜像、题库/课程文档/证明翻译 prompt 4b、派生数据。判据：front、CLI `apply_or_elim` ×3、课程门禁、数据集/题库、`text_lint`/`notation-lint`/`docs-lint` 全绿。

## 当前快照（2026-12-15 · learn 公开 HTTP 补 proof 动作（#307））

`learn/server.py` 的 `/engine` 白名单放行六个 proof 命令（`proof-next`/`proof-save`/`mark-proof`/`skip-proof`/`proof-rewind`/`proof-hint`，`worker.py` 同步接线）；`/next` 加 `noProof:true`（不恢复也不穿插 proof；engine `--no-proof`）；`/skip` 兼容 `issued_proof`（等价 `mark-proof --skipped` 后推进）。判据：`ProofTrackTest` + learn 全套 unittest 全绿；engine selftest 含 `no-proof-skips-proof-track`。
