use tauri_plugin_sql::{Migration, MigrationKind};

/// Миграции Chronos (SQLite): один файл — один домен; применяется один раз
/// и после релиза не изменяется (правила — database/README.md).
/// Список синхронен electron/main.ts (MIGRATIONS); контракт — tests/schema-contract.test.cjs.
pub fn init_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R, std::option::Option<tauri_plugin_sql::PluginConfig>> {
    let migrations = vec![
        Migration {
            version: 1,
            description: "core kanban: boards, columns, tasks",
            sql: include_str!("../database/migrations/0001_core_kanban.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "labels and task_labels",
            sql: include_str!("../database/migrations/0002_labels.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "subtasks",
            sql: include_str!("../database/migrations/0003_subtasks.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "calendars and calendar_events",
            sql: include_str!("../database/migrations/0004_calendar.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "templates",
            sql: include_str!("../database/migrations/0005_templates.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "column kinds (todo/in_progress/blocked/done) + seed Blocked",
            sql: include_str!("../database/migrations/0006_columns_kind_blocked.sql"),
            kind: MigrationKind::Up,
        },
    ];

    tauri_plugin_sql::Builder::default()
        .add_migrations("sqlite:todo.db", migrations)
        .build()
}
