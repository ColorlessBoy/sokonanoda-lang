"""内容快照判据（`python3 -m unittest learn/test_snapshot.py`）。

钉住三件事：id 确定性（同内容同 id）、内容变化 id 必变、廉价 stamp 能发现变化。
"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import snapshot as snapshot_mod  # noqa: E402


class SnapshotTest(unittest.TestCase):
    def test_id_is_deterministic_and_shaped(self) -> None:
        first = snapshot_mod.snapshot()
        second = snapshot_mod.snapshot()
        self.assertEqual(first["id"], second["id"])
        self.assertEqual(first["data"]["id"], second["data"]["id"])
        self.assertEqual(first["code"]["id"], second["code"]["id"])
        self.assertEqual(len(first["id"]), 12)
        self.assertIn("questions.json", first["data"]["files"])
        self.assertGreaterEqual(first["data"]["counts"]["questions"] or 0, 1)

    def test_data_change_changes_the_id(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            (data_dir / "questions.json").write_text('{"questions": []}', encoding="utf-8")
            for name in ("knowledge-points.json", "params.json", "cards.json"):
                (data_dir / name).write_text("{}", encoding="utf-8")
            original = snapshot_mod.DATA_DIR
            try:
                snapshot_mod.DATA_DIR = data_dir
                before = snapshot_mod.snapshot()
                (data_dir / "questions.json").write_text('{"questions": [{"id": "q1"}]}', encoding="utf-8")
                after = snapshot_mod.snapshot()
                self.assertNotEqual(before["data"]["id"], after["data"]["id"])
                self.assertNotEqual(before["id"], after["id"])
            finally:
                snapshot_mod.DATA_DIR = original

    def test_stamp_notices_a_touch_or_write(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            (data_dir / "questions.json").write_text('{"questions": []}', encoding="utf-8")
            original = snapshot_mod.DATA_DIR
            try:
                snapshot_mod.DATA_DIR = data_dir
                before = snapshot_mod.data_stamp()
                (data_dir / "questions.json").write_text('{"questions": [{"id": "q2"}]}', encoding="utf-8")
                after = snapshot_mod.data_stamp()
                self.assertNotEqual(before["questions.json"], after["questions.json"])
            finally:
                snapshot_mod.DATA_DIR = original


if __name__ == "__main__":
    unittest.main()
