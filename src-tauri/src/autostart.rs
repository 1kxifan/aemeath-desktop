//! Windows 用户级开机自启管理（HKCU\Software\Microsoft\Windows\CurrentVersion\Run）

#[cfg(windows)]
const RUN_KEY_SUBPATH: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run\0";
#[cfg(windows)]
const VALUE_NAME: &str = "AemeathDesktop\0";

#[cfg(windows)]
fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

#[cfg(windows)]
pub fn sync_autostart_registry(enabled: bool) -> bool {
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
        KEY_SET_VALUE, REG_SZ,
    };

    let subkey = to_wide(RUN_KEY_SUBPATH);
    let val_name = to_wide(VALUE_NAME);
    let mut hkey: HKEY = std::ptr::null_mut();

    let open_res = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            0,
            KEY_SET_VALUE,
            &mut hkey,
        )
    };
    if open_res != 0 {
        return false;
    }

    let ok = if enabled {
        if let Ok(exe) = std::env::current_exe() {
            let cmd = format!("\"{}\"\0", exe.to_string_lossy());
            let wide_cmd = to_wide(&cmd);
            let byte_len = (wide_cmd.len() * 2) as u32;
            let res = unsafe {
                RegSetValueExW(
                    hkey,
                    val_name.as_ptr(),
                    0,
                    REG_SZ,
                    wide_cmd.as_ptr() as *const u8,
                    byte_len,
                )
            };
            res == 0
        } else {
            false
        }
    } else {
        let res = unsafe { RegDeleteValueW(hkey, val_name.as_ptr()) };
        // 0 = 成功删除，2 = 原本不存在（同样视为关闭成功）
        res == 0 || res == 2
    };

    unsafe {
        RegCloseKey(hkey);
    }
    ok
}

#[cfg(windows)]
#[allow(dead_code)]
pub fn is_autostart_registered() -> bool {
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_QUERY_VALUE,
    };

    let subkey = to_wide(RUN_KEY_SUBPATH);
    let val_name = to_wide(VALUE_NAME);
    let mut hkey: HKEY = std::ptr::null_mut();

    if unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            0,
            KEY_QUERY_VALUE,
            &mut hkey,
        )
    } != 0
    {
        return false;
    }

    let mut value_type: u32 = 0;
    let mut data_len: u32 = 0;
    let res = unsafe {
        RegQueryValueExW(
            hkey,
            val_name.as_ptr(),
            std::ptr::null_mut(),
            &mut value_type,
            std::ptr::null_mut(),
            &mut data_len,
        )
    };
    unsafe {
        RegCloseKey(hkey);
    }
    res == 0 && data_len > 2
}

#[cfg(not(windows))]
pub fn sync_autostart_registry(_enabled: bool) -> bool {
    false
}

#[cfg(not(windows))]
pub fn is_autostart_registered() -> bool {
    false
}
