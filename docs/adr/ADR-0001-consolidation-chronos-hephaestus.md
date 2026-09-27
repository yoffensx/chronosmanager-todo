# ADR-0001 — Консолидация Chronosmanager, Hephaestus-Tools и TALOS в единый репозиторий `talos`

- **Статус:** accepted
- **Дата:** 2026-09-28
- **Авторы:** yoffens, AI-агенты (ZCode)
- **Затрагивает:** `talos` (новый репо), `hephaestus-tools`, `chronosmanager-todo`, `ops-meta` (конфиги/компоуз), `athena-brain` (hermes-плагин chronos), клиентские конфиги агентов (`.zcode`, OpenCode, `.claude`, `.gemini`, шимы `$AEGIS_DATA`)
- **Связанные ADR:** aegis-platform `adr-0001-no-vanilla-playwright` (действует без изменений); ops-meta `adr-0003-mcp-chronosmanager-kanban-migration` (архивный, superseded фактом поглощения chronosmanager)

---

## Контекст

Три кодовые базы дублировали инфраструктуру задач и хуков:

1. **`chronosmanager-todo`** — Electron 42 + React 18 + Tauri 2 (Rust) десктоп-канбан + Node MCP-сервер (25 инструментов: boards/tasks/columns/labels/subtasks/templates + AI-эвристики). Собственного планировщика и интеграции с Obsidian не имеет. В конфиге гейтвея помечен «legacy, отключён в пользу Obsidian Todo».
2. **`hephaestus-tools`** — pnpm-монорепо: `tools/{zaebal, plan-keeper, agent-guard, choirboy, flare, obsidian-todo-mcp, client-setup}`, `packages/{mcp-core, host-control}`, `services/dev-gateway` (:8791, 22 builtin-skills), `evals/`.
3. **`talos`** — Python-супервизор (CLI, DAG, гейты, lock-менеджер, Windowed Context Projector, FastMCP, markdown-канбан `specs/`), находившийся в фазе 1 собственного плана миграции `docs/MIGRATION_HEPHAESTUS.md`.

Практические проблемы, сделавшие консолидацию срочной:

- **Сломанные пути хуков.** Шимы `C:\Users\yoffens1\.aegis\data\zaebal\bin\runner.path` и `...\zaebal-core\bin\runner.path` указывали на `D:\git\aegis-platform\hephaestus-tools\tools\...` — путь за сломанным симлинком `tools -> /d/git/magic/hephaestus-tools/tools` в пустой оболочке-копии `hephaestus-tools` в корне workspace. Хуки zaebal молча пропускались (fail-open), не выполняя аудит.
- **Мёртвые MCP-подключения.** Конфиги ZCode и OpenCode указывали на `hephaestus-tools/tools/obsidian-todo-mcp/dist/server.js` по старому пути — obsidian-todo MCP фактически не работал; генератор `ops-meta/tui/aegis_cli/init_templates.py:412,431` продолжал воспроизводить старые пути.
- **Три источника правды** по задачам (chronosmanager SQLite, obsidian-todo Markdown, talos specs) и рассинхронизация хуковой обвязки между репозиториями.

---

## Решение

**Главное правило:** один репозиторий `talos` — полиглот-монорепо строгой таксономии `apps/ | services/ | packages/ | tools/`; каждый компонент сохраняет свой стек и точку входа, дублирующая инфраструктура устраняется.

Конкретизация:

- `apps/talos/` — Python-супервизор, src-layout (`pyproject.toml` + `src/talos/`: `cli/`, `core/`, `storage/`, `gates/`, `connectors/`, `hooks/`). Гексагональность: `core/` без хостового I/O, адаптеры изолированы.
- `apps/chronos/` — chronosmanager переезжает **целиком, без переписывания** (Electron GUI + Node MCP-сервер задач). Домен задач не портируется в Python; MCP-контракт 25 инструментов продолжает обслуживаться нативным Node-сервером приложения.
- `tools/{zaebal, plan-keeper, agent-guard, choirboy, flare, client-setup}/` — переносятся из hephaestus-tools как есть (zaebal и plan-keeper — Python stdlib, остальные TS).
- `packages/{mcp-core, host-control}/`, `services/dev-gateway/` (с 22 builtin-skills), `evals/`, repo-level `tests/` — переносятся из hephaestus-tools.
- **obsidian-todo-mcp как отдельный инструмент упраздняется:** его MCP-контракт (проекты/карточки/колонки/подзадачи/поиск/аудит/`sync_changelog`/дашборд) реализуется нативно в `apps/talos` (FastMCP + `markdown_vault` + адаптеры changelog/dashboard). Все клиентские конфиги переключаются на `python -m talos.connectors.mcp`.
- **Git-история сохраняется:** новый репозиторий; снимки `hephaestus-tools` и `chronosmanager-todo` вливаются subtree-merge'ем (`git merge --allow-unrelated-histories`), затем раскладываются по целевым каталогам отдельными move-коммитами.
- Обратная совместимость внешних контрактов: путь стора chronosmanager (`%APPDATA%\chronosmanager\todo.db`), tool-имена MCP, контракт шимов `$AEGIS_DATA` (`python.path` + `runner.path`), переменная `CHRONOS_MCP_CMD` hermes-плагина.

**Границы (что решение не охватывает):** decommission самих репозиториев (push в GitHub, перенос локальных клонов в архив, удаление оболочки `hephaestus-tools` со сломанным симлинком) выполняется по `docs/DECOMMISSION.md` **после** зелёных гейтов и переподключения всех потребителей; naservachok-platform (прямой SQLite-читатель todo.db) не затрагивается — путь стора сохранён.

---

## Последствия

**Что приобретаем:**
- Одна точка правды для задач/хуков/гейтов; чинятся все сломанные хуковые пути.
- Единый UX разработчика (`make check` / `make test`), единые ruff/mypy/pytest-конфиги.
- Сохранённые git-истории обоих поглощённых репозиториев (`git log --follow`).

**Что теряем:**
- Независимые релизные циклы `hephaestus-tools` и `chronosmanager-todo` (осознанно: они и так не имели потребителей за пределами workspace, кроме GitHub-архива).
- Отдельный TS-инструмент obsidian-todo-mcp (заменён нативной реализацией в `apps/talos`).

**Что становится запрещено:**
- Новые таски/хуки в `hephaestus-tools` и `chronosmanager-todo` — только в `talos`.
- Размещение python-кода вне `apps/talos/src/talos` (кроме stdlib-инструментов в `tools/` и `evals/`).
- Возврат к «всё в одном python-пакете»: новые компоненты обязаны занимать слот таксономии apps/services/packages/tools.

**Обратная совместимость:**
- MCP-инструменты obsidian-todo (включая chronos-алиасы `list_boards`/`create_task`/…) сохраняют имена и схемы аргументов — потребители (Hermes, агенты) не меняются.
- hermes-плагин `plugin-chronosmanager` продолжает работать: команда запуска MCP переадресуется на Node-сервер `apps/chronos/chronosmanager-todo-mcp-server` через `CHRONOS_MCP_CMD`.
- Шимы `$AEGIS_DATA` продолжают читать `python.path`/`runner.path` — меняются только значения, механизм нет.

---

## Альтернативы

| Вариант | Почему отвергнут |
| :--- | :--- |
| Python-порт домена chronosmanager (25 MCP-инструментов) в `talos/chronos` | Переписывание работающего Node-сервера без выигрыша в контракте; лишний риск расхождения схем SQLite. Отвергнуто пользователем: chronos переезжает как отдельное приложение. |
| Всё в одном python-пакете (`talos/talos/...`) | Отвергнуто пользователем: нарушает таксономию платформы, смешивает стеки, порождает `talos/talos`. |
| Оставить hephaestus-tools отдельным репо, перенести только хуки | Сохраняет второй источник правды и вторую инфраструктуру CI/сборки — причина консолидации не устраняется. |
| talos как папка в монорепо aegis-platform | Все репо workspace — независимые; talos имеет собственный релизный цикл и чужие git-истории. |
| Чистый git init без старой истории | Теряется blame/история hephaestus-tools; history сохраняется дёшево через subtree-merge. |

---

## План выкатки

1. Каркас: `git init`, `.gitignore`, `AGENTS.md`, `LICENSE`, настоящий ADR (коммит 1).
2. Перенос супервизора в `apps/talos` (src-layout) — move-коммит без изменения поведения.
3. Слияние дубля `talos-orchestrator/` (уникальные модули → `apps/talos`), удаление дубля.
4. Subtree-merge `chronosmanager-todo` → `apps/chronos`; subtree-merge `hephaestus-tools` → `tools/`, `packages/`, `services/`, `evals/`, `tests/`.
5. Нативная реализация MCP-контракта obsidian-todo в `apps/talos`; унификация конфигов (ruff/mypy/pytest, pnpm-workspace, Makefile).
6. Переподключение потребителей: шимы `$AEGIS_DATA`, `.zcode`, OpenCode, `.claude`, `.gemini`, `.agents`, `ops-meta` (генератор путей, compose, opencode), `athena-brain` (CHRONOS_MCP_CMD).
7. Гейты: pytest / ruff / mypy / pnpm typecheck+test / evals; smoke хуков (exit 0) и трёх MCP-серверов.
8. `docs/DECOMMISSION.md`; архивация старых репозиториев — отдельная финальная операция.

Гейт перехода в accepted: зелёные `make check` и `make test` в новом репо + smoke хуков с кодом 0.

---

## Обновления

| Дата | Изменение |
| :--- | :--- |
| 2026-09-28 | Создано; принято вместе с планом TASK (карточка `79ae00b5`, проект talos-orchestrator) |

✅
