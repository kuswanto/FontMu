pub mod commands;

use commands::*;
use tauri::menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem};
use tauri::{Emitter, Manager};

/// The default macOS menu bar plus "Settings…" (⌘,) in the app menu.
fn build_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::default(app)?;
    if let Some(MenuItemKind::Submenu(app_menu)) = menu.items()?.into_iter().next() {
        let settings = MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?;
        // After "About FontMu" and its separator.
        app_menu.insert(&settings, 2)?;
        app_menu.insert(&PredefinedMenuItem::separator(app)?, 3)?;
    }
    Ok(menu)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .menu(build_menu)
        .on_menu_event(|app, event| {
            if event.id() == "settings" {
                let _ = app.emit_to("main", "fontmu://open-settings", ());
            }
        })
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let library = fontmu_core::Library::open(&data_dir)?;
            app.manage(AppState::new(library));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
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
            add_watched_folder,
            remove_watched_folder,
            get_google_fonts,
            install_google_font,
            uninstall_google_font,
        ])
        .run(tauri::generate_context!())
        .expect("error while running FontMu application");
}
