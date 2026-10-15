"""Управление жизненным циклом задач SQLite (архивация, нормализация, reaper stale задач)."""

from __future__ import annotations

import datetime
import json
import logging
import sqlite3
from collections.abc import Callable
from typing import Any

from chronos_store.event_bus import ChronosEvent, ChronosEventBus
from chronos_store.sqlite_leases import SqliteLeaseManager
from chronos_store.sqlite_schema import DONE_KEEP_VISIBLE

logger = logging.getLogger("chronos.lifecycle")


class SqliteLifecycle:
    """Изолированная логика жизненного цикла задач SQLite."""

    @staticmethod
    def parse_dep_ids(raw: Any) -> list[str]:
        if not raw:
            return []
        if isinstance(raw, list):
            return [str(x) for x in raw]
        try:
            val = json.loads(str(raw))
            return [str(x) for x in val] if isinstance(val, list) else []
        except Exception as exc:
            logger.debug("dependency_ids parse fallback to CSV: %s", exc)
            return [x.strip() for x in str(raw).split(",") if x.strip()]

    @classmethod
    def unfinished_deps_count(
        cls, con: sqlite3.Connection, deps: list[str], exclude_task_id: str | None = None
    ) -> int:
        if not deps:
            return 0
        done_cid_rows = con.execute(
            "SELECT id FROM columns WHERE kind = 'done' OR name = 'Done'"
        ).fetchall()
        done_cids = [str(r["id"]) for r in done_cid_rows]
        tasks = con.execute(  # nosec: S608
            f"SELECT id, completed_at, column_id FROM tasks WHERE id IN ({','.join(['?'] * len(deps))}) AND deleted_at IS NULL",
            deps,
        ).fetchall()
        unfinished = 0
        for t in tasks:
            if exclude_task_id and str(t["id"]) == str(exclude_task_id):
                continue
            if not (bool(t["completed_at"]) or (str(t["column_id"]) in done_cids)):
                unfinished += 1
        return unfinished

    @classmethod
    def sweep_done_window(
        cls,
        con: sqlite3.Connection,
        board_id: str,
        column_id_fn: Callable[[sqlite3.Connection, str, str], str],
    ) -> None:
        has_tasks = con.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='tasks'"
        ).fetchone()
        if not has_tasks:
            return
        cols = {str(r[1]) for r in con.execute("PRAGMA table_info(tasks)")}
        if "archived_at" not in cols:
            return
        cid = column_id_fn(con, board_id, "Done")
        now = (
            datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3]
            + "Z"
        )
        rows = con.execute(
            "SELECT id FROM tasks WHERE board_id = ? AND column_id = ? AND deleted_at IS NULL AND archived_at IS NULL ORDER BY COALESCE(completed_at, updated_at, created_at) DESC, position DESC",
            (board_id, cid),
        ).fetchall()
        if len(rows) > DONE_KEEP_VISIBLE:
            stale_ids = [str(r["id"]) for r in rows[DONE_KEEP_VISIBLE:]]
            con.execute(  # nosec: S608
                f"UPDATE tasks SET archived_at = ?, updated_at = ? WHERE id IN ({','.join(['?'] * len(stale_ids))})",
                [now, now, *stale_ids],
            )

    @classmethod
    def sweep_all_done_windows(
        cls,
        con: sqlite3.Connection,
        column_id_fn: Callable[[sqlite3.Connection, str, str], str],
    ) -> None:
        has_boards = con.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='boards'"
        ).fetchone()
        if not has_boards:
            return
        for b in con.execute("SELECT id FROM boards").fetchall():
            cls.sweep_done_window(con, str(b["id"]), column_id_fn)

    @classmethod
    def normalize_legacy_lifecycle(
        cls,
        con: sqlite3.Connection,
        column_id_fn: Callable[[sqlite3.Connection, str, str], str],
    ) -> None:
        has_tasks = con.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='tasks'"
        ).fetchone()
        if not has_tasks:
            return
        cols = {str(r[1]) for r in con.execute("PRAGMA table_info(tasks)")}
        if "dependency_ids" not in cols:
            return

        # 1. Застрявшие в Blocked без '## Blocked'
        blocked_rows = con.execute(
            "SELECT t.id, t.board_id, t.description, t.dependency_ids FROM tasks t JOIN columns c ON c.id = t.column_id WHERE (c.kind = 'blocked' OR c.name = 'Blocked') AND t.deleted_at IS NULL AND t.dependency_ids IS NOT NULL"
        ).fetchall()
        for row in blocked_rows:
            desc = row["description"] or ""
            if "## Blocked" in desc:
                continue
            deps = cls.parse_dep_ids(row["dependency_ids"])
            unfin = cls.unfinished_deps_count(con, deps)
            target_name = "To Do" if unfin > 0 else "Ready"
            cid = column_id_fn(con, str(row["board_id"]), target_name)
            con.execute("UPDATE tasks SET column_id = ? WHERE id = ?", (cid, row["id"]))

        # 2. To Do с полностью закрытыми dependency_ids -> перевод в Ready
        todo_rows = con.execute(
            "SELECT t.id, t.board_id, t.dependency_ids FROM tasks t JOIN columns c ON c.id = t.column_id WHERE (c.kind = 'todo' OR c.name = 'To Do') AND t.deleted_at IS NULL AND t.dependency_ids IS NOT NULL"
        ).fetchall()
        for row in todo_rows:
            deps = cls.parse_dep_ids(row["dependency_ids"])
            if deps and cls.unfinished_deps_count(con, deps) == 0:
                cid = column_id_fn(con, str(row["board_id"]), "Ready")
                con.execute("UPDATE tasks SET column_id = ? WHERE id = ?", (cid, row["id"]))

        # 3. Backfill task_dependencies from legacy dependency_ids
        has_dep_table = con.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='task_dependencies'"
        ).fetchone()
        if has_dep_table and "dependency_ids" in cols:
            dep_tasks = con.execute(
                "SELECT id, dependency_ids FROM tasks WHERE dependency_ids IS NOT NULL AND deleted_at IS NULL"
            ).fetchall()
            for dt in dep_tasks:
                tid = str(dt["id"])
                for dep in cls.parse_dep_ids(dt["dependency_ids"]):
                    con.execute(
                        "INSERT OR IGNORE INTO task_dependencies (task_id, depends_on_id) VALUES (?, ?)",
                        (tid, dep),
                    )

    @classmethod
    def reap_stale_tasks(
        cls,
        con: sqlite3.Connection,
        column_id_fn: Callable[[sqlite3.Connection, str, str], str],
        max_stale_seconds: int = 3600,
    ) -> list[dict[str, Any]]:
        """Автоматический сброс просроченных In Progress задач обратно в Ready."""
        now_dt = datetime.datetime.now(datetime.timezone.utc)
        now_iso = now_dt.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
        cutoff_dt = now_dt - datetime.timedelta(seconds=max_stale_seconds)
        cutoff_iso = cutoff_dt.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"

        expired_lease_task_ids = set(SqliteLeaseManager.reap_stale_leases(con))

        in_prog_rows = con.execute(
            "SELECT t.id, t.board_id, t.title, t.updated_at, t.created_at, tl.expires_at "
            "FROM tasks t "
            "JOIN columns c ON c.id = t.column_id "
            "LEFT JOIN task_leases tl ON tl.task_id = t.id "
            "WHERE (c.kind = 'in_progress' OR c.name = 'In Progress') "
            "AND t.deleted_at IS NULL AND t.archived_at IS NULL"
        ).fetchall()

        reaped = []
        for r in in_prog_rows:
            tid = str(r["id"])
            exp = str(r["expires_at"]) if r["expires_at"] else None
            upd = str(r["updated_at"] or r["created_at"] or "")

            is_stale = False
            if tid in expired_lease_task_ids:
                is_stale = True
            elif exp is not None:
                if exp < now_iso:
                    is_stale = True
            else:
                if not upd or upd < cutoff_iso:
                    is_stale = True

            if is_stale:
                bid = str(r["board_id"])
                cid = column_id_fn(con, bid, "Ready")
                con.execute(
                    "UPDATE tasks SET column_id = ?, updated_at = ? WHERE id = ?",
                    (cid, now_iso, tid),
                )
                con.execute("DELETE FROM task_leases WHERE task_id = ?", (tid,))
                con.execute("DELETE FROM locks WHERE task_id = ?", (tid,))
                reaped.append({"id": tid, "title": str(r["title"]), "board_id": bid})
                # Событие в persistent outbox: сброс задачи не остаётся молчанкой
                try:
                    ChronosEventBus.publish(
                        ChronosEvent(
                            event_type="task_reaped",
                            task_id=tid,
                            payload={
                                "board_id": bid,
                                "title": str(r["title"]),
                                "reason": "stale_in_progress",
                            },
                        ),
                        con=con,
                    )
                except Exception as exc:
                    logger.debug("task_reaped event not published for %s: %s", tid, exc)

        return reaped
