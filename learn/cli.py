#!/usr/bin/env python3
"""学习后端的 P0 命令行：任何 agent 平台都只需要这一层。

    python3 learn/cli.py profile            # = engine.py state（Agent 感知接口）
    python3 learn/cli.py next [--advance]   # 出下一题（写游标）
    python3 learn/cli.py answer --qid Q --choice 1
    python3 learn/cli.py status             # 新库/来源/事件计数

所有子命令只输出一个 JSON 对象；**话术与渲染不在这里**（L3 归前端）。
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
ENGINE = REPO / "courses" / "set-theory" / "knowledge" / "engine.py"
DEFAULT_SERVER = os.environ.get("SOKO_LEARN_SERVER") or "http://127.0.0.1:8791"

sys.path.insert(0, str(HERE))
import store  # noqa: E402


# ─────────────── 可选：走常驻服务（server.py），没起就回落本地 ───────────────
def _token() -> str:
    try:
        return (store.home() / "token").read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def _server_up(base: str) -> bool:
    """只有「同一个数据根」的服务才算数：否则 auto 会把临时库的写入打到真库上。"""
    try:
        with urllib.request.urlopen(base.rstrip("/") + "/health", timeout=0.4) as resp:
            health = json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, OSError, ValueError):
        return False
    if not health.get("ok"):
        return False
    served = str(health.get("home") or "")
    return bool(served) and Path(served).expanduser() == store.home()


def _remote(base: str, method: str, path: str, body: dict | None = None,
            timeout: float = 20.0) -> tuple[int, dict]:
    payload = None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(base.rstrip("/") + path, data=payload, method=method)
    req.add_header("Content-Type", "application/json")
    req.add_header("Authorization", "Bearer " + _token())
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        try:
            return exc.code, json.loads(raw)
        except ValueError:
            return exc.code, {"ok": False, "error": raw[-400:]}
    except (urllib.error.URLError, OSError) as exc:
        return 2, {"ok": False, "error": "连不上服务：%s" % exc}


def use_server(args) -> bool:
    via = getattr(args, "via", "auto")
    if via == "local":
        return False
    base = getattr(args, "server", DEFAULT_SERVER) or DEFAULT_SERVER
    if via == "server":
        return True
    return _server_up(base)



def engine(*args: str) -> tuple[int, dict]:
    if not ENGINE.exists():
        return 2, {"ok": False, "error": "找不到 engine.py：%s" % ENGINE}
    proc = subprocess.run(
        [sys.executable, str(ENGINE), *args],
        cwd=str(REPO), capture_output=True, text=True,
    )
    try:
        payload = json.loads(proc.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        payload = {"ok": False, "error": "engine 输出不是 JSON",
                   "stderr": proc.stderr[-800:], "stdout": proc.stdout[-800:]}
    return proc.returncode, payload


def require_store() -> dict | None:
    if not store.state_path().exists():
        return {"ok": False, "error": "新库还没有 state.json；先跑 learn/migrate_dsh.py",
                "store": str(store.store_dir())}
    return None


def cmd_profile(args) -> int:
    if use_server(args):
        code, payload = _remote(getattr(args, "server", DEFAULT_SERVER), "GET", "/profile")
        print(json.dumps(payload, ensure_ascii=False))
        return 0 if code == 200 else 1
    missing = require_store()
    if missing:
        print(json.dumps(missing, ensure_ascii=False))
        return 2
    code, payload = engine("state", "--state", str(store.state_path()))
    print(json.dumps(payload, ensure_ascii=False))
    return code


def cmd_next(args) -> int:
    if use_server(args):
        body = {"advance": bool(args.advance), "noLesson": bool(args.no_lesson),
                "noProof": bool(getattr(args, "no_proof", False)),
                "chapter": args.chapter}
        code, payload = _remote(getattr(args, "server", DEFAULT_SERVER), "POST", "/next", body)
        print(json.dumps(payload, ensure_ascii=False))
        return 0 if code == 200 else 1
    missing = require_store()
    if missing:
        print(json.dumps(missing, ensure_ascii=False))
        return 2
    argv = ["next", "--state", str(store.state_path())]
    if args.advance:
        argv.append("--advance")
    if args.no_lesson:
        argv.append("--no-lesson")
    if getattr(args, "no_proof", False):
        argv.append("--no-proof")
    if args.chapter:
        argv += ["--chapter", args.chapter]
    with store.locked("write"):
        code, payload = engine(*argv)
    print(json.dumps(payload, ensure_ascii=False))
    return code


def cmd_answer(args) -> int:
    if use_server(args) and not args.dry_run:
        body = {"qid": args.qid, "choice": args.choice, "text": args.text}
        code, payload = _remote(getattr(args, "server", DEFAULT_SERVER), "POST", "/answer", body)
        print(json.dumps(payload, ensure_ascii=False))
        return 0 if code == 200 else 1
    missing = require_store()
    if missing:
        print(json.dumps(missing, ensure_ascii=False))
        return 2
    argv = ["answer", "--state", str(store.state_path()), "--qid", args.qid]
    if args.choice is not None:
        argv += ["--choice", str(args.choice)]
    if args.text:
        argv += ["--text", args.text]
    if args.dry_run:
        argv.append("--dry-run")
    with store.locked("write"):
        code, payload = engine(*argv)
    if code == 0 and payload.get("ok") and not args.dry_run:
        at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        data = {"qid": args.qid, "at": at, "kind": payload.get("kind") or "choice",
                "choice": args.choice, "text": args.text,
                "score": payload.get("score"), "correct": payload.get("correct")}
        event = store.make_event("answer", {k: v for k, v in data.items() if v is not None})
        with store.locked("import"):
            store.append_events([event])
        payload["eventId"] = event["id"]
    print(json.dumps(payload, ensure_ascii=False))
    return code


def cmd_status(args) -> int:
    if use_server(args):
        code, payload = _remote(getattr(args, "server", DEFAULT_SERVER), "GET", "/status")
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return 0 if code == 200 else 1
    manifest = store.read_json(store.manifest_path(), {}) or {}
    events = store.read_events()
    state = store.read_json(store.state_path(), {}) or {}
    result = {
        "ok": True,
        "home": str(store.home()),
        "store": str(store.store_dir()),
        "hasState": store.state_path().exists(),
        "events": {"total": len(events),
                   "answer": sum(1 for e in events if e.get("kind") == "answer"),
                   "skip": sum(1 for e in events if e.get("kind") == "skip")},
        "state": {"history": len(state.get("history") or []),
                  "issued_qid": state.get("issued_qid")},
        "manifest": {"importedAt": manifest.get("importedAt"),
                     "mode": manifest.get("mode"),
                     "source": (manifest.get("source") or {}).get("path"),
                     "counts": manifest.get("counts")},
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="学习后端 P0 CLI")
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--via", choices=("auto", "local", "server"), default="auto",
                        help="auto=服务在跑就走服务，否则本地（默认）")
    common.add_argument("--server", default=DEFAULT_SERVER, help="服务地址")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("profile", help="学习画像（engine state）", parents=[common])
    p.set_defaults(func=cmd_profile)
    p = sub.add_parser("state", help="profile 的别名", parents=[common])
    p.set_defaults(func=cmd_profile)

    p = sub.add_parser("next", help="出下一题", parents=[common])
    p.add_argument("--advance", action="store_true")
    p.add_argument("--no-lesson", action="store_true", dest="no_lesson")
    p.add_argument("--no-proof", action="store_true", dest="no_proof",
                   help="只走选择题/教学路径：不恢复也不穿插证明题（#307）")
    p.add_argument("--chapter")
    p.set_defaults(func=cmd_next)

    p = sub.add_parser("answer", help="作答（写状态 + 追加事件）", parents=[common])
    p.add_argument("--qid", required=True)
    p.add_argument("--choice", type=int)
    p.add_argument("--text")
    p.add_argument("--dry-run", action="store_true", dest="dry_run")
    p.set_defaults(func=cmd_answer)

    p = sub.add_parser("status", help="新库概览", parents=[common])
    p.set_defaults(func=cmd_status)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
