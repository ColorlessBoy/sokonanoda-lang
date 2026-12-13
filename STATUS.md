## 当前快照（2026-12-13 · dsh-restart 标准重启插件）

新增 `dsh/plugins/dsh-restart`（Host-only）：`/restart`、loopback API、`SIGUSR2` 三入口；重启前注入收尾通知并等 turn 边界、写清单，重启后 `appReady` 时续跑被中断的会话（`resumeExclude` 让 superagent 自己续跑工单）。契约测试 29 项全绿；CI 增 `dsh-restart-tests` 并进 `ci-green.py` ALWAYS。隔离实测：sdk profile 回合执行中途重启 → 清单 → 下轮续跑 13/13；web profile API 403/405/200 → prepare/restart → 退出 → 下轮消费清单。`docs-lint`/`status-lint`/`ci-yml-lint`/`ci-green --selftest`/`check-ci-wiring` rc=0。

## 当前快照（2026-12-13 · 插件测试读数残留对齐）

`#269` 第 5 项复核发现插件测试读数仍有两处写着 `vibe 11`：`dsh/plugins/sokonanoda-dsh/README.md` 的测试命令注释与 `docs/notes/learn-backend-split.md` 的现跑判据。现跑 `node dsh/plugins/sokonanoda-dsh/test/run.mjs` 为 host 58 / client 62 / vibe 13 / preflight 4，两处改成 13；全仓 `vibe 11` 0 命中。`docs-lint`、`status-lint` rc=0。

## 当前快照（2026-12-13 · #269 §4 冻结证明内容锚）

`#269` 第 4 项：3 条历史收口的 `patch_id` 在主 checkout 判红，根因是 `git patch-id` 不归一化二进制 `index` 行、缩写随 clone 对象数变 ⇒ 上一轮按 9 位回填把 CI 弄红。修法：`_patch_id()` 钉 `core.abbrev=8`（228 条审计值全中）+ 同指针补 3 条 `repoint`，两条冻结证明 pass 臂改钉含它们的提交。实测 `ux-queue --check`/`--selftest`、冻结证明、`check-guard-bite --all`、四道本地门禁 rc=0。
