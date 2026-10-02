"""Одноразовый ремонтный скрипт: догоняет миграции 6–11 в прод-БД todo.db.
Временное решение до появления tools/db-migrate (см. ADR-0008); реестр версий
дублирует src-tauri/src/db.rs — при добавлении миграций не расширять, а заменить.
"""

import os
import sqlite3
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

db = os.environ.get("CHRONOS_DB_PATH") or os.path.expandvars(
    r"%APPDATA%\com.kanbantodo.app\todo.db"
)

# Read migration SQL files from chronosmanager packages/db-schema (ADR-0008)
migrations_dir = str(
    Path(__file__).resolve().parents[1] / "packages" / "db-schema" / "migrations"
)
migration_files = {
    6: "0006_columns_kind_blocked.sql",
    7: "0007_columns_kind_ready.sql",
    8: "0008_canonical_column_names.sql",
    9: "0009_boards_archive_group.sql",
    10: "0010_performance_indexes.sql",
    11: "0011_drop_updated_at_triggers.sql",
}

con = sqlite3.connect(db)
con.row_factory = sqlite3.Row

# Get already applied sqlx migrations
applied = {r["version"] for r in con.execute("SELECT version FROM _sqlx_migrations")}
print(f"Already applied via sqlx: {sorted(applied)}")

# Apply missing migrations 6-11
for version, fname in sorted(migration_files.items()):
    if version in applied:
        print(f"  [{version}] {fname} — already applied, skipping")
        continue

    sql_path = os.path.join(migrations_dir, fname)
    sql = Path(sql_path).read_text(encoding="utf-8")

    print(f"\n[{version}] Applying {fname}...")
    try:
        con.executescript(sql)
        con.execute(
            "INSERT INTO _sqlx_migrations (version, description, installed_on, success, checksum, execution_time) VALUES (?, ?, datetime('now'), 1, '', 0)",
            (version, fname),
        )
        con.commit()
        print(f"  [OK] Migration {version} applied")
    except sqlite3.Error as e:
        print(f"  [ERROR] Migration {version} failed: {e}")
        con.rollback()

print(
    f"\nFinal applied: {sorted(r['version'] for r in con.execute('SELECT version FROM _sqlx_migrations'))}"
)
print(f"Boards in DB: {con.execute('SELECT count(*) FROM boards').fetchone()[0]}")
con.close()
