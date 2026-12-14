

## 当前快照（2026-12-14 · 证明卡不剧透 + 图标去 emoji）

证明卡两处修复（用户反馈）：① 卡面不再泄漏提示——`public_proof_exercise` 去掉 `prompt`/`gloss`，标题用 `proof_display_title` 截到第一句，提示只走显式【提示】动作；② 按钮/文本行去 emoji，改内联 SVG 图标；卡片去掉与「换题」重复的「跳过」按钮（引擎语义相同）。判据：`test_learning_path.py` 11 OK、插件套件 host 61 · client 63 · proof 8 · vibe 4 · preflight 4 全绿、`engine.py selftest` 通过。

## 当前快照（2026-12-13 · #299 证明题并入引擎 proof 轨道）

证明题去掉 host 第二套状态机：删 `lib/vibe-proof.mjs`、每会话 `vibe/` 状态与插件内置精选题库；状态只进引擎 state（`issued_proof`/`proof_body`/`proof_done`/`proof_stage`/`proof_skipped`），新增 `proof-next [--id]`/`proof-save`/`mark-proof`/`skip-proof`/`proof-rewind`/`proof-hint`；穿插按「已答选择题数 + KP 覆盖」（`params.proof`，默认 3/8）。交互改卡片显式控件（卡片内输入框 + 提交/提示/跳过/换题/回退），聊天自由文字永远给主模型；提交只追加一条 tactic，空 step/候选不变/内核 diagnostics 都不落账。真机 Before/After 见 `reports/2026-12-13-proof-track/`。判据：engine selftest/sequential/path 全过；`test/run.mjs` 61/62/7/4 全绿；docs-lint/status-lint rc=0。

## 当前快照（2026-12-13 · 题卡编号可点插题目 tag）

题卡左上角编号改为**可点按钮**（#297）：点一下往输入框插一行题目 tag（composer 引用块，发送后是 `> <题号>`），只插入、不发送；`parseQuestionTag` + `classifyFast` 把 `qid` 作为 anchor 透传——只发 tag ⇒ 讲讲那道题（不推进、不写 history），tag+字母 ⇒ 照常判分，tag+其它文字 ⇒ 交给模型。真 DSH Web Before/After（隔离实例 + headless Chrome 158，1440×1000 浅色）与机器读数见 `reports/2026-12-13-question-tag/`。判据：`node dsh/plugins/sokonanoda-dsh/test/run.mjs` 全绿（host 61 / client 63 / vibe 13 / preflight 4）；`docs-lint`、`status-lint` rc=0。


