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


if __name__ == "__main__":
    unittest.main(verbosity=2)
