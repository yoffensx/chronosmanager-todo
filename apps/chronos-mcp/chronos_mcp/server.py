"""Chronos MCP Server — тонкая точка входа и протокольный сервер (SLOC <= 150)."""

from __future__ import annotations

import asyncio
import json
import os
import queue
import uuid as _uuid
from dataclasses import dataclass, field
from typing import Any

from chronos_store.chronos_sqlite import (
    ChronosTaskStore,
    default_chronos_db_path,
)

from chronos_mcp.audit import audit_tool_call
from chronos_mcp.dispatch import execute_tool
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

# Длинные инструменты (гейты/финализация) не должны обрываться общим
# 120-секундным лимитом: cold unit_tests и хвост worktree-GC живут дольше,
# а worker-поток после таймаута не убивается. См. _tool_timeout_sec.
_LONG_RUNNING_TOOLS = frozenset({"finalize_task", "run_gate", "run_all_gates"})
DEFAULT_TOOL_TIMEOUT_SEC = 120.0
DEFAULT_LONG_TOOL_TIMEOUT_SEC = 600.0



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

    Zero-Trust аннотации (T1) из tool_registry_metadata: readOnlyHint для
    read-тулв (risk=low), destructiveHint для lifecycle/гейтов (risk=high).

    Инвариант: list_tools обязан отдавать типизированные Tool — сырые dict
    роняют tools/list на mcp>=1.10 ('dict' object has no attribute 'name').
    """
    if Tool is None:  # pragma: no cover
        return spec
    from mcp.types import ToolAnnotations

    from chronos_mcp.schemas import tool_registry_metadata

    risk = str(tool_registry_metadata(spec).get("risk", "medium"))
    annotations = ToolAnnotations(
        readOnlyHint=risk == "low",
        destructiveHint=risk == "high",
    )
    return Tool(
        name=spec["name"],
        description=spec.get("description") or spec["name"],
        inputSchema=spec.get("inputSchema") or {"type": "object", "properties": {}},
        annotations=annotations,
    )


def _store() -> ChronosTaskStore:
    global _STORE_CACHE, _STORE_DB_PATH
    db = os.environ.get("CHRONOS_DB_PATH") or (str(_DEFAULT_DB) if _DEFAULT_DB else "")
    if _STORE_CACHE is not None and _STORE_DB_PATH == db:
        return _STORE_CACHE
    _STORE_CACHE = ChronosTaskStore(db) if db else ChronosTaskStore()
    _STORE_DB_PATH = db
    return _STORE_CACHE


def _tool_timeout_sec(name: str) -> float:
    """Таймаут MCP-вызова с отдельным лимитом для длинных инструментов.

    Короткие инструменты — CHRONOS_TOOL_TIMEOUT (дефолт 120 с); гейты и
    финализация — CHRONOS_LONG_TOOL_TIMEOUT (дефолт 600 с). Невалидное или
    неположительное значение env трактуется как дефолт (fail-safe).
    """
    long_running = name in _LONG_RUNNING_TOOLS
    env_name = "CHRONOS_LONG_TOOL_TIMEOUT" if long_running else "CHRONOS_TOOL_TIMEOUT"
    default = DEFAULT_LONG_TOOL_TIMEOUT_SEC if long_running else DEFAULT_TOOL_TIMEOUT_SEC
    raw = os.environ.get(env_name)
    try:
        value = float(raw) if raw else default
    except ValueError:
        return default
    return value if value > 0 else default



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
        import contextlib

        from chronos_mcp.progress import (
            bind_progress_events,
            drain_progress,
            unbind_progress_events,
        )

        norm = _normalize_tool_name(name)
        ctx = ToolContext.from_env(arguments if isinstance(arguments, dict) else {})
        # Прогресс: токен/сессию захватываем до ухода dispatch в worker-поток.
        token: Any = None
        session: Any = None
        with contextlib.suppress(Exception):  # вне request-контекста — без прогресса
            request_ctx = server.request_context
            token = getattr(getattr(request_ctx, "meta", None), "progressToken", None)
            session = getattr(request_ctx, "session", None)
        events: queue.Queue[str] | None = None
        drain_task = None
        if token is not None and session is not None:
            events = queue.Queue()
            bind_progress_events(events)
            drain_task = asyncio.create_task(drain_progress(session, token, events))
        timeout_sec = _tool_timeout_sec(norm)
        try:
            res = await asyncio.wait_for(
                asyncio.to_thread(dispatch_tool, name, arguments, None, ctx),
                timeout=timeout_sec,
            )
            text = (
                json.dumps(res, ensure_ascii=False, indent=2) if not isinstance(res, str) else res
            )
        except asyncio.TimeoutError:
            text = (
                f"Error: Tool '{name}' timed out after {timeout_sec:.0f}s; "
                "the operation may still be running in the background — "
                "check the task state (get_task) before retrying."
            )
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
        finally:
            unbind_progress_events()
            if events is not None and drain_task is not None:
                events.put(None)  # sentinel: дренаж дочитывает и завершается
                with contextlib.suppress(Exception):
                    await asyncio.wait_for(asyncio.shield(drain_task), timeout=2.0)
                if not drain_task.done():
                    drain_task.cancel()
        if TextContent is None:  # pragma: no cover
            return [{"type": "text", "text": text}]
        return [TextContent(type="text", text=text)]

    return server


def get_store() -> ChronosTaskStore:
    """Публичный доступ к стору (compat: services/chronos-api)."""
    return _store()


def _configure_logging() -> None:
    """stderr-логирование по CHRONOS_LOG_LEVEL (дефолт WARNING; INFO — прогресс).

    Логгеры chronos.* объявлены в модулях, но раньше не настраивались —
    INFO/DEBUG терялись. Уровень из env, формат с именем логгера.
    """
    import logging
    import sys

    level_name = os.environ.get("CHRONOS_LOG_LEVEL", "WARNING").strip().upper()
    level = getattr(logging, level_name, None) if level_name else None
    logging.basicConfig(
        stream=sys.stderr,
        level=level if isinstance(level, int) else logging.WARNING,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )


# Compat-алиас для services/chronos-api (StreamableHTTPSessionManager):
# модульный экземпляр сервера; None при отсутствии MCP SDK.
server = create_server() if Server is not None else None


async def main():
    _configure_logging()
    server = create_server()
    from chronos_mcp.reaper import reap_interval_sec, run_reaper_loop

    reaper_task = None
    if reap_interval_sec() > 0:
        reaper_task = asyncio.create_task(run_reaper_loop(get_store))
    try:
        async with stdio_server() as (read_stream, write_stream):
            await server.run(read_stream, write_stream, server.create_initialization_options())
    finally:
        if reaper_task is not None:
            reaper_task.cancel()


if __name__ == "__main__":
    import asyncio

    asyncio.run(main())
