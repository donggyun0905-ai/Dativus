//! "유튜브 틀어져 있는 웹 띄워줘": 열려 있는 창과 브라우저 탭 목록을 읽고, 고른 것을 앞으로 가져온다.
//! 화면을 찍지 않는다. Windows 접근성(UI Automation)으로 창 제목과 탭 이름만 본다.
//! 최소화된 창 안의 탭도 보인다. Chrome은 소리 나는 탭 이름에 "오디오 재생 중"이 붙는다.

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct WinItem {
    /// "window" | "tab"
    pub kind: String,
    /// 고를 때 쓰는 이름 (브라우저가 붙인 "오디오 재생", "메모리 사용량" 같은 꼬리는 뗌)
    pub name: String,
    /// 브라우저가 보여 준 원래 이름 (다시 찾을 때 이걸로 맞춘다)
    pub raw: String,
    /// 이 항목이 속한 창 제목
    pub window: String,
    /// 소리가 나는 탭인지 (Chrome/Edge 이름 표시로 판단)
    pub playing: bool,
    /// 창 순서 (목록을 읽은 순간 기준; 다시 찾을 때는 이름으로 맞춘다)
    pub index: usize,
}

/// 탭 이름에 붙는 "소리 재생 중" 표시. Chrome: "- 오디오 재생 중", Edge: "- 오디오 재생 -".
/// 맨 "재생"만으로는 판단하지 않는다 (제목에 '수면 재생' 같은 말이 있을 수 있음).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn is_playing(name: &str) -> bool {
    let n = name.to_lowercase();
    ["- 오디오 재생", "audio playing", "playing audio", "- 소리 재생"].iter().any(|k| n.contains(k))
}

/// 브라우저가 탭 이름 뒤에 붙인 상태 표시를 뗀다
#[cfg_attr(not(windows), allow(dead_code))]
pub fn clean_name(name: &str) -> String {
    const MARKERS: [&str; 8] = [
        " - 오디오 재생", " - 메모리 사용량", " - 음소거", " - 소리 재생",
        " - Audio playing", " - audio playing", " - Memory usage", " - Muted",
    ];
    let end = MARKERS.iter().filter_map(|m| name.find(m)).min().unwrap_or(name.len());
    name[..end].trim().to_string()
}

#[cfg(windows)]
mod imp {
    use super::*;
    use uiautomation::patterns::{UISelectionItemPattern, UIWindowPattern};
    use uiautomation::types::{ControlType, WindowVisualState};
    use uiautomation::{UIAutomation, UIElement};

    fn top_windows(auto: &UIAutomation) -> Vec<UIElement> {
        let me = std::process::id();
        let Ok(root) = auto.get_root_element() else { return vec![] };
        auto.create_matcher()
            .from(root)
            .depth(2) // depth(1)은 이 라이브러리에서 아무것도 못 찾는다 (PC 실측)
            .timeout(0)
            .control_type(ControlType::Window)
            .find_all()
            .unwrap_or_default()
            .into_iter()
            .filter(|w| w.get_process_id().map(|p| p != me).unwrap_or(false))
            .filter(|w| !w.get_name().unwrap_or_default().trim().is_empty())
            .collect()
    }

    /// 브라우저 탭 줄의 탭만. 웹 페이지 안의 탭처럼 생긴 버튼(유튜브 '모두', '추천' 등)은 뺀다:
    /// 부모가 Tab이고, 위로 올라가며 Document(웹 내용)를 거치지 않는 것.
    /// 최소화된 창은 탭 줄이 안 보여서 빈 목록이 된다 (그때는 창 제목으로 고른다).
    fn tabs_of(auto: &UIAutomation, w: &UIElement) -> Vec<UIElement> {
        let Ok(walker) = auto.get_control_view_walker() else { return vec![] };
        auto.create_matcher()
            .from(w.clone())
            .depth(12)
            .timeout(0)
            .control_type(ControlType::TabItem)
            .find_all()
            .unwrap_or_default()
            .into_iter()
            .filter(|t| !t.get_name().unwrap_or_default().trim().is_empty())
            .filter(|t| {
                let Ok(parent) = walker.get_parent(t) else { return false };
                if parent.get_control_type().map(|c| c != ControlType::Tab).unwrap_or(true) {
                    return false;
                }
                let mut cur = parent;
                for _ in 0..15 {
                    match cur.get_control_type() {
                        Ok(ControlType::Document) => return false,
                        Ok(ControlType::Window) => return true,
                        _ => {}
                    }
                    match walker.get_parent(&cur) {
                        Ok(p) => cur = p,
                        Err(_) => return true,
                    }
                }
                true
            })
            .collect()
    }

    fn is_browser(w: &UIElement) -> bool {
        let c = w.get_classname().unwrap_or_default();
        c.starts_with("Chrome_WidgetWin") || c == "MozillaWindowClass"
    }

    pub fn list() -> Result<Vec<WinItem>, String> {
        let auto = UIAutomation::new().map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for (i, w) in top_windows(&auto).into_iter().enumerate().take(40) {
            let title = w.get_name().unwrap_or_default().trim().to_string();
            out.push(WinItem { kind: "window".into(), name: clean_name(&title), raw: title.clone(), window: title.clone(), playing: is_playing(&title), index: i });
            if is_browser(&w) {
                for t in tabs_of(&auto, &w).into_iter().take(60) {
                    let raw = t.get_name().unwrap_or_default().trim().to_string();
                    out.push(WinItem { kind: "tab".into(), playing: is_playing(&raw), name: clean_name(&raw), raw, window: title.clone(), index: i });
                }
            }
        }
        Ok(out)
    }

    pub fn front_by_title(title: &str) -> Option<[f64; 4]> {
        let t = title.trim();
        if t.is_empty() {
            return None;
        }
        let auto = UIAutomation::new().ok()?;
        let w = top_windows(&auto).into_iter().find(|w| w.get_name().unwrap_or_default().contains(t))?;
        if let Ok(wp) = w.get_pattern::<UIWindowPattern>() {
            if wp.get_window_visual_state().map(|s| s == WindowVisualState::Minimized).unwrap_or(false) {
                let _ = wp.set_window_visual_state(WindowVisualState::Normal);
            }
        }
        let _ = w.set_focus();
        let r = w.get_bounding_rectangle().ok()?;
        Some([r.get_left() as f64, r.get_top() as f64, r.get_right() as f64, r.get_bottom() as f64])
    }

    /// 고른 항목을 앞으로: 탭이면 그 탭을 선택하고, 창을 복원해 맨 앞으로. 창 상자 [왼,위,오른,아래]를 돌려준다.
    pub fn activate(item: &WinItem) -> Result<[f64; 4], String> {
        let auto = UIAutomation::new().map_err(|e| e.to_string())?;
        let wins = top_windows(&auto);
        // 같은 제목 창이 여러 개면 목록을 읽었을 때 순서가 같은 것을 먼저
        let mut cands: Vec<(usize, UIElement)> = wins
            .into_iter()
            .enumerate()
            .filter(|(_, w)| w.get_name().unwrap_or_default().trim() == item.window)
            .collect();
        cands.sort_by_key(|(i, _)| if *i == item.index { 0 } else { 1 });
        let (_, w) = cands.into_iter().next().ok_or("그 창이 닫혔어요")?;

        if let Ok(wp) = w.get_pattern::<UIWindowPattern>() {
            if wp.get_window_visual_state().map(|s| s == WindowVisualState::Minimized).unwrap_or(false) {
                let _ = wp.set_window_visual_state(WindowVisualState::Normal);
            }
        }
        if item.kind == "tab" {
            let tab = tabs_of(&auto, &w)
                .into_iter()
                .find(|t| t.get_name().unwrap_or_default().trim() == item.raw)
                .ok_or("그 탭이 닫혔어요")?;
            match tab.get_pattern::<UISelectionItemPattern>() {
                Ok(sp) => sp.select().map_err(|e| e.to_string())?,
                Err(_) => tab.click().map_err(|e| e.to_string())?,
            }
        }
        let _ = w.set_focus();
        let r = w.get_bounding_rectangle().map_err(|e| e.to_string())?;
        Ok([r.get_left() as f64, r.get_top() as f64, r.get_right() as f64, r.get_bottom() as f64])
    }
}

/// 제목에 이 글자가 들어간 창을 복원해 맨 앞으로 (브라우저 확장이 탭을 고른 뒤 창을 확실히 올릴 때)
pub fn front_by_title(title: &str) -> Option<[f64; 4]> {
    #[cfg(windows)]
    {
        imp::front_by_title(title)
    }
    #[cfg(not(windows))]
    {
        let _ = title;
        None
    }
}

pub fn list_windows() -> Result<Vec<WinItem>, String> {
    #[cfg(windows)]
    {
        imp::list()
    }
    #[cfg(not(windows))]
    {
        Err("창 목록은 Windows에서만 돼요".into())
    }
}

pub fn activate(item: &WinItem) -> Result<[f64; 4], String> {
    #[cfg(windows)]
    {
        imp::activate(item)
    }
    #[cfg(not(windows))]
    {
        let _ = item;
        Err("창 띄우기는 Windows에서만 돼요".into())
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn playing_marker() {
        assert!(super::is_playing("Lofi beats - YouTube - 오디오 재생 중"));
        assert!(super::is_playing("Song - YouTube - Audio playing"));
        assert!(super::is_playing("Lofi - YouTube - 오디오 재생 - 메모리 사용량 높음 - 846 MB"));
        assert!(!super::is_playing("GitHub - Dativus"));
        assert!(!super::is_playing("수면 재생 목록 - YouTube"));
    }

    #[test]
    fn cleans_browser_suffixes() {
        assert_eq!(super::clean_name("Lofi - YouTube - 오디오 재생 - 메모리 사용량 높음 - 846 MB"), "Lofi - YouTube");
        assert_eq!(super::clean_name("Song - YouTube - 오디오 재생 중"), "Song - YouTube");
        assert_eq!(super::clean_name("GitHub - Dativus"), "GitHub - Dativus");
    }
}
