## 当前快照（2026-12-17 · 流式渲染卡片（#329））

流式输出时 `learn-card` fence 不再回退源码块：JSON 完整即渲染真卡（流式中可交互）；残缺 JSON 容错解析后渲染只读预览卡；半截 kind / 空 payload 渲染骨架卡（`正在生成卡片…` + shimmer）；settled 坏 JSON 仍 fail open 到源码。契约见 `proof-track.md` §10.8。判据：`node test/run.mjs` host 84 / client 74 / proof 23 / preflight 4 全绿；`docs-lint`/`status-lint` 0。

## 当前快照（2026-12-17 · use/apply 依赖子目标代入证人值（#326））

`by` 引擎的 `apply` 子目标记下 Π 层 binder 名（`GoalNode.layer`）；`exact` / `assumption` / `rfl` 关掉带 `layer` 的节点后，把证人值代回同 parent 的兄弟依赖目标并 `beta_normalize`。`use g y` 后目标 `f w = y` → `f (g y) = y`，`exact h y` 判 `checked`（修前 `unknown identifier w`）。节点结构与代入拆到 `by/goal.rs`（by.rs 4380 ⇒ 4314 行，docs-lint ⑨ 不再超线）；判据 `use_substitutes_the_witness_into_later_dependent_subgoals` + front lib 1207 passed / 0 failed / 1 ignored。

## 当前快照（2026-12-17 · 点击→发送的手感（#328））

证明卡点击按钮即发并立刻清空输入框（提交/提示/换题/反馈/继续做题都不再闪协议原文）；按钮点击即进 sending 态（禁用 + 呼吸动画 + `aria-busy`）与「已发送，正在等结果…」提示，1.5s 复位；卡片输入框 Enter 提交、Shift+Enter 换行、IME 组合不触发；按钮/输入框/卡片加过渡与入场微动效，`prefers-reduced-motion` 关闭。契约见插件 `proof-track.md` §10.7/§2.1。判据：`node test/run.mjs` host 84 / client 74 / proof 23 / preflight 4 全绿；`docs-lint`/`status-lint` 0。
