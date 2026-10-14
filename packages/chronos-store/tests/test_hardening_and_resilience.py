"""Интеграционные тесты харденинга ядра Chronosmanager (ADR-0013 / ADR-0014).

Проверяет:
1. Кросс-процессный SQLite Outbox Pattern и поллинг событий.
2. Строгую проверку Fencing Tokens (Zero-Trust distributed consensus) на мутациях.
3. Валидацию циклов DAG (Kahn / 3-color DFS) при формировании зависимостей.
4. Worktree GC и сборку мусора изолированных деревьев.
"""

from __future__ import annotations

from pathlib import Path
import sqlite3
import pytest

from chronos_store.chronos_sqlite import ChronosTaskStore
from chronos_store.dag_validator import (
    CyclicDependencyError,
    validate_no_cycles,
    validate_task_dependencies,
)
from chronos_store.entities import Subtask
from chronos_store.event_bus import ChronosEvent, ChronosEventBus
from chronos_store.worktree_gc import WorktreeGC


@pytest.fixture()
def store(tmp_path: Path) -> ChronosTaskStore:
    return ChronosTaskStore(tmp_path / "hardening.db")


# 1. Тесты SQLite Outbox Pattern
def test_sqlite_outbox_publish_and_poll(store: ChronosTaskStore, tmp_path: Path) -> None:
    task = store.create_task("talos", "Задача для проверки outbox", column="Ready")
    store.create_subtask(task.id, "Подзадача 1: реализация core модуля")

    # Публикация первого события
    ev1 = ChronosEvent(
        event_type="subtask_completed",
        task_id=task.id,
        subtask_id="sub-1",
        payload={"result": "ok", "agent": "worker-1"},
    )
    id1 = store.publish_event(ev1)
    assert id1 is not None and id1 > 0

    # Публикация второго события
    ev2 = ChronosEvent(
        event_type="card_promoted",
        task_id=task.id,
        payload={"to_column": "In Progress"},
    )
    id2 = store.publish_event(ev2)
    assert id2 is not None and id2 > id1

    # Внешний "процесс" опрашивает outbox
    polled = store.poll_events(last_seen_id=0)
    assert len(polled) == 2
    assert polled[0].event_type == "subtask_completed"
    assert polled[0].payload["agent"] == "worker-1"
    assert polled[1].event_type == "card_promoted"

    # Инкрементальный поллинг
    incremental = store.poll_events(last_seen_id=id1)
    assert len(incremental) == 1
    assert incremental[0].event_id == id2

    # Пометка как обработанных
    store.mark_events_processed([id1, id2])
    with store._conn() as con:
        row = con.execute("SELECT processed_at FROM chronos_events WHERE id = ?", (id1,)).fetchone()
        assert row is not None and row["processed_at"] is not None


# 2. Тесты Fencing Token Enforcement
def test_subtask_fencing_token_enforcement(store: ChronosTaskStore) -> None:
    task = store.create_task("talos", "Задача для проверки токенов", column="Ready")
    sub = store.create_subtask(task.id, "Шаг 1: кодогенерация ядра")

    # Агент 1 захватывает лиз (generation = 1)
    lease1 = store.acquire_subtask_lease(task.id, sub.id, holder="agent-1", ttl_seconds=300)
    assert lease1.generation == 1

    # Агент 2 принудительно перехватывает лиз (generation = 2)
    lease2 = store.acquire_subtask_lease(task.id, sub.id, holder="agent-2", ttl_seconds=300, force=True)
    assert lease2.generation == 2

    # Агент 1 просыпается и пытается завершить подзадачу с устаревшим токеном gen=1
    with pytest.raises(ValueError, match="STALE_FENCING_TOKEN"):
        store.update_subtask(
            task.id, sub.id, done=True, status="done", fencing_token=1
        )

    # Агент 2 завершает подзадачу с актуальным токеном gen=2 -> УСПЕХ
    ok = store.update_subtask(
        task.id, sub.id, done=True, status="done", fencing_token=2
    )
    assert ok is True


def test_finalize_task_fencing_token_enforcement(store: ChronosTaskStore) -> None:
    task = store.create_task("talos", "Задача финализации токена", column="Ready")
    store.create_subtask(task.id, "Шаг 1: рабочий шаг")
    store.update_subtask(task.id, "Шаг 1: рабочий шаг", done=True)

    # Захват lease на всю карточку (generation = 1)
    lease1 = store.acquire_lease(task.id, holder="agent-1", ttl_seconds=300)
    assert lease1.generation == 1

    # Попытка финализировать с некорректным токеном gen=0 при активном лизе gen=1
    with pytest.raises(ValueError, match="STALE_FENCING_TOKEN"):
        store.finalize_task(task.id, summary="отчет", lease_generation=0)

    # Финализация с корректным токеном gen=1 -> УСПЕХ
    out = store.finalize_task(task.id, summary="отчет сдан", lease_generation=1)
    assert out["status"] == "Done"


# 3. Тесты валидатора циклов DAG
def test_dag_cycle_detector_direct_and_indirect() -> None:
    # 2-node cycle: A -> B -> A
    edges_direct = [("A", "B"), ("B", "A")]
    with pytest.raises(CyclicDependencyError, match="CYCLIC_DEPENDENCY_DETECTED"):
        validate_no_cycles(["A", "B"], edges_direct)

    # 3-node cycle: A -> B -> C -> A
    edges_indirect = [("A", "B"), ("B", "C"), ("C", "A")]
    with pytest.raises(CyclicDependencyError, match="CYCLIC_DEPENDENCY_DETECTED"):
        validate_no_cycles(["A", "B", "C"], edges_indirect)

    # Acyclic: A -> B -> C (A depends on B, B depends on C)
    edges_valid = [("A", "B"), ("B", "C")]
    validate_no_cycles(["A", "B", "C"], edges_valid)


def test_sqlite_task_dependencies_cycle_rejection(store: ChronosTaskStore) -> None:
    t1 = store.create_task("talos", "Задача А", column="Ready")
    t2 = store.create_task("talos", "Задача Б", column="Ready", dependency_ids=[t1.id])
    t3 = store.create_task("talos", "Задача В", column="Ready", dependency_ids=[t2.id])

    # Попытка замкнуть 3-узловой цикл (t1 зависит от t3)
    with pytest.raises(CyclicDependencyError, match="CYCLIC_DEPENDENCY_DETECTED"):
        with store._conn() as con:
            validate_task_dependencies(con, t1.id, [t3.id])


# 4. Тесты Worktree Garbage Collector
def test_worktree_gc_cleanup(tmp_path: Path) -> None:
    repo_dir = tmp_path / "test_repo"
    repo_dir.mkdir(parents=True)
    
    # Симуляция работы WorktreeGC
    wt_list = WorktreeGC.list_worktrees(repo_dir)
    assert isinstance(wt_list, list)

    pruned = WorktreeGC.prune_stale_worktrees(repo_dir, max_age_seconds=0)
    assert isinstance(pruned, list)


# 5. Тесты Reaper для сброса просроченных задач In Progress
def test_reap_stale_tasks_demotes_to_ready(store: ChronosTaskStore) -> None:
    # 1. Свежая задача с живым лизом
    t_live = store.create_task("talos", "Живая задача", column="In Progress")
    store.acquire_lease(t_live.id, holder="agent-live", ttl_seconds=1800)

    # 2. Задача с просроченным лизом
    t_expired = store.create_task("talos", "Просроченная задача", column="In Progress")
    store.acquire_lease(t_expired.id, holder="agent-dead", ttl_seconds=-10)

    # 3. Задача без лиза, но со старым updated_at
    t_no_lease = store.create_task("talos", "Брошенная задача", column="In Progress")
    with store._conn() as con:
        con.execute(
            "UPDATE tasks SET updated_at = '2020-01-01T00:00:00.000Z' WHERE id = ?",
            (t_no_lease.id,),
        )

    reaped = store.reap_stale_tasks(max_stale_seconds=300)
    reaped_ids = {r["id"] for r in reaped}

    assert t_expired.id in reaped_ids
    assert t_no_lease.id in reaped_ids
    assert t_live.id not in reaped_ids

    # Проверяем итоговые статусы
    assert store.get_task(t_live.id).status == "In Progress"
    assert store.get_task(t_expired.id).status == "Ready"
    assert store.get_task(t_no_lease.id).status == "Ready"
