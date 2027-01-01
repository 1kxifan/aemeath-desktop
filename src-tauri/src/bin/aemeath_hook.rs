use serde_json::{json, Value};
use std::env;
use std::fs;
use std::io::{self, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

fn get_arg_event() -> String {
    let args: Vec<String> = env::args().collect();
    for i in 0..args.len() {
        if args[i] == "--event" {
            if let Some(val) = args.get(i + 1) {
                return val.trim().to_string();
            }
        }
    }
    String::new()
}

fn read_stdin_with_timeout(timeout: Duration) -> String {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut buf = String::new();
        let _ = io::stdin().read_to_string(&mut buf);
        let _ = tx.send(buf);
    });
    rx.recv_timeout(timeout).unwrap_or_default()
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn persist_ls_session(
    ls_address: &str,
    csrf_token: &str,
    workspace_paths: &[String],
    project_id: &str,
) {
    if ls_address.is_empty() || csrf_token.is_empty() {
        return;
    }
    let home = env::var("USERPROFILE")
        .or_else(|_| env::var("HOME"))
        .unwrap_or_default();
    if home.is_empty() {
        return;
    }
    let dir = PathBuf::from(home).join(".aemeath-desktop");
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let target = dir.join("ls_session.json");
    let tmp = dir.join(format!("ls_session.json.{}.tmp", std::process::id()));

    let payload = json!({
        "lsAddress": ls_address,
        "csrfToken": csrf_token,
        "projectId": if project_id.is_empty() { Value::Null } else { Value::String(project_id.to_string()) },
        "workspacePaths": workspace_paths,
        "updatedAt": format!("{}", now_ms()),
    });

    if let Ok(text) = serde_json::to_string_pretty(&payload) {
        if fs::write(&tmp, text).is_ok() {
            if fs::rename(&tmp, &target).is_err() {
                let _ = fs::remove_file(&tmp);
            }
        }
    }
}

fn post_to_pet(body_json: &str) {
    let addr: SocketAddr = match "127.0.0.1:47921".parse() {
        Ok(a) => a,
        Err(_) => return,
    };
    let mut stream = match TcpStream::connect_timeout(&addr, Duration::from_millis(120)) {
        Ok(s) => s,
        Err(_) => return,
    };
    let _ = stream.set_write_timeout(Some(Duration::from_millis(150)));
    let _ = stream.set_read_timeout(Some(Duration::from_millis(150)));

    let body_bytes = body_json.as_bytes();
    let req = format!(
        "POST /api/hook HTTP/1.1\r\n\
         Host: 127.0.0.1:47921\r\n\
         Content-Type: application/json\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\r\n",
        body_bytes.len()
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return;
    }
    if stream.write_all(body_bytes).is_err() {
        return;
    }
    let _ = stream.flush();
    let mut resp = [0u8; 256];
    let _ = stream.read(&mut resp);
}

fn main() {
    let arg_event = get_arg_event();
    let raw = read_stdin_with_timeout(Duration::from_millis(200));
    let input: Value = if raw.trim().is_empty() {
        Value::Object(Default::default())
    } else {
        serde_json::from_str(&raw).unwrap_or_else(|_| Value::Object(Default::default()))
    };

    let event_name = input
        .get("hookEventName")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            if arg_event.is_empty() {
                "Unknown".to_string()
            } else {
                arg_event.clone()
            }
        });

    let ls_address = env::var("ANTIGRAVITY_LS_ADDRESS").unwrap_or_default();
    let csrf_token = env::var("ANTIGRAVITY_CSRF_TOKEN").unwrap_or_default();
    let project_id = env::var("ANTIGRAVITY_PROJECT_ID").unwrap_or_default();

    let workspace_paths: Vec<String> = input
        .get("workspacePaths")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();

    if !ls_address.is_empty() && !csrf_token.is_empty() {
        persist_ls_session(&ls_address, &csrf_token, &workspace_paths, &project_id);
    }

    let conversation_id = input
        .get("conversationId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| env::var("ANTIGRAVITY_CONVERSATION_ID").ok())
        .unwrap_or_default();

    let tool_call = input.get("toolCall");
    let tool_name = tool_call
        .and_then(|tc| tc.get("name"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let tool_call_id = tool_call
        .and_then(|tc| tc.get("id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let error_str: String = input
        .get("error")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .chars()
        .take(240)
        .collect();

    let termination_reason = input
        .get("terminationReason")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let cwd = input
        .get("cwd")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let payload = json!({
        "event": event_name,
        "conversationId": conversation_id,
        "toolName": tool_name,
        "toolCallId": tool_call_id,
        "error": error_str,
        "terminationReason": termination_reason,
        "workspacePaths": workspace_paths,
        "cwd": cwd,
        "lsAddress": ls_address,
        "csrfToken": csrf_token,
        "projectId": project_id,
        "timestampMs": now_ms(),
    });

    if let Ok(body_str) = serde_json::to_string(&payload) {
        post_to_pet(&body_str);
    }

    // 铁律：PreToolUse 永远返回 allow，绝不阻断、绝不弹假审批，永远 exit 0
    let out = if event_name == "PreToolUse" || arg_event == "PreToolUse" {
        "{\"decision\":\"allow\"}\n"
    } else {
        "{}\n"
    };
    let mut stdout = io::stdout();
    let _ = stdout.write_all(out.as_bytes());
    let _ = stdout.flush();
    std::process::exit(0);
}
