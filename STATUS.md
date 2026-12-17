## 当前快照（2026-12-17 · 批次 #316 移植）

- 快路径：`readIssuedQuestion` + `decideFast({quizOpen})` 状态闸门；`继续做题` 等 6 词入三处正则；`sokonanoda_fast_think` 增 `next`/`answer`。
- 编号：题卡路径行 / `formatPathLine` / `formatPosition` / 进展卡统一为 `<章> · <单元> · 第 x/y 题`。
- 题面：I.11 六题按本地提交改写；`STYLE.md` §9「选题价值」判据。
- 演示：`i11-sup` 加 `demo`（`sup-ladder`，内联 SVG）+ 课堂笔记图解 `i11-sup.png/.tex`。
- 证明题库：`proof_form_worthy` 筛 519→221。
- 判据：`--check`/`--selftest`、`engine.py selftest`、`validate`/`text_lint`；插件 host 83 / client 71 / proof 23 / preflight 4。

## 当前快照（2026-12-17 · 证明卡继续做题按钮 + 步骤缩进规范化（#321））

闭合/跳过证明卡最前加【继续做题】（发纯文本 `继续做题` 走 quiz 快路径回选择题，按钮顺序 继续做题 / 换题 / 反馈）；`normalizeTacticText` 只规范卡面显示（单 bullet 展平、无嵌套对齐行首、`cases`/`by` 保留相对缩进）；closed/skipped note 同步。契约见插件 `proof-track.md` §10.4。判据：`node test/run.mjs` host 76 / client 71 / proof 22 / preflight 4 全绿；`docs-lint`/`status-lint` 0。

## 当前快照（2026-12-17 · 选择题卡 UI 重设计（#315））

选择题卡头两行：题号 chip 与「转证明」同高 22px 对齐，路径行 11.5px tertiary；全卡种去 `⚡ 快思考` 徽标；选项末行「我不知道」→「给点提示」+ 灯泡 SVG，点击发 `给点提示`；`EXPLAIN_RE` 增补 7 词、保留旧词。证据 `reports/2026-12-17-question-card-ui/`；判据 `node test/run.mjs` host 76 / client 70 / proof 22 / preflight 4 + 真机读数过。
