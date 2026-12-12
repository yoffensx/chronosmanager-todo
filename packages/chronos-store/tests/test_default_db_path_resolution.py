"""default_chronos_db_path: CHRONOS_DB_PATH → $AEGIS_DATA → GUI-дефолты.

Регрессия теневой базы: стор без явного db_path и без env падал в
%APPDATA% GUI-дефолт, хотя SSOT платформы лежит в $AEGIS_DATA/chronos/.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from chronos_store.chronos_sqlite import ChronosTaskStore
from chronos_store.sqlite_schema import default_chronos_db_path


@pytest.fixture(autouse=True)
def _clean_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CHRONOS_DB_PATH", raising=False)
    monkeypatch.delenv("AEGIS_DATA", raising=False)
    monkeypatch.delenv("APPDATA", raising=False)


def test_env_path_wins(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    explicit = tmp_path / "explicit.db"
    monkeypatch.setenv("CHRONOS_DB_PATH", str(explicit))

    assert default_chronos_db_path() == explicit


def test_aegis_data_ssot_when_env_unset(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    ssot = tmp_path / "aegis-data" / "chronos" / "chronos.db"
    ssot.parent.mkdir(parents=True)
    ssot.touch()
    monkeypatch.setenv("AEGIS_DATA", str(tmp_path / "aegis-data"))

    assert default_chronos_db_path() == ssot


def test_gui_fallback_when_no_ssot(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    appdata = tmp_path / "Roaming"
    gui_dir = appdata / "com.kanbantodo.app"
    gui_dir.mkdir(parents=True)
    monkeypatch.setenv("APPDATA", str(appdata))
    monkeypatch.setenv("AEGIS_DATA", str(tmp_path / "missing-aegis-data"))

    assert default_chronos_db_path() == gui_dir / "todo.db"


def test_store_no_arg_resolves_aegis_data_ssot(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    ssot = tmp_path / "aegis-data" / "chronos" / "chronos.db"
    ssot.parent.mkdir(parents=True)
    ssot.touch()
    monkeypatch.setenv("AEGIS_DATA", str(tmp_path / "aegis-data"))

    store = ChronosTaskStore()

    assert store.path == ssot
    store.close()
