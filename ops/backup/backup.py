#!/usr/bin/env python3
"""Ротация и создание бэкапов SQLite БД перед миграциями с проверкой целостности (PRAGMA integrity_check).

Использование:
    python ops/backup/backup.py [--rotate-keep 10] [--db-path path/to/todo.db]
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import sqlite3
import sys
from pathlib import Path


def perform_integrity_check(db_path: str) -> bool:
    try:
        with sqlite3.connect(db_path) as conn:
            cur = conn.cursor()
            res = cur.execute("PRAGMA integrity_check").fetchall()
            return len(res) == 1 and res[0][0] == "ok"
    except (sqlite3.Error, OSError) as e:
        print(f"✕ Integrity check failed on {db_path}: {e}", file=sys.stderr)
        return False


def rotate_backups(backup_dir: Path, max_keep: int = 10) -> list[Path]:
    deleted = []
    for pattern in ("backup_*.db", "backup_*.json"):
        files = sorted(backup_dir.glob(pattern), key=lambda p: p.stat().st_mtime, reverse=True)
        if len(files) > max_keep:
            for old_f in files[max_keep:]:
                old_f.unlink(missing_ok=True)
                deleted.append(old_f)
    return deleted


def create_snapshot(db_path: str, backup_dir: Path, max_keep: int = 10) -> tuple[Path, Path] | None:
    if not os.path.exists(db_path):
        return None

    if not perform_integrity_check(db_path):
        raise RuntimeError(f"Database integrity check failed for {db_path}; snapshot aborted")

    backup_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d_%H%M%S")
    dbname = Path(db_path).stem

    db_target = backup_dir / f"backup_{dbname}_{ts}.db"
    json_target = backup_dir / f"backup_{dbname}_{ts}.json"

    # 1. Бинарная копия через sqlite backup API, а не copy файла:
    # при WAL закоммиченные данные могут лежать в -wal, и файловая копия
    # main-файла их теряет. backup API читает согласованный снимок БД.
    src_conn = sqlite3.connect(db_path)
    dst_conn = sqlite3.connect(db_target)
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()

    if not perform_integrity_check(str(db_target)):
        db_target.unlink(missing_ok=True)
        raise RuntimeError(f"Snapshot integrity check failed for {db_target}")

    # 2. JSON-дамп
    with sqlite3.connect(db_path) as conn:
        conn.row_factory = sqlite3.Row
        cur = conn.cursor()
        tables = [r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()]
        snapshot = {
            "version": 1,
            "exportedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "source": str(db_path),
            "tables": {},
        }
        for t in tables:
            rows = cur.execute(f"SELECT * FROM {t}").fetchall()  # nosec: S608
            snapshot["tables"][t] = [dict(r) for r in rows]

    json_target.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2, default=str), encoding="utf-8")

    # Ротация
    rotate_backups(backup_dir, max_keep=max_keep)

    return db_target, json_target


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Chronosmanager SQLite Backup & Integrity Snapshots")
    parser.add_argument("--db-path", type=str, default=None, help="Database file path")
    parser.add_argument("--backup-dir", type=str, default=None, help="Backup destination directory")
    parser.add_argument("--rotate-keep", type=int, default=10, help="Maximum number of snapshots to keep")
    parser.add_argument("--check-only", action="store_true", help="Only run PRAGMA integrity_check")

    args = parser.parse_args(argv)

    db_path = args.db_path or os.environ.get("CHRONOS_DB_PATH") or os.path.expandvars(r"%APPDATA%\com.kanbantodo.app\todo.db")
    if not os.path.exists(db_path):
        db_path = os.path.expanduser("~/.config/com.kanbantodo.app/todo.db")

    if args.check_only:
        ok = perform_integrity_check(db_path)
        print(f"Integrity check for {db_path}: {'OK' if ok else 'FAIL'}")
        return 0 if ok else 1

    b_dir = Path(args.backup_dir) if args.backup_dir else Path(os.environ.get("APPDATA", "~/.config")) / "com.kanbantodo.app" / "backups"
    res = create_snapshot(db_path, b_dir, max_keep=args.rotate_keep)
    if res:
        print(f"✓ Backup created successfully:\n  DB:   {res[0]}\n  JSON: {res[1]}")
        return 0
    else:
        print(f"✕ Database not found at {db_path}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
