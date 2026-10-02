# 🗺️ Дорожная карта (Roadmap)

Стратегический план развития Chronosmanager: от базового локального канбан-приложения к автономной экосистеме продуктивности.

---

## 🏁 Веха 0: Фундамент и первый релиз (v0.1.0) — ✅ ВЫПОЛНЕНО

- [x] **Миграция на Tauri 2:** полный отказ от Electron в прод-пайплайне в пользу легковесного Rust-рантайма.
- [x] **SQLite как единый источник правды (SSOT):** версионированные миграции 0001–0011, иммутабельная схема.
- [x] **Kanban Lifecycle Engine:** канонические роли `todo → ready → in_progress → blocked → done`, WIP-лимиты.
- [x] **Календарное планирование:** интерактивные сетки месяца, недели и дня, движок повторений задач (daily, weekly, monthly, weekdays).
- [x] **Pomodoro-таймер:** сессии глубокого фокуса, интеграция со статистикой и нативными уведомлениями Windows.
- [x] **Многослойное хранилище:** локальный SQLite, облачный Supabase Realtime, Cloudflare D1, браузерный fallback.
- [x] **Интернационализация (i18n):** 6 языков (RU, EN, DE, FR, ES, PL) со 100% паритетом словарей.
- [x] **Автоматизация сборки:** сборка NSIS `.exe` и MSI пакетов через GitHub Actions и релизная публикация.

---

## 🚀 Веха 1: Мобильность данных и интеграции (v0.2.0) — В РАЗРАБОТКЕ

- [ ] **Экспорт и импорт досок:**
  - Полный бэкап данных в формате JSON.
  - Экспорт структуры досок и карточек в чистый Markdown (для Logseq, Notion, локальных заметок).
  - Восстановление и перенос досок между устройствами.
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
  - Создание локальных резервных копий `%APPDATA%\com.kanbantodo.app\backups\` перед накатом миграций.
- [ ] **Разрешение конфликтов офлайн-синхронизации:**
  - Двустороннее слияние изменений при длительной работе без сети с алгоритмом Last-Write-Wins (LWW) на уровне полей.

---

## 🧩 Веха 2.5: Монорепо и Aegis ops-контур — В РАЗРАБОТКЕ

- [x] **Единый SSOT схемы:** перенос миграций в `packages/db-schema/` (одна копия для Rust/Node/Python раннеров, [ADR-0008](adr/0008-monorepo-taxonomy-db-schema-ssot.md)).
- [x] **Доменное ядро:** `packages/core` (`@chronos/core`) — типы, авто-архив, корзина, повторения, move-guards без I/O.
- [x] **Расселение GUI:** `packages/i18n`, `ui`, `store`, `storage`, `features/*`; `apps/desktop` (src-tauri + electron + entrypoint).
- [x] **Python-контур (эта сторона):** `apps/chronos-mcp` + `packages/chronos-store` перенесены из talos (uv-workspace); chronos-store читает SSOT миграций, вшитая копия удалена; `ops/db/migrate.py` (ex `tools/db-migrate`) + `ops/tools/schema-check.py` заменили одноразовые скрипты; gate-инструменты деградируют без talos-пакетов.
- [ ] **Зачистка talos:** удаление копий в `integrity/talos` + перевод потребителей (cli.py, CI editable-installs, mcp-registry/chronos.json) на chronosmanager — отдельный PR в talos (требует пуша chronosmanager для git-инсталла).
- [x] **Серверный контур Aegis (ops-meta, [ADR-0011] aegis-platform):** схема `16_chronos.sql` (роль `chronos_app`, аудит, seeds `aegis-platform`), домен `chronos` в `aegis_event_bus`, NATS-пользователь, compose-профиль `chronos`, Caddy `/chronos/*`, реестры и наблюдаемость — закоммичено в aegis-platform (bc15cac). Скелет `services/chronos-api` (/healthz, /metrics, MCP streamable-HTTP — E2E проверен) — здесь.
- [ ] **chronos-api v0.2:** PG-адаптер `ChronosPgTaskStore` + издатель/потребитель шины (outbox), сборка и публикация образа.
- [ ] **CLI/TUI:** `aegis task ls/add/move/done` с `--aggregate`, `link_commit_task` на карточках chronos, канбан-вкладка в TUI.
- [ ] **Миграция второго писателя:** `athena-brain/chronos-client.ts` (прямой `node:sqlite` в `todo.db`) → `chronos-sdk`.

---

## 🌟 Веха 3: Мультиплатформенность (v1.0.0) — БУДУЩЕЕ

- [ ] **Tauri Mobile (Android & iOS):**
  - Адаптация интерфейса под сенсорные экраны, мобильный SQLite (`sqlx` / `sqlite`), нативные виджеты.
- [ ] **Сквозное P2P шифрование (E2EE):**
  - Возможность прямой синхронизации устройств по локальной сети без облачных посредников.
- [ ] **Расширенная аналитика:**
  - Графики сгорания задач (Burndown Chart), кумулятивная диаграмма потока (Cumulative Flow Diagram).
