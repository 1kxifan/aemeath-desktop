use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::time::timeout;

use crate::autostart::{is_autostart_registered, sync_autostart_registry};
use crate::config::save_settings;
use crate::ls_client::{
    dispatch_task_to_antigravity, display_model_name, resolve_model_id, SharedLsBridge,
};
pub use crate::shared::{ActionPayload, ReactPayload, SharedMetrics, SharedSettings};
use crate::voice_llm::{
    normalize_emotion, run_speech_diagnostic, spawn_agent_react_speech, SharedSpeech,
    TestSpeechRequest,
};
use crate::win_monitor::{SharedInteraction, SharedSystem};

pub const LISTEN_ADDR: &str = "127.0.0.1:47921";
const AGY_HEARTBEAT_TIMEOUT_SECS: f64 = 15.0;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HookPayload {
    pub event: String,
    #[serde(default)]
    pub conversation_id: String,
    #[serde(default)]
    pub tool_name: String,
    #[serde(default)]
    pub tool_call_id: String,
    #[serde(default)]
    pub error: String,
    #[serde(default)]
    pub termination_reason: String,
    #[serde(default)]
    pub workspace_paths: Vec<String>,
    #[serde(default)]
    pub cwd: String,
    #[serde(default)]
    pub ls_address: String,
    #[serde(default)]
    pub csrf_token: String,
    #[serde(default)]
    pub project_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DispatchRequest {
    #[serde(default)]
    prompt: String,
    #[serde(default)]
    files: Vec<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    project_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DropOpenRequest {
    #[serde(default)]
    files: Vec<String>,
    #[serde(default)]
    text: Option<String>,
}

#[derive(Debug, Default)]
pub struct LinkState {
    pub last_agy_heartbeat: Option<Instant>,
}

impl LinkState {
    pub fn touch(&mut self) {
        self.last_agy_heartbeat = Some(Instant::now());
    }

    pub fn mode_and_age(&self) -> (&'static str, Option<f64>) {
        match self.last_agy_heartbeat {
            Some(ts) => {
                let age = ts.elapsed().as_secs_f64();
                if age <= AGY_HEARTBEAT_TIMEOUT_SECS {
                    ("agy-linked", Some((age * 10.0).round() / 10.0))
                } else {
                    ("standalone", Some((age * 10.0).round() / 10.0))
                }
            }
            None => ("standalone", None),
        }
    }
}

pub type SharedLink = Arc<Mutex<LinkState>>;

#[derive(Debug, Deserialize)]
struct PreviewRequest {
    sprite: String,
}

pub fn spawn_http_server(
    app: AppHandle,
    metrics: SharedMetrics,
    settings: SharedSettings,
    system: SharedSystem,
    interaction: SharedInteraction,
    link: SharedLink,
    ls_bridge: SharedLsBridge,
    speech: SharedSpeech,
) {
    tauri::async_runtime::spawn(async move {
        let mut listener = None;
        for attempt in 0..8 {
            match TcpListener::bind(LISTEN_ADDR).await {
                Ok(l) => {
                    eprintln!("[aemeath-desktop] HTTP server listening on http://{LISTEN_ADDR}");
                    listener = Some(l);
                    break;
                }
                Err(err) => {
                    eprintln!(
                        "[aemeath-desktop] Bind {LISTEN_ADDR} attempt {} failed: {err}",
                        attempt + 1
                    );
                    tokio::time::sleep(Duration::from_millis(250)).await;
                }
            }
        }
        let Some(listener) = listener else {
            eprintln!("[aemeath-desktop] Giving up binding {LISTEN_ADDR}");
            return;
        };

        loop {
            match listener.accept().await {
                Ok((stream, _)) => {
                    let app_c = app.clone();
                    let metrics_c = metrics.clone();
                    let settings_c = settings.clone();
                    let system_c = system.clone();
                    let inter_c = interaction.clone();
                    let link_c = link.clone();
                    let ls_c = ls_bridge.clone();
                    let speech_c = speech.clone();
                    tauri::async_runtime::spawn(async move {
                        handle_client(
                            stream, app_c, metrics_c, settings_c, system_c, inter_c, link_c, ls_c,
                            speech_c,
                        )
                        .await;
                    });
                }
                Err(err) => {
                    eprintln!("[aemeath-desktop] Accept error: {err}");
                }
            }
        }
    });
}

async fn read_http_request(stream: &mut TcpStream) -> Option<(String, String, String)> {
    let mut data = Vec::with_capacity(4096);
    let mut tmp = [0u8; 2048];
    let mut header_end: Option<usize> = None;
    let mut content_length: usize = 0;

    loop {
        let n = match timeout(Duration::from_secs(3), stream.read(&mut tmp)).await {
            Ok(Ok(0)) | Ok(Err(_)) | Err(_) => break,
            Ok(Ok(n)) => n,
        };
        data.extend_from_slice(&tmp[..n]);

        if header_end.is_none() {
            if let Some(pos) = data.windows(4).position(|w| w == b"\r\n\r\n") {
                let end = pos + 4;
                header_end = Some(end);
                let head_str = String::from_utf8_lossy(&data[..pos]);
                for line in head_str.lines().skip(1) {
                    if let Some((k, v)) = line.split_once(':') {
                        if k.trim().eq_ignore_ascii_case("content-length") {
                            content_length = v.trim().parse::<usize>().unwrap_or(0);
                        }
                    }
                }
            }
        }

        if let Some(end) = header_end {
            if data.len() >= end + content_length {
                break;
            }
        }
        if data.len() > 2 * 1024 * 1024 {
            return None;
        }
    }

    let end = header_end?;
    let head = String::from_utf8_lossy(&data[..end - 4]);
    let body_slice_end = (end + content_length).min(data.len());
    let body = String::from_utf8_lossy(&data[end..body_slice_end]).to_string();

    let first_line = head.lines().next().unwrap_or("");
    let mut req_tokens = first_line.split_whitespace();
    let method = req_tokens.next()?.to_string();
    let path = req_tokens.next()?.to_string();
    Some((method, path, body))
}

fn is_cors_console_path(path: &str) -> bool {
    matches!(
        path,
        "/api/health" | "/api/settings" | "/api/action" | "/api/react"
    )
}

async fn handle_client(
    mut stream: TcpStream,
    app: AppHandle,
    metrics: SharedMetrics,
    settings: SharedSettings,
    system: SharedSystem,
    interaction: SharedInteraction,
    link: SharedLink,
    ls_bridge: SharedLsBridge,
    speech: SharedSpeech,
) {
    let (method, path, body) = match read_http_request(&mut stream).await {
        Some(v) => v,
        None => return,
    };

    let allow_cors = is_cors_console_path(path.as_str());
    let cors_headers = if allow_cors {
        "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nAccess-Control-Allow-Private-Network: true\r\nAccess-Control-Max-Age: 600\r\n"
    } else {
        ""
    };

    if method == "OPTIONS" {
        let resp = if allow_cors {
            format!(
                "HTTP/1.1 204 No Content\r\n{cors_headers}Content-Length: 0\r\nConnection: close\r\n\r\n"
            )
        } else {
            "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string()
        };
        let _ = stream.write_all(resp.as_bytes()).await;
        let _ = stream.shutdown().await;
        return;
    }

    let (status, json_body) = match (method.as_str(), path.as_str()) {
        ("GET", "/api/health") => {
            let snap = metrics.lock().map(|m| m.clone()).unwrap_or_default();
            let cfg = settings.lock().map(|s| s.clone()).unwrap_or_default();
            let sys = system.lock().map(|s| s.clone()).unwrap_or_default();
            let (mode, hb_age) = link
                .lock()
                .map(|l| l.mode_and_age())
                .unwrap_or(("standalone", None));

            let win_info = app.get_webview_window("main").map(|w| {
                let pos = w.outer_position().ok();
                let size = w.outer_size().ok();
                serde_json::json!({
                    "visible": w.is_visible().unwrap_or(false),
                    "decorated": w.is_decorated().unwrap_or(true),
                    "scaleFactor": w.scale_factor().unwrap_or(1.0),
                    "position": pos.map(|p| [p.x, p.y]),
                    "size": size.map(|s| [s.width, s.height]),
                })
            });

            let menu_info = app.get_webview_window("menu").map(|w| {
                let size = w.outer_size().ok();
                serde_json::json!({
                    "visible": w.is_visible().unwrap_or(false),
                    "size": size.map(|s| [s.width, s.height]),
                })
            });

            let drop_info = app.get_webview_window("drop").map(|w| {
                let size = w.outer_size().ok();
                serde_json::json!({
                    "visible": w.is_visible().unwrap_or(false),
                    "size": size.map(|s| [s.width, s.height]),
                })
            });

            let (ls_connected, radar) = ls_bridge
                .lock()
                .map(|g| (g.is_connected(), g.radar_snapshot()))
                .unwrap_or((false, Vec::new()));

            let m3_snap = speech.health_snapshot(&cfg);

            let payload = serde_json::json!({
                "ok": true,
                "service": "aemeath-desktop",
                "port": 47921,
                "milestone": "M3",
                "onlineMode": mode,
                "agyHeartbeatAgeSec": hb_age,
                "lsBridgeConnected": ls_connected,
                "sessionRadar": radar,
                "autostartRegistered": is_autostart_registered(),
                "window": win_info,
                "menuWindow": menu_info,
                "dropWindow": drop_info,
                "metrics": snap,
                "settings": cfg,
                "system": sys,
                "m3": m3_snap,
            });
            ("200 OK", payload.to_string())
        }
        ("POST", "/api/heartbeat") => {
            if let Ok(mut guard) = link.lock() {
                guard.touch();
            }
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(body.trim()) {
                let addr = v.get("lsAddress").and_then(|x| x.as_str());
                let tok = v.get("csrfToken").and_then(|x| x.as_str());
                let pid = v.get("projectId").and_then(|x| x.as_str());
                if let Ok(mut b) = ls_bridge.lock() {
                    b.update_credentials(addr, tok, pid, None);
                }
            }
            let _ = app.emit("pet-link-mode", "agy-linked");
            ("200 OK", r#"{"ok":true,"onlineMode":"agy-linked"}"#.to_string())
        }
        ("POST", "/api/hook") => match serde_json::from_str::<HookPayload>(body.trim()) {
            Ok(req) => {
                if let Ok(mut guard) = link.lock() {
                    guard.touch();
                }
                if let Ok(mut b) = ls_bridge.lock() {
                    b.update_credentials(
                        Some(&req.ls_address),
                        Some(&req.csrf_token),
                        Some(&req.project_id),
                        Some(&req.workspace_paths),
                    );
                    b.record_hook(&req.conversation_id, &req.event, &req.tool_name, &req.error);
                }
                let _ = app.emit("pet-link-mode", "agy-linked");
                let _ = app.emit("pet-agent-hook", req.clone());
                (
                    "200 OK",
                    serde_json::json!({ "ok": true, "event": req.event, "toolName": req.tool_name })
                        .to_string(),
                )
            }
            Err(err) => (
                "400 Bad Request",
                serde_json::json!({ "ok": false, "error": format!("Invalid hook JSON: {err}") })
                    .to_string(),
            ),
        },
        ("POST", "/api/react") => match serde_json::from_str::<ReactPayload>(body.trim()) {
            Ok(mut req) => {
                // 情绪红线：严格归一化并拦截已废弃的「疑问」情绪
                req.emotion = normalize_emotion(&req.emotion).to_string();
                if let Ok(mut m) = metrics.lock() {
                    m.last_react = Some(req.clone());
                }
                spawn_agent_react_speech(
                    app.clone(),
                    settings.clone(),
                    system.clone(),
                    speech.clone(),
                    req.clone(),
                );
                (
                    "200 OK",
                    serde_json::json!({ "ok": true, "react": req }).to_string(),
                )
            }
            Err(err) => (
                "400 Bad Request",
                serde_json::json!({ "ok": false, "error": format!("Invalid react JSON: {err}") })
                    .to_string(),
            ),
        },
        ("POST", "/api/test-speech") => {
            match serde_json::from_str::<TestSpeechRequest>(body.trim()) {
                Ok(req) => {
                    let result =
                        run_speech_diagnostic(&app, &settings, &system, &speech, req).await;
                    (
                        "200 OK",
                        serde_json::to_string(&result)
                            .unwrap_or_else(|_| r#"{"ok":false}"#.to_string()),
                    )
                }
                Err(err) => (
                    "400 Bad Request",
                    serde_json::json!({ "ok": false, "error": format!("Invalid test-speech JSON: {err}") })
                        .to_string(),
                ),
            }
        }
        ("POST", "/api/reload-secrets") => {
            speech.reload_secrets();
            let cfg = settings.lock().map(|s| s.clone()).unwrap_or_default();
            let snap = speech.health_snapshot(&cfg);
            (
                "200 OK",
                serde_json::json!({ "ok": true, "m3": snap }).to_string(),
            )
        }
        ("GET", "/api/ls-bridge") => {
            let payload = ls_bridge
                .lock()
                .map(|b| {
                    serde_json::json!({
                        "ok": true,
                        "connected": b.is_connected(),
                        "lsAddress": b.ls_address,
                        "hasToken": !b.csrf_token.is_empty(),
                        "projectId": b.project_id,
                        "workspacePaths": b.workspace_paths,
                        "sessionRadar": b.radar_snapshot(),
                    })
                })
                .unwrap_or_else(|_| serde_json::json!({ "ok": false, "connected": false }));
            ("200 OK", payload.to_string())
        }
        ("POST", "/api/ls-bridge") => match serde_json::from_str::<serde_json::Value>(body.trim()) {
            Ok(v) => {
                let addr = v.get("lsAddress").and_then(|x| x.as_str());
                let tok = v.get("csrfToken").and_then(|x| x.as_str());
                let pid = v.get("projectId").and_then(|x| x.as_str());
                if let Ok(mut b) = ls_bridge.lock() {
                    b.update_credentials(addr, tok, pid, None);
                }
                ("200 OK", r#"{"ok":true}"#.to_string())
            }
            Err(err) => (
                "400 Bad Request",
                serde_json::json!({ "ok": false, "error": format!("Invalid JSON: {err}") })
                    .to_string(),
            ),
        },
        ("POST", "/api/dispatch") => match serde_json::from_str::<DispatchRequest>(body.trim()) {
            Ok(req) => {
                let resolved_model = resolve_model_id(req.model.as_deref());
                let model_label = display_model_name(&resolved_model);
                match dispatch_task_to_antigravity(
                    &ls_bridge,
                    &req.prompt,
                    &req.files,
                    Some(&resolved_model),
                    req.title.as_deref(),
                    req.project_id.as_deref(),
                )
                .await
                {
                    Ok(conv) => {
                        spawn_agent_react_speech(
                            app.clone(),
                            settings.clone(),
                            system.clone(),
                            speech.clone(),
                            ReactPayload {
                                emotion: "开心".to_string(),
                                text: format!("已交给{model_label}啦，交给我们吧✦"),
                                animation: "auto".to_string(),
                                badge: "background".to_string(),
                                speak: false,
                            },
                        );
                        (
                            "200 OK",
                            serde_json::json!({ "ok": true, "model": resolved_model, "result": conv }).to_string(),
                        )
                    }
                    Err(msg) => (
                        "502 Bad Gateway",
                        serde_json::json!({ "ok": false, "error": msg }).to_string(),
                    ),
                }
            }
            Err(err) => (
                "400 Bad Request",
                serde_json::json!({ "ok": false, "error": format!("Invalid JSON: {err}") })
                    .to_string(),
            ),
        },
        ("POST", "/api/drop-open") => {
            let parsed = serde_json::from_str::<DropOpenRequest>(body.trim()).unwrap_or(
                DropOpenRequest {
                    files: Vec::new(),
                    text: None,
                },
            );
            crate::show_drop_window_internal(&app, parsed.files, parsed.text);
            ("200 OK", r#"{"ok":true}"#.to_string())
        }
        ("POST", "/api/preview") => match serde_json::from_str::<PreviewRequest>(body.trim()) {
            Ok(req) => {
                let _ = app.emit("pet-preview-sprite", req.sprite.clone());
                let payload = serde_json::json!({ "ok": true, "sprite": req.sprite });
                ("200 OK", payload.to_string())
            }
            Err(err) => (
                "400 Bad Request",
                serde_json::json!({ "ok": false, "error": format!("Invalid JSON: {err}") })
                    .to_string(),
            ),
        },
        ("POST", "/api/action") => match serde_json::from_str::<ActionPayload>(body.trim()) {
            Ok(req) => {
                let _ = app.emit("pet-action", req.clone());
                let payload = serde_json::json!({ "ok": true, "action": req.action, "value": req.value });
                ("200 OK", payload.to_string())
            }
            Err(err) => (
                "400 Bad Request",
                serde_json::json!({ "ok": false, "error": format!("Invalid JSON: {err}") })
                    .to_string(),
            ),
        },
        ("POST", "/api/settings") => match serde_json::from_str::<serde_json::Value>(body.trim()) {
            Ok(patch) => {
                let mut autostart_changed: Option<bool> = None;
                let updated = {
                    let mut guard = settings.lock().unwrap();
                    if let Some(v) = patch.get("scale").and_then(|v| v.as_f64()) {
                        guard.scale = v;
                    }
                    if let Some(v) = patch.get("opacity").and_then(|v| v.as_f64()) {
                        guard.opacity = v;
                    }
                    if let Some(v) = patch.get("topmost").and_then(|v| v.as_bool()) {
                        guard.topmost = v;
                    }
                    if let Some(v) = patch.get("formLock").and_then(|v| v.as_bool()) {
                        guard.form_lock = v;
                    }
                    if let Some(v) = patch.get("autoPatrol").and_then(|v| v.as_bool()) {
                        guard.auto_patrol = v;
                    }
                    if let Some(v) = patch.get("edgeDockOuting").and_then(|v| v.as_bool()) {
                        guard.edge_dock_outing = v;
                    }
                    if let Some(v) = patch.get("miniMoveMode").and_then(|v| v.as_str()) {
                        guard.mini_move_mode = v.to_string();
                    }
                    if let Some(v) = patch.get("miniLiftRatio").and_then(|v| v.as_f64()) {
                        guard.mini_lift_ratio = v;
                    }
                    if let Some(v) = patch.get("throwBounceEnabled").and_then(|v| v.as_bool()) {
                        guard.throw_bounce_enabled = v;
                    }
                    if let Some(v) = patch.get("autoSleepMin").and_then(|v| v.as_u64()) {
                        guard.auto_sleep_min = v as u32;
                    }
                    if let Some(v) = patch.get("autonomousMorphEgg").and_then(|v| v.as_bool()) {
                        guard.autonomous_morph_egg = v;
                    }
                    if let Some(v) = patch.get("keyInteract").and_then(|v| v.as_bool()) {
                        guard.key_interact = v;
                    }
                    if let Some(v) = patch.get("soundEnabled").and_then(|v| v.as_bool()) {
                        guard.sound_enabled = v;
                    }
                    if let Some(v) = patch.get("voiceEnabled").and_then(|v| v.as_bool()) {
                        guard.voice_enabled = v;
                    }
                    if let Some(v) = patch.get("voiceProb").and_then(|v| v.as_f64()) {
                        guard.voice_prob = v;
                    }
                    if let Some(v) = patch.get("quietHoursEnabled").and_then(|v| v.as_bool()) {
                        guard.quiet_hours_enabled = v;
                    }
                    if let Some(v) = patch.get("quietStart").and_then(|v| v.as_str()) {
                        guard.quiet_start = v.to_string();
                    }
                    if let Some(v) = patch.get("quietEnd").and_then(|v| v.as_str()) {
                        guard.quiet_end = v.to_string();
                    }
                    if let Some(v) = patch.get("aiReplyProb").and_then(|v| v.as_f64()) {
                        guard.ai_reply_prob = v;
                    }
                    if let Some(v) = patch.get("autoStart").and_then(|v| v.as_bool()) {
                        guard.auto_start = v;
                        autostart_changed = Some(v);
                    }
                    if let Some(v) = patch.get("uiTheme").and_then(|v| v.as_str()) {
                        guard.ui_theme = v.to_string();
                    }
                    if let Some(v) = patch.get("desktopOnly").and_then(|v| v.as_bool()) {
                        guard.desktop_only = v;
                    }
                    if let Some(v) = patch
                        .get("fullscreenClickThrough")
                        .and_then(|v| v.as_bool())
                    {
                        guard.fullscreen_click_through = v;
                    }
                    if let Some(v) = patch.get("alwaysClickThrough").and_then(|v| v.as_bool()) {
                        guard.always_click_through = v;
                    }
                    guard.sanitize();
                    save_settings(&guard);
                    guard.clone()
                };
                if let Some(en) = autostart_changed {
                    sync_autostart_registry(en);
                }
                crate::sync_interaction_from_settings(&interaction, &updated);
                crate::apply_window_settings(&app, &updated);
                crate::sync_tray_checks(&app, &updated);
                let _ = app.emit("pet-settings-updated", updated.clone());
                (
                    "200 OK",
                    serde_json::json!({ "ok": true, "settings": updated }).to_string(),
                )
            }
            Err(err) => (
                "400 Bad Request",
                serde_json::json!({ "ok": false, "error": format!("Invalid JSON: {err}") })
                    .to_string(),
            ),
        },
        _ => (
            "404 Not Found",
            serde_json::json!({ "ok": false, "error": "Not Found" }).to_string(),
        ),
    };

    let response = format!(
        "HTTP/1.1 {status}\r\n{cors_headers}Content-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{json_body}",
        json_body.len()
    );
    let _ = stream.write_all(response.as_bytes()).await;
    let _ = stream.shutdown().await;
}
