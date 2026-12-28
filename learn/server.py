#!/usr/bin/env python3
"""学习后端常驻服务（P1）：本机 HTTP + token，worker 保活。

    python3 learn/server.py start     # 后台起服务（PID/日志都写 ~/.soko-learn）
    python3 learn/server.py status
    python3 learn/server.py stop
    python3 learn/server.py run --port 8791     # 前台跑（调试 / 测试）

接口（全部 JSON；除 `GET /health` 与 `POST /v1/device/register` 外都要 token）：

    GET  /health                      存活探针，不需要 token
    GET  /profile                     = engine state（Agent 感知接口）
    GET  /status                      库 + 服务概况
    GET  /whoami                      当前身份（admin/设备）与库路径
    POST /next                        {"advance":bool,"chapter":..,"noLesson":bool,"noProof":bool}
    POST /answer                      {"qid":..,"choice":1-4,"text":..,"dryRun":bool,
                                       "requestId":..,"elapsedMs":..}
    POST /skip                        {"qid":..,"issueId":..}  当前题或进行中的证明题
    POST /engine                      {"args":[...]}  engine.py 直连桥（含证明题动作）
    POST /v1/sync                     离线作答批次补交（按 batchId 幂等；choice 1 基）
    POST /v1/device/register          设备注册（免鉴权；发 15 分钟设备令牌，按设备分库）

证明题（#299/#307）：`/next` 可能返回 `kind:"proof"`（带 `exercise`/`body`/`stage`）。
推进/收口走 `/engine` 的 `{"args":[...]}`，与 `engine.py` CLI 同形：
    ["proof-next", "--id", <id>]                         取题/恢复/换题
    ["proof-next", "--from", <选择题 qid>]                转证明：现场从 source/题干+答案派生证明题（#361；无回退）
    ["proof-from-choice", "--qid", <选择题 qid>]          现场派生证明任务 JSON（只读；#361）
    ["proof-save", "--proof", <id>, "--body", '<json>', "--batch-start", N]  提交已判过的步骤
                                                          （JSON 字符串数组；#366 多步批次起点，0 基）
    ["mark-proof", "--proof", <id>, "--solved"|"--skipped", "--stage", N]  收口
    ["skip-proof", "--proof", <id>] / ["proof-rewind", "--proof", <id>, "--stage", N,
                                        "--keep-future"]  回退；#364 --keep-future 保留被截掉的当前分支
    ["proof-restore-future", "--proof", <id>|...]        恢复保留的后续分支（与当前分支互换，可再切回；#364）
    ["proof-hint", "--proof", <id>]                      课程提示（只读）
    ["proof-reopen", "--proof", <id>|..., "--stage", N]   撤销最近闭合（#357；缺省回 last.stage-1）
    ["proof-record-reject", "--proof", <id>|..., "--instruction", .., "--step", ..,
     "--diagnostics", '<JSON>', "--clear"]                一次性拒绝记录（#357）
    ["proof-pending", "--proof", <id>|..., "--suggestion", '<JSON: {step,...}>',
     "--clear"]                                           一次性待确认建议（#357）
    ["proof-pending-plan", "--proof", <id>|..., "--plan",
     '<JSON: {instruction, targetGoalKey, targetIndex, total}>', "--clear"]
                                                         待执行的跨目标计划（#366；有界）
不想做证明题的客户端：`/next {"noProof":true}` 只走选择题/教学路径（不恢复也不穿插
proof，`issued_proof` 保留）；或对 proof 调 `/skip {"qid": <proof id>}`（等价
`mark-proof --skipped` 后推进到下一题）。

鉴权：admin token（`$SOKO_LEARN_HOME/token`）→ 默认库；设备令牌 → `devices/<deviceId>/store`。
契约：`learn/contracts/learn-api.v1.json`（冻结）与 `learn-api.v1.1.json`（多设备）。

写路径与 `cli.py` 共用 `store.locked("write")`，所以 daemon、CLI、DSH 三端
同时写也不会互相覆盖；每道题的作答只记一次（重复提交返回 `duplicate`）。

`state.json` 损坏守卫（`state_health`）：坏文件存在时不静默重置/不覆盖，所有读写 state
的接口返回 500 `STATE_CORRUPT`；`/health` `/whoami` `/status` 不受影响，修复后自动恢复。
"""

from __future__ import annotations

import argparse
import hashlib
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
            "currentQid": state.get("issued_qid"),
            "currentProof": state.get("issued_proof"), "hint": hint}


# ───────────────────────── 离线批次补交（POST /v1/sync） ─────────────────────────
MAX_SYNC_ANSWERS = 50


def _sync_batches_path():
    return store.store_dir() / "sync-batches.json"


def do_sync(body: dict) -> tuple[int, dict]:
    """离线作答批次补交。契约见 `learn/contracts/learn-api.v1.json` 的 `POST /v1/sync`。

    - choice 必须 **1 基**：0 基客户端在这里当场 400（L-001）；
    - 同 batchId 幂等：重复提交 accepted=0 / duplicates=n；
    - issueId 只校验形状、**不校验时效**：离线期间签的 issue 早已翻篇，补交按
      qid+choice 重新判——服务端判卷才是唯一真相；
    - 逐题判完再写批次记录：崩在中间最多重放一次，靠 recent_answer 的 90s 去重兜住。
    """
    if not store.state_path().exists():
        return 2, {"ok": False, "error": "新库还没有 state.json；先跑 learn/migrate_dsh.py"}
    batch_id = body.get("batchId")
    answers = body.get("answers")
    if not isinstance(batch_id, str) or not batch_id.strip():
        return 2, {"ok": False, "error": "缺 batchId"}
    if not isinstance(answers, list) or not answers:
        return 2, {"ok": False, "error": "answers 必须是非空数组"}
    if len(answers) > MAX_SYNC_ANSWERS:
        return 2, {"ok": False, "error": "单批最多 %d 条" % MAX_SYNC_ANSWERS}
    for item in answers:
        if (not isinstance(item, dict) or not isinstance(item.get("qid"), str)
                or not item.get("qid")):
            return 2, {"ok": False, "error": "answers[*] 缺 qid"}
        if not isinstance(item.get("issueId"), str):
            return 2, {"ok": False, "error": "answers[*] 缺 issueId"}
        choice = item.get("choice")
        if isinstance(choice, bool) or not isinstance(choice, int) or choice < 1:
            return 2, {"ok": False, "error": "choice 必须 1 基（>=1），收到 %r" % (choice,)}

    with store.locked("sync"):
        batches = store.read_json(_sync_batches_path(), {}) or {}
    prev = batches.get(batch_id)
    if isinstance(prev, dict):
        return 0, {"ok": True, "batchId": batch_id, "accepted": 0,
                   "duplicates": int(prev.get("total") or len(answers)),
                   "idempotent": True}

    accepted = duplicates = rejected = 0
    results = []
    for item in answers:
        qid = item["qid"]
        # 不带 issueId：do_answer 只在显式带 issueId 时才做时效校验
        code, res = do_answer({"qid": qid, "choice": item["choice"]})
        if code != 0 or not res.get("ok"):
            rejected += 1
            results.append({"qid": qid, "rejected": res.get("error") or "answer failed"})
        elif res.get("duplicate"):
            duplicates += 1
            results.append({"qid": qid, "duplicate": True})
        else:
            accepted += 1
            results.append({"qid": qid, "correct": bool(res.get("correct"))})

    with store.locked("sync"):
        batches = store.read_json(_sync_batches_path(), {}) or {}
        batches[batch_id] = {"total": len(answers), "accepted": accepted,
                             "duplicates": duplicates, "rejected": rejected,
                             "at": _now()}
        store.atomic_write_json(_sync_batches_path(), batches)
    return 0, {"ok": True, "batchId": batch_id, "accepted": accepted,
               "duplicates": duplicates, "rejected": rejected, "results": results}


# ───────────────────────── state.json 损坏守卫 ─────────────────────────
STATE_GUARD_PATHS = ("/profile", "/state", "/next", "/answer", "/v1/sync", "/hint",
                     "/explain", "/skip", "/review", "/engine", "/history", "/map")


def _drain_body(handler) -> None:
    """提前返回（401 / state 损坏）前把请求体读完。

    HTTP keep-alive 下，没读的 body 会留在连接里，被当成下一条请求的请求行 ⇒ 下一次请求 501。
    """
    try:
        length = int(handler.headers.get("Content-Length") or 0)
    except Exception:
        length = 0
    if length > 0:
        try:
            handler.rfile.read(length)
        except Exception:
            pass


def state_health() -> dict | None:
    """state.json 损坏/不可读时返回可读错误（**不静默重置、不覆盖坏文件**）。

    返回 None = 健康（或还不存在，交给各路由自己的「新库还没有 state.json」提示）。
    """
    path = store.state_path()
    if not path.exists():
        return None
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(doc, dict):
            raise ValueError("顶层不是 JSON 对象")
        return None
    except Exception as exc:
        detail = str(exc).strip().replace("\n", " ")[:160] or type(exc).__name__
        return {
            "ok": False,
            "code": "STATE_CORRUPT",
            "error": ("state.json 损坏或不可读（%s）；已停止读写以保护现场，"
                      "请从备份恢复，或重新初始化后再试" % detail),
        }


# ───────────────────────── 多设备最小版（设备码 + 设备令牌） ─────────────────────────
DEVICE_TTL_SEC = 900  # 契约：设备令牌 15 分钟轮换；测试/演示可用 SOKO_DEVICE_TTL 调小


def _device_ttl() -> int:
    """设备令牌 TTL（秒）：默认 900，`SOKO_DEVICE_TTL` 可调；契约允许 1..3600。"""
    try:
        return min(3600, max(1, int(os.environ.get("SOKO_DEVICE_TTL") or DEVICE_TTL_SEC)))
    except (TypeError, ValueError):
        return DEVICE_TTL_SEC


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _tokens_path() -> Path:
    return store.devices_root() / "tokens.json"


def _load_tokens() -> dict:
    raw = store.read_json(_tokens_path(), {}) or {}
    return raw if isinstance(raw, dict) else {}


def register_device(body: dict) -> dict:
    """POST /v1/device/register：建/复用该设备的分库，签发设备令牌（旧令牌轮换失效）。"""
    device_id = body.get("deviceId") if isinstance(body, dict) else None
    if not store.valid_device_id(device_id):
        raise ValueError("deviceId 需为 3–64 位 [A-Za-z0-9._-]，且以字母/数字开头")
    if device_id == "default":
        # `default` 是迁移后的默认库目录名；注册它会让 admin 立刻切到一个空 default 库（legacy 进度看似丢失）。
        raise ValueError("deviceId \"default\" 是默认库保留名；请使用其它设备码（如 dev-<16hex>）")
    now = time.time()
    ttl = _device_ttl()
    store.device_store_dir(device_id).mkdir(parents=True, exist_ok=True)
    state = store.device_store_dir(device_id) / "state.json"
    with store.locked("devices"):
        # 清理过期令牌（保持 tokens.json 有界）并轮换本设备旧令牌；因此过期令牌在任意注册后
        # 可能改报 DEVICE_TOKEN_UNKNOWN——两种 401 code 都表示需要重新注册。
        tokens = {h: rec for h, rec in _load_tokens().items()
                  if isinstance(rec, dict) and rec.get("expiresAt", 0) > now
                  and rec.get("deviceId") != device_id}
        token = secrets.token_urlsafe(24)
        tokens[_token_hash(token)] = {"deviceId": device_id, "expiresAt": now + ttl,
                                      "createdAt": now}
        store.atomic_write_json(_tokens_path(), tokens)
    try:
        os.chmod(_tokens_path(), 0o600)
    except OSError:
        pass
    if not state.exists():
        # 新设备 = 干净库（多用户隔离）；不复制 legacy 进度，避免「多设备互相看到对方进度」。
        store.atomic_write_json(state, {})
    return {"ok": True, "deviceId": device_id, "deviceToken": token,
            "expiresIn": ttl, "tokenType": "Bearer"}


def resolve_device_token(token: str) -> tuple[str | None, str | None]:
    """设备令牌 → (deviceId, error_code)；只查哈希表，不落日志。"""
    if not token:
        return None, "UNAUTHORIZED"
    with store.locked("devices"):
        rec = _load_tokens().get(_token_hash(token))
    if not isinstance(rec, dict):
        return None, "DEVICE_TOKEN_UNKNOWN"
    if rec.get("expiresAt", 0) <= time.time():
        return None, "DEVICE_TOKEN_EXPIRED"
    return str(rec.get("deviceId")), None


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
           "noProof": bool(body.get("noProof")),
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
    """跳过当前题：选择题走 `advance`；进行中的证明题（#307）先 `mark-proof --skipped` 收口。

    公开客户端拿到 `/next` 的 `kind:"proof"` 后可直接 `POST /skip {"qid": <exercise.id>}`，
    等价于本机 DSH 的「跳过」：写 `proof_skipped` + 一条 `kind:"proof"` history，再推进到下一题。
    """
    qid = body.get("qid")
    if not qid:
        return 2, {"ok": False, "error": "缺 qid"}
    state = store.read_json(store.state_path(), {}) or {}
    is_question = qid == state.get("issued_qid")
    is_proof = (not is_question) and qid == state.get("issued_proof")
    if not is_question and not is_proof:
        return 0, stale_payload(state, qid, "这道题已经翻篇了")
    issue_id = body.get("issueId")
    if is_question and issue_id and state.get("issued_token") and issue_id != state.get("issued_token"):
        return 0, stale_payload(state, qid, "这道题已经翻篇了")
    if is_proof:
        with store.locked("write"):
            resp = WORKER.call({"cmd": "mark-proof", "state": str(store.state_path()),
                                "proof": qid, "solved": False, "skipped": True,
                                "stage": None})
        proof_payload = resp.get("payload") or resp
        if not resp.get("ok") or not proof_payload.get("ok"):
            return (0 if resp.get("ok") else 1), proof_payload
    code, payload = do_next({"advance": True, "noLesson": True,
                             "full": bool(body.get("full"))})
    if payload.get("ok"):
        event = store.make_event("skip", {"qid": qid, "at": _now()})
        with store.locked("import"):
            store.append_events([event])
    return code, payload


def _parse_engine_args(args) -> tuple[str, dict]:
    """把 `engine.py <cmd> --flag value ...` 拆成 (cmd, opts)；`--state` 一律丢弃。"""
    raw_args = list(args or [])
    argv = [str(item) for item in raw_args]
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
            # #366：`--plan` 允许直接传 JSON 对象（dict/list 原样保留，不 str() 成败 JSON）。
            raw_value = raw_args[index + 1] if index + 1 < len(raw_args) else nxt
            opts[key] = raw_value if isinstance(raw_value, (dict, list)) else nxt
            index += 2
        else:
            opts[key] = True
            index += 1
    return cmd, opts


def _int_opt(opts: dict, key: str, default=None):
    value = opts.get(key)
    if isinstance(value, bool):
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _str_opt(opts: dict, key: str, default=None):
    value = opts.get(key)
    return value if isinstance(value, str) else default


def _strict_int_opt(opts: dict, key: str, cmd: str):
    """可选整数参数：省略 → (None, None)；给了但不是整数 → (None, 错误文案)。"""
    raw = opts.get(key)
    if raw is None:
        return None, None
    flag = "--" + key.replace("_", "-")
    if isinstance(raw, bool):
        return None, "%s 的 %s 需要整数" % (cmd, flag)
    try:
        return int(raw), None
    except (TypeError, ValueError):
        return None, "%s 的 %s 需要整数" % (cmd, flag)


def do_engine(body: dict) -> tuple[int, dict]:
    """给本地可信前端（DSH）的透明引擎桥。

    与 `/next` `/answer` 的区别：返回**完整题面**（含 answer/why）——这条路由只给本机
    token 持有者用；公开前端只走 `/next` 的公开版。所有写仍走同一个 worker/锁，
    所以「一个后端」不破。
    #307 起证明题动作（`proof-next`/`proof-save`/`mark-proof`/`skip-proof`/
    `proof-rewind`/`proof-hint`）也走这里：proof 响应本身不含 `solution`，公开客户端
    用同一 token 即可推进 proof。#364 起再加 `proof-rewind --keep-future` 与
    `proof-restore-future`（旧卡回退保留/恢复后续分支）。#366 起再加
    `proof-save --batch-start`（多步提交批次）与 `proof-pending-plan`（跨目标计划队列）。
    """
    cmd, opts = _parse_engine_args(body.get("args"))
    if cmd == "next":
        return do_next({"advance": bool(opts.get("advance")),
                        "noLesson": bool(opts.get("no_lesson")),
                        "noProof": bool(opts.get("no_proof")),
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
    # #307：证明题第 4 条轨道（语义与 engine.py 同名 CLI 一致；公开 HTTP 的 proof 推进面）
    elif cmd == "proof-next":
        if opts.get("id") is True:
            return 2, {"ok": False, "error": "proof-next 的 --id 需要题号"}
        if opts.get("from") is True:
            return 2, {"ok": False, "error": "proof-next 的 --from 需要选择题 qid"}
        req["proofId"] = _str_opt(opts, "id")
        req["from"] = _str_opt(opts, "from")
    elif cmd == "proof-from-choice":
        qid = opts.get("qid")
        if not isinstance(qid, str) or qid.strip() == "":
            return 2, {"ok": False, "error": "proof-from-choice 需要 --qid <选择题 qid>"}
        req["qid"] = qid.strip()
    elif cmd == "proof-save":
        req["proof"] = _str_opt(opts, "proof")
        if not isinstance(opts.get("body"), str):
            return 2, {"ok": False, "error": "proof-save 需要 --body <JSON 字符串数组>"}
        req["body"] = opts["body"]
        # #366：多步提交批次的 0 基起点（省略 = 不追踪批次 → 旧撤销语义）。
        batch_start, batch_error = _strict_int_opt(opts, "batch_start", cmd)
        if batch_error:
            return 2, {"ok": False, "error": batch_error}
        req["batchStart"] = batch_start
    elif cmd == "mark-proof":
        req["proof"] = _str_opt(opts, "proof")
        req["solved"] = bool(opts.get("solved"))
        req["skipped"] = bool(opts.get("skipped"))
        req["stage"] = _int_opt(opts, "stage")
    elif cmd == "skip-proof":
        req["proof"] = _str_opt(opts, "proof")
    elif cmd == "proof-rewind":
        req["proof"] = _str_opt(opts, "proof")
        stage = _int_opt(opts, "stage")
        if stage is None:
            return 2, {"ok": False, "error": "proof-rewind 需要 --stage N"}
        req["stage"] = stage
        # #364：布尔开关（同 --clear/--solved）；`--keep-future` 由 _parse_engine_args
        # 归一成 opts["keep_future"]（无值 = True）。
        req["keepFuture"] = bool(opts.get("keep_future"))
    # #364：恢复旧卡回退时保留的后续分支（与当前分支互换，可再切回）。
    elif cmd == "proof-restore-future":
        req["proof"] = _str_opt(opts, "proof")
    elif cmd == "proof-hint":
        req["proof"] = _str_opt(opts, "proof")
    # #357：证明收口撤销 + 一次性拒绝/待确认记录（语义与 engine.py 同名 CLI 一致）
    elif cmd == "proof-reopen":
        stage, error = _strict_int_opt(opts, "stage", cmd)
        if error:
            return 2, {"ok": False, "error": error}
        req["proof"] = _str_opt(opts, "proof")
        req["stage"] = stage
    elif cmd == "proof-record-reject":
        stage, error = _strict_int_opt(opts, "stage", cmd)
        if error:
            return 2, {"ok": False, "error": error}
        req["proof"] = _str_opt(opts, "proof")
        req["stage"] = stage
        req["instruction"] = _str_opt(opts, "instruction", "")
        req["step"] = _str_opt(opts, "step", "")
        diagnostics = opts.get("diagnostics")
        if diagnostics is True:
            return 2, {"ok": False, "error": "proof-record-reject 的 --diagnostics 需要 JSON"}
        req["diagnostics"] = diagnostics if isinstance(diagnostics, (str, list, dict)) else None
        req["clear"] = bool(opts.get("clear"))
    elif cmd == "proof-pending":
        stage, error = _strict_int_opt(opts, "stage", cmd)
        if error:
            return 2, {"ok": False, "error": error}
        req["proof"] = _str_opt(opts, "proof")
        req["stage"] = stage
        suggestion = opts.get("suggestion")
        if suggestion is True:
            return 2, {"ok": False, "error": "proof-pending 的 --suggestion 需要 JSON: {step,...}"}
        req["suggestion"] = suggestion if isinstance(suggestion, (str, dict)) else None
        req["clear"] = bool(opts.get("clear"))
    # #366：待执行的跨目标计划（有界；proof-save 保留，收口/换题/回退失效）。
    elif cmd == "proof-pending-plan":
        req["proof"] = _str_opt(opts, "proof")
        plan = opts.get("plan")
        if plan is True:
            return 2, {"ok": False,
                       "error": "proof-pending-plan 的 --plan 需要 JSON: {instruction,...}"}
        req["plan"] = plan if isinstance(plan, (str, dict)) else None
        req["clear"] = bool(opts.get("clear"))
    else:
        return 2, {"ok": False, "error": "unsupported engine cmd: %r" % (cmd,)}
    with store.locked("write"):
        resp = WORKER.call(req)
    payload = resp.get("payload") or resp
    return (0 if resp.get("ok") else 1), payload


def do_whoami() -> tuple[int, dict]:
    return 0, {"ok": True, "learner": "me", "home": str(store.home()),
               "device": store.current_device(), "store": str(store.store_dir()),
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

    def _auth(self) -> dict:
        """多设备鉴权：admin token → 默认库；设备令牌 → 该设备分库。

        返回 {"kind": "admin"|"device"|None, "device": deviceId|None, "code": 原因}。
        token 来源优先级：Authorization: Bearer → X-Soko-Token → ?token=。
        """
        expected = ensure_token()
        header = self.headers.get("Authorization") or ""
        bearer = header[7:].strip() if header.lower().startswith("bearer ") else ""
        supplied = bearer or (self.headers.get("X-Soko-Token") or "").strip()
        if not supplied:
            supplied = (urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
                        .get("token") or [""])[0]
        if not supplied:
            return {"kind": None, "device": None, "code": "UNAUTHORIZED"}
        # 比较 bytes：compare_digest 对非 ASCII 的 str 会抛 TypeError（恶意 token 不该变成未捕获 500）。
        if secrets.compare_digest(supplied.encode("utf-8"), expected.encode("utf-8")):
            return {"kind": "admin", "device": None}
        device, code = resolve_device_token(supplied)
        if device:
            return {"kind": "device", "device": device}
        return {"kind": None, "device": None, "code": code or "DEVICE_TOKEN_UNKNOWN"}

    def _body(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        if length > MAX_BODY:
            raise ValueError("请求体过大")
        raw = self.rfile.read(length)
        body = json.loads(raw.decode("utf-8") or "{}")
        if not isinstance(body, dict):
            raise ValueError("请求体必须是 JSON 对象")
        return body

    def _route(self, method: str) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        query = urllib.parse.parse_qs(parsed.query)
        # 多设备：每个请求从默认上下文开始（HTTP/1.1 keep-alive 复用线程，不能残留上一请求的设备）
        store.use_device(None)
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
        # 设备注册免鉴权；其余端点先鉴权，再按身份选库（admin → 默认库；设备令牌 → 该设备库）。
        if method == "POST" and path == "/v1/device/register":
            try:
                payload = register_device(self._body())
            except ValueError as exc:
                self._send(400, {"ok": False, "error": str(exc),
                                 "server": "soko-learn/" + VERSION})
                return
            payload.setdefault("server", "soko-learn/" + VERSION)
            self._send(200, payload)
            return
        auth = self._auth()
        if auth["kind"] is None:
            _drain_body(self)
            payload = {"ok": False, "error": "unauthorized",
                       "hint": "token 在 %s" % token_path(),
                       "server": "soko-learn/" + VERSION}
            if auth.get("code") in ("DEVICE_TOKEN_EXPIRED", "DEVICE_TOKEN_UNKNOWN"):
                payload["code"] = auth["code"]
                payload["hint"] = ("设备令牌%s：重新 POST /v1/device/register 换新令牌"
                                   % ("已过期" if auth["code"] == "DEVICE_TOKEN_EXPIRED" else "无效"))
            self._send(401, payload)
            return
        if auth.get("device"):
            store.use_device(auth["device"])
        if path in STATE_GUARD_PATHS:
            bad = state_health()
            if bad is not None:
                _drain_body(self)
                bad.setdefault("server", "soko-learn/" + VERSION)
                self._send(500, bad)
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
            elif method == "POST" and path == "/v1/sync":
                code, payload = do_sync(self._body())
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
