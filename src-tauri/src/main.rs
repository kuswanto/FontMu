#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    fontmu_app_lib::builder()
        .setup(fontmu_app_lib::setup)
        .invoke_handler(fontmu_app_lib::invoke_handler())
        .run(tauri::generate_context!())
        .expect("error while running FontMu application");
}
