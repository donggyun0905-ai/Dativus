mod helper;
mod locate;
mod winctl;
mod tabsbridge;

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

/// 브라우저 확장이 붙어 있으면 모든 프로필의 탭 (제목, 주소, 본문 앞부분). 없으면 빈 목록.
#[tauri::command]
async fn browser_tabs() -> Vec<tabsbridge::BrowserTab> {
    if tabsbridge::connected() == 0 {
        return vec![];
    }
    tabsbridge::list_tabs().await
}

/// 확장으로 그 탭을 고르고, Windows 쪽에서도 그 창을 맨 앞으로. 창 상자를 돌려준다.
#[tauri::command]
async fn browser_activate(client: u64, tab_id: i64, window_id: i64) -> Result<Option<[f64; 4]>, String> {
    let title = tabsbridge::activate(client, tab_id, window_id).await?;
    tokio::time::sleep(std::time::Duration::from_millis(150)).await; // 창 제목이 새 탭으로 바뀔 시간
    Ok(tauri::async_runtime::spawn_blocking(move || winctl::front_by_title(&title)).await.ok().flatten())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|_| {
            tabsbridge::start(); // 브라우저 확장 연결 창구 (127.0.0.1만)
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            idle_seconds,
            active_window,
            helper::dativus_chat,
            helper::dativus_observe,
            helper::dativus_screen,
            locate_on_screen,
            refine_point,
            list_windows,
            activate_window,
            browser_tabs,
            browser_activate
        ])
        .run(tauri::generate_context!())
        .expect("error while running Dati");
}
