# #347 `apply` 结论实参里嵌套层参数未实例化：Before / After 真机证据

Issue [#347](https://github.com/ColorlessBoy/sokonanoda-lang/issues/347)：证明卡
`set-theory/I.11/unit31-monotone/monotone_comp` 提交 `apply hg` 之后（issue 记作
「阶段 2」；引擎按 `proof_body` 长度显示「阶段 3」，同一步）目标面板显示为 `s a b`
（自由 `a`/`b`），而不是
`s (f a') (f b)`；下一步 `exact hf a' b h` 报「unknown identifier `a`」。

根因在 `crates/front/src/spine.rs::unify_spine`：只从结论**顶层实参位**的裸
`Ident` 收层参数；`hg : ∀ a b, s a b → t (g a) (g b)` 的 `a`/`b` 嵌在 `g a`/`g b`
里 ⇒ σ 缺映射，而 `conclusion_arg_compatible` 对 `g a` vs `g (f a')` 的实参个数差
按「容忍」放行 ⇒ 子目标域 `s a b` 未代入。修法见实现 commit `7fe6c095`
（`crates/front/src/spine_layers.rs` 结构递归对齐 + 层参数位代入后校验）。

本目录同时保存**真机目标面板**与 **CLI 输出版**两层 Before/After 证据。

## 场景与方法

- **两个隔离的 DSH Web 实例**（`DSH_HOME` / `SOKO_DSH_DATA` 各自独立，端口
  3995 / 3996，CDP 9375），只把 `sokonanoda-dsh` 插件分别 link 到两侧工作树；
  与 owner 日常 `~/.dsh` 完全隔离。DSH `0.3.0-rc.2`、Chrome headless shell、
  `1440×1000`、`zh-CN`、浅色主题。
- **只换修订（内核二进制）**：
  - **Before** = 基线 `origin/main` @ `cdd8381f`（本票分支起点，工作树
    `/tmp/pr347-before-wt`）的 release CLI；
  - **After** = 本 PR 实现 commit `7fe6c095`（本工作树）的 release CLI。
- **同一场景、同一 UI 状态**：两侧起服前写同一份做到一半的引擎 state
  （`issued_proof=set-theory/I.11/unit31-monotone/monotone_comp`、
  `proof_body=["unfold Monotone", "intro a' b h", "apply hg"]`、阶段 3）；页面里都发
  `/sokonanoda-fast-think on` → `证明题 set-theory/I.11/unit31-monotone/monotone_comp`
  （插件 `proof-next` 恢复阶段 3 的 goal 卡，`goalsOf` 走 `scripts/soko query state`
  读当前二进制）。两侧动作、题面、已落 tactic、阶段、按钮完全一致。
- 截图是**真实运行的 DSH Web 整窗画面**（CDP `Page.captureScreenshot`），不是 mockup；
  DOM 读数、引擎 state 与截图来自同一次运行，原始数据在 `before-verify.json` /
  `after-verify.json`（19 条断言全部 true，`failures: []`）。

## Before / After（真实 DSH Web 目标面板）

| Before（`cdd8381f`）：`⊢ s a b`（自由 `a`/`b`） | After（`7fe6c095`）：`⊢ s (f a') (f b)` |
|---|---|
| ![before goal card](before-goal-card.png) | ![after goal card](after-goal-card.png) |

| 读数（真实 DOM / 引擎 state） | Before（`cdd8381f`） | After（`7fe6c095`） |
|---|---|---|
| 卡片 kind | `goal` | `goal` |
| 状态头 | `还差 1 个目标` · `…/monotone_comp · 阶段 3` | 同左（不变） |
| 已落 tactic | `unfold Monotone` / `intro a' b h` / `apply hg` | 同左（不变） |
| 目标（`.dslc-goal-ty`） | **`s a b`** | **`s (f a') (f b)`** |
| 目标数 | 1 | 1 |
| 题面块（出处 / 标题 / 声明） | 1 / 1 / 1（`…unit31-monotone.sokonanoda:68`、`单调的合成还是单调（先用内层，再用外层）`、`theorem monotone_comp …`） | 同左（不变） |
| 操作按钮 | `proof-submit` / `proof-hint` / `proof-swap` / `proof-feedback` | 同左（不变） |
| 引擎 state | `issued_proof=…/monotone_comp`、`proof_body=[3 步]`、阶段 3 | 同左（不变） |

## CLI 层 Before / After（同一复现件，release 二进制）

原始读数在 `cli-verify.json`（另附 `before/after-goal-state.json`、
`before/after-grade.jsonl`）：同一份 `monotone_comp` 证明体（阶段 3 的 `sorry` 版读目标面板；
完整链 `+ exact hf a' b h` 判卷）。

| 读数 | Before（`cdd8381f`） | After（`7fe6c095`） |
|---|---|---|
| `query state` 的目标面板 | `s a b` | `s (f a') (f b)` |
| 完整链 `grade` 退出码 | **1** | **0** |
| 判卷事件 | `diagnostic`：`elab-unknown-identifier`「`` `exact` 判定失败：unknown identifier `a` ``」 | `decl.checked`：`monotone_comp` |

## 复跑

```bash
# 需要：DSH CLI、两侧 release 内核（基线 worktree + 本工作树）、Playwright 缓存的
# chrome-headless-shell、以及 origin/main 已 fetch
cargo build --release -p sokonanoda-cli
(cd /tmp/pr347-before-wt && cargo build --release -p sokonanoda-cli)   # cdd8381f
node reports/2026-12-20-nested-layer-params/capture.mjs
```

脚本默认使用 `/tmp/pr347-before-wt`（不存在时按 `origin/main` 创建/复用）与
`REPO/target/release/sokonanoda`；可用 `PR347_BEFORE_WT` / `PR347_CAP` / `CHROME` /
`DSH_BIN` / `SOKONANODA_BIN` 覆盖。
