"""Chronos PostgreSQL Task Store — компактный фасад (SLOC <= 350, ADR-0011)."""

from __future__ import annotations

import json
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any

from chronos_store.chronos_sqlite import (
    CANONICAL_BOARDS,
    DISSOLVED_BOARDS,
    DOMAIN_BOARDS_HINT,
    KIND_TO_NAME,
    NAME_TO_KIND,
    TALOS_TO_KIND,
    normalize_board_name,
)
from chronos_store.entities import Subtask, TaskCard, TaskLease, TaskLock
from chronos_store.pg_leases import PgLeaseManager, _uuid

try:
    import psycopg
    from psycopg.rows import dict_row
except ImportError as _exc:  # pragma: no cover
    psycopg = None  # type: ignore[assignment]
    dict_row = None  # type: ignore[assignment]
    _PSYCOPG_ERR = _exc


def _require_psycopg() -> None:
    if psycopg is None:
        raise RuntimeError(
            "psycopg не установлен: pip install 'chronos-store[pg]'"
        ) from _PSYCOPG_ERR


class ChronosPgTaskStore:
    def __init__(self, dsn: str | None = None) -> None:
        _require_psycopg()
        self.dsn = dsn or "postgresql://postgres:postgres@127.0.0.1:5432/chronos"

    @contextmanager
    def _conn(self) -> Iterator[Any]:
        _require_psycopg()
        with psycopg.connect(self.dsn, row_factory=dict_row) as con:  # type: ignore[union-attr]
            yield con

    # -- Board Operations ---------------------------------------------------
    def list_projects(self) -> list[str]:
        return list(CANONICAL_BOARDS.keys())

    def list_boards(self, project: str | None = None) -> list[str]:
        with self._conn() as con:
            rows = con.execute(
                "SELECT name FROM chronos.boards WHERE deleted_at IS NULL ORDER BY name"
            ).fetchall()
            return [str(r["name"]) for r in rows]

    def get_kanban_summary(self, project: str | None = None) -> dict[str, int]:
        summary = {name: 0 for name in KIND_TO_NAME.values()}
        with self._conn() as con:
            query = (
                "SELECT c.kind, c.name FROM chronos.cards t"
                " JOIN chronos.columns c ON c.id = t.column_id"
                " JOIN chronos.boards b ON b.id = t.board_id"
                " WHERE t.deleted_at IS NULL AND t.archived_at IS NULL"
            )
            params: list[Any] = []
            if project:
                query += " AND b.name = %s"
                params.append(normalize_board_name(project))
            for row in con.execute(query, params).fetchall():
                kind = str(row["kind"]) if row["kind"] else NAME_TO_KIND.get(str(row["name"]))
                canon = KIND_TO_NAME.get(kind or "", str(row["name"]))
                if canon in summary:
                    summary[canon] += 1
            return summary

    def _audit_rows(
        self, con: Any, condition: str, params: list[Any], project: str | None
    ) -> list[dict[str, str]]:
        query = (
            "SELECT t.id, t.title, b.name AS board FROM chronos.cards t"
            " JOIN chronos.columns c ON c.id = t.column_id"
            " JOIN chronos.boards b ON b.id = t.board_id"
            " WHERE t.deleted_at IS NULL AND t.archived_at IS NULL AND " + condition
        )
        values = list(params)
        if project:
            query += " AND b.name = %s"
            values.append(normalize_board_name(project))
        return [
            {"id": str(r["id"]), "title": str(r["title"]), "board": str(r["board"])}
            for r in con.execute(query, values).fetchall()
        ]

    def audit_tasks(self, project: str | None = None, stale_days: float = 3.0) -> dict[str, Any]:
        """Паритет с SQLite: Blocked + stale In Progress (waiting — без DAG в PG)."""
        if stale_days <= 0:
            raise ValueError("stale_days: положительное число")
        with self._conn() as con:
            blocked = self._audit_rows(
                con, "(c.kind = 'blocked' OR c.name = 'Blocked')", [], project
            )
            stale = self._audit_rows(
                con,
                "(c.kind = 'in_progress' OR c.name = 'In Progress')"
                " AND t.updated_at < now() - (%s * interval '1 day')",
                [stale_days],
                project,
            )
        return {"waiting": [], "stale": stale, "blocked": blocked}

    def get_active_board(self) -> dict[str, Any] | None:
        with self._conn() as con:
            row = con.execute(
                "SELECT id, name FROM chronos.boards WHERE is_active = TRUE AND deleted_at IS NULL LIMIT 1"
            ).fetchone()
            return {"id": str(row["id"]), "name": str(row["name"])} if row else None

    def set_active_board(self, project: str) -> dict[str, Any]:
        norm = normalize_board_name(project)
        with self._conn() as con:
            con.execute("UPDATE chronos.boards SET is_active = FALSE")
            row = con.execute(
                "SELECT id, name FROM chronos.boards WHERE name = %s AND deleted_at IS NULL",
                (norm,),
            ).fetchone()
            if not row:
                raise ValueError(f"Доска '{norm}' не найдена")
            con.execute("UPDATE chronos.boards SET is_active = TRUE WHERE id = %s", (row["id"],))
            return {"id": str(row["id"]), "name": str(row["name"]), "is_active": True}

    def _resolve_board_id(self, con: Any, project: str | None) -> uuid.UUID:
        b_name = normalize_board_name(project or "ops-meta")
        if b_name in DISSOLVED_BOARDS:
            raise ValueError(f"{DISSOLVED_BOARDS[b_name]}\n\n{DOMAIN_BOARDS_HINT}")
        row = con.execute(
            "SELECT id FROM chronos.boards WHERE name = %s AND deleted_at IS NULL", (b_name,)
        ).fetchone()
        if row:
            return _uuid(row["id"])
        bid = uuid.uuid4()
        con.execute("INSERT INTO chronos.boards (id, name) VALUES (%s, %s)", (bid, b_name))
        for idx, (kind, name) in enumerate(KIND_TO_NAME.items()):
            con.execute(
                "INSERT INTO chronos.columns (id, board_id, name, position, kind) VALUES (%s, %s, %s, %s, %s)",
                (uuid.uuid4(), bid, name, idx, kind),
            )
        return bid

    def _column_id(self, con: Any, board_id: Any, status_or_kind: str) -> uuid.UUID:
        kind = TALOS_TO_KIND.get(status_or_kind, NAME_TO_KIND.get(status_or_kind, "todo"))
        row = con.execute(
            "SELECT id FROM chronos.columns WHERE board_id = %s AND kind = %s AND deleted_at IS NULL",
            (_uuid(board_id), kind),
        ).fetchone()
        if row:
            return _uuid(row["id"])
        row2 = con.execute(
            "SELECT id FROM chronos.columns WHERE board_id = %s AND name = %s AND deleted_at IS NULL",
            (_uuid(board_id), status_or_kind),
        ).fetchone()
        if row2:
            return _uuid(row2["id"])
        raise ValueError(f"Колонка '{status_or_kind}' не найдена")

    def _has_spec_column(self, con) -> bool:  # noqa: ANN001 - psycopg connection
        """Есть ли `chronos.cards.spec` (миграция ops-meta 16_chronos.sql).

        Старые PG-базы без колонки продолжают работать: чтение опускает spec,
        а запись spec падает с понятной ошибкой, а не тихо теряет тип.
        """
        row = con.execute(
            "SELECT 1 FROM information_schema.columns"
            " WHERE table_schema = 'chronos' AND table_name = 'cards' AND column_name = 'spec'"
        ).fetchone()
        return row is not None

    # -- Task Operations ----------------------------------------------------
    def create_task(
        self,
        project: str,
        title: str,
        description: str = "",
        priority: str = "medium",
        column: str = "To Do",
        invariants: list[str] | None = None,
        gates: list[str] | None = None,
        spec: dict[str, Any] | None = None,
    ) -> TaskCard:
        tid = uuid.uuid4()
        payload = dict(spec or {})
        with self._conn() as con:
            has_spec = self._has_spec_column(con)
            if payload and not has_spec:
                raise ValueError(
                    "PostgreSQL-схема chronos.cards не содержит spec: "
                    "примените миграцию ops-meta/config/db/schemas/16_chronos.sql"
                )
            bid = self._resolve_board_id(con, project)
            cid = self._column_id(con, bid, column)
            pos_row = con.execute(
                "SELECT COALESCE(MAX(position), -1) AS p FROM chronos.cards WHERE column_id = %s",
                (cid,),
            ).fetchone()
            pos = int(pos_row["p"]) + 1 if pos_row else 0
            if has_spec:
                con.execute(
                    "INSERT INTO chronos.cards"
                    " (id, column_id, board_id, title, description, priority, position, spec)"
                    " VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb)",
                    (tid, cid, bid, title, description, priority, pos, json.dumps(payload)),
                )
            else:
                con.execute(
                    "INSERT INTO chronos.cards (id, column_id, board_id, title, description, priority, position) VALUES (%s, %s, %s, %s, %s, %s, %s)",
                    (tid, cid, bid, title, description, priority, pos),
                )
            return TaskCard(
                id=str(tid),
                title=title,
                status=column,
                description=description,
                priority=priority,
                board=project,
                spec=payload,
            )

    def get_task(self, task_id: str) -> TaskCard | None:
        with self._conn() as con:
            has_spec = self._has_spec_column(con)
            spec_col = ", t.spec" if has_spec else ""
            row = con.execute(
                "SELECT t.id, t.title, t.description, t.priority, c.name AS status, b.name AS board"
                + spec_col
                + " FROM chronos.cards t JOIN chronos.columns c ON c.id = t.column_id JOIN chronos.boards b ON b.id = t.board_id WHERE t.id = %s AND t.deleted_at IS NULL",
                (_uuid(task_id),),
            ).fetchone()
            if not row:
                return None
            subs = [
                Subtask(id=str(r["id"]), title=str(r["title"]), done=bool(r["done"]))
                for r in con.execute(
                    "SELECT id, title, done FROM chronos.subtasks WHERE card_id = %s ORDER BY position",
                    (_uuid(task_id),),
                ).fetchall()
            ]
            spec: dict[str, Any] = {}
            if has_spec and row["spec"]:
                spec = dict(row["spec"])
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

    def list_tasks(self, status: str | None = None, project: str | None = None) -> list[TaskCard]:
        with self._conn() as con:
            has_spec = self._has_spec_column(con)
            spec_col = ", t.spec" if has_spec else ""
            query = (
                "SELECT t.id, t.title, t.description, t.priority, c.name AS status, b.name AS board"
                + spec_col
                + " FROM chronos.cards t JOIN chronos.columns c ON c.id = t.column_id JOIN chronos.boards b ON b.id = t.board_id WHERE t.deleted_at IS NULL"
            )
            params: list[Any] = []
            if project:
                query += " AND b.name = %s"
                params.append(normalize_board_name(project))
            if status:
                kind = TALOS_TO_KIND.get(status, NAME_TO_KIND.get(status, status))
                query += " AND (c.kind = %s OR c.name = %s)"
                params.extend([kind, status])
            query += " ORDER BY t.position"
            rows = con.execute(query, params).fetchall()
            return [
                TaskCard(
                    id=str(r["id"]),
                    title=str(r["title"]),
                    status=str(r["status"]),
                    description=str(r["description"] or ""),
                    priority=str(r["priority"]),
                    board=str(r["board"]),
                    spec=dict(r["spec"]) if has_spec and r["spec"] else {},
                )
                for r in rows
            ]

    def set_task_status(self, task_id: str, new_status: str) -> bool:
        with self._conn() as con:
            row = con.execute(
                "SELECT board_id FROM chronos.cards WHERE id = %s AND deleted_at IS NULL",
                (_uuid(task_id),),
            ).fetchone()
            if not row:
                return False
            cid = self._column_id(con, row["board_id"], new_status)
            con.execute(
                "UPDATE chronos.cards SET column_id = %s, updated_at = NOW() WHERE id = %s",
                (cid, _uuid(task_id)),
            )
            return True

    def finalize_task(
        self,
        task_id: str,
        summary: str | None = None,
        force: bool = False,
        lease_generation: int | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        del lease_generation
        with self._conn() as con:
            if idempotency_key:
                cached = PgLeaseManager.get_idempotency(con, idempotency_key)
                if cached:
                    cached_result: dict[str, Any] = json.loads(cached)
                    return cached_result
            row = con.execute(
                "SELECT board_id FROM chronos.cards WHERE id = %s AND deleted_at IS NULL",
                (_uuid(task_id),),
            ).fetchone()
            if not row:
                raise ValueError(f"Задача '{task_id}' не найдена")
            cid = self._column_id(con, row["board_id"], "Done")
            now = datetime.now(timezone.utc).isoformat()
            if not force:
                open_subs = con.execute(
                    "SELECT COUNT(*) AS n FROM chronos.subtasks"
                    " WHERE card_id = %s AND done = FALSE",
                    (_uuid(task_id),),
                ).fetchone()
                if open_subs and int(open_subs["n"]) > 0:
                    raise ValueError(
                        "Незакрытые подзадачи: finalize запрещён до их выполнения "
                        "(force=True — принудительно)"
                    )
            con.execute(
                "UPDATE chronos.subtasks SET done = TRUE WHERE card_id = %s", (_uuid(task_id),)
            )
            con.execute(
                "UPDATE chronos.cards SET column_id = %s, completed_at = NOW(), updated_at = NOW() WHERE id = %s",
                (cid, _uuid(task_id)),
            )
            result: dict[str, Any] = {
                "id": task_id,
                "status": "Done",
                "completed_at": now,
                "summary": summary,
            }
            if idempotency_key:
                PgLeaseManager.record_idempotency(
                    con, idempotency_key, "finalize_task", json.dumps(result)
                )
            return result

    def block_task(self, task_id: str, reason: str | None = None) -> bool:
        """Переводит карточку в Blocked (паритет с SQLite-стором).

        Причина не хранится: в PG-схеме нет отдельной колонки, аудит читает
        колонку/статус. `reason` принимается для совместимости контракта.
        """
        del reason
        return self.set_task_status(task_id, "Blocked")

    def unblock_task(self, task_id: str) -> bool:
        """Возвращает карточку из Blocked в In Progress (паритет с SQLite)."""
        return self.set_task_status(task_id, "In Progress")

    def update_task(
        self,
        task_id: str,
        title: str | None = None,
        description: str | None = None,
        priority: str | None = None,
        spec: dict[str, Any] | None = None,
    ) -> bool:
        with self._conn() as con:
            sets: list[str] = []
            vals: list[str | uuid.UUID] = []
            if title:
                sets.append("title = %s")
                vals.append(title)
            if description is not None:
                sets.append("description = %s")
                vals.append(description)
            if priority:
                sets.append("priority = %s")
                vals.append(priority)
            if spec is not None:
                if not self._has_spec_column(con):
                    raise ValueError(
                        "PostgreSQL-схема chronos.cards не содержит spec: "
                        "примените миграцию ops-meta/config/db/schemas/16_chronos.sql"
                    )
                sets.append("spec = %s::jsonb")
                vals.append(json.dumps(spec))
            if not sets:
                return True
            sets.append("updated_at = NOW()")
            vals.append(_uuid(task_id))
            con.execute(f"UPDATE chronos.cards SET {', '.join(sets)} WHERE id = %s", vals)  # nosec: S608
            return True

    def delete_task(self, task_id: str) -> bool:
        with self._conn() as con:
            con.execute(
                "UPDATE chronos.cards SET deleted_at = NOW(), updated_at = NOW() WHERE id = %s",
                (_uuid(task_id),),
            )
            return True

    def list_subtasks(self, task_id: str) -> list[Subtask]:
        return self.get_subtasks(task_id)

    def get_active_task(self, project: str | None = None) -> TaskCard | None:
        tasks = self.list_tasks(status="In Progress", project=project)
        return tasks[0] if tasks else None

    def get_subtasks(self, task_id: str) -> list[Subtask]:
        with self._conn() as con:
            rows = con.execute(
                "SELECT id, title, done FROM chronos.subtasks WHERE card_id = %s ORDER BY position",
                (_uuid(task_id),),
            ).fetchall()
            return [
                Subtask(id=str(r["id"]), title=str(r["title"]), done=bool(r["done"])) for r in rows
            ]

    def create_subtask(
        self, task_id: str, title: str, subtask_id: str | None = None, legacy_id: str | None = None
    ) -> Subtask:
        sid = _uuid(subtask_id) if subtask_id else uuid.uuid4()
        with self._conn() as con:
            pos_row = con.execute(
                "SELECT COALESCE(MAX(position), -1) AS p FROM chronos.subtasks WHERE card_id = %s",
                (_uuid(task_id),),
            ).fetchone()
            pos = int(pos_row["p"]) + 1 if pos_row else 0
            con.execute(
                "INSERT INTO chronos.subtasks (id, card_id, title, done, position) VALUES (%s, %s, %s, FALSE, %s)",
                (sid, _uuid(task_id), title, pos),
            )
            return Subtask(id=str(sid), title=title, done=False)

    def update_subtask(self, task_id: str, subtask_title_or_id: str, done: bool) -> bool:
        with self._conn() as con:
            rows = con.execute(
                "SELECT id, title FROM chronos.subtasks WHERE card_id = %s", (_uuid(task_id),)
            ).fetchall()
            target = next(
                (r["id"] for r in rows if subtask_title_or_id in (str(r["id"]), str(r["title"]))),
                None,
            )
            if not target:
                return False
            con.execute("UPDATE chronos.subtasks SET done = %s WHERE id = %s", (done, target))
            return True

    def search_tasks(self, query: str, limit: int = 10) -> list[TaskCard]:
        with self._conn() as con:
            has_spec = self._has_spec_column(con)
            spec_col = ", t.spec" if has_spec else ""
            like = f"%{query}%"
            rows = con.execute(
                "SELECT t.id, t.title, t.description, t.priority, c.name AS status, b.name AS board"
                + spec_col
                + " FROM chronos.cards t JOIN chronos.columns c ON c.id = t.column_id JOIN chronos.boards b ON b.id = t.board_id WHERE (t.title ILIKE %s OR t.description ILIKE %s) AND t.deleted_at IS NULL LIMIT %s",
                (like, like, limit),
            ).fetchall()
            return [
                TaskCard(
                    id=str(r["id"]),
                    title=str(r["title"]),
                    status=str(r["status"]),
                    description=str(r["description"] or ""),
                    priority=str(r["priority"]),
                    board=str(r["board"]),
                    spec=dict(r["spec"]) if has_spec and r["spec"] else {},
                )
                for r in rows
            ]

    def get_ready_candidates(self, project: str | None = None) -> list[TaskCard]:
        return (
            self.list_tasks(status="Ready", project=project)
            + self.list_tasks(status="To Do", project=project)
            + self.list_tasks(status="In Progress", project=project)
        )

    def move_task_to_board(
        self, task_id: str, project: str, column: str | None = None
    ) -> dict[str, Any]:
        with self._conn() as con:
            row = con.execute(
                "SELECT t.id, t.board_id, c.kind FROM chronos.cards t JOIN chronos.columns c ON c.id = t.column_id WHERE t.id = %s AND t.deleted_at IS NULL",
                (_uuid(task_id),),
            ).fetchone()
            if not row:
                raise ValueError(f"Задача '{task_id}' не найдена")
            target_bid = self._resolve_board_id(con, project)
            target_col = column or str(row["kind"])
            cid = self._column_id(con, target_bid, target_col)
            con.execute(
                "UPDATE chronos.cards SET board_id = %s, column_id = %s, updated_at = NOW() WHERE id = %s",
                (target_bid, cid, _uuid(task_id)),
            )
            return {"id": task_id, "board": project, "column": target_col}

    # -- Delegated Lease & Lock Manager (PgLeaseManager) -------------------
    def acquire_lock(
        self,
        task_id: str,
        session_id: str,
        agent: str = "generic-agent",
        ttl_sec: int = 3600,
        task_meta: dict[str, object] | None = None,
        agent_name: str | None = None,
    ) -> tuple[bool, str | None]:
        with self._conn() as con:
            return PgLeaseManager.acquire_lock(
                con, task_id, session_id, agent, ttl_sec, task_meta, agent_name
            )

    def release_lock(self, task_id: str, session_id: str | None = None) -> bool:
        with self._conn() as con:
            return PgLeaseManager.release_lock(con, task_id, session_id)

    def get_lock(self, task_id: str) -> TaskLock | None:
        with self._conn() as con:
            return PgLeaseManager.get_lock(con, task_id)

    def is_locked(
        self,
        task_id: str,
        session_id: str | None = None,
        task_meta: dict[str, object] | None = None,
    ) -> bool:
        if task_meta and task_meta.get("mutation_lock"):
            return True
        lk = self.get_lock(task_id)
        return False if not lk or (session_id and lk.session_id == session_id) else True

    def get_session_task(self, session_id: str) -> TaskLock | None:
        with self._conn() as con:
            r = con.execute(
                "SELECT task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock FROM chronos.locks WHERE session_id = %s AND ttl_expires_at > %s ORDER BY acquired_at DESC LIMIT 1",
                (session_id, time.time()),
            ).fetchone()
            return (
                TaskLock(
                    task_id=str(r["task_id"]),
                    agent_name=str(r["agent"]),
                    session_id=str(r["session_id"]),
                    acquired_at=float(r["acquired_at"]),
                    expires_at=float(r["ttl_expires_at"]),
                    mutation_lock=bool(r["mutation_lock"]),
                )
                if r
                else None
            )

    def acquire_lease(
        self, task_id: str, holder: str, ttl_seconds: int = 300, force: bool = False
    ) -> TaskLease:
        with self._conn() as con:
            return PgLeaseManager.acquire_lease(con, task_id, holder, ttl_seconds, force)

    def renew_lease(
        self, task_id: str, holder: str, generation: int | None = None, ttl_seconds: int = 300
    ) -> TaskLease:
        with self._conn() as con:
            return PgLeaseManager.renew_lease(con, task_id, holder, generation, ttl_seconds)

    def release_lease(self, task_id: str, holder: str, generation: int | None = None) -> bool:
        with self._conn() as con:
            return PgLeaseManager.release_lease(con, task_id, holder, generation)

    def get_lease(self, task_id: str) -> TaskLease | None:
        with self._conn() as con:
            return PgLeaseManager.get_lease(con, task_id)

    def validate_lease_generation(self, task_id: str, generation: int | None) -> None:
        if generation is None:
            return
        lease = self.get_lease(task_id)
        if lease and lease.generation != generation:
            raise ValueError(
                f"STALE_LEASE_GENERATION: expected generation {lease.generation}, got {generation}"
            )

    def record_idempotency(self, key: str, operation: str, result_json: str) -> None:
        with self._conn() as con:
            PgLeaseManager.record_idempotency(con, key, operation, result_json)

    def get_idempotency(self, key: str) -> str | None:
        with self._conn() as con:
            return PgLeaseManager.get_idempotency(con, key)
