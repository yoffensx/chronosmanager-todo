"""Мост прогресса Chronos MCP: события из worker-потока → MCP-уведомления.

Долгие инструменты (run_gate/run_all_gates) исполняются в отдельном потоке
через asyncio.to_thread и молчат до финального ответа. Мост: хендлеры кладут
строки событий в привязанную очередь (bind_progress_events), drain-корутина
в call_tool дренирует её в notifications/progress (progressToken клиента) и
дублирует logging-уведомлениями (notifications/message, logger="chronos").

Инварианты:
  • fail-open: сбой любого уведомления не роняет вызов инструмента;
  • очередь без подписчика (прямой вызов dispatch_tool, тесты) — no-op;
  • слот один: инструменты сервера сериализованы (один dispatch за раз).
"""

from __future__ import annotations

import contextlib
import queue

_SENTINEL = None  # штатный конец потока событий

_events: queue.Queue[str | None] | None = None


def bind_progress_events(events: queue.Queue[str | None]) -> None:
    """Привязать очередь событий к текущему вызову (из call_tool)."""
    global _events
    _events = events


def unbind_progress_events() -> None:
    """Снять привязку очереди (в finally вызова)."""
    global _events
    _events = None


def current_progress_events() -> queue.Queue[str | None] | None:
    """Очередь текущего вызова; None — вызов вне MCP-обвязки."""
    return _events


def emit_progress(line: str) -> None:
    """Пуш события прогресса из worker-потока; без подписчика — no-op."""
    events = _events
    if events is not None:
        with contextlib.suppress(Exception):
            events.put(line)


async def drain_progress(session: object, token: object, events: queue.Queue[str | None]) -> None:
    """Дренаж очереди в progress- и logging-уведомления до sentinel.

    Invariants:
      • сбой отправки одного уведомления пропускается (fail-open);
      • отсутствие метода у сессии (старый SDK/стаб) — канал пропускается;
      • polling 0.25s: объём событий мал, поток не нужен.
    """
    import asyncio

    counter = 0
    while True:
        while True:
            try:
                item = events.get_nowait()
            except queue.Empty:
                break
            if item is _SENTINEL:
                return
            counter += 1
            with contextlib.suppress(Exception):
                send_progress = getattr(session, "send_progress_notification", None)
                if send_progress is not None:
                    await send_progress(
                        progress_token=token, progress=counter, total=None, message=item
                    )
            with contextlib.suppress(Exception):
                send_log = getattr(session, "send_log_message", None)
                if send_log is not None:
                    await send_log(level="info", data=item, logger="chronos")
        await asyncio.sleep(0.25)
