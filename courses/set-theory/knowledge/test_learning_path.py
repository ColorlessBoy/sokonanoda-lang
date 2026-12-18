"""闯关路径 V3 判据（`python3 -m unittest courses/set-theory/knowledge/test_learning_path.py`）。

钉住「过关门槛 + 错题重出一次 + 卡住不卡死」这三条语义，防止将来改回
「答过就算过」的滑坡（2026-12-09 用户需求；#267 按 main 的 API/数据形状重放）。

与原型 `test_learning_path.py` 的差别（main API）：
- 出题入口是 `learning_path.next_question(path, state)`，返回 info dict（题号在 `qid`）；
- 单元顺序 = 题库首次出现顺序，夹具不需要 `lessons`；
- 全部关卡过关后**不**返回 None —— 保持 main 的 `_first_retry` 复看行为
  （`reason="sequential-review"`），`pathDone` 由 `snapshot()` 表达。
"""

from __future__ import annotations

import sys
import json
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import learning_path as lp  # noqa: E402


def make_data(per_unit: int = 12, units: int = 2, level_size: int = 5, **path_params) -> dict:
    questions = []
    for unit in range(1, units + 1):
        for number in range(1, per_unit + 1):
            questions.append({
                "id": "u%dq%d" % (unit, number),
                "chapter": "I.1",
                "unit": "① U%d" % unit,
            })
    path = {"levelSize": level_size}
    path.update(path_params)
    return {"questions": questions, "params": {"path": path}}


def state(*pairs, skipped=None, taught=None) -> dict:
    return {
        "history": [{"qid": qid, "correct": correct} for qid, correct in pairs],
        "skipped": list(skipped or []),
        "taught": dict(taught or {}),
    }


def answer(question_ids, wrong=(), correct=True):
    wrong = set(wrong)
    return [(qid, correct if qid not in wrong else not correct) for qid in question_ids]


class LearningPathV3Test(unittest.TestCase):
    def setUp(self) -> None:
        self.data = make_data()

    def test_first_question_is_the_first_unseen_one(self) -> None:
        path = lp.build(self.data)
        info = lp.next_question(path, state())
        self.assertEqual(info["qid"], "u1q1")
        self.assertEqual((info["mode"], info["reason"]), ("sequential", "sequential"))
        snap = lp.snapshot(state(), self.data)
        self.assertEqual((snap["level"], snap["levelSize"], snap["levelNeed"]), (1, 5, 4))
        self.assertEqual((snap["levelDone"], snap["levelAsked"], snap["levelPassed"]), (0, 0, False))
        # questionIndex = 当前该出的那道题在单元内的 1-based 位置（原型语义；
        # 空态时就是第 1 题）。关卡首题位置只在「该关已出不来题」的 fallback 里用。
        self.assertEqual((snap["questionIndex"], snap["questionTotal"]), (1, 12))
        self.assertFalse(snap["pathDone"])
        # 门槛参数：默认 5 题关 = 4 对；passCorrect 可覆盖；retry 默认 1、夹到 0..5。
        self.assertEqual(lp.pass_correct(self.data, 5), 4)
        self.assertEqual(lp.pass_correct(make_data(passCorrect=3), 5), 3)
        self.assertEqual(lp.pass_correct(make_data(passCorrect=9), 5), 5)
        self.assertEqual(lp.retry_limit(self.data), 1)
        self.assertEqual(lp.retry_limit(make_data(retry=3)), 3)
        self.assertEqual(lp.retry_limit(make_data(retry=9)), 5)
        # introPending：main 的 taught 键是 "chapter|unit"。
        self.assertTrue(snap["introPending"])
        taught_snap = lp.snapshot(state(taught={"I.1|① U1": True}), self.data)
        self.assertFalse(taught_snap["introPending"])

    def test_five_answered_with_four_correct_passes_the_level(self) -> None:
        history = answer(["u1q%d" % i for i in range(1, 6)], wrong=["u1q2"])
        info = lp.next_question(lp.build(self.data), state(*history))
        self.assertEqual(info["qid"], "u1q6", "4/5 对应当过关，进入第 2 关")
        self.assertEqual((info["level"], info["reason"]), (2, "sequential"))

    def test_three_correct_reissues_a_wrong_question(self) -> None:
        history = answer(["u1q%d" % i for i in range(1, 6)], wrong=["u1q2", "u1q3"])
        info = lp.next_question(lp.build(self.data), state(*history))
        self.assertEqual(info["qid"], "u1q2", "没过关时先重出第一道错题")
        self.assertEqual(info["reason"], "sequential-retry")
        self.assertEqual((info["levelDone"], info["levelAsked"]), (5, 5))
        snap = lp.snapshot(state(*history), self.data)
        # snapshot.levelDone 是**答对**数；info_for.levelDone 是「已答数」（main 语义）。
        self.assertEqual((snap["levelDone"], snap["levelAsked"], snap["levelPassed"]), (3, 5, False))
        # questionIndex 跟着 candidate 走：这道重出题 u1q2 在单元内是第 2 题，
        # 不是关卡首题 u1q1 的第 1 题（进度卡要连续显示 1→2→…→6）。
        self.assertEqual(snap["questionIndex"], 2)
        self.assertFalse(snap["pathDone"])

    def test_retry_correct_can_pass_the_level(self) -> None:
        history = answer(["u1q%d" % i for i in range(1, 6)], wrong=["u1q2", "u1q3"])
        history.append(("u1q2", True))
        info = lp.next_question(lp.build(self.data), state(*history))
        self.assertEqual(info["qid"], "u1q6", "重出答对后 4/5，过关")
        self.assertEqual(info["level"], 2)

    def test_level_never_passes_after_one_retry_but_does_not_block(self) -> None:
        history = answer(["u1q%d" % i for i in range(1, 6)], wrong=["u1q2", "u1q3", "u1q4", "u1q5"])
        # 4 道错题各重出一次且仍错
        for qid in ["u1q2", "u1q3", "u1q4", "u1q5"]:
            history.append((qid, False))
        info = lp.next_question(lp.build(self.data), state(*history))
        self.assertEqual(info["qid"], "u1q6", "重出机会用完仍没过：继续下一关，不卡死")
        self.assertEqual((info["level"], info["reason"]), (2, "sequential"))
        snap = lp.snapshot(state(*history), self.data)
        self.assertEqual((snap["level"], snap["questionIndex"]), (2, 6))
        self.assertFalse(snap["pathDone"])

    def test_skipped_level_questions_do_not_block_forever(self) -> None:
        skipped = ["u1q%d" % i for i in range(1, 6)]
        info = lp.next_question(lp.build(self.data), state(skipped=skipped))
        self.assertEqual(info["qid"], "u1q6", "整关跳过：记它没过，继续下一关")
        self.assertEqual(info["reason"], "sequential")
        snap = lp.snapshot(state(skipped=skipped), self.data)
        self.assertEqual((snap["level"], snap["levelDone"], snap["levelAsked"]), (2, 0, 0))

    def test_last_short_level_needs_all_correct(self) -> None:
        history = answer(["u1q%d" % i for i in range(1, 11)])
        info = lp.next_question(lp.build(self.data), state(*history))
        self.assertEqual(info["qid"], "u1q11")
        history.append(("u1q11", False))
        info = lp.next_question(lp.build(self.data), state(*history))
        self.assertEqual(info["qid"], "u1q12", "2 题关：先出没答的")
        history.append(("u1q12", False))
        # 两道错题各重出一次 —— 第一次重出仍错，且第二道也重出过
        history.append(("u1q11", False))
        history.append(("u1q12", False))
        info = lp.next_question(lp.build(self.data), state(*history))
        self.assertEqual(info["qid"], "u2q1", "2 题关要全对；重出后仍错 ⇒ 下一关")

    def test_path_done_when_every_level_passes(self) -> None:
        history = [(q["id"], True) for q in self.data["questions"]]
        self.assertEqual(lp.snapshot(state(*history), self.data),
                         {"mode": "path", "pathDone": True})
        # main 的复看行为保留：全过完后仍给一道题（不是 None），reason 标记为复看。
        info = lp.next_question(lp.build(self.data), state(*history))
        self.assertEqual((info["qid"], info["reason"]), ("u1q1", "sequential-review"))

    def test_engine_resumes_a_sequential_retry_question(self) -> None:
        """V3 的错题重出是**已答过**的题：引擎必须仍能 resume，否则插件判 stale 死循环（#270）。"""
        import engine  # noqa: PLC0415

        data = engine.load_data(HERE / "data")
        path = lp.build(data, exclude=engine.excluded_ids(data))
        level = next(item for item in path["levels"]
                     if item["unit"] == "② 子集、空集与包含三律" and item["level"] == 1)
        qids = list(level["questions"])
        next_level = next(item for item in path["levels"]
                          if item["unit"] == level["unit"] and item["level"] == level["level"] + 1)
        self.assertEqual(lp.pass_correct(data, len(qids)), 4)
        state = engine.new_state()
        # 3/5 对（前两道错）⇒ 没过关、错题重出；issued 正是要重出的第一道错题
        state["history"] = [{"qid": qid, "correct": index >= 2} for index, qid in enumerate(qids)]
        state["issued_qid"] = qids[0]
        state["issued_at"] = "2026-12-10T00:00:00Z"
        state["order_mode"] = "sequential"
        step = engine.next_step(state, data)
        self.assertEqual(step["kind"], "question")
        self.assertEqual(step["question"]["id"], qids[0], "issued 指向重出题时不得换题")
        self.assertEqual((step["decision"] or {}).get("reason"), "resume")
        # 重出答对后 4/5 过关 ⇒ 推进到下一关，不再原地重发
        state["history"].append({"qid": qids[0], "correct": True})
        nxt = engine.next_step(state, data, advance=True)
        self.assertEqual(nxt["kind"], "question")
        self.assertEqual(nxt["question"]["id"], next_level["questions"][0],
                         "重出答对后应进下一关（不是同一道题）")

    def test_public_proof_exercise_hides_hints(self) -> None:
        """卡片公开字段不许带提示：题库 title/gloss 混着「思路/关键件」⇒ 只能由 proof-hint 给。"""
        import engine  # noqa: PLC0415

        payload = engine.public_proof_exercise({
            "id": "set-theory/I.1/unit104-classical/not_forall_imp_exists",
            "title": "练习 6（L 类，**旗舰二**）：**见证提取**（¬∀¬⇒∃）。 思路：用 Classical.byContradiction；关键件：Exists.intro",
            "prompt": "练习 6：… 思路：…",
            "gloss": "练习 6：… 关键件：…",
            "template": "theorem not_forall_imp_exists : True := by\n  sorry",
            "initial_goal": {"goal": "True", "binders": []},
            "difficulty": 1,
            "source": "courses/set-theory/units/I.1/unit104-classical.sokonanoda:65",
        })
        self.assertNotIn("prompt", payload)
        self.assertNotIn("gloss", payload)
        blob = json.dumps(payload, ensure_ascii=False)
        self.assertNotIn("思路", blob)
        self.assertNotIn("关键件", blob)
        self.assertNotIn("Classical.byContradiction", blob)
        self.assertEqual(payload["title"], "**见证提取**（¬∀¬⇒∃）")

    def test_engine_map_carries_the_path_snapshot(self) -> None:
        import engine  # noqa: PLC0415

        data = engine.load_data(HERE / "data")
        snapshot = engine.map_snapshot({"history": [], "skipped": []}, data)
        self.assertIn("path", snapshot)
        path = snapshot["path"]
        self.assertEqual(path["mode"], "path")
        self.assertFalse(path["pathDone"])
        self.assertEqual(path["levelDone"], 0)
        self.assertGreaterEqual(path["levelNeed"], 1)
        self.assertGreater(path["levelSize"], 0)
        self.assertTrue(path["unit"])


class DemoFigureValidationTest(unittest.TestCase):
    def test_i11_sup_card_has_a_demo_block(self) -> None:
        """知识卡的可选演示块（i11-sup 的上确界阶梯）：数据缺了/坏了要显式红。"""
        cards = json.loads((HERE / "data" / "cards.json").read_text(encoding="utf-8"))
        card = next(card for card in cards["cards"] if card.get("id") == "i11-sup")
        demo = card.get("demo") or {}
        self.assertEqual(demo.get("kind"), "sup-ladder")
        bounds = demo.get("bounds") or []
        self.assertEqual(len(bounds), 3)
        self.assertEqual(sum(1 for bound in bounds if bound.get("least") is True), 1)
        self.assertIn("上确界", demo.get("caption") or "")

    def test_i11_mono_card_has_an_order_iso_sup_demo(self) -> None:
        """i11-mono 的 order-iso-sup 图示（#341）：数据只带 kind + caption。"""
        cards = json.loads((HERE / "data" / "cards.json").read_text(encoding="utf-8"))
        card = next(card for card in cards["cards"] if card.get("id") == "i11-mono")
        demo = card.get("demo") or {}
        self.assertEqual(demo.get("kind"), "order-iso-sup")
        self.assertIn("f b = sup", demo.get("caption") or "")
        self.assertEqual(set(demo), {"kind", "caption"})


if __name__ == "__main__":
    unittest.main()
