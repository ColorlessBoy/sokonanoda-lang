//! **issue #303**：`apply` 的「结论是显式 binder」档 —— 目标反解显式 binder。
//!
//! 现场（2026-12-14 用户在证明卡里踩到）：目标 `∃ (x : α), P x`，
//! `Classical.byContradiction : (p : Prop) -> (Not p -> False) -> p` 的结论是
//! **显式 binder** `p` ⇒ 裸写 `apply Classical.byContradiction` 必须在 Lean 4 里
//! 合法（`p` 由目标合一成 `∃ x, P x`，新子目标 `¬ (∃ x, P x) → False`）。
//!
//! 判据形状（都断言**用户可见的结果**：判卷退出码 + 事件 + 目标面板文本）：
//!   * 裸写 `apply Classical.byContradiction` ⇒ `exercise.open`、0 诊断、exit 0，
//!     目标面板是 `¬ (∃ (x : α), P x) → False`；
//!   * 同一目标的**完整链**（issue 里已验证过的五行）⇒ `decl.checked`、exit 0；
//!   * 手写实参的老写法（`apply Classical.byContradiction (∃ …)`）**逐字节不变**；
//!   * **反向验证**（逃生门 `SOKO_APPLY_CONCLUSION=0`）⇒ 重新报今天那句
//!     「`apply` 的目标不匹配：… 结果是 `p`」；
//!   * **不吞坏 apply**：`apply h`（`h : P`，目标 `Q`）仍报「目标不匹配」。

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
/// `apply_pi_goal.rs` 的夹具；不写 `courses/**`）。
struct Fixture {
    dir: PathBuf,
    entry: PathBuf,
}

impl Fixture {
    fn new(tag: &str, body: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "sokonanoda-apply-conclusion-{tag}-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("lib")).expect("create temp module root");
        std::fs::write(dir.join("sokonanoda.toml"), "name = \"apply-conclusion\"\n")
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

    fn run(&self, args: &[&str]) -> std::process::Output {
        Command::new(env!("CARGO_BIN_EXE_sokonanoda"))
            .args(args)
            .env("SOKONANODA_CACHE_DIR", self.dir.join(".cache"))
            .output()
            .expect("run sokonanoda")
    }

    fn grade_json(&self) -> (i32, Vec<serde_json::Value>) {
        self.grade_json_with(&[])
    }

    /// 同 [`Self::grade_json`]，但给子进程加环境变量（逃生门的反向臂用）。
    fn grade_json_with(&self, envs: &[(&str, &str)]) -> (i32, Vec<serde_json::Value>) {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_sokonanoda"));
        cmd.args(["grade", "--json", self.entry.to_str().unwrap()])
            .env("SOKONANODA_CACHE_DIR", self.dir.join(".cache"));
        for (key, value) in envs {
            cmd.env(key, value);
        }
        let out = cmd.output().expect("run sokonanoda grade");
        (out.status.code().unwrap_or(-1), events(&out.stdout))
    }

    /// `query state --file <entry> --line L --col C` 的 `data`（「用户此刻看到的目标面板」）。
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

/// issue #303 的复现件（逐字照 issue；只把 `sorry` 留着当「开练习」）。
const BARE: &str = concat!(
    "import lib.Set\n",
    "import lib.Rel\n",
    "import lib.Order\n",
    "\n",
    "theorem t (α : Type) (P : α → Prop) (h : ¬ (∀ (x : α), ¬ (P x))) : ∃ (x : α), P x := by\n",
    "  apply Classical.byContradiction\n",
    "  sorry\n",
);

/// issue 里已用真内核验证过的**完整链**（裸 `apply`，不再手写 `p`）。
const FULL_CHAIN: &str = concat!(
    "import lib.Set\n",
    "import lib.Rel\n",
    "import lib.Order\n",
    "\n",
    "theorem t (α : Type) (P : α → Prop) (h : ¬ (∀ (x : α), ¬ (P x))) : ∃ (x : α), P x := by\n",
    "  apply Classical.byContradiction\n",
    "  intro hne\n",
    "  apply h\n",
    "  intro x hpx\n",
    "  exact hne (Exists.intro x hpx)\n",
);

#[test]
fn issue_303_bare_apply_opens_the_negated_goal() {
    let fx = Fixture::new("bare", BARE);
    let (code, events) = fx.grade_json();
    assert!(
        diagnostics(&events).is_empty(),
        "裸 `apply Classical.byContradiction` 必须 0 diagnostic；实际 = {:?}",
        diagnostics(&events)
    );
    assert_eq!(
        code, 0,
        "`sorry` 收掉子目标 ⇒ 判卷 exit 0（开练习不是错误）：{events:?}"
    );
    let opened: Vec<&str> = events
        .iter()
        .filter(|e| e["type"] == "exercise.open")
        .filter_map(|e| e["name"].as_str())
        .collect();
    assert_eq!(
        opened,
        vec!["t"],
        "空练习必须被开出（不是静默通过）：{events:?}"
    );
}

/// 目标面板：`apply Classical.byContradiction` 之后（光标在 `sorry` 那行）是
/// `¬ (∃ (x : α), P x) → False` —— 这就是 issue 里说的「子目标变成 ¬(∃x,Px) → False」。
#[test]
fn issue_303_goal_panel_shows_the_negated_goal() {
    let fx = Fixture::new("goal", BARE);
    let state = fx.state_at(7, 3);
    assert_eq!(
        state["goal"], "¬ (∃ (x : α), P x) → False",
        "裸 apply 之后的目标面板必须是目标的反证：{state:?}"
    );
}

#[test]
fn issue_303_full_chain_checks_against_the_real_course_library() {
    let fx = Fixture::new("chain", FULL_CHAIN);
    let (code, events) = fx.grade_json();
    assert!(
        diagnostics(&events).is_empty(),
        "issue #303 的完整链必须 0 diagnostic；实际 = {:?}",
        diagnostics(&events)
    );
    assert_eq!(
        checked_names(&events),
        vec!["t".to_string()],
        "整条 `decl.checked`（不是 exercise.open）：{events:?}"
    );
    assert_eq!(code, 0, "0 diagnostic 的 grade 必须 exit 0：{events:?}");
}

/// **手写实参的老写法逐字节不变**：`apply Classical.byContradiction (∃ …)` 今天就能过
/// —— 新档只在失败边，不许碰它。
#[test]
fn issue_303_explicit_argument_still_checks() {
    let body = FULL_CHAIN.replace(
        "  apply Classical.byContradiction\n",
        "  apply Classical.byContradiction (∃ (x : α), P x)\n",
    );
    let fx = Fixture::new("explicit", &body);
    let (code, events) = fx.grade_json();
    assert!(
        diagnostics(&events).is_empty(),
        "手写实参的写法必须仍然 0 diagnostic：{:?}",
        diagnostics(&events)
    );
    assert_eq!(checked_names(&events), vec!["t".to_string()]);
    assert_eq!(code, 0);
}

/// **反向验证（逃生门）**：`SOKO_APPLY_CONCLUSION=0` ⇒ 逐字节回到改动前 —— 同一份
/// 复现件重新报「`apply` 的目标不匹配：… 结果是 `p`」。
#[test]
fn the_escape_hatch_restores_the_old_apply_error() {
    let fx = Fixture::new("escape", BARE);
    let (code, events) = fx.grade_json_with(&[("SOKO_APPLY_CONCLUSION", "0")]);
    assert_eq!(code, 1, "关掉结论层反解后复现件必须重新判红：{events:?}");
    let messages: Vec<&str> = diagnostics(&events)
        .iter()
        .filter_map(|d| d["message"].as_str())
        .collect();
    assert!(
        messages
            .iter()
            .any(|m| m.contains("`apply` 的目标不匹配") && m.contains("结果是 `p`")),
        "旧诊断必须回来（显式 binder 只能手写实参）：{messages:?}"
    );
}

/// **不吞坏 apply**：`apply h`（`h : P`）在目标 `Q` 上仍必须报「目标不匹配」——
/// 新档只是「结论是层变量」那一档，不是「随便找条假设试试」。
#[test]
fn a_genuinely_wrong_apply_is_still_an_apply_error() {
    let src = concat!(
        "theorem wrong (P Q : Prop) (h : P) : Q := by\n",
        "  apply h\n",
    );
    let fx = Fixture::new("wrong", src);
    let (code, events) = fx.grade_json();
    assert_eq!(code, 1, "坏 apply 必须判红：{events:?}");
    let diags = diagnostics(&events);
    assert_eq!(diags.len(), 1, "只该有一条 apply 诊断：{diags:?}");
    let message = diags[0]["message"].as_str().unwrap_or_default();
    assert!(
        message.contains("`apply` 的目标不匹配"),
        "诊断要点名 apply：{message}"
    );
}
