#!/usr/bin/env python3
"""P1 常驻服务的测试：worker、鉴权、lite 投影、幂等判分、CLI 走服务、
离线批次补交 /v1/sync、state.json 损坏守卫。

    python3 -m unittest learn/test_server.py -v
"""

from __future__ import annotations

import http.client
import json
import os
import stat
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
sys.path.insert(0, str(HERE))


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="soko-server-")
        os.environ["SOKO_LEARN_HOME"] = cls.tmp
        import server
        import store

        cls.server, cls.store = server, store
        cls.state_path = store.state_path()
        cls.state_path.parent.mkdir(parents=True, exist_ok=True)
        cls.state_path.write_text("{}\n", encoding="utf-8")
        cls.httpd = server.make_server(port=0)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        cls.token = server.ensure_token()
        cls.base = "http://127.0.0.1:%d" % cls.port

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        os.environ.pop("SOKO_LEARN_HOME", None)

    # —— 工具 ——
    def call(self, method: str, path: str, body=None, token=True, raw=False):
        data = None if body is None else json.dumps(body).encode("utf-8")
        req = urllib.request.Request(self.base + path, data=data, method=method)
        if token:
            req.add_header("Authorization", "Bearer " + self.token)
        req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                payload = resp.read()
                return resp.status, (payload if raw else json.loads(payload))
        except urllib.error.HTTPError as exc:
            payload = exc.read()
            return exc.code, (payload if raw else json.loads(payload))

    def issue(self, full: bool = False) -> dict:
        code, payload = self.call("POST", "/next", {"advance": False, "full": full})
        self.assertEqual(code, 200, payload)
        return payload

    # —— 测试 ——
    def test_token_file_is_private(self):
        mode = stat.S_IMODE(os.stat(self.server.token_path()).st_mode)
        self.assertEqual(mode, 0o600)

    def test_health_needs_no_token(self):
        code, payload = self.call("GET", "/health", token=False)
        self.assertEqual(code, 200)
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["port"], self.port)

    def test_data_endpoints_need_token(self):
        for path in ("/profile", "/status"):
            code, payload = self.call("GET", path, token=False)
            self.assertEqual(code, 401, path)
            self.assertEqual(payload["error"], "unauthorized")

    def test_profile_lite_is_small(self):
        code, body = self.call("GET", "/profile?lite=1", raw=True)
        self.assertEqual(code, 200)
        self.assertLess(len(body), 6000, "lite 投影不该再把上百个 tag 全带上")
        payload = json.loads(body)
        self.assertEqual(payload["view"], "lite")
        self.assertIn("asked", payload["progress"])
        self.assertNotIn("due_tags", payload["progress"])

    def test_worker_is_warm(self):
        code, payload = self.call("GET", "/status")
        self.assertEqual(code, 200)
        self.assertTrue(payload["worker"]["alive"])
        self.assertGreater(payload["worker"]["questions"], 1000)

    def test_next_is_idempotent(self):
        first = self.issue()
        second = self.issue()
        self.assertEqual(first["kind"], second["kind"])
        qid = (first.get("question") or {}).get("id")
        if qid:
            self.assertEqual(qid, (second.get("question") or {}).get("id"))
        self.assertEqual(second["view"], "lite")

    def test_answer_then_retry_is_not_counted_twice(self):
        payload = self.issue(full=True)
        question = payload.get("question")
        if not question:  # 教学卡阶段：跳过，靠下一个测试覆盖
            self.skipTest("当前是教学卡，不出题")
        before = payload["progress"]["asked"]
        wrong = (int(question["answer"]) + 1) % 4
        code, first = self.call("POST", "/answer", {"qid": question["id"], "choice": wrong})
        self.assertEqual(code, 200, first)
        self.assertFalse(first["correct"])
        self.assertEqual(first["progress"]["asked"], before + 1)

        code, again = self.call("POST", "/answer", {"qid": question["id"], "choice": wrong})
        self.assertEqual(code, 200)
        self.assertTrue(again.get("duplicate"), again)
        self.assertNotIn("progress", again)

        code, profile = self.call("GET", "/profile?lite=1")
        self.assertEqual(profile["progress"]["asked"], before + 1, "重试不能重复计分")

    def test_correct_answer_is_graded_true(self):
        payload = self.issue(full=True)
        question = payload.get("question")
        if not question:
            self.skipTest("当前是教学卡，不出题")
        code, result = self.call("POST", "/answer",
                                 {"qid": question["id"], "choice": int(question["answer"])})
        self.assertEqual(code, 200, result)
        self.assertTrue(result["correct"])
        self.assertIn("eventId", result)

    def test_cli_can_route_through_server(self):
        env = dict(os.environ, SOKO_LEARN_HOME=self.tmp)
        proc = subprocess.run(
            [sys.executable, str(HERE / "cli.py"), "status",
             "--via", "server", "--server", self.base],
            capture_output=True, text=True, cwd=str(REPO), env=env,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        payload = json.loads(proc.stdout)
        self.assertTrue(payload["ok"])
        self.assertTrue(payload["worker"]["alive"])

    # —— POST /v1/sync（离线作答批次补交）——
    def _unanswered_picks(self, n: int) -> list[dict]:
        """用 /next 推进拿 n 道 history 里没答过的真题；choice 用 1 基真答案。"""
        history = self.call("GET", "/history?limit=200")[1]
        answered = {entry.get("qid") for entry in history.get("items") or []}
        picks, seen = [], set()
        for _ in range(80):
            if len(picks) >= n:
                break
            code, payload = self.call("POST", "/next",
                                      {"advance": True, "noLesson": True, "full": True})
            self.assertEqual(code, 200, payload)
            question = payload.get("question") or {}
            qid = question.get("id")
            if (not qid or question.get("kind", "choice") != "choice"
                    or "answer" not in question or qid in seen or qid in answered):
                continue
            seen.add(qid)
            picks.append({"qid": qid, "issueId": payload.get("issueId") or "",
                          "choice": int(question["answer"])})
        self.assertEqual(len(picks), n, "拿不到 %d 道未答过的选择题" % n)
        return picks

    def test_sync_batch_is_idempotent_and_counts_progress(self):
        picks = self._unanswered_picks(2)
        batch_id = "unittest-" + os.urandom(4).hex()
        body = {"batchId": batch_id, "answers": picks}
        before = self.call("GET", "/profile?lite=1")[1]["progress"]["asked"]
        code, first = self.call("POST", "/v1/sync", body)
        self.assertEqual(code, 200, first)
        self.assertTrue(first.get("ok"), first)
        self.assertEqual(first.get("accepted"), len(picks), first)
        self.assertEqual(first.get("duplicates"), 0, first)
        asked_after = self.call("GET", "/profile?lite=1")[1]["progress"]["asked"]
        self.assertEqual(asked_after, before + len(picks), "补交必须真的记进度")
        code, again = self.call("POST", "/v1/sync", body)
        self.assertEqual(code, 200, again)
        self.assertEqual(again.get("accepted"), 0, again)
        self.assertEqual(again.get("duplicates"), len(picks), again)
        asked_again = self.call("GET", "/profile?lite=1")[1]["progress"]["asked"]
        self.assertEqual(asked_again, asked_after, "同 batchId 重放不能重复计分")
        state_file = Path(self.call("GET", "/whoami")[1]["state"])
        batches = json.loads((state_file.parent / "sync-batches.json")
                             .read_text(encoding="utf-8"))
        self.assertEqual(batches.get(batch_id, {}).get("total"), len(picks), batches)
        self.assertEqual(batches[batch_id].get("accepted"), len(picks), batches)

    def test_sync_rejects_bad_batches(self):
        pick = self._unanswered_picks(1)[0]
        bad = [
            ("0 基 choice", {"batchId": "bad-zero", "answers": [{**pick, "choice": 0}]}),
            ("bool choice", {"batchId": "bad-bool", "answers": [{**pick, "choice": True}]}),
            ("缺 batchId", {"answers": [pick]}),
            ("空 answers", {"batchId": "bad-empty", "answers": []}),
            ("缺 answers", {"batchId": "bad-none"}),
        ]
        before = self.call("GET", "/profile?lite=1")[1]["progress"]["asked"]
        for label, body in bad:
            code, resp = self.call("POST", "/v1/sync", body)
            self.assertEqual(code, 400, "%s 应 400：%r" % (label, resp))
            self.assertFalse(resp.get("ok"), resp)
            self.assertIn("error", resp)
        after = self.call("GET", "/profile?lite=1")[1]["progress"]["asked"]
        self.assertEqual(after, before, "被拒的批次不能动进度")

    def test_sync_rejects_non_object_body(self):
        code, resp = self.call("POST", "/v1/sync", [])
        self.assertEqual(code, 400, resp)
        self.assertFalse(resp.get("ok"), resp)
        self.assertIn("error", resp)

    # —— state.json 损坏守卫（#5 故障矩阵格 6）——
    def _restore_state(self):
        self.state_path.write_text("{}\n", encoding="utf-8")

    def assert_corrupt(self, code: int, payload: dict, label: str = "") -> None:
        self.assertEqual(code, 500, "%s 应 500：%r" % (label, payload))
        self.assertIs(payload.get("ok"), False, payload)
        self.assertEqual(payload.get("code"), "STATE_CORRUPT", payload)
        self.assertRegex(payload.get("error") or "", r"state\.json\s*损坏")

    def test_state_guard_blocks_state_endpoints(self):
        self.addCleanup(self._restore_state)
        bad = b"{broken json\n"
        cases = [
            ("GET", "/profile", None),
            ("GET", "/state", None),
            ("POST", "/next", {"advance": False}),
            ("POST", "/answer", {"qid": "q-any", "choice": 1}),
            ("POST", "/v1/sync", {"batchId": "bad-state",
                                  "answers": [{"qid": "q-any", "issueId": "x", "choice": 1}]}),
            ("POST", "/hint", {"qid": "q-any"}),
            ("POST", "/explain", {"qid": "q-any"}),
            ("POST", "/skip", {"qid": "q-any"}),
            ("POST", "/review", {"qid": "q-any"}),
            ("POST", "/engine", {"args": ["state"]}),
            ("POST", "/engine", {"args": ["proof-next"]}),
            ("GET", "/history", None), ("GET", "/map", None),
        ]
        for method, path, body in cases:
            self.state_path.write_bytes(bad)
            code, payload = self.call(method, path, body)
            self.assert_corrupt(code, payload, "%s %s" % (method, path))
            self.assertEqual(self.state_path.read_bytes(), bad,
                             "%s %s 不能覆盖/重置坏 state.json" % (method, path))

    def test_state_guard_keeps_health_whoami_status(self):
        self.addCleanup(self._restore_state)
        self.state_path.write_bytes(b"{broken json\n")
        for path, token in (("/health", False), ("/whoami", True), ("/status", True)):
            code, payload = self.call("GET", path, token=token)
            self.assertEqual(code, 200, "%s 不该受 state 损坏影响：%r" % (path, payload))
            self.assertTrue(payload.get("ok"), payload)
        self.assertEqual(self.state_path.read_bytes(), b"{broken json\n", "只读探针不能碰坏文件")

    def test_state_guard_treats_non_object_json_as_corrupt(self):
        self.addCleanup(self._restore_state)
        for raw in (b"[]\n", b'"x"\n', b"null\n", b"123\n", b"true\n", b"\xff\xfe\n"):
            self.state_path.write_bytes(raw)
            code, payload = self.call("GET", "/profile")
            self.assert_corrupt(code, payload, "非对象/坏编码 state %r" % raw)
            self.assertNotIn("Traceback", payload.get("error", ""))
            self.assertEqual(self.state_path.read_bytes(), raw, "坏文件不能被覆盖")

    def test_missing_state_is_400_not_corrupt(self):
        backup = self.state_path.with_suffix(".json.bak")
        self.state_path.rename(backup)
        self.addCleanup(lambda: backup.rename(self.state_path) if backup.exists() else None)
        for method, path, body in (
                ("GET", "/profile", None), ("POST", "/next", {"advance": False}),
                ("POST", "/answer", {"qid": "q-any", "choice": 1}),
                ("POST", "/v1/sync", {"batchId": "x", "answers": [
                    {"qid": "q-any", "issueId": "x", "choice": 1}]})):
            code, resp = self.call(method, path, body)
            self.assertEqual(code, 400, (path, resp))
            self.assertIn("新库还没有 state.json", resp.get("error", ""), (path, resp))
            self.assertNotEqual(resp.get("code"), "STATE_CORRUPT", resp)
        for path, token in (("/health", False), ("/whoami", True), ("/status", True), ("/history", True)):
            self.assertEqual(self.call("GET", path, token=token)[0], 200, path)

    def test_state_guard_recovers_after_valid_state_restored(self):
        self.addCleanup(self._restore_state)
        self.state_path.write_bytes(b"{broken json\n")
        code, payload = self.call("GET", "/state")
        self.assert_corrupt(code, payload, "损坏时 GET /state")
        self._restore_state()
        for method, path, body in (("GET", "/profile", None), ("GET", "/state", None),
                                   ("POST", "/next", {"advance": False})):
            code, payload = self.call(method, path, body)
            self.assertEqual(code, 200, "%s 写回合法 state 后应恢复（不重启）：%r" % (path, payload))
            self.assertTrue(payload.get("ok"), payload)

    def test_keepalive_drains_body_on_early_error(self):
        """401 / STATE_CORRUPT 提前返回前要读掉请求体，否则下一请求会被残留 body 打坏。"""
        self.addCleanup(self._restore_state)
        body = json.dumps({"qid": "q-any", "choice": 1}).encode("utf-8")
        auth = {"Authorization": "Bearer " + self.token, "Content-Type": "application/json"}
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        self.addCleanup(conn.close)

        def read():
            resp = conn.getresponse()
            return resp.status, resp.read()

        conn.request("POST", "/answer", body=body, headers={"Content-Type": "application/json"})
        status, _ = read()
        self.assertEqual(status, 401)
        conn.request("GET", "/profile", headers={"Authorization": "Bearer " + self.token})
        status, raw = read()
        self.assertEqual(status, 200, "401 后同连接下一请求被打坏：HTTP %d %r" % (status, raw[:160]))
        self.assertTrue(json.loads(raw).get("ok"), raw[:160])

        self.state_path.write_bytes(b"{broken json\n")
        conn.request("POST", "/answer", body=body, headers=auth)
        status, raw = read()
        self.assert_corrupt(status, json.loads(raw), "损坏时 POST /answer")
        self._restore_state()
        conn.request("GET", "/profile", headers={"Authorization": "Bearer " + self.token})
        status, raw = read()
        self.assertEqual(status, 200,
                         "STATE_CORRUPT 后同连接下一请求被打坏：HTTP %d %r" % (status, raw[:160]))
        self.assertTrue(json.loads(raw).get("ok"), raw[:160])


class SlimTest(unittest.TestCase):
    def test_slim_strips_bulk_keeps_weakest(self):
        import server
        payload = {"ok": True,
                   "mastery": {("t%d" % i): {"theta": 0.0, "mastery": i / 100.0}
                               for i in range(100)},
                   "progress": {"asked": 3, "correct": 2,
                                "wrong": [{"qid": "a"}, {"qid": "b"}, {"qid": "c"}, {"qid": "d"}],
                                "due_tags": ["x"] * 50}}
        out = server.slim(payload)
        self.assertNotIn("mastery", out)
        self.assertEqual(out["masteryCount"], 100)
        self.assertEqual([w["tag"] for w in out["masteryWeakest"]], ["t0", "t1", "t2", "t3", "t4"])
        self.assertNotIn("due_tags", out["progress"])
        self.assertEqual(len(out["progress"]["wrong"]), 3)


class WorkerTest(unittest.TestCase):
    def test_worker_ping(self):
        tmp = tempfile.mkdtemp(prefix="soko-worker-")
        os.environ["SOKO_LEARN_HOME"] = tmp
        import server
        worker = server.Worker()
        try:
            ping = worker.call({"cmd": "ping"})
            self.assertTrue(ping["ok"], ping)
            self.assertGreater(ping["payload"]["questions"], 1000)
        finally:
            worker.kill()
            os.environ.pop("SOKO_LEARN_HOME", None)


class IssueTokenTest(unittest.TestCase):
    """公开前端护栏：公开题面、issueId、旧卡 stale、hint 不泄底。"""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="soko-issue-")
        os.environ["SOKO_LEARN_HOME"] = cls.tmp
        import server
        import store

        cls.server, cls.store = server, store
        store.state_path().parent.mkdir(parents=True, exist_ok=True)
        store.state_path().write_text("{}\n", encoding="utf-8")
        cls.httpd = server.make_server(port=0)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        cls.token = server.ensure_token()
        cls.base = "http://127.0.0.1:%d" % cls.port

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        os.environ.pop("SOKO_LEARN_HOME", None)

    def call(self, method: str, path: str, body=None):
        data = None if body is None else json.dumps(body).encode("utf-8")
        req = urllib.request.Request(self.base + path, data=data, method=method)
        req.add_header("Authorization", "Bearer " + self.token)
        req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                return resp.status, json.loads(resp.read())
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read())

    def issue(self, full=False):
        code, payload = self.call("POST", "/next", {"advance": False, "full": full})
        self.assertEqual(code, 200, payload)
        return payload

    def test_public_question_hides_answer(self):
        public = self.issue(full=False)
        full = self.issue(full=True)
        if not public.get("question"):
            self.skipTest("当前是教学卡，不出题")
        self.assertNotIn("answer", public["question"])
        self.assertNotIn("why", public["question"])
        self.assertNotIn("source", public["question"])
        self.assertIn("answer", full["question"])
        self.assertTrue(public.get("issueId"))

    def test_issue_id_roundtrip(self):
        payload = self.issue(full=True)
        question = payload.get("question")
        if not question:
            self.skipTest("当前是教学卡，不出题")
        qid, issue_id = question["id"], payload["issueId"]
        before = payload["progress"]["asked"]
        stale = self.call("POST", "/answer",
                          {"qid": qid, "issueId": "deadbeef", "choice": 1})
        self.assertEqual(stale[0], 200)
        self.assertTrue(stale[1].get("stale"), stale[1])
        # 旧卡不写 history
        history = self.call("GET", "/history?limit=1")[1]
        self.assertNotEqual((history.get("items") or [{}])[0].get("qid"), qid)
        ok = self.call("POST", "/answer",
                       {"qid": qid, "issueId": issue_id, "choice": int(question["answer"])})
        self.assertEqual(ok[0], 200, ok[1])
        self.assertTrue(ok[1]["correct"])
        again = self.call("POST", "/answer",
                          {"qid": qid, "issueId": issue_id, "choice": 1})
        self.assertTrue(again[1].get("duplicate"), again[1])
        self.assertEqual(before + 1, ok[1]["progress"]["asked"])

    def test_hint_does_not_leak_answer(self):
        payload = self.issue(full=True)
        question = payload.get("question")
        if not question:
            self.skipTest("当前是教学卡，不出题")
        code, hint = self.call("POST", "/hint", {"qid": question["id"], "issueId": payload["issueId"]})
        self.assertEqual(code, 200, hint)
        self.assertTrue(hint["hint"])
        self.assertNotIn("correct", hint)

    def test_explain_returns_card(self):
        payload = self.issue(full=True)
        question = payload.get("question")
        if not question:
            self.skipTest("当前是教学卡，不出题")
        code, card = self.call("POST", "/explain", {"qid": question["id"]})
        self.assertEqual(code, 200, card)
        self.assertTrue(card.get("ok"))
        self.assertIn("card", card)

    def test_history_and_map(self):
        history = self.call("GET", "/history?limit=5")[1]
        self.assertTrue(history.get("ok"))
        self.assertIsInstance(history.get("items"), list)
        map_payload = self.call("GET", "/map")[1]
        self.assertTrue(map_payload.get("ok"))
        self.assertIn("map", map_payload)

    def test_engine_bridge_returns_full_question(self):
        code, payload = self.call("POST", "/engine", {"args": ["next", "--state", "/tmp/x.json"]})
        self.assertEqual(code, 200, payload)
        if payload.get("question"):
            self.assertIn("answer", payload["question"])
        code, state = self.call("POST", "/engine", {"args": ["state", "--state", "/tmp/x.json"]})
        self.assertEqual(code, 200, state)
        self.assertTrue(state.get("ok"))

    def test_skip_stales_old_card(self):
        payload = self.issue(full=True)
        question = payload.get("question")
        if not question:
            self.skipTest("当前是教学卡，不出题")
        qid, issue_id = question["id"], payload["issueId"]
        code, nxt = self.call("POST", "/skip", {"qid": qid, "issueId": issue_id})
        self.assertEqual(code, 200, nxt)
        self.assertFalse(nxt.get("stale"), nxt)
        old = self.call("POST", "/answer",
                        {"qid": qid, "issueId": issue_id, "choice": 1})
        self.assertTrue(old[1].get("stale"), old[1])


class ProofTrackTest(unittest.TestCase):
    """#307：公开 HTTP 的 proof 推进面（/engine proof 动作 + /next noProof + /skip 兼容）。

    干净 state + 顺序（闯关）模式：前 8 道是 choice，第 9 次 `/next` 穿插 `kind:"proof"`
    （与 issue #307 的复现同一条路径；engine 的 adaptive 模式走探针，不在本判据里）。
    """

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="soko-proof-")
        os.environ["SOKO_LEARN_HOME"] = cls.tmp
        import server
        import store

        cls.server, cls.store = server, store
        store.state_path().parent.mkdir(parents=True, exist_ok=True)
        cls.httpd = server.make_server(port=0)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        cls.token = server.ensure_token()
        cls.base = "http://127.0.0.1:%d" % cls.port

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        os.environ.pop("SOKO_LEARN_HOME", None)

    def setUp(self):
        self.store.state_path().write_text(
            json.dumps({"order_mode": "sequential"}) + "\n", encoding="utf-8")

    def call(self, method: str, path: str, body=None):
        data = None if body is None else json.dumps(body).encode("utf-8")
        req = urllib.request.Request(self.base + path, data=data, method=method)
        req.add_header("Authorization", "Bearer " + self.token)
        req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return resp.status, json.loads(resp.read())
        except urllib.error.HTTPError as exc:
            raw = exc.read()
            exc.close()
            return exc.code, json.loads(raw)

    def engine(self, *args):
        return self.call("POST", "/engine", {"args": list(args)})

    def assert_fields(self, payload: dict, expected: dict):
        """HTTP 响应会附带 server 字段：只逐键断言引擎 payload 的字段。"""
        for key, value in expected.items():
            self.assertEqual(payload.get(key), value, (key, payload))

    def next_payload(self, **extra):
        body = {"advance": True, "noLesson": True, "full": True, **extra}
        code, payload = self.call("POST", "/next", body)
        self.assertEqual(code, 200, payload)
        return payload

    def answer_choice(self, payload):
        self.assertEqual(payload.get("kind"), "question", payload)
        question = payload["question"]
        self.assertEqual(question.get("kind") or "choice", "choice", question.get("id"))
        self.assertIn("answer", question, "full=true 应带答案：%s" % question.get("id"))
        code, result = self.call("POST", "/answer",
                                 {"qid": question["id"],
                                  "issueId": payload.get("issueId", ""),
                                  "choice": int(question["answer"])})
        self.assertEqual(code, 200, result)
        self.assertTrue(result.get("correct"), result)
        return question["id"]

    def answer_any(self, payload):
        """答掉 /next 给的任意 kind=question（choice 用正确选项；开放题交文本）。"""
        self.assertEqual(payload.get("kind"), "question", payload)
        question = payload["question"]
        qid = question["id"]
        if (question.get("kind") or "choice") == "choice":
            body = {"qid": qid, "issueId": payload.get("issueId", ""),
                    "choice": int(question["answer"])}
        else:
            body = {"qid": qid, "issueId": payload.get("issueId", ""),
                    "text": "sorry"}
        code, result = self.call("POST", "/answer", body)
        self.assertEqual(code, 200, result)
        return qid

    def reach_proof(self):
        """8 道 choice 后第 9 次 /next 必须返回 proof；返回 (payload, seen_qids)。"""
        seen = []
        for _ in range(14):
            payload = self.next_payload()
            if payload.get("kind") == "proof":
                self.assertGreaterEqual(len(seen), 8,
                                        "proof 应在 ≥8 道 choice 之后穿插：%r" % (seen,))
                exercise = payload.get("exercise") or {}
                self.assertTrue(exercise.get("id"), payload)
                self.assertNotIn("solution", exercise, "public proof 不能下发 solution")
                self.assertEqual(payload.get("stage"), 0)
                self.assertEqual(payload.get("body"), [])
                return payload, seen
            seen.append(self.answer_choice(payload))
        self.fail("14 次 /next 内没有遇到 kind=proof：%r" % (seen,))

    def seed_proof_steps(self, steps):
        """#364：经 /engine 取一道真实题库证明题并落 steps 步；返回 proof id。"""
        proof, _ = self.reach_proof()
        pid = proof["exercise"]["id"]
        code, saved = self.engine("proof-save", "--proof", pid,
                                  "--body", json.dumps(list(steps)))
        self.assertEqual(code, 200, saved)
        self.assertEqual(saved.get("body"), list(steps))
        self.assertEqual(saved.get("stage"), len(steps))
        return pid

    # —— 1. 六类 proof 动作都能经 /engine 推进/收口 ——
    def test_engine_proof_actions_and_next_resume(self):
        proof, seen = self.reach_proof()
        pid = proof["exercise"]["id"]
        self.assertEqual(proof.get("decision", {}).get("reason"), "interleave-proof")

        # 现象复现：不推进/换动作时，advance=true 的 /next 仍 resume 同一道 proof
        again = self.next_payload()
        self.assertEqual(again.get("kind"), "proof")
        self.assertEqual(again["exercise"]["id"], pid)
        self.assertEqual(again.get("decision", {}).get("reason"), "resume-proof")

        # proof-hint：课程 hints（只读、不含 solution）
        code, hint = self.engine("proof-hint", "--proof", pid)
        self.assertEqual(code, 200, hint)
        self.assertTrue(hint.get("ok"), hint)
        self.assertEqual(hint.get("proof"), pid)
        self.assertIsInstance(hint.get("hints"), list)
        self.assertNotIn("solution", hint)
        state = self.engine("state")[1]
        self.assertEqual(state.get("issuedProof"), pid)
        self.assertEqual(state.get("proofBody"), [])

        # proof-save：落已判步骤；/next 恢复带 body/stage
        code, saved = self.engine("proof-save", "--proof", pid,
                                  "--body", json.dumps(["intro x", "exact hx"]))
        self.assertEqual(code, 200, saved)
        self.assertEqual(saved.get("stage"), 2, saved)
        self.assertEqual(saved.get("body"), ["intro x", "exact hx"])
        resumed = self.next_payload()
        self.assertEqual(resumed.get("kind"), "proof")
        self.assertEqual(resumed["exercise"]["id"], pid)
        self.assertEqual(resumed.get("stage"), 2)
        self.assertEqual(resumed.get("body"), ["intro x", "exact hx"])

        # proof-rewind：回退到第 N 步（截断）
        code, rewound = self.engine("proof-rewind", "--proof", pid, "--stage", "1")
        self.assertEqual(code, 200, rewound)
        self.assertEqual(rewound.get("stage"), 1)
        self.assertEqual(rewound.get("body"), ["intro x"])

        # proof-next --id：取题/恢复指定题
        code, picked = self.engine("proof-next", "--id", pid)
        self.assertEqual(code, 200, picked)
        self.assertEqual(picked.get("kind"), "proof")
        self.assertEqual(picked["exercise"]["id"], pid)
        self.assertEqual(picked.get("stage"), 1)

        # mark-proof --skipped：收口 + history 记 kind=proof；下一次 /next 回到下一道 choice
        code, closed = self.engine("mark-proof", "--proof", pid, "--skipped")
        self.assertEqual(code, 200, closed)
        self.assertFalse(closed.get("solved"))
        self.assertTrue(closed.get("skipped"))
        state = self.engine("state")[1]
        self.assertIsNone(state.get("issuedProof"))
        self.assertIn(pid, state.get("proofSkipped") or [])
        last = (json.loads(self.store.state_path().read_text(encoding="utf-8"))
                .get("history") or [])[-1]
        self.assertEqual(last.get("kind"), "proof")
        self.assertEqual(last.get("qid"), pid)
        self.assertFalse(last.get("solved"))
        after = self.next_payload()
        self.assertEqual(after.get("kind"), "question", after)
        qid = (after.get("question") or {}).get("id")
        self.assertTrue(qid)
        self.assertNotEqual(qid, pid)
        self.assertNotIn(qid, seen)

    def test_proof_save_then_mark_solved_and_skip_proof_alias(self):
        proof, _ = self.reach_proof()
        pid = proof["exercise"]["id"]
        code, saved = self.engine("proof-save", "--proof", pid, "--body", json.dumps(["intro x"]))
        self.assertEqual(code, 200, saved)
        code, solved = self.engine("mark-proof", "--proof", pid, "--solved", "--stage", "1")
        self.assertEqual(code, 200, solved)
        self.assertTrue(solved.get("solved"))
        self.assertFalse(solved.get("skipped"))
        state = self.engine("state")[1]
        self.assertIn(pid, state.get("proofDone") or [])
        self.assertIsNone(state.get("issuedProof"))
        last = (json.loads(self.store.state_path().read_text(encoding="utf-8"))
                .get("history") or [])[-1]
        self.assertEqual(last.get("kind"), "proof")
        self.assertTrue(last.get("solved"))
        self.assertEqual(last.get("stage"), 1)

        # skip-proof 别名 + proof-next 无 --id：取下一条候选并跳过
        code, another = self.engine("proof-next")
        self.assertEqual(code, 200, another)
        self.assertEqual(another.get("kind"), "proof")
        pid2 = another["exercise"]["id"]
        self.assertNotEqual(pid2, pid)
        code, skipped = self.engine("skip-proof", "--proof", pid2)
        self.assertEqual(code, 200, skipped)
        self.assertTrue(skipped.get("skipped"))
        self.assertIn(pid2, self.engine("state")[1].get("proofSkipped") or [])

    # —— 1b. 默认（adaptive）干净 state：显式 proof-next → /next resume → /skip 推进 ——
    def test_proof_next_works_in_default_adaptive_state(self):
        self.store.state_path().write_text("{}\n", encoding="utf-8")
        code, issued = self.engine("proof-next")
        self.assertEqual(code, 200, issued)
        self.assertEqual(issued.get("kind"), "proof")
        pid = issued["exercise"]["id"]
        resumed = self.next_payload()
        self.assertEqual(resumed.get("kind"), "proof")
        self.assertEqual(resumed["exercise"]["id"], pid)
        code, nxt = self.call("POST", "/skip", {"qid": pid})
        self.assertEqual(code, 200, nxt)
        self.assertFalse(nxt.get("stale"), nxt)
        self.assertNotEqual(nxt.get("kind"), "proof")
        self.assertNotEqual((nxt.get("exercise") or {}).get("id"), pid)
        self.assertIsNone(self.engine("state")[1].get("issuedProof"))

    # —— 1c. #361：现场脚本化转证明（proof-from-choice / proof-next --from）——
    # 选择题 qid → source/题干+选项现场派生定理；不做题库对应/回退；issued_qid 不动。
    def test_proof_from_choice_and_from_keep_issued_qid(self):
        # standalone CLI/桥：只读派生任务 JSON（public exercise 不带 solution/hints）。
        code, task = self.engine("proof-from-choice", "--qid", "I.11.symdiff-4")
        self.assertEqual(code, 200, task)
        self.assertEqual(task.get("kind"), "proof", task)
        self.assertEqual(task.get("qid"), "I.11.symdiff-4")
        exercise = task.get("exercise") or {}
        self.assertEqual(exercise.get("id"), "from-choice/I.11.symdiff-4/symmDiff_univ")
        self.assertEqual(exercise.get("theorem"), "symmDiff_univ")
        self.assertEqual(exercise.get("reading"), "A △ univ = Aᶜ")
        self.assertIn("A △ univ", exercise.get("choice", {}).get("prompt", ""))
        self.assertIn("Aᶜ", exercise.get("choice", {}).get("answerText", ""))
        self.assertIn("symmDiff α A (@Set.univ α)", exercise.get("statement", ""))
        self.assertNotIn("solution", exercise)
        self.assertNotIn("hints", exercise)
        self.assertEqual(task.get("match", {}).get("how"), "exact")

        history = [{"qid": q, "choice": 1, "correct": True,
                    "at": "2020-01-01T00:00:00Z"} for q in
                   ("I.11.symdiff-1", "I.11.symdiff-2", "I.11.symdiff-3")]
        self.store.state_path().write_text(json.dumps({
            "order_mode": "sequential",
            "issued_qid": "I.11.symdiff-sdiff-1",
            "history": history,
        }) + "\n", encoding="utf-8")
        code, issued = self.engine("proof-next", "--from", "I.11.symdiff-4")
        self.assertEqual(code, 200, issued)
        self.assertEqual(issued.get("kind"), "proof", issued)
        derived_id = "from-choice/I.11.symdiff-4/symmDiff_univ"
        self.assertEqual(issued["exercise"]["id"], derived_id)
        self.assertEqual(issued["exercise"].get("derived"), True)
        self.assertEqual(issued["exercise"].get("reading"), "A △ univ = Aᶜ")
        self.assertIn("A △ univ", issued["exercise"].get("choice", {}).get("prompt", ""))
        decision = issued.get("decision") or {}
        self.assertEqual(decision.get("reason"), "proof-switch")
        self.assertEqual(decision.get("from"), "I.11.symdiff-4")
        self.assertEqual(decision.get("derived"), True)
        self.assertEqual(decision.get("theorem"), "symmDiff_univ")
        self.assertNotIn("fallback", decision)
        state = self.engine("state")[1]
        self.assertEqual(state.get("issued_qid"), "I.11.symdiff-sdiff-1")
        self.assertEqual(state.get("issuedProof"), derived_id)
        self.assertEqual(state.get("proofBody"), [])
        # 再发同一 --from ⇒ resume（不换题）
        resumed = self.engine("proof-next", "--from", "I.11.symdiff-4")[1]
        self.assertEqual(resumed.get("decision", {}).get("reason"), "resume-proof")
        self.assertEqual(resumed["exercise"]["id"], derived_id)
        # 派生题的 hints 经 /engine proof-hint 可读（现场转出说明 + 课程提示），不带 solution。
        code, hint = self.engine("proof-hint", "--proof", derived_id)
        self.assertEqual(code, 200, hint)
        self.assertTrue(hint.get("ok"), hint)
        self.assertEqual(hint["hints"][0].get("label"), "现场转出")
        # 派不出来（I.1.ext-2：Set.ext 公理题）⇒ no-proof 纯文本；在飞证明/当前题保留。
        kept = "set-theory/I.11/unit28-set-algebra/compl_union"
        raw = json.loads(self.store.state_path().read_text(encoding="utf-8"))
        raw["issued_proof"] = kept
        raw["proof_body"] = ["intro x"]
        raw["last_card"] = "proof"
        self.store.state_path().write_text(json.dumps(raw) + "\n", encoding="utf-8")
        code, none = self.engine("proof-next", "--from", "I.1.ext-2")
        self.assertEqual(code, 200, none)
        self.assertEqual(none.get("kind"), "none", none)
        self.assertEqual(none.get("decision", {}).get("reason"), "no-proof")
        self.assertEqual(none.get("decision", {}).get("detail"), "no-theorem")
        self.assertEqual(none.get("decision", {}).get("from"), "I.1.ext-2")
        state = self.engine("state")[1]
        self.assertEqual(state.get("issued_qid"), "I.11.symdiff-sdiff-1")
        self.assertEqual(state.get("issuedProof"), kept)
        self.assertEqual(state.get("proofBody"), ["intro x"])

    # —— 1d. #361：在飞别的证明被替换成派生题（replaced）——
    def test_proof_next_from_replaces_other_proof(self):
        history = [{"qid": q, "choice": 1, "correct": True,
                    "at": "2020-01-01T00:00:00Z"} for q in
                   ("I.11.mono-1", "I.11.mono-2", "I.11.mono-3", "I.11.mono-4",
                    "I.11.mono-bounds-1", "I.11.pointwise-1")]
        self.store.state_path().write_text(json.dumps({
            "order_mode": "sequential",
            "issued_qid": "I.11.pointwise-2",
            "issued_proof": "set-theory/I.11/unit31-monotone/monotone_comp",
            "proof_body": ["intro x"],
            "history": history,
        }) + "\n", encoding="utf-8")
        code, issued = self.engine("proof-next", "--from", "I.11.pointwise-2")
        self.assertEqual(code, 200, issued)
        self.assertEqual(issued.get("kind"), "proof", issued)
        derived_id = "from-choice/I.11.pointwise-2/pointwiseLe_trans"
        self.assertEqual(issued["exercise"]["id"], derived_id)
        self.assertEqual(issued["exercise"].get("theorem"), "pointwiseLe_trans")
        decision = issued.get("decision") or {}
        self.assertEqual(decision.get("reason"), "proof-switch")
        self.assertEqual(decision.get("from"), "I.11.pointwise-2")
        self.assertEqual(decision.get("derived"), True)
        self.assertEqual(decision.get("replaced"),
                         "set-theory/I.11/unit31-monotone/monotone_comp")
        state = self.engine("state")[1]
        self.assertEqual(state.get("issued_qid"), "I.11.pointwise-2")
        self.assertEqual(state.get("issuedProof"), derived_id)
        self.assertEqual(state.get("proofBody"), [])
        self.assertNotIn("set-theory/I.11/unit31-monotone/monotone_comp",
                         state.get("proofDone") or {})

    # —— 2. /skip 兼容 issued_proof ——
    def test_skip_route_closes_issued_proof_and_advances(self):
        proof, _ = self.reach_proof()
        pid = proof["exercise"]["id"]

        wrong = self.call("POST", "/skip", {"qid": "not-the-issued-id"})
        self.assertEqual(wrong[0], 200, wrong)
        self.assertTrue(wrong[1].get("stale"), wrong[1])
        self.assertEqual(wrong[1].get("currentProof"), pid)

        code, nxt = self.call("POST", "/skip", {"qid": pid})
        self.assertEqual(code, 200, nxt)
        self.assertFalse(nxt.get("stale"), nxt)
        self.assertEqual(nxt.get("kind"), "question", nxt)
        self.assertNotEqual((nxt.get("question") or {}).get("id"), pid)
        state = json.loads(self.store.state_path().read_text(encoding="utf-8"))
        self.assertIsNone(state.get("issued_proof"))
        self.assertIn(pid, state.get("proof_skipped") or [])
        last = (state.get("history") or [])[-1]
        self.assertEqual(last.get("kind"), "proof")
        self.assertEqual(last.get("qid"), pid)
        self.assertFalse(last.get("solved"))

        # 之后 /next 继续 choice（不是同一 proof）
        after = self.next_payload()
        self.assertEqual(after.get("kind"), "question", after)
        self.assertNotEqual((after.get("question") or {}).get("id"), pid)

        # 重复 skip 已收口的 proof → stale，且 skip 事件只记一次
        again = self.call("POST", "/skip", {"qid": pid})
        self.assertEqual(again[0], 200, again)
        self.assertTrue(again[1].get("stale"), again[1])
        events = self.store.read_events()
        proof_skips = [e for e in events if e.get("kind") == "skip"
                       and (e.get("data") or {}).get("qid") == pid]
        self.assertEqual(len(proof_skips), 1, proof_skips)

    # —— 3. /next noProof：不穿插/不恢复 proof（保留已发出的 issued_proof）——
    def test_no_proof_never_issues_proof_and_preserves_issued(self):
        # 足够多的已答选择题（≥ exerciseEvery=8）+ KP 覆盖 ⇒ 正常 /next 本该在此时穿插 proof
        answered = calls = 0
        while answered < 12 and calls < 40:
            calls += 1
            payload = self.next_payload(noProof=True)
            self.assertNotEqual(payload.get("kind"), "proof", "noProof 不应返回 proof")
            if payload.get("kind") == "question":
                self.answer_any(payload)
                answered += 1
        self.assertEqual(answered, 12)
        state = self.engine("state")[1]
        self.assertIsNone(state.get("issuedProof"), "noProof 不应发出 proof")

        # 先让正常 /next 发一道 proof，再带 noProof：跳过恢复、给题；issued_proof 保留
        proof = None
        for _ in range(6):
            payload = self.next_payload()
            if payload.get("kind") == "proof":
                proof = payload
                break
            if payload.get("kind") == "question":
                self.answer_any(payload)
        self.assertIsNotNone(proof, "12 道选择后正常 /next 应穿插 proof")
        pid = proof["exercise"]["id"]
        bypass = self.next_payload(noProof=True)
        self.assertEqual(bypass.get("kind"), "question", bypass)
        self.assertNotEqual((bypass.get("question") or {}).get("id"), pid)
        self.assertEqual(self.engine("state")[1].get("issuedProof"), pid)

        # /engine next --no-proof 同口径；之后不带 noProof 仍恢复原 proof
        code, engine_bypass = self.engine("next", "--advance", "--no-lesson", "--no-proof",
                                          "--state", "/tmp/x.json")
        self.assertEqual(code, 200, engine_bypass)
        self.assertEqual(engine_bypass.get("kind"), "question", engine_bypass)
        self.assertEqual(self.engine("state")[1].get("issuedProof"), pid)
        resumed = self.next_payload()
        self.assertEqual(resumed.get("kind"), "proof", resumed)
        self.assertEqual(resumed["exercise"]["id"], pid)

    # —— 4. 缺参/非法参数清晰报错（不让 TypeError 冒成 500）——
    def test_proof_action_argument_errors(self):
        proof, _ = self.reach_proof()
        pid = proof["exercise"]["id"]
        bad_body = self.engine("proof-save", "--proof", pid, "--body", "not-json")
        self.assertEqual(bad_body[0], 400, bad_body)
        self.assertIn("--body", bad_body[1].get("error", ""))

        missing_stage = self.engine("proof-rewind", "--proof", pid)
        self.assertEqual(missing_stage[0], 400, missing_stage)
        self.assertIn("--stage", missing_stage[1].get("error", ""))

        bare_id = self.engine("proof-next", "--id")
        self.assertEqual(bare_id[0], 400, bare_id)
        self.assertIn("--id", bare_id[1].get("error", ""))

        bare_from = self.engine("proof-next", "--from")
        self.assertEqual(bare_from[0], 400, bare_from)
        self.assertIn("--from", bare_from[1].get("error", ""))

        no_flags = self.engine("mark-proof", "--proof", pid)
        self.assertEqual(no_flags[0], 400, no_flags)
        self.assertFalse(no_flags[1].get("ok"))

        unknown_hint = self.engine("proof-hint", "--proof", "no-such-proof")
        self.assertEqual(unknown_hint[0], 400, unknown_hint)
        self.assertFalse(unknown_hint[1].get("ok"))

        unknown_next = self.engine("proof-next", "--id", "no-such-proof")
        self.assertEqual(unknown_next[0], 200, unknown_next)
        self.assertEqual(unknown_next[1].get("kind"), "none", unknown_next)

        unsupported = self.engine("not-a-command")
        self.assertEqual(unsupported[0], 400, unsupported)
        self.assertIn("unsupported engine cmd", unsupported[1].get("error", ""))

    # —— 5. #357：证明收口撤销 / last_card / state 新字段（经 /engine 桥）——
    def test_proof_reopen_bridge_and_last_card(self):
        proof, _ = self.reach_proof()
        pid = proof["exercise"]["id"]
        state = self.engine("state")[1]
        self.assertEqual(state.get("lastCard"), "proof", state.get("lastCard"))

        body = ["intro x", "exact hx", "rfl"]
        code, saved = self.engine("proof-save", "--proof", pid, "--body", json.dumps(body))
        self.assertEqual(code, 200, saved)
        code, marked = self.engine("mark-proof", "--proof", pid, "--solved", "--stage", "3")
        self.assertEqual(code, 200, marked)
        self.assertTrue(marked.get("solved"))
        state = self.engine("state")[1]
        close = state.get("lastProofClose") or {}
        self.assertEqual(close.get("proofId"), pid)
        self.assertEqual(close.get("stage"), 3)
        self.assertTrue(close.get("at"))
        self.assertNotIn("body", close, "lastProofClose 不应带 body")
        self.assertIn(pid, state.get("proofDone") or [])
        self.assertIsNone(state.get("issuedProof"))
        self.assertEqual(state.get("lastCard"), "proof")

        # 跳过另一题不覆盖 last_proof_close；skip-proof 别名同样不覆盖。
        code, another = self.engine("proof-next")
        self.assertEqual(code, 200, another)
        pid2 = another["exercise"]["id"]
        self.assertNotEqual(pid2, pid)
        code, skipped = self.engine("skip-proof", "--proof", pid2)
        self.assertEqual(code, 200, skipped)
        state = self.engine("state")[1]
        self.assertEqual((state.get("lastProofClose") or {}).get("proofId"), pid,
                         "跳过分枝不应覆盖 last_proof_close")
        self.assertIn(pid2, state.get("proofSkipped") or [])

        # 注入 issued_qid/issued_at/last_decision，验证 reopen 不碰前两者、复制更新后者。
        raw = json.loads(self.store.state_path().read_text(encoding="utf-8"))
        raw["issued_qid"] = "I.11.pointwise-2"
        raw["issued_at"] = "2026-01-01T00:00:00Z"
        raw["last_decision"] = {"reason": "resume-proof", "keep": "me"}
        self.store.state_path().write_text(json.dumps(raw) + "\n", encoding="utf-8")

        code, reopened = self.engine("proof-reopen")
        self.assertEqual(code, 200, reopened)
        self.assert_fields(reopened, {"ok": True, "proof": pid, "stage": 2,
                                      "body": ["intro x", "exact hx"], "reopened": True})
        state = self.engine("state")[1]
        self.assertEqual(state.get("issuedProof"), pid)
        self.assertEqual(state.get("proofBody"), ["intro x", "exact hx"])
        self.assertEqual((state.get("proofStage") or {}).get(pid), 2)
        self.assertNotIn(pid, state.get("proofDone") or {})
        self.assertNotIn(pid, state.get("proofSkipped") or [])
        self.assertIsNone(state.get("lastProofClose"))
        self.assertEqual(state.get("lastCard"), "proof")
        self.assertEqual(state.get("issued_qid"), "I.11.pointwise-2")
        self.assertEqual(state.get("issued_at"), "2026-01-01T00:00:00Z")
        self.assertEqual(state.get("last_decision"),
                         {"reason": "proof-reopen", "proofId": pid, "stage": 2, "keep": "me"})
        raw = json.loads(self.store.state_path().read_text(encoding="utf-8"))
        history = raw.get("history") or []
        solved_marks = [e for e in history if e.get("qid") == pid
                        and e.get("decision") == "mark-proof" and e.get("solved") is True]
        self.assertEqual(solved_marks, [], "reopen 应删掉该题已解的 mark-proof 记录")
        self.assertEqual(history[-1].get("qid"), pid2, "其他 history 记录应保留")
        self.assertEqual(raw.get("issued_qid"), "I.11.pointwise-2")

        # 再次 reopen（无闭合记录）→ 400 + ok False；state 不变。
        code, again = self.engine("proof-reopen")
        self.assertEqual(code, 400, again)
        self.assert_fields(again, {"ok": False, "error": "没有可撤销的闭合记录"})
        self.assertEqual(self.engine("state")[1].get("issuedProof"), pid)
        self.assertEqual(self.engine("state")[1].get("proofBody"), ["intro x", "exact hx"])

        # 撤销后 mark-proof --skipped 仍可用。
        code, skipped_again = self.engine("mark-proof", "--proof", pid, "--skipped")
        self.assertEqual(code, 200, skipped_again)
        self.assertTrue(skipped_again.get("skipped"))
        state = self.engine("state")[1]
        self.assertIn(pid, state.get("proofSkipped") or [])
        self.assertNotIn(pid, state.get("proofDone") or {})
        self.assertIsNone(state.get("issuedProof"))
        self.assertEqual(state.get("issued_qid"), "I.11.pointwise-2")

        # 重新闭合后再撤到 --stage 0（显式 0 可用）；re-close 后 done 为 True、solved 记录 1 条。
        code, saved = self.engine("proof-save", "--proof", pid, "--body", json.dumps(body))
        self.assertEqual(code, 200, saved)
        code, marked = self.engine("mark-proof", "--proof", pid, "--solved", "--stage", "3")
        self.assertEqual(code, 200, marked)
        state = self.engine("state")[1]
        self.assertIn(pid, state.get("proofDone") or [])
        raw = json.loads(self.store.state_path().read_text(encoding="utf-8"))
        solved_marks = [e for e in (raw.get("history") or []) if e.get("qid") == pid
                        and e.get("decision") == "mark-proof" and e.get("solved") is True]
        self.assertEqual(len(solved_marks), 1, solved_marks)
        code, zero = self.engine("proof-reopen", "--proof", pid, "--stage", "0")
        self.assertEqual(code, 200, zero)
        self.assertEqual(zero.get("stage"), 0)
        self.assertEqual(zero.get("body"), [])
        self.assertTrue(zero.get("reopened"))
        state = self.engine("state")[1]
        self.assertEqual(state.get("proofBody"), [])
        self.assertEqual((state.get("proofStage") or {}).get(pid), 0)
        self.assertEqual(state.get("issuedProof"), pid)

        # last_card：/next 后等于返回的 kind。
        payload = self.next_payload()
        state = self.engine("state")[1]
        self.assertEqual(state.get("lastCard"), payload.get("kind"),
                         (state.get("lastCard"), payload.get("kind")))

        # 非法 stage 经桥 → 400 清晰报错（三个新命令同口径）。
        for args in (("proof-reopen", "--stage", "abc"),
                     ("proof-record-reject", "--stage", "abc"),
                     ("proof-pending", "--stage", "abc",
                      "--suggestion", json.dumps({"step": "x"}))):
            code, bad_stage = self.engine(*args)
            self.assertEqual(code, 400, (args, bad_stage))
            self.assertIn("stage", bad_stage.get("error", ""))

    # —— 6. #357：reject / pending 一次性记录（有界、清空、自动失效，经 /engine 桥）——
    def test_proof_reject_and_pending_bridge(self):
        proof, _ = self.reach_proof()
        pid = proof["exercise"]["id"]
        code, saved = self.engine("proof-save", "--proof", pid,
                                  "--body", json.dumps(["a", "b"]))
        self.assertEqual(code, 200, saved)

        diag = [
            {"code": "C" * 100, "step": 2, "line": 9, "message": "M" * 500,
             "hint": "H" * 700},
            {"code": "E2", "step": "3", "message": "second"},
            {"code": "E3", "message": "third"},
            {"code": "E4", "message": "dropped"},
        ]
        code, recorded = self.engine(
            "proof-record-reject", "--instruction", "试 rfl", "--step", "rfl",
            "--diagnostics", json.dumps(diag))
        self.assertEqual(code, 200, recorded)
        self.assert_fields(recorded, {"ok": True, "proof": pid, "stage": 2, "recorded": True})
        state = self.engine("state")[1]
        reject = state.get("proofLastReject") or {}
        self.assertEqual(reject.get("proofId"), pid)
        self.assertEqual(reject.get("stage"), 2)
        self.assertEqual(reject.get("instruction"), "试 rfl")
        self.assertEqual(reject.get("step"), "rfl")
        self.assertTrue(reject.get("at"))
        got = reject.get("diagnostics") or []
        self.assertEqual(len(got), 3)
        self.assertEqual(len(got[0].get("code", "")), 80)
        self.assertEqual(got[0].get("step"), 2)
        self.assertEqual(got[0].get("line"), 9)
        self.assertEqual(len(got[0].get("message", "")), 400)
        self.assertEqual(len(got[0].get("hint", "")), 600)
        self.assertEqual(got[1].get("step"), 3)
        self.assertIsNone(got[1].get("line"))
        self.assertNotIn("hint", got[1])
        self.assertEqual(state.get("proofBody"), ["a", "b"])
        self.assertEqual((state.get("proofStage") or {}).get(pid), 2)
        self.assertNotIn(pid, state.get("proofDone") or {})
        self.assertEqual(state.get("issuedProof"), pid)
        self.assertEqual(state.get("lastCard"), "proof")

        # 坏 JSON → diagnostics=[] 仍记录。
        code, bad = self.engine("proof-record-reject", "--diagnostics", "not-json")
        self.assertEqual(code, 200, bad)
        self.assertEqual((self.engine("state")[1].get("proofLastReject") or {}).get("diagnostics"), [])

        code, cleared = self.engine("proof-record-reject", "--clear")
        self.assertEqual(code, 200, cleared)
        self.assert_fields(cleared, {"ok": True, "proof": None, "cleared": True})
        self.assertIsNone(self.engine("state")[1].get("proofLastReject"))

        # pending：step/why 截断 + closes/family/source 规整；不改 progress/body。
        suggestion = {"step": "T" * 450, "why": "W" * 350, "closes": True,
                      "family": "intro", "source": "model"}
        code, pending = self.engine("proof-pending", "--suggestion", json.dumps(suggestion))
        self.assertEqual(code, 200, pending)
        self.assert_fields(pending, {"ok": True, "proof": pid, "stage": 2, "recorded": True})
        state = self.engine("state")[1]
        pend = state.get("proofPendingSuggestion") or {}
        sug = pend.get("suggestion") or {}
        self.assertEqual(pend.get("proofId"), pid)
        self.assertEqual(pend.get("stage"), 2)
        self.assertEqual(len(sug.get("step") or ""), 400)
        self.assertEqual(len(sug.get("why") or ""), 300)
        self.assertIs(sug.get("closes"), True)
        self.assertEqual(sug.get("family"), "intro")
        self.assertEqual(sug.get("source"), "model")
        self.assertTrue(pend.get("at"))
        self.assertEqual(state.get("proofBody"), ["a", "b"])

        # --stage 0 显式可用；缺 suggestion / 坏 JSON / 缺 step → 400 且不覆盖。
        code, p0 = self.engine("proof-pending", "--stage", "0",
                               "--suggestion", json.dumps({"step": "next"}))
        self.assertEqual(code, 200, p0)
        self.assertEqual(p0.get("stage"), 0)
        sug0 = (self.engine("state")[1].get("proofPendingSuggestion") or {}).get("suggestion") or {}
        self.assertIs(sug0.get("closes"), False)
        self.assertIsNone(sug0.get("family"))
        self.assertIsNone(sug0.get("source"))
        for args in (("proof-pending",),
                     ("proof-pending", "--suggestion", "not-json"),
                     ("proof-pending", "--suggestion", json.dumps({"why": "no step"}))):
            code, bad = self.engine(*args)
            self.assertEqual(code, 400, (args, bad))
            self.assertIn("--suggestion", bad.get("error", ""))
        self.assertEqual((self.engine("state")[1].get("proofPendingSuggestion") or {}).get("stage"), 0)

        # stage 与 body 等长 ⇒ proof-next 保留；不等长 ⇒ 清掉（reject 同理）。
        code, p1 = self.engine("proof-pending", "--stage", "1",
                               "--suggestion", json.dumps({"step": "stale"}))
        self.assertEqual(code, 200, p1)
        code, r1 = self.engine("proof-record-reject", "--stage", "1", "--step", "stale")
        self.assertEqual(code, 200, r1)
        state = self.engine("state")[1]
        self.assertIsNotNone(state.get("proofPendingSuggestion"))
        self.assertIsNotNone(state.get("proofLastReject"))
        code, resumed = self.engine("proof-next")
        self.assertEqual(code, 200, resumed)
        self.assertEqual(resumed.get("kind"), "proof")
        self.assertEqual(resumed.get("decision", {}).get("reason"), "resume-proof")
        state = self.engine("state")[1]
        self.assertIsNone(state.get("proofPendingSuggestion"), "stage 失配的 pending 应被 proof-next 清掉")
        self.assertIsNone(state.get("proofLastReject"), "stage 失配的 reject 应被 proof-next 清掉")

        # 匹配记录保留。
        self.assertEqual(self.engine("proof-pending", "--suggestion",
                                     json.dumps({"step": "match"}))[0], 200)
        self.assertEqual(self.engine("proof-record-reject", "--step", "match")[0], 200)
        code, resumed = self.engine("proof-next")
        self.assertEqual(code, 200, resumed)
        state = self.engine("state")[1]
        self.assertIsNotNone(state.get("proofPendingSuggestion"))
        self.assertIsNotNone(state.get("proofLastReject"))

        # proof-save / proof-rewind / mark-proof 都清掉这对记录。
        code, saved = self.engine("proof-save", "--proof", pid,
                                  "--body", json.dumps(["a", "b"]))
        self.assertEqual(code, 200, saved)
        state = self.engine("state")[1]
        self.assertIsNone(state.get("proofPendingSuggestion"), "proof-save 应清 pending")
        self.assertIsNone(state.get("proofLastReject"), "proof-save 应清 reject")

        self.assertEqual(self.engine("proof-pending", "--suggestion",
                                     json.dumps({"step": "rw"}))[0], 200)
        self.assertEqual(self.engine("proof-record-reject", "--step", "rw")[0], 200)
        code, rewound = self.engine("proof-rewind", "--proof", pid, "--stage", "0")
        self.assertEqual(code, 200, rewound)
        state = self.engine("state")[1]
        self.assertIsNone(state.get("proofPendingSuggestion"), "proof-rewind 应清 pending")
        self.assertIsNone(state.get("proofLastReject"), "proof-rewind 应清 reject")

        self.assertEqual(self.engine("proof-pending", "--suggestion",
                                     json.dumps({"step": "skip"}))[0], 200)
        self.assertEqual(self.engine("proof-record-reject", "--step", "skip")[0], 200)
        code, skipped = self.engine("mark-proof", "--proof", pid, "--skipped")
        self.assertEqual(code, 200, skipped)
        state = self.engine("state")[1]
        self.assertIsNone(state.get("proofPendingSuggestion"), "mark-proof 应清 pending")
        self.assertIsNone(state.get("proofLastReject"), "mark-proof 应清 reject")
        self.assertIn(pid, state.get("proofSkipped") or [])

        # clear 无需 issued_proof；无 proof 的记录动作报清晰错误。
        code, pend_clear = self.engine("proof-pending", "--clear")
        self.assertEqual(code, 200, pend_clear)
        self.assert_fields(pend_clear, {"ok": True, "proof": None, "cleared": True})
        code, rej_clear = self.engine("proof-record-reject", "--clear")
        self.assertEqual(code, 200, rej_clear)
        self.assert_fields(rej_clear, {"ok": True, "proof": None, "cleared": True})
        code, pend_np = self.engine("proof-pending", "--suggestion", json.dumps({"step": "x"}))
        self.assertEqual(code, 400, pend_np)
        self.assertIn("--proof", pend_np.get("error", ""))
        code, rej_np = self.engine("proof-record-reject", "--step", "x")
        self.assertEqual(code, 400, rej_np)
        self.assertIn("--proof", rej_np.get("error", ""))
        code, reopen_none = self.engine("proof-reopen")
        self.assertEqual(code, 400, reopen_none)
        self.assert_fields(reopen_none, {"ok": False, "error": "没有可撤销的闭合记录"})

    # —— 7. #364：旧卡回退保留后续分支（--keep-future）+ 恢复/互换（proof-restore-future）——
    def test_proof_future_rewind_restore_toggle_bridge(self):
        body7 = ["step-%02d" % i for i in range(1, 8)]
        pid = self.seed_proof_steps(body7)
        self.assertIsNone(self.engine("state")[1].get("proofFuture"))

        # 旧卡回退：--keep-future 把被截掉的 7 步分支存进 proof_future。
        code, rewound = self.engine("proof-rewind", "--proof", pid,
                                    "--stage", "4", "--keep-future")
        self.assertEqual(code, 200, rewound)
        self.assert_fields(rewound, {"ok": True, "proof": pid, "stage": 4,
                                     "body": body7[:4]})
        future = rewound.get("future") or {}
        self.assertEqual(set(future), {"proofId", "baseStage", "stage", "at"})
        self.assertEqual({k: future.get(k) for k in ("proofId", "baseStage", "stage")},
                         {"proofId": pid, "baseStage": 4, "stage": 7})
        self.assertTrue(future.get("at"))
        raw = json.loads(self.store.state_path().read_text(encoding="utf-8"))
        self.assertEqual(raw.get("proof_body"), body7[:4])
        self.assertEqual((raw.get("proof_stage") or {}).get(pid), 4)
        saved_future = raw.get("proof_future") or {}
        self.assertEqual(saved_future.get("body"), body7)
        self.assertEqual((saved_future.get("proofId"), saved_future.get("baseStage"),
                          saved_future.get("stage"), saved_future.get("at")),
                         (pid, 4, 7, future.get("at")))
        state = self.engine("state")[1]
        self.assertEqual(state.get("proofFuture"), future)
        self.assertEqual(state.get("proofBody"), body7[:4])

        # 新分支上再落第 5 步：保留分支仍共享 [0,4) trunk ⇒ 仍有效。
        body5 = body7[:4] + ["step-05-new"]
        code, saved = self.engine("proof-save", "--proof", pid,
                                  "--body", json.dumps(body5))
        self.assertEqual(code, 200, saved)
        raw = json.loads(self.store.state_path().read_text(encoding="utf-8"))
        self.assertEqual(raw.get("proof_body"), body5)
        self.assertEqual((raw.get("proof_future") or {}).get("stage"), 7)
        self.assertEqual((raw.get("proof_future") or {}).get("body"), body7)
        state = self.engine("state")[1]
        self.assertEqual((state.get("proofFuture") or {}).get("stage"), 7)
        self.assertEqual(state.get("proofBody"), body5)

        # 恢复保留分支：stage 7 / 旧 7 步 / fromStage 5；当前 5 步分支存成新的 proof_future。
        code, restored = self.engine("proof-restore-future", "--proof", pid)
        self.assertEqual(code, 200, restored)
        self.assert_fields(restored, {"ok": True, "proof": pid, "stage": 7,
                                      "body": body7, "fromStage": 5,
                                      "restored": True})
        swapped = restored.get("future") or {}
        self.assertEqual({k: swapped.get(k) for k in ("proofId", "baseStage", "stage")},
                         {"proofId": pid, "baseStage": 4, "stage": 5})
        self.assertTrue(swapped.get("at"))
        raw = json.loads(self.store.state_path().read_text(encoding="utf-8"))
        self.assertEqual(raw.get("proof_body"), body7)
        self.assertEqual((raw.get("proof_stage") or {}).get(pid), 7)
        self.assertEqual(raw.get("issued_proof"), pid)
        back = raw.get("proof_future") or {}
        self.assertEqual((back.get("proofId"), back.get("baseStage"), back.get("stage")),
                         (pid, 4, 5))
        self.assertEqual(back.get("body"), body5)
        state = self.engine("state")[1]
        self.assertEqual(state.get("proofFuture"), swapped)
        self.assertEqual(state.get("proofBody"), body7)

        # 再恢复一次（省略 --proof，proof 可选）：换回 stage 5，原 7 步分支回到 proof_future。
        code, back_again = self.engine("proof-restore-future")
        self.assertEqual(code, 200, back_again)
        self.assert_fields(back_again, {"ok": True, "proof": pid, "stage": 5,
                                        "body": body5, "fromStage": 7,
                                        "restored": True})
        again_future = back_again.get("future") or {}
        self.assertEqual({k: again_future.get(k) for k in ("proofId", "baseStage", "stage")},
                         {"proofId": pid, "baseStage": 4, "stage": 7})
        raw = json.loads(self.store.state_path().read_text(encoding="utf-8"))
        self.assertEqual(raw.get("proof_body"), body5)
        self.assertEqual((raw.get("proof_stage") or {}).get(pid), 5)
        self.assertEqual((raw.get("proof_future") or {}).get("body"), body7)
        self.assertEqual((raw.get("proof_future") or {}).get("stage"), 7)
        state = self.engine("state")[1]
        self.assertEqual(state.get("proofBody"), body5)
        self.assertEqual((state.get("proofFuture") or {}).get("stage"), 7)

    def test_proof_future_restore_errors_and_clear_bridge(self):
        # 没有保留分支（干净 state）→ 400 + 明确错误。
        code, none = self.engine("proof-restore-future")
        self.assertEqual(code, 400, none)
        self.assert_fields(none, {"ok": False,
                                  "error": "没有可恢复的保留分支（可能已被新的操作覆盖）"})

        body7 = ["step-%02d" % i for i in range(1, 8)]
        pid = self.seed_proof_steps(body7)
        code, rewound = self.engine("proof-rewind", "--proof", pid, "--stage", "4",
                                    "--keep-future")
        self.assertEqual(code, 200, rewound)

        # 保留分支属于另一道证明 → 拒绝、状态不变。
        code, other = self.engine("proof-restore-future", "--proof", "some-other-proof")
        self.assertEqual(code, 400, other)
        self.assert_fields(other, {"ok": False,
                                   "error": "保留分支属于另一道证明：" + pid})
        # worker/engine 层返回码：恢复失败是 code 1（HTTP 桥把它映射成 400）。
        resp = self.server.WORKER.call({"cmd": "proof-restore-future",
                                        "state": str(self.store.state_path()),
                                        "proof": "some-other-proof"})
        self.assertFalse(resp.get("ok"), resp)
        self.assertEqual(resp.get("code"), 1, resp)
        self.assertEqual((resp.get("payload") or {}).get("error"),
                         "保留分支属于另一道证明：" + pid)
        raw = json.loads(self.store.state_path().read_text(encoding="utf-8"))
        self.assertEqual(raw.get("proof_body"), body7[:4])
        self.assertEqual((raw.get("proof_future") or {}).get("stage"), 7)
        self.assertEqual((raw.get("proof_future") or {}).get("body"), body7)
        state = self.engine("state")[1]
        self.assertEqual(state.get("proofBody"), body7[:4])
        self.assertEqual((state.get("proofFuture") or {}).get("stage"), 7)

        # 不带 --keep-future 回退到 baseStage 之下 → 保留分支失效并清掉。
        code, lower = self.engine("proof-rewind", "--proof", pid, "--stage", "2")
        self.assertEqual(code, 200, lower)
        self.assert_fields(lower, {"ok": True, "stage": 2, "body": body7[:2],
                                   "future": None})
        raw = json.loads(self.store.state_path().read_text(encoding="utf-8"))
        self.assertIsNone(raw.get("proof_future"))
        self.assertEqual(raw.get("proof_body"), body7[:2])
        state = self.engine("state")[1]
        self.assertIsNone(state.get("proofFuture"))
        self.assertEqual(state.get("proofBody"), body7[:2])

        # 之后恢复 → 400 + 明确错误；worker 层 code 1、状态不变。
        code, gone = self.engine("proof-restore-future", "--proof", pid)
        self.assertEqual(code, 400, gone)
        self.assert_fields(gone, {"ok": False,
                                  "error": "没有可恢复的保留分支（可能已被新的操作覆盖）"})
        resp = self.server.WORKER.call({"cmd": "proof-restore-future",
                                        "state": str(self.store.state_path())})
        self.assertFalse(resp.get("ok"), resp)
        self.assertEqual(resp.get("code"), 1, resp)
        self.assertEqual((resp.get("payload") or {}).get("error"),
                         "没有可恢复的保留分支（可能已被新的操作覆盖）")
        state = self.engine("state")[1]
        self.assertEqual(state.get("proofBody"), body7[:2])
        self.assertIsNone(state.get("proofFuture"))

    def test_proof_future_keep_flag_at_current_length(self):
        body7 = ["step-%02d" % i for i in range(1, 8)]
        pid = self.seed_proof_steps(body7)
        # --keep-future 且 --stage == 当前长度（没有截掉任何步骤）→ 不新建保留分支。
        code, same = self.engine("proof-rewind", "--proof", pid, "--stage", "7",
                                 "--keep-future")
        self.assertEqual(code, 200, same)
        self.assert_fields(same, {"ok": True, "proof": pid, "stage": 7,
                                  "body": body7, "future": None})
        raw = json.loads(self.store.state_path().read_text(encoding="utf-8"))
        self.assertIsNone(raw.get("proof_future"))
        self.assertEqual(raw.get("proof_body"), body7)
        self.assertIsNone(self.engine("state")[1].get("proofFuture"))

        # 已有保留分支时，--keep-future 的 no-op 回退（stage == 当前长度）不动它。
        code, rewound = self.engine("proof-rewind", "--proof", pid, "--stage", "4",
                                    "--keep-future")
        self.assertEqual(code, 200, rewound)
        self.assertEqual((rewound.get("future") or {}).get("stage"), 7)
        code, noop = self.engine("proof-rewind", "--proof", pid, "--stage", "4",
                                 "--keep-future")
        self.assertEqual(code, 200, noop)
        self.assert_fields(noop, {"ok": True, "stage": 4, "body": body7[:4]})
        self.assertEqual((noop.get("future") or {}).get("stage"), 7)
        raw = json.loads(self.store.state_path().read_text(encoding="utf-8"))
        self.assertEqual((raw.get("proof_future") or {}).get("body"), body7)
        self.assertEqual((raw.get("proof_future") or {}).get("baseStage"), 4)

    # —— 8. #366：多步提交批次（--batch-start）+ 批次收口/整批撤销 ——
    def test_proof_batch_start_and_reopen_bridge(self):
        proof, _ = self.reach_proof()
        pid = proof["exercise"]["id"]
        state = self.engine("state")[1]
        self.assertIsNone(state.get("proofPendingPlan"))
        self.assertIsNone(state.get("proofLastBatch"))

        body5 = ["a", "b", "c", "d", "e"]
        code, saved = self.engine("proof-save", "--proof", pid,
                                  "--body", json.dumps(body5), "--batch-start", "2")
        self.assertEqual(code, 200, saved)
        self.assertEqual(saved.get("stage"), 5, saved)
        state = self.engine("state")[1]
        self.assertEqual(state.get("proofLastBatch"), {"proofId": pid, "start": 2, "end": 5})

        # 收口：lastProofClose 带 batchStart（不带 body）；batch 清空。
        code, marked = self.engine("mark-proof", "--proof", pid, "--solved")
        self.assertEqual(code, 200, marked)
        state = self.engine("state")[1]
        close = state.get("lastProofClose") or {}
        self.assertEqual(close.get("proofId"), pid)
        self.assertEqual(close.get("stage"), 5)
        self.assertEqual(close.get("batchStart"), 2)
        self.assertTrue(close.get("at"))
        self.assertNotIn("body", close, "lastProofClose 不应带 body")
        self.assertIsNone(state.get("proofLastBatch"))
        self.assertIn(pid, state.get("proofDone") or [])

        # 缺省 reopen 回到批次起点 2（不是 stage-1 = 4），即整批撤销。
        code, reopened = self.engine("proof-reopen")
        self.assertEqual(code, 200, reopened)
        self.assert_fields(reopened, {"ok": True, "proof": pid, "stage": 2,
                                      "body": ["a", "b"], "reopened": True})
        state = self.engine("state")[1]
        self.assertEqual(state.get("proofBody"), ["a", "b"])
        self.assertEqual((state.get("proofStage") or {}).get(pid), 2)
        self.assertIsNone(state.get("lastProofClose"))
        self.assertIsNone(state.get("proofLastBatch"))

        # 旧式保存（无 --batch-start）：不追踪批次；闭合快照无 batchStart，
        # reopen 缺省仍回 stage-1（3 → 2）。
        code, saved_legacy = self.engine("proof-save", "--proof", pid,
                                         "--body", json.dumps(["x", "y", "z"]))
        self.assertEqual(code, 200, saved_legacy)
        state = self.engine("state")[1]
        self.assertIsNone(state.get("proofLastBatch"))
        code, marked_legacy = self.engine("mark-proof", "--proof", pid, "--solved")
        self.assertEqual(code, 200, marked_legacy)
        state = self.engine("state")[1]
        legacy_close = state.get("lastProofClose") or {}
        self.assertEqual(legacy_close.get("stage"), 3)
        self.assertNotIn("batchStart", legacy_close, "无批次的旧式闭合不应带 batchStart")
        code, reopened_legacy = self.engine("proof-reopen")
        self.assertEqual(code, 200, reopened_legacy)
        self.assert_fields(reopened_legacy, {"ok": True, "proof": pid, "stage": 2,
                                             "body": ["x", "y"], "reopened": True})

        # 显式 --stage 仍优先于 batchStart。
        code, saved2 = self.engine("proof-save", "--proof", pid,
                                   "--body", json.dumps(body5), "--batch-start", "2")
        self.assertEqual(code, 200, saved2)
        code, marked2 = self.engine("mark-proof", "--proof", pid, "--solved")
        self.assertEqual(code, 200, marked2)
        self.assertEqual((self.engine("state")[1].get("lastProofClose") or {}).get("batchStart"), 2)
        code, reopened_explicit = self.engine("proof-reopen", "--stage", "4")
        self.assertEqual(code, 200, reopened_explicit)
        self.assert_fields(reopened_explicit, {"ok": True, "proof": pid, "stage": 4,
                                               "body": body5[:4], "reopened": True})

        # 越界 batch-start：不追踪（清空）；非法/缺值报 400。
        code, out_of_range = self.engine("proof-save", "--proof", pid,
                                         "--body", json.dumps(["a", "b"]),
                                         "--batch-start", "2")
        self.assertEqual(code, 200, out_of_range)
        self.assertIsNone(self.engine("state")[1].get("proofLastBatch"))
        code, bad_batch = self.engine("proof-save", "--proof", pid,
                                      "--body", json.dumps(["a"]), "--batch-start", "abc")
        self.assertEqual(code, 400, bad_batch)
        self.assertIn("--batch-start", bad_batch.get("error", ""))
        code, bare_batch = self.engine("proof-save", "--proof", pid,
                                       "--body", json.dumps(["a"]), "--batch-start")
        self.assertEqual(code, 400, bare_batch)
        self.assertIn("--batch-start", bare_batch.get("error", ""))

    # —— 9. #366：待执行的跨目标计划（proof-pending-plan 记录/校验/清空/失效）——
    def test_proof_pending_plan_bridge(self):
        proof, _ = self.reach_proof()
        pid = proof["exercise"]["id"]
        code, saved = self.engine("proof-save", "--proof", pid,
                                  "--body", json.dumps(["a", "b", "c"]))
        self.assertEqual(code, 200, saved)
        state = self.engine("state")[1]
        self.assertIsNone(state.get("proofPendingPlan"))
        self.assertIsNone(state.get("proofLastBatch"))
        plan_error = {"ok": False,
                      "error": "proof-pending-plan 需要 --plan <JSON: {instruction, targetGoalKey, targetIndex, total}>"}

        # 记录：缺省 --proof 取进行中的 issued_proof；缺省 target 字段有默认/回退。
        code, recorded = self.engine(
            "proof-pending-plan", "--plan",
            json.dumps({"instruction": "接着做目标二", "targetGoal": "目标二"}))
        self.assertEqual(code, 200, recorded)
        self.assert_fields(recorded, {"ok": True, "proof": pid, "recorded": True})
        pending = recorded.get("pendingPlan") or {}
        self.assertEqual(pending.get("proofId"), pid)
        self.assertEqual(pending.get("stage"), 3)
        self.assertEqual(pending.get("targetIndex"), 2)
        self.assertEqual(pending.get("total"), 2)
        self.assertEqual(pending.get("targetGoal"), "目标二")
        self.assertEqual(pending.get("targetGoalKey"), "目标二")
        self.assertEqual(pending.get("instruction"), "接着做目标二")
        self.assertTrue(pending.get("at"))
        self.assertEqual(self.engine("state")[1].get("proofPendingPlan"), pending)

        # 显式 --proof + dict 形式 --plan（不经 json.dumps）；键优先于目标名。
        code, recorded2 = self.engine(
            "proof-pending-plan", "--proof", pid, "--plan",
            {"instruction": "plan-2", "targetGoal": "目标二", "targetGoalKey": "goal-key",
             "targetIndex": 3, "total": 4, "stage": 1})
        self.assertEqual(code, 200, recorded2)
        pending2 = recorded2.get("pendingPlan") or {}
        self.assertEqual((pending2.get("proofId"), pending2.get("stage"),
                          pending2.get("targetIndex"), pending2.get("total"),
                          pending2.get("targetGoal"), pending2.get("targetGoalKey"),
                          pending2.get("instruction")),
                         (pid, 1, 3, 4, "目标二", "goal-key", "plan-2"))
        self.assertEqual(self.engine("state")[1].get("proofPendingPlan"), pending2)

        # 校验错误：错误文案一致、状态不变（含 stage 非整数）。
        for bad in ({"targetGoalKey": "x"}, {"instruction": "   "}, "not-json",
                    {"instruction": "x", "targetIndex": 0},
                    {"instruction": "x", "total": "2"},
                    {"instruction": "x", "stage": "2"},
                    {"instruction": "x", "stage": True}):
            code, bad_payload = self.engine(
                "proof-pending-plan", "--proof", pid,
                "--plan", bad if isinstance(bad, str) else json.dumps(bad))
            self.assertEqual(code, 400, (bad, bad_payload))
            self.assert_fields(bad_payload, plan_error)
        code, bare_plan = self.engine("proof-pending-plan", "--proof", pid, "--plan")
        self.assertEqual(code, 400, bare_plan)
        self.assert_fields(bare_plan, {"ok": False,
                                       "error": "proof-pending-plan 的 --plan 需要 JSON: {instruction,...}"})
        self.assertEqual(self.engine("state")[1].get("proofPendingPlan"), pending2)

        # proof-save 保留计划（收口第一步后自动执行还要用）；mark-proof 收口才清。
        code, saved2 = self.engine("proof-save", "--proof", pid,
                                   "--body", json.dumps(["a", "b", "c", "d"]))
        self.assertEqual(code, 200, saved2)
        self.assertEqual(self.engine("state")[1].get("proofPendingPlan"), pending2)
        code, marked = self.engine("mark-proof", "--proof", pid, "--solved")
        self.assertEqual(code, 200, marked)
        state = self.engine("state")[1]
        self.assertIsNone(state.get("proofPendingPlan"), "mark-proof 应清 pending plan")
        self.assertIsNone(state.get("proofLastBatch"))

        # --clear 无需 proof 且总成功；之后无 issued_proof 时记录动作清晰报错。
        code, cleared = self.engine("proof-pending-plan", "--clear")
        self.assertEqual(code, 200, cleared)
        self.assert_fields(cleared, {"ok": True, "proof": None, "cleared": True})
        code, no_proof = self.engine("proof-pending-plan", "--plan",
                                     json.dumps({"instruction": "x"}))
        self.assertEqual(code, 400, no_proof)
        self.assert_fields(no_proof, {
            "ok": False,
            "error": "proof-pending-plan 需要 --proof 或进行中的 issued_proof"})


if __name__ == "__main__":
    unittest.main(verbosity=2)
