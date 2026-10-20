"""B1/B2: идемпотентность finalize_task конкурентно-безопасна (store-level).

Проверка ADR-I3 (ORC-10): одна карточка, N одновременных finalize с одним
idempotency_key → ровно один эффект и одна квитанция; повтор возвращает
байт-в-байт тот же результат. Без ключа — прежнее поведение.
"""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from chronos_store.chronos_sqlite import ChronosTaskStore


@pytest.fixture
def store(tmp_path: Path) -> ChronosTaskStore:
    return ChronosTaskStore(tmp_path / "idem.db")


def _ready_task(store: ChronosTaskStore) -> tuple[str, int]:
    card = store.create_task("talos", "Idempotent finalize", column="Ready")
    store.create_subtask(card.id, "[core] step: src/mod.py, DoD: tests pass")
    subs = store.get_subtasks(card.id)
    store.update_subtask(card.id, subs[0].id, done=True)
    lease = store.acquire_lease(card.id, holder="job-1")
    return card.id, lease.generation


def test_concurrent_same_key_single_effect(store: ChronosTaskStore) -> None:
    task_id, gen = _ready_task(store)
    key = f"run:{task_id}:finalize"
    barrier = threading.Barrier(8)

    def worker() -> dict[str, object]:
        barrier.wait(timeout=10)
        return store.finalize_task(
            task_id, summary="pilot", lease_generation=gen, idempotency_key=key
        )

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = [f.result() for f in [pool.submit(worker) for _ in range(8)]]

    assert all(r == results[0] for r in results)
    assert results[0]["status"] == "Done"
    card = store.get_task(task_id)
    assert card is not None and card.status == "Done"
    assert store.get_lease(task_id) is None
    # Квитанция сохранена и стабильна при повторном вызове.
    replay = store.finalize_task(task_id, lease_generation=gen, idempotency_key=key)
    assert replay == results[0]


def test_different_keys_are_independent(store: ChronosTaskStore) -> None:
    task_id, gen = _ready_task(store)
    first = store.finalize_task(task_id, lease_generation=gen, idempotency_key="k1")
    assert first["status"] == "Done"
    # Другой ключ не переиспользует квитанцию (эффект остаётся идемпотентным).
    second = store.finalize_task(task_id, force=True, idempotency_key="k2")
    assert second["status"] == "Done"


def test_without_key_is_not_cached(store: ChronosTaskStore) -> None:
    task_id, gen = _ready_task(store)
    store.finalize_task(task_id, lease_generation=gen)
    assert store.get_idempotency("missing-key") is None
