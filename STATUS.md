## 当前快照（2026-12-17 · 批次 #316 移植：状态闸门 + 编号统一 + I.11 题面 + 演示块 + 证明题库 221）

- **快路径（#316）**：`readIssuedQuestion` 读引擎 `issued_qid`，`decideFast({quizOpen})` 让重启/截断历史后的字母、「继续」、「继续做题」直接走快路径；`START_RE`/`START_ONLY_RE`/`wantsQuestion` 补 6 个继续口令；`sokonanoda_fast_think` 增 `next`/`answer`（+`letter`）由主模型显式驱动引擎出题/判卷；`questionCardPayload` 引擎题→卡 payload。
- **编号统一**：题卡路径行 / `formatPathLine` / `formatPosition` / 进展卡「闯关」行统一为 `<章> · <单元> · 第 x/y 题`（不再显示关/本关/全局单元号；`path` 字段保留 level 等）。
- **题面**：I.11 六题（`sup-unique-1/2/3`、`sup-set-2/4`、`lattice-4`）按本地提交改写 + `STYLE.md` §9「选题价值：不考背诵，考理解」；题数仍 1938。
- **知识卡演示**：`i11-sup` 加 `demo {kind:"sup-ladder", caption, setLabel, bounds}`，`knowledgeDemo` 渲染内联 SVG（无 emoji/外链）；课堂笔记图解 `i11-sup.png`/`.tex` 登记。
- **证明题库**：`build-proof-exercises.py` 加确定性 `proof_form_worthy()`（`selection` 字段；414 候选 → **221 道**，unit30 7 道），`complexity` 平局键；`proof-track.md` §2.2 选型表。
- 判据：`build-proof-exercises.py --check/--selftest/--precheck`、`engine.py selftest`、`validate.py`/`text_lint.py`/`card-lint`/`lesson-preflight`/`notation-lint`/`docs-lint`；插件套件 host 83 / client 71 / proof 23 / preflight 4；证据 `reports/2026-12-17-port-leftover/`。

## 当前快照（2026-12-17 · 选择题卡 UI 重设计（#315））

选择题卡头两行：题号 chip 与「转证明」同高 22px 对齐，路径行 11.5px tertiary；全卡种去 `⚡ 快思考` 徽标；选项末行「我不知道」→「给点提示」+ 灯泡 SVG，点击发 `给点提示`；`EXPLAIN_RE` 增补 7 词、保留旧词。证据 `reports/2026-12-17-question-card-ui/`；判据 `node test/run.mjs` host 76 / client 70 / proof 22 / preflight 4 + 真机读数过。

## 当前快照（2026-12-17 · 证明卡反馈 + bullet 作用域修复（#318 / #319））

证明卡去【撤销一步】/「回到第 N 步」按钮（旧 tag 兼容），加【反馈】（只预填草稿不发、交主模型）；`goalsOf` 双查合并 bullet 后目标，`composeProofFile` 展平单 bullet 步；契约见插件 `proof-track.md` §10。判据：`node test/run.mjs` host 75 / client 68 / proof 21 / preflight 4 全绿；`docs-lint`/`status-lint` 0。
