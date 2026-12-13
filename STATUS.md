## 当前快照（2026-12-13 · dsh-restart 标准重启插件）

新增 `dsh/plugins/dsh-restart`（Host-only）：`/restart`、loopback API、`SIGUSR2` 三入口；重启前注入收尾通知并等 turn 边界、写清单，重启后 `appReady` 时续跑被中断的会话（`resumeExclude` 让 superagent 自己续跑工单）。契约测试 29 项全绿；CI 增 `dsh-restart-tests` 并进 `ci-green.py` ALWAYS。隔离实测：sdk profile 回合执行中途重启 → 清单 → 下轮续跑 13/13；web profile API 403/405/200 → prepare/restart → 退出 → 下轮消费清单。`docs-lint`/`status-lint`/`ci-yml-lint`/`ci-green --selftest`/`check-ci-wiring` rc=0。

## ## 当前快照（2026-12-13 · #269 §4 冻结证明内容锚）

`#269` 第 4 项：3 条历史收口的 `patch_id` 在主 checkout 判红，根因是 `git patch-id` 不归一化二进制 `index` 行、缩写随 clone 对象数变 ⇒ 上一轮按 9 位回填把 CI 弄红。修法：`_patch_id()` 钉 `core.abbrev=8`（228 条审计值全中）+ 同指针补 3 条 `repoint`，两条冻结证明 pass 臂改钉含它们的提交。实测 `ux-queue --check`/`--selftest`、冻结证明、`check-guard-bite --all`、四道本地门禁 rc=0。


## 当前快照（2026-12-13 · 商单元 funext 表述与两课库对齐）

`#202` 修正时漏掉了两份商单元里练习 3 的注释：它们仍写「本语言没有函数外延」。分析课的 `lib/Extensionality.sokonanoda` 是由 `Quot.sound` 证出的 `theorem funext`，集合论的同名模块是 `axiom funext`，两处注释改为「本单元不 import `lib.Extensionality`」并说明 import 后可用 `funext`。集合论 I.10 的单元抬头照抄了分析课「由 `Quot.sound` 证出的定理」，改成「以公理形式提供」。实测：分析课 208 单元 / 583 目标 / 6032 checked / 0 rejected，集合论 112 单元 / 258 目标 / 2191 checked / 0 rejected；`notation-lint` 两门课 rc=0；数据集重建 2177 题 / 331 单元（quick-start 66、set-theory 910、analysis 1201），`build.py --check` rc=0；`docs-lint`、`status-lint`、`check-budgets --layer attention` rc=0。

