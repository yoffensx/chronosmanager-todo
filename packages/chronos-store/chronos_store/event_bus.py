"""Event Bus & Outbox for Talos/Chronos Multi-Agent Reactive Dispatch (ADR-0013 / ADR-0014).

Реализует гибридный (SQLite Outbox + In-Memory) Event Bus для надежной
кросс-процессной синхронизации оркестратора и параллельных воркеров.
"""

from __future__ import annotations

import datetime
import json
import logging
import sqlite3
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

logger = logging.getLogger("chronos.event_bus")


@dataclass
class ChronosEvent:
    event_type: str  # subtask_completed | card_promoted | lease_acquired | merge_conflict
    task_id: str
    subtask_id: str | None = None
    payload: dict[str, Any] = field(default_factory=dict)
    timestamp: str = field(
        default_factory=lambda: (
            datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
        )
    )
    event_id: int | None = None


class ChronosEventBus:
    """Гибридный Event Bus & Persistent Outbox для реактивной синхронизации."""

    _subscribers: dict[str, list[Callable[[ChronosEvent], None]]] = defaultdict(list)
    _history: list[ChronosEvent] = []

    @staticmethod
    def ensure_tables(con: sqlite3.Connection) -> None:
        """Создает outbox-таблицу chronos_events для межпроцессного IPC."""
        con.execute(
            """
            CREATE TABLE IF NOT EXISTS chronos_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                event_type TEXT NOT NULL,
                task_id TEXT NOT NULL,
                subtask_id TEXT,
                payload_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                processed_at TEXT
            )
            """
        )
        con.execute(
            "CREATE INDEX IF NOT EXISTS idx_chronos_events_type ON chronos_events(event_type)"
        )
        con.execute("CREATE INDEX IF NOT EXISTS idx_chronos_events_task ON chronos_events(task_id)")
        con.execute(
            "CREATE INDEX IF NOT EXISTS idx_chronos_events_poll ON chronos_events(id, processed_at)"
        )

    @classmethod
    def subscribe(cls, event_type: str, handler: Callable[[ChronosEvent], None]) -> None:
        cls._subscribers[event_type].append(handler)

    @classmethod
    def unsubscribe(cls, event_type: str, handler: Callable[[ChronosEvent], None]) -> None:
        if handler in cls._subscribers[event_type]:
            cls._subscribers[event_type].remove(handler)

    @classmethod
    def publish(cls, event: ChronosEvent, con: sqlite3.Connection | None = None) -> int | None:
        """Публикует событие в in-memory шину и атомарно сохраняет в SQLite Outbox (если передан con)."""
        cls._history.append(event)

        event_id = None
        if con is not None:
            try:
                cls.ensure_tables(con)
                cur = con.execute(
                    """
                    INSERT INTO chronos_events (event_type, task_id, subtask_id, payload_json, created_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (
                        event.event_type,
                        event.task_id,
                        event.subtask_id,
                        json.dumps(event.payload, ensure_ascii=False),
                        event.timestamp,
                    ),
                )
                con.commit()
                event_id = cur.lastrowid
                event.event_id = event_id
            except Exception as exc:
                logger.warning(
                    "outbox insert failed for %s/%s: %s", event.event_type, event.task_id, exc
                )

        for handler in cls._subscribers.get(event.event_type, []):
            try:
                handler(event)
            except Exception as exc:
                logger.warning("subscriber handler failed for %s: %s", event.event_type, exc)
        return event_id

    @classmethod
    def poll_outbox(
        cls,
        con: sqlite3.Connection,
        last_seen_id: int = 0,
        event_type: str | None = None,
        limit: int = 50,
    ) -> list[ChronosEvent]:
        """Опрашивает persistent outbox событий из SQLite, доступный любому процессу."""
        cls.ensure_tables(con)
        query = "SELECT id, event_type, task_id, subtask_id, payload_json, created_at FROM chronos_events WHERE id > ?"
        params: list[Any] = [last_seen_id]
        if event_type:
            query += " AND event_type = ?"
            params.append(event_type)
        query += " ORDER BY id ASC LIMIT ?"
        params.append(limit)

        rows = con.execute(query, params).fetchall()
        events: list[ChronosEvent] = []
        for r in rows:
            try:
                payload = json.loads(str(r["payload_json"] or "{}"))
            except Exception as exc:
                logger.debug("payload_json parse failed for event %s: %s", r["id"], exc)
                payload = {}
            ev = ChronosEvent(
                event_type=str(r["event_type"]),
                task_id=str(r["task_id"]),
                subtask_id=str(r["subtask_id"]) if r["subtask_id"] else None,
                payload=payload,
                timestamp=str(r["created_at"]),
                event_id=int(r["id"]),
            )
            events.append(ev)
        return events

    @classmethod
    def mark_processed(cls, con: sqlite3.Connection, event_ids: list[int]) -> None:
        """Помечает события в outbox как обработанные текущим воркером/оркестратором."""
        if not event_ids:
            return
        cls.ensure_tables(con)
        now_iso = (
            datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
        )
        placeholders = ",".join("?" for _ in event_ids)
        con.execute(  # nosec: S608
            f"UPDATE chronos_events SET processed_at = ? WHERE id IN ({placeholders})",
            [now_iso, *event_ids],
        )
        con.commit()

    @classmethod
    def get_events(
        cls, task_id: str | None = None, event_type: str | None = None
    ) -> list[ChronosEvent]:
        res = cls._history
        if task_id:
            res = [e for e in res if e.task_id == task_id]
        if event_type:
            res = [e for e in res if e.event_type == event_type]
        return res

    @classmethod
    def clear(cls) -> None:
        cls._subscribers.clear()
        cls._history.clear()
