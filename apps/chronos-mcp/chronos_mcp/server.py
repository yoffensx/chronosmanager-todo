"""Chronos MCP Server — тонкая точка входа и протокольный сервер (SLOC <= 150)."""

from __future__ import annotations

import asyncio
import json
import os
import uuid as _uuid
from dataclasses import dataclass, field
from typing import Any

from chronos_store.chronos_sqlite import (
    ChronosTaskStore,
    default_chronos_db_path,
)

from chronos_mcp.audit import audit_tool_call
from chronos_mcp.dispatch import execute_tool
from chronos_mcp.piggybacking import format_focus_footer
from chronos_mcp.schemas import TOOLS

_STORE_CACHE: ChronosTaskStore | None = None
_STORE_DB_PATH: str | None = None

try:
    from mcp.server import Server
    from mcp.server.stdio import stdio_server
    from mcp.types import TextContent, Tool
except ImportError:  # pragma: no cover
    Server = None  # type: ignore[assignment, misc]
    TextContent = None  # type: ignore[assignment, misc]
    Tool = None  # type: ignore[assignment, misc]

_DEFAULT_DB = default_chronos_db_path()
DB_PATH = os.environ.get("CHRONOS_DB_PATH") or (str(_DEFAULT_DB) if _DEFAULT_DB else "")
_TOOL_NAMES = {tool["name"] for tool in TOOLS}
_TOOL_ALIASES = {f"chronos_{n}" for n in _TOOL_NAMES}
OUT_LIMIT = 20000
_SESSION_CTX_SENT: bool = False


@dataclass
class ToolContext:
    principal: str = "local-agent"
    perms: frozenset[str] = field(
        default_factory=lambda: frozenset({"tasks:read", "tasks:write", "gates:run"})
    )
    op_id: str = field(default_factory=lambda: _uuid.uuid4().hex[:8])

    @classmethod
    def from_env(cls, args: dict[str, Any]) -> ToolContext:
        perms = set(os.environ.get("TALOS_PERMS", "tasks:read,tasks:write,gates:run").split(","))
        return cls(principal=os.environ.get("TALOS_AGENT", "local-agent"), perms=frozenset(perms))


def _normalize_tool_name(name: str) -> str:
    if name.startswith("chronos__"):
        name = name[9:]
    elif name.startswith("chronos_"):
        name = name[8:]
    return name


def get_phase_tools(store: Any) -> list[dict]:
    """Возвращает полный каталог TOOLS.

    Маскирование tools/list отключено: клиенты MCP кэшируют список инструментов,
    а динамическое скрытие ломает схемы и вызывает рассинхрон с моделью.
    Валидация фазы задачи и незакрытых подзадач выполняется в finalize_task.
    """
    return list(TOOLS)


def _as_tool(spec: dict[str, Any]) -> Any:
    """Конвертирует dict-спецификацию из schemas.TOOLS в mcp.types.Tool.

    Инвариант: list_tools обязан отдавать типизированные Tool — сырые dict
    роняют tools/list на mcp>=1.10 ('dict' object has no attribute 'name').
    """
    if Tool is None:  # pragma: no cover
        return spec
    return Tool(
        name=spec["name"],
        description=spec.get("description") or spec["name"],
        inputSchema=spec.get("inputSchema") or {"type": "object", "properties": {}},
    )


def _store() -> ChronosTaskStore:
    global _STORE_CACHE, _STORE_DB_PATH
    db = os.environ.get("CHRONOS_DB_PATH") or (str(_DEFAULT_DB) if _DEFAULT_DB else "")
    if _STORE_CACHE is not None and _STORE_DB_PATH == db:
        return _STORE_CACHE
    _STORE_CACHE = ChronosTaskStore(db) if db else ChronosTaskStore()
    _STORE_DB_PATH = db
    return _STORE_CACHE


def dispatch_tool(
    name: str,
    args: dict[str, Any],
    store_override: ChronosTaskStore | None = None,
    ctx_override: ToolContext | None = None,
) -> Any:
    norm_name = _normalize_tool_name(name)
    call_args = dict(args or {})
    ctx = ctx_override or ToolContext.from_env(call_args)
    store = store_override or _store()
    return execute_tool(norm_name, call_args, store, ctx.perms, ctx.op_id)


_MUTATING_TOOLS = frozenset(
    {
        "update_subtask",
        "create_subtask",
        "move_task",
        "renew_lease",
        "release_lease",
        "finalize_task",
        "format_commit_message",
        "run_gate",
        "run_all_gates",
        "init_repo",
        "set_active_board",
        "delete_board",
        "update_task",
        "create_task",
    }
)


def create_server() -> Server:
    if Server is None:
        raise RuntimeError("MCP package not installed")
    server = Server("chronos")

    @server.list_tools()
    async def list_tools():
        return [_as_tool(t) for t in get_phase_tools(_store())]

    @server.call_tool()
    async def call_tool(name: str, arguments: dict):
        norm = _normalize_tool_name(name)
        ctx = ToolContext.from_env(arguments if isinstance(arguments, dict) else {})
        try:
            timeout_sec = float(os.environ.get("CHRONOS_TOOL_TIMEOUT", "120.0"))
            res = await asyncio.wait_for(
                asyncio.to_thread(dispatch_tool, name, arguments, None, ctx),
                timeout=timeout_sec,
            )
            out_str = (
                json.dumps(res, ensure_ascii=False, indent=2) if not isinstance(res, str) else res
            )
            if norm not in _MUTATING_TOOLS:
                session_arg = str((arguments or {}).get("session") or "")
                footer = await asyncio.to_thread(format_focus_footer, _store(), session_arg)
                text = f"{out_str}\n\n{footer}" if footer else out_str
            else:
                text = out_str
        except asyncio.TimeoutError:
            text = f"Error: Tool '{name}' timed out"
            # Поток с execute_tool убит по таймауту — квитанцию пишет транспорт
            await asyncio.to_thread(
                audit_tool_call,
                norm,
                accepted=False,
                rejection_class="timeout",
                session=ctx.principal,
                arguments=arguments if isinstance(arguments, dict) else {},
            )
        except PermissionError as exc:
            text = f"Error: {exc}"
        except Exception as exc:
            text = f"Error: {exc}"
        if TextContent is None:  # pragma: no cover
            return [{"type": "text", "text": text}]
        return [TextContent(type="text", text=text)]

    return server


async def main():
    server = create_server()
    async with stdio_server() as (read_stream, write_stream):
        await server.run(read_stream, write_stream, server.create_initialization_options())


if __name__ == "__main__":
    import asyncio

    asyncio.run(main())
