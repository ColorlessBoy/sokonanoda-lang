## 当前快照（2026-12-18 · 精简 i11-mono 知识卡（#339））

`i11-mono` 只保留 `Monotone` / `OrderReflecting` 与 `orderIso_isSup`，新增「三条假设各管什么」「为什么单调一条不够」（`(ℚ, ≤)` 阶梯函数反例）「证明路线」「常见误区」。判据：`validate.py`、`coverage.py`、`engine.py selftest`/`simulate`、`notation-lint`、`text_lint`（0 errors / 45 warnings）、`card-lint`、`lesson-preflight --all`（0 blocker / 24 warnings）与 `--qid I.11.mono-3`（0/0）全绿；`explain` 命中 `i11-mono`；`docs-lint`/`status-lint` 0。

## 当前快照（2026-12-18 · I.11.mono-2 题干自包含（#337））

`I.11.mono-2` 题干补上 `f : α → β`、`g : β → γ` 与 `hf`、`hg` 两条单调假设，读者不必猜 `f`、`g`、`s`、`t` 从哪来；答案、选项与 `why` 未改。判据：`validate.py`、`coverage.py`、`engine.py selftest`/`simulate`、记法门禁、`text_lint`（0 errors / 45 warnings）、`card-lint`、`lesson-preflight --all`（0 blocker）全绿；`docs-lint`/`status-lint` 0。

## 当前快照（2026-12-17 · 流式渲染卡片（#329））

流式输出时 `learn-card` fence 不再回退源码块：JSON 完整即渲染真卡（流式中可交互）；残缺 JSON 经 `repairPartialCardJson` 容错解析后按已到字段渲染只读预览卡（顶部进度条，不给 composer 座位）；半截 kind / 空 payload 渲染骨架卡（`正在生成卡片…` + shimmer）；settled 坏 JSON 仍 fail open 到源码，未知卡种仍占位卡。契约见 `proof-track.md` §10.8。判据：`node test/run.mjs` host 84 / client 74 / proof 23 / preflight 4 全绿；`docs-lint`/`status-lint` 0。

