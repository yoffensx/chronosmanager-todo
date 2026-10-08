"""Chronos SQLite store — схема приложения chronosmanager (SSOT: packages/db-schema/migrations).

Единственный SSOT схемы — каталог миграций chronosmanager (правила: packages/db-schema/README.md).
Резолвер: env CHRONOS_MIGRATIONS_DIR → repo-relative packages/db-schema/migrations
(монорепо ADR-0008). Вшитой копии больше нет: схема одна, раннеры Rust/Node/Python
читают один каталог. Python применяет миграции в таблицу schema_migrations — ту же,
что и Electron-раннер; Tauri ведёт отдельную _sqlx_migrations, сходимость обеспечивает
идемпотентность IF NOT EXISTS. STRICT-таблицы: projects/revision/audit из schema-v1
не существуют; legacy-v1 БД при открытии отклоняются (ниже).
"""

from __future__ import annotations

import json
import os
import sqlite3
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from chronos_store.entities import BaseTaskStore, Subtask, TaskCard


def _manifest_migrations() -> tuple[tuple[int, str, str], ...]:
    """SSOT-реестр миграций: packages/db-schema/manifest.json (ADR-0008/0012).

    Реестр (version/file/description/sha384) — единый для всех раннеров;
    дублирующие кортежи в раннерах запрещены (ADR-0012 §6).
    """
    env = os.environ.get("CHRONOS_MIGRATIONS_DIR")
    base = Path(env) if env else Path(__file__).resolve().parents[2] / "db-schema"
    mf = base / "manifest.json"
    if not mf.is_file():
        raise RuntimeError(f"manifest.json не найден: {mf} (SSOT миграций, ADR-0012)")
    data = json.loads(mf.read_text(encoding="utf-8"))
    return tuple((int(m["version"]), m["file"], m["description"]) for m in data["migrations"])


MIGRATIONS: tuple[tuple[int, str, str], ...] = _manifest_migrations()

SCHEMA_MIGRATIONS_DDL = (
    "CREATE TABLE IF NOT EXISTS schema_migrations ("
    "version INTEGER PRIMARY KEY, "
    "description TEXT NOT NULL, "
    "applied_at TEXT NOT NULL DEFAULT (datetime('now')))"
)


def _canonical_migrations_dir() -> Path | None:
    """SSOT-каталог миграций: env-override, затем repo-relative packages/db-schema."""
    env = os.environ.get("CHRONOS_MIGRATIONS_DIR")
    if env:
        cand = Path(env)
        if (cand / MIGRATIONS[0][1]).is_file():
            return cand
        return None
    # packages/chronos-store/chronos_store/chronos_sqlite.py → parents[2] = packages/
    cand = Path(__file__).resolve().parents[2] / "db-schema" / "migrations"
    if (cand / MIGRATIONS[0][1]).is_file():
        return cand
    return None


def _migration_sql(version: int, fname: str) -> str:
    canon = _canonical_migrations_dir()
    if canon is not None:
        return (canon / fname).read_text(encoding="utf-8")
    raise RuntimeError(
        "Каталог миграций chronos не найден: ожидается packages/db-schema/migrations "
        "в корне монорепо или CHRONOS_MIGRATIONS_DIR (ADR-0008). Вшитой копии больше нет."
    )


def default_chronos_db_path() -> Path | None:
    """Живая БД приложения Chronos (первый существующий кандидат; None — создать первый)."""
    home = Path.home()
    candidates = []
    appdata = os.environ.get("APPDATA")
    if appdata:
        candidates.append(Path(appdata) / "com.kanbantodo.app" / "todo.db")
        candidates.append(Path(appdata) / "chronosmanager" / "todo.db")
    candidates += [
        home / ".config" / "com.kanbantodo.app" / "todo.db",
        home / ".config" / "chronosmanager" / "todo.db",
        home / ".local" / "share" / "com.kanbantodo.app" / "todo.db",
        home / ".local" / "share" / "com.chronosmanager.todo" / "todo.db",
        home / "Library" / "Application Support" / "com.kanbantodo.app" / "todo.db",
        home / "Library" / "Application Support" / "chronosmanager" / "todo.db",
        home / "Library" / "Application Support" / "com.chronosmanager.todo" / "todo.db",
    ]
    for c in candidates:
        if c.is_file():
            return c
    return candidates[0] if candidates else None


# Семантические роли колонок канбана (ADR-0006, модель Hermes): статус задачи = kind
# колонки, имя колонки — отображаемое (локализуемое). Резолв — по kind, fallback по имени.
# Жизненный цикл: To Do (ожидание родителей) → Ready (очередь диспетчера) →
# In Progress (running) → Done; Blocked — hold сильнее fan-in.
CHRONOS_KINDS = ("todo", "ready", "in_progress", "blocked", "done")
KIND_TO_NAME = {
    "todo": "To Do",
    "ready": "Ready",
    "in_progress": "In Progress",
    "blocked": "Blocked",
    "done": "Done",
}
NAME_TO_KIND = {v: k for k, v in KIND_TO_NAME.items()}

# Авто-архив: сколько последних завершённых задач на каждую доску остаётся
# видимыми; остальные Done получают archived_at и исчезают из list_tasks/
# search_tasks (контекст ИИ не замусоривается историей). Константа синхронна
# с gui/shared/lib/archive.ts приложения Chronos (DONE_KEEP_VISIBLE): обе
# стороны пишут один SSOT — todo.db. Восстановление — через GUI («Архив»).
DONE_KEEP_VISIBLE = 10

# SSOT: Канонические доменные доски платформы Aegis
CANONICAL_BOARDS: frozenset[str] = frozenset(
    {
        "ops-meta",
        "talos",
        "athena-brain",
        "argus-bot",
        "mirage-spoofing-system",
        "netfp",
        "behemoth-pentest",
        "sybil-recon",
        "patched-chromium",
        "aegis-harness",
        "talos-supervisor",
        "chronosmanager-todo",
        "metis-notes-keeper",
        "poe-bot",
    }
)

# Таблица синонимов / устаревших имен (Auto-Normalize):
# При обращении к устаревшему имени стор прозрачно нормализует его в каноническую доску.
BOARD_ALIASES: dict[str, str] = {
    "talos-orchestrator": "talos",
    "aegis-platform": "ops-meta",
}

# Расформированные доски: автосоздание запрещено
DISSOLVED_BOARDS: frozenset[str] = frozenset({"aegis-platform", "talos-orchestrator"})


def normalize_board_name(name: str) -> str:
    """Нормализует имя доски через BOARD_ALIASES."""
    return BOARD_ALIASES.get(name, name)


DOMAIN_BOARDS_HINT = ", ".join(sorted(CANONICAL_BOARDS))

# Проекция статусов раннера (включая legacy markdown-канбан TALOS) на kind-роли.
# Blocked — полноправное состояние жизненного цикла, больше не схлопывается в In Progress.
TALOS_TO_KIND = {
    "Triage": "todo",
    "Todo": "todo",
    "To Do": "todo",
    "Ready": "ready",
    "In Progress": "in_progress",
    "Review": "in_progress",
    "Blocked": "blocked",
    "Done": "done",
}


def _now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


class ChronosTaskStore(BaseTaskStore):
    def __init__(self, db_path: str | Path):
        self.path = Path(db_path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        try:
            with self._conn() as con:
                self._reject_legacy_v1(con)
                self._ensure_legacy_columns(con)
                self._apply_migrations(con)
                self._ensure_agent_columns(con)
                self._normalize_lifecycle_placement()
                self._archive_stale_done_sweep()
        except sqlite3.DatabaseError as e:
            raise SystemExit(
                f"CHRONOS повреждён ({self.path}): {e}. Стоп + диагностика, сброс запрещён."
            ) from e

    @contextmanager
    def _conn(self) -> Iterator[sqlite3.Connection]:
        con = sqlite3.connect(str(self.path))
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA foreign_keys = ON")
        try:
            with con:
                yield con  # commit при успехе, rollback при исключении
        finally:
            con.close()

    # -- миграции и guards --------------------------------------------------
    @staticmethod
    def _has_table(con: sqlite3.Connection, name: str) -> bool:
        return (
            con.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (name,)
            ).fetchone()
            is not None
        )

    def _reject_legacy_v1(self, con: sqlite3.Connection) -> None:
        """Agent-schema v1 (projects + tasks без position) не открывается: только миграция."""
        if self._has_table(con, "tasks") and self._has_table(con, "projects"):
            task_cols = {str(r[1]) for r in con.execute("PRAGMA table_info(tasks)")}
            if "position" not in task_cols:
                raise SystemExit(
                    "CHRONOS — legacy schema-v1 (таблица projects, tasks без position): "
                    "мигрируй ops-meta/scripts/db/chronos-migration/run.py --cmd agent-v1-to-app "
                    "или задай CHRONOS_DB_PATH на todo.db."
                )
        # Иначе projects — vestigial-таблица домиграционного todo.db: это живая схема приложения.

    @staticmethod
    def _ensure_legacy_columns(con: sqlite3.Connection) -> None:
        """Legacy-шим Electron-раннера (ensureLegacyColumns): домиграционные БД без updated_at.

        Без него CREATE TRIGGER из миграций 1/4/5 ссылается на несуществующую колонку.
        """
        legacy = (
            ("boards", "created_at"),
            ("tasks", "created_at"),
            ("calendars", None),
            ("templates", "created_at"),
        )
        for table, backfill_from in legacy:
            if not ChronosTaskStore._has_table(con, table):
                continue
            cols = {str(r[1]) for r in con.execute(f"PRAGMA table_info({table})")}
            if "updated_at" in cols:
                continue
            con.execute(f"ALTER TABLE {table} ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''")
            if backfill_from and backfill_from in cols:
                con.execute(f"UPDATE {table} SET updated_at = {backfill_from}")
            con.commit()

    def _apply_migrations(self, con: sqlite3.Connection) -> None:
        con.execute(SCHEMA_MIGRATIONS_DDL)
        con.commit()
        applied = {int(r["version"]) for r in con.execute("SELECT version FROM schema_migrations")}
        applied |= self._adopt_runner_parity(con, applied)
        for version, fname, desc in MIGRATIONS:
            if version in applied:
                continue
            sql = _migration_sql(version, fname)
            script = (
                "BEGIN IMMEDIATE;\n"
                + sql
                + f"\nINSERT INTO schema_migrations (version, description) VALUES ({version}, '{desc}');\nCOMMIT;"
            )
            try:
                con.executescript(script)
            except sqlite3.DatabaseError:
                con.rollback()
                raise RuntimeError(f"migration {version} ({fname}) failed") from None
        self._ensure_locks_table(con)

    @staticmethod
    def _ensure_locks_table(con: sqlite3.Connection) -> None:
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
        con.execute("CREATE INDEX IF NOT EXISTS idx_locks_session ON locks(session_id)")

    @staticmethod
    def _adopt_runner_parity(con: sqlite3.Connection, applied: set[int]) -> set[int]:
        """Адопция версий, применённых другим раннером той же схемы (_sqlx_migrations).

        Содержимое схемы — SSOT packages/db-schema/migrations (manifest.json),
        но живую БД двигает и десктоп-раннер (sqlx), ведущий собственный журнал
        _sqlx_migrations. Без сверки Python-стор повторно исполняет уже
        применённые аддитивные ALTER (SQLite не умеет ADD COLUMN IF NOT EXISTS)
        и падает на duplicate column. Версия записывается в schema_migrations
        только если реально присутствует в журнале второго раннера; описание
        берётся из manifest, для версий вне manifest — маркерная запись.
        """
        if not ChronosTaskStore._has_table(con, "_sqlx_migrations"):
            return set()
        runner_versions = {
            int(r["version"])
            for r in con.execute("SELECT version FROM _sqlx_migrations")
            if r["version"] is not None
        }
        adopt = runner_versions - applied
        known_desc = {version: desc for version, _fname, desc in MIGRATIONS}
        for version in sorted(adopt):
            desc = known_desc.get(version, f"applied by desktop runner (sqlx) — parity {version}")
            con.execute(
                "INSERT INTO schema_migrations (version, description) VALUES (?, ?)",
                (version, desc),
            )
        if adopt:
            con.commit()
        return adopt

    @staticmethod
    def _ensure_agent_columns(con: sqlite3.Connection) -> None:
        """Паритет аддитивного шима GUI (ensureAdditiveColumns): wip_limit/dependency_ids.

        В миграцию не выражаются: живые БД уже получили их шимом, а ALTER TABLE
        ADD COLUMN в SQLite не умеет IF NOT EXISTS (database/README.md, ADR-0006).
        PRAGMA-guard вместо глотания ошибок: любой иной сбой — реальная проблема схемы.
        """
        additive = (("columns", "wip_limit", "INTEGER"), ("tasks", "dependency_ids", "TEXT"))
        for table, col, decl in additive:
            if not ChronosTaskStore._has_table(con, table):
                continue
            cols = {str(r[1]) for r in con.execute(f"PRAGMA table_info({table})")}
            if col not in cols:
                con.execute(f"ALTER TABLE {table} ADD COLUMN {col} {decl}")
                con.commit()

    # -- авто-архив ----------------------------------------------------------
    def _archive_stale_done(self, con: sqlite3.Connection) -> None:
        """Свернуть Done до окна видимости: сверх последних DONE_KEEP_VISIBLE
        на каждую доску (по completed_at, новейшие остаются) задачи получают
        archived_at. Архивируются только завершённые (completed_at IS NOT NULL),
        не удалённые и ещё не архивные задачи в done-kind колонках. Родители в
        архиве считаются удовлетворёнными (_unfinished_deps_count) — fan-in
        архив не ломает; восстановление только через GUI Chronos («Архив»).
        """
        con.execute(
            """
            WITH done_ranked AS (
                SELECT t.id, ROW_NUMBER() OVER (
                    PARTITION BY t.board_id
                    ORDER BY t.completed_at DESC, t.created_at DESC
                ) AS rn
                FROM tasks t JOIN columns c ON c.id = t.column_id
                WHERE c.kind = 'done' AND t.deleted_at IS NULL
                  AND t.archived_at IS NULL AND t.completed_at IS NOT NULL
            )
            UPDATE tasks SET archived_at = ?
            WHERE id IN (SELECT id FROM done_ranked WHERE rn > ?)
            """,
            (_now(), DONE_KEEP_VISIBLE),
        )

    def _archive_stale_done_sweep(self) -> None:
        """Свип при открытии БД: legacy-завал Done сворачивается без ожидания финалайза."""
        with self._conn() as con:
            self._archive_stale_done(con)

    # -- bootstrap ---------------------------------------------------------
    def _ensure_board(self, con: sqlite3.Connection, project: str) -> str:
        project = normalize_board_name(project)
        if project in DISSOLVED_BOARDS and project not in CANONICAL_BOARDS:
            raise ValueError(
                f"Доска '{project}' расформирована: карточки ведутся на доменных досках "
                f"({DOMAIN_BOARDS_HINT}). Укажите существующую доску; автосоздание "
                "расформированной доски запрещено."
            )
        row = con.execute(
            "SELECT id FROM boards WHERE name = ? AND archived_at IS NULL ORDER BY position LIMIT 1",
            (project,),
        ).fetchone()
        if row:
            board_id = str(row["id"])
        else:
            # Защита от опечаток агента: если в БД уже есть активные доски,
            # разрешаем автосоздание только канонических доменных досок платформы.
            # Нераспознанное имя → ValueError со списком существующих досок.
            existing = con.execute(
                "SELECT name FROM boards WHERE archived_at IS NULL ORDER BY name"
            ).fetchall()
            if existing and project not in CANONICAL_BOARDS:
                names = ", ".join(str(r["name"]) for r in existing)
                raise ValueError(
                    f"Доска '{project}' не существует и не входит в канонический список платформы. "
                    f"Активные доски: [{names}]. "
                    "Укажите одну из них в поле project, или создайте доску в GUI ChronosManager."
                )
            board_id = str(uuid.uuid4())
            pos = con.execute(
                "SELECT COALESCE(MAX(position), -1) AS p FROM boards WHERE archived_at IS NULL"
            ).fetchone()["p"]
            con.execute(
                "INSERT INTO boards (id, name, color, position, created_at) VALUES (?, ?, ?, ?, ?)",
                (board_id, project, "#4f46e5", int(pos) + 1, _now()),
            )
        for kind in CHRONOS_KINDS:
            exists = con.execute(
                "SELECT 1 FROM columns WHERE board_id = ? AND kind = ?", (board_id, kind)
            ).fetchone()
            if exists:
                continue
            pos = con.execute(
                "SELECT COALESCE(MAX(position), -1) AS p FROM columns WHERE board_id = ?",
                (board_id,),
            ).fetchone()["p"]
            con.execute(
                "INSERT INTO columns (id, board_id, name, position, kind) VALUES (?, ?, ?, ?, ?)",
                (str(uuid.uuid4()), board_id, KIND_TO_NAME[kind], int(pos) + 1, kind),
            )
        con.commit()
        return board_id

    def _column_id(self, con: sqlite3.Connection, board_id: str, column: str) -> str:
        """Резолв колонки: kind-роль (ADR-0006), затем имя (custom-колонки, БД до 0006)."""
        kind = TALOS_TO_KIND.get(column, NAME_TO_KIND.get(column))
        if kind is not None:
            row = con.execute(
                "SELECT id FROM columns WHERE board_id = ? AND kind = ? ORDER BY position LIMIT 1",
                (board_id, kind),
            ).fetchone()
            if row:
                return str(row["id"])
        row = con.execute(
            "SELECT id FROM columns WHERE board_id = ? AND name = ?", (board_id, column)
        ).fetchone()
        if not row:
            raise ValueError(f"Unknown column: {column}")
        return str(row["id"])

    # -- зависимости и fan-in (ADR-0006, модель Hermes: todo→ready→running→done) ---
    @staticmethod
    def _parse_dep_ids(raw: str | None) -> list[str]:
        if not raw:
            return []
        try:
            data = json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            return []
        return [str(d) for d in data if isinstance(d, str)] if isinstance(data, list) else []

    def _validate_dependencies(
        self, con: sqlite3.Connection, refs: list[str], self_id: str
    ) -> list[str]:
        """Резолв ссылок (id или заголовок) и проверка графа: существование, само-ссылка, циклы.

        Неизвестная ссылка — ошибка создания: задача не вводится с потерянной
        зависимостью (иначе она «пропала бы» — ждала бы несуществующего родителя).
        """
        resolved: list[str] = []
        for ref in refs:
            if ref == self_id:
                # Новая задача ещё не в БД — само-ссылку ловим до поиска.
                raise ValueError("Задача не может зависеть от самой себя")
            row = con.execute(
                "SELECT id FROM tasks WHERE (id = ? OR title = ?) AND deleted_at IS NULL",
                (ref, ref),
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
            row = con.execute("SELECT dependency_ids FROM tasks WHERE id = ?", (cur,)).fetchone()
            stack.extend(self._parse_dep_ids(row["dependency_ids"] if row else None))
        return resolved

    def _unfinished_deps_count(self, con: sqlite3.Connection, dep_ids: list[str]) -> int:
        """Незакрытые родители: живые (не удалены/не архивны) и не в done-колонке.

        Удалённые/архивные/несуществующие родители считаются удовлетворёнными:
        задача не должна ждать вечно («не пропадает»).
        """
        if not dep_ids:
            return 0
        placeholders = ",".join("?" for _ in dep_ids)
        row = con.execute(
            "SELECT COUNT(*) AS n FROM tasks t JOIN columns c ON c.id = t.column_id"
            f" WHERE t.id IN ({placeholders}) AND t.deleted_at IS NULL AND t.archived_at IS NULL"
            " AND (c.kind IS NULL OR c.kind != 'done')",
            dep_ids,
        ).fetchone()
        return int(row["n"])

    def _promote_unblocked_children(self, con: sqlite3.Connection) -> list[dict[str, str]]:
        """Fan-in (модель Hermes): задачи, у которых закрылись все родители, → Ready.

        Промоушен касается только задач с dependency_ids в To Do (ожидание) или
        Blocked (артефакт авто-блока до миграции 0007): задача без зависимостей и
        hold с меткой «## Blocked» fan-in не трогает. Вызывается в транзакции
        перевода в Done; диспетчер затем атомарно забирает задачу из Ready.
        Возвращает список промоутнутых задач (id, title) — источник fan-in alert.
        """
        rows = con.execute(
            "SELECT t.id, t.title, t.board_id, t.dependency_ids, t.description FROM tasks t"
            " JOIN columns c ON c.id = t.column_id"
            " WHERE c.kind IN ('todo', 'blocked') AND t.deleted_at IS NULL AND t.archived_at IS NULL"
        ).fetchall()
        promoted: list[dict[str, str]] = []
        for r in rows:
            deps = self._parse_dep_ids(r["dependency_ids"])
            if not deps or self._unfinished_deps_count(con, deps) > 0:
                continue
            if "## Blocked" in str(r["description"] or ""):
                continue
            cid = self._column_id(con, str(r["board_id"]), "Ready")
            con.execute("UPDATE tasks SET column_id = ? WHERE id = ?", (cid, str(r["id"])))
            promoted.append({"id": str(r["id"]), "title": str(r["title"])})
        return promoted

    def _normalize_lifecycle_placement(self) -> None:
        """Нормализация размещений под модель Hermes (ADR-0006, миграция 0007).

        SQL-миграция сеет только колонку Ready; расстановка задач определяется
        фактами dependency_ids (JSON), поэтому выполняется здесь, при открытии
        БД store-ом (диспетчерским слоем):
        - Blocked-задачи с dependency_ids без метки «## Blocked» — артефакт
          авто-блока до 0007: с незакрытыми родителями → To Do (ожидание),
          с закрытыми → Ready;
        - задачи To Do с dependency_ids и закрытыми родителями → Ready
          (fan-in догоняет ручные переносы).
        Задачи без dependency_ids (бэклог To Do, hold Blocked) не трогаются.
        Идемпотентно: повторный запуск — no-op.
        """
        with self._conn() as con:
            rows = con.execute(
                "SELECT t.id, t.board_id, c.kind AS col_kind, t.dependency_ids, t.description"
                " FROM tasks t JOIN columns c ON c.id = t.column_id"
                " WHERE c.kind IN ('todo', 'blocked') AND t.deleted_at IS NULL AND t.archived_at IS NULL"
            ).fetchall()
            for r in rows:
                deps = self._parse_dep_ids(r["dependency_ids"])
                if not deps or "## Blocked" in str(r["description"] or ""):
                    continue
                target = "todo" if self._unfinished_deps_count(con, deps) > 0 else "ready"
                if str(r["col_kind"]) == target:
                    continue
                cid = self._column_id(con, str(r["board_id"]), KIND_TO_NAME[target])
                con.execute("UPDATE tasks SET column_id = ? WHERE id = ?", (cid, str(r["id"])))
            con.commit()

    # -- BaseTaskStore -----------------------------------------------------
    def create_task(
        self,
        project: str,
        title: str,
        column: str = "Ready",
        description: str = "",
        priority: str = "medium",
        task_id: str | None = None,
        dependency_ids: list[str] | None = None,
    ) -> TaskCard:
        """Создание задачи; dependency_ids — ссылки (id или заголовок) на родителей.

        Модель Hermes (ADR-0006): задача с незакрытыми родителями попадает в To Do
        (ожидание fan-in) независимо от запрошенной колонки; при закрытии последнего
        родителя автоматически уходит в Ready — очередь, из которой диспетчер
        атомарно забирает задачи. Задача без незакрытых родителей («родителей нет
        изначально либо все перешли в done») создаётся в запрошенной колонке,
        по умолчанию Ready.
        """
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
            pos = con.execute(
                "SELECT COALESCE(MAX(position), -1) AS p FROM tasks WHERE column_id = ?", (cid,)
            ).fetchone()["p"]
            con.execute(
                "INSERT INTO tasks (id, board_id, column_id, title, description, priority, position,"
                " created_at, dependency_ids) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    tid,
                    board_id,
                    cid,
                    title,
                    description,
                    priority,
                    int(pos) + 1,
                    _now(),
                    json.dumps(deps, ensure_ascii=False) if deps else None,
                ),
            )
            con.commit()
        card = self.get_task(tid)
        assert card is not None
        return card

    def list_tasks(self, status: str | None = None, project: str | None = None) -> list[TaskCard]:
        with self._conn() as con:
            where = "WHERE t.deleted_at IS NULL AND t.archived_at IS NULL AND b.archived_at IS NULL"
            params: list[str] = []
            if status:
                # Резолв статуса: kind-роль, каноническое имя или legacy-алиас (ADR-0006).
                kind = (
                    status
                    if status in CHRONOS_KINDS
                    else TALOS_TO_KIND.get(status, NAME_TO_KIND.get(status))
                )
                if kind is not None:
                    where += " AND c.kind = ?"
                    params.append(kind)
                else:
                    where += " AND c.name = ?"
                    params.append(status)
            if project:
                norm = normalize_board_name(project)
                where += " AND b.name = ?"
                params.append(norm)
            # Новейшая первой: активная задача = последняя взятая в работу (синхронно с plan-keeper).
            rows = con.execute(
                "SELECT t.*, c.name AS col_name, b.name AS board_name"
                " FROM tasks t"
                " JOIN columns c ON c.id = t.column_id"
                " JOIN boards b ON b.id = t.board_id"
                f" {where} ORDER BY t.created_at DESC",
                params,
            ).fetchall()
            return [self._to_card(con, r) for r in rows]

    def get_task(self, task_id: str) -> TaskCard | None:
        with self._conn() as con:
            r = con.execute(
                "SELECT t.*, c.name AS col_name, b.name AS board_name"
                " FROM tasks t"
                " JOIN columns c ON c.id = t.column_id"
                " JOIN boards b ON b.id = t.board_id"
                " WHERE (t.id = ? OR t.title = ?) AND t.deleted_at IS NULL AND t.archived_at IS NULL",
                (task_id, task_id),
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
        """Кандидаты диспетчера: очередь Ready + зрелые To Do + In Progress.

        Диспетчер атомарно забирает задачи из Ready (модель Hermes todo→ready→
        running→done), но контракт не доверяет колонке (Zero-Trust): фильтр по
        факту dependency_ids — задача с незакрытыми родителями не выдаётся, где
        бы она ни лежала. To Do с закрытыми deps (ручной перенос, legacy-БД)
        остаётся видимым — размещение самоисцеляется при захвате (промоция в
        In Progress) либо нормализацией при следующем открытии БД.
        """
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
                    "SELECT dependency_ids FROM tasks WHERE id = ?", (card.id,)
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
                "SELECT board_id FROM tasks WHERE id = ? AND deleted_at IS NULL", (task_id,)
            ).fetchone()
            if not row:
                return False
            cid = self._column_id(con, str(row["board_id"]), new_status)
            # Выход из Done сбрасывает completed_at: переоткрытая задача не «выглядит завершённой».
            kind = TALOS_TO_KIND.get(new_status, NAME_TO_KIND.get(new_status))
            con.execute(
                "UPDATE tasks SET column_id = ?, completed_at = ? WHERE id = ?",
                (cid, _now() if kind == "done" else None, task_id),
            )
            if kind == "done":
                self._promote_unblocked_children(con)
                self._archive_stale_done(con)  # Done не должен расти без окна видимости
            con.commit()
            return True

    def block_task(self, task_id: str, reason: str | None = None) -> bool:
        """Перевод задачи в Blocked с фиксацией причины (ADR-0006)."""
        with self._conn() as con:
            row = con.execute(
                "SELECT board_id, description FROM tasks WHERE id = ? AND deleted_at IS NULL",
                (task_id,),
            ).fetchone()
            if not row:
                return False
            cid = self._column_id(con, str(row["board_id"]), "Blocked")
            desc = str(row["description"] or "")
            if reason and f"## Blocked\n{reason}" not in desc:
                desc = (desc + f"\n\n## Blocked\n{reason}\n").strip()
            con.execute(
                "UPDATE tasks SET column_id = ?, description = ? WHERE id = ?", (cid, desc, task_id)
            )
            con.commit()
            return True

    def unblock_task(self, task_id: str) -> bool:
        """Возврат задачи из Blocked в In Progress."""
        return self.set_task_status(task_id, "In Progress")

    def audit_tasks(self, stale_days: int = 7, project: str | None = None) -> dict[str, Any]:
        """Застрявшие задачи: stale In Progress (updated_at старше N дней) + Blocked (ADR-0006)."""
        board_filter = " AND b.name = ?" if project else ""
        params: tuple = (f"-{stale_days} days", project) if project else (f"-{stale_days} days",)
        with self._conn() as con:
            stale = [
                dict(r)
                for r in con.execute(
                    "SELECT t.id, t.title, t.updated_at,"
                    " (SELECT COUNT(*) FROM subtasks s WHERE s.task_id = t.id AND s.done = 0) AS open_subtasks"
                    " FROM tasks t JOIN columns c ON c.id = t.column_id JOIN boards b ON b.id = t.board_id"
                    " WHERE c.kind = 'in_progress' AND t.deleted_at IS NULL AND t.archived_at IS NULL"
                    " AND b.archived_at IS NULL"
                    " AND t.updated_at IS NOT NULL AND t.updated_at != ''"
                    " AND t.updated_at < datetime('now', ?)"
                    + board_filter
                    + " ORDER BY t.updated_at",
                    params,
                )
            ]
            blocked_params: tuple = (project,) if project else ()
            blocked = []
            for r in con.execute(
                "SELECT t.id, t.title, t.updated_at, t.dependency_ids FROM tasks t"
                " JOIN columns c ON c.id = t.column_id JOIN boards b ON b.id = t.board_id"
                " WHERE c.kind = 'blocked' AND t.deleted_at IS NULL AND t.archived_at IS NULL"
                " AND b.archived_at IS NULL" + board_filter + " ORDER BY t.updated_at",
                blocked_params,
            ):
                item = dict(r)
                deps = self._parse_dep_ids(item.pop("dependency_ids", None))
                item["open_dependencies"] = self._unfinished_deps_count(con, deps)
                blocked.append(item)
            # Модель Hermes: ожидающие родители живут в To Do (не в Blocked) —
            # аудит видит их по факту dependency_ids, независимо от колонки.
            waiting = []
            for r in con.execute(
                "SELECT t.id, t.title, t.updated_at, t.dependency_ids, c.name AS col_name FROM tasks t"
                " JOIN columns c ON c.id = t.column_id JOIN boards b ON b.id = t.board_id"
                " WHERE t.dependency_ids IS NOT NULL AND t.deleted_at IS NULL AND t.archived_at IS NULL"
                " AND (c.kind IS NULL OR c.kind != 'done')"
                + board_filter
                + " ORDER BY t.updated_at",
                blocked_params,
            ):
                item = dict(r)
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
                "SELECT id, title, done FROM subtasks WHERE task_id = ? ORDER BY position",
                (task_id,),
            ).fetchall()
            return [
                Subtask(id=str(r["id"]), title=str(r["title"]), done=bool(r["done"])) for r in rows
            ]

    def update_subtask(self, task_id: str, subtask_title_or_id: str, done: bool) -> bool:
        with self._conn() as con:
            rows = con.execute(
                "SELECT id, title FROM subtasks WHERE task_id = ?", (task_id,)
            ).fetchall()
            target = None
            for r in rows:
                if subtask_title_or_id in (str(r["id"]), str(r["title"])):
                    target = str(r["id"])
                    break
            if not target:
                return False
            con.execute("UPDATE subtasks SET done = ? WHERE id = ?", (1 if done else 0, target))
            con.commit()
            return True

    def create_subtask(
        self, task_id: str, title: str, subtask_id: str | None = None, legacy_id: str | None = None
    ) -> Subtask:
        sid = subtask_id or str(uuid.uuid4())
        with self._conn() as con:
            pos = con.execute(
                "SELECT COALESCE(MAX(position), -1) AS p FROM subtasks WHERE task_id = ?",
                (task_id,),
            ).fetchone()["p"]
            con.execute(
                "INSERT INTO subtasks (id, task_id, title, done, position) VALUES (?, ?, ?, 0, ?)",
                (sid, task_id, title, int(pos) + 1),
            )
            con.commit()
        return Subtask(id=sid, title=title, done=False)

    # -- read/patch API для транспортов (MCP/CLI без raw SQL) ---------------
    def list_projects(self) -> list[dict[str, Any]]:
        """Проект в схеме приложения — имя доски; projects-таблицы не существует."""
        with self._conn() as con:
            return [
                {"id": str(r["name"]), "name": str(r["name"])}
                for r in con.execute(
                    "SELECT DISTINCT name FROM boards WHERE archived_at IS NULL ORDER BY name"
                )
            ]

    def list_boards(self, project: str | None = None) -> list[dict[str, Any]]:
        with self._conn() as con:
            if project:
                rows = con.execute(
                    "SELECT id, name, color, position, created_at, is_active FROM boards"
                    " WHERE name = ? AND archived_at IS NULL ORDER BY position",
                    (project,),
                ).fetchall()
            else:
                rows = con.execute(
                    "SELECT id, name, color, position, created_at, is_active FROM boards"
                    " WHERE archived_at IS NULL ORDER BY name"
                ).fetchall()
            return [dict(r) for r in rows]

    def get_active_board(self) -> dict[str, Any] | None:
        """Возвращает текущую активную рабочую доску (is_active = 1)."""
        with self._conn() as con:
            row = con.execute(
                "SELECT id, name, color, position, created_at, is_active FROM boards"
                " WHERE is_active = 1 AND archived_at IS NULL LIMIT 1"
            ).fetchone()
            return dict(row) if row else None

    def set_active_board(self, project_or_id: str) -> dict[str, Any]:
        """Устанавливает доску как активную рабочую (сбрасывая флаг у остальных)."""
        project = normalize_board_name(project_or_id)
        with self._conn() as con:
            row = con.execute(
                "SELECT id, name FROM boards WHERE (id = ? OR name = ?) AND archived_at IS NULL LIMIT 1",
                (project, project),
            ).fetchone()
            if not row:
                raise ValueError(f"Доска '{project}' не найдена или заархивирована")
            board_id = str(row["id"])
            board_name = str(row["name"])
            con.execute("UPDATE boards SET is_active = 0 WHERE is_active = 1")
            con.execute("UPDATE boards SET is_active = 1 WHERE id = ?", (board_id,))
            con.commit()
            return {"id": board_id, "name": board_name, "is_active": 1}

    def update_task_fields(self, task_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        allowed = ("title", "description", "priority")
        clean = {k: str(v) for k, v in patch.items() if k in allowed and v is not None}
        if not clean:
            raise ValueError("Нет полей для обновления (completed_at запрещён напрямую)")
        with self._conn() as con:
            row = con.execute(
                "SELECT id FROM tasks WHERE id = ? AND deleted_at IS NULL", (task_id,)
            ).fetchone()
            if not row:
                raise ValueError(f"Task {task_id} not found")
            for k, v in clean.items():
                con.execute(f"UPDATE tasks SET {k} = ? WHERE id = ?", (v, task_id))
            con.commit()
            return {"id": task_id, **clean}

    def move_task_to_board(
        self, task_id: str, project: str, column: str | None = None
    ) -> dict[str, str]:
        project = normalize_board_name(project)
        """Перенос карточки на другую СУЩЕСТВУЮЩУЮ доску (id/подзадачи/описание сохраняются).

        Распределение карточек между доменными досками: целевая доска обязана
        существовать — перенос не создаёт досок (строгий резолв по имени, в обход
        _ensure_board). Колонка целевой доски — по kind-роли текущей колонки
        (ADR-0006) либо явная; позиция — в конец колонки. Прямой перенос в Done
        запрещён: единственный путь в Done — finalize_task.
        """
        if column and TALOS_TO_KIND.get(column, NAME_TO_KIND.get(column)) == "done":
            raise ValueError("Прямой перенос в Done запрещён — используйте finalize_task")
        with self._conn() as con:
            row = con.execute(
                "SELECT t.board_id AS board_id, c.kind AS kind FROM tasks t"
                " JOIN columns c ON c.id = t.column_id"
                " WHERE t.id = ? AND t.deleted_at IS NULL AND t.archived_at IS NULL",
                (task_id,),
            ).fetchone()
            if not row:
                raise ValueError(f"Task {task_id} not found")
            target = con.execute(
                "SELECT id FROM boards WHERE name = ? AND archived_at IS NULL ORDER BY position LIMIT 1",
                (project,),
            ).fetchone()
            if not target:
                raise ValueError(
                    f"Доска '{project}' не существует: перенос выполняется только между "
                    f"существующими активными досками ({DOMAIN_BOARDS_HINT})"
                )
            target_id = str(target["id"])
            if str(row["board_id"]) == target_id:
                raise ValueError(f"Задача уже на доске '{project}'")
            kind = str(row["kind"]) if row["kind"] else None
            target_column = column or (KIND_TO_NAME[kind] if kind else "To Do")
            cid = self._column_id(con, target_id, target_column)
            pos = con.execute(
                "SELECT COALESCE(MAX(position), -1) AS p FROM tasks WHERE column_id = ?", (cid,)
            ).fetchone()["p"]
            con.execute(
                "UPDATE tasks SET board_id = ?, column_id = ?, position = ? WHERE id = ?",
                (target_id, cid, int(pos) + 1, task_id),
            )
            con.commit()
        return {
            "id": task_id,
            "board": project,
            "column": target_column,
        }

    def delete_board(self, project: str) -> dict[str, Any]:
        """Удаление доски целиком (колонки и задачи — FK-каскад, PRAGMA foreign_keys=ON).

        Разрешено только для доски без живых задач (deleted_at IS NULL; архив
        тоже живая история — сначала перенесите или восстановите). Мягко удалённые
        карточки доски уходят вместе с ней. Расформированные доски
        (DISSOLVED_BOARDS) удаляются без ограничений — это их штатный путь.
        """
        with self._conn() as con:
            row = con.execute("SELECT id FROM boards WHERE name = ?", (project,)).fetchone()
            if not row:
                raise ValueError(f"Board not found: {project}")
            board_id = str(row["id"])
            live = con.execute(
                "SELECT COUNT(*) AS n FROM tasks WHERE board_id = ? AND deleted_at IS NULL",
                (board_id,),
            ).fetchone()["n"]
            if live:
                raise ValueError(
                    f"Доска '{project}' содержит {live} живых задач(и): сначала перенесите их "
                    "(move_task_to_board) или удалите"
                )
            con.execute("DELETE FROM boards WHERE id = ?", (board_id,))
            con.commit()
        return {"deleted_board": project, "board_id": board_id}

    def search_tasks(self, query: str, limit: int = 10) -> list[dict[str, Any]]:
        with self._conn() as con:
            # archived_at фильтруется так же, как в list_tasks: архив — не контекст ИИ.
            rows = con.execute(
                "SELECT id, title, description FROM tasks"
                " WHERE (title LIKE ? OR description LIKE ?) AND deleted_at IS NULL AND archived_at IS NULL LIMIT ?",
                (f"%{query}%", f"%{query}%", limit),
            ).fetchall()
            return [dict(r) for r in rows]

    def finalize_task(self, task_id: str, summary: str | None = None, force: bool = False) -> dict:
        with self._conn() as con:
            task = con.execute(
                "SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL", (task_id,)
            ).fetchone()
            if not task:
                raise ValueError(f"Task {task_id} not found")
            subs = con.execute("SELECT * FROM subtasks WHERE task_id = ?", (task_id,)).fetchall()
            open_subs = [dict(s) for s in subs if not s["done"]]
            if open_subs and not force:
                raise ValueError(
                    f"finalize запрещён: {len(open_subs)} незавершённых подзадач (force=false)"
                )
            cid = self._column_id(con, str(task["board_id"]), "Done")
            now = _now()
            desc = str(task["description"] or "") + (
                f"\n\n## Отчёт\n{summary}\n" if summary else ""
            )
            con.execute(
                "UPDATE tasks SET column_id = ?, completed_at = ?, description = ? WHERE id = ?",
                (cid, now, desc, task_id),
            )
            promoted = self._promote_unblocked_children(
                con
            )  # fan-in: дети с закрытым последним родителем → Ready
            self._archive_stale_done(con)  # окно видимости Done (DONE_KEEP_VISIBLE на доску)
            con.commit()
            return {
                "id": task_id,
                "status": "Done",
                "completed_at": now,
                "force": force,
                "unblocked_children": promoted,
                "unblocked_count": len(promoted),
            }

    def _to_card(self, con: sqlite3.Connection, r: sqlite3.Row) -> TaskCard:
        subs = [
            Subtask(id=str(s["id"]), title=str(s["title"]), done=bool(s["done"]))
            for s in con.execute(
                "SELECT * FROM subtasks WHERE task_id = ? ORDER BY position", (str(r["id"]),)
            )
        ]
        return TaskCard(
            id=str(r["id"]),
            title=str(r["title"]),
            status=str(r["col_name"]),
            description=str(r["description"] or ""),
            subtasks=subs,
            priority=str(r["priority"] or "medium"),
            board=str(r["board_name"]) if "board_name" in r.keys() else "",
        )

    # -- lock manager (SSOT в БД, ADR-0015) ----------------------------------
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
                INSERT OR REPLACE INTO locks (task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (task_id, session_id, agent, now, expires_at, int(final_mutation)),
            )
            con.commit()
            return True, None

    def release_lock(self, task_id: str, session_id: str | None = None) -> bool:
        now = time.time()
        with self._conn() as con:
            self._ensure_locks_table(con)
            cur = con.execute(
                "SELECT session_id, ttl_expires_at FROM locks WHERE task_id = ?",
                (task_id,),
            )
            row = cur.fetchone()
            if row is None:
                return True
            if session_id and str(row["session_id"]) != session_id:
                if float(row["ttl_expires_at"]) > now:
                    return False
            con.execute("DELETE FROM locks WHERE task_id = ?", (task_id,))
            con.commit()
            return True

    def get_lock(self, task_id: str) -> Any | None:
        from talos_core.lock_manager import TaskLock
        now = time.time()
        with self._conn() as con:
            self._ensure_locks_table(con)
            cur = con.execute(
                "SELECT task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock FROM locks WHERE task_id = ?",
                (task_id,),
            )
            row = cur.fetchone()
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
            cur = con.execute(
                """
                SELECT task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock
                FROM locks
                WHERE session_id = ? AND ttl_expires_at > ?
                ORDER BY acquired_at DESC
                LIMIT 1
                """,
                (session_id, now),
            )
            row = cur.fetchone()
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
            cur = con.execute(
                "SELECT session_id, agent, acquired_at, ttl_expires_at, mutation_lock FROM locks WHERE task_id = ?",
                (task_id,),
            )
            row = cur.fetchone()
            if row is not None and float(row["ttl_expires_at"]) > now:
                current_session = str(row["session_id"])
                if current_session != session_id:
                    return False, (
                        f"Мьютация-арест задачи '{task_id}' может менять только "
                        f"владелец lease (сессия '{current_session}')."
                    )
                con.execute(
                    "UPDATE locks SET mutation_lock = ? WHERE task_id = ?",
                    (int(enabled), task_id),
                )
                con.commit()
                return True, None
            if not enabled:
                return True, None
            expires_at = now + ttl_sec
            con.execute(
                """
                INSERT OR REPLACE INTO locks (task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (task_id, session_id, "mutation-lock", now, expires_at, 1),
            )
            con.commit()
            return True, None

    def list_active_locks(self) -> dict[str, Any]:
        from talos_core.lock_manager import TaskLock
        now = time.time()
        with self._conn() as con:
            self._ensure_locks_table(con)
            cur = con.execute(
                """
                SELECT task_id, session_id, agent, acquired_at, ttl_expires_at, mutation_lock
                FROM locks
                WHERE ttl_expires_at > ?
                """,
                (now,),
            )
            res: dict[str, TaskLock] = {}
            for row in cur.fetchall():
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
