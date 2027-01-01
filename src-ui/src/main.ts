import "./styles.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { loadAllAssets } from "./assets";
import { LANDING_SPLASH_DURATION_SEC } from "./badges";
import { PatrolEngine } from "./patrol";
import { SpriteRenderer } from "./renderer";
import {
  getFullEdgeDockMetrics,
  getVisibleWindowBounds,
  ThrowPhysicsEngine,
} from "./throwPhysics";
import type {
  ActionPayload,
  BadgeType,
  DragEndedPayload,
  DragTickPayload,
  MiniMoveMode,
  PetActivity,
  PetForm,
  PetSettings,
  SyncSpeechPayload,
  SystemSnapshot,
} from "./types";

const POKE_LINES_GHOST = [
  "呀~别戳飞行雪绒的发卡啦！",
  "哼哼，电子幽灵抓到你在摸鱼咯~",
  "找飞行雪绒有什么事呀？",
  "爱弥斯电子幽灵随时待命中✦",
  "拖我到任务栏底边就能变小爱哦~",
];

const POKE_LINES_MINI = [
  "哒哒~小爱在任务栏等你！",
  "嘿嘿，把我拎起来往旁边一甩试试看~",
  "再戳就要踩滑板溜走啦~",
  "Wink✦ 元气补充完毕！",
];

const FALL_LANDED_LINES = [
  "哇呜！差点摔成像素块啦！",
  "呜哇！任务栏怎么突然撞上来啦？",
  "咚！小爱安全着陆……大概吧~",
  "诶？主人怎么突然松手呀！",
  "水花四溅！还好像素身板够结实~",
  "好险好险，还好下面垫着任务栏✦",
  "噗通！小爱精准降落任务栏！",
];

// 小爱弹射落地通用随机句库（后续 M3 互动反馈统一采用 70% 本地随机 + 30% AI 调用）
const THROW_LANDED_LINES = [
  "哇啊啊！主人把我当弹力球丢出去啦？！",
  "噗叽！转得小爱眼冒金星啦……",
  "呜哇~还好像素团子够 Q 弹！",
  "飞、飞过头啦！任务栏救命呀~",
  "呼呜~刹车成功！发型没乱吧？",
  "诶嘿，这波漂移落地算满分不？",
  "哎哟喂，刚才是桌面过山车吗！",
  "稳住稳住！小爱的平衡感可是满级的✦",
  "主人这手劲也太大了啦，晕乎乎的~",
  "咻的一下就飞过来了，刺激过头啦！",
];

// 强力猛抛多次弹跳时额外混入的晕乎吐槽池（绝不机械报数字）
const THROW_LANDED_WILD_LINES = [
  "天旋地转的……小爱现在看到两个任务栏啦！",
  "呜呜弹得我晕头转向，主人赔我一颗糖！",
  "差点就要绕着显示器起飞啦，好险好险~",
  "这回真的撞晕了，让小爱原地缓两秒……",
  "屏幕四个角都快被我亲遍了啦！",
  "哇啊停下来了！世界还在自己转圈圈耶~",
];

const AUTO_MORPH_TO_MINI_LINES = [
  "飞累啦~下来任务栏散散步吧✦",
  "诶嘿，小爱模式着陆！陪主人一起敲键盘~",
  "下面好像更好玩，小爱下来蹭蹭任务栏♪",
  "电子幽灵降落完毕，变回小爱歇歇脚~",
  "任务栏视野不错嘛，今天也在这里守着主人✦",
];

const AUTO_MORPH_TO_GHOST_LINES = [
  "呼~去高处吹吹电子风，俯瞰桌面啦✦",
  "小爱充电完毕，飞行雪绒起飞巡航咯♪",
  "下面待久了有点闷，飞上去伸个懒腰~",
  "电子幽灵升空！主人需要我随时喊一声哦✦",
  "起飞咯~换个高空视角陪主人摸鱼♪",
];

// 手动 / 上拉切换变身完成随机台词池（避免固定单句）
const MORPH_TO_GHOST_LINES = [
  "数据重构完成！飞行雪绒上线✦",
  "咻~变大回来啦，高空视野就是爽♪",
  "电子幽灵归位！随时听候主人差遣✦",
  "嘿嘿，小爱长大啦，这下够拉风吧~",
  "声痕共鸣完毕，飞行雪绒元气报道✦",
  "浮空模式开启~主人我来罩着你咯！",
  "变身成功！感觉全身像素都在闪闪发光~",
  "切换完毕♪ 今天也要和主人并肩作战呀✦",
];

const MORPH_TO_MINI_LINES = [
  "声痕跃迁完成！小爱趴屏待命中✦",
  "噗叽~缩成迷你小爱啦，贴贴任务栏♪",
  "变小模式启动！这下摸鱼更隐蔽咯~",
  "诶嘿，缩小完成！别随便拎我乱甩哦~",
  "小爱形态着陆✦ 键盘交给我来陪敲吧！",
  "咻地变迷你啦，主人快看我可爱不~",
  "数据压缩完毕！迷你小爱元气上线♪",
];

// 工作进行形态：按工具分类的随机台词池 + 轻松调侃/开玩笑台词池
const WORK_CMD_LINES = [
  "正在终端跑命令中，别炸别炸✦",
  "黑框框狂敲中，祈祷一路绿灯吧~",
  "在跑命令啦，主人趁机喝口水摸个鱼？",
  "终端轰隆隆运转中，我帮你盯着进度！",
  "命令已发射！要是报错可不许赖小爱哦~",
  "电子幽灵正在施法，保佑这把一次过✦",
];

const WORK_READ_LINES = [
  "正在翻阅代码资料，放大镜就位✦",
  "沙沙翻文件中…这行是谁写的呀嘿嘿~",
  "电子幽灵速读启动！让我瞅瞅藏哪儿了",
  "在代码海里捞线索中，马上抓到它！",
  "翻资料中…主人这堆文件真有排面呀~",
  "眯眼排查细节中，虫子别想躲过去✦",
];

const WORK_EDIT_LINES = [
  "正在咔哒修改代码，手速拉满中✦",
  "缝缝补补又一行，这次肯定优雅得很~",
  "键盘冒火星啦！正把新代码塞进去呢",
  "小爱监工中，绝不放过一颗坏分号！",
  "正在雕琢代码…顺便偷偷藏颗小爱心✦",
  "改代码中！希望等会儿它乖乖听话~",
];

const WORK_WEB_LINES = [
  "正在全速冲浪检索，信号满格✦",
  "一头扎进网海翻资料，马上带干货回来~",
  "顺着网线去打听情报啦，稍等片刻♪",
  "全网搜刮答案中，电子幽灵冲鸭！",
  "上网冲浪找灵感去咯，别趁机偷吃零食~",
];

const WORK_AGENT_LINES = [
  "正在摇人叫分身一起来搬砖啦✦",
  "多线开工！小爱也是有小弟的人咯~",
  "派分身冲锋去啦，咱们坐等好消息♪",
  "影分身干活中，这效率主人满意不？",
  "调度小队全力推进，一人顶一个班！",
];

const WORK_TEASE_LINES = [
  "AI 在拼命打工，主人不会在摸鱼吧~",
  "CPU 冒烟警告！开玩笑的，稳着呢✦",
  "正在疯狂燃烧算力，电费算主人的哦~",
  "干活干活！等会儿记得夸夸爱弥斯呀♪",
  "别催别催，电子幽灵已经在飙车啦！",
  "嘘~正在和 Bug 讲道理，快说服它了",
  "全功率推进中！主人负责优雅喝奶茶就行~",
  "哒哒哒加班中，今天也要准时下班呀✦",
  "我干活这么卖力，回头算双倍零食不过分吧~",
  "数据流哗啦啦跑起来啦，超带感的✦",
];

const WORK_SESSION_START_LINES = [
  "新对话开启啦，爱弥斯陪你一起冲✦",
  "叮咚~新任务开张，今天要折腾点啥呀？",
  "爱弥斯已就位！主人请下达指令吧♪",
  "新会话启动，电子幽灵能量满格✦",
];

const WORK_TOOL_ERROR_LINES = [
  "诶呀，刚才那步好像绊了一跤…",
  "呜哇冒红字了！莫慌，马上想办法绕过去~",
  "报错啦！看来这只 Bug 还有点倔脾气呢",
  "哎哟翻车一小下，电子幽灵火速救场中！",
  "工具闹脾气罢工了，换个姿势再试试~",
];

const WORK_STOP_OK_LINES = [
  "任务完成啦，快来看看结果吧✦",
  "收工大吉！主人快验收小爱的战果吧♪",
  "搞定咯~这波操作配得上一句夸夸吧！",
  "全员通关✦ 剩下的交给主人拍板啦~",
  "呼~完美收尾！摸鱼时间正式开启？",
  "叮！新鲜出炉的结果送达，请查收✦",
];

const WORK_PARTIAL_STOP_OK_LINES = [
  "有一个任务先搞定啦，其余的还在全速跑着✦",
  "叮！一条进度条通关，爱弥斯继续盯剩下的♪",
  "先交差一份成果，其他任务我还在加紧处理中~",
  "这边先完成一项啦，主人可以边看边等其他任务✦",
];

const WORK_STOP_ERR_LINES = [
  "任务好像遇到小状况停住了，来看看吧~",
  "半路刹住车啦，需要主人过来搭把手哦",
  "呜，这里卡壳停下来了，主人快来救急~",
  "进程中途打住啦，咱们一起瞄一眼原因吧",
];

const DOCK_OUTING_LINES = [
  "在边边藏久啦，出来溜达两圈透透气~",
  "飞行雪绒例行巡回出动，马上回边栏站岗✦",
  "偷闲飞出来伸个懒腰，主人别介意哦♪",
  "屏边挂机太久啦，去空中兜一圈就回来~",
];

const IDLE_EDGE_REST_LINES = [
  "主人好久没动静啦，我先躲到屏幕边边歇会儿~",
  "这边安静下来了呢，飞行雪绒先藏到边栏打个盹✦",
  "不打扰主人啦，我去屏幕边边露半张脸守着~",
];

const FALL_GRAVITY_PX_S2 = 2250;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

const lastPickedByPool = new Map<string, number>();

function pickRandomNoRepeat<T>(poolKey: string, arr: readonly T[]): T {
  if (arr.length <= 1) return arr[0];
  const prev = lastPickedByPool.get(poolKey);
  let idx = Math.floor(Math.random() * arr.length);
  if (idx === prev) {
    idx = (idx + 1 + Math.floor(Math.random() * (arr.length - 1))) % arr.length;
  }
  lastPickedByPool.set(poolKey, idx);
  return arr[idx];
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById("pet-canvas") as HTMLCanvasElement;
  const bubbleHost = document.getElementById("bubble-host") as HTMLDivElement;
  const bubble = document.getElementById("bubble-pill") as HTMLDivElement;

  let bubbleVisible = false;
  let bubbleTimer = 0;
  let lastBubbleProtectedUntilMs = 0;
  /** 爱弥斯正在播放语音的锁定截止时间戳（performance.now() 毫秒），期间不触发也不覆盖新文本 */
  let voiceSpeakingUntilMs = 0;
  /** 抛掷/下落完全停稳后的语音延迟定时器（防未站稳就提前说话，再次抓起即取消） */
  let settleSpeechTimer = 0;

  const isVoiceBusy = () => performance.now() < voiceSpeakingUntilMs;

  /**
   * 按文本阅读字数自适应计算气泡停留时长：
   *  - 留出 ~1.9s 转头发现与聚焦缓冲 + 约 220ms/字 的舒适阅读节奏；
   *  - 范围钳制在 [3000ms, 11000ms]，若同时有语音播放则至少覆盖 voiceDurationMs + 900ms。
   */
  const calcBubbleDurationMs = (
    text: string,
    hintMinMs = 0,
    voiceDurationMs = 0
  ): number => {
    let effChars = 0;
    for (const ch of text.trim()) {
      if (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(ch)) {
        effChars += 1.0;
      } else if (/[A-Za-z0-9]/.test(ch)) {
        effChars += 0.45;
      } else if (/\s/.test(ch)) {
        effChars += 0.2;
      } else {
        effChars += 0.4;
      }
    }
    const readMs = Math.round(clamp(1900 + effChars * 220, 3000, 11000));
    const voiceMinMs = voiceDurationMs > 0 ? Math.round(voiceDurationMs + 900) : 0;
    return Math.max(readMs, hintMinMs, voiceMinMs);
  };

  /** 无人操作安静保护：连续无键鼠输入达到闲置阈值一半（默认 5 分钟，下限 60s 上限 300s）即视为离开座位，暂停自动巡回/巡游 */
  const isUserAwayQuietMode = (): boolean => {
    const awayThresholdSec = clamp(settings.autoSleepMin * 60 * 0.5, 60, 300);
    return sys.idleSecs >= awayThresholdSec;
  };

  let lastBubbleStyleSig = "";

  const updateBubbleAnchor = () => {
    const eff = settings.scale * 0.75;
    const sf = sys.scaleFactor || 1.0;
    const headTopFromBottomCss = form === "mini" ? Math.round(128 * eff) : Math.round(196 * eff);
    const defaultBottomPx = headTopFromBottomCss + 8;

    // 像素级视口防裁切：实时扣除窗口溢出屏幕左右边缘的像素，保证躲在屏幕边栏时气泡 100% 落在屏内、绝不截断文字
    const clipLeftCss = Math.max(0, Math.ceil((sys.workArea.left - winX) / sf));
    const clipRightCss = Math.max(0, Math.ceil((winX + sys.winW - sys.workArea.right) / sf));
    const padLeft = clipLeftCss + 8;
    const padRight = clipRightCss + 8;

    const nearLeft = clipLeftCss > 10 || (form === "full" && dockedEdge === "left");
    const nearRight = clipRightCss > 10 || (form === "full" && dockedEdge === "right");

    // 顶部防裁切：当桌宠被拖到/停在屏幕最上边缘，头顶距屏幕上沿不足 54px 时，将气泡贴近屏顶内侧安全位避免被切头
    const winHeightCss = Math.max(180, Math.round(sys.winH / sf));
    const clipTopCss = Math.max(0, Math.ceil((sys.workArea.top - winY) / sf));
    const headToScreenTopCss = winHeightCss - clipTopCss - defaultBottomPx;
    const nearTop = headToScreenTopCss < 54;
    const topStr = nearTop ? `${clipTopCss + 8}px` : "auto";
    const bottomStr = nearTop ? "auto" : `${defaultBottomPx}px`;

    const sig = `${topStr}|${bottomStr}|${padLeft}|${padRight}|${nearLeft ? 1 : 0}|${nearRight ? 1 : 0}|${nearTop ? 1 : 0}`;
    if (sig === lastBubbleStyleSig) return;
    lastBubbleStyleSig = sig;

    bubbleHost.style.setProperty("--bubble-top", topStr);
    bubbleHost.style.setProperty("--bubble-bottom", bottomStr);
    bubbleHost.style.setProperty("--bubble-left", `${padLeft}px`);
    bubbleHost.style.setProperty("--bubble-right", `${padRight}px`);
    bubbleHost.classList.toggle("near-left", nearLeft && !nearRight);
    bubbleHost.classList.toggle("near-right", nearRight && !nearLeft);
    bubbleHost.classList.toggle("near-top", nearTop);
  };

  const showBubble = (
    text: string,
    durationMs = 2800,
    forceOverride = false,
    voiceDurationMs = 0
  ) => {
    if (!forceOverride && isVoiceBusy()) {
      return;
    }
    updateBubbleAnchor();
    bubble.textContent = text;
    bubble.classList.remove("hidden");
    bubbleVisible = true;
    syncInteractionFlags();
    window.clearTimeout(bubbleTimer);
    if (durationMs > 0) {
      const effectiveMs = calcBubbleDurationMs(text, durationMs, voiceDurationMs);
      lastBubbleProtectedUntilMs = performance.now() + Math.min(Math.round(effectiveMs * 0.72), 4500);
      bubbleTimer = window.setTimeout(() => {
        bubble.classList.add("hidden");
        bubbleVisible = false;
        syncInteractionFlags();
      }, effectiveMs);
    } else {
      lastBubbleProtectedUntilMs = 0;
    }
  };

  const [bank, initialSettings, initialSys] = await Promise.all([
    loadAllAssets(),
    invoke<PetSettings>("get_settings"),
    invoke<SystemSnapshot>("get_system_snapshot"),
  ]);

  let settings: PetSettings = initialSettings;
  let sys: SystemSnapshot = initialSys;

  let form: PetForm = settings.lastForm === "mini" ? "mini" : "full";
  let facing: -1 | 1 = -1;
  let activity: PetActivity = "idle";
  let badge: BadgeType = "none";
  let manualBadge: BadgeType = "none";
  let previewOverrideSprite: string | null = null;

  // 亚像素浮点坐标 + 上次提交整数坐标（防高刷屏截断）
  let winX = sys.winX;
  let winY = sys.winY;
  let lastSentWinX = Math.round(sys.winX);
  let lastSentWinY = Math.round(sys.winY);

  // 原生 240Hz 锁手拖拽与单击/双击判定状态
  let pointerDown = false;
  let dragging = false;
  let pointerId = -1;
  let downScreenX = 0;
  let downScreenY = 0;
  let downAnchorX = 0;
  let downAnchorY = 0;
  let dragTargetAngle = 0;
  let dragCurrentAngle = 0;
  let dragStretch = 0;

  let lastClickAt = 0;
  let singleClickTimer = 0;
  let pokeLeftSec = 0;
  let pokeSprite = "waving";
  let bounceSec = -1;

  // 小爱重力下坠 / Q 弹斜向抛射 + 落地水波纹水花 + 3 秒问号互动状态
  let fallVy = 0;
  let fallDazedLeftSec = 0;
  let landingSplashSec = -1;

  // 小爱打字感知状态（硬规范：飞行雪绒形态绝不参与打字与眩晕！）
  let typingHoldSec = 0;
  let dizzyLeftSec = 0;
  let simulatedTypingMode: "none" | "active" | "dizzy" = "none";
  let simulatedTypingLeftSec = 0;

  // 方案 C 相对空闲基线（防静置 >10min 时刚启动/刚唤醒秒睡）
  let sleepIdleBaselineSec = sys.idleSecs;
  let lastObservedIdleSec = sys.idleSecs;

  // 方案 D 自主低频变身彩蛋计时（默认常驻开）
  let eggCheckAccSec = 0;

  // 飞行雪绒左右边栏藏半身 + 自动巡回机制（1:1 对标原版 AntigravityPet.cs：±14°歪头、防误触冷却、4 阶段自动巡回）
  let dockedEdge: "none" | "left" | "right" = "none";
  let edgeSlideTargetX: number | null = null;
  let edgePeekOut = false;
  let edgeHoverLastSeenMs = 0;
  let dockIgnoreHoverUntilMs = 0;
  let requireHoverExitBeforePeek = false;
  let dockIdleSinceMs = performance.now();
  let lastOutingRollMs = 0;

  let outingPhase: 0 | 1 | 2 | 3 | 4 = 0;
  let outingWalksLeft = 0;
  let outingWavesLeft = 0;
  let outingPauseSec = 0;
  let outingReturnSide: "none" | "left" | "right" = "none";
  let outingReturnTop = 0;
  let outingRetryFailCount = 0;

  // 从边缘离开飞往外面前的统一「先滑出完整露身 + 摆正身姿回 0°」过渡阶段，彻底消除突兀起飞感
  let edgeDepartCallback: (() => void) | null = null;
  let edgeDepartElapsedSec = 0;
  let edgeDepartHoldSec = 0;

  // 飞抵屏幕边缘后的短暂摆正停顿，再丝滑缩入半身并歪头 ±14°
  let pendingDockDelayEdge: "none" | "left" | "right" = "none";
  let pendingDockDelaySec = 0;
  let pendingDockDelayAnnounce = false;
  let pendingDockDelayIgnoreMs = 750;
  let pendingDockDelayLines: readonly string[] | null = null;
  let pendingIdleEdgeRest = false;

  const EDGE_DOCK_LINES = [
    "先藏在边边露半张脸偷看主人~",
    "半身待机模式开启，不挡主人屏幕✦",
    "飞行雪绒贴边歇会脚，有事随时叫我哦~",
    "躲在边栏偷偷摸鱼看主人干活♪",
  ];

  // M2/M3 Antigravity 对话级持续工作态（本体工作形态与右上角状态灯彻底解耦，状态灯保满 15s）
  const AGENT_BADGE_HOLD_SEC = 15.0;
  const activeAgentConvs = new Set<string>();
  const recentStoppedConvMs = new Map<string, number>();
  let agentWorking = false;
  let lastAgentStartAt = 0;
  let agentBadge: BadgeType = "none";
  let agentBadgeLeftSec = 0;
  let lastWorkBubbleAt = 0;
  let nextWorkChatterSec = 12.0;

  const renderer = new SpriteRenderer(canvas, bank);
  const patrol = new PatrolEngine();
  const throwEngine = new ThrowPhysicsEngine();

  function markInteractiveWake(): void {
    sleepIdleBaselineSec = sys.idleSecs;
  }

  function syncInteractionFlags(): void {
    updateBubbleAnchor();
    void invoke("set_interaction_flags", {
      form,
      dragging,
      bubbleVisible,
      scale: settings.scale,
    }).catch(() => {});
  }

  const BOUNCE_SFX_COOLDOWN_MS = 240;
  let lastBounceSfxAt = 0;

  function playSfx(kind: "poke" | "ready" | "needs_input" | "blocked" | "boing" | "bonk"): void {
    if (kind === "boing" || kind === "bonk") {
      const now = performance.now();
      if (now - lastBounceSfxAt < BOUNCE_SFX_COOLDOWN_MS) return;
      lastBounceSfxAt = now;
    }
    void invoke("play_sfx", { kind }).catch(() => {});
  }

  /**
   * M3 统一互动字音管线：
   *  - 后端按 70% 本地 + 30% DeepSeek 非思考（可配比例）决定台词；
   *  - 按方案 2+3 门控（基础概率 + 15s 滑窗衰减 + 深夜/全屏静音）决定是否合成 GPT-SoVITS WAV；
   *  - 合成完毕后由后端同毫秒启动 WAV 播放并下发 `pet-sync-speech` 弹出气泡；离线/未命中则 0 延迟退回气泡 + 8-bit 提示音。
   */
  function triggerPetSpeech(opts: {
    eventName: string;
    localText: string;
    defaultEmotion?: "默认" | "温柔" | "开心" | "愤怒" | "悲伤" | "搞怪" | "无语";
    promptHint?: string;
    allowAi?: boolean;
    allowVoice?: boolean;
    fallbackSfx?: "poke" | "ready" | "needs_input" | "blocked" | "boing" | "bonk" | "none";
    durationMs?: number;
  }): void {
    // 语音播放期间不再触发新的互动文本或排队请求
    if (isVoiceBusy()) {
      return;
    }
    void invoke("trigger_pet_speech", {
      req: {
        eventName: opts.eventName,
        localText: opts.localText,
        defaultEmotion: opts.defaultEmotion ?? "默认",
        promptHint: opts.promptHint ?? "",
        form,
        allowAi: opts.allowAi ?? true,
        allowVoice: opts.allowVoice ?? true,
        fallbackSfx: opts.fallbackSfx ?? "poke",
        durationMs: opts.durationMs ?? 3000,
      },
    }).catch(() => {
      // 极端容错：IPC 不可用时直接弹本地气泡
      showBubble(opts.localText, opts.durationMs ?? 3000);
    });
  }

  function clearPendingMotionSpeech(): void {
    window.clearTimeout(singleClickTimer);
    window.clearTimeout(settleSpeechTimer);
    settleSpeechTimer = 0;
    void invoke("cancel_pending_speech").catch(() => {});
  }

  function getFloorY(): number {
    return Math.max(sys.workArea.top, sys.workArea.bottom - sys.winH);
  }

  function getEdgeMetrics() {
    return getFullEdgeDockMetrics(
      sys.workArea,
      sys.winW,
      sys.winH,
      sys.scaleFactor || 1.0,
      settings.scale
    );
  }

  function syncBubbleEdgeAlignment(): void {
    updateBubbleAnchor();
  }

  function clearPendingDockDelay(): void {
    pendingDockDelayEdge = "none";
    pendingDockDelaySec = 0;
    pendingDockDelayAnnounce = false;
    pendingDockDelayLines = null;
  }

  function cancelEdgeDeparture(): void {
    edgeDepartCallback = null;
    edgeDepartElapsedSec = 0;
    edgeDepartHoldSec = 0;
  }

  /**
   * 离开屏幕边缘前的优雅过渡：若正躲在左右边缘，先平滑滑出完整露身并把 ±14° 歪头摆正回 0°，轻顿 0.14s 后再起飞！
   */
  function beginEdgeDeparture(onReady: () => void): void {
    clearPendingDockDelay();
    if (form !== "full" || dockedEdge === "none") {
      cancelEdgeDeparture();
      onReady();
      return;
    }
    patrol.cancel();
    pokeLeftSec = 0;
    if (activity !== "running") {
      activity = "idle";
    }
    edgePeekOut = true;
    edgeHoverLastSeenMs = performance.now();
    edgeDepartCallback = onReady;
    edgeDepartElapsedSec = 0;
    edgeDepartHoldSec = 0;
  }

  function scheduleSmoothDockTuckIn(
    edge: "left" | "right",
    announce = false,
    ignoreHoverMs = 750,
    customLines: readonly string[] | null = null
  ): void {
    pendingDockDelayEdge = edge;
    pendingDockDelaySec = 0.18;
    pendingDockDelayAnnounce = announce;
    pendingDockDelayIgnoreMs = ignoreHoverMs;
    pendingDockDelayLines = customLines;
  }

  function cancelDockOuting(): void {
    cancelEdgeDeparture();
    clearPendingDockDelay();
    pendingIdleEdgeRest = false;
    if (outingPhase > 0) {
      outingPhase = 0;
      outingWalksLeft = 0;
      outingWavesLeft = 0;
      outingPauseSec = 0;
      outingReturnSide = "none";
      outingRetryFailCount = 0;
    }
    dockIdleSinceMs = performance.now();
    lastOutingRollMs = 0;
  }

  function dockToEdge(
    edge: "left" | "right",
    announce = false,
    ignoreHoverMs = 750,
    customLines: readonly string[] | null = null
  ): void {
    if (form !== "full") return;
    patrol.cancel();
    cancelEdgeDeparture();
    clearPendingDockDelay();
    if (outingPhase > 0) {
      outingPhase = 0;
      outingWalksLeft = 0;
      outingWavesLeft = 0;
      outingPauseSec = 0;
      outingReturnSide = "none";
      outingRetryFailCount = 0;
    }
    dockedEdge = edge;
    edgePeekOut = false;
    edgeHoverLastSeenMs = 0;
    dockIgnoreHoverUntilMs = performance.now() + ignoreHoverMs;
    requireHoverExitBeforePeek = true;
    dockIdleSinceMs = performance.now();
    lastOutingRollMs = 0;
    facing = edge === "left" ? 1 : -1;
    const m = getEdgeMetrics();
    edgeSlideTargetX = edge === "left" ? m.dockLeftX : m.dockRightX;
    syncBubbleEdgeAlignment();
    if (announce && !isVoiceBusy()) {
      const pool = customLines && customLines.length > 0 ? customLines : EDGE_DOCK_LINES;
      showBubble(pickRandomNoRepeat(customLines ? "idle_edge_rest" : "edge_dock", pool), 2600);
    }
  }

  function undockFromEdge(smoothSlideOut = true): void {
    cancelEdgeDeparture();
    clearPendingDockDelay();
    const prevEdge = dockedEdge;
    if (prevEdge === "none" && edgeSlideTargetX === null) return;
    dockedEdge = "none";
    edgePeekOut = false;
    edgeHoverLastSeenMs = 0;
    requireHoverExitBeforePeek = false;
    dockIdleSinceMs = performance.now();
    lastOutingRollMs = 0;
    syncBubbleEdgeAlignment();
    if (smoothSlideOut && form === "full" && prevEdge !== "none") {
      const m = getEdgeMetrics();
      edgeSlideTargetX = prevEdge === "left" ? m.undockLeftX : m.undockRightX;
    } else {
      edgeSlideTargetX = null;
    }
  }

  /**
   * 原版 4 阶段自动巡回机制（升级版丝滑衔接）：
   * Phase 1: 若躲在边栏，先滑出完整露身并摆正身姿回 0° -> Phase 2: 避鼠弧线飞 2~3 段
   * -> Phase 3: 空中招手 1~2 次 -> Phase 4: 弧线飞回原侧边栏停稳摆正后再缩入藏半身歪头 ±14°
   */
  function startDockOuting(forceFromCurrent = false): boolean {
    if (
      form !== "full" ||
      outingPhase > 0 ||
      dragging ||
      agentWorking ||
      renderer.morph.isActive()
    ) {
      return false;
    }
    if (activity !== "idle" && !(forceFromCurrent && activity === "patrol")) {
      return false;
    }
    if (dockedEdge === "none" && !forceFromCurrent) {
      return false;
    }

    const wa = sys.workArea;
    const m = getEdgeMetrics();
    const retSide: "left" | "right" =
      dockedEdge !== "none"
        ? dockedEdge
        : winX + sys.winW * 0.5 >= (wa.left + wa.right) * 0.5
          ? "right"
          : "left";

    outingReturnSide = retSide;
    outingReturnTop = clamp(
      winY,
      m.minY + Math.round(20 * (sys.scaleFactor || 1.0)),
      Math.max(m.minY + 24, m.maxY - Math.round(32 * (sys.scaleFactor || 1.0)))
    );
    outingWalksLeft = 2 + Math.floor(Math.random() * 2); // 飞 2~3 段弧线
    outingWavesLeft = 1 + Math.floor(Math.random() * 2); // 空中挥手 1~2 次
    outingPauseSec = 0;
    outingRetryFailCount = 0;
    dockIdleSinceMs = performance.now();
    lastOutingRollMs = 0;

    const launchPhase2 = () => {
      if (form !== "full" || dragging || agentWorking || renderer.morph.isActive()) {
        cancelDockOuting();
        return;
      }
      outingPhase = 2;
      if (!isVoiceBusy()) {
        showBubble(pickRandomNoRepeat("dock_outing", DOCK_OUTING_LINES), 2400);
      }
      const started = patrol.startRandomPatrol(
        "full",
        winX,
        winY,
        sys.winW,
        sys.winH,
        sys.workArea,
        sys.mouseX,
        sys.mouseY,
        "auto",
        settings.scale,
        sys.scaleFactor || 1.0
      );
      if (started) {
        activity = "patrol";
        facing = patrol.getDirection();
      } else {
        activity = "idle";
        outingPauseSec = 1.0;
      }
    };

    if (dockedEdge !== "none") {
      // Phase 1：先保持待机姿态从边栏滑出并把歪头摆正回 0°，再起飞进入 Phase 2
      outingPhase = 1;
      beginEdgeDeparture(launchPhase2);
    } else {
      patrol.cancel();
      launchPhase2();
    }
    return true;
  }

  function onOutingWalkArrived(reason?: string): void {
    if (outingPhase === 2) {
      outingWalksLeft -= 1;
      if (outingWalksLeft > 0) {
        outingPauseSec = 0.45; // 空中稍作悬浮再接下一段弧线
      } else {
        outingPhase = 3;
        outingPauseSec = 0.35;
      }
      return;
    }
    if (outingPhase === 4) {
      const retSide = outingReturnSide;
      const m = getEdgeMetrics();
      const expectedX = retSide === "left" ? m.peekLeftX : m.peekRightX;
      const reachedSide = retSide !== "none" && Math.abs(winX - expectedX) <= m.visW * 0.85;
      if ((!reachedSide || reason === "mouse_yield") && outingRetryFailCount < 3) {
        outingRetryFailCount += 1;
        outingPauseSec = 1.1;
        return;
      }
      outingPhase = 0;
      outingReturnSide = "none";
      outingRetryFailCount = 0;
      dockIdleSinceMs = performance.now();
      lastOutingRollMs = 0;
      if (reachedSide && form === "full" && !agentWorking) {
        // 返航飞抵原边栏露身位后先停稳切待机，微顿 0.18s 再平滑缩入藏半身并歪头 ±14°
        scheduleSmoothDockTuckIn(retSide, false, 900);
      }
    }
  }

  function onOutingWaveFinished(): void {
    if (outingPhase !== 3) return;
    outingWavesLeft -= 1;
    if (outingWavesLeft > 0) {
      outingPauseSec = 0.75; // 两次招手之间自然喘息
    } else {
      outingPhase = 4;
      outingPauseSec = 0.4;
    }
  }

  function updateDockOuting(dtSec: number): void {
    if (
      form !== "full" ||
      dragging ||
      agentWorking ||
      renderer.morph.isActive() ||
      (activity !== "idle" && activity !== "patrol" && activity !== "poke")
    ) {
      if (outingPhase > 0) cancelDockOuting();
      if (agentWorking) {
        dockIdleSinceMs = performance.now();
        lastOutingRollMs = 0;
      }
      return;
    }

    // 侧边栏停靠满 10 分钟 (600s) 开始，每 1 分钟判定 1 次：
    // 10 分钟 5% -> 线性递增 -> 30 分钟 (1800s) 达到最大 50%/分钟；外出返航后重置回 10 分钟起点
    // 独立由 settings.edgeDockOuting 控制；安静保护期间暂停自动出门巡回，乖乖躲边栏安静休息
    if (outingPhase === 0) {
      if (
        activity === "idle" &&
        dockedEdge !== "none" &&
        !edgePeekOut &&
        settings.edgeDockOuting !== false &&
        !isUserAwayQuietMode()
      ) {
        const nowMs = performance.now();
        const idleSec = (nowMs - dockIdleSinceMs) / 1000;
        if (idleSec >= 600 && (lastOutingRollMs === 0 || nowMs - lastOutingRollMs >= 60000)) {
          lastOutingRollMs = nowMs;
          const progress = clamp((idleSec - 600) / 1200, 0, 1);
          const prob = 0.05 + progress * 0.45;
          if (Math.random() < prob) {
            startDockOuting(false);
          }
        }
      }
      return;
    }

    if (outingPauseSec > 0 && activity === "idle" && !patrol.isMoving()) {
      outingPauseSec -= dtSec;
      if (outingPauseSec <= 0) {
        outingPauseSec = 0;
        if (outingPhase === 2) {
          const ok = patrol.startRandomPatrol(
            "full",
            winX,
            winY,
            sys.winW,
            sys.winH,
            sys.workArea,
            sys.mouseX,
            sys.mouseY,
            "auto",
            settings.scale,
            sys.scaleFactor || 1.0
          );
          if (ok) {
            activity = "patrol";
            facing = patrol.getDirection();
            outingRetryFailCount = 0;
          } else {
            outingRetryFailCount += 1;
            if (outingRetryFailCount >= 4) {
              outingPhase = 3;
              outingPauseSec = 0.35;
              outingRetryFailCount = 0;
            } else {
              outingPauseSec = 1.6;
            }
          }
        } else if (outingPhase === 3) {
          pokeSprite = "waving";
          pokeLeftSec = 1.9;
          activity = "poke";
        } else if (outingPhase === 4) {
          const retSide = outingReturnSide;
          if (retSide === "none") {
            cancelDockOuting();
            return;
          }
          const m = getEdgeMetrics();
          const targetX = retSide === "left" ? m.peekLeftX : m.peekRightX;
          const targetY = outingReturnTop;
          const dist = Math.hypot(targetX - winX, targetY - winY);
          if (dist < 22) {
            onOutingWalkArrived("arrived");
          } else {
            const ok = patrol.startFlyToExactEdgeReturn(
              winX,
              winY,
              retSide,
              targetX,
              targetY,
              sys.winW,
              sys.winH,
              sys.workArea,
              sys.mouseX,
              sys.mouseY,
              settings.scale,
              sys.scaleFactor || 1.0
            );
            if (ok) {
              activity = "patrol";
              facing = patrol.getDirection();
              outingRetryFailCount = 0;
            } else {
              outingRetryFailCount += 1;
              if (outingRetryFailCount >= 4) {
                // 保底柔和滑回原边栏，避免关掉自动巡游时滞留屏幕中央
                dockToEdge(retSide, false, 900);
              } else {
                outingPauseSec = 1.8;
              }
            }
          }
        }
      }
    }
  }

  function isMouseOverDockedBody(): boolean {
    if (form !== "full" || dockedEdge === "none") return false;
    const m = getEdgeMetrics();
    const sf = sys.scaleFactor || 1.0;
    const pad = 16 * sf;
    // 覆盖半身藏边态和滑出探头态的并集水平检测带，避免刚滑出瞬间鼠标悬空反复抖动
    const hideX = dockedEdge === "left" ? m.dockLeftX : m.dockRightX;
    const peekX = dockedEdge === "left" ? m.peekLeftX : m.peekRightX;
    const leftEdgeX = Math.min(hideX, peekX);
    const rightEdgeX = Math.max(hideX, peekX);
    const bodyLeft = leftEdgeX + (sys.winW - m.visW) * 0.5 - pad;
    const bodyRight = rightEdgeX + (sys.winW + m.visW) * 0.5 + pad;
    const bodyTop = winY + sys.winH - m.visH - pad;
    const bodyBot = winY + sys.winH + pad;
    return (
      sys.mouseX >= Math.max(sys.workArea.left, bodyLeft) &&
      sys.mouseX <= Math.min(sys.workArea.right, bodyRight) &&
      sys.mouseY >= bodyTop &&
      sys.mouseY <= bodyBot
    );
  }

  function moveWindowTo(x: number, y: number, allowEdgeDock = false): void {
    const b = getVisibleWindowBounds(
      sys.workArea,
      sys.winW,
      sys.winH,
      sys.scaleFactor || 1.0,
      form,
      settings.scale
    );
    let minX = b.minX;
    let maxX = b.maxX;
    if (form === "full" && (allowEdgeDock || dockedEdge !== "none" || edgeSlideTargetX !== null)) {
      const m = getEdgeMetrics();
      minX = Math.min(minX, m.dockLeftX);
      maxX = Math.max(maxX, m.dockRightX);
    }
    const fx = clamp(x, minX, maxX);
    const fy = clamp(y, b.minY, b.maxY);
    winX = fx;
    winY = fy;
    const ix = Math.round(fx);
    const iy = Math.round(fy);
    if (ix !== lastSentWinX || iy !== lastSentWinY) {
      lastSentWinX = ix;
      lastSentWinY = iy;
      void invoke("move_window_xy", { x: ix, y: iy }).catch(() => {});
      updateBubbleAnchor();
    }
  }

  function startMiniFall(): void {
    clearPendingMotionSpeech();
    patrol.cancel();
    cancelDockOuting();
    throwEngine.cancel();
    previewOverrideSprite = null;
    pokeLeftSec = 0;
    fallDazedLeftSec = 0;
    fallVy = 95 * Math.max(0.75, sys.scaleFactor || 1.0);
    activity = "falling";
  }

  function startMiniThrow(vx: number, vy: number): void {
    clearPendingMotionSpeech();
    patrol.cancel();
    previewOverrideSprite = null;
    pokeLeftSec = 0;
    fallDazedLeftSec = 0;
    fallVy = 0;
    facing = vx < 0 ? -1 : 1;
    throwEngine.launch(vx, vy, sys.scaleFactor || 1.0);
    activity = "thrown";
    // 抛掷发出阶段绝不触发语音与发射音效，仅在完全停稳后再由稳定定时器触发吐槽
  }

  function onMiniFallLanded(): void {
    moveWindowTo(winX, getFloorY());
    fallVy = 0;
    landingSplashSec = 0;
    throwEngine.jelly.impulse(-4.6, -0.18);
    fallDazedLeftSec = 3.0;
    activity = "fall_dazed";
    playSfx("boing");

    const line = pickRandomNoRepeat("fall_landed", FALL_LANDED_LINES);
    window.clearTimeout(settleSpeechTimer);
    settleSpeechTimer = window.setTimeout(() => {
      settleSpeechTimer = 0;
      if (dragging || activity === "thrown" || activity === "falling" || form !== "mini") return;
      triggerPetSpeech({
        eventName: "mini_fall_landed",
        localText: line,
        defaultEmotion: "搞怪",
        promptHint:
          "小爱刚刚在屏幕下方被主人松手摔落到了任务栏上，激起了一圈水花，现在头顶冒着问号惊魂未定，请用爱弥斯灵动俏皮的口吻撒娇吐槽一句（≤22字，不含括号动作，严禁使用疑问情绪标签）。",
        allowAi: true,
        allowVoice: true,
        fallbackSfx: "none",
        durationMs: 3200,
      });
    }, 550);

    void invoke("save_last_position", {
      x: Math.round(winX),
      y: Math.round(winY),
      form: "mini",
    }).catch(() => {});
  }

  function onMiniThrowStopped(bounceCount: number): void {
    moveWindowTo(winX, getFloorY());
    fallDazedLeftSec = 3.0; // 落地停止移动后持续问号形态 3 秒
    activity = "fall_dazed";

    const throwPool =
      bounceCount >= 3
        ? [...THROW_LANDED_WILD_LINES, ...THROW_LANDED_LINES]
        : THROW_LANDED_LINES;
    const line = pickRandomNoRepeat("throw_landed", throwPool);
    const intensityDesc =
      bounceCount >= 3
        ? "被主人用力抛飞，在屏幕边缘疯狂弹跳晕头转向后"
        : "被主人一把斜抛出去，在屏幕上Q弹滑行后";

    // 等待 550ms 确认果冻回弹彻底稳定且未被再次抓起/抛走后，再触发落地吐槽与语音
    window.clearTimeout(settleSpeechTimer);
    settleSpeechTimer = window.setTimeout(() => {
      settleSpeechTimer = 0;
      if (dragging || activity === "thrown" || activity === "falling" || form !== "mini") return;
      triggerPetSpeech({
        eventName: "mini_thrown_landed",
        localText: line,
        defaultEmotion: bounceCount >= 3 ? "无语" : "搞怪",
        promptHint: `小爱刚刚${intensityDesc}终于停稳在任务栏上，现在头顶冒着问号晕乎乎的，请用爱弥斯俏皮灵动的口吻吐槽一句（≤22字，不要报弹了几次，不含括号动作，严禁使用疑问情绪标签）。`,
        allowAi: true,
        allowVoice: true,
        fallbackSfx: "none",
        durationMs: 3200,
      });
    }, 550);

    void invoke("save_last_position", {
      x: Math.round(winX),
      y: Math.round(winY),
      form: "mini",
    }).catch(() => {});
  }

  function triggerMorph(
    target: PetForm,
    options?: { force?: boolean; afterComplete?: () => void; silent?: boolean }
  ): boolean {
    if (renderer.morph.isActive()) return false;
    if (form === target) {
      options?.afterComplete?.();
      return false;
    }
    if (settings.formLock && !options?.force) {
      if (!options?.silent) showBubble("形态已锁定，右键可解除锁定哦~", 2000);
      return false;
    }

    patrol.cancel();
    cancelDockOuting();
    throwEngine.cancel();
    // 若飞行雪绒正藏在左右边栏中，先完整移回屏内安全位再展开 1.5x 官方大十字电子声痕，绝不裁半边！
    if (dockedEdge !== "none") {
      const wasLeft = dockedEdge === "left";
      undockFromEdge(false);
      const m = getEdgeMetrics();
      moveWindowTo(wasLeft ? m.undockLeftX : m.undockRightX, winY);
    } else {
      edgeSlideTargetX = null;
    }
    markInteractiveWake();
    previewOverrideSprite = null;
    pokeLeftSec = 0;
    dizzyLeftSec = 0;
    typingHoldSec = 0;
    fallDazedLeftSec = 0;
    fallVy = 0;
    if (activity === "sleeping" || activity === "sleep_approach") {
      activity = "idle";
    }

    if (target === "full" && manualBadge === "dizzy") {
      manualBadge = "none";
    }

    // 空中手动切小爱时不再瞬移到地面：原地播声痕变身，变完后自动衔接掉落机制！
    // 若本身已贴近底部则平滑对齐任务栏；切飞行雪绒时保持原地现身
    const sfNow = Math.max(0.75, sys.scaleFactor || 1.0);
    const floorYNow = getFloorY();
    if (target === "mini" && floorYNow - winY <= 18 * sfNow) {
      moveWindowTo(winX, floorYNow);
    }

    renderer.snapshotCurrentForMorph();
    const from = form;
    playSfx("poke");

    renderer.morph.start(
      from,
      target,
      (swappedTarget) => {
        form = swappedTarget;
        syncInteractionFlags();
      },
      (finalTarget) => {
        form = finalTarget;
        activity = "idle";
        patrol.resetCooldown(form);
        syncInteractionFlags();

        const sfDone = Math.max(0.75, sys.scaleFactor || 1.0);
        const distAboveBottom = getFloorY() - winY;
        if (finalTarget === "mini" && distAboveBottom > 18 * sfDone) {
          // 空中原地变为小爱后，无缝衔接重力下坠 + 落地水波纹 + 3s 问号互动！
          startMiniFall();
          options?.afterComplete?.();
          return;
        }

        if (finalTarget === "mini") {
          moveWindowTo(winX, getFloorY());
        }
        void invoke("save_last_position", {
          x: Math.round(winX),
          y: Math.round(winY),
          form,
        }).catch(() => {});
        if (!options?.silent) {
          const isMiniTarget = finalTarget === "mini";
          triggerPetSpeech({
            eventName: isMiniTarget ? "morph_to_mini" : "morph_to_ghost",
            localText: isMiniTarget
              ? pickRandomNoRepeat("morph_to_mini", MORPH_TO_MINI_LINES)
              : pickRandomNoRepeat("morph_to_ghost", MORPH_TO_GHOST_LINES),
            defaultEmotion: "开心",
            promptHint: isMiniTarget
              ? "主人刚刚通过电子声痕把爱弥斯切换成了任务栏Q版小爱形态，请用活泼可爱的口吻回应一句。"
              : "主人刚刚把小爱通过电子声痕切换回了空中浮游的飞行雪绒形态，请用轻盈灵动的口吻回应一句。",
            allowAi: true,
            allowVoice: true,
            fallbackSfx: "none",
            durationMs: 2800,
          });
        }
        options?.afterComplete?.();
      }
    );
    return true;
  }

  /**
   * 方案 D 主动切换形态彩蛋：
   *  - 飞行雪绒 → 小爱：先避鼠随机飞到任务栏上沿，抵达后再播放声痕切换并说出主动着陆台词
   *  - 小爱 → 飞行雪绒：任务栏原地播放声痕切换，完成后说出升空台词并自动飞往空中
   */
  function startAutonomousMorph(force = false): boolean {
    if (settings.formLock && !force) return false;
    if (
      dragging ||
      renderer.morph.isActive() ||
      activity === "sleeping" ||
      activity === "sleep_approach" ||
      activity === "auto_morph_approach" ||
      activity === "falling" ||
      activity === "thrown"
    ) {
      return false;
    }

    patrol.cancel();
    cancelDockOuting();
    previewOverrideSprite = null;
    fallDazedLeftSec = 0;

    if (form === "full") {
      // 飞行雪绒先飞往任务栏随机避鼠位置，到达后再切换成小爱（若躲在边缘则先滑出摆正再起飞）
      const sfAuto = Math.max(0.75, sys.scaleFactor || 1.0);
      if (getFloorY() - winY <= 24 * sfAuto && dockedEdge === "none") {
        moveWindowTo(winX, getFloorY());
        return triggerMorph("mini", {
          force,
          silent: true,
          afterComplete: () => {
            triggerPetSpeech({
              eventName: "auto_morph_mini",
              localText: pickRandomNoRepeat("auto_morph_mini", AUTO_MORPH_TO_MINI_LINES),
              defaultEmotion: "开心",
              promptHint: "飞行雪绒主动飞回任务栏变成Q版小爱歇歇脚，请自言自语俏皮说一句。",
              allowAi: true,
              allowVoice: true,
              fallbackSfx: "none",
              durationMs: 3200,
            });
          },
        });
      }
      beginEdgeDeparture(() => {
        if (form !== "full" || dragging || renderer.morph.isActive()) return;
        activity = "auto_morph_approach";
        patrol.startFlyToBottomForSleep(
          winX,
          winY,
          sys.winW,
          sys.winH,
          sys.workArea,
          sys.mouseX,
          sys.mouseY,
          settings.scale,
          sys.scaleFactor || 1.0
        );
      });
      return true;
    }

    // 小爱原地变身飞行雪绒，变完后说一句台词并自动飞往中上空域
    return triggerMorph("full", {
      force,
      silent: true,
      afterComplete: () => {
        triggerPetSpeech({
          eventName: "auto_morph_ghost",
          localText: pickRandomNoRepeat("auto_morph_ghost", AUTO_MORPH_TO_GHOST_LINES),
          defaultEmotion: "开心",
          promptHint: "Q版小爱在任务栏原地展开电子声痕变成飞行雪绒准备飞向空中巡航，请俏皮说一句。",
          allowAi: true,
          allowVoice: true,
          fallbackSfx: "none",
          durationMs: 3200,
        });
        const ascended = patrol.startAscendToSky(
          winX,
          winY,
          sys.winW,
          sys.winH,
          sys.workArea,
          sys.mouseX,
          sys.mouseY,
          settings.scale,
          sys.scaleFactor || 1.0
        );
        if (ascended) {
          activity = "patrol";
          facing = patrol.getDirection();
        }
      },
    });
  }

  function enterSleepRoutine(): void {
    if (
      activity === "sleeping" ||
      activity === "sleep_approach" ||
      activity === "auto_morph_approach" ||
      activity === "thrown" ||
      activity === "falling" ||
      renderer.morph.isActive()
    ) {
      return;
    }
    previewOverrideSprite = null;
    if (form === "mini") {
      patrol.cancel();
      moveWindowTo(winX, getFloorY());
      activity = "sleeping";
      showBubble("主人好久没动静啦，小爱先眯一会儿…Zzz", 2600);
      return;
    }

    if (settings.formLock) {
      patrol.cancel();
      activity = "sleeping";
      showBubble("有点困啦，飞行雪绒先打个盹…Zzz", 2400);
      return;
    }

    cancelDockOuting();
    beginEdgeDeparture(() => {
      if (form !== "full" || dragging || renderer.morph.isActive()) return;
      activity = "sleep_approach";
      patrol.startFlyToBottomForSleep(
        winX,
        winY,
        sys.winW,
        sys.winH,
        sys.workArea,
        sys.mouseX,
        sys.mouseY,
        settings.scale,
        sys.scaleFactor || 1.0
      );
    });
  }

  /**
   * 长时间未操作路径 B：变为飞行雪绒，飞往随机左/右屏幕边缘躲起来藏半身休息
   */
  function enterEdgeRestRoutine(): void {
    if (
      activity === "sleeping" ||
      activity === "sleep_approach" ||
      activity === "auto_morph_approach" ||
      activity === "thrown" ||
      activity === "falling" ||
      renderer.morph.isActive()
    ) {
      return;
    }
    previewOverrideSprite = null;
    sleepIdleBaselineSec = sys.idleSecs;

    const flyToRandomEdgeAndHide = () => {
      if (form !== "full" || dragging || agentWorking || renderer.morph.isActive()) return;
      if (dockedEdge !== "none") return;
      const m = getEdgeMetrics();
      const started = patrol.startFlyToEdgeDock(
        winX,
        winY,
        sys.winW,
        sys.winH,
        sys.workArea,
        sys.mouseX,
        sys.mouseY,
        m.peekLeftX,
        m.peekRightX,
        settings.scale,
        sys.scaleFactor || 1.0,
        true
      );
      if (started) {
        pendingIdleEdgeRest = true;
        activity = "patrol";
        facing = patrol.getDirection();
      } else {
        // 若当前鼠标彻底堵住飞行路径，选远离鼠标的一侧直接平滑藏入边栏休息
        const midX = (sys.workArea.left + sys.workArea.right) * 0.5;
        const safeSide: "left" | "right" = sys.mouseX >= midX ? "left" : "right";
        dockToEdge(safeSide, true, 750, IDLE_EDGE_REST_LINES);
      }
    };

    if (form === "mini") {
      if (settings.formLock) {
        // 锁定小爱形态时尊重锁形态，退回任务栏原地睡觉
        enterSleepRoutine();
        return;
      }
      triggerMorph("full", {
        silent: true,
        afterComplete: () => {
          flyToRandomEdgeAndHide();
        },
      });
      return;
    }

    flyToRandomEdgeAndHide();
  }

  /**
   * 长时间未操作统一分流（50% 变小爱任务栏底部睡觉 / 50% 变飞行雪绒飞往随机左/右屏幕边缘躲着休息）
   */
  function enterIdleRestRoutine(forceChoice?: "sleep" | "edge"): void {
    if (forceChoice === "sleep") {
      enterSleepRoutine();
      return;
    }
    if (forceChoice === "edge") {
      enterEdgeRestRoutine();
      return;
    }
    if (settings.formLock) {
      if (form === "mini") enterSleepRoutine();
      else enterEdgeRestRoutine();
      return;
    }
    if (Math.random() < 0.5) {
      enterSleepRoutine();
    } else {
      enterEdgeRestRoutine();
    }
  }

  function wakeFromSleep(silent = false): void {
    markInteractiveWake();
    if (activity === "sleeping" || activity === "sleep_approach") {
      patrol.cancel();
      activity = "idle";
      patrol.resetCooldown(form);
      if (!silent) {
        triggerPetSpeech({
          eventName: "wake_from_sleep",
          localText: "呼哇~主人回来啦！",
          defaultEmotion: "温柔",
          promptHint: "爱弥斯刚刚在桌面打盹，主人回来了把她唤醒，请用软乎乎亲近的口吻跟主人打个招呼。",
          allowAi: true,
          allowVoice: true,
          fallbackSfx: "poke",
          durationMs: 2400,
        });
      }
    }
  }

  function resolveSpriteName(): string {
    if (previewOverrideSprite && bank.sprites.has(previewOverrideSprite)) {
      return previewOverrideSprite;
    }
    if (dragging) {
      return form === "full" ? "dragging" : "mini-alert";
    }
    if (activity === "thrown" && form === "mini") {
      // 斜向抛出与弹射滑行全程使用疑问/问号 gif
      return "mini-alert";
    }
    if (activity === "falling" && form === "mini") {
      return bank.sprites.has("mini-fall") ? "mini-fall" : "mini-alert";
    }
    if (activity === "fall_dazed" && form === "mini") {
      return "mini-alert";
    }
    if (activity === "sleeping") {
      return form === "mini" ? "mini-sleep" : "sleeping";
    }
    if (activity === "sleep_approach" || activity === "auto_morph_approach") {
      return patrol.getDirection() < 0 ? "running-left" : "running-right";
    }
    if (activity === "dizzy" && form === "mini") {
      return "mini-alert";
    }
    if (activity === "typing" && form === "mini") {
      return "mini-working";
    }
    if (activity === "poke") {
      return pokeSprite;
    }
    if (activity === "patrol" && patrol.isMoving()) {
      const dir = patrol.getDirection();
      if (form === "full") {
        return dir < 0 ? "running-left" : "running-right";
      }
      if (patrol.getMiniStyle() === "skateboard") {
        return dir < 0 ? "mini-move-left" : "mini-move-right";
      }
      return dir < 0 ? "mini-hop-left" : "mini-hop-right";
    }
    if (activity === "running") {
      return form === "full" ? "running" : "mini-working";
    }
    if (form === "mini") {
      return facing < 0 ? "mini-idle-left" : "mini-idle-right";
    }
    return "idle";
  }

  // ===== 右键直接呼出独立自适应大圆角设置窗 =====
  canvas.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (dragging) return;
    void invoke("open_menu_window").catch(() => {});
  });

  // ===== 左键单击/双击 + 超过 5px 立即移交 Rust 240Hz 零延迟原生跟手拖拽 =====
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;

    const sf = sys.scaleFactor || 1.0;
    pointerDown = true;
    dragging = false;
    pointerId = e.pointerId;
    downScreenX = e.screenX;
    downScreenY = e.screenY;
    downAnchorX = Math.round(e.clientX * sf);
    downAnchorY = Math.round(e.clientY * sf);
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!pointerDown || dragging || e.pointerId !== pointerId) return;
    const sf = sys.scaleFactor || 1.0;
    const dx = (e.screenX - downScreenX) * sf;
    const dy = (e.screenY - downScreenY) * sf;

    if (Math.hypot(dx, dy) >= 5) {
      clearPendingMotionSpeech();
      cancelDockOuting();
      undockFromEdge(false);
      dragging = true;
      pointerDown = false;
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
      canvas.classList.add("dragging");
      patrol.cancel();
      throwEngine.cancel();
      fallVy = 0;
      fallDazedLeftSec = 0;
      previewOverrideSprite = null;
      wakeFromSleep(true);
      activity = "dragging";
      syncInteractionFlags();

      void invoke("begin_native_drag", {
        anchorX: downAnchorX,
        anchorY: downAnchorY,
      }).catch(() => {});
    }
  });

  const handlePointerRelease = (e: PointerEvent) => {
    if (!pointerDown || e.pointerId !== pointerId) return;
    pointerDown = false;
    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    if (dragging) return;

    const now = performance.now();
    if (now - lastClickAt < 280) {
      window.clearTimeout(singleClickTimer);
      lastClickAt = 0;
      triggerMorph(form === "full" ? "mini" : "full");
      return;
    }

    lastClickAt = now;
    window.clearTimeout(singleClickTimer);
    singleClickTimer = window.setTimeout(() => {
      previewOverrideSprite = null;
      markInteractiveWake();
      if (activity === "sleeping" || activity === "sleep_approach") {
        wakeFromSleep(false);
        return;
      }
      if (
        dragging ||
        renderer.morph.isActive() ||
        activity === "falling" ||
        activity === "thrown"
      )
        return;

      patrol.cancel();
      cancelDockOuting();
      fallDazedLeftSec = 0;
      activity = "poke";
      bounceSec = 0;
      if (form === "full") {
        pokeSprite = Math.random() < 0.55 ? "waving" : "jumping";
        pokeLeftSec = pokeSprite === "waving" ? 2.4 : 1.1;
        triggerPetSpeech({
          eventName: "poke_ghost",
          localText: pickRandomNoRepeat("poke_ghost", POKE_LINES_GHOST),
          defaultEmotion: "搞怪",
          promptHint: "主人刚刚用鼠标轻戳了一下空中悬浮的飞行雪绒，请结合当下气氛活泼俏皮地回应主人一句。",
          allowAi: true,
          allowVoice: true,
          fallbackSfx: "poke",
          durationMs: 2800,
        });
      } else {
        pokeSprite = "mini-wink";
        pokeLeftSec = 1.6;
        triggerPetSpeech({
          eventName: "poke_mini",
          localText: pickRandomNoRepeat("poke_mini", POKE_LINES_MINI),
          defaultEmotion: "开心",
          promptHint: "主人刚刚轻戳了一下待在任务栏上的Q版小爱，小爱眨眼wink了一下，请活泼撒娇回应一句。",
          allowAi: true,
          allowVoice: true,
          fallbackSfx: "poke",
          durationMs: 2800,
        });
      }
    }, 240);
  };

  canvas.addEventListener("pointerup", handlePointerRelease);
  canvas.addEventListener("pointercancel", handlePointerRelease);

  // ===== 接收 Rust 240Hz 原生拖拽实时速度与松手结算（含斜向抛射判定） =====
  await listen<DragTickPayload>("pet-drag-tick", (ev) => {
    const p = ev.payload;
    winX = p.x;
    winY = p.y;
    lastSentWinX = p.x;
    lastSentWinY = p.y;
    dragTargetAngle = clamp(-p.vx * 0.9, -16, 16);
    updateBubbleAnchor();
  });

  await listen<DragEndedPayload>("pet-drag-ended", (ev) => {
    const p = ev.payload;
    sys = { ...sys, workArea: p.workArea, winX: p.x, winY: p.y };
    winX = p.x;
    winY = p.y;
    lastSentWinX = p.x;
    lastSentWinY = p.y;

    dragging = false;
    pointerDown = false;
    canvas.classList.remove("dragging");
    dragTargetAngle = 0;
    activity = "idle";
    syncInteractionFlags();

    const wa = p.workArea;
    const floorY = Math.max(wa.top, wa.bottom - sys.winH);
    const distAboveBottom = floorY - p.y;
    const screenH = Math.max(100, wa.bottom - wa.top);
    const liftRatio = settings.miniLiftRatio ?? 0.25;
    const liftDisabled = liftRatio >= 0.999;
    const liftThresholdPx = screenH * liftRatio;

    const sf = Math.max(0.75, sys.scaleFactor || 1.0);
    const rvx = p.releaseVx ?? 0;
    const rvy = p.releaseVy ?? 0;
    const throwSpeed = Math.hypot(rvx, rvy);

    if (form === "full") {
      if (distAboveBottom <= 60 * sf && !settings.formLock) {
        undockFromEdge(false);
        moveWindowTo(winX, floorY);
        triggerMorph("mini");
      } else {
        // 手动拖到左右屏幕边缘附近松手 → 尊重主人操作直接吸边藏半身探头（即使后台正在干活也不硬拽出）
        const m = getEdgeMetrics();
        const petCX = winX + sys.winW * 0.5;
        const nearLeft = petCX - wa.left <= m.snapThresholdPx;
        const nearRight = wa.right - petCX <= m.snapThresholdPx;
        if (nearLeft || nearRight) {
          dockToEdge(nearLeft ? "left" : "right", true, 750);
        } else {
          undockFromEdge(false);
          void invoke("save_last_position", {
            x: Math.round(winX),
            y: Math.round(winY),
            form,
          }).catch(() => {});
        }
      }
      return;
    }

    // 小爱形态松手结算：
    // 1) 斜向/猛力甩手抛出（需开启弹射效果开关）→ 进入 Q 弹抛物线 + 四壁/地面弹射旋转 + 停稳 3s 问号
    const throwEnabled = settings.throwBounceEnabled !== false;
    const hasSideFling = Math.abs(rvx) >= 300 * sf;
    const canFlingHere =
      hasSideFling || liftDisabled || settings.formLock || distAboveBottom <= liftThresholdPx;
    if (throwEnabled && throwSpeed >= 480 * sf && canFlingHere) {
      startMiniThrow(rvx, rvy);
      return;
    }

    // 2) 平缓拎到上拉阈值以上（且未禁转化、未锁形态）→ 电子声痕跃迁变飞行雪绒
    if (!liftDisabled && distAboveBottom > liftThresholdPx && !settings.formLock) {
      triggerMorph("full");
      return;
    }

    // 3) 阈值内平缓松手 → 重力下坠 (mini-fall) + 落地水波纹 + 3s 问号互动
    if (distAboveBottom > 18 * sf) {
      startMiniFall();
      return;
    }

    // 4) 贴地轻放
    moveWindowTo(winX, floorY);
    void invoke("save_last_position", {
      x: Math.round(winX),
      y: Math.round(winY),
      form: "mini",
    }).catch(() => {});
  });

  // ===== 接收 Rust 托盘 / 独立设置窗 / HTTP 指令 =====
  await listen<PetSettings>("pet-settings-updated", (ev) => {
    const prevAlwaysCt = !!settings.alwaysClickThrough;
    settings = ev.payload;
    if (!settings.autoPatrol && activity === "patrol" && outingPhase === 0) {
      patrol.cancel();
      activity = "idle";
    }
    if (settings.edgeDockOuting === false && outingPhase > 0) {
      cancelDockOuting();
      if (activity === "patrol") {
        patrol.cancel();
        activity = "idle";
      }
    }
    if (!prevAlwaysCt && settings.alwaysClickThrough) {
      showBubble("已开启全程屏蔽鼠标，可从托盘图标恢复✦", 3600);
    }
    syncInteractionFlags();
  });

  await listen<string>("pet-preview-sprite", (ev) => {
    const sp = ev.payload;
    if (sp === "clear") {
      previewOverrideSprite = null;
      return;
    }
    if (bank.sprites.has(sp)) {
      patrol.cancel();
      throwEngine.cancel();
      previewOverrideSprite = sp;
      if (sp.startsWith("mini-")) form = "mini";
      else if (
        [
          "idle",
          "running",
          "running-left",
          "running-right",
          "waving",
          "dragging",
          "jumping",
          "review",
        ].includes(sp)
      ) {
        form = "full";
      }
      activity = "preview";
      syncInteractionFlags();
    }
  });

  await listen<ActionPayload>("pet-action", (ev) => {
    const { action, value } = ev.payload;
    switch (action) {
      case "morph": {
        const target: PetForm =
          value === "full" || value === "mini" ? value : form === "full" ? "mini" : "full";
        triggerMorph(target);
        break;
      }
      case "autoMorph": {
        startAutonomousMorph(value === "force");
        break;
      }
      case "badge": {
        const b = (value || "none") as BadgeType;
        if (b === "dizzy" && form === "full") {
          showBubble("飞行雪绒形态不参与眩晕，切小爱试试吧~", 2200);
          return;
        }
        manualBadge = b;
        if (b === "ready") playSfx("ready");
        else if (b === "needs_input") playSfx("needs_input");
        else if (b === "blocked") playSfx("blocked");
        else if (b === "dizzy") playSfx("poke");
        break;
      }
      case "patrol": {
        previewOverrideSprite = null;
        wakeFromSleep(true);
        cancelDockOuting();
        if (activity === "falling" || activity === "thrown") return;
        fallDazedLeftSec = 0;
        const mode = (value as MiniMoveMode) || settings.miniMoveMode;
        const launchPatrol = () => {
          if (dragging || renderer.morph.isActive() || activity === "falling" || activity === "thrown") {
            return;
          }
          const ok = patrol.startRandomPatrol(
            form,
            winX,
            winY,
            sys.winW,
            sys.winH,
            sys.workArea,
            sys.mouseX,
            sys.mouseY,
            mode,
            settings.scale,
            sys.scaleFactor || 1.0
          );
          if (ok) {
            activity = "patrol";
            facing = patrol.getDirection();
            if (form === "mini") {
              showBubble(
                patrol.getMiniStyle() === "skateboard" ? "滑板出击！呼呼~" : "水波纹音符跳♪",
                1800
              );
            }
          }
        };
        if (form === "full" && dockedEdge !== "none") {
          // 从边栏触发巡游时同样先滑出摆正身姿再起飞
          beginEdgeDeparture(launchPatrol);
        } else {
          undockFromEdge(false);
          launchPatrol();
        }
        break;
      }
      case "edgeDock": {
        if (form !== "full") {
          showBubble("先切回飞行雪绒再藏屏幕边边哦~", 2200);
          break;
        }
        previewOverrideSprite = null;
        wakeFromSleep(true);
        cancelDockOuting();
        if (value === "none" || value === "out") {
          undockFromEdge(true);
        } else {
          const edge: "left" | "right" = value === "left" ? "left" : "right";
          dockToEdge(edge, true, 750);
        }
        break;
      }
      case "dockOuting": {
        if (form !== "full") {
          showBubble("自动巡回是飞行雪绒形态的专属技能哦~", 2200);
          break;
        }
        previewOverrideSprite = null;
        wakeFromSleep(true);
        startDockOuting(true);
        break;
      }
      case "testFall": {
        markInteractiveWake();
        previewOverrideSprite = null;
        if (form !== "mini") {
          form = "mini";
          syncInteractionFlags();
        }
        const wa = sys.workArea;
        const dropRatio = value ? Math.max(0.1, Math.min(0.85, Number(value) || 0.19)) : 0.19;
        const dropH = Math.round((wa.bottom - wa.top) * dropRatio);
        const startY = Math.max(wa.top - 120, getFloorY() - dropH);
        moveWindowTo(winX, startY);
        const liftRatio = settings.miniLiftRatio ?? 0.25;
        if (liftRatio < 0.999 && dropH > (wa.bottom - wa.top) * liftRatio && !settings.formLock) {
          triggerMorph("full");
        } else {
          startMiniFall();
        }
        break;
      }
      case "testThrow": {
        if (settings.throwBounceEnabled === false) {
          showBubble("小爱弹射效果已关闭，开启后再抛射哦~", 2200);
          break;
        }
        markInteractiveWake();
        previewOverrideSprite = null;
        if (form !== "mini") {
          form = "mini";
          syncInteractionFlags();
        }
        const wa = sys.workArea;
        const sf = Math.max(0.75, sys.scaleFactor || 1.0);
        const midX = (wa.left + wa.right) * 0.5;
        // 往空间更大的一侧斜向大力抛出（或按 value "vx,vy" 自定义速度）
        let vx = (winX > midX ? -1280 : 1280) * sf;
        let vy = -1020 * sf;
        if (value && value.includes(",")) {
          const [sx, sy] = value.split(",").map(Number);
          if (Number.isFinite(sx) && Number.isFinite(sy)) {
            vx = sx;
            vy = sy;
          }
        }
        const startY = Math.max(wa.top, getFloorY() - Math.round(90 * sf));
        moveWindowTo(winX, startY);
        startMiniThrow(vx, vy);
        break;
      }
      case "sleep": {
        enterSleepRoutine();
        break;
      }
      case "idleRest": {
        const choice = value === "sleep" || value === "edge" ? value : undefined;
        enterIdleRestRoutine(choice);
        break;
      }
      case "wake": {
        wakeFromSleep(false);
        break;
      }
      case "typing": {
        markInteractiveWake();
        if (form !== "mini") {
          simulatedTypingMode = "none";
          simulatedTypingLeftSec = 0;
          break;
        }
        if (value === "dizzy") {
          simulatedTypingMode = "dizzy";
          simulatedTypingLeftSec = 2.6;
        } else if (value === "active") {
          simulatedTypingMode = "active";
          simulatedTypingLeftSec = 2.0;
        } else {
          simulatedTypingMode = "none";
          simulatedTypingLeftSec = 0;
        }
        break;
      }
    }
  });

  // ===== M2 Antigravity 生命周期 Hook 实时表情联动（纯观察，零假审批） =====
  interface AgentHookEvent {
    event: string;
    conversationId?: string;
    toolName?: string;
    error?: string;
    terminationReason?: string;
  }

  function describeToolAction(toolName: string): string {
    // 35% 概率直接插入调侃/开玩笑语录，让工作态更有陪伴感和活人感
    if (Math.random() < 0.35) {
      return pickRandomNoRepeat("work_tease", WORK_TEASE_LINES);
    }
    const t = toolName.toLowerCase();
    if (t.includes("command") || t.includes("terminal")) {
      return pickRandomNoRepeat("work_cmd", WORK_CMD_LINES);
    }
    if (t.includes("read") || t.includes("grep") || t.includes("find") || t.includes("list")) {
      return pickRandomNoRepeat("work_read", WORK_READ_LINES);
    }
    if (t.includes("edit") || t.includes("write")) {
      return pickRandomNoRepeat("work_edit", WORK_EDIT_LINES);
    }
    if (t.includes("browser") || t.includes("search_web")) {
      return pickRandomNoRepeat("work_web", WORK_WEB_LINES);
    }
    if (t.includes("subagent") || t.includes("workflow")) {
      return pickRandomNoRepeat("work_agent", WORK_AGENT_LINES);
    }
    return pickRandomNoRepeat("work_tease", WORK_TEASE_LINES);
  }

  // ===== 官方 ConversationService 对话级真态同步（1.5s 轮询，思考期全程 RUN_STATE_RUNNING 绝不闪烁退出） =====
  interface AgentWorkStateEvent {
    working: boolean;
    runningIds?: string[];
    finishedIds?: string[];
    source?: string;
  }

  function pruneRecentStoppedConvs(nowMs: number): void {
    for (const [k, ts] of recentStoppedConvMs) {
      if (nowMs - ts > 10000) recentStoppedConvMs.delete(k);
    }
  }

  /**
   * 统一任务完成通知（本体动作与右上角状态灯彻底解耦）：
   *  - 始终点亮右上角绿勾 ✓（保留 15s）并播提示；
   *  - 若仍有其他并发任务在跑（stillWorking=true），本体稳稳保持 running 工作形态不退出！
   *  - 仅当全部任务都结束（stillWorking=false）才退出 running 播庆祝跳。
   */
  function notifyTaskCompleted(stillWorking: boolean): void {
    agentBadge = "ready";
    agentBadgeLeftSec = AGENT_BADGE_HOLD_SEC;

    if (stillWorking) {
      triggerPetSpeech({
        eventName: "work_stop_partial_ok",
        localText: pickRandomNoRepeat("work_partial_ok", WORK_PARTIAL_STOP_OK_LINES),
        defaultEmotion: "开心",
        promptHint: "多任务并行中有一个任务已经先顺利完成了，但还有其他任务在跑，请提醒主人先验收这个并表示爱弥斯还在继续盯其余任务。",
        allowAi: true,
        allowVoice: true,
        fallbackSfx: "ready",
        durationMs: 3400,
      });
      lastWorkBubbleAt = performance.now();
      return;
    }

    patrol.cancel();
    pokeSprite = form === "full" ? "jumping" : "mini-ready";
    pokeLeftSec = 2.4;
    activity = "poke";
    triggerPetSpeech({
      eventName: "work_stop_ok",
      localText: pickRandomNoRepeat("work_stop_ok", WORK_STOP_OK_LINES),
      defaultEmotion: "开心",
      promptHint: "Antigravity 刚刚顺利干完主人的任务啦，请开心邀功或俏皮催主人来验收。",
      allowAi: true,
      allowVoice: true,
      fallbackSfx: "ready",
      durationMs: 3400,
    });
  }

  /**
   * 统一任务报错通知（中途工具报错 / 任务错误停止均保留右上角红 ✕ 满 15s）：
   *  - 若仍有其他并发任务在跑或仍处于本轮工作中，本体稳稳维持 running 工作形态，同时右上角红 ✕ 持续亮起！
   */
  function notifyTaskError(isStop: boolean, stillWorking: boolean): void {
    agentBadge = "blocked";
    agentBadgeLeftSec = AGENT_BADGE_HOLD_SEC;
    if (isStop && !stillWorking) {
      activity = "idle";
    }
    triggerPetSpeech({
      eventName: isStop ? "work_stop_error" : "work_tool_error",
      localText: isStop
        ? pickRandomNoRepeat("work_stop_err", WORK_STOP_ERR_LINES)
        : pickRandomNoRepeat("work_err", WORK_TOOL_ERROR_LINES),
      defaultEmotion: isStop ? "悲伤" : "无语",
      promptHint: isStop
        ? "刚刚那轮任务中途卡住停下来了，请用贴心安抚的口吻叫主人来看一下。"
        : "刚刚执行工具步骤时遇到了一点小报错，请用轻松安慰或俏皮吐槽的口吻提醒主人。",
      allowAi: true,
      allowVoice: true,
      fallbackSfx: "blocked",
      durationMs: 3400,
    });
    lastWorkBubbleAt = performance.now();
  }

  await listen<AgentWorkStateEvent>("pet-agent-work-state", (ev) => {
    const p = ev.payload;
    if (!p) return;
    const nowMs = performance.now();
    pruneRecentStoppedConvs(nowMs);

    const finishedList = p.finishedIds ?? [];
    const unnotifiedFinished = finishedList.filter(
      (id) => id && !recentStoppedConvMs.has(id)
    );

    if (p.working) {
      activeAgentConvs.clear();
      for (const id of p.runningIds ?? []) {
        if (id) activeAgentConvs.add(id);
      }
      if (activeAgentConvs.size === 0) {
        activeAgentConvs.add("__ls_running__");
      }
      agentWorking = true;
      cancelDockOuting();
      if (
        !dragging &&
        !renderer.morph.isActive() &&
        activity !== "thrown" &&
        activity !== "falling" &&
        activity !== "fall_dazed" &&
        activity !== "poke" &&
        activity !== "running"
      ) {
        wakeFromSleep(true);
        patrol.cancel();
        previewOverrideSprite = null;
        activity = "running";
        nextWorkChatterSec = 12.0 + Math.random() * 6.0;
      }
      // 并发多任务中某一条由 LS 检测到完成（即使未经过 Stop Hook），仍亮起右上角绿勾 ✓ 同时保持工作形态！
      if (unnotifiedFinished.length > 0 && p.source === "ls_poll") {
        for (const id of unnotifiedFinished) {
          recentStoppedConvMs.set(id, nowMs);
        }
        if (!dragging && !renderer.morph.isActive() && activity !== "thrown" && activity !== "falling") {
          notifyTaskCompleted(true);
        }
      }
    } else {
      // 给刚触发 Hook 的对话留 2.5s 宽限期，防止 LS 状态尚未刷新的瞬时竞态
      if (nowMs - lastAgentStartAt < 2500 && p.source === "ls_poll") {
        return;
      }
      activeAgentConvs.clear();
      agentWorking = false;
      if (unnotifiedFinished.length > 0 && p.source === "ls_poll") {
        for (const id of unnotifiedFinished) {
          recentStoppedConvMs.set(id, nowMs);
        }
        if (!dragging && !renderer.morph.isActive() && activity !== "thrown" && activity !== "falling") {
          notifyTaskCompleted(false);
        }
      } else if (activity === "running") {
        activity = "idle";
        patrol.resetCooldown(form);
      }
    }
  });

  await listen<AgentHookEvent>("pet-agent-hook", (ev) => {
    const p = ev.payload;
    if (!p || !p.event) return;

    const cid = (p.conversationId || "").trim() || "__default__";
    const busyMotion =
      dragging || renderer.morph.isActive() || activity === "thrown" || activity === "falling";
    const wasWorkingBefore = agentWorking;

    // 先更新对话级工作态集合（即使当下正在拖拽/变身也绝不漏记对话开始或结束）
    if (p.event === "SessionStart" || p.event === "PreToolUse" || p.event === "PostToolUse") {
      activeAgentConvs.add(cid);
      agentWorking = true;
      if (p.event === "SessionStart" || p.event === "PreToolUse") {
        lastAgentStartAt = performance.now();
      }
    } else if (p.event === "Stop") {
      recentStoppedConvMs.set(cid, performance.now());
      if (cid === "__default__") {
        activeAgentConvs.clear();
      } else {
        activeAgentConvs.delete(cid);
        activeAgentConvs.delete("__default__");
        activeAgentConvs.delete("__ls_running__");
      }
      if (activeAgentConvs.size === 0) {
        agentWorking = false;
      }
    }

    if (busyMotion) {
      return;
    }

    switch (p.event) {
      case "SessionStart": {
        wakeFromSleep(true);
        patrol.cancel();
        cancelDockOuting();
        // 绝不清除已在亮起的报错/完成/待输入右上角状态灯；也不粗暴打断已手动贴边的状态（气泡/灯会自动滑出探头）
        if (!wasWorkingBefore) {
          pokeSprite = form === "full" ? "waving" : "mini-wink";
          pokeLeftSec = 2.0;
          activity = "poke";
        } else {
          activity = "running";
        }
        triggerPetSpeech({
          eventName: "work_start",
          localText: pickRandomNoRepeat("work_start", WORK_SESSION_START_LINES),
          defaultEmotion: "开心",
          promptHint: "Antigravity 开始帮主人处理新任务了，请用充满元气或略带打趣的口吻说一句开工词。",
          allowAi: true,
          allowVoice: true,
          fallbackSfx: "none",
          durationMs: 2800,
        });
        break;
      }
      case "PreToolUse": {
        const wasRunning = activity === "running";
        wakeFromSleep(true);
        patrol.cancel();
        cancelDockOuting();
        previewOverrideSprite = null;
        activity = "running";
        // 右上角状态灯与本体工作形态解耦：PreToolUse 绝不清除当前亮着的 ready / blocked / needs_input 状态灯！
        const now = performance.now();
        // 并行连续调用多个工具时遵守上一句气泡的字数保护期，绝不刚弹出就被顶掉看不完
        const toolBubbleReady =
          !wasRunning ||
          !bubbleVisible ||
          (now >= lastBubbleProtectedUntilMs && now - lastWorkBubbleAt >= 3200);
        if (toolBubbleReady) {
          const hint = describeToolAction(p.toolName || "");
          showBubble(hint, 2800);
          lastWorkBubbleAt = now;
          nextWorkChatterSec = 14.0 + Math.random() * 6.0;
        }
        break;
      }
      case "PostToolUse": {
        // 工具结束进入模型思考阶段时绝不退出工作形态，仅在出错时亮起右上角红 ✕ 并提示
        if (p.error && p.error.trim().length > 0) {
          notifyTaskError(false, true);
        }
        break;
      }
      case "Stop": {
        // 即使仍有其他并发对话在跑（agentWorking === true），也绝不吞掉本任务的完成绿勾 ✓ 或报错红 ✕！
        if (p.error && p.error.trim().length > 0) {
          notifyTaskError(true, agentWorking);
        } else {
          notifyTaskCompleted(agentWorking);
        }
        break;
      }
    }
  });

  // ===== M3 后端同步字音到达事件（WAV 放音与文字气泡同一毫秒弹出；语音播放期间锁定新文本） =====
  await listen<SyncSpeechPayload>("pet-sync-speech", (ev) => {
    const p = ev.payload;
    if (!p || !p.text) return;

    // 若当前已有另一条语音正在播放且本事件不是新的真实放音，忽略覆盖
    if (isVoiceBusy() && !p.voiced) {
      return;
    }

    if (p.voiced && p.voiceDurationMs > 0) {
      voiceSpeakingUntilMs = performance.now() + p.voiceDurationMs;
    }

    if (p.isAgentReact) {
      markInteractiveWake();
      wakeFromSleep(true);
      const emo = p.emotion || "默认";
      const reqBadge = (p.badge || "none") as BadgeType;
      if (reqBadge !== "none") {
        if (!(reqBadge === "dizzy" && form === "full")) {
          agentBadge = reqBadge;
          agentBadgeLeftSec = AGENT_BADGE_HOLD_SEC;
        }
      }

      if (!dragging && !renderer.morph.isActive() && activity !== "thrown" && activity !== "falling") {
        patrol.cancel();
        const reqAnim = p.animation && p.animation !== "auto" ? p.animation : "";
        if (reqAnim && bank.sprites.has(reqAnim)) {
          pokeSprite = reqAnim;
        } else if (form === "full") {
          pokeSprite =
            emo === "开心" || emo === "搞怪"
              ? "jumping"
              : emo === "愤怒" || emo === "无语"
                ? "review"
                : "waving";
        } else {
          pokeSprite =
            emo === "开心"
              ? "mini-ready"
              : emo === "愤怒" || emo === "悲伤"
                ? "mini-alert"
                : emo === "无语"
                  ? "mini-working"
                  : "mini-wink";
        }
        pokeLeftSec = 2.6;
        activity = "poke";
      }
    }

    showBubble(p.text, p.durationMs || 3200, true, p.voiced ? p.voiceDurationMs || 0 : 0);
  });

  // ===== M2 兼容监听（兜底） =====
  interface AgentReactEvent {
    emotion: string;
    text: string;
    animation?: string;
    badge?: string;
    speak?: boolean;
  }

  await listen<AgentReactEvent>("pet-agent-react", (ev) => {
    const p = ev.payload;
    if (!p || !p.text || isVoiceBusy()) return;
    markInteractiveWake();
    wakeFromSleep(true);

    const emo = p.emotion || "默认";
    const reqBadge = (p.badge || "none") as BadgeType;
    if (reqBadge !== "none") {
      if (!(reqBadge === "dizzy" && form === "full")) {
        agentBadge = reqBadge;
        agentBadgeLeftSec = 7.0;
      }
    }

    if (!dragging && !renderer.morph.isActive() && activity !== "thrown" && activity !== "falling") {
      patrol.cancel();
      const reqAnim = p.animation && p.animation !== "auto" ? p.animation : "";
      if (reqAnim && bank.sprites.has(reqAnim)) {
        pokeSprite = reqAnim;
      } else if (form === "full") {
        pokeSprite =
          emo === "开心" || emo === "搞怪"
            ? "jumping"
            : emo === "愤怒" || emo === "无语"
              ? "review"
              : "waving";
      } else {
        pokeSprite =
          emo === "开心"
            ? "mini-ready"
            : emo === "愤怒" || emo === "悲伤"
              ? "mini-alert"
              : emo === "无语"
                ? "mini-working"
                : "mini-wink";
      }
      pokeLeftSec = 2.6;
      activity = "poke";
    }

    if (p.speak !== false) {
      if (reqBadge === "ready" || emo === "开心") playSfx("ready");
      else if (reqBadge === "blocked" || emo === "愤怒") playSfx("blocked");
      else if (reqBadge === "needs_input") playSfx("needs_input");
      else playSfx("poke");
    }

    showBubble(p.text, 3600);
  });

  // ===== 运行中热切 DPI / 跨不同缩放比副屏自适配 =====
  await listen<number>("pet-dpi-changed", (ev) => {
    const nextSf = Number(ev.payload);
    if (Number.isFinite(nextSf) && nextSf > 0.5) {
      sys = { ...sys, scaleFactor: nextSf };
    }
    renderer.syncCanvasSize();
    updateBubbleAnchor();
  });

  // ===== M2 原生文件拖放悬停视觉提醒（仅 Agent 联动版启用） =====
  const edition = await invoke<string>("get_edition").catch(
    () => (import.meta.env.VITE_EDITION as string | undefined) || "agent"
  );
  if (edition !== "pure") {
    await listen<boolean>("pet-drag-drop-hover", (ev) => {
      if (ev.payload) {
        showBubble("松手就能把文件交给爱弥斯派活哦✦", 2000);
      }
    });
  }

  // 仅在桌面显示模式下，全屏游戏/应用期间自动隐藏窗口并彻底停掉前端 rAF 与定时 IPC（0% CPU/GPU 干扰）
  let hiddenForFullscreen = false;
  let rafId = 0;

  // ===== 定时拉取 Rust 16ms 系统快照 =====
  window.setInterval(() => {
    if (hiddenForFullscreen) return;
    void invoke<SystemSnapshot>("get_system_snapshot")
      .then((snap) => {
        sys = snap;
        if (
          !dragging &&
          !patrol.isMoving() &&
          edgeSlideTargetX === null &&
          dockedEdge === "none" &&
          activity !== "falling" &&
          activity !== "thrown"
        ) {
          winX = snap.winX;
          winY = snap.winY;
          lastSentWinX = Math.round(snap.winX);
          lastSentWinY = Math.round(snap.winY);
        }
      })
      .catch(() => {});
  }, 100);

  const pushMetrics = () => {
    if (hiddenForFullscreen) return;
    void invoke("report_runtime_state", {
      loadedSets: bank.sprites.size,
      loadedFrames: bank.loadedFrames,
      failedFrames: bank.failedFrames,
      activeSprite: renderer.getActiveSpriteName(),
      form,
      activity,
      badge,
      morphing: renderer.morph.isActive(),
      fps: renderer.getFps(),
    }).catch(() => {});
  };

  window.setInterval(pushMetrics, 350);

  // ===== 主 60FPS 动画与物理状态机循环 =====
  let lastTs = performance.now();
  const frameLoop = (now: number) => {
    rafId = 0;
    if (hiddenForFullscreen) {
      return;
    }
    const dtMs = Math.min(50, Math.max(1, now - lastTs));
    const dtSec = dtMs / 1000;
    lastTs = now;

    // 1. 拖拽物理倾角 + 原版贴边藏半身 ±14° 歪头探头回正
    const dtScale = dtSec / 0.016;
    const lerp = 1 - Math.pow(1 - 0.3, dtScale);
    const restAngle =
      !dragging && form === "full" && dockedEdge !== "none" && !edgePeekOut
        ? dockedEdge === "right"
          ? -14.0
          : 14.0
        : 0.0;
    if (dragging) {
      const dangle = Math.sin(now / 140) * 3.0;
      dragCurrentAngle += (dragTargetAngle + dangle - dragCurrentAngle) * lerp;
      dragTargetAngle *= Math.pow(0.8, dtScale);
      dragStretch += (0.06 - dragStretch) * lerp;
    } else {
      dragCurrentAngle += (restAngle - dragCurrentAngle) * lerp;
      if (Math.abs(dragCurrentAngle - restAngle) < 0.08) dragCurrentAngle = restAngle;
      dragStretch += (0 - dragStretch) * lerp;
      if (Math.abs(dragStretch) < 0.002) dragStretch = 0;
    }

    // 2. 点击弹跳
    let bounceOffsetY = 0;
    if (bounceSec >= 0) {
      bounceSec += dtSec;
      if (bounceSec >= 0.34) {
        bounceSec = -1;
      } else {
        bounceOffsetY = -Math.sin((bounceSec / 0.34) * Math.PI) * 12 * settings.scale;
      }
    }

    // 3. 推进落地水波纹水花特效
    if (landingSplashSec >= 0) {
      landingSplashSec += dtSec;
      if (landingSplashSec >= LANDING_SPLASH_DURATION_SEC) {
        landingSplashSec = -1;
      }
    }

    // 4. 推进 Q 弹抛射物理 + 二阶果冻弹簧（即使停稳后也继续让弹簧柔顺回弹收尾！）
    if (activity === "thrown" && !dragging) {
      const res = throwEngine.step(
        dtSec,
        winX,
        winY,
        sys.winW,
        sys.winH,
        sys.workArea,
        sys.scaleFactor || 1.0,
        settings.scale
      );
      moveWindowTo(res.nextX, res.nextY);

      if (res.hitWall !== "none") {
        const box = renderer.getSpriteBox(settings.scale);
        throwEngine.spawnImpactSparks(
          res.hitWall,
          box.spriteX,
          box.spriteY,
          box.drawW,
          box.drawH,
          box.effScale
        );
      }
      if (res.hitFloorBounce) {
        landingSplashSec = 0;
      }
      if (res.bounceSfx !== "none") {
        playSfx(res.bounceSfx);
      }
      if (res.stopped) {
        onMiniThrowStopped(res.bounceCount);
      }
    } else {
      throwEngine.jelly.update(dtSec);
      throwEngine.updateSparks(dtSec);
    }

    // 5. 小爱垂直重力下坠推进（重力按 DPI 缩放因子归一，高分屏视觉坠落速度一致）
    if (activity === "falling" && !dragging) {
      const floorY = getFloorY();
      const sf = Math.max(0.75, sys.scaleFactor || 1.0);
      fallVy += FALL_GRAVITY_PX_S2 * sf * dtSec;
      const nextY = winY + fallVy * dtSec;
      if (nextY >= floorY) {
        onMiniFallLanded();
      } else {
        moveWindowTo(winX, nextY);
      }
    }

    if (fallDazedLeftSec > 0) {
      fallDazedLeftSec -= dtSec;
      if (fallDazedLeftSec <= 0 && activity === "fall_dazed") {
        fallDazedLeftSec = 0;
        activity = "idle";
        patrol.resetCooldown("mini");
      }
    }

    // 6. 戳一戳动作 & 对话级持续工作态维持（绝不因思考阶段中途退出，仅随对话结束退出）
    if (pokeLeftSec > 0) {
      pokeLeftSec -= dtSec;
      if (pokeLeftSec <= 0 && activity === "poke") {
        pokeLeftSec = 0;
        activity = agentWorking ? "running" : "idle";
        if (outingPhase === 3 && !agentWorking) {
          onOutingWaveFinished();
        }
      }
    }
    if (agentWorking) {
      if (
        activity === "idle" &&
        !dragging &&
        !renderer.morph.isActive() &&
        !patrol.isMoving()
      ) {
        activity = "running";
      }
      if (activity === "running" && !bubbleVisible && !dragging && !isVoiceBusy()) {
        // 持续干活/长思考期间每隔 14~20s 偶发一句轻松调侃
        nextWorkChatterSec -= dtSec;
        if (nextWorkChatterSec <= 0) {
          showBubble(pickRandomNoRepeat("work_tease", WORK_TEASE_LINES), 3000);
          lastWorkBubbleAt = performance.now();
          nextWorkChatterSec = 14.0 + Math.random() * 6.0;
        }
      }
    } else if (activity === "running") {
      activity = "idle";
      patrol.resetCooldown(form);
    }
    if (agentBadgeLeftSec > 0) {
      agentBadgeLeftSec -= dtSec;
      if (agentBadgeLeftSec <= 0) {
        agentBadgeLeftSec = 0;
        agentBadge = "none";
      }
    }

    // 7. 模拟打字计时器衰减
    if (simulatedTypingLeftSec > 0) {
      simulatedTypingLeftSec -= dtSec;
      if (simulatedTypingLeftSec <= 0) {
        simulatedTypingLeftSec = 0;
        simulatedTypingMode = "none";
      }
    }

    // 8. 仅小爱形态参与打字与眩晕模式（飞行雪绒绝不参与！）
    const effectiveTyping =
      simulatedTypingMode !== "none" ? simulatedTypingMode : sys.typingLevel;

    if (
      settings.keyInteract &&
      form === "mini" &&
      !dragging &&
      !renderer.morph.isActive() &&
      activity !== "sleeping" &&
      activity !== "falling" &&
      activity !== "thrown" &&
      activity !== "fall_dazed" &&
      activity !== "preview"
    ) {
      if (effectiveTyping === "dizzy") {
        patrol.cancel();
        dizzyLeftSec = 2.6;
        typingHoldSec = 0;
        if (activity !== "dizzy") {
          activity = "dizzy";
          triggerPetSpeech({
            eventName: "typing_dizzy",
            localText: "手速太快啦，小爱都在转圈圈！",
            defaultEmotion: "无语",
            promptHint: "主人敲键盘手速快到飞起，把任务栏上的小爱震得眼冒金星头晕转圈，请俏皮吐槽一句。",
            allowAi: true,
            allowVoice: true,
            fallbackSfx: "poke",
            durationMs: 2600,
          });
        }
      } else if (effectiveTyping === "active" && dizzyLeftSec <= 0) {
        patrol.cancel();
        typingHoldSec = 0.85;
        activity = "typing";
      }
    } else if (form === "full") {
      dizzyLeftSec = 0;
      typingHoldSec = 0;
      if (activity === "typing" || activity === "dizzy") {
        activity = "idle";
      }
    }

    if (dizzyLeftSec > 0) {
      dizzyLeftSec -= dtSec;
      if (dizzyLeftSec <= 0 && activity === "dizzy") {
        dizzyLeftSec = 0;
        activity = "idle";
      }
    }
    if (typingHoldSec > 0) {
      typingHoldSec -= dtSec;
      if (typingHoldSec <= 0 && activity === "typing") {
        typingHoldSec = 0;
        activity = "idle";
      }
    }

    // 9. 方案 C：相对空闲满 autoSleepMin 分钟双路径休息（50% 变小爱任务栏睡觉 / 50% 变飞行雪绒躲随机屏幕边缘）
    const userMovedInput = sys.idleSecs + 0.5 < lastObservedIdleSec;
    lastObservedIdleSec = sys.idleSecs;
    if (userMovedInput || sys.idleSecs < sleepIdleBaselineSec) {
      sleepIdleBaselineSec = 0;
    }
    const effectiveIdleSecs = Math.max(0, sys.idleSecs - sleepIdleBaselineSec);

    if (activity === "sleeping" && userMovedInput) {
      wakeFromSleep(false);
    } else if (
      activity === "idle" &&
      !dragging &&
      !agentWorking &&
      !renderer.morph.isActive() &&
      dockedEdge === "none" &&
      outingPhase === 0 &&
      edgeDepartCallback === null &&
      pendingDockDelayEdge === "none" &&
      effectiveIdleSecs >= settings.autoSleepMin * 60
    ) {
      enterIdleRestRoutine();
    }

    // 10. 巡游 & 方案 C 飞底入睡 & 方案 D 主动飞底变身推进
    if (
      (activity === "patrol" ||
        activity === "sleep_approach" ||
        activity === "auto_morph_approach") &&
      patrol.isMoving()
    ) {
      const stepRes = patrol.step(
        dtSec,
        winX,
        winY,
        sys.winW,
        sys.winH,
        sys.workArea,
        sys.mouseX,
        sys.mouseY,
        settings.scale,
        sys.scaleFactor || 1.0
      );
      moveWindowTo(stepRes.nextX, stepRes.nextY);
      facing = stepRes.dir;

      if (stepRes.arrived) {
        if (activity === "sleep_approach") {
          moveWindowTo(winX, getFloorY());
          triggerMorph("mini", {
            silent: true,
            afterComplete: () => {
              activity = "sleeping";
              showBubble("主人不在，小爱先趴在任务栏眯一会儿…Zzz", 2600);
            },
          });
        } else if (activity === "auto_morph_approach") {
          activity = "idle";
          moveWindowTo(winX, getFloorY());
          triggerMorph("mini", {
            silent: true,
            afterComplete: () => {
              triggerPetSpeech({
                eventName: "auto_morph_mini",
                localText: pickRandomNoRepeat("auto_morph_mini", AUTO_MORPH_TO_MINI_LINES),
                defaultEmotion: "开心",
                promptHint: "飞行雪绒主动飞落任务栏变回Q版小爱歇歇脚，请轻松可爱地说一句。",
                allowAi: true,
                allowVoice: true,
                fallbackSfx: "none",
                durationMs: 3200,
              });
            },
          });
        } else {
          const arrivedDock = patrol.getPendingDockEdge();
          patrol.clearPendingDockEdge();
          activity = "idle";
          if (outingPhase === 2 || outingPhase === 4) {
            onOutingWalkArrived(stepRes.reason);
          } else if (form === "full" && arrivedDock !== "none" && !agentWorking) {
            const wasIdleRest = pendingIdleEdgeRest;
            pendingIdleEdgeRest = false;
            scheduleSmoothDockTuckIn(
              arrivedDock,
              wasIdleRest,
              750,
              wasIdleRest ? IDLE_EDGE_REST_LINES : null
            );
          } else {
            pendingIdleEdgeRest = false;
            void invoke("save_last_position", {
              x: Math.round(winX),
              y: Math.round(winY),
              form,
            }).catch(() => {});
          }
        }
      }
    } else if (
      activity === "idle" &&
      !dragging &&
      !renderer.morph.isActive()
    ) {
      // 飞抵屏幕边缘后的短暂摆正停顿（0.18s），再丝滑缩入藏半身并歪头 ±14°
      if (pendingDockDelayEdge !== "none") {
        pendingDockDelaySec -= dtSec;
        if (pendingDockDelaySec <= 0) {
          const edge = pendingDockDelayEdge;
          const ann = pendingDockDelayAnnounce;
          const ign = pendingDockDelayIgnoreMs;
          const lines = pendingDockDelayLines;
          clearPendingDockDelay();
          if (form === "full" && !agentWorking) {
            dockToEdge(edge, ann, ign, lines);
          }
        }
      } else if (form === "full" && (dockedEdge !== "none" || outingPhase > 0)) {
        // 若飞行雪绒正藏在左右边栏或处于原版 4 阶段自动巡回流程中，由 updateDockOuting 接管推进
        updateDockOuting(dtSec);
      } else if (settings.autoPatrol && !isUserAwayQuietMode()) {
        // 无人操作安静保护：仅主人正常使用电脑时才进行自动巡游与低频自主变身彩蛋
        // 方案 D 自主低频变身彩蛋：飞行雪绒先飞任务栏再变小爱；小爱原地变飞行雪绒再升空
        if (!settings.formLock && settings.autonomousMorphEgg !== false) {
          eggCheckAccSec += dtSec;
          if (eggCheckAccSec >= 180) {
            eggCheckAccSec = 0;
            if (Math.random() < 0.12) {
              startAutonomousMorph(false);
            }
          }
        }

        if (patrol.tickCooldown(dtSec)) {
          let started = false;
          // 飞行雪绒在屏内自由待机时，有 22% 概率飞往左右边栏贴边藏半身歇脚（严格避鼠 3 身位）
          if (form === "full" && Math.random() < 0.22) {
            const m = getEdgeMetrics();
            started = patrol.startFlyToEdgeDock(
              winX,
              winY,
              sys.winW,
              sys.winH,
              sys.workArea,
              sys.mouseX,
              sys.mouseY,
              m.peekLeftX,
              m.peekRightX,
              settings.scale,
              sys.scaleFactor || 1.0,
              false
            );
          }
          if (!started) {
            started = patrol.startRandomPatrol(
              form,
              winX,
              winY,
              sys.winW,
              sys.winH,
              sys.workArea,
              sys.mouseX,
              sys.mouseY,
              "auto",
              settings.scale,
              sys.scaleFactor || 1.0
            );
          }
          if (started) {
            activity = "patrol";
            facing = patrol.getDirection();
          }
        }
      }
    }

    // 10.5 飞行雪绒左右边栏藏半身：仅鼠标悬停或离开边缘前摆正阶段才滑出；弹窗文字/状态灯绝不强行钻出（气泡自动屏内避让）
    if (
      form !== "full" &&
      (dockedEdge !== "none" ||
        edgeSlideTargetX !== null ||
        outingPhase > 0 ||
        edgeDepartCallback !== null ||
        pendingDockDelayEdge !== "none")
    ) {
      cancelDockOuting();
      undockFromEdge(false);
    }
    if (
      form === "full" &&
      dockedEdge !== "none" &&
      !dragging &&
      !patrol.isMoving() &&
      !renderer.morph.isActive()
    ) {
      const m = getEdgeMetrics();
      const nowMs = performance.now();
      const cursorInZone = isMouseOverDockedBody();
      if (requireHoverExitBeforePeek && !cursorInZone && nowMs >= dockIgnoreHoverUntilMs) {
        requireHoverExitBeforePeek = false;
      }
      const hoverAllowed = nowMs >= dockIgnoreHoverUntilMs && !requireHoverExitBeforePeek;
      const departing = edgeDepartCallback !== null;
      // 严守主人偏好：弹窗文字期间保持藏边歪头不动，仅调整文本框位置；仅在鼠标悬停或准备离边起飞时滑出摆正
      const activeHover = departing || (hoverAllowed && cursorInZone);
      if (activeHover) {
        edgePeekOut = true;
        edgeHoverLastSeenMs = nowMs;
        facing = dockedEdge === "left" ? 1 : -1;
      } else if (edgePeekOut && nowMs - edgeHoverLastSeenMs > 260) {
        edgePeekOut = false;
      }
      edgeSlideTargetX = edgePeekOut
        ? dockedEdge === "left"
          ? m.peekLeftX
          : m.peekRightX
        : dockedEdge === "left"
          ? m.dockLeftX
          : m.dockRightX;

      // 推进「先滑出完整露身 + 摆正身姿回 0° -> 微顿 0.14s -> 起飞」过渡
      if (departing) {
        const peekTargetX = dockedEdge === "left" ? m.peekLeftX : m.peekRightX;
        edgeDepartElapsedSec += dtSec;
        const aligned =
          Math.abs(winX - peekTargetX) <= 2.5 && Math.abs(dragCurrentAngle) <= 1.5;
        if (aligned || edgeDepartElapsedSec >= 0.78) {
          edgeDepartHoldSec += dtSec;
          if (edgeDepartHoldSec >= 0.14) {
            const cb = edgeDepartCallback;
            cancelEdgeDeparture();
            dockedEdge = "none";
            edgePeekOut = false;
            edgeSlideTargetX = null;
            requireHoverExitBeforePeek = false;
            updateBubbleAnchor();
            cb?.();
          }
        }
      }
    } else if (edgeDepartCallback !== null) {
      cancelEdgeDeparture();
    }
    if (edgeSlideTargetX !== null && !dragging && !patrol.isMoving()) {
      const diffX = edgeSlideTargetX - winX;
      if (Math.abs(diffX) <= 0.9) {
        moveWindowTo(edgeSlideTargetX, winY, dockedEdge !== "none");
        if (dockedEdge === "none") {
          edgeSlideTargetX = null;
        }
      } else {
        // 对标原版 0.25 阻尼系数按真实帧率 dtScale 归一化，丝滑探头与缩回
        const dockLerp = 1 - Math.pow(1 - 0.25, dtScale);
        moveWindowTo(winX + diffX * dockLerp, winY, true);
      }
    }

    // 11. 确定动态徽章（飞行雪绒绝不渲染 dizzy）
    const effectiveManualOrAgentBadge: BadgeType =
      manualBadge !== "none" ? manualBadge : agentBadge;
    const activeBadge: BadgeType =
      form === "mini" && activity === "dizzy"
        ? "dizzy"
        : form === "full" && effectiveManualOrAgentBadge === "dizzy"
          ? "none"
          : effectiveManualOrAgentBadge;
    badge = activeBadge;

    // 12. 渲染 60FPS 透明帧
    const jelly = throwEngine.jelly.getScale();
    renderer.renderFrame(dtMs, {
      spriteName: resolveSpriteName(),
      form,
      scale: settings.scale,
      opacity: settings.opacity,
      badge: activeBadge,
      badgeOnLeft: form === "full" && dockedEdge === "right" && !edgePeekOut,
      isRunningDataStream: activity === "running",
      isSleeping: activity === "sleeping",
      dragAngleDeg: dragCurrentAngle,
      dragStretch,
      bounceOffsetY,
      landingSplashSec,
      spinAngleDeg: activity === "thrown" ? throwEngine.getAngleDeg() : 0,
      jellyScaleX: jelly.scaleX,
      jellyScaleY: jelly.scaleY,
      drawExtraFront:
        throwEngine.sparks.length > 0 ? (ctx) => throwEngine.drawSparks(ctx) : undefined,
    });

    rafId = requestAnimationFrame(frameLoop);
  };

  const ensureFrameLoop = () => {
    if (!hiddenForFullscreen && rafId === 0) {
      lastTs = performance.now();
      rafId = requestAnimationFrame(frameLoop);
    }
  };

  await listen<boolean>("pet-fullscreen-hidden", (ev) => {
    hiddenForFullscreen = !!ev.payload;
    if (hiddenForFullscreen) {
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    } else {
      ensureFrameLoop();
      pushMetrics();
    }
  });

  syncInteractionFlags();
  pushMetrics();
  showBubble(
    form === "full"
      ? "飞行雪绒上线✦ 双击变身，右键设置"
      : "小爱上线✦ 试试拎起我往旁边一甩~",
    3200
  );
  ensureFrameLoop();
}

void bootstrap();
