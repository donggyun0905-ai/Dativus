mod helper;
mod locate;
mod winctl;

use serde::Serialize;
use user_idle::UserIdle;

/// OS 전체의 마지막 키보드/마우스 입력 이후 지난 초.
/// 화면을 보지 않고 "자리 비움"만 안다.
#[tauri::command]
fn idle_seconds() -> Result<u64, String> {
    UserIdle::get_time()
        .map(|t| t.as_seconds())
        .map_err(|e| e.to_string())
}

#[derive(Serialize)]
struct ActiveWindow {
    /// 실행 파일 이름 (예: "chrome.exe" → "chrome")
    app: String,
    /// 창 제목. 프론트에서 분류에만 쓰고 저장하지 않는다.
    title: String,
    /// 실행 파일 경로 (Steam 게임 판별용: ...\steamapps\common\...)
    path: String,
}

/// 지금 맨 앞에 있는 창의 앱 이름과 제목. 스크린샷은 찍지 않는다.
#[tauri::command]
fn active_window() -> Result<Option<ActiveWindow>, String> {
    match active_win_pos_rs::get_active_window() {
        Ok(w) => Ok(Some({
            locate::remember_foreground(w.process_id as u32);
            ActiveWindow {
            app: w.app_name,
            title: w.title,
            path: w.process_path.to_string_lossy().into_owned(),
        }})),
        Err(()) => Ok(None),
    }
}

/// "찾아줘": 접근성 트리 → OCR 순서로 이 PC 안에서만 찾는다. 좌표는 물리 픽셀.
#[tauri::command]
async fn locate_on_screen(app: tauri::AppHandle, target: String) -> Result<locate::Located, String> {
    use tauri::Manager;
    let dir = app.path().app_local_data_dir().ok().map(|d| d.join("screens"));
    tauri::async_runtime::spawn_blocking(move || locate::locate(&target, dir.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn refine_point(rect: [f64; 4], name: String) -> Result<(f64, f64), String> {
    tauri::async_runtime::spawn_blocking(move || locate::refine_point(rect, &name))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_windows() -> Result<Vec<winctl::WinItem>, String> {
    tauri::async_runtime::spawn_blocking(winctl::list_windows).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn activate_window(item: winctl::WinItem) -> Result<[f64; 4], String> {
    tauri::async_runtime::spawn_blocking(move || winctl::activate(&item)).await.map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            idle_seconds,
            active_window,
            helper::dativus_chat,
            helper::dativus_observe,
            helper::dativus_screen,
            locate_on_screen,
            refine_point,
            list_windows,
            activate_window
        ])
        .run(tauri::generate_context!())
        .expect("error while running Dati");
}
