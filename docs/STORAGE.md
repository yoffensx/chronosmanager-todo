# Storage

## Адаптеры (`gui/shared/storage/`)

| Адаптер | Когда активен | Бэкенд |
| :--- | :--- | :--- |
| `tauri-sql.ts` | собранное Tauri-приложение | SQLite через `tauri-plugin-sql` |
| `electron-sql.ts` | Electron-раннер (вне сборки) | SQLite через IPC main-процесса |
| `supabase-sync.ts` | есть сессия Supabase | Supabase (облако) |
| `cloudflare-d1-sync.ts` | `VITE_USE_CLOUDFLARE_D1=true` | Cloudflare D1 через Edge Function |
| `web-fallback.ts` | браузер/превью | localStorage |

Выбор — автоматически в `index.ts`: окружение → сессия Supabase → локальный десктоп-рантайм → localStorage. См. [ADR-0004](../docs/adr/0004-storage-adapters.md).

## Путь БД

- **Дефолт (Windows):** `%APPDATA%\com.kanbantodo.app\todo.db` — `app_config_dir` идентификатора `com.kanbantodo.app`.
- **Переопределение:** `CHRONOS_DB_PATH` (читают и Rust-команды, и внешний Chronos MCP).
- Смена Tauri-идентификатора без миграции файла и явного `CHRONOS_DB_PATH` — breaking change: приложение и MCP разойдутся по разным базам.

## Миграции

SSOT схемы — `src-tauri/database/migrations/` (`0001..0011`). Правила:

1. Один домен — один файл `NNNN_<домен>.sql`, номера только вперёд.
2. Иммутабельность после релиза — фикс только новой миграцией.
3. Регистрация в двух раннерах: `src-tauri/src/db.rs` + `electron/main.ts` (паритет ловит `tests/schema-contract.test.cjs`).
4. `IF NOT EXISTS` — осознанно (сходимость на БД до трекинга).
5. `PRAGMA foreign_keys` в миграциях не пишется — включается на соединении.

Полные правила и legacy-шим — [src-tauri/database/README.md](../src-tauri/database/README.md). См. [ADR-0003](adr/0003-migrations.md).

## Repair

БД от старой Tauri-сборки падает с `VersionMismatch(1)` / `VersionMissing(1)` (старая версия 1 была монолитом `0001_init.sql`, sqlx хранит чексуммы в `_sqlx_migrations`). Разово:

```sql
DELETE FROM _sqlx_migrations;
```

После перезапуска применятся версии 1..11. Данные не теряются (схема идемпотентна).

## Runtime-гарантии (не миграции)

- `ensureLifecycleColumns` (`sql-common.ts`): сверяет kind-роли колонок с каноном ADR-0006 и дозасеивает дыры.
- Аддитивный шим `columns.wip_limit` / `tasks.dependency_ids`: `ALTER TABLE ADD COLUMN` без `IF NOT EXISTS` нельзя выразить миграцией на БД, где шим уже отработал, — остаются шим-колонками до пересборки таблиц.
