# Chronosmanager — Agent & System Guidelines

This document provides system instructions, architectural context, and operational rules for AI agents (including Antigravity) working with the **Chronosmanager** project.

---

## 1. Project Overview & Architecture

**Chronosmanager** is a desktop Kanban board and calendar task management application built with:
- **Desktop Runtime**: Electron (v42.x) with custom IPC bridges (`electron/main.ts`, `electron/preload.ts`).
- **Frontend**: React 18, TypeScript, Tailwind CSS v4, Motion, dnd-kit, Lucide Icons (`gui/`).
- **Storage**: Local SQLite database stored in `%APPDATA%\chronosmanager\todo.db` (and fallback `web-fallback.ts`).
- **MCP Server**: Model Context Protocol server (вынесен в `services/chronos-mcp/` относительно корня монорепозитория) exposing tools to manage boards, tasks, columns, labels, subtasks, and templates.

---

## 2. Directory Structure

```
chronosmanager-todo/
├── electron/                   # Electron main and preload scripts
│   ├── main.ts                 # Main process, SQLite bridge, Tray, Notifications
│   └── preload.ts              # Context isolation & IPC bridge (`window.electronAPI`)
├── gui/                        # React frontend application
│   ├── app/                    # Root App component, routing, styles
│   ├── features/               # Feature modules (kanban, calendar, auth, settings, pomodoro)
│   └── shared/                 # Reusable components, hooks, storage layer (`gui/shared/storage/`)
├── assets/                     # Общие ассеты приложения
│   ├── icons/                  # Иконки бандлов: Tauri (bundle.icon), Electron-builder, android/ios
│   └── public/                 # Vite publicDir → dist (favicon.ico, icon.ico, icon.png)
├── (MCP-сервер вынесен: ../services/chronos-mcp/) # Node.js MCP server (src/ + dist/)
├── src-tauri/                  # Tauri backend: конфиг, Rust-код, database/migrations/ (версионированные SQL-миграции)
└── release/                    # Output directory for Windows installers (.exe) & unpacked binaries
```

---

## 3. Database & Storage Rules

1. **Active Database Location**:
   - Windows: `%APPDATA%\chronosmanager\todo.db`
2. **IPC Queries**:
   - `window.electronAPI.dbSelect(query, params)`: Queries data. Translates `$1, $2` to `?` placeholders.
   - `window.electronAPI.dbExecute(query, params)`: Executes mutations.
3. **Database Migrations**:
   - Versioned migrations in `src-tauri/database/migrations/` — один домен — один файл;
     иммутабельны после релиза. Правила и repair — `src-tauri/database/README.md`.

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

---

## 5. Development & Build Commands

- **Run Dev Server (Web)**: `pnpm dev`
- **Build Windows Executables**: `pnpm electron:build:win`
- **Build MCP Server**: `cd services/chronos-mcp && pnpm build` (путь от корня talos)
- **Launch Desktop App**: `Start-Process -FilePath "release\win-unpacked\Chronosmanager.exe"`

---

## 6. Инварианты экосистемы и ведение задач

1. Язык общения — русский; ответ агента завершается маркером `✅`; перед началом работы — обязательный пошаговый PLAN.
2. **Задачи самого проекта Chronosmanager** ведутся на доске **`chronosmanager-todo`** (boardId `be61cf93-9b24-47d2-bbc8-eedfcfba8464`, колонки `To Do` / `In Progress` / `Done`) через собственный MCP-сервер `chronosmanager`. Жизненный цикл `To Do → In Progress → Done` с реальной `completedAt` ISO 8601 (например `2026-09-17T20:30:00.000Z`); без карточки работу не начинать.
3. **Каноническая структура инженерных досок экосистемы — три колонки `To Do / In Progress / Done`** (см. корневой `D:/git/aegis-platform/AGENTS.md`). Любые изменения генерации досок (`create_board`, `generate_board_template`) обязаны сохранять эту конвенцию.
4. Изменения инструментов MCP-сервера (раздел 4) и схемы БД (раздел 3) синхронно отражаются в этом файле и в README.
5. Runtime-данные (`%APPDATA%\chronosmanager\todo.db`, дампы) в git не коммитить.
