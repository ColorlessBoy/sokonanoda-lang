//! **issue #309**：prelude 的 `Or.elim` 参数顺序对齐 Lean 4 core（`h` 在前）之后的
//! 用户可见行为（真 CLI + 真内核，不经 `crates/front` 单测内部通道）。
//!
//! 判据形状（断言用户可见的结果：判卷退出码 + 事件 + 目标面板文本）：
//!   * `apply Or.elim h`（`h : P ∨ Q`，目标 `R`）⇒ 目标面板**正好两支**
//!     `P → R`、`Q → R`；后续 `exact hp` / `exact hq` 收口 ⇒ `decl.checked`、exit 0；
//!   * 旧写法 `apply @Or.elim P Q R`（省略 `h`）⇒ 首个目标变成 `P ∨ Q`（不再直接给两支）；
//!   * 旧顺序完整证明项 `@Or.elim P Q R f g h` ⇒ 内核拒绝（exit 1 + diagnostic）。
//!
//! 反向验证：把 `prelude/L1.sokonanoda` 的 `Or.elim` 改回旧序 `(f) (g) (h)` ⇒
//! 第一条 `apply Or.elim h` 判红（issue 里的原始现象）。

use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

static COUNTER: AtomicU64 = AtomicU64::new(0);

/// 临时模块根（不需要课程库；只用 prelude）。不写 `courses/**`。
struct Fixture {
    dir: PathBuf,
    entry: PathBuf,
}

impl Fixture {
    fn new(tag: &str, body: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "sokonanoda-apply-or-elim-{tag}-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create temp module root");
        std::fs::write(dir.join("sokonanoda.toml"), "name = \"apply-or-elim\"\n")
            .expect("write manifest");
        let entry = dir.join("Canvas.sokonanoda");
        std::fs::write(&entry, body).expect("write entry");
        Self { dir, entry }
    }

    fn run(&self, args: &[&str]) -> std::process::Output {
        Command::new(env!("CARGO_BIN_EXE_sokonanoda"))
            .args(args)
            .env("SOKONANODA_CACHE_DIR", self.dir.join(".cache"))
            .output()
            .expect("run sokonanoda")
    }

    fn grade_json(&self) -> (i32, Vec<serde_json::Value>) {
        let out = self.run(&["grade", "--json", self.entry.to_str().unwrap()]);
        (out.status.code().unwrap_or(-1), events(&out.stdout))
    }

    /// `query state --file <entry> --line L --col C` 的 `data`（目标面板）。
    fn state_at(&self, line: u32, col: u32) -> serde_json::Value {
        let out = self.run(&[
            "query",
            "state",
            "--file",
            self.entry.to_str().unwrap(),
            "--line",
            &line.to_string(),
            "--col",
            &col.to_string(),
        ]);
        assert!(
            out.status.success(),
            "query state 必须答得上（line {line} col {col}）：{}",
            String::from_utf8_lossy(&out.stderr)
        );
        serde_json::from_slice::<serde_json::Value>(&out.stdout).expect("query state is JSON")
            ["data"]
            .clone()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn events(stdout: &[u8]) -> Vec<serde_json::Value> {
    String::from_utf8_lossy(stdout)
        .lines()
        .filter(|line| !line.trim().is_empty())
        .map(|line| serde_json::from_str(line).expect("every stdout line is JSON"))
        .collect()
}

fn diagnostics(events: &[serde_json::Value]) -> Vec<&serde_json::Value> {
    events
        .iter()
        .filter(|e| e["type"] == "diagnostic")
        .collect()
}

fn checked_names(events: &[serde_json::Value]) -> Vec<String> {
    events
        .iter()
        .filter(|e| e["type"] == "decl.checked")
        .map(|e| e["name"].as_str().unwrap_or_default().to_string())
        .collect()
}

fn goal_texts(state: &serde_json::Value) -> Vec<String> {
    state["goals"]
        .as_array()
        .expect("goals array")
        .iter()
        .map(|g| g["goal"].as_str().unwrap_or_default().to_string())
        .collect()
}

const SPLIT: &str = concat!(
    "theorem or_elim_split (P Q R : Prop) (h : P ∨ Q)\n",
    "    (hp : P → R) (hq : Q → R) : R := by\n",
    "  apply Or.elim h\n",
    "  exact hp\n",
    "  exact hq\n",
);

#[test]
fn apply_or_elim_h_yields_exactly_the_two_branch_goals() {
    let fx = Fixture::new("split", SPLIT);
    let (code, events) = fx.grade_json();
    assert!(
        diagnostics(&events).is_empty(),
        "`apply Or.elim h` 必须 0 diagnostic：{:?}",
        diagnostics(&events)
    );
    assert_eq!(
        checked_names(&events),
        vec!["or_elim_split".to_string()],
        "整条 `decl.checked`：{events:?}"
    );
    assert_eq!(code, 0, "0 diagnostic 的 grade 必须 exit 0：{events:?}");

    // 光标在 `exact hp` 那行 = `apply Or.elim h` 之后的状态。
    let state = fx.state_at(4, 3);
    assert_eq!(
        goal_texts(&state),
        vec!["P → R".to_string(), "Q → R".to_string()],
        "`apply Or.elim h` 之后的目标面板必须正好是两支：{state:?}"
    );
}

#[test]
fn old_apply_prefix_no_longer_yields_the_two_branches_directly() {
    let src = concat!(
        "theorem old_workaround (P Q R : Prop) (h : P ∨ Q)\n",
        "    (hp : P → R) (hq : Q → R) : R := by\n",
        "  apply @Or.elim P Q R\n",
        "  sorry\n",
    );
    let fx = Fixture::new("old-prefix", src);
    let (code, events) = fx.grade_json();
    assert_eq!(code, 0, "合法 `sorry` 仍 exit 0：{events:?}");
    assert!(
        diagnostics(&events).is_empty(),
        "旧式 `apply @Or.elim P Q R` 不该报错，只是目标序变了：{:?}",
        diagnostics(&events)
    );
    let state = fx.state_at(4, 3);
    assert_eq!(
        goal_texts(&state),
        vec![
            "P ∨ Q".to_string(),
            "P → R".to_string(),
            "Q → R".to_string()
        ],
        "旧式 apply 的首个目标必须是 `P ∨ Q`（不再直接给两支）：{state:?}"
    );
}

#[test]
fn old_argument_order_term_is_rejected_by_the_kernel() {
    let src = concat!(
        "theorem old_term (P Q R : Prop) (h : P ∨ Q)\n",
        "    (hp : P → R) (hq : Q → R) : R :=\n",
        "  @Or.elim P Q R (fun (hp : P) => hp) (fun (hq : Q) => hq) h\n",
    );
    let fx = Fixture::new("old-term", src);
    let (code, events) = fx.grade_json();
    assert_eq!(code, 1, "旧顺序完整项必须判红：{events:?}");
    let diags = diagnostics(&events);
    assert!(
        diags
            .iter()
            .any(|d| d["code"] == "kernel-rejected" || d["code"] == "elab-arg-type-mismatch"),
        "必须有一条类型类诊断：{diags:?}"
    );
    assert!(
        checked_names(&events).is_empty(),
        "旧顺序完整项不能被记成 `decl.checked`：{events:?}"
    );
}
