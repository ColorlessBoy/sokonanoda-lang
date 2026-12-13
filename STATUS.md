## 当前快照（2026-12-13 · 题卡编号可点插题目 tag）

题卡左上角编号改为**可点按钮**（#297）：点一下往输入框插一行题目 tag（composer 引用块，发送后是 `> <题号>`），只插入、不发送；`parseQuestionTag` + `classifyFast` 把 `qid` 作为 anchor 透传——只发 tag ⇒ 讲讲那道题（不推进、不写 history），tag+字母 ⇒ 照常判分，tag+其它文字 ⇒ 交给模型。真 DSH Web Before/After（隔离实例 + headless Chrome 158，1440×1000 浅色）与机器读数见 `reports/2026-12-13-question-tag/`。判据：`node dsh/plugins/sokonanoda-dsh/test/run.mjs` 全绿（host 61 / client 63 / vibe 13 / preflight 4）；`docs-lint`、`status-lint` rc=0。

## 当前快照（2026-12-13 · dsh-restart 标准重启插件）

新增 `dsh/plugins/dsh-restart`（Host-only）：`/restart`、loopback API、`SIGUSR2` 三入口；重启前注入收尾通知并等 turn 边界、写清单，重启后 `appReady` 时续跑被中断的会话（`resumeExclude` 让 superagent 自己续跑工单）。契约测试 29 项全绿；CI 增 `dsh-restart-tests` 并进 `ci-green.py` ALWAYS。隔离实测：sdk profile 回合执行中途重启 → 清单 → 下轮续跑 13/13；web profile API 403/405/200 → prepare/restart → 退出 → 下轮消费清单。`docs-lint`/`status-lint`/`ci-yml-lint`/`ci-green --selftest`/`check-ci-wiring` rc=0。

## 当前快照（2026-12-13 · 插件测试读数残留对齐）

`#269` 第 5 项复核发现插件测试读数仍有两处写着 `vibe 11`：`dsh/plugins/sokonanoda-dsh/README.md` 的测试命令注释与 `docs/notes/learn-backend-split.md` 的现跑判据。现跑 `node dsh/plugins/sokonanoda-dsh/test/run.mjs` 为 host 58 / client 62 / vibe 13 / preflight 4，两处改成 13；全仓 `vibe 11` 0 命中。`docs-lint`、`status-lint` rc=0。
