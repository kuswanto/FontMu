pub mod commands;

use commands::*;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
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
