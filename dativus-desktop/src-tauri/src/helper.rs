//! 깃펜 도우미: Dativus 대화와 "화면에서 찾아줘".
//!
//! - 키와 비밀값은 웹뷰로 넘기지 않고 여기(Rust)에서만 읽는다.
//! - 화면은 "찾아줘" 요청이 올 때만 한 장 찍어 메모리에서 Gemini로 보내고, 디스크에 저장하지 않는다.

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

/// 환경변수 우선, 없으면 현재 폴더부터 위로 올라가며 찾은 첫 .env 파일.
pub fn env_value(key: &str) -> Option<String> {
    if let Ok(v) = std::env::var(key) {
        if !v.trim().is_empty() {
            return Some(v);
        }
    }
    dotenv_map().remove(key)
}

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

#[derive(Serialize)]
struct Claims {
    user_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    workspace_id: Option<String>,
    exp: u64,
}

/// FastAPI가 받는 토큰. DATI_TOKEN이 있으면 그대로, 없으면 .env의
/// JWT_SECRET_KEY / JWT_ALGORITHM / DATI_USER_ID 로 10분짜리를 이 PC에서 만든다.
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
    let claims = Claims { user_id, workspace_id: env_value("DATI_WORKSPACE_ID"), exp };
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
}

#[tauri::command]
pub async fn dativus_chat(query: String) -> Result<ChatReply, String> {
    let base = env_value("DATI_AI_URL").unwrap_or_else(|| "http://localhost:8000".into());
    let token = dativus_token()?;
    let res = reqwest::Client::new()
        .post(format!("{base}/api/v1/chat"))
        .bearer_auth(token)
        .json(&serde_json::json!({ "query": query, "session_id": "dati-desktop" }))
        .timeout(std::time::Duration::from_secs(120))
        .send()
        .await
        .map_err(|e| format!("AI 서버에 연결할 수 없어요: {e}"))?;
    let status = res.status();
    let body: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("AI 서버 오류 {status}: {}", body.get("error").and_then(|v| v.as_str()).unwrap_or("")));
    }
    Ok(ChatReply { answer: body.get("answer").and_then(|v| v.as_str()).unwrap_or("").to_string() })
}

// ── 화면에서 찾기 ────────────────────────────────────────────

#[derive(Serialize, Default)]
pub struct Located {
    found: bool,
    /// 논리 픽셀 기준 화면 좌표 (펜 창 위치에 바로 쓸 수 있음)
    x: f64,
    y: f64,
    label: String,
}

#[derive(Deserialize)]
struct GeminiPoint {
    found: bool,
    #[serde(default)]
    point: Vec<f64>, // [y, x] 0~1000
    #[serde(default)]
    label: String,
}

struct Shot {
    jpeg: Vec<u8>,
    // 모니터 왼쪽 위 (논리 픽셀), 크기 (논리 픽셀)
    left: f64,
    top: f64,
    width: f64,
    height: f64,
}

#[cfg(windows)]
fn capture_primary() -> Result<Shot, String> {
    let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
    let m = monitors
        .into_iter()
        .find(|m| m.is_primary().unwrap_or(false))
        .ok_or("주 모니터를 찾지 못했어요")?;
    let sf = m.scale_factor().map_err(|e| e.to_string())? as f64;
    let (x, y) = (m.x().map_err(|e| e.to_string())? as f64, m.y().map_err(|e| e.to_string())? as f64);
    let img = m.capture_image().map_err(|e| e.to_string())?;
    let (w, h) = (img.width() as f64, img.height() as f64);
    let rgb = image::DynamicImage::ImageRgba8(img)
        .resize(1600, 1600, image::imageops::FilterType::Triangle)
        .to_rgb8();
    let mut jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 80)
        .encode_image(&rgb)
        .map_err(|e| e.to_string())?;
    Ok(Shot { jpeg, left: x / sf, top: y / sf, width: w / sf, height: h / sf })
}

#[cfg(not(windows))]
fn capture_primary() -> Result<Shot, String> {
    Err("화면 찾기는 지금 Windows에서만 돼요".into())
}

#[tauri::command]
pub async fn locate_on_screen(query: String) -> Result<Located, String> {
    let key = env_value("GOOGLE_API_KEY").ok_or("GOOGLE_API_KEY가 .env에 없어요")?;
    let model = env_value("DATI_VISION_MODEL").unwrap_or_else(|| "gemini-flash-latest".into());
    let shot = tauri::async_runtime::spawn_blocking(capture_primary).await.map_err(|e| e.to_string())??;

    let prompt = format!(
        "This is a screenshot of the user's desktop. The user asks (in Korean): \"{query}\".\n\
         Find the single on-screen element that best matches what they want (a button, link, text, icon, file, window, etc.).\n\
         Reply ONLY with JSON: {{\"found\": true|false, \"point\": [y, x], \"label\": \"short Korean description of what you found\"}}\n\
         where point is the CENTER of the element, normalized to 0-1000 (y first). If nothing matches, found=false."
    );
    let body = serde_json::json!({
        "contents": [{ "parts": [
            { "text": prompt },
            { "inline_data": { "mime_type": "image/jpeg",
                "data": base64::engine::general_purpose::STANDARD.encode(&shot.jpeg) } }
        ]}],
        "generationConfig": { "responseMimeType": "application/json", "temperature": 0 }
    });
    drop(shot.jpeg); // 화면 이미지는 보낸 뒤 바로 버린다 (아래 body만 남음)

    let res = reqwest::Client::new()
        .post(format!("https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"))
        .header("x-goog-api-key", key)
        .json(&body)
        .timeout(std::time::Duration::from_secs(60))
        .send()
        .await
        .map_err(|e| format!("Gemini에 연결할 수 없어요: {e}"))?;
    let status = res.status();
    let v: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("Gemini 오류 {status}: {}", v["error"]["message"].as_str().unwrap_or("")));
    }
    let text = v["candidates"][0]["content"]["parts"][0]["text"].as_str().unwrap_or("{}");
    let p: GeminiPoint = serde_json::from_str(text).map_err(|_| format!("응답을 이해하지 못했어요: {text}"))?;
    if !p.found || p.point.len() < 2 {
        return Ok(Located { found: false, label: p.label, ..Default::default() });
    }
    Ok(Located {
        found: true,
        x: shot.left + p.point[1] / 1000.0 * shot.width,
        y: shot.top + p.point[0] / 1000.0 * shot.height,
        label: p.label,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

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
