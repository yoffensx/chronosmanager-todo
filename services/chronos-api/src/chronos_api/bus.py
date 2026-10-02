"""Materializer — потребитель шины aegis_event_bus (ADR-0011).

Подписка на платформенные события, которые должны материализоваться в карточки:
  platform.recon.scope_blocked.v1   → карточка [recon] в To Do
  platform.recon.infra_drift.v1     → карточка [recon] в To Do
  platform.attack.vuln_confirmed.v1 → карточка [attack] в To Do
  platform.bot.run_completed.v1 (ok=false) → карточка [bot] в To Do

Каждая карточка несёт aggregate_ref = EventEnvelope.aggregate_id — обратная
ссылка на источник. Идемпотентность: дедуп по event_id через
public.consumed_events (INSERT ... ON CONFLICT DO NOTHING).

Стор — ChronosPgTaskStore (та же фабрика, что MCP/REST). Публикация исходящих
chronos.card_* — через transactional outbox (стор), НЕ через этот клиент.
"""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from typing import Any

log = logging.getLogger("chronos.materializer")

# Домены → префикс заголовка карточки (борд платформы — aegis-platform).
MAPPING: dict[str, str] = {
    "platform.recon.scope_blocked.v1": "[recon]",
    "platform.recon.infra_drift.v1": "[recon]",
    "platform.attack.vuln_confirmed.v1": "[attack]",
    "platform.bot.run_completed.v1": "[bot]",
}
FILTER_SUBJECTS = list(MAPPING)


class Materializer:
    """Durable-подписчик PLATFORM_EVENTS; перезапускается с backoff при сбоях."""

    def __init__(
        self, nats_url: str, user: str, password: str, store, board: str = "aegis-platform"
    ) -> None:
        self._url = nats_url
        self._user = user
        self._password = password
        self._store = store
        self._board = board
        self._task: asyncio.Task | None = None

    async def start(self) -> None:
        self._task = asyncio.create_task(self._run_forever())

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass

    async def _run_forever(self) -> None:
        import nats
        from nats.errors import TimeoutError as NatsTimeoutError
        from nats.js import errors as js_errors
        from nats.js.api import AckPolicy, ConsumerConfig, StreamConfig

        # Бюджеты стрима ДОЛЖНЫ совпадать с outbox-publisher.ts платформы
        # (контракт: ops-meta packages/contracts/event-bus/subjects.py) —
        # конфликт конфигураций недопустим, стрим создаёт подключившийся первым.
        STREAM_MAX_BYTES = 2 * 1024**3
        STREAM_MAX_MSGS_PER_SUBJECT = 100_000
        MAX_PAYLOAD_BYTES = 256 * 1024

        backoff = 2
        while True:
            try:
                nc = await nats.connect(
                    servers=[self._url],
                    user=self._user,
                    password=self._password,
                    name="chronos-materializer",
                    reconnect_time_wait=backoff,
                    max_reconnect_attempts=-1,
                )
                js = nc.jetstream()
                # Стрим PLATFORM_EVENTS создаём, если платформа ещё не подняла
                # его (chronos-api может стартовать раньше outbox-publisher'а).
                try:
                    await js.stream_info("PLATFORM_EVENTS")
                except js_errors.NotFoundError:
                    await js.add_stream(
                        StreamConfig(
                            name="PLATFORM_EVENTS",
                            subjects=["platform.>"],
                            max_bytes=STREAM_MAX_BYTES,
                            max_msgs_per_subject=STREAM_MAX_MSGS_PER_SUBJECT,
                            max_msg_size=MAX_PAYLOAD_BYTES,
                        )
                    )
                    log.info("materializer: создан стрим PLATFORM_EVENTS")
                # Дедуп-фильтр по 4 событиям одним durable-консьюмером
                cfg = ConsumerConfig(
                    durable_name="chronos-materializer",
                    filter_subjects=FILTER_SUBJECTS,
                    ack_policy=AckPolicy.EXPLICIT,
                    max_deliver=10,
                )
                try:
                    await js.add_consumer("PLATFORM_EVENTS", config=cfg)
                except js_errors.BadRequestError:
                    await js.update_consumer("PLATFORM_EVENTS", config=cfg)
                sub = await js.pull_subscribe(
                    "platform.>",
                    durable="chronos-materializer",
                    stream="PLATFORM_EVENTS",
                )
                log.info("materializer: подписан %s (board=%s)", FILTER_SUBJECTS, self._board)
                backoff = 2
                while True:
                    try:
                        msgs = await sub.fetch(batch=25, timeout=5)
                    except NatsTimeoutError:
                        continue  # пустая очередь — норма, ждём дальше
                    for msg in msgs:
                        try:
                            await self._handle(msg.data)
                            await msg.ack()
                        except Exception:
                            log.exception("materializer: обработка события упала")
                            await msg.nak()
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 — NATS/стрим может отсутствовать; ретраим
                log.warning(
                    "materializer: сбой (%s: %s), повтор через %ss",
                    type(exc).__name__,
                    exc,
                    backoff,
                )
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, 60)

    async def _handle(self, data: bytes) -> None:
        envelope: dict[str, Any] = json.loads(data)
        subject = envelope.get("type") or ""
        prefix = MAPPING.get(subject)
        if not prefix:
            return
        payload: dict[str, Any] = envelope.get("payload") or {}
        if subject == "platform.bot.run_completed.v1" and payload.get("ok", False):
            return  # успешные прогоны не материализуем (ADR-0011)
        event_id: str = envelope.get("eventId") or envelope.get("event_id") or ""
        aggregate = envelope.get("aggregateId") or envelope.get("aggregate_id") or ""
        if not event_id or not aggregate:
            log.warning("materializer: конверт без eventId/aggregateId: %s", subject)
            return
        if not self._claim(event_id):
            return  # дубликат — уже материализовано
        title = f"{prefix} {aggregate}"
        description = (
            f"Материализовано из шины (`{subject}`).\n\n"
            f"```json\n{json.dumps(payload, ensure_ascii=False, indent=2)[:4000]}\n```\n"
        )
        card = self._store.create_task(
            project=self._board, title=title, column="To Do", description=description
        )
        log.info(
            "materializer: карточка %s создана из %s (aggregate=%s)", card.id, subject, aggregate
        )

    def _claim(self, event_id: str) -> bool:
        """Дедуп: первый INSERT по event_id возвращается победителем (consumed_events)."""
        with self._store._conn() as con:
            cur = con.execute(
                "INSERT INTO public.consumed_events (event_id) VALUES (%s)"
                " ON CONFLICT (event_id) DO NOTHING RETURNING event_id",
                (uuid.UUID(event_id),),
            )
            return cur.fetchone() is not None
