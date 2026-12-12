use user_idle::UserIdle;

/// OS 전체의 마지막 키보드/마우스 입력 이후 지난 초.
/// 화면을 보지 않고 "자리 비움"만 안다.
#[tauri::command]
fn idle_seconds() -> Result<u64, String> {
    UserIdle::get_time()
        .map(|t| t.as_seconds())
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![idle_seconds])
        .run(tauri::generate_context!())
        .expect("error while running Dati");
}
