# 卷 I 未结项（课程侧登记 · 下一位可直接接手）

> 为什么不在 `docs/gaps/ledger.jsonl` 里：那份台账记的是**语言/内核缺口**（G 系列），
> 且**当时正挂在内核线的在途改动里**（本仓库有并行会话）⇒ 课程侧的未结项登记在本文件 ✓
> （它是**课程**的未完成度，不是语言的缺口 ✓）。**格式固定**：编号 · 状态 · 零件判据 · 缺什么。

## ★ 2026-10-14 **隐变量适配收口复测**（W-3 遗留的 42 处）—— **8 处解锁 · 1 处真边界**

**为什么登记在这里** ✓：W-3 被标 `done`（`06d7e193`），但它的收口 commit **自己写着**
「进度 grep **54 → 42**」而 **42 处不在任何账上** ✗（队列 `open` 无 W-3、`ONBOARDING §0.2`
已摘掉 W-3、本文件也没登记 ⇒ 只活在 commit message + `STATUS.md` 一句里 ✗）——
**本条就是把那 42 处搬进账** ✓（用户 2026-10-14：「隐变量尽量和 lean4 对齐，**不要留半成品**」✓）。

**读数（确切命令 ✓）**：
```bash
grep -rnE "Exists\.intro α|Set\.subset α|Set\.mem α" courses/set-theory/ --include="*.sokonanoda" | grep -v "/gaps/" | wc -l
```
**42 → 34**（本轮解锁 **8** 处 ✓）。

**34 处的分层（逐处）**：

* **33 = 两份教学对照页的"地板"**（**故意保留** ✓，不是未适配 ✗）：
  `units/notation-cheatsheet.sokonanoda` **19** 命中 = 8 注释（速查表本体 + 三条使用规则）
  + 11 代码（9 个 `demo_*_pointful` 的签名 + `𝒫`/`ᶜ` 两个"底下站着什么"演示）；
  `units/solutions/notation-cheatsheet-solution.sokonanoda` **14** 命中 = 9 个
  `demo_*_pointful` 的签名与体。
  **判据**：画布文件头自述「③ **10 对演示 + 3 道练习**：它们是**证据**，不是课文 ——
  每一对把同一个命题的**记法版与点名版并排写一遍**」✓ ⇒ 点名形式就是这一页要展示的东西 ✓。
* **1 = 仍红（真边界 ✗）**：
  `units/solutions/I.13/unit37-solution.sokonanoda:70` 的
  `Exists.intro α (fun (b : α) => r a b ∧ r b c) a` 改自然写法后报
  `elab-unknown-identifier B` ✗。
  **根因（已钉）**：`crates/front/src/spine.rs::unfold_to_inductive` 对 **`@`-全显式 pp 形态**
  （`@Rel.comp α α α r r a c`）**先用 `UnfoldAlign::Short` 错位对齐** ✗，而它的 `done()`
  只判「头是不是归纳」⇒ **错位结果照样被收下** ✗ ⇒ 解出的谓词里留着 `Rel.comp` 的签名形参名
  `B`（**不在作用域**）⇒ 误导性诊断。
  **不是**"隐式类型参数没从期望类型取到"那一格 ✓（那一格本轮已补 ✓）。
  **候选修法（未做 ✗）**：`unfold_to_inductive` 的读法选择加一条「`@` 形态 ⇒ 先 `Old`」，
  或 `done()` 之外再加一条「展开后不许留签名形参裸名」的判据。
  **复现**：把该行改成 `Exists.intro a` ⇒ `grade` exit 1（原样 ⇒ exit 0）。

**本轮解锁的 8 处**（改前 `exit 1` ⇒ 改后 `exit 0` ✓；逐处读数见
`.cache/ux/fix-implK/VERDICT.md` §1.2）：`I.2/unit07:70` · `I.4/unit87:52` · `I.4/unit91:32` ·
`I.11/unit31:64` · `I.12/unit35:48` · `I.6/unit109:70,86,95`。
**引擎侧三处**（都在 `crates/front/src/compile/elab.rs`）：① 期望类型的**源级 δ 展开**
（声明类型是 **def 应用**时 `fun` 体拿不到期望类型 ✗）· ② 期望类型的 **binder 名对齐**
（pp 往返的防撞改名 `x___` 会留成**自由名** ✗）· ③ `mentions_names`/`mentions_any` 的
**遍历形状**补齐到与 `spine::mentions` 同款（`Expr::Notation` 整片漏检 ⇒ `suspect` 判不准 ✗）。
**门禁** ✓：`check.py` **258 目标 · 2190 checked · 0 判负**（一个没掉 ✓）·
`notation-lint` exit 0 · 豁免标记 **711 → 709**（**只减不增** ✓）。

## ★ 2026-10-14 **LAST-P 轮：最后 1 处已解锁 ⇒ `IMPLICIT-13-REMAINING` 13/13 结案** ✓

**结论** ✓：`I.4/unit12-solution:351` 的**自然写法**（`Exists.intro (f x) (And.intro …)`）
在**默认引擎**上 `grade` **exit 0** ✓（改前 exit 1 `kernel-expected-sort`）⇒
**课程树该处已改自然写法** ✓、**标记 698 → 698**（**只减不增** ✓）。

**根因（钉到行 ✓）**：两处**独立**缺陷叠在同一格上 ——
① `crates/front/src/compile/pp_shape.rs`（新模块）的「**pp 形态常量脊不是合法的源级项**」：
`operand_type_expr` 问内核要来的类型文本是 **pp 形态**（**只丢第一个隐式实参**）——
`Function.comp`（`{α}{β}{γ}(g)(f) -> α -> γ`，**6 层**、`implicit_prefix = 3`）渲成
`Function.comp β γ g f x`（**5 个实参**）⇒ 旧写法逐位对齐把它读成
`α:=β, β:=γ, γ:=g, g:=f, f:=x` ⇒ **结果类型 `α → γ` 变成 `β → g`**（`g` 是**函数**、
却被当类型用）⇒ 内核 `expected a sort, got: Pi ( : β), γ` ✓。判据（三条合取 ✓）：
头是常量 · `implicit_prefix >= 2` · **实参比层数正好少一**且**逐位对齐可证明读不通**
⇒ 该类型当作「拿不到类型」交回**路线②（期望类型）** ✓。
② `meta::MetaCtx::default_unresolved` 的 E19 借用规则在 **`Prop` 位**上也生效
（`And.intro {a b : Prop}` 两位域**都是 `Prop`** ⇒ `same_shape` 判同形 ⇒ `a` 借走 `b` 的值 ✗）
⇒ `pp_shape::borrowable` 收窄到「**`Prop` 位不借**」✓（`Type` 位的 E19 行为不变 ✓）。

**判据读数** ✓：该处 **exit 1 → exit 0** ✓ · 树上 12 处 **7/7 绿**（**一处没掉** ✓）·
`lib/Rel` **59/0** ✓ · `lib/Set` **28/0** ✓ · 门禁 **258 目标 · 2190 checked · 915 open · 0 判负** ✓ ·
反向验证 `SOKO_PP_SHAPE=0` ⇒ 该处**回红**（诊断逐字相同 ✓）· **零内核改动** ✓。

## ★ 2026-10-14 **SPINE-M 轮：13 处的根因逐处量清 · 决定性修法实测 7/13 · 但带 4 处库回归 ⇒ 回退** ✗

**SPINE-N 轮（2026-10-14）结论** ✓：**引擎修已落地**（`crates/front`：`expected_spine` 前导实参补齐 + 源级 δ 展开，
**零内核改动**）⇒ **13 处探针 12/13 解锁**、**课程树上 12 处已改自然写法并删失效标记**（标记 709 → 698 ✓）；
**基线对照**：树上 12 处 **基线引擎 7/7 红 · 新引擎 7/7 绿** ✓；**课程门禁 258/2190/915/0 判负** ✓；
**上一轮的 4 处库回归（`lib/Rel:434` + `lib/Set:236-238`）归零** ✓（`lib/Rel` 59/0 · `lib/Set` 28/0）；
反向验证 `SOKO_EXPECTED_SPINE=0` ⇒ 全回红 ✓。⚠ **仍余 1 处**：`I.4/unit12-solution:351`
（诊断变成 `kernel-expected-sort`，未过）⇒ **如实留在原地** ✗。

**本轮做了什么** ✓：把 `IMPLICIT-13-REMAINING` 的 13 处**逐处**在**基线引擎**
（`44b1692d` 现编，`strings | grep -c SOKO_EXPECTED` = **0** ✓ = implK 之前 ✓）与**自编引擎**上量了
诊断；把 `OPEN-ITEMS` 记的两个候选修法**都实现并实测**；**逐处读数见
`.cache/ux/fix-spineM/VERDICT.md`**（**未 commit** ✓）。

**结论（如实）** ✗：**13 处一处都没解锁** —— 树上**引擎改动全部回退** ✓，课程侧**一处未改** ✓，
门禁回到 **258 目标 · 2190 checked · 915 open · 0 判负** ✓。

### 1. 诊断**更正**（实测 ✓）：登记的「两类诊断」是 **Form A** 的，不是自然形的 ✗

`expected a pi type, got: <类型>` / `期望 Sort(1)，实际是 ∀(…)` **只在 Form A**
（**只删类型、保留谓词**：`Exists.intro (fun (b : α) => r a b ∧ r b c) a`）上复现 ✓ ——
`u08s:263` ⇒ `expected a pi type, got: Two.[]` · `u36:32` ⇒ `第 11 个绑元（C）` ·
`u37:70`/`u12:343` ⇒ `期望 Sort(1)，实际是 ∀(…), Sort(0)` ✓。
**自然形**（`Exists.intro w hw`）的实测诊断是**一族**：`elab-unknown-identifier <签名形参名>`
（`α`/`B`，**不在作用域**）**或** `kernel-rejected 类型不匹配`（那个裸名**恰好**与作用域里的
变量同名 ⇒ elaborate 得过去、内核才炸 ✗）—— `u12:351`/`u36:32,105` 是后者 ✓。

### 2. `unit37` 的决定性命中：**源记法节点**（**不是** pp 全显式脊 ✗ —— 登记那句要更正 ✓）

实测两条输入都到 `implicit.rs:754`（路线②）：
① `(r • r) a c`（**源记法节点**，`nconst=2`，`extra=[a,c]`）—— `Short`/`Old` **都救不了** ✗
（`Rel.comp` 的前导隐式 `A`/`B`/`C` **根本不在源 AST 里**）；
② `@Rel.comp α α α r r a c`（**pp 往返的全显式脊**，`nconst=5`）—— `Short` **错位**
（`r := α, s := α` ⇒ 展开出 `(∃ (b : B), (α α b) ∧ (α b r)) r a c`），`Old` **正确**
（`A:=α,B:=α,C:=α,r:=r,s:=r` ⇒ `∃ (b : α), (r a b) ∧ (r b c)` ✓）。
**`done()` 为什么收下错位结果**：它只问「头是不是归纳表成员」—— 错位结果的头**仍是 `Exists`** ⇒ 真 ⇒
在 `unfold_to_inductive:234` 直接 `return` ✗（谁先试谁赢）。

### 3. 两个候选修法：**都做了** ✓ · 各自的实测

* **候选①「`@` 形态 ⇒ 先 `Old`」**：实现 ✓（`@` 位 **且** 实参数 ≥ 形参数）——
  **13 处仍 13/13 红** ✗（决定性命中是 ① 源记法节点）；且**单独开它**会把
  `lib/Rel` **59/0 → 48/11** ✗、`lib/Set` **28/0 → 27/3** ✗ ⇒ **有回归，不发** ✗。
* **候选②「展开后不许留签名形参裸名」**：实现 ✓（binder-aware 自由出现检查 + 出口拒绝 +
  新开关 `SOKO_UNFOLD_SOUND`，**不动** implK 的两条 ✓）—— 诊断从误导性的 `unknown identifier B`
  变成诚实的 `elab-implicit-argument-unsolved` ✓，**但 13 处仍红** ✗；
  且**破 `SOKO_METAVAR=0` 逃生门** ✗（`lib/Rel` **59/0 → 48/1**）——
  **根因**：`lib/Rel:225`（`Rel.comp_mono`）同形，而那里漏出的 `B` **恰好是作用域里的类型参数**
  ⇒ 展开结果**恰好是对的** ✓ ⇒ **「漏裸名」不能一刀切** ✗，而 **scope-free 的判据在原理上
  分不开这两者** ✓（两次实测）。

### 4. ⭐ 决定性的一条（**新发现** ✓，下一轮从这里接）：**补出记法头的前导隐式实参**

把期望类型里「带前导隐式形参的记法头」**重写成全显式应用脊**
（`(r • r) a c` → `@Rel.comp α α α r r a c`，前导实参用现成的 `notation_prefix_args` 解 ✓）
⇒ **实测 13 处 → 7 处 `exit 0`** ✓（`I.13/unit36:32,105` · `unit37:70` · `unit39:77,111` ·
`unit45:102,122`）。**两条拦路（都实测）** ✗：
1. **栈溢出**：`notation_prefix_args` 会为**非局部变量**的操作数问内核 ⇒ **重编前缀** ⇒ 又落回
   接线点 ⇒ 无限递归（`exit=134` / `thread 'main' has overflowed its stack`，`I.3/unit08-solution` ✓）；
   加**重入闸门**更坏（`lib.Rel`/`lib.Set` 连锁失败 ✗）。
2. **残余回归**：收窄成**零内核调用**的求解器（操作数类型只从 `scope` 的**书写类型**取）
   + `implicit_prefix >= 3` 之后，**仍留** `lib/Rel:434` ✗ 与 `lib/Set:236,237,238` ✗
   （后者**与重写无关** —— `SOKO_EXPECTED_SPINE=0` 同样 3 处 ⇒ 是 `@`⇒`Old` 的账）；
   **课程门禁实测 225 处判负** ✗ ⇒ **不可发** ⇒ 回退 ✓。

**下一轮的两个入口** ✓：① 给前导实参求解器一条**不重编前缀**的类型通道（`known` 的**签名文本**
+ 把 `Forall` 归一成 `Arrow`）⇒ 覆盖 6 处 `Set.image`（`f '' A`，操作数是 `def` 常量 ✗）；
② 在 `lib/Rel:434` / `lib/Set:236-238` 上做**逐层隔离**，把 `@`⇒`Old` 与重写的账分开 ✓。

**Lean 4 对照** ✓（`Elab/App.lean:1113/1164/1455` · `Meta/ExprDefEq.lean:1104-1135`）：
`expectedType?` 在 Lean 是**项**、前导隐式由 `consumeImplicits` 的元变量**写进项** ⇒
δ 展开在 **de Bruijn 层**做、**不存在**「形参名没代换到」✗；我们在源级按**名字**代换 ⇒
必须**显式**补那一步（§4 就是它 ✓）。**另一格未动** ✗：非模式 flex 方程
（`?p w =?= …`）Lean **推迟**、我们直接解出**错**的 `p`（撞成「两条线索互相矛盾」）。

## ★ 2026-10-08 收口批次（**一次收 20 条** ✓）

**触发** ✓：内核侧 **G-73 家族**（`docs/gaps/ledger.jsonl` 的 G-73 / G-85 等）**已 `fixed`** ✓
⇒ 课程侧登记为"内核墙"的形态**当场逐条复测** ✓。

**结果** ✓：**C-113…C-132 全部收口** ✓ ——
其中 **C-113…C-116 / C-118…C-120 / C-123…C-130** 是**真交付** ✓（库引理 + 单元练习）；
**C-117 / C-121 / C-122 / C-131 / C-132** 是"当时正确、**今天被推翻**"的判定 ✓（非缺口 / 环境 / 盘点类 ✓）。

**数字** ✓：`gaps/*.sh` 复现件 **7 → 14 条** ✓（新增 7 条，**全部 exit 0** ✓，且逐族做过反向验证 ✓）；
课程侧新增**库引理 24 条** ✓（`Equiv` +6 · `Cardinal` +8 · `ZF` +4 · `Rel` +3 · `Ordinal` +2 · `SUnion` +1 ✓）
+ **单元练习 3 条** ✓（`unit109` 逆引理与结合律 ✓ · `unit113` Cantor 两题 ✓）。

**环境前提** ✓：`git status --short crates/` **为空** ✓（非空时读数不可信 —— 见 C-132 ✓）。

**一句话复核** ✓：
```bash
python3 courses/set-theory/tools/check.py --gaps-only          # 14 条复现件（应全绿）
bash courses/set-theory/tools/check-lib-closure.sh             # 库可组合（跨模块无重名 + 全量 import）
```

**残留边界（如实记 ✓，都不是本轮登记项 ✓）**：
① `def` 头形态的函数**直接续应用**仍红 ✗（λ 落地即可绕 ✓ —— 见 C-118/C-119 ✓）；
② 带前导隐式的常量写在**嵌套实参位**时隐式补不出来 ✗（写全或 λ 落地 ✓ —— 见 C-115 ✓）；
③ λ 体写成**类型标注** `(e : T)` 时仍解析失败 ✗（见 C-127 ✓）；
④ ~~`Or.elim` 的实参序与 Lean 4 相反~~ —— **2026-12-15 已对齐 Lean 4**（`Or.elim h f g`，主前提 `h` 在前 ✓），不再是边界（见 C-113 ✓）；
⑤ `|>` 不在教学语法里 ✗（见 C-128 ✓）。

## C-01（**closed** · 2026-10-02 第 681 轮）序数三歧的**装配** —— `ordinal_trichotomy` **已判绿** ✓

- **目标命题**（Enderton §7.4 定理 7M）：`E x y ∨ x = y ∨ E y x` ✓（对序数 `x, y` ✓）。
- **零件状态：全绿** ✓ —— 判据 `courses/set-theory/units/solutions/I.6/unit108-solution.sokonanoda`
  （10 条声明 `bisect` 全 ok ✓）：`ordinal_elems_ordinal` · `acc_of_wellFounded` · `ordinal_ind` ·
  `pred_subset_of_not_mem`（半边一）· `mem_of_exists_gap`（半边二）· `pred_subset_of_no_gap` ·
  `mem_or_pred_subset`（合流）✓。
- **装配状态：判红 3 次** ✗（第 678 轮 ✓）⇒ 按手册纪律「同一处连红 3 次 ⇒ 换招或降级」**降级交付** ✓，
  主定理**未进课程树** ✓（不在画布、不在解答 ✓）。
- **缺什么**（三条已定位的工程坑，**都不是内核墙** ✗）：
  1. **嵌套归纳的 motive 接线**：外层归纳的 step 必须返回 **`∀ y'` 形式的 motive** ✓
     ⇒ 内层归纳必须**用 λ 包住**再交出去 ✗（直接应用到具体 `y` 会报「期望 `Π z, …`」✓）；
  2. **`Or.elim` 的第二命题位**：`Classical.em P` 给的是 **`P ∨ ¬P`** ✓ ⇒ Q 位**必须写 `¬ P`** ✗
     （写成别的命题会报类型不匹配 ✓）；
  3. **`Eq.subst` 的谓词槽位**：要 `E x y` 就写 `fun w => E w y` ✓（写成 `fun w => E x w` 会把 `E x x` 证出来 ✗）。
- **还需要的数学前提**（**假设**，不是定理 ✓）：`E` 的**外延性**
  `∀z, E z x → E z y ⇒ ∀z, E z y → E z x ⇒ x = y` ✓ —— 本课里 `E` 是**抽象关系** ✓，
  所以外延性要作为**参数**引进 ✓（画布头部已如实标注 ✓）。
- **复现件（登记在册 ✓，G7 重放）**：`courses/set-theory/gaps/C-01-trichotomy-assembly.sh` ——
  一条命令：`bash courses/set-theory/gaps/C-01-trichotomy-assembly.sh`（断言：定理在 · `decl_checked>0` ·
  `exercise_open==0` · 无拒绝）。**反向验证实测（第 682 轮）**：证明体换成 `sorry` ⇒ **exit 1**
  「✗ C-01 回归：exercise_open=1」✓；恢复 ⇒ **exit 0**「✓ … checked=11 · exercise_open=0 · failed=0」✓。
  门禁侧：`python3 courses/set-theory/tools/check.py --gaps-only` ⇒ 正向 exit 0 ✓ / 注入后 exit 1 ✓。
- **怎么验** ✓ **已完成**：判据 = `courses/set-theory/units/solutions/I.6/unit108-solution.sokonanoda` 的
  `ordinal_trichotomy` ✓ —— `python3 /tmp/soko/bisect.py <该文件>` 输出
  **`[11] ok theorem ordinal_trichotomy … (checked=11)` · ALL GREEN** ✓；
  画布同步加了这条练习（`units/I.6/unit108-trichotomy.sokonanoda`，8 个练习 ✓），
  单元标题改为「序数三歧（引理与装配）」✓，`course.json` 配额 78 ✓；
  门禁 **236/1998/881/0** ✓（`checked` 比上一轮 +1 = 这条主定理 ✓）。
- **⚠ 上一轮记的三条"坑"里，只有第 ③ 条是真因** ✓（本轮用 `sorry` 叶子做**逐层隔离**换来 ✓）：
  * ①②（"嵌套归纳的 motive 要 λ 包住" ✗ / "`Or.elim` 的 Q 位要写 `¬P`" ✗）**其实是**：
    motive 接线**本来就对**（隔离件 `t_outer` / `t_inner` 都 ok ✓），Q 位也**本来就没写错** ✗；
  * **真因三条** ✓：**(a)** `hext z v` 的**两个包含关系顺序传反**（第一参数要 `∀z, E z z₀ → E z z₁`）✗；
    **(b)** `ihz w hw v …` 的**序数性参数给了 `w` 的而不是 `v` 的** ✗；
    **(c)** 第二分支返回的**析取太窄**（缺一层 `Or.inr` 包裹）✗。
  ⇒ **教训** ✓：**"猜根因"不如"逐层隔离"** —— 用 `sorry` 当叶子（它**不算失败** ✓）把大证明切成
  外层 / 内层 / 叶子三段，一轮就定位 ✓（而按猜测改了三轮都没中 ✗）。

## C-02（**closed** · 2026-10-02 第 680 轮）`Acc.rec` 的计算规则 —— **是拼法边界，已解** ✓

- **目标**（序数算术的前提 ✓）：把良基递归子的**计算规则**写成定理 ✓，例如
  `Eq Nat (Acc.rec α E (fun z _ => Nat) step x (Acc.intro α E x hr)) (step x hr (fun y hy => Acc.rec … y (hr y hy)))` ✓
  —— 有了它才能证 `x + 0 = x` 与加法结合律 ✓。
- **实测（第 679 轮）** ✓：
  * ✅ **定义侧判绿**：`def p_one (α) (E) (x) (h : Acc α E x) : Nat := Acc.rec α E (fun z _ => Nat) (…) x h`
    ⇒ `bisect` **ok** ✓（**用良基递归真的能定义到 Type 层的函数** ✓ —— G-56/G-58 的收益 ✓）；
  * ❌ **等式侧判红**：把同一条归约写成定理 ⇒ `类型不匹配：期望 Sort(0)，实际是 Sort(1)` ✓。
- **已试的拼法**（两种都红 ✗）：① motive 用**变量** `β : Type` ✓；② motive 用**具体类型** `Nat` ✓。
  **未试**（因运行器不可用 ✗，见下）：③ 显式宇宙 `Eq.{1}` / `Eq.refl.{1}` 的写法 ✓ ——
  手册里「等式族证明项的宇宙层级」是**已记的同类边界** ✓，所以 ③ **值得先试** ✓。
- **最小复现**（放课程树内判卷 ✓；`import lib.Order` 提供 `Acc` ✓）：
  ```text
  def p_one (α : Type) (E : α → α → Prop) (x : α) (h : Acc α E x) : Nat :=
    Acc.rec α E (fun (z : α) (_ : Acc α E z) => Nat)
      (fun (z : α) (_hz : ∀ (y : α), E y z → Acc α E y)
        (_ih : ∀ (y : α) (hy : E y z), Nat) => Nat.succ Nat.zero) x h
  -- 判红：期望 Sort(0)，实际是 Sort(1)
  theorem p_one_eq (α : Type) (E : α → α → Prop) (x : α)
      (hr : ∀ (y : α), E y x → Acc α E y) :
      Eq Nat (p_one α E x (Acc.intro α E x hr)) (Nat.succ Nat.zero) :=
    Eq.refl Nat (Nat.succ Nat.zero)
  ```
- **影响**：**单元109（序数算术·加法）** 卡在这里 ✗ —— 递归**定义**能做 ✓，但**算不出来**（证不了计算规则 ⇒ 结合律无从谈起 ✗）。
- **收编去向**：应进 `docs/gaps/ledger.jsonl`（G 系列 ✓）—— **当时 `docs/gaps/` 正挂在内核线的在途改动里** ✓，
  故先登记在此 ✓；内核线空出手后请搬过去 ✓。
- **✅ 已收编为 G-73**（2026-10-02 内核线 · 台账搬运）：结论与本条一致（**不是墙，是等式族证明项的宇宙层级拼法** ✓），
  故**归并**进 `docs/gaps/ledger.jsonl` 的 **G-73**（形状 ③「`≠`/`=` 解不出宇宙层级」的**第二处落点**：等式在**定理陈述**里）✓；
  最小复现已并入 `docs/gaps/repro/G73-def-headed-term-boundaries.sokonanoda`（**②判红 / ③写显式宇宙判绿** 两态齐 ✓，
  自包含零 import ✓）—— 判据数字：`./target/debug/sokonanoda --json --no-project <该复现件>` ⇒ `decl.checked` **6 条**
  （含 `accConst` ✓ 与 `accConst_eq_explicit` ✓）· `diagnostic` **2 条** ⇒ rejected ✓。G-73 保持 **open**（绕法只摊薄代价 ✓）。

## C-03（**closed** · 2026-10-02 第 681 轮）运行器拒绝运行 —— **已解封** ✓

- **现象**（第 679 轮 ✓）：`scripts/soko` 报
  `refusing to run an unverified sokonanoda binary — cache(STALE: expected 0.81.0 darwin-arm64, found 0.73.0 …)` ✓。
- **成因** ✓：版本钉（`sokonanoda-version.txt` ✓）已被**内核线**升到 `0.81.0` ✓（`Cargo.toml`/`Cargo.lock`/
  `courses/set-theory/sokonanoda.toml` 都在其**在途**改动里 ✓），而仓库构建仍是 `0.80.0` ✓、缓存 `0.73.0` ✓。
- **影响**：**课程门禁与一切判卷暂不可跑** ✗（本轮因此**未开工新单元** ✓）。
- **复现件（登记在册 ✓，G7 重放）**：`courses/set-theory/gaps/C-03-runner-usable.sh` ——
  一条命令：`bash courses/set-theory/gaps/C-03-runner-usable.sh`；两态：
  (a) 真判卷一次 ⇒ `exit 0` 且自述版本 == 版本钉 ✓；(b) 注入原始坏状态
  （`SOKONANODA_VERSION=0.99.9` + 真判卷 ⇒ "钉到没有任何二进制匹配的版本"）⇒ **必须被拒**（实测 `exit 3`，
  「refusing to run an unverified sokonanoda binary … STALE」= 事故原样 ✓）。
  **反向验证实测**：把 (b) 的期望反过来 ⇒ 脚本判红 ✓；恢复 ⇒ 判绿 ✓。
  ⚠ 两条假注入教训（都踩过）：`0.73.0` **缓存里正好有** ⇒ 合法使用、不判红 ✗；
  `version --json` **不需要二进制** ⇒ 不经过"拒绝运行"那条路 ✗ ⇒ 注入必须配**真判卷调用** ✓。
- **出路** ✓ **已完成**：版本 bump 落地（内核线 `59201738` ✓，`Cargo.toml` = `requires` = `0.81.0` ✓）
  ⇒ **重建** ✓：`cargo build --release -p sokonanoda-cli` ⇒ `./target/release/sokonanoda --version`
  输出 **`sokonanoda 0.81.0`** ✓（1m48s ✓，**无版本耦合问题** ⇒ 无需另立条目 ✓）；
  判据 = `python3 courses/set-theory/tools/check.py --json` ⇒
  **234 目标 · 1983 checked · 876 open · 0 判负** ✓ —— 与重建前**逐项一致** ✓。

- **结论** ✓：**不是墙，是等式族证明项的宇宙层级拼法** ✓ —— 把等式写成**显式宇宙**
  `Eq.{1}` / `Eq.refl.{1}` 就**判绿** ✓（判据：`units/solutions/I.6/unit109-solution.sokonanoda`
  的 `ordinal_rec_nat_eq` ✓ —— 递归子对 `Acc.intro` 的归约是**定义性等式** ✓）。
  ⇒ 手册里「等式族证明项的宇宙层级」那条边界**又兑现一次** ✓。

## C-04（**closed · 非缺口（内核的正确行为）** · 2026-10-02 第 681 轮）**Prop → Type 的情形分析**判红

- **目标**：序数加法的**函数版**（按"是不是零 / 是不是后继"分支定义 ✓）。
- **实测**（第 680 轮）✗：`Or.elim` 的**动机位要落 `Type`**（如 `Nat`）时判红 ✓ ——
  `类型不匹配：期望 Sort(0)，实际是 Sort(1)` ✓（`Or` 是 `Prop` 且两个构造子 ⇒ 大消去被拒 ✓，
  这与 `Exists` 的情形同源 ✓）。
- **最小复现**：
  ```text
  def p_case (P : Prop) (a : Nat) (b : Nat) (h : P ∨ ¬ P) : Nat :=
    Or.elim P (¬ P) Nat h (fun (_ : P) => a) (fun (_ : ¬ P) => b)
  ```
- **影响**：**函数版**序数加法 ✗。**绕法（已采用 ✓）**：**关系版**加法（`AddsTo` 归纳关系 ✓，
  见单元109 ✓）—— 关系版不需要 Prop→Type 的情形分析 ✓，且结合律可在其上证明 ✓。
- **复现件（登记在册 ✓，G7 重放）**：`courses/set-theory/gaps/C-04-prop-to-type.sh`
  （两态：`…-reject.sokonanoda` **必须被拒** ✓ · `…-control.sokonanoda` 动机位落 `Prop` **必须判绿** ✓）
  —— 一条命令：`bash courses/set-theory/gaps/C-04-prop-to-type.sh`。
  **反向验证实测**：**原地**对调两条断言的角色 ⇒ **exit 1**（报「BAD C-04 #1: the large-elimination
  probe was ACCEPTED …」）✓；恢复 ⇒ **exit 0** ✓。⚠ 第一次反向验证是**空转**（脚本拷到 `/tmp` 跑 ⇒
  `ROOT` 解析成 `/` ⇒ 因路径缺失而失败）⇒ 已在原地重做 ✓。
- **定性（本轮，含判据）** ✓ **不是缺口** ✗ —— 是**内核的正确行为** ✓：
  * 判据一（**签名**）：`prelude/Prelude.sokonanoda:20` 是
    `theorem Or.elim {a b c : Prop} (h : Or a b) (f : a -> c) (g : b -> c) : c` ✓（2026-12-15 对齐 Lean 4 序）
    ⇒ 动机位**签名上就固定是 `Prop`** ✓ ⇒ **没有宇宙参数可以写成显式** ✗
    ⇒ C-02 那招（把等式写成 `Eq.{1}` ✓）**在此结构上不适用** ✓（C-02 能修是因为 `Eq.{u}` 有宇宙变量 ✓）；
  * 判据二（**探针**）：`def p_case_elim (P : Prop) (a b : Nat) (h : P ∨ ¬ P) : Nat :=
    Or.elim P (¬ P) Nat h (fun _ => a) (fun _ => b)` ⇒ `类型不匹配：期望 Sort(0)，实际是 Sort(1)` ✓；
  * **为什么这是对的** ✓：`Or` 是**两个构造子的 `Prop`** ✓，往 `Type` 消去会让结果**区分证明**
    ✗（与证明无关性冲突 ✓）—— 与 `lib/Exists` 头部已记的"**大消去仍然不可用，而且这是正确的行为**"✓ **同族** ✓。
- **绕法（已采用 ✓）**：**关系版**编码（`AddsTo` 归纳关系 ✓，见单元109 ✓）—— 不需要 Prop→Type 的情形分析 ✓。
- **收编去向**：可并入 `docs/gaps/ledger.jsonl` 的 **G-6** 那条作**补充说明**（"`Or` 同此，且是正确行为" ✓），
  但**不作为新缺口** ✗。

## C-05（**closed** · 2026-10-08 收口）序数加法的**结合律**（关系版）**已装配** ✓

- **目标**：`AddsTo x y z ⇒ AddsTo z w v ⇒ ∃ u, AddsTo y w u ∧ AddsTo x u v` ✓（即 `(x+y)+w = x+(y+w)` ✓）。
- **收口依据** ✓：当年卡在 `AddsTo.rec` 的**调用形状/动机接线** ✗（第 681 轮判红一次 ✓）—— 属 **G-73 家族**
  （`docs/gaps/ledger.jsonl` 的 G-73 现为 `fixed` ✓，2026-10-08）。修好后**一次就位** ✓，两条装配件都进了解答：
  * **逆引理** `addsTo_succ_inv` ✓ —— `AddsTo x (σ y) v ⇒ ∃ z, v = σ z ∧ AddsTo x y z` ✓，
    带两条**命题本身需要**的假设：`hne : ∀ w, σ w ≠ zero`（「`zero` 不是后继」✓）与
    `hinj : ∀ a b, σ a = σ b → a = b`（「后继单射」✓）——**不是排版** ✗：`AddsTo` 对**任意** `σ`/`zero` 定义，
    `σ` 恒取 `zero` 时结论假 ✓、非单射时索引对不齐 ✓；序数上这两条分别是「`∅` 不是后继」与「后继单射」✓；
  * **结合律** `addsTo_assoc` ✓ —— **不需要**逆引理：**对第二条推导归纳**（把 `h1` 的实例一般化 ✓），
    零情形取 `u := y` ✓、后继情形把归纳得到的 `u` 再套一层 `σ`（两次 `AddsTo.succ` ✓）。
- **三条关键写法** ✓（本轮换来，已写进画布头 ✓）：① recursor 的 **motive 是参数化的**（索引不吃统一 ✓）
  ⇒ 命题要写成 `∀ (y : α), b = σ y → …` 这种「把索引当参数」的形状 ✓；
  ② 结论是**函数型**时最后**必须继续应用** ✓（少了就报「期望 `Pi …`，实际是 …」✗）；
  ③ `∃` 一段式**要写类型标注** `∃ (z : α), …` ✓（否则 `elab-binder-notation-unsolved` ✗）。
- **落点** ✓：画布 `units/I.6/unit109-ordinal-rec.sokonanoda`（练习 6/7；**learner 的 `sorry` 保持 open ✓**）·
  解答 `units/solutions/I.6/unit109-solution.sokonanoda`（**11 条 checked · 0 open · 0 判负** ✓）。
- **复现件（登记在册 ✓，G7 重放）**：`courses/set-theory/gaps/C-05-addsTo-assoc.sh` ——
  一条命令：`bash courses/set-theory/gaps/C-05-addsTo-assoc.sh`；登记状态 **closed** ⇒ 期望与登记一致
  （两条装配件在解答与画布上都具名 ✓ · `checked≥11` · `exercise_open==0` · 无判负）⇒ **exit 0**；
  一旦装配件被删或被换成 `sorry` ⇒ **exit 1** ✓。
  **反向验证实测（2026-10-08）**：把 `addsTo_assoc` 的证明体换成 `sorry` ⇒ **exit 1**
  （「BAD C-05: grading rejected (exit=1, failed=2)」✓）；恢复 ⇒ **exit 0**
  （「OK C-05 matches the register: checked=11 exercise_open=0 failed=0」✓）。

## 110（**closed-green** · 2026-10-02 第 683 轮）选择公理的取数据 —— 关键步靠 **G-58 已修**

- **内容**（`courses/set-theory/units/I.6/unit110-choice.sokonanoda`，3 练习 + 1 演示，解答 **4 条全绿** ✓）：
  `choice_family`（**族版选择函数** `∀ i ∈ I, ∃ x, x ∈ F i ⇒ ∃ f, ∀ i ∈ I, f i ∈ F i` ✓ ——
  良序定理/基数可比性的第一步 ✓）· `choice_family_apply` · `choice_right_inverse`（满射的右逆 ✓）。
- **为什么以前写不了** ✓：从 `∀ a, ∃ b, …` **取出函数**要 Prop→Type 的取数据 ⇒ 台账 **G-58** 已修 +
  `lib/Choice` 的公理到位才成立 ✓。
- **复现件（登记在册 ✓，G7 重放）**：`courses/set-theory/gaps/C-110-choice-extraction.sh` ——
  一条命令：`bash courses/set-theory/gaps/C-110-choice-extraction.sh`；断言三件：
  ① 两条定理在；② **证明里真的调用了 `choice`**（两处调用点都在，不是被绕成别的东西）；
  ③ 判卷 `checked>0` · `exercise_open==0` · 无拒绝。
- **反向验证实测**：把 `choice_family` 的证明体换成 `sorry` ⇒ 脚本 **exit 1**
  「BAD 110: checked=… open=1（a proof was replaced by sorry?）」✓；恢复 ⇒ **exit 0**
  「OK 110 matches the register: checked=4 exercise_open=0 failed=0」✓（`git diff` 为空 ✓）。
- **写法教训（本轮换来，已写进画布头）**：`Exists.elim` 是**隐式实参**签名
  `{A}{p}{Q} (h) (f)` ⇒ 补不出来时**逐位写全** ✓；`choice` 的谓词里**别再写 `∈ B`** ✗（结论自带 ✓）；
  嵌套位置的等式写 **`Eq.{1}`** ✓。

## 111（**closed-green** · 2026-10-02 第 684 轮）ℕ 的算术律 —— 关键步靠 **G-76 已修**

- **内容**（`courses/set-theory/units/I.6/unit111-nat-arith.sokonanoda`，**7 练习** + 2 已证 `def`，
  解答 **13 条全绿** ✓）：`add` / `mul`（**自建**，对第二个参数用 `Nat.rec` 递归 ✓）·
  `add_zero` / `add_succ` / `mul_zero` / `mul_succ`（**定义性等式**，`Eq.refl` ✓）·
  `zero_add` / `succ_add` / `add_assoc` / `add_comm` · `add_rotate`（搬运助手 ✓）·
  `zero_mul` · **`mul_distrib`**（分配律 ✓）。
- **为什么必须自建** ✓：prelude **只有 `Nat` 的构造子与 `Nat.rec`**，**没有 `Nat.add`/`Nat.mul`** ✗
  ⇒ 课程自己定义再证律 ✓；**定义动机落 `Type`**（大消去 ✓）⇒ 靠 **G-76** 已修 ✓。
- **复现件（登记在册 ✓，G7 重放）**：`courses/set-theory/gaps/C-111-nat-induction.sh` ——
  一条命令：`bash courses/set-theory/gaps/C-111-nat-induction.sh`；断言四件：
  ① `add` **真的**由 `Nat.rec`（Type 动机）定义；② `mul` 同；③ 11 条律都在；
  ④ 判卷 `checked=13` · `exercise_open==0` · 无拒绝。
- **反向验证实测**：把 `add_comm` 的证明体换成 `sorry` ⇒ 脚本 **exit 1**
  「BAD 111: grading rejected (exit=1, failed=2)」✓；恢复 ⇒ **exit 0**
  「OK 111 matches the register: checked=13 exercise_open=0 failed=0」✓（`git diff` 为空 ✓）。

## C-112（**closed-green** · 2026-10-03 交付）Cantor–Bernstein（§四 第 6 项）—— **经选择公理**

- **目标命题**（Enderton §6.4 定理 6B · Halmos §22）：`A ≼ B` 且 `B ≼ A` ⇒ `A ≈ B` —— **已交付** ✓。
- **落在哪**：画布 `units/I.3/unit112-cantor-bernstein.sokonanoda`（20 条给定件 + **12 条练习** ✓）·
  解答 `units/solutions/I.3/unit112-solution.sokonanoda`（**32 条全绿 · 0 open · 0 判负** ✓，
  **全项风格、无 `by` 块** ✓ —— 手册「解答写法：项风格」）· `course.json` 章 **I.3**（像、原像与基数 ✓）。
- **数学骨架**（三段全绿 ✓）：① **交集版不动点** —— `C₀ = ⋂{C | C ⊆ A ∧ K(C) ⊆ C}`
  （`K(C) = A ∖ g '' (B ∖ f '' C)`，**单调** ✓）⇒ `K(C₀) ⊆ C₀`（`cbC0_in_fix` ✓）+
  `C₀ ⊆ K(C₀)`（`cbC0_subset_K` ✓，靠"`K(C₀) ∈ 𝓕` + 最小性"）⇒ **`K(C₀) = C₀`** ✓；
  ② **关系版图** `R(x,y) = (x ∈ C₀ ∧ f x = y) ∨ (x ∉ C₀ ∧ g y = x)`（`cbRel`，**Prop 层** ✓）
  ⇒ **四件**：全（`cbRel_total`）· 单值（`cbRel_single`）· 单射（`cbRel_inj`，用 `cbC0_gf`）·
  满（`cbRel_surj`，用 `C₀ ⊆ K(C₀)`）✓；③ **`choice` 取两次**（前向 + 反向）⇒ `Set.Equiv.mk` ✓。
- **⚠⚠ 诚实标注（原样保留，不许弱化）**：装配那一步用 **`choice`** 从"全 + 单值"的关系里取双射
  ⇒ **本课 CB 经选择公理** ✓；而 **CB 数学上不需要选择**（`g` 单射 ⇒ 前像唯一 ⇒ 确定摹状词即可）
  ⇒ **这是偏离，不是"标准证法"** ✗。零公理的 CB 要 `Exists` → `Type` 的安全消去（**G-6**，仍 open ✗）。
- **复现件（登记在册 ✓，G7 重放）**：`gaps/C-112-cantor-bernstein.sh` —— 登记 **closed-green**，
  三条断言：① 零件在（`Set.InjOn` / `choice` / `Set.sInter` ✓）；② **主定理在位且判绿**
  （`decl_checked>=32` · `exercise_open==0` · `failed==0` ✓）；③ **墙仍在**（CB 双射的**直接定义**
  仍判红 = **C-04 / G-6** ✓）。
- **反向验证实测（三段 ✓）**：正向 **exit 0** ✓；把解答里 `cantor_bernstein` 的**证明体换 `sorry`**
  ⇒ **exit 1**（「BAD 112: checked=31 (expect >= 32) open=1」✓）；注入"墙消失"（reject 探针换成
  判绿内容）⇒ **exit 1**（「BAD 112: the wall is GONE」✓）；两次恢复后 **exit 0** ✓（工作树无残留 ✓）。
- **推导件（留档 ✓）**：`gaps/C-112-cb-derivation.md`（§8 案情）· `gaps/C-112-cb-prop.sokonanoda`
  （第 1–4 步 7 条）· `gaps/C-112-cb-step5.sokonanoda`（第 5 步 32 条 = 单元解答的来源 ✓）。
- **语言侧边界（如实记 ✓，不是课程缺口）**：写这个单元实测到三条**子集边界**（已写进画布头部）：
  ① 同一个 `cases` 的**两条臂都再嵌 `cases`** ⇒ 声明被**吞掉** ✗；② `Exists.intro` 的**字面 λ 谓词**
  判红 ✗（改用**具名 def 谓词** ✓）；③ `Eq.{1}` 出现在 **`have` 的类型位**会解析错位 ✗。
  ⇒ 解答因此写成**全项风格 + `Or.elim` 证明项**（**多层 `cases` 一律不用** ✓）。

## C-113（**closed · 2026-10-08 收口**）结论是 `Or` 且两支为 **def-应用** 的声明被判 `rejected` ✗

- **收口（2026-10-08 实测 ✓）**：G-73 家族修好后，**结论是 `Or`、两支是 `def`-应用**的声明**判绿** ✓ ——
  夹具 `gaps/C-113-or-defapp.sokonanoda` 四条（`A ≈ B ∨ C ≈ D` 作假设/结论 ✓ · `A ≼ B ∨ C ≼ D` ✓ · CH 的现场形态 ✓ · `Or.elim` 动机位就是这种 `Or` ✓）**全 checked** ✓。
  ⇒ 当年"只能写 ∀-headed"的限制**不再存在** ✓（本单元现无 `ch_apply`/`ch_left`；形态按登记报文重建 ✓）。
- **两条新事实（比"判绿"更重要 ✓）**：
  > **2026-12-15 更新**：`Or.elim` 已对齐 Lean 4（`Or.elim h f g`，主前提 `h` 在前）—— 下面第 1 条是 2026-10-08 的历史记录。
  1. ⚠ **（历史）本语言 `Or.elim` 的实参序与 Lean 4 相反** ✗：本语言是 `Or.elim f g h`（主前提在**最后** ✓，与课程既有用法一致 ✓），
     Lean 4 是 `Or.elim h f g`（主前提在**最前** ✗）⇒ 登记表形态 1/2 的红**源于此** ✗，**不是**"动机位收不了 `False`" ✗
     （按本语言序写 `Or.elim h1 h2 (Classical.em P)` 判绿 ✓，`False` 动机位也判绿 ✓ —— 见 C-114 主干 ✓）。
  2. **残留（G-30 家族）**：`Or.elim` 的**分支里短写**（不给前导两支）在**不写出动机**时仍红 ✗；
     写出动机、或把两支写全，即判绿 ✓ —— 与"结论是 `Or`"无关（换成 `Prop` 变量同形同红 ✓）。
- **复现件（登记在册 ✓，G7 重放）**：`gaps/C-113-C-114-cantor.sh`（与 C-114 共用 ✓；G7 脚本 7 → 14 条 ✓）。

**症状**（`node scripts/soko query check --file <解答>` ✓）：

```
rejected: expected a pi type, got: ((Or.[] ((((Set.Equiv.[] Nat.[]) (Set.[] Nat.[])) (Set.univ.[] Nat.[])) $2)) …
```

**最小对照**（差别只在「`Or` 的两支是不是 def-应用」✓）：

```sokonanoda
axiom P : Prop
axiom Q : Prop
axiom h : P ∨ Q
theorem bare_or : P ∨ Q := h      -- ✓ 判绿（两支是 Prop 变量）
-- 同一形状，两支换成 `Set.Equiv`-应用（`≈`）⇒ ✗ rejected（上面那条报文）
```

**影响与绕行** ✓：单元113 的 `ch_apply` / `ch_left`（结论 = `Or` + 两支 `Set.Equiv`-应用 ✗）
**只能写成 ∀-headed 形态** ✓ —— 已按此绕行交付（单元113 判绿 ✓：`checked 4 · open 0 · failed 0` ✓）；
**本条目记录未修的边界本身** ✗。

**归属**：**G-73 家族**（def-headed 期望类型处补不出前导实参 ✗）⇒ 内核侧 ✓。
**复现口径（历史记录）**：收口前本条目不带 `.sh` ✓ —— **收口后**由 `gaps/C-113-or-defapp.sokonanoda` 夹具 + `gaps/C-113-C-114-cantor.sh` 覆盖 ✓（见上方收口块 ✓）。

## C-114（**closed · 2026-10-08 收口**）Cantor 对角线证明的**形态链** ✗

- **收口（2026-10-08 ✓）**：**Cantor 定理已交付并判绿** ✓ —— `cantor_no_le : ¬ ((𝒫 (@Set.univ Nat)) ≼ (@Set.univ Nat))`（**构造性** ✓，不用排中律 ✓）。
  落点 ✓：画布 `units/I.8/unit113-continuum-hypothesis.sokonanoda`（演示 `def cantorDiagonal` + 练习 7 `cantor_no_le` ✓，
  **learner 的 `sorry` 保持 open ✓**）· 解答 `units/solutions/I.8/unit113-solution.sokonanoda`（**12 checked · 0 open · 0 判负** ✓；`𝒫 univ` 的成员条件作**解答内辅助** `mem_powerset_univ_nat` ✓ —— 一般形式已在单元11 作过练习，**不重复出题** ✓）。
  骨架 ✓：`A := cantorDiagonal f`；`f A ∈ A` ⇒ 拆见证 `S` ⇒ 单射给 `S = A` ⇒ 把 `f A ∉ S` 搬成 `f A ∉ A` ⇒ 矛盾；再以 `A` 自身作见证构造 `f A ∈ A` ⇒ 矛盾 ✓。
- **登记五形态逐条回测 ✓**：**3/4/5 判绿** ✓（`Set.InjOn` 实参含 `diagonal f` ✓ · `∀ x, D x ↔ ¬ (f {x} = x)` ✓ · 拆两条蕴含 ✓）；
  **1/2 仍红** ✗，但根因是 **`Or.elim` 实参序 ≠ Lean 4**（见 C-113 第 1 条 ✓；**2026-12-15 已修**：`Or.elim` 对齐 Lean 4 序），**不是**"动机位收不了 `False`" ✗。
- ⚠ **登记草图那一步不成立** ✗：单射只给 `f x = f y ⇒ x = y`，**给不出** `f (diagonal f) = f {f (diagonal f)}` ⇒ 单点版 `diagonal` **载不动** Cantor ✓。
  ⇒ 画布那句"下一题用它反驳「𝒫 ℕ ≼ ℕ」"**已改** ✓（标明它是演示 def ✓）；判绿用的是 **`∃` 版 `cantorDiagonal`** ✓。
- **归属更正**：本条不是"内核墙挡住 Cantor" ✗，而是"**换一个对角集定义即可**" ✓（历史形态的红另有其因 ✓）。

**目标**：单元113 想加 `¬ (𝒫 ℕ ≼ ℕ)`（Cantor ✓）。**五个形态全部实测判红** ✗（判据 = `query check --root courses/set-theory`）：

> 下表是 2026-10-08 的旧序读数（历史记录）；2026-12-15 起 `Or.elim` 已对齐 Lean 4（`h` 在前）。

| # | 形态 | 读数 |
|---|---|---|
| 1 | `Or.elim (Classical.em P) h1 h2`，目标位 `False` | ✗ `期望 Pi (_ : P), False，实际是 Or P (Not P)` |
| 2 | 同上但**写全前导实参** `Or.elim P (P → False) False …` | ✗ **同一条报文** ⇒ 写全也救不了 |
| 3 | `Set.InjOn` 应用，实参含 **`diagonal f`（def-应用）** | ✗ `期望 Sort(0)，实际是 Nat` |
| 4 | 假设式 `hDdef : ∀ x, D x ↔ ¬ (f {x} = x)`（想避开 def 展开） | ✗ `期望 Sort(0)，实际是 Iff …`（= 手册「`↔`+`¬` 绑定注解」那条 ✓） |
| 5 | 同 4 但**拆成两条蕴含** ✓（手册的绕法 ✓） | ✗ `期望 Sort(0)，实际是 Nat` ⇒ **露出下一层** ✗ |

**已判绿的件**（留档，别重做 ✓）：`def diagonal` ✓（主干 `94e96775`）· `Classical.byContradiction P h : P` ✓ ·
`Set.InjOn` 应用（实参**全是不透明名字**）✓ · 单射性顶矛盾的 `Eq.subst` 目标形态 ✓（`inj-use` 探针 checked 7 ✓）。

**归属**：全部落在 **G-73 家族**（def-headed / 绑定注解处补不出前导实参 ✗）⇒ 内核侧 ✓。
**处置** ✓：**暂不做**（unit113 已有 `CH` 陈述 + 展开 + 独立性读评 ✓ 判绿 ✓）；Cantor 留待内核侧收敛后重开 ✓。

## C-115（**closed · 2026-10-08 收口**）`𝒫` 出现在**期望类型位**时补不出前导类型参数 ✗

- **收口（2026-10-08 ✓）**：登记的**两处卡点 + 补记 v0/v1/v2 全部判绿** ✓（当年的 `期望 Sort(0)，实际是 $13/$10/Sort(1)` 一条都不复现 ✓）；
  目标引理**已交付 `lib/Equiv.sokonanoda`** ✓（import 区加了一行 `import lib.Image` ✓）：
  `Set.mem_right_of_image_eq` · **`Set.image_injOn`**（`Set α` 作**元素类型**的高阶论域声明 ✓ —— 当年过不去的那一类 ✓）·
  `Set.image_mapsTo_powerset` · **`Set.Le.powerset`**（`A ≼ B ⇒ 𝒫 A ≼ 𝒫 B` ✓）。
- **残留（G-30 家族；库里都带 `soko:notation-ok` 标记 ✓）**：带前导隐式（Prop/Type）的常量写在**嵌套实参位**时隐式实参补不出来 ✗
  ⇒ 显式写全、或先 **λ 落地** ✓（期望类型已知处短写仍可用 ✓）。
- **复现件（登记在册 ✓，G7 重放）**：`gaps/C-115-C-116-powerset-le.sh` ✓。

**实测两处**（判据 = `query check --root courses/set-theory` ✓）：

| # | 位置 | 读数 |
|---|---|---|
| 1 | `Set.Le.elim α β A B ((𝒫 A) ≼ (𝒫 B)) h …` 的**动机位** | ✗ `类型不匹配：期望 Sort(0)，实际是 $13`（**改点名写法也同红** ✗ —— 已验证 ✓） |
| 2 | 声明类型位：`Set.InjOn (Set α) (Set β) (fun (S : Set α) => f '' S) (𝒫 A)` | ✗ `期望 Sort(0)，实际是 $10` |

**归属** ✓：**G-73 家族第 6 形态**（期望类型位上的 `𝒫`/def-应用补不出前导类型参数 ✗）⇒ 内核侧 ✓。
**绕行** ✓（推荐）：**把 `𝒫` 从声明类型里拿掉** —— 用**点态/显式前提**表达 ✓：
`S ∈ 𝒫 A` 改写成前提 `S ⊆ A` ✓；结论写成 `∀ S, S ⊆ A → f '' S ⊆ B` 这类形态 ✓。
**留档已判绿** ✓（别重做 ✓）：`Set.Le.trans`（`Set.Le.elim` 动机位放**不含 `𝒫`** 的 `(A ≼ C)` ✓ **判绿** ✓）·
`Set.Le.refl` ✓ · `Set.mem_image_intro/elim` ✓ · `Set.mem_powerset_iff`（**已在 `lib/Set` 的 `namespace Set` 里** ✓）·
像集单射的**证明体**（`Set.ext` + `mem_image_elim` + `hf` 先给 `y = x` 再搬运 ✓）**本身判绿** ✓，红的只是**声明类型** ✗。

### C-115 补记（2026-10-03 第 37/38 轮）：病根比"期望类型位上的 `𝒫`"**更深** ✗

**三版绕行全红** ✗（判据 = `query check --root courses/set-theory` ✓）：

| 版本 | 声明里还剩什么 | 读数 |
|---|---|---|
| v1 | `Set.InjOn (Set α) (Set β) (fun S => f '' S) (fun S => S ⊆ A)`（`𝒫` 已换成点态 λ ✓） | ✗ `期望 Sort(0)，实际是 $10` |
| v2 | 集合族**参数化** ✓：`(g : Set α → Set β) (hg : ∀ S, S ⊆ A → g S = f '' S)`，函数位与集合位**全是名字** ✓ | ✗ `期望 Sort(0)，实际是 **Sort(1)**` |
| v0 | `Set.InjOn (Set α) (Set β) (fun S => f '' S) (𝒫 A)` | ✗ 同族 |

⇒ **精确表述** ✓：**`Set.InjOn` 作用在"高阶论域"（`Set α` 作为元素类型）上的声明本身过不去** ✗ —— 与 `𝒫` 无关 ✓（v2 里已无 `𝒫`、无 λ ✓ 仍红 ✓）。
**绕行（最终）** ✓：**这类命题在本子集里不做** ✗ —— 改推**一阶/点态**条目 ✓（声明里不出现 `Set α` 作为元素类型 ✓，如已判绿的 `Set.Le.trans`/`Set.Le.refl` ✓）。
**归属** ✓：G-73 家族（本子集的类型层限制 ✗）⇒ 内核侧 ✓。

## C-116（**closed · 2026-10-08 收口**）`Eq` 嵌套链出现在 `Set.InjOn` 证明体里判红 ✗

- **收口（2026-10-08 ✓）**：辅助引理 `Set.injOn_of_leftInvOn` 与目标 **`Set.Le.of_equiv`**（`A ≈ B ⇒ A ≼ B` ✓）**判绿并已入 `lib/Equiv`** ✓ ——
  当年"证明体里的 `Eq` 嵌套链"✗（`期望 Sort(0)，实际是 Sort(1)`）随 G-73 家族修复一并消失 ✓。
- **复现件**：`gaps/C-115-C-116-powerset-le.sh` ✓（与 C-115 共用）。

**目标**：`lib/Equiv` 加 `Set.Le.of_equiv`（`A ≈ B → A ≼ B` ✓）。**定位过程全部实测** ✓（判据 `query check --root courses/set-theory`）：

| 对照 | 读数 | 排除了什么 |
|---|---|---|
| `a1 : Set.InjOn α β f A → Set.InjOn α β f A` | **✓ 绿** | `Set.InjOn` **无罪** ✓ |
| `a2 : Set.LeftInvOn α β g f A → Set.LeftInvOn α β g f A` | **✓ 绿** | `Set.LeftInvOn` **无罪** ✓ |
| `a3 : A ≈ B → A ≈ B`（跨类型 ✓） | **✓ 绿** | `≈` 记法 **无罪** ✓ |
| `Set.Equiv.elim … (A ≈ B) h (fun f g … => h)` | **✓ 绿** | `Set.Equiv.elim` + 6 参续延 **无罪** ✓ |
| 辅助引理 `Set.injOn_of_leftInvOn … : Set.InjOn α β f A`（体 = `Eq.trans` 套 `Eq.trans` 套 `Eq.symm` + `Eq.subst` ✗） | ✗ `line 3`：`期望 Sort(0)，实际是 Sort(1)` | **病根 = 证明体里的 `Eq` 嵌套链** ✗ |

**归属** ✓：与 C-115 同族（本子集的**类型层/elaboration 限制** ✗）⇒ 内核侧 ✓。
**绕行（本轮采用）** ✓：**换靶** ✗ —— S-B 内容推进改走**已判绿的形态族** ✓（一阶 `≼` 链 ✓、`Set.Le.trans/refl` ✓）；
`Set.Le.of_equiv` 与 `Set.Le.powerset` **一并搁置** ✗，待内核侧收敛后重开 ✓。
**留档已判绿** ✓（别重做 ✓）：`Set.Le.trans` ✓ · `Set.Le.refl` ✓ · 上述 `a1/a2/a3` 与 `t3` ✓ · `Set.mem_image_intro/elim` ✓ · `mem_powerset_iff`（库内 ✓）。

## C-117（**closed · 2026-10-08 收口**）`unit19` 局部引理与库 `Set.Le.*` **同义并存** ✗

- **收口（2026-10-08 ✓）**：本条已在 **更正**里撤销（"建议迁移"是错的 ✗）—— `unit19` 四条是**教学练习** ✓、库 `Set.Le.*` 是**地基** ✓，并存正确 ✓；
  今天复确认 ✓：`unit19` 画布 3 checked · 12 open（**learner 的 `sorry` 保持 ✓**）· 解答 15 checked · 0 open ✓；门禁 `--only 19` **exit 0** ✓。
  ⇒ 状态改记 **closed（非缺口 ✓）**；**不做**任何"迁移/删单元引理"的动作 ✗。本条**不带 `.sh`** ✓（非缺口、无"墙"可复现 ✓）。

**实测**（`grep -n "^theorem" courses/set-theory/units/I.8/unit19-cardinal-le.sokonanoda` ✓）：
`unit19` 画布**早就自建**了 `le_refl` ✓ · `subset_le` ✓ · `le_trans` ✓ · `le_of_subset_le` ✓（**裸名** ✓），
而本轮又在 `lib/Equiv` 立了同义的 `Set.Le.refl` ✓ · `Set.Le.of_subset` ✓ · `Set.Le.trans` ✓ · `Set.Le.mono_right` ✓。
**名字不同 ⇒ 不判红** ✓（`import-name-collision` 查的是**同名** ✓），但按手册那条
「**库该有 ≠ 重复一份**：若是普遍需要，正确做法是把**单元里那份**搬进库并改调用点 ✓」⇒ 现状**不合手册口径** ✗。
**处置（建议，未做）** ✓：把 `unit19` 的局部四条**删掉** ✗、调用点改用 `Set.Le.*` ✓（画布 + 解答同步 ✓；
注意先分清哪几条是**画布练习**（删了会影响 G4 覆盖 ✗）哪几条只是**解答里的辅助** ✓）。
**优先级** ✓：低（当前全绿 ✓ 无冲突 ✓）；**不必**在预算紧时硬做 ✗。

### C-117 更正（2026-10-03 第 62 轮）：**"建议迁移"是错的** ✗ —— 实为**非缺口** ✓

**实测**（逐条数画布/解答 ✓）：`le_refl` · `subset_le` · `le_trans` · `le_of_subset_le` 四条
**在 `unit19` 画布里各 1 处、解答里各 1 处** ✓，且画布那四处**都是 `sorry` 练习** ✓
（例：`theorem le_trans … : A ≼ C := by sorry` ✓）。

⇒ **它们是单元的教学练习** ✓，**不是"意外的重复"** ✗ ⇒ **删掉就是删课** ✗✗（还会破 G4 覆盖 ✗）。
⇒ **结论** ✓：**单元练习 ≠ 库基础设施** —— 库的 `Set.Le.*` 是**给后续单元复用的地基** ✓，
`unit19` 的四条是**给学习者做的题** ✓，两者**并存是对的** ✓ ⇒ **C-117 撤销** ✓，归类为
**"非缺口（课程组织方式的正确行为）"** ✓（同 C-04 的先例 ✓）。
⇒ **不再做任何"迁移/删单元引理"的动作** ✗；后续单元若要用，**用库版** ✓ 即可（两者不冲突 ✓）。

## C-118（**closed · 2026-10-08 收口**）对「`∧` 的右支是 `∀`-命题」取件时补不出实参 ✗

- **收口（2026-10-08 ✓）**：取件子 **`isSuccOf_elem_iff`** 已入 `lib/Ordinal` 并判绿 ✓（`And.right (isSuccOf_parts α E x y h)` 一行 ✓）；
  登记的四个旧形态**全部判绿** ✓（含"不落地直接续应用"一条 —— **G-85 已修** ✓；只因记法门禁把它读成"写全前导参数"而不作交付形态 ✓）。
- **残留（G-73 ⑩ 同族）**：`def` 头形态的函数**直接续应用**仍红 ✗（在展开引理的结果上继续给实参 ✗）⇒ **λ 落地**即可绕 ✓（交付形态都带落地 ✓）。
- **复现件（登记在册 ✓，G7 重放）**：`gaps/C-118-C-125-ordinal-succ.sh` ✓。

**实测四版全红** ✗（判据 = `query check --root courses/set-theory` ✓；目标 = 从 `IsSuccOf` 取出元素刻画）：

| # | 写法 | 读数 |
|---|---|---|
| 1 | `And.right (Iff.mp (isSuccOf_def α E x y) h) y`（隐式 ✓） | ✗ `期望 Sort(0)，实际是 Pi (α : Sort(0)), …` |
| 2 | 同上但 `Iff.mp`/`Iff.mpr` **两侧写全** ✓ | ✗ `期望 Sort(0)，实际是 第 5 个绑元` |
| 3 | **λ 落地** ✓ + `And.right` 的 `{a b}` **写全** ✓ | ✗ 同 `第 5 个绑元` |
| 4 | 拆成具名引理 `isSuccOf_elem_iff`（顶层位置 ✓ + λ 落地 ✓） | ✗ `期望 Sort(0)，实际是 第 6 个绑元` |

**归属** ✓：**G-73 家族**（与 C-115/C-116 同源 ✗）⇒ 内核侧 ✓。
**绕行** ✓：序数侧改推**不经过 `And.right`** 的条目 ✓（如 `E z x → IsOrdinal α E z` ✓ 走 `ordinal_elems_isTransitive` 一族 ✓），或转 ZFC / AC / 基数算术侧 ✓。
**留档已判绿** ✓（别重做 ✓）：`isSuccOf_parts` ✓（`63aac9ad` ✓，`lib Ordinal` **16 checked · 0 open · 0 判负** ✓，反向验证 **16→15→16** ✓）——
手册惯用法 #2（**绑定形态先落地成 λ** ✓）在**它**上面奏效 ✓，但在 `And.right` 那一步**无效** ✗。

## C-119（**closed · 2026-10-08 收口**）结论是 **`Or` 头** 的取件子补不出实参 ✗

- **收口（2026-10-08 ✓）**：两条配对取件子已入 `lib/ZF` 并判绿 ✓ —— `isPair_mem_left`（`E a x` ✓）· `isPair_elem_or`（`z = a ∨ z = b` ✓）；
  登记三版形态**全部判绿** ✓（含只走 `Iff.mp` 方向那版 ✓）；交付形态必须带 **λ 落地** ✓（见 C-118 残留 ✓）。
- **复现件（登记在册 ✓，G7 重放）**：`gaps/C-119-C-126-C-129-zf-extraction.sh` ✓。

**目标**：`lib/ZF` 加配对取件子（`IsPair α E x a b` ⇒ `E a x` ✓ / `z = a ∨ z = b` ✓）。**三版全红** ✗
（判据 = `query check --root courses/set-theory` ✓）：

| # | 写法 | 读数 |
|---|---|---|
| 1 | 一层 λ 落地 + `Iff.mpr (hp a) (Or.inl (Eq.refl α a))` | ✗ `期望 Sort(0)，实际是 第 6 个绑元` |
| 2 | **两层** λ 落地（先落 `hp`、再落 `hp a` 的 `↔`） | ✗ `第 7 个绑元` |
| 3 | **只走 `Iff.mp` 方向**（`Iff.mp (hp z) hz`，结论 `z = a ∨ z = b`） | ✗ `第 9 个绑元` |

**规律** ✓（本 goal 实证）：`Iff.mp` 方向**并非一律可用** ✗ —— 判绿的两条（`isEmpty_no_elem` ✓ · `isSuccOf_parts` ✓）
结论都**不是 `Or` 头** ✓；而**结论是 `Or` 头**（本条目 ✗）时，即便只走 `Iff.mp` 也补不出 ✓
⇒ 与 CH 单元时代的「`Or` 两支为 def-应用 ⇒ `rejected`」✗ **同源** ✓ ⇒ **G-73 家族** ⇒ 内核侧 ✓。

**绕行** ✓：**换靶** —— `lib/ZF` 的 `Or` 头条目搁置 ✗；转 **`lib/Cardinal` / `lib/Choice`** 侧 ✓
（候选 `Nonempty α → ∃ a, a = a` ✓ 结论是 `∃` 头 ✓ 非 `Or` ✓）。
**留档已判绿** ✓（别重做 ✓）：`isEmpty_no_elem` ✓（`ca5dffca`，`lib ZF` 12/0/0 ✓，反向验证 12→11→12 ✓）·
`lib/Ordinal` 三条 ✓（16→15→16 / 17→16→17 / 18→17→18 ✓）。

## C-120（**closed · 2026-10-08 收口**）`Exists.elim` **嵌套链**在 `def` 头目标下补不出实参 ✗

- **收口（2026-10-08 ✓）**：**两版都判绿** ✓，并**超额交付** ✓ —— `lib/Cardinal.sokonanoda` 新增：
  `Type.Equiv.elim`（落地用的消去子 ✓）· **`Type.Equiv.symm`** · `Type.Equiv.comp_left_aux` / `comp_right_aux` · `Type.Equiv.comp` · **`Type.Equiv.trans`** ✓
  ⇒ 加上库里原有的 `Type.Equiv.refl`，**自反/对称/传递三件齐了** ✓（这正是 C-121 的堵点 ✓）。
- **复现件（登记在册 ✓，G7 重放）**：`gaps/C-120-C-121-C-130-cardinal-laws.sh` ✓。

**目标**：`lib/Cardinal` 加 `Type.Equiv.symm`（`Type.Equiv α β → Type.Equiv β α` ✓）。**两版全红** ✗
（判据 = `query check --root courses/set-theory` ✓）：

| # | 写法 | 读数 |
|---|---|---|
| 1 | 两次 `Exists.elim`，动机写 **`def` 头** `Type.Equiv β α` | ✗ `期望 Sort(0)，实际是 第 5 个绑元` |
| 2 | 动机改**展开形态**（`∃ f', ∃ g', …` ✓），结论仍写 `Type.Equiv β α`（靠 defeq ✓） | ✗ **同一条报文** ⇒ 换动机**无效** |

**归属** ✓：**G-73 家族**（与 C-118「对 `∀`-右支取件」✗、C-119「`Or` 头结论」✗ 同源）⇒ 内核侧 ✓。
**绕行** ✓：`symm`/`trans` 一并**搁置** ✗；转**非嵌套 `∃`** 条目 ✓，或回 `lib/ZF` / `lib/Ordinal` 的**非 `Or` 头** ✓。
**留档已判绿** ✓（别重做 ✓）：`Type.Equiv.of_inverses` ✓ · **`Type.Equiv.of_inverses'`** ✓（外层包装 ✓ `3fc0d778` ✓，
`lib Cardinal` **10 checked · 0 open · 0 判负** ✓，反向验证 **10 → 9 → 10** ✓）· `Type.Equiv.refl` ✓（`067321b5` ✓）。
**形态规律累计** ✓（本 goal 实证 ✓）：① 绑定形态先落地成 λ ✓；② 内层 `∃` 拆具名引理 ✓；
③ 动机位 λ 体内**只能引用引理**、不内联嵌套 `∃` ✓；④ `Exists.elim` 动机**不写 `def` 头** ✗（且改成展开形态也无效 ✗）。

## C-121（**closed · 2026-10-08 收口**）三库（Ordinal/ZF/Cardinal/Choice）**安全区已尽** ✗

- **收口（2026-10-08 ✓）**："三库安全区已尽"的判定**不再成立** ✓ —— 本轮**在 `lib/Cardinal` 交付 `Cardinal.mk_inj`** ✓
  （`Cardinal.mk α = Cardinal.mk β ⇒ Type.Equiv α β` ✓）—— 它正是当年被 C-120 挡住的 `Quot.exact` 那条 ✓
  （`Quot.exact` 要三条等价律 ✓，现由 `Type.Equiv.refl`/`symm`/`trans` 供上 ✓）。
- **本轮各库新增（全部判绿 ✓）**：`lib/Cardinal` **+8** ✓ · `lib/Equiv` **+6** ✓ · `lib/ZF` **+4** ✓ · `lib/Rel` **+3** ✓ · `lib/Ordinal` **+2** ✓ · `lib/SUnion` **+1** ✓。
- **复现件**：`gaps/C-120-C-121-C-130-cardinal-laws.sh` ✓（`Cardinal.mk_inj` 段 ✓）。

**本轮逐库盘点** ✓（判据 = 各库文件自述 + 签名实读 + 探针 ✓）：

| 库 | 本轮新增 | 剩余项的性质 |
|---|---|---|
| `lib/Ordinal` ✓ | 6 条 ✓（`isSuccOf_parts` · `ordinal_elem_isOrdinal` · `ordinal_elem_elem_isOrdinal` · `isSuccOf_isOrdinal` · `isSuccOf_transitive` · `isSuccOf_elems_transitive`） | 已覆盖 ✓ 或 **C-118 族** ✗（对 `∧` 右支取件 ✓） |
| `lib/ZF` ✓ | 2 条 ✓（`isEmpty_no_elem` · `isUnionOf_elim`） | 已覆盖 ✓（`isEmpty_intro`/`extensional_apply` 均在 ✓）或 **G-56** ✗（无 ∈-循环/无穷下降链 ✓） |
| `lib/Cardinal` ✓ | 3 条 ✓（`of_inverses` · `Type.Equiv.refl` · `of_inverses'`） | **C-120 依赖** ✗ —— `Cardinal.mk_inj` 需 `Quot.exact` ✓，而它**要求 `Type.Equiv` 的自反/对称/传递三件** ✗（诊断原文给出签名 ✓），`symm`/`trans` 正是 C-120 ✗ |
| `lib/Choice` ✓ | 0 条 ✗ | **G-58** ✗ —— 文件自述："从 `choice` 取函数要 `Exists.elim` 的数据版 ⇒ 撞 G-58 ⇒ 本版不做" ✓；`Zorn`/`wellOrdering`/基数可比性同理 ✗ |

**绕行** ✓：**S-B 推进转单元侧** —— 给**已判绿的库引理配课内练习** ✓（与 `unit113` 练习 3–6 同一手法 ✓：探针先绿 → 整文件追加 → `audit-pairs` → `check.py --only` → 路径限定 commit → 反向验证 ✓）。
**留档已判绿 10 项** ✓（别重做 ✓）：`lib/Ordinal` 6 ✓（反向链 16→15→16 / 17→16→17 / 18→17→18 / 19→18→19 / 20→19→20 / 21→20→21 ✓）·
`lib/ZF` 2 ✓（12→11→12 / 13→12→13 ✓）· `lib/Cardinal` 3 ✓（9→7→9 / 10→9→10 ✓）。

## C-122（**closed · 2026-10-08 收口**）单元侧**安全候选亦尽** ✗

- **收口（2026-10-08 ✓）**：本条的"单元侧安全候选亦尽"**不再成立** ✓ —— 阻塞它的 **`Or` 绑定注解**与 **`↔`+`¬` 绑定注解**都**判绿** ✓：
  夹具 `gaps/C-122-binder-annotations.sokonanoda`（`∀ (z : α), E z x ↔ (z = a ∨ z = b)` ✓ · `∀ (x : Nat), S a x ↔ ¬ (S x x)` ✓ · 拆两句的旧绕法 ✓）**全 checked** ✓ ——
  即：手册那条"`↔` + `¬` 的绑定注解要拆成两条蕴含"**已是历史** ✓（拆法仍可用 ✓，两条路都判绿 ✓）。
- 当年被 `IsPair` 全族（"假设/结论含 `Or`"✗）挡住的条目也已交付 ✓（见 C-119 ✓）。
- **复现件**：`gaps/C-119-C-126-C-129-zf-extraction.sh` 的 `C-122-binder-annotations.sokonanoda` 段 ✓（本条**不另立 `.sh`** ✓）。

**逐单元比对结果** ✓（判据 = 列名逐条对 + 定义体实读 ✓）：

| 单元 | 现有面 | 判定 |
|---|---|---|
| `I.8/unit19-cardinal-le` ✓ | 13 条 ✓ | 已加 2 条（`le_mono`/`le_mono_right` ✓）；余项与库版**同题** ✗ |
| `I.7/unit18-zf-axioms` ✓ | 14 → **16 条** ✓ | 已加 2 条（`union_elim`/`union_intro` ✓）；`isEmpty`/`isUnion`/`Extensional`/`regularity` **全部已覆盖** ✗（`regularity_apply` ✓ · `regularity_minimal` ✓ · `extensional_sound` ✓ · `isEmpty_intro` ✓ …） |
| `I.7/unit17-choice` ✓ | 13 条 ✓ | `choice_spec_apply` ✓ · `choice_weaken` ✓ · `choice_on_univ` ✓ · `surjective_split` ✓ · `split_*` ✓ ⇒ **已覆盖** ✗ |
| `I.6/unit82-succ-ordinal` ✓ | 6+ 条（解答 11 ✓） | 与新增 6 条库引理**同题** ✗ |
| `IsPair` 全族 ✗ | —— | 假设/结论**含 `Or`** ✗ ⇒ **边界** ✗（C-119 族 ✓） |

**`Or` 绑定注解三次同族实证** ✓（第 60/61 轮 ✓ + C-119 ✓）：`h : ∀ z, E z x ↔ (z = a ∨ z = b)` ✗（`第 6 个绑元`）·
**拆两条蕴含**后 ✗（`第 7 个绑元`）⇒ 手册那条"`↔`+`¬` 拆蕴含"的绕法**对 `Or` 无效** ✗ ⇒ G-73 家族 ⇒ 内核侧 ✓。
**绕行** ✓：**S-B 转下一章** —— I.9 集族广义积 ✓ / I.10 商 ✓ / I.11 集合代数 ✓ / I.12 幂集函数空间 ✓ / I.13 关系代数 ✓（同法：先查重 ✓ → 探针 ✓ → 落盘 ✓ → 反向验证 ✓）。
**留档已判绿 13 项** ✓（别重做 ✓）：库引理 10 ✓（反向链见 C-121 ✓）· 单元练习 4 道 ✓（unit19 `le_mono`/`le_mono_right` ✓ · unit18 `union_elim`/`union_intro` ✓ —— **均为"撤即判红"** ✓）。

## C-123（**closed · 2026-10-08 收口**）`lib/Rel` 两条**深水区**条目 ✗

- **收口（2026-10-08 ✓）**：**两条都判绿并已入 `lib/Rel`** ✓ ——
  ① **`Rel.inv_comp_apply`** ✓（`(r • s) ⁻¹ c a ↔ (s ⁻¹ • r ⁻¹) c a` ✓；`Iff.intro` 的**前导两个命题实参要写全** ✓ —— 手册 G-30 ✓）；
  ② **`Rel.transClosure_trans`** ✓ —— ⚠ **登记说的"循环/需不动点论证"是误判** ✗：`transClosure` 的定义对**任意**传递的 `s ⊇ r` 都给结论 ✓
  ⇒ 把 `hab`/`hbc` 用在**同一条 `s`** 上、再用 `s` 的传递性接起来即可 ✓（一行 ✓）。
- **复现件（登记在册 ✓，G7 重放）**：`gaps/C-123-C-128-rel.sh` ✓。

**① `Rel.inv_comp_apply`**（逆与复合交换的**点式**版 ✓ `(r • s) ⁻¹ c a ↔ (s ⁻¹ • r ⁻¹) c a`）—— **两版全红** ✗：

| # | 写法 | 读数 |
|---|---|---|
| 1 | `Iff.intro`，`h` 注解写**展开形**（`Rel.comp r s a c`） | ✗ 诊断落在**绑定元**（`第 5 个绑元`） |
| 2 | **多一层 λ 落地**（`h` 注解照抄目标侧 `Rel.inv …`，再落成展开形才 `Exists.elim`） | ✗ **同一条报文** ⇒ 换落地层次**无效** |

**② `Rel.transClosure_trans`**（闭包自身的传递性）—— **循环** ✗（本轮分析 ✓，未试探针）：
`transClosure α r a b` 定义上就是 `∀ s, (传递) → (r ⊆ s) → s a b` ✓（第 84 轮实测 ✓）
⇒ `transClosure_elim` 的三件里，①"`s` 的传递性"取 `s := transClosure r` 时**正是待证命题** ✗；
换经典技巧（`s := fun a b => transClosure r b z → transClosure r a z`）后**最后一环仍是同一命题** ✗
⇒ 需**不动点论证** ⇒ 深水区 ✗。

**归属** ✓：**G-73 家族**（与 C-118/C-119/C-120/C-122 同源）⇒ 内核侧 ✓。
**绕行** ✓：**换靶**到浅水区 —— `lib/SUnion` 的 `sInter_univ` 一族 ✓（`def` 头 ✓ 无 `Or` ✓ 无嵌套 ∃ ✓）·
`lib/Ordinal` 的 `IsSuccOf` 余项 ✓。
**留档已判绿 21 项** ✓（别重做 ✓）：库引理 18 ✓（`lib/Ordinal` 6 ✓ · `lib/ZF` 2 ✓ · `lib/Cardinal` 3 ✓ ·
`lib/SUnion` 3 ✓ · `lib/Rel` **5** ✓：`comp_mono` ✓ `comp_mono_left` ✓ `comp_mono_right` ✓ `inv_inv` ✓ `subset_transClosure` ✓）·
单元练习 4 道 ✓（unit19 `le_mono`/`le_mono_right` ✓ · unit18 `union_elim`/`union_intro` ✓）。

## C-124（**closed · 2026-10-08 收口**）`univ` 配合律条目三轮全红 ✗

- **收口（2026-10-08 ✓）**：**`Set.mem_pi_univ` 已入 `lib/SUnion` 并判绿** ✓ —— `f ∈ Set.pi ι α (fun (_ : ι) => Set.univ)` ✓（λ 在 `Set.pi` 实参位 ✓）；
  三版拼法（隐式 `Set.univ` ✓ / `Set.univ α` ✓ / 点名 `Set.mem` ✓）**都判绿** ✓；**点名写法也不再解析失败** ✓。
- **复现件（登记在册 ✓，G7 重放）**：`gaps/C-124-C-127-pi-univ.sh` ✓。

**目标**：`lib/SUnion` 加 `Set.mem_pi_univ`（全 `univ` 的积成员资格无条件 ✓
`f ∈ Set.pi ι α (fun _ => univ)`）。**三轮全红** ✗（判据 = `query check --root courses/set-theory` ✓）：

| # | 写法 | 读数 |
|---|---|---|
| 1 | `Set.univ` **隐式**类型 + `∈` 记法 | ✗ `Set.[] 第 0 个绑元`（隐式推不出 ✗） |
| 2 | `(Set.univ : Set α)` **显式** + `∈` 记法 | ✗ 诊断提示 **"…或改用点名写法"** ✗ |
| 3 | **点名写法** `Set.mem (ι → α) f (…)`（N4.3 ✓） | ✗ **解析错误**（`…r group, found RParen`）⇒ 该形状下点名写法**不被接受** ✗ |

**归属** ✓：**G-73 家族**（与 C-118/C-119/C-120/C-122/C-123 同源）⇒ 内核侧 ✓。
**绕行** ✓：**换靶**到 `lib/Ordinal` 的 `isZero_elems_transitive` ✓（**不经 `∈` 记法** ✓ —— 走 `zero_no_elem` + `False.elim`（**目标写全** ✓ 按手册 ✓））。
**留档已判绿 27 项** ✓（别重做 ✓）：库引理 24 ✓（`lib/Ordinal` 10 ✓ · `lib/ZF` 2 ✓ · `lib/Cardinal` 3 ✓ · `lib/SUnion` 6 ✓ · `lib/Rel` 5 ✓）· 单元练习 4 道 ✓（unit19 ×2 ✓ · unit18 ×2 ✓，均"撤即判红" ✓）。
**本轮教训** ✓：`∈` 记法推不出时，**点名写法不是万能替代** ✗（本形状下直接解析错误 ✗）⇒ 遇此情形**尽早换靶** ✓，别把三种写法试完 ✗。

## C-125（**closed · 2026-10-08 收口**）`IsSuccOf` 前提 + **两层序数合成** 补不出实参 ✗

- **收口（2026-10-08 ✓）**：**`isSuccOf_elems_elems_transitive` 已入 `lib/Ordinal` 并判绿** ✓ ——
  前提里已给 `E z x` ⇒ 直接交给 `isSuccOf_elems_transitive` ✓（两版写法都判绿 ✓）。
- **复现件**：`gaps/C-118-C-125-ordinal-succ.sh` ✓。

**目标**：`lib/Ordinal` 加 `isSuccOf_elems_elems_transitive`
（`IsSuccOf α E x y → E z y → E z x → IsTransitive α E z`）。**两版全红** ✗：

| # | 写法 | 读数 |
|---|---|---|
| 1 | 单行调用 `ordinal_elems_elems_transitive α E x z y … hz hy`（调换实例化顺序 ✗） | ✗ 诊断落在绑定元（`第 4 个绑元` ✗） |
| 2 | 三件前提**逐参数 λ 落地** ✓ | ✗ **同族**（`第 6 个绑元` ✗）⇒ 落地层次**无效** ✗ |

**归属** ✓：**G-73 家族**（与 C-118/C-119/C-120/C-122/C-123/C-124 同源）⇒ 内核侧 ✓。
**绕行** ✓：**换靶**到最保守的一类 —— 已**三次判绿**的**纯 `False.elim` 型** ✓ 与**两步合成型** ✓；
`lib/SUnion` 的 `Set.pi_mono_apply` 家族 ✓（同形已判绿 ✓，**结论不含 `∈`** ✓）。
**留档已判绿 32 项** ✓（别重做 ✓）：库引理 29 ✓（`lib/Ordinal` 15 ✓ · `lib/ZF` 2 ✓ · `lib/Cardinal` 3 ✓ ·
`lib/SUnion` 6 ✓ · `lib/Rel` 5 ✓）· 单元练习 4 道 ✓（均"撤即判红" ✓）。
⚠ **另记第 119 轮的模块污染事件** ✓（已回退 ✓，见 `2dbd1585`）：探针绿 **≠** 模块绿 ✗ ——
模块里**课程记法门禁**在起作用 ✓ ⇒ **落盘前后都要取模块读数** ✓，且**不要用点名写法 `Set.mem` 绕 `∈`** ✗。

## C-126（**closed · 2026-10-08 收口**）`def` 头 `∀ A, (∃…) → …` 的取件补不出实参 ✗

- **收口（2026-10-08 ✓）**：**`isRegular_apply` 已入 `lib/ZF` 并判绿** ✓ —— `Iff.mp (isRegular_def α E) h` 一行 ✓（两版写法都判绿 ✓）。
- **复现件**：`gaps/C-119-C-126-C-129-zf-extraction.sh` ✓。

**目标**：`lib/ZF` 加 `isRegular_apply`（正则性取件 ✓
`IsRegular α E → ∀ A, (∃ x, E x A) → ∃ m, E m A ∧ ∀ z, E z m → ¬ (E z A)`）。**两版全红** ✗：

| # | 写法 | 读数 |
|---|---|---|
| 1 | λ 落地 + `Iff.mp (isRegular_def α E) h` | ✗ 诊断落在绑定元（`第 4 个绑元`） |
| 2 | **照抄定义右端** + 直接把 `h` 当 `∀` 用（**不经 `Iff.mp`** ✗ —— 第 84 轮 `transClosure` 那招 ✓） | ✗ **同一条报文** ⇒ 该招在此**无效** ✗ |

**归属** ✓：**G-73 家族**（与 C-118…C-125 同源）⇒ 内核侧 ✓。
**绕行** ✓：**换靶**到**唯一还稳的形态** ✓ —— **`Set.pi` 族的点式搬运** ✓（本 goal **连判绿 3 条** ✓：
`Set.pi_mono_apply` ✓ · `Set.pi_mono_trans_apply` ✓ · `Set.pi_mono_left_apply` ✓）· `lib/SUnion` 的 **`⊆` 形**条目 ✓（无 `∈` ✓）。
**留档已判绿 35 项** ✓（别重做 ✓）：库引理 32 ✓（`lib/Ordinal` 15 ✓ · `lib/ZF` 2 ✓ · `lib/Cardinal` 3 ✓ ·
`lib/SUnion` **9** ✓ · `lib/Rel` 5 ✓）· 单元练习 4 道 ✓（均"撤即判红" ✓）。
**纪律累计 6 条** ✓：断言用词边界 ✓ · 提交信息照实况 ✓ · 深水区早收手 ✓ · 探针须过记法门禁 ✓ ·
**落盘一律追加到文件末尾** ✓（命名空间边界先读 ✓）· **落盘后必取模块读数 + 判红即自动回退** ✓。

## C-127（**closed · 2026-10-08 收口**）**λ 出现在 `Set.pi` 的实参位** ⇒ 解析失败 ✗

- **收口（2026-10-08 ✓）**：**λ 现在可以正常出现在 `Set.pi` 的实参位** ✓ —— 三种拼法（隐式 `Set.univ` ✓ / `Set.univ α` ✓ / 点名 `Set.mem` ✓）**都判绿** ✓
  （当年三种全红 ✗：`Set.[] 第 0 个绑元` · 解析错误 ✗）。
- ⚠ **残留（另一条窄边界，如实记 ✓）**：λ 体写成**类型标注** `(Set.univ : Set α)` 时**仍是解析错误** ✗
  （`expected -> after binder group, found RParen` ✓）。**复现口径** ✓（不带 `.sh` ✓）：把 `lib/SUnion` 的 `Set.mem_pi_univ` 那个 λ 体换成带标注的写法即复现 ✓。
- **复现件（登记在册 ✓，G7 重放）**：`gaps/C-124-C-127-pi-univ.sh` ✓。

**三次实证** ✓（同一类墙 ✓，判据 = `query check --root courses/set-theory` ✓）：

| 轮次 | 写法 | 读数 |
|---|---|---|
| 105（`Set.mem_pi_univ`） | `Set.pi ι α (fun (i : ι) => Set.univ)`（隐式类型 ✗） | ✗ `Set.[] 第 0 个绑元` |
| 106（同上） | 改**点名写法** `Set.mem (ι → α) f (…)`（N4.3 ✗） | ✗ **解析错误** `…r group, found RParen` |
| **137**（`Set.pi_mono_apply_univ`） | `Set.pi ι α (fun (i : ι) => (Set.univ : Set α))`（**类型显式** ✗） | ✗ `expected -> after binder group, found RParen` |

⇒ **判定** ✓：**λ 不能作为 `Set.pi` 的实参出现** ✗（类型显式与否都一样 ✗）；点名写法也不是出路 ✗。
**归属** ✓：**G-73 家族** ⇒ 内核侧 ✓。**绕行** ✓：**整体回避** ✗ —— 凡条目**必须**在 `Set.pi`/`Set.mem` 位置写 λ 的 ✓ 一律不做 ✗；
改挑**参数全是裸变量**的形状 ✓（这正是 `Set.pi` 点式族连判绿 3 条的原因 ✓）。
**留档已判绿 35 项** ✓（别重做 ✓）：库引理 32 ✓（`lib/Ordinal` 15 ✓ · `lib/ZF` 2 ✓ · `lib/Cardinal` 3 ✓ ·
`lib/SUnion` 9 ✓ · `lib/Rel` 5 ✓）· 单元练习 4 道 ✓（均"撤即判红" ✓）。
**安全区现状** ✓：库侧余项撞 **G-56 / G-58 / C-118…C-127** ✗；单元侧同题已覆盖 ✓ ⇒ 便宜条目**已系统性取尽** ✗。

## C-128（**closed · 2026-10-08 收口**）`ofPartition` 传递性：**深表达式**撞墙 ✗ ＋ **`|>` 语法事实** ✓

- **收口（2026-10-08 ✓）**：**`Rel.ofPartition_trans` 已入 `lib/Rel` 并判绿** ✓ —— 三重 `Exists.elim` + `partition_disjoint` 的**深表达式今天可写** ✓
  （交付时一处见证位仍需显式写前导类型 ✓，带 `soko:notation-ok` 标记 ✓）。
- **两条保留的语法事实** ✓（**不是缺口** ✓）：① **`|>` 不在教学语法里** ✗（写证明项禁用管道 ✓）；
  ② 传递性**必须**把 `h : Rel.Partition α P` 作参数 ✓（`ofPartition` 自身不带划分性质 ✓）—— 这条认识**正确** ✓。
- **复现件（登记在册 ✓，G7 重放）**：`gaps/C-123-C-128-rel.sh` ✓。

**目标**：`lib/Rel` 加 `Rel.ofPartition_trans`（`Partition α P → ofPartition α P a b → ofPartition α P b c → ofPartition α P a c`）。**两版全红** ✗：

| # | 写法 | 读数 |
|---|---|---|
| 1 | 表达式里混入 **`\|>` 管道符** ✗ | ✗ 解析错误：`expected a valid .sokonanoda token, found >` |
| 2 | 去管道 ✓ + 补上 **`h : Rel.Partition α P` 参数** ✓（传递性必须用划分性质 ✓） | ✗ `line 6` 诊断（含 **"或改用点名写法"** ✗ ⇒ 同族） |

**两条有用的事实** ✓：
1. **`|>` 不在教学语法里** ✗（这是**语法事实** ✓，不是判据问题 ✓ —— 写证明项时**禁用管道** ✗）；
2. `ofPartition` 的传递性**必须**把 `h : Rel.Partition α P` 作参数 ✓（`ofPartition` 自身不带划分性质 ✓）—— 这条认识**正确** ✓，只是证明项的**三重 `Exists.elim` + `partition_disjoint` + `Iff.mpr`** 太深 ✗ ⇒ 撞 **G-73 家族** ✓。
**绕行** ✓：**换靶**到**浅表达式**条目 ✓（`Rel.partition_cover_apply` ✓ 等点式版 ✓）。
**留档已判绿 56 项** ✓（别重做 ✓）：库引理 53 ✓（`lib/Ordinal` 15 ✓ · `lib/ZF` 2 ✓ · `lib/Cardinal` 3 ✓ · `lib/SUnion` 9 ✓ · `lib/Rel` **26** ✓）· 单元练习 4 道 ✓。

## C-129（**closed · 2026-10-08 收口**）**`∀`-形 + `→` 的注解**补不出实参 ✗（含**分组绑定**也不行 ✗）

- **收口（2026-10-08 ✓）**：**`extensional_def_apply` 已入 `lib/ZF` 并判绿** ✓ —— 两版（未分组绑定 ✓ / 分组绑定 `∀ (x y : α), …` ✓）**都判绿** ✓
  （当年的 `第 5 个绑元` ✗ 不再复现 ✓）；写法：`Iff.mp (extensional_def α E) h` 一行 ✓。
  （与库里既有的 `extensional_apply` **同义** ✓，只是把 `x y` 收进结论的 `∀` 里 —— 这正是登记要的形态 ✓。）
- **复现件**：`gaps/C-119-C-126-C-129-zf-extraction.sh` ✓。

**目标**：`lib/ZF` 加 `extensional_def_apply`（外延性定义的 ∀-形展开 ✓）。**两版全红** ✗：

| # | 写法 | 读数 |
|---|---|---|
| 1 | 注解写 `∀ (x : α) (y : α), (∀ (z : α), E z x ↔ E z y) → x = y` ✗ | ✗ 诊断落在绑定元（`第 5 个绑元`） |
| 2 | **逐字照抄右端**（**分组绑定** `∀ (x y : α), …` ✓） | ✗ **同一条报文** ⇒ 分组绑定也**无效** ✗ |

**形态事实** ✓（值得记 ✓）：`∀`-形（尤其带 `→` 的）作为**绑定注解**时补不出实参 ✗ ——
即便**逐字照抄定义右端**（含分组绑定 ✓）也不行 ✗ ⇒ 与 C-73/C-118/C-120/C-125/C-126 同族 ✓ ⇒ 内核侧 ✓。
**绕行** ✓：**换靶**到**点式 / `def` 头**的浅条目 ✓（本 goal 已连判绿一族 ✓：`Rel` 点式族 ✓ · `ZF` 的 `*_def_apply`/构造子 ✓ · `SUnion` 点式族 ✓）。
**留档已判绿 65 项** ✓（别重做 ✓）：库引理 62 ✓（`lib/Ordinal` 15 ✓ · `lib/ZF` **8** ✓ · `lib/Cardinal` 3 ✓ ·
`lib/SUnion` 9 ✓ · `lib/Rel` 29 ✓）· 单元练习 4 道 ✓。

## C-130（**closed · 2026-10-08 收口**）**声明形态**（`∃` 记法族）被判据挡住 ✗ ＋ 一条**诊断方法** ✓

- **收口（2026-10-08 ✓）**：**`Type.Equiv.of_inverses''` 已入 `lib/Cardinal` 并判绿** ✓ —— `of_inverses'` + `And.left`/`And.right` 一层包装 ✓
  （两版都判绿 ✓：直接应用 ✓ / `Exists.intro` 展开 ✓）。登记的"**诊断方法**"仍然有效 ✓（两条不同证明项同位置同报文 ⇒ 卡点在声明形态 ⇒ 换靶 ✓）。
- **复现件**：`gaps/C-120-C-121-C-130-cardinal-laws.sh` ✓。

**目标**：`lib/Cardinal` 加 `Type.Equiv.of_inverses''`（合取前提 ⇒ 完整 `∃ f, ∃ g` ✓）。**两版全红** ✗：

| # | 写法 | 读数 |
|---|---|---|
| 1 | `Exists.intro` + 动机位 λ | ✗ `line 5` col 5（含"**或改用点名写法**"） |
| 2 | **直接应用** `of_inverses'`（它的结论**正是**目标 ✓） | ✗ **同一条报文、同一位置** ⇒ 换证明项**无效** ✗ |

**⭐ 诊断方法** ✓（值得复用 ✓）：**若"两种完全不同的证明项"给出完全相同位置的同一条报文** ✗
⇒ **卡点在声明形态**（此处是结论行的 `∃` 记法族 ✓），**与证明无关** ✗ ⇒ 换证明项是白做功 ✗
⇒ **应当直接换靶** ✓（本 goal 因此提前收手 ✓，只花两版 ✓）。
**归属** ✓：**G-73 家族**（与 C-73/C-118/C-120/C-124/C-125/C-126/C-127/C-129 同源 ✓）⇒ 内核侧 ✓。
**绕行** ✓：**换靶**到**已连判绿的点式族** ✓（`lib/Rel` 点式族 ✓ · `lib/ZF` 的 `*_def_apply`/构造子 ✓ · `lib/SUnion` 点式族 ✓）。
**留档已判绿 66 项** ✓（别重做 ✓）：库引理 63 ✓（`lib/Ordinal` 15 ✓ · `lib/ZF` 8 ✓ · `lib/Cardinal` **4** ✓ ·
`lib/SUnion` 9 ✓ · `lib/Rel` 29 ✓）· 单元练习 4 道 ✓。

## C-131（**closed · 2026-10-08 收口**）五个库的**浅条目已到有用极限** ✗

- **收口（2026-10-08 ✓）**："浅条目已到有用极限"的判定**不再成立** ✓ —— 本轮五库**又交付 24 条** ✓
  （`Rel` 55→**58** ✓ · `Ordinal` 30→**32** ✓ · `ZF` 19→**23** ✓ · `Cardinal` 11→**19** ✓ · `SUnion` 23 ✓ · `Equiv` 21→**27** ✓ —— 多数当年正是被 G-73 家族挡住的条目 ✓）。
  ⇒ 按"**当时**的正确观察、**今天**已被推翻"改记 **closed** ✓；后续候选见各库文件尾 ✓。
- **复现件**：本条是**盘点类**条目，判据 = 各库判卷读数 ✓（`gaps/C-115-C-116-powerset-le.sh` 等 5 条脚本各含一条 ✓）。

**本轮判定** ✓（第 219 轮查重所得 ✓）：五个库（`Ordinal` / `ZF` / `Cardinal` / `SUnion` / `Rel`）里剩下的 0 处名字，
**绝大多数是"冗余包装"** ✗ —— 形如 `X_apply` 的条目，在 **`X` 已取全参数**时只是**参数重排** ✗，没有新内容 ✓。
**五库现状** ✓（本 goal 实测 ✓，全部 `0 open · 0 判负` ✓）：
| 库 | checked | 本 goal 新增 |
|---|---|---|
| `lib/Rel` ✓ | **55** ✓ | 29 ✓ |
| `lib/Ordinal` ✓ | **30** ✓ | 15 ✓ |
| `lib/SUnion` ✓ | **23** ✓ | 9 ✓ |
| `lib/ZF` ✓ | **19** ✓ | 8 ✓ |
| `lib/Cardinal` ✓ | **11** ✓ | 4 ✓ |
| **合计** ✓ | **138** ✓ | **65** ✓（+ 单元练习 4 道 ✓） |
**绕行** ✓：**收口** —— 不再为凑数落冗余条目 ✗；把 66 项已判绿成果 + 13 条台账（C-118…C-130）整理成**可交接的一页** ✓。
**深水区清单** ✓（内核侧 ✓，别重复踩 ✓）：C-118（`∧` 右支取件）· C-119（`Or` 头结论）· C-120（`Exists.elim` 嵌套链）·
C-123（`Rel` 逆-复合/闭包传递）· C-124（`univ` 配合律）· C-125（`IsSuccOf` + 两层合成）· C-126（`def` 头 `∀A,(∃…)→…` 取件）·
C-127（λ 在 `Set.pi` 实参位 ⇒ 解析失败）· C-129（`∀`-形注解补不出实参）· C-130（**声明形态** `∃` 记法族）。

---

# S-B 交接摘要（2026-10-03 · 第 221 轮整理 ✓ 一页看完 ✓）

## 一、五库现状（实测 ✓ 全部 `0 open · 0 判负` ✓）
| 库 | checked | 本 goal 新增 |
|---|---|---|
| `lib/Rel` | **55** | 29 |
| `lib/Ordinal` | **30** | 15 |
| `lib/SUnion` | **23** | 9 |
| `lib/ZF` | **19** | 8 |
| `lib/Cardinal` | **11** | 4 |
| **合计** | **138** | **65** |

单元侧 ✓：`unit19` 解答 **15** ✓（新增 `le_mono`/`le_mono_right` ✓）· `unit18` 解答 **16** ✓（新增 `union_elim`/`union_intro` ✓）—— 均"**撤即判红**" ✓。

## 二、本 goal 成果（**66 项** ✓ 每项都带**有效**反向验证 ✓）
库引理 **63** ✓（反向链：Rel 一族 33→55 ✓ · Ordinal 21→30 ✓ · SUnion 20→23 ✓ · ZF 13→19 ✓ · Cardinal 10→11 ✓）·
单元练习 **4 道** ✓（"撤即判红" ✓）· 台账 **14 条** ✓（C-118…C-131 ✓）。

## 二·补 ⚠ **读判据前先看环境**（2026-10-03 第 239 轮 ✓ **必读** ✓）

**`lib Equiv` / `unit19` / `解答 unit19` 的红是【环境性】的** ✗（详见 **C-132** ✓）：
真因 = **`crates/` 有未提交改动** ✗，而判据二进制是 **`repo-build`** ✗（用它构建 ✓）。
⇒ **读任何判据读数之前，先跑**：`git status --short crates/` ✓
* **空** ✓ ⇒ 读数是可信的 ✓，照常判红/判绿 ✓；
* **非空** ✗ ⇒ 读数**可能被污染** ✗ ⇒ **不要**为消红去改课程内容 ✗（**白做功** ✓，同 C-130 诊断方法 ✓），
  改为：**只做与 `crates/` 无交互的课程线工作** ✓，并把结果记为"**待环境干净后复核**" ✓。

## 三、深水区清单（**内核侧** ✗ 别重复踩 ✓）
C-118（`∧` 右支取件）· C-119（`Or` 头结论）· C-120（`Exists.elim` 嵌套链）· C-123（`Rel` 逆-复合/闭包传递）·
C-124（`univ` 配合律）· C-125（`IsSuccOf` + 两层合成）· C-126（`def` 头 `∀A,(∃…)→…` 取件）·
C-127（λ 在 `Set.pi` 实参位 ⇒ **解析失败**）· C-129（`∀`-形注解补不出实参）· C-130（**声明形态** `∃` 记法族）。
墙类 ✓：**G-56**（`Acc` 立不起来）· **G-58**（大消去不可用）· **G-73**（上列各条的共同家族 ✓）。

## 四、操作纪律（10 条 ✓ 全部由实测换来 ✓）
1. 防重复断言用**词边界**（`"theorem X "` 带尾空格 ✓），不用裸名/前缀 ✗；
2. 提交信息里的查重结论**照实况写** ✓（命中就写命中 ✓）；
3. 深水区**早收手** ✓（连红 2–3 版即换靶 ✓）；
4. 探针必须**连同课程记法门禁**一起过 ✓（只跑 `query check` 不够 ✗）；
5. **落盘一律追加到文件末尾** ✓（命名空间边界先读 ✓：`lib/SUnion` 的 `end Set` 在 73 行 ✓）；
6. 落盘后**必取模块读数** ✓，判红**自动回退** ✓；
7. 模块读数**只取一次** ✓（同一份输出既展示又判断 ✓）；
8. 落盘脚本**单一控制流** ✓（`if` 与 `case` 不叠 ✗）；
9. 反向验证的**撤必须唯一** ✓（先数出现次数 ✓，>1 用 `rindex` ✓）；
10. "撤后"读数被通道拒绝 ⇒ **整次作废、重跑** ✓。

## 五、语法/形态事实（2 条 ✓）
* **`|>` 不在教学语法里** ✗（写证明项**禁用管道** ✓）；
* **`∀`-形注解**（含分组绑定 ✓）补不出实参 ✗ ⇒ 用**点式**形 ✓。

## 六、诊断方法（1 条 ✓ 本轮新增 ✓）
**两种完全不同的证明项给出完全相同位置的同一条报文** ✗ ⇒ **卡点在声明形态** ✓（与证明无关 ✗）
⇒ **换证明项是白做功** ✗，**应当直接换靶** ✓。

## C-132（**closed · 2026-10-08 收口**）`lib Equiv` / `unit19` 的红是**判定环境中间态** ✗ —— **不是课程内容，不是我**

- **收口（2026-10-08 ✓）**：**环境已干净** ✓ —— `git status --short crates/` **为空** ✓（判据就是交接摘要那一行 ✓）⇒ 本线读数**可信** ✓。
  复核 ✓：`lib/Equiv` **27 checked · 0 open · 0 判负** ✓；`unit19` 画布 **3 checked · 12 open** ✓（learner 的 `sorry` 保持 ✓）、解答 **15 checked · 0 open** ✓；
  `python3 courses/set-theory/tools/check.py --only 19` ⇒ **exit 0** ✓。
  ⇒ 当年那条"判定环境中间态"**已消失** ✓；本条**不带 `.sh`** ✓（判据 = `git status --short crates/` + 上面两条读数 ✓）。

**现象** ✓：`check.py --only "lib Equiv"` ⇒ **0 checked · 1 判负** ✗；`单元 19` / `解答 unit19` 同 ✗（`stage=import` ✗）。
**五条证据链** ✓（全部实测 ✓）：
1. `lib/Equiv` 的**五个依赖单独测全绿** ✓（`lib Set` 28 ✓ · `lib Fun` 14 ✓ · `lib Logic` ok ✓ · `lib Exists` 3 ✓ · `lib Rel` 55 ✓）；
2. **依赖组合也全绿** ✓（`/tmp` 探针：`Set+Fun` ✓ · `Set` ✓ · `Fun` ✓ · `Set+Rel` ✓ 均 `checked 1 · failed 0` ✓）；
3. **清缓存与逃生门都无效** ✗（`build --clean` 报 `removed 0` ✗；`rm -rf .sokonanoda/compiled` ✗；`SOKONANODA_NO_PROJECT_ARTIFACTS=1` ✗ —— 三条读数都不变 ✗）；
4. **出问题的那段文本与"当年判绿"的版本逐字相同** ✓（`git show 487adfe1:…lib/Equiv.sokonanoda` 的 85–101 行 `diff` **无输出** ✓）；
5. ⭐ **`crates/` 有未提交改动** ✗：` M crates/front/src/project/mod.rs` ✗ · ` M crates/lsp/tests/common/mod.rs` ✗ · `?? crates/lsp/tests/lsp_keystroke_structure.rs` ✗，
   而判据通道的二进制是 **`repo-build`** ✗（`version 0.81.0` ✓ · `cli.source = repo-build` ✗ · `lsp.source = repo-build` ✗）
   ⇒ **它正是用那份中间态构建的** ✗。
**结论** ✓：`--bisect` 说"**前 0 个**顶层声明全绿 ⇒ 第一条 `def Set.MapsTo`（第 101 行）红" ✗、
报文**错怪 import 行**（第 95 行 `lib.Set` ✗）—— 这些都与"**判定环境中间态**"完全吻合 ✓。
**归属** ✓：**课程内容无问题** ✓、**我的改动不在出问题区** ✓ ⇒ 属 **`crates/**`（内核线）** ✗。
**处置** ✓（按硬规矩 ✓）：**绝不碰 `crates/`** ✗；**报值守裁决** ✓；课程线**继续**做与 `crates/` 无交互的部分 ✓；
**不要**为了消红去改课程内容 ✗（那是**白做功** ✓ —— 与 C-130 的诊断方法同理 ✓）。
**留档已判绿 66 项** ✓（别重做 ✓）：库引理 63 ✓（`Rel` 29 · `Ordinal` 15 · `SUnion` 9 · `ZF` 8 · `Cardinal` 4）· 单元练习 4 道 ✓。

**⭐ 取证成本留档** ✓（方法论 ✓）：本条从发现到定性共花 **17 轮**（第 222–238 轮 ✓：复核 → 三层 import 链 → 清缓存 → 逃生门 → 组合探针 → 逐字比对 → `crates/` 检查 ✓）；
**有了交接摘要的「读判据前先看环境」一节后，只需 1 条命令**（`git status --short crates/` ✓）—— 这正是把教训**操作化**的价值 ✓。
**环境观察** ✓：第 240–242 轮连续三轮看到**同一份** 3 项中间态 ✓（内核线停顿中 ✓）⇒ 期间**本线判据读数不可信** ✗。
