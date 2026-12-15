//! 깃펜 창에서 "깃펜 그림 위"에 마우스가 있을 때만 클릭을 받게 한다.
//!
//! CSS의 pointer-events는 웹 화면 안에서만 통한다. 투명한 곳이라도 창이 클릭을 가져가서
//! 그 뒤의 바탕화면, 다른 창, Dati 몸을 누를 수 없었다 (0.2.4 시험, 2026-12-15).
//! 창이 클릭 통과일 때는 웹 화면이 마우스 움직임을 못 받으므로, 여기서 마우스 위치를 짧게 보고 바꾼다.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{Emitter, Manager};

/// 따라다니는 중이면 true, 날아가거나 표시하는 중이면 false (Pen.jsx가 알려 준다)
static CLICKABLE: AtomicBool = AtomicBool::new(false);
/// Dati 창에 메뉴나 카드가 떠서 깃펜 자리를 덮는 중인지 (App.jsx가 알려 준다)
static COVERED: AtomicBool = AtomicBool::new(false);

const POLL: Duration = Duration::from_millis(60);

// 깃펜 그림 자리 (논리 픽셀). Pen.css의 .quill과 같게: left 58, top 6, width 40, 그림 비율 126x240
const LEFT: f64 = 58.0;
const TOP: f64 = 6.0;
const WIDTH: f64 = 40.0;
const HEIGHT: f64 = 76.0;

#[tauri::command]
pub fn pen_clickable(on: bool) {
    CLICKABLE.store(on, Ordering::SeqCst);
}

#[tauri::command]
pub fn pen_covered(on: bool) {
    COVERED.store(on, Ordering::SeqCst);
}

/// 깃펜 창은 Dati 창 안쪽에 겹쳐 있고 둘 다 '항상 위'라서, 나중에 앞으로 온 창이 클릭을 가져간다.
/// 깃펜을 누르면 Dati 창이 초점을 받아 위로 올라와 그다음부터 깃펜이 안 눌렸다 (0.2.6, 2026-12-15).
#[cfg(windows)]
mod z {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindow, GetWindowLongW, SetWindowPos, GWL_EXSTYLE, GW_HWNDPREV, HWND_NOTOPMOST, HWND_TOP, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, WS_EX_TOPMOST,
    };

    fn topmost(h: HWND) -> bool {
        let style = unsafe { GetWindowLongW(h, GWL_EXSTYLE) } as u32;
        style & WS_EX_TOPMOST.0 != 0
    }

    /// a가 b보다 위에 있는지
    pub fn above(a: HWND, b: HWND) -> bool {
        let mut h = b;
        while let Ok(prev) = unsafe { GetWindow(h, GW_HWNDPREV) } {
            if prev == a {
                return true;
            }
            h = prev;
        }
        false
    }

    /// a를 b 바로 위로. 초점은 건드리지 않는다.
    /// 맨 위가 아니라 바로 위: '항상 위'를 끈 Dati가 다른 창에 가려 있을 때 깃펜만 튀어나오지 않게
    pub fn raise(a: HWND, b: HWND) {
        if !above(a, b) {
            let after = match unsafe { GetWindow(b, GW_HWNDPREV) } {
                Ok(p) if topmost(p) && !topmost(b) => HWND_NOTOPMOST,
                Ok(p) => p,
                Err(_) => HWND_TOP,
            };
            let _ = unsafe { SetWindowPos(a, Some(after), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE) };
        }
    }
}

#[cfg(windows)]
fn raise(app: &tauri::AppHandle, top: &str, below: &str) {
    let hwnd = |l: &str| app.get_webview_window(l).and_then(|w| w.hwnd().ok()).map(|h| windows::Win32::Foundation::HWND(h.0)); // tauri가 쓰는 windows 버전이 달라서 다시 싼다
    if let (Some(a), Some(b)) = (hwnd(top), hwnd(below)) {
        z::raise(a, b);
    }
}
#[cfg(not(windows))]
fn raise(_: &tauri::AppHandle, _: &str, _: &str) {}

/// 창 안의 점(논리 픽셀)이 깃펜 그림 위인지. 흔들리는 동작(bob: -8도~6도, 위로 8px)의 범위를 모두 친다.
fn on_quill(x: f64, y: f64) -> bool {
    let (ox, oy) = (LEFT + WIDTH * 0.10, TOP + HEIGHT * 0.95); // transform-origin
    [(-8.0_f64, 0.0), (-1.0, -4.0), (6.0, -8.0)].iter().any(|&(deg, dy)| {
        // 그림을 돌리는 대신 점을 거꾸로 돌려서 네모 안인지 본다
        let (s, c) = (-deg.to_radians()).sin_cos();
        let (px, py) = (x - ox, y - dy - oy);
        let (rx, ry) = (px * c - py * s + ox, px * s + py * c + oy);
        (LEFT..=LEFT + WIDTH).contains(&rx) && (TOP..=TOP + HEIGHT).contains(&ry)
    })
}

/// 켤 때 한 번 부른다. 상태가 바뀔 때만 창 설정을 건드린다.
pub fn start(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut passing: Option<bool> = None; // 지금 클릭 통과인지 (None = 아직 모름)
        loop {
            std::thread::sleep(POLL);
            let Some(w) = app.get_webview_window("pen") else {
                passing = None;
                continue;
            };
            let covered = COVERED.load(Ordering::SeqCst);
            let hit = !covered && CLICKABLE.load(Ordering::SeqCst) && matches!(
                (app.cursor_position(), w.outer_position(), w.scale_factor()),
                (Ok(c), Ok(p), Ok(sf)) if on_quill((c.x - p.x as f64) / sf, (c.y - p.y as f64) / sf)
            );
            if passing != Some(!hit) && w.set_ignore_cursor_events(!hit).is_ok() {
                passing = Some(!hit);
                // 클릭 통과가 되면 웹 화면은 마우스가 떠난 것을 모른다 (노란 테두리가 남는다) → 여기서 알려 준다
                let _ = app.emit("pen-hover", hit);
            }
            // 말풍선은 Dati 창의 빈 윗부분과 겹친다. 밑에 깔리면 버튼이 안 눌린다
            if crate::panes::bubble_shown() {
                raise(&app, "bubble", "main");
            }
            if hit {
                raise(&app, "pen", "main");
            } else if covered {
                raise(&app, "main", "pen");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::on_quill;

    /// 진짜 창 두 개(안 보이게)로: 나중에 올라온 창 밑에 깔려도 다시 위로 올린다
    #[cfg(windows)]
    #[test]
    fn raises_above_the_other_window() {
        use super::z;
        use windows::core::w;
        use windows::Win32::UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow, WS_EX_TOPMOST, WS_POPUP};
        let make = || unsafe { CreateWindowExW(WS_EX_TOPMOST, w!("STATIC"), w!(""), WS_POPUP, 0, 0, 10, 10, None, None, None, None) }.unwrap();
        let (pen, main) = (make(), make());
        z::raise(main, pen);
        assert!(z::above(main, pen) && !z::above(pen, main));
        z::raise(pen, main);
        assert!(z::above(pen, main) && !z::above(main, pen));
        unsafe { DestroyWindow(pen).unwrap(); DestroyWindow(main).unwrap() };
    }

    #[test]
    fn only_the_quill_takes_clicks() {
        assert!(on_quill(76.0, 40.0), "깃펜 가운데");
        assert!(on_quill(66.0, 72.0), "펜촉 근처");
        for (x, y) in [(5.0, 5.0), (30.0, 60.0), (5.0, 115.0), (60.0, 100.0), (115.0, 60.0), (115.0, 115.0)] {
            assert!(!on_quill(x, y), "빈 곳 {x},{y}");
        }
    }
}
