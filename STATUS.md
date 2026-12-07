## 当前快照（2026-12-08 · #256 P0：顺序出题路径）

新增 `courses/set-theory/knowledge/learning_path.py`，按题库出现顺序把单元切成关卡（`params.path.levelSize`，默认 5），进度由 `history`/`skipped` 派生，不新增游标。`engine.py next --order-mode sequential` 在顺序模式下绕开校准/教学/primer/探针/代码题；`decision.path` 输出单元/关卡/题号进度；切模式时丢弃不在当前关卡的旧 `issued_qid`，`adaptive` 保持原算法。独立判据 `test_sequential.py` 与 `engine.py selftest` 的 `sequential-*` 用例覆盖路径切分、顺序出题、关卡推进、模式切换、错题复看与 CLI 往返。

`test_sequential.py`（22 checks，0 failed）、`engine.py selftest`（63 PASS）、`validate`、`coverage`（457 绿 / 0 红，GREEN）、`check-budgets --layer attention` 均 rc=0。P1（闯关面板、卡片进度、DSH 与飞书共用进度）未开工。

## 当前快照（2026-12-07 · deep-ledger 周更修复：补 debug CLI）

`deep-ledger.yml` 的构建步只建 release，而 G-83 复现件要 `target/debug/sokonanoda` ⇒ 定时深跑从 2026-10-04 起连续 10 周红（最后 run 47719459600，唯一硬错是 G-83「环境异常」）。构建步补 `cargo build -p sokonanoda-cli --locked`，与 `ci.yml` 的 ledger job 同口径；两处加交叉注释。G-83 全量复现件本机跑出 `开放 899｜顶≡底 899｜顶≠底 0`（exit 1，约 10 分钟）。

`gap.py selftest`、`check-ci-wiring.py --layer coverage` 与 `--selftest`、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site`、`style_lint --selftest` 与新增散文抽检均 rc=0。`gap.py check --strict` 本机 4 条环境异常（后台 shell 的 PATH 没有 cargo，G-09/G-35/G-50/G-86），与本次改动无关；CI 日志里唯一的红项是 G-83。

## 当前快照（2026-12-07 · DSH 课堂笔记远程 401 修复（#249））

课堂笔记在隧道 / LAN 页面改用 `/remote` 通道：iframe 指向 `/remote/sokonanoda-notes-view?remote=1`，页内 meta 轮询与图解改文档相对路径；本地环回仍走根绝对路径。新增 host 相对 / 绝对资源与 `?remote=1` 路由断言、client 远程 iframe 断言。

`node dsh/plugins/sokonanoda-dsh/test/run.mjs`（host 53 / client 53，0 failed）、`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site`、`style_lint`（新散文抽检）均 rc=0。
