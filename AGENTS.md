# Chronosmanager — Agent & System Guidelines

> **SSOT-регламент для AI-агентов** (Antigravity, OpenCode, Claude Code, Cursor и др.), работающих с репозиторием **Chronosmanager**.  
> Пользовательская документация — [README.md](README.md), инженерный индекс — [docs/README.md](docs/README.md), реестр решений — [docs/adr/](docs/adr/).

[![CI](https://github.com/yoffensx/chronosmanager-todo/actions/workflows/ci.yml/badge.svg)](https://github.com/yoffensx/chronosmanager-todo/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/yoffensx/chronosmanager-todo?label=Release&logo=github&color=blue)](https://github.com/yoffensx/chronosmanager-todo/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

**About (канон GitHub):** Description — `Offline-first desktop Kanban + Calendar — single source of truth for tasks (Tauri 2, React, SQLite)` · Website — `https://github.com/yoffensx/chronosmanager-todo/releases` · Topics — `tauri, rust, react, typescript, sqlite, kanban, task-management, calendar, desktop-app, offline-first, tailwindcss, vite, dnd-kit` · Packages — GitHub Releases (NSIS/MSI), npm-публикации нет. Регламент — [docs/GITHUB-ABOUT.md](docs/GITHUB-ABOUT.md).

---

## 0. Как пользоваться этим регламентом

1. Перед началом любой сессии — обязательное ознакомление с разделом 1 (архитектура) и разделом 6 (инварианты).
2. Любое изменение схемы БД или контракта взаимодействия — синхронно отразить в этом файле, [README.md](README.md), [docs/STORAGE.md](docs/STORAGE.md) и [CHANGELOG.md](CHANGELOG.md).
3. Без зарегистрированной задачи на доске `chronosmanager-todo` работу не начинать (раздел 6.2).
4. Все ответы ведутся на русском языке и обязательно заканчиваются маркером `✅` после финализации задачи в Done.

---

## 1. Обзор проекта и архитектура

**Chronosmanager** — десктопное приложение для управления задачами (канбан-доски + календарь), спроектированное по принципу Offline-First:

- **Desktop Runtime (default, dev и prod):** **Tauri 2.12** (`apps/desktop/src-tauri/`, Rust 2021 + Windows WebView2) — запуск через `pnpm dev`, сборка инсталляторов через `pnpm build:win`. См. [ADR-0001](docs/adr/0001-tauri-runtime.md).
- **Frontend UI:** React 18.3, TypeScript 5.7, Tailwind CSS v4, Motion, @dnd-kit, Zustand 5, Lucide Icons (`packages/ui`, `packages/features`, `apps/desktop/src`). См. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- **Монорепо-пакеты (ADR-0008):** `packages/db-schema` — SSOT миграций SQLite; `packages/core` (`@chronos/core`) — доменная логика без I/O. Раскладка apps/services/packages/tools — [ADR-0008](docs/adr/0008-monorepo-taxonomy-db-schema-ssot.md).
- **Storage SSOT:** Локальная SQLite база данных `%APPDATA%\com.kanbantodo.app\todo.db` (определяется `app_config_dir` идентификатора `com.kanbantodo.app`). Путь переопределяется переменной окружения `CHRONOS_DB_PATH`. Браузерный fallback — `web-fallback.ts` (`localStorage`). См. [ADR-0002](docs/adr/0002-sqlite-ssot.md), [docs/STORAGE.md](docs/STORAGE.md).
- **Внешний контур управления (MCP):** Python Chronos MCP (`talos`: `apps/chronos-mcp`, инструменты `chronos__*`) читает и модифицирует ту же базу `todo.db`; план переноса в этот репозиторий — [ADR-0008](docs/adr/0008-monorepo-taxonomy-db-schema-ssot.md) и веха 2.5 [docs/ROADMAP.md](docs/ROADMAP.md).
- **Дистрибуция:** Релизы публикуются в [GitHub Releases](https://github.com/yoffensx/chronosmanager-todo/releases) в форматах NSIS `.exe` и MSI. См. [ADR-0007](docs/adr/0007-github-releases-and-distribution.md).

---

## 2. Структура репозитория

```text
chronosmanager/
├── .github/                    # CI (ci.yml), Releases (release.yml), шаблоны PR и Issue
├── docs/                       # Инженерная документация: ARCHITECTURE, STORAGE, SECURITY, ...
│   └── adr/                    # Реестр решений ADR 0000–0012 (SSOT архитектуры)
├── apps/                       # Продукты с собственной точкой входа (ADR-0008)
│   ├── desktop/                # @chronos/desktop — десктопное приложение (Tauri 2)
│   │   ├── src-tauri/          # Rust-бэкенд: конфиг, Rust-код (миграции вшиваются из packages/db-schema)
│   │   ├── electron/           # Контрактный раннер миграций (второй раннер, вне прод-сборки)
│   │   └── src/                # Entrypoint React (App, роутинг, глобальные стили)
│   └── chronos-mcp/            # Python Chronos MCP (25 инструментов chronos__*, ex talos/apps/chronos-mcp)
├── packages/                   # Переиспользуемые библиотеки (ADR-0008)
│   ├── db-schema/              # SSOT миграций SQLite и правил схемы
│   ├── core/                   # @chronos/core — доменная логика без I/O
│   ├── i18n/                   # @chronos/i18n — словари переводов (6 локалей)
│   ├── ui/                     # @chronos/ui — primitives/components/hooks
│   ├── store/                  # @chronos/store — zustand-стор и срезы
│   ├── storage/                # @chronos/storage — адаптеры хранилища
│   ├── features/               # @chronos/features — kanban, calendar, auth, pomodoro, settings, stats
│   └── chronos-store/          # Python ChronosTaskStore (zero-dep; резолвит SSOT миграций, ex talos)
├── services/                   # Процессы с портом или фоновым циклом (ADR-0008, ADR-0012)
│   ├── chronos-api/            # HTTP-фасад домена: /healthz, /metrics, MCP streamable-HTTP (ADR-0011)
│   ├── edge-agent-api/         # Supabase Edge Function (Deno)
│   ├── edge-ai-breakdown/      # Supabase Edge Function (Deno)
│   └── edge-cloudflare-d1-proxy/ # Supabase Edge Function (Deno)
├── ops/                        # Операционные и DX артефакты (ADR-0012)
│   ├── db/                     # deploy_postgres.py, aegis_postgres.sql, migrate.py, supabase/ (config, migrations)
│   ├── backup/                 # backup.py (локальные снапшоты)
│   ├── tools/                  # CLI-утилиты DX: schema-check, generate-sql-whitelist
│   └── README.md               # Операторский регламент
├── pyproject.toml              # uv-workspace: apps/chronos-mcp + packages/chronos-store + services/chronos-api
├── assets/                     # Ассеты приложения: иконки бандлов, скриншоты для README
├── tests/                      # Контрактные, доменные и компонентные тесты
├── CHANGELOG.md                # История изменений (Keep a Changelog)
├── CONTRIBUTING.md             # Регламент контрибуции
├── SECURITY.md                 # Политика безопасности
└── release/                    # (gitignored) Локальные бинарники и артефакты сборки
```

---

## 3. Правила работы с базой данных

1. **Расположение активной базы данных** (резолв `default_chronos_db_path()` в chronos-store):
   - Приоритет 1: переменная `CHRONOS_DB_PATH`.
   - Приоритет 2: `$AEGIS_DATA/chronos/chronos.db`, если файл существует (SSOT платформы aegis-data).
   - Дефолт Windows: `%APPDATA%\com.kanbantodo.app\todo.db` (GUI-тень; последний фолбэк).
2. **Иммутабельные миграции (`packages/db-schema/migrations/`):**
   - Один домен — один файл `NNNN_<domain>.sql`. Номера строго возрастают.
   - Изменять уже выпущенные миграции запрещено.
   - Каждая новая миграция регистрируется в двух раннерах (`apps/desktop/src-tauri/src/db.rs` и `apps/desktop/electron/main.ts`), что контролируется тестом `tests/schema-contract.test.cjs`.
   - Имя живой (неархивной) доски уникально: partial UNIQUE index `idx_boards_name_live` (`0015_boards_name_unique.sql`); архивные дубли имени допустимы.
3. **Хранилище в GUI (`packages/storage/`):**
   - Выбор адаптера через фабрику: `tauri-sql.ts` → `supabase-sync.ts` / `cloudflare-d1-sync.ts` → `web-fallback.ts`.
   - Серверная часть облачной синхронизации — Edge Functions `services/edge-*` (Deno, вне Vite/tsc-сборки; Biome исключает `services/edge-*`), их конфиг и миграции — `ops/db/supabase/` (ADR-0012).

---

## 4. Команды разработки и гейты качества

- **Веб-превью (быстрый UI-прогон):** `pnpm dev:vite` (порт 3000, localStorage)
- **Десктопное приложение (разработка):** `pnpm dev` (`tauri dev`, нативное окно + SQLite)
- **Сборка Windows дистрибутивов:** `pnpm build:win` (NSIS `.exe` + MSI в `apps/desktop/src-tauri/target/release/bundle/`)
- **Проверка типов TypeScript:** `pnpm typecheck` (`tsc --noEmit`)
- **Полный тестовый прогон:** `pnpm test` (контракты схем + доменные тесты + Vitest)
- **Проверка компиляции Rust:** `cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml`
- **Линтинг Clippy с запретом предупреждений:** `cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings`

Все гейты должны быть зелёными перед коммитом:
```bash
pnpm typecheck && pnpm test && cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings
```

---

## 5. Инварианты экосистемы и ведение задач

1. **Язык общения:** Строго русский язык во всех ответах и комментариях.
2. **Маркер завершения:** Любой финальный ответ агента заканчивается символом `✅` только после перевода активной задачи в `Done`.
3. **Обязательное планирование:** Перед началом изменений кода агент формирует пошаговый план (PLAN).
4. **Доска задач Chronosmanager:** Задачи ведутся на доске `chronosmanager-todo` (boardId `be61cf93-9b24-47d2-bbc8-eedfcfba8464`, колонки `To Do` / `In Progress` / `Done`) с реальной отметкой `completed_at` (ISO 8601).
5. **Каноническая структура инженерных досок:** Три колонки `To Do` / `In Progress` / `Done`. Внутреннее расширение ролей (`ready`, `blocked`) поддерживается движком жизненного цикла ([ADR-0006](docs/adr/0006-kanban-lifecycle.md)).
6. **Runtime-данные в git запрещены:** Файлы `todo.db`, SQLite дампы и служебные логи никогда не коммитятся в git.
7. **Tauri-идентификатор:** Идентификатор `com.kanbantodo.app` в `apps/desktop/src-tauri/tauri.conf.json` является глобальным якорем пути к БД.
8. **Документация как часть DoD (Definition of Done):** Любое изменение функционала или контракта обязано сопровождаться обновлением документации в `docs/`, `README.md` и `CHANGELOG.md`.
