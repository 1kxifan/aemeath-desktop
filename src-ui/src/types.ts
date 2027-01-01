export type PetForm = "full" | "mini"; // full = 飞行雪绒（爱弥斯电子幽灵形态）, mini = 小爱（地面形态）
export type MiniMoveMode = "auto" | "skateboard" | "hop";
export type BadgeType =
  | "none"
  | "ready"
  | "update"
  | "background"
  | "needs_input"
  | "blocked"
  | "dizzy";

export type PetActivity =
  | "idle"
  | "patrol"
  | "dragging"
  | "thrown"
  | "falling"
  | "fall_dazed"
  | "poke"
  | "sleep_approach"
  | "auto_morph_approach"
  | "sleeping"
  | "typing"
  | "dizzy"
  | "running"
  | "preview";

export interface DispatchModelOption {
  label: string;
  modelId: string;
}

export interface PetSettings {
  scale: number;
  opacity: number;
  topmost: boolean;
  formLock: boolean;
  autoPatrol: boolean;
  /** 飞行雪绒躲在屏幕左右侧边栏时，是否启用定时自动出门巡游（默认开） */
  edgeDockOuting?: boolean;
  miniMoveMode: MiniMoveMode;
  miniLiftRatio: number;
  throwBounceEnabled: boolean;
  autoSleepMin: number;
  autonomousMorphEgg: boolean;
  keyInteract: boolean;
  soundEnabled: boolean;
  /** M3: 爱弥斯 GPT-SoVITS 实时语音总开关 */
  voiceEnabled?: boolean;
  /** M3: 语音触发基础概率（0.0 ~ 1.0，默认 0.45，配合 15s 滑窗衰减） */
  voiceProb?: number;
  /** M3: 深夜静默时段开关（默认 23:30 ~ 07:30） */
  quietHoursEnabled?: boolean;
  quietStart?: string;
  quietEnd?: string;
  /** M3: 互动反馈调用 DeepSeek 非思考 AI 的比例（默认 0.30 即 70% 本地 + 30% AI） */
  aiReplyProb?: number;
  autoStart: boolean;
  uiTheme?: "light" | "dark";
  /** 仅在桌面显示：取消置顶贴底，且全屏游戏/应用时自动隐藏主窗以防干扰或影响插帧 */
  desktopOnly?: boolean;
  /** 全屏应用/游戏时自动屏蔽鼠标（防止游戏误触） */
  fullscreenClickThrough?: boolean;
  /** 全程屏蔽鼠标（纯观赏防误触，可从托盘或反重力控制台恢复） */
  alwaysClickThrough?: boolean;
  /** 悬浮派活窗默认模型（空字符串表示跟随 Antigravity 官方默认） */
  dispatchDefaultModel?: string;
  /** 悬浮派活窗可配置模型列表 */
  dispatchModels?: DispatchModelOption[];
  lastForm: PetForm;
  lastX: number | null;
  lastY: number | null;
}

export interface WorkArea {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface SystemSnapshot {
  mouseX: number;
  mouseY: number;
  idleSecs: number;
  keys1_2s: number;
  keys1s: number;
  typingLevel: "none" | "active" | "dizzy";
  isFullscreen: boolean;
  anyFullscreen?: boolean;
  foregroundApp: string;
  workArea: WorkArea;
  cursorIgnored: boolean;
  winX: number;
  winY: number;
  winW: number;
  winH: number;
  scaleFactor: number;
}

export interface RuntimeMetricsSnapshot {
  loadedSets: number;
  loadedFrames: number;
  failedFrames: number;
  activeSprite: string;
  form: PetForm;
  activity: PetActivity;
  badge: BadgeType;
  morphing: boolean;
  fps: number;
  uiReady: boolean;
}

export interface ActionPayload {
  action: string;
  value?: string | null;
}

export interface DragTickPayload {
  x: number;
  y: number;
  vx: number;
}

export interface DragEndedPayload {
  x: number;
  y: number;
  releaseVx: number;
  releaseVy: number;
  workArea: WorkArea;
}

export interface SyncSpeechPayload {
  text: string;
  emotion: string;
  durationMs: number;
  source: "local" | "deepseek" | "mcp";
  voiced: boolean;
  voiceDurationMs: number;
  animation?: string | null;
  badge?: string | null;
  isAgentReact: boolean;
}

export interface PublicAiTtsConfig {
  llmEnabled: boolean;
  llmApiBase: string;
  llmModel: string;
  hasApiKey: boolean;
  apiKeyHint: string;
  disableThinking: boolean;
  ttsEnabled: boolean;
  ttsBaseUrl: string;
  hasDefaultVoiceRef: boolean;
  secretsPathDisplay: string;
}

export interface SaveAiTtsConfigRequest {
  llmEnabled: boolean;
  llmApiBase: string;
  llmModel: string;
  apiKey: string;
  disableThinking: boolean;
  ttsEnabled: boolean;
  ttsBaseUrl: string;
}
