use tauri_plugin_sql::{Migration, MigrationKind};

/// Миграции Chronos (SQLite): один файл — один домен; применяется один раз
/// и после релиза не изменяется (правила — packages/db-schema/README.md).
/// Список синхронен electron/main.ts (MIGRATIONS); контракт — tests/schema-contract.test.cjs.
/// SSOT каталога — packages/db-schema/migrations/ (ADR-0008), include_str!
/// вшивает файлы на этапе компиляции.
/// Нормализация перевода строк к LF (\n): на Windows git может чекаутить
/// .sql файлы с CRLF (\r\n), из-за чего SHA-384 чексумма sqlx расходится
/// с уже записанной в _sqlx_migrations ("migration N was previously applied but has been modified").
fn normalize_sql(raw: &'static str) -> &'static str {
    if !raw.contains("\r\n") {
        return raw;
    }
    Box::leak(raw.replace("\r\n", "\n").into_boxed_str())
}

pub fn init_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R, std::option::Option<tauri_plugin_sql::PluginConfig>> {
    let migrations = vec![
        Migration {
            version: 1,
            description: "core kanban: boards, columns, tasks",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0001_core_kanban.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "labels and task_labels",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0002_labels.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "subtasks",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0003_subtasks.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "calendars and calendar_events",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0004_calendar.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "templates",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0005_templates.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "column kinds (todo/in_progress/blocked/done) + seed Blocked",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0006_columns_kind_blocked.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 7,
            description: "column kind ready + seed Ready (модель Hermes, ADR-0006)",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0007_columns_kind_ready.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 8,
            description: "canonical English names for default kind columns (ADR-0006)",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0008_canonical_column_names.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 9,
            description: "board archive + board groups (sidebar АКТИВ/АРХИВ, кластеризация)",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0009_boards_archive_group.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 10,
            description: "performance indexes for snapshot queries (deleted_at+position и др.)",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0010_performance_indexes.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 11,
            description: "drop tasks/boards updated_at triggers (bump перенесён в UPDATE)",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0011_drop_updated_at_triggers.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 12,
            description: "board is_active marker + unique index (активная рабочая доска)",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0012_boards_is_active.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 13,
            description: "task_leases & idempotency_keys (Zero-Trust Leases, Fencing & Durable Execution, ADR-0013)",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0013_task_leases.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 14,
            description: "task_dependencies table for graph DAG & explicit blocker relations",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0014_task_dependencies.sql")),
            kind: MigrationKind::Up,
        },
    ];

    tauri_plugin_sql::Builder::default()
        .add_migrations("sqlite:todo.db", migrations)
        .build()
}
