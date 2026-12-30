#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::sync::Arc;
use tauri::Manager;
#[tauri::command]
async fn rpc(
    state: tauri::State<'_, Arc<gen_host::Runtime>>,
    method: String,
    params: serde_json::Value,
    id: u64,
) -> Result<serde_json::Value, String> {
    let runtime = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runtime.execute(&method, params, id))
        .await
        .map_err(|e| e.to_string())?
}
fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let root = app.path().app_data_dir()?;
            let runtime = gen_host::Runtime::new(root).map_err(std::io::Error::other)?;
            app.manage(Arc::new(runtime));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![rpc])
        .run(tauri::generate_context!())
        .expect("initialisation de Gen Electronic");
}
