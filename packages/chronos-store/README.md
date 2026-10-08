# 🗄️ Chronos Store (`packages/chronos-store`)

> **Пакет:** `chronos-store` (Python $\ge 3.10$, SQLite Storage Adapter)  
> **Роль:** Единая точка доступа к базе данных задач Chronos SQLite (`todo.db`), типизированные сущности и вшитые миграции схемы.  
> **Спецификации:** [ADR-0004](../../docs/adr/ADR-0004-chronos-ssot.md) · [ADR-0006](../../docs/adr/ADR-0006-kanban-column-kinds-blocked-lifecycle.md) · [ADR-0009](../../docs/adr/ADR-0009-final-taxonomy-mcp-decommission.md)

---

## 🧭 Назначение

`packages/chronos-store` инкапсулирует всю работу с базой данных задач:
1. **Единственный писатель в SQLite:** Предоставляет класс `ChronosTaskStore` с транзакционной гарантией целостности данных.
2. **Паритет схемы (Schema Parity):** В пакет вшиты SQL-миграции `0001..0011`, идентичные миграциям десктопного Rust/Tauri приложения `chronosmanager` (`src-tauri/database/migrations/`).
3. **Строгая типизация сущностей:** Все записи маппятся в типизированные сущности из `chronos_store.entities` (`TaskEntity`, `SubtaskEntity`, `BoardEntity`, `ColumnEntity`, `ProjectEntity`).

---

## 📂 Структура пакета

```text
packages/chronos-store/
├── chronos_store/
│   ├── chronos_sqlite.py       # ChronosTaskStore: CRUD операции, транзакции, поиск, локи
│   ├── entities.py             # Типизированные сущности Pydantic/Dataclass
│   ├── py.typed                # Маркер строгой типизации PEP 561
│   └── chronos_migrations/     # Вшитые SQL-миграции схемы базы данных
│       ├── 0001_core_kanban.sql
│       ├── 0002_labels.sql
│       ├── 0003_subtasks.sql
│       ├── 0004_calendar.sql
│       ├── 0005_templates.sql
│       ├── 0006_columns_kind_blocked.sql
│       ├── 0007_columns_kind_ready.sql
│       ├── 0008_canonical_column_names.sql
│       ├── 0009_boards_archive_group.sql
│       ├── 0010_performance_indexes.sql
│       └── 0011_drop_updated_at_triggers.sql
└── pyproject.toml
```

---

## 🔄 Жизненный цикл задачи (ADR-0006)

База данных поддерживает строгие kind-роли колонок:
- `todo` — входящие задачи
- `ready` — очередь готовых к взятию в работу
- `in_progress` — задачи в активной разработке сессией агента
- `blocked` — заблокированные задачи с обязательной фиксацией причины (`blocked_reason`)
- `done` — завершённые задачи (перевод возможен только при соблюдении контрактов верификации)

---

## 🔒 Распределённые блокировки и аренды (Database Locks SSOT)

Для предотвращения меж-workspace гонок при `auto-claim` сессий, блокировки (`leases`) хранятся непосредственно в таблице `locks` базы данных:
- `task_id` (PRIMARY KEY)
- `session_id`, `agent`
- `acquired_at`, `ttl_expires_at`
- `mutation_lock` (булевый флаг ареста мутаций)

> **Обратная совместимость:** Переменная `TALOS_LOCKS_PATH` и файл `.talos/locks.json` объявлены устаревшими (`DeprecationWarning`). Все новые сессии и агенты используют транзакционную БД как единый источник правды.

---

## 🧪 Тестирование

```bash
# Проверка паритета схемы и CRUD операций
pytest apps/talos/tests/test_chronos_ssot.py apps/talos/tests/test_schema_parity.py
```
