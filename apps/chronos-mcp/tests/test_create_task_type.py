"""`create_task` переносит тип изменения в spec_json (квота TALOS diff_budget).

Поле `TaskCard.meta` в chronos-store не персистится, поэтому тип обязан жить в
`spec.type`: иначе pull в task.md всегда даёт feat и профиль refactor недостижим.
"""

from __future__ import annotations

from pathlib import Path

import pytest

pytest.importorskip("chronos_mcp")

from chronos_store.chronos_sqlite import ChronosTaskStore  # noqa: E402

from chronos_mcp.dispatch import (  # noqa: E402
    _handle_create_task,
    _handle_get_task,
    _handle_update_task,
)

DESCRIPTION = "Достаточно длинное описание задачи для прохождения порога в 50 символов."


@pytest.fixture
def store(tmp_path: Path) -> ChronosTaskStore:
    return ChronosTaskStore(tmp_path / "test_create_task_type.db")


def _create(store: ChronosTaskStore, **extra: object) -> dict[str, object]:
    args: dict[str, object] = {
        "project": "talos",
        "title": "Типизированная задача",
        "description": DESCRIPTION,
        **extra,
    }
    created = _handle_create_task(store, args, frozenset({"tasks:write"}), "op-type")
    assert isinstance(created, dict)
    return created


def test_type_is_persisted_in_spec(store: ChronosTaskStore) -> None:
    created = _create(store, type="refactor")
    card = store.get_task(str(created["id"]))

    assert card is not None
    assert card.spec.get("type") == "refactor"


def test_type_survives_without_structured_spec(store: ChronosTaskStore) -> None:
    """Только `type`, без goal/scope/dod: spec не должен обнуляться."""
    created = _create(store, type="migration")
    card = store.get_task(str(created["id"]))

    assert card is not None
    assert card.spec.get("type") == "migration"


def test_default_card_has_no_type_in_spec(store: ChronosTaskStore) -> None:
    created = _create(store)
    card = store.get_task(str(created["id"]))

    assert card is not None
    assert "type" not in card.spec


def test_unknown_type_is_rejected(store: ChronosTaskStore) -> None:
    with pytest.raises(ValueError, match="Недопустимый type"):
        _create(store, type="epic")

def test_update_task_sets_type_and_keeps_spec(store: ChronosTaskStore) -> None:
    created = _create(store, goal="Цель задачи", dod="Критерии", type="feat")
    task_id = str(created["id"])

    updated = _handle_update_task(store, {"id": task_id, "type": "refactor"}, frozenset(), "op-upd")
    card = store.get_task(task_id)

    assert updated["type"] == "refactor"
    assert card is not None
    assert card.spec.get("type") == "refactor"
    assert card.spec.get("goal") == "Цель задачи"


def test_update_task_rejects_unknown_type(store: ChronosTaskStore) -> None:
    created = _create(store)

    with pytest.raises(ValueError, match="Недопустимый type"):
        _handle_update_task(store, {"id": str(created["id"]), "type": "epic"}, frozenset(), "op")


def test_get_task_exposes_type(store: ChronosTaskStore) -> None:
    created = _create(store, type="refactor")

    payload = _handle_get_task(store, {"id": str(created["id"])}, frozenset(), "op-get")

    assert payload["type"] == "refactor"


def test_update_without_spec_support_fails_clearly() -> None:
    class NoSpecStore:
        def get_task(self, _task_id: str):
            from types import SimpleNamespace

            return SimpleNamespace(spec={})

        def update_task(self, task_id, title=None, description=None, priority=None):  # noqa: ANN001
            return True

    with pytest.raises(ValueError, match="spec"):
        _handle_update_task(NoSpecStore(), {"id": "x", "type": "refactor"}, frozenset(), "op")


def test_create_response_exposes_type(store: ChronosTaskStore) -> None:
    created = _create(store, type="refactor")

    assert created["type"] == "refactor"
