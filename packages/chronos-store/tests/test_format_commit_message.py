"""Тесты для тулзы format_commit_message и чистого ядра commit_formatter."""

from __future__ import annotations

from pathlib import Path

from chronos_mcp.commit_formatter import (
    clean_commit_summary,
    format_commit_from_task,
    format_short_task_id,
    infer_commit_scope,
    infer_commit_type,
)
from chronos_mcp.handlers import format_commit_message_handler
from chronos_mcp.schemas import TOOLS, tool_registry
from chronos_mcp.server import dispatch_tool

from chronos_store.chronos_sqlite import ChronosTaskStore
from chronos_store.entities import Subtask, TaskCard


def test_format_short_task_id() -> None:
    assert format_short_task_id("1e336936-abcd-1234-5678-9abcdef01234") == "1e336936"
    assert format_short_task_id("b630692a") == "b630692a"
    assert format_short_task_id("task-1") == "task-1"


def test_infer_commit_type() -> None:
    assert infer_commit_type("fix: resolve race condition in cache") == "fix"
    assert infer_commit_type("refactor(core): extract pure parser") == "refactor"
    assert infer_commit_type("[fix] repair broken link") == "fix"
    assert infer_commit_type("[docs] update architecture readme") == "docs"
    assert infer_commit_type("[test] add tests for edge cases") == "test"
    assert infer_commit_type("Исправление ошибки валидации токена") == "fix"
    assert infer_commit_type("Рефакторинг слоя адаптеров") == "refactor"
    assert infer_commit_type("Добавить новую функциональность генерации") == "feat"


def test_infer_commit_scope() -> None:
    assert infer_commit_scope("feat(mcp): new tool") == "mcp"
    assert (
        infer_commit_scope("[chronos-mcp] add commit formatter", board="chronosmanager-todo")
        == "chronos-mcp"
    )
    assert infer_commit_scope("simple task title", board="ops-meta") == "ops"
    assert infer_commit_scope("simple task title", board="athena-brain") == "brain"
    assert infer_commit_scope("simple task title", board="behemoth-pentest") == "pentest"
    assert infer_commit_scope("simple task title", board="") == ""


def test_clean_commit_summary() -> None:
    assert clean_commit_summary("[ops] [mcp] feat: my awesome feature") == "my awesome feature"
    assert clean_commit_summary("fix: repair broken pipe") == "repair broken pipe"
    assert (
        clean_commit_summary("[chronos-mcp] Тулза format_commit_message")
        == "Тулза format_commit_message"
    )


def test_format_commit_from_task_complete() -> None:
    card = TaskCard(
        id="a1b2c3d4-5678-90ef-ghij-klmnopqrstuv",
        title="[chronos-mcp] Тулза format_commit_message: генератор коммит-сообщений",
        status="In Progress",
        description="Генератор коммит-сообщений по карточке Chronos SSOT.\nКритерии готовности: тесты пройдены.",
        invariants=["diff <= 250 строк", "pure core without I/O"],
        gates=["test_tamper_guard", "quality_guard"],
        subtasks=[
            Subtask(id="s1", title="Реализация commit_formatter.py", done=True),
            Subtask(id="s2", title="Интеграция в server.py и schemas.py", done=True),
            Subtask(id="s3", title="Unit-тесты", done=False),
        ],
        board="chronosmanager-todo",
    )

    res = format_commit_from_task(card)
    assert res.task_id == "a1b2c3d4-5678-90ef-ghij-klmnopqrstuv"
    assert res.scope == "chronos-mcp"
    assert res.type == "feat"
    assert "closes: a1b2c3d4" in res.header
    assert "Subtasks completed:" in res.body
    assert "- [x] Реализация commit_formatter.py" in res.body
    assert "- [ ] Unit-тесты" in res.body
    assert "Invariants:" in res.body
    assert "- diff <= 250 строк" in res.body
    assert "Gates: test_tamper_guard, quality_guard" in res.body
    assert "Task-Id: a1b2c3d4-5678-90ef-ghij-klmnopqrstuv" in res.footer
    assert "Board: chronosmanager-todo" in res.footer


def test_format_commit_actions_and_overrides() -> None:
    card = TaskCard(
        id="b630692a",
        title="[ops] fix: broken database migration script",
        status="Done",
        description="Починили скрипт миграции базы данных.",
        board="ops-meta",
    )

    # Action: fixes
    res_fixes = format_commit_from_task(card, action="fixes")
    assert res_fixes.header.startswith(
        "fix(ops): broken database migration script [fixes: b630692a]"
    )

    # Action: refs / task
    res_refs = format_commit_from_task(card, action="refs")
    assert res_refs.header.startswith("fix(ops): broken database migration script [task: b630692a]")

    # Action: none
    res_none = format_commit_from_task(card, action="none")
    assert res_none.header == "fix(ops): broken database migration script"

    # Overrides and breaking change
    res_custom = format_commit_from_task(
        card,
        override_type="chore",
        override_scope="db",
        override_summary="manual schema fix",
        breaking_change="drops legacy columns table",
        extra_body="Additional operational note.",
    )
    assert res_custom.header.startswith("chore(db): manual schema fix [closes: b630692a]")
    assert "BREAKING CHANGE: drops legacy columns table" in res_custom.body
    assert "Additional operational note." in res_custom.body


def test_format_commit_message_handler_with_sqlite_store(tmp_path: Path) -> None:
    db_file = tmp_path / "test_chronos.db"
    store = ChronosTaskStore(str(db_file))

    card = store.create_task(
        project="chronosmanager-todo",
        title="[mcp] Add format_commit_message tool",
        column="In Progress",
        description="Detailed specification for commit message generation tool.",
        priority="high",
    )
    store.create_subtask(card.id, "Implement commit formatter logic")
    store.create_subtask(card.id, "Register tool schema in TOOLS")

    # Вызов по явному ID
    result = format_commit_message_handler(store, {"id": card.id})
    assert result["task_id"] == card.id
    assert result["type"] == "feat"
    assert result["scope"] == "mcp"
    assert f"[closes: {card.id[:8]}]" in result["header"]
    assert "Implement commit formatter logic" in result["commit_message"]

    # Вызов без ID — выбирает активную задачу в In Progress
    result_active = format_commit_message_handler(store, {})
    assert result_active["task_id"] == card.id

    # Проверка вызова через dispatch_tool
    import os

    os.environ["CHRONOS_DB_PATH"] = str(db_file)
    import chronos_mcp.server as srv

    srv._STORE_CACHE = store
    srv._STORE_DB_PATH = str(db_file)

    dispatch_res = dispatch_tool("format_commit_message", {"id": card.id})
    assert dispatch_res["task_id"] == card.id
    assert "commit_message" in dispatch_res


def test_tool_registry_metadata_for_format_commit_message() -> None:
    tool_names = [t["name"] for t in TOOLS]
    assert "format_commit_message" in tool_names

    by_id = {m["tool_id"]: m for m in tool_registry()}
    assert "format_commit_message" in by_id
    meta = by_id["format_commit_message"]
    assert meta["risk"] == "low"
    assert meta["model_visible"] is False
    assert len(str(meta["schema_hash"])) == 64
