use tauri_plugin_sql::{Migration, MigrationKind};

pub fn init_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R, std::option::Option<tauri_plugin_sql::PluginConfig>> {
    let migrations = vec![
        Migration {
            version: 1,
            description: "create initial schema",
            sql: include_str!("../migrations/0001_init.sql"),
            kind: MigrationKind::Up,
        },
    ];

    tauri_plugin_sql::Builder::default()
        .add_migrations("sqlite:todo.db", migrations)
        .build()
}
