//! 깃펜 도우미: Dativus 대화.
//! 키와 비밀값은 웹뷰로 넘기지 않고 여기(Rust)에서만 읽는다.

use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
#[cfg(debug_assertions)]
use std::time::{SystemTime, UNIX_EPOCH};

/// 환경변수 우선, 없으면 현재 폴더부터 위로 올라가며 찾은 첫 .env 파일. (개발용)
#[cfg_attr(not(debug_assertions), allow(dead_code))]
pub fn env_value(key: &str) -> Option<String> {
    if let Ok(v) = std::env::var(key) {
        if !v.trim().is_empty() {
            return Some(v);
        }
    }
    dotenv_map().remove(key)
}

#[cfg_attr(not(debug_assertions), allow(dead_code))]
fn dotenv_map() -> HashMap<String, String> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        dirs.extend(cwd.ancestors().take(5).map(|p| p.to_path_buf()));
    }
    if let Ok(exe) = std::env::current_exe() {
        dirs.extend(exe.ancestors().skip(1).take(6).map(|p| p.to_path_buf()));
    }
    for d in dirs {
        let f = d.join(".env");
        if let Ok(text) = std::fs::read_to_string(&f) {
            return text
                .lines()
                .filter_map(|l| {
                    let l = l.trim();
                    if l.starts_with('#') {
                        return None;
                    }
                    let (k, v) = l.split_once('=')?;
                    Some((k.trim().to_string(), v.trim().trim_matches(|c| c == '"' || c == '\'').to_string()))
                })
                .collect();
        }
    }
    HashMap::new()
}

// ── Dativus 대화 ──────────────────────────────────────────────

#[cfg(debug_assertions)]
#[derive(Serialize)]
struct Claims {
    user_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    workspace_id: Option<String>,
    exp: u64,
}

/// AI 서버 주소와 토큰.
/// 1) 웹의 'Dati 켜기'로 로그인한 세션 (배포판은 이것만)
/// 2) 개발 빌드에서만: .env 값으로 이 PC에서 토큰을 만든다 (비밀키가 PC에 있어야 해서 배포판에서는 막음)
pub async fn auth() -> Result<(String, String), String> {
    if let Some((token, s)) = crate::session::access_token().await? {
        return Ok((s.ai, token));
    }
    #[cfg(debug_assertions)]
    {
        if env_value("DATI_TOKEN").is_some() || env_value("JWT_SECRET_KEY").is_some() {
            let base = env_value("DATI_AI_URL").unwrap_or_else(|| "http://localhost:8000".into());
            return Ok((base, dativus_token()?));
        }
    }
    Err("로그인이 필요해요. Dativus 웹에서 'Dati 켜기'를 눌러 주세요.".into())
}

/// 개발용: DATI_TOKEN이 있으면 그대로, 없으면 .env의
/// JWT_SECRET_KEY / JWT_ALGORITHM / DATI_USER_ID 로 10분짜리를 이 PC에서 만든다.
#[cfg(debug_assertions)]
fn dativus_token() -> Result<String, String> {
    if let Some(t) = env_value("DATI_TOKEN") {
        return Ok(t);
    }
    let secret = env_value("JWT_SECRET_KEY").ok_or("JWT_SECRET_KEY가 .env에 없어요")?;
    let user_id = env_value("DATI_USER_ID").ok_or("DATI_USER_ID가 .env에 없어요 (Dativus 로그인 사용자 id)")?;
    let alg = match env_value("JWT_ALGORITHM").as_deref().unwrap_or("HS512") {
        "HS256" => jsonwebtoken::Algorithm::HS256,
        "HS384" => jsonwebtoken::Algorithm::HS384,
        _ => jsonwebtoken::Algorithm::HS512,
    };
    let exp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs() + 600;
    // 기억은 workspace 단위로 쌓인다. 따로 안 정하면 데스크톱 전용 공간.
    let workspace_id = Some(env_value("DATI_WORKSPACE_ID").unwrap_or_else(|| "dati-desktop".into()));
    let claims = Claims { user_id, workspace_id, exp };
    jsonwebtoken::encode(
        &jsonwebtoken::Header::new(alg),
        &claims,
        &jsonwebtoken::EncodingKey::from_secret(secret.as_bytes()).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct ChatReply {
    answer: String,
    /// 답한 부서 (다음 말로 만족도를 매길 때 돌려보낸다)
    agent: String,
    /// Dati가 할 반응 (트리거 id) — P2
    reaction: Option<String>,
}

#[tauri::command]
pub async fn dativus_chat(query: String, prev_query: Option<String>, prev_agent: Option<String>) -> Result<ChatReply, String> {
    let (base, token) = auth().await?;
    let res = reqwest::Client::new()
        .post(format!("{base}/api/v1/chat"))
        .bearer_auth(token)
        .json(&serde_json::json!({ "query": query, "session_id": "dati-desktop", "prev_query": prev_query, "prev_agent": prev_agent }))
        .timeout(std::time::Duration::from_secs(120))
        .send()
        .await
        .map_err(|e| format!("AI 서버에 연결할 수 없어요: {e}"))?;
    let status = res.status();
    let body: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("AI 서버 오류 {status}: {}", body.get("error").and_then(|v| v.as_str()).unwrap_or("")));
    }
    let text = |k: &str| body.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    Ok(ChatReply {
        answer: text("answer"),
        agent: text("agent"),
        reaction: body.get("reaction").and_then(|v| v.as_str()).map(String::from),
    })
}

/// 화면에서 본 것을 기억으로 보낸다 (글자만). 실패해도 화면 동작에는 영향 없음.
#[tauri::command]
pub async fn dativus_observe(kind: String, query: String, result: String, screen_text: String) -> Result<(), String> {
    let (base, token) = auth().await?;
    let res = reqwest::Client::new()
        .post(format!("{base}/api/v1/memory/observe"))
        .bearer_auth(token)
        .json(&serde_json::json!({ "kind": kind, "query": query, "result": result, "screen_text": screen_text }))
        .timeout(std::time::Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("기억 저장 실패 {}", res.status()));
    }
    Ok(())
}

/// '찾아줘' 말뜻 판단(/screen/intent)과 화면 요소 고르기(/screen/pick). 둘 다 Dativus 안에서 로컬로만 처리.
#[tauri::command]
pub async fn dativus_screen(kind: String, body: serde_json::Value) -> Result<serde_json::Value, String> {
    let path = match kind.as_str() {
        "intent" => "/api/v1/screen/intent",
        "feedback" => "/api/v1/feedback",
        "pick" => "/api/v1/screen/pick",
        "activity" => "/api/v1/activity/segments",
        _ => return Err("알 수 없는 요청".into()),
    };
    let (base, token) = auth().await?;
    let res = reqwest::Client::new()
        .post(format!("{base}{path}"))
        .bearer_auth(token)
        .json(&body)
        .timeout(std::time::Duration::from_secs(if kind == "pick" { 40 } else { 8 }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("Dativus {}", res.status()));
    }
    res.json().await.map_err(|e| e.to_string())
}

/// 오류 설명·요약·글 정리: 서버의 로컬 qwen만 쓰는 API (Dativus PR 25). 일반 대화와 달리 바깥 AI로 가지 않는다.
/// 돌려주는 값: { result, clipped, ... }
#[tauri::command]
pub async fn dati_assist(task: String, text: String, style: String) -> Result<serde_json::Value, String> {
    let (base, token) = auth().await?;
    assist_at(&base, &token, &task, &text, &style).await
}

async fn assist_at(base: &str, token: &str, task: &str, text: &str, style: &str) -> Result<serde_json::Value, String> {
    let res = reqwest::Client::new()
        .post(format!("{base}/api/v1/dati/assist"))
        .bearer_auth(token)
        .json(&serde_json::json!({ "task": task, "text": text, "style": style }))
        .timeout(std::time::Duration::from_secs(120))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("Dativus {}", res.status()));
    }
    res.json().await.map_err(|e| e.to_string())
}

/// 할 일을 웹 Dativus와 맞춘다 (src/engine/todosync.js). 글과 시각만 오가고, 창 제목·주소는 보내지 않는다.
/// 오류 글에 상태 번호가 들어간다: 화면 쪽이 404(이미 끝난 것)와 끊김을 구분한다.
#[tauri::command]
pub async fn dati_todos(op: String, id: Option<i64>, body: serde_json::Value) -> Result<serde_json::Value, String> {
    let (base, token) = auth().await?;
    let http = reqwest::Client::new();
    let one = |tail: &str| match id {
        Some(n) => Ok(format!("{base}/api/v1/assistant/{}/{n}{tail}", if tail == "/rang" { "sync/todos" } else { "todos" })),
        None => Err("번호가 없어요".to_string()),
    };
    let sync = format!("{base}/api/v1/assistant/sync/todos");
    let req = match op.as_str() {
        "list" => http.get(sync),
        "add" => http.post(sync).json(&body),
        "done" => http.post(one("/done")?),
        "del" => http.delete(one("")?),
        "rang" => http.post(one("/rang")?).json(&body),
        _ => return Err("알 수 없는 요청".into()),
    };
    let res = req.bearer_auth(token).timeout(std::time::Duration::from_secs(8)).send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("Dativus {}", res.status()));
    }
    res.json().await.map_err(|e| e.to_string())
}

/// 손으로만: PR 25 서버를 이 PC에 띄우고 DATI_TEST_AI_URL을 준 뒤 cargo test assist_round_trip -- --ignored --nocapture
#[cfg(test)]
mod assist_tests {
    #[test]
    #[ignore]
    fn assist_round_trip() {
        let base = std::env::var("DATI_TEST_AI_URL").unwrap();
        let go = |task: &str, style: &str| tauri::async_runtime::block_on(super::assist_at(&base, "test", task, "내일 회의는 세시야", style));
        println!("{:?}", go("rewrite", "존댓말").unwrap());
        assert!(go("rewrite", "없는말투").unwrap_err().contains("400"));
    }
}

#[cfg(test)]
mod tests {
    #[cfg(debug_assertions)]
    use super::*;

    #[cfg(debug_assertions)]
    #[test]
    fn mints_token_from_env() {
        std::env::set_var("JWT_SECRET_KEY", "test-secret-that-is-long-enough-for-hs512-xxxxxxxxxxxxxxxxxxxxxxxx");
        std::env::set_var("JWT_ALGORITHM", "HS512");
        std::env::set_var("DATI_USER_ID", "42");
        let t = dativus_token().unwrap();
        assert_eq!(t.split('.').count(), 3);
        println!("TOKEN={t}");
    }
}

/// 서버 연결 상태 (Dati 화면의 작은 점, 메뉴 표시용). 토큰은 넘기지 않는다.
/// state: "online" | "offline" | "logged_out", host: 붙어 있는 서버 이름
#[tauri::command]
pub async fn server_status() -> serde_json::Value {
    let base = match auth().await {
        Ok((base, _)) => base,
        // 토큰 갱신이 실패해도(서버가 꺼졌을 때) 로그인 기록이 있으면 '끊김'으로 본다
        Err(_) => match crate::session::load() {
            Some(s) => s.ai,
            None => return serde_json::json!({ "state": "logged_out" }),
        },
    };
    let host = host_label(&base);
    let ok = match reqwest::Client::builder().timeout(std::time::Duration::from_secs(5)).build() {
        Ok(c) => c
            .get(format!("{}/", base.trim_end_matches('/')))
            .send()
            .await
            .map(|r| r.status().is_success())
            .unwrap_or(false),
        Err(_) => false,
    };
    serde_json::json!({ "state": if ok { "online" } else { "offline" }, "host": host })
}

/// "https://dativus.donggyun.app/ai" → "dativus.donggyun.app"
pub fn host_label(url: &str) -> String {
    let rest = url.split("://").nth(1).unwrap_or(url);
    rest.split(['/', '?', '#']).next().unwrap_or(rest).to_string()
}

#[cfg(test)]
mod status_tests {
    #[test]
    fn host_label_strips_scheme_and_path() {
        assert_eq!(super::host_label("https://dativus.donggyun.app/ai"), "dativus.donggyun.app");
        assert_eq!(super::host_label("http://localhost:8000"), "localhost:8000");
    }
}

/// Dati 목소리 (개인용): 서버가 이 계정에 목소리를 허락했는지. 실패하면 꺼진 것으로 본다.
#[tauri::command]
pub async fn voice_status() -> serde_json::Value {
    let off = serde_json::json!({ "enabled": false });
    let Ok((base, token)) = auth().await else { return off };
    let Ok(res) = reqwest::Client::new()
        .get(format!("{base}/api/v1/voice/status"))
        .bearer_auth(token)
        .timeout(std::time::Duration::from_secs(8))
        .send()
        .await
    else {
        return off;
    };
    if !res.status().is_success() {
        return off;
    }
    res.json().await.unwrap_or(off)
}

/// 글을 Dati 목소리로 받아 조각마다 'voice-chunk' {id, data(base64)} 이벤트로 넘긴다.
/// 다 받으면 'voice-end' {id}. 화면 쪽(voicePlayer.js)이 받는 대로 바로 재생한다.
/// 토큰은 화면에 넘기지 않는다.
#[tauri::command]
pub async fn voice_speak(app: tauri::AppHandle, id: String, text: String, tone: Option<String>) -> Result<(), String> {
    use base64::Engine as _;
    use tauri::Emitter;
    let (base, token) = auth().await?;
    let mut res = reqwest::Client::new()
        .post(format!("{base}/api/v1/voice/speak"))
        .bearer_auth(token)
        .json(&serde_json::json!({ "text": text, "tone": tone }))
        .timeout(std::time::Duration::from_secs(90))
        .send()
        .await
        .map_err(|e| format!("목소리 서버에 연결할 수 없어요: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("목소리 {}", res.status()));
    }
    while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
        let data = base64::engine::general_purpose::STANDARD.encode(&chunk);
        let _ = app.emit("voice-chunk", serde_json::json!({ "id": id, "data": data }));
    }
    let _ = app.emit("voice-end", serde_json::json!({ "id": id }));
    Ok(())
}
