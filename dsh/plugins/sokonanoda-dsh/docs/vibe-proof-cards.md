# vibe proof 卡片：做题卡 + 目标卡（含打 tag 按钮）

状态：**已实现**（2026-12-09）。范围：`sokonanoda-dsh` 客户端新增两个
`learn-card` 卡片类型，纯展示；不注册工具、不改判卷口径。

## 1. 为什么要卡片

vibe proof 的输入是自然语言（「先把 h 拆开，左边直接喂给…」），不是 tactic
代码。教练（模型）把话翻译成 tactic 写进后台 `.sokonanoda` 文件，内核判卷后
把状态回成卡片。于是两类卡片各管一头：

| kind | 名字 | 出现时机 | 数据来源 |
|---|---|---|---|
| `proof` | 做题卡 | 出一道题时（阶段 0） | 题目元信息 + 内核初始 goal |
| `goal` | 目标卡 | 每次翻译落盘之后 | `grade --json` + `query state` |

卡片只是渲染；**判定永远来自内核**。目标里的假设与 `⊢` 直接使用 `query state`
的 `binders` / `goal_runs`（与右侧栏 goal 面板同一份数据、同一套 semantic runs
上色），客户端不重算、不猜。

## 2. payload 契约

```jsonc
// 做题卡
{
  "kind": "proof",
  "payload": {
    "coach": true,                 // 教练卡：不显示 ⚡ 快思考徽标
    "id": "proof.p07-de-morgan-union", // 题号（可选）
    "source": "卷 I · 单元㉘",       // 题源（可选）
    "title": "并的补 = 补的交",
    "statement": "theorem compl_union (α : Type) (A B : Set α) :\n    (A ∪ B)ᶜ = Aᶜ ∩ Bᶜ",
    "gloss": "De Morgan：并的补等于补的交。",   // 中文转述（可选）
    "goals": [ /* query state 的 goals[] 原样 */ ],
    "available": ["intro / exact / apply / constructor / cases", "lib.Set"],
    "ask": "用中文说你的证明步骤；我逐条落成 tactic，再回一张目标卡。"
  }
}
```

```jsonc
// 目标卡
{
  "kind": "goal",
  "payload": {
    "coach": true,
    "problem": "proof.p07-de-morgan-union", // 题目编号：卡片头行与 composer tag 都用它
    "stage": 2,                    // 阶段号（题面 = 0）
    "status": "open",              // open | closed | rejected
    "tactics": ["apply Set.ext", "intro x"],   // 累计落子（含本轮）
    "goals": [ /* goals[] 原样；closed 时为空 */ ],
    "diagnostics": [ { "code": "elab-tactic-failed", "line": 13, "message": "…" } ],
    "note": "可选的一句话"
  }
}
```

## 3. 阶段与 tag（本次新增的按钮）

- **阶段 0 = 题面**；**阶段 N = 第 N 轮翻译落盘之后**。目标卡头行显示阶段号。
- 做题卡与目标卡右上角各有一个**小按钮**：
  - 做题卡：`⌖ 从题面改`；
  - 目标卡：`⌖ 从阶段 N 改`。
- 点它**不发送任何东西**：它往输入框里插入一个**原子 tag 块**
  （`inputActions.insertQuote`，显示成可删的引用块，不提交），然后把焦点交给输入框。
  学习者接着打自己的操作，最后点发送——tag 随这条消息一起到教练，
  消息里是 `> proof.p07-de-morgan-union · 题面` / `> proof.p07-de-morgan-union · 阶段 N`（题目编号 + 阶段，
  与目标卡头行同一串；没有题目编号时退化为 `阶段 N`）。
- 教练读消息开头的 tag，把后台文件回滚到该阶段快照
  （`stages/stage-<N>.sokonanoda`，目录见 fastpath §4），回一张该阶段的目标卡，然后按这条
  消息后半段的操作从那里接。失败的一步、译错的 tactic 都因此可以重来。
- 为什么用输入框里的原子块而不是按钮直接发：卡片是 display-only，交互仍然
  是「打字 + 发送」这一条路；tag 是这条消息的元信息，跟着消息走，历史里也看得见。
  没有 composer（或旧座位没有 `insertQuote`）时退化为把 tag 文本放进草稿，
  **仍然不发送**。

## 4. 渲染解剖

**做题卡**：`证明题` chip · 题号 · 右侧 tag 按钮 / 题源行 / 标题 / 中文转述 /
声明代码块（Lean 高亮）/ `当前目标`（假设逐行 `name : ty`，末尾 `⊢ 目标`）/
`可用：…` 一行 / 回答方式提示框。

**目标卡**：状态 chip（`还差 N 个目标` / `证明闭合` / `这一步内核不认`）· 阶段 ·
右侧 tag 按钮 / `已落 tactic` 代码块（累计，高亮）/ 目标块（多目标带 `目标 i/n`）/
诊断块（code · 行号 + message）/ 可选备注。`closed` 时显示 `没有剩余目标。`。

两种卡片都不带 ⚡ 徽标（`payload.coach === true`）；⚡ 只属于本地快路径出的卡片。

## 5. 判据

- `node dsh/plugins/sokonanoda-dsh/test/run.mjs`：两张卡的文本/结构、tag 按钮
  发出的**那条消息**、教练卡无 ⚡、坏 JSON fail open、CSS 规则存在。
- 真浏览器：`client.js` 本身就是发布产物，保存后 Host 的 bundle 轮询
  （`dsh-client-hmr`，500ms）会把该插件热换掉，不需要重启 DSH。
- 内核侧：host 的 `lib/vibe-proof.mjs` 只调 `scripts/soko grade --json` / `query state`，不重算判定。

## 6. 不做

- 不做卡片内编辑器（改代码仍由教练写后台文件）。
- 不做本地状态：阶段/快照由教练侧文件维护，聊天记录仍是唯一交互入口。
- 不在卡片里给提示或答案。
