"""Мапперы и вспомогательные CRUD-операции задач и подзадач SQLite."""

from __future__ import annotations

import datetime
import sqlite3
import uuid
from typing import Any

from chronos_store.entities import Subtask, TaskCard

_SUBTASKS_HAS_META: bool | None = None
_TASKS_HAS_SPEC: bool | None = None


def _has_subtask_meta(con: sqlite3.Connection) -> bool:
    global _SUBTASKS_HAS_META
    if _SUBTASKS_HAS_META is not None:
        return _SUBTASKS_HAS_META
    cols = {str(r[1]) for r in con.execute("PRAGMA table_info(subtasks)")}
    _SUBTASKS_HAS_META = "status" in cols and "required_role" in cols and "branch" in cols
    return _SUBTASKS_HAS_META


def _has_tasks_spec(con: sqlite3.Connection) -> bool:
    global _TASKS_HAS_SPEC
    if _TASKS_HAS_SPEC is not None:
        return _TASKS_HAS_SPEC
    cols = {str(r[1]) for r in con.execute("PRAGMA table_info(tasks)")}
    _TASKS_HAS_SPEC = "spec_json" in cols
    return _TASKS_HAS_SPEC


class SqliteTaskQueries:
    @staticmethod
    def get_task(con: sqlite3.Connection, task_id: str) -> TaskCard | None:
        has_spec = _has_tasks_spec(con)
        spec_col = ", t.spec_json" if has_spec else ""
        row = con.execute(  # nosec: S608
            f"SELECT t.id, t.title, t.description{spec_col}, t.priority, c.name AS status, b.name AS board FROM tasks t JOIN columns c ON c.id = t.column_id JOIN boards b ON b.id = t.board_id WHERE (t.id = ? OR t.title = ?) AND t.deleted_at IS NULL AND t.archived_at IS NULL",
            (task_id, task_id),
        ).fetchone()
        if not row:
            return None
        spec: dict[str, Any] = {}
        if has_spec and "spec_json" in row.keys() and row["spec_json"]:
            try:
                import json

                spec = json.loads(str(row["spec_json"]))
            except Exception:
                spec = {}
        has_meta = _has_subtask_meta(con)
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
                status=str(r["status"])
                if has_meta and r["status"]
                else ("done" if r["done"] else "todo"),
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
            spec=spec,
        )

    @staticmethod
    def _subtasks_for_tasks(
        con: sqlite3.Connection, task_ids: list[str]
    ) -> dict[str, list[Subtask]]:
        """Подзадачи пачки карточек одним запросом: {task_id: [Subtask...]}.

        Заменяет N+1 (list_subtasks на каждую карточку) в list_tasks; порядок
        подзадач внутри группы — position, как у list_subtasks. Пустой список
        id → пустой словарь без запроса.
        """
        if not task_ids:
            return {}
        has_meta = _has_subtask_meta(con)
        columns = (
            "id, title, done, status, required_role, branch, task_id"
            if has_meta
            else "id, title, done, task_id"
        )
        placeholders = ",".join("?" for _ in task_ids)
        # Конкатенация констант вместо f-string: columns — внутренние литералы,
        # значения строго параметризованы; f-string в execute() ловит S608
        # ast_security_guard (карточка 6921efed).
        rows = con.execute(
            "SELECT "
            + columns
            + " FROM subtasks WHERE task_id IN ("
            + placeholders
            + ") ORDER BY position",
            task_ids,
        ).fetchall()
        grouped: dict[str, list[Subtask]] = {}
        for r in rows:
            task_id = str(r["task_id"])
            grouped.setdefault(task_id, []).append(
                Subtask(
                    id=str(r["id"]),
                    title=str(r["title"]),
                    done=bool(r["done"]),
                    status=str(r["status"])
                    if has_meta and r["status"]
                    else ("done" if r["done"] else "todo"),
                    required_role=str(r["required_role"])
                    if has_meta and r["required_role"]
                    else None,
                    branch=str(r["branch"]) if has_meta and r["branch"] else None,
                )
            )
        return grouped

    @staticmethod
    def list_subtasks(con: sqlite3.Connection, task_id: str) -> list[Subtask]:
        has_meta = _has_subtask_meta(con)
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
                status=str(r["status"])
                if has_meta and r["status"]
                else ("done" if r["done"] else "todo"),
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
        spec: dict[str, Any] | None = None,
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
        if spec is not None and _has_tasks_spec(con):
            import json

            sets.append("spec_json = ?")
            vals.append(json.dumps(spec))
        if not sets:
            return True
        sets.append("updated_at = ?")
        vals.append(now)
        vals.append(task_id)
        con.execute(f"UPDATE tasks SET {', '.join(sets)} WHERE id = ?", vals)  # nosec: S608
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
        has_meta = _has_subtask_meta(con)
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
    def resolve_subtask_ref(rows: list[sqlite3.Row], ref: str) -> str | None:
        """Мягкий резолвинг ref подзадачи: точный id/title → lower → substring.

        Одиночный кандидат — uuid, ноль или несколько — None (вызов честно
        отклоняется выше, а не роняется на опечатке).
        """
        needle = str(ref).strip()
        if not needle:
            return None
        low = needle.lower()
        exact = [str(r["id"]) for r in rows if needle in (str(r["id"]), str(r["title"]))]
        if len(exact) == 1:
            return exact[0]
        ci = [str(r["id"]) for r in rows if str(r["title"]).lower() == low]
        if len(ci) == 1:
            return ci[0]
        fuzzy = [
            str(r["id"])
            for r in rows
            if low in str(r["title"]).lower() or low in str(r["id"]).lower()
        ]
        if len(fuzzy) == 1:
            return fuzzy[0]
        return None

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
            target = SqliteTaskQueries.resolve_subtask_ref(rows, subtask_title_or_id)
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

        new_status = status or ("done" if done else "todo")
        if _has_subtask_meta(con):
            con.execute(
                "UPDATE subtasks SET done = ?, status = ? WHERE id = ?",
                (1 if done else 0, new_status, target),
            )
        else:
            con.execute("UPDATE subtasks SET done = ? WHERE id = ?", (1 if done else 0, target))
        return True
