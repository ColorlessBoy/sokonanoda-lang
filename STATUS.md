## 当前快照（2026-12-09 · G-56/G-58/G-74 旧边界表述清理）

课程源里「本语言没有 `Acc`」一类旧说法已随 G-56/G-58 修复过期，本轮回写 `lib/Order`、`lib/ZF`、`lib/Ordinal` 与单元⑭㊶ 的文件头/提示；单元㊶ 的「良基归纳证不出来」改为「可用 `Classical.em` 做古典证明（G-74 已修），或走 `Acc` 版（单元106）」，不再把可证命题写成边界。只改注释，不动声明与练习；`build.py` 重算 2135 道题 / 321 单元，`--check` 干净。

analysis 课程门禁 556 目标 / 5670 checked、set-theory 258 目标 / 2191 checked，均 0 rejected / 0 solutions_open / 0 lib_open；`notation-lint` 两门课 rc=0，`docs-lint` rc=0；`style_lint` 对修改文件新增 0 处（基线 22 → 21，目录本身仍有既有项）。

## 当前快照（2026-12-08 · #256 P1：右侧栏闯关面板）

右侧栏默认页改为「闯关」：Host 新增只读 `/sokonanoda-path-data`、`/sokonanoda-path-view`；`path_snapshot.py` 从题库与 `quiz/` 状态生成快照，`path-view.html` 渲染章节、S 形关卡、进度环、锁、宝箱与详情；「继续做题」复制口令。DSH 默认 `orderMode=sequential`，题卡带关卡进度，`adaptive` 可回滚。

`test_sequential` 26 PASS、`test_path_snapshot` 20 PASS、插件 host 59 + client 55；set-theory 课程门禁 258 目标 / 2191 checked，0 rejected、0 open；`validate`、`text_lint`、`notation-lint`、`docs-lint`、`budgets`、`check-site`、dataset `--check` 均 rc=0。

## 当前快照（2026-12-08 · #256 P0：顺序出题路径）

新增 `courses/set-theory/knowledge/learning_path.py`，按题库出现顺序切单元与关卡（`params.path.levelSize`，默认 5），进度由 `history`/`skipped` 派生，不新增游标。`engine.py next --order-mode sequential` 绕开校准/教学/primer/探针/代码题，`decision.path` 输出单元、关卡与题号进度；切模式时丢弃不在当前关卡的旧 `issued_qid`，`adaptive` 保持原算法。

`test_sequential.py` 22 checks、`engine.py selftest` 63 PASS、`validate`、`coverage`（457 绿 / 0 红）、`check-budgets --layer attention` 均 rc=0；P1 未开工。
