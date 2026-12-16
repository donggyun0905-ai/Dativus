//! Dati가 왜 꺼졌는지 PC 안에 남기는 작은 기록 (dati.log).
//! 위치: %LOCALAPPDATA%\<앱 id>\dati.log. 창 제목·화면 내용·토큰은 적지 않는다.
//! 256KB를 넘으면 처음부터 다시 쓴다.

use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

static LOG_PATH: OnceLock<PathBuf> = OnceLock::new();
const MAX_BYTES: u64 = 256 * 1024;

/// 사용자가 캐릭터 창을 닫으려 했는지 (Alt+F4, 메뉴 '종료').
/// 이게 켜진 채로 창이 없어질 때만 프로그램을 끈다.
pub static USER_CLOSE: AtomicBool = AtomicBool::new(false);

/// 사용자가 닫지 않았는데 창이 없어져 다시 띄운 시각들(초). 너무 자주면 포기한다.
static RECREATED: [AtomicU64; 3] = [AtomicU64::new(0), AtomicU64::new(0), AtomicU64::new(0)];

/// version: 설치 파일 버전 (app.package_info(). Cargo.toml 버전은 빌드 때 안 바뀐다)
pub fn init(dir: &std::path::Path, version: &str) {
    let _ = std::fs::create_dir_all(dir);
    let _ = LOG_PATH.set(dir.join("dati.log"));
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log(&format!("panic: {info}"));
        prev(info);
    }));
    log(&format!("시작 v{version} (pid {})", std::process::id()));
}

pub fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

pub fn log(msg: &str) {
    let Some(path) = LOG_PATH.get() else { return };
    let too_big = std::fs::metadata(path).map(|m| m.len() > MAX_BYTES).unwrap_or(false);
    let file = if too_big {
        std::fs::File::create(path)
    } else {
        std::fs::OpenOptions::new().create(true).append(true).open(path)
    };
    if let Ok(mut f) = file {
        let _ = writeln!(f, "{} {}", now_secs(), msg);
    }
}

/// 사용자가 닫지 않았는데 창이 없어졌을 때: 다시 띄워도 되는지.
/// 10분 안에 3번 넘게 일어나면 false (계속 죽는 경우 무한 반복 막기).
pub fn may_recreate(now: u64) -> bool {
    let oldest = RECREATED.iter().map(|a| a.load(Ordering::Relaxed)).min().unwrap_or(0);
    if oldest != 0 && now.saturating_sub(oldest) < 600 {
        return false;
    }
    // 가장 오래된 칸을 지금으로 바꾼다
    if let Some(slot) = RECREATED.iter().min_by_key(|a| a.load(Ordering::Relaxed)) {
        slot.store(now, Ordering::Relaxed);
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recreate_limit() {
        let t = 1_000_000;
        assert!(may_recreate(t));
        assert!(may_recreate(t + 10));
        assert!(may_recreate(t + 20));
        assert!(!may_recreate(t + 30)); // 10분 안에 네 번째
        assert!(may_recreate(t + 700)); // 첫 기록이 10분 지남
    }
}
