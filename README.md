# ⏱️ Chronosmanager

> **Offline-first desktop Kanban + Calendar. Single source of truth for tasks.**
> Десктопное приложение для управления задачами: kanban-доски с drag-and-drop, календарь (месяц/неделя), приоритеты, метки, подзадачи. Данные живут в локальном SQLite (`todo.db`) — работает без интернета, синхронизация (Supabase / Cloudflare D1) — опционально.

[![CI](https://github.com/yoffensx/chronosmanager-todo/actions/workflows/ci.yml/badge.svg)](https://github.com/yoffensx/chronosmanager-todo/actions/workflows/ci.yml)
[![Release](https://github.com/yoffensx/chronosmanager-todo/actions/workflows/release.yml/badge.svg)](https://github.com/yoffensx/chronosmanager-todo/actions/workflows/release.yml)
[![Tauri 2](https://img.shields.io/badge/desktop-Tauri%202-orange?logo=tauri)](https://tauri.app)
[![React 18](https://img.shields.io/badge/frontend-React%2018-61dafb?logo=react)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/lang-TypeScript-3178c6?logo=typescript)](https://www.typescriptlang.org)
[![SQLite](https://img.shields.io/badge/storage-SQLite-003b57?logo=sqlite)](docs/STORAGE.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

---

## 📖 About

| Поле | Значение |
| :--- | :--- |
| **Description** | Offline-first desktop Kanban + Calendar — single source of truth for tasks (Tauri 2, React, SQLite) |
| **Website** | https://github.com/yoffensx/chronosmanager-todo/releases — скачать установщики (NSIS/MSI) |
| **Topics / Tags** | `tauri` `rust` `react` `typescript` `sqlite` `kanban` `task-management` `calendar` `desktop-app` `offline-first` `tailwindcss` `vite` `dnd-kit` |
| **Packages** | установщики Windows публикуются в [GitHub Releases](https://github.com/yoffensx/chronosmanager-todo/releases) (`release.yml` → `tauri-action`, draft-релиз на каждый тег `v*`); npm-публикации нет — это приложение, а не библиотека |
| **License** | [MIT](LICENSE) |
| **Status** | active development — десктоп-рантайм по умолчанию **Tauri 2** (dev и prod) |

> **GitHub About пустой?** В шапке репозитория GitHub показывает `No description, website, or topics provided`, пока поля не заполнены в Settings. Значения выше — канонические. Как применить за 1 минуту — см. [docs/GITHUB-ABOUT.md](docs/GITHUB-ABOUT.md) (готовые команды `gh repo edit`).

---

## 📑 Содержание

- [Возможности](#-возможности)
- [Скриншоты](#-скриншоты)
- [Быстрый старт](#-быстрый-старт)
- [Установка (Windows)](#-установка-windows)
- [Технологический стек](#️-технологический-стек)
- [Архитектура](#-архитектура)
- [Хранилище и путь БД](#️-хранилище-и-путь-бд)
- [Конфигурация](#-конфигурация)
- [Скрипты](#-скрипты)
- [Безопасность](#-безопасность)
- [Документация](#-документация)
- [Дорожная карта](#-дорожная-карта)
- [Релизы и пакеты](#-релизы-и-пакеты)
- [Участие в разработке](#-участие-в-разработке)
- [Поддержка](#-поддержка)
- [Лицензия](#-лицензия)

---

## ✨ Возможности

- 📋 **Несколько kanban-досок** — колонки, карточки, WIP-лимиты
- 🖱️ **Drag-and-drop** карточек между колонками (`@dnd-kit`), реордер досок в сайдбаре
- 🏷️ **Приоритеты, дедлайны, описания (Markdown), цветные метки, подзадачи-чеклисты**
- 📅 **Календарь «Месяц» / «Неделя»** — задачи раскладываются по дедлайнам; Google Calendar (опционально, OAuth)
- 🔁 **Жизненный цикл колонок** — канонические kind-роли `todo → ready → in_progress → blocked → done` (см. [ADR-0006](docs/adr/0006-kanban-lifecycle.md)), самовосстановление набора при открытии
- 🌙 **Тёмная (по умолчанию) и светлая темы**, чёрно-бело-оранжевая палитра
- 📴 **Offline-first** — весь функционал доступен без сети; облако только как опция
- 🤖 **Agent-ready** — внешний Chronos MCP (`talos`: `mcp/chronos` + `apps/talos-orchestrator`) читает ту же `todo.db`, доска `chronosmanager-todo` — трекер самого проекта

---

## 🖼️ Скриншоты

> Скриншоты добавляются в `assets/screenshots/` и автоматически подхватываются сюда.

| Kanban | Calendar | Task dialog |
| :---: | :---: | :---: |
| `assets/screenshots/kanban.png` | `assets/screenshots/calendar.png` | `assets/screenshots/task-dialog.png` |
| *placeholder* | *placeholder* | *placeholder* |

---

## 🚀 Быстрый старт

Требуется: **Node 24 + pnpm 11**, для десктопа — **[Rust stable](https://www.rust-lang.org/tools/install)** и [системные зависимости Tauri](https://tauri.app/start/prerequisites/).

```bash
# 1. Зависимости
pnpm install

# 2a. Веб-превью (быстрая проверка UI, данные — localStorage)
pnpm dev:vite          # http://localhost:3000

# 2b. Десктоп (нативное окно + SQLite SSOT)
pnpm dev               # = pnpm tauri dev
```

Первый запуск создаёт SQLite-файл `todo.db` в пользовательской директории приложения и применяет версионированные миграции (`src-tauri/database/migrations/`).

---

## 💾 Установка (Windows)

1. Откройте [Releases](https://github.com/yoffensx/chronosmanager-todo/releases).
2. Скачайте установщик последнего тега `v*`:
   - `Chronosmanager_*_x64-setup.exe` (NSIS) — обычная установка;
   - `Chronosmanager_*_x64_en-US.msi` (MSI) — для корпоративного деплоя.
3. Запустите и укажите каталог данных по умолчанию — БД создастся автоматически.

Сборка установщиков из исходников:

```bash
pnpm build:win        # = tauri build → src-tauri/target/release/bundle/
```

Каждый push тега `v*` собирает draft-релиз через `.github/workflows/release.yml`.

---

## 🏗️ Технологический стек

| Слой | Технологии |
| :--- | :--- |
| **Desktop runtime** | [Tauri 2](https://tauri.app) (Rust + WebView2) — единственный прод-рантайм; `tauri-plugin-sql` (SQLite), `plugin-autostart`, `plugin-notification`, `plugin-http` |
| **Frontend** | React 18, TypeScript 5, Vite 6, Tailwind CSS v4, Motion, dnd-kit, Zustand, React Router 7, Lucide Icons |
| **Storage** | SQLite (`todo.db`, версионированные миграции) → Supabase / Cloudflare D1 (опционально) → localStorage (только веб-превью) |
| **Quality gates** | `tsc --noEmit`, Vitest + Testing Library + jsdom, `cargo check` / `cargo clippy`, `tests/schema-contract.test.cjs` (паритет миграций Tauri ↔ Electron-раннер) |
| **CI/CD** | GitHub Actions: `ci.yml` (web typecheck+tests, rust check+clippy), `release.yml` (Tauri build на тег `v*`, draft Release) |

> Electron (`electron/main.ts`, `electron/preload.ts`) выведен из пайплайна сборки — исходники сохранены только как второй раннер миграций для контракта `tests/schema-contract.test.cjs`. Возврат — по `docs/DECOMMISSION.md` монорепозитория talos.

---

## 🧭 Архитектура

```text
┌──────────── GUI (React 18 + Vite + Tailwind v4) ────────────┐
│ kanban · calendar · pomodoro · settings · auth              │
│ shared/storage/: Storage-интерфейс + адаптеры               │
└──────────────────────────┬──────────────────────────────────┘
                           │  tauri-plugin-sql / IPC / REST / localStorage
┌──────────────────────────▼──────────────────────────────────┐
│ tauri-sql.ts (SQLite SSOT) · supabase-sync.ts ·             │
│ cloudflare-d1-sync.ts · web-fallback.ts (localStorage)      │
└──────────────────────────┬──────────────────────────────────┘
                           │
┌──────────────────────────▼──────────────────────────────────┐
│ SQLite todo.db — boards/columns/tasks/labels/subtasks/      │
│ calendars/events/templates · миграции 0001..0011            │
└─────────────────────────────────────────────────────────────┘
```

- Выбор адаптера — автоматически в `gui/shared/storage/index.ts`: окружение → сессия Supabase → локальный десктоп-рантайм → localStorage.
- Подробно: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/STORAGE.md](docs/STORAGE.md), [docs/adr/](docs/adr/).

---

## 🗄️ Хранилище и путь БД

- **Дефолт (Windows):** `%APPDATA%\com.kanbantodo.app\todo.db` — `app_config_dir` Tauri-идентификатора `com.kanbantodo.app` (`src-tauri/tauri.conf.json`).
- **Переопределение:** переменная окружения `CHRONOS_DB_PATH` — её же читает внешний Chronos MCP, поэтому путь БД общий для приложения и MCP-агентов.
- ⚠️ Смена `identifier` без миграции файла БД и явного `CHRONOS_DB_PATH` разрывает связку «приложение ↔ MCP» (см. [AGENTS.md](AGENTS.md), раздел 6).
- Схема — только версионированными миграциями `src-tauri/database/migrations/` (один домен — один файл, иммутабельны после релиза). Правила: [src-tauri/database/README.md](src-tauri/database/README.md).

---

## ⚙️ Конфигурация

Скопируйте `.env.example` → `.env`. Без ключей приложение работает в локальном/offline-режиме.

| Переменная | Назначение |
| :--- | :--- |
| `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` | облачная синхронизация Supabase (опционально) |
| `VITE_GOOGLE_CLIENT_ID` | OAuth Google Calendar (опционально) |
| `VITE_USE_CLOUDFLARE_D1=true` | вариант синка через Cloudflare D1 Edge Function |
| `CHRONOS_DB_PATH` | переопределение пути `todo.db` (читают и Rust, и Chronos MCP) |
| `CHRONOS_DENY_RAW_SQL=1` | (только Electron-раннер) запретить raw-SQL IPC-каналы |

---

## 📜 Скрипты

| Команда | Назначение |
| :--- | :--- |
| `pnpm dev` | десктоп dev-режим (Tauri, нативное окно + SQLite) |
| `pnpm dev:vite` | веб-превью (браузер, localStorage) |
| `pnpm build` | `tsc --noEmit && vite build` (фронтенд) |
| `pnpm build:win` | установщики Windows (NSIS/MSI) |
| `pnpm typecheck` | проверка типов |
| `pnpm test` | контракты + доменные тесты + Vitest |
| `pnpm tauri icon assets/icons/icon-source.png --output src-tauri/icons` | регенерация иконок бандла |

---

## 🔒 Безопасность

- **Прод-CSP** задан синхронно в двух местах: `app.security.csp` (`src-tauri/tauri.conf.json`) и мета-тег, который vite-плагин `cspMeta` (`vite.config.ts`) кладёт в `dist/index.html`. Меняйте оба места одновременно.
- Google OAuth access-токен хранится в `localStorage` (`kanban-todo:google-token`) — известный компромисс: при XSS токен календаря доступен скрипту.
- Политика раскрытия уязвимостей: [SECURITY.md](SECURITY.md). Детали: [docs/SECURITY.md](docs/SECURITY.md).

---

## 📚 Документация

| Документ | О чём |
| :--- | :--- |
| [docs/README.md](docs/README.md) | индекс всей документации |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | слои, рантаймы, поток данных |
| [docs/STORAGE.md](docs/STORAGE.md) | адаптеры хранилища, путь БД, repair |
| [docs/SECURITY.md](docs/SECURITY.md) | CSP, IPC, токены, threat model |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | dev-цикл, тесты, гейты качества |
| [docs/RELEASE.md](docs/RELEASE.md) | релизный процесс, пакеты, версионирование |
| [docs/ROADMAP.md](docs/ROADMAP.md) | куда движется проект |
| [docs/GITHUB-ABOUT.md](docs/GITHUB-ABOUT.md) | как заполнить About / topics / website за 1 минуту |
| [docs/adr/](docs/adr/) | Architecture Decision Records (0001–0006) |
| [AGENTS.md](AGENTS.md) | регламент для AI-агентов и инварианты экосистемы |
| [src-tauri/database/README.md](src-tauri/database/README.md) | правила ведения SQL-миграций |
| [CHANGELOG.md](CHANGELOG.md) | история изменений |

---

## 🗺️ Дорожная карта

Кратко (полная — в [docs/ROADMAP.md](docs/ROADMAP.md)):

- [x] Tauri 2 как единственный прод-рантайм, SQLite SSOT, миграции 0001–0011
- [x] Kanban lifecycle (`todo/ready/in_progress/blocked/done`), CI + релизный пайплайн
- [ ] Скриншоты в `assets/screenshots/`, сайт-визитка / docs-хостинг
- [ ] Подпись установщиков (Windows code signing), автообновление (Tauri updater)
- [ ] Экспорт/импорт досок (JSON/Markdown), шаблоны досок из коробки
- [ ] Полноценный офлайн-конфликт-резолвер для облачных синков

---

## 📦 Релизы и пакеты

- **Канал дистрибуции:** [GitHub Releases](https://github.com/yoffensx/chronosmanager-todo/releases) — NSIS `.exe` + MSI. Тег `v*` → workflow `release.yml` → draft-релиз с артефактами (`tauri-action`).
- **npm-пакета нет** (`package.json`: `private: false`, но `files` не публикуется — это приложение). Если позже выделим SDK хранилища — опубликуем под скоупом `@chronosmanager/*` и зафиксируем здесь.
- **Версионирование:** SemVer (`package.json` + `src-tauri/tauri.conf.json` + `Cargo.toml` синхронно). Правила нарезки релизов: [docs/RELEASE.md](docs/RELEASE.md).

---

## 🤝 Участие в разработке

1. Форкните репозиторий и создайте ветку от `main`.
2. `pnpm install && pnpm dev:vite` — быстрая проверка; `pnpm typecheck && pnpm test` — гейты.
3. Миграции БД — только новым файлом `NNNN_*.sql` + регистрация в обоих раннерах (контракт `tests/schema-contract.test.cjs`).
4. Runtime-данные (`todo.db`, дампы) в git не коммитить.
5. Откройте PR по шаблону (`.github/PULL_REQUEST_TEMPLATE.md`).

Полный регламент: [CONTRIBUTING.md](CONTRIBUTING.md). Регламент для AI-агентов: [AGENTS.md](AGENTS.md).

---

## 🆘 Поддержка

- 🐞 Баги и фичи — [Issues](https://github.com/yoffensx/chronosmanager-todo/issues) (шаблоны bug/feature в `.github/ISSUE_TEMPLATE/`)
- 💬 Вопросы — [Discussions](https://github.com/yoffensx/chronosmanager-todo/discussions) (после включения в Settings)
- 📖 Доки — [docs/](docs/README.md)

---

## 📄 Лицензия

[MIT](LICENSE) © 2026 yoffensx. См. также [SECURITY.md](SECURITY.md) и [CHANGELOG.md](CHANGELOG.md).
