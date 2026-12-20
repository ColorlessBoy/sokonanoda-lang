//! 结论实参位里**嵌套层参数**的对齐（`spine.rs::unify_spine` 的辅助模块；#347）。
//!
//! 为什么单独成模块：`spine.rs` 在判据 ⑨（生产源码行数棘轮）上是**只许减不许增**
//! 的存量文件；#347 新加的嵌套对齐 + 从 `spine.rs` 迁出的
//! [`conclusion_arg_compatible`] 放在独立文件里，`spine.rs` 只留调用点。
//!
//! 背景（#347 实测）：`apply hg` 里 `hg : ∀ a b, s a b → t (g a) (g b)`，结论
//! `t (g a) (g b)` 里的层参数 `a`/`b` **嵌在** `g a`/`g b` 里，不在顶层实参位；
//! 旧 `unify_spine` 只收顶层裸 `Ident` ⇒ σ 缺 `a`/`b`，`conclusion_arg_compatible`
//! 又把 `g a` 对 `g (f x)` 的实参个数差（`a` 对 `f x`）当「容忍」⇒ 返回空 σ，
//! 子目标域 `s a b` 留着自由 `a`/`b`（后续 `exact` 报 unknown identifier）。
//!
//! 本模块只做**源级结构对齐**（不判等、不调内核）：把结论里含层名的实参与目标
//! 同位实参按「头 + 实参」逐步对齐，层名出现处写入 `层名 → 目标子项`；对不上就
//! 返回 `false`，让调用方走既有的失败链（内核 pp 归一 / 头展开 / 内核判等）。

use std::collections::HashMap;

use crate::apply_probe::is_universe_domain;
use crate::ast::Binder;
use crate::spine::{same_head, same_shape, spine_with_notation};
use crate::Expr;

/// 层名是否出现在 `expr` 里（`Expr::mentions` 口径；同名 binder 的遮蔽在
/// `match_layer_arg` 的 `Lambda`/`Forall`/`Let` 分支里**先剔层名**再递归）。
fn mentions_any(expr: &Expr, layers: &[(String, Expr)]) -> bool {
    layers
        .iter()
        .any(|(name, _)| !name.is_empty() && expr.mentions(name))
}

/// `expr` 里是否出现**非宇宙域**的层名。
///
/// 用在「模板比目标多出的前导实参被右对齐丢掉」的地方：宇宙域层名（`α : Type`
/// 这类类型参数）允许晚一步由 `solve_type_params` / 上下文补（`Set.mem α a A`
/// 对记法 `a ∈ A` 的常见差位）；**项层参数**丢了则再也补不回来（`g a` 对 `g`），
/// 必须判不匹配。
fn mentions_non_universe_layer(expr: &Expr, layers: &[(String, Expr)]) -> bool {
    layers.iter().any(|(name, domain)| {
        !name.is_empty() && expr.mentions(name) && !is_universe_domain(domain)
    })
}

/// 对一组已对齐（右对齐、等长）的结论实参/目标实参逐位做嵌套层名对齐。
///
/// 返回 `false` = 某一位含层名却对不上 / 同一层名被要求绑定到不同结构 ⇒
/// 调用方（`unify_spine`）返回 `None`，交回既有失败链。
pub(crate) fn match_nested_layers(
    cargs: &[Expr],
    gargs: &[Expr],
    layers: &[(String, Expr)],
    sigma: &mut HashMap<String, Expr>,
) -> bool {
    debug_assert_eq!(cargs.len(), gargs.len());
    cargs
        .iter()
        .zip(gargs.iter())
        .all(|(carg, garg)| match_layer_arg(carg, garg, layers, sigma))
}

/// 同一层名再次出现时：必须绑到**同形**（忽略 span）的目标子项；冲突 ⇒ `false`。
fn bind_layer(name: &str, actual: &Expr, sigma: &mut HashMap<String, Expr>) -> bool {
    match sigma.get(name) {
        Some(prev) => same_ignoring_span(prev, actual),
        None => {
            sigma.insert(name.to_string(), actual.clone());
            true
        }
    }
}

/// 对齐一个结论实参 `template` 与目标同位实参 `actual`，把嵌套出现的层名写进 `sigma`。
///
/// * 裸层名 `Ident(name)` ⇒ 直接绑 `name → actual`（与旧顶层收集同一语义）；
/// * 不含任何层名 ⇒ 直接 `true`（相容性由 `unify_spine` 的结论校验负责）；
/// * 含层名 ⇒ 按结构递归：
///   - `App` / 记法 ⇒ [`spine_with_notation`] 拆头与实参，**右对齐**（内核 pp 丢
///     前导隐式实参，与 `unify_spine` 外层同一规则）；被丢掉的前导实参里若有
///     **非宇宙域**层名 ⇒ `false`（绑不上，如 `g a` 对 `g`）；
///   - `Lambda`/`Forall`/`Arrow`/`Let` ⇒ 同形递归（绑定类型 + 体）；
///   - 其余形状 ⇒ `false`（交给既有失败链，不猜）。
fn match_layer_arg(
    template: &Expr,
    actual: &Expr,
    layers: &[(String, Expr)],
    sigma: &mut HashMap<String, Expr>,
) -> bool {
    if !mentions_any(template, layers) {
        return true;
    }
    if let Expr::Ident { name, .. } = template {
        if layers.iter().any(|(n, _)| n == name) {
            return bind_layer(name, actual, sigma);
        }
    }
    match (template, actual) {
        (
            Expr::Lambda {
                binders: tb,
                body: tbody,
                ..
            },
            Expr::Lambda {
                binders: ab,
                body: abody,
                ..
            },
        )
        | (
            Expr::Forall {
                binders: tb,
                body: tbody,
                ..
            },
            Expr::Forall {
                binders: ab,
                body: abody,
                ..
            },
        ) => match_binder_block(tb, tbody, ab, abody, layers, sigma),
        (
            Expr::Arrow {
                domain: td,
                codomain: tc,
                ..
            },
            Expr::Arrow {
                domain: ad,
                codomain: ac,
                ..
            },
        ) => match_layer_arg(td, ad, layers, sigma) && match_layer_arg(tc, ac, layers, sigma),
        (
            Expr::Let {
                binder: tb,
                val: tv,
                body: tbody,
                ..
            },
            Expr::Let {
                binder: ab,
                val: av,
                body: abody,
                ..
            },
        ) => {
            let ty_ok = match (tb.ty.as_deref(), ab.ty.as_deref()) {
                (Some(t), Some(a)) => match_layer_arg(t, a, layers, sigma),
                (None, None) => true,
                _ => false,
            };
            if !ty_ok || !match_layer_arg(tv, av, layers, sigma) {
                return false;
            }
            // `let` 的 binder 只遮蔽体（不遮蔽它自己的值与类型）。
            let inner: Vec<(String, Expr)> = layers
                .iter()
                .filter(|(n, _)| n != &tb.name)
                .cloned()
                .collect();
            match_layer_arg(tbody, abody, &inner, sigma)
        }
        _ => match_app_layer_arg(template, actual, layers, sigma),
    }
}

/// `Lambda` / `Forall` 的 binder 块递归：逐 binder 对齐类型，并在进入体之前
/// 把**模板 binder 名遮蔽的同名层名**从 `layers` 里剔掉（否则 `fun (x : α) => x`
/// 里的绑定 `x` 会被误当成自由层参数去绑目标里的另一个变量）。
fn match_binder_block(
    tb: &[Binder],
    tbody: &Expr,
    ab: &[Binder],
    abody: &Expr,
    layers: &[(String, Expr)],
    sigma: &mut HashMap<String, Expr>,
) -> bool {
    if tb.len() != ab.len() {
        return false;
    }
    let mut inner: Vec<(String, Expr)> = layers.to_vec();
    for (t, a) in tb.iter().zip(ab.iter()) {
        match (t.ty.as_deref(), a.ty.as_deref()) {
            (Some(tt), Some(aa)) => {
                if !match_layer_arg(tt, aa, &inner, sigma) {
                    return false;
                }
            }
            (None, None) => {}
            _ => return false,
        }
        inner.retain(|(n, _)| n != &t.name);
    }
    match_layer_arg(tbody, abody, &inner, sigma)
}

/// 应用链 / 记法节点上的嵌套层名对齐（头同名、实参右对齐、逐位递归）。
fn match_app_layer_arg(
    template: &Expr,
    actual: &Expr,
    layers: &[(String, Expr)],
    sigma: &mut HashMap<String, Expr>,
) -> bool {
    let (thead, targs) = spine_with_notation(template);
    let (ahead, aargs) = spine_with_notation(actual);
    if !same_head(&thead, &ahead) {
        return false;
    }
    let n = targs.len().min(aargs.len());
    let t_off = targs.len() - n;
    let a_off = aargs.len() - n;
    if targs[..t_off]
        .iter()
        .any(|t| mentions_non_universe_layer(t, layers))
    {
        return false;
    }
    targs[t_off..]
        .iter()
        .zip(aargs[a_off..].iter())
        .all(|(t, a)| match_layer_arg(t, a, layers, sigma))
}

/// 结构相等（**忽略 span**）：在 `spine::same_shape` 之上补上它**有意保守**未覆盖
/// 的 `Lambda` / `Let`（E19 的合一判据只服务记法待定参数，这里还要服务
/// 「映射一致性」与结论校验）。
///
/// 为什么结论校验需要它：`(r • s) a b` 这种「记法节点在函数位」的表达式，
/// `spine_with_notation` 拆出来的头是 `Notation`，`headName(Notation)` 是
/// `None` ⇒ `conclusion_arg_compatible` 会把两个**自身同形**的记法应用判成
/// 不相容而误回退内核 pp 展开；同形短路直接放行 ✓。
pub(crate) fn same_ignoring_span(a: &Expr, b: &Expr) -> bool {
    if same_shape(a, b) {
        return true;
    }
    match (a, b) {
        (
            Expr::Lambda {
                binders: b1,
                body: o1,
                ..
            },
            Expr::Lambda {
                binders: b2,
                body: o2,
                ..
            },
        ) => same_binders(b1, b2) && same_ignoring_span(o1, o2),
        (
            Expr::Let {
                binder: b1,
                val: v1,
                body: o1,
                ..
            },
            Expr::Let {
                binder: b2,
                val: v2,
                body: o2,
                ..
            },
        ) => same_binder(b1, b2) && same_ignoring_span(v1, v2) && same_ignoring_span(o1, o2),
        _ => false,
    }
}

fn same_binders(a: &[Binder], b: &[Binder]) -> bool {
    a.len() == b.len() && a.iter().zip(b.iter()).all(|(x, y)| same_binder(x, y))
}

fn same_binder(a: &Binder, b: &Binder) -> bool {
    a.name == b.name
        && a.style == b.style
        && match (a.ty.as_deref(), b.ty.as_deref()) {
            (Some(x), Some(y)) => same_ignoring_span(x, y),
            (None, None) => true,
            _ => false,
        }
}

/// **结论校验的一对实参位是否相容**（C 子项，2026-10-12）：`true` = 相容（不拦），
/// `false` = 判为**真的不同** ⇒ 调用方当作"没匹配" ✓。
///
/// 判据（**记法感知 + 尾部容忍**，不调内核 ✓）：
/// * **应用/记法**（`spine_with_notation` 拆出来的实参个数**相同且 > 0**）⇒
///   头名必须相同（`Ident`/`UniverseApp` 只比名字 ✓），实参位逐个递归 ✓；
/// * **实参个数不同** ⇒ **不判**（`true`）—— 内核 pp 会丢**前导隐式实参**
///   （目标写 `x ∈ A` 只有 2 个操作数、codomain 的 pp 是 `Set.mem α x A` ✓），
///   个数差是**写法**差异不是语义差异 ⇒ 交给调用方既有的归一/内核兜底 ✓；
/// * **原子**（`Ident`/`UniverseApp`/`Sort`/`Num`）⇒ 逐字比 ✓；
/// * `Lambda`/`Arrow`/`Forall` ⇒ 结构递归（binder 类型 + 体 ✓）；
/// * **其余形状**（洞 / `by` / `match` / 集合字面量…）⇒ **不判**（`true`）✓。
///
/// 为什么需要它（实测）：`apply Eq.subst α (fun y => A y) x a` 在目标 `A x` 上
/// （`x`/`a` 写反）时 codomain `A a` 与目标 `A x` 同头、各 1 个实参位、σ 里
/// 一个名字都没有 ⇒ 旧判据 `Some({})` 静默通过 ✗；本条把 `a` 与 `x` 判成
/// **真的不同** ⇒ 落到 `apply` 的失败链（归一/展开/内核判等/报错）✓。
/// 而 `lib/Set` 的 `apply Set.ext …`（codomain 的 lambda 体是 `Set.mem x A`、
/// 目标写记法 `x ∈ A`）**仍然相容** ✓ —— 个数相同 ⇒ 递归到记法位按 target 拆 ✓。
pub(crate) fn conclusion_arg_compatible(a: &Expr, b: &Expr) -> bool {
    let (ha, aa) = spine_with_notation(a);
    let (hb, ab) = spine_with_notation(b);
    if aa.len() != ab.len() {
        return true;
    }
    if !aa.is_empty() {
        return same_head(&ha, &hb)
            && aa
                .iter()
                .zip(ab.iter())
                .all(|(x, y)| conclusion_arg_compatible(x, y));
    }
    match (a, b) {
        (Expr::Ident { name: x, .. }, Expr::Ident { name: y, .. }) => x == y,
        (Expr::UniverseApp { name: x, .. }, Expr::UniverseApp { name: y, .. }) => x == y,
        (Expr::UniverseApp { name: x, .. }, Expr::Ident { name: y, .. })
        | (Expr::Ident { name: x, .. }, Expr::UniverseApp { name: y, .. }) => x == y,
        (Expr::Sort { sort: x, .. }, Expr::Sort { sort: y, .. }) => x == y,
        (Expr::Num { value: x, .. }, Expr::Num { value: y, .. }) => x == y,
        (
            Expr::Lambda {
                binders: bx,
                body: ox,
                ..
            },
            Expr::Lambda {
                binders: by,
                body: oy,
                ..
            },
        ) => {
            bx.len() == by.len()
                && bx
                    .iter()
                    .zip(by.iter())
                    .all(|(p, q)| match (p.ty.as_deref(), q.ty.as_deref()) {
                        (Some(t1), Some(t2)) => conclusion_arg_compatible(t1, t2),
                        _ => true,
                    })
                && conclusion_arg_compatible(ox, oy)
        }
        (
            Expr::Arrow {
                domain: d1,
                codomain: c1,
                ..
            },
            Expr::Arrow {
                domain: d2,
                codomain: c2,
                ..
            },
        ) => conclusion_arg_compatible(d1, d2) && conclusion_arg_compatible(c1, c2),
        (
            Expr::Forall {
                binders: bx,
                body: ox,
                ..
            },
            Expr::Forall {
                binders: by,
                body: oy,
                ..
            },
        ) => {
            bx.len() == by.len()
                && bx
                    .iter()
                    .zip(by.iter())
                    .all(|(p, q)| match (p.ty.as_deref(), q.ty.as_deref()) {
                        (Some(t1), Some(t2)) => conclusion_arg_compatible(t1, t2),
                        _ => true,
                    })
                && conclusion_arg_compatible(ox, oy)
        }
        _ => true,
    }
}
