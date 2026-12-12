# Chronos SQLite — правила ведения миграций

> SSOT схемы `todo.db`. Обзор хранилища — [docs/STORAGE.md](../../docs/STORAGE.md), решения — [ADR-0003](../../docs/adr/0003-migrations.md).

Каталог `migrations/` — единственный источник схемы `todo.db`. Каждый файл — один
домен, применяется ровно один раз, порядок строгий (`NNNN_`).

## Правила

1. **Одно изменение схемы — один файл** `NNNN_<домен>.sql`; номер сквозной, только вперёд.
   Внутри файла — не только таблицы, но и его индексы/триггеры (ко-локация домена).
2. **Иммутабельность:** применённая миграция после релиза не редактируется.
   Ошибка в схеме чинится новой миграцией (`0006_fix_...sql`), а не правкой старой.
3. **Новая миграция добавляется в раннер `src-tauri/src/db.rs`** —
   `Migration { version: NNNN, ..., sql: include_str!(...) }` (Tauri, трекинг
   `_sqlx_migrations` от sqlx). Паритет с Python-стором (`schema_migrations`)
   держит `packages/chronos-store/tests/test_migration_parity.py`, реестр —
   `tests/schema-contract.test.cjs` (`pnpm test`).
4. **`IF NOT EXISTS` в файлах — осознанно:** раннер обязан уметь сойтись на
   БД, созданной до введения трекинга (таблицы уже есть — миграции пройдут как no-op
   и зафиксируются). Иммутабельность от этого не отменяется (правило 2).
5. **`PRAGMA foreign_keys` в миграциях не пишется** — внутри транзакции миграции это
   no-op. FK включается на соединении: sqlx-пул — по умолчанию `ON`,
   Python-стор — `PRAGMA foreign_keys = ON` в `_thread_conn`.

## Legacy-shim (`db.rs` + `chronos_sqlite.py`)

БД, созданные до введения миграций, не имели колонок `updated_at` (на них ссылаются
триггеры из миграций 1/4/5). Выразить добавление колонки SQL-миграцией нельзя:
`ALTER TABLE ADD COLUMN` в SQLite не поддерживает `IF NOT EXISTS`, а
`DEFAULT CURRENT_TIMESTAMP` в `ALTER` запрещён. Поэтому раннеры (Rust
`ensure_legacy_columns`, Python `_ensure_legacy_columns`) перед
миграциями добавляют отсутствующие `updated_at` по факту наличия
(`ensureLegacyColumns`) с бэкфиллом из `created_at`. Fresh-БД пропускают шим —
колонка уже есть в `CREATE TABLE`. Удалять шим можно только вместе с выпиленным
окном совместимости (после релиза, когда legacy-БД гарантированно мигрированы).

## Состав

| Версия | Файл | Домен |
|--------|------|-------|
| 1 | `0001_core_kanban.sql` | boards, columns, tasks (+ индексы, триггеры updated_at) |
| 2 | `0002_labels.sql` | labels, task_labels |
| 3 | `0003_subtasks.sql` | subtasks |
| 4 | `0004_calendar.sql` | calendars, calendar_events |
| 5 | `0005_templates.sql` | templates |
| 6 | `0006_columns_kind_blocked.sql` | kind-роли колонок (todo/in_progress/blocked/done), бэкфилл и сеянный Blocked (ADR-0006) |
| 7 | `0007_columns_kind_ready.sql` | kind `ready` — очередь диспетчера, сеянный Ready после To Do (модель Hermes, ADR-0006) |
| 8 | `0008_canonical_column_names.sql` | канонические английские имена дефолтных kind-колонок (кастомные имена не тронуты) |
| 9 | `0009_boards_archive_group.sql` | архив и группы досок: `boards.archived_at`, `boards.group_name` |
| 10 | `0010_performance_indexes.sql` | индексы горячих запросов снапшота (`deleted_at, position` и др.) |
| 11 | `0011_drop_updated_at_triggers.sql` | демонтаж триггеров `tasks/boards_updated_at`: бамп `updated_at` — в самих UPDATE |
| 12 | `0012_boards_is_active.sql` | активная рабочая доска `boards.is_active` + уникальный индекс |
| 13 | `0013_task_leases.sql` | task_leases (Zero-Trust Leases & Fencing) + idempotency_keys (ADR-0013) |

**Шим-колонки (исключение из правила «только миграцией»):** `columns.wip_limit` и
`tasks.dependency_ids` исторически добавлялись runtime-шимом GUI
(`gui/shared/storage/sql-common.ts`, `ensureAdditiveColumns`) на живых БД. Внести их
в миграцию нельзя: `ALTER TABLE ADD COLUMN` в SQLite не поддерживает `IF NOT EXISTS`,
и миграция упала бы на БД, где шим уже отработал. Паритет обеспечивает тот же
аддитивный шим в `ChronosTaskStore` (Python, PRAGMA-guard); до будущей пересборки
таблиц эти поля остаются шим-колонками (ADR-0006).

## Самовосстановление жизненного цикла (`ensureLifecycleColumns`)

Миграции 6/7 сеют Blocked/Ready один раз; колонку можно удалить через GUI, доска
может прийти из старого билда или синка. Поэтому при каждом открытии хранилища
(`gui/shared/storage/sql-common.ts`, `BaseSqlStorage.init()`) набор kind-ролей
сверяется с каноном ADR-0006 (`todo/ready/in_progress/blocked/done`) и доски с
дырой дозасеиваются каноническими колонками (английские имена — как в 0008;
позиции доски перенумеровываются, healthy-доски не трогаются). Это не миграция, а
идемпотентная runtime-гарантия: SQL-сеяние остаётся в версионированных файлах.

## Repair (разово, только для БД от старой tauri-сборки)

Если приложение падает с `VersionMismatch(1)` / `VersionMissing(1)` — значит, этот
`todo.db` создавался старой сборкой, где версией 1 был монолит `0001_init.sql`
(sqlx хранит контрольные суммы в `_sqlx_migrations` и не даёт их менять). Один раз:

```sql
DELETE FROM _sqlx_migrations;
```

после перезапуска применятся новые версии 1..5. Данные не теряются: вся схема
идемпотентна (`IF NOT EXISTS`), существующие объекты не пересоздаются.
