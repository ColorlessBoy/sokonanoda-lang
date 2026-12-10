#!/usr/bin/env python3
"""顺序学习路径（issue #256 P0）的独立判据。

跑法：`python3 courses/set-theory/knowledge/test_sequential.py`（exit 1 = 有判负）。
覆盖：路径切分、顺序出题、关卡推进、模式切换丢旧 issued、恢复现场、
整条路径走完后的错题复看、排除题与 levelSize 参数、CLI 接线。
"""

from __future__ import annotations

import copy
import json
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

import engine  # noqa: E402
import learning_path  # noqa: E402

FAILURES = []


def check(name: str, condition: bool, detail: str = "") -> None:
    print(("PASS " if condition else "FAIL ") + name + ("  " + detail if detail else ""))
    if not condition:
        FAILURES.append(name)


def demo_data(level_size: int = 3) -> dict:
    """两个单元 12 题：A 组 7 题、B 组 5 题；答案固定为 1。"""
    questions = [{"id": "A%d" % i, "chapter": "I.9", "unit": "① 模拟单元",
                  "level": 1, "kind": "choice", "answer": 1,
                  "options": ["对", "错", "空", "略"], "prompt": "模拟题 A%d" % i,
                  "why": "判据夹具", "source": "lib/Set.sokonanoda:1",
                  "tags": ["fixture"], "difficulty": 0.0} for i in range(1, 8)]
    questions += [{"id": "B%d" % i, "chapter": "I.9", "unit": "② 模拟单元",
                   "level": 1, "kind": "choice", "answer": 1,
                   "options": ["对", "错", "空", "略"], "prompt": "模拟题 B%d" % i,
                   "why": "判据夹具", "source": "lib/Set.sokonanoda:1",
                   "tags": ["fixture"], "difficulty": 0.0} for i in range(1, 6)]
    params = {
        "eta": 0.3, "theta_init": 0.0, "theta_bounds": [-3.0, 3.0],
        "mastered_threshold": 0.85, "wrong_card_threshold": 2, "recent_window": 20,
        "unit_probe_target": 3, "unit_continuity_bonus": 0.35, "probe_min_questions": 3,
        "weights": {"gap": 0.45, "challenge": 0.35, "novelty": 0.1, "coverage": 0.1},
        "review": {"mastery_below": 0.75, "weak_mastery_below": 0.5, "strong_mastery_above": 0.8,
                   "interval_days_base": 1.0, "interval_days_slope": 2.0},
        "map": {"solved_accuracy_above": 0.6, "min_probes": 3},
        "coverage_target_per_chapter": 3, "variant_bonus": 0.2, "same_tag_streak_penalty": 0.15,
        "path": {"levelSize": level_size},
        "flow": {"codeEvery": 0, "primerCards": False},
        "selection": {"exclude": []},
    }
    data = {
        "questions": questions,
        "by_id": {q["id"]: q for q in questions},
        "params": params,
        "cards": [],
        "card_by_tag": {},
        "code_exercises": [],
        "kps": [],
        "lessons": [],
        "lesson_by_unit": {},
        "_spine": [("I.9", "① 模拟单元"), ("I.9", "② 模拟单元")],
    }
    return data


def answer_correct(state: dict, data: dict, question: dict) -> None:
    engine.apply_answer(state, data, question, int(question.get("answer", 1)))


def test_path_shape() -> None:
    data = demo_data()
    path = learning_path.build(data)
    check("path-units", [unit["unit"] for unit in path["units"]] == ["① 模拟单元", "② 模拟单元"],
          str([unit["unit"] for unit in path["units"]]))
    check("path-level-size", path["levelSize"] == 3, str(path["levelSize"]))
    check("path-level-split", [len(level) for level in path["units"][0]["levels"]] == [3, 3, 1],
          str([len(level) for level in path["units"][0]["levels"]]))
    check("path-flat-levels", len(path["levels"]) == 5, str(len(path["levels"])))


def test_interleaved_units() -> None:
    """题库按知识点排列，同一单元的题往往被别的单元隔开；
    `(chapter, unit)` 必须先聚成一个单元，否则关卡边界会碎成一题一关。"""
    data = demo_data()
    interleaved = []
    a_questions = [q for q in data["questions"] if q["id"].startswith("A")]
    b_questions = [q for q in data["questions"] if q["id"].startswith("B")]
    for index in range(max(len(a_questions), len(b_questions))):
        if index < len(a_questions):
            interleaved.append(a_questions[index])
        if index < len(b_questions):
            interleaved.append(b_questions[index])
    data["questions"] = interleaved
    path = learning_path.build(data)
    check("interleaved-unit-count", len(path["units"]) == 2, str(len(path["units"])))
    check("interleaved-first-unit",
          path["units"][0]["unit"] == "① 模拟单元"
          and [q for q in path["units"][0]["questions"]] == [q["id"] for q in a_questions],
          str(path["units"][0]["questions"]))
    check("interleaved-first-level", path["levels"][0]["questions"] == ["A1", "A2", "A3"],
          str(path["levels"][0]["questions"]))
    check("interleaved-question-index",
          path["byQid"]["A3"]["questionIndex"] == 3 and path["byQid"]["A3"]["questionTotal"] == 7,
          str(path["byQid"]["A3"]))


def test_sequential_order() -> None:
    data = demo_data()
    state = engine.new_state()
    first = engine.next_step(state, data, order_mode="sequential")
    check("sequential-first", first["question"]["id"] == "A1", str(first.get("question", {}).get("id")))
    info = first["decision"]["path"]
    check("path-fields",
          (info["mode"], info["chapter"], info["unit"], info["unitIndex"], info["unitTotal"],
           info["level"], info["levelTotal"], info["levelDone"], info["levelSize"],
           info["questionIndex"], info["questionTotal"]) ==
          ("sequential", "I.9", "① 模拟单元", 1, 2, 1, 3, 0, 3, 1, 7),
          str(info))
    again = engine.next_step(state, data)
    check("sequential-resume", again["question"]["id"] == "A1"
          and again["decision"]["reason"] == "resume"
          and again["decision"]["path"]["levelDone"] == 0,
          str(again["decision"]))
    answer_correct(state, data, first["question"])
    second = engine.next_step(state, data)
    check("sequential-second", second["question"]["id"] == "A2"
          and second["decision"]["path"]["levelDone"] == 1, str(second["decision"]))
    answer_correct(state, data, second["question"])
    third = engine.next_step(state, data)
    answer_correct(state, data, third["question"])
    fourth = engine.next_step(state, data)
    check("level-advance", fourth["question"]["id"] == "A4"
          and fourth["decision"]["path"]["level"] == 2
          and fourth["decision"]["path"]["levelDone"] == 0,
          str(fourth["decision"].get("path")))


def test_advance_skips() -> None:
    data = demo_data()
    state = engine.new_state()
    first = engine.next_step(state, data, order_mode="sequential")
    second = engine.next_step(state, data, advance=True)
    check("advance-skips", second["question"]["id"] == "A2"
          and first["question"]["id"] in state["skipped"], str(state.get("skipped")))
    third = engine.next_step(state, data, advance=True)
    check("advance-skips-again", third["question"]["id"] == "A3", str(third.get("question", {}).get("id")))


def test_mode_switch() -> None:
    data = demo_data()
    state = engine.new_state()
    state["issued_qid"] = "B1"
    state["issued_at"] = "2026-12-07T00:00:00Z"
    stepped = engine.next_step(state, data, order_mode="sequential")
    check("switch-drops-old-issued", stepped["question"]["id"] == "A1"
          and state["order_mode"] == "sequential", str(stepped.get("question", {}).get("id")))

    in_level = engine.new_state()
    in_level["issued_qid"] = "A2"
    in_level["issued_at"] = "2026-12-07T00:00:00Z"
    kept = engine.next_step(in_level, data, order_mode="sequential")
    check("switch-keeps-level-issued", kept["question"]["id"] == "A2"
          and kept["decision"]["reason"] == "resume", str(kept["decision"]))
    back = engine.next_step(in_level, data, order_mode="adaptive")
    check("switch-back-adaptive", in_level["order_mode"] == "adaptive"
          and back["kind"] == "question" and "path" not in back["decision"],
          str((back["kind"], back["decision"].get("reason"))))


def test_path_complete() -> None:
    data = demo_data()
    state = engine.new_state()
    state["history"] = [
        {"qid": question["id"], "choice": 1, "correct": True,
         "at": "2026-12-07T00:00:00Z", "decision": "sequential", "_tags": ["fixture"]}
        for question in data["questions"]
    ]
    step = engine.next_step(state, data, order_mode="sequential")
    check("complete-review-first", step["question"]["id"] == "A1"
          and step["decision"]["reason"] == "sequential-review", str(step["decision"].get("reason")))
    state["history"][4]["correct"] = False
    retried = engine.next_step(state, data, order_mode="sequential")
    check("complete-review-wrong", retried["question"]["id"] == "A5"
          and retried["decision"]["reason"] == "sequential-review", str(retried["decision"].get("reason")))
    # 刚答错的那道若正好是第一道错题，且还有别的错题，先换一道，避免原地打转
    state2 = engine.new_state()
    state2["history"] = [
        {"qid": question["id"], "choice": 1, "correct": True,
         "at": "2026-12-07T00:00:00Z", "decision": "sequential", "_tags": ["fixture"]}
        for question in data["questions"]
    ]
    state2["history"][4]["correct"] = False
    state2["history"].append(
        {"qid": "A1", "choice": 1, "correct": False,
         "at": "2026-12-07T00:00:00Z", "decision": "sequential", "_tags": ["fixture"]})
    moved = engine.next_step(state2, data, order_mode="sequential")
    check("complete-review-no-immediate-repeat", moved["question"]["id"] == "A5",
          str(moved["question"]["id"]))


def test_resume_retry_question() -> None:
    """错题重出的是**已答过**的题：issued 指向它时必须仍能 resume（#270 死循环的根因）。

    修前：`next_step` 的恢复分支只看 `answered` ⇒ 清掉 issued、落到顺序模式又发同一道题，
    `reason` 变成 `sequential-review` ⇒ 插件的「恢复题 = 已发出的题 + reason=resume」守卫判
    stale，而 stale 会把同一道题再发一遍 ⇒ 作答永远 stale（2026-12-10 实测 #270）。
    """
    data = demo_data()
    # 全部答过，只有 A5 答错 ⇒ 整条路径走完后 `_first_retry` 会重出 A5。
    state = engine.new_state()
    state["history"] = [
        {"qid": question["id"], "choice": 1, "correct": True,
         "at": "2026-12-07T00:00:00Z", "decision": "sequential", "_tags": ["fixture"]}
        for question in data["questions"]
    ]
    state["order_mode"] = "sequential"
    state["history"][4]["correct"] = False
    state["issued_qid"] = "A5"
    resumed = engine.next_step(state, data, order_mode="sequential")
    check("retry-issued-resumes",
          resumed.get("question", {}).get("id") == "A5"
          and (resumed.get("decision") or {}).get("reason") == "resume",
          str((resumed.get("question", {}).get("id"), (resumed.get("decision") or {}).get("reason"))))
    # 反向（不许把正常路径改成 resume）：issued 已答过、但**不是**重出目标 ⇒ 仍按顺序换题。
    other = engine.new_state()
    other["history"] = [
        {"qid": question["id"], "choice": 1, "correct": True,
         "at": "2026-12-07T00:00:00Z", "decision": "sequential", "_tags": ["fixture"]}
        for question in data["questions"]
    ]
    other["order_mode"] = "sequential"
    other["history"][4]["correct"] = False
    other["issued_qid"] = "A1"
    moved = engine.next_step(other, data, order_mode="sequential")
    check("retry-other-issued-not-resumed",
          moved.get("question", {}).get("id") == "A5"
          and (moved.get("decision") or {}).get("reason") == "sequential-review",
          str((moved.get("question", {}).get("id"), (moved.get("decision") or {}).get("reason"))))
    # 反向（未作答的 issued 照常 resume）。
    fresh = engine.new_state()
    fresh["order_mode"] = "sequential"
    fresh["issued_qid"] = "A2"
    normal = engine.next_step(fresh, data, order_mode="sequential")
    check("unanswered-issued-resumes",
          normal.get("question", {}).get("id") == "A2"
          and (normal.get("decision") or {}).get("reason") == "resume",
          str((normal.get("question", {}).get("id"), (normal.get("decision") or {}).get("reason"))))


def test_exclude_and_size() -> None:
    data = demo_data(level_size=2)
    data["params"]["selection"]["exclude"] = ["A1", "A2"]
    path = learning_path.build(data, exclude=engine.excluded_ids(data))
    check("exclude-first", path["levels"][0]["questions"] == ["A3", "A4"],
          str(path["levels"][0]["questions"]))
    check("custom-level-size", learning_path.level_size(data) == 2, str(learning_path.level_size(data)))
    plain = demo_data()
    del plain["params"]["path"]
    check("default-level-size", learning_path.level_size(plain) == learning_path.DEFAULT_LEVEL_SIZE,
          str(learning_path.level_size(plain)))


def test_cli() -> None:
    engine_py = ROOT / "engine.py"
    with tempfile.TemporaryDirectory() as tmp:
        state = Path(tmp) / "state.json"
        result = subprocess.run(
            [sys.executable, str(engine_py), "next", "--state", str(state),
             "--order-mode", "sequential"],
            capture_output=True, text=True, cwd=str(ROOT), timeout=120,
        )
        check("cli-exit", result.returncode == 0, result.stderr[-200:])
        try:
            payload = json.loads(result.stdout)
        except Exception:
            payload = {}
        path = (payload.get("decision") or {}).get("path") or {}
        check("cli-sequential", payload.get("ok") is True
              and payload.get("orderMode") == "sequential"
              and path.get("mode") == "sequential"
              and path.get("level") == 1,
              str((payload.get("orderMode"), path.get("mode"))))


def main() -> int:
    for test in (test_path_shape, test_interleaved_units, test_sequential_order, test_advance_skips,
                 test_mode_switch, test_path_complete, test_resume_retry_question,
                 test_exclude_and_size, test_cli):
        test()
    if FAILURES:
        print("sequential: %d failed" % len(FAILURES), file=sys.stderr)
        return 1
    print("sequential: all checks passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
