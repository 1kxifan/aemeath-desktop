import type { BadgeType, PetForm } from "./types";

/**
 * 全套 6 枚定案动态像素图标 + 忙碌竖向 0/1 数据流 + 睡觉 Zzz + 小爱落地像素水波纹与溅射水花
 *  - update 图标已重做为「微弧折翼星矢（介于镐头与方正向上箭头之间）+ 冰蓝→星紫→樱粉混色对角渐变」
 *  - dizzy 眩晕星辉严格限定仅小爱 (mini) 形态渲染，飞行雪绒 (full) 不参与眩晕与打字模式
 */

function drawGrid(
  ctx: CanvasRenderingContext2D,
  grid: readonly string[],
  cell: number,
  ox: number,
  oy: number,
  colorMap: Record<string, string>
): void {
  const rows = grid.length;
  const cols = grid[0].length;
  const sx = Math.round(ox - (cols * cell) / 2);
  const sy = Math.round(oy - (rows * cell) / 2);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const ch = grid[r][c];
      if (ch === "." || !colorMap[ch]) continue;
      ctx.fillStyle = colorMap[ch];
      ctx.fillRect(Math.round(sx + c * cell), Math.round(sy + r * cell), Math.ceil(cell), Math.ceil(cell));
    }
  }
}

// 1. Ready: 纯净重像素 9x8 樱粉爱心（零突兀高光）
const HEAVY_HEART = [
  ".33...33.",
  "3113.3113",
  "311131113",
  "311111113",
  ".3111113.",
  "..31113..",
  "...313...",
  "....3....",
] as const;

// 2. Update（重做定案）：11x11 微弧折翼星矢（介于镐头与方正向上箭头之间，两侧翼尖优雅下探 1 格 + 扎实 3 格箭杆）
const GRADIENT_ARC_ARROW = [
  ".....1.....",
  "....121....",
  "...12221...",
  "..1222221..",
  ".122222221.",
  "12223432221",
  "11..343..11",
  "....343....",
  "....343....",
  "....343....",
  "....333....",
] as const;

const UPDATE_GRAD_STOPS: ReadonlyArray<readonly [number, readonly [number, number, number]]> = [
  [0.0, [125, 211, 252]], // 冰晶天蓝 #7DD3FC
  [0.32, [96, 165, 250]], // 晴空蓝   #60A5FA
  [0.58, [192, 132, 252]], // 星辉紫  #C084FC
  [0.84, [244, 114, 182]], // 樱花粉  #F472B6
  [1.0, [251, 207, 232]], // 柔粉高光 #FBCFE8
];

function lerpRgb(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number
): [number, number, number] {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function sampleUpdateGradient(t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  for (let i = 0; i < UPDATE_GRAD_STOPS.length - 1; i++) {
    const [t0, c0] = UPDATE_GRAD_STOPS[i];
    const [t1, c1] = UPDATE_GRAD_STOPS[i + 1];
    if (clamped <= t1) {
      const u = (clamped - t0) / Math.max(1e-5, t1 - t0);
      return lerpRgb(c0, c1, u);
    }
  }
  const last = UPDATE_GRAD_STOPS[UPDATE_GRAD_STOPS.length - 1][1];
  return [last[0], last[1], last[2]];
}

// 3. Background: 紫蓝冰晶渐变像素弯月
const OLD_STYLE_MOON = [
  "....3311..",
  "..33112...",
  ".31122....",
  "3112......",
  "3122......",
  "3122......",
  "3112......",
  ".31122....",
  "..3311221.",
  "....33111.",
] as const;

// 4. Needs Input: 星金色标准修长像素感叹号 !
const EXCL_GRID = [
  ".111.",
  "11211",
  "11211",
  "11211",
  "11111",
  ".111.",
  ".111.",
  ".111.",
  "..1..",
  ".....",
  ".....",
  ".111.",
  ".121.",
  ".111.",
] as const;

// 5. Blocked: 清晰 ✕ + RGB 频闪错位
const X_GRID = [
  "11.......11",
  "121.....121",
  ".121...121.",
  "..121.121..",
  "...12121...",
  "....121....",
  "...12121...",
  "..121.121..",
  ".121...121.",
  "121.....121",
  "11.......11",
] as const;

// 6. Dizzy: 8-bit 像素十字星辉（无虚线椭圆）
const PIXEL_STAR = ["..1..", "..2..", "12221", "..2..", "..1.."] as const;

const HEART_SPARKS = [
  { ang: -2.55, r0: 15, r1: 28, sz: 3, col: "255,241,247", cross: true, delay: 0.0 },
  { ang: -0.58, r0: 16, r1: 29, sz: 3, col: "244,114,182", cross: true, delay: 0.05 },
  { ang: -1.55, r0: 14, r1: 25, sz: 3, col: "125,211,252", cross: false, delay: 0.08 },
  { ang: 0.42, r0: 16, r1: 27, sz: 3, col: "255,241,247", cross: false, delay: 0.12 },
  { ang: 2.52, r0: 15, r1: 26, sz: 3, col: "244,114,182", cross: false, delay: 0.1 },
  { ang: 1.05, r0: 14, r1: 24, sz: 2, col: "192,132,252", cross: false, delay: 0.16 },
  { ang: -2.02, r0: 14, r1: 25, sz: 2, col: "244,114,182", cross: false, delay: 0.18 },
  { ang: -1.05, r0: 14, r1: 26, sz: 2, col: "255,241,247", cross: false, delay: 0.22 },
  { ang: 2.05, r0: 14, r1: 24, sz: 2, col: "56,189,248", cross: false, delay: 0.2 },
] as const;

export function drawDynamicBadge(
  ctx: CanvasRenderingContext2D,
  badge: BadgeType,
  timeSec: number,
  form: PetForm,
  spriteX: number,
  spriteY: number,
  spriteW: number,
  spriteH: number,
  effScale: number,
  badgeOnLeft = false
): void {
  if (badge === "none") return;

  // 硬规范：飞行雪绒形态绝不参与眩晕模式
  if (badge === "dizzy") {
    if (form !== "mini") return;
    const cx = spriteX + spriteW * 0.5;
    const cy = spriteY + spriteH * 0.36;
    const starColors = [
      { "1": "#FACC15", "2": "#FEF9C3" },
      { "1": "#F472B6", "2": "#FFF1F7" },
      { "1": "#38BDF8", "2": "#E0F2FE" },
    ];
    const order = [0, 1, 2]
      .map((i) => {
        const a = timeSec * 4.8 + i * ((Math.PI * 2) / 3);
        return { i, a, depth: 0.5 + 0.5 * Math.sin(a) };
      })
      .sort((u, v) => u.depth - v.depth);

    for (const item of order) {
      const sx = cx + Math.cos(item.a) * 38 * effScale;
      const sy = cy + Math.sin(item.a) * 12 * effScale;
      const cell = (2.4 + item.depth * 1.55) * effScale;
      ctx.save();
      ctx.globalAlpha = 0.55 + item.depth * 0.45;
      drawGrid(ctx, PIXEL_STAR, cell, sx, sy, starColors[item.i]);
      ctx.restore();
    }
    return;
  }

  // 其余 5 枚动态像素徽章默认定位于角色右上角；右侧贴边藏半身时自动镜像到内侧左上角避免被屏幕右缘切掉
  const bx = Math.round(spriteX + spriteW * (badgeOnLeft ? 0.15 : 0.85));
  const by = Math.round(form === "mini" ? spriteY + spriteH * 0.35 : spriteY + spriteH * 0.18);
  const bScale = 0.78 * effScale;

  if (badge === "ready") {
    const cyc = timeSec % 1.4;
    let hb = 0;
    if (cyc < 0.16) hb = Math.sin((cyc / 0.16) * Math.PI);
    else if (cyc >= 0.24 && cyc < 0.4) hb = 0.65 * Math.sin(((cyc - 0.24) / 0.16) * Math.PI);

    const glowAlpha = 0.1 + hb * 0.16;
    const rad = ctx.createRadialGradient(bx, by, 1, bx, by, 30 * effScale);
    rad.addColorStop(0, `rgba(244,114,182,${glowAlpha})`);
    rad.addColorStop(0.55, `rgba(244,114,182,${glowAlpha * 0.32})`);
    rad.addColorStop(1, "rgba(244,114,182,0)");
    ctx.fillStyle = rad;
    ctx.fillRect(bx - 32 * effScale, by - 32 * effScale, 64 * effScale, 64 * effScale);

    const hCell = (hb > 0.45 ? 4.5 : 3.8) * effScale;
    drawGrid(ctx, HEAVY_HEART, hCell, bx, by, { "3": "#BE185D", "1": "#F472B6" });

    for (const sp of HEART_SPARKS) {
      const local = cyc - sp.delay;
      if (local >= 0 && local < 0.95) {
        const prog = local / 0.95;
        const ease = 1 - Math.pow(1 - prog, 2);
        const alpha = Math.sin(prog * Math.PI);
        const dist = (sp.r0 + (sp.r1 - sp.r0) * ease) * effScale;
        const px = Math.round(bx + Math.cos(sp.ang) * dist);
        const py = Math.round(by + Math.sin(sp.ang) * dist - prog * 5 * effScale);
        ctx.fillStyle = `rgba(${sp.col},${Math.min(1, alpha * 1.15)})`;
        if (sp.cross) {
          const arm = Math.max(2, Math.round(3.2 * effScale));
          const th = Math.max(2, Math.round(2 * effScale));
          ctx.fillRect(px - Math.floor(th / 2), py - arm, th, arm * 2 + 1);
          ctx.fillRect(px - arm, py - Math.floor(th / 2), arm * 2 + 1, th);
        } else {
          const s = Math.max(2, Math.round(sp.sz * effScale));
          ctx.fillRect(px - Math.floor(s / 2), py - Math.floor(s / 2), s, s);
        }
      }
    }
    return;
  }

  // 2. Update（新版微弧折翼混色渐变星矢 + 三色渐变星辉尾迹）
  if (badge === "update") {
    const liftA = Math.sin(timeSec * 3.8) * 4.5 * effScale;
    const rows = GRADIENT_ARC_ARROW.length;
    const cols = GRADIENT_ARC_ARROW[0].length;
    const cell = 3.65 * bScale;
    const sx = Math.round(bx - (cols * cell) / 2);
    const sy = Math.round(by - liftA - (rows * cell) / 2);
    const shimmerPhase = (timeSec * 1.1) % 1.0;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const ch = GRADIENT_ARC_ARROW[r][c];
        if (ch === ".") continue;
        // 纵向 78% + 横向 22% 丝滑混色渐变，随呼吸微微流转
        const baseT = (r / Math.max(1, rows - 1)) * 0.78 + (c / Math.max(1, cols - 1)) * 0.22;
        const waveShift = Math.sin((shimmerPhase * Math.PI * 2) - r * 0.35) * 0.06;
        const rgb = sampleUpdateGradient(baseT + waveShift);
        const finalRgb =
          ch === "2" || ch === "4" ? lerpRgb(rgb, [255, 250, 255], 0.34) : rgb;
        ctx.fillStyle = `rgb(${finalRgb[0]},${finalRgb[1]},${finalRgb[2]})`;
        ctx.fillRect(
          Math.round(sx + c * cell),
          Math.round(sy + r * cell),
          Math.ceil(cell),
          Math.ceil(cell)
        );
      }
    }

    // 4 颗渐变尾迹像素点（冰蓝 / 星紫 / 樱粉）
    const offsets = [-11, -4, 4, 11];
    const trailCols = ["125,211,252", "192,132,252", "244,114,182", "125,211,252"];
    for (let d = 0; d < 4; d++) {
      const dp = (timeSec * 1.45 + d * 0.25) % 1.0;
      const da = Math.sin(dp * Math.PI) * 0.9;
      const dx = bx + offsets[d] * effScale;
      const dy = by + (15 + dp * 14) * effScale;
      ctx.fillStyle = `rgba(${trailCols[d]},${da})`;
      const s = Math.max(2, Math.round(3.2 * effScale));
      ctx.fillRect(Math.round(dx), Math.round(dy), s, s);
    }
    return;
  }

  if (badge === "background") {
    ctx.save();
    ctx.translate(bx - 2 * effScale, by);
    ctx.rotate(Math.sin(timeSec * 2.0) * 0.11);
    drawGrid(ctx, OLD_STYLE_MOON, 4.4 * bScale, 0, 0, {
      "3": "#A855F7",
      "1": "#38BDF8",
      "2": "#E0F2FE",
    });
    ctx.restore();

    const tw = 0.45 + 0.55 * Math.abs(Math.sin(timeSec * 2.8));
    const sx = Math.round(bx + 15 * effScale);
    const sy = Math.round(by - 12 * effScale);
    ctx.fillStyle = `rgba(255,255,255,${tw})`;
    ctx.fillRect(sx, sy, Math.max(3, Math.round(4 * effScale)), Math.max(3, Math.round(4 * effScale)));
    if (tw > 0.72) {
      ctx.fillStyle = `rgba(186,230,253,${(tw - 0.72) * 2.5})`;
      ctx.fillRect(
        sx + Math.round(1 * effScale),
        sy - Math.round(3 * effScale),
        Math.max(2, Math.round(2 * effScale)),
        Math.round(10 * effScale)
      );
      ctx.fillRect(
        sx - Math.round(3 * effScale),
        sy + Math.round(1 * effScale),
        Math.round(10 * effScale),
        Math.max(2, Math.round(2 * effScale))
      );
    }
    return;
  }

  if (badge === "needs_input") {
    const bounceCycle = (timeSec * 2.2) % 1.6;
    let jumpY = 0;
    let sqX = 1;
    let sqY = 1;
    if (bounceCycle < 0.55) {
      const bp = bounceCycle / 0.55;
      jumpY = -Math.sin(bp * Math.PI) * 9 * effScale;
      if (bp < 0.15) {
        sqX = 1.12;
        sqY = 0.88;
      }
    } else if (bounceCycle < 0.7) {
      const lp = (bounceCycle - 0.55) / 0.15;
      sqX = 1 + Math.sin(lp * Math.PI) * 0.14;
      sqY = 1 - Math.sin(lp * Math.PI) * 0.12;
    }
    ctx.save();
    ctx.translate(bx, by + jumpY);
    ctx.scale(sqX, sqY);
    drawGrid(ctx, EXCL_GRID, 3.6 * bScale, 0, 0, { "1": "#FACC15", "2": "#FEF9C3" });
    ctx.restore();
    return;
  }

  if (badge === "blocked") {
    const gStep = Math.floor(timeSec * 22);
    const burstWindow = timeSec % 1.15 < 0.42;
    const isGlitchFrame = burstWindow && (gStep % 3 !== 0 || (gStep * 7) % 5 === 0);
    const isHardDropout = burstWindow && gStep % 5 === 1;
    const cell = 4.0 * bScale;

    if (isHardDropout) {
      ctx.save();
      ctx.globalAlpha = 0.28;
      drawGrid(ctx, X_GRID, cell, bx - 3 * effScale, by, { "1": "#38BDF8", "2": "#E0F2FE" });
      drawGrid(ctx, X_GRID, cell, bx + 3 * effScale, by, { "1": "#FB7185", "2": "#FFE4E6" });
      ctx.restore();
    } else if (isGlitchFrame) {
      const jx = (((gStep * 13) % 7) - 3) * 1.1 * effScale;
      const jy = (((gStep * 17) % 5) - 2) * 0.8 * effScale;
      const split = (2.6 + (gStep % 3) * 1.3) * effScale;
      ctx.save();
      ctx.globalAlpha = 0.78;
      drawGrid(ctx, X_GRID, cell, bx + jx - split, by + jy, { "1": "#22D3EE", "2": "#CFFAFE" });
      drawGrid(ctx, X_GRID, cell, bx + jx + split, by + jy, { "1": "#F43F5E", "2": "#FFE4E6" });
      ctx.restore();

      const brightFlash = gStep % 2 === 0;
      const rows = X_GRID.length;
      const cols = X_GRID[0].length;
      const sx = bx + jx - (cols * cell) / 2;
      const sy = by + jy - (rows * cell) / 2;
      for (let r = 0; r < rows; r++) {
        const rowShift = (r + gStep) % 3 === 0 ? (((gStep * 11 + r) % 3) - 1) * 2.8 * effScale : 0;
        for (let c = 0; c < cols; c++) {
          const ch = X_GRID[r][c];
          if (ch === ".") continue;
          ctx.fillStyle = brightFlash
            ? ch === "2"
              ? "#FFFFFF"
              : "#FDA4AF"
            : ch === "2"
              ? "#FFE4E6"
              : "#FB7185";
          ctx.fillRect(
            Math.round(sx + c * cell + rowShift),
            Math.round(sy + r * cell),
            Math.ceil(cell),
            Math.ceil(cell)
          );
        }
      }
      ctx.fillStyle = "rgba(255,255,255,0.45)";
      ctx.fillRect(bx - 24 * effScale, by - 16 * effScale + ((gStep * 15) % 32) * effScale, 48 * effScale, 2);
    } else {
      ctx.save();
      ctx.globalAlpha = 0.88 + Math.sin(timeSec * 14) * 0.12;
      drawGrid(ctx, X_GRID, cell, bx, by, { "1": "#FB7185", "2": "#FFE4E6" });
      ctx.restore();
    }
  }
}

/**
 * 小爱落地特效：双层同心像素圆形水波纹（前后分层）+ 双侧抛物线溅射晶莹水花
 * 参考 make_mini_opt1_opt3.py 的 draw_pixel_ripple_ring 风格
 */
export const LANDING_SPLASH_DURATION_SEC = 0.68;

const SPLASH_DROPLETS = [
  { side: -1, vx: 58, vy: 82, sz: 4, col: "146,224,248" },
  { side: -1, vx: 82, vy: 62, sz: 3, col: "255,252,255" },
  { side: -1, vx: 42, vy: 98, sz: 3, col: "248,154,194" },
  { side: -1, vx: 96, vy: 46, sz: 2, col: "226,250,255" },
  { side: -1, vx: 26, vy: 68, sz: 3, col: "146,224,248" },
  { side: 1, vx: 58, vy: 82, sz: 4, col: "146,224,248" },
  { side: 1, vx: 82, vy: 62, sz: 3, col: "255,252,255" },
  { side: 1, vx: 42, vy: 98, sz: 3, col: "248,154,194" },
  { side: 1, vx: 96, vy: 46, sz: 2, col: "226,250,255" },
  { side: 1, vx: 26, vy: 68, sz: 3, col: "146,224,248" },
] as const;

function drawPixelRippleArc(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  half: "back" | "front",
  mainRgb: string,
  hiRgb: string,
  alpha: number,
  stepPx: number,
  dashed: boolean
): void {
  if (alpha <= 0.03 || rx < 4) return;
  const steps = Math.max(40, Math.round(rx * 2.6));
  const seen = new Set<string>();
  for (let i = 0; i < steps; i++) {
    const ang = (Math.PI * 2 * i) / steps;
    const s = Math.sin(ang);
    if (half === "back" && s >= 0.05) continue;
    if (half === "front" && s < -0.05) continue;
    if (dashed && Math.floor(i / 3) % 2 === 1) continue;
    const px = Math.round((cx + rx * Math.cos(ang)) / stepPx) * stepPx;
    const py = Math.round((cy + ry * s) / stepPx) * stepPx;
    const key = `${px},${py}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const isGlint = (Math.abs(Math.cos(ang)) > 0.72 && i % 3 === 0) || (s > 0.78 && i % 4 === 0);
    ctx.fillStyle = isGlint ? `rgba(${hiRgb},${alpha})` : `rgba(${mainRgb},${alpha})`;
    ctx.fillRect(px, py, stepPx, stepPx);
  }
}

export function drawLandingSplash(
  ctx: CanvasRenderingContext2D,
  layer: "back" | "front",
  elapsedSec: number,
  spriteX: number,
  spriteY: number,
  spriteW: number,
  spriteH: number,
  effScale: number
): void {
  if (elapsedSec < 0 || elapsedSec >= LANDING_SPLASH_DURATION_SEC) return;

  const p = elapsedSec / LANDING_SPLASH_DURATION_SEC;
  const cx = spriteX + spriteW * 0.5;
  const stepPx = Math.max(2, Math.round(2.3 * effScale));
  // 留足 15*effScale 底部空间，确保外环最大纵向半径 (12.2*effScale) 360° 完整闭合不被画布底边切平！
  const cy = spriteY + spriteH - 15 * effScale;

  // 外环水波纹（冰晶蓝 + 星光白高光，完整闭合透视圆形）
  const easeOut = 1 - Math.pow(1 - p, 2.2);
  const outerAlpha = Math.sin(Math.min(1, p) * Math.PI) * 0.96;
  const rx1 = (24 + easeOut * 62) * effScale;
  const ry1 = (4.2 + easeOut * 8.0) * effScale;
  drawPixelRippleArc(ctx, cx, cy, rx1, ry1, layer, "146,224,248", "255,252,255", outerAlpha, stepPx, false);

  // 内环二次粉蓝同心水波纹（延迟 0.12s 扩开，完整闭合）
  if (p > 0.12) {
    const p2 = (p - 0.12) / 0.88;
    const ease2 = 1 - Math.pow(1 - p2, 2.0);
    const innerAlpha = Math.sin(p2 * Math.PI) * 0.88;
    const rx2 = (16 + ease2 * 45) * effScale;
    const ry2 = (3.0 + ease2 * 6.0) * effScale;
    drawPixelRippleArc(ctx, cx, cy, rx2, ry2, layer, "248,154,194", "226,250,255", innerAlpha, stepPx, p2 > 0.55);
  }

  // 前层：双侧溅射晶莹水花抛物线粒子
  if (layer === "front" && p < 0.85) {
    const dp = p / 0.85;
    const dropAlpha = 1 - Math.pow(dp, 1.8);
    for (const d of SPLASH_DROPLETS) {
      const t = dp * 0.58;
      const dx = d.side * (24 * effScale + d.vx * t * effScale);
      const dy = -(d.vy * t - 155 * t * t) * effScale;
      const px = Math.round(cx + dx);
      const py = Math.round(cy + dy);
      const sz = Math.max(2, Math.round(d.sz * effScale));
      ctx.fillStyle = `rgba(${d.col},${dropAlpha})`;
      ctx.fillRect(px, py, sz, sz);
    }
  }
}

/** 仅在忙碌工作 (running) 时显现的竖向 0/1 数据瀑布流（精准贴身环绕飞行雪绒/小爱躯干），闲置时完全 0 透明度 */
export class VerticalDataStream {
  private opacity = 0;
  private initializedRange = false;
  // 贴近角色躯干左右两侧排布（此前按整张 312px 画布顶部初始化导致视觉明显偏上）
  private readonly colX = [-66, -48, -34, 34, 48, 66];
  private readonly colY = [0, 0, 0, 0, 0, 0];
  private readonly colSpeed = [44, 56, 38, 52, 42, 60];
  private readonly bits = [
    ["0", "1", "0", "1"],
    ["1", "0", "1", "0"],
    ["0", "0", "1", "0"],
    ["1", "1", "0", "1"],
    ["0", "1", "1", "0"],
    ["1", "0", "0", "1"],
  ];
  private flipAcc = 0;

  private getVerticalBand(
    form: PetForm,
    spriteY: number,
    spriteH: number,
    effScale: number
  ): { topY: number; bottomY: number; spanH: number; spreadX: number } {
    const bottomY = spriteY + spriteH - (form === "mini" ? 4 : 6) * effScale;
    const topY =
      form === "mini"
        ? spriteY + spriteH * 0.28
        : spriteY + 14 * effScale;
    const spanH = Math.max(72 * effScale, bottomY - topY);
    const spreadX = form === "mini" ? 0.82 : 1.0;
    return { topY, bottomY, spanH, spreadX };
  }

  public update(
    dtSec: number,
    active: boolean,
    form: PetForm,
    spriteY: number,
    spriteH: number,
    effScale: number
  ): void {
    const target = active ? 1 : 0;
    const rate = active ? 3.8 : 5.0;
    const prevOpacity = this.opacity;
    this.opacity += (target - this.opacity) * Math.min(1, dtSec * rate);
    if (this.opacity < 0.01) {
      this.opacity = 0;
      this.initializedRange = false;
      return;
    }

    const { topY, bottomY, spanH } = this.getVerticalBand(form, spriteY, spriteH, effScale);
    if (!this.initializedRange || (prevOpacity < 0.02 && active)) {
      // 淡入首帧把 6 条数据流均匀铺在角色躯干区间内，避免开场飘在头顶上方
      for (let i = 0; i < this.colY.length; i++) {
        const phase = (i * 0.19 + 0.15) % 0.85;
        this.colY[i] = topY + phase * spanH;
      }
      this.initializedRange = true;
    }

    this.flipAcc += dtSec;
    const flipNow = this.flipAcc >= 0.14;
    if (flipNow) this.flipAcc = 0;

    for (let i = 0; i < this.colX.length; i++) {
      this.colY[i] -= this.colSpeed[i] * dtSec * effScale;
      if (this.colY[i] < topY - 20 * effScale) {
        this.colY[i] = bottomY + Math.random() * 14 * effScale;
      } else if (this.colY[i] > bottomY + 30 * effScale) {
        this.colY[i] = bottomY - Math.random() * spanH * 0.6;
      }
      if (flipNow && Math.random() < 0.45) {
        for (let k = 0; k < 4; k++) {
          this.bits[i][k] = Math.random() < 0.5 ? "0" : "1";
        }
      }
    }
  }

  public draw(
    ctx: CanvasRenderingContext2D,
    layer: "back" | "front",
    form: PetForm,
    spriteX: number,
    spriteY: number,
    spriteW: number,
    spriteH: number,
    effScale: number
  ): void {
    if (this.opacity < 0.01) return;
    const cx = spriteX + spriteW * 0.5;
    const { topY, spanH, spreadX } = this.getVerticalBand(form, spriteY, spriteH, effScale);
    const totalTravel = spanH + 34 * effScale;
    ctx.save();
    ctx.font = `bold ${Math.max(8, Math.round(10 * effScale))}px Consolas, monospace`;
    ctx.textAlign = "center";

    for (let i = 0; i < this.colX.length; i++) {
      const isFront = i % 2 === 0;
      if ((layer === "front") !== isFront) continue;
      const isPink = i % 2 === 1;
      const normY = Math.max(0, Math.min(1, (this.colY[i] - (topY - 18 * effScale)) / totalTravel));
      const fade = Math.sin(normY * Math.PI);
      const a = this.opacity * fade;
      if (a <= 0.02) continue;

      const x = Math.round(cx + this.colX[i] * spreadX * effScale);
      const y = Math.round(this.colY[i]);

      if (layer === "back") {
        const lineH = 38 * effScale;
        const grad = ctx.createLinearGradient(x, y, x, y + lineH);
        grad.addColorStop(0, "rgba(125,211,252,0)");
        grad.addColorStop(
          0.45,
          isPink ? `rgba(244,114,182,${a * 0.48})` : `rgba(125,211,252,${a * 0.52})`
        );
        grad.addColorStop(1, "rgba(192,132,252,0)");
        ctx.fillStyle = grad;
        ctx.fillRect(x - 1, y, 2, lineH);
      }

      for (let k = 0; k < 4; k++) {
        const bitAlpha = a * (k === 0 ? 0.95 : k === 1 ? 0.8 : k === 2 ? 0.55 : 0.28);
        ctx.fillStyle =
          k === 0
            ? `rgba(240,249,255,${bitAlpha})`
            : isPink
              ? `rgba(244,114,182,${bitAlpha})`
              : `rgba(125,211,252,${bitAlpha})`;
        ctx.fillText(this.bits[i][k], x, y + k * 10.5 * effScale);
      }
    }
    ctx.restore();
  }
}

/** 小爱睡觉时的柔和像素风漂浮 Zzz */
export function drawSleepZzz(
  ctx: CanvasRenderingContext2D,
  timeSec: number,
  spriteX: number,
  spriteY: number,
  spriteW: number,
  spriteH: number,
  effScale: number
): void {
  const bx = spriteX + spriteW * 0.72;
  const by = spriteY + spriteH * 0.44;
  ctx.save();
  ctx.textAlign = "center";
  for (let i = 0; i < 3; i++) {
    const phase = (timeSec * 0.42 + i * 0.33) % 1.0;
    const alpha = Math.sin(phase * Math.PI) * 0.88;
    if (alpha <= 0.05) continue;
    const x = bx + i * 7 * effScale + Math.sin(phase * Math.PI * 2) * 4 * effScale;
    const y = by - phase * 34 * effScale;
    const sz = Math.round((10 + i * 2.5) * effScale);
    ctx.font = `bold ${sz}px Consolas, monospace`;
    ctx.fillStyle = i % 2 === 0 ? `rgba(186,230,253,${alpha})` : `rgba(249,168,212,${alpha})`;
    ctx.fillText(i === 2 ? "Z" : "z", Math.round(x), Math.round(y));
  }
  ctx.restore();
}
