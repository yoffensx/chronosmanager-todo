"""Регресс-тесты адопции паритета журналов миграций (chronos_sqlite._adopt_runner_parity).

Живая БД десктопа ведёт журнал _sqlx_migrations; Python-стор — schema_migrations.
Если GUI применял миграции раньше стора, стор обязан засчитать применённые
версии (паритет), а не повторять аддитивные ALTER (SQLite не умеет
ADD COLUMN IF NOT EXISTS — повторное применение падает на duplicate column).
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from chronos_store.chronos_sqlite import ChronosTaskStore


def _sqlx_versions(db_path: Path) -> list[int]:
    con = sqlite3.connect(db_path)
    try:
        has_table = con.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='_sqlx_migrations'"
        ).fetchone()
        if not has_table:
            return []
        return [int(r[0]) for r in con.execute("SELECT version FROM _sqlx_migrations")]
    finally:
        con.close()


def _ledger_versions(db_path: Path) -> list[int]:
    con = sqlite3.connect(db_path)
    try:
        return [int(r[0]) for r in con.execute("SELECT version FROM schema_migrations")]
    finally:
        con.close()


def test_fresh_db_opens_and_marks_full_ledger(tmp_path: Path) -> None:
    """Свежая БД открывается стором: полный журнал manifest-версий, sqlx-журнала нет."""
    db = tmp_path / "fresh.db"
    ChronosTaskStore(db)
    from chronos_store.chronos_sqlite import MIGRATIONS

    assert _ledger_versions(db) == sorted(v for v, _f, _d in MIGRATIONS)
    assert _sqlx_versions(db) == []


def test_store_adopts_sqlx_parity_without_reapplying(tmp_path: Path) -> None:
    """БД, догнанная раннером sqlx при отставшем Python-журнале, открывается без ALTER.

    Воспроизведение прод-перекоса: GUI применил миграции 9..N (его журнал полон),
    schema_migrations осталась на 8. До адопции паритета стор падал на
    миграции 9 (ALTER boards ADD COLUMN — колонки уже есть).
    """
    db = tmp_path / "live.db"
    ChronosTaskStore(db)
    from chronos_store.chronos_sqlite import MIGRATIONS

    all_versions = sorted(v for v, _f, _d in MIGRATIONS)
    tail = all_versions[8:]  # версии после «прод-перекоса» — считаем их применёнными sqlx
    assert tail, "expected manifest to contain migrations beyond version 8"

    con = sqlite3.connect(db)
    try:
        con.execute(
            "CREATE TABLE _sqlx_migrations ("
            "version INTEGER PRIMARY KEY, description TEXT NOT NULL, "
            "applied_at TEXT NOT NULL DEFAULT (datetime('now')))"
        )
        con.executemany(
            "INSERT INTO _sqlx_migrations (version, description) VALUES (?, 'parity')",
            [(v, ) for v in all_versions],
        )
        con.execute("DELETE FROM schema_migrations WHERE version > 8")
        con.commit()
    finally:
        con.close()

    # Повторное открытие: паритет должен быть принят, повторных ALTER не будет.
    ChronosTaskStore(db)
    assert sorted(_ledger_versions(db)) == all_versions


def test_store_rejects_stale_ledger_without_sqlx_journal(tmp_path: Path) -> None:
    """Отставший журнал без _sqlx_migrations — честное применение миграций, не адопция.

    Если второй раннер не касался БД (таблицы-журнала нет), стор обязан применить
    недостающие миграции сам: свежесозданная в этом тесте недостающая колонка
    добавляется, ledger догоняет manifest.
    """
    db = tmp_path / "nostore.db"
    ChronosTaskStore(db)
    con = sqlite3.connect(db)
    try:
        con.execute("DELETE FROM schema_migrations WHERE version > 8")
        con.commit()
    finally:
        con.close()
    # Журнал откатили к 8, но схема свежей БД уже содержит колонки миграции 0009
    # и журнала _sqlx_migrations нет: стору нечему адоптировать паритет, поэтому
    # повторный ALTER обязан упасть fail-closed (RuntimeError), а не тихо пройти.
    with pytest.raises(RuntimeError, match="migration 9"):
        ChronosTaskStore(db)
