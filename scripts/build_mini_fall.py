#!/usr/bin/env python3
"""
Aemeath Desktop — 生成小爱弥斯坠落序列帧 mini-fall（12 帧 200x216 RGBA PNG + mini_fall.gif）
设计规范：
  - 基于定稿问号形态 mini-alert (screen7.gif) 12 帧逐帧构建
  - 添加原生爱弥斯调色板（冰晶青 / 樱花粉 / 星光白）高速向上垂直像素气流速度线
  - 保留悬空失重轻颤 + 飘散像素星辉微粒，100% 锐利像素边缘无模糊
"""

from __future__ import annotations

import json
from pathlib import Path
import numpy as np
from PIL import Image

PROJECT_ROOT = Path(__file__).resolve().parent.parent
SPRITES_ROOT = PROJECT_ROOT / "src-ui" / "public" / "assets" / "sprites"
MANIFEST_PATH = PROJECT_ROOT / "src-ui" / "public" / "assets" / "manifest.json"
SRC_DIR = SPRITES_ROOT / "mini-alert"
OUT_DIR = SPRITES_ROOT / "mini-fall"

W, H = 200, 216

# 100% 与 make_mini_opt1_opt3.py 一致的爱弥斯原生像素色盘
ICE_HI   = (226, 250, 255, 255)
ICE_MID  = (146, 224, 248, 235)
ICE_SOFT = (92,  182, 224, 175)
PINK_HI  = (255, 218, 232, 245)
PINK_MID = (248, 154, 194, 220)
PURP_MID = (196, 148, 248, 200)
WHITE_HI = (255, 252, 255, 255)


def blend_rect(arr: np.ndarray, x0: int, y0: int, w: int, h: int, rgba: tuple[int, int, int, int]) -> None:
    x1, y1 = min(W, x0 + w), min(H, y0 + h)
    x0, y0 = max(0, x0), max(0, y0)
    if x0 >= x1 or y0 >= y1:
        return
    r, g, b, a = rgba
    if a <= 0:
        return
    if a >= 250:
        arr[y0:y1, x0:x1] = (r, g, b, 255)
        return
    af = a / 255.0
    sub = arr[y0:y1, x0:x1].astype(np.float32)
    da = sub[:, :, 3:4] / 255.0
    oa = af + da * (1.0 - af)
    safe = np.maximum(oa, 1e-5)
    rgb = (np.array([r, g, b], dtype=np.float32) * af + sub[:, :, :3] * da * (1.0 - af)) / safe
    arr[y0:y1, x0:x1, :3] = np.clip(rgb, 0, 255).astype(np.uint8)
    arr[y0:y1, x0:x1, 3] = np.clip(oa[:, :, 0] * 255.0, 0, 255).astype(np.uint8)


def draw_speed_streak(arr: np.ndarray, x: int, y_head: int, length: int, width: int, col_top, col_mid, col_tail) -> None:
    """绘制向上的垂直下落速度线（底部最亮为气锋头，向上渐细/渐淡拖尾）"""
    # 下方气锋亮头
    seg1 = max(4, length // 4)
    seg2 = max(6, length // 2)
    seg3 = max(4, length - seg1 - seg2)
    blend_rect(arr, x, y_head - seg1, width, seg1, col_top)
    blend_rect(arr, x, y_head - seg1 - seg2, width, seg2, col_mid)
    blend_rect(arr, x, y_head - seg1 - seg2 - seg3, max(2, width - 1), seg3, col_tail)


def build_frames() -> list[Image.Image]:
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    # 后层与前层垂直速度线定义：(x, phase_offset_0_1, length, width, palette_kind, layer)
    streaks = [
        # 左侧外围 & 贴身气流线
        (14,  0.05, 42, 2, "ice",  "back"),
        (24,  0.42, 56, 4, "pink", "front"),
        (34,  0.76, 38, 2, "ice",  "back"),
        (46,  0.22, 48, 2, "purp", "back"),
        # 上方迎风划过气流线
        (68,  0.60, 34, 2, "ice",  "back"),
        (102, 0.14, 30, 2, "pink", "back"),
        (136, 0.85, 36, 2, "ice",  "back"),
        # 右侧贴身 & 外围气流线
        (158, 0.35, 44, 2, "purp", "back"),
        (170, 0.68, 58, 4, "ice",  "front"),
        (182, 0.12, 40, 2, "pink", "front"),
        (190, 0.52, 34, 2, "ice",  "back"),
    ]

    # 向上飘散的小像素星点
    sparks = [
        (28,  0.18, "pink"),
        (54,  0.64, "ice"),
        (148, 0.30, "white"),
        (176, 0.80, "pink"),
        (164, 0.08, "ice"),
        (38,  0.90, "white"),
    ]

    palettes = {
        "ice":  (WHITE_HI, ICE_HI,  ICE_SOFT),
        "pink": (WHITE_HI, PINK_HI, PINK_MID),
        "purp": (ICE_HI,   PURP_MID, (196, 148, 248, 115)),
    }

    frames: list[Image.Image] = []
    # 12 帧循环，轻微左右失重颠簸 + 悬空高度微调
    jitter_x = [-2, 0, 2, 0, -2, 0, 2, 0, -2, 0, 2, 0]
    hover_y = [-10, -12, -10, -8, -10, -12, -10, -8, -10, -12, -10, -8]

    for i in range(12):
        src_img = Image.open(SRC_DIR / f"{i:03d}.png").convert("RGBA")
        arr = np.zeros((H, W, 4), dtype=np.uint8)
        t = i / 12.0

        # 1. 后层高速向上垂直速度线
        for x, ph, length, width, kind, layer in streaks:
            if layer != "back":
                continue
            prog = (t + ph) % 1.0
            # 从底部 y=224 高速向上冲至顶部 y=-10
            y_head = int(round(226 - prog * 238))
            c1, c2, c3 = palettes[kind]
            draw_speed_streak(arr, x, y_head, length, width, c1, c2, c3)

        # 2. 合成原版问号小爱（保留清晰无损像素，仅做微幅整数像素悬空与失重轻颤）
        canvas_img = Image.fromarray(arr, mode="RGBA")
        canvas_img.alpha_composite(src_img, (jitter_x[i], hover_y[i]))
        arr = np.array(canvas_img)

        # 3. 前层高亮垂直速度线
        for x, ph, length, width, kind, layer in streaks:
            if layer != "front":
                continue
            prog = (t + ph) % 1.0
            y_head = int(round(226 - prog * 238))
            c1, c2, c3 = palettes[kind]
            draw_speed_streak(arr, x, y_head, length, width, c1, c2, c3)

        # 4. 向上飞散的像素星点
        for sx, ph, sk in sparks:
            prog = (t + ph) % 1.0
            sy = int(round(202 - prog * 188))
            col = PINK_HI if sk == "pink" else (ICE_HI if sk == "ice" else WHITE_HI)
            sz = 4 if (i + sx) % 3 == 0 else 2
            blend_rect(arr, sx, sy, sz, sz, col)

        out_img = Image.fromarray(arr, mode="RGBA")
        out_img.save(OUT_DIR / f"{i:03d}.png", format="PNG")
        frames.append(out_img)

    # 同步导出 mini_fall.gif 留档
    gif_out = PROJECT_ROOT / "scripts" / "mini_fall.gif"
    frames[0].save(
        gif_out,
        save_all=True,
        append_images=frames[1:],
        duration=65,
        loop=0,
        disposal=2,
        transparency=0,
    )

    # 更新 manifest.json 登记 mini-fall
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    manifest["sprites"]["mini-fall"] = {
        "form": "mini",
        "label": "小爱·惊慌坠落(问号+下落气流线)",
        "frameMs": 65,
        "width": W,
        "height": H,
        "frames": [f"assets/sprites/mini-fall/{i:03d}.png" for i in range(12)],
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[OK] Built mini-fall (12 frames) + {gif_out} and updated manifest.json (total sets={len(manifest['sprites'])}).")
    return frames


if __name__ == "__main__":
    build_frames()
