## 当前快照（2026-12-13 · #269 旧 demo 命名清理）

`#269` 评论里点名的旧 demo 命名已清掉：`.gitignore` 删掉点号 vibe 目录的忽略项，插件两篇设计文档、host 注释与两份测试夹具改用真实题库 id（`proof.p07-de-morgan-union`、`proof.p05-union-absorb`），阶段快照路径改指 `~/.dsh/state/sokonanoda-dsh/vibe/<sessionId>/`。旧 demo 命名的三类模式（vibe 编号、点号 vibe 目录、goal 脚本）0 命中；`node dsh/plugins/sokonanoda-dsh/test/run.mjs` 全绿（host 58 / client 62 / vibe 13 / preflight 4）；插件文档与 README 的 vibe 测试读数同步为 13 条；`docs-lint`、`status-lint` rc=0。

## 当前快照（2026-12-13 · #289 后证明题题库读数对齐）

`dsh/plugins/sokonanoda-dsh/README.md` 与该插件的 `vibe-proof-fastpath.md` 的题库读数按 #289 生成物对齐：仓库内主库 `courses/set-theory/knowledge/data/proof-exercises.json` 519 道，与精选 8 道按「声明名 + 章」去重后 517 道可服务；独立安装退回打包的 8 道。`python3 scripts/build-proof-exercises.py --check` rc=0（519 道 · 难度 90/243/186）；`node dsh/plugins/sokonanoda-dsh/test/run.mjs` 全绿；`docs-lint` 与 `status-lint` rc=0。

## 当前快照（2026-12-12 · 证明题题库生成（#289））

`#289`：`scripts/build-proof-exercises.py` 从题目集数据集生成 `courses/set-theory/knowledge/data/proof-exercises.json`（`soko.proof-exercises/1`，519 道；910 题源 → 899 静态可选 → template 自包含 723 → solution 自包含 519），题目内容零手写、选题全由内核对拍（template ⇒ `exercise.open`、solution ⇒ `decl.checked`、0 diagnostic）。两层门禁进 `scripts/soko gate`（`--check` 常跑、`--precheck` 非 `--fast`）与 CI（`--selftest` 反向验证改坏一道必红）；插件 `loadDefaultBank` 读生成物并合入精选 8 道（按声明名+章去重、精选优先，`p0x` id 不变）。实测：build 6m27s、precheck 1m45s；`dsh` 插件 vibe 测试 13/13 绿。
