#!/usr/bin/env python3
"""Generate the derived proof-exercise bank from the course exercise dataset (#289).

Usage (repository root):

    python3 scripts/build-proof-exercises.py                    # write the bank
    python3 scripts/build-proof-exercises.py --check            # committed bank must be current
    python3 scripts/build-proof-exercises.py --precheck         # kernel precheck (every exercise)
    python3 scripts/build-proof-exercises.py --selftest         # the precheck must bite
    python3 scripts/build-proof-exercises.py --json             # machine-readable counts

The bank (`courses/set-theory/knowledge/data/proof-exercises.json`, single source
of truth for the plugin) is a derived artifact. The source chain stays:

    course canvases + solution keys
        -> `courses/exercise-dataset/build.py` -> `courses/exercise-dataset/data/set-theory.json`
        -> this script -> `courses/set-theory/knowledge/data/proof-exercises.json`

Selection is kernel-verified (no handwriting, nothing invented): an exercise
enters the bank only when

  * it passes the deterministic `proof_form_worthy()` filter (#316: keep proofs
    with branch/construction/classical steps or a logically rich statement;
    drop one-step mechanical / pure-unfolding exercises — 519 → 221), and
  * it is a `theorem` with a `:= by` template and exactly one `sorry`, and
  * its standalone template file (unit imports + declaration with `sorry`)
    elaborates to `exercise.open` with zero diagnostics, and
  * its standalone solution file (unit imports + solution key) passes the whole
    kernel (`decl.checked`) with zero diagnostics.

The generated bank carries a top-level `selection` field (rule, criteria and
dataset-side counts) so reviewers can see why the bank is 221 and `--check`
can rebuild every derived byte without calling the kernel.

Standalone matters: the vibe-proof host writes `template` into the working file
and grades it with `--root courses/set-theory`, so no unit prefix exists at
proof time. Exercises that depend on earlier declarations of their unit are
filtered out by construction (that is why the bank is smaller than the dataset).

`--check` never calls the kernel: it rebuilds every derived field from the
dataset and compares the committed bytes, and it requires the recorded dataset
`source_fingerprint` to match the current dataset. Any course-source change
changes that fingerprint, so the bank has to be regenerated (rebuild runs the
kernel probes again).

`--precheck` is the kernel gate: it grades every committed template (must be
`exercise.open`) and every committed solution (must be `decl.checked`), both
with zero diagnostics. `--selftest` corrupts one artifact on purpose and
requires both `--check` and `--precheck` to go red — a guard that cannot bite
is not a guard.

Exit codes: 0 = ok/clean, 1 = stale/failed precheck/selftest bitten, 3 = missing
prerequisite (no kernel channel, no dataset).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATASET = ROOT / "courses" / "exercise-dataset" / "data" / "set-theory.json"
COURSE = ROOT / "courses" / "set-theory"
OUT = COURSE / "knowledge" / "data" / "proof-exercises.json"
DATASET_REL = "courses/exercise-dataset/data/set-theory.json"
OUT_REL = "courses/set-theory/knowledge/data/proof-exercises.json"
GENERATED_BY = "scripts/build-proof-exercises.py"
SCHEMA = "soko.proof-exercises/1"

# Difficulty is a fixed, documented mapping of the chapter the exercise belongs
# to (the issue asks for a written-down table, never randomness). Chapters are
# ordered by conceptual depth: basics, applied, deep water.
DIFFICULTY_BY_CHAPTER = {
    "I.1": 1,   # 集合、子集与集合运算
    "I.2": 1,   # 序对、关系与函数
    "I.3": 2,   # 像、原像与基数
    "I.4": 2,   # 论域、悖论与综合
    "I.5": 2,   # 序关系与良序
    "I.9": 2,   # 集族、广义并交与 n 元关系
    "I.10": 2,  # 关系闭包与等价关系
    "I.11": 2,  # 集合代数
    "I.6": 3,   # 序数
    "I.7": 3,   # 选择公理与 ZF
    "I.8": 3,   # 基数与基数算术
    "I.12": 3,  # 幂集与函数空间
    "I.13": 3,  # 关系的代数
}
DIFFICULTY_LABELS = {1: "基础", 2: "进阶", 3: "深水"}
DIFFICULTIES = (1, 2, 3)

DECL_RE = re.compile(r"^(?:theorem|lemma|def|example)\s+([A-Za-z_][A-Za-z0-9_.']*)", re.M)
SORRY_RE = re.compile(r"\bsorry\b")
LABEL_RE = re.compile(r"^练习\s*\d+（[A-Za-z]+\s*类）：\s*")
BOLD_RE = re.compile(r"\*\*(.+?)\*\*")
TACTIC_TEMPLATE_RE = re.compile(r":=\s*by\b")


class Prerequisite(Exception):
    """A missing tool/source: exit 3, never a silent green."""


# ── kernel channel ──────────────────────────────────────────────────────────
class Channel:
    """The `sokonanoda` invocation used for the kernel probes."""

    def __init__(self, argv: list[str], source: str):
        self.argv = list(argv)
        self.source = source


def resolve_channel(explicit: str | None) -> Channel:
    """`--bin` / `$SOKONANODA_BIN` first, else the harness-neutral launcher."""
    override = explicit or os.environ.get("SOKONANODA_BIN")
    if override:
        path = Path(override)
        if not path.is_file():
            raise Prerequisite(f"--bin/SOKONANODA_BIN 指向的文件不存在：{path}")
        return Channel([str(path)], "explicit")
    launcher = ROOT / "scripts" / "soko"
    if not launcher.is_file():
        raise Prerequisite(
            "找不到 scripts/soko；请用 --bin <sokonanoda> 或 SOKONANODA_BIN 指定判卷引擎"
        )
    node = shutil.which("node") or shutil.which("nodejs")
    if node is None:
        raise Prerequisite("找不到 node（启动 scripts/soko 需要它）；请用 --bin 指定引擎")
    return Channel([node, str(launcher)], "launcher")


def run_channel(channel: Channel, args: list[str], *, timeout: int, cwd: Path = ROOT):
    """Run one channel command; return `(code, stdout, stderr)` or raise Prerequisite."""
    try:
        proc = subprocess.run(
            [*channel.argv, *args],
            cwd=str(cwd),
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except FileNotFoundError as error:
        raise Prerequisite(f"判卷引擎跑不起来（{channel.source}）：{error}") from error
    except subprocess.TimeoutExpired as error:
        raise Prerequisite(
            f"判卷引擎超时（{timeout}s，{channel.source}）：{' '.join(args[:3])} …"
        ) from error
    return proc.returncode, proc.stdout, proc.stderr


def parse_events(stdout: str) -> list[dict]:
    events = []
    for raw in stdout.splitlines():
        line = raw.strip()
        if not line.startswith("{"):
            continue
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(event, dict):
            events.append(event)
    return events


def grade_batch(channel: Channel, paths: list[Path]) -> list[dict]:
    """Grade many files in ONE kernel invocation (the --json event stream)."""
    if not paths:
        return []
    _, stdout, _ = run_channel(
        channel,
        ["grade", "--root", str(COURSE), *[str(path) for path in paths], "--json"],
        timeout=1800,
    )
    return parse_events(stdout)


def probe(
    channel: Channel,
    entries: list[dict],
    *,
    success_type: str,
    collect_diagnostics: bool = False,
) -> list[dict]:
    """Grade each `{path, name}` entry and attribute success/failure by name.

    The batch stream carries no file name, but every file emits exactly one
    success event (`exercise.open` / `decl.checked`) when it passes and none
    when it fails, so a name whose expected count is reached passed everywhere.
    A unique name with no success is unambiguously a failure (no re-run needed);
    only duplicate declaration names (`subset_refl` appears in several units)
    are ambiguous and get re-graded one file at a time. Diagnostics for a red
    precheck are collected lazily, so a green run pays nothing for them.
    """
    results: list[dict | None] = [None] * len(entries)
    expected = Counter(entry["name"] for entry in entries)
    events = grade_batch(channel, [entry["path"] for entry in entries])
    seen = Counter(
        event.get("name")
        for event in events
        if event.get("type") == success_type and isinstance(event.get("name"), str)
    )
    unresolved = []
    for index, entry in enumerate(entries):
        name = entry["name"]
        if expected[name] == 1:
            results[index] = {"ok": seen[name] == 1, "diagnostics": []}
        elif seen[name] == expected[name]:
            results[index] = {"ok": True, "diagnostics": []}
        else:
            unresolved.append(index)
    for index in unresolved:
        entry = entries[index]
        own = grade_batch(channel, [entry["path"]])
        diagnostics = [event for event in own if event.get("type") == "diagnostic"]
        ok = any(
            event.get("type") == success_type and event.get("name") == entry["name"]
            for event in own
        ) and not diagnostics
        results[index] = {"ok": ok, "diagnostics": diagnostics}
    if collect_diagnostics:
        for index, result in enumerate(results):
            if result is not None and result["ok"] is False and not result["diagnostics"]:
                own = grade_batch(channel, [entries[index]["path"]])
                result["diagnostics"] = [event for event in own if event.get("type") == "diagnostic"]
    return [result if result is not None else {"ok": False, "diagnostics": []} for result in results]


# ── derived records ─────────────────────────────────────────────────────────
def imports_block(exercise: dict) -> str:
    lines = [str(item) for item in exercise.get("imports") or [] if str(item).strip()]
    return "\n".join(lines) + "\n\n" if lines else ""


def compose_template(exercise: dict) -> str:
    """Standalone template file: unit imports + the declaration with `sorry`."""
    return imports_block(exercise) + str(exercise["template"]).rstrip("\n") + "\n"


def compose_solution(exercise: dict) -> str:
    """Standalone solution file: unit imports + the solution key."""
    return imports_block(exercise) + str(exercise["solution"]).rstrip("\n") + "\n"


def declaration_name(source: str) -> str:
    match = DECL_RE.search(source)
    return match.group(1) if match else ""


def sorry_position(source: str) -> tuple[int, int]:
    """1-based line and the column the plugin uses (end of the `sorry` token)."""
    for number, line in enumerate(source.splitlines(), start=1):
        match = SORRY_RE.search(line)
        if match is not None:
            return number, match.start() + len(match.group(0))
    raise Prerequisite("template 里没有 sorry")


def gloss_of(exercise: dict) -> str:
    """One template-generated sentence (prompt label stripped; bold flattened)."""
    prompt = BOLD_RE.sub(r"\1", str(exercise.get("prompt") or "")).strip()
    first = prompt.splitlines()[0].strip() if prompt else ""
    first = LABEL_RE.sub("", first).strip()
    if first:
        return first
    title = BOLD_RE.sub(r"\1", str(exercise.get("title") or "")).strip()
    if title:
        return title
    return f"证明 `{exercise.get('name') or exercise['id']}`。"


def prompt_of(exercise: dict) -> str:
    prompt = str(exercise.get("prompt") or "").strip()
    return prompt if prompt else gloss_of(exercise)


def difficulty_of(exercise: dict) -> int:
    chapter = str(exercise.get("chapter") or "")
    if chapter not in DIFFICULTY_BY_CHAPTER:
        raise SystemExit(
            f"难度映射表缺章节 {chapter!r}（id={exercise.get('id')}）—— 请补 "
            "scripts/build-proof-exercises.py 的 DIFFICULTY_BY_CHAPTER 并写进文档"
        )
    return DIFFICULTY_BY_CHAPTER[chapter]


def static_eligible(exercise: dict) -> bool:
    """Static filters: a theorem with a tactic template and one hole."""
    return (
        exercise.get("kind") == "theorem"
        and isinstance(exercise.get("template"), str)
        and TACTIC_TEMPLATE_RE.search(exercise["template"]) is not None
        and len(SORRY_RE.findall(exercise["template"])) == 1
        and bool(str(exercise.get("solution") or "").strip())
    )


# ── 证明含量筛选（#316：519 → 221）─────────────────────────────────────────────
# 用户 2026-12-14：「不是不强插证明题，而是要把稍微有点意思的题目做成证明题，
# 不要把这么简单的题目做成证明题。」——画布里很多练习是**一步机械题**
# （`exact h a` / 单个 `intro`），它们适合选择题/代码题，不适合证明卡。
#
# 判据只看题源本身（确定性，不调内核）：
#   * 解答体 ≥ 2 行且出现分支/构造/经典等**含想法**的构造子；
#   * 或 ≥2 行且声明里有 ≥3 个连接词（结论非平凡）；
#   * 或项模式解答 + 声明里 ≥4 个连接词（见证提取那类）。
# 单行 `exact`/`intro`/`apply` 或只靠展开定义的浅命题 ⇒ 判为机械题，排除。
MIN_PROOF_STEPS = 3
PROOF_MARKERS = (
    "have ",
    "cases ",
    "constructor",
    "Or.elim",
    "Exists.elim",
    "Exists.intro",
    "False.elim",
    "Classical.",
    "Eq.subst",
    "rw ",
    "·",
)
# 命题形态里的「想法密度」：箭头/量词/否定/连接词越多，越可能值得证明卡。
STATEMENT_CONNECTIVES = ("→", "∀", "∃", "¬", "∧", "∨", "↔")


def split_declaration(exercise: dict) -> tuple[str, str]:
    """把解答源切成 (声明/类型部分, `:=` 之后的证明体)。"""
    solution = str(exercise.get("solution") or "")
    index = solution.find(":=")
    if index < 0:
        return solution, ""
    return solution[:index], solution[index + len(":="):]


def _top_level_colon(text: str) -> int:
    """声明里**深度 0** 的那个 `:`（binders 的 `:` 都在括号里；跳过 `:=`/`::`）。"""
    depth = 0
    for index, char in enumerate(text):
        if char in "([{":
            depth += 1
        elif char in ")]}":
            depth = max(0, depth - 1)
        elif char == ":" and depth == 0:
            if text[index:index + 2] == ":=" or (index > 0 and text[index - 1] == ":"):
                continue
            return index
    return -1


def declaration_type_text(exercise: dict) -> str:
    head, _ = split_declaration(exercise)
    text = " ".join(line for line in head.splitlines() if line.strip())
    colon = _top_level_colon(text)
    return text[colon + 1:] if colon >= 0 else text


def statement_score(exercise: dict) -> int:
    text = declaration_type_text(exercise)
    return sum(text.count(mark) for mark in STATEMENT_CONNECTIVES)


def proof_body_steps(exercise: dict) -> list[str]:
    """`:=` 之后的证明体实质行（去空行/注释；`by` 行本身不算一步）。"""
    _, body = split_declaration(exercise)
    lines = []
    for raw in body.splitlines():
        line = raw.strip()
        if line == "" or line.startswith("--"):
            continue
        lines.append(line)
    if lines and lines[0] == "by":
        lines = lines[1:]
    return lines


def is_tactic_body(exercise: dict) -> bool:
    _, body = split_declaration(exercise)
    return body.lstrip().startswith("by")


def marker_count(steps: list[str]) -> int:
    return sum(1 for step in steps for marker in PROOF_MARKERS if marker in step)


def head_connectives(exercise: dict) -> int:
    """整条声明（含 binder 类型，不含名字/`:=` 之后）里的连接词个数。

    例：`h : ¬ (∀ x, ¬ (P x))` ⇒ 3；`a ∈ A → a ∈ B` ⇒ 1。
    """
    head, _ = split_declaration(exercise)
    text = " ".join(line for line in head.splitlines() if line.strip())
    return sum(text.count(mark) for mark in STATEMENT_CONNECTIVES)


def proof_form_worthy(exercise: dict) -> bool:
    """这道题做成证明卡是否有「证明含量」（用户 2026-12-14 的选型要求）。

    留下：
      * 解答体 ≥2 步且用了分支/构造/经典引理（have/cases/Or.elim/Exists.elim/
        False.elim/Classical./Eq.subst/rw/constructor/·）——「需要想法」；
      * 或解答体 ≥2 步且声明里有 ≥3 个连接词（¬∀¬、∃、↔ 这类）——「结论非平凡」；
      * 或项模式解答 + 声明里 ≥4 个连接词（如 `¬∀¬ ⇒ ∃` 的见证提取）。
    排除：一步机械题（单个 exact/intro/apply，如 `mem_of_subset` / `subset_refl`）
    与「只靠展开定义」的浅命题——它们适合选择题/代码题，不适合证明卡。
    """
    steps = proof_body_steps(exercise)
    markers = marker_count(steps)
    head = head_connectives(exercise)
    if len(steps) >= 2 and markers >= 1:
        return True
    if len(steps) >= 2 and head >= 3:
        return True
    if not is_tactic_body(exercise) and head >= 4:
        return True
    return False


def build_entry(exercise: dict, initial_goal: dict) -> dict:
    source = exercise.get("source") or {}
    return {
        "id": exercise["id"],
        "chapter": exercise["chapter"],
        "unit": exercise["unit"],
        "title": exercise["title"],
        "gloss": gloss_of(exercise),
        "prompt": prompt_of(exercise),
        "difficulty": difficulty_of(exercise),
        # #316：同章同难度时先易后难（引擎候选排序的平局键）。
        "complexity": len(proof_body_steps(exercise)),
        "source": f'{source.get("file")}:{source.get("line")}',
        "kps": [],
        "template": compose_template(exercise),
        "solution": compose_solution(exercise),
        "initial_goal": initial_goal,
    }


def count_payload(entries: list[dict], dataset: dict) -> dict:
    by_difficulty = {str(level): 0 for level in DIFFICULTIES}
    by_chapter: dict[str, int] = {}
    for entry in entries:
        by_difficulty[str(entry["difficulty"])] = by_difficulty.get(str(entry["difficulty"]), 0) + 1
        by_chapter[entry["chapter"]] = by_chapter.get(entry["chapter"], 0) + 1
    return {
        "dataset_exercises": len(dataset.get("exercises") or []),
        "exercises": len(entries),
        "by_difficulty": by_difficulty,
        "by_chapter": {chapter: by_chapter[chapter] for chapter in sorted(by_chapter)},
    }


def payload(entries: list[dict], dataset: dict) -> dict:
    return {
        "schema": SCHEMA,
        "course": "set-theory",
        "title": "卷 I《集合论》证明题题库（派生）",
        "generated_by": GENERATED_BY,
        "source": DATASET_REL,
        "source_fingerprint": str(dataset.get("source_fingerprint") or ""),
        "note": (
            "派生数据：题源是课程画布练习（经 exercise-dataset），不手写题目内容；"
            "template 判卷为 exercise.open，solution 只服务预检/回归、不进聊天。"
            "唯一事实源是课程源 -> courses/exercise-dataset，本文件由生成脚本重建。"
            "选型（#316）：只收有证明含量的题（解答体 ≥2 行且含 have/cases/Or.elim/"
            "Exists.elim/False.elim/Classical./Eq.subst/constructor/rw/·，或 ≥2 行且"
            "声明 ≥3 个连接词，或项模式 + 声明 ≥4 个连接词）；一步机械题（单个 "
            "exact/intro/apply，如 mem_of_subset / subset_refl）只留在画布练习与选择题里。"
        ),
        "selection": {
            "min_steps": MIN_PROOF_STEPS,
            "markers": list(PROOF_MARKERS),
            "rule": (
                "(steps >= 2 AND markers >= 1) OR (steps >= 2 AND head_connectives >= 3) "
                "OR (term-mode AND head_connectives >= 4)"
            ),
        },
        "difficulty_by_chapter": {
            chapter: DIFFICULTY_BY_CHAPTER[chapter] for chapter in sorted(DIFFICULTY_BY_CHAPTER)
        },
        "difficulty_labels": {str(level): label for level, label in DIFFICULTY_LABELS.items()},
        "counts": count_payload(entries, dataset),
        "exercises": entries,
    }


def dumps(value: dict) -> str:
    return json.dumps(value, ensure_ascii=False, indent=2, sort_keys=False) + "\n"


def write_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmpdir", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def load_dataset() -> dict:
    try:
        return json.loads(DATASET.read_text(encoding="utf-8"))
    except FileNotFoundError as error:
        raise Prerequisite(f"找不到数据集 {DATASET_REL}（先跑 courses/exercise-dataset/build.py）") from error
    except json.JSONDecodeError as error:
        raise Prerequisite(f"数据集 JSON 坏掉了：{DATASET_REL}: {error}") from error


# ── kernel probes ───────────────────────────────────────────────────────────
def probe_templates(channel: Channel, exercises: list[dict], workdir: Path) -> list[dict]:
    entries = []
    for index, exercise in enumerate(exercises):
        path = workdir / f"tpl-{index:04d}.sokonanoda"
        path.write_text(compose_template(exercise), encoding="utf-8")
        entries.append({"path": path, "name": declaration_name(exercise["template"])})
    return probe(channel, entries, success_type="exercise.open")


def probe_solutions(channel: Channel, exercises: list[dict], workdir: Path) -> list[dict]:
    entries = []
    for index, exercise in enumerate(exercises):
        path = workdir / f"sol-{index:04d}.sokonanoda"
        path.write_text(compose_solution(exercise), encoding="utf-8")
        entries.append({"path": path, "name": declaration_name(exercise["template"])})
    return probe(channel, entries, success_type="decl.checked")


def initial_goal_of(channel: Channel, template: str, workdir: Path, index: int) -> dict:
    """Ask the kernel for the goal at the template's `sorry` (same probe the host uses)."""
    path = workdir / f"goal-{index:04d}.sokonanoda"
    path.write_text(template, encoding="utf-8")
    line, column = sorry_position(template)
    _, stdout, stderr = run_channel(
        channel,
        [
            "query", "state",
            "--file", str(path),
            "--root", str(COURSE),
            "--line", str(line),
            "--col", str(column),
        ],
        timeout=120,
    )
    try:
        parsed = json.loads(stdout[stdout.index("{"):])
    except (ValueError, json.JSONDecodeError) as error:
        raise Prerequisite(f"query state 输出不可解析（{path}）：{error}") from error
    if parsed.get("ok") is not True:
        raise Prerequisite(
            f"query state 拒绝给出初始目标（{path}，line={line}）：{stdout.strip()[:200]}"
            f"{stderr.strip()[:200]}"
        )
    goals = (parsed.get("data") or {}).get("goals") or []
    if len(goals) != 1:
        raise Prerequisite(f"template 期望恰好 1 个初始目标，实得 {len(goals)}（{path}）")
    goal = goals[0]
    return {
        "goal": str(goal.get("goal") or ""),
        "binders": [
            {"name": str(binder.get("name") or ""), "ty": str(binder.get("ty") or "")}
            for binder in goal.get("binders") or []
            if isinstance(binder, dict)
        ],
    }


# ── build ───────────────────────────────────────────────────────────────────
def build(channel: Channel, out: Path, dataset: dict) -> dict:
    exercises = [exercise for exercise in dataset.get("exercises") or [] if isinstance(exercise, dict)]
    chapters = {str(exercise.get("chapter") or "") for exercise in exercises}
    missing = sorted(chapters - set(DIFFICULTY_BY_CHAPTER))
    if missing:
        raise SystemExit(f"难度映射表缺章节：{', '.join(missing)}")

    static_all = [exercise for exercise in exercises if static_eligible(exercise)]
    # #316：先按确定性的「证明含量」筛（519 → 221），再做内核探针/预检（少了近六成）。
    static = [exercise for exercise in static_all if proof_form_worthy(exercise)]
    workdir = Path(tempfile.mkdtemp(prefix="proof-build-"))
    try:
        template_results = probe_templates(channel, static, workdir)
        solution_results = probe_solutions(channel, static, workdir)
        selected = [
            exercise
            for exercise, template_ok, solution_ok in zip(static, template_results, solution_results)
            if template_ok["ok"] and solution_ok["ok"]
        ]
        entries = []
        for index, exercise in enumerate(selected):
            entries.append(build_entry(exercise, initial_goal_of(channel, compose_template(exercise), workdir, index)))
    finally:
        shutil.rmtree(workdir, ignore_errors=True)

    if not entries:
        raise SystemExit("生成物是空题库 —— 检查模板/解答是否还能被判绿")
    document = payload(entries, dataset)
    write_atomic(out, dumps(document))
    report = {
        "schema": SCHEMA,
        "out": str(out.relative_to(ROOT)),
        "dataset": str(DATASET.relative_to(ROOT)),
        "source_fingerprint": document["source_fingerprint"],
        "selection": {
            "dataset_exercises": len(exercises),
            "theorem_tactic_templates": len(static_all),
            "excluded_trivial": len(static_all) - len(static),
            "proof_form_worthy": len(static),
            "template_open": sum(1 for result in template_results if result["ok"]),
            "solution_checked": sum(1 for result in solution_results if result["ok"]),
            "included": len(entries),
        },
        "counts": document["counts"],
    }
    return report


# ── structural check (no kernel) ────────────────────────────────────────────
def _goal_errors(exercise_id: str, goal) -> list[str]:
    if not isinstance(goal, dict):
        return [f"{exercise_id}: initial_goal 不是对象"]
    errors = []
    if not isinstance(goal.get("goal"), str) or not goal["goal"].strip():
        errors.append(f"{exercise_id}: initial_goal.goal 为空")
    binders = goal.get("binders")
    if not isinstance(binders, list):
        errors.append(f"{exercise_id}: initial_goal.binders 不是数组")
        return errors
    for binder in binders:
        if (
            not isinstance(binder, dict)
            or not isinstance(binder.get("name"), str)
            or not isinstance(binder.get("ty"), str)
        ):
            errors.append(f"{exercise_id}: initial_goal.binders 条目形状不对")
            break
    return errors


def check(bank_path: Path, dataset: dict) -> tuple[bool, list[str], dict]:
    """Rebuild every derived field from the dataset and compare the committed bytes."""
    try:
        committed_text = bank_path.read_text(encoding="utf-8")
        committed = json.loads(committed_text)
    except FileNotFoundError:
        return False, [f"生成物不存在：{bank_path.relative_to(ROOT)}（先跑本脚本）"], {}
    except json.JSONDecodeError as error:
        return False, [f"生成物 JSON 坏掉了：{bank_path.relative_to(ROOT)}: {error}"], {}
    if not isinstance(committed, dict):
        return False, ["生成物顶层不是对象"], {}
    if committed.get("schema") != SCHEMA:
        return False, [f"schema 不是 {SCHEMA}: {committed.get('schema')!r}"], {}

    errors: list[str] = []
    expected_fingerprint = str(dataset.get("source_fingerprint") or "")
    if committed.get("source_fingerprint") != expected_fingerprint:
        errors.append(
            "source_fingerprint 与当前数据集不一致 —— 课程源变过，重新生成："
            "python3 scripts/build-proof-exercises.py"
        )
    entries = committed.get("exercises")
    if not isinstance(entries, list) or not entries:
        return False, errors + ["生成物里没有 exercises"], {}
    by_id = {exercise.get("id"): exercise for exercise in dataset.get("exercises") or []}
    seen: set[str] = set()
    rebuilt_entries: list[dict] = []
    for entry in entries:
        if not isinstance(entry, dict) or not isinstance(entry.get("id"), str):
            errors.append("exercises 里有一条不是带 id 的对象")
            continue
        exercise_id = entry["id"]
        if exercise_id in seen:
            errors.append(f"{exercise_id}: id 重复")
            continue
        seen.add(exercise_id)
        source = by_id.get(exercise_id)
        if source is None:
            errors.append(f"{exercise_id}: 不在数据集里（题源已删/改了 id）")
            continue
        if not proof_form_worthy(source):
            errors.append(f"{exercise_id}: 不在 proof_form_worthy 筛选内（#316，不得手工留在题库）")
            continue
        errors.extend(_goal_errors(exercise_id, entry.get("initial_goal")))
        expected = build_entry(source, entry.get("initial_goal"))
        if expected != entry:
            diff = [
                key
                for key in expected
                if key != "initial_goal" and expected.get(key) != entry.get(key)
            ]
            if diff:
                errors.append(f"{exercise_id}: 派生字段与数据集不一致（{', '.join(diff)}）")
            else:
                errors.append(f"{exercise_id}: 字段集合/顺序与生成器不一致")
            continue
        rebuilt_entries.append(expected)
    order = [
        exercise["id"]
        for exercise in dataset.get("exercises") or []
        if exercise.get("id") in seen
    ]
    if order != [entry["id"] for entry in entries if isinstance(entry, dict) and "id" in entry]:
        errors.append("题目顺序与数据集顺序不一致（生成器按数据集顺序输出）")
    rebuilt_text = dumps(payload(rebuilt_entries, dataset))
    if not errors and rebuilt_text != committed_text:
        errors.append("生成物字节与结构重建不一致（有人手改过，或生成器版本变了）")
    counts = committed.get("counts") if isinstance(committed.get("counts"), dict) else {}
    return (not errors), errors, counts


# ── kernel precheck ─────────────────────────────────────────────────────────
def bank_entries(bank: dict) -> list[dict]:
    exercises = bank.get("exercises")
    if not isinstance(exercises, list) or not exercises:
        raise SystemExit("题库里没有 exercises —— 无法预检")
    entries = []
    for exercise in exercises:
        if not isinstance(exercise, dict) or not isinstance(exercise.get("template"), str):
            raise SystemExit("题库里有一条不是带 template 的对象")
        if not isinstance(exercise.get("solution"), str):
            raise SystemExit(f"{exercise.get('id')}: 缺 solution")
        entries.append({"id": str(exercise.get("id") or ""), "template": exercise["template"],
                        "solution": exercise["solution"]})
    return entries


def precheck(channel: Channel, bank_path: Path, *, label: str = "proof-exercises precheck") -> int:
    """Kernel-verify every committed template and solution; 0 green, 1 red."""
    try:
        bank = json.loads(bank_path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        print(f"{label}: FAIL —— 题库不存在 {bank_path}", file=sys.stderr)
        return 1
    try:
        entries = bank_entries(bank)
    except SystemExit as error:
        print(f"{label}: FAIL —— {error}", file=sys.stderr)
        return 1
    workdir = Path(tempfile.mkdtemp(prefix="proof-precheck-"))
    try:
        templates = []
        solutions = []
        names = []
        for index, entry in enumerate(entries):
            name = declaration_name(entry["template"])
            names.append(name)
            tpl_path = workdir / f"tpl-{index:04d}.sokonanoda"
            tpl_path.write_text(entry["template"], encoding="utf-8")
            sol_path = workdir / f"sol-{index:04d}.sokonanoda"
            sol_path.write_text(entry["solution"], encoding="utf-8")
            templates.append({"path": tpl_path, "name": name})
            solutions.append({"path": sol_path, "name": name})
        template_results = probe(
            channel, templates, success_type="exercise.open", collect_diagnostics=True
        )
        solution_results = probe(
            channel, solutions, success_type="decl.checked", collect_diagnostics=True
        )
    finally:
        shutil.rmtree(workdir, ignore_errors=True)

    failures = []
    for entry, name, template_result, solution_result in zip(
        entries, names, template_results, solution_results
    ):
        if not name:
            failures.append((entry["id"], "template 里认不出声明名"))
        if not template_result["ok"]:
            detail = template_result["diagnostics"][0].get("message", "非 exercise.open") if template_result["diagnostics"] else "非 exercise.open"
            failures.append((entry["id"], f"template 没有判成 exercise.open：{detail}"))
        if not solution_result["ok"]:
            detail = solution_result["diagnostics"][0].get("message", "非 decl.checked") if solution_result["diagnostics"] else "非 decl.checked"
            failures.append((entry["id"], f"solution 没有判成 decl.checked：{detail}"))
    ok_templates = sum(1 for result in template_results if result["ok"])
    ok_solutions = sum(1 for result in solution_results if result["ok"])
    if failures:
        print(
            f"{label}: FAIL —— {len(failures)} 条问题"
            f"（template {ok_templates}/{len(entries)} · solution {ok_solutions}/{len(entries)}）",
            file=sys.stderr,
        )
        for exercise_id, message in failures[:20]:
            print(f"  {exercise_id}: {message}", file=sys.stderr)
        return 1
    print(
        f"{label}: clean —— {len(entries)} 道 · template exercise.open {ok_templates}/{len(entries)}"
        f" · solution decl.checked {ok_solutions}/{len(entries)} · 0 diagnostic"
    )
    return 0


def _subset_bank(bank: dict, dataset: dict, count: int) -> dict:
    return payload([dict(exercise) for exercise in bank["exercises"][:count]], dataset)


def bite(bank_path: Path, dataset: dict) -> int:
    """`docs/guard-bite.jsonl` entry: a byte-level bad bank must make --check red.

    Returns 1 when the guard bites (the tampered derivation is rejected) and 0
    when it does not — the ledger's `bite` command expects rc=1, so a hollow
    guard makes C2 red instead of hiding behind a green selftest.
    """
    try:
        bank = json.loads(bank_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        print(f"proof-exercises bite: FAIL —— 读不到题库：{error}", file=sys.stderr)
        return 0
    exercises = bank.get("exercises") if isinstance(bank, dict) else None
    if not isinstance(exercises, list) or not exercises:
        print("proof-exercises bite: FAIL —— 题库为空，无法构造坏输入", file=sys.stderr)
        return 0
    tampered = json.loads(json.dumps(bank))
    entry = tampered["exercises"][0]
    template = str(entry.get("template") or "")
    if "sorry" in template:
        entry["template"] = template.replace("sorry", "sorry -- tampered", 1)
    else:
        entry["template"] = template + "-- tampered\n"
    workdir = Path(tempfile.mkdtemp(prefix="proof-bite-"))
    try:
        tampered_path = workdir / "bank-tampered.json"
        tampered_path.write_text(dumps(tampered), encoding="utf-8")
        ok, errors, _ = check(tampered_path, dataset)
    finally:
        shutil.rmtree(workdir, ignore_errors=True)
    if ok or not errors:
        print(
            "proof-exercises bite: FAIL —— 被改坏的派生字段没有判红（守卫咬不住）",
            file=sys.stderr,
        )
        return 0
    print(
        "proof-exercises bite: PASS —— 被改坏的 template 判红（"
        + errors[0][:120]
        + "…）"
    )
    return 1


def selftest(channel: Channel, bank_path: Path, dataset: dict) -> int:
    """Corrupt one artifact on purpose and require both gates to go red."""
    failures: list[str] = []

    def expect(label: str, condition: bool, detail: str = "") -> None:
        if condition:
            print(f"  PASS {label}")
        else:
            failures.append(label)
            print(f"  FAIL {label}{(' —— ' + detail) if detail else ''}", file=sys.stderr)

    try:
        bank = json.loads(bank_path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError) as error:
        print(f"proof-exercises selftest: FAIL —— 读不到题库：{error}", file=sys.stderr)
        return 1
    entries = bank_entries(bank)
    if len(entries) < 2:
        print("proof-exercises selftest: FAIL —— 题库少于 2 道，无法做破坏对照", file=sys.stderr)
        return 1
    workdir = Path(tempfile.mkdtemp(prefix="proof-selftest-"))
    try:
        clean = _subset_bank(bank, dataset, 2)
        clean_path = workdir / "bank-clean.json"
        clean_path.write_text(dumps(clean), encoding="utf-8")
        ok, errors, _ = check(clean_path, dataset)
        expect("--check 接受干净题库", ok, "; ".join(errors[:3]))
        expect("--precheck 接受干净题库", precheck(channel, clean_path, label="selftest clean") == 0)

        bad_template = json.loads(json.dumps(clean))
        broken = dict(bad_template["exercises"][0])
        if "sorry" not in broken["template"]:
            print("proof-exercises selftest: FAIL —— 样例 template 里没有 sorry", file=sys.stderr)
            return 1
        broken["template"] = broken["template"].replace("sorry", "exact definitely_not_a_real_lemma_xyz", 1)
        bad_template["exercises"][0] = broken
        bad_template_path = workdir / "bank-bad-template.json"
        bad_template_path.write_text(dumps(bad_template), encoding="utf-8")
        ok, _, _ = check(bad_template_path, dataset)
        expect("--check 咬住被改坏的 template", not ok)
        expect(
            "--precheck 咬住被改坏的 template",
            precheck(channel, bad_template_path, label="selftest bad-template") != 0,
        )

        bad_solution = json.loads(json.dumps(clean))
        broken = dict(bad_solution["exercises"][0])
        broken["solution"] = broken["template"]
        bad_solution["exercises"][0] = broken
        bad_solution_path = workdir / "bank-bad-solution.json"
        bad_solution_path.write_text(dumps(bad_solution), encoding="utf-8")
        ok, _, _ = check(bad_solution_path, dataset)
        expect("--check 咬住被改坏的 solution", not ok)
        expect(
            "--precheck 咬住被改坏的 solution",
            precheck(channel, bad_solution_path, label="selftest bad-solution") != 0,
        )
    finally:
        shutil.rmtree(workdir, ignore_errors=True)
    if failures:
        print(f"proof-exercises selftest: FAIL —— {len(failures)} 条判据没咬住", file=sys.stderr)
        return 1
    print("proof-exercises selftest: PASS —— --check 与 --precheck 都咬得住被改坏的题")
    return 0


# ── CLI ─────────────────────────────────────────────────────────────────────
def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=OUT, help=f"生成物路径（默认 {OUT_REL}）")
    parser.add_argument("--bank", type=Path, help="预检/自检读取的题库（默认 --out）")
    parser.add_argument("--bin", help="判卷引擎（默认 $SOKONANODA_BIN，再退回 scripts/soko）")
    parser.add_argument("--check", action="store_true", help="只对拍生成物（不调用内核）")
    parser.add_argument("--precheck", action="store_true", help="逐题内核预检（template/solution）")
    parser.add_argument("--selftest", action="store_true", help="破坏对照：--check/--precheck 必须判红")
    parser.add_argument("--bite", action="store_true", help="guard-bite 台账入口：坏输入必须判红（rc=1）")
    parser.add_argument("--json", action="store_true", help="打印机器可读的报告")
    args = parser.parse_args(argv)
    bank_path = (args.bank or args.out).resolve()

    try:
        if args.bite:
            return bite(bank_path, load_dataset())
        if args.selftest:
            channel = resolve_channel(args.bin)
            return selftest(channel, bank_path, load_dataset())
        if args.precheck:
            channel = resolve_channel(args.bin)
            return precheck(channel, bank_path)
        if args.check:
            ok, errors, counts = check(bank_path, load_dataset())
            if not ok:
                print("proof-exercises: FAIL（生成物不是最新的）", file=sys.stderr)
                for error in errors[:20]:
                    print(f"  {error}", file=sys.stderr)
                print("  rebuild: python3 scripts/build-proof-exercises.py", file=sys.stderr)
                return 1
            if args.json:
                print(json.dumps({
                    "schema": SCHEMA,
                    "clean": True,
                    "counts": counts,
                }, ensure_ascii=False, indent=2))
            else:
                print(
                    f"proof-exercises: clean（{counts.get('exercises', 0)} 道 · "
                    f"难度 {counts.get('by_difficulty', {})}）"
                )
            return 0
        channel = resolve_channel(args.bin)
        report = build(channel, args.out.resolve(), load_dataset())
        if args.json:
            print(json.dumps(report, ensure_ascii=False, indent=2))
        else:
            selection = report["selection"]
            counts = report["counts"]
            print(
                f"proof-exercises: {counts['exercises']} 道 · "
                f"难度 1/2/3 = {counts['by_difficulty'].get('1', 0)}/"
                f"{counts['by_difficulty'].get('2', 0)}/{counts['by_difficulty'].get('3', 0)} · "
                f"章节 {len(counts['by_chapter'])}"
            )
            print(
                f"  题源 {selection['dataset_exercises']} 道 -> 静态可选 "
                f"{selection['theorem_tactic_templates']} 道 -> 过筛 "
                f"{selection['proof_form_worthy']} 道（排除机械题 {selection['excluded_trivial']}）"
                f" -> template 自包含 {selection['template_open']} · solution 自包含 "
                f"{selection['solution_checked']} -> 收入 {selection['included']} 道"
            )
            print(f"  wrote {OUT_REL}")
        return 0
    except Prerequisite as error:
        print(f"proof-exercises: 无法判定 —— {error}", file=sys.stderr)
        return 3


if __name__ == "__main__":
    raise SystemExit(main())
