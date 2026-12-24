//! **#353 P0-1 / P0-3 回归**：`apply`/`constructor` 子目标里的 `cases` 在闭合时
//! 判红，以及 `unfold … at` 看不到 `have` 假设。
//!
//! 复现（issue #353，`repros/` 六件里的四件单文件版）：
//! * `apply And.right h` + `cases q with … => exact …`：开着（带 `sorry`）时假绿，
//!   闭合时 `elab-match-no-expected-type`（`cases` 的 `Match` 作为应用实参没有期望类型）；
//! * `constructor` + 两次 `cases`：同上；
//! * `apply And.right h x`（裸头 + 富余实参落到结果类型）：strict 第二趟被
//!   `args.len() <= k` 挡住 ⇒ 线性闭合时 `elab-implicit-argument-unsolved`；
//! * 子目标类型是 **def**（`U a`）且证明体是 `fun … => match …`：期望类型源经
//!   `Lambda` 往下传，`Expr::Match` 只拿到源级期望类型（kernel `expected` 为 `None`）。
//!
//! P0-3：`have h : T := …; unfold D at h` —— `find_binder` 只查 `intros`，把
//! `have` 假设（`NodeKind::Have` 的 `ty`）当成「没有假设」。

use super::{
    compile_fol, compile_fol_with, CheckEvent, CompileOptions, CompileOutput, Dialect, PreludeMode,
};
use crate::parse;

fn compile(src: &str) -> CompileOutput {
    let file = parse(src).unwrap_or_else(|e| panic!("parse: {e:?}\n{src}"));
    compile_fol(&file)
}

fn assert_checked(src: &str, name: &str) {
    let out = compile(src);
    assert_eq!(out.errors, vec![], "errors: {:?}\n{src}", out.errors);
    assert!(
        out.events
            .iter()
            .any(|e| matches!(e, CheckEvent::DeclarationChecked { name: n } if n == name)),
        "expected {name} checked; events: {:?}",
        out.events
    );
}

#[test]
fn apply_right_subgoal_cases_closes_cleanly() {
    // issue #353 最小复现（原文件：repros/repro-apply-cases.sokonanoda）。
    let src = "\
theorem t_apply_cases (a b : Prop) (h : a ∧ (a → b)) (q : a ∧ a) : b := by
  apply And.right h
  cases q with
  | intro h1 h2 => exact h1
";
    assert_checked(src, "t_apply_cases");
}

#[test]
fn constructor_subgoals_cases_closes_cleanly() {
    // issue #353（原文件：repros/repro-constructor-cases.sokonanoda）。
    let src = "\
theorem t_constructor_cases (a b : Prop) (q : a ∧ a) : a ∧ a := by
  constructor
  cases q with
  | intro h1 h2 => exact h1
  cases q with
  | intro h1 h2 => exact h2
";
    assert_checked(src, "t_constructor_cases");
}

#[test]
fn apply_with_surplus_arg_and_cases_subgoal_closes_in_strict() {
    // `apply And.right h x`：`And.right` 的 `b` 是变量，先解前导隐式才展开结果；
    // 富余实参 `x` 与 `cases` 子目标都落在展开后的结果层上（strict route③）。
    let src = "\
theorem t_surplus (a : Prop) (x : a) (h : a ∧ (∀ (c : a), a → a)) (q : a ∧ a) : a := by
  apply And.right h x
  cases q with
  | intro h1 h2 => exact h1
";
    assert_checked(src, "t_surplus");
}

#[test]
fn apply_subgoal_with_def_type_and_nested_match_closes() {
    // 子目标类型是 def（`U a`）：`apply` 只留下 `⊢ U a`，证明体 = `fun c hc => match …`；
    // `Expr::Match` 的期望类型来自 `Expr::Let` 标注 → `Lambda` 源码展开 → 分支。
    let src = "\
def U (a : Prop) : Prop := ∀ (c : Prop), c → a
theorem t_nested (a : Prop) (h : a ∧ (U a → a)) (q : a ∧ a) : a := by
  apply And.right h
  intro c
  intro hc
  cases q with
  | intro h1 h2 => exact h1
";
    assert_checked(src, "t_nested");
}

#[test]
fn open_exercise_with_case_subgoal_stays_open_without_error() {
    // 开着（`sorry`）仍走 open exercise：不因新检查把合法 `sorry` 练习打红。
    let src = "\
theorem t_open_accepted (a b : Prop) (h : a ∧ (a → b)) (q : a ∧ a) : b := by
  apply And.right h
  cases q with
  | intro h1 h2 => sorry
";
    let out = compile(src);
    assert_eq!(out.errors, vec![], "errors: {:?}", out.errors);
    assert!(
        out.events.iter().any(
            |e| matches!(e, CheckEvent::ExerciseOpen { name: Some(n) } if n == "t_open_accepted")
        ),
        "must stay open: {:?}",
        out.events
    );
    assert!(
        !out.events
            .iter()
            .any(|e| matches!(e, CheckEvent::DeclarationChecked { .. })),
        "an open exercise must not check as a closed proof"
    );
}

#[test]
fn unfold_at_have_binder_rewrites_have_type() {
    // issue #353 P0-3：`have` 假设（NodeKind::Have）此前 find_binder 找不到。
    let src = "\
def Box (P : Prop) : Prop := P ∧ P
theorem t_have_unfold (P : Prop) (h : Box P) : P := by
  have h1 : Box P := h
  unfold Box at h1
  exact And.left h1
";
    assert_checked(src, "t_have_unfold");
}

#[test]
fn unfold_at_have_then_reuse_in_later_steps() {
    // `unfold … at have` 改的是节点上的 Have.ty；后面步骤读上下文时要看到新类型
    // （原来只能再写一句 `have h2 : … := h1` 绕过）。
    let src = "\
def Box (P : Prop) : Prop := P ∧ P
theorem t_have_unfold_then_exact (P : Prop) (h : Box P) : P := by
  have h1 : Box P := h
  unfold Box at h1
  have h2 : P := And.left h1
  exact h2
";
    assert_checked(src, "t_have_unfold_then_exact");
}

#[test]
fn unfold_at_have_under_loose_dialect_too() {
    // 两档都认 `have` 假设（只改查找/写回，不碰判定）。
    let src = "\
def Box (P : Prop) : Prop := P ∧ P
theorem t_have_unfold_loose (P : Prop) (h : Box P) : P := by
  have h1 : Box P := h
  unfold Box at h1
  exact And.left h1
";
    let file = parse(src).unwrap();
    let options = CompileOptions::with_dialect(PreludeMode::Full, Dialect::Loose);
    let out = compile_fol_with(&file, &options);
    assert_eq!(out.errors, vec![], "errors: {:?}", out.errors);
    assert!(
        out.events
            .iter()
            .any(|e| matches!(e, CheckEvent::DeclarationChecked { name } if name == "t_have_unfold_loose")),
        "loose must check too: {:?}",
        out.events
    );
}
