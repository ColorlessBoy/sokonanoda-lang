"""学习后端的存储层：路径、原子写、事件 id、锁。

设计见 `docs/notes/learn-backend-split.md`。这一层**不实现任何学习语义**：
投影仍由 `courses/set-theory/knowledge/engine.py` 负责，这里只保证
「事件只追加、状态原子替换、同一时刻只有一个写者」。
"""

from __future__ import annotations

import contextlib
import fcntl
import hashlib
import json
import os
import re
import tempfile
import threading
from pathlib import Path

SCHEMA_STORE = "soko.learn.store/1"
SCHEMA_EVENT = "soko.learn.event/1"
SCHEMA_MANIFEST = "soko.learn.import/1"


def home() -> Path:
    """数据根目录；`SOKO_LEARN_HOME` 可整体搬走（测试也用它）。"""
    return Path(os.environ.get("SOKO_LEARN_HOME") or "~/.soko-learn").expanduser()


def store_dir() -> Path:
    """数据目录（#6 多设备）：设备令牌 → `home/devices/<id>/store`；否则 legacy `home/store`。

    admin token 在迁移后（`devices/default/store` 存在）走 default 设备库；
    没迁移过/没注册过设备时行为与旧版完全一致 ⇒ 既有测试与旧库零改动兼容。
    """
    dev = current_device()
    if dev and dev != "default":
        return devices_root() / dev / "store"
    # 默认上下文（admin token / 未注册设备）：迁移过（devices/default/store 存在）就读 default 库，
    # 否则保持 legacy home/store（旧库/旧测试零改动兼容）。
    migrated = device_store_dir("default")
    if migrated.exists():
        return migrated
    return home() / "store"


# 当前请求的设备上下文（thread-local：server 每个请求开头 use_device(None) 重置；
# HTTP/1.1 keep-alive 会复用线程，不能只在认证时设一次）。
_device_ctx = threading.local()
DEVICE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$")


def current_device() -> str | None:
    return getattr(_device_ctx, "device", None)


def use_device(device_id: str | None) -> str | None:
    """设置当前设备（返回旧值，便于调用方恢复）；`None` = 默认/legacy 上下文。"""
    prev = current_device()
    _device_ctx.device = device_id or None
    return prev


def valid_device_id(device_id) -> bool:
    return isinstance(device_id, str) and bool(DEVICE_ID_RE.fullmatch(device_id))


def devices_root() -> Path:
    return home() / "devices"


def device_home(device_id: str) -> Path:
    return devices_root() / device_id


def device_store_dir(device_id: str) -> Path:
    return device_home(device_id) / "store"


def state_path() -> Path:
    return store_dir() / "state.json"


def events_path() -> Path:
    return store_dir() / "events.jsonl"


def notes_dir() -> Path:
    return store_dir() / "notes"


def manifest_path() -> Path:
    return store_dir() / "import-manifest.json"


def runtime_path() -> Path:
    return home() / "runtime.json"


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def read_json(path: Path, default=None):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, ValueError):
        return default


def atomic_write_bytes(path: Path, data: bytes) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise


def atomic_write_json(path: Path, obj) -> None:
    atomic_write_bytes(path, (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))


def event_id(kind: str, data: dict) -> str:
    """稳定 id：同一个事实重复导入得到同一个 id ⇒ 天然幂等。"""
    material = "\u0001".join(
        str(data.get(key, "")) for key in ("qid", "at", "choice", "score", "text")
    )
    raw = "%s\u0001%s" % (kind, material)
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]


def make_event(kind: str, data: dict, schema: str = SCHEMA_EVENT) -> dict:
    event = {"schema": schema, "kind": kind, "id": event_id(kind, data), "data": data}
    if data.get("at"):
        event["at"] = data["at"]
    return event


def read_events(path: Path | None = None) -> list[dict]:
    path = Path(path or events_path())
    out: list[dict] = []
    if not path.exists():
        return out
    for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        line = line.strip()
        if not line:
            continue
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            raise ValueError("%s:%d 不是合法 JSON（事件流只追加，损坏需要人工修）" % (path, lineno))
        if not isinstance(event, dict) or not event.get("id"):
            raise ValueError("%s:%d 缺 id（不是本层的元素）" % (path, lineno))
        out.append(event)
    return out


def append_events(events: list[dict], path: Path | None = None) -> int:
    """按 id 去重后追加；返回新增条数。调用方负责持锁。"""
    path = Path(path or events_path())
    existing = {event["id"] for event in read_events(path)}
    fresh = []
    for event in events:
        if event["id"] in existing:
            continue
        existing.add(event["id"])
        fresh.append(event)
    if not fresh:
        return 0
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = "".join(json.dumps(event, ensure_ascii=False, sort_keys=True) + "\n" for event in fresh)
    with open(path, "a", encoding="utf-8") as fh:
        fh.write(payload)
        fh.flush()
        os.fsync(fh.fileno())
    return len(fresh)


@contextlib.contextmanager
def locked(name: str = "store"):
    """跨进程互斥（同一台机器内）。只保护本层的写，不保护别的写者。"""
    lock_path = home() / (".%s.lock" % name)
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with open(lock_path, "a+") as fh:
        fcntl.flock(fh.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
