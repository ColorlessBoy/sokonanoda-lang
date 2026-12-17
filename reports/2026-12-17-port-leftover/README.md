# #316 移植批次：Before / After 真机证据（进度编号统一 + 知识卡演示块）

本 PR 移植本地 `fix/proof-card-hints-icons` 分支 12-14~12-16 尚未进 main 的批次改动
（issue #316）：快路径状态闸门 + `next`/`answer` 工具、进度编号统一、I.11 六题改写 +
`STYLE.md` 选题判据、知识卡 `i11-sup` 可选演示块 + 课堂笔记图解、证明题库按证明含量
筛到 221。视觉变化用真机 Before/After 取证（其余项见 PR 判据）。

## 场景与方法

- **两个隔离的 DSH Web 实例**（`DSH_HOME` / `SOKO_DSH_DATA` 各自独立，端口 3987/3988，
  CDP 9358），只把 `sokonanoda-dsh` 插件分别 link 到两侧工作树；与 owner 日常 `~/.dsh`
  完全隔离。Chrome headless shell 1440×1000、zh-CN、浅色主题。
- **只换修订**：
  - **Before** = `origin/main` @ `e14ccbc4`（本 PR 的基线，工作树 `/tmp/pr316-before-wt`）；
  - **After** = 本 PR 实现 commit `d90a6954`（本工作树）。
- **同一场景**：两侧起服前都先写同一份引擎 state（`order_mode=sequential`、
  `issued_qid=I.11.bounds-1`）；页面里都发 `/sokonanoda-fast-think on` → `开始做题`
  （引擎按 resume 重发当前题卡），读题卡路径行并截整窗图；再真实点击选项末行
  「给点提示」（`.dslc-opt-skip`）→ 引擎 `explain_for` 返回知识卡 `i11-sup`，
  读 `.dslc-demo*` 与截图。
- 截图是真实运行的 DSH Web 整窗画面（CDP `Page.captureScreenshot`），不是 mockup；
  DOM 读数、引擎 state 与截图来自同一次运行（`before-verify.json` / `after-verify.json`，
  16 条断言全部通过，`failures: []`）。
- 内核：本工作树由 main 源码构建的 `target/debug/sokonanoda`（0.100.0，含 #309
  `Or.elim` h-first）；两侧实例共用，仅用于本地判卷/版本解析。

## Before / After

### 1. 选择题卡路径行：三套计数 → 一层 `章 · 单元 · 第 x/y 题`

| Before（`e14ccbc4`）：`第 1/3 关 · 本关 0/5 题 · 单元 245/275` | After（`d90a6954`）：`I.11 · ㉙ 上界、下界与确界 · 第 1/13 题` |
|---|---|
| ![before choice card](before-choice-card.png) | ![after choice card](after-choice-card.png) |

| 读数 | Before | After |
|---|---|---|
| `.dslc-path-line` 文本 | `第 1/3 关 · 本关 0/5 题 · 单元 245/275` | `I.11 · ㉙ 上界、下界与确界 · 第 1/13 题` |
| 字号 / 颜色 / 数字 | `11.5px` / tertiary `rgb(129,133,140)` / `tabular-nums` | 同左（#315 样式不变） |
| `payload.path` | 保留完整对象（含 `level`、`unitIndex` 等） | 同左（只是题面不再渲染） |

### 2. 知识卡 `i11-sup`：无演示块 → 内联 SVG 上确界阶梯

| Before（`e14ccbc4`）：定义 + 分节，无 `figure.dslc-demo` | After（`d90a6954`）：`figure.dslc-demo` + 内联 SVG（三条上界线，`b*` 绿色高亮）+ figcaption |
|---|---|
| ![before knowledge card](before-knowledge-card.png) | ![after knowledge card](after-knowledge-card.png) |

| 读数 | Before | After |
|---|---|---|
| `figure.dslc-demo` / `svg.dslc-demo-svg` | `0` / `0` | `1` / `1` |
| SVG `role` / `aria-label` | — | `img` / 以 caption 作 aria-label（含「上确界」） |
| `figcaption.dslc-demo-caption` | — | 含「最小上界」 |
| 外链 `<img>` / emoji | 0 / 无 | 0 / 无 |

### 3. 课堂笔记图解 `i11-sup.png`（After 新增资产，Before 无）

![i11-sup notes figure](../../dsh/plugins/sokonanoda-dsh/docs/figures/i11-sup.png)

新资产 `dsh/plugins/sokonanoda-dsh/docs/figures/i11-sup.png`（1147×588，TikZ 源
`i11-sup.tex`）已登记进 `lib/class-notes-figures.mjs` 与白名单门禁；Before 工作树无此
文件/映射，`figuresForNote('i11-sup')` 为空。

## 复现

```bash
node reports/2026-12-17-port-leftover/capture.mjs
```

脚本默认把 Before 工作树建到 `/tmp/pr316-before-wt`（detached `e14ccbc4`），隔离 home 在
`/tmp/pr316cap`；`PR316_SIDES=before|after` 可只采一侧。
