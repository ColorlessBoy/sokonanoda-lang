#!/usr/bin/env python3
"""engine 的常驻进程：只做一件事——把 `engine.py` 和数据留在内存里。

`server.py` 通过 stdin/stdout 每次传一行 JSON 请求进来，这里直接调用
`engine.cmd_next/cmd_answer/cmd_state`（与 CLI 完全同一份语义），把它们的
`print` 捕获后返回。省掉的正是每次重跑 Python + 重新解析题库的那 0.2 秒。

请求  {"cmd":"next|answer|state|...", "state":"/path/state.json", ...}
应答  {"ok":true,"code":0,"payload":{...}}

命令：next / answer / state / explain / map / history / review / skip-kp /
skip-code / mark-code / code-next，以及 #307 的证明题动作
proof-next / proof-save / mark-proof / skip-proof / proof-rewind / proof-hint；
#357 增加 proof-reopen / proof-record-reject / proof-pending；
#364 增加 proof-restore-future（恢复保留的后续分支）与 proof-rewind --keep-future
（旧卡回退时保留被截掉的当前分支，存进 state.proof_future）；
#366 增加 proof-save --batch-start（多步提交批次）与 proof-pending-plan（跨目标计划队列）。
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
DATA_DIR = REPO / "courses" / "set-theory" / "knowledge" / "data"

sys.path.insert(0, str(HERE))
sys.path.insert(0, str(REPO / "courses" / "set-theory" / "knowledge"))
import engine  # noqa: E402
import snapshot as snapshot_mod  # noqa: E402

_data: dict | None = None
# 常驻进程的内容版本：启动时算一次；数据变了自动重载，代码变了只能如实报告 stale。
_loaded: dict = {"snapshot": None, "dataStamp": None, "codeStamp": None,
                 "staleCode": False, "reloadedAt": None}


def data() -> dict:
    """题库只在第一次请求时加载，之后一直在内存里。"""
    global _data
    if _data is None:
        loaded = engine.load_data(DATA_DIR)
        engine.index_cards(loaded)
        _data = loaded
    return _data


def _capture() -> None:
    _loaded["snapshot"] = snapshot_mod.snapshot()
    _loaded["dataStamp"] = snapshot_mod.data_stamp()
    _loaded["codeStamp"] = snapshot_mod.code_stamp()


def ensure_fresh() -> bool:
    """数据文件变了就重载题库（自愈）；代码文件变了只标记 staleCode（重启才换）。

    常驻进程与磁盘漂移是本项目已踩过的一类 bug：worker 缓存旧题库，预检/插件
    却读磁盘，两边对不上。版本号 + 每次请求的廉价 stamp 比对，让数据漂移自愈、
    代码漂移至少能被报告出来。
    """
    global _data
    if _loaded["snapshot"] is None:
        _capture()
        return False
    changed = False
    if snapshot_mod.data_stamp() != _loaded["dataStamp"]:
        _data = None
        data()
        _loaded["reloadedAt"] = time.time()
        changed = True
    if snapshot_mod.code_stamp() != _loaded["codeStamp"]:
        _loaded["staleCode"] = True
    if changed:
        _capture()
    return changed


def _stage_invalid(stage) -> bool:
    """#357：新证明命令的 stage 只接受 int 或省略（None）。"""
    return stage is not None and (isinstance(stage, bool) or not isinstance(stage, int))


def dispatch(req: dict) -> dict:
    cmd = req.get("cmd")
    if cmd == "ping":
        ensure_fresh()
        return {"ok": True, "code": 0,
                "payload": {"ok": True, "pid": os.getpid(),
                            "questions": len(data()["questions"]),
                            "engine": str(Path(engine.__file__).resolve()),
                            "snapshot": _loaded["snapshot"],
                            "staleCode": bool(_loaded["staleCode"]),
                            "reloadedAt": _loaded["reloadedAt"]}}
    ensure_fresh()
    state = Path(req.get("state") or "").expanduser()
    if not str(state) or not state.parent.exists():
        return {"ok": False, "code": 2, "error": "state 路径无效：%s" % state}

    # 只读/结构化命令：直接构造 payload（不经过 print 捕获）。
    if cmd == "map":
        state_obj = engine.load_state(state)
        snapshot = engine.map_snapshot(state_obj, data(), course=req.get("course") or "set-theory")
        return {"ok": True, "code": 0,
                "payload": {"ok": True, "map": snapshot,
                            "lines": engine.format_map(snapshot, data())}}
    if cmd == "history":
        state_obj = engine.load_state(state)
        limit = max(1, int(req.get("limit") or 20))
        items = []
        for entry in reversed(state_obj.get("history") or []):
            question = data()["by_id"].get(entry.get("qid")) or {}
            kind = entry.get("kind") or "choice"
            item = {"qid": entry.get("qid"), "chapter": question.get("chapter"),
                    "unit": question.get("unit"), "correct": entry.get("correct"),
                    "choice": entry.get("choice"), "at": entry.get("at"),
                    "kind": kind, "elapsedMs": entry.get("elapsed_ms")}
            # 开放题原文/代码正文不下发；选择题只给题干摘要。
            if kind == "choice":
                item["prompt"] = question.get("prompt", "")
            items.append(item)
            if len(items) >= limit:
                break
        return {"ok": True, "code": 0, "payload": {"ok": True, "items": items}}
    if cmd == "review":
        state_obj = engine.load_state(state)
        qid = req.get("qid") or ""
        question = data()["by_id"].get(qid)
        if question is None:
            return {"ok": False, "code": 1, "error": "unknown question: " + qid}
        entry = None
        for row in reversed(state_obj.get("history") or []):
            if row.get("qid") == qid:
                entry = row
                break
        return {"ok": True, "code": 0,
                "payload": {"ok": True, "question": question, "history": entry}}
    if cmd == "skip-kp":
        state_obj = engine.load_state(state)
        kp_id = req.get("kp") or ""
        if not kp_id:
            issued = data()["by_id"].get(state_obj.get("issued_qid") or "")
            kp_list = (issued or {}).get("kps") or []
            kp_id = kp_list[0] if kp_list else ""
        if not kp_id:
            return {"ok": False, "code": 1, "error": "没有可以跳过的知识点"}
        entry = engine.probe_state(state_obj, data(), kp_id)
        entry["done"] = True
        state_obj.setdefault("kp_theta", {})[kp_id] = max(
            state_obj.setdefault("kp_theta", {}).get(kp_id, 0.0), 0.6)
        state_obj["issued_qid"] = None
        engine.save_state(state, state_obj)
        return {"ok": True, "code": 0, "payload": {"ok": True, "skipped": kp_id}}

    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        if cmd == "next":
            code = engine.cmd_next(
                state, data(),
                chapter=req.get("chapter") or None,
                seed=int(req.get("seed") or 0),
                advance=bool(req.get("advance")),
                no_lesson=bool(req.get("noLesson")),
                level=req.get("level"),
                kp=req.get("kp") or None,
                no_proof=bool(req.get("noProof")),
            )
        elif cmd == "answer":
            code = engine.cmd_answer(
                state, data(),
                qid=req["qid"],
                choice=int(req.get("choice") or 0),
                text=req.get("text"),
                dry_run=bool(req.get("dryRun")),
                elapsed_ms=req.get("elapsedMs"),
            )
        elif cmd == "state":
            code = engine.cmd_state(state, data())
        elif cmd == "explain":
            code = engine.cmd_explain(state, data(), req["qid"])
        elif cmd == "skip-code":
            code = engine.cmd_skip_code(state, data(), req["exercise"])
        elif cmd == "mark-code":
            code = engine.cmd_mark_code(state, data(), req["exercise"], bool(req.get("solved")))
        elif cmd == "code-next":
            code = engine.cmd_code_next(state, data(), req.get("course") or "set-theory")
        elif cmd == "proof-next":
            code = engine.cmd_proof_next(state, data(), req.get("proofId") or None,
                                         req.get("from") or None)
        elif cmd == "proof-from-choice":
            if not isinstance(req.get("qid"), str) or req["qid"].strip() == "":
                return {"ok": False, "code": 2, "error": "proof-from-choice 需要 --qid <选择题 qid>"}
            code = engine.cmd_proof_from_choice(data(), req["qid"].strip())
        elif cmd == "proof-save":
            code = engine.cmd_proof_save(state, data(), req.get("proof"), req.get("body"),
                                         req.get("batchStart"))
        elif cmd == "mark-proof":
            code = engine.cmd_mark_proof(state, data(), req.get("proof"),
                                         bool(req.get("solved")), bool(req.get("skipped")),
                                         req.get("stage"))
        elif cmd == "skip-proof":
            code = engine.cmd_mark_proof(state, data(), req.get("proof"), False, True, None)
        elif cmd == "proof-rewind":
            stage = req.get("stage")
            if isinstance(stage, bool) or not isinstance(stage, int):
                return {"ok": False, "code": 2, "error": "proof-rewind 需要整数 stage"}
            code = engine.cmd_proof_rewind(state, data(), req.get("proof"), stage,
                                           keep_future=bool(req.get("keepFuture")))
        elif cmd == "proof-restore-future":
            # #364：恢复旧卡回退时保留的后续分支（与当前分支互换，可再切回）。
            code = engine.cmd_proof_restore_future(state, data(), req.get("proof"))
        elif cmd == "proof-hint":
            code = engine.cmd_proof_hint(state, data(), req.get("proof"))
        elif cmd == "proof-reopen":
            stage = req.get("stage")
            if _stage_invalid(stage):
                return {"ok": False, "code": 2, "error": "proof-reopen 的 stage 需要整数或省略"}
            code = engine.cmd_proof_reopen(state, data(), req.get("proof"), stage)
        elif cmd == "proof-record-reject":
            stage = req.get("stage")
            if _stage_invalid(stage):
                return {"ok": False, "code": 2,
                        "error": "proof-record-reject 的 stage 需要整数或省略"}
            code = engine.cmd_proof_record_reject(
                state, data(), req.get("proof"), stage,
                instruction=req.get("instruction") if isinstance(req.get("instruction"), str) else "",
                step=req.get("step") if isinstance(req.get("step"), str) else "",
                diagnostics=req.get("diagnostics"),
                clear=bool(req.get("clear")),
            )
        elif cmd == "proof-pending":
            stage = req.get("stage")
            if _stage_invalid(stage):
                return {"ok": False, "code": 2,
                        "error": "proof-pending 的 stage 需要整数或省略"}
            code = engine.cmd_proof_pending(
                state, data(), req.get("proof"), stage,
                suggestion=req.get("suggestion"),
                clear=bool(req.get("clear")),
            )
        elif cmd == "proof-pending-plan":
            # #366：待执行的跨目标计划（plan 可为 JSON 字符串或对象；校验在 engine）。
            code = engine.cmd_proof_pending_plan(
                state, data(), req.get("proof"), req.get("plan"), bool(req.get("clear")))
        else:
            return {"ok": False, "code": 2, "error": "未知 cmd：%r" % (cmd,)}

    text = buf.getvalue().strip()
    lines = [line for line in text.splitlines() if line.strip()]
    try:
        payload = json.loads(lines[-1]) if lines else None
    except ValueError:
        return {"ok": False, "code": 2, "error": "engine 输出不是 JSON",
                "stdout": text[-800:]}
    if payload is None:
        return {"ok": False, "code": 2, "error": "engine 没有输出", "code_from_engine": code}
    return {"ok": bool(payload.get("ok")), "code": code, "payload": payload}


def main() -> int:
    data()  # 预热：第一个请求也不必等题库
    out = sys.stdout
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            resp = dispatch(req)
        except Exception as exc:  # 单条坏请求不拖垮常驻进程
            resp = {"ok": False, "code": 2, "error": "%s: %s" % (type(exc).__name__, exc)}
        out.write(json.dumps(resp, ensure_ascii=False) + "\n")
        out.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
