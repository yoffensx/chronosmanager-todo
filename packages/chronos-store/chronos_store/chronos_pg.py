"""ChronosPgTaskStore — PostgreSQL-адаптер контракта ChronosTaskStore (ADR-0011).

Та же поверхность методов, что у SQLite-стора (chronos_sqlite.py), спроецированная
на платформенную схему `chronos` (ops-meta, 16_chronos.sql): UUID-ключи, timestamptz,
JSONB dependency_ids, бамп updated_at триггером chronos.fn_touch_row. Константы
kind-модели и DONE_KEEP_VISIBLE — один SSOT из chronos_store.chronos_sqlite.

Назначение: серверный контур (chronos-api: MCP + REST + материализация событий
шины); десктопный контур продолжает работать на SQLite. Мутации публикуют
chronos.card_* события через transactional outbox (public.outbox_events,
13_outbox.sql) — мост в JetStream делает outbox-publisher платформы.

Драйвер: `pip install chronos-store[pg]` (psycopg[binary]); сам импорт модуля
не требует psycopg до инстанцирования — zero-dep окружения остаются рабочими.
"""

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
    CHRONOS_KINDS,
    DISSOLVED_BOARDS,
    DOMAIN_BOARDS_HINT,
    DONE_KEEP_VISIBLE,
    KIND_TO_NAME,
    NAME_TO_KIND,
    TALOS_TO_KIND,
    normalize_board_name,
)
from chronos_store.entities import Subtask, TaskCard

try:  # psycopg — optional extra ([pg]); живой импорт нужен только при подключении
    import psycopg
    from psycopg.rows import dict_row
    from psycopg.types.json import Jsonb
except ImportError as _exc:  # pragma: no cover
    psycopg = None  # type: ignore[assignment]
    dict_row = None  # type: ignore[assignment]
    Jsonb = None  # type: ignore[assignment]
    _PSYCOPG_ERR = _exc


def _require_psycopg() -> None:
    if psycopg is None:
        raise RuntimeError(
            "psycopg не установлен: pip install 'chronos-store[pg]' "
            "(PostgreSQL-адаптер — optional extra, ADR-0011)"
        ) from _PSYCOPG_ERR


def _iso(value: Any) -> str | None:
    """datetime/строка → ISO 8601 UTC-строка (JSON-дружелюбная проекция)."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return str(value)


def _uuid(value: Any) -> Any:
    """Строка → UUID (для uuid-колонок psycopg); None/прочее — как есть."""
    if isinstance(value, str) and len(value) == 36:
        try:
            return uuid.UUID(value)
        except ValueError:
            return value
    return value


class ChronosPgTaskStore:
    """PG-стор с поверхностью методов, идентичной ChronosTaskStore (SQLite)."""

    def __init__(self, dsn: str, board: str = "ops-meta") -> None:
        _require_psycopg()
        # search_path=chronos по умолчанию; если DSN уже задаёт options (песочницы
        # тестов ставят свою схему), не перебиваем — _conn() ничего не форсирует.
        if "options=" not in dsn:
            sep = "&" if "?" in dsn else "?"
            dsn = f"{dsn}{sep}options=-csearch_path%3Dchronos"
        self.dsn = dsn
        self.board_name = board
        self._conn_kwargs = {"conninfo": dsn, "row_factory": dict_row}

    @contextmanager
    def _conn(self) -> Iterator[psycopg.Connection]:
        with psycopg.connect(**self._conn_kwargs) as con:
            yield con

    # -- transactional outbox (13_outbox.sql; мост в JetStream — outbox-publisher)
    def _emit(
        self,
        con: psycopg.Connection,
        event_type: str,
        aggregate_id: str,
        payload: dict[str, Any],
    ) -> None:
        """Пишет chronos.card_* событие в public.outbox_events (та же транзакция)."""
        con.execute(
            "INSERT INTO public.outbox_events (event_id, event_type, aggregate_id, payload)"
            " VALUES (%s, %s, %s, %s)",
            (_uuid(str(uuid.uuid4())), event_type, aggregate_id, Jsonb(payload)),
        )

    # -- bootstrap -----------------------------------------------------------
    def _ensure_board(self, con: psycopg.Connection, project: str) -> str:
        project = normalize_board_name(project)
        if project in DISSOLVED_BOARDS and project not in CANONICAL_BOARDS:
            raise ValueError(
                f"Доска '{project}' расформирована: карточки ведутся на доменных досках "
                f"({DOMAIN_BOARDS_HINT}). Укажите существующую доску; автосоздание "
                "расформированной доски запрещено."
            )
        row = con.execute("SELECT id FROM boards WHERE name = %s", (project,)).fetchone()
        if row:
            board_id = str(row["id"])
        else:
            board_id = str(uuid.uuid4())
            pos = con.execute("SELECT COALESCE(MAX(position), -1) AS p FROM boards").fetchone()["p"]
            con.execute(
                "INSERT INTO boards (id, name, color, position) VALUES (%s, %s, %s, %s)",
                (_uuid(board_id), project, "#4f46e5", int(pos) + 1),
            )
        for kind in CHRONOS_KINDS:
            exists = con.execute(
                "SELECT 1 FROM columns WHERE board_id = %s AND kind = %s", (_uuid(board_id), kind)
            ).fetchone()
            if exists:
                continue
            pos = con.execute(
                "SELECT COALESCE(MAX(position), -1) AS p FROM columns WHERE board_id = %s",
                (_uuid(board_id),),
            ).fetchone()["p"]
            con.execute(
                "INSERT INTO columns (id, board_id, name, position, kind) VALUES (%s, %s, %s, %s, %s)",
                (_uuid(str(uuid.uuid4())), _uuid(board_id), KIND_TO_NAME[kind], int(pos) + 1, kind),
            )
        return board_id

    def _column_id(self, con: psycopg.Connection, board_id: str, column: str) -> str:
        """Резолв колонки: kind-роль (ADR-0006), затем имя (custom-колонки)."""
        kind = TALOS_TO_KIND.get(column, NAME_TO_KIND.get(column))
        if kind is not None:
            row = con.execute(
                "SELECT id FROM columns WHERE board_id = %s AND kind = %s ORDER BY position LIMIT 1",
                (_uuid(board_id), kind),
            ).fetchone()
            if row:
                return str(row["id"])
        row = con.execute(
            "SELECT id FROM columns WHERE board_id = %s AND name = %s", (_uuid(board_id), column)
        ).fetchone()
        if not row:
            raise ValueError(f"Unknown column: {column}")
        return str(row["id"])

    # -- зависимости и fan-in (ADR-0006, модель Hermes) -----------------------
    @staticmethod
    def _parse_dep_ids(raw: Any) -> list[str]:
        """PG JSONB приходит списком; строка (JSON/legacy) — толерантный разбор."""
        if not raw:
            return []
        if isinstance(raw, list):
            return [str(d) for d in raw if isinstance(d, str)]
        try:
            data = json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            return []
        return [str(d) for d in data if isinstance(d, str)] if isinstance(data, list) else []

    def _validate_dependencies(
        self, con: psycopg.Connection, refs: list[str], self_id: str
    ) -> list[str]:
        """Резолв ссылок (id или заголовок) + проверка существования/само-ссылки/циклов."""
        resolved: list[str] = []
        for ref in refs:
            if ref == self_id:
                raise ValueError("Задача не может зависеть от самой себя")
            row = con.execute(
                "SELECT id FROM cards WHERE (id = %s OR title = %s) AND deleted_at IS NULL",
                (_uuid(ref), ref),
            ).fetchone()
            if not row:
                raise ValueError(f"Неизвестная зависимость: '{ref}' (задача не создана)")
            dep_id = str(row["id"])
            if dep_id == self_id:
                raise ValueError("Задача не может зависеть от самой себя")
            if dep_id not in resolved:
                resolved.append(dep_id)
        seen: set[str] = set()
        stack = list(resolved)
        while stack:
            cur = stack.pop()
            if cur == self_id:
                raise ValueError("Циклическая зависимость (задача не создана)")
            if cur in seen:
                continue
            seen.add(cur)
            row = con.execute(
                "SELECT dependency_ids FROM cards WHERE id = %s", (_uuid(cur),)
            ).fetchone()
            stack.extend(self._parse_dep_ids(row["dependency_ids"] if row else None))
        return resolved

    def _unfinished_deps_count(self, con: psycopg.Connection, dep_ids: list[str]) -> int:
        """Незакрытые родители: живые и не в done-колонке (архив/удаление = удовлетворён)."""
        if not dep_ids:
            return 0
        row = con.execute(
            "SELECT COUNT(*) AS n FROM cards t JOIN columns c ON c.id = t.column_id"
            " WHERE t.id = ANY(%s) AND t.deleted_at IS NULL AND t.archived_at IS NULL"
            " AND (c.kind IS NULL OR c.kind != 'done')",
            ([_uuid(d) for d in dep_ids],),
        ).fetchone()
        return int(row["n"])

    def _promote_unblocked_children(self, con: psycopg.Connection) -> list[dict[str, str]]:
        """Fan-in: задачи с закрытыми родителями из To Do/Blocked → Ready.

        Возвращает список промоутнутых задач (id, title) — источник fan-in alert.
        """
        rows = con.execute(
            "SELECT t.id, t.title, t.board_id, t.dependency_ids, t.description FROM cards t"
            " JOIN columns c ON c.id = t.column_id"
            " WHERE c.kind IN ('todo', 'blocked') AND t.deleted_at IS NULL AND t.archived_at IS NULL"
            " AND t.dependency_ids != '[]'::jsonb"
        ).fetchall()
        promoted: list[dict[str, str]] = []
        for r in rows:
            deps = self._parse_dep_ids(r["dependency_ids"])
            if not deps or self._unfinished_deps_count(con, deps) > 0:
                continue
            if "## Blocked" in str(r["description"] or ""):
                continue
            cid = self._column_id(con, str(r["board_id"]), "Ready")
            con.execute(
                "UPDATE cards SET column_id = %s WHERE id = %s", (_uuid(cid), _uuid(str(r["id"])))
            )
            promoted.append({"id": str(r["id"]), "title": str(r["title"])})
        return promoted

    def _archive_stale_done(self, con: psycopg.Connection) -> None:
        """Свернуть Done до окна DONE_KEEP_VISIBLE на доску (по completed_at)."""
        con.execute(
            """
            WITH done_ranked AS (
                SELECT t.id, ROW_NUMBER() OVER (
                    PARTITION BY t.board_id
                    ORDER BY t.completed_at DESC, t.created_at DESC
                ) AS rn
                FROM cards t JOIN columns c ON c.id = t.column_id
                WHERE c.kind = 'done' AND t.deleted_at IS NULL
                  AND t.archived_at IS NULL AND t.completed_at IS NOT NULL
            )
            UPDATE cards SET archived_at = now()
            WHERE id IN (SELECT id FROM done_ranked WHERE rn > %s)
            """,
            (DONE_KEEP_VISIBLE,),
        )

    # -- BaseTaskStore / MCP-поверхность -------------------------------------
    def create_task(
        self,
        project: str,
        title: str,
        column: str = "Ready",
        description: str = "",
        priority: str = "medium",
        task_id: str | None = None,
        dependency_ids: list[str] | None = None,
        aggregate_ref: str | None = None,
    ) -> TaskCard:
        """Создание карточки; с незакрытыми родителями → To Do (fan-in, ADR-0006)."""
        tid = task_id or str(uuid.uuid4())
        deps = list(dict.fromkeys(str(d) for d in dependency_ids)) if dependency_ids else []
        project = normalize_board_name(project)
        with self._conn() as con:
            board_id = self._ensure_board(con, project)
            if deps:
                deps = self._validate_dependencies(con, deps, tid)
            cid = self._column_id(con, board_id, column)
            if deps and self._unfinished_deps_count(con, deps) > 0:
                cid = self._column_id(con, board_id, "To Do")
            kind = con.execute("SELECT kind FROM columns WHERE id = %s", (_uuid(cid),)).fetchone()[
                "kind"
            ]
            pos = con.execute(
                "SELECT COALESCE(MAX(position), -1) AS p FROM cards WHERE column_id = %s",
                (_uuid(cid),),
            ).fetchone()["p"]
            con.execute(
                "INSERT INTO cards (id, board_id, column_id, title, description, priority,"
                " position, dependency_ids, aggregate_ref, created_by)"
                " VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                (
                    _uuid(tid),
                    _uuid(board_id),
                    _uuid(cid),
                    title,
                    description,
                    priority,
                    int(pos) + 1,
                    Jsonb(deps) if deps else Jsonb([]),
                    aggregate_ref,
                    "chronos-api",
                ),
            )
            self._emit(
                con,
                "chronos.card_created.v1",
                tid,
                {
                    "cardId": tid,
                    "boardId": board_id,
                    "title": title,
                    "aggregateRef": aggregate_ref,
                    "fromKind": None,
                    "toKind": kind,
                    "actor": "chronos-api",
                },
            )
        card = self.get_task(tid)
        assert card is not None
        return card

    def list_tasks(self, status: str | None = None) -> list[TaskCard]:
        with self._conn() as con:
            where = "WHERE t.deleted_at IS NULL AND t.archived_at IS NULL"
            params: list[Any] = []
            if status:
                kind = (
                    status
                    if status in CHRONOS_KINDS
                    else TALOS_TO_KIND.get(status, NAME_TO_KIND.get(status))
                )
                if kind is not None:
                    where += " AND c.kind = %s"
                    params.append(kind)
                else:
                    where += " AND c.name = %s"
                    params.append(status)
            rows = con.execute(
                "SELECT t.*, c.name AS col_name FROM cards t JOIN columns c ON c.id = t.column_id"
                f" {where} ORDER BY t.created_at DESC",
                params,
            ).fetchall()
            return [self._to_card(con, r) for r in rows]

    def get_task(self, task_id: str) -> TaskCard | None:
        with self._conn() as con:
            r = con.execute(
                "SELECT t.*, c.name AS col_name FROM cards t JOIN columns c ON c.id = t.column_id"
                " WHERE (t.id = %s OR t.title = %s) AND t.deleted_at IS NULL AND t.archived_at IS NULL",
                (_uuid(task_id), task_id),
            ).fetchone()
            return self._to_card(con, r) if r else None

    def get_active_task(self) -> TaskCard | None:
        """Активная задача: новейшая In Progress, иначе Blocked (ADR-0006)."""
        tasks = self.list_tasks(status="In Progress")
        if tasks:
            return tasks[0]
        blocked = self.list_tasks(status="Blocked")
        return blocked[0] if blocked else None

    def get_ready_candidates(self) -> list[TaskCard]:
        """Кандидаты диспетчера: Ready + To Do + In Progress без незакрытых родителей."""
        cards = (
            self.list_tasks(status="Ready")
            + self.list_tasks(status="To Do")
            + self.list_tasks(status="In Progress")
        )
        if not cards:
            return []
        with self._conn() as con:
            ready: list[TaskCard] = []
            for card in cards:
                row = con.execute(
                    "SELECT dependency_ids FROM cards WHERE id = %s", (_uuid(card.id),)
                ).fetchone()
                deps = self._parse_dep_ids(row["dependency_ids"] if row else None)
                if deps and self._unfinished_deps_count(con, deps) > 0:
                    continue
                ready.append(card)
        return ready

    def get_kanban_summary(self) -> dict[str, int]:
        return {KIND_TO_NAME[k]: len(self.list_tasks(status=k)) for k in CHRONOS_KINDS}

    def set_task_status(self, task_id: str, new_status: str) -> bool:
        with self._conn() as con:
            row = con.execute(
                "SELECT t.board_id, c.kind AS cur_kind FROM cards t"
                " JOIN columns c ON c.id = t.column_id"
                " WHERE t.id = %s AND t.deleted_at IS NULL",
                (_uuid(task_id),),
            ).fetchone()
            if not row:
                return False
            cid = self._column_id(con, str(row["board_id"]), new_status)
            kind = TALOS_TO_KIND.get(new_status, NAME_TO_KIND.get(new_status))
            con.execute(
                "UPDATE cards SET column_id = %s, completed_at = %s WHERE id = %s",
                (
                    _uuid(cid),
                    datetime.now(timezone.utc) if kind == "done" else None,
                    _uuid(task_id),
                ),
            )
            if kind == "done":
                self._promote_unblocked_children(con)
                self._archive_stale_done(con)
            self._emit(
                con,
                "chronos.card_completed.v1" if kind == "done" else "chronos.card_moved.v1",
                task_id,
                {
                    "cardId": task_id,
                    "boardId": str(row["board_id"]),
                    "title": "",
                    "aggregateRef": None,
                    "fromKind": row["cur_kind"],
                    "toKind": kind,
                    "actor": "chronos-api",
                },
            )
            return True

    def block_task(self, task_id: str, reason: str | None = None) -> bool:
        """Перевод в Blocked с фиксацией причины в description (ADR-0006)."""
        with self._conn() as con:
            row = con.execute(
                "SELECT board_id, description FROM cards WHERE id = %s AND deleted_at IS NULL",
                (_uuid(task_id),),
            ).fetchone()
            if not row:
                return False
            cid = self._column_id(con, str(row["board_id"]), "Blocked")
            desc = str(row["description"] or "")
            if reason and f"## Blocked\n{reason}" not in desc:
                desc = (desc + f"\n\n## Blocked\n{reason}\n").strip()
            con.execute(
                "UPDATE cards SET column_id = %s, description = %s WHERE id = %s",
                (_uuid(cid), desc, _uuid(task_id)),
            )
            self._emit(
                con,
                "chronos.card_moved.v1",
                task_id,
                {
                    "cardId": task_id,
                    "boardId": str(row["board_id"]),
                    "title": "",
                    "aggregateRef": None,
                    "fromKind": None,
                    "toKind": "blocked",
                    "actor": "chronos-api",
                },
            )
            return True

    def unblock_task(self, task_id: str) -> bool:
        return self.set_task_status(task_id, "In Progress")

    def audit_tasks(self, stale_days: int = 7, project: str | None = None) -> dict[str, Any]:
        """Застрявшие: stale In Progress + Blocked + ожидающие родители (ADR-0006)."""
        board_filter = " AND b.name = %s" if project else ""
        with self._conn() as con:
            stale_params: list[Any] = [stale_days]
            stale = [
                {
                    **{
                        k: (_iso(v) if k == "updated_at" else str(v) if k == "id" else v)
                        for k, v in r.items()
                    },
                }
                for r in con.execute(
                    "SELECT t.id, t.title, t.updated_at,"
                    " (SELECT COUNT(*) FROM subtasks s WHERE s.card_id = t.id AND s.done = FALSE) AS open_subtasks"
                    " FROM cards t JOIN columns c ON c.id = t.column_id JOIN boards b ON b.id = t.board_id"
                    " WHERE c.kind = 'in_progress' AND t.deleted_at IS NULL AND t.archived_at IS NULL"
                    " AND t.updated_at IS NOT NULL AND t.updated_at < now() - make_interval(days => %s)"
                    + board_filter
                    + " ORDER BY t.updated_at",
                    stale_params + ([project] if project else []),
                ).fetchall()
            ]
            blocked_params: list[Any] = [project] if project else []
            blocked = []
            for r in con.execute(
                "SELECT t.id, t.title, t.updated_at, t.dependency_ids FROM cards t"
                " JOIN columns c ON c.id = t.column_id JOIN boards b ON b.id = t.board_id"
                " WHERE c.kind = 'blocked' AND t.deleted_at IS NULL AND t.archived_at IS NULL"
                + board_filter
                + " ORDER BY t.updated_at",
                blocked_params,
            ).fetchall():
                item = {
                    k: (_iso(v) if k == "updated_at" else str(v) if k == "id" else v)
                    for k, v in r.items()
                }
                deps = self._parse_dep_ids(item.pop("dependency_ids", None))
                item["open_dependencies"] = self._unfinished_deps_count(con, deps)
                blocked.append(item)
            waiting = []
            for r in con.execute(
                "SELECT t.id, t.title, t.updated_at, t.dependency_ids, c.name AS col_name FROM cards t"
                " JOIN columns c ON c.id = t.column_id JOIN boards b ON b.id = t.board_id"
                " WHERE t.dependency_ids != '[]'::jsonb AND t.deleted_at IS NULL AND t.archived_at IS NULL"
                " AND (c.kind IS NULL OR c.kind != 'done')"
                + board_filter
                + " ORDER BY t.updated_at",
                blocked_params,
            ).fetchall():
                item = {
                    k: (_iso(v) if k == "updated_at" else str(v) if k == "id" else v)
                    for k, v in r.items()
                }
                deps = self._parse_dep_ids(item.pop("dependency_ids", None))
                open_deps = self._unfinished_deps_count(con, deps)
                if open_deps > 0:
                    item["open_dependencies"] = open_deps
                    waiting.append(item)
        return {
            "stale_in_progress": stale,
            "blocked": blocked,
            "waiting": waiting,
            "stale_days": stale_days,
        }

    def list_subtasks(self, task_id: str) -> list[Subtask]:
        with self._conn() as con:
            rows = con.execute(
                "SELECT id, title, done FROM subtasks WHERE card_id = %s ORDER BY position",
                (_uuid(task_id),),
            ).fetchall()
            return [
                Subtask(id=str(r["id"]), title=str(r["title"]), done=bool(r["done"])) for r in rows
            ]

    def update_subtask(self, task_id: str, subtask_title_or_id: str, done: bool) -> bool:
        with self._conn() as con:
            rows = con.execute(
                "SELECT id, title FROM subtasks WHERE card_id = %s", (_uuid(task_id),)
            ).fetchall()
            target = None
            for r in rows:
                if subtask_title_or_id in (str(r["id"]), str(r["title"])):
                    target = str(r["id"])
                    break
            if not target:
                return False
            con.execute("UPDATE subtasks SET done = %s WHERE id = %s", (done, _uuid(target)))
            return True

    def create_subtask(
        self, task_id: str, title: str, subtask_id: str | None = None, legacy_id: str | None = None
    ) -> Subtask:
        sid = subtask_id or str(uuid.uuid4())
        with self._conn() as con:
            pos = con.execute(
                "SELECT COALESCE(MAX(position), -1) AS p FROM subtasks WHERE card_id = %s",
                (_uuid(task_id),),
            ).fetchone()["p"]
            con.execute(
                "INSERT INTO subtasks (id, card_id, title, done, position) VALUES (%s, %s, %s, FALSE, %s)",
                (_uuid(sid), _uuid(task_id), title, int(pos) + 1),
            )
        return Subtask(id=sid, title=title, done=False)

    def list_projects(self) -> list[dict[str, Any]]:
        """Проект в схеме приложения — имя доски; projects-таблицы не существует."""
        with self._conn() as con:
            return [
                {"id": str(r["name"]), "name": str(r["name"])}
                for r in con.execute("SELECT DISTINCT name FROM boards ORDER BY name").fetchall()
            ]

    def list_boards(self, project: str | None = None) -> list[dict[str, Any]]:
        with self._conn() as con:
            if project:
                rows = con.execute(
                    "SELECT id, name, color, position, created_at FROM boards WHERE name = %s",
                    (project,),
                ).fetchall()
            else:
                rows = con.execute(
                    "SELECT id, name, color, position, created_at FROM boards ORDER BY name"
                ).fetchall()
            return [{**r, "id": str(r["id"]), "created_at": _iso(r["created_at"])} for r in rows]

    def update_task_fields(self, task_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        allowed = ("title", "description", "priority")
        clean = {k: str(v) for k, v in patch.items() if k in allowed and v is not None}
        if not clean:
            raise ValueError("Нет полей для обновления (completed_at запрещён напрямую)")
        with self._conn() as con:
            row = con.execute(
                "SELECT id FROM cards WHERE id = %s AND deleted_at IS NULL", (_uuid(task_id),)
            ).fetchone()
            if not row:
                raise ValueError(f"Task {task_id} not found")
            for k, v in clean.items():
                con.execute(f"UPDATE cards SET {k} = %s WHERE id = %s", (v, _uuid(task_id)))
            return {"id": task_id, **clean}

    def move_task_to_board(
        self, task_id: str, project: str, column: str | None = None
    ) -> dict[str, str]:
        project = normalize_board_name(project)
        """Перенос карточки на другую СУЩЕСТВУЮЩУЮ доску (id/подзадачи/описание сохраняются).

        Паритет ChronosTaskStore.move_task_to_board (SQLite): целевая доска обязана
        существовать — перенос не создаёт досок; колонка целевой доски — по kind-роли
        текущей (ADR-0006) либо явная; прямой перенос в Done запрещён — только
        finalize_task. Публикует chronos.card_moved.v1 через outbox.
        """
        if column and TALOS_TO_KIND.get(column, NAME_TO_KIND.get(column)) == "done":
            raise ValueError("Прямой перенос в Done запрещён — используйте finalize_task")
        with self._conn() as con:
            row = con.execute(
                "SELECT t.board_id AS board_id, c.kind AS kind FROM cards t"
                " JOIN columns c ON c.id = t.column_id"
                " WHERE t.id = %s AND t.deleted_at IS NULL AND t.archived_at IS NULL",
                (_uuid(task_id),),
            ).fetchone()
            if not row:
                raise ValueError(f"Task {task_id} not found")
            target = con.execute("SELECT id FROM boards WHERE name = %s", (project,)).fetchone()
            if not target:
                raise ValueError(
                    f"Доска '{project}' не существует: перенос выполняется только между "
                    f"существующими досками ({DOMAIN_BOARDS_HINT})"
                )
            target_id = str(target["id"])
            if str(row["board_id"]) == target_id:
                raise ValueError(f"Задача уже на доске '{project}'")
            kind = str(row["kind"]) if row["kind"] else None
            target_column = column or (KIND_TO_NAME[kind] if kind else "To Do")
            cid = self._column_id(con, target_id, target_column)
            pos = con.execute(
                "SELECT COALESCE(MAX(position), -1) AS p FROM cards WHERE column_id = %s",
                (_uuid(cid),),
            ).fetchone()["p"]
            con.execute(
                "UPDATE cards SET board_id = %s, column_id = %s, position = %s WHERE id = %s",
                (_uuid(target_id), _uuid(cid), int(pos) + 1, _uuid(task_id)),
            )
            self._emit(
                con,
                "chronos.card_moved.v1",
                task_id,
                {
                    "cardId": task_id,
                    "boardId": target_id,
                    "title": "",
                    "aggregateRef": None,
                    "fromKind": kind,
                    "toKind": kind,
                    "actor": "chronos-api",
                },
            )
        return {"id": task_id, "board": project, "column": target_column}

    def delete_board(self, project: str) -> dict[str, Any]:
        """Удаление доски целиком (паритет ChronosTaskStore.delete_board, SQLite).

        cards.board_id в схеме chronos без ON DELETE CASCADE — мягко удалённые
        карточки удаляются явно (subtasks/card_labels каскадные от cards), затем
        колонки и доска. Разрешено только при нуле живых карточек (архив — тоже
        живая история); расформированные доски (DISSOLVED_BOARDS) — штатный путь.
        """
        with self._conn() as con:
            row = con.execute("SELECT id FROM boards WHERE name = %s", (project,)).fetchone()
            if not row:
                raise ValueError(f"Board not found: {project}")
            board_id = str(row["id"])
            live = con.execute(
                "SELECT COUNT(*) AS n FROM cards WHERE board_id = %s AND deleted_at IS NULL",
                (_uuid(board_id),),
            ).fetchone()["n"]
            if live:
                raise ValueError(
                    f"Доска '{project}' содержит {live} живых задач(и): сначала перенесите их "
                    "(move_task_to_board) или удалите"
                )
            con.execute("DELETE FROM cards WHERE board_id = %s", (_uuid(board_id),))
            con.execute("DELETE FROM columns WHERE board_id = %s", (_uuid(board_id),))
            con.execute("DELETE FROM boards WHERE id = %s", (_uuid(board_id),))
        return {"deleted_board": project, "board_id": board_id}

    def search_tasks(self, query: str, limit: int = 10) -> list[dict[str, Any]]:
        with self._conn() as con:
            rows = con.execute(
                "SELECT id, title, description FROM cards"
                " WHERE (title ILIKE %s OR description ILIKE %s)"
                " AND deleted_at IS NULL AND archived_at IS NULL LIMIT %s",
                (f"%{query}%", f"%{query}%", limit),
            ).fetchall()
            return [{**r, "id": str(r["id"])} for r in rows]

    def finalize_task(self, task_id: str, summary: str | None = None, force: bool = False) -> dict:
        with self._conn() as con:
            task = con.execute(
                "SELECT * FROM cards WHERE id = %s AND deleted_at IS NULL", (_uuid(task_id),)
            ).fetchone()
            if not task:
                raise ValueError(f"Task {task_id} not found")
            subs = con.execute(
                "SELECT * FROM subtasks WHERE card_id = %s", (_uuid(task_id),)
            ).fetchall()
            open_subs = [s for s in subs if not s["done"]]
            if open_subs and not force:
                raise ValueError(
                    f"finalize запрещён: {len(open_subs)} незавершённых подзадач (force=false)"
                )
            cid = self._column_id(con, str(task["board_id"]), "Done")
            now = datetime.now(timezone.utc)
            desc = str(task["description"] or "") + (
                f"\n\n## Отчёт\n{summary}\n" if summary else ""
            )
            con.execute(
                "UPDATE cards SET column_id = %s, completed_at = %s, description = %s WHERE id = %s",
                (_uuid(cid), now, desc, _uuid(task_id)),
            )
            promoted = self._promote_unblocked_children(con)
            self._archive_stale_done(con)
            self._emit(
                con,
                "chronos.card_completed.v1",
                task_id,
                {
                    "cardId": task_id,
                    "boardId": str(task["board_id"]),
                    "title": str(task["title"]),
                    "aggregateRef": task.get("aggregate_ref"),
                    "fromKind": None,
                    "toKind": "done",
                    "actor": "chronos-api",
                },
            )
            return {
                "id": task_id,
                "status": "Done",
                "completed_at": _iso(now),
                "force": force,
                "unblocked_children": promoted,
                "unblocked_count": len(promoted),
            }

    # -- проекция ------------------------------------------------------------
    def _to_card(self, con: psycopg.Connection, r: dict[str, Any]) -> TaskCard:
        subs = [
            Subtask(id=str(s["id"]), title=str(s["title"]), done=bool(s["done"]))
            for s in con.execute(
                "SELECT * FROM subtasks WHERE card_id = %s ORDER BY position", (r["id"],)
            ).fetchall()
        ]
        return TaskCard(
            id=str(r["id"]),
            title=str(r["title"]),
            status=str(r["col_name"]),
            description=str(r["description"] or ""),
            subtasks=subs,
            priority=str(r["priority"] or "medium"),
        )

    # -- lock manager (SSOT в БД, ADR-0015) ----------------------------------
    @staticmethod
    def _ensure_locks_table(con: psycopg.Connection) -> None:
        con.execute(
            """
            CREATE TABLE IF NOT EXISTS chronos.locks (
                task_id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                agent TEXT NOT NULL,
                acquired_at DOUBLE PRECISION NOT NULL,
                ttl_expires_at DOUBLE PRECISION NOT NULL,
                mutation_lock INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        con.execute(
            "CREATE INDEX IF NOT EXISTS idx_chronos_locks_session ON chronos.locks(session_id)"
        )

    def acquire_lock(
        self,
        task_id: str,
        session_id: str,
        agent: str = "generic-agent",
        ttl_sec: int = 3600,
        task_meta: dict[str, object] | None = None,
    ) -> tuple[bool, str | None]:
        now = time.time()
        meta_mutation_lock = bool(task_meta and task_meta.get("mutation_lock"))
        with self._conn() as con:
            self._ensure_locks_table(con)
            row = con.execute(
                "SELECT session_id, agent, acquired_at, ttl_expires_at, mutation_lock FROM chronos.locks WHERE task_id = %s",
                (task_id,),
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
                            return False, (
                                f"Задача '{task_id}' под мьютацией (mutation lock) — "
                                f"изменения запрещены до снятия ареста. "
                                f"Аренда у агента '{current_agent}' "
                                f"(сессия '{current_session}'), осталось {mins_left} мин."
                            )
                        return False, (
                            f"Задача '{task_id}' уже залочена агентом '{current_agent}' "
                            f"(сессия '{current_session}'). Осталось аренды: {mins_left} мин."
                        )
                    final_mutation = is_mutation
                else:
                    final_mutation = meta_mutation_lock
            else:
                if meta_mutation_lock:
                    return False, (
                        f"Задача '{task_id}' помечена mutation_lock в meta — "
                        f"захват чужой сессией заблокирован до снятия ареста."
                    )
                final_mutation = False

            expires_at = now + ttl_sec
            con.execute(
                """
                INSERT INTO chronos.locks (task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock)
                VALUES (%s, %s, %s, %s, %s, %s)
                ON CONFLICT (task_id) DO UPDATE SET
                    session_id = EXCLUDED.session_id,
                    agent = EXCLUDED.agent,
                    acquired_at = EXCLUDED.acquired_at,
                    ttl_expires_at = EXCLUDED.ttl_expires_at,
                    mutation_lock = EXCLUDED.mutation_lock
                """,
                (task_id, session_id, agent, now, expires_at, int(final_mutation)),
            )
            return True, None

    def release_lock(self, task_id: str, session_id: str | None = None) -> bool:
        now = time.time()
        with self._conn() as con:
            self._ensure_locks_table(con)
            row = con.execute(
                "SELECT session_id, ttl_expires_at FROM chronos.locks WHERE task_id = %s",
                (task_id,),
            ).fetchone()
            if row is None:
                return True
            if session_id and str(row["session_id"]) != session_id:
                if float(row["ttl_expires_at"]) > now:
                    return False
            con.execute("DELETE FROM chronos.locks WHERE task_id = %s", (task_id,))
            return True

    def get_lock(self, task_id: str) -> Any | None:
        from talos_core.lock_manager import TaskLock
        now = time.time()
        with self._conn() as con:
            self._ensure_locks_table(con)
            row = con.execute(
                "SELECT task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock FROM chronos.locks WHERE task_id = %s",
                (task_id,),
            ).fetchone()
            if row is None:
                return None
            expires_at = float(row["ttl_expires_at"])
            if expires_at <= now:
                return None
            return TaskLock(
                task_id=str(row["task_id"]),
                agent_name=str(row["agent"]),
                session_id=str(row["session_id"]),
                acquired_at=float(row["acquired_at"]),
                expires_at=expires_at,
                mutation_lock=bool(row["mutation_lock"]),
            )

    def get_session_task(self, session_id: str) -> Any | None:
        from talos_core.lock_manager import TaskLock
        now = time.time()
        with self._conn() as con:
            self._ensure_locks_table(con)
            row = con.execute(
                """
                SELECT task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock
                FROM chronos.locks
                WHERE session_id = %s AND ttl_expires_at > %s
                ORDER BY acquired_at DESC
                LIMIT 1
                """,
                (session_id, now),
            ).fetchone()
            if row is None:
                return None
            return TaskLock(
                task_id=str(row["task_id"]),
                agent_name=str(row["agent"]),
                session_id=str(row["session_id"]),
                acquired_at=float(row["acquired_at"]),
                expires_at=float(row["ttl_expires_at"]),
                mutation_lock=bool(row["mutation_lock"]),
            )

    def is_locked(
        self,
        task_id: str,
        session_id: str | None = None,
        task_meta: dict[str, object] | None = None,
    ) -> bool:
        if task_meta and task_meta.get("mutation_lock"):
            return True
        lk = self.get_lock(task_id)
        if not lk:
            return False
        if session_id and lk.session_id == session_id:
            return False
        return True

    def set_mutation_lock(
        self, task_id: str, session_id: str, enabled: bool = True, ttl_sec: int = 3600
    ) -> tuple[bool, str | None]:
        now = time.time()
        with self._conn() as con:
            self._ensure_locks_table(con)
            row = con.execute(
                "SELECT session_id, agent, acquired_at, ttl_expires_at, mutation_lock FROM chronos.locks WHERE task_id = %s",
                (task_id,),
            ).fetchone()
            if row is not None and float(row["ttl_expires_at"]) > now:
                current_session = str(row["session_id"])
                if current_session != session_id:
                    return False, (
                        f"Мьютация-арест задачи '{task_id}' может менять только "
                        f"владелец lease (сессия '{current_session}')."
                    )
                con.execute(
                    "UPDATE chronos.locks SET mutation_lock = %s WHERE task_id = %s",
                    (int(enabled), task_id),
                )
                return True, None
            if not enabled:
                return True, None
            expires_at = now + ttl_sec
            con.execute(
                """
                INSERT INTO chronos.locks (task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock)
                VALUES (%s, %s, %s, %s, %s, %s)
                ON CONFLICT (task_id) DO UPDATE SET
                    session_id = EXCLUDED.session_id,
                    agent = EXCLUDED.agent,
                    acquired_at = EXCLUDED.acquired_at,
                    ttl_expires_at = EXCLUDED.ttl_expires_at,
                    mutation_lock = EXCLUDED.mutation_lock
                """,
                (task_id, session_id, "mutation-lock", now, expires_at, 1),
            )
            return True, None

    def list_active_locks(self) -> dict[str, Any]:
        from talos_core.lock_manager import TaskLock
        now = time.time()
        with self._conn() as con:
            self._ensure_locks_table(con)
            rows = con.execute(
                """
                SELECT task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock
                FROM chronos.locks
                WHERE ttl_expires_at > %s
                """,
                (now,),
            ).fetchall()
            res: dict[str, TaskLock] = {}
            for row in rows:
                lk = TaskLock(
                    task_id=str(row["task_id"]),
                    agent_name=str(row["agent"]),
                    session_id=str(row["session_id"]),
                    acquired_at=float(row["acquired_at"]),
                    expires_at=float(row["ttl_expires_at"]),
                    mutation_lock=bool(row["mutation_lock"]),
                )
                res[lk.task_id] = lk
            return res
