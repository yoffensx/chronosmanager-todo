pub mod backup;
pub mod commands;
pub mod db;
pub mod setup;
pub mod tray;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
    }

    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(db::init_plugin());

    // Autostart is desktop-only.
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        use tauri_plugin_autostart::MacosLauncher;
        builder = builder.plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ));
    }

    builder
        .invoke_handler(tauri::generate_handler![
            commands::sql_batch,
            commands::sql_select_batch,
            commands::save_backup_file,
            commands::save_markdown_file,
            commands::open_backup_file,
            backup::backup_before_migrations_cmd,
            backup::snapshot_db_cmd,
            backup::auto_snapshot_cmd
        ])
        .setup(setup::init)
        .on_window_event(setup::handle_window_event)
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
