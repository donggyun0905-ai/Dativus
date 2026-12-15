//! 자료 조사: 검색 결과와 그 사이트를 쿠키 없이 한 번씩 읽는다. 사용자가 조사를 시켰을 때만 부른다.
//! 글자로 바꾸는 일은 화면 쪽(webtext.js)이 한다.

use base64::Engine;
use reqwest::Url;
use serde::Serialize;
use std::time::Duration;

const MAX_BYTES: usize = 2 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    content_type: String,
    /// base64 (글자 인코딩이 사이트마다 달라서 그대로 넘긴다)
    body: String,
}

/// 바깥 웹 사이트만. 이 PC나 집 안 기기(IP 주소, localhost, .local)는 읽지 않는다
pub fn public_site(u: &Url) -> bool {
    matches!(u.scheme(), "http" | "https")
        && u.domain().is_some_and(|d| {
            let d = d.trim_end_matches('.').to_lowercase();
            d.contains('.') && ![".localhost", ".local", ".internal", ".lan", ".home", ".arpa"].iter().any(|s| d.ends_with(s))
        })
}

#[tauri::command]
pub async fn research_fetch(url: String) -> Result<Page, String> {
    let u = Url::parse(&url).map_err(|e| e.to_string())?;
    if !public_site(&u) {
        return Err("읽을 수 없는 주소예요".into());
    }
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Dati")
        .redirect(reqwest::redirect::Policy::custom(|a| {
            if a.previous().len() > 5 || !public_site(a.url()) { a.stop() } else { a.follow() }
        }))
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;
    let mut res = client.get(u).header("accept-language", "ko,en;q=0.8").send().await.map_err(|e| e.to_string())?;
    if res.status() != 200 {
        return Err(format!("{}", res.status()));
    }
    let content_type = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_lowercase();
    if !content_type.starts_with("text/html") && !content_type.starts_with("application/xhtml") {
        return Err("글 페이지가 아니에요".into());
    }
    let mut body: Vec<u8> = Vec::new();
    while body.len() < MAX_BYTES {
        let Some(c) = res.chunk().await.map_err(|e| e.to_string())? else { break };
        body.extend_from_slice(&c[..c.len().min(MAX_BYTES - body.len())]);
    }
    Ok(Page { content_type, body: base64::engine::general_purpose::STANDARD.encode(body) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_public_sites() {
        let ok = |s: &str| public_site(&Url::parse(s).unwrap());
        assert!(ok("https://docs.docker.com/x") && ok("http://velog.io"));
        for s in ["http://127.0.0.1:47321", "http://192.168.0.1/", "http://[::1]/", "http://localhost:8080", "http://nas.local/", "http://router/", "file:///C:/x", "http://2130706433/"] {
            assert!(!ok(s), "{s}");
        }
    }

    /// 인터넷이 필요해서 손으로만: cargo test real_search -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_search() {
        let p = tauri::async_runtime::block_on(research_fetch("https://html.duckduckgo.com/html/?q=docker+bridge+network&kl=kr-kr".into())).unwrap();
        let html = String::from_utf8_lossy(&base64::engine::general_purpose::STANDARD.decode(&p.body).unwrap()).into_owned();
        println!("{} {} results {}", p.content_type, html.len(), html.matches("result__a").count());
        assert!(html.contains("result__a"));
    }
}
