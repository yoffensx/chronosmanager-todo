"""Contract tests for transactional conditional finalize in chronos-store."""

from __future__ import annotations

import hashlib
import json
import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from chronos_store import FinalizeRequest
from chronos_store.chronos_sqlite import ChronosTaskStore


def _spec_digest(spec: object) -> str:
    payload = {"spec": spec if isinstance(spec, dict) else {}}
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _card(
    store: ChronosTaskStore,
    title: str = "Conditional finalize",
    *,
    column: str = "In Progress",
    spec: dict[str, object] | None = None,
    dependency_ids: list[str] | None = None,
) -> object:
    kwargs: dict[str, object] = {
        "project": "lab",
        "title": title,
        "column": column,
        "spec": spec if spec is not None else {"gates": ["unit_tests"]},
        "gates": list((spec or {}).get("gates", [])),
    }
    if dependency_ids is not None:
        kwargs["dependency_ids"] = dependency_ids
    return store.create_task(**kwargs)


def _receipt_count(store: ChronosTaskStore, task_id: str) -> int:
    with sqlite3.connect(str(store.path)) as con:
        rows = con.execute(
            "SELECT COUNT(*) FROM idempotency_keys WHERE key LIKE ?",
            (f"{task_id}:%:finalize",),
        ).fetchone()
    return int(rows[0])


def test_stale_requirements_rejected_atomically(tmp_path: Path) -> None:
    store = ChronosTaskStore(tmp_path / "chronos.db")
    card = _card(store)
    lease = store.acquire_lease(card.id, "worker", ttl_seconds=300)
    before = _spec_digest(store.get_task(card.id).spec)
    store.update_task(
        card.id,
        spec={"gates": ["unit_tests"], "effect_scenarios": ["standard", "small"]},
    )
    out = store.finalize_task_conditional(
        FinalizeRequest(
            task_id=card.id,
            generation=lease.generation,
            holder="worker",
            expected_spec_digest=before,
        )
    )
    assert out["confirmation"] == "rejected"
    assert out["error"] == "STALE_REQUIREMENTS"
    assert store.get_task(card.id).status == "In Progress"
    assert store.get_lease(card.id) is not None
    assert _receipt_count(store, card.id) == 0


def test_foreign_and_stale_leases_rejected(tmp_path: Path) -> None:
    store = ChronosTaskStore(tmp_path / "chronos.db")
    card = _card(store)
    first = store.acquire_lease(card.id, "worker", ttl_seconds=300)
    digest = _spec_digest(store.get_task(card.id).spec)
    foreign = store.finalize_task_conditional(
        {
            "task_id": card.id,
            "generation": first.generation,
            "holder": "other",
            "expected_spec_digest": digest,
        }
    )
    assert foreign["error"] == "FOREIGN_LEASE"
    assert store.get_task(card.id).status == "In Progress"

    store.release_lease(card.id, "worker", generation=first.generation)
    second = store.acquire_lease(card.id, "worker2", ttl_seconds=300)
    stale = store.finalize_task_conditional(
        {
            "task_id": card.id,
            "generation": first.generation,
            "holder": "worker",
            "expected_spec_digest": digest,
        }
    )
    assert stale["error"] in {"STALE_LEASE", "FOREIGN_LEASE"}
    assert store.get_task(card.id).status == "In Progress"
    ok = store.finalize_task_conditional(
        {
            "task_id": card.id,
            "generation": second.generation,
            "holder": "worker2",
            "expected_spec_digest": digest,
        }
    )
    assert ok["confirmation"] == "ours_confirmed"
    assert ok["receipt_confirmed"] is True
    assert store.get_task(card.id).status == "Done"


def test_replay_key_conflict_and_single_event(tmp_path: Path) -> None:
    store = ChronosTaskStore(tmp_path / "chronos.db")
    card = _card(store)
    lease = store.acquire_lease(card.id, "worker", ttl_seconds=300)
    digest = _spec_digest(store.get_task(card.id).spec)
    base = {
        "task_id": card.id,
        "generation": lease.generation,
        "holder": "worker",
        "expected_spec_digest": digest,
        "summary": "first",
    }
    first = store.finalize_task_conditional(base)
    assert first["confirmation"] == "ours_confirmed"
    assert first["effect_created"] is True
    completed = first["completed_at"]

    conflict = store.finalize_task_conditional({**base, "summary": "other"})
    assert conflict["confirmation"] == "rejected"
    assert conflict["error"] == "KEY_CONFLICT"

    replay = store.finalize_task_conditional(base)
    assert replay["confirmation"] == "ours_confirmed"
    assert replay["operation_confirmation"] == "confirmed_replay"
    assert replay["effect_created"] is False
    assert replay["completed_at"] == completed
    assert _receipt_count(store, card.id) == 1
    with sqlite3.connect(str(store.path)) as con:
        events = con.execute(
            "SELECT COUNT(*) FROM chronos_events WHERE task_id = ? AND event_type = 'card_finalized'",
            (card.id,),
        ).fetchone()[0]
    assert events == 1
    assert store.get_finalize_receipt(f"{card.id}:{lease.generation}:finalize") == first


def test_concurrent_same_key_single_effect(tmp_path: Path) -> None:
    store = ChronosTaskStore(tmp_path / "chronos.db")
    card = _card(store)
    lease = store.acquire_lease(card.id, "worker", ttl_seconds=300)
    key = f"{card.id}:{lease.generation}:finalize"
    barrier = threading.Barrier(4)

    def worker() -> dict[str, object]:
        barrier.wait(timeout=10)
        return store.finalize_task_conditional(
            {
                "task_id": card.id,
                "generation": lease.generation,
                "holder": "worker",
                "idempotency_key": key,
            }
        )

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = [f.result() for f in [pool.submit(worker) for _ in range(4)]]
    assert all(result["status"] == "Done" for result in results)
    assert all(result["receipt_confirmed"] is True for result in results)
    assert sum(1 for result in results if result["effect_created"]) == 1
    assert _receipt_count(store, card.id) == 1


def test_already_done_by_other_is_not_confirmed_delivery(tmp_path: Path) -> None:
    store = ChronosTaskStore(tmp_path / "chronos.db")
    card = _card(store)
    raw = store.finalize_task(card.id, force=True)
    assert raw["status"] == "Done"
    out = store.finalize_task_conditional(
        {"task_id": card.id, "generation": 1, "holder": "worker"}
    )
    assert out["confirmation"] == "already_done_other"
    assert out["receipt_confirmed"] is False
    assert out["error"] == "already_done_other"
    assert _receipt_count(store, card.id) == 0


def test_dependency_gate_unblocking_and_blocked_card(tmp_path: Path) -> None:
    store = ChronosTaskStore(tmp_path / "chronos.db")
    parent = _card(store, "Parent")
    child = _card(store, "Child", dependency_ids=[parent.id])
    lease = store.acquire_lease(child.id, "worker", ttl_seconds=300)
    digest = _spec_digest(store.get_task(child.id).spec)

    blocked_by_parent = store.finalize_task_conditional(
        {
            "task_id": child.id,
            "generation": lease.generation,
            "holder": "worker",
            "expected_spec_digest": digest,
        }
    )
    assert blocked_by_parent["confirmation"] == "rejected"
    assert blocked_by_parent["error"] == "DEPENDENCY_INCOMPLETE"
    assert store.get_task(child.id).status == "To Do"
    assert _receipt_count(store, child.id) == 0

    parent_lease = store.acquire_lease(parent.id, "worker", ttl_seconds=300)
    parent_done = store.finalize_task_conditional(
        {
            "task_id": parent.id,
            "generation": parent_lease.generation,
            "holder": "worker",
            "expected_spec_digest": _spec_digest(store.get_task(parent.id).spec),
        }
    )
    assert parent_done["status"] == "Done"

    grandchild = _card(store, "Grandchild", column="To Do", dependency_ids=[child.id])
    done = store.finalize_task_conditional(
        {
            "task_id": child.id,
            "generation": lease.generation,
            "holder": "worker",
            "expected_spec_digest": digest,
        }
    )
    assert done["confirmation"] == "ours_confirmed"
    assert done["unblocked_count"] == 1
    assert store.get_task(grandchild.id).status == "Ready"

    blocked = _card(store, "Blocked card")
    blocked_lease = store.acquire_lease(blocked.id, "worker", ttl_seconds=300)
    assert store.block_task(blocked.id, "decision pending")
    blocked_out = store.finalize_task_conditional(
        {
            "task_id": blocked.id,
            "generation": blocked_lease.generation,
            "holder": "worker",
            "expected_spec_digest": _spec_digest(store.get_task(blocked.id).spec),
        }
    )
    assert blocked_out["confirmation"] == "rejected"
    assert blocked_out["error"] == "CARD_BLOCKED"
    assert _receipt_count(store, blocked.id) == 0


def test_authorization_epoch_is_checked_in_control_db(tmp_path: Path) -> None:
    store = ChronosTaskStore(tmp_path / "chronos.db")
    card = _card(store)
    lease = store.acquire_lease(card.id, "worker", ttl_seconds=300)
    digest = _spec_digest(store.get_task(card.id).spec)
    control_db = tmp_path / "control.db"
    with sqlite3.connect(str(control_db)) as con:
        con.execute(
            "CREATE TABLE control_epochs ("
            "scope TEXT PRIMARY KEY, authorization_epoch INTEGER NOT NULL DEFAULT 0, "
            "stopped_at TEXT, stop_reason TEXT, updated_at TEXT)"
        )
        con.execute(
            "INSERT INTO control_epochs (scope, authorization_epoch) VALUES ('workspace', 1)"
        )
    request = {
        "task_id": card.id,
        "generation": lease.generation,
        "holder": "worker",
        "expected_spec_digest": digest,
        "expected_epoch": 0,
        "control_db_path": str(control_db),
    }
    stale = store.finalize_task_conditional(request)
    assert stale["confirmation"] == "rejected"
    assert stale["error"] == "STALE_AUTHORIZATION"
    assert store.get_task(card.id).status == "In Progress"
    ok = store.finalize_task_conditional({**request, "expected_epoch": 1})
    assert ok["confirmation"] == "ours_confirmed"
    assert ok["authorization_epoch"] == 1
