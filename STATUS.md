## 当前快照（2026-12-13 · 商单元 funext 表述与两课库对齐）

`#202` 修正时漏掉了两份商单元里练习 3 的注释：它们仍写「本语言没有函数外延」。分析课的 `lib/Extensionality.sokonanoda` 是由 `Quot.sound` 证出的 `theorem funext`，集合论的同名模块是 `axiom funext`，两处注释改为「本单元不 import `lib.Extensionality`」并说明 import 后可用 `funext`。集合论 I.10 的单元抬头照抄了分析课「由 `Quot.sound` 证出的定理」，改成「以公理形式提供」。实测：分析课 208 单元 / 583 目标 / 6032 checked / 0 rejected，集合论 112 单元 / 258 目标 / 2191 checked / 0 rejected；`notation-lint` 两门课 rc=0；数据集重建 2177 题 / 331 单元（quick-start 66、set-theory 910、analysis 1201），`build.py --check` rc=0；`docs-lint`、`status-lint`、`check-budgets --layer attention` rc=0。

## 当前快照（2026-12-13 · #269 旧 demo 命名清理）

`#269` 评论里点名的旧 demo 命名已清掉：`.gitignore` 删掉点号 vibe 目录的忽略项，插件两篇设计文档、host 注释与两份测试夹具改用真实题库 id（`proof.p07-de-morgan-union`、`proof.p05-union-absorb`），阶段快照路径改指 `~/.dsh/state/sokonanoda-dsh/vibe/<sessionId>/`。旧 demo 命名的三类模式（vibe 编号、点号 vibe 目录、goal 脚本）0 命中；`node dsh/plugins/sokonanoda-dsh/test/run.mjs` 全绿（host 58 / client 62 / vibe 13 / preflight 4）；插件文档与 README 的 vibe 测试读数同步为 13 条；`docs-lint`、`status-lint` rc=0。

## 当前快照（2026-12-13 · #289 后证明题题库读数对齐）

`dsh/plugins/sokonanoda-dsh/README.md` 与该插件的 `vibe-proof-fastpath.md` 的题库读数按 #289 生成物对齐：仓库内主库 `courses/set-theory/knowledge/data/proof-exercises.json` 519 道，与精选 8 道按「声明名 + 章」去重后 517 道可服务；独立安装退回打包的 8 道。`python3 scripts/build-proof-exercises.py --check` rc=0（519 道 · 难度 90/243/186）；`node dsh/plugins/sokonanoda-dsh/test/run.mjs` 全绿；`docs-lint` 与 `status-lint` rc=0。
