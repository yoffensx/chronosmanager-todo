"""Unit tests for Parallel Worker Subtask Leases and Branch Isolation (ADR-0014)."""

from __future__ import annotations

from pathlib import Path

import pytest
from chronos_mcp.handlers import get_context_handler
from chronos_mcp.server import ToolContext, dispatch_tool

from chronos_store.chronos_sqlite import ChronosTaskStore


@pytest.fixture
def store(tmp_path: Path) -> ChronosTaskStore:
    db_file = tmp_path / "test_parallel.db"
    return ChronosTaskStore(db_file)


def test_parallel_subtask_leases_two_workers_same_task(store: ChronosTaskStore) -> None:
    """Два агента могут одновременно брать в работу разные подзадачи одной задачи."""
    card = store.create_task("talos", "Мультиагентная задача", column="In Progress")
    s1 = store.create_subtask(
        card.id, "[core] Ядро парсера: src/parser.py, DoD: tests green", required_role="backend"
    )
    s2 = store.create_subtask(
        card.id,
        "[test] Написание тестов: tests/test_parser.py, DoD: tests green",
        required_role="qa",
    )

    # Воркер 1 берет подзадачу 1
    ctx1 = get_context_handler(
        store,
        {
            "session": "worker-session-1",
            "agent": "worker-backend",
            "task_id": card.id,
            "subtask_id": s1.id,
        },
    )
    assert s1.id in ctx1
    assert "feat/" in ctx1
    assert "worker-session-1" in ctx1

    # Воркер 2 берет подзадачу 2 одновременно (не блокируется!)
    ctx2 = get_context_handler(
        store,
        {
            "session": "worker-session-2",
            "agent": "worker-qa",
            "task_id": card.id,
            "subtask_id": s2.id,
        },
    )
    assert s2.id in ctx2
    assert "worker-session-2" in ctx2

    # Проверяем, что в БД зафиксированы разные ветки и разные holders
    l1 = store.get_subtask_lease(card.id, s1.id)
    l2 = store.get_subtask_lease(card.id, s2.id)

    assert l1 is not None and l1.holder == "worker-session-1"
    assert l2 is not None and l2.holder == "worker-session-2"
    assert l1.branch != l2.branch

    # Воркер 1 завершает свою подзадачу с токеном поколения
    dispatch_tool(
        "update_subtask",
        {
            "taskId": card.id,
            "subtask": s1.id,
            "done": True,
            "lease_generation": l1.generation,
            "holder": "worker-session-1",
        },
        store_override=store,
        ctx_override=ToolContext(perms=frozenset({"tasks:write"})),
    )

    # Проверяем статус: s1 выполнена, s2 все еще в работе
    updated_subs = store.get_subtasks(card.id)
    sub1_db = next(s for s in updated_subs if s.id == s1.id)
    sub2_db = next(s for s in updated_subs if s.id == s2.id)

    assert sub1_db.done is True
    assert sub1_db.status == "done"
    assert sub2_db.done is False
    assert sub2_db.status == "in_progress"


def test_subtask_lease_collision_protection(store: ChronosTaskStore) -> None:
    """Попытка взять уже занятую другим воркером подзадачу возвращает ошибку аренды."""
    card = store.create_task("talos", "Задача на коллизии", column="In Progress")
    s1 = store.create_subtask(card.id, "[core] Одиночная подзадача: src/a.py, DoD: ok")

    # Воркер 1 забирает подзадачу
    store.acquire_subtask_lease(card.id, s1.id, holder="worker-1", ttl_seconds=300)

    # Воркер 2 пытается забрать ту же самую подзадачу
    with pytest.raises(ValueError, match="already leased by 'worker-1'"):
        store.acquire_subtask_lease(card.id, s1.id, holder="worker-2", ttl_seconds=300)


def test_subtask_lease_renew_and_heartbeat(store: ChronosTaskStore) -> None:
    """Heartbeat продление аренды подзадачи обновляет expires_at и валидирует holder."""
    card = store.create_task("talos", "Heartbeat задача", column="In Progress")
    s1 = store.create_subtask(card.id, "[core] Долгая задача: src/heavy.py, DoD: ok")

    l1 = store.acquire_subtask_lease(card.id, s1.id, holder="worker-heartbeat", ttl_seconds=100)
    assert l1.generation == 1

    # Успешный renew тем же воркером с тем же generation
    l2 = store.renew_subtask_lease(
        card.id, s1.id, holder="worker-heartbeat", generation=1, ttl_seconds=500
    )
    assert l2.generation == 1
    assert l2.expires_at >= l1.expires_at

    # Попытка продлить чужим воркером
    with pytest.raises(ValueError, match="held by 'worker-heartbeat'"):
        store.renew_subtask_lease(card.id, s1.id, holder="alien-worker", generation=1)

    # Попытка продлить с неверным токеном поколения
    with pytest.raises(ValueError, match="STALE_LEASE_GENERATION"):
        store.renew_subtask_lease(card.id, s1.id, holder="worker-heartbeat", generation=999)


def test_subtask_lease_zombie_protection_stale_fencing_token(store: ChronosTaskStore) -> None:
    """Зомби-воркер с устаревшим lease_generation не может закрыть подзадачу через dispatch_tool."""
    card = store.create_task("talos", "Zombie Subtask", column="In Progress")
    s1 = store.create_subtask(card.id, "[core] Зависающий шаг: src/lag.py, DoD: ok")

    # Воркер 1 берет подзадачу (generation 1)
    l1 = store.acquire_subtask_lease(card.id, s1.id, holder="worker-slow")
    assert l1.generation == 1

    # Воркер 1 завис. Воркер 2 принудительно перехватывает подзадачу (generation 2)
    l2 = store.acquire_subtask_lease(card.id, s1.id, holder="worker-fast", force=True)
    assert l2.generation == 2
    assert l2.holder == "worker-fast"

    # Зомби воркер 1 просыпается и пытается отправить update_subtask с generation=1
    ctx = ToolContext(perms=frozenset({"tasks:write"}))
    with pytest.raises(ValueError, match="STALE_LEASE_GENERATION"):
        dispatch_tool(
            "update_subtask",
            {
                "taskId": card.id,
                "subtask": s1.id,
                "done": True,
                "lease_generation": 1,
                "holder": "worker-slow",
            },
            store_override=store,
            ctx_override=ctx,
        )

    # Актуальный воркер 2 с generation=2 успешно закрывает шаг
    res = dispatch_tool(
        "update_subtask",
        {
            "taskId": card.id,
            "subtask": s1.id,
            "done": True,
            "lease_generation": 2,
            "holder": "worker-fast",
        },
        store_override=store,
        ctx_override=ctx,
    )
    assert res["success"] is True
    assert res["status"] == "done"


def test_custom_branch_and_subtask_not_found(store: ChronosTaskStore) -> None:
    """Проверка указания кастомной ветки и валидация несуществующей подзадачи в get_context."""
    card = store.create_task("talos", "Custom Branch Task", column="In Progress")
    s1 = store.create_subtask(card.id, "[core] Шаг с веткой: src/branch.py, DoD: ok")

    # Передача явной ветки
    custom_branch = "feature/PR-402-ast-core"
    lease = store.acquire_subtask_lease(card.id, s1.id, holder="w-custom", branch=custom_branch)
    assert lease.branch == custom_branch

    # get_context с несуществующим subtask_id возвращает понятную ошибку
    err_msg = get_context_handler(
        store,
        {
            "session": "test-session",
            "task_id": card.id,
            "subtask_id": "nonexistent-subtask-uuid",
        },
    )
    assert "Error: subtask 'nonexistent-subtask-uuid' not found" in err_msg


def test_subtask_release_lease(store: ChronosTaskStore) -> None:
    """Освобождение аренды подзадачи позволяет другому воркеру взять её в работу."""
    card = store.create_task("talos", "Release Subtask", column="In Progress")
    s1 = store.create_subtask(card.id, "[core] Освобождаемый шаг: src/rel.py, DoD: ok")

    store.acquire_subtask_lease(card.id, s1.id, holder="worker-orig")
    assert store.get_subtask_lease(card.id, s1.id) is not None

    # Не тот holder не может освободить
    ok = store.release_subtask_lease(card.id, s1.id, holder="impostor")
    assert ok is False
    assert store.get_subtask_lease(card.id, s1.id) is not None

    # Оригинальный holder освобождает
    ok = store.release_subtask_lease(card.id, s1.id, holder="worker-orig", generation=1)
    assert ok is True
    assert store.get_subtask_lease(card.id, s1.id) is None

    # Теперь новый воркер может спокойно взять подзадачу
    l_new = store.acquire_subtask_lease(card.id, s1.id, holder="worker-next")
    assert l_new.holder == "worker-next"
    assert l_new.generation == 1
