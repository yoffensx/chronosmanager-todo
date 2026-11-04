"""list_tasks: пакетная выборка подзадач (без N+1) и детерминированная пагинация.

Контракт: limit=None — без лимита (прежнее поведение); limit=N — первые N
карточек по t.position; offset — смещение; подзадачи каждой карточки
эквивалентны одиночному list_subtasks.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from chronos_store.chronos_sqlite import ChronosTaskStore

_DESC = (
    "## 🎯 Цель и контекст\nПагинация list_tasks\n\n"
    "## 📂 Скоуп (файлы и модули)\n- chronos-store\n\n"
    "## ✅ Критерии сдачи (DoD)\n- pass\n\n## 🛡️ Ограничения и инварианты\n- None"
)


@pytest.fixture()
def store(tmp_path: Path) -> ChronosTaskStore:
    return ChronosTaskStore(tmp_path / "pagination.db")


def _mk(store: ChronosTaskStore, i: int) -> Any:
    return store.create_task(
        project="talos",
        title=f"[pagination] Task {i:02d}: deterministic order check",
        description=_DESC,
        priority="medium",
        column="Ready",
    )


def test_pagination_limit_offset(store: ChronosTaskStore) -> None:
    for i in range(5):
        _mk(store, i)

    full = store.list_tasks()
    assert [c.title for c in full] == sorted(c.title for c in full)
    assert len(full) == 5

    # limit=None — без лимита (совместимость); limit=0 — SQL LIMIT 0 (пусто);
    # «0 = всё» — семантика MCP-слоя (dispatch маппит 0 → None).
    assert store.list_tasks(limit=None) == full
    assert store.list_tasks(limit=0) == []
    page1 = store.list_tasks(limit=2)
    page2 = store.list_tasks(limit=2, offset=2)
    assert [c.id for c in page1 + page2] == [c.id for c in full[:4]]
    assert store.list_tasks(limit=2, offset=4)[0].id == full[4].id
    assert store.list_tasks(limit=2, offset=100) == []


def test_batch_subtasks_equal_per_task_queries(store: ChronosTaskStore) -> None:
    """Пакетные подзадачи list_tasks идентичны одиночным list_subtasks."""
    ids = []
    for i in range(3):
        card = _mk(store, i)
        ids.append(card.id)
        for j in range(2):
            store.create_subtask(card.id, f"[core] Subtask {j} of task {i}: covered")

    cards = store.list_tasks()
    assert len(cards) == 3
    for card in cards:
        individual = store.get_subtasks(card.id)
        assert [(s.id, s.title, s.done, s.status) for s in card.subtasks] == [
            (s.id, s.title, s.done, s.status) for s in individual
        ]
        assert len(card.subtasks) == 2


def test_tasks_without_subtasks_get_empty_list(store: ChronosTaskStore) -> None:
    """Карточка без подзадач — пустой список, а не KeyError."""
    _mk(store, 0)
    cards = store.list_tasks()
    assert len(cards) == 1
    assert cards[0].subtasks == []
