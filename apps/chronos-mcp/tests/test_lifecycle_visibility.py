"""Наблюдаемость жизненного цикла в MCP: аннотации tools/list, reaper, list_events.

Контракт: _as_tool навешивает Zero-Trust аннотации (readOnlyHint для risk=low,
destructiveHint для risk=high); фоновый reaper-цикл уважает interval=0 (выкл)
и логирует сбросы; dispatchaudit_tasks/list_events проксируют стор.
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

import pytest
from chronos_store.chronos_sqlite import ChronosTaskStore

from chronos_mcp.dispatch import execute_tool
from chronos_mcp.reaper import reap_interval_sec, run_reaper_loop

_DESC = (
    "## 🎯 Цель и контекст\nНаблюдаемость lifecycle через MCP\n\n"
    "## 📂 Скоуп (файлы и модули)\n- chronos-mcp\n\n"
    "## ✅ Критерии сдачи (DoD)\n- pass\n\n## 🛡️ Ограничения и инварианты\n- None"
)


@pytest.fixture()
def store(tmp_path: Path) -> ChronosTaskStore:
    return ChronosTaskStore(tmp_path / "lifecycle-visibility.db")


def test_tools_list_annotations() -> None:
    """readOnlyHint для read-тулв, destructiveHint для finalize/gates (risk)."""
    pytest.importorskip("mcp")
    from chronos_mcp.server import _as_tool

    read_tool = _as_tool({"name": "list_tasks", "description": "d", "inputSchema": {}})
    assert read_tool.annotations is not None
    assert read_tool.annotations.read_only_hint is True
    assert read_tool.annotations.destructive_hint is False

    finalize_tool = _as_tool({"name": "finalize_task", "description": "d", "inputSchema": {}})
    assert finalize_tool.annotations is not None
    assert finalize_tool.annotations.destructive_hint is True
    assert finalize_tool.annotations.read_only_hint is False


def test_reap_interval_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """CHRONOS_REAP_INTERVAL_SEC: мусор → дефолт 300; 0 — выкл; 60 — принят."""
    monkeypatch.delenv("CHRONOS_REAP_INTERVAL_SEC", raising=False)
    assert reap_interval_sec() == 300
    monkeypatch.setenv("CHRONOS_REAP_INTERVAL_SEC", "garbage")
    assert reap_interval_sec() == 300
    monkeypatch.setenv("CHRONOS_REAP_INTERVAL_SEC", "0")
    assert reap_interval_sec() == 0
    monkeypatch.setenv("CHRONOS_REAP_INTERVAL_SEC", "60")
    assert reap_interval_sec() == 60


def test_reaper_loop_disabled_exits_immediately() -> None:
    """interval=0 — цикл завершается, не запуская reaper."""
    calls: list[int] = []

    def factory() -> Any:
        calls.append(1)

        class _S:
            def reap_stale_tasks(self, max_stale_seconds: int = 3600) -> list:
                calls.append(2)
                return []

        return _S()

    async def scenario() -> None:
        await asyncio.wait_for(run_reaper_loop(factory, interval_sec=0), timeout=2.0)

    asyncio.run(scenario())
    assert calls == [], "reaper не должен запускаться при interval=0"


def test_reaper_loop_reaps_and_logs(
    store: ChronosTaskStore, caplog: pytest.LogCaptureFixture
) -> None:
    """Один тик цикла: stale-карточка возвращается в Ready и логируется."""
    card = store.create_task(
        project="talos",
        title="[reaper] Stale card returns to Ready automatically",
        description=_DESC,
        priority="medium",
        column="In Progress",
    )
    with store._conn() as con:  # noqa: SLF001 — тестовая фиксация времени
        con.execute(
            "UPDATE tasks SET updated_at = ?, created_at = ? WHERE id = ?",
            ("2020-01-01T00:00:00.000Z", "2020-01-01T00:00:00.000Z", card.id),
        )

    async def one_tick() -> None:
        task = asyncio.create_task(
            run_reaper_loop(lambda: store, interval_sec=1, max_stale_seconds=60)
        )
        await asyncio.sleep(1.5)
        task.cancel()

    with caplog.at_level("INFO", logger="chronos.reaper"):
        asyncio.run(one_tick())

    after = store.get_task(card.id)
    assert after is not None and after.status == "Ready"
    assert any("reaper" in r.message and str(card.id) in r.message for r in caplog.records)


def test_audit_and_events_via_dispatch(store: ChronosTaskStore) -> None:
    """audit_tasks проксирует stale_days; list_events читает outbox; валидация."""
    card = store.create_task(
        project="talos",
        title="[dispatch] Audit proxy: stale days passthrough",
        description=_DESC,
        priority="medium",
        column="In Progress",
    )
    with store._conn() as con:  # noqa: SLF001 — тестовая фиксация времени
        con.execute(
            "UPDATE tasks SET updated_at = ?, created_at = ? WHERE id = ?",
            ("2020-01-01T00:00:00.000Z", "2020-01-01T00:00:00.000Z", card.id),
        )

    perms = frozenset({"tasks:read"})
    audit = execute_tool("audit_tasks", {"stale_days": 1}, store, perms, "op-test")
    assert any(c["id"] == card.id for c in audit["stale_in_progress"])
    assert "summary" in audit

    with pytest.raises(ValueError, match="stale_days"):
        execute_tool("audit_tasks", {"stale_days": 0}, store, perms, "op-test")

    # Событие в outbox кладём напрямую (update_subtask под strict-fencing
    # требует активный лиз — покрыто тестами лизов, здесь не суть).
    from chronos_store.event_bus import ChronosEvent, ChronosEventBus

    with store._conn() as con:  # noqa: SLF001 — publish требует con
        ChronosEventBus.publish(
            ChronosEvent(
                event_type="subtask_completed",
                task_id=card.id,
                payload={"title": "manual publish"},
            ),
            con=con,
        )
    events = execute_tool("list_events", {"limit": 10}, store, perms, "op-test")
    assert events["events"], "list_events должен видеть события outbox"
    assert any(e["event_type"] == "subtask_completed" for e in events["events"])

    with pytest.raises(ValueError, match="limit"):
        execute_tool("list_events", {"limit": 0}, store, perms, "op-test")
