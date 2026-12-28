use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{
    App, AppHandle, Manager, Window, WindowEvent,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

use crate::config::app_settings::desktop_settings;

static QUITTING: AtomicBool = AtomicBool::new(false);
static TRAY_AVAILABLE: AtomicBool = AtomicBool::new(false);

pub fn prepare_exit() {
    QUITTING.store(true, Ordering::Relaxed);
}

struct TrayItems {
    show: MenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
}

fn labels(locale: &str) -> (&'static str, &'static str) {
    match locale {
        "zh-CN" => ("显示 Clover", "退出"),
        "ja" => ("Clover を表示", "終了"),
        _ => ("Show Clover", "Quit"),
    }
}

pub fn update_tray_locale(app: &AppHandle, locale: &str) -> tauri::Result<()> {
    if let Some(items) = app.try_state::<TrayItems>() {
        let (show, quit) = labels(locale);
        items.show.set_text(show)?;
        items.quit.set_text(quit)?;
    }
    Ok(())
}

pub fn show(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    if let Err(error) = app.set_activation_policy(tauri::ActivationPolicy::Regular) {
        log::warn!("Could not restore macOS activation policy: {error}");
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn init(app: &App) -> tauri::Result<()> {
    let (show_label, quit_label) = labels("en");
    let items = TrayItems {
        show: MenuItem::with_id(app, "show", show_label, true, None::<&str>)?,
        quit: MenuItem::with_id(app, "quit", quit_label, true, None::<&str>)?,
    };
    let menu = Menu::with_items(app, &[&items.show, &items.quit])?;
    let mut tray = TrayIconBuilder::new()
        .tooltip("Clover")
        .menu(&menu)
        .show_menu_on_left_click(false);
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    } else {
        tray = tray.title("Clover");
    }
    tray.on_menu_event(|app, event| match event.id().as_ref() {
        "show" => show(app),
        "quit" => {
            prepare_exit();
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
    app.manage(items);
    TRAY_AVAILABLE.store(true, Ordering::Relaxed);
    Ok(())
}

fn should_hide_on_close(tray_available: bool, close_to_tray: bool, quitting: bool) -> bool {
    tray_available && close_to_tray && !quitting
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event
        && window.label() == "main"
        && should_hide_on_close(
            TRAY_AVAILABLE.load(Ordering::Relaxed),
            desktop_settings().close_to_tray,
            QUITTING.load(Ordering::Relaxed),
        )
    {
        api.prevent_close();
        if let Err(error) = window.hide() {
            log::warn!("Could not hide the main window: {error}");
            #[cfg(target_os = "macos")]
            return;
        }
        #[cfg(target_os = "macos")]
        if let Err(error) = window
            .app_handle()
            .set_activation_policy(tauri::ActivationPolicy::Accessory)
        {
            log::warn!("Could not hide macOS Dock icon: {error}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn close_only_hides_a_window_reachable_from_the_tray() {
        assert!(!should_hide_on_close(false, true, false));
        assert!(!should_hide_on_close(true, false, false));
        assert!(!should_hide_on_close(true, true, true));
        assert!(should_hide_on_close(true, true, false));
    }

    #[test]
    fn tray_menu_uses_the_app_locale() {
        assert_eq!(labels("en"), ("Show Clover", "Quit"));
        assert_eq!(labels("zh-CN"), ("显示 Clover", "退出"));
        assert_eq!(labels("ja"), ("Clover を表示", "終了"));
    }
}
