## 当前快照（2026-12-17 · 批次 #316 移植）

- 快路径：`readIssuedQuestion` + `decideFast({quizOpen})` 状态闸门；`继续做题` 等 6 词入三处正则；`sokonanoda_fast_think` 增 `next`/`answer`（+`letter`）。
- 编号：题卡路径行 / `formatPathLine` / `formatPosition` / 进展卡统一为 `<章> · <单元> · 第 x/y 题`。
- 题面：I.11 六题按本地提交改写；`STYLE.md` §9「选题价值」判据。
- 演示：`i11-sup` 加 `demo`（`sup-ladder`，内联 SVG）+ 课堂笔记图解 `i11-sup.png/.tex`。
- 证明题库：`proof_form_worthy` 筛 519→221。
- 判据：`--check`/`--selftest`、子集 `--precheck` 30/30、`engine.py selftest`、`validate`/`text_lint`/`card-lint`；插件 host 83 / client 71 / proof 23 / preflight 4；证据 `reports/2026-12-17-port-leftover/`。

## 当前快照（2026-12-17 · 选择题卡 UI 重设计（#315））

选择题卡头两行：题号 chip 与「转证明」同高 22px 对齐，路径行 11.5px tertiary；全卡种去 `⚡ 快思考` 徽标；选项末行「我不知道」→「给点提示」+ 灯泡 SVG，点击发 `给点提示`；`EXPLAIN_RE` 增补 7 词、保留旧词。证据 `reports/2026-12-17-question-card-ui/`；判据 `node test/run.mjs` host 76 / client 70 / proof 22 / preflight 4 + 真机读数过。

## 当前快照（2026-12-17 · 证明卡反馈 + bullet 作用域修复（#318 / #319））

证明卡去【撤销一步】/「回到第 N 步」按钮（旧 tag 兼容），加【反馈】（只预填草稿不发、交主模型）；`goalsOf` 双查合并 bullet 后目标，`composeProofFile` 展平单 bullet 步；契约见插件 `proof-track.md` §10。判据：`node test/run.mjs` host 75 / client 68 / proof 21 / preflight 4 全绿；`docs-lint`/`status-lint` 0。
