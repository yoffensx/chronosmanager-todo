"""Zero-Trust Task Leases, Fencing Tokens и Lock Manager для SQLite."""

from __future__ import annotations

import datetime
import logging
import sqlite3
import time

from chronos_store.entities import SubtaskLease, TaskLease, TaskLock
from chronos_store.event_bus import ChronosEventBus

logger = logging.getLogger("chronos.leases")


class SqliteLeaseManager:
    """Управление блокировками, арендами задач и идемпотентностью в SQLite SSOT."""

    @staticmethod
    def ensure_tables(con: sqlite3.Connection) -> None:
        ChronosEventBus.ensure_tables(con)
        con.execute(
            """
            CREATE TABLE IF NOT EXISTS locks (
                task_id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                agent TEXT NOT NULL,
                acquired_at REAL NOT NULL,
                ttl_expires_at REAL NOT NULL,
                mutation_lock INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        con.execute(
            """
            CREATE TABLE IF NOT EXISTS task_leases (
                task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
                holder TEXT NOT NULL,
                generation INTEGER NOT NULL DEFAULT 1,
                expires_at TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            )
            """
        )
        con.execute(
            "CREATE INDEX IF NOT EXISTS idx_task_leases_expires_at ON task_leases(expires_at)"
        )
        con.execute(
            """
            CREATE TABLE IF NOT EXISTS subtask_leases (
                task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
                subtask_id TEXT NOT NULL,
                holder TEXT NOT NULL,
                generation INTEGER NOT NULL DEFAULT 1,
                expires_at TEXT NOT NULL,
                branch TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                PRIMARY KEY (task_id, subtask_id)
            )
            """
        )
        con.execute(
            "CREATE INDEX IF NOT EXISTS idx_subtask_leases_expires_at ON subtask_leases(expires_at)"
        )
        con.execute(
            "CREATE INDEX IF NOT EXISTS idx_subtask_leases_holder ON subtask_leases(holder)"
        )
        # Ensure optional subtasks columns exist (non-destructive)
        has_subtasks = con.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='subtasks'"
        ).fetchone()
        if has_subtasks:
            sub_cols = {str(r[1]) for r in con.execute("PRAGMA table_info(subtasks)")}
            if "status" not in sub_cols:
                con.execute("ALTER TABLE subtasks ADD COLUMN status TEXT DEFAULT 'todo'")
            if "required_role" not in sub_cols:
                con.execute("ALTER TABLE subtasks ADD COLUMN required_role TEXT DEFAULT NULL")
            if "branch" not in sub_cols:
                con.execute("ALTER TABLE subtasks ADD COLUMN branch TEXT DEFAULT NULL")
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

    @classmethod
    def acquire_lock(
        cls,
        con: sqlite3.Connection,
        task_id: str,
        session_id: str,
        agent: str = "generic-agent",
        ttl_sec: int = 3600,
        task_meta: dict[str, object] | None = None,
        agent_name: str | None = None,
    ) -> tuple[bool, str | None]:
        cls.ensure_tables(con)
        now = time.time()
        agent = agent_name or agent
        meta_mutation_lock = bool(task_meta and task_meta.get("mutation_lock"))
        cur = con.execute(
            "SELECT session_id, agent, acquired_at, ttl_expires_at, mutation_lock FROM locks WHERE task_id = ?",
            (task_id,),
        )
        row = cur.fetchone()
        if row is not None:
            expires_at = float(row["ttl_expires_at"])
            current_session = str(row["session_id"])
            current_agent = str(row["agent"])
            is_mutation = bool(row["mutation_lock"])
            if expires_at > now:
                if current_session != session_id:
                    mins_left = max(0, int((expires_at - now) / 60))
                    if is_mutation:
                        return (
                            False,
                            f"Задача '{task_id}' под мьютацией — изменения запрещены. Аренда у '{current_agent}' ({mins_left} мин).",
                        )
                    return (
                        False,
                        f"Задача '{task_id}' уже залочена агентом '{current_agent}' (сессия '{current_session}', {mins_left} мин).",
                    )
                final_mutation = is_mutation
            else:
                final_mutation = meta_mutation_lock
        else:
            if meta_mutation_lock:
                return False, f"Задача '{task_id}' помечена mutation_lock в meta."
            final_mutation = False

        expires_at = now + ttl_sec
        con.execute(
            "INSERT OR REPLACE INTO locks (task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock) VALUES (?, ?, ?, ?, ?, ?)",
            (task_id, session_id, agent, now, expires_at, int(final_mutation)),
        )
        con.commit()
        return True, None

    @classmethod
    def release_lock(
        cls, con: sqlite3.Connection, task_id: str, session_id: str | None = None
    ) -> bool:
        """Снимает сессионный лок и связанный task-лиз (обе системы блокировки).

        Инвариант reclaim-флоу: release_lock завершает locks И task_leases.
        Связка load-bearing: после release_lock get_context auto-claim обязан
        уметь пере-захватить задачу другим holder'ом через acquire_lease —
        если бы лиз прежнего holder'а дожил по TTL (30 мин), reclaim был бы
        заблокирован без фактической работы над задачей.
        """
        cls.ensure_tables(con)
        now = time.time()
        cur = con.execute(
            "SELECT session_id, ttl_expires_at FROM locks WHERE task_id = ?", (task_id,)
        )
        row = cur.fetchone()
        if row is not None and session_id and str(row["session_id"]) != session_id:
            if float(row["ttl_expires_at"]) > now:
                return False
        con.execute("DELETE FROM locks WHERE task_id = ?", (task_id,))
        con.execute("DELETE FROM task_leases WHERE task_id = ?", (task_id,))
        con.commit()
        return True

    @classmethod
    def get_lock(cls, con: sqlite3.Connection, task_id: str) -> TaskLock | None:
        cls.ensure_tables(con)
        now = time.time()
        cur = con.execute(
            "SELECT task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock FROM locks WHERE task_id = ?",
            (task_id,),
        )
        row = cur.fetchone()
        if row is None or float(row["ttl_expires_at"]) <= now:
            return None
        return TaskLock(
            task_id=str(row["task_id"]),
            agent_name=str(row["agent"]),
            session_id=str(row["session_id"]),
            acquired_at=float(row["acquired_at"]),
            expires_at=float(row["ttl_expires_at"]),
            mutation_lock=bool(row["mutation_lock"]),
        )

    @classmethod
    def acquire_lease(
        cls,
        con: sqlite3.Connection,
        task_id: str,
        holder: str,
        ttl_seconds: int = 300,
        force: bool = False,
    ) -> TaskLease:
        cls.ensure_tables(con)
        try:
            con.execute("BEGIN IMMEDIATE")
        except sqlite3.OperationalError:
            pass
        now_dt = datetime.datetime.now(datetime.timezone.utc)
        now_iso = now_dt.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
        exp_iso = (now_dt + datetime.timedelta(seconds=ttl_seconds)).strftime(
            "%Y-%m-%dT%H:%M:%S.%f"
        )[:-3] + "Z"

        # ADR-0007: механический отказ для карточки без подзадач при взятии в In Progress
        try:
            task_row = con.execute("SELECT subtasks FROM tasks WHERE id = ?", (task_id,)).fetchone()
            if task_row:
                raw_subtasks = task_row[0]
                subtasks = []
                if raw_subtasks:
                    try:
                        import json

                        subtasks = json.loads(raw_subtasks)
                    except Exception as exc:
                        logger.warning(
                            "tasks.subtasks JSON parse failed for %s — ADR-0007 посчитает подзадачи пустыми: %s",
                            task_id,
                            exc,
                        )
                if not subtasks:
                    raise ValueError(
                        f"ADR-0007 violation: задача '{task_id}' не может быть взята в работу (acquire) без подзадач. "
                        "Сначала выполните декомпозицию (create_subtask / decompose_task)."
                    )
        except sqlite3.OperationalError:
            pass

        row = con.execute(
            "SELECT holder, generation, expires_at, created_at FROM task_leases WHERE task_id = ?",
            (task_id,),
        ).fetchone()
        if row is None:
            con.execute(
                "INSERT INTO task_leases (task_id, holder, generation, expires_at, created_at) VALUES (?, ?, 1, ?, ?)",
                (task_id, holder, exp_iso, now_iso),
            )
            con.commit()
            return TaskLease(
                task_id=task_id, holder=holder, generation=1, expires_at=exp_iso, created_at=now_iso
            )

        current_holder = str(row["holder"])
        current_gen = int(row["generation"])
        current_exp = str(row["expires_at"])
        created_at = str(row["created_at"])

        if current_exp >= now_iso and current_holder != holder and not force:
            raise ValueError(
                f"Task '{task_id}' is already leased by '{current_holder}' until {current_exp}"
            )

        new_gen = current_gen + 1
        con.execute(
            "UPDATE task_leases SET holder = ?, generation = ?, expires_at = ? WHERE task_id = ?",
            (holder, new_gen, exp_iso, task_id),
        )
        con.commit()
        return TaskLease(
            task_id=task_id,
            holder=holder,
            generation=new_gen,
            expires_at=exp_iso,
            created_at=created_at,
        )

    @classmethod
    def renew_lease(
        cls,
        con: sqlite3.Connection,
        task_id: str,
        holder: str,
        generation: int | None = None,
        ttl_seconds: int = 300,
    ) -> TaskLease:
        cls.ensure_tables(con)
        now_dt = datetime.datetime.now(datetime.timezone.utc)
        exp_iso = (now_dt + datetime.timedelta(seconds=ttl_seconds)).strftime(
            "%Y-%m-%dT%H:%M:%S.%f"
        )[:-3] + "Z"
        row = con.execute(
            "SELECT holder, generation, expires_at, created_at FROM task_leases WHERE task_id = ?",
            (task_id,),
        ).fetchone()
        if row is None:
            raise ValueError(f"No active lease found for task '{task_id}'")
        current_holder, current_gen, created_at = (
            str(row["holder"]),
            int(row["generation"]),
            str(row["created_at"]),
        )
        if current_holder != holder:
            raise ValueError(f"Cannot renew lease for task '{task_id}': held by '{current_holder}'")
        if generation is not None and generation != current_gen:
            raise ValueError(
                f"STALE_LEASE_GENERATION: expected generation {current_gen}, got {generation}"
            )
        con.execute("UPDATE task_leases SET expires_at = ? WHERE task_id = ?", (exp_iso, task_id))
        con.commit()
        return TaskLease(
            task_id=task_id,
            holder=holder,
            generation=current_gen,
            expires_at=exp_iso,
            created_at=created_at,
        )

    @classmethod
    def release_lease(
        cls, con: sqlite3.Connection, task_id: str, holder: str, generation: int | None = None
    ) -> bool:
        cls.ensure_tables(con)
        row = con.execute(
            "SELECT holder, generation FROM task_leases WHERE task_id = ?", (task_id,)
        ).fetchone()
        if row is None:
            return True
        if str(row["holder"]) != holder:
            return False
        if generation is not None and generation != int(row["generation"]):
            raise ValueError(
                f"STALE_LEASE_GENERATION: expected generation {row['generation']}, got {generation}"
            )
        con.execute("DELETE FROM task_leases WHERE task_id = ?", (task_id,))
        con.commit()
        return True

    @classmethod
    def get_lease(cls, con: sqlite3.Connection, task_id: str) -> TaskLease | None:
        cls.ensure_tables(con)
        row = con.execute(
            "SELECT holder, generation, expires_at, created_at FROM task_leases WHERE task_id = ?",
            (task_id,),
        ).fetchone()
        return (
            TaskLease(
                task_id=task_id,
                holder=str(row["holder"]),
                generation=int(row["generation"]),
                expires_at=str(row["expires_at"]),
                created_at=str(row["created_at"]),
            )
            if row
            else None
        )

    @classmethod
    def record_idempotency(
        cls, con: sqlite3.Connection, key: str, operation: str, result_json: str
    ) -> None:
        cls.ensure_tables(con)
        now_iso = (
            datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
        )
        con.execute(
            "INSERT OR REPLACE INTO idempotency_keys (key, operation, result_json, created_at) VALUES (?, ?, ?, ?)",
            (key, operation, result_json, now_iso),
        )
        con.commit()

    @classmethod
    def get_idempotency(cls, con: sqlite3.Connection, key: str) -> str | None:
        cls.ensure_tables(con)
        row = con.execute(
            "SELECT result_json FROM idempotency_keys WHERE key = ?", (key,)
        ).fetchone()
        return str(row["result_json"]) if row else None

    @classmethod
    def get_idempotency_con(cls, con: sqlite3.Connection, key: str) -> str | None:
        """Чтение квитанции в чужой транзакции без промежуточного commit."""
        row = con.execute(
            "SELECT result_json FROM idempotency_keys WHERE key = ?", (key,)
        ).fetchone()
        return str(row["result_json"]) if row else None

    @classmethod
    def record_idempotency_con(
        cls, con: sqlite3.Connection, key: str, operation: str, result_json: str
    ) -> None:
        """Атомарная запись квитанции в чужой транзакции (INSERT OR IGNORE).

        OR IGNORE (а не REPLACE) сохраняет квитанцию первого победителя:
        повторный конкурентный вызов с тем же ключом не перезатирает результат.
        """
        now_iso = (
            datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
        )
        con.execute(
            "INSERT OR IGNORE INTO idempotency_keys (key, operation, result_json, created_at) "
            "VALUES (?, ?, ?, ?)",
            (key, operation, result_json, now_iso),
        )

    # -- Subtask-Level Leases (Non-blocking parallel worker leases) -----------

    @classmethod
    def acquire_subtask_lease(
        cls,
        con: sqlite3.Connection,
        task_id: str,
        subtask_id: str,
        holder: str,
        ttl_seconds: int = 300,
        branch: str | None = None,
        force: bool = False,
    ) -> SubtaskLease:
        cls.ensure_tables(con)
        try:
            con.execute("BEGIN IMMEDIATE")
        except sqlite3.OperationalError:
            pass
        now_dt = datetime.datetime.now(datetime.timezone.utc)
        now_iso = now_dt.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
        exp_iso = (now_dt + datetime.timedelta(seconds=ttl_seconds)).strftime(
            "%Y-%m-%dT%H:%M:%S.%f"
        )[:-3] + "Z"

        branch_val = branch or f"feat/{task_id[:8]}-sub-{subtask_id[:8]}"

        row = con.execute(
            "SELECT holder, generation, expires_at, branch, created_at FROM subtask_leases WHERE task_id = ? AND subtask_id = ?",
            (task_id, subtask_id),
        ).fetchone()

        if row is None:
            con.execute(
                "INSERT INTO subtask_leases (task_id, subtask_id, holder, generation, expires_at, branch, created_at) "
                "VALUES (?, ?, ?, 1, ?, ?, ?)",
                (task_id, subtask_id, holder, exp_iso, branch_val, now_iso),
            )
            # Update subtask status & branch
            con.execute(
                "UPDATE subtasks SET status = 'in_progress', branch = ? WHERE id = ? AND task_id = ?",
                (branch_val, subtask_id, task_id),
            )
            con.commit()
            return SubtaskLease(
                task_id=task_id,
                subtask_id=subtask_id,
                holder=holder,
                generation=1,
                expires_at=exp_iso,
                branch=branch_val,
                created_at=now_iso,
            )

        current_holder = str(row["holder"])
        current_gen = int(row["generation"])
        current_exp = str(row["expires_at"])
        created_at = str(row["created_at"])
        curr_branch = str(row["branch"] or branch_val)

        if current_exp >= now_iso and current_holder != holder and not force:
            raise ValueError(
                f"Subtask '{subtask_id}' of task '{task_id}' is already leased by '{current_holder}' until {current_exp}"
            )

        new_gen = current_gen + 1
        con.execute(
            "UPDATE subtask_leases SET holder = ?, generation = ?, expires_at = ?, branch = ? WHERE task_id = ? AND subtask_id = ?",
            (holder, new_gen, exp_iso, curr_branch, task_id, subtask_id),
        )
        con.execute(
            "UPDATE subtasks SET status = 'in_progress', branch = ? WHERE id = ? AND task_id = ?",
            (curr_branch, subtask_id, task_id),
        )
        con.commit()
        return SubtaskLease(
            task_id=task_id,
            subtask_id=subtask_id,
            holder=holder,
            generation=new_gen,
            expires_at=exp_iso,
            branch=curr_branch,
            created_at=created_at,
        )

    @classmethod
    def renew_subtask_lease(
        cls,
        con: sqlite3.Connection,
        task_id: str,
        subtask_id: str,
        holder: str,
        generation: int | None = None,
        ttl_seconds: int = 300,
    ) -> SubtaskLease:
        cls.ensure_tables(con)
        now_dt = datetime.datetime.now(datetime.timezone.utc)
        exp_iso = (now_dt + datetime.timedelta(seconds=ttl_seconds)).strftime(
            "%Y-%m-%dT%H:%M:%S.%f"
        )[:-3] + "Z"
        row = con.execute(
            "SELECT holder, generation, expires_at, branch, created_at FROM subtask_leases WHERE task_id = ? AND subtask_id = ?",
            (task_id, subtask_id),
        ).fetchone()
        if row is None:
            raise ValueError(
                f"No active lease found for subtask '{subtask_id}' of task '{task_id}'"
            )
        current_holder, current_gen, branch, created_at = (
            str(row["holder"]),
            int(row["generation"]),
            str(row["branch"]),
            str(row["created_at"]),
        )
        if current_holder != holder:
            raise ValueError(
                f"Cannot renew lease for subtask '{subtask_id}': held by '{current_holder}'"
            )
        if generation is not None and generation != current_gen:
            raise ValueError(
                f"STALE_LEASE_GENERATION: expected generation {current_gen}, got {generation}"
            )
        con.execute(
            "UPDATE subtask_leases SET expires_at = ? WHERE task_id = ? AND subtask_id = ?",
            (exp_iso, task_id, subtask_id),
        )
        con.commit()
        return SubtaskLease(
            task_id=task_id,
            subtask_id=subtask_id,
            holder=holder,
            generation=current_gen,
            expires_at=exp_iso,
            branch=branch,
            created_at=created_at,
        )

    @classmethod
    def release_subtask_lease(
        cls,
        con: sqlite3.Connection,
        task_id: str,
        subtask_id: str,
        holder: str,
        generation: int | None = None,
    ) -> bool:
        cls.ensure_tables(con)
        row = con.execute(
            "SELECT holder, generation FROM subtask_leases WHERE task_id = ? AND subtask_id = ?",
            (task_id, subtask_id),
        ).fetchone()
        if row is None:
            return True
        if str(row["holder"]) != holder:
            return False
        if generation is not None and generation != int(row["generation"]):
            raise ValueError(
                f"STALE_LEASE_GENERATION: expected generation {row['generation']}, got {generation}"
            )
        con.execute(
            "DELETE FROM subtask_leases WHERE task_id = ? AND subtask_id = ?",
            (task_id, subtask_id),
        )
        con.commit()
        return True

    @classmethod
    def get_subtask_lease(
        cls, con: sqlite3.Connection, task_id: str, subtask_id: str
    ) -> SubtaskLease | None:
        cls.ensure_tables(con)
        row = con.execute(
            "SELECT holder, generation, expires_at, branch, created_at FROM subtask_leases WHERE task_id = ? AND subtask_id = ?",
            (task_id, subtask_id),
        ).fetchone()
        return (
            SubtaskLease(
                task_id=task_id,
                subtask_id=subtask_id,
                holder=str(row["holder"]),
                generation=int(row["generation"]),
                expires_at=str(row["expires_at"]),
                branch=str(row["branch"]),
                created_at=str(row["created_at"]),
            )
            if row
            else None
        )

    @classmethod
    def reap_stale_leases(cls, con: sqlite3.Connection) -> list[str]:
        """Удаляет просроченные блокировки и аренды задач/подзадач."""
        cls.ensure_tables(con)
        now_iso = (
            datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
        )
        now_epoch = time.time()
        con.execute("DELETE FROM locks WHERE ttl_expires_at <= ?", (now_epoch,))
        con.execute("DELETE FROM subtask_leases WHERE expires_at <= ?", (now_iso,))
        expired_rows = con.execute(
            "SELECT task_id FROM task_leases WHERE expires_at <= ?", (now_iso,)
        ).fetchall()
        expired_ids = [str(r["task_id"]) for r in expired_rows]
        if expired_ids:
            con.execute("DELETE FROM task_leases WHERE expires_at <= ?", (now_iso,))
        return expired_ids
