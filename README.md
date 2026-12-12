# ⏱️ Chronosmanager

> **Offline-first desktop Kanban + Calendar. Single source of truth for your tasks.**  
> Полнофункциональное десктопное приложение для продуктивности: канбан-доски с drag-and-drop, календарное планирование, повторяющиеся задачи, Pomodoro-таймер и единый источник правды на базе локальной SQLite БД (`todo.db`). Работает полностью автономно без интернета; опционально поддерживает синхронизацию с облаком (Supabase Realtime / Cloudflare D1).

---

<div align="center">

[![CI](https://github.com/yoffensx/chronosmanager-todo/actions/workflows/ci.yml/badge.svg)](https://github.com/yoffensx/chronosmanager-todo/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/yoffensx/chronosmanager-todo?label=Release&logo=github&color=blue)](https://github.com/yoffensx/chronosmanager-todo/releases/latest)
[![Tauri 2](https://img.shields.io/badge/desktop-Tauri%202.12-FFC131?logo=tauri&logoColor=black)](https://tauri.app)
[![Rust](https://img.shields.io/badge/backend-Rust%202021-DEA584?logo=rust&logoColor=black)](https://www.rust-lang.org)
[![React 18](https://img.shields.io/badge/frontend-React%2018-61dafb?logo=react&logoColor=black)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/lang-TypeScript%205-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tailwind CSS v4](https://img.shields.io/badge/styles-Tailwind%20v4-38bdf8?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![SQLite](https://img.shields.io/badge/storage-SQLite%20SSOT-003b57?logo=sqlite&logoColor=white)](docs/STORAGE.md)
[![Platform: Windows](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0078d4?logo=windows&logoColor=white)](https://github.com/yoffensx/chronosmanager-todo/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

[📦 Скачать релиз](#-установка-и-загрузка-windows) • [✨ Возможности](#-ключевые-возможности) • [🚀 Быстрый старт](#-быстрый-старт) • [🧭 Архитектура](#-архитектура-и-поток-данных) • [🗄️ Хранилище](#️-хранилище-и-база-данных-sqlite-ssot) • [📚 Документация](#-документация)

</div>

---

## 📖 Общие сведения (About)

| Параметр | Значение |
| :--- | :--- |
| **Description** | `Offline-first desktop Kanban + Calendar — single source of truth for tasks (Tauri 2, React, SQLite)` |
| **Website** | [https://github.com/yoffensx/chronosmanager-todo/releases](https://github.com/yoffensx/chronosmanager-todo/releases) — официальные релизы установщиков (NSIS/MSI) |
| **Topics / Tags** | `tauri`, `rust`, `react`, `typescript`, `sqlite`, `kanban`, `task-management`, `calendar`, `desktop-app`, `offline-first`, `tailwindcss`, `vite`, `dnd-kit` |
| **Релизный канал** | [GitHub Releases](https://github.com/yoffensx/chronosmanager-todo/releases) — автоматическая сборка установщиков под Windows (x64) по тегам `v*` |
| **Лицензия** | [MIT License](LICENSE) © 2026 yoffensx |
| **Прод-рантайм** | **Tauri 2** (Rust + WebView2) — минимальное потребление RAM (~60-90 МБ), легковесные установщики (~3.7 МБ) |

> 💡 **Синхронизация GitHub About:** Метаданные репозитория (описание, сайт, теги тем) настроены в GitHub Settings и зафиксированы в [docs/GITHUB-ABOUT.md](docs/GITHUB-ABOUT.md).

---

## 📑 Содержание

- [Ключевые возможности](#-ключевые-возможности)
- [Интерфейс и скриншоты](#-интерфейс-и-скриншоты)
- [Установка и загрузка (Windows)](#-установка-и-загрузка-windows)
- [Быстрый старт (Разработка)](#-быстрый-старт)
- [Технологический стек](#️-технологический-стек)
- [Архитектура и поток данных](#-архитектура-и-поток-данных)
- [Хранилище и база данных (SQLite SSOT)](#️-хранилище-и-база-данных-sqlite-ssot)
- [Горячие клавиши и управление](#-горячие-клавиши-и-управление)
- [Конфигурация окружения](#-конфигурация-окружения)
- [Скрипты и автоматизация](#-скрипты-и-автоматизация)
- [Безопасность](#-безопасность)
- [Документация](#-документация)
- [Дорожная карта](#-дорожная-карта)
- [Участие в проекте](#-участие-в-проекте)
- [Лицензия и контакты](#-лицензия-и-контакты)

---

## ✨ Ключевые возможности

### 🎯 Канбан-движок нового поколения
- **Мульти-борды и группы:** неограниченное число независимых канбан-досок с группировкой, архивацией и цветовой маркировкой.
- **Плавный Drag-and-Drop:** перенос карточек между колонками и реордер внутри списков с физикой `@dnd-kit/core` и `@dnd-kit/sortable`.
- **WIP-лимиты колонок:** визуальный контроль перегрузки рабочих очередей с предупреждениями при превышении лимита (Work-In-Progress).
- **Массовые операции (Multi-Selection):** групповое выделение задач с `Shift` / `Ctrl`, пакетный перенос между колонками, пакетное архивирование и проставление меток.

### 🔄 Пятифазный жизненный цикл (Kanban Lifecycle Engine)
Канонические роли колонок строго типизированы: `todo` → `ready` → `in_progress` → `blocked` → `done` ([ADR-0006](docs/adr/0006-kanban-lifecycle.md)):
- **Авто-завершение:** перенос задачи в колонку со статусом `done` автоматически проставляет `completedAt` (ISO 8601).
- **Авто-возобновление:** возврат задачи из `done` в `in_progress` сбрасывает статус завершения.
- **Блокировки зависимостей:** задача не может перейти в работу, если её блокирующая зависимость не завершена (`findMoveBlock`).
- **Самовосстановление (Self-Healing):** при открытии повреждённой доски алгоритм `ensureLifecycleColumns` досеивает недостающие роли без нарушения порядка колонок.

### 📅 Календарь и планирование
- **Интерактивные сетки:** отображение задач в режимах «Месяц», «Неделя», «День».
- **Планирование перетаскиванием:** изменение сроков выполнения простым перетаскиванием на нужную ячейку даты.
- **Повторяющиеся задачи (Recurrence Engine):**
  - Поддержка интервалов: каждый день (`daily`), каждую неделю (`weekly`), каждый месяц (`monthly`), по выбранным дням недели (`weekdays`).
  - Защита от сдвигов конца месяца (`addMonthsClamped`): 31 января + 1 месяц = 28/29 февраля, а не 3 марта.
- **Внешние календари:** опциональная интеграция с Google Calendar (OAuth 2.0 PKCE).

### 🍅 Режим глубокого фокуса (Pomodoro)
- **Встроенный Pomodoro-таймер:** циклы фокуса (25 мин) и перерывов (5/15 мин), привязка к активной задаче.
- **Нативные системные уведомления:** интеграция с Action Center Windows через `@tauri-apps/plugin-notification`.
- **Статистика продуктивности:** учет затраченного времени (`focus_seconds`), аналитика по дням и неделям (графики Recharts).

### 🗃️ Local-First & Архитектура единого источника правды (SSOT)
- **Локальная SQLite БД:** все сущности (доски, колонки, задачи, чеклисты, метки, шаблоны) хранятся в `%APPDATA%\com.kanbantodo.app\todo.db`.
- **Иммутабельные миграции (0001–0015):** транзакционное обновление схемы с контрактом паритета раннеров (`tests/schema-contract.test.cjs`) и автоматическим бэкапом БД перед накатом.
- **Agent-Ready MCP:** внешний Chronos MCP (`talos`) работает с той же базой данных через переменную `CHRONOS_DB_PATH`, синхронизируя человека и AI-агентов.

### 💾 Бэкапы, экспорт и импорт (chronos-backup v1)
- **Автоматические бэкапы БД:** снапшот `VACUUM INTO` перед накатом миграций (ротация 10) и периодический авто-снапшот каждые 6 часов во время работы (ротация 20) в `backups/` — сбой миграции или порча данных не означает потерю.
- **Полный JSON-бэкап и восстановление:** «Настройки → Бэкап и перенос» — экспорт всех досок/задач/подзадач/меток/календарей/шаблонов в версионированный JSON (`chronos-backup` v1); импорт с fail-closed валидацией, автоматическим pre-import снапшотом БД и проверкой целостности (`PRAGMA quick_check`) после восстановления.
- **Markdown-экспорт для заметок:** все доски в один `.md` (frontmatter, статусы из колонок, чекбоксы подзадач) — Logseq/Notion-ready.

### 🎨 Интерфейс и эргономика
- **Темы оформления:** глубокая тёмная тема (по умолчанию), светлая тема, акцентная оранжево-монохромная палитра.
- **Пакетная история (Undo / Redo):** полноценный стек отмены действий (`Ctrl+Z` / `Ctrl+Y`) с группировкой составных операций.
- **Корзина с безопасным удалением:** двухэтапное удаление (soft delete → корзина) с автоочисткой по таймеру и мгновенным восстановлением.
- **Интернационализация (i18n):** 6 языков (русский, английский, немецкий, французский, испанский, польский) со 100% паритетом ключей.

---

## 🖼️ Интерфейс и скриншоты

> Скриншоты интерфейса располагаются в директории `assets/screenshots/`.

| Канбан-доска (Kanban View) | Календарное планирование (Calendar) | Карточка задачи (Task Details) |
| :---: | :---: | :---: |
| ![Kanban View](assets/screenshots/kanban.png) | ![Calendar View](assets/screenshots/calendar.png) | ![Task Details](assets/screenshots/task-dialog.png) |
| *Колонки, WIP-лимиты, бейджи приоритетов* | *Месячная сетка, распределение дедлайнов* | *Markdown, чеклисты подзадач, повторы* |

---

## 💾 Установка и загрузка (Windows)

Готовые бинарные сборки для Windows 10/11 (x64) доступны на странице релизов:

### 📦 [Скачать Chronosmanager v0.1.0](https://github.com/yoffensx/chronosmanager-todo/releases/tag/v0.1.0)

| Файл | Тип | Размер | Описание |
| :--- | :---: | :---: | :--- |
| **[Chronosmanager_0.1.0_x64-setup.exe](https://github.com/yoffensx/chronosmanager-todo/releases/download/v0.1.0/Chronosmanager_0.1.0_x64-setup.exe)** | NSIS Installer | `~3.7 МБ` | Рекомендуемый автономный установщик для персонального использования |
| **[Chronosmanager_0.1.0_x64_en-US.msi](https://github.com/yoffensx/chronosmanager-todo/releases/download/v0.1.0/Chronosmanager_0.1.0_x64_en-US.msi)** | Windows Installer | `~4.6 МБ` | Корпоративный пакет Windows Installer (GPO / SCCM / тихая установка) |

### Системные требования:
- **Операционная система:** Windows 10 (версия 1809+) или Windows 11 (64-bit).
- **Среда выполнения WebView2:** предустановлена в Windows 10 и 11 (при отсутствии устанавливается автоматически через Microsoft Evergreen Bootstrapper).
- **Оперативная память:** от 120 МБ.
- **Дисковое пространство:** ~25 МБ.

---

## 🚀 Быстрый старт

### Требования к окружению разработчика:
- **Node.js** 22+ или 24 LTS
- **pnpm** 10+ или 11
- **Rust Toolchain** stable (`rustc`, `cargo`)
- **Visual Studio C++ Build Tools** (с компонентом Windows SDK)

### 1. Клонирование и установка зависимостей
```bash
git clone https://github.com/yoffensx/chronosmanager-todo.git
cd chronosmanager-todo
pnpm install
```

### 2. Запуск в режиме разработки

#### Вариант A: Нативное десктопное приложение (Tauri + SQLite)
```bash
pnpm dev
# Эквивалентно: pnpm tauri dev
```
*Запустит Vite Dev Server на локальном порту, скомпилирует Rust-бэкенд и откроет нативное окно Windows WebView2 с подключением к SQLite.*

#### Вариант B: Веб-превью в браузере (быстрый UI-прогон)
```bash
pnpm dev:vite
# Доступно по адресу: http://localhost:3000
```
*Использует `web-fallback.ts` (localStorage) без необходимости компиляции Rust.*

### 3. Сборка релизных установщиков
```bash
pnpm build:win
# Результат сборки: apps/desktop/src-tauri/target/release/bundle/nsis/ и bundle/msi/
```

---

## 🏗️ Технологический стек

```text
┌────────────────────────────────────────────────────────────────────────┐
│                          PRESENTATION LAYER                            │
│  React 18 · TypeScript 5 · Vite 6 · Tailwind CSS v4 · Motion (Framer)  │
│  @dnd-kit (Sortable/Core) · Zustand 5 · Lucide Icons · Recharts       │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ IPC Bridge (@tauri-apps/api)
┌───────────────────────────────────▼────────────────────────────────────┐
│                           STORAGE ADAPTERS                             │
│  tauri-sql.ts (SQLite SSOT) ──► supabase-sync.ts ──► cloudflare-d1-sync│
│  web-fallback.ts (In-Browser LocalStorage Fallback)                    │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ Direct Rust FFI / Tauri Plugin SQL
┌───────────────────────────────────▼────────────────────────────────────┐
│                         TAURI 2 (RUST CORE)                            │
│  tauri 2.12 · tauri-plugin-sql (SQLite 3.46) · sqlx 0.8               │
│  tauri-plugin-notification · tauri-plugin-autostart · windows-sys      │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ File System I/O
┌───────────────────────────────────▼────────────────────────────────────┐
│                         PERSISTENCE ENGINE                             │
│  Local SQLite: %APPDATA%\com.kanbantodo.app\todo.db                   │
│  Migrations 0001..0011 (Immutable SQL Schema)                         │
└────────────────────────────────────────────────────────────────────────┘
```

| Компонент | Технология | Роль в проекте |
| :--- | :--- | :--- |
| **Desktop Core** | [Tauri 2.12](https://tauri.app) | Системный рантайм, интеграция с Windows WebView2, Tray, нативные окна, уведомления |
| **Backend / Rust** | [Rust 2021](https://www.rust-lang.org) | Управление процессами, безопасность IPC, нативный батч-выполнитель `sql_batch` |
| **База данных** | [SQLite 3](https://www.sqlite.org) | Локальное хранилище данных, строгие внешние ключи, транзакционность |
| **Frontend UI** | [React 18.3](https://react.dev) | Компонентная модель интерфейса, хуки, мемоизация |
| **Типизация** | [TypeScript 5.7](https://www.typescriptlang.org) | Строгая статическая типизация, интерфейсы хранилища, контракты сущностей |
| **Стилизация** | [Tailwind CSS v4](https://tailwindcss.com) | Современный CSS-движок, переменные тем, адаптивная верстка |
| **Drag-and-Drop** | [@dnd-kit](https://dndkit.com) | Доступный и высокопроизводительный DnD для карточек и колонок |
| **Стейт-менеджер** | [Zustand 5](https://zustand.docs.pmnd.rs) | Минималистичное реактивное состояние с плагином пакетного Undo/Redo |
| **Анимации** | [Motion](https://motion.dev) | Плавные переходы состояний, диалоги, выпадающие списки |
| **Сборщик** | [Vite 6](https://vite.dev) | Мгновенный HMR при разработке, Rollup для оптимизированного прод-бандла |

---

## 🧭 Архитектура и поток данных

Архитектура Chronosmanager построена на принципах **гексагонального разделения (Ports & Adapters)** и изоляции интерфейса от деталей реализации хранилища:

1. **Storage Interface (`packages/storage/src/index.ts`):**  
   Интерфейс `Storage` декларирует контракты для операций над всеми доменами: доски, колонки, задачи, чеклисты, метки, календари, шаблоны.
2. **Адаптер по умолчанию — `tauri-sql.ts`:**  
   В десктопном приложении все вызовы направляются в SQLite через плагин `tauri-plugin-sql`. Запросы нормализуются с плейсхолдерами `?`, сложные транзакции исполняются через кастомную команду `sql_batch`.
3. **Облачные адаптеры (Sync Layer):**  
   - `supabase-sync.ts`: удаленная репликация в PostgreSQL Supabase с Realtime WebSocket-подпиской.
   - `cloudflare-d1-sync.ts`: работа с распределенной БД Cloudflare D1 на Edge Workers.
   - Серверная часть облака живёт в этом репозитории: Edge Functions — `services/edge-*`, их миграции и `config.toml` — `ops/db/supabase/` (деплой — Supabase CLI; ADR-0012).
4. **Контур искусственного интеллекта (MCP Bridge):**  
   Внешние AI-ассистенты (через Python Chronos MCP в экосистеме `talos`) подключаются напрямую к тому же файлу `todo.db`, исключая рассинхронизацию между действиями пользователя и автоматикой.

---

## 🗄️ Хранилище и база данных (SQLite SSOT)

### Разрешение пути к БД:
1. **Штатный путь Windows:** `%APPDATA%\com.kanbantodo.app\todo.db` (определяется идентификатором приложения `com.kanbantodo.app`).
2. **Переопределение через окружение:** переменная `CHRONOS_DB_PATH`. Если она задана, и Rust-бэкенд, и Python MCP-сервер используют указанный файл.

### Схема таблиц:
- `boards` — канбан-доски (название, цвет, позиция, дата архивации, группа).
- `columns` — колонки (привязка к доске, имя, позиция, WIP-лимит, каноническая роль `kind`).
- `tasks` — задачи (заголовок, описание Markdown, дедлайн, время, приоритет, порядок, зависимости, повторы, завершение).
- `subtasks` — подзадачи чеклиста с флагом `done` и порядком сортировки.
- `labels` и `task_labels` — глобальный каталог меток и связующая M2M таблица.
- `calendars` и `calendar_events` — локальные и синхронизированные календарные события.
- `templates` и `board_templates` — шаблоны повторяющихся задач и структуры досок.

### Реестр миграций (`packages/db-schema/migrations/`):
- `0001_initial_schema.sql` — базовые таблицы досок, колонок, задач, меток и подзадач.
- `0002_calendars.sql` — календарные события и интеграция с дедлайнами.
- `0003_focus_seconds.sql` — счетчики затраченного времени Pomodoro.
- `0004_task_due_time.sql` — точные временные метки задач.
- `0005_templates.sql` — сохранение шаблонов задач.
- `0006_column_kind.sql` — введение канонических ролей колонок (`todo`, `in_progress`, `blocked`, `done`).
- `0007_ready_column.sql` — добавление промежуточного состояния `ready` (готово к работе).
- `0008_canonical_names.sql` — стандартизация английских системных имен колонок.
- `0009_board_groups_archive.sql` — группы досок и архивация.
- `0010_board_templates.sql` — шаблоны целых досок с предустановленной структурой.
- `0011_task_recurrence_dependencies.sql` — граф зависимостей между задачами и расширенные параметры повторений.

> 🔒 **Инвариант иммутабельности:** Файлы миграций после релиза строго неизменяемы. Любое расширение схемы оформляется новой миграцией `NNNN_*.sql` и регистрируется в раннере `apps/desktop/src-tauri/src/db.rs` (паритет с Python-стором — `test_migration_parity.py`), что валидируется тестом `tests/schema-contract.test.cjs`.

---

## ⌨️ Горячие клавиши и управление

| Сочетание клавиш | Действие |
| :--- | :--- |
| `Ctrl + K` / `Cmd + K` | Открыть командную палитру (Command Palette) |
| `N` | Быстрое создание новой задачи (Quick Add) |
| `/` | Фокус на поле поиска задач |
| `Ctrl + Z` | Отмена последнего действия (Undo) |
| `Ctrl + Y` / `Ctrl + Shift + Z` | Повтор отмененного действия (Redo) |
| `Escape` | Закрыть модальное окно или сбросить фильтры |
| `Shift + Клик` | Выделение диапазона задач для массовой обработки |
| `Ctrl + Клик` | Добавление задачи к текущему выделению |

---

## ⚙️ Конфигурация окружения

Создайте файл `.env` в корне проекта на основе `.env.example`:

```ini
# Облачная синхронизация Supabase (опционально)
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=eyJhbGciOi...

# Google Calendar OAuth 2.0 Client ID (опционально)
VITE_GOOGLE_CLIENT_ID=your-google-client-id.apps.googleusercontent.com

# Экспериментальный синк Cloudflare D1
VITE_USE_CLOUDFLARE_D1=false

# Переопределение абсолютного пути к локальной БД SQLite
# CHRONOS_DB_PATH=C:\CustomData\my-todo.db
```

*Приложение полностью функционально при пустом файле `.env` в автономном offline-режиме.*

---

## 📜 Скрипты и автоматизация

| Команда | Описание |
| :--- | :--- |
| `pnpm dev` | Запуск десктопного приложения в режиме разработки (Tauri 2 + SQLite) |
| `pnpm dev:vite` | Запуск легковесного веб-превью в браузере (порт 3000, localStorage) |
| `pnpm build` | Полная сборка фронтенда: проверка типов TypeScript + сборка Vite |
| `pnpm build:win` | Сборка дистрибутивов Windows (NSIS `.exe` + MSI) через Tauri CLI |
| `pnpm typecheck` | Статическая проверка типов проекта (`tsc --noEmit`) |
| `pnpm test` | Запуск полного тестового набора: Node contract tests + tsx domain tests + Vitest |
| `cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml` | Проверка компилируемости Rust-бэкенда |
| `cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings` | Статический анализ Rust с запретом предупреждений |
| `pnpm tauri icon assets/icons/icon-source.png --output apps/desktop/src-tauri/icons` | Автоматическая генерация иконок всех форматов из мастер-файла |

---

## 🔒 Безопасность

- **Content Security Policy (CSP):** Строгая политика CSP задается синхронно в `apps/desktop/src-tauri/tauri.conf.json` и HTML-метатеге сборки (`vite.config.ts`), блокируя внедрение посторонних скриптов.
- **Минимизация IPC:** В Tauri 2 доступ к системным API ограничен манифестами разрешений (`apps/desktop/src-tauri/capabilities/`). Запрещен прямой ввод сырого SQL из недоверенных источников.
- **Хранение токенов:** Токены Google Calendar и сессии Supabase изолированы; учетные данные никогда не отправляются на сторонние серверы телеметрии.
- Подробнее о модели угроз: [docs/SECURITY.md](docs/SECURITY.md) и [SECURITY.md](SECURITY.md).

---

## 📚 Документация

Вся инженерная документация проекта собрана в каталоге [`docs/`](docs/README.md):

| Документ | Содержание |
| :--- | :--- |
| [docs/README.md](docs/README.md) | Главный каталог и индекс всей прод-документации |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Детальное описание слоев, IPC, шины событий и моделей рантаймов |
| [docs/STORAGE.md](docs/STORAGE.md) | Регламент работы с адаптерами БД, SQLite SSOT, миграциями и восстановлением |
| [docs/SECURITY.md](docs/SECURITY.md) | Политика безопасности, модель угроз, аудит зависимостей и CSP |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Руководство контрибьютора: организация ветвления, кодстайл, запуск тестов |
| [docs/RELEASE.md](docs/RELEASE.md) | Процесс подготовки релизов, версионирование SemVer, подпись артефактов |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Дорожная карта развития проекта, приоритеты и следующие майлстоуны |
| [docs/GITHUB-ABOUT.md](docs/GITHUB-ABOUT.md) | Канонический регламент заполнения About, тегов и метаданных в GitHub |
| [docs/adr/](docs/adr/) | Архитектурные решения (ADR 0000–0012): SSOT, миграции, Tauri, монорепо, релизы |
| [AGENTS.md](AGENTS.md) | Единый регламент для AI-агентов (Antigravity, OpenCode, Claude Code) |
| [CHANGELOG.md](CHANGELOG.md) | История изменений проекта по стандарту Keep a Changelog |

---

## 🗺️ Дорожная карта (Roadmap)

### Выполнено в v0.1.0:
- [x] Полный переход на Tauri 2 как единственный десктопный рантайм.
- [x] Единый источник правды (SSOT) на SQLite с версионированными миграциями 0001–0011.
- [x] Канонический пятифазный жизненный цикл колонок (`todo` → `ready` → `in_progress` → `blocked` → `done`).
- [x] Календарное планирование с поддержкой повторяющихся задач и защитой дат.
- [x] Встроенный Pomodoro-таймер с нативными Windows-уведомлениями.
- [x] Автоматизация релизов Windows NSIS/MSI через GitHub Actions.
- [x] Экспорт досок: полный JSON-бэкап (chronos-backup v1) и Markdown; импорт с pre-import снапшотом БД.
- [x] Автоматические снапшоты БД перед миграциями (VACUUM INTO, ротация 10 копий).

### В разработке:
- [ ] Merge-импорт (перенос досок без замены всех данных) и экспорт из web-fallback.
- [ ] Цифровая подпись исполняемых файлов (Windows Code Signing) и автоматическое обновление через Tauri Updater.
- [ ] Поддержка мобильных клиентов (Tauri Mobile для Android и iOS).

---

## 📦 Релизы и версионирование

- **Канал распространения:** официальные сборки публикуются на странице [GitHub Releases](https://github.com/yoffensx/chronosmanager-todo/releases).
- **Схема версионирования:** Семантическое версионирование (SemVer: `MAJOR.MINOR.PATCH`).
- **Синхронизация версий:** При каждом релизе номер версии обновляется синхронно в `package.json`, `apps/desktop/src-tauri/tauri.conf.json` и `apps/desktop/src-tauri/Cargo.toml`.
- npm-публикация пакетов отсутствует (приложение не является библиотекой).

---

## 🤝 Участие в проекте

Мы приветствуем вклад в развитие Chronosmanager!

1. Сделайте Fork репозитория.
2. Создайте функциональную ветку (`git checkout -b feature/amazing-feature`).
3. Убедитесь, что все тесты и линтеры проходят успешно:
   ```bash
   pnpm typecheck
   pnpm test
   cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings
   ```
4. Зафиксируйте изменения (`git commit -m 'feat: add amazing feature'`).
5. Отправьте ветку в origin (`git push origin feature/amazing-feature`).
6. Откройте Pull Request по установленному [шаблону PR](.github/PULL_REQUEST_TEMPLATE.md).

Подробные правила: [CONTRIBUTING.md](CONTRIBUTING.md).

---

## 🆘 Поддержка и обратная связь

- 🐛 **Нашли баг или есть идея фичи?** Создайте тикет в [GitHub Issues](https://github.com/yoffensx/chronosmanager-todo/issues).
- 💬 **Обсуждения и вопросы:** раздел [Discussions](https://github.com/yoffensx/chronosmanager-todo/discussions).
- 📖 **Инженерные руководства:** документация в папке [`docs/`](docs/README.md).

---

## 📄 Лицензия

Проект распространяется под свободной лицензией **[MIT](LICENSE)** © 2026 yoffensx.
