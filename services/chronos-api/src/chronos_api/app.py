"""chronos-api — HTTP-фасад домена Chronos (ADR-0011).

Единая точка входа платформенного контура:
  /mcp    — MCP streamable-HTTP (инструменты chronos__*);
  /api/*  — REST для потребителей без MCP (aegis task, link_commit_task);
  /healthz, /metrics — живость и метрики;
  Materializer — потребитель шины (recon./attack./bot. → карточки) и издатель
  chronos.card_* через transactional outbox (стор пишет public.outbox_events).

Стор — один на все каналы: ChronosPgTaskStore при CHRONOS_PG_DSN, иначе SQLite.
"""

from __future__ import annotations

import os
from collections import Counter
from contextlib import asynccontextmanager
from pathlib import Path

from chronos_mcp.server import DB_PATH, TOOLS
from chronos_mcp.server import server as mcp_server
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, PlainTextResponse
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from starlette.routing import Mount

from chronos_api.rest import router as rest_router

# stateless + json: контейнер без sticky-сессий, JSON-RPC ответами без SSE
session_manager = StreamableHTTPSessionManager(
    app=mcp_server, event_store=None, json_response=True, stateless=True
)

_REQ_COUNTS: Counter[str] = Counter()
_materializer = None


@asynccontextmanager
async def _lifespan(_: FastAPI):
    async with session_manager.run():
        nats_url = os.environ.get("NATS_URL")
        if nats_url:
            from chronos_api.bus import Materializer

            global _materializer
            _materializer = Materializer(
                nats_url=nats_url,
                user=os.environ.get("NATS_USER", ""),
                password=os.environ.get("NATS_PASSWORD", ""),
                store=_get_store(),
            )
            await _materializer.start()
        yield
        if _materializer:
            await _materializer.stop()


def _get_store():
    from chronos_mcp.server import get_store

    return get_store()


app = FastAPI(
    title="chronos-api",
    version="0.3.0",
    lifespan=_lifespan,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    # OTel-экспорт настраивается платформенным контуром (Tempo) — без auto-конфига
    telemetry={"auto_configure": False},
)
app.include_router(rest_router)


@app.middleware("http")
async def _count_requests(request: Request, call_next):
    _REQ_COUNTS[f"{request.method} {request.url.path}"] += 1
    return await call_next(request)


def _db_state() -> dict[str, object]:
    """Честный отчёт хранилища: PG (CHRONOS_PG_DSN) или SQLite (CHRONOS_DB_PATH)."""
    dsn = os.environ.get("CHRONOS_PG_DSN", "")
    if dsn:
        return {"kind": "postgres", "schema": "chronos", "host": dsn.split("@")[-1].split("/")[0]}
    db = DB_PATH or os.environ.get("CHRONOS_DB_PATH", "")
    path = Path(db) if db else None
    return {
        "kind": "sqlite",
        "path": str(path) if path else "",
        "exists": bool(path and path.exists()),
    }


@app.get("/healthz")
def healthz() -> JSONResponse:
    """Живость сервиса. 503, если хранилище не сконфигурировано."""
    db = _db_state()
    configured = bool(db.get("kind") == "postgres" or db.get("path"))
    if not configured:
        return JSONResponse(
            status_code=503,
            content={
                "status": "degraded",
                "reason": "не задан CHRONOS_PG_DSN или CHRONOS_DB_PATH",
                "db": db,
            },
        )
    return JSONResponse(
        content={"status": "ok", "service": "chronos-api", "tools": len(TOOLS), "db": db}
    )


def _render_metrics() -> str:
    lines = [
        "# HELP chronos_api_up Сервис запущен и отвечает",
        "# TYPE chronos_api_up gauge",
        "chronos_api_up 1",
        "# HELP chronos_api_tools_total MCP-инструментов на /mcp",
        "# TYPE chronos_api_tools_total gauge",
        f"chronos_api_tools_total {len(TOOLS)}",
        "# HELP chronos_api_http_requests_total HTTP-запросы по методу и пути",
        "# TYPE chronos_api_http_requests_total counter",
    ]
    for key in sorted(_REQ_COUNTS):
        method, _, path = key.partition(" ")
        lines.append(
            f'chronos_api_http_requests_total{{method="{method}",path="{path}"}} {_REQ_COUNTS[key]}'
        )
    return "\n".join(lines) + "\n"


@app.get("/metrics")
def metrics() -> PlainTextResponse:
    return PlainTextResponse(_render_metrics(), media_type="text/plain; version=0.0.4")


class _MCPDispatcher:
    """Raw-ASGI диспетчер: точный путь /mcp и /mcp/ без Starlette-редиректа 307."""

    async def __call__(self, scope, receive, send):
        if scope.get("path", "").rstrip("/") == "/mcp":
            await session_manager.handle_request(scope, receive, send)
        else:
            await JSONResponse({"error": "not found"}, status_code=404)(scope, receive, send)


# MCP streamable-HTTP: сырой ASGI Mount в конце списка маршрутов —
# /healthz и /metrics отрабатывают раньше; manager сам шлёт ответ.
app.router.routes.append(Mount("", app=_MCPDispatcher()))

__all__ = ["app"]
