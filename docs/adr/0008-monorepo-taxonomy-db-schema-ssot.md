# ADR-0008: Монорепо-таксономия и единый SSOT схемы (packages/)

- **Статус:** accepted
- **Дата:** 2026-10-02

## Контекст

Репозиторий вырос в точку, где интеграция с Aegis Platform требует структурных решений:

1. Реестр миграций фактически дублируется: `src-tauri/src/db.rs` (include_str!), `electron/main.ts` (второй раннер) и Python-шима `chronos_store` в talos (вшитая копия каталога миграций). Паритет держится тестами, но копий должно быть меньше.
2. Доменная логика (типы, авто-архив, корзина, повторения, move-guards) нужна будущим потребителям помимо GUI: TUI `aegis task`, серверный контур, SDK.
3. Планируется перенос Python-контура (chronos-mcp, chronos-store) из talos в этот репозиторий — миграции должны читаться из одного каталога всеми рантаймами (Rust/Node/Python).
4. Целевая серверная архитектура выбрана (обсуждение 2026-10-02): PostgreSQL SSOT в ops-meta (схема `16_chronos.sql`, роль `chronos_app`, аудит `maintenance.fn_track_row_history`) + сервис `chronos-api` (FastAPI: MCP stdio+http, издатель/потребитель `aegis_event_bus`, домен `chronos.*`); собственный sync-протокол (outbox/LWW) не строится.

## Решение

1. **Таксономия монорепо:** `apps/` — продукты с собственной точкой входа; `services/` — процессы с портом или фоновым циклом; `packages/` — переиспользуемые библиотеки без точки запуска; `tools/` — CLI-утилиты разработки. Гейт: если новая сущность не ложится ровно в один слот — её форма неправильная.
2. **`packages/db-schema` — единственный SSOT миграций** (перенос из `src-tauri/database/`). `db.rs` вшивает файлы `include_str!` относительно исходника, `electron/main.ts` и `tests/schema-contract.test.cjs` читают тот же каталог, Python-стор после переноса — тоже (вшитая копия удаляется).
3. **`packages/core` (`@chronos/core`) — доменное ядро без I/O:** `types`, `archive` (`DONE_KEEP_VISIBLE = 10` — SSOT константа), `trash`, `recurrence`, `move-guards`. Потребление через алиас `@chronos/core/*` (tsconfig paths, vite/vitest alias).
4. **Серверный контур (последующие фазы):** `services/chronos-api` с адаптером `ChronosPgTaskStore` рядом с SQLite-стором в контракте `BaseTaskStore`; события `chronos.card_created|card_moved|card_completed|sla_breached.v1`; GUI — через существующие облачные адаптеры (Supabase/HTTP), офлайн-режим не деградирует.
5. **chronos-mcp переносится из talos целиком** (subtree, история сохраняется); gate-инструменты, зависящие от `talos_core`/`talos_gates` (`run_gate`, `run_all_gates`, `suggest_improvements`, `enhance_prompt`), работают через HTTP-прокси к MCP-гейтвеям talos (`:8790`/`:8791`) либо временно отключены.

## Последствия

- Инварианты не затронуты: путь `%APPDATA%\com.kanbantodo.app\todo.db`, идентификатор `com.kanbantodo.app`, lifecycle ADR-0006, запрет runtime-данных в git.
- Тест паритета в talos (`test_schema_parity.py`) до обновления резолвера уходит в `pytest.skip`, `chronos_store` использует вшитую копию (байт-идентична канону); PR в talos — в фазе переноса Python-контура.
- Biome-гейт Aegis (pre-commit, `ops-meta/scripts/lint_file.py`) впервые прогнал recommended-правила по всему `gui/`: правила `a11y`, `style/noNonNullAssertion`, `suspicious/noExplicitAny` переведены в `warn` переходно (~350 мест pre-existing долга, a11y-ремедиация — отдельная задача); неиспользуемые импорты/переменные исправлены, новых нарушений не вносить.
- Дорожная карта дополнена вехой «Aegis ops-контур».

## Связи

- Внутренние: [ADR-0002](0002-sqlite-ssot.md) (SQLite SSOT), [ADR-0003](0003-migrations.md) (миграции), [ADR-0004](0004-storage-adapters.md) (адаптеры), [ADR-0006](0006-kanban-lifecycle.md) (lifecycle).
- Внешние: `ops-meta/docs/adr/archive/0003-mcp-chronosmanager-kanban-migration.md` (kanban-регламент агентов), talos ADR-0004 (chronos-ssot), talos ADR-0008 (запрет клиентских OS-хуков, MCP-piggybacking).
