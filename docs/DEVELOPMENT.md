# 🛠️ Руководство разработчика (Development)

Руководство по настройке локального окружения, разработке, запуску тестов и соблюдению стандартов качества в проекте Chronosmanager.

---

## 1. Системные требования

Для полноценной разработки и сборки приложения на Windows требуются:

- **Node.js:** версия 22+ или 24 LTS
- **pnpm:** версия 10+ или 11 (`corepack enable && corepack prepare pnpm@latest --activate`)
- **Rust Toolchain:** stable канал (`rustup default stable`)
- **Компилятор C++:** Visual Studio 2022 Community с компонентом «Разработка классических приложений на C++» (Windows SDK + MSVC toolset)
- **WebView2 Runtime:** встроен в Windows 10/11

---

## 2. Установка и запуск

```bash
# Клонирование репозитория
git clone https://github.com/yoffensx/chronosmanager-todo.git
cd chronosmanager-todo

# Установка npm-зависимостей
pnpm install

# Запуск десктопного приложения в режиме горячей перезагрузки (HMR)
pnpm dev

# Запуск изолированного веб-превью (быстрая верстка UI)
pnpm dev:vite
```

---

## 3. Структура проекта

```text
chronosmanager/
├── gui/                        # Исходный код React-фронтенда
│   ├── app/                    # Корневой компонент App, роутинг, провайдеры
│   ├── features/               # Доменные модули (kanban, calendar, pomodoro, settings, auth)
│   └── shared/                 # Общие компоненты, хуки, утилиты, адаптеры storage/
├── src-tauri/                  # Бэкенд Tauri 2 (Rust)
│   ├── src/                    # Модули Rust: main.rs, db.rs, commands/
│   ├── capabilities/           # Манифесты разрешений и безопасности Tauri
│   └── Cargo.toml              # Зависимости и конфигурация крейта
├── packages/                   # Монорепо-пакеты (ADR-0008)
│   └── db-schema/              # SSOT версионированных SQL-миграций и правил схемы
├── tests/                      # Интеграционные и доменные тесты
│   ├── domain.test.ts          # Чистая доменная логика (WIP-лимиты, даты, recurrence)
│   ├── schema-contract.test.cjs# Контракт паритета миграций SQLite
│   ├── kind-completion.test.ts # Логика переходов жизненного цикла
│   └── ui/                     # Тестирование React-компонентов через Vitest
├── docs/                       # Инженерная документация и ADR
└── assets/                     # Графика, иконки бандла, скриншоты
```

---

## 4. Тестирование и Quality Gates

Проект придерживается строгого многоуровневого тестирования:

| Уровень | Команда | Назначение |
| :--- | :--- | :--- |
| **TypeScript** | `pnpm typecheck` | Статическая верификация строгой типизации (`tsc --noEmit`) |
| **Контракт схемы** | `node --test tests/schema-contract.test.cjs` | Проверка паритета зарегистрированных миграций (Rust-раннер, паритет с Python — `test_migration_parity.py`) |
| **Доменная логика** | `pnpm exec tsx --test tests/domain.test.ts ...` | Тестирование расчета повторений, WIP-лимитов, зависимостей |
| **UI-компоненты** | `pnpm exec vitest run` | Тестирование компонентов, стора Zustand, истории отмен (Undo) |
| **Единый прогон** | `pnpm test` | Последовательный запуск всех тестовых наборов (Node + TSX + Vitest) |
| **Rust Check** | `cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml` | Проверка компиляции Rust бэкенда |
| **Rust Clippy** | `cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings` | Статический анализ кода Rust с запретом предупреждений |

Перед отправкой изменений в git обязательно убедитесь, что все гейты пройдены:
```bash
pnpm typecheck && pnpm test && cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings
```

---

## 5. Правила работы со схемой базы данных

1. Любые изменения таблиц производятся **только** через создание нового файла миграции в `packages/db-schema/migrations/NNNN_<name>.sql`.
2. Изменять существующие миграции после коммита строго запрещено (инвариант иммутабельности).
3. Новая миграция регистрируется в раннере `src-tauri/src/db.rs` (паритет с Python-стором держит `test_migration_parity.py`).
4. Схема проверяется тестом `tests/schema-contract.test.cjs`.

---

## 6. Соглашения по коммитам (Conventional Commits)

Мы используем формат Conventional Commits:
- `feat:` — новая функциональность (например: `feat(calendar): add month-view drag-and-drop`)
- `fix:` — исправление бага (`fix(kanban): prevent moving task when WIP limit exceeded`)
- `docs:` — изменения в документации (`docs: update architecture overview and ADR-0007`)
- `refactor:` — рефакторинг без изменения функционала (`refactor(storage): extract sql-common helpers`)
- `chore:` — обновление зависимостей и конфигураций сборки (`chore: bump tauri dependencies`)
