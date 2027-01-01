import "./menu.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { switchThemeWithRipple, type ThemeMode } from "./themeTransition";
import type {
  PetSettings,
  PublicAiTtsConfig,
  RuntimeMetricsSnapshot,
  SaveAiTtsConfigRequest,
} from "./types";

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

function displaySummary(s: PetSettings): string {
  const layer = s.desktopOnly ? "仅桌面" : "置顶";
  const mouse = s.alwaysClickThrough
    ? "全程禁点"
    : s.fullscreenClickThrough
      ? "全屏禁点"
      : "正常";
  return `${layer} · ${mouse}`;
}

function systemSummary(s: PetSettings, api: PublicAiTtsConfig | null): string {
  const voicePct = Math.round((s.voiceProb ?? 0.45) * 100);
  const aiPct = Math.round((s.aiReplyProb ?? 0.3) * 100);
  const ttsReady = !!(api?.ttsEnabled && api?.hasDefaultVoiceRef);
  const llmReady = !!(api?.llmEnabled && api?.hasApiKey);

  const vStr =
    ttsReady && s.voiceEnabled !== false
      ? `语音 ${voicePct}%`
      : s.soundEnabled
        ? "仅音效"
        : "静音";
  const aStr = llmReady && aiPct > 0 ? `AI ${aiPct}%` : "纯本地";
  return `${vStr} · ${aStr}`;
}

async function initMenu(): Promise<void> {
  const viewport = document.getElementById("menu-viewport") as HTMLDivElement;
  const card = document.getElementById("settings-card") as HTMLDivElement;
  const dragHeader = document.getElementById("drag-header") as HTMLDivElement;
  const btnTheme = document.getElementById("btn-theme") as HTMLButtonElement;
  const btnPin = document.getElementById("btn-pin") as HTMLButtonElement;
  const btnClose = document.getElementById("btn-close") as HTMLButtonElement;
  const modePill = document.getElementById("mode-pill") as HTMLSpanElement;
  const modePillText = document.getElementById("mode-pill-text") as HTMLSpanElement;

  const valForm = document.getElementById("val-form") as HTMLSpanElement;
  const swLock = document.getElementById("sw-lock") as HTMLSpanElement;
  const swPatrol = document.getElementById("sw-patrol") as HTMLSpanElement;
  const swEdgeOuting = document.getElementById("sw-edge-outing") as HTMLSpanElement;
  const swThrow = document.getElementById("sw-throw") as HTMLSpanElement;
  const swDesktopOnly = document.getElementById("sw-desktop-only") as HTMLSpanElement;
  const swFsCt = document.getElementById("sw-fs-ct") as HTMLSpanElement;
  const swAlwaysCt = document.getElementById("sw-always-ct") as HTMLSpanElement;
  const swVoice = document.getElementById("sw-voice") as HTMLSpanElement;
  const swQuiet = document.getElementById("sw-quiet") as HTMLSpanElement;
  const swSound = document.getElementById("sw-sound") as HTMLSpanElement;
  const swAutostart = document.getElementById("sw-autostart") as HTMLSpanElement;

  const summaryTuning = document.getElementById("summary-tuning") as HTMLSpanElement;
  const summaryDisplay = document.getElementById("summary-display") as HTMLSpanElement;
  const summarySystem = document.getElementById("summary-system") as HTMLSpanElement;
  const rowFsCt = document.getElementById("row-fs-ct") as HTMLDivElement;
  const hintFsCt = document.getElementById("hint-fs-ct") as HTMLSpanElement;
  const hintAlwaysCt = document.getElementById("hint-always-ct") as HTMLSpanElement;
  const voiceControlsBlock = document.getElementById("voice-controls-block") as HTMLDivElement;
  const footerBar = document.getElementById("footer-bar") as HTMLDivElement;
  const btnOpenDrop = document.getElementById("btn-open-drop") as HTMLButtonElement;

  const btnApiToggle = document.getElementById("btn-api-toggle") as HTMLButtonElement;
  const apiReadyBadge = document.getElementById("api-ready-badge") as HTMLSpanElement;
  const apiConfigForm = document.getElementById("api-config-form") as HTMLDivElement;
  const swApiLlm = document.getElementById("sw-api-llm") as HTMLSpanElement;
  const swApiTts = document.getElementById("sw-api-tts") as HTMLSpanElement;
  const inpLlmBase = document.getElementById("inp-llm-base") as HTMLInputElement;
  const inpLlmModel = document.getElementById("inp-llm-model") as HTMLInputElement;
  const inpLlmKey = document.getElementById("inp-llm-key") as HTMLInputElement;
  const inpTtsUrl = document.getElementById("inp-tts-url") as HTMLInputElement;
  const btnApiClearKey = document.getElementById("btn-api-clear-key") as HTMLButtonElement;
  const btnApiSave = document.getElementById("btn-api-save") as HTMLButtonElement;
  const apiSaveMsg = document.getElementById("api-save-msg") as HTMLDivElement;

  const win = getCurrentWindow();

  const edition = await invoke<string>("get_edition").catch(
    () => (import.meta.env.VITE_EDITION as string | undefined) || "agent"
  );
  const isPure = edition === "pure";
  if (isPure) {
    modePill.classList.add("hidden");
    btnOpenDrop.classList.add("hidden");
    footerBar.classList.add("pure-single");
    hintAlwaysCt.textContent = "始终忽略鼠标，可从托盘恢复";
  }

  let settings: PetSettings = await invoke<PetSettings>("get_settings");
  let runtime: RuntimeMetricsSnapshot = await invoke<RuntimeMetricsSnapshot>("get_runtime_snapshot");
  let onlineMode = isPure
    ? "standalone"
    : await invoke<string>("get_online_mode").catch(() => "standalone");
  let pinned = await invoke<boolean>("get_menu_pinned").catch(() => false);
  let apiConfig: PublicAiTtsConfig | null = await invoke<PublicAiTtsConfig>(
    "get_ai_tts_config"
  ).catch(() => null);
  let apiFormOpen = false;
  let apiDraftLlmEnabled = false;
  let apiDraftTtsEnabled = false;
  let pendingClearKey = false;
  let openAccKey: string | null = null;
  let lastSentDpr = window.devicePixelRatio || 1;

  function renderApiConfigUI(): void {
    if (!apiConfig) return;
    apiDraftLlmEnabled = apiConfig.llmEnabled;
    apiDraftTtsEnabled = apiConfig.ttsEnabled;
    pendingClearKey = false;
    swApiLlm.classList.toggle("on", apiDraftLlmEnabled);
    swApiTts.classList.toggle("on", apiDraftTtsEnabled);
    inpLlmBase.value = apiConfig.llmApiBase || "https://api.deepseek.com/v1";
    inpLlmModel.value = apiConfig.llmModel || "deepseek-chat";
    inpLlmKey.value = "";
    inpLlmKey.placeholder = apiConfig.hasApiKey
      ? `已保存 ${apiConfig.apiKeyHint}（留空不变）`
      : "sk-...（留空走纯本地语录）";
    inpTtsUrl.value = apiConfig.ttsBaseUrl || "http://127.0.0.1:9880";
    btnApiClearKey.classList.toggle("hidden", !apiConfig.hasApiKey);

    const llmReady = apiConfig.llmEnabled && apiConfig.hasApiKey;
    const ttsReady = apiConfig.ttsEnabled && apiConfig.hasDefaultVoiceRef;
    const label =
      llmReady && ttsReady
        ? "AI + 语音"
        : llmReady
          ? "AI 已配"
          : ttsReady
            ? "语音已配"
            : "纯本地";
    apiReadyBadge.textContent = label;
    apiReadyBadge.classList.toggle("ready", llmReady || ttsReady);
  }

  function setApiFormOpen(open: boolean, syncSize = true): void {
    apiFormOpen = open;
    apiConfigForm.classList.toggle("hidden", !open);
    btnApiToggle.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) {
      apiSaveMsg.textContent = "";
      apiSaveMsg.className = "api-status";
      void invoke<PublicAiTtsConfig>("get_ai_tts_config")
        .then((cfg) => {
          apiConfig = cfg;
          renderApiConfigUI();
          if (syncSize) syncWindowSizeToContent(0);
        })
        .catch(() => {});
    }
    if (syncSize) {
      syncWindowSizeToContent(0);
    }
  }

  function applyThemeDom(mode: ThemeMode): void {
    document.documentElement.dataset.theme = mode;
    card.dataset.theme = mode;
  }

  function setOpenAccordion(key: string | null, syncSize = true): void {
    openAccKey = key;
    if (key !== "system" && apiFormOpen) {
      setApiFormOpen(false, false);
    }
    card.querySelectorAll<HTMLElement>(".acc-item").forEach((item) => {
      const k = item.dataset.acc || "";
      const isOpen = key !== null && k === key;
      item.classList.toggle("open", isOpen);
      const body = item.querySelector<HTMLElement>(".acc-body");
      const head = item.querySelector<HTMLButtonElement>(".acc-head");
      body?.classList.toggle("hidden", !isOpen);
      head?.setAttribute("aria-expanded", isOpen ? "true" : "false");
    });
    if (syncSize) {
      syncWindowSizeToContent(0);
    }
  }

  // 绝不传 reposition=true：右键弹出时 Rust 已精准定位一次，后续只同步尺寸并原地防出屏，不跟随移动中的桌宠
  function syncWindowSizeToContent(attempt = 0, dprOverride?: number): void {
    requestAnimationFrame(() => {
      const rect = viewport.getBoundingClientRect();
      const dpr = dprOverride ?? (window.devicePixelRatio || 1);
      lastSentDpr = dpr;
      const needW = Math.ceil(rect.width) + 2;
      const needH = Math.ceil(rect.height) + 2;
      if (needW >= 320 && needH >= 240) {
        void invoke("fit_menu_window_size", {
          cssWidth: needW,
          cssHeight: needH,
          dpr,
          reposition: false,
        })
          .then(() => {
            if (attempt < 3) {
              window.setTimeout(() => {
                const r2 = viewport.getBoundingClientRect();
                const reqW = Math.ceil(r2.width) + 2;
                const reqH = Math.ceil(r2.height) + 2;
                const iw = Math.max(1, window.innerWidth);
                const ih = Math.max(1, window.innerHeight);
                if (iw + 1 < reqW || ih + 1 < reqH) {
                  const ratio = Math.max(reqW / iw, reqH / ih);
                  const nextDpr = Math.min(4, lastSentDpr * ratio * 1.01);
                  syncWindowSizeToContent(attempt + 1, nextDpr);
                } else if (attempt === 0) {
                  syncWindowSizeToContent(attempt + 1, window.devicePixelRatio || 1);
                }
              }, 70);
            }
          })
          .catch(() => {});
      }
    });
  }

  function renderUI(): void {
    const wantTheme: ThemeMode = settings.uiTheme === "dark" ? "dark" : "light";
    if (card.dataset.theme !== wantTheme || document.documentElement.dataset.theme !== wantTheme) {
      applyThemeDom(wantTheme);
    }

    if (!isPure) {
      const isLinked = onlineMode === "agy-linked";
      modePillText.textContent = isLinked ? "agent模式" : "桌宠模式";
      modePill.classList.toggle("linked", isLinked);
    }

    valForm.textContent = runtime.form === "mini" ? "小爱" : "飞行雪绒";
    swLock.classList.toggle("on", settings.formLock);
    swPatrol.classList.toggle("on", settings.autoPatrol);
    swEdgeOuting.classList.toggle("on", settings.edgeDockOuting !== false);
    swThrow.classList.toggle("on", settings.throwBounceEnabled !== false);
    swDesktopOnly.classList.toggle("on", !!settings.desktopOnly);
    swFsCt.classList.toggle("on", !!settings.fullscreenClickThrough);
    swAlwaysCt.classList.toggle("on", !!settings.alwaysClickThrough);
    rowFsCt.classList.toggle("dimmed-row", !!settings.desktopOnly);
    hintFsCt.textContent = settings.desktopOnly
      ? "全屏已自动隐藏，无需额外屏蔽"
      : "全屏时忽略鼠标点击";

    const ttsReady = !!(apiConfig?.ttsEnabled && apiConfig?.hasDefaultVoiceRef);
    voiceControlsBlock.classList.toggle("hidden", isPure && !ttsReady);

    swVoice.classList.toggle("on", settings.voiceEnabled !== false);
    swQuiet.classList.toggle("on", settings.quietHoursEnabled !== false);
    swSound.classList.toggle("on", settings.soundEnabled);
    swAutostart.classList.toggle("on", settings.autoStart);
    btnPin.classList.toggle("pinned", pinned);

    summaryTuning.textContent = `${scaleLabel(settings.scale)} · ${liftLabel(
      settings.miniLiftRatio ?? 0.25
    )}`;
    summaryDisplay.textContent = displaySummary(settings);
    summarySystem.textContent = systemSummary(settings, apiConfig);

    card.querySelectorAll<HTMLButtonElement>("#seg-scale button").forEach((btn) => {
      const sc = Number(btn.dataset.scale);
      btn.classList.toggle("active", Math.abs(sc - settings.scale) < 0.04);
    });
    card.querySelectorAll<HTMLButtonElement>("#seg-lift-ratio button").forEach((btn) => {
      const lr = Number(btn.dataset.lift);
      btn.classList.toggle("active", Math.abs(lr - (settings.miniLiftRatio ?? 0.25)) < 0.04);
    });
    const vp = settings.voiceProb ?? 0.45;
    card.querySelectorAll<HTMLButtonElement>("#seg-voice-prob button").forEach((btn) => {
      const v = Number(btn.dataset.voiceProb);
      btn.classList.toggle("active", Math.abs(v - vp) < 0.08);
    });
    const ap = settings.aiReplyProb ?? 0.3;
    card.querySelectorAll<HTMLButtonElement>("#seg-ai-prob button").forEach((btn) => {
      const v = Number(btn.dataset.aiProb);
      btn.classList.toggle("active", Math.abs(v - ap) < 0.08);
    });
  }

  async function refreshAll(): Promise<void> {
    const [cfg, rt, mode, isPin, apiCfg] = await Promise.all([
      invoke<PetSettings>("get_settings"),
      invoke<RuntimeMetricsSnapshot>("get_runtime_snapshot"),
      isPure
        ? Promise.resolve("standalone")
        : invoke<string>("get_online_mode").catch(() => "standalone"),
      invoke<boolean>("get_menu_pinned").catch(() => false),
      invoke<PublicAiTtsConfig>("get_ai_tts_config").catch(() => null),
    ]);
    settings = cfg;
    runtime = rt;
    onlineMode = mode;
    pinned = isPin;
    if (apiCfg) {
      apiConfig = apiCfg;
      renderApiConfigUI();
    }
    renderUI();
    syncWindowSizeToContent(0);
  }

  async function patchSettings(patch: Partial<PetSettings>): Promise<void> {
    const merged: PetSettings = { ...settings, ...patch };
    settings = merged;
    renderUI();
    settings = await invoke<PetSettings>("update_settings", { newSettings: merged });
    renderUI();
  }

  function resetOnHide(): void {
    if (apiFormOpen) {
      setApiFormOpen(false, false);
    }
    if (openAccKey !== null) {
      setOpenAccordion(null, true);
    }
  }

  function closeMenu(): void {
    pinned = false;
    setOpenAccordion(null, true);
    renderUI();
    void invoke("close_menu_window").catch(() => {});
  }

  dragHeader.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    void win.startDragging().catch(() => {});
  });

  btnTheme.addEventListener("click", (e) => {
    e.stopPropagation();
    const cur: ThemeMode = card.dataset.theme === "dark" ? "dark" : "light";
    const next: ThemeMode = cur === "dark" ? "light" : "dark";
    const merged: PetSettings = { ...settings, uiTheme: next };
    settings = merged;
    switchThemeWithRipple(next, btnTheme, card, applyThemeDom);
    void invoke<PetSettings>("update_settings", { newSettings: merged })
      .then((saved) => {
        settings = saved;
      })
      .catch(() => {});
  });

  btnPin.addEventListener("click", (e) => {
    e.stopPropagation();
    pinned = !pinned;
    renderUI();
    void invoke<boolean>("set_menu_pinned", { pinned }).catch(() => {});
  });

  btnClose.addEventListener("click", (e) => {
    e.stopPropagation();
    closeMenu();
  });

  viewport.addEventListener("mousedown", (e) => {
    if (e.target === viewport && !pinned) {
      closeMenu();
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeMenu();
    }
  });

  btnApiToggle.addEventListener("click", (e) => {
    e.stopPropagation();
    setApiFormOpen(!apiFormOpen, true);
  });

  btnApiClearKey.addEventListener("click", (e) => {
    e.stopPropagation();
    pendingClearKey = true;
    inpLlmKey.value = "";
    inpLlmKey.placeholder = "将在点击保存后清除已存 Key";
    apiSaveMsg.textContent = "已标记清除 Key，请点击「保存接口配置」生效";
    apiSaveMsg.className = "api-status";
  });

  btnApiSave.addEventListener("click", (e) => {
    e.stopPropagation();
    const typedKey = inpLlmKey.value.trim();
    const req: SaveAiTtsConfigRequest = {
      llmEnabled: apiDraftLlmEnabled,
      llmApiBase: inpLlmBase.value.trim() || "https://api.deepseek.com/v1",
      llmModel: inpLlmModel.value.trim() || "deepseek-chat",
      apiKey: pendingClearKey && !typedKey ? "__CLEAR__" : typedKey,
      disableThinking: apiConfig?.disableThinking ?? true,
      ttsEnabled: apiDraftTtsEnabled,
      ttsBaseUrl: inpTtsUrl.value.trim() || "http://127.0.0.1:9880",
    };
    apiSaveMsg.textContent = "保存中…";
    apiSaveMsg.className = "api-status";
    void invoke<PublicAiTtsConfig>("save_ai_tts_config", { req })
      .then((saved) => {
        apiConfig = saved;
        renderApiConfigUI();
        apiSaveMsg.textContent =
          saved.llmEnabled && saved.hasApiKey
            ? "已保存 · AI 接口已就绪（本地加密目录存储）✦"
            : "已保存 · 当前走纯本地语录与内置音效✦";
        apiSaveMsg.className = "api-status ok";
        syncWindowSizeToContent(0);
      })
      .catch((err: unknown) => {
        apiSaveMsg.textContent = `保存失败：${String(err)}`;
        apiSaveMsg.className = "api-status err";
      });
  });

  card.addEventListener("click", (e) => {
    const accBtn = (e.target as HTMLElement).closest("[data-acc-toggle]") as HTMLElement | null;
    if (accBtn) {
      const k = accBtn.dataset.accToggle || "";
      setOpenAccordion(openAccKey === k ? null : k, true);
      return;
    }

    const el = (e.target as HTMLElement).closest(
      "[data-cmd], button[data-scale], button[data-lift], button[data-voice-prob], button[data-ai-prob]"
    ) as HTMLElement | null;
    if (!el) return;

    const cmd = el.dataset.cmd;
    if (cmd) {
      switch (cmd) {
        case "morph":
          void invoke("dispatch_pet_action", { action: "morph", value: null });
          if (!pinned) closeMenu();
          break;
        case "toggle-lock":
          void patchSettings({ formLock: !settings.formLock });
          break;
        case "toggle-patrol":
          void patchSettings({ autoPatrol: !settings.autoPatrol });
          break;
        case "toggle-edge-outing":
          void patchSettings({ edgeDockOuting: !(settings.edgeDockOuting !== false) });
          break;
        case "toggle-throw":
          void patchSettings({ throwBounceEnabled: !(settings.throwBounceEnabled !== false) });
          break;
        case "toggle-desktop-only":
          void patchSettings({ desktopOnly: !settings.desktopOnly });
          break;
        case "toggle-fs-clickthrough":
          void patchSettings({ fullscreenClickThrough: !settings.fullscreenClickThrough });
          break;
        case "toggle-always-clickthrough":
          void patchSettings({ alwaysClickThrough: !settings.alwaysClickThrough });
          break;
        case "toggle-voice":
          void patchSettings({ voiceEnabled: !(settings.voiceEnabled !== false) });
          break;
        case "toggle-quiet":
          void patchSettings({ quietHoursEnabled: !(settings.quietHoursEnabled !== false) });
          break;
        case "toggle-sound":
          void patchSettings({ soundEnabled: !settings.soundEnabled });
          break;
        case "toggle-autostart":
          void patchSettings({ autoStart: !settings.autoStart });
          break;
        case "toggle-api-llm":
          apiDraftLlmEnabled = !apiDraftLlmEnabled;
          swApiLlm.classList.toggle("on", apiDraftLlmEnabled);
          break;
        case "toggle-api-tts":
          apiDraftTtsEnabled = !apiDraftTtsEnabled;
          swApiTts.classList.toggle("on", apiDraftTtsEnabled);
          break;
        case "open-drop":
          if (!isPure) {
            void invoke("open_drop_window", { files: [], initialText: null });
            if (!pinned) closeMenu();
          }
          break;
        case "quit":
          void invoke("quit_app").catch(() => {});
          break;
      }
      return;
    }

    if (el.dataset.scale) {
      void patchSettings({ scale: Number(el.dataset.scale) });
      return;
    }
    if (el.dataset.lift) {
      void patchSettings({ miniLiftRatio: Number(el.dataset.lift) });
      return;
    }
    if (el.dataset.voiceProb) {
      void patchSettings({ voiceProb: Number(el.dataset.voiceProb) });
      return;
    }
    if (el.dataset.aiProb) {
      void patchSettings({ aiReplyProb: Number(el.dataset.aiProb) });
    }
  });

  await listen<PetSettings>("pet-settings-updated", (ev) => {
    settings = ev.payload;
    renderUI();
  });

  if (!isPure) {
    await listen<string>("pet-link-mode", (ev) => {
      onlineMode = ev.payload || "standalone";
      renderUI();
    });
  }

  // 失焦/关闭隐藏瞬间立刻合起全部手风琴并重置收起态物理高度，杜绝下次打开先展开再合上的闪缩
  await listen("menu-hidden", () => {
    resetOnHide();
  });

  await listen("menu-opened", () => {
    if (openAccKey !== null) {
      setOpenAccordion(null, false);
    }
    void refreshAll();
  });

  if (!isPure) {
    window.setInterval(() => {
      if (document.hidden) return;
      void invoke<string>("get_online_mode")
        .then((mode) => {
          if (mode !== onlineMode) {
            onlineMode = mode;
            renderUI();
          }
        })
        .catch(() => {});
    }, 3000);
  }

  renderApiConfigUI();
  renderUI();
  syncWindowSizeToContent(0);
}

void initMenu();
