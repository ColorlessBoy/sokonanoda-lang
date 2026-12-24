//! `by` tactic 块引擎：把 `:= by intro a; exact h` 翻译成一个（可能带尾部  // 本文件提到的 `docs/**` 指针都指向**已收口删除**的设计文档（原文在 git 历史里）：要读原文用 `git log --all -- <path>`。doc-refs: history-only
//! `sorry` 的）lambda AST，交给既有 `open_goal`/`build_theorem`/kernel 分流。
//!
//! 判定纪律（REQUIREMENTS §2.8）：每个 tactic 的裁决**永远走 kernel**——
//! 复用 [`crate::judge::judge_terms`]（合成完整声明交完整流水线裁决）与
//! [`crate::judge::judge_infer`]（推断被应用函数的类型）。`apply` 只做位置
//! spine 合一，不做完整高阶合一（教学子集）。
//!
//! 目标树：`apply` 会引入兄弟子目标（多目标），用节点 + 父指针建模；
//! 每个节点的 context = 根到该节点的所有 `intro` binder（沿父链收集）。

use crate::ast::{Binder, BinderKind, Expr, HaveValue, MatchArm, Pattern, Tactic};
use crate::compile::elab::{DefTable, InductiveTable, MatchCtor};
use crate::compile::eqsubst::{rewrite, rewrite_exact};
use crate::compile::CompileError;
use crate::compile::{CompileOptions, ErrorKind};
use crate::expr::e_app_at;
use crate::judge::{
    begin_batch, flush_batch, judge_infer, judge_infer_explicit,
    judge_render_type_inplace_with_explicit as render_inplace_explicit, judge_terms,
    judge_terms_strict, GoalBinderSpec, Judgement, OpenGoalSpec,
};
use crate::proof::{parse_expr_text, render_expr};
use crate::spine::{
    head_and_args, mentions, peel_pi_delta, spine_of, substitute, unfold_head_once, unify_spine,
};
use crate::{by_defer, Span};

mod apply_arg;
mod goal;
pub(crate) use goal::{open_node, GoalNode};
use goal::{propagate_closed_layer, ApplyArg, CasesArmNode, NodeKind};

use crate::apply_probe::{
    is_universe_domain, level_hint_of_inplace, retry_with_goal, unreadable_message,
};

/// delta 展开的**宇宙层级提示**：`≠`（`Ne`）这类「头上不带 `.{}`」的常量
/// 展开时用它实例化定义体里的宇宙变量（`Ne` 的体是 `Eq.{u} α a b -> False`）。
///
/// 规则与 `elab.rs::universe_level_text_of_operands` 给记法求层级**同解**
/// （不同解 = 同一命题在「elaborate」与「delta 展开」两处落进不同的常量应用，
/// 而那种错两边渲染出来一模一样）：`{u}` 参数的类型是 `Sort u`，所以 `u` =
/// **那个类型参数的值的 sort**。值有两种来源，按**实参个数**区分：
///
/// | 形态 | 例 | 首实参是 | 层级 |
/// |---|---|---|---|
/// | 点名（实参 ≥ 形参） | `Ne (Set α) A B` | 那个类型参数自己 | `sort(首实参)` |
/// | 记法（实参 < 形参） | `A ≠ B` | 该项的项（前导类型参数被 elab 补掉） | `sort(type(首实参))` |
///
/// 实测两档都必须对：`Ne (Set α) …` 一步得 `1`（两步会得 `2`，静默错层级），
/// `p ≠ q`（`p q : Prop`）两步得 `1`（一步会得 `0`）。
///
/// 只在「头不带 `.{}`、定义**恰好一个**宇宙参数」时才被用（见
/// `spine::resolve_levels`）；读不出、或算出来不是具体数字 ⇒ `None`，
/// 展开保持既有行为（悬空变量**响亮**报错，绝不静默错层级）。
#[track_caller]
pub(crate) fn level_hint_of(
    expr: &Expr,
    defs: &DefTable,
    binders: &[GoalBinderSpec],
    prefix_src: &str,
    options: &CompileOptions,
) -> Option<String> {
    let (name, args) = head_and_args(expr)?;
    let (params, universes) = def_shape(defs, name)?;
    if universes != 1 {
        return None;
    }
    let first = args.first()?;
    // **诊断**（`SOKO_INPLACE_WHY=1`，默认零成本 ✓）：这条路的 `judge_infer`
    // **没有就地实现** ✗ ⇒ 每次未命中都要重跑整份前缀 ✗（实测一次按键 **16 趟** ✓，
    // 占剩下的全部 ✓）。记**真正的调用点**（`#[track_caller]` 才透得过闭包 ✓）。
    let caller = std::panic::Location::caller();
    let infer = |text: &str| {
        // ⚠ **只在"没缓存"时打印** ✓（缓存命中不跑前缀 ⇒ 不是要量的那条路 ✗）。
        if crate::judge::inplace_why_enabled()
            && crate::judge::judge_infer_lookup("", prefix_src, options, binders, text).is_none()
        {
            // 直打 stderr，不走 `note_by_reason`（那张表报告处**截断到 240 字** ✗）。
            eprintln!("BY_LEVEL_HINT_MISS at={}:{}", caller.file(), caller.line());
        }
        judge_infer(prefix_src, options, binders, text).ok()
    };
    let sort_text = if args.len() >= params {
        infer(&render_expr(first))?
    } else {
        // 记法形态：首实参是项 ⇒ 先取它的类型，再取那个类型的 sort。
        infer(&infer(&render_expr(first))?)?
    };
    let level = crate::compile::elab::level_text_of_sort(&sort_text)?;
    is_concrete_level(&level).then_some(level)
}

/// **就地版的 [`level_hint_of`]**（G-29 第 5 棒 ✓；**T3-B1 ③** 补齐记法形态 ✓）：
/// 先试**活环境**，答不出就**原样回落**老函数 ✓ ⇒ **判定中性由构造保证** ✓
/// （就地只在它答得上时替换答案，而就地路的文本与慢路**逐字节一致** ✓ ——
/// shadow `diff=0` ✓，见 `260a1318` ✓）。
///
/// **两种形态都就地**（`args.len() >= params` 点式 / `< params` 记法）：
/// * 点式：只问一次「首实参的类型」✓ —— 正是
///   [`crate::compile::elab::infer_type_text_inplace`] 的语义 ✓；
/// * 记法：问两次（`infer(infer(first))`）——第二问吃的是**文本** ✗ 而就地路只收
///   **源 AST** ⇒ T3-B1 ③ 补一个「**文本 ⇒ AST**」回读（[`check_ast_of_text`]，
///   与 `elab.rs::universe_level_text_of_operands` 的既有做法**同形** ✓）再就地 ✓。
///
/// `binder_srcs.len() == binders.len()` 是**硬前提** ✓：`infer_type_text_inplace`
/// 靠这个长度剥 binder 层数（那里有 `debug_assert_eq!` 钉着 ✓），长度对不上时
/// **不试就地** ✓（宁可慢，不可错 ✓）。
/// **文本 ⇒ AST**（T3-B1 ③）：把内核 pp 出来的类型文本回读成 `#check` 的项 AST。
///
/// 就地路的第二条查询（「**那个类型的 sort**」）的输入天生是**文本** ✗
/// （`infer(infer(first))` ⇒ 第一问的结果文本），而 `infer_type_text_inplace`
/// 只收**源 AST** ✗ ⇒ 先回读。
///
/// ⚠ 与 `elab.rs::universe_level_text_of_operands` 的第二问**同形**（那里也是
/// `parse_fragment("#check …")` ⇒ 取 `Command::Check` 的 `expr`）✓ ——
/// **不是**新机制 ✓；回读失败 ⇒ `None` ⇒ 调用方**原样回落**慢路 ✓（不猜 ✗）。
pub(crate) fn check_ast_of_text(text: &str) -> Option<Expr> {
    let file = crate::parse_fragment(&format!("#check {text}\n")).ok()?;
    match file.commands.first()? {
        crate::ast::Command::Check { expr, .. } => Some(expr.clone()),
        _ => None,
    }
}

/// **受信任安装的 Eq prelude 常量**的 `(项参数个数, 宇宙参数个数)`。
///
/// 为什么需要这张表：`Eq`/`Eq.refl`/`Eq.subst` 是 `install_eq_prelude` 直接装进
/// 内核的 **axiom**——axiom 没有定义体，所以它们**不进源级 delta 表 `defs`**
/// （`DefTable` 只登记可展开的 def）。可是还原裸名的宇宙层级
/// （[`restore_universe_levels`]）必须知道「它有几个宇宙参数、几个项参数」，
/// 否则 pp 掉出来的裸 `Eq (f a) b` 在判定用的合成声明里按默认 `.{0}` elaborate
/// ⇒ 报「期望 `Sort(0)`，实际是 `β`」这种与现场毫无关系的内核消息（R2 实测：
/// `cases` 会把假设的书写类型换成 pp 形态，`Eq.{1} β (f a) b` → `Eq (f a) b`，
/// 于是 `cases` 臂里每条用到那条假设的 `exact` 都判红）。
///
/// 数字与 `PRELUDE_EQ_SRC` 的签名一一对应（`{u}` 是宇宙参数；项参数按
/// `params_of_ty` 的口径数 Forall/Arrow binder）：
///   `Eq {u} : {α : Sort u} -> α -> α -> Prop`                    → (3, 1)
///   `Eq.refl {u} : {α : Sort u} -> (a : α) -> Eq.{u} α a a`      → (2, 1)
///   `Eq.subst {u} : {α} -> {p} -> {a} -> {b} -> Eq… -> p a -> p b` → (6, 1)
///
/// 只在 `defs` 里查不到该名字时才用（用户自己声明同名常量 ⇒ 以用户声明为准）。
fn trusted_prelude_arity(name: &str) -> Option<(usize, usize)> {
    match name {
        "Eq" => Some((3, 1)),
        "Eq.refl" => Some((2, 1)),
        "Eq.subst" => Some((6, 1)),
        _ => None,
    }
}

/// `(项参数个数, 宇宙参数个数)`：优先源级 delta 表，其次受信任的 Eq prelude。
pub(crate) fn def_shape(defs: &DefTable, name: &str) -> Option<(usize, usize)> {
    if let Some(info) = defs.get(name) {
        // ⚠ **完整望远镜**（前导 `Forall` + 返回类型里的 `->`），**不是**
        // `info.params.len()`（那是**声明参数**，见 `params_of_ty` 的 G-72 说明）：
        // 这里的判据问的是「这个常量一共吃几个实参」（pp 形态丢了前导隐式实参，
        // 靠这个数把缺的补回来）。`DefInfo` 里存着那个总数（`telescope_arity`）。
        return Some((info.telescope_arity, info.universes.len()));
    }
    trusted_prelude_arity(name)
}

/// **逐层 delta 剥 Pi**（最多 `limit` 层）：`intro` / `constructor` 这类
/// 「目标头是 def」的形状常常要展开**两层以上**才露出 Pi/归纳头。
///
/// 实测（R2 子代理报的）：`X ∈ 𝒫 B` 要 `Set.mem` → `Set.powerset` → `Set.subset`
/// 才到 `forall`；`x ∈ B ∩ C` 要 `Set.mem` → `Set.inter` 才到 `And`。只展开
/// 一层时学习者看到「`intro` 需要一个函数目标」/「`constructor` 需要归纳类型」，
/// 而目标明明就是集合成员关系——教学上完全是误导。
///
/// 每层都按**当前表达式**重算层级提示（`≠` 那类宇宙参数只有展开时才需要）。
fn peel_pi_delta_deep(
    expr: &Expr,
    defs: &DefTable,
    binders: &[GoalBinderSpec],
    prefix_src: &str,
    options: &CompileOptions,
    limit: usize,
) -> Option<crate::spine::PiBody> {
    let hint_of = |e: &Expr| level_hint_of(e, defs, binders, prefix_src, options);
    crate::spine::peel_pi_delta_n(expr, defs, &hint_of, limit)
}

/// 头**递归展开**若干轮（G-109）：`apply` 的目标匹配要**对齐到判等**；
/// `rfl` 也要它（对齐 Lean 4 的 `whnfR`，见 `Tactic::Rfl`）。
///
/// **Lean 4 对照**（本机 `~/Documents/lean/lean4`，`MVarId.apply` =
/// `src/Lean/Meta/Tactic/Apply.lean:166`）：`forallMetaTelescopeReducing`（`:204`，
/// **reducing** 望远镜 ⇒ 非 Π 时 `whnf`）+ `isDefEqApply`（`:206`）⇒
/// `isExprDefEqAuxImpl`（`Meta/ExprDefEq.lean:2108`）两侧 `whnfCore`
/// （`Meta/WHNF.lean:639`），default transparency ⇒ **展开定义**。我们这边
/// `unify_spine` 是**源级表面匹配**（头名 + 实参位对齐，不调内核），失败重试
/// 以前**只展开一层** ⇒ 目标与结论差两层 delta（用户现场：`a ∈ ({a})` 要
/// `Set.mem` → `Set.singleton` → beta 才到 `a = a`）时报「目标不匹配」✗。
///
/// 这里用**源级多轮展开逼近 whnf**：每轮按**当前**表达式重算层级提示，
/// `unfold_one` 自己消 beta redex、并认**内建糖的头**（`{a}` → `Set.singleton`，
/// 见 `spine::unfold_one_with`）。**判等终审仍在**内核（`exact` 那条
/// `check_def_like_v`/`def_eq_at`）—— 我们只决定"往哪个形状上对齐"，不自己宣布
/// 相等 ✓。这是**白纸黑字的偏离**：不引入内核 mvar 合一。
///
/// 返回每一轮的候选（按展开深度递增），供调用方逐轮试。
fn unfold_head_deep(
    expr: &Expr,
    defs: &DefTable,
    binders: &[GoalBinderSpec],
    prefix_src: &str,
    options: &CompileOptions,
    limit: usize,
) -> Vec<Expr> {
    let mut out = Vec::new();
    let mut cur = expr.clone();
    for _ in 0..limit {
        let hint = level_hint_of(&cur, defs, binders, prefix_src, options);
        let Some(next) = crate::spine::unfold_one(&cur, defs, hint.as_deref()) else {
            break;
        };
        if next == cur {
            break;
        }
        out.push(next.clone());
        cur = next;
    }
    out
}

/// 目标头**展开到归纳**（`cases`/`constructor`/`left`/`right`/`use` 共用）：
/// `x ∈ B ∩ C` 要展开两层才露出 `And`（`Set.mem` → `Set.inter`）。
pub(crate) fn goal_unfolded_to_inductive(
    ty: &Expr,
    inductives: &InductiveTable<'_>,
    defs: &DefTable,
    binders: &[GoalBinderSpec],
    prefix_src: &str,
    options: &CompileOptions,
) -> Expr {
    let hint = level_hint_of(ty, defs, binders, prefix_src, options);
    crate::spine::unfold_to_inductive(
        ty,
        &|name| inductives.contains_key(name),
        defs,
        4,
        hint.as_deref(),
        crate::spine::UnfoldAlign::Short,
    )
}

/// 把 pp 文本里**裸名**的带宇宙参数常量补成显式 `.{n}`（`Ne` → `Ne.{1}`）。
///
/// 为什么需要：内核 pp 省掉隐式宇宙参数（`Ne.{1} (Set α) A B` → 裸
/// `Ne (Set α) A B`），而裸名回读按默认 `.{0}` elaborate ⇒ 那是**另一个常量
/// 应用**（`Set α` 不是 `Sort 0` 的元素）⇒ 整条合成声明 elaborate 不了，报错却是
/// 「期望 Sort(0)，实际是 Sort(1)」这种与现场无关的话（实测：`cases` on
/// `∃ (U : Set α), ∀ A, A ⊆ U ∧ A ≠ U`——根因是**根目标**被 G-05 规范化成 pp
/// 文本，`≠` 的层级当场丢掉，后面每个 tactic 都继承它）。
///
/// 规则与记法路径、delta 展开**同一条**（`level_hint_of`）：一步还是两步由
/// 「实参个数 vs 形参个数」定。解不出具体数字就**原样留着**——回读时响亮报错，
/// 绝不猜一个层级。
/// `expr` 里有没有**带宇宙参数的常量以裸名出现**（`Ne` / `Eq.symm` …）。
///
/// 这是 [`restore_universe_levels`] 的**闸门**：那个函数每遇到一个这样的常量
/// 就要问一次内核（`judge_infer`），而判定是**每条 tactic 都跑**的路径——
/// 实测不设闸时判卷从秒级涨到分钟级（一次 `grade` 要把整份文档重编译很多遍）。
/// 绝大多数类型里没有这种常量（课程里只有 `≠` 与 `Eq.*` 家族），所以这道闸
/// 把常见路径的额外成本压到**一次结构遍历**（零内核查询）。
fn mentions_bare_universe_const(expr: &Expr, defs: &DefTable) -> bool {
    match expr {
        Expr::Ident { name, .. } => def_shape(defs, name).is_some_and(|(_, u)| u > 0),
        Expr::App { fun, arg, .. } => {
            mentions_bare_universe_const(fun, defs) || mentions_bare_universe_const(arg, defs)
        }
        Expr::Plus { lhs, rhs, .. } => {
            mentions_bare_universe_const(lhs, defs) || mentions_bare_universe_const(rhs, defs)
        }
        Expr::Lambda { binders, body, .. } | Expr::Forall { binders, body, .. } => {
            binders.iter().any(|b| {
                b.ty.as_deref()
                    .is_some_and(|t| mentions_bare_universe_const(t, defs))
            }) || mentions_bare_universe_const(body, defs)
        }
        Expr::Arrow {
            domain, codomain, ..
        } => {
            mentions_bare_universe_const(domain, defs)
                || mentions_bare_universe_const(codomain, defs)
        }
        Expr::SetLiteral { elements, .. } | Expr::AnonCtor { elements, .. } => elements
            .iter()
            .any(|e| mentions_bare_universe_const(e, defs)),
        Expr::Notation { lhs, rhs, .. } => {
            lhs.as_deref()
                .is_some_and(|e| mentions_bare_universe_const(e, defs))
                || rhs
                    .as_deref()
                    .is_some_and(|e| mentions_bare_universe_const(e, defs))
        }
        Expr::Let {
            binder, val, body, ..
        } => {
            binder
                .ty
                .as_deref()
                .is_some_and(|t| mentions_bare_universe_const(t, defs))
                || mentions_bare_universe_const(val, defs)
                || mentions_bare_universe_const(body, defs)
        }
        _ => false,
    }
}

/// 进 `fun`/`forall` 的体之前，把这一层的 binder **加进判定上下文**。
///
/// 为什么必需（R2 实测）：还原裸名宇宙层级要问内核「首实参的类型」
/// （[`level_hint_of`] 的「记法形态」），而首实参常常提到**这一层刚绑定的名字**
/// ——`∀ b, … Eq (g b) c` 里的 `b`。不把它加进 `binders`，`judge_infer` 报
/// `unknown identifier b` ⇒ 那一处的 `Eq` 保持裸名 ⇒ 组装出来的 `match` 在
/// 声明判定时按默认 `.{0}` elaborate，报「期望 `Sort(0)`，实际是 β」。
fn extend_binders(binders: &[GoalBinderSpec], bs: &[Binder]) -> Vec<GoalBinderSpec> {
    let mut out = binders.to_vec();
    out.extend(bs.iter().map(|b| GoalBinderSpec {
        name: b.name.clone(),
        ty: b.ty.as_deref().map(render_expr),
    }));
    out
}

#[allow(clippy::too_many_arguments)]
fn restore_universe_levels<'a>(
    expr: &Expr,
    defs: &DefTable,
    binders: &[GoalBinderSpec],
    prefix_src: &str,
    options: &CompileOptions,
    // **就地上下文**（G-29 第 5 棒 ✓）：`env = None` / `ctx = None` /
    // `binder_srcs` 长度对不上 ⇒ **每一步都原样回落慢路** ✓（判定中性 ✓）。
    env: &mut Option<&mut crate::compile::elab::InplaceEnv<'_, 'a>>,
    ctx: Option<&crate::compile::elab::ElabCtx<'a, '_>>,
    binder_srcs: &[(String, Expr)],
) -> Expr {
    // 闸门：没有裸的带宇宙参数常量就直接返回（**零内核查询**）。
    if !mentions_bare_universe_const(expr, defs) {
        return expr.clone();
    }
    // **a15**：重建的脊 =「所有形参逐位写下来」⇒ 回读只有 `@` 读法对得上 ✗（原写死 `false`）。
    let at = crate::compile::implicit_msg::strict_at_enabled(options);
    match expr {
        Expr::App { .. } => {
            let (head, args) = crate::spine::spine_of(expr);
            if let Expr::Ident { name, span } = head {
                if def_shape(defs, name).is_some_and(|(_, u)| u == 1) {
                    if let Some(level) = ctx.map_or_else(
                        || level_hint_of(expr, defs, binders, prefix_src, options),
                        |ctx| {
                            level_hint_of_inplace(
                                expr,
                                defs,
                                binders,
                                prefix_src,
                                options,
                                env,
                                Some(ctx),
                                binder_srcs,
                            )
                        },
                    ) {
                        let mut out = Expr::UniverseApp {
                            name: name.clone(),
                            levels: vec![level],
                            span: *span,
                        };
                        // **补回 pp 丢掉的前导类型实参**：`Expr::UniverseApp` 渲染时
                        // 带 `@`（全部实参显式），于是第一个实参会被当成**第一个形参**
                        // ——`Eq` 的形参是 `{α} a b`，pp 形态 `Eq (f a) b` 只有 2 个
                        // 实参，补上 `.{1}` 就成了 `@Eq.{1} (f a) b`，读作
                        // `α := (f a)` ⇒ 内核报「期望 `Sort(0)`，实际是 `β`」。
                        // 形参个数 > 实参个数时缺的一定是**前导**隐式实参，它们的值
                        // 就是首实参的类型（与 `level_hint_of` 的「记法形态」同解）。
                        if def_shape(defs, name).is_some_and(|(params, _)| args.len() < params) {
                            if let Some(first) = args.first() {
                                // 同一把刀：先试就地，答不出**原样回落** ✓。
                                let ty_text = ctx
                                    .and_then(|ctx| {
                                        if binder_srcs.len() != binders.len() {
                                            return None;
                                        }
                                        let e = crate::compile::elab::InplaceEnv::reborrow(env)?;
                                        crate::compile::elab::infer_type_text_inplace(
                                            e,
                                            ctx,
                                            binder_srcs,
                                            first,
                                            binders.len(),
                                            None,
                                        )
                                        .ok()
                                    })
                                    .or_else(|| {
                                        judge_infer(
                                            prefix_src,
                                            options,
                                            binders,
                                            &render_expr(first),
                                        )
                                        .ok()
                                    });
                                if let Some(ty) = ty_text.and_then(|t| parse_expr_text(&t).ok()) {
                                    out = Expr::App {
                                        fun: Box::new(out),
                                        arg: Box::new(ty),
                                        explicit_spine: at,
                                        span: *span,
                                    };
                                }
                            }
                        }
                        for arg in &args {
                            out = Expr::App {
                                fun: Box::new(out),
                                arg: Box::new(restore_universe_levels(
                                    arg,
                                    defs,
                                    binders,
                                    prefix_src,
                                    options,
                                    env,
                                    ctx,
                                    binder_srcs,
                                )),
                                explicit_spine: at,
                                span: *span,
                            };
                        }
                        return out;
                    }
                }
            }
            let fun = restore_universe_levels(
                head,
                defs,
                binders,
                prefix_src,
                options,
                env,
                ctx,
                binder_srcs,
            );
            let mut out = fun;
            for arg in &args {
                out = Expr::App {
                    fun: Box::new(out),
                    arg: Box::new(restore_universe_levels(
                        arg,
                        defs,
                        binders,
                        prefix_src,
                        options,
                        env,
                        ctx,
                        binder_srcs,
                    )),
                    explicit_spine: false,
                    span: expr.span(),
                };
            }
            out
        }
        Expr::Lambda {
            binders: bs,
            body,
            span,
        } => Expr::Lambda {
            binders: bs
                .iter()
                .map(|b| Binder {
                    ty: b.ty.as_deref().map(|t| {
                        Box::new(restore_universe_levels(
                            t,
                            defs,
                            binders,
                            prefix_src,
                            options,
                            env,
                            ctx,
                            binder_srcs,
                        ))
                    }),
                    ..b.clone()
                })
                .collect(),
            body: Box::new(restore_universe_levels(
                body,
                defs,
                &extend_binders(binders, bs),
                prefix_src,
                options,
                env,
                ctx,
                binder_srcs,
            )),
            span: *span,
        },
        Expr::Forall {
            binders: bs,
            body,
            span,
        } => Expr::Forall {
            binders: bs
                .iter()
                .map(|b| Binder {
                    ty: b.ty.as_deref().map(|t| {
                        Box::new(restore_universe_levels(
                            t,
                            defs,
                            binders,
                            prefix_src,
                            options,
                            env,
                            ctx,
                            binder_srcs,
                        ))
                    }),
                    ..b.clone()
                })
                .collect(),
            body: Box::new(restore_universe_levels(
                body,
                defs,
                &extend_binders(binders, bs),
                prefix_src,
                options,
                env,
                ctx,
                binder_srcs,
            )),
            span: *span,
        },
        Expr::Arrow {
            domain,
            codomain,
            span,
        } => Expr::Arrow {
            domain: Box::new(restore_universe_levels(
                domain,
                defs,
                binders,
                prefix_src,
                options,
                env,
                ctx,
                binder_srcs,
            )),
            codomain: Box::new(restore_universe_levels(
                codomain,
                defs,
                binders,
                prefix_src,
                options,
                env,
                ctx,
                binder_srcs,
            )),
            span: *span,
        },
        Expr::Notation {
            symbol,
            target,
            assoc,
            lhs,
            rhs,
            alternatives,
            span,
            symbol_span,
        } => Expr::Notation {
            symbol: symbol.clone(),
            target: target.clone(),
            assoc: *assoc,
            symbol_span: *symbol_span,
            lhs: lhs.as_deref().map(|e| {
                Box::new(restore_universe_levels(
                    e,
                    defs,
                    binders,
                    prefix_src,
                    options,
                    env,
                    ctx,
                    binder_srcs,
                ))
            }),
            rhs: rhs.as_deref().map(|e| {
                Box::new(restore_universe_levels(
                    e,
                    defs,
                    binders,
                    prefix_src,
                    options,
                    env,
                    ctx,
                    binder_srcs,
                ))
            }),
            alternatives: alternatives.clone(),
            span: *span,
        },
        other => other.clone(),
    }
}

/// 一个未闭合目标：内核渲染的类型文本 + 沿父链收集的已引入假设。
#[derive(Debug, Clone, PartialEq)]
pub struct ByGoal {
    pub ty: String,
    pub binders: Vec<Binder>,
}

/// 编译期记录的每个 tactic 步执行后的 goal 状态（Phase 2 的 goal 面板用）。
#[derive(Debug, Clone, PartialEq)]
pub struct ByStep {
    /// 该 tactic 的源码 span。
    pub span: Span,
    /// 该步执行后的**全部**未闭合目标，当前目标在首位；空 = 所有目标已闭合。
    pub goals: Vec<ByGoal>,
}

/// 引擎结果：降级后的 lambda AST（可能带尾部 `Expr::Hole`）+ 每步状态。
pub struct ByOutcome {
    pub expr: Expr,
    pub steps: Vec<ByStep>,
    /// **tactic 位洞**的 span（A1）：报告层分 Tactic/Term 的唯一来源。
    /// 与 `steps` 的区别：块尾/`have` 的洞位对不上最后一条 tactic ⇒ 不反推。
    pub tactic_holes: Vec<Span>,
    pub redundant_sorry: Vec<Span>,
    /// **S5**：块里被**推迟**的 tactic（`SOKO_DEFER=1` 才有；默认档恒空）。
    pub deferred: Vec<by_defer::DeferredTactic>,
}

/// **B1（2026-10-08）**：`by` 块失败时交还诊断 + 已跑成功的那些步
/// （一条失败不抹掉 `by_steps` 的历史）。
pub struct ByFailure {
    pub error: CompileError,
    pub steps: Vec<ByStep>,
    /// **r22（2026-10-13）**：同一条 `by` 块里**其它独立失败**的诊断（按源码顺序，
    /// 第一条就是 `error` 之外的那些 ✓）。
    ///
    /// Lean 语义：一条 tactic 失败 ⇒ 它被**回滚**，块**继续**在剩下的目标上跑后面的
    /// tactic ⇒ 每条失败各报一条（`by exact hh; exact hh` 报**两条**）。
    /// 本字段由 [`collect_remaining_tactic_errors`] 的**探针**产出 —— 真判定一个字
    /// 都没动（声明仍是"失败 + `error`"）✓。探针拿不到现场 ⇒ 空 ⇒ 与今天逐字相同 ✓。
    pub extra_errors: Vec<CompileError>,
}

/// **B3 的判据读数**（`#[doc(hidden)]`，只给判据用）：最近一次"失败后**从第 k 条续跑**"
/// 记成 `k + 1`；**`0` = 没有续跑**（走的是"整段严格重跑"那条路 ✓）。
///
/// **为什么需要一个专门的读数**（而不是只看文档走查数）：`pass_count()` 的口径与
/// "严格通道跑了几条 tactic"**不是一回事**（batching 关掉时它读到 0 —— 2026-10-08
/// 实测踩到 ✗）⇒ "撤掉续跑"这个反向验证**咬不住**。这个读数直接回答
/// "**有没有续跑、从第几条**" ⇒ 反向验证必然判红 ✓（同 `INPLACE_BY_SHADOW_*` 的纪律：
/// 判据要读**机制本身**的计数，不要读一个语义相近的量 ✗）。
static BY_FAILURE_RESUME_FROM: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);

/// 见 [`BY_FAILURE_RESUME_FROM`]：`0` = 没有续跑。
#[doc(hidden)]
pub fn by_failure_resume_from() -> usize {
    BY_FAILURE_RESUME_FROM.load(std::sync::atomic::Ordering::Relaxed)
}

/// 判据用（测试之间隔离）：清掉那个读数。
#[doc(hidden)]
pub fn by_failure_resume_reset() {
    BY_FAILURE_RESUME_FROM.store(0, std::sync::atomic::Ordering::Relaxed);
}

/// 值位是 `by` 块，或声明 binder 降级后「lambda 链 → by 块」的形态：
/// 返回 `(声明 binder, by 块)`；其它形态返回 `None`。
pub(crate) fn split_by_value(val: &Expr) -> Option<(Vec<Binder>, &Expr)> {
    let mut binders = Vec::new();
    let mut cur = val;
    while let Expr::Lambda {
        binders: bs, body, ..
    } = cur
    {
        binders.extend(bs.iter().cloned());
        cur = body;
    }
    if matches!(cur, Expr::By { .. }) {
        Some((binders, cur))
    } else {
        None
    }
}

/// 根目标的**规范名化**（G-05）：把源 AST 渲染成文本交给内核 pp 再读回来。
///
/// 只在文件用了 `namespace`/`open` 时才走（调用方决定）：源里的短名 `mem`
/// 在内核 pp 里是 `A.mem`，而 `apply` 的 `unify_spine` 按文本对齐——两边同源
/// 才不会假报不匹配。任何一步失败（解析不了/推断不了）都退回原 AST：行为与
/// 没有这一步时逐字相同，绝不因为"规范化失败"把好文件判红。
#[allow(clippy::too_many_arguments)]
fn canonical_goal_type<'a>(
    ty: &Expr,
    initial_binders: &[Binder],
    prefix_src: &str,
    options: &CompileOptions,
    defs: &DefTable,
    ctx: &crate::compile::elab::ElabCtx<'a, '_>,
    mut env: Option<&mut crate::compile::elab::InplaceEnv<'_, 'a>>,
) -> Expr {
    let specs: Vec<GoalBinderSpec> = initial_binders
        .iter()
        .map(|b| GoalBinderSpec {
            name: b.name.clone(),
            ty: b.ty.as_deref().map(render_expr),
        })
        .collect();
    // **P1-b 第二刀（第 1 步）：只接这一处**（`SOKO_JUDGE_INPLACE_BY`，默认关）。
    // 三步与 P1-a **逐字同款**：
    //   ① **命中先走今天那条哈希快路**（~11 µs/次）—— 就地只做未命中那一段 ✓
    //      （把十几万次廉价命中换成 ~1 ms/次的就地是**负优化**，实测过 ✗）；
    //   ② 未命中 ⇒ 就地 elaborate + `infer_type_text_at_peeled`（**不编译前缀**）；
    //   ③ 就地答出的文本**写回同一张缓存**（键与慢路同源）⇒ 下次是哈希 ✓。
    // **收尾只有一个实现**（`judge_render_type_finish`）⇒ 三条出口形态不可能分叉 ✓。
    // ⚠ 就地路收的是**源 `Binder`**（`initial_binders`）而不是 `specs` ——
    // `specs` 里的类型是渲染文本，回读不认源级记法（实测 `binder-parse` 刷屏）。
    // ⚠ 这两处 `render_expr` **是判定路径、不是显示路径**（记法路径守卫
    // `scripts/audit-notation-paths.py` 已核实并放行）：`judge_render_type` 收的是
    // **判定查询文本**，必须与慢路**逐字同源**（否则缓存键与答案都会分叉 ✗）。
    // 折记法是**显示**接口的事，用在这里会改判定 = 内核红线。
    let ty_text = render_expr(ty);
    let term = crate::judge::render_type_query(&ty_text);
    // **G-71（0.81.0）→ A2a（2026-10-08 抬闸）**：规范目标的文本**也要能回读**
    // （它进 `nodes[cur].ty`，`cases` 的臂目标就是它的克隆）⇒ 目标里出现**前导隐式
    // ≥ 2** 的 def（`Set.image {α β} f A`：pp 只丢第一个隐式 ⇒ 回读错位 ✗）时必须用
    // **全显式 pp** ✓ —— 这一条**不变**。
    //
    // ⚠ **变的是"全显式 pp 从哪来"**：闸当初把就地路整个压成 `ByMode::Off`，理由是
    // 「就地路的内核 pp 用默认选项 ⇒ 文本形态会分叉」✗ —— 而 **2026-10-04 就地路已经
    // 接上了 `judge::explicit_pp_active()`**（`elab.rs` 的 `pp_options.explicit`）⇒
    // 两条路读的是**同一个线程局部** ✓ ⇒ 就地路只要**把这一档置起来**
    // （[`crate::judge::judge_render_type_inplace_with_explicit`]）就与慢路同源 ✓。
    // ⇒ 闸**抬掉**：`needs_explicit` 只决定 pp 档，不再决定走哪条路 ✓。
    //
    // 其余目标（`implicit_prefix <= 1`）保持原样（档 = false，逐字节不变 ✓）。
    let needs_explicit = crate::spine::mentions_multi_implicit(ty, defs);
    let slow = || {
        if needs_explicit {
            crate::judge::judge_render_type_explicit(prefix_src, options, &specs, &ty_text)
        } else {
            crate::judge::judge_render_type(prefix_src, options, &specs, &ty_text)
        }
    };
    let by_mode = crate::judge::inplace_by_mode();
    let text = match by_mode {
        // **影子档**：两条路**都跑**，比对文本、记 `same/diff`，**返回慢路那一份**
        // ⇒ 行为零变化、只取证 ✓（附九："影子档是这一档的必需品"）。
        // ⚠ **A2a 起这一档必须也走 `needs_explicit` 的目标** —— 那正是抬闸的判据
        // （`crates/front/tests/judge_inplace_by_multi_implicit.rs` ✓）。
        crate::judge::ByMode::Shadow => {
            // ⚠ **"把两边逼到同一种渲染口径"这条试过了、不成立**（2026-10-08 实测 ✗）：
            // 影子档里改成**强制全显式**（传 `true` 而不是 `needs_explicit`）之后
            // `unit84` 的 `shadow_diff` **27 → 43** ✗ —— 因为**两边各自的显式性取决于
            // 项自己的形态**，不是某个开关：同一条入口里既有
            //   `fast = @Iff (@Set.subset α A B) …` vs `slow = Iff (Set.subset A B) …`（这回**慢路省**）
            // 又有反过来的（上一轮那条：`fast` 省、`slow` 全显式 ✓）。
            // ⇒ 结论：**文本层面的归一化做不到** ✓ —— 要让它成为语义判据，只能比
            // **结构化结果**（把两边的项都拿出来比 ✓），那是独立课题 ✓。
            // ⚠ 第二刀也试过、同样不成立（2026-10-08）：两边都过一遍
            // `parse_expr_text → proof::render_expr`（同一个渲染器）再比 —— 实测
            // `unit84` 读数**一字不变**（`same=168 diff=27` ✗）⇒ 慢路那份带 **`@` 全显式**
            // （`@Exists …`）而**词法/语法不认 `@`** ✗ ⇒ 解析失败 ⇒ 退回原文比较 ✓
            // （保守，不放宽 ✗）。
            // ⚠ 但"让解析器认 `@`"**不是**随手能做的 ✗：那是**新增语法** ⇒ 按硬规则 3
            // 要**课程 + 测试 + 白名单三件套** ✓，而 `@` 是 Lean 的**显式实参标记**、
            // 属教学语法子集之外 ⇒ **为了一个诊断计数器去扩语法不划算** ✗
            // ⇒ 这条路的正确出口是**结构化比对**（比 `Expr` 而不是比文本 ✓），
            // 或干脆承认 `diff` 只是文本级计数 ✓（今天就够用：真分歧由 `--json` 252/252 兜 ✓）。
            // 所以这里**保持原样**（按 `needs_explicit` 渲染 ✓），`diff` 继续只当
            // "文本不等"的计数用 ✓（生产档位 `On`/`Off` 一个字没动 ✓）。
            let inplace = env.as_deref_mut().and_then(|env| {
                crate::judge::judge_render_type_inplace_with_explicit(
                    needs_explicit,
                    env,
                    ctx,
                    initial_binders,
                    ty,
                )
            });
            // ⚠ **`diff` 数的是「文本不等」，不是「语义分歧」**（2026-10-08 定性 ✓）：
            // 实测 `unit84` 一条入口 27 处 diff，逐条看**全是隐式实参的显示差异**：
            //   `fast = Exists α (fun (x : α) => And (A x) (Eq (f x) y))`
            //   `slow = @Exists α (fun (x : α) => @And (A x) (@Eq β (f x) y))`
            // —— **同一个项** ✓：就地路按 `needs_explicit` **省**隐式实参 ✓，慢路把重跑
            // 出来的项打成 **`@` 全显式** ✗ ⇒ 这条计数器**不能**当"两条路判定一致"的
            // 语义判据 ✗（要么先归一化 `@`，要么比结构化结果 ✓）。
            // 为什么现在才显形：A2a 抬闸后**更多 `by` 判定走就地路** ⇒ 比较集变大 ✓
            // （基线 v0.85.2：`same=72 diff=0`；现在 `same=168 diff=27` ✗）——差异
            // **此前就在、只是没被比** ✓；**输出逐字节没变** ✓（全量 **252/252** ✓）。
            let slow_text = slow();
            match inplace {
                Some(pp) => {
                    let fast = crate::judge::judge_render_type_finish(&pp, 0);
                    if fast == slow_text {
                        crate::judge::stats::INPLACE_BY_SHADOW_SAME
                            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    } else {
                        crate::judge::stats::INPLACE_BY_SHADOW_DIFF
                            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                        if let Ok(mut first) = crate::judge::stats::INPLACE_BY_FIRST_DIFF.lock() {
                            if first.is_none() {
                                // 诊断文本：`ty_text` 就是上面那份**判定查询**用的
                                // 同源文本（复用，不再多调一次 `render_expr`）✓。
                                *first = Some(format!(
                                    "ty={ty_text:?} | inplace_pp={pp:?} | fast={fast:?} | \
                                     slow={slow_text:?}"
                                ));
                            }
                        }
                    }
                }
                None => {
                    // 就地**答不出**也是一条分叉（慢路答得出）—— 记下来，
                    // 否则它会被算进 `fallback` 而看不出"这是分叉" ✗。
                    crate::judge::stats::INPLACE_BY_SHADOW_DIFF
                        .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    if let Ok(mut first) = crate::judge::stats::INPLACE_BY_FIRST_DIFF.lock() {
                        if first.is_none() {
                            *first = Some(format!(
                                "ty={ty_text:?} | inplace=None | slow={slow_text:?}"
                            ));
                        }
                    }
                }
            }
            slow_text
        }
        crate::judge::ByMode::Off => slow(),
        crate::judge::ByMode::On => {
            match crate::judge::judge_render_type_lookup(prefix_src, options, &specs, &term) {
                // ① 命中：慢路存的是**已剥 `n` 层**的 pp 文本 ⇒ 只剥 `__soko_render` 那层
                Some(pp) => crate::judge::judge_render_type_finish(&pp, 0),
                None => {
                    // ② 未命中：先问就地（`env` 是 `None` ⇒ 直接落 ③）。
                    // ⚠ 这里**不用** `as_deref_mut()`：`env` 本身就是
                    // `Option<&mut InplaceEnv>` ⇒ `and_then` 直接拿到 `&mut` ✓
                    // （`as_deref_mut` 会多一层解引用，clippy 判 `needless_option_as_deref`）。
                    // **A2a**：pp 档与慢路同源（`needs_explicit` ⇒ 全显式）✓。
                    let inplace = env.as_mut().and_then(|env| {
                        crate::judge::judge_render_type_inplace_with_explicit(
                            needs_explicit,
                            env,
                            ctx,
                            initial_binders,
                            ty,
                        )
                    });
                    match inplace {
                        Some(pp) => {
                            // ③ 写回同一张缓存 ⇒ 下一次同样的问只花一次哈希 ✓
                            crate::judge::judge_render_type_store(
                                prefix_src, options, &specs, &term, &pp,
                            );
                            crate::judge::judge_render_type_finish(&pp, 0)
                        }
                        None => {
                            crate::judge::stats::INPLACE_BY_FALLBACK
                                .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                            slow()
                        }
                    }
                }
            }
        }
    };
    let Some(text) = text else {
        return ty.clone();
    };
    let Ok(canonical) = parse_expr_text(&text) else {
        return ty.clone();
    };
    let specs_for_levels: Vec<GoalBinderSpec> = specs.clone();
    // **G-29 第 5 棒**：这条链上 `env` / `ctx` 都是现成的 ✓，源 binder 从
    // `initial_binders` 直接拿 ✓ ⇒ 先试就地、答不出**原样回落** ✓。
    // ⚠ 长度守卫在 `level_hint_of_inplace` 里 ✓（`filter_map` 会丢掉无类型 binder
    // ⇒ 长度对不上就**不试就地** ✓，宁可慢不可错 ✓）。
    let level_binder_srcs: Vec<(String, Expr)> = initial_binders
        .iter()
        .filter_map(|b| b.ty.as_deref().map(|t| (b.name.clone(), t.clone())))
        .collect();
    let canonical = restore_universe_levels(
        &canonical,
        defs,
        &specs_for_levels,
        prefix_src,
        options,
        &mut env,
        Some(ctx),
        &level_binder_srcs,
    );
    // 与 [`canonical_goal_with_spec`] **同一条护栏**：pp 文本是可回读的才准用。
    // 这条不是理论上的洁癖——**课程文件的闭包前缀里有 `namespace Set`**，
    // 于是 G-05 的「用了 namespace ⇒ 根目标规范化」对整门课**全程为真**，
    // 根目标（以及由它派生的每个子目标）都带着 pp 文本；而 pp 会丢掉 `Eq` 的
    // 显式类型实参（`Eq.{1} (Set α) A ∅` → `Eq A ∅`），那段文本重解析成
    // `Eq.{0} A ∅`（`A` 落进类型位）⇒ 之后每条 `exact` 都假失败，报错里两边
    // **看起来一模一样**（实测：单元② 的两条证明卡在这里）。
    if !is_rereadable(&canonical, defs) {
        return ty.clone();
    }
    keep_if_lossless(ty, canonical, defs)
}

/// 归一化**有损**时退回原 AST。
///
/// 内核 pp 会丢掉隐式实参与宇宙层级（`Eq.{1} (Set α) A B` → `Eq A B`），
/// 于是「把目标过一遍内核 pp」可能把它换成**少几个实参**的坏 AST——拿它当
/// 目标会让后面的 tactic 全错（实测：命名空间文件里 `by exact` 报
/// 「期望 `Sort(0)`，实际是 `Foo.[] $2`」）。
///
/// 判据两条：
/// 1. 常量头的**实参个数变少**就是有损（丢的只会是前导隐式实参）——**只比顶层**；
/// 2. **G-69（2026-09-30）**：① 漏掉了**嵌套**那一档 —— 记法节点在 `spine_of` 里
///    算 **1 个**实参，所以 `Set.subset (A ∩ B) A`（2 个）与 pp 形态
///    `Set.subset (Set.inter A B) A`（也是 2 个）**顶层个数相等**，护栏放行 ✗，
///    可 pp 已经把内层 `Set.inter` 的前导隐式实参省掉了 ⇒ 派生假设的类型成了
///    **丢了参数的点形式** ⇒ 后面 `exact And.left hx` 的 delta 展开错位
///    （实测：`unfold_one` 把 `Set.inter A B x` 对成 `α := A, A := B, B := x`）✗。
///    ⇒ 判据补成**逐位递归**：源级**记法节点**在 pp 形态里必须把该目标的
///    **前导隐式实参**写出来（实参个数 ≥ 操作数 + `implicit_prefix`）✓。
fn keep_if_lossless(original: &Expr, canonical: Expr, defs: &DefTable) -> Expr {
    let (_, oargs) = spine_of(original);
    let (_, cargs) = spine_of(&canonical);
    if cargs.len() < oargs.len() {
        return original.clone();
    }
    if !notation_positions_keep_implicit_prefix(original, &canonical, defs) {
        return original.clone();
    }
    canonical
}

/// 逐位比：源 AST 是**记法节点**时，pp 形态必须把它对应的目标常量应用**写全**
/// （含前导隐式实参）。见 [`keep_if_lossless`] 的判据 2。
///
/// 头名字对不上（pp 换过头）或形状不是应用链 ⇒ 不在这里判（返回 `true`，
/// 保持今天的行为 —— 只加"能判定的那一档"，绝不因为判不了就把好文件判红 ✓）。
fn notation_positions_keep_implicit_prefix(
    original: &Expr,
    canonical: &Expr,
    defs: &DefTable,
) -> bool {
    if let Expr::Notation {
        target,
        assoc,
        lhs,
        rhs,
        ..
    } = original
    {
        // 记法的**应用形态**实参表：与 `head_and_args_notation` 同口径
        // （binder 记法先补那个「域」实参）。
        let mut operands: Vec<&Expr> = Vec::new();
        if *assoc == crate::ast::NotationAssoc::Binder {
            if let Some(Expr::Lambda { binders, .. }) = rhs.as_deref() {
                if let Some(ty) = binders.first().and_then(|b| b.ty.as_deref()) {
                    operands.push(ty);
                }
            }
        }
        operands.extend(lhs.iter().map(|e| &**e));
        operands.extend(rhs.iter().map(|e| &**e));
        let (chead, cargs) = spine_of(canonical);
        let Expr::Ident { name, .. } = chead else {
            return true;
        };
        if name != target {
            return true;
        }
        let prefix = defs.get(target).map_or(0, |info| info.implicit_prefix);
        if cargs.len() < operands.len() + prefix {
            return false;
        }
        // 操作数逐位递归（右对齐：canonical 的**最后** `operands.len()` 个）。
        let offset = cargs.len() - operands.len();
        return operands
            .iter()
            .zip(&cargs[offset..])
            .all(|(o, c)| notation_positions_keep_implicit_prefix(o, c, defs));
    }
    // 普通应用链：同头时逐位递归（右对齐），把嵌套的记法也看一遍。
    let (ohead, oargs) = spine_of(original);
    let (chead, cargs) = spine_of(canonical);
    if let (Expr::Ident { name: on, .. }, Expr::Ident { name: cn, .. }) = (ohead, chead) {
        if on == cn && cargs.len() >= oargs.len() && !oargs.is_empty() {
            let offset = cargs.len() - oargs.len();
            return oargs
                .iter()
                .zip(&cargs[offset..])
                .all(|(o, c)| notation_positions_keep_implicit_prefix(o, c, defs));
        }
    }
    true
}

/// 同 [`canonical_goal_type`]，但直接吃**已经算好的 `OpenGoalSpec`**
/// （`apply` 的重试路径手上正好有一份，见 [`apply_tactic`]）。
/// 失败一律退回原 AST：绝不因为「规范化失败」把好文件判红。
#[allow(clippy::too_many_arguments)]
fn canonical_goal_with_spec<'a>(
    ty: &Expr,
    spec: &OpenGoalSpec,
    // **源 AST 的上下文 binder**（`context_binders(nodes, id)`）—— 就地路要用它
    // elaborate 望远镜；`spec.binders` 是**渲染文本**，回读不认源级记法（附十）。
    src_binders: &[Binder],
    prefix_src: &str,
    options: &CompileOptions,
    defs: &DefTable,
    ctx: &crate::compile::elab::ElabCtx<'a, '_>,
    mut env: Option<&mut crate::compile::elab::InplaceEnv<'_, 'a>>,
) -> Expr {
    // **P1-b 第二刀（第 2 步）：与 [`canonical_goal_type`] 同一条三步**
    // （命中 → 就地 → 慢路），收尾共用 `judge_render_type_finish` ✓。
    // ⚠ 就地路收**源 AST** binder（`src_binders`）：`spec.binders` 是渲染文本，
    // 回读不认源级记法（附十实测 `binder-parse` 刷屏）。
    let ty_text = render_expr(ty);
    let term = crate::judge::render_type_query(&ty_text);
    let slow = || crate::judge::judge_render_type(prefix_src, options, &spec.binders, &ty_text);
    let text = match crate::judge::inplace_by_mode() {
        crate::judge::ByMode::Shadow => {
            let inplace = env
                .as_mut()
                .and_then(|env| render_inplace_explicit(true, env, ctx, src_binders, ty));
            let slow_text = slow();
            match inplace {
                Some(pp) => {
                    let fast = crate::judge::judge_render_type_finish(&pp, 0);
                    if fast == slow_text {
                        crate::judge::stats::INPLACE_BY_SHADOW_SAME
                            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    } else {
                        crate::judge::stats::INPLACE_BY_SHADOW_DIFF
                            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                        crate::judge::stats::note_first_diff(&ty_text, &pp, &fast, &slow_text);
                    }
                }
                None => {
                    crate::judge::stats::INPLACE_BY_SHADOW_DIFF
                        .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    crate::judge::stats::note_first_diff(&ty_text, "", &None, &slow_text);
                }
            }
            slow_text
        }
        crate::judge::ByMode::Off => slow(),
        crate::judge::ByMode::On => {
            match crate::judge::judge_render_type_lookup(prefix_src, options, &spec.binders, &term)
            {
                Some(pp) => crate::judge::judge_render_type_finish(&pp, 0),
                None => {
                    let inplace = env
                        .as_mut()
                        .and_then(|env| render_inplace_explicit(true, env, ctx, src_binders, ty));
                    match inplace {
                        Some(pp) => {
                            crate::judge::judge_render_type_store(
                                prefix_src,
                                options,
                                &spec.binders,
                                &term,
                                &pp,
                            );
                            crate::judge::judge_render_type_finish(&pp, 0)
                        }
                        None => {
                            crate::judge::stats::INPLACE_BY_FALLBACK
                                .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                            slow()
                        }
                    }
                }
            }
        }
    };
    let Some(text) = text else {
        return ty.clone();
    };
    match parse_expr_text(&text) {
        // **可回读**才准用：pp 是有损的（`Eq.{1} (Set α) A B` → `Eq A B`，丢掉
        // 类型实参），而这份文本马上会被重新解析、并作为**子目标的类型**传下去
        // ——`Eq A B` 重解析成 `Eq.{0} A B`（`A` 落进类型位），内核报
        // `expected Sort(0), actual Set α`，而报错信息里两边**看起来一样**，
        // 极难查（实测：`intro h` 引入 `h : Eq A (Set.empty α)`，后面每条
        // `exact` 都假失败）。
        //
        // `is_rereadable` 放行之后还要**补层级**：裸 `Ne`/`Eq` 这类带宇宙参数的
        // 常量 pp 会省掉 `.{u}`，不补就还是错的常量应用（见
        // [`restore_universe_levels`]）。
        //
        // **顺序与 [`canonical_goal_type`] 一致：先补、再判可回读。** 反过来的话
        // pp 形态 `Eq x x`（丢了类型实参、只剩 2 个实参）会先被 `is_rereadable`
        // 拒掉，而 `restore_universe_levels` 正是负责把那个类型实参补回来的
        // ——`rfl` 在 `x = x` / `A = A` 这类记法目标上因此永远拿不到规范形态。
        Ok(canonical) => {
            // **G-29 第 5 棒**：源 AST binder 就在手边（`src_binders` ✓，正是
            // 就地路要的形状 ✓ —— 上面 777 行的注释已经写着 `spec.binders` 是
            // **渲染文本**、就地路必须收源 AST ✓）。
            let level_binder_srcs: Vec<(String, Expr)> = src_binders
                .iter()
                .filter_map(|b| b.ty.as_deref().map(|t| (b.name.clone(), t.clone())))
                .collect();
            let canonical = restore_universe_levels(
                &canonical,
                defs,
                &spec.binders,
                prefix_src,
                options,
                &mut env,
                Some(ctx),
                &level_binder_srcs,
            );
            if is_rereadable(&canonical, defs) {
                keep_if_lossless(ty, canonical, defs)
            } else {
                ty.clone()
            }
        }
        _ => ty.clone(),
    }
}

/// 这份（由内核 pp 渲染再解析回来的）文本**能不能原样读回去**。
///
/// 今天只有一条判据，但它正好是唯一会咬人的那条：**`Eq` 应用必须带齐三个
/// 实参**（类型 + 两边）。pp 会按 `BinderStyle` 省掉隐式实参，而 `Eq` 的类型
/// 参数是**显式**的——一旦丢掉，`Eq a b` 会被读成「`a` 是类型」，语义全变。
fn is_rereadable(expr: &Expr, defs: &DefTable) -> bool {
    // ③ **裸名的宇宙层级**：pp 会省掉隐式宇宙参数（`Ne.{1} (Set α) A B` → 裸
    // `Ne (Set α) A B`），裸名回读按默认 `.{0}` elaborate ⇒ 另一个常量应用。
    // **这条不在这里拒**——pp 形态还有「参数写全」的优点（源 AST 的记法操作数
    // 落进被应用的位置，G-19 就是这么来的），拒了它反而更糟。层级由
    // [`restore_universe_levels`] 在**放行之后**补回来。
    let _ = defs;
    // ② **宇宙层级必须是具体数字**：pp 会打出**宇宙变量名**（`Ne.{u}` / `Eq.{u}`），
    // 而那段文本读回来时作用域里根本没有 `u` ⇒ `level_ptr` 报
    // `unknown universe level u`（实测：`{a} ≠ ∅` 的证明就死在这儿）。
    // 具体数字（`Eq.{1}`）没有这个问题。
    if let Expr::UniverseApp { levels, .. } = expr {
        if levels.iter().any(|level| !is_concrete_level(level)) {
            return false;
        }
    }
    let (head, args) = spine_of(expr);
    // 只对**裸名** `Eq` 查元数：pp 丢掉类型实参后 `Eq a b` 会被读成「`a` 是类型」。
    // `Eq.{1} α x`（带层级的 `UniverseApp`）渲染带 `@`，是**无歧义的部分应用**，
    // 整条脊的实参个数由外层脊负责（见下面的 `Expr::App` 分支）。
    if let Expr::Ident { name, .. } = head {
        if name == "Eq" && args.len() < 3 {
            return false;
        }
    }
    match expr {
        // **只在外层脊上查一次头**：`Eq.{1} α x x` 的二元 App 链里，内层节点
        // `Eq.{1} α x`（2 个实参）若也走一遍上面的 Eq 元数检查就会被误判
        // 「丢了类型实参」——而它只是**部分应用**，整条脊其实是齐的。
        Expr::App { .. } => {
            let (head, args) = spine_of(expr);
            is_rereadable(head, defs) && args.iter().all(|a| is_rereadable(a, defs))
        }
        Expr::Lambda { body, .. } | Expr::Forall { body, .. } => is_rereadable(body, defs),
        Expr::Arrow {
            domain, codomain, ..
        } => is_rereadable(domain, defs) && is_rereadable(codomain, defs),
        Expr::Notation { lhs, rhs, .. } => {
            lhs.as_deref().is_none_or(|e| is_rereadable(e, defs))
                && rhs.as_deref().is_none_or(|e| is_rereadable(e, defs))
        }
        Expr::UniverseApp { .. } => true, // 本节点已在函数开头判过
        _ => true,
    }
}

/// 层级文本是不是**具体数字**（`1`、`2`…）。`u` / `u+1` 这类含变量名的都算否
/// ——见 [`is_rereadable`]。
pub(crate) fn is_concrete_level(level: &str) -> bool {
    !level.is_empty() && level.chars().all(|c| c.is_ascii_digit())
}

/// 把 `ty`（声明类型）与 `by` 块降级成 lambda AST。
/// `initial_binders` 是声明级 binder（`theorem f (a : A) : B := by …` 里的
/// `a`）：它们是引擎的初始上下文，类型先剥掉对应层数，`by` 从 `B` 出发；
/// 没有声明 binder 时传空切片（旧行为）。
///
/// `canonical_goal`（G-05）：文件用了 `namespace`/`open` 时为 `true`，根目标
/// 先经内核 pp 规范名化（见 [`canonical_goal_type`]）；否则零开销。
/// **记法 / 集合字面量不在这里处理**：它们只在 `apply` 的失败重试路径上按需
/// 归一化（见 `apply_tactic`），根目标保持源 AST。
#[allow(clippy::too_many_arguments)]
pub(crate) fn run_by<'a>(
    ty: &Expr,
    by: &Expr,
    initial_binders: &[Binder],
    universe: &[String],
    prefix_src: &str,
    options: &CompileOptions,
    canonical_goal: bool,
    inductives: &InductiveTable<'_>,
    defs: &DefTable,
    // **P1-b 第二刀（第 1 步，2026-09-30）**：只把"活环境 + 本次 elaborate 的
    // 上下文"传进来，给 `canonical_goal_type` 那一处用（工作单 §B 的顺序：
    // **先只接一处** → shadow + 全课程对拍 → 再铺另三处）。
    // `env == None`（开关关着）⇒ 这一档**逐字节回到今天** ✓。
    ctx: &crate::compile::elab::ElabCtx<'a, '_>,
    mut env: Option<&mut crate::compile::elab::InplaceEnv<'_, 'a>>,
) -> Result<ByOutcome, ByFailure> {
    // **乐观一趟**（0.62.0 性能）：`by` 块里的判定不逐步做，而是先记下来
    // （`judge_terms` 在批次里返回乐观的 `Match`），跑完由 `flush_batch` 把
    // **同一个前缀**的全部判定合成**一份文档**一次判完。
    //
    // 为什么这与旧行为等价（而不是"放宽判定"）：
    //   * 判定结果只在两处影响控制流——`Match` 才继续、否则报错；`assumption`
    //     是例外，它按结论**挑**哪条假设命中，所以它单独走严格通道；
    //   * 于是"这一趟里每一条判定真的都是 Match"时，乐观趟与逐条趟的**控制流
    //     逐字相同**，产物也就逐字相同；
    //   * 只要有一条不是 Match（或乐观趟自己报了别的错而判定并未全绿），就丢掉
    //     这一趟、改用逐条判定的**严格重跑**——诊断/位置/文案与改动前一致。
    // 代价：判定全绿的解答只走一遍前缀（原来每步一遍）；判定真的失败时多跑一趟，
    // 而失败通常发生在块的前几步，严格重跑也随之很短。
    // **S5**：读数按**块**清空（默认档恒空 ⇒ 与今天逐字节相同）。
    by_defer::clear_deferred();
    let scope = begin_batch();
    let mut marks: Vec<(usize, usize)> = Vec::new();
    let optimistic = run_by_inner(
        ty,
        by,
        initial_binders,
        universe,
        prefix_src,
        options,
        canonical_goal,
        inductives,
        defs,
        ctx,
        crate::compile::elab::InplaceEnv::reborrow(&mut env),
        // 乐观趟：整段按乐观通道跑（`strict_from = None` ✓）
        None,
        &mut marks,
    );
    let first_bad = flush_batch(scope);
    // 今天的路（"整段严格重跑"）：**它必须与改动前逐字相同** ⇒ 只在需要时走 ✓。
    // 它的 marks 没人看（`strict_from = None` ⇒ 整段按当前通道）⇒ 丢进一个临时槽 ✓。
    let mut marks_for_strict: Vec<(usize, usize)> = Vec::new();
    let mut strict_from_zero = || {
        run_by_inner(
            ty,
            by,
            initial_binders,
            universe,
            prefix_src,
            options,
            canonical_goal,
            inductives,
            defs,
            ctx,
            crate::compile::elab::InplaceEnv::reborrow(&mut env),
            None,
            &mut marks_for_strict,
        )
    };
    let outcome = match (optimistic, first_bad) {
        // 判定全绿 ⇒ 这一趟就是严格趟（控制流相同），直接采信。
        (Ok(outcome), None) => Ok(outcome),
        // 判定全绿但别处出错 ⇒ 这个错是真的，不必重跑（**B1**：把已跑成功的步一起交还 ✓）。
        (Err(failure), None) => Err(failure),
        // **B3（2026-10-08）**：有判定没通过 ⇒ **不必整段严格重放** ✗ ——
        // 首个非 `Match` 的判定属于**哪条 tactic**（`marks` 给的边界），
        // **从那条起**严格跑；它前面那几条的判定**已证明全是 `Match`** ⇒
        // 用**乐观通道重放**（不判、零文档走查 ✓）就够重建同一点的状态 ✓。
        //
        // 等价性：严格趟跑到第 `owner` 条时的状态 = 乐观重放到第 `owner` 条时的状态
        // （前面的判定全是 `Match` ⇒ 两条路控制流逐字相同 ✓）⇒ 尾巴用严格通道
        // ⇒ 诊断/文案/位置与"整段严格重跑"逐字相同 ✓（判据：本文件的
        // `a_failed_by_block_pays_one_batch_plus_one_resume` 与全课程 `--json` ✓）。
        (_optimistic, Some(bad_item)) => {
            // 乐观趟成功但判定翻车 ⇒ 它**不可信**；乐观趟失败 ⇒ owner ≤ 失败点 ✓
            // ⇒ 两种情况都"从 owner 起重跑"✓（`marks` 是出参 ⇒ 两种都有 ✓）。
            let owner = marks
                .iter()
                .rev()
                .find(|(_, len)| *len <= bad_item)
                .map(|(index, _)| *index);
            match owner {
                Some(k) => {
                    // **B3 的读数**（判据用）：记下"从第 k 条续跑" ✓。
                    BY_FAILURE_RESUME_FROM.store(k + 1, std::sync::atomic::Ordering::Relaxed);
                    run_by_inner(
                        ty,
                        by,
                        initial_binders,
                        universe,
                        prefix_src,
                        options,
                        canonical_goal,
                        inductives,
                        defs,
                        ctx,
                        crate::compile::elab::InplaceEnv::reborrow(&mut env),
                        Some(k),
                        &mut marks_for_strict,
                    )
                }
                // 拿不到边界（批次里一条判定都没有？）⇒ 退回今天的整段重跑 ✓。
                None => strict_from_zero(),
            }
        }
    };
    // **S5**：只有 **Ok** 才把推迟项记进读数（Err ⇒ 入口已清空 ⇒ 读数仍空 ✓）。
    outcome.inspect(|o| by_defer::set_deferred(o.deferred.clone()))
}

/// 跑一趟 `by` 块（判定走当前通道：乐观批次里 = 记录 + `Match`；否则 = 逐条判）。
#[allow(clippy::too_many_arguments)]
fn run_by_inner<'a>(
    ty: &Expr,
    by: &Expr,
    initial_binders: &[Binder],
    // 本声明的宇宙参数名（`theorem t {u} : …` 里的 `u`）。判定合成的声明必须
    // 带上它们，否则目标里的 `Sort u` / `Eq.{u}` 进内核就是「未声明宇宙变量」。
    // `example` 没有宇宙 binder，传空切片。
    universe: &[String],
    prefix_src: &str,
    options: &CompileOptions,
    canonical_goal: bool,
    inductives: &InductiveTable<'_>,
    defs: &DefTable,
    ctx: &crate::compile::elab::ElabCtx<'a, '_>,
    mut env: Option<&mut crate::compile::elab::InplaceEnv<'_, 'a>>,
    // **B3（2026-10-08）**：`Some(k)` ⇒ **前 `k` 条用乐观通道重放**（它们的判定已由
    // 第一次 flush 证明**全是 `Match`** ⇒ 重放**不判**、零文档走查 ✓），然后**从第 k 条
    // 起严格跑** ✓ —— 这就是"从失败步续跑"，不必把整段再严格重放一遍 ✗。
    // `None` ⇒ 今天那条路（整段按当前通道跑 ✓）。
    strict_from: Option<usize>,
    // **B3**：顶层每条 tactic **开跑前**的批边界 `(tactic 下标, 当时的批长)`。
    // 出参（而不是塞进 `ByFailure`）：**乐观趟成功**时调用方也要用它 ✓
    // （"乐观趟成功但有判定翻车"正是 B3 的主战场 ✓）。
    marks_out: &mut Vec<(usize, usize)>,
) -> Result<ByOutcome, ByFailure> {
    let Expr::By {
        tactics,
        span: by_span,
    } = by
    else {
        unreachable!("run_by called on non-By");
    };
    let root_ty = crate::proof::peel_pi_layers(ty, initial_binders.len()).ok_or_else(|| {
        let span = initial_binders.last().map(|b| b.span).unwrap_or(*by_span);
        ByFailure {
            error: CompileError::elab(
                ErrorKind::ElabTacticFailed,
                "internal: declared binders do not match the declaration type",
                span,
            ),
            // 还没跑任何一条 ⇒ 空 ✓（B3 的续跑边界也无从谈起 ⇒ 调用方退回整段重跑 ✓）
            steps: Vec::new(),
            extra_errors: Vec::new(),
        }
    })?;
    // G-05（设计 `docs/design/namespace-open.md` §4.6）：文件用了 namespace/open
    // 时，根目标先过一遍内核 pp —— `apply` 的 `unify_spine` 是**文本**对齐
    // （codomain 来自内核 pp、目标来自源 AST），源里的短名 `mem` 与内核的
    // `A.mem` 文本不同，会让 `apply` 假报不匹配。`canonical_goal == false`
    // （没碰 namespace 的文件）时这一步完全跳过：零额外开销、行为逐字不变。
    //
    // **记法 / 集合字面量不走这里**：它们只在 `apply` 的失败重试路径上按需
    // 归一化（见 [`apply_tactic`]）——根目标保持源 AST，`rfl`/`match` 这些
    // **要读目标结构**的 tactic 才不会被内核 pp 的「丢隐式实参」打坏
    // （实测：把根目标归一化会让 `rfl` 在 `Eq.{1} (Set α) (Aᶜ) …` 上报
    // 「`rfl` 需要一个 `Eq`/`Iff` 形状的目标」——pp 丢掉了 `Eq` 的类型实参）。
    let root_ty = if canonical_goal {
        canonical_goal_type(
            &root_ty,
            initial_binders,
            prefix_src,
            options,
            defs,
            ctx,
            crate::compile::elab::InplaceEnv::reborrow(&mut env),
        )
    } else {
        root_ty
    };
    let mut nodes: Vec<GoalNode> = Vec::new();
    let mut worklist: Vec<usize> = Vec::new();
    let mut steps: Vec<ByStep> = Vec::new();
    // **A1**：装配时记下"哪些 span 上的洞是**未闭合目标**"（= tactic 位）——见
    // [`ByOutcome::tactic_holes`]。嵌套 `have := by …` / `cases` 臂体里的洞由
    // `run_tactics` 一路带出来（它们同样是 tactic 位 ✓）。
    let mut tactic_holes: Vec<Span> = Vec::new();
    let mut redundant_sorry: Vec<Span> = Vec::new();
    // **S5**：本趟收下的推迟项（`assemble` 之后按"节点是否仍开着"过滤 ✓）。
    let mut deferred: Vec<by_defer::DeferredTactic> = Vec::new();

    // **r22**：留一份**初始根目标**给失败后的探针（`nodes[0].ty` 到那时可能已被
    // `intro`/`apply` 改过 ⇒ 拿它重放会从错的地方起步 ✗）。一次克隆 / 一条声明 ✓。
    let probe_root_ty = root_ty.clone();
    // 根目标 = 声明类型（先剥掉声明 binder）；声明 binder 进初始上下文。
    nodes.push(GoalNode {
        ty: root_ty,
        intros: initial_binders.to_vec(),
        parent: None,
        kind: NodeKind::Hole,
        layer: None,
    });
    worklist.push(0);

    // **B3**：乐观重放前 `k` 条（批次**直接丢弃** —— 不判 ✓），再严格跑尾巴。
    if let Some(k) = strict_from {
        let head = &tactics[..k.min(tactics.len())];
        if !head.is_empty() {
            let scope = crate::judge::begin_batch();
            let replayed = run_tactics(
                head,
                &mut nodes,
                &mut worklist,
                &mut steps,
                None,
                universe,
                prefix_src,
                options,
                inductives,
                defs,
                ctx,
                crate::compile::elab::InplaceEnv::reborrow(&mut env),
                &mut tactic_holes,
                &mut redundant_sorry,
                Some(&mut deferred),
            );
            drop(scope); // 丢弃批次：这批判定**已知全 Match**（调用方的 flush 证明过 ✓）
            if let Err(error) = replayed {
                // 重放里失败 ⇒ 与严格趟同点失败（判定全 Match ⇒ 控制流相同 ✓）
                let extra_errors = marks_out
                    .last()
                    .map(|(index, _)| {
                        crate::by_probe::collect_remaining_tactic_errors(
                            tactics,
                            *index,
                            &probe_root_ty,
                            initial_binders,
                            universe,
                            prefix_src,
                            options,
                            inductives,
                            defs,
                            ctx,
                        )
                    })
                    .unwrap_or_default();
                return Err(ByFailure {
                    error,
                    steps,
                    extra_errors,
                });
            }
        }
    }
    let tail: &[Tactic] = match strict_from {
        Some(k) => &tactics[k.min(tactics.len())..],
        None => tactics,
    };
    if let Err(error) = run_tactics(
        tail,
        &mut nodes,
        &mut worklist,
        &mut steps,
        Some(marks_out),
        universe,
        prefix_src,
        options,
        inductives,
        defs,
        ctx,
        env,
        &mut tactic_holes,
        &mut redundant_sorry,
        Some(&mut deferred),
    ) {
        // **B1**：`?` 会把已累积的 `steps` 整份丢掉 ✗ ⇒ 显式交还（失败那条不在里面 ✓）。
        // **B3**：连**引擎状态**（节点图/待解队列）与**批边界**一起交还 ⇒ 严格续跑 ✓。
        // **r22**：`marks_out` 里最后一条 mark 就是**失败那条 tactic** 的下标
        // （每条 tactic **开跑前**记一格 ✓）；`strict_from = Some(k)` 时下标是
        // **尾巴内**的相对值 ⇒ 加回 `k` 才是绝对下标 ✓（重放那段的 mark 在前面、
        // 下标从 0 起，`last()` 只会取到尾巴那条 ✓）。
        let offset = strict_from.unwrap_or(0);
        let extra_errors = marks_out
            .last()
            .map(|(index, _)| {
                crate::by_probe::collect_remaining_tactic_errors(
                    tactics,
                    offset + *index,
                    &probe_root_ty,
                    initial_binders,
                    universe,
                    prefix_src,
                    options,
                    inductives,
                    defs,
                    ctx,
                )
            })
            .unwrap_or_default();
        return Err(ByFailure {
            error,
            steps,
            extra_errors,
        });
    }
    let expr = assemble(&nodes, 0, hole_span(tactics, *by_span), &mut tactic_holes);
    // **S5**：只留**仍然开着**的目标 —— 后面的 tactic 把该节点补上了 ⇒ 这次推迟已兑现。
    let deferred = by_defer::retain_open(deferred, |n| matches!(nodes[n].kind, NodeKind::Hole));
    Ok(ByOutcome {
        expr,
        steps,
        tactic_holes,
        redundant_sorry,
        deferred,
    })
}

/// 跑一串 tactic（`by` 块的主循环，`cases` 的臂体递归复用它）。
#[allow(clippy::too_many_arguments)]
pub(crate) fn run_tactics<'a>(
    tactics: &[Tactic],
    nodes: &mut Vec<GoalNode>,
    worklist: &mut Vec<usize>,
    steps: &mut Vec<ByStep>,
    // **B3**：顶层调用传 `Some` ⇒ 每条 tactic **开跑前**记一格
    // `(tactic 下标, 当时的批长)`；**嵌套**调用（`have := by …` / `cases … with`）
    // 传 `None` —— 它们记录的判定属于**外层那条 tactic** ✓。
    mut marks: Option<&mut Vec<(usize, usize)>>,
    universe: &[String],
    prefix_src: &str,
    options: &CompileOptions,
    inductives: &InductiveTable<'_>,
    defs: &DefTable,
    ctx: &crate::compile::elab::ElabCtx<'a, '_>,
    mut env: Option<&mut crate::compile::elab::InplaceEnv<'_, 'a>>,
    // **A1**：装配出来的**未闭合目标**（tactic 位洞）的 span 出口 —— 嵌套
    // `have := by …` 的装配也往这里记（那同样是一个 tactic 位 ✓）。
    tactic_holes: &mut Vec<Span>,
    redundant_sorry: &mut Vec<Span>,
    // **S5**：`Some` ⇒ 这一串里允许**推迟**（只有顶层 `by` 与它的嵌套块传 `Some` ✓）。
    mut defer: by_defer::DeferSink<'_>,
) -> Result<(), CompileError> {
    for (index, tactic) in tactics.iter().enumerate() {
        if let Some(marks) = marks.as_deref_mut() {
            marks.push((index, crate::judge::batch_len()));
        }
        // 当前要解的目标 = worklist 末尾。
        let Some(&cur) = worklist.last() else {
            if matches!(tactic, Tactic::Sorry { .. }) {
                let span = tactic.span();
                if !redundant_sorry.contains(&span) {
                    redundant_sorry.push(span);
                }
                continue;
            }
            return Err(tactic_error("by 块里没有待解目标", tactic.span()));
        };
        match tactic {
            Tactic::Intro { names, span } => {
                // `intro a b c`：逐个名字剥一层（语义 = 连续写多个 `intro`）。
                for name in names {
                    // 先按**源 AST** 剥（零额外开销，绝大多数目标都在这儿解决）。
                    let body = match crate::spine::peel_pi(&nodes[cur].ty) {
                        Some(pi) => pi,
                        // 剥不动 ⇒ 头是 **def**（`A ⊆ B` 的 `Set.subset`、`¬ A` 的
                        // `Not`）。这时**先换用内核 pp 的规范形态**再剥：
                        //
                        // 源级 delta 展开（`unfold_head_once`）把操作数**原样**代进
                        // 定义体，于是记法操作数会落进「被应用」的位置——`∅ ⊆ A`
                        // 展开成 `forall (x : α), ∅ x -> A x`，而 `∅` 是**零元**
                        // 记法（`Set.empty` 需要前导 `α`），回读时补不出参数
                        // （台账 **G-19** / 设计 X14：课程 227 处 `Set.empty` 几乎
                        // 全在此形状）。内核 pp 出来的形态是**点名 + 参数写全**的
                        // `Set.subset α (Set.empty α) A`，展开后 `(Set.empty α) x`
                        // 回读无碍。
                        //
                        // `canonical_goal_with_spec` 失败一律退回原 AST，并且
                        // `keep_if_lossless` 挡住「pp 丢隐式实参」那一档 ⇒ 不会
                        // 因为归一化把好文件判红。归一化后仍剥不动才报错。
                        None => {
                            let spec = spec_of(nodes, cur, universe);
                            let src_binders = context_binders(nodes, cur);
                            let canonical = canonical_goal_with_spec(
                                &nodes[cur].ty,
                                &spec,
                                &src_binders,
                                prefix_src,
                                options,
                                defs,
                                ctx,
                                crate::compile::elab::InplaceEnv::reborrow(&mut env),
                            );
                            // 层级提示按**各自要展开的那个表达式**算：源 AST 是
                            // 记法节点（`{a} ≠ ∅`）、规范形态是点名（`Ne …`），
                            // 两条路的操作数不同但必须解出同一个 `u`。
                            let canonical_hint =
                                level_hint_of(&canonical, defs, &spec.binders, prefix_src, options);
                            let source_hint = level_hint_of(
                                &nodes[cur].ty,
                                defs,
                                &spec.binders,
                                prefix_src,
                                options,
                            );
                            peel_pi_delta_deep(
                                &canonical,
                                defs,
                                &spec.binders,
                                prefix_src,
                                options,
                                4,
                            )
                            .or_else(|| {
                                peel_pi_delta_deep(
                                    &nodes[cur].ty,
                                    defs,
                                    &spec.binders,
                                    prefix_src,
                                    options,
                                    4,
                                )
                            })
                            .or_else(|| {
                                peel_pi_delta(&canonical, defs, canonical_hint.as_deref())
                            })
                            .or_else(|| {
                                peel_pi_delta(&nodes[cur].ty, defs, source_hint.as_deref())
                            })
                                .ok_or_else(|| {
                                    tactic_error(
                                        "`intro` 需要一个函数目标（… -> … 或 forall …），当前目标不是函数",
                                        *span,
                                    )
                                })?
                        }
                    };
                    // **改名**：余下的体引用的是**源/定义里的 binder 名**
                    // （`Set.subset` 的体是 `forall (x : α), A x -> B x`），而
                    // 学习者写的名字可能不同（`intro y`）。不改名的话目标里留着
                    // 悬空的 `x`，后面每条 tactic 都报 `unknown identifier x`
                    // ——报错点离根因很远（R2 实测，子代理报的 H5）。
                    // `peel_pi` 对 Arrow 给空名 ⇒ 不需要改。
                    let rest = if body.name.is_empty() || body.name == *name {
                        body.body
                    } else {
                        crate::spine::rename_free(&body.body, &body.name, name)
                    };
                    let binder = Binder {
                        name: name.clone(),
                        ty: Some(Box::new(body.domain)),
                        style: BinderKind::Explicit,
                        span: *span,
                    };
                    nodes[cur].intros.push(binder);
                    nodes[cur].ty = rest;
                }
            }
            Tactic::Exact { expr, span } => {
                exact_tactic(
                    expr,
                    *span,
                    nodes,
                    worklist,
                    universe,
                    prefix_src,
                    options,
                    defs,
                    defer.as_deref_mut(),
                )?;
            }
            // `have h : T := t`（L3.6）：**目标不变**，上下文里多一条 `h : T`。
            // 降低成 `(fun (h : T) => <rest>) t`（见 `NodeKind::Have`）。
            Tactic::Have {
                name,
                ty,
                value,
                span,
            } => {
                // ① 先算**值**。两种写法：项，或嵌套 `by` 块。
                //
                // ⚠️ **顺序要紧**：值必须在 `cur.kind` 变成 `Have` **之前**算完
                // ——否则 `context_binders` 会把 `h` 也算进它自己的上下文
                // （自己证明自己）。嵌套块的目标节点挂在 `cur` 下面，所以它
                // 天然看得见外层上下文，而看不见还没引入的 `h`。
                let value_expr = match value {
                    HaveValue::Term(expr) => expr.clone(),
                    HaveValue::By(tactics) => {
                        let id = nodes.len();
                        nodes.push(GoalNode {
                            ty: ty.clone(),
                            intros: Vec::new(),
                            parent: Some(cur),
                            kind: NodeKind::Hole,
                            layer: None,
                        });
                        let base = worklist.len();
                        worklist.push(id);
                        run_tactics(
                            tactics,
                            nodes,
                            worklist,
                            steps,
                            // **B3**：嵌套（`have := by …`）⇒ 不记边界（判定属于外层 ✓）
                            None,
                            universe,
                            prefix_src,
                            options,
                            inductives,
                            defs,
                            ctx,
                            crate::compile::elab::InplaceEnv::reborrow(&mut env),
                            tactic_holes,
                            redundant_sorry,
                            defer.as_deref_mut(),
                        )?;
                        worklist.truncate(base);
                        assemble(nodes, id, *span, tactic_holes)
                    }
                };
                // ② **立刻判一次** `value : T`。判定用一份「目标换成 T」的规格
                // （`spec_of` 给的是当前目标，不是 `have` 的类型）。
                // 为什么现在就判：错误要报在 `have` 这一行，而不是等整个证明
                // 组装完由内核在应用处报一个位置很远的错。
                let mut spec = spec_of(nodes, cur, universe);
                spec.ty = render_expr(ty);
                let term = render_expr(&value_expr);
                match judge_terms(prefix_src, options, &spec, &[term.as_str()])
                    .into_iter()
                    .next()
                {
                    Some(Judgement::Match) => {}
                    Some(Judgement::Mismatch {
                        expected,
                        actual,
                        kind,
                    }) => {
                        let (message, unfed) = mismatch_message(
                            &format!("`have {name}` 的值类型不匹配"),
                            &display_expr(prefix_src, ty),
                            &term,
                            &spec,
                            prefix_src,
                            options,
                            explicit_pi_layers(ty) > 0,
                        );
                        // **G-21**：与 `exact` 同款现场（值、`have` 的书写类型、
                        // 上下文假设的书写类型）——`have h : mymem a A := …` 是同一个
                        // 根因的另一种写法。
                        let note = omitted_argument_note(
                            defs,
                            std::iter::once(&value_expr)
                                .chain(std::iter::once(ty))
                                .chain(std::iter::once(&nodes[cur].ty))
                                .chain(
                                    context_binders(nodes, cur)
                                        .iter()
                                        .filter_map(|b| b.ty.as_deref()),
                                ),
                        );
                        return Err(mismatch_error(
                            kind,
                            message,
                            &expected,
                            &actual,
                            note,
                            short_application_here(defs, &value_expr).or(unfed),
                            *span,
                        ));
                    }
                    Some(Judgement::Error { message, kind, .. }) => {
                        return Err(CompileError::from_judgement(
                            kind,
                            format!("`have {name}` 判定失败：{message}"),
                            *span,
                        ));
                    }
                    None => unreachable!("judge_terms returns one judgement per term"),
                }
                // ③ 把 `cur` 变成 `Have`，新目标节点接手继续解。
                let body = nodes.len();
                nodes.push(GoalNode {
                    ty: nodes[cur].ty.clone(),
                    intros: Vec::new(),
                    parent: Some(cur),
                    kind: NodeKind::Hole,
                    layer: None,
                });
                nodes[cur].kind = NodeKind::Have {
                    name: name.clone(),
                    ty: ty.clone(),
                    value: value_expr,
                    body,
                };
                worklist.pop();
                worklist.push(body);
            }
            // 以下五个（L3.2/L3.3/L3.4/L3.7）都建立在既有机械上：
            // `constructor`/`left`/`right`/`use` 是 `apply <构造子>` 的糖，
            // `exfalso` 是「换目标 + 组装时套 `False.elim`」。
            Tactic::Constructor { span } => {
                ctor_tactic(
                    0,
                    "constructor",
                    *span,
                    nodes,
                    worklist,
                    universe,
                    prefix_src,
                    options,
                    inductives,
                    defs,
                    ctx,
                    crate::compile::elab::InplaceEnv::reborrow(&mut env),
                )?;
            }
            Tactic::Left { span } => {
                ctor_tactic(
                    0,
                    "left",
                    *span,
                    nodes,
                    worklist,
                    universe,
                    prefix_src,
                    options,
                    inductives,
                    defs,
                    ctx,
                    crate::compile::elab::InplaceEnv::reborrow(&mut env),
                )?;
            }
            Tactic::Right { span } => {
                ctor_tactic(
                    1,
                    "right",
                    *span,
                    nodes,
                    worklist,
                    universe,
                    prefix_src,
                    options,
                    inductives,
                    defs,
                    ctx,
                    crate::compile::elab::InplaceEnv::reborrow(&mut env),
                )?;
            }
            Tactic::Use { expr, span } => {
                // `use w` = `apply <唯一构造子>` + 立刻把**第一个子目标**
                // （证人位）用 `exact w` 交出去。
                ctor_tactic(
                    0,
                    "use",
                    *span,
                    nodes,
                    worklist,
                    universe,
                    prefix_src,
                    options,
                    inductives,
                    defs,
                    ctx,
                    crate::compile::elab::InplaceEnv::reborrow(&mut env),
                )?;
                exact_tactic(
                    expr, *span, nodes, worklist, universe, prefix_src, options, defs, None,
                )?;
            }
            Tactic::Exfalso { span } => {
                // 目标换成 `False`，另开一个节点；当前节点改成
                // `False.elim <原目标> <False 的证明>`，组装时自然套上。
                let goal_ty = nodes[cur].ty.clone();
                let id = nodes.len();
                nodes.push(GoalNode {
                    ty: Expr::Ident {
                        name: "False".to_string(),
                        span: *span,
                    },
                    intros: Vec::new(),
                    parent: Some(cur),
                    kind: NodeKind::Hole,
                    layer: None,
                });
                nodes[cur].kind = NodeKind::Apply {
                    f: Expr::Ident {
                        name: "False.elim".to_string(),
                        span: *span,
                    },
                    args: vec![
                        ApplyArg::TypeParam(goal_ty),
                        ApplyArg::SubGoal {
                            node: id,
                            ty: Expr::Ident {
                                name: "False".to_string(),
                                span: *span,
                            },
                        },
                    ],
                    // `@` 形态：两个 arg = `False.elim` 的整条望远镜 ⇒ 不标会被严格档拒 ✗
                    explicit: true,
                };
                worklist.push(id);
            }
            Tactic::Assumption { span } => {
                let names: Vec<String> = context_binders(nodes, cur)
                    .iter()
                    .rev()
                    .map(|b| b.name.clone())
                    .collect();
                let refs: Vec<&str> = names.iter().map(|s| s.as_str()).collect();
                // **严格通道**：`assumption` 要按结论**挑**哪条假设命中（不是
                // "通过/报错"二选一），乐观批次给不出这个信息。
                //
                // `js` 是**一条候选一个判定**（与 `refs` 同序 = 最新优先）⇒ 取
                // **第一个命中**的候选：与 Lean 4（本机
                // `~/Documents/lean/lean4/src/Lean/Meta/Tactic/Assumption.lean:17-25`
                // 的 `findLocalDeclWithType?`）对齐 ——「最新优先、**搜遍全部**、
                // 取第一个 defeq 命中」✓。
                // ⚠ **G-110**：`judge_strict` 曾经返回 `Option<Judgement>`（把候选
                // 判定列表**塌缩成至多一个**）⇒ `position` 只可能返回 `0` ⇒ 永远只
                // 挑 `names[0]` = 最新那条假设，后面的假设一概够不到 ✗。
                let js = judge_strict(prefix_src, options, nodes, worklist, cur, universe, &refs);
                let matched = if assumption_first_only() {
                    // 逃生门档（`SOKO_ASSUMPTION_FIRST_ONLY=1`）= G-110 的塌缩行为，
                    // 只用于**反向验证**（关掉新闸 ⇒ 复现件必须重新判红）。
                    js.first()
                        .filter(|j| matches!(j, Judgement::Match))
                        .map(|_| names[0].clone())
                } else {
                    js.iter()
                        .position(|j| matches!(j, Judgement::Match))
                        .map(|i| names[i].clone())
                };
                match matched {
                    Some(name) => {
                        let e = Expr::Ident { name, span: *span };
                        nodes[cur].kind = NodeKind::Closed(e.clone());
                        worklist.pop();
                        propagate_closed_layer(nodes, cur, &e);
                    }
                    None => {
                        return Err(CompileError::elab(
                            ErrorKind::ElabTacticFailed,
                            "`assumption` 没有找到类型与目标一致的假设",
                            *span,
                        ));
                    }
                }
            }
            Tactic::Rfl { span } => {
                // 目标头是**记法**（`a = b` 是 `Notation{target:"Eq"}`，不是 `Eq`
                // 应用节点）时，源 AST 认不出 `Eq α x y` ⇒ 退回内核 pp 的规范形态
                // （`canonical_goal_with_spec` 会把 `Eq` 丢掉的类型/宇宙实参
                // `restore_universe_levels` 补回来）。判据仍然是内核判定，
                // 归一化失败也一律退回原 AST（绝不因为 rfl 把好文件判红）。
                // `Iff` 头（`A ↔ B` / `Iff A B`）在 [`rfl_candidate`] 里直接认，
                // 不走这条归一化（候选 `Iff.rfl` 不需要补隐式实参）。
                //
                // **第 1..=4 轮（2026-10-11 用户实测）**：目标是 `a ∈ ({a})` 时，
                // 上面两条都答不上来 —— 它**定义上**就是 `a = a`，但源 AST 与内核
                // pp 的头都是 `Set.mem`。**Lean 4 对照**（本机
                // `~/Documents/lean/lean4`，`MVarId.applyRfl` =
                // `src/Lean/Meta/Tactic/Rfl.lean`）：`let t ← whnfR <|← goal.getType`
                // ⇒ **先把目标类型 weak-head 归约**、再 `isDefEq lhs rhs`、最后
                // `goal.assign (mkApp2 (mkConst ``Eq.refl us) α lhs)` —— 真 Lean 里
                // 这段代码**不用改写就过**（`Init/Tactics.lean:427` 的
                // `rfl => apply_rfl`）✓。
                //
                // 我们**没有内核 whnf 的公开入口** ⇒ 用**源级多轮展开逼近 whnf**
                // （`unfold_head_deep`，与 G-109 的 `apply` 修复**同一份机械**：
                // `Set.mem` → `Set.singleton` → beta 才到 `a = a`）。判定仍在内核
                // （候选照旧交 `judge` 终审）⇒ 只多"往哪个形状上看"的能力，
                // **零假绿面**（形状猜错 ⇒ 内核照样判红）✓。
                //
                // ⚠ **只在既有两条都失败后才走**（失败路径）⇒ 今天能过的 `rfl`
                // 逐字节不变 ✓；展开形态的头不是 `Eq`/`Iff` 时**不花**那次内核 pp
                // （便宜的形状闸，见下）✓。
                let mut found = rfl_candidate(&nodes[cur].ty);
                if found.is_none() {
                    let spec = spec_of(nodes, cur, universe);
                    let src_binders = context_binders(nodes, cur);
                    let mut canonical_of = |goal: &Expr| {
                        let canonical = canonical_goal_with_spec(
                            goal,
                            &spec,
                            &src_binders,
                            prefix_src,
                            options,
                            defs,
                            ctx,
                            crate::compile::elab::InplaceEnv::reborrow(&mut env),
                        );
                        rfl_candidate(&canonical)
                    };
                    found = canonical_of(&nodes[cur].ty);
                    if found.is_none() {
                        for unfolded in unfold_head_deep(
                            &nodes[cur].ty,
                            defs,
                            &spec.binders,
                            prefix_src,
                            options,
                            4,
                        ) {
                            // 便宜的形状闸：展开形态的头**不是** `Eq`/`Iff` ⇒
                            // 内核 pp 那一趟必然也答不上来 ⇒ 不值得花（`rfl` 失败
                            // 是常见路径，别把它的代价放大 4 倍 ✗）。
                            if !matches!(goal_head_name(&unfolded), Some("Eq") | Some("Iff")) {
                                continue;
                            }
                            found = rfl_candidate(&unfolded).or_else(|| canonical_of(&unfolded));
                            if found.is_some() {
                                break;
                            }
                        }
                    }
                }
                let Some((candidate, closed)) = found else {
                    // **错误文案要指出出路**（只说「需要 Eq」是死胡同 ✗）：
                    // `rfl` 今天认 `Eq` 与 `Iff` 两种头，且 `Iff` 只在两边
                    // 定义上相等时过 —— 目标是 `↔` 而两边不等时，出路是
                    // `constructor`（分别证两个方向）。
                    return Err(CompileError::elab(
                        ErrorKind::ElabTacticFailed,
                        format!(
                            "`rfl` 需要目标是 `Eq α x y` 或 `Iff A B` 形状（`Iff` 只在两边定义上相等时过）；当前目标是 `{}`。目标是 `↔` 时可先 `constructor` 再分别证两个方向",
                            display_expr(prefix_src, &nodes[cur].ty)
                        ),
                        *span,
                    ));
                };
                let j = judge(
                    prefix_src,
                    options,
                    nodes,
                    worklist,
                    cur,
                    universe,
                    &[candidate.as_str()],
                );
                match j.into_iter().next() {
                    Some(Judgement::Match) => {
                        nodes[cur].kind = NodeKind::Closed(closed.clone());
                        worklist.pop();
                        propagate_closed_layer(nodes, cur, &closed);
                    }
                    Some(Judgement::Mismatch {
                        expected, actual, ..
                    }) => {
                        return Err(CompileError::elab(
                            ErrorKind::ElabTacticFailed,
                            format!(
                                "`rfl` 判定失败：两边不相等（期望 `{expected}`，实际 `{actual}`）"
                            ),
                            *span,
                        ));
                    }
                    Some(Judgement::Error { message, kind, .. }) => {
                        return Err(CompileError::from_judgement(
                            kind,
                            format!("`rfl` 判定失败：{message}"),
                            *span,
                        ));
                    }
                    None => unreachable!(),
                }
            }
            Tactic::Unfold { names, at, span } => {
                // **Lean 4 对照**（本机 `~/Documents/lean/lean4`）：`unfold Foo Bar`
                // （`Init/Tactics.lean:802` + `Lean/Elab/Tactic/Unfold.lean`）把目标里
                // **每一处**这些常量展开出来（非递归 `def` 走 `deltaExpand` + beta，
                // `Lean/Meta/Tactic/Unfold.lean`）；某个名字**一处都没展开** ⇒ 当场报
                // 那个名字（`did not unfold 'X'`）——不静默 ✓。
                //
                // 本语言在**源级**做同一件事（`spine::unfold_named_in`，认记法/糖的头），
                // 并且**逐个名字**报错（与 Lean 同口径 ✓）。
                //
                // ⚠ **展开结果必须过内核才提交**：源级展开是"按名字对齐实参"的近似
                // （`UnfoldAlign` 三种读法：源形态 / 旧写法 / pp 形态），读法选错会
                // 展开出一个**错的目标** ✗ —— 那种错误绝不能静默提交（用户看到的目标
                // 会变成胡说八道，报错落在后面几条 tactic 上、离根因很远）。所以每个
                // 候选都要先问内核「它与原目标**定义相等**吗」（`judge_terms` 的同一份
                // 判等，见 [`goal_rewrite_is_defeq`]），过了才提交；全不过 ⇒ 报错 ✓。
                //
                // `at h`（2026-10-11 收掉最后一条子集边界）：改**点名假设的类型**
                // （Lean 的 `location` 子集，`at *` 要 `*` token、本语言没有 ⇒ 白纸
                // 黑字写在 `reference/tactics/unfold.md` ✓）。**验收判据不同**：
                // 目标那条问"展开后的目标能不能被原来那个洞证出来"；假设这条问
                // **"假设 `h` 自己能不能证明展开后的类型"** —— 能 ⇒ 新旧类型定义
                // 相等 ✓（走 `judge_terms` 的同一份判等，与 `exact h` 同一条路 ✓）。
                if let crate::ast::UnfoldAt::Hyps(hyps) = at {
                    for (hyp, hyp_span) in hyps {
                        let Some(target) = find_binder(nodes, Some(cur), hyp) else {
                            return Err(tactic_error(
                                format!(
                                    "`unfold` … `at {hyp}`：当前上下文里没有假设 `{hyp}`（名字写错了？）"
                                ),
                                *hyp_span,
                            ));
                        };
                        let old_ty = match target {
                            BinderRef::Intro(owner, slot) => nodes[owner].intros[slot].ty.clone(),
                            BinderRef::Have(owner) => match &nodes[owner].kind {
                                NodeKind::Have { ty, .. } => Some(Box::new(ty.clone())),
                                _ => None,
                            },
                        };
                        let Some(old_ty) = old_ty.map(|ty| *ty) else {
                            return Err(tactic_error(
                                format!("`unfold` … `at {hyp}`：这个假设没有类型标注"),
                                *hyp_span,
                            ));
                        };
                        let spec = spec_of(nodes, cur, universe);
                        let hint = level_hint_of(&old_ty, defs, &spec.binders, prefix_src, options);
                        let mut next = old_ty.clone();
                        for (name, _) in names {
                            let one = vec![name.clone()];
                            let mut committed = None;
                            for mode in [
                                crate::spine::UnfoldAlign::Short,
                                crate::spine::UnfoldAlign::Old,
                            ] {
                                let Some(candidate) = crate::spine::unfold_named_in(
                                    &next,
                                    &one,
                                    defs,
                                    hint.as_deref(),
                                    mode,
                                    16,
                                ) else {
                                    continue;
                                };
                                if hyp_rewrite_is_defeq(
                                    &spec,
                                    &crate::proof::render_atom(&candidate),
                                    hyp,
                                    prefix_src,
                                    options,
                                ) {
                                    committed = Some(candidate);
                                    break;
                                }
                            }
                            let Some(ok) = committed else {
                                return Err(tactic_error(
                                    format!(
                                        "`unfold` 没有展开 `{name}`：它在假设 `{hyp}` 的类型里没有出现\
                                         （或这一处展不动），当前类型是 `{}`",
                                        display_expr(prefix_src, &next)
                                    ),
                                    *span,
                                ));
                            };
                            next = ok;
                        }
                        match target {
                            BinderRef::Intro(owner, slot) => {
                                nodes[owner].intros[slot].ty = Some(Box::new(next));
                            }
                            BinderRef::Have(owner) => {
                                if let NodeKind::Have { ty, .. } = &mut nodes[owner].kind {
                                    *ty = next;
                                }
                            }
                        }
                    }
                } else {
                    for (name, _) in names {
                        let one = vec![name.clone()];
                        let spec = spec_of(nodes, cur, universe);
                        let hint =
                            level_hint_of(&nodes[cur].ty, defs, &spec.binders, prefix_src, options);
                        // 读法顺序：**先源形态**（`Short`，绝大多数目标），再**旧写法**
                        // （前导隐式实参也写出来：`Set.mem α a A`）——静态分不开 ⇒ 两种都
                        // 试，但**验过才算数** ✓（与 `unfold_to_inductive` 的纪律一致）。
                        let mut committed = None;
                        for mode in [
                            crate::spine::UnfoldAlign::Short,
                            crate::spine::UnfoldAlign::Old,
                        ] {
                            let Some(candidate) = crate::spine::unfold_named_in(
                                &nodes[cur].ty,
                                &one,
                                defs,
                                hint.as_deref(),
                                mode,
                                16,
                            ) else {
                                continue;
                            };
                            // 判定查询文本走**显示层唯一接口**（`display_expr` = 折记法的
                            // `render_expr` + 前缀记法表）⇒ 与 `judge` 稍后解析它用的是
                            // **同一张表** ✓，也满足 `audit-notation-paths.py` 的守卫 ✓。
                            // 判定查询文本用 [`crate::proof::render_atom`]（**忠实渲染** +
                            // 复合式补括号）—— 与 `rfl_candidate` 的候选文本同源 ✓。
                            // ⚠ **不许用 `display_expr`/`DisplayNotations::render`**：它们会
                            // **折记法**，而这里是**判定输入**（`({a}) a` 会被折成 `{a}` ⇒
                            // 语义都变了 ✗ —— 2026-10-11 实测踩到，由判据当场逮住 ✓）。
                            // `render_atom` 不是 `audit-notation-paths.py` 的绕过形式 ✓。
                            if goal_rewrite_is_defeq(
                                &spec,
                                &crate::proof::render_atom(&candidate),
                                prefix_src,
                                options,
                            ) {
                                committed = Some(candidate);
                                break;
                            }
                        }
                        let Some(next) = committed else {
                            return Err(tactic_error(
                            format!(
                                "`unfold` 没有展开 `{name}`：它在当前目标里没有出现（或这一处展不动）。\
                                 要展开的常量用**点名写法**写出来（`Set.mem`、`Set.singleton`），\
                                 当前目标是 `{}`",
                                display_expr(prefix_src, &nodes[cur].ty)
                            ),
                            *span,
                        ));
                        };
                        // 目标换成展开形态：**证明项一个字不动** —— 新目标与旧目标定义
                        // 相等（上面刚由内核验过），最终声明仍由内核对着**原始陈述**重查 ✓。
                        nodes[cur].ty = next;
                    }
                }
            }
            Tactic::Apply { expr, span } => {
                apply_tactic(
                    expr,
                    *span,
                    nodes,
                    worklist,
                    universe,
                    prefix_src,
                    options,
                    defs,
                    ctx,
                    crate::compile::elab::InplaceEnv::reborrow(&mut env),
                    defer.as_deref_mut(),
                )?;
            }
            Tactic::Cases { expr, arms, span } => {
                cases_tactic(
                    expr,
                    arms,
                    *span,
                    nodes,
                    worklist,
                    steps,
                    universe,
                    prefix_src,
                    options,
                    inductives,
                    defs,
                    ctx,
                    crate::compile::elab::InplaceEnv::reborrow(&mut env),
                    tactic_holes,
                    redundant_sorry,
                    defer.as_deref_mut(),
                )?;
            }
            Tactic::Bullet { tactics, span } => {
                let cur = *worklist
                    .last()
                    .ok_or_else(|| tactic_error("by 块里没有待解目标", *span))?;
                // `·` 的步进 = 进入聚焦（hover 看到聚焦目标，不是块后的外层剩余）。
                steps.push(ByStep {
                    span: *span,
                    goals: vec![ByGoal {
                        ty: crate::apply_probe::render_goal(&nodes[cur].ty, ctx.notations),
                        binders: context_binders(nodes, cur),
                    }],
                });
                let mut inner = vec![cur];
                run_tactics(
                    tactics,
                    nodes,
                    &mut inner,
                    steps,
                    None,
                    universe,
                    prefix_src,
                    options,
                    inductives,
                    defs,
                    ctx,
                    crate::compile::elab::InplaceEnv::reborrow(&mut env),
                    tactic_holes,
                    redundant_sorry,
                    defer.as_deref_mut(),
                )?;
                if !inner.is_empty() {
                    // Lean closeUsingOrAdmit：没证完就 admit（sorry span 优先）。
                    let hole = crate::apply_probe::direct_sorry_span(tactics).unwrap_or(*span);
                    nodes[cur].kind = NodeKind::Closed(Expr::Hole { span: hole });
                    tactic_holes.push(hole);
                }
                worklist.retain(|&x| x != cur);
                // **块结束态**（2026-11-03 用户实测 `subset_empty_iff`）：`·` 只记
                // 聚焦态、块跑完没有"外层剩下什么"那一格 ⇒ 块后第一条 tactic 的
                // 进入态拿到块里最后一条的后态（空 ⇒ Infoview 报「已无目标」✗）。
                // 这里补一条**零宽** step（span 落在块尾）：块后的 `entry`/空隙取它；
                // 块里光标（行缩进比 `·` 深）由选择器跳过（issue #5，见 `query/state.rs`）。
                steps.push(ByStep {
                    span: crate::Span::new(span.end, span.end),
                    goals: worklist
                        .iter()
                        .rev()
                        .map(|&id| ByGoal {
                            ty: render_expr(&nodes[id].ty),
                            binders: context_binders(nodes, id),
                        })
                        .collect(),
                });
                continue;
            }
            // `sorry` = 占位：当前目标保持开放（no-op，节点仍是 Hole）。
            Tactic::Sorry { .. } => {}
        }
        // 记录当前（最新）被解目标的状态（Phase 2 goal 面板）：所有未闭合
        // 目标都记下来（当前目标在首位），客户端才能一次看到完整目标列表。
        let goals = worklist
            .iter()
            .rev()
            .map(|&id| ByGoal {
                ty: render_expr(&nodes[id].ty),
                binders: context_binders(nodes, id),
            })
            .collect();
        steps.push(ByStep {
            span: tactic.span(),
            goals,
        });
    }
    Ok(())
}

/// 未闭合目标的洞位：以最后一个 tactic 的 span 为准（`by … sorry` 里就是
/// `sorry` 的位置；`by intro a` 这种没写 sorry 的部分作答则落在块尾）。
fn hole_span(tactics: &[Tactic], by_span: Span) -> Span {
    tactics.last().map(Tactic::span).unwrap_or(by_span)
}

/// 在 `pat` 里找到「恰好是 `Ident(name)`」的那个位置，返回 `actual` 中**同位**
/// 的子项。头/实参个数不一致就放弃（与 `unify_spine` 同强度，不做高阶匹配）。
fn align_ident(pat: &Expr, actual: &Expr, name: &str) -> Option<Expr> {
    if let Expr::Ident { name: n, .. } = pat {
        return (n.as_str() == name).then(|| actual.clone());
    }
    let (ph, pa) = crate::spine::spine_with_notation(pat);
    let (ah, aa) = crate::spine::spine_with_notation(actual);
    if !crate::spine::same_head(&ph, &ah) || pa.len() != aa.len() {
        return None;
    }
    pa.iter()
        .zip(aa.iter())
        .find_map(|(p, a)| align_ident(p, a, name))
}

/// 位置 spine 合一漏掉的**类型参数**，用「已填层的 domain ↔ 该层值的类型」反推。
///
/// 触发条件（见调用点的长注释）：层名会被判成类型参数、却不在 σ 里。做法是
/// 找一层 `j`：它已填（`σ[j]` 有值）、它的 domain 里出现待解的名字 `name`；
/// 问内核 `σ[j]` 的类型，再把 `layers[j].domain` 与那个类型**逐位对齐**，
/// `Ident(name)` 对上谁就取谁。多轮迭代（一轮可能解开依赖前一轮的参数）。
///
/// 只在真的缺项时才跑，且只对已填层付一次 `judge_infer`（判定结果有缓存）。
fn solve_type_params(
    layers: &[(String, Expr)],
    codomain: &Expr,
    goal: &Expr,
    sigma: &mut std::collections::HashMap<String, Expr>,
    spec: &OpenGoalSpec,
    prefix_src: &str,
    options: &CompileOptions,
) {
    // 先圈出「缺项 + 会被判成类型参数」的名字，避免无谓的内核查询。
    let missing: Vec<String> = layers
        .iter()
        .filter(|(name, domain)| {
            !name.is_empty()
                && !sigma.contains_key(name)
                && (mentions(name, codomain) || mentions(name, goal) || is_universe_domain(domain))
        })
        .map(|(name, _)| name.clone())
        .collect();
    if missing.is_empty() {
        return;
    }
    for _ in 0..layers.len() {
        let mut progress = false;
        for name in &missing {
            if sigma.contains_key(name) {
                continue;
            }
            let Some(j) = (0..layers.len()).find(|&j| {
                let (m, domain) = &layers[j];
                !m.is_empty() && sigma.contains_key(m) && mentions(name, domain)
            }) else {
                continue;
            };
            let probe = render_expr(&sigma[&layers[j].0]);
            let Ok(ty_text) = judge_infer(prefix_src, options, &spec.binders, &probe) else {
                continue;
            };
            let Ok(ty_expr) = parse_expr_text(&ty_text) else {
                continue;
            };
            if let Some(v) = align_ident(&layers[j].1, &ty_expr, name) {
                sigma.insert(name.clone(), v);
                progress = true;
            }
        }
        if !progress {
            break;
        }
    }
}

/// **HO2（metavar #16 的 HO 线）**：`apply` 剥层的**早停**开关。
///
/// `SOKO_APPLY_PREPEEL=0|off` ⇒ 回到 HO1 的旧行为（先剥穿 def 头再对齐）；
/// **不设 = 开**（HO2 默认开）。只读一次环境（与 `SOKO_DEFER` /
/// `SOKO_ASSUMPTION_FIRST_ONLY` 同一纪律）。
///
/// ⚠ **症状级**：HO4 用引擎规则（pattern 合一）替换本处，届时本开关
/// **只留回归臂**（`docs/design/metavar-pattern.md` §4/§7）。
fn apply_prepeel_enabled() -> bool {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ON.get_or_init(|| !std::env::var("SOKO_APPLY_PREPEEL").is_ok_and(|v| v == "0" || v == "off"))
}

/// `apply f`：推断 f 的类型，位置 spine 合一 codomain 与目标，
/// 类型参数由 σ 填充，其余 binder 变成子目标。
// 参数已 8 个（0.62.0 起多一个 `universe`：判定合成声明要带声明的宇宙
// 参数，见 `docs/design/by-tactics.md` §12）。为压 clippy 把参数打包成
// 结构体只会给热路径加一层间接，得不偿失。
#[allow(clippy::too_many_arguments)]
fn apply_tactic<'a>(
    expr: &Expr,
    span: Span,
    nodes: &mut Vec<GoalNode>,
    worklist: &mut Vec<usize>,
    universe: &[String],
    prefix_src: &str,
    options: &CompileOptions,
    defs: &DefTable,
    ctx: &crate::compile::elab::ElabCtx<'a, '_>,
    mut env: Option<&mut crate::compile::elab::InplaceEnv<'_, 'a>>,
    defer: by_defer::DeferSink<'_>,
) -> Result<(), CompileError> {
    let cur = *worklist.last().ok_or_else(|| {
        CompileError::elab(ErrorKind::ElabTacticFailed, "by 块里没有待解目标", span)
    })?;
    let spec = spec_of(nodes, cur, universe);
    // **G-31（第三处，实测 20/226 次未命中）**：先试**就地** —— 这条链上 `env` 是现成的
    // （`apply_tactic` 的签名里就有，`by.rs:2444` 也确实传了），源 binder 类型也能从
    // `context_binders` 直接拿 ⇒ 不必再合成 `#check`、**整份重编前缀**。
    // ⚠ 答不出就**原样**回落今天那句（问的仍是 `&spec.binders` + `&term`，逐字节不变 ✓）。
    let binder_srcs: Vec<(String, Expr)> = context_binders(nodes, cur)
        .into_iter()
        .filter_map(|b| b.ty.map(|ty| (b.name, *ty)))
        .collect();
    let rewritten = rewrite(expr, &nodes[cur].ty, &context_binders(nodes, cur), span);
    let expr = rewritten.as_ref().unwrap_or(expr);
    let term = render_expr(expr);
    // **C 子项（2026-10-12）**：`apply` 要把**当前目标**当期望类型 ——
    // `apply t` 的语义是「`t` 的结果证明目标」，而**只问 `t` 的类型**（`#check t`，
    // 没有期望类型）时，`t` 里那些**只能由目标反解**的隐式实参解不出来 ✗：
    // 实测 `apply Eq.subst (Eq.symm hx)` 报「`Eq.subst` 有 4 个隐式参数，但补不出来」
    // （谓词 `p` 只能从「结论 ≟ 目标」解 ✓）。
    //
    // ⇒ ① **先跑今天那条**（不带期望类型 ⇒ 答得出就逐字节不变 ✓）；
    //    ② 答不出才用**带期望类型**的那条（`goal` = 当前目标，源 AST ✓）——
    //    它把 `expected` 喂给隐式实参求解器的**路线 ②**（结果 ≟ 期望类型）✓。
    //
    // ⚠ **只在就地路上有**：慢路（`judge_infer`）合成的是 `#check fun … => t`，
    // **表达不出**"以 G 为期望类型 elaborate" ⇒ `SOKO_JUDGE_INPLACE=off` 时这条
    // 能力不可用（原样回落今天那句诊断 ✓，不是回归 ✓）。
    let apply_goal = nodes[cur].ty.clone();
    // ① 今天那条：先**不带**目标；答不出再试「带目标」（C 子项，原样保留）。
    let inplace = env.as_deref_mut().and_then(|e| {
        crate::compile::elab::infer_type_text_inplace(
            e,
            ctx,
            &binder_srcs,
            expr,
            spec.binders.len(),
            None,
        )
        .ok()
        .or_else(|| {
            crate::compile::elab::infer_type_text_inplace_expected(
                e,
                ctx,
                &binder_srcs,
                expr,
                spec.binders.len(),
                None,
                Some(&apply_goal),
            )
            .ok()
        })
    });
    let slow = || judge_infer(prefix_src, options, &spec.binders, &term);
    let inferred = match inplace {
        Some(text) => Ok(text),
        None => slow(),
    };
    // **S5**：显式 `match`（闭包不能 `return`）——可推迟码 ⇒ 记下、目标留着、块继续。
    let mut f_ty = match inferred {
        Ok(text) => text,
        Err(j) => match by_defer::apply_infer_error(j, defer, cur, span)? {
            Some(text) => text,
            None => return Ok(()),
        },
    };
    // ② **1a（失败边重试）**：文本读不回来 / 结论对不上 ⇒ 用目标当期望类型重试一次
    // （只在失败边 ⇒ 今天能过的输入逐字节不变）。
    f_ty = retry_with_goal(
        f_ty,
        &apply_goal,
        defs,
        &spec.binders,
        prefix_src,
        options,
        || {
            env.as_deref_mut().and_then(|e| {
                crate::compile::elab::infer_type_text_inplace_expected(
                    e,
                    ctx,
                    &binder_srcs,
                    expr,
                    spec.binders.len(),
                    None,
                    Some(&apply_goal),
                )
                .ok()
            })
        },
    );
    let f_ty_expr = match parse_expr_text(&f_ty) {
        Ok(e) => e,
        // **D5：占位符不许泄漏进类型错误。** `f_ty` 是**内核 pp 的原文**；实参没写全时
        // 它里面还留着内核没定下来的占位（`?m12` 这种）⇒ 回读在 `?` 上失败，而
        // `token.rs` 给 `?` 的是**词法教学文案**（「??? 已移除：未完成的证明请写
        // sorry（与官方 Lean 一致）」）—— 那句讲的是**源文件里怎么写洞**，与
        // 「这个类型读不回来」毫无关系 ⇒ 学习者照着它去改 `sorry`，什么也改不动 ✗。
        // 这里只说真话：类型文本回读不了（原因通常是实参没写全），出路是把实参补齐。
        Err(_) => {
            // **按病因分文案**（`?u.` ⇒ 层/参数没定下来；否则 D5 的实参没写全）。
            let msg = unreadable_message(&term, &f_ty);
            return Err(CompileError::elab(ErrorKind::ElabTacticFailed, msg, span));
        }
    };
    // 剥 Pi 链。
    let mut layers: Vec<(String, Expr)> = Vec::new();
    let mut t = f_ty_expr;
    // **HO2（metavar #16 的 HO 线；`docs/design/metavar-pattern.md` §3.4）**：剥层**早停** ——
    // 每轮**剥之前**先看眼前的类型 `t` 是不是**已经就是目标**（[`unify_spine`]，与下面
    // `direct` 同一把尺子、同一份 `layers`）。命中 ⇒ 把 `t` 当结论、**不再 delta 展开** def 头。
    //
    // 为什么需要（§2.1）：`apply Eq.subst (Eq.symm h)` 在目标 `¬ (x ∈ A)` 上，部分应用后的类型是
    // `¬ (x ∈ ∅) → ¬ (x ∈ A)`；剥掉第一个箭头后 [`peel_pi_delta`] 会把 `Not` **看穿**成
    // `(x ∈ A) → False` ⇒ 结论变 `False`、目标仍是未展开的 `¬ (x ∈ A)`，而 `unify_spine` 是
    // **源级表面匹配**（不调内核 `def_eq`）⇒ 对不上，假报「目标不匹配」✗。
    // 早停后结论停在未展开的 `¬ (x ∈ A)` 上 ⇒ `layers = [¬ (x ∈ ∅)]`、唯一子目标 `¬ (x ∈ ∅)` ✓。
    //
    // **零回归面**：开关关 / 不命中 ⇒ 逐字节走 HO1 的旧链（剥层 → 目标归一 → 头展开 →
    // 递归展开 → 内核判等兜底）✓；早停命中时 `direct = unify_spine(&codomain, &goal, &layers)`
    // 就是上面这一次命中（同参同函数）⇒ σ 照旧、前提层照旧变成子目标 ✓。
    let prepeel = apply_prepeel_enabled();
    let codomain = loop {
        if prepeel && unify_spine(&t, &apply_goal, &layers).is_some() {
            break t;
        }
        // delta 版剥层：`h : A ⊆ B`（`Set.subset` 是 def）也要能当函数用
        // ——否则 `apply h` 报「`h` 的结果是 `Set.subset α A B`，无法对齐目标」。
        // 层级提示**逐轮按当前 `t` 算**（第一轮 `Ne (Set α) A B` ⇒ 1，展开后
        // 是 `Eq.{1} … -> False` 的 Arrow，不再展开）：拿别轮的提示填本轮的
        // 宇宙变量会静默错层级，比不填更糟。
        // **G-29 第 5 棒**：这一处有现成的 `env` / `ctx` / `binder_srcs`
        // （1657 行就在上面 ✓）⇒ 先试就地，答不出**原样回落** ✓（判定中性 ✓）。
        let hint = level_hint_of_inplace(
            &t,
            defs,
            &spec.binders,
            prefix_src,
            options,
            &mut env,
            Some(ctx),
            &binder_srcs,
        );
        let Some(pi) = peel_pi_delta(&t, defs, hint.as_deref()) else {
            break t;
        };
        layers.push((pi.name, pi.domain));
        t = pi.body;
    };
    // 位置 spine 合一：codomain 与当前目标头相同、逐参数位对应 → σ。
    // （`apply_goal` 就是它，只是**提前**取了一份给上面的期望类型用 ✓。）
    let goal = apply_goal;
    let direct = unify_spine(&codomain, &goal, &layers);
    // 失败边全查；direct 成功只在完全应用或带 `@`/命名实参时查（部分应用会误判）。
    if direct.is_none() || crate::apply_probe::needs_checked_apply(expr, layers.is_empty()) {
        if let Some((expected, actual)) = crate::apply_probe::checked_apply_mismatch(
            expr, &term, &f_ty, &spec, prefix_src, options,
        ) {
            return Err(CompileError::elab(
                ErrorKind::ElabTacticFailed,
                format!(
                    "`apply` 的被应用项没有通过内核检查：期望 `{expected}`，实际是 `{actual}`。\
                     这通常说明它的某个显式实参类型不对（例如 `Eq.subst` 的 `h`）。"
                ),
                span,
            ));
        }
    }
    // 匹配成功 ⇒ σ；三条源级尝试（原形 / 内核 pp 形 / 头展开一层 / **递归展开**）
    // 都不行 ⇒ `None`（兜底交给下面的内核判等，见 G-109）。
    let matched = match direct {
        Some(sigma) => Some(sigma),
        None => {
            // **记法 / 集合字面量的失败重试**（G-04；设计
            // `docs/design/course-lean-style.md` X1）：目标里的 `A ∧ B` /
            // `x ∈ A` / `{a}` 只在前端存在，内核 pp 出的是 `And A B` /
            // `Set.mem α x A`——`unify_spine` 是**文本**对齐，头与实参个数
            // 都对不上，于是 `apply And.intro` 在 `A ∧ B` 上假报「目标不匹配」。
            // 把目标过一遍内核 pp（点名为准）再试一次。
            //
            // 只在**第一次失败**时才付这个代价，而且**不替换节点上的目标**
            // ——`rfl`/`match` 这些要读目标结构的 tactic 继续看源 AST
            // （实测：替换根目标会让 `rfl` 在 `Eq.{1} (Set α) (Aᶜ) …` 上报
            // 「`rfl` 需要一个 `Eq`/`Iff` 形状的目标」，因为 pp 会丢掉隐式实参）。
            let src_binders = context_binders(nodes, cur);
            let canonical = canonical_goal_with_spec(
                &goal,
                &spec,
                &src_binders,
                prefix_src,
                options,
                defs,
                ctx,
                crate::compile::elab::InplaceEnv::reborrow(&mut env),
            );
            // 第二刀重试：**目标头再展开一层**。`h : A ⊆ B` 被 delta 展开后
            // codomain 是 `B x`（谓词应用形状），而目标 `a ∈ B` 是
            // `Set.mem α a B`——两边处在不同的展开层级，仍然对不上。
            // 把目标头也展开一层（`Set.mem α a B` → `B a`）两边就同形了。
            let unfolded_goal = {
                let hint = level_hint_of(&canonical, defs, &spec.binders, prefix_src, options);
                unfold_head_once(&canonical, defs, hint.as_deref())
                    .unwrap_or_else(|| canonical.clone())
            };
            unify_spine(&codomain, &canonical, &layers)
                .or_else(|| unify_spine(&codomain, &unfolded_goal, &layers))
                // **G-109**（2026-10-10 用户实测）：还不行 ⇒ **递归展开**再试。
                // 追加在链尾 ⇒ 前面两条的命中路径**逐字节不变** ✓（零回归面）。
                // 两侧都展：目标侧（`a ∈ ({a})` → `a = a`）与结论侧
                // （`lem : Foo2 a` 的 `Foo2` → `a = a` 这种镜像形状）。
                // 目标展到**归纳头**再试（见 apply_probe::unify_with_inductive_head）。
                .or_else(|| {
                    crate::apply_probe::unify_with_inductive_head(
                        &codomain,
                        &canonical,
                        &layers,
                        ctx.inductives,
                        defs,
                        &spec.binders,
                        prefix_src,
                        options,
                    )
                })
                .or_else(|| {
                    let goals =
                        unfold_head_deep(&canonical, defs, &spec.binders, prefix_src, options, 4);
                    let codomains =
                        unfold_head_deep(&codomain, defs, &spec.binders, prefix_src, options, 4);
                    goals
                        .iter()
                        .find_map(|goal| unify_spine(&codomain, goal, &layers))
                        .or_else(|| {
                            codomains
                                .iter()
                                .find_map(|cd| unify_spine(cd, &canonical, &layers))
                        })
                        .or_else(|| {
                            goals.iter().find_map(|goal| {
                                codomains
                                    .iter()
                                    .find_map(|cd| unify_spine(cd, goal, &layers))
                            })
                        })
                })
        }
    };
    let (sigma, used) = match matched {
        Some(sigma) => (sigma, layers.len()),
        None => {
            // **G-109 第二刀（内核判等兜底）**：三条源级尝试全对不上时，让**内核**判
            // 一次「这条应用是不是本来就证明了目标」。
            //
            // 依据（Lean 4 对照）：`apply` 的实参给完了就**没有子目标**，这时
            // `apply` ≡ `exact`；Lean 的 `MVarId.apply` 走 `isDefEqApply`
            // （`Meta/Tactic/Apply.lean:206`）⇒ 两侧 whnf ⇒ **default transparency
            // 展开定义**。我们的表面匹配（源 AST 比头名 + 实参位）做不到"展开式
            // 判等"，而**内核本来就会**（`def_eq_at`，`exact` 走的就是它）⇒ 复用它 ✓。
            //
            // 用户现场：目标 `a ∈ ({a})` 与 `Eq.refl a` 的结果 `a = a` 是 defeq
            // （`Set.mem` 展开 + beta + `Set.singleton` 展开）⇒ 以前报「目标不匹配」
            // 而 `exact` 能过 ✗。
            //
            // ⚠ 只在**今天就要报错的输入**上多这一趟（失败路径）⇒ 今天能过的 `apply`
            // 逐字节不变 ✓（零回归面）。失败时 `exact_tactic` 不改 `nodes`/`worklist`
            // （Err 臂只构造错误 ✓）⇒ 仍回落原来那句诊断 ✓。
            if exact_tactic(
                expr, span, nodes, worklist, universe, prefix_src, options, defs, None,
            )
            .is_ok()
            {
                // 内核判等成功 ⇒ 目标**已闭合**（没有子目标）⇒ 收工
                // （`exact_tactic` 已把节点标成 `Closed` 并弹了 worklist ✓）。
                return Ok(());
            }
            // **失败边两档**（只放宽接受面）：部分应用（issue #10）与结论层反解
            // （issue #303：显式 binder 由目标赋值，如 `apply Classical.byContradiction`）。
            match crate::apply_conclusion::match_apply_tail(&layers, &codomain, &goal, defs) {
                Some((used, sigma)) => (sigma, used),
                None => {
                    return Err(CompileError::elab(
                        ErrorKind::ElabTacticFailed,
                        format!(
                            "`apply` 的目标不匹配：`{}` 的结果是 `{}`，无法对齐当前目标 `{}`",
                            display_expr(prefix_src, expr),
                            display_expr(prefix_src, &codomain),
                            display_expr(prefix_src, &goal)
                        ),
                        span,
                    ))
                }
            }
        }
    };
    // —— 类型参数**二次求解**（R2 实测的 `apply Set.ext` 静默错子目标）——
    //
    // 位置 spine 合一只认「codomain 实参位 = 层名」的形状。`Set.ext` 的 pp
    // 签名把 `Eq` 的类型实参丢了（`Eq A B`，见下）⇒ 类型参数 `α` **根本不在
    // 任何实参位上**，σ 里没有它。以前的做法是按名字回退到「同名上下文变量」，
    // 而 `Set.ext` 的参数恰好就叫 `α`：
    //   · 上下文没有 `α` ⇒ 合成声明里 `α` 变成**未知标识符**（`apply Set.ext`
    //     在元素类型叫 `β`/`γ` 的定理上报 `unknown identifier α`）；
    //   · 上下文**有**一个无关的 `α` ⇒ 静默填错，子目标变成 `y : α`，之后
    //     每条 `exact` 都报「期望 `C y`，实际是 `C y`」这种字面相同的怪消息
    //     （内核 def_eq 拿到的其实是 α/β 两个不同 binder 的 bvar）。
    //
    // 正确值可以从**已填层的 domain** 反推：`A : Set α` 且 `A` 已填成
    // `f '' (f ⁻¹' C)`，后者的类型是 `Set β` ⇒ `α := β`。只对「会被判成类型
    // 参数」的层做，且只在真的缺项时才付一次内核查询。
    let mut sigma = sigma;
    solve_type_params(
        &layers, &codomain, &goal, &mut sigma, &spec, prefix_src, options,
    );
    // 按层序构造实参：codomain 里出现的命名 binder = 类型参数（σ 填充）；
    // 其余 = 子目标（域类型 σ 代入）。**部分应用**只消费前 `used` 层——余下层是
    // 目标自己的 Π 链（`apply_partial` 已逐层对齐过），不再变参数/子目标。
    let mut args: Vec<ApplyArg> = Vec::new();
    let mut sub_nodes: Vec<usize> = Vec::new();
    for (layer_idx, (name, domain)) in layers.iter().take(used).enumerate() {
        // 这一层是不是**类型参数**：看它的名字有没有出现在「结论」里。
        //
        // **两边都要看**：内核 pp 会丢掉隐式实参——`Eq.{1} (Set α) A B` 打成
        // `Eq A B`（设计 `docs/design/course-lean-style.md` L1.4 的 bug ②）。
        // 只看 codomain 的话 `α` 会被误判成子目标，`apply Set.ext` 于是多出
        // 一个 `Sort 1` 的垃圾子目标、真正的子目标还错位（实测）。
        // 目标侧保留着完整实参，补上这一眼即可；σ 里没有的名字（只在目标里
        // 出现的那些）按同名上下文变量填——它们本来就是这个作用域里的变量。
        // `is_universe_domain`：域是**宇宙**（`Type`/`Sort u`）的层**永远不是子目标**
        // ——`⊢ Sort 1` 是证不出来的。它必须算类型参数，否则会多出一个垃圾子目标、
        // 真子目标错位。
        //
        // 什么时候两个 `mentions` 都不成立却仍需这样判：**目标用了记法**。
        // 实测 `theorem t (α : Type) (A B : Set α) : A = B := by apply Set.ext`
        // ——目标 `A = B` 的源 AST 是 `Notation{=, [A, B]}`，**没有 `α`**；
        // 而 `judge_infer` 给的 `Set.ext` 签名文本是
        // `forall (α : Type 0) (A B : Set α), … -> Eq A B`，**pp 把 `Eq` 的
        // 类型参数丢了**（`Eq A B` 只有两个实参）⇒ 两边都不提 `α`，`α` 被判成
        // 子目标、类型是 `Type 0`（= `Sort 1`），于是 `intro x` 报
        // 「需要一个函数目标」。`Prop` **不在此列**：`(h : Prop) -> C` 是合法签名，
        // `⊢ Prop` 也确实是子目标。
        // **B-4.2（信号）**：**宇宙域**的名字出现在**后续任何一层的域**里也算类型参数
        // （`Eq.symm.{0}` 的 `α` 只出现在 `(a b : α)` 的域里，结论 `Eq b a` 看不到它）。
        //
        // ⚠ **必须限定「域是 `Sort`」**（2026-10-21 实测踩到）：`w : A` 这种
        // **项**参数也会出现在后续层的域里（`h : p w`）⇒ 不收窄就会把 `w` 当类型参数从上下文
        // 填掉，`apply Exists.intro` 的子目标顺序与内容全变（`courses/quick-start/solutions/unit8-*` 的
        // `exists_demo` 因此报「期望 `True`，实际是 `Person`」）。注意**不能**用
        // `is_universe_domain`：它按设计排除 `Prop`，而 `{α : Sort 0}` 的域正是 `Sort 0`。
        let later_mentioned = matches!(domain, Expr::Sort { .. })
            && layers
                .iter()
                .skip(layer_idx + 1)
                .any(|(_, d)| mentions(name, d));
        if !name.is_empty()
            && (mentions(name, &codomain)
                || mentions(name, &goal)
                || is_universe_domain(domain)
                || later_mentioned)
        {
            let filled = sigma.get(name).cloned().unwrap_or_else(|| Expr::Ident {
                name: name.clone(),
                span,
            });
            args.push(ApplyArg::TypeParam(filled));
        } else {
            // 代入之后**消 redex**：交集出去的是 lambda 证人（`fun a => f2 (f a)`），
            // 子目标类型里就会出现 `(fun …) …`；而**内核不做 beta 转换** ⇒ 不消
            // 掉的话后面每条 `exact` 都报"期望 (fun …) … 实际是 …"（R2 实测）。
            let sub_ty = crate::spine::beta_normalize(&substitute(domain, &sigma));
            let id = nodes.len();
            nodes.push(GoalNode {
                ty: sub_ty.clone(),
                intros: Vec::new(),
                parent: Some(cur),
                kind: NodeKind::Hole,
                layer: Some(name.clone()),
            });
            args.push(ApplyArg::SubGoal {
                node: id,
                ty: sub_ty,
            });
            sub_nodes.push(id);
        }
    }
    // 子目标反序压 worklist（先解第一个）。
    for id in sub_nodes.iter().rev() {
        worklist.push(*id);
    }
    // ⚠ **裸头才标 `@`，且只在严格档**（a6 实测 + a17 的 A/B 修正）：裸头（`apply Or.inl`）时
    // `args` 补全整条望远镜 ⇒ 严格档必须标；`expr` 已是应用时不许标。**旧档不许标**：脊里的
    // 操作数（`Set.univ`）靠操作数级期望类型传播实例化，`@` 关掉它 ⇒ 整类绿→红（a17 实测）。
    let bare_head = crate::compile::implicit_msg::strict_at_enabled(options)
        && matches!(expr, Expr::Ident { .. } | Expr::UniverseApp { .. });
    nodes[cur].kind = NodeKind::Apply {
        f: expr.clone(),
        args,
        explicit: bare_head,
    };
    // 当前目标被 apply 消耗，不再是 worklist 顶（已 pop）。
    worklist.retain(|&x| x != cur);
    Ok(())
}

/// `cases h [with | ctor a b => <tactics> …]`。
///
/// 实现路线（设计 `docs/design/course-lean-style.md` L3.1）：**降低成 `match`**
/// ——每个分支造一个子目标节点（分支假设进 `intros`），臂体的 tactic 序列在
/// 那个节点上跑；最后父节点变成 `NodeKind::Cases`，`assemble` 产出
/// `Expr::Match`。递归子与 iota 规则交给**既有的 `match` 降低路径**，引擎不
/// 手搓 recursor；判定仍在内核。
///
/// 分支假设的**类型**来自归纳表的 `MatchField.src_ty`（声明里写的那个），
/// 用 scrutinee 的**实际参数**做代换：`h : Or (A x) (B x)` 的分支假设就是
/// `A x` 而不是声明里的参数名 `A`。参数从 scrutinee 的类型经**内核 pp**取
/// （`judge_infer`）——源里写的是 `A x ∨ B x`（记法节点），pp 之后才是
/// `Or (A x) (B x)` 这种带全部实参的点名形状。
#[allow(clippy::too_many_arguments)]
fn cases_tactic<'a>(
    expr: &Expr,
    arms: &[crate::ast::CasesArm],
    span: Span,
    nodes: &mut Vec<GoalNode>,
    worklist: &mut Vec<usize>,
    steps: &mut Vec<ByStep>,
    universe: &[String],
    prefix_src: &str,
    options: &CompileOptions,
    inductives: &InductiveTable<'_>,
    defs: &DefTable,
    ctx: &crate::compile::elab::ElabCtx<'a, '_>,
    mut env: Option<&mut crate::compile::elab::InplaceEnv<'_, 'a>>,
    // **A1**：`cases … with` 臂体里的未闭合目标也是 tactic 位洞 ⇒ 一路带出去 ✓
    tactic_holes: &mut Vec<Span>,
    redundant_sorry: &mut Vec<Span>,
    mut defer: by_defer::DeferSink<'_>,
) -> Result<(), CompileError> {
    let cur = *worklist
        .last()
        .ok_or_else(|| tactic_error("by 块里没有待解目标", span))?;
    let Expr::Ident {
        name: scrutinee_name,
        ..
    } = expr
    else {
        return Err(tactic_error(
            "`cases` 的被消去项必须是一个**局部假设名**（例如 `cases h`）",
            span,
        ));
    };
    let goal_ty = nodes[cur].ty.clone();
    if mentions(scrutinee_name, &goal_ty) {
        return Err(tactic_error(
            format!(
                "`cases {scrutinee_name}` 暂不支持**目标依赖该假设**的情形（dependent elimination）：\
                 目标 `{}` 里提到了 `{scrutinee_name}`",
                display_expr(prefix_src, &goal_ty)
            ),
            span,
        ));
    }
    // scrutinee 的**规范类型**（内核 pp，点名为准，带全部实参）。
    let binders_before: Vec<GoalBinderSpec> = context_binders(nodes, cur)
        .iter()
        .map(|b| GoalBinderSpec {
            name: b.name.clone(),
            ty: b.ty.as_deref().map(render_expr),
        })
        .collect();
    // **G-71（0.81.0）**：这里要的是**能回读的规范类型** ⇒ 用**全显式 pp**
    // （`@Set.image α β f A`：每个实参都写出来）。默认 pp **只丢第一个隐式实参**
    // ⇒ 文本回读时嵌套实参错位（`Set.image β f A` 读成 `f := β, A := f` ✗）。
    //
    // **T3-B1 ①（2026-10-08）**：先试**就地** —— 被消去项是一个**局部假设名**，
    // 它的类型就在活环境里（`infer_type_text_inplace` 正是这条语义）⇒ 不必合成
    // `#check`、把整份前缀从零重跑 ✗（那是 `judge_infer_explicit` 今天做的事）。
    // 答不出 / 形态不满足 ⇒ **原样**回落今天那句（问的仍是 `&binders_before` +
    // `scrutinee_name` ⇒ 逐字节不变 ✓）。
    let binder_srcs: Vec<(String, Expr)> = context_binders(nodes, cur)
        .into_iter()
        .filter_map(|b| b.ty.map(|ty| (b.name, *ty)))
        .collect();
    let operand = Expr::Ident {
        name: scrutinee_name.clone(),
        span,
    };
    let slow = || judge_infer_explicit(prefix_src, options, &binders_before, scrutinee_name);
    let inplace_infer = |env: Option<&mut crate::compile::elab::InplaceEnv<'_, 'a>>| {
        env.and_then(|e| {
            // `infer_type_text_inplace` 靠 binder 层数剥层 ⇒ 长度对不上**不试**
            // （宁可慢，不可错 ✓；同 [`level_hint_of_inplace`] 的硬前提）。
            (binder_srcs.len() == binders_before.len()).then(|| {
                crate::judge::judge_infer_inplace_with_explicit(
                    true,
                    e,
                    ctx,
                    &binder_srcs,
                    &operand,
                )
            })?
        })
    };
    let scrutinee_text = match crate::judge::inplace_by_mode() {
        // **影子档**：两条路都跑、比对文本、记 `same/diff`，**返回慢路那一份**
        // ⇒ 行为零变化、只取证 ✓（同 A2a 在 `render_goal_type_for` 的档位纪律）。
        crate::judge::ByMode::Shadow => {
            let inplace = inplace_infer(env.as_deref_mut());
            let slow_text = slow();
            match inplace {
                Some(fast) => {
                    if matches!(slow_text, Ok(ref t) if *t == fast) {
                        crate::judge::stats::INPLACE_CASES_SHADOW_SAME
                            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    } else {
                        crate::judge::stats::INPLACE_CASES_SHADOW_DIFF
                            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                        if let Ok(mut first) = crate::judge::stats::INPLACE_CASES_FIRST_DIFF.lock()
                        {
                            if first.is_none() {
                                *first = Some(format!(
                                    "cases scrutinee={scrutinee_name:?} | fast={fast:?} | \
                                     slow={slow_text:?}"
                                ));
                            }
                        }
                    }
                }
                None => {
                    // 就地答不出也是一条分叉（慢路答得出）—— 记下来，别混进 `fallback`。
                    crate::judge::stats::INPLACE_CASES_SHADOW_DIFF
                        .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    if let Ok(mut first) = crate::judge::stats::INPLACE_CASES_FIRST_DIFF.lock() {
                        if first.is_none() {
                            *first = Some(format!(
                                "cases scrutinee={scrutinee_name:?} | inplace=None | \
                                 slow={slow_text:?}"
                            ));
                        }
                    }
                }
            }
            slow_text
        }
        crate::judge::ByMode::Off => slow(),
        crate::judge::ByMode::On => match inplace_infer(env.as_deref_mut()) {
            Some(text) => {
                crate::judge::stats::INPLACE_CASES_USED
                    .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                Ok(text)
            }
            None => {
                crate::judge::stats::INPLACE_CASES_FALLBACK
                    .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                slow()
            }
        },
    };
    // **a15**：真错**不许吞** ✗（旧写法 `.ok()` 把「假设类型里的 `Set.univ α` 被严格档拒」
    // 换成「读不到 h 的类型」⇒ 用户看不见该改哪 ✗）；文案本体在 `implicit_msg`（本文件冻结）。
    let scrutinee_ty =
        crate::compile::implicit_msg::cases_scrutinee_type(scrutinee_name, &scrutinee_text, span)?;
    // 把该假设的**书写类型**换成规范形态：`cases` 降低成 `match`，而 `match`
    // 要从书写类型里取参数实参（`h : Or A B` ⇒ params `A B`）。源里写的是记法
    // `A ∨ B`（`Expr::Notation`），`src_spine` 看不见 ⇒ 报「被匹配项必须是一个
    // 书写类型为 `Or …` 的局部变量」。换掉之后两边一致（实测改前必炸）。
    // 只动这一个 binder 的类型，且只在 `cases` 路径上——其余目标的源 AST 不变。
    // **逐层 delta 展开到归纳**：`h : x ∈ A ∪ B` 的规范类型是
    // `Set.mem α x (Set.union α A B)`，而 `∈`/`∪` 都是 **def**——展开两层才
    // 露出 `Or`。不展开就报「`cases` 只支持归纳类型，但头 `Set.mem` 不在归纳表里」
    // （实测：集合论里最常见的 `cases h` on 并集成员就是这个形状）。
    // **先**取源类型：下面的 `canonicalize_binder_type` 会把这条假设的**书写类型**
    // 换成 pp 形态（`match` 需要），而 pp 形态丢掉隐式宇宙参数（`Ne.{1}` → 裸
    // `Ne`）——所以源类型必须在这一步之前抄下来（R2 实测：抄晚了就拿不到记法节点，
    // `cases` 臂里的假设类型带着 `Ne.{0}`）。
    let source_ty: Option<Expr> = context_binders(nodes, cur)
        .iter()
        .rev()
        .find(|b| b.name == *scrutinee_name)
        .and_then(|b| b.ty.as_deref().cloned());
    let scrutinee_hint = level_hint_of(&scrutinee_ty, defs, &binders_before, prefix_src, options);
    // **G-71（0.81.0）**：这里的类型来自 `judge_infer`（**内核 pp 文本**）⇒ 展开
    // 必须按 **pp 读法**对齐（`UnfoldAlign::Pp`）。pp **只丢第一个隐式实参**
    // （`implicit_prefix = 2` 的 `Set.image {α β} (f) (A)` 渲成 `Set.image β f A`：
    // α 丢了、**β 还在**），而源读法（`Short`）把写出来的实参逐位对**显式**形参
    // ⇒ 错位；错位之后照样能展开到归纳头 ⇒ 被 `done()` 误收 ✗（实测：`cases hy`
    // 上 `hy : y ∈ (f '' (f ⁻¹' C))` 报「被消去项不是归纳类型的值：
    // `(∃ (x : α), (f x) ∧ ((β x) = ((β ⁻¹' f) C))) y`」——参数全错位了）。
    //
    // ⚠ **不能**改成「优先用书写类型展开」：源类型里的记法节点不带前导类型参数，
    // 展开出来的定义体会**留着定义自己的 binder 名**，在调用点按同名上下文变量
    // 解析（`Set.image` 的形参就叫 `α`/`β`）⇒ 臂里的假设类型变成
    // `Eq β (f x) y`（见下面 `source_args` 那段 R2 修边刀的记录）✗。
    let scrutinee_ty = crate::spine::unfold_to_inductive(
        &scrutinee_ty,
        &|name| inductives.contains_key(name),
        defs,
        4,
        scrutinee_hint.as_deref(),
        // 全显式 pp ⇒ **实参一个不少** ⇒ 按"全部形参"对齐（`Old`）✓
        crate::spine::UnfoldAlign::Old,
    );
    // **写回节点前先把宇宙层级补回来**（R2 实测）：pp 形态丢掉隐式宇宙参数
    // （`Eq.{1} β (f a) b` → 裸 `Eq (f a) b`），而这条类型不只判定时要用——
    // `match` 的组装与最终声明判定**都从节点上读它**。留着裸 `Eq`，臂里那条
    // 假设一被使用，内核就按默认 `.{0}` elaborate，报「期望 `Sort(0)`，
    // 实际是 β」；位置还在**整条声明**上，离根因极远。
    // **G-29 第 5 棒**：`binders_before` 就是从 `context_binders(nodes, cur)` 来的 ✓
    // ⇒ 同一来源再取一份源 AST 版 ✓，先试就地、答不出**原样回落** ✓。
    let level_binder_srcs: Vec<(String, Expr)> = context_binders(nodes, cur)
        .into_iter()
        .filter_map(|b| b.ty.map(|ty| (b.name, *ty)))
        .collect();
    let scrutinee_ty = restore_universe_levels(
        &scrutinee_ty,
        defs,
        &binders_before,
        prefix_src,
        options,
        &mut env,
        Some(ctx),
        &level_binder_srcs,
    );
    canonicalize_binder_type(nodes, Some(cur), scrutinee_name, &scrutinee_ty);
    // **头解析必须认记法**（R2.5 实测）：`unfold_to_inductive` 把 `Set.union` 的
    // 定义体代进来之后，形态取决于**定义体怎么写**——库里写 `Or (A x) (B x)`
    // 就是 `App` 链，写 `A x ∨ B x` 就是**记法节点**。`spine_of` 只走 `Expr::App`，
    // 于是「库改用记法」会把所有 `cases h`（`h : x ∈ A ∪ B`）整类打红，报
    // 「被消去项不是归纳类型的值」。`spine_with_notation` 两条都认（源实参那条
    // 路本来就在用它），所以这里改用它——记法节点的头就是它的 `target`。
    let (head_expr, written_args) = crate::spine::spine_with_notation(&scrutinee_ty);
    let ind_name = match &head_expr {
        Expr::Ident { name, .. } | Expr::UniverseApp { name, .. } => name.clone(),
        _ => {
            return Err(tactic_error(
                format!(
                    "`cases` 的被消去项不是归纳类型的值：`{}`",
                    display_expr(prefix_src, &scrutinee_ty)
                ),
                span,
            ))
        }
    };
    let Some(info) = inductives.get(&ind_name) else {
        return Err(tactic_error(
            format!(
                "`cases` 只支持**归纳类型**，但 `{scrutinee_name} : {}` 的头 `{ind_name}` 不在归纳表里",
                display_expr(prefix_src, &scrutinee_ty)
            ),
            span,
        ));
    };
    // 参数代换：声明里的参数名 → scrutinee 的实际实参。
    //
    // **实参优先取规范形态**（R2 修边刀实测；原先优先源类型，那一刀是错的）：
    // 源类型里的**记法节点**（`f '' A`）不带前导类型参数——`elab` 期才算得出来，
    // 源 AST 里没有——而 `spine::unfold_one` 只能把操作数**右对齐**到形参，
    // 于是定义体里提到前导参数的地方**留着定义自己的 binder 名**，在调用点按
    // 「同名上下文变量」解析：`Set.image` 的形参就叫 `α`/`β`，上下文里也有
    // `α`/`β`，于是 `f : α -> γ` 那条 `''` 把形参 `β` 代成了**上下文的 `β`**
    // （本该是 `γ`）⇒ 臂里的假设类型成了 `Eq.{1} β (f x) y`（β 是元素类型、
    // 这里该是 γ）⇒ 之后每条 `exact` 都报「期望 `…`，实际是 `…`」把同一条命题
    // 写成两种形态（实测：`unit12` 的 P1）。
    //
    // 规范形态（内核 pp：点名 + 全实参 + 无记法）**没有**这个问题；它唯一的短板
    // 是丢隐式宇宙参数，而这一点已由上面的 `restore_universe_levels`（写回节点
    // 之前就补齐）覆盖。源形态只在规范形态头对不上时兜底。
    let source_args: Option<Vec<Expr>> = source_ty
        .map(|src_ty| {
            let hint = level_hint_of(&src_ty, defs, &binders_before, prefix_src, options);
            let unfolded = crate::spine::unfold_to_inductive(
                &src_ty,
                &|name| inductives.contains_key(name),
                defs,
                4,
                hint.as_deref(),
                crate::spine::UnfoldAlign::Short,
            );
            let (head, args) = crate::spine::spine_with_notation(&unfolded);
            let head_name = match &head {
                Expr::Ident { name, .. } | Expr::UniverseApp { name, .. } => name.as_str(),
                _ => "",
            };
            // 头必须还是同一个归纳（否则源形态是别的层级，别乱代）。
            if head_name == ind_name {
                args
            } else {
                Vec::new()
            }
        })
        .filter(|args| !args.is_empty());
    let subst_args: Vec<Expr> = if written_args.is_empty() {
        source_args.unwrap_or_default()
    } else {
        written_args.iter().map(|a| (*a).clone()).collect()
    };
    let mut sigma: std::collections::HashMap<String, Expr> = std::collections::HashMap::new();
    for (i, param) in info.param_names.iter().enumerate() {
        if let Some(arg) = subst_args.get(i) {
            sigma.insert(param.clone(), arg.clone());
        }
    }
    // 每个构造子一个子目标；用户给了 `with` 就按用户的臂（按构造子名归一），
    // 否则按**声明顺序**自动造（分支假设用构造子字段名）。
    let mut arm_nodes: Vec<CasesArmNode> = Vec::new();
    let mut user_arms: Vec<Option<&crate::ast::CasesArm>> = Vec::new();
    for ctor in &info.ctors {
        let arm = arms.iter().find(|a| ctor_matches(&a.ctor, ctor));
        let names: Vec<String> = match arm {
            Some(a) => a.binders.clone(),
            None => ctor.fields.iter().map(|f| f.name.clone()).collect(),
        };
        if let Some(a) = arm {
            if a.binders.len() != ctor.fields.len() {
                return Err(tactic_error(
                    format!(
                        "`cases` 分支 `{}` 需要 {} 个假设名（构造子有 {} 个字段），实际给了 {} 个",
                        a.ctor,
                        ctor.fields.len(),
                        ctor.fields.len(),
                        a.binders.len()
                    ),
                    a.span,
                ));
            }
        }
        // **字段名 → 用户写的假设名**（R2 实测）：依赖字段的类型里会出现前面字段的
        // **声明名**——`Exists.intro (w : A) (h : p w)` 的 `h` 类型是 `p w`。学习者
        // 写 `| Exists.intro U hU =>` 时，`p w` 必须变成 `p U`，否则臂里留着悬空的
        // `w`，后面每条 tactic 都报 `unknown identifier w`（报错点离根因很远）。
        // 与 `intro` 的改名同一条纪律（`spine::rename_free` 的兄弟）。
        let mut field_sigma = sigma.clone();
        for (field, binder_name) in ctor.fields.iter().zip(names.iter()) {
            if !field.name.is_empty() && field.name != *binder_name {
                field_sigma.insert(
                    field.name.clone(),
                    Expr::Ident {
                        name: binder_name.clone(),
                        span,
                    },
                );
            }
        }
        let mut intros = Vec::new();
        for (field, binder_name) in ctor.fields.iter().zip(names.iter()) {
            // 代入之后**消 redex**（与 `apply` 的子目标同一条纪律，见上面
            // `apply_tactic` 的 `beta_normalize`）：依赖字段的类型里会嵌进
            // 参数代换后的 lambda——`Exists` 的 `h : p w` 代成
            // `(fun (b : β) => …) b`。**内核不做 beta 转换** ⇒ 留着这个 redex，
            // 臂里 `And.left … hb` / `hb` 的每次使用都对不上（实测报
            // 「期望 Sort(0)，实际是 $7」这种与现场毫无关系的消息）。
            let ty = field
                .src_ty
                .as_ref()
                .map(|t| crate::spine::beta_normalize(&substitute(t, &field_sigma)))
                .ok_or_else(|| {
                    tactic_error(
                        format!("`cases` 读不到构造子 `{}` 的字段类型", ctor.name),
                        span,
                    )
                })?;
            intros.push(Binder {
                name: binder_name.clone(),
                ty: Some(Box::new(ty)),
                style: BinderKind::Explicit,
                span,
            });
        }
        let pattern = Pattern::Ident {
            name: ctor.name.clone(),
            args: names
                .iter()
                .map(|n| Pattern::Ident {
                    name: n.clone(),
                    args: Vec::new(),
                    span,
                })
                .collect(),
            span,
        };
        let id = nodes.len();
        nodes.push(GoalNode {
            ty: goal_ty.clone(),
            intros,
            parent: Some(cur),
            kind: NodeKind::Hole,
            layer: None,
        });
        arm_nodes.push(CasesArmNode {
            pattern,
            node: id,
            binders: names.len(),
        });
        user_arms.push(arm);
    }
    nodes[cur].kind = NodeKind::Cases {
        scrutinee: expr.clone(),
        arms: arm_nodes.clone(),
    };
    // 当前目标被 `cases` 消耗。
    worklist.retain(|&x| x != cur);
    if arms.is_empty() {
        // 不带 `with`：子目标按声明顺序留给后面的 tactic 逐个解。
        for arm in arm_nodes.iter().rev() {
            worklist.push(arm.node);
        }
        return Ok(());
    }
    // 带 `with`：每个臂的 tactic 序列在自己的子目标上跑完，然后从 worklist
    // 上摘掉（连同它自己推上去的子目标——用 truncate 保证外层状态干净）。
    for (arm, user) in arm_nodes.iter().zip(user_arms.iter()) {
        let Some(user) = user else { continue };
        let base = worklist.len();
        worklist.push(arm.node);
        run_tactics(
            &user.tactics,
            nodes,
            worklist,
            steps,
            // **B3**：嵌套（`cases … with` 的臂）⇒ 不记边界（判定属于外层 ✓）
            None,
            universe,
            prefix_src,
            options,
            inductives,
            defs,
            ctx,
            crate::compile::elab::InplaceEnv::reborrow(&mut env),
            tactic_holes,
            redundant_sorry,
            defer.as_deref_mut(),
        )?;
        worklist.truncate(base);
    }
    Ok(())
}

/// 沿父链找名为 `name` 的假设，把它的书写类型换成 `canonical`
/// （内核 pp 的规范形态，点名为准）。找不到就什么都不做。
fn canonicalize_binder_type(
    nodes: &mut [GoalNode],
    mut id: Option<usize>,
    name: &str,
    canonical: &Expr,
) {
    while let Some(i) = id {
        if let Some(binder) = nodes[i].intros.iter_mut().find(|b| b.name == name) {
            binder.ty = Some(Box::new(canonical.clone()));
            return;
        }
        id = nodes[i].parent;
    }
}

/// 用户的臂名与归纳表里的构造子是不是同一个：裸名、点号名、以及
/// 「表里的全名以 `.<裸名>` 结尾」三种都认。
fn ctor_matches(written: &str, ctor: &MatchCtor<'_>) -> bool {
    written == ctor.name
        || written == ctor.canonical
        || ctor.name.ends_with(&format!(".{written}"))
        || ctor.canonical.ends_with(&format!(".{written}"))
}

/// 组装整棵树 → 单一 lambda AST（叶子洞 = `Expr::Hole`，span 用未闭合目标
/// 的洞位——`by … sorry` 里就是 `sorry` 的位置，供 open_goal/hole 导航使用）。
///
/// **A1**：`tactic_holes` 收下每个 `NodeKind::Hole`（= 未闭合目标）用的那个 span
/// —— 那是"这个洞是 **tactic 位**"的唯一凭据（装配后的 AST 里两种洞同形 ✗）。
fn assemble(nodes: &[GoalNode], id: usize, hole_span: Span, tactic_holes: &mut Vec<Span>) -> Expr {
    let mut expr = node_body(nodes, id, hole_span, tactic_holes);
    for binder in nodes[id].intros.iter().rev() {
        expr = Expr::Lambda {
            binders: vec![binder.clone()],
            body: Box::new(expr),
            span: Span::default(),
        };
    }
    expr
}

/// 组装节点的**体**（不含本节点的 intros 包装）。
fn node_body(nodes: &[GoalNode], id: usize, hole_span: Span, tactic_holes: &mut Vec<Span>) -> Expr {
    match &nodes[id].kind {
        NodeKind::Hole => {
            // 未闭合目标 = **tactic 位**洞：记下它的 span（A1）。
            tactic_holes.push(hole_span);
            Expr::Hole { span: hole_span }
        }
        NodeKind::Closed(e) => e.clone(),
        // **`let h : T := t; <body>`**——`h` 在 `<body>` 里是自由变量，由这一层
        // 绑定（它同时出现在父链的 intros 里，供判定用）。
        //
        // 为什么用 `Expr::Let` 而不是 `(fun (h : T) => <body>) t`：`let` 的
        // **标注给值一个期望类型**。嵌套 `by` 块里只要用了 `cases`，组装出来的
        // 值就是一个 `Expr::Match`——作为应用的实参时没有期望类型，elab 直接报
        // `elab-match-no-expected-type`（实测）。`let` 的 `ty` 正好补上这一层。
        NodeKind::Have {
            name,
            ty,
            value,
            body,
        } => Expr::Let {
            binder: Binder {
                name: name.clone(),
                ty: Some(Box::new(ty.clone())),
                style: BinderKind::Explicit,
                span: Span::default(),
            },
            val: Box::new(value.clone()),
            body: Box::new(assemble(nodes, *body, hole_span, tactic_holes)),
            span: Span::default(),
        },
        NodeKind::Apply { f, args, explicit } => {
            // **实参位的洞（a14）**：装配（含"洞就地填"）在 `compile::hole::assemble_apply` ✓。
            let is_sub: Vec<bool> = args
                .iter()
                .map(|a| matches!(a, ApplyArg::SubGoal { .. }))
                .collect();
            let exprs: Vec<Expr> = args
                .iter()
                .map(|arg| match arg {
                    ApplyArg::TypeParam(e) => e.clone(),
                    ApplyArg::SubGoal { node: i, ty } => {
                        let proof = assemble(nodes, *i, hole_span, tactic_holes);
                        // 含 `Match` 的子目标证明包一层带类型的 `let`（#353 P0-1；
                        // 见 `by/apply_arg.rs`）：否则闭合 elaborate 时没有期望类型。
                        if apply_arg::expr_contains_match(&proof) {
                            apply_arg::typed_subgoal_arg(ty.clone(), proof)
                        } else {
                            proof
                        }
                    }
                })
                .collect();
            crate::compile::hole::assemble_apply(f, &exprs, &is_sub, *explicit)
        }
        NodeKind::Cases { scrutinee, arms } => Expr::Match {
            scrutinee: Box::new(scrutinee.clone()),
            arms: arms
                .iter()
                .map(|arm| MatchArm {
                    pattern: arm.pattern.clone(),
                    guard: None,
                    body: arm_body(nodes, arm, hole_span, tactic_holes),
                    span: Span::default(),
                })
                .collect(),
            span: Span::default(),
        },
    }
}

/// 组装一个 `cases` 分支的体：**跳过**模式绑定的那几个 intro
/// （`| Or.inl ha => …` 里的 `ha` 由模式绑定，包成 lambda 就错了），
/// 只把臂体里自己 `intro` 出来的那些包上。
fn arm_body(
    nodes: &[GoalNode],
    arm: &CasesArmNode,
    hole_span: Span,
    tactic_holes: &mut Vec<Span>,
) -> Expr {
    let mut expr = node_body(nodes, arm.node, hole_span, tactic_holes);
    for binder in nodes[arm.node].intros.iter().skip(arm.binders).rev() {
        expr = Expr::Lambda {
            binders: vec![binder.clone()],
            body: Box::new(expr),
            span: Span::default(),
        };
    }
    expr
}

/// 目标节点 `id` 的判定规格（剩余目标 + 沿父链的全部 intros）。
fn spec_of(nodes: &[GoalNode], id: usize, universe: &[String]) -> OpenGoalSpec {
    OpenGoalSpec {
        universe: universe.to_vec(),
        ty: render_expr(&nodes[id].ty),
        binders: context_binders(nodes, id)
            .iter()
            .map(|b| GoalBinderSpec {
                name: b.name.clone(),
                ty: b.ty.as_deref().map(render_expr),
            })
            .collect(),
        metas: Vec::new(),
    }
}

/// 同 [`spec_of`]，但把假设类型的**裸名宇宙层级补回来**（判定用）。
///
/// 为什么判定这一侧要单独补：`cases` 会把假设的**书写类型**换成内核 pp 的
/// 规范形态（`match` 需要），而 pp 省掉隐式宇宙参数（`Ne.{1}` → 裸 `Ne`）——
/// 那条类型进不了判定（`Set α` 不是 `Sort 0` 的元素 ⇒ 整条合成声明 elaborate
/// 不了，报错却是「期望 Sort(0)，实际是 Sort(1)」）。补层级只动**判定用的
/// 文本**，不动节点上的类型（`match` 组装读的是节点）。
/// 沿父链收集 intros（根在前）。
fn context_binders(nodes: &[GoalNode], id: usize) -> Vec<Binder> {
    let mut chain = Vec::new();
    let mut cur = Some(id);
    while let Some(i) = cur {
        chain.push(i);
        cur = nodes[i].parent;
    }
    chain.reverse();
    let mut out: Vec<Binder> = Vec::new();
    for i in chain {
        out.extend(nodes[i].intros.iter().cloned());
        // `have` 引入的假设也进上下文（它的 lambda 在**组装**时才包上，
        // 但判定必须现在就看得到 `h : T`）。
        if let NodeKind::Have { name, ty, .. } = &nodes[i].kind {
            out.push(Binder {
                name: name.clone(),
                ty: Some(Box::new(ty.clone())),
                style: BinderKind::Explicit,
                span: Span::default(),
            });
        }
    }
    out
}

fn spec_of_for_judge(
    nodes: &[GoalNode],
    id: usize,
    defs: &DefTable,
    universe: &[String],
    prefix_src: &str,
    options: &CompileOptions,
) -> OpenGoalSpec {
    let base = spec_of(nodes, id, universe);
    let binders = context_binders(nodes, id)
        .iter()
        .map(|b| GoalBinderSpec {
            name: b.name.clone(),
            ty: b.ty.as_deref().map(|t| {
                render_expr(&restore_universe_levels(
                    t,
                    defs,
                    &base.binders,
                    prefix_src,
                    options,
                    &mut None,
                    None,
                    &[],
                ))
            }),
        })
        .collect();
    OpenGoalSpec {
        universe: universe.to_vec(),
        ty: render_expr(&restore_universe_levels(
            &nodes[id].ty,
            defs,
            &base.binders,
            prefix_src,
            options,
            &mut None,
            None,
            &[],
        )),
        binders,
        metas: Vec::new(),
    }
}

/// 类型不匹配的**教学文案**。
///
/// 内核给的 `expected`/`actual` 是**折叠回望远镜的完整声明类型**
/// （`Pi (A : Sort(0)), Pi (B : Sort(0)), …`）——准确，但学习者读不懂；实测
/// `exact h1 ha` 在目标 `B` 上就长这样（`have` 与 `exact` 同病）。这里改说人话：
/// **期望 `<目标>`，实际是 `<值的类型>`**——后者用 `judge_infer` 拿**值本身**的
/// 类型文本（只在**错误路径**上多问一次内核，好路径零开销）。
/// 诊断消息里的表达式文本（**A0 / T-N4**，2026-09-26 ✓）：走**显示路径的唯一
/// 接口** —— [`crate::compile::fold_for_display`] 从源文本建表再
/// [`crate::display::DisplayNotations::fold`]，与 Infoview/声明栏用的是同一份
/// 记法转化。
///
/// ⚠ **只给消息用**：判定与解析路径一律走 `render_expr`（折了会改判定 = 内核
/// 红线）。折不动（源解析不了）时原样返回，绝不比从前差。
fn display_expr(prefix_src: &str, expr: &Expr) -> String {
    crate::compile::fold_for_display(prefix_src, &render_expr(expr))
}

fn mismatch_message(
    // `what` 是完整的动词短语：`` `exact` 类型不匹配 `` / `` `have hb` 的值类型不匹配 ``。
    what: &str,
    goal_text: &str,
    term: &str,
    spec: &OpenGoalSpec,
    prefix_src: &str,
    options: &CompileOptions,
    // 目标自己**是不是函数类型**（结构走查，见 [`explicit_pi_layers`]）——
    // 「值还是函数、目标不是」才是「缺实参」那句话成立的形状（F3 的现场）。
    goal_is_function: bool,
) -> (String, Option<String>) {
    // **D2：同一句里的两侧必须同源** —— 期望一侧由调用方经 `display_expr`
    // （= `render_expr` + `fold_for_display`）折过，而实际一侧此前是
    // `judge_infer` 的**内核 pp 原文**（`Set.mem b B`）⇒ 同一句里一半记法、
    // 一半点名，学习者以为两边说的不是一件事 ✗。
    // 这里把实际一侧也过**同一个** `fold_for_display` ✓（它是**显示路径**：
    // 折不动就原样返回，判定/解析路径一个字节都不碰 ✓）。
    //
    // **F3 第二半**：顺手从**未折的原文**里读「还差几个实参」（[`unfed_layers_note`]）
    // —— 原文是内核 pp 的**点名形态**（`Iff (Set.subset A B) …`），只含内建记法 ⇒
    // 回读得回来 ✓；折过的那份带用户记法（`⊆`），回读不了 ✗。
    let inferred = judge_infer(prefix_src, options, &spec.binders, term);
    let actual = match &inferred {
        Ok(text) => crate::compile::fold_for_display(prefix_src, text),
        Err(_) => "（值的类型也读不出来，检查它里面的名字）".to_string(),
    };
    let unfed = inferred
        .as_ref()
        .ok()
        .and_then(|text| unfed_layers_note(term, written_arguments(term), text, goal_is_function));
    (
        format!("{what}：期望 `{goal_text}`，实际是 `{actual}`"),
        unfed,
    )
}

/// 一个类型**自己**有多少层**显式** Pi（`{α : Type} →` 这种隐式层不算）——
/// 结构走查，**不解析文本** ✓（源级 AST 上直接数）。
fn explicit_pi_layers(expr: &Expr) -> usize {
    let mut n = 0;
    let mut cur = expr;
    loop {
        match cur {
            Expr::Forall { binders, body, .. } => {
                n += binders
                    .iter()
                    .filter(|b| b.style != crate::ast::BinderKind::Implicit)
                    .count();
                cur = body;
            }
            Expr::Arrow { codomain, .. } => {
                n += 1;
                cur = codomain;
            }
            _ => return n,
        }
    }
}

/// 值（点名头）自己**写了几个实参** —— 把 `render_expr` 的文本重新读回一条应用脊，
/// 数它的实参个数（读不回来 ⇒ `0`：note 只是文案，数不出就按"一个都没写"说 ✓）。
fn written_arguments(term: &str) -> usize {
    parse_expr_text(term)
        .map(|e| crate::spine::spine_of(&e).1.len())
        .unwrap_or(0)
}

/// **F3 的第二半**：从值自己的**推断类型**里读「还差几个实参」。
///
/// 为什么不能只靠 [`short_application_here`]：那张表（`defs`）是**源级 delta 表**，
/// 只登记 `def`（`walk.rs::def`）—— `theorem` 一个都不在里面（它们**不该**被 delta
/// 展开 ✓）。而 F3 的现场恰恰是 `exact Set.subset_def`（**theorem**）⇒ 查表落空，
/// 「缺几个实参」这句话根本发不出来 ✗（实测 `in_defs=false`）。
/// 值自己的推断类型是更普遍、也更直接的证据：`{α : Sort 1} -> (A : Set α) ->
/// (B : Set α) -> Iff (Set.subset A B) …` 里前导的**显式** Pi 层就是还缺的那几个
/// 实参 ✓（隐式层 `{…}` 由 elab 自动补，**不算**）。
///
/// ⚠ **说真话**：只在**真的还剩显式 Pi 层**、**且目标自己不是函数**时发话
/// （`exact h` 里 `h : P -> Q`、目标是 `P` 也算 —— 那确实是「给了一个函数」✓）。
/// 目标也是函数时**不发话**：那时"还差几个"取决于两边的定义域对不对得上，
/// 数层数会给出一个**误导性的数**（`A -> B -> Q` 对目标 `P -> Q` 并不是"还差 1 个"）✗。
/// 一个显式层都不剩 ⇒ `None` ⇒ 消息**一个字节不动** ✓。
/// ⚠ 入参 `value_ty` 必须是**未折的原文**（折过的带用户记法，`parse_expr_text` 读不回来）。
fn unfed_layers_note(
    term: &str,
    written: usize,
    value_ty: &str,
    goal_is_function: bool,
) -> Option<String> {
    if goal_is_function {
        return None;
    }
    let ty = parse_expr_text(value_ty).ok()?;
    let mut names: Vec<Option<String>> = Vec::new();
    let mut cur = &ty;
    loop {
        match cur {
            Expr::Forall { binders, body, .. } => {
                for binder in binders {
                    // 前导隐式参数由 elab 自动补 ⇒ 它**不是**学习者该补的实参 ✗。
                    if binder.style == crate::ast::BinderKind::Implicit {
                        continue;
                    }
                    names.push(Some(binder.name.clone()));
                }
                cur = body;
            }
            // 匿名箭头层（`P -> Q`）也是一层要喂的实参，只是没有名字。
            Expr::Arrow { codomain, .. } => {
                names.push(None);
                cur = codomain;
            }
            _ => break,
        }
    }
    if names.is_empty() {
        return None;
    }
    let named: Vec<String> = names
        .iter()
        .flatten()
        .map(|name| format!("`{name}`"))
        .collect();
    let who = if named.len() == names.len() {
        format!("（{}）", named.join("、"))
    } else {
        String::new()
    };
    Some(format!(
        "`{term}` 还是一个**函数**——还差 {} 个实参{who}，这里只写了 {written} 个",
        names.len()
    ))
}

/// **G-21**：内核这次拒绝的根因形状，是不是「一个项落在了类型位上」。
///
/// 形状 = 内核的 def_eq 报「期望 `Sort(n)`，实际是裸绑元 `$k`」。**声明位**那条
/// 诊断（`error.rs::classify_term_in_type_position`）早就把同一形状归到
/// [`ErrorKind::KernelExpectedSort`]、由 hint 点名「**点名调用漏了前导类型参数**」
/// ✓；`by` 路径此前把这个分类丢掉（`mismatch_message` 把 actual 换成
/// `judge_infer` 的类型文本）⇒ 学习者只看到「期望 `A a`，实际是 `mymem a A`」
/// 这种**同形**对照，看不出缺的是 `α` ✗。
///
/// ⚠ 分类是**内核算的**（`refine_kernel_kind`，在 `$k` 被人话化成「第 k 个绑元」
/// **之前**）⇒ 这里不做任何文本启发 ✗。⚠ **判定控制流不看它** ✓ ——
/// 只有报错文案用（`Match`/`Mismatch`/`Error` 三分法的用法一个字不动）。
fn kernel_says_term_in_type_position(kind: ErrorKind) -> bool {
    kind == ErrorKind::KernelExpectedSort
}

/// 现场里**点名应用**少写了参数时，给出「谁、声明几个、写了几个、少的是哪个」。
///
/// 只在 [`kernel_says_term_in_type_position`] 成立时才算（内核已经确认「有项落在
/// 类型位」）—— 两者合起来才是「漏了前导类型参数」的证据：**内核确认形状，
/// 这里指名道姓**（`mymem` 声明 3 个参数、这里只写了 2 个、少的是最前面的 `α`）。
///
/// ⚠ **只认点名应用**（`Expr::Ident`/`UniverseApp` 头的应用脊）✗ 不认记法节点：
/// 记法（`a ∈ A`）**本来就**省前导类型参数（elab 期自动补）⇒ 把它算成「少写参数」
/// 就是假信号（课程里到处都是记法 ✗）。
/// ⚠ **只数显式位置**：`implicit_prefix` 个前导隐式参数是**允许省**的（课程纪律
/// 「基础类型省前导隐式实参」，`And.left h` ✓）⇒ 判据是
/// `写出来的实参个数 < 望远镜层数 − 前导隐式个数`。
/// ⚠ 一个应用脊只在**最外层**判一次：`App(App(f, a), b)` 的脊是 `(f, [a, b])`
/// （[`crate::spine::spine_of`] 收全部实参）⇒ 递归**不下探函数位** ✗，否则会把
/// 同一条脊的前缀（`f a`）当成另一次「少写」。
fn omitted_argument_note<'a>(
    defs: &DefTable,
    exprs: impl IntoIterator<Item = &'a Expr>,
) -> Option<String> {
    exprs.into_iter().find_map(|e| short_application(defs, e))
}

/// 深度优先找第一个「点名应用少写了参数」的节点（只走类型/项里会出现的形状）。
fn short_application(defs: &DefTable, expr: &Expr) -> Option<String> {
    if let Some(note) = short_application_here(defs, expr) {
        return Some(note);
    }
    match expr {
        // 函数位不下探（见 `omitted_argument_note` 的第三条）✓。
        Expr::App { arg, .. } => short_application(defs, arg),
        Expr::Arrow {
            domain, codomain, ..
        } => short_application(defs, domain).or_else(|| short_application(defs, codomain)),
        Expr::Forall { binders, body, .. } | Expr::Lambda { binders, body, .. } => binders
            .iter()
            .filter_map(|b| b.ty.as_deref())
            .find_map(|ty| short_application(defs, ty))
            .or_else(|| short_application(defs, body)),
        Expr::Let {
            binder, val, body, ..
        } => binder
            .ty
            .as_deref()
            .and_then(|ty| short_application(defs, ty))
            .or_else(|| short_application(defs, val))
            .or_else(|| short_application(defs, body)),
        Expr::Notation { lhs, rhs, .. } => lhs
            .as_deref()
            .and_then(|e| short_application(defs, e))
            .or_else(|| rhs.as_deref().and_then(|e| short_application(defs, e))),
        _ => None,
    }
}

/// 这一个节点（连同它的整条应用脊）是不是「点名调用少写了参数」。
///
/// **两种形状，两种说法**（都必须**说真话** —— D5 的同一条纪律）：
/// * **前移**（`implicit_prefix == 0` 且写了实参）：声明的前导参数是**显式**的
///   ⇒ 写下的实参整体左移，第一个被顶到类型位上（G-21 的 `mymem a A` 少了 `α`）；
/// * **还差实参**（其余）：前导隐式参数由 elab 自动补，写下的实参都在对的位置上
///   ⇒ 值**还是一个函数**，少的只是后面那几个（F3 的 `exact Set.subset_def`
///   少了 `A`/`B`）。
///
/// ⚠ 第二种**不许**照抄第一种的「漏了最前面的**前导类型参数** `α`」：`α` 是隐式、
/// 自动补的，那句话是**假话**（实测 `exact Set.subset_def` 的 `implicit_prefix = 1`
/// ⇒ 照抄会把根因说成「漏了 `α`」，而真正少的是显式的 `A`/`B`）✗。
fn short_application_here(defs: &DefTable, expr: &Expr) -> Option<String> {
    // ⚠ 只认**点名**头：记法节点的 target 也常是已知 def，但记法本来就省前导
    // 类型参数 ⇒ 认它 = 假信号（见 `omitted_argument_note`）✗。
    let (head, args) = crate::spine::spine_of(expr);
    let name = match head {
        Expr::Ident { name, .. } | Expr::UniverseApp { name, .. } => name.as_str(),
        _ => return None,
    };
    let info = defs.get(name)?;
    let allowed = info.telescope_arity.saturating_sub(info.implicit_prefix);
    if args.len() >= allowed {
        return None;
    }
    let written = args.len();
    let missing = allowed - written;
    // 参数名取自**声明**（`DefInfo.params`）：它就是学习者该补的那个名字。
    if info.implicit_prefix == 0 && written > 0 {
        let first = info.params.first()?;
        return Some(format!(
            "`{name}` 声明了 {allowed} 个参数，这里只写了 {written} 个：漏了最前面的**前导类型参数** \
             `{first}`，后面的实参整体前移（第一个实参被顶到类型位上）"
        ));
    }
    // 显式参数名 = `params` 里跳过前导隐式、再跳过写出来的那些之后的 `missing` 个
    // （`telescope_arity` 还数了返回类型里的 `->`，那种层没有名字 ⇒ 取不到就不点名）。
    let names: Vec<String> = info
        .params
        .iter()
        .skip(info.implicit_prefix + written)
        .take(missing)
        .map(|p| format!("`{p}`"))
        .collect();
    let names = if names.is_empty() {
        String::new()
    } else {
        format!("：漏了 {}", names.join("、"))
    };
    Some(format!(
        "`{name}` 声明了 {allowed} 个参数，这里只写了 {written} 个：还差 {missing} 个实参{names}\
         （值还是一个**函数**，不是这里的类型）"
    ))
}

/// 把一次「内核判定的类型不匹配」变成诊断（**G-21**）。
///
/// * 根因不是「项落在类型位」⇒ **原样**（`elab-tactic-failed` + 原消息）：判定与
///   文案都不动 ✓；
/// * 是 ⇒ **复用声明位那条码**（[`ErrorKind::KernelExpectedSort`] —— 它的 hint 就是
///   「① 点名调用漏了前导类型参数…」，与声明位**同一条**），并把根因接在消息后面：
///   原消息**一字不丢**（它是现场证据：期望什么、实际是什么），后面才是内核原话与
///   「谁少写了参数」。
///
/// **取舍**：换码而不加逐实例 hint 字段（后者要动全仓构造点、且 `--json` 的 `hint` 变模糊）；
/// 「同一个错、同一个码」正是声明位与 `by` 路径本来就该一致的口径 ✓。stage 随码变 `kernel`，
/// span 仍指向**出错的那条 tactic** ✓。
/// **F3：闸门按形状放宽一格。**
///
/// 现场：`exact Set.subset_def`（零实参、目标 Prop、值还是 Pi 望远镜）被判**普通 Mismatch**
/// ⇒ 走 `!kernel_says_term_in_type_position` 那支、`note` **整个丢掉** ⇒ 看不出缺几个实参 ✗。
///
/// 形状判据 = `value_unfed`（值仍是 Pi 望远镜 + 点名头 + 实参不够），两条来源都说真话：
/// ① [`short_application_here`]（`defs` 里有：声明几个、写了几个、漏的是哪个）；
/// ② [`unfed_layers_note`]（`defs` 里没有，比如 **theorem** —— 数还差的**显式** Pi 层）。
///
/// ⚠ **只接 note，不换码**：换成 `kernel-expected-sort` 会让 hint 说「漏了前导类型参数」——
/// 那是另一件事（`α` 是隐式、elab 自动补，缺的是显式 `A`/`B`）⇒ 说假话 ✗。
fn mismatch_error(
    kind: ErrorKind,
    original: String,
    kernel_expected: &str,
    kernel_actual: &str,
    note: Option<String>,
    value_unfed: Option<String>,
    span: Span,
) -> CompileError {
    if !kernel_says_term_in_type_position(kind) {
        if let Some(note) = value_unfed {
            return CompileError::elab(
                ErrorKind::ElabTacticFailed,
                format!("{original}。根因：{note}"),
                span,
            );
        }
        return CompileError::elab(ErrorKind::ElabTacticFailed, original, span);
    }
    let reason = match note {
        Some(note) => format!("根因：{note}"),
        None => "根因：这个类型没通过内核检查——有项落在了类型位上，最常见的原因是\
                 **点名调用漏了前导类型参数**（把 `Set.mem α a A` 写成 `Set.mem a A`）"
            .to_string(),
    };
    CompileError::kernel(
        ErrorKind::KernelExpectedSort,
        format!(
            "{original}。{reason}（内核的原始判定：期望 `{kernel_expected}`，实际是 `{kernel_actual}`）"
        ),
        span,
        // **A3**：这条路的 `original` 已经过显示层（`display_expr` ✓），两侧
        // 片段是**内核原文的引文**（现场证据 ✓）⇒ 不在这里二次折叠 ✓
        // （行为与 A3 之前逐字节相同 ✓）。
        None,
    )
}

/// `exact e`：判定 `e` 的类型与**当前目标**一致 ⇒ 闭合它。
/// `use` 复用它交证人（所以单独抽出来，不复制判定逻辑）。
// 参数已 8 个（0.62.0 起多一个 `universe`：判定合成声明要带声明的宇宙
// 参数，见 `docs/design/by-tactics.md` §12）。为压 clippy 把参数打包成
// 结构体只会给热路径加一层间接，得不偿失。
#[allow(clippy::too_many_arguments)]
fn exact_tactic(
    expr: &Expr,
    span: Span,
    nodes: &mut [GoalNode],
    worklist: &mut Vec<usize>,
    universe: &[String],
    prefix_src: &str,
    options: &CompileOptions,
    defs: &DefTable,
    defer: by_defer::DeferSink<'_>,
) -> Result<(), CompileError> {
    let cur = *worklist
        .last()
        .ok_or_else(|| tactic_error("by 块里没有待解目标", span))?;
    let rw = rewrite_exact(expr, &nodes[cur].ty, || context_binders(nodes, cur), span);
    let expr = rw.as_ref().unwrap_or(expr);
    let term = render_expr(expr);
    let j = judge_with_levels(
        prefix_src,
        options,
        nodes,
        worklist,
        cur,
        universe,
        &[term.as_str()],
        defs,
    );
    match j {
        Some(Judgement::Match) => {
            nodes[cur].kind = NodeKind::Closed(expr.clone());
            worklist.pop();
            propagate_closed_layer(nodes, cur, expr);
            Ok(())
        }
        Some(Judgement::Mismatch {
            expected,
            actual,
            kind,
        }) => {
            let (message, unfed) = mismatch_message(
                "`exact` 类型不匹配",
                &display_expr(prefix_src, &nodes[cur].ty),
                &term,
                &spec_of(nodes, cur, universe),
                prefix_src,
                options,
                explicit_pi_layers(&nodes[cur].ty) > 0,
            );
            // **G-21**：根因现场 = 交出来的项、当前目标、以及各假设的**书写类型**
            // （`intro h` 的假设类型就是声明类型的一段 —— 夹具里 `h : mymem a A`
            // 正是那一段）。只在错误路径上多走一遍源级 AST（零内核调用 ✓）。
            let note = omitted_argument_note(
                defs,
                std::iter::once(expr)
                    .chain(std::iter::once(&nodes[cur].ty))
                    .chain(
                        context_binders(nodes, cur)
                            .iter()
                            .filter_map(|b| b.ty.as_deref()),
                    ),
            );
            Err(mismatch_error(
                kind,
                message,
                &expected,
                &actual,
                note,
                short_application_here(defs, expr).or(unfed),
                span,
            ))
        }
        Some(Judgement::Error {
            code,
            message,
            kind,
        }) => by_defer::exact_error(defer, cur, span, code, message, kind),
        None => unreachable!("judge returns one judgement per term"),
    }
}

/// prelude 里以 **def** 形态存在的「单构造子类型」→ 它的构造子式引理。
///
/// **单一真相源在 `compile::elab::builtin_constructor_of`**（`⟨…⟩` 的 elab
/// 也要用它）：两处各写一份必然分叉。
use crate::compile::elab::builtin_constructor_of;

/// `constructor` / `left` / `right` / `use` 的公共主体。
///
/// **先把目标展开到归纳头**再选构造子（`x ∈ B ∩ C` 要 `Set.mem` → `Set.inter`
/// 两层才露出 `And`；只展开一层时学习者看到「`constructor` 需要目标是归纳类型，
/// 但当前目标的头 `Set.inter` 不在归纳表里」——而目标明明就是集合成员关系）。
///
/// 展开出来的形态**临时写回节点**再 `apply`：`apply` 的合一读的是
/// `nodes[cur].ty`，不写回就还是拿 `a ∈ B ∩ C` 去对齐 `And.intro` 的
/// `And a b`（实测报「目标不匹配」）。apply 之后**还原**原目标——子目标已经
/// 建好，还原只是让目标面板继续显示记法形态（教学更好读）。
#[allow(clippy::too_many_arguments)]
fn ctor_tactic<'a>(
    index: usize,
    what: &str,
    span: Span,
    nodes: &mut Vec<GoalNode>,
    worklist: &mut Vec<usize>,
    universe: &[String],
    prefix_src: &str,
    options: &CompileOptions,
    inductives: &InductiveTable<'_>,
    defs: &DefTable,
    ctx: &crate::compile::elab::ElabCtx<'a, '_>,
    env: Option<&mut crate::compile::elab::InplaceEnv<'_, 'a>>,
) -> Result<(), CompileError> {
    let cur = *worklist
        .last()
        .ok_or_else(|| tactic_error("by 块里没有待解目标", span))?;
    let spec = spec_of(nodes, cur, universe);
    let original = nodes[cur].ty.clone();
    let unfolded = goal_unfolded_to_inductive(
        &original,
        inductives,
        defs,
        &spec.binders,
        prefix_src,
        options,
    );
    nodes[cur].ty = unfolded.clone();
    // ⚠ 这个闭包要**同时**可变借 `nodes` 与 `env` ⇒ 两个都当参数传进去，
    // 让借用检查器看清"它们不是同一个东西"（否则 `env` 会被闭包整体捕获 ✗）。
    let result = (|nodes: &mut Vec<GoalNode>,
                   env: Option<&mut crate::compile::elab::InplaceEnv<'_, 'a>>| {
        let ctor = nth_constructor(inductives, &unfolded, index, span, what)?;
        apply_tactic(
            &ctor, span, nodes, worklist, universe, prefix_src, options, defs, ctx, env, None,
        )
    })(nodes, env);
    if let Some(node) = nodes.get_mut(cur) {
        node.ty = original;
        // 构造子糖的脊覆盖全部层 ⇒ 标 `@`，否则严格档误判"用户写了位置隐式实参" ✗。
        if let NodeKind::Apply { explicit, .. } = &mut node.kind {
            *explicit = true;
        }
    }
    result
}

/// 目标**头**那个归纳的名字：`And A B` → `And`；记法目标 `A ∧ B` → 它的
/// **目标名** `And`（`Expr::Notation` 的 `target`）——`by` 引擎吃的是源 AST，
/// 记法节点还没展开，所以两种形态都要认。
fn goal_head_name(ty: &Expr) -> Option<&str> {
    if let Expr::Notation { target, .. } = ty {
        return Some(target);
    }
    let (head, _) = spine_of(ty);
    match head {
        Expr::Ident { name, .. } | Expr::UniverseApp { name, .. } => Some(name),
        _ => None,
    }
}

/// 目标头那个归纳的构造子（**声明顺序**，来自前端自己的归纳表）。
fn goal_constructors<'t, 'a>(
    inductives: &'t InductiveTable<'a>,
    ty: &Expr,
) -> Option<&'t [MatchCtor<'a>]> {
    let name = goal_head_name(ty)?;
    inductives.get(name).map(|info| info.ctors.as_slice())
}

/// 取目标头归纳的第 `index` 个构造子，包成一个可直接交给 `apply` 的项。
///
/// 找不到归纳 / 构造子不够都报**教学错误**（说清是哪个名字、有几个构造子），
/// 不做静默回退：`constructor` 这类糖一旦猜错，学习者看到的是内核的裸类型不符。
fn nth_constructor<'t, 'a>(
    inductives: &'t InductiveTable<'a>,
    ty: &Expr,
    index: usize,
    span: Span,
    what: &str,
) -> Result<Expr, CompileError> {
    let head = goal_head_name(ty).unwrap_or("?").to_string();
    let Some(ctors) = goal_constructors(inductives, ty) else {
        // 内建兜底：prelude 里有几个「类型构造子」是 **def** 而不是 inductive
        // ——`Iff A B` 展开成 `And (A -> B) (B -> A)`（`PRELUDE_L1_SRC`），
        // 归纳表里当然没有它，但 `Iff.intro` 存在且签名正确，Lean 里 `Iff`
        // 本来就是 structure ⇒ `constructor` 该能用（实测改前报「不在归纳表里」）。
        // **只列语言自己 prelude 定义的**：课程/用户自定义的 def 不猜——
        // 猜错会让学习者看到内核的裸类型不符，比一句人话报错糟得多。
        if index == 0 {
            if let Some(name) = builtin_constructor_of(&head) {
                return Ok(Expr::Ident {
                    name: name.to_string(),
                    span,
                });
            }
        }
        return Err(tactic_error(
            format!(
                "`{what}` 需要目标是**归纳类型**，但当前目标的头 `{head}` 不在归纳表里\
                 （它可能是公理、定义，或者是一个函数目标——先 `intro` 拆开试试）"
            ),
            span,
        ));
    };
    let Some(ctor) = ctors.get(index) else {
        return Err(tactic_error(
            format!(
                "`{what}` 需要目标至少有 {} 个构造子，但 `{head}` 只有 {} 个",
                index + 1,
                ctors.len()
            ),
            span,
        ));
    };
    Ok(Expr::Ident {
        name: ctor.canonical.clone(),
        span,
    })
}

/// 对 `term` 在当前目标上下文做 kernel 判定（`judge_terms`）。
// 参数已 8 个（0.62.0 起多一个 `universe`：判定合成声明要带声明的宇宙
// 参数，见 `docs/design/by-tactics.md` §12）。为压 clippy 把参数打包成
// 结构体只会给热路径加一层间接，得不偿失。
#[allow(clippy::too_many_arguments)]
fn judge_with_levels(
    prefix_src: &str,
    options: &CompileOptions,
    nodes: &[GoalNode],
    worklist: &[usize],
    cur: usize,
    universe: &[String],
    terms: &[&str],
    defs: &DefTable,
) -> Option<Judgement> {
    let spec = spec_of_for_judge(nodes, cur, defs, universe, prefix_src, options);
    let _ = worklist;
    judge_terms(prefix_src, options, &spec, terms)
        .into_iter()
        .next()
}

#[allow(clippy::too_many_arguments)]
fn judge(
    prefix_src: &str,
    options: &CompileOptions,
    nodes: &[GoalNode],
    worklist: &[usize],
    cur: usize,
    universe: &[String],
    terms: &[&str],
) -> Option<Judgement> {
    let spec = spec_of(nodes, cur, universe);
    let _ = worklist;
    judge_terms(prefix_src, options, &spec, terms)
        .into_iter()
        .next()
}

/// [`judge`] 的**严格**版本：绕过乐观批次，当场判（只有需要读结论本身的
/// tactic 才用它，见 `Tactic::Assumption`）。
///
/// 返回**一条候选一个判定**（与 `terms` 同序）✓ —— 调用方要按结论**挑**哪条
/// 候选命中（`assumption`），所以这里**绝不能塌缩** ✗。
///
/// ⚠ **G-110**：这里以前 `.into_iter().next()` 把列表塌缩成 `Option<Judgement>`
/// ⇒ `assumption` 的 `position` 只可能返回 `0` ⇒ 永远只挑最新那条假设 ✗
/// （Lean 4 `findLocalDeclWithType?` 是「最新优先、**搜遍全部**」）。
#[allow(clippy::too_many_arguments)]
fn judge_strict(
    prefix_src: &str,
    options: &CompileOptions,
    nodes: &[GoalNode],
    worklist: &[usize],
    cur: usize,
    universe: &[String],
    terms: &[&str],
) -> Vec<Judgement> {
    let spec = spec_of(nodes, cur, universe);
    let _ = worklist;
    judge_terms_strict(prefix_src, options, &spec, terms)
}

/// **G-110 的逃生门**：`SOKO_ASSUMPTION_FIRST_ONLY=1` ⇒ `assumption` 回到
/// 「只看最新那条假设」的塌缩行为，**只用于反向验证**
/// （关掉新闸 ⇒ `docs/gaps/repro/G110-*.sh` 必须重新 exit 0）✓。
///
/// 与 `crate::judge` 的 `SOKO_JUDGE_INPLACE` 同一纪律：只读一次环境 ✓；
/// 默认档 = 修好后的行为（搜遍全部）✓。
fn assumption_first_only() -> bool {
    static FIRST_ONLY: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *FIRST_ONLY.get_or_init(|| std::env::var("SOKO_ASSUMPTION_FIRST_ONLY").is_ok_and(|v| v == "1"))
}

/// **目标改写的内核验收**：`new_ty` 与当前目标**定义相等**吗？（`unfold` 用）
///
/// 做法（不发明新机制）：把 `new_ty` 当成**一条假设的类型**塞进望远镜，把**当前
/// 目标**当成目标，然后判「那条假设本身」这个候选 —— 它类型正确 ⇔ 两者 defeq ✓。
/// 走的是 `exact` 的**同一份**内核判等（`judge_terms`），**不做文本比对** ✓。
///
/// 为什么要它：`unfold` 的源级展开是"按名字对齐实参"的近似（`UnfoldAlign`），读法
/// 选错会展开出一个**错的目标** ✗ —— 那种错误绝不能静默提交（用户看到的目标会变成
/// 胡说八道，报错落在后面几条 tactic 上，离根因很远）。
///
/// ⚠ 批次语义：`by` 块里 `judge_terms` 走**乐观批次**（先答 `Match`、跑完一次判完）
/// ⇒ 万一这条验收乐观地放过了，`flush_batch` 会当场判红、`run_by` 严格重跑 ⇒
/// **判定不变** ✓（这正是批次机制的设计前提）。
/// 在**当前节点及其祖先**里找那个假设（与 [`canonicalize_binder_type`] 同一条路：
/// `intro` 出来的假设挂在祖先节点的 `intros` 上 ✓；`have` 出来的假设是祖先节点自己的
/// `NodeKind::Have { ty }`，不在 `intros` 里 ✓）⇒ 「假设住在哪」的两种位置。
#[derive(Clone, Copy)]
enum BinderRef {
    /// 祖先节点 `intros` 里的第 `slot` 个（`intro` 引入）。
    Intro(usize, usize),
    /// 祖先节点本身是一个 `have`（`NodeKind::Have`，类型在它的 `ty` 字段）。
    Have(usize),
}

fn find_binder(nodes: &[GoalNode], mut id: Option<usize>, name: &str) -> Option<BinderRef> {
    while let Some(i) = id {
        // `have` 假设：它的 binder 在**组装时**包成 `let`（见 `NodeKind::Have`），
        // 但语义上它和 `intro` 假设一样在上下文里（`context_binders` 早已把它算进去）；
        // 之前 `find_binder` 只查 `intros` ⇒ `unfold … at <have 名>` 误报「没有假设」✗。
        // 同一节点上 `Have` 晚于它的 `intros` 建立（`have` 之后才把节点改成 `Have`）
        // ⇒ 同名遮蔽时先认 `Have`（与 `context_binders` 的先后一致）。
        if let NodeKind::Have {
            name: have_name, ..
        } = &nodes[i].kind
        {
            if have_name == name {
                return Some(BinderRef::Have(i));
            }
        }
        if let Some(slot) = nodes[i].intros.iter().position(|b| b.name == name) {
            return Some(BinderRef::Intro(i, slot));
        }
        id = nodes[i].parent;
    }
    None
}

/// `unfold … at h` 的**内核验收**：把展开后的类型当**目标**，问「假设 `h` 自己能不能
/// 证明它」—— 能 ⇒ 展开后的类型与 `h` 原来的类型**定义相等** ✓。
///
/// 与 [`goal_rewrite_is_defeq`] 同一份判等（`judge_terms` ⇒ `exact` 那条内核路 ✓），
/// **不做文本比对** ✓（硬规则 4）。假设的类型是要被真的换掉的 ⇒ 这一道闸不能省：
/// 源级展开是按名字对齐实参的近似，读法选错就会把假设改成**另一个命题** ✗。
fn hyp_rewrite_is_defeq(
    spec: &OpenGoalSpec,
    new_ty: &str,
    hyp: &str,
    prefix_src: &str,
    options: &CompileOptions,
) -> bool {
    let mut probe = spec.clone();
    probe.ty = new_ty.to_string();
    matches!(
        judge_terms(prefix_src, options, &probe, &[hyp])
            .into_iter()
            .next(),
        Some(Judgement::Match)
    )
}

fn goal_rewrite_is_defeq(
    spec: &OpenGoalSpec,
    new_ty: &str,
    prefix_src: &str,
    options: &CompileOptions,
) -> bool {
    let mut probe = spec.clone();
    probe.binders.push(GoalBinderSpec {
        name: "__soko_unfold_h".to_string(),
        ty: Some(new_ty.to_string()),
    });
    matches!(
        judge_terms(prefix_src, options, &probe, &["__soko_unfold_h"])
            .into_iter()
            .next(),
        Some(Judgement::Match)
    )
}

/// 目标头是不是 `Iff`：点名形态（`Iff A B`）或记法形态（`A ↔ B`）。
///
/// 与 [`goal_head_name`] 同口径（记法节点读 `target`）：`↔` 在源 AST 里是
/// `Notation { target: "Iff" }`，不是 `Iff` 应用节点。
///
/// `pub(crate)`：quick-fix 的 rfl 建议（`crate::suggest`）用**同一份**判据
/// ——「什么算 `Iff` 头」只允许有一个实现。
pub(crate) fn iff_head(goal: &Expr) -> bool {
    if let Expr::Notation {
        target, lhs, rhs, ..
    } = goal
    {
        return target == "Iff" && lhs.is_some() && rhs.is_some();
    }
    let (head, args) = spine_of(goal);
    matches!(head, Expr::Ident { name, .. } if name == "Iff") && args.len() >= 2
}

/// `rfl` 候选：目标 `Eq α x y` → `Eq.refl.{u} α x`；目标 `Iff A B` → `Iff.rfl`
/// （两边是否相等**一律由 kernel 判定** —— 与 Lean 4 的 `@[refl] Iff.refl`
/// 同口径：`Iff` 只在两边 defeq 时过，不 defeq 一律判红）。
///
/// **2026-10-11（设计 `docs/design/set-option-pp.md` §4）**：`Iff` 分支的候选从
/// 裸 `Iff.refl` 改成 **`Iff.rfl`** —— 对齐 Lean 的
/// `macro_rules | `(tactic| rfl) => `(tactic| exact Iff.rfl)`（`Init/Core.lean:1029`），
/// 也让生成的证明项在**真 Lean 4** 里逐字合法（`Iff.refl` 在 core 里要**显式**实参）。
/// 两者在本仓同义（`Iff.rfl {A : Prop} : Iff A A`）⇒ 判定不变，只是项的名字换了。
///
/// 返回 `(判定用文本, 闭合用 AST)`：**AST 直接构造**，不再把文本回读一遍。
/// 回读要认识记法（`Eq.refl.{1} (Set α) ((A ᶜ) ∪ B)` 里的符号），而 `by` 引擎
/// 手里没有记法表——构造 AST 从根上绕开这条文本往返（G-04 第二刀实测：记法
/// 操作数上的 `by rfl` 曾整条判红）。
fn rfl_candidate(goal: &Expr) -> Option<(String, Expr)> {
    // `Iff` 头（记法 `A ↔ B` 或点名 `Iff A B`）：候选 `Iff.rfl`。
    // **不需要**任何实参 —— `Iff.rfl {A : Prop} : Iff A A` 的 `A` 由期望类型
    // 定死，所以这里不必像 `Eq` 那样退回内核 pp 去补隐式实参（记法形态直接认）。
    if iff_head(goal) {
        return Some((
            "Iff.rfl".to_string(),
            Expr::Ident {
                name: "Iff.rfl".to_string(),
                span: goal.span(),
            },
        ));
    }
    let (head, args) = spine_of(goal);
    let level = match head {
        Expr::Ident { name, .. } if name == "Eq" => "0".to_string(),
        Expr::UniverseApp { name, levels, .. } if name == "Eq" && levels.len() == 1 => {
            levels[0].clone()
        }
        _ => return None,
    };
    if args.len() < 3 {
        return None;
    }
    let alpha = atom_text(args[0]);
    let a = atom_text(args[1]);
    // 判定用文本会**回读成项**再判 ⇒ 不写 `@` 就被严格档当成位置隐式实参 ✗（a6 实测）
    let text = format!("@Eq.refl.{{{level}}} {alpha} {a}");
    let span = goal.span();
    let refl = Expr::UniverseApp {
        name: "Eq.refl".to_string(),
        levels: vec![level],
        span,
    };
    // 脊标 `@`：`Eq.refl` 的整条望远镜逐位写全（`α` 是隐式位）⇒ 本来就是 `@` 形态
    let applied = e_app_at(refl, args[0].clone(), span);
    let expr = e_app_at(applied, args[1].clone(), span);
    Some((text, expr))
}

/// 原子位的文本：**与 `render_atom` 同源**（复合式补括号）。
///
/// 曾经这里自己维护一份括号清单，漏了 `Let`/`Match`/`Notation`——`rfl` 候选
/// `Eq.refl.{1} (Set α) (Aᶜ) ∪ B` 因此被读成 `(Eq.refl … Aᶜ) ∪ B`（G-04 第二刀
/// 实测：记法操作数上的 `by rfl` 全红）。括号规则只允许有一个实现。
fn atom_text(expr: &Expr) -> String {
    crate::proof::render_atom(expr)
}

fn tactic_error(msg: impl Into<String>, span: Span) -> CompileError {
    CompileError::elab(ErrorKind::ElabTacticFailed, msg, span)
}

#[cfg(test)]
mod assumption_search_tests {
    use crate::compile::{check_document, DeclStatus};
    use crate::parse;

    /// **G-110**：`assumption` 必须搜遍**全部**局部假设（与 Lean 4
    /// `findLocalDeclWithType?` 的「最新优先、搜遍全部、取第一个 defeq 命中」对齐）
    /// —— 命中的假设**不是上下文里最新那条**时也必须过 ✓。
    ///
    /// 反向判据在**进程外**（`SOKO_ASSUMPTION_FIRST_ONLY=1` 逃生门，见
    /// [`super::assumption_first_only`]）：复现件
    /// `docs/gaps/repro/G110-assumption-only-checks-the-newest-hypothesis.sh` 必须
    /// 在那档下重新 exit 0 ✓。
    #[test]
    fn assumption_searches_every_hypothesis_not_just_the_newest() {
        let src = "theorem t (a b : Prop) (ha : a) (hb : b) : a := by assumption\n";
        let report = check_document(&parse(src).unwrap());
        assert!(report.errors.is_empty(), "{:?}", report.errors);
        let d = report
            .decls
            .iter()
            .find(|d| d.name.as_deref() == Some("t"))
            .unwrap();
        assert_eq!(d.status, DeclStatus::Checked);
    }

    /// 同一条判据的**反向形状**：候选里真的没有能证明目标的假设时**仍然判红**
    /// （搜遍全部 ≠ 放宽判据）✓。
    #[test]
    fn assumption_still_fails_when_no_hypothesis_matches_the_goal() {
        let src = "theorem t (a b : Prop) (hb : b) : a := by assumption\n";
        let report = check_document(&parse(src).unwrap());
        assert!(!report.errors.is_empty());
        assert_eq!(report.errors[0].code(), "elab-tactic-failed");
    }
}
