use tauri::App;

#[allow(unused_variables)]
pub fn init(app: &mut App) -> std::result::Result<(), Box<dyn std::error::Error>> {
    crate::tray::create_tray(app.handle())?;

    #[cfg(target_os = "windows")]
    apply_windows_taskbar_icon(app);

    // Legacy-shim до первого Database.load фронтенда (плагин мигрирует
    // лениво при первом подключении — setup выполняется раньше).
    if let Ok(db_path) = crate::commands::resolve_db_path(app.handle()) {
        let shim = tauri::async_runtime::block_on(async {
            let options = sqlx::sqlite::SqliteConnectOptions::new()
                .filename(&db_path)
                .create_if_missing(true);
            let pool = sqlx::sqlite::SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(options)
                .await?;
            let result = crate::db::ensure_legacy_columns(&pool).await;
            pool.close().await;
            result
        });
        if let Err(e) = shim {
            eprintln!("[chronos] ensure_legacy_columns: {e}");
        }
    }

    crate::tray::show_main_window(app.handle());

    Ok(())
}

#[cfg(target_os = "windows")]
fn apply_windows_taskbar_icon(app: &App) {
    use tauri::Manager;
    use windows_sys::Win32::Foundation::{HWND, LPARAM, WPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateIcon, SendMessageW, ICON_BIG, ICON_SMALL, WM_SETICON,
    };

    if let Some(window) = app.get_webview_window("main") {
        const ICON_BYTES: &[u8] = include_bytes!("../icons/128x128@2x.png");

        if let Ok(img) = tauri::image::Image::from_bytes(ICON_BYTES) {
            let _ = window.set_icon(img.clone());

            if let Ok(hwnd) = window.hwnd() {
                let width = img.width();
                let height = img.height();
                let mut rgba = img.rgba().to_vec();
                let pixel_count = (width * height) as usize;
                let mut and_mask = Vec::with_capacity(pixel_count);

                for i in 0..pixel_count {
                    let a = rgba[i * 4 + 3];
                    and_mask.push(a.wrapping_sub(255));
                    // RGBA to BGRA
                    rgba.swap(i * 4, i * 4 + 2);
                }

                unsafe {
                    let hicon = CreateIcon(
                        std::ptr::null_mut(),
                        width as i32,
                        height as i32,
                        1,
                        32,
                        and_mask.as_ptr(),
                        rgba.as_ptr(),
                    );

                    if !hicon.is_null() {
                        SendMessageW(
                            hwnd.0 as HWND,
                            WM_SETICON,
                            ICON_BIG as WPARAM,
                            hicon as LPARAM,
                        );
                        SendMessageW(
                            hwnd.0 as HWND,
                            WM_SETICON,
                            ICON_SMALL as WPARAM,
                            hicon as LPARAM,
                        );
                    }
                }
            }
        }
    }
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

