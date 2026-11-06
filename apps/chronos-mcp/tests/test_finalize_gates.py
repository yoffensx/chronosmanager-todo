"""Fail-closed finalize_task: авто-прогон гейтов по объявленному контракту схемы.

Контракт (schemas.py, finalize_task): «runs all gates first (fail → Blocked)»;
skip_gates=true допустим только вместе с force=true. Карточка 55be5d17:
прежний fail-open (verified=False с причиной — и Done без единого прогона)
давал вакуумную финализацию: две карточки aegis-harness закрылись в Done
при 0 записанных прогонов (2026-11-05).

Гейты мокаются на уровне chronos_mcp.dispatch.run_all_gates_handler —
реальный talos_gates в тестовом окружении не требуется.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any
from unittest.mock import MagicMock

import pytest

pytest.importorskip("chronos_mcp")

from chronos_store.chronos_sqlite import ChronosTaskStore  # noqa: E402

from chronos_mcp.dispatch import _handle_finalize_task  # noqa: E402


@pytest.fixture
def store(tmp_path: Path) -> ChronosTaskStore:
    return ChronosTaskStore(tmp_path / "test_finalize_gates.db")


def _card_with_closed_sub(store: ChronosTaskStore, title: str) -> str:
    """Карточка с закрытым подшагом: finalize иначе отклоняется по подзадачам."""
    card = store.create_task(
        "chronos-todo",
        title,
        description=f"DoD карточки '{title}': файлы, гейты, инварианты, критерии сдачи",
    )
    sub = store.create_subtask(card.id, f"Атомарный подшаг карточки: {title} — артефакт и гейт")
    assert store.update_subtask(card.id, sub.id, True) is True
    return card.id


def _green_run(task_id: str) -> dict[str, Any]:
    return {
        "all_passed": True,
        "total": 2,
        "passed": 2,
        "failed": 0,
        "task_id": task_id,
        "snapshot_hash": "head:clean",
        "lifecycle": "unblocked",
        "gates": [
            {"gate": "unit_tests", "passed": True, "skipped": False, "exit_code": 0},
            {"gate": "test_tamper_guard", "passed": True, "skipped": False, "exit_code": 0},
        ],
    }


def _red_run(task_id: str) -> dict[str, Any]:
    return {
        "all_passed": False,
        "total": 2,
        "passed": 1,
        "failed": 1,
        "task_id": task_id,
        "snapshot_hash": "head:dirty_abc",
        "lifecycle": "blocked",
        "gates": [
            {"gate": "unit_tests", "passed": False, "skipped": False, "exit_code": 1},
            {"gate": "test_tamper_guard", "passed": True, "skipped": False, "exit_code": 0},
        ],
    }


def test_finalize_without_runs_autoruns_green_gates(
    store: ChronosTaskStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Нет записанных прогонов → авто-прогон; зелёные гейты завершают карточку."""
    tid = _card_with_closed_sub(
        store, "finalize fail-closed: зелёный автопрогон завершает карточку"
    )
    calls: list[dict[str, Any]] = []

    def fake_run_all(store: ChronosTaskStore, args: dict[str, Any]) -> dict[str, Any]:
        calls.append(args)
        return _green_run(str(args.get("task_id")))

    monkeypatch.setattr("chronos_mcp.dispatch.run_all_gates_handler", fake_run_all)

    out = _handle_finalize_task(store, {"id": tid}, frozenset(), "op-1")

    assert len(calls) == 1
    assert out["verified"] is True
    assert "gates_skipped_reason" not in out
    assert store.get_task(tid).status == "Done"


def test_finalize_rejected_when_gates_red_and_task_blocked(
    store: ChronosTaskStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Красные гейты → ValueError, карточка Blocked (контракт «fail → Blocked»)."""
    tid = _card_with_closed_sub(store, "finalize fail-closed: красные гейты отклоняют и блокируют")

    def fake_run_all(store: ChronosTaskStore, args: dict[str, Any]) -> dict[str, Any]:
        store.block_task(str(args.get("task_id")), reason="Gate failed: unit_tests (exit 1)")
        return _red_run(str(args.get("task_id")))

    monkeypatch.setattr("chronos_mcp.dispatch.run_all_gates_handler", fake_run_all)

    with pytest.raises(ValueError, match="гейты не зелёные"):
        _handle_finalize_task(store, {"id": tid}, frozenset(), "op-2")
    assert store.get_task(tid).status == "Blocked"


def test_finalize_skip_gates_without_force_rejected(store: ChronosTaskStore) -> None:
    """skip_gates=true без force — отказ по контракту схемы."""
    tid = _card_with_closed_sub(store, "finalize fail-closed: skip_gates без force отклоняется")
    with pytest.raises(ValueError, match="skip_gates"):
        _handle_finalize_task(store, {"id": tid, "skip_gates": True}, frozenset(), "op-3")


def test_finalize_force_keeps_skip_semantics(
    store: ChronosTaskStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """force=True сохраняет прежнюю семантику: без прогона, с честной причиной."""
    tid = _card_with_closed_sub(store, "finalize fail-closed: force сохраняет skip-семантику")

    def boom(store: ChronosTaskStore, args: dict[str, Any]) -> dict[str, Any]:
        raise AssertionError("run_all_gates_handler не должен вызываться при force")

    monkeypatch.setattr("chronos_mcp.dispatch.run_all_gates_handler", boom)

    out = _handle_finalize_task(store, {"id": tid, "force": True}, frozenset(), "op-4")

    assert out["verified"] is False
    assert "forced" in str(out.get("gates_skipped_reason"))


def test_finalize_with_current_pass_records_does_not_rerun(
    store: ChronosTaskStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Актуальные PASS-прогоны в сторе — финализация без повторного прогона."""
    tid = _card_with_closed_sub(store, "finalize fail-closed: актуальные PASS не перезапускаются")
    monkeypatch.setattr(
        "chronos_mcp.dispatch._verify_finalize_gates",
        lambda store, tid, cwd, session: ("head:clean", True, ""),
    )

    def boom(store: ChronosTaskStore, args: dict[str, Any]) -> dict[str, Any]:
        raise AssertionError("актуальные PASS-прогоны не перезапускаются")

    monkeypatch.setattr("chronos_mcp.dispatch.run_all_gates_handler", boom)

    out = _handle_finalize_task(store, {"id": tid}, frozenset(), "op-5")

    assert out["verified"] is True


def test_finalize_gate_infra_failure_rejected(
    store: ChronosTaskStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Недоступный контур гейтов — честный отказ, а не вакуумный Done."""
    tid = _card_with_closed_sub(store, "finalize fail-closed: недоступный контур гейтов отклоняет")

    def broken(store: ChronosTaskStore, args: dict[str, Any]) -> dict[str, Any]:
        raise ImportError("talos_gates missing")

    monkeypatch.setattr("chronos_mcp.dispatch.run_all_gates_handler", broken)

    with pytest.raises(ValueError, match="контур гейтов недоступен"):
        _handle_finalize_task(store, {"id": tid}, frozenset(), "op-6")


def test_finalize_unverifiable_store_skips_gate_autorun(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Стор, не открывающийся как VerificationStore, не запускает авто-прогон.

    Мок/битый путь стора не даёт ни верифицировать, ни записать прогон —
    имитация «runs all gates first» здесь исполняла бы полный гейт-контур
    хост-репозитория из тестового процесса (рекурсия unit_tests внутри
    pytest-xdist, карточка talos 28471943). Решение остаётся за
    store.finalize_task — честная причина уходит в gates_skipped_reason.
    """
    store = MagicMock()
    store.path = "Z:/no/such/drive/store.db"
    store.finalize_task.side_effect = ValueError("гейты не прошли")

    def boom(store: ChronosTaskStore, args: dict[str, Any]) -> dict[str, Any]:
        raise AssertionError("авто-прогон недопустим для неоткрывающегося стора")

    monkeypatch.setattr("chronos_mcp.dispatch.run_all_gates_handler", boom)

    with pytest.raises(ValueError, match="гейты не прошли"):
        _handle_finalize_task(store, {"id": "task-001"}, frozenset(), "op-7")

    store.finalize_task.assert_called_once()
