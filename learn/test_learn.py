"""P0 后端存储与迁移的判据（`python3 -m unittest learn/test_learn.py`）。"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
sys.path.insert(0, str(HERE))

import store  # noqa: E402
import migrate_dsh  # noqa: E402


def real_qids(count: int = 3) -> list[str]:
    """题库里真实存在的 qid（engine 的 progress 只统计 by_id 里的题）。"""
    data = json.loads((REPO / "courses" / "set-theory" / "knowledge" / "data"
                       / "questions.json").read_text(encoding="utf-8"))
    qids = [q["id"] for q in data["questions"][:max(1, count)]]
    if len(qids) < count:
        raise RuntimeError("题库题目不足 %d 道" % count)
    return qids


def fixture_state(answers: int = 3) -> dict:
    qids = real_qids(answers + 1)
    history = []
    for i, qid in enumerate(qids[:answers]):
        history.append({
            "qid": qid,
            "choice": 1,
            "correct": i != 1,
            "at": "2026-11-0%dT10:00:00Z" % (i + 1),
            "decision": "calibration" if i == 0 else "schedule",
            "_tags": ["empty"],
        })
    return {
        "version": 1,
        "history": history,
        "wrong": {qids[1]: 1},
        "theta": {"empty": 0.6},
        "seen": {qids[0]: 1},
        "skipped": [qids[answers]],
        "probes": {"kp.i1.mem": {"level": 1, "done": True}},
        "cards_shown": {"set-ext": 1},
        "taught": {"I.1|① 集合与隶属": True},
        "code_done": {},
        "issued_qid": qids[answers - 1],
        "flow": {"served": 5},
    }


class TempHome(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old = os.environ.get("SOKO_LEARN_HOME")
        os.environ["SOKO_LEARN_HOME"] = self.tmp.name
        self.src = Path(self.tmp.name) / "dsh" / "default.json"
        self.src.parent.mkdir(parents=True)
        self.state_payload = fixture_state()
        self.src.write_text(json.dumps(self.state_payload, ensure_ascii=False, indent=2) + "\n",
                            encoding="utf-8")

    def tearDown(self):
        if self.old is None:
            os.environ.pop("SOKO_LEARN_HOME", None)
        else:
            os.environ["SOKO_LEARN_HOME"] = self.old
        self.tmp.cleanup()

    def migrate(self, *extra):
        return migrate_dsh.main(["--source", str(self.src), "--notes", str(self.src.parent / "none.json"), *extra])


class EventIdTest(unittest.TestCase):
    def test_stable_and_distinct(self):
        a = store.make_event("answer", {"qid": "q1", "at": "t", "choice": 1})
        b = store.make_event("answer", {"qid": "q1", "at": "t", "choice": 1})
        c = store.make_event("answer", {"qid": "q1", "at": "t", "choice": 2})
        self.assertEqual(a["id"], b["id"])
        self.assertNotEqual(a["id"], c["id"])

    def test_append_dedupes(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = os.environ.get("SOKO_LEARN_HOME")
            os.environ["SOKO_LEARN_HOME"] = tmp
            try:
                event = store.make_event("skip", {"qid": "q1"})
                self.assertEqual(store.append_events([event]), 1)
                self.assertEqual(store.append_events([event]), 0)
                self.assertEqual(len(store.read_events()), 1)
            finally:
                if old is None:
                    os.environ.pop("SOKO_LEARN_HOME", None)
                else:
                    os.environ["SOKO_LEARN_HOME"] = old


class MigrateTest(TempHome):
    def test_snapshot_copy_and_events(self):
        sha = store.sha256_file(self.src)
        code = self.migrate()
        self.assertEqual(code, 0)
        self.assertEqual(store.sha256_file(self.src), sha, "源文件必须没被写过")
        self.assertEqual(store.state_path().read_bytes(), self.src.read_bytes())
        events = store.read_events()
        self.assertEqual(sum(1 for e in events if e["kind"] == "answer"), 3)
        self.assertEqual(sum(1 for e in events if e["kind"] == "skip"), 1)
        manifest = store.read_json(store.manifest_path())
        self.assertEqual(manifest["counts"]["answers"], 3)

    def test_idempotent(self):
        self.migrate()
        before = len(store.read_events())
        self.migrate()
        self.assertEqual(len(store.read_events()), before)

    def test_check_passes_then_fails_on_drift(self):
        self.migrate()
        self.assertEqual(migrate_dsh.main(["--source", str(self.src), "--check"]), 0)
        state = json.loads(store.state_path().read_text(encoding="utf-8"))
        state["issued_qid"] = "tampered"
        store.atomic_write_json(store.state_path(), state)
        self.assertEqual(migrate_dsh.main(["--source", str(self.src), "--check"]), 1)

    def test_refuses_overwrite_without_force(self):
        self.migrate()
        store.atomic_write_json(store.state_path(), {"version": 1, "history": []})
        with self.assertRaises(SystemExit):
            self.migrate()
        self.assertEqual(self.migrate("--force"), 0)
        self.assertEqual(store.state_path().read_bytes(), self.src.read_bytes())

    def test_incremental_keeps_state(self):
        self.migrate()
        store.atomic_write_json(store.state_path(), {"version": 1, "history": [], "issued_qid": "local"})
        self.assertEqual(self.migrate("--incremental"), 0)
        self.assertEqual(store.read_json(store.state_path())["issued_qid"], "local")

    def test_cli_status(self):
        self.migrate()
        proc = subprocess.run([sys.executable, str(HERE / "cli.py"), "status"],
                              capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        payload = json.loads(proc.stdout)
        self.assertTrue(payload["hasState"])
        self.assertEqual(payload["events"]["answer"], 3)


class ProfileTest(TempHome):
    def test_profile_passthrough(self):
        self.migrate()
        proc = subprocess.run([sys.executable, str(HERE / "cli.py"), "profile"],
                              capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        payload = json.loads(proc.stdout)
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["progress"]["asked"], 3)
        self.assertEqual(payload["issued_qid"], self.state_payload["issued_qid"])
        self.assertEqual(payload["issued_qid"], real_qids(3)[-1])


if __name__ == "__main__":
    unittest.main()
