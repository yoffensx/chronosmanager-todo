# 🧭 Архитектура Chronosmanager

Документ описывает системную архитектуру, многослойную модель, поток данных и рантаймы Chronosmanager.

---

## 1. Концептуальная модель слоёв

Приложение спроектировано по принципам **гексагональной архитектуры (Ports & Adapters)**, что позволяет отделить доменную логику и пользовательский интерфейс от деталей низкоуровневого хранения данных.

```text
┌────────────────────────────────────────────────────────────────────────┐
│                        1. PRESENTATION LAYER                           │
│  React 18 · TypeScript · Tailwind CSS v4 · Motion · Lucide Icons       │
│  gui/features/ (kanban, calendar, pomodoro, auth, settings)            │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ Hooks & Actions
┌───────────────────────────────────▼────────────────────────────────────┐
│                       2. APPLICATION STATE LAYER                       │
│  Zustand Store (boards-slice, tasks-slice, calendar-slice, ...)        │
│  Undo/Redo History Manager (withUndoBatch, deep cloning)               │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ Storage Port Interface
┌───────────────────────────────────▼────────────────────────────────────┐
│                        3. STORAGE ADAPTERS                             │
│  tauri-sql.ts (Desktop SQLite)  ───►  supabase-sync.ts (PostgreSQL)    │
│  cloudflare-d1-sync.ts (Edge D1) ──►  web-fallback.ts (LocalStorage)   │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ IPC / Tauri FFI / REST
┌───────────────────────────────────▼────────────────────────────────────┐
│                     4. DESKTOP RUNTIME (TAURI 2)                       │
│  src-tauri/ (Rust Core + WebView2 Engine)                              │
│  tauri-plugin-sql · sql_batch command · notifications · autostart      │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ File System Driver
┌───────────────────────────────────▼────────────────────────────────────┐
│                     5. PERSISTENCE ENGINE (SSOT)                       │
│  %APPDATA%\com.kanbantodo.app\todo.db                                  │
│  Versioned Migrations 0001..0011 (Immutable SQL)                       │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Обзор рантаймов

| Рантайм | Статус | Технологический стек | Основное назначение |
| :--- | :---: | :--- | :--- |
| **Tauri 2** | ✅ **Default (Prod + Dev)** | Rust 2021 + Windows WebView2 (`src-tauri/`) | Основной прод-рантайм десктопного приложения. Доступ к нативной файловой системе, SQLite через `tauri-plugin-sql`, tray-меню, системные уведомления, автозапуск. |
| **Web (Vite)** | ✅ **Превью** | Vite 6 + Browser (`gui/`) | Быстрая разработка и тестирование UI-компонентов без компиляции Rust. Данные изолированы в `web-fallback.ts` (localStorage). |
| **Electron** | ⚠️ **Архивный** | Electron v42 (`electron/`) | Выведен из сборочного пайплайна. Исходники сохранены исключительно как второй раннер миграций для тестирования контракта схемы `tests/schema-contract.test.cjs`. |

См. [ADR-0001: Tauri 2 — единственный прод-рантайм](adr/0001-tauri-runtime.md).

---

## 3. Поток данных и выбор адаптера хранилища

При старте приложения фабрика хранилища (`gui/shared/storage/index.ts`) инициализирует конкретную реализацию интерфейса `Storage`:

```mermaid
flowchart TD
    Start([Запуск приложения]) --> CheckTauri{Рантайм Tauri 2?}
    CheckTauri -- Да --> InitTauriSQL[Инициализация tauri-sql.ts<br/>Подключение к SQLite todo.db]
    CheckTauri -- Нет --> CheckSupabase{Заданы VITE_SUPABASE_URL<br/>и активна сессия?}
    CheckSupabase -- Да --> InitSupabase[Инициализация supabase-sync.ts<br/>PostgreSQL + Realtime WebSocket]
    CheckSupabase -- Нет --> CheckD1{VITE_USE_CLOUDFLARE_D1 == true?}
    CheckD1 -- Да --> InitD1[Инициализация cloudflare-d1-sync.ts<br/>Cloudflare D1 Worker]
    CheckD1 -- Нет --> InitFallback[Инициализация web-fallback.ts<br/>Браузерный localStorage]

    InitTauriSQL --> SelfHeal[Проверка lifecycle-колонок<br/>ensureLifecycleColumns]
    InitSupabase --> SelfHeal
    InitD1 --> SelfHeal
    InitFallback --> SelfHeal

    SelfHeal --> LoadState[Загрузка снапшота в Zustand<br/>snapshotToState]
    LoadState --> Ready([UI готов к работе])
```

---

## 4. Контракты нативного взаимодействия (Tauri IPC)

В десктопном режиме фронтенд взаимодействует с бэкендом через строго типизированные каналы:

1. **`tauri-plugin-sql`:**
   - Выполнение SELECT-запросов и единичных мутаций (INSERT/UPDATE/DELETE).
   - Автоматическая трансляция параметров и защита от SQL-инъекций.
2. **Кастомная команда `sql_batch` (`src-tauri/src/commands/mod.rs`):**
   - Выполнение пачки SQL-запросов внутри единой транзакции SQLite `BEGIN TRANSACTION ... COMMIT`.
   - Используется при тяжелых операциях (массовое перемещение задач, переупорядочивание колонок, импорт).
3. **`tauri-plugin-notification`:**
   - Отправка нативных всплывающих уведомлений ОС Windows по завершении таймера Pomodoro или приближении дедлайна.
4. **`tauri-plugin-autostart`:**
   - Управление автозапуском приложения при старте операционной системы через реестр Windows.

---

## 5. Интеграция с внешними AI-агентами (Chronos MCP)

Chronosmanager изначально спроектирован для совместной работы человека и автономных AI-агентов:

- **Общая база данных:** Внешний Chronos MCP (репозиторий `talos`, пакет `apps/talos-orchestrator`) читает и пишет в тот же файл `todo.db`.
- **Переменная `CHRONOS_DB_PATH`:** Задает единый абсолютный путь к файлу БД, предотвращая создание изолированных форков данных.
- **Синхронизация состояния:** При изменениях, внесенных агентом в БД, фронтенд синхронизирует состояние при фокусе окна или повторной выборке данных.
