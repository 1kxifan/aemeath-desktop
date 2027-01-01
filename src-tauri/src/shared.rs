use std::sync::{Arc, Mutex};
use serde::{Deserialize, Serialize};

use crate::config::PetSettings;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeMetrics {
    pub loaded_sets: u32,
    pub loaded_frames: u32,
    pub failed_frames: u32,
    pub active_sprite: String,
    pub form: String,
    pub activity: String,
    pub badge: String,
    pub morphing: bool,
    pub fps: u32,
    pub ui_ready: bool,
    /// 最近一次触发的 LLM 互动提示事件
    pub last_llm_event: Option<String>,
    pub last_llm_prompt_hint: Option<String>,
    /// 最近一次外部情绪驱动记录（Agent 版用于 MCP aemeath_react）
    pub last_react: Option<ReactPayload>,
}

impl Default for RuntimeMetrics {
    fn default() -> Self {
        Self {
            loaded_sets: 0,
            loaded_frames: 0,
            failed_frames: 0,
            active_sprite: "idle".to_string(),
            form: "full".to_string(),
            activity: "idle".to_string(),
            badge: "none".to_string(),
            morphing: false,
            fps: 0,
            ui_ready: false,
            last_llm_event: None,
            last_llm_prompt_hint: None,
            last_react: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReactPayload {
    #[serde(default = "default_emotion")]
    pub emotion: String,
    pub text: String,
    #[serde(default = "default_anim")]
    pub animation: String,
    #[serde(default = "default_badge")]
    pub badge: String,
    #[serde(default = "default_true")]
    pub speak: bool,
}

fn default_emotion() -> String {
    "默认".to_string()
}
fn default_anim() -> String {
    "auto".to_string()
}
fn default_badge() -> String {
    "none".to_string()
}
fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionPayload {
    pub action: String,
    #[serde(default)]
    pub value: Option<String>,
}

pub type SharedMetrics = Arc<Mutex<RuntimeMetrics>>;
pub type SharedSettings = Arc<Mutex<PetSettings>>;
