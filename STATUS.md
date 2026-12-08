## 当前快照（2026-12-08 · #256 P1：右侧栏闯关面板）

右侧栏默认页改为「闯关」：Host 新增只读 `/sokonanoda-path-data`、`/sokonanoda-path-view`；`path_snapshot.py` 从题库与 `quiz/` 状态生成快照，`path-view.html` 渲染章节、S 形关卡、进度环、锁、宝箱与详情；「继续做题」复制口令。DSH 默认 `orderMode=sequential`，题卡带关卡进度，`adaptive` 可回滚。

`test_sequential` 26 PASS、`test_path_snapshot` 20 PASS、插件 host 59 + client 55；set-theory 课程门禁 258 目标 / 2191 checked，0 rejected、0 open；`validate`、`text_lint`、`notation-lint`、`docs-lint`、`budgets`、`check-site`、dataset `--check` 均 rc=0。

## 当前快照（2026-12-08 · #256 P0：顺序出题路径）

新增 `courses/set-theory/knowledge/learning_path.py`，按题库出现顺序切单元与关卡（`params.path.levelSize`，默认 5），进度由 `history`/`skipped` 派生，不新增游标。`engine.py next --order-mode sequential` 绕开校准/教学/primer/探针/代码题，`decision.path` 输出单元、关卡与题号进度；切模式时丢弃不在当前关卡的旧 `issued_qid`，`adaptive` 保持原算法。

`test_sequential.py` 22 checks、`engine.py selftest` 63 PASS、`validate`、`coverage`（457 绿 / 0 红）、`check-budgets --layer attention` 均 rc=0；P1 未开工。

## 当前快照（2026-12-07 · deep-ledger 周更修复：补 debug CLI）

`deep-ledger.yml` 的构建步只建 release，而 G-83 复现件要 `target/debug/sokonanoda` ⇒ 定时深跑从 2026-10-04 起连续 10 周红（最后 run 47719459600，唯一硬错是 G-83「环境异常」）。构建步补 `cargo build -p sokonanoda-cli --locked`，与 `ci.yml` 的 ledger job 同口径；两处加交叉注释。G-83 全量复现件本机跑出 `开放 899｜顶≡底 899｜顶≠底 0`（exit 1，约 10 分钟）。

`gap.py selftest`、`check-ci-wiring.py --layer coverage` 与 `--selftest`、`docs-lint`、`check-budgets --layer attention`、`check-site`、`style_lint --selftest` 与新增散文抽检均 rc=0。`gap.py check --strict` 本机 4 条环境异常（后台 shell 的 PATH 没有 cargo，G-09/G-35/G-50/G-86），与本次改动无关；CI 日志里唯一的红项是 G-83。
