"""Fan-in alert и Auto-Claim: список разблокированных детей в finalize_task,
паритет auto-claim с session и без, фильтр карточек без подзадач (ADR-0007).
"""

from __future__ import annotations

from pathlib import Path

import pytest

from chronos_store.chronos_sqlite import ChronosTaskStore
from chronos_store.entities import TaskCard


@pytest.fixture()
def store(tmp_path: Path) -> ChronosTaskStore:
    return ChronosTaskStore(tmp_path / "fanin.db")


@pytest.fixture()
def locks_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    p = tmp_path / "locks.json"
    monkeypatch.setenv("TALOS_LOCKS_PATH", str(p))
    return p


# ── Fan-in alert: finalize_task возвращает промоутнутых детей ────────────────


def test_finalize_returns_unblocked_children(store: ChronosTaskStore) -> None:
    parent = store.create_task("talos", "родитель", column="Ready")
    child = store.create_task("talos", "ребёнок", column="Ready", dependency_ids=[parent.id])
    assert child.status == "To Do"  # fan-in удержание

    out = store.finalize_task(parent.id)

    assert out["status"] == "Done"
    assert out["unblocked_count"] == 1
    assert out["unblocked_children"] == [{"id": child.id, "title": "ребёнок"}]
    assert store.get_task(child.id).status == "Ready"  # type: ignore[union-attr]


def test_finalize_without_children_returns_empty_list(store: ChronosTaskStore) -> None:
    card = store.create_task("talos", "одиночка", column="Ready")
    out = store.finalize_task(card.id)
    assert out["unblocked_children"] == []
    assert out["unblocked_count"] == 0


def test_finalize_blocked_child_is_not_promoted(store: ChronosTaskStore) -> None:
    parent = store.create_task("talos", "родитель", column="Ready")
    child = store.create_task(
        "talos", "заблокированный ребёнок", column="Ready", dependency_ids=[parent.id]
    )
    store.block_task(child.id, reason="hold вне fan-in")
    out = store.finalize_task(parent.id)
    assert out["unblocked_count"] == 0


# ── Auto-Claim: паритет session/anonymous, фильтр ADR-0007 ───────────────────


def _ready_with_subtask(store: ChronosTaskStore, title: str) -> TaskCard:
    card = store.create_task("talos", title, column="Ready")
    store.create_subtask(card.id, f"[core] Шаг по {title}: src/x.py, DoD: тесты green")
    return card


def test_get_context_read_only_without_session_and_claim_with_flag(
    store: ChronosTaskStore, locks_path: Path
) -> None:
    """Голый вызов get_context — read-only (без промоции и лока); claim=true — клейм."""
    from chronos_mcp.handlers import get_context_handler

    card = _ready_with_subtask(store, "auto-claim цель")

    # Read-only: задача остаётся в Ready, лока нет
    text = get_context_handler(store, {"project": "talos"})
    assert card.id in text
    ro = store.get_task(card.id)
    assert ro is not None and ro.status == "Ready"
    assert not store.is_locked(card.id, session_id="other-session")

    # Явный claim: промоция In Progress + лок за сессией
    text = get_context_handler(store, {"claim": True, "project": "talos"})
    assert card.id in text
    claimed = store.get_task(card.id)
    assert claimed is not None and claimed.status == "In Progress"
    # Сессия держит лок в SSOT — второй вызов не перехватит задачу
    assert store.is_locked(card.id, session_id="other-session")


def test_get_context_skips_card_without_subtasks(store: ChronosTaskStore, locks_path: Path) -> None:
    from chronos_mcp.handlers import get_context_handler

    bare = store.create_task("talos", "без подзадач", column="Ready")
    good = _ready_with_subtask(store, "декомпозированная")

    get_context_handler(store, {"claim": True, "project": "talos"})

    assert store.get_task(bare.id).status == "Ready"  # type: ignore[union-attr]
    assert store.get_task(good.id).status == "In Progress"  # type: ignore[union-attr]


def test_get_context_db_backed_lock_cross_workspace_race(tmp_path: Path) -> None:
    """Два независимых экземпляра ChronosTaskStore к одной SQLite БД (меж-workspace эмуляция):
    первая сессия забирает задачу, вторая получает отказ по блокировке."""
    from chronos_mcp.handlers import get_context_handler

    db_file = tmp_path / "shared_todo.db"
    store_ws1 = ChronosTaskStore(db_file)
    store_ws2 = ChronosTaskStore(db_file)

    card = _ready_with_subtask(store_ws1, "общая задача")

    # Сессия 1 из workspace 1 забирает задачу
    res1 = get_context_handler(
        store_ws1, {"session": "session-ws-1", "agent": "agent-1", "project": "talos"}
    )
    assert card.id in res1
    task1 = store_ws1.get_task(card.id)
    assert task1 is not None and task1.status == "In Progress"

    # Сессия 2 из workspace 2 обращается к той же БД
    res2 = get_context_handler(
        store_ws2, {"session": "session-ws-2", "agent": "agent-2", "project": "talos"}
    )
    assert "Все доступные задачи залочены другими сессиями" in res2
    assert "session-ws-2" in res2

    # Сессия 1 повторно обращается и успешно получает свою захваченную задачу
    res1_re = get_context_handler(
        store_ws1, {"session": "session-ws-1", "agent": "agent-1", "project": "talos"}
    )
    assert card.id in res1_re


def test_get_context_db_backed_lock_release_and_reclaim(tmp_path: Path) -> None:
    """Освобождение лока в БД позволяет другой сессии захватить задачу."""
    from chronos_mcp.handlers import get_context_handler

    db_file = tmp_path / "shared_todo.db"
    store_ws1 = ChronosTaskStore(db_file)
    store_ws2 = ChronosTaskStore(db_file)

    card = _ready_with_subtask(store_ws1, "переходящая задача")

    # Сессия 1 забирает задачу
    res1 = get_context_handler(store_ws1, {"session": "session-ws-1", "project": "talos"})
    assert card.id in res1

    # Сессия 1 освобождает лок
    assert store_ws1.release_lock(card.id, session_id="session-ws-1") is True

    # Сессия 2 теперь может работать с задачей
    # В статусе In Progress: get_session_task найдет ее если перепривязать или вызвать acquire_lock
    # Либо возвращаем в Ready для auto-claim
    store_ws1.set_task_status(card.id, "Ready")
    res2 = get_context_handler(store_ws2, {"session": "session-ws-2", "project": "talos"})
    assert card.id in res2
