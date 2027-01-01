import type { AssetBank, LoadedSpriteSet } from "./assets";
import {
  drawDynamicBadge,
  drawLandingSplash,
  drawSleepZzz,
  LANDING_SPLASH_DURATION_SEC,
  VerticalDataStream,
} from "./badges";
import { TacetMorphController } from "./tacetMorph";
import type { BadgeType, PetForm } from "./types";

/** 默认标准尺寸基准 = 原 200x216 的 0.75 倍（150x162，巨浪级） */
export const BASE_SPRITE_RATIO = 0.75;

export interface RenderOptions {
  spriteName: string;
  form: PetForm;
  scale: number;
  opacity: number;
  badge: BadgeType;
  /** 右侧贴边藏半身时将状态灯镜像到内侧左上角，防止被屏幕右边缘遮挡 */
  badgeOnLeft?: boolean;
  isRunningDataStream: boolean;
  isSleeping: boolean;
  dragAngleDeg: number;
  dragStretch: number;
  bounceOffsetY: number;
  landingSplashSec: number;
  /** 抛出旋转角（以小爱身体质心为轴心，区别于拖拽脚底摆动） */
  spinAngleDeg: number;
  /** 二阶弹簧 Q 弹果冻缩放 */
  jellyScaleX: number;
  jellyScaleY: number;
  /** 可选前景撞壁星花渲染回调 */
  drawExtraFront?: (ctx: CanvasRenderingContext2D) => void;
}

export class SpriteRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly bank: AssetBank;
  public readonly morph = new TacetMorphController();
  private readonly dataStream = new VerticalDataStream();

  private activeName = "idle";
  private oldMorphSpriteName = "idle";
  private oldMorphFrameIdx = 0;
  private frameIndex = 0;
  private frameAccMs = 0;
  private timeSec = 0;
  private cssW = 240;
  private cssH = 264;
  private lastDpr = 0;

  private fpsSamples = 0;
  private fpsTimerMs = 0;
  private currentFps = 60;

  constructor(canvas: HTMLCanvasElement, bank: AssetBank) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) {
      throw new Error("Unable to acquire 2D canvas context");
    }
    this.ctx = ctx;
    this.bank = bank;
    this.syncCanvasSize();
  }

  public syncCanvasSize(): void {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(160, Math.round(window.innerWidth || 240));
    const h = Math.max(180, Math.round(window.innerHeight || 264));
    if (w !== this.cssW || h !== this.cssH || dpr !== this.lastDpr) {
      this.cssW = w;
      this.cssH = h;
      this.lastDpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.ctx.imageSmoothingEnabled = false;
    }
  }

  public getSpriteBox(scale: number): {
    spriteX: number;
    spriteY: number;
    drawW: number;
    drawH: number;
    effScale: number;
  } {
    const effScale = scale * BASE_SPRITE_RATIO;
    const drawW = Math.round(200 * effScale);
    const drawH = Math.round(216 * effScale);
    const spriteX = Math.round((this.cssW - drawW) / 2);
    const spriteY = Math.round(this.cssH - drawH);
    return { spriteX, spriteY, drawW, drawH, effScale };
  }

  public snapshotCurrentForMorph(): void {
    this.oldMorphSpriteName = this.activeName;
    this.oldMorphFrameIdx = this.frameIndex;
  }

  public getFps(): number {
    return this.currentFps;
  }

  public getActiveSpriteName(): string {
    return this.activeName;
  }

  private getSprite(name: string): LoadedSpriteSet | undefined {
    return this.bank.sprites.get(name) ?? this.bank.sprites.get("idle");
  }

  public renderFrame(dtMs: number, opts: RenderOptions): void {
    this.syncCanvasSize();
    const dtSec = dtMs / 1000;
    this.timeSec += dtSec;

    this.fpsSamples += 1;
    this.fpsTimerMs += dtMs;
    if (this.fpsTimerMs >= 1000) {
      this.currentFps = Math.round((this.fpsSamples * 1000) / this.fpsTimerMs);
      this.fpsSamples = 0;
      this.fpsTimerMs = 0;
    }

    if (opts.spriteName !== this.activeName) {
      this.activeName = opts.spriteName;
      this.frameIndex = 0;
      this.frameAccMs = 0;
    }

    const active = this.getSprite(this.activeName);
    if (active && active.images.length > 0) {
      this.frameAccMs += dtMs;
      const stepMs = Math.max(16, active.spec.frameMs);
      if (this.frameAccMs >= stepMs) {
        const adv = Math.floor(this.frameAccMs / stepMs);
        this.frameAccMs -= adv * stepMs;
        this.frameIndex = (this.frameIndex + adv) % active.images.length;
      }
    }

    const { spriteX, spriteY, drawW, drawH, effScale } = this.getSpriteBox(opts.scale);
    const morphRes = this.morph.update(dtSec);
    this.dataStream.update(dtSec, opts.isRunningDataStream, opts.form, spriteY, drawH, effScale);

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.cssW, this.cssH);

    ctx.save();
    ctx.globalAlpha = opts.opacity;

    // Layer 1: 忙碌时后层数据流（贴身环绕当前形态躯干高度）
    this.dataStream.draw(ctx, "back", opts.form, spriteX, spriteY, drawW, drawH, effScale);

    // Layer 1.5: 小爱落地水波纹后弧（脚后）
    if (opts.landingSplashSec >= 0 && opts.landingSplashSec < LANDING_SPLASH_DURATION_SEC) {
      drawLandingSplash(
        ctx,
        "back",
        opts.landingSplashSec,
        spriteX,
        spriteY,
        drawW,
        drawH,
        effScale
      );
    }

    // 落地瞬间柔和弹性压扁（未在 Q 弹抛射中时使用）
    let squashX = 1.0;
    let squashY = 1.0;
    if (
      Math.abs(opts.jellyScaleY - 1.0) < 0.002 &&
      opts.landingSplashSec >= 0 &&
      opts.landingSplashSec < 0.28
    ) {
      const sqP = opts.landingSplashSec / 0.28;
      const sqWave = Math.sin(sqP * Math.PI);
      squashX = 1 + sqWave * 0.16;
      squashY = 1 - sqWave * 0.14;
    }

    // Layer 2: 角色序列帧
    const spriteSet =
      morphRes.active && !morphRes.showTargetForm
        ? this.getSprite(this.oldMorphSpriteName)
        : active;
    const imgIdx =
      morphRes.active && !morphRes.showTargetForm ? this.oldMorphFrameIdx : this.frameIndex;

    if (spriteSet && spriteSet.images.length > 0 && morphRes.spriteAlpha > 0.01) {
      const img = spriteSet.images[imgIdx % spriteSet.images.length];
      if (img && img.complete) {
        ctx.save();
        ctx.globalAlpha = opts.opacity * morphRes.spriteAlpha;

        const useCenterSpin =
          Math.abs(opts.spinAngleDeg) > 0.1 || Math.abs(opts.jellyScaleY - 1.0) > 0.002;

        if (useCenterSpin) {
          // 抛出旋转 & 果冻 Q 弹形变：以小爱真实身体几何中心 (y=72%) 为轴心，翻滚圆润自然！
          const bodyCX = spriteX + drawW * 0.5;
          const bodyCY = spriteY + drawH * (opts.form === "mini" ? 0.72 : 0.56);
          ctx.translate(bodyCX, bodyCY + opts.bounceOffsetY);
          // 先应用屏幕坐标系下的法向果冻挤压（撞地上下扁、撞墙左右扁），再做自转！
          ctx.scale(opts.jellyScaleX, opts.jellyScaleY);
          if (Math.abs(opts.spinAngleDeg) > 0.05) {
            ctx.rotate((opts.spinAngleDeg * Math.PI) / 180);
          }
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(
            img,
            -drawW / 2,
            -(drawH * (opts.form === "mini" ? 0.72 : 0.56)),
            drawW,
            drawH
          );
        } else {
          // 常规行走/拖拽/落地：以脚底中心为轴心
          // 为飞行雪绒待机叠加 60FPS 轻盈悬浮呼吸位移，搭配 78ms 振翅彻底告别低帧率顿挫感
          const isGhostIdleFloat =
            opts.form === "full" &&
            !morphRes.active &&
            this.activeName === "idle" &&
            Math.abs(opts.dragAngleDeg) < 0.05 &&
            Math.abs(opts.bounceOffsetY) < 0.05;
          const idleFloatY = isGhostIdleFloat
            ? Math.sin(this.timeSec * 2.55) * 3.6 * effScale
            : 0;
          const pivotX = spriteX + drawW * 0.5;
          const pivotY = spriteY + drawH;
          ctx.translate(pivotX, pivotY + opts.bounceOffsetY + idleFloatY);
          if (Math.abs(opts.dragAngleDeg) > 0.05) {
            ctx.rotate((opts.dragAngleDeg * Math.PI) / 180);
          }
          const sx = (1 - opts.dragStretch * 0.6) * squashX;
          const sy = (1 + opts.dragStretch) * squashY;
          if (Math.abs(sx - 1) > 0.002 || Math.abs(sy - 1) > 0.002) {
            ctx.scale(sx, sy);
          }
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(img, -drawW / 2, -drawH, drawW, drawH);
        }
        ctx.restore();
      }
    }

    // Layer 2.5: 小爱落地水波纹前弧 & 双侧溅射晶莹水花 + 撞壁像素星花
    if (opts.landingSplashSec >= 0 && opts.landingSplashSec < LANDING_SPLASH_DURATION_SEC) {
      drawLandingSplash(
        ctx,
        "front",
        opts.landingSplashSec,
        spriteX,
        spriteY,
        drawW,
        drawH,
        effScale
      );
    }
    opts.drawExtraFront?.(ctx);

    // Layer 3: 忙碌时前层数据流
    this.dataStream.draw(ctx, "front", opts.form, spriteX, spriteY, drawW, drawH, effScale);

    // Layer 4: 电子声痕跃迁特效
    if (morphRes.active) {
      this.morph.drawOverlay(ctx, spriteX, spriteY, drawW, drawH, effScale, this.cssW, this.cssH);
    }

    // Layer 5: 睡觉漂浮 Zzz
    if (opts.isSleeping && !morphRes.active) {
      drawSleepZzz(ctx, this.timeSec, spriteX, spriteY, drawW, drawH, effScale);
    }

    // Layer 6: 6 枚定案动态像素徽章
    if (opts.badge !== "none" && !morphRes.active) {
      drawDynamicBadge(
        ctx,
        opts.badge,
        this.timeSec,
        opts.form,
        spriteX,
        spriteY,
        drawW,
        drawH,
        effScale,
        !!opts.badgeOnLeft
      );
    }

    ctx.restore();
  }
}
