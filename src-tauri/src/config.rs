use std::fs;
use std::path::PathBuf;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DispatchModelOption {
    pub label: String,
    /// 空字符串 "" 表示跟随 Antigravity 官方当前默认模型（随版本自动换代）
    pub model_id: String,
}

pub fn default_dispatch_models() -> Vec<DispatchModelOption> {
    vec![
        DispatchModelOption {
            label: "官方默认".to_string(),
            model_id: String::new(),
        },
        DispatchModelOption {
            label: "氦基米".to_string(),
            model_id: "gemini-helium-medium".to_string(),
        },
        DispatchModelOption {
            label: "氖基米".to_string(),
            model_id: "gemini-4-neon-medium".to_string(),
        },
        DispatchModelOption {
            label: "碳基米".to_string(),
            model_id: "gemini-4-carbon-medium".to_string(),
        },
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PetSettings {
    /// 用户档位缩放（0.75 轻波级 / 1.0 巨浪级默认 / 1.25 怒涛级 / 1.5 海啸级）
    pub scale: f64,
    pub opacity: f64,
    pub topmost: bool,
    pub form_lock: bool,
    pub auto_patrol: bool,
    /// 飞行雪绒躲在屏幕左右侧边栏时，是否启用定时自动出门巡游（默认开）
    pub edge_dock_outing: bool,
    /// "auto" (智能混用) | "skateboard" (仅滑板) | "hop" (仅跳跃)
    pub mini_move_mode: String,
    /// 小爱向上拉动变为飞行雪绒的屏幕高度比例：0.25 (1/4) | 0.5 (1/2) | 0.75 (3/4) | 1.0 (不通过拉动变身)
    pub mini_lift_ratio: f64,
    /// 是否开启小爱斜向抛射与壁/地 Q 弹弹射效果（默认开）
    pub throw_bounce_enabled: bool,
    /// 方案 C：空闲多少分钟后飞行雪绒飞底变小爱入睡（默认 10 分钟）
    pub auto_sleep_min: u32,
    /// 方案 D：自主低频变身彩蛋开关（默认开）
    pub autonomous_morph_egg: bool,
    /// 仅小爱形态：打字频率感知开关（飞行雪绒形态绝不参与打字与眩晕）
    pub key_interact: bool,
    /// 无版权 8-bit 音效开关
    pub sound_enabled: bool,
    /// M3: 爱弥斯 GPT-SoVITS 实时语音总开关（离线自动 0 延迟退化 8-bit 提示音）
    pub voice_enabled: bool,
    /// M3: 方案 2 语音触发基础概率（0.0 ~ 1.0，默认 0.45，配合 15s 滑窗衰减）
    pub voice_prob: f64,
    /// M3: 方案 3 深夜静默开关（默认开启，23:30 ~ 07:30 自动静音）
    pub quiet_hours_enabled: bool,
    pub quiet_start: String,
    pub quiet_end: String,
    /// M3: 互动反馈调用 DeepSeek 非思考 AI 的比例（0.0 ~ 1.0，默认 0.30 即 70% 本地 + 30% AI）
    pub ai_reply_prob: f64,
    /// Windows 开机自启（写入 HKCU\...\Run）
    pub auto_start: bool,
    /// 弹窗外观主题："light" (樱粉暖白，默认) | "dark" (玫瑰深暮)
    pub ui_theme: String,
    /// 仅在桌面显示：不置顶且贴桌面层，全屏游戏/应用时自动隐藏主窗避免干扰画面或影响插帧
    pub desktop_only: bool,
    /// 全屏应用/游戏时自动屏蔽鼠标
    pub fullscreen_click_through: bool,
    /// 全程屏蔽鼠标（纯观赏防误触，可通过系统托盘或反重力控制台随时恢复）
    pub always_click_through: bool,
    /// 悬浮派活窗默认选中的模型 ID（"" 表示跟随 Antigravity 官方当前默认）
    pub dispatch_default_model: String,
    /// 悬浮派活窗可配置模型列表（用户可直接编辑 settings.json 增删未来任意新模型，无需重编译）
    pub dispatch_models: Vec<DispatchModelOption>,
    /// 记住上次形态 ("full" 飞行雪绒 | "mini" 小爱)
    pub last_form: String,
    pub last_x: Option<i32>,
    pub last_y: Option<i32>,
}

impl Default for PetSettings {
    fn default() -> Self {
        Self {
            scale: 1.0,
            opacity: 1.0,
            topmost: true,
            form_lock: false,
            auto_patrol: true,
            edge_dock_outing: true,
            mini_move_mode: "auto".to_string(),
            mini_lift_ratio: 0.25,
            throw_bounce_enabled: true,
            auto_sleep_min: 10,
            autonomous_morph_egg: true,
            key_interact: true,
            sound_enabled: true,
            voice_enabled: true,
            voice_prob: 0.45,
            quiet_hours_enabled: true,
            quiet_start: "23:30".to_string(),
            quiet_end: "07:30".to_string(),
            ai_reply_prob: 0.30,
            auto_start: false,
            ui_theme: "light".to_string(),
            desktop_only: false,
            fullscreen_click_through: false,
            always_click_through: false,
            dispatch_default_model: String::new(),
            dispatch_models: default_dispatch_models(),
            last_form: "full".to_string(),
            last_x: None,
            last_y: None,
        }
    }
}

impl PetSettings {
    pub fn sanitize(&mut self) {
        self.scale = self.scale.clamp(0.6, 1.6);
        self.opacity = self.opacity.clamp(0.35, 1.0);
        // 与「仅在桌面显示」保持单一真相源：关闭仅桌面显示时自动恢复置顶
        if !self.desktop_only {
            self.topmost = true;
        }
        if !matches!(self.mini_move_mode.as_str(), "auto" | "skateboard" | "hop") {
            self.mini_move_mode = "auto".to_string();
        }
        // 吸附到合法的 4 个档位：0.25 / 0.5 / 0.75 / 1.0
        let allowed_ratios = [0.25_f64, 0.5_f64, 0.75_f64, 1.0_f64];
        self.mini_lift_ratio = allowed_ratios
            .iter()
            .copied()
            .min_by(|a, b| {
                (a - self.mini_lift_ratio)
                    .abs()
                    .total_cmp(&(b - self.mini_lift_ratio).abs())
            })
            .unwrap_or(0.25);
        if !matches!(self.ui_theme.as_str(), "light" | "dark") {
            self.ui_theme = "light".to_string();
        }
        if !matches!(self.last_form.as_str(), "full" | "mini") {
            self.last_form = "full".to_string();
        }
        self.auto_sleep_min = self.auto_sleep_min.clamp(1, 120);
        self.voice_prob = self.voice_prob.clamp(0.0, 1.0);
        self.ai_reply_prob = self.ai_reply_prob.clamp(0.0, 1.0);
        if !is_valid_hhmm(&self.quiet_start) {
            self.quiet_start = "23:30".to_string();
        }
        if !is_valid_hhmm(&self.quiet_end) {
            self.quiet_end = "07:30".to_string();
        }
        self.dispatch_models.retain(|m| !m.label.trim().is_empty());
        if self.dispatch_models.is_empty() {
            self.dispatch_models = default_dispatch_models();
        }
    }
}

fn is_valid_hhmm(s: &str) -> bool {
    let Some((h, m)) = s.trim().split_once(':') else {
        return false;
    };
    matches!((h.parse::<u32>(), m.parse::<u32>()), (Ok(hh), Ok(mm)) if hh < 24 && mm < 60)
}

pub fn data_dir() -> PathBuf {
    if let Ok(profile) = std::env::var("USERPROFILE") {
        PathBuf::from(profile).join(".aemeath-desktop")
    } else if let Ok(home) = std::env::var("HOME") {
        PathBuf::from(home).join(".aemeath-desktop")
    } else {
        PathBuf::from(".aemeath-desktop")
    }
}

pub fn settings_path() -> PathBuf {
    data_dir().join("settings.json")
}

pub fn local_secrets_path() -> PathBuf {
    data_dir().join("local_secrets.json")
}

pub fn load_settings() -> PetSettings {
    let path = settings_path();
    let mut cfg = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<PetSettings>(&s).ok())
        .unwrap_or_default();
    cfg.sanitize();
    cfg
}

pub fn save_settings(cfg: &PetSettings) {
    let dir = data_dir();
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    if let Ok(json) = serde_json::to_string_pretty(cfg) {
        let _ = fs::write(settings_path(), json);
    }
}
