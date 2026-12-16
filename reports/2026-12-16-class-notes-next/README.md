# 课堂笔记下一轮（#160）：Before / After 证据（2026-12-16）

## 结论

同一份账本（13 个知识点 / 7 个章节 / 10 道做过的题 / 1 道进易错 / 6 条该复习）、
同一浅色主题、同一组路由；Before = `origin/main` `a3fd2ddc` 的紧凑页
（`lib/class-notes-view.mjs` 701 行版本），After = 本分支代码提交 `661a3f30`
（全页两栏 + 复习视角 + 搜索升级 + 导出/打印/降级；证据另见 PR）。

| 能力 | Before（`a3fd2ddc`） | After（`661a3f30`） |
|---|---|---|
| 版式 | 单列平铺；宽屏下正文铺满、无目录列 | `?layout=full`：左目录 sticky（≥880px）+ 右正文两栏；<880px 单列 + 目录抽屉 |
| 当前条目 | 无 | sticky 标题（章 + 标题）+ `上一条 / 下一条` + `j / k`；目录当前项高亮 |
| 筛选状态 | 只在内存；刷新即丢（`显示 N / M`） | 写进 URL（`view/chapter/mistake/today/q`，保留 `layout/remote`），刷新保持；chips 实时计数 |
| 搜索 | `textContent` 整段匹配（页面文案「要点」也命中 13 条） | 只匹配笔记自身文本；`<mark>` 高亮；`命中 N 条`；空结果框 + 最近建议；`/`、`Esc` |
| 复习 | 无入口；`lastSeenAt` 只显示为「上次复习」 | 页头 `笔记 \| 复习 N`；队列 = 未消错题 → ≥3 天没见（今天接触不排，上限 12）；点条目回笔记锚点并闪烁；无存储 |
| 导出 | 只有 `GET /sokonanoda-notes.md` 整本 | 每条「复制」；`导出当前（N 条）` 跟随筛选，`导出全部（N 条）` 恒全量；`download=1` 仅加 attachment；无筛选输出逐字节不变 |
| 打印 | 无按钮、无 `@media print`：导航条仍在打印流 | `打印` 按钮；打印时隐藏导航/目录/sticky/复制/导出/按钮，展开折叠章节，笔记单列保留 |
| 图解降级 | 缺图/加载失败就是破图或空白 | 缺 src 渲染「图解缺失」；运行期 `onerror` 占位「图解加载失败」；`<img>` 带 `width/height`，跳锚点不因懒加载位移 |
| 入口 | 右栏 page tab 已默认不注册，无入口 | 左栏 `sidebar.panellist`「课堂笔记」+ 主区 `main` 面板（iframe `?layout=full`）；**不恢复右栏 tab**（client smoke 断言，见下） |

## 证据

全部截图由 `capture.mjs` 驱动 headless Chrome 在真实路由页上产出：Before/After 各起一个
`serve.mjs`，挂真实插件的 `apply()`（四条 `/sokonanoda-notes*` 路由 + 真渲染器 + 真账本），
只替换插件代码目录；`fixture.mjs` 生成同一份公开数据账本。点击均为真实 DOM `.click()` /
键盘事件，读数写进 `before-verify.json` / `after-verify.json`。

### 1. 1440×900：紧凑单列 vs 全页两栏

| Before（`before-1440.png`） | After（`after-1440.png`） |
|---|---|
| ![before 1440](before-1440.png) | ![after 1440](after-1440.png) |

After 左列目录（sticky，章 → 笔记，当前项高亮），右列正文；页头有 `笔记 / 复习 6`、
`导出当前（13 条） / 导出全部（13 条） / 打印`；正文顶部是 sticky 标题
`析取消去 · Or.elim` 与 `上一条 / 下一条`。两侧页头读数相同：
`13 个知识点 · 10 道做过的题 · 1 道进易错`。`after-verify.json` 断言 `.cn-shell`
`display:grid`、`#cn-toc` `position:sticky`、13 条笔记 / 7 组可见。

### 2. 900×1200：同视口对照

| Before（`before-900.png`） | After（`after-900.png`） |
|---|---|
| ![before 900](before-900.png) | ![after 900](after-900.png) |

900px 仍在 ≥880 断点内：After 保持两栏，Before 是单列长页。Before 的「上次复习」在 After
里统一为「最近接触」（`data-updated` 仍取 `lastSeenAt`）。

### 3. 1024×768：常规桌面

![after 1024](after-1024.png)

`after-1024.png`：两栏、无横向溢出（`scrollWidth <= innerWidth`）；目录常驻，不需要点开。

### 4. 章节筛选：URL 状态 + 刷新保持 + 导出跟随

| Before 点 `I.2`（`before-filter-I2.png`） | After 点 `I.2`（`after-filter-I2.png`） |
|---|---|
| ![before filter](before-filter-I2.png) | ![after filter](after-filter-I2.png) |

- Before：点芯片后可见 4 条（I.2），但 `location` 仍是 `/sokonanoda-notes-view`；
  **刷新后回到 13 条**（`before-verify.json` → `filter-I2-reload.lost = true`）。
- After：可见 4 条 / 7 组只剩 I.2 组，计数 `显示 4 / 13`，URL 变
  `?layout=full&chapter=I.2`；**刷新后仍 4 条**（`filter-I2-reload.visibleIds` 一致）。
  导出链接同步为 `sokonanoda-notes.md?chapter=I.2&download=1`；`after-verify.json`
  断言该链接返回 `attachment` 且正文 `## ` 节点数 − `## 目录` = 可见条数（4）。

### 5. 搜索：「要点」不再误命中；无结果有出口

| Before 搜「要点」（`before-search-chrome.png`） | After 搜「要点」（`after-search-chrome.png`） |
|---|---|
| ![before search chrome](before-search-chrome.png) | ![after search chrome](after-search-chrome.png) |

- Before：`textContent` 搜索把「要点」这个分节标题当正文 → **命中 13 条**。
- After：只搜笔记自身文本 → **0 条**，无结果框「没有匹配「要点」的笔记（0 条）。」；
  `命中 0 条`、导出当前 0 条，sticky 标题条隐藏（不悬浮空条）。

| Before 搜「zzzz」（`before-search-empty.png`） | After 搜「injetive」（`after-search-typo.png`） |
|---|---|
| ![before search empty](before-search-empty.png) | ![after search typo](after-search-typo.png) |

- Before 空结果只有 `显示 0 / 13`，没有任何下一步提示。
- After 空结果框 + 最近建议：共享 bigram 命中率排序，错字 `injetive` 的首位是
  `单射 · Injective`；真正无相似项的 `zzzz` 只给「没有匹配「zzzz」的笔记（0 条）。」，
  不硬凑建议（`search-none.nearest = []`）。
- 命中态见下节 `after-search.png`：`injective` 命中 2 条、`<mark>` 4 处、
  chips 实时计数（`全部 2` / `I.2 1` / `II.1 1`…）、`命中 2 条`、
  导出当前 `sokonanoda-notes.md?q=injective&download=1`（返回 2 条笔记 + 目录）。

### 6. 复习视角：推导队列、点条目回笔记

| 复习 tab（`after-review.png`，1024×768） | 点首条回笔记（`after-review-jump.png`） |
|---|---|
| ![review](after-review.png) | ![review jump](after-review-jump.png) |

- 页头 `复习 6`；规则行原文：「还错着的题优先（未消错题）；≥3 天没见的笔记；今天已接触
  过的不排队；最多 12 条。点条目回到对应笔记。」队列 = 1 条未消错题
  （`整数 · Int = Quot intRel`，`还错着 · 1 道未消`，4 天前答错）+ 5 条 ≥3 天没见
  （`rat-quotient` 10 天、`rat-order` 10 天、`rel` 8 天、`or-elim` 5 天、`set-ext`
  3 天）；今天刚接触的 `injective` 不排。
- 点「整数 · Int = Quot intRel」：切回笔记视图、清掉 `view`，目标滚到 sticky 标题下
  `top = 171px`（`> nav 115px`，`review-jump-arrived = true`）、带蓝色闪烁框、
  sticky 标题与目录当前项都是该条；URL 回到 `?layout=full`。`?view=review` 深链可直达。

### 7. sticky 标题 + `j` / `k` / 上一条下一条

| 初始 | `j` 后 | `下一步` 后 |
|---|---|---|
| `析取消去 · Or.elim` | `集合相等 · Set.ext` | `关系 · Rel` |

`after-sticky-next.png` 为 `下一步` 后的状态；随后 `k` 回到 `集合相等 · Set.ext`
（`sticky-back.afterK`）——此前 IntersectionObserver 在平滑滚动经过中间条目时会把当前
条目带偏，本分支换成确定性 scroll-spy（`refreshCurrentByScroll` + 跳转时 `holdCurrent`），
`after-verify.json` 的 `sticky-next` / `sticky-back` 断言全绿。

### 8. 导出 / 复制 / 打印

| 复制单条（`after-copy.png`） | 打印态（`after-print.png`，print media） |
|---|---|
| ![copy](after-copy.png) | ![print](after-print.png) |

- 复制：点 `单射 · Injective` 的「复制」→ 按钮变「已复制」（`after-verify.json` →
  `copy.done = true`）；剪贴板不可用时显示「复制失败」，不假装成功。
- 导出：`导出全部（13 条）` → `/sokonanoda-notes.md?download=1` = `## 目录` + 13 条笔记；
  不带 query 的 `/sokonanoda-notes.md` 无 `Content-Disposition` 且与旧输出逐字节一致
  （host 测试也钉住「无 query 恒等」与「页面/导出判据一致」）。
- 打印：Before 没有打印按钮、没有 `@media print` 规则，打印媒体下 `#cn-nav` 仍
  `display:block`、13 条笔记照排（`before-print.png` / `before-verify.json → print`）。
  After 打印媒体下 `#cn-nav` / `#cn-toc` / sticky / 导出 / 打印 / 复制按钮全部
  `display:none`，`.cn-shell` 变 `block`，13 条笔记保留、单列、`break-inside:avoid`
  （`after-verify.json → print`）。

### 9. 图解加载失败降级

| 正常（`after-1440.png` 下半 / `before-900.png`） | 阻断 asset 路由（`after-figure-broken.png`） |
|---|---|
| ![normal](before-900.png) | ![broken](after-figure-broken.png) |

`capture.mjs` 用 CDP `Network.setBlockedURLs(['*sokonanoda-notes-asset*'])` 后重载：
两张图解的 `<img>` 收到 `error` → 换成虚线框占位「图解加载失败：<alt>」+ 保留图题，
页面里不残留 `complete && naturalWidth === 0` 的破图（`after-verify.json → figure-broken`）。
Before 没有这套占位逻辑；`after-1440.png` / `after-900.png` 的正常图解带
`width="1128" height="626"`（set-ext）/ `width="1128" height="600"`（injective），
保留宽高比——首次加宽高前实测「复习跳转」会因懒加载图片撑开内容而停在 `top=812px`，
补齐后稳定 `top=171px`。

### 10. 390×900 窄屏：单列 + 目录抽屉

| Before（`before-390.png`） | After（`after-390.png`） | After 点「目录」（`after-390-toc.png`） |
|---|---|---|
| ![before 390](before-390.png) | ![after 390](after-390.png) | ![after 390 toc](after-390-toc.png) |

After 在 <880px 收成单列（`.cn-shell` `display:block`），目录默认收起；点 `目录` 打开
抽屉，`Esc` 关闭；`scrollWidth = innerWidth = 390`，无横向溢出
（`mobile-390` / `mobile-390-toc` 断言）。

### 11. 入口（左栏 + 主区）与深链

截图是笔记路由页本身（与 2026-11-29 方案 A 证据同口径），**不含 DSH 外壳与左栏**；
入口与外壳内行为由 `test/client.smoke.cjs` 的 3 条新判据钉住：

- `main` 槽注册（`key = 'sokonanoda-notes'`）+ `sidebar.panellist` 注册
  （`id = 'sokonanoda-notes'`、`order = 20`、`label = 课堂笔记`、SVG 图标）；
- 全页 iframe `src` 指向 `/sokonanoda-notes-view?layout=full`（远程页走 `/remote` 前缀 +
  `&remote=1`），`title = 课堂笔记`；
- 缺 `main` 槽 / 无 slots 服务时不抛错（记录并降级，不阻断其它注册）。

## 原始读数

- `before-verify.json`：`desktop-1440` / `desktop-900` / `search-chrome`（hits=13）/
  `search-empty`（countText=`显示 0 / 13`、noResult=false）/ `filter-I2` /
  `filter-I2-reload`（lost=true）/ `mobile-390` / `print`（nav=block）/ 截图 `before-*.png`。
- `after-verify.json`：20 个状态、56 条断言，`assertions: { passed: true, failures: [] }`；
  含 `filter-I2`、`filter-I2-reload`、`search-en`、`search-chrome`、`search-typo`、
  `search-none`、`review-tab`、`review-jump`、`sticky-next`、`sticky-back`、`copy`、
  `print`、`figure-broken`、`mobile-390`、`mobile-390-toc`、`desktop-900` 等读数，
  截图 `after-*.png`。
- `fixture.json`：本次生成的账本（公开课程卡片/题目 + 合成时间戳与 10 次作答：
  9 对 1 错；2 张图解；生成于 `2026-12-16T03:53:10Z`，两侧共用、逐字节同源）。

## 环境与流程

- 不启动完整 DSH 外壳：`serve.mjs` 用插件 host 测试同形的 fake Cordis 上下文调真实
  `apply()`，把注册的四条 `/sokonanoda-notes*` 路由挂到一个本机 HTTP 端口
  （`127.0.0.1:3981` Before / `3982` After，peer = owner）；页面是插件自己渲染的
  自包含 HTML（无 DSH 静态资源依赖）。因此 **只换插件代码目录** 就能做同账本对照：
  - Before：`git archive origin/main dsh/plugins/sokonanoda-dsh` 解到
    `/tmp/160-before-plugin/sokonanoda-dsh`（`origin/main = a3fd2ddc`）；
  - After：工作区 `dsh/plugins/sokonanoda-dsh`（提交 `661a3f30`）。
- 账本内容**只用公开数据**：知识卡 / 题目来自 `courses/set-theory/knowledge/data`，
  复习历史、时间戳是 `fixture.mjs` 的合成长种子；没有读取或写入真实做题记录。
- 浏览器：`chrome-headless-shell` 147（Playwright 缓存里的
  `chromium_headless_shell-1217`）走 CDP（`--remote-debugging-port=9341`），
  `Emulation.setDeviceMetricsOverride` 切 1440×900 / 1024×768 / 900×1200 / 390×900，
  `Emulation.setEmulatedMedia` 切 print，`Page.captureScreenshot` 截图；
  剪贴板用 `Browser.grantPermissions` 授权后点真「复制」按钮。
- 局限：
  1. 截图是**笔记路由页本身**，不含 DSH 外壳、左栏入口按钮与主区 panel 边框；
     入口注册由上述 client smoke 断言，未在本报告截图里肉眼验证「点左栏 → 主区打开」。
  2. Before 是 `origin/main` 的紧凑页在**相同视口**下的渲染；它在生产里原本装在
     ≈360–460px 右栏里，1440/900 下的 Before 截图是路由页铺满的效果。比较的是版式与
     状态能力（两栏/URL 状态/复习/搜索/导出/打印/降级），不是右栏真实宽度还原。
  3. 账本时间戳相对生成时刻；隔天复跑 `capture.mjs` 会重新生成（「今天」仍是新生成的
     `injective`），不要拿旧 `fixture.json` 对隔天截图。

## 复跑

```bash
# 需要：本机有 Chrome headless shell（脚本顶部 CHROME；macOS arm64 默认用 Playwright 缓存），
# 且工作区能 git archive origin/main；产物写回本目录，约 60s。
node reports/2026-12-16-class-notes-next/capture.mjs
# 期望：CAPTURE OK: all assertions passed（56 条断言），before/after-verify.json failures 为空
```

全量插件测试（#160 的 host/client/proof/preflight；proof 需要与仓库版本匹配的内核
二进制，本机先 `cargo build -p sokonanoda-cli --locked`，CI 的 `gates-fast` 已构建）：

```bash
node dsh/plugins/sokonanoda-dsh/test/run.mjs
# host 74/74 · client smoke 65/65 · proof 15/15 · preflight 4/4
```
