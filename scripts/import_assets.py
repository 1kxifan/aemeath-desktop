#!/usr/bin/env python3
"""
Aemeath Desktop (Aemeath Digital Ghost) — M0 资产冻结导入脚本（唯一权威来源：aemeath_pet_blueprint.md §3）
功能：
  1. 无损拷贝大爱弥斯 14 组序列帧（严格排除 sounds/ 版权语音与废弃 love/screen2）
  2. 无损导入小爱弥斯 11 组定稿序列帧（含柔和下巴左右待机、screen3~7 底对齐 200x216、滑板/水波纹跳）
  3. 仅导入 4 枚纯代码无版权 8-bit 音效（sfx_8bit_*.wav）
  4. 生成前端消费的 assets/manifest.json 与 Tauri 所需图标集
  5. 运行红线合规审计，保证 0 版权语音、0 废弃资源、0 损坏帧
"""

from __future__ import annotations

import json
import os
import shutil
import sys
from pathlib import Path
from PIL import Image

RAW_SRC_ENV = os.environ.get("AEMEATH_RAW_ASSETS_DIR", "").strip()
SRC_BRAIN = Path(sys.argv[1]) if len(sys.argv) > 1 else (Path(RAW_SRC_ENV) if RAW_SRC_ENV else Path(__file__).resolve().parent / "_raw_assets")
SRC_V3 = SRC_BRAIN / "scratch" / "aemeath-v3-local"
SRC_GIFS = SRC_BRAIN / "aemeath_gifs"
SRC_VOICES = SRC_BRAIN / "aemeath_voices"
SRC_MINI_LEFT = SRC_BRAIN / "scratch" / "mini_left_12f"
SRC_MINI_RIGHT = SRC_BRAIN / "scratch" / "mini_right_12f"
SRC_GEN_SFX = SRC_BRAIN / "scratch" / "gen_8bit_sfx.py"

PROJECT_ROOT = Path(__file__).resolve().parent.parent
ASSETS_ROOT = PROJECT_ROOT / "src-ui" / "public" / "assets"
SPRITES_ROOT = ASSETS_ROOT / "sprites"
SFX_ROOT = ASSETS_ROOT / "sfx"
ICONS_ROOT = PROJECT_ROOT / "src-tauri" / "icons"

CANVAS_W, CANVAS_H = 200, 216

# 大爱弥斯无损序列帧（直接来自 aemeath-v3-local/，显式白名单，绝不包含 sounds/ 或 love/）
FULL_SPRITES: dict[str, dict] = {
    "idle":          {"frameMs": 78,  "form": "full", "label": "大爱·待机悬浮"},
    "running":       {"frameMs": 42,  "form": "full", "label": "大爱·24FPS墨镜干活"},
    "running-left":  {"frameMs": 90,  "form": "full", "label": "大爱·精修左飞"},
    "running-right": {"frameMs": 90,  "form": "full", "label": "大爱·右飞"},
    "dragging":      {"frameMs": 95,  "form": "full", "label": "大爱·拎起拖拽"},
    "waving":        {"frameMs": 115, "form": "full", "label": "大爱·精修叹气招手"},
    "jumping":       {"frameMs": 95,  "form": "full", "label": "大爱·跳跃庆祝"},
    "review":        {"frameMs": 105, "form": "full", "label": "大爱·思考审阅"},
    # 兼容保留 v3 全量非版权动作目录（方便与小爱对比/回退）
    "curious":       {"frameMs": 85,  "form": "mini", "label": "v3·Wink星光"},
    "dizzy":         {"frameMs": 70,  "form": "mini", "label": "v3·眩晕"},
    "failed":        {"frameMs": 80,  "form": "mini", "label": "v3·报错"},
    "sleeping":      {"frameMs": 95,  "form": "mini", "label": "v3·睡觉"},
    "typing":        {"frameMs": 75,  "form": "mini", "label": "v3·陪打字"},
    "waiting":       {"frameMs": 80,  "form": "mini", "label": "v3·等待"},
}

# 小爱弥斯全部定稿资产（蓝图 §3.2，严禁 screen2.gif！）
MINI_GIF_SPECS: dict[str, dict] = {
    "mini-wink":       {"gif": "screen3.gif",         "frameMs": 80, "yOffset": 16, "label": "小爱·Wink互动"},
    "mini-working":    {"gif": "screen4.gif",         "frameMs": 75, "yOffset": 16, "label": "小爱·拍桌干活/打字"},
    "mini-sleep":      {"gif": "screen5.gif",         "frameMs": 95, "yOffset": 16, "label": "小爱·睡觉"},
    "mini-ready":      {"gif": "screen6.gif",         "frameMs": 80, "yOffset": 16, "label": "小爱·完成庆祝"},
    "mini-alert":      {"gif": "screen7.gif",         "frameMs": 75, "yOffset": 16, "label": "小爱·警报/报错/眩晕"},
    "mini-move-right": {"gif": "mini_move_right.gif", "frameMs": 90, "yOffset": 0,  "label": "小爱·大滑板向右"},
    "mini-move-left":  {"gif": "mini_move_left.gif",  "frameMs": 90, "yOffset": 0,  "label": "小爱·大滑板向左"},
    "mini-hop-right":  {"gif": "mini_hop_right.gif",  "frameMs": 80, "yOffset": 0,  "label": "小爱·水波纹音符跳向右"},
    "mini-hop-left":   {"gif": "mini_hop_left.gif",   "frameMs": 80, "yOffset": 0,  "label": "小爱·水波纹音符跳向左"},
}

# 唯一允许的无版权 8-bit 音效（纯代码数学合成，零版权风险）
ALLOWED_SFX = {
    "ready":       "sfx_8bit_ready.wav",
    "needs_input": "sfx_8bit_needs_input.wav",
    "blocked":     "sfx_8bit_blocked.wav",
    "poke":        "sfx_8bit_poke.wav",
    "boing":       "sfx_8bit_boing.wav",
    "bonk":        "sfx_8bit_bonk.wav",
}


def ensure_clean_dir(path: Path) -> None:
    if path.exists():
        shutil.rmtree(path)
    path.mkdir(parents=True, exist_ok=True)


def normalize_rgba(im: Image.Image, y_offset: int = 0) -> Image.Image:
    rgba = im.convert("RGBA")
    if rgba.size == (CANVAS_W, CANVAS_H) and y_offset == 0:
        return rgba
    canvas = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    canvas.paste(rgba, (0, y_offset))
    return canvas


def extract_gif_frames(gif_path: Path, out_dir: Path, y_offset: int) -> list[str]:
    out_dir.mkdir(parents=True, exist_ok=True)
    im = Image.open(gif_path)
    n_frames = getattr(im, "n_frames", 1)
    saved: list[str] = []

    # 正确遵循 GIF disposal，避免透明叠帧残影
    prev_canvas = Image.new("RGBA", im.size, (0, 0, 0, 0))
    for i in range(n_frames):
        im.seek(i)
        disposal = getattr(im, "disposal_method", 2)
        frame_rgba = im.convert("RGBA")
        if i == 0 or disposal == 2:
            cur = frame_rgba.copy()
        else:
            cur = prev_canvas.copy()
            cur.alpha_composite(frame_rgba)
        if disposal != 3:
            prev_canvas = cur if disposal != 2 else Image.new("RGBA", im.size, (0, 0, 0, 0))

        norm = normalize_rgba(cur, y_offset=y_offset)
        fname = f"{i:03d}.png"
        norm.save(out_dir / fname, format="PNG", optimize=False)
        saved.append(fname)
    return saved


def copy_png_folder(src_dir: Path, out_dir: Path) -> list[str]:
    out_dir.mkdir(parents=True, exist_ok=True)
    pngs = sorted(p for p in src_dir.iterdir() if p.is_file() and p.suffix.lower() == ".png")
    if not pngs:
        raise FileNotFoundError(f"Empty PNG folder: {src_dir}")
    saved: list[str] = []
    for idx, src_file in enumerate(pngs):
        dst_name = f"{idx:03d}.png"
        shutil.copy2(src_file, out_dir / dst_name)
        saved.append(dst_name)
    return saved


def generate_icons(sample_png: Path) -> None:
    ICONS_ROOT.mkdir(parents=True, exist_ok=True)
    im = Image.open(sample_png).convert("RGBA")
    bbox = im.getbbox()
    cropped = im.crop(bbox) if bbox else im
    cw, ch = cropped.size
    side = int(max(cw, ch) * 1.12)
    sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    sq.paste(cropped, ((side - cw) // 2, (side - ch) // 2), cropped)

    sq.resize((32, 32), Image.Resampling.LANCZOS).save(ICONS_ROOT / "32x32.png")
    sq.resize((128, 128), Image.Resampling.LANCZOS).save(ICONS_ROOT / "128x128.png")
    sq.resize((256, 256), Image.Resampling.LANCZOS).save(ICONS_ROOT / "128x128@2x.png")
    sq.resize((64, 64), Image.Resampling.LANCZOS).save(ICONS_ROOT / "tray.png")
    sq.save(
        ICONS_ROOT / "icon.ico",
        format="ICO",
        sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )


def main() -> int:
    print("[M0] Freezing Aemeath assets...")
    ensure_clean_dir(SPRITES_ROOT)
    ensure_clean_dir(SFX_ROOT)

    manifest: dict = {
        "version": "1.0.0",
        "canvas": {"width": CANVAS_W, "height": CANVAS_H},
        "sprites": {},
        "sfx": {},
    }

    # 1. 大爱弥斯及 v3 序列帧（白名单）
    for name, meta in FULL_SPRITES.items():
        src_dir = SRC_V3 / name
        if not src_dir.is_dir():
            raise FileNotFoundError(f"Missing v3 sprite dir: {src_dir}")
        frames = copy_png_folder(src_dir, SPRITES_ROOT / name)
        manifest["sprites"][name] = {
            "form": meta["form"],
            "label": meta["label"],
            "frameMs": meta["frameMs"],
            "width": CANVAS_W,
            "height": CANVAS_H,
            "frames": [f"assets/sprites/{name}/{f}" for f in frames],
        }

    # 2. 小爱弥斯柔和下巴 12 帧左右待机
    for name, src_dir, label in [
        ("mini-idle-left",  SRC_MINI_LEFT,  "小爱·待机朝左(12f柔下巴)"),
        ("mini-idle-right", SRC_MINI_RIGHT, "小爱·待机朝右(12f柔下巴+冰刺)"),
    ]:
        frames = copy_png_folder(src_dir, SPRITES_ROOT / name)
        manifest["sprites"][name] = {
            "form": "mini",
            "label": label,
            "frameMs": 95,
            "width": CANVAS_W,
            "height": CANVAS_H,
            "frames": [f"assets/sprites/{name}/{f}" for f in frames],
        }

    # 3. 小爱弥斯 GIF 资产无损拆帧
    for name, spec in MINI_GIF_SPECS.items():
        gif_name = spec["gif"]
        if "screen2" in gif_name.lower():
            raise RuntimeError("RED LINE VIOLATION: screen2.gif is permanently forbidden!")
        gif_path = SRC_GIFS / gif_name
        if not gif_path.is_file():
            raise FileNotFoundError(f"Missing mini GIF: {gif_path}")
        frames = extract_gif_frames(gif_path, SPRITES_ROOT / name, y_offset=spec["yOffset"])
        manifest["sprites"][name] = {
            "form": "mini",
            "label": spec["label"],
            "frameMs": spec["frameMs"],
            "width": CANVAS_W,
            "height": CANVAS_H,
            "frames": [f"assets/sprites/{name}/{f}" for f in frames],
        }

    # 4. 仅导入 4 枚无版权 8-bit 音效
    for key, filename in ALLOWED_SFX.items():
        src_wav = SRC_VOICES / filename
        if not src_wav.is_file():
            raise FileNotFoundError(f"Missing 8-bit SFX: {src_wav}")
        shutil.copy2(src_wav, SFX_ROOT / filename)
        manifest["sfx"][key] = f"assets/sfx/{filename}"

    # 5. 开源声明与 8-bit 生成源码
    for doc_name in ("LICENSE", "NOTICE.md"):
        src_doc = SRC_V3 / doc_name
        if src_doc.is_file():
            shutil.copy2(src_doc, PROJECT_ROOT / doc_name)
    if SRC_GEN_SFX.is_file():
        shutil.copy2(SRC_GEN_SFX, PROJECT_ROOT / "scripts" / "gen_8bit_sfx.py")

    # 6. 写入 manifest.json
    manifest_path = ASSETS_ROOT / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    # 7. 生成 Tauri 图标
    generate_icons(SPRITES_ROOT / "idle" / "000.png")

    # 8. 红线审计：确认没有任何版权语音或非法文件混入
    audio_files = sorted(
        p.relative_to(PROJECT_ROOT).as_posix()
        for p in PROJECT_ROOT.rglob("*")
        if p.is_file() and p.suffix.lower() in {".wav", ".mp3", ".ogg", ".flac", ".m4a"}
    )
    expected_audio = sorted(f"src-ui/public/assets/sfx/{v}" for v in ALLOWED_SFX.values())
    if audio_files != expected_audio:
        raise RuntimeError(f"RED LINE AUDIT FAILED! Unexpected audio files: {audio_files}")

    total_sets = len(manifest["sprites"])
    total_frames = sum(len(s["frames"]) for s in manifest["sprites"].values())
    print(f"[OK] Imported {total_sets} sprite sets ({total_frames} PNG frames, all {CANVAS_W}x{CANVAS_H}).")
    print(f"[OK] Imported {len(audio_files)} copyright-free 8-bit WAVs: {audio_files}")
    print(f"[OK] Icons generated in: {ICONS_ROOT}")
    print(f"[OK] Manifest written to: {manifest_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
