use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{
    App, AppHandle, Manager, Window, WindowEvent,
    menu::MenuBuilder,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

use crate::config::app_settings::desktop_settings;

static QUITTING: AtomicBool = AtomicBool::new(false);

pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn init(app: &App) -> tauri::Result<()> {
    let locale = std::env::var("LANG").unwrap_or_default();
    let (show_label, quit_label) = match locale.split(['-', '_', '.']).next() {
        Some("zh") => ("显示 Clover", "退出"),
        Some("ja") => ("Clover を表示", "終了"),
        _ => ("Show Clover", "Quit"),
    };
    let menu = MenuBuilder::new(app)
        .text("show", show_label)
        .text("quit", quit_label)
        .build()?;
    let mut tray = TrayIconBuilder::new().menu(&menu).show_menu_on_left_click(false);
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.on_menu_event(|app, event| match event.id().as_ref() {
        "show" => show(app),
        "quit" => {
            QUITTING.store(true, Ordering::Relaxed);
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.close();
            }
            app.exit(0);
        }
        _ => {}
    })
    .on_tray_icon_event(|tray, event| {
        if let TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            ..
        } = event
        {
            show(tray.app_handle());
        }
    })
    .build(app)?;
    Ok(())
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event
        && window.label() == "main"
        && !QUITTING.load(Ordering::Relaxed)
        && desktop_settings().close_to_tray
    {
        api.prevent_close();
        if let Err(error) = window.hide() {
            log::warn!("Could not hide the main window: {error}");
        }
    }
}
