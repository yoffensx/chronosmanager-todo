# ADR-0002: SQLite `todo.db` — SSOT задач

- **Статус:** accepted
- **Дата:** 2026-09-30

## Контекст

Нужен единый источник правды для задач, работающий офлайн и доступный и GUI, и агентам.

## Решение

Локальный SQLite-файл `todo.db` — SSOT:

- Дефолт Windows: `%APPDATA%\com.kanbantodo.app\todo.db` (`app_config_dir` идентификатора `com.kanbantodo.app`).
- Переопределение: `CHRONOS_DB_PATH` (читают и Rust, и внешний Chronos MCP — путь общий).
- Схема — только версионированными миграциями (`packages/db-schema/migrations/`, перенос из `src-tauri/database/` — ADR-0008).

## Последствия

- Offline-first из коробки; облако (Supabase/D1) — опциональный синк, а не требование.
- Runtime-данные (`todo.db`, дампы) в git не коммитятся.
- Смена Tauri-идентификатора — breaking change (миграция файла + явный `CHRONOS_DB_PATH`).
