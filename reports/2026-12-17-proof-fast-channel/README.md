# #314 转证明快速通道：Before / After 真机证据

用户反馈（2026-12-16）：「转证明，搭好适配架构的快速通道，**不要现场临时转**」「『I.11.lattice-void-2』希望支持点一下标题名，输入框加 tag」「证明题不是选择题的对应 你看看」。

本 PR 把选择题卡【转证明】改成**卡片动作 tag**（`> <选择题 qid> · 转证明题`）→ 引擎
`proof-next --from <qid>` 按 source 行确定性挑对应证明题，并修掉旧路径「同单元错配」：
点 `I.11.lattice-void-2`（空集下确界，`source :92`）以前拿到同单元的
`upper_bound_mono`（上界单调，`:100`），现在拿到同 `source` 行的
`set-theory/I.11/unit30-lattices/inf_empty_iff_top`（`空集的下确界就是最大元`）。

## 场景与方法

- **两个隔离的 DSH Web 0.3.0-rc.2 实例**（`DSH_HOME` / `SOKO_DSH_DATA` 各自独立，端口
  3981 / 3982），只把 `sokonanoda-dsh` 插件分别 link 到两侧工作树；与 owner 日常
  `~/.dsh` 完全隔离。
- **只换修订**：
  - **Before** = `origin/main` @ `adfb74f4d59386f3baef89c6997c3d0b61036d3a`（基线没有这套功能）；
  - **After** = 本 PR 实现 commit `8d3db51123935b26671f3f0f62f77c1923822c2d`（本分支）。
- **同一场景、同一道题**：两侧起服前都先写同一份引擎 state
  `issued_qid=I.11.lattice-void-2`、已答 `I.11.lattice-1..4`（顺序模式）；页面里都发
  `/sokonanoda-fast-think on` → `开始做题`（引擎按 resume 重发当前题卡）；After 侧再点
  卡头右侧【转证明】。两侧都是 **1440×1000、中文（zh-CN）、浅色主题**。
- 截图是**真实运行的 DSH Web 整窗画面**（CDP `Page.captureScreenshot`），不是 mockup；
  DOM 读数、引擎 state 与截图来自同一次运行，原始数据在 `before-verify.json` /
  `after-verify.json`（22 条断言全部 true，`failures: []`）。

## Before / After

### 1. 选择题卡：从「没有这个控件」到「卡头可点【转证明】」

| Before（`adfb74f4`）：`I.11.lattice-void-2` 选择题卡无【转证明】控件 | After（`8d3db511`）：题号右侧出现 `button.dslc-to-proof[data-action="to-proof"]`（22px 高，文案「转证明」） |
|---|---|
| ![before choice card](before-choice-card.png) | ![after choice card](after-choice-card.png) |

读数（同一次运行）：

| 读数 | Before（`adfb74f4`） | After（`8d3db511`） |
|---|---|---|
| 卡片 kind / 题号 | `question` / `I.11.lattice-void-2` | `question` / `I.11.lattice-void-2` |
| `.dslc-question-head` 行 | 0 个 | 1 个（子元素 `[dslc-code-line dslc-code-tag, dslc-to-proof]`，`space-between` 两端） |
| `.dslc-to-proof` 控件数 | **0** | **1**：`data-action="to-proof"`、label `转证明`、height `22` |
| 控件 title | — | `动作 tag 走快路径，引擎挑与这道题对应的证明题（同 source 行优先；当前选择题不丢）` |
| 点击前 state `issued_qid` | `I.11.lattice-void-2` | `I.11.lattice-void-2` |

> 说明：配套 UI issue（#315）负责卡头两行 / 去「快思考」徽标 / 「给点提示」等视觉重设计；
> 本 issue 只钉【转证明】的行为与最小可点控件（Before 图里仍能看到旧版卡面）。

### 2. 点【转证明】后：拿到同 source 行 `:92` 的对应证明题（不是同单元的 `upper_bound_mono`）

| After（`8d3db511`）：点【转证明】→ 新 proof 卡 `…/inf_empty_iff_top`、出处 `…:92`、题号仍保留为 `I.11.lattice-void-2` |
|---|
| ![after switched proof card](after-switched-proof-card.png) |

同一次运行的 DOM + 引擎 state 读数：

| 读数 | After（`8d3db511`） |
|---|---|
| 点击后 fence 数 | 1 → **2**（第二张卡 `kind=proof`） |
| 证明卡 id | `set-theory/I.11/unit30-lattices/inf_empty_iff_top` |
| 证明卡出处 | `出处：courses/set-theory/units/I.11/unit30-lattices.sokonanoda:92`（末尾 `:92`） |
| 证明卡按钮 | `proof-submit` / `proof-hint` / `proof-swap` |
| state `issued_qid` | **仍是 `I.11.lattice-void-2`**（做完证明回来还能继续选择题） |
| state `issued_proof` | `set-theory/I.11/unit30-lattices/inf_empty_iff_top` |
| state `proof_body` | `[]`（切到对应题时清空） |
| state `last_decision` | `{reason:"proof-switch", proofId:"…/inf_empty_iff_top", from:"I.11.lattice-void-2"}` |
| `proof_done` / `proof_skipped` | 未把 `upper_bound_mono` 记 done / skipped |

点击发出的就是动作 tag `> I.11.lattice-void-2 · 转证明题`（不是自由文本「证明题」）；
「tag 解析 / `decideFast` 放行 / 在飞别的证明被替换 `replaced` / 对应题 resume 保 body /
learn 后端 `--from`」由 `test/proof.test.mjs`、`engine.py selftest` 与
`learn/test_server.py` 分层钉住（见 PR 判据）。

## 复跑

```bash
# 需要：DSH CLI（dsh 0.3.0-rc.2）、Playwright 缓存的 chrome-headless-shell、origin/main 已 fetch
# 先构建当前内核（或指定已构建的 SOKONANODA_BIN）：
cargo build -p sokonanoda-cli --locked
SOKONANODA_BIN="$PWD/target/debug/sokonanoda" node reports/2026-12-17-proof-fast-channel/capture.mjs
```

脚本会自动建隔离 `DSH_HOME`（`/tmp/pr314cap-capture`，结束即清理进程）、并在
`/tmp/pr314-before-wt` 建于 `origin/main`；首次建 baseline worktree 后需确保该侧内核
同版本可用（脚本把 `SOKONANODA_BIN` 传入两侧）。`MRA_RELAY_TOKEN` 只从
`~/.dsh/.credentials.yaml` 读入进程内存用于建会话，不写进仓库/证据文件。

环境变量可改：`PR314_BEFORE_WT` / `PR314_CAP` / `CHROME` / `DSH_BIN` / `SOKONANODA_BIN`。

## 说明与限制

- **证据脚本的「Before」= main 基线（`adfb74f4`）没有本功能**；旧路径「发自由文本
  `证明题` → 同单元错配（`upper_bound_mono`）」是 #299/#302 之前的旧行为，本仓 main 基线
  已不提供该按钮；本证据只对比「无转证明控件 → 有控件且点出 `inf_empty_iff_top :92`」。
- 本 PR 只做了最低限度的控件（`.dslc-question-head` + `.dslc-to-proof`）；#315 的视觉重设计
  （两行卡头 / 去快思考徽标 / 给点提示）另票处理，届时 `after-choice-card.png` 的卡面会再变。
- 证据场景未预置「在飞别的证明」：`replaced` 的切换、对应题 resume 保 body、`no-unsolved-proof`
  由 `engine.py selftest` 与 `test/proof.test.mjs` 的服务用例覆盖（同一套引擎/插件代码）。
- 截图只有 1440×1000 / 浅色 / zh-CN 一档；未覆盖 en 文案与窄屏（en 文案由
  `client.smoke.cjs` 断言 `To proof`）。
