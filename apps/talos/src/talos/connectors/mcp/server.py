"""TALOS MCP Server — единая точка входа инструментов агента (STDIO).

Объединяет два семейства инструментов под одним сервером ``talos-supervisor``:

1. Нативные инструменты супервизора (``talos_get_active_task``,
   ``talos_tick_subtask``, ``talos_run_gates``) — доступ к DAG-пайплайну и
   гейтам качества без файловых инструментов.
2. Полный контракт obsidian-todo (21 инструмент, включая chronos-алиасы
   ``list_boards``/``boardId``/``columnId``) — управление задачами Obsidian
   Vault через ``VaultFS``.

Диспетчеризация (``dispatch_tool``) отделена от MCP-транспорта и тестируется
без SDK; транспорт — низкоуровневый ``mcp.server`` со схемами из ``schemas``.

Запуск: ``python -m talos.connectors.mcp.server``.
Переменные окружения: ``OBSIDIAN_VAULT_PATH`` (по умолчанию ``D:\\STORAGEKIR``),
``PROJECTS_DIR_NAME`` (по умолчанию ``Projects``).
"""

from __future__ import annotations

import json
import os
import sys
from typing import Any

from talos.connectors.mcp.schemas import TOOLS
from talos.connectors.obsidian_todo import VaultFS

try:
    from mcp.server import Server
    from mcp.server.stdio import stdio_server
except ImportError:  # pragma: no cover - окружение без MCP SDK
    Server = None  # type: ignore[assignment, misc]

VAULT_PATH = os.environ.get("OBSIDIAN_VAULT_PATH", "D:\\STORAGEKIR")

_TOOL_NAMES = {tool["name"] for tool in TOOLS}


# ── Инструменты супервизора TALOS ───────────────────────────────────────────


def talos_get_active_task() -> str:
    """Оконная проекция активной задачи пайплайна (Windowed Slice)."""
    from talos.cli import TalosApp
    from talos.core.projector import WindowedContextProjector

    app = TalosApp()
    active = app.task_store.get_active_task()
    if not active:
        return "Нет активной задачи в статусе 'In Progress'."
    return WindowedContextProjector.project_task(active).to_yaml()


def talos_tick_subtask(subtask_title: str) -> str:
    """Отмечает выполненную подзадачу активной задачи TALOS."""
    from talos.cli import TalosApp

    app = TalosApp()
    active = app.task_store.get_active_task()
    if not active:
        return "Ошибка: нет активной задачи."
    ok = app.task_store.update_subtask(active.id, subtask_title, done=True)
    return "Подзадача отмечена выполненной." if ok else "Подзадача не найдена."


def talos_run_gates() -> str:
    """Прогоняет гейты качества и Anti-Cheat пайплайна TALOS."""
    from talos.cli import TalosApp

    app = TalosApp()
    lines = []
    for result in app.gate_runner.run_all():
        status = "PASS" if result.passed else "FAIL"
        lines.append(f"[{status}] {result.gate_name} ({result.duration_sec:.2f}s)")
        if not result.passed:
            lines.append(f"  Error: {result.error}\n  Output: {result.output}")
    return "\n".join(lines)


# ── Диспетчер контракта obsidian-todo ───────────────────────────────────────


def _vault() -> VaultFS:
    return VaultFS(VAULT_PATH)


def _scoped_subtask_id(args: dict[str, Any]) -> str | int | None:
    """Разрешает id подзадачи по контракту скоупинга (subtaskId > taskId+id)."""
    if args.get("subtaskId") is not None:
        return args["subtaskId"]
    if args.get("taskId") and args.get("id") is not None:
        return args["id"]
    return None


def _find_task_id_by_subtask(vault: VaultFS, subtask_id: str | int) -> str:
    """Легаси-поиск задачи по id подзадачи (числовые id "1","2" коллидируют между карточками)."""
    for task in vault.list_tasks():
        if any(str(s.id) == str(subtask_id) for s in task.subtasks):
            return task.id
    raise ValueError(f"Task for subtask {subtask_id} not found")


def dispatch_tool(name: str, args: dict[str, Any]) -> Any:
    """Исполняет MCP-инструмент по имени; возвращает JSON-совместимый результат.

    Args:
        name: имя инструмента из ``schemas.TOOLS``.
        args: аргументы вызова (алиасы уже разрешаются здесь, как в контракте).

    Raises:
        ValueError: неизвестный инструмент, отсутствуют обязательные аргументы
            или нарушены инварианты хранилища (неделимость, завершённость).
    """
    args = args or {}

    if name == "talos_get_active_task":
        return talos_get_active_task()
    if name == "talos_tick_subtask":
        return talos_tick_subtask(str(args["subtask_title"]))
    if name == "talos_run_gates":
        return talos_run_gates()

    vault = _vault()

    if name in ("list_projects", "list_boards"):
        return [p.to_dict() for p in vault.list_projects()]
    if name == "create_project":
        return vault.create_project(
            str(args["name"]), str(args.get("color") or "#4f46e5")
        ).to_dict()
    if name == "list_columns":
        project_key = args.get("project") or args.get("boardId") or args.get("projectSlug")
        return [c.to_dict() for c in vault.list_columns(project_key)]
    if name == "create_column":
        project_key = str(args.get("project") or args.get("boardId") or "")
        return vault.create_column(project_key, str(args["name"])).to_dict()
    if name == "list_tasks":
        project_key = args.get("project") or args.get("boardId") or args.get("projectSlug")
        column_key = args.get("column") or args.get("columnId") or args.get("columnName") or args.get("status")
        return [t.to_dict() for t in vault.list_tasks(project_key, column_key)]
    if name == "create_task":
        project_key = args.get("project") or args.get("boardId")
        return vault.create_task(
            title=str(args["title"]),
            project=str(project_key) if project_key else None,
            cwd=str(args.get("cwd")) if args.get("cwd") else os.getcwd(),
            column=args.get("column") or args.get("columnId") or args.get("status"),
            description=str(args["description"]) if args.get("description") else "",
            priority=args.get("priority") or "medium",
            labels=[str(x) for x in args["labels"]] if isinstance(args.get("labels"), list) else None,
            due_date=str(args["due_date"]) if args.get("due_date") else None,
            force=bool(args.get("force")),
        )
    if name == "update_task":
        updates: dict[str, Any] = {}
        for key in (
            "column", "columnId", "status", "title", "description", "priority",
            "labels", "completed_at", "completedAt", "due_date",
            "tokens_in", "tokens_out", "cost_est", "duration_sec", "force",
        ):
            if args.get(key) is not None:
                updates[key] = args[key]
        return vault.update_task(str(args["id"]), updates)
    if name == "delete_task":
        vault.delete_task(str(args["id"]))
        return {"success": True, "deleted": args["id"]}
    if name == "finalize_task":
        return vault.finalize_task(
            str(args["id"]),
            summary=str(args["summary"]) if args.get("summary") else None,
            cwd=str(args.get("cwd")) if args.get("cwd") else os.getcwd(),
            tokens_in=int(args["tokens_in"]) if args.get("tokens_in") is not None else None,
            tokens_out=int(args["tokens_out"]) if args.get("tokens_out") is not None else None,
            cost_est=float(args["cost_est"]) if args.get("cost_est") is not None else None,
            duration_sec=float(args["duration_sec"]) if args.get("duration_sec") is not None else None,
            force=bool(args.get("force")),
        )
    if name == "sync_dashboard":
        return {"success": True, "path": vault.sync_dashboard()}
    if name == "sync_changelog":
        return vault.sync_changelog(str(args["aegisRoot"]) if args.get("aegisRoot") else None)
    if name == "audit_tasks":
        return vault.audit_tasks(args.get("project") or args.get("boardId"))
    if name == "get_project_overview":
        project_key = str(args.get("project") or args.get("boardId") or "")
        if not project_key:
            raise ValueError("Missing required argument: project")
        return vault.get_project_overview(project_key, int(args.get("limit_done") or 5))
    if name == "search_tasks":
        query = str(args.get("query") or "")
        if not query:
            raise ValueError("Missing required argument: query")
        return vault.search_tasks(query, args.get("project") or args.get("boardId"), int(args.get("limit") or 10))
    if name == "list_subtasks":
        return vault.list_subtasks(str(args["taskId"]))
    if name == "create_subtask":
        return vault.create_subtask(str(args["taskId"]), str(args["title"]))
    if name == "update_subtask":
        scoped_id = _scoped_subtask_id(args)
        if args.get("taskId") and scoped_id is not None:
            return vault.update_subtask(
                str(args["taskId"]), scoped_id, bool(args.get("done")),
                str(args["title"]) if args.get("title") else None,
            )
        if args.get("id") is not None:
            legacy_task_id = _find_task_id_by_subtask(vault, args["id"])
            return vault.update_subtask(
                legacy_task_id, args["id"], bool(args.get("done")),
                str(args["title"]) if args.get("title") else None,
            )
        raise ValueError("Missing required arguments for update_subtask")
    if name == "delete_subtask":
        scoped_id = _scoped_subtask_id(args)
        if args.get("taskId") and scoped_id is not None:
            vault.delete_subtask(str(args["taskId"]), scoped_id)
        elif args.get("id") is not None:
            legacy_task_id = _find_task_id_by_subtask(vault, args["id"])
            vault.delete_subtask(legacy_task_id, args["id"])
        else:
            raise ValueError("Missing required arguments for delete_subtask")
        return {"success": True}
    if name == "list_labels":
        return vault.list_labels(args.get("project") or args.get("boardId"))
    if name == "create_label":
        return vault.create_label(
            str(args.get("project") or ""), str(args["name"]),
            str(args["color"]) if args.get("color") else None,
        )
    if name == "set_task_labels":
        labels = [str(x) for x in args["labels"]] if isinstance(args.get("labels"), list) else []
        return vault.set_task_labels(str(args["taskId"]), labels)

    raise ValueError(f"Unknown tool: {name}")


# ── MCP-транспорт (только при наличии SDK) ──────────────────────────────────

if Server is not None:

    server = Server("talos-supervisor")

    @server.list_tools()
    async def _list_tools() -> list:
        import mcp.types as types

        return [types.Tool(name=t["name"], description=t["description"], inputSchema=t["inputSchema"]) for t in TOOLS]

    @server.call_tool()
    async def _call_tool(name: str, arguments: dict[str, Any] | None) -> list:
        import mcp.types as types

        if name not in _TOOL_NAMES:
            raise ValueError(f"Unknown tool: {name}")
        try:
            result = dispatch_tool(name, arguments or {})
        except Exception as exc:
            raise ValueError(f"Error: {exc}") from exc
        text = result if isinstance(result, str) else json.dumps(result, ensure_ascii=False, indent=2, default=str)
        return [types.TextContent(type="text", text=text)]


def main() -> None:
    """Точка входа STDIO-сервера."""
    if Server is None:
        print("MCP SDK не установлен. Запустите: pip install mcp", file=sys.stderr)
        sys.exit(1)

    import asyncio

    async def _run() -> None:
        async with stdio_server() as (read_stream, write_stream):
            await server.run(read_stream, write_stream, server.create_initialization_options())

    print(
        f"[talos-supervisor] MCP via stdio. Obsidian Vault Projects: {VAULT_PATH}\\Projects",
        file=sys.stderr,
    )
    asyncio.run(_run())


if __name__ == "__main__":
    main()
