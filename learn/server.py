#!/usr/bin/env python3
"""学习后端常驻服务（P1）：本机 HTTP + token，worker 保活。

    python3 learn/server.py start     # 后台起服务（PID/日志都写 ~/.soko-learn）
    python3 learn/server.py status
    python3 learn/server.py stop
    python3 learn/server.py run --port 8791     # 前台跑（调试 / 测试）

接口（全部 JSON；除 /health 外都要 token）：

    GET  /health                      存活探针，不需要 token
    GET  /profile                     = engine state（Agent 感知接口）
    GET  /status                      库 + 服务概况
    POST /next                        {"advance":bool,"chapter":..,"noLesson":bool}
    POST /answer                      {"qid":..,"choice":1-4,"text":..,"dryRun":bool,
                                       "requestId":..,"elapsedMs":..}

写路径与 `cli.py` 共用 `store.locked("write")`，所以 daemon、CLI、DSH 三端
同时写也不会互相覆盖；每道题的作答只记一次（重复提交返回 `duplicate`）。
"""

from __future__ import annotations

import argparse
import json
import os
import select
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import secrets
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
sys.path.insert(0, str(HERE))
import store  # noqa: E402

VERSION = "p1"
DEFAULT_PORT = 8791
STARTED_AT = time.time()
MAX_BODY = 1 << 20


# ───────────────────────── 运行时文件 ─────────────────────────
def token_path() -> Path:
    return store.home() / "token"


def pid_path() -> Path:
    return store.home() / "server.pid"


def log_path() -> Path:
    return store.home() / "server.log"


def ensure_token() -> str:
    path = token_path()
    if path.exists():
        token = path.read_text(encoding="utf-8").strip()
        if token:
            return token
    token = secrets.token_hex(16)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(token + "\n", encoding="utf-8")
    os.chmod(path, 0o600)
    return token


def read_pid() -> int | None:
    try:
        return int(pid_path().read_text(encoding="utf-8").strip())
    except (OSError, ValueError):
        return None


def pid_alive(pid: int | None) -> bool:
    if not pid:
        return False
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


# ───────────────────────── worker ─────────────────────────
class Worker:
    """engine 常驻进程的客户端；一个进程、一条管道、一把锁。"""

    def __init__(self, timeout: float = 30.0):
        self.timeout = timeout
        self.proc: subprocess.Popen | None = None
        self.lock = threading.Lock()
        self.restarts = 0

    def _spawn(self) -> None:
        if self.proc is not None:
            self.restarts += 1          # 崩过一次才算重启，首次启动不计
        self.proc = subprocess.Popen(
            [sys.executable, str(HERE / "worker.py")],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, bufsize=1, cwd=str(REPO),
        )

    def _alive(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def _roundtrip(self, line: str) -> str:
        assert self.proc and self.proc.stdin and self.proc.stdout
        self.proc.stdin.write(line + "\n")
        self.proc.stdin.flush()
        ready, _, _ = select.select([self.proc.stdout], [], [], self.timeout)
        if not ready:
            raise TimeoutError("worker 超时")
        out = self.proc.stdout.readline()
        if not out:
            raise RuntimeError("worker 退出")
        return out

    def call(self, req: dict) -> dict:
        line = json.dumps(req, ensure_ascii=False)
        with self.lock:
            for attempt in (0, 1):
                try:
                    if not self._alive():
                        self._spawn()
                    resp = json.loads(self._roundtrip(line))
                    if attempt:
                        resp["workerRestarted"] = True
                    return resp
                except (OSError, ValueError, RuntimeError, TimeoutError) as exc:
                    self.kill()
                    if attempt:
                        return {"ok": False, "code": 2,
                                "error": "worker 不可用：%s: %s" % (type(exc).__name__, exc)}
            return {"ok": False, "code": 2, "error": "worker 不可用"}

    def info(self) -> dict:
        if self.proc is None:
            return {"alive": False, "started": False, "restarts": self.restarts}
        if not self._alive():
            return {"alive": False, "started": True, "restarts": self.restarts}
        ping = self.call({"cmd": "ping"})
        return {"alive": True, "pid": self.proc.pid, "restarts": self.restarts,
                **(ping.get("payload") or {})}

    def kill(self) -> None:
        if self.proc is not None:
            self.restarts += 1
            for stream in (self.proc.stdin, self.proc.stdout, self.proc.stderr):
                if stream is not None:
                    with _suppress():
                        stream.close()
            with _suppress():
                self.proc.kill()
            with _suppress():
                self.proc.wait(timeout=2)
            self.proc = None


class _suppress:
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return True


WORKER = Worker()


# ───────────────────────── 领域逻辑 ─────────────────────────
def parse_at(text) -> float:
    try:
        return datetime.strptime(str(text), "%Y-%m-%dT%H:%M:%SZ").replace(
            tzinfo=timezone.utc).timestamp()
    except (TypeError, ValueError):
        return 0.0


def recent_answer(state: dict, qid: str, window_sec: float = 90.0) -> dict | None:
    """同一题刚判过就再提交：当作重试，不重复计分。

    `engine.apply_answer` 判完会把 `issued_qid` 清空，所以不能靠 issued 比对，
    只能看「最近 window 秒内有没有这道题的 history」。
    """
    now = time.time()
    for entry in reversed(state.get("history") or []):
        if entry.get("qid") != qid:
            continue
        if now - parse_at(entry.get("at")) <= window_sec:
            return entry
        break
    return None


# 聊天前端只要「够用的一小块」：全量 mastery 有近百个 tag、profile 有 116KB
def slim(payload: dict, keep_weak: int = 5) -> dict:
    out = dict(payload)
    mastery = out.pop("mastery", None)
    if isinstance(mastery, dict):
        weakest = sorted(mastery.items(),
                         key=lambda kv: (kv[1] or {}).get("mastery", 1.0))[:keep_weak]
        out["masteryWeakest"] = [{"tag": tag, **(value or {})} for tag, value in weakest]
        out["masteryCount"] = len(mastery)
    progress = dict(out.get("progress") or {})
    progress.pop("due_tags", None)
    if "wrong" in progress:
        progress["wrong"] = progress["wrong"][:3]
    out["progress"] = progress
    out["view"] = "lite"
    return out


def log_answer(qid: str, choice, text, payload: dict) -> dict:
    at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    data = {"qid": qid, "at": at, "kind": payload.get("kind") or "choice",
            "choice": choice, "text": text, "score": payload.get("score"),
            "correct": payload.get("correct")}
    event = store.make_event("answer", {k: v for k, v in data.items() if v is not None})
    with store.locked("import"):
        store.append_events([event])
    return event


PUBLIC_QUESTION_KEYS = ("id", "chapter", "unit", "level", "tags", "prompt",
                        "options", "difficulty", "variants", "prereq", "kps", "kind")


def public_question(question: dict) -> dict:
    """题面公开版：**不下发 answer / why / source**（前端拿不到答案）。"""
    return {key: question.get(key) for key in PUBLIC_QUESTION_KEYS if key in question}


def ensure_issue_token(advance: bool, state_before: dict) -> str:
    """每次真正出题发一个随机 issueId；恢复同题时沿用旧 token。

    调用方必须已持 `store.locked("write")`。旧卡片拿旧 token 回来 ⇒ 服务端可拒，
    这是「卡片永久留在聊天里」的唯一可靠护栏（旧卡拿旧 token 回来会被拒）。
    """
    state = store.read_json(store.state_path(), {}) or {}
    qid = state.get("issued_qid")
    if not qid:
        return ""
    token = state.get("issued_token")
    if advance or state_before.get("issued_qid") != qid or not token:
        token = secrets.token_hex(8)
        state["issued_token"] = token
        store.atomic_write_json(store.state_path(), state)
    return token


def stale_payload(state: dict, qid: str, hint: str) -> dict:
    return {"ok": True, "stale": True, "qid": qid,
            "currentQid": state.get("issued_qid"), "hint": hint}


def do_profile(lite: bool = False) -> tuple[int, dict]:
    if not store.state_path().exists():
        return 2, {"ok": False, "error": "新库还没有 state.json；先跑 learn/migrate_dsh.py"}
    resp = WORKER.call({"cmd": "state", "state": str(store.state_path())})
    payload = resp.get("payload") or resp
    if lite and payload.get("ok"):
        keep = {key: payload.get(key) for key in
                ("progress", "issued_qid", "issued_at", "pending_card", "flow",
                 "calibration", "last_decision", "confusions")}
        payload = slim({"ok": True, **keep})
    return (0 if resp.get("ok") else 2), payload


def do_next(body: dict) -> tuple[int, dict]:
    if not store.state_path().exists():
        return 2, {"ok": False, "error": "新库还没有 state.json；先跑 learn/migrate_dsh.py"}
    state_before = store.read_json(store.state_path(), {}) or {}
    req = {"cmd": "next", "state": str(store.state_path()),
           "advance": bool(body.get("advance")), "noLesson": bool(body.get("noLesson")),
           "chapter": body.get("chapter"), "level": body.get("level"),
           "kp": body.get("kp"), "seed": body.get("seed") or 0}
    with store.locked("write"):
        resp = WORKER.call(req)
        payload = resp.get("payload") or resp
        if resp.get("ok") and payload.get("ok"):
            question = payload.get("question")
            if isinstance(question, dict) and question.get("id"):
                token = ensure_issue_token(bool(body.get("advance")), state_before)
                payload["issueId"] = token
                state_after = store.read_json(store.state_path(), {}) or {}
                payload["issuedAt"] = state_after.get("issued_at")
                if not body.get("full"):
                    payload["question"] = public_question(question)
            else:
                # 教学卡 / 代码题：当前没有待答题，旧 token 立即失效。
                state_after = store.read_json(store.state_path(), {}) or {}
                if state_after.pop("issued_token", None) is not None:
                    store.atomic_write_json(store.state_path(), state_after)
    if payload.get("ok") and not body.get("full"):
        payload = slim(payload)
    return (0 if resp.get("ok") else 1), payload


def do_answer(body: dict) -> tuple[int, dict]:
    qid = body.get("qid")
    if not qid:
        return 2, {"ok": False, "error": "缺 qid"}
    choice = body.get("choice")
    text = body.get("text")
    dry_run = bool(body.get("dryRun"))
    if not store.state_path().exists():
        return 2, {"ok": False, "error": "新库还没有 state.json；先跑 learn/migrate_dsh.py"}

    req = {"cmd": "answer", "state": str(store.state_path()), "qid": qid,
           "choice": choice if choice is not None else 0, "text": text,
           "dryRun": dry_run, "elapsedMs": body.get("elapsedMs")}
    with store.locked("write"):
        state = store.read_json(store.state_path(), {}) or {}
        seen = None if dry_run else recent_answer(state, qid)
        if seen:
            return 0, {"ok": True, "duplicate": True, "qid": qid,
                       "correct": seen.get("correct"), "at": seen.get("at"),
                       "hint": "这题刚判过，未重复计入"}
        issue_id = body.get("issueId")
        issued_token = state.get("issued_token")
        # 只有显式带 issueId 的新前端会被校验；CLI/旧 DSH 不带 ⇒ 保持兼容。
        if issue_id and (not issued_token or issue_id != issued_token):
            return 0, stale_payload(state, qid, "这道题已经翻篇了")
        resp = WORKER.call(req)
        payload = resp.get("payload") or resp
        if resp.get("ok") and payload.get("ok") and not dry_run:
            state_after = store.read_json(store.state_path(), {}) or {}
            if state_after.pop("issued_token", None) is not None:
                store.atomic_write_json(store.state_path(), state_after)
            event = log_answer(qid, choice, text, payload)
            payload["eventId"] = event["id"]
    if payload.get("ok") and not body.get("full"):
        payload = slim(payload)
    return (0 if resp.get("ok") else 1), payload


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def do_hint(body: dict) -> tuple[int, dict]:
    qid = body.get("qid")
    if not qid:
        return 2, {"ok": False, "error": "缺 qid"}
    # 复用引擎的 dry-run 提示（KP 的 keyPoint），但**剥掉 correct**：提示不能泄底。
    resp = WORKER.call({"cmd": "answer", "state": str(store.state_path()),
                        "qid": qid, "choice": 0, "dryRun": True})
    payload = resp.get("payload") or resp
    if not resp.get("ok") or not payload.get("ok"):
        return 1, payload
    hint = payload.get("hint") or "回到定义：把题干里的符号展开成「逐个元素」的命题，再对照选项。"
    return 0, {"ok": True, "qid": qid, "hint": hint,
               "kind": payload.get("kind") or "choice"}


def do_explain(body: dict) -> tuple[int, dict]:
    qid = body.get("qid")
    if not qid:
        return 2, {"ok": False, "error": "缺 qid"}
    # explain 会写 confusions，仍是写路径。
    with store.locked("write"):
        resp = WORKER.call({"cmd": "explain", "state": str(store.state_path()), "qid": qid})
    payload = resp.get("payload") or resp
    return (0 if resp.get("ok") and payload.get("ok") else 1), payload


def do_history(limit: int = 20) -> tuple[int, dict]:
    resp = WORKER.call({"cmd": "history", "state": str(store.state_path()),
                        "limit": max(1, min(int(limit or 20), 200))})
    payload = resp.get("payload") or resp
    return (0 if resp.get("ok") else 1), payload


def do_review(body: dict) -> tuple[int, dict]:
    qid = body.get("qid")
    if not qid:
        return 2, {"ok": False, "error": "缺 qid"}
    resp = WORKER.call({"cmd": "review", "state": str(store.state_path()), "qid": qid})
    payload = resp.get("payload") or resp
    return (0 if resp.get("ok") else 1), payload


def do_map() -> tuple[int, dict]:
    resp = WORKER.call({"cmd": "map", "state": str(store.state_path())})
    payload = resp.get("payload") or resp
    return (0 if resp.get("ok") else 1), payload


def do_skip(body: dict) -> tuple[int, dict]:
    qid = body.get("qid")
    if not qid:
        return 2, {"ok": False, "error": "缺 qid"}
    state = store.read_json(store.state_path(), {}) or {}
    if qid != state.get("issued_qid"):
        return 0, stale_payload(state, qid, "这道题已经翻篇了")
    issue_id = body.get("issueId")
    if issue_id and state.get("issued_token") and issue_id != state.get("issued_token"):
        return 0, stale_payload(state, qid, "这道题已经翻篇了")
    code, payload = do_next({"advance": True, "noLesson": True,
                             "full": bool(body.get("full"))})
    if payload.get("ok"):
        event = store.make_event("skip", {"qid": qid, "at": _now()})
        with store.locked("import"):
            store.append_events([event])
    return code, payload


def _parse_engine_args(args) -> tuple[str, dict]:
    """把 `engine.py <cmd> --flag value ...` 拆成 (cmd, opts)；`--state` 一律丢弃。"""
    argv = [str(item) for item in (args or [])]
    if not argv:
        return "", {}
    cmd = argv[0]
    opts: dict = {}
    index = 1
    while index < len(argv):
        token = argv[index]
        if token == "--state":
            index += 2
            continue
        if not token.startswith("--"):
            index += 1
            continue
        key = token[2:].replace("-", "_")
        nxt = argv[index + 1] if index + 1 < len(argv) else None
        if nxt is not None and not nxt.startswith("--"):
            opts[key] = nxt
            index += 2
        else:
            opts[key] = True
            index += 1
    return cmd, opts


def _int_opt(opts: dict, key: str, default=None):
    try:
        return int(opts.get(key))
    except (TypeError, ValueError):
        return default


def do_engine(body: dict) -> tuple[int, dict]:
    """给本地可信前端（DSH）的透明引擎桥。

    与 `/next` `/answer` 的区别：返回**完整题面**（含 answer/why）——这条路由只给本机
    token 持有者用；公开前端只走 `/next` 的公开版。所有写仍走同一个 worker/锁，
    所以「一个后端」不破。
    """
    cmd, opts = _parse_engine_args(body.get("args"))
    if cmd == "next":
        return do_next({"advance": bool(opts.get("advance")),
                        "noLesson": bool(opts.get("no_lesson")),
                        "chapter": opts.get("chapter") or None,
                        "level": _int_opt(opts, "level"),
                        "kp": opts.get("kp") or None,
                        "seed": _int_opt(opts, "seed", 0) or 0,
                        "full": True})
    if cmd == "answer":
        return do_answer({"qid": opts.get("qid"), "choice": _int_opt(opts, "choice", 0),
                          "text": opts.get("text") if isinstance(opts.get("text"), str) else None,
                          "dryRun": bool(opts.get("dry_run")),
                          "elapsedMs": _int_opt(opts, "elapsed_ms"),
                          "full": True})
    req = {"cmd": cmd, "state": str(store.state_path())}
    if cmd in ("state", "map"):
        pass
    elif cmd == "explain":
        req["qid"] = opts.get("qid")
    elif cmd == "skip-kp":
        req["kp"] = opts.get("kp") or None
    elif cmd == "mark-code":
        req["exercise"] = opts.get("exercise")
        req["solved"] = bool(opts.get("solved"))
    elif cmd == "skip-code":
        req["exercise"] = opts.get("exercise")
    elif cmd == "code-next":
        req["course"] = opts.get("course") or "set-theory"
    else:
        return 2, {"ok": False, "error": "unsupported engine cmd: %r" % (cmd,)}
    with store.locked("write"):
        resp = WORKER.call(req)
    payload = resp.get("payload") or resp
    return (0 if resp.get("ok") else 1), payload


def do_whoami() -> tuple[int, dict]:
    return 0, {"ok": True, "learner": "me", "home": str(store.home()),
               "state": str(store.state_path()), "engine": WORKER.info()}


def do_status() -> tuple[int, dict]:
    manifest = store.read_json(store.manifest_path(), {}) or {}
    events = store.read_events()
    state = store.read_json(store.state_path(), {}) or {}
    return 0, {
        "ok": True, "version": VERSION,
        "home": str(store.home()), "store": str(store.store_dir()),
        "hasState": store.state_path().exists(),
        "events": {"total": len(events),
                   "answer": sum(1 for e in events if e.get("kind") == "answer"),
                   "skip": sum(1 for e in events if e.get("kind") == "skip")},
        "state": {"history": len(state.get("history") or []),
                  "issued_qid": state.get("issued_qid")},
        "manifest": {"importedAt": manifest.get("importedAt"),
                     "mode": manifest.get("mode"),
                     "counts": manifest.get("counts")},
        "server": {"pid": os.getpid(), "uptimeSec": round(time.time() - STARTED_AT, 1)},
        "worker": WORKER.info(),
    }


# ───────────────────────── HTTP ─────────────────────────
class Handler(BaseHTTPRequestHandler):
    server_version = "soko-learn/" + VERSION
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # 静默：日志只记异常
        return

    # —— 基础 ——
    def _send(self, code: int, obj: dict) -> None:
        code = 204 if code == 204 else (200 if code in (0, None) else
                                        (code if 200 <= int(code) <= 599 else 400))
        body = b"" if code == 204 else (json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Soko-Token, X-Soko-Learner")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(body)

    def _token_ok(self) -> bool:
        expected = ensure_token()
        header = self.headers.get("Authorization") or ""
        bearer = header[7:].strip() if header.lower().startswith("bearer ") else ""
        supplied = bearer or (self.headers.get("X-Soko-Token") or "").strip()
        if not supplied:
            supplied = (urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
                        .get("token") or [""])[0]
        return bool(supplied) and secrets.compare_digest(supplied, expected)

    def _body(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        if length > MAX_BODY:
            raise ValueError("请求体过大")
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8") or "{}")

    def _route(self, method: str) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        query = urllib.parse.parse_qs(parsed.query)
        if method == "OPTIONS":
            self._send(204, {})
            return
        if path == "/health":
            info = WORKER.info()
            self._send(200, {"ok": True, "name": "soko-learn", "version": VERSION,
                             "pid": os.getpid(), "port": self.server.server_address[1],
                             "home": str(store.home()),
                             "snapshot": info.get("snapshot"),
                             "staleCode": bool(info.get("staleCode")),
                             "questions": info.get("questions"),
                             "worker": {"alive": bool(info.get("alive")),
                                        "pid": info.get("pid"),
                                        "reloadedAt": info.get("reloadedAt")}})
            return
        if not self._token_ok():
            self._send(401, {"ok": False, "error": "unauthorized",
                             "hint": "token 在 %s" % token_path()})
            return
        try:
            if method == "GET" and path in ("/profile", "/state"):
                code, payload = do_profile(lite=bool(query.get("lite")))
            elif method == "GET" and path == "/status":
                code, payload = do_status()
            elif method == "POST" and path == "/next":
                code, payload = do_next(self._body())
            elif method == "POST" and path == "/answer":
                code, payload = do_answer(self._body())
            elif method == "POST" and path == "/hint":
                code, payload = do_hint(self._body())
            elif method == "POST" and path == "/explain":
                code, payload = do_explain(self._body())
            elif method == "POST" and path == "/skip":
                code, payload = do_skip(self._body())
            elif method == "POST" and path == "/review":
                code, payload = do_review(self._body())
            elif method == "POST" and path == "/engine":
                code, payload = do_engine(self._body())
            elif method == "GET" and path == "/history":
                code, payload = do_history(int((query.get("limit") or ["20"])[0]))
            elif method == "GET" and path == "/map":
                code, payload = do_map()
            elif method == "GET" and path == "/whoami":
                code, payload = do_whoami()
            else:
                code, payload = 404, {"ok": False, "error": "no route: %s %s" % (method, path)}
        except ValueError as exc:
            code, payload = 400, {"ok": False, "error": str(exc)}
        except Exception as exc:  # 服务不崩，错误如实返回
            code, payload = 500, {"ok": False, "error": "%s: %s" % (type(exc).__name__, exc)}
        payload.setdefault("server", "soko-learn/" + VERSION)
        self._send(code, payload)

    def do_GET(self):
        self._route("GET")

    def do_POST(self):
        self._route("POST")

    def do_OPTIONS(self):
        self._route("OPTIONS")


def make_server(host: str = "127.0.0.1", port: int = DEFAULT_PORT) -> ThreadingHTTPServer:
    httpd = ThreadingHTTPServer((host, port), Handler)
    httpd.daemon_threads = True
    return httpd


def serve(host: str = "127.0.0.1", port: int = DEFAULT_PORT) -> int:
    httpd = make_server(host, port)
    ensure_token()
    pid_path().parent.mkdir(parents=True, exist_ok=True)
    pid_path().write_text(str(os.getpid()) + "\n", encoding="utf-8")
    threading.Thread(target=lambda: WORKER.call({"cmd": "ping"}), daemon=True).start()
    actual = httpd.server_address[1]
    print(json.dumps({"ok": True, "host": host, "port": actual,
                      "pid": os.getpid(), "token": str(token_path())}, ensure_ascii=False),
          flush=True)
    try:
        httpd.serve_forever()
    finally:
        with _suppress():
            httpd.server_close()
        with _suppress():
            if read_pid() == os.getpid():
                pid_path().unlink()
    return 0


# ───────────────────────── 控制（start/stop/status） ─────────────────────────
def probe(port: int = DEFAULT_PORT, host: str = "127.0.0.1", timeout: float = 0.6) -> dict | None:
    try:
        with urllib.request.urlopen("http://%s:%d/health" % (host, port), timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, OSError, ValueError):
        return None


def cmd_start(args) -> int:
    if pid_alive(read_pid()):
        alive = probe(args.port) or {}
        print(json.dumps({"ok": True, "alreadyRunning": True, "pid": read_pid(),
                          "port": alive.get("port", args.port)}, ensure_ascii=False))
        return 0
    log_path().parent.mkdir(parents=True, exist_ok=True)
    log = open(log_path(), "a", encoding="utf-8")
    pid = os.fork()
    if pid > 0:
        for _ in range(60):
            health = probe(args.port)
            if health:
                print(json.dumps({"ok": True, "started": True, "pid": health.get("pid"),
                                  "port": health.get("port"),
                                  "log": str(log_path()),
                                  "token": str(token_path())}, ensure_ascii=False))
                return 0
            time.sleep(0.1)
        print(json.dumps({"ok": False, "error": "启动超时，看日志：" + str(log_path())},
                         ensure_ascii=False))
        return 1
    os.setsid()
    pid = os.fork()
    if pid > 0:
        os._exit(0)
    os.chdir(str(REPO))
    devnull = open(os.devnull, "rb")
    os.dup2(devnull.fileno(), 0)
    os.dup2(log.fileno(), 1)
    os.dup2(log.fileno(), 2)
    serve(args.host, args.port)
    os._exit(0)


def cmd_stop(args) -> int:
    pid = read_pid()
    if not pid_alive(pid):
        with _suppress():
            pid_path().unlink()
        print(json.dumps({"ok": True, "stopped": False, "reason": "没有在跑"}, ensure_ascii=False))
        return 0
    os.kill(pid, signal.SIGTERM)
    for _ in range(50):
        if not pid_alive(pid):
            break
        time.sleep(0.1)
    else:
        with _suppress():
            os.kill(pid, signal.SIGKILL)
    with _suppress():
        pid_path().unlink()
    print(json.dumps({"ok": True, "stopped": True, "pid": pid}, ensure_ascii=False))
    return 0


def cmd_status(args) -> int:
    pid = read_pid()
    health = probe(args.port)
    print(json.dumps({"ok": True, "running": bool(health),
                      "pid": pid, "pidAlive": pid_alive(pid), "health": health,
                      "port": args.port, "token": str(token_path()),
                      "log": str(log_path())}, ensure_ascii=False, indent=2))
    return 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="学习后端常驻服务 P1")
    sub = parser.add_subparsers(dest="command", required=True)
    for name, func in (("start", cmd_start), ("stop", cmd_stop), ("status", cmd_status)):
        p = sub.add_parser(name)
        p.add_argument("--host", default="127.0.0.1")
        p.add_argument("--port", type=int, default=DEFAULT_PORT)
        p.set_defaults(func=func)
    p = sub.add_parser("run", help="前台运行")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=DEFAULT_PORT)
    p.set_defaults(func=lambda a: serve(a.host, a.port))
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
