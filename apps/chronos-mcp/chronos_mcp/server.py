"""Chronos MCP Server — тонкая точка входа и протокольный сервер (SLOC <= 150)."""

from __future__ import annotations

import json
import os
import sys
import uuid as _uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from chronos_store.chronos_sqlite import (
    ChronosTaskStore,
    default_chronos_db_path,
)
from chronos_mcp.board_resolver import (
    invalidate_routing_cache,
    resolve_board_with_source,
    resolve_default_board,
)
from chronos_mcp.dispatch import execute_tool
from chronos_mcp.piggybacking import format_focus_footer, wrap_auto_inject_banner
from chronos_mcp.schemas import TOOLS
from chronos_mcp.task_enhancer import normalize_task_description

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
    perms: frozenset[str] = field(default_factory=lambda: frozenset({"tasks:read", "tasks:write", "gates:run"}))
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


# Инструменты, открывающиеся только после закрытия всех подзадач (Phase-Aware Masking).
_FINAL_PHASE_TOOLS = frozenset({"finalize_task", "run_all_gates"})


def _subtask_done(sub: Any) -> bool:
    if isinstance(sub, dict):
        return bool(sub.get("done"))
    return bool(getattr(sub, "done", False))


def get_phase_tools(store: Any) -> list[dict]:
    """Возвращает model-visible подмножество TOOLS по фазе активной задачи.

    - Нет активной задачи: скрыты finalize_task/run_all_gates (фаза планирования).
    - Активна + есть незакрытые подзадачи: скрыты finalize_task/run_all_gates.
    - Активна + все подзадачи закрыты (или их нет): полный каталог.
    """
    try:
        active = store.get_active_task()
    except Exception:
        active = None
    if active is None:
        return [t for t in TOOLS if t["name"] not in _FINAL_PHASE_TOOLS]
    try:
        if hasattr(store, "list_subtasks"):
            subs = store.list_subtasks(active.id)
        else:
            subs = store.get_subtasks(active.id)
    except Exception:
        subs = []
    subs = list(subs or [])
    if subs and not all(_subtask_done(s) for s in subs):
        return [t for t in TOOLS if t["name"] not in _FINAL_PHASE_TOOLS]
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


def create_server() -> Server:
    if Server is None:
        raise RuntimeError("MCP package not installed")
    server = Server("chronos")

    @server.list_tools()
    async def list_tools():
        return [_as_tool(t) for t in get_phase_tools(_store())]

    @server.call_tool()
    async def call_tool(name: str, arguments: dict):
        try:
            res = dispatch_tool(name, arguments)
            out_str = json.dumps(res, ensure_ascii=False, indent=2) if not isinstance(res, str) else res
            footer = format_focus_footer(_store())
            text = f"{out_str}\n\n{footer}" if footer else out_str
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
