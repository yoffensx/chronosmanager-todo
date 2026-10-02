"""Одноразовый диагностический скрипт: дамп _sqlx_migrations/schema_migrations.
Временное решение до появления tools/db-migrate (см. ADR-0008).
"""

import os
import sqlite3
import sys

sys.stdout.reconfigure(encoding="utf-8")

db = os.environ.get("CHRONOS_DB_PATH") or os.path.expandvars(
    r"%APPDATA%\com.kanbantodo.app\todo.db"
)
con = sqlite3.connect(db)
tables = [
    r[0]
    for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
]
print("All tables:", tables)

if "_sqlx_migrations" in tables:
    migs = con.execute(
        "SELECT version, description, success FROM _sqlx_migrations ORDER BY version"
    ).fetchall()
    print("_sqlx_migrations:")
    for m in migs:
        print(" ", m)
else:
    print(
        "WARNING: No _sqlx_migrations table - Tauri plugin migrations NOT applied yet!"
    )

if "schema_migrations" in tables:
    migs2 = con.execute(
        "SELECT version, description FROM schema_migrations ORDER BY version"
    ).fetchall()
    print("schema_migrations (Python side):")
    for m in migs2:
        print(" ", m)

# Check board count
board_count = con.execute("SELECT count(*) FROM boards").fetchone()[0]
print(f"Boards in DB: {board_count}")
con.close()
