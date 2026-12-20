//! **issue #347**：`apply hg` 的结论实参里**嵌套**出现的层参数必须被实例化。
//!
//! 现场（2026-12-20 用户反馈的证明卡 `set-theory/I.11/unit31-monotone/monotone_comp`）：
//! `hg : ∀ a b, s a b → t (g a) (g b)`，阶段 2（提交 `apply hg` 后）目标面板显示为
//! `s a b`（自由 `a`/`b`，`a` 为 unknown ident），而不是 `s (f a') (f b)`；下一步
//! 无法继续。根因在 `spine.rs::unify_spine`：只收结论**顶层实参位**的裸层名 ⇒
//! 嵌在 `g a`/`g b` 里的 `a`/`b` 没进 σ，子目标域 `s a b` 没被代入。
//!
//! 判据形状（都断言**用户可见的结果**：判卷退出码 + 事件 + 目标面板文本）：
//!   * 开练习版本：`query state` 在 `apply hg` 之后的目标面板恰为 `s (f a') (f b)`；
//!   * 完整链（`exact hf a' b h`）：`decl.checked`、0 诊断、exit 0；
//!   * `apply Rel.ext A D` + `constructor` 在 `r • s` 记法目标上仍判绿（结论校验的
//!     `same_ignoring_span` 短路，不被 `headName(Notation)=None` 误判回去）；
//!   * **不吞冲突**：同一层名在结论里两次出现却要绑到不同目标子项 ⇒ 仍判红。

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

/// 仓库根（这个 crate 在 `<root>/crates/cli`）。
fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .expect("repo root exists")
}

static COUNTER: AtomicU64 = AtomicU64::new(0);

/// 临时模块根 = `sokonanoda.toml` + 课程库逐字拷贝 + 入口（同
/// `apply_conclusion_layer.rs` 的夹具；不写 `courses/**`）。
struct Fixture {
    dir: PathBuf,
    entry: PathBuf,
}

impl Fixture {
    fn new(tag: &str, body: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "sokonanoda-apply-nested-layer-{tag}-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("lib")).expect("create temp module root");
        std::fs::write(
            dir.join("sokonanoda.toml"),
            "name = \"apply-nested-layer\"\n",
        )
        .expect("write manifest");
        let lib_src = repo_root().join("courses/set-theory/lib");
        for item in std::fs::read_dir(&lib_src).expect("read course lib") {
            let item = item.expect("dir entry");
            if item.path().extension().and_then(|e| e.to_str()) == Some("sokonanoda") {
                std::fs::copy(item.path(), dir.join("lib").join(item.file_name()))
                    .expect("copy lib file");
            }
        }
        let entry = dir.join("Canvas.sokonanoda");
        std::fs::write(&entry, body).expect("write entry");
        Self { dir, entry }
    }

    fn grade_json(&self) -> (i32, Vec<serde_json::Value>) {
        let out = Command::new(env!("CARGO_BIN_EXE_sokonanoda"))
            .args(["grade", "--json", self.entry.to_str().unwrap()])
            .env("SOKONANODA_CACHE_DIR", self.dir.join(".cache"))
            .output()
            .expect("run sokonanoda grade");
        (out.status.code().unwrap_or(-1), events(&out.stdout))
    }

    /// `query state --file <entry> --line L --col C` 的 `data`（「用户此刻看到的目标面板」）。
    fn state_at(&self, line: u32, col: u32) -> serde_json::Value {
        let out = Command::new(env!("CARGO_BIN_EXE_sokonanoda"))
            .args([
                "query",
                "state",
                "--file",
                self.entry.to_str().unwrap(),
                "--line",
                &line.to_string(),
                "--col",
                &col.to_string(),
            ])
            .env("SOKONANODA_CACHE_DIR", self.dir.join(".cache"))
            .output()
            .expect("run sokonanoda query state");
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

/// 证明卡 `monotone_comp` 的阶段 2：`unfold Monotone` → `intro a' b h` →
/// `apply hg`（留 `sorry` 表示还没写下一步）。
const MONOTONE_OPEN: &str = concat!(
    "import lib.Rel\n",
    "import lib.Set\n",
    "import lib.Order\n",
    "\n",
    "theorem monotone_comp (α β γ : Type) (r : α → α → Prop) (s : β → β → Prop)\n",
    "    (t : γ → γ → Prop) (f : α → β) (g : β → γ)\n",
    "    (hf : Monotone α β r s f) (hg : Monotone β γ s t g) :\n",
    "    Monotone α γ r t (fun (a : α) => g (f a)) := by\n",
    "  unfold Monotone\n",
    "  intro a' b h\n",
    "  apply hg\n",
    "  sorry\n",
);

/// 同一条证明的完整链（issue 里已验证的方向：下一步 `exact hf a' b h`）。
const MONOTONE_FULL: &str = concat!(
    "import lib.Rel\n",
    "import lib.Set\n",
    "import lib.Order\n",
    "\n",
    "theorem monotone_comp (α β γ : Type) (r : α → α → Prop) (s : β → β → Prop)\n",
    "    (t : γ → γ → Prop) (f : α → β) (g : β → γ)\n",
    "    (hf : Monotone α β r s f) (hg : Monotone β γ s t g) :\n",
    "    Monotone α γ r t (fun (a : α) => g (f a)) := by\n",
    "  unfold Monotone\n",
    "  intro a' b h\n",
    "  apply hg\n",
    "  exact hf a' b h\n",
);

/// 课程卷 I 的 `Rel.ext` 记法样板（`unit12-synthesis` 的演示 1）：`apply Rel.ext A D`
/// 之后 `intro` + `constructor` 拆 `↔`，两侧都是 `(r • s) …` 记法应用。
const REL_EXT_DEMO: &str = concat!(
    "import lib.Rel\n",
    "import lib.Set\n",
    "import lib.Order\n",
    "\n",
    "theorem demo_rel_comp_assoc (A B C D : Type) (r : Rel A B) (s : Rel B C) (t : Rel C D) :\n",
    "    (r • s) • t = r • (s • t) := by\n",
    "  apply Rel.ext A D\n",
    "  intro a\n",
    "  intro d\n",
    "  constructor\n",
    "  intro h\n",
    "  have h1 : ∃ (b : B), r a b ∧ (∃ (c : C), s b c ∧ t c d) :=\n",
    "    @Exists.elim C (fun (c : C) => ((r • s) a c) ∧ (t c d))\n",
    "      (∃ (b : B), r a b ∧ (∃ (c2 : C), s b c2 ∧ t c2 d)) h\n",
    "      (fun (c : C) => fun (hc : ((r • s) a c) ∧ (t c d)) =>\n",
    "        @Exists.elim B (fun (b : B) => r a b ∧ s b c)\n",
    "          (∃ (b : B), r a b ∧ (∃ (c2 : C), s b c2 ∧ t c2 d)) (And.left hc)\n",
    "          (fun (b : B) => fun (hb2 : r a b ∧ s b c) =>\n",
    "            Exists.intro b (And.intro (And.left hb2) (Exists.intro c (And.intro (And.right hb2) (And.right hc))))))\n",
    "  exact h1\n",
    "  intro h\n",
    "  have h2 : ∃ (c : C), (∃ (b : B), r a b ∧ s b c) ∧ t c d :=\n",
    "    @Exists.elim B (fun (b : B) => r a b ∧ (∃ (c : C), s b c ∧ t c d))\n",
    "      (∃ (c : C), (∃ (b2 : B), r a b2 ∧ s b2 c) ∧ t c d) h\n",
    "      (fun (b : B) => fun (hb : r a b ∧ (∃ (c : C), s b c ∧ t c d)) =>\n",
    "        @Exists.elim C (fun (c : C) => s b c ∧ t c d)\n",
    "          (∃ (c : C), (∃ (b2 : B), r a b2 ∧ s b2 c) ∧ t c d) (And.right hb)\n",
    "          (fun (c : C) => fun (hc2 : s b c ∧ t c d) =>\n",
    "            Exists.intro c\n",
    "              (And.intro\n",
    "                (Exists.intro b\n",
    "                  (And.intro\n",
    "                    (And.left hb)\n",
    "                    (And.left hc2)))\n",
    "                (And.right hc2))))\n",
    "  exact h2\n",
);

#[test]
fn issue_347_goal_panel_instantiates_nested_layer_params() {
    let fx = Fixture::new("goal", MONOTONE_OPEN);
    // line 12 = `  sorry`（紧跟在 `apply hg` 之后）：目标面板是 apply 后的子目标。
    let state = fx.state_at(12, 3);
    assert_eq!(
        state["goal"], "s (f a') (f b)",
        "`apply hg` 之后的目标面板必须把嵌套层参数 `a`/`b` 实例化成 `f a'`/`f b`：{state:?}"
    );
}

#[test]
fn issue_347_full_chain_checks_against_the_real_course_library() {
    let fx = Fixture::new("full", MONOTONE_FULL);
    let (code, events) = fx.grade_json();
    assert!(
        diagnostics(&events).is_empty(),
        "monotone_comp 的完整链必须 0 diagnostic：{:?}",
        diagnostics(&events)
    );
    assert_eq!(
        checked_names(&events),
        vec!["monotone_comp".to_string()],
        "整条 `decl.checked`（不是 exercise.open）：{events:?}"
    );
    assert_eq!(code, 0, "0 diagnostic 的 grade 必须 exit 0：{events:?}");
}

#[test]
fn issue_347_rel_ext_notation_constructor_still_checks() {
    let fx = Fixture::new("relext", REL_EXT_DEMO);
    let (code, events) = fx.grade_json();
    assert!(
        diagnostics(&events).is_empty(),
        "`apply Rel.ext A D` + `constructor`（`r • s` 记法目标）必须 0 diagnostic：{:?}",
        diagnostics(&events)
    );
    assert_eq!(
        checked_names(&events),
        vec!["demo_rel_comp_assoc".to_string()],
        "整条 `decl.checked`：{events:?}"
    );
    assert_eq!(code, 0, "0 diagnostic 的 grade 必须 exit 0：{events:?}");
}

/// **不吞冲突**：同一层名 `a` 在结论里出现两次（`t (g a) (h a)`），目标却要求它
/// 分别等于 `f1 x` 与 `f2 x` ⇒ 没有一致的 σ，必须判红（不能挑一个静默过）。
#[test]
fn issue_347_conflicting_nested_mapping_is_rejected() {
    let src = concat!(
        "theorem conflict (α β γ δ : Type) (t : γ → δ → Prop) (g : β → γ) (h : β → δ)\n",
        "    (f1 f2 : α → β) (k : ∀ (a : β), t (g a) (h a)) (x : α) :\n",
        "    t (g (f1 x)) (h (f2 x)) := by\n",
        "  apply k\n",
    );
    let fx = Fixture::new("conflict", src);
    let (code, events) = fx.grade_json();
    assert_eq!(code, 1, "冲突映射必须判红：{events:?}");
    let diags = diagnostics(&events);
    assert!(!diags.is_empty(), "必须报诊断：{events:?}");
    let messages: Vec<&str> = diags.iter().filter_map(|d| d["message"].as_str()).collect();
    assert!(
        messages.iter().any(|m| m.contains("目标不匹配")),
        "冲突的 `apply k` 必须报「目标不匹配」而不是静默过：{messages:?}"
    );
}
