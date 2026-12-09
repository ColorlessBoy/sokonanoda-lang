## 当前快照（2026-12-09 · G-58/G-74 旧边界表述清理（第二批））

单元 6、16、19、28、33、34、43、55–57 的旧边界注释按 0.81.0 的实际能力回写。G-74 已修（`Classical.em` 可用），G-58 已修（`Bool.rec.{1}` 能造判别谓词）。只改注释，不动声明、练习与答案；同步 knowledge 数据的 source 行号，重建 dataset（2135 题 / 321 单元），`--check` 干净。

set-theory 258 目标 / 2191 checked、analysis 556 目标 / 5670 checked，均 0 rejected / 0 solutions_open / 0 lib_open；`notation-lint`、`docs-lint`、`status-lint`、`budgets`、`check-site`、dataset `--check` 均 rc=0；`style_lint` 新增 0 处。

## 当前快照（2026-12-09 · G-56/G-58/G-74 旧边界表述清理）

课程源里「本语言没有 `Acc`」一类旧说法已随 G-56/G-58 修复过期，本轮回写 `lib/Order`、`lib/ZF`、`lib/Ordinal` 与单元⑭㊶ 的文件头/提示；单元㊶ 的「良基归纳证不出来」改为「可用 `Classical.em` 做古典证明（G-74 已修），或走 `Acc` 版（单元106）」，不再把可证命题写成边界。只改注释，不动声明与练习；`build.py` 重算 2135 道题 / 321 单元，`--check` 干净。

analysis 课程门禁 556 目标 / 5670 checked、set-theory 258 目标 / 2191 checked，均 0 rejected / 0 solutions_open / 0 lib_open；`notation-lint` 两门课 rc=0，`docs-lint` rc=0；`style_lint` 对修改文件新增 0 处（基线 22 → 21，目录本身仍有既有项）。

## 当前快照（2026-12-08 · #256 P1：右侧栏闯关面板）

右侧栏默认页改为「闯关」：Host 新增只读 `/sokonanoda-path-data`、`/sokonanoda-path-view`；`path_snapshot.py` 从题库与 `quiz/` 状态生成快照，`path-view.html` 渲染章节、S 形关卡、进度环、锁、宝箱与详情；「继续做题」复制口令。DSH 默认 `orderMode=sequential`，题卡带关卡进度，`adaptive` 可回滚。

`test_sequential` 26 PASS、`test_path_snapshot` 20 PASS、插件 host 59 + client 55；set-theory 课程门禁 258 目标 / 2191 checked，0 rejected、0 open；`validate`、`text_lint`、`notation-lint`、`docs-lint`、`budgets`、`check-site`、dataset `--check` 均 rc=0。

