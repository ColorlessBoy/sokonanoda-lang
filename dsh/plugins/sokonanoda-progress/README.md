# sokonanoda-progress — 形式化证明（右侧栏学习进度）

插件显示名 **形式化证明**（英文 **Formal Proof**）；右侧栏 page tab 与 `+` 引导入口都叫
**形式化证明**（guide order 24，页面副标题「学习进度 · 动态题库」）。
多邻国（Duolingo）风格的**学习进度看板**，作为 DSH 右侧栏的一个 page tab，挂在 **数独 / 做题** 旁边，
和 `sokonanoda-dsh` 的做题/笔记面板互补：它只读进度，不判卷、不注册模型工具。

**动态题库是一等公民**：页面每 6 秒轮询一次 JSON 端点，而 JSON 每次都由
**当前题库文件** + 做题记录现算——新增一道证明题 / 选择题 / 代码题，
不用重启 Host、不用改代码，下一次轮询就会出现在总数、章节分布和
「题库更新啦！+N 道新题」横幅里。

## 页面里有什么

| 区块 | 内容 | 动效 |
| --- | --- | --- |
| 顶部状态条 | 实时同步 / 有更新 +N 题 / 离线重试，题库文件更新时间 | 绿点脉冲、横幅光泽扫过 |
| 今日目标 Hero | 原创绿色猫头鹰「芽芽」：奶油心形脸盘 + 深棕亮眼（同向高光）+ 圆润小芽 + 小圆喙 + 腮红 + ∴ 肚皮 + 抱着 ✓ 引理卡的左翅 + 挥手右翅 + 橙色小脚；配对话气泡、连续天数、等级称号、XP 圆环 | 吉祥物浮动 / 眨眼（仅 `.pv-eyes` 压扁）/ 挥翅（绕肩 `88px 78px`）、气泡弹出、圆环填充、达标彩纸 |
| 头屏紧凑化 | shell gap 14→9、空 banner 槽折叠（`#pv-banner:empty`）；header 48→38、live 条 33→28；hero 146→120（吉祥物 108→94、圆环 68→60、padding 16→9）；统计卡 105→89；题库卡 291→245。647px 侧栏实测 hero/统计/题库起点 133/279/384→90/210/299（-43/-69/-85px），路径起点 675→544，首屏露出整张题库卡 + 闯关标题 | 卡片高度/间距过渡保持原有 rise/pop 动效 |
| 响应式保护 | ≤480px 窄侧栏 hero 改 CSS Grid：吉祥物 86px + 圆环同排、气泡独占下一行（隐藏左尾），hero 291→199px；气泡内 pill 可收缩 + 文本 `.pv-pill-text` ellipsis 兜底（`Lv.11 超穷旅人` 不再溢出气泡） | 宽度 300–900px 全量实测无横向溢出 |
| 三张数据卡 | 连续学习（当前/最长/今日打卡）、正确率、等级与距下一级 XP | 数字滚动、进度条生长、卡片错峰上浮 |
| **动态题库** | 总题数、选择/开放 · 证明 · 代码三分类、占比条、**按章分布横条**（可点，跳到闯关路径对应章） | 数量滚动、实时同步胶囊、更新横幅 + 新题标题预览 |
| 闯关路径 | 章 chips、本章单元完成度、SVG 蜿蜒道路 + 单元节点（已稳 ✓ / 在学 ★ / 当前 ▶ / 未碰锁）、可上下滚动的路径视窗自动居中当前单元、点节点看单元详情（已答题数、知识点、证明/代码、掌握度） | 节点弹入、当前节点脉冲光环、「从这里继续」气泡、道路绿色进度推进 |
| 本周 XP | 近 7 天柱状图 + 每日目标虚线 + 今日高亮 | 柱子从 0 长到目标高度 |
| 知识点掌握 | 已解 / 探针中 / 薄弱 / 待做 堆叠条、覆盖数、证明题 & 代码题进度 | 条形生长 |
| 最近学习 | 最近 6 条做题记录（证明步数 / 选择 / 简答、章节、时间、+XP） | 列表随卡片上浮 |
| 反馈 | Toast、彩纸（今日达标、题库有更新）、Ack 按钮 | 遵守 `prefers-reduced-motion`；支持深色模式 |

无外部字体 / CDN / 图片：CSS、JS、SVG 全部内联在 `/sokonanoda-progress-view`
返回的单页 HTML 中（离线、内网、remote 通道都能用），初始模型直接嵌在
`<script id="pv-data" type="application/json">` 里，首屏不需要额外请求。

## 动态题库契约

题库来源（全部实时读盘，**不写死任何总数**）：

| 分类 | 文件 | 归类 |
| --- | --- | --- |
| 选择 / 开放 | `courses/<course>/knowledge/data/questions.json` | `kind=choice`（默认）/ `short` / `explain` |
| 证明题 | `courses/<course>/knowledge/data/proof-exercises.json` | `proof` |
| 代码题 | `courses/exercise-dataset/data/<course>.json` + `courses/<course>/knowledge/data/code-exercises.json` | 仅**非证明**代码题 |

> 代码数据集里同时包含全部 221 道证明题（`theorem`），因此代码题数按
> **去掉与证明题库重合的 id** 计算，三分类互斥、总题数不重复计数。
> 当前仓库：1938 选择/开放 + 221 证明 + 695 代码 = **2854** 题。
> 历史记录按 id 反查题库分类，证明条目优先（不会被误判成代码）。

- **Revision**：`sha1(questions/proof/code 的 id + kind + chapter + unit + title)` 前 12 位；
  增删题、改标题/章节都会变。
- **基线（`seen`）**：首次读取时若 `progress/seen.json` 不存在，Host 会**静默写入
  当前题库 ids 作为基线**（不想写时内部调用传 `seen:null` / `initBaseline:false`；
  data 目录只读则优雅降级为 `firstSync:true`）。之后新增/删除按 id 集合求差：
  `bank.added = {total, questions, proof, code, items:[最多 8 条 {category,kind,id,title,chapter}]}`。
- **页面感知**：
  1. 轮询 `/sokonanoda-progress`（6 秒；页面重新可见时立即拉一次）；
  2. revision/计数变化且 `added.total > 0` → 顶部横幅「题库更新啦！+N 道新题」+
     新题标题（如「新证明：…」）、Toast、彩纸、实时条变「题库有更新 +N 题」；
  3. 点「知道啦」→ `POST /sokonanoda-progress-seen?revision=<当前 revision>`：
     - 成功：写入新的 `seen` 快照，横幅消失，实时条回到「动态题库实时同步」；
     - 若题库在确认前又变了：409 `revision-changed`，不吞掉新题，页面立刻重新拉取并展示新横幅；
  4. 只改标题等无 id 变化：revision 改变但 `added=0` → 重新渲染并提示「题库已同步」。
- **验证动态感知**：在 `proof-exercises.json` 里加一道题（`id` 唯一），
  等 6 秒或点右上角刷新，即可看到总数 +1、证明 +1、章节条变化与更新横幅；
  点「知道啦」后横幅消失，再刷新不会重复提示。
- **首次基线**：`node lib/progress-data.mjs` 或直接打开页面都会触达同一读取函数；
  运行插件测试只写临时目录，不碰你的 `~/.dsh/state`。

## 数据口径

- **XP**：选择题/简答/解释答对 +10、答错 +2；证明题 `solved:true` +40（按 `history` 条目）；
  代码题 `code_done[id]===true` 且非证明题 +30（只算非证明代码题）；总 XP 含全部历史。
- **每日目标**：默认 50 XP（`dailyGoalXp`）；`今日 XP ≥ 目标` 即达标。
- **连续天数**：按 `Asia/Shanghai`（`timeZone` 可配）本地日历日对 `history[].at` 去重；
  今天没学但昨天学了仍显示当前连胜，今天开始学后 +1；最长连胜按历史连续日统计。
- **等级**：每 250 XP 一级（`Lv = floor(XP/250)+1`），称号表 `LEVEL_TITLES`（12 个，之后沿用末项）。
- **正确率**：只统计题库中的选择/开放/简答/解释题（`questions` 分类）；不混入证明与代码。
- **证明 / 代码进度**：分别按 `proof_done` + 证明题库、非证明 `code_done` + 代码题库计算；
  单元详情里的证明/代码数字由题库 `unit` 字段逐单元归并（`engine.py map` 的单元行里
  `proofSolved/proofTotal/code*` 是章级数字，直接显示会误导，这里已改算）。
- **章节**：来自 `engine.py map` 的 `chapters`，章标题用 `engine.py state` 的
  `coverage.chapters[chapter].title`；按 `I.n` / `II.n` 自然序排列。
- **引擎调用**：每次读取并行执行
  `python3 courses/<course>/knowledge/engine.py state --state <stateFile>` 与
  `... map --state <stateFile> --course <course>`；`map` 的 `{ok,map}` 会先解包。
  引擎失败时 JSON 路由返回 500，HTML 路由返回可重试的说明页（不伪造数据）。
- **最近学习**：`history` 最后 6 条倒序，标题由题库 id 映射（没有映射则退回 id）。

## Host 路由（全部 `auth: 'required'`，仅 `peer.principal.kind === 'owner'`）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET / HEAD | `/sokonanoda-progress` | 实时模型 JSON（`schema: "soko.progress/1"`，`cache-control: no-store`） |
| GET / HEAD | `/sokonanoda-progress-view` | 自包含 HTML 页面；`?remote=1` 时 API/ACK 用文档相对 URL（remote 通道） |
| POST | `/sokonanoda-progress-seen?revision=<rev>` | 确认题库更新，写 `seen` 快照；`revision` 可选，过期返回 409 |

其他方法：只读路由 405 + `Allow: GET, HEAD`；ack 路由 405；非 owner：403；未知路径由 DSH 处理。
`GET` 不写 `seen`（除非首次读取自动建基线）；真正的确认只发生在 POST。

## 文件与配置

```
index.js                     Host：路由、owner 守卫、engine 调用、ack
lib/progress-data.mjs        纯模型：读题库/状态/引擎、XP/连胜/等级/单元/增量
lib/progress-view.mjs        HTML 组装：每次渲染读盘内联 CSS/JS + 安全 JSON 嵌入（改样式/脚本后刷新即生效，无需重启 Host）
lib/progress-view.css        多邻国风格样式、深色模式、reduced-motion
lib/progress-view-client.js  页面运行时：渲染、轮询、章节/单元交互、ack、彩纸/toast
client.js                    DSH client：注册 page tab/guide、iframe 面板
cordis.patch.yml             bundle 插入行 `sokonanoda-progress`（config.enabled）
locale/{zh,en}.json          profile 插件列表展示
icon.svg                     插件图标（成长折线）
test/run.mjs                 15 项 node 测试（模型/增量/路由/客户端/命名/吉祥物契约/含空格路径）
```

可选 Host config（bundle 行 `config:` 或 `normalizeConfig` 测试注入）：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `repoRoot` | 自动上溯找 `courses/set-theory/knowledge/engine.py` | 仓库根 |
| `dataDir` | `$SOKO_DSH_DATA` 或 `~/.dsh/state/sokonanoda-dsh` | 用户状态目录 |
| `stateFile` | `<dataDir>/quiz/default.json` | `sokonanoda-dsh` 做题状态 |
| `seenFile` | `<dataDir>/progress/seen.json` | 动态题库已确认快照（ack 时写入） |
| `course` | `set-theory` | 课程目录/数据集名 |
| `timeZone` | `Asia/Shanghai` | 连胜/周榜/今日统计的本地日历 |
| `dailyGoalXp` | `50` | 每日 XP 目标 |
| `timeoutMs` | `30000` | 单次 `engine.py` 超时（0=不限） |

运行时文件：只写 `seenFile`（原子写临时文件再 rename），从不改仓库和做题状态。

## 安装到 profile（如 superagent / web）

```bash
# 装进 profile 并选中 bundle（目录以 link: 依赖进入 package.json 与 dsh.profile.bundles）
dsh plugin --profile superagent add "<仓库>/dsh/plugins/sokonanoda-progress"
```

也可在会话里 `plugin_manager({ action: "install_bundle", target: "<仓库>/dsh/plugins/sokonanoda-progress" })`，
或手工改 `~/.dsh/profiles/<profile>/package.json`：

```jsonc
"dependencies": {
  "sokonanoda-progress": "link:<仓库>/dsh/plugins/sokonanoda-progress"
},
"dsh": { "profile": { "bundles": [ "...", "sokonanoda-progress" ] } }
```

重启 Host 后刷新页面，右侧栏 `+` 引导里点「形式化证明」即可（页面内副标题为「学习进度 · 动态题库」）。
不重启 `dsh web` 时新插件不会自动加载；已启用后可用 `plugin_manager`
（`set_bundle` / `set_plugin`）即时应用，无需重启。插件自带 `dsh.client`（locale +
conversation/chat + sidebar-right 四个 service），无需依赖 `sokonanoda-dsh`，可单独启用/禁用。

## 测试

```bash
node test/run.mjs
```

覆盖：本地日界与跨月日期、XP/目标/连胜/最长连胜、周榜、证明/代码去重与逐单元计数、
动态题库基线→新增证明→ack 全链路、标题编辑触发 revision、真实 `engine.py` 读取（275 单元 / 2854 题实况）、
HTML 自包含/JSON 转义/remote 相对地址、Host 三路由的 owner/方法/409/ack、路径含空格时的 repo root 解析、Client tab/guide/iframe 注册、
插件显示名/双语元数据为「形式化证明 / Formal Proof」、吉祥物为原创内联 SVG（无 id/href/外链、眨眼/挥翅钩子完整）。

真实浏览器交互另用无头 Chrome 验证过（非默认测试，需本机 Chrome）：
page-ready、横幅展示「+1 道新题」、章节切换（I.11→I.1）、节点选择与详情刷新、
点题库章节条跳转并滚动到路径、ack 后横幅消失、6 秒轮询检测到新增选择题并再次弹横幅、
再次 ack 后不复活；全程 0 JS 异常、0 控制台错误。判据为 `test/run.mjs` + 该无头冒烟。
