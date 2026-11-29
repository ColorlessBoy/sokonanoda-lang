# 课堂笔记图解断链修复（#158）Before / After 证据

日期：2026-11-29。本目录是 PR 的证据存档（生成物，不是判据）。
基线：`origin/main` @ `91a4f88cea7f7f810e34eb28526fb61b7d4db121`；After：本 PR 工作树。

## 现象与根因

右栏「课堂笔记」里 `image-elim` 的「像的成员与单调性」裂图。三条叠加：

1. `lib/class-notes-figures.mjs` 的 `NOTE_FIGURES` 没有 `image-elim`，`docs/figures/`
   也没有 `thm-tikz-image-mono.png` ⇒ `/sokonanoda-notes-asset?path=thm-tikz-image-mono.png`
   404；
2. 账本里的旧 figure（旧 schema，没有 `file` 字段）读出来原样使用，
   `upsertKnowledgeCard` 只在「再次看到该卡」时覆盖 ⇒ 不再出现的卡永久留死链；
3. 门禁缺口：没有「白名单每个文件都在」「账本里每个 figure 都能 200」的断言，
   死链没人拦。

## 判据（本 PR 跑过的命令）

```bash
cd dsh/plugins/sokonanoda-dsh && node test/run.mjs   # host 48 / client 47 全 PASS
python3 scripts/docs-lint.py                         # 活文档预算等全绿
```

## Before / After 截图

同一份**真账本副本**（`~/.dsh/state/sokonanoda-dsh/notes/set-theory.json`，其中
`image-elim` 是旧 schema 的 stale figure）、同一份插件 Host 半（真实 `apply()` + 真实的
`/sokonanoda-notes-view` / `/sokonanoda-notes-asset` 路由，由 `capture.mjs` 用测试同款
mock Host 装配）、同一截几何（640×1200、deviceScaleFactor 2、亮色、整张
`#note-image-elim` 卡片）：

| Before（`origin/main` @ 91a4f88c） | After（本 PR） |
|---|---|
| ![before](before.png) | ![after](after.png) |

- Before：`NOTE_FIGURES` 不含该文件 ⇒ asset 路由 404，页面是破图标 + alt 文本，
  图注仍显示「像的成员与单调性」；`img.naturalWidth = 0`、渲染高度 22.7px。
- After：读账本时按当前白名单重建 `figures` + 白名单补上该 PNG ⇒ 同一 `src` 返回
  `200 image/png`；`img.naturalWidth = 1147`，TikZ 图 548×281 正常显示。

## 反向验证（新门禁真的会拦）

两条 mutation，都在真插件目录里做、跑完立即恢复；恢复后 `node test/run.mjs` 全绿：

1. **删掉 `docs/figures/thm-tikz-image-mono.png`（保留映射）** ⇒ 2 条红：
   `class-notes figures: image-elim is mapped and every whitelisted file exists as a real PNG`
   （白名单文件缺失）与 `GET /sokonanoda-notes*: every figure of a legacy ledger is served as image/png (#158)`
   （路由 200 断言）。
2. **删掉 `NOTE_FIGURES['image-elim']`（保留 PNG）** ⇒ 3 条新门禁全红：白名单断言、
   `readLedger` 迁移断言、旧账本走 asset 路由 200 断言。

## 采图怎么复现

`capture.mjs` 用真实插件代码装配 mock Host（与 `test/host.test.mjs` 的 `captureHost`
同形），起真 HTTP server 后用 Chrome CDP 截图；Before/After 只换插件目录、账本与
视口完全一致：

```bash
# Before 插件：从基线 commit 取出一份未修复的插件
git archive 91a4f88cea7f7f810e34eb28526fb61b7d4db121 \
  dsh/plugins/sokonanoda-dsh | tar -x -C /tmp/notes-before
# 同一账本、同一几何，各截一张
node reports/2026-11-29-notes-figure-404/capture.mjs /tmp/notes-before/dsh/plugins/sokonanoda-dsh \
  ~/.dsh/state/sokonanoda-dsh/notes/set-theory.json /tmp/before.png
node reports/2026-11-29-notes-figure-404/capture.mjs dsh/plugins/sokonanoda-dsh \
  ~/.dsh/state/sokonanoda-dsh/notes/set-theory.json /tmp/after.png
```

（`capture.mjs` 依赖 macOS 本机 Chrome：`/Applications/Google Chrome.app`；截图裁剪为
`#note-image-elim` 整卡 + 8px padding，Before 与 After 的裁剪坐标由同一 DOM 量出。）
