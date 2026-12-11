#!/usr/bin/env python3
"""顺序学习路径（V3）：按题库出现顺序把单元切成关卡，并加「过关门槛 + 错题重出」。

纯函数，不读写状态。进度由引擎状态的 `history` / `skipped` 派生，
不新增第二份游标；模式开关在 `engine.py` 的 `next --order-mode` 上。

V3（issue #267 重放；用户 2026-12-09 需求）在 V2 的「顺序推进」上加**过关语义**：

- 每关默认 5 题，**答对 ≥ ceil(0.8×关卡题数) 才算过关**（`params.path.passCorrect` 可覆盖，
  默认 5 题关 = 4 对）；
- 一关没过：先把**没答过**的题答完；再把**答错的题重出一次**（`params.path.retry`，默认 1 次）；
- 重出后仍没过 ⇒ 这一关记为没过、继续下一关（不卡死、不无限重试）；
- 进度锚点仍按「已见题里题目顺序最靠后的单元」（main 的单元顺序 = 题库首次出现顺序），
  不回退；
- 已见 = history 里任意作答（对/错）或 skipped；skipped 的题不再出、也不计过关分子。

`levelSize` 来自 `params.path.levelSize`，默认 5；排除题
（`params.selection.exclude`）不进路径，与自适应选择同口径。
"""

from __future__ import annotations

import math

DEFAULT_LEVEL_SIZE = 5
DEFAULT_PASS_RATIO = 0.8
DEFAULT_RETRY = 1
MAX_RETRY = 5


def _path_params(data: dict) -> dict:
    params = data.get("params") if isinstance(data.get("params"), dict) else {}
    path = params.get("path") if isinstance(params.get("path"), dict) else {}
    return path


def level_size(data: dict) -> int:
    """关卡题数；非法或缺省时退回默认值，保证旧题库也能用。"""
    value = _path_params(data).get("levelSize")
    if isinstance(value, int) and not isinstance(value, bool) and value >= 1:
        return value
    return DEFAULT_LEVEL_SIZE


def pass_correct(data: dict, level_length: int) -> int:
    """一关要答对几题才算过：默认 ceil(0.8×关卡题数)，可被 params.path.passCorrect 覆盖。"""
    length = max(1, int(level_length))
    explicit = _path_params(data).get("passCorrect")
    if explicit is not None:
        try:
            value = int(explicit)
        except (TypeError, ValueError):
            value = 0
        if value > 0:
            return max(1, min(length, value))
    return max(1, min(length, math.ceil(length * DEFAULT_PASS_RATIO)))


def retry_limit(data: dict) -> int:
    """每道错题最多重出几次；默认 1 次（0 = 不重出），夹到 0..5。"""
    explicit = _path_params(data).get("retry", DEFAULT_RETRY)
    try:
        value = int(explicit)
    except (TypeError, ValueError):
        value = DEFAULT_RETRY
    return max(0, min(MAX_RETRY, value))


def _excluded_ids(data: dict) -> set:
    """排除题（`params.selection.exclude`）；与 `engine.excluded_ids` 同口径。

    这里不 import engine（engine 反向 import 本模块），所以只复制这 8 行读取逻辑，
    保证 `snapshot()` 与引擎实际走的路径切分一致。
    """
    params = data.get("params") if isinstance(data.get("params"), dict) else {}
    selection = params.get("selection") if isinstance(params.get("selection"), dict) else {}
    raw = selection.get("exclude")
    if not isinstance(raw, list):
        return set()
    return {item for item in raw if isinstance(item, str)}


def build(data: dict, exclude=None) -> dict:
    """把题库顺序切成 `units → levels`，并给每题建索引。

    `units` 只含可服务题（去掉了 `exclude`）；单元顺序 = 题库首次出现顺序，
    关卡顺序 = 单元内出现顺序。同一 `(chapter, unit)` 散落在题库各处时聚成一个
    单元（题库按知识点排列，同一单元往往不连续）；返回值是纯数据，可安全缓存。

    V3 追加：每关带 `need`（这关要答对几题才算过）；路径带 `retry`（错题重出上限）。
    `info_for` / `next_question` / `snapshot` 只吃这份数据，不再回头要 `data`。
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
                "need": pass_correct(data, len(qids)),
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
        "retry": retry_limit(data),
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


def _answers(state: dict) -> dict:
    """qid → 每次作答的对错（按历史顺序）。"""
    answers = {}
    for entry in state.get("history") or []:
        if not isinstance(entry, dict):
            continue
        qid = entry.get("qid")
        if qid:
            answers.setdefault(qid, []).append(entry.get("correct") is True)
    return answers


def _skipped(state: dict) -> set:
    return {qid for qid in state.get("skipped") or [] if isinstance(qid, str) and qid}


def _level_stats(level: dict, answers: dict, skipped: set) -> tuple:
    """返回 (答对数, 已答数, 跳过数)：只看每道题的**最新**一次作答。"""
    correct = 0
    asked = 0
    skipped_count = 0
    for qid in level["questions"]:
        if qid in skipped:
            skipped_count += 1
            continue
        tries = answers.get(qid) or []
        if not tries:
            continue
        asked += 1
        if tries[-1]:
            correct += 1
    return correct, asked, skipped_count


def _level_passed(level: dict, stats: tuple) -> bool:
    """一关算「作答完整」= 每题都答过或已跳过；过关 = 完整且最新答对数 ≥ need。"""
    correct, asked, skipped = stats
    return asked + skipped >= len(level["questions"]) and correct >= (level.get("need") or 1)


def _next_in_level(level: dict, answers: dict, skipped: set, retry_max: int):
    """这一关下一道该出的题：先补没答过的，再重出错题（最多重出 retry_max 次）。

    返回 `(qid, is_retry)`；这关再也出不来题（全跳过 / 重出机会都用完）时返回 None。
    """
    for qid in level["questions"]:
        if qid in skipped:
            continue
        if not (answers.get(qid) or []):
            return qid, False
    for qid in level["questions"]:
        if qid in skipped:
            continue
        tries = answers.get(qid) or []
        if tries and not tries[-1] and len(tries) <= retry_max:
            return qid, True
    return None


def _anchor_index(path: dict, seen: set) -> int:
    """进度锚点：已见题所在的题目顺序最靠后的单元；没有已见题则从 0 开始。"""
    anchor = 0
    for index, unit in enumerate(path["units"]):
        if any(qid in seen for qid in unit["questions"]):
            anchor = index
    return anchor


def _walk(path: dict, state: dict, start: int):
    """从锚点往后找第一个「还没过、也还出得来题」的关卡。

    返回 `(unit, level, qid, stats)`；都过完（或剩下的关都出不来题）返回 None。
    通关条件：本关每题都答过（或跳过）且答对数 ≥ need；重出机会用完仍没过的关卡
    按「记它没过」处理，继续往后走（不卡死）。
    """
    answers = _answers(state)
    skipped = _skipped(state)
    retry_max = path.get("retry", DEFAULT_RETRY)
    for level in path["levels"]:
        if level["unitIndex"] - 1 < start:
            continue
        stats = _level_stats(level, answers, skipped)
        if _level_passed(level, stats):
            continue
        candidate = _next_in_level(level, answers, skipped, retry_max)
        if candidate is None:
            # 这关没救了（整关跳过 / 错题重出机会用完）：记为没过，继续下一关。
            continue
        qid, is_retry = candidate
        return path["units"][level["unitIndex"] - 1], level, qid, {
            "correct": stats[0],
            "asked": stats[1],
            "skipped": stats[2],
            "need": level.get("need") or 1,
            "size": len(level["questions"]),
            "passed": False,
            "retry": is_retry,
        }
    return None


def current_level(path: dict, state: dict):
    """第一个还有未做题的关卡；整条路径都做过时返回 None。

    #256 面板（`path_snapshot.py`）按「答过没答过」定义当前关卡，这里保持原语义，
    与 V3 的「过关」判定分开：面板看覆盖，出题看门槛。
    """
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
    """一道题的结构化进度；字段名与 issue #256 的 `decision.path` 一致。

    `levelDone` 保持 main 的「本关已答（含跳过）数」，V3 的过关统计另给
    `levelNeed` / `levelAsked` / `levelPassed`（`levelDone` 在 `snapshot()` 里才是答对数）。
    """
    level = path["levelByQid"].get(qid)
    index = path["byQid"].get(qid)
    if level is None or index is None:
        return {"mode": "sequential", "qid": qid, "reason": reason}
    done = done_ids(state)
    level_done = sum(1 for item in level["questions"] if item in done)
    stats = _level_stats(level, _answers(state), _skipped(state))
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
        "levelNeed": level.get("need") or 1,
        "levelAsked": stats[1],
        "levelPassed": _level_passed(level, stats),
        "levelSize": path["levelSize"],
        "questionIndex": index["questionIndex"],
        "questionTotal": index["questionTotal"],
    }


def next_question(path: dict, state: dict) -> dict:
    """当前关第一道该出的题；全部关卡走完后回到 main 的错题复看行为。

    reason：`sequential` = 新题；`sequential-retry` = 本关没过、重出错题；
    `sequential-review` = 全路径走完后的复看；`sequential-empty` = 没有可服务题。
    """
    if not path["levels"]:
        return {"mode": "sequential", "reason": "sequential-empty", "qid": None}
    picked = _walk(path, state, _anchor_index(path, done_ids(state)))
    if picked is not None:
        _unit, _level, qid, stats = picked
        return info_for(path, state, qid,
                        reason="sequential-retry" if stats["retry"] else "sequential")
    return info_for(path, state, _first_retry(path, state), reason="sequential-review")


def _first_unpassed(path: dict, state: dict, start: int):
    """第一个没过的关卡（先锚点之后、再锚点之前）；全过返回 None。"""
    answers = _answers(state)
    skipped = _skipped(state)
    ordered = [level for level in path["levels"] if level["unitIndex"] - 1 >= start]
    ordered += [level for level in path["levels"] if level["unitIndex"] - 1 < start]
    for level in ordered:
        stats = _level_stats(level, answers, skipped)
        if not _level_passed(level, stats):
            return path["units"][level["unitIndex"] - 1], level, stats
    return None


def _snapshot_payload(path: dict, state: dict, unit: dict, level: dict, stats: tuple,
                      qid: str = None) -> dict:
    """一关的卡片/API 结构化进度（`snapshot()` 的详细形状）。

    `questionIndex` = 学习者当前所在的题号：有 candidate 时取**这道题**在单元内的
    1-based 位置（原型语义，进度卡显示连续）；该关已出不来题（fallback）时退回该关
    首题位置。
    """
    target = qid if qid is not None else level["questions"][0]
    position = next((index + 1 for index, item in enumerate(unit["questions"])
                     if item == target), 1)
    taught = state.get("taught") if isinstance(state.get("taught"), dict) else {}
    key = "%s|%s" % (unit.get("chapter"), unit.get("unit"))
    correct, asked, _skipped_count = stats
    return {
        "mode": "path",
        "chapter": unit["chapter"],
        "unit": unit["unit"],
        "unitIndex": unit["unitIndex"],
        "unitTotal": len(path["units"]),
        "level": level["level"],
        "levelTotal": level["levelTotal"],
        "levelDone": correct,
        "levelNeed": level.get("need") or 1,
        "levelAsked": asked,
        "levelSize": len(level["questions"]),
        "levelPassed": _level_passed(level, stats),
        "questionIndex": position,
        "questionTotal": len(unit["questions"]),
        "introPending": taught.get(key) is not True,
        "pathDone": False,
    }


def snapshot(state: dict, data: dict) -> dict:
    """给卡片/API 的结构化路径进度：单元、关卡、本关对错与过关门槛。

    用 main 的 `build()`（单元顺序 = 题库首次出现顺序，不引入原型的 lessons 排序）。
    全路径都过完时只返回 `{"mode": "path", "pathDone": True}`；否则返回当前关的
    详细形状（`levelDone` = 本关**答对**数，与 `info_for.levelDone` 的「已答数」不同）。
    """
    path = build(data, exclude=_excluded_ids(data))
    if not path["levels"]:
        return {"mode": "path", "pathDone": True}
    start = _anchor_index(path, done_ids(state))
    picked = _walk(path, state, start)
    if picked is not None:
        unit, level, qid, stats = picked
        return _snapshot_payload(path, state, unit, level,
                                 (stats["correct"], stats["asked"], stats["skipped"]), qid=qid)
    failed = _first_unpassed(path, state, start)
    if failed is None:
        return {"mode": "path", "pathDone": True}
    unit, level, stats = failed
    return _snapshot_payload(path, state, unit, level, stats)
