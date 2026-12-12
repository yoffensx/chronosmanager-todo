"""Legacy-shim updated_at в Python-сторе (перенос из удалённого Electron-раннера).

БД, созданные до введения миграций, не имеют updated_at, на который ссылаются
триггеры из 0001/0004/0005; SQL-миграцией это не выразить (ALTER без
IF NOT EXISTS), поэтому раннер добавляет колонку по факту наличия.
"""

from __future__ import annotations

import sqlite3

from chronos_store.chronos_sqlite import ChronosTaskStore


def test_ensure_legacy_columns_adds_and_backfills() -> None:
    con = sqlite3.connect(":memory:")
    con.execute("CREATE TABLE boards (id TEXT PRIMARY KEY, name TEXT, created_at TEXT)")
    con.execute("INSERT INTO boards VALUES ('b1', 'Legacy', '2024-01-01T00:00:00Z')")
    con.execute("CREATE TABLE calendars (id TEXT PRIMARY KEY, name TEXT)")
    con.execute("CREATE TABLE tasks (id TEXT PRIMARY KEY, created_at TEXT)")
    con.execute("INSERT INTO tasks VALUES ('t1', '2024-02-02T00:00:00Z')")

    ChronosTaskStore._ensure_legacy_columns(con)

    board_cols = {str(r[1]) for r in con.execute("PRAGMA table_info(boards)")}
    assert "updated_at" in board_cols
    assert (
        con.execute("SELECT updated_at FROM boards WHERE id='b1'").fetchone()[0]
        == "2024-01-01T00:00:00Z"
    )
    cal_cols = {str(r[1]) for r in con.execute("PRAGMA table_info(calendars)")}
    assert "updated_at" in cal_cols
    assert con.execute("SELECT updated_at FROM calendars").fetchone() is None

    # Идемпотентность: повторный прогон не падает и не трогает данные.
    ChronosTaskStore._ensure_legacy_columns(con)
    assert (
        con.execute("SELECT updated_at FROM tasks WHERE id='t1'").fetchone()[0]
        == "2024-02-02T00:00:00Z"
    )
