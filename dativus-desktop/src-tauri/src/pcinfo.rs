//! 이 PC 안에서만 하는 일: 자원 사용량, 다운로드 폴더 정리, 복사한 글 읽기, 창·주소 다시 열기, 로컬 모델.
//! 전부 사용자가 시켰을 때만 부른다 (자원 사용량만 30초마다).

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

// ── 자원 사용량 ──────────────────────────────────────────────

#[derive(Serialize, Default, Debug)]
pub struct Top {
    pub name: String,
    /// CPU 몫 (전체 코어 기준 %)
    pub cpu: f64,
    pub mb: f64,
}

#[derive(Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub cpu: f64,
    pub mem: f64,
    pub top_cpu: Top,
    pub top_mem: Top,
}

/// 0.5초 간격으로 두 번 재서 CPU 사용률을 구한다
#[tauri::command]
pub async fn resource_usage() -> Result<Usage, String> {
    tauri::async_runtime::spawn_blocking(win::usage).await.map_err(|e| e.to_string())?
}

// ── 다운로드 폴더 정리 ───────────────────────────────────────

/// 설치 파일과 압축 파일만. 문서·사진은 건드리지 않는다
const EXTS: [&str; 7] = ["exe", "msi", "zip", "7z", "rar", "iso", "msix"];
const OLD: Duration = Duration::from_secs(7 * 24 * 3600);

#[derive(Serialize, Debug)]
pub struct OldFile {
    pub name: String,
    pub mb: f64,
    pub days: u64,
}

/// 폴더 바로 아래의 일주일 넘은 설치·압축 파일, 큰 것부터
fn old_files(dir: &Path, now: SystemTime) -> Vec<OldFile> {
    let Ok(rd) = std::fs::read_dir(dir) else { return vec![] };
    let mut out: Vec<OldFile> = rd
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_str()?.to_string();
            let ext = Path::new(&name).extension()?.to_str()?.to_lowercase();
            let md = e.metadata().ok()?;
            if !md.is_file() || !EXTS.contains(&ext.as_str()) {
                return None;
            }
            // 받은 날 = 만든 날과 고친 날 중 늦은 쪽
            let newest = md.modified().ok()?.max(md.created().unwrap_or(SystemTime::UNIX_EPOCH));
            let age = now.duration_since(newest).ok()?;
            (age >= OLD).then(|| OldFile { name, mb: md.len() as f64 / 1_048_576.0, days: age.as_secs() / 86_400 })
        })
        .collect();
    out.sort_by(|a, b| b.mb.total_cmp(&a.mb));
    out
}

fn downloads(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path().download_dir().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn downloads_old(app: tauri::AppHandle) -> Result<Vec<OldFile>, String> {
    Ok(old_files(&downloads(&app)?, SystemTime::now()))
}

/// 고른 파일을 휴지통으로. 목록을 다시 만들어 거기 있는 것만 옮긴다 (다른 경로나 새 파일은 거절).
#[tauri::command]
pub async fn downloads_trash(app: tauri::AppHandle, names: Vec<String>) -> Result<usize, String> {
    let dir = downloads(&app)?;
    let allowed = old_files(&dir, SystemTime::now());
    let files: Vec<PathBuf> = names.iter().filter(|n| allowed.iter().any(|a| &a.name == *n)).map(|n| dir.join(n)).collect();
    if files.is_empty() {
        return Ok(0);
    }
    tauri::async_runtime::spawn_blocking(move || {
        win::to_recycle_bin(&files)?;
        Ok(files.iter().filter(|f| !f.exists()).count())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ── 복사한 글, 화면 글자 ─────────────────────────────────────

/// 클립보드의 글자. 사용자가 "복사한 글"을 누르거나 말했을 때만 읽는다
#[tauri::command]
pub fn clipboard_text() -> Result<String, String> {
    win::clipboard_text()
}

/// 주 모니터의 글자 전부 (이 PC의 OCR). 이미지는 남기지 않는다
#[tauri::command]
pub async fn screen_text() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(crate::locate::all_text).await.map_err(|e| e.to_string())?
}

// ── 다시 열기 ────────────────────────────────────────────────

fn web_url(url: &str) -> bool {
    (url.starts_with("https://") || url.starts_with("http://")) && !url.chars().any(|c| c.is_control() || c == '"')
}

/// 기본 브라우저로 주소 열기 (확장이 없을 때)
#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    if !web_url(&url) {
        return Err("열 수 없는 주소예요".into());
    }
    win::shell_open(&url)
}

fn launchable(path: &str) -> bool {
    let p = Path::new(path);
    p.is_absolute() && !path.starts_with(r"\\") && p.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe")) && p.is_file()
}

/// 기록에 있던 프로그램을 인자 없이 켠다
#[tauri::command]
pub fn launch_app(path: String) -> Result<(), String> {
    if !launchable(&path) {
        return Err("그 프로그램을 찾을 수 없어요".into());
    }
    win::shell_open(&path)
}

// ── 이 PC의 모델 (Ollama) ────────────────────────────────────

const OLLAMA: &str = "http://127.0.0.1:11434";

/// 한국어가 되는 모델(qwen)을 먼저, 없으면 있는 것 중 첫 번째
fn pick_model(names: &[String]) -> Option<String> {
    let chat = |n: &&String| !n.contains("embed") && !n.contains("bge");
    names.iter().filter(chat).find(|n| n.starts_with("qwen")).or_else(|| names.iter().find(chat)).cloned()
}

async fn local_model() -> Option<String> {
    let client = reqwest::Client::builder().no_proxy().build().ok()?;
    let v: serde_json::Value =
        client.get(format!("{OLLAMA}/api/tags")).timeout(Duration::from_secs(2)).send().await.ok()?.json().await.ok()?;
    let names: Vec<String> = v["models"].as_array()?.iter().filter_map(|m| m["name"].as_str().map(String::from)).collect();
    pick_model(&names)
}

/// 이 PC의 모델로 답을 만든다. 모델이 없으면 Ok(None) → 화면이 서버로 보낼지 물어본다.
#[tauri::command]
pub async fn local_llm(prompt: String) -> Result<Option<String>, String> {
    let Some(model) = local_model().await else { return Ok(None) };
    let client = reqwest::Client::builder().no_proxy().build().map_err(|e| e.to_string())?;
    let v: serde_json::Value = client
        .post(format!("{OLLAMA}/api/chat"))
        .json(&serde_json::json!({
            "model": model, "stream": false, "keep_alive": "5m",
            "messages": [{ "role": "user", "content": prompt }],
            "options": { "temperature": 0.2, "num_ctx": 8192, "num_predict": 600 }
        }))
        .timeout(Duration::from_secs(180))
        .send()
        .await
        .map_err(|e| format!("이 PC의 모델이 답하지 않아요: {e}"))?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    if let Some(e) = v["error"].as_str() {
        return Err(format!("이 PC의 모델 오류: {e}"));
    }
    Ok(Some(v["message"]["content"].as_str().unwrap_or("").trim().to_string()))
}

/// 설정창의 '연결과 업데이트'
#[tauri::command]
pub async fn about_info(app: tauri::AppHandle) -> serde_json::Value {
    serde_json::json!({
        "version": app.package_info().version.to_string(),
        "model": local_model().await,
        "browsers": crate::tabsbridge::connected(),
    })
}

#[cfg(windows)]
mod win {
    use super::{Top, Usage};
    use std::collections::HashMap;
    use std::path::PathBuf;
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{CloseHandle, FILETIME, HGLOBAL};
    use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard};
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    use windows::Win32::System::Threading::{GetProcessTimes, GetSystemTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows::Win32::UI::Shell::{
        SHFileOperationW, ShellExecuteW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FOF_WANTNUKEWARNING, FO_DELETE,
        SHFILEOPSTRUCTW,
    };
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    const CF_UNICODETEXT: u32 = 13;

    fn ticks(f: FILETIME) -> u64 {
        ((f.dwHighDateTime as u64) << 32) | f.dwLowDateTime as u64
    }

    /// (쉰 시간, 전체 시간). 커널 시간에는 쉰 시간이 들어 있다
    fn system() -> Result<(u64, u64), String> {
        let (mut idle, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default());
        unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)) }.map_err(|e| e.to_string())?;
        Ok((ticks(idle), ticks(kernel) + ticks(user)))
    }

    /// pid → (이름, CPU 시간, 메모리 바이트). 열 수 없는 시스템 프로세스는 빠진다
    fn processes() -> HashMap<u32, (String, u64, u64)> {
        let mut out = HashMap::new();
        unsafe {
            let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return out };
            let mut e = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            let mut more = Process32FirstW(snap, &mut e).is_ok();
            while more {
                if let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, e.th32ProcessID) {
                    let (mut c, mut x, mut k, mut u) = Default::default();
                    let mut m = PROCESS_MEMORY_COUNTERS::default();
                    let times = GetProcessTimes(h, &mut c, &mut x, &mut k, &mut u).is_ok();
                    let _ = GetProcessMemoryInfo(h, &mut m, size_of::<PROCESS_MEMORY_COUNTERS>() as u32);
                    let _ = CloseHandle(h);
                    if times {
                        let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                        let name = String::from_utf16_lossy(&e.szExeFile[..len]);
                        let name = name.strip_suffix(".exe").unwrap_or(&name).to_string();
                        out.insert(e.th32ProcessID, (name, ticks(k) + ticks(u), m.WorkingSetSize as u64));
                    }
                }
                more = Process32NextW(snap, &mut e).is_ok();
            }
            let _ = CloseHandle(snap);
        }
        out
    }

    pub fn usage() -> Result<Usage, String> {
        let (idle0, all0) = system()?;
        let p0 = processes();
        std::thread::sleep(std::time::Duration::from_millis(500));
        let (idle1, all1) = system()?;
        let p1 = processes();
        let all = all1.saturating_sub(all0).max(1) as f64;

        // 크롬처럼 여러 프로세스로 된 프로그램은 이름으로 합친다
        let mut by: HashMap<&str, (f64, f64)> = HashMap::new();
        for (pid, (name, cpu, mem)) in &p1 {
            let before = p0.get(pid).filter(|b| &b.0 == name).map(|b| b.1).unwrap_or(*cpu);
            let s = by.entry(name).or_default();
            s.0 += cpu.saturating_sub(before) as f64 / all * 100.0;
            s.1 += *mem as f64 / 1_048_576.0;
        }
        let top = |f: fn(&(f64, f64)) -> f64| {
            by.iter()
                .max_by(|a, b| f(a.1).total_cmp(&f(b.1)))
                .map(|(n, v)| Top { name: n.to_string(), cpu: v.0, mb: v.1 })
                .unwrap_or_default()
        };
        let mut ms = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
        unsafe { GlobalMemoryStatusEx(&mut ms) }.map_err(|e| e.to_string())?;
        Ok(Usage {
            cpu: 100.0 - idle1.saturating_sub(idle0) as f64 / all * 100.0,
            mem: ms.dwMemoryLoad as f64,
            top_cpu: top(|v| v.0),
            top_mem: top(|v| v.1),
        })
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain([0]).collect()
    }

    pub fn shell_open(target: &str) -> Result<(), String> {
        let t = wide(target);
        let r = unsafe { ShellExecuteW(None, w!("open"), PCWSTR(t.as_ptr()), None, None, SW_SHOWNORMAL) };
        if r.0 as isize > 32 { Ok(()) } else { Err("열지 못했어요".into()) }
    }

    /// 휴지통으로만. 휴지통에 못 넣는 파일(너무 크거나 다른 드라이브)이면 Windows가 먼저 묻는다
    pub fn to_recycle_bin(files: &[PathBuf]) -> Result<(), String> {
        let mut from: Vec<u16> = files.iter().flat_map(|f| wide(&f.to_string_lossy())).collect();
        from.push(0);
        let mut op = SHFILEOPSTRUCTW {
            wFunc: FO_DELETE,
            pFrom: PCWSTR(from.as_ptr()),
            fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_WANTNUKEWARNING | FOF_NOERRORUI | FOF_SILENT).0 as u16,
            ..Default::default()
        };
        match unsafe { SHFileOperationW(&mut op) } {
            0 => Ok(()),
            c => Err(format!("휴지통으로 옮기지 못했어요 (코드 {c})")),
        }
    }

    pub fn clipboard_text() -> Result<String, String> {
        unsafe {
            if IsClipboardFormatAvailable(CF_UNICODETEXT).is_err() {
                return Ok(String::new());
            }
            OpenClipboard(None).map_err(|_| "클립보드를 다른 프로그램이 쓰고 있어요".to_string())?;
            let text = GetClipboardData(CF_UNICODETEXT).ok().and_then(|h| {
                let g = HGLOBAL(h.0);
                let p = GlobalLock(g) as *const u16;
                if p.is_null() {
                    return None;
                }
                let all = std::slice::from_raw_parts(p, GlobalSize(g) / 2);
                let len = all.iter().position(|&c| c == 0).unwrap_or(all.len()).min(20_000);
                let s = String::from_utf16_lossy(&all[..len]);
                let _ = GlobalUnlock(g);
                Some(s)
            });
            let _ = CloseClipboard();
            Ok(text.unwrap_or_default())
        }
    }
}

#[cfg(not(windows))]
mod win {
    use super::Usage;
    const NO: &str = "Windows에서만 돼요";
    pub fn usage() -> Result<Usage, String> { Err(NO.into()) }
    pub fn shell_open(_: &str) -> Result<(), String> { Err(NO.into()) }
    pub fn to_recycle_bin(_: &[std::path::PathBuf]) -> Result<(), String> { Err(NO.into()) }
    pub fn clipboard_text() -> Result<String, String> { Err(NO.into()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_old_installers_and_archives() {
        let dir = std::env::temp_dir().join(format!("dati-dl-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("folder.zip")).unwrap();
        for f in ["a.zip", "b.EXE", "report.docx", "noext"] {
            std::fs::write(dir.join(f), b"x").unwrap();
        }
        assert!(old_files(&dir, SystemTime::now()).is_empty(), "방금 받은 것은 안 나온다");
        let later = SystemTime::now() + Duration::from_secs(8 * 86_400);
        let mut names: Vec<_> = old_files(&dir, later).into_iter().map(|f| f.name).collect();
        names.sort();
        assert_eq!(names, ["a.zip", "b.EXE"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn opens_only_web_addresses_and_real_programs() {
        assert!(web_url("https://github.com/a?b=1"));
        for u in ["file:///C:/x", "javascript:alert(1)", "ms-settings:", "C:\\x.exe", "https://a\" b"] {
            assert!(!web_url(u), "{u}");
        }
        assert!(!launchable("notepad.exe"), "상대 경로");
        assert!(!launchable(r"\\server\share\a.exe"), "다른 컴퓨터");
        assert!(!launchable(r"C:\Windows\win.ini"), "프로그램이 아님");
        #[cfg(windows)]
        assert!(launchable(r"C:\Windows\explorer.exe"));
    }

    #[test]
    fn prefers_korean_capable_model() {
        let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(pick_model(&v(&["bge-m3:latest", "llama3:latest", "qwen2.5:14b"])).as_deref(), Some("qwen2.5:14b"));
        assert_eq!(pick_model(&v(&["bge-m3:latest"])), None);
    }

    #[cfg(windows)]
    #[test]
    fn usage_is_sane() {
        let u = win::usage().unwrap();
        assert!((0.0..=100.0).contains(&u.cpu) && u.mem > 1.0 && u.mem <= 100.0, "{u:?}");
        assert!(!u.top_mem.name.is_empty() && u.top_mem.mb > 1.0, "{u:?}");
        println!("{u:?}");
    }

    /// 진짜 휴지통을 쓰므로 손으로만: cargo test recycle -- --ignored
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn recycle_moves_the_file_away() {
        let f = std::env::temp_dir().join("dati-휴지통-시험.zip");
        std::fs::write(&f, b"test").unwrap();
        win::to_recycle_bin(&[f.clone()]).unwrap();
        assert!(!f.exists());
    }

    /// Ollama가 있는 PC에서 손으로만: cargo test local_model_answers -- --ignored --nocapture
    #[test]
    #[ignore]
    fn local_model_answers() {
        let p = std::env::var("DATI_TEST_PROMPT").unwrap_or_else(|_| "한 단어로 답해: 하늘은 무슨 색?".into());
        let t = std::time::Instant::now();
        let r = tauri::async_runtime::block_on(local_llm(p)).unwrap();
        println!("{:?}\n{r:?}", t.elapsed());
        assert!(r.is_some_and(|s| !s.is_empty()));
    }
}
