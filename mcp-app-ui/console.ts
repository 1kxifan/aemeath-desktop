import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

interface PetMetrics {
  form: "full" | "mini";
  activity: string;
  badge: string;
  fps: number;
  loadedSets: number;
  loadedFrames: number;
  activeSprite: string;
  morphing: boolean;
}

interface PetSettings {
  scale: number;
  formLock: boolean;
  autoPatrol: boolean;
  edgeDockOuting?: boolean;
  miniLiftRatio: number;
  throwBounceEnabled: boolean;
  soundEnabled: boolean;
  voiceEnabled?: boolean;
  voiceProb?: number;
  quietHoursEnabled?: boolean;
  aiReplyProb?: number;
  autoStart: boolean;
  uiTheme?: "light" | "dark";
  desktopOnly?: boolean;
  fullscreenClickThrough?: boolean;
  alwaysClickThrough?: boolean;
}

interface ConsoleState {
  petOnline: boolean;
  petError?: string;
  onlineMode: string;
  metrics: PetMetrics | null;
  settings: PetSettings | null;
  timestamp?: string;
}

interface ToolCallOutcome<T> {
  data: T | null;
  error: string | null;
}

const PET_LOOPBACK_BASE = "http://127.0.0.1:47921";
const app = new App({ name: "Aemeath Desktop Console", version: "1.0.4" }, {});

let state: ConsoleState = {
  petOnline: false,
  petError: "",
  onlineMode: "offline",
  metrics: null,
  settings: null,
};
let toastTimer = 0;
let preferDirectLoopback = false;
let userPickedTheme = false;

function $(id: string): HTMLElement {
  return document.getElementById(id) as HTMLElement;
}

function scaleLabel(scale: number): string {
  if (scale <= 0.85) return "轻波级";
  if (scale <= 1.1) return "巨浪级";
  if (scale <= 1.35) return "怒涛级";
  return "海啸级";
}

function liftLabel(ratio: number): string {
  if (ratio >= 0.95) return "禁转化";
  if (ratio >= 0.65) return "3/4";
  if (ratio >= 0.4) return "1/2";
  return "1/4";
}

function applyConsoleTheme(theme?: string): void {
  const mode = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = mode;
}

let consoleActiveVT: { skipTransition?: () => void } | null = null;
let consoleVTSeq = 0;

function toggleConsoleThemeWithRipple(btn: HTMLElement): void {
  const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  userPickedTheme = true;
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => {
      ready: Promise<void>;
      finished: Promise<void>;
      skipTransition?: () => void;
    };
  };
  const run = () => {
    if (!doc.startViewTransition) {
      applyConsoleTheme(next);
      return;
    }
    const r = btn.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const maxR =
      Math.hypot(Math.max(cx, window.innerWidth - cx), Math.max(cy, window.innerHeight - cy)) * 1.12 + 16;
    const goingDark = next === "dark";
    const seq = ++consoleVTSeq;
    document.documentElement.classList.toggle("vt-to-dark", goingDark);
    document.documentElement.classList.toggle("vt-to-light", !goingDark);
    try {
      const vt = doc.startViewTransition(() => applyConsoleTheme(next));
      consoleActiveVT = vt;
      vt.ready
        .then(() => {
          if (seq !== consoleVTSeq) return;
          const frames = [`circle(0px at ${cx}px ${cy}px)`, `circle(${maxR}px at ${cx}px ${cy}px)`];
          document.documentElement.animate(
            { clipPath: goingDark ? [...frames].reverse() : frames },
            {
              duration: goingDark ? 340 : 360,
              easing: "cubic-bezier(0.4, 0, 0.2, 1)",
              pseudoElement: goingDark ? "::view-transition-old(root)" : "::view-transition-new(root)",
              fill: "forwards",
            }
          );
        })
        .catch(() => {});
      vt.finished
        .finally(() => {
          if (seq === consoleVTSeq) {
            consoleActiveVT = null;
            document.documentElement.classList.remove("vt-to-dark", "vt-to-light");
          }
        })
        .catch(() => {});
    } catch {
      document.documentElement.classList.remove("vt-to-dark", "vt-to-light");
      applyConsoleTheme(next);
    }
  };
  if (consoleActiveVT) {
    try {
      consoleActiveVT.skipTransition?.();
    } catch {
      // ignore
    }
    consoleActiveVT = null;
    requestAnimationFrame(run);
    return;
  }
  run();
}

function showToast(msg: string, isErr = false): void {
  const el = $("toast");
  el.textContent = msg;
  el.className = `toast show ${isErr ? "err" : "ok"}`;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.className = "toast";
  }, isErr ? 4200 : 2400);
}

function activityLabel(act: string): string {
  const map: Record<string, string> = {
    idle: "待机",
    patrol: "避鼠巡游",
    dragging: "拖拽中",
    thrown: "Q 弹抛射",
    falling: "下落中",
    fall_dazed: "问号晕乎",
    poke: "开心互动",
    sleep_approach: "准备入睡",
    auto_morph_approach: "飞往任务栏",
    sleeping: "打盹中 Zzz",
    typing: "陪打字哒哒",
    dizzy: "手速眩晕",
    running: "干活中",
  };
  return map[act] || act || "待机";
}

function parseToolOutcome<T>(res: unknown): ToolCallOutcome<T> {
  if (!res || typeof res !== "object") {
    return { data: null, error: "MCP 返回空结果" };
  }
  const obj = res as {
    isError?: boolean;
    structuredContent?: T;
    content?: Array<{ type?: string; text?: string }>;
  };
  const firstText = obj.content?.find((c) => typeof c?.text === "string")?.text || "";
  if (obj.isError) {
    return { data: null, error: firstText || "MCP 工具返回 isError" };
  }
  if (obj.structuredContent && typeof obj.structuredContent === "object") {
    return { data: obj.structuredContent, error: null };
  }
  if (firstText) {
    try {
      const parsed = JSON.parse(firstText);
      if (parsed && typeof parsed === "object") {
        return { data: parsed as T, error: null };
      }
    } catch {
      return { data: null, error: firstText.slice(0, 120) };
    }
  }
  return { data: null, error: "无法解析 MCP 工具响应" };
}

function render(): void {
  const pill = $("status-pill");
  const pillText = $("status-pill-text");
  if (state.petOnline) {
    pillText.textContent = state.onlineMode === "agy-linked" ? "agent模式 · 在线" : "桌宠在线";
    pill.className = "pill linked";
  } else {
    pillText.textContent = "桌面端离线";
    pill.className = "pill offline";
  }

  const m = state.metrics;
  $("val-form").textContent = m ? (m.form === "mini" ? "小爱" : "飞行雪绒") : "未连接";
  $("val-activity").textContent = m ? activityLabel(m.activity) : "—";
  $("val-fps").textContent = m ? `${m.fps} FPS` : "—";

  const controlsBox = $("pet-controls-card");
  controlsBox.classList.toggle("dimmed", !state.petOnline);
  const banner = $("offline-banner");
  banner.classList.toggle("hidden", state.petOnline);
  if (!state.petOnline) {
    const errText = state.petError ? `（${state.petError}）` : "";
    banner.innerHTML = `桌面端 <code>aemeath-desktop.exe</code> 当前未连上（127.0.0.1:47921）${errText}，请确认桌宠已启动后点击右上角刷新。`;
  }

  const s = state.settings;
  if (s) {
    $("sw-lock").classList.toggle("on", !!s.formLock);
    $("sw-patrol").classList.toggle("on", !!s.autoPatrol);
    $("sw-edge-outing").classList.toggle("on", s.edgeDockOuting !== false);
    $("sw-throw").classList.toggle("on", s.throwBounceEnabled !== false);
    $("sw-desktop-only").classList.toggle("on", !!s.desktopOnly);
    $("sw-fs-ct").classList.toggle("on", !!s.fullscreenClickThrough);
    $("sw-always-ct").classList.toggle("on", !!s.alwaysClickThrough);
    const rowFs = document.getElementById("row-fs-ct");
    const hintFs = document.getElementById("hint-fs-ct");
    if (rowFs) {
      rowFs.style.opacity = s.desktopOnly ? "0.5" : "";
      rowFs.style.pointerEvents = s.desktopOnly ? "none" : "";
    }
    if (hintFs) {
      hintFs.textContent = s.desktopOnly ? "全屏已自动隐藏，无需额外屏蔽" : "全屏时忽略鼠标点击";
    }
    $("sw-voice").classList.toggle("on", s.voiceEnabled !== false);
    $("sw-quiet").classList.toggle("on", s.quietHoursEnabled !== false);
    $("sw-sound").classList.toggle("on", !!s.soundEnabled);
    $("sw-autostart").classList.toggle("on", !!s.autoStart);
    const sum = document.getElementById("summary-tuning");
    if (sum) {
      sum.textContent = `${scaleLabel(s.scale)} · ${liftLabel(s.miniLiftRatio ?? 0.25)}`;
    }
    const sumDisp = document.getElementById("summary-display");
    if (sumDisp) {
      const layer = s.desktopOnly ? "仅桌面" : "置顶";
      const mouse = s.alwaysClickThrough ? "全程禁点" : s.fullscreenClickThrough ? "全屏禁点" : "正常";
      sumDisp.textContent = `${layer} · ${mouse}`;
    }
    const sumSys = document.getElementById("summary-system");
    if (sumSys) {
      const vp = Math.round((s.voiceProb ?? 0.45) * 100);
      const ap = Math.round((s.aiReplyProb ?? 0.3) * 100);
      const vStr = s.voiceEnabled !== false ? `语音 ${vp}%` : s.soundEnabled ? "8-bit" : "静音";
      const aStr = ap <= 0 ? "纯本地" : `AI ${ap}%`;
      sumSys.textContent = `${vStr} · ${aStr}`;
    }

    document.querySelectorAll<HTMLButtonElement>("#seg-scale button").forEach((b) => {
      b.classList.toggle("active", Math.abs(Number(b.dataset.scale) - s.scale) < 0.04);
    });
    document.querySelectorAll<HTMLButtonElement>("#seg-lift button").forEach((b) => {
      b.classList.toggle("active", Math.abs(Number(b.dataset.lift) - (s.miniLiftRatio ?? 0.25)) < 0.04);
    });
    const voiceProb = s.voiceProb ?? 0.45;
    document.querySelectorAll<HTMLButtonElement>("#seg-voice-prob button").forEach((b) => {
      b.classList.toggle("active", Math.abs(Number(b.dataset.voiceProb) - voiceProb) < 0.08);
    });
    const aiProb = s.aiReplyProb ?? 0.3;
    document.querySelectorAll<HTMLButtonElement>("#seg-ai-prob button").forEach((b) => {
      b.classList.toggle("active", Math.abs(Number(b.dataset.aiProb) - aiProb) < 0.08);
    });
  }
}

function isPermissionDeniedError(err: string | null | undefined): boolean {
  if (!err) return false;
  return /权限禁止|permission\s*denied|PERMISSION_DENIED|forbidden|not\s*allowed|unauthorized/i.test(err);
}

async function fetchLoopbackJson<T = Record<string, unknown>>(
  path: string,
  init?: RequestInit,
  timeoutMs = 2400
): Promise<{ ok: boolean; status: number; data: T | null; error: string | null }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${PET_LOOPBACK_BASE}${path}`, {
      ...init,
      mode: "cors",
      credentials: "omit",
      signal: controller.signal,
    });
    const text = await resp.text();
    let json: T | null = null;
    try {
      json = text ? (JSON.parse(text) as T) : null;
    } catch {
      json = null;
    }
    return {
      ok: resp.ok,
      status: resp.status,
      data: json,
      error: resp.ok ? null : `HTTP ${resp.status}`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, status: 0, data: null, error: msg };
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchDirectPetState(): Promise<ToolCallOutcome<ConsoleState>> {
  const res = await fetchLoopbackJson<{
    ok?: boolean;
    onlineMode?: string;
    metrics?: PetMetrics | null;
    settings?: PetSettings | null;
  }>("/api/health", { method: "GET" }, 2000);
  if (res.ok && res.data && res.data.ok) {
    return {
      data: {
        petOnline: true,
        petError: "",
        onlineMode: res.data.onlineMode || "standalone",
        metrics: res.data.metrics ?? null,
        settings: res.data.settings ?? null,
        timestamp: new Date().toISOString(),
      },
      error: null,
    };
  }
  return {
    data: null,
    error: res.error || "127.0.0.1:47921 无响应",
  };
}

async function callTool<T = Record<string, unknown>>(
  name: string,
  args: Record<string, unknown> = {}
): Promise<ToolCallOutcome<T>> {
  try {
    const res = await app.callServerTool({ name, arguments: args });
    return parseToolOutcome<T>(res);
  } catch (err) {
    return {
      data: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function refreshState(silent = true, forceRetryMcp = false): Promise<boolean> {
  if (forceRetryMcp) {
    preferDirectLoopback = false;
  }

  let mcpErr: string | null = null;
  if (!preferDirectLoopback) {
    const { data: sc, error } = await callTool<ConsoleState>("aemeath_app_get_state");
    if (sc && typeof sc.petOnline === "boolean") {
      state = sc;
      render();
      if (!silent) {
        showToast(
          sc.petOnline ? "已同步爱弥斯实时状态✦" : `桌面端暂未在线：${sc.petError || "47921 无响应"}`,
          !sc.petOnline
        );
      }
      return sc.petOnline;
    }
    mcpErr = error;
  }

  // 当宿主对无会话全页视图拦截 app.callServerTool 时，按官方 _meta.ui.csp.connectDomains 直连本机回环
  if (preferDirectLoopback || isPermissionDeniedError(mcpErr)) {
    const direct = await fetchDirectPetState();
    if (direct.data) {
      preferDirectLoopback = true;
      state = direct.data;
      render();
      if (!silent) {
        showToast("已同步爱弥斯实时状态✦");
      }
      return true;
    }
    if (!silent) {
      const hint = mcpErr
        ? `${mcpErr}（直连失败：${direct.error || "47921 未响应"}）`
        : direct.error || "47921 无响应";
      showToast(`刷新失败：${hint}`, true);
    }
    return false;
  }

  if (!silent && mcpErr) {
    showToast(`刷新失败：${mcpErr}`, true);
  }
  return false;
}

async function patchSettingDirect(
  patch: Record<string, unknown>
): Promise<ToolCallOutcome<{ ok: boolean; error?: string; state?: ConsoleState }>> {
  const res = await fetchLoopbackJson<{ ok?: boolean; error?: string; settings?: PetSettings }>(
    "/api/settings",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    },
    2500
  );
  const st = await fetchDirectPetState();
  if (res.ok && res.data?.ok) {
    return {
      data: {
        ok: true,
        state: st.data || {
          ...state,
          petOnline: true,
          settings: res.data.settings || state.settings,
        },
      },
      error: null,
    };
  }
  return {
    data: st.data ? { ok: false, error: res.error || res.data?.error, state: st.data } : null,
    error: res.error || res.data?.error || "127.0.0.1:47921 无响应",
  };
}

async function runActionDirect(
  action: string,
  extra: Record<string, unknown> = {}
): Promise<ToolCallOutcome<{ ok: boolean; error?: string; state?: ConsoleState }>> {
  const isReact = action === "react";
  const endpoint = isReact ? "/api/react" : "/api/action";
  const body = isReact
    ? {
        emotion: String(extra.emotion || "开心"),
        text: String(extra.text || "收到控制台信号啦，爱弥斯元气待命中✦").slice(0, 64),
        animation: "auto",
        badge: "none",
        speak: true,
      }
    : { action, value: extra.value ?? null };

  const res = await fetchLoopbackJson<{ ok?: boolean; error?: string }>(
    endpoint,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    2200
  );
  const st = await fetchDirectPetState();
  if (res.ok && res.data?.ok) {
    return {
      data: { ok: true, state: st.data || state },
      error: null,
    };
  }
  return {
    data: st.data ? { ok: false, error: res.error || res.data?.error, state: st.data } : null,
    error: res.error || res.data?.error || "127.0.0.1:47921 无响应",
  };
}

async function patchSetting(patch: Record<string, unknown>): Promise<void> {
  let res: { ok: boolean; error?: string; state?: ConsoleState } | null = null;
  let error: string | null = null;

  if (!preferDirectLoopback) {
    const out = await callTool<{ ok: boolean; error?: string; state?: ConsoleState }>(
      "aemeath_app_update_settings",
      patch
    );
    res = out.data;
    error = out.error;
  }

  if (preferDirectLoopback || (!res?.ok && isPermissionDeniedError(error))) {
    const direct = await patchSettingDirect(patch);
    if (direct.data?.ok) {
      preferDirectLoopback = true;
      res = direct.data;
      error = null;
    } else if (!preferDirectLoopback && error) {
      error = `${error}；请确认桌宠已更新或在 Antigravity 权限中放行 mcp(aemeath-desktop_aemeath-desktop-server/*)`;
    } else {
      res = direct.data;
      error = direct.error;
    }
  }

  if (res?.state) {
    state = res.state;
    render();
  }
  if (res?.ok) {
    showToast("已即时同步到爱弥斯桌宠✦");
  } else {
    const reason = error || res?.error || res?.state?.petError || "47921 无响应";
    showToast(`同步失败：${reason}`, true);
  }
}

async function runPetAction(action: string, extra: Record<string, unknown> = {}): Promise<void> {
  let res: { ok: boolean; error?: string; state?: ConsoleState } | null = null;
  let error: string | null = null;

  if (!preferDirectLoopback) {
    const out = await callTool<{ ok: boolean; error?: string; state?: ConsoleState }>(
      "aemeath_app_action",
      {
        action,
        ...extra,
      }
    );
    res = out.data;
    error = out.error;
  }

  if (preferDirectLoopback || (!res?.ok && isPermissionDeniedError(error))) {
    const direct = await runActionDirect(action, extra);
    if (direct.data?.ok) {
      preferDirectLoopback = true;
      res = direct.data;
      error = null;
    } else if (!preferDirectLoopback && error) {
      error = `${error}；请确认桌宠已更新或在 Antigravity 权限中放行 mcp(aemeath-desktop_aemeath-desktop-server/*)`;
    } else {
      res = direct.data;
      error = direct.error;
    }
  }

  if (res?.state) {
    state = res.state;
    render();
  }
  if (res?.ok) {
    showToast("指令已送达爱弥斯✦");
  } else {
    const reason = error || res?.error || res?.state?.petError || "47921 无响应";
    showToast(`指令失败：${reason}`, true);
  }
}

async function toggleSettingKey(key: keyof PetSettings): Promise<void> {
  if (!state.settings) {
    await refreshState(true);
  }
  if (!state.settings) {
    showToast("未获取到桌宠当前配置，请点击刷新重试", true);
    return;
  }
  const cur =
    key === "edgeDockOuting" ||
    key === "throwBounceEnabled" ||
    key === "voiceEnabled" ||
    key === "quietHoursEnabled"
      ? state.settings[key] !== false
      : !!state.settings[key];
  await patchSetting({ [key]: !cur });
}

function bindEvents(): void {
  $("btn-refresh").addEventListener("click", () => void refreshState(false, true));
  const btnTheme = document.getElementById("btn-theme");
  if (btnTheme) {
    btnTheme.addEventListener("click", () => toggleConsoleThemeWithRipple(btnTheme));
  }
  document.querySelectorAll<HTMLButtonElement>("[data-acc-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.accToggle || "";
      document.querySelectorAll<HTMLElement>(".acc-item").forEach((item) => {
        const isTarget = item.dataset.acc === key;
        const willOpen = isTarget && !item.classList.contains("open");
        item.classList.toggle("open", willOpen);
        item.querySelector<HTMLElement>(".accordion-body")?.classList.toggle("hidden", !willOpen);
        item.querySelector<HTMLButtonElement>("[data-acc-toggle]")?.setAttribute("aria-expanded", willOpen ? "true" : "false");
      });
    });
  });

  $("btn-morph").addEventListener("click", () => void runPetAction("morph"));

  $("row-lock").addEventListener("click", () => void toggleSettingKey("formLock"));
  $("row-patrol").addEventListener("click", () => void toggleSettingKey("autoPatrol"));
  $("row-edge-outing").addEventListener("click", () => void toggleSettingKey("edgeDockOuting"));
  $("row-throw").addEventListener("click", () => void toggleSettingKey("throwBounceEnabled"));
  $("row-desktop-only").addEventListener("click", () => void toggleSettingKey("desktopOnly"));
  $("row-fs-ct").addEventListener("click", () => void toggleSettingKey("fullscreenClickThrough"));
  $("row-always-ct").addEventListener("click", () => void toggleSettingKey("alwaysClickThrough"));
  $("row-voice").addEventListener("click", () => void toggleSettingKey("voiceEnabled"));
  $("row-quiet").addEventListener("click", () => void toggleSettingKey("quietHoursEnabled"));
  $("row-sound").addEventListener("click", () => void toggleSettingKey("soundEnabled"));
  $("row-autostart").addEventListener("click", () => void toggleSettingKey("autoStart"));

  document.querySelectorAll<HTMLButtonElement>("#seg-scale button").forEach((btn) => {
    btn.addEventListener("click", () => void patchSetting({ scale: Number(btn.dataset.scale) }));
  });
  document.querySelectorAll<HTMLButtonElement>("#seg-lift button").forEach((btn) => {
    btn.addEventListener("click", () => void patchSetting({ miniLiftRatio: Number(btn.dataset.lift) }));
  });
  document.querySelectorAll<HTMLButtonElement>("#seg-voice-prob button").forEach((btn) => {
    btn.addEventListener("click", () => void patchSetting({ voiceProb: Number(btn.dataset.voiceProb) }));
  });
  document.querySelectorAll<HTMLButtonElement>("#seg-ai-prob button").forEach((btn) => {
    btn.addEventListener("click", () => void patchSetting({ aiReplyProb: Number(btn.dataset.aiProb) }));
  });
}

async function boot(): Promise<void> {
  bindEvents();

  app.ontoolinput = () => {
    render();
  };
  app.ontoolresult = (result) => {
    const { data: sc } = parseToolOutcome<Partial<ConsoleState>>(result);
    if (sc && typeof sc.petOnline === "boolean") {
      state = {
        petOnline: sc.petOnline,
        petError: sc.petError || "",
        onlineMode: sc.onlineMode || "offline",
        metrics: sc.metrics ?? null,
        settings: sc.settings ?? null,
      };
      render();
    }
  };
  app.onhostcontextchanged = (ctx) => {
    if (ctx.theme) {
      applyDocumentTheme(ctx.theme);
      if (!userPickedTheme) applyConsoleTheme(ctx.theme);
    }
    if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  };

  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) {
    applyDocumentTheme(ctx.theme);
    applyConsoleTheme(ctx.theme);
  }
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

  render();
  void refreshState(true);

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      void refreshState(true);
    }
  });
  window.addEventListener("focus", () => {
    void refreshState(true);
  });
  window.setInterval(() => {
    if (!document.hidden) {
      void refreshState(true);
    }
  }, 6000);
}

void boot();
