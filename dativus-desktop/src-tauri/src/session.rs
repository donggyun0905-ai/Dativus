//! Dati 로그인: 웹의 'Dati 켜기' → dativus://login?code=…&api=…&ai=… 링크로 앱이 열린다.
//! 일회용 코드를 Dativus 서버(Spring)에서 토큰으로 바꾸고, 앱 데이터 폴더의 session.json에 둔다.
//! access token은 만료 1분 전에 refresh token으로 새로 받는다. 비밀키는 PC에 두지 않는다.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Session {
    /// Spring 주소 (로그인, 토큰 갱신)
    pub api: String,
    /// FastAPI 주소 (대화, 찾기)
    pub ai: String,
    pub access_token: String,
    pub refresh_token: String,
    pub user_id: String,
    pub workspace_id: Option<String>,
    pub username: Option<String>,
    /// access token 만료 (유닉스 초)
    pub expires_at: u64,
}

#[derive(Deserialize, Debug, PartialEq)]
pub struct LoginLink {
    pub code: String,
    pub api: String,
    pub ai: String,
}

static STORE: Mutex<Option<PathBuf>> = Mutex::new(None);

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs()
}

/// 앱 시작 때: 세션 파일 위치 (앱 데이터 폴더)
pub fn init(dir: &Path) {
    let _ = std::fs::create_dir_all(dir);
    *STORE.lock().unwrap() = Some(dir.join("session.json"));
}

fn path() -> Option<PathBuf> {
    STORE.lock().unwrap().clone()
}

pub fn load() -> Option<Session> {
    let text = std::fs::read_to_string(path()?).ok()?;
    serde_json::from_str(&text).ok()
}

fn save(s: &Session) -> Result<(), String> {
    let p = path().ok_or("세션 위치가 정해지지 않았어요")?;
    std::fs::write(&p, serde_json::to_string(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

pub fn clear() {
    if let Some(p) = path() {
        let _ = std::fs::remove_file(p);
    }
}

/// http(s) 주소만, 끝 / 없이
fn clean_base(u: &str) -> Option<String> {
    let u = u.trim().trim_end_matches('/');
    (u.starts_with("http://") || u.starts_with("https://")).then(|| u.to_string())
}

/// dativus://login?code=..&api=..&ai=.. 읽기
pub fn parse_link(url: &str) -> Option<LoginLink> {
    let rest = url.strip_prefix("dativus://")?;
    let (route, query) = rest.split_once('?')?;
    if route.trim_end_matches('/') != "login" {
        return None;
    }
    let mut code = None;
    let mut api = None;
    let mut ai = None;
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let v = urlencoding_decode(v);
        match k {
            "code" => code = Some(v),
            "api" => api = clean_base(&v),
            "ai" => ai = clean_base(&v),
            _ => {}
        }
    }
    let code = code.filter(|c| !c.is_empty() && c.len() <= 200)?;
    Some(LoginLink { code, api: api?, ai: ai? })
}

fn urlencoding_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%' && i + 2 < bytes.len())
            .then(|| std::str::from_utf8(&bytes[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()))
            .flatten();
        match (bytes[i], hex) {
            (_, Some(b)) => {
                out.push(b);
                i += 3;
            }
            (b'+', _) => {
                out.push(b' ');
                i += 1;
            }
            (b, _) => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[derive(Deserialize)]
struct LoginResponse {
    access_token: String,
    refresh_token: String,
    user_id: String,
    workspace_id: Option<String>,
    username: Option<String>,
}

/// JWT 본문의 exp (서명은 확인하지 않음: 만료 시각만 본다)
fn jwt_exp(token: &str) -> Option<u64> {
    use base64::Engine;
    let part = token.split('.').nth(1)?;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(part.trim_end_matches('=')).ok()?;
    serde_json::from_slice::<serde_json::Value>(&bytes).ok()?.get("exp")?.as_u64()
}

fn from_response(api: String, ai: String, r: LoginResponse) -> Session {
    let expires_at = jwt_exp(&r.access_token).unwrap_or(now() + 600);
    Session {
        api,
        ai,
        access_token: r.access_token,
        refresh_token: r.refresh_token,
        user_id: r.user_id,
        workspace_id: r.workspace_id,
        username: r.username,
        expires_at,
    }
}

async fn post(url: &str, body: serde_json::Value) -> Result<LoginResponse, String> {
    let res = reqwest::Client::new()
        .post(url)
        .json(&body)
        .timeout(std::time::Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| format!("Dativus 서버에 연결할 수 없어요: {e}"))?;
    let status = res.status();
    let v: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(v.get("error").and_then(|e| e.as_str()).unwrap_or("로그인 실패").to_string());
    }
    serde_json::from_value(v).map_err(|e| e.to_string())
}

/// 링크의 일회용 코드를 토큰으로 바꾸고 저장
pub async fn login_with_link(link: LoginLink) -> Result<Session, String> {
    let r = post(&format!("{}/api/v1/auth/desktop-exchange", link.api), serde_json::json!({ "code": link.code })).await?;
    let s = from_response(link.api, link.ai, r);
    save(&s)?;
    Ok(s)
}

/// 쓸 수 있는 access token (곧 만료되면 갱신). 로그인 안 돼 있으면 None.
pub async fn access_token() -> Result<Option<(String, Session)>, String> {
    let Some(s) = load() else { return Ok(None) };
    if s.expires_at > now() + 60 {
        return Ok(Some((s.access_token.clone(), s)));
    }
    match post(&format!("{}/api/v1/auth/refresh", s.api), serde_json::json!({ "refresh_token": s.refresh_token })).await {
        Ok(r) => {
            let n = from_response(s.api.clone(), s.ai.clone(), r);
            save(&n)?;
            Ok(Some((n.access_token.clone(), n)))
        }
        Err(e) => {
            clear(); // refresh도 만료: 웹에서 다시 'Dati 켜기'
            Err(format!("로그인이 만료됐어요. 웹에서 'Dati 켜기'를 다시 눌러 주세요. ({e})"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_login_link() {
        let l = parse_link("dativus://login?code=abc_DEF-123&api=http%3A%2F%2Flocalhost%3A8080%2F&ai=https%3A%2F%2Fai.example.com").unwrap();
        assert_eq!(l, LoginLink { code: "abc_DEF-123".into(), api: "http://localhost:8080".into(), ai: "https://ai.example.com".into() });
        assert!(parse_link("dativus://login/?code=x&api=http%3A%2F%2Fa&ai=http%3A%2F%2Fb").is_some());
    }

    #[test]
    fn rejects_bad_links() {
        assert!(parse_link("dativus://other?code=x&api=http%3A%2F%2Fa&ai=http%3A%2F%2Fb").is_none());
        assert!(parse_link("dativus://login?api=http%3A%2F%2Fa&ai=http%3A%2F%2Fb").is_none(), "코드 없음");
        assert!(parse_link("dativus://login?code=x&api=file%3A%2F%2F%2Fc&ai=http%3A%2F%2Fb").is_none(), "http(s)만");
        assert!(parse_link("https://login?code=x").is_none());
    }

    #[test]
    fn reads_jwt_exp() {
        use base64::Engine;
        let body = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(br#"{"user_id":"u","exp":1900000000}"#);
        assert_eq!(jwt_exp(&format!("h.{body}.s")), Some(1_900_000_000));
    }

    #[test]
    fn saves_and_loads_session() {
        let dir = std::env::temp_dir().join(format!("dati-session-{}", now()));
        init(&dir);
        let s = Session { api: "http://a".into(), ai: "http://b".into(), access_token: "t".into(), user_id: "u".into(), expires_at: now() + 3600, ..Default::default() };
        save(&s).unwrap();
        assert_eq!(load(), Some(s));
        clear();
        assert_eq!(load(), None);
        let _ = std::fs::remove_dir_all(dir);
    }
}
