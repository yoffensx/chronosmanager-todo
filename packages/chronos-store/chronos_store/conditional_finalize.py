"""Conditional finalize transaction for Chronos SQLite.

This is the single lifecycle write path used by TALOS finalize: it checks the
frozen acceptance evidence, card status, parents, subtasks, lease and the goal
authorization epoch, then writes Done, canonical dependent unblocking, the
receipt and one outbox event in the same transaction.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import sqlite3
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol, cast

from .conditional_finalize_db import (
    _column_id,
    _decode,
    _dep_status,
    _ensure_finalize_tables,
    _is_done,
    _load_row,
    _now_iso,
    _read_epoch,
    _spec_digest_from_raw,
    _unblock_dependents,
    parse_dependency_ids,
)

__all__ = [
    "FinalizeRequest",
    "get_receipt_by_key",
    "parse_dependency_ids",
    "run_conditional_finalize",
]


class _PathStore(Protocol):
    path: str | Path


@dataclass(frozen=True)
class FinalizeRequest:
    task_id: str
    generation: int
    holder: str = ""
    expected_spec_digest: str = ""
    expected_requirements_hash: str = ""
    expected_candidate_ref: str = ""
    expected_candidate_digest: str = ""
    expected_epoch: int | None = None
    control_db_path: str = ""
    summary: str | None = None
    idempotency_key: str = ""
    run_id: str = ""
    evidence: Mapping[str, object] | None = None

    @classmethod
    def from_mapping(cls, payload: Mapping[str, object]) -> FinalizeRequest:
        """Build a request from a plain mapping (SDK/MCP/CLI boundary)."""
        generation = payload.get("generation")
        if not isinstance(generation, int) or isinstance(generation, bool):
            raise ValueError("generation must be an integer")
        epoch_raw = payload.get("expected_epoch")
        expected_epoch: int | None = None
        if epoch_raw is not None:
            if not isinstance(epoch_raw, int) or isinstance(epoch_raw, bool):
                raise ValueError("expected_epoch must be an integer or null")
            expected_epoch = epoch_raw

        def _text(name: str) -> str:
            value = payload.get(name, "")
            return str(value) if value is not None else ""

        summary_raw = payload.get("summary")
        summary = str(summary_raw) if summary_raw is not None else None
        evidence_raw = payload.get("evidence")
        evidence: Mapping[str, object] | None = None
        if isinstance(evidence_raw, Mapping):
            evidence = dict(cast(Mapping[str, object], evidence_raw))
        return cls(
            task_id=_text("task_id"),
            generation=generation,
            holder=_text("holder"),
            expected_spec_digest=_text("expected_spec_digest"),
            expected_requirements_hash=_text("expected_requirements_hash"),
            expected_candidate_ref=_text("expected_candidate_ref"),
            expected_candidate_digest=_text("expected_candidate_digest"),
            expected_epoch=expected_epoch,
            control_db_path=_text("control_db_path"),
            summary=summary,
            idempotency_key=_text("idempotency_key"),
            run_id=_text("run_id"),
            evidence=evidence,
        )


def _request_hash(request: FinalizeRequest, key: str) -> str:
    payload = {
        "task_id": request.task_id,
        "generation": request.generation,
        "holder": request.holder,
        "spec_digest": request.expected_spec_digest,
        "requirements_hash": request.expected_requirements_hash,
        "candidate_ref": request.expected_candidate_ref,
        "candidate_digest": request.expected_candidate_digest,
        "epoch": request.expected_epoch,
        "key": key,
        "run_id": request.run_id,
        "summary": request.summary,
    }
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _reject(
    con: sqlite3.Connection,
    control_con: sqlite3.Connection | None,
    payload: dict[str, object],
) -> dict[str, object]:
    with contextlib.suppress(sqlite3.Error):
        con.rollback()
    if control_con is not None:
        with contextlib.suppress(sqlite3.Error):
            control_con.rollback()
    return payload


def _status_reject(
    con: sqlite3.Connection,
    control_con: sqlite3.Connection | None,
    task_id: str,
    cur_status: str,
    error: str,
) -> dict[str, object]:
    return _reject(
        con,
        control_con,
        {
            "id": task_id,
            "status": cur_status,
            "card_status": cur_status,
            "error": error,
            "error_code": error,
            "confirmation": "rejected",
        },
    )


def _reject_payload(
    con: sqlite3.Connection,
    control_con: sqlite3.Connection | None,
    payload: dict[str, object],
) -> dict[str, object]:
    return _reject(con, control_con, payload)


def _check_card_status(
    con: sqlite3.Connection,
    control_con: sqlite3.Connection | None,
    request: FinalizeRequest,
    row: sqlite3.Row,
    cur_status: str,
    cur_kind: str,
) -> dict[str, object] | None:
    if _is_done(cur_status) or _is_done(cur_kind):
        return _reject_payload(
            con,
            control_con,
            {
                "id": request.task_id,
                "status": "Done",
                "card_status": "Done",
                "receipt_confirmed": False,
                "checks_confirmed": False,
                "confirmation": "already_done_other",
                "error": "already_done_other",
                "error_code": "already_done_other",
            },
        )
    if "block" in cur_status.lower() or "block" in cur_kind.lower():
        return _status_reject(con, control_con, request.task_id, cur_status, "CARD_BLOCKED")
    allowed = {"in progress", "ready", "to do", "todo"}
    if cur_status.strip().lower() not in allowed and cur_kind.strip().lower() not in allowed:
        return _status_reject(con, control_con, request.task_id, cur_status, "INVALID_STATUS")
    return None


def _check_requirements(
    con: sqlite3.Connection,
    control_con: sqlite3.Connection | None,
    request: FinalizeRequest,
    row: sqlite3.Row,
    cur_status: str,
) -> dict[str, object] | None:
    actual_spec = _spec_digest_from_raw(row["spec_json"])
    if request.expected_spec_digest and actual_spec != request.expected_spec_digest:
        return _reject_payload(
            con,
            control_con,
            {
                "id": request.task_id,
                "status": cur_status,
                "card_status": cur_status,
                "error": "STALE_REQUIREMENTS",
                "error_code": "STALE_REQUIREMENTS",
                "confirmation": "rejected",
            },
        )
    return None


def _check_parents(
    con: sqlite3.Connection,
    control_con: sqlite3.Connection | None,
    task_id: str,
    row: sqlite3.Row,
    cur_status: str,
) -> dict[str, object] | None:
    deps_ok, deps = parse_dependency_ids(row["dependency_ids"])
    if not deps_ok:
        return _status_reject(con, control_con, task_id, cur_status, "DEPENDENCY_UNREADABLE")
    for dep_id in deps:
        exists, dep_status = _dep_status(con, dep_id)
        if not exists or dep_status != "Done":
            return _status_reject(con, control_con, task_id, cur_status, "DEPENDENCY_INCOMPLETE")
    return None


def _check_lease_and_subtasks(
    con: sqlite3.Connection,
    control_con: sqlite3.Connection | None,
    request: FinalizeRequest,
    cur_status: str,
) -> dict[str, object] | None:
    lease = con.execute(
        "SELECT holder, generation, expires_at FROM task_leases WHERE task_id = ?",
        (request.task_id,),
    ).fetchone()
    if lease is None or str(lease["expires_at"]) < _now_iso():
        return _status_reject(con, control_con, request.task_id, cur_status, "STALE_LEASE")
    if int(lease["generation"]) != request.generation:
        return _status_reject(con, control_con, request.task_id, cur_status, "STALE_LEASE")
    if request.holder and str(lease["holder"]) != request.holder:
        return _status_reject(con, control_con, request.task_id, cur_status, "FOREIGN_LEASE")
    open_subs = con.execute(
        "SELECT COUNT(*) FROM subtasks WHERE task_id = ? AND done = 0", (request.task_id,)
    ).fetchone()[0]
    if int(open_subs) > 0:
        return _status_reject(con, control_con, request.task_id, cur_status, "OPEN_SUBTASKS")
    return None


def _check_epoch(
    con: sqlite3.Connection,
    control_con: sqlite3.Connection | None,
    request: FinalizeRequest,
    cur_status: str,
) -> dict[str, object] | None:
    if request.expected_epoch is None or control_con is None:
        return None
    if _read_epoch(control_con) != request.expected_epoch:
        return _status_reject(con, control_con, request.task_id, cur_status, "STALE_AUTHORIZATION")
    return None


def _validate(
    con: sqlite3.Connection,
    control_con: sqlite3.Connection | None,
    request: FinalizeRequest,
    row: sqlite3.Row,
) -> tuple[dict[str, object] | None, str]:
    task_id = request.task_id
    cur_status = str(row["cur_status"] or "")
    cur_kind = str(row["cur_kind"] or "")
    checks = (
        _check_card_status(con, control_con, request, row, cur_status, cur_kind),
        _check_requirements(con, control_con, request, row, cur_status),
        _check_parents(con, control_con, task_id, row, cur_status),
        _check_lease_and_subtasks(con, control_con, request, cur_status),
        _check_epoch(con, control_con, request, cur_status),
    )
    for rejected in checks:
        if rejected is not None:
            return rejected, ""
    done_col = _column_id(con, str(row["board_id"]), "Done")
    if done_col is None:
        return (
            _reject_payload(
                con,
                control_con,
                {
                    "id": task_id,
                    "error": "DONE_COLUMN_MISSING",
                    "error_code": "DONE_COLUMN_MISSING",
                    "confirmation": "rejected",
                },
            ),
            "",
        )
    return None, done_col


def _apply(
    con: sqlite3.Connection,
    request: FinalizeRequest,
    done_col: str,
    key: str,
    request_hash: str,
) -> dict[str, object]:
    now = _now_iso()
    row = con.execute("SELECT board_id FROM tasks WHERE id = ?", (request.task_id,)).fetchone()
    board_id = str(row["board_id"]) if row is not None else ""
    con.execute("UPDATE subtasks SET done = 1 WHERE task_id = ?", (request.task_id,))
    con.execute(
        "UPDATE tasks SET column_id = ?, completed_at = ?, updated_at = ? WHERE id = ?",
        (done_col, now, now, request.task_id),
    )
    con.execute("DELETE FROM task_leases WHERE task_id = ?", (request.task_id,))
    tables = {str(r[0]) for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if "subtask_leases" in tables:
        con.execute("DELETE FROM subtask_leases WHERE task_id = ?", (request.task_id,))
    if "locks" in tables:
        con.execute("DELETE FROM locks WHERE task_id = ?", (request.task_id,))
    unblocked = _unblock_dependents(con, board_id, now)
    result: dict[str, object] = {
        "id": request.task_id,
        "status": "Done",
        "completed_at": now,
        "summary": request.summary,
        "unblocked_children": unblocked,
        "unblocked_count": len(unblocked),
        "card_status": "Done",
        "receipt_confirmed": True,
        "confirmation": "ours_confirmed",
        "operation_confirmation": "confirmed_new",
        "effect_created": True,
        "checks_confirmed": False,
        "requirements_hash": request.expected_requirements_hash,
        "candidate_ref": request.expected_candidate_ref,
        "candidate_digest": request.expected_candidate_digest,
        "authorization_epoch": request.expected_epoch,
        "run_id": request.run_id,
        "idempotency_key": key,
        "holder": request.holder,
        "_request_hash": request_hash,
    }
    if request.evidence is not None:
        result["evidence"] = dict(request.evidence)
    payload = {
        "unblocked": unblocked,
        "summary": request.summary,
        "candidate_digest": request.expected_candidate_digest,
        "requirements_hash": request.expected_requirements_hash,
        "run_id": request.run_id,
    }
    con.execute(
        "INSERT INTO chronos_events (event_type, task_id, subtask_id, payload_json, created_at) "
        "VALUES ('card_finalized', ?, NULL, ?, ?)",
        (request.task_id, json.dumps(payload, ensure_ascii=False), now),
    )
    con.execute(
        "INSERT INTO idempotency_keys (key, operation, result_json, created_at) "
        "VALUES (?, 'finalize_task', ?, ?)",
        (key, json.dumps(result, ensure_ascii=False), now),
    )
    con.commit()
    return result


def run_conditional_finalize(store: object, request: FinalizeRequest) -> dict[str, object]:
    """Execute the single conditional finalize transaction against store.path."""
    path = Path(cast(_PathStore, store).path)
    key = request.idempotency_key or f"{request.task_id}:{request.generation}:finalize"
    req_hash = _request_hash(request, key)
    con = sqlite3.connect(str(path), timeout=30.0, isolation_level=None)
    con.row_factory = sqlite3.Row
    control_con: sqlite3.Connection | None = None
    try:
        _ensure_finalize_tables(con)
        if request.control_db_path and request.expected_epoch is not None:
            control_path = Path(request.control_db_path)
            control_path.parent.mkdir(parents=True, exist_ok=True)
            control_con = sqlite3.connect(str(control_path), timeout=30.0, isolation_level=None)
            control_con.row_factory = sqlite3.Row
            control_con.execute("BEGIN IMMEDIATE")
        con.execute("BEGIN IMMEDIATE")
        cached_row = con.execute(
            "SELECT result_json FROM idempotency_keys WHERE key = ?", (key,)
        ).fetchone()
        if cached_row is not None:
            cached = _decode(cached_row["result_json"])
            if cached is None:
                return _reject(
                    con,
                    control_con,
                    {
                        "id": request.task_id,
                        "error": "CORRUPT_RECEIPT",
                        "error_code": "CORRUPT_RECEIPT",
                        "confirmation": "indeterminate",
                    },
                )
            if cached.get("_request_hash") != req_hash:
                return _reject(
                    con,
                    control_con,
                    {
                        "id": request.task_id,
                        "error": "KEY_CONFLICT",
                        "error_code": "KEY_CONFLICT",
                        "confirmation": "rejected",
                    },
                )
            replay = dict(cached)
            replay["confirmation"] = "ours_confirmed"
            replay["operation_confirmation"] = "confirmed_replay"
            replay["receipt_confirmed"] = True
            replay["effect_created"] = False
            replay["card_status"] = "Done"
            replay["idempotency_key"] = key
            with contextlib.suppress(sqlite3.Error):
                con.rollback()
            if control_con is not None:
                with contextlib.suppress(sqlite3.Error):
                    control_con.rollback()
            return replay
        row = _load_row(con, request.task_id)
        if row is None:
            return _reject(
                con,
                control_con,
                {
                    "id": request.task_id,
                    "error": "TASK_NOT_FOUND",
                    "error_code": "TASK_NOT_FOUND",
                    "confirmation": "rejected",
                },
            )
        rejected, done_col = _validate(con, control_con, request, row)
        if rejected is not None:
            return rejected
        result = _apply(con, request, done_col, key, req_hash)
        if control_con is not None:
            with contextlib.suppress(sqlite3.Error):
                control_con.commit()
        return result
    except sqlite3.Error as exc:
        with contextlib.suppress(sqlite3.Error):
            con.rollback()
        if control_con is not None:
            with contextlib.suppress(sqlite3.Error):
                control_con.rollback()
        return {
            "id": request.task_id,
            "error": f"STORAGE_ERROR: {exc}",
            "error_code": "STORAGE_ERROR",
            "confirmation": "indeterminate",
        }
    finally:
        con.close()
        if control_con is not None:
            control_con.close()


def get_receipt_by_key(store: object, key: str) -> Mapping[str, object] | None:
    path = getattr(store, "path", None)
    if not isinstance(path, (str, Path)) or not Path(path).is_file():
        return None
    try:
        with sqlite3.connect(str(path), timeout=10) as con:
            con.row_factory = sqlite3.Row
            row = con.execute(
                "SELECT result_json FROM idempotency_keys WHERE key = ?", (key,)
            ).fetchone()
    except sqlite3.Error:
        return None
    if row is None:
        return None
    return _decode(row["result_json"])
