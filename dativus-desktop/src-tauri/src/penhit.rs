//! 깃펜 창에서 "깃펜 그림 위"에 마우스가 있을 때만 클릭을 받게 한다.
//!
//! CSS의 pointer-events는 웹 화면 안에서만 통한다. 투명한 곳이라도 창이 클릭을 가져가서
//! 그 뒤의 바탕화면, 다른 창, Dati 몸을 누를 수 없었다 (0.2.4 시험, 2026-12-15).
//! 창이 클릭 통과일 때는 웹 화면이 마우스 움직임을 못 받으므로, 여기서 마우스 위치를 짧게 보고 바꾼다.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::Manager;

/// 따라다니는 중이면 true, 날아가거나 표시하는 중이면 false (Pen.jsx가 알려 준다)
static CLICKABLE: AtomicBool = AtomicBool::new(false);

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
            let hit = CLICKABLE.load(Ordering::SeqCst) && matches!(
                (app.cursor_position(), w.outer_position(), w.scale_factor()),
                (Ok(c), Ok(p), Ok(sf)) if on_quill((c.x - p.x as f64) / sf, (c.y - p.y as f64) / sf)
            );
            if passing != Some(!hit) && w.set_ignore_cursor_events(!hit).is_ok() {
                passing = Some(!hit);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::on_quill;

    #[test]
    fn only_the_quill_takes_clicks() {
        assert!(on_quill(76.0, 40.0), "깃펜 가운데");
        assert!(on_quill(66.0, 72.0), "펜촉 근처");
        for (x, y) in [(5.0, 5.0), (30.0, 60.0), (5.0, 115.0), (60.0, 100.0), (115.0, 60.0), (115.0, 115.0)] {
            assert!(!on_quill(x, y), "빈 곳 {x},{y}");
        }
    }
}
