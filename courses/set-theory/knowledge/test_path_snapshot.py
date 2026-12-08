#!/usr/bin/env python3
"""闯关面板快照的独立判据（issue #256 P1）。

跑法：`python3 courses/set-theory/knowledge/test_path_snapshot.py`
（exit 1 = 有判负）。覆盖：关卡状态、当前关卡推进、全通、章节/单元汇总、
多状态文件合并、CLI 输出。
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

import path_snapshot  # noqa: E402

FAILURES = []


def check(name: str, condition: bool, detail: str = "") -> None:
    print(("PASS " if condition else "FAIL ") + name + ("  " + detail if detail else ""))
    if not condition:
        FAILURES.append(name)


def demo_data(level_size: int = 3) -> dict:
    questions = [{"id": "A%d" % i, "chapter": "I.9", "unit": "① 模拟单元"}
                 for i in range(1, 8)]
    questions += [{"id": "B%d" % i, "chapter": "I.9", "unit": "② 模拟单元"}
                  for i in range(1, 3)]
    return {
        "course": "set-theory",
        "questions": questions,
        "params": {"path": {"levelSize": level_size}, "selection": {"exclude": []}},
    }


def levels_by_id(payload: dict) -> dict:
    return {(level["unit"], level["level"]): level for level in payload["levels"]}


def test_level_states() -> None:
    payload = path_snapshot.snapshot(demo_data(), {"done": {"A1", "A2"}})
    current = payload["current"]
    check("current-pointer", current is not None and current["unit"] == "① 模拟单元"
          and current["level"] == 1 and current["levelDone"] == 2,
          str(current))
    first = levels_by_id(payload)[("① 模拟单元", 1)]
    second = levels_by_id(payload)[("① 模拟单元", 2)]
    last = levels_by_id(payload)[("② 模拟单元", 1)]
    check("level-current", first["state"] == "current" and first["total"] == 3, str(first))
    check("level-locked", second["state"] == "locked" and last["state"] == "locked",
          str((second["state"], last["state"])))
    check("overall-progress", payload["overall"]["questionDone"] == 2
          and payload["overall"]["questionTotal"] == 9, str(payload["overall"]))
    check("question-start", current["questionStart"] == 1, str(current["questionStart"]))


def test_level_advance() -> None:
    payload = path_snapshot.snapshot(demo_data(), {"done": {"A1", "A2", "A3"}})
    current = payload["current"]
    check("advance-to-level-2", current is not None and current["level"] == 2
          and current["levelDone"] == 0, str(current))
    check("advance-first-done",
          levels_by_id(payload)[("① 模拟单元", 1)]["state"] == "done",
          str(levels_by_id(payload)[("① 模拟单元", 1)]))
    check("advance-question-start", current["questionStart"] == 4, str(current["questionStart"]))


def test_all_done() -> None:
    done = {"A%d" % i for i in range(1, 8)} | {"B1", "B2"}
    payload = path_snapshot.snapshot(demo_data(), {"done": done})
    check("all-done-none-current", payload["current"] is None, str(payload["current"]))
    check("all-done-overall", payload["overall"]["levelDone"] == payload["overall"]["levelTotal"],
          str(payload["overall"]))
    check("all-done-units", all(unit["state"] == "done" for unit in payload["units"]),
          str([unit["state"] for unit in payload["units"]]))


def test_summaries() -> None:
    payload = path_snapshot.snapshot(demo_data(level_size=2), {"done": {"A1", "A2"}})
    chapter = payload["chapters"][0]
    check("chapter-summary", chapter["levelTotal"] == 5 and chapter["levelDone"] == 1
          and chapter["state"] == "current", str(chapter))
    unit = payload["units"][0]
    check("unit-summary", unit["unitIndex"] == 1 and unit["unitTotal"] == 2
          and unit["levelTotal"] == 4 and unit["done"] == 2 and unit["total"] == 7,
          str(unit))


def test_state_merge() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        (base / "one.json").write_text(json.dumps({
            "history": [{"qid": "A1"}, {"qid": "A2"}],
            "skipped": ["A3"],
        }), encoding="utf-8")
        (base / "two.json").write_text(json.dumps({
            "history": [{"qid": "A4"}],
            "order_mode": "adaptive",
        }), encoding="utf-8")
        time.sleep(0.01)
        (base / "two.json").touch()
        state = path_snapshot.load_state(base)
        check("merge-done", state["done"] == {"A1", "A2", "A3", "A4"}, str(state["done"]))
        check("merge-updated", state["updatedAt"] != "", str(state["updatedAt"]))
        check("merge-order-mode", state["orderMode"] == "adaptive", str(state["orderMode"]))
        (base / "broken.json").write_text("{not json", encoding="utf-8")
        check("merge-ignores-bad-json", path_snapshot.load_state(base)["done"] == state["done"],
              "bad json")


def test_cli() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        state_dir = Path(tmp)
        (state_dir / "default.json").write_text(json.dumps({
            "history": [{"qid": "I.1.mem-s1"}],
            "skipped": [],
        }), encoding="utf-8")
        result = subprocess.run(
            [sys.executable, str(ROOT / "path_snapshot.py"), "--state-dir", str(state_dir)],
            capture_output=True, text=True, cwd=str(ROOT), timeout=120,
        )
        check("cli-exit", result.returncode == 0, result.stderr[-200:])
        try:
            payload = json.loads(result.stdout)
        except ValueError:
            payload = {}
        check("cli-schema", payload.get("schema") == path_snapshot.SCHEMA
              and payload.get("ok") is True, str(payload.get("schema")))
        check("cli-chapters", len(payload.get("chapters") or []) >= 1
              and payload.get("current") is not None, str(len(payload.get("chapters") or [])))


def main() -> int:
    for test in (test_level_states, test_level_advance, test_all_done, test_summaries,
                 test_state_merge, test_cli):
        test()
    if FAILURES:
        print("path-snapshot: %d failed" % len(FAILURES), file=sys.stderr)
        return 1
    print("path-snapshot: all checks passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
