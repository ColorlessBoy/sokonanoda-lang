# DSH 右侧「闯关」面板接线撤出：Before / After 证据（#268）

## 结论

`#256 P1`（PR #258）在 DSH 侧栏注册的「闯关」页签已从 `sokonanoda-lang` 撤出：
After 的右侧栏 Start 页只剩内置入口（Workspace files / New terminal / More tools），
没有「闯关」；两条只读路由也从「注册但 owner-only（401）」变成「不存在（404）」。
面板方向（多邻国式闯关）移交 `sokonanoda-app` 维护，见 `dsh/plugins/sokonanoda-dsh/README.md`。

## 同一场景、同一视口、同一主题

- 两个**隔离**的 DSH web 实例：各自独立的 `DSH_HOME` 与全新 web profile，无用户数据、
  无第三方插件；同一 1440×900 视口、**浅色**主题、全新浏览器 profile。
- 操作步骤完全相同：`New Session`（Default workspace）→ 打开右侧栏 → `Start`（guide）页。
- **唯一差别**是插件 checkout：
  - **Before**：`origin/main` `264a5701` 的原始插件（白纸黑字在临时 worktree 检出，
    含 `#256 P1` / PR #258 的面板接线）；
  - **After**：本 PR 的 worktree 插件（panel 接线已删）。
- 服务启动方式：`dsh --profile <隔离 profile> --no-open --port <port>`，
  profile 只由 `dsh-base` + `dsh-web-app` + `link:<插件目录>` 组成。

## 证据 1：右侧栏 Start 页的入口（同一场景截图）

| Before（`264a5701`，有「闯关」） | After（本 PR，无「闯关」） |
|---|---|
| ![before](before-main-264a5701.png) | ![after](after-removed.png) |

Before 的 Start 页在「New terminal」与「More tools」之间多一条 **闯关** 入口
（副标题「按课程顺序一关一关做；看单元、关卡与本关进度」）；After 没有这条，
其余入口（Workspace files / New terminal / More tools）不变。

## 证据 2：两条路由的状态探针

同一台机器、同一 token 方式请求（Before 实例端口 3097，After 实例端口 3099）：

| 路由 | Before（`264a5701`） | After（本 PR） |
|---|---|---|
| `GET /sokonanoda-path-data` | **401**（已注册，owner-only 拦截） | **404**（未注册） |
| `GET /sokonanoda-path-view` | **401**（已注册，owner-only 拦截） | **404**（未注册） |

## 保留能力的判据（与面板无关）

- `node dsh/plugins/sokonanoda-dsh/test/run.mjs`：host / client smoke 全绿；client smoke
  仍断言进度卡有「闯关」行（`dslc-path`）、题卡仍有「第 x/y 关」行（`payload.path`），
  proof/goal 卡不受影响。
- `python3 courses/set-theory/knowledge/test_sequential.py`（顺序出题）与
  `test_path_snapshot.py`（只读快照脚本，保留给 app 侧复用）保持通过。
