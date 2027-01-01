//! Antigravity Local Language Server (ConversationService) 零外部依赖原生桥接客户端
//! - 原子持久化凭据到 ~/.aemeath-desktop/ls_session.json（仅限 127.0.0.1 本机使用，绝不写进源码仓库）
//! - 维护多会话实时状态雷达（追踪活跃工具调用与 >35s 疑似待人工审批信号）
//! - 通过 tokio::net::TcpStream 直连本机 Connect HTTP+JSON 接口调用 CreateConversation

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::time::timeout;

use crate::server::SharedLink;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LsSessionFile {
    pub ls_address: String,
    pub csrf_token: String,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub workspace_paths: Vec<String>,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRadarItem {
    pub conversation_id: String,
    pub last_event: String,
    pub last_tool: String,
    pub active: bool,
    pub error: String,
    pub tool_started_at_ms: Option<u64>,
    pub updated_at_ms: u64,
    pub waiting_approval_suspected: bool,
}

#[derive(Debug, Default)]
pub struct LsBridgeState {
    pub ls_address: String,
    pub csrf_token: String,
    pub project_id: Option<String>,
    pub workspace_paths: Vec<String>,
    pub updated_at_ms: u64,
    pub radar: HashMap<String, SessionRadarItem>,
}

pub type SharedLsBridge = Arc<Mutex<LsBridgeState>>;

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn ls_session_path() -> PathBuf {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home)
        .join(".aemeath-desktop")
        .join("ls_session.json")
}

impl LsBridgeState {
    pub fn load_from_disk() -> Self {
        let mut st = Self::default();
        let path = ls_session_path();
        if let Ok(raw) = fs::read_to_string(&path) {
            if let Ok(parsed) = serde_json::from_str::<LsSessionFile>(&raw) {
                st.ls_address = parsed.ls_address;
                st.csrf_token = parsed.csrf_token;
                st.project_id = parsed.project_id;
                st.workspace_paths = parsed.workspace_paths;
                st.updated_at_ms = now_ms();
            }
        }
        st
    }

    pub fn update_credentials(
        &mut self,
        ls_address: Option<&str>,
        csrf_token: Option<&str>,
        project_id: Option<&str>,
        workspace_paths: Option<&[String]>,
    ) {
        let mut changed = false;
        if let Some(addr) = ls_address {
            let trimmed = addr.trim();
            if !trimmed.is_empty() && trimmed != self.ls_address {
                self.ls_address = trimmed.to_string();
                changed = true;
            }
        }
        if let Some(tok) = csrf_token {
            let trimmed = tok.trim();
            if !trimmed.is_empty() && trimmed != self.csrf_token {
                self.csrf_token = trimmed.to_string();
                changed = true;
            }
        }
        if let Some(pid) = project_id {
            let trimmed = pid.trim();
            if !trimmed.is_empty() {
                self.project_id = Some(trimmed.to_string());
            }
        }
        if let Some(ws) = workspace_paths {
            if !ws.is_empty() {
                self.workspace_paths = ws.to_vec();
            }
        }
        if changed {
            self.updated_at_ms = now_ms();
            self.save_to_disk();
        }
    }

    pub fn save_to_disk(&self) {
        if self.ls_address.is_empty() || self.csrf_token.is_empty() {
            return;
        }
        let path = ls_session_path();
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let file_obj = LsSessionFile {
            ls_address: self.ls_address.clone(),
            csrf_token: self.csrf_token.clone(),
            project_id: self.project_id.clone(),
            workspace_paths: self.workspace_paths.clone(),
            updated_at: format!("{}", now_ms()),
        };
        if let Ok(json) = serde_json::to_string_pretty(&file_obj) {
            let _ = fs::write(&path, json);
        }
    }

    pub fn record_hook(
        &mut self,
        conversation_id: &str,
        event: &str,
        tool_name: &str,
        error: &str,
    ) {
        if conversation_id.trim().is_empty() {
            return;
        }
        let ts = now_ms();
        let entry = self
            .radar
            .entry(conversation_id.to_string())
            .or_insert_with(|| SessionRadarItem {
                conversation_id: conversation_id.to_string(),
                last_event: event.to_string(),
                last_tool: tool_name.to_string(),
                active: true,
                error: String::new(),
                tool_started_at_ms: None,
                updated_at_ms: ts,
                waiting_approval_suspected: false,
            });

        entry.last_event = event.to_string();
        if !tool_name.is_empty() {
            entry.last_tool = tool_name.to_string();
        }
        entry.error = error.to_string();
        entry.updated_at_ms = ts;

        match event {
            "SessionStart" => {
                entry.active = true;
                entry.tool_started_at_ms = None;
                entry.waiting_approval_suspected = false;
            }
            "PreToolUse" => {
                entry.active = true;
                entry.tool_started_at_ms = Some(ts);
                entry.waiting_approval_suspected = false;
            }
            "PostToolUse" => {
                entry.active = true;
                entry.tool_started_at_ms = None;
                entry.waiting_approval_suspected = false;
            }
            "Stop" => {
                entry.active = false;
                entry.tool_started_at_ms = None;
                entry.waiting_approval_suspected = false;
            }
            _ => {}
        }

        // 控制内存上限，仅保留最近 24 条会话
        if self.radar.len() > 24 {
            let mut items: Vec<(String, u64)> = self
                .radar
                .iter()
                .map(|(k, v)| (k.clone(), v.updated_at_ms))
                .collect();
            items.sort_by_key(|(_, t)| *t);
            for (old_k, _) in items.into_iter().take(self.radar.len() - 24) {
                self.radar.remove(&old_k);
            }
        }
    }

    pub fn radar_snapshot(&self) -> Vec<SessionRadarItem> {
        let ts = now_ms();
        let mut out: Vec<SessionRadarItem> = self
            .radar
            .values()
            .cloned()
            .map(|mut item| {
                if item.active {
                    if let Some(started) = item.tool_started_at_ms {
                        if ts.saturating_sub(started) > 35_000 {
                            item.waiting_approval_suspected = true;
                        }
                    }
                    // 超过 15 分钟无任何事件则自动标为空闲
                    if ts.saturating_sub(item.updated_at_ms) > 900_000 {
                        item.active = false;
                        item.waiting_approval_suspected = false;
                    }
                }
                item
            })
            .collect();
        out.sort_by(|a, b| b.updated_at_ms.cmp(&a.updated_at_ms));
        out
    }

    pub fn reload_from_disk_if_available(&mut self) {
        let reloaded = Self::load_from_disk();
        if reloaded.is_connected()
            && (self.ls_address != reloaded.ls_address || self.csrf_token != reloaded.csrf_token)
        {
            self.ls_address = reloaded.ls_address;
            self.csrf_token = reloaded.csrf_token;
            if reloaded.project_id.is_some() {
                self.project_id = reloaded.project_id;
            }
            if !reloaded.workspace_paths.is_empty() {
                self.workspace_paths = reloaded.workspace_paths;
            }
            self.updated_at_ms = now_ms();
        }
    }

    pub fn is_connected(&self) -> bool {
        !self.ls_address.is_empty() && !self.csrf_token.is_empty()
    }
}

fn decode_chunked_body(raw: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < raw.len() {
        let Some(rel_end) = raw[i..].windows(2).position(|w| w == b"\r\n") else {
            break;
        };
        let len_str = String::from_utf8_lossy(&raw[i..i + rel_end]);
        let hex_part = len_str.split(';').next().unwrap_or("").trim();
        let Ok(chunk_len) = usize::from_str_radix(hex_part, 16) else {
            break;
        };
        i += rel_end + 2;
        if chunk_len == 0 {
            break;
        }
        let end = (i + chunk_len).min(raw.len());
        out.extend_from_slice(&raw[i..end]);
        i = end;
        if i + 2 <= raw.len() && &raw[i..i + 2] == b"\r\n" {
            i += 2;
        }
    }
    out
}

/// 将本机地址解析为优先 IPv4 的直连候选列表：
/// 解决 Windows 下 `localhost:<port>` 优先尝试 IPv6 `[::1]` 并等待 ~1s 拒连才回退 IPv4，
/// 导致 180ms 探活超时误判「未连反重力」以及派活首包额外卡顿 1s 的问题。
fn loopback_connect_candidates(raw: &str) -> Result<Vec<String>, String> {
    let addr = raw.trim();
    if addr.is_empty() {
        return Err("未检测到运行中的 Antigravity（缺少 LS 凭据）".to_string());
    }
    if let Some(rest) = addr.strip_prefix("[::1]:") {
        let port: u16 = rest
            .parse()
            .map_err(|_| format!("无效端口: {addr}"))?;
        return Ok(vec![format!("[::1]:{port}"), format!("127.0.0.1:{port}")]);
    }
    let Some((host_part, port_str)) = addr.rsplit_once(':') else {
        return Err(format!("无效本机地址: {addr}"));
    };
    let port: u16 = port_str
        .parse()
        .map_err(|_| format!("无效端口: {addr}"))?;
    match host_part {
        "localhost" => Ok(vec![format!("127.0.0.1:{port}"), format!("[::1]:{port}")]),
        "127.0.0.1" => Ok(vec![format!("127.0.0.1:{port}")]),
        "::1" => Ok(vec![format!("[::1]:{port}"), format!("127.0.0.1:{port}")]),
        _ => Err(format!("拒绝连接非本机地址: {addr}")),
    }
}

/// 通过本机 TCP 直连 Antigravity ConversationService 发起 Connect HTTP+JSON POST（零外部 HTTP crate 依赖）
pub async fn post_conversation_service(
    ls_address: &str,
    csrf_token: &str,
    method: &str,
    body: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    let addr = ls_address.trim();
    if addr.is_empty() || csrf_token.trim().is_empty() {
        return Err("未检测到运行中的 Antigravity（缺少 LS 凭据）".to_string());
    }

    let candidates = loopback_connect_candidates(addr)?;

    let body_bytes = serde_json::to_vec(body).map_err(|e| format!("序列化失败: {e}"))?;
    let req = format!(
        "POST /product.v1.ConversationService/{method} HTTP/1.1\r\n\
         Host: {addr}\r\n\
         Content-Type: application/json\r\n\
         Connect-Protocol-Version: 1\r\n\
         x-antigravity-csrf-token: {csrf_token}\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\r\n",
        body_bytes.len()
    );

    let mut stream_opt: Option<TcpStream> = None;
    let mut last_err = String::new();
    for target in &candidates {
        match timeout(Duration::from_secs(3), TcpStream::connect(target)).await {
            Ok(Ok(s)) => {
                stream_opt = Some(s);
                break;
            }
            Ok(Err(e)) => {
                last_err = format!("{target}: {e}");
            }
            Err(_) => {
                last_err = format!("{target}: 连接超时");
            }
        }
    }
    let mut stream = stream_opt.ok_or_else(|| {
        format!(
            "无法连接 Antigravity ({addr} / {last_err})：反重力重启后端口可能已更换，请确认已启用「爱弥斯反重力连接桥」Sidecar"
        )
    })?;

    stream
        .write_all(req.as_bytes())
        .await
        .map_err(|e| format!("发送请求头失败: {e}"))?;
    stream
        .write_all(&body_bytes)
        .await
        .map_err(|e| format!("发送请求体失败: {e}"))?;
    let _ = stream.flush().await;

    let mut resp_buf = Vec::with_capacity(8192);
    timeout(Duration::from_secs(8), stream.read_to_end(&mut resp_buf))
        .await
        .map_err(|_| "等待 Antigravity 响应超时".to_string())?
        .map_err(|e| format!("读取响应失败: {e}"))?;

    let Some(hdr_pos) = resp_buf.windows(4).position(|w| w == b"\r\n\r\n") else {
        return Err("Antigravity 返回了无效 HTTP 响应".to_string());
    };
    let head_str = String::from_utf8_lossy(&resp_buf[..hdr_pos]);
    let status_line = head_str.lines().next().unwrap_or("");
    let status_code: u16 = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);

    let is_chunked = head_str
        .to_ascii_lowercase()
        .contains("transfer-encoding: chunked");
    let raw_body = &resp_buf[hdr_pos + 4..];
    let body_decoded = if is_chunked {
        decode_chunked_body(raw_body)
    } else {
        raw_body.to_vec()
    };
    let body_str = String::from_utf8_lossy(&body_decoded).to_string();

    if !(200..300).contains(&status_code) {
        return Err(format!(
            "Antigravity 返回 HTTP {status_code}: {}",
            body_str.chars().take(200).collect::<String>()
        ));
    }

    serde_json::from_str::<serde_json::Value>(&body_str)
        .map_err(|e| format!("解析 Antigravity 响应 JSON 失败: {e}"))
}

/// 将别名（氢基米 / 氖基米等）解析为本机 Antigravity 真实校验通过的 model ID
pub fn resolve_model_id(raw: Option<&str>) -> String {
    let trimmed = raw.unwrap_or("").trim();
    if trimmed.is_empty() {
        // 留空表示不传 model 字段，跟随 Antigravity 官方当前默认主力自动换代
        return String::new();
    }
    match trimmed.to_ascii_lowercase().as_str() {
        "auto" | "default" | "官方默认" | "哈基米" | "反重力" => String::new(),
        "helium" | "氦基米" => "gemini-helium-medium".to_string(),
        "hydrogen" | "氢基米" => "gemini-4-hydrogen-medium".to_string(),
        "neon" | "氖基米" => "gemini-4-neon-medium".to_string(),
        "carbon" | "碳基米" => "gemini-4-carbon-medium".to_string(),
        "opus" => "claude-opus-5-5-medium".to_string(),
        "sonnet" => "claude-sonnet-5-5-medium".to_string(),
        _ => trimmed.to_string(),
    }
}

pub fn display_model_name(model_id: &str) -> &'static str {
    let trimmed = model_id.trim();
    if trimmed.is_empty() {
        return "官方默认";
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.contains("helium") || trimmed.contains("氦") {
        "氦基米"
    } else if lower.contains("neon") || trimmed.contains("氖") {
        "氖基米"
    } else if lower.contains("carbon") || trimmed.contains("碳") {
        "碳基米"
    } else if lower.contains("hydrogen") || trimmed.contains("氢") {
        "氢基米"
    } else if lower.contains("opus") {
        "Claude Opus"
    } else if lower.contains("sonnet") {
        "Claude Sonnet"
    } else {
        "哈基米"
    }
}

/// 真实 TCP 探活：优先直连 IPv4 `127.0.0.1:<port>`（毫秒返回），并兜底 IPv6 `[::1]:<port>`
pub async fn probe_ls_reachable(ls_address: &str) -> bool {
    let Ok(candidates) = loopback_connect_candidates(ls_address) else {
        return false;
    };
    for target in candidates {
        if matches!(
            timeout(Duration::from_millis(260), TcpStream::connect(&target)).await,
            Ok(Ok(_))
        ) {
            return true;
        }
    }
    false
}

/// 组装文件列表与用户说明并调用 ConversationService/CreateConversation
pub async fn dispatch_task_to_antigravity(
    bridge: &SharedLsBridge,
    prompt: &str,
    files: &[String],
    model: Option<&str>,
    title: Option<&str>,
    project_id: Option<&str>,
) -> Result<serde_json::Value, String> {
    // 每次派活前热加载一次 ~/.aemeath-desktop/ls_session.json，确保反重力重启换端口后无缝重连
    let (ls_address, csrf_token) = {
        let mut guard = bridge.lock().map_err(|_| "内部锁异常".to_string())?;
        guard.reload_from_disk_if_available();
        (guard.ls_address.clone(), guard.csrf_token.clone())
    };

    let clean_prompt = prompt.trim();
    if clean_prompt.is_empty() && files.is_empty() {
        return Err("请输入任务说明或拖入至少一个文件".to_string());
    }

    let full_text = if files.is_empty() {
        clean_prompt.to_string()
    } else {
        let list = files
            .iter()
            .map(|p| format!("- {p}"))
            .collect::<Vec<_>>()
            .join("\n");
        let task_part = if clean_prompt.is_empty() {
            "请读取并分析以上文件。".to_string()
        } else {
            clean_prompt.to_string()
        };
        format!("用户通过爱弥斯桌宠投喂了以下本地文件：\n{list}\n\n附带说明：\n{task_part}")
    };

    let auto_title = title
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            let src = if !clean_prompt.is_empty() {
                clean_prompt
            } else {
                files
                    .first()
                    .and_then(|p| std::path::Path::new(p).file_name())
                    .and_then(|n| n.to_str())
                    .unwrap_or("爱弥斯桌宠任务")
            };
            src.chars().take(32).collect()
        });

    let model_name = resolve_model_id(model);

    let mut req = serde_json::json!({
        "title": auto_title,
        "tags": ["aemeath-desktop"],
        "prompt": [{ "text": full_text }],
    });
    if !model_name.is_empty() {
        req["model"] = serde_json::Value::String(model_name.clone());
    }
    if let Some(pid) = project_id.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        req["projectId"] = serde_json::Value::String(pid.to_string());
    }

    match post_conversation_service(&ls_address, &csrf_token, "CreateConversation", &req).await {
        Ok(v) => Ok(v),
        Err(err) if !model_name.is_empty() && err.to_ascii_lowercase().contains("unknown model") => {
            // 旧模型已退役时自动去掉过期 model 字段，退回 Antigravity 官方当前默认重试
            if let Some(obj) = req.as_object_mut() {
                obj.remove("model");
            }
            post_conversation_service(&ls_address, &csrf_token, "CreateConversation", &req).await
        }
        Err(err) => Err(err),
    }
}

/// 查询当前本机 Antigravity 中所有处于 RUN_STATE_RUNNING / RUN_STATE_CANCELLING 的活跃对话 ID
pub async fn query_running_conversations(bridge: &SharedLsBridge) -> Result<Vec<String>, String> {
    let (ls_address, csrf_token) = {
        let mut guard = bridge.lock().map_err(|_| "内部锁异常".to_string())?;
        guard.reload_from_disk_if_available();
        (guard.ls_address.clone(), guard.csrf_token.clone())
    };
    if ls_address.is_empty() || csrf_token.is_empty() {
        return Err("missing_credentials".to_string());
    }

    let req = serde_json::json!({
        "pageSize": 10,
        "includeArchived": false
    });
    let resp = post_conversation_service(&ls_address, &csrf_token, "ListConversations", &req).await?;
    let mut running = Vec::new();
    if let Some(arr) = resp.get("conversations").and_then(|v| v.as_array()) {
        for conv in arr {
            let state = conv
                .pointer("/state/runState")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if state == "RUN_STATE_RUNNING" || state == "RUN_STATE_CANCELLING" {
                if let Some(id) = conv.get("id").and_then(|v| v.as_str()) {
                    running.push(id.to_string());
                }
            }
        }
    }
    Ok(running)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentWorkStatePayload {
    pub working: bool,
    pub running_ids: Vec<String>,
    pub finished_ids: Vec<String>,
    pub source: String,
}

/// 后台极轻量对话级状态同步（每 1.5s 查询本地 ListConversations 的官方 runState）：
/// - 思考阶段、工具调用阶段全程 RUN_STATE_RUNNING -> 桌宠稳稳保持工作形态绝不闪烁退出；
/// - 并发多任务时若其中某条对话从 RUN_STATE_RUNNING 变为结束，立刻上报 finished_ids 供前端保留工作态同时亮起右上角绿勾；
/// - 仅当全部对话都变为 RUN_STATE_IDLE（或手动取消/反重力退出）才退出工作形态，绝不卡死。
pub fn spawn_conversation_state_watcher(
    app: AppHandle,
    ls_bridge: SharedLsBridge,
    link: SharedLink,
) {
    tauri::async_runtime::spawn(async move {
        let mut last_working: Option<bool> = None;
        let mut last_running_ids: Vec<String> = Vec::new();
        let mut consecutive_failures: u32 = 0;

        loop {
            tokio::time::sleep(Duration::from_millis(1500)).await;
            match query_running_conversations(&ls_bridge).await {
                Ok(running_ids) => {
                    consecutive_failures = 0;
                    if let Ok(mut l) = link.lock() {
                        l.touch();
                    }
                    let is_working = !running_ids.is_empty();
                    let finished_ids: Vec<String> = last_running_ids
                        .iter()
                        .filter(|old_id| !running_ids.iter().any(|cur| cur == *old_id))
                        .cloned()
                        .collect();

                    // 同步校正 radar 里的 active 标记
                    if let Ok(mut b) = ls_bridge.lock() {
                        for item in b.radar.values_mut() {
                            if !running_ids.iter().any(|id| id == &item.conversation_id) {
                                item.active = false;
                                item.tool_started_at_ms = None;
                                item.waiting_approval_suspected = false;
                            }
                        }
                    }

                    let changed = last_working != Some(is_working)
                        || !finished_ids.is_empty()
                        || last_running_ids != running_ids;
                    if changed {
                        last_working = Some(is_working);
                        last_running_ids = running_ids.clone();
                        let _ = app.emit(
                            "pet-agent-work-state",
                            AgentWorkStatePayload {
                                working: is_working,
                                running_ids,
                                finished_ids,
                                source: "ls_poll".to_string(),
                            },
                        );
                    }
                }
                Err(_) => {
                    consecutive_failures = consecutive_failures.saturating_add(1);
                    // 连续 3 次（4.5s）无法连接本地 LS 时，自动安全退出工作态防止卡死
                    if consecutive_failures >= 3 && last_working == Some(true) {
                        last_working = Some(false);
                        last_running_ids.clear();
                        let _ = app.emit(
                            "pet-agent-work-state",
                            AgentWorkStatePayload {
                                working: false,
                                running_ids: Vec::new(),
                                finished_ids: Vec::new(),
                                source: "ls_offline".to_string(),
                            },
                        );
                    }
                }
            }
        }
    });
}
