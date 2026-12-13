mod helper;
mod locate;
mod winctl;
mod tabsbridge;
mod session;
mod updater;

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
    /// Dati 자기 창(본체·깃펜)인지. 활동 기록에서 뺀다
    own: bool,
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
            own: w.process_id as u32 == std::process::id(),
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

/// dativus://login?... 링크를 받았을 때: 코드를 토큰으로 바꾸고 화면에 알린다
fn handle_links(app: &tauri::AppHandle, urls: Vec<String>) {
    use tauri::{Emitter, Manager};
    for u in urls {
        let Some(link) = session::parse_link(&u) else { continue };
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let msg = match session::login_with_link(link).await {
                Ok(s) => serde_json::json!({ "ok": true, "username": s.username }),
                Err(e) => serde_json::json!({ "ok": false, "error": e }),
            };
            let _ = app.emit("dati-login", msg);
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.set_focus();
            }
        });
    }
}

/// 지금 로그인 상태 (화면 표시용: 토큰은 넘기지 않는다)
#[tauri::command]
fn session_info() -> serde_json::Value {
    match session::load() {
        Some(s) => serde_json::json!({ "loggedIn": true, "username": s.username, "workspaceId": s.workspace_id }),
        None => serde_json::json!({ "loggedIn": false }),
    }
}

#[tauri::command]
async fn logout() {
    session::logout().await;
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();
    // 서명 공개키를 넣고 빌드했을 때만 자동 업데이트를 켠다 (updater.rs)
    if let Some(key) = updater::pubkey() {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().pubkey(key).build());
    }
    builder
        .manage(updater::Pending::default())
        // 이미 켜져 있을 때 링크를 누르면 새로 뜨지 않고 켜진 Dati가 받는다 (deep-link보다 먼저 등록)
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            handle_links(app, argv.into_iter().filter(|a| a.starts_with("dativus://")).collect());
        }))
        .plugin(tauri_plugin_deep_link::init())
        .setup(|app| {
            use tauri::Manager;
            use tauri_plugin_deep_link::DeepLinkExt;
            tabsbridge::start(); // 브라우저 확장 연결 창구 (127.0.0.1만)
            if let Ok(dir) = app.path().app_local_data_dir() {
                session::init(&dir);
            }
            // 개발 중에는 설치 과정이 없으니 실행할 때 dativus:// 를 이 실행 파일에 연결한다
            #[cfg(any(windows, target_os = "linux"))]
            let _ = app.deep_link().register_all();
            // 링크로 처음 켜진 경우
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                handle_links(app.handle(), urls.into_iter().map(|u| u.to_string()).collect());
            }
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |ev| handle_links(&handle, ev.urls().into_iter().map(|u| u.to_string()).collect()));
            Ok(())
        })
        // 캐릭터 창(main)이 닫히면 프로그램 전체를 끈다. 안 그러면 보이지 않는 깃펜 창만 남아 계속 돌고,
        // 다시 켜도 '이미 켜져 있음'으로 처리돼 아무것도 안 뜬다 (2026-12-13 PC에서 확인)
        .on_window_event(|window, event| {
            use tauri::Manager;
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.app_handle().exit(0);
            }
        })
        .invoke_handler(tauri::generate_handler![
            idle_seconds,
            active_window,
            helper::dativus_chat,
            helper::dativus_observe,
            helper::dativus_screen,
            helper::server_status,
            locate_on_screen,
            refine_point,
            list_windows,
            activate_window,
            browser_tabs,
            browser_activate,
            session_info,
            logout,
            updater::check_update,
            updater::install_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running Dati");
}
