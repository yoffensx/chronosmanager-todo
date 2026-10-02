# Changelog

Формат — [Keep a Changelog](https://keepachangelog.com/ru/1.0.0/), версионирование — [SemVer](https://semver.org/lang/ru/).

---

## [Unreleased]

### Добавлено
- Supabase-бэкенд облачной синхронизации перенесён из монорепозитория talos в канонический каталог `supabase/` (Edge Functions `agent-api` / `ai-breakdown` / `cloudflare-d1-proxy`, миграции схемы, `config.toml`); для Deno-функций отключён линт Biome (`supabase/biome.json`).
- Синхронизация календарей и шаблонов через Supabase: `calendars`, `calendar_events` и `templates` в адаптере `supabase-sync.ts` переведены с localStorage-aux на полноценные таблицы Supabase (чтение/запись с non-blocking fallback на aux); поддзадачи передают `done` и `due_date` с двусторонним паритетом `done` ↔ `completed`.
- Миграция Supabase `20261001000000_postgres_parity.sql` — доведение облачной схемы до паритета с SQLite-каноном: `kind`/`wip_limit` колонок, `dependency_ids` задач, таблицы `calendars`/`calendar_events`, триггер `sync_subtask_completed` (двусторонний `done` ↔ `completed`), пополнение publication `supabase_realtime`.
- Документ `docs/POSTGRESQL.md` — архитектура PostgreSQL SSOT для Aegis Platform (RLS, канал `chronos_events` через LISTEN/NOTIFY, деплой `scripts/deploy_postgres.py`).
- Скрипты обслуживания PostgreSQL и миграционного реестра: `scripts/aegis_postgres_deploy.sql` (идемпотентная PG-схема: auth-шим, RLS, NOTIFY-триггеры, publication), `scripts/deploy_postgres.py` (CLI-раннер накатки), а также одноразовые ремонтные утилиты `_sqlx_migrations` (`apply_tauri_migrations` / `check_migrations` / `fix_checksums` / `fix_migration_registry`) — до появления `tools/db-migrate`.
- Монорепо-база ([ADR-0008](docs/adr/0008-monorepo-taxonomy-db-schema-ssot.md)): `packages/db-schema` — единый SSOT миграций (перенос из `src-tauri/database/`, потребители `db.rs` / `electron/main.ts` / контракт-тест / Python-скрипты переведены на новый путь) и `packages/core` (`@chronos/core`) — доменное ядро без I/O (типы, авто-архив `DONE_KEEP_VISIBLE`, корзина, повторения, move-guards).
- Triage Biome-гейта Aegis (pre-commit): правила `a11y`, `style/noNonNullAssertion`, `suspicious/noExplicitAny` переведены в `warn` переходно (~350 мест pre-existing долга, a11y-ремедиация — отдельная задача); устранён мёртвый код (неиспользуемые импорты/переменные в 12 файлах), `$schema` обновлён до 2.5.15.
- **Расселение GUI по монорепо (ADR-0008):** `packages/i18n` (словари 6 локалей), `packages/ui` (primitives/components/hooks), `packages/store` (zustand-стор и срезы), `packages/storage` (адаптеры хранилища), `packages/features` (kanban/calendar/auth/pomodoro/settings/stats); `apps/desktop` — `src-tauri` (Rust), `electron` (контрактный раннер), entrypoint React (`gui/app` → `apps/desktop/src`).
- **Алиасы-маппинги вместо переписывания импортов:** `@/shared/lib/i18n`, `@/shared/{ui,components,hooks,store,storage}`, `@/features/*`, `@/app/*` резолвятся в пакеты через tsconfig paths + vite/vitest alias; все `find` у vite-алиасов — строки (регэксп-записи ломают сортировку алиасов в Vite).
- **Tauri-CLI через workspace:** `@tauri-apps/cli` перенесён в `apps/desktop` (workspace-пакет `@chronos/desktop`); корневые `pnpm dev` / `pnpm build:win` проксируют через `pnpm -C apps/desktop`; `frontendDist` → `../../dist`, Cargo-инклуды миграций — 4 уровня вверх от `src-tauri/src`; CI/release/dependabot переведены на `apps/desktop/src-tauri`.
- **Python-контур перенесён из talos (ADR-0008):** `apps/chronos-mcp` (MCP-сервер, 15 инструментов `chronos__*`; из talos@4e3b051) и `packages/chronos-store` (ChronosTaskStore, zero-dep). Корневой `pyproject.toml` — uv-workspace (`uv sync` / `uv run`). chronos-store резолвит SSOT-миграции (`CHRONOS_MIGRATIONS_DIR` → repo-relative `packages/db-schema/migrations`), вшитая копия удалена. Gate-инструменты (`run_gate`, `run_all_gates`, `suggest_improvements`, `enhance_prompt`) деградируют с человекочитаемой ошибкой без talos-core/talos-gates и включаются автоматически при их установке в окружение.
- **`tools/db-migrate` + `tools/schema-check`** заменили одноразовые ремонтные скрипты (`apply_tauri_migrations` / `check_migrations` / `fix_checksums` / `fix_migration_registry` удалены): db-migrate — status/verify/apply с sqlx-совместимыми SHA-384-чексуммами; schema-check — кросс-раннерная сверка SSOT (Rust include_str! ↔ electron MIGRATIONS ↔ Python chronos_store) в `pnpm test`.
- **`services/chronos-api`** — HTTP-фасад домена для платформенного контура Aegis (ADR-0011 в aegis-platform): `/healthz` (статус SSOT-пути), `/metrics` (Prometheus-текст: up, tools, http-счётчики), `/mcp` — MCP streamable-HTTP (stateless JSON, инструменты `chronos__*` поверх ChronosTaskStore). Корневой uv-workspace пополнился членом `services/chronos-api` (fastapi/uvicorn). `Containerfile` — сборка образа из корня репо (`docker build -f services/chronos-api/Containerfile .`), SSOT-миграции вшиты в образ; compose-профиль `chronos` и edge-маршрут — в ops-meta. E2E-проверено: initialize/tools-list/tools-call по HTTP на temp-БД.
- **chronos-api v0.3 — шина событий и REST:** мутации стора публикуют `chronos.card_created/moved/completed` через transactional outbox (`public.outbox_events`, та же транзакция; мост в JetStream — outbox-publisher платформы); `Materializer` — durable-потребитель `PLATFORM_EVENTS` (`recon.scope_blocked/infra_drift`, `attack.vuln_confirmed`, `bot.run_completed(ok=false)` → карточки в `aegis-platform` с `aggregate_ref`, дедуп через `public.consumed_events`); REST `/api/*` (list/create/get/move/done/note/summary) для `aegis task` и `link_commit_task`; стор — единый для MCP/REST/шины (`CHRONOS_PG_DSN` → `ChronosPgTaskStore`, иначе SQLite). E2E против реальных PG 17 + NATS JetStream — 3/3.
- **`ChronosPgTaskStore`** — PG-адаптер контракта (переехал в `chronos_store`, optional extra `[pg]`): UUID/JSONB/timestamptz проекция на схему `chronos`, fan-in/block/audit/finalize-guard семантики ADR-0006, 6/6 unittest против реального PostgreSQL 17.
- **[ADR-0012](docs/adr/0012-root-taxonomy-ops-and-edge.md) — закрытие таксономии корня:** `supabase/functions` → `services/edge-*` (long-running HTTP = services), `supabase/{migrations,config.toml}` + `scripts/` + `tools/db-migrate` → `ops/db/`, консолидация `tools/` в `ops/tools/` (`schema-check.py`, `generate-sql-whitelist.py`) с манифестом `packages/db-schema/sql-whitelist.json`; ликвидация `gui/` (распределение по core/ui/store/features), vite-корень → `apps/desktop/`; единый реестр миграций `packages/db-schema/manifest.json`; навигационный индекс серверного кода — `docs/BACKEND.md`. Корень репозитория содержит строго 4 продуктовые/системные категории: `apps/`, `services/`, `packages/`, `ops/`.

### Планируется
- Автоматическое создание локальных резервных копий БД перед применением новых миграций.
- Экспорт и импорт досок в форматах JSON и Markdown.
- Цифровая подпись исполняемых файлов Authenticode.

---

## [0.1.0] — 2026-10-01

### Добавлено
- **Первый официальный десктопный релиз на GitHub Releases:** опубликованы автономные установщики Windows NSIS (`.exe`, ~3.7 МБ) и корпоративный пакет Windows Installer (`.msi`, ~4.6 МБ).
- **Синхронизация метаданных репозитория на GitHub:** заполнены Description, Homepage Website, 13 канонических Topics (темов) и активирована вкладка Releases.
- **Мастер-документация и детальный README.md:** полное визуальное оформление с бейджами, прямыми ссылками на скачивание, диаграммами архитектуры, таблицами таблиц БД и горячих клавиш.
- **Расширенный комплект инженерной документации `docs/`:**
  - `docs/ARCHITECTURE.md` — подробное описание слоев, потока данных, рантаймов и IPC.
  - `docs/STORAGE.md` — полная спецификация схемы 10 таблиц SQLite, адаптеров и процедур восстановления.
  - `docs/SECURITY.md` — модель угроз, CSP-политики, манифесты прав Tauri 2.
  - `docs/DEVELOPMENT.md` — требования к окружению разработчика, команды запуска и гейты качества.
  - `docs/RELEASE.md` — чеклист подготовки и публикации релизов.
  - `docs/ROADMAP.md` — вехи развития проекта от v0.1.0 до v1.0.0.
  - `docs/GITHUB-ABOUT.md` — канонические метаданные и команды `gh` CLI.
  - `docs/adr/0007-github-releases-and-distribution.md` — архитектурное решение по дистрибуции и синхронизации версий.
  - `AGENTS.md` — актуализация регламента взаимодействия для автономных AI-агентов.

### Изменено
- **Синхронизация зависимостей Tauri:** синхронизированы версии Rust-крейтов (`tauri 2.12.1`, `tauri-plugin-sql 2.5.0`, `tauri-plugin-http 2.8.0`, `tauri-plugin-notification 2.5.0`, `tauri-plugin-autostart 2.6.0`) с актуальными версиями npm `@tauri-apps/*`, устранив предупреждения `VersionMismatch` при сборке.
