#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    fontmu_app_lib::builder()
        .setup(|app| {
            fontmu_app_lib::setup(app)?;
            fontmu_app_lib::add_upgrade_menu_item(app)?;
            Ok(())
        })
        .invoke_handler(fontmu_app_lib::invoke_handler())
        .run(tauri::generate_context!())
        .expect("error while running FontMu application");
}
