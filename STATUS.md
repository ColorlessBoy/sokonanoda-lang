## 当前快照（2026-12-17 · 默认不限时（#330））

本地题库/预检/判卷/compose/证明翻译/慢路径上游/快路径外层/状态查询默认全部 0 = 不限时（显式正数才限时），消除 10.8s 出题被旧 8s 外层误杀成「没判上」；恢复文案改「本地题库引擎这次没答上来」。契约见插件 `proof-track.md` §10.9。判据：`node test/run.mjs` host 84 / client 73 / proof 23 / preflight 4 全绿；`docs-lint`/`status-lint` 0。

## 当前快照（2026-12-17 · 证明卡按钮全部自动发送 + 「提交」文案（#325））

证明卡所有按钮点一下自动发送：【反馈】直接发 `反馈证明卡 bug（<id>，阶段 N）：`（有补充再追一句），不再只预填；【继续做题】保持发纯文本 `继续做题`；【提交】文案「提交这一步」→「提交」，提示同步「【提交】」，协议 tag 仍是 `提交这一步`。证据 `reports/2026-12-17-proof-buttons-send/`；判据 host 83 / client 73 / proof 23 / preflight 4 全绿。

## 当前快照（2026-12-17 · 过程卡保留题目（#324））

goal 卡在状态头下、已落 tactic 前补与 proof 卡同源的题面三件套（出处 / 干净标题 / 定理声明）；`goalCardPayload({exercise})` 带出，不带 hints/solution，旧卡缺字段照旧；skip 用只读 `exerciseOf` 查题面（本地临时 state，backend 读题库）。证据 `reports/2026-12-17-goal-card-problem/`；判据 host 83 / client 73 / proof 23 / preflight 4 全绿。
