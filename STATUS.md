## 当前快照（2026-12-28 · 证明卡动作带 state/stage（#364））

**动作带 state**：证明卡动作 tag 首行带 `@s=<stage>#<hash>`；旧卡（S < C）提交先 `proof-rewind --stage S --keep-future` 再应用（→ S+1 非 C+1），被跳过 S+1…C 存 `proof_future` 可恢复；旧卡提示/撤销按卡片基准；未来卡（S > C）不写盘 + 【恢复第 N 步】；stale 不写盘；旧标签无 state 按当前 stage + `stateNotice`；徽标 `旧卡 · 第 S 步（当前第 C 步）`；反馈 `阶段 N，@s=N#hash`；审计 `cardState/cardStage/stateToken/currentStage/rewoundFrom`。
判据：`run.mjs` 全绿（host 95/client 105/proof 58/proof-state 8/proof-card-state 9/其余同前）；`engine.py selftest` 135 PASS；`learn/test_server.py` 40；证据 `reports/2026-12-28-proof-card-state/`。
