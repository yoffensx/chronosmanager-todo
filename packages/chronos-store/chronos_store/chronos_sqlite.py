"""Chronos SQLite Task Store — компактный фасад хранилища задач (SLOC <= 350)."""

from __future__ import annotations

import datetime
import json
import logging
import sqlite3
import threading
import time
import uuid
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from chronos_store.entities import (
    BaseTaskStore,
    Subtask,
    SubtaskLease,
    TaskCard,
    TaskLease,
    TaskLock,
)
from chronos_store.sqlite_boards import SqliteBoardOperations
from chronos_store.sqlite_leases import SqliteLeaseManager
from chronos_store.sqlite_lifecycle import SqliteLifecycle
from chronos_store.sqlite_schema import (
    BOARD_ALIASES,
    KIND_TO_NAME,
    MIGRATIONS,
    NAME_TO_KIND,
    SCHEMA_MIGRATIONS_DDL,
    TALOS_TO_KIND,
    _canonical_migrations_dir,
    _migration_sql,
    default_chronos_db_path,
    normalize_board_name,
)
from chronos_store.sqlite_schema import (
    CANONICAL_BOARDS as CANONICAL_BOARDS,  # re-export для потребителей фасада
)
from chronos_store.sqlite_schema import (
    DISSOLVED_BOARDS as DISSOLVED_BOARDS,  # re-export для потребителей фасада
)
from chronos_store.sqlite_schema import (
    DOMAIN_BOARDS_HINT as DOMAIN_BOARDS_HINT,  # re-export для потребителей фасада
)
from chronos_store.sqlite_schema import (
    DONE_KEEP_VISIBLE as DONE_KEEP_VISIBLE,  # re-export для потребителей фасада
)
from chronos_store.sqlite_tasks import SqliteTaskQueries
from chronos_store.writer_queue import SqliteWriteQueue

logger = logging.getLogger("chronos.store")


class ChronosTaskStore(BaseTaskStore):
    """SQLite-хранилище задач приложения Chronosmanager (SSOT)."""

    def __init__(self, db_path: Path | str | None = None) -> None:
        self._local: threading.local = threading.local()
        if db_path is None:
            resolved = default_chronos_db_path()
            if resolved is None:
                raise RuntimeError("todo.db не найден ни в %APPDATA%, ни в ~/.config")
            self.path = resolved
        else:
            self.path = Path(db_path)
        self._init_db()

    # -- Подключения -------------------------------------------------------
    # Постоянный коннект на поток (connection churn устранён): PRAGMA
    # выставляются один раз за жизнь коннекта, WAL-журнал держится открытым.
    def _thread_conn(self) -> sqlite3.Connection:
        con = getattr(self._local, "con", None)
        if con is None:
            con = sqlite3.connect(str(self.path), timeout=30.0, check_same_thread=False)
            con.row_factory = sqlite3.Row
            con.execute("PRAGMA foreign_keys = ON")
            con.execute("PRAGMA journal_mode = WAL")
            con.execute("PRAGMA busy_timeout = 15000")
            con.execute("PRAGMA synchronous = NORMAL")
            self._local.con = con
            self._local.depth = 0
        return con

    def close(self) -> None:
        """Закрыть поток-локальный коннект (для короткоживущих тест-сторов)."""
        con = getattr(self._local, "con", None)
        if con is not None:
            try:
                con.close()
            finally:
                self._local.con = None
                self._local.depth = 0

    def _init_db(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self._thread_conn() as con:
            if not self._schema_is_current(con):
                self._reject_legacy_v1(con)
                self._ensure_legacy_columns(con)
                self._apply_migrations(con)
                self._ensure_dependency_ids_column(con)
                self._ensure_spec_json_column(con)
                SqliteLeaseManager.ensure_tables(con)
            self._normalize_legacy_lifecycle(con)
            self._sweep_all_done_windows(con)
            con.commit()
        self.reap_stale_tasks()

    _CORE_TABLES = frozenset(
        {"tasks", "boards", "columns", "subtasks", "task_leases", "idempotency_keys"}
    )

    def _schema_is_current(self, con: sqlite3.Connection) -> bool:
        """Fast-path: все ключевые таблицы есть и ход миграций полный."""
        try:
            tables = {
                str(r[0]) for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")
            }
            if not self._CORE_TABLES <= tables:
                return False
            row = con.execute("SELECT MAX(version) FROM schema_migrations").fetchone()
            return row is not None and int(row[0]) >= len(MIGRATIONS)
        except sqlite3.Error:
            return False

    def _normalize_legacy_lifecycle(self, con: sqlite3.Connection) -> None:
        SqliteLifecycle.normalize_legacy_lifecycle(con, self._column_id)

    def _sweep_done_window(self, con: sqlite3.Connection, board_id: str) -> None:
        SqliteLifecycle.sweep_done_window(con, board_id, self._column_id)

    def _sweep_all_done_windows(self, con: sqlite3.Connection) -> None:
        SqliteLifecycle.sweep_all_done_windows(con, self._column_id)

    def reap_stale_tasks(self, max_stale_seconds: int = 3600) -> list[dict[str, Any]]:
        """Автоматический сброс просроченных In Progress задач обратно в Ready."""
        with self._write_conn() as con:
            return SqliteLifecycle.reap_stale_tasks(con, self._column_id, max_stale_seconds)

    def _ensure_dependency_ids_column(self, con: sqlite3.Connection) -> None:
        cols = {str(r[1]) for r in con.execute("PRAGMA table_info(tasks)")}
        if "dependency_ids" not in cols:
            con.execute("ALTER TABLE tasks ADD COLUMN dependency_ids TEXT")

    def _ensure_spec_json_column(self, con: sqlite3.Connection) -> None:
        has_tasks = con.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='tasks'"
        ).fetchone()
        if not has_tasks:
            return
        cols = {str(r[1]) for r in con.execute("PRAGMA table_info(tasks)")}
        if "spec_json" not in cols:
            con.execute("ALTER TABLE tasks ADD COLUMN spec_json TEXT")
        # Backfill spec_json for any existing rows that lack it
        null_rows = con.execute(
            "SELECT id, title, description FROM tasks WHERE spec_json IS NULL AND deleted_at IS NULL"
        ).fetchall()
        for r in null_rows:
            desc = str(r["description"] or "")
            spec = {
                "goal": desc.splitlines()[0] if desc else str(r["title"]),
                "scope": [],
                "dod": [],
                "invariants": [],
            }
            con.execute(
                "UPDATE tasks SET spec_json = ? WHERE id = ?",
                (json.dumps(spec, ensure_ascii=False), str(r["id"])),
            )

    @contextmanager
    def _conn(self) -> Iterator[sqlite3.Connection]:
        """Поток-локальный коннект с семантикой `with con`:
        успешный выход — COMMIT, исключение — ROLLBACK, на выходе из внешнего контекста — закрытие.
        """
        con = self._thread_conn()
        self._local.depth += 1
        try:
            yield con
            if self._local.depth == 1:
                con.commit()
        except BaseException:
            if self._local.depth == 1:
                con.rollback()
            raise
        finally:
            self._local.depth -= 1
            if self._local.depth == 0:
                try:
                    con.close()
                finally:
                    self._local.con = None

    @contextmanager
    def _write_conn(self) -> Iterator[sqlite3.Connection]:
        with SqliteWriteQueue.serialized_write():
            with self._conn() as con:
                yield con

    def _reject_legacy_v1(self, con: sqlite3.Connection) -> None:
        has_tasks = con.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='tasks'"
        ).fetchone()
        has_projects = con.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='projects'"
        ).fetchone()
        if has_tasks and has_projects:
            cols = {str(r[1]) for r in con.execute("PRAGMA table_info(tasks)")}
            if "position" not in cols:
                raise SystemExit("CHRONOS — legacy schema-v1. Мигрируйте БД.")

    @staticmethod
    def _ensure_legacy_columns(con: sqlite3.Connection) -> None:
        """Legacy-shim (перенос из удалённого Electron-раннера): БД, созданные
        до введения миграций, не имеют updated_at, на который ссылаются
        триггеры из 0001/0004/0005. SQL-миграцией это не выразить (ALTER TABLE
        ADD COLUMN без IF NOT EXISTS), поэтому колонку добавляет раннер по
        факту наличия; fresh-БД получают её из CREATE TABLE миграций."""
        legacy = (
            ("boards", "created_at"),
            ("tasks", "created_at"),
            ("calendars", None),
            ("templates", "created_at"),
        )
        for table, backfill in legacy:
            exists = con.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)
            ).fetchone()
            if not exists:
                continue
            cols = {str(r[1]) for r in con.execute(f"PRAGMA table_info({table})")}
            if "updated_at" not in cols:
                con.execute(f"ALTER TABLE {table} ADD COLUMN updated_at TEXT")
                if backfill:
                    con.execute(
                        f"UPDATE {table} SET updated_at = {backfill} WHERE updated_at IS NULL"
                    )

    def _apply_migrations(self, con: sqlite3.Connection) -> None:
        con.execute(SCHEMA_MIGRATIONS_DDL)
        applied = {
            int(r[0]) for r in con.execute("SELECT version FROM schema_migrations").fetchall()
        }
        has_sqlx = con.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='_sqlx_migrations'"
        ).fetchone()
        if has_sqlx:
            for r in con.execute("SELECT version FROM _sqlx_migrations").fetchall():
                v = int(r[0])
                if v not in applied:
                    con.execute(
                        "INSERT OR IGNORE INTO schema_migrations (version, description) VALUES (?, ?)",
                        (v, f"adopted from sqlx v{v}"),
                    )
                    applied.add(v)
        mig_dir = _canonical_migrations_dir()
        for version, fname, desc in MIGRATIONS:
            if version in applied:
                continue
            if mig_dir:
                sql = _migration_sql(version, fname)
                try:
                    con.executescript(sql)
                except sqlite3.OperationalError as err:
                    raise RuntimeError(
                        f"Failed to apply migration {version} ({fname}): {err}"
                    ) from err
            con.execute(
                "INSERT INTO schema_migrations (version, description) VALUES (?, ?)",
                (version, desc),
            )

    # -- Board Operations ---------------------------------------------------
    def list_projects(self) -> list[dict[str, Any]]:
        with self._conn() as con:
            cols = {str(r[1]) for r in con.execute("PRAGMA table_info(boards)")}
            q = "SELECT id, name FROM boards"
            if "deleted_at" in cols:
                q += " WHERE deleted_at IS NULL"
            rows = con.execute(q).fetchall()
            return [{"id": str(r["id"]), "name": str(r["name"])} for r in rows]

    def update_task_fields(self, task_id: str, fields: dict[str, Any]) -> dict[str, Any]:
        allowed = {"title", "description", "priority"}
        clean = {k: v for k, v in fields.items() if k in allowed}
        if not clean:
            raise ValueError(f"Недопустимые поля: {set(fields.keys()) - allowed}")
        title = clean.get("title")
        desc = clean.get("description")
        prio = clean.get("priority")
        self.update_task(task_id, title=title, description=desc, priority=prio)
        card = self.get_task(task_id)
        if not card:
            raise ValueError(f"Задача '{task_id}' не найдена")
        return {
            "id": card.id,
            "title": card.title,
            "description": card.description,
            "priority": card.priority,
        }

    def list_boards(self, project: str | None = None) -> list[dict[str, Any]]:
        with self._conn() as con:
            return SqliteBoardOperations.list_boards(con, project)

    def block_task(self, task_id: str, reason: str = "") -> bool:
        with self._conn() as con:
            row = con.execute(
                "SELECT description FROM tasks WHERE id = ? AND deleted_at IS NULL", (task_id,)
            ).fetchone()
            if not row:
                return False
            if reason:
                desc = row["description"] or ""
                block_marker = f"\n\n## Blocked\n{reason}"
                if "## Blocked" not in desc:
                    new_desc = (desc + block_marker).strip()
                    con.execute(
                        "UPDATE tasks SET description = ? WHERE id = ?", (new_desc, task_id)
                    )
        return self.set_task_status(task_id, "Blocked")

    def unblock_task(self, task_id: str) -> bool:
        with self._conn() as con:
            row = con.execute(
                "SELECT id FROM tasks WHERE id = ? AND deleted_at IS NULL", (task_id,)
            ).fetchone()
            if not row:
                return False
        return self.set_task_status(task_id, "In Progress")

    def get_kanban_summary(self, project: str | None = None) -> dict[str, int]:
        with self._conn() as con:
            query = "SELECT c.kind, c.name FROM tasks t JOIN columns c ON c.id = t.column_id JOIN boards b ON b.id = t.board_id WHERE t.deleted_at IS NULL AND t.archived_at IS NULL"
            params: list[Any] = []
            if project:
                norm = normalize_board_name(project)
                if norm in BOARD_ALIASES:
                    norm = BOARD_ALIASES[norm]
                query += " AND b.name = ?"
                params.append(norm)
            rows = con.execute(query, params).fetchall()
            summary = {"To Do": 0, "Ready": 0, "In Progress": 0, "Blocked": 0, "Done": 0}
            for r in rows:
                kind = str(r["kind"]) if r["kind"] else NAME_TO_KIND.get(str(r["name"]))
                canon = KIND_TO_NAME.get(kind or "", str(r["name"]))
                if canon in summary:
                    summary[canon] += 1
            return summary

    def audit_tasks(self, project: str | None = None, stale_days: float = 3.0) -> dict[str, Any]:
        """Аудит доски: waiting по зависимостям + stale In Progress + Blocked.

        Только чтение (в отличие от reaper: ничего не сбрасывает и не удаёт).
        stale-критерий карточки In Progress: просроченный лиз (expires_at <
        now) ИЛИ без лиза — updated_at/created_at старше stale_days суток.
        """
        if stale_days <= 0:
            raise ValueError("stale_days: положительное число суток")
        with self._conn() as con:
            # Единый источник зависимостей — таблица task_dependencies; JSON-колонка
            # dependency_ids остаётся фолбэком для схем без таблицы.
            has_dep_table = con.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='task_dependencies'"
            ).fetchone()
            if has_dep_table:
                rows = con.execute(
                    "SELECT t.id, t.title, d.depends_on_id FROM tasks t "
                    "JOIN task_dependencies d ON d.task_id = t.id WHERE t.deleted_at IS NULL"
                ).fetchall()
                deps_by_task: dict[str, list[str]] = {}
                titles: dict[str, str] = {}
                for r in rows:
                    tid = str(r["id"])
                    titles[tid] = str(r["title"])
                    deps_by_task.setdefault(tid, []).append(str(r["depends_on_id"]))
                waiting = []
                for tid, deps in deps_by_task.items():
                    unfin = self._unfinished_deps_count(con, deps)
                    if unfin > 0:
                        waiting.append(
                            {"id": tid, "title": titles.get(tid, tid), "open_dependencies": unfin}
                        )
            else:
                rows = con.execute(
                    "SELECT t.id, t.title, t.dependency_ids FROM tasks t WHERE t.deleted_at IS NULL AND t.dependency_ids IS NOT NULL"
                ).fetchall()
                waiting = []
                for r in rows:
                    deps = self._parse_dep_ids(r["dependency_ids"])
                    unfin = self._unfinished_deps_count(con, deps)
                    if unfin > 0:
                        waiting.append(
                            {
                                "id": str(r["id"]),
                                "title": str(r["title"]),
                                "open_dependencies": unfin,
                            }
                        )
            result: dict[str, Any] = {"waiting": waiting}

            board_filter, board_param = "", []
            if project:
                norm = normalize_board_name(project)
                if norm in BOARD_ALIASES:
                    norm = BOARD_ALIASES[norm]
                board_filter = " AND b.name = ?"
                board_param = [norm]

            now_iso = (
                datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3]
                + "Z"
            )
            stale_cutoff = (
                datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=stale_days)
            ).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
            in_prog = con.execute(
                "SELECT t.id, t.title, tl.expires_at, t.updated_at, t.created_at "
                "FROM tasks t JOIN columns c ON c.id = t.column_id "
                "JOIN boards b ON b.id = t.board_id "
                "LEFT JOIN task_leases tl ON tl.task_id = t.id "
                "WHERE (c.kind = 'in_progress' OR c.name = 'In Progress') "
                "AND t.deleted_at IS NULL AND t.archived_at IS NULL" + board_filter,
                board_param,
            ).fetchall()
            stale = []
            for r in in_prog:
                exp = str(r["expires_at"]) if r["expires_at"] else None
                updated = str(r["updated_at"] or r["created_at"] or "")
                lease_expired = exp is not None and exp < now_iso
                idle_stale = exp is None and (not updated or updated < stale_cutoff)
                if lease_expired or idle_stale:
                    stale.append(
                        {
                            "id": str(r["id"]),
                            "title": str(r["title"]),
                            "lease_expired": lease_expired,
                            "last_update": updated or None,
                        }
                    )
            result["stale_in_progress"] = stale

            blocked_rows = con.execute(
                "SELECT t.id, t.title FROM tasks t "
                "JOIN columns c ON c.id = t.column_id "
                "JOIN boards b ON b.id = t.board_id "
                "WHERE (c.kind = 'blocked' OR c.name = 'Blocked') "
                "AND t.deleted_at IS NULL AND t.archived_at IS NULL" + board_filter,
                board_param,
            ).fetchall()
            result["blocked"] = [
                {"id": str(r["id"]), "title": str(r["title"])} for r in blocked_rows
            ]
            return result

    def list_events(
        self, since_id: int = 0, limit: int = 50, event_type: str | None = None
    ) -> dict[str, Any]:
        """События outbox chronos_events новее since_id (свежие первыми).

        Читающий доступ к persistent-журналу событий (card_finalized,
        subtask_completed, task_reaped, lease_acquired, …) для клиентов,
        которые не держат подписку. Таблицы нет (старая база) — пустой
        ответ, не ошибка.
        """
        if limit <= 0:
            raise ValueError("limit: положительное число")
        if since_id < 0:
            raise ValueError("since_id: неотрицательное число")
        with self._conn() as con:
            has_table = con.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='chronos_events'"
            ).fetchone()
            if not has_table:
                return {"events": [], "last_id": int(since_id)}
            query = (
                "SELECT id, event_type, task_id, subtask_id, payload_json, "
                "created_at, processed_at FROM chronos_events WHERE id > ?"
            )
            params: list[Any] = [int(since_id)]
            if event_type:
                query += " AND event_type = ?"
                params.append(event_type)
            query += " ORDER BY id DESC LIMIT ?"
            params.append(int(limit))
            rows = con.execute(query, params).fetchall()
            events = []
            for r in rows:
                try:
                    payload = json.loads(r["payload_json"])
                except ValueError:
                    payload = {}
                events.append(
                    {
                        "id": int(r["id"]),
                        "event_type": str(r["event_type"]),
                        "task_id": str(r["task_id"]),
                        "subtask_id": str(r["subtask_id"]) if r["subtask_id"] else None,
                        "payload": payload,
                        "created_at": str(r["created_at"]),
                        "processed_at": str(r["processed_at"]) if r["processed_at"] else None,
                    }
                )
            last_id = max((e["id"] for e in events), default=int(since_id))
            return {"events": events, "last_id": last_id}

    def get_active_board(self) -> dict[str, Any] | None:
        with self._conn() as con:
            return SqliteBoardOperations.get_active_board(con)

    def set_active_board(self, project: str) -> dict[str, Any]:
        with self._write_conn() as con:
            return SqliteBoardOperations.set_active_board(con, project)

    def delete_board(self, project: str) -> dict[str, Any]:
        with self._write_conn() as con:
            return SqliteBoardOperations.delete_board(con, project)

    def set_board_group(self, project: str, group: str | None = None) -> dict[str, Any]:
        with self._write_conn() as con:
            return SqliteBoardOperations.set_board_group(con, project, group)

    def merge_board(self, source: str, target: str) -> dict[str, Any]:
        with self._write_conn() as con:
            return SqliteBoardOperations.merge_board(con, source, target)

    def _resolve_board_id(self, con: sqlite3.Connection, project: str | None) -> str:
        return SqliteBoardOperations.resolve_board_id(con, project)

    def _column_id(self, con: sqlite3.Connection, board_id: str, status_or_kind: str) -> str:
        return SqliteBoardOperations.column_id(con, board_id, status_or_kind)

    # -- Task CRUD ----------------------------------------------------------
    _LEGACY_COLUMN_TOKENS = (
        "To Do",
        "Ready",
        "In Progress",
        "Blocked",
        "Done",
        "todo",
        "ready",
        "in_progress",
        "blocked",
        "done",
    )

    @staticmethod
    def _reconcile_column_description(
        column: str | None, description: str
    ) -> tuple[str | None, str]:
        """Легаси-вызовы с колонкой в аргументе description: create_task(p, t, 'Ready')."""
        if column is None and description in ChronosTaskStore._LEGACY_COLUMN_TOKENS:
            return description, ""
        return column, description

    def _resolve_dependency_ids(
        self, con: sqlite3.Connection, tid: str, title: str, deps: list[str]
    ) -> None:
        """Резолвинг dep-ссылок (id | title) in-place: цикл/неизвестные — ValueError."""
        if tid in deps or title in deps:
            raise ValueError(f"Задача {tid} не может зависеть от самой себя")
        resolved: list[str] = []
        for dep in deps:
            row = con.execute(
                "SELECT id FROM tasks WHERE (id = ? OR title = ?) AND deleted_at IS NULL",
                (dep, dep),
            ).fetchone()
            if not row:
                raise ValueError(f"Неизвестная зависимость {dep} для задачи {title}")
            real_dep_id = str(row["id"])
            if tid == real_dep_id:
                raise ValueError(f"Задача {tid} не может зависеть от самой себя")
            resolved.append(real_dep_id)
        if resolved:
            from chronos_store.dag_validator import validate_task_dependencies

            validate_task_dependencies(con, tid, resolved)
        deps[:] = resolved

    def create_task(
        self,
        project: str,
        title: str,
        description: str = "",
        priority: str = "medium",
        column: str | None = None,
        invariants: list[str] | None = None,
        gates: list[str] | None = None,
        dependency_ids: list[str] | None = None,
        task_id: str | None = None,
        spec: dict[str, Any] | None = None,
    ) -> TaskCard:
        tid = task_id or str(uuid.uuid4())
        now = (
            datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
        )
        with self._write_conn() as con:
            bid = self._resolve_board_id(con, project)
            b_name = con.execute("SELECT name FROM boards WHERE id = ?", (bid,)).fetchone()["name"]
            parsed_deps = self._parse_dep_ids(dependency_ids) if dependency_ids else []
            column, description = self._reconcile_column_description(column, description)
            if not description and spec:
                description = TaskCard(
                    id=tid,
                    title=title,
                    status="",
                    description="",
                    priority=priority,
                    board="",
                    spec=spec,
                ).to_markdown_description()
            self._resolve_dependency_ids(con, tid, title, parsed_deps)
            if parsed_deps and self._unfinished_deps_count(con, parsed_deps) > 0:
                actual_col = "To Do"
            elif column is not None:
                actual_col = column
            else:
                actual_col = "Ready"
            cid = self._column_id(con, bid, actual_col)
            col_row = con.execute("SELECT name FROM columns WHERE id = ?", (cid,)).fetchone()
            card_status = col_row["name"] if col_row else actual_col
            pos_row = con.execute(
                "SELECT COALESCE(MAX(position), -1) AS p FROM tasks WHERE column_id = ?", (cid,)
            ).fetchone()
            pos = int(pos_row["p"]) + 1 if pos_row else 0
            self._insert_new_task(
                con, tid, cid, bid, title, description, priority, pos, now, parsed_deps, spec
            )
            return TaskCard(
                id=tid,
                title=title,
                status=card_status,
                description=description,
                priority=priority,
                board=str(b_name),
                spec=spec or {},
            )

    def _insert_new_task(
        self,
        con: sqlite3.Connection,
        tid: str,
        cid: str,
        bid: str,
        title: str,
        description: str,
        priority: str,
        pos: int,
        now: str,
        deps: list[str],
        spec: dict[str, Any] | None,
    ) -> None:
        """INSERT новой карточки (опциональные колонки — по фактической схеме)."""
        cols = {str(r[1]) for r in con.execute("PRAGMA table_info(tasks)")}
        t_cols = [
            "id",
            "column_id",
            "board_id",
            "title",
            "description",
            "priority",
            "position",
            "created_at",
            "updated_at",
        ]
        t_vals: list[Any] = [tid, cid, bid, title, description, priority, pos, now, now]
        if "dependency_ids" in cols:
            t_cols.append("dependency_ids")
            t_vals.append(json.dumps(deps) if deps else None)
        if "spec_json" in cols:
            t_cols.append("spec_json")
            t_vals.append(json.dumps(spec) if spec else None)
        con.execute(  # nosec: S608
            f"INSERT INTO tasks ({', '.join(t_cols)}) VALUES ({', '.join(['?'] * len(t_vals))})",
            t_vals,
        )
        if deps:
            has_dep_table = con.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='task_dependencies'"
            ).fetchone()
            if has_dep_table:
                for dep_id in deps:
                    con.execute(
                        "INSERT OR IGNORE INTO task_dependencies (task_id, depends_on_id) VALUES (?, ?)",
                        (tid, dep_id),
                    )

    def get_task(self, task_id: str) -> TaskCard | None:
        with self._conn() as con:
            return SqliteTaskQueries.get_task(con, task_id)

    def list_tasks(
        self,
        status: str | None = None,
        project: str | None = None,
        limit: int | None = None,
        offset: int = 0,
    ) -> list[TaskCard]:
        """Карточки доски/проекта; подзадачи одним пакетным запросом (без N+1).

        limit — максимум карточек (None — без лимита, прежнее поведение);
        offset — смещение по t.position. Пагинация детерминирована ORDER BY.
        """
        with self._conn() as con:
            query = "SELECT t.id, t.title, t.description, t.priority, c.name AS status, b.name AS board FROM tasks t JOIN columns c ON c.id = t.column_id JOIN boards b ON b.id = t.board_id WHERE t.deleted_at IS NULL AND t.archived_at IS NULL"
            params: list[Any] = []
            if project:
                norm = normalize_board_name(project)
                if norm in BOARD_ALIASES:
                    norm = BOARD_ALIASES[norm]
                query += " AND b.name = ?"
                params.append(norm)
            if status:
                kind = TALOS_TO_KIND.get(status, NAME_TO_KIND.get(status, status))
                query += " AND (c.kind = ? OR c.name = ?)"
                params.extend([kind, status])
            query += " ORDER BY t.position"
            if limit is not None:
                query += " LIMIT ? OFFSET ?"
                params.extend([int(limit), int(max(0, offset))])
            rows = con.execute(query, params).fetchall()
            subs_by_task = SqliteTaskQueries._subtasks_for_tasks(con, [str(r["id"]) for r in rows])
            res = []
            for r in rows:
                res.append(
                    TaskCard(
                        id=str(r["id"]),
                        title=str(r["title"]),
                        status=str(r["status"]),
                        description=str(r["description"] or ""),
                        priority=str(r["priority"]),
                        board=str(r["board"]),
                        subtasks=subs_by_task.get(str(r["id"]), []),
                    )
                )
            return res

    def set_task_status(self, task_id: str, new_status: str) -> bool:
        if str(new_status).strip().lower() in ("done",):
            raise ValueError(
                "Прямой перевод в Done запрещён. Используйте finalize_task — он проверяет "
                "незакрытые подзадачи, прогон гейтов и fencing-токен."
            )
        with self._write_conn() as con:
            row = con.execute(
                "SELECT board_id FROM tasks WHERE id = ? AND deleted_at IS NULL", (task_id,)
            ).fetchone()
            if not row:
                return False
            bid = str(row["board_id"])
            cid = self._column_id(con, bid, new_status)
            now = (
                datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3]
                + "Z"
            )
            if new_status.lower() in ("done",):
                con.execute(
                    "UPDATE tasks SET column_id = ?, completed_at = ?, updated_at = ? WHERE id = ?",
                    (cid, now, now, task_id),
                )
                self._sweep_done_window(con, bid)
            else:
                con.execute(
                    "UPDATE tasks SET column_id = ?, completed_at = NULL, updated_at = ? WHERE id = ?",
                    (cid, now, task_id),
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
        with self._write_conn() as con:
            # B1/B2: идемпотентность атомарна на уровне стора — проверка и
            # запись квитанции происходят в одной транзакции под
            # process-сериализацией (SqliteWriteQueue). Конкурентные вызовы с
            # одним ключом дают ровно один эффект и одну квитанцию.
            if idempotency_key:
                cached = SqliteLeaseManager.get_idempotency_con(con, idempotency_key)
                if cached:
                    cached_result: dict[str, Any] = json.loads(cached)
                    return cached_result
            row = con.execute(
                "SELECT t.board_id, t.title, c.name as cur_status FROM tasks t JOIN columns c ON c.id = t.column_id WHERE t.id = ? AND t.deleted_at IS NULL",
                (task_id,),
            ).fetchone()
            if not row:
                raise ValueError(f"Задача '{task_id}' не найдена")
            now = (
                datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3]
                + "Z"
            )
            if not force:
                row_lease = con.execute(
                    "SELECT holder, generation, expires_at FROM task_leases WHERE task_id = ?",
                    (task_id,),
                ).fetchone()
                if row_lease is not None:
                    exp = str(row_lease["expires_at"])
                    if exp >= now:
                        active_gen = int(row_lease["generation"])
                        if lease_generation is None:
                            raise ValueError(
                                f"FENCING_TOKEN_REQUIRED: task '{task_id}' has active lease "
                                f"generation {active_gen}, but no lease_generation was provided"
                            )
                        if lease_generation != active_gen:
                            raise ValueError(
                                f"STALE_FENCING_TOKEN: active task lease generation is {active_gen}, "
                                f"but received {lease_generation}"
                            )

                open_subs = con.execute(
                    "SELECT COUNT(*) FROM subtasks WHERE task_id = ? AND done = 0", (task_id,)
                ).fetchone()[0]
                if open_subs > 0:
                    raise ValueError(
                        f"Задача {task_id} имеет {open_subs} незавершённых подзадач (требуется force=True)"
                    )
            bid = str(row["board_id"])
            cid = self._column_id(con, bid, "Done")
            con.execute("UPDATE subtasks SET done = 1 WHERE task_id = ?", (task_id,))
            con.execute(
                "UPDATE tasks SET column_id = ?, completed_at = ?, updated_at = ? WHERE id = ?",
                (cid, now, now, task_id),
            )
            # Cleanup active leases: лизы задач/подзадач и сессионные локи,
            # иначе get_session_task держит мёртвый лок до истечения TTL
            con.execute("DELETE FROM task_leases WHERE task_id = ?", (task_id,))
            con.execute("DELETE FROM subtask_leases WHERE task_id = ?", (task_id,))
            con.execute("DELETE FROM locks WHERE task_id = ?", (task_id,))

            unblocked: list[dict[str, str]] = []
            cols = {str(r[1]) for r in con.execute("PRAGMA table_info(tasks)")}
            if "dependency_ids" in cols:
                col_cols = {str(r[1]) for r in con.execute("PRAGMA table_info(columns)")}
                kind_field = "c.kind" if "kind" in col_cols else "c.name"
                children = con.execute(  # nosec: S608
                    f"SELECT t.id, t.title, t.dependency_ids, t.board_id, {kind_field} as col_kind, c.name as col_name FROM tasks t JOIN columns c ON c.id = t.column_id WHERE t.deleted_at IS NULL AND t.dependency_ids IS NOT NULL"
                ).fetchall()
                for ch in children:
                    deps = self._parse_dep_ids(ch["dependency_ids"])
                    if self._unfinished_deps_count(con, deps, exclude_task_id=task_id) == 0:
                        k = str(ch["col_kind"]).lower()
                        n = str(ch["col_name"]).lower()
                        if (
                            k != "blocked"
                            and n != "blocked"
                            and (k in ("todo",) or n in ("to do",))
                        ):
                            ch_ready_cid = self._column_id(con, str(ch["board_id"]), "Ready")
                            con.execute(
                                "UPDATE tasks SET column_id = ?, updated_at = ? WHERE id = ?",
                                (ch_ready_cid, now, ch["id"]),
                            )
                            unblocked.append({"id": str(ch["id"]), "title": str(ch["title"])})

            self._sweep_done_window(con, bid)

            result: dict[str, Any] = {
                "id": task_id,
                "status": "Done",
                "completed_at": now,
                "summary": summary,
                "unblocked_children": unblocked,
                "unblocked_count": len(unblocked),
            }
            if idempotency_key:
                SqliteLeaseManager.record_idempotency_con(
                    con, idempotency_key, "finalize_task", json.dumps(result)
                )

            con.commit()

            try:
                from chronos_store.event_bus import ChronosEvent, ChronosEventBus

                ChronosEventBus.publish(
                    ChronosEvent(
                        event_type="card_finalized",
                        task_id=task_id,
                        payload={"unblocked": unblocked, "summary": summary},
                    ),
                    con=con,
                )
            except Exception as exc:
                logger.debug("card_finalized event not published for %s: %s", task_id, exc)

            return result

    def finalize_task_conditional(
        self, request: Any
    ) -> dict[str, Any]:
        """Single transactional finalize with frozen evidence and exact receipt.

        Accepts a :class:`FinalizeRequest` or a plain mapping. Rejections are
        returned as dictionaries and never partially write lifecycle state.
        """
        from chronos_store.conditional_finalize import FinalizeRequest, run_conditional_finalize

        if isinstance(request, Mapping):
            parsed = FinalizeRequest.from_mapping(request)
        elif isinstance(request, FinalizeRequest):
            parsed = request
        else:
            raise TypeError("finalize_task_conditional expects FinalizeRequest or mapping")
        return run_conditional_finalize(self, parsed)

    def get_finalize_receipt(self, key: str) -> Mapping[str, object] | None:
        """Return the stored conditional-finalize receipt for an exact key."""
        from chronos_store.conditional_finalize import get_receipt_by_key

        return get_receipt_by_key(self, key)

    def _parse_dep_ids(self, raw: Any) -> list[str]:
        return SqliteLifecycle.parse_dep_ids(raw)

    def _unfinished_deps_count(
        self, con: sqlite3.Connection, deps: list[str], exclude_task_id: str | None = None
    ) -> int:
        return SqliteLifecycle.unfinished_deps_count(con, deps, exclude_task_id)

    def update_task(
        self,
        task_id: str,
        title: str | None = None,
        description: str | None = None,
        priority: str | None = None,
        spec: dict[str, Any] | None = None,
    ) -> bool:
        with self._write_conn() as con:
            return SqliteTaskQueries.update_task(
                con, task_id, title=title, description=description, priority=priority, spec=spec
            )

    def delete_task(self, task_id: str) -> bool:
        with self._write_conn() as con:
            now = (
                datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3]
                + "Z"
            )
            con.execute(
                "UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ?", (now, now, task_id)
            )
            return True

    # -- Subtask CRUD -------------------------------------------------------
    def list_subtasks(self, task_id: str) -> list[Subtask]:
        return self.get_subtasks(task_id)

    def get_active_task(self, project: str | None = None) -> TaskCard | None:
        tasks = self.list_tasks(status="In Progress", project=project)
        if tasks:
            return tasks[0]
        blocked = self.list_tasks(status="Blocked", project=project)
        return blocked[0] if blocked else None

    def get_subtasks(self, task_id: str) -> list[Subtask]:
        with self._conn() as con:
            return SqliteTaskQueries.list_subtasks(con, task_id)

    def resolve_subtask_id(self, task_id: str, ref: str) -> str | None:
        """Мягкий резолвинг подзадачи: точный id/title → lower → substring.

        Однозначное совпадение возвращает uuid, неоднозначное/пустое — None
        (вызов не роняется, недостаточный ref честно отклоняется выше).
        """
        if not ref:
            return None
        with self._conn() as con:
            rows = con.execute(
                "SELECT id, title FROM subtasks WHERE task_id = ?", (task_id,)
            ).fetchall()
        return SqliteTaskQueries.resolve_subtask_ref(rows, ref)

    def create_subtask(
        self,
        task_id: str,
        title: str,
        subtask_id: str | None = None,
        legacy_id: str | None = None,
        required_role: str | None = None,
        branch: str | None = None,
    ) -> Subtask:
        with self._write_conn() as con:
            return SqliteTaskQueries.create_subtask(
                con,
                task_id,
                title,
                subtask_id,
                required_role=required_role,
                branch=branch,
            )

    def update_subtask(
        self,
        task_id: str,
        subtask_title_or_id: str,
        done: bool,
        status: str | None = None,
        fencing_token: int | None = None,
    ) -> bool:
        with self._write_conn() as con:
            return SqliteTaskQueries.update_subtask(
                con, task_id, subtask_title_or_id, done, status=status, fencing_token=fencing_token
            )

    def search_tasks(self, query: str, limit: int = 10) -> list[TaskCard]:
        with self._conn() as con:
            like = f"%{query}%"
            rows = con.execute(
                "SELECT t.id, t.title, t.description, t.priority, c.name AS status, b.name AS board FROM tasks t JOIN columns c ON c.id = t.column_id JOIN boards b ON b.id = t.board_id WHERE (t.title LIKE ? OR t.description LIKE ?) AND t.deleted_at IS NULL AND t.archived_at IS NULL LIMIT ?",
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
                )
                for r in rows
            ]

    def get_ready_candidates(self, project: str | None = None) -> list[TaskCard]:
        cards = self.list_tasks(status="Ready", project=project)
        if not cards:
            return []
        with self._conn() as con:
            has_deps_table = con.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='task_dependencies'"
            ).fetchone()
            cols = {str(r[1]) for r in con.execute("PRAGMA table_info(tasks)")}
            has_deps_col = "dependency_ids" in cols
            if not has_deps_table and not has_deps_col:
                return cards
            ready: list[TaskCard] = []
            for card in cards:
                deps: list[str] = []
                if has_deps_table:
                    dep_rows = con.execute(
                        "SELECT depends_on_id FROM task_dependencies WHERE task_id = ?", (card.id,)
                    ).fetchall()
                    if dep_rows:
                        deps = [str(r["depends_on_id"]) for r in dep_rows]
                if not deps and has_deps_col:
                    row = con.execute(
                        "SELECT dependency_ids FROM tasks WHERE id = ?", (card.id,)
                    ).fetchone()
                    deps = self._parse_dep_ids(row["dependency_ids"] if row else None)
                if deps and self._unfinished_deps_count(con, deps) > 0:
                    continue
                ready.append(card)
            return ready

    def move_task_to_board(
        self, task_id: str, project: str, column: str | None = None
    ) -> dict[str, Any]:
        norm = normalize_board_name(project)
        with self._write_conn() as con:
            row = con.execute(
                "SELECT t.id, t.board_id, c.name as cur_name, c.kind FROM tasks t JOIN columns c ON c.id = t.column_id WHERE t.id = ? AND t.deleted_at IS NULL",
                (task_id,),
            ).fetchone()
            if not row:
                raise ValueError(f"Задача '{task_id}' не найдена")
            has_del = "deleted_at" in {str(r[1]) for r in con.execute("PRAGMA table_info(boards)")}
            has_arch = "archived_at" in {
                str(r[1]) for r in con.execute("PRAGMA table_info(boards)")
            }
            q = "SELECT id" + (", archived_at" if has_arch else "") + " FROM boards WHERE name = ?"
            if has_del:
                q += " AND deleted_at IS NULL"
            b_row = con.execute(q, (norm,)).fetchone()
            if not b_row or (has_arch and b_row["archived_at"] is not None):
                raise ValueError(f"Целевая доска '{norm}' не существует")
            target_bid = str(b_row["id"])
            target_col = column or str(row["cur_name"])
            # Запрет — на перевод ОТКРЫТОЙ задачи в Done (обход finalize_task).
            # Перенос уже-Done карточки между досками легитимен: completed_at
            # сохраняется, статус не меняется (консолидация архивов досок).
            if target_col in ("Done", "done") and str(row["cur_name"]).lower() not in ("done",):
                raise ValueError("Прямой перенос в Done запрещён. Используйте finalize_task.")
            cid = self._column_id(con, target_bid, target_col)
            now = (
                datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3]
                + "Z"
            )
            con.execute(
                "UPDATE tasks SET board_id = ?, column_id = ?, updated_at = ? WHERE id = ?",
                (target_bid, cid, now, task_id),
            )
            col_name = con.execute("SELECT name FROM columns WHERE id = ?", (cid,)).fetchone()[
                "name"
            ]
            return {"id": task_id, "board": project, "column": str(col_name)}

    # -- Delegated Lease & Lock Manager (SqliteLeaseManager) ----------------
    def acquire_lock(
        self,
        task_id: str,
        session_id: str,
        agent: str = "generic-agent",
        ttl_sec: int = 3600,
        task_meta: dict[str, object] | None = None,
        agent_name: str | None = None,
    ) -> tuple[bool, str | None]:
        with self._write_conn() as con:
            return SqliteLeaseManager.acquire_lock(
                con, task_id, session_id, agent, ttl_sec, task_meta, agent_name
            )

    def release_lock(self, task_id: str, session_id: str | None = None) -> bool:
        with self._write_conn() as con:
            return SqliteLeaseManager.release_lock(con, task_id, session_id)

    def get_lock(self, task_id: str) -> TaskLock | None:
        with self._conn() as con:
            return SqliteLeaseManager.get_lock(con, task_id)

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
            cur = con.execute(
                "SELECT task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock FROM locks WHERE session_id = ? AND ttl_expires_at > ? ORDER BY acquired_at DESC LIMIT 1",
                (session_id, time.time()),
            )
            r = cur.fetchone()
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

    def list_active_locks(self) -> dict[str, TaskLock]:
        with self._conn() as con:
            cur = con.execute(
                "SELECT task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock FROM locks WHERE ttl_expires_at > ?",
                (time.time(),),
            )
            out: dict[str, TaskLock] = {}
            for r in cur.fetchall():
                out[str(r["task_id"])] = TaskLock(
                    task_id=str(r["task_id"]),
                    agent_name=str(r["agent"]),
                    session_id=str(r["session_id"]),
                    acquired_at=float(r["acquired_at"]),
                    expires_at=float(r["ttl_expires_at"]),
                    mutation_lock=bool(r["mutation_lock"]),
                )
            return out

    def acquire_lease(
        self, task_id: str, holder: str, ttl_seconds: int = 300, force: bool = False
    ) -> TaskLease:
        with self._write_conn() as con:
            return SqliteLeaseManager.acquire_lease(con, task_id, holder, ttl_seconds, force)

    def renew_lease(
        self, task_id: str, holder: str, generation: int | None = None, ttl_seconds: int = 300
    ) -> TaskLease:
        with self._write_conn() as con:
            return SqliteLeaseManager.renew_lease(con, task_id, holder, generation, ttl_seconds)

    def release_lease(self, task_id: str, holder: str, generation: int | None = None) -> bool:
        with self._write_conn() as con:
            return SqliteLeaseManager.release_lease(con, task_id, holder, generation)

    def get_lease(self, task_id: str) -> TaskLease | None:
        with self._conn() as con:
            return SqliteLeaseManager.get_lease(con, task_id)

    def get_lease_by_holder(self, holder: str) -> TaskLease | None:
        """Последний активный лиз, удерживаемый указанной сессией (holder)."""
        with self._conn() as con:
            row = con.execute(
                "SELECT task_id, holder, generation, expires_at, created_at FROM task_leases "
                "WHERE holder = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 1",
                (holder, self._now_iso()),
            ).fetchone()
        if row is None:
            return None
        return TaskLease(
            task_id=str(row["task_id"]),
            holder=str(row["holder"]),
            generation=int(row["generation"]),
            expires_at=str(row["expires_at"]),
            created_at=str(row["created_at"]),
        )

    def list_active_leases(self) -> list[TaskLease]:
        """Все неистёкшие лизы задач — для однозначной проекции активной работы."""
        with self._conn() as con:
            rows = con.execute(
                "SELECT task_id, holder, generation, expires_at, created_at FROM task_leases "
                "WHERE expires_at > ? ORDER BY created_at ASC",
                (self._now_iso(),),
            ).fetchall()
        return [
            TaskLease(
                task_id=str(r["task_id"]),
                holder=str(r["holder"]),
                generation=int(r["generation"]),
                expires_at=str(r["expires_at"]),
                created_at=str(r["created_at"]),
            )
            for r in rows
        ]

    @staticmethod
    def _now_iso() -> str:
        return (
            datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
        )

    def validate_lease_generation(
        self, task_id: str, generation: int | None, strict: bool = False
    ) -> None:
        lease = self.get_lease(task_id)
        if lease:
            if generation is None and strict:
                raise ValueError(
                    f"FENCING_TOKEN_REQUIRED: task '{task_id}' has active lease generation {lease.generation}, but no lease_generation was provided"
                )
            if generation is not None and lease.generation != generation:
                raise ValueError(
                    f"STALE_LEASE_GENERATION: expected generation {lease.generation}, got {generation}"
                )

    # -- Subtask-Level Leases & Fencing --------------------------------------
    def acquire_subtask_lease(
        self,
        task_id: str,
        subtask_id: str,
        holder: str,
        ttl_seconds: int = 300,
        branch: str | None = None,
        force: bool = False,
    ) -> SubtaskLease:
        with self._write_conn() as con:
            return SqliteLeaseManager.acquire_subtask_lease(
                con, task_id, subtask_id, holder, ttl_seconds, branch, force
            )

    def renew_subtask_lease(
        self,
        task_id: str,
        subtask_id: str,
        holder: str,
        generation: int | None = None,
        ttl_seconds: int = 300,
    ) -> SubtaskLease:
        with self._write_conn() as con:
            return SqliteLeaseManager.renew_subtask_lease(
                con, task_id, subtask_id, holder, generation, ttl_seconds
            )

    def release_subtask_lease(
        self,
        task_id: str,
        subtask_id: str,
        holder: str,
        generation: int | None = None,
    ) -> bool:
        with self._write_conn() as con:
            return SqliteLeaseManager.release_subtask_lease(
                con, task_id, subtask_id, holder, generation
            )

    def get_subtask_lease(self, task_id: str, subtask_id: str) -> SubtaskLease | None:
        with self._conn() as con:
            return SqliteLeaseManager.get_subtask_lease(con, task_id, subtask_id)

    def validate_subtask_lease_generation(
        self, task_id: str, subtask_id: str, generation: int | None, strict: bool = False
    ) -> None:
        lease = self.get_subtask_lease(task_id, subtask_id)
        if lease:
            if generation is None and strict:
                raise ValueError(
                    f"FENCING_TOKEN_REQUIRED: subtask '{subtask_id}' of task '{task_id}' has active lease generation {lease.generation}, but no lease_generation was provided"
                )
            if generation is not None and lease.generation != generation:
                raise ValueError(
                    f"STALE_LEASE_GENERATION: expected generation {lease.generation}, got {generation}"
                )

    def record_idempotency(self, key: str, operation: str, result_json: str) -> None:
        with self._write_conn() as con:
            SqliteLeaseManager.record_idempotency(con, key, operation, result_json)

    def get_idempotency(self, key: str) -> str | None:
        with self._conn() as con:
            return SqliteLeaseManager.get_idempotency(con, key)

    def publish_event(self, event: Any) -> int | None:
        from chronos_store.event_bus import ChronosEventBus

        with self._write_conn() as con:
            return ChronosEventBus.publish(event, con=con)

    def poll_events(
        self,
        last_seen_id: int = 0,
        event_type: str | None = None,
        limit: int = 50,
    ) -> list[Any]:
        from chronos_store.event_bus import ChronosEventBus

        with self._conn() as con:
            return ChronosEventBus.poll_outbox(
                con, last_seen_id=last_seen_id, event_type=event_type, limit=limit
            )

    def mark_events_processed(self, event_ids: list[int]) -> None:
        from chronos_store.event_bus import ChronosEventBus

        with self._conn() as con:
            ChronosEventBus.mark_processed(con, event_ids)
