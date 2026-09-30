# Architecture

## Слои

```text
GUI (gui/) ──► Storage-адаптеры (gui/shared/storage/) ──► SQLite todo.db / Supabase / D1 / localStorage
Tauri (src-tauri/) ──► Rust-команды + sqlx-пул ──► тот же todo.db
```

- `gui/app/` — корень приложения, роутинг, темы, стили.
- `gui/features/` — kanban, calendar, auth, settings, pomodoro.
- `gui/shared/` — переиспользуемые компоненты, хуки, слой `storage/`.
- `src-tauri/` — Tauri 2 бэкенд: конфиг, Rust-команды, `database/migrations/`.
- `electron/` — вне сборки; только второй раннер миграций для контракта.

## Рантаймы

| Рантайм | Статус | Назначение |
| :--- | :--- | :--- |
| Tauri 2 | ✅ default (dev + prod) | нативное окно, SQLite через `tauri-plugin-sql` |
| Web (Vite) | ✅ превью | быстрая проверка UI, `web-fallback.ts` (localStorage) |
| Electron | ⚠️ вне сборки | сохранён для `tests/schema-contract.test.cjs` |

См. [ADR-0001](adr/0001-tauri-runtime.md).

## Поток данных

1. GUI обращается к интерфейсу `Storage` (`gui/shared/storage/index.ts`).
2. Выбор реализации: окружение → сессия Supabase → десктоп-рантайм → localStorage.
3. Десктоп пишет в `todo.db` версионированными миграциями; схема — SSOT (`src-tauri/database/migrations/`).
4. Внешний Chronos MCP (`talos`) читает ту же БД через `CHRONOS_DB_PATH`.

См. [STORAGE.md](STORAGE.md), [ADR-0002](adr/0002-sqlite-ssot.md), [ADR-0004](adr/0004-storage-adapters.md).
