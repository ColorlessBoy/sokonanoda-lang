#!/usr/bin/env python3
"""内容快照：给「引擎代码 + 课程数据」一个确定性版本号。

问题背景（2026-12-09）：learn backend 的 worker 是常驻进程，把 `engine.py` /
`learning_path.py` 和题库缓存在内存里；预检与插件却每次新起进程读磁盘。两边
一旦漂移，预检算出的「下一题」与实际发出的题就对不上。`--qid` 修掉了这一例，
但同类问题还会以「后端在发旧题库、旧顺序规则」的形式出现。

所以给两边同一个可校验的 **snapshot id**：

    snapshot = sha256( code 文件内容 + data 文件内容 )[:12]

- code：`engine.py` / `learning_path.py`
- data：knowledge/data 下的题库与配置（questions / knowledge-points / params /
  cards / lessons / code-exercises / lemmas / glossary）
- id 只由内容决定（不掺时间/路径），同样的内容永远同一串；任何一边改了内容就变。
- 附带 `counts`（题数/单元数），用于人读的「1844 vs 1867」这类对照。

消费方：worker 启动/重载时算一次并对外报告；预检算磁盘版；插件比对两者，
    不一致时给一行可执行的警告（重启 backend），而不是让它静默降级。
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
KNOWLEDGE = REPO / "courses" / "set-theory" / "knowledge"
DATA_DIR = KNOWLEDGE / "data"

CODE_FILES = ("engine.py", "learning_path.py")
DATA_FILES = (
    "questions.json",
    "knowledge-points.json",
    "params.json",
    "cards.json",
    "lessons.json",
    "code-exercises.json",
    "lemmas.json",
    "glossary.json",
)


def _file_hash(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _group_id(files: dict[str, str]) -> str:
    canonical = json.dumps(files, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:12]


def _read_counts() -> dict:
    counts = {"questions": None, "units": None}
    try:
        questions = json.loads((DATA_DIR / "questions.json").read_text(encoding="utf-8"))
        counts["questions"] = len(questions.get("questions") or [])
    except Exception:
        pass
    try:
        import engine  # noqa: F401  (import here so callers do not need sys.path setup)

        counts["units"] = None
        course = KNOWLEDGE.parent / "course.json"
        if course.exists():
            payload = json.loads(course.read_text(encoding="utf-8"))
            units = 0
            for volume in payload.get("volumes") or []:
                for chapter in volume.get("chapters") or []:
                    units += len(chapter.get("units") or [])
            counts["units"] = units
    except Exception:
        pass
    return counts


def snapshot() -> dict:
    """Disk version of the content snapshot (deterministic, no timestamps)."""
    code: dict[str, str] = {}
    for name in CODE_FILES:
        path = KNOWLEDGE / name
        code[name] = _file_hash(path) if path.exists() else "missing"
    data: dict[str, str] = {}
    for name in DATA_FILES:
        path = DATA_DIR / name
        data[name] = _file_hash(path) if path.exists() else "missing"
    code_id = _group_id(code)
    data_id = _group_id(data)
    combined = _group_id({"code": code_id, "data": data_id})
    return {
        "id": combined,
        "code": {"id": code_id, "files": code},
        "data": {"id": data_id, "files": data, "counts": _read_counts()},
    }


def data_stamp() -> dict[str, list[int]]:
    """Cheap change detector for the data dir: name → [mtime_ns, size]."""
    stamp: dict[str, list[int]] = {}
    for name in DATA_FILES:
        path = DATA_DIR / name
        try:
            stat = path.stat()
            stamp[name] = [stat.st_mtime_ns, stat.st_size]
        except OSError:
            stamp[name] = [0, 0]
    return stamp


def code_stamp() -> dict[str, list[int]]:
    stamp: dict[str, list[int]] = {}
    for name in CODE_FILES:
        path = KNOWLEDGE / name
        try:
            stat = path.stat()
            stamp[name] = [stat.st_mtime_ns, stat.st_size]
        except OSError:
            stamp[name] = [0, 0]
    return stamp


if __name__ == "__main__":
    print(json.dumps(snapshot(), ensure_ascii=False, indent=1))
