"""Board-scoped dispatch get_context (Ф7, факт 2026-10-11): project-аргумент.

Store-уровень без project сохраняет глобальное поведение: первая In Progress
карточка ЛЮБОЙ борды перебивает Ready-очередь целевой борды (живой кейс:
In Progress на argus-bot перебила Ready-карточку aegis-harness, lease ушёл
не туда). get_context без project определяет борду по cwd (маркеры, talos.yaml,
git root, active board) и ограничивает проекцию этой бордой.
С project — active-проекция и кандидаты ограничены одной бордой; поведение
паритета сигнатур с портом talos_core.ports.get_ready_candidates(project).
"""

from __future__ import annotations

from pathlib import Path

import pytest

from chronos_store.chronos_sqlite import ChronosTaskStore


@pytest.fixture()
def store(tmp_path: Path) -> ChronosTaskStore:
    return ChronosTaskStore(tmp_path / "scoped.db")


@pytest.fixture()
def locks_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    p = tmp_path / "locks.json"
    monkeypatch.setenv("TALOS_LOCKS_PATH", str(p))
    return p


def _two_boards(store: ChronosTaskStore) -> None:
    store.create_task("argus-bot", "чужая глобально-активная", column="In Progress")
    target = store.create_task("aegis-harness", "цель своей борды", column="Ready")
    store.create_subtask(target.id, "[core] Шаг: src/x.py, DoD: тесты green")


def test_without_project_global_active_preempts(store: ChronosTaskStore, locks_path: Path) -> None:
    _two_boards(store)

    active = store.get_active_task()
    candidates = store.get_ready_candidates()

    assert active is not None and active.board == "argus-bot"
    assert [c.board for c in candidates] == ["aegis-harness"]


def test_with_project_scopes_active_and_candidates(
    store: ChronosTaskStore, locks_path: Path
) -> None:
    _two_boards(store)

    scoped_active = store.get_active_task("aegis-harness")
    candidates = store.get_ready_candidates("aegis-harness")

    assert scoped_active is None, "In Progress чужой борды не видна в скоупе"
    assert [c.title for c in candidates] == ["цель своей борды"]
    assert all(c.board == "aegis-harness" for c in candidates)
    other = store.get_active_task("argus-bot")
    assert other is not None and other.board == "argus-bot"


def test_project_scoping_survives_blocked_fallback(
    store: ChronosTaskStore, locks_path: Path
) -> None:
    """Fallback на Blocked тоже уважает скоуп борды."""

    store.create_task("argus-bot", "чужой blocked", column="In Progress")
    blocked = store.create_task("aegis-harness", "свой blocked", column="Ready")
    store.block_task(blocked.id, reason="hold в скоуп-тесте")

    assert store.get_active_task("aegis-harness") is not None
    assert store.get_active_task("aegis-harness").board == "aegis-harness"  # type: ignore[union-attr]


# ── Таргетированный lease по task_id (Ф7, карточка 590128d0) ─────────────────


def test_task_id_binds_exact_card_and_promotes(store: ChronosTaskStore, locks_path: Path) -> None:
    """task_id сильнее active-first: чужая In Progress не перебивает цель."""

    from chronos_mcp.handlers import get_context_handler

    store.create_task("argus-bot", "чужая глобально-активная", column="In Progress")
    target = store.create_task("aegis-harness", "цель по id", column="Ready")
    store.create_subtask(target.id, "[core] Шаг: src/x.py, DoD: тесты green")

    out = get_context_handler(
        store,
        {
            "session": "s1",
            "agent": "probe",
            "project": "aegis-harness",
            "task_id": target.id,
        },
    )

    assert "цель по id" in out
    assert store.get_task(target.id).status == "In Progress"  # type: ignore[union-attr]


def test_task_id_conflict_is_honest_error_without_fallthrough(
    store: ChronosTaskStore, locks_path: Path
) -> None:
    """Залоченная цель — честный Error, а не чужая карточка под видом lease."""

    from chronos_mcp.handlers import get_context_handler

    store.create_task("argus-bot", "чужая глобально-активная", column="In Progress")
    target = store.create_task("aegis-harness", "цель по id", column="Ready")
    store.create_subtask(target.id, "[core] Шаг: src/x.py, DoD: тесты green")

    get_context_handler(
        store,
        {"session": "s1", "agent": "probe", "project": "aegis-harness", "task_id": target.id},
    )
    out2 = get_context_handler(
        store,
        {"session": "s2", "agent": "probe", "project": "aegis-harness", "task_id": target.id},
    )

    assert out2.startswith("Error"), out2
    assert "чужая глобально-активная" not in out2


def test_task_id_rejects_card_without_subtasks(store: ChronosTaskStore, locks_path: Path) -> None:
    """ADR-0007: Ready-карточка без подзадач не берётся таргетированно."""

    from chronos_mcp.handlers import get_context_handler

    bare = store.create_task("aegis-harness", "карточка без подзадач", column="Ready")

    out = get_context_handler(
        store,
        {"session": "s1", "agent": "probe", "project": "aegis-harness", "task_id": bare.id},
    )

    assert out.startswith("Error")
    assert "ADR-0007" in out
    assert store.get_task(bare.id).status == "Ready"  # type: ignore[union-attr]


def test_task_id_unknown_returns_error(store: ChronosTaskStore, locks_path: Path) -> None:
    """Неизвестный id — Error, диспетчер не падает в актив чужой борды."""

    from chronos_mcp.handlers import get_context_handler

    store.create_task("argus-bot", "чужая активная", column="In Progress")

    out = get_context_handler(
        store,
        {
            "session": "s1",
            "agent": "probe",
            "project": "aegis-harness",
            "task_id": "00000000-0000-0000-0000-000000000000",
        },
    )

    assert out.startswith("Error")
    assert "not found" in out


def test_get_context_routes_by_cwd_instead_of_global_active(
    store: ChronosTaskStore, locks_path: Path, tmp_path: Path
) -> None:
    """Bare get_context не подставляет In Progress чужой доски."""

    from chronos_mcp.handlers import get_context_handler

    repo = tmp_path / "talos"
    repo.mkdir()
    (repo / ".git").mkdir()
    store.create_task("talos", "задача своей доски", column="In Progress")
    store.create_task("argus-bot", "чужая глобально-активная", column="In Progress")

    out = get_context_handler(store, {"cwd": str(repo)})

    assert "задача своей доски" in out
    assert "чужая глобально-активная" not in out
