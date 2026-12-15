#!/usr/bin/env python3
"""`POST /v1/sync` 的边界判据：批量上限、被拒条目与重放语义、整批校验原子性。

    python3 -m unittest learn/test_sync.py -v

契约见 `learn/contracts/learn-api.v1.json` / `learn-api.v1.1.json`：
- 单批上限 50 条；>50 整批 400，且不落任何进度/批次记录；
- 校验先于处理：任一答案非法（0 基 choice、缺 batchId/answers、缺 qid/issueId 等）整批 400；
- 首次补交按题计 accepted/duplicates/rejected；重复提交同 batchId ⇒ accepted=0、
  duplicates=原批次条数（含首次被拒条目），不再带 results/rejected；
- 被拒条目（未知 qid 等）计入 rejected/results，不计进度。
"""

from __future__ import annotations

import json
import os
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


def choice_qids() -> list[str]:
    """题库尾部可服务的选择题 qid（避免与 /next 当前游标冲突）。"""
    data = json.loads((REPO / "courses" / "set-theory" / "knowledge" / "data"
                       / "questions.json").read_text(encoding="utf-8"))
    return [q["id"] for q in reversed(data["questions"])
            if q.get("kind", "choice") == "choice" and isinstance(q.get("id"), str)]


class SyncEdgeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="soko-sync-edge-")
        cls.old_home = os.environ.get("SOKO_LEARN_HOME")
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
        cls.qids = choice_qids()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.server.WORKER.kill()
        if cls.old_home is None:
            os.environ.pop("SOKO_LEARN_HOME", None)
        else:
            os.environ["SOKO_LEARN_HOME"] = cls.old_home

    def call(self, method, path, body=None, token=None):
        data = None if body is None else json.dumps(body).encode("utf-8")
        req = urllib.request.Request(self.base + path, data=data, method=method)
        if token is not None:
            req.add_header("Authorization", "Bearer " + token)
        req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                return resp.status, json.loads(resp.read())
        except urllib.error.HTTPError as exc:
            try:
                return exc.code, json.loads(exc.read())
            finally:
                exc.close()

    def asked(self) -> int:
        code, prof = self.call("GET", "/profile?lite=1", token=self.token)
        self.assertEqual(code, 200, prof)
        return prof["progress"]["asked"]

    def sync(self, body):
        return self.call("POST", "/v1/sync", body, token=self.token)

    def test_01_batch_limit_and_replay(self):
        item = {"qid": self.qids[0], "issueId": "off-1", "choice": 1}
        before = self.asked()
        # 51 条 → 400，整批不生效
        code, resp = self.sync({"batchId": "too-many", "answers": [item] * 51})
        self.assertEqual(code, 400, resp)
        self.assertIn("单批最多 50 条", resp.get("error", ""))
        self.assertEqual(self.asked(), before, "被拒批次不能动进度")
        # 恰好 50 条：同一题同批内先 accepted，其余在 90s 去重窗口内计 duplicates
        code, ok = self.sync({"batchId": "max-50", "answers": [item] * 50})
        self.assertEqual(code, 200, ok)
        self.assertEqual((ok.get("accepted"), ok.get("duplicates"), ok.get("rejected")),
                         (1, 49, 0), ok)
        self.assertEqual(self.asked(), before + 1)
        # 重放：accepted=0 / duplicates=原批次条数（50），不再带 results/rejected
        code, again = self.sync({"batchId": "max-50", "answers": [item] * 50})
        self.assertEqual(code, 200, again)
        self.assertEqual((again.get("accepted"), again.get("duplicates")), (0, 50), again)
        self.assertTrue(again.get("idempotent"), again)
        self.assertNotIn("results", again)
        self.assertNotIn("rejected", again)
        self.assertEqual(self.asked(), before + 1)

    def test_02_rejected_entries_and_replay(self):
        q = self.qids[1]
        unknown = "no-such-qid-xyz"
        body = {"batchId": "mixed-1", "answers": [
            {"qid": q, "issueId": "off-ok", "choice": 1},
            {"qid": unknown, "issueId": "off-bad", "choice": 1},
        ]}
        before = self.asked()
        code, first = self.sync(body)
        self.assertEqual(code, 200, first)
        self.assertEqual((first.get("accepted"), first.get("duplicates"), first.get("rejected")),
                         (1, 0, 1), first)
        results = first.get("results") or []
        self.assertEqual(len(results), 2, first)
        self.assertEqual(results[0].get("qid"), q)
        self.assertIn("correct", results[0])
        self.assertEqual(results[1].get("qid"), unknown)
        self.assertIn("unknown question", results[1].get("rejected", ""))
        self.assertEqual(self.asked(), before + 1, "被拒条目不计进度")
        # 重放：duplicates 含首次被拒条目（total=2）；不再带 results/rejected
        code, again = self.sync(body)
        self.assertEqual(code, 200, again)
        self.assertEqual((again.get("accepted"), again.get("duplicates")), (0, 2), again)
        self.assertTrue(again.get("idempotent"), again)
        self.assertNotIn("results", again)
        self.assertNotIn("rejected", again)
        self.assertEqual(self.asked(), before + 1)

    def test_03_validation_variants_and_atomicity(self):
        q = self.qids[2]
        item = {"qid": q, "issueId": "off-v", "choice": 1}
        before = self.asked()
        bad = [
            ("0 基 choice", {"batchId": "v-zero", "answers": [{**item, "choice": 0}]}),
            ("负 choice", {"batchId": "v-neg", "answers": [{**item, "choice": -1}]}),
            ("float choice", {"batchId": "v-float", "answers": [{**item, "choice": 1.0}]}),
            ("str choice", {"batchId": "v-str", "answers": [{**item, "choice": "1"}]}),
            ("None choice", {"batchId": "v-none", "answers": [{**item, "choice": None}]}),
            ("缺 issueId", {"batchId": "v-noissue", "answers": [{"qid": q, "choice": 1}]}),
            ("issueId 非串", {"batchId": "v-issueint", "answers": [{**item, "issueId": 7}]}),
            ("qid 为空", {"batchId": "v-qidempty", "answers": [{**item, "qid": ""}]}),
            ("qid 非串", {"batchId": "v-qidint", "answers": [{**item, "qid": 123}]}),
            ("非对象 item", {"batchId": "v-item", "answers": ["x"]}),
            ("空白 batchId", {"batchId": "   ", "answers": [item]}),
            ("空 answers", {"batchId": "v-empty", "answers": []}),
        ]
        for label, body in bad:
            code, resp = self.sync(body)
            self.assertEqual(code, 400, "%s 应 400：%r" % (label, resp))
            self.assertIs(resp.get("ok"), False, resp)
            self.assertIn("error", resp)
            self.assertEqual(self.asked(), before, "%s 被拒后进度不能变" % label)
        # 整批原子性：一条合法 + 一条非法 ⇒ 整批 400，合法那条也不计；同 batchId 修正后可提交
        mixed = {"batchId": "mixed-atomic",
                 "answers": [item, {**item, "issueId": "off-v2", "choice": 0}]}
        code, resp = self.sync(mixed)
        self.assertEqual(code, 400, resp)
        self.assertEqual(self.asked(), before)
        code, ok = self.sync({"batchId": "mixed-atomic", "answers": [item]})
        self.assertEqual(code, 200, ok)
        self.assertEqual(ok.get("accepted"), 1, ok)
        self.assertEqual(self.asked(), before + 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
