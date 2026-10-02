"""Одноразовый ремонтный скрипт: пересоздаёт _sqlx_migrations с корректными
SHA-384-чексуммами всех миграций. Временное решение до tools/db-migrate
(см. ADR-0008); список версий дублирует src-tauri/src/db.rs.
"""

import hashlib
import os
import sqlite3
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

migrations_dir = str(
    Path(__file__).resolve().parents[1] / "packages" / "db-schema" / "migrations"
)
db = os.environ.get("CHRONOS_DB_PATH") or os.path.expandvars(
    r"%APPDATA%\com.kanbantodo.app\todo.db"
)


def sqlx_checksum(sql: str) -> bytes:
    """
    sqlx computes SHA-384 of the UTF-8 encoded SQL string.
    Returns the 48-byte digest stored as a BLOB.
    """
    return hashlib.sha384(sql.encode("utf-8")).digest()


# All 11 migrations, matching db.rs exactly
migrations = [
    (1, "core kanban: boards, columns, tasks", "0001_core_kanban.sql"),
    (2, "labels and task_labels", "0002_labels.sql"),
    (3, "subtasks", "0003_subtasks.sql"),
    (4, "calendars and calendar_events", "0004_calendar.sql"),
    (5, "templates", "0005_templates.sql"),
    (
        6,
        "column kinds (todo/in_progress/blocked/done) + seed Blocked",
        "0006_columns_kind_blocked.sql",
    ),
    (
        7,
        "column kind ready + seed Ready (модель Hermes, ADR-0006)",
        "0007_columns_kind_ready.sql",
    ),
    (
        8,
        "canonical English names for default kind columns (ADR-0006)",
        "0008_canonical_column_names.sql",
    ),
    (
        9,
        "board archive + board groups (sidebar АКТИВ/АРХИВ, кластеризация)",
        "0009_boards_archive_group.sql",
    ),
    (
        10,
        "performance indexes for snapshot queries (deleted_at+position и др.)",
        "0010_performance_indexes.sql",
    ),
    (
        11,
        "drop tasks/boards updated_at triggers (bump перенесён в UPDATE)",
        "0011_drop_updated_at_triggers.sql",
    ),
]

con = sqlite3.connect(db)

# Drop and recreate _sqlx_migrations with correct checksums
print("Updating _sqlx_migrations with correct checksums...")
con.execute("DELETE FROM _sqlx_migrations")

for version, description, fname in migrations:
    sql_path = os.path.join(migrations_dir, fname)
    sql_content = Path(sql_path).read_text(encoding="utf-8")
    checksum = sqlx_checksum(sql_content)
    print(f"  [{version}] {fname}: sha384={checksum.hex()[:16]}...")
    con.execute(
        """INSERT INTO _sqlx_migrations 
           (version, description, installed_on, success, checksum, execution_time) 
           VALUES (?, ?, datetime('now'), 1, ?, 0)""",
        (version, description, checksum),
    )

con.commit()
print(f"\nRegistered {len(migrations)} migrations with correct checksums")
print(f"Boards in DB: {con.execute('SELECT count(*) FROM boards').fetchone()[0]}")
con.close()

# Sync to chronosmanager legacy path if present
import shutil

cm = os.path.expandvars(r"%APPDATA%\chronosmanager\todo.db")
if os.path.exists(os.path.dirname(cm)):
    shutil.copy2(db, cm)
    print(f"Synced to chronosmanager: {cm}")
