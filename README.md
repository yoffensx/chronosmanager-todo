# Kanban Todo

Десктопное приложение для управления задачами: kanban-доски с drag-and-drop и календарь (месяц/неделя). Собрано на **Tauri 2 + React + Vite + Tailwind v4**, данные хранятся в локальном **SQLite** (через `tauri-plugin-sql`).

## Возможности

- Несколько kanban-досок, колонки, карточки задач
- Drag-and-drop карточек между колонками (@dnd-kit)
- Приоритеты, дедлайны, описание, цветные метки, подзадачи (чеклист)
- Календарь с видами «Месяц» и «Неделя», задачи по дедлайнам
- Тёмная (по умолчанию) и светлая темы, чёрно-бело-оранжевая палитра

## Разработка (веб-превью)

```bash
pnpm install
pnpm dev
```

В браузере данные сохраняются в `localStorage` (fallback-адаптер) — удобно для быстрой проверки UI.

## Запуск как десктоп-приложение

Требуется [Rust](https://www.rust-lang.org/tools/install) и системные зависимости Tauri (см. https://tauri.app/start/prerequisites/).

```bash
# режим разработки (нативное окно + SQLite)
pnpm tauri dev

# генерация иконок из исходника (один раз)
pnpm tauri icon assets/icons/icon-source.png --output assets/icons

# сборка установщиков под текущую ОС (Windows / macOS / Linux)
pnpm tauri build
```

В нативной сборке приложение автоматически использует SQLite-файл `todo.db` в пользовательской директории приложения. Схема создаётся версионированными миграциями (`src-tauri/database/migrations/`, правила ведения — `src-tauri/database/README.md`).

## Архитектура хранилища

`gui/shared/storage/` содержит общий интерфейс `Storage` и реализации:

- `tauri-sql.ts` — нативный SQLite (используется в собранном приложении)
- `web-fallback.ts` — localStorage (используется в браузере/превью)

Выбор реализации происходит автоматически в `gui/shared/storage/index.ts` по наличию Tauri API.
