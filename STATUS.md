## 当前快照（2026-12-17 · 证明卡继续做题按钮 + 步骤缩进规范化（#321））

闭合/跳过证明卡最前加【继续做题】（发纯文本 `继续做题` 走 quiz 快路径回选择题，按钮顺序 继续做题 / 换题 / 反馈）；`normalizeTacticText` 只规范卡面显示（单 bullet 展平、无嵌套对齐行首、`cases`/`by` 保留相对缩进）；closed/skipped note 同步。契约见插件 `proof-track.md` §10.4。判据：`node test/run.mjs` host 76 / client 71 / proof 22 / preflight 4 全绿；`docs-lint`/`status-lint` 0。

## 当前快照（2026-12-17 · 选择题卡 UI 重设计（#315））

选择题卡头两行：题号 chip 与「转证明」同高 22px 对齐，路径行 11.5px tertiary；全卡种去 `⚡ 快思考` 徽标；选项末行「我不知道」→「给点提示」+ 灯泡 SVG，点击发 `给点提示`；`EXPLAIN_RE` 增补 7 词、保留旧词。证据 `reports/2026-12-17-question-card-ui/`；判据 `node test/run.mjs` host 76 / client 70 / proof 22 / preflight 4 + 真机读数过。

## 当前快照（2026-12-17 · 证明卡反馈 + bullet 作用域修复（#318 / #319））

证明卡去【撤销一步】/「回到第 N 步」按钮（旧 tag 兼容），加【反馈】（只预填草稿不发、交主模型）；`goalsOf` 双查合并 bullet 后目标，`composeProofFile` 展平单 bullet 步；契约见插件 `proof-track.md` §10。判据：`node test/run.mjs` host 75 / client 68 / proof 21 / preflight 4 全绿；`docs-lint`/`status-lint` 0。
