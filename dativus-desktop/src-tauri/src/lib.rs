mod autostart;
mod diag;
mod helper;
mod locate;
mod pcinfo;
mod research;
mod panes;
mod penhit;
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

/// 앱 이름은 실행 파일 이름(확장자 없이)으로 통일한다: chrome, msedge, Code ...
/// 라이브러리의 app_name은 파일 설명("Google Chrome", "Microsoft Edge", "KakaoTalk(32-bit)")이라
/// activity.js의 목록과 안 맞아서 브라우저를 브라우저로 못 알아봤다 (2026-12-15).
fn exe_name(path: &std::path::Path, fallback: &str) -> String {
    match path.file_stem().and_then(|s| s.to_str()) {
        // 스토어 앱은 껍데기 프로그램 경로가 올 수 있다. 그때는 라이브러리가 찾은 이름을 쓴다
        Some(s) if !s.is_empty() && !s.eq_ignore_ascii_case("ApplicationFrameHost") => s.to_string(),
        _ => fallback.split('\0').next().unwrap_or("").trim().to_string(),
    }
}

/// 지금 맨 앞에 있는 창의 앱 이름과 제목. 스크린샷은 찍지 않는다.
#[tauri::command]
fn active_window() -> Result<Option<ActiveWindow>, String> {
    match active_win_pos_rs::get_active_window() {
        Ok(w) => Ok(Some({
            locate::remember_foreground(w.process_id as u32);
            ActiveWindow {
            app: exe_name(&w.process_path, &w.app_name),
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

/// 같은 프로필의 브라우저에 새 탭으로 연다. 확장이 없거나 옛 버전이면 false → 기본 브라우저로 연다.
#[tauri::command]
async fn browser_open(url: String, profile: String, browser: String) -> bool {
    tabsbridge::open(&url, &profile, &browser).await
}

/// 지금 보는 탭의 본문 (긴 글 요약). 확장이 옛 버전이면 None
#[tauri::command]
async fn browser_read(client: u64, tab_id: i64) -> Option<String> {
    tabsbridge::read(client, tab_id).await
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

/// 설정창. 이미 떠 있으면 앞으로 가져온다 (창 모양은 tauri.conf.json의 "settings")
#[tauri::command]
async fn open_settings(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    if let Some(w) = app.get_webview_window("settings") {
        let _ = w.unminimize();
        let _ = w.show();
        return w.set_focus().map_err(|e| e.to_string());
    }
    let conf = app.config().app.windows.iter().find(|w| w.label == "settings").cloned().ok_or("설정창 정보가 없어요")?;
    let mut b = tauri::WebviewWindowBuilder::from_config(&app, &conf).map_err(|e| e.to_string())?;
    // Dati는 '항상 위'라서 겹치면 설정 버튼을 가린다 → 옆자리에 연다
    if let Some((x, y)) = beside_dati(&app, conf.width, conf.height) {
        b = b.position(x, y);
    }
    b.build().map(|_| ()).map_err(|e| e.to_string())
}

/// Dati 옆에 w×h 창을 둘 자리 (논리 픽셀). 양쪽 다 좁으면 None → 화면 가운데
fn beside_dati(app: &tauri::AppHandle, w: f64, h: f64) -> Option<(f64, f64)> {
    use tauri::Manager;
    let main = app.get_webview_window("main")?;
    let m = main.current_monitor().ok()??;
    let k = m.scale_factor();
    let (p, s) = (main.outer_position().ok()?, main.outer_size().ok()?);
    let area = m.work_area();
    let left = area.position.x as f64 / k;
    let top = area.position.y as f64 / k;
    beside(
        (left, top, left + area.size.width as f64 / k, top + area.size.height as f64 / k),
        (p.x as f64 / k, p.y as f64 / k, s.width as f64 / k, s.height as f64 / k),
        (w + 16.0, h + 40.0), // 창 테두리와 제목 줄
    )
}

/// area = (왼, 위, 오른, 아래), dati = (x, y, 너비, 높이). 넓은 쪽에, 아래 끝을 Dati와 맞춘다
fn beside(area: (f64, f64, f64, f64), dati: (f64, f64, f64, f64), (w, h): (f64, f64)) -> Option<(f64, f64)> {
    const GAP: f64 = 8.0;
    let (room_l, room_r) = (dati.0 - area.0, area.2 - (dati.0 + dati.2));
    if room_l.max(room_r) < w + GAP {
        return None;
    }
    let x = if room_l >= room_r { dati.0 - GAP - w } else { dati.0 + dati.2 + GAP };
    let y = (dati.1 + dati.3 - h).min(area.3 - h).max(area.1);
    Some((x, y))
}

#[cfg(test)]
mod beside_tests {
    use super::beside;

    const AREA: (f64, f64, f64, f64) = (0.0, 0.0, 1920.0, 1040.0);

    #[test]
    fn 설정창은_dati와_겹치지_않는다() {
        for x in [0.0, 300.0, 800.0, 1004.0, 1660.0] {
            let (wx, wy) = beside(AREA, (x, 588.0, 260.0, 420.0), (736.0, 600.0)).unwrap();
            assert!(wx + 736.0 <= x || wx >= x + 260.0, "{x} → {wx}");
            assert!(wx >= 0.0 && wx + 736.0 <= 1920.0 && wy >= 0.0 && wy + 600.0 <= 1040.0);
        }
    }

    #[test]
    fn 자리가_없으면_가운데() {
        assert_eq!(beside((0.0, 0.0, 1280.0, 700.0), (500.0, 200.0, 260.0, 420.0), (736.0, 600.0)), None);
    }
}

/// Dati 크기(1 = 260x420)와 항상 위. 그림 크기는 화면 쪽(CSS zoom)이 맞춘다
#[tauri::command]
async fn set_look(app: tauri::AppHandle, scale: f64, on_top: bool, head_x: f64, head_y: f64) -> Result<(), String> {
    use tauri::Manager;
    let scale = scale.clamp(0.5, 2.0);
    let main = app.get_webview_window("main").ok_or("Dati 창이 없어요")?;
    main.set_size(tauri::LogicalSize::new(260.0 * scale, 420.0 * scale)).map_err(|e| e.to_string())?;
    for w in [Some(main), app.get_webview_window("pen")].into_iter().flatten() {
        w.set_always_on_top(on_top).map_err(|e| e.to_string())?;
    }
    panes::set_on_top(&app, on_top);
    panes::set_head(&app, head_x, head_y);
    Ok(())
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
            penhit::start(app.handle().clone()); // 깃펜 그림 위에서만 클릭 받기
            tabsbridge::start(); // 브라우저 확장 연결 창구 (127.0.0.1만)
            if let Ok(dir) = app.path().app_local_data_dir() {
                diag::init(&dir, &app.package_info().version.to_string());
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
        // 캐릭터 창(main)을 사용자가 닫으면(Alt+F4, 메뉴 '종료') 프로그램 전체를 끈다.
        // 안 그러면 보이지 않는 깃펜 창만 남아 '이미 켜져 있음'이 된다 (2026-12-13).
        // 사용자가 닫지 않았는데 창이 없어지면(WebView 오류, 전체 화면 게임 등) 끄지 않고 다시 띄운다.
        // 0.2.1에서 게임 중 Dati가 혼자 꺼진 일 (2026-12-13). 이유는 dati.log에 남는다.
        .on_window_event(|window, event| {
            use std::sync::atomic::Ordering;
            use tauri::Manager;
            if matches!(event, tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)) {
                match window.label() {
                    "main" => panes::follow(window.app_handle()),
                    "panel" => panes::panel_moved(window.app_handle()),
                    _ => {}
                }
            }
            if window.label() != "main" {
                return;
            }
            match event {
                tauri::WindowEvent::CloseRequested { .. } => {
                    diag::log("사용자가 캐릭터 창 닫기 요청");
                    diag::USER_CLOSE.store(true, Ordering::SeqCst);
                }
                tauri::WindowEvent::Destroyed => {
                    let app = window.app_handle().clone();
                    if diag::USER_CLOSE.load(Ordering::SeqCst) {
                        diag::log("캐릭터 창 닫힘 → 종료");
                        app.exit(0);
                    } else if diag::may_recreate(diag::now_secs()) {
                        diag::log("캐릭터 창이 저절로 없어짐 → 다시 띄움");
                        std::thread::spawn(move || {
                            std::thread::sleep(std::time::Duration::from_millis(500));
                            let conf = app.config().app.windows.iter().find(|w| w.label == "main").cloned();
                            let ok = conf
                                .and_then(|c| tauri::WebviewWindowBuilder::from_config(&app, &c).ok())
                                .map(|b| b.build().is_ok())
                                .unwrap_or(false);
                            if !ok {
                                diag::log("다시 띄우기 실패 → 종료");
                                app.exit(1);
                            }
                        });
                    } else {
                        diag::log("10분 안에 세 번 넘게 없어짐 → 종료");
                        app.exit(1);
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            idle_seconds,
            active_window,
            helper::dativus_chat,
            helper::dativus_observe,
            helper::dativus_screen,
            helper::dati_assist,
            helper::dati_todos,
            helper::server_status,
            helper::voice_status,
            helper::voice_speak,
            penhit::pen_clickable,
            penhit::pen_covered,
            locate_on_screen,
            refine_point,
            list_windows,
            activate_window,
            browser_tabs,
            browser_activate,
            browser_open,
            browser_read,
            pcinfo::resource_usage,
            pcinfo::downloads_old,
            pcinfo::downloads_trash,
            pcinfo::clipboard_text,
            pcinfo::screen_text,
            pcinfo::open_url,
            pcinfo::launch_app,
            pcinfo::local_llm,
            pcinfo::about_info,
            open_settings,
            set_look,
            panes::bubble_fit,
            panes::panel_show,
            panes::site_open,
            panes::sites_keep,
            research::research_fetch,
            autostart::autostart_get,
            autostart::autostart_set,
            session_info,
            logout,
            updater::check_update,
            updater::install_update
        ])
        .build(tauri::generate_context!())
        .expect("error while running Dati")
        .run(|_app, event| match event {
            tauri::RunEvent::ExitRequested { code, .. } => diag::log(&format!("종료 요청 (code {code:?})")),
            tauri::RunEvent::Exit => diag::log("종료"),
            _ => {}
        });
}

#[cfg(test)]
mod app_name_tests {
    use super::exe_name;
    use std::path::Path;

    #[test]
    fn uses_exe_name_not_description() {
        let edge = Path::new(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe");
        assert_eq!(exe_name(edge, "Microsoft Edge"), "msedge");
        assert_eq!(exe_name(Path::new(r"C:\Kakao\KakaoTalk.exe"), "KakaoTalk(32-bit)"), "KakaoTalk");
        assert_eq!(exe_name(Path::new(r"C:\Windows\System32\ApplicationFrameHost.exe"), "설정"), "설정");
        assert_eq!(exe_name(Path::new(""), "NVIDIA App\0\u{18}x"), "NVIDIA App");
    }
}
