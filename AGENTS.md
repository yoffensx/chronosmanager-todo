# Chronosmanager — Agent & System Guidelines

> **SSOT-регламент для AI-агентов** (OpenCode, Antigravity, Claude Code, Cursor и др.), работающих с репозиторием **Chronosmanager**.
> Пользовательская документация — [README.md](README.md), индекс — [docs/README.md](docs/README.md), решения — [docs/adr/](docs/adr/).

[![CI](https://github.com/yoffensx/chronosmanager-todo/actions/workflows/ci.yml/badge.svg)](https://github.com/yoffensx/chronosmanager-todo/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

**About (канон GitHub):** Description — `Offline-first desktop Kanban + Calendar — single source of truth for tasks (Tauri 2, React, SQLite)` · Website — `https://github.com/yoffensx/chronosmanager-todo/releases` · Topics — `tauri, rust, react, typescript, sqlite, kanban, task-management, calendar, desktop-app, offline-first, tailwindcss, vite, dnd-kit` · Packages — GitHub Releases (NSIS/MSI), npm-публикации нет. Применение — [docs/GITHUB-ABOUT.md](docs/GITHUB-ABOUT.md).

---

## 0. Как пользоваться этим файлом

1. Перед работой — раздел 1 (архитектура) + раздел 6 (инварианты) — обязательно.
2. Любое изменение схемы БД или MCP-контракта — синхронно обновить этот файл + `README.md` (инвариант, раздел 6.4).
3. Без карточки на доске `chronosmanager-todo` работу не начинать (раздел 6.2).

---

## 1. Project Overview & Architecture

**Chronosmanager** is a desktop Kanban board and calendar task management application built with:

- **Desktop Runtime (default, dev и prod)**: **Tauri 2** (`src-tauri/`, Rust + WebView2) — `pnpm dev` / `pnpm build:win`. См. [ADR-0001](docs/adr/0001-tauri-runtime.md).
- **Electron (v42.x)**: выведен из пайплайна сборки; IPC-мосты (`electron/main.ts`, `electron/preload.ts`) сохранены в репо — контракт миграций `tests/schema-contract.test.cjs` читает `electron/main.ts`.
- **Frontend**: React 18, TypeScript, Tailwind CSS v4, Motion, dnd-kit, Lucide Icons (`gui/`). См. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- **Storage**: Local SQLite database stored in `%APPDATA%\com.kanbantodo.app\todo.db` (дефолт `app_config_dir` идентификатора Tauri `com.kanbantodo.app`); путь перекрывается переменной окружения `CHRONOS_DB_PATH` (Rust: `src-tauri/src/commands/mod.rs`). Fallback браузерного превью — `web-fallback.ts` (localStorage). См. [ADR-0002](docs/adr/0002-sqlite-ssot.md), [docs/STORAGE.md](docs/STORAGE.md).
- **MCP Server**: Node MCP-сервер декомиссирован (см. `docs/DECOMMISSION.md` монорепозитория talos); управление задачами для агентов — через внешний Python MCP Chronos (репозиторий `talos`: `mcp/chronos` + `apps/talos-orchestrator`, инструменты `chronos__*`), читающий ту же `todo.db`.

---

## 2. Directory Structure

```text
chronosmanager/
├── .github/                    # CI (ci.yml), Releases (release.yml), templates, CODEOWNERS
├── docs/                       # Прод-документация: ARCHITECTURE, STORAGE, SECURITY, ...
│   └── adr/                    # ADR 0000–0006 (SSOT решений)
├── electron/                   # Electron main and preload scripts (вне сборки, только контракт миграций)
│   ├── main.ts                 # Main process, SQLite bridge, Tray, Notifications
│   └── preload.ts              # Context isolation & IPC bridge (`window.electronAPI`)
├── gui/                        # React frontend application
│   ├── app/                    # Root App component, routing, styles
│   ├── features/               # Feature modules (kanban, calendar, auth, settings, pomodoro)
│   └── shared/                 # Reusable components, hooks, storage layer (`gui/shared/storage/`)
├── assets/                     # Общие ассеты приложения
│   ├── icons/                  # Иконки бандлов: Tauri (bundle.icon), Electron-builder, android/ios
│   ├── public/                 # Vite publicDir → dist (favicon.ico, icon.ico, icon.png)
│   └── screenshots/            # Скриншоты для README (kanban.png, calendar.png, task-dialog.png)
├── src-tauri/                  # Tauri backend: конфиг, Rust-код, database/migrations/ (версионированные SQL-миграции)
├── tests/                      # Контракты и доменные тесты (schema-contract, domain, kind, lifecycle, archive)
├── CHANGELOG.md                # История изменений (Keep a Changelog)
├── CONTRIBUTING.md             # Регламент контрибуции
├── SECURITY.md                 # Политика безопасности
└── release/                    # (gitignored) Output directory для Windows installers (.exe) и unpacked binaries
```

---

## 3. Database & Storage Rules

1. **Active Database Location**:
   - Windows (дефолт): `%APPDATA%\com.kanbantodo.app\todo.db` — `app_config_dir` Tauri-идентификатора `com.kanbantodo.app`.
   - Переопределение: переменная окружения `CHRONOS_DB_PATH` (читается и Rust-командами, и внешним Chronos MCP).
2. **IPC Queries** (только Electron-раннер, сохранён для контракта):
   - `window.electronAPI.dbSelect(query, params)`: Queries data. Translates `$1, $2` to `?` placeholders.
   - `window.electronAPI.dbExecute(query, params)`: Executes mutations.
3. **Database Migrations**:
   - Versioned migrations in `src-tauri/database/migrations/` — один домен — один файл;
     иммутабельны после релиза. Правила и repair — `src-tauri/database/README.md`, [ADR-0003](docs/adr/0003-migrations.md).
   - Новая миграция регистрируется **в двух раннерах** (`src-tauri/src/db.rs` + `electron/main.ts`); рассинхрон ловит `tests/schema-contract.test.cjs`.
4. **Storage adapters** (`gui/shared/storage/`): `tauri-sql.ts` → `supabase-sync.ts` / `cloudflare-d1-sync.ts` → `web-fallback.ts`. Выбор — в `index.ts`. См. [ADR-0004](docs/adr/0004-storage-adapters.md).

---

## 4. MCP Server Tools

When the **`chronosmanager`** MCP server is active, agents can use the following tools:

- `list_boards()`: Retrieve all Kanban boards.
- `list_columns(boardId)`: Retrieve columns for a specific board.
- `list_tasks(columnId)`: Retrieve active tasks.
- `create_task(...)`: Add a new task (supports `boardId`, `columnId`, `title`, `description`, `priority`, `dueDate`, `hasDueTime`).
- `update_task(id, patch)`: Update title, priority, column, completion, or archive status.
- `delete_task(id, hard)`: Soft-delete or hard-delete a task.
- `list_subtasks(taskId)` / `create_subtask(...)` / `update_subtask(...)` / `delete_subtask(...)`: Manage task checklist subtasks.
- `list_labels()` / `create_label(...)` / `set_task_labels(...)`: Manage labels.
- `list_templates()` / `create_template(...)` / `delete_template(...)`: Manage reusable board and task templates.

> Внешний управляющий контур — Python Chronos MCP (`talos`), инструменты `chronos__*`, та же `todo.db` через `CHRONOS_DB_PATH`.

---

## 5. Development & Build Commands

- **Run Dev Server (Web)**: `pnpm dev:vite`
- **Run Desktop App (dev, default)**: `pnpm dev` (= `pnpm tauri dev`)
- **Build Windows Executables (default, Tauri)**: `pnpm build:win` (= `pnpm tauri build`; NSIS/MSI в `src-tauri/target/release/bundle/`)
- **Quality gates**: `pnpm typecheck`, `pnpm test`, `cargo check --manifest-path src-tauri/Cargo.toml`, `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings`
- **Electron**: выведен из пайплайна сборки (скриптов и vite-плагина нет); исходники `electron/` сохранены — контракт миграций `tests/schema-contract.test.cjs` читает `electron/main.ts`. История декомиссии — `docs/DECOMMISSION.md` монорепозитория talos.
- Полный dev-цикл: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). Релизы: [docs/RELEASE.md](docs/RELEASE.md).

---

## 6. Инварианты экосистемы и ведение задач

1. Язык общения — русский; ответ агента завершается маркером `✅`; перед началом работы — обязательный пошаговый PLAN.
2. **Задачи самого проекта Chronosmanager** ведутся на доске **`chronosmanager-todo`** (boardId `be61cf93-9b24-47d2-bbc8-eedfcfba8464`, колонки `To Do` / `In Progress` / `Done`) через внешний Chronos MCP (репозиторий `talos`), читающий ту же `todo.db`. Жизненный цикл `To Do → In Progress → Done` с реальной `completedAt` ISO 8601 (например `2026-09-17T20:30:00.000Z`); без карточки работу не начинать.
3. **Каноническая структура инженерных досок экосистемы — три колонки `To Do / In Progress / Done`** (см. корневой `D:/git/aegis-platform/AGENTS.md`). Любые изменения генерации досок (`create_board`, `generate_board_template`) обязаны сохранять эту конвенцию.
4. Изменения инструментов MCP-сервера (раздел 4) и схемы БД (раздел 3) синхронно отражаются в этом файле и в README.
5. Runtime-данные (`%APPDATA%\com.kanbantodo.app\todo.db`, дампы) в git не коммитить.
6. **Tauri-идентификатор `com.kanbantodo.app` — общий якорь пути БД** приложения и внешнего Chronos MCP (`default_chronos_db_path` в `talos/apps/talos-orchestrator`). Смена идентификатора — breaking change: обязана сопровождаться миграцией файла БД и явным `CHRONOS_DB_PATH` на обеих сторонах, иначе приложение и MCP разойдутся по разным базам.
7. **Документация — часть Definition of Done:** любой PR, меняющий поведение, обязан обновить `README.md` / `docs/` / `docs/adr/` / `CHANGELOG.md` соответственно. Доки без кода и код без доков — невалидный PR (см. [CONTRIBUTING.md](CONTRIBUTING.md)).
