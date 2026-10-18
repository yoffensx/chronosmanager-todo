# 🗄️ Chronos MCP Server (`apps/chronos-mcp`)

> **Пакет:** `chronos-mcp` (Python $\ge 3.10$)  
> **Роль:** Единый FastMCP сервер доступа к задачам Chronos SQLite (`todo.db`), исполнению гейтов качества и управлению контекстом.  
> **Спецификации:** [ADR-0004](../../docs/adr/ADR-0004-chronos-ssot.md) · [ADR-0006](../../docs/adr/ADR-0006-kanban-column-kinds-blocked-lifecycle.md) · [ADR-0008](../../docs/adr/ADR-0008-ban-client-hooks-mcp-piggybacking.md)

---

## 🧭 Назначение

`chronos-mcp` — единственный легитимный интерфейс взаимодействия AI-агентов с задачами и гейтами платформы TALOS.
Сервер изолирует SQLite-базу `todo.db`, предотвращая неконтролируемые прямые модификации со стороны моделей, и детерминированно управляет жизненным циклом задач.

### Инварианты
1. **SSOT задач:** Хранилище `todo.db` недоступно агенту через обычный шелл; все операции выполняются через инструменты `chronos__*`.
2. **Строгий жизненный цикл:** `To Do` → `Ready` → `In Progress` ↔ `Blocked` → `Done`. Прямой перенос в `Done` заблокирован; завершение задачи возможно **исключительно** через `chronos__finalize_task`.
3. **Полный каталог `tools/list`:** Маскирование отключено — клиенты MCP кэшируют список инструментов, динамическое скрытие ломаёт схемы; фазу задачи и незакрытые подзадачи проверяет `finalize_task`.
4. **Чистые ответы тулов (no piggybacking):** Ответ инструмента содержит только запрошенные данные — без приписываемых плашек `[TALOS] [N/M ✓]` и директив; фокус шага формирует клиентский агент.
6. **Мягкие фолбэки (no dead-ends):** `move_task(column=Done)` сам финализирует карточку, готовую к закрытию (все сабтаски закрыты; активный лиз переиспользуется автоматически) — иначе прежний честный `ValueError` с текстом `finalize_task`; `update_subtask` мягко резолвит подзадачу (точный id → title → регистронезависимо → уникальный substring), неоднозначность отклоняется, а не роняет сессию; дефолтный TTL лизов — 300 сек.
7. **Постоянные коннекты SQLite:** Каждый поток store держит один долгоживущий WAL-коннект (`check_same_thread=False`), PRAGMA выставляются один раз — connection churn на каждый вызов устранён.

---

## 🛠️ Матрица инструментов (`chronos__*`)

| # | Инструмент | Параметры | Назначение |
|:-:|:---|:---|:---|
| 1 | `chronos__get_context` | `session?: str`, `agent?: str` | **⚠️ Вызывать первым делом.** Оконная проекция задачи (~1000–1500 токенов): ТЗ, инварианты, чеклист шагов. Атомарно арендует задачу из `Ready` в `In Progress` (Auto-Claim: с `session` — именованный лок, без `session` — анонимная сессия через тот же LockManager; карточки без подзадач не захватываются — ADR-0007). |
| 2 | `chronos__list_projects` | *(нет)* | Список всех проектов в Chronos. |
| 3 | `chronos__list_boards` | `project?: str` | Список канбан-досок с фильтрацией по проекту. |
| 4 | `chronos__create_task` | `title`, `project?`, `column?`, `description?`, `priority?`, `depends_on?` | Создание карточки задачи. По умолчанию попадает в `Ready`. С `depends_on` удерживается в `To Do` до fan-in. |
| 5 | `chronos__update_task` | `id`, `title?`, `description?`, `priority?` | Обновление метаданных задачи. |
| 6 | `chronos__move_task` | `id`, `column` | Перемещение задачи (`To Do`, `Ready`, `In Progress`, `Blocked`). `column=Done` закрывает готовую карточку через контракт `finalize_task` (незаполненные сабтаски → честная ошибка). |
| 7 | `chronos__create_subtask` | `task_id`, `title` | Декомпозиция активной задачи на шаги чеклиста. |
| 8 | `chronos__update_subtask` | `id`, `title?`, `done?` | Отметка прогресса выполнения шага (`done=true`). Подзадача резолвится мягко: точный id → title → регистронезависимо → уникальный подстрочный фрагмент. |
| 9 | `chronos__search_tasks` | `query`, `project?` | Полнотекстовый поиск по задачам. |
| 10 | `chronos__format_commit_message` | `id?`, `type?`, `scope?`, `summary?`, `action?`, `include_subtasks?`, `include_invariants?`, `breaking_change?`, `body?` | **Детерминированный генератор Conventional Commit сообщений** по карточке задачи: автоматический инференс типа (`feat`, `fix`, `refactor` и др.), скоупа, очистка заголовка, action-тег `[closes: <id>]` / `[fixes: <id>]` / `[task: <id>]`, чеклист выполненных подзадач, инварианты и метаданные. Read-only. |
| 11 | `chronos__run_gate` | `gate: str` | Детерминированный запуск указанного гейта из `talos.yaml`. |
| 12 | `chronos__run_all_gates` | *(нет)* | Полный запуск пайплайна (14 гейтов). Маскируется до закрытия всех сабтасков. |
| 13 | `chronos__finalize_task` | `task_id`, `force?`, `force_reason?` | **Единственный путь в Done.** Проверяет: 100% сабтасков `done`, 100% гейтов зеленые, хеш верификации неизменен. Ответ содержит `unblocked_children` (список id/title) и `unblocked_count` — fan-in alert о дочерних задачах, промоутнутых в `Ready`. |
| 14 | `chronos__audit_tasks` | `project?` | Авто-аудит доски: поиск зависших карточек, сиротских подзадач, циклов. |
| 15 | `chronos__suggest_improvements`| `path?` | AST-анализ (`CodeAdvisor`) кодовой базы с выдачей рекомендаций (P0/P1/P2). |
| 16 | `chronos__enhance_prompt` | `prompt: str` | Интеллектуальное структурирование ТЗ (`PromptEnhancer`): генерация гейт-контрактов. |

---

## 🚀 Запуск и тестирование

```bash
# Запуск stdio сервера
python -m chronos_mcp.server

# Python-тесты (store + MCP)
uv run pytest packages/chronos-store/tests apps/chronos-mcp/tests
```
