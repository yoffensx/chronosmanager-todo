# 0017. Finalize fail-closed: авто-прогон гейтов по объявленному контракту

- **Status:** accepted
- **Date:** 2026-11-05
- **Deciders:** Chronos maintainers
- **Related:** [ADR-0013](0013-task-leases-fencing-and-durable-orchestration.md) (leases/fencing), [ADR-0016](0016-lifecycle-observability.md) (гейт-прогресс), [ADR-0008](../../docs/adr/ADR-0008-ban-client-hooks-mcp-piggybacking.md) (Zero-Trust, no piggybacking)

## Context

Схема `finalize_task` (`schemas.py`) с самого переноса обещает: **«Finalize a
task: runs all gates first (fail → Blocked)»** и **«skip_gates=true only
together with force=true (requires reason)»**. Реализация в `dispatch.py`
этому контракту не соответствовала:

1. `skip_gates` объявлен в `inputSchema`, но обработчик его не читал вовсе.
2. `_verify_finalize_gates` был fail-open: `verified=False` с причиной
   (`no_gate_runs_recorded`, `talos_gates_unavailable`,
   `verification_store_unavailable`) не блокировал финализацию — карточка
   уходила в Done с аннотацией `gates_skipped_reason`. Жёстко отклонялись
   только устаревшие (stale) прогоны.

Дефект доказан живьём 2026-11-05: две карточки aegis-harness (`36bd2090`,
`839ce343`) финализированы в **Done при 0 записанных прогонов гейтов**
(проверено read-only диагностикой `VerificationStore.get_task_summary`) и
красном локальном `unit_tests`. След карточки `49b64fb5` из журнала
aegis Roadmap (Ф7) в SSOT не найден — дефект пережил свою карточку.
Виновник — миграция chronos-mcp: прежний talos-контур финализировал через
внутренний `_run_all_gates`, мигрированный потерял «run», оставив только
«verify» и мягкие пропуски.

## Decision

1. **Авто-прогон при отсутствии доказательств.** Не-force `finalize_task`
   без актуальных PASS-прогонов запускает все гейты целевого репо через
   `run_all_gates_handler` (тот же контур, что MCP-инструмент
   `run_all_gates`: talos.yaml из `cwd`/`TALOS_CWD`, при отсутствии —
   4 встроенных гейта talos-gates, вакуумного «0 гейтов» не бывает).
   Зелёные → `verified=true`; красные → `ValueError`, карточка переведена
   в Blocked (контракт «fail → Blocked»); недоступный контур гейтов →
   честный `ValueError`, Done недостижим.
2. **Актуальные PASS не перезапускаются.** Если в VerificationStore есть
   свежие PASS-записи по всем гейтам (тот же snapshot, та же сессия) —
   финализация идёт без повторного прогона (повторный finalize после
   падения остаётся дешёвым).
3. **`skip_gates=true` только с `force=true`** — по букве схемы. `force`
   сохраняет прежнюю семантику (skip с честной причиной `gates_skipped_reason`).
4. **Stale-прогоны — повод для свежего прогона**, а не отказ: после них
   выполняется авто-прогон, который пишет новые записи.

## Consequences

- Pros: Done снова означает «гейты зелёные на этом snapshot» — доверие к
  контуру восстановлено; контракт схемы и реализация совпадают; тесты
  фиксируют все ветки (зелёный автопрогон, красный отказ + Blocked,
  skip_gates без force, force-семантика, переиспользование PASS,
  недоступный контур).
- Cons: не-force `finalize_task` может занять минуты (полный прогон) —
  вызов может превысить клиентский таймаут MCP; работа продолжается
  сервер-side, прогресс виден через ADR-0016 (progress-мост). Поведение —
  существенное изменение контракта исполнения (не схемы): агенты, полагавшиеся
  на мягкий пропуск, обязаны сначала прогнать гейты
  (`chronos__run_all_gates`) либо осознанно взять force.
- Migration: логица verify вынесена в тот же handler, схема не менялась;
  тесты, пиннившие вакуум (`test_integrity_fixes`, `test_soft_fallbacks`),
  переписаны на новый контракт с сохранением исходного намерения
  («verified не подменяется успехом»).
