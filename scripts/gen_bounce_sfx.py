#!/usr/bin/env python3
"""
Aemeath Desktop — 纯代码生成无版权 Q 弹 8-bit 电子弹跳音效（零版权风险）：
  - sfx_8bit_boing.wav：小爱落地/弹跳时的软萌果冻电子「啵嘤~」弯音 + 弹性颤音
  - sfx_8bit_bonk.wav ：小爱撞击左右壁面/天花板时的清脆「噗咚✦」弹性回弹音
"""

from __future__ import annotations

import json
import math
import struct
import wave
from pathlib import Path

SR = 44100
PROJECT_ROOT = Path(__file__).resolve().parent.parent
SFX_DIR = PROJECT_ROOT / "src-ui" / "public" / "assets" / "sfx"
MANIFEST_PATH = PROJECT_ROOT / "src-ui" / "public" / "assets" / "manifest.json"


def write_wav(path: Path, samples: list[float]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        raw = bytearray()
        for s in samples:
            v = max(-1.0, min(1.0, s))
            raw += struct.pack("<h", int(v * 32767))
        wf.writeframes(bytes(raw))


def tri_wave(phase: float) -> float:
    p = phase % 1.0
    return 4.0 * abs(p - 0.5) - 1.0


def pulse25(phase: float) -> float:
    return 1.0 if (phase % 1.0) < 0.25 else -1.0


def synth_boing() -> list[float]:
    """落地 Q 弹电子「啵嘤~」：软弹低频瞬态 + 指数上弯 + 26Hz 果冻颤音 + 星辉尾韵"""
    total_sec = 0.24
    n = int(total_sec * SR)
    buf = [0.0] * n

    ph_main = 0.0
    ph_sub = 0.0
    ph_spark = 0.0

    for i in range(n):
        t = i / SR
        u = t / total_sec

        # 1) 果冻弯音主干：230Hz 极速上弹至 690Hz，叠加 26Hz 衰减 Q 弹颤音
        base_f = 230.0 + 460.0 * (1.0 - math.exp(-8.5 * u))
        wobble = math.sin(2.0 * math.pi * 26.0 * t) * 58.0 * math.exp(-3.4 * u)
        freq = max(120.0, base_f + wobble)
        ph_main += freq / SR

        att = min(1.0, t / 0.004)
        dec = math.exp(-4.2 * u) * (1.0 - max(0.0, (u - 0.84) / 0.16))
        main_sig = (tri_wave(ph_main) * 0.62 + pulse25(ph_main) * 0.24 + math.sin(2.0 * math.pi * ph_main) * 0.14)
        buf[i] += main_sig * att * dec * 0.25

        # 2) 极短落地“噗叽”软弹低频瞬态 (0 ~ 0.04s)
        if t < 0.042:
            tu = t / 0.042
            sub_f = 185.0 + 195.0 * tu
            ph_sub += sub_f / SR
            sub_env = min(1.0, t / 0.002) * math.exp(-5.0 * tu)
            buf[i] += math.sin(2.0 * math.pi * ph_sub) * sub_env * 0.14

        # 3) 星辉轻盈高音泛音点缀 (0.045 ~ 0.19s)
        if 0.045 <= t < 0.195:
            su = (t - 0.045) / 0.15
            sp_f = 1046.5 + 272.0 * su
            ph_spark += sp_f / SR
            sp_env = min(1.0, (t - 0.045) / 0.005) * math.exp(-5.2 * su)
            buf[i] += (tri_wave(ph_spark) * 0.7 + pulse25(ph_spark) * 0.3) * sp_env * 0.075

    return buf


def normalize_loudness(samples: list[float], target_rms: float = 0.11, peak_limit: float = 0.27) -> list[float]:
    """统一感知响度（按有效发声段 RMS 归一化 + 软限幅），确保撞墙/撞顶/撞地音量大小一致"""
    active = [s * s for s in samples if abs(s) > 0.015]
    if not active:
        return samples
    rms = math.sqrt(sum(active) / len(active))
    gain = target_rms / max(1e-6, rms)
    scaled = [s * gain for s in samples]
    peak = max(abs(s) for s in scaled)
    if peak > peak_limit:
        trim = peak_limit / peak
        scaled = [s * trim for s in scaled]
    return scaled


def synth_bonk() -> list[float]:
    """撞击屏幕左右壁/天花板的清脆 Q 弹电子「噗咚✦」回弹音（与 boing 等响度匹配）"""
    total_sec = 0.18
    n = int(total_sec * SR)
    buf = [0.0] * n

    ph_main = 0.0
    ph_hi = 0.0

    for i in range(n):
        t = i / SR
        u = t / total_sec

        # 前 0.045s 急弹上升 380 -> 880Hz，随后微颤回弹至 540Hz
        if t < 0.045:
            ru = t / 0.045
            freq = 380.0 + 500.0 * (1.0 - (1.0 - ru) ** 2)
        else:
            du = (t - 0.045) / (total_sec - 0.045)
            freq = 880.0 - 340.0 * du + math.sin(2.0 * math.pi * 28.0 * (t - 0.045)) * 42.0 * math.exp(-3.4 * du)

        ph_main += max(150.0, freq) / SR
        att = min(1.0, t / 0.003)
        dec = math.exp(-4.6 * u) * (1.0 - max(0.0, (u - 0.82) / 0.18))
        sig = pulse25(ph_main) * 0.38 + tri_wave(ph_main) * 0.62
        buf[i] += sig * att * dec * 0.24

        # 瞬间清脆星花叮一声 (0 ~ 0.09s)
        if t < 0.09:
            hu = t / 0.09
            ph_hi += (1318.5 + 320.0 * hu) / SR
            h_env = min(1.0, t / 0.002) * math.exp(-6.0 * hu)
            buf[i] += math.sin(2.0 * math.pi * ph_hi) * h_env * 0.08

    return buf


def main() -> None:
    boing = normalize_loudness(synth_boing(), target_rms=0.11, peak_limit=0.27)
    bonk = normalize_loudness(synth_bonk(), target_rms=0.11, peak_limit=0.27)
    p_boing = SFX_DIR / "sfx_8bit_boing.wav"
    p_bonk = SFX_DIR / "sfx_8bit_bonk.wav"
    write_wav(p_boing, boing)
    write_wav(p_bonk, bonk)

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    manifest["sfx"]["boing"] = "assets/sfx/sfx_8bit_boing.wav"
    manifest["sfx"]["bonk"] = "assets/sfx/sfx_8bit_bonk.wav"
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    def active_rms(xs: list[float]) -> float:
        a = [x * x for x in xs if abs(x) > 0.015]
        return math.sqrt(sum(a) / len(a)) if a else 0.0

    print(
        f"[OK] Generated {p_boing.name} ({p_boing.stat().st_size} B, "
        f"rms={active_rms(boing):.4f}, peak={max(abs(x) for x in boing):.3f})"
    )
    print(
        f"[OK] Generated {p_bonk.name} ({p_bonk.stat().st_size} B, "
        f"rms={active_rms(bonk):.4f}, peak={max(abs(x) for x in bonk):.3f})"
    )


if __name__ == "__main__":
    main()
