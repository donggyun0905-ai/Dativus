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

/// 로그인 링크가 가리켜도 되는 서버 호스트. 빌드할 때 DATI_ALLOWED_HOSTS="dativus.example.com,localhost"로 정한다.
/// 링크 안의 주소를 그대로 믿으면 아무 웹페이지나 가짜 서버로 Dati를 붙여 화면 글자·탭 내용을 가져갈 수 있다.
const DEFAULT_ALLOWED_HOSTS: &str = "localhost,127.0.0.1";

pub(crate) fn allowed_hosts() -> Vec<String> {
    option_env!("DATI_ALLOWED_HOSTS")
        .unwrap_or(DEFAULT_ALLOWED_HOSTS)
        .split(',')
        .map(|h| h.trim().to_ascii_lowercase())
        .filter(|h| !h.is_empty())
        .collect()
}

/// http(s)://host[:port]/... 에서 host (소문자, 포트 뺌). 사용자 정보(@)가 있으면 거절.
fn host_of(base: &str) -> Option<String> {
    let rest = base.split_once("://")?.1;
    let authority = rest.split(['/', '?', '#']).next()?;
    if authority.contains('@') || authority.is_empty() {
        return None;
    }
    let host = if let Some(v6) = authority.strip_prefix('[') {
        v6.split(']').next()?.to_string()
    } else {
        authority.split(':').next()?.to_string()
    };
    Some(host.to_ascii_lowercase())
}

fn host_allowed(base: &str, allowed: &[String]) -> bool {
    host_of(base).is_some_and(|h| allowed.iter().any(|a| *a == h))
}

/// dativus://login?code=..&api=..&ai=.. 읽기. 허용된 서버가 아니면 None.
pub fn parse_link(url: &str) -> Option<LoginLink> {
    parse_link_with(url, &allowed_hosts())
}

fn parse_link_with(url: &str, allowed: &[String]) -> Option<LoginLink> {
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
    let (api, ai) = (api?, ai?);
    if !host_allowed(&api, allowed) || !host_allowed(&ai, allowed) {
        return None;
    }
    Some(LoginLink { code, api, ai })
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
    post_classified(url, body).await.map_err(|e| e.message)
}

/// 실패 이유. rejected = 서버가 토큰을 거절(아래 is_rejection). 아니면 서버가 잠깐 안 되는 것(연결 실패, 5xx, 429, 중간 서버의 HTML)
struct PostError {
    rejected: bool,
    message: String,
}

/// 서버가 "이 토큰은 안 된다"고 직접 답했을 때만 거절로 본다: 400·401이고 본문이 우리 서버의 {"error": ...}.
/// 429(너무 잦음)나 터널·방화벽이 내는 403 같은 것에 로그인을 지우면 안 된다.
fn is_rejection(status: u16, body: Option<&serde_json::Value>) -> bool {
    matches!(status, 400 | 401) && body.is_some_and(|v| v.get("error").is_some_and(|e| e.is_string()))
}

async fn post_classified(url: &str, body: serde_json::Value) -> Result<LoginResponse, PostError> {
    let res = reqwest::Client::new()
        .post(url)
        .json(&body)
        .timeout(std::time::Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| PostError { rejected: false, message: format!("Dativus 서버에 연결할 수 없어요: {e}") })?;
    let status = res.status();
    let v: serde_json::Value = res
        .json()
        .await
        .map_err(|e| PostError { rejected: false, message: format!("서버 응답을 읽지 못했어요 ({status}): {e}") })?;
    if !status.is_success() {
        let message = v.get("error").and_then(|e| e.as_str()).unwrap_or("로그인 실패").to_string();
        return Err(PostError { rejected: is_rejection(status.as_u16(), Some(&v)), message });
    }
    serde_json::from_value(v).map_err(|e| PostError { rejected: false, message: e.to_string() })
}

/// 갱신은 한 번에 하나만. 두 요청이 같은 refresh token으로 동시에 갱신하면
/// 서버가 토큰을 바꿔 끼우면서(rotation) 두 번째가 거절돼 로그인이 풀린다
static REFRESH_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// 링크의 일회용 코드를 토큰으로 바꾸고 저장
pub async fn login_with_link(link: LoginLink) -> Result<Session, String> {
    let r = post(&format!("{}/api/v1/auth/desktop-exchange", link.api), serde_json::json!({ "code": link.code })).await?;
    let s = from_response(link.api, link.ai, r);
    save(&s)?;
    Ok(s)
}

/// Dati 로그아웃: 서버의 이 기기 refresh token을 지우고(실패해도 무시) PC의 로그인 정보도 지운다.
pub async fn logout() {
    if let Some(s) = load() {
        let _ = post(&format!("{}/api/v1/auth/logout", s.api), serde_json::json!({ "refresh_token": s.refresh_token })).await;
    }
    clear();
}

/// 쓸 수 있는 access token (곧 만료되면 갱신). 로그인 안 돼 있으면 None.
pub async fn access_token() -> Result<Option<(String, Session)>, String> {
    let Some(s) = load() else { return Ok(None) };
    if s.expires_at > now() + 60 {
        return Ok(Some((s.access_token.clone(), s)));
    }
    let _guard = REFRESH_LOCK.lock().await;
    // 기다리는 동안 다른 요청이 이미 갱신했으면 그걸 쓴다
    let Some(s) = load() else { return Ok(None) };
    if s.expires_at > now() + 60 {
        return Ok(Some((s.access_token.clone(), s)));
    }
    match post_classified(&format!("{}/api/v1/auth/refresh", s.api), serde_json::json!({ "refresh_token": s.refresh_token })).await {
        Ok(r) => {
            let n = from_response(s.api.clone(), s.ai.clone(), r);
            save(&n)?;
            Ok(Some((n.access_token.clone(), n)))
        }
        Err(e) if e.rejected => {
            clear(); // refresh도 만료·거절: 웹에서 다시 'Dati 켜기'
            Err(format!("로그인이 만료됐어요. 웹에서 'Dati 켜기'를 다시 눌러 주세요. ({})", e.message))
        }
        // 서버 재시작 중(502 등)이거나 인터넷이 끊긴 것: 로그인은 지우지 않고 다음에 다시 갱신한다
        Err(e) => Err(e.message),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_login_link() {
        let any = hosts(&["localhost", "ai.example.com", "a", "b"]);
        let parse_link = |u: &str| parse_link_with(u, &any);
        let l = parse_link("dativus://login?code=abc_DEF-123&api=http%3A%2F%2Flocalhost%3A8080%2F&ai=https%3A%2F%2Fai.example.com").unwrap();
        assert_eq!(l, LoginLink { code: "abc_DEF-123".into(), api: "http://localhost:8080".into(), ai: "https://ai.example.com".into() });
        assert!(parse_link("dativus://login/?code=x&api=http%3A%2F%2Fa&ai=http%3A%2F%2Fb").is_some());
    }

    fn hosts(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn only_allowed_servers() {
        let ok = hosts(&["dativus.example.com", "localhost"]);
        let l = "dativus://login?code=c&api=https%3A%2F%2Fdativus.example.com&ai=https%3A%2F%2Fdativus.example.com%2Fai";
        assert!(parse_link_with(l, &ok).is_some());
        let evil = "dativus://login?code=c&api=https%3A%2F%2Fevil.com&ai=https%3A%2F%2Fdativus.example.com";
        assert!(parse_link_with(evil, &ok).is_none(), "api가 다른 곳");
        let evil_ai = "dativus://login?code=c&api=http%3A%2F%2Flocalhost&ai=https%3A%2F%2Fevil.com%2Fai";
        assert!(parse_link_with(evil_ai, &ok).is_none(), "ai가 다른 곳");
        let trick = "dativus://login?code=c&api=https%3A%2F%2Fdativus.example.com%40evil.com&ai=http%3A%2F%2Flocalhost";
        assert!(parse_link_with(trick, &ok).is_none(), "user@host 속임수");
        let sub = "dativus://login?code=c&api=https%3A%2F%2Fdativus.example.com.evil.com&ai=http%3A%2F%2Flocalhost";
        assert!(parse_link_with(sub, &ok).is_none(), "비슷한 이름");
        assert_eq!(host_of("http://LOCALHOST:8080/x"), Some("localhost".into()));
        assert_eq!(host_of("http://[::1]:80"), Some("::1".into()));
    }

    #[test]
    fn rejects_bad_links() {
        let any = hosts(&["a", "b"]);
        let parse_link = |u: &str| parse_link_with(u, &any);
        assert!(parse_link("dativus://other?code=x&api=http%3A%2F%2Fa&ai=http%3A%2F%2Fb").is_none());
        assert!(parse_link("dativus://login?api=http%3A%2F%2Fa&ai=http%3A%2F%2Fb").is_none(), "코드 없음");
        assert!(parse_link("dativus://login?code=x&api=file%3A%2F%2F%2Fc&ai=http%3A%2F%2Fb").is_none(), "http(s)만");
        assert!(parse_link("https://login?code=x").is_none());
    }

    #[test]
    fn only_clear_rejections_end_login() {
        let err = serde_json::json!({ "error": "유효하지 않은 Refresh Token입니다." });
        assert!(is_rejection(401, Some(&err)));
        assert!(is_rejection(400, Some(&err)));
        for code in [403, 404, 408, 429, 500, 502, 503] {
            assert!(!is_rejection(code, Some(&err)), "{code}");
        }
        assert!(!is_rejection(401, Some(&serde_json::json!({ "message": "x" }))), "우리 서버 형식이 아님");
        assert!(!is_rejection(401, None));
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
