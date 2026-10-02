"""Одноразовый ремонтный скрипт: регистрирует миграции 6 и 9 как применённые
(колонки уже созданы Python-шимом). Временное решение до tools/db-migrate
(см. ADR-0008).
"""

import os
import sqlite3
import sys

sys.stdout.reconfigure(encoding="utf-8")

db = os.environ.get("CHRONOS_DB_PATH") or os.path.expandvars(
    r"%APPDATA%\com.kanbantodo.app\todo.db"
)
con = sqlite3.connect(db)

# Migrations 6 and 9 failed because columns already exist (added by Python shim).
# Just register them as successfully applied so Tauri's sqlx won't try to re-run them.
for version, desc in [
    (6, "0006_columns_kind_blocked.sql"),
    (9, "0009_boards_archive_group.sql"),
]:
    existing = con.execute(
        "SELECT version FROM _sqlx_migrations WHERE version = ?", (version,)
    ).fetchone()
    if not existing:
        con.execute(
            "INSERT INTO _sqlx_migrations (version, description, installed_on, success, checksum, execution_time) VALUES (?, ?, datetime('now'), 1, '', 0)",
            (version, desc),
        )
        print(f"Registered migration {version} as applied")
    else:
        print(f"Migration {version} already registered")

con.commit()

applied = sorted(r[0] for r in con.execute("SELECT version FROM _sqlx_migrations"))
print(f"All applied migrations: {applied}")
print(f"Boards in DB: {con.execute('SELECT count(*) FROM boards').fetchone()[0]}")
con.close()

# Sync to chronosmanager legacy path if present
import shutil

backup = os.path.expandvars(r"%APPDATA%\chronosmanager\todo.db")
if os.path.exists(os.path.dirname(backup)):
    shutil.copy2(db, backup)
    print(f"Synced to {backup}")
