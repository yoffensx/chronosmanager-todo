"""Database helpers for the conditional finalize transaction."""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import sqlite3
from collections.abc import Mapping
from typing import cast

__all__ = [
    "_column_id",
    "_decode",
    "_dep_status",
    "_ensure_finalize_tables",
    "_is_done",
    "_load_row",
    "_now_iso",
    "_read_epoch",
    "_spec_digest_from_raw",
    "_unblock_dependents",
    "parse_dependency_ids",
]


def _now_iso() -> str:
    return dt.datetime.now(dt.UTC).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def _is_done(value: object) -> bool:
    return isinstance(value, str) and value.strip().lower() == "done"


def _spec_digest_from_raw(raw: object) -> str:
    spec: object = {}
    if isinstance(raw, str) and raw.strip():
        try:
            spec = json.loads(raw)
        except ValueError:
            spec = {}
    if not isinstance(spec, Mapping):
        spec = {}
    payload = {"spec": dict(cast(Mapping[str, object], spec))}
    text = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def parse_dependency_ids(raw: object) -> tuple[bool, tuple[str, ...]]:
    """Parse Chronos dependency_ids; False means the stored value is unreadable."""
    if raw is None:
        return True, ()
    if isinstance(raw, (list, tuple)):
        return True, tuple(str(item) for item in raw if str(item).strip())
    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return True, ()
        try:
            value = json.loads(text)
        except ValueError:
            return False, ()
        if isinstance(value, list):
            return True, tuple(str(item) for item in value if str(item).strip())
        return False, ()
    return False, ()


def _decode(text: object) -> Mapping[str, object] | None:
    if not isinstance(text, str) or not text.strip():
        return None
    try:
        value = json.loads(text)
    except ValueError:
        return None
    return cast(Mapping[str, object], value) if isinstance(value, Mapping) else None


def _ensure_finalize_tables(con: sqlite3.Connection) -> None:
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
        """
        CREATE TABLE IF NOT EXISTS idempotency_keys (
            key TEXT PRIMARY KEY,
            operation TEXT NOT NULL,
            result_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        )
        """
    )


def _load_row(con: sqlite3.Connection, task_id: str) -> sqlite3.Row | None:
    cols = {str(r[1]) for r in con.execute("PRAGMA table_info(tasks)")}
    if "dependency_ids" in cols:
        row = con.execute(
            "SELECT t.board_id, t.title, t.description, t.spec_json, t.dependency_ids, "
            "t.completed_at, c.name AS cur_status, c.kind AS cur_kind "
            "FROM tasks t JOIN columns c ON c.id = t.column_id "
            "WHERE t.id = ? AND t.deleted_at IS NULL",
            (task_id,),
        ).fetchone()
    else:
        row = con.execute(
            "SELECT t.board_id, t.title, t.description, t.spec_json, NULL AS dependency_ids, "
            "t.completed_at, c.name AS cur_status, c.kind AS cur_kind "
            "FROM tasks t JOIN columns c ON c.id = t.column_id "
            "WHERE t.id = ? AND t.deleted_at IS NULL",
            (task_id,),
        ).fetchone()
    return cast(sqlite3.Row | None, row)


def _column_id(con: sqlite3.Connection, board_id: str, name: str) -> str | None:
    row = con.execute(
        "SELECT id FROM columns WHERE board_id = ? AND "
        "(lower(name) = lower(?) OR lower(kind) = lower(?)) LIMIT 1",
        (board_id, name, name),
    ).fetchone()
    return str(row["id"]) if row is not None else None


def _dep_status(con: sqlite3.Connection, dep_id: str) -> tuple[bool, str]:
    row = con.execute(
        "SELECT c.name AS status, c.kind AS kind FROM tasks t "
        "JOIN columns c ON c.id = t.column_id "
        "WHERE t.id = ? AND t.deleted_at IS NULL",
        (dep_id,),
    ).fetchone()
    if row is None:
        return False, ""
    status = str(row["status"] or "")
    kind = str(row["kind"] or "")
    if _is_done(status) or _is_done(kind):
        return True, "Done"
    return True, status


def _read_epoch(control_con: sqlite3.Connection) -> int:
    control_con.execute(
        """
        CREATE TABLE IF NOT EXISTS control_epochs (
            scope TEXT PRIMARY KEY,
            authorization_epoch INTEGER NOT NULL DEFAULT 0,
            stopped_at TEXT,
            stop_reason TEXT,
            updated_at TEXT
        )
        """
    )
    row = control_con.execute(
        "SELECT authorization_epoch FROM control_epochs WHERE scope = 'workspace'"
    ).fetchone()
    return int(row["authorization_epoch"]) if row is not None else 0


def _unblock_dependents(con: sqlite3.Connection, board_id: str, now: str) -> list[dict[str, str]]:
    unblocked: list[dict[str, str]] = []
    cols = {str(r[1]) for r in con.execute("PRAGMA table_info(tasks)")}
    if "dependency_ids" not in cols:
        return unblocked
    children = con.execute(
        "SELECT t.id, t.title, t.dependency_ids, t.board_id, c.name AS col_name, c.kind AS col_kind "
        "FROM tasks t JOIN columns c ON c.id = t.column_id "
        "WHERE t.deleted_at IS NULL AND t.dependency_ids IS NOT NULL"
    ).fetchall()
    for child in children:
        ok, deps = parse_dependency_ids(child["dependency_ids"])
        if not ok or not deps:
            continue
        kind = str(child["col_kind"] or "").lower()
        name = str(child["col_name"] or "").lower()
        if "block" in kind or "block" in name:
            continue
        if not (kind in {"todo", "to do"} or name in {"to do", "todo"}):
            continue
        if any(
            not (_dep_status(con, dep_id)[0] and _dep_status(con, dep_id)[1] == "Done")
            for dep_id in deps
        ):
            continue
        ready_col = _column_id(con, str(child["board_id"]), "Ready")
        if ready_col is None:
            continue
        con.execute(
            "UPDATE tasks SET column_id = ?, updated_at = ? WHERE id = ?",
            (ready_col, now, child["id"]),
        )
        unblocked.append({"id": str(child["id"]), "title": str(child["title"])})
    return unblocked
