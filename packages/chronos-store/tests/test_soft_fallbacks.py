"""Мягкие фолбэки карди cd8644d8: авто-финализация move_task(Done), fuzzy-резолвинг
update_subtask и вменяемый дефолтный TTL лизов (300 сек вместо 1800).

Экспорт делимитирован: dispatch-парт (мягкая авто-финализация, fuzzy через MCP)
требует установленного chronos_mcp; store-парт самодостаточен и работает в headless.
"""

from __future__ import annotations

import inspect
from pathlib import Path

import pytest

from chronos_store.chronos_sqlite import ChronosTaskStore
from chronos_store.entities import Subtask, TaskCard

try:
    from chronos_mcp.server import ToolContext, dispatch_tool

    _HAS_MCP = True
except ImportError:  # pragma: no cover - headless окружение без dev-группы
    _HAS_MCP = False

requires_mcp = pytest.mark.skipif(not _HAS_MCP, reason="chronos_mcp не установлен")


@pytest.fixture
def store(tmp_path: Path) -> ChronosTaskStore:
    return ChronosTaskStore(tmp_path / "test_soft_fallbacks.db")


def _ready_with_sub(store: ChronosTaskStore, title: str) -> tuple[TaskCard, Subtask]:
    """Готовая карточка с одним подшагом (заголовок достаточно длинный)."""
    card = store.create_task(
        "chronos-todo", title, description=f"DoD карточки '{title}': файлы, гейты, инварианты"
    )
    sub: Subtask = store.create_subtask(card.id, f"Атомарный подшаг этой карточки: {title}")
    return card, sub


# -- Store-слой: fuzzy-резолвинг -------------------------------------------


def test_store_update_subtask_resolves_lower_case_title(store: ChronosTaskStore) -> None:
    card, sub = _ready_with_sub(store, "Нижний регистр резолвинг")
    assert store.update_subtask(card.id, sub.title.upper(), True) is True
    assert store.get_subtasks(card.id)[0].done is True


def test_store_update_subtask_resolves_substring(store: ChronosTaskStore) -> None:
    card, _ = _ready_with_sub(store, "Substring резолвинг")
    sub = store.get_subtasks(card.id)[0]
    assert store.update_subtask(card.id, "подшаг этой", True) is True
    assert store.get_subtasks(card.id)[0].id == sub.id


def test_store_update_subtask_ambiguous_ref_rejected(store: ChronosTaskStore) -> None:
    card = store.create_task(
        "chronos-todo", "Двойной резолвинг", description="DoD 'Двойной подшаг' карточки"
    )
    store.create_subtask(card.id, "Двойной шаг альфа")
    store.create_subtask(card.id, "Двойной шаг бета")
    # template elif: ambiguous substring совпадение не должно ресолвить никого.
    assert store.update_subtask(card.id, "шаг ", True) is False


def test_store_resolve_subtask_id_api(store: ChronosTaskStore) -> None:
    card, sub = _ready_with_sub(store, "API резолвинга подзадачи")
    assert store.resolve_subtask_id(card.id, sub.id) == sub.id
    assert store.resolve_subtask_id(card.id, sub.title) == sub.id
    assert store.resolve_subtask_id(card.id, "резолвинга") == sub.id
    assert store.resolve_subtask_id(card.id, "") is None
    assert store.resolve_subtask_id(card.id, "нет такого") is None


# -- Store-слой: дефолтный TTL лизов ----------------------------------------


def test_lease_default_ttl_is_300(store: ChronosTaskStore) -> None:
    sig = inspect.signature(store.acquire_lease)
    assert sig.parameters["ttl_seconds"].default == 300
    renew = inspect.signature(store.renew_lease)
    assert renew.parameters["ttl_seconds"].default == 300


# -- MCP-слой: авто-финализация move_task(Done) -----------------------------


@requires_mcp
def test_move_task_done_autofinalizes_ready_card(
    store: ChronosTaskStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    card, sub = _ready_with_sub(store, "Авто-финализация готовая карточка")
    store.update_subtask(card.id, sub.id, True)
    # Контракт 55be5d17: авто-финализация идёт через тот же fail-closed
    # finalize — гейты мокаются зелёными (реальный talos_gates не требуется).
    monkeypatch.setattr(
        "chronos_mcp.dispatch.run_all_gates_handler",
        lambda store, args: {
            "all_passed": True,
            "snapshot_hash": "head:clean",
            "gates": [{"gate": "unit_tests", "passed": True, "skipped": False}],
        },
    )
    out = dispatch_tool(
        "move_task",
        {"id": card.id, "column": "Done"},
        store_override=store,
        ctx_override=ToolContext(perms=frozenset({"tasks:write"})),
    )
    assert out.get("autofinalized") is True
    assert store.get_task(card.id).status == "Done"


@requires_mcp
def test_move_task_done_lease_is_auto_reused(
    store: ChronosTaskStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Активный лиз без lease_generation не блокирует авто-финализацию готовой карточки."""
    card, sub = _ready_with_sub(store, "Авто-финализация с активным лизом")
    store.update_subtask(card.id, sub.id, True)
    lease = store.acquire_lease(card.id, holder="worker-auto")
    monkeypatch.setattr(
        "chronos_mcp.dispatch.run_all_gates_handler",
        lambda store, args: {
            "all_passed": True,
            "snapshot_hash": "head:clean",
            "gates": [{"gate": "unit_tests", "passed": True, "skipped": False}],
        },
    )
    out = dispatch_tool(
        "move_task",
        {"id": card.id, "column": "Done"},
        store_override=store,
        ctx_override=ToolContext(perms=frozenset({"tasks:write"})),
    )
    assert out.get("autofinalized") is True
    assert lease.generation == out.get("lease_generation", lease.generation)
    assert store.get_task(card.id).status == "Done"


@requires_mcp
def test_move_task_done_still_rejected_when_subtasks_open(store: ChronosTaskStore) -> None:
    card, _ = _ready_with_sub(store, "Открыт подшаг авто-финализации отклонён")
    with pytest.raises(ValueError, match="finalize_task"):
        dispatch_tool(
            "move_task",
            {"id": card.id, "column": "Done"},
            store_override=store,
            ctx_override=ToolContext(perms=frozenset({"tasks:write"})),
        )
    assert store.get_task(card.id).status != "Done"


@requires_mcp
def test_update_subtask_dispatch_fuzzy_resolves(store: ChronosTaskStore) -> None:
    card, _ = _ready_with_sub(store, "Dispatch fuzzy резолвинг подшага")
    out = dispatch_tool(
        "update_subtask",
        {"taskId": card.id, "subtask": "ПОДШАГ ЭТОЙ", "done": True},
        store_override=store,
        ctx_override=ToolContext(perms=frozenset({"tasks:write"})),
    )
    assert out.get("success") is True
    assert out.get("status") == "done"
    assert store.get_subtasks(card.id)[0].done is True
