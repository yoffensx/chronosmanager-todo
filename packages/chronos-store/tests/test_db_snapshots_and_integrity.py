"""Tests for Database Snapshots, Integrity Check, and Rotation (Wave 5)."""

from __future__ import annotations

import sqlite3
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT))

from ops.backup.backup import create_snapshot, perform_integrity_check  # noqa: E402


def test_sqlite_integrity_check_valid_and_corrupt(tmp_path: Path):
    db_file = tmp_path / "valid.db"
    conn = sqlite3.connect(db_file)
    conn.execute("CREATE TABLE test (id INT, val TEXT)")
    conn.execute("INSERT INTO test VALUES (1, 'ok')")
    conn.commit()
    conn.close()

    assert perform_integrity_check(str(db_file)) is True

    # Corrupt database
    corrupt_file = tmp_path / "corrupt.db"
    corrupt_file.write_bytes(b"NOT A SQLITE DB HEADER")
    assert perform_integrity_check(str(corrupt_file)) is False


def test_snapshot_creation_and_rotation(tmp_path: Path):
    db_file = tmp_path / "test.db"
    conn = sqlite3.connect(db_file)
    conn.execute("CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT)")
    conn.execute("INSERT INTO tasks VALUES ('t1', 'Task 1')")
    conn.commit()
    conn.close()

    backup_dir = tmp_path / "backups"

    # Создаем 12 снапшотов
    for _ in range(12):
        res = create_snapshot(str(db_file), backup_dir, max_keep=5)
        assert res is not None

    db_backups = list(backup_dir.glob("backup_*.db"))
    json_backups = list(backup_dir.glob("backup_*.json"))

    # Ротация оставляет только max_keep=5
    assert len(db_backups) <= 5
    assert len(json_backups) <= 5


def test_snapshot_captures_wal_data(tmp_path: Path):
    """Регресс: снимок обязан включать данные из -wal (файловая копия main-файла их теряла)."""
    db_file = tmp_path / "wal.db"
    writer = sqlite3.connect(db_file)
    writer.execute("PRAGMA journal_mode=wal")
    writer.execute("PRAGMA wal_autocheckpoint=0")
    writer.execute("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)")
    writer.execute("INSERT INTO t VALUES (1, 'in-wal')")
    writer.commit()
    assert (tmp_path / "wal.db-wal").exists()
    try:
        res = create_snapshot(str(db_file), tmp_path / "backups", max_keep=5)
    finally:
        writer.close()
    assert res is not None
    snap = sqlite3.connect(res[0])
    try:
        assert snap.execute("SELECT v FROM t WHERE id = 1").fetchone()[0] == "in-wal"
    finally:
        snap.close()
