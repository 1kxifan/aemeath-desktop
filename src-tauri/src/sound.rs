//! 原生无版权 8-bit 音效 + 动态合成 WAV 语音播放模块
//! - 直接调用 Windows winmm PlaySoundA(SND_MEMORY | SND_ASYNC)，零外部依赖、彻底绕开 WebView2 自动播放限制
//! - 动态 WAV 内存块托管在全局 Mutex 槽位中，并解析 RIFF/WAVE 头精确追踪播放时长：
//!   * 语音播放期间锁定不互相掐断、不被 8-bit 提示音打断，确保整句话完整自然说完
//!   * 替换动态 WAV 前先同步停止旧播放，100% 内存安全无悬垂指针

use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

static SFX_POKE: &[u8] = include_bytes!("../../src-ui/public/assets/sfx/sfx_8bit_poke.wav");
static SFX_READY: &[u8] = include_bytes!("../../src-ui/public/assets/sfx/sfx_8bit_ready.wav");
static SFX_NEEDS_INPUT: &[u8] =
    include_bytes!("../../src-ui/public/assets/sfx/sfx_8bit_needs_input.wav");
static SFX_BLOCKED: &[u8] = include_bytes!("../../src-ui/public/assets/sfx/sfx_8bit_blocked.wav");
static SFX_BOING: &[u8] = include_bytes!("../../src-ui/public/assets/sfx/sfx_8bit_boing.wav");
static SFX_BONK: &[u8] = include_bytes!("../../src-ui/public/assets/sfx/sfx_8bit_bonk.wav");

const VOICE_TAIL_PAD_MS: u64 = 220;

static ACTIVE_WAV: OnceLock<Mutex<Option<Vec<u8>>>> = OnceLock::new();
static VOICE_BUSY_UNTIL: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();

fn active_wav_slot() -> &'static Mutex<Option<Vec<u8>>> {
    ACTIVE_WAV.get_or_init(|| Mutex::new(None))
}

fn voice_busy_slot() -> &'static Mutex<Option<Instant>> {
    VOICE_BUSY_UNTIL.get_or_init(|| Mutex::new(None))
}

#[cfg(windows)]
#[link(name = "winmm")]
extern "system" {
    fn PlaySoundA(psz_sound: *const u8, hmod: isize, fdw_sound: u32) -> i32;
}

#[cfg(windows)]
const SND_ASYNC: u32 = 0x0001;
#[cfg(windows)]
const SND_NODEFAULT: u32 = 0x0002;
#[cfg(windows)]
const SND_MEMORY: u32 = 0x0004;

/// 校验一段字节是否为合法 RIFF/WAVE 音频
pub fn is_valid_wav(bytes: &[u8]) -> bool {
    bytes.len() > 44 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WAVE"
}

/// 精确解析 RIFF/WAVE sub-chunks 计算音频真实播放时长（毫秒）
pub fn wav_duration_ms(bytes: &[u8]) -> u64 {
    if !is_valid_wav(bytes) {
        return 0;
    }
    let mut byte_rate: u32 = 0;
    let mut data_size: u32 = 0;
    let mut pos = 12usize;

    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let sz = u32::from_le_bytes([
            bytes[pos + 4],
            bytes[pos + 5],
            bytes[pos + 6],
            bytes[pos + 7],
        ]);
        let chunk_start = pos + 8;
        if id == b"fmt " && chunk_start + 12 <= bytes.len() {
            byte_rate = u32::from_le_bytes([
                bytes[chunk_start + 8],
                bytes[chunk_start + 9],
                bytes[chunk_start + 10],
                bytes[chunk_start + 11],
            ]);
        } else if id == b"data" {
            let remaining = bytes.len().saturating_sub(chunk_start) as u32;
            data_size = if sz > 0 && sz <= remaining { sz } else { remaining };
            break;
        }
        // RIFF chunk 尺寸按偶数边界对齐
        let step = (sz as usize).saturating_add((sz as usize) & 1);
        match chunk_start.checked_add(step) {
            Some(next) if next > pos => pos = next,
            _ => break,
        }
    }

    if byte_rate == 0 {
        byte_rate = 64_000; // 32kHz 16-bit mono 常见默认值兜底
    }
    if data_size == 0 {
        data_size = bytes.len().saturating_sub(44) as u32;
    }
    let ms = ((data_size as u64) * 1000) / (byte_rate as u64);
    ms.clamp(600, 15_000)
}

/// 当前是否正处于爱弥斯语音播放期间
pub fn is_voice_playing() -> bool {
    voice_remaining_ms() > 0
}

pub fn voice_remaining_ms() -> u64 {
    if let Ok(mut guard) = voice_busy_slot().lock() {
        if let Some(until) = *guard {
            let now = Instant::now();
            if until > now {
                return until.duration_since(now).as_millis() as u64;
            }
            *guard = None;
        }
    }
    0
}

#[cfg(windows)]
pub fn stop_audio() {
    if let Ok(mut b) = voice_busy_slot().lock() {
        *b = None;
    }
    if let Ok(mut slot) = active_wav_slot().lock() {
        unsafe {
            PlaySoundA(std::ptr::null(), 0, 0);
        }
        *slot = None;
    }
}

#[cfg(not(windows))]
pub fn stop_audio() {
    if let Ok(mut b) = voice_busy_slot().lock() {
        *b = None;
    }
}

#[cfg(windows)]
pub fn play_builtin_sfx(kind: &str) -> bool {
    // 语音播放期间绝不用 8-bit 提示音掐断正在说的话
    if is_voice_playing() {
        return false;
    }

    let bytes: &[u8] = match kind {
        "poke" => SFX_POKE,
        "ready" => SFX_READY,
        "needs_input" => SFX_NEEDS_INPUT,
        "blocked" => SFX_BLOCKED,
        "boing" => SFX_BOING,
        "bonk" => SFX_BONK,
        _ => return false,
    };

    if let Ok(mut slot) = active_wav_slot().lock() {
        // 仅当槽位内残留动态 WAV 时才先停止并释放，常规静态 SFX 连播直发避免音频设备反复重置产生电平波动
        if slot.is_some() {
            unsafe {
                PlaySoundA(std::ptr::null(), 0, 0);
            }
            *slot = None;
        }
        unsafe { PlaySoundA(bytes.as_ptr(), 0, SND_MEMORY | SND_ASYNC | SND_NODEFAULT) != 0 }
    } else {
        false
    }
}

#[cfg(not(windows))]
pub fn play_builtin_sfx(_kind: &str) -> bool {
    false
}

/// 异步播放动态合成的 WAV 语音字节（不落盘缓存，返回语音锁定毫秒数）
/// - 若当前已有语音正在播放，返回 None 拒绝打断
#[cfg(windows)]
pub fn play_wav_bytes(wav: Vec<u8>) -> Option<u64> {
    if !is_valid_wav(&wav) || is_voice_playing() {
        return None;
    }
    let dur_ms = wav_duration_ms(&wav);
    let lock_ms = dur_ms + VOICE_TAIL_PAD_MS;

    if let Ok(mut slot) = active_wav_slot().lock() {
        // 必须先停止旧播放，才可 drop 旧 Vec<u8> 内存，防止异步播放期间出现 UAF
        unsafe {
            PlaySoundA(std::ptr::null(), 0, 0);
        }
        *slot = Some(wav);
        let ptr = slot.as_ref().map(|v| v.as_ptr()).unwrap_or(std::ptr::null());
        if ptr.is_null() {
            return None;
        }
        let ok = unsafe { PlaySoundA(ptr, 0, SND_MEMORY | SND_ASYNC | SND_NODEFAULT) != 0 };
        if ok {
            if let Ok(mut b) = voice_busy_slot().lock() {
                *b = Some(Instant::now() + Duration::from_millis(lock_ms));
            }
            Some(lock_ms)
        } else {
            None
        }
    } else {
        None
    }
}

#[cfg(not(windows))]
pub fn play_wav_bytes(wav: Vec<u8>) -> Option<u64> {
    if !is_valid_wav(&wav) || is_voice_playing() {
        return None;
    }
    let lock_ms = wav_duration_ms(&wav) + VOICE_TAIL_PAD_MS;
    if let Ok(mut b) = voice_busy_slot().lock() {
        *b = Some(Instant::now() + Duration::from_millis(lock_ms));
    }
    Some(lock_ms)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_wav_duration_ms_exact() {
        // 构造一个 32000Hz 16-bit mono (byte_rate=64000), 2.5 秒 (160000 字节 data) 的标准 WAV 头
        let byte_rate: u32 = 64_000;
        let data_size: u32 = 160_000;
        let mut wav = Vec::with_capacity(44 + data_size as usize);
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(36 + data_size).to_le_bytes());
        wav.extend_from_slice(b"WAVE");
        wav.extend_from_slice(b"fmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes()); // PCM
        wav.extend_from_slice(&1u16.to_le_bytes()); // mono
        wav.extend_from_slice(&32_000u32.to_le_bytes()); // sample rate
        wav.extend_from_slice(&byte_rate.to_le_bytes()); // byte rate
        wav.extend_from_slice(&2u16.to_le_bytes()); // block align
        wav.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&data_size.to_le_bytes());
        wav.resize(44 + data_size as usize, 0);

        assert!(is_valid_wav(&wav));
        assert_eq!(wav_duration_ms(&wav), 2500);
    }
}
