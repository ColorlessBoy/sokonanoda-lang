# #341 `i11-mono` 全称形式与 `order-iso-sup` 内联 SVG 图示：Before / After 真机证据

Issue [#341](https://github.com/ColorlessBoy/sokonanoda-lang/issues/341)：`i11-mono` 知识卡
补 `orderIso_isSup` 的全称形式（量词写全），并新增 `order-iso-sup` 内联 SVG 图示演示
「`b = sup A ⇒ f b = sup`（像族）」想表达的东西。视觉变化用真机 Before/After 取证。

## 场景与方法

- **两个隔离的 DSH Web 实例**（`DSH_HOME` / `SOKO_DSH_DATA` 各自独立，端口 3991/3992，
  CDP 9371/9372），只把 `sokonanoda-dsh` 插件分别 link 到两侧工作树；与 owner 日常
  `~/.dsh` 完全隔离。Chrome headless shell、`zh-CN`、浅色主题。
- **只换修订**：
  - **Before** = 基线 `origin/main` @ `569221d6`（#339 已合入；本票分支起点，工作树 `/tmp/pr341-before-wt`）；
  - **After** = 本 PR 实现 commit `25231002`（本工作树；证据 commit 只追加本目录文件，不改卡片数据）。
- **同一场景**：两侧起服前都先写同一份引擎 state（`order_mode=sequential`、
  `issued_qid=I.11.mono-3`）；页面里都发 `/sokonanoda-fast-think on` → `开始做题`
  （引擎按 resume 重发当前题卡），读题卡确认 `I.11.mono-3`；再真实点击选项末行
  「给点提示」（`.dslc-opt-skip`）→ 引擎 `explain_for` 返回知识卡 `i11-mono`，
  读知识卡 DOM 与整卡截图。
- **截图是真实运行的 DSH Web 整窗画面**（CDP `Page.captureScreenshot`），不是 mockup；
  DOM 读数、引擎 state 与截图来自同一次运行（`before-verify.json` / `after-verify.json`，
  **30 条断言全部通过**：before 9 条 + after 21 条，`failures: []`）。
- 视图：两侧都先截 `1440×1000` 的卡片顶部图；再把真实窗口拉高到能容下整张卡（Before
  `1440×1475`、After `1440×1945`）截整卡图——只改视口高度，不改页面内容。After 另截
  一张图示区域特写 `after-demo-figure.png`（同一画面 CDP `clip`，728×333）。
- 内核：本工作树无 `target/debug/sokonanoda`，两侧实例都经 `scripts/soko` 使用缓存的
  0.100.0 二进制（版本与仓库 `Cargo.toml` 一致）。

## Before / After

### 1. 全称形式：`definition.code` 末尾补注释 + 首节改「全称形式（量词写全）」

| Before（`569221d6`）：代码块 563 字符，首节「单调与反射」 | After（`25231002`）：代码块 745 字符，末尾补 `-- 全称形式（等价写法）`；首节「全称形式（量词写全）」 |
|---|---|
| ![before card top](before-knowledge-card-top.png) | ![after card top](after-knowledge-card-top.png) |

| 读数 | Before | After |
|---|---|---|
| 卡片 id / 标题 / 一句话 | `知识卡 i11-mono` / `单调、序反射与保上确界` / `单调把界送到像上，序反射把界拉回来；满射补齐最小性需要的原像。` | 同左（未改） |
| `pre.dslc-def` 字符数 | 563 | 745 |
| `definition.code` 全称形式注释 | 无 | `-- 全称形式（等价写法）：` + `∀ α β r s f, Monotone α β r s f → OrderReflecting α β r s f → (∀ y, ∃ x, f x = y) → ∀ A b, IsSup α r A b → IsSup β s (fun y => ∃ x, A x ∧ f x = y) (f b)` |
| `sections[].heading`（真实 DOM `.dslc-sheading`） | `单调与反射` / `三条假设各管什么` / `为什么单调一条不够` / `证明路线` / `常见误区` | `全称形式（量词写全）` / `三条假设各管什么` / `为什么单调一条不够` / `证明路线` / `常见误区` |
| 首节正文 | `单调把原域的序送到像上，序反射把像上的序退回原域。` | 逐一点名 `α β r s f A b` 与三条假设（单调、序反射、满射），再给结论：`f b` 是像族 `fun y => ∃ x, A x ∧ f x = y` 的上确界 |
| 第 2–5 节 | #339 原文 | 逐项相同（DOM 对账 `sections.slice(1)` 相等） |
| 出处 | `units/I.11/unit31-monotone.sokonanoda:174 / :93 / :158；lib/Order.sokonanoda:421 / :425` | 同左（未改） |

### 2. 新增 `order-iso-sup` 内联 SVG 图示

| Before（`569221d6`）：无图示（`demoCount = 0`，整卡高 995 px） | After（`25231002`）：1 个 `figure.dslc-demo` + 内联 SVG（整卡高 1465 px） |
|---|---|
| ![before card full](before-knowledge-card-full.png) | ![after card full](after-knowledge-card-full.png) |

图示特写（After，CDP `clip` 截取同一画面的 `.dslc-demo` 区域，728×333）：

![after demo figure](after-demo-figure.png)

| 读数（真实 DOM / 计算样式） | Before | After |
|---|---|---|
| `figure.dslc-demo` 数量 | 0 | 1（`display:flex`、`border-radius:10px`、`border-style:solid`、`padding:10px 12px`，来自 `CARD_CSS`） |
| 内联 `<svg>` 数量 / `viewBox` | 0 | 1 / `0 0 620 226` |
| `role` / `aria-label` | — | `img` / 与 `caption` 逐字相同（含 `f b = sup`） |
| `<text>` 标签 | — | 20 个；含 `原域 (α, r)`、`像域 (β, s)`、`f : α → β`、`b = sup A`、`f b = sup`、`f a₀ = c`、`b ↦ f b`、`a₀：A 的上界`、`c：像族的上界`、`A = {a₁, a₂}`、`像族 = {f a₁, f a₂}` |
| 箭头 `<marker>` / 带 `marker-end` 的虚线 | — | 2 / 2（`f a₀ = c` 绿虚线、`b ↦ f b` 灰虚线） |
| `<image>` / 外链（`href` / `xlink:href` 指向 http(s)） | — | 0 / 0（纯矢量内联，不用 emoji、不引外部资源） |
| `<figcaption>` | — | `b = sup A ⇒ f b = sup（像族）：单调把上界映成上界；满射把任意像族上界 c 拉回 a₀；序反射把 f a ≤ f a₀ 翻回 a ≤ a₀，于是 b ≤ a₀；最后单调得 f b ≤ c。` |
| 图示渲染几何 | — | `figure` 708×313（left 360 / right 1068，落在整卡 343–1085 内）；`svg` 682×249（`display:block`，宽高比 620:226） |
| 整卡渲染高度 | 995 px | 1465 px（+470 px） |
| 整卡视口 | `1440×1475`（全卡可见） | `1440×1945`（全卡与图示都完整落在视口内） |
| 引擎 state | `issued_qid=I.11.mono-3` | `issued_qid=I.11.mono-3` |

> 截图里侧栏/顶栏的「开始做题」是本次隔离会话的标题（由首条消息生成），两侧一致；
> 该标题不属于知识卡内容。

## 复现

```bash
node reports/2026-12-18-order-iso-sup/capture.mjs
```

脚本默认把 Before 工作树建到 `/tmp/pr341-before-wt`（detached `569221d6`），隔离 home 在
`/tmp/pr341cap`；`PR341_SIDES=before|after` 可只采一侧。判据读数落在同目录的
`before-verify.json` / `after-verify.json`，断言计数为 before 9 + after 21（`failures: []`）。
