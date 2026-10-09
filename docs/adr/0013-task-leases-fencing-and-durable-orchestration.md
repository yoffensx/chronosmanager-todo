# ADR-0013: Zero-Trust Task Leases, Fencing Tokens и интеграция с Durable Orchestrator (Temporal)

- **Статус:** ✅ accepted
- **Дата:** 2026-10-09
- **Владелец:** Aegis Platform Core / Chronosmanager Team
- **Область:** `integrity/chronosmanager`, `integrity/talos`, `integrity/aegis-harness`

---

## 1. Контекст и проблематика

Chronosmanager является единственным источником правды (SSOT) по задачам платформы Aegis Platform. При масштабировании агентной координации и внедрении внешнего оркестратора надежного выполнения (Temporal durable execution) возникли следующие архитектурные вызовы:

1. **Блокировки вне SSOT:** Временная аренда задач (Lease) управлялась через `locks.json` в файловой системе одного процесса `talos-core`, без проверки генерации владения (fencing token) и без механизма heartbeat-продления.
2. **Риск зомби-воркеров и гонок:** При зависании воркера или перезапуске процесса устаревший исполнитель может продолжить отправку мутаций (`update_subtask`, `finalize_task`), затирая результаты нового владельца (adversarial-кейс c22).
3. **Двойной `finalize_task` при ретраях:** Автоматические повторы в durable-рантаймах требуют строгой идемпотентности мутаций (adversarial-кейс c21).
4. **Второй писатель в обход revision:** Прямая запись в `todo.db` через `node:sqlite` в `athena-brain` нарушает целостность ревизий.

---

## 2. Принятое решение

### 2.1 Перенос Leases в SQLite SSOT (Миграция `0013_task_leases`)
Создается системная таблица `task_leases`:
```sql
CREATE TABLE IF NOT EXISTS task_leases (
    task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    holder TEXT NOT NULL,
    generation INTEGER NOT NULL DEFAULT 1,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
```
Все операции взятия, продления и освобождения аренды выполняются атомарно в одной SQLite-транзакции с инкрементом `revision` карточки.

### 2.2 Fencing Tokens и Heartbeat
- Вызов `chronos__get_context` захватывает lease на задачу (TTL по умолчанию 300 секунд) и возвращает `lease_generation`.
- Все последующие мутации (`update_subtask`, `run_gate`, `finalize_task`) **ОБЯЗАНЫ** передавать `lease_generation`. При несовпадении поколения мутация отклоняется ошибкой `STALE_LEASE_GENERATION`.
- Добавляются MCP-инструменты `chronos__renew_lease` (heartbeat) и `chronos__release_lease`.

### 2.3 Таблица идемпотентности (`idempotency_keys`)
```sql
CREATE TABLE IF NOT EXISTS idempotency_keys (
    key TEXT PRIMARY KEY,
    operation TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
```
Повторный запрос `finalize_task` или `create_subtask` с тем же `idempotency_key` возвращает сохраненный результат без повторного выполнения бизнес-логики.

### 2.4 Интеграция с Temporal Durable Execution
- **Chronos — единственный SSOT задач:** Temporal используется исключительно как журнал детерминированного выполнения (event history & activities), статус карточки живет строго в Chronos.
- **Инвариант завершения:** Перевод в `Done` через `finalize_task` разрешен только при наличии валидного `lease_generation` и подтвержденной PASS-квитанции `VerificationStore`.
- **Outbox события:** При перемещении карточки генерируется событие `chronos.card_moved.v1` для бессерверного старта `SolveTaskWorkflow`.

---

## 3. Последствия и ограничения

### Положительные:
- Полная защита от зомби-воркеров и рассинхронизации состояния при сбоях сети/процессов.
- Безопасное подключение оркестраторов (Temporal) с автоматическими ретраями.
- Устранение внешнего файла `locks.json`.

### Ограничения:
- Агенты и клиенты обязаны поддерживать периодический heartbeat при длительных шагах (> 300 с).
- Прямая запись в `todo.db` минуя `chronos-mcp` / `chronos-sdk` категорически запрещена.
