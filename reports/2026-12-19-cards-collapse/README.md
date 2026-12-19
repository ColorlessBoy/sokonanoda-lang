# #343 知识卡统一精简与折叠：Before / After 真机证据

Issue [#343](https://github.com/ColorlessBoy/sokonanoda-lang/issues/343)：用户看完
`I.11.pointwise-1` 的知识卡（`i11-pointwise`，40 行代码 + 6 段）说「知识卡能统一都
简化一点吗？」「简化这张知识卡」。本 PR 做两件事：

- **A 内容**：`i11-pointwise` 的 `definition.code` 40 → 15 行、`sections` 6 → 4 段；
- **B 展示**：所有知识卡默认精简——长定义与后续段落折进原生 `<details>`。

视觉变化用真机 Before/After 取证。

## 场景与方法

- **两个隔离的 DSH Web 实例**（`DSH_HOME` / `SOKO_DSH_DATA` 各自独立，端口 3993/3994，
  CDP 9373/9374），只把 `sokonanoda-dsh` 插件分别 link 到两侧工作树；与 owner 日常
  `~/.dsh` 完全隔离。Chrome headless shell、`zh-CN`、浅色主题、`1440×1000`。
- **只换修订**：
  - **Before** = 基线 `origin/main` @ `bb5090a8`（#342 已合入；本票分支起点，工作树 `/tmp/pr343-before-wt`）；
  - **After** = 本 PR 实现 commit `7fc25365`（本工作树；证据 commit 只追加本目录文件，不改卡片数据/客户端）。
- **同一场景**：两侧起服前都先写同一份引擎 state（`order_mode=sequential`、
  `issued_qid=I.11.pointwise-1`）；页面里都发 `/sokonanoda-fast-think on` → `开始做题`
  （引擎按 resume 重发当前题卡），读题卡确认 `I.11.pointwise-1`；再真实点击选项末行
  「给点提示」（`.dslc-opt-skip`）→ 引擎 `explain` 返回知识卡 `i11-pointwise`，读知识卡
  DOM 与整卡截图。
- **截图是真实运行的 DSH Web 整窗画面**（CDP `Page.captureScreenshot`），不是 mockup；
  DOM 读数、引擎 state 与截图来自同一次运行（`before-verify.json` / `after-verify.json`，
  **30 条断言全部通过**：before 9 条 + after 21 条，`failures: []`）。
- 视图：两侧都先在 `1440×1000` 截默认状态；After 再在真实页面上做两次展开——
  焦点落在定义 `<summary>` 上按 **Enter**（键盘展开），再**点击**「展开其余 2 段」的
  `<summary>`，各自把真实窗口拉高到能容下整张卡后截图（`1440×1251` / `1440×1508`）。
- 内核：本工作树无 `target/debug/sokonanoda`，两侧实例都经 `scripts/soko` 使用缓存的
  0.100.0 二进制（版本与仓库 `Cargo.toml` 一致）。

## Before / After

### 1. 默认状态：Before 40 行定义 + 6 段全展开；After 折成 431 px 一屏

| Before（`bb5090a8`）：卡片 1437 px，首屏被 40 行定义占满，6 段都在下面 | After（`7fc25365`）：卡片 431 px，整张卡落在 `1440×1000` 一屏内 |
|---|---|
| ![before card top](before-knowledge-card-top.png) | ![after card top](after-knowledge-card-top.png) |

| Before（`bb5090a8`）：整卡（视口拉到 `1440×1917`） | After（`7fc25365`）：整卡（默认状态，`1440×1000`） |
|---|---|
| ![before card full](before-knowledge-card-full.png) | ![after card full](after-knowledge-card-full.png) |

| 读数（真实 DOM / 计算样式） | Before | After |
|---|---|---|
| 卡片 id / 标题 / 一句话 | `知识卡 i11-pointwise` / `函数空间上的逐点序` / `逐点序在每个坐标上比较；每个坐标的上确界拼起来就是函数族的上确界。` | 同左（未改） |
| `definition.code` 行数 / 可见性 | 40 行 / 直接可见（`pre.dslc-def`） | 15 行 / 默认隐藏，折叠在 `<details class="dslc-def-details">` 内 |
| 定义 `<details>` | 无 | 1 个：`open=false`，`summary` 是原生 `SUMMARY`，文本「展开定义 / 定理（15 行）」 |
| 段落标题（DOM 全量，引擎顺序） | `逐点序` / `基本律` / `反对称只到逐点` / `逐点上确界` / `常见误区` / `怎么用`（6） | `逐点序是什么` / `三条基本律怎么证` / `逐点上确界` / `常见误区`（4） |
| 默认可见段数 | 6 | **2**（`逐点序是什么` / `三条基本律怎么证`） |
| 段落 `<details>` | 无 | 1 个：`open=false`，`summary` 是原生 `SUMMARY`，文本「展开其余 2 段」；第 3、4 段（`逐点上确界` / `常见误区`）在它的子树内 |
| 折叠内容仍在 DOM | — | 是：`pre.dslc-def` 保留 15 行全量文本；第 3 段正文（含 `isSup_pointwise`、「证明分两半」）与第 4 段 4 条列表项都在 DOM |
| `source` | `units/I.11/unit32-pointwise.sokonanoda:77 / :103 / :154` | `units/I.11/unit32-pointwise.sokonanoda:77 / :103 / :154；lib/Order.sokonanoda:450` |
| 整卡渲染高度 | **1437 px** | **431 px**（−1006 px，约 −70%） |
| 整卡视口 | `1440×1917`（全卡可见） | `1440×1000`（全卡可见，无需拉高） |
| 引擎 state | `issued_qid=I.11.pointwise-1` | `issued_qid=I.11.pointwise-1` |

### 2. 内容精简：`i11-pointwise` 只留与单元 32 五道选择题相关的 4 条

- `definition.code`（15 行）只保留：`PointwiseLe`、`pointwiseLe_trans`、
  `pointwiseLe_antisymm_apply`、`isSup_pointwise`；删去 `pointwiseLe_def` /
  `pointwiseLe_apply` / `pointwiseLe_refl` / `pointwiseLe_const` /
  `pointwiseLe_of_pointwise_eq` / `pointwiseLe_comp` / `isInf_pointwise` 等
  （`after-verify.json` 的 `definitionText` 反查确认这 7 个名字均不再出现）。
- `sections` 6 → 4 段，每段对准题目并给动机：

| 段 | 对准的题 | 给出的动机 |
|---|---|---|
| 逐点序是什么 | `I.11.pointwise-1` | `PointwiseLe α β r f g` 就是 `∀ a, r (f a) (g a)`；只比同坐标，`f a` 与 `g b` 不可比，`∀ a, r (g a) (f a)` 是写反，`f = g` 更强 |
| 三条基本律怎么证 | `I.11.pointwise-2` / `-3` | 自反逐坐标；传递在同一坐标接 `hfg` 与 `hgh`（不同坐标不可比）；反对称只在每个坐标用 `hanti` 得 `∀ a, f a = g a`，收成 `f = g` 还需函数外延 |
| 逐点上确界 | `I.11.pointwise-4` / `I.11.pointwise-bounds-1` | 结论是 `IsSup (α → β) (PointwiseLe α β r) F h`（不是陪域的 `r`）；上界那一半逐坐标用上界性，最小那一半任取逐点上界 `g` 逐坐标用最小性 |
| 常见误区 | 全部 | 逐点相等 ≠ 函数相等；不同坐标不可比；反对称不给 `f = g`；`isSup_pointwise` 结论不在陪域 `r` 下 |

### 3. After 展开：键盘 Enter 开定义、点击开其余段落，内容全在

| After（`7fc25365`）：焦点在定义 `<summary>` 上按 **Enter** 展开（键盘可达） | After（`7fc25365`）：再点击「展开其余 2 段」展开全部 4 段 |
|---|---|
| ![after def open](after-def-open.png) | ![after expanded full](after-expanded-full.png) |

| 读数（真实 DOM / 计算样式） | 默认 | 键盘 Enter 开定义 | 点击开其余段落 |
|---|---|---|---|
| `details.dslc-def-details.open` | `false` | **`true`** | `true` |
| `pre.dslc-def` 可见 / 行数 | 不可见 / 15 | **可见 / 15** | 可见 / 15 |
| `details.dslc-more-details.open` | `false` | `false` | **`true`** |
| 可见段标题 | 前 2 段 | 前 2 段（定义展开不影响段落折叠） | **4 段全部**，顺序 `逐点序是什么` → `三条基本律怎么证` → `逐点上确界` → `常见误区` |
| 整卡渲染高度 | 431 px | 771 px | 1028 px |
| 整卡视口 | `1440×1000` | `1440×1251` | `1440×1508` |

> 截图里定义 `<summary>` 的蓝色外框是浏览器原生的 `:focus-visible` 焦点环（键盘操作后
> 保留的真实状态），证明焦点确实落在原生 `<summary>` 上；`summary` 本身可聚焦
> （`document.activeElement === summary`），Enter 直接切换 `open`。

## 复现

```bash
node reports/2026-12-19-cards-collapse/capture.mjs
```

脚本默认把 Before 工作树建到 `/tmp/pr343-before-wt`（detached `bb5090a8`），隔离 home 在
`/tmp/pr343cap`；`PR343_SIDES=before|after` 可只采一侧。判据读数落在同目录的
`before-verify.json` / `after-verify.json`，断言计数为 before 9 + after 21（`failures: []`）。
