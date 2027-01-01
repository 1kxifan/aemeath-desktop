use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

/// 基准窗口尺寸（预留 1.5x 官方大十字声痕完整翼展空间；透明区 100% 鼠标穿透且已按可见包围盒消空气墙）
pub const BASE_WIN_W: f64 = 384.0;
pub const BASE_WIN_H: f64 = 312.0;
pub const BASE_SPRITE_RATIO: f64 = 0.75;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkArea {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Default for WorkArea {
    fn default() -> Self {
        Self {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1040,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemSnapshot {
    pub mouse_x: i32,
    pub mouse_y: i32,
    pub idle_secs: f64,
    pub keys_1_2s: u32,
    pub keys_1s: u32,
    /// "none" | "active" | "dizzy"
    pub typing_level: String,
    /// 同屏全屏（仅前台全屏窗口与桌宠在同一块显示器时为 true，控制隐藏与屏蔽鼠标，零误伤副屏）
    pub is_fullscreen: bool,
    /// 任意显示器存在全屏应用/游戏（用于全屏自动静音）
    pub any_fullscreen: bool,
    pub foreground_app: String,
    pub work_area: WorkArea,
    pub cursor_ignored: bool,
    pub win_x: i32,
    pub win_y: i32,
    pub win_w: i32,
    pub win_h: i32,
    pub scale_factor: f64,
}

impl Default for SystemSnapshot {
    fn default() -> Self {
        Self {
            mouse_x: 0,
            mouse_y: 0,
            idle_secs: 0.0,
            keys_1_2s: 0,
            keys_1s: 0,
            typing_level: "none".to_string(),
            is_fullscreen: false,
            any_fullscreen: false,
            foreground_app: String::new(),
            work_area: WorkArea::default(),
            cursor_ignored: false,
            win_x: 0,
            win_y: 0,
            win_w: BASE_WIN_W as i32,
            win_h: BASE_WIN_H as i32,
            scale_factor: 1.0,
        }
    }
}

#[derive(Debug, Clone)]
pub struct NativeDragState {
    pub active: bool,
    pub anchor_x: i32,
    pub anchor_y: i32,
    pub last_mx: i32,
    pub last_tick_emit: Instant,
    /// 最近 120ms 拖动轨迹环形缓冲，用于松手瞬间计算平滑精准的抛射初速度向量
    pub history: VecDeque<(Instant, i32, i32)>,
}

impl Default for NativeDragState {
    fn default() -> Self {
        Self {
            active: false,
            anchor_x: 0,
            anchor_y: 0,
            last_mx: 0,
            last_tick_emit: Instant::now(),
            history: VecDeque::with_capacity(64),
        }
    }
}

#[derive(Debug, Clone)]
pub struct InteractionState {
    pub form: String,
    pub menu_open: bool,
    pub dragging: bool,
    pub bubble_visible: bool,
    pub scale: f64,
    pub click_through_enabled: bool,
    pub desktop_only: bool,
    pub fullscreen_click_through: bool,
    pub always_click_through: bool,
    pub native_drag: NativeDragState,
}

impl Default for InteractionState {
    fn default() -> Self {
        Self {
            form: "full".to_string(),
            menu_open: false,
            dragging: false,
            bubble_visible: false,
            scale: 1.0,
            click_through_enabled: true,
            desktop_only: false,
            fullscreen_click_through: false,
            always_click_through: false,
            native_drag: NativeDragState::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DragTickPayload {
    pub x: i32,
    pub y: i32,
    pub vx: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DragEndedPayload {
    pub x: i32,
    pub y: i32,
    pub release_vx: f64,
    pub release_vy: f64,
    pub work_area: WorkArea,
}

/// 按角色真实可见像素包围盒计算允许窗口坐标（允许透明留白溢出屏幕外，彻底消除顶部/左右空气墙！）
/// 注：飞行雪绒在拖拽/贴边藏半身模式下允许左右额外滑入屏幕外 ~46% 身体宽度（见 drag_window_bounds）
pub fn visible_window_bounds(
    wa: WorkArea,
    win_w: i32,
    win_h: i32,
    scale_factor: f64,
    form: &str,
    scale: f64,
) -> (i32, i32, i32, i32) {
    let eff = scale * BASE_SPRITE_RATIO * scale_factor;
    let (vis_w, vis_h) = if form == "mini" {
        (124.0 * eff, 136.0 * eff)
    } else {
        (168.0 * eff, 190.0 * eff)
    };
    let side_pad = (((win_w as f64) - vis_w) * 0.5).max(0.0).round() as i32;
    let top_pad = ((win_h as f64) - vis_h).max(0.0).round() as i32;

    let min_x = wa.left - side_pad;
    let max_x = (wa.right - win_w + side_pad).max(min_x);
    let min_y = wa.top - top_pad;
    let max_y = (wa.bottom - win_h).max(min_y);
    (min_x, max_x, min_y, max_y)
}

/// 飞行雪绒原生拖拽边界：左右额外允许推入屏幕边栏藏起约 46% 身体（露出约 54% 探头）；小爱保持原有边界不变
pub fn drag_window_bounds(
    wa: WorkArea,
    win_w: i32,
    win_h: i32,
    scale_factor: f64,
    form: &str,
    scale: f64,
) -> (i32, i32, i32, i32) {
    let (min_x, max_x, min_y, max_y) =
        visible_window_bounds(wa, win_w, win_h, scale_factor, form, scale);
    if form == "mini" {
        return (min_x, max_x, min_y, max_y);
    }
    let eff = scale * BASE_SPRITE_RATIO * scale_factor;
    let vis_w = 168.0 * eff;
    // 角色中心线偏屏内 4% visW -> 藏起约 46% 身体，露出约 54%（含半张脸与光环）
    let dock_left_x = (wa.left as f64 - (win_w as f64) * 0.5 + vis_w * 0.04).round() as i32;
    let dock_right_x = (wa.right as f64 - (win_w as f64) * 0.5 - vis_w * 0.04).round() as i32;
    (
        min_x.min(dock_left_x),
        max_x.max(dock_right_x),
        min_y,
        max_y,
    )
}

pub type SharedSystem = Arc<Mutex<SystemSnapshot>>;
pub type SharedInteraction = Arc<Mutex<InteractionState>>;

#[cfg(windows)]
pub fn get_primary_work_area() -> WorkArea {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::UI::WindowsAndMessaging::{SystemParametersInfoW, SPI_GETWORKAREA};

    let mut rect = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    let ok = unsafe {
        SystemParametersInfoW(
            SPI_GETWORKAREA,
            0,
            &mut rect as *mut RECT as *mut core::ffi::c_void,
            0,
        )
    };
    if ok != 0 && rect.right > rect.left && rect.bottom > rect.top {
        WorkArea {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
        }
    } else {
        WorkArea::default()
    }
}

#[cfg(not(windows))]
pub fn get_primary_work_area() -> WorkArea {
    WorkArea::default()
}

/// 多显示器适配：按物理屏幕坐标查询所在显示器的工作区（支持副屏拖放、副屏任务栏与副屏左右边缘藏半身）
#[cfg(windows)]
pub fn get_work_area_for_point(x: i32, y: i32) -> WorkArea {
    use windows_sys::Win32::Foundation::{POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };

    let pt = POINT { x, y };
    let mon = unsafe { MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST) };
    if !mon.is_null() {
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            rcMonitor: RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
            rcWork: RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
            dwFlags: 0,
        };
        if unsafe { GetMonitorInfoW(mon, &mut mi) } != 0
            && mi.rcWork.right > mi.rcWork.left
            && mi.rcWork.bottom > mi.rcWork.top
        {
            return WorkArea {
                left: mi.rcWork.left,
                top: mi.rcWork.top,
                right: mi.rcWork.right,
                bottom: mi.rcWork.bottom,
            };
        }
    }
    get_primary_work_area()
}

#[cfg(not(windows))]
pub fn get_work_area_for_point(_x: i32, _y: i32) -> WorkArea {
    WorkArea::default()
}

/// 多显示器适配：查询指定窗口当前所在显示器的工作区（副屏/不同分辨率自动对齐）
#[cfg(windows)]
pub fn get_work_area_for_window(win: &tauri::WebviewWindow) -> WorkArea {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };

    if let Ok(hwnd) = win.hwnd() {
        let mon = unsafe { MonitorFromWindow(hwnd.0 as _, MONITOR_DEFAULTTONEAREST) };
        if !mon.is_null() {
            let mut mi = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                rcMonitor: RECT {
                    left: 0,
                    top: 0,
                    right: 0,
                    bottom: 0,
                },
                rcWork: RECT {
                    left: 0,
                    top: 0,
                    right: 0,
                    bottom: 0,
                },
                dwFlags: 0,
            };
            if unsafe { GetMonitorInfoW(mon, &mut mi) } != 0
                && mi.rcWork.right > mi.rcWork.left
                && mi.rcWork.bottom > mi.rcWork.top
            {
                return WorkArea {
                    left: mi.rcWork.left,
                    top: mi.rcWork.top,
                    right: mi.rcWork.right,
                    bottom: mi.rcWork.bottom,
                };
            }
        }
    }
    get_primary_work_area()
}

#[cfg(not(windows))]
pub fn get_work_area_for_window(_win: &tauri::WebviewWindow) -> WorkArea {
    WorkArea::default()
}

#[cfg(windows)]
pub fn send_window_to_bottom_no_activate(win: &tauri::WebviewWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_BOTTOM, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    };
    if let Ok(hwnd) = win.hwnd() {
        unsafe {
            SetWindowPos(
                hwnd.0 as _,
                HWND_BOTTOM,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
}

#[cfg(not(windows))]
pub fn send_window_to_bottom_no_activate(_win: &tauri::WebviewWindow) {}

#[cfg(windows)]
pub fn move_window_no_activate(win: &tauri::WebviewWindow, x: i32, y: i32) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER,
    };
    if let Ok(hwnd) = win.hwnd() {
        unsafe {
            SetWindowPos(
                hwnd.0 as _,
                std::ptr::null_mut(),
                x,
                y,
                0,
                0,
                SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
            );
        }
    }
}

#[cfg(not(windows))]
pub fn move_window_no_activate(win: &tauri::WebviewWindow, x: i32, y: i32) {
    let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
}

#[cfg(windows)]
pub fn poll_cursor_pos() -> (i32, i32) {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;
    let mut pt = POINT { x: 0, y: 0 };
    if unsafe { GetCursorPos(&mut pt) } != 0 {
        (pt.x, pt.y)
    } else {
        (0, 0)
    }
}

#[cfg(not(windows))]
pub fn poll_cursor_pos() -> (i32, i32) {
    (0, 0)
}

#[cfg(windows)]
fn is_left_mouse_down() -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
    (unsafe { GetAsyncKeyState(VK_LBUTTON as i32) } as u16 & 0x8000) != 0
}

#[cfg(not(windows))]
fn is_left_mouse_down() -> bool {
    false
}

#[cfg(windows)]
fn poll_idle_secs() -> f64 {
    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

    let mut lii = LASTINPUTINFO {
        cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    if unsafe { GetLastInputInfo(&mut lii) } != 0 {
        let now = unsafe { GetTickCount() };
        let elapsed_ms = now.wrapping_sub(lii.dwTime);
        (elapsed_ms as f64) / 1000.0
    } else {
        0.0
    }
}

#[cfg(windows)]
fn poll_fullscreen_and_app(self_hwnd: isize) -> (bool, bool, String) {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetForegroundWindow, GetWindowRect, GetWindowTextW,
    };

    let fg = unsafe { GetForegroundWindow() };
    if fg.is_null() || (fg as isize) == self_hwnd {
        return (false, false, String::new());
    }

    let mut cls_buf = [0u16; 64];
    let cls_len = unsafe { GetClassNameW(fg, cls_buf.as_mut_ptr(), cls_buf.len() as i32) };
    let cls_name = if cls_len > 0 {
        String::from_utf16_lossy(&cls_buf[..cls_len as usize])
    } else {
        String::new()
    };

    if matches!(
        cls_name.as_str(),
        "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
    ) {
        return (false, false, "Desktop".to_string());
    }

    let mut rect = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    let mut is_any_fs = false;
    let mut is_same_mon_fs = false;
    if unsafe { GetWindowRect(fg, &mut rect) } != 0 {
        let fg_mon = unsafe { MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST) };
        if !fg_mon.is_null() {
            let mut mi = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                rcMonitor: RECT {
                    left: 0,
                    top: 0,
                    right: 0,
                    bottom: 0,
                },
                rcWork: RECT {
                    left: 0,
                    top: 0,
                    right: 0,
                    bottom: 0,
                },
                dwFlags: 0,
            };
            if unsafe { GetMonitorInfoW(fg_mon, &mut mi) } != 0 {
                let m = mi.rcMonitor;
                let covers_mon = rect.left <= m.left + 2
                    && rect.top <= m.top + 2
                    && rect.right >= m.right - 2
                    && rect.bottom >= m.bottom - 2;
                let w = rect.right - rect.left;
                let h = rect.bottom - rect.top;
                if covers_mon && w >= 640 && h >= 480 {
                    is_any_fs = true;
                    if self_hwnd != 0 {
                        let self_mon =
                            unsafe { MonitorFromWindow(self_hwnd as _, MONITOR_DEFAULTTONEAREST) };
                        is_same_mon_fs = self_mon.is_null() || self_mon == fg_mon;
                    } else {
                        is_same_mon_fs = true;
                    }
                }
            }
        }
    }

    let mut title_buf = [0u16; 128];
    let t_len = unsafe { GetWindowTextW(fg, title_buf.as_mut_ptr(), title_buf.len() as i32) };
    let raw_title = if t_len > 0 {
        String::from_utf16_lossy(&title_buf[..t_len as usize]).to_lowercase()
    } else {
        String::new()
    };
    let app_summary = if raw_title.contains("visual studio code") || raw_title.contains("antigravity")
    {
        "编辑器"
    } else if raw_title.contains("chrome")
        || raw_title.contains("edge")
        || raw_title.contains("firefox")
    {
        "浏览器"
    } else if raw_title.contains("powershell")
        || raw_title.contains("terminal")
        || raw_title.contains("cmd")
    {
        "终端"
    } else if raw_title.contains("qq") || raw_title.contains("wechat") || raw_title.contains("微信") {
        "聊天软件"
    } else if is_any_fs {
        "全屏应用"
    } else {
        "桌面应用"
    };

    (is_same_mon_fs, is_any_fs, app_summary.to_string())
}

/// 仅统计打字节奏的时间戳，严禁记录任何键码或按键内容！
#[cfg(windows)]
fn sample_typing_rhythm(prev_down: &mut [bool; 256], key_times: &mut VecDeque<Instant>) -> (u32, u32) {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;

    const RANGES: &[(usize, usize)] = &[
        (0x08, 0x09),
        (0x0D, 0x0D),
        (0x20, 0x20),
        (0x30, 0x39),
        (0x41, 0x5A),
        (0xBA, 0xC0),
        (0xDB, 0xDF),
    ];

    let now = Instant::now();
    for &(start, end) in RANGES {
        for vk in start..=end {
            let down = (unsafe { GetAsyncKeyState(vk as i32) } as u16 & 0x8000) != 0;
            if down && !prev_down[vk] {
                key_times.push_back(now);
            }
            prev_down[vk] = down;
        }
    }

    let cutoff_1_2 = Duration::from_millis(1200);
    while let Some(&front) = key_times.front() {
        if now.duration_since(front) > cutoff_1_2 {
            key_times.pop_front();
        } else {
            break;
        }
    }

    let keys_1_2s = key_times.len() as u32;
    let cutoff_1_0 = Duration::from_millis(1000);
    let keys_1s = key_times
        .iter()
        .filter(|&&t| now.duration_since(t) <= cutoff_1_0)
        .count() as u32;

    (keys_1_2s, keys_1s)
}

fn should_hit_window(
    mx: i32,
    my: i32,
    win_x: i32,
    win_y: i32,
    win_w: i32,
    win_h: i32,
    scale_factor: f64,
    is_fullscreen: bool,
    inter: &InteractionState,
) -> bool {
    if inter.dragging || inter.native_drag.active {
        return true;
    }
    // 全程屏蔽鼠标 或 全屏时自动屏蔽鼠标：强制整窗穿透（绝不误触游戏/底层窗口）
    if inter.always_click_through || (inter.fullscreen_click_through && is_fullscreen) {
        return false;
    }
    if !inter.click_through_enabled {
        return true;
    }

    if mx < win_x || mx >= win_x + win_w || my < win_y || my >= win_y + win_h {
        return false;
    }

    let lx = (mx - win_x) as f64 / scale_factor;
    let ly = (my - win_y) as f64 / scale_factor;
    let logical_w = win_w as f64 / scale_factor;
    let logical_h = win_h as f64 / scale_factor;
    let cx = logical_w * 0.5;
    let eff = inter.scale * BASE_SPRITE_RATIO;

    if inter.form == "mini" {
        let half_w = (76.0 * eff).max(46.0);
        let top_y = logical_h - 148.0 * eff;
        let bot_y = logical_h - 1.0;
        (lx - cx).abs() <= half_w && ly >= top_y && ly <= bot_y
    } else {
        let half_w = (86.0 * eff).max(54.0);
        let top_y = logical_h - 214.0 * eff;
        let bot_y = logical_h - 4.0;
        (lx - cx).abs() <= half_w && ly >= top_y && ly <= bot_y
    }
}

pub fn spawn_monitor_thread(
    app: AppHandle,
    system: SharedSystem,
    interaction: SharedInteraction,
) {
    std::thread::spawn(move || {
        #[cfg(windows)]
        let mut prev_down = [false; 256];
        #[cfg(windows)]
        let mut key_times: VecDeque<Instant> = VecDeque::with_capacity(64);

        let mut last_ignored: Option<bool> = None;
        let mut last_slow_poll = Instant::now() - Duration::from_secs(1);
        let mut cached_is_fullscreen = false;
        let mut hidden_for_fullscreen = false;
        let mut last_desktop_bottom_ts = Instant::now() - Duration::from_secs(1);
        let mut last_scale_factor: Option<f64> = None;

        loop {
            let (mx, my) = poll_cursor_pos();

            // 检查是否处于 240Hz 原生零延迟锁手拖拽模式
            let drag_snapshot = interaction
                .lock()
                .map(|g| {
                    (
                        g.native_drag.active,
                        g.native_drag.anchor_x,
                        g.native_drag.anchor_y,
                        g.native_drag.last_mx,
                        g.native_drag.last_tick_emit,
                        g.form.clone(),
                        g.scale,
                    )
                })
                .unwrap_or((false, 0, 0, 0, Instant::now(), "full".to_string(), 1.0));

            if drag_snapshot.0 {
                let (_, anchor_x, anchor_y, last_mx, last_tick_emit, form_name, pet_scale) =
                    drag_snapshot;
                if let Some(win) = app.get_webview_window("main") {
                    // 多显示器跨屏自由拖放：按当前鼠标所在显示器动态获取对应工作区
                    let wa = get_work_area_for_point(mx, my);
                    let sz = win.outer_size().ok();
                    let win_w = sz.map(|s| s.width as i32).unwrap_or(BASE_WIN_W as i32);
                    let win_h = sz.map(|s| s.height as i32).unwrap_or(BASE_WIN_H as i32);
                    let sf = win.scale_factor().unwrap_or(1.0);

                    let (min_x, max_x, min_y, max_y) =
                        drag_window_bounds(wa, win_w, win_h, sf, &form_name, pet_scale);

                    let nx = (mx - anchor_x).clamp(min_x, max_x);
                    let ny = (my - anchor_y).clamp(min_y, max_y);

                    // 记录最近 120ms 拖动轨迹用于松手抛射速度采样
                    let now = Instant::now();
                    if let Ok(mut inter) = interaction.lock() {
                        inter.native_drag.history.push_back((now, mx, my));
                        while let Some(&(ts, _, _)) = inter.native_drag.history.front() {
                            if now.duration_since(ts) > Duration::from_millis(120) {
                                inter.native_drag.history.pop_front();
                            } else {
                                break;
                            }
                        }
                    }

                    move_window_no_activate(&win, nx, ny);

                    if let Ok(mut guard) = system.lock() {
                        guard.mouse_x = mx;
                        guard.mouse_y = my;
                        guard.win_x = nx;
                        guard.win_y = ny;
                        guard.win_w = win_w;
                        guard.win_h = win_h;
                        guard.scale_factor = sf;
                        guard.work_area = wa;
                    }

                    if !is_left_mouse_down() {
                        // 计算松手瞬间平滑抛出初速度：
                        // 1) 要求采样时长 >= 35ms 且窗口净位移 >= 28px，杜绝短拖/手抖被极小 dt 放大爆速；
                        // 2) 检查最后 45ms 是否已停稳（位移 < 8px），且样本不足时不绕过停稳检测；
                        // 3) 结合全窗口(<=120ms)与末段窗口(~45ms)保守合成：刹停不误抛、末帧抖动不飙升。
                        let (release_vx, release_vy) = interaction
                            .lock()
                            .map(|mut inter| {
                                let hist = &inter.native_drag.history;
                                let sf_norm = sf.max(0.75);
                                let mut rvx = 0.0_f64;
                                let mut rvy = 0.0_f64;
                                if let Some(&(t_old, ox, oy)) = hist.front() {
                                    let dt_full = now.duration_since(t_old).as_secs_f64();
                                    let dx_full = (mx - ox) as f64;
                                    let dy_full = (my - oy) as f64;
                                    let span_dist = dx_full.hypot(dy_full);

                                    // 查距今 >= 45ms 的最近样本；若总时长在 35..45ms 之间，回退最早真实样本
                                    let tail_sample = hist
                                        .iter()
                                        .rev()
                                        .find(|&&(t, _, _)| {
                                            now.duration_since(t) >= Duration::from_millis(45)
                                        })
                                        .copied()
                                        .unwrap_or((t_old, ox, oy));
                                    let dt_tail = now.duration_since(tail_sample.0).as_secs_f64();
                                    let dx_tail = (mx - tail_sample.1) as f64;
                                    let dy_tail = (my - tail_sample.2) as f64;
                                    let tail_dist = dx_tail.hypot(dy_tail);

                                    if dt_full >= 0.035
                                        && dt_tail >= 0.020
                                        && span_dist >= 28.0 * sf_norm
                                        && tail_dist >= 8.0 * sf_norm
                                    {
                                        let full_vx = dx_full / dt_full;
                                        let full_vy = dy_full / dt_full;
                                        let tail_vx = dx_tail / dt_tail;
                                        let tail_vy = dy_tail / dt_tail;
                                        let full_spd = full_vx.hypot(full_vy);
                                        let tail_spd = tail_vx.hypot(tail_vy);
                                        let max_v = 3600.0 * sf_norm;
                                        let dot = full_vx * tail_vx + full_vy * tail_vy;

                                        let spd = if dot > 0.0 {
                                            full_spd.min(tail_spd).min(max_v)
                                        } else if tail_dist >= 35.0 * sf_norm {
                                            // 蓄力反手快速甩出时保留末段趋势并适度衰减，轻折返微调则直接归零
                                            (tail_spd * 0.65).min(max_v)
                                        } else {
                                            0.0
                                        };

                                        if spd > 0.0 && tail_spd > 0.0 {
                                            rvx = (tail_vx / tail_spd) * spd;
                                            rvy = (tail_vy / tail_spd) * spd;
                                        }
                                    }
                                }
                                inter.dragging = false;
                                inter.native_drag.active = false;
                                inter.native_drag.history.clear();
                                (rvx, rvy)
                            })
                            .unwrap_or((0.0, 0.0));

                        let _ = app.emit(
                            "pet-drag-ended",
                            DragEndedPayload {
                                x: nx,
                                y: ny,
                                release_vx,
                                release_vy,
                                work_area: wa,
                            },
                        );
                    } else if last_tick_emit.elapsed() >= Duration::from_millis(16) {
                        let vx = (mx - last_mx) as f64;
                        if let Ok(mut inter) = interaction.lock() {
                            inter.native_drag.last_mx = mx;
                            inter.native_drag.last_tick_emit = Instant::now();
                        }
                        let _ = app.emit("pet-drag-tick", DragTickPayload { x: nx, y: ny, vx });
                    }
                }
                std::thread::sleep(Duration::from_millis(4));
                continue;
            }

            // 全屏隐藏期间彻底跳过键盘扫描（0 次 GetAsyncKeyState，防反作弊关注且 0 额外开销）
            #[cfg(windows)]
            let (keys_1_2s, keys_1s) = if hidden_for_fullscreen {
                key_times.clear();
                (0, 0)
            } else {
                sample_typing_rhythm(&mut prev_down, &mut key_times)
            };
            #[cfg(not(windows))]
            let (keys_1_2s, keys_1s) = (0, 0);

            let typing_level = if keys_1s > 10 {
                "dizzy"
            } else if keys_1_2s >= 4 {
                "active"
            } else {
                "none"
            };

            let mut win_x = 0;
            let mut win_y = 0;
            let mut win_w = BASE_WIN_W as i32;
            let mut win_h = BASE_WIN_H as i32;
            let mut scale_factor = 1.0;
            let mut self_hwnd: isize = 0;
            let mut cursor_ignored = last_ignored.unwrap_or(false);

            let inter_snapshot = interaction.lock().map(|g| g.clone()).unwrap_or_default();

            if let Some(win) = app.get_webview_window("main") {
                #[cfg(windows)]
                if let Ok(h) = win.hwnd() {
                    self_hwnd = h.0 as isize;
                }
                if let Ok(pos) = win.outer_position() {
                    win_x = pos.x;
                    win_y = pos.y;
                }
                if let Ok(sz) = win.outer_size() {
                    win_w = sz.width as i32;
                    win_h = sz.height as i32;
                }
                scale_factor = win.scale_factor().unwrap_or(1.0);
                // 运行中热切 DPI / 跨不同缩放比副屏自适配：自动按新 DPI 同步主窗尺寸并通知前端重算画布与气泡锚点
                if let Some(prev_sf) = last_scale_factor {
                    if (scale_factor - prev_sf).abs() > 0.02 {
                        let w = (BASE_WIN_W * inter_snapshot.scale).round().clamp(288.0, 600.0);
                        let h = (BASE_WIN_H * inter_snapshot.scale).round().clamp(244.0, 490.0);
                        let _ = win.set_size(tauri::LogicalSize::new(w, h));
                        let _ = app.emit("pet-dpi-changed", scale_factor);
                    }
                }
                last_scale_factor = Some(scale_factor);

                let hit = should_hit_window(
                    mx,
                    my,
                    win_x,
                    win_y,
                    win_w,
                    win_h,
                    scale_factor,
                    cached_is_fullscreen,
                    &inter_snapshot,
                );
                let want_ignore = !hit;
                if last_ignored != Some(want_ignore) {
                    if win.set_ignore_cursor_events(want_ignore).is_ok() {
                        last_ignored = Some(want_ignore);
                        cursor_ignored = want_ignore;
                    }
                }
            }

            let slow_data = if last_slow_poll.elapsed() >= Duration::from_millis(200) {
                last_slow_poll = Instant::now();
                #[cfg(windows)]
                let idle = poll_idle_secs();
                #[cfg(not(windows))]
                let idle = 0.0;

                #[cfg(windows)]
                let (fs_same, fs_any, fg_app) = poll_fullscreen_and_app(self_hwnd);
                #[cfg(not(windows))]
                let (fs_same, fs_any, fg_app) = (false, false, String::new());

                cached_is_fullscreen = fs_same;

                // 仅在桌面显示模式（防同屏全屏游戏干扰 & 防影响插帧，绝不误伤副屏桌宠）：
                // 1) 同屏检测到全屏/无边框全屏应用时直接 hide 主窗口并通知前端暂停渲染，从 DWM 合成层彻底撤出
                // 2) 非全屏时取消置顶并轻柔贴底（桌面层），仅在露出桌面时可见，绝不浮在应用窗口上方
                if let Some(win) = app.get_webview_window("main") {
                    if inter_snapshot.desktop_only && fs_same {
                        if !hidden_for_fullscreen {
                            let _ = win.hide();
                            hidden_for_fullscreen = true;
                            let _ = app.emit("pet-fullscreen-hidden", true);
                        }
                    } else {
                        if hidden_for_fullscreen {
                            let _ = win.show();
                            if inter_snapshot.desktop_only {
                                send_window_to_bottom_no_activate(&win);
                            }
                            hidden_for_fullscreen = false;
                            let _ = app.emit("pet-fullscreen-hidden", false);
                        } else if inter_snapshot.desktop_only
                            && !inter_snapshot.dragging
                            && !inter_snapshot.native_drag.active
                            && fg_app != "Desktop"
                            && !fg_app.is_empty()
                            && last_desktop_bottom_ts.elapsed() >= Duration::from_millis(600)
                        {
                            send_window_to_bottom_no_activate(&win);
                            last_desktop_bottom_ts = Instant::now();
                        }
                    }
                }

                let wa = app
                    .get_webview_window("main")
                    .map(|w| get_work_area_for_window(&w))
                    .unwrap_or_else(get_primary_work_area);
                Some((idle, fs_same, fs_any, fg_app, wa))
            } else {
                None
            };

            if let Ok(mut guard) = system.lock() {
                guard.mouse_x = mx;
                guard.mouse_y = my;
                guard.keys_1_2s = keys_1_2s;
                guard.keys_1s = keys_1s;
                guard.typing_level = typing_level.to_string();
                guard.cursor_ignored = cursor_ignored;
                guard.win_x = win_x;
                guard.win_y = win_y;
                guard.win_w = win_w;
                guard.win_h = win_h;
                guard.scale_factor = scale_factor;
                if let Some((idle, fs_same, fs_any, fg_app, wa)) = slow_data {
                    guard.idle_secs = idle;
                    guard.is_fullscreen = fs_same;
                    guard.any_fullscreen = fs_any;
                    guard.foreground_app = fg_app;
                    guard.work_area = wa;
                }
            }

            std::thread::sleep(Duration::from_millis(if hidden_for_fullscreen {
                60
            } else {
                16
            }));
        }
    });
}
