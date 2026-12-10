#!/usr/bin/env python3
"""顺序学习路径：按题库出现顺序把单元切成关卡。

纯函数，不读写状态。进度由引擎状态的 `history` / `skipped` 派生，
不新增第二份游标；模式开关在 `engine.py` 的 `next --order-mode` 上。

`levelSize` 来自 `params.path.levelSize`，默认 5；排除题
（`params.selection.exclude`）不进路径，与自适应选择同口径。
"""

from __future__ import annotations

DEFAULT_LEVEL_SIZE = 5


def level_size(data: dict) -> int:
    """关卡题数；非法或缺省时退回默认值，保证旧题库也能用。"""
    path_params = (data.get("params") or {}).get("path") or {}
    value = path_params.get("levelSize")
    if isinstance(value, int) and not isinstance(value, bool) and value >= 1:
        return value
    return DEFAULT_LEVEL_SIZE


def build(data: dict, exclude=None) -> dict:
    """把题库顺序切成 `units → levels`，并给每题建索引。

    `units` 只含可服务题（去掉了 `exclude`）；单元顺序 = 题库首次出现顺序，
    关卡顺序 = 单元内出现顺序。同一 `(chapter, unit)` 散落在题库各处时聚成一个
    单元（题库按知识点排列，同一单元往往不连续）；返回值是纯数据，可安全缓存。
    """
    excluded = set(exclude or [])
    units = []
    unit_by_key = {}
    for question in data.get("questions") or []:
        if not isinstance(question, dict):
            continue
        qid = question.get("id")
        chapter = question.get("chapter")
        unit = question.get("unit")
        if not isinstance(qid, str) or not qid or qid in excluded:
            continue
        if not isinstance(chapter, str) or not chapter:
            continue
        if not isinstance(unit, str) or not unit:
            continue
        key = (chapter, unit)
        if key not in unit_by_key:
            unit_by_key[key] = {"chapter": chapter, "unit": unit, "questions": []}
            units.append(unit_by_key[key])
        unit_by_key[key]["questions"].append(qid)

    size = level_size(data)
    levels = []
    level_by_qid = {}
    for unit_index, unit in enumerate(units):
        unit["unitIndex"] = unit_index + 1
        unit["levels"] = [unit["questions"][i:i + size] for i in range(0, len(unit["questions"]), size)]
        for level_index, qids in enumerate(unit["levels"]):
            level = {
                "chapter": unit["chapter"],
                "unit": unit["unit"],
                "unitIndex": unit_index + 1,
                "level": level_index + 1,
                "levelTotal": len(unit["levels"]),
                "questions": qids,
            }
            levels.append(level)
            for qid in qids:
                level_by_qid[qid] = level
    by_qid = {}
    for unit_index, unit in enumerate(units):
        for question_index, qid in enumerate(unit["questions"]):
            by_qid[qid] = {
                "chapter": unit["chapter"],
                "unit": unit["unit"],
                "unitIndex": unit_index + 1,
                "questionIndex": question_index + 1,
                "questionTotal": len(unit["questions"]),
            }
    return {
        "levelSize": size,
        "units": units,
        "levels": levels,
        "byQid": by_qid,
        "levelByQid": level_by_qid,
    }


def done_ids(state: dict) -> set:
    """已答过或主动跳过的题；两者都不再在顺序模式里重复发。"""
    done = set()
    for entry in state.get("history") or []:
        if isinstance(entry, dict) and isinstance(entry.get("qid"), str):
            done.add(entry["qid"])
    for qid in state.get("skipped") or []:
        if isinstance(qid, str):
            done.add(qid)
    return done


def current_level(path: dict, state: dict):
    """第一个还有未做题的关卡；整条路径都做过时返回 None。"""
    done = done_ids(state)
    for level in path["levels"]:
        if any(qid not in done for qid in level["questions"]):
            return level
    return None


def current_level_questions(path: dict, state: dict) -> list:
    """当前关卡的全部题号；路径已走完时返回空列表（模式切换清 issued 用）。"""
    level = current_level(path, state)
    return list(level["questions"]) if level is not None else []


def _last_result(state: dict, qid: str):
    result = None
    for entry in state.get("history") or []:
        if isinstance(entry, dict) and entry.get("qid") == qid:
            result = bool(entry.get("correct"))
    return result


def _first_retry(path: dict, state: dict):
    """整条路径都做过：先给最近一次没答对的题，没有再从头来。

    若第一道错题就是刚刚作答的那道、且还有别的错题，先换一道，
    避免顺序模式在同一题上原地打转；只剩一道错题时仍返回它（由 UI 出提示/公布）。
    """
    wrong = []
    for level in path["levels"]:
        for qid in level["questions"]:
            if _last_result(state, qid) is False and qid not in wrong:
                wrong.append(qid)
    if not wrong:
        return path["levels"][0]["questions"][0]
    history = state.get("history") or []
    last_qid = history[-1].get("qid") if history and isinstance(history[-1], dict) else None
    if wrong[0] == last_qid and len(wrong) > 1:
        return wrong[1]
    return wrong[0]


def info_for(path: dict, state: dict, qid: str, reason: str = "sequential") -> dict:
    """一道题的结构化进度；字段名与 issue #256 的 `decision.path` 一致。"""
    level = path["levelByQid"].get(qid)
    index = path["byQid"].get(qid)
    if level is None or index is None:
        return {"mode": "sequential", "qid": qid, "reason": reason}
    done = done_ids(state)
    level_done = sum(1 for item in level["questions"] if item in done)
    return {
        "mode": "sequential",
        "reason": reason,
        "qid": qid,
        "chapter": index["chapter"],
        "unit": index["unit"],
        "unitIndex": index["unitIndex"],
        "unitTotal": len(path["units"]),
        "level": level["level"],
        "levelTotal": level["levelTotal"],
        "levelDone": level_done,
        "levelSize": path["levelSize"],
        "questionIndex": index["questionIndex"],
        "questionTotal": index["questionTotal"],
    }


def next_question(path: dict, state: dict) -> dict:
    """当前关卡里第一道没做过的题；整条路径走完后返回第一道错题（复看）。"""
    if not path["levels"]:
        return {"mode": "sequential", "reason": "sequential-empty", "qid": None}
    done = done_ids(state)
    level = current_level(path, state)
    if level is not None:
        for qid in level["questions"]:
            if qid not in done:
                return info_for(path, state, qid, reason="sequential")
    retry = _first_retry(path, state)
    return info_for(path, state, retry, reason="sequential-review")
