# ADR-0007: GitHub Releases, дистрибуция установщиков и стабилизация standalone-репозитория

- **Статус:** accepted
- **Дата:** 2026-10-01

---

## Контекст

При выделении Chronosmanager в независимый standalone-репозиторий (`chronosmanager-todo`) и подготовке к публичной дистрибуции возникли следующие требования:
1. Необходимость предоставления конечным пользователям готовых автономных дистрибутивов Windows (NSIS `.exe` для обычных пользователей и MSI для корпоративных системных администраторов).
2. Рассинхронизация минорных версий между npm-пакетами `@tauri-apps/*` (v2.12 / v2.8) и крейтами Rust `tauri*` (v2.11 / v2.5), блокировавшая выполнение команды `tauri build`.
3. Отсутствие заполненных метаданных About, Topics и Website в GitHub, что затрудняло индексацию и понимание назначения проекта.
4. Отсутствие необходимости в публикации приложения в npm Registry (`package.json: files`).

---

## Решение

1. **GitHub Releases как главный канал дистрибуции:**
   - Единственным официальным каналом распространения десктопного приложения утверждается [GitHub Releases](https://github.com/yoffensx/chronosmanager-todo/releases).
   - Для каждого релиза формируются два артефакта: NSIS Setup (`Chronosmanager_<version>_x64-setup.exe`) и Windows Installer (`Chronosmanager_<version>_x64_en-US.msi`).
   - npm-публикация бинарников и исходников приложения отключена (`private: false`, но директория `files` не публикуется).

2. **Синхронизация версий Tauri:**
   - Версии крейтов в `src-tauri/Cargo.lock` синхронизированы с актуальными версиями npm (`tauri v2.12.1`, `tauri-plugin-sql v2.5.0`, `tauri-plugin-http v2.8.0`, `tauri-plugin-notification v2.5.0`, `tauri-plugin-autostart v2.6.0`).
   - Паритет версий устраняет необходимость использования флага `--ignore-version-mismatches` при сборке.

3. **Фиксация канонических метаданных GitHub:**
   - Утвержден официальный набор метаданных:
     - **Description:** `Offline-first desktop Kanban + Calendar — single source of truth for tasks (Tauri 2, React, SQLite)`
     - **Homepage:** `https://github.com/yoffensx/chronosmanager-todo/releases`
     - **Topics:** 13 канонических тегов (`tauri`, `rust`, `react`, `typescript`, `sqlite`, `kanban`, `task-management`, `calendar`, `desktop-app`, `offline-first`, `tailwindcss`, `vite`, `dnd-kit`).

---

## Последствия

- Готовые дистрибутивы доступны для скачивания в один клик без необходимости локальной компиляции Rust.
- Пайплайн сборки `pnpm build:win` компилирует релизные артефакты штатно и без предупреждений о несовместимости версий.
- Репозиторий имеет законченный презентационный вид и корректно индексируется поисковыми системами GitHub.
