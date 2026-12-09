# 🗄️ Chronos MCP Server (`apps/chronos-mcp`)

> **Пакет:** `chronos-mcp` (Python $\ge 3.10$)  
> **Роль:** Единый MCP-сервер (low-level SDK, stdio) доступа к задачам Chronos SQLite (`todo.db`), исполнению гейтов качества и управлению контекстом.  
> **Спецификации:** [ADR-0004](../../docs/adr/ADR-0004-chronos-ssot.md) · [ADR-0006](../../docs/adr/ADR-0006-kanban-column-kinds-blocked-lifecycle.md) · [ADR-0008](../../docs/adr/ADR-0008-ban-client-hooks-mcp-piggybacking.md) · [ADR-0013](../../docs/adr/0013-task-leases-fencing-idempotency.md) · [ADR-0015](../../docs/adr/0015-headless-core-decoupling.md)

---

## 🧭 Назначение

`chronos-mcp` — единственный легитимный интерфейс взаимодействия AI-агентов с задачами и гейтами платформы TALOS.
Сервер изолирует SQLite-базу `todo.db`, предотвращая неконтролируемые прямые модификации со стороны моделей, и детерминированно управляет жизненным циклом задач.

### Инварианты
1. **SSOT задач:** Хранилище `todo.db` недоступно агенту через обычный шелл; все операции выполняются через инструменты `chronos__*`.
2. **Строгий жизненный цикл:** `To Do` → `Ready` → `In Progress` ↔ `Blocked` → `Done`. Прямой перенос в `Done` заблокирован; завершение задачи возможно **исключительно** через `chronos__finalize_task`.
3. **Полный каталог `tools/list`:** Маскирование отключено — клиенты MCP кэшируют список инструментов, динамическое скрытие ломаёт схемы; фазу задачи и незакрытые подзадачи проверяет `finalize_task`.
4. **Чистые ответы тулов (no piggybacking):** Ответ инструмента содержит только запрошенные данные — без приписываемых плашек `[TALOS] [N/M ✓]` и директив; фокус шага формирует клиентский агент.
5. **Мягкие фолбэки (no dead-ends):** `move_task(column=Done)` сам финализирует карточку, готовую к закрытию (все сабтаски закрыты; активный лиз переиспользуется автоматически) — иначе прежний честный `ValueError` с текстом `finalize_task`; `update_subtask` мягко резолвит подзадачу (точный id → title → регистронезависимо → уникальный substring), неоднозначность отклоняется, а не роняет сессию; дефолтный TTL лизов — 300 сек.
6. **Постоянные коннекты SQLite:** Каждый поток store держит один долгоживущий WAL-коннект (`check_same_thread=False`), PRAGMA выставляются один раз — connection churn на каждый вызов устранён.
7. **Верификация гейтов деградирует честно:** без установленного `talos_gates` финализация не блокируется молча — ответ несёт `verified=false` с причиной (`talos_gates_unavailable` / `no_gate_runs_recorded`); устаревший снапшот — жёсткий `ValueError`.

### 🏷️ Аннотации tools/list (Zero-Trust T1)

Каждый инструмент в `tools/list` несёт MCP-аннотации из реестра рисков:
`readOnlyHint=true` для read-тулв (`risk=low`), `destructiveHint=true` для
lifecycle/гейтов (`risk=high`: finalize_task, run_gate, run_all_gates).

### 🔔 Прогресс долгих операций (MCP-уведомления)

`run_gate` / `run_all_gates` исполняются в worker-потоке и публикуют события
каждого гейта («гейты [3/7]: god_file_guard — OK за 2.1s») через:

- **`notifications/progress`** — если клиент передал `progressToken` в `_meta` запроса;
- **`notifications/message`** (`level=info`, `logger="chronos"`) — дублирующий лог-канал;
- без токена/подписчика — no-op (ответ инструмента не меняется).

Таймаут инструмента — `CHRONOS_TOOL_TIMEOUT` (сек, дефолт 120). Длинные
инструменты (`finalize_task`, `run_gate`, `run_all_gates`) получают отдельный
лимит `CHRONOS_LONG_TOOL_TIMEOUT` (дефолт 600): cold `unit_tests` и хвост
worktree-GC живут дольше 120 с, а worker-поток после таймаута не убивается.
По истечении лимита ответ честно сообщает, что операция может ещё идти —
состояние проверяется через `get_task` перед повтором.

Worktree-GC финализации ограничен бюджетом `CHRONOS_WORKTREE_GC_BUDGET`
(сек, дефолт 10): git-команды запускаются с убийством всего дерева процессов
(`taskkill /T /F` на Windows, `killpg` на POSIX) и принудительным закрытием
pipe — выживший внук `git.exe` больше не может заблокировать ответ.

### ♻️ Фоновый reaper лизов

`reap_stale_tasks` дёргается не только при старте и на claim-пути `get_context`, но и
фоново: каждые `CHRONOS_REAP_INTERVAL_SEC` секунд (дефолт 300; `0` — выкл) stale-карточки
In Progress возвращаются в Ready, событие `task_reaped` уходит в outbox, итог — в лог
(`logger="chronos.reaper"`, виден при `CHRONOS_LOG_LEVEL=INFO`).

---

## 🛠️ Матрица инструментов (`chronos__*`, 29 опубликовано)

| # | Инструмент | Параметры | Назначение |
|:-:|:---|:---|:---|
| 1 | `chronos__get_context` | `session?: str`, `agent?: str` | **⚠️ Вызывать первым делом.** Оконная проекция задачи (~1000–1500 токенов): ТЗ, инварианты, чеклист шагов. Атомарно арендует задачу из `Ready` в `In Progress` (Auto-Claim, ADR-0007/0013: лиз + fencing). |
| 2 | `chronos__list_projects` | *(нет)* | Список всех проектов. |
| 3 | `chronos__list_boards` | `project?: str` | Канбан-доски с фильтрацией по проекту. |
| 4 | `chronos__get_active_board` | `cwd?: str` | Активная доска workspace (резолвинг по cwd). |
| 5 | `chronos__set_active_board` | `board: str` | Смена активной доски. |
| 6 | `chronos__explain_board_routing` | `cwd?: str` | Цепочка резолвинга доски по cwd (диагностика). |
| 7 | `chronos__init_repo` | `board: str`, `cwd?`, `allow_override?` | Маркер `.chronos` в репо + allowlist канонических досок. |
| 8 | `chronos__list_tasks` | `status?`, `project?`, `limit?`, `offset?` | Компактная проекция карточек; пагинация (`limit` — по умолчанию 100, `0` — без лимита). |
| 9 | `chronos__get_task` | `id` | Полная карточка: описание, гейты, подзадачи. |
| 10 | `chronos__search_tasks` | `query`, `project?`, `limit?` | LIKE-поиск (дефолт limit 10). |
| 11 | `chronos__create_task` | `title`, `project?`, `column?`, `description?`, `priority?`, `depends_on?` | Создание карточки (description ≥ 50 символов; structured spec). |
| 12 | `chronos__update_task` | `id`, `title?`, `description?`, `priority?` | Обновление метаданных. |
| 13 | `chronos__decompose_task` | `id` | Автогенерация 2–7 подзадач из описания (детерминированные регэкспы). |
| 14 | `chronos__move_task` | `id`, `column`, `board?` | Перемещение; `column=Done` закрывает готовую карточку через контракт `finalize_task`. |
| 15 | `chronos__create_subtask` | `task_id`/`id`, `title`/`subtask` | Шаг чеклиста (title ≥ 10 символов, fencing). |
| 16 | `chronos__update_subtask` | `id`, `subtask`/`title?`, `done?` | Прогресс шага; мягкий резолвинг подзадачи. |
| 17 | `chronos__renew_lease` | `task_id`, `session?` | Heartbeat лиза (TTL/3, ADR-0013). |
| 18 | `chronos__release_lease` | `task_id`, `session?` | Освобождение лиза (задача возвращается в `Ready`). |
| 19 | `chronos__get_summary` | `project?` | Канбан-сводка: счётчики карточек по каноническим колонкам (To Do/Ready/In Progress/Blocked/Done). |
| 20 | `chronos__audit_tasks` | `project?`, `stale_days?` | Зависшие карточки: `waiting` по зависимостям, `stale_in_progress` (просроченный лиз или простой > stale_days), `blocked` — списками + `summary` колонок. Read-only: не сбрасывает (это делает reaper). |
| 21 | `chronos__list_events` | `since_id?`, `limit?`, `event_type?` | Lifecycle-события из persistent outbox (`card_finalized`, `subtask_completed`, `task_reaped`, …) свежие первыми; poll-паттерн: `last_id` → `since_id`. |
| 22 | `chronos__format_commit_message` | `id?`, `type?`, `scope?`, … | Детерминированный Conventional Commit по карточке. Read-only. |
| 23 | `chronos__suggest_improvements` | `path?`, `category?` | Code Advisor (`talos_core.advisor`): детерминированный отчёт улучшений P0/P1/P2 (markdown + report-JSON). Без `talos-core` в окружении — честный `not_available` с ремеди. |
| 24 | `chronos__enhance_prompt` | `prompt: str`, `intent?` | Prompt Enhancer (`talos_core.prompt_enhancer`): ТЗ с инвариантами TALOS, TDD-планом и DAG (markdown + spec-JSON). Без `talos-core` — честный `not_available`. |
| 25 | `chronos__run_gate` | `gate: str`, `task_id?`, `cwd?`, `session?` | Один гейт (`talos.yaml` или built-ins); провал → `Blocked`, успех снимает блок. События прогресса — см. выше. |
| 26 | `chronos__run_all_gates` | `task_id?`, `cwd?`, `session?` | Полный пайплайн гейтов (tiered/parallel). События прогресса на каждый гейт. |
| 27 | `chronos__finalize_task` | `task_id`, `force?`, `force_reason?` | **Единственный путь в Done**: 100% подзадач, верификация гейтов (git-снапшот), worktree GC, fan-in `unblocked_children`. |
| 28 | `chronos__set_board_group` | `project`/`board`, `group?` | Группировка доски в сайдбаре (`group_name`); пустая группа снимает группу. |
| 29 | `chronos__merge_board` | `source`, `target` | Слияние доски: все задачи `source`→`target` с ремапом колонок по kind, затем `source` удаляется (источник может быть архивным, цель — только живой). |

Скрытый (зарегистрирован, не опубликован): `delete_board`.

---

## 🚀 Запуск и тестирование

```bash
# Запуск stdio сервера
python -m chronos_mcp.server

# Python-тесты (store + MCP)
uv run pytest packages/chronos-store/tests apps/chronos-mcp/tests
```

### Переменные окружения

| Переменная | Дефолт | Назначение |
|:---|:---|:---|
| `CHRONOS_DB_PATH` | `%APPDATA%/com.kanbantodo.app/todo.db` | SSOT SQLite-база. |
| `CHRONOS_LOG_LEVEL` | `WARNING` | Уровень stderr-логирования (`INFO` — видны события). |
| `CHRONOS_TOOL_TIMEOUT` | `120` | Таймаут одного инструмента, сек. |
| `CHRONOS_LONG_TOOL_TIMEOUT` | `600` | Таймаут `finalize_task`/`run_gate`/`run_all_gates`, сек. |
| `CHRONOS_WORKTREE_GC_BUDGET` | `10` | Бюджет git-worktree GC в хвосте `finalize_task`, сек. |
| `CHRONOS_MCP_AUDIT_LOG` | `~/.chronos/audit.jsonl` | JSONL-квитанции вызовов (ротация 4 МБ). |
| `CHRONOS_REAP_INTERVAL_SEC` | `300` | Интервал фонового reaper лизов (`0` — выкл). |
| `TALOS_AGENT` / `TALOS_PERMS` | `local-agent` / `tasks:read,tasks:write,gates:run` | Principal и пермиссии сессии. |
| `TALOS_CWD` | `.` | Рабочий корень гейтов. |
