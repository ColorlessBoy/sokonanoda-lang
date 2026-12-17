## 当前快照（2026-12-17 · 证明卡按钮全部自动发送 + 「提交」文案（#325））

证明卡所有按钮点一下自动发送：【反馈】直接发 `反馈证明卡 bug（<id>，阶段 N）：`（有补充再追一句），不再只预填；【继续做题】保持发纯文本 `继续做题`；【提交】文案「提交这一步」→「提交」，提示同步「【提交】」，协议 tag 仍是 `提交这一步`。证据 `reports/2026-12-17-proof-buttons-send/`；判据 host 83 / client 73 / proof 23 / preflight 4 全绿。

## 当前快照（2026-12-17 · 过程卡保留题目（#324））

goal 卡在状态头下、已落 tactic 前补与 proof 卡同源的题面三件套（出处 / 干净标题 / 定理声明）；`goalCardPayload({exercise})` 带出，不带 hints/solution，旧卡缺字段照旧；skip 用只读 `exerciseOf` 查题面（本地临时 state，backend 读题库）。证据 `reports/2026-12-17-goal-card-problem/`；判据 host 83 / client 73 / proof 23 / preflight 4 全绿。

## 当前快照（2026-12-17 · 批次 #316 移植）

- 快路径：`readIssuedQuestion` + `decideFast({quizOpen})` 状态闸门；`继续做题` 等 6 词入三处正则；`sokonanoda_fast_think` 增 `next`/`answer`。
- 编号：题卡路径行 / `formatPathLine` / `formatPosition` / 进展卡统一为 `<章> · <单元> · 第 x/y 题`。
- 题面：I.11 六题按本地提交改写；`STYLE.md` §9「选题价值」判据。
- 演示：`i11-sup` 加 `demo`（`sup-ladder`，内联 SVG）+ 课堂笔记图解 `i11-sup.png/.tex`。
- 证明题库：`proof_form_worthy` 筛 519→221。
- 判据：`--check`/`--selftest`、`engine.py selftest`、`validate`/`text_lint`；插件 host 83 / client 71 / proof 23 / preflight 4。
