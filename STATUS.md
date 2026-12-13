## 当前快照（2026-12-13 · 插件测试读数残留对齐）

`#269` 第 5 项复核发现插件测试读数仍有两处写着 `vibe 11`：`dsh/plugins/sokonanoda-dsh/README.md` 的测试命令注释与 `docs/notes/learn-backend-split.md` 的现跑判据。现跑 `node dsh/plugins/sokonanoda-dsh/test/run.mjs` 为 host 58 / client 62 / vibe 13 / preflight 4，两处改成 13；全仓 `vibe 11` 0 命中。`docs-lint`、`status-lint` rc=0。

## 当前快照（2026-12-13 · #269 §4 冻结证明内容锚）

`#269` 第 4 项：3 条历史收口的 `patch_id` 在主 checkout 判红，根因是 `git patch-id` 不归一化二进制 `index` 行、缩写随 clone 对象数变 ⇒ 上一轮按 9 位回填把 CI 弄红。修法：`_patch_id()` 钉 `core.abbrev=8`（228 条审计值全中）+ 同指针补 3 条 `repoint`，两条冻结证明 pass 臂改钉含它们的提交。实测 `ux-queue --check`/`--selftest`、冻结证明、`check-guard-bite --all`、四道本地门禁 rc=0。

## 当前快照（2026-12-13 · 商单元 funext 表述与两课库对齐）

`#202` 修正时漏掉了两份商单元里练习 3 的注释：它们仍写「本语言没有函数外延」。分析课的 `lib/Extensionality.sokonanoda` 是由 `Quot.sound` 证出的 `theorem funext`，集合论的同名模块是 `axiom funext`，两处注释改为「本单元不 import `lib.Extensionality`」并说明 import 后可用 `funext`。集合论 I.10 的单元抬头照抄了分析课「由 `Quot.sound` 证出的定理」，改成「以公理形式提供」。实测：分析课 208 单元 / 583 目标 / 6032 checked / 0 rejected，集合论 112 单元 / 258 目标 / 2191 checked / 0 rejected；`notation-lint` 两门课 rc=0；数据集重建 2177 题 / 331 单元（quick-start 66、set-theory 910、analysis 1201），`build.py --check` rc=0；`docs-lint`、`status-lint`、`check-budgets --layer attention` rc=0。
