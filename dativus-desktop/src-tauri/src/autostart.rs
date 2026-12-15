//! 컴퓨터 켤 때 같이 켜기: 이 사용자의 시작 프로그램(HKCU ... Run)에 이름 "Dati"로 넣고 뺀다.
//! 설치 프로그램의 제거 과정이 같은 이름을 지우므로 이름을 바꾸지 않는다.

#[cfg(windows)]
mod imp {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE};
    use winreg::RegKey;

    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    /// 작업 관리자의 '시작 앱'에서 끄면 여기에 표시된다 (첫 바이트가 홀수면 꺼짐)
    const APPROVED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

    pub fn get(name: &str) -> bool {
        let cu = RegKey::predef(HKEY_CURRENT_USER);
        let set = cu.open_subkey(RUN).and_then(|k| k.get_value::<String, _>(name)).is_ok();
        let off = cu
            .open_subkey(APPROVED)
            .and_then(|k| k.get_raw_value(name))
            .is_ok_and(|v| v.bytes.first().is_some_and(|b| b % 2 == 1));
        set && !off
    }

    pub fn set(name: &str, exe: Option<&str>) -> std::io::Result<()> {
        let cu = RegKey::predef(HKEY_CURRENT_USER);
        let (run, _) = cu.create_subkey(RUN)?;
        if let Some(exe) = exe {
            run.set_value(name, &format!("\"{exe}\""))?;
            // 작업 관리자에서 껐던 표시가 남아 있으면 켜도 안 켜진다
            if let Ok(k) = cu.open_subkey_with_flags(APPROVED, KEY_READ | KEY_WRITE) {
                let _ = k.delete_value(name);
            }
            return Ok(());
        }
        match run.delete_value(name) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn get(_: &str) -> bool { false }
    pub fn set(_: &str, _: Option<&str>) -> std::io::Result<()> { Err(std::io::Error::other("Windows에서만 돼요")) }
}

const NAME: &str = "Dati";

#[tauri::command]
pub fn autostart_get() -> bool {
    imp::get(NAME)
}

/// 바꾼 뒤의 상태를 돌려준다
#[tauri::command]
pub fn autostart_set(on: bool) -> Result<bool, String> {
    if cfg!(debug_assertions) {
        return Err("개발용 Dati는 시작 프로그램에 넣지 않아요".into());
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    imp::set(NAME, on.then(|| exe.to_string_lossy()).as_deref()).map_err(|e| e.to_string())?;
    Ok(imp::get(NAME))
}

#[cfg(all(test, windows))]
mod tests {
    use super::imp;

    #[test]
    fn turns_on_and_off() {
        let name = format!("Dati-test-{}", std::process::id()); // 진짜 "Dati"는 건드리지 않는다
        assert!(!imp::get(&name));
        imp::set(&name, Some(r"C:\a b\dati.exe")).unwrap();
        assert!(imp::get(&name));
        imp::set(&name, None).unwrap();
        assert!(!imp::get(&name));
        imp::set(&name, None).unwrap(); // 이미 없어도 괜찮다
    }
}
