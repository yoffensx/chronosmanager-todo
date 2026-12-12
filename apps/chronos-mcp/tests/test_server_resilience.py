"""Устойчивость chronos-mcp: битый стор не убивает каталог и процесс.

Регрессия: list_tools форсил _store() (миграции при первом открытии БД) —
недоступная БД роняла каталог целиком, клиент помечал сервер мёртвым
на всю сессию, и задачи переставали записываться через MCP.
"""

from __future__ import annotations

import asyncio
import time
from types import SimpleNamespace

import pytest

from chronos_mcp import server


def _params(name: str, arguments: dict | None = None) -> SimpleNamespace:
    return SimpleNamespace(name=name, arguments=arguments or {})


def _ctx() -> SimpleNamespace:
    return SimpleNamespace(meta=None, session=None)


def test_list_tools_survives_broken_store(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[int] = []

    def broken_store() -> None:
        calls.append(1)
        raise RuntimeError("db gone")

    monkeypatch.setattr(server, "_store", broken_store)

    result = asyncio.run(server.list_tools(None, None))

    assert len(result.tools) > 20
    assert calls == [], "tools/list не должен инициализировать стор"


def test_call_tool_exception_becomes_error_text(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def boom(*args: object, **kwargs: object) -> None:
        raise RuntimeError("db gone")

    monkeypatch.setattr(server, "dispatch_tool", boom)

    result = asyncio.run(server.call_tool(_ctx(), _params("list_projects")))

    text = result.content[0].text
    assert text.startswith("Error:")
    assert "db gone" in text


def test_call_tool_timeout_returns_guidance_text(monkeypatch: pytest.MonkeyPatch) -> None:
    def slow(*args: object, **kwargs: object) -> dict:
        time.sleep(2)
        return {}

    monkeypatch.setattr(server, "dispatch_tool", slow)
    monkeypatch.setattr(server, "audit_tool_call", lambda *args, **kwargs: None)
    monkeypatch.setenv("CHRONOS_LONG_TOOL_TIMEOUT", "0.1")

    result = asyncio.run(server.call_tool(_ctx(), _params("run_gate")))

    assert "timed out" in result.content[0].text
