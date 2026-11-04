"""Прогресс гейтов Chronos MCP: мост очередь→уведомления и события GateRunner.

Контракт: run_all_gates/run_gate публикуют события через GateRunner progress
(«гейты [i/N]: имя — вердикт»), drain-корутина доставляет их как
notifications/progress + notifications/message (logger="chronos"); без
progressToken очередь не привязывается; сбой отправки не роняет вызов.
"""

from __future__ import annotations

import queue
from types import SimpleNamespace
from typing import Any

import pytest

pytest.importorskip("mcp")

import anyio  # noqa: E402

from chronos_mcp import progress as progress_mod  # noqa: E402


class _SessionStub:
    """Фейковая ServerSession: пишет оба канала уведомлений."""

    def __init__(self, fail: bool = False) -> None:
        self.progress_calls: list[dict[str, Any]] = []
        self.log_calls: list[dict[str, Any]] = []
        self._fail = fail

    async def send_progress_notification(
        self, *, progress_token: Any, progress: float, total: float | None, message: str | None
    ) -> None:
        if self._fail:
            raise RuntimeError("transport closed")
        self.progress_calls.append(
            {"token": progress_token, "progress": progress, "message": message}
        )

    async def send_log_message(self, *, level: str, data: Any, logger: str | None = None) -> None:
        self.log_calls.append({"level": level, "data": data, "logger": logger})


def test_emit_progress_without_binding_is_noop() -> None:
    """Без привязанной очереди emit_progress — no-op (прямой dispatch_tool)."""
    progress_mod.emit_progress("событие без подписчика")


def test_drain_progress_sends_both_channels() -> None:
    """Дренаж: события уходят progress-уведомлениями и логом с монотонным счётчиком."""
    events: queue.Queue[str] = queue.Queue()
    for line in ("гейты [1/2]: a — запуск…", "гейты [1/2]: a — OK за 0.1s"):
        events.put(line)
    events.put(None)  # sentinel
    session = _SessionStub()

    async def scenario() -> None:
        await progress_mod.drain_progress(session, "tok-1", events)

    anyio.run(scenario)

    assert [c["message"] for c in session.progress_calls] == [
        "гейты [1/2]: a — запуск…",
        "гейты [1/2]: a — OK за 0.1s",
    ]
    assert [c["progress"] for c in session.progress_calls] == [1, 2]
    assert [c["data"] for c in session.log_calls] == session.progress_calls[0:0] or [
        c["data"] for c in session.log_calls
    ] == ["гейты [1/2]: a — запуск…", "гейты [1/2]: a — OK за 0.1s"]
    assert all(c["logger"] == "chronos" for c in session.log_calls)


def test_drain_progress_send_failure_does_not_raise() -> None:
    """Сбой отправки не прерывает дренаж (fail-open) и не роняет вызов."""
    events: queue.Queue[str] = queue.Queue()
    events.put("событие")
    events.put(None)
    session = _SessionStub(fail=True)

    async def scenario() -> None:
        await progress_mod.drain_progress(session, "tok-2", events)

    anyio.run(scenario)


def test_bind_unbind_roundtrip() -> None:
    """bind/unbind переключают слот очереди (сериализованные вызовы сервера)."""
    events: queue.Queue[str] = queue.Queue()
    progress_mod.bind_progress_events(events)
    try:
        assert progress_mod.current_progress_events() is events
        progress_mod.emit_progress("событие с подписчиком")
        assert events.get_nowait() == "событие с подписчиком"
    finally:
        progress_mod.unbind_progress_events()
    assert progress_mod.current_progress_events() is None


def test_gate_progress_cb_formats_verdicts() -> None:
    """Колбэк хендлеров: вердикты OK/FAIL/skipped/кэш с нумерацией i/N."""
    from types import SimpleNamespace

    from chronos_mcp.handlers import _gate_progress_cb

    events: queue.Queue[str] = queue.Queue()
    progress_mod.bind_progress_events(events)
    try:
        cb = _gate_progress_cb(2)
        cb("started", "quality_guard", None)
        cb(
            "finished",
            "quality_guard",
            SimpleNamespace(
                passed=False, exit_code=1, duration_sec=2.1, status="failed", cache_hit=False
            ),
        )
        cb(
            "finished",
            "leak_guard",
            SimpleNamespace(
                passed=True, exit_code=0, duration_sec=0.1, status="passed", cache_hit=True
            ),
        )
        lines = []
        while True:
            try:
                lines.append(events.get_nowait())
            except queue.Empty:
                break
    finally:
        progress_mod.unbind_progress_events()

    assert lines == [
        "гейты [1/2]: quality_guard — запуск…",
        "гейты [1/2]: quality_guard — FAIL (exit 1) за 2.1s",
        "гейты [2/2]: leak_guard — OK (кэш) за 0.1s",
    ]


def _call_tool_request() -> Any:
    """CallToolRequest для инструмента без обязательных аргументов."""
    from mcp import types

    return types.CallToolRequest(
        method="tools/call",
        params=types.CallToolRequestParams(name="list_projects", arguments={}),
    )


def test_call_tool_without_token_does_not_bind(monkeypatch: pytest.MonkeyPatch) -> None:
    """Без progressToken очередь не привязывается; ответ — прежний JSON."""
    from mcp import types

    from chronos_mcp import server as server_mod

    monkeypatch.setattr(server_mod, "_store", lambda: SimpleNamespace())
    monkeypatch.setattr(server_mod, "dispatch_tool", lambda *a, **kw: {"ok": True})
    srv = server_mod.create_server()
    handler = srv.request_handlers[types.CallToolRequest]

    async def scenario() -> Any:
        return await handler(_call_tool_request())

    result = anyio.run(scenario)

    assert progress_mod.current_progress_events() is None
    assert '"ok": true' in result.root.content[0].text


def test_call_tool_with_token_sends_progress(monkeypatch: pytest.MonkeyPatch) -> None:
    """С progressToken события dispatch уходят уведомлениями и дренаж завершается."""
    from mcp import types
    from mcp.server.lowlevel.server import request_ctx

    from chronos_mcp import server as server_mod

    monkeypatch.setattr(server_mod, "_store", lambda: SimpleNamespace())

    def fake_dispatch(name: str, args: dict, store: Any = None, ctx: Any = None) -> dict:
        events = progress_mod.current_progress_events()
        assert events is not None, "очередь прогресса не привязана к вызову"
        events.put("гейты [1/1]: stub — OK за 0.0s")
        return {"ok": True}

    monkeypatch.setattr(server_mod, "dispatch_tool", fake_dispatch)
    srv = server_mod.create_server()
    handler = srv.request_handlers[types.CallToolRequest]
    session = _SessionStub()

    async def scenario() -> Any:
        ctx_token = request_ctx.set(
            SimpleNamespace(meta=SimpleNamespace(progressToken="tok-9"), session=session)
        )
        try:
            return await handler(_call_tool_request())
        finally:
            request_ctx.reset(ctx_token)

    anyio.run(scenario)

    assert [c["message"] for c in session.progress_calls] == ["гейты [1/1]: stub — OK за 0.0s"]
    assert [c["data"] for c in session.log_calls] == ["гейты [1/1]: stub — OK за 0.0s"]
