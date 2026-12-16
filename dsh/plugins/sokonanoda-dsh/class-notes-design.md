# 课堂笔记：自动沉淀知识点 / 题目 / 图解的右侧栏闭环

> 2026-12-08（#256 P1）：右侧栏默认 tab 曾换成「闯关」；本文描述的 class-notes tab 与路由保留，但默认不再注册。2026-12-10（#268）：闯关面板整体移出本仓（移交 `sokonanoda-app`），本插件不再注册任何右侧栏面板 tab；class-notes 账本与只读路由保留，仍未默认注册。2026-12-11（#269 复核）：本仓是课堂笔记的**唯一实现**（账本 + 视图 + 四条只读路由）；`sokonanoda-app` 只维护闯关面板、不维护课堂笔记；页签默认不注册 ⇒ 仓内无消费者，复习视图只经 `GET /sokonanoda-notes-view` 对外。2026-12-16（#160）：**不恢复右栏 tab**；入口改为左栏 `sidebar.panellist`「课堂笔记」+ 主区 `main` 面板（iframe 指向 `?layout=full`），并落地本轮 P1–P4（见 §6.2）。

状态：**已实现**（2026-11-27，issue #126）。设计目标只有一个——**聊天是上课，笔记是复习副本**：
看过的知识卡、做过的题、卡片图解自动沉淀，闲聊不进笔记。

## 1. 表面

```text
快路径回复（quiz service）
  → Host: notes.recordReply(payload)
      → 解析 learn_card(kind=knowledge) → upsert notes/<course>.json
      → 读 quiz/*.json 的全部 history → 按标签匹配到已看过的知识卡
  → GET /sokonanoda-notes          JSON 账本（?meta=1 只回 updatedAt/count）
  → GET /sokonanoda-notes-view     自包含 HTML（`?layout=full` 为主区面板用的全页两栏）
  → 左栏「课堂笔记」+ 主区面板（iframe = /sokonanoda-notes-view?layout=full）
  → GET /sokonanoda-notes.md       同一账本的 Markdown（复制/导出；可带筛选与 download=1）
  → GET /sokonanoda-notes-asset?path=<whitelist>.png   图解，白名单 PNG
  → 右栏 page tab kind=sokonanoda-notes（iframe 轮询 updatedAt）
```

启动时也会跑一次 `notes.reconcileHistory()`，补齐插件加载前答过的题。
**只有本地 quiz 回复会写笔记**；模型回复、闲聊、工具结果都不经过 `recordReply`。

## 2. 数据模型

`$DSH_HOME/state/sokonanoda-dsh/notes/<course>.json`（默认课程 `set-theory`）：

```json
{
  "schema": "soko.class-notes/1",
  "version": 2,
  "course": "set-theory",
  "updatedAt": "2026-11-27T15:45:45.000Z",
  "notes": [{
    "id": "injective",
    "chapter": "I.2",
    "title": "单射 · Injective",
    "kicker": "卷 I · I.2 函数",
    "oneLiner": "单射 = 不同输入不会撞到同一个输出。",
    "keyPoints": ["…"],
    "definition": { "lang": "lean", "code": "def Function.Injective …" },
    "questions": [{
      "questionId": "I.2.inj-1", "prompt": "…", "options": ["…"],
      "answer": "A", "chosen": "A", "why": "…", "correct": true, "at": "…"
    }],
    "mistakes": [{ "questionId": "I.2.inj-1", "prompt": "…", "why": "…", "at": "…" }],
    "figures": [{ "id": "injective", "file": "injective.png", "src": "/sokonanoda-notes-asset?path=injective.png" }],
    "sources": [{ "label": "lib/Fun.sokonanoda:78" }],
    "tags": ["function", "injective"],
    "firstSeenAt": "…",
    "lastSeenAt": "…"
  }]
}
```

写入是**原子**的（临时文件 + rename），reader 永远看到完整账本。

**读时迁移**（`NOTES_VERSION = 2`，2026-11-29 / #158）：`figures` 是派生字段，而账本
只会被「再次见到的卡」刷新——不再出现的卡会永久保留旧条目。因此 `readLedger` 按当前
`class-notes-figures.mjs` 白名单重建每个 note 的 `figures`（旧 schema 缺 `file` 的条目、
以及白名单不再服务的文件一律丢弃/替换），并在有变化时把迁移结果原子回写磁盘。这样
白名单是「页面能显示什么」的唯一真相：删图/改映射不会留下裂图。

## 3. 知识卡 → 笔记

- 输入是 quiz service 的原始 chat-completions payload，取
  `choices[0].message.tool_calls[*]` 里 `function.name === "learn_card"` 且
  `arguments.kind === "knowledge"` 的 `payload`。
- 同一张卡再次出现时刷新标题/要点/图解/`lastSeenAt`，不产生重复笔记；
  `firstSeenAt` 与已挂上的题目保留。
- `keyPoints` = `oneLiner` + 各 section 的 `list.items` / `paragraph.text`，去重、截断 12 条；
  表格不塞进要点（避免把复习页变成表格墙）。
- 图解**只**来自 `lib/class-notes-figures.mjs` 的显式映射；没有映射就不显示图。
  读账本时按同一份映射重建（见 §2「读时迁移」），旧条目不会把死链带进页面。

## 4. 题目 → 笔记

- 读 `quiz/` 下**所有** `*.json` 的 `history`（`default.json` + 指纹文件），
  保留每一次作答；跨文件重复行按 `qid|at|choice|correct` 去重。
- `questions` = 每题**最新**一次作答；`mistakes` = 该题**任意一次**错误作答。
  因此「先错后对」的题在 `questions` 里是 ✓，同时仍留在「易错」——复习账本记录
  发生过什么，不是只记最后一次分数。
- 归属规则与 `engine.py explain_for` 一致：知识卡的 `tags` 与题目的 `tags`
  至少有 **2 个共享标签**，或至少 **1 个非通用标签**
  （`function / logic / types / glossary / order` 视为通用）。匹配不到就不进笔记。
- 只匹配**已经看过的卡**（账本里已有的 note）；引擎展示过但还没进笔记的卡不会
  凭空获得题目。
- 每题最多保留 12 条、易错最多 8 条，按 `at` 倒序。

## 5. 路由与信任边界

四条都是 `auth: 'required'` + **owner-only**（非 owner 一律 403），只读 GET/HEAD，
其它方法 405，`cache-control: no-store`：

| 路由 | 作用 | 防护 |
|---|---|---|
| `/sokonanoda-notes` | 账本 JSON；`?meta=1` 只回 `{ok, updatedAt, count}` | 只读 |
| `/sokonanoda-notes-view` | 自包含 HTML（iframe 用） | 文本全部 HTML-escape |
| `/sokonanoda-notes.md` | Markdown 导出 | — |
| `/sokonanoda-notes-asset?path=` | 图解 | 只接受**白名单 basename + `.png`**；`..` / `/` / 非白名单 400/403/404；不允许任意路径 |

远程页面（隧道 / LAN）不改这四条路由契约：客户端把 iframe 指向
`/remote/sokonanoda-notes-view?remote=1`，Host 解析 `remote=1` 后把图解 URL 改成
文档相对路径；页内 meta 轮询也始终用相对路径。本地环回页面仍发根绝对路径，
输出与之前一致。

数据在用户目录，不在仓库；`SOKO_DSH_DATA` 可整体搬走。页面不引用外部资源。

## 6. 右侧栏 page tab

- `ctx.sidebarRightTabs.register({ id: 'sokonanoda-dsh/class-notes', kind: 'sokonanoda-notes',
  guide: [...] })`；body 在 `sidebar.right.pane.tab` 槽，chip title 在
  `sidebar.right.pane.tab.title` 槽。
- body 是一个 same-origin iframe，指向 `/sokonanoda-notes-view`；尺寸用内联样式
  （`flex:1 1 auto`），不依赖 `dslc-*` 外部 CSS 注入。
- **自动出现**：每个页面加载启动一个 1.5s poller（只读 `?meta=1`）。第一次
  `updatedAt` 只作为基线；之后只要账本变化且已有笔记，就 `openTab` 一次，
  并停止自动打开。用户手动关掉后，本页不再抢焦点；刷新页面后重新判断。
  已经打开 notes tab 时只靠 iframe 自己刷新，不抢焦点。
- iframe 内页面每秒 poll `updatedAt`：变化时记住滚动位置并 `location.reload()`；
  同时把父窗口的 `--dsw-alias-*` token 与解析后的 font-family 镜像到 iframe，
  暗色/浅色与字体跟随 DSH，而不是跟随 OS。

### 6.1 页内导航（方案 A，issue #159）

有笔记时页面顶部出现 **sticky 导航条**，正文按 `chapter` 分 `<section>` 并可折叠：

- **章节 chips**（`I.1 …` / `未分章`，带知识点计数）：单选过滤，`notes` 上的
  `data-chapter` 与 `groupNotes()` 归组用同一个值（缺失章节兜底 `未分章`，否则该 chip 空转）。
- **搜索**：即时过滤标题 / 一句话 / 要点 / 题目文本（大小写不敏感）。
- **只看有错题**（`data-has-mistake`）/ **今天更新**（`data-updated`）：后者比较
  `lastSeenAt` 的**本地日历日**（`localDay()`；直接切 ISO 前 10 位是 UTC 日，+08 清晨会错）。
- **目录抽屉**：章 → 笔记两级锚点，`IntersectionObserver` 高亮当前条目；章与笔记带
  `scroll-margin-top`，跳转目标不会被 sticky 条盖住；点击后自动收起。
- **折叠 / 计数**：章头 `N 个知识点 · M 题 · K 错`；筛选后整章无可见笔记 ⇒ 整章隐藏，
  导航显示 `显示 N / M`。另有滚动 >420px 出现的「回到顶部」。
- 过滤判据 `noteMatchesFilters()` 与本地日 `localDay()` 从本模块导出，并由
  `toString()` **原样嵌进 page script** ⇒ host 测试跑的就是浏览器执行的那份代码
  （测试同时断言页面里含这两个函数的源码，防漂移）。
- 样式只用 `var(--cn-*)` token，深浅色与字体跟随宿主；窄屏（≤460px）导航换行，
  无横向溢出。**方案 B**（整页两栏：左目录 + 右正文）在 #160 落地，见 §6.2。

## 6.2 下一轮（#160，2026-12-16）：主区全页两栏 + 复习视角 + 搜索升级 + 导出/降级

拍板见 issue #160 评论（2026-12-16）：**不恢复右栏 tab**；入口 = 左栏
`sidebar.panellist`「课堂笔记」+ 主区 `main` 面板，iframe 指向
`/sokonanoda-notes-view?layout=full`。`layout=full` 时页面是「左目录（sticky，
≥880px）+ 右正文」两栏；<880px 收成单列，目录收进抽屉。默认紧凑页（无 `layout`）
保留，旧链接与旧测试不变；独立实现见 `reports/2026-12-16-class-notes-next/`
（Before = `origin/main` `a3fd2ddc`，After = 本分支；同账本、同主题、同视口）。

- **P1 全页两栏 + URL 状态 + 动效**：`renderNotesHtml(book, { layout: 'full' })`；
  页头视图 tab、导出/打印按钮；筛选/视图写进 query（`view/chapter/mistake/today/q`，
  保留 `layout/remote`），`history.replaceState`，刷新/重开保持；折叠章节与滚动位置
  由 URL 恢复；`prefers-reduced-motion` 时滚动/闪烁直接落位；`--cn-nav-h` 由真实导航
  高度同步（`ResizeObserver` + `fonts.ready` + 每次 `applyFilters`），sticky 标题与
  锚点不被盖住。
- **P2 复习视角**：页头 `笔记 | 复习 N`；`reviewQueueOf(notes, now)` = 未消错题优先
  （`还错着 · K 道未消`，按最近接触升序）→ ≥3 天没见的笔记（`N 天没见`，久者优先）；
  今天已接触的不排；最多 12 条；每条带章节、原因、最近接触。点条目切回笔记、清筛选、
  滚到锚点并闪烁；间距来自 `notesViewOf(note)`，不新增存储。
- **P3 搜索升级**：`searchTextOf(note)` 只含笔记自身文本（标题/一句话/要点/正文/
  定义/题目/易错/来源），不含页面 chrome（「要点」等标签不再误命中）；命中项用
  `<mark class="cn-hl">` 高亮；计数行 `命中 N 条`；空结果框 `#cn-no-result` +
  `nearestNotesOf` 建议（共享字符 bigram 命中率；1 字查询退化为字符命中；0 命中时
  明确「没有匹配」）；chip 计数随当前过滤实时更新；`/` 聚焦搜索、`Esc` 清空/关抽屉、
  输入框内不劫持 `j/k`。
- **P4 导出 / 打印 / 降级 / 健康检查**：每条笔记「复制」写 Markdown（载荷为
  `<script type="application/json" id="cn-note-md">` 的 id→md 映射，按钮反馈
  `已复制/复制失败`）；`导出当前（N 条）` 跟随当前筛选
  （`sokonanoda-notes.md?<filters>&download=1`），`导出全部（N 条）` 恒为全部；
  `download=1` 只加 `Content-Disposition: attachment`，不带筛选的导出与旧输出逐字节
  一致；`打印` 按钮 + `@media print` 隐藏导航/目录/sticky/复制/导出/按钮、展开折叠
  章节、避免单条跨页；图解渲染带 `data-figure-missing`（缺 src 时「图解缺失」）与
  运行期 `onerror` 占位 `图解加载失败`；`<img>` 写 `width/height` 保留宽高比，懒加载
  不会在跳锚点时造成滚动偏移；启动时 `notesHealthWarnings()` 只读体检（重复 id、
  缺章、空题号/题库外题号、图解缺失/越权/不可服务）并 `console.warn`，不删不改账本。
- **实现分工**：视图与纯函数在 `lib/class-notes-view.mjs`（全部经
  `toString()` 或直接调用进入 host 测试）；导出/下载在 `index.js` 的
  `/sokonanoda-notes.md`；入口在 `client.js` 的 `registerClassNotesMain()`。

## 7. 测试

```bash
node dsh/plugins/sokonanoda-dsh/test/run.mjs
```

- Host（74 条）：卡片提取 / 去重 / 更新、`readQuizHistory` 保留错题、最新作答与易错分离、
  HTML/Markdown 渲染、四条路由的 owner/405/越权、图片白名单与 `..`、启动对账、
  快路径知识卡真实落盘；**页内导航**：导航条 / 章节分组与计数 / Markdown 两级目录 /
  章节·错题·搜索·今天更新的筛选隐藏（`noteMatchesFilters` 与页面嵌入源码一致）/
  `localDay` 本地日；**#160**：全页两栏与 URL 状态 / 复习队列规则与渲染 /
  `searchTextOf`·`highlightRanges`·`nearestNotesOf` / 筛选导出与页面判据一致 /
  `download=1` 头 / 打印与复制载荷 / 图解缺 src 与宽高保留 / 健康检查只读。
  浏览器 Before/After 与点击断言见 `reports/2026-11-29-class-notes-nav/`（方案 A）与
  `reports/2026-12-16-class-notes-next/`（#160）。
- Client（65 条）：page type + guide 入口、iframe src/title/CSS、purpose 之外不渲染；
  原有 3 个 fence 层契约不变；**#160**：`main` 槽 + `sidebar.panellist` 入口注册与
  全页 iframe src、缺 `main` / 无 slots 时的降级。
- 证明卡 / 预检：`test/run.mjs` 另跑 `proof.test.mjs`（需要与仓库版本匹配的内核二进制：
  `scripts/soko` 优先解析 `target/debug/sokonanoda`，CI 在 `gates-fast` 先 `cargo build`）
  与 `preflight.test.mjs`。

## 8. 已知限制

- 图解只映射了少数卡片 id（`injective`、`set-ext`、旧账本里的 `image-elim`）；补图需要
  加 PNG 与一行映射（含 `width`/`height`），`test/host.test.mjs` 会断言白名单里的每个
  文件都存在且是 PNG。
- 题目归属是 **tag 启发式**，不是 AI 自由总结；匹配不到就跳过，不硬塞。
- 笔记按课程单文件（`<course>.json`）；多课程/多会话还没有独立账本。
- 没有编辑、用户截图；导出只有 Markdown（复制单条 / 导出当前筛选 / 导出全部）；
  复制走 `navigator.clipboard`，不可用时按钮显示「复制失败」。
- 自动出现每页只做一次；如果用户首次看到的新笔记发生在 poller 基线之前，
  本页不会自动弹出。
- 复习队列**只推导**、不记录复习动作：没有「已复习 / 稍后」按钮，今天接触过就自动
  不排；规则见 §6.2。本轮不做「按知识点出题」（issue #160 拍板）。
- 「今天更新」按 `lastSeenAt` 的本地日，不追踪题目挂载时间。
