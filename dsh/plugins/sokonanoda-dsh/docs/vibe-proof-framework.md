# 证明题进题库：与选择题穿插的框架（草案）

状态：**草案**（2026-12-09）；host 侧 V1 已实现（见 `vibe-proof-fastpath.md` §10）；
**证明题题库已落地（#289，519 道，见 §2）**；引擎第 4 轨与穿插待做（另开）。
范围：把 vibe proof 的证明题做成题库里**一类 item**，和选择题一样由课程引擎
（`courses/set-theory/knowledge/engine.py`）调度、由快速路径发卡、由同一份状态记进度。
判定仍只走内核。

## 1. 现状：引擎里已经有三条 item 轨道

`engine.next_step()` 返回 `kind`，插件按 kind 出卡：

| kind | 数据 | 状态字段 | 卡片 |
|---|---|---|---|
| `question` | `data/questions.json`（1867 题，选择/开放） | `issued_qid`、`theta`、`wrong`、`history` | `question` |
| `card` | `data/cards.json` | `issued_card`、`taught` | `knowledge` / `lesson` |
| `code` | `data/code-exercises.json` + exercise-dataset | `issued_code`、`code_done`、`flow` | `code` |

**穿插先例已经存在**：`flow.codeEvery`（params 可调）每 N 个条目插一道代码题，
`code_next_step` 负责恢复/发下一道，`mark-code` 记完成。证明题照这条轨道加，
不另造一套会话。

## 2. 数据模型：`proof-exercises.json`（**已落地，#289**）

与 `code-exercises.json` 同构（多几个字段），作为课程派生数据：

- **单一事实源**：`courses/set-theory/knowledge/data/proof-exercises.json`
  （`soko.proof-exercises/1`），插件按仓库根读它。它是**派生数据，不手写题目内容**；
  唯一来源链是
  `courses/set-theory/units/**` + `units/solutions/**`
  → `courses/exercise-dataset/build.py` → `courses/exercise-dataset/data/set-theory.json`
  → `scripts/build-proof-exercises.py` → 本文件。
- **生成**：`python3 scripts/build-proof-exercises.py`（一次约 6–7 分钟，全是内核对拍）。
  选题由**内核预检**决定，不是人工挑：题目须是 `theorem` + `:= by` 模板且恰好一个
  `sorry`，且
  `imports + template` 单独判卷是 `exercise.open`、`imports + solution` 单独判卷是
  `decl.checked`，两边都 0 diagnostic。**单独**是关键：host 把 `template` 写成工作文件
  后用 `--root courses/set-theory` 判卷，**没有单元前缀**可用 ⇒ 依赖同单元前序声明的题
  被自动滤掉（所以题库比数据集小，这是预检口径不是漏题）。当前规模：
  **910 道题源 → 899 道静态可选 → template 自包含 723 → solution 自包含 519 → 收入 519 道**
  （难度 1/2/3 = 90/243/186，13 个章节都有题）。
- **难度映射**（写死、无随机；表同时写进生成物 `difficulty_by_chapter`）：

  | 难度 | 含义 | 章节 |
  |---|---|---|
  | 1 | 基础 | I.1 集合/子集/运算 · I.2 序对/关系/函数 |
  | 2 | 进阶 | I.3 像/原像/基数 · I.4 论域/悖论 · I.5 序/良序 · I.9 集族/广义并交 · I.10 闭包/等价 · I.11 集合代数 |
  | 3 | 深水 | I.6 序数 · I.7 选择公理/ZF · I.8 基数算术 · I.12 幂集/函数空间 · I.13 关系代数 |

  新增章节必须在脚本的 `DIFFICULTY_BY_CHAPTER` 里有条目，否则生成直接报错（不会
  静默给默认值）。
- **字段**：`id`（题目集 id，如 `set-theory/I.1/unit02-subsets-empty/subset_refl`）·
  `chapter`/`unit`/`title`/`prompt` · `gloss`（由 prompt 去掉「练习 N（T/L 类）：」标签
  生成的一句话）· `difficulty` · `source`（单元文件:行号）· `kps`（V1 空表：题源数据集
  没有 KP 标注，留给出题穿插）· `template`（imports + 带 `sorry` 的声明，可**直接判卷**）·
  `solution`（imports + 解答；只服务预检/回归，**绝不发客户端**）· `initial_goal`
  （生成时用 `query state` 在 `sorry` 处取的 `{goal, binders}`；host 现在仍现场算，
  字段为后续出题轨道预留）。
- **门禁**（两层，进 `scripts/soko gate` 与 CI）：
  - `python3 scripts/build-proof-exercises.py --check`（纯 python、约 0.1s，`gate --fast`
    也跑）：派生字段/顺序/计数与数据集逐字节对拍，且记录的 `source_fingerprint` 必须
    等于当前数据集 ⇒ 课程源动过就必须重新生成；
  - `python3 scripts/build-proof-exercises.py --precheck`（真内核，完整 gate 与 CI 跑，
    本机约 1 分 45 秒）：逐题判 `template` ⇒ `exercise.open`、`solution` ⇒
    `decl.checked`、0 diagnostic；`--selftest` 故意改坏一道，要求 `--check` 与
    `--precheck` 两边都判红（咬不住的守卫等于没有）；
  - 预检二进制：`--bin` / `$SOKONANODA_BIN`，否则退回 `scripts/soko`（与课程门禁同一条路）。
- **插件消费**：`lib/vibe-proof.mjs` 的 `loadDefaultBank(repoRoot)` 优先读这份生成物；
  仓库里没有（独立安装）时退回打包的 `data/vibe-proof-problems.json`。**精选 8 道保留**，
  按「声明名 + 章」去重且精选优先：`proof.p0x` id 不变 ⇒ 老进度不丢，新题接在精选之后。
- **不做**：不改 `questions.json`（选择题库）、不改 `exercise-dataset` 源（它继续是派生
  数据）、难度映射不与选择题 theta 耦合。

## 3. 引擎：第四条轨道 = `proof`

`engine.py` 里照 `code` 轨道的四件套加：

1. **加载/查找**：`load_proof_exercises(course)`、`find_proof_exercise(data, id)`、
   `public_proof_exercise()`（**白名单，不带 solution**，同 `public_code_exercise`）。
2. **状态**（`new_state` 增字段）：
   ```jsonc
   "issued_proof": null,          // 当前进行中的证明题 id
   "proof_done": {},              // id → true
   "proof_stage": {},             // id → 已完成阶段数（进度卡用）
   "proof_skipped": [],           // 跳过/放弃的 id
   "flow": {"served": 0}          // 已有；串行计数
   ```
3. **`proof_next_step(state, data)`**：恢复 `issued_proof`（未完成就重发，带
   `stage` 让目标卡回到上次阶段）→ 否则按 §4 策略挑一道 → 返回
   `{"kind":"proof","exercise":public_proof_exercise(...),"decision":{...}}`。
4. **`mark-proof` 命令**：`{proof, solved, stage}` → `proof_done[id]` / `proof_stage[id]`，
   `history` 追加一条 `{qid: id, kind: "proof", stage, at}`（与选择题历史同表，进度/复习共用）。

`next_step` 的接线（与代码题并列，**同一个 flow 计数**）：

- 恢复顺序：`issued_proof` → `issued_code` → `issued_qid`（进行中的练习优先于旧题）；
- 穿插判断放在现有 `flow.codeEvery` 同一段：先算 `exercise_due`（代码题或证明题），
  **同一次只插一道**，用冷却计数避免 code/proof 撞车；
- 显式「证明题」入口：`proof-next`（对应现有 `code-next`），不穿插手也能直接要。

## 4. 穿插策略（推荐：KP 关联 + 冷却兜底）

只按「每 N 题插一道」会把证明题变成随机抽查。推荐两级：

1. **KP 关联（主）**：证明题挂 `kps`；当一道证明题所属 KP 的最近选择题覆盖数 ≥
   `params.proof.minChoicePerKp`（默认 2）且该 KP 未被证明题覆盖时，把它列为候选。
   这样「先做题建立直觉，再用证明题收口」。
2. **冷却 + 难度（闸门）**：距离上一次练习（code 或 proof，`flow.served` 之差）≥
   `params.flow.exerciseEvery`（默认 4）；候选按「同单元 > 同章 > 其他」和难度匹配
   （`difficulty` 对齐当前 KP theta 档）排序；没有候选就跳过本轮插入。
3. **闯关模式（sequential）**：证明题作为单元的**收尾关**（该单元最后一道），由
   `learning_path.next_question` 在单元题走完后返回；不做中途插队。

参数进 `data/params.json`：`flow.exerciseEvery`、`proof.minChoicePerKp`、
`proof.maxStage`（V1 不限）。

## 5. 卡片与发卡链路

- **做题卡**（`proof`）：首行 `证明题 · <item id>`；标题/中文转述/声明/初始目标/
  可用 tactic。`initial_goal` 优先读题库字段（预检时算好），缺失时 host 现算。
- **目标卡**（`goal`）：阶段、累计 tactic、剩余目标、诊断。卡片头部显示
  `<item id> · 阶段 N`，tag 自动进输入框（新卡/半做的卡），同时作为快路径路由信号。
- **进度卡**（`progress`）：加一行「证明题 solved/total」，与代码题并列。
- 首行 item id 与选择题一致（`I.1.mem-1` 那种），答题历史里一眼能对上。

## 6. 会话与路由（host 快路径）

- 快路径判定新增一种情况：**会话里有未完成的证明题**（引擎 `issued_proof` 非空
  且未 done）⇒ 自然语言消息进 vibe 分支（翻译 → 落文件 → 判卷 → 目标卡）；
  字母/继续仍走选择题逻辑（只在没有进行中的证明题时）。
- 证明题完成或跳过后：`mark-proof` 落账，然后由引擎继续 `next_step`（可能回到
  选择题，也可能按 §4 出下一道练习）。
- 跳过：`跳过这道证明题` ⇒ `proof_skipped` + `mark-proof solved=false`，不算错题。
- 干净消息：出卡回合 host 内部完成（fs + grade），不产生 tool call；状态写
  `~/.dsh/state/sokonanoda-dsh/vibe/<session>/`，**不写工作区**（见
  `vibe-proof-fastpath.md`）。

## 7. 判据

- **引擎**：`python3 courses/set-theory/knowledge/engine.py selftest` +
  `simulate`；新增单测钉住：穿插序列（N 题里恰好一次练习、绕开冷却时不插）、
  `proof_next_step` 恢复、`mark-proof` 记 stage/solved、历史条目形状。
- **题库**：`scripts/build-proof-exercises.py --check`（派生对拍）+
  `--precheck`（逐题 `scripts/soko grade`：`template` → `exercise.open`、
  `solution` → `decl.checked`、0 diagnostic）+ `--selftest`（故意改坏一道必须判红）；
  两条都进 `scripts/soko gate` 与 CI（红一道不发）。
- **host**：分类（有证明题在途 ⇒ vibe）、阶段机、非法 tactic 不记 solved、
  翻译失败出 rejected 卡、回复只含一张卡。
- **真机**：选择题 → 证明题 → 选择题 的穿插可见；证明题做一半退出再回来能续；
  进度卡有证明题计数。

## 8. 不做（V1）

- 题库已自动生成（#289，519 道）；V1 仍不做 proof 出题穿插（引擎第 4 轨另开）；
- 不给证明题做 theta/难度自适应（先记 solved/skipped/stage，后续再入画像）；
- 不改 kernel、不改课程源；证明题的 `solution` 只服务预检，不进聊天。
