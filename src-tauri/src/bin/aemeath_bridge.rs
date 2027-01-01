use serde_json::{json, Value};
use std::env;
use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn persist_ls_session(ls_address: &str, csrf_token: &str, project_id: &str) {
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
        "workspacePaths": [],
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

fn send_heartbeat(ls_address: &str, csrf_token: &str, project_id: &str) {
    let addr: SocketAddr = match "127.0.0.1:47921".parse() {
        Ok(a) => a,
        Err(_) => return,
    };
    let mut stream = match TcpStream::connect_timeout(&addr, Duration::from_millis(200)) {
        Ok(s) => s,
        Err(_) => return,
    };
    let _ = stream.set_write_timeout(Some(Duration::from_millis(250)));
    let _ = stream.set_read_timeout(Some(Duration::from_millis(250)));

    let mut body = json!({
        "source": "aemeath-desktop-sidecar",
    });
    if !ls_address.is_empty() {
        body["lsAddress"] = Value::String(ls_address.to_string());
    }
    if !csrf_token.is_empty() {
        body["csrfToken"] = Value::String(csrf_token.to_string());
    }
    if !project_id.is_empty() {
        body["projectId"] = Value::String(project_id.to_string());
    }

    let Ok(body_str) = serde_json::to_string(&body) else {
        return;
    };
    let body_bytes = body_str.as_bytes();
    let req = format!(
        "POST /api/heartbeat HTTP/1.1\r\n\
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
    let ls_address = env::var("ANTIGRAVITY_LS_ADDRESS").unwrap_or_default();
    let csrf_token = env::var("ANTIGRAVITY_CSRF_TOKEN").unwrap_or_default();
    let project_id = env::var("ANTIGRAVITY_PROJECT_ID").unwrap_or_default();

    // 首次启动立刻写入磁盘并同步给桌宠，确保反重力每次重启换端口后毫秒级自动重连
    persist_ls_session(&ls_address, &csrf_token, &project_id);
    send_heartbeat(&ls_address, &csrf_token, &project_id);

    let mut tick: u64 = 0;
    loop {
        thread::sleep(Duration::from_secs(8));
        tick = tick.wrapping_add(1);
        if tick % 15 == 0 {
            persist_ls_session(&ls_address, &csrf_token, &project_id);
        }
        send_heartbeat(&ls_address, &csrf_token, &project_id);
    }
}
