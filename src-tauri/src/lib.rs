mod autostart;
mod config;
#[cfg(feature = "agy-bridge")]
mod ls_client;
#[cfg(feature = "agy-bridge")]
mod server;
mod shared;
mod sound;
mod voice_llm;
mod win_monitor;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use autostart::sync_autostart_registry;
use config::{load_settings, save_settings, PetSettings};
#[cfg(feature = "agy-bridge")]
use ls_client::{
    dispatch_task_to_antigravity, display_model_name, probe_ls_reachable, resolve_model_id,
    LsBridgeState, SharedLsBridge,
};
#[cfg(feature = "agy-bridge")]
use server::{LinkState, SharedLink};
#[cfg(feature = "agy-bridge")]
use shared::ReactPayload;
use shared::{ActionPayload, RuntimeMetrics, SharedMetrics, SharedSettings};
#[cfg(feature = "agy-bridge")]
use voice_llm::spawn_agent_react_speech;
use voice_llm::{
    spawn_interaction_speech, InteractionSpeechRequest, M3HealthSnapshot, PublicAiTtsConfig,
    SaveAiTtsConfigRequest, SharedSpeech, SpeechEngine,
};
#[cfg(feature = "agy-bridge")]
use tauri::DragDropEvent;
use tauri::{
    image::Image,
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::TrayIconBuilder,
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, State, WindowEvent,
    Wry,
};
use win_monitor::{
    get_primary_work_area, get_work_area_for_point, get_work_area_for_window,
    move_window_no_activate, poll_cursor_pos, InteractionState, SharedInteraction, SharedSystem,
    SystemSnapshot, BASE_WIN_H, BASE_WIN_W,
};

struct TrayChecks {
    edge_dock_outing: CheckMenuItem<Wry>,
    desktop_only: CheckMenuItem<Wry>,
    fullscreen_click_through: CheckMenuItem<Wry>,
    always_click_through: CheckMenuItem<Wry>,
    form_lock: CheckMenuItem<Wry>,
    auto_patrol: CheckMenuItem<Wry>,
    throw_bounce_enabled: CheckMenuItem<Wry>,
    voice_enabled: CheckMenuItem<Wry>,
    sound_enabled: CheckMenuItem<Wry>,
    auto_start: CheckMenuItem<Wry>,
    scales: Vec<(f64, CheckMenuItem<Wry>)>,
    lifts: Vec<(f64, CheckMenuItem<Wry>)>,
}

impl TrayChecks {
    fn sync(&self, cfg: &PetSettings) {
        let _ = self.edge_dock_outing.set_checked(cfg.edge_dock_outing);
        let _ = self.desktop_only.set_checked(cfg.desktop_only);
        let _ = self
            .fullscreen_click_through
            .set_checked(cfg.fullscreen_click_through);
        let _ = self.always_click_through.set_checked(cfg.always_click_through);
        let _ = self.form_lock.set_checked(cfg.form_lock);
        let _ = self.auto_patrol.set_checked(cfg.auto_patrol);
        let _ = self.throw_bounce_enabled.set_checked(cfg.throw_bounce_enabled);
        let _ = self.voice_enabled.set_checked(cfg.voice_enabled);
        let _ = self.sound_enabled.set_checked(cfg.sound_enabled);
        let _ = self.auto_start.set_checked(cfg.auto_start);
        for (val, item) in &self.scales {
            let _ = item.set_checked((*val - cfg.scale).abs() < 0.04);
        }
        for (val, item) in &self.lifts {
            let _ = item.set_checked((*val - cfg.mini_lift_ratio).abs() < 0.04);
        }
    }
}

pub fn sync_tray_checks(app: &AppHandle, cfg: &PetSettings) {
    if let Some(st) = app.try_state::<AppState>() {
        if let Ok(guard) = st.tray_checks.lock() {
            if let Some(ref tc) = *guard {
                tc.sync(cfg);
            }
        }
    }
}

struct AppState {
    metrics: SharedMetrics,
    settings: SharedSettings,
    system: SharedSystem,
    interaction: SharedInteraction,
    #[cfg(feature = "agy-bridge")]
    link: SharedLink,
    #[cfg(feature = "agy-bridge")]
    ls_bridge: SharedLsBridge,
    speech: SharedSpeech,
    tray_checks: Arc<Mutex<Option<TrayChecks>>>,
    menu_pinned: Arc<AtomicBool>,
    /// 前端实测上报的 menu 窗口真实物理像素尺寸（彻底免疫 Windows 125%/150% DPI 缩放截断！）
    /// 设置窗物理尺寸缓存（None 表示尚未由前端回报，首次打开按收起态默认尺寸 × DPI 计算）
    menu_phys_size: Arc<Mutex<Option<(u32, u32)>>>,
    /// 拖文件/文本带词悬浮派活窗真实物理像素尺寸（None 时按当前屏幕 scale_factor 动态换算）
    #[cfg(feature = "agy-bridge")]
    drop_phys_size: Arc<Mutex<Option<(u32, u32)>>>,
    /// 拖放派活窗是否已完成首次默认定位（仅第一次拖入文件时出现在爱弥斯旁边，之后保留用户原地不动！）
    #[cfg(feature = "agy-bridge")]
    drop_has_positioned: Arc<AtomicBool>,
    /// 待投喂文件与初始文本缓存（杜绝窗口冷启/事件竞争导致的拖入文件丢失）
    #[cfg(feature = "agy-bridge")]
    pending_drop_files: Arc<Mutex<Vec<String>>>,
    #[cfg(feature = "agy-bridge")]
    pending_drop_text: Arc<Mutex<Option<String>>>,
}

const DEFAULT_MENU_WIN_W: f64 = 418.0;
const DEFAULT_MENU_WIN_H: f64 = 474.0;
#[cfg(feature = "agy-bridge")]
const DEFAULT_DROP_WIN_W: f64 = 446.0;
#[cfg(feature = "agy-bridge")]
const DEFAULT_DROP_WIN_H: f64 = 368.0;

/// 统一同步运行时交互状态（缩放、仅桌面显示、全屏屏蔽鼠标、全程屏蔽鼠标）
pub fn sync_interaction_from_settings(interaction: &SharedInteraction, cfg: &PetSettings) {
    if let Ok(mut inter) = interaction.lock() {
        inter.scale = cfg.scale;
        inter.desktop_only = cfg.desktop_only;
        inter.fullscreen_click_through = cfg.fullscreen_click_through;
        inter.always_click_through = cfg.always_click_through;
    }
}

/// 仅缩放主桌宠窗口（宽度预留 1.5x 官方声痕完整翼展空间）；独立设置窗绝不随桌宠缩放！
pub fn apply_window_settings(app: &AppHandle, cfg: &PetSettings) {
    if let Some(win) = app.get_webview_window("main") {
        let want_topmost = cfg.topmost && !cfg.desktop_only;
        let _ = win.set_always_on_top(want_topmost);
        if cfg.desktop_only {
            win_monitor::send_window_to_bottom_no_activate(&win);
        } else {
            // 若此前在全屏仅桌面模式下被隐藏，关闭该选项后立刻恢复主窗可见
            let _ = win.show();
            let _ = app.emit("pet-fullscreen-hidden", false);
        }
        let w = (BASE_WIN_W * cfg.scale).round().clamp(288.0, 600.0);
        let h = (BASE_WIN_H * cfg.scale).round().clamp(244.0, 490.0);

        // 保持水平中心与底部对齐（小爱贴任务栏时不因缩放悬空）
        let old_pos = win.outer_position().ok();
        let old_size = win.outer_size().ok();
        let sf = win.scale_factor().unwrap_or(1.0);
        let _ = win.set_size(LogicalSize::new(w, h));

        if let (Some(pos), Some(sz)) = (old_pos, old_size) {
            let new_pw = (w * sf).round() as i32;
            let new_ph = (h * sf).round() as i32;
            let wa = get_work_area_for_window(&win);
            let (min_x, max_x, min_y, max_y) = win_monitor::visible_window_bounds(
                wa,
                new_pw,
                new_ph,
                sf,
                &cfg.last_form,
                cfg.scale,
            );
            let old_cx = pos.x + (sz.width as i32) / 2;
            let old_bot = pos.y + (sz.height as i32);
            let nx = (old_cx - new_pw / 2).clamp(min_x, max_x);
            let ny = (old_bot - new_ph).clamp(min_y, max_y);
            move_window_no_activate(&win, nx, ny);
        }
    }
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> PetSettings {
    state.settings.lock().map(|g| g.clone()).unwrap_or_default()
}

#[tauri::command]
fn update_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    new_settings: PetSettings,
) -> PetSettings {
    let mut cfg = new_settings;
    cfg.sanitize();
    let prev_autostart = state
        .settings
        .lock()
        .map(|g| g.auto_start)
        .unwrap_or(false);
    if let Ok(mut guard) = state.settings.lock() {
        *guard = cfg.clone();
    }
    sync_interaction_from_settings(&state.interaction, &cfg);
    if cfg.auto_start != prev_autostart {
        sync_autostart_registry(cfg.auto_start);
    }
    save_settings(&cfg);
    apply_window_settings(&app, &cfg);
    sync_tray_checks(&app, &cfg);
    let _ = app.emit("pet-settings-updated", cfg.clone());
    cfg
}

#[tauri::command]
fn get_system_snapshot(state: State<'_, AppState>) -> SystemSnapshot {
    state.system.lock().map(|g| g.clone()).unwrap_or_default()
}

#[tauri::command]
fn get_edition() -> &'static str {
    #[cfg(feature = "agy-bridge")]
    {
        "agent"
    }
    #[cfg(not(feature = "agy-bridge"))]
    {
        "pure"
    }
}

#[tauri::command]
fn get_ai_tts_config(state: State<'_, AppState>) -> PublicAiTtsConfig {
    state.speech.get_public_config()
}

#[tauri::command]
fn save_ai_tts_config(
    state: State<'_, AppState>,
    req: SaveAiTtsConfigRequest,
) -> Result<PublicAiTtsConfig, String> {
    state.speech.update_public_config(req)
}

#[cfg(feature = "agy-bridge")]
#[tauri::command]
fn get_online_mode(state: State<'_, AppState>) -> String {
    state
        .link
        .lock()
        .map(|l| l.mode_and_age().0.to_string())
        .unwrap_or_else(|_| "standalone".to_string())
}

#[cfg(not(feature = "agy-bridge"))]
#[tauri::command]
fn get_online_mode() -> String {
    "standalone".to_string()
}

#[tauri::command]
fn get_runtime_snapshot(state: State<'_, AppState>) -> RuntimeMetrics {
    state.metrics.lock().map(|g| g.clone()).unwrap_or_default()
}

#[tauri::command]
fn move_window_xy(app: AppHandle, x: i32, y: i32) {
    if let Some(win) = app.get_webview_window("main") {
        move_window_no_activate(&win, x, y);
    }
}

/// 启动 240Hz Win32 原生锁手拖拽：零延迟 1:1 粘手跟随
#[tauri::command]
fn begin_native_drag(
    app: AppHandle,
    state: State<'_, AppState>,
    anchor_x: Option<i32>,
    anchor_y: Option<i32>,
) {
    if let Some(win) = app.get_webview_window("main") {
        let (mx, my) = poll_cursor_pos();
        let pos = win
            .outer_position()
            .map(|p| (p.x, p.y))
            .unwrap_or((mx, my));
        let off_x = anchor_x.unwrap_or(mx - pos.0);
        let off_y = anchor_y.unwrap_or(my - pos.1);

        if let Ok(mut inter) = state.interaction.lock() {
            inter.dragging = true;
            inter.native_drag.active = true;
            inter.native_drag.anchor_x = off_x;
            inter.native_drag.anchor_y = off_y;
            inter.native_drag.last_mx = mx;
            inter.native_drag.last_tick_emit = Instant::now();
            inter.native_drag.history.clear();
            inter.native_drag.history.push_back((Instant::now(), mx, my));
        }
    }
}

fn position_menu_safely_phys(app: &AppHandle, menu_win: &tauri::WebviewWindow, phys_w: u32, phys_h: u32) {
    let main_win = app.get_webview_window("main");
    let wa = main_win
        .as_ref()
        .map(get_work_area_for_window)
        .unwrap_or_else(|| get_work_area_for_window(menu_win));
    let sf = main_win
        .as_ref()
        .and_then(|w| w.scale_factor().ok())
        .or_else(|| menu_win.scale_factor().ok())
        .unwrap_or(1.0);
    let mw = phys_w as i32;
    let mh = phys_h as i32;

    let safe_top = wa.top + (6.0 * sf).round() as i32;
    let safe_bottom = (10.0 * sf).round() as i32;
    let max_y = (wa.bottom - mh - safe_bottom).max(safe_top);

    let (anchor_x, anchor_y, anchor_w, anchor_h) = main_win
        .and_then(|w| Some((w.outer_position().ok()?, w.outer_size().ok()?)))
        .map(|(p, s)| (p.x, p.y, s.width as i32, s.height as i32))
        .unwrap_or((wa.right - 384, wa.bottom - 312, 384, 312));

    // 按角色真实中心与可见半宽贴身弹出设置面板（不受主窗为 1.5x 声痕预留透明留白的影响）
    let pet_cx = anchor_x + anchor_w / 2;
    let pet_half_w = ((anchor_w as f64) * 0.21).round() as i32;
    let gap = (8.0 * sf).round() as i32;
    let try_left = pet_cx - pet_half_w - mw - gap;
    let x = if try_left >= wa.left {
        try_left
    } else {
        (pet_cx + pet_half_w + gap).min(wa.right - mw)
    }
    .clamp(wa.left, (wa.right - mw).max(wa.left));

    let try_y = anchor_y + anchor_h - mh;
    let y = try_y.clamp(safe_top, max_y);

    let _ = menu_win.set_position(PhysicalPosition::new(x, y));
}

/// 前端按真实 DOM 尺寸与 browser devicePixelRatio 计算物理像素，直接设定 PhysicalSize，
/// 彻底根治 Windows 125%/150% DPI 下隐藏窗口 LogicalSize 换算偏差导致的右侧/底部 20% 裁切！
#[tauri::command]
fn fit_menu_window_size(
    app: AppHandle,
    state: State<'_, AppState>,
    css_width: f64,
    css_height: f64,
    dpr: f64,
    reposition: bool,
) {
    let Some(menu_win) = app.get_webview_window("menu") else {
        return;
    };
    let wa = get_work_area_for_window(&menu_win);
    let win_sf = menu_win.scale_factor().unwrap_or(1.0);
    let eff_dpr = dpr.max(win_sf).clamp(1.0, 4.0);

    let max_pw = ((wa.right - wa.left) - 16).max(360) as u32;
    let max_ph = ((wa.bottom - wa.top) - 16).max(260) as u32;

    let min_pw = (340.0 * win_sf).ceil() as u32;
    let min_ph = (240.0 * win_sf).ceil() as u32;
    let pw = ((css_width * eff_dpr).ceil() as u32).clamp(min_pw, max_pw);
    let ph = ((css_height * eff_dpr).ceil() as u32).clamp(min_ph, max_ph);

    if let Ok(mut guard) = state.menu_phys_size.lock() {
        *guard = Some((pw, ph));
    }
    let _ = menu_win.set_size(PhysicalSize::new(pw, ph));
    if reposition {
        position_menu_safely_phys(&app, &menu_win, pw, ph);
    } else {
        clamp_window_in_work_area_phys(&menu_win, pw, ph);
    }
}

#[tauri::command]
fn open_menu_window(app: AppHandle, state: State<'_, AppState>) {
    let Some(menu_win) = app.get_webview_window("menu") else {
        return;
    };
    let sf = menu_win.scale_factor().unwrap_or(1.0);
    let (pw, ph) = state
        .menu_phys_size
        .lock()
        .ok()
        .and_then(|g| *g)
        .unwrap_or((
            (DEFAULT_MENU_WIN_W * sf).ceil() as u32,
            (DEFAULT_MENU_WIN_H * sf).ceil() as u32,
        ));

    let _ = menu_win.set_size(PhysicalSize::new(pw, ph));
    // 右键弹出瞬间仅计算一次相对桌宠位置，后续展开/刷新不再跟随移动中的桌宠
    position_menu_safely_phys(&app, &menu_win, pw, ph);
    let _ = menu_win.show();
    let _ = menu_win.set_focus();

    if let Ok(mut inter) = state.interaction.lock() {
        inter.menu_open = true;
    }
    let _ = app.emit("menu-opened", ());
}

#[tauri::command]
fn set_menu_pinned(state: State<'_, AppState>, pinned: bool) -> bool {
    state.menu_pinned.store(pinned, Ordering::Relaxed);
    pinned
}

#[tauri::command]
fn get_menu_pinned(state: State<'_, AppState>) -> bool {
    state.menu_pinned.load(Ordering::Relaxed)
}

#[tauri::command]
fn close_menu_window(app: AppHandle, state: State<'_, AppState>) {
    state.menu_pinned.store(false, Ordering::Relaxed);
    if let Some(menu_win) = app.get_webview_window("menu") {
        let _ = menu_win.hide();
    }
    if let Ok(mut inter) = state.interaction.lock() {
        inter.menu_open = false;
    }
    let _ = app.emit("menu-hidden", ());
}

/// 仅在窗口原地超出屏幕工作区边界时做最小安全收边，绝不强行挪回爱弥斯身旁
fn clamp_window_in_work_area_phys(win: &tauri::WebviewWindow, phys_w: u32, phys_h: u32) {
    let Ok(pos) = win.outer_position() else {
        return;
    };
    let wa = get_work_area_for_window(win);
    let sf = win.scale_factor().unwrap_or(1.0);
    let pad = (6.0 * sf).round() as i32;
    let mw = phys_w as i32;
    let mh = phys_h as i32;
    let max_x = (wa.right - mw - pad).max(wa.left + pad);
    let max_y = (wa.bottom - mh - pad).max(wa.top + pad);
    let nx = pos.x.clamp(wa.left + pad, max_x);
    let ny = pos.y.clamp(wa.top + pad, max_y);
    if nx != pos.x || ny != pos.y {
        let _ = win.set_position(PhysicalPosition::new(nx, ny));
    }
}

#[cfg(feature = "agy-bridge")]
pub fn show_drop_window_internal(app: &AppHandle, files: Vec<String>, initial_text: Option<String>) {
    let Some(drop_win) = app.get_webview_window("drop") else {
        return;
    };

    let mut merged_files = files.clone();
    let mut merged_text = initial_text.clone();
    let mut should_default_position = true;
    if let Some(st) = app.try_state::<AppState>() {
        if let Ok(mut cached) = st.pending_drop_files.lock() {
            for f in &files {
                let t = f.trim();
                if !t.is_empty() && !cached.iter().any(|x| x == t) {
                    cached.push(t.to_string());
                }
            }
            merged_files = cached.clone();
        }
        if let Ok(mut t_guard) = st.pending_drop_text.lock() {
            if let Some(ref txt) = initial_text {
                if !txt.trim().is_empty() {
                    *t_guard = Some(txt.clone());
                }
            }
            merged_text = t_guard.clone();
        }
        // 仅第一次弹出时默认放到爱弥斯旁边，之后始终留在用户拖放的原地不动！
        should_default_position = !st.drop_has_positioned.swap(true, Ordering::SeqCst);
    }

    let sf = drop_win.scale_factor().unwrap_or(1.0);
    let default_pw = (DEFAULT_DROP_WIN_W * sf).ceil() as u32;
    let default_ph = (DEFAULT_DROP_WIN_H * sf).ceil() as u32;
    let (pw, ph) = app
        .try_state::<AppState>()
        .and_then(|st| st.drop_phys_size.lock().ok().and_then(|g| *g))
        .map(|(w, h)| (w.max(default_pw), h.max(default_ph)))
        .unwrap_or((default_pw, default_ph));

    let _ = drop_win.set_size(PhysicalSize::new(pw, ph));
    if should_default_position {
        position_menu_safely_phys(app, &drop_win, pw, ph);
    } else {
        clamp_window_in_work_area_phys(&drop_win, pw, ph);
    }
    let _ = drop_win.show();
    let _ = drop_win.set_focus();
    let _ = app.emit(
        "drop-files-added",
        serde_json::json!({
            "files": merged_files,
            "initialText": merged_text,
        }),
    );
}

#[cfg(feature = "agy-bridge")]
#[tauri::command]
fn get_drop_state(state: State<'_, AppState>) -> serde_json::Value {
    let files = state
        .pending_drop_files
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();
    let initial_text = state
        .pending_drop_text
        .lock()
        .ok()
        .and_then(|g| g.clone());
    serde_json::json!({
        "files": files,
        "initialText": initial_text,
    })
}

#[cfg(feature = "agy-bridge")]
#[tauri::command]
fn sync_drop_files(
    state: State<'_, AppState>,
    files: Vec<String>,
    initial_text: Option<String>,
) {
    if let Ok(mut guard) = state.pending_drop_files.lock() {
        *guard = files;
    }
    if let Ok(mut guard) = state.pending_drop_text.lock() {
        *guard = initial_text;
    }
}

#[cfg(feature = "agy-bridge")]
#[tauri::command]
fn open_drop_window(app: AppHandle, files: Option<Vec<String>>, initial_text: Option<String>) {
    show_drop_window_internal(&app, files.unwrap_or_default(), initial_text);
}

#[cfg(feature = "agy-bridge")]
#[tauri::command]
fn close_drop_window(app: AppHandle) {
    if let Some(drop_win) = app.get_webview_window("drop") {
        let _ = drop_win.hide();
    }
}

#[cfg(feature = "agy-bridge")]
#[tauri::command]
fn fit_drop_window_size(
    app: AppHandle,
    state: State<'_, AppState>,
    css_width: f64,
    css_height: f64,
    dpr: f64,
    reposition: bool,
) {
    let Some(drop_win) = app.get_webview_window("drop") else {
        return;
    };
    let wa = get_work_area_for_window(&drop_win);
    let win_sf = drop_win.scale_factor().unwrap_or(1.0);
    let eff_dpr = dpr.max(win_sf).clamp(1.0, 4.0);
    let max_pw = ((wa.right - wa.left) - 16).max(380) as u32;
    let max_ph = ((wa.bottom - wa.top) - 16).max(280) as u32;
    let min_pw = (380.0 * win_sf).ceil() as u32;
    let min_ph = (260.0 * win_sf).ceil() as u32;
    let pw = ((css_width * eff_dpr).ceil() as u32).clamp(min_pw, max_pw);
    let ph = ((css_height * eff_dpr).ceil() as u32).clamp(min_ph, max_ph);
    if let Ok(mut guard) = state.drop_phys_size.lock() {
        *guard = Some((pw, ph));
    }
    let _ = drop_win.set_size(PhysicalSize::new(pw, ph));
    // 绝不强制移回爱弥斯处：仅当确实未首次定位且显式要求 reposition 时才定位，否则原地安全防出屏
    if reposition && !state.drop_has_positioned.load(Ordering::Relaxed) {
        state.drop_has_positioned.store(true, Ordering::Relaxed);
        position_menu_safely_phys(&app, &drop_win, pw, ph);
    } else {
        clamp_window_in_work_area_phys(&drop_win, pw, ph);
    }
}

#[cfg(feature = "agy-bridge")]
#[tauri::command]
async fn get_ls_bridge_status(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let (has_creds, ls_address) = state
        .ls_bridge
        .lock()
        .map(|mut b| {
            b.reload_from_disk_if_available();
            (b.is_connected(), b.ls_address.clone())
        })
        .unwrap_or((false, String::new()));

    let online_mode = state
        .link
        .lock()
        .map(|l| l.mode_and_age().0.to_string())
        .unwrap_or_else(|_| "standalone".to_string());

    if !has_creds {
        return Ok(serde_json::json!({
            "connected": false,
            "lsAddress": "",
            "onlineMode": online_mode,
            "reason": "no_credentials",
        }));
    }

    let reachable = probe_ls_reachable(&ls_address).await;
    Ok(serde_json::json!({
        "connected": reachable,
        "lsAddress": ls_address,
        "onlineMode": online_mode,
        "reason": if reachable { "ok" } else { "stale_port" },
    }))
}

#[cfg(feature = "agy-bridge")]
#[tauri::command]
async fn dispatch_to_antigravity(
    app: AppHandle,
    state: State<'_, AppState>,
    prompt: String,
    files: Vec<String>,
    model: Option<String>,
    title: Option<String>,
) -> Result<serde_json::Value, String> {
    let resolved_model = resolve_model_id(model.as_deref());
    let model_label = display_model_name(&resolved_model);
    let res = dispatch_task_to_antigravity(
        &state.ls_bridge,
        &prompt,
        &files,
        Some(&resolved_model),
        title.as_deref(),
        None,
    )
    .await?;

    if let Ok(mut f_guard) = state.pending_drop_files.lock() {
        f_guard.clear();
    }
    if let Ok(mut t_guard) = state.pending_drop_text.lock() {
        *t_guard = None;
    }

    spawn_agent_react_speech(
        app.clone(),
        state.settings.clone(),
        state.system.clone(),
        state.speech.clone(),
        ReactPayload {
            emotion: "开心".to_string(),
            text: format!("已交给{model_label}啦，马上处理✦"),
            animation: "auto".to_string(),
            badge: "background".to_string(),
            speak: false,
        },
    );
    Ok(res)
}

#[tauri::command]
fn trigger_pet_speech(
    app: AppHandle,
    state: State<'_, AppState>,
    req: InteractionSpeechRequest,
) {
    if let Ok(mut guard) = state.metrics.lock() {
        guard.last_llm_event = Some(req.event_name.clone());
        guard.last_llm_prompt_hint = Some(req.prompt_hint.clone());
    }
    spawn_interaction_speech(
        app,
        state.settings.clone(),
        state.system.clone(),
        state.speech.clone(),
        req,
    );
}

#[tauri::command]
fn get_m3_status(state: State<'_, AppState>) -> M3HealthSnapshot {
    let cfg = state.settings.lock().map(|g| g.clone()).unwrap_or_default();
    state.speech.health_snapshot(&cfg)
}

#[tauri::command]
fn cancel_pending_speech(state: State<'_, AppState>) {
    state.speech.cancel_pending();
}

#[tauri::command]
fn dispatch_pet_action(app: AppHandle, action: String, value: Option<String>) {
    let _ = app.emit("pet-action", ActionPayload { action, value });
}

#[tauri::command]
fn emit_llm_interaction_event(
    app: AppHandle,
    state: State<'_, AppState>,
    event_name: String,
    prompt_hint: String,
) {
    if let Ok(mut guard) = state.metrics.lock() {
        guard.last_llm_event = Some(event_name.clone());
        guard.last_llm_prompt_hint = Some(prompt_hint.clone());
    }
    // 预留给 M3 DeepSeek 非思考吐槽管线的统一桌面互动事件总线
    let _ = app.emit(
        "pet-llm-hint",
        serde_json::json!({
            "event": event_name,
            "promptHint": prompt_hint,
        }),
    );
}

#[tauri::command]
fn save_last_position(state: State<'_, AppState>, x: i32, y: i32, form: String) {
    if let Ok(mut guard) = state.settings.lock() {
        guard.last_x = Some(x);
        guard.last_y = Some(y);
        if matches!(form.as_str(), "full" | "mini") {
            guard.last_form = form;
        }
        save_settings(&guard);
    }
}

#[tauri::command]
fn set_interaction_flags(
    state: State<'_, AppState>,
    form: String,
    dragging: bool,
    bubble_visible: bool,
    scale: f64,
) {
    if let Ok(mut inter) = state.interaction.lock() {
        inter.form = form;
        if !inter.native_drag.active {
            inter.dragging = dragging;
        }
        inter.bubble_visible = bubble_visible;
        inter.scale = scale;
    }
}

#[tauri::command]
fn play_sfx(state: State<'_, AppState>, kind: String) -> bool {
    let cfg = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
    let any_fs = state
        .system
        .lock()
        .map(|s| s.any_fullscreen)
        .unwrap_or(false);
    if !cfg.sound_enabled || voice_llm::is_audio_silenced(&cfg, any_fs) {
        return false;
    }
    sound::play_builtin_sfx(&kind)
}

#[tauri::command]
fn report_runtime_state(
    state: State<'_, AppState>,
    loaded_sets: u32,
    loaded_frames: u32,
    failed_frames: u32,
    active_sprite: String,
    form: String,
    activity: String,
    badge: String,
    morphing: bool,
    fps: u32,
) {
    if let Ok(mut guard) = state.metrics.lock() {
        guard.loaded_sets = loaded_sets;
        guard.loaded_frames = loaded_frames;
        guard.failed_frames = failed_frames;
        guard.active_sprite = active_sprite;
        guard.form = form;
        guard.activity = activity;
        guard.badge = badge;
        guard.morphing = morphing;
        guard.fps = fps;
        guard.ui_ready = true;
    }
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    sound::stop_audio();
    app.exit(0);
}

fn position_window_initial(app: &tauri::App, cfg: &PetSettings) {
    if let Some(win) = app.get_webview_window("main") {
        // 多显示器适配：若上次停留在副屏，优先按上次坐标寻找所在屏幕（若该屏已拔除则自动落回最近有效屏）
        let wa = match (cfg.last_x, cfg.last_y) {
            (Some(lx), Some(ly)) => get_work_area_for_point(lx + 120, ly + 120),
            _ => get_primary_work_area(),
        };
        let sf = win.scale_factor().unwrap_or(1.0);
        let w_logical = (BASE_WIN_W * cfg.scale).round().clamp(288.0, 600.0);
        let h_logical = (BASE_WIN_H * cfg.scale).round().clamp(244.0, 490.0);
        let _ = win.set_size(LogicalSize::new(w_logical, h_logical));
        let _ = win.set_always_on_top(cfg.topmost && !cfg.desktop_only);
        if cfg.desktop_only {
            win_monitor::send_window_to_bottom_no_activate(&win);
        }

        let win_w = (w_logical * sf).round() as i32;
        let win_h = (h_logical * sf).round() as i32;
        let (min_x, max_x, min_y, max_y) = win_monitor::visible_window_bounds(
            wa,
            win_w,
            win_h,
            sf,
            &cfg.last_form,
            cfg.scale,
        );

        // 首次启动时让角色真实可见右侧距工作区右缘 ~28px
        let default_x = (max_x - (28.0 * sf).round() as i32).clamp(min_x, max_x);
        let default_y = max_y;

        let x = cfg.last_x.unwrap_or(default_x).clamp(min_x, max_x);
        let y = if cfg.last_form == "mini" {
            max_y
        } else {
            cfg.last_y.unwrap_or(default_y).clamp(min_y, max_y)
        };

        let _ = win.set_position(PhysicalPosition::new(x, y));
    }
}

fn setup_tray(
    app: &tauri::App,
    settings: SharedSettings,
    interaction: SharedInteraction,
    tray_checks_slot: Arc<Mutex<Option<TrayChecks>>>,
) -> tauri::Result<()> {
    let init_cfg = settings.lock().map(|g| g.clone()).unwrap_or_default();
    let menu = Menu::new(app)?;

    menu.append(&MenuItem::with_id(
        app,
        "open:menu",
        "打开设置…",
        true,
        None::<&str>,
    )?)?;
    menu.append(&MenuItem::with_id(
        app,
        "action:morph",
        "切换形态",
        true,
        None::<&str>,
    )?)?;
    #[cfg(feature = "agy-bridge")]
    menu.append(&MenuItem::with_id(
        app,
        "open:drop",
        "快速派活…",
        true,
        None::<&str>,
    )?)?;

    let dock_sub = Submenu::new(app, "屏幕贴边", true)?;
    dock_sub.append(&MenuItem::with_id(app, "dock:left", "贴左侧", true, None::<&str>)?)?;
    dock_sub.append(&MenuItem::with_id(app, "dock:right", "贴右侧", true, None::<&str>)?)?;
    dock_sub.append(&MenuItem::with_id(app, "dock:none", "取消贴边", true, None::<&str>)?)?;
    dock_sub.append(&PredefinedMenuItem::separator(app)?)?;
    dock_sub.append(&MenuItem::with_id(app, "dock:outing", "出门逛一圈", true, None::<&str>)?)?;
    let ck_edge_outing = CheckMenuItem::with_id(
        app,
        "toggle:edgeDockOuting",
        "侧边栏巡游",
        true,
        init_cfg.edge_dock_outing,
        None::<&str>,
    )?;
    dock_sub.append(&ck_edge_outing)?;
    menu.append(&dock_sub)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;

    let ck_desktop_only = CheckMenuItem::with_id(
        app,
        "toggle:desktopOnly",
        "仅在桌面显示",
        true,
        init_cfg.desktop_only,
        None::<&str>,
    )?;
    let ck_fs_ct = CheckMenuItem::with_id(
        app,
        "toggle:fullscreenClickThrough",
        "全屏屏蔽鼠标",
        true,
        init_cfg.fullscreen_click_through,
        None::<&str>,
    )?;
    let ck_always_ct = CheckMenuItem::with_id(
        app,
        "toggle:alwaysClickThrough",
        "全程屏蔽鼠标",
        true,
        init_cfg.always_click_through,
        None::<&str>,
    )?;
    menu.append(&ck_desktop_only)?;
    menu.append(&ck_fs_ct)?;
    menu.append(&ck_always_ct)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;

    let ck_form_lock = CheckMenuItem::with_id(
        app,
        "toggle:formLock",
        "形态锁定",
        true,
        init_cfg.form_lock,
        None::<&str>,
    )?;
    let ck_auto_patrol = CheckMenuItem::with_id(
        app,
        "toggle:autoPatrol",
        "自动巡游",
        true,
        init_cfg.auto_patrol,
        None::<&str>,
    )?;
    let ck_throw_bounce = CheckMenuItem::with_id(
        app,
        "toggle:throwBounceEnabled",
        "抛掷弹射",
        true,
        init_cfg.throw_bounce_enabled,
        None::<&str>,
    )?;
    menu.append(&ck_form_lock)?;
    menu.append(&ck_auto_patrol)?;
    menu.append(&ck_throw_bounce)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;

    let scale_sub = Submenu::new(app, "体型等级", true)?;
    let mut scale_checks = Vec::new();
    for (val, id, label) in [
        (0.75, "scale:0.75", "轻波级"),
        (1.00, "scale:1.00", "巨浪级"),
        (1.25, "scale:1.25", "怒涛级"),
        (1.50, "scale:1.50", "海啸级"),
    ] {
        let item = CheckMenuItem::with_id(
            app,
            id,
            label,
            true,
            (val - init_cfg.scale).abs() < 0.04,
            None::<&str>,
        )?;
        scale_sub.append(&item)?;
        scale_checks.push((val, item));
    }
    menu.append(&scale_sub)?;

    let lift_sub = Submenu::new(app, "上拉转化高度", true)?;
    let mut lift_checks = Vec::new();
    for (val, id, label) in [
        (0.25, "liftRatio:0.25", "1/4 屏"),
        (0.50, "liftRatio:0.50", "1/2 屏"),
        (0.75, "liftRatio:0.75", "3/4 屏"),
        (1.00, "liftRatio:1.00", "关闭"),
    ] {
        let item = CheckMenuItem::with_id(
            app,
            id,
            label,
            true,
            (val - init_cfg.mini_lift_ratio).abs() < 0.04,
            None::<&str>,
        )?;
        lift_sub.append(&item)?;
        lift_checks.push((val, item));
    }
    menu.append(&lift_sub)?;

    menu.append(&PredefinedMenuItem::separator(app)?)?;
    let ck_voice = CheckMenuItem::with_id(
        app,
        "toggle:voiceEnabled",
        "实时语音",
        true,
        init_cfg.voice_enabled,
        None::<&str>,
    )?;
    let ck_sound = CheckMenuItem::with_id(
        app,
        "toggle:soundEnabled",
        "提示音效",
        true,
        init_cfg.sound_enabled,
        None::<&str>,
    )?;
    let ck_autostart = CheckMenuItem::with_id(
        app,
        "toggle:autoStart",
        "开机自启",
        true,
        init_cfg.auto_start,
        None::<&str>,
    )?;
    menu.append(&ck_voice)?;
    menu.append(&ck_sound)?;
    menu.append(&ck_autostart)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?)?;

    if let Ok(mut slot) = tray_checks_slot.lock() {
        *slot = Some(TrayChecks {
            edge_dock_outing: ck_edge_outing,
            desktop_only: ck_desktop_only,
            fullscreen_click_through: ck_fs_ct,
            always_click_through: ck_always_ct,
            form_lock: ck_form_lock,
            auto_patrol: ck_auto_patrol,
            throw_bounce_enabled: ck_throw_bounce,
            voice_enabled: ck_voice,
            sound_enabled: ck_sound,
            auto_start: ck_autostart,
            scales: scale_checks,
            lifts: lift_checks,
        });
    }

    let icon = Image::from_bytes(include_bytes!("../icons/tray.png"))?;

    #[cfg(feature = "agy-bridge")]
    let tray_tooltip = "爱弥斯桌宠 (:47921)";
    #[cfg(not(feature = "agy-bridge"))]
    let tray_tooltip = "爱弥斯桌宠";

    TrayIconBuilder::with_id("aemeath-tray")
        .tooltip(tray_tooltip)
        .icon(icon)
        .menu(&menu)
        .on_menu_event(move |app_handle, event| {
            let id = event.id().as_ref();
            if id == "quit" {
                app_handle.exit(0);
                return;
            }
            if id == "open:menu" {
                if let Some(st) = app_handle.try_state::<AppState>() {
                    open_menu_window(app_handle.clone(), st);
                }
                return;
            }
            #[cfg(feature = "agy-bridge")]
            if id == "open:drop" {
                show_drop_window_internal(app_handle, Vec::new(), None);
                return;
            }
            if let Some(dock_cmd) = id.strip_prefix("dock:") {
                let (action, value) = if dock_cmd == "outing" {
                    ("dockOuting".to_string(), Some("force".to_string()))
                } else {
                    ("edgeDock".to_string(), Some(dock_cmd.to_string()))
                };
                let _ = app_handle.emit("pet-action", ActionPayload { action, value });
                return;
            }
            if let Some(act) = id.strip_prefix("action:") {
                let _ = app_handle.emit(
                    "pet-action",
                    ActionPayload {
                        action: act.to_string(),
                        value: None,
                    },
                );
                return;
            }
            if let Some(badge) = id.strip_prefix("badge:") {
                let _ = app_handle.emit(
                    "pet-action",
                    ActionPayload {
                        action: "badge".to_string(),
                        value: Some(badge.to_string()),
                    },
                );
                return;
            }
            if let Some(mode) = id.strip_prefix("moveMode:") {
                if let Ok(mut guard) = settings.lock() {
                    guard.mini_move_mode = mode.to_string();
                    guard.sanitize();
                    save_settings(&guard);
                    let _ = app_handle.emit("pet-settings-updated", guard.clone());
                }
                return;
            }
            if let Some(lr_str) = id.strip_prefix("liftRatio:") {
                if let Ok(lr) = lr_str.parse::<f64>() {
                    if let Ok(mut guard) = settings.lock() {
                        guard.mini_lift_ratio = lr;
                        guard.sanitize();
                        save_settings(&guard);
                        sync_tray_checks(app_handle, &guard);
                        let _ = app_handle.emit("pet-settings-updated", guard.clone());
                    }
                }
                return;
            }
            if let Some(sc_str) = id.strip_prefix("scale:") {
                if let Ok(sc) = sc_str.parse::<f64>() {
                    if let Ok(mut guard) = settings.lock() {
                        guard.scale = sc;
                        guard.sanitize();
                        save_settings(&guard);
                        if let Ok(mut inter) = interaction.lock() {
                            inter.scale = guard.scale;
                        }
                        apply_window_settings(app_handle, &guard);
                        sync_tray_checks(app_handle, &guard);
                        let _ = app_handle.emit("pet-settings-updated", guard.clone());
                    }
                }
                return;
            }
            if let Some(flag) = id.strip_prefix("toggle:") {
                if let Ok(mut guard) = settings.lock() {
                    match flag {
                        "desktopOnly" => guard.desktop_only = !guard.desktop_only,
                        "fullscreenClickThrough" => {
                            guard.fullscreen_click_through = !guard.fullscreen_click_through
                        }
                        "alwaysClickThrough" => {
                            guard.always_click_through = !guard.always_click_through
                        }
                        "formLock" => guard.form_lock = !guard.form_lock,
                        "autoPatrol" => guard.auto_patrol = !guard.auto_patrol,
                        "edgeDockOuting" => guard.edge_dock_outing = !guard.edge_dock_outing,
                        "throwBounceEnabled" => {
                            guard.throw_bounce_enabled = !guard.throw_bounce_enabled
                        }
                        "autonomousMorphEgg" => {
                            guard.autonomous_morph_egg = !guard.autonomous_morph_egg
                        }
                        "voiceEnabled" => guard.voice_enabled = !guard.voice_enabled,
                        "soundEnabled" => guard.sound_enabled = !guard.sound_enabled,
                        "autoStart" => {
                            guard.auto_start = !guard.auto_start;
                            sync_autostart_registry(guard.auto_start);
                        }
                        _ => {}
                    }
                    guard.sanitize();
                    sync_interaction_from_settings(&interaction, &guard);
                    save_settings(&guard);
                    apply_window_settings(app_handle, &guard);
                    sync_tray_checks(app_handle, &guard);
                    let _ = app_handle.emit("pet-settings-updated", guard.clone());
                }
            }
        })
        .build(app)?;

    Ok(())
}

#[cfg(windows)]
fn acquire_single_instance_guard() -> Option<isize> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    extern "system" {
        fn CreateMutexW(
            lp_mutex_attributes: *const std::ffi::c_void,
            b_initial_owner: i32,
            lp_name: *const u16,
        ) -> isize;
        fn GetLastError() -> u32;
    }
    const ERROR_ALREADY_EXISTS: u32 = 183;
    let name: Vec<u16> = OsStr::new("Local\\AemeathDesktopSingleInstanceV1")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        let handle = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
        if handle == 0 {
            return Some(0);
        }
        if GetLastError() == ERROR_ALREADY_EXISTS {
            return None;
        }
        Some(handle)
    }
}

#[cfg(feature = "agy-bridge")]
fn notify_existing_instance_wake() {
    use std::io::Write;
    use std::net::{SocketAddr, TcpStream};
    use std::time::Duration;
    if let Ok(addr) = "127.0.0.1:47921".parse::<SocketAddr>() {
        if let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(200)) {
            let body = r#"{"emotion":"开心","text":"我已经在桌面啦，不用重复启动哦✦","animation":"auto","badge":"none","speak":false}"#;
            let req = format!(
                "POST /api/react HTTP/1.1\r\nHost: 127.0.0.1:47921\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = stream.write_all(req.as_bytes());
        }
    }
}

#[cfg(not(feature = "agy-bridge"))]
fn notify_existing_instance_wake() {
    // Pure 纯净开源版不监听本地网络端口，发现单实例冲突直接静默退出
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 单实例守卫：防止误双开重叠
    #[cfg(windows)]
    let _single_instance_mutex = match acquire_single_instance_guard() {
        Some(h) => h,
        None => {
            notify_existing_instance_wake();
            return;
        }
    };

    let initial_cfg = load_settings();
    if initial_cfg.auto_start {
        sync_autostart_registry(true);
    }

    let metrics: SharedMetrics = Arc::new(Mutex::new(RuntimeMetrics::default()));
    let settings: SharedSettings = Arc::new(Mutex::new(initial_cfg.clone()));
    let system: SharedSystem = Arc::new(Mutex::new(SystemSnapshot::default()));
    let interaction: SharedInteraction = Arc::new(Mutex::new(InteractionState {
        form: initial_cfg.last_form.clone(),
        scale: initial_cfg.scale,
        desktop_only: initial_cfg.desktop_only,
        fullscreen_click_through: initial_cfg.fullscreen_click_through,
        always_click_through: initial_cfg.always_click_through,
        ..Default::default()
    }));
    #[cfg(feature = "agy-bridge")]
    let link: SharedLink = Arc::new(Mutex::new(LinkState::default()));
    #[cfg(feature = "agy-bridge")]
    let ls_bridge: SharedLsBridge = Arc::new(Mutex::new(LsBridgeState::load_from_disk()));
    let speech: SharedSpeech = Arc::new(SpeechEngine::new());
    let tray_checks: Arc<Mutex<Option<TrayChecks>>> = Arc::new(Mutex::new(None));

    let menu_pinned = Arc::new(AtomicBool::new(false));
    let menu_phys_size = Arc::new(Mutex::new(None));
    #[cfg(feature = "agy-bridge")]
    let drop_phys_size = Arc::new(Mutex::new(None));
    #[cfg(feature = "agy-bridge")]
    let drop_has_positioned = Arc::new(AtomicBool::new(false));
    #[cfg(feature = "agy-bridge")]
    let pending_drop_files = Arc::new(Mutex::new(Vec::new()));
    #[cfg(feature = "agy-bridge")]
    let pending_drop_text = Arc::new(Mutex::new(None));
    let state = AppState {
        metrics: metrics.clone(),
        settings: settings.clone(),
        system: system.clone(),
        interaction: interaction.clone(),
        #[cfg(feature = "agy-bridge")]
        link: link.clone(),
        #[cfg(feature = "agy-bridge")]
        ls_bridge: ls_bridge.clone(),
        speech: speech.clone(),
        tray_checks: tray_checks.clone(),
        menu_pinned: menu_pinned.clone(),
        menu_phys_size: menu_phys_size.clone(),
        #[cfg(feature = "agy-bridge")]
        drop_phys_size: drop_phys_size.clone(),
        #[cfg(feature = "agy-bridge")]
        drop_has_positioned: drop_has_positioned.clone(),
        #[cfg(feature = "agy-bridge")]
        pending_drop_files: pending_drop_files.clone(),
        #[cfg(feature = "agy-bridge")]
        pending_drop_text: pending_drop_text.clone(),
    };

    let interaction_for_evt = interaction.clone();
    let pinned_for_evt = menu_pinned.clone();

    let builder = tauri::Builder::default()
        .manage(state)
        .on_window_event(move |window, event| {
            let label = window.label();
            // 独立右键设置窗失去焦点时：未钉住则自动平滑隐藏，并立即通知前端合起展开项、重置收起态尺寸
            if label == "menu" {
                if let WindowEvent::Focused(false) = event {
                    if !pinned_for_evt.load(Ordering::Relaxed) {
                        let _ = window.hide();
                        if let Ok(mut inter) = interaction_for_evt.lock() {
                            inter.menu_open = false;
                        }
                        let _ = window.app_handle().emit("menu-hidden", ());
                    }
                }
            }

            // 原生文件拖放拦截（仅 Agent 联动版启用，支持拖到爱弥斯本体或悬浮派活框追加文件）
            #[cfg(feature = "agy-bridge")]
            if label == "main" || label == "drop" {
                if let WindowEvent::DragDrop(drag_evt) = event {
                    let app_h = window.app_handle();
                    match drag_evt {
                        DragDropEvent::Enter { .. } | DragDropEvent::Over { .. } => {
                            if label == "main" {
                                let _ = app_h.emit("pet-drag-drop-hover", true);
                            }
                        }
                        DragDropEvent::Leave => {
                            if label == "main" {
                                let _ = app_h.emit("pet-drag-drop-hover", false);
                            }
                        }
                        DragDropEvent::Drop { paths, .. } => {
                            let _ = app_h.emit("pet-drag-drop-hover", false);
                            let str_paths: Vec<String> = paths
                                .iter()
                                .map(|p| p.to_string_lossy().to_string())
                                .filter(|s| !s.is_empty())
                                .collect();
                            if !str_paths.is_empty() {
                                show_drop_window_internal(app_h, str_paths, None);
                            }
                        }
                        _ => {}
                    }
                }
            }
        });

    #[cfg(feature = "agy-bridge")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        get_edition,
        get_ai_tts_config,
        save_ai_tts_config,
        get_settings,
        update_settings,
        get_system_snapshot,
        get_online_mode,
        get_runtime_snapshot,
        move_window_xy,
        begin_native_drag,
        fit_menu_window_size,
        open_menu_window,
        close_menu_window,
        set_menu_pinned,
        get_menu_pinned,
        open_drop_window,
        close_drop_window,
        fit_drop_window_size,
        get_drop_state,
        sync_drop_files,
        get_ls_bridge_status,
        dispatch_to_antigravity,
        dispatch_pet_action,
        trigger_pet_speech,
        get_m3_status,
        cancel_pending_speech,
        emit_llm_interaction_event,
        save_last_position,
        set_interaction_flags,
        play_sfx,
        report_runtime_state,
        quit_app,
    ]);

    #[cfg(not(feature = "agy-bridge"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        get_edition,
        get_ai_tts_config,
        save_ai_tts_config,
        get_settings,
        update_settings,
        get_system_snapshot,
        get_online_mode,
        get_runtime_snapshot,
        move_window_xy,
        begin_native_drag,
        fit_menu_window_size,
        open_menu_window,
        close_menu_window,
        set_menu_pinned,
        get_menu_pinned,
        dispatch_pet_action,
        trigger_pet_speech,
        get_m3_status,
        cancel_pending_speech,
        emit_llm_interaction_event,
        save_last_position,
        set_interaction_flags,
        play_sfx,
        report_runtime_state,
        quit_app,
    ]);

    builder
        .setup(move |app| {
            // 仅 Agent 联动版在运行时创建隐藏的悬浮派活窗（Pure 开源版彻底无 drop 窗、无多余 WebView2 进程）
            #[cfg(feature = "agy-bridge")]
            {
                let _ = tauri::WebviewWindowBuilder::new(
                    app,
                    "drop",
                    tauri::WebviewUrl::App("drop.html".into()),
                )
                .title("Aemeath Task Dispatch")
                .inner_size(DEFAULT_DROP_WIN_W, DEFAULT_DROP_WIN_H)
                .resizable(false)
                .maximizable(false)
                .minimizable(false)
                .decorations(false)
                .transparent(true)
                .always_on_top(true)
                .skip_taskbar(true)
                .shadow(false)
                .visible(false)
                .build();
            }

            position_window_initial(app, &initial_cfg);
            setup_tray(app, settings.clone(), interaction.clone(), tray_checks.clone())?;
            win_monitor::spawn_monitor_thread(
                app.handle().clone(),
                system.clone(),
                interaction.clone(),
            );
            #[cfg(feature = "agy-bridge")]
            {
                server::spawn_http_server(
                    app.handle().clone(),
                    metrics.clone(),
                    settings.clone(),
                    system.clone(),
                    interaction.clone(),
                    link.clone(),
                    ls_bridge.clone(),
                    speech.clone(),
                );
                ls_client::spawn_conversation_state_watcher(
                    app.handle().clone(),
                    ls_bridge.clone(),
                    link.clone(),
                );
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running aemeath-desktop");
}
