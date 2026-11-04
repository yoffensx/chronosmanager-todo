"""list_tasks через MCP-диспетчер: пагинация и маппинг limit=0 → без лимита."""

from __future__ import annotations

from pathlib import Path

import pytest
from chronos_store.chronos_sqlite import ChronosTaskStore

from chronos_mcp.dispatch import execute_tool

_DESC = (
    "## 🎯 Цель и контекст\nПагинация через MCP\n\n"
    "## 📂 Скоуп (файлы и модули)\n- chronos-mcp\n\n"
    "## ✅ Критерии сдачи (DoD)\n- pass\n\n## 🛡️ Ограничения и инварианты\n- None"
)


@pytest.fixture()
def store(tmp_path: Path) -> ChronosTaskStore:
    return ChronosTaskStore(tmp_path / "dispatch-pagination.db")


def test_list_tasks_limit_default_and_zero_mapping(store: ChronosTaskStore) -> None:
    """Дефолт MCP — 100 карточек; limit=0 — без лимита; limit<0 — ошибка."""
    for i in range(3):
        store.create_task(
            project="talos",
            title=f"[dispatch] Task {i}: pagination mapping",
            description=_DESC,
            priority="medium",
            column="Ready",
        )

    full = execute_tool("list_tasks", {"limit": 0}, store, frozenset({"tasks:read"}), "op-test")
    assert len(full) == 3

    # Дефолт (без limit) — тоже весь список, пока задач < 100.
    default = execute_tool("list_tasks", {}, store, frozenset({"tasks:read"}), "op-test")
    assert len(default) == 3

    paged = execute_tool(
        "list_tasks", {"limit": 2, "offset": 1}, store, frozenset({"tasks:read"}), "op-test"
    )
    assert len(paged) == 2
    assert [c["id"] for c in paged] == [c["id"] for c in full[1:3]]

    with pytest.raises(ValueError, match="limit"):
        execute_tool("list_tasks", {"limit": -1}, store, frozenset({"tasks:read"}), "op-test")


def test_get_summary_via_dispatch(store: ChronosTaskStore) -> None:
    """get_summary: счётчики колонок + audit_tasks несёт summary в ответе."""
    store.create_task(
        project="talos",
        title="[summary] Single task: kanban counts",
        description=_DESC,
        priority="high",
        column="Ready",
    )
    result = execute_tool(
        "get_summary", {"project": "talos"}, store, frozenset({"tasks:read"}), "op-test"
    )
    assert result["project"] == "talos"
    assert result["summary"]["Ready"] == 1
    assert sum(result["summary"].values()) == 1

    audit = execute_tool(
        "audit_tasks", {"project": "talos"}, store, frozenset({"tasks:read"}), "op-test"
    )
    assert "summary" in audit
    assert audit["summary"]["Ready"] == 1
