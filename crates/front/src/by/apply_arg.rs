//! `apply`/`constructor` 的**子目标证明实参**：当组装出的证明里含 `cases` 产出的
//! `Expr::Match` 时，用带类型标注的 `let` 把子目标类型喂给它（#353 P0-1）。
//!
//! 为什么需要：`NodeKind::Apply` 把子目标证明原样当实参塞进 `Expr::App`。开着
//! （还有目标）时整份项不做完整 elaborate ⇒ 假绿；闭合时整份项才 elaborate，
//! `Match` 作为应用实参没有期望类型 ⇒ `elab-match-no-expected-type`。
//! 与 `NodeKind::Have` 同一条机械：`let _soko_subgoal : T := proof; _soko_subgoal`
//! —— `Expr::Let` 的标注给 `val` 期望类型，`Match`/`Lambda` 都能从它拿到。

use crate::ast::{Binder, BinderKind, Expr};
use crate::span::Span;

/// 组装出的项里有没有 `Expr::Match`（含嵌套在参数/lambda 里的）。
///
/// 只用来决定「子目标证明是否要包一层带类型标注的 `let`」——不是语义判断。
pub(super) fn expr_contains_match(e: &Expr) -> bool {
    match e {
        Expr::Match { .. } => true,
        Expr::App { fun, arg, .. }
        | Expr::Plus {
            lhs: fun, rhs: arg, ..
        } => expr_contains_match(fun) || expr_contains_match(arg),
        Expr::Lambda { binders, body, .. } | Expr::Forall { binders, body, .. } => {
            binders
                .iter()
                .any(|b| b.ty.as_deref().is_some_and(expr_contains_match))
                || expr_contains_match(body)
        }
        Expr::Arrow {
            domain, codomain, ..
        } => expr_contains_match(domain) || expr_contains_match(codomain),
        Expr::Let {
            binder, val, body, ..
        } => {
            binder.ty.as_deref().is_some_and(expr_contains_match)
                || expr_contains_match(val)
                || expr_contains_match(body)
        }
        Expr::Notation { lhs, rhs, .. } => {
            lhs.as_deref().is_some_and(expr_contains_match)
                || rhs.as_deref().is_some_and(expr_contains_match)
        }
        _ => false,
    }
}

/// 把子目标证明 `proof : ty` 包成 `let _soko_subgoal : ty := proof; _soko_subgoal`。
pub(super) fn typed_subgoal_arg(ty: Expr, proof: Expr) -> Expr {
    let name = "_soko_subgoal".to_string();
    Expr::Let {
        binder: Binder {
            name: name.clone(),
            ty: Some(Box::new(ty)),
            style: BinderKind::Explicit,
            span: Span::default(),
        },
        val: Box::new(proof),
        body: Box::new(Expr::Ident {
            name,
            span: Span::default(),
        }),
        span: Span::default(),
    }
}
