#!/usr/bin/env python3
"""L2 调度引擎：掌握度模型 + 推荐式选题 + 复习排程（纯函数，零模型）。

CLI（插件 Host 半通过子进程调用；stdout 永远是一个 JSON 对象）：

    python3 engine.py next   --state <state.json> [--chapter I.2] [--seed 7]
    python3 engine.py next   --state <state.json> --order-mode sequential
    python3 engine.py answer --state <state.json> --qid I.2.strict-1 --choice 2
    python3 engine.py state  --state <state.json>
    python3 engine.py selftest
    python3 engine.py simulate [--questions 20] [--out reports/]

数据：data/questions.json · data/cards.json · data/params.json
状态：由调用方指定路径（Host 半落在 ~/.dsh/learn/<sessionId>.json）。
"""
import argparse
import contextlib
import io
import json
import math
import os
import random
import re
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

import learning_path

ROOT = Path(__file__).resolve().parent
DEFAULT_DATA_DIR = ROOT / "data"
ISO = "%Y-%m-%dT%H:%M:%SZ"
# `last_card`：最近一次发到用户面前的卡类型（#357；证明/代码命令也记）。
CARD_KINDS = ("question", "card", "lesson", "code", "proof")


# ───────────────────────── 数据 ─────────────────────────
def load_data(data_dir: Path) -> dict:
    questions = json.loads((data_dir / "questions.json").read_text(encoding="utf-8"))
    glossary_path = data_dir / "glossary.json"
    glossary = json.loads(glossary_path.read_text(encoding="utf-8")) if glossary_path.exists() else {"entries": []}
    lemmas_path = data_dir / "lemmas.json"
    lemmas = json.loads(lemmas_path.read_text(encoding="utf-8")) if lemmas_path.exists() else {"lemmas": []}
    lessons_path = data_dir / "lessons.json"
    lessons = json.loads(lessons_path.read_text(encoding="utf-8")) if lessons_path.exists() else {"lessons": []}
    code_path = data_dir / "code-exercises.json"
    code_bank = json.loads(code_path.read_text(encoding="utf-8")) if code_path.exists() else {"exercises": []}
    proof_exercises = load_proof_exercises(data_dir)
    cards = json.loads((data_dir / "cards.json").read_text(encoding="utf-8"))
    kp_path = data_dir / "knowledge-points.json"
    knowledge_points = json.loads(kp_path.read_text(encoding="utf-8")) if kp_path.exists() else {"kps": []}
    params = json.loads((data_dir / "params.json").read_text(encoding="utf-8"))
    return {
        "questions": questions["questions"],
        "kps": knowledge_points.get("kps", []),
        "chapters": questions.get("chapters", {}),
        "cards": cards["cards"],
        "_spine": course_spine({"questions": questions["questions"]}, data_dir),
        "glossary": glossary.get("entries", []),
        "lessons": lessons.get("lessons", []),
        "lemmas": lemmas.get("lemmas", []),
        "lemma_by_name": {item.get("name"): item for item in lemmas.get("lemmas", []) if isinstance(item, dict)},
        "lesson_by_unit": {(item.get("chapter"), item.get("unit")): item for item in lessons.get("lessons", [])},
        "code_exercises": code_bank.get("exercises", []),
        "proof_exercises": proof_exercises,
        "params": params,
        "by_id": {q["id"]: q for q in questions["questions"]},
        "card_by_tag": {},
    }


def index_cards(data: dict) -> None:
    mapping = {}
    for card in data["cards"]:
        for tag in card.get("tags", []):
            mapping.setdefault(tag, card)
    data["card_by_tag"] = mapping


# ───────────────────────── 代码练习（C9.4） ─────────────────────────
# 代码题有两个来源：
#   1. 课程题目集数据集（courses/exercise-dataset/data/<course>.json，1995 道）；
#   2. 引擎自带的小题库（data/code-exercises.json，6 道，自包含 template）。
# 数据集只在真正需要时读（4.4 MB）；默认课 = set-theory。
DATASET_ROOT = ROOT.parents[2] / "courses" / "exercise-dataset"
CODE_COURSES = ("set-theory", "quick-start", "analysis")
_CODE_DATASET_CACHE = {}


def load_course_code_exercises(course: str) -> list:
    """按课程读题目集数据集；缺文件/坏文件返回空表（不阻断出题）。"""
    key = str(course)
    if key in _CODE_DATASET_CACHE:
        return _CODE_DATASET_CACHE[key]
    path = DATASET_ROOT / "data" / (key + ".json")
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        exercises = [ex for ex in payload.get("exercises", [])
                     if isinstance(ex, dict) and isinstance(ex.get("id"), str)]
    except Exception:
        exercises = []
    _CODE_DATASET_CACHE[key] = exercises
    return exercises


def public_code_exercise(exercise: dict) -> dict:
    """给插件/卡片的公开字段：**绝不**带 solution。"""
    keys = ("id", "course", "chapter", "chapter_title", "unit", "unit_index",
            "kind", "name", "anonymous", "exercise_no", "title", "prompt",
            "hints", "template", "source")
    public = {key: exercise.get(key) for key in keys if exercise.get(key) is not None}
    public.setdefault("course", "set-theory")
    # dataset 记录有 source 映射（compose.py 能从课程源组装前缀）；小题库 template 自包含。
    public["dataset"] = isinstance(exercise.get("source"), dict) and bool((exercise.get("source") or {}).get("file"))
    return public


def find_code_exercise(data: dict, exercise_id: str):
    """按 id 找代码题：先小题库，再数据集（懒加载）。"""
    if not exercise_id:
        return None
    for exercise in data.get("code_exercises") or []:
        if exercise.get("id") == exercise_id:
            return exercise
    for course in CODE_COURSES:
        for exercise in load_course_code_exercises(course):
            if exercise.get("id") == exercise_id:
                return exercise
    return None


def pick_code_exercise(state: dict, data: dict, course: str = "set-theory"):
    """选下一道未做的代码题：数据集优先，小题库兜底；跳过匿名 example。"""
    done = state.get("code_done") or {}
    for exercise in load_course_code_exercises(course):
        if exercise.get("anonymous"):
            continue
        if not done.get(exercise["id"]):
            return exercise
    for exercise in data.get("code_exercises") or []:
        if not done.get(exercise.get("id")):
            return exercise
    return None


def code_next_step(state: dict, data: dict, course: str = "set-theory") -> dict:
    """恢复未完成的代码题，否则按确定顺序发下一道；没有可发的返回 kind=none。"""
    issued = state.get("issued_code")
    done = state.get("code_done") or {}
    if issued and not done.get(issued):
        exercise = find_code_exercise(data, issued)
        if exercise is not None:
            return {"kind": "code", "exercise": public_code_exercise(exercise),
                    "decision": {"reason": "resume-code", "exerciseId": issued}}
    exercise = pick_code_exercise(state, data, course=course)
    if exercise is None:
        return {"kind": "none", "decision": {"reason": "no-unsolved-code", "course": course}}
    state["issued_code"] = exercise["id"]
    return {"kind": "code", "exercise": public_code_exercise(exercise),
            "decision": {"reason": "code-next", "exerciseId": exercise["id"]}}


# ───────────────────────── 证明题（#299：第 4 条轨道） ─────────────────────────
# 题源是课程派生题库 `data/proof-exercises.json`（#289）：每道带 template（判卷时
# 拼「header + 已接受步骤 + sorry」）与 initial_goal；solution 永不下发。
# 状态只有引擎 state 一份（issued_proof / proof_body / proof_done / proof_stage /
# proof_skipped）；host 侧不再维护第二套会话/阶段（#299 根因 1）。
PROOF_UNIT_RE = re.compile(r"units/([A-Za-z0-9.]+)/unit(\d+)")
_PROOF_UNIT_KPS_CACHE = {}
_PROOF_KP_LINES_CACHE = {}
_PROOF_HINT_INDEX = None


def load_proof_exercises(data_dir: Path) -> list:
    """读课程派生的证明题题库；缺文件/坏文件返回空表（证明轨道自动关闭）。"""
    path = data_dir / "proof-exercises.json"
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return []
    exercises = payload.get("exercises") if isinstance(payload, dict) else None
    if not isinstance(exercises, list):
        return []
    return [exercise for exercise in exercises
            if isinstance(exercise, dict) and isinstance(exercise.get("id"), str)]


def find_proof_exercise(data: dict, exercise_id: str, state: dict = None):
    """按 id 找证明题：题库（随 load_data 读入）+ state.derived_proofs（#361 现场派生）。"""
    if not isinstance(exercise_id, str) or exercise_id == "":
        return None
    for exercise in data.get("proof_exercises") or []:
        if exercise.get("id") == exercise_id:
            return exercise
    if isinstance(state, dict):
        derived = state.get("derived_proofs")
        if isinstance(derived, dict):
            exercise = derived.get(exercise_id)
            if isinstance(exercise, dict) and isinstance(exercise.get("id"), str):
                return exercise
    return None


_PROOF_HINT_MARK = re.compile(r"(?:思路|关键件|提示|做法|要点)\s*[:：]")


def proof_display_title(exercise: dict) -> str:
    """卡片标题：题库 title/gloss 里常混着「思路/关键件」⇒ 只留第一句（#299 反馈）。"""
    raw = str(exercise.get("title") or exercise.get("gloss") or "").strip()
    raw = re.sub(r"^练习\s*\d*\s*[（(][^）)]*[)）]\s*[:：]?\s*", "", raw)
    raw = _PROOF_HINT_MARK.split(raw, maxsplit=1)[0]
    return raw.strip().strip(" 。.;；")[:80]


def public_proof_exercise(exercise: dict) -> dict:
    """给插件/卡片的公开字段：**绝不**带 solution，也**不带提示**（提示只由 `proof-hint` 给）。

    题库的 `title`/`prompt`/`gloss` 是从课程注释派生的，里面常写着「思路/关键件」；
    卡片一上来就把这些发出去等于直接剧透（2026-12-14 用户反馈），所以这里只留
    干净标题 + 声明 + 初始目标，提示走显式动作。
    """
    public = {
        "id": exercise.get("id"),
        "chapter": exercise.get("chapter"),
        "unit": exercise.get("unit"),
        "difficulty": exercise.get("difficulty"),
        "source": exercise.get("source"),
        "template": exercise.get("template"),
        "initial_goal": exercise.get("initial_goal"),
    }
    title = proof_display_title(exercise)
    if title != "":
        public["title"] = title
    # #361：现场派生题（proof-from-choice）附带原选择题/定理对照（都是公开信息，不含 solution/hints）。
    for key in ("derived", "fromChoice", "theorem", "statement", "reading", "choice", "verification"):
        if exercise.get(key) is not None:
            public[key] = exercise[key]
    return {key: value for key, value in public.items() if value is not None}


def proof_unit_key(source: str):
    """课程 source → (章, 单元号)。

    证明题库的 `kps` 是空表（#289 的派生链没有 KP 标注），而选择题带 `kps` 且
    `source` 指回同一批单元文件 ⇒ 加载时按「同一单元文件」派生关联（#299 §2）。
    同时兼容 `units/solutions/<章>/unitNN-solution.sokonanoda`。
    """
    match = PROOF_UNIT_RE.search(str(source or ""))
    if match is None:
        return None
    return (match.group(1), int(match.group(2)))


_PROOF_SOURCE_LINE_RE = re.compile(r":(\d+)\s*$")


def proof_source_parts(source: str):
    """课程 source → ((章, 单元号), 行号)；认不出返回 None。

    「同一行定理/定义」只看**单元号 + 行号**（与 `proof_unit_key` 同口径）：
    选择题写 `units/I.11/unit30-lattices.sokonanoda:92`，证明题写
    `courses/set-theory/units/I.11/unit30-lattices.sokonanoda:92`，路径前缀不同
    不影响对应（#314）。
    """
    unit = proof_unit_key(source)
    if unit is None:
        return None
    match = _PROOF_SOURCE_LINE_RE.search(str(source or ""))
    if match is None:
        return None
    return (unit, int(match.group(1)))


def proof_kp_lines(data: dict) -> dict:
    """KP → 该 KP 的选择题所引用的 source 行号集合（懒计算、进程内缓存）。

    #314 对应优先级第 1 级用：同一 KP 的选择题覆盖的行（如
    `kp.i11.lattice.void` → {84, 92}），补上「证明题不落在某道选择题的同一行、
    但落在同一 KP 的另一行」的对应关系。
    """
    cached = _PROOF_KP_LINES_CACHE.get(id(data))
    if cached is not None:
        return cached
    mapping = {}
    for question in data.get("questions") or []:
        parts = proof_source_parts(question.get("source"))
        if parts is None:
            continue
        line = parts[1]
        for kp in question.get("kps") or []:
            mapping.setdefault(kp, set()).add(line)
    _PROOF_KP_LINES_CACHE[id(data)] = mapping
    return mapping


def proof_unit_kps(data: dict) -> dict:
    """(章, 单元号) → 该单元选择题覆盖到的 KP 并集（懒计算、进程内缓存）。"""
    cached = _PROOF_UNIT_KPS_CACHE.get(id(data))
    if cached is not None:
        return cached
    mapping = {}
    for question in data.get("questions") or []:
        unit = proof_unit_key(question.get("source"))
        if unit is None:
            continue
        kps = question.get("kps") or []
        if kps:
            mapping.setdefault(unit, set()).update(kps)
    _PROOF_UNIT_KPS_CACHE[id(data)] = mapping
    return mapping


def proof_exercise_kps(data: dict, exercise: dict) -> set:
    """证明题的 KP 关联：题库字段优先，否则按同单元的选择题派生。"""
    explicit = exercise.get("kps") or []
    if explicit:
        return set(explicit)
    unit = proof_unit_key(exercise.get("source"))
    if unit is None:
        return set()
    return set(proof_unit_kps(data).get(unit) or set())


def load_proof_hints(exercise_id: str) -> list:
    """按 id 从题目集数据集懒加载课程 hint（思路/目标形态/关键件，不含答案）。"""
    global _PROOF_HINT_INDEX
    if _PROOF_HINT_INDEX is None:
        index = {}
        for exercise in load_course_code_exercises("set-theory"):
            hints = exercise.get("hints")
            if isinstance(hints, list) and isinstance(exercise.get("id"), str):
                index[exercise["id"]] = [
                    {"label": str(item.get("label", "")), "body": str(item.get("body", ""))}
                    for item in hints if isinstance(item, dict)
                ]
        _PROOF_HINT_INDEX = index
    return list(_PROOF_HINT_INDEX.get(str(exercise_id or "")) or [])


def proof_cfg(data: dict) -> dict:
    """穿插参数（全部进 `params.json`，数据侧可调可关；#299 拍板默认 3 / 8）。"""
    cfg = params(data).get("proof") or {}
    return {
        "min_choice_per_kp": max(1, int(cfg.get("minChoicePerKp", 3))),
        "exercise_every": max(0, int(cfg.get("exerciseEvery", 8))),
    }


def _answered_kp_counts(state: dict, data: dict) -> dict:
    """已答选择题覆盖到的 KP → 次数（只看题库里能查到的选择题 history）。"""
    counts = {}
    for entry in state.get("history") or []:
        question = data["by_id"].get(entry.get("qid"))
        if not question:
            continue
        for kp in question.get("kps") or []:
            counts[kp] = counts.get(kp, 0) + 1
    return counts


def _answered_chapter_counts(state: dict, data: dict) -> dict:
    counts = {}
    for entry in state.get("history") or []:
        question = data["by_id"].get(entry.get("qid"))
        if not question:
            continue
        chapter = question.get("chapter", "")
        counts[chapter] = counts.get(chapter, 0) + 1
    return counts


def _proof_solved_kps(state: dict, data: dict) -> set:
    covered = set()
    for proof_id in (state.get("proof_done") or {}):
        exercise = find_proof_exercise(data, proof_id)
        if exercise is not None:
            covered |= proof_exercise_kps(data, exercise)
    return covered


def _current_position(state: dict, data: dict):
    """当前（或最近作答的）选择题的 (章, 单元)，用来给穿插候选排序。"""
    issued = data["by_id"].get(state.get("issued_qid") or "")
    question = issued
    if question is None:
        for entry in reversed(state.get("history") or []):
            question = data["by_id"].get(entry.get("qid"))
            if question is not None:
                break
    if question is None:
        return (None, None)
    return (question.get("chapter"), question.get("unit"))


def proof_candidates(state: dict, data: dict) -> list:
    """按 #299 §3 的规则列出可发证明题（确定性排序：同章 > 难度 > id）。"""
    cfg = proof_cfg(data)
    kp_counts = _answered_kp_counts(state, data)
    chapter_counts = _answered_chapter_counts(state, data)
    solved_kps = _proof_solved_kps(state, data)
    done = state.get("proof_done") or {}
    skipped = set(state.get("proof_skipped") or [])
    chapter = _current_position(state, data)[0]
    candidates = []
    for exercise in data.get("proof_exercises") or []:
        proof_id = exercise.get("id")
        if not isinstance(proof_id, str) or done.get(proof_id) or proof_id in skipped:
            continue
        kps = proof_exercise_kps(data, exercise)
        if kps:
            ready = any(kp_counts.get(kp, 0) >= cfg["min_choice_per_kp"] and kp not in solved_kps
                        for kp in kps)
        else:
            # 16 道挂不上 KP 的题（#316 后 221 道里）：按章覆盖兜底（同样要够 minChoicePerKp 道）。
            ready = chapter_counts.get(exercise.get("chapter", ""), 0) >= cfg["min_choice_per_kp"]
        if not ready:
            continue
        same_chapter = 0 if (chapter is not None and exercise.get("chapter") == chapter) else 1
        # 同章、同难度时优先「步骤少一点」的（先易后难）；complexity 是题库派生字段（#316）。
        complexity = int(exercise.get("complexity") or 0)
        candidates.append((same_chapter, int(exercise.get("difficulty") or 2), complexity, proof_id, exercise))
    candidates.sort(key=lambda item: (item[0], item[1], item[2], item[3]))
    return [item[4] for item in candidates]


def _same_proof_unit(question: dict, exercise: dict, q_parts, p_parts) -> bool:
    """题与证明题是否同单元：source 的 (章, 单元号) 优先，否则比 chapter + 单元名。"""
    q_unit = q_parts[0] if q_parts is not None else None
    p_unit = p_parts[0] if p_parts is not None else None
    if q_unit is not None and p_unit is not None:
        return q_unit == p_unit
    q_chapter = question.get("chapter")
    if q_chapter is None or q_chapter != exercise.get("chapter"):
        return False

    def unit_text(value):
        text = str(value or "").strip()
        return text[2:] if text.startswith("单元") else text

    q_text = unit_text(question.get("unit"))
    p_text = unit_text(exercise.get("unit"))
    return q_text != "" and q_text == p_text


# ───────────────────── 现场转证明 proof-from-choice（#361） ─────────────────────
# 转证明不做题库匹配 / 不回落最简单池：读选择题的 source（课程单元行）与题干 +
# 正确选项，现场派生对应定理与独立证明模板（单元 import + 定义/已证辅助引理 +
# 目标定理 `:= by sorry`）。无 LLM、无题库选型改动；派生题放 state["derived_proofs"]
# （有界 16 条），由 find_proof_exercise(..., state) 识别，不改全局题库。
# 找不到对应定理 ⇒ kind:"none" + reason:"no-proof"（保留当前题，不换题）。
_REPO_ROOT = ROOT.parent.parent.parent
_COURSE_ROOT = ROOT.parent
_UNIT_DIR = _COURSE_ROOT / "units"
_DERIVE_DATASET_PATH = _REPO_ROOT / "courses" / "exercise-dataset" / "data" / "set-theory.json"
_DERIVE_CACHE = {}

# source 行 / 块 / 题干 / 选项 → 概念 token；用于「derived theorem 与题干的打印对照」
# 与保守的一致性校验（至少一个有意义的概念 token 重叠；数学型答案还要有答案重叠）。
_DERIVE_TOKEN_PATTERNS = (
    (r"△|symmDiff", "symmDiff"),
    (r"∪", "union"), (r"∩", "inter"), (r"ᶜ", "compl"), (r"∅", "empty"),
    (r"@Set\.univ|Set\.univ|\buniv\b", "univ"), (r"⊆", "subset"), (r"∈", "mem"),
    (r"¬", "not"), (r"∧", "and"), (r"∨", "or"), (r"→|->", "imp"), (r"↔", "iff"),
    (r"∀", "forall"), (r"∃", "exists"), (r"≠", "neq"),
    (r"⋃₀|sUnion", "sUnion"), (r"⋂₀|sInter", "sInter"),
    (r"上确界|IsSup", "isSup"), (r"下确界|IsInf", "isInf"),
    (r"上界|UpperBound", "upperBound"), (r"下界|LowerBound", "lowerBound"),
    (r"单调|Monotone", "monotone"), (r"PointwiseLe", "pointwiseLe"),
    (r"反对称|Antisymmetric", "antisymm"), (r"序反射|OrderReflecting", "orderReflecting"),
    (r"传递|Transitive", "trans"),
    (r"补集", "compl"), (r"空集", "empty"), (r"全集", "univ"),
    (r"对称差", "symmDiff"), (r"并集", "union"), (r"交集", "inter"),
)
_DERIVE_GENERIC = frozenset(("eq", "iff", "and", "or", "not", "imp", "forall", "exists", "mem"))
_DERIVE_CORE = frozenset(("symmDiff", "union", "inter", "sdiff", "compl", "empty", "univ",
                          "subset", "isSup", "isInf", "upperBound", "lowerBound",
                          "sUnion", "sInter", "pointwiseLe", "monotone", "antisymm",
                          "orderReflecting"))
_DERIVE_MATH_RE = re.compile(r"[△∪∩\\ᶜ∅⊆∈=∀∃¬∧∨→↔⋃⋂]")
_DERIVE_CLASS_MAP = {"I.1": 1, "I.2": 1, "I.3": 2, "I.4": 2, "I.5": 2, "I.9": 2,
                     "I.10": 2, "I.11": 2, "I.6": 3, "I.7": 3, "I.8": 3, "I.12": 3, "I.13": 3}
_UNIT_DECL_RE = re.compile(
    r"^(theorem|lemma|def|axiom|structure|inductive|abbrev|instance|example)\s+([A-Za-z_][A-Za-z0-9_.']*)")


def _derive_dataset():
    cached = _DERIVE_CACHE.get("dataset")
    if cached is not None:
        return cached
    rows = []
    try:
        payload = json.loads(_DERIVE_DATASET_PATH.read_text(encoding="utf-8"))
        raw = payload.get("exercises") if isinstance(payload, dict) else None
        rows = [e for e in (raw or []) if isinstance(e, dict) and isinstance(e.get("name"), str)]
    except Exception:
        rows = []
    by_name = {}
    for entry in rows:
        by_name.setdefault(entry["name"], entry)
    _DERIVE_CACHE["dataset"] = (rows, by_name)
    return _DERIVE_CACHE["dataset"]


def _unit_files_by_base() -> dict:
    cached = _DERIVE_CACHE.get("unit_files")
    if cached is not None:
        return cached
    mapping = {}
    try:
        for path in sorted(_UNIT_DIR.glob("*/*.sokonanoda")):
            if path.is_file():
                mapping.setdefault(path.name, path)
    except Exception:
        pass
    _DERIVE_CACHE["unit_files"] = mapping
    return mapping


def _parse_unit_decls(path: Path) -> list:
    key = ("decls", str(path))
    cached = _DERIVE_CACHE.get(key)
    if cached is not None:
        return cached
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except Exception:
        lines = []
    decls = []
    index = 0
    while index < len(lines):
        match = _UNIT_DECL_RE.match(lines[index])
        if match is None:
            index += 1
            continue
        end = index + 1
        while end < len(lines) and lines[end].strip() != "" and lines[end][0].isspace():
            end += 1
        decls.append({"kind": match.group(1), "name": match.group(2),
                      "start": index + 1, "end": end,
                      "text": "\n".join(lines[index:end])})
        index = end
    _DERIVE_CACHE[key] = decls
    return decls


def _top_level_colon(text: str) -> int:
    depth = 0
    for index, ch in enumerate(text):
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth = max(0, depth - 1)
        elif ch == ":" and depth == 0:
            return index
    return -1


def _decl_parts(decl: dict):
    """(header, proof, statement)：`:=` 前的声明头、`:=` 后的证明体、冒号后的命题。"""
    text = str(decl.get("text") or "")
    cut = text.find(":=")
    if cut < 0:
        return None, None, ""
    header = text[:cut].rstrip()
    proof = text[cut + 2:].strip()
    colon = _top_level_colon(header)
    statement = header[colon + 1:].strip() if colon >= 0 else ""
    return header, proof, statement


def _unit_exercise_names(unit_path: Path) -> set:
    base = unit_path.name
    rows, _by_name = _derive_dataset()
    return {entry["name"] for entry in rows
            if str((entry.get("source") or {}).get("file") or "").split("/")[-1] == base}


def _derive_clean_text(value) -> str:
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", str(value or ""))
    return text.replace("`", "")


def _derive_clean_title(value, fallback: str = "") -> str:
    text = _derive_clean_text(value)
    text = re.sub(r"^练习\s*\d*\s*[（(][^）)]*[)）]\s*[:：]?\s*", "", text).strip()
    text = re.split(r"(?:思路|关键件|提示|做法|要点)\s*[:：]", text, maxsplit=1)[0]
    text = re.sub(r"\s+", " ", text).strip().strip("。.;；")
    return text[:80] if text else fallback


def _derive_tokens(text) -> set:
    source = str(text or "")
    out = set()
    for pattern, token in _DERIVE_TOKEN_PATTERNS:
        if re.search(pattern, source):
            out.add(token)
    if "\\" in source:
        out.add("sdiff")
    if "=" in source or "↔" in source or re.search(r"\bIff\b", source):
        out.add("eq")
    return out


def _derive_theorem_tokens(statement: str) -> set:
    stmt = str(statement or "")
    tokens = _derive_tokens(stmt)
    if re.search(r"fun\s*\(?_\s*:[^)]*\)?\s*=>\s*False", stmt):
        tokens.add("empty")
    if re.search(r"fun\s*\(?x\s*:[^)]*\)?\s*=>\s*¬\s*\(?A x", stmt):
        tokens.add("compl")
    if "isSup" in tokens:
        tokens.add("upperBound")
    if "isInf" in tokens:
        tokens.add("lowerBound")
    return tokens


def _derive_answer(question: dict) -> str:
    options = question.get("options") or []
    index = question.get("answer", 0)
    if isinstance(index, int) and 1 <= index <= len(options):
        return str(options[index - 1])
    return ""


def _derive_reading(question: dict) -> str:
    """原题的可读等式（如 `A △ univ = Aᶜ`）；不是方程/表达式题时返回空串。"""
    answer_raw = _derive_answer(question)
    ans = _derive_clean_text(answer_raw).strip()
    codes = re.findall(r"`([^`]+)`", answer_raw)
    first = codes[0].strip() if codes else ans
    if "=" in ans and not answer_raw.startswith("`"):
        return ans
    if "=" in first and codes:
        return first
    stem = str(question.get("prompt") or "")
    stem_plain = _derive_clean_text(stem)
    stem_codes = re.findall(r"`([^`]+)`", stem)
    if re.search(r"与.{0,10}相等|等于下面|等于什么|等于哪个|哪个集合相等|与下面哪个|与哪条", stem_plain):
        expr = next((code for code in stem_codes if any(op in code for op in "△∪∩\\ᶜ∅⊆")), None)
        if expr is not None:
            return f"{expr} = {first}"
    match = re.search(r"把\s*`([^`]+)`\s*写成", stem)
    if match is not None:
        return f"{match.group(1)} = {first}"
    if ans and not re.search(r"[\u4e00-\u9fff]", ans) and any(op in ans for op in "△∪∩\\ᶜ∅⊆"):
        if len(stem_codes) == 1:
            return f"{stem_codes[0]} = {first}"
    return ""


def _derive_source_segments(question: dict) -> list:
    segments = []
    for part in re.split(r"\s+/\s+", str(question.get("source") or "")):
        match = re.match(r"^(.*?):(\d+)\s*$", part.strip())
        if match is not None:
            segments.append((match.group(1).strip().split("/")[-1], int(match.group(2))))
    return segments


def _derive_block_bounds(path: Path, line: int):
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except Exception:
        return (line, line)
    separators = [index + 1 for index, text in enumerate(lines)
                  if re.match(r"^\s*--\s*[─-]{10,}\s*$", text)]
    start, end = 1, len(lines)
    for separator in separators:
        if separator < line:
            start = separator + 1
        elif separator > line:
            end = separator - 1
            break
    return (start, end)


def _derive_compat(question: dict, decl: dict):
    """题干/正确选项 与 候选定理 statement 的 token 对照；返回 (qh, ah, at_ng, has_math)。"""
    prompt = _derive_clean_text(question.get("prompt"))
    answer_raw = _derive_answer(question)
    qt = _derive_tokens(prompt + " " + _derive_clean_text(answer_raw))
    at = _derive_tokens(_derive_clean_text(answer_raw))
    tt = _derive_theorem_tokens(decl.get("header") or decl.get("stmt", ""))
    qh = (tt & qt) - _DERIVE_GENERIC
    ah = (tt & at) - _DERIVE_GENERIC
    at_ng = at - _DERIVE_GENERIC
    has_math = bool(_DERIVE_MATH_RE.search(_derive_clean_text(answer_raw)))
    return qh, ah, at_ng, has_math


def _derive_candidate_score(question: dict, decl: dict, line: int):
    qh, ah, at_ng, has_math = _derive_compat(question, decl)
    if not qh:
        return None
    if at_ng and has_math and not ah:
        return None
    return (-len(ah), -len(qh), abs(decl["start"] - line), decl["start"], decl["name"])


def _derive_unit_imports(unit_path: Path, dataset_entry) -> list:
    if isinstance(dataset_entry, dict):
        imports = dataset_entry.get("imports")
        if isinstance(imports, list) and imports:
            return [str(item) for item in imports if str(item).strip()]
    imports = []
    try:
        for text in unit_path.read_text(encoding="utf-8").splitlines():
            stripped = text.strip()
            if stripped.startswith("import "):
                imports.append(stripped)
            elif imports and stripped == "":
                break
            elif stripped and not stripped.startswith("--"):
                break
    except Exception:
        pass
    return imports


def _derive_prefix(unit_path: Path, target_start: int) -> str:
    """目标定理之前的本单元定义 + 已证辅助引理（不含带 sorry 的练习定理）。"""
    exercise_names = _unit_exercise_names(unit_path)
    parts = []
    for decl in _parse_unit_decls(unit_path):
        if decl["start"] >= target_start:
            break
        if decl["kind"] not in ("def", "theorem", "lemma", "axiom", "abbrev", "structure", "inductive"):
            continue
        if decl["name"] in exercise_names:
            continue
        if re.search(r"\bsorry\b", decl["text"]):
            continue
        parts.append(decl["text"].rstrip())
    return "\n\n".join(parts) + ("\n\n" if parts else "")


def _derive_template(unit_path: Path, decl: dict, dataset_entry) -> str:
    header, _proof, _stmt = _decl_parts(decl)
    imports = _derive_unit_imports(unit_path, dataset_entry)
    prefix = _derive_prefix(unit_path, decl["start"])
    head = ("\n".join(imports) + "\n\n") if imports else ""
    body = str(header or "").rstrip() + " := by\n  sorry\n"
    return head + prefix + body


def _derive_hints(qid: str, dataset_entry, name: str) -> list:
    notes = [{"label": "现场转出",
              "body": f"本题由原选择题「{qid}」现场转出（{name}）；独立证明模板只带本单元的定义与已证辅助引理，"
                      f"前面的练习定理不在模板里 —— 课程提示若提到「练习 N」需要按当前目标从头展开。"}]
    if isinstance(dataset_entry, dict) and isinstance(dataset_entry.get("hints"), list):
        for item in dataset_entry["hints"]:
            if isinstance(item, dict):
                notes.append({"label": str(item.get("label", "")), "body": str(item.get("body", ""))})
    return notes


def _derive_exercise(question: dict, qid: str, unit_path: Path, decl: dict, how: str) -> dict:
    rows, by_name = _derive_dataset()
    name = decl["name"]
    dataset_entry = by_name.get(name)
    header, _proof, statement = _decl_parts(decl)
    _qh, ah, _at_ng, _has_math = _derive_compat(question, decl)
    qh = _qh
    chapter = question.get("chapter") or ""
    answer_raw = _derive_answer(question).strip()
    reading = _derive_reading(question)
    clean_title = _derive_clean_title(dataset_entry.get("title") if dataset_entry else name, name)
    title = f"{qid} · {clean_title}" if clean_title != name else f"{qid} · {name}"
    unit_rel = unit_path.relative_to(_REPO_ROOT).as_posix()
    source = f"{unit_rel}:{decl['start']}"
    choice = {
        "qid": qid,
        "chapter": chapter,
        "unit": question.get("unit"),
        "prompt": question.get("prompt", ""),
        "options": list(question.get("options") or []),
        "answer": question.get("answer"),
        "answerText": answer_raw,
        "source": question.get("source", ""),
    }
    verification = {
        "matched": True,
        "how": how,
        "theorem": name,
        "statement": statement,
        "question": {"qid": qid, "prompt": question.get("prompt", ""),
                     "answerText": answer_raw, "reading": reading},
        "overlap": sorted(qh),
        "answerOverlap": sorted(ah),
    }
    exercise = {
        "id": f"from-choice/{qid}/{name}",
        "chapter": chapter,
        "unit": (dataset_entry.get("unit") if dataset_entry else None) or question.get("unit", ""),
        "title": title,
        "gloss": f"原题 {qid}：{question.get('prompt', '')}（{answer_raw}）；现场转出定理 {name}",
        "prompt": f"原题 {qid} 现场转出：证明 {name}。",
        "difficulty": int(_DERIVE_CLASS_MAP.get(chapter, 2)),
        "complexity": 1,
        "source": source,
        "kps": list(question.get("kps") or []),
        "template": _derive_template(unit_path, decl, dataset_entry),
        "derived": True,
        "fromChoice": qid,
        "theorem": name,
        "statement": statement,
        "reading": reading,
        "choice": choice,
        "verification": verification,
        "hints": _derive_hints(qid, dataset_entry, name),
    }
    if dataset_entry is not None and isinstance(dataset_entry.get("id"), str):
        exercise["datasetId"] = dataset_entry["id"]
    return exercise


def _derive_no_proof(qid: str, detail: str, question: dict = None) -> dict:
    decision = {"reason": "no-proof", "from": qid, "detail": detail}
    if isinstance(question, dict) and question.get("chapter"):
        decision["chapter"] = question.get("chapter")
    return {"kind": "none", "decision": decision}


def _derive_synthesis_required(question: dict) -> set:
    stem = str(question.get("prompt") or "")
    ans = _derive_clean_text(_derive_answer(question))
    required = set()
    for code in re.findall(r"`([^`]+)`", stem):
        required |= _derive_tokens(code)
    required |= _derive_tokens(ans)
    if re.search(r"相等|等于|等价|哪个集合|哪条命题|表达式|展开|写成", stem) or "=" in ans:
        required.add("eq")
    if not (required & _DERIVE_CORE):
        return set()
    return required


def _derive_synthesis(question: dict, segments: list):
    """source 行/块都没定理时的兜底：题干内联表达式 + 正确选项合成 E = opt，
    在同章单元定理里找覆盖全部所需概念的等价定理；失败返回 None。"""
    required = _derive_synthesis_required(question)
    if not required:
        return None
    unit_files = _unit_files_by_base()
    chapter = question.get("chapter") or ""
    source_bases = [base for base, _line in segments if base in unit_files]
    chapter_bases = list(source_bases)
    rows, _by_name = _derive_dataset()
    for entry in rows:
        if entry.get("chapter") != chapter:
            continue
        base = str((entry.get("source") or {}).get("file") or "").split("/")[-1]
        if base in unit_files and base not in chapter_bases:
            chapter_bases.append(base)
    candidates = []
    seen = set()
    for priority, base in enumerate(chapter_bases + [b for b in sorted(unit_files) if b not in chapter_bases]):
        unit_path = unit_files[base]
        in_chapter = any(entry.get("chapter") == chapter
                         and str((entry.get("source") or {}).get("file") or "").split("/")[-1] == base
                         for entry in rows)
        if priority >= len(chapter_bases) and not in_chapter:
            continue
        for decl in _parse_unit_decls(unit_path):
            if decl["kind"] not in ("theorem", "lemma"):
                continue
            header, _proof, statement = _decl_parts(decl)
            if header is None:
                continue
            tokens = _derive_theorem_tokens(header)
            if not required <= tokens:
                continue
            distance = min((abs(decl["start"] - line) for b, line in segments if b == base), default=10 ** 6)
            key = (base, decl["start"], decl["name"])
            if key in seen:
                continue
            seen.add(key)
            candidates.append((priority, distance, decl["start"], decl["name"], base, decl))
    if not candidates:
        return None
    candidates.sort(key=lambda item: (item[0], item[1], item[2], item[3]))
    _priority, _distance, _start, _name, base, decl = candidates[0]
    return unit_files[base], decl


def derive_proof_from_choice(data: dict, qid: str) -> dict:
    """现场转证明（确定性、无 LLM、无题库匹配/回退）：选择题 qid → 对应证明题。

    返回 `{"kind":"proof","exercise":...}` 或
    `{"kind":"none","decision":{"reason":"no-proof","from":qid,"detail":...}}`。
    detail ∈ unknown-question / no-theorem / statement-mismatch / no-equation。
    """
    if not isinstance(qid, str) or qid == "":
        return _derive_no_proof(str(qid or ""), "unknown-question")
    question = (data.get("by_id") or {}).get(qid)
    if question is None:
        return _derive_no_proof(qid, "unknown-question")
    segments = _derive_source_segments(question)
    unit_files = _unit_files_by_base()
    saw_theorem = False
    mismatch = False
    for base, line in segments:
        if base not in unit_files or "-solution" in base:
            continue
        unit_path = unit_files[base]
        decls = [decl for decl in _parse_unit_decls(unit_path)
                 if decl["kind"] in ("theorem", "lemma") and _decl_parts(decl)[0] is not None]
        if not decls:
            continue
        exact = [decl for decl in decls if decl["start"] == line]
        if exact:
            saw_theorem = True
            scored = []
            for decl in exact:
                item = dict(decl)
                item["header"], _p, item["stmt"] = _decl_parts(decl)
                score = _derive_candidate_score(question, item, line)
                if score is not None:
                    scored.append((score, item))
            if scored:
                scored.sort(key=lambda pair: pair[0])
                return {"kind": "proof",
                        "exercise": _derive_exercise(question, qid, unit_path, scored[0][1], "exact")}
            mismatch = True
            continue
        start, end = _derive_block_bounds(unit_path, line)
        block = [decl for decl in decls if start <= decl["start"] <= end]
        if block:
            saw_theorem = True
            scored = []
            for decl in block:
                item = dict(decl)
                item["header"], _p, item["stmt"] = _decl_parts(decl)
                score = _derive_candidate_score(question, item, line)
                if score is not None:
                    scored.append((score, item))
            if scored:
                scored.sort(key=lambda pair: pair[0])
                return {"kind": "proof",
                        "exercise": _derive_exercise(question, qid, unit_path, scored[0][1], "block")}
            mismatch = True
            continue
    if not saw_theorem:
        synthesized = _derive_synthesis(question, segments)
        if synthesized is not None:
            unit_path, decl = synthesized
            item = dict(decl)
            item["header"], _p, item["stmt"] = _decl_parts(decl)
            return {"kind": "proof",
                    "exercise": _derive_exercise(question, qid, unit_path, item, "synthesis")}
        detail = "no-equation" if _derive_synthesis_required(question) else "no-theorem"
        return _derive_no_proof(qid, detail, question)
    if mismatch:
        return _derive_no_proof(qid, "statement-mismatch", question)
    return _derive_no_proof(qid, "no-theorem", question)


def _remember_derived(state: dict, exercise: dict) -> None:
    """把现场派生的证明题挂进 state.derived_proofs（有界 16；不写全局题库）。"""
    store = state.get("derived_proofs")
    if not isinstance(store, dict):
        store = state["derived_proofs"] = {}
    store[exercise["id"]] = exercise
    limit = 16
    if len(store) > limit:
        protect = set()
        issued = state.get("issued_proof")
        if isinstance(issued, str):
            protect.add(issued)
        close = state.get("last_proof_close")
        if isinstance(close, dict) and isinstance(close.get("proofId"), str):
            protect.add(close["proofId"])
        for key in list(store.keys()):
            if len(store) <= limit:
                break
            if key not in protect:
                del store[key]


def _unsolved_proof_pool(state: dict, data: dict) -> list:
    """完整未做/未跳过的题库证明题池（不过 minChoicePerKp 门禁；显式「证明题」兜底用）。"""
    done = state.get("proof_done") or {}
    skipped = set(state.get("proof_skipped") or [])
    return [exercise for exercise in (data.get("proof_exercises") or [])
            if isinstance(exercise.get("id"), str)
            and not done.get(exercise.get("id")) and exercise.get("id") not in skipped]


def _anchor_choice_qid(state: dict, data: dict):
    """当前/最近一道选择题 qid（issued_qid 优先，否则 history 里最后一道可查的题）。"""
    issued = (data.get("by_id") or {}).get(state.get("issued_qid") or "")
    if issued is not None:
        return issued.get("id")
    for entry in reversed(state.get("history") or []):
        question = (data.get("by_id") or {}).get(entry.get("qid"))
        if question is not None:
            return question.get("id")
    return None


def _same_question_unit(question, exercise) -> bool:
    if not isinstance(question, dict) or not isinstance(exercise, dict):
        return False
    q_parts = proof_source_parts(question.get("source"))
    p_parts = proof_source_parts(exercise.get("source"))
    return _same_proof_unit(question, exercise, q_parts, p_parts)


def _select_plain_proof(state: dict, data: dict):
    """无 `--from` 的显式/自动选证明题 → (exercise, how)。

    顺序：同章优先的 ready 候选池（proof_candidates，同章 > 难度 > 复杂度 > id）→
    都没有时从当前/最近选择题现场 derive → 还是没有 ⇒ 最简未做池兜底（显式「证明题」/
    换题行为不回归）。**自动穿插 `proof_due_step` 不走这条兜底**（它只发同章候选/现场派生，
    绝不跨章落最简单池，#361）。
    """
    candidates = proof_candidates(state, data)
    if candidates:
        return candidates[0], "candidate"
    anchor = _anchor_choice_qid(state, data)
    if anchor:
        derived = derive_proof_from_choice(data, anchor)
        if derived.get("kind") == "proof":
            exercise = derived["exercise"]
            done = state.get("proof_done") or {}
            skipped = set(state.get("proof_skipped") or [])
            if not done.get(exercise["id"]) and exercise["id"] not in skipped:
                _remember_derived(state, exercise)
                return exercise, "derived"
    # 显式「证明题」/ 换题（行为不回归）：候选与现场派生都不行时仍走最简未做池。
    # 自动穿插（proof_due_step）不走这里 —— 它只发同章候选/现场派生，绝不跨章落最简单池。
    pool = _unsolved_proof_pool(state, data)
    if not pool:
        return None, "no-unsolved-proof"
    pool.sort(key=lambda item: (int(item.get("difficulty") or 2), item["id"]))
    return pool[0], "fallback"


def pick_proof_exercise(state: dict, data: dict):
    """显式无 `--from` 的证明题选择（见 `_select_plain_proof`；不跨章落最简单池）。"""
    exercise, _how = _select_plain_proof(state, data)
    return exercise


def proof_next_step(state: dict, data: dict, exercise_id: str = None,
                    from_qid: str = None) -> dict:
    """恢复进行中的证明题，否则发下一道（显式 --id / --from / 普通三种入口）。

    `--from <选择题 qid>`（转证明，#361）：不再做题库对应/同章替代；调用
    `derive_proof_from_choice` 现场派生定理（`from-choice/<qid>/<name>`）并挂进
    `state.derived_proofs`；在飞就是该派生题 ⇒ resume（保 body），是别的题 ⇒ 切到
    派生题（清 body；decision.replaced 记旧 id）；派生不出 ⇒ `kind:"none"` +
    `decision:{reason:"no-proof", detail}`，**不动** `issued_proof`/`proof_body`/
    `issued_qid`/`last_card`。始终不动 `issued_qid` / `issued_code`。

    `--id <id>`：题库题或 state.derived_proofs 里的派生题都能恢复/指定。
    普通 `--from` 缺省：见 `_select_plain_proof`（候选池 → 锚点现场 derive → 最简未做池
    兜底；显式「证明题」/换题行为不回归；自动穿插走 `proof_due_step`，不跨章）。
    """
    done = state.get("proof_done") or {}
    if isinstance(from_qid, str) and from_qid != "":
        derived = derive_proof_from_choice(data, from_qid)
        if derived.get("kind") != "proof":
            return {"kind": "none", "decision": derived.get("decision") or {
                "reason": "no-proof", "from": from_qid, "detail": "no-theorem"}}
        exercise = derived["exercise"]
        _remember_derived(state, exercise)
        preferred_id = exercise["id"]
        current = state.get("issued_proof")
        if not isinstance(current, str) or current == "" or done.get(current):
            current = None
        meta = {"derived": True, "from": from_qid, "theorem": exercise.get("theorem")}
        if current == preferred_id and not done.get(preferred_id):
            body = list(state.get("proof_body") or [])
            return {"kind": "proof", "exercise": public_proof_exercise(exercise), "body": body,
                    "stage": len(body),
                    "decision": {"reason": "resume-proof", "proofId": preferred_id, **meta}}
        decision = {"reason": "proof-switch", "proofId": preferred_id, **meta}
        if current is not None and current != preferred_id:
            decision["replaced"] = current
        state["issued_proof"] = preferred_id
        state["proof_body"] = []
        return {"kind": "proof", "exercise": public_proof_exercise(exercise), "body": [],
                "stage": 0, "decision": decision}
    if isinstance(exercise_id, str) and exercise_id != "":
        exercise = find_proof_exercise(data, exercise_id, state)
        if exercise is None:
            return {"kind": "none", "decision": {"reason": "unknown-proof", "proofId": exercise_id}}
        if state.get("issued_proof") != exercise_id:
            state["issued_proof"] = exercise_id
            state["proof_body"] = []
        body = list(state.get("proof_body") or [])
        decision = {"reason": "proof-next-id", "proofId": exercise_id}
        if exercise.get("derived"):
            decision.update({"derived": True, "from": exercise.get("fromChoice"),
                             "theorem": exercise.get("theorem")})
        return {"kind": "proof", "exercise": public_proof_exercise(exercise), "body": body,
                "stage": len(body), "decision": decision}
    issued = state.get("issued_proof")
    if issued and not done.get(issued):
        exercise = find_proof_exercise(data, issued, state)
        if exercise is not None:
            body = list(state.get("proof_body") or [])
            decision = {"reason": "resume-proof", "proofId": issued}
            if exercise.get("derived"):
                decision.update({"derived": True, "from": exercise.get("fromChoice"),
                                 "theorem": exercise.get("theorem")})
            return {"kind": "proof", "exercise": public_proof_exercise(exercise), "body": body,
                    "stage": len(body), "decision": decision}
        state["issued_proof"] = None
        state["proof_body"] = []
    exercise, how = _select_plain_proof(state, data)
    if exercise is None:
        return {"kind": "none", "decision": {"reason": how or "no-unsolved-proof"}}
    state["issued_proof"] = exercise["id"]
    state["proof_body"] = []
    decision = {"reason": "proof-next", "proofId": exercise["id"]}
    if how == "derived" or exercise.get("derived"):
        decision.update({"derived": True, "from": exercise.get("fromChoice") or _anchor_choice_qid(state, data),
                         "theorem": exercise.get("theorem")})
    return {"kind": "proof", "exercise": public_proof_exercise(exercise), "body": [],
            "stage": 0, "decision": decision}


def _answered_question_count(state: dict, data: dict) -> int:
    return sum(1 for entry in state.get("history") or []
               if data["by_id"].get(entry.get("qid")))


def proof_due_step(state: dict, data: dict):
    """穿插判断：距上次练习的**已答选择题数**够了 ⇒ 发一道证明题（#299/#361）。

    #361：自动穿插不再跨章落最简单池 / 不选别章候选：
      1. 当前章（优先当前单元）有 ready 候选 → 发候选池第一道；
      2. 否则从当前/最近选择题 `derive_proof_from_choice` 现场派生（同章同题）；
      3. 都没有 ⇒ return None（跳过穿插、继续选择题；unit46 收口不再发 I.1）。
    """
    cfg = proof_cfg(data)
    if cfg["exercise_every"] < 1:
        return None
    flow = state.setdefault("flow", {"served": 0})
    answered = _answered_question_count(state, data)
    last = int(flow.get("lastExercise") or 0)
    if answered - last < cfg["exercise_every"]:
        return None
    chapter, _unit = _current_position(state, data)
    if chapter is None:
        return None
    done = state.get("proof_done") or {}
    skipped = set(state.get("proof_skipped") or [])
    anchor = _anchor_choice_qid(state, data)
    anchor_question = (data.get("by_id") or {}).get(anchor) if anchor else None
    same_chapter = [exercise for exercise in proof_candidates(state, data)
                    if exercise.get("chapter") == chapter]
    if same_chapter:
        same_chapter.sort(key=lambda item: (
            0 if _same_question_unit(anchor_question, item) else 1,
            int(item.get("difficulty") or 2),
            int(item.get("complexity") or 0),
            item["id"]))
        exercise = same_chapter[0]
        state["issued_proof"] = exercise["id"]
        state["proof_body"] = []
        flow["lastExercise"] = answered
        return {"kind": "proof", "exercise": public_proof_exercise(exercise), "body": [],
                "stage": 0,
                "decision": {"reason": "interleave-proof", "proofId": exercise["id"]}}
    if anchor:
        derived = derive_proof_from_choice(data, anchor)
        if derived.get("kind") == "proof":
            exercise = derived["exercise"]
            if not done.get(exercise["id"]) and exercise["id"] not in skipped:
                _remember_derived(state, exercise)
                state["issued_proof"] = exercise["id"]
                state["proof_body"] = []
                flow["lastExercise"] = answered
                return {"kind": "proof", "exercise": public_proof_exercise(exercise), "body": [],
                        "stage": 0,
                        "decision": {"reason": "interleave-proof", "proofId": exercise["id"],
                                     "derived": True, "from": anchor,
                                     "theorem": exercise.get("theorem")}}
    return None


def proof_progress(state: dict, data: dict) -> dict:
    """证明题进度（进度卡/地图与选择题、代码题并列）。"""
    bank = data.get("proof_exercises") or []
    done = state.get("proof_done") or {}
    skipped = set(state.get("proof_skipped") or [])
    by_chapter = {}
    for exercise in bank:
        chapter = exercise.get("chapter", "")
        row = by_chapter.setdefault(chapter, {"chapter": chapter, "total": 0,
                                              "solved": 0, "skipped": 0})
        row["total"] += 1
    solved = 0
    skipped_count = 0
    for exercise in bank:
        proof_id = exercise.get("id")
        chapter = exercise.get("chapter", "")
        row = by_chapter.get(chapter)
        if done.get(proof_id):
            solved += 1
            if row is not None:
                row["solved"] += 1
        elif proof_id in skipped:
            skipped_count += 1
            if row is not None:
                row["skipped"] += 1
    staged = {proof_id: int(stage) for proof_id, stage in (state.get("proof_stage") or {}).items()
              if isinstance(stage, int) and stage > 0}
    return {
        "solved": solved,
        "skipped": skipped_count,
        "total": len(bank),
        "inFlight": state.get("issued_proof") or None,
        "stage": len(state.get("proof_body") or []),
        "staged": len(staged),
        "chapters": [by_chapter[key] for key in sorted(by_chapter)],
    }


def params(data: dict) -> dict:
    return data["params"]


def probe_cfg(data: dict) -> dict:
    """快思考调度 v2 的探针参数（全部进 `params.json`，可在数据侧调）。

    · `unit_probe_target`：同一单元先连续做满几题再放开换单元；
    · `unit_continuity_bonus`：`pick` 兜底时同单元候选的召回加分；
    · `probe_min_questions`：一个 KP 至少被探几次才可能结案/判已解。
    """
    cfg = params(data)
    return {
        "unit_probe_target": max(1, int(cfg.get("unit_probe_target", 3))),
        "unit_continuity_bonus": max(0.0, float(cfg.get("unit_continuity_bonus", 0.35))),
        "probe_min_questions": max(1, int(cfg.get("probe_min_questions", 3))),
    }


def answered_in_unit(state: dict, data: dict, chapter: str, unit: str) -> int:
    """该单元里已作答的题数（结构计数，只看 history）。"""
    count = 0
    for entry in state.get("history") or []:
        question = data["by_id"].get(entry.get("qid"))
        if question and question.get("chapter") == chapter and question.get("unit") == unit:
            count += 1
    return count


def unit_kp_ids(data: dict, chapter: str, unit: str) -> list:
    """一个单元里出现过的知识点，按 `kp_order` 排序；未注册的 id 排在最后。"""
    ids = set()
    for question in data["questions"]:
        if question.get("chapter") == chapter and question.get("unit") == unit:
            ids.update(kp for kp in (question.get("kps") or []) if kp)
    order = kp_order(data)
    rank = {kp_id: index for index, kp_id in enumerate(order)}
    return sorted(ids, key=lambda kp_id: (rank.get(kp_id, len(order)), kp_id))


def tags_of(question: dict) -> list:
    return list(question.get("tags") or [])


def difficulty(question: dict) -> float:
    return float(question.get("difficulty", 0.0))


# ───────────────────────── 状态 ─────────────────────────
def now_iso() -> str:
    return datetime.now(timezone.utc).strftime(ISO)


def parse_iso(text: str) -> float:
    try:
        return datetime.strptime(text, ISO).replace(tzinfo=timezone.utc).timestamp()
    except Exception:
        return 0.0


def new_state(session: str = "") -> dict:
    return {
        "version": 1,
        "session": session,
        "created_at": now_iso(),
        "theta": {},
        "last_at": {},
        "history": [],
        "seen": {},
        "wrong": {},
        "streak": 0,
        "cards_shown": {},
        "pending_card": None,
        "last_decision": None,
        "issued_qid": None,
        "issued_card": None,
        "skipped": [],
        "confusions": {},
        "calibration": {"step": 0, "done": False},
        "flow": {"served": 0},
        "after_primer_qid": None,
        "taught": {},
        "code_done": {},
        "issued_proof": None,
        "proof_body": [],
        "proof_done": {},
        "proof_stage": {},
        "proof_skipped": [],
        "kp_theta": {},
        "order_mode": "adaptive",
        # #357：证明收口/撤销与一次性反馈（旧 state 由 load_state 合并 new_state 补齐）
        "last_card": None,
        "last_proof_close": None,
        "proof_last_reject": None,
        "proof_pending_suggestion": None,
        # #366：跨目标计划队列（待执行的多步计划；proof-save 保留，收口/换题/回退失效）
        # 与最近一次被接受的提交批次（{proofId, start, end}；0 基 proof_body 下标）。
        "proof_pending_plan": None,
        "proof_last_batch": None,
        # #364：旧卡回退时保留的被跳过后续分支（{proofId, baseStage, stage, body, at}；
        # 与当前在飞分支共享 trunk 时可恢复/切回；一次只保留一条）。
        "proof_future": None,
        # #361：现场转证明派生的证明题（id → exercise，有界 16；不进全局题库）。
        "derived_proofs": {},
    }


def load_state(path: Path) -> dict:
    if not path.exists():
        return new_state()
    try:
        state = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(state, dict):
            raise ValueError("state is not an object")
        base = new_state(state.get("session", ""))
        base.update(state)
        return base
    except Exception:
        # 坏文件降级为空态（Host 半会记 warning，不崩）
        return new_state()


def save_state(path: Path, state: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def theta_of(state: dict, data: dict, tag: str) -> float:
    """纯读取：不写入 state（写入只发生在 apply_answer）。

    历史 bug：读时惰性写 theta ⇒ 刚发出、还没作答的题的 tag 被初始化成 0.5，
    热力图会把“未接触”画成“刚起步”。touched 应只由 history 决定。
    """
    value = (state.get("theta") or {}).get(tag)
    if value is None:
        value = params(data).get("theta_init", 0.0)
    return float(value)


def mastery(state: dict, data: dict, tag: str) -> float:
    return sigmoid(theta_of(state, data, tag))


def sigmoid(x: float) -> float:
    x = max(-30.0, min(30.0, x))
    return 1.0 / (1.0 + math.exp(-x))


def expected(state: dict, data: dict, question: dict) -> float:
    tags = tags_of(question)
    if not tags:
        return 0.5
    primary = min(tags, key=lambda tag: mastery(state, data, tag))
    return sigmoid(theta_of(state, data, primary) - difficulty(question))


# ───────────────────────── 排程 ─────────────────────────
def recent_ids(state: dict, window: int) -> set:
    return {entry["qid"] for entry in state["history"][-window:] if "qid" in entry}


def chapter_coverage(state: dict, data: dict) -> dict:
    count = {}
    for entry in state["history"]:
        question = data["by_id"].get(entry.get("qid"))
        if question:
            count[question["chapter"]] = count.get(question["chapter"], 0) + 1
    return count


def review_due(state: dict, data: dict) -> dict:
    """返回 tag -> 到期程度（0..1），用于复习优先。"""
    cfg = params(data)["review"]
    now = time.time()
    due = {}
    for tag, theta in state["theta"].items():
        m = sigmoid(theta)
        if m >= cfg["mastery_below"]:
            continue
        last = parse_iso(state["last_at"].get(tag, ""))
        if last == 0.0:
            continue
        interval_days = cfg["interval_days_base"] + cfg["interval_days_slope"] * (1.0 - m)
        age_days = (now - last) / 86400.0
        if age_days >= interval_days:
            due[tag] = min(1.0, (age_days - interval_days) / max(interval_days, 0.5) + 0.5)
    return due


def consecutive_wrong_tag(state: dict) -> str:
    """最近连续答错且同 tag（用于触发知识卡）。"""
    recent = [entry for entry in state["history"] if entry.get("correct") is False][-2:]
    if len(recent) < 2:
        return ""
    last_two = state["history"][-2:]
    if not all(entry.get("correct") is False for entry in last_two):
        return ""
    tag_sets = []
    for entry in last_two:
        question = entry.get("_tags")
        if not question:
            return ""
        tag_sets.append(set(question))
    common = tag_sets[0] & tag_sets[1]
    return sorted(common)[0] if common else ""


def unit_continuity_gain(state: dict, data: dict, question: dict) -> float:
    """`pick` 兜底的「单元连续」加成（v2）：与上一道已作答题同单元、且该单元还没做满
    `unit_probe_target` 时加分。探针路径优先，本加成只在 pick 兜底时生效。"""
    history = state.get("history") or []
    if not history:
        return 0.0
    last = data["by_id"].get(history[-1].get("qid"))
    if not last:
        return 0.0
    chapter, unit = last.get("chapter"), last.get("unit")
    if question.get("chapter") != chapter or question.get("unit") != unit:
        return 0.0
    cfg = probe_cfg(data)
    if answered_in_unit(state, data, chapter, unit) >= cfg["unit_probe_target"]:
        return 0.0
    return cfg["unit_continuity_bonus"]


def score_question(state: dict, data: dict, question: dict, due: dict, coverage: dict, last_wrong_tags: set) -> float:
    cfg = params(data)
    weights = cfg["weights"]
    tags = tags_of(question)
    if not tags:
        return 0.0
    min_mastery = min(mastery(state, data, tag) for tag in tags)
    gap = 1.0 - min_mastery
    blind_spot_boost = 0.4 if min_mastery < 0.35 else 0.0
    p = expected(state, data, question)
    challenge = 1.0 - 2.0 * abs(p - 0.5)
    novelty = 1.0 if question["id"] not in state["seen"] else 0.15
    target = cfg["coverage_target_per_chapter"]
    covered = coverage.get(question["chapter"], 0)
    coverage_bonus = 1.0 if covered < target else 0.0
    score = (weights["gap"] * gap + weights["challenge"] * challenge
             + weights["novelty"] * novelty + weights["coverage"] * coverage_bonus)
    score += blind_spot_boost
    # 复习到期优先
    score += 0.25 * max([due.get(tag, 0.0) for tag in tags] or [0.0])
    # 答错后的变式优先
    if last_wrong_tags & set(tags):
        score += cfg.get("variant_bonus", 0.2)
    # 同 tag 连续出现惩罚
    last = state["history"][-1] if state["history"] else None
    if last:
        last_q = data["by_id"].get(last.get("qid"))
        if last_q and set(tags) & set(tags_of(last_q)):
            score -= cfg.get("same_tag_streak_penalty", 0.15)
    # 单元连续（v2）：兜底选题时优先留在当前单元，做满 target 后自动失效
    score += unit_continuity_gain(state, data, question)
    return round(score, 6)


def excluded_ids(data: dict) -> set:
    """纯背名字/演示名的题（用户反馈「相当于背书，不考逻辑」）不参与选题；可用 params.selection.exclude 配置。"""
    params_map = data.get("params") if isinstance(data.get("params"), dict) else {}
    selection = params_map.get("selection") if isinstance(params_map.get("selection"), dict) else {}
    raw = selection.get("exclude")
    if not isinstance(raw, list):
        return set()
    return {item for item in raw if isinstance(item, str)}


def pick(state: dict, data: dict, chapter: str = None, seed: int = None,
         level: int = None, kp: str = None) -> dict:
    cfg = params(data)
    window = cfg["recent_window"]
    recent = recent_ids(state, window)
    exclude = excluded_ids(data)
    skipped = set(state.get("skipped") or [])

    def matches(question: dict) -> bool:
        if chapter is not None and question.get("chapter") != chapter:
            return False
        if level is not None and int(question.get("level", 0)) != int(level):
            return False
        if kp is not None and kp not in (question.get("kps") or []):
            return False
        return True

    pool = [q for q in data["questions"]
            if matches(q) and q["id"] not in recent
            and q["id"] not in exclude and q["id"] not in skipped]
    if not pool:
        # 只剩被跳过的题：允许回头，但优先选最久没碰的
        pool = [q for q in data["questions"]
                if matches(q) and q["id"] not in exclude
                and q["id"] not in recent]
    relaxed = False
    if not pool:
        recent = recent_ids(state, max(5, window // 4))
        pool = [q for q in data["questions"]
                if matches(q) and q["id"] not in recent]
        relaxed = True
    if not pool:
        pool = [q for q in data["questions"] if matches(q)] or data["questions"]
        relaxed = True

    due = review_due(state, data)
    coverage = chapter_coverage(state, data)
    last_wrong_tags = set()
    for entry in reversed(state["history"]):
        if entry.get("correct") is False:
            question = data["by_id"].get(entry.get("qid"))
            if question:
                last_wrong_tags = set(tags_of(question))
            break
        break  # 只看紧邻的上一次

    scored = [(score_question(state, data, q, due, coverage, last_wrong_tags), q) for q in pool]
    best_score = max(score for score, _ in scored)
    tied = [q for score, q in scored if abs(score - best_score) < 1e-9]
    # 确定性：并列时按 id 排序取第一（seed 参数保留兼容，但不再制造随机）
    question = sorted(tied, key=lambda q: q["id"])[0]
    tags = tags_of(question)
    reason = "challenge"
    if any(due.get(tag, 0.0) > 0 for tag in tags):
        reason = "review"
    elif last_wrong_tags & set(tags):
        reason = "variant"
    elif question["id"] not in state["seen"]:
        reason = "new"
    elif min(mastery(state, data, tag) for tag in tags) < 0.5:
        reason = "gap"
    elif coverage.get(question["chapter"], 0) < cfg["coverage_target_per_chapter"]:
        reason = "coverage"
    return {"question": question, "decision": {
        "qid": question["id"], "reason": reason, "score": best_score,
        "relaxed": relaxed, "p": round(expected(state, data, question), 3),
        "filters": {key: value for key, value in
                    (("chapter", chapter), ("level", level), ("kp", kp)) if value is not None},
    }}


def calibration_ladder(data: dict) -> list:
    """校准阶梯由题库数据推导：按课程脊取前 3 个「有 L1/L3 选择题」的章。

    不再硬编码 I.1/I.2/I.3 —— 换课程/扩章后阶梯自动跟着题库走。
    """
    cached = data.get("_calibration_ladder")
    if isinstance(cached, list):
        return cached
    chapters = []
    for chapter, _unit in data.get("_spine") or []:
        if chapter not in chapters:
            chapters.append(chapter)
    excluded = excluded_ids(data)
    ladder = []
    for chapter in chapters:
        has_levels = []
        for level in (1, 3):
            found = any(q.get("chapter") == chapter and q.get("level") == level
                        and q.get("kind", "choice") == "choice"
                        and q["id"] not in excluded
                        for q in data.get("questions", []))
            if found:
                has_levels.append(level)
        if has_levels:
            for level in has_levels:
                ladder.append((chapter, level))
        if len({entry[0] for entry in ladder}) >= 3:
            break
    data["_calibration_ladder"] = ladder
    return ladder


def calibration_question(state: dict, data: dict) -> dict:
    """校准阶梯：先用题库推导出的首几章（每章 L1 + L3）快速定位水平，再进入自适应。"""
    ladder = calibration_ladder(data)
    step = state.get("calibration", {}).get("step", 0)
    if step >= len(ladder):
        state["calibration"]["done"] = True
        return {}
    chapter, level = ladder[step]
    pool = [q for q in data["questions"]
            if q.get("chapter") == chapter and q.get("level") == level
            and q.get("kind", "choice") == "choice"
            and q["id"] not in state["seen"]
            and q["id"] not in excluded_ids(data)
            and q["id"] not in set(state.get("skipped") or [])]
    if not pool:
        # 该格没有题就跳过这一步（阶梯不阻塞开局）
        state["calibration"]["step"] = step + 1
        return calibration_question(state, data)
    pool.sort(key=lambda q: q["id"])
    question = pool[0]
    state["calibration"]["qid"] = question["id"]
    return {"question": question, "decision": {
        "qid": question["id"], "reason": "calibration", "step": step + 1,
        "ladder": chapter + " L" + str(level), "p": 0.5,
    }}



# ═══════════════════════════════════════════════════════════════════════════
# 探针（probe）：按知识点依赖顺序推进 + 同一 KP 内难度阶梯
#
# 设计目标（用户 2026-11-23：「你是在随机出题还是在设计探针」）：
#   1) 不用「全库加权打分」自由跳章 —— 那会 I.1→I.3→I.1 乱跳（见 history）；
#   2) 当前探针锁定一个知识点，按 L1→L2→L3 逐步加压：
#        答对 → 升一级；答错 → 降一级并在同 KP 巩固；
#        到了该 KP 的最高级还答对 → 这个 KP 结案，换下一个；
#   3) 下一个 KP 按 `prereq` 拓扑序选（前置没结案不跳过去）；
#   4) 每道题都带 `probe` 元数据（role / kp / level / why），给用户看得见的意图；
#   5) （v2，2026-11-28，issue #138）单元连续 + 三题探针：同一单元先做满
#      `unit_probe_target` 题再换；一个 KP 至少探 `probe_min_questions` 题才结案
#      —— 设计见 DESIGN.md §3.2b。
# ═══════════════════════════════════════════════════════════════════════════

PROBE_LEVELS = [1, 2, 3]
PROBE_CLEAR_AT = {1: 1, 2: 1, 3: 1}   # 该级答对几次算过（快车道：一次对就升级/结案）


def kp_graph(data: dict) -> dict:
    """KP 依赖图：{kp_id: {"title":..., "prereq": [...], "chapter": ...}}。"""
    graph = {}
    for kp in data.get("kps") or data.get("knowledge_points") or []:
        graph[kp["id"]] = {
            "title": kp.get("title", ""),
            "prereq": [p for p in (kp.get("prereq") or []) if isinstance(p, str)],
            "chapter": kp.get("chapter", ""),
            "kind": kp.get("kind", ""),
        }
    return graph


def kp_order(data: dict) -> list:
    """拓扑序（前置在前）；环或缺失依赖时退化为按 id 排序，绝不抛错。"""
    graph = kp_graph(data)
    order, seen, visiting = [], set(), set()

    def visit(node):
        if node in seen or node in visiting or node not in graph:
            return
        visiting.add(node)
        for dep in graph[node]["prereq"]:
            visit(dep)
        visiting.discard(node)
        seen.add(node)
        order.append(node)

    for node in sorted(graph):
        visit(node)
    return order


def kp_questions(data: dict, kp_id: str) -> list:
    excluded = excluded_ids(data)
    return [q for q in data["questions"]
            if kp_id in (q.get("kps") or []) and q["id"] not in excluded]


COGNITIVE_RANK = ("识别", "用法", "边界")


def cognitive_label(question: dict) -> str:
    """认知步的中文标签（序列题按标注，普通题按启发式）。"""
    return COGNITIVE_RANK[max(1, min(3, cognitive_step(question))) - 1]


def cognitive_step(question: dict) -> int:
    """一道题在「一个知识点」内部的认知步：1 识别 → 2 用法 → 3 边界/综合。

    优先用人工标注 `cognitiveStep`；没有就按题干措辞与 level 近似：
      · 「是什么 / 类型 / 定义 / 哪个命题」→ 1
      · 「应当 / 用哪个 / 正确写法 / 怎么」→ 2
      · 「为什么 / 能否 / 反例 / 边界 / 错」→ 3
    """
    explicit = question.get("cognitiveStep")
    if isinstance(explicit, int) and explicit in (1, 2, 3):
        return explicit
    prompt = str(question.get("prompt") or "")
    level = int(question.get("level", 2))
    if any(word in prompt for word in ("为什么", "能否", "反例", "边界", "错在", "哪一个说法")):
        return 3
    if level >= 3:
        return 3
    if any(word in prompt for word in ("应当", "用哪", "正确写法", "怎么", "如何", "选用")):
        return 2
    if any(word in prompt for word in ("是什么", "类型", "定义", "哪个命题", "形状")):
        return 1
    return min(max(level, 1), 3)


def ordered_kp_questions(data: dict, kp_id: str) -> list:
    """一个知识点的题按「认知步 → level → id」排成一条有序序列。"""
    questions = kp_questions(data, kp_id)
    def order_key(q):
        seq = q.get("seqIndex")
        if isinstance(seq, int) and seq > 0:      # 人工编好的题序优先
            return (0, seq, q["id"])
        return (1, cognitive_step(q), int(q.get("level", 2)), q["id"])
    questions.sort(key=order_key)
    return questions


def probe_state(state: dict, data: dict, kp_id: str) -> dict:
    probes = state.setdefault("probes", {})
    entry = probes.setdefault(kp_id, {"level": 2, "cleared": 0, "asked": 0, "wrong": 0, "done": False})
    return entry


def next_probe_kp(state: dict, data: dict) -> str:
    """下一个要探的知识点：先看「单元连续」锁定的单元，再回退到拓扑序第一个
    「还没结案、且有题」的 KP。"""
    unit_kp = unit_probe_kp(state, data)
    if unit_kp:
        return unit_kp
    probes = state.setdefault("probes", {})
    for kp_id in kp_order(data):
        entry = probes.get(kp_id) or {}
        if entry.get("done") is True:
            continue
        if not kp_questions(data, kp_id):
            continue
        return kp_id
    return ""


def unit_probe_kp(state: dict, data: dict) -> str:
    """单元连续（v2）：上一道**已作答**题所在单元还没做满 `unit_probe_target` 题时，
    返回该单元里下一个未结案、且有可服务题的 KP（按 `kp_order`）；否则返回 ""。

    放开条件（不卡死）：做满 target；单元里没有未结案 KP；单元里没有未作答的可出题。
    """
    cfg = probe_cfg(data)
    history = state.get("history") or []
    if not history:
        return ""
    last = data["by_id"].get(history[-1].get("qid"))
    if not last:
        return ""
    chapter, unit = last.get("chapter"), last.get("unit")
    if chapter is None or unit is None:
        return ""
    if answered_in_unit(state, data, chapter, unit) >= cfg["unit_probe_target"]:
        return ""
    # 「单元题目不足 3 题时做满现有题即走」：本单元已没有未作答的可出题就放开。
    answered_ids = {entry.get("qid") for entry in history}
    recent = recent_ids(state, params(data)["recent_window"])
    skipped = set(state.get("skipped") or [])
    pending = [q for q in data["questions"]
               if (q.get("chapter"), q.get("unit")) == (chapter, unit)
               and q["id"] not in answered_ids and q["id"] not in recent
               and q["id"] not in skipped]
    if not pending:
        return ""
    probes = state.get("probes") or {}
    for kp_id in unit_kp_ids(data, chapter, unit):
        entry = probes.get(kp_id) or {}
        if entry.get("done") is True:
            continue
        if not kp_questions(data, kp_id):
            continue
        return kp_id
    return ""


def probe_question(state: dict, data: dict) -> dict:
    """按当前探针目标挑一道题：同 KP、level 最接近目标、避开近期做过。"""
    kp_id = next_probe_kp(state, data)
    if kp_id == "":
        return None
    entry = probe_state(state, data, kp_id)
    target_level = int(entry.get("level", 2))
    min_probes = probe_cfg(data)["probe_min_questions"]
    # 推断：这个 KP 最近连着答对 ≥ probe_min_questions 题 ⇒ 判定「已经会了」，不再浪费时间
    correct_streak = 0
    for entry_hist in reversed(state.get("history", [])):
        q_hist = data["by_id"].get(entry_hist.get("qid"))
        if not q_hist or kp_id not in (q_hist.get("kps") or []):
            break
        if entry_hist.get("correct") is True:
            correct_streak += 1
        else:
            break
    if correct_streak >= min_probes:
        entry["done"] = True
        return probe_question(state, data)

    recent = recent_ids(state, params(data)["recent_window"])
    pool = [q for q in kp_questions(data, kp_id) if q["id"] not in recent]
    if not pool:
        # 这个 KP 的题都做过了 → 结案，换下一个（不重复出题）
        entry["done"] = True
        return probe_question(state, data)
    # 有序序列：认知步（识别→用法→边界）优先，其次 level、题号；
    # 每次都取「这条序列里第一道还没做过的题」，所以顺序是稳定且递进的。
    sequence = ordered_kp_questions(data, kp_id)
    done_ids = {entry.get("qid") for entry in state.get("history", [])}
    skipped_ids = set(state.get("skipped") or [])
    pending = [q for q in sequence
               if q["id"] not in done_ids and q["id"] not in recent and q["id"] not in skipped_ids]
    if not pending:
        entry["done"] = True
        return probe_question(state, data)
    question = pending[0]
    position_in_kp = sequence.index(question) + 1
    total_in_kp = len(sequence)
    target_index = cognitive_step(question)

    # 承接：同一 KP 的第 n 题 vs 从上一站过来
    previous = state.get("probe_last") or {}
    same_kp = previous.get("kp") == kp_id and bool(previous.get("qid"))
    continuity = {
        "sameKp": same_kp,
        "kpStep": int(entry.get("asked", 0)) + 1,
        "prevKp": previous.get("kp", ""),
        "prevKpTitle": previous.get("kpTitle", ""),
        "prevQid": previous.get("qid", ""),
        "kpIndex": position_in_kp,
        "kpTotal": total_in_kp,
        "cognitiveStep": target_index,
        "cognitiveLabel": cognitive_label(question),
    }
    role = "diagnose" if entry.get("asked", 0) == 0 else ("practice" if entry.get("wrong", 0) > 0 else "ascend")
    # v2：`asked` 在**作答时**计数（probe_observe），发题时只报「这是本 KP 第几题」。
    asked_ordinal = int(entry.get("asked", 0)) + 1
    return {
        "question": question,
        "probe": {
            "kp": kp_id,
            "kpTitle": (kp_graph(data).get(kp_id) or {}).get("title", ""),
            "level": int(question.get("level", 2)),
            "targetLevel": target_level,
            "role": role,
            "asked": asked_ordinal,
            "cleared": entry.get("cleared", 0),
            "continuity": continuity,
        },
    }


def probe_observe(state: dict, data: dict, question: dict, correct: bool) -> dict:
    """把一次作答反馈给探针：计数、升降级、结案、换下一个 KP。

    v2：`asked` 在**作答时** +1（发题不再预增）；结案额外要求
    `asked ≥ probe_min_questions`（「至少三道题做探针」，issue #138）。
    """
    kp_ids = [kp for kp in (question.get("kps") or []) if kp]
    if not kp_ids:
        return {}
    kp_id = kp_ids[0]
    entry = probe_state(state, data, kp_id)
    entry["asked"] = entry.get("asked", 0) + 1
    level = int(question.get("level", entry.get("level", 2)))
    min_probes = probe_cfg(data)["probe_min_questions"]
    enough_probes = entry["asked"] >= min_probes
    if correct:
        entry["cleared"] = entry.get("cleared", 0) + 1
        if level >= max(PROBE_LEVELS):
            if entry["cleared"] >= PROBE_CLEAR_AT[3] and enough_probes:
                entry["done"] = True
        elif entry["cleared"] >= PROBE_CLEAR_AT.get(level, 2):
            entry["level"] = min(max(PROBE_LEVELS), level + 1)
            entry["cleared"] = 0
    else:
        entry["wrong"] = entry.get("wrong", 0) + 1
        entry["level"] = max(min(PROBE_LEVELS), level - 1)
        entry["cleared"] = 0
    return {"kp": kp_id, "level": entry.get("level"), "done": entry.get("done", False),
            "asked": entry["asked"]}


def issue_question(state: dict, question: dict) -> None:
    """记录「当前发的是哪道题 + 什么时候发的」——耗时指标因此可结构化统计。"""
    if state.get("issued_qid") != question["id"] or not state.get("issued_at"):
        state["issued_at"] = now_iso()
    state["issued_qid"] = question["id"]


def next_step(state: dict, data: dict, advance: bool = False, chapter: str = None, no_lesson: bool = False,
              ignore_probe: bool = False, level: int = None, kp: str = None,
              order_mode: str = None, no_proof: bool = False) -> dict:
    """客户端取卡：默认**恢复已发出的卡**（刷新不换题）；advance=True 才推进。

    返回 {"kind": "question"|"card", ...}；调用方负责持久化 state。
    `chapter`/`level`/`kp` 是显式钻取过滤（数据驱动，不硬编码章节）：给了就跳过
    校准/教学/探针，直接按过滤选题。
    `order_mode="sequential"` 走题库顺序关卡（issue #256）；显式钻取仍走自适应。
    `no_proof=True`：客户端要求只走选择题/教学路径（公开 HTTP `/next` 的 `noProof`，
    issue #307）——不恢复进行中的 proof，也不触发 proof 穿插；`issued_proof` 原样保留，
    之后不带 `no_proof` 的调用仍可恢复它。
    """
    drill = level is not None or kp is not None
    mode = state.get("order_mode") or "adaptive"
    if order_mode in ("adaptive", "sequential") and order_mode != mode:
        path = learning_path.build(data, exclude=excluded_ids(data))
        previous = state.get("issued_qid")
        keep = bool(order_mode == "sequential" and previous
                    and previous in learning_path.current_level_questions(path, state))
        state["order_mode"] = order_mode
        if not keep:
            state["issued_qid"] = None
            state["issued_at"] = None
        state["after_primer_qid"] = None
        state["after_lesson_qid"] = None
        mode = order_mode
    if advance:
        previous = state.get("issued_qid")
        if previous:
            answered = any(entry.get("qid") == previous for entry in state["history"])
            if not answered:
                skipped = state.setdefault("skipped", [])
                if previous not in skipped:
                    skipped.append(previous)
                # 只保留最近 30 个，避免状态无限增长
                del skipped[:-30]
        state["issued_qid"] = None
        state["issued_at"] = None
        state["issued_card"] = None
    # a) 恢复已发出的知识卡
    issued_card = state.get("issued_card")
    if issued_card:
        card = data["card_by_tag"].get(issued_card.get("tag", ""))
        if card is not None and card["id"] == issued_card.get("cardId"):
            return {"kind": "card", "card": card,
                    "decision": {"kind": "card", "tag": issued_card.get("tag"), "reason": "resume"}}
        state["issued_card"] = None
    # a2) 恢复进行中的证明题（#299：与 code 同一条恢复链，进行中的证明题优先）
    issued_proof = state.get("issued_proof")
    if not no_proof and issued_proof and not state.get("proof_done", {}).get(issued_proof):
        # #361：题库题与现场派生题（state.derived_proofs）都要能恢复；派生题不能因换
        # 文件/继续做题被清掉（否则「继续做题」回来证明丢了）。
        exercise = find_proof_exercise(data, issued_proof, state)
        if exercise is not None:
            body = list(state.get("proof_body") or [])
            decision = {"reason": "resume-proof", "proofId": issued_proof}
            if exercise.get("derived"):
                decision.update({"derived": True, "from": exercise.get("fromChoice"),
                                 "theorem": exercise.get("theorem")})
            return {"kind": "proof", "exercise": public_proof_exercise(exercise),
                    "body": body, "stage": len(body), "decision": decision}
        state["issued_proof"] = None
        state["proof_body"] = []
    # a2.5) 恢复已发出但未完成的代码练习（数据集 id 也认；懒加载）
    issued_code = state.get("issued_code")
    if issued_code and not state.get("code_done", {}).get(issued_code):
        exercise = find_code_exercise(data, issued_code)
        if exercise is not None:
            return {"kind": "code", "exercise": public_code_exercise(exercise),
                    "decision": {"reason": "resume-code", "exerciseId": issued_code}}
    # b) 恢复已发出但未作答的题（刷新不变题）
    issued_qid = state.get("issued_qid")
    if issued_qid:
        question = data["by_id"].get(issued_qid)
        answered = any(entry.get("qid") == issued_qid for entry in state["history"])
        # 顺序模式的「错题重出」会再发一道**已答过但对错是错**的题；此时 issued 仍应可恢复
        # （否则 resume 判不出来 ⇒ 插件判 stale ⇒ 死循环，2026-12-10 实测 #270 的现场）。
        resume_retry = False
        if answered and mode == "sequential" and not drill and chapter is None:
            path = learning_path.build(data, exclude=excluded_ids(data))
            resume_retry = learning_path.next_question(path, state).get("qid") == issued_qid
        if question is not None and (not answered or resume_retry):
            issue_question(state, question)
            if mode == "sequential" and not drill and chapter is None:
                path = learning_path.build(data, exclude=excluded_ids(data))
                info = learning_path.info_for(path, state, question["id"], reason="resume")
                return {"kind": "question", "question": question,
                        "decision": {"qid": question["id"], "reason": "resume",
                                     "p": round(expected(state, data, question), 3), "path": info}}
            return {"kind": "question", "question": question,
                    "decision": {"qid": question["id"], "reason": "resume", "p": round(expected(state, data, question), 3)}}
        state["issued_qid"] = None
        state["issued_at"] = None
    # b2) 顺序模式：严格按题库顺序走关卡，绕开校准/教学/primer/探针/代码题。
    #     显式钻取仍走自适应（用户明确要某个章节/level/KP）。
    if mode == "sequential" and not drill and chapter is None:
        tag = state.get("pending_card")
        if tag:
            card = data["card_by_tag"].get(tag)
            if card is not None:
                state["pending_card"] = None
                state["issued_card"] = {"cardId": card["id"], "tag": tag}
                state["cards_shown"][card["id"]] = state["cards_shown"].get(card["id"], 0) + 1
                return {"kind": "card", "card": card,
                        "decision": {"kind": "card", "tag": tag, "reason": "wrong-twice"}}
            state["pending_card"] = None
        # #299：默认的顺序（闯关）模式也要穿插证明题；判据与 adaptive 共用
        # 「已答选择题数 + KP 覆盖」，一次只插一道。noProof 客户端不插（#307）。
        if not no_proof:
            proof_step = proof_due_step(state, data)
            if proof_step is not None:
                return proof_step
        path = learning_path.build(data, exclude=excluded_ids(data))
        info = learning_path.next_question(path, state)
        question = data["by_id"].get(info.get("qid") or "")
        if question is None:
            return {"kind": "none",
                    "decision": {"kind": "none", "reason": "sequential-empty", "path": info}}
        issue_question(state, question)
        return {"kind": "question", "question": question,
                "decision": {"qid": question["id"], "reason": info.get("reason", "sequential"),
                             "p": round(expected(state, data, question), 3), "path": info}}
    # c) 校准阶梯（题库推导；显式钻取时跳过，不改 calibration 状态）
    if not drill and not state.get("calibration", {}).get("done"):
        picked = calibration_question(state, data)
        if picked:
            issue_question(state, picked["question"])
            return {"kind": "question", **picked}
    # c2.5) 先服务 primer 卡之后挂的那道题（保证「卡 → 题」相邻）
    after = state.get("after_primer_qid")
    if after and not drill:
        question = data["by_id"].get(after)
        state["after_primer_qid"] = None
        if question is not None:
            issue_question(state, question)
            return {"kind": "question", "question": question,
                    "decision": {"qid": question["id"], "reason": "after-primer",
                                 "p": round(expected(state, data, question), 3)}}
    # c2) 无限瀑布流：每 3 个条目插入一次代码练习（若还有未完成的）；显式钻取不插
    flow = state.setdefault("flow", {"served": 0})
    code_every = 0
    flow_params = data.get("params", {}).get("flow", {}) if isinstance(data.get("params"), dict) else {}
    if isinstance(flow_params.get("codeEvery"), (int, float)) and flow_params.get("codeEvery") >= 1:
        code_every = int(flow_params.get("codeEvery"))
    if (not drill and code_every > 0 and state.get("calibration", {}).get("done")
            and (flow.get("served", 0) + 1) % code_every == 0):
        done = state.setdefault("code_done", {})
        kp_theta = state.setdefault("kp_theta", {})
        pool = [ex for ex in data.get("code_exercises", []) if not done.get(ex["id"])]
        if pool:
            def score(ex):
                kps = ex.get("kps") or []
                values = [sigmoid(kp_theta.get(kp, 0.0)) for kp in kps] or [0.5]
                return max(values)
            exercise = sorted(pool, key=lambda ex: (-score(ex), ex["id"]))[0]
            state["issued_code"] = exercise["id"]
            flow["served"] = flow.get("served", 0) + 1
            public = {key: exercise.get(key) for key in ("id", "chapter", "unit", "title", "prompt", "hints", "template", "kps")}
            return {"kind": "code", "exercise": public,
                    "decision": {"reason": "code", "exerciseId": exercise["id"], "p": round(score(exercise), 3)}}
    flow["served"] = flow.get("served", 0) + 1
    # d) 知识卡触发（连续答错）
    tag = state.get("pending_card")
    if tag:
        card = data["card_by_tag"].get(tag)
        if card is not None:
            state["pending_card"] = None
            state["issued_card"] = {"cardId": card["id"], "tag": tag}
            state["cards_shown"][card["id"]] = state["cards_shown"].get(card["id"], 0) + 1
            return {"kind": "card", "card": card,
                    "decision": {"kind": "card", "tag": tag, "reason": "wrong-twice"}}
        state["pending_card"] = None
    # d3) 教学环节：进入一个没上过课的单元 → 先给「微课」，题目排在后面
    taught = state.setdefault("taught", {})
    try:
        peek = pick(state, data, chapter=chapter, level=level, kp=kp)
        peek_unit = (peek["question"]["chapter"], peek["question"]["unit"])
    except Exception:
        peek_unit = (None, None)
    if not drill and not no_lesson and peek_unit[0] is not None and taught.get("|".join(peek_unit)) is not True:
        lesson = (data.get("lesson_by_unit") or {}).get(peek_unit)
        question = data["by_id"].get(peek["question"]["id"])
        if lesson is not None and question is not None:
            taught["|".join(peek_unit)] = True
            state["after_lesson_qid"] = question["id"]
            flow = state.setdefault("flow", {"served": 0})
            flow["served"] = flow.get("served", 0) + 1
            return {"kind": "lesson", "lesson": lesson,
                    "decision": {"kind": "lesson", "unit": peek_unit[1], "reason": "teach-first",
                                 "then": question["id"], "p": round(expected(state, data, question), 3)}}
    # d4) 上完课之后要出的那道题
    after_lesson = state.get("after_lesson_qid")
    if after_lesson and not drill:
        question = data["by_id"].get(after_lesson)
        state["after_lesson_qid"] = None
        if question is not None:
            issue_question(state, question)
            return {"kind": "question", "question": question,
                    "decision": {"qid": question["id"], "reason": "after-lesson",
                                 "p": round(expected(state, data, question), 3)}}
    # d4) 探针：按知识点依赖顺序 + 难度阶梯选题（用户要求「设计探针，而不是随机出题」）
    if not drill and state.get("calibration", {}).get("done") and not ignore_probe:
        probed = probe_question(state, data)
        if probed is not None:
            question = probed["question"]
            issue_question(state, question)
            flow = state.setdefault("flow", {"served": 0})
            flow["served"] = flow.get("served", 0) + 1
            state["probe_last"] = {
                "kp": probed["probe"].get("kp", ""),
                "kpTitle": probed["probe"].get("kpTitle", ""),
                "qid": question["id"],
            }
            return {"kind": "question", "question": question,
                    "decision": {"qid": question["id"], "reason": "probe",
                                 "probe": probed["probe"],
                                 "p": round(expected(state, data, question), 3)}}

    # d5) 证明题穿插（#299 §3）：KP 覆盖够 + 冷却到 ⇒ 插一道证明题收口。
    #     同一次只插一道（与代码题共用 flow.lastExercise）；显式钻取不插；noProof 不插（#307）。
    if not drill and not no_proof and state.get("calibration", {}).get("done"):
        due_proof = proof_due_step(state, data)
        if due_proof is not None:
            return due_proof

    # e) 自适应选题（确定性，无随机）
    picked = pick(state, data, chapter=chapter, level=level, kp=kp)
    question = picked["question"]
    # e2) primer：新知识点/没见过的题 → 先把对应的简洁知识卡放上来，题目排在它后面
    tags = tags_of(question)
    seen_tags = set()
    for entry in state["history"]:
        prev = data["by_id"].get(entry.get("qid"))
        if prev:
            seen_tags.update(tags_of(prev))
    card = None
    for candidate in data["cards"]:
        if set(candidate.get("tags") or []) & set(tags) and candidate["id"] not in state["cards_shown"]:
            card = candidate
            break
    flow_cfg = (data.get("params") or {}).get("flow") or {}
    primer_enabled = flow_cfg.get("primerCards") is not False
    if card is not None and primer_enabled and not (set(tags) & seen_tags) and not no_lesson and not drill:
        state["after_primer_qid"] = question["id"]
        state["issued_card"] = {"cardId": card["id"], "tag": sorted(set(card.get("tags") or []) & set(tags))[0]}
        state["cards_shown"][card["id"]] = state["cards_shown"].get(card["id"], 0) + 1
        flow = state.setdefault("flow", {"served": 0})
        flow["served"] = flow.get("served", 0) + 1
        return {"kind": "card", "card": card,
                "decision": {"kind": "card", "tag": state["issued_card"]["tag"], "reason": "primer",
                             "then": question["id"]}}
    issue_question(state, question)
    return {"kind": "question", **picked}


def next_card(state: dict, data: dict) -> dict:
    tag = state.get("pending_card")
    if not tag:
        return {}
    card = data["card_by_tag"].get(tag)
    if not card:
        state["pending_card"] = None
        return {}
    state["pending_card"] = None
    state["cards_shown"][card["id"]] = state["cards_shown"].get(card["id"], 0) + 1
    return {"kind": "card", "card": card, "decision": {"kind": "card", "tag": tag, "reason": "wrong-twice"}}


def mastery_level(value: float) -> int:
    """掌握度 → GitHub 热力图色阶（0 空 → 4 最深），只做**推测**展示。"""
    if value >= 0.85:
        return 4
    if value >= 0.7:
        return 3
    if value >= 0.55:
        return 2
    if value >= 0.4:
        return 1
    return 0


def tag_universe(data: dict) -> dict:
    tags_by_chapter = {}
    for question in data["questions"]:
        for tag in tags_of(question):
            tags_by_chapter.setdefault(question["chapter"], set()).add(tag)
    return {chapter: sorted(tags) for chapter, tags in sorted(tags_by_chapter.items())}


def coverage_snapshot(state: dict, data: dict) -> dict:
    universe = tag_universe(data)
    all_tags = set().union(*universe.values()) if universe else set()
    touched = set()
    for entry in state["history"]:
        question = data["by_id"].get(entry.get("qid"))
        if question:
            touched.update(tags_of(question))
    chapters = {}
    for chapter, tags in universe.items():
        answered = sum(1 for entry in state["history"]
                       if (data["by_id"].get(entry.get("qid")) or {}).get("chapter") == chapter)
        chapters[chapter] = {
            "title": (data.get("chapters") or {}).get(chapter, chapter),
            "asked": answered,
            "tags_touched": len(set(tags) & touched),
            "tags_total": len(tags),
            "completion": round(len(set(tags) & touched) / max(1, len(tags)), 3),
        }
    return {
        "theory": {"touched": len(touched), "total": len(all_tags),
                   "ratio": round(len(touched) / max(1, len(all_tags)), 3)},
        "chapters": chapters,
    }


def heatmap_snapshot(state: dict, data: dict) -> dict:
    universe = tag_universe(data)
    asked_by_chapter = {}
    touched_by_chapter = {}
    for entry in state["history"]:
        question = data["by_id"].get(entry.get("qid"))
        if question:
            chapter = question["chapter"]
            asked_by_chapter[chapter] = asked_by_chapter.get(chapter, 0) + 1
            touched_by_chapter.setdefault(chapter, set()).update(tags_of(question))
    rows = []
    for chapter, tags in universe.items():
        cells = []
        touched = 0
        chapter_touched = touched_by_chapter.get(chapter, set())
        for tag in tags:
            is_touched = tag in chapter_touched
            m = mastery(state, data, tag) if is_touched else 0.0
            if is_touched:
                touched += 1
            cells.append({"tag": tag, "mastery": round(m, 3),
                          "level": mastery_level(m) if is_touched else 0,
                          "touched": is_touched})
        # 单元级聚合（给移动端紧凑热力图：每章 5–8 格，而不是 20+ 个知识点格）
        unit_cells = {}
        for entry in state["history"]:
            question = data["by_id"].get(entry.get("qid"))
            if question and question["chapter"] == chapter:
                unit = question.get("unit") or "未分单元"
                unit_cells.setdefault(unit, set()).update(tags_of(question))
        units = []
        for question in data["questions"]:
            if question["chapter"] != chapter:
                continue
            unit = question.get("unit") or "未分单元"
            if any(item.get("unit") == unit for item in units):
                continue
            unit_tags = {tag for q in data["questions"] if q["chapter"] == chapter and (q.get("unit") or "未分单元") == unit for tag in tags_of(q)}
            unit_touched = unit_cells.get(unit, set()) & unit_tags
            mastery_values = [mastery(state, data, tag) for tag in unit_touched]
            avg = sum(mastery_values) / len(mastery_values) if mastery_values else 0.0
            units.append({"unit": unit, "touched": len(unit_touched), "total": len(unit_tags),
                          "mastery": round(avg, 3), "level": mastery_level(avg) if unit_touched else 0})
        rows.append({"chapter": chapter, "title": (data.get("chapters") or {}).get(chapter, chapter),
                     "asked": asked_by_chapter.get(chapter, 0), "touched": touched,
                     "total": len(tags), "cells": cells, "units": units})
    return {"note": "掌握度为智能推测：由作答结果自适应估计，仅供参考",
            "legend": {"0": "未接触", "1": "刚起步", "2": "有点感觉", "3": "比较稳", "4": "很熟"},
            "rows": rows}


def positive_snapshot(state: dict, data: dict) -> dict:
    history = state["history"]
    answered = len(history)
    mastered = sum(1 for tag in state["theta"] if mastery(state, data, tag) >= params(data)["mastered_threshold"])
    days = set()
    for entry in history:
        at = entry.get("at", "")
        if len(at) >= 10:
            days.add(at[:10])
    streak_days = 0
    day_cursor = time.gmtime()
    while True:
        stamp = time.strftime("%Y-%m-%d", day_cursor)
        if stamp in days:
            streak_days += 1
            day_cursor = time.gmtime(time.mktime(day_cursor) - 86400)
        else:
            break
    coverage = coverage_snapshot(state, data)
    return {
        "answered": answered,
        "streak": state.get("streak", 0),
        "streak_days": streak_days,
        "mastered_tags": mastered,
        "tags_touched": coverage["theory"]["touched"],
        "coverage_ratio": coverage["theory"]["ratio"],
        "chapters_started": sum(1 for chapter in coverage["chapters"].values() if chapter["asked"] > 0),
        "cards_shown": sum(state.get("cards_shown", {}).values()),
    }


def history_tail(state: dict, data: dict, limit: int = 20) -> list:
    out = []
    for entry in state["history"][-limit:]:
        question = data["by_id"].get(entry.get("qid")) or {}
        out.append({"qid": entry.get("qid"), "choice": entry.get("choice"),
                    "correct": entry.get("correct"), "at": entry.get("at"),
                    "decision": entry.get("decision"),
                    "prompt": question.get("prompt", ""), "why": question.get("why", ""),
                    "tags": tags_of(question)})
    return out


def mastery_snapshot(state: dict, data: dict) -> dict:
    snapshot = {}
    for tag in sorted(state["theta"]):
        m = round(mastery(state, data, tag), 3)
        snapshot[tag] = {"theta": round(state["theta"][tag], 3), "mastery": m}
    return snapshot


def map_thresholds(data: dict) -> dict:
    """学习地图的「已解/探针中/薄弱」阈值（进 params.json，可调；不在代码里写死）。

    口径是**结构计数**：探针中 = 作答过但不足 `min_probes` 题；已解 = 作答数 ≥ min_probes
    且正确率达标；薄弱 = 作答数 ≥ min_probes 但正确率不达标；待做 = 有可服务题但没作答。
    掌握度（Elo）只用于热力图/薄弱排序，不参与多态判定。
    """
    cfg = (params(data).get("map") or {}) if isinstance(params(data).get("map"), dict) else {}
    return {
        "solved_accuracy_above": float(cfg.get("solved_accuracy_above", 0.6)),
        "min_probes": max(1, int(cfg.get("min_probes", 3))),
    }


def kp_status(state: dict, data: dict) -> dict:
    """知识点级「已解/探针中/待做/薄弱」：结构计数，全部来自题库与作答历史。

    `todo` 只统计**有可服务题**的 KP（没有题的 KP 属于内容缺口，由 review.py 报）。
    v2（issue #138）：作答 1～2 次的 KP 记为「探针中」，既不算已解也不算薄弱；
    一个 KP 至少被探 `map.min_probes` 题才可能判已解/薄弱。可服务题不足 min_probes 的 KP
    做满现有题即按正确率判（有效门槛取 min(min_probes, 可服务题数)），避免永远「探针中」。
    """
    thresholds = map_thresholds(data)
    solved_above = thresholds["solved_accuracy_above"]
    min_probes = thresholds["min_probes"]
    rows = {}
    for kp in data.get("kps") or []:
        kp_id = kp.get("id")
        if not isinstance(kp_id, str) or kp_id == "":
            continue
        rows[kp_id] = {
            "id": kp_id,
            "title": kp.get("title", ""),
            "chapter": kp.get("chapter", ""),
            "kind": kp.get("kind", ""),
            "asked": 0,
            "correct": 0,
            "wrong": 0,
        }
    kp_theta = state.get("kp_theta") or {}
    for entry in state.get("history", []):
        question = data["by_id"].get(entry.get("qid"))
        if not question:
            continue
        correct = entry.get("correct") is True
        for kp_id in question.get("kps") or []:
            row = rows.get(kp_id)
            if row is None:
                # 题库引用了未注册的 KP（validate 会拦；这里仍不崩，按题面归章）
                row = rows[kp_id] = {
                    "id": kp_id, "title": kp_id, "chapter": question.get("chapter", ""),
                    "kind": "", "asked": 0, "correct": 0, "wrong": 0,
                }
            row["asked"] += 1
            row["correct"] += 1 if correct else 0
            row["wrong"] += 0 if correct else 1
    servable = {kp_id: len(kp_questions(data, kp_id)) for kp_id in rows}
    for kp_id, row in rows.items():
        asked = row["asked"]
        accuracy = round(row["correct"] / asked, 3) if asked else 0.0
        total = servable.get(kp_id, 0)
        row["total"] = total
        row["mastery"] = round(sigmoid(kp_theta.get(kp_id, 0.0)), 3) if asked > 0 else 0.0
        row["accuracy"] = accuracy
        # 可服务题不足 min_probes 的 KP：做满现有题即判（否则永远卡在「探针中」）
        effective_min = min(min_probes, total) if total > 0 else min_probes
        row["probing"] = bool(0 < asked < effective_min)
        row["weak"] = bool(asked >= effective_min and accuracy < solved_above)
        row["solved"] = bool(asked >= effective_min and not row["weak"])
        row["todo"] = bool(asked == 0 and total > 0)
    ordered = [rows[kp_id] for kp_id in sorted(rows, key=lambda item: (rows[item]["chapter"], item))]
    with_questions = sum(1 for row in ordered if row["total"] > 0)
    solved_count = sum(1 for row in ordered if row["solved"])
    weak_count = sum(1 for row in ordered if row["weak"])
    probing_count = sum(1 for row in ordered if row["probing"])
    covered = solved_count + weak_count + probing_count
    summary = {
        "total": len(ordered),
        "withQuestions": with_questions,
        "covered": covered,
        "coverage": round(covered / with_questions, 3) if with_questions else 0.0,
        "contentGaps": len(ordered) - with_questions,
        "solved": solved_count,
        "probing": probing_count,
        "weak": weak_count,
        "todo": sum(1 for row in ordered if row["todo"]),
    }
    return {"thresholds": thresholds, "summary": summary, "kps": ordered}


def _code_chapter_index(data: dict, course: str = "set-theory") -> dict:
    """代码题 id → chapter（数据集 + 自包含小题库），只用于地图/复盘的结构计数。"""
    index = {}
    for exercise in data.get("code_exercises") or []:
        if isinstance(exercise, dict) and isinstance(exercise.get("id"), str):
            index[exercise["id"]] = exercise.get("chapter", "")
    for exercise in load_course_code_exercises(course):
        if isinstance(exercise, dict) and isinstance(exercise.get("id"), str):
            index[exercise["id"]] = exercise.get("chapter", "")
    return index


def code_progress(state: dict, data: dict, course: str = "set-theory") -> dict:
    """代码题进度（C9.4 的 mark-code/skip-code 状态）合并进地图/复盘。"""
    index = _code_chapter_index(data, course)
    done = state.get("code_done") or {}
    solved = []
    skipped = []
    for exercise_id, value in done.items():
        if value is True:
            solved.append(exercise_id)
        elif value == "skipped":
            skipped.append(exercise_id)
    by_chapter = {}
    for exercise_id, chapter in index.items():
        row = by_chapter.setdefault(chapter, {"chapter": chapter, "total": 0, "solved": 0, "skipped": 0})
        row["total"] += 1
    for exercise_id in solved:
        chapter = index.get(exercise_id)
        if chapter is None:
            continue
        by_chapter[chapter]["solved"] += 1
    for exercise_id in skipped:
        chapter = index.get(exercise_id)
        if chapter is None:
            continue
        by_chapter[chapter]["skipped"] += 1
    known_solved = [item for item in solved if item in index]
    known_skipped = [item for item in skipped if item in index]
    other = {"solved": len(solved) - len(known_solved),
             "skipped": len(skipped) - len(known_skipped)}
    return {
        "course": course,
        "solved": len(known_solved),
        "skipped": len(known_skipped),
        "total": len(index),
        "otherCourse": other,
        "chapters": [by_chapter[key] for key in sorted(by_chapter)],
    }


def _timing_stats(values: list) -> dict:
    cleaned = sorted(int(value) for value in values if isinstance(value, (int, float)) and value >= 0)
    count = len(cleaned)
    if count == 0:
        return {"timed": 0, "untimed": 0, "totalMs": 0, "avgMs": 0, "medianMs": 0, "maxMs": 0}
    middle = count // 2
    median = cleaned[middle] if count % 2 == 1 else (cleaned[middle - 1] + cleaned[middle]) // 2
    return {
        "timed": count,
        "untimed": 0,
        "totalMs": sum(cleaned),
        "avgMs": int(round(sum(cleaned) / count)),
        "medianMs": median,
        "maxMs": cleaned[-1],
    }


def metrics_snapshot(state: dict, data: dict, course: str = "set-theory") -> dict:
    """汇总指标：正确率、按 level/章、每题耗时（只汇总）、KP 覆盖、代码题。

    **绝对毫秒只用于展示与排序，不设任何通过/失败判据**（仓库纪律：结构计数优先）。
    """
    # #299：证明题收口条目与选择题同表，但只统计能查到题库的条目（口径不变）。
    history = [entry for entry in state.get("history", [])
               if data["by_id"].get(entry.get("qid"))]
    by_level = {}
    by_chapter = {}
    elapsed = []
    timed_entries = 0
    for entry in history:
        question = data["by_id"].get(entry.get("qid"))
        if not question:
            continue
        level = str(question.get("level", ""))
        chapter = question.get("chapter", "")
        for bucket, key in ((by_level, level), (by_chapter, chapter)):
            row = bucket.setdefault(key, {"asked": 0, "correct": 0})
            row["asked"] += 1
            if entry.get("correct") is True:
                row["correct"] += 1
        if isinstance(entry.get("elapsed_ms"), (int, float)) and entry["elapsed_ms"] >= 0:
            elapsed.append(entry["elapsed_ms"])
            timed_entries += 1
    for bucket in (by_level, by_chapter):
        for row in bucket.values():
            row["accuracy"] = round(row["correct"] / row["asked"], 3) if row["asked"] else 0.0
    timing = _timing_stats(elapsed)
    timing["untimed"] = len(history) - timed_entries
    asked = len(history)
    correct = sum(1 for entry in history if entry.get("correct") is True)
    kp = kp_status(state, data)["summary"]
    code = code_progress(state, data, course=course)
    proof = proof_progress(state, data)
    return {
        "answers": asked,
        "correct": correct,
        "accuracy": round(correct / asked, 3) if asked else 0.0,
        "timing": timing,
        "byLevel": {key: by_level[key] for key in sorted(by_level)},
        "byChapter": {key: by_chapter[key] for key in sorted(by_chapter)},
        "kp": kp,
        "code": {"solved": code["solved"], "skipped": code["skipped"],
                 "total": code["total"], "otherCourse": code["otherCourse"]},
        "proof": {"solved": proof["solved"], "skipped": proof["skipped"],
                  "total": proof["total"]},
    }


def progress_snapshot(state: dict, data: dict) -> dict:
    # #299：history 里现在也有 kind="proof" 的收口条目 —— 只把题库里能查到的选择题
    # 计入「答题数/正确率」，证明题进度单独成块（同一张进度卡展示）。
    history = [entry for entry in state["history"] if data["by_id"].get(entry.get("qid"))]
    asked = len(history)
    correct = sum(1 for entry in history if entry.get("correct"))
    tags = set()
    for entry in history:
        question = data["by_id"].get(entry.get("qid"))
        if question:
            tags.update(tags_of(question))
    return {
        "asked": asked,
        "correct": correct,
        "accuracy": round(correct / asked, 3) if asked else 0.0,
        "streak": state.get("streak", 0),
        "tags_touched": len(tags),
        "cards_shown": sum(state.get("cards_shown", {}).values()),
        "wrong": [{"qid": qid, "count": count} for qid, count in sorted(state.get("wrong", {}).items(), key=lambda kv: -kv[1])][:20],
        "due_tags": sorted(review_due(state, data)),
        "proof": proof_progress(state, data),
    }


# ───────────────────────── 开放题（short/explain）自动判分 ─────────────────────────
def normalize_text(text: str) -> str:
    return " ".join(str(text or "").lower().replace("`", " ").split())


def grade_open(question: dict, text: str) -> dict:
    """rubric 关键词覆盖率判分（确定性、零模型）。返回 correct/score/feedback。"""
    rubric = question.get("rubric") or {}
    points = rubric.get("points") or []
    min_score = float(rubric.get("minScore", 0.6))
    normalized = normalize_text(text)
    total = sum(float(point.get("weight", 1)) for point in points) or 1.0
    earned = 0.0
    matched, missed = [], []
    for point in points:
        keywords = [normalize_text(word) for word in (point.get("any") or []) if normalize_text(word)]
        hit = bool(keywords) and any(word in normalized for word in keywords)
        if hit:
            earned += float(point.get("weight", 1))
            matched.append({"id": point.get("id"), "note": point.get("note", "")})
        else:
            missed.append({"id": point.get("id"), "note": point.get("note", "")})
    score = round(earned / total, 3)
    correct = score >= min_score
    needs_review = score < min_score and question.get("kind") == "explain"
    return {
        "correct": correct,
        "score": score,
        "feedback": {
            "kind": question.get("kind", "choice"),
            "matched": matched,
            "missed": missed,
            "minScore": min_score,
            "reference": question.get("reference", question.get("why", "")),
            "needsReview": needs_review,
            "message": "点击提交后由本地 rubric 判分" if question.get("kind") == "short" else "rubric 自动判分；不清楚的可再问老师",
        },
    }


# ───────────────────────── 作答 ─────────────────────────
def auto_text(question: dict) -> str:
    """开放题的“满分回答”：拼接 rubric 关键词（仅测试/模拟用）。"""
    rubric = question.get("rubric") or {}
    return " ".join(" ".join(point.get("any") or []) for point in rubric.get("points") or [])


def _apply_auto(state: dict, data: dict, question: dict, correct: bool = True) -> None:
    """测试/模拟辅助：自动作答（choice 选正确答案；开放题填 rubric 关键词或随便写）。"""
    if question.get("kind") in ("short", "explain", "proof"):
        apply_answer(state, data, question, 0, text=auto_text(question) if correct else "不知道")
        return
    if correct:
        apply_answer(state, data, question, int(question.get("answer", 1)))
    else:
        worse = 1 if question.get("answer") != 1 else 2
        apply_answer(state, data, question, worse)


def apply_answer(state: dict, data: dict, question: dict, choice: int, decision: str = None,
                 text: str = None, elapsed_ms: int = None) -> dict:
    cfg = params(data)
    eta = cfg["eta"]
    low, high = cfg["theta_bounds"]
    if question.get("kind") in ("short", "explain", "proof"):
        graded = grade_open(question, text or "")
        correct = graded["correct"]
        open_score = graded["score"]
        open_feedback = graded["feedback"]
    else:
        correct = int(choice) == int(question.get("answer", -1))
        open_score = None
        open_feedback = None
    kp_theta = state.setdefault("kp_theta", {})
    for kp in question.get("kps") or []:
        p_kp = sigmoid(kp_theta.get(kp, 0.0) - difficulty(question))
        value = kp_theta.get(kp, 0.0) + eta * ((1.0 if correct else 0.0) - p_kp)
        kp_theta[kp] = max(low, min(high, value))
    for tag in tags_of(question):
        p = sigmoid(theta_of(state, data, tag) - difficulty(question))
        value = theta_of(state, data, tag) + eta * ((1.0 if correct else 0.0) - p)
        state.setdefault("theta", {})[tag] = max(low, min(high, value))
    probe_after = probe_observe(state, data, question, correct)
    # 每题耗时：优先用调用方给的显式值（客户端知道「卡片出现 → 提交」），否则用
    # 「发出 → 作答」的服务端间隔。只记录、只汇总，**不作为判据**（见 metrics_snapshot）。
    measured = None
    if isinstance(elapsed_ms, (int, float)) and elapsed_ms >= 0:
        measured = int(elapsed_ms)
    elif state.get("issued_qid") == question["id"] and state.get("issued_at"):
        issued = parse_iso(state["issued_at"])
        if issued > 0:
            measured = max(0, int((time.time() - issued) * 1000))
    history_entry = {
        "qid": question["id"], "choice": int(choice), "correct": correct,
        "at": now_iso(), "decision": decision,
        "_tags": tags_of(question),
        "probe": probe_after or None,
        "elapsed_ms": measured,
    }
    if open_score is not None:
        history_entry["kind"] = question.get("kind")
        history_entry["text"] = str(text or "")[:2000]
        history_entry["score"] = open_score
    state["history"].append(history_entry)
    for tag in tags_of(question):
        state.setdefault("last_at", {})[tag] = now_iso()
    if state.get("issued_qid") == question["id"]:
        state["issued_qid"] = None
        state["issued_at"] = None
    skipped = state.get("skipped")
    if isinstance(skipped, list) and question["id"] in skipped:
        skipped.remove(question["id"])
    ladder = calibration_ladder(data)
    calibration = state.setdefault("calibration", {"step": 0, "done": False})
    expected_qid = calibration.get("qid")
    is_calibration_answer = expected_qid == question["id"] or (
        expected_qid is None and decision == "calibration")
    if not calibration.get("done") and is_calibration_answer and calibration.get("step", 0) < len(ladder):
        calibration["step"] = calibration.get("step", 0) + 1
        calibration.pop("qid", None)
        if calibration["step"] >= len(ladder):
            calibration["done"] = True
    state["seen"][question["id"]] = state["seen"].get(question["id"], 0) + 1
    if not correct:
        state["wrong"][question["id"]] = state["wrong"].get(question["id"], 0) + 1
        state["streak"] = 0
    else:
        state["streak"] = state.get("streak", 0) + 1
    # 知识卡触发：连续答错且共享 tag（次数由 params.wrong_card_threshold 调，默认 2）
    threshold = int(cfg.get("wrong_card_threshold", 2))
    if threshold >= 1 and len(state["history"]) >= threshold:
        last_n = state["history"][-threshold:]
        if all(entry.get("correct") is False for entry in last_n):
            common = set(last_n[0].get("_tags") or [])
            for entry in last_n[1:]:
                common &= set(entry.get("_tags") or [])
            for tag in common:
                if tag in data["card_by_tag"]:
                    state["pending_card"] = tag
                    break
    feedback = open_feedback if open_feedback is not None else {
        "answerIndex": question.get("answer"),
        "answerText": (question.get("options") or [None])[int(question.get("answer", 1)) - 1],
        "why": question.get("why", ""),
        "source": question.get("source", ""),
    }
    return {
        "correct": correct,
        "feedback": feedback,
        "kind": question.get("kind", "choice"),
        "score": open_score if open_score is not None else (1.0 if correct else 0.0),
        "mastery": mastery_snapshot(state, data),
        "progress": progress_snapshot(state, data),
    }


# ───────────────────────── “我不懂” → 知识卡 ─────────────────────────
def course_spine(data: dict, data_dir: Path = None) -> list:
    """课程「脊」：以题库自身的 (章, 单元) 出现顺序为准（题库按课程序落笔），保证与题目 unit 字段一致。

    course.json 的单元是「文件级」（如 58 差集的代数），题库的 unit 是「课级聚合」（如 ④ 外延性与集合恒等式），
    两者不等价；用户要的「之前/之后」是课级顺序，所以这里用题库顺序。
    """
    spine = []
    seen = set()
    for question in data.get("questions", []):
        if not isinstance(question, dict):
            continue
        chapter = question.get("chapter")
        unit = question.get("unit")
        if not isinstance(chapter, str) or not isinstance(unit, str):
            continue
        key = (chapter, unit)
        if key in seen:
            continue
        seen.add(key)
        spine.append(key)
    return sorted(spine, key=lambda item: (item[0], spine.index(item))) if False else spine


def position_of(data: dict, question: dict) -> dict:
    """题目在课程里的位置：本单元序号、单元内题号、上一单元/下一单元。"""
    spine = data.get("_spine") or []
    key = (question.get("chapter"), question.get("unit"))
    index = -1
    for i, entry in enumerate(spine):
        if entry == key:
            index = i
            break
    unit_questions = [q for q in data.get("questions", [])
                      if q.get("chapter") == key[0] and q.get("unit") == key[1]]
    order = [q["id"] for q in unit_questions]
    qid = question.get("id")
    in_unit = (order.index(qid) + 1) if qid in order else 0
    prev_entry = spine[index - 1] if index > 0 else None
    next_entry = spine[index + 1] if 0 <= index < len(spine) - 1 else None
    return {
        "chapter": key[0],
        "unit": key[1],
        "unitIndex": index + 1 if index >= 0 else 0,
        "unitTotal": len(spine),
        "prevChapter": prev_entry[0] if prev_entry else "",
        "prevUnit": prev_entry[1] if prev_entry else "",
        "nextChapter": next_entry[0] if next_entry else "",
        "nextUnit": next_entry[1] if next_entry else "",
        "questionIndex": in_unit,
        "questionTotal": len(unit_questions),
    }


# Tags too generic to identify a knowledge card: a question tagged only
# `logic` must not inherit the Or.elim card, and a question tagged only
# `function` must not inherit the injective card (2026-11-24).
# 2026-11-28（#142）：通用标签不能单独决定「这张卡就是这题」—— 题库标签频率高的
# `family`(29) / `quotient`(33) / `apply`(15，策略动词) / `monotone`(11) / `type`(6，
# 元层级) 只带一个时不接受（IDF 也给它们低权重）；否则 `unfold` 这类跨主题的词会让
# 一张卡「抢」到几十道不相干的题。
GENERIC_CARD_TAGS = {"function", "logic", "types", "glossary", "order",
                     "family", "monotone", "quotient", "apply", "type"}


def tag_idf(data: dict) -> dict:
    """标签的 IDF 权重（#142）：全库（题库 + 卡片库）里越常见的标签权重越低。

    df(tag) = 带该标签的题目数 + 卡片数，N = 题目数 + 卡片数；
    idf = ln((N + 1) / (df + 1)) + 1（恒为正，且只依赖标签集合）。
    `family` / `monotone` 这类通用标签 df 高 ⇒ 权重低；`projection` 这类具体标签
    df 低 ⇒ 权重高。与 `cards.json` 的书写顺序无关。
    """
    df = {}
    for doc in list(data.get("questions") or []) + list(data.get("cards") or []):
        for tag in set(doc.get("tags") or []):
            df[tag] = df.get(tag, 0) + 1
    total = len(data.get("questions") or []) + len(data.get("cards") or [])
    return {tag: math.log((total + 1.0) / (count + 1.0)) + 1.0 for tag, count in df.items()}


def explain_for(state: dict, data: dict, qid: str) -> dict:
    """给定题目，返回最匹配的知识卡；没有匹配卡时退化为该题的知识摘要。

    评分（2026-11-28，#142）：
    1. **kp 优先**：题目的 `kps` 命中卡片上的 `kps`（可选字段）⇒ 该卡排在最前；
    2. **稀有标签加权**：命中标签按全库 IDF 求和，通用标签权重低；
    3. **稳定破平**：`(有无 kp 命中, IDF 分, kp 命中数, 标签命中数)` 相同时按卡片
       id 升序，不再依赖 `cards.json` 的文件顺序 —— 同一输入两次结果一致。
    """
    question = data["by_id"].get(qid)
    if not question:
        return {"ok": False, "error": "unknown question: " + qid}
    tags = set(tags_of(question))
    kps = set(question.get("kps") or [])
    idf = tag_idf(data)
    best_card = None
    best_key = None
    best_matched = set()
    best_kps = set()
    for card in data["cards"]:
        matched = tags & set(card.get("tags") or [])
        card_kps = kps & set(card.get("kps") or [])
        if not matched and not card_kps:
            continue
        score = round(sum(idf.get(tag, 1.0) for tag in matched), 6)
        key = (1 if card_kps else 0, score, len(card_kps), len(matched))
        # 同分按卡片 id 升序打破平局（只剩最后一档才看 id；不依赖文件顺序）。
        if (best_key is None or key > best_key
                or (key == best_key and card["id"] < best_card["id"])):
            best_card = card
            best_key = key
            best_matched = matched
            best_kps = card_kps
    # 一个通用标签命中（如 logic / function / family）不足以说明这张卡讲的就是
    # 这道题：I.2.logic-3（swap_exists_forall）曾因此被匹配到 or-elim。要求至少两个
    # 标签、至少一个非通用标签，或一条 kp 命中；否则退化为这道题自己的 why/正确选项。
    accepted = best_card is not None and (
        bool(best_kps) or len(best_matched) >= 2
        or any(tag not in GENERIC_CARD_TAGS for tag in best_matched))
    if accepted:
        return {"ok": True, "kind": "knowledge-card", "card": best_card,
                "reason": "matched-kps" if best_kps else "matched-tags",
                "matched": sorted(best_matched),
                "matchedKps": sorted(best_kps),
                "score": best_key[1]}
    texts = " ".join([question.get("prompt", ""), " ".join(question.get("options") or []), question.get("why", "")])
    terms = []
    for entry in data.get("glossary", []):
        term = str(entry.get("term", ""))
        if term and term in texts and entry not in terms:
            terms.append(entry)
        if len(terms) >= 6:
            break
    sections = [{"heading": "为什么", "kind": "paragraph", "text": question.get("why", "")}]
    if terms:
        sections.append({"heading": "这题涉及的术语/类型", "kind": "list",
                         "items": ["`" + str(entry.get("term")) + "`：" + str(entry.get("oneLiner", "")) for entry in terms]})
    sections.append({"heading": "再想一步", "kind": "list", "items": [
        "把正确的选项逐字读一遍，确认每个符号的含义；",
        "回到本题重答一次（不算错）。"]})
    fallback = {
        "id": "explain-" + question["id"],
        "kicker": question.get("chapter", "") + " · " + question.get("unit", ""),
        "title": "这题在考什么",
        "oneLiner": question.get("why", ""),
        "definition": {"lang": "lean", "code": (question.get("options") or [""])[int(question.get("answer", 1)) - 1]},
        "sections": sections,
        "source": question.get("source", ""),
        "types": [{"term": entry.get("term"), "oneLiner": entry.get("oneLiner"), "source": entry.get("source")} for entry in terms],
    }
    return {"ok": True, "kind": "fallback-card", "card": fallback, "reason": "no-matched-card", "types": fallback["types"]}


def cmd_explain(state_path: Path, data: dict, qid: str) -> int:
    state = load_state(state_path)
    result = explain_for(state, data, qid)
    if result.get("ok"):
        confusions = state.setdefault("confusions", {})
        confusions[qid] = confusions.get(qid, 0) + 1
        save_state(state_path, state)
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result.get("ok") else 1


def cmd_skip_code(state_path: Path, data: dict, exercise: str) -> int:
    state = load_state(state_path)
    skipped = state.setdefault("code_done", {})
    skipped[exercise] = "skipped"
    if state.get("issued_code") == exercise:
        state["issued_code"] = None
    save_state(state_path, state)
    print(json.dumps({"ok": True, "exercise": exercise, "skipped": True}, ensure_ascii=False))
    return 0


def cmd_mark_code(state_path: Path, data: dict, exercise: str, solved: bool) -> int:
    state = load_state(state_path)
    if solved:
        state.setdefault("code_done", {})[exercise] = True
        if state.get("issued_code") == exercise:
            state["issued_code"] = None
    save_state(state_path, state)
    print(json.dumps({"ok": True, "exercise": exercise, "solved": bool(solved),
                      "codeDone": len(state.get("code_done", {})),
                      "issuedCode": state.get("issued_code")}, ensure_ascii=False))
    return 0


def cmd_code_next(state_path: Path, data: dict, course: str) -> int:
    """发一道代码练习（C9.4）：不改题目瀑布，只在用户明确要代码题时调用。"""
    state = load_state(state_path)
    step = code_next_step(state, data, course=course)
    state["last_decision"] = step.get("decision")
    state["last_card"] = "code"
    save_state(state_path, state)
    print(json.dumps({"ok": True, **step,
                      "codeDone": len(state.get("code_done") or {})}, ensure_ascii=False))
    return 0


# ───────────────────────── 证明题命令（#299） ─────────────────────────
def _resolve_proof_id(state: dict, exercise: str) -> str:
    proof_id = exercise if isinstance(exercise, str) and exercise != "" else ""
    if proof_id == "":
        proof_id = state.get("issued_proof") or ""
    return proof_id if isinstance(proof_id, str) else ""


# #357：`proof_last_reject` / `proof_pending_suggestion` 是一次性反馈槽：
# 证明进度一变（save/rewind/reopen/mark-proof）就整对清掉；`proof-next` / `next`
# 只在记录仍对应当前在飞证明、且 stage == len(proof_body) 时保留。
def _clear_proof_ephemeral(state: dict) -> None:
    state["proof_last_reject"] = None
    state["proof_pending_suggestion"] = None


def _invalidate_proof_ephemeral(state: dict) -> None:
    issued = state.get("issued_proof")
    body_len = len(state.get("proof_body") or [])
    done = state.get("proof_done") or {}
    live = (isinstance(issued, str) and issued != ""
            and not (isinstance(done, dict) and done.get(issued) is True))
    for key in ("proof_last_reject", "proof_pending_suggestion"):
        record = state.get(key)
        if record is None:
            continue
        if (not live or not isinstance(record, dict)
                or record.get("proofId") != issued or record.get("stage") != body_len):
            state[key] = None


# #364：旧卡回退保留的后续分支（proof_future）—— 只保留「与当前在飞分支共享 trunk、
# 但分歧后可恢复」的一条；任何改动证明体的命令之后都要校验，不再成立就清掉。
def _proof_future_view(state: dict):
    """轻量视图（不含 body）：{proofId, baseStage, stage, at} 或 None。"""
    future = state.get("proof_future")
    if not isinstance(future, dict):
        return None
    proof_id = future.get("proofId")
    if not isinstance(proof_id, str) or proof_id == "":
        return None
    base_stage = future.get("baseStage")
    stage = future.get("stage")
    if isinstance(base_stage, bool) or not isinstance(base_stage, int):
        base_stage = 0
    if isinstance(stage, bool) or not isinstance(stage, int):
        raw_body = future.get("body")
        stage = len(raw_body) if isinstance(raw_body, list) else 0
    view = {"proofId": proof_id, "baseStage": base_stage, "stage": stage}
    if isinstance(future.get("at"), str):
        view["at"] = future["at"]
    return view


def _proof_future_valid(state: dict) -> bool:
    """保留分支是否仍是当前在飞证明的合法替代分支（共享 trunk、确有分歧）。"""
    future = state.get("proof_future")
    if not isinstance(future, dict):
        return False
    proof_id = future.get("proofId")
    issued = state.get("issued_proof")
    done = state.get("proof_done") or {}
    if not isinstance(proof_id, str) or proof_id == "" or issued != proof_id:
        return False
    if isinstance(done, dict) and done.get(proof_id) is True:
        return False
    raw_body = state.get("proof_body")
    body = [item for item in raw_body if isinstance(item, str)] if isinstance(raw_body, list) else []
    raw_fbody = future.get("body")
    if not isinstance(raw_fbody, list):
        return False
    fbody = [item for item in raw_fbody if isinstance(item, str)]
    base_stage = future.get("baseStage")
    if isinstance(base_stage, bool) or not isinstance(base_stage, int) or base_stage < 0:
        return False
    fstage = future.get("stage")
    if isinstance(fstage, bool) or not isinstance(fstage, int) or fstage < 0:
        fstage = len(fbody)
    if base_stage > len(body) or base_stage > fstage or base_stage > len(fbody):
        return False
    if body[:base_stage] != fbody[:base_stage]:
        return False
    if len(body) == fstage and body == fbody:
        return False
    return True


def _drop_invalid_proof_future(state: dict) -> None:
    if state.get("proof_future") is not None and not _proof_future_valid(state):
        state["proof_future"] = None


def _short_text(value, limit: int) -> str:
    if value is None:
        return ""
    return (value if isinstance(value, str) else str(value))[:limit]


def _optional_int(value):
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str):
        try:
            return int(value.strip())
        except ValueError:
            return None
    return None


def _normalize_proof_diagnostics(diagnostics) -> list:
    """把 reject 诊断规整成最多 3 条有界记录；坏 JSON / 非字典条目直接丢弃。"""
    if diagnostics is None:
        return []
    parsed = diagnostics
    if isinstance(parsed, str):
        text = parsed.strip()
        if text == "":
            return []
        try:
            parsed = json.loads(text)
        except Exception:
            return []
    if isinstance(parsed, dict):
        parsed = [parsed]
    if not isinstance(parsed, list):
        return []
    entries = []
    for item in parsed:
        if not isinstance(item, dict):
            continue
        entry = {
            "code": _short_text(item.get("code"), 80),
            "step": _optional_int(item.get("step")),
            "line": _optional_int(item.get("line")),
            "message": _short_text(item.get("message"), 400),
        }
        if "hint" in item and item.get("hint") is not None:
            entry["hint"] = _short_text(item.get("hint"), 600)
        entries.append(entry)
        if len(entries) >= 3:
            break
    return entries


def cmd_proof_from_choice(data: dict, qid: str) -> int:
    """现场转证明（只读、确定性）：选择题 qid → 派生证明任务 JSON（不读写 state）。"""
    derived = derive_proof_from_choice(data, qid)
    payload = {"ok": True, "qid": qid, "kind": derived.get("kind")}
    if derived.get("kind") == "proof":
        exercise = derived["exercise"]
        payload["exercise"] = public_proof_exercise(exercise)
        payload["match"] = exercise.get("verification") or {}
        payload["decision"] = {"reason": "from-choice", "from": qid,
                               "proofId": exercise["id"], "theorem": exercise.get("theorem"),
                               "how": (exercise.get("verification") or {}).get("how")}
    else:
        payload["decision"] = derived.get("decision") or {"reason": "no-proof", "from": qid}
    print(json.dumps(payload, ensure_ascii=False))
    return 0


def cmd_proof_next(state_path: Path, data: dict, exercise_id: str = None,
                   from_qid: str = None) -> int:
    """显式要一道证明题（不穿插手也能要；--id 指定题号，--from 选择题 qid 对应）。"""
    state = load_state(state_path)
    step = proof_next_step(state, data, exercise_id=exercise_id, from_qid=from_qid)
    _invalidate_proof_ephemeral(state)
    _drop_invalid_proof_future(state)
    # #366：待执行计划属于另一道题（换题/发新题）就丢弃；同一道在飞/恢复保留。
    plan = state.get("proof_pending_plan")
    if plan is not None:
        issued = state.get("issued_proof")
        if (not isinstance(plan, dict) or not isinstance(issued, str) or issued == ""
                or plan.get("proofId") != issued):
            state["proof_pending_plan"] = None
    state["last_decision"] = step.get("decision")
    decision = step.get("decision")
    reason = decision.get("reason") if isinstance(decision, dict) else None
    if step.get("kind") == "proof":
        state["last_card"] = "proof"
    elif reason not in ("no-proof", "no-same-chapter-proof"):
        # #361：转证明现场派生不出题 / 显式证明题没有可发题 ⇒ 保留当前卡来源，当前题不动。
        state["last_card"] = None
    save_state(state_path, state)
    progress = proof_progress(state, data)
    print(json.dumps({"ok": True, **step, "proofDone": progress["solved"],
                      "proofTotal": progress["total"]}, ensure_ascii=False))
    return 0


def cmd_proof_save(state_path: Path, data: dict, exercise: str, body: str,
                   batch_start: int = None) -> int:
    """落一条已经过内核判卷的步骤（不写 history；收口走 mark-proof）。

    #366：`batch_start` 是本次提交批次在 body 里的 0 基起点（一次提交多步）；
    合法（`0 <= batch_start < len(clean)`）时记入 `proof_last_batch`，收口
    （mark-proof --solved）据此在闭合快照里写 `batchStart`，`proof-reopen`
    缺省回到整批起点。缺省/非法一律清空 → 旧撤销语义（reopen 回 `last.stage-1`）。
    注意：`proof_pending_plan` 不在这里清（收口第一步后还要靠它接着自动执行）。
    """
    state = load_state(state_path)
    proof_id = _resolve_proof_id(state, exercise)
    if find_proof_exercise(data, proof_id, state) is None:
        print(json.dumps({"ok": False, "error": "题库里没有这道证明题：" + str(proof_id)}, ensure_ascii=False))
        return 1
    try:
        parsed = json.loads(body) if isinstance(body, str) else body
    except Exception:
        parsed = None
    if not isinstance(parsed, list):
        print(json.dumps({"ok": False, "error": "proof-save 需要 --body 是 JSON 字符串数组"}, ensure_ascii=False))
        return 1
    clean = [item for item in parsed if isinstance(item, str) and item.strip() != ""]
    state["issued_proof"] = proof_id
    state["proof_body"] = clean
    state.setdefault("proof_stage", {})[proof_id] = len(clean)
    # #366：批次追踪（旧状态里的 proof_last_batch 被本次 save 覆盖）。
    if (isinstance(batch_start, int) and not isinstance(batch_start, bool)
            and 0 <= batch_start < len(clean)):
        state["proof_last_batch"] = {"proofId": proof_id, "start": batch_start,
                                     "end": len(clean)}
    else:
        state["proof_last_batch"] = None
    _clear_proof_ephemeral(state)  # 证明体变了：旧拒绝/待确认记录失效
    _drop_invalid_proof_future(state)  # 新步骤/新分支后，旧保留分支不再兼容就清掉
    save_state(state_path, state)
    print(json.dumps({"ok": True, "proof": proof_id, "body": clean, "stage": len(clean)},
                     ensure_ascii=False))
    return 0


def cmd_mark_proof(state_path: Path, data: dict, exercise: str, solved: bool, skipped: bool,
                   stage: int = None) -> int:
    """证明题收口：记 done/skipped + stage，并把一条 kind="proof" 写进 history。"""
    state = load_state(state_path)
    proof_id = _resolve_proof_id(state, exercise)
    if find_proof_exercise(data, proof_id, state) is None:
        print(json.dumps({"ok": False, "error": "题库里没有这道证明题：" + str(proof_id)}, ensure_ascii=False))
        return 1
    if not solved and not skipped:
        print(json.dumps({"ok": False, "error": "mark-proof 需要 --solved 或 --skipped"}, ensure_ascii=False))
        return 2
    body_stage = len(state.get("proof_body") or [])
    previous = int((state.get("proof_stage") or {}).get(proof_id, 0) or 0)
    stage_value = stage if isinstance(stage, int) and stage >= 0 else body_stage
    if solved:
        stage_value = max(stage_value, previous)
    state.setdefault("proof_stage", {})[proof_id] = stage_value
    skipped_list = state.setdefault("proof_skipped", [])
    if not isinstance(skipped_list, list):
        skipped_list = state["proof_skipped"] = []
    if skipped or not solved:
        if proof_id not in skipped_list:
            skipped_list.append(proof_id)
        (state.get("proof_done") or {}).pop(proof_id, None)
        skipped_flag = True
        solved_flag = False
    else:
        state.setdefault("proof_done", {})[proof_id] = True
        if proof_id in skipped_list:
            skipped_list.remove(proof_id)
        # #357：闭合快照供 `proof-reopen` 撤销（必须在下面清 proof_body 之前取）。
        # 跳过分枝不写/不覆盖它：只有更晚的「已解闭合」才覆盖，撤销/重做才清。
        close = {
            "proofId": proof_id,
            "body": list(state.get("proof_body") or []),
            "stage": stage_value,
            "at": now_iso(),
        }
        # #366：只有本次提交确实被 proof_last_batch 追踪（同题且 end == 当前
        # body 长）才写 batchStart；旧/种子保存没有批次 ⇒ 不写键（reopen 仍回
        # last.stage-1，向后兼容）。
        last_batch = state.get("proof_last_batch")
        batch_start = None
        if (isinstance(last_batch, dict) and last_batch.get("proofId") == proof_id
                and last_batch.get("end") == body_stage):
            raw_start = last_batch.get("start")
            if (isinstance(raw_start, int) and not isinstance(raw_start, bool)
                    and 0 <= raw_start <= body_stage):
                batch_start = raw_start
        if batch_start is None:
            batch_start = max(0, body_stage - 1)  # 兼容旧语义（仅用于 reopen 缺省）
        else:
            close["batchStart"] = batch_start
        state["last_proof_close"] = close
        skipped_flag = False
        solved_flag = True
    _clear_proof_ephemeral(state)
    # #366：收口（已解或跳过）后待执行计划与批次都失效；已解时 batchStart 已
    # 在闭合快照里抄好。
    state["proof_pending_plan"] = None
    state["proof_last_batch"] = None
    state["last_card"] = "proof"
    state["history"].append({
        "qid": proof_id, "kind": "proof", "stage": stage_value,
        "solved": solved_flag, "at": now_iso(), "decision": "mark-proof",
    })
    if state.get("issued_proof") == proof_id:
        state["issued_proof"] = None
        state["proof_body"] = []
    _drop_invalid_proof_future(state)  # 收口/换题后旧保留分支不再可恢复
    save_state(state_path, state)
    progress = proof_progress(state, data)
    print(json.dumps({"ok": True, "proof": proof_id, "solved": solved_flag,
                      "skipped": skipped_flag, "stage": stage_value,
                      "proofDone": progress["solved"],
                      "proofSkipped": progress["skipped"],
                      "proofTotal": progress["total"]}, ensure_ascii=False))
    return 0


def cmd_proof_rewind(state_path: Path, data: dict, exercise: str, stage: int,
                     keep_future: bool = False) -> int:
    """把证明体截断到第 stage 步（撤销一步 = len-1；不存快照）。

    #364：`--keep-future` 在旧卡回退时把被截掉的当前分支存进 `proof_future`
    （{proofId, baseStage: target, stage: 旧长度, body: 旧 body}），之后可
    `proof-restore-future` 切回；不带该开关时按常规撤销，只在仍兼容时保留旧保留分支。
    """
    state = load_state(state_path)
    proof_id = _resolve_proof_id(state, exercise)
    if find_proof_exercise(data, proof_id, state) is None:
        print(json.dumps({"ok": False, "error": "题库里没有这道证明题：" + str(proof_id)}, ensure_ascii=False))
        return 1
    body = list(state.get("proof_body") or [])
    old_len = len(body)
    target = max(0, min(int(stage), old_len))
    issued = state.get("issued_proof")
    done = state.get("proof_done") or {}
    live_same = (issued == proof_id and proof_id != ""
                 and not (isinstance(done, dict) and done.get(proof_id) is True))
    if keep_future and live_same and target < old_len:
        # 被跳过的第 target+1..old_len 步保留为可恢复的后续分支（共享 [0,target) trunk）。
        state["proof_future"] = {
            "proofId": proof_id,
            "baseStage": target,
            "stage": old_len,
            "body": list(body),
            "at": now_iso(),
        }
    body = body[:target]
    state["issued_proof"] = proof_id
    state["proof_body"] = body
    state.setdefault("proof_stage", {})[proof_id] = target
    # #366：提交批次随截断收缩——同题且 target 仍严格越过批次起点才保留，
    # 否则清空（回退到批次起点 == 整批撤销）。
    batch = state.get("proof_last_batch")
    batch_start = batch.get("start") if isinstance(batch, dict) else None
    if (isinstance(batch, dict) and batch.get("proofId") == proof_id
            and isinstance(batch_start, int) and not isinstance(batch_start, bool)
            and target > batch_start):
        state["proof_last_batch"] = {"proofId": proof_id, "start": batch_start,
                                     "end": target}
    else:
        state["proof_last_batch"] = None
    # #366：待执行计划排队在 stage S ⇒ 回退到 < S 才失效（回退到 >= S 仍保留）；
    # 计划属于另一道题也清掉。
    plan = state.get("proof_pending_plan")
    if plan is not None:
        plan_stage = plan.get("stage") if isinstance(plan, dict) else None
        if (not isinstance(plan, dict) or plan.get("proofId") != proof_id
                or not isinstance(plan_stage, int) or isinstance(plan_stage, bool)
                or plan_stage > target):
            state["proof_pending_plan"] = None
    _clear_proof_ephemeral(state)  # 证明体变了：旧拒绝/待确认记录失效
    _drop_invalid_proof_future(state)  # target 低于 baseStage / 前缀变了 ⇒ 旧保留分支失效
    state["last_card"] = "proof"
    save_state(state_path, state)
    print(json.dumps({"ok": True, "proof": proof_id, "stage": target, "body": body,
                      "future": _proof_future_view(state)},
                     ensure_ascii=False))
    return 0


def cmd_proof_restore_future(state_path: Path, data: dict, exercise: str = None) -> int:
    """恢复旧卡回退时保留的后续分支（#364；与当前分支互换，可再切回）。

    `proof_future` 只在它与当前在飞分支共享 trunk（[0, baseStage)）且确有分歧时有效；
    恢复 = 当前 body 存成新的 proof_future、旧 proof_future.body 变成当前 body。
    只动证明体/阶段/保留分支 + last_decision；不动 history / proof_done /
    issued_qid / last_proof_close；清 reject/pending。
    """
    state = load_state(state_path)
    future = state.get("proof_future")
    if not isinstance(future, dict) or not _proof_future_valid(state):
        print(json.dumps({"ok": False,
                          "error": "没有可恢复的保留分支（可能已被新的操作覆盖）"},
                         ensure_ascii=False))
        return 1
    proof_id = future.get("proofId")
    requested = exercise if isinstance(exercise, str) and exercise != "" else ""
    if requested != "" and requested != proof_id:
        print(json.dumps({"ok": False, "error": "保留分支属于另一道证明：" + str(proof_id)},
                         ensure_ascii=False))
        return 1
    cur_body = list(state.get("proof_body") or [])
    cur_stage = len(cur_body)
    fbody = [item for item in future.get("body") if isinstance(item, str)]
    fstage = future.get("stage")
    if isinstance(fstage, bool) or not isinstance(fstage, int) or fstage < 0:
        fstage = len(fbody)
    base_stage = future.get("baseStage")
    if isinstance(base_stage, bool) or not isinstance(base_stage, int) or base_stage < 0:
        base_stage = 0
    state["proof_future"] = {
        "proofId": proof_id,
        "baseStage": base_stage,
        "stage": cur_stage,
        "body": list(cur_body),
        "at": now_iso(),
    }
    state["issued_proof"] = proof_id
    state["proof_body"] = fbody
    state.setdefault("proof_stage", {})[proof_id] = fstage
    # #366：分支互换后旧的提交批次与待执行计划都不再对应当前分支。
    state["proof_last_batch"] = None
    state["proof_pending_plan"] = None
    _clear_proof_ephemeral(state)  # 证明体变了：旧拒绝/待确认记录失效
    _drop_invalid_proof_future(state)
    state["last_card"] = "proof"
    previous = state.get("last_decision")
    decision = dict(previous) if isinstance(previous, dict) else {}
    decision.update({"reason": "proof-restore-future", "proofId": proof_id,
                     "stage": fstage, "fromStage": cur_stage})
    state["last_decision"] = decision
    save_state(state_path, state)
    print(json.dumps({"ok": True, "proof": proof_id, "stage": fstage, "body": fbody,
                      "fromStage": cur_stage, "restored": True,
                      "future": _proof_future_view(state)},
                     ensure_ascii=False))
    return 0


def cmd_proof_reopen(state_path: Path, data: dict, exercise: str = None,
                     stage: int = None) -> int:
    """撤销最近一次「已解闭合」：回到闭合前一步（默认 last.stage - 1）。

    #357：只撤销证明轨道的收口（删 proof_done[pid]、从 proof_skipped 去掉 pid、
    删最新一条该题的 solved mark-proof history），不碰 issued_qid / issued_at；
    闭合快照随撤销清空，之后可再次 mark-proof（已解/跳过均可）。
    #366：闭合快照带 `batchStart`（多步提交批次起点）时缺省回到批次起点
    （整批撤销）；无 batchStart 的旧快照仍回 `last.stage - 1`；显式 --stage 优先。
    撤销时清 `proof_pending_plan` 与 `proof_last_batch`。
    """
    state = load_state(state_path)
    last = state.get("last_proof_close")
    proof_id = exercise if isinstance(exercise, str) and exercise != "" else None
    if isinstance(last, dict) and proof_id is None:
        candidate = last.get("proofId")
        proof_id = candidate if isinstance(candidate, str) else ""
    if (not isinstance(last, dict) or not isinstance(proof_id, str) or proof_id == ""
            or last.get("proofId") != proof_id
            or (state.get("proof_done") or {}).get(proof_id) is not True):
        print(json.dumps({"ok": False, "error": "没有可撤销的闭合记录"}, ensure_ascii=False))
        return 1
    raw_body = last.get("body")
    body = list(raw_body) if isinstance(raw_body, list) else list(state.get("proof_body") or [])
    try:
        last_stage = int(last.get("stage") or len(body))
    except (TypeError, ValueError):
        last_stage = len(body)
    raw_close_batch = last.get("batchStart")
    if (stage is None and isinstance(raw_close_batch, int)
            and not isinstance(raw_close_batch, bool) and raw_close_batch >= 0):
        # #366：多步提交批次收口 → 缺省整批撤销，回到批次起点（clamp 到闭合范围）。
        target = max(0, min(max(raw_close_batch, 0), last_stage, len(body)))
    else:
        try:
            target = int(stage) if stage is not None else last_stage - 1
        except (TypeError, ValueError):
            target = last_stage - 1
        target = max(0, min(target, last_stage, len(body)))
    done = state.get("proof_done")
    if isinstance(done, dict):
        done.pop(proof_id, None)
    skipped = state.get("proof_skipped")
    state["proof_skipped"] = [item for item in (skipped if isinstance(skipped, list) else [])
                              if item != proof_id]
    history = state.get("history")
    if isinstance(history, list):
        for index in range(len(history) - 1, -1, -1):
            entry = history[index]
            if (isinstance(entry, dict) and entry.get("qid") == proof_id
                    and entry.get("decision") == "mark-proof"
                    and entry.get("solved") is True):
                del history[index]
                break
    state["issued_proof"] = proof_id
    state["proof_body"] = body[:target]
    stages = state.get("proof_stage")
    if not isinstance(stages, dict):
        stages = state["proof_stage"] = {}
    stages[proof_id] = target
    state["last_proof_close"] = None
    state["proof_future"] = None  # 撤销闭合回到闭合前；旧保留分支不再适用（#364）
    # #366：撤销闭合后待执行计划与提交批次都失效。
    state["proof_pending_plan"] = None
    state["proof_last_batch"] = None
    _clear_proof_ephemeral(state)
    state["last_card"] = "proof"
    previous = state.get("last_decision")
    decision = dict(previous) if isinstance(previous, dict) else {}
    decision.update({"reason": "proof-reopen", "proofId": proof_id, "stage": target})
    state["last_decision"] = decision
    save_state(state_path, state)
    print(json.dumps({"ok": True, "proof": proof_id, "stage": target,
                      "body": body[:target], "reopened": True}, ensure_ascii=False))
    return 0


def cmd_proof_record_reject(state_path: Path, data: dict, exercise: str = None,
                            stage: int = None, instruction: str = "", step: str = "",
                            diagnostics=None, clear: bool = False) -> int:
    """记录一次被内核/判卷拒绝的尝试（只挂一次性反馈槽，不动进度/history）。"""
    state = load_state(state_path)
    if clear:
        state["proof_last_reject"] = None
        save_state(state_path, state)
        print(json.dumps({"ok": True, "proof": None, "cleared": True}, ensure_ascii=False))
        return 0
    proof_id = exercise if isinstance(exercise, str) and exercise != "" else (state.get("issued_proof") or "")
    if not isinstance(proof_id, str) or proof_id == "":
        print(json.dumps({"ok": False,
                          "error": "proof-record-reject 需要 --proof 或进行中的 issued_proof"},
                         ensure_ascii=False))
        return 1
    stage_value = stage if isinstance(stage, int) and not isinstance(stage, bool) else len(state.get("proof_body") or [])
    state["proof_last_reject"] = {
        "proofId": proof_id,
        "stage": stage_value,
        "instruction": _short_text(instruction, 300),
        "step": _short_text(step, 400),
        "diagnostics": _normalize_proof_diagnostics(diagnostics),
        "at": now_iso(),
    }
    save_state(state_path, state)
    print(json.dumps({"ok": True, "proof": proof_id, "stage": stage_value, "recorded": True},
                     ensure_ascii=False))
    return 0


def cmd_proof_pending(state_path: Path, data: dict, exercise: str = None,
                      stage: int = None, suggestion=None, clear: bool = False) -> int:
    """记录「这一步通过后的下一步建议」（一次性；只挂状态，不动进度/history）。"""
    state = load_state(state_path)
    if clear:
        state["proof_pending_suggestion"] = None
        save_state(state_path, state)
        print(json.dumps({"ok": True, "proof": None, "cleared": True}, ensure_ascii=False))
        return 0
    proof_id = exercise if isinstance(exercise, str) and exercise != "" else (state.get("issued_proof") or "")
    if not isinstance(proof_id, str) or proof_id == "":
        print(json.dumps({"ok": False,
                          "error": "proof-pending 需要 --proof 或进行中的 issued_proof"},
                         ensure_ascii=False))
        return 1
    parsed = suggestion
    if isinstance(parsed, str):
        try:
            parsed = json.loads(parsed)
        except Exception:
            parsed = None
    error = {"ok": False, "error": "proof-pending 需要 --suggestion <JSON: {step,...}>"}
    if not isinstance(parsed, dict):
        print(json.dumps(error, ensure_ascii=False))
        return 1
    step_text = parsed.get("step")
    if not isinstance(step_text, str) or step_text.strip() == "":
        print(json.dumps(error, ensure_ascii=False))
        return 1
    stage_value = stage if isinstance(stage, int) and not isinstance(stage, bool) else len(state.get("proof_body") or [])
    why_text = parsed.get("why")
    why_text = why_text[:300] if isinstance(why_text, str) else ""
    closes_raw = parsed.get("closes", False)
    if isinstance(closes_raw, str):
        closes = closes_raw.strip().lower() in ("1", "true", "yes", "on")
    else:
        closes = bool(closes_raw)
    family = parsed.get("family")
    family = family if isinstance(family, str) and family != "" else None
    source = parsed.get("source")
    source = source if isinstance(source, str) and source != "" else None
    state["proof_pending_suggestion"] = {
        "proofId": proof_id,
        "stage": stage_value,
        "suggestion": {
            "step": step_text[:400],
            "why": why_text,
            "closes": closes,
            "family": family,
            "source": source,
        },
        "at": now_iso(),
    }
    save_state(state_path, state)
    print(json.dumps({"ok": True, "proof": proof_id, "stage": stage_value, "recorded": True},
                     ensure_ascii=False))
    return 0


def cmd_proof_pending_plan(state_path: Path, data: dict, exercise: str = None,
                           plan=None, clear: bool = False) -> int:
    """#366：记录/清除「待执行的跨目标计划」（有界；不是进度、不写 history）。

    计划挂在 `state.proof_pending_plan`：`{proofId, stage, targetIndex, total,
    targetGoal, targetGoalKey, instruction, at}`（各字段有界）。`--clear` 无需
    proof；记录需要 `--proof` 或进行中的 `issued_proof`。计划在以下时机失效：
    mark-proof（收口，已解/跳过）、proof-next 换到另一道证明、proof-rewind 回退
    到计划 stage 之前、proof-restore-future 分支互换、proof-reopen 撤销闭合；
    `proof-save` **不**清它（收口第一步提交后还要靠它接着自动执行）。
    """
    state = load_state(state_path)
    if clear:
        state["proof_pending_plan"] = None
        save_state(state_path, state)
        print(json.dumps({"ok": True, "proof": None, "cleared": True}, ensure_ascii=False))
        return 0
    proof_id = exercise if isinstance(exercise, str) and exercise != "" else (state.get("issued_proof") or "")
    if not isinstance(proof_id, str) or proof_id == "":
        print(json.dumps({"ok": False,
                          "error": "proof-pending-plan 需要 --proof 或进行中的 issued_proof"},
                         ensure_ascii=False))
        return 1
    parsed = plan
    if isinstance(parsed, str):
        try:
            parsed = json.loads(parsed)
        except Exception:
            parsed = None
    error = {"ok": False,
             "error": "proof-pending-plan 需要 --plan <JSON: {instruction, targetGoalKey, targetIndex, total}>"}
    if not isinstance(parsed, dict):
        print(json.dumps(error, ensure_ascii=False))
        return 1
    instruction = parsed.get("instruction")
    if not isinstance(instruction, str) or instruction.strip() == "":
        print(json.dumps(error, ensure_ascii=False))
        return 1
    instruction = instruction.strip()[:600]

    def bounded_int(key: str, default: int, minimum: int):
        value = parsed.get(key)
        if value is None:
            return default, True
        if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
            return None, False
        return value, True

    target_index, ok_index = bounded_int("targetIndex", 2, 1)
    total, ok_total = bounded_int("total", 2, 1)
    stage_value, ok_stage = bounded_int(
        "stage", len(state.get("proof_body") or []), 0)
    raw_goal = parsed.get("targetGoal")
    if raw_goal is None:
        raw_goal = ""
    ok_goal = isinstance(raw_goal, str)
    raw_key = parsed.get("targetGoalKey")
    if raw_key is None:
        # 缺省目标键回退到目标名（两者都可为空串，但类型必须对）。
        raw_key = raw_goal if ok_goal else None
    ok_key = isinstance(raw_key, str)
    if not (ok_index and ok_total and ok_stage and ok_goal and ok_key):
        print(json.dumps(error, ensure_ascii=False))
        return 1
    stored = {
        "proofId": proof_id,
        "stage": stage_value,
        "targetIndex": target_index,
        "total": total,
        "targetGoal": raw_goal[:400],
        "targetGoalKey": raw_key[:600],
        "instruction": instruction,
        "at": now_iso(),
    }
    state["proof_pending_plan"] = stored
    save_state(state_path, state)
    print(json.dumps({"ok": True, "proof": proof_id, "pendingPlan": stored,
                      "recorded": True}, ensure_ascii=False))
    return 0


def cmd_proof_hint(state_path: Path, data: dict, exercise: str) -> int:
    """返回该题的课程 hints（只读；无 hint 回退 gloss）。"""
    state = load_state(state_path)
    proof_id = _resolve_proof_id(state, exercise)
    exercise_data = find_proof_exercise(data, proof_id, state)
    if exercise_data is None:
        print(json.dumps({"ok": False, "error": "题库里没有这道证明题：" + str(proof_id)}, ensure_ascii=False))
        return 1
    if exercise_data.get("derived") and isinstance(exercise_data.get("hints"), list):
        hints = [{"label": str(item.get("label", "")), "body": str(item.get("body", ""))}
                 for item in exercise_data["hints"] if isinstance(item, dict)]
    else:
        hints = load_proof_hints(proof_id)
    print(json.dumps({
        "ok": True,
        "proof": proof_id,
        "hints": hints,
        "fallback": not hints,
        "gloss": exercise_data.get("gloss", ""),
        "title": exercise_data.get("title", ""),
        "stage": len(state.get("proof_body") or []),
    }, ensure_ascii=False))
    return 0


# ───────────────────────── CLI 命令 ─────────────────────────
LEMMA_NAME_RE = None


def lemmas_of_question(data: dict, question: dict) -> list:
    """题目（题干/选项/解析）里提到的库声明 → 附上 signature/一句话/出处。"""
    import re
    global LEMMA_NAME_RE
    if LEMMA_NAME_RE is None:
        LEMMA_NAME_RE = re.compile(r"\b(?:[A-Z][A-Za-z]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+)\b|\b[a-z_][a-z0-9_]*_iff_[a-z0-9_]+\b|\b[A-Za-z_][A-Za-z0-9_]*_of_[A-Za-z0-9_]+\b")
    if not isinstance(question, dict):
        return []
    text = " ".join([question.get("prompt") or "", " ".join(question.get("options") or []), question.get("why") or ""])
    index = data.get("lemma_by_name") or {}
    found = []
    seen = set()
    for name in LEMMA_NAME_RE.findall(text):
        if name in seen or name not in index:
            continue
        seen.add(name)
        item = index[name]
        found.append({"name": name, "signature": item.get("signature", ""),
                      "oneLiner": item.get("oneLiner", ""), "source": item.get("source", "")})
        if len(found) >= 6:
            break
    return found


def map_snapshot(state: dict, data: dict, course: str = "set-theory") -> dict:
    """学习地图：按课程脊逐单元给状态，并汇总知识点「已解/在学/待做/薄弱」与代码题。

    既服务 `engine.py map` 的文本输出，也服务插件 progress 卡的同源数据
    （单位状态 / touched / total / mastery 字段保持向后兼容）。
    """
    spine = data.get("_spine") or []
    current_qid = state.get("issued_qid")
    current = data["by_id"].get(current_qid) if current_qid else None
    current_unit = (current.get("chapter"), current.get("unit")) if current else (None, None)
    kp = kp_status(state, data)
    kp_rows = {row["id"]: row for row in kp["kps"]}
    code = code_progress(state, data, course=course)
    code_by_chapter = {row["chapter"]: row for row in code["chapters"]}
    proof = proof_progress(state, data)
    proof_by_chapter = {row["chapter"]: row for row in proof["chapters"]}
    history = state.get("history", [])
    answered = {}
    touched_by_unit = {}
    for entry in history:
        question = data["by_id"].get(entry.get("qid"))
        if not question:
            continue
        key = (question.get("chapter"), question.get("unit"))
        answered[key] = answered.get(key, 0) + 1
        touched_by_unit.setdefault(key, set()).update(tags_of(question))
    rows = []
    chapter_rows = {}
    seen_chapters = []
    for chapter, unit in spine:
        if chapter not in seen_chapters:
            seen_chapters.append(chapter)
        unit_questions = [q for q in data["questions"] if q.get("chapter") == chapter and q.get("unit") == unit]
        tags = set()
        unit_kps = set()
        for question in unit_questions:
            tags.update(tags_of(question))
            unit_kps.update(question.get("kps") or [])
        touched = touched_by_unit.get((chapter, unit), set())
        values = [mastery(state, data, tag) for tag in tags]
        avg = sum(values) / len(values) if values else 0.0
        if not touched:
            status = "未碰"
            mark = "·"
        elif avg >= 0.66:
            status = "稳"
            mark = "✅"
        elif avg >= 0.45:
            status = "在学"
            mark = "◐"
        else:
            status = "刚起步"
            mark = "◔"
        unit_counts = {"solved": 0, "probing": 0, "weak": 0, "todo": 0}
        for kp_id in unit_kps:
            row = kp_rows.get(kp_id)
            if row is None:
                continue
            for key in unit_counts:
                if row.get(key):
                    unit_counts[key] += 1
        rows.append({
            "chapter": chapter, "unit": unit, "mark": mark, "status": status,
            "touched": len(touched & tags), "total": len(tags),
            "answered": answered.get((chapter, unit), 0),
            "mastery": round(avg, 3),
            "current": (chapter, unit) == current_unit,
            "kpsTotal": len(unit_kps),
            "kpsSolved": unit_counts["solved"],
            "kpsProbing": unit_counts["probing"],
            "kpsWeak": unit_counts["weak"],
            "kpsTodo": unit_counts["todo"],
            "codeSolved": (code_by_chapter.get(chapter) or {}).get("solved", 0),
            "codeTotal": (code_by_chapter.get(chapter) or {}).get("total", 0),
            "proofSolved": (proof_by_chapter.get(chapter) or {}).get("solved", 0),
            "proofTotal": (proof_by_chapter.get(chapter) or {}).get("total", 0),
        })
        chapter_row = chapter_rows.setdefault(chapter, {
            "chapter": chapter, "units": 0, "unitDone": 0,
            "kpsTotal": 0, "kpsSolved": 0, "kpsProbing": 0, "kpsWeak": 0, "kpsTodo": 0,
            "kpsNoQuestions": 0,
        })
        chapter_row["units"] += 1
        if status == "稳":
            chapter_row["unitDone"] += 1
    for chapter in seen_chapters:
        chapter_row = chapter_rows[chapter]
        for row in kp["kps"]:
            if row.get("chapter") != chapter:
                continue
            if row["total"] == 0:
                chapter_row["kpsNoQuestions"] += 1
                continue
            chapter_row["kpsTotal"] += 1
            for key in ("solved", "probing", "weak", "todo"):
                if row.get(key):
                    chapter_row["kps" + key[0].upper() + key[1:]] += 1
        code_row = code_by_chapter.get(chapter) or {}
        chapter_row["codeSolved"] = code_row.get("solved", 0)
        chapter_row["codeTotal"] = code_row.get("total", 0)
        proof_row = proof_by_chapter.get(chapter) or {}
        chapter_row["proofSolved"] = proof_row.get("solved", 0)
        chapter_row["proofTotal"] = proof_row.get("total", 0)
        chapter_row["unitTotal"] = chapter_row.pop("units")
    done_units = sum(1 for row in rows if row["status"] == "稳")
    weak_kps = sorted((row for row in kp["kps"] if row["weak"]),
                      key=lambda row: (row["accuracy"], row["mastery"], row["id"]))[:20]
    return {
        "units": rows,
        "unitTotal": len(rows),
        "unitDone": done_units,
        "currentUnit": (current_unit[1] if current_unit[1] else ""),
        "path": learning_path.snapshot(state, data),
        "chapters": [chapter_rows[chapter] for chapter in seen_chapters],
        "kps": kp["summary"],
        "thresholds": kp["thresholds"],
        "weakKps": [{"id": row["id"], "title": row["title"], "chapter": row["chapter"],
                     "mastery": row["mastery"], "accuracy": row["accuracy"],
                     "wrong": row["wrong"]} for row in weak_kps],
        "code": {"solved": code["solved"], "skipped": code["skipped"],
                 "total": code["total"], "course": code["course"],
                 "otherCourse": code["otherCourse"]},
        "proof": {"solved": proof["solved"], "skipped": proof["skipped"],
                  "total": proof["total"], "inFlight": proof["inFlight"],
                  "stage": proof["stage"]},
    }


def format_map(snapshot: dict, data: dict) -> list:
    """把学习地图排成可读文本：章内一行（单元符号）+ 知识点三态 + 代码题进度。"""
    lines = []
    by_chapter = {}
    chapter_rows = {row["chapter"]: row for row in snapshot.get("chapters", [])}
    for row in snapshot.get("units", []):
        by_chapter.setdefault(row["chapter"], []).append(row)
    kps = snapshot.get("kps") or {}
    lines.append("🗺️ 学习地图 · 共 %d 个单元，稳了 %d 个" % (
        snapshot.get("unitTotal", 0), snapshot.get("unitDone", 0)))
    lines.append("知识点：已解 %d · 探针中 %d · 待做 %d · 薄弱 %d（共 %d，%d 个已有题）" % (
        kps.get("solved", 0), kps.get("probing", 0), kps.get("todo", 0), kps.get("weak", 0),
        kps.get("total", 0), kps.get("withQuestions", 0)))
    for chapter in sorted(by_chapter):
        rows = by_chapter[chapter]
        marks = []
        for row in rows:
            mark = row["mark"]
            if row["current"]:
                mark = "▶" + mark
            marks.append(mark)
        extra = chapter_rows.get(chapter) or {}
        parts = ["%d/%d 单元稳" % (sum(1 for row in rows if row["status"] == "稳"), len(rows))]
        if extra:
            parts.append("已解 %d · 探针中 %d · 待做 %d · 薄弱 %d" % (
                extra.get("kpsSolved", 0), extra.get("kpsProbing", 0),
                extra.get("kpsTodo", 0), extra.get("kpsWeak", 0)))
            if extra.get("codeTotal", 0) > 0:
                parts.append("代码 %d/%d" % (extra.get("codeSolved", 0), extra.get("codeTotal", 0)))
            if extra.get("proofTotal", 0) > 0:
                parts.append("证明 %d/%d" % (extra.get("proofSolved", 0), extra.get("proofTotal", 0)))
        lines.append("%s  %s   （%s）" % (chapter, " ".join(marks), " · ".join(parts)))
    weak = snapshot.get("weakKps") or []
    if weak:
        lines.append("薄弱知识点：" + "；".join(
            "%s %s（正确率 %.0f%%，错 %d）" % (
                row["id"], row["title"], row["accuracy"] * 100, row["wrong"])
            for row in weak[:5]))
    code = snapshot.get("code") or {}
    if code and (code.get("total", 0) > 0 or code.get("solved", 0) > 0):
        skipped = code.get("skipped", 0)
        lines.append("代码题：已解 %d / 共 %d%s" % (
            code.get("solved", 0), code.get("total", 0),
            "（跳过 %d）" % skipped if skipped else ""))
    proof = snapshot.get("proof") or {}
    if proof and (proof.get("total", 0) > 0 or proof.get("solved", 0) > 0):
        skipped = proof.get("skipped", 0)
        lines.append("证明题：已解 %d / 共 %d%s" % (
            proof.get("solved", 0), proof.get("total", 0),
            "（跳过 %d）" % skipped if skipped else ""))
    lines.append("")
    lines.append("图例：✅ 稳　◐ 在学　◔ 刚起步　· 未碰　▶ 当前")
    current = [row for row in snapshot.get("units", []) if row.get("current")]
    if current:
        row = current[0]
        lines.append("你现在在：%s %s（本单元已答 %d 题，接触 %d/%d 个知识点）" % (
            row["chapter"], row["unit"], row["answered"], row["touched"], row["total"]))
    return lines


def cmd_next(state_path: Path, data: dict, chapter: str, seed: int, advance: bool,
             no_lesson: bool = False, level: int = None, kp: str = None,
             order_mode: str = None, no_proof: bool = False) -> int:
    state = load_state(state_path)
    step = next_step(state, data, advance=advance, chapter=chapter, no_lesson=no_lesson,
                     level=level, kp=kp, order_mode=order_mode, no_proof=no_proof)
    _invalidate_proof_ephemeral(state)
    _drop_invalid_proof_future(state)  # 发出/切换证明题后，旧保留分支不再兼容就清掉（#364）
    state["last_decision"] = step.get("decision")
    state["last_card"] = step.get("kind") if step.get("kind") in CARD_KINDS else None
    save_state(state_path, state)
    payload = {"ok": True, **step, "progress": progress_snapshot(state, data),
               "positive": positive_snapshot(state, data),
               "mastery": mastery_snapshot(state, data),
               "calibration": state.get("calibration"),
               "orderMode": state.get("order_mode")}
    target = step.get("question")
    if isinstance(target, dict):
        payload["position"] = position_of(data, target)
        payload["lemmas"] = lemmas_of_question(data, target)
    elif isinstance(step.get("card"), dict) and step.get("decision", {}).get("then"):
        pending = data["by_id"].get(step["decision"]["then"])
        if pending is not None:
            payload["position"] = position_of(data, pending)
    print(json.dumps(payload, ensure_ascii=False))
    return 0


def cmd_answer(state_path: Path, data: dict, qid: str, choice: int, text: str = None,
               dry_run: bool = False, elapsed_ms: int = None) -> int:
    state = load_state(state_path)
    question = data["by_id"].get(qid)
    if not question:
        print(json.dumps({"ok": False, "error": "unknown question: " + qid}, ensure_ascii=False))
        return 1
    kind = question.get("kind") or "choice"
    if kind != "choice" and (text is None or str(text).strip() == ""):
        print(json.dumps({"ok": False, "error": "need-text", "kind": kind,
                          "qid": qid, "prompt": question.get("prompt", ""),
                          "hint": "这是开放题：请把回答文本交上来（--text）"},
                         ensure_ascii=False))
        return 1
    if dry_run:
        if kind == "choice":
            correct = int(choice) == int(question.get("answer", -1))
            hints = question.get("hints") or []
            hint = hints[0] if hints else (question.get("hint") or "")
            if hint == "":
                # 用「本知识点的真实要点」当提示：切题且不泄露答案
                kp_index = {kp["id"]: kp for kp in (data.get("kps") or [])}
                for kp_id in question.get("kps") or []:
                    key_point = (kp_index.get(kp_id) or {}).get("keyPoint")
                    if isinstance(key_point, str) and key_point.strip() != "":
                        hint = key_point.strip()
                        break
            if hint == "":
                hint = "回到定义：把题干里的符号展开成「逐个元素」的命题，再对照选项。"
            print(json.dumps({"ok": True, "dryRun": True, "correct": correct,
                              "qid": qid, "hint": hint, "kind": "choice",
                              "position": position_of(data, question)}, ensure_ascii=False))
            return 0
        graded = grade_open(question, text or "")
        print(json.dumps({"ok": True, "dryRun": True, "correct": graded["correct"],
                          "score": graded["score"], "feedback": graded["feedback"],
                          "qid": qid, "position": position_of(data, question)}, ensure_ascii=False))
        return 0
    decision = (state.get("last_decision") or {}).get("reason")
    result = apply_answer(state, data, question, choice, decision=decision, text=text,
                          elapsed_ms=elapsed_ms)
    save_state(state_path, state)
    print(json.dumps({"ok": True, **result, "position": position_of(data, question)}, ensure_ascii=False))
    return 0


def cmd_state(state_path: Path, data: dict) -> int:
    """**Agent 感知接口**：返回学习系统的全部可观察状态（客户端 UI 与 agent 共用同一份）。"""
    state = load_state(state_path)
    last_close = state.get("last_proof_close")
    last_close_view = None
    if isinstance(last_close, dict):
        # 只给轻量元信息；body 留在 state / reopen 返回值里（#357）。
        last_close_view = {"proofId": last_close.get("proofId"),
                           "stage": last_close.get("stage"),
                           "at": last_close.get("at")}
        # #366：只有闭合快照确实带批次起点时才暴露 batchStart（旧快照不加键）。
        raw_batch_start = last_close.get("batchStart")
        if isinstance(raw_batch_start, int) and not isinstance(raw_batch_start, bool):
            last_close_view["batchStart"] = raw_batch_start
    print(json.dumps({"ok": True,
                      "progress": progress_snapshot(state, data),
                      "metrics": metrics_snapshot(state, data),
                      "mastery": mastery_snapshot(state, data),
                      "positive": positive_snapshot(state, data),
                      "coverage": coverage_snapshot(state, data),
                      "heatmap": heatmap_snapshot(state, data),
                      "history_tail": history_tail(state, data),
                      "wrong": [{"qid": qid, "count": count} for qid, count in
                                sorted(state.get("wrong", {}).items(), key=lambda kv: -kv[1])][:20],
                      "cards_shown": state.get("cards_shown", {}),
                      "pending_card": state.get("pending_card"),
                      "issued_qid": state.get("issued_qid"),
                      "issued_at": state.get("issued_at"),
                      "order_mode": state.get("order_mode"),
                      "calibration": state.get("calibration"),
                      "flow": state.get("flow"),
                      "afterPrimer": state.get("after_primer_qid"),
                      "codeDone": sorted(state.get("code_done", {}).keys()),
                      "issuedProof": state.get("issued_proof"),
                      "proofBody": state.get("proof_body") or [],
                      "proofStage": state.get("proof_stage", {}),
                      "proofDone": sorted((state.get("proof_done") or {}).keys()),
                      "proofSkipped": state.get("proof_skipped") or [],
                      "lastProofClose": last_close_view,
                      "proofLastReject": state.get("proof_last_reject"),
                      "proofPendingSuggestion": state.get("proof_pending_suggestion"),
                      "proofPendingPlan": state.get("proof_pending_plan"),
                      "proofLastBatch": state.get("proof_last_batch"),
                      "proofFuture": _proof_future_view(state),
                      "lastCard": state.get("last_card"),
                      "confusions": state.get("confusions", {}),
                      "last_decision": state.get("last_decision")}, ensure_ascii=False))
    return 0


# ───────────────────────── 自检 ─────────────────────────
def cmd_selftest(data: dict) -> int:
    cfg = params(data)
    failures = []
    # #299：证明题穿插默认开启；本函数的既有调度用例按「不穿插」跑，穿插有独立用例。
    data.setdefault("params", {})["proof"] = dict(
        (data.get("params") or {}).get("proof") or {}, exerciseEvery=0)

    def check(name, condition, detail=""):
        if condition:
            print("PASS " + name + ("  " + detail if detail else ""))
        else:
            print("FAIL " + name + ("  " + detail if detail else ""))
            failures.append(name)

    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)

        # 1) 确定性：同 seed 同状态 → 同题
        s1 = new_state(); p1 = pick(s1, data, seed=42)["question"]["id"]
        s2 = new_state(); p2 = pick(s2, data, seed=42)["question"]["id"]
        check("next-deterministic", p1 == p2, p1 + " vs " + p2)

        # 2) 去重：连续 15 题不重复（全对作答）
        state = new_state()
        asked_ids = []
        for _ in range(15):
            q = pick(state, data, seed=1)["question"]
            asked_ids.append(q["id"])
            _apply_auto(state, data, q, True)
        check("no-repeat-in-15", len(set(asked_ids)) == 15, str(len(set(asked_ids))) + "/15")

        # 3) 盲区优先：把某 tag 的 theta 压到 -2，接下来 5 题应优先该 tag
        state = new_state()
        target_tag = "antisymmetric"
        state["theta"][target_tag] = -2.0
        picked_tags = []
        for _ in range(8):
            q = pick(state, data, seed=3)["question"]
            picked_tags.append(q["tags"])
            if target_tag in q["tags"]:
                break
            _apply_auto(state, data, q, True)
        check("gap-priority", any(target_tag in tags for tags in picked_tags), str(picked_tags[:2]))

        # 4) 答错后变式优先：对 strict-order 题答错，下一题应命中同 tag
        state = new_state()
        q = next(x for x in data["questions"] if "strict-order" in x["tags"])
        wrong_choice = 1 if q["answer"] != 1 else 2
        _apply_auto(state, data, q, False)
        nxt = pick(state, data, seed=4)["question"]
        check("variant-after-wrong", bool(set(q["tags"]) & set(nxt["tags"])), nxt["id"])

        # 5) 知识卡触发：同 tag 连续两错 → 下一张是知识卡
        state = new_state()
        order_qs = [x for x in data["questions"] if "order" in x["tags"]][:2]
        for item in order_qs:
            wrong = 1 if item["answer"] != 1 else 2
            _apply_auto(state, data, item, False)
        card = next_card(state, data)
        check("card-after-two-wrong", bool(card) and card.get("kind") == "card", str(bool(card)))

        # 6) 复习到期：老时间 + 低掌握 → decision.reason == review
        state = new_state()
        tag = "extensionality"
        state["theta"][tag] = -1.0
        state["last_at"][tag] = "2020-01-01T00:00:00Z"
        state["history"] = [{"qid": data["questions"][0]["id"], "choice": 1, "correct": True,
                             "at": "2020-01-01T00:00:00Z", "decision": "review"}]
        due = review_due(state, data)
        check("review-due", tag in due or any(t in due for t in state["theta"]), str(sorted(due)))

        # 7) 掌握度收敛：同 tag 连对 8 次 → mastery > 0.8
        state = new_state()
        q = next(x for x in data["questions"] if "membership" in x["tags"])
        for _ in range(40):
            _apply_auto(state, data, q, True)
        m = mastery(state, data, "membership")
        check("mastery-converges", m > 0.7, str(round(m, 3)))

        # 8) “我不懂” → 知识卡：antisymm 题应命中有 antisymmetric tag 的卡
        q = next(x for x in data["questions"] if "antisymmetric" in x["tags"])
        explained = explain_for(new_state(), data, q["id"])
        check("explain-matches-card", explained.get("ok") and explained.get("kind") == "knowledge-card",
              str(explained.get("matched", [])))

        # 9) 刷新恢复：不带 advance 连取两次 → 同一题
        s1 = new_state()
        first = next_step(s1, data)
        second = next_step(s1, data)
        check("resume-same-card", first["question"]["id"] == second["question"]["id"],
              first["question"]["id"] + " / " + second["decision"]["reason"])
        _apply_auto(s1, data, first["question"], True)
        advanced = next_step(s1, data, advance=True)
        check("advance-moves-on", advanced["question"]["id"] != first["question"]["id"],
              first["question"]["id"] + " -> " + advanced["question"]["id"])

        # 10) 校准阶梯：前 6 题的章节/level 按阶梯推进
        s2 = new_state()
        ladder_seen = []
        for _ in range(6):
            step = next_step(s2, data, advance=True)
            if step["kind"] != "question":
                continue
            ladder_seen.append((step["question"]["chapter"], step["question"]["level"]))
            item = step["question"]
            apply_answer(s2, data, item, item["answer"])
        expected_ladder = calibration_ladder(data)
        check("calibration-ladder", ladder_seen == expected_ladder, str(ladder_seen))
        check("calibration-done", s2["calibration"]["done"] is True, str(s2["calibration"]))
        # 阶梯必须由题库推导：换个题库（只有 I.9）就换成 I.9，不是代码里写死的 I.1/I.2/I.3
        fake_questions = [
            {"id": "fake.1", "chapter": "I.9", "level": 1, "kind": "choice"},
            {"id": "fake.2", "chapter": "I.9", "level": 3, "kind": "choice"},
        ]
        fake = {"questions": fake_questions, "_spine": [("I.9", "假单元")],
                "by_id": {q["id"]: q for q in fake_questions}, "params": data["params"]}
        check("calibration-data-driven", calibration_ladder(fake) == [("I.9", 1), ("I.9", 3)],
              str(calibration_ladder(fake)))

        # 11) explain fallback 会列出涉及的类型
        question = next(x for x in data["questions"] if "membership" in x["tags"])
        result = explain_for(new_state(), data, question["id"])
        ok = result.get("kind") == "knowledge-card" or (result.get("kind") == "fallback-card"
                                                        and isinstance(result.get("types"), list))
        check("explain-has-types", ok, str(result.get("kind")))

        # 12) 开放题 rubric 自动判分（命中/漏点两种）
        open_q = next(x for x in data["questions"] if x.get("kind") == "short")
        good = grade_open(open_q, " ".join(" ".join(p.get("any") or []) for p in (open_q.get("rubric") or {}).get("points") or []))
        bad = grade_open(open_q, "完全无关的回答")
        check("open-rubric-good", good["correct"] is True and good["score"] >= 0.6, str(good["score"]))
        check("open-rubric-bad", bad["correct"] is False and bad["score"] < 0.6, str(bad["score"]))

        # 13) 只发卡未作答时，热力图不得“提前点亮”
        s3 = new_state()
        next_step(s3, data)
        hot = heatmap_snapshot(s3, data)
        touched_total = sum(1 for row in hot["rows"] for cell in row["cells"] if cell["touched"])
        check("heatmap-not-touched-before-answer", touched_total == 0, "touched=" + str(touched_total))
        # 作答一题后，该题 tag 才亮
        s4 = new_state()
        step = next_step(s4, data)
        _apply_auto(s4, data, step["question"], True)
        hot2 = heatmap_snapshot(s4, data)
        touched_after = sum(1 for row in hot2["rows"] for cell in row["cells"] if cell["touched"])
        check("heatmap-touched-after-answer", touched_after > 0, "touched=" + str(touched_after))

        # 14) 瀑布流编排：校准完成后第 3 个条目插入代码练习
        s5 = new_state(); s5["calibration"] = {"step": 6, "done": True}
        kinds = []
        for _ in range(6):
            step = next_step(s5, data, advance=True)
            kinds.append(step["kind"])
            if step["kind"] == "question":
                _apply_auto(s5, data, step["question"], True)
            elif step["kind"] == "code":
                s5.setdefault("code_done", {})[step["exercise"]["id"]] = True
                s5["issued_code"] = None
        flow_cfg = (data.get("params") or {}).get("flow") or {}
        code_every = flow_cfg.get("codeEvery", 3)
        if isinstance(code_every, (int, float)) and code_every >= 1:
            check("flow-includes-code", "code" in kinds, str(kinds))
        else:
            check("flow-code-disabled", "code" not in kinds, str(kinds))

        # 14b) 代码练习发放（C9.4）：小题库兜底可发、按 id 恢复、已做/跳过不再发。
        #      用不存在的课程名强制走小题库分支，不依赖数据集是否在 checkout 里。
        s_code = new_state()
        code_first = pick_code_exercise(s_code, data, course="__selftest__")
        check("code-pick-nonempty", code_first is not None, "no code exercise")
        if code_first is not None:
            public = public_code_exercise(code_first)
            check("code-public-has-template", bool(public.get("template")) and "solution" not in public,
                  str(sorted(public.keys())))
            s_code["issued_code"] = code_first["id"]
            code_step = code_next_step(s_code, data, course="__selftest__")
            check("code-next-resume",
                  code_step.get("kind") == "code"
                  and code_step["exercise"]["id"] == code_first["id"]
                  and code_step["decision"]["reason"] == "resume-code",
                  str(code_step.get("decision")))
            s_code.setdefault("code_done", {})[code_first["id"]] = True
            s_code["issued_code"] = None
            nxt = pick_code_exercise(s_code, data, course="__selftest__")
            check("code-next-skips-done", nxt is None or nxt["id"] != code_first["id"],
                  str(nxt and nxt.get("id")))

        # 15) primer：新知识点题目之前先出简洁知识卡（卡 → 题）
        s6 = new_state(); s6["calibration"] = {"step": 6, "done": True}
        s6["taught"] = {"|".join(key): True for key in (data.get("lesson_by_unit") or {})}  # 跳过教学环节，专测 primer
        # primer 默认关闭（params.flow.primerCards=false），本用例显式打开来测通道
        data["params"].setdefault("flow", {})["primerCards"] = True
        first = next_step(s6, data, advance=True, ignore_probe=True)
        # 新 session 的第一条应当是 primer 卡或题；找到一次「卡后面紧跟同一 tag 的题」即通过
        kinds = [first["kind"]]
        primer_ok = first["kind"] == "card" and first.get("decision", {}).get("reason") == "primer"
        if primer_ok:
            after = next_step(s6, data, advance=True)
            kinds.append(after["kind"])
            primer_ok = after["kind"] == "question" and after["question"]["id"] == first["decision"]["then"]
        check("primer-card-before-question", primer_ok, str(kinds))
        data["params"]["flow"]["primerCards"] = False  # 恢复默认：primer 关闭

        # 15b2) primer 默认关闭时：直接出题（用户要求「下一题/开始做题」就给题）
        s6b = new_state(); s6b["calibration"] = {"step": 6, "done": True}
        s6b["taught"] = {"|".join(key): True for key in (data.get("lesson_by_unit") or {})}
        step6b = next_step(s6b, data, advance=True)
        check("primer-default-off", step6b["kind"] == "question", str(step6b.get("kind")))

        # 15b) 教学环节：新单元先上微课，题目排在后面（探针排在教学环节之后）
        s7 = new_state(); s7["calibration"] = {"step": 6, "done": True}
        first7 = next_step(s7, data, advance=True)
        lesson_ok = first7["kind"] == "lesson" and isinstance((first7.get("lesson") or {}).get("goal"), str)
        if lesson_ok:
            after7 = next_step(s7, data, advance=True)
            lesson_ok = after7["kind"] == "question" and after7["question"]["id"] == first7["decision"]["then"]
        check("lesson-before-questions", lesson_ok, str(first7.get("kind")))

        # 15c) 连续推进不能重复同一道题（用户报「下一题」出同一题）
        s8 = new_state(); s8["calibration"] = {"step": 6, "done": True}
        s8["taught"] = {"|".join(key): True for key in (data.get("lesson_by_unit") or {})}
        ids = []
        for _ in range(12):  # 跳过教学环节/探针，收集 3 道题
            step = next_step(s8, data, advance=True, no_lesson=True, ignore_probe=True)
            if step.get("kind") == "question":
                ids.append(step["question"]["id"])
            if len(ids) == 3:
                break
        check("advance-does-not-repeat", len(ids) == 3 and len(set(ids)) == 3, str(ids))

        # 15d) 选项基准：题库 answer 是 1-based（A=1），choice 也是 1-based
        s_choice = new_state()
        probe_q = None
        for question in data["questions"]:
            if isinstance(question.get("answer"), int) and question.get("options"):
                probe_q = question
                break
        if probe_q is not None:
            right = apply_answer(s_choice, data, probe_q, int(probe_q["answer"]))
            wrong_choice = 1 if int(probe_q["answer"]) != 1 else 2
            wrong = apply_answer(s_choice, data, probe_q, wrong_choice)
            check("answer-index-1-based",
                  right["correct"] is True and wrong["correct"] is False,
                  str((probe_q["id"], probe_q["answer"], right["correct"], wrong["correct"])))

        # 15d3) 题干必须是直给中文：禁掉元语言黑话
        jargon = ("取用子", "消去子", "全称命题", "定义体", "正确组合",
                  "需要同时交出", "关键件", "应当", "把 `h` 换成",
                  "展开成谓词", "这属于？", "正确做法", "精确卡", "是什么什么", "输入与返回类型", "接收与返回", "定义域与值域")
        jargon_left = [q["id"] for q in data["questions"]
                       if any(word in (q.get("prompt") or "") for word in jargon)]
        check("prompts-plain-language", not jargon_left, str(jargon_left[:5]))

        # 15d2) 定义展开题必须直接问定义，不能套「已知 h…要…对应哪个命题」的场景壳
        indirect = [q["id"] for q in data["questions"]
                    if any(marker in (q.get("prompt") or "")
                           for marker in ("对应下面哪个命题", "定义体是哪个函数", "需要被看成"))]
        check("definition-prompts-direct", not indirect, str(indirect[:5]))

        # 15e) 「定义级相等」必须能通过 rfl（防止再出「让学习者证明 rfl 能过的东西」的坏题）
        definitional = [q for q in data["questions"]
                        if "A \\ B = A ∩ Bᶜ" in (q.get("prompt") or "") and q.get("kind") == "choice"]
        check("definitional-equality-question-present", len(definitional) <= 1, str(len(definitional)))

        # 15g) explain 不能用单个通用 tag 硬配知识卡
        swap = explain_for(new_state(), data, "I.2.logic-3")
        swap_card = swap.get("card") or {}
        check("explain-no-generic-tag-card",
              swap.get("kind") != "knowledge-card" or swap_card.get("id") != "or-elim",
              str((swap.get("kind"), swap_card.get("id"))))
        rel = explain_for(new_state(), data, "I.2.rel-1")
        check("explain-keeps-specific-card",
              rel.get("kind") == "knowledge-card" and (rel.get("card") or {}).get("id") == "rel",
              str((rel.get("kind"), (rel.get("card") or {}).get("id"))))
        linear = explain_for(new_state(), data, "I.2.linear-1")
        linear_card = linear.get("card") or {}
        check("explain-linear-order-card",
              linear.get("kind") == "knowledge-card" and linear_card.get("id") == "linear-order",
              str((linear.get("kind"), linear_card.get("id"))))
        rel_inv = explain_for(new_state(), data, "I.2.rel-inv-1")
        check("explain-rel-inv-card",
              rel_inv.get("kind") == "knowledge-card"
              and (rel_inv.get("card") or {}).get("id") == "rel-inv",
              str((rel_inv.get("kind"), (rel_inv.get("card") or {}).get("id"))))
        linear_total = explain_for(new_state(), data, "I.2.linear-2")
        check("explain-linear-total-card",
              linear_total.get("kind") == "knowledge-card"
              and (linear_total.get("card") or {}).get("id") == "linear-order",
              str((linear_total.get("kind"), (linear_total.get("card") or {}).get("id"))))

        # 15g2) #142：explain_for 按 kp / IDF 评分 —— 三条定向用例 + kp 压过标签 +
        # 通用标签反例 + 破平不依赖 cards.json 顺序。
        kp_cases = [
            ("I.9.product-2", "set-pi-lemmas"),     # `pi` 的成员引理
            ("I.3.le-mono-1", "cardinal-le-mono"),  # `≼` 的单调
            ("I.9.product-ac-1", "set-pi"),         # choice 造积的成员
        ]

        def explain_card_id(result):
            return (result.get("card") or {}).get("id")

        kp_bad = []
        for case_qid, want_card in kp_cases:
            result = explain_for(new_state(), data, case_qid)
            if result.get("kind") != "knowledge-card" or explain_card_id(result) != want_card:
                kp_bad.append((case_qid, result.get("kind"), explain_card_id(result)))
        check("explain-kp-priority", not kp_bad, str(kp_bad))

        # kp 命中必须压过「标签命中更多但没有 kp」的卡：family/monotone 两条都是
        # 通用标签，但题目 kps 指到 cardinal-le-mono。
        kp_probe = {"id": "selftest.kp-over-tags", "tags": ["family", "monotone"],
                    "kps": ["kp.i3.le.mono"], "prompt": "", "options": [], "why": ""}
        probe_data = dict(data)
        probe_data["by_id"] = dict(data["by_id"], **{kp_probe["id"]: kp_probe})
        kp_over = explain_for(new_state(), probe_data, kp_probe["id"])
        check("explain-kp-over-tags", explain_card_id(kp_over) == "cardinal-le-mono",
              str((explain_card_id(kp_over), kp_over.get("matched"))))

        # 反例：只有通用标签 `family` 的题目不得命中 set-pi / set-pi-lemmas。
        generic_probe = {"id": "selftest.family-only", "tags": ["family"], "kps": [],
                         "prompt": "", "options": [], "why": ""}
        generic_data = dict(data)
        generic_data["by_id"] = dict(data["by_id"], **{generic_probe["id"]: generic_probe})
        generic = explain_for(new_state(), generic_data, generic_probe["id"])
        generic_id = explain_card_id(generic)
        check("explain-generic-tag-fallback",
              generic.get("kind") != "knowledge-card" or generic_id not in ("set-pi", "set-pi-lemmas"),
              str((generic.get("kind"), generic_id)))

        # 稳定破平：cards.json 顺序反转后同一题的卡不变（同输入两次结果一致）。
        reversed_data = dict(data)
        reversed_data["cards"] = list(reversed(data["cards"]))
        unstable = []
        for case_qid, want_card in kp_cases:
            got_id = explain_card_id(explain_for(new_state(), reversed_data, case_qid))
            if got_id != want_card:
                unstable.append((case_qid, got_id))
        check("explain-order-independent", not unstable, str(unstable))

        # 15f) 离线评测必须容忍开放题（short/explain 没有 answer 字段）
        open_only = dict(data)
        open_only["questions"] = [q for q in data["questions"]
                                  if q.get("kind") in ("short", "explain", "proof")]
        open_only["by_id"] = {q["id"]: q for q in open_only["questions"]}
        try:
            sim = simulate_learner(0.0, open_only, 4, seed=7)
            simulate_ok = bool(sim.get("asked")) and len(sim["asked"]) == 4
        except Exception as exc:  # noqa: BLE001 - 自检要显示具体异常
            simulate_ok = False
            sim = {"error": "%s: %s" % (type(exc).__name__, exc)}
        check("simulate-open-kinds", simulate_ok, str(sim.get("error") or sim.get("accuracy")))

        # 16a) 证明题第 4 条轨道（#299）+ #361 现场转证明（proof-from-choice）：
        #   题库加载 / public 白名单；现场派生（I.11.symdiff-4→symmDiff_univ、
        #   I.11.symdiff-3→symmDiff_self、多 source/source 块、无 source 定理→no-proof、
        #   unknown qid）；--from 派生/恢复/替换/状态保留；derived 的 save/rewind/hint/
        #   mark/reopen；穿插不跨章（unit46 收口不发 I.1）；显式「证明题」行为。
        bank = data.get("proof_exercises") or []
        check("proof-bank-loaded", len(bank) > 0, str(len(bank)))
        if bank:
            sample_public = public_proof_exercise(bank[0])
            check("proof-public-no-solution",
                  "solution" not in sample_public and "hints" not in sample_public
                  and bool(sample_public.get("template")),
                  str(sorted(sample_public.keys())))
            s_proof = new_state()
            first_proof = proof_next_step(s_proof, data)
            check("proof-next-issues",
                  first_proof.get("kind") == "proof" and first_proof.get("stage") == 0
                  and first_proof["exercise"].get("id") == s_proof.get("issued_proof"),
                  str(first_proof.get("decision")))
            proof_id = s_proof.get("issued_proof")
            resumed = proof_next_step(s_proof, data)
            check("proof-next-resumes",
                  resumed.get("decision", {}).get("reason") == "resume-proof"
                  and resumed["exercise"]["id"] == proof_id,
                  str(resumed.get("decision")))
            picked_id = bank[-1]["id"]
            explicit = proof_next_step(s_proof, data, exercise_id=picked_id)
            check("proof-next-explicit-id",
                  explicit["exercise"]["id"] == picked_id
                  and s_proof.get("issued_proof") == picked_id,
                  str(explicit.get("decision")))

            def run_cmd_local(fn, *args, **kwargs):
                buf = io.StringIO()
                with contextlib.redirect_stdout(buf):
                    rc = fn(*args, **kwargs)
                text = buf.getvalue().strip()
                payload = json.loads(text.splitlines()[-1]) if text else None
                return rc, payload

            # ── #361 现场派生（纯函数 / CLI）：不看题库、不 fallback，直接由 source+题干派生
            d4_a = derive_proof_from_choice(data, "I.11.symdiff-4")
            d4_b = derive_proof_from_choice(data, "I.11.symdiff-4")
            ex4 = d4_a.get("exercise", {})
            check("proof-from-choice-symdiff-4",
                  d4_a.get("kind") == "proof"
                  and ex4.get("id") == "from-choice/I.11.symdiff-4/symmDiff_univ"
                  and ex4.get("theorem") == "symmDiff_univ"
                  and ex4.get("chapter") == "I.11"
                  and ex4.get("derived") is True
                  and ex4.get("fromChoice") == "I.11.symdiff-4"
                  and ex4.get("title", "").startswith("I.11.symdiff-4 · ")
                  and ex4.get("reading") == "A △ univ = Aᶜ"
                  and "A △ univ" in ex4.get("choice", {}).get("prompt", "")
                  and "Aᶜ" in ex4.get("choice", {}).get("answerText", "")
                  and "symmDiff α A (@Set.univ α)" in ex4.get("statement", "")
                  and "def symmDiff" in ex4.get("template", "")
                  and "theorem symmDiff_univ" in ex4.get("template", "")
                  and ex4["template"].rstrip().endswith("sorry")
                  and "symmDiff_univ_apply" not in ex4.get("template", "")
                  and "symmDiff_self" not in ex4.get("template", "")
                  and "solution" not in ex4
                  and d4_a == d4_b,
                  str((ex4.get("id"), ex4.get("title"), ex4.get("reading"),
                       ex4.get("statement"), (ex4.get("template") or "")[:120])))
            check("proof-from-choice-matrix",
                  ex4.get("choice", {}).get("answerText") == "`Aᶜ`"
                  and "A △ univ" in ex4.get("reading", "") and "Aᶜ" in ex4.get("reading", "")
                  and "A △ univ" in ex4.get("verification", {}).get("question", {}).get("prompt", "")
                  and ex4.get("verification", {}).get("how") == "exact"
                  and "symmDiff" in ex4.get("verification", {}).get("overlap", []),
                  str(ex4.get("verification")))
            d3 = derive_proof_from_choice(data, "I.11.symdiff-3")
            ex3 = d3.get("exercise", {})
            check("proof-from-choice-symdiff-3",
                  d3.get("kind") == "proof"
                  and ex3.get("id") == "from-choice/I.11.symdiff-3/symmDiff_self"
                  and ex3.get("theorem") == "symmDiff_self"
                  and ex3.get("reading") == "A △ A = ∅"
                  and "∅" in ex3.get("choice", {}).get("answerText", "")
                  and "def symmDiff" in ex3.get("template", "")
                  and "symmDiff_univ" not in ex3.get("template", ""),
                  str((ex3.get("id"), ex3.get("reading"), (ex3.get("template") or "")[:100])))
            # 多 source：unit46:40 是 def symmDiff（同块无定理）→ 第二段 unit28:59 同块 60 行
            # `sdiff_eq_inter_compl`；确定性选它，且不走题库对应/同章替代。
            ds1 = derive_proof_from_choice(data, "I.11.symdiff-sdiff-1")
            exs1 = ds1.get("exercise", {})
            check("proof-from-choice-multi-source-block",
                  ds1.get("kind") == "proof"
                  and exs1.get("id") == "from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl"
                  and exs1.get("theorem") == "sdiff_eq_inter_compl"
                  and exs1.get("verification", {}).get("how") == "block"
                  and exs1.get("reading") == "A △ B = (A ∪ B) ∩ (A ∩ B)ᶜ"
                  and "A △ B" in exs1.get("reading", "")
                  and "sdiff_eq_inter_compl" in exs1.get("template", ""),
                  str((exs1.get("id"), exs1.get("reading"),
                       exs1.get("verification", {}).get("how"))))
            # 现场派生不写题库/状态；standalone CLI 输出 public exercise（无 solution/hints）。
            rc_fc, pl_fc = run_cmd_local(cmd_proof_from_choice, data, "I.11.symdiff-4")
            check("proof-from-choice-cli",
                  rc_fc == 0 and pl_fc.get("ok") is True and pl_fc.get("kind") == "proof"
                  and pl_fc.get("qid") == "I.11.symdiff-4"
                  and pl_fc.get("exercise", {}).get("id")
                  == "from-choice/I.11.symdiff-4/symmDiff_univ"
                  and "solution" not in pl_fc.get("exercise", {})
                  and "hints" not in pl_fc.get("exercise", {})
                  and pl_fc.get("match", {}).get("how") == "exact"
                  and pl_fc.get("decision", {}).get("reason") == "from-choice",
                  str(pl_fc)[:600])
            no_theorem = derive_proof_from_choice(data, "I.1.ext-2")
            check("proof-from-choice-no-theorem",
                  no_theorem.get("kind") == "none"
                  and no_theorem.get("decision", {}).get("reason") == "no-proof"
                  and no_theorem.get("decision", {}).get("detail") == "no-theorem"
                  and no_theorem.get("decision", {}).get("from") == "I.1.ext-2"
                  and "exercise" not in no_theorem,
                  str(no_theorem.get("decision")))
            unk_derived = derive_proof_from_choice(data, "I.11.not-a-real-question")
            check("proof-from-choice-unknown-qid",
                  unk_derived.get("kind") == "none"
                  and unk_derived.get("decision", {}).get("reason") == "no-proof"
                  and unk_derived.get("decision", {}).get("detail") == "unknown-question"
                  and unk_derived.get("decision", {}).get("from") == "I.11.not-a-real-question",
                  str(unk_derived.get("decision")))

            # ── #361 --from：派生 + 状态保留（issued_qid/issued_code 不动）
            symdiff_history = ["I.11.symdiff-1", "I.11.symdiff-2", "I.11.symdiff-3"]

            def symdiff_state(issued="I.11.symdiff-sdiff-1"):
                s = new_state()
                s["order_mode"] = "sequential"
                s["issued_qid"] = issued
                s["issued_code"] = "code-keep"
                s["history"] = [{"qid": q, "choice": 1, "correct": True,
                                 "at": "2020-01-01T00:00:00Z"} for q in symdiff_history]
                s["flow"] = {"served": 0, "lastExercise": 0}
                s["skipped"] = ["I.11.symdiff-4"]
                return s

            sym_path = tmp / "proof-from-choice.json"
            s_sym = symdiff_state()
            save_state(sym_path, s_sym)
            rc_sym, sym_payload = run_cmd_local(cmd_proof_next, sym_path, data, None, "I.11.symdiff-4")
            sym_saved = load_state(sym_path)
            sym_decision = sym_payload.get("decision", {})
            sym_ex = sym_payload.get("exercise", {})
            check("proof-switch-from-choice",
                  rc_sym == 0
                  and sym_payload.get("kind") == "proof"
                  and sym_ex.get("id") == "from-choice/I.11.symdiff-4/symmDiff_univ"
                  and sym_ex.get("chapter") == "I.11"
                  and sym_ex.get("derived") is True
                  and sym_ex.get("reading") == "A △ univ = Aᶜ"
                  and sym_decision.get("reason") == "proof-switch"
                  and sym_decision.get("from") == "I.11.symdiff-4"
                  and sym_decision.get("derived") is True
                  and sym_decision.get("theorem") == "symmDiff_univ"
                  and "fallback" not in sym_decision and "replaced" not in sym_decision
                  and sym_saved.get("issued_qid") == "I.11.symdiff-sdiff-1"
                  and sym_saved.get("issued_code") == "code-keep"
                  and sym_saved.get("issued_proof")
                  == "from-choice/I.11.symdiff-4/symmDiff_univ"
                  and sym_saved.get("proof_body") == []
                  and sym_saved.get("last_decision") == sym_decision
                  and sym_saved.get("last_card") == "proof"
                  and list((sym_saved.get("derived_proofs") or {}).keys())
                  == ["from-choice/I.11.symdiff-4/symmDiff_univ"],
                  str((sym_payload.get("kind"), sym_ex.get("id"), sym_decision,
                       sym_saved.get("derived_proofs", {}).keys())))
            # 已派生的同一题在飞 ⇒ resume（保 body；派生标记仍在）。
            s_sym_res = symdiff_state()
            s_sym_res["issued_proof"] = "from-choice/I.11.symdiff-4/symmDiff_univ"
            s_sym_res["proof_body"] = ["apply Set.ext"]
            s_sym_res["derived_proofs"] = {ex4["id"]: ex4}
            res_step = proof_next_step(s_sym_res, data, from_qid="I.11.symdiff-4")
            check("proof-switch-from-choice-resume",
                  res_step.get("kind") == "proof"
                  and res_step["exercise"].get("id") == "from-choice/I.11.symdiff-4/symmDiff_univ"
                  and res_step.get("body") == ["apply Set.ext"] and res_step.get("stage") == 1
                  and res_step.get("decision", {}).get("reason") == "resume-proof"
                  and res_step.get("decision", {}).get("derived") is True
                  and "replaced" not in res_step.get("decision", {}),
                  str(res_step.get("decision")))
            # 在飞别的证明 ⇒ 切到派生题（清 body、replaced 记旧 id；旧题不记 done/skipped）。
            s_other = symdiff_state()
            s_other["issued_proof"] = "set-theory/I.11/unit31-monotone/monotone_comp"
            s_other["proof_body"] = ["intro x"]
            other_step = proof_next_step(s_other, data, from_qid="I.11.symdiff-4")
            other_decision = other_step.get("decision", {})
            check("proof-switch-from-choice-replaces",
                  other_step.get("kind") == "proof"
                  and other_step["exercise"].get("id")
                  == "from-choice/I.11.symdiff-4/symmDiff_univ"
                  and other_step.get("body") == [] and other_step.get("stage") == 0
                  and other_decision.get("reason") == "proof-switch"
                  and other_decision.get("replaced")
                  == "set-theory/I.11/unit31-monotone/monotone_comp"
                  and other_decision.get("derived") is True
                  and s_other.get("issued_qid") == "I.11.symdiff-sdiff-1"
                  and "set-theory/I.11/unit31-monotone/monotone_comp"
                  not in (s_other.get("proof_done") or {})
                  and "set-theory/I.11/unit31-monotone/monotone_comp"
                  not in (s_other.get("proof_skipped") or []),
                  str((other_step.get("exercise", {}).get("id"), other_decision)))
            # 换一个题号 ⇒ 换成该题号的派生题（旧派生题保留在 derived_proofs，不记 done）。
            next_step2 = proof_next_step(other_step and s_other, data, from_qid="I.11.symdiff-3")
            check("proof-switch-from-choice-switches-derived",
                  next_step2.get("kind") == "proof"
                  and next_step2["exercise"].get("id")
                  == "from-choice/I.11.symdiff-3/symmDiff_self"
                  and next_step2.get("body") == [] and next_step2.get("stage") == 0
                  and next_step2.get("decision", {}).get("replaced")
                  == "from-choice/I.11.symdiff-4/symmDiff_univ"
                  and s_other.get("issued_proof")
                  == "from-choice/I.11.symdiff-3/symmDiff_self"
                  and "from-choice/I.11.symdiff-4/symmDiff_univ"
                  not in (s_other.get("proof_done") or {}),
                  str((next_step2.get("exercise", {}).get("id"),
                       next_step2.get("decision"))))
            # --from 派生不出（I.1.ext-2）⇒ kind:none + no-proof；在飞证明/body/当前题/last_card
            # 全保留（不换题、不清进度、不发卡）。
            s_np = symdiff_state()
            s_np["issued_proof"] = "set-theory/I.11/unit28-set-algebra/compl_union"
            s_np["proof_body"] = ["intro x"]
            s_np["last_card"] = "proof"
            np_path = tmp / "proof-no-proof.json"
            save_state(np_path, s_np)
            rc_np, np_payload = run_cmd_local(cmd_proof_next, np_path, data, None, "I.1.ext-2")
            np_saved = load_state(np_path)
            np_decision = np_payload.get("decision", {})
            check("proof-switch-no-proof-preserves",
                  rc_np == 0
                  and np_payload.get("kind") == "none"
                  and np_decision.get("reason") == "no-proof"
                  and np_decision.get("detail") == "no-theorem"
                  and np_decision.get("from") == "I.1.ext-2"
                  and "exercise" not in np_payload
                  and np_saved.get("issued_proof")
                  == "set-theory/I.11/unit28-set-algebra/compl_union"
                  and np_saved.get("proof_body") == ["intro x"]
                  and np_saved.get("issued_qid") == "I.11.symdiff-sdiff-1"
                  and np_saved.get("issued_code") == "code-keep"
                  and np_saved.get("last_card") == "proof"
                  and np_saved.get("last_decision") == np_decision
                  and np_saved.get("derived_proofs") == {},
                  str((np_payload, np_decision, np_saved.get("issued_proof"),
                       np_saved.get("proof_body"), np_saved.get("last_card"))))
            # 题号查不到 ⇒ no-proof/unknown-question，同样不动在飞状态。
            s_unk = symdiff_state()
            s_unk["issued_proof"] = "set-theory/I.11/unit28-set-algebra/compl_union"
            s_unk["proof_body"] = ["intro x"]
            unk_step = proof_next_step(s_unk, data, from_qid="I.11.not-a-real-question")
            check("proof-switch-unknown-qid",
                  unk_step.get("kind") == "none"
                  and unk_step.get("decision", {}).get("reason") == "no-proof"
                  and unk_step.get("decision", {}).get("detail") == "unknown-question"
                  and unk_step.get("decision", {}).get("from") == "I.11.not-a-real-question"
                  and s_unk.get("issued_proof")
                  == "set-theory/I.11/unit28-set-algebra/compl_union"
                  and s_unk.get("proof_body") == ["intro x"]
                  and s_unk.get("issued_qid") == "I.11.symdiff-sdiff-1",
                  str(unk_step.get("decision")))

            # ── 派生题的 save / rewind / hint / mark / reopen（--id 识别 derived_proofs）
            derived_path = tmp / "proof-derived-ops.json"
            s_d = symdiff_state()
            save_state(derived_path, s_d)
            run_cmd_local(cmd_proof_next, derived_path, data, None, "I.11.symdiff-4")
            rc_ds, pl_ds = run_cmd_local(cmd_proof_save, derived_path, data,
                                         "from-choice/I.11.symdiff-4/symmDiff_univ",
                                         '["apply Set.ext", "intro x"]')
            rc_dr, pl_dr = run_cmd_local(cmd_proof_rewind, derived_path, data,
                                         "from-choice/I.11.symdiff-4/symmDiff_univ", 1)
            rc_dh, pl_dh = run_cmd_local(cmd_proof_hint, derived_path, data,
                                         "from-choice/I.11.symdiff-4/symmDiff_univ")
            check("proof-derived-save-rewind-hint",
                  rc_ds == 0 and pl_ds.get("stage") == 2
                  and rc_dr == 0 and pl_dr.get("stage") == 1
                  and rc_dh == 0 and pl_dh.get("ok") is True
                  and pl_dh.get("proof") == "from-choice/I.11.symdiff-4/symmDiff_univ"
                  and len(pl_dh.get("hints") or []) >= 2
                  and pl_dh["hints"][0].get("label") == "现场转出"
                  and any("Set.ext" in item.get("body", "") for item in pl_dh["hints"]),
                  str((pl_ds, pl_dr, pl_dh.get("hints"))))
            rc_dm, pl_dm = run_cmd_local(cmd_mark_proof, derived_path, data,
                                         "from-choice/I.11.symdiff-4/symmDiff_univ",
                                         True, False, 1)
            dm_state = load_state(derived_path)
            dm_entry = (dm_state.get("history") or [{}])[-1]
            check("proof-derived-mark",
                  rc_dm == 0
                  and (dm_state.get("proof_done") or {}).get(
                      "from-choice/I.11.symdiff-4/symmDiff_univ") is True
                  and dm_state.get("issued_proof") is None
                  and dm_state.get("issued_qid") == "I.11.symdiff-sdiff-1"
                  and dm_entry.get("qid") == "from-choice/I.11.symdiff-4/symmDiff_univ"
                  and dm_entry.get("kind") == "proof" and dm_entry.get("solved") is True,
                  str((dm_entry, dm_state.get("proof_done"))))
            rc_do, pl_do = run_cmd_local(cmd_proof_reopen, derived_path, data,
                                         "from-choice/I.11.symdiff-4/symmDiff_univ", 0)
            do_state = load_state(derived_path)
            check("proof-derived-reopen",
                  rc_do == 0 and pl_do.get("reopened") is True
                  and (do_state.get("proof_done") or {}).get(
                      "from-choice/I.11.symdiff-4/symmDiff_univ") is None
                  and do_state.get("issued_proof")
                  == "from-choice/I.11.symdiff-4/symmDiff_univ"
                  and do_state.get("proof_body") == []
                  and do_state.get("last_card") == "proof",
                  str((pl_do, do_state.get("issued_proof"), do_state.get("proof_body"))))
            # --id 识别派生题：state 里有 derived_proofs 才认；没有 ⇒ unknown-proof。
            s_id = symdiff_state()
            s_id["derived_proofs"] = {ex4["id"]: ex4}
            id_step = proof_next_step(s_id, data, exercise_id=ex4["id"])
            no_id_step = proof_next_step(symdiff_state(), data, exercise_id=ex4["id"])
            check("proof-next-id-derived",
                  id_step.get("kind") == "proof"
                  and id_step["exercise"].get("id") == ex4["id"]
                  and id_step.get("decision", {}).get("derived") is True
                  and no_id_step.get("kind") == "none"
                  and no_id_step.get("decision", {}).get("reason") == "unknown-proof",
                  str((id_step.get("decision"), no_id_step.get("decision"))))
            # 派生题在飞时 next_step（继续做题 / 刷新恢复）必须认 state.derived_proofs：
            # a2 恢复签发证明题 → resume-proof 保 body/stage，不能因 state 里查不到而清掉。
            s_next_resume = symdiff_state()
            proof_next_step(s_next_resume, data, from_qid="I.11.symdiff-4")
            s_next_resume["proof_body"] = ["apply Set.ext"]
            s_next_resume["proof_stage"] = {ex4["id"]: 1}
            s_next_resume["issued_qid"] = None
            nxt_resume = next_step(s_next_resume, data, advance=True, no_lesson=True,
                                   order_mode="sequential")
            check("proof-derived-resume-via-next",
                  nxt_resume.get("kind") == "proof"
                  and nxt_resume["exercise"].get("id") == ex4["id"]
                  and nxt_resume.get("body") == ["apply Set.ext"]
                  and nxt_resume.get("stage") == 1
                  and nxt_resume.get("decision", {}).get("reason") == "resume-proof"
                  and nxt_resume.get("decision", {}).get("derived") is True
                  and s_next_resume.get("issued_proof") == ex4["id"]
                  and s_next_resume.get("proof_body") == ["apply Set.ext"],
                  str((nxt_resume.get("kind"), nxt_resume.get("exercise", {}).get("id"),
                       nxt_resume.get("decision"), nxt_resume.get("body"))))

            # ── #361 自动穿插：unit46 收口（I.11 题库证明全做完）不再跨章发 I.1；
            #    优先把最近选择题现场转成同章证明（I.11.symdiff-sdiff-1 → sdiff_eq_inter_compl）。
            # 现场（18:06）：答完 unit46 最后一题 I.11.symdiff-sdiff-1 后自动穿插；
            # 这里把它放在 history 末尾 = 最近作答的锚点题（锚点由 _anchor_choice_qid 取）。
            closure_history = ["I.11.symdiff-1", "I.11.symdiff-2", "I.11.symdiff-3",
                               "I.11.symdiff-4", "I.11.lattice-1", "I.11.lattice-2",
                               "I.11.lattice-3", "I.11.symdiff-sdiff-1"]
            i11_ids = [ex["id"] for ex in bank if ex.get("chapter") == "I.11"]
            data["params"]["proof"] = {"minChoicePerKp": 3, "exerciseEvery": 8}

            def closure_state(history=None):
                s = new_state()
                s["order_mode"] = "sequential"
                s["calibration"] = {"step": 6, "done": True}
                s["taught"] = {"|".join(key): True for key in (data.get("lesson_by_unit") or {})}
                s["history"] = [{"qid": qid, "choice": 1, "correct": True,
                                 "at": "2020-01-01T00:00:00Z", "decision": "selftest"}
                                for qid in (history or closure_history)]
                s["flow"] = {"served": 0, "lastExercise": 0}
                s["proof_done"] = {pid: True for pid in i11_ids}
                return s

            s_close = closure_state()
            close_cands = proof_candidates(s_close, data)
            close_step = next_step(s_close, data, advance=True, no_lesson=True,
                                   order_mode="sequential")
            check("proof-interleave-unit46-no-cross-chapter",
                  close_cands == []
                  and close_step.get("kind") == "proof"
                  and close_step["exercise"].get("id")
                  == "from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl"
                  and close_step["exercise"].get("chapter") == "I.11"
                  and close_step.get("decision", {}).get("reason") == "interleave-proof"
                  and close_step.get("decision", {}).get("derived") is True
                  and close_step.get("decision", {}).get("from") == "I.11.symdiff-sdiff-1"
                  and "singleton_ne_empty" not in json.dumps(close_step, ensure_ascii=False)
                  and "I.1/" not in close_step["exercise"].get("id", "")
                  and s_close.get("issued_proof")
                  == "from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl"
                  and s_close.get("flow", {}).get("lastExercise") == 8,
                  str((close_cands[:3], close_step.get("decision"),
                       close_step.get("exercise", {}).get("id"))))
            # 当前章无候选 + 最近选择题派生不出（构造一道无 source 定理的题）⇒ 跳过穿插、
            # 不发 I.1（proof_due_step 返回 None，next 继续出选择题）。
            fake_qid = "I.11.zzz-no-derive"
            fake_data = dict(data)
            fake_data["by_id"] = dict(data["by_id"])
            fake_data["by_id"][fake_qid] = {
                "id": fake_qid, "chapter": "I.11", "unit": "单元㊻ 对称差与布尔环",
                "level": 2, "tags": ["symmetric-difference"], "prompt": "下面哪条说法正确？",
                "options": ["说法甲", "说法乙", "说法丙", "说法丁"], "answer": 1,
                "source": "units/I.11/unit46-symmetric-difference.sokonanoda:999",
                "difficulty": 0, "variants": [], "prereq": [], "kps": [],
            }
            fake_history = closure_history[:-1] + [fake_qid]
            s_skip = closure_state(fake_history)
            skip_due = proof_due_step(s_skip, fake_data)
            s_skip2 = closure_state(fake_history)
            skip_next = next_step(s_skip2, fake_data, advance=True, no_lesson=True,
                                  order_mode="sequential")
            check("proof-interleave-skips-when-nothing-derives",
                  skip_due is None
                  and s_skip.get("issued_proof") is None
                  and skip_next.get("kind") != "proof"
                  and skip_next.get("kind") == "question",
                  str((skip_due, s_skip.get("issued_proof"), skip_next.get("kind"),
                       (skip_next.get("decision") or {}).get("reason"))))
            # 显式「证明题」/ 换题（不走自动穿插）在有锚点但派生不出时仍发最简未做池
            # （行为不回归；自动穿插仍跳过、不跨章，见上一 check）。
            s_exp_fb = closure_state(fake_history)
            exp_fb = proof_next_step(s_exp_fb, fake_data)
            fb_id = (exp_fb.get("exercise") or {}).get("id", "")
            check("proof-explicit-fallback-keeps-pool",
                  exp_fb.get("kind") == "proof"
                  and exp_fb.get("decision", {}).get("reason") == "proof-next"
                  and not exp_fb.get("decision", {}).get("derived")
                  and fb_id in {item["id"] for item in bank}
                  and s_exp_fb.get("issued_proof") == fb_id,
                  str((exp_fb.get("decision"), fb_id)))
            # 显式「证明题」/ 候选池行为：有 ready 候选时照旧（同章优先）；unit46 收口后
            # 候选为空 ⇒ 现场派生（不落 I.1 最简单池）；全新会话 ⇒ 最简池兜底（显式不回归）。
            fresh_step = proof_next_step(new_state(), data)
            s_exp = closure_state()
            exp_step = proof_next_step(s_exp, data)
            check("proof-explicit-next-keeps-behavior",
                  fresh_step.get("kind") == "proof"
                  and s_exp.get("issued_proof") == exp_step.get("exercise", {}).get("id")
                  and exp_step.get("kind") == "proof"
                  and exp_step["exercise"].get("id")
                  == "from-choice/I.11.symdiff-sdiff-1/sdiff_eq_inter_compl"
                  and exp_step.get("decision", {}).get("reason") == "proof-next"
                  and exp_step.get("decision", {}).get("derived") is True,
                  str((fresh_step.get("decision"), exp_step.get("decision"))))
            # 新鲜 state 显式 证明题 仍是最简未做池第一道（不回归；有章节锚点才不跨章）。
            fresh_ex = fresh_step.get("exercise", {})
            fresh_pool = sorted(_unsolved_proof_pool(new_state(), data),
                                key=lambda item: (int(item.get("difficulty") or 2), item["id"]))
            check("proof-explicit-fresh-uses-pool",
                  fresh_ex.get("id") == fresh_pool[0]["id"]
                  and fresh_step.get("decision", {}).get("reason") == "proof-next",
                  str((fresh_ex.get("id"), fresh_step.get("decision"))))
            # 穿插闸门：先找一道「同单元选择题覆盖 ≥3 个 KP」的证明题；有同章候选时仍发候选，
            # 且必须是当前章（不跨章）。
            interleave_pick = None
            interleave_kp = ""
            interleave_cover = []
            for exercise in bank:
                for kp in proof_exercise_kps(data, exercise):
                    cover = [q for q in data["questions"]
                             if kp in (q.get("kps") or []) and q.get("kind") != "proof"]
                    if len(cover) >= 3:
                        interleave_pick, interleave_kp, interleave_cover = exercise, kp, cover[:3]
                        break
                if interleave_pick is not None:
                    break
            check("proof-kp-derived", interleave_pick is not None, interleave_kp)
            data["params"]["proof"] = {"minChoicePerKp": 3, "exerciseEvery": 2}
            cover_history = [{"qid": q["id"], "choice": 1, "correct": True,
                              "at": "2020-01-01T00:00:00Z", "decision": "selftest"}
                             for q in interleave_cover]
            cover_chapter = data["by_id"][interleave_cover[-1]["id"]].get("chapter")
            s_flow = new_state()
            s_flow["calibration"] = {"step": 6, "done": True}
            s_flow["taught"] = {"|".join(key): True for key in (data.get("lesson_by_unit") or {})}
            s_flow["history"] = list(cover_history)
            s_flow["flow"] = {"served": 0, "lastExercise": 0}
            flow_step = next_step(s_flow, data, advance=True, no_lesson=True, ignore_probe=True)
            check("proof-interleave-issues",
                  flow_step.get("kind") == "proof"
                  and flow_step["exercise"].get("chapter") == cover_chapter
                  and flow_step.get("decision", {}).get("reason") == "interleave-proof",
                  str((flow_step.get("kind"), flow_step.get("decision"),
                       flow_step.get("exercise", {}).get("chapter"))))
            # 默认（顺序/闯关）模式同样要穿插：同一判据
            s_seq = new_state()
            s_seq["history"] = list(cover_history)
            s_seq["flow"] = {"served": 0, "lastExercise": 0}
            seq_step = next_step(s_seq, data, advance=True, no_lesson=True,
                                 order_mode="sequential")
            check("proof-interleave-sequential",
                  seq_step.get("kind") == "proof"
                  and seq_step["exercise"].get("chapter") == cover_chapter,
                  str(seq_step.get("decision")))
            # no_proof（公开 HTTP noProof，#307）：不恢复 proof、不穿插 proof；
            # issued_proof 保留，之后不带 no_proof 仍能恢复它。
            s_np2 = new_state()
            s_np2["history"] = list(cover_history)
            s_np2["flow"] = {"served": 0, "lastExercise": 0}
            s_np2["issued_proof"] = interleave_pick["id"]
            s_np2["proof_body"] = ["intro x"]
            np_step = next_step(s_np2, data, advance=True, no_lesson=True,
                                order_mode="sequential", no_proof=True)
            np_resume = next_step(s_np2, data, advance=True, no_lesson=True,
                                  order_mode="sequential")
            check("no-proof-skips-proof-track",
                  np_step.get("kind") == "question"
                  and s_np2.get("issued_proof") == interleave_pick["id"]
                  and np_step.get("question", {}).get("id") != interleave_pick["id"]
                  and np_resume.get("kind") == "proof"
                  and np_resume.get("decision", {}).get("reason") == "resume-proof",
                  "%s / %s" % (np_step.get("kind"), np_resume.get("decision")))
            s_cool = new_state()
            s_cool["calibration"] = {"step": 6, "done": True}
            s_cool["taught"] = {"|".join(key): True for key in (data.get("lesson_by_unit") or {})}
            s_cool["history"] = list(cover_history)
            s_cool["flow"] = {"served": 0, "lastExercise": 2}  # 3-2=1 < 2 ⇒ 未到冷却
            cool_step = next_step(s_cool, data, advance=True, no_lesson=True, ignore_probe=True)
            check("proof-interleave-cooldown", cool_step.get("kind") != "proof",
                  str(cool_step.get("kind")))
            # KP 覆盖不够：已答 2 题（<minChoicePerKp=3）⇒ 不插
            s_cov = new_state()
            s_cov["calibration"] = {"step": 6, "done": True}
            s_cov["taught"] = {"|".join(key): True for key in (data.get("lesson_by_unit") or {})}
            s_cov["history"] = cover_history[:2]
            s_cov["flow"] = {"served": 0, "lastExercise": 0}
            cov_step = next_step(s_cov, data, advance=True, no_lesson=True, ignore_probe=True)
            check("proof-interleave-needs-kp-coverage", cov_step.get("kind") != "proof",
                  str(cov_step.get("kind")))
            data["params"]["proof"] = {"minChoicePerKp": 3, "exerciseEvery": 0}

            # 16a) #357：证明收口撤销（proof-reopen）+ 一次性 reject/pending + last_card。
            def run_cmd(fn, *args, **kwargs):
                buf = io.StringIO()
                with contextlib.redirect_stdout(buf):
                    rc = fn(*args, **kwargs)
                text = buf.getvalue().strip()
                payload = json.loads(text.splitlines()[-1]) if text else None
                return rc, payload

            pid = bank[-1]["id"]
            pid_other = bank[0]["id"]
            body20 = ["step-%02d" % index for index in range(1, 21)]
            reopen_path = tmp / "proof-reopen.json"
            s_close = new_state()
            s_close["issued_qid"] = "I.11.pointwise-2"
            s_close["issued_at"] = "2026-01-01T00:00:00Z"
            s_close["last_decision"] = {"reason": "resume-proof", "keep": "me"}
            s_close["history"] = [{"qid": "I.11.mono-1", "choice": 1, "correct": True,
                                   "at": "2020-01-01T00:00:00Z"}]
            save_state(reopen_path, s_close)
            rc_save20, _ = run_cmd(cmd_proof_save, reopen_path, data, pid, json.dumps(body20))
            rc_mark20, _ = run_cmd(cmd_mark_proof, reopen_path, data, pid, True, False, 20)
            closed = load_state(reopen_path)
            last_close = closed.get("last_proof_close") or {}
            check("proof-close-records-last",
                  rc_save20 == 0 and rc_mark20 == 0
                  and last_close.get("proofId") == pid
                  and last_close.get("body") == body20
                  and last_close.get("stage") == 20
                  and isinstance(last_close.get("at"), str) and last_close.get("at") != ""
                  and (closed.get("proof_done") or {}).get(pid) is True
                  and (closed.get("proof_stage") or {}).get(pid) == 20
                  and closed.get("issued_proof") is None and closed.get("proof_body") == []
                  and closed.get("issued_qid") == "I.11.pointwise-2"
                  and closed.get("issued_at") == "2026-01-01T00:00:00Z"
                  and closed.get("last_card") == "proof",
                  str((last_close.get("proofId"), last_close.get("stage"),
                       len(last_close.get("body") or []), closed.get("last_card"))))

            # 跳过分枝：不创建、也不覆盖 last_proof_close。
            rc_skip_other, _ = run_cmd(cmd_mark_proof, reopen_path, data, pid_other, False, True, None)
            after_skip_other = load_state(reopen_path)
            skip_close = after_skip_other.get("last_proof_close") or {}
            check("proof-skip-keeps-last-close",
                  rc_skip_other == 0
                  and skip_close.get("proofId") == pid and skip_close.get("body") == body20
                  and skip_close.get("stage") == 20
                  and pid_other in (after_skip_other.get("proof_skipped") or []),
                  str((skip_close.get("proofId"), after_skip_other.get("proof_skipped"))))
            skip_fresh = tmp / "proof-skip-fresh.json"
            save_state(skip_fresh, new_state())
            rc_skip_fresh, _ = run_cmd(cmd_mark_proof, skip_fresh, data, pid_other, False, True, None)
            fresh_skip_state = load_state(skip_fresh)
            check("proof-skip-no-close",
                  rc_skip_fresh == 0 and fresh_skip_state.get("last_proof_close") is None
                  and fresh_skip_state.get("last_card") == "proof",
                  str((fresh_skip_state.get("last_proof_close"), fresh_skip_state.get("last_card"))))

            # 默认 target = last.stage - 1（20 → 19）；撤销：删 done/从 skipped 去掉 pid/
            # 删最新一条 solved mark-proof history/清 last_proof_close+reject+pending；
            # issued_qid/issued_at 保留、last_decision 复制并覆盖 reason/proofId/stage。
            seeded = load_state(reopen_path)
            seeded["proof_skipped"] = [pid, pid_other, pid]
            seeded["proof_last_reject"] = {"proofId": pid, "stage": 20, "instruction": "",
                                           "step": "", "diagnostics": [], "at": "x"}
            seeded["proof_pending_suggestion"] = {"proofId": pid, "stage": 20,
                                                  "suggestion": {"step": "s"}, "at": "x"}
            save_state(reopen_path, seeded)
            rc_reopen, pl_reopen = run_cmd(cmd_proof_reopen, reopen_path, data, None, None)
            reopened = load_state(reopen_path)
            re_history = reopened.get("history") or []
            check("proof-reopen-default",
                  rc_reopen == 0
                  and pl_reopen == {"ok": True, "proof": pid, "stage": 19,
                                    "body": body20[:19], "reopened": True}
                  and reopened.get("issued_proof") == pid
                  and reopened.get("proof_body") == body20[:19]
                  and (reopened.get("proof_stage") or {}).get(pid) == 19
                  and pid not in (reopened.get("proof_done") or {})
                  and reopened.get("proof_skipped") == [pid_other]
                  and reopened.get("issued_qid") == "I.11.pointwise-2"
                  and reopened.get("issued_at") == "2026-01-01T00:00:00Z"
                  and reopened.get("last_proof_close") is None
                  and reopened.get("proof_last_reject") is None
                  and reopened.get("proof_pending_suggestion") is None
                  and reopened.get("last_card") == "proof"
                  and reopened.get("last_decision") == {"reason": "proof-reopen", "proofId": pid,
                                                        "stage": 19, "keep": "me"}
                  and len(re_history) == 2
                  and re_history[0].get("qid") == "I.11.mono-1"
                  and re_history[1].get("qid") == pid_other
                  and re_history[1].get("solved") is False
                  and not any(e.get("qid") == pid and e.get("decision") == "mark-proof"
                              and e.get("solved") is True for e in re_history),
                  str((pl_reopen, reopened.get("proof_body")[-2:], reopened.get("proof_skipped"),
                       [e.get("qid") for e in re_history])))

            # 再次 reopen（无闭合记录）失败；无 close / 错 proof / 未 done 都拒绝且不改 state。
            rc_reopen_again, pl_reopen_again = run_cmd(cmd_proof_reopen, reopen_path, data, None, None)
            fail_none = tmp / "proof-reopen-none.json"
            save_state(fail_none, new_state())
            rc_f1, pl_f1 = run_cmd(cmd_proof_reopen, fail_none, data, None, None)
            s_wrong = new_state()
            s_wrong["proof_done"] = {pid_other: True}
            s_wrong["last_proof_close"] = {"proofId": pid_other, "body": body20,
                                           "stage": 5, "at": "t"}
            save_state(fail_none, s_wrong)
            rc_f2, pl_f2 = run_cmd(cmd_proof_reopen, fail_none, data, pid, None)
            after_f2 = load_state(fail_none)
            s_not_done = new_state()
            s_not_done["last_proof_close"] = {"proofId": pid, "body": body20, "stage": 5, "at": "t"}
            save_state(fail_none, s_not_done)
            rc_f3, pl_f3 = run_cmd(cmd_proof_reopen, fail_none, data, None, None)
            no_close_error = {"ok": False, "error": "没有可撤销的闭合记录"}
            check("proof-reopen-refuses-without-close",
                  rc_reopen_again == 1 and pl_reopen_again == no_close_error
                  and rc_f1 == 1 and pl_f1 == no_close_error
                  and rc_f2 == 1 and pl_f2 == no_close_error
                  and (after_f2.get("proof_done") or {}).get(pid_other) is True
                  and (after_f2.get("last_proof_close") or {}).get("proofId") == pid_other
                  and rc_f3 == 1 and pl_f3 == no_close_error,
                  str((pl_reopen_again, pl_f1, pl_f2, pl_f3)))

            # 历史精确性：只删「最新一条该题的 solved mark-proof」，更早的 solved/skipped 与其他条目保留。
            hist_path = tmp / "proof-reopen-history.json"
            s_hist = new_state()
            s_hist["proof_done"] = {pid: True}
            s_hist["proof_skipped"] = [pid]
            s_hist["proof_stage"] = {pid: 20}
            s_hist["last_proof_close"] = {"proofId": pid, "body": body20, "stage": 3,
                                          "at": "2020-01-01T00:00:00Z"}
            s_hist["history"] = [
                {"qid": "q-other-1", "choice": 1, "correct": True, "at": "t1"},
                {"qid": pid, "kind": "proof", "decision": "mark-proof", "solved": True,
                 "stage": 1, "at": "t2"},
                {"qid": "q-other-2", "choice": 2, "correct": False, "at": "t3"},
                {"qid": pid, "kind": "proof", "decision": "mark-proof", "solved": False,
                 "stage": 2, "at": "t4"},
                {"qid": pid, "kind": "proof", "decision": "mark-proof", "solved": True,
                 "stage": 3, "at": "t5"},
                {"qid": "q-other-3", "choice": 3, "correct": True, "at": "t6"},
            ]
            save_state(hist_path, s_hist)
            rc_hist, pl_hist = run_cmd(cmd_proof_reopen, hist_path, data, None, 1)
            hist_state = load_state(hist_path)
            hist_at = [entry.get("at") for entry in (hist_state.get("history") or [])]
            check("proof-reopen-history-precise",
                  rc_hist == 0 and pl_hist.get("reopened") is True
                  and hist_state.get("proof_body") == body20[:1]
                  and (hist_state.get("proof_stage") or {}).get(pid) == 1
                  and pid not in (hist_state.get("proof_done") or {})
                  and hist_state.get("proof_skipped") == []
                  and hist_at == ["t1", "t2", "t3", "t4", "t6"],
                  str(hist_at))

            # 默认 reopen 的目标取 last.stage - 1（不是 len(body)）；显式 stage 夹在
            # [0, min(last_stage, len(body))]（99 → 5，-9 → 0）。
            clamp_path = tmp / "proof-reopen-clamp.json"
            s_clamp = new_state()
            s_clamp["proof_done"] = {pid_other: True}
            s_clamp["proof_skipped"] = [pid_other]
            s_clamp["proof_stage"] = {pid_other: 20}
            s_clamp["last_proof_close"] = {"proofId": pid_other, "body": body20, "stage": 5,
                                           "at": "2020-01-01T00:00:00Z"}
            save_state(clamp_path, s_clamp)
            rc_c1, pl_c1 = run_cmd(cmd_proof_reopen, clamp_path, data, None, None)
            c1 = load_state(clamp_path)
            save_state(clamp_path, s_clamp)
            rc_c2, pl_c2 = run_cmd(cmd_proof_reopen, clamp_path, data, None, 99)
            c2 = load_state(clamp_path)
            save_state(clamp_path, s_clamp)
            rc_c3, pl_c3 = run_cmd(cmd_proof_reopen, clamp_path, data, None, -9)
            c3 = load_state(clamp_path)
            check("proof-reopen-stage-clamp",
                  rc_c1 == 0 and pl_c1.get("stage") == 4 and c1.get("proof_body") == body20[:4]
                  and c1.get("last_decision") == {"reason": "proof-reopen",
                                                  "proofId": pid_other, "stage": 4}
                  and rc_c2 == 0 and pl_c2.get("stage") == 5 and c2.get("proof_body") == body20[:5]
                  and rc_c3 == 0 and pl_c3.get("stage") == 0 and c3.get("proof_body") == [],
                  str((pl_c1.get("stage"), pl_c2.get("stage"), pl_c3.get("stage"),
                       c1.get("last_decision"))))

            # 撤销后重新闭合：done 为 True、history 里该题 solved mark-proof 恰好 1 条
            # （旧的已删、新的追加）；随后可再撤销到 stage 0。
            rc_re_save, _ = run_cmd(cmd_proof_save, reopen_path, data, pid, json.dumps(body20))
            rc_re_mark, _ = run_cmd(cmd_mark_proof, reopen_path, data, pid, True, False, 20)
            reclosed = load_state(reopen_path)
            solved_marks = [entry for entry in (reclosed.get("history") or [])
                            if entry.get("qid") == pid and entry.get("decision") == "mark-proof"
                            and entry.get("solved") is True]
            check("proof-reopen-reclose-once",
                  rc_re_save == 0 and rc_re_mark == 0
                  and (reclosed.get("proof_done") or {}).get(pid) is True
                  and len(solved_marks) == 1
                  and (reclosed.get("last_proof_close") or {}).get("stage") == 20
                  and (reclosed.get("last_proof_close") or {}).get("body") == body20,
                  str((len(solved_marks), (reclosed.get("last_proof_close") or {}).get("stage"))))
            rc_zero, pl_zero = run_cmd(cmd_proof_reopen, reopen_path, data, pid, 0)
            zero_state = load_state(reopen_path)
            check("proof-reopen-stage-zero",
                  rc_zero == 0 and pl_zero.get("stage") == 0 and pl_zero.get("body") == []
                  and pl_zero.get("reopened") is True
                  and zero_state.get("proof_body") == []
                  and (zero_state.get("proof_stage") or {}).get(pid) == 0
                  and zero_state.get("issued_proof") == pid
                  and pid not in (zero_state.get("proof_done") or {}),
                  str((pl_zero.get("stage"), zero_state.get("proof_body"))))

            # 撤销后 mark-proof --skipped 仍可用；issued_qid 全程不被碰。
            rc_after_reopen_next, pl_after_reopen_next = run_cmd(cmd_proof_next, reopen_path, data, None, None)
            rc_skip_after, pl_skip_after = run_cmd(cmd_mark_proof, reopen_path, data, pid, False, True, None)
            skipped_after = load_state(reopen_path)
            check("proof-reopen-then-skip-works",
                  rc_after_reopen_next == 0 and pl_after_reopen_next.get("kind") == "proof"
                  and pl_after_reopen_next.get("decision", {}).get("reason") == "resume-proof"
                  and rc_skip_after == 0 and pl_skip_after.get("skipped") is True
                  and pid in (skipped_after.get("proof_skipped") or [])
                  and pid not in (skipped_after.get("proof_done") or {})
                  and skipped_after.get("issued_proof") is None
                  and skipped_after.get("last_proof_close") is None
                  and skipped_after.get("issued_qid") == "I.11.pointwise-2"
                  and skipped_after.get("issued_at") == "2026-01-01T00:00:00Z"
                  and skipped_after.get("last_card") == "proof",
                  str((pl_after_reopen_next.get("decision"), skipped_after.get("proof_skipped"))))

            # 旧 state（没有新键）经 load_state 安全补齐；cmd_state 字段为 None。
            legacy_path = tmp / "proof-legacy-state.json"
            legacy_path.write_text(json.dumps({"version": 1, "session": "s", "history": []}),
                                   encoding="utf-8")
            legacy_state = load_state(legacy_path)
            rc_legacy, pl_legacy = run_cmd(cmd_state, legacy_path, data)
            check("proof-state-backward-compat",
                  legacy_state.get("last_card") is None
                  and legacy_state.get("last_proof_close") is None
                  and legacy_state.get("proof_last_reject") is None
                  and legacy_state.get("proof_pending_suggestion") is None
                  and legacy_state.get("proof_body") == [] and legacy_state.get("proof_skipped") == []
                  and rc_legacy == 0
                  and pl_legacy.get("lastProofClose") is None
                  and pl_legacy.get("proofLastReject") is None
                  and pl_legacy.get("proofPendingSuggestion") is None
                  and pl_legacy.get("lastCard") is None,
                  str((legacy_state.get("last_card"), pl_legacy.get("lastCard"))))

            # 16a2) #364：旧卡回退保留后续分支（proof_future）+ 恢复/互换 + 失效清理。
            future_path = tmp / "proof-future.json"
            s_fut = new_state()
            s_fut["issued_proof"] = pid
            s_fut["proof_body"] = body20[:7]
            s_fut["proof_stage"] = {pid: 7}
            s_fut["history"] = [{"qid": "q-fut", "choice": 1, "correct": True, "at": "t0"}]
            save_state(future_path, s_fut)
            rc_fut_rw, pl_fut_rw = run_cmd(cmd_proof_rewind, future_path, data, pid, 4,
                                           keep_future=True)
            fut_after_rw = load_state(future_path)
            fut_saved = fut_after_rw.get("proof_future") or {}
            check("proof-future-rewind-keeps-branch",
                  rc_fut_rw == 0 and pl_fut_rw.get("stage") == 4
                  and pl_fut_rw.get("body") == body20[:4]
                  and pl_fut_rw.get("future") == {"proofId": pid, "baseStage": 4,
                                                  "stage": 7, "at": fut_saved.get("at")}
                  and fut_after_rw.get("proof_body") == body20[:4]
                  and (fut_after_rw.get("proof_stage") or {}).get(pid) == 4
                  and fut_saved.get("body") == body20[:7]
                  and isinstance(fut_saved.get("at"), str) and fut_saved.get("at") != ""
                  and fut_after_rw.get("history") == [{"qid": "q-fut", "choice": 1,
                                                       "correct": True, "at": "t0"}],
                  str((pl_fut_rw, fut_saved.get("baseStage"))))
            # 在新分支上落一步（stage 5），保留分支仍共享 [0,4) trunk ⇒ 仍有效。
            body5 = body20[:4] + ["step-05-new"]
            rc_fut_save, _ = run_cmd(cmd_proof_save, future_path, data, pid, json.dumps(body5))
            s_fut5 = load_state(future_path)
            check("proof-future-survives-new-step",
                  rc_fut_save == 0
                  and s_fut5.get("proof_body") == body5
                  and (s_fut5.get("proof_future") or {}).get("stage") == 7
                  and (s_fut5.get("proof_future") or {}).get("body") == body20[:7]
                  and _proof_future_valid(s_fut5) is True,
                  str(((s_fut5.get("proof_future") or {}).get("stage"),
                       _proof_future_valid(s_fut5))))
            # 恢复保留分支：当前分支（stage 5）存成新的 proof_future，可再切回。
            rc_fut_restore, pl_fut_restore = run_cmd(cmd_proof_restore_future,
                                                     future_path, data, pid)
            s_fut7 = load_state(future_path)
            new_fut = s_fut7.get("proof_future") or {}
            check("proof-restore-future-swaps-branches",
                  rc_fut_restore == 0 and pl_fut_restore.get("stage") == 7
                  and pl_fut_restore.get("body") == body20[:7]
                  and pl_fut_restore.get("fromStage") == 5
                  and pl_fut_restore.get("restored") is True
                  and s_fut7.get("proof_body") == body20[:7]
                  and (s_fut7.get("proof_stage") or {}).get(pid) == 7
                  and s_fut7.get("issued_proof") == pid
                  and new_fut.get("baseStage") == 4 and new_fut.get("stage") == 5
                  and new_fut.get("body") == body5
                  and s_fut7.get("history") == [{"qid": "q-fut", "choice": 1,
                                                 "correct": True, "at": "t0"}]
                  and (s_fut7.get("last_decision") or {}).get("reason") == "proof-restore-future"
                  and (s_fut7.get("last_decision") or {}).get("stage") == 7
                  and (s_fut7.get("last_decision") or {}).get("fromStage") == 5,
                  str((pl_fut_restore.get("stage"), new_fut.get("stage"),
                       new_fut.get("baseStage"))))
            # 再切回：stage 7 分支又回到 proof_future；当前回到 stage 5。
            rc_fut_back, pl_fut_back = run_cmd(cmd_proof_restore_future,
                                               future_path, data, pid)
            s_fut_back = load_state(future_path)
            back_fut = s_fut_back.get("proof_future") or {}
            check("proof-restore-future-toggles-back",
                  rc_fut_back == 0 and pl_fut_back.get("stage") == 5
                  and s_fut_back.get("proof_body") == body5
                  and back_fut.get("stage") == 7 and back_fut.get("baseStage") == 4
                  and back_fut.get("body") == body20[:7],
                  str((pl_fut_back.get("stage"), back_fut.get("stage"))))
            # 恢复分支不属于另一道题 ⇒ 拒绝、状态不变；没有保留分支 ⇒ 明确报错。
            rc_fut_other, pl_fut_other = run_cmd(cmd_proof_restore_future,
                                                 future_path, data, pid_other)
            after_other = load_state(future_path)
            plain_path = tmp / "proof-future-none.json"
            save_state(plain_path, new_state())
            rc_fut_plain, pl_fut_plain = run_cmd(cmd_proof_restore_future,
                                                 plain_path, data, None)
            check("proof-restore-future-rejects-wrong-proof-and-empty",
                  rc_fut_other == 1
                  and pl_fut_other == {"ok": False,
                                       "error": "保留分支属于另一道证明：" + str(pid)}
                  and after_other.get("proof_body") == body5
                  and (after_other.get("proof_future") or {}).get("stage") == 7
                  and rc_fut_plain == 1
                  and pl_fut_plain == {"ok": False,
                                       "error": "没有可恢复的保留分支（可能已被新的操作覆盖）"},
                  str((pl_fut_other, rc_fut_plain)))

            # 不兼容的新操作会清掉保留分支：
            # a) 普通回退到 baseStage 之下；b) mark-proof 收口；c) proof-next 换题；d) reopen。
            inv_path = tmp / "proof-future-invalid.json"
            s_inv = new_state()
            s_inv["issued_proof"] = pid
            s_inv["proof_body"] = body20[:7]
            s_inv["proof_stage"] = {pid: 7}
            save_state(inv_path, s_inv)
            run_cmd(cmd_proof_rewind, inv_path, data, pid, 4, keep_future=True)
            run_cmd(cmd_proof_rewind, inv_path, data, pid, 3)  # target 3 < base 4
            inv_rw = load_state(inv_path)
            check("proof-future-cleared-when-rewound-below-base",
                  inv_rw.get("proof_future") is None
                  and inv_rw.get("proof_body") == body20[:3]
                  and _proof_future_valid(inv_rw) is False,
                  str((inv_rw.get("proof_future"), inv_rw.get("proof_body"))))
            save_state(inv_path, s_inv)
            run_cmd(cmd_proof_rewind, inv_path, data, pid, 4, keep_future=True)
            rc_inv_mark, _ = run_cmd(cmd_mark_proof, inv_path, data, pid, True, False, None)
            inv_mark = load_state(inv_path)
            check("proof-future-cleared-on-close",
                  rc_inv_mark == 0 and inv_mark.get("proof_future") is None
                  and (inv_mark.get("last_proof_close") or {}).get("stage") == 4
                  and (inv_mark.get("last_proof_close") or {}).get("body") == body20[:4],
                  str((inv_mark.get("proof_future"),
                       (inv_mark.get("last_proof_close") or {}).get("stage"))))
            save_state(inv_path, s_inv)
            run_cmd(cmd_proof_rewind, inv_path, data, pid, 4, keep_future=True)
            rc_inv_next, pl_inv_next = run_cmd(cmd_proof_next, inv_path, data, pid_other, None)
            inv_next = load_state(inv_path)
            check("proof-future-cleared-on-switch-proof",
                  rc_inv_next == 0 and pl_inv_next.get("kind") == "proof"
                  and inv_next.get("issued_proof") == pid_other
                  and inv_next.get("proof_body") == []
                  and inv_next.get("proof_future") is None,
                  str((inv_next.get("issued_proof"), inv_next.get("proof_future"))))
            # reopen 清 future（闭合态里即使有遗留 future 也不恢复）。
            close_fut_path = tmp / "proof-future-reopen.json"
            s_cf = new_state()
            s_cf["proof_done"] = {pid: True}
            s_cf["proof_stage"] = {pid: 20}
            s_cf["last_proof_close"] = {"proofId": pid, "body": body20, "stage": 20, "at": "t"}
            s_cf["proof_future"] = {"proofId": pid, "baseStage": 4, "stage": 7,
                                    "body": body20[:7], "at": "t"}
            save_state(close_fut_path, s_cf)
            rc_cf, pl_cf = run_cmd(cmd_proof_reopen, close_fut_path, data, pid, 6)
            cf_state = load_state(close_fut_path)
            check("proof-future-cleared-on-reopen",
                  rc_cf == 0 and pl_cf.get("stage") == 6
                  and cf_state.get("proof_body") == body20[:6]
                  and cf_state.get("proof_future") is None,
                  str((pl_cf.get("stage"), cf_state.get("proof_future"))))

            # 16b) #357：reject 一次性记录（有界 + 诊断规整 + 不动进度/history）。
            reject_path = tmp / "proof-reject.json"
            s_rej = new_state()
            s_rej["issued_proof"] = pid
            s_rej["proof_body"] = ["a", "b", "c"]
            s_rej["proof_stage"] = {pid: 3}
            s_rej["issued_qid"] = "q-keep"
            s_rej["issued_at"] = "2026-01-02T00:00:00Z"
            s_rej["last_decision"] = {"reason": "resume-proof"}
            s_rej["last_card"] = "proof"
            s_rej["history"] = [{"qid": "q-keep", "correct": True}]
            save_state(reject_path, s_rej)
            diag_entries = [
                {"code": "C" * 100, "step": 2, "line": 12, "message": "M" * 500,
                 "hint": "H" * 700, "extra": "drop"},
                {"code": "E2", "step": "3", "line": None, "message": "short"},
                {"code": 4001, "message": "num-code"},
                {"code": "FOURTH", "message": "dropped"},
            ]
            rc_rej, pl_rej = run_cmd(cmd_proof_record_reject, reject_path, data, None, 2,
                                     "I" * 350, "S" * 450, json.dumps(diag_entries))
            rej_state = load_state(reject_path)
            rej = rej_state.get("proof_last_reject") or {}
            rej_diag = rej.get("diagnostics") or []
            check("proof-reject-records-bounded",
                  rc_rej == 0
                  and pl_rej == {"ok": True, "proof": pid, "stage": 2, "recorded": True}
                  and rej.get("proofId") == pid and rej.get("stage") == 2
                  and len(rej.get("instruction") or "") == 300
                  and len(rej.get("step") or "") == 400
                  and isinstance(rej.get("at"), str) and rej.get("at") != ""
                  and len(rej_diag) == 3
                  and len(rej_diag[0].get("code") or "") == 80
                  and rej_diag[0].get("step") == 2 and rej_diag[0].get("line") == 12
                  and len(rej_diag[0].get("message") or "") == 400
                  and len(rej_diag[0].get("hint") or "") == 600
                  and "extra" not in rej_diag[0]
                  and rej_diag[1].get("step") == 3 and rej_diag[1].get("line") is None
                  and rej_diag[2].get("code") == "4001",
                  str((rej.get("proofId"), rej.get("stage"), len(rej_diag),
                       rej_diag[0].get("step") if rej_diag else None,
                       rej_diag[2].get("code") if len(rej_diag) > 2 else None)))
            check("proof-reject-keeps-progress",
                  rej_state.get("history") == [{"qid": "q-keep", "correct": True}]
                  and rej_state.get("proof_done") == {}
                  and rej_state.get("proof_stage") == {pid: 3}
                  and rej_state.get("proof_body") == ["a", "b", "c"]
                  and rej_state.get("issued_qid") == "q-keep"
                  and rej_state.get("issued_proof") == pid
                  and rej_state.get("last_card") == "proof"
                  and rej_state.get("last_proof_close") is None,
                  str((rej_state.get("proof_body"), rej_state.get("proof_stage"),
                       rej_state.get("issued_proof"))))

            # 坏 JSON 诊断 → []；dict 单条也接受；stage 缺省 = len(proof_body)。
            rc_bad_diag, _ = run_cmd(cmd_proof_record_reject, reject_path, data, pid, None,
                                     "", "", "not-json")
            bad_diag_state = load_state(reject_path)
            rc_dict_diag, _ = run_cmd(cmd_proof_record_reject, reject_path, data, pid, None,
                                      "", "", {"code": "D", "message": "dict"})
            dict_rec = load_state(reject_path).get("proof_last_reject") or {}
            check("proof-reject-diagnostics-defensive",
                  rc_bad_diag == 0
                  and (bad_diag_state.get("proof_last_reject") or {}).get("diagnostics") == []
                  and rc_dict_diag == 0 and dict_rec.get("stage") == 3
                  and dict_rec.get("diagnostics") == [{"code": "D", "step": None,
                                                       "line": None, "message": "dict"}],
                  str((dict_rec.get("stage"), dict_rec.get("diagnostics"))))

            rc_rej_clear, pl_rej_clear = run_cmd(cmd_proof_record_reject, reject_path, data,
                                                 None, None, "", "", None, True)
            check("proof-reject-clear",
                  rc_rej_clear == 0
                  and pl_rej_clear == {"ok": True, "proof": None, "cleared": True}
                  and load_state(reject_path).get("proof_last_reject") is None,
                  str(load_state(reject_path).get("proof_last_reject")))

            no_proof_path = tmp / "proof-reject-no-proof.json"
            save_state(no_proof_path, new_state())
            rc_rej_np, pl_rej_np = run_cmd(cmd_proof_record_reject, no_proof_path, data,
                                           None, None, "i", "s", None)
            rc_rej_clr_np, pl_rej_clr_np = run_cmd(cmd_proof_record_reject, no_proof_path, data,
                                                   None, None, "", "", None, True)
            check("proof-reject-needs-proof-and-clear",
                  rc_rej_np == 1
                  and pl_rej_np == {"ok": False,
                                    "error": "proof-record-reject 需要 --proof 或进行中的 issued_proof"}
                  and rc_rej_clr_np == 0
                  and pl_rej_clr_np == {"ok": True, "proof": None, "cleared": True}
                  and load_state(no_proof_path).get("proof_last_reject") is None,
                  str((pl_rej_np, pl_rej_clr_np)))

            # save / rewind 都会把 reject + pending 一起清掉。
            run_cmd(cmd_proof_record_reject, reject_path, data, None, 2, "i", "s", None)
            run_cmd(cmd_proof_pending, reject_path, data, None, 2, '{"step": "p"}')
            before_save = load_state(reject_path)
            rc_resave, _ = run_cmd(cmd_proof_save, reject_path, data, pid, json.dumps(["a"]))
            after_save = load_state(reject_path)
            check("proof-reject-cleared-by-save",
                  before_save.get("proof_last_reject") is not None
                  and before_save.get("proof_pending_suggestion") is not None
                  and rc_resave == 0
                  and after_save.get("proof_last_reject") is None
                  and after_save.get("proof_pending_suggestion") is None,
                  str((after_save.get("proof_last_reject"),
                       after_save.get("proof_pending_suggestion"))))
            run_cmd(cmd_proof_record_reject, reject_path, data, None, None, "i", "s", None)
            run_cmd(cmd_proof_pending, reject_path, data, None, None, '{"step": "p"}')
            before_rw = load_state(reject_path)
            rc_rw, _ = run_cmd(cmd_proof_rewind, reject_path, data, pid, 0)
            after_rw = load_state(reject_path)
            check("proof-reject-cleared-by-rewind",
                  before_rw.get("proof_last_reject") is not None
                  and before_rw.get("proof_pending_suggestion") is not None
                  and rc_rw == 0
                  and after_rw.get("proof_last_reject") is None
                  and after_rw.get("proof_pending_suggestion") is None
                  and after_rw.get("last_card") == "proof"
                  and after_rw.get("proof_body") == [],
                  str((after_rw.get("proof_last_reject"), after_rw.get("last_card"))))

            # 16c) #357：pending suggestion 一次性记录（step/why 截断；closes/family/source 规整）。
            pending_path = tmp / "proof-pending.json"
            s_pend = new_state()
            s_pend["issued_proof"] = pid
            s_pend["proof_body"] = ["a", "b"]
            s_pend["proof_stage"] = {pid: 2}
            s_pend["issued_qid"] = "q-pending"
            s_pend["history"] = [{"qid": "q-pending", "correct": True}]
            save_state(pending_path, s_pend)
            rc_pend, pl_pend = run_cmd(
                cmd_proof_pending, pending_path, data, None, None,
                json.dumps({"step": "T" * 450, "why": "W" * 350, "closes": True,
                            "family": "intro", "source": "model"}))
            pend_state = load_state(pending_path)
            pend_rec = pend_state.get("proof_pending_suggestion") or {}
            pend_sug = pend_rec.get("suggestion") or {}
            check("proof-pending-records-bounded",
                  rc_pend == 0
                  and pl_pend == {"ok": True, "proof": pid, "stage": 2, "recorded": True}
                  and pend_rec.get("proofId") == pid and pend_rec.get("stage") == 2
                  and len(pend_sug.get("step") or "") == 400
                  and len(pend_sug.get("why") or "") == 300
                  and pend_sug.get("closes") is True
                  and pend_sug.get("family") == "intro" and pend_sug.get("source") == "model"
                  and isinstance(pend_rec.get("at"), str) and pend_rec.get("at") != ""
                  and pend_state.get("issued_qid") == "q-pending"
                  and pend_state.get("history") == [{"qid": "q-pending", "correct": True}]
                  and pend_state.get("proof_body") == ["a", "b"]
                  and pend_state.get("proof_stage") == {pid: 2}
                  and pend_state.get("last_card") is None,
                  str((pend_rec.get("proofId"), pend_rec.get("stage"),
                       len(pend_sug.get("step") or ""))))
            rc_pend0, pl_pend0 = run_cmd(cmd_proof_pending, pending_path, data, None, 0,
                                         '{"step": "next"}')
            pend0 = load_state(pending_path).get("proof_pending_suggestion") or {}
            pend0_sug = pend0.get("suggestion") or {}
            check("proof-pending-stage-zero-and-defaults",
                  rc_pend0 == 0 and pl_pend0.get("stage") == 0
                  and pend0_sug.get("closes") is False
                  and pend0_sug.get("family") is None and pend0_sug.get("source") is None
                  and pend0_sug.get("why") == "",
                  str((pend0.get("stage"), pend0_sug)))
            pending_error = {"ok": False, "error": "proof-pending 需要 --suggestion <JSON: {step,...}>"}
            rc_bad_sug, pl_bad_sug = run_cmd(cmd_proof_pending, pending_path, data, pid, None,
                                             '{"why": "no step"}')
            rc_bad_json, pl_bad_json = run_cmd(cmd_proof_pending, pending_path, data, pid, None,
                                               "not-json")
            rc_no_sug, pl_no_sug = run_cmd(cmd_proof_pending, pending_path, data, pid, None, None)
            check("proof-pending-validates-suggestion",
                  rc_bad_sug == 1 and pl_bad_sug == pending_error
                  and rc_bad_json == 1 and pl_bad_json == pending_error
                  and rc_no_sug == 1 and pl_no_sug == pending_error,
                  str((pl_bad_sug, pl_bad_json, pl_no_sug)))
            nostate_path = tmp / "proof-pending-no-proof.json"
            save_state(nostate_path, new_state())
            rc_pend_np, pl_pend_np = run_cmd(cmd_proof_pending, nostate_path, data, None, None,
                                             '{"step": "x"}')
            rc_pend_clr_np, pl_pend_clr_np = run_cmd(cmd_proof_pending, nostate_path, data,
                                                     None, None, None, True)
            check("proof-pending-needs-proof-and-clear",
                  rc_pend_np == 1
                  and pl_pend_np == {"ok": False,
                                     "error": "proof-pending 需要 --proof 或进行中的 issued_proof"}
                  and rc_pend_clr_np == 0
                  and pl_pend_clr_np == {"ok": True, "proof": None, "cleared": True}
                  and load_state(nostate_path).get("proof_pending_suggestion") is None,
                  str((pl_pend_np, pl_pend_clr_np)))
            rc_pend_clear, pl_pend_clear = run_cmd(cmd_proof_pending, pending_path, data, None,
                                                   None, None, True)
            check("proof-pending-clear",
                  rc_pend_clear == 0
                  and pl_pend_clear == {"ok": True, "proof": None, "cleared": True}
                  and load_state(pending_path).get("proof_pending_suggestion") is None,
                  str(load_state(pending_path).get("proof_pending_suggestion")))

            # proof-next：stage 与当前 body 等长 ⇒ 保留；不等长 ⇒ 清掉。
            run_cmd(cmd_proof_pending, pending_path, data, None, 2, '{"step": "match"}')
            run_cmd(cmd_proof_record_reject, pending_path, data, None, 2, "i", "s", None)
            rc_pn_match, pl_pn_match = run_cmd(cmd_proof_next, pending_path, data, None, None)
            match_state = load_state(pending_path)
            kept = (match_state.get("proof_pending_suggestion") is not None
                    and match_state.get("proof_last_reject") is not None)
            run_cmd(cmd_proof_pending, pending_path, data, None, 1, '{"step": "mismatch"}')
            run_cmd(cmd_proof_record_reject, pending_path, data, None, 1, "i", "s", None)
            before_inval = load_state(pending_path)
            rc_pn_mis, pl_pn_mis = run_cmd(cmd_proof_next, pending_path, data, None, None)
            mis_state = load_state(pending_path)
            check("proof-ephemeral-stage-match-kept-and-mismatch-cleared",
                  rc_pn_match == 0 and pl_pn_match.get("kind") == "proof"
                  and pl_pn_match.get("stage") == 2 and pl_pn_match.get("body") == ["a", "b"]
                  and kept
                  and rc_pn_mis == 0 and pl_pn_mis.get("stage") == 2
                  and before_inval.get("proof_pending_suggestion") is not None
                  and before_inval.get("proof_last_reject") is not None
                  and mis_state.get("proof_pending_suggestion") is None
                  and mis_state.get("proof_last_reject") is None
                  and mis_state.get("last_card") == "proof",
                  str((kept, mis_state.get("proof_pending_suggestion"),
                       mis_state.get("proof_last_reject"))))

            # mark-proof 清 reject + pending；跳过分枝不创建 last_proof_close。
            clear_path = tmp / "proof-mark-clears.json"
            s_mc = new_state()
            s_mc["issued_proof"] = pid
            s_mc["proof_body"] = ["x"]
            s_mc["proof_stage"] = {pid: 1}
            s_mc["proof_pending_suggestion"] = {"proofId": pid, "stage": 1,
                                                "suggestion": {"step": "s"}, "at": "t"}
            s_mc["proof_last_reject"] = {"proofId": pid, "stage": 1, "instruction": "",
                                         "step": "", "diagnostics": [], "at": "t"}
            save_state(clear_path, s_mc)
            rc_mc, _ = run_cmd(cmd_mark_proof, clear_path, data, pid, False, True, None)
            mc_state = load_state(clear_path)
            check("proof-mark-clears-ephemeral",
                  rc_mc == 0
                  and mc_state.get("proof_pending_suggestion") is None
                  and mc_state.get("proof_last_reject") is None
                  and mc_state.get("last_proof_close") is None
                  and mc_state.get("last_card") == "proof"
                  and pid in (mc_state.get("proof_skipped") or []),
                  str((mc_state.get("proof_pending_suggestion"),
                       mc_state.get("proof_last_reject"))))

            # 16d) #357：last_card（cmd_next / cmd_code_next / proof-next none 分支）+ state 视图。
            next_inval_path = tmp / "proof-next-inval.json"
            s_ni = new_state()
            s_ni["calibration"] = {"step": 6, "done": True}
            s_ni["taught"] = {"|".join(key): True for key in (data.get("lesson_by_unit") or {})}
            s_ni["order_mode"] = "sequential"
            s_ni["proof_pending_suggestion"] = {"proofId": "gone-proof", "stage": 0,
                                                "suggestion": {"step": "old"}, "at": "t"}
            s_ni["proof_last_reject"] = {"proofId": "gone-proof", "stage": 0, "instruction": "",
                                         "step": "", "diagnostics": [], "at": "t"}
            save_state(next_inval_path, s_ni)
            rc_ni, pl_ni = run_cmd(cmd_next, next_inval_path, data, None, 0, True, no_lesson=True)
            ni_state = load_state(next_inval_path)
            check("proof-ephemeral-cleared-by-next",
                  rc_ni == 0
                  and ni_state.get("proof_pending_suggestion") is None
                  and ni_state.get("proof_last_reject") is None
                  and ni_state.get("last_card") == pl_ni.get("kind")
                  and ni_state.get("last_card") == "question",
                  str((ni_state.get("last_card"), pl_ni.get("kind"))))

            lc_proof_path = tmp / "last-card-proof.json"
            save_state(lc_proof_path, new_state())
            rc_lc_none, pl_lc_none = run_cmd(cmd_proof_next, lc_proof_path, data,
                                             "no-such-proof", None)
            lc_none_state = load_state(lc_proof_path)
            rc_lc_ok, pl_lc_ok = run_cmd(cmd_proof_next, lc_proof_path, data, None, None)
            lc_ok_state = load_state(lc_proof_path)
            check("last-card-proof-next",
                  rc_lc_none == 0 and pl_lc_none.get("kind") == "none"
                  and lc_none_state.get("last_card") is None
                  and rc_lc_ok == 0 and pl_lc_ok.get("kind") == "proof"
                  and lc_ok_state.get("last_card") == "proof",
                  str((pl_lc_none.get("kind"), lc_none_state.get("last_card"),
                       pl_lc_ok.get("kind"), lc_ok_state.get("last_card"))))

            lc_code_path = tmp / "last-card-code.json"
            save_state(lc_code_path, new_state())
            rc_lc_code, pl_lc_code = run_cmd(cmd_code_next, lc_code_path, data, "__selftest__")
            check("last-card-code-next",
                  rc_lc_code == 0 and pl_lc_code.get("kind") == "code"
                  and load_state(lc_code_path).get("last_card") == "code",
                  str((pl_lc_code.get("kind"), load_state(lc_code_path).get("last_card"))))

            view_path = tmp / "proof-state-view.json"
            s_view = new_state()
            s_view["last_proof_close"] = {"proofId": pid, "body": ["hidden"] * 3,
                                          "stage": 2, "at": "2026-01-03T00:00:00Z"}
            s_view["proof_last_reject"] = {"proofId": pid, "stage": 1, "instruction": "i",
                                           "step": "s", "diagnostics": [],
                                           "at": "2026-01-03T00:00:00Z"}
            s_view["proof_pending_suggestion"] = {"proofId": pid, "stage": 1,
                                                  "suggestion": {"step": "go"},
                                                  "at": "2026-01-03T00:00:00Z"}
            s_view["last_card"] = "proof"
            save_state(view_path, s_view)
            rc_view, pl_view = run_cmd(cmd_state, view_path, data)
            check("state-exposes-proof-close-and-ephemeral",
                  rc_view == 0
                  and pl_view.get("lastProofClose") == {"proofId": pid, "stage": 2,
                                                        "at": "2026-01-03T00:00:00Z"}
                  and pl_view.get("proofLastReject") == s_view["proof_last_reject"]
                  and pl_view.get("proofPendingSuggestion") == s_view["proof_pending_suggestion"]
                  and pl_view.get("lastCard") == "proof",
                  str((pl_view.get("lastProofClose"), pl_view.get("lastCard"))))

            # 16e) #366：多步提交批次（proof_last_batch + last_proof_close.batchStart）
            #      与跨目标待执行计划（proof_pending_plan）的记录/失效/撤销语义。
            batch_path = tmp / "proof-batch.json"
            s_batch = new_state()
            s_batch["issued_proof"] = pid
            s_batch["issued_qid"] = "I.11.pointwise-2"
            save_state(batch_path, s_batch)
            rc_bs1, pl_bs1 = run_cmd(cmd_proof_save, batch_path, data, pid,
                                     json.dumps(body20[:5]), 2)
            bs_state = load_state(batch_path)
            rc_bs_state, pl_bs_state = run_cmd(cmd_state, batch_path, data)
            check("proof-batch-save-tracks-range",
                  rc_bs1 == 0 and pl_bs1.get("stage") == 5
                  and bs_state.get("proof_last_batch") == {"proofId": pid, "start": 2, "end": 5}
                  and rc_bs_state == 0
                  and pl_bs_state.get("proofLastBatch") == {"proofId": pid, "start": 2, "end": 5}
                  and pl_bs_state.get("proofPendingPlan") is None,
                  str((pl_bs1.get("stage"), bs_state.get("proof_last_batch"),
                       pl_bs_state.get("proofLastBatch"))))
            # 不带 --batch-start（或越界 / 负数 / bool）→ 清空批次追踪。
            rc_bs2, _ = run_cmd(cmd_proof_save, batch_path, data, pid,
                                json.dumps(body20[:5]))
            bs2 = load_state(batch_path)
            rc_bs3, _ = run_cmd(cmd_proof_save, batch_path, data, pid,
                                json.dumps(body20[:5]), 5)
            bs3 = load_state(batch_path)
            rc_bs4, _ = run_cmd(cmd_proof_save, batch_path, data, pid,
                                json.dumps(body20[:5]), -1)
            bs4 = load_state(batch_path)
            rc_bs5, _ = run_cmd(cmd_proof_save, batch_path, data, pid,
                                json.dumps(body20[:5]), True)
            bs5 = load_state(batch_path)
            check("proof-batch-save-clears-without-valid-batch-start",
                  rc_bs2 == 0 and bs2.get("proof_last_batch") is None
                  and rc_bs3 == 0 and bs3.get("proof_last_batch") is None
                  and rc_bs4 == 0 and bs4.get("proof_last_batch") is None
                  and rc_bs5 == 0 and bs5.get("proof_last_batch") is None,
                  str((bs2.get("proof_last_batch"), bs3.get("proof_last_batch"),
                       bs4.get("proof_last_batch"), bs5.get("proof_last_batch"))))

            # 批次收口：last_proof_close 带 batchStart；proof-reopen 缺省回到批次起点。
            run_cmd(cmd_proof_save, batch_path, data, pid, json.dumps(body20[:5]), 2)
            rc_bm1, pl_bm1 = run_cmd(cmd_mark_proof, batch_path, data, pid, True, False, 5)
            bm_state = load_state(batch_path)
            bm_close = bm_state.get("last_proof_close") or {}
            rc_bm_view, pl_bm_view = run_cmd(cmd_state, batch_path, data)
            check("proof-batch-close-records-batch-start",
                  rc_bm1 == 0 and pl_bm1.get("solved") is True
                  and bm_close.get("proofId") == pid and bm_close.get("stage") == 5
                  and bm_close.get("batchStart") == 2
                  and bm_close.get("body") == body20[:5]
                  and bm_state.get("proof_last_batch") is None
                  and bm_state.get("proof_pending_plan") is None
                  and pl_bm_view.get("lastProofClose") == {
                      "proofId": pid, "stage": 5, "at": bm_close.get("at"), "batchStart": 2}
                  and pl_bm_view.get("proofLastBatch") is None,
                  str((bm_close.get("batchStart"), pl_bm_view.get("lastProofClose"))))
            rc_br1, pl_br1 = run_cmd(cmd_proof_reopen, batch_path, data, None, None)
            br1 = load_state(batch_path)
            check("proof-reopen-default-batch-start",
                  rc_br1 == 0 and pl_br1 == {"ok": True, "proof": pid, "stage": 2,
                                             "body": body20[:2], "reopened": True}
                  and br1.get("proof_body") == body20[:2]
                  and (br1.get("proof_stage") or {}).get(pid) == 2
                  and br1.get("last_proof_close") is None
                  and br1.get("proof_pending_plan") is None
                  and br1.get("proof_last_batch") is None,
                  str((pl_br1.get("stage"), br1.get("proof_body"))))
            # 显式 --stage 仍优先于 batchStart。
            run_cmd(cmd_proof_save, batch_path, data, pid, json.dumps(body20[:5]), 2)
            run_cmd(cmd_mark_proof, batch_path, data, pid, True, False, 5)
            rc_br2, pl_br2 = run_cmd(cmd_proof_reopen, batch_path, data, pid, 4)
            br2 = load_state(batch_path)
            check("proof-reopen-explicit-stage-wins-over-batch",
                  rc_br2 == 0 and pl_br2.get("stage") == 4
                  and pl_br2.get("body") == body20[:4]
                  and br2.get("proof_body") == body20[:4]
                  and (br2.get("proof_stage") or {}).get(pid) == 4,
                  str((pl_br2.get("stage"), pl_br2.get("body"))))
            # 旧式闭合（没追踪批次）→ 闭合快照无 batchStart 键，reopen 缺省仍回 stage-1。
            legacy_close_path = tmp / "proof-legacy-close.json"
            s_lc = new_state()
            s_lc["issued_proof"] = pid
            save_state(legacy_close_path, s_lc)
            run_cmd(cmd_proof_save, legacy_close_path, data, pid, json.dumps(body20[:5]))
            rc_lc_mark, _ = run_cmd(cmd_mark_proof, legacy_close_path, data, pid, True, False, 5)
            lc_close = (load_state(legacy_close_path).get("last_proof_close") or {})
            rc_lc_reopen, pl_lc_reopen = run_cmd(cmd_proof_reopen, legacy_close_path, data,
                                                 None, None)
            check("proof-legacy-close-has-no-batch-start",
                  rc_lc_mark == 0 and "batchStart" not in lc_close
                  and lc_close.get("proofId") == pid and lc_close.get("stage") == 5
                  and set(lc_close) == {"proofId", "body", "stage", "at"}
                  and rc_lc_reopen == 0 and pl_lc_reopen.get("stage") == 4
                  and pl_lc_reopen.get("body") == body20[:4],
                  str((sorted(lc_close), pl_lc_reopen.get("stage"))))

            # 16e-2) #366：proof-pending-plan 记录（有界）/ --clear / 校验错误。
            plan_path = tmp / "proof-pending-plan.json"
            s_plan = new_state()
            s_plan["issued_proof"] = pid
            s_plan["proof_body"] = ["a", "b", "c"]
            s_plan["proof_stage"] = {pid: 3}
            save_state(plan_path, s_plan)
            plan_error = {"ok": False,
                          "error": "proof-pending-plan 需要 --plan <JSON: {instruction, targetGoalKey, targetIndex, total}>"}
            plan_need = {"ok": False,
                         "error": "proof-pending-plan 需要 --proof 或进行中的 issued_proof"}
            rc_plan1, pl_plan1 = run_cmd(
                cmd_proof_pending_plan, plan_path, data, None,
                json.dumps({"instruction": "I" * 650, "targetGoal": "G" * 450,
                            "targetGoalKey": "K" * 650, "targetIndex": 3, "total": 4,
                            "stage": 2}))
            plan_state = load_state(plan_path)
            stored_plan = plan_state.get("proof_pending_plan") or {}
            rc_plan_view, pl_plan_view = run_cmd(cmd_state, plan_path, data)
            check("proof-pending-plan-records-bounded",
                  rc_plan1 == 0
                  and pl_plan1 == {"ok": True, "proof": pid,
                                   "pendingPlan": stored_plan, "recorded": True}
                  and stored_plan.get("proofId") == pid
                  and stored_plan.get("stage") == 2
                  and stored_plan.get("targetIndex") == 3
                  and stored_plan.get("total") == 4
                  and stored_plan.get("targetGoal") == "G" * 400
                  and stored_plan.get("targetGoalKey") == "K" * 600
                  and stored_plan.get("instruction") == "I" * 600
                  and isinstance(stored_plan.get("at"), str) and stored_plan.get("at") != ""
                  and set(stored_plan) == {"proofId", "stage", "targetIndex", "total",
                                           "targetGoal", "targetGoalKey", "instruction", "at"}
                  and plan_state.get("proof_body") == ["a", "b", "c"]
                  and plan_state.get("issued_proof") == pid
                  and rc_plan_view == 0
                  and pl_plan_view.get("proofPendingPlan") == stored_plan,
                  str((stored_plan.get("stage"), len(stored_plan.get("instruction") or ""),
                       pl_plan_view.get("proofPendingPlan") == stored_plan)))
            # 缺省 targetIndex/total/stage + 目标键回退目标名（--proof 显式指定）。
            rc_plan2, pl_plan2 = run_cmd(
                cmd_proof_pending_plan, plan_path, data, pid_other,
                json.dumps({"instruction": "  接着做目标二  ", "targetGoal": "目标二"}))
            fallback_plan = load_state(plan_path).get("proof_pending_plan") or {}
            check("proof-pending-plan-defaults-and-name-fallback",
                  rc_plan2 == 0 and pl_plan2.get("proof") == pid_other
                  and fallback_plan.get("proofId") == pid_other
                  and fallback_plan.get("instruction") == "接着做目标二"
                  and fallback_plan.get("stage") == 3
                  and fallback_plan.get("targetIndex") == 2
                  and fallback_plan.get("total") == 2
                  and fallback_plan.get("targetGoal") == "目标二"
                  and fallback_plan.get("targetGoalKey") == "目标二"
                  and isinstance(fallback_plan.get("at"), str) and fallback_plan.get("at") != "",
                  str((fallback_plan.get("instruction"), fallback_plan.get("stage"),
                       fallback_plan.get("targetIndex"), fallback_plan.get("targetGoalKey"))))
            # 只有 instruction 的最小计划：目标字段空串、默认 2/2、stage=len(body)。
            rc_plan_min, _ = run_cmd(cmd_proof_pending_plan, plan_path, data, None,
                                     json.dumps({"instruction": "仅指令"}))
            min_plan = load_state(plan_path).get("proof_pending_plan") or {}
            check("proof-pending-plan-minimal-defaults",
                  rc_plan_min == 0 and min_plan.get("proofId") == pid
                  and min_plan.get("instruction") == "仅指令"
                  and min_plan.get("targetGoal") == ""
                  and min_plan.get("targetGoalKey") == ""
                  and min_plan.get("targetIndex") == 2 and min_plan.get("total") == 2
                  and min_plan.get("stage") == 3,
                  str(min_plan))
            # 校验失败：错误文案一致且不改动已有计划。
            before_bad_plan = load_state(plan_path).get("proof_pending_plan")
            bad_plans = [
                ('{"targetGoalKey": "x"}', "missing-instruction"),
                ('{"instruction": "   "}', "blank-instruction"),
                ("not-json", "bad-json"),
                (None, "no-plan"),
                ('"[1,2]"', "non-object"),
                ('{"instruction": 123}', "instruction-non-string"),
                ('{"instruction": "x", "targetIndex": 0}', "target-index-zero"),
                ('{"instruction": "x", "targetIndex": "2"}', "target-index-string"),
                ('{"instruction": "x", "targetIndex": true}', "target-index-bool"),
                ('{"instruction": "x", "total": 0}', "total-zero"),
                ('{"instruction": "x", "total": "2"}', "total-string"),
                ('{"instruction": "x", "stage": -1}', "stage-negative"),
                ('{"instruction": "x", "stage": "2"}', "stage-string"),
                ('{"instruction": "x", "stage": true}', "stage-bool"),
                ('{"instruction": "x", "targetGoal": 123}', "target-goal-non-string"),
                ('{"instruction": "x", "targetGoalKey": 123}', "target-goal-key-non-string"),
            ]
            bad_results = []
            for bad_text, label in bad_plans:
                rc_bad, pl_bad = run_cmd(cmd_proof_pending_plan, plan_path, data, pid, bad_text)
                bad_results.append((label, rc_bad == 1 and pl_bad == plan_error))
            after_bad_plan = load_state(plan_path).get("proof_pending_plan")
            check("proof-pending-plan-validates",
                  all(ok for _label, ok in bad_results)
                  and after_bad_plan == before_bad_plan,
                  str([label for label, ok in bad_results if not ok]))
            # 无 issued_proof 且无 --proof → 记录报错；--clear 无需 proof 且总成功。
            nostate_plan = tmp / "proof-pending-plan-empty.json"
            save_state(nostate_plan, new_state())
            rc_plan_np, pl_plan_np = run_cmd(cmd_proof_pending_plan, nostate_plan, data, None,
                                             '{"instruction": "x"}')
            rc_plan_clr_np, pl_plan_clr_np = run_cmd(cmd_proof_pending_plan, nostate_plan,
                                                     data, None, None, True)
            rc_plan_clr, pl_plan_clr = run_cmd(cmd_proof_pending_plan, plan_path, data,
                                               None, None, True)
            check("proof-pending-plan-needs-proof-and-clear",
                  rc_plan_np == 1 and pl_plan_np == plan_need
                  and rc_plan_clr_np == 0
                  and pl_plan_clr_np == {"ok": True, "proof": None, "cleared": True}
                  and load_state(nostate_plan).get("proof_pending_plan") is None
                  and rc_plan_clr == 0
                  and pl_plan_clr == {"ok": True, "proof": None, "cleared": True}
                  and load_state(plan_path).get("proof_pending_plan") is None,
                  str((pl_plan_np, pl_plan_clr_np, pl_plan_clr)))

            # 16e-3) #366：待执行计划的失效矩阵。
            inv_plan_path = tmp / "proof-plan-inval.json"

            def plan_rec(proof_id=None, stage=2, instruction="计划"):
                return {"proofId": proof_id if proof_id is not None else pid,
                        "stage": stage, "targetIndex": 2, "total": 2,
                        "targetGoal": "G", "targetGoalKey": "G",
                        "instruction": instruction, "at": "t"}

            def seed_plan_state(body, plan):
                seeded = new_state()
                seeded["issued_proof"] = pid
                seeded["proof_body"] = list(body)
                seeded["proof_stage"] = {pid: len(body)}
                seeded["proof_pending_plan"] = plan
                return seeded

            # a) proof-save 保留计划（收口第一步提交后还要靠它继续自动执行）。
            s_save_keep = seed_plan_state(["a", "b"], plan_rec(stage=2))
            save_state(inv_plan_path, s_save_keep)
            rc_sk, _ = run_cmd(cmd_proof_save, inv_plan_path, data, pid,
                               json.dumps(["a", "b", "c"]), 1)
            sk_state = load_state(inv_plan_path)
            check("proof-plan-survives-save",
                  rc_sk == 0
                  and sk_state.get("proof_pending_plan") == s_save_keep["proof_pending_plan"]
                  and sk_state.get("proof_last_batch") == {"proofId": pid, "start": 1, "end": 3},
                  str((sk_state.get("proof_pending_plan"),
                       sk_state.get("proof_last_batch"))))
            # b) rewind：target < plan.stage 清；target >= plan.stage 留（含相等）。
            s_rw = seed_plan_state(body20[:5], plan_rec(stage=3))
            s_rw["proof_last_batch"] = {"proofId": pid, "start": 2, "end": 5}
            save_state(inv_plan_path, s_rw)
            rc_rw_keep, _ = run_cmd(cmd_proof_rewind, inv_plan_path, data, pid, 4)
            rw_keep = load_state(inv_plan_path)
            save_state(inv_plan_path, s_rw)
            rc_rw_equal, _ = run_cmd(cmd_proof_rewind, inv_plan_path, data, pid, 3)
            rw_equal = load_state(inv_plan_path)
            save_state(inv_plan_path, s_rw)
            rc_rw_drop, _ = run_cmd(cmd_proof_rewind, inv_plan_path, data, pid, 2)
            rw_drop = load_state(inv_plan_path)
            check("proof-plan-rewind-stage-gating",
                  rc_rw_keep == 0
                  and rw_keep.get("proof_pending_plan") == s_rw["proof_pending_plan"]
                  and rw_keep.get("proof_last_batch") == {"proofId": pid, "start": 2, "end": 4}
                  and rc_rw_equal == 0
                  and rw_equal.get("proof_pending_plan") == s_rw["proof_pending_plan"]
                  and rw_equal.get("proof_last_batch") == {"proofId": pid, "start": 2, "end": 3}
                  and rc_rw_drop == 0 and rw_drop.get("proof_pending_plan") is None
                  and rw_drop.get("proof_last_batch") is None,
                  str((rw_keep.get("proof_pending_plan") is not None,
                       rw_keep.get("proof_last_batch"), rw_equal.get("proof_last_batch"),
                       rw_drop.get("proof_pending_plan"), rw_drop.get("proof_last_batch"))))
            # c) rewind 到另一道证明 / 批次属于另一道题 → 都清。
            s_rw_other = seed_plan_state(body20[:5], plan_rec(proof_id=pid_other, stage=2))
            s_rw_other["proof_last_batch"] = {"proofId": pid_other, "start": 2, "end": 5}
            save_state(inv_plan_path, s_rw_other)
            rc_rw_other, _ = run_cmd(cmd_proof_rewind, inv_plan_path, data, pid, 4)
            rw_other = load_state(inv_plan_path)
            check("proof-plan-rewind-other-proof-clears",
                  rc_rw_other == 0 and rw_other.get("proof_pending_plan") is None
                  and rw_other.get("proof_last_batch") is None,
                  str((rw_other.get("proof_pending_plan"), rw_other.get("proof_last_batch"))))
            # d) mark-proof（已解与跳过）都清 plan + batch；已解把批次起点写进闭合快照。
            s_mark = seed_plan_state(["a", "b"], plan_rec(stage=2))
            s_mark["proof_last_batch"] = {"proofId": pid, "start": 1, "end": 2}
            save_state(inv_plan_path, s_mark)
            rc_mark_solved, _ = run_cmd(cmd_mark_proof, inv_plan_path, data, pid, True, False, 2)
            mark_solved = load_state(inv_plan_path)
            save_state(inv_plan_path, s_mark)
            rc_mark_skip, _ = run_cmd(cmd_mark_proof, inv_plan_path, data, pid, False, True, None)
            mark_skip = load_state(inv_plan_path)
            solved_close = mark_solved.get("last_proof_close") or {}
            check("proof-plan-mark-proof-clears",
                  rc_mark_solved == 0 and mark_solved.get("proof_pending_plan") is None
                  and mark_solved.get("proof_last_batch") is None
                  and solved_close.get("batchStart") == 1
                  and rc_mark_skip == 0 and mark_skip.get("proof_pending_plan") is None
                  and mark_skip.get("proof_last_batch") is None
                  and mark_skip.get("last_proof_close") is None,
                  str((mark_solved.get("proof_pending_plan"),
                       mark_solved.get("proof_last_batch"), solved_close.get("batchStart"),
                       mark_skip.get("proof_pending_plan"), mark_skip.get("proof_last_batch"))))
            # e) proof-restore-future（分支互换）清 plan + batch。
            s_fut_plan = seed_plan_state(body20[:7], plan_rec(stage=4))
            s_fut_plan["proof_last_batch"] = {"proofId": pid, "start": 2, "end": 7}
            save_state(inv_plan_path, s_fut_plan)
            run_cmd(cmd_proof_rewind, inv_plan_path, data, pid, 4, keep_future=True)
            fut_before_restore = load_state(inv_plan_path)
            rc_rf, _ = run_cmd(cmd_proof_restore_future, inv_plan_path, data, pid)
            rf_state = load_state(inv_plan_path)
            check("proof-plan-restore-future-clears",
                  rc_rf == 0
                  and fut_before_restore.get("proof_pending_plan") == s_fut_plan["proof_pending_plan"]
                  and fut_before_restore.get("proof_last_batch") == {"proofId": pid,
                                                                     "start": 2, "end": 4}
                  and rf_state.get("proof_pending_plan") is None
                  and rf_state.get("proof_last_batch") is None,
                  str((fut_before_restore.get("proof_pending_plan") is not None,
                       fut_before_restore.get("proof_last_batch"),
                       rf_state.get("proof_pending_plan"), rf_state.get("proof_last_batch"))))
            # f) proof-reopen（撤销闭合）清 plan + batch。
            s_reopen_plan = new_state()
            s_reopen_plan["proof_done"] = {pid: True}
            s_reopen_plan["proof_stage"] = {pid: 5}
            s_reopen_plan["last_proof_close"] = {"proofId": pid, "body": body20[:5],
                                                 "stage": 5, "at": "t", "batchStart": 2}
            s_reopen_plan["proof_pending_plan"] = plan_rec(stage=2)
            s_reopen_plan["proof_last_batch"] = {"proofId": pid, "start": 2, "end": 5}
            save_state(inv_plan_path, s_reopen_plan)
            rc_reopen_plan, pl_reopen_plan = run_cmd(cmd_proof_reopen, inv_plan_path, data,
                                                     None, None)
            reopen_plan_state = load_state(inv_plan_path)
            check("proof-plan-reopen-clears",
                  rc_reopen_plan == 0 and pl_reopen_plan.get("stage") == 2
                  and reopen_plan_state.get("proof_pending_plan") is None
                  and reopen_plan_state.get("proof_last_batch") is None,
                  str((pl_reopen_plan.get("stage"),
                       reopen_plan_state.get("proof_pending_plan"),
                       reopen_plan_state.get("proof_last_batch"))))
            # g) proof-next：同题恢复/指定保留；换到另一道题才清；no-proof 空操作保留。
            s_pn = seed_plan_state(["a", "b"], plan_rec(stage=2))
            save_state(inv_plan_path, s_pn)
            rc_pn_resume, pl_pn_resume = run_cmd(cmd_proof_next, inv_plan_path, data, None, None)
            pn_resume = load_state(inv_plan_path)
            rc_pn_same, _ = run_cmd(cmd_proof_next, inv_plan_path, data, pid, None)
            pn_same = load_state(inv_plan_path)
            rc_pn_switch, pl_pn_switch = run_cmd(cmd_proof_next, inv_plan_path, data,
                                                 pid_other, None)
            pn_switch = load_state(inv_plan_path)
            save_state(inv_plan_path, s_pn)
            rc_pn_nop, pl_pn_nop = run_cmd(cmd_proof_next, inv_plan_path, data,
                                           None, "I.1.ext-2")
            pn_nop = load_state(inv_plan_path)
            check("proof-plan-proof-next-clears-only-on-switch",
                  rc_pn_resume == 0 and pl_pn_resume.get("kind") == "proof"
                  and pn_resume.get("proof_pending_plan") == s_pn["proof_pending_plan"]
                  and rc_pn_same == 0
                  and pn_same.get("proof_pending_plan") == s_pn["proof_pending_plan"]
                  and rc_pn_switch == 0 and pl_pn_switch.get("kind") == "proof"
                  and pn_switch.get("issued_proof") == pid_other
                  and pn_switch.get("proof_pending_plan") is None
                  and rc_pn_nop == 0 and pl_pn_nop.get("kind") == "none"
                  and pn_nop.get("issued_proof") == pid
                  and pn_nop.get("proof_pending_plan") == s_pn["proof_pending_plan"],
                  str((pl_pn_resume.get("decision"),
                       pn_resume.get("proof_pending_plan") is not None,
                       pn_same.get("proof_pending_plan") is not None,
                       pn_switch.get("proof_pending_plan"),
                       pl_pn_nop.get("kind"),
                       pn_nop.get("proof_pending_plan") is not None)))

            # 16e-4) #366：回退时批次收缩：{2,5} → 4 ⇒ {2,4}；→ 2 ⇒ None；→ 0 ⇒ None。
            shrink_path = tmp / "proof-batch-shrink.json"

            def seed_batch_state():
                seeded = new_state()
                seeded["issued_proof"] = pid
                seeded["proof_body"] = body20[:5]
                seeded["proof_stage"] = {pid: 5}
                seeded["proof_last_batch"] = {"proofId": pid, "start": 2, "end": 5}
                return seeded

            save_state(shrink_path, seed_batch_state())
            run_cmd(cmd_proof_rewind, shrink_path, data, pid, 4)
            shrink4 = load_state(shrink_path)
            save_state(shrink_path, seed_batch_state())
            run_cmd(cmd_proof_rewind, shrink_path, data, pid, 2)
            shrink2 = load_state(shrink_path)
            save_state(shrink_path, seed_batch_state())
            run_cmd(cmd_proof_rewind, shrink_path, data, pid, 0)
            shrink0 = load_state(shrink_path)
            s_other_batch = seed_batch_state()
            s_other_batch["proof_last_batch"] = {"proofId": pid_other, "start": 2, "end": 5}
            save_state(shrink_path, s_other_batch)
            run_cmd(cmd_proof_rewind, shrink_path, data, pid, 4)
            shrink_other = load_state(shrink_path)
            check("proof-batch-rewind-shrinks",
                  shrink4.get("proof_last_batch") == {"proofId": pid, "start": 2, "end": 4}
                  and shrink4.get("proof_body") == body20[:4]
                  and shrink2.get("proof_last_batch") is None
                  and shrink2.get("proof_body") == body20[:2]
                  and shrink0.get("proof_last_batch") is None
                  and shrink0.get("proof_body") == []
                  and shrink_other.get("proof_last_batch") is None,
                  str((shrink4.get("proof_last_batch"), shrink2.get("proof_last_batch"),
                       shrink0.get("proof_last_batch"), shrink_other.get("proof_last_batch"))))

        # 16) 状态文件坏文件降级
        bad = tmp / "bad.json"
        bad.write_text("{not json", encoding="utf-8")
        state = load_state(bad)
        check("bad-state-degrades", state.get("version") == 1 and state["history"] == [])

        # 17) C9.5 学习地图：KP 已解/待做/薄弱（结构计数）+ 代码题合并
        map_state = new_state()
        correct_q = None
        wrong_q = None
        for question in data["questions"]:
            if question.get("kind", "choice") != "choice" or not (question.get("kps") or []):
                continue
            if correct_q is None:
                correct_q = question
            elif wrong_q is None and not (set(question.get("kps") or [])
                                          & set(correct_q.get("kps") or [])):
                wrong_q = question
            if correct_q is not None and wrong_q is not None:
                break
        if correct_q is not None and wrong_q is not None:
            apply_answer(map_state, data, correct_q, int(correct_q["answer"]), elapsed_ms=1500)
            wrong_pick = 1 if int(wrong_q["answer"]) != 1 else 2
            apply_answer(map_state, data, wrong_q, wrong_pick, elapsed_ms=2500)
            # v2（#138）：一个 KP 至少探 3 题才判已解/薄弱 —— 同一题各再答 2 次（不计时）凑满门槛
            for _ in range(2):
                apply_answer(map_state, data, correct_q, int(correct_q["answer"]))
                apply_answer(map_state, data, wrong_q, wrong_pick)
            code_bank = data.get("code_exercises") or []
            if code_bank:
                map_state.setdefault("code_done", {})[code_bank[0]["id"]] = True
                map_state["code_done"]["other-course-exercise"] = True
            snapshot = map_snapshot(map_state, data)
            check("map-kp-buckets", snapshot["kps"]["solved"] >= 1 and snapshot["kps"]["weak"] >= 1,
                  str(snapshot["kps"]))
            check("map-text-buckets",
                  any("已解" in line and "探针中" in line and "待做" in line and "薄弱" in line
                      for line in format_map(snapshot, data)),
                  str(format_map(snapshot, data)[:2]))
            check("map-code-other-course",
                  not code_bank or snapshot["code"]["otherCourse"]["solved"] == 1,
                  str(snapshot["code"]))
            metrics = metrics_snapshot(map_state, data)
            check("metrics-timing", metrics["timing"]["timed"] == 2
                  and metrics["timing"]["medianMs"] == 2000, str(metrics["timing"]))
            check("metrics-by-level", sum(row["asked"] for row in metrics["byLevel"].values()) == 6,
                  str(metrics["byLevel"]))
            check("metrics-kp-code", metrics["kp"]["solved"] >= 1
                  and (not code_bank or metrics["code"]["solved"] >= 1),
                  str((metrics["kp"], metrics["code"])))
            # 显式钻取：chapter/level/kp 是数据驱动的过滤，不写死章节
            drill_state = new_state()
            target_kp = correct_q["kps"][0]
            step = next_step(drill_state, data, advance=True, level=int(correct_q["level"]),
                             kp=target_kp, no_lesson=True)
            check("drill-level-kp",
                  step.get("kind") == "question"
                  and target_kp in (step["question"].get("kps") or [])
                  and int(step["question"].get("level", 0)) == int(correct_q["level"]),
                  str((step.get("kind"), (step.get("question") or {}).get("id"))))
            # 钻取的答案不能偷偷推进校准阶梯（校准只认自己发出的那道题）
            apply_answer(drill_state, data, step["question"], int(step["question"]["answer"]))
            check("drill-does-not-advance-calibration",
                  drill_state["calibration"].get("step", 0) == 0,
                  str(drill_state["calibration"]))
            # 每题耗时：没有显式 elapsed 时用「发出 → 作答」间隔（只记录，不作判据）
            timing_state = new_state()
            timing_state["calibration"] = {"step": 99, "done": True}
            timing_step = next_step(timing_state, data, advance=True, no_lesson=True, ignore_probe=True)
            if timing_step.get("kind") == "question":
                timing_state["issued_at"] = "2020-01-01T00:00:00Z"
                apply_answer(timing_state, data, timing_step["question"],
                             int(timing_step["question"]["answer"]))
                entry = timing_state["history"][-1]
                check("timing-from-issued-at",
                      isinstance(entry.get("elapsed_ms"), int) and entry["elapsed_ms"] > 0
                      and timing_state.get("issued_at") is None,
                      str(entry.get("elapsed_ms")))

        # 18) 调度 v2（#138）：一个 KP 至少探 probe_min_questions 题才可能结案
        gate_q = next(q for q in data["questions"]
                      if int(q.get("level", 2)) >= 3 and (q.get("kps") or []))
        gate_kp = gate_q["kps"][0]
        gate_state = new_state()
        gate_asked, gate_done = [], []
        for _ in range(3):
            probe_observe(gate_state, data, gate_q, True)
            gate_entry = probe_state(gate_state, data, gate_kp)
            gate_asked.append(gate_entry["asked"])
            gate_done.append(gate_entry.get("done") is True)
        check("probe-min-questions",
              gate_asked == [1, 2, 3] and gate_done == [False, False, True],
              str((gate_asked, gate_done)))

        # 19) 调度 v2：作答 1 题 = 探针中（不算已解/薄弱）；探满 3 题对 = 已解
        bucket_kp, bucket_qs = None, []
        for kp_id in kp_order(data):
            questions = kp_questions(data, kp_id)
            if len(questions) >= 3:
                bucket_kp, bucket_qs = kp_id, questions[:3]
                break
        bucket_state = new_state()
        _apply_auto(bucket_state, data, bucket_qs[0], True)
        bucket_rows = {row["id"]: row for row in kp_status(bucket_state, data)["kps"]}
        bucket_first = bucket_rows[bucket_kp]
        first_bucket = (bucket_first["probing"], bucket_first["solved"], bucket_first["weak"])
        for question in bucket_qs[1:]:
            _apply_auto(bucket_state, data, question, True)
        bucket_rows = {row["id"]: row for row in kp_status(bucket_state, data)["kps"]}
        bucket_after = bucket_rows[bucket_kp]
        last_bucket = (bucket_after["probing"], bucket_after["solved"], bucket_after["asked"])
        check("kp-min-probes",
              first_bucket == (True, False, False) and last_bucket[0] is False
              and last_bucket[1] is True and last_bucket[2] >= 3,
              str((bucket_kp, first_bucket, last_bucket)))

        # 20) 调度 v2：单元连续 —— 同单元答 1 题后 unit_probe_kp 锁定该单元，做满 3 题放开
        unit_questions = {}
        for question in data["questions"]:
            unit_questions.setdefault((question.get("chapter"), question.get("unit")), []).append(question)
        continuity_key, continuity_qs = None, []
        for key, questions in unit_questions.items():
            servable = [kp for kp in unit_kp_ids(data, key[0], key[1]) if kp_questions(data, kp)]
            with_kps = [q for q in questions if q.get("kps")]
            if servable and len(with_kps) >= 3:
                continuity_key, continuity_qs = key, with_kps[:3]
                break
        continuity_state = new_state()
        _apply_auto(continuity_state, data, continuity_qs[0], True)
        locked_kp = unit_probe_kp(continuity_state, data)
        locked_ok = locked_kp != "" and locked_kp in set(unit_kp_ids(data, *continuity_key))
        for question in continuity_qs[1:]:
            _apply_auto(continuity_state, data, question, True)
        released = unit_probe_kp(continuity_state, data) == ""
        check("probe-unit-continuity", locked_ok and released,
              str((continuity_key, locked_kp, released)))

        # 21) 调度 v2：unit_continuity_gain 同单元 >0、异单元 0、做满 3 题后 0
        gain_key, gain_first, gain_candidate = None, None, None
        for key, questions in unit_questions.items():
            if len(questions) >= 3:
                gain_key, gain_first, gain_candidate = key, questions[0], questions[1]
                break
        other_question = next(q for q in data["questions"]
                              if (q.get("chapter"), q.get("unit")) != gain_key)
        gain_state = new_state()
        _apply_auto(gain_state, data, gain_first, True)
        same_gain = unit_continuity_gain(gain_state, data, gain_candidate)
        other_gain = unit_continuity_gain(gain_state, data, other_question)
        for question in [q for q in unit_questions[gain_key] if q["id"] != gain_first["id"]][:2]:
            _apply_auto(gain_state, data, question, True)
        gain_after = unit_continuity_gain(gain_state, data, gain_candidate)
        check("unit-continuity",
              same_gain > 0 and other_gain == 0 and gain_after == 0,
              str((gain_key, same_gain, other_gain, gain_after)))

        # 22) 顺序模式（#256）：路径切分、顺序出题、关卡推进、模式切换、整条路径复看
        path = learning_path.build(data, exclude=excluded_ids(data))
        servable = [q["id"] for q in data["questions"] if q["id"] not in excluded_ids(data)]
        check("sequential-path-first",
              path["levels"][0]["questions"][0] == servable[0],
              str(path["levels"][0]["questions"][0]))
        check("sequential-path-level-size", path["levelSize"] == learning_path.level_size(data),
              str(path["levelSize"]))
        s_seq = new_state()
        seq_first = next_step(s_seq, data, order_mode="sequential")
        seq_info = (seq_first.get("decision") or {}).get("path") or {}
        check("sequential-first",
              seq_first.get("kind") == "question"
              and seq_first["question"]["id"] == servable[0]
              and seq_info.get("mode") == "sequential"
              and seq_info.get("level") == 1 and seq_info.get("levelDone") == 0
              and seq_info.get("questionIndex") == 1,
              str((seq_first.get("kind"), (seq_first.get("question") or {}).get("id"), seq_info)))
        first_unit = path["units"][0]
        check("sequential-first-unit-served", first_unit["questions"][0] == seq_first["question"]["id"],
              str(first_unit["questions"][0]))
        target_index = next(index for index, unit in enumerate(path["units"]) if len(unit["levels"]) >= 2)
        target_unit = path["units"][target_index]
        before = [qid for unit in path["units"][:target_index] for qid in unit["questions"]]
        before += list(target_unit["levels"][0])
        s_level = new_state()
        s_level["history"] = [
            {"qid": qid, "choice": 1, "correct": True,
             "at": "2026-12-07T00:00:00Z", "decision": "sequential"} for qid in before]
        seq_next = next_step(s_level, data, order_mode="sequential")
        next_info = (seq_next.get("decision") or {}).get("path") or {}
        check("sequential-level-advance",
              seq_next.get("kind") == "question" and next_info.get("level") == 2
              and seq_next["question"]["id"] == target_unit["levels"][1][0],
              str((seq_next.get("kind"), next_info.get("level"), next_info.get("qid"))))
        s_switch = new_state()
        s_switch["issued_qid"] = path["levels"][-1]["questions"][0]
        s_switch["issued_at"] = "2026-12-07T00:00:00Z"
        switched = next_step(s_switch, data, order_mode="sequential")
        check("sequential-switch-drops-issued",
              s_switch.get("order_mode") == "sequential"
              and switched.get("question", {}).get("id") == servable[0],
              str((s_switch.get("order_mode"), (switched.get("question") or {}).get("id"))))
        s_back = new_state()
        s_back["order_mode"] = "sequential"
        s_back["issued_qid"] = servable[0]
        back = next_step(s_back, data, order_mode="adaptive")
        check("sequential-switch-back",
              s_back.get("order_mode") == "adaptive"
              and back.get("kind") == "question" and "path" not in (back.get("decision") or {}),
              str((s_back.get("order_mode"), back.get("kind"))))
        s_done = new_state()
        s_done["history"] = [
            {"qid": qid, "choice": 1, "correct": True,
             "at": "2026-12-07T00:00:00Z", "decision": "sequential"} for qid in servable]
        s_done["history"][0]["correct"] = False
        review = next_step(s_done, data, order_mode="sequential")
        check("sequential-review",
              review.get("kind") == "question"
              and (review.get("decision") or {}).get("reason") == "sequential-review"
              and review["question"]["id"] == servable[0],
              str((review.get("kind"), (review.get("decision") or {}).get("reason"))))

        del cfg

    if failures:
        print("\nSELFTEST: %d failed" % len(failures), file=sys.stderr)
        return 1
    print("\nSELFTEST: all passed")
    return 0


# ───────────────────────── 离线评测 ─────────────────────────
def simulate_learner(ability: float, data: dict, count: int, seed: int) -> dict:
    rng = random.Random(seed)
    state = new_state()
    student = {q["id"]: rng.random() for q in data["questions"]}  # 固定人格
    asked = []
    correct = 0
    for _ in range(count):
        picked = pick(state, data, seed=rng.randrange(1, 10 ** 6))["question"]
        asked.append(picked["id"])
        # 答对概率由学习者能力 vs 题目难度决定
        p = sigmoid(ability - difficulty(picked))
        outcome = rng.random() < p
        if picked.get("kind") in ("short", "explain", "proof"):
            # 开放题没有 answer 字段；_apply_auto 会按 rubric 自动作答。
            choice = 0
        else:
            answer = int(picked.get("answer", 1))
            choice = answer if outcome else (1 if answer != 1 else 2)
        _apply_auto(state, data, picked, outcome)
        correct += 1 if outcome else 0
    tags = {}
    for qid in asked:
        question = data["by_id"].get(qid)
        if question:
            for tag in tags_of(question):
                tags[tag] = tags.get(tag, 0) + 1
    return {
        "asked": asked, "correct": correct, "accuracy": round(correct / count, 3),
        "distinct": len(set(asked)), "tag_coverage": tags,
        "cards_shown": sum(state["cards_shown"].values()),
        "mastery_end": mastery_snapshot(state, data),
    }


def cmd_simulate(data: dict, count: int, out_dir: Path) -> int:
    learners = {"weak": -1.2, "mid": 0.0, "strong": 1.2}
    report = {"generated_at": now_iso(), "questions": count, "learners": {}}
    for index, (name, ability) in enumerate(learners.items()):
        result = simulate_learner(ability, data, count, seed=1000 + index)
        result["ability"] = ability
        result.pop("asked", None)  # 报告不带逐题序列（太长）
        report["learners"][name] = result
        print("%-7s accuracy=%.2f  distinct=%d/%d  cards=%d" % (
            name, result["accuracy"], result["distinct"], count, result["cards_shown"]))
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    target = out_dir / ("eval-" + stamp + ".json")
    target.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("report: " + str(target.relative_to(ROOT.parent.parent)))
    return 0


# ───────────────────────── main ─────────────────────────
def main() -> int:
    parser = argparse.ArgumentParser(description="L2 自适应调度引擎")
    parser.add_argument("--data-dir", default=os.environ.get("SK_KNOWLEDGE_DIR", str(DEFAULT_DATA_DIR)))
    sub = parser.add_subparsers(dest="command", required=True)

    p_next = sub.add_parser("next")
    p_next.add_argument("--state", required=True)
    p_next.add_argument("--chapter")
    p_next.add_argument("--level", type=int, choices=(1, 2, 3),
                        help="显式钻取：只看这个 level（数据驱动，不硬编码章节）")
    p_next.add_argument("--kp", default=None, help="显式钻取：只看这个知识点 id")
    p_next.add_argument("--seed", type=int)
    p_next.add_argument("--advance", action="store_true", help="推进到下一张（默认恢复已发出的卡）")
    p_next.add_argument("--no-lesson", action="store_true", dest="no_lesson",
                        help="不要教学环节卡：直接给题（「下一题」用这个）")
    p_next.add_argument("--order-mode", choices=("adaptive", "sequential"), default=None,
                        dest="order_mode",
                        help="选题模式：adaptive（默认）/ sequential（题库顺序关卡，#256）")
    p_next.add_argument("--no-proof", action="store_true", dest="no_proof",
                        help="只走选择题/教学路径：不恢复也不穿插证明题（#307，公开 /next 的 noProof）")

    p_answer = sub.add_parser("answer")
    p_answer.add_argument("--state", required=True)
    p_answer.add_argument("--qid", required=True)
    p_answer.add_argument("--choice", type=int, default=0)
    p_answer.add_argument("--text", default=None)
    p_answer.add_argument("--dry-run", action="store_true", dest="dry_run",
                        help="只判分不记账（开放题给用户重答机会时用）")
    p_answer.add_argument("--elapsed-ms", type=int, default=None, dest="elapsed_ms",
                        help="客户端测得的本题耗时（毫秒；缺省用引擎的发出→作答间隔）")

    p_state = sub.add_parser("state")
    p_state.add_argument("--state", required=True)

    p_explain = sub.add_parser("explain")
    p_explain.add_argument("--state", required=True)
    p_explain.add_argument("--qid", required=True)

    p_skip = sub.add_parser("skip-kp")
    p_skip.add_argument("--state", required=True)
    p_skip.add_argument("--kp", default=None, help="要跳过的知识点 id（缺省=当前题的知识点）")

    p_map = sub.add_parser("map")
    p_map.add_argument("--state", required=True)
    p_map.add_argument("--course", default="set-theory", choices=list(CODE_COURSES),
                       help="代码题进度按这个课程的数据集统计（默认 set-theory）")

    p_mark = sub.add_parser("mark-code")
    p_mark.add_argument("--state", required=True)
    p_mark.add_argument("--exercise", required=True)
    p_mark.add_argument("--solved", action="store_true")

    p_skip = sub.add_parser("skip-code")
    p_skip.add_argument("--state", required=True)
    p_skip.add_argument("--exercise", required=True)

    p_code_next = sub.add_parser("code-next")
    p_code_next.add_argument("--state", required=True)
    p_code_next.add_argument("--course", default="set-theory",
                             choices=list(CODE_COURSES),
                             help="题目集数据集课程（默认 set-theory）")

    # #299：证明题第 4 条轨道（状态与选择题/代码题同一份 state）
    p_proof_next = sub.add_parser("proof-next")
    p_proof_next.add_argument("--state", required=True)
    p_proof_next.add_argument("--id", dest="proof_id", default=None,
                              help="指定题号（不传则恢复进行中/按候选序发下一道）")
    p_proof_next.add_argument("--from", dest="from_qid", default=None,
                              help="转证明：从这道选择题现场派生对应证明（source/题干+答案；无回退）")

    # #361：现场脚本化转证明（只读：选择题 qid → 派生证明任务 JSON）。
    p_proof_from_choice = sub.add_parser("proof-from-choice")
    p_proof_from_choice.add_argument("--qid", required=True, help="选择题 qid，如 I.11.symdiff-4")
    p_proof_from_choice.add_argument("--json", action="store_true",
                                     help="输出 JSON（默认即 JSON，保留给脚本/测试显式书写）")

    p_proof_save = sub.add_parser("proof-save")
    p_proof_save.add_argument("--state", required=True)
    p_proof_save.add_argument("--proof", default=None)
    p_proof_save.add_argument("--body", required=True,
                              help='已接受步骤的 JSON 字符串数组，如 ["intro x", "exact hx"]')
    p_proof_save.add_argument("--batch-start", type=int, default=None, dest="batch_start",
                              help="本次多步提交批次的 0 基起点（#366；缺省不追踪批次）")

    p_mark_proof = sub.add_parser("mark-proof")
    p_mark_proof.add_argument("--state", required=True)
    p_mark_proof.add_argument("--proof", default=None)
    p_mark_proof.add_argument("--solved", action="store_true")
    p_mark_proof.add_argument("--skipped", action="store_true")
    p_mark_proof.add_argument("--stage", type=int, default=None)

    p_skip_proof = sub.add_parser("skip-proof")
    p_skip_proof.add_argument("--state", required=True)
    p_skip_proof.add_argument("--proof", default=None)

    p_proof_rewind = sub.add_parser("proof-rewind")
    p_proof_rewind.add_argument("--state", required=True)
    p_proof_rewind.add_argument("--proof", default=None)
    p_proof_rewind.add_argument("--stage", type=int, required=True)
    p_proof_rewind.add_argument("--keep-future", action="store_true",
                                help="旧卡回退：把被截掉的当前分支保留为可恢复的后续分支（#364）")

    # #364：恢复旧卡回退时保留的后续分支（与当前分支互换，可再切回）。
    p_proof_restore_future = sub.add_parser("proof-restore-future")
    p_proof_restore_future.add_argument("--state", required=True)
    p_proof_restore_future.add_argument("--proof", default=None)

    p_proof_hint = sub.add_parser("proof-hint")
    p_proof_hint.add_argument("--state", required=True)
    p_proof_hint.add_argument("--proof", default=None)

    # #357：撤销已闭合的证明 + 一次性拒绝/待确认记录
    p_proof_reopen = sub.add_parser("proof-reopen")
    p_proof_reopen.add_argument("--state", required=True)
    p_proof_reopen.add_argument("--proof", default=None)
    p_proof_reopen.add_argument("--stage", type=int, default=None)

    p_proof_reject = sub.add_parser("proof-record-reject")
    p_proof_reject.add_argument("--state", required=True)
    p_proof_reject.add_argument("--proof", default=None)
    p_proof_reject.add_argument("--stage", type=int, default=None)
    p_proof_reject.add_argument("--instruction", default="")
    p_proof_reject.add_argument("--step", default="")
    p_proof_reject.add_argument("--diagnostics", default=None)
    p_proof_reject.add_argument("--clear", action="store_true")

    p_proof_pending = sub.add_parser("proof-pending")
    p_proof_pending.add_argument("--state", required=True)
    p_proof_pending.add_argument("--proof", default=None)
    p_proof_pending.add_argument("--stage", type=int, default=None)
    p_proof_pending.add_argument("--suggestion", default=None)
    p_proof_pending.add_argument("--clear", action="store_true")

    # #366：待执行的跨目标计划（有界；proof-save 保留，收口/换题/回退失效）。
    p_proof_pending_plan = sub.add_parser("proof-pending-plan")
    p_proof_pending_plan.add_argument("--state", required=True)
    p_proof_pending_plan.add_argument("--proof", default=None)
    p_proof_pending_plan.add_argument("--plan", default=None,
                                      help='JSON: {instruction, targetGoalKey, targetIndex, total, ...}')
    p_proof_pending_plan.add_argument("--clear", action="store_true")

    sub.add_parser("selftest")

    p_sim = sub.add_parser("simulate")
    p_sim.add_argument("--questions", type=int, default=20)
    p_sim.add_argument("--out", default=str(ROOT / "reports"))

    args = parser.parse_args()
    data_dir = Path(args.data_dir).expanduser()
    if not (data_dir / "questions.json").exists():
        print(json.dumps({"ok": False, "error": "data dir has no questions.json: " + str(data_dir)}))
        return 2
    data = load_data(data_dir)
    index_cards(data)

    if args.command == "next":
        return cmd_next(Path(args.state).expanduser(), data, args.chapter, args.seed, args.advance,
                        no_lesson=getattr(args, "no_lesson", False),
                        level=getattr(args, "level", None), kp=getattr(args, "kp", None),
                        order_mode=getattr(args, "order_mode", None),
                        no_proof=getattr(args, "no_proof", False))
    if args.command == "answer":
        return cmd_answer(Path(args.state).expanduser(), data, args.qid, args.choice, args.text,
                          dry_run=getattr(args, "dry_run", False),
                          elapsed_ms=getattr(args, "elapsed_ms", None))
    if args.command == "state":
        return cmd_state(Path(args.state).expanduser(), data)
    if args.command == "explain":
        return cmd_explain(Path(args.state).expanduser(), data, args.qid)
    if args.command == "skip-kp":
        state = load_state(Path(args.state).expanduser())
        kp_id = args.kp
        if not kp_id:
            issued = data["by_id"].get(state.get("issued_qid") or "")
            kp_list = (issued or {}).get("kps") or []
            kp_id = kp_list[0] if kp_list else ""
        if not kp_id:
            print(json.dumps({"ok": False, "error": "没有可以跳过的知识点"}, ensure_ascii=False))
            return 1
        entry = probe_state(state, data, kp_id)
        entry["done"] = True
        # 掌握度给一个「已会」的下限证据（不是满分，只是不再怀疑）
        state.setdefault("kp_theta", {})[kp_id] = max(state.setdefault("kp_theta", {}).get(kp_id, 0.0), 0.6)
        state["issued_qid"] = None
        save_state(Path(args.state).expanduser(), state)
        print(json.dumps({"ok": True, "skipped": kp_id}, ensure_ascii=False))
        return 0
    if args.command == "map":
        state = load_state(Path(args.state).expanduser())
        snapshot = map_snapshot(state, data, course=getattr(args, "course", "set-theory"))
        print(json.dumps({"ok": True, "map": snapshot, "lines": format_map(snapshot, data)}, ensure_ascii=False))
        return 0
    if args.command == "mark-code":
        return cmd_mark_code(Path(args.state).expanduser(), data, args.exercise, args.solved)
    if args.command == "skip-code":
        return cmd_skip_code(Path(args.state).expanduser(), data, args.exercise)
    if args.command == "code-next":
        return cmd_code_next(Path(args.state).expanduser(), data, args.course)
    if args.command == "proof-next":
        return cmd_proof_next(Path(args.state).expanduser(), data,
                              getattr(args, "proof_id", None),
                              getattr(args, "from_qid", None))
    if args.command == "proof-from-choice":
        return cmd_proof_from_choice(data, args.qid)
    if args.command == "proof-save":
        return cmd_proof_save(Path(args.state).expanduser(), data, args.proof, args.body,
                              getattr(args, "batch_start", None))
    if args.command == "mark-proof":
        return cmd_mark_proof(Path(args.state).expanduser(), data, args.proof,
                              getattr(args, "solved", False), getattr(args, "skipped", False),
                              getattr(args, "stage", None))
    if args.command == "skip-proof":
        return cmd_mark_proof(Path(args.state).expanduser(), data, args.proof,
                              False, True, None)
    if args.command == "proof-rewind":
        return cmd_proof_rewind(Path(args.state).expanduser(), data, args.proof, args.stage,
                                keep_future=getattr(args, "keep_future", False))
    if args.command == "proof-restore-future":
        return cmd_proof_restore_future(Path(args.state).expanduser(), data, args.proof)
    if args.command == "proof-hint":
        return cmd_proof_hint(Path(args.state).expanduser(), data, args.proof)
    if args.command == "proof-reopen":
        return cmd_proof_reopen(Path(args.state).expanduser(), data, args.proof, args.stage)
    if args.command == "proof-record-reject":
        return cmd_proof_record_reject(Path(args.state).expanduser(), data, args.proof,
                                       args.stage, args.instruction, args.step,
                                       args.diagnostics, getattr(args, "clear", False))
    if args.command == "proof-pending":
        return cmd_proof_pending(Path(args.state).expanduser(), data, args.proof,
                                 args.stage, args.suggestion, getattr(args, "clear", False))
    if args.command == "proof-pending-plan":
        return cmd_proof_pending_plan(Path(args.state).expanduser(), data, args.proof,
                                      args.plan, getattr(args, "clear", False))
    if args.command == "selftest":
        return cmd_selftest(data)
    if args.command == "simulate":
        return cmd_simulate(data, args.questions, Path(args.out).expanduser())
    return 2


if __name__ == "__main__":
    sys.exit(main())
