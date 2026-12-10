## 当前快照（2026-12-10 · #267 重放四块）

按 #267 重放：① **闯关 V3**（过关门槛+错题重出）；② **进度卡闯关行**（`buildProgressCardPayload.path`+`dslc-path`）；③ **内容版本快照+预检 `--qid`**（`learn/snapshot.py`、qid 校验/未知 exit 3、插件对账 fail-open）；④ **vibe proof 快路径**（中文证明步→判卷→proof/goal 卡）。本仓库无 `learn/` 后端。

判据：engine/test_sequential/test_path_snapshot、lesson-preflight --selftest、插件 run.mjs、docs-lint/status-lint rc=0；vibe e2e 通过。

## 当前快照（2026-12-11 · 撤出 DSH 右侧「闯关」面板接线，#268）

#268 把 #256 P1 的右侧栏面板接线撤出本仓（移交 `sokonanoda-app`）：删 client 的 path tab / 自动打开、host 的 `/sokonanoda-path*` 路由与 handler、`lib/path-*`、`pathCourse` 及对应测试；保留顺序出题、聊天卡片、题卡与进度卡的「闯关」行，课程侧 `path_snapshot.py` 留作只读快照 API。`node dsh/plugins/sokonanoda-dsh/test/run.mjs`、`docs-lint`、`status-lint` rc=0；无 `.sokonanoda` 改动。

## 当前快照（2026-12-11 · M7 收口后的 208 单元）

#277 把 M7-C（实数层积分与 Newton–Leibniz）的单元203–208、`lib.RealIntegral` 与 `lib.RealNewtonLeibniz` 合入 main：分析课从 202/1174 变为 208/1201，数据集总计 331/2177；#186–#188 全部关闭。全仓读数按 `manifest.json`、`course.json` 与课程门禁实测回写。

分析课门禁 rc=0（208 单元 / 583 目标 / 6032 checked、0 rejected / 0 solutions_open / 0 lib_open），`build.py --check`、`notation-lint`、`docs-lint`、`status-lint`、`check-budgets`、`check-site` 均 rc=0；无 `.sokonanoda` 改动。
