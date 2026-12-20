## 当前快照（2026-12-20 · 右侧栏学习进度插件「形式化证明」（#349））

新增独立插件 `dsh/plugins/sokonanoda-progress`（不动 `sokonanoda-dsh`）：右侧栏 page tab「形式化证明」（guide order 24）+ 多邻国风格只读看板（原创猫头鹰「芽芽」、XP 圆环、统计卡、动态题库卡、SVG 闯关路径、本周 XP、掌握度、最近学习；深色/`prefers-reduced-motion`）。Host 仅 owner 三路由（JSON / 自包含 HTML / ack；405/403/409）；题库每次现算三源（证明去重，1938+221+695=2854），`seen.json` 基线 + 6s 轮询 +「题库更新啦！+N 道新题」横幅/彩纸/ack。判据：`test/run.mjs` 17/17；Before/After 见 `reports/2026-12-20-progress-panel/`；CI `dsh-progress-tests`。

## 当前快照（2026-12-20 · 选择题卡「给点提示」移到「转证明」旁边（#351））

`client.js` 选择题卡头改为动作组 `.dslc-question-actions` = `[给点提示] [转证明]`（同款 `.dslc-to-proof` pill）；「给点提示」仍发 `给点提示` → 知识卡，选项下旧虚线行与相关 CSS 已删；同步文档与技能。判据：`test/run.mjs` host 84 / client 76 / proof 24 / preflight 4 全绿；`docs-lint`/`status-lint` ✓。

## 当前快照（2026-12-20 · `apply` 嵌套层参数实例化（#347））

`unify_spine` 收结论实参里**嵌套**的层参数（新模块 `spine_layers.rs`：`match_nested_layers` + 迁出的 `conclusion_arg_compatible`；`spine.rs` 1945→1843 行）：`apply hg` 目标从 `s a b` 变 `s (f a') (f b)`，`exact hf a' b h` 判绿；Rel.ext 记法不变。判据：front 1209/0/1 · CLI `apply_nested_layer` 4/4 · 全课程 258/2191/0 判负 · `docs-lint`/`status-lint` ✓；Before/After 见 `reports/2026-12-20-nested-layer-params/`。
