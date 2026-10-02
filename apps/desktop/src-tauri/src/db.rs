use tauri_plugin_sql::{Migration, MigrationKind};

/// Миграции Chronos (SQLite): один файл — один домен; применяется один раз
/// и после релиза не изменяется (правила — packages/db-schema/README.md).
/// Список синхронен electron/main.ts (MIGRATIONS); контракт — tests/schema-contract.test.cjs.
/// SSOT каталога — packages/db-schema/migrations/ (ADR-0008), include_str!
/// вшивает файлы на этапе компиляции.
pub fn init_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R, std::option::Option<tauri_plugin_sql::PluginConfig>> {
    let migrations = vec![
        Migration {
            version: 1,
            description: "core kanban: boards, columns, tasks",
            sql: include_str!("../../../../packages/db-schema/migrations/0001_core_kanban.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "labels and task_labels",
            sql: include_str!("../../../../packages/db-schema/migrations/0002_labels.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "subtasks",
            sql: include_str!("../../../../packages/db-schema/migrations/0003_subtasks.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "calendars and calendar_events",
            sql: include_str!("../../../../packages/db-schema/migrations/0004_calendar.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "templates",
            sql: include_str!("../../../../packages/db-schema/migrations/0005_templates.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "column kinds (todo/in_progress/blocked/done) + seed Blocked",
            sql: include_str!("../../../../packages/db-schema/migrations/0006_columns_kind_blocked.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 7,
            description: "column kind ready + seed Ready (модель Hermes, ADR-0006)",
            sql: include_str!("../../../../packages/db-schema/migrations/0007_columns_kind_ready.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 8,
            description: "canonical English names for default kind columns (ADR-0006)",
            sql: include_str!("../../../../packages/db-schema/migrations/0008_canonical_column_names.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 9,
            description: "board archive + board groups (sidebar АКТИВ/АРХИВ, кластеризация)",
            sql: include_str!("../../../../packages/db-schema/migrations/0009_boards_archive_group.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 10,
            description: "performance indexes for snapshot queries (deleted_at+position и др.)",
            sql: include_str!("../../../../packages/db-schema/migrations/0010_performance_indexes.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 11,
            description: "drop tasks/boards updated_at triggers (bump перенесён в UPDATE)",
            sql: include_str!("../../../../packages/db-schema/migrations/0011_drop_updated_at_triggers.sql"),
            kind: MigrationKind::Up,
        },
    ];

    tauri_plugin_sql::Builder::default()
        .add_migrations("sqlite:todo.db", migrations)
        .build()
}
