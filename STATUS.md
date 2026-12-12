## 当前快照（2026-12-13 · #289 后证明题题库读数对齐）

`dsh/plugins/sokonanoda-dsh/README.md` 与该插件的 `vibe-proof-fastpath.md` 的题库读数按 #289 生成物对齐：仓库内主库 `courses/set-theory/knowledge/data/proof-exercises.json` 519 道，与精选 8 道按「声明名 + 章」去重后 517 道可服务；独立安装退回打包的 8 道。`python3 scripts/build-proof-exercises.py --check` rc=0（519 道 · 难度 90/243/186）；`node dsh/plugins/sokonanoda-dsh/test/run.mjs` 全绿；`docs-lint` 与 `status-lint` rc=0。

## 当前快照（2026-12-12 · 证明题题库生成（#289））

`#289`：`scripts/build-proof-exercises.py` 从题目集数据集生成 `courses/set-theory/knowledge/data/proof-exercises.json`（`soko.proof-exercises/1`，519 道；910 题源 → 899 静态可选 → template 自包含 723 → solution 自包含 519），题目内容零手写、选题全由内核对拍（template ⇒ `exercise.open`、solution ⇒ `decl.checked`、0 diagnostic）。两层门禁进 `scripts/soko gate`（`--check` 常跑、`--precheck` 非 `--fast`）与 CI（`--selftest` 反向验证改坏一道必红）；插件 `loadDefaultBank` 读生成物并合入精选 8 道（按声明名+章去重、精选优先，`p0x` id 不变）。实测：build 6m27s、precheck 1m45s；`dsh` 插件 vibe 测试 13/13 绿。

## 当前快照（2026-12-12 · 教师技能分析课读数对齐）

`scripts/soko course "$PWD/courses/analysis/course.json" --json` 实测 `units=208` / `volumes=3` / `chapters=23` / `failed=0`（855 checked、1201 open）；`skills/sokonanoda-teacher/SKILL.md` 的命令注释从「卷 II/III：171 单元」改为「卷 II–IV：208 单元」。同文件的题库读数（1938 道 / 457 KP；代码题 2177 道 / 331 单元）与 `questions.json`、`knowledge-points.json` 和数据集 `manifest.json` 的实测计数一致，保留。`docs-lint`、`status-lint`、`check-budgets --layer attention` 均 rc=0。
