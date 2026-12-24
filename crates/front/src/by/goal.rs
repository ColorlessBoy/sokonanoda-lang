//! `by` 目标树节点、`apply` 子目标层与**依赖层的证人代入**（自 `by.rs` 拆出：
//! 那个文件在行数棘轮红线上，`AGENTS.md` 硬规则 5 —— 同 `by_probe.rs` 的由来；
//! `docs-lint.py` ⑨）。
// 本文件提到的 `docs/**` 指针都指向**已收口删除**的设计文档（原文在 git 历史里）：要读原文用 `git log --all -- <path>`。doc-refs: history-only
use crate::ast::{Binder, Expr, Pattern};
use crate::spine::{beta_normalize, substitute};

/// 节点解决方案：洞 / 已闭合术语 / `apply`（f 应用于若干实参，其中子目标
/// 实参指向节点 id）。
#[derive(Clone)]
pub(super) enum NodeKind {
    Hole,
    Closed(Expr),
    Apply {
        f: Expr,
        args: Vec<ApplyArg>,
        /// 全显式脊（隐式位已由合一填好）⇒ 标 `@` 形态；只有 `ctor_tactic` 置 `true` ✗。
        explicit: bool,
    },
    /// `cases`（设计 `docs/design/course-lean-style.md` L3.1）：降低成一个
    /// `match`——臂体是各自组装出来的项，递归子/iota 由**既有的 `match`
    /// 降低路径**处理（`compile/elab.rs`），引擎不手搓 recursor。
    Cases {
        scrutinee: Expr,
        arms: Vec<CasesArmNode>,
    },
    /// `have h : T := t`（L3.6）：降低成 **let 的应用形态**
    /// `(fun (h : T) => <body>) t`。
    ///
    /// 为什么用应用而不是 `Expr::Let`：引擎的上下文模型是「沿父链的
    /// `intros`」，`Have` 只要在父链上贡献一个 binder（`h : T`）就进了**所有**
    /// 判定（`judge_infer` 的 binder 规格）与组装；包成 lambda + 应用之后，
    /// `t : T` 由**内核**在应用处再判一次。`Expr::Let` 还要动 `judge.rs` 的
    /// 回读路径（设计 L3.6 原估 150–250 行），这条路 ~40 行就够。
    Have {
        /// 引入的假设名。
        name: String,
        /// 它的类型（**必填**：本语言不做隐式实参推断，省了就判不了 `t : T`）。
        ty: Expr,
        /// 值：项，或**已组装好的**嵌套 `by` 块结果（`assemble` 出来的项）。
        value: Expr,
        /// 引入 `h` 之后继续解的目标节点。
        body: usize,
    },
}

/// `cases` 的一个分支在目标树里的落点。
#[derive(Clone)]
pub(super) struct CasesArmNode {
    pub(super) pattern: Pattern,
    /// 子目标节点 id。
    pub(super) node: usize,
    /// `node.intros` 的**前多少个**是模式绑定的分支假设——它们**不包 lambda**
    /// （由 `match` 的模式绑定），其余（臂体里自己 `intro` 的）才包。
    pub(super) binders: usize,
}

#[derive(Clone)]
pub(super) enum ApplyArg {
    TypeParam(Expr),
    /// 子目标证明实参 + 该子目标**创建时**的目标类型（＝装配后那个证明项应有的类型）。
    ///
    /// 为什么把类型存在这里、不在 `assemble` 时读 `nodes[node].ty`：节点随后被
    /// `unfold`/`intro`/`cases` 就地改写（`nodes[node].ty` 只剩「剩余目标」），
    /// 装配一个已经证完的子目标时那个字段早就不是原目标类型了（#353 P0-1 实测：
    /// 拿它给 `let` 标注会报 `elab-unknown-identifier a`）。
    SubGoal {
        node: usize,
        ty: Expr,
    },
}

/// **`Clone` 是 r22 要的**：失败后的**探针**要在克隆出来的引擎状态上逐条试后面的
/// tactic（失败即丢弃克隆 = 回滚 ✓）。只在**失败路径**上克隆 ✓（成功路径零开销）。
#[derive(Clone)]
pub(crate) struct GoalNode {
    pub(super) ty: Expr,
    pub(super) intros: Vec<Binder>,
    pub(super) parent: Option<usize>,
    pub(super) kind: NodeKind,
    /// `apply_tactic` 建的这个子目标吃掉的那层 Π binder 名（根 / `cases` /
    /// `have` / `exfalso` 节点为 `None`）——它被关掉时，把承接的值代回**同一次
    /// `apply`** 的兄弟子目标里的自由出现（依赖字段 `p w` 里的 `w`）。
    pub(super) layer: Option<String>,
}

/// 开一个**根洞节点**（r22 探针在克隆状态上重建初始目标用；`by_probe` 看不到
/// `NodeKind` 的私有字段 ⇒ 由这里给出，与 `run_by_inner` 的根节点**同一构造**）。
pub(crate) fn open_node(ty: Expr, intros: Vec<Binder>) -> GoalNode {
    GoalNode {
        ty,
        intros,
        parent: None,
        kind: NodeKind::Hole,
        layer: None,
    }
}

/// 关掉带 `layer` 的子目标后，把它的证人值代回**同一次 `apply`** 建的兄弟子目标。
///
/// 依赖字段 `p w` 里的 `w` 要等证人位被关掉后才知道值：`use g y` / `apply c; exact z`
/// 交出证人后，兄弟目标 `f w = y` 必须变成 `f (g y) = y`（否则它显示一个上下文里
/// 没有的 `w`，后续 `exact h y` 还会被判 `unknown identifier w`）。
///
/// 只动 `parent` 相同且 `layer` 非空的兄弟：根 / `cases` 臂 / `have` 体 / `exfalso`
/// 节点 `layer` 为 `None`，别的分支里碰巧同名的上下文变量也不受影响。
pub(super) fn propagate_closed_layer(nodes: &mut [GoalNode], closed: usize, expr: &Expr) {
    let Some(name) = nodes.get(closed).and_then(|n| n.layer.clone()) else {
        return;
    };
    if name.is_empty() {
        return;
    }
    let parent = nodes[closed].parent;
    let mut sigma = std::collections::HashMap::new();
    sigma.insert(name, expr.clone());
    for (id, node) in nodes.iter_mut().enumerate() {
        if id == closed || node.parent != parent || node.layer.is_none() {
            continue;
        }
        node.ty = beta_normalize(&substitute(&node.ty, &sigma));
    }
}
