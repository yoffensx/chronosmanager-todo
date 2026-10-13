"""Мапперы и вспомогательные CRUD-операции задач и подзадач SQLite."""

from __future__ import annotations

import datetime
import sqlite3
import uuid

from chronos_store.entities import Subtask, TaskCard


class SqliteTaskQueries:
    @staticmethod
    def get_task(con: sqlite3.Connection, task_id: str) -> TaskCard | None:
        row = con.execute(
            "SELECT t.id, t.title, t.description, t.priority, c.name AS status, b.name AS board FROM tasks t JOIN columns c ON c.id = t.column_id JOIN boards b ON b.id = t.board_id WHERE (t.id = ? OR t.title = ?) AND t.deleted_at IS NULL AND t.archived_at IS NULL",
            (task_id, task_id),
        ).fetchone()
        if not row:
            return None
        cols = {str(r[1]) for r in con.execute("PRAGMA table_info(subtasks)")}
        has_meta = "status" in cols and "required_role" in cols and "branch" in cols
        sub_query = (
            "SELECT id, title, done, status, required_role, branch FROM subtasks WHERE task_id = ? ORDER BY position"
            if has_meta
            else "SELECT id, title, done FROM subtasks WHERE task_id = ? ORDER BY position"
        )
        sub_rows = con.execute(sub_query, (str(row["id"]),)).fetchall()
        subs = [
            Subtask(
                id=str(r["id"]),
                title=str(r["title"]),
                done=bool(r["done"]),
                status=str(r["status"]) if has_meta and r["status"] else ("done" if r["done"] else "todo"),
                required_role=str(r["required_role"]) if has_meta and r["required_role"] else None,
                branch=str(r["branch"]) if has_meta and r["branch"] else None,
            )
            for r in sub_rows
        ]
        return TaskCard(
            id=str(row["id"]),
            title=str(row["title"]),
            status=str(row["status"]),
            description=str(row["description"] or ""),
            priority=str(row["priority"]),
            board=str(row["board"]),
            subtasks=subs,
        )

    @staticmethod
    def list_subtasks(con: sqlite3.Connection, task_id: str) -> list[Subtask]:
        cols = {str(r[1]) for r in con.execute("PRAGMA table_info(subtasks)")}
        has_meta = "status" in cols and "required_role" in cols and "branch" in cols
        sub_query = (
            "SELECT id, title, done, status, required_role, branch FROM subtasks WHERE task_id = ? ORDER BY position"
            if has_meta
            else "SELECT id, title, done FROM subtasks WHERE task_id = ? ORDER BY position"
        )
        rows = con.execute(sub_query, (task_id,)).fetchall()
        return [
            Subtask(
                id=str(r["id"]),
                title=str(r["title"]),
                done=bool(r["done"]),
                status=str(r["status"]) if has_meta and r["status"] else ("done" if r["done"] else "todo"),
                required_role=str(r["required_role"]) if has_meta and r["required_role"] else None,
                branch=str(r["branch"]) if has_meta and r["branch"] else None,
            )
            for r in rows
        ]

    @staticmethod
    def update_task(
        con: sqlite3.Connection,
        task_id: str,
        title: str | None = None,
        description: str | None = None,
        priority: str | None = None,
    ) -> bool:
        now = (
            datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
        )
        sets, vals = [], []
        if title:
            sets.append("title = ?")
            vals.append(title)
        if description is not None:
            sets.append("description = ?")
            vals.append(description)
        if priority:
            sets.append("priority = ?")
            vals.append(priority)
        if not sets:
            return True
        sets.append("updated_at = ?")
        vals.append(now)
        vals.append(task_id)
        con.execute(f"UPDATE tasks SET {', '.join(sets)} WHERE id = ?", vals)
        return True

    @staticmethod
    def create_subtask(
        con: sqlite3.Connection,
        task_id: str,
        title: str,
        subtask_id: str | None = None,
        required_role: str | None = None,
        branch: str | None = None,
    ) -> Subtask:
        sid = subtask_id or str(uuid.uuid4())
        pos_row = con.execute(
            "SELECT COALESCE(MAX(position), -1) AS p FROM subtasks WHERE task_id = ?", (task_id,)
        ).fetchone()
        pos = int(pos_row["p"]) + 1 if pos_row else 0
        cols = {str(r[1]) for r in con.execute("PRAGMA table_info(subtasks)")}
        has_meta = "status" in cols and "required_role" in cols and "branch" in cols
        if has_meta:
            con.execute(
                "INSERT INTO subtasks (id, task_id, title, done, position, status, required_role, branch) "
                "VALUES (?, ?, ?, 0, ?, 'todo', ?, ?)",
                (sid, task_id, title, pos, required_role, branch),
            )
        else:
            con.execute(
                "INSERT INTO subtasks (id, task_id, title, done, position) VALUES (?, ?, ?, 0, ?)",
                (sid, task_id, title, pos),
            )
        return Subtask(
            id=sid,
            title=title,
            done=False,
            status="todo",
            required_role=required_role,
            branch=branch,
        )

    @staticmethod
    def update_subtask(
        con: sqlite3.Connection,
        task_id: str,
        subtask_title_or_id: str,
        done: bool,
        status: str | None = None,
        fencing_token: int | None = None,
    ) -> bool:
        rows = con.execute(
            "SELECT id, title FROM subtasks WHERE task_id = ?", (task_id,)
        ).fetchall()
        target = next(
            (str(r["id"]) for r in rows if subtask_title_or_id in (str(r["id"]), str(r["title"]))),
            None,
        )
        if not target:
            return False

        # Fencing token enforcement (Zero-Trust distributed consensus)
        has_sub_leases = con.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='subtask_leases'"
        ).fetchone()
        if has_sub_leases:
            lease_row = con.execute(
                "SELECT generation, holder, expires_at FROM subtask_leases WHERE task_id = ? AND subtask_id = ?",
                (task_id, target),
            ).fetchone()
            if lease_row is not None:
                active_gen = int(lease_row["generation"])
                if fencing_token is not None and fencing_token < active_gen:
                    raise ValueError(
                        f"STALE_FENCING_TOKEN: subtask lease generation is {active_gen}, but received {fencing_token}"
                    )

        cols = {str(r[1]) for r in con.execute("PRAGMA table_info(subtasks)")}
        new_status = status or ("done" if done else "todo")
        if "status" in cols:
            con.execute(
                "UPDATE subtasks SET done = ?, status = ? WHERE id = ?",
                (1 if done else 0, new_status, target),
            )
        else:
            con.execute("UPDATE subtasks SET done = ? WHERE id = ?", (1 if done else 0, target))
        return True
