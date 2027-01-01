//! M3 核心引擎：70% 本地 + 30% DeepSeek/OpenAI 兼容非思考吐槽 + 本地 GPT-SoVITS 同步字音
//! - 零额外第三方 HTTP/音频 crate 依赖：HTTPS 走 Windows 原生 WinHTTP，本机 :9880 走 Tokio TcpStream，播放走 winmm PlaySoundA
//! - 严格情绪红线：仅允许 默认 / 温柔 / 开心 / 愤怒 / 悲伤 / 搞怪 / 无语，严禁「疑问」情绪
//! - 方案 2 + 3 语音随机化：基础概率（默认 45%）+ 15s 滑窗衰减 + 深夜静默（默认 23:30–07:30）+ 全屏自动静音
//! - 同步到达 & 不缓存：150ms 探测 9880 在线 → 合成完整 WAV 后与气泡同一毫秒同步弹出播放；离线 0 延迟退化 8-bit 提示音

use std::collections::{HashMap, VecDeque};
use std::ffi::c_void;
use std::fs;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::time::timeout;

use crate::config::{data_dir, local_secrets_path, PetSettings};
#[cfg(feature = "agy-bridge")]
use crate::shared::ReactPayload;
use crate::shared::SharedSettings;
use crate::sound;
use crate::win_monitor::SharedSystem;

#[allow(dead_code)]
pub const ALLOWED_EMOTIONS: [&str; 7] = [
    "默认", "温柔", "开心", "愤怒", "悲伤", "搞怪", "无语",
];

const VOICE_DECAY_WINDOW_SECS: u64 = 15;
const MAX_TTS_WAV_BYTES: usize = 8 * 1024 * 1024;
const MAX_LLM_RESP_BYTES: usize = 256 * 1024;

const AEMEATH_SYSTEM_PROMPT: &str = r#"你是《鸣潮》中的电子幽灵少女「爱弥斯」（大形态称「飞行雪绒」，Q版小形态称「小爱」），现在作为电脑桌面桌宠陪伴「主人」。
性格：活泼灵动、俏皮贴心、偶尔轻微调侃开玩笑，对主人亲近信任。
严格输出合法 JSON（不要任何 markdown 代码块、不要多余解释）：
{"text":"8到22字以内的中文口语短句","emotion":"默认|温柔|开心|愤怒|悲伤|搞怪|无语"}
硬性要求：
1. text 必须 ≤ 22 个中文字符，口语自然，严禁出现括号动作描写（如(笑)、（挥手）），严禁 emoji；
2. emotion 只能从「默认、温柔、开心、愤怒、悲伤、搞怪、无语」这 7 个里选一个，严禁输出「疑问」；
3. 不要机械重复上一句说过的词句。"#;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LlmSecretConfig {
    pub enabled: bool,
    pub api_base: String,
    pub api_key: String,
    pub model: String,
    pub disable_thinking: bool,
    pub temperature: f64,
    pub max_tokens: u32,
    pub timeout_ms: u64,
}

impl Default for LlmSecretConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            api_base: "https://api.deepseek.com/v1".to_string(),
            api_key: String::new(),
            model: "deepseek-flash".to_string(),
            disable_thinking: true,
            temperature: 1.0,
            max_tokens: 64,
            timeout_ms: 4500,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmotionRefConfig {
    pub ref_audio_path: String,
    pub prompt_text: String,
    #[serde(default = "default_speed")]
    pub speed_factor: f64,
    #[serde(default = "default_frag")]
    pub fragment_interval: f64,
}

fn default_speed() -> f64 {
    1.04
}
fn default_frag() -> f64 {
    0.2
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TtsSecretConfig {
    pub enabled: bool,
    pub base_url: String,
    pub probe_timeout_ms: u64,
    pub synth_timeout_ms: u64,
    pub emotions: HashMap<String, EmotionRefConfig>,
}

impl Default for TtsSecretConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            base_url: "http://127.0.0.1:9880".to_string(),
            probe_timeout_ms: 150,
            synth_timeout_ms: 8500,
            emotions: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LocalSecrets {
    pub llm: LlmSecretConfig,
    pub tts: TtsSecretConfig,
}

impl LocalSecrets {
    pub fn load_from_disk() -> Self {
        let path = local_secrets_path();
        let Ok(raw) = fs::read_to_string(&path) else {
            return Self::default();
        };
        let cleaned = raw.trim_start_matches('\u{feff}');
        let mut parsed = serde_json::from_str::<LocalSecrets>(cleaned).unwrap_or_default();
        // 绝对红线：即使外部手工改了配置，加载时也彻底移除「疑问」情绪
        parsed.tts.emotions.remove("疑问");
        parsed.llm.api_base = parsed.llm.api_base.trim().trim_end_matches('/').to_string();
        parsed.llm.api_key = parsed.llm.api_key.trim().to_string();
        parsed.tts.base_url = parsed.tts.base_url.trim().trim_end_matches('/').to_string();
        parsed.tts.probe_timeout_ms = parsed.tts.probe_timeout_ms.clamp(50, 800);
        parsed.tts.synth_timeout_ms = parsed.tts.synth_timeout_ms.clamp(1200, 15000);
        parsed.llm.timeout_ms = parsed.llm.timeout_ms.clamp(1000, 15000);
        parsed
    }

    pub fn llm_ready(&self) -> bool {
        self.llm.enabled && !self.llm.api_key.is_empty() && !self.llm.api_base.is_empty()
    }

    pub fn tts_ready(&self) -> bool {
        self.tts.enabled && !self.tts.base_url.is_empty() && self.tts.emotions.contains_key("默认")
    }

    pub fn save_to_disk(&self) -> Result<(), String> {
        let dir = data_dir();
        fs::create_dir_all(&dir).map_err(|e| format!("创建配置目录失败: {e}"))?;
        let mut clean = self.clone();
        clean.tts.emotions.remove("疑问");
        let body = serde_json::to_string_pretty(&clean).map_err(|e| format!("序列化失败: {e}"))?;
        let path = local_secrets_path();
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, body).map_err(|e| format!("写入临时配置失败: {e}"))?;
        fs::rename(&tmp, &path).map_err(|e| format!("保存配置失败: {e}"))?;
        Ok(())
    }
}

/// 面向右键设置窗的安全脱敏配置快照（绝不将明文 API Key 回传前端 DOM）
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicAiTtsConfig {
    pub llm_enabled: bool,
    pub llm_api_base: String,
    pub llm_model: String,
    pub has_api_key: bool,
    pub api_key_hint: String,
    pub disable_thinking: bool,
    pub tts_enabled: bool,
    pub tts_base_url: String,
    pub has_default_voice_ref: bool,
    pub secrets_path_display: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveAiTtsConfigRequest {
    pub llm_enabled: bool,
    pub llm_api_base: String,
    pub llm_model: String,
    /// 留空表示保留原 API Key 不变；填写 "__CLEAR__" 表示清除已保存的 Key
    #[serde(default)]
    pub api_key: String,
    #[serde(default = "default_true")]
    pub disable_thinking: bool,
    pub tts_enabled: bool,
    pub tts_base_url: String,
}

fn mask_api_key(key: &str) -> String {
    let chars: Vec<char> = key.trim().chars().collect();
    if chars.is_empty() {
        return String::new();
    }
    if chars.len() <= 8 {
        return "****".to_string();
    }
    let head: String = chars[..4].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}****{tail}")
}

/// 前端调用 `trigger_pet_speech` 时提交的统一互动请求
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InteractionSpeechRequest {
    pub event_name: String,
    pub local_text: String,
    #[serde(default = "default_emotion_str")]
    pub default_emotion: String,
    #[serde(default)]
    pub prompt_hint: String,
    #[serde(default = "default_form_str")]
    pub form: String,
    #[serde(default = "default_true")]
    pub allow_ai: bool,
    #[serde(default = "default_true")]
    pub allow_voice: bool,
    #[serde(default = "default_sfx_str")]
    pub fallback_sfx: String,
    #[serde(default = "default_duration_ms")]
    pub duration_ms: u32,
}

fn default_emotion_str() -> String {
    "默认".to_string()
}
fn default_form_str() -> String {
    "full".to_string()
}
fn default_sfx_str() -> String {
    "poke".to_string()
}
fn default_duration_ms() -> u32 {
    3000
}
fn default_true() -> bool {
    true
}

/// 后端同步发往前端的最终字音到达事件 (`pet-sync-speech`)
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSpeechPayload {
    pub text: String,
    pub emotion: String,
    pub duration_ms: u32,
    /// "local" | "deepseek" | "mcp"
    pub source: String,
    /// true 表示后端已同毫秒启动 GPT-SoVITS WAV 播放；false 表示已降级（8-bit 或静音）
    pub voiced: bool,
    /// 本条语音真实锁定播放时长（ms），0 表示未播语音；前端据此在语音期间锁定不触发新文本
    pub voice_duration_ms: u64,
    /// 仅 MCP aemeath_react 时携带
    pub animation: Option<String>,
    pub badge: Option<String>,
    pub is_agent_react: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechTrace {
    pub event: String,
    pub text: String,
    pub emotion: String,
    pub source: String,
    pub voiced: bool,
    pub llm_ms: Option<u64>,
    pub tts_ms: Option<u64>,
    pub wav_bytes: usize,
    pub skip_reason: Option<String>,
    pub timestamp_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct M3HealthSnapshot {
    pub llm_configured: bool,
    pub llm_model: String,
    pub tts_configured: bool,
    pub tts_base_url: String,
    pub tts_emotions: Vec<String>,
    pub quiet_hours_active: bool,
    pub voice_window_count_15s: usize,
    pub last_speech: Option<SpeechTrace>,
}

/// 诊断端点 `POST /api/test-speech` 请求
#[cfg(feature = "agy-bridge")]
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestSpeechRequest {
    /// "llm_tts" | "tts_only" | "interaction"
    #[serde(default = "default_test_mode")]
    pub mode: String,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub emotion: Option<String>,
    #[serde(default)]
    pub prompt_hint: Option<String>,
    #[serde(default)]
    pub event_name: Option<String>,
    #[serde(default)]
    pub form: Option<String>,
    #[serde(default)]
    pub force_ai: bool,
    #[serde(default)]
    pub force_voice: bool,
    #[serde(default)]
    pub bypass_window: bool,
    /// 可选：测试离线退化时覆盖 TTS 地址（如 "http://127.0.0.1:19999"）
    #[serde(default)]
    pub override_tts_url: Option<String>,
    /// 可选：模拟全屏静音
    #[serde(default)]
    pub simulate_fullscreen: bool,
    /// 可选：模拟深夜静默
    #[serde(default)]
    pub simulate_quiet_hours: bool,
}

#[cfg(feature = "agy-bridge")]
fn default_test_mode() -> String {
    "llm_tts".to_string()
}

#[cfg(feature = "agy-bridge")]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestSpeechResult {
    pub ok: bool,
    pub text: String,
    pub emotion: String,
    pub source: String,
    pub voiced: bool,
    pub llm_ms: Option<u64>,
    pub tts_ms: Option<u64>,
    pub wav_bytes: usize,
    pub skip_reason: Option<String>,
    pub llm_error: Option<String>,
    pub tts_error: Option<String>,
    pub window_count_after: usize,
}

pub struct SpeechEngine {
    secrets: Mutex<LocalSecrets>,
    window_15s: Mutex<VecDeque<Instant>>,
    recent_ai_lines: Mutex<VecDeque<String>>,
    last_speech: Mutex<Option<SpeechTrace>>,
    generation: AtomicU64,
    rng_state: AtomicU64,
}

pub type SharedSpeech = Arc<SpeechEngine>;

impl SpeechEngine {
    pub fn new() -> Self {
        let seed = now_epoch_ms().wrapping_mul(6364136223846793005) ^ 0x9E37_79B9_7F4A_7C15;
        Self {
            secrets: Mutex::new(LocalSecrets::load_from_disk()),
            window_15s: Mutex::new(VecDeque::with_capacity(8)),
            recent_ai_lines: Mutex::new(VecDeque::with_capacity(6)),
            last_speech: Mutex::new(None),
            generation: AtomicU64::new(1),
            rng_state: AtomicU64::new(seed.max(1)),
        }
    }

    #[allow(dead_code)]
    pub fn reload_secrets(&self) {
        let fresh = LocalSecrets::load_from_disk();
        if let Ok(mut g) = self.secrets.lock() {
            *g = fresh;
        }
    }

    pub fn secrets_snapshot(&self) -> LocalSecrets {
        self.secrets
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    pub fn get_public_config(&self) -> PublicAiTtsConfig {
        let s = self.secrets_snapshot();
        PublicAiTtsConfig {
            llm_enabled: s.llm.enabled,
            llm_api_base: s.llm.api_base.clone(),
            llm_model: s.llm.model.clone(),
            has_api_key: !s.llm.api_key.is_empty(),
            api_key_hint: mask_api_key(&s.llm.api_key),
            disable_thinking: s.llm.disable_thinking,
            tts_enabled: s.tts.enabled,
            tts_base_url: s.tts.base_url.clone(),
            has_default_voice_ref: s.tts.emotions.contains_key("默认"),
            secrets_path_display: local_secrets_path().to_string_lossy().to_string(),
        }
    }

    pub fn update_public_config(
        &self,
        req: SaveAiTtsConfigRequest,
    ) -> Result<PublicAiTtsConfig, String> {
        let mut next = self.secrets_snapshot();
        let base = req.llm_api_base.trim().trim_end_matches('/').to_string();
        if !base.is_empty() {
            next.llm.api_base = base;
        }
        let model = req.llm_model.trim().to_string();
        if !model.is_empty() {
            next.llm.model = model;
        }
        let raw_key = req.api_key.trim();
        if raw_key == "__CLEAR__" {
            next.llm.api_key.clear();
        } else if !raw_key.is_empty() {
            next.llm.api_key = raw_key.to_string();
        }
        next.llm.enabled = req.llm_enabled && !next.llm.api_key.is_empty();
        next.llm.disable_thinking = req.disable_thinking;

        let tts_url = req.tts_base_url.trim().trim_end_matches('/').to_string();
        if !tts_url.is_empty() {
            next.tts.base_url = tts_url;
        }
        next.tts.enabled = req.tts_enabled;

        next.save_to_disk()?;
        if let Ok(mut g) = self.secrets.lock() {
            *g = next;
        }
        Ok(self.get_public_config())
    }

    pub fn next_generation(&self) -> u64 {
        self.generation.fetch_add(1, Ordering::SeqCst) + 1
    }

    pub fn current_generation(&self) -> u64 {
        self.generation.load(Ordering::SeqCst)
    }

    /// 取消所有正在后台合成但尚未播出的旧语音/吐槽请求（例如用户突然抓起/抛走小爱），绝不打断已开始播出的语音
    pub fn cancel_pending(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
    }

    /// 轻量 xorshift64* 返回 [0.0, 1.0)
    pub fn next_rand_f64(&self) -> f64 {
        loop {
            let cur = self.rng_state.load(Ordering::Relaxed);
            let mut x = cur ^ (now_epoch_nanos() & 0xFFFF);
            if x == 0 {
                x = 0xCAFE_BABE_1234_5678;
            }
            x ^= x >> 12;
            x ^= x << 25;
            x ^= x >> 27;
            if self
                .rng_state
                .compare_exchange_weak(cur, x, Ordering::Relaxed, Ordering::Relaxed)
                .is_ok()
            {
                let mixed = x.wrapping_mul(0x2545_F491_4F6C_DD1D);
                return ((mixed >> 11) as f64) / ((1u64 << 53) as f64);
            }
        }
    }

    pub fn prune_and_count_15s(&self) -> usize {
        let now = Instant::now();
        let cutoff = Duration::from_secs(VOICE_DECAY_WINDOW_SECS);
        if let Ok(mut w) = self.window_15s.lock() {
            while let Some(&front) = w.front() {
                if now.duration_since(front) > cutoff {
                    w.pop_front();
                } else {
                    break;
                }
            }
            w.len()
        } else {
            0
        }
    }

    pub fn record_voice_played(&self) -> usize {
        let now = Instant::now();
        let cutoff = Duration::from_secs(VOICE_DECAY_WINDOW_SECS);
        if let Ok(mut w) = self.window_15s.lock() {
            while let Some(&front) = w.front() {
                if now.duration_since(front) > cutoff {
                    w.pop_front();
                } else {
                    break;
                }
            }
            w.push_back(now);
            w.len()
        } else {
            0
        }
    }

    /// 方案 2 + 3 门控判定：返回 Ok(()) 允许走 TTS，Err(reason) 跳过语音
    pub fn decide_voice_gate(
        &self,
        cfg: &PetSettings,
        secrets: &LocalSecrets,
        is_fullscreen: bool,
        bypass_random: bool,
        bypass_window: bool,
        simulate_quiet: bool,
    ) -> Result<(), &'static str> {
        if !cfg.voice_enabled {
            return Err("voice_disabled");
        }
        if is_fullscreen {
            return Err("fullscreen_mute");
        }
        if simulate_quiet
            || (cfg.quiet_hours_enabled
                && is_current_time_in_quiet_hours(&cfg.quiet_start, &cfg.quiet_end))
        {
            return Err("quiet_hours");
        }
        if !secrets.tts_ready() {
            return Err("tts_not_configured");
        }

        let recent_count = self.prune_and_count_15s();
        if !bypass_window && recent_count >= 2 {
            return Err("window_decay_cap");
        }

        let eff_prob = if bypass_random {
            if !bypass_window && recent_count == 1 {
                0.65
            } else {
                1.0
            }
        } else {
            let base = cfg.voice_prob.clamp(0.0, 1.0);
            if recent_count == 0 {
                base
            } else {
                base * 0.35
            }
        };

        if eff_prob <= 0.0 {
            return Err("prob_zero");
        }
        if eff_prob < 1.0 && self.next_rand_f64() >= eff_prob {
            return Err("prob_skip");
        }
        Ok(())
    }

    pub fn push_recent_ai_line(&self, line: &str) {
        if let Ok(mut g) = self.recent_ai_lines.lock() {
            if g.len() >= 5 {
                g.pop_front();
            }
            g.push_back(line.to_string());
        }
    }

    pub fn recent_ai_lines_snapshot(&self) -> Vec<String> {
        self.recent_ai_lines
            .lock()
            .map(|g| g.iter().cloned().collect())
            .unwrap_or_default()
    }

    pub fn record_trace(&self, trace: SpeechTrace) {
        if let Ok(mut g) = self.last_speech.lock() {
            *g = Some(trace);
        }
    }

    pub fn health_snapshot(&self, cfg: &PetSettings) -> M3HealthSnapshot {
        let sec = self.secrets_snapshot();
        let mut emotions: Vec<String> = sec.tts.emotions.keys().cloned().collect();
        emotions.sort();
        let quiet_active = cfg.quiet_hours_enabled
            && is_current_time_in_quiet_hours(&cfg.quiet_start, &cfg.quiet_end);
        M3HealthSnapshot {
            llm_configured: sec.llm_ready(),
            llm_model: sec.llm.model.clone(),
            tts_configured: sec.tts_ready(),
            tts_base_url: sec.tts.base_url.clone(),
            tts_emotions: emotions,
            quiet_hours_active: quiet_active,
            voice_window_count_15s: self.prune_and_count_15s(),
            last_speech: self.last_speech.lock().ok().and_then(|g| g.clone()),
        }
    }
}

/// 严格情绪归一化（严禁「疑问」情绪）
pub fn normalize_emotion(raw: &str) -> &'static str {
    let t = raw.trim();
    match t {
        "默认" => "默认",
        "温柔" => "温柔",
        "开心" => "开心",
        "愤怒" => "愤怒",
        "悲伤" => "悲伤",
        "搞怪" => "搞怪",
        "无语" => "无语",
        // 绝对红线：永远拦截「疑问」
        "疑问" => "搞怪",
        _ => "默认",
    }
}

/// 清洗气泡文本供 GPT-SoVITS 朗读（去掉括号舞台动作与装饰符号，气泡本身仍保持原样美观显示）
pub fn clean_text_for_tts(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_paren: u32 = 0;
    for ch in raw.chars() {
        match ch {
            '(' | '（' | '[' | '【' => {
                in_paren += 1;
            }
            ')' | '）' | ']' | '】' => {
                in_paren = in_paren.saturating_sub(1);
            }
            _ if in_paren > 0 => {}
            '✦' | '✧' | '★' | '☆' | '♪' | '♫' | '♬' | '✨' | '💫' | '🎉' | '🔥' | '❄' | '⚡'
            | '💤' | '…' => {
                if ch == '…' {
                    out.push('，');
                }
            }
            '\r' | '\n' | '\t' => out.push(' '),
            _ => out.push(ch),
        }
    }
    let cleaned = out
        .replace("Zzz", "")
        .replace("zzz", "")
        .replace("ZZZ", "");
    let trimmed = cleaned.trim();
    // 限长防异常长句拖慢 TTS
    trimmed.chars().take(34).collect::<String>().trim().to_string()
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn now_epoch_nanos() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0)
}

pub fn parse_hhmm_minutes(s: &str) -> Option<u32> {
    let (h_s, m_s) = s.trim().split_once(':')?;
    let h = h_s.parse::<u32>().ok()?;
    let m = m_s.parse::<u32>().ok()?;
    if h < 24 && m < 60 {
        Some(h * 60 + m)
    } else {
        None
    }
}

pub fn is_minute_in_quiet_window(now_min: u32, start_str: &str, end_str: &str) -> bool {
    let (Some(start), Some(end)) = (parse_hhmm_minutes(start_str), parse_hhmm_minutes(end_str))
    else {
        return false;
    };
    if start == end {
        return false;
    }
    if start < end {
        now_min >= start && now_min < end
    } else {
        // 跨午夜，例如 23:30 ~ 07:30
        now_min >= start || now_min < end
    }
}

#[cfg(windows)]
fn current_local_minute_of_day() -> u32 {
    use windows_sys::Win32::Foundation::SYSTEMTIME;
    use windows_sys::Win32::System::SystemInformation::GetLocalTime;
    let mut st: SYSTEMTIME = unsafe { std::mem::zeroed() };
    unsafe {
        GetLocalTime(&mut st);
    }
    (st.wHour as u32) * 60 + (st.wMinute as u32)
}

#[cfg(not(windows))]
fn current_local_minute_of_day() -> u32 {
    12 * 60
}

/// 统一判定当前是否处于全局静音保护期（全屏游戏/视频 或 深夜静默时段）
pub fn is_audio_silenced(cfg: &PetSettings, any_fullscreen: bool) -> bool {
    if any_fullscreen {
        return true;
    }
    cfg.quiet_hours_enabled && is_current_time_in_quiet_hours(&cfg.quiet_start, &cfg.quiet_end)
}

pub fn is_current_time_in_quiet_hours(start_str: &str, end_str: &str) -> bool {
    is_minute_in_quiet_window(current_local_minute_of_day(), start_str, end_str)
}

fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
    for b in s.as_bytes() {
        let keep = matches!(b, b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~');
        if keep {
            out.push(*b as char);
        } else {
            out.push('%');
            const HEX: &[u8; 16] = b"0123456789ABCDEF";
            out.push(HEX[(b >> 4) as usize] as char);
            out.push(HEX[(b & 0x0F) as usize] as char);
        }
    }
    out
}

fn parse_http_url(url: &str) -> Option<(bool, String, u16, String)> {
    let trimmed = url.trim();
    let (is_https, rest) = if let Some(r) = trimmed.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = trimmed.strip_prefix("http://") {
        (false, r)
    } else {
        return None;
    };
    let (host_port, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], rest[idx..].to_string()),
        None => (rest, "/".to_string()),
    };
    let (host, port) = if let Some((h, p)) = host_port.rsplit_once(':') {
        let port_num = p.parse::<u16>().ok()?;
        (h.to_string(), port_num)
    } else {
        (host_port.to_string(), if is_https { 443 } else { 80 })
    };
    if host.is_empty() {
        return None;
    }
    Some((is_https, host, port, path))
}

fn decode_chunked_bytes(raw: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut pos = 0;
    while pos < raw.len() {
        let rel = raw[pos..].windows(2).position(|w| w == b"\r\n")?;
        let line = std::str::from_utf8(&raw[pos..pos + rel]).ok()?.trim();
        let hex_part = line.split(';').next()?.trim();
        let size = usize::from_str_radix(hex_part, 16).ok()?;
        pos += rel + 2;
        if size == 0 {
            return Some(out);
        }
        if pos + size + 2 > raw.len() {
            return None;
        }
        out.extend_from_slice(&raw[pos..pos + size]);
        pos += size + 2;
    }
    Some(out)
}

/// 150ms 探测 + HTTP/1.1 直连本机 GPT-SoVITS 合成完整 WAV（不缓存）
pub async fn synthesize_sovits_wav(
    tts_cfg: &TtsSecretConfig,
    override_base_url: Option<&str>,
    text: &str,
    emotion: &str,
) -> Result<(Vec<u8>, u64), String> {
    let speak_text = clean_text_for_tts(text);
    if speak_text.is_empty() {
        return Err("empty_tts_text".to_string());
    }

    let base_url = override_base_url.unwrap_or(tts_cfg.base_url.as_str());
    let (is_https, host, port, base_path) =
        parse_http_url(base_url).ok_or_else(|| format!("invalid_tts_url: {base_url}"))?;
    if is_https {
        return Err("tts_https_not_expected_on_loopback".to_string());
    }

    let norm_emo = normalize_emotion(emotion);
    let emo_cfg = tts_cfg
        .emotions
        .get(norm_emo)
        .or_else(|| tts_cfg.emotions.get("默认"))
        .ok_or_else(|| "missing_default_emotion_ref".to_string())?;

    let started = Instant::now();
    let connect_host = if host.eq_ignore_ascii_case("localhost") {
        "127.0.0.1"
    } else {
        host.as_str()
    };
    let addr = format!("{connect_host}:{port}");

    // 1) 150ms 极速探活（离线如游戏模式停掉 9880 时 0 延迟秒退）
    let mut stream = timeout(
        Duration::from_millis(tts_cfg.probe_timeout_ms),
        TcpStream::connect(&addr),
    )
    .await
    .map_err(|_| "tts_probe_timeout".to_string())?
    .map_err(|e| format!("tts_offline: {e}"))?;

    // 2) 直接复用探活连接发送 GET /tts（参数与本机 astrbot_plugin_GPT_SoVITS_config.json 1:1 对齐）
    let prefix = base_path.trim_end_matches('/');
    let query = format!(
        "text={}&text_lang=zh&ref_audio_path={}&prompt_text={}&prompt_lang=zh&top_k=12&top_p=0.92&temperature=0.85&text_split_method=cut2&batch_size=5&batch_threshold=0.75&split_bucket=true&speed_factor={:.2}&fragment_interval={:.2}&streaming_mode=false&seed=-1&parallel_infer=true&repetition_penalty=1.35&media_type=wav",
        percent_encode(&speak_text),
        percent_encode(&emo_cfg.ref_audio_path),
        percent_encode(&emo_cfg.prompt_text),
        emo_cfg.speed_factor,
        emo_cfg.fragment_interval
    );
    let req_bytes = format!(
        "GET {prefix}/tts?{query} HTTP/1.1\r\nHost: {host}:{port}\r\nAccept: audio/wav, */*\r\nConnection: close\r\n\r\n"
    );

    let synth_deadline = Duration::from_millis(tts_cfg.synth_timeout_ms);
    let resp_raw = timeout(synth_deadline, async {
        stream
            .write_all(req_bytes.as_bytes())
            .await
            .map_err(|e| format!("tts_write_err: {e}"))?;
        let mut buf = Vec::with_capacity(96 * 1024);
        let mut chunk = [0u8; 8192];
        loop {
            let n = stream
                .read(&mut chunk)
                .await
                .map_err(|e| format!("tts_read_err: {e}"))?;
            if n == 0 {
                break;
            }
            if buf.len() + n > MAX_TTS_WAV_BYTES {
                return Err("tts_wav_too_large".to_string());
            }
            buf.extend_from_slice(&chunk[..n]);
        }
        Ok::<Vec<u8>, String>(buf)
    })
    .await
    .map_err(|_| "tts_synth_timeout".to_string())??;

    let hdr_end = resp_raw
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or_else(|| "tts_malformed_http".to_string())?;
    let head = String::from_utf8_lossy(&resp_raw[..hdr_end]);
    let status_line = head.lines().next().unwrap_or("");
    if !status_line.contains(" 200 ") {
        return Err(format!("tts_http_status: {status_line}"));
    }

    let is_chunked = head.lines().any(|l| {
        let lower = l.to_ascii_lowercase();
        lower.starts_with("transfer-encoding:") && lower.contains("chunked")
    });
    let body_slice = &resp_raw[hdr_end + 4..];
    let wav = if is_chunked {
        decode_chunked_bytes(body_slice).ok_or_else(|| "tts_chunked_decode_err".to_string())?
    } else {
        body_slice.to_vec()
    };

    if !sound::is_valid_wav(&wav) {
        return Err(format!("tts_invalid_wav_bytes(len={})", wav.len()));
    }

    let elapsed = started.elapsed().as_millis() as u64;
    Ok((wav, elapsed))
}

#[cfg(windows)]
fn to_wide_null(s: &str) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    std::ffi::OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

#[cfg(windows)]
struct WinHttpGuard(*mut c_void);

#[cfg(windows)]
impl Drop for WinHttpGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                windows_sys::Win32::Networking::WinHttp::WinHttpCloseHandle(self.0);
            }
        }
    }
}

#[cfg(windows)]
fn winhttp_post_json(
    url: &str,
    api_key: &str,
    body_json: &str,
    timeout_ms: u64,
) -> Result<(u32, String), String> {
    use windows_sys::Win32::Networking::WinHttp::{
        WinHttpConnect, WinHttpOpen, WinHttpOpenRequest, WinHttpQueryDataAvailable,
        WinHttpQueryHeaders, WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest,
        WinHttpSetTimeouts, WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_ACCESS_TYPE_NO_PROXY,
        WINHTTP_FLAG_SECURE, WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_STATUS_CODE,
    };

    let (is_https, host, port, path) =
        parse_http_url(url).ok_or_else(|| format!("invalid_llm_url: {url}"))?;
    let agent_w = to_wide_null("AemeathDesktop/1.0");
    let host_w = to_wide_null(&host);
    let path_w = to_wide_null(&path);
    let method_w = to_wide_null("POST");

    let mut session_raw = unsafe {
        WinHttpOpen(
            agent_w.as_ptr(),
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            std::ptr::null(),
            std::ptr::null(),
            0,
        )
    };
    if session_raw.is_null() {
        session_raw = unsafe {
            WinHttpOpen(
                agent_w.as_ptr(),
                WINHTTP_ACCESS_TYPE_NO_PROXY,
                std::ptr::null(),
                std::ptr::null(),
                0,
            )
        };
    }
    if session_raw.is_null() {
        return Err("winhttp_open_failed".to_string());
    }
    let session = WinHttpGuard(session_raw);

    let t = (timeout_ms as i32).clamp(1000, 15000);
    unsafe {
        WinHttpSetTimeouts(session.0, t, t, t, t);
    }

    let connect_raw = unsafe { WinHttpConnect(session.0, host_w.as_ptr(), port, 0) };
    if connect_raw.is_null() {
        return Err("winhttp_connect_failed".to_string());
    }
    let connect = WinHttpGuard(connect_raw);

    let flags = if is_https { WINHTTP_FLAG_SECURE } else { 0 };
    let request_raw = unsafe {
        WinHttpOpenRequest(
            connect.0,
            method_w.as_ptr(),
            path_w.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            flags,
        )
    };
    if request_raw.is_null() {
        return Err("winhttp_open_request_failed".to_string());
    }
    let request = WinHttpGuard(request_raw);

    let headers_str = format!(
        "Content-Type: application/json\r\nAccept: application/json\r\nAuthorization: Bearer {api_key}\r\n"
    );
    let headers_w = to_wide_null(&headers_str);
    let headers_len = (headers_w.len() - 1) as u32;
    let body_bytes = body_json.as_bytes();

    let sent = unsafe {
        WinHttpSendRequest(
            request.0,
            headers_w.as_ptr(),
            headers_len,
            body_bytes.as_ptr() as *const c_void,
            body_bytes.len() as u32,
            body_bytes.len() as u32,
            0,
        )
    };
    if sent == 0 {
        return Err("winhttp_send_failed".to_string());
    }

    let recv = unsafe { WinHttpReceiveResponse(request.0, std::ptr::null_mut()) };
    if recv == 0 {
        return Err("winhttp_receive_failed".to_string());
    }

    let mut status_code: u32 = 0;
    let mut status_len: u32 = std::mem::size_of::<u32>() as u32;
    unsafe {
        WinHttpQueryHeaders(
            request.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            std::ptr::null(),
            (&mut status_code as *mut u32) as *mut c_void,
            &mut status_len,
            std::ptr::null_mut(),
        );
    }

    let mut out = Vec::with_capacity(2048);
    loop {
        let mut avail: u32 = 0;
        let q = unsafe { WinHttpQueryDataAvailable(request.0, &mut avail) };
        if q == 0 || avail == 0 {
            break;
        }
        let to_read = (avail as usize).min(16384);
        if out.len() + to_read > MAX_LLM_RESP_BYTES {
            break;
        }
        let mut buf = vec![0u8; to_read];
        let mut read_n: u32 = 0;
        let r = unsafe {
            WinHttpReadData(
                request.0,
                buf.as_mut_ptr() as *mut c_void,
                to_read as u32,
                &mut read_n,
            )
        };
        if r == 0 || read_n == 0 {
            break;
        }
        out.extend_from_slice(&buf[..read_n as usize]);
    }

    Ok((status_code, String::from_utf8_lossy(&out).to_string()))
}

#[cfg(not(windows))]
fn winhttp_post_json(
    _url: &str,
    _api_key: &str,
    _body_json: &str,
    _timeout_ms: u64,
) -> Result<(u32, String), String> {
    Err("winhttp_only_on_windows".to_string())
}

/// 从 DeepSeek / OpenAI 响应中提取并严格校验 {text, emotion}
pub fn parse_llm_json_reply(raw_content: &str) -> Option<(String, &'static str)> {
    let trimmed = raw_content.trim();
    let stripped = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```"))
        .map(|s| s.trim_end_matches("```").trim())
        .unwrap_or(trimmed);

    let json_slice = if let (Some(a), Some(b)) = (stripped.find('{'), stripped.rfind('}')) {
        if b > a {
            &stripped[a..=b]
        } else {
            stripped
        }
    } else {
        stripped
    };

    let v: serde_json::Value = serde_json::from_str(json_slice).ok()?;
    let raw_text = v.get("text")?.as_str()?.trim();
    if raw_text.is_empty() {
        return None;
    }
    // 剥离模型偶发生成的括号动作描写并限制在 26 字内
    let mut clean = String::new();
    let mut depth = 0u32;
    for ch in raw_text.chars() {
        match ch {
            '(' | '（' => depth += 1,
            ')' | '）' => depth = depth.saturating_sub(1),
            _ if depth == 0 => clean.push(ch),
            _ => {}
        }
    }
    let final_text: String = clean.trim().chars().take(26).collect();
    if final_text.is_empty() {
        return None;
    }
    let emo = normalize_emotion(v.get("emotion").and_then(|e| e.as_str()).unwrap_or("默认"));
    Some((final_text, emo))
}

/// 异步请求 DeepSeek 非思考模型生成爱弥斯短句与情绪
pub async fn generate_deepseek_reply(
    llm: &LlmSecretConfig,
    event_name: &str,
    prompt_hint: &str,
    form: &str,
    foreground_app: &str,
    recent_lines: &[String],
) -> Result<(String, &'static str, u64), String> {
    if !llm.enabled || llm.api_key.is_empty() {
        return Err("llm_not_configured".to_string());
    }
    let url = format!("{}/chat/completions", llm.api_base.trim_end_matches('/'));
    let form_cn = if form == "mini" {
        "Q版小爱（在任务栏上）"
    } else {
        "飞行雪绒（空中浮游）"
    };
    let avoid_hint = if recent_lines.is_empty() {
        String::new()
    } else {
        format!("\n最近刚说过的话（请换个花样不要重复）：{}", recent_lines.join(" / "))
    };
    let user_msg = format!(
        "当前形态：{form_cn}\n前台应用：{foreground_app}\n互动事件：{event_name}\n场景提示：{prompt_hint}{avoid_hint}"
    );

    let mut req_obj = serde_json::json!({
        "model": llm.model,
        "messages": [
            { "role": "system", "content": AEMEATH_SYSTEM_PROMPT },
            { "role": "user", "content": user_msg }
        ],
        "temperature": llm.temperature,
        "max_tokens": llm.max_tokens.clamp(32, 120),
        "response_format": { "type": "json_object" }
    });
    if llm.disable_thinking {
        req_obj["thinking"] = serde_json::json!({ "type": "disabled" });
    }

    let body_str = req_obj.to_string();
    let api_key = llm.api_key.clone();
    let timeout_ms = llm.timeout_ms;
    let started = Instant::now();

    let (status, resp_text) = timeout(
        Duration::from_millis(timeout_ms + 400),
        tokio::task::spawn_blocking(move || winhttp_post_json(&url, &api_key, &body_str, timeout_ms)),
    )
    .await
    .map_err(|_| "llm_timeout".to_string())?
    .map_err(|e| format!("llm_join_err: {e}"))??;

    if !(200..300).contains(&status) {
        return Err(format!("llm_http_{status}"));
    }

    let parsed: serde_json::Value =
        serde_json::from_str(&resp_text).map_err(|_| "llm_invalid_response_json".to_string())?;
    let content = parsed
        .pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "llm_missing_content".to_string())?;

    let (text, emo) = parse_llm_json_reply(content)
        .ok_or_else(|| format!("llm_unparseable_reply: {}", content.chars().take(60).collect::<String>()))?;

    Ok((text, emo, started.elapsed().as_millis() as u64))
}

fn resolve_fallback_sfx(requested: &str, emotion: &str, badge: Option<&str>) -> Option<&'static str> {
    if requested == "none" {
        return None;
    }
    if let Some(b) = badge {
        match b {
            "ready" => return Some("ready"),
            "blocked" => return Some("blocked"),
            "needs_input" => return Some("needs_input"),
            _ => {}
        }
    }
    match requested {
        "ready" => Some("ready"),
        "needs_input" => Some("needs_input"),
        "blocked" => Some("blocked"),
        "boing" => Some("boing"),
        "bonk" => Some("bonk"),
        "poke" => Some("poke"),
        _ => match emotion {
            "开心" => Some("ready"),
            "愤怒" => Some("blocked"),
            _ => Some("poke"),
        },
    }
}

/// 异步执行桌面日常互动（70% 本地 + 30% DeepSeek 非思考 + 方案 2/3 语音随机化 + 同步字音到达）
pub fn spawn_interaction_speech(
    app: AppHandle,
    settings: SharedSettings,
    system: SharedSystem,
    speech: SharedSpeech,
    req: InteractionSpeechRequest,
) {
    // 语音播放期间严格锁定：不再触发任何新的互动文本或排队请求
    if sound::is_voice_playing() {
        return;
    }
    let gen = speech.next_generation();
    tauri::async_runtime::spawn(async move {
        if sound::is_voice_playing() {
            return;
        }
        let cfg = settings.lock().map(|g| g.clone()).unwrap_or_default();
        let sys_snap = system.lock().map(|g| g.clone()).unwrap_or_default();
        let secrets = speech.secrets_snapshot();

        let mut final_text = req.local_text.clone();
        let mut final_emotion: &'static str = normalize_emotion(&req.default_emotion);
        let mut source = "local".to_string();
        let mut llm_ms: Option<u64> = None;

        // 1) 70% 本地 vs 30% DeepSeek 非思考决策
        let ai_prob = cfg.ai_reply_prob.clamp(0.0, 1.0);
        let want_ai = req.allow_ai
            && secrets.llm_ready()
            && !req.prompt_hint.trim().is_empty()
            && ai_prob > 0.0
            && (ai_prob >= 1.0 || speech.next_rand_f64() < ai_prob);

        if want_ai {
            let recent = speech.recent_ai_lines_snapshot();
            match generate_deepseek_reply(
                &secrets.llm,
                &req.event_name,
                &req.prompt_hint,
                &req.form,
                &sys_snap.foreground_app,
                &recent,
            )
            .await
            {
                Ok((ai_text, ai_emo, ms)) => {
                    final_text = ai_text.clone();
                    final_emotion = ai_emo;
                    source = "deepseek".to_string();
                    llm_ms = Some(ms);
                    speech.push_recent_ai_line(&ai_text);
                }
                Err(_) => {
                    // 断网/超时/限流静默退回本地句库，0 弹窗打扰
                }
            }
        }

        // 若等待期间已有更新的互动进来或已有语音开始播放，立刻作废旧结果
        if speech.current_generation() != gen || sound::is_voice_playing() {
            return;
        }

        // 2) 方案 2 + 3 语音门控与同步字音合成
        let mut voiced = false;
        let mut voice_duration_ms: u64 = 0;
        let mut tts_ms: Option<u64> = None;
        let mut wav_bytes: usize = 0;
        let mut skip_reason: Option<String> = None;

        if !req.allow_voice {
            skip_reason = Some("voice_not_requested".to_string());
        } else {
            match speech.decide_voice_gate(
                &cfg,
                &secrets,
                sys_snap.any_fullscreen,
                false,
                false,
                false,
            ) {
                Ok(()) => match synthesize_sovits_wav(&secrets.tts, None, &final_text, final_emotion).await {
                    Ok((wav, ms)) => {
                        if speech.current_generation() != gen || sound::is_voice_playing() {
                            return;
                        }
                        wav_bytes = wav.len();
                        tts_ms = Some(ms);
                        // 同步到达：WAV 放音与气泡显示在同一毫秒触发！
                        if let Some(lock_ms) = sound::play_wav_bytes(wav) {
                            voiced = true;
                            voice_duration_ms = lock_ms;
                            speech.record_voice_played();
                        } else {
                            skip_reason = Some("play_wav_failed".to_string());
                        }
                    }
                    Err(e) => {
                        skip_reason = Some(e);
                    }
                },
                Err(reason) => {
                    skip_reason = Some(reason.to_string());
                }
            }
        }

        if speech.current_generation() != gen || (!voiced && sound::is_voice_playing()) {
            return;
        }

        // 若未播真人语音，则按需退化播无版权 8-bit 提示音（同步遵守全屏静音与深夜静默！）
        if !voiced && cfg.sound_enabled && !is_audio_silenced(&cfg, sys_snap.any_fullscreen) {
            if let Some(sfx) = resolve_fallback_sfx(&req.fallback_sfx, final_emotion, None) {
                let _ = sound::play_builtin_sfx(sfx);
            }
        }

        let bubble_ms = req
            .duration_ms
            .clamp(1600, 6000)
            .max((voice_duration_ms as u32).saturating_add(300));

        let _ = app.emit(
            "pet-sync-speech",
            SyncSpeechPayload {
                text: final_text.clone(),
                emotion: final_emotion.to_string(),
                duration_ms: bubble_ms,
                source: source.clone(),
                voiced,
                voice_duration_ms,
                animation: None,
                badge: None,
                is_agent_react: false,
            },
        );

        speech.record_trace(SpeechTrace {
            event: req.event_name,
            text: final_text,
            emotion: final_emotion.to_string(),
            source,
            voiced,
            llm_ms,
            tts_ms,
            wav_bytes,
            skip_reason,
            timestamp_ms: now_epoch_ms(),
        });
    });
}

/// 异步执行 MCP `aemeath_react`（支持同步 GPT-SoVITS 语音 + 离线秒退 8-bit；语音播放期间同样不覆盖当前文本）
#[cfg(feature = "agy-bridge")]
pub fn spawn_agent_react_speech(
    app: AppHandle,
    settings: SharedSettings,
    system: SharedSystem,
    speech: SharedSpeech,
    req: ReactPayload,
) {
    if sound::is_voice_playing() {
        return;
    }
    let gen = speech.next_generation();
    tauri::async_runtime::spawn(async move {
        if sound::is_voice_playing() {
            return;
        }
        let cfg = settings.lock().map(|g| g.clone()).unwrap_or_default();
        let sys_snap = system.lock().map(|g| g.clone()).unwrap_or_default();
        let secrets = speech.secrets_snapshot();

        let final_emotion = normalize_emotion(&req.emotion);
        let mut voiced = false;
        let mut voice_duration_ms: u64 = 0;
        let mut tts_ms: Option<u64> = None;
        let mut wav_bytes: usize = 0;
        let mut skip_reason: Option<String> = None;

        if !req.speak {
            skip_reason = Some("speak_false".to_string());
        } else {
            // MCP 主动驱动且 speak=true 时，绕过 45% 随机掷骰，但仍严格受语音总开关、全屏静音、深夜静音与 15s 连刷上限保护
            match speech.decide_voice_gate(
                &cfg,
                &secrets,
                sys_snap.any_fullscreen,
                true,
                false,
                false,
            ) {
                Ok(()) => match synthesize_sovits_wav(&secrets.tts, None, &req.text, final_emotion).await {
                    Ok((wav, ms)) => {
                        if speech.current_generation() != gen || sound::is_voice_playing() {
                            return;
                        }
                        wav_bytes = wav.len();
                        tts_ms = Some(ms);
                        if let Some(lock_ms) = sound::play_wav_bytes(wav) {
                            voiced = true;
                            voice_duration_ms = lock_ms;
                            speech.record_voice_played();
                        } else {
                            skip_reason = Some("play_wav_failed".to_string());
                        }
                    }
                    Err(e) => {
                        skip_reason = Some(e);
                    }
                },
                Err(reason) => {
                    skip_reason = Some(reason.to_string());
                }
            }
        }

        if speech.current_generation() != gen || (!voiced && sound::is_voice_playing()) {
            return;
        }

        if !voiced && req.speak && cfg.sound_enabled && !is_audio_silenced(&cfg, sys_snap.any_fullscreen) {
            if let Some(sfx) = resolve_fallback_sfx("auto", final_emotion, Some(&req.badge)) {
                let _ = sound::play_builtin_sfx(sfx);
            }
        }

        let bubble_ms = 3600u32.max((voice_duration_ms as u32).saturating_add(300));

        let _ = app.emit(
            "pet-sync-speech",
            SyncSpeechPayload {
                text: req.text.clone(),
                emotion: final_emotion.to_string(),
                duration_ms: bubble_ms,
                source: "mcp".to_string(),
                voiced,
                voice_duration_ms,
                animation: Some(req.animation),
                badge: Some(req.badge),
                is_agent_react: true,
            },
        );

        speech.record_trace(SpeechTrace {
            event: "aemeath_react".to_string(),
            text: req.text,
            emotion: final_emotion.to_string(),
            source: "mcp".to_string(),
            voiced,
            llm_ms: None,
            tts_ms,
            wav_bytes,
            skip_reason,
            timestamp_ms: now_epoch_ms(),
        });
    });
}

/// 供 `POST /api/test-speech` 执行端到端真机诊断验收（返回完整耗时与字节统计）
#[cfg(feature = "agy-bridge")]
pub async fn run_speech_diagnostic(
    app: &AppHandle,
    settings: &SharedSettings,
    system: &SharedSystem,
    speech: &SharedSpeech,
    req: TestSpeechRequest,
) -> TestSpeechResult {
    let cfg = settings.lock().map(|g| g.clone()).unwrap_or_default();
    let sys_snap = system.lock().map(|g| g.clone()).unwrap_or_default();
    let secrets = speech.secrets_snapshot();
    let is_fs = sys_snap.any_fullscreen || req.simulate_fullscreen;

    let mut final_text = req
        .text
        .clone()
        .unwrap_or_else(|| "主人，M3 字音同步测试一切正常✦".to_string());
    let mut final_emotion: &'static str =
        normalize_emotion(req.emotion.as_deref().unwrap_or("开心"));
    let mut source = "local".to_string();
    let mut llm_ms: Option<u64> = None;
    let mut llm_error: Option<String> = None;

    let run_llm = req.mode == "llm_tts" || req.force_ai;
    if run_llm {
        let recent = speech.recent_ai_lines_snapshot();
        let ev = req.event_name.as_deref().unwrap_or("poke");
        let hint = req
            .prompt_hint
            .as_deref()
            .unwrap_or("主人刚刚轻戳了爱弥斯一下，用俏皮可爱的口吻回应主人一句。");
        let form = req.form.as_deref().unwrap_or("full");
        match generate_deepseek_reply(
            &secrets.llm,
            ev,
            hint,
            form,
            &sys_snap.foreground_app,
            &recent,
        )
        .await
        {
            Ok((t, e, ms)) => {
                final_text = t.clone();
                final_emotion = e;
                source = "deepseek".to_string();
                llm_ms = Some(ms);
                speech.push_recent_ai_line(&t);
            }
            Err(e) => {
                llm_error = Some(e);
            }
        }
    }

    let mut voiced = false;
    let mut voice_duration_ms: u64 = 0;
    let mut tts_ms: Option<u64> = None;
    let mut wav_bytes: usize = 0;
    let mut skip_reason: Option<String> = None;
    let mut tts_error: Option<String> = None;

    if sound::is_voice_playing() {
        skip_reason = Some("voice_playing_busy".to_string());
    } else {
        match speech.decide_voice_gate(
            &cfg,
            &secrets,
            is_fs,
            req.force_voice,
            req.bypass_window,
            req.simulate_quiet_hours,
        ) {
            Ok(()) => {
                match synthesize_sovits_wav(
                    &secrets.tts,
                    req.override_tts_url.as_deref(),
                    &final_text,
                    final_emotion,
                )
                .await
                {
                    Ok((wav, ms)) => {
                        wav_bytes = wav.len();
                        tts_ms = Some(ms);
                        if let Some(lock_ms) = sound::play_wav_bytes(wav) {
                            voiced = true;
                            voice_duration_ms = lock_ms;
                            speech.record_voice_played();
                        } else {
                            tts_error = Some("play_wav_busy_or_failed".to_string());
                            skip_reason = Some("voice_playing_busy".to_string());
                        }
                    }
                    Err(e) => {
                        tts_error = Some(e.clone());
                        skip_reason = Some(e);
                    }
                }
            }
            Err(reason) => {
                skip_reason = Some(reason.to_string());
            }
        }
    }

    if !voiced && cfg.sound_enabled && !is_fs && !sound::is_voice_playing() {
        if let Some(sfx) = resolve_fallback_sfx("auto", final_emotion, None) {
            let _ = sound::play_builtin_sfx(sfx);
        }
    }

    if !sound::is_voice_playing() || voiced {
        let bubble_ms = 3600u32.max((voice_duration_ms as u32).saturating_add(300));
        let _ = app.emit(
            "pet-sync-speech",
            SyncSpeechPayload {
                text: final_text.clone(),
                emotion: final_emotion.to_string(),
                duration_ms: bubble_ms,
                source: source.clone(),
                voiced,
                voice_duration_ms,
                animation: None,
                badge: None,
                is_agent_react: false,
            },
        );
    }

    let win_count = speech.prune_and_count_15s();
    speech.record_trace(SpeechTrace {
        event: format!("test:{}", req.mode),
        text: final_text.clone(),
        emotion: final_emotion.to_string(),
        source: source.clone(),
        voiced,
        llm_ms,
        tts_ms,
        wav_bytes,
        skip_reason: skip_reason.clone(),
        timestamp_ms: now_epoch_ms(),
    });

    TestSpeechResult {
        ok: true,
        text: final_text,
        emotion: final_emotion.to_string(),
        source,
        voiced,
        llm_ms,
        tts_ms,
        wav_bytes,
        skip_reason,
        llm_error,
        tts_error,
        window_count_after: win_count,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_emotion_redline_blocks_yiwen() {
        assert_eq!(normalize_emotion("疑问"), "搞怪");
        assert_eq!(normalize_emotion("开心"), "开心");
        assert_eq!(normalize_emotion("未知标签"), "默认");
        for e in ALLOWED_EMOTIONS {
            assert_eq!(normalize_emotion(e), e);
        }
    }

    #[test]
    fn test_quiet_hours_cross_midnight() {
        assert!(is_minute_in_quiet_window(23 * 60 + 30, "23:30", "07:30"));
        assert!(is_minute_in_quiet_window(2 * 60 + 15, "23:30", "07:30"));
        assert!(!is_minute_in_quiet_window(7 * 60 + 30, "23:30", "07:30"));
        assert!(!is_minute_in_quiet_window(21 * 60, "23:30", "07:30"));
        assert!(is_minute_in_quiet_window(3 * 60, "01:00", "06:00"));
        assert!(!is_minute_in_quiet_window(8 * 60, "01:00", "06:00"));
    }

    #[test]
    fn test_clean_tts_text() {
        assert_eq!(
            clean_text_for_tts("（开心挥手）主人回来啦✦…Zzz"),
            "主人回来啦，"
        );
        assert_eq!(clean_text_for_tts("滑板出击！呼呼~♪"), "滑板出击！呼呼~");
    }

    #[test]
    fn test_parse_llm_json_strips_markdown_and_yiwen() {
        let raw = "```json\n{\"text\":\"(歪头)主人怎么又戳我啦~\",\"emotion\":\"疑问\"}\n```";
        let (t, e) = parse_llm_json_reply(raw).expect("should parse");
        assert_eq!(t, "主人怎么又戳我啦~");
        assert_eq!(e, "搞怪");
    }

    #[test]
    fn test_decode_chunked() {
        let raw = b"4\r\nRIFF\r\n4\r\nWAVE\r\n0\r\n\r\n";
        let out = decode_chunked_bytes(raw).expect("chunked");
        assert_eq!(out, b"RIFFWAVE");
    }

    #[test]
    fn test_window_decay_caps_at_two() {
        let eng = SpeechEngine::new();
        let mut sec = LocalSecrets::default();
        sec.tts.enabled = true;
        sec.tts.emotions.insert(
            "默认".to_string(),
            EmotionRefConfig {
                ref_audio_path: "a.wav".to_string(),
                prompt_text: "hi".to_string(),
                speed_factor: 1.0,
                fragment_interval: 0.2,
            },
        );
        let mut cfg = PetSettings::default();
        cfg.quiet_hours_enabled = false;
        cfg.voice_prob = 1.0;

        assert!(eng.decide_voice_gate(&cfg, &sec, false, true, false, false).is_ok());
        eng.record_voice_played();
        eng.record_voice_played();
        // 15s 内第 3 次必须被滑窗衰减封顶拦截
        assert_eq!(
            eng.decide_voice_gate(&cfg, &sec, false, true, false, false),
            Err("window_decay_cap")
        );
    }
}
