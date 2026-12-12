# 🗺️ Дорожная карта (Roadmap)

Стратегический план развития Chronosmanager: от базового локального канбан-приложения к автономной экосистеме продуктивности.

---

## 🏁 Веха 0: Фундамент и первый релиз (v0.1.0) — ✅ ВЫПОЛНЕНО

- [x] **Миграция на Tauri 2:** полный отказ от Electron в прод-пайплайне в пользу легковесного Rust-рантайма.
- [x] **SQLite как единый источник правды (SSOT):** версионированные миграции 0001–0012, иммутабельная схема по `packages/db-schema/manifest.json`.
- [x] **Kanban Lifecycle Engine:** канонические роли `todo → ready → in_progress → blocked → done`, WIP-лимиты.
- [x] **Календарное планирование:** интерактивные сетки месяца, недели и дня, движок повторений задач (daily, weekly, monthly, weekdays).
- [x] **Pomodoro-таймер:** сессии глубокого фокуса, интеграция со статистикой и нативными уведомлениями Windows.
- [x] **Многослойное хранилище:** локальный SQLite, облачный Supabase Realtime, Cloudflare D1, браузерный fallback.
- [x] **Интернационализация (i18n):** 6 языков (RU, EN, DE, FR, ES, PL) со 100% паритетом словарей.
- [x] **Автоматизация сборки:** сборка NSIS `.exe` и MSI пакетов через GitHub Actions и релизная публикация.

---

## 🚀 Веха 1: Мобильность данных и интеграции (v0.2.0) — В РАЗРАБОТКЕ

- [ ] **Экспорт и импорт досок** (шаги 1–2 выполнены — задачи `e22d2f16`, `c87a71da`):
  - [x] Полный бэкап данных в формате JSON: домен (`@chronos/core` backup-service + export-tables: формат `chronos-backup` v1, fail-closed валидация, FK-план, task_dependencies) + SQL-планы для SQLite-транспорта (`@chronos/storage` export-import-sql.ts, `$N`-плейсхолдеры, DELETE в обратном FK-порядке); 14 тестов, контракт TABLE_COLUMNS ↔ sql-whitelist.json.
  - [x] Runtime-интеграция: `BaseSqlStorage.exportBackupJson/importBackupJson` (импорт атомарен — BEGIN..COMMIT одним sql_batch), команды `save_backup_file`/`open_backup_file` (rfd-диалоги в `commands/mod.rs`), секция «Бэкап и перенос» в settings (6 локалей), web-fallback (blob-download / file input); 4 теста оркестрации с fake-транспортом (атомарность, round-trip, отказ до BEGIN).
  - [x] Экспорт структуры досок и карточек в чистый Markdown (Logseq/Notion/локальные заметки): `BackupService.exportAllBoardsToMarkdown` (активный срез, статус из колонки, чекбоксы подзадач, разделители досок) + кнопка в settings + `save_markdown_file` (rfd) + web-fallback; tsx-тест markdown-вывода.
  - [ ] Merge-импорт (перенос досок без замены всех данных) и web-fallback-адаптер экспорта — открыт.
- [ ] **Шаблоны досок из коробки:**
  - Предустановленные шаблоны: Sprint/Scrum, GTD (Getting Things Done), Bug Tracker, Personal Goals.
- [ ] **Глобальный Quick Capture:**
  - Системный глобальный хоткей (например `Win + Alt + N`) для мгновенного создания задачи из любого окна ОС.
- [ ] **Улучшенная фильтрация и поиск:**
  - Комбинированные фильтры по меткам, исполнителям, дедлайнам и диапазонам дат с сохранением пресетов.

---

## 🛡️ Веха 2: Надежность, подпись и автообновление (v0.3.0) — ПЛАНИРУЕТСЯ

- [ ] **Цифровая подпись Authenticode:**
  - Сертификация установщиков Windows (SmartScreen без предупреждений).
- [ ] **Бесшовное автообновление (Tauri Updater):**
  - Проверка новых релизов на GitHub Releases в фоне и обновление приложения в один клик.
- [ ] **Автоматические снапшоты БД:**
  - [x] Локальные бэкапы `%APPDATA%\com.kanbantodo.app\backups\` перед накатом миграций: команда `backup_before_migrations_cmd` (`backup.rs`, VACUUM INTO с учётом WAL, ротация 10 копий), детерминированный вызов из `tauri-sql.ts` до `Database.load`; 4 Rust-теста (бэкап с данными, ротация, пропуск при актуальной схеме/отсутствующей БД).
  - [ ] Integrity check после restore (веха 2.7) и экспорт бэкапа в JSON-дамп рядом — открыты.
- [ ] **Разрешение конфликтов офлайн-синхронизации:**
  - Двустороннее слияние изменений при длительной работе без сети с алгоритмом Last-Write-Wins (LWW) на уровне полей.

---

## 🧩 Веха 2.5: Монорепо и Aegis ops-контур — В РАЗРАБОТКЕ

- [x] **Единый SSOT схемы:** перенос миграций в `packages/db-schema/` (одна копия для Rust/Node/Python раннеров, [ADR-0008](adr/0008-monorepo-taxonomy-db-schema-ssot.md)).
- [x] **Доменное ядро:** `packages/core` (`@chronos/core`) — типы, авто-архив, корзина, повторения, move-guards без I/O.
- [x] **Расселение GUI:** `packages/i18n`, `ui`, `store`, `storage`, `features/*`; `apps/desktop` (src-tauri + electron + entrypoint).
- [x] **Python-контур (эта сторона):** `apps/chronos-mcp` + `packages/chronos-store` перенесены из talos (uv-workspace); chronos-store читает SSOT миграций, вшитая копия удалена; `ops/db/migrate.py` (ex `tools/db-migrate`) + `ops/tools/schema-check.py` заменили одноразовые скрипты; gate-инструменты деградируют без talos-пакетов.
- [x] **Зачистка talos:** удаление копий в `integrity/talos` + перевод потребителей (cli.py, CI editable-installs, mcp-registry/chronos.json) на chronosmanager — выполнено ранее (код копий в talos отсутствует; `pyproject.toml` apps/talos тянет chronos-mcp/chronos-store из git chronosmanager + uv-source на `../../chronosmanager`; CI `talos-gate.yml` ставит chronos из git; `mcp-registry/config/chronos.json` указывает на `integrity/chronosmanager`). Верифицировано живым прогоном 2026-10-12: импорт `chronos_store`/`chronos_mcp` в venv talos резолвится в `integrity/chronosmanager/...`, chronos-тесты talos — 21 passed, 0 failed.
- [x] **Серверный контур Aegis (ops-meta, [ADR-0011] aegis-platform):** схема `16_chronos.sql` (роль `chronos_app`, аудит, seeds `aegis-platform`), домен `chronos` в `aegis_event_bus`, NATS-пользователь, compose-профиль `chronos`, Caddy `/chronos/*`, реестры и наблюдаемость — закоммичено в aegis-platform (bc15cac). Скелет `services/chronos-api` (/healthz, /metrics, MCP streamable-HTTP — E2E проверен) — здесь.
- [x] **chronos-api (поставлен как v0.3, см. CHANGELOG):** PG-адаптер `ChronosPgTaskStore` (`chronos_store/chronos_pg.py` + `pg_leases.py`, 6/6 unittest против реального PostgreSQL 17), издатель/потребитель шины (`chronos_api/bus.py` — transactional outbox → NATS JetStream, Materializer), REST `/api/*` (`chronos_api/rest.py`), `Containerfile` для сборки образа. Публикация образа в registry — ops-контур aegis-platform.
- [ ] **CLI/TUI:** `aegis task ls/add/move/done` с `--aggregate`, `link_commit_task` на карточках chronos, канбан-вкладка в TUI. REST-бэкенд для `aegis task` готов (`chronos_api/rest.py`); сами CLI/TUI/хук — контур aegis-platform.
- [x] **Миграция второго писателя:** прямой `node:sqlite` в `todo.db` из athena-brain убран — `apps/telegram-bot/src/clients/chronos-client.ts` работает через REST `/api/*`, `services/hermes/apps/hermes-cli/src/mentor.ts` переведён на REST `chronos-api` (2026-12-09, чек-лист шагов — в описании карточки). Единый `chronos-sdk` как разделяемый пакет создан (`@chronos/sdk`, задача `01871aa9`); перевод потребителей на него — следующий шаг, пока канон — REST-контракт ADR-0011.

---

## ⚡ Веха 2.6: Zero-Trust Task Leases, Fencing & Durable Execution (ADR-0013) — В РАЗРАБОТКЕ

- [x] **Task Leases в SQLite SSOT (Волна 1):**
  - Миграция `0013_task_leases.sql` (`task_id`, `holder`, `generation`, `expires_at`, `created_at`) в одной транзакции с `revision`.
  - Ликвидация внешнего `locks.json` в пользу ACID-транзакций в SQLite (`SqliteLeaseManager`, ADR-0013).
- [x] **Fencing Tokens & Heartbeat:**
  - `chronos__get_context` возвращает fencing-токен `lease_generation`.
  - Мутации (`chronos__update_subtask`, `chronos__run_gate`, `chronos__finalize_task`) отклоняются без валидного `lease_generation` (защита от зомби-воркеров, кейс c22; live-верифицировано 2026-10-16: `FENCING_TOKEN_REQUIRED` на мутацию с активным lease).
  - Инструменты MCP `chronos__renew_lease` и `chronos__release_lease` с heartbeat-продлением; TTL поднят с 300 до 1800 с (задача `7bdf98d9`).
- [x] **Idempotency Keys:**
  - Таблица `idempotency_keys` (`key`, `operation`, `result_json`, `created_at`).
  - Защита от двойного `finalize_task` и дублирования подзадач при ретраях оркестратора (кейс c21).
- [x] **Интеграция с Durable Orchestrator (Temporal / Волна 3):**
  - Поддержка связки с workflow-рантаймом Temporal (`SolveTaskWorkflow` / `CoordinatorWorkflow` в `aegis-harness`, ADR-0009).
  - Outbox-события `chronos.card_moved.v1` в NATS JetStream для бессерверного запуска workflow.
  - Обязательная проверка PASS-квитанции `VerificationStore` перед переводом в Done (`finalize_task`).
- [x] **Устранение расхождений миграций и раннеров (Волна 0):**
  - [x] Единая переменная `CHRONOS_MIGRATIONS_DIR` + манифест-паритет `manifest.json` (файлы+sha384) в `ops/tools/schema-check.py`; wheel-тест в чистом venv сделан (`ops/tools/check-wheel-install.py`, задача `9e813c5f`, в CI).
  - [x] Паритет раннеров (Rust/Python) по sha384 (`tests/schema-contract.test.cjs` + `ops/tools/schema-check.py`); легаси Electron-мигратор удалён (`apps/desktop/electron`, задача `a7e1bb3d`), legacy-shim перенесён в `db.rs` и Python-стор.
  - [x] Автоматическая генерация снапшота инструментов: `ops/tools/generate-tools-snapshot.py` (`--check` в CI) → `apps/chronos-mcp/tools.snapshot.json`.
  - [x] Снапшоты `todo.db` перед накатом (`ops/backup/backup.py`, `VACUUM INTO`) + тест целостности/отката (`test_db_snapshots_and_integrity.py`); integrity-проверка после restore из UI-импорта (`PRAGMA quick_check` после COMMIT, задача `180e78a3`); CSP-meta в web-превью с байт-тестом равенства SSOT — сделано (задача `6a5c8eb0`, веха 2.7 ниже).
- [ ] **Детализация Wave 1–4 (улучшение 2026-10-09):** heartbeat каждые TTL/3, lease-reaper, outbox `chronos.card_moved.v1`, методика M1 по `x-worker-id` + ABAB, O-минус file-checkpoint до Temporal, очереди/лимиты/mTLS/codec/SLO, кэш-формат `talos-gate-json/v1` — см. карточки `aegis-harness` (Волны 0–4 + desktop).

---

## 📦 Веха 2.7: Chronos Desktop Product + Token Security (Волна 5, независима)

- [x] **Export/Import:** JSON full-backup + Markdown-экспорт, import, round-trip тесты (задачи `e22d2f16`/`c87a71da`/`1c42d996`); dry-run импорта (preview-план без COMMIT + UI-чекбокс) — задача `99ae32a9`.
- [x] **Quick Capture:** `Win+Alt+N` (`Super+Alt+N`, tauri-plugin-global-shortcut), отдельное окно быстрого захвата + пункт трей-меню (задача `9e28c199`).
- [ ] **Подпись и обновления:** Authenticode MSI/NSIS, Tauri Updater staged 10%→100%.
- [x] **CSP единый:**
  - [x] CSP SSOT в `tauri.conf.json` (`app.security.csp`) + контракт ключевых директив (`tests/csp-contract.test.mjs`: default-src/connect-src 'self', object-src 'none').
  - [x] CSP-meta в `apps/desktop/index.html` из SSOT (web-превью; Tauri инжектит заголовок в webview) + тест байт-в-байт равенства meta ↔ SSOT (пересечение политик — расхождение сломало бы один из режимов).
- [x] **OAuth-токен:** Windows Credential Manager (`secure-store`/DPAPI через keyring-команды Tauri), миграция из localStorage с удалением legacy, запрет `localStorage.*token` тестом (задача `618a6d41`).
- [x] **Снапшоты БД:** ротация 10, `integrity_check` после restore (задачи `3712a96c`/`180e78a3`).

---

## 🌟 Веха 3: Мультиплатформенность (v1.0.0) — БУДУЩЕЕ

- [ ] **Tauri Mobile (Android & iOS):**
  - Адаптация интерфейса под сенсорные экраны, мобильный SQLite (`sqlx` / `sqlite`), нативные виджеты.
- [ ] **Сквозное P2P шифрование (E2EE):**
  - Возможность прямой синхронизации устройств по локальной сети без облачных посредников.
- [ ] **Расширенная аналитика:**
  - Графики сгорания задач (Burndown Chart), кумулятивная диаграмма потока (Cumulative Flow Diagram).
