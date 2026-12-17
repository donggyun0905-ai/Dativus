//! Dati 곁에 뜨는 창들: 머리 위 말풍선(bubble), 큰 답변 창(panel), 자료 조사용 작은 사이트 창(site-N).
//! 내용은 화면 쪽(Bubble.jsx, Panel.jsx)이 그리고, 여기서는 어디에 얼마나 크게 둘지만 정한다.
//!
//! 사이트 창에는 바깥 웹 페이지가 뜬다. capabilities에 넣지 않았으므로 그 페이지는 Dati 명령을 부를 수 없다
//! (tauri 2.13은 바깥 주소에서 온 요청을 앱 명령까지 모두 거절한다). 이 규칙을 바꾸지 말 것.

use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewWindow, WebviewWindowBuilder};

/// 논리 픽셀 네모
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect { x: f64, y: f64, w: f64, h: f64 }
impl Rect {
    fn right(&self) -> f64 { self.x + self.w }
    fn bottom(&self) -> f64 { self.y + self.h }
}

/// 말풍선이 Dati의 어느 쪽에 있는지와 꼬리 자리 (above면 왼쪽에서, left/right면 위에서 잰 거리)
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Tail { side: &'static str, at: f64 }

const GAP: f64 = 12.0;
/// Dati 창(260x420) 안에서 정수리 자리. 캐릭터마다 다르다 (character/looks.js의 head)
static HEAD: Mutex<(f64, f64)> = Mutex::new((104.0, 100.0));
const BODY_LEFT: f64 = 12.0;

pub fn set_head(app: &AppHandle, x: f64, y: f64) {
    *HEAD.lock().unwrap() = (x.clamp(0.0, 260.0), y.clamp(0.0, 420.0));
    follow(app);
}

/// w×h 말풍선을 머리 바로 위에. 위가 좁으면 넓은 쪽 옆에. k는 Dati 크기(0.8~1.25)
fn bubble_at(area: Rect, dati: Rect, k: f64, head: (f64, f64), (w, h): (f64, f64)) -> (f64, f64, Tail) {
    let (hx, hy) = (dati.x + head.0 * k, dati.y + head.1 * k + 6.0);
    let clamp = |v: f64, lo: f64, hi: f64| v.min(hi).max(lo);
    if hy - h >= area.y {
        let x = clamp(hx - w / 2.0, area.x, area.right() - w);
        return (x, hy - h, Tail { side: "above", at: clamp(hx - x, 30.0, w - 30.0) });
    }
    let (left, right) = (dati.x + BODY_LEFT * k, dati.right());
    let (side, x) = if left - area.x >= area.right() - right { ("left", left - w) } else { ("right", right) };
    let face = hy + 50.0 * k;
    let y = clamp(face - h / 2.0, area.y, area.bottom() - h);
    (clamp(x, area.x, area.right() - w), y, Tail { side, at: clamp(face - y, 30.0, (h - 30.0).max(30.0)) })
}

/// 큰 답변 창: 화면의 절반, Dati가 없는 쪽. Dati가 가운데 걸쳐 있으면 그만큼 좁힌다
fn panel_at(area: Rect, dati: Rect) -> Rect {
    let on_left = dati.x + dati.w / 2.0 >= area.x + area.w / 2.0;
    let room = if on_left { dati.x - area.x } else { area.right() - dati.right() } - GAP * 2.0;
    let w = (area.w / 2.0 - GAP).min(room).max(420.0).min(area.w - GAP * 2.0);
    let x = if on_left { area.x + GAP } else { area.right() - GAP - w };
    Rect { x, y: area.y + GAP, w, h: area.h - GAP * 2.0 }
}

/// 답변 창을 뺀 나머지 절반 (사이트 창이 뜨는 곳)
fn sites_area(area: Rect, dati: Rect) -> Rect {
    let p = panel_at(area, dati);
    if p.x < area.x + area.w / 2.0 && p.x - area.x <= GAP {
        Rect { x: p.right() + GAP, w: area.right() - p.right() - GAP * 2.0, ..p }
    } else {
        Rect { x: area.x + GAP, w: p.x - area.x - GAP * 2.0, ..p }
    }
}

/// 조사하는 동안: 작은 창을 비스듬히 겹쳐서 (제목 줄은 다 보이게)
fn cascade_at(r: Rect, i: usize) -> Rect {
    let step = 34.0 * (i % 6) as f64;
    Rect { x: r.x + step, y: r.y + step, w: (r.w - 200.0).clamp(320.0, 460.0), h: (r.h * 0.36).clamp(240.0, 340.0) }
}

/// 조사가 끝난 뒤: 남긴 n개를 나란히, Dati 머리 위까지만. 너무 좁으면 겹쳐서
fn keep_at(r: Rect, head_y: f64, n: usize, i: usize) -> Rect {
    let h = (head_y - r.y - 40.0).clamp(300.0, 620.0).min(r.h - 40.0);
    let w = (r.w - GAP * (n as f64 - 1.0)) / n as f64;
    if w >= 360.0 {
        return Rect { x: r.x + (w + GAP) * i as f64, y: r.y, w, h };
    }
    let step = 34.0 * i as f64;
    Rect { x: r.x + step, y: r.y + step, w: (r.w - 34.0 * (n as f64 - 1.0)).max(320.0), h }
}

/// (모니터에서 쓸 수 있는 자리, Dati 창, Dati 크기)
fn places(app: &AppHandle) -> Option<(Rect, Rect, f64)> {
    let main = app.get_webview_window("main")?;
    let m = main.current_monitor().ok().flatten().or_else(|| main.primary_monitor().ok().flatten())?;
    let k = m.scale_factor();
    let (p, s, a) = (main.outer_position().ok()?, main.outer_size().ok()?, m.work_area());
    let r = |x: i32, y: i32, w: u32, h: u32| Rect { x: x as f64 / k, y: y as f64 / k, w: w as f64 / k, h: h as f64 / k };
    let dati = r(p.x, p.y, s.width, s.height);
    Some((r(a.position.x, a.position.y, a.size.width, a.size.height), dati, dati.w / 260.0))
}

fn put(w: &WebviewWindow, r: Rect) {
    let _ = w.set_size(LogicalSize::new(r.w, r.h));
    let _ = w.set_position(LogicalPosition::new(r.x, r.y));
}

// ── 말풍선 ────────────────────────────────────────────────────
// 숨기지 않고 화면 밖에 둔다: 다시 보일 때(show) 쓰던 창의 입력 초점을 빼앗지 않게

static BUBBLE: Mutex<Option<(f64, f64)>> = Mutex::new(None);
const PARKED: f64 = -20_000.0;

pub fn bubble_shown() -> bool {
    BUBBLE.lock().unwrap().is_some()
}

fn place_bubble(app: &AppHandle) -> Option<Tail> {
    let size = (*BUBBLE.lock().unwrap())?;
    let (w, (area, dati, k)) = (app.get_webview_window("bubble")?, places(app)?);
    let (x, y, tail) = bubble_at(area, dati, k, *HEAD.lock().unwrap(), size);
    let _ = w.set_position(LogicalPosition::new(x, y));
    Some(tail)
}

/// 내용 크기에 맞춰 띄운다. 0이면 치운다
#[tauri::command]
pub async fn bubble_fit(app: AppHandle, w: f64, h: f64) -> Option<Tail> {
    let win = app.get_webview_window("bubble")?;
    if w < 1.0 || h < 1.0 {
        *BUBBLE.lock().unwrap() = None;
        let _ = win.set_position(LogicalPosition::new(PARKED, PARKED));
        return None;
    }
    *BUBBLE.lock().unwrap() = Some((w, h));
    let _ = win.set_size(LogicalSize::new(w, h));
    place_bubble(&app)
}

/// Dati가 움직이면 말풍선도 따라간다
pub fn follow(app: &AppHandle) {
    if let Some(t) = place_bubble(app) {
        let _ = app.emit("bubble-tail", t);
    }
}

// ── 큰 답변 창 ────────────────────────────────────────────────
// 닫으면 없애고, 열 때 초점 없이 새로 만든다 (글 쓰는 중에 조사가 끝나도 방해하지 않게)

/// 처음 놓은 자리와 지금 자리. 사용자가 옮겼으면 다음에도 그 자리에 연다
static PANEL: Mutex<(Option<Rect>, Option<Rect>)> = Mutex::new((None, None));
static ON_TOP: AtomicBool = AtomicBool::new(true);

pub fn set_on_top(app: &AppHandle, on: bool) {
    ON_TOP.store(on, Ordering::SeqCst);
    for l in ["bubble", "panel"] {
        if let Some(w) = app.get_webview_window(l) {
            let _ = w.set_always_on_top(on);
        }
    }
}

pub fn panel_moved(app: &AppHandle) {
    let Some(w) = app.get_webview_window("panel") else { return };
    if let (Ok(p), Ok(s), Ok(k), Ok(false)) = (w.outer_position(), w.inner_size(), w.scale_factor(), w.is_minimized()) {
        PANEL.lock().unwrap().1 = Some(Rect { x: p.x as f64 / k, y: p.y as f64 / k, w: s.width as f64 / k, h: s.height as f64 / k });
    }
}

/// 열거나 닫는다. 그전에 떠 있었는지를 돌려준다
#[tauri::command]
pub async fn panel_show(app: AppHandle, on: bool) -> Result<bool, String> {
    if let Some(w) = app.get_webview_window("panel") {
        if on {
            let _ = w.unminimize();
        } else {
            w.destroy().map_err(|e| e.to_string())?;
        }
        return Ok(true);
    }
    if !on {
        return Ok(false);
    }
    let conf = app.config().app.windows.iter().find(|w| w.label == "panel").cloned().ok_or("답변 창 정보가 없어요")?;
    let (area, dati, _) = places(&app).ok_or("화면 크기를 몰라요")?;
    let (first, last) = *PANEL.lock().unwrap();
    let moved = |a: Rect, b: Rect| [a.x - b.x, a.y - b.y, a.w - b.w, a.h - b.h].iter().any(|d| d.abs() > 30.0);
    let inside = |r: &Rect| r.x >= area.x - 40.0 && r.y >= area.y - 10.0 && r.x + 120.0 <= area.right() && r.y + 60.0 <= area.bottom();
    let auto = panel_at(area, dati);
    let r = match (first, last) {
        (Some(a), Some(b)) if moved(a, b) && inside(&b) => b,
        _ => {
            *PANEL.lock().unwrap() = (Some(auto), None);
            auto
        }
    };
    WebviewWindowBuilder::from_config(&app, &conf)
        .and_then(|b| b.inner_size(r.w, r.h).position(r.x, r.y).always_on_top(ON_TOP.load(Ordering::SeqCst)).build())
        .map(|_| false)
        .map_err(|e| e.to_string())
}

// ── 자료 조사 사이트 창 ───────────────────────────────────────

static SEQ: AtomicU32 = AtomicU32::new(0);
/// (창 이름, 처음 연 주소)
static SITES: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());

/// 작은 창으로 사이트 하나. first면 지난 조사 때 남긴 창을 먼저 닫는다
#[tauri::command]
pub async fn site_open(app: AppHandle, url: String, title: String, index: usize) -> Result<(), String> {
    use tauri::webview::NewWindowResponse;
    let u = tauri::Url::parse(&url).map_err(|e| e.to_string())?;
    if !crate::research::public_site(&u) {
        return Err("열 수 없는 주소예요".into());
    }
    if index == 0 {
        keep(&app, &[]);
    }
    let (area, dati, _) = places(&app).ok_or("화면 크기를 몰라요")?;
    let r = cascade_at(sites_area(area, dati), index);
    let label = format!("site-{}", SEQ.fetch_add(1, Ordering::SeqCst));
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("sites");
    let title: String = title.chars().filter(|c| !c.is_control()).take(80).collect();
    let w = WebviewWindowBuilder::new(&app, &label, tauri::WebviewUrl::External(u))
        .title(format!("{title} - Dati 조사"))
        .inner_size(r.w, r.h)
        .min_inner_size(280.0, 200.0)
        .position(r.x, r.y)
        .focused(false)
        .always_on_top(true)
        .skip_taskbar(true)
        // Dati 화면과 저장소를 나누고, 쿠키도 남기지 않는다. 소리는 끈다
        .data_directory(dir)
        .incognito(true)
        .additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI --mute-audio")
        .on_navigation(|u| u.as_str() == "about:blank" || crate::research::public_site(u))
        .on_download(|_, _| false)
        // 새 창으로 여는 링크는 쓰던 브라우저로
        .on_new_window(|u, _| {
            if crate::research::public_site(&u) {
                let _ = crate::pcinfo::open_url(u.to_string());
            }
            NewWindowResponse::Deny
        })
        .build()
        .map_err(|e| e.to_string())?;
    let _ = w.set_zoom(0.7);
    SITES.lock().unwrap().push((label, url));
    Ok(())
}

/// urls만 남기고 닫는다. 남긴 것은 크게 펴고, 하던 일을 가리지 않게 '항상 위'를 끈다
#[tauri::command]
pub async fn sites_keep(app: AppHandle, urls: Vec<String>) {
    keep(&app, &urls);
}

fn keep(app: &AppHandle, urls: &[String]) {
    let all = std::mem::take(&mut *SITES.lock().unwrap());
    let (stay, go): (Vec<_>, Vec<_>) = all.into_iter().filter(|(l, _)| app.get_webview_window(l).is_some()).partition(|(_, u)| urls.contains(u));
    for (l, _) in go {
        if let Some(w) = app.get_webview_window(&l) {
            let _ = w.destroy();
        }
    }
    if let Some((area, dati, k)) = places(app) {
        let region = sites_area(area, dati);
        for (i, (l, _)) in stay.iter().enumerate() {
            let Some(w) = app.get_webview_window(l) else { continue };
            let r = keep_at(region, dati.y + HEAD.lock().unwrap().1 * k, stay.len(), i);
            put(&w, Rect { w: r.w - 16.0, ..r }); // 창 테두리
            let _ = w.set_zoom(0.8);
            let _ = w.set_skip_taskbar(false);
            let _ = w.set_always_on_top(false);
        }
    }
    SITES.lock().unwrap().extend(stay);
}

#[cfg(test)]
mod tests {
    use super::*;

    const GIRL: (f64, f64) = (104.0, 100.0);
    const AREA: Rect = Rect { x: 0.0, y: 0.0, w: 1920.0, h: 1040.0 };
    fn dati(x: f64, y: f64, k: f64) -> Rect { Rect { x, y, w: 260.0 * k, h: 420.0 * k } }
    fn inside(r: Rect) -> bool { r.x >= AREA.x && r.y >= AREA.y && r.right() <= AREA.right() && r.bottom() <= AREA.bottom() }
    fn overlap(a: Rect, b: Rect) -> bool { a.x < b.right() && b.x < a.right() && a.y < b.bottom() && b.y < a.bottom() }

    #[test]
    fn bubble_sits_on_the_head_and_stays_on_screen() {
        let (x, y, t) = bubble_at(AREA, dati(1000.0, 588.0, 1.0), 1.0, GIRL, (340.0, 120.0));
        assert_eq!((x + t.at, y + 120.0, t.side), (1104.0, 694.0, "above"));
        for k in [0.8, 1.0, 1.25] {
            for dx in [0.0, 600.0, 1920.0 - 260.0 * k] {
                for dy in [0.0, 200.0, 1040.0 - 420.0 * k] {
                    for (w, h) in [(160.0, 60.0), (340.0, 420.0)] {
                        let (x, y, t) = bubble_at(AREA, dati(dx, dy, k), k, GIRL, (w, h));
                        assert!(inside(Rect { x, y, w, h }), "{k} {dx} {dy} {w} → {x},{y}");
                        assert!(t.at >= 30.0, "{t:?}");
                    }
                }
            }
        }
    }

    #[test]
    fn bubble_moves_to_the_roomy_side_at_the_top() {
        assert_eq!(bubble_at(AREA, dati(1600.0, 0.0, 1.0), 1.0, GIRL, (340.0, 200.0)).2.side, "left");
        assert_eq!(bubble_at(AREA, dati(0.0, 0.0, 1.0), 1.0, GIRL, (340.0, 200.0)).2.side, "right");
    }

    #[test]
    fn panel_takes_half_and_never_covers_dati() {
        for x in [0.0, 400.0, 830.0, 1000.0, 1660.0] {
            let (d, p) = (dati(x, 588.0, 1.0), panel_at(AREA, dati(x, 588.0, 1.0)));
            assert!(inside(p) && !overlap(p, d), "{x} → {p:?}");
            let s = sites_area(AREA, d);
            assert!(!overlap(s, p) && s.w > 300.0, "{x} → {s:?}");
        }
        assert_eq!(panel_at(AREA, dati(1660.0, 588.0, 1.0)).w, 948.0);
    }

    #[test]
    fn site_windows_stay_out_of_the_panel() {
        for x in [0.0, 1000.0, 1660.0] {
            let d = dati(x, 588.0, 1.0);
            let (p, r) = (panel_at(AREA, d), sites_area(AREA, d));
            for i in 0..5 {
                assert!(inside(cascade_at(r, i)) && !overlap(cascade_at(r, i), p));
            }
            for n in 1..=3 {
                for i in 0..n {
                    let k = keep_at(r, d.y + 100.0, n, i);
                    assert!(inside(k) && !overlap(k, p), "{x} {n} {i} {k:?}");
                }
            }
        }
    }
}
