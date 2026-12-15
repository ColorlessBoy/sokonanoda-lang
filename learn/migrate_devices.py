#!/usr/bin/env python3
"""把 legacy 单库迁到多设备布局的 default 设备。

legacy：`$SOKO_LEARN_HOME/store/`（单用户，admin token 用）
多设备：`$SOKO_LEARN_HOME/devices/<deviceId>/store/`；admin token 迁移后读 default 设备库。
数据布局与接口契约见 `learn/contracts/learn-api.v1.1.json`。

本脚本只搬目录、不改 state 内容：
  - legacy `store/` → 复制到 `devices/default/store/`，原目录改名为 `store.legacy-bak/` 留备份；
  - 幂等：已迁移（default 库存在且 legacy 不在）再跑直接报 ok；
  - `--check` 只核对；`--force` 覆盖已存在的 default 库；`--keep-legacy` 保留原目录（复制不搬）。

用法：
  python3 learn/migrate_devices.py                 # 迁移（默认保留 backup）
  python3 learn/migrate_devices.py --check         # 只核对：legacy|migrated|empty|conflict
  python3 learn/migrate_devices.py --force         # 覆盖已存在的 default 库
  python3 learn/migrate_devices.py --keep-legacy   # 复制不搬（保留原 store/）
退出码：0 成功/已迁移 · 1 冲突 · 2 前置缺失（--check 的 conflict 也返回 1）
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import store  # noqa: E402


def plan() -> dict:
    legacy = store.home() / "store"
    dest = store.device_store_dir("default")
    backup = store.home() / "store.legacy-bak"
    return {"home": str(store.home()), "legacy": str(legacy), "dest": str(dest),
            "backup": str(backup), "legacyExists": legacy.exists(), "destExists": dest.exists()}


def migrate(force: bool = False, keep_legacy: bool = False) -> tuple[int, dict]:
    p = plan()
    legacy = Path(p["legacy"])
    dest = Path(p["dest"])
    backup = Path(p["backup"])
    if not legacy.exists():
        if dest.exists():
            return 0, {**p, "ok": True, "already": True, "migrated": False}
        return 2, {**p, "ok": False, "error": "没有 legacy store（home/store 不存在）"}
    if dest.exists() and not force:
        return 1, {**p, "ok": False, "error": "default 设备库已存在（要覆盖用 --force）"}
    if dest.exists():
        shutil.rmtree(dest)
    shutil.copytree(legacy, dest)
    if not keep_legacy:
        if backup.exists():
            shutil.rmtree(backup)
        legacy.rename(backup)
    files = sum(1 for _ in dest.rglob("*") if _.is_file())
    return 0, {**p, "ok": True, "migrated": True, "files": files,
               "backupUsed": (not keep_legacy and backup.exists())}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--keep-legacy", action="store_true")
    args = ap.parse_args()
    if args.check:
        p = plan()
        if p["legacyExists"] and p["destExists"]:
            state, ok = "conflict", False  # 两边都在：需要人工确认（--force 覆盖 / 删备份）
        elif p["destExists"]:
            state, ok = "migrated", True
        elif p["legacyExists"]:
            state, ok = "legacy", True     # 未迁移但健康
        else:
            state, ok = "empty", True
        out = {**p, "ok": ok, "check": True, "state": state}
        print(json.dumps(out, ensure_ascii=False))
        return 0 if ok else 1
    rc, out = migrate(force=args.force, keep_legacy=args.keep_legacy)
    print(json.dumps(out, ensure_ascii=False))
    return rc


if __name__ == "__main__":
    sys.exit(main())
