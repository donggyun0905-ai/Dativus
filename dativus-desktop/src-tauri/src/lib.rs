mod helper;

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
        Ok(w) => Ok(Some(ActiveWindow {
            app: w.app_name,
            title: w.title,
            path: w.process_path.to_string_lossy().into_owned(),
        })),
        Err(()) => Ok(None),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            idle_seconds,
            active_window,
            helper::dativus_chat,
            helper::locate_on_screen
        ])
        .run(tauri::generate_context!())
        .expect("error while running Dati");
}
