"""Tests for Task Leases, Fencing Tokens (c22) and Idempotency Keys (c21) — ADR-0013 (Wave 1)."""

from __future__ import annotations

from pathlib import Path

import pytest
from chronos_mcp.handlers import get_context_handler
from chronos_mcp.server import ToolContext, dispatch_tool

from chronos_store.chronos_sqlite import ChronosTaskStore


@pytest.fixture
def store(tmp_path: Path) -> ChronosTaskStore:
    db_file = tmp_path / "test_leases.db"
    return ChronosTaskStore(db_file)


def _create_ready_task(store: ChronosTaskStore, title: str = "Test Task") -> str:
    card = store.create_task("talos", title, column="Ready")
    store.create_subtask(card.id, f"[core] Step 1 for {title}: src/mod.py, DoD: tests pass")
    return card.id


def test_acquire_and_renew_lease_lifecycle(store: ChronosTaskStore) -> None:
    task_id = _create_ready_task(store, "Lease Lifecycle Task")

    # 1. Acquire lease
    lease1 = store.acquire_lease(task_id, holder="agent-session-1", ttl_seconds=300)
    assert lease1.task_id == task_id
    assert lease1.holder == "agent-session-1"
    assert lease1.generation == 1

    # 2. Renew lease with matching generation
    lease2 = store.renew_lease(task_id, holder="agent-session-1", generation=1, ttl_seconds=600)
    assert lease2.generation == 1
    assert lease2.expires_at >= lease1.expires_at

    # 3. Renew with stale generation fails
    with pytest.raises(ValueError, match="STALE_LEASE_GENERATION"):
        store.renew_lease(task_id, holder="agent-session-1", generation=999)

    # 4. Release lease
    released = store.release_lease(task_id, holder="agent-session-1", generation=1)
    assert released is True


def test_fencing_token_zombie_protection_c22(store: ChronosTaskStore) -> None:
    """Adversarial C22: Зомби-воркер с устаревшим lease_generation не может модифицировать задачу."""
    task_id = _create_ready_task(store, "Zombie Defense Task")

    # Воркер 1 берет задачу (generation 1)
    lease_worker1 = store.acquire_lease(task_id, holder="worker-1")
    assert lease_worker1.generation == 1

    # Воркер 1 завис. Воркер 2 перехватывает задачу (generation 2)
    lease_worker2 = store.acquire_lease(task_id, holder="worker-2", force=True)
    assert lease_worker2.generation == 2

    # Зомби воркер 1 пытается сделать update_subtask или finalize_task с generation=1
    with pytest.raises(ValueError, match="STALE_LEASE_GENERATION"):
        store.validate_lease_generation(task_id, generation=1)

    # Проверка через MCP dispatch_tool
    ctx = ToolContext(perms=frozenset({"tasks:write"}))
    with pytest.raises(ValueError, match="STALE_LEASE_GENERATION"):
        dispatch_tool(
            "update_subtask",
            {"taskId": task_id, "title": "step 1", "done": True, "lease_generation": 1},
            store_override=store,
            ctx_override=ctx,
        )

    with pytest.raises(ValueError, match="STALE_LEASE_GENERATION"):
        dispatch_tool(
            "finalize_task",
            {
                "id": task_id,
                "force": True,
                "reason": "testing",
                "skip_gates": True,
                "lease_generation": 1,
            },
            store_override=store,
            ctx_override=ctx,
        )

    # Воркер 2 с актуальным generation=2 успешно выполняет операцию
    store.validate_lease_generation(task_id, generation=2)


def test_idempotency_keys_c21(store: ChronosTaskStore) -> None:
    """Adversarial C21: Повторные вызовы finalize_task с тем же idempotency_key возвращают идентичный результат."""
    task_id = _create_ready_task(store, "Idempotent Task")
    store.set_task_status(task_id, "In Progress")

    ctx = ToolContext(perms=frozenset({"tasks:write"}))

    # Первый вызов finalize_task
    res1 = dispatch_tool(
        "finalize_task",
        {
            "id": task_id,
            "force": True,
            "reason": "first attempt",
            "skip_gates": True,
            "idempotency_key": "idemp-req-123",
        },
        store_override=store,
        ctx_override=ctx,
    )
    assert res1["id"] == task_id

    # Повторный вызов после сетевого сбоя/ретрая Temporal с тем же idempotency_key
    res2 = dispatch_tool(
        "finalize_task",
        {
            "id": task_id,
            "force": True,
            "reason": "retry attempt",
            "skip_gates": True,
            "idempotency_key": "idemp-req-123",
        },
        store_override=store,
        ctx_override=ctx,
    )
    assert res2 == res1


def test_get_context_injects_lease_generation(store: ChronosTaskStore) -> None:
    task_id = _create_ready_task(store, "Context Injection Task")

    res_yaml = get_context_handler(
        store, {"session": "session-test-alpha", "project": "talos"}
    )
    assert task_id in res_yaml
    assert "lease_generation: 1" in res_yaml
