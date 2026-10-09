# ADR-0003: Версионированные SQL-миграции и единый SSOT manifest.json

- **Статус:** accepted (уточнен по ADR-0008/0012)
- **Дата:** 2026-09-30 (актуализирован 2026-10-09)

## Контекст

Рантаймы десктопа (Tauri 2 sqlx) и Python MCP/REST сервера (`chronos_sqlite.py`, `chronos_pg.py`) должны иметь 100% строгий паритет схемы без расхождений.

## Решение

- Единый SSOT схемы — каталог `packages/db-schema/migrations/` и декларативный манифест `packages/db-schema/manifest.json`.
- Один домен — один файл `NNNN_<домен>.sql`, номера только вперёд; внутри файла — таблицы + его индексы/триггеры.
- Иммутабельность после релиза; фикс — новой версионированной миграцией.
- Исполнение в рантаймах:
  - Tauri 2 Rust: `apps/desktop/src-tauri/src/db.rs` (трекинг `_sqlx_migrations`).
  - Python / REST / MCP: `chronos_store.chronos_sqlite` (трекинг `schema_migrations`).
- Легаси Electron-раннер полностью удален.
- Контракт `tests/test_migration_parity.py` и `tests/schema-contract.test.cjs` валидирует хэши sha384 миграций.
- `IF NOT EXISTS` — осознанно (сходимость на БД до трекинга); `PRAGMA foreign_keys` — на соединении, не в миграциях.

## Последствия

- Схема эволюционирует без потерь данных; 100% паритет всех раннеров и wheel package-data.
- Правила и схема — `packages/db-schema/README.md`.
