#!/usr/bin/env python3
"""多设备最小版判据：注册/令牌轮换/过期/分库隔离/按设备 /v1/sync/admin 兼容/迁移。

    python3 -m unittest learn/test_devices.py -v

覆盖：
  - 注册：deviceId 形状校验、令牌只存 sha256（0600、不落明文）、/whoami 带 device/store；
  - 分库：两设备令牌各自读写自己的库；同一 batchId 的 /v1/sync 按设备库隔离且幂等；
  - 轮换：重新注册旧令牌 401 `DEVICE_TOKEN_UNKNOWN`；过期 401 `DEVICE_TOKEN_EXPIRED`；
  - admin：未迁移时仍读 legacy `home/store`；迁移后读 `devices/default/store`，进度不丢；
  - 迁移：`migrate_devices.py` 的 legacy|migrated|empty|conflict、幂等、--force、--keep-legacy。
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
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
sys.path.insert(0, str(HERE))


def _questions() -> list[dict]:
    data = json.loads((REPO / "courses" / "set-theory" / "knowledge" / "data"
                       / "questions.json").read_text(encoding="utf-8"))
    return data["questions"]


def _pick_qid(exclude: set[str] | None = None) -> str:
    """从题库尾部挑一道未用过的真实选择题（不依赖 /next 的当前位置）。"""
    exclude = exclude or set()
    for question in reversed(_questions()):
        qid = question.get("id")
        if isinstance(qid, str) and qid not in exclude and question.get("kind", "choice") == "choice":
            return qid
    raise RuntimeError("题库里找不到可用题目")


class DeviceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="soko-devices-")
        cls.old_home = os.environ.get("SOKO_LEARN_HOME")
        os.environ["SOKO_LEARN_HOME"] = cls.tmp
        cls.old_ttl = os.environ.pop("SOKO_DEVICE_TTL", None)  # 默认 TTL 断言 (900) 不受调用方 env 影响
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
        cls.server.WORKER.kill()
        if cls.old_home is None:
            os.environ.pop("SOKO_LEARN_HOME", None)
        else:
            os.environ["SOKO_LEARN_HOME"] = cls.old_home
        if cls.old_ttl is not None:
            os.environ["SOKO_DEVICE_TTL"] = cls.old_ttl

    # —— 工具 ——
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

    def register(self, device_id):
        code, payload = self.call("POST", "/v1/device/register", {"deviceId": device_id})
        self.assertEqual(code, 200, payload)
        return payload

    def asked(self, token):
        code, prof = self.call("GET", "/profile?lite=1", token=token)
        self.assertEqual(code, 200, prof)
        return prof["progress"]["asked"]

    def answer_one(self, token):
        """在给定令牌下走 /next → /answer，返回 (作答后的 asked, 作答的 qid)。"""
        question = None
        issue_id = ""
        for _ in range(12):
            code, res = self.call("POST", "/next", {"advance": True}, token=token)
            self.assertEqual(code, 200, res)
            if res.get("kind") == "question":
                question = res["question"]
                issue_id = res.get("issueId", "")
                break
        self.assertIsNotNone(question, "拿不到题目")
        qid = question["id"]
        code, res = self.call("POST", "/answer",
                              {"qid": qid, "issueId": issue_id, "choice": 1}, token=token)
        self.assertEqual(code, 200, res)
        return self.asked(token), qid

    # —— 判据 ——
    def test_01_register_and_token_storage(self):
        p = self.register("dev-alpha-1")
        for key in ("deviceToken", "expiresIn", "deviceId", "tokenType"):
            self.assertIn(key, p)
        self.assertEqual(p["deviceId"], "dev-alpha-1")
        self.assertEqual(p["tokenType"], "Bearer")
        self.assertEqual(p["expiresIn"], 900)
        tokens = Path(self.tmp) / "devices" / "tokens.json"
        raw = tokens.read_text(encoding="utf-8")
        self.assertNotIn(p["deviceToken"], raw, "令牌不能明文落盘")
        self.assertEqual(stat.S_IMODE(os.stat(tokens).st_mode), 0o600)
        self.assertTrue((Path(self.tmp) / "devices" / "dev-alpha-1" / "store" / "state.json").exists())
        code, who = self.call("GET", "/whoami", token=p["deviceToken"])
        self.assertEqual(code, 200, who)
        self.assertEqual(who["device"], "dev-alpha-1")
        self.assertIn("devices/dev-alpha-1/store", who["store"])
        self.assertNotIn(p["deviceToken"], json.dumps(who), "whoami 不能回显令牌")

    def test_02_invalid_device_id_rejected(self):
        for bad in ("", "ab", "has space", "../escape", "x" * 80, "abc\n", "default", 123, None):
            code, payload = self.call("POST", "/v1/device/register", {"deviceId": bad})
            self.assertEqual(code, 400, (bad, payload))
        self.assertFalse((Path(self.tmp) / "devices" / "escape").exists())
        self.assertFalse((Path(self.tmp) / "devices" / "ab").exists())
        self.assertFalse((Path(self.tmp) / "devices" / "default").exists(), "保留名 default 不能建库")

    def test_03_two_devices_isolated_and_sync_per_device(self):
        a = self.register("dev-iso-a")
        b = self.register("dev-iso-b")
        asked_a, qid_a = self.answer_one(a["deviceToken"])
        self.assertEqual(asked_a, 1)
        self.assertEqual(self.asked(b["deviceToken"]), 0, "A 的作答不能串到 B")

        # 按设备落库：同一 batchId 在 A/B 是各自独立的批次；作答只进本设备库
        qa = _pick_qid({qid_a})
        code, sync_a = self.call("POST", "/v1/sync", {"batchId": "dev-iso-sync-1", "answers": [
            {"qid": qa, "issueId": "offline-a", "choice": 1}]}, token=a["deviceToken"])
        self.assertEqual(code, 200, sync_a)
        self.assertTrue(sync_a.get("ok"))
        self.assertEqual(sync_a.get("accepted"), 1)
        self.assertEqual(sync_a.get("duplicates"), 0)
        self.assertEqual(self.asked(a["deviceToken"]), asked_a + 1)
        self.assertEqual(self.asked(b["deviceToken"]), 0, "A 的 sync 不能影响 B")

        asked_b, qid_b = self.answer_one(b["deviceToken"])
        self.assertEqual(asked_b, 1)
        self.assertEqual(self.asked(a["deviceToken"]), asked_a + 1, "B 的作答不能串到 A")
        qb = _pick_qid({qid_b})
        code, sync_b = self.call("POST", "/v1/sync", {"batchId": "dev-iso-sync-1", "answers": [
            {"qid": qb, "issueId": "offline-b", "choice": 1}]}, token=b["deviceToken"])
        self.assertEqual(code, 200, sync_b)
        self.assertTrue(sync_b.get("ok"))
        self.assertEqual(sync_b.get("accepted"), 1, "A 的 batchId 不影响 B（批次按设备库隔离）")
        self.assertEqual(self.asked(b["deviceToken"]), asked_b + 1)
        self.assertEqual(self.asked(a["deviceToken"]), asked_a + 1)

        # 设备内幂等：A 重复提交同一 batchId ⇒ accepted=0 / duplicates=1，进度不再增长
        code, again = self.call("POST", "/v1/sync", {"batchId": "dev-iso-sync-1", "answers": [
            {"qid": qa, "issueId": "offline-a", "choice": 1}]}, token=a["deviceToken"])
        self.assertEqual(code, 200, again)
        self.assertEqual(again.get("accepted"), 0)
        self.assertEqual(again.get("duplicates"), 1)
        self.assertEqual(self.asked(a["deviceToken"]), asked_a + 1)

        home = Path(self.tmp) / "devices"
        for dev in ("dev-iso-a", "dev-iso-b"):
            path = home / dev / "store" / "sync-batches.json"
            self.assertTrue(path.exists(), "批次应写进各自设备库：%s" % path)
            self.assertIn("dev-iso-sync-1", json.loads(path.read_text(encoding="utf-8")))

    def test_04_admin_token_keeps_legacy_store(self):
        code, who = self.call("GET", "/whoami", token=self.token)
        self.assertEqual(code, 200, who)
        self.assertIsNone(who["device"])
        self.assertTrue(who["store"].endswith("/store"))
        self.assertNotIn("/devices/", who["store"])
        self.assertEqual(self.asked(self.token), 0)

    def test_05_rotation_and_expiry(self):
        first = self.register("dev-rot-1")
        second = self.register("dev-rot-1")
        self.assertNotEqual(first["deviceToken"], second["deviceToken"])
        code, old = self.call("GET", "/profile?lite=1", token=first["deviceToken"])
        self.assertEqual(code, 401, old)
        self.assertEqual(old.get("code"), "DEVICE_TOKEN_UNKNOWN", old)
        code, cur = self.call("GET", "/profile?lite=1", token=second["deviceToken"])
        self.assertEqual(code, 200, cur)
        # 过期：TTL 调成 1s
        old_ttl = os.environ.get("SOKO_DEVICE_TTL")
        os.environ["SOKO_DEVICE_TTL"] = "1"
        try:
            short = self.register("dev-exp-1")
            self.assertEqual(short["expiresIn"], 1)
            time.sleep(1.2)
            code, expired = self.call("GET", "/profile?lite=1", token=short["deviceToken"])
            self.assertEqual(code, 401, expired)
            self.assertEqual(expired.get("code"), "DEVICE_TOKEN_EXPIRED", expired)
            again = self.register("dev-exp-1")
            code, ok = self.call("GET", "/profile?lite=1", token=again["deviceToken"])
            self.assertEqual(code, 200, ok)
        finally:
            if old_ttl is None:
                os.environ.pop("SOKO_DEVICE_TTL", None)
            else:
                os.environ["SOKO_DEVICE_TTL"] = old_ttl

    def test_06_unknown_and_missing_token_is_401(self):
        code, payload = self.call("GET", "/profile", token="not-a-real-token")
        self.assertEqual(code, 401, payload)
        self.assertEqual(payload.get("code"), "DEVICE_TOKEN_UNKNOWN", payload)
        # 非 ASCII token（经 ?token= 传入，URL 编码）：compare_digest 对 str 会抛 TypeError；
        # 必须仍走 401 DEVICE_TOKEN_UNKNOWN，而不是未捕获的 500。
        code, payload = self.call("GET", "/profile?token=" + urllib.parse.quote("令牌-token"))
        self.assertEqual(code, 401, payload)
        self.assertEqual(payload.get("code"), "DEVICE_TOKEN_UNKNOWN", payload)
        code, payload = self.call("GET", "/profile", token=None)
        self.assertEqual(code, 401, payload)
        self.assertNotIn("code", payload)
        # 设备注册免鉴权；/health 也免鉴权
        self.assertEqual(self.call("GET", "/health", token=None)[0], 200)

    def test_07_keepalive_resets_device_context(self):
        """同一条 HTTP/1.1 keep-alive 连接：设备请求之后 admin 请求不能残留设备上下文。"""
        dev = self.register("dev-keepalive-1")
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            conn.request("GET", "/whoami", headers={"Authorization": "Bearer " + dev["deviceToken"]})
            first = conn.getresponse()
            body1 = json.loads(first.read())
            self.assertEqual(body1.get("device"), "dev-keepalive-1")
            self.assertIn("devices/dev-keepalive-1/store", body1.get("store", ""))
            conn.request("GET", "/whoami", headers={"Authorization": "Bearer " + self.token})
            second = conn.getresponse()
            body2 = json.loads(second.read())
            self.assertIsNone(body2.get("device"), "下一请求不能残留上一请求的设备上下文")
            self.assertNotIn("/devices/", body2.get("store", ""))
        finally:
            conn.close()

    def test_08_state_guard_is_device_scoped(self):
        """坏 state 按库隔离：坏 admin 库不影响设备；坏设备库不影响 admin/其它设备。"""
        legacy_state = Path(self.tmp) / "store" / "state.json"
        original = legacy_state.read_bytes()
        self.addCleanup(lambda: legacy_state.write_bytes(original))
        legacy_state.write_bytes(b"{broken json\n")
        code, payload = self.call("GET", "/profile?lite=1", token=self.token)
        self.assertEqual(code, 500, payload)
        self.assertEqual(payload.get("code"), "STATE_CORRUPT", payload)
        code, payload = self.call("POST", "/v1/sync", {"batchId": "x", "answers": [
            {"qid": "q", "issueId": "x", "choice": 1}]}, token=None)
        self.assertEqual(code, 401, payload)
        dev = self.register("dev-guard-1")  # 注册不读 state：默认库坏时仍可用
        self.assertEqual(self.call("GET", "/profile?lite=1", token=dev["deviceToken"])[0], 200)
        legacy_state.write_bytes(original)

        dev_state = Path(self.tmp) / "devices" / "dev-guard-1" / "store" / "state.json"
        dev_original = dev_state.read_bytes()
        self.addCleanup(lambda: dev_state.write_bytes(dev_original))
        dev_state.write_bytes(b"{broken json\n")
        code, payload = self.call("GET", "/profile?lite=1", token=dev["deviceToken"])
        self.assertEqual(code, 500, payload)
        self.assertEqual(payload.get("code"), "STATE_CORRUPT", payload)
        self.assertEqual(self.call("GET", "/whoami", token=dev["deviceToken"])[0], 200)
        self.assertEqual(self.call("GET", "/status", token=dev["deviceToken"])[0], 200)
        self.assertEqual(self.call("GET", "/profile?lite=1", token=self.token)[0], 200,
                         "坏设备库不能影响 admin 库")

    def test_zz_migration(self):
        """legacy → devices/default：admin 仍读同一份进度；备份保留；新设备仍隔离。"""
        asked_before, qid_before = self.answer_one(self.token)
        self.assertGreaterEqual(asked_before, 1)
        # 迁移前 admin 的 /v1/sync 批次账本要一起搬过去（迁移后同 batchId 仍幂等）
        q_sync = _pick_qid({qid_before})
        code, sy = self.call("POST", "/v1/sync", {"batchId": "mig-before-1", "answers": [
            {"qid": q_sync, "issueId": "offline-mig", "choice": 1}]}, token=self.token)
        self.assertEqual(code, 200, sy)
        self.assertEqual(sy.get("accepted"), 1, sy)
        asked_before = self.asked(self.token)
        legacy = Path(self.tmp) / "store"
        self.assertTrue(legacy.exists(), "迁移前 legacy store 应在")
        env = {**os.environ, "SOKO_LEARN_HOME": self.tmp}
        chk = subprocess.run([sys.executable, str(HERE / "migrate_devices.py"), "--check"],
                             capture_output=True, text=True, env=env)
        self.assertEqual(chk.returncode, 0, chk.stdout + chk.stderr)
        self.assertEqual(json.loads(chk.stdout)["state"], "legacy")
        run = subprocess.run([sys.executable, str(HERE / "migrate_devices.py")],
                             capture_output=True, text=True, env=env)
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        out = json.loads(run.stdout)
        self.assertTrue(out["migrated"])
        self.assertFalse(legacy.exists())
        self.assertTrue((Path(self.tmp) / "store.legacy-bak" / "state.json").exists())
        self.assertTrue((Path(self.tmp) / "devices" / "default" / "store" / "state.json").exists())
        # admin token 现在读 default 设备库，进度不丢
        code, who = self.call("GET", "/whoami", token=self.token)
        self.assertEqual(code, 200, who)
        self.assertIn("devices/default/store", who["store"])
        self.assertEqual(self.asked(self.token), asked_before, "迁移后 admin 进度应不变")
        # 迁移前记下的补交批次在 default 库仍幂等（sync-batches.json 一起搬过去）
        code, replay = self.call("POST", "/v1/sync", {"batchId": "mig-before-1", "answers": [
            {"qid": q_sync, "issueId": "offline-mig", "choice": 1}]}, token=self.token)
        self.assertEqual(code, 200, replay)
        self.assertEqual((replay.get("accepted"), replay.get("duplicates")), (0, 1), replay)
        self.assertEqual(self.asked(self.token), asked_before)
        # 新设备仍独立
        c = self.register("dev-after-migrate")
        self.assertEqual(self.asked(c["deviceToken"]), 0)
        # 幂等：再迁移一次直接 ok/already
        again = subprocess.run([sys.executable, str(HERE / "migrate_devices.py")],
                               capture_output=True, text=True, env=env)
        self.assertEqual(again.returncode, 0, again.stdout + again.stderr)
        self.assertTrue(json.loads(again.stdout).get("already"))
        chk2 = subprocess.run([sys.executable, str(HERE / "migrate_devices.py"), "--check"],
                              capture_output=True, text=True, env=env)
        self.assertEqual(chk2.returncode, 0, chk2.stdout + chk2.stderr)
        self.assertEqual(json.loads(chk2.stdout)["state"], "migrated")


class MigrationStatesTest(unittest.TestCase):
    """`migrate_devices.py --check` 的 legacy|migrated|empty|conflict 与 --force/--keep-legacy。"""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.home = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def run_cli(self, *args):
        env = {**os.environ, "SOKO_LEARN_HOME": str(self.home)}
        proc = subprocess.run([sys.executable, str(HERE / "migrate_devices.py"), *args],
                              capture_output=True, text=True, env=env)
        return proc.returncode, json.loads(proc.stdout)

    def make_legacy(self, payload: str = '{"legacy": 1}\n'):
        store = self.home / "store"
        store.mkdir(parents=True, exist_ok=True)
        (store / "state.json").write_text(payload, encoding="utf-8")

    def test_check_states_and_migrate_idempotent(self):
        # empty：home 里什么都没有
        rc, out = self.run_cli("--check")
        self.assertEqual((rc, out["state"], out["ok"]), (0, "empty", True))
        # legacy：只有 home/store
        self.make_legacy()
        rc, out = self.run_cli("--check")
        self.assertEqual((rc, out["state"], out["ok"]), (0, "legacy", True))
        # 迁移：legacy → devices/default/store；备份 store.legacy-bak 保留；原目录搬走
        rc, out = self.run_cli()
        self.assertEqual((rc, out["migrated"], out["backupUsed"]), (0, True, True))
        self.assertEqual((self.home / "devices" / "default" / "store" / "state.json").read_text(encoding="utf-8"),
                         '{"legacy": 1}\n')
        self.assertFalse((self.home / "store").exists())
        self.assertEqual((self.home / "store.legacy-bak" / "state.json").read_text(encoding="utf-8"),
                         '{"legacy": 1}\n')
        rc, out = self.run_cli("--check")
        self.assertEqual((rc, out["state"], out["ok"]), (0, "migrated", True))
        # 幂等：再跑一次 already
        rc, out = self.run_cli()
        self.assertEqual((rc, out["already"], out["migrated"]), (0, True, False))
        # conflict：legacy 与 default 两边都在
        self.make_legacy('{"legacy": 2}\n')
        rc, out = self.run_cli("--check")
        self.assertEqual((rc, out["state"], out["ok"]), (1, "conflict", False))
        # 不带 --force 拒绝覆盖
        rc, out = self.run_cli()
        self.assertEqual(rc, 1)
        self.assertFalse(out["ok"])
        self.assertIn("--force", out["error"])
        self.assertEqual((self.home / "devices" / "default" / "store" / "state.json").read_text(encoding="utf-8"),
                         '{"legacy": 1}\n')
        # --force 覆盖 default 库；旧 legacy 改名备份（旧备份被替换）
        stale_backup = self.home / "store.legacy-bak" / "OLD"
        stale_backup.write_text("old\n", encoding="utf-8")
        rc, out = self.run_cli("--force")
        self.assertEqual((rc, out["migrated"], out["ok"]), (0, True, True))
        self.assertEqual((self.home / "devices" / "default" / "store" / "state.json").read_text(encoding="utf-8"),
                         '{"legacy": 2}\n')
        self.assertFalse((self.home / "store").exists())
        self.assertFalse(stale_backup.exists(), "--force 会用新备份替换旧 store.legacy-bak")
        self.assertEqual((self.home / "store.legacy-bak" / "state.json").read_text(encoding="utf-8"),
                         '{"legacy": 2}\n')
        rc, out = self.run_cli("--check")
        self.assertEqual((rc, out["state"]), (0, "migrated"))

    def test_keep_legacy_copies_and_stays_conflict(self):
        self.make_legacy()
        rc, out = self.run_cli("--keep-legacy")
        self.assertEqual((rc, out["migrated"], out["backupUsed"]), (0, True, False))
        self.assertTrue((self.home / "store" / "state.json").exists(), "--keep-legacy 保留原目录")
        self.assertTrue((self.home / "devices" / "default" / "store" / "state.json").exists())
        rc, out = self.run_cli("--check")
        self.assertEqual((rc, out["state"]), (1, "conflict"))
        # 两边都在时 --force 可收敛到 migrated（覆盖 default 后把 legacy 搬走）
        rc, out = self.run_cli("--force")
        self.assertEqual((rc, out["migrated"]), (0, True))
        self.assertFalse((self.home / "store").exists())
        rc, out = self.run_cli("--check")
        self.assertEqual((rc, out["state"]), (0, "migrated"))

    def test_migrate_empty_home_is_usage_error(self):
        for extra in ((), ("--force",), ("--keep-legacy",)):
            rc, out = self.run_cli(*extra)
            self.assertEqual(rc, 2, extra)
            self.assertFalse(out["ok"], extra)
            self.assertIn("legacy", out["error"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
