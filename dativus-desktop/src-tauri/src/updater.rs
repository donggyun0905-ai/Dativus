//! Dati 자동 업데이트 (tauri-plugin-updater).
//!
//! - 새 버전 정보는 서버의 `https://<서버>/download/latest.json`에 있다 (tools/build-installer.ps1이 만든다)
//! - 서버 주소는 빌드할 때 넣은 허용 서버(DATI_ALLOWED_HOSTS) 중 첫 번째 바깥 서버. DATI_UPDATE_URL로 직접 줄 수도 있다
//! - 서명 공개키(DATI_UPDATER_PUBKEY)를 넣고 빌드한 경우에만 켜진다. 개발용 빌드(localhost)는 업데이트를 찾지 않는다
//! - 받은 파일은 공개키로 서명을 확인한 뒤에만 설치한다 (서버가 바뀌어도 가짜 설치 파일은 못 깐다)
use std::sync::Mutex;

use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

/// 빌드 때 들어간 서명 공개키 (minisign, tauri signer generate로 만든 .pub 내용)
pub fn pubkey() -> Option<&'static str> {
    option_env!("DATI_UPDATER_PUBKEY").map(str::trim).filter(|k| !k.is_empty())
}

fn is_local(host: &str) -> bool {
    host == "localhost" || host == "127.0.0.1" || host == "::1" || host.ends_with(".localhost")
}

/// 업데이트 정보 주소. 바깥 서버가 없으면 None (업데이트 끔)
pub fn update_url_with(explicit: Option<&str>, allowed: &[String]) -> Option<String> {
    if let Some(u) = explicit.map(str::trim).filter(|u| u.starts_with("https://")) {
        return Some(u.to_string());
    }
    allowed
        .iter()
        .find(|h| !is_local(h))
        .map(|h| format!("https://{h}/download/latest.json"))
}

fn update_url() -> Option<String> {
    update_url_with(option_env!("DATI_UPDATE_URL"), &crate::session::allowed_hosts())
}

#[derive(Default)]
pub struct Pending(pub Mutex<Option<Update>>);

/// 새 버전이 있으면 {version, current, notes}, 없거나 업데이트가 꺼져 있으면 null
#[tauri::command]
pub async fn check_update(app: AppHandle, pending: State<'_, Pending>) -> Result<Option<serde_json::Value>, String> {
    // 결과를 dati.log에 남긴다 (0.2.2에서 확인이 조용히 실패해 이유를 몰랐다, 2026-12-13)
    let r = check_update_inner(app, pending).await;
    match &r {
        Ok(Some(v)) => crate::diag::log(&format!("업데이트 확인: 새 버전 {}", v["version"])),
        Ok(None) => crate::diag::log("업데이트 확인: 최신"),
        Err(e) => crate::diag::log(&format!("업데이트 확인 실패: {e}")),
    }
    r
}

async fn check_update_inner(app: AppHandle, pending: State<'_, Pending>) -> Result<Option<serde_json::Value>, String> {
    if pubkey().is_none() {
        return Ok(None);
    }
    let Some(url) = update_url() else { return Ok(None) };
    let url = url.parse().map_err(|e| format!("업데이트 주소 오류: {e}"))?;
    let updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|e| e.to_string())?
        .build()
        .map_err(|e| e.to_string())?;
    let found = updater.check().await.map_err(|e| e.to_string())?;
    let info = found.as_ref().map(|u| {
        serde_json::json!({ "version": u.version, "current": u.current_version, "notes": u.body })
    });
    *pending.0.lock().unwrap() = found;
    Ok(info)
}

/// check_update로 찾은 새 버전을 받아 설치한다. Windows에서는 설치 프로그램이 뜨면서 Dati가 꺼지고, 설치 후 다시 켜진다
#[tauri::command]
pub async fn install_update(app: AppHandle, pending: State<'_, Pending>) -> Result<(), String> {
    let update = pending.0.lock().unwrap().take().ok_or("먼저 업데이트를 확인해 주세요")?;
    crate::diag::log(&format!("업데이트 설치 시작: {}", update.version));
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| {
            crate::diag::log(&format!("업데이트 설치 실패: {e}"));
            e.to_string()
        })?;
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hosts(s: &str) -> Vec<String> {
        s.split(',').map(String::from).collect()
    }

    #[test]
    fn 바깥_서버가_있으면_그_서버의_latest_json() {
        assert_eq!(
            update_url_with(None, &hosts("localhost,dativus.donggyun.app")).as_deref(),
            Some("https://dativus.donggyun.app/download/latest.json")
        );
    }

    #[test]
    fn 로컬만_있으면_업데이트_끔() {
        assert_eq!(update_url_with(None, &hosts("localhost,127.0.0.1")), None);
    }

    #[test]
    fn 직접_준_주소가_먼저_단_https만() {
        let h = hosts("dativus.donggyun.app");
        assert_eq!(update_url_with(Some("https://x.example/l.json"), &h).as_deref(), Some("https://x.example/l.json"));
        assert_eq!(
            update_url_with(Some("http://x.example/l.json"), &h).as_deref(),
            Some("https://dativus.donggyun.app/download/latest.json")
        );
    }
}
