"""audit_tasks (stale In Progress + Blocked) и list_events (outbox) — контракты стора.

audit — только чтение: ничего не сбрасывает (это делает reaper). stale-критерий:
просроченный лиз ИЛИ без лиза — карточка не двигалась дольше stale_days суток.
list_events — читающий доступ к persistent outbox (id убывают, свежие первыми).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from chronos_store.chronos_sqlite import ChronosTaskStore
from chronos_store.event_bus import ChronosEvent, ChronosEventBus

_DESC = (
    "## 🎯 Цель и контекст\nАудит stale и события\n\n"
    "## 📂 Скоуп (файлы и модули)\n- chronos-store\n\n"
    "## ✅ Критерии сдачи (DoD)\n- pass\n\n## 🛡️ Ограничения и инварианты\n- None"
)

_OLD_TS = "2020-01-01T00:00:00.000Z"


@pytest.fixture()
def store(tmp_path: Path) -> ChronosTaskStore:
    return ChronosTaskStore(tmp_path / "audit-events.db")


def _mk(store: ChronosTaskStore, title: str, column: str) -> Any:
    return store.create_task(
        project="talos",
        title=title,
        description=_DESC,
        priority="medium",
        column=column,
    )


def _age_task(store: ChronosTaskStore, task_id: str) -> None:
    """Симуляция старой карточки: updated_at/created_at в прошлое."""
    with store._conn() as con:  # noqa: SLF001 — тестовая фиксация времени
        con.execute(
            "UPDATE tasks SET updated_at = ?, created_at = ? WHERE id = ?",
            (_OLD_TS, _OLD_TS, task_id),
        )


def test_audit_tasks_lists_stale_and_blocked(store: ChronosTaskStore) -> None:
    """stale In Progress (без лиза, старое updated_at) и Blocked попадают в аудит."""
    stale_card = _mk(store, "[audit] Stale in-progress card: long idle", "In Progress")
    blocked_card = _mk(store, "[audit] Blocked card: waiting on ops", "Blocked")
    fresh = _mk(store, "[audit] Fresh ready card: just created", "Ready")
    _age_task(store, stale_card.id)

    result = store.audit_tasks("talos", stale_days=3)

    stale_ids = [c["id"] for c in result["stale_in_progress"]]
    assert stale_card.id in stale_ids
    entry = next(c for c in result["stale_in_progress"] if c["id"] == stale_card.id)
    assert entry["lease_expired"] is False
    assert blocked_card.id in [c["id"] for c in result["blocked"]]
    assert fresh.id not in stale_ids


def test_audit_tasks_rejects_nonpositive_stale_days(store: ChronosTaskStore) -> None:
    with pytest.raises(ValueError, match="stale_days"):
        store.audit_tasks("talos", stale_days=0)


def test_audit_tasks_does_not_reap(store: ChronosTaskStore) -> None:
    """Аудит не сбрасывает stale-карточку и не трогает лизы (только чтение)."""
    card = _mk(store, "[audit] Stale card stays in place after audit", "In Progress")
    _age_task(store, card.id)

    result = store.audit_tasks("talos", stale_days=1)
    assert any(c["id"] == card.id for c in result["stale_in_progress"])

    after = store.get_task(card.id)
    assert after is not None and after.status == "In Progress"


def test_list_events_returns_outbox_newest_first(store: ChronosTaskStore) -> None:
    """list_events: outbox-события с payload, fresh-first, фильтр по типу."""
    card = _mk(store, "[events] Card with subtask lifecycle", "Ready")
    with store._conn() as con:  # noqa: SLF001 — publish требует con в тесте
        ChronosEventBus.publish(
            ChronosEvent(
                event_type="subtask_completed",
                task_id=card.id,
                subtask_id="sub-1",
                payload={"title": "Event subtask"},
            ),
            con=con,
        )
        ChronosEventBus.publish(
            ChronosEvent(event_type="card_promoted", task_id=card.id, payload={}),
            con=con,
        )

    page = store.list_events(since_id=0, limit=10)
    assert page["events"], "ожидалось хотя бы одно событие в outbox"
    ids = [e["id"] for e in page["events"]]
    assert ids == sorted(ids, reverse=True)
    assert page["last_id"] == max(ids)
    first = page["events"][0]
    assert set(first) >= {"id", "event_type", "task_id", "payload", "created_at"}
    assert isinstance(first["payload"], dict)

    filtered = store.list_events(since_id=0, limit=10, event_type="subtask_completed")
    assert filtered["events"], "subtask_completed должен быть в outbox"
    assert all(e["event_type"] == "subtask_completed" for e in filtered["events"])

    newer = store.list_events(since_id=page["last_id"], limit=10)
    assert newer["events"] == []


def test_list_events_without_table_is_empty(tmp_path: Path) -> None:
    """База без таблицы chronos_events — пустой ответ, не ошибка."""
    store = ChronosTaskStore(tmp_path / "dropped.db")
    with store._conn() as con:  # noqa: SLF001 — подготовка деградированной схемы
        con.execute("DROP TABLE IF EXISTS chronos_events")
    assert store.list_events() == {"events": [], "last_id": 0}


def test_publish_and_list_roundtrip(store: ChronosTaskStore) -> None:
    """Ручная публикация ChronosEvent видна через list_events с полным payload."""
    with store._conn() as con:  # noqa: SLF001 — publish требует con в тесте
        ChronosEventBus.publish(
            ChronosEvent(
                event_type="card_finalized",
                task_id="task-xyz",
                payload={"title": "demo", "reason": "test"},
            ),
            con=con,
        )
    page = store.list_events(event_type="card_finalized", limit=5)
    assert page["events"], "опубликованное событие не найдено"
    found = next(e for e in page["events"] if e["task_id"] == "task-xyz")
    assert found["payload"]["title"] == "demo"
    json.dumps(found)  # ответ сериализуем
