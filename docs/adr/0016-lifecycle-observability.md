# 0016. Наблюдаемость жизненного цикла: прогресс-мост, фоновый reaper, outbox-чтение, аннотации

- **Status:** accepted
- **Date:** 2026-11-05
- **Deciders:** Chronos maintainers
- **Related:** [ADR-0013](0013-task-leases-fencing-and-durable-orchestration.md), [ADR-0015](0015-headless-core-decoupling.md), [ADR-0008](../../docs/adr/ADR-0008-ban-client-hooks-mcp-piggybacking.md)

## Context

Долгие инструменты (`run_gate`, `run_all_gates` — subprocess-гейки талос-контура) до
этого момента были чёрным ящиком: MCP-вызов молчал до финального JSON, вывод
гейтов обрезался (4000/1000 символов), прогресс-протокол MCP не использовался.
Жизненный цикл тоже страдал: `reap_stale_tasks` дёргался только при старте
(`_init_db`) и на claim-пути `get_context` — протухшие лизы висели до ближайшего
запроса агента; события (`card_finalized`, `subtask_completed`, `task_reaped`)
лежали в persistent outbox `chronos_events`, но наружу не доставлялись; `audit_tasks`
обещал в схеме stale/Blocked, а возвращал только `waiting`.

Ограничения: no piggybacking (ADR-0008 — чистые ответы тулов); headless core
(ADR-0015 — хендлеры синхронные в worker-потоке); low-level MCP SDK.

## Decision

1. **Прогресс-мост** (`chronos_mcp/progress.py`): bind/unbind очереди событий +
   drain-корутина в `call_tool`. `progressToken` из `_meta` захватывается до
   ухода в worker-поток; события доставляются как `notifications/progress`
   (монотонный счётчик) и дублируются `notifications/message`
   (`level=info`, `logger="chronos"`). Fail-open: сбой уведомления не роняет
   вызов; без токена очередь не привязывается, ответы не меняются.
2. **Per-gate события**: `GateRunner` (talos-gates ≥ версии с GateProgress)
   получает колбэк через `runner.progress`; chronos-хендлеры эмитят
   «гейты [i/N]: имя — вердикт за Xs». Старый talos-gates — деградация
   в прежнее поведение (TypeError → раннер без прогресса).
3. **Фоновый reaper** (`chronos_mcp/reaper.py`): stdio-`main()` поднимает
   asyncio-таск с интервалом `CHRONOS_REAP_INTERVAL_SEC` (дефолт 300, `0` —
   выкл), вызывающий тот же детерминированный `store.reap_stale_tasks`;
   сбросы логируются (`chronos.reaper`), события `task_reaped` публикует
   lifecycle-слой. Fail-open: сбой тика не умирает.
4. **`list_events`** — читающий инструмент к outbox (`since_id`/`limit`/
   `event_type`, свежие первыми) для клиентов без подписки; push-доставка
   (resources/subscribe) — отдельное будущее решение.
5. **`audit_tasks` реальный**: `waiting` + `stale_in_progress` (просроченный
   лиз ИЛИ простой > stale_days) + `blocked` + kanban-`summary`; строго
   read-only (сброс — только reaper); `stale_days` из аргументов больше
   не игнорируется.
6. **Аннотации `tools/list`**: `_as_tool` навешивает MCP-аннотации из
   реестра рисков — `readOnlyHint` для `risk=low`, `destructiveHint` для
   `risk=high` (finalize/gates).

## Consequences

- Ответы инструментов остались чистыми (ADR-0008): прогресс идёт только
  уведомлениями и логом, не в payload.
- Деградации честные: без SDK/токена — прежнее поведение; без talos-gates —
  прежняя ошибка; без таблицы outbox — пустой `list_events`, не падение.
- `tools.snapshot.json` / счётчики (27) / CI import-smoke синхронизированы;
  схема-паритет тестом.
- Слоты очереди и reaper рассчитаны на сериализованные вызовы (один dispatch
  за раз) и один экземпляр сервера на базу; мульти-инстансный HTTP-контур
  (chronos-api) reaper пока не поднимает — там дедупликация сбросов
  обеспечивается транзакционностью стора.
