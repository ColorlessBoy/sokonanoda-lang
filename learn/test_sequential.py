#!/usr/bin/env python3
"""顺序学习路径（闯关）回归：按题库顺序出题、关卡切分、进度锚点不回退。

`learn/` 侧只保留后端相关的最小判据；V3 的完整判据在
`courses/set-theory/knowledge/test_sequential.py`（共用同一份 engine/learning_path）。
路径切分（`learning_path.build`）与出题（`engine.next_step(order_mode="sequential")`）
都只依赖 `learning_path` 的纯数据形状，所以小夹具可直接测边界。
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
DATA_DIR = REPO / "courses" / "set-theory" / "knowledge" / "data"
sys.path.insert(0, str(REPO / "courses" / "set-theory" / "knowledge"))

import engine  # noqa: E402
import learning_path  # noqa: E402


def demo_data(level_size: int = 3) -> dict:
    """两个单元 12 题：A 组 7 题、B 组 5 题；答案固定为 1。"""
    questions = [{"id": "A%d" % i, "chapter": "I.9", "unit": "① 模拟单元",
                  "level": 1, "kind": "choice", "answer": 1,
                  "options": ["对", "错", "空", "略"], "prompt": "模拟题 A%d" % i,
                  "why": "判据夹具", "source": "lib/Set.sokonanoda:1",
                  "tags": ["fixture"], "difficulty": 0.0} for i in range(1, 8)]
    questions += [{"id": "B%d" % i, "chapter": "I.9", "unit": "② 模拟单元",
                   "level": 1, "kind": "choice", "answer": 1,
                   "options": ["对", "错", "空", "略"], "prompt": "模拟题 B%d" % i,
                   "why": "判据夹具", "source": "lib/Set.sokonanoda:1",
                   "tags": ["fixture"], "difficulty": 0.0} for i in range(1, 6)]
    params = {
        "eta": 0.3, "theta_init": 0.0, "theta_bounds": [-3.0, 3.0],
        "mastered_threshold": 0.85, "wrong_card_threshold": 2, "recent_window": 20,
        "unit_probe_target": 3, "unit_continuity_bonus": 0.35, "probe_min_questions": 3,
        "weights": {"gap": 0.45, "challenge": 0.35, "novelty": 0.1, "coverage": 0.1},
        "review": {"mastery_below": 0.75, "weak_mastery_below": 0.5, "strong_mastery_above": 0.8,
                   "interval_days_base": 1.0, "interval_days_slope": 2.0},
        "map": {"solved_accuracy_above": 0.6, "min_probes": 3},
        "coverage_target_per_chapter": 3, "variant_bonus": 0.2, "same_tag_streak_penalty": 0.15,
        "path": {"levelSize": level_size},
        "flow": {"codeEvery": 0, "primerCards": False},
        "selection": {"exclude": []},
    }
    return {
        "questions": questions,
        "by_id": {q["id"]: q for q in questions},
        "params": params,
        "cards": [],
        "card_by_tag": {},
        "code_exercises": [],
        "kps": [],
        "lessons": [],
        "lesson_by_unit": {},
        "_spine": [("I.9", "① 模拟单元"), ("I.9", "② 模拟单元")],
    }


class SequentialTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = engine.load_data(DATA_DIR)
        engine.index_cards(cls.data)
        cls.path = learning_path.build(cls.data, exclude=engine.excluded_ids(cls.data))

    def _seq_state(self):
        """已上过课的顺序模式状态（跳过开场讲解，直接考出题/去重）。"""
        state = engine.new_state()
        state["order_mode"] = "sequential"
        state["calibration"] = {"step": 0, "done": True}
        state["taught"] = {"|".join(key): True for key in (self.data.get("lesson_by_unit") or {})}
        return state

    def test_first_unseen_question_in_order(self):
        state = self._seq_state()
        first_qid = self.path["levels"][0]["questions"][0]
        self.assertNotIn(first_qid, engine.excluded_ids(self.data), "排除题不进路径")
        state["history"].append({"qid": first_qid, "correct": True})
        step = engine.next_step(state, self.data, advance=False)
        self.assertEqual(step["kind"], "question")
        self.assertNotEqual(step["question"]["id"], first_qid)
        self.assertEqual(step["question"]["id"], self.path["levels"][0]["questions"][1])
        self.assertEqual(step["decision"]["reason"], "sequential")

    def test_new_unit_intro_pending_in_snapshot(self):
        """新单元第一次进入：snapshot 标记 introPending；标记已讲过后清除。"""
        state = engine.new_state()
        state["order_mode"] = "sequential"
        snap = learning_path.snapshot(state, self.data)
        self.assertEqual(snap["mode"], "path")
        self.assertFalse(snap["pathDone"])
        self.assertTrue(snap["introPending"])
        state["taught"]["%s|%s" % (snap["chapter"], snap["unit"])] = True
        self.assertFalse(learning_path.snapshot(state, self.data)["introPending"])

    def test_level_chunking_and_snapshot(self):
        data = demo_data(level_size=3)
        state = engine.new_state()
        state["order_mode"] = "sequential"
        state["history"] = [{"qid": "A%d" % i, "correct": True} for i in (1, 2, 3)]
        snap = learning_path.snapshot(state, data)
        self.assertEqual(snap["level"], 2, "前三题做完应进入第 2 关")
        self.assertEqual(snap["levelTotal"], 3)
        path = learning_path.build(data)
        self.assertEqual(learning_path.next_question(path, state)["qid"], "A4")

    def test_anchor_does_not_rewind(self):
        """已学到靠后单元后，路径从该单元继续，不回退到早期单元。"""
        data = {
            "params": {"path": {"levelSize": 2}},
            "questions": [
                {"id": "q1", "chapter": "I.1", "unit": "① 单元"},
                {"id": "q2", "chapter": "I.1", "unit": "① 单元"},
                {"id": "q3", "chapter": "I.2", "unit": "② 单元"},
                {"id": "q4", "chapter": "I.2", "unit": "② 单元"},
                {"id": "q5", "chapter": "I.2", "unit": "② 单元"},
            ],
        }
        state = engine.new_state()
        state["order_mode"] = "sequential"
        state["history"] = [{"qid": "q3", "correct": True}]
        path = learning_path.build(data)
        self.assertEqual(learning_path.next_question(path, state)["qid"], "q4")
        self.assertEqual(learning_path.snapshot(state, data)["unit"], "② 单元")

    def test_mode_switch_drops_old_issued_outside_path(self):
        """切到顺序模式：关卡外的旧 issued 被丢弃；同关卡内的 issued 仍 resume。"""
        data = demo_data()
        state = engine.new_state()
        state["issued_qid"] = "B1"
        state["issued_at"] = "2026-12-07T00:00:00Z"
        stepped = engine.next_step(state, data, order_mode="sequential")
        self.assertEqual(stepped["kind"], "question")
        self.assertEqual(stepped["question"]["id"], "A1")
        self.assertEqual(stepped["decision"]["reason"], "sequential")
        self.assertEqual(state["order_mode"], "sequential")

        in_level = engine.new_state()
        in_level["issued_qid"] = "A2"
        in_level["issued_at"] = "2026-12-07T00:00:00Z"
        resumed = engine.next_step(in_level, data, order_mode="sequential")
        self.assertEqual(resumed["question"]["id"], "A2")
        self.assertEqual(resumed["decision"]["reason"], "resume")

    def test_does_not_repeat_seen_question(self):
        state = self._seq_state()
        first_qid = self.path["levels"][0]["questions"][0]
        state["history"].append({"qid": first_qid, "correct": False})
        step = engine.next_step(state, self.data, advance=True)
        self.assertEqual(step["kind"], "question")
        self.assertNotEqual(step["question"]["id"], first_qid)


if __name__ == "__main__":
    unittest.main(verbosity=2)
