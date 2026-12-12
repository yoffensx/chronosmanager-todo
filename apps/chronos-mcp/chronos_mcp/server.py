"""Chronos MCP Server — тонкая точка входа и протокольный сервер (SLOC <= 150)."""

from __future__ import annotations

import asyncio
import json
import logging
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
logger = logging.getLogger("chronos.server")

try:
    from mcp.server import Server
    from mcp.server.stdio import stdio_server
    from mcp.types import (
        CallToolResult,
        ListToolsResult,
        TextContent,
        Tool,
        ToolAnnotations,
    )
except ImportError:  # pragma: no cover
    Server = None  # type: ignore[assignment, misc]
    CallToolResult = None  # type: ignore[assignment, misc]
    ListToolsResult = None  # type: ignore[assignment, misc]
    TextContent = None  # type: ignore[assignment, misc]
    Tool = None  # type: ignore[assignment, misc]
    ToolAnnotations = None  # type: ignore[assignment, misc]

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
    from chronos_mcp.schemas import tool_registry_metadata

    risk = str(tool_registry_metadata(spec).get("risk", "medium"))
    annotations = ToolAnnotations(
        read_only_hint=risk == "low",
        destructive_hint=risk == "high",
    )
    return Tool(
        name=spec["name"],
        description=spec.get("description") or spec["name"],
        input_schema=spec.get("inputSchema") or {"type": "object", "properties": {}},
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


async def list_tools(ctx: Any, params: Any) -> Any:
    """tools/list: каталог TOOLS с типизированными Tool и аннотациями.

    Стор здесь не нужен и не вызывается вовсе (get_phase_tools отдаёт
    статический каталог): инициализация стора на каталоге давала медленные
    коннекты (миграции при первом открытии БД) и риск зависания каталога
    при недоступной БД — клиент помечал сервер мёртвым на всю сессию.
    """
    if ListToolsResult is None:  # pragma: no cover
        raise RuntimeError("MCP package not installed")
    return ListToolsResult(tools=[_as_tool(t) for t in get_phase_tools(None)])


async def call_tool(ctx: Any, params: Any) -> Any:
    """tools/call: dispatch в worker-поток с таймаутом, аудитом и прогрессом."""
    import contextlib

    from chronos_mcp.progress import (
        bind_progress_events,
        drain_progress,
        unbind_progress_events,
    )

    if CallToolResult is None:  # pragma: no cover
        raise RuntimeError("MCP package not installed")
    name = str(getattr(params, "name", ""))
    raw_args = getattr(params, "arguments", None)
    arguments = raw_args if isinstance(raw_args, dict) else {}
    norm = _normalize_tool_name(name)
    meta = getattr(ctx, "meta", None)
    token = getattr(meta, "progress_token", None)
    session = getattr(ctx, "session", None)
    call_ctx = ToolContext.from_env(arguments)
    events: queue.Queue[str | None] | None = None
    drain_task = None
    if token is not None and session is not None:
        events = queue.Queue()
        bind_progress_events(events)
        drain_task = asyncio.create_task(drain_progress(session, token, events))
    timeout_sec = _tool_timeout_sec(norm)
    try:
        res = await asyncio.wait_for(
            asyncio.to_thread(dispatch_tool, name, arguments, None, call_ctx),
            timeout=timeout_sec,
        )
        text = (
            json.dumps(res, ensure_ascii=False, indent=2)
            if not isinstance(res, str)
            else res
        )
    except asyncio.TimeoutError:
        logger.warning("tool %s timed out after %.0fs (worker may still be running)", name, timeout_sec)
        text = (
            f"Error: Tool '{name}' timed out after {timeout_sec:.0f}s; "
            "the operation may still be running in the background — "
            "check the task state (get_task) before retrying."
        )
        await asyncio.to_thread(
            audit_tool_call,
            norm,
            accepted=False,
            rejection_class="timeout",
            session=call_ctx.principal,
            arguments=arguments,
        )
    except PermissionError as exc:
        logger.warning("tool %s permission denied: %s", name, exc)
        text = f"Error: {exc}"
    except Exception as exc:
        logger.warning("tool %s failed", name, exc_info=True)
        text = f"Error: {exc}"
    finally:
        unbind_progress_events()
        if events is not None and drain_task is not None:
            events.put(None)
            with contextlib.suppress(Exception):
                await asyncio.wait_for(asyncio.shield(drain_task), timeout=2.0)
            if not drain_task.done():
                drain_task.cancel()
    return CallToolResult(content=[TextContent(type="text", text=text)])


def create_server() -> Server:
    if Server is None:
        raise RuntimeError("MCP package not installed")
    return Server("chronos", on_list_tools=list_tools, on_call_tool=call_tool)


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

    try:
        asyncio.run(main())
    except Exception:
        _configure_logging()
        logger.exception("chronos MCP server crashed")
        raise SystemExit(1) from None
