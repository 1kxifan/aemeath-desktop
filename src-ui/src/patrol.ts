import type { MiniMoveMode, PetForm, WorkArea } from "./types";

export type MiniMoveStyle = "skateboard" | "hop";

export interface PatrolStepResult {
  moving: boolean;
  nextX: number;
  nextY: number;
  dir: -1 | 1;
  miniStyle: MiniMoveStyle;
  arrived: boolean;
  reason?: "arrived" | "timeout" | "stuck" | "mouse_yield";
  /** 本帧是否触发了避鼠反方向改道 */
  reversed?: boolean;
}

export interface MouseNoGoRadii {
  /** 1 个飞行雪绒身位宽（物理像素） */
  bodyWidthPx: number;
  /** 鼠标到角色边缘的 3 身位净距（物理像素） */
  edgeClearancePx: number;
  /** 鼠标到角色几何中心的最小安全距离（3 身位净距 + 半个身位，物理像素） */
  minCenterDistPx: number;
}

/** 实测飞行雪绒精灵逻辑框宽 = 200 * 0.75 = 150px，非透明主体宽 148.5px，取整 150px 为 1 个标准飞行雪绒身位 */
export const FULL_BODY_LOGICAL_WIDTH = 150;
export const MOUSE_AVOID_BODY_UNITS = 3;

const MAX_REVERSE_PER_PATROL = 3;
const REVERSE_COOLDOWN_SEC = 0.45;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function randRange(lo: number, hi: number): number {
  return lo + Math.random() * (hi - lo);
}

/**
 * 计算点 P(px, py) 到线段 AB 的最短欧氏距离
 */
export function pointToSegmentDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-6) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / lenSq, 0, 1);
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  return Math.hypot(px - cx, py - cy);
}

/**
 * 计算当前体型与 DPI 下「鼠标附近 3 个飞行雪绒身位」禁入半径（物理像素）
 *  - 保证桌宠主体边缘距离鼠标至少 3 个飞行雪绒身位；
 *  - 仅在极端小屏或超大体型会导致屏幕无容身之地时，按工作区长边 48% 兜底防死锁。
 */
export function calcMouseNoGoRadii(
  scale: number,
  scaleFactor: number,
  wa: WorkArea
): MouseNoGoRadii {
  const safeScale = Math.max(0.5, scale || 1.0);
  const safeSf = Math.max(0.75, scaleFactor || 1.0);
  const bodyWidthPx = FULL_BODY_LOGICAL_WIDTH * safeScale * safeSf;
  const rawEdge = bodyWidthPx * MOUSE_AVOID_BODY_UNITS;
  const rawCenter = rawEdge + bodyWidthPx * 0.5;

  const waW = Math.max(320, wa.right - wa.left);
  const waH = Math.max(240, wa.bottom - wa.top);
  const maxSafeCenter = Math.max(waW, waH) * 0.48;

  const minCenterDistPx = Math.min(rawCenter, maxSafeCenter);
  const edgeClearancePx = Math.max(bodyWidthPx, minCenterDistPx - bodyWidthPx * 0.5);

  return {
    bodyWidthPx,
    edgeClearancePx,
    minCenterDistPx,
  };
}

/**
 * 计算角色在当前形态下的实体中心坐标（物理像素）
 */
function getPetCenter(
  form: PetForm,
  x: number,
  y: number,
  winW: number,
  winH: number,
  scale: number,
  scaleFactor: number
): { cx: number; cy: number } {
  const effPhys = Math.max(0.5, scale || 1.0) * 0.75 * Math.max(0.75, scaleFactor || 1.0);
  const cx = x + winW * 0.5;
  // 精灵贴底绘制：小爱中心约在底边上方 64*eff，飞行雪绒中心约在底边上方 102*eff
  const centerUp = form === "mini" ? 64 * effPhys : 102 * effPhys;
  const cy = y + winH - centerUp;
  return { cx, cy };
}

/**
 * 检查整条飞行弧线（含最大可能弧偏移）是否全程安全避开鼠标 3 身位禁入区
 *  - 若当前起点本身已在禁入区内（鼠标移到桌宠旁边），允许朝远离鼠标方向安全撤离（不比起点更靠近且终点出禁区）。
 */
function isArcPathSafeFromMouse(
  curCX: number,
  curCY: number,
  dstCX: number,
  dstCY: number,
  mouseX: number,
  mouseY: number,
  minCenterDist: number,
  curveSign: number,
  curveAmp: number
): boolean {
  const dstDist = Math.hypot(dstCX - mouseX, dstCY - mouseY);
  if (dstDist < minCenterDist) {
    return false;
  }

  const curDist = Math.hypot(curCX - mouseX, curCY - mouseY);
  const startingInside = curDist < minCenterDist;

  if (startingInside) {
    // 起点本身已被鼠标贴脸：允许单向安全撤离出 3 身位禁入区，路径上任何一点都不能比起点更靠近鼠标
    const minAllow = Math.max(0, curDist - 10);
    const segDist = pointToSegmentDist(mouseX, mouseY, curCX, curCY, dstCX, dstCY);
    if (segDist < minAllow) {
      return false;
    }
    const dx = dstCX - curCX;
    const dy = dstCY - curCY;
    const totalDist = Math.max(1, Math.hypot(dx, dy));
    const ux = dx / totalDist;
    const uy = dy / totalDist;
    const perpX = -uy * curveSign;
    const perpY = ux * curveSign;
    const maxArcOffset = totalDist * curveAmp * 0.42;

    for (let k = 1; k <= 5; k++) {
      const t = k / 6;
      const arc = Math.sin(t * Math.PI) * maxArcOffset;
      const px = curCX + dx * t + perpX * arc;
      const py = curCY + dy * t + perpY * arc;
      if (Math.hypot(px - mouseX, py - mouseY) < minAllow) {
        return false;
      }
    }
    return true;
  }

  // 起点在禁入区外：整条直线与弧线全程不得侵入 3 身位禁入区
  const segDist = pointToSegmentDist(mouseX, mouseY, curCX, curCY, dstCX, dstCY);
  if (segDist < minCenterDist * 0.96) {
    return false;
  }

  // 沿弧线抽样 5 个中间点，确保弧度弯曲也不会扫入鼠标禁入区
  const dx = dstCX - curCX;
  const dy = dstCY - curCY;
  const totalDist = Math.max(1, Math.hypot(dx, dy));
  const ux = dx / totalDist;
  const uy = dy / totalDist;
  const perpX = -uy * curveSign;
  const perpY = ux * curveSign;
  const maxArcOffset = totalDist * curveAmp * 0.42;

  for (let k = 1; k <= 5; k++) {
    const t = k / 6;
    const arc = Math.sin(t * Math.PI) * maxArcOffset;
    const px = curCX + dx * t + perpX * arc;
    const py = curCY + dy * t + perpY * arc;
    if (Math.hypot(px - mouseX, py - mouseY) < minCenterDist) {
      return false;
    }
  }
  return true;
}

/**
 * 飞行雪绒 & 小爱避鼠标随机寻路巡游引擎 + 三重防卡边保护
 *  - 严格避鼠禁入区：以鼠标为中心、半径 3 个飞行雪绒身位净距（中心距 3.5 身位）设为禁入区
 *  - 飞行雪绒：采样终点 + 整条弧线路径全点校验，绝不穿过鼠标 3 身位区域；找不到安全路径则原地待机
 *  - 小爱：按圆形 3 身位禁入区在任务栏底边的精确水平投影避让，既不落入也不横穿鼠标禁入段
 *  - 途中挡路自动反向移动：行进中鼠标移至桌宠行进方向时，不原地呆停，立即折返向背离鼠标的反方向继续移动；仅被逼至屏幕死角或连续折返达上限时才停下
 *  - 三重防卡边：①每帧工作区钳制 ②10s 单次飞行超时兜底 ③0.65s 撞边卡顿脱困
 */
export class PatrolEngine {
  private active = false;
  private form: PetForm = "full";
  private targetX = 0;
  private targetY = 0;
  private vx = 0;
  private vy = 0;
  private curveSign = 1;
  private curveAmp = 0.22;
  private totalDist = 100;
  private elapsedSec = 0;
  private stuckSec = 0;
  private dir: -1 | 1 = 1;
  private miniStyle: MiniMoveStyle = "skateboard";
  private isSleepApproach = false;
  private pendingDockEdge: "none" | "left" | "right" = "none";
  private nextCooldownSec = randRange(12, 22);
  private hopPhaseTime = 0;
  private reverseCount = 0;
  private reverseCooldownSec = 0;

  public isMoving(): boolean {
    return this.active;
  }

  public isApproachingSleep(): boolean {
    return this.active && this.isSleepApproach;
  }

  public getPendingDockEdge(): "none" | "left" | "right" {
    return this.pendingDockEdge;
  }

  public clearPendingDockEdge(): void {
    this.pendingDockEdge = "none";
  }

  public getDirection(): -1 | 1 {
    return this.dir;
  }

  public getMiniStyle(): MiniMoveStyle {
    return this.miniStyle;
  }

  public getTarget(): { x: number; y: number } {
    return { x: this.targetX, y: this.targetY };
  }

  public cancel(): void {
    this.active = false;
    this.isSleepApproach = false;
    this.pendingDockEdge = "none";
    this.vx = 0;
    this.vy = 0;
    this.elapsedSec = 0;
    this.stuckSec = 0;
    this.reverseCount = 0;
    this.reverseCooldownSec = 0;
  }

  public resetCooldown(form: PetForm): void {
    this.nextCooldownSec = form === "full" ? randRange(12, 28) : randRange(14, 32);
  }

  public tickCooldown(dtSec: number): boolean {
    this.nextCooldownSec -= dtSec;
    return this.nextCooldownSec <= 0;
  }

  /**
   * 尝试发起一次严格避开鼠标 3 个飞行雪绒身位的随机巡游
   */
  public startRandomPatrol(
    form: PetForm,
    curX: number,
    curY: number,
    winW: number,
    winH: number,
    wa: WorkArea,
    mouseX: number,
    mouseY: number,
    miniMoveMode: MiniMoveMode,
    scale = 1.0,
    scaleFactor = 1.0
  ): boolean {
    this.form = form;
    this.isSleepApproach = false;
    this.pendingDockEdge = "none";
    this.elapsedSec = 0;
    this.stuckSec = 0;
    this.hopPhaseTime = 0;
    this.reverseCount = 0;
    this.reverseCooldownSec = 0;

    const radii = calcMouseNoGoRadii(scale, scaleFactor, wa);
    const minCenterDist = radii.minCenterDistPx;

    if (form === "full") {
      const margin = Math.round(36 * Math.max(0.75, scaleFactor));
      const minX = wa.left + margin;
      const maxX = Math.max(minX + 10, wa.right - winW - margin);
      const minY = wa.top + margin;
      const maxY = Math.max(minY + 10, wa.bottom - winH - margin);

      const curC = getPetCenter("full", curX, curY, winW, winH, scale, scaleFactor);
      const minTravel = Math.max(95, radii.bodyWidthPx * 0.72);

      let chosen: { x: number; y: number; curveSign: number; curveAmp: number } | null = null;

      for (let i = 0; i < 42; i++) {
        const tx = randRange(minX, maxX);
        const ty = randRange(minY, maxY);
        const dCur = Math.hypot(tx - curX, ty - curY);
        if (dCur < minTravel) continue;

        const dstC = getPetCenter("full", tx, ty, winW, winH, scale, scaleFactor);
        if (Math.hypot(dstC.cx - mouseX, dstC.cy - mouseY) < minCenterDist) {
          continue;
        }

        // 优先尝试向远离鼠标一侧弯曲的弧线，双向都验一遍
        const amp = randRange(0.12, 0.24);
        const firstSign = Math.random() < 0.5 ? -1 : 1;
        if (
          isArcPathSafeFromMouse(
            curC.cx,
            curC.cy,
            dstC.cx,
            dstC.cy,
            mouseX,
            mouseY,
            minCenterDist,
            firstSign,
            amp
          )
        ) {
          chosen = { x: tx, y: ty, curveSign: firstSign, curveAmp: amp };
          break;
        }
        if (
          isArcPathSafeFromMouse(
            curC.cx,
            curC.cy,
            dstC.cx,
            dstC.cy,
            mouseX,
            mouseY,
            minCenterDist,
            -firstSign,
            amp
          )
        ) {
          chosen = { x: tx, y: ty, curveSign: -firstSign, curveAmp: amp };
          break;
        }
      }

      if (!chosen) {
        // 找不到全程避开鼠标 3 身位的安全路径时绝不妥协，稍后再试
        this.nextCooldownSec = randRange(4, 7.5);
        return false;
      }

      // 若正在飞往边缘贴边但中途反向改道了，取消待贴边标记，转为常规避鼠巡游
    this.pendingDockEdge = "none";
    this.targetX = chosen.x;
      this.targetY = chosen.y;
      this.totalDist = Math.max(60, Math.hypot(this.targetX - curX, this.targetY - curY));
      this.curveSign = chosen.curveSign;
      this.curveAmp = chosen.curveAmp;
      this.dir = this.targetX < curX ? -1 : 1;
      this.vx = 0;
      this.vy = 0;
      this.active = true;
      return true;
    }

    // 小爱弥斯：锁定底边任务栏上方水平轨道，按精确圆形 3 身位投影避让鼠标
    const margin = Math.round(28 * Math.max(0.75, scaleFactor));
    const minX = wa.left + margin;
    const maxX = Math.max(minX + 10, wa.right - winW - margin);
    const floorY = Math.max(wa.top, wa.bottom - winH);

    const curC = getPetCenter("mini", curX, floorY, winW, winH, scale, scaleFactor);
    const verticalDy = Math.abs(mouseY - curC.cy);
    const hasHorizNoGo = verticalDy < minCenterDist;
    const horizNoGo = hasHorizNoGo
      ? Math.sqrt(Math.max(0, minCenterDist * minCenterDist - verticalDy * verticalDy))
      : 0;
    const curInsideNoGo = hasHorizNoGo && Math.abs(curC.cx - mouseX) < horizNoGo;
    const minTravel = Math.max(75, radii.bodyWidthPx * 0.5);

    let chosenX: number | null = null;

    for (let i = 0; i < 36; i++) {
      const tx = randRange(minX, maxX);
      if (Math.abs(tx - curX) < minTravel) continue;

      const dstCX = tx + winW * 0.5;
      if (hasHorizNoGo) {
        // 终点必须处于 3 身位禁入圆之外
        if (Math.abs(dstCX - mouseX) < horizNoGo) continue;

        if (curInsideNoGo) {
          // 起点本就在禁区内：只允许严格朝远离鼠标的方向逃离，绝不反穿鼠标正下方
          const awayDir = curC.cx >= mouseX ? 1 : -1;
          if ((dstCX - curC.cx) * awayDir <= 0) continue;
        } else {
          // 起点在禁区外：整条水平移动线段绝不能横穿 [mouseX - horizNoGo, mouseX + horizNoGo]
          const segMin = Math.min(curC.cx, dstCX);
          const segMax = Math.max(curC.cx, dstCX);
          const crossesNoGo =
            segMin < mouseX + horizNoGo && segMax > mouseX - horizNoGo;
          if (crossesNoGo) continue;
        }
      }

      chosenX = tx;
      break;
    }

    if (chosenX === null) {
      // 当前底边鼠标恰好挡住去路，绝不硬闯，过几秒再看
      this.nextCooldownSec = randRange(4, 7.5);
      return false;
    }

    const travelDist = Math.abs(chosenX - curX);
    const skateThreshold = Math.round(240 * Math.max(0.75, scaleFactor));
    if (miniMoveMode === "skateboard") {
      this.miniStyle = "skateboard";
    } else if (miniMoveMode === "hop") {
      this.miniStyle = "hop";
    } else {
      // 智能混用（默认）：长距离踩大滑板，短距离水波纹音符跳
      this.miniStyle = travelDist >= skateThreshold ? "skateboard" : "hop";
    }

    this.targetX = chosenX;
    this.targetY = floorY;
    this.totalDist = Math.max(40, travelDist);
    this.dir = this.targetX < curX ? -1 : 1;
    this.vx = 0;
    this.vy = 0;
    this.active = true;
    return true;
  }

  /**
   * 方案 C / 方案 D 专用：飞行雪绒先避鼠 3 身位飞往任务栏底边随机安全点（抵达后再变身入睡或主动变小爱）
   */
  public startFlyToBottomForSleep(
    curX: number,
    curY: number,
    winW: number,
    winH: number,
    wa: WorkArea,
    mouseX: number,
    mouseY = wa.bottom,
    scale = 1.0,
    scaleFactor = 1.0
  ): void {
    const margin = Math.round(40 * Math.max(0.75, scaleFactor));
    const minX = wa.left + margin;
    const maxX = Math.max(minX + 10, wa.right - winW - margin);
    const floorY = Math.max(wa.top, wa.bottom - winH);

    const radii = calcMouseNoGoRadii(scale, scaleFactor, wa);
    const minCenterDist = radii.minCenterDistPx;
    const curC = getPetCenter("full", curX, curY, winW, winH, scale, scaleFactor);

    let chosenX: number | null = null;
    let chosenCurveSign = 1;
    let bestFallback: { x: number; score: number } | null = null;

    for (let i = 0; i < 32; i++) {
      const cand = randRange(minX, maxX);
      const dstC = getPetCenter("full", cand, floorY, winW, winH, scale, scaleFactor);
      const dMouse = Math.hypot(dstC.cx - mouseX, dstC.cy - mouseY);
      const segDist = pointToSegmentDist(mouseX, mouseY, curC.cx, curC.cy, dstC.cx, dstC.cy);
      const score = Math.min(dMouse, segDist);
      if (!bestFallback || score > bestFallback.score) {
        bestFallback = { x: cand, score };
      }
      const prefSign = cand >= curX ? 1 : -1;
      if (
        isArcPathSafeFromMouse(
          curC.cx,
          curC.cy,
          dstC.cx,
          dstC.cy,
          mouseX,
          mouseY,
          minCenterDist,
          prefSign,
          0.16
        )
      ) {
        chosenX = cand;
        chosenCurveSign = prefSign;
        break;
      }
    }

    const tx = chosenX ?? bestFallback?.x ?? clamp(curX, minX, maxX);
    this.form = "full";
    this.isSleepApproach = true;
    this.pendingDockEdge = "none";
    this.targetX = tx;
    this.targetY = floorY;
    this.totalDist = Math.max(60, Math.hypot(tx - curX, floorY - curY));
    this.curveSign = chosenX !== null ? chosenCurveSign : tx >= curX ? 1 : -1;
    this.curveAmp = 0.16;
    this.dir = tx < curX ? -1 : 1;
    this.vx = 0;
    this.vy = 0;
    this.elapsedSec = 0;
    this.stuckSec = 0;
    this.reverseCount = 0;
    this.reverseCooldownSec = 0;
    this.active = true;
  }

  /**
   * 方案 D 专用：小爱在任务栏原地变身飞行雪绒后，自动避鼠 3 身位往上飞升到屏幕中上空域
   */
  public startAscendToSky(
    curX: number,
    curY: number,
    winW: number,
    winH: number,
    wa: WorkArea,
    mouseX: number,
    mouseY: number,
    scale = 1.0,
    scaleFactor = 1.0
  ): boolean {
    const margin = Math.round(40 * Math.max(0.75, scaleFactor));
    const minX = wa.left + margin;
    const maxX = Math.max(minX + 10, wa.right - winW - margin);
    const screenH = Math.max(200, wa.bottom - wa.top);
    const minY = wa.top + Math.round(32 * Math.max(0.75, scaleFactor));
    const maxY = Math.max(
      minY + 24,
      wa.top + Math.round(screenH * 0.48) - Math.round(winH * 0.3)
    );

    const radii = calcMouseNoGoRadii(scale, scaleFactor, wa);
    const minCenterDist = radii.minCenterDistPx;
    const curC = getPetCenter("full", curX, curY, winW, winH, scale, scaleFactor);

    let chosenX: number | null = null;
    let chosenY: number | null = null;
    let chosenCurveSign = 1;
    let bestFallback: { x: number; y: number; score: number } | null = null;

    for (let i = 0; i < 36; i++) {
      const tx = randRange(minX, maxX);
      const ty = randRange(minY, maxY);
      const dstC = getPetCenter("full", tx, ty, winW, winH, scale, scaleFactor);
      const dMouse = Math.hypot(dstC.cx - mouseX, dstC.cy - mouseY);
      const segDist = pointToSegmentDist(mouseX, mouseY, curC.cx, curC.cy, dstC.cx, dstC.cy);
      const score = Math.min(dMouse, segDist);
      if (!bestFallback || score > bestFallback.score) {
        bestFallback = { x: tx, y: ty, score };
      }
      const prefSign = tx >= curX ? 1 : -1;
      if (
        isArcPathSafeFromMouse(
          curC.cx,
          curC.cy,
          dstC.cx,
          dstC.cy,
          mouseX,
          mouseY,
          minCenterDist,
          prefSign,
          0.16
        )
      ) {
        chosenX = tx;
        chosenY = ty;
        chosenCurveSign = prefSign;
        break;
      }
    }

    if (chosenX === null || chosenY === null) {
      if (bestFallback && bestFallback.score >= minCenterDist * 0.9) {
        chosenX = bestFallback.x;
        chosenY = bestFallback.y;
      } else {
        return false;
      }
    }

    this.form = "full";
    this.isSleepApproach = false;
    this.pendingDockEdge = "none";
    this.targetX = chosenX;
    this.targetY = chosenY;
    this.totalDist = Math.max(80, Math.hypot(chosenX - curX, chosenY - curY));
    this.curveSign = chosenCurveSign;
    this.curveAmp = 0.16;
    this.dir = chosenX < curX ? -1 : 1;
    this.vx = 0;
    this.vy = 0;
    this.elapsedSec = 0;
    this.stuckSec = 0;
    this.reverseCount = 0;
    this.reverseCooldownSec = 0;
    this.active = true;
    return true;
  }

  /**
   * 飞行雪绒自动巡游贴边歇脚：严格避开鼠标 3 身位，飞往左/右边缘屏内贴边位，抵达后平滑藏入边栏遮住半身
   */
  public startFlyToEdgeDock(
    curX: number,
    curY: number,
    winW: number,
    winH: number,
    wa: WorkArea,
    mouseX: number,
    mouseY: number,
    edgeMinX: number,
    edgeMaxX: number,
    scale = 1.0,
    scaleFactor = 1.0,
    preferRandomSide = false
  ): boolean {
    const radii = calcMouseNoGoRadii(scale, scaleFactor, wa);
    const minCenterDist = radii.minCenterDistPx;
    const curC = getPetCenter("full", curX, curY, winW, winH, scale, scaleFactor);

    const minY = wa.top + Math.round(52 * Math.max(0.75, scaleFactor));
    const maxY = Math.max(
      minY + 24,
      wa.bottom - winH - Math.round(86 * Math.max(0.75, scaleFactor))
    );

    // 常规巡游优先就近一侧边栏不绕远路；长闲置随机边缘休息时 50/50 随机选左右侧优先
    const midX = (wa.left + wa.right) * 0.5;
    const curCX = curX + winW * 0.5;
    const sides: Array<"left" | "right"> = preferRandomSide
      ? Math.random() < 0.5
        ? ["left", "right"]
        : ["right", "left"]
      : curCX <= midX
        ? ["left", "right"]
        : ["right", "left"];

    for (const side of sides) {
      const tx = side === "left" ? edgeMinX : edgeMaxX;
      for (let i = 0; i < 16; i++) {
        const ty = randRange(minY, maxY);
        const dstC = getPetCenter("full", tx, ty, winW, winH, scale, scaleFactor);
        if (Math.hypot(dstC.cx - mouseX, dstC.cy - mouseY) < minCenterDist) continue;
        const amp = randRange(0.1, 0.18);
        const prefSign = side === "left" ? -1 : 1;
        if (
          isArcPathSafeFromMouse(
            curC.cx,
            curC.cy,
            dstC.cx,
            dstC.cy,
            mouseX,
            mouseY,
            minCenterDist,
            prefSign,
            amp
          )
        ) {
          this.form = "full";
          this.isSleepApproach = false;
          this.pendingDockEdge = side;
          this.targetX = tx;
          this.targetY = ty;
          this.totalDist = Math.max(80, Math.hypot(tx - curX, ty - curY));
          this.curveSign = prefSign;
          this.curveAmp = amp;
          this.dir = tx < curX ? -1 : 1;
          this.vx = 0;
          this.vy = 0;
          this.elapsedSec = 0;
          this.stuckSec = 0;
          this.reverseCount = 0;
          this.reverseCooldownSec = 0;
          this.active = true;
          return true;
        }
      }
    }

    return false;
  }

  /**
   * 自动巡回 Phase 4 专属：弧线优雅飞回原本停靠的侧边栏与原高度（避开鼠标 3 身位；若原高度恰好被鼠标占领则自动微调垂直高度）
   */
  public startFlyToExactEdgeReturn(
    curX: number,
    curY: number,
    side: "left" | "right",
    targetX: number,
    preferredY: number,
    winW: number,
    winH: number,
    wa: WorkArea,
    mouseX: number,
    mouseY: number,
    scale = 1.0,
    scaleFactor = 1.0
  ): boolean {
    const radii = calcMouseNoGoRadii(scale, scaleFactor, wa);
    const minCenterDist = radii.minCenterDistPx;
    const curC = getPetCenter("full", curX, curY, winW, winH, scale, scaleFactor);

    const minY = wa.top + Math.round(32 * Math.max(0.75, scaleFactor));
    const maxY = Math.max(
      minY + 24,
      wa.bottom - winH - Math.round(48 * Math.max(0.75, scaleFactor))
    );
    const clampedPrefY = clamp(preferredY, minY, maxY);

    // 优先回到原高度；若被鼠标拦腰挡路，显式尝试高空/低空绕行位与同侧随机安全高度
    const candidateYs: number[] = [clampedPrefY, minY, maxY];
    for (let i = 0; i < 14; i++) {
      candidateYs.push(randRange(minY, maxY));
    }

    const prefSign = side === "left" ? -1 : 1;
    const curDistMouse = Math.hypot(curC.cx - mouseX, curC.cy - mouseY);
    let chosenY: number | null = null;
    let chosenSign = prefSign;
    let chosenAmp = 0.18;

    for (const ty of candidateYs) {
      const dstC = getPetCenter("full", targetX, ty, winW, winH, scale, scaleFactor);
      if (Math.hypot(dstC.cx - mouseX, dstC.cy - mouseY) < minCenterDist * 1.02) continue;
      // 起点已在禁区外时，直线段到鼠标距离也需高于 step() 避鼠红线 (0.98x)，避免第 0 帧折返
      if (
        curDistMouse >= minCenterDist &&
        pointToSegmentDist(mouseX, mouseY, curC.cx, curC.cy, dstC.cx, dstC.cy) <
          minCenterDist * 0.99
      ) {
        continue;
      }
      let matched = false;
      for (const amp of [0.16, 0.28]) {
        for (const sgn of [prefSign, -prefSign]) {
          if (
            isArcPathSafeFromMouse(
              curC.cx,
              curC.cy,
              dstC.cx,
              dstC.cy,
              mouseX,
              mouseY,
              minCenterDist,
              sgn,
              amp
            )
          ) {
            chosenY = ty;
            chosenSign = sgn;
            chosenAmp = amp;
            matched = true;
            break;
          }
        }
        if (matched) break;
      }
      if (matched) break;
    }

    if (chosenY === null) {
      return false;
    }

    this.form = "full";
    this.isSleepApproach = false;
    this.pendingDockEdge = side;
    this.targetX = targetX;
    this.targetY = chosenY;
    this.totalDist = Math.max(80, Math.hypot(targetX - curX, chosenY - curY));
    this.curveSign = chosenSign;
    this.curveAmp = chosenAmp;
    this.dir = targetX < curX ? -1 : 1;
    this.vx = 0;
    this.vy = 0;
    this.elapsedSec = 0;
    this.stuckSec = 0;
    this.reverseCount = 0;
    this.reverseCooldownSec = 0;
    this.active = true;
    return true;
  }

  /**
   * 小爱行进途中鼠标出现在前方时，立刻在反方向重新选定安全目标点掉头继续移动
   */
  private tryReverseMini(
    curX: number,
    floorY: number,
    winW: number,
    winH: number,
    wa: WorkArea,
    mouseX: number,
    horizNoGo: number,
    oppDir: -1 | 1,
    radii: MouseNoGoRadii,
    scaleFactor: number
  ): boolean {
    if (this.reverseCount >= MAX_REVERSE_PER_PATROL || this.reverseCooldownSec > 0) {
      return false;
    }

    const margin = Math.round(28 * Math.max(0.75, scaleFactor));
    const minX = wa.left + margin;
    const maxX = Math.max(minX + 10, wa.right - winW - margin);
    const minEscapeStep = Math.max(64, radii.bodyWidthPx * 0.45);
    const curC = getPetCenter("mini", curX, floorY, winW, winH, 1.0, scaleFactor);
    const curDistX = Math.abs(curC.cx - mouseX);

    const lo = oppDir === -1 ? minX : Math.min(maxX, curX + minEscapeStep);
    const hi = oppDir === -1 ? Math.max(minX, curX - minEscapeStep) : maxX;
    if (hi - lo < 24) {
      return false;
    }

    let chosenX: number | null = null;
    const maxReach = Math.min(hi - lo, radii.bodyWidthPx * 3.4);
    for (let i = 0; i < 20; i++) {
      const span = randRange(minEscapeStep, Math.max(minEscapeStep + 10, maxReach));
      const cand = clamp(curX + oppDir * span, lo, hi);
      const dstCX = cand + winW * 0.5;
      const dstDistX = Math.abs(dstCX - mouseX);
      if (dstDistX >= horizNoGo && dstDistX >= curDistX + 36) {
        chosenX = cand;
        break;
      }
    }

    // 若随机没碰中但最远边缘本身安全，直接朝最远安全边缘退开
    if (chosenX === null) {
      const edgeCand = oppDir === -1 ? lo : hi;
      const edgeDistX = Math.abs(edgeCand + winW * 0.5 - mouseX);
      if (edgeDistX >= horizNoGo && Math.abs(edgeCand - curX) >= 48) {
        chosenX = edgeCand;
      }
    }

    if (chosenX === null) {
      return false;
    }

    this.targetX = chosenX;
    this.targetY = floorY;
    this.totalDist = Math.max(40, Math.abs(chosenX - curX));
    this.dir = oppDir;
    this.elapsedSec = Math.min(this.elapsedSec, 2.5);
    this.stuckSec = 0;
    this.reverseCount += 1;
    this.reverseCooldownSec = REVERSE_COOLDOWN_SEC;
    return true;
  }

  /**
   * 飞行雪绒行进途中鼠标出现在前方时，立即沿背离鼠标的反方向扇区重选安全目标并轻盈折返
   */
  private tryReverseFull(
    curX: number,
    curY: number,
    winW: number,
    winH: number,
    wa: WorkArea,
    mouseX: number,
    mouseY: number,
    radii: MouseNoGoRadii,
    scale: number,
    scaleFactor: number
  ): boolean {
    if (this.reverseCount >= MAX_REVERSE_PER_PATROL || this.reverseCooldownSec > 0) {
      return false;
    }

    const margin = Math.round(36 * Math.max(0.75, scaleFactor));
    const minX = wa.left + margin;
    const maxX = Math.max(minX + 10, wa.right - winW - margin);
    const minY = wa.top + margin;
    const maxY = Math.max(minY + 10, wa.bottom - winH - margin);
    const minCenterDist = radii.minCenterDistPx;
    const minEscapeTravel = Math.max(95, radii.bodyWidthPx * 0.65);

    const curC = getPetCenter("full", curX, curY, winW, winH, scale, scaleFactor);
    const awayAngle = Math.atan2(curC.cy - mouseY, curC.cx - mouseX);

    let chosen: { x: number; y: number; curveSign: number; curveAmp: number } | null = null;

    // 先在正反方向 ±55° 扇区采样，若靠墙则放宽到 ±88°（仍保持整体背离鼠标）
    for (let i = 0; i < 32; i++) {
      const halfSpread = i < 18 ? (55 * Math.PI) / 180 : (88 * Math.PI) / 180;
      const angle = awayAngle + randRange(-halfSpread, halfSpread);
      const dist = randRange(radii.bodyWidthPx * 1.25, radii.bodyWidthPx * 3.6);
      const tx = clamp(curX + Math.cos(angle) * dist, minX, maxX);
      const ty = clamp(curY + Math.sin(angle) * dist, minY, maxY);

      if (Math.hypot(tx - curX, ty - curY) < minEscapeTravel) continue;

      const dstC = getPetCenter("full", tx, ty, winW, winH, scale, scaleFactor);
      const dstDistMouse = Math.hypot(dstC.cx - mouseX, dstC.cy - mouseY);
      if (dstDistMouse < minCenterDist) continue;

      const amp = randRange(0.08, 0.16);
      const firstSign = Math.random() < 0.5 ? -1 : 1;
      if (
        isArcPathSafeFromMouse(
          curC.cx,
          curC.cy,
          dstC.cx,
          dstC.cy,
          mouseX,
          mouseY,
          minCenterDist,
          firstSign,
          amp
        )
      ) {
        chosen = { x: tx, y: ty, curveSign: firstSign, curveAmp: amp };
        break;
      }
      if (
        isArcPathSafeFromMouse(
          curC.cx,
          curC.cy,
          dstC.cx,
          dstC.cy,
          mouseX,
          mouseY,
          minCenterDist,
          -firstSign,
          amp
        )
      ) {
        chosen = { x: tx, y: ty, curveSign: -firstSign, curveAmp: amp };
        break;
      }
    }

    if (!chosen) {
      return false;
    }

    // 剥离当前速度中朝向鼠标的惯性分量，顺势翻转成背离鼠标方向，转弯丝滑不冲进禁区
    const mxDx = curC.cx - mouseX;
    const mxDy = curC.cy - mouseY;
    const dMouse = Math.max(1, Math.hypot(mxDx, mxDy));
    const awayX = mxDx / dMouse;
    const awayY = mxDy / dMouse;
    const vDotAway = this.vx * awayX + this.vy * awayY;
    if (vDotAway < 0) {
      this.vx -= awayX * vDotAway * 1.5;
      this.vy -= awayY * vDotAway * 1.5;
    }

    // 若正在飞往边缘贴边但中途反向改道了，取消待贴边标记，转为常规避鼠巡游
    this.pendingDockEdge = "none";
    this.targetX = chosen.x;
    this.targetY = chosen.y;
    this.totalDist = Math.max(60, Math.hypot(chosen.x - curX, chosen.y - curY));
    this.curveSign = chosen.curveSign;
    this.curveAmp = chosen.curveAmp;
    this.dir = chosen.x < curX ? -1 : 1;
    this.elapsedSec = Math.min(this.elapsedSec, 2.5);
    this.stuckSec = 0;
    this.reverseCount += 1;
    this.reverseCooldownSec = REVERSE_COOLDOWN_SEC;
    return true;
  }

  public step(
    dtSec: number,
    curX: number,
    curY: number,
    winW: number,
    winH: number,
    wa: WorkArea,
    mouseX: number,
    mouseY: number,
    scale: number,
    scaleFactor = 1.0
  ): PatrolStepResult {
    if (!this.active) {
      return {
        moving: false,
        nextX: curX,
        nextY: curY,
        dir: this.dir,
        miniStyle: this.miniStyle,
        arrived: false,
      };
    }

    // 三重防卡边 ①：每帧将目标严格钳制在当前工作区安全范围内（飞往贴边藏半身时允许抵达 edgeMinX/edgeMaxX）
    const safeMinX = this.pendingDockEdge === "left" ? Math.min(wa.left + 8, this.targetX) : wa.left + 8;
    const safeMaxX =
      this.pendingDockEdge === "right"
        ? Math.max(wa.right - winW - 8, this.targetX)
        : Math.max(safeMinX, wa.right - winW - 8);
    const safeMinY = wa.top + 8;
    const safeMaxY = Math.max(safeMinY, wa.bottom - winH);

    // 实时单步边界允许从贴边/近缘透明留白处平滑滑回屏内，彻底消除离开边缘起飞第 1 帧瞬移 129px 的断层感！
    const stepMinX = Math.min(safeMinX, curX);
    const stepMaxX = Math.max(safeMaxX, curX);
    const stepMinY = Math.min(safeMinY, curY);
    const stepMaxY = Math.max(safeMaxY, curY);

    this.targetX = clamp(this.targetX, safeMinX, safeMaxX);
    this.targetY =
      this.form === "mini" || this.isSleepApproach
        ? Math.max(wa.top, wa.bottom - winH)
        : clamp(this.targetY, safeMinY, safeMaxY);

    this.elapsedSec += dtSec;
    if (this.reverseCooldownSec > 0) {
      this.reverseCooldownSec = Math.max(0, this.reverseCooldownSec - dtSec);
    }

    const sf = Math.max(0.75, scaleFactor || 1.0);
    const radii = calcMouseNoGoRadii(scale, sf, wa);
    const minCenterDist = radii.minCenterDistPx;
    let reversedThisFrame = false;

    if (this.form === "mini") {
      let dx = this.targetX - curX;
      let dist = Math.abs(dx);
      const floorY = Math.max(wa.top, wa.bottom - winH);
      let moveSign: -1 | 1 = dx >= 0 ? 1 : -1;

      // 若用户鼠标落入小爱前方 3 身位禁入区且小爱正朝鼠标滑去：优先掉头往反方向移动，彻底无退路才刹车
      const curC = getPetCenter("mini", curX, floorY, winW, winH, scale, sf);
      const verticalDy = Math.abs(mouseY - curC.cy);
      if (verticalDy < minCenterDist) {
        const horizNoGo = Math.sqrt(
          Math.max(0, minCenterDist * minCenterDist - verticalDy * verticalDy)
        );
        const relMouseX = mouseX - curC.cx;
        const movingTowardMouse = relMouseX * moveSign > 0;
        const inFrontNoGo = movingTowardMouse && Math.abs(relMouseX) <= horizNoGo + 18 * sf;
        if (inFrontNoGo) {
          const oppDir: -1 | 1 = moveSign === 1 ? -1 : 1;
          const reversed = this.tryReverseMini(
            curX,
            floorY,
            winW,
            winH,
            wa,
            mouseX,
            horizNoGo,
            oppDir,
            radii,
            sf
          );
          if (reversed) {
            reversedThisFrame = true;
            dx = this.targetX - curX;
            dist = Math.abs(dx);
            moveSign = dx >= 0 ? 1 : -1;
          } else {
            this.cancel();
            this.resetCooldown("mini");
            return {
              moving: false,
              nextX: curX,
              nextY: floorY,
              dir: this.dir,
              miniStyle: this.miniStyle,
              arrived: true,
              reason: "mouse_yield",
            };
          }
        }
      }

      // 三重防卡边 ②③：抵达 / 10s 超时 / 0.65s 卡边脱困（物理距离按 sf 归一，1080p/2K/4K 手感一致）
      if (dist <= 4 * scale * sf || this.elapsedSec >= 10.0 || this.stuckSec >= 0.65) {
        const reason =
          dist <= 4 * scale * sf ? "arrived" : this.elapsedSec >= 10.0 ? "timeout" : "stuck";
        const finalX = reason === "arrived" ? this.targetX : curX;
        this.cancel();
        this.resetCooldown("mini");
        return {
          moving: false,
          nextX: clamp(finalX, safeMinX, safeMaxX),
          nextY: floorY,
          dir: this.dir,
          miniStyle: this.miniStyle,
          arrived: true,
          reason,
        };
      }

      this.dir = moveSign;
      const easeDist = 44 * scale * sf;
      const ease = dist < easeDist ? Math.max(0.35, dist / easeDist) : 1.0;

      let speed = 135 * scale * sf * ease;
      if (this.miniStyle === "hop") {
        // 与 12 帧 * 80ms (= 0.96s) 的水波纹音符跳节拍同步：腾空加速、落地水波纹微顿
        this.hopPhaseTime += dtSec;
        const cycle = (this.hopPhaseTime % 0.96) / 0.96;
        const sub = (cycle * 2) % 1.0;
        const rhythm = sub < 0.58 ? 1.38 : 0.28;
        speed = 68 * scale * sf * ease * rhythm;
      }

      const nextX = clamp(curX + moveSign * speed * dtSec, stepMinX, stepMaxX);
      const movedSpeedX = Math.abs(nextX - curX) / Math.max(0.001, dtSec);
      if (this.elapsedSec > 0.35 && movedSpeedX < 6.0 * sf) {
        this.stuckSec += dtSec;
      } else {
        this.stuckSec = 0;
      }

      return {
        moving: true,
        nextX,
        nextY: floorY,
        dir: this.dir,
        miniStyle: this.miniStyle,
        arrived: false,
        reversed: reversedThisFrame,
      };
    }

    // 飞行雪绒自由空域弧线惯性浮游（物理速度与容差均按 sf 归一，高分屏不再显得偏慢）
    let dx = this.targetX - curX;
    let dy = this.targetY - curY;
    let dist = Math.hypot(dx, dy);

    const baseSpeed = this.isSleepApproach || this.pendingDockEdge !== "none" ? 115 : 82;
    const scaledBaseSpeed = baseSpeed * scale * sf;
    const maxTimeoutSec =
      this.pendingDockEdge !== "none" || this.isSleepApproach
        ? clamp(this.totalDist / Math.max(40 * sf, scaledBaseSpeed) + 4.5, 10.0, 18.0)
        : 10.0;

    if (dist <= 5 * scale * sf || this.elapsedSec >= maxTimeoutSec || this.stuckSec >= 0.65) {
      const reason =
        dist <= 5 * scale * sf
          ? "arrived"
          : this.elapsedSec >= maxTimeoutSec
            ? "timeout"
            : "stuck";
      const fx = reason === "arrived" ? this.targetX : curX;
      const fy = reason === "arrived" ? this.targetY : curY;
      const arrivedEdge = reason === "arrived" ? this.pendingDockEdge : "none";
      this.cancel();
      this.pendingDockEdge = arrivedEdge;
      this.resetCooldown("full");
      return {
        moving: false,
        nextX: arrivedEdge !== "none" ? fx : clamp(fx, safeMinX, safeMaxX),
        nextY: clamp(fy, safeMinY, safeMaxY),
        dir: this.dir,
        miniStyle: this.miniStyle,
        arrived: true,
        reason,
      };
    }

    const computeIntentDir = (curDx: number, curDy: number, curDist: number) => {
      const ux = curDx / curDist;
      const uy = curDy / curDist;
      const progress = clamp(1 - curDist / Math.max(40, this.totalDist), 0, 1);
      const curveWave = Math.sin(progress * Math.PI) * this.curveSign * this.curveAmp;
      let ix = ux - uy * curveWave;
      let iy = uy + ux * curveWave;
      const len = Math.hypot(ix, iy);
      if (len > 0.001) {
        ix /= len;
        iy /= len;
      }
      return { dirX: ix, dirY: iy };
    };

    let { dirX, dirY } = computeIntentDir(dx, dy, dist);

    // 实时严格 3 身位避鼠屏障：若鼠标移至前进方向挡路，立刻向反方向改道继续飞，而非呆停
    const curC = getPetCenter("full", curX, curY, winW, winH, scale, scaleFactor);
    let dstC = getPetCenter("full", this.targetX, this.targetY, winW, winH, scale, scaleFactor);
    const mxDx = curC.cx - mouseX;
    const mxDy = curC.cy - mouseY;
    const dMouse = Math.hypot(mxDx, mxDy);
    const dstDistMouse = Math.hypot(dstC.cx - mouseX, dstC.cy - mouseY);
    const warnDist = minCenterDist * 1.12;

    if (dMouse > 1 && dMouse < warnDist) {
      const awayX = mxDx / dMouse;
      const awayY = mxDy / dMouse;
      const dotAway = dirX * awayX + dirY * awayY;
      const pathMinDist = pointToSegmentDist(mouseX, mouseY, curC.cx, curC.cy, dstC.cx, dstC.cy);
      const mouseBlockingAhead =
        dotAway < 0.2 && (dstDistMouse < minCenterDist || pathMinDist < minCenterDist * 0.98);

      if (!this.isSleepApproach && mouseBlockingAhead) {
        const reversed = this.tryReverseFull(
          curX,
          curY,
          winW,
          winH,
          wa,
          mouseX,
          mouseY,
          radii,
          scale,
          scaleFactor
        );
        if (reversed) {
          reversedThisFrame = true;
          dx = this.targetX - curX;
          dy = this.targetY - curY;
          dist = Math.max(1, Math.hypot(dx, dy));
          dstC = getPetCenter("full", this.targetX, this.targetY, winW, winH, scale, scaleFactor);
          ({ dirX, dirY } = computeIntentDir(dx, dy, dist));
        } else if (dstDistMouse < minCenterDist && dMouse <= minCenterDist * 1.04) {
          // 屏幕角落彻底无反方向退路时才停下
          this.cancel();
          this.resetCooldown("full");
          return {
            moving: false,
            nextX: curX,
            nextY: curY,
            dir: this.dir,
            miniStyle: this.miniStyle,
            arrived: true,
            reason: "mouse_yield",
          };
        }
      }

      // 若仍处于切线擦边区且未改道（如飞底入睡或正在滑出边界），叠加外侧切线与径向缓冲
      const newDotAway = dirX * awayX + dirY * awayY;
      if (!reversedThisFrame && newDotAway < 0.15) {
        const inward = -newDotAway;
        dirX += awayX * (inward + 0.55);
        dirY += awayY * (inward + 0.55);

        const tanX = -awayY;
        const tanY = awayX;
        const tanSign = dirX * tanX + dirY * tanY >= 0 ? 1 : -1;
        dirX += tanX * tanSign * 0.45;
        dirY += tanY * tanSign * 0.45;
      }
    }

    const dLen = Math.hypot(dirX, dirY);
    if (dLen > 0.001) {
      dirX /= dLen;
      dirY /= dLen;
    }

    const easeDist = 56 * scale * sf;
    const ease = dist < easeDist ? Math.max(0.32, dist / easeDist) : 1.0;
    const targetSpeed = scaledBaseSpeed * ease;
    const intentVx = dirX * targetSpeed;
    const intentVy = dirY * targetSpeed;

    const inertia = Math.pow(0.86, dtSec / 0.016);
    this.vx = this.vx * inertia + intentVx * (1 - inertia);
    this.vy = this.vy * inertia + intentVy * (1 - inertia);

    let nextX = clamp(curX + this.vx * dtSec, stepMinX, stepMaxX);
    let nextY = clamp(curY + this.vy * dtSec, stepMinY, stepMaxY);

    // 最终帧硬边界保险：普通巡游绝不允许这一帧踏进 3 身位禁入圈内部；若惯性触碰则立即反向改道
    if (!this.isSleepApproach) {
      const nextC = getPetCenter("full", nextX, nextY, winW, winH, scale, sf);
      const nextDistMouse = Math.hypot(nextC.cx - mouseX, nextC.cy - mouseY);
      const enteredNoGo = dMouse >= minCenterDist && nextDistMouse < minCenterDist;
      const gotCloserInside = dMouse < minCenterDist && nextDistMouse < dMouse - 0.5;
      if (enteredNoGo || gotCloserInside) {
        const reversed = this.tryReverseFull(
          curX,
          curY,
          winW,
          winH,
          wa,
          mouseX,
          mouseY,
          radii,
          scale,
          sf
        );
        if (reversed) {
          reversedThisFrame = true;
          const rdx = this.targetX - curX;
          const rdy = this.targetY - curY;
          const rdist = Math.max(1, Math.hypot(rdx, rdy));
          const rux = rdx / rdist;
          const ruy = rdy / rdist;
          this.vx = rux * scaledBaseSpeed * 0.72;
          this.vy = ruy * scaledBaseSpeed * 0.72;
          nextX = clamp(curX + this.vx * dtSec, stepMinX, stepMaxX);
          nextY = clamp(curY + this.vy * dtSec, stepMinY, stepMaxY);
        } else {
          this.cancel();
          this.resetCooldown("full");
          return {
            moving: false,
            nextX: curX,
            nextY: curY,
            dir: this.dir,
            miniStyle: this.miniStyle,
            arrived: true,
            reason: "mouse_yield",
          };
        }
      }
    }

    const movedSpeed = (Math.abs(nextX - curX) + Math.abs(nextY - curY)) / Math.max(0.001, dtSec);
    if (this.elapsedSec > 0.45 && movedSpeed < 8.0 * sf) {
      this.stuckSec += dtSec;
    } else {
      this.stuckSec = 0;
    }

    if (Math.abs(this.vx) > 8 * sf) {
      this.dir = this.vx >= 0 ? 1 : -1;
    }

    return {
      moving: true,
      nextX,
      nextY,
      dir: this.dir,
      miniStyle: this.miniStyle,
      arrived: false,
      reversed: reversedThisFrame,
    };
  }
}
