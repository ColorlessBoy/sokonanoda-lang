//! `apply` 的**失败边匹配档**之「**结论是层变量**」一档（issue #303）。
//!
//! 现场（2026-12-14 用户在证明卡里踩到）：目标 `∃ (x : α), P x`，
//! `Classical.byContradiction : (p : Prop) -> (Not p -> False) -> p` 的**结论就是
//! 显式 binder `p`** ⇒ 裸写 `apply Classical.byContradiction` 今天报「结果是 `p`，
//! 无法对齐当前目标」✗；手写实参 `apply Classical.byContradiction (∃ x, P x)` 才过。
//!
//! **Lean 4 对照**（`Meta/Tactic/Apply.lean:203-206`）：`forallMetaTelescopeReducing
//! eType i` 把前 `i` 层换成 metavariable，再 `isDefEq eType targetType` —— `i = n`
//! 时结论里的显式 binder **也是** metavariable，由目标赋值（`p := ∃ x, P x`），
//! 剩下的 `(Not p -> False)` 变成新目标。本子集不做项级 metavariable，只在这一档
//! 做**源级**「层名 := 目标」。
//!
//! 本模块只做**匹配**（不碰节点、不碰判定）：给出 `(消费的层数, σ)`，由 `by.rs` 照
//! 既有角色规则（类型参数 / 子目标）构造 `Apply` 节点；最终仍由内核终审。只在
//! **既有匹配全失败**之后调用 ⇒ 今天能过的输入逐字节不变 ✓。从 `by.rs` 拆出来是
//! 因为那个文件在存量的行数棘轮上（只许减不许增 ✓，见 `scripts/src-lines-baseline.json`）。

use std::collections::HashMap;

use crate::ast::{Expr, SortKind};
use crate::compile::elab::DefTable;

/// **逃生门**：`SOKO_APPLY_CONCLUSION=0`（或 `off`）⇒ 逐字节回到改动前（裸
/// `apply Classical.byContradiction` 重新报「目标不匹配」）。反向验证臂用它证明
/// 真的是这条修法（同 `SOKO_APPLY_PARTIAL` 的纪律）。
pub(crate) fn apply_conclusion_layer_enabled() -> bool {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ON.get_or_init(|| {
        !std::env::var("SOKO_APPLY_CONCLUSION").is_ok_and(|v| v == "0" || v == "off")
    })
}

/// 结论是层变量时的赋值：`p := 目标`（域是 `Prop` 的层才认）。
///
/// 只认域是 `Prop` 的层（`p`、`False.elim` 的动机位、`Or.elim` 的动机位都是这种
/// 形状）；其它域（`Type u` / 项类型）不猜 ⇒ 原样回落今天的 `apply` 诊断。
pub(crate) fn match_conclusion_layer(
    layers: &[(String, Expr)],
    codomain: &Expr,
    goal: &Expr,
) -> Option<HashMap<String, Expr>> {
    if !apply_conclusion_layer_enabled() {
        return None;
    }
    let Expr::Ident { name, .. } = codomain else {
        return None;
    };
    let (_, domain) = layers.iter().find(|(n, _)| n == name)?;
    if !matches!(
        domain,
        Expr::Sort {
            sort: SortKind::Prop,
            ..
        }
    ) {
        return None;
    }
    // 目标在 `by` 里是命题（定理目标）⇒ 可以赋给 `(p : Prop)`。若不成立，组装出的
    // 候选由内核终审拒绝（tactic 只放行候选，判定仍在内核 ✓）。
    Some(HashMap::from([(name.clone(), goal.clone())]))
}

/// `apply` 的**失败边匹配档汇合点**：两档都只放宽接受面。先试部分应用
/// （`i < n`，issue #10），再试结论层反解（`i = n` 的「结论是层变量」形状，
/// issue #303）。
pub(crate) fn match_apply_tail(
    layers: &[(String, Expr)],
    codomain: &Expr,
    goal: &Expr,
    defs: &DefTable,
) -> Option<(usize, HashMap<String, Expr>)> {
    crate::apply_partial::match_partial(layers, codomain, goal, defs).or_else(|| {
        match_conclusion_layer(layers, codomain, goal).map(|sigma| (layers.len(), sigma))
    })
}
