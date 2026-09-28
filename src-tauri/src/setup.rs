use tauri::App;

#[allow(unused_variables)]
pub fn init(app: &mut App) -> std::result::Result<(), Box<dyn std::error::Error>> {
    crate::tray::create_tray(app.handle())?;

    Ok(())
}

pub fn handle_window_event(
    _window: &tauri::Window,
    _event: &tauri::WindowEvent,
) {
    // Closing the window hides to tray instead of quitting on Windows/macOS.
    // On Linux, GNOME often lacks a tray, so we exit normally on window close.
    #[cfg(not(target_os = "linux"))]
    if let tauri::WindowEvent::CloseRequested { api, .. } = _event {
        let _ = _window.hide();
        api.prevent_close();
    }
}
