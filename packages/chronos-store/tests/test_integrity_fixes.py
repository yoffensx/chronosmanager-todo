"""Red-тесты дефектов целостности по аудиту 2026-10-15 (карточка 99718f8e).

Каждый тест фиксирует конкретный дефект: байпас Done-инварианта, фиктивный
verified=true при финализации, необязательный fencing-токен, чужой футер
piggybacking, необъявленные обработчики инструментов и неподключённый аудит.
Тест обязан падать до фикса и проходить после него.
"""

from __future__ import annotations

import sqlite3
import sys
import time
from pathlib import Path

import pytest
from chronos_mcp.dispatch import TOOL_REGISTRY
from chronos_mcp.piggybacking import format_focus_footer
from chronos_mcp.schemas import TOOLS
from chronos_mcp.server import ToolContext, dispatch_tool

from chronos_store.chronos_sqlite import ChronosTaskStore


@pytest.fixture
def store(tmp_path: Path) -> ChronosTaskStore:
    db_file = tmp_path / "test_integrity.db"
    return ChronosTaskStore(db_file)


def _create_ready_task(store: ChronosTaskStore, title: str = "Integrity Guard Task") -> str:
    card = store.create_task("talos", title, column="Ready")
    store.create_subtask(card.id, f"[core] Step 1 for {title}: src/mod.py, DoD: tests pass")
    return card.id


def _promote_in_progress(store: ChronosTaskStore, task_id: str) -> None:
    store.set_task_status(task_id, "In Progress")


def _close_all_subtasks(store: ChronosTaskStore, task_id: str) -> None:
    for sub in store.get_subtasks(task_id):
        store.update_subtask(task_id, sub.id, True, status="done")


# -- Дефект 1: байпас Done-инварианта ---------------------------------------


def test_set_task_status_done_is_rejected(store: ChronosTaskStore) -> None:
    """Прямой перевод в Done через set_task_status обязан быть запрещён."""
    task_id = _create_ready_task(store, "Done Bypass Guard")
    with pytest.raises(ValueError, match="finalize_task"):
        store.set_task_status(task_id, "Done")


def test_move_task_done_column_is_rejected(store: ChronosTaskStore) -> None:
    """move_task(column='Done') не должен закрывать задачу в обход finalize_task."""
    task_id = _create_ready_task(store, "Move Done Bypass Guard")
    ctx = ToolContext()
    with pytest.raises(ValueError, match="finalize_task"):
        dispatch_tool("move_task", {"id": task_id, "column": "Done"}, store, ctx)
    card = store.get_task(task_id)
    assert card is not None
    assert card.status != "Done"


# -- Дефект 2: fencing-токен обязателен при активном лизе --------------------


def test_finalize_with_active_lease_requires_generation(store: ChronosTaskStore) -> None:
    """Активный лиз без lease_generation блокирует finalize (FENCING_TOKEN_REQUIRED)."""
    task_id = _create_ready_task(store, "Fencing Required Guard")
    _promote_in_progress(store, task_id)
    _close_all_subtasks(store, task_id)
    store.acquire_lease(task_id, holder="worker-a", ttl_seconds=600)
    with pytest.raises(ValueError, match="FENCING_TOKEN_REQUIRED"):
        store.finalize_task(task_id, lease_generation=None)
    out = store.finalize_task(task_id, lease_generation=1)
    assert out["status"] == "Done"


# -- Дефект 3: verified=true без реального прогона гейтов --------------------


def test_finalize_verified_false_when_talos_gates_unavailable(
    store: ChronosTaskStore, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """При недоступности talos_gates finalize обязан вернуть verified=false, а не true."""
    task_id = _create_ready_task(store, "Verified Unavailable Guard")
    _promote_in_progress(store, task_id)
    _close_all_subtasks(store, task_id)
    store.acquire_lease(task_id, holder="worker-b", ttl_seconds=600)
    monkeypatch.setitem(sys.modules, "talos_gates.verifier", None)
    ctx = ToolContext()
    out = dispatch_tool(
        "finalize_task",
        {"id": task_id, "lease_generation": 1, "cwd": str(tmp_path)},
        store,
        ctx,
    )
    assert out["verified"] is False
    assert out.get("gates_skipped_reason")


def test_finalize_verified_false_when_no_gate_runs_recorded(
    store: ChronosTaskStore, tmp_path: Path
) -> None:
    """Без записанных прогонов гейтов verified обязан быть false, а не true."""
    task_id = _create_ready_task(store, "Verified No Runs Guard")
    _promote_in_progress(store, task_id)
    _close_all_subtasks(store, task_id)
    store.acquire_lease(task_id, holder="worker-c", ttl_seconds=600)
    ctx = ToolContext()
    out = dispatch_tool(
        "finalize_task",
        {"id": task_id, "lease_generation": 1, "cwd": str(tmp_path)},
        store,
        ctx,
    )
    assert out["verified"] is False
    assert out.get("gates_skipped_reason")


# -- Дефект 4: чужой футер piggybacking --------------------------------------


def test_footer_requires_session_and_shows_only_session_task(store: ChronosTaskStore) -> None:
    """Футер без сессии пуст; с сессией показывает только залоченную за сессией задачу."""
    task_a = _create_ready_task(store, "Footer Task Alpha")
    task_b = _create_ready_task(store, "Footer Task Beta")
    _promote_in_progress(store, task_a)
    _promote_in_progress(store, task_b)
    assert format_focus_footer(store) == ""
    store.acquire_lease(task_a, holder="footer-session")
    footer = format_focus_footer(store, session="footer-session")
    assert "Footer Task Alpha" in footer
    assert "Footer Task Beta" not in footer
    assert format_focus_footer(store, session="nobody-session") == ""


# -- Дефект 5: инструменты объявлены без обработчиков -------------------------


def test_every_advertised_tool_has_handler() -> None:
    """Каждый инструмент из TOOLS обязан иметь зарегистрированный обработчик."""
    advertised = {str(t["name"]) for t in TOOLS}
    registered = set(TOOL_REGISTRY)
    missing = advertised - registered
    assert not missing, f"Объявлены без обработчика: {sorted(missing)}"


# -- Дефект 6: perms не проверяются, аудит не пишется -------------------------


def test_read_only_perms_block_mutation(store: ChronosTaskStore) -> None:
    """Сессия без tasks:write не может создавать задачи."""
    ctx = ToolContext(perms=frozenset({"tasks:read"}))
    with pytest.raises(PermissionError, match="tasks:write"):
        dispatch_tool(
            "create_task",
            {
                "title": "Forbidden Write",
                "description": "Описание длиннее пятидесяти символов для прохождения валидации длины.",
            },
            store,
            ctx,
        )


def test_tool_calls_are_audited(
    store: ChronosTaskStore, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Каждый вызов инструмента оставляет запись в audit.jsonl."""
    audit_log = tmp_path / "audit.jsonl"
    monkeypatch.setenv("CHRONOS_MCP_AUDIT_LOG", str(audit_log))
    ctx = ToolContext()
    dispatch_tool("list_projects", {}, store, ctx)
    with pytest.raises(PermissionError):
        dispatch_tool(
            "delete_board",
            {"project": "talos"},
            store,
            ToolContext(perms=frozenset({"tasks:read"})),
        )
    assert audit_log.exists()
    content = audit_log.read_text(encoding="utf-8")
    assert '"tool": "list_projects"' in content or '"tool":"list_projects"' in content
    assert "delete_board" in content
    assert "missing_permission" in content


# -- Дефект 7: allowlist канонических досок -----------------------------------


def test_init_repo_rejects_non_canonical_board(store: ChronosTaskStore, tmp_path: Path) -> None:
    """init_repo отклоняет доски вне CANONICAL_BOARDS без явного allow_override."""
    ctx = ToolContext()
    with pytest.raises(ValueError, match="канонический"):
        dispatch_tool(
            "init_repo", {"board": "random-junk-board", "cwd": str(tmp_path)}, store, ctx
        )
    out = dispatch_tool(
        "init_repo",
        {"board": "random-junk-board", "cwd": str(tmp_path), "allow_override": True},
        store,
        ctx,
    )
    assert out["board"] == "random-junk-board"


# -- Дефект 8: молчаливый reaper ----------------------------------------------


def test_reaper_publishes_task_reaped_events(store: ChronosTaskStore) -> None:
    """Reaper публикует task_reaped в persistent outbox вместо молчанки."""
    from chronos_store.event_bus import ChronosEventBus

    task_id = _create_ready_task(store, "Reaper Event Guard")
    store.set_task_status(task_id, "In Progress")
    store.acquire_lease(task_id, holder="dead-worker", ttl_seconds=1)
    time.sleep(1.1)
    reaped = store.reap_stale_tasks(max_stale_seconds=60)
    assert any(r["id"] == task_id for r in reaped)
    con = sqlite3.connect(str(store.path))
    con.row_factory = sqlite3.Row
    try:
        events = ChronosEventBus.poll_outbox(con, event_type="task_reaped")
    finally:
        con.close()
    assert any(e.task_id == task_id for e in events)


# -- Перенос архивов: Done-карточка переезжает между досками, открытая — нет ---


def test_done_task_can_move_between_boards(store: ChronosTaskStore) -> None:
    """Перенос уже-Done карточки на другую доску легитимен (консолидация архивов)."""
    store.create_task("argus-bot", "Move Target Anchor", column="Ready")
    card = store.create_task("talos", "Done Archive Mover", column="Ready")
    store.create_subtask(card.id, "[core] Step for archive mover: src/x.py, DoD: ok")
    for sub in store.get_subtasks(card.id):
        store.update_subtask(card.id, sub.id, True, status="done")
    store.finalize_task(card.id)
    out = store.move_task_to_board(card.id, "argus-bot")
    assert out["board"] == "argus-bot"
    moved = store.get_task(card.id)
    assert moved is not None
    assert moved.status == "Done"
    assert moved.board == "argus-bot"


def test_open_task_cannot_move_to_done_cross_board(store: ChronosTaskStore) -> None:
    """Открытую задачу нельзя протащить в Done даже кросс-досочно."""
    store.create_task("argus-bot", "Cross Done Anchor", column="Ready")
    card = store.create_task("talos", "Open Cross Done Guard", column="Ready")
    with pytest.raises(ValueError, match="finalize_task"):
        store.move_task_to_board(card.id, "argus-bot", "Done")


# -- release_lock завершает обе системы блокировки (контракт reclaim) --------


def test_release_lock_also_releases_task_lease(store: ChronosTaskStore) -> None:
    """release_lock освобождает locks и task_leases: reclaim другим holder'ом возможен."""
    task_id = _create_ready_task(store, "Release Coupling Guard")
    _promote_in_progress(store, task_id)
    store.acquire_lease(task_id, holder="coupling-session", ttl_seconds=600)
    assert store.get_lease(task_id) is not None
    store.release_lock(task_id, session_id="coupling-session")
    assert store.get_lock(task_id) is None
    assert store.get_lease(task_id) is None
