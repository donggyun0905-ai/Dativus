//! 브라우저 확장(Chrome/Edge)과 Dati 사이의 연결 창구. PC 안에서만 연다 (127.0.0.1).
//!
//! 확장이 ws://127.0.0.1:47321 로 접속해 온다. 웹 페이지는 접속할 수 없게 Origin이
//! chrome-extension:// (Edge도 같음) 또는 moz-extension:// 인 것만 받는다.
//!
//! 주고받는 말 (JSON):
//!   확장 → Dati : {type:"hello", profile, browser}   접속 직후 한 번
//!                {type:"reply", req, data}          요청에 대한 답
//!                {type:"ping"}                      서비스 워커가 잠들지 않게 20초마다
//!   Dati → 확장 : {type:"list", req}                 모든 탭: 제목, 주소, 본문 앞부분
//!                {type:"activate", req, tabId, windowId}
//!                {type:"open", req, url}           새 탭으로 열기 (확장 0.2.0부터)
//!                {type:"read", req, tabId}         그 탭 본문 (확장 0.2.0부터)
//!
//! 탭 본문은 요청할 때만 읽고, Dati는 저장하지 않는다.

use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::StatusCode;
use tokio_tungstenite::tungstenite::Message;

pub const PORT: u16 = 47321;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct BrowserTab {
    #[serde(default)]
    pub client: u64,
    #[serde(default)]
    pub profile: String,
    #[serde(default)]
    pub browser: String,
    pub tab_id: i64,
    pub window_id: i64,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub url: String,
    /// 본문 앞부분 (확장이 잘라서 보냄, 최대 약 1500자)
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub active: bool,
    #[serde(default)]
    pub audible: bool,
}

struct Client {
    profile: String,
    browser: String,
    tx: mpsc::UnboundedSender<Message>,
}

#[derive(Default)]
struct Bridge {
    clients: Mutex<HashMap<u64, Client>>,
    pending: Mutex<HashMap<u64, oneshot::Sender<serde_json::Value>>>,
    next: AtomicU64,
}

fn bridge() -> &'static Arc<Bridge> {
    static B: OnceLock<Arc<Bridge>> = OnceLock::new();
    B.get_or_init(|| Arc::new(Bridge::default()))
}

/// 확장만 받는다: 웹 페이지(http/https Origin)나 Origin 없는 접속은 거절
pub fn origin_allowed(origin: Option<&str>) -> bool {
    matches!(origin, Some(o) if o.starts_with("chrome-extension://") || o.starts_with("moz-extension://"))
}

/// 앱 시작 때 한 번. 포트가 이미 쓰이면 조용히 포기 (확장 없이도 Dati는 돈다).
pub fn start() {
    tauri::async_runtime::spawn(async {
        let listener = match tokio::net::TcpListener::bind(("127.0.0.1", PORT)).await {
            Ok(l) => l,
            Err(e) => {
                eprintln!("[tabsbridge] {PORT} 포트를 열 수 없어요: {e}");
                return;
            }
        };
        while let Ok((stream, _)) = listener.accept().await {
            tauri::async_runtime::spawn(handle(stream));
        }
    });
}

async fn handle(stream: tokio::net::TcpStream) {
    let check = |req: &Request, resp: Response| -> Result<Response, ErrorResponse> {
        let origin = req.headers().get("origin").and_then(|v| v.to_str().ok());
        if origin_allowed(origin) {
            Ok(resp)
        } else {
            let mut e = ErrorResponse::new(Some("extension only".into()));
            *e.status_mut() = StatusCode::FORBIDDEN;
            Err(e)
        }
    };
    let Ok(ws) = tokio_tungstenite::accept_hdr_async(stream, check).await else { return };
    let (mut sink, mut source) = ws.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<Message>();
    let b = bridge().clone();
    let id = b.next.fetch_add(1, Ordering::Relaxed) + 1;
    b.clients.lock().unwrap().insert(id, Client { profile: String::new(), browser: String::new(), tx });

    let writer = tauri::async_runtime::spawn(async move {
        while let Some(m) = rx.recv().await {
            if sink.send(m).await.is_err() {
                break;
            }
        }
    });
    while let Some(Ok(msg)) = source.next().await {
        let Message::Text(text) = msg else { continue };
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else { continue };
        match v.get("type").and_then(|t| t.as_str()) {
            Some("hello") => {
                if let Some(c) = b.clients.lock().unwrap().get_mut(&id) {
                    c.profile = v.get("profile").and_then(|s| s.as_str()).unwrap_or("").chars().take(40).collect();
                    c.browser = v.get("browser").and_then(|s| s.as_str()).unwrap_or("").chars().take(20).collect();
                }
            }
            Some("reply") => {
                let req = v.get("req").and_then(|r| r.as_u64()).unwrap_or(0);
                if let Some(done) = b.pending.lock().unwrap().remove(&req) {
                    let _ = done.send(v.get("data").cloned().unwrap_or(serde_json::Value::Null));
                }
            }
            _ => {} // ping 등
        }
    }
    b.clients.lock().unwrap().remove(&id);
    writer.abort();
}

async fn request(client: u64, mut msg: serde_json::Value, wait: Duration) -> Option<serde_json::Value> {
    let b = bridge();
    let req = b.next.fetch_add(1, Ordering::Relaxed) + 1_000_000;
    msg["req"] = req.into();
    let (done, recv) = oneshot::channel();
    b.pending.lock().unwrap().insert(req, done);
    let sent = b
        .clients
        .lock()
        .unwrap()
        .get(&client)
        .map(|c| c.tx.send(Message::Text(msg.to_string().into())).is_ok())
        .unwrap_or(false);
    let out = if sent { tokio::time::timeout(wait, recv).await.ok().and_then(|r| r.ok()) } else { None };
    b.pending.lock().unwrap().remove(&req);
    out
}

/// 연결된 확장(프로필)이 몇 개인지
pub fn connected() -> usize {
    bridge().clients.lock().unwrap().len()
}

/// 연결된 모든 브라우저 프로필의 탭. 답이 늦은 프로필은 빼고 2.5초 안에 돌아온다.
pub async fn list_tabs() -> Vec<BrowserTab> {
    let ids: Vec<(u64, String, String)> = bridge()
        .clients
        .lock()
        .unwrap()
        .iter()
        .map(|(id, c)| (*id, c.profile.clone(), c.browser.clone()))
        .collect();
    let jobs = ids.into_iter().map(|(id, profile, browser)| async move {
        let data = request(id, serde_json::json!({ "type": "list" }), Duration::from_millis(2500)).await;
        let tabs: Vec<BrowserTab> = data.and_then(|d| serde_json::from_value(d).ok()).unwrap_or_default();
        tabs.into_iter()
            .map(|mut t| {
                t.client = id;
                t.profile = profile.clone();
                t.browser = browser.clone();
                t
            })
            .collect::<Vec<_>>()
    });
    futures_util::future::join_all(jobs).await.into_iter().flatten().collect()
}

/// 그 탭을 선택하고 창에 초점. 확장이 돌려준 창 제목(활성 탭 제목)을 돌려준다.
pub async fn activate(client: u64, tab_id: i64, window_id: i64) -> Result<String, String> {
    let r = request(
        client,
        serde_json::json!({ "type": "activate", "tabId": tab_id, "windowId": window_id }),
        Duration::from_millis(2000),
    )
    .await
    .ok_or("브라우저 확장이 답하지 않아요")?;
    if let Some(e) = r.get("error").and_then(|e| e.as_str()) {
        return Err(e.to_string());
    }
    Ok(r.get("title").and_then(|t| t.as_str()).unwrap_or("").to_string())
}

/// 같은 프로필(없으면 같은 브라우저)에서 새 탭으로 연다
pub async fn open(url: &str, profile: &str, browser: &str) -> bool {
    let id = {
        let c = bridge().clients.lock().unwrap();
        c.iter()
            .find(|(_, c)| c.profile == profile && c.browser == browser)
            .or_else(|| c.iter().find(|(_, c)| c.browser == browser))
            .map(|(id, _)| *id)
    };
    let Some(id) = id else { return false };
    request(id, serde_json::json!({ "type": "open", "url": url }), Duration::from_secs(2))
        .await
        .is_some_and(|r| r.get("ok").and_then(|o| o.as_bool()) == Some(true))
}

/// 그 탭의 본문 글자
pub async fn read(client: u64, tab_id: i64) -> Option<String> {
    request(client, serde_json::json!({ "type": "read", "tabId": tab_id }), Duration::from_secs(3))
        .await?
        .get("text")?
        .as_str()
        .map(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_extensions_may_connect() {
        assert!(origin_allowed(Some("chrome-extension://abcdefghijklmnop")));
        assert!(origin_allowed(Some("moz-extension://1234")));
        assert!(!origin_allowed(Some("https://evil.example")));
        assert!(!origin_allowed(Some("http://localhost:1420")));
        assert!(!origin_allowed(None));
    }

    #[test]
    fn parses_extension_tab() {
        let t: BrowserTab = serde_json::from_value(serde_json::json!({
            "tabId": 5, "windowId": 2, "title": "Dati 캐릭터 - Claude", "url": "https://claude.ai/chat/x",
            "text": "캐릭터 시트", "active": false, "audible": true
        }))
        .unwrap();
        assert_eq!(t.tab_id, 5);
        assert!(t.audible);
    }

    /// 진짜 소켓으로: 웹 페이지 Origin은 거절, 확장 Origin은 탭 목록·탭 이동이 오간다
    #[test]
    fn round_trip_with_fake_extension() {
        use tokio_tungstenite::tungstenite::client::IntoClientRequest;
        start();
        tauri::async_runtime::block_on(async {
            tokio::time::sleep(Duration::from_millis(200)).await;
            let url = format!("ws://127.0.0.1:{PORT}");

            let mut bad = url.clone().into_client_request().unwrap();
            bad.headers_mut().insert("origin", "https://evil.example".parse().unwrap());
            assert!(tokio_tungstenite::connect_async(bad).await.is_err());

            let mut req = url.into_client_request().unwrap();
            req.headers_mut().insert("origin", "chrome-extension://test".parse().unwrap());
            let (ws, _) = tokio_tungstenite::connect_async(req).await.unwrap();
            let (mut tx, mut rx) = ws.split();
            tx.send(Message::Text(r#"{"type":"hello","profile":"회사","browser":"Edge"}"#.into())).await.unwrap();
            // 가짜 확장: list/activate에 답한다
            tauri::async_runtime::spawn(async move {
                while let Some(Ok(Message::Text(t))) = rx.next().await {
                    let v: serde_json::Value = serde_json::from_str(&t).unwrap();
                    let data = match v["type"].as_str() {
                        Some("list") => serde_json::json!([{ "tabId": 7, "windowId": 1, "title": "유튜브 - YouTube", "url": "https://youtube.com", "audible": true }]),
                        Some("open") => serde_json::json!({ "ok": v["url"] == "https://a.com" }),
                        Some("read") => serde_json::json!({ "error": "unknown" }), // 옛 확장
                        _ => serde_json::json!({ "title": "유튜브 - YouTube" }),
                    };
                    let reply = serde_json::json!({ "type": "reply", "req": v["req"], "data": data });
                    tx.send(Message::Text(reply.to_string().into())).await.unwrap();
                }
            });
            tokio::time::sleep(Duration::from_millis(100)).await;
            assert_eq!(connected(), 1);
            let tabs = list_tabs().await;
            assert_eq!(tabs.len(), 1);
            assert_eq!(tabs[0].profile, "회사");
            assert_eq!(tabs[0].browser, "Edge");
            assert!(tabs[0].audible);
            let title = activate(tabs[0].client, 7, 1).await.unwrap();
            assert_eq!(title, "유튜브 - YouTube");
            assert!(open("https://a.com", "회사", "Edge").await);
            assert!(open("https://a.com", "다른 프로필", "Edge").await, "같은 브라우저면 그쪽으로");
            assert!(!open("https://a.com", "회사", "Chrome").await, "없는 브라우저");
            assert_eq!(read(tabs[0].client, 7).await, None, "옛 확장은 본문 읽기를 모른다");
        });
    }
}
