#!/usr/bin/env python3
"""Разовый бэкап локальной SQLite-БД Chronosmanager (JSON-снапшот + копия .db).

Перенесён из ветки fix/rls-security-perf при консолидации репозитория
на единственный main (2026-10-01). Использование:

    python ops/backup/backup.py

Пишет в <repo>/backups/ (каталог в .gitignore — бэкапы в git не коммитить).
"""

import datetime
import json
import os
import sqlite3

db_paths = [
    os.path.expanduser("~/.config/chronosmanager/todo.db"),
    os.path.expanduser("~/.config/com.kanbantodo.app/todo.db"),
]

backup_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "backups"))
os.makedirs(backup_dir, exist_ok=True)
timestamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d_%H-%M-%S")


def default_converter(o):
    if isinstance(o, bytes):
        return o.hex()
    raise TypeError(f"Object of type {o.__class__.__name__} is not JSON serializable")


created_files = []

for db_path in db_paths:
    if os.path.exists(db_path):
        try:
            conn = sqlite3.connect(db_path)
            conn.row_factory = sqlite3.Row
            cursor = conn.cursor()

            tables = [
                row[0]
                for row in cursor.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            ]
            snapshot = {
                "version": 1,
                "exportedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                "source": db_path,
            }

            for t in tables:
                rows = cursor.execute(f"SELECT * FROM {t}").fetchall()
                snapshot[t] = [dict(r) for r in rows]

            dbname = os.path.basename(os.path.dirname(db_path))
            json_file = os.path.join(backup_dir, f"backup_{dbname}_{timestamp}.json")
            db_file = os.path.join(backup_dir, f"backup_{dbname}_{timestamp}.db")

            with open(json_file, "w", encoding="utf-8") as f:
                json.dump(
                    snapshot, f, ensure_ascii=False, indent=2, default=default_converter
                )

            with open(db_path, "rb") as f_in, open(db_file, "wb") as f_out:
                f_out.write(f_in.read())

            created_files.append(json_file)
            created_files.append(db_file)
            print(f"✓ Backup created for {db_path}:")
            print(f"  JSON: {json_file}")
            print(f"  DB:   {db_file}")
        except (sqlite3.Error, OSError) as e:
            print(f"✕ Failed to backup {db_path}: {e}")

if not created_files:
    print("No database files found to backup.")
