import { BASE_SPRITE_RATIO } from "./renderer";
import type { PetForm, WorkArea } from "./types";

/**
 * 与 Rust win_monitor::visible_window_bounds 100% 像素同步的真实可见边界公式
 * 允许透明留白溢出屏幕外，彻底消除拉动顶部/左右壁面的空气墙，
 * 且保证抛射碰撞弹射时是小爱真实身体边缘结结实实撞壁回弹！
 */
export function getVisibleWindowBounds(
  wa: WorkArea,
  winW: number,
  winH: number,
  scaleFactor: number,
  form: PetForm,
  scale: number
): { minX: number; maxX: number; minY: number; maxY: number } {
  const eff = scale * BASE_SPRITE_RATIO * scaleFactor;
  const visW = (form === "mini" ? 124 : 168) * eff;
  const visH = (form === "mini" ? 136 : 190) * eff;
  const sidePad = Math.max(0, Math.round((winW - visW) * 0.5));
  const topPad = Math.max(0, Math.round(winH - visH));

  const minX = wa.left - sidePad;
  const maxX = Math.max(minX, wa.right - winW + sidePad);
  const minY = wa.top - topPad;
  const maxY = Math.max(minY, wa.bottom - winH);
  return { minX, maxX, minY, maxY };
}

export interface FullEdgeDockMetrics {
  visW: number;
  visH: number;
  edgeMinX: number;
  edgeMaxX: number;
  minY: number;
  maxY: number;
  /** 左侧藏半身坐标（藏约 46%、露约 54% 含半张脸与光环，搭配 +14° 歪头探头） */
  dockLeftX: number;
  /** 右侧藏半身坐标（藏约 46%、露约 54%，搭配 -14° 歪头探头） */
  dockRightX: number;
  /** 悬停 / 弹窗 / 状态灯自动探出坐标（完整露身回正 0°，确保身体、右上角状态灯与气泡零裁切） */
  peekLeftX: number;
  peekRightX: number;
  /** 完整滑出屏内安全位置 */
  undockLeftX: number;
  undockRightX: number;
  /** 手动拖到左右边缘触发自动吸边藏半身的中心距阈值 */
  snapThresholdPx: number;
}

/**
 * 飞行雪绒左右边栏藏半身精确几何参数（与 Rust win_monitor::drag_window_bounds 100% 像素同步）
 */
export function getFullEdgeDockMetrics(
  wa: WorkArea,
  winW: number,
  winH: number,
  scaleFactor: number,
  scale: number
): FullEdgeDockMetrics {
  const eff = scale * BASE_SPRITE_RATIO * scaleFactor;
  const visW = 168 * eff;
  const visH = 190 * eff;
  const base = getVisibleWindowBounds(wa, winW, winH, scaleFactor, "full", scale);

  const dockLeftX = Math.round(wa.left - winW * 0.5 + visW * 0.04);
  const dockRightX = Math.round(wa.right - winW * 0.5 - visW * 0.04);
  const peekPad = Math.round(8 * Math.max(0.75, scaleFactor));
  const peekLeftX = Math.round(base.minX + peekPad);
  const peekRightX = Math.round(base.maxX - peekPad);
  const undockLeftX = Math.round(base.minX + visW * 0.16);
  const undockRightX = Math.round(base.maxX - visW * 0.16);
  const snapThresholdPx = Math.round(visW * 0.56);

  return {
    visW,
    visH,
    edgeMinX: base.minX,
    edgeMaxX: base.maxX,
    minY: base.minY,
    maxY: base.maxY,
    dockLeftX,
    dockRightX,
    peekLeftX,
    peekRightX,
    undockLeftX,
    undockRightX,
    snapThresholdPx,
  };
}

/**
 * 二阶欠阻尼果冻弹簧（Juicy Squash & Stretch）
 *  - stretch < 0：垂直压扁 + 水平胖宽（撞地/撞顶）
 *  - stretch > 0：水平压扁 + 垂直拉长（撞左壁/撞右壁）
 *  - 面积守恒：scaleY = 1 + stretch，scaleX = 1 / scaleY，带自然过冲嘟噜回弹！
 */
export class JellySpring {
  private stretch = 0;
  private vel = 0;
  private readonly stiffness = 285;
  private readonly damping = 12.8;

  public impulse(deltaVel: number, instantOffset = 0): void {
    this.vel += deltaVel;
    this.stretch = Math.max(-0.32, Math.min(0.32, this.stretch + instantOffset));
  }

  public update(dtSec: number): void {
    // 子步积分防止大 dt 震荡发散
    const subSteps = 2;
    const h = Math.min(0.025, dtSec) / subSteps;
    for (let i = 0; i < subSteps; i++) {
      const accel = -this.stiffness * this.stretch - this.damping * this.vel;
      this.vel += accel * h;
      this.stretch += this.vel * h;
    }
    this.stretch = Math.max(-0.34, Math.min(0.34, this.stretch));
    if (Math.abs(this.stretch) < 0.001 && Math.abs(this.vel) < 0.005) {
      this.stretch = 0;
      this.vel = 0;
    }
  }

  public getScale(): { scaleX: number; scaleY: number } {
    const scaleY = Math.max(0.7, Math.min(1.34, 1 + this.stretch));
    const scaleX = 1 / scaleY;
    return { scaleX, scaleY };
  }

  public reset(): void {
    this.stretch = 0;
    this.vel = 0;
  }
}

export interface WallSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  rgb: string;
}

export interface ThrowStepResult {
  active: boolean;
  nextX: number;
  nextY: number;
  angleDeg: number;
  hitWall: "none" | "left" | "right" | "top";
  hitFloorBounce: boolean;
  /** 仅达到有效弹射速度阈值时才建议播弹跳音效，过滤快停下时的低能蹭地/蹭墙 */
  bounceSfx: "none" | "boing" | "bonk";
  stopped: boolean;
  bounceCount: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * 小爱斜向抛射 + 抛物线 + 四壁/地面弹性碰撞（速度衰减）+ 旋转角速度引擎
 */
export class ThrowPhysicsEngine {
  private active = false;
  private vx = 0;
  private vy = 0;
  private angleDeg = 0;
  private angularVelDeg = 0;
  private bounceCount = 0;
  private wallBounces = 0;
  private floorBounces = 0;
  private grounded = false;
  private elapsedSec = 0;

  public readonly jelly = new JellySpring();
  public readonly sparks: WallSpark[] = [];

  private readonly gravity = 2350;
  private readonly wallRestitution = 0.64;
  private readonly ceilRestitution = 0.56;
  private readonly floorRestitution = 0.53;

  public isActive(): boolean {
    return this.active;
  }

  public getAngleDeg(): number {
    return this.angleDeg;
  }

  public getBounceCount(): number {
    return this.bounceCount;
  }

  public cancel(): void {
    this.active = false;
    this.vx = 0;
    this.vy = 0;
    this.angleDeg = 0;
    this.angularVelDeg = 0;
    this.grounded = false;
    this.jelly.reset();
  }

  public launch(vx: number, vy: number, scaleFactor = 1.0): void {
    const sf = Math.max(0.75, scaleFactor || 1.0);
    // 非线性软饱和速度压缩：轻甩精准控距、中甩舒展线性、猛甩保留跨屏弹墙彩蛋，且严格保持出手方向
    const rawLogicalSpd = Math.hypot(vx, vy) / sf;
    const mappedLogicalSpd =
      rawLogicalSpd > 0
        ? Math.min(2200, (0.76 * rawLogicalSpd) / (1 + rawLogicalSpd / 14000))
        : 0;
    const speedRatio = rawLogicalSpd > 0 ? mappedLogicalSpd / rawLogicalSpd : 0;

    this.active = true;
    this.vx = clamp(vx * speedRatio, -2200 * sf, 2200 * sf);
    this.vy = clamp(vy * speedRatio, -2000 * sf, 2000 * sf);
    this.angleDeg = 0;
    // 抛出瞬间按水平逻辑速度方向赋予旋转角速度（右抛顺时针、左抛逆时针，跨 DPI 一致）
    const baseSpin = clamp((this.vx / sf) * 0.52, -780, 780);
    this.angularVelDeg = Math.abs(baseSpin) < 120 ? (this.vx >= 0 ? 190 : -190) : baseSpin;
    this.bounceCount = 0;
    this.wallBounces = 0;
    this.floorBounces = 0;
    this.grounded = false;
    this.elapsedSec = 0;
    // 出手瞬间轻微沿速度拉长弹性感
    this.jelly.impulse(1.8, 0.08);
  }

  public spawnImpactSparks(
    side: "left" | "right" | "top",
    spriteX: number,
    spriteY: number,
    drawW: number,
    drawH: number,
    effScale: number
  ): void {
    const cx = spriteX + drawW * 0.5;
    const cy = spriteY + drawH * 0.72;
    const ox =
      side === "left"
        ? spriteX + drawW * 0.22
        : side === "right"
          ? spriteX + drawW * 0.78
          : cx;
    const oy = side === "top" ? spriteY + drawH * 0.42 : cy;

    const palette = ["244,114,182", "56,189,248", "255,250,255", "192,132,252"];
    for (let i = 0; i < 8; i++) {
      const spread = (i / 7 - 0.5) * 1.9;
      let vx = 0;
      let vy = 0;
      if (side === "left") {
        vx = (65 + Math.random() * 85) * effScale;
        vy = spread * 115 * effScale;
      } else if (side === "right") {
        vx = -(65 + Math.random() * 85) * effScale;
        vy = spread * 115 * effScale;
      } else {
        vx = spread * 125 * effScale;
        vy = (55 + Math.random() * 75) * effScale;
      }
      this.sparks.push({
        x: ox,
        y: oy,
        vx,
        vy,
        age: 0,
        life: 0.34 + Math.random() * 0.16,
        size: Math.max(2, Math.round((2.6 + (i % 3) * 1.2) * effScale)),
        rgb: palette[i % palette.length],
      });
    }
  }

  public updateSparks(dtSec: number): void {
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.age += dtSec;
      if (s.age >= s.life) {
        this.sparks.splice(i, 1);
        continue;
      }
      s.x += s.vx * dtSec;
      s.y += s.vy * dtSec;
      s.vy += 260 * dtSec;
    }
  }

  public drawSparks(ctx: CanvasRenderingContext2D): void {
    for (const s of this.sparks) {
      const p = s.age / s.life;
      const a = Math.max(0, 1 - p * p);
      ctx.fillStyle = `rgba(${s.rgb},${a})`;
      ctx.fillRect(Math.round(s.x - s.size / 2), Math.round(s.y - s.size / 2), s.size, s.size);
    }
  }

  public step(
    dtSec: number,
    curX: number,
    curY: number,
    winW: number,
    winH: number,
    wa: WorkArea,
    scaleFactor: number,
    scale: number
  ): ThrowStepResult {
    this.jelly.update(dtSec);
    this.updateSparks(dtSec);

    if (!this.active) {
      return {
        active: false,
        nextX: curX,
        nextY: curY,
        angleDeg: 0,
        hitWall: "none",
        hitFloorBounce: false,
        bounceSfx: "none",
        stopped: false,
        bounceCount: this.bounceCount,
      };
    }

    this.elapsedSec += dtSec;
    const sf = Math.max(0.75, scaleFactor || 1.0);
    const bounds = getVisibleWindowBounds(wa, winW, winH, sf, "mini", scale);

    // 重力与空气阻尼（重力按 sf 归一，1080p/2K/4K 抛物线手感 100% 一致）
    if (!this.grounded) {
      this.vy += this.gravity * sf * dtSec;
      const airDrag = Math.pow(0.993, dtSec / 0.016);
      this.vx *= airDrag;
    } else {
      // 贴地滑行摩擦减速
      const groundDrag = Math.pow(0.81, dtSec / 0.016);
      this.vx *= groundDrag;
      this.vy = 0;
    }

    let nextX = curX + this.vx * dtSec;
    let nextY = curY + this.vy * dtSec;
    let hitWall: "none" | "left" | "right" | "top" = "none";
    let hitFloorBounce = false;
    let bounceSfx: "none" | "boing" | "bonk" = "none";
    const minImpact = 40 * sf;
    const sfxImpact = 165 * sf;
    const energyBase = 1100 * sf;

    // 1. 左壁碰撞弹射（损失速度 + 水平压扁垂直拉长 Q 弹形变）
    if (nextX <= bounds.minX) {
      nextX = bounds.minX;
      const impact = Math.abs(this.vx);
      if (impact > minImpact) {
        this.vx = impact * this.wallRestitution;
        this.vy *= 0.88;
        this.bounceCount += 1;
        this.wallBounces += 1;
        hitWall = "left";
        // 四壁与地面统一使用同一份 Q 弹音效，彻底杜绝因撞击位置不同导致音色与感知响度不一致
        if (impact >= sfxImpact) bounceSfx = "boing";
        const k = clamp(impact / energyBase, 0.25, 1.0);
        this.jelly.impulse(4.8 * k, 0.16 * k);
        this.angularVelDeg = clamp(-this.angularVelDeg * 0.55 + (this.vy / sf) * 0.35, -800, 800);
      } else {
        this.vx = 0;
      }
    } else if (nextX >= bounds.maxX) {
      // 2. 右壁碰撞弹射
      nextX = bounds.maxX;
      const impact = Math.abs(this.vx);
      if (impact > minImpact) {
        this.vx = -impact * this.wallRestitution;
        this.vy *= 0.88;
        this.bounceCount += 1;
        this.wallBounces += 1;
        hitWall = "right";
        if (impact >= sfxImpact) bounceSfx = "boing";
        const k = clamp(impact / energyBase, 0.25, 1.0);
        this.jelly.impulse(4.8 * k, 0.16 * k);
        this.angularVelDeg = clamp(-this.angularVelDeg * 0.55 - (this.vy / sf) * 0.35, -800, 800);
      } else {
        this.vx = 0;
      }
    }

    // 3. 天花板碰撞弹射（损失速度 + 垂直压扁水平胖宽 Q 弹形变）
    if (nextY <= bounds.minY) {
      nextY = bounds.minY;
      const impact = Math.abs(this.vy);
      if (impact > minImpact) {
        this.vy = impact * this.ceilRestitution;
        this.vx *= 0.9;
        this.bounceCount += 1;
        hitWall = "top";
        if (impact >= sfxImpact) bounceSfx = "boing";
        const k = clamp(impact / energyBase, 0.25, 1.0);
        this.jelly.impulse(-4.6 * k, -0.15 * k);
        this.angularVelDeg = clamp(-this.angularVelDeg * 0.6, -780, 780);
      } else {
        this.vy = 20 * sf;
      }
    }

    // 4. 地面（任务栏上沿）碰撞弹射
    if (nextY >= bounds.maxY) {
      nextY = bounds.maxY;
      const impactY = Math.abs(this.vy);
      if (!this.grounded && impactY >= 210 * sf) {
        this.vy = -impactY * this.floorRestitution;
        this.vx *= 0.73;
        this.bounceCount += 1;
        this.floorBounces += 1;
        hitFloorBounce = true;
        bounceSfx = "boing";
        const k = clamp(impactY / energyBase, 0.28, 1.0);
        // 垂直压扁成可爱软团子，随即 Q 弹回弹！
        this.jelly.impulse(-5.4 * k, -0.2 * k);
        this.angularVelDeg = clamp((this.vx / sf) * 0.5, -720, 720);
      } else {
        // 纵向能量已耗尽，贴地滑行停稳（仅轻压扁不播弹射音效，彻底避免快停下反复触发）
        if (!this.grounded && impactY > minImpact) {
          this.jelly.impulse(-2.2, -0.09);
        }
        this.grounded = true;
        this.vy = 0;
      }
    }

    // 5. 旋转角度推进（空中按角速度旋转；贴地时随滑行减速并最短路径回正到 0°）
    if (!this.grounded) {
      this.angleDeg = (this.angleDeg + this.angularVelDeg * dtSec) % 360;
      this.angularVelDeg *= Math.pow(0.992, dtSec / 0.016);
    } else {
      // 最短路径规范化至 [-180, 180] 并用弹性阻尼优雅站正
      let norm = ((this.angleDeg % 360) + 540) % 360 - 180;
      const rollInfluence = (this.vx / sf) * 0.16 * dtSec;
      norm += rollInfluence;
      norm *= Math.pow(0.76, dtSec / 0.016);
      this.angleDeg = norm;
      this.angularVelDeg = 0;
    }

    // 6. 停止判定（彻底贴地 + 速度耗尽 + 完全站正，或 12 秒防极端情况兜底）
    const settled =
      (this.grounded && Math.abs(this.vx) < 10 * sf && Math.abs(this.angleDeg) < 1.5) ||
      this.elapsedSec >= 12.0;

    if (settled) {
      const totalBounces = this.bounceCount;
      this.active = false;
      this.vx = 0;
      this.vy = 0;
      this.angleDeg = 0;
      this.angularVelDeg = 0;
      return {
        active: false,
        nextX,
        nextY: bounds.maxY,
        angleDeg: 0,
        hitWall: "none",
        hitFloorBounce,
        bounceSfx: "none",
        stopped: true,
        bounceCount: totalBounces,
      };
    }

    return {
      active: true,
      nextX,
      nextY,
      angleDeg: this.angleDeg,
      hitWall,
      hitFloorBounce,
      bounceSfx,
      stopped: false,
      bounceCount: this.bounceCount,
    };
  }
}
