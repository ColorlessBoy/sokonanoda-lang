## 当前快照（2026-12-17 · 证明卡继续做题按钮 + 步骤缩进规范化（#321））

闭合/跳过证明卡最前加【继续做题】（发纯文本 `继续做题` 走 quiz 快路径回选择题，按钮顺序 继续做题 / 换题 / 反馈）；`normalizeTacticText` 只规范卡面显示（单 bullet 展平、无嵌套对齐行首、`cases`/`by` 保留相对缩进）；closed/skipped note 同步。契约见插件 `proof-track.md` §10.4。判据：`node test/run.mjs` host 75 / client 69 / proof 21 / preflight 4 全绿；`docs-lint`/`status-lint` 0。

## 当前快照（2026-12-17 · 证明卡反馈 + bullet 作用域修复（#318 / #319））

证明卡去【撤销一步】/「回到第 N 步」按钮（旧 tag 兼容），加【反馈】（只预填草稿不发、交主模型）；`goalsOf` 双查合并 bullet 后目标，`composeProofFile` 展平单 bullet 步；契约见插件 `proof-track.md` §10。判据：`node test/run.mjs` host 75 / client 68 / proof 21 / preflight 4 全绿；`docs-lint`/`status-lint` 0。

## 当前快照（2026-12-17 · 转证明快速通道（#314））

选择题卡【转证明】发动作 tag `> <qid> · 转证明题` → 插件 `proof-switch`（显式开局，失败不回落模型）→ 引擎 `proof-next --from` 按「同 source 行 > 同 KP 行 > 显式 kps > 同单元 > 其余」挑对应证明题；在飞别的证明被切到对应题（`replaced`，旧题不记 done/skipped），对应题在飞则 resume 保 body，`issued_qid`/`issued_code` 不动；learn 后端 `/engine` 同转发 `--from`。证据见 `reports/2026-12-17-proof-fast-channel/`。判据：`engine.py selftest`；`node test/run.mjs` host 74 / client 67 / proof 18 / preflight 4；`learn/test_server.py` 新增用例全绿。
