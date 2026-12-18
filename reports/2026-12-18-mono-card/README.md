# #339 精简 `i11-mono` 知识卡：Before / After 真机证据

Issue [#339](https://github.com/ColorlessBoy/sokonanoda-lang/issues/339)：`i11-mono` 知识卡
只保留 `Monotone` / `OrderReflecting` 两个定义与 `orderIso_isSup`，并讲清三条假设各自
管哪一半证明；补反例、证明路线与常见误区。视觉变化用真机 Before/After 取证。

## 场景与方法

- **两个隔离的 DSH Web 实例**（`DSH_HOME` / `SOKO_DSH_DATA` 各自独立，端口 3989/3990，
  CDP 9369/9370），只把 `sokonanoda-dsh` 插件分别 link 到两侧工作树；与 owner 日常
  `~/.dsh` 完全隔离。Chrome headless shell、zh-CN、浅色主题。
- **只换修订**：
  - **Before** = 基线 `origin/main` @ `07221604`（本票分支起点，工作树 `/tmp/pr339-before-wt`）；
  - **After** = 本 PR 实现 commit `d209fb12`（本工作树）。
- **同一场景**：两侧起服前都先写同一份引擎 state（`order_mode=sequential`、
  `issued_qid=I.11.mono-3`）；页面里都发 `/sokonanoda-fast-think on` → `开始做题`
  （引擎按 resume 重发当前题卡），读题卡确认 `I.11.mono-3`；再真实点击选项末行
  「给点提示」（`.dslc-opt-skip`）→ 引擎 `explain_for` 返回知识卡 `i11-mono`，
  读知识卡 DOM 与整卡截图。
- **截图是真实运行的 DSH Web 整窗画面**（CDP `Page.captureScreenshot`），不是 mockup；
  DOM 读数、引擎 state 与截图来自同一次运行（`before-verify.json` / `after-verify.json`，
  26 条断言全部通过，`failures: []`）。
- 视图：两侧都先截 `1440×1000` 的卡片顶部图；再把真实窗口拉高到能容下整张卡（Before
  `1440×1837`、After `1440×1475`）截整卡图——只改视口高度，不改页面内容。
- 内核：本工作树无 `target/debug/sokonanoda`，两侧实例都经 `scripts/soko` 使用缓存的
  0.100.0 二进制（版本与仓库 `Cargo.toml` 一致）。

## Before / After

### 1. 定义块：9 条定理 → 只留 `Monotone` / `OrderReflecting` / `orderIso_isSup`

| Before（`07221604`）：`definition.code` 1807 字节，含 `monotone_apply` / `reflecting_apply` / `monotone_comp` / `monotone_const` / `orderReflecting_comp` / `orderIso_upper_bound_pullback` 等 | After（`d209fb12`）：`definition.code` 563 字节，只有两个定义与 `orderIso_isSup` |
|---|---|
| ![before card top](before-knowledge-card-top.png) | ![after card top](after-knowledge-card-top.png) |

| 读数 | Before | After |
|---|---|---|
| 卡片 id / 标题 / 一句话 | `知识卡 i11-mono` / `单调、序反射与保上确界` / `单调把界送到像上，序反射把界拉回来；满射补齐最小性需要的原像。` | 同左（未改） |
| `pre.dslc-def` 中的 `def` / `theorem` | `def Monotone`、`def OrderReflecting` + 7 个 `theorem` | `def Monotone`、`def OrderReflecting` + 1 个 `theorem orderIso_isSup` |
| 代码块渲染字符数 | 1807 | 563 |
| 题卡（`开始做题` → `I.11.mono-3`） | 正常渲染，未变 | 同左 |

### 2. 分节：旧 6 节 → 三条假设各管什么 / 反例 / 证明路线 / 常见误区

| Before（`07221604`）：单调与反射 · 复合 · 保上确界的三条假设 · 为什么需要满射 · 常见误区 · 怎么用 | After（`d209fb12`）：单调与反射 · 三条假设各管什么 · 为什么单调一条不够 · 证明路线 · 常见误区 |
|---|---|
| ![before card full](before-knowledge-card-full.png) | ![after card full](after-knowledge-card-full.png) |

| 读数 | Before | After |
|---|---|---|
| `sections[].heading`（真实 DOM `.dslc-sheading`） | `单调与反射` / `复合` / `保上确界的三条假设` / `为什么需要满射` / `常见误区` / `怎么用` | `单调与反射` / `三条假设各管什么` / `为什么单调一条不够` / `证明路线` / `常见误区` |
| 三条假设逐条说明 | 只有一句「序同构要单调、序反射与满射三条，缺一不可。」 | 3 条列表：单调（上界半边 + 最后 `b ≤ a0` → `f b ≤ f a0`）、满射（取 `a0` 使 `f a0 = c`；「若没有满射，`c` 可能不在像里」，有了 `a0` 才能借 `b` 的最小性）、序反射（`f a ≤ f a0` ⇒ `a ≤ a0`，再由 `b` 最小得 `b ≤ a0`） |
| 反例 | 无 | 「为什么单调一条不够」：`(ℚ, ≤)` 上 `f q = 0`（`q < 1`）、`f q = 1`（`q ≥ 1`）；`A = {q \| q < 1}` 的 sup `1` 映成 `1`，像族 `{0}` 的 sup 是 `0` |
| 证明路线 | 「怎么用」两句，未串成路线 | `monotone_upper_bound` → 满射取 `a0` → `orderIso_upper_bound_pullback` → `b` 最小 → 单调送回 `f b ≤ f a0 = c` |
| 常见误区 | 3 条（含「反射复合顺序」） | 3 条：`OrderReflecting` ≠ 反对称；满射不是把 `b` 变成像点（`b` 本来在原域，只用来把 `c` 拉回成 `a0`）；单调一条不够 |
| 出处 | `units/I.11/unit31-monotone.sokonanoda:68 / :93 / :158 / :174` | `units/I.11/unit31-monotone.sokonanoda:174 / :93 / :158；lib/Order.sokonanoda:421 / :425` |
| 整卡高度（真实渲染） | 1357 px | 995 px |

> 截图里侧栏/顶栏的「开始做题」是本次隔离会话的标题（由首条消息生成），两侧一致；
> 该标题不属于知识卡内容。

## 复现

```bash
node reports/2026-12-18-mono-card/capture.mjs
```

脚本默认把 Before 工作树建到 `/tmp/pr339-before-wt`（detached `07221604`），隔离 home 在
`/tmp/pr339cap`；`PR339_SIDES=before|after` 可只采一侧。判据读数落在同目录的
`before-verify.json` / `after-verify.json`。
