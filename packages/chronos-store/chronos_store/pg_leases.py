"""Zero-Trust Task Leases, Fencing Tokens и Lock Manager для PostgreSQL."""

from __future__ import annotations

import json
import time
import uuid
from typing import Any

from chronos_store.entities import TaskLease, TaskLock


def _uuid(val: Any) -> uuid.UUID:
    return val if isinstance(val, uuid.UUID) else uuid.UUID(str(val))


class PgLeaseManager:
    @staticmethod
    def ensure_tables(con: Any) -> None:
        con.execute(
            """
            CREATE TABLE IF NOT EXISTS chronos.locks (
                task_id UUID PRIMARY KEY,
                session_id TEXT NOT NULL,
                agent TEXT NOT NULL,
                acquired_at REAL NOT NULL,
                ttl_expires_at REAL NOT NULL,
                mutation_lock INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS chronos.task_leases (
                task_id UUID PRIMARY KEY REFERENCES chronos.cards(id) ON DELETE CASCADE,
                holder TEXT NOT NULL,
                generation INTEGER NOT NULL DEFAULT 1,
                expires_at TIMESTAMPTZ NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE INDEX IF NOT EXISTS idx_task_leases_expires_at ON chronos.task_leases(expires_at);
            CREATE TABLE IF NOT EXISTS chronos.idempotency_keys (
                key TEXT PRIMARY KEY,
                operation TEXT NOT NULL,
                result_json JSONB NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE INDEX IF NOT EXISTS idx_idempotency_keys_created_at ON chronos.idempotency_keys(created_at);
            """
        )

    @classmethod
    def acquire_lock(
        cls,
        con: Any,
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
        row = con.execute(
            "SELECT session_id, agent, acquired_at, ttl_expires_at, mutation_lock FROM chronos.locks WHERE task_id = %s",
            (_uuid(task_id),),
        ).fetchone()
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
                            f"Задача '{task_id}' под мьютацией. Аренда у '{current_agent}' ({mins_left} мин).",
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
            """
            INSERT INTO chronos.locks (task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock)
            VALUES (%s, %s, %s, %s, %s, %s)
            ON CONFLICT (task_id) DO UPDATE SET session_id = EXCLUDED.session_id, agent = EXCLUDED.agent, acquired_at = EXCLUDED.acquired_at, ttl_expires_at = EXCLUDED.ttl_expires_at, mutation_lock = EXCLUDED.mutation_lock
            """,
            (_uuid(task_id), session_id, agent, now, expires_at, int(final_mutation)),
        )
        return True, None

    @classmethod
    def release_lock(cls, con: Any, task_id: str, session_id: str | None = None) -> bool:
        cls.ensure_tables(con)
        now = time.time()
        row = con.execute(
            "SELECT session_id, ttl_expires_at FROM chronos.locks WHERE task_id = %s",
            (_uuid(task_id),),
        ).fetchone()
        if row is not None and session_id and str(row["session_id"]) != session_id:
            if float(row["ttl_expires_at"]) > now:
                return False
        con.execute("DELETE FROM chronos.locks WHERE task_id = %s", (_uuid(task_id),))
        con.execute("DELETE FROM chronos.task_leases WHERE task_id = %s", (_uuid(task_id),))
        return True

    @classmethod
    def get_lock(cls, con: Any, task_id: str) -> TaskLock | None:
        cls.ensure_tables(con)
        now = time.time()
        row = con.execute(
            "SELECT task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock FROM chronos.locks WHERE task_id = %s",
            (_uuid(task_id),),
        ).fetchone()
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
        cls, con: Any, task_id: str, holder: str, ttl_seconds: int = 300, force: bool = False
    ) -> TaskLease:
        from datetime import datetime, timedelta, timezone

        cls.ensure_tables(con)
        now_dt = datetime.now(timezone.utc)
        exp_dt = now_dt + timedelta(seconds=ttl_seconds)
        row = con.execute(
            "SELECT holder, generation, expires_at, created_at FROM chronos.task_leases WHERE task_id = %s",
            (_uuid(task_id),),
        ).fetchone()
        if row is None:
            con.execute(
                "INSERT INTO chronos.task_leases (task_id, holder, generation, expires_at, created_at) VALUES (%s, %s, 1, %s, %s)",
                (_uuid(task_id), holder, exp_dt, now_dt),
            )
            return TaskLease(
                task_id=task_id,
                holder=holder,
                generation=1,
                expires_at=exp_dt.isoformat(),
                created_at=now_dt.isoformat(),
            )

        current_holder, current_gen, current_exp = (
            str(row["holder"]),
            int(row["generation"]),
            row["expires_at"],
        )
        created_at = (
            row["created_at"].isoformat()
            if hasattr(row["created_at"], "isoformat")
            else str(row["created_at"])
        )
        if current_exp >= now_dt and current_holder != holder and not force:
            raise ValueError(
                f"Task '{task_id}' is already leased by '{current_holder}' until {current_exp}"
            )

        new_gen = current_gen + 1
        con.execute(
            "UPDATE chronos.task_leases SET holder = %s, generation = %s, expires_at = %s WHERE task_id = %s",
            (holder, new_gen, exp_dt, _uuid(task_id)),
        )
        return TaskLease(
            task_id=task_id,
            holder=holder,
            generation=new_gen,
            expires_at=exp_dt.isoformat(),
            created_at=created_at,
        )

    @classmethod
    def renew_lease(
        cls,
        con: Any,
        task_id: str,
        holder: str,
        generation: int | None = None,
        ttl_seconds: int = 300,
    ) -> TaskLease:
        from datetime import datetime, timedelta, timezone

        cls.ensure_tables(con)
        now_dt = datetime.now(timezone.utc)
        exp_dt = now_dt + timedelta(seconds=ttl_seconds)
        row = con.execute(
            "SELECT holder, generation, expires_at, created_at FROM chronos.task_leases WHERE task_id = %s",
            (_uuid(task_id),),
        ).fetchone()
        if row is None:
            raise ValueError(f"No active lease found for task '{task_id}'")
        current_holder, current_gen = str(row["holder"]), int(row["generation"])
        created_at = (
            row["created_at"].isoformat()
            if hasattr(row["created_at"], "isoformat")
            else str(row["created_at"])
        )
        if current_holder != holder:
            raise ValueError(f"Cannot renew lease for task '{task_id}': held by '{current_holder}'")
        if generation is not None and generation != current_gen:
            raise ValueError(
                f"STALE_LEASE_GENERATION: expected generation {current_gen}, got {generation}"
            )
        con.execute(
            "UPDATE chronos.task_leases SET expires_at = %s WHERE task_id = %s",
            (exp_dt, _uuid(task_id)),
        )
        return TaskLease(
            task_id=task_id,
            holder=holder,
            generation=current_gen,
            expires_at=exp_dt.isoformat(),
            created_at=created_at,
        )

    @classmethod
    def release_lease(
        cls, con: Any, task_id: str, holder: str, generation: int | None = None
    ) -> bool:
        cls.ensure_tables(con)
        row = con.execute(
            "SELECT holder, generation FROM chronos.task_leases WHERE task_id = %s",
            (_uuid(task_id),),
        ).fetchone()
        if row is None:
            return True
        if str(row["holder"]) != holder:
            return False
        if generation is not None and generation != int(row["generation"]):
            raise ValueError(
                f"STALE_LEASE_GENERATION: expected generation {row['generation']}, got {generation}"
            )
        con.execute("DELETE FROM chronos.task_leases WHERE task_id = %s", (_uuid(task_id),))
        return True

    @classmethod
    def get_lease(cls, con: Any, task_id: str) -> TaskLease | None:
        cls.ensure_tables(con)
        row = con.execute(
            "SELECT holder, generation, expires_at, created_at FROM chronos.task_leases WHERE task_id = %s",
            (_uuid(task_id),),
        ).fetchone()
        if row is None:
            return None
        return TaskLease(
            task_id=task_id,
            holder=str(row["holder"]),
            generation=int(row["generation"]),
            expires_at=row["expires_at"].isoformat()
            if hasattr(row["expires_at"], "isoformat")
            else str(row["expires_at"]),
            created_at=row["created_at"].isoformat()
            if hasattr(row["created_at"], "isoformat")
            else str(row["created_at"]),
        )

    @classmethod
    def record_idempotency(cls, con: Any, key: str, operation: str, result_json: str) -> None:
        from psycopg.types.json import Jsonb

        cls.ensure_tables(con)
        con.execute(
            "INSERT INTO chronos.idempotency_keys (key, operation, result_json, created_at) VALUES (%s, %s, %s, NOW()) ON CONFLICT (key) DO UPDATE SET result_json = EXCLUDED.result_json",
            (key, operation, Jsonb(json.loads(result_json))),
        )

    @classmethod
    def get_idempotency(cls, con: Any, key: str) -> str | None:
        cls.ensure_tables(con)
        row = con.execute(
            "SELECT result_json FROM chronos.idempotency_keys WHERE key = %s", (key,)
        ).fetchone()
        if row is None:
            return None
        val = row["result_json"]
        return json.dumps(val) if isinstance(val, (dict, list)) else str(val)
