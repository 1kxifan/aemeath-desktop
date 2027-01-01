import os, math, wave, struct
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = Path(os.environ.get("AEMEATH_SFX_OUT") or (PROJECT_ROOT / "src-ui" / "public" / "assets" / "sfx"))
OUT_DIR.mkdir(parents=True, exist_ok=True)
SR = 44100


def write_wav(path, samples):
    with wave.open(path, 'wb') as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        raw = bytearray()
        for s in samples:
            v = max(-1.0, min(1.0, s))
            raw += struct.pack('<h', int(v * 32767))
        wf.writeframes(bytes(raw))


def chip_wave(phase, mode='pulse25'):
    p = phase % 1.0
    if mode == 'pulse25':
        return 1.0 if p < 0.25 else -1.0
    if mode == 'pulse50':
        return 1.0 if p < 0.5 else -1.0
    if mode == 'tri':
        return 4.0 * abs(p - 0.5) - 1.0
    if mode == 'sine':
        return math.sin(2.0 * math.pi * p)
    return 0.0


def synth_notes(notes, total_sec, gain=0.22):
    """notes: list of (start_sec, dur_sec, freq_start, freq_end, mode, vol)"""
    n = int(total_sec * SR)
    buf = [0.0] * n
    for t0, dur, f0, f1, mode, vol in notes:
        i0 = int(t0 * SR)
        cnt = int(dur * SR)
        phase = 0.0
        for k in range(cnt):
            idx = i0 + k
            if idx >= n:
                break
            u = k / max(1, cnt - 1)
            freq = f0 + (f1 - f0) * u
            phase += freq / SR
            # Crisp chiptune envelope: 5ms attack, exponential sparkle decay
            att = min(1.0, (k / SR) / 0.005)
            dec = math.exp(-3.6 * u) * (1.0 - max(0.0, (u - 0.85) / 0.15))
            # Slight retro 8-bit bitcrush quantization for authentic pixel warmth
            raw = chip_wave(phase, mode) * 0.72 + chip_wave(phase * 2.0, 'sine') * 0.28
            buf[idx] += raw * att * dec * vol * gain
    return buf


# 1. Task Ready: Bright ascending Aemeath Starlight Arpeggio (C6 -> E6 -> G6 -> C7!)
ready_wav = synth_notes([
    (0.00, 0.11, 1046.5, 1046.5, 'pulse25', 0.85),
    (0.07, 0.12, 1318.5, 1318.5, 'pulse25', 0.90),
    (0.14, 0.13, 1568.0, 1568.0, 'pulse25', 0.95),
    (0.21, 0.34, 2093.0, 2093.0, 'pulse25', 1.00),
    (0.21, 0.36, 1046.5, 1046.5, 'tri',     0.55),
], 0.60, gain=0.24)
write_wav(os.path.join(OUT_DIR, 'sfx_8bit_ready.wav'), ready_wav)

# 2. Needs Input: Playful double pixel chime (G5 -> D6, gentle questioning ding-dong)
input_wav = synth_notes([
    (0.00, 0.14, 784.0,  784.0,  'pulse25', 0.85),
    (0.13, 0.28, 1174.7, 1174.7, 'pulse25', 0.95),
    (0.13, 0.30, 587.3,  587.3,  'tri',     0.50),
], 0.48, gain=0.24)
write_wav(os.path.join(OUT_DIR, 'sfx_8bit_needs_input.wav'), input_wav)

# 3. Blocked / Error: Crisp retro glitch double-buzz descending (E5 -> C5 -> G4)
error_wav = synth_notes([
    (0.00, 0.10, 659.3, 600.0, 'pulse50', 0.85),
    (0.11, 0.11, 523.3, 460.0, 'pulse50', 0.90),
    (0.23, 0.20, 392.0, 340.0, 'pulse50', 0.85),
], 0.48, gain=0.20)
write_wav(os.path.join(OUT_DIR, 'sfx_8bit_blocked.wav'), error_wav)

# 4. Poke / Click Interaction: Cute tiny pixel star blip (A5 -> E6 quick chirp)
poke_wav = synth_notes([
    (0.00, 0.08, 880.0, 1318.5, 'pulse25', 0.85),
    (0.06, 0.12, 1760.0, 1760.0, 'tri',    0.70),
], 0.22, gain=0.24)
write_wav(os.path.join(OUT_DIR, 'sfx_8bit_poke.wav'), poke_wav)

print('Generated 4 copyright-free 8-bit starlight SFX in', OUT_DIR)
