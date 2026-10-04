"""Тесты маршрутизации досок: guard расформированных досок, междосковый перенос, удаление.

Инвариант платформы: карточки ведутся на доменных досках; расформированная доска
(aegis-platform) не может быть пересоздана через create_task, перенос выполняется
только между существующими досками, удаление — только пустой доски.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from chronos_store.chronos_sqlite import ChronosTaskStore


@pytest.fixture()
def store(tmp_path: Path) -> ChronosTaskStore:
    return ChronosTaskStore(tmp_path / "routing.db")


def test_create_task_on_dissolved_board_is_rejected(store: ChronosTaskStore) -> None:
    """create_task на расформированной доске — ValueError с подсказкой доменных досок."""
    with pytest.raises(ValueError, match="расформирована"):
        store.create_task("aegis-platform", "свалка", column="Ready")


def test_dissolved_board_is_not_autocreated(store: ChronosTaskStore) -> None:
    """Отклонённая карточка не оставляет после себя доску (автосоздания нет)."""
    with pytest.raises(ValueError):
        store.create_task("aegis-platform", "свалка")
    assert all(b["name"] != "aegis-platform" for b in store.list_boards())


def test_move_task_to_existing_board_preserves_card(store: ChronosTaskStore) -> None:
    """Перенос между существующими досками: карточка сохраняется, kind-колонка резолвится."""
    card = store.create_task("ops-meta", "кочевник", column="In Progress")
    store.create_task("talos", "якорь", column="Ready")

    out = store.move_task_to_board(card.id, "talos")
    assert out == {"id": card.id, "board": "talos", "column": "In Progress"}

    moved = store.get_task(card.id)
    assert moved is not None and moved.title == "кочевник"


def test_move_task_to_missing_board_is_rejected(store: ChronosTaskStore) -> None:
    """Несуществующая целевая доска — ошибка: перенос не создаёт досок."""
    card = store.create_task("ops-meta", "бродяга", column="Ready")
    with pytest.raises(ValueError, match="не существует"):
        store.move_task_to_board(card.id, "несуществующая-доска")
    assert all(b["name"] != "несуществующая-доска" for b in store.list_boards())


def test_move_task_to_done_column_is_rejected(store: ChronosTaskStore) -> None:
    """Прямой перенос в Done запрещён: путь в Done — finalize_task."""
    card = store.create_task("ops-meta", "готовая", column="Ready")
    store.create_task("talos", "приёмник", column="Ready")
    with pytest.raises(ValueError, match="finalize_task"):
        store.move_task_to_board(card.id, "talos", column="Done")


def test_move_task_explicit_column(store: ChronosTaskStore) -> None:
    """Явная колонка целевой доски перекрывает kind-роль текущей."""
    card = store.create_task("ops-meta", "в очередь", column="In Progress")
    store.create_task("talos", "приёмник", column="Ready")
    out = store.move_task_to_board(card.id, "talos", column="Ready")
    assert out["column"] == "Ready"


def test_delete_board_refuses_live_tasks(store: ChronosTaskStore) -> None:
    """Удаление доски с живыми задачами запрещено."""
    store.create_task("ops-meta", "живая", column="Ready")
    with pytest.raises(ValueError, match="живых задач"):
        store.delete_board("ops-meta")


def test_delete_board_removes_empty_board(store: ChronosTaskStore) -> None:
    """Пустая доска удаляется целиком; доска с живыми задачами не удаляется."""
    store.create_task("talos", "якорь", column="Ready")  # чужая доска — не должна пострадать
    card = store.create_task("одноразовая", "карточка", column="Ready")
    with pytest.raises(ValueError, match="живых задач"):
        store.delete_board("одноразовая")
    store.move_task_to_board(card.id, "talos")
    out = store.delete_board("одноразовая")
    assert out["deleted_board"] == "одноразовая"
    assert all(b["name"] != "одноразовая" for b in store.list_boards())
    assert store.get_task("якорь") is not None
    with pytest.raises(ValueError, match="not found"):
        store.delete_board("одноразовая")


def test_dissolved_lifecycle_roundtrip(store: ChronosTaskStore) -> None:
    """Полный цикл расформирования: карточки легаси-доски переезжают, доска удаляется.

    Guard aegis-platform отдельно покрыт тестами выше; здесь — сценарий
    «перенести всё живое → снести доску», которым доска расформировывается.
    """
    store.create_task("talos", "якорь", column="Ready")
    stray = store.create_task("легаси-доска", "переезжает", column="In Progress")
    store.move_task_to_board(stray.id, "talos")
    out = store.delete_board("легаси-доска")
    assert out["deleted_board"] == "легаси-доска"
    moved = store.get_task(stray.id)
    assert moved is not None and moved.title == "переезжает"
