"""Unit tests for EventBus, Conflict Arbiter, and Concurrency Throttle (ADR-0014 Evolutions)."""

from __future__ import annotations

from pathlib import Path

import pytest
from chronos_mcp.handlers import get_context_handler

from chronos_store.chronos_sqlite import ChronosTaskStore
from chronos_store.conflict_arbiter import AutoMergeConflictArbiter
from chronos_store.event_bus import ChronosEvent, ChronosEventBus


@pytest.fixture
def store(tmp_path: Path) -> ChronosTaskStore:
    db_file = tmp_path / "test_evolutions.db"
    return ChronosTaskStore(db_file)


# -- 1. Conflict Arbiter Tests -----------------------------------------------


def test_conflict_arbiter_resolves_disjoint_imports() -> None:
    conflicted = """<<<<<<< HEAD
import os
import sys
=======
import json
import math
>>>>>>> THEIRS
"""
    res = AutoMergeConflictArbiter.resolve_file_conflicts(conflicted)
    assert res.resolved is True
    assert res.conflicts_count == 1
    assert res.resolved_count == 1
    assert "import os" in res.content
    assert "import sys" in res.content
    assert "import json" in res.content
    assert "import math" in res.content
    assert "<<<<<<<" not in res.content


def test_conflict_arbiter_resolves_independent_functions() -> None:
    conflicted = """# Common Header
<<<<<<< HEAD
def worker_backend_logic():
    return 42
=======
def worker_qa_logic():
    return True
>>>>>>> THEIRS
"""
    res = AutoMergeConflictArbiter.resolve_file_conflicts(conflicted)
    assert res.resolved is True
    assert "def worker_backend_logic" in res.content
    assert "def worker_qa_logic" in res.content
    assert "<<<<<<<" not in res.content


def test_conflict_arbiter_fails_closed_on_overlapping_logic() -> None:
    conflicted = """<<<<<<< HEAD
def calculate(x):
    return x * 2
=======
def calculate(x):
    return x * 100
>>>>>>> THEIRS
"""
    res = AutoMergeConflictArbiter.resolve_file_conflicts(conflicted)
    assert res.resolved is False
    assert res.conflicts_count == 1
    assert res.resolved_count == 0
    assert "<<<<<<< HEAD" in res.content


# -- 2. Event Bus Tests ------------------------------------------------------


def test_event_bus_subscription_and_publishing() -> None:
    ChronosEventBus.clear()
    events_received: list[ChronosEvent] = []

    def on_subtask_completed(event: ChronosEvent) -> None:
        events_received.append(event)

    ChronosEventBus.subscribe("subtask_completed", on_subtask_completed)

    evt = ChronosEvent(
        event_type="subtask_completed", task_id="t-1", subtask_id="s-1", payload={"ok": True}
    )
    ChronosEventBus.publish(evt)

    assert len(events_received) == 1
    assert events_received[0].task_id == "t-1"
    assert events_received[0].subtask_id == "s-1"

    history = ChronosEventBus.get_events(task_id="t-1")
    assert len(history) == 1
    ChronosEventBus.clear()


# -- 3. Worker Concurrency Throttle Tests ------------------------------------


def test_worker_concurrency_throttle_queue(
    store: ChronosTaskStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Проверка ограничения параллелизма воркеров при auto-claim из Ready очереди."""
    from talos_core.config import PipelineSettings, TalosPipelineConfig

    # Устанавливаем лимит max_parallel_workers = 2
    mock_cfg = TalosPipelineConfig(
        version="1.0",
        name="test",
        description="test",
        settings=PipelineSettings(max_parallel_workers=2),
        gates={},
        steps=[],
    )
    import chronos_mcp.handlers as h_mod

    monkeypatch.setattr(h_mod, "resolve_gate_config", lambda cwd: mock_cfg)

    # Создаем 3 задачи в In Progress (чтобы превысить лимит 2)
    t1 = store.create_task("talos", "Task 1", column="In Progress")
    store.create_subtask(t1.id, "[core] Step 1: src/t1.py, DoD: tests green")

    t2 = store.create_task("talos", "Task 2", column="In Progress")
    store.create_subtask(t2.id, "[core] Step 2: src/t2.py, DoD: tests green")

    # Создаем готовую задачу в Ready
    t_ready = store.create_task("talos", "Task Ready", column="Ready")
    store.create_subtask(t_ready.id, "[core] Step Ready: src/ready.py, DoD: tests green")

    # Сессия 3 пытается сделать auto-claim из Ready без явного task_id.
    # Явный project="talos": с введения board-scoping get_context (честный
    # отказ отдавать карточки чужих досок) проект без аргумента резолвится
    # по cwd — задачи этого теста на доске "talos" иначе невидимы троттлингу
    # (карточка 29f17d68).
    res = get_context_handler(
        store, {"session": "worker-3", "agent": "worker-c", "project": "talos"}
    )
    assert "Достигнут лимит параллелизма" in res
    assert "2/2 задач в работе" in res
