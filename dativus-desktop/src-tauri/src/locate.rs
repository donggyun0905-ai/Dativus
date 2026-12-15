//! "찾아줘": 화면에서 원하는 것을 찾는다. 모두 이 PC 안에서만, 무료로.
//! 1) Windows 접근성 트리(UI Automation): 버튼, 메뉴, 링크, 탭, 파일 이름처럼 이름이 있는 것.
//! 2) 못 찾으면 Windows 내장 OCR: 그 순간 화면 한 장에서 글자를 읽어 위치를 찾는다.
//! 캡처 이미지는 외부로 보내지 않는다. OCR을 쓴 경우에만 PC의 앱 데이터 폴더(screens/)에
//! JPEG로 남기고, 7일이 지난 것은 자동으로 지운다. 접근성 트리로 찾으면 캡처 자체를 안 한다.

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

#[cfg_attr(not(windows), allow(dead_code))]
const KEEP_DAYS: u64 = 7;

/// screens/ 폴더에서 7일 지난 캡처를 지운다
#[cfg_attr(not(windows), allow(dead_code))]
pub fn prune_old(dir: &Path) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let limit = std::time::Duration::from_secs(KEEP_DAYS * 86_400);
    for e in rd.flatten() {
        let old = e.metadata().and_then(|m| m.modified()).ok()
            .and_then(|t| t.elapsed().ok()).map(|age| age > limit).unwrap_or(false);
        if old { let _ = std::fs::remove_file(e.path()); }
    }
}

/// 마지막으로 맨 앞에 있던 "Dati가 아닌" 창의 프로세스 id (active_window 폴링이 갱신)
pub static LAST_TARGET_PID: AtomicU32 = AtomicU32::new(0);

pub fn remember_foreground(pid: u32) {
    if pid != 0 && pid != std::process::id() {
        LAST_TARGET_PID.store(pid, Ordering::Relaxed);
    }
}

#[derive(Serialize, Default, Debug)]
pub struct Located {
    pub found: bool,
    /// 물리 픽셀 기준 화면 좌표 (프론트에서 배율로 나눠 논리 좌표로 바꾼다)
    pub x: f64,
    pub y: f64,
    pub label: String,
    /// "uia" | "ocr"
    pub via: String,
    /// OCR로 읽은 화면 글자 (기억 저장용, 최대 4000자)
    pub screen_text: String,
    /// PC에 남긴 캡처 파일 (OCR을 쓴 경우만)
    pub image_path: Option<PathBuf>,
    /// 못 찾았을 때: 화면에 있는 요소 이름과 위치 (의미로 다시 고르기용, 이미지 아님)
    pub candidates: Vec<Cand>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Cand {
    pub name: String,
    pub x: f64,
    pub y: f64,
    /// 접근성 요소의 상자 [왼, 위, 오른, 아래] (뜻으로 고른 뒤 글자 위치로 보정할 때)
    pub rect: Option<[f64; 4]>,
}

#[cfg(windows)]
mod imp {
    use super::*;
    use uiautomation::{UIAutomation, UIElement};

    fn norm(s: &str) -> String {
        s.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_lowercase()
    }

    /// 버튼·메뉴 이름처럼 짧은 글자인지. 긴 문장(채팅 글, 본문)에 단어가 섞인 건 건너뛴다.
    fn label_like(name: &str, target: &str) -> bool {
        norm(name).chars().count() <= norm(target).chars().count() + LABEL_SLACK
    }

    /// 이름이 target을 포함하는 화면 위 요소 중 가장 그럴듯한 것
    pub fn by_uia(target: &str) -> Option<Located> {
        let auto = UIAutomation::new().ok()?;
        let root = auto.get_root_element().ok()?;
        let me = std::process::id();
        let want = LAST_TARGET_PID.load(Ordering::Relaxed);
        let t = norm(target);
        if t.is_empty() {
            return None;
        }

        // 최상위 창 목록: 직전에 쓰던 앱을 먼저, Dati 자신은 제외
        let tops = auto.create_matcher().from(root).depth(2).timeout(0).find_all().unwrap_or_default();
        let mut windows: Vec<UIElement> = tops
            .into_iter()
            .filter(|w| w.get_process_id().map(|p| p != me).unwrap_or(false))
            .filter(|w| !w.is_offscreen().unwrap_or(true))
            .collect();
        windows.sort_by_key(|w| if w.get_process_id().unwrap_or(0) == want { 0 } else { 1 });

        let started = std::time::Instant::now();
        let mut best: Option<(i64, UIElement, String)> = None;
        for w in windows.into_iter().take(8) {
            if started.elapsed().as_millis() > 2500 {
                break;
            }
            let t2 = t.clone();
            let found = auto
                .create_matcher()
                .from(w)
                .depth(30)
                .timeout(0)
                .filter_fn(Box::new(move |e: &UIElement| {
                    let n = norm(&e.get_name().unwrap_or_default());
                    Ok(!n.is_empty() && n.contains(&t2) && n.chars().count() <= t2.chars().count() + LABEL_SLACK && !e.is_offscreen().unwrap_or(true))
                }))
                .find_all()
                .unwrap_or_default();
            for e in found {
                let name = e.get_name().unwrap_or_default();
                let Ok(r) = e.get_bounding_rectangle() else { continue };
                let (wd, ht) = ((r.get_right() - r.get_left()) as i64, (r.get_bottom() - r.get_top()) as i64);
                if wd <= 0 || ht <= 0 {
                    continue;
                }
                // 점수: 이름이 딱 맞을수록, 요소가 작을수록(버튼/링크) 좋다
                let exact = if norm(&name) == t { 0 } else { 1_000_000 };
                let score = exact + (norm(&name).len() as i64 - t.len() as i64).abs() * 1000 + (wd * ht).min(999);
                if best.as_ref().map(|b| score < b.0).unwrap_or(true) {
                    best = Some((score, e, name));
                }
            }
            if best.as_ref().map(|b| b.0 < 1_000_000).unwrap_or(false) {
                break; // 정확히 맞는 걸 찾았으면 다른 창은 안 본다
            }
        }
        let (_, e, name) = best?;
        let r = e.get_bounding_rectangle().ok()?;
        let (x, y) = refine([r.get_left() as f64, r.get_top() as f64, r.get_right() as f64, r.get_bottom() as f64], &name);
        Some(Located {
            found: true,
            x,
            y,
            label: name.chars().take(40).collect(),
            via: "uia".into(),
            screen_text: String::new(),
            image_path: None,
            candidates: vec![],
        })
    }

    /// 지금 쓰던 창의 이름 있는 요소들 (버튼, 메뉴, 글자...) — 최대 300개
    pub fn uia_names() -> Vec<Cand> {
        let Ok(auto) = UIAutomation::new() else { return vec![] };
        let Ok(root) = auto.get_root_element() else { return vec![] };
        let me = std::process::id();
        let want = LAST_TARGET_PID.load(Ordering::Relaxed);
        let tops = auto.create_matcher().from(root).depth(2).timeout(0).find_all().unwrap_or_default();
        let mut windows: Vec<UIElement> = tops
            .into_iter()
            .filter(|w| w.get_process_id().map(|p| p != me).unwrap_or(false))
            .filter(|w| !w.is_offscreen().unwrap_or(true))
            .collect();
        windows.sort_by_key(|w| if w.get_process_id().unwrap_or(0) == want { 0 } else { 1 });
        let Some(w) = windows.into_iter().next() else { return vec![] };
        let found = auto
            .create_matcher()
            .from(w)
            .depth(30)
            .timeout(0)
            .filter_fn(Box::new(|e: &UIElement| {
                let n = e.get_name().unwrap_or_default();
                let len = n.trim().chars().count();
                Ok(len > 0 && len <= 60 && !e.is_offscreen().unwrap_or(true))
            }))
            .find_all()
            .unwrap_or_default();
        let mut out = Vec::new();
        for e in found {
            let Ok(r) = e.get_bounding_rectangle() else { continue };
            if r.get_right() <= r.get_left() || r.get_bottom() <= r.get_top() {
                continue;
            }
            let name = e.get_name().unwrap_or_default().trim().to_string();
            if out.iter().any(|c: &Cand| c.name == name) {
                continue;
            }
            out.push(Cand {
                name,
                x: (r.get_left() + r.get_right()) as f64 / 2.0,
                y: (r.get_top() + r.get_bottom()) as f64 / 2.0,
                rect: Some([r.get_left() as f64, r.get_top() as f64, r.get_right() as f64, r.get_bottom() as f64]),
            });
            if out.len() >= 300 {
                break;
            }
        }
        out
    }

    type Boxed = (String, (f64, f64, f64, f64));
    type Lines = Vec<(String, Vec<Boxed>)>;

    /// Windows OCR로 줄과 단어 상자를 읽는다. 상자 좌표는 줄인 이미지 기준이라 scale도 돌려준다.
    fn recognize(img: image::RgbaImage) -> Result<(Lines, f64), String> {
        use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
        use windows::Media::Ocr::OcrEngine;
        use windows::Storage::Streams::DataWriter;
        // OCR 엔진 최대 크기에 맞춰 줄이기
        let max = OcrEngine::MaxImageDimension().unwrap_or(2600) as u32;
        let (w0, h0) = (img.width(), img.height());
        let scale = (max as f64 / w0.max(h0) as f64).min(1.0);
        let img = if scale < 1.0 {
            image::imageops::resize(&img, (w0 as f64 * scale) as u32, (h0 as f64 * scale) as u32, image::imageops::FilterType::Triangle)
        } else {
            img
        };
        let (w, h) = (img.width(), img.height());
        let mut bgra = img.into_raw();
        for px in bgra.chunks_exact_mut(4) {
            px.swap(0, 2);
        }

        let writer = DataWriter::new().map_err(|e| e.to_string())?;
        writer.WriteBytes(&bgra).map_err(|e| e.to_string())?;
        drop(bgra);
        let buf = writer.DetachBuffer().map_err(|e| e.to_string())?;
        let bmp = SoftwareBitmap::CreateCopyFromBuffer(&buf, BitmapPixelFormat::Bgra8, w as i32, h as i32)
            .map_err(|e| e.to_string())?;
        let engine = OcrEngine::TryCreateFromUserProfileLanguages()
            .map_err(|_| "Windows OCR을 쓸 수 없어요 (설정 > 언어에서 한국어 OCR 설치 필요)".to_string())?;
        let result = engine.RecognizeAsync(&bmp).map_err(|e| e.to_string())?.get().map_err(|e| e.to_string())?;
        drop(bmp);

        let mut lines: Vec<(String, Vec<Boxed>)> = Vec::new();
        for line in result.Lines().map_err(|e| e.to_string())? {
            let text = line.Text().map(|s| s.to_string()).unwrap_or_default();
            let words: Vec<_> = line.Words().map(|v| v.into_iter().collect()).unwrap_or_default();
            let boxes = words
                .iter()
                .filter_map(|wd| {
                    let r = wd.BoundingRect().ok()?;
                    let wt = norm(&wd.Text().map(|s| s.to_string()).unwrap_or_default());
                    Some((wt, (r.X as f64, r.Y as f64, (r.X + r.Width) as f64, (r.Y + r.Height) as f64)))
                })
                .collect();
            lines.push((text, boxes));
        }
        Ok((lines, scale))
    }

    /// 넓은 요소(메뉴 한 줄 전체 등)는 가운데가 글자에서 벗어난다. 그 상자만 OCR로 읽어 글자 위치를 찾는다.
    pub fn refine(rect: [f64; 4], name: &str) -> (f64, f64) {
        let [l, t, r, b] = rect;
        let (cx, cy) = ((l + r) / 2.0, (t + b) / 2.0);
        let (w, h) = (r - l, b - t);
        if w <= 0.0 || h <= 0.0 || w <= h * 2.5 {
            return (cx, cy);
        }
        // OCR이 안 되면: 아이콘 자리(높이만큼) 다음, 글자 수로 어림한 글자 가운데
        let guess = (l + (h + name.chars().count() as f64 * 8.0).min(w / 2.0), cy);
        let Ok(monitors) = xcap::Monitor::all() else { return guess };
        let Some(m) = monitors.into_iter().find(|m| m.is_primary().unwrap_or(false)) else { return guess };
        let (mx, my) = (m.x().unwrap_or(0) as f64, m.y().unwrap_or(0) as f64);
        let Ok(img) = m.capture_image() else { return guess };
        let pad = 4.0;
        let x0 = (l - mx - pad).max(0.0) as u32;
        let y0 = (t - my - pad).max(0.0) as u32;
        let x1 = ((r - mx + pad) as u32).min(img.width());
        let y1 = ((b - my + pad) as u32).min(img.height());
        if x1 <= x0 + 8 || y1 <= y0 + 8 {
            return guess;
        }
        let crop = image::imageops::crop_imm(&img, x0, y0, x1 - x0, y1 - y0).to_image();
        // 작은 글자는 2배로 키워 읽는 편이 잘 맞는다
        let crop = image::imageops::resize(&crop, crop.width() * 2, crop.height() * 2, image::imageops::FilterType::CatmullRom);
        let Ok((lines, s0)) = recognize(crop) else { return guess };
        let scale = s0 * 2.0;
        let want = norm(name);
        let span = lines
            .iter()
            .flat_map(|(_, boxes)| boxes.iter())
            .filter(|(wt, _)| !wt.is_empty() && (want.contains(wt.as_str()) || wt.contains(&want)))
            .fold(None, |acc: Option<(f64, f64, f64, f64)>, (_, r)| {
                Some(match acc {
                    None => *r,
                    Some(a) => (a.0.min(r.0), a.1.min(r.1), a.2.max(r.2), a.3.max(r.3)),
                })
            });
        match span {
            Some((a, bq, c, d)) => (x0 as f64 + mx + (a + c) / 2.0 / scale, y0 as f64 + my + (bq + d) / 2.0 / scale),
            None => guess,
        }
    }

    /// 주 모니터의 글자 전부. 이미지는 저장하지 않는다
    pub fn all_text() -> Result<String, String> {
        let m = xcap::Monitor::all()
            .map_err(|e| e.to_string())?
            .into_iter()
            .find(|m| m.is_primary().unwrap_or(false))
            .ok_or("주 모니터를 찾지 못했어요")?;
        let (lines, _) = recognize(m.capture_image().map_err(|e| e.to_string())?)?;
        Ok(lines.into_iter().map(|(t, _)| t).collect::<Vec<_>>().join("\n"))
    }

    /// 주 모니터 한 장을 Windows OCR로 읽어 target이 있는 줄을 찾는다
    pub fn by_ocr(target: &str, save_dir: Option<&Path>) -> Result<Located, String> {

        let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
        let m = monitors
            .into_iter()
            .find(|m| m.is_primary().unwrap_or(false))
            .ok_or("주 모니터를 찾지 못했어요")?;
        let (mx, my) = (m.x().map_err(|e| e.to_string())? as f64, m.y().map_err(|e| e.to_string())? as f64);
        let img = m.capture_image().map_err(|e| e.to_string())?;

        // 사용자가 고른 정책: 이미지는 PC에 7일만
        let image_path = save_dir.and_then(|dir| {
            std::fs::create_dir_all(dir).ok()?;
            prune_old(dir);
            let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok()?.as_millis();
            let path = dir.join(format!("screen-{ts}.jpg"));
            let rgb = image::DynamicImage::ImageRgba8(img.clone()).to_rgb8();
            rgb.save_with_format(&path, image::ImageFormat::Jpeg).ok()?;
            Some(path)
        });

        let (lines, scale) = recognize(img)?;
        let mut screen_text = String::new();
        for (text, _) in &lines {
            if screen_text.len() < 4000 {
                screen_text.push_str(text);
                screen_text.push('\n');
            }
        }
        let ocr_cands: Vec<Cand> = lines
            .iter()
            .filter_map(|(text, boxes)| {
                let (x0, y0, x1, y1) = boxes.iter().fold(None, |acc: Option<(f64, f64, f64, f64)>, (_, r)| {
                    Some(match acc {
                        None => *r,
                        Some(a) => (a.0.min(r.0), a.1.min(r.1), a.2.max(r.2), a.3.max(r.3)),
                    })
                })?;
                let name: String = text.trim().chars().take(60).collect();
                (!name.is_empty()).then(|| Cand { name, x: (x0 + x1) / 2.0 / scale + mx, y: (y0 + y1) / 2.0 / scale + my, rect: None })
            })
            .take(300)
            .collect();
        let mut hit: Option<(f64, f64, String)> = None;
        'outer: for cand in candidates(target) {
            let t = norm(&cand);
            // 이 이름을 품은 줄 중 버튼 글자처럼 짧은 것, 그중 가장 짧은 줄
            let best = lines
                .iter()
                .filter(|(text, _)| norm(text).contains(&t) && label_like(text, &cand))
                .min_by_key(|(text, _)| norm(text).chars().count());
            if let Some((text, boxes)) = best {
                let span = |only: bool| {
                    boxes
                        .iter()
                        .filter(|(wt, _)| !only || (!wt.is_empty() && (t.contains(wt.as_str()) || wt.contains(&t))))
                        .fold(None, |acc: Option<(f64, f64, f64, f64)>, (_, r)| {
                            Some(match acc {
                                None => *r,
                                Some(a) => (a.0.min(r.0), a.1.min(r.1), a.2.max(r.2), a.3.max(r.3)),
                            })
                        })
                };
                if let Some((x0, y0, x1, y1)) = span(true).or_else(|| span(false)) {
                    hit = Some(((x0 + x1) / 2.0 / scale + mx, (y0 + y1) / 2.0 / scale + my, text.clone()));
                    break 'outer;
                }
            }
        }
        Ok(match hit {
            Some((x, y, text)) => Located { found: true, x, y, label: text.chars().take(40).collect(), via: "ocr".into(), screen_text, image_path, candidates: vec![] },
            None => Located { found: false, via: "ocr".into(), screen_text, image_path, candidates: ocr_cands, ..Default::default() },
        })
    }
}

/// 화면 글자 전부 (오류 도우미)
pub fn all_text() -> Result<String, String> {
    #[cfg(windows)]
    {
        imp::all_text()
    }
    #[cfg(not(windows))]
    {
        Err("화면 읽기는 Windows에서만 돼요".into())
    }
}

/// 뜻으로 고른 접근성 요소의 가리킬 점 (넓으면 글자 위치로 보정)
pub fn refine_point(rect: [f64; 4], name: &str) -> (f64, f64) {
    #[cfg(windows)]
    {
        imp::refine(rect, name)
    }
    #[cfg(not(windows))]
    {
        let _ = name;
        ((rect[0] + rect[2]) / 2.0, (rect[1] + rect[3]) / 2.0)
    }
}

/// 이름이 찾는 말보다 이만큼(글자 수) 넘게 길면 버튼이 아니라 문장으로 본다
#[cfg_attr(not(windows), allow(dead_code))]
const LABEL_SLACK: usize = 12;

/// 찾을 이름 후보: 전체 문장 먼저, 그다음 두 글자 이상 단어를 긴 순서로 (최대 3개)
#[cfg_attr(not(windows), allow(dead_code))]
fn candidates(target: &str) -> Vec<String> {
    let full = target.trim().to_string();
    let mut out = vec![full.clone()];
    let mut words: Vec<&str> = full.split_whitespace().filter(|w| w.chars().count() >= 2).collect();
    if words.len() > 1 {
        words.sort_by_key(|w| std::cmp::Reverse(w.chars().count()));
        out.extend(words.into_iter().take(2).map(String::from));
    }
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn candidates_full_then_words() {
        assert_eq!(super::candidates("플러그인"), vec!["플러그인"]);
        assert_eq!(super::candidates("Pull requests"), vec!["Pull requests", "requests", "Pull"]);
    }
}

/// UI Automation 먼저, 없으면 OCR
pub fn locate(target: &str, save_dir: Option<&Path>) -> Result<Located, String> {
    #[cfg(windows)]
    {
        for cand in candidates(target) {
            if let Some(hit) = imp::by_uia(&cand) {
                return Ok(hit);
            }
        }
        let mut r = imp::by_ocr(target, save_dir)?;
        if !r.found {
            // 의미로 다시 고를 수 있게 앱 요소 이름을 앞에, OCR 줄을 뒤에
            let mut all = imp::uia_names();
            for c in r.candidates.drain(..) {
                if all.len() >= 400 {
                    break;
                }
                if !all.iter().any(|a| a.name == c.name) {
                    all.push(c);
                }
            }
            r.candidates = all;
        }
        Ok(r)
    }
    #[cfg(not(windows))]
    {
        let _ = (target, save_dir);
        Err("화면 찾기는 Windows에서만 돼요".into())
    }
}
