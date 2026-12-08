#!/usr/bin/env python3
"""闯关面板的只读快照（issue #256 P1）。

输入只有题库、参数与用户状态目录；输出一份纯 JSON，供 DSH 右侧栏
「闯关」面板渲染。关卡切分与出题走同一个 `learning_path`，不复制第二套
「当前关卡」定义。这里不写任何状态：进度由 `history` 与 `skipped` 派生。

跑法：
    python3 path_snapshot.py --state-dir ~/.dsh/state/sokonanoda-dsh/quiz
    python3 path_snapshot.py --json --state-dir <dir> --course set-theory
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import learning_path

SCHEMA = "soko.learning-path-snapshot/1"
ROOT = Path(__file__).resolve().parent


def read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def knowledge_dir(course: str) -> Path:
    """课程知识目录；默认的 set-theory 就是本文件所在目录。"""
    if course == ROOT.parent.name:
        return ROOT
    return ROOT.parent.parent / course / "knowledge"


def load_inputs(course: str = "set-theory", root: Path | None = None) -> dict:
    """题库与调度参数分两个文件；合并成 `learning_path.build` 认得的形状。"""
    data_dir = (root or knowledge_dir(course)) / "data"
    questions = read_json(data_dir / "questions.json", {}).get("questions") or []
    params = read_json(data_dir / "params.json", {}).get("params") or {}
    return {
        "course": course,
        "questions": questions,
        "params": params,
    }


def excluded_ids(data: dict) -> set:
    selection = (data.get("params") or {}).get("selection") or {}
    raw = selection.get("exclude") if isinstance(selection, dict) else None
    return {item for item in raw or [] if isinstance(item, str)}


def load_state(state_dir: Path) -> dict:
    """合并状态目录里的所有状态文件。

    DSH 会按会话指纹写多个状态文件；闯关进度是「这道题见没见过」，
    所以并集即可。`updatedAt` 取最近一次写入时间，供面板轮询判断是否重绘。
    """
    done = set()
    updated = 0.0
    order_mode = ""
    try:
        names = sorted(state_dir.glob("*.json"))
    except OSError:
        names = []
    for file in names:
        try:
            mtime = file.stat().st_mtime
        except OSError:
            mtime = 0.0
        updated = max(updated, mtime)
        parsed = read_json(file, {})
        done.update(learning_path.done_ids(parsed))
        if mtime >= updated and parsed.get("order_mode") in ("adaptive", "sequential"):
            order_mode = parsed["order_mode"]
    updated_iso = (
        datetime.fromtimestamp(updated, tz=timezone.utc).isoformat().replace("+00:00", "Z")
        if updated > 0 else ""
    )
    return {"done": done, "updatedAt": updated_iso, "orderMode": order_mode}


def _seen_state(done: set) -> dict:
    """`learning_path` 只认 history/skipped；把并集还原成它能读的最小状态。"""
    return {"history": [{"qid": qid} for qid in sorted(done)], "skipped": []}


def _level_payload(level: dict, unit_total: int, done: set, current: dict | None) -> dict:
    qids = list(level.get("questions") or [])
    level_done = sum(1 for qid in qids if qid in done)
    total = len(qids)
    is_done = total > 0 and level_done >= total
    is_current = current is not None and level is current
    state = "done" if is_done else ("current" if is_current else "locked")
    return {
        "chapter": level["chapter"],
        "unit": level["unit"],
        "unitIndex": level["unitIndex"],
        "unitTotal": unit_total,
        "level": level["level"],
        "levelTotal": level["levelTotal"],
        "levelDone": level_done,
        "levelSize": len(qids),
        "total": total,
        "state": state,
    }


def snapshot(data: dict, state: dict) -> dict:
    """纯函数：题库 + 已见题集合 → 面板数据。"""
    path = learning_path.build(data, exclude=excluded_ids(data))
    done = set(state.get("done") or ())
    current = learning_path.current_level(path, _seen_state(done))
    unit_total = len(path["units"])
    levels = [_level_payload(level, unit_total, done, current) for level in path["levels"]]

    units = []
    for unit in path["units"]:
        unit_levels = [level for level in levels
                       if level["chapter"] == unit["chapter"] and level["unit"] == unit["unit"]]
        total = sum(level["total"] for level in unit_levels)
        seen = sum(level["levelDone"] for level in unit_levels)
        is_done = total > 0 and seen >= total
        is_current = (current is not None and current["chapter"] == unit["chapter"]
                      and current["unit"] == unit["unit"])
        units.append({
            "chapter": unit["chapter"],
            "unit": unit["unit"],
            "unitIndex": unit["unitIndex"],
            "unitTotal": unit_total,
            "levelTotal": len(unit["levels"]),
            "total": total,
            "done": seen,
            "state": "done" if is_done else ("current" if is_current else "locked"),
        })

    chapters = []
    seen_chapters = set()
    for unit in path["units"]:
        chapter = unit["chapter"]
        if chapter in seen_chapters:
            continue
        seen_chapters.add(chapter)
        chapter_levels = [level for level in levels if level["chapter"] == chapter]
        chapter_units = [item for item in units if item["chapter"] == chapter]
        done_levels = sum(1 for level in chapter_levels if level["state"] == "done")
        chapters.append({
            "chapter": chapter,
            "unitTotal": len(chapter_units),
            "levelTotal": len(chapter_levels),
            "levelDone": done_levels,
            "state": "done" if done_levels >= len(chapter_levels)
                     else ("current" if current is not None and current["chapter"] == chapter else "locked"),
        })

    current_payload = None
    if current is not None:
        index = next(i for i, level in enumerate(levels)
                     if level["chapter"] == current["chapter"] and level["unit"] == current["unit"]
                     and level["level"] == current["level"])
        current_payload = dict(levels[index])
        current_payload["questionStart"] = sum(level["total"] for level in levels[:index]) + 1

    return {
        "ok": True,
        "schema": SCHEMA,
        "course": data.get("course") or "set-theory",
        "updatedAt": state.get("updatedAt") or "",
        "orderMode": state.get("orderMode") or "unknown",
        "levelSize": path["levelSize"],
        "chapters": chapters,
        "units": units,
        "levels": levels,
        "current": current_payload,
        "overall": {
            "levelTotal": len(levels),
            "levelDone": sum(1 for level in levels if level["state"] == "done"),
            "questionTotal": sum(level["total"] for level in levels),
            "questionDone": sum(level["levelDone"] for level in levels),
        },
    }


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="闯关面板的只读路径快照（JSON）")
    parser.add_argument("--state-dir", required=True, help="DSH 状态目录（quiz）")
    parser.add_argument("--course", default="set-theory")
    args = parser.parse_args(argv)
    data = load_inputs(args.course)
    state = load_state(Path(args.state_dir).expanduser())
    payload = snapshot(data, state)
    json.dump(payload, sys.stdout, ensure_ascii=False, separators=(",", ":"))
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
