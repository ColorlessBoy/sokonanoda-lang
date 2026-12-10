## 当前快照（2026-12-11 · main 清理复核：#269 已知红 / 读数 / 归属）

`#269` 复核：第 1 项已由 #279 落地（插件测试 host 55 + client 53 绿、两条 `/sokonanoda-path-*` 路由不再注册）。第 3 项两处已知红在现行 main 上已不复现：`courses/exercise-dataset/build.py --check` rc=0（4 文件 clean）、`courses/set-theory/tools/check.py` rc=0（258 目标 / 2191 checked / 0 rejected）。第 4 项在 `origin/main`（`cfed508a`）干净 checkout 复核：`queue-frozen-proof b256cc2b` 与 `check-guard-bite --check --all` 均 rc=0，冻结台账无 `patch_id` 失真；`check-queue-integrity` 的 pass 证明改钉主工作树队列单点，链接工作树不再假红。

读数（现跑）：题库 1938 / KP 457（可服务 1929）· 数据集 331 单元 / 2177 题 · 分析课 208 单元 / 1201 题 · 插件 host 55 + client 53。课堂笔记：本仓唯一实现、页签不注册 ⇒ 无重复（README / `class-notes-design.md` 已写明）。第 6 项 PNG 13 张均已跟踪；远程分支清理待 owner 授权。`docs-lint` / `status-lint` rc=0。

## 当前快照（2026-12-11 · 撤出 DSH 右侧「闯关」面板接线，#268）

#268 把 #256 P1 的右侧栏面板接线撤出本仓（移交 `sokonanoda-app`）：删 client 的 path tab / 自动打开、host 的 `/sokonanoda-path*` 路由与 handler、`lib/path-*`、`pathCourse` 及对应测试；保留顺序出题、聊天卡片、题卡与进度卡的「闯关」行，课程侧 `path_snapshot.py` 留作只读快照 API。`node dsh/plugins/sokonanoda-dsh/test/run.mjs`、`docs-lint`、`status-lint` rc=0；无 `.sokonanoda` 改动。

## 当前快照（2026-12-10 · #267 重放四块）

按 #267 重放：① **闯关 V3**（过关门槛+错题重出）；② **进度卡闯关行**（`buildProgressCardPayload.path`+`dslc-path`）；③ **内容版本快照+预检 `--qid`**（`learn/snapshot.py`、qid 校验/未知 exit 3、插件对账 fail-open）；④ **vibe proof 快路径**（中文证明步→判卷→proof/goal 卡）。本仓库无 `learn/` 后端。

判据：engine/test_sequential/test_path_snapshot、lesson-preflight --selftest、插件 run.mjs、docs-lint/status-lint rc=0；vibe e2e 通过。
