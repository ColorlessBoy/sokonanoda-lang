## 当前快照（2026-12-16 · 证明卡不剧透 + SVG 图标（#302））

证明卡修复（用户反馈）：① `public_proof_exercise` 去掉 `prompt`/`gloss`，标题由 `proof_display_title` 截到第一句，提示只在显式【提示】动作里给；② 按钮/文本行去 emoji，改内联 SVG 图标；③ 去掉重复的「跳过」按钮（旧 tag 兼容）。Before/After 真机证据见 `reports/2026-12-16-proof-card-no-spoiler/`。判据：`test_learning_path.py` 11 OK、插件套件 host 74 / client 66 / proof 16 / preflight 4 全绿、`engine.py selftest` 通过。

## 当前快照（2026-12-16 · 课堂笔记下一轮（#160））

左栏「课堂笔记」+ 主区全页两栏（左目录 sticky + 右正文，<880px 单列 + 目录抽屉），`?layout=full` 与筛选/视图写进 URL 刷新保持；页头「笔记 | 复习 N」；搜索只匹配笔记文本 + 命中高亮/空结果建议；每条复制、导出当前/全部、打印与图解降级。证据见 `reports/2026-12-16-class-notes-next/`；判据 host 74 / client 65 全绿。

## 当前快照（2026-12-15 · 证明卡快路径修复 #310）

翻译器 prompt 改 16 条 tactic 白名单 + Lean-only 黑名单；`precheckStep` 交内核前拦 `h.elim`/`simp`/`rw` 与 `sorry` 占位；预检/内核拒绝带诊断自动重写最多 2 次；翻译降档 `reasoningEffort:'low'`（不支持回退；超时 30s、失败重试一次）；「只做指定这一步 / 分解只输出 `apply Or.elim h`（#309 后 2 个目标）」；课程提示只喂翻译器；新增闭环 `test/e2e-live.mjs`（`open(1)→open(1)→open(2)`）；单元层进 CI `gates-fast`（`changes` 增 `dsh` 组）。判据：`node test/run.mjs` host 62 / client 62 / proof 15 / preflight 4。
