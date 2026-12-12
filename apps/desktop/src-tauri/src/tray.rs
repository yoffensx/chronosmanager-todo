use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager,
};

// Иконка трея: 512px PNG, сгенерированный из векторного icon.svg командой
// `pnpm tauri icon` (весь набор иконок рендерится из него). SVG системный
// трей не принимает, а default_window_icon() на Windows — декодированный
// .ico, у которого трей берёт мелкий слой и мылит на HiDPI. Крупный растр
// Windows уменьшает до размера трея чётко.
const TRAY_ICON_PNG: &[u8] = include_bytes!("../../../../assets/icons/icon.png");

/// Show + focus the quick-capture window (Quick Capture Win+Alt+N / трей).
pub fn show_quick_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("quick-capture") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Toggle окна быстрого захвата: видимое прячем, скрытое показываем.
pub fn toggle_quick_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("quick-capture") {
        if window.is_visible().unwrap_or(false) {
            let _ = window.hide();
        } else {
            show_quick_window(app);
        }
    }
}

/// Show + focus the main window (restores from tray).
pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn create_tray(app: &AppHandle) -> tauri::Result<()> {
    // System tray: open / quit + click-to-restore.
    let open_item = MenuItem::with_id(app, "open", "Открыть", true, None::<&str>)?;
    let quick_item = MenuItem::with_id(
        app,
        "quick-capture",
        "Быстрый захват (Super+Alt+N)",
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, "quit", "Выход", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_item, &quick_item, &quit_item])?;

    let tray_icon = tauri::image::Image::from_bytes(TRAY_ICON_PNG)
        .expect("bundled tray icon PNG must decode");

    TrayIconBuilder::with_id("main-tray")
        .icon(tray_icon)
        .tooltip("Chronosmanager")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main_window(app),
            "quick-capture" => show_quick_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .build(app)?;

    Ok(())
}
