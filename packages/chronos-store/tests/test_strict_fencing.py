"""Тесты строгого контроля fencing token."""

from __future__ import annotations

from pathlib import Path

import pytest
from chronos_mcp.server import ToolContext, dispatch_tool

from chronos_store.chronos_sqlite import ChronosTaskStore
from tests.test_task_leases_and_fencing import _create_ready_task


@pytest.fixture
def store(tmp_path: Path) -> ChronosTaskStore:
    db_file = tmp_path / "test_strict_fencing.db"
    return ChronosTaskStore(db_file)



def test_strict_fencing_enforcement_on_leased_task(store: ChronosTaskStore) -> None:
    """Проверка требования fencing token при наличии активной аренды."""
    task_id = _create_ready_task(store, "Strict Fencing Task")
    store.acquire_lease(task_id, holder="worker-strict")
    sub = store.get_subtasks(task_id)[0]

    ctx = ToolContext(perms=frozenset({"tasks:write"}))
    with pytest.raises(ValueError, match="FENCING_TOKEN_REQUIRED"):
        dispatch_tool(
            "update_subtask",
            {"taskId": task_id, "subtask": sub.id, "done": True},
            store_override=store,
            ctx_override=ctx,
        )
