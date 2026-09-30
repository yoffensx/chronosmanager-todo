# ⏱️ Chronosmanager — Desktop App & Task SSOT

Десктопное приложение для управления задачами: kanban-доски с drag-and-drop, календарь (месяц/неделя) и **единственный SSOT задач** (`todo.db`). Собрано на **Tauri 2 + Rust + React + Vite + Tailwind v4**, данные хранятся в локальном **SQLite** (через `tauri-plugin-sql`, версионированные миграции `src-tauri/database/migrations/`).

Самостоятельный репозиторий (история перенесена из монорепозитория talos, `apps/chronos`); внешний Chronos MCP (`talos`: `mcp/chronos` + `apps/talos-orchestrator`) читает ту же базу через `CHRONOS_DB_PATH` / дефолтный путь (см. «Хранилище и путь БД»).


## Возможности

- Несколько kanban-досок, колонки, карточки задач
- Drag-and-drop карточек между колонками (@dnd-kit)
- Приоритеты, дедлайны, описание, цветные метки, подзадачи (чеклист)
- Календарь с видами «Месяц» и «Неделя», задачи по дедлайнам
- Тёмная (по умолчанию) и светлая темы, чёрно-бело-оранжевая палитра

## Разработка (веб-превью)

```bash
pnpm install
pnpm dev:vite
```

В браузере данные сохраняются в `localStorage` (fallback-адаптер) — удобно для быстрой проверки UI.

## Запуск как десктоп-приложение

**Tauri 2 — единственный десктоп-рантайм и в dev, и в prod (в том числе на Windows)**: `pnpm dev` поднимает нативное окно, `pnpm build:win` собирает установщики (NSIS/MSI). Electron выведен из пайплайна сборки (исходники `electron/` сохранены в репо для контракта миграций; возврат — по `docs/DECOMMISSION.md`).

Требуется [Rust](https://www.rust-lang.org/tools/install) и системные зависимости Tauri (см. https://tauri.app/start/prerequisites/).

```bash
# режим разработки (нативное окно + SQLite)
pnpm dev              # = pnpm tauri dev

# генерация иконок из исходника (один раз; бандл-иконки живут в src-tauri/icons)
pnpm tauri icon assets/icons/icon-source.png --output src-tauri/icons

# сборка установщиков под текущую ОС (Windows: NSIS/MSI)
pnpm build:win        # = pnpm tauri build
```

В нативной сборке приложение автоматически использует SQLite-файл `todo.db` в пользовательской директории приложения. Схема создаётся версионированными миграциями (`src-tauri/database/migrations/`, правила ведения — `src-tauri/database/README.md`).

## Хранилище и путь БД

- **Дефолт (Windows)**: `%APPDATA%\com.kanbantodo.app\todo.db` — `app_config_dir` Tauri-идентификатора `com.kanbantodo.app` из `src-tauri/tauri.conf.json`.
- **Переопределение**: переменная окружения `CHRONOS_DB_PATH` — её же читает внешний Chronos MCP, поэтому путь БД общий для приложения и MCP-агентов. Смена `identifier` без миграции БД и явного `CHRONOS_DB_PATH` разрывает эту связку (см. `AGENTS.md`, раздел 6).

## Архитектура хранилища

`gui/shared/storage/` содержит общий интерфейс `Storage` и реализации:

- `tauri-sql.ts` — нативный SQLite через tauri-plugin-sql (собранное Tauri-приложение)
- `electron-sql.ts` — нативный SQLite через IPC main-процесса (собранное Electron-приложение)
- `supabase-sync.ts` — облачная синхронизация Supabase (активна при авторизации)
- `cloudflare-d1-sync.ts` — вариант с Cloudflare D1 через Edge Function (`VITE_USE_CLOUDFLARE_D1=true`)
- `web-fallback.ts` — localStorage (браузер/превью)

Выбор реализации происходит автоматически в `gui/shared/storage/index.ts`:
окружение → сессия Supabase → локальный десктоп-рантайм → localStorage.

## Безопасность

- **Прод-CSP** задан в двух синхронных местах: `app.security.csp` в `src-tauri/tauri.conf.json`
  и мета-тег, который vite-плагин `cspMeta` (`vite.config.ts`) кладёт в `dist/index.html` на
  билде. Разрешённые внешние origin: Google Identity Services (`accounts.google.com`),
  Calendar API (`*.googleapis.com`), шрифты (`fonts.googleapis.com` / `fonts.gstatic.com`),
  Supabase (`*.supabase.co`, включая realtime-wss). Меняйте оба места одновременно.
- **Electron IPC**: raw-SQL каналы (`db-select`/`db-execute`) — рабочий транспорт
  `electron-sql.ts`; каждый вызов проверяет origin фрейма (`assertRenderer`). Типизированный
  канал `chronos-op` покрывает подмножество операций. Закрыть raw-SQL досрочно (например,
  для аудита) можно переменной окружения main-процесса `CHRONOS_DENY_RAW_SQL=1` — локальный
  режим GUI перестанет читать и писать данные.
- Google OAuth access-токен хранится в localStorage (`kanban-todo:google-token`) — известный
  компромисс: при XSS токен календаря доступен скрипту.
