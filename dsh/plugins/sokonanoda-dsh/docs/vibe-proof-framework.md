# 证明题进题库：与选择题穿插的框架（草案）

状态：**草案**（2026-12-09）；host 侧 V1 已实现（见 `vibe-proof-fastpath.md` §10），引擎轨道与穿插待做。范围：把 vibe proof 的证明题做成题库里**一类
item**，和选择题一样由课程引擎（`courses/set-theory/knowledge/engine.py`）
调度、由快速路径发卡、由同一份状态记进度。判定仍只走内核。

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

## 2. 数据模型：`proof-exercises.json`

与 `code-exercises.json` **同构**（多两个字段），作为课程派生数据：

```jsonc
{
  "schema": "soko.proof-exercises/1",
  "course": "set-theory",
  "exercises": [{
    "id": "proof.i11.sdiff-inter-compl",
    "chapter": "I.11",
    "unit": "㉘ 集合代数",
    "title": "差就是交补",
    "gloss": "两边逐点都是「在 A 且不在 B」。",   // 中文一句话，卡片上显示
    "prompt": "证明：A \\ B = A ∩ Bᶜ。",
    "kps": ["kp.i11.sdiff"],                        // 与选择题共用知识点
    "difficulty": 2,
    "source": "units/I.11/unit28-set-algebra.sokonanoda:57",
    "hints": ["…"],                                 // 可选，按需给
    "template": "import lib.Set\n\ntheorem … := by\n  sorry\n", // 出题文件（公开）
    "solution": "import lib.Set\n\ntheorem … := by\n  …\n",      // 只给预检/回归，绝不发客户端
    "initial_goal": {"goal": "A \\ B = A ∩ Bᶜ", "binders": [ … ]}   // 见 §5
  }]
}
```

- **来源**：从 `courses/set-theory/units/**` 的练习 + `units/solutions/**` 派生；
  课程源仍是唯一真相，这份是派生物（`initial_goal` 由 `query state` 生成）。
- **预检**：入题库前逐题跑 `scripts/soko grade --root courses/set-theory <solution>`，
  `decl.checked` 且 0 diagnostic 才收；`template` 判卷必须是 `exercise.open`。
  这就是 issue #151 的「出题预检」口径，套在证明题上。
- V1 先落 **8–12 道**（已有 8 道见 `.vibe/problems/`），够验证穿插节奏；
  之后按单元补齐。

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
- **题库**：逐题 `scripts/soko grade` → `decl.checked`；`template` → `exercise.open`；
  预检脚本进 CI（红一道不发）。
- **host**：分类（有证明题在途 ⇒ vibe）、阶段机、非法 tactic 不记 solved、
  翻译失败出 rejected 卡、回复只含一张卡。
- **真机**：选择题 → 证明题 → 选择题 的穿插可见；证明题做一半退出再回来能续；
  进度卡有证明题计数。

## 8. 不做（V1）

- 不自动生成题库（先人工/半自动收 8–12 道）；
- 不给证明题做 theta/难度自适应（先记 solved/skipped/stage，后续再入画像）；
- 不改 kernel、不改课程源；证明题的 `solution` 只服务预检，不进聊天。
