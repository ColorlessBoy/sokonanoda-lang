# 课堂笔记结构化导航（方案 A）：Before / After 证据（#159）

## 结论

同一份账本（20 个知识点 / 7 个章节 / 14 道做过的题 / 3 道进易错 / 4 条今天复习）、
同一 900×1200 视口与 390×900 窄屏、浅色主题、同一 `/sokonanoda-notes-view` 路由；
只换 `lib/class-notes-view.mjs` 的渲染代码：

| | Before（`91a4f88c`，owner 分支 `bc505ab5` 之前的 main） | After（本 PR） |
|---|---|---|
| 顶部 | 只有页头，没有导航 | sticky 导航条：章节 chips（带知识点计数）/ 搜索 / 只看有错题 / 今天更新 / 目录 / 显示 N/M |
| 结构 | 一个大 `<main>` 顺序平铺 20 个 `<article>` | 7 个 `<section data-chapter>` 分组，章头 `N 个知识点 · M 题 · K 错` + 折叠；目录（章 → 笔记）抽屉 |
| 每条笔记 | 无复习元信息 | 加「上次复习 …（· N 道进易错）」小字 |
| 窄屏 | 长单列，无导航手段 | chips / 搜索 / 开关换行成 4 行，无横向溢出 |
| Markdown 导出 | 直接正文 | 先 `## 目录`（章 → 笔记两级），再正文 |

## 证据

### 1. 900 px：平铺 vs 导航 + 分组

| Before（`before-900.png`） | After（`after-900.png`） |
|---|---|
| ![before](before-900.png) | ![after](after-900.png) |

Before 只能从头往下滚；After 的导航条常驻，章节分组带统计，且每条笔记标出「上次复习」。
两侧账本完全相同（页头 `20 个知识点 · 14 道做过的题 · 3 道进易错` 一致）。

### 2. 390 px：窄屏导航换行

| Before（`before-390.png`） | After（`after-390.png`） |
|---|---|
| ![before mobile](before-390.png) | ![after mobile](after-390.png) |

After 窄屏下 chips 换两行、搜索占满一行、开关与「目录」一行；`scrollWidth <= innerWidth`。

### 3. After 的交互态（点击 ⇒ 可见结果，全部由真 DOM 断言）

| 状态 | 截图 | 断言（`after-verify.json`） |
|---|---|---|
| 章节 chip `I.2` | ![filter](after-filter-I2.png) | 仅 I.2 组可见，其余 6 组 `hidden`；计数 `显示 6 / 20` |
| 只看有错题 | ![mistake](after-mistake.png) | 可见 3 条 = 账本 mistakes 总数；每条 `data-has-mistake=1` |
| 今天更新 | ![today](after-today.png) | 可见 4 条 = `lastSeenAt` 落在本地今天的笔记数 |
| 搜索「单射」 | ![search](after-search.png) | 命中含 `单射` 的笔记（含 `injective` 卡），计数行同步 |
| 目录抽屉 | ![toc](after-toc.png) | 27 个链接 = 7 章 + 20 笔记；章行带计数 |
| 目录跳转 | ![jump](after-toc-jump.png) | 跳转后笔记标题 `top=90px` > 导航 `bottom=78px`（不被 sticky 条挡住） |
| 折叠 I.1 | ![collapsed](after-collapsed-I1.png) | 该章 body `display:none`，笔记仍在 DOM（筛选状态不丢） |
| 滚动 700px | ![scrolled](after-scrolled.png) | 导航 `top=0`（sticky 生效）、「回到顶部」出现 |

### 4. 原始读数

- `before-verify.json` / `after-verify.json`：两侧每一步的 DOM 状态（分组可见性、
  `data-*` 属性、计数文案、TOC 链接数、`navTop`、横向溢出）与断言结果（failures = 0）。

## 环境与流程

- DeepSeek Harness `0.2.3-alpha.2`；两个**互不影响真机 profile** 的隔离实例：
  - Before：`DSH_HOME=/tmp/nav-ev/home-before`、`SOKO_DSH_DATA=/tmp/nav-ev/data-before`、
    端口 3972，插件来自 `91a4f88c`（main）的 `dsh/plugins/sokonanoda-dsh`；
  - After：`DSH_HOME=/tmp/nav-ev/home-after`、`SOKO_DSH_DATA=/tmp/nav-ev/data-after`、
    端口 3971，插件 symlink 到本分支工作区。
  - 两侧 `courses/` 都指向本仓库（同一题库），启动时插件用同一份 `quiz/default.json`
    `history` 对账出同一份笔记账本（两边的 `notes/set-theory.json` 逐字节同源）。
- 账本内容**只用公开数据**：知识卡 / 题目取自 `courses/set-theory/knowledge/data`，
  复习历史与时间戳是**合成长种子**；没有使用真实做题记录（README 的隐私边界）。
- headless Chrome 158 走 CDP：两侧各自打开
  `/?token=…` 建立 owner 信任后加载 `/sokonanoda-notes-view`（即右栏 iframe 的 body），
  再逐态 `Runtime.evaluate` 点击真 DOM 元素、`Page.captureScreenshot` 截图。
- 局限：截图是**该路由页本身**（右栏 iframe 内容），不含 DSH 外壳/侧栏边框；
  导航与笔记的显示逻辑全在页面内，两侧条件完全一致。

## 复跑

```bash
node dsh/plugins/sokonanoda-dsh/test/run.mjs        # 49 host + 47 client smoke，含本页导航的 4 条新判据
```

`after-verify.json` 里的 `failures: []` 是上述点击断言的机器读数；复现浏览器证据需要
两个隔离 DSH Web 实例（上一节的环境变量）与 CDP 驱动的 headless Chrome。
