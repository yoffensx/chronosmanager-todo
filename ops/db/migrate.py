#!/usr/bin/env python3
"""db-migrate — применение миграций chronos к SQLite-БД (замена одноразовых скриптов).

SSOT миграций: packages/db-schema (migrations/ + manifest.json — ADR-0008/0012).
Реестр (описания + чексуммы) читается из manifest.json. Регистрация совместима
с sqlx (_sqlx_migrations: SHA-384 чексумма SQL-текста), чтобы Tauri не перечитывал
миграции повторно.

Субкоманды:
  status   — (read-only) какие миграции применены (_sqlx_migrations), какие ожидают
  verify   — (read-only) сверка чексумм применённых миграций с файлами SSOT
  apply    — применить ожидающие миграции (каждая — одна транзакция) и зарегистрировать

Примеры:
  python tools/db-migrate.py status
  python tools/db-migrate.py verify --db "%APPDATA%\\com.kanbantodo.app\\todo.db"
  python tools/db-migrate.py apply
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sqlite3
import sys
from pathlib import Path

# Windows-runners (cp1252) падают на кириллице в выводе — форсируем UTF-8
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")

REPO = Path(__file__).resolve().parents[2]
DEFAULT_MIGRATIONS = REPO / "packages" / "db-schema" / "migrations"
MANIFEST = REPO / "packages" / "db-schema" / "manifest.json"
DEFAULT_DB = os.environ.get("CHRONOS_DB_PATH") or os.path.expandvars(
    r"%APPDATA%\com.kanbantodo.app\todo.db"
)


def sqlx_checksum(sql: str) -> bytes:
    """Чексумма sqlx: SHA-384 UTF-8 SQL-текста (48-байтный digest)."""
    return hashlib.sha384(sql.encode("utf-8")).digest()


def load_manifest() -> list[dict]:
    """SSOT-реестр миграций из packages/db-schema/manifest.json (ADR-0012)."""
    return json.loads(MANIFEST.read_text(encoding="utf-8"))["migrations"]


def list_migration_files(migrations_dir: Path) -> list[tuple[int, str, Path]]:
    files = sorted(p for p in migrations_dir.glob("*.sql"))
    out = []
    for i, path in enumerate(files, start=1):
        out.append((i, path.name, path))
    return out


def open_ro(db: str) -> sqlite3.Connection:
    return sqlite3.connect(f"file:{db}?mode=ro", uri=True)


def applied_versions(con: sqlite3.Connection) -> dict[int, bytes | None]:
    tables = {
        r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    if "_sqlx_migrations" not in tables:
        return {}
    out: dict[int, bytes | None] = {}
    for row in con.execute("SELECT version, checksum FROM _sqlx_migrations"):
        out[int(row[0])] = bytes(row[1]) if row[1] is not None else None
    return out


def cmd_status(args: argparse.Namespace) -> int:
    migrations = list_migration_files(Path(args.migrations_dir))
    with open_ro(args.db) as con:
        try:
            applied = applied_versions(con)
        finally:
            con.close()
    for version, fname, _ in migrations:
        mark = "applied" if version in applied else "pending"
        print(f"  [{version:04d}] {fname}: {mark}")
    extra = sorted(set(applied) - {v for v, _, _ in migrations})
    if extra:
        print(f"  !! версии вне SSOT: {extra}")
    return 0


def cmd_verify(args: argparse.Namespace) -> int:
    migrations = list_migration_files(Path(args.migrations_dir))
    with open_ro(args.db) as con:
        try:
            applied = applied_versions(con)
        finally:
            con.close()
    errors = 0
    for version, fname, path in migrations:
        if version not in applied:
            continue
        actual = applied[version]
        expected = sqlx_checksum(path.read_text(encoding="utf-8"))
        if actual != expected:
            print(
                f"  [ERR] {version:04d} {fname}: чексумма в БД не совпадает с файлом SSOT"
            )
            errors += 1
        else:
            print(f"  [ok] {version:04d} {fname}")
    print("verify: FAIL" if errors else "verify: OK")
    return 1 if errors else 0


def cmd_apply(args: argparse.Namespace) -> int:
    migrations = list_migration_files(Path(args.migrations_dir))
    with sqlite3.connect(args.db) as con:
        try:
            con.execute(
                "CREATE TABLE IF NOT EXISTS _sqlx_migrations ("
                "version INTEGER PRIMARY KEY, description TEXT, installed_on TEXT, "
                "success INTEGER, checksum BLOB, execution_time INTEGER)"
            )
            applied = applied_versions(con)
            manifest = {m["version"]: m for m in load_manifest()}
            pending = [(v, f, p) for v, f, p in migrations if v not in applied]
            if not pending:
                print("apply: нечего применять")
                return 0
            for version, fname, path in pending:
                sql = path.read_text(encoding="utf-8")
                checksum = manifest[version]["sha384"]
                print(f"  [{version:04d}] applying {fname}...")
                con.executescript(sql)
                con.execute(
                    "INSERT INTO _sqlx_migrations "
                    "(version, description, installed_on, success, checksum, execution_time) "
                    "VALUES (?, ?, datetime('now'), 1, ?, 0)",
                    (version, fname, bytes.fromhex(checksum)),
                )
                con.commit()
                print(f"  [{version:04d}] ok")
            return 0
        except sqlite3.Error as exc:
            con.rollback()
            print(f"apply: FAIL: {exc}", file=sys.stderr)
            return 1
        finally:
            con.close()


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "--db", default=DEFAULT_DB, help="путь к todo.db (по умолчанию CHRONOS_DB_PATH)"
    )
    parser.add_argument("--migrations-dir", default=str(DEFAULT_MIGRATIONS))
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("status")
    sub.add_parser("verify")
    sub.add_parser("apply")
    args = parser.parse_args()
    if args.command == "status":
        return cmd_status(args)
    if args.command == "verify":
        return cmd_verify(args)
    return cmd_apply(args)


if __name__ == "__main__":
    sys.exit(main())
