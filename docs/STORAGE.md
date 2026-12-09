# 🗄️ Подсистема хранения данных (Storage)

Документ описывает организацию хранилища данных Chronosmanager, архитектуру адаптеров, схему базы данных SQLite, жизненный цикл миграций и регламент аварийного восстановления.

---

## 1. Архитектура адаптеров (`gui/shared/storage/`)

Chronosmanager поддерживает несколько бэкендов хранения данных через унифицированный интерфейс `Storage`:

| Адаптер | Файл | Условия активации | Особенности работы |
| :--- | :--- | :--- | :--- |
| **Tauri SQLite** | `tauri-sql.ts` | Среда Tauri 2 (`window.__TAURI_INTERNALS__`) | Основной прод-адаптер. Прямое чтение/запись в SQLite `todo.db`, пакетные транзакции `sql_batch`, минимальные задержки (<1 мс). |
| **Supabase Sync** | `supabase-sync.ts` | Заданы ключи Supabase и пользователь авторизован | Удаленная репликация в PostgreSQL. Полный охват домена: `boards`/`columns`/`labels`/`tasks`/`task_labels`/`subtasks`, а также `calendars`/`calendar_events`/`templates` (с non-blocking fallback на localStorage-aux при ошибке или пустом ответе). Двусторонняя синхронизация через Supabase Realtime WebSocket-подписки. |
| **Cloudflare D1** | `cloudflare-d1-sync.ts` | Флаг `VITE_USE_CLOUDFLARE_D1=true` | Работа с распределенной бессерверной SQLite БД Cloudflare D1 через HTTPS Edge API. |
| **Web Fallback** | `web-fallback.ts` | Браузерное превью (`pnpm dev:vite`) | Автономная работа без десктоп-рантайма. Данные сериализуются в `localStorage` браузера. |
| **Electron SQLite** | `electron-sql.ts` | Исторический Electron-раннер (вне сборки) | Сохранен для обеспечения контракта схемы миграций `tests/schema-contract.test.cjs`. |

Выбор адаптера происходит автоматически в `gui/shared/storage/index.ts` по цепочке приоритетов:
`Tauri Runtime → Supabase Session → Cloudflare D1 Flag → Web LocalStorage`.

Серверная часть облачных адаптеров — Edge Functions в `services/edge-*` (`edge-agent-api` — REST API для внешних AI-агентов над kanban-моделью, `edge-ai-breakdown` — разбор задачи на подзадачи, `edge-cloudflare-d1-proxy`); их Supabase-конфиг и миграции схемы — `ops/db/supabase/` (ADR-0012). Деплой — Supabase CLI; Deno-код вне скоупа сборки приложения и Biome (исключение `services/edge-*` в `biome.json`). Миграция `20261001000000_postgres_parity.sql` доводит облачную схему до паритета с SQLite-каноном (`kind`/`wip_limit` колонок, `dependency_ids`, `calendars`/`calendar_events`, триггер `sync_subtask_completed` для двустороннего паритета `done` ↔ `completed`). Архитектура PostgreSQL SSOT для контура Aegis Platform описана в [docs/POSTGRESQL.md](POSTGRESQL.md).

См. [ADR-0004: Слой абстракции хранилища и адаптеры](adr/0004-storage-adapters.md).

---

## 2. Разрешение пути к базе данных

1. **Дефолтный путь Windows:**  
   `%APPDATA%\com.kanbantodo.app\todo.db`  
   Определяется функцией `app_config_dir` идентификатора Tauri `com.kanbantodo.app` (`apps/desktop/src-tauri/tauri.conf.json`).
2. **Переопределение через переменную окружения:**  
   Переменная `CHRONOS_DB_PATH` позволяет явно указать расположение базы данных:
   ```powershell
   $env:CHRONOS_DB_PATH = "D:\CustomData\chronos.db"
   ```
3. **Общий якорь для AI-агентов:**  
   Тот же путь `%APPDATA%\com.kanbantodo.app\todo.db` и переменная `CHRONOS_DB_PATH` читаются внешним Chronos MCP (`talos`), обеспечивая синхронность работы человека и агента.

---

## 3. Спецификация схемы данных SQLite

База данных `todo.db` содержит 10 основных таблиц:

### 1. `boards` (Канбан-доски)
| Колонка | Тип | Описание |
| :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | UUID идентификатор доски |
| `name` | `TEXT NOT NULL` | Название доски |
| `color` | `TEXT` | HEX-код цвета акцента (например `#6366f1`) |
| `position` | `INTEGER NOT NULL DEFAULT 0` | Порядок отображения в боковой панели |
| `created_at` | `TEXT NOT NULL` | Временная метка создания (ISO 8601) |
| `updated_at` | `TEXT NOT NULL` | Временная метка обновления |
| `archived_at`| `TEXT` | Метка архивации (NULL для активных) |
| `group_name` | `TEXT` | Название логической группы досок |

### 2. `columns` (Колонки досок)
| Колонка | Тип | Описание |
| :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | UUID идентификатор колонки |
| `board_id` | `TEXT NOT NULL` | Внешний ключ `boards(id) ON DELETE CASCADE` |
| `name` | `TEXT NOT NULL` | Отображаемое имя колонки |
| `position` | `INTEGER NOT NULL DEFAULT 0` | Порядковый номер слева направо |
| `wip_limit` | `INTEGER DEFAULT 0` | Лимит незавершенной работы (0 = без лимита) |
| `kind` | `TEXT` | Каноническая роль: `todo`, `ready`, `in_progress`, `blocked`, `done` |

### 3. `tasks` (Задачи)
| Колонка | Тип | Описание |
| :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | UUID идентификатор задачи |
| `board_id` | `TEXT NOT NULL` | Внешний ключ `boards(id)` |
| `column_id` | `TEXT NOT NULL` | Внешний ключ `columns(id)` |
| `title` | `TEXT NOT NULL` | Заголовок задачи |
| `description` | `TEXT` | Детальное описание в формате Markdown |
| `priority` | `TEXT NOT NULL DEFAULT 'medium'`| Приоритет: `low`, `medium`, `high`, `urgent` |
| `due_date` | `TEXT` | Срок выполнения (YYYY-MM-DD) |
| `has_due_time`| `INTEGER DEFAULT 0` | Флаг наличия точного времени |
| `position` | `INTEGER NOT NULL DEFAULT 0` | Позиция сортировки в колонке |
| `created_at` | `TEXT NOT NULL` | Дата создания |
| `completed_at`| `TEXT` | Дата завершения (проставляется в done-колонках) |
| `archived_at`| `TEXT` | Дата архивации задачи |
| `deleted_at` | `TEXT` | Дата перемещения в корзину (soft delete) |
| `focus_seconds`| `INTEGER DEFAULT 0` | Накопленное время Pomodoro-фокуса в секундах |
| `recurrence` | `TEXT` | Тип повтора: `daily`, `weekly`, `monthly`, `weekdays` |
| `dependency_ids`| `TEXT` | JSON-массив ID блокирующих задач |

### 4. Дополнительные таблицы
- `subtasks` — подзадачи чеклиста (`id`, `task_id`, `title`, `done`, `position`, `due_date`).
- `labels` — цветные метки задач (`id`, `name`, `color`).
- `task_labels` — связь задач с метками M2M (`task_id`, `label_id`).
- `calendars` и `calendar_events` — календарные события.
- `templates` и `board_templates` — сохраненные шаблоны задач и досок.

---

## 4. Жизненный цикл миграций

Миграции располагаются в `packages/db-schema/migrations/` (SSOT схемы, ADR-0008; `0001_core_kanban.sql` .. `0015_boards_name_unique.sql`), декларативный реестр — `packages/db-schema/manifest.json`.

### Таблица миграций (SSOT manifest.json):
| Версия | Файл | Описание |
| :--- | :--- | :--- |
| 1 | `0001_core_kanban.sql` | core kanban: boards, columns, tasks |
| 2 | `0002_labels.sql` | labels and task_labels |
| 3 | `0003_subtasks.sql` | subtasks |
| 4 | `0004_calendar.sql` | calendars and calendar_events |
| 5 | `0005_templates.sql` | templates |
| 6 | `0006_columns_kind_blocked.sql` | column kinds (todo/in_progress/blocked/done) + seed Blocked |
| 7 | `0007_columns_kind_ready.sql` | column kind ready + seed Ready (модель Hermes, ADR-0006) |
| 8 | `0008_canonical_column_names.sql` | canonical column names + position index |
| 9 | `0009_boards_archive_group.sql` | board archive + board groups (sidebar АКТИВ/АРХИВ, кластеризация) |
| 10 | `0010_performance_indexes.sql` | performance indexes for snapshot queries (deleted_at+position и др.) |
| 11 | `0011_drop_updated_at_triggers.sql` | drop tasks/boards updated_at triggers (bump перенесён в UPDATE) |
| 12 | `0012_boards_is_active.sql` | board is_active marker + unique index (активная рабочая доска) |
| 13 | `0013_task_leases.sql` | task_leases & idempotency_keys (Zero-Trust Leases, Fencing & Durable Execution, ADR-0013) |
| 14 | `0014_task_dependencies.sql` | task_dependencies для реляционного графа задач (DAG) |
| 15 | `0015_boards_name_unique.sql` | уникальность имён живых досок (архив дублей + partial UNIQUE index) |

### Правила добавления миграций:
1. **Строго последовательная нумерация:** Новые миграции именуются как `NNNN_<домен>.sql`.
2. **Иммутабельность:** После выпуска релиза модифицировать существующие файлы миграций строго запрещено. Любые исправления выполняются только через новую накатываемую миграцию.
3. **Единый SSOT манифест:** Миграция обязательно регистрируется в `packages/db-schema/manifest.json` со своим sha384.
4. **Автоматический контроль:** Тест `tests/test_migration_parity.py` проверяет соответствие зарегистрированных миграций файлам на диске и завершается ошибкой при рассинхронизации.

### Предмиграционные бэкапы и снапшоты импорта (`apps/desktop/src-tauri/src/backup.rs`):
- **Перед накатом миграций:** `tauri-sql.ts` вызывает команду `backup_before_migrations_cmd` строго до `Database.load` (детерминированный порядок — не гонка setup/webview). Если `schema_migrations` отстаёт от SSOT-каталога (`db::migrations().len()`) или отсутствует, выполняется `VACUUM INTO` (консистентный снапшот, учитывает WAL) в `<config>/backups/todo-backup-<epoch>.db`.
- **Периодически во время работы:** фронтенд раз в час пингует `auto_snapshot_cmd`; Rust создаёт `todo-auto-<epoch>.db`, только если с последнего авто-снапшота прошло ≥ 6 часов (`AUTO_INTERVAL_SECS`).
- **Перед импортом JSON:** команда `snapshot_db_cmd` — безусловный снапшот `todo-preimport-<epoch>.db`, т.к. импорт заменяет все данные. Восстановление прежнего состояния — ручная подмена файла БД из снапшота.
- **Ротация:** раздельно по префиксам: `todo-backup-*` и `todo-preimport-*` — 10 новейших копий, `todo-auto-*` — 20 (~5 дней). Сбой бэкапа — `console.warn`, старт приложения не блокируется.
- **Контракт invoke↔command:** `tests/tauri-invoke-contract.test.cjs` сверяет имена `invoke()` в `packages/storage` с `generate_handler!` в `lib.rs` (рассинхрон вида `*_cmd` молча проглатывался try/catch).

---

## 5. Восстановление и обслуживание (Repair)

### Сброс контрольных сумм `_sqlx_migrations`:
При переходе между несовместимыми сборками с монолитной миграцией sqlx может возвращать ошибку `VersionMismatch(1)`. Сброс служебной таблицы выполняется безопасным запросом:

```sql
DELETE FROM _sqlx_migrations;
```

После перезапуска приложения sqlx повторно применит миграции 0001–0015. Так как все скрипты содержат конструкции `CREATE TABLE IF NOT EXISTS`, пользовательские данные сохраняются в полном объеме.

### Целостность после восстановления (импорт JSON):
`BaseSqlStorage.importBackupJson` после `COMMIT` выполняет `PRAGMA quick_check`; результат, отличный от `ok`, — честная ошибка пользователю (данные на этот момент уже применены — восстановление из pre-import снапшота выполняется вручную).
