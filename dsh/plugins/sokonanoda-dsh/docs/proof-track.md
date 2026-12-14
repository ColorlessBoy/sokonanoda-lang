# 证明题轨道（引擎第 4 条轨 · #299）

状态：**已实现**（2026-12-13，PR #301）。替代 V1 的 host 第二状态机
（`lib/vibe-proof.mjs` + `~/.dsh/state/sokonanoda-dsh/vibe/<session>/` 与插件内置精选题库，
均已删除）。范围：证明题作为与选择题/知识卡/代码题并列的一类 item，由课程引擎调度、
由快速路径发卡、由同一份引擎 state 记进度；判定只走内核。

## 1. 原则

- **一套状态**：证明题进度只写引擎 state（`quiz/<key>.json` / backend 的同一份 state）。
- **一个判据**：`scripts/soko grade --json` + `query state`。翻译器只产出候选 tactic，不判定。
- **显式动作**：只有卡片控件产生动作；聊天输入框里的自由文字**永远给主模型**，
  不 autoTag、不猜意图、不在 `decideFast` 之前全局拦截。
- **不写工作区**：判卷在系统临时目录里的临时 `.sokonanoda`，不碰 git 树。

## 2. 数据

| 项 | 说明 |
|---|---|
| 题库 | `courses/set-theory/knowledge/data/proof-exercises.json`（519 道，`#289` 派生；`solution` 永不下发）。生成/门禁：`scripts/build-proof-exercises.py` 的 `--check`（派生对拍，`gate --fast`）与 `--precheck`/`--selftest`（真内核逐题判卷，完整 gate 与 CI）。 |
| 卡片字段 | **不带提示**：`public_proof_exercise` 只给 id/章/单元/难度/出处/template/initial_goal + 干净标题（题库 title 里的「思路/关键件」由 `proof_display_title` 截掉）；提示只在显式【提示】动作里由 `proof-hint` 返回。 |
| 提示 | 引擎按题号从题目集数据集（`courses/exercise-dataset/data/set-theory.json`）**懒加载**课程 hints（思路/目标形态/关键件，不含答案）；无 hint 回退 `gloss`。不改派生题库。 |
| KP 关联 | 题库 `kps` 是空表 ⇒ `engine.py` 加载时从 `questions.json` 里「同一单元文件」的选择题 kps 派生（462/519 可挂上，137 个 KP；其余按章兜底）。不重跑题库生成。 |
| 旧数据 | 旧 `vibe/` 目录不再读写（可手删）；旧内置精选 8 道的 solved 进度不迁移（#299 拍板接受）。 |

## 2.1 卡面约定

- 图标一律内联 SVG（`proofIcon`），**不用 emoji**（2026-12-14 用户要求）；
- 卡片动作只有【提交这一步】【提示】【换题】【撤销一步】：**不单设「跳过」**——引擎里「跳过」与「换题」都是 `mark-proof --skipped` + 取下一道，留两个按钮只会让人问「有区别吗」（2026-12-14 用户反馈）；文本/旧卡里的「跳过」tag 仍兼容，走同一条 `proof-skip` 路径。
- 按钮文案保持短标签，图标只做辅助。

## 3. 引擎（`courses/set-theory/knowledge/engine.py`）

state 字段（`new_state` 已加；`load_state` 兼容旧文件）：

```jsonc
"issued_proof": null,   // 进行中的证明题 id
"proof_body": [],       // 已接受步骤数组（不含结尾 sorry 占位）
"proof_done": {},       // id → true
"proof_stage": {},      // id → 已接受步骤数
"proof_skipped": [],    // 跳过/换题放弃的 id
"flow": {"served": 0, "lastExercise": 0}  // lastExercise = 上次练习时的已答选择题数（冷却）
```

命令（stdout 一个 JSON 对象；`--state` 必填）：

| 命令 | 作用 |
|---|---|
| `proof-next [--id]` | 恢复 `issued_proof`，否则按候选序发下一道；`--id` 指定题号（不需要改题库/重启 host）。返回 `{kind:"proof", exercise, body, stage, decision}`。 |
| `proof-save --proof --body <json>` | 落一条已判过的步骤（`proof_body`/`proof_stage`，不写 history）。 |
| `mark-proof --proof [--solved\|--skipped] [--stage N]` | 收口：写 `proof_done`/`proof_skipped`、清 `issued_proof`；`history` 追加 `{qid, kind:"proof", stage, solved, at}`（与选择题同表）。 |
| `skip-proof --proof` | 等价 `mark-proof --skipped`。 |
| `proof-rewind --proof --stage N` | 把 `proof_body` 截断到 N 步（撤销一步 = len-1；不存快照）；每个被接受的前缀都是判过的状态。 |
| `proof-hint --proof` | 返回课程 hints（无 hint 回退 gloss）；只读。 |

`next_step` 接线：

- 恢复顺序：`issued_proof` → `issued_code` → `issued_qid`；
- 穿插：**adaptive 与默认的 sequential（闯关）模式都插**。判据 = ①没有进行中的 proof/code、
  ②距上次练习的**已答选择题数** ≥ `params.proof.exerciseEvery`、③存在候选（候选 = 未做/未跳过，
  其 KP 被 ≥ `params.proof.minChoicePerKp` 道已答选择题覆盖、且该 KP 还没有 proof 收口；
  挂不上 KP 的题按章覆盖兜底），同章优先、按难度与 id 排序；④一次只插一道。
- 显式入口 `proof-next` 不穿插手也能要；「证明题 <id>」= 传题号。
- 默认参数（`params.json`，身份 `proof`）：`minChoicePerKp=3`、`exerciseEvery=8`；`exerciseEvery=0` 关闭穿插。

进度：`progress_snapshot`/`metrics_snapshot`/`map_snapshot` 均带证明题计数
（`proof.progress` / `metrics.proof` / `map.proof` + 每章 `proofSolved/proofTotal`），
进度卡显示「证明题 N/M」。

## 4. 服务层交互（host 不再有证明题状态）

唯一入口是 quiz service 的 `classifyFast`（`lib/proof-flow.mjs` 的 `classifyProofFast`）。
普通消息（求提示、问后台、退出、吐槽）分类为 `null` ⇒ `decideFast` 返回 `null` ⇒ `next()` 交主模型。

**动作协议**（卡片控件 → 普通 user 消息，走 composer 的同一提交路径）：

```
> <proof-id> · 提交这一步
<这一步的自然语言 / 一条 tactic>
```

| 控件 | 发出的消息 |
|---|---|
| 提交这一步 | 动作 tag + 卡片内输入框的内容 |
| 提示 | `> <id> · 提示` |
| 跳过 | `> <id> · 跳过` |
| 换题 | `> <id> · 换题` |
| 撤销一步 / 回到第 N 步 | `> <id> · 撤销一步` / `> <id> · 回到第 N 步` |

**提交链路**（只在点【提交这一步】时发生）：

1. `proof-next --id` 恢复 exercise / body / stage（body 必须属于这道题）；
2. 组临时文件：`header + body + 新步骤 + sorry`，`query state` 取当前剩余目标；
3. Host 注入的翻译器（`proofTranslator`，`purpose:'proof-translate'`，一次辅助调用、不进聊天）
   产出**只追加**的 `{"step":"<tactic 块>","note":"..."}`；`step` 为空/不是步骤 ⇒ note 卡，
   **不改 state**；
4. 候选 body 与当前相同（重复提交/原样返回）⇒ 不落账、不涨阶段；
5. `grade --json`：有 diagnostic ⇒ rejected 卡（code/行/message 原样、正文回填卡片输入框、
   证明体保持不变）；无 diagnostic ⇒ `proof-save`；
6. `decl.checked` ⇒ `mark-proof --solved`（闭合卡）；否则 `query state` 取新目标出目标卡。

**失败语义**：翻译超时/失败、引擎/判卷超时 ⇒ 说明卡（不改 state、不判分）；证明动作类型
属于 `QUIZ_TURN_TYPES` ⇒ 沿用 #284「做题回合绝不回落模型」守卫。补卡只在服务层做：
`cardNextQuestion`/`cardReplyFromNext` 处理引擎穿插发出的 `kind:"proof"`。

## 5. 卡片（client.js）

- **proof 卡**：题面 + 当前目标 + 卡片内步骤输入框 + `提交这一步 / 提示 / 跳过 / 换题`。
- **goal 卡**：状态 chip（open/closed/rejected/note/skipped）+ 阶段 + 带编号的已接受步骤
  （非最后一步可「回到第 N 步」）+ 目标 + 课程提示 + 诊断 + 同一组动作按钮（stage>0 多一个
  「撤销一步」）。`note`/`rejected` 卡有 `draft` 时输入框回填原文。
- 卡片仍 display-only：没有 composer 座位（`inputActions.setDraft`+`submit`）时不出控件；
  不 autoTag、不往输入框自动插东西。

## 6. 不变量与判据

| 历史 bug（#299） | 结构上如何避免 | 回归件 |
|---|---|---|
| 假阶段（body 没变也 stage+1） | 只追加；空 step / 候选相同 ⇒ 不落账 | `test/proof.test.mjs`「empty/non-step never advances」 |
| 吞消息（每句话都进翻译） | 分类只认动作 tag；自由文字 `classifyFast=null` | `test/proof.test.mjs`「only explicit card tags are actions」「decideFast … model turn」 |
| 丢 tag 后文字 | 动作 tag 只对应动作；提交正文按定义是这一步 | 「a prefilled step + 提交这一步 sends one tagged step message」 |
| 回合截胡（tool-result 续轮） | 沿用 `decideFast` 的最后一条非 user 守卫 | 「decideFast: tool continuations go to the model」 |
| 第二套状态机 | 证明题状态只在引擎 state；host 无 vibe 目录/分类/阶段 | 服务用例直接读写引擎 state 断言 |
| 不写工作区 | 判卷只用系统临时目录 | 「no workspace files are written」 |

引擎自检：`python3 courses/set-theory/knowledge/engine.py selftest`（含题库加载/public 白名单/
发题恢复/`--id`/收口 history/rewind/穿插 KP 与冷却闸门）。
