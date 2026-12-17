//! FontMu's Tauri shell. The pieces are public so FontMu Pro (web and Mac App Store
//! editions) can reuse the whole free app and add its own commands on top:
//!
//! ```ignore
//! fontmu_app_lib::builder()               // plugins, menu, menu events
//!     .setup(|app| { fontmu_app_lib::setup(app)?; /* … */ Ok(()) })
//!     .invoke_handler(/* fontmu_app_lib::invoke_handler() + extra commands */)
//!     .run(tauri::generate_context!())
//! ```
//!
//! `tauri::generate_context!()` lives in `main.rs` so depending on this crate never embeds
//! the free app's frontend.

pub mod commands;

use commands::*;
use tauri::ipc::Invoke;
use tauri::menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem};
use tauri::{App, Emitter, Manager, Wry};
use tauri_plugin_opener::OpenerExt;

/// FontMu Pro's page: buy on the web or get it from the Mac App Store.
pub const PRO_URL: &str = "https://fontmu.wanto.work/pro.html";

/// The default macOS menu bar plus "Settings…" (⌘,) in the app menu.
pub fn build_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::default(app)?;
    if let Some(MenuItemKind::Submenu(app_menu)) = menu.items()?.into_iter().next() {
        let settings = MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?;
        // After "About FontMu" and its separator.
        app_menu.insert(&settings, 2)?;
        app_menu.insert(&PredefinedMenuItem::separator(app)?, 3)?;
    }
    Ok(menu)
}

/// Builder with FontMu's plugins and menu. Callers add `setup`, `invoke_handler` and `run`.
pub fn builder() -> tauri::Builder<Wry> {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .menu(build_menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "settings" => {
                let _ = app.emit_to("main", "fontmu://open-settings", ());
            }
            "upgrade-pro" => {
                let _ = app.opener().open_url(PRO_URL, None::<&str>);
            }
            _ => {}
        })
}

/// Open-source app only: "Upgrade to FontMu Pro…" under "About FontMu".
pub fn add_upgrade_menu_item(app: &App<Wry>) -> tauri::Result<()> {
    let Some(menu) = app.menu() else {
        return Ok(());
    };
    if let Some(MenuItemKind::Submenu(app_menu)) = menu.items()?.into_iter().next() {
        let upgrade = MenuItem::with_id(
            app,
            "upgrade-pro",
            "Upgrade to FontMu Pro…",
            true,
            None::<&str>,
        )?;
        app_menu.insert(&upgrade, 1)?;
    }
    Ok(())
}

/// Opens the font library and registers the shared [`AppState`].
pub fn setup(app: &mut App<Wry>) -> Result<(), Box<dyn std::error::Error>> {
    let data_dir = app.path().app_data_dir()?;
    let library = fontmu_core::Library::open(&data_dir)?;
    app.manage(AppState::new(library));
    Ok(())
}

/// Names of every command handled by [`invoke_handler`].
pub const COMMANDS: &[&str] = &[
    "load_library",
    "rescan_library",
    "get_library_summary",
    "set_fonts_active",
    "read_font_face",
    "create_collection",
    "rename_collection",
    "delete_collection",
    "add_fonts_to_collection",
    "remove_fonts_from_collection",
    "create_smart_collection",
    "update_smart_collection",
    "delete_smart_collection",
    "get_google_fonts",
    "install_google_font",
    "uninstall_google_font",
];

/// IPC handler for the free app's commands (keep in sync with [`COMMANDS`]).
pub fn invoke_handler() -> impl Fn(Invoke<Wry>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        load_library,
        rescan_library,
        get_library_summary,
        set_fonts_active,
        read_font_face,
        create_collection,
        rename_collection,
        delete_collection,
        add_fonts_to_collection,
        remove_fonts_from_collection,
        create_smart_collection,
        update_smart_collection,
        delete_smart_collection,
        get_google_fonts,
        install_google_font,
        uninstall_google_font,
    ]
}

#[cfg(test)]
mod tests {
    #[test]
    fn command_list_matches_handler() {
        let source = include_str!("lib.rs");
        let handler = source
            .split("tauri::generate_handler![")
            .nth(1)
            .and_then(|s| s.split(']').next())
            .unwrap();
        let handled: Vec<&str> = handler
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        assert_eq!(handled, super::COMMANDS);
    }
}
