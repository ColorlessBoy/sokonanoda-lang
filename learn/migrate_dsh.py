#!/usr/bin/env python3
"""把 DSH 插件已有的学习记录**只读**迁移到 `~/.soko-learn/store/`。

- 只读源文件：迁移前后各算一次 sha256，必须相同；
- `state.json` / `notes/*.json` 按字节复制（不解释、不重算）；
- `history` / `skipped` 抽成事件流，按 id 去重 ⇒ 重复运行是幂等的；
- 默认**不覆盖**已存在且不同的新库；确实要覆盖用 `--force`；
- `--check` 只核对，不写。

退出码：0 成功 / 1 核对失败 / 2 用法或环境错误。
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import store  # noqa: E402

DSH_STATE = "~/.dsh/state/sokonanoda-dsh/quiz/default.json"
DSH_NOTES = "~/.dsh/state/sokonanoda-dsh/notes/set-theory.json"


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def events_from_state(state: dict) -> list[dict]:
    events: list[dict] = []
    for entry in state.get("history") or []:
        if not isinstance(entry, dict) or not entry.get("qid"):
            continue
        data = {
            "qid": entry.get("qid"),
            "at": entry.get("at"),
            "kind": entry.get("kind") or "choice",
            "choice": entry.get("choice"),
            "text": entry.get("text"),
            "score": entry.get("score"),
            "correct": entry.get("correct"),
            "decision": entry.get("decision"),
            "elapsed_ms": entry.get("elapsed_ms"),
            "tags": entry.get("_tags") or [],
        }
        events.append(store.make_event("answer", {k: v for k, v in data.items() if v is not None}))
    for qid in state.get("skipped") or []:
        if qid:
            events.append(store.make_event("skip", {"qid": str(qid)}))
    return events


def copy_exact(src: Path, dest: Path, force: bool) -> dict:
    src_bytes = src.read_bytes()
    if dest.exists() and dest.read_bytes() != src_bytes and not force:
        raise SystemExit(
            "拒绝覆盖：%s 已存在且与源不同（确认要覆盖就加 --force）" % dest
        )
    store.atomic_write_bytes(dest, src_bytes)
    return {"path": str(dest), "sha256": store.sha256_bytes(src_bytes), "bytes": len(src_bytes)}


def summarize(state: dict) -> dict:
    history = state.get("history") or []
    return {
        "answers": len(history),
        "correct": sum(1 for entry in history if entry.get("correct") is True),
        "wrong_qids": len(state.get("wrong") or {}),
        "theta_tags": len(state.get("theta") or {}),
        "kp_probes": len(state.get("probes") or {}),
        "skipped": len(state.get("skipped") or []),
        "cards_shown": len(state.get("cards_shown") or {}),
        "taught": len(state.get("taught") or {}),
        "code_done": len(state.get("code_done") or {}),
        "issued_qid": state.get("issued_qid"),
        "last_at": (history[-1].get("at") if history else None),
    }


def check(args) -> int:
    src = Path(os.path.expanduser(args.source))
    if not src.exists():
        print(json.dumps({"ok": False, "error": "源不存在：%s" % src}, ensure_ascii=False))
        return 2
    state = store.read_json(src, {}) or {}
    problems: list[str] = []

    dest_state = store.state_path()
    if not dest_state.exists():
        problems.append("新库没有 state.json")
    elif dest_state.read_bytes() != src.read_bytes():
        problems.append("state.json 与源文件不一致")

    manifest = store.read_json(store.manifest_path(), {}) or {}
    events = store.read_events()
    ids = [event.get("id") for event in events]
    if len(ids) != len(set(ids)):
        problems.append("事件流有重复 id")

    expected = summarize(state)
    got = (manifest.get("counts") or {})
    for key in ("answers", "skipped"):
        if expected.get(key) != got.get(key):
            problems.append("%s 计数不一致：源 %s / manifest %s" % (key, expected.get(key), got.get(key)))
    if expected["answers"] != sum(1 for event in events if event.get("kind") == "answer"):
        problems.append("answer 事件数与源 history 不一致")

    if not manifest:
        problems.append("缺 import-manifest.json")

    result = {"ok": not problems, "problems": problems, "source": expected,
              "events": {"total": len(events),
                         "answer": sum(1 for e in events if e.get("kind") == "answer"),
                         "skip": sum(1 for e in events if e.get("kind") == "skip")},
              "manifest": manifest.get("importedAt")}
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if not problems else 1


def run(args) -> int:
    src = Path(os.path.expanduser(args.source))
    notes = Path(os.path.expanduser(args.notes))
    if not src.exists():
        print(json.dumps({"ok": False, "error": "源不存在：%s" % src}, ensure_ascii=False))
        return 2

    sha_before = store.sha256_file(src)
    mtime_before = src.stat().st_mtime
    raw = src.read_bytes()
    state = json.loads(raw.decode("utf-8"))
    events = events_from_state(state)
    summary = summarize(state)

    if args.dry_run:
        print(json.dumps({"ok": True, "dryRun": True, "source": str(src),
                          "sourceSha256": sha_before, "wouldImport": summary,
                          "events": len(events), "home": str(store.home())},
                         ensure_ascii=False, indent=2))
        return 0

    with store.locked("import"):
        added = store.append_events(events)
        if args.incremental:
            state_info = {"skipped": "incremental 模式不覆盖 state.json"}
        else:
            state_info = copy_exact(src, store.state_path(), args.force)
        notes_info = None
        if notes.exists():
            notes_info = copy_exact(notes, store.notes_dir() / notes.name, args.force)

        manifest = store.read_json(store.manifest_path(), {}) or {}
        manifest.update({
            "schema": store.SCHEMA_MANIFEST,
            "store": store.SCHEMA_STORE,
            "source": {"path": str(src), "sha256": sha_before, "mtime": mtime_before},
            "importedAt": now_iso(),
            "mode": "incremental" if args.incremental else "snapshot",
            "counts": {"answers": summary["answers"], "skipped": summary["skipped"],
                       "events": len(events)},
            "state": state_info,
            "notes": notes_info,
        })
        store.atomic_write_json(store.manifest_path(), manifest)

    sha_after = store.sha256_file(src)
    ok = sha_after == sha_before
    result = {
        "ok": ok,
        "source": str(src),
        "sourceSha256Before": sha_before,
        "sourceSha256After": sha_after,
        "sourceUnchanged": ok,
        "imported": summary,
        "events": {"total": len(events), "added": added},
        "store": str(store.store_dir()),
        "state": state_info,
        "notes": notes_info,
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if ok else 1


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="DSH 学习记录 → 新学习后端（只读迁移）")
    parser.add_argument("--source", default=DSH_STATE, help="DSH quiz state（只读）")
    parser.add_argument("--notes", default=DSH_NOTES, help="DSH 笔记账本（只读）")
    parser.add_argument("--incremental", action="store_true",
                        help="只追加新事件，不覆盖 state/notes（DSH 继续使用时的增量摄取）")
    parser.add_argument("--force", action="store_true", help="允许覆盖已存在且不同的新库文件")
    parser.add_argument("--dry-run", action="store_true", help="只报告将导入什么")
    parser.add_argument("--check", action="store_true", help="只核对，不写")
    args = parser.parse_args(argv)
    return check(args) if args.check else run(args)


if __name__ == "__main__":
    raise SystemExit(main())
