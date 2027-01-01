import type { PetForm } from "./types";

/**
 * 2.00s 官方级爱弥斯电子声痕跃迁（方案 B 最终定案 · 1.5x 震撼尺度）：
 *  - 0.00s ~ 0.42s：旧形态淡出，42 颗数据粒子从真实重心解体旋散（持续至 0.60s）
 *  - 0.42s ~ 1.50s（完整 1.08s 纯声痕驻留）：
 *      1) 中央爱弥斯淡粉双肩高光水晶爱心率先轻盈上浮凝结；
 *      2) 24 路 45° + 90° 全息细电路率先由爱心中心向四周/左右通电拓展铺开骨架（带发光导引头）；
 *      3) 短暂延迟后，73 列纯紫全息像素声痕沿骨架从中心向左右对称慢速扩散（附带轻盈上浮 + 微缩弹出 + 渐显动效）；
 *      4) 展开完毕后，一道高速无边界白紫光波从最左翼尖一口气完整扫出最右翼尖；
 *  - 1.50s ~ 2.00s：漫天星尘柔和解体，42 颗数据粒子向目标形态真实重心精准磁吸合成（1.40s ~ 2.00s），新形态优雅现身
 */
export const TACET_MORPH_DURATION_SEC = 2.0;

export interface MorphFrameResult {
  active: boolean;
  spriteAlpha: number;
  showTargetForm: boolean;
  justCompleted: boolean;
}

interface CircuitTraceSpec {
  pts: ReadonlyArray<readonly [number, number]>;
  main: boolean;
  phase: number;
}

interface TraceMetrics {
  total: number;
  segLens: number[];
}

// 73 列（col = -36..+36）官方爱弥斯非对称大十字星芒轮廓
const TOP_PROFILE: readonly number[] = [
  1, 1, 2, 2, 2, 2, 2, 3, 3, 3,
  3, 4, 4, 5, 5, 5, 4, 4,
  4, 4, 5, 6, 8, 11, 12, 10, 6,
  4, 4, 5, 6, 6, 5,
  9, 14, 16, 18, 16, 11, 7,
  6, 7, 7, 6, 5, 5,
  6, 7, 9, 10, 11, 10, 8, 6, 5,
  5, 6, 6, 6, 5, 5, 6, 5, 5,
  4, 4, 4, 3, 3, 3, 2, 2, 1,
];

const BOT_PROFILE: readonly number[] = [
  1, 1, 2, 2, 2, 2, 2, 2, 3, 3,
  4, 6, 7, 6, 5, 4, 4, 4,
  4, 5, 5, 7, 9, 11, 10, 7, 5,
  4, 4, 5, 6, 6, 5,
  7, 11, 14, 17, 15, 10, 6,
  5, 6, 6, 6, 5, 4,
  4, 5, 7, 9, 10, 9, 6, 5, 4,
  4, 4, 4, 5, 5, 4, 4, 4, 3,
  3, 3, 2, 2, 2, 2, 1, 1, 1,
];

// 标志性悬挑平檐与主塔尖
const CANOPY_BLOCKS: ReadonlyArray<readonly [number, number]> = [
  [-19, -11], [-18, -11], [-17, -11], [-16, -11], [-15, -11], [-14, -11], [-13, -11], [-12, -11], [-11, -11], [-10, -11],
  [-16, -10], [-15, -10], [-14, -10], [-13, -10], [-12, -10],
  [-15, -12], [-14, -12], [-13, -12], [-12, -12],
  [-4, -15], [-3, -15], [-2, -16], [-2, -17], [-1, -18], [0, -19], [1, -19], [1, -18],
  [0, 18], [1, 18], [0, 19],
];

// 13×11 爱弥斯淡粉全息水晶像素爱心
const HEART_GRID: readonly string[] = [
  "0011100011100",
  "0111110111110",
  "1111111111111",
  "1111111111111",
  "1111111111111",
  "0111111111110",
  "0011111111100",
  "0001111111000",
  "0000111110000",
  "0000011100000",
  "0000001000000",
];

// 24 路以中央爱心为源头向四周放射的 45° + 90° 极细全息 PCB 电路
const CIRCUIT_TRACES: readonly CircuitTraceSpec[] = [
  // 左侧中轴主干总线（4条）
  { pts: [[-5.2, -0.5], [-9.2, -0.5], [-11.2, -2.0], [-17.5, -2.0], [-19.5, -0.4], [-27.5, -0.4], [-29.5, -1.3], [-35.2, -1.3]], main: true, phase: 0.0 },
  { pts: [[-5.2, 0.5], [-10.2, 0.5], [-12.2, 1.8], [-19.5, 1.8], [-21.5, 0.4], [-29.5, 0.4], [-31.5, 1.1], [-36.0, 1.1]], main: true, phase: 0.14 },
  { pts: [[-5.0, -1.7], [-8.4, -1.7], [-10.2, -3.5], [-15.8, -3.5], [-18.0, -1.3], [-25.0, -1.3]], main: false, phase: 0.28 },
  { pts: [[-5.0, 1.8], [-8.2, 1.8], [-10.4, 3.8], [-14.8, 3.8], [-17.6, 2.3], [-24.5, 2.3]], main: false, phase: 0.41 },
  // 右侧中轴主干总线（4条）
  { pts: [[5.2, -0.5], [9.5, -0.5], [11.5, -1.9], [18.5, -1.9], [20.5, -0.5], [28.5, -0.5], [30.5, -1.4], [35.5, -1.4]], main: true, phase: 0.05 },
  { pts: [[5.2, 0.6], [10.5, 0.6], [12.5, 1.9], [20.0, 1.9], [22.0, 0.5], [30.0, 0.5], [32.0, -0.3], [36.2, -0.3]], main: true, phase: 0.19 },
  { pts: [[5.0, -1.7], [9.0, -1.7], [11.0, -3.4], [17.0, -3.4], [19.4, -1.6], [26.0, -1.6]], main: false, phase: 0.33 },
  { pts: [[5.0, 1.9], [8.8, 1.9], [11.0, 4.0], [16.0, 4.0], [19.0, 2.2], [25.5, 2.2]], main: false, phase: 0.48 },
  // 中央正上 / 正下垂直高塔主干电路（4条）
  { pts: [[-0.8, -4.9], [-0.8, -9.2], [-1.9, -10.5], [-1.9, -15.2], [-0.8, -16.5], [-0.8, -18.8]], main: true, phase: 0.1 },
  { pts: [[0.9, -4.9], [0.9, -8.4], [2.0, -9.6], [2.0, -13.8], [0.8, -15.2], [0.8, -18.4]], main: true, phase: 0.25 },
  { pts: [[-0.6, 4.9], [-0.6, 9.0], [-1.6, 10.2], [-1.6, 14.0], [-0.5, 15.4], [-0.5, 18.2]], main: true, phase: 0.16 },
  { pts: [[0.8, 4.9], [0.8, 8.6], [1.8, 9.8], [1.8, 13.4], [0.7, 14.8], [0.7, 17.6]], main: true, phase: 0.37 },
  // 四象限 45° 斜向放射神经细丝（12条）
  { pts: [[-3.6, -4.1], [-5.8, -6.3], [-5.8, -8.6]], main: false, phase: 0.52 },
  { pts: [[-4.6, -3.0], [-7.8, -6.2], [-11.5, -6.2], [-13.2, -7.9], [-13.2, -11.4]], main: true, phase: 0.61 },
  { pts: [[-2.3, -4.6], [-3.8, -6.2], [-3.8, -10.6]], main: false, phase: 0.74 },
  { pts: [[3.6, -4.1], [6.0, -6.5], [6.0, -8.6]], main: false, phase: 0.56 },
  { pts: [[4.6, -3.0], [8.2, -6.5], [12.0, -6.5], [14.0, -8.5], [14.0, -10.8]], main: true, phase: 0.67 },
  { pts: [[2.4, -4.6], [4.0, -6.2], [4.0, -9.8]], main: false, phase: 0.8 },
  { pts: [[-2.2, 4.7], [-4.4, 6.9], [-4.4, 9.8]], main: false, phase: 0.59 },
  { pts: [[-3.4, 3.9], [-6.2, 6.7], [-9.8, 6.7], [-12.4, 9.3], [-12.4, 11.0]], main: true, phase: 0.7 },
  { pts: [[-4.6, 2.9], [-6.8, 5.1], [-6.8, 7.6]], main: false, phase: 0.84 },
  { pts: [[2.2, 4.7], [4.6, 7.1], [4.6, 9.6]], main: false, phase: 0.63 },
  { pts: [[3.4, 3.9], [6.6, 7.1], [10.4, 7.1], [13.2, 9.9]], main: true, phase: 0.75 },
  { pts: [[4.6, 2.9], [7.2, 5.5], [7.2, 7.8]], main: false, phase: 0.88 },
];

function hash2(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

const TRACE_METRICS: readonly TraceMetrics[] = CIRCUIT_TRACES.map((tr) => {
  let total = 0;
  const segLens: number[] = [];
  for (let i = 0; i < tr.pts.length - 1; i++) {
    const len = Math.hypot(tr.pts[i + 1][0] - tr.pts[i][0], tr.pts[i + 1][1] - tr.pts[i][1]);
    segLens.push(len);
    total += len;
  }
  return { total, segLens };
});

function drawCrystalCell(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  col: number,
  row: number,
  cell: number,
  masterA: number,
  dissolveP: number,
  tickFast: number,
  isEdge: boolean,
  isTopEdge: boolean,
  distRatio: number,
  absCol: number,
  appearP: number,
  scanStrength: number
): void {
  const h = hash2(col * 1.3 + 17, row * 1.7 + 31);
  const h2 = hash2(col * 3.7 + 5, row * 2.9 + 19);

  // 轻盈上浮 + 微缩弹出 + 丝滑渐显（每格带细微随机错落感）
  const staggered = Math.max(0, Math.min(1, (appearP - h * 0.16) / 0.84));
  if (staggered <= 0.01) return;
  const easeIn = 1 - Math.pow(1 - staggered, 3);

  const floatOffsetY = (1 - easeIn) * (2.6 + h2 * 1.4) * cell;
  const popScale = 0.72 + 0.28 * easeIn;

  // 消散阶段：逐格随机星散
  const dEase = dissolveP * dissolveP;
  const spreadDx = dEase * (col * 0.24 + (h - 0.5) * 7.5) * cell;
  const spreadDy = dEase * (-2.2 - h2 * 7.8) * cell;
  const shrink = popScale * (1 - dissolveP * (0.25 + 0.4 * h));

  const rx = cx + col * cell - cell * shrink * 0.5 + spreadDx;
  const ry = cy + row * cell - cell * shrink * 0.5 + floatOffsetY + spreadDy;
  const gap = Math.max(0.6, cell * 0.13);
  const rw = Math.max(1.1, cell * shrink - gap);

  const sparkle = (tickFast + Math.abs(col * 3 + row * 5)) % 23 === 0;
  const birthRim = Math.sin(staggered * Math.PI) * (1 - staggered) * 0.65;

  let strokeRGB = "192,132,252";
  let fillRGB = "126,34,206";
  let fillAlpha = 0.2;
  let strokeAlpha = 0.86;

  if (scanStrength > 0.15) {
    // 方案 B 优化版高速完整白光扫描：晶格自身柔和爆亮再回落
    const s = scanStrength;
    strokeRGB = s > 0.55 ? "250,245,255" : "233,213,255";
    fillRGB = s > 0.55 ? "216,180,254" : "192,132,252";
    fillAlpha = 0.24 + s * 0.44;
    strokeAlpha = 0.88 + s * 0.12;
  } else if (birthRim > 0.25 || (sparkle && isEdge)) {
    strokeRGB = "233,213,255";
    fillRGB = "168,85,247";
    fillAlpha = 0.3 + birthRim * 0.18;
    strokeAlpha = 0.96;
  } else if (distRatio > 0.78 || isEdge) {
    strokeRGB = h > 0.48 ? "216,180,254" : "168,85,247";
    fillRGB = "147,51,234";
    fillAlpha = 0.16 + (h > 0.72 ? 0.24 : 0);
    strokeAlpha = 0.92;
  } else if (h > 0.78) {
    strokeRGB = "233,213,255";
    fillRGB = "168,85,247";
    fillAlpha = 0.5;
    strokeAlpha = 0.9;
  } else {
    strokeRGB = "168,85,247";
    fillRGB = "107,33,168";
    fillAlpha = 0.24;
    strokeAlpha = 0.78;
  }

  let finalA = masterA * easeIn;
  if (absCol > 27) {
    finalA *= Math.max(0.35, 0.95 - (absCol - 27) * 0.045);
  }

  ctx.fillStyle = `rgba(${fillRGB},${finalA * fillAlpha})`;
  ctx.fillRect(rx, ry, rw, rw);

  ctx.strokeStyle = `rgba(${strokeRGB},${finalA * strokeAlpha})`;
  ctx.lineWidth = Math.max(0.75, cell * 0.13);
  ctx.strokeRect(rx + 0.35, ry + 0.35, Math.max(0.7, rw - 0.7), Math.max(0.7, rw - 0.7));

  if (isTopEdge && (absCol <= 3 || (col <= -10 && col >= -19)) && h > 0.3) {
    ctx.fillStyle = `rgba(233,213,255,${finalA * 0.62})`;
    ctx.fillRect(rx - cell * 0.6, ry - 1.1, rw + cell * 1.2, Math.max(0.75, cell * 0.11));
  }
}

/**
 * 渲染最终定案版官方爱弥斯声痕（方案 B + 电路率先拓展 → 短暂延迟后紫色声痕上浮渐显 + 高速完整无边界白光扫描）
 */
export function drawOfficialTacetMark(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  cell: number,
  elapsedSec: number,
  durationSec = 1.84,
  showNebula = true
): void {
  const dur = Math.max(0.2, durationSec);
  const t = Math.max(0, Math.min(dur, elapsedSec));
  const u = t / dur;

  // 1) 中央爱弥斯淡粉像素爱心率先柔和上浮凝结 (u ∈ [0.00, 0.12])
  const heartIn = Math.min(1, u / 0.12);

  // 2) 电路率先由中心向四周/左右通电拓展铺开骨架 (u ∈ [0.02, 0.36])
  const traceP = Math.max(0, Math.min(1, (u - 0.02) / 0.34));

  // 3) 短暂延迟后（晚电路 ~0.18s），纯紫全息声痕沿骨架从中心向左右对称慢速上浮渐显 (u ∈ [0.12, 0.52])
  const purpleRaw = Math.max(0, Math.min(1, (u - 0.12) / 0.4));
  const purpleEase =
    purpleRaw < 0.5
      ? 2 * purpleRaw * purpleRaw
      : 1 - Math.pow(-2 * purpleRaw + 2, 2) / 2;
  const reachX = purpleEase * 41.5;
  const featherCols = 6.2;

  // 4) 展开完毕后，高速完整左→右无边界白光扫描波 (u ∈ [0.51, 0.78])
  let scanCol = -999;
  let scanGlobalA = 0;
  if (u >= 0.51 && u <= 0.78) {
    const su = (u - 0.51) / 0.27;
    scanCol = -42 + su * 84; // -42 -> +42 100% 完整扫过全幅 73 列并扫出右翼尖
    scanGlobalA = Math.min(1, su / 0.1) * Math.min(1, (1 - su) / 0.1);
  }

  // 5) 末尾柔和星尘消散 (u ∈ [0.80, 1.00])
  const dissolveP = Math.max(0, Math.min(1, (u - 0.8) / 0.2));
  const masterA = Math.min(1, u / 0.07) * (1 - dissolveP);
  if (masterA <= 0.005) return;

  ctx.save();

  // =========================================================================
  // LAYER 0: 底层幽蓝星云冷辉（随紫色声痕上浮扩散由中心渐显）
  // =========================================================================
  if (showNebula && reachX > 0.5) {
    const blobs = [
      { x: -19.0, y: -7.0, r: 15.0, rgb: "59,130,246", a: 0.34 },
      { x: -20.5, y: 8.5, r: 10.5, rgb: "37,99,235", a: 0.26 },
      { x: 18.5, y: -5.8, r: 12.5, rgb: "59,130,246", a: 0.28 },
      { x: 30.5, y: 0.2, r: 12.0, rgb: "96,165,250", a: 0.32 },
      { x: 9.5, y: 12.5, r: 11.5, rgb: "37,99,235", a: 0.24 },
      { x: 0, y: 0, r: 19.0, rgb: "147,51,234", a: 0.26 },
      { x: -12.5, y: -3.5, r: 11.5, rgb: "168,85,247", a: 0.22 },
      { x: 14.0, y: -1.0, r: 11.5, rgb: "168,85,247", a: 0.21 },
    ];
    for (let i = 0; i < blobs.length; i++) {
      const b = blobs[i];
      const reveal = Math.max(0, Math.min(1, (reachX - Math.abs(b.x) * 0.8) / 9.0));
      if (reveal <= 0.02) continue;
      const nebA = masterA * reveal;
      const driftX = Math.sin(t * 2.1 + i * 1.7) * 0.65 * cell;
      const driftY = Math.cos(t * 1.8 + i * 2.3) * 0.55 * cell;
      const bx = cx + b.x * cell + driftX;
      const by = cy + b.y * cell + driftY;
      const br = b.r * cell * (0.86 + 0.14 * reveal);
      const g = ctx.createRadialGradient(bx, by, br * 0.08, bx, by, br);
      g.addColorStop(0, `rgba(${b.rgb},${nebA * b.a})`);
      g.addColorStop(0.55, `rgba(${b.rgb},${nebA * b.a * 0.42})`);
      g.addColorStop(1, `rgba(${b.rgb},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // =========================================================================
  // LAYER 1: 纯紫全息像素晶格（在电路先行铺网短暂延迟后，由中心向左右慢速上浮渐显）
  // =========================================================================
  if (reachX > 0.2) {
    const safeRx = 5.45;
    const safeRy = 4.65;
    const tickFast = Math.floor(t * 16);

    for (let idx = 0; idx < TOP_PROFILE.length; idx++) {
      const col = idx - 36;
      const absCol = Math.abs(col);
      if (absCol > reachX) continue;

      const appearP = Math.min(1, (reachX - absCol) / featherCols);
      const waveBeat =
        u > 0.25 && u < 0.85
          ? Math.sin(t * 9.5 - absCol * 0.34 + (col < 0 ? 0.5 : 0)) * 0.55
          : 0;
      const baseTop = TOP_PROFILE[idx];
      const baseBot = BOT_PROFILE[idx];
      const topH = Math.max(1, Math.round(baseTop + (baseTop >= 5 ? waveBeat : waveBeat * 0.3)));
      const botH = Math.max(1, Math.round(baseBot + (baseBot >= 5 ? -waveBeat * 0.75 : waveBeat * 0.28)));
      const axisGap = absCol >= 6 && absCol <= 29 ? (absCol <= 20 ? 1.55 : 0.95) : 0;

      let scanStrength = 0;
      if (scanGlobalA > 0.01) {
        const dist = col - scanCol;
        const sigma = dist < 0 ? 3.2 : 1.7;
        scanStrength = Math.exp(-(dist * dist) / (2 * sigma * sigma)) * scanGlobalA;
      }

      for (let row = -topH; row <= botH; row++) {
        const absRow = Math.abs(row);
        if ((col * col) / (safeRx * safeRx) + (row * row) / (safeRy * safeRy) < 1.0) continue;
        if (axisGap > 0 && absRow <= axisGap) continue;
        if (col === 0 && absRow >= 6 && absRow <= 15 && absRow % 3 !== 0) continue;

        const h = hash2(col * 1.3 + 17, row * 1.7 + 31);
        const isTopEdge = row === -topH;
        const isBotEdge = row === botH;
        const isEdge = isTopEdge || isBotEdge;
        const distRatio = row < 0 ? absRow / Math.max(1, topH) : absRow / Math.max(1, botH);

        if (!isEdge && distRatio < 0.72 && h < 0.25) continue;
        if (isEdge && h < 0.13) continue;

        drawCrystalCell(
          ctx,
          cx,
          cy,
          col,
          row,
          cell,
          masterA,
          dissolveP,
          tickFast,
          isEdge,
          isTopEdge,
          distRatio,
          absCol,
          appearP,
          scanStrength
        );
      }
    }

    for (let bi = 0; bi < CANOPY_BLOCKS.length; bi++) {
      const [col, row] = CANOPY_BLOCKS[bi];
      const absCol = Math.abs(col);
      if (absCol > reachX) continue;
      const appearP = Math.min(1, (reachX - absCol) / featherCols);
      let scanStrength = 0;
      if (scanGlobalA > 0.01) {
        const dist = col - scanCol;
        const sigma = dist < 0 ? 3.2 : 1.7;
        scanStrength = Math.exp(-(dist * dist) / (2 * sigma * sigma)) * scanGlobalA;
      }
      drawCrystalCell(
        ctx,
        cx,
        cy,
        col,
        row,
        cell,
        masterA,
        dissolveP,
        tickFast,
        true,
        row < 0,
        1.0,
        absCol,
        appearP,
        scanStrength
      );
    }
  }

  // =========================================================================
  // LAYER 2: 24 路 45° + 90° 全息细电路（率先从中心爱心向外通电生长铺网，带发光导引头！）
  // =========================================================================
  if (traceP > 0.01) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const spread = 1 + dissolveP * 0.14;
    for (let ti = 0; ti < CIRCUIT_TRACES.length; ti++) {
      const tr = CIRCUIT_TRACES[ti];
      const met = TRACE_METRICS[ti];
      // 轻微错峰，由中心爱心向四周/左右流畅铺出电路骨架
      const localP = Math.max(0, Math.min(1, (traceP - (ti % 4) * 0.025) / 0.9));
      if (localP <= 0.005) continue;

      const drawLen = met.total * (1 - Math.pow(1 - localP, 1.85));
      let remain = drawLen;
      let tipX = cx + tr.pts[0][0] * cell * spread;
      let tipY = cy + tr.pts[0][1] * cell * spread;

      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      for (let s = 0; s < tr.pts.length - 1; s++) {
        const slen = met.segLens[s];
        const [ax, ay] = tr.pts[s];
        const [bx, by] = tr.pts[s + 1];
        if (remain >= slen) {
          tipX = cx + bx * cell * spread;
          tipY = cy + by * cell * spread;
          ctx.lineTo(tipX, tipY);
          remain -= slen;
        } else {
          const frac = slen > 0 ? remain / slen : 0;
          tipX = cx + (ax + (bx - ax) * frac) * cell * spread;
          tipY = cy + (ay + (by - ay) * frac) * cell * spread;
          ctx.lineTo(tipX, tipY);
          remain = 0;
          break;
        }
      }

      // 外辉
      ctx.strokeStyle = tr.main
        ? `rgba(147,197,253,${masterA * 0.36})`
        : `rgba(196,181,253,${masterA * 0.28})`;
      ctx.lineWidth = Math.max(1.4, cell * (tr.main ? 0.34 : 0.24));
      ctx.stroke();

      // 纤细锋利核心导线
      ctx.strokeStyle = tr.main
        ? `rgba(219,234,254,${masterA * 0.92})`
        : `rgba(221,214,254,${masterA * 0.78})`;
      ctx.lineWidth = Math.max(0.75, cell * (tr.main ? 0.15 : 0.11));
      ctx.stroke();

      // 生长尖端亮白通电导引头 / 展开完毕末端微过孔环
      const padR = Math.max(1.1, cell * (tr.main ? 0.22 : 0.16));
      if (localP < 0.98) {
        ctx.fillStyle = `rgba(255,255,255,${masterA})`;
        ctx.beginPath();
        ctx.arc(tipX, tipY, padR * 1.15, 0, Math.PI * 2);
        ctx.fill();
      } else if (tr.main) {
        ctx.strokeStyle = `rgba(224,242,254,${masterA * 0.85})`;
        ctx.lineWidth = Math.max(0.75, cell * 0.12);
        ctx.strokeRect(tipX - padR, tipY - padR, padR * 2, padR * 2);
      }

      // 驻留期持续向外奔涌的能量脉冲流
      if (localP > 0.65 && dissolveP < 0.5) {
        const pulseDist = ((t * 1.45 + tr.phase) % 1.0) * met.total;
        const tailLen = Math.min(met.total * 0.24, 4.8);
        const p0 = Math.max(0, pulseDist - tailLen);
        const p1 = pulseDist;

        const sampleAt = (d: number): [number, number] => {
          let acc = 0;
          for (let s = 0; s < met.segLens.length; s++) {
            const sl = met.segLens[s];
            if (acc + sl >= d || s === met.segLens.length - 1) {
              const frac = sl > 0 ? Math.max(0, Math.min(1, (d - acc) / sl)) : 0;
              const [ax, ay] = tr.pts[s];
              const [bx, by] = tr.pts[s + 1];
              return [
                cx + (ax + (bx - ax) * frac) * cell * spread,
                cy + (ay + (by - ay) * frac) * cell * spread,
              ];
            }
            acc += sl;
          }
          const lp = tr.pts[tr.pts.length - 1];
          return [cx + lp[0] * cell * spread, cy + lp[1] * cell * spread];
        };

        const [hx, hy] = sampleAt(p1);
        const [tx, ty] = sampleAt(p0);
        const lg = ctx.createLinearGradient(tx, ty, hx, hy);
        lg.addColorStop(0, "rgba(255,255,255,0)");
        lg.addColorStop(0.7, `rgba(186,230,253,${masterA * 0.86})`);
        lg.addColorStop(1, `rgba(255,255,255,${masterA})`);
        ctx.strokeStyle = lg;
        ctx.lineWidth = Math.max(1.2, cell * 0.22);
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(hx, hy);
        ctx.stroke();

        ctx.fillStyle = `rgba(255,255,255,${masterA})`;
        ctx.beginPath();
        ctx.arc(hx, hy, Math.max(1.1, cell * 0.19), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // =========================================================================
  // LAYER 2.5: 方案 B 无边界柔和扫描微芒（无硬椭圆罩）
  // =========================================================================
  if (scanGlobalA > 0.02) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const sx = cx + scanCol * cell;
    const haloR = 13.0 * cell;
    const rg = ctx.createRadialGradient(sx, cy, 0, sx, cy, haloR);
    rg.addColorStop(0, `rgba(248,245,255,${masterA * scanGlobalA * 0.22})`);
    rg.addColorStop(0.35, `rgba(216,180,254,${masterA * scanGlobalA * 0.11})`);
    rg.addColorStop(1, "rgba(192,132,252,0)");
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(sx, cy, haloR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // =========================================================================
  // LAYER 3: 光学星芒耀斑
  // =========================================================================
  if (reachX > 4.0) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const flares = [
      { x: 6.4, y: -1.6, r: 5.8, rgb: "238,242,255", a: 0.42 },
      { x: -13.0, y: -10.0, r: 6.2, rgb: "233,213,255", a: 0.36 },
      { x: 25.5, y: -1.0, r: 5.8, rgb: "216,180,254", a: 0.26 },
      { x: -0.4, y: -12.0, r: 5.2, rgb: "233,213,255", a: 0.26 },
    ];
    for (let i = 0; i < flares.length; i++) {
      const f = flares[i];
      const fRev = Math.max(0, Math.min(1, (reachX - Math.abs(f.x)) / 6.0));
      if (fRev <= 0.02) continue;
      const flareA = masterA * fRev;
      const pulse = 0.78 + 0.22 * Math.sin(t * 5.2 + i * 2.1);
      const fx = cx + f.x * cell;
      const fy = cy + f.y * cell;
      const fr = f.r * cell * pulse;
      const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, fr);
      g.addColorStop(0, `rgba(${f.rgb},${flareA * f.a * pulse})`);
      g.addColorStop(0.45, `rgba(192,132,252,${flareA * f.a * 0.38 * pulse})`);
      g.addColorStop(1, "rgba(192,132,252,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(fx, fy, fr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // =========================================================================
  // LAYER 4: 漂浮全息像素星尘微粒
  // =========================================================================
  if (u > 0.1 && u < 0.96) {
    for (let m = 0; m < 28; m++) {
      const h1 = hash2(m + 11, 5.7);
      const h2 = hash2(m + 29, 9.3);
      const relX = (h1 - 0.5) * 66;
      if (Math.abs(relX) > Math.max(reachX, traceP * 36)) continue;
      const life = (t * (0.65 + h1 * 0.55) + h2) % 1.0;
      const aP = Math.sin(life * Math.PI) * masterA * 0.85;
      if (aP <= 0.04) continue;
      const px = cx + relX * cell + Math.sin(t * 3 + m) * cell;
      const py = cy + (h2 - 0.5) * 32 * cell - life * 5.5 * cell;
      const ps = Math.max(1.4, cell * (0.26 + (m % 3) * 0.11));
      const palette = [
        `rgba(251,207,232,${aP})`,
        `rgba(147,197,253,${aP})`,
        `rgba(216,180,254,${aP})`,
        `rgba(255,255,255,${aP})`,
      ];
      ctx.fillStyle = palette[m % 4];
      ctx.fillRect(px, py, ps, ps);
    }
  }

  // =========================================================================
  // LAYER 5: 中央绝对焦点 — 爱弥斯淡粉全息水晶像素爱心（轻盈上浮凝结 + 双肩高光块）
  // =========================================================================
  const heartEase = 1 - Math.pow(1 - heartIn, 2.8);
  const heartA = heartEase * (1 - dissolveP);
  if (heartA > 0.03) {
    const bc = (t % 0.82) / 0.82;
    const beatBoost =
      bc < 0.16
        ? Math.sin((bc / 0.16) * Math.PI) * 0.11
        : bc >= 0.24 && bc < 0.4
          ? Math.sin(((bc - 0.24) / 0.16) * Math.PI) * 0.06
          : 0;
    const popScale = 0.62 + 0.38 * heartEase;
    const heartFloatY = (1 - heartEase) * 2.4 * cell;

    const backR = 6.1 * cell * popScale;
    const bgGrad = ctx.createRadialGradient(
      cx,
      cy + heartFloatY,
      cell * 1.4,
      cx,
      cy + heartFloatY,
      backR
    );
    bgGrad.addColorStop(0, `rgba(38,12,32,${heartA * 0.46})`);
    bgGrad.addColorStop(0.68, `rgba(26,10,36,${heartA * 0.18})`);
    bgGrad.addColorStop(1, "rgba(26,10,36,0)");
    ctx.fillStyle = bgGrad;
    ctx.beginPath();
    ctx.arc(cx, cy + heartFloatY, backR, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const glowR = 7.0 * cell * (1 + beatBoost * 0.6) * popScale;
    const pinkGlow = ctx.createRadialGradient(
      cx,
      cy + heartFloatY,
      cell * 0.5,
      cx,
      cy + heartFloatY,
      glowR
    );
    pinkGlow.addColorStop(0, `rgba(255,226,242,${heartA * 0.42})`);
    pinkGlow.addColorStop(0.48, `rgba(249,168,212,${heartA * 0.25})`);
    pinkGlow.addColorStop(1, "rgba(244,114,182,0)");
    ctx.fillStyle = pinkGlow;
    ctx.beginPath();
    ctx.arc(cx, cy + heartFloatY, glowR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const rows = HEART_GRID.length;
    const cols = HEART_GRID[0].length;
    const hp = cell * 0.72 * (1 + beatBoost) * popScale;
    const hx0 = cx - (cols * hp) / 2;
    const hy0 = cy + heartFloatY - (rows * hp) / 2 + cell * 0.2;
    const heartTick = Math.floor(t * 10);
    const dEase = dissolveP * dissolveP;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (HEART_GRID[r][c] !== "1") continue;

        const isEdge =
          r === 0 ||
          r === rows - 1 ||
          c === 0 ||
          c === cols - 1 ||
          HEART_GRID[r - 1][c] === "0" ||
          HEART_GRID[r + 1][c] === "0" ||
          HEART_GRID[r][c - 1] === "0" ||
          HEART_GRID[r][c + 1] === "0";

        const isShoulderGlint =
          (r === 0 && (c === 2 || c === 3 || c === 9 || c === 10)) ||
          (r === 1 && (c === 2 || c === 10));
        const isInnerCrystal =
          (r === 4 && c === 6) || (r === 3 && c === 8) || (r === 2 && c === 3);
        const ch = hash2(r * 3.1 + 4, c * 5.3 + 9);
        const chX = hash2(r * 7.7 + 13, c * 11.3 + 2);
        const chY = hash2(r * 13.1 + 3, c * 5.9 + 27);
        const twinkle = (heartTick + r * 5 + c * 3) % 11 === 0;

        const dxC = dEase * ((c - 6) * 1.15 + (chX - 0.5) * 8.5) * cell;
        const dyC = dEase * (-1.6 - chY * 9.5 + (r - 5) * 0.55) * cell;
        const shrink = 1 - dissolveP * (0.25 + 0.45 * chX);

        const px = hx0 + c * hp + dxC + hp * (1 - shrink) * 0.5;
        const py = hy0 + r * hp + dyC + hp * (1 - shrink) * 0.5;
        const gap = Math.max(0.45, hp * 0.1);
        const sz = Math.max(1.1, hp * shrink - gap);

        let fillRGB: string;
        let fillA: number;
        let strokeRGB: string;
        let strokeA: number;
        if (isShoulderGlint) {
          fillRGB = "255,244,250";
          fillA = heartA * 0.98;
          strokeRGB = "255,255,255";
          strokeA = heartA * 0.95;
        } else if (isEdge) {
          fillRGB = "244,114,182";
          fillA = heartA * 0.92;
          strokeRGB = "253,215,235";
          strokeA = heartA * 0.92;
        } else if (isInnerCrystal || twinkle) {
          fillRGB = "255,235,245";
          fillA = heartA * 0.95;
          strokeRGB = "249,168,212";
          strokeA = heartA * 0.65;
        } else if (ch < 0.26) {
          fillRGB = "236,72,153";
          fillA = heartA * 0.76;
          strokeRGB = "249,168,212";
          strokeA = heartA * 0.55;
        } else if (r <= 4) {
          fillRGB = "252,216,236";
          fillA = heartA * 0.94;
          strokeRGB = "244,114,182";
          strokeA = heartA * 0.4;
        } else {
          fillRGB = "249,168,212";
          fillA = heartA * 0.91;
          strokeRGB = "244,114,182";
          strokeA = heartA * 0.44;
        }

        ctx.fillStyle = `rgba(${fillRGB},${fillA})`;
        ctx.fillRect(px, py, sz, sz);

        if (sz >= 1.8) {
          ctx.strokeStyle = `rgba(${strokeRGB},${strokeA})`;
          ctx.lineWidth = Math.max(0.65, hp * 0.13);
          ctx.strokeRect(px + 0.3, py + 0.3, Math.max(0.7, sz - 0.6), Math.max(0.7, sz - 0.6));
        }
      }
    }

    if (dissolveP < 0.5) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const sA = heartA * (1 - dissolveP * 2);
      const shoulderPts: ReadonlyArray<readonly [number, number]> = [
        [hx0 + 2.8 * hp, hy0 + 0.5 * hp],
        [hx0 + 10.1 * hp, hy0 + 0.5 * hp],
      ];
      for (let si = 0; si < shoulderPts.length; si++) {
        const [sx, sy] = shoulderPts[si];
        const sp = 0.75 + 0.25 * Math.sin(t * 8.0 + si * 1.9);
        const sr = 2.5 * cell * sp * popScale;
        const sg = ctx.createRadialGradient(sx, sy, 0, sx, sy, sr);
        sg.addColorStop(0, `rgba(255,248,252,${sA * 0.92 * sp})`);
        sg.addColorStop(0.45, `rgba(251,207,232,${sA * 0.45 * sp})`);
        sg.addColorStop(1, "rgba(251,207,232,0)");
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  ctx.restore();
}

export class TacetMorphController {
  private elapsedSec = -1;
  private fromForm: PetForm = "full";
  private toForm: PetForm = "mini";
  private swapped = false;
  private onMidSwap?: (target: PetForm) => void;
  private onComplete?: (target: PetForm) => void;

  public isActive(): boolean {
    return this.elapsedSec >= 0;
  }

  public getTargetForm(): PetForm {
    return this.toForm;
  }

  public start(
    from: PetForm,
    to: PetForm,
    onMidSwap?: (target: PetForm) => void,
    onComplete?: (target: PetForm) => void
  ): void {
    this.fromForm = from;
    this.toForm = to;
    this.elapsedSec = 0;
    this.swapped = false;
    this.onMidSwap = onMidSwap;
    this.onComplete = onComplete;
  }

  public debugSeek(elapsedSec: number): void {
    this.elapsedSec = elapsedSec;
  }

  public update(dtSec: number): MorphFrameResult {
    if (this.elapsedSec < 0) {
      return { active: false, spriteAlpha: 1, showTargetForm: true, justCompleted: false };
    }

    this.elapsedSec += dtSec;
    if (this.elapsedSec >= TACET_MORPH_DURATION_SEC) {
      const target = this.toForm;
      this.elapsedSec = -1;
      if (!this.swapped) {
        this.swapped = true;
        this.onMidSwap?.(target);
      }
      const cb = this.onComplete;
      this.onMidSwap = undefined;
      this.onComplete = undefined;
      cb?.(target);
      return { active: false, spriteAlpha: 1, showTargetForm: true, justCompleted: true };
    }

    const tSec = this.elapsedSec;
    let spriteAlpha = 1;
    let showTargetForm = false;

    // 完整 2.00s：0.00~0.42s 旧形态淡出；0.42~1.50s（1.08s）纯声痕驻留；1.50~2.00s 新形态淡入
    if (tSec < 0.42) {
      const t = tSec / 0.42;
      spriteAlpha = Math.max(0, 1 - t * t);
      showTargetForm = false;
    } else if (tSec < 1.5) {
      if (!this.swapped) {
        this.swapped = true;
        this.onMidSwap?.(this.toForm);
      }
      spriteAlpha = 0;
      showTargetForm = true;
    } else {
      if (!this.swapped) {
        this.swapped = true;
        this.onMidSwap?.(this.toForm);
      }
      const t = (tSec - 1.5) / (TACET_MORPH_DURATION_SEC - 1.5);
      spriteAlpha = Math.min(1, 1 - Math.pow(1 - t, 2.2));
      showTargetForm = true;
    }

    return { active: true, spriteAlpha, showTargetForm, justCompleted: false };
  }

  public drawOverlay(
    ctx: CanvasRenderingContext2D,
    spriteX: number,
    spriteY: number,
    spriteW: number,
    spriteH: number,
    scale: number,
    canvasW?: number,
    canvasH?: number
  ): void {
    if (this.elapsedSec < 0) return;

    const elapsed = this.elapsedSec;
    const dur = TACET_MORPH_DURATION_SEC;
    const cx = spriteX + spriteW * 0.5;
    // 略微抬高声痕中心至 y=36% 处，让 1.5 倍放大的上下主高塔与底部留白完美居中无裁切
    const cy = spriteY + spriteH * 0.36;
    const sc = scale;

    // 0. 42 颗数据粒子：解体 0.00~0.60s & 低重心精准合成 1.40~2.00s
    if (elapsed < 0.6 || elapsed > dur - 0.6) {
      const isDissolve = elapsed < 0.6;
      const pt = isDissolve ? elapsed / 0.6 : (elapsed - (dur - 0.6)) / 0.6;
      const pa = Math.sin(Math.min(1, Math.max(0, pt)) * Math.PI);
      if (pa > 0.03) {
        const isMiniBody = isDissolve ? this.fromForm === "mini" : this.toForm === "mini";
        const bodyCY = isMiniBody ? spriteY + spriteH * 0.72 : spriteY + spriteH * 0.56;
        const bodySpanY = (isMiniBody ? 56 : 96) * sc;
        const bodySpanX = (isMiniBody ? 76 : 92) * sc;

        for (let k = 0; k < 42; k++) {
          let h1 = Math.sin((k + 1) * 12.9898) * 43758.5453;
          h1 -= Math.floor(h1);
          let h2 = Math.sin((k + 1) * 78.233) * 24634.6345;
          h2 -= Math.floor(h2);
          const ang = (k / 42) * Math.PI * 2 + h1 * 0.5;
          const bx = cx + (h1 - 0.5) * bodySpanX;
          const by = bodyCY + (h2 - 0.5) * bodySpanY;
          const br = (62 + h2 * 76) * sc;
          const sx = cx + Math.cos(ang) * br;
          const sy = cy + Math.sin(ang) * br * 0.64 - (isDissolve ? 14 * pt * sc : 0);
          const ease = isDissolve ? 1 - Math.pow(1 - pt, 2.2) : Math.pow(pt, 1.9);
          const x = isDissolve ? bx + (sx - bx) * ease : sx + (bx - sx) * ease;
          const y = isDissolve ? by + (sy - by) * ease : sy + (by - sy) * ease;
          const sz = Math.max(2, Math.round((3.8 + (k % 3) * 1.6) * sc * (0.65 + 0.35 * pa)));
          ctx.fillStyle =
            k % 3 === 0
              ? `rgba(251,207,232,${pa})`
              : k % 3 === 1
                ? `rgba(147,197,253,${pa})`
                : `rgba(192,132,252,${pa})`;
          ctx.fillRect(Math.round(x - sz / 2), Math.round(y - sz / 2), sz, sz);
        }
      }
    }

    // 1. 放大 1.5 倍后的官方级大十字声痕（活跃窗 0.08s ~ 1.92s = 1.84s）
    const markStart = 0.08;
    const markDur = 1.84;
    const markElapsed = elapsed - markStart;
    if (markElapsed >= 0 && markElapsed <= markDur) {
      const safeW = canvasW ?? Math.max(384, spriteW * 2.4);
      const safeH = canvasH ?? spriteY + spriteH;
      const maxCellByW = (safeW - 14) / 74.0;
      const maxCellByBot = Math.max(2.0, (safeH - cy - 6) / 19.6);
      const maxCellByTop = Math.max(2.0, (cy - 6) / 19.6);
      // 目标尺度 6.45 * sc（默认巨浪级 sc=0.75 时 cell=4.84px，精准放大原版 3.21px 的 1.507 倍！）
      const cell = Math.min(6.45 * sc, maxCellByW, maxCellByBot, maxCellByTop);
      drawOfficialTacetMark(ctx, cx, cy, cell, markElapsed, markDur, true);
    }
  }
}
