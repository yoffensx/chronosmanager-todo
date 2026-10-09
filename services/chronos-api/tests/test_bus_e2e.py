"""E2E шины chronos-api против реальных PostgreSQL + NATS JetStream (ADR-0011).

Покрывает два контура:
  1. Publisher: мутация стора → строка в public.outbox_events (та же транзакция);
  2. Materializer: событие platform.recon.infra_drift.v1 в JetStream → карточка.

Запуск:
  TEST_PG_DSN=postgresql://... TEST_NATS_URL=nats://127.0.0.1:4222 \
    python services/chronos-api/tests/test_bus_e2e.py -v

Без TEST_PG_DSN/TEST_NATS_URL — skip. PG должен содержать схему chronos
(16_chronos.sql) и outbox (13_outbox.sql); NATS — с JetStream.
"""

from __future__ import annotations

import asyncio
import json
import os
import unittest
import uuid

TEST_PG_DSN = os.environ.get("TEST_PG_DSN", "")
TEST_NATS_URL = os.environ.get("TEST_NATS_URL", "")


@unittest.skipUnless(TEST_PG_DSN and TEST_NATS_URL, "нужны TEST_PG_DSN и TEST_NATS_URL")
class BusE2ETest(unittest.TestCase):
    admin_dsn = TEST_PG_DSN

    def setUp(self) -> None:
        import psycopg
        from chronos_store.chronos_pg import ChronosPgTaskStore

        with psycopg.connect(self.admin_dsn, autocommit=True) as con:
            con.execute(
                "TRUNCATE public.outbox_events, public.consumed_events,"
                " chronos.card_labels, chronos.subtasks, chronos.cards,"
                " chronos.columns, chronos.boards, chronos.labels,"
                " chronos.calendar_events, chronos.calendars, chronos.templates CASCADE"
            )
        self.store = ChronosPgTaskStore(self.admin_dsn)

    def test_publisher_outbox_rows(self) -> None:
        card = self.store.create_task("chronos-test", "pub smoke", column="Ready")
        self.store.set_task_status(card.id, "In Progress")
        self.store.finalize_task(card.id)
        with self.store._conn() as con:
            rows = con.execute(
                "SELECT event_type, aggregate_id, payload FROM public.outbox_events"
                " WHERE aggregate_id = %s ORDER BY created_at",
                (card.id,),
            ).fetchall()
        types = [r["event_type"] for r in rows]
        self.assertEqual(
            types,
            ["chronos.card_created.v1", "chronos.card_moved.v1", "chronos.card_completed.v1"],
        )
        self.assertEqual(rows[0]["payload"]["cardId"], card.id)
        self.assertEqual(rows[2]["payload"]["toKind"], "done")

    def test_materializer_consumes_jetstream(self) -> None:
        from nats.aio.client import Client as NatsClient
        from nats.js import errors as js_errors
        from nats.js.api import StreamConfig

        async def scenario() -> dict[str, object]:
            nc = NatsClient()
            await nc.connect(servers=[TEST_NATS_URL])
            js = nc.jetstream()
            try:
                await js.add_stream(StreamConfig(name="PLATFORM_EVENTS", subjects=["platform.>"]))
            except js_errors.BadRequestError:
                pass  # стрим уже создан (идемпотентный прогон)
            envelope = {
                "eventId": str(uuid.uuid4()),
                "type": "platform.recon.infra_drift.v1",
                "domain": "recon",
                "aggregateId": "recon:target:example.com",
                "payload": {"drift": "new subdomain", "severity": "high"},
                "occurredAt": "2026-10-02T09:00:00Z",
                "envelopeVersion": 1,
            }
            await js.publish("platform.recon.infra_drift.v1", json.dumps(envelope).encode())
            from chronos_api.bus import Materializer

            m = Materializer(TEST_NATS_URL, "", "", self.store)
            background_tasks: set[asyncio.Task] = set()
            task = asyncio.create_task(m.start())
            background_tasks.add(task)
            task.add_done_callback(background_tasks.discard)
            for _ in range(40):  # до 20 с на дрейф до карточки
                await asyncio.sleep(0.5)
                hits = [c for c in self.store.list_tasks() if c.id and "example.com" in c.title]
                if hits:
                    break
            await m.stop()
            await nc.close()
            return {"hits": hits, "envelope": envelope}

        result = asyncio.run(scenario())
        hits: list = result["hits"]  # type: ignore[assignment]
        self.assertTrue(hits, "карточка не материализовалась за 20с")
        card = hits[0]
        self.assertEqual(card.status, "To Do")
        self.assertIn("[recon]", card.title)
        self.assertIn("infra_drift", card.description)

    def test_consumed_events_dedupe(self) -> None:
        from chronos_api.bus import Materializer

        m = Materializer(TEST_NATS_URL, "", "", self.store)
        eid = str(uuid.uuid4())
        self.assertTrue(m._claim(eid))
        self.assertFalse(m._claim(eid))


if __name__ == "__main__":
    unittest.main()
