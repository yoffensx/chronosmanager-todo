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
    child = store.create_task(
        "talos", "ребёнок", column="Ready", dependency_ids=[parent.id]
    )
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


def test_get_context_auto_claim_without_session_promotes_and_locks(
    store: ChronosTaskStore, locks_path: Path
) -> None:
    from chronos_mcp.handlers import get_context_handler
    from talos_core.lock_manager import LockManager

    card = _ready_with_subtask(store, "auto-claim цель")

    text = get_context_handler(store, {})

    assert card.id in text
    claimed = store.get_task(card.id)
    assert claimed is not None and claimed.status == "In Progress"
    # Анонимная сессия держит лок — второй вызов не перехватит задачу
    lm = LockManager(str(locks_path))
    assert lm.is_locked(card.id, session_id="other-session")


def test_get_context_skips_card_without_subtasks(
    store: ChronosTaskStore, locks_path: Path
) -> None:
    from chronos_mcp.handlers import get_context_handler

    bare = store.create_task("talos", "без подзадач", column="Ready")
    good = _ready_with_subtask(store, "декомпозированная")

    get_context_handler(store, {})

    assert store.get_task(bare.id).status == "Ready"  # type: ignore[union-attr]
    assert store.get_task(good.id).status == "In Progress"  # type: ignore[union-attr]
