import "./drop.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { switchThemeWithRipple, type ThemeMode } from "./themeTransition";
import type { DispatchModelOption, PetSettings } from "./types";

interface DropAddedPayload {
  files?: string[];
  initialText?: string | null;
}

interface LsStatusResp {
  connected: boolean;
  lsAddress: string;
  onlineMode?: string;
  reason?: string;
}

const FALLBACK_MODELS: DispatchModelOption[] = [
  { label: "官方默认", modelId: "" },
  { label: "氦基米", modelId: "gemini-helium-medium" },
  { label: "氖基米", modelId: "gemini-4-neon-medium" },
  { label: "碳基米", modelId: "gemini-4-carbon-medium" },
];

async function initDrop(): Promise<void> {
  const viewport = document.getElementById("drop-viewport") as HTMLDivElement;
  const card = document.getElementById("drop-card") as HTMLDivElement;
  const header = document.getElementById("drop-header") as HTMLDivElement;
  const lsPill = document.getElementById("ls-pill") as HTMLButtonElement;
  const lsPillText = document.getElementById("ls-pill-text") as HTMLSpanElement;
  const btnTheme = document.getElementById("btn-theme") as HTMLButtonElement;
  const btnClose = document.getElementById("btn-close") as HTMLButtonElement;
  const fileSection = document.getElementById("file-section") as HTMLDivElement;
  const fileCount = document.getElementById("file-count") as HTMLSpanElement;
  const btnClearFiles = document.getElementById("btn-clear-files") as HTMLButtonElement;
  const fileChips = document.getElementById("file-chips") as HTMLDivElement;
  const promptInput = document.getElementById("prompt-input") as HTMLTextAreaElement;
  const modelSeg = document.getElementById("model-seg") as HTMLDivElement;
  const btnSend = document.getElementById("btn-send") as HTMLButtonElement;
  const statusMsg = document.getElementById("status-msg") as HTMLDivElement;

  const win = getCurrentWindow();
  let files: string[] = [];
  let modelOptions: DispatchModelOption[] = FALLBACK_MODELS;
  let model = "";
  let modelInitialized = false;
  let sending = false;
  let cachedSettings: PetSettings | null = null;
  let lastSentDpr = window.devicePixelRatio || 1;

  function modelDisplayName(modelId: string): string {
    const found = modelOptions.find((m) => m.modelId === modelId);
    if (found) return found.label;
    if (!modelId) return "官方默认";
    const low = modelId.toLowerCase();
    if (low.includes("helium")) return "氦基米";
    if (low.includes("neon")) return "氖基米";
    if (low.includes("carbon")) return "碳基米";
    if (low.includes("hydrogen")) return "氢基米";
    return modelId;
  }

  function renderModelButtons(cfg?: PetSettings | null): void {
    const list =
      cfg?.dispatchModels && cfg.dispatchModels.length > 0
        ? cfg.dispatchModels
        : FALLBACK_MODELS;
    modelOptions = list;
    if (!modelInitialized) {
      model = cfg?.dispatchDefaultModel ?? list[0]?.modelId ?? "";
      modelInitialized = true;
    } else if (!list.some((m) => m.modelId === model)) {
      model = cfg?.dispatchDefaultModel ?? list[0]?.modelId ?? "";
    }

    modelSeg.innerHTML = "";
    for (const opt of list) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.model = opt.modelId;
      btn.textContent = opt.label;
      btn.title = opt.modelId
        ? opt.modelId
        : "跟随 Antigravity 官方当前默认主力（随版本自动换代）";
      btn.classList.toggle("active", opt.modelId === model);
      btn.addEventListener("click", () => {
        model = opt.modelId;
        modelSeg.querySelectorAll<HTMLButtonElement>("button").forEach((x) => {
          x.classList.toggle("active", x === btn);
        });
      });
      modelSeg.appendChild(btn);
    }
    syncWindowSize();
  }

  function applyTheme(theme?: string): void {
    const t: ThemeMode = theme === "dark" ? "dark" : "light";
    if (document.documentElement.dataset.theme !== t || card.dataset.theme !== t) {
      document.documentElement.dataset.theme = t;
      card.dataset.theme = t;
    }
  }

  async function syncThemeFromSettings(): Promise<void> {
    try {
      const cfg = await invoke<PetSettings>("get_settings");
      cachedSettings = cfg;
      applyTheme(cfg.uiTheme);
      renderModelButtons(cfg);
    } catch {
      applyTheme("light");
      renderModelButtons(null);
    }
  }

  async function toggleTheme(): Promise<void> {
    const cur: ThemeMode = card.dataset.theme === "dark" ? "dark" : "light";
    const next: ThemeMode = cur === "dark" ? "light" : "dark";
    switchThemeWithRipple(next, btnTheme, card, applyTheme);
    try {
      const base = cachedSettings ?? (await invoke<PetSettings>("get_settings"));
      const merged: PetSettings = { ...base, uiTheme: next };
      cachedSettings = await invoke<PetSettings>("update_settings", { newSettings: merged });
    } catch {
      // ignore
    }
  }

  // 绝不传 reposition=true：始终保留在用户放好的原地不动，仅同步窗口尺寸与防出屏
  function syncWindowSize(attempt = 0, dprOverride?: number): void {
    requestAnimationFrame(() => {
      const rect = viewport.getBoundingClientRect();
      const dpr = dprOverride ?? (window.devicePixelRatio || 1);
      lastSentDpr = dpr;
      const needW = Math.ceil(rect.width) + 4;
      const needH = Math.ceil(rect.height) + 4;
      if (needW >= 320 && needH >= 220) {
        void invoke("fit_drop_window_size", {
          cssWidth: needW,
          cssHeight: needH,
          dpr,
          reposition: false,
        })
          .then(() => {
            if (attempt < 3) {
              window.setTimeout(() => {
                const r2 = viewport.getBoundingClientRect();
                const reqW = Math.ceil(r2.width) + 4;
                const reqH = Math.ceil(r2.height) + 4;
                const iw = Math.max(1, window.innerWidth);
                const ih = Math.max(1, window.innerHeight);
                if (iw + 1 < reqW || ih + 1 < reqH) {
                  const ratio = Math.max(reqW / iw, reqH / ih);
                  const nextDpr = Math.min(4, lastSentDpr * ratio * 1.015);
                  syncWindowSize(attempt + 1, nextDpr);
                } else if (attempt === 0) {
                  syncWindowSize(attempt + 1, window.devicePixelRatio || 1);
                }
              }, 60);
            }
          })
          .catch(() => {});
      }
    });
  }

  function persistFilesToBackend(): void {
    void invoke("sync_drop_files", {
      files,
      initialText: promptInput.value.trim() ? promptInput.value : null,
    }).catch(() => {});
  }

  function setStatus(text: string, isErr = false): void {
    if (!text) {
      statusMsg.classList.add("hidden");
      syncWindowSize();
      return;
    }
    statusMsg.textContent = text;
    statusMsg.className = `status-msg ${isErr ? "err" : ""}`;
    syncWindowSize();
  }

  function basename(p: string): string {
    const parts = p.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] || p;
  }

  function renderFiles(): void {
    fileSection.classList.toggle("hidden", files.length === 0);
    fileCount.textContent = `${files.length} 个文件 · 可继续拖入`;
    fileChips.innerHTML = "";
    files.forEach((fp, idx) => {
      const chip = document.createElement("span");
      chip.className = "file-chip";
      chip.title = fp;

      const nameEl = document.createElement("span");
      nameEl.className = "chip-name";
      nameEl.textContent = `📄 ${basename(fp)}`;

      const delBtn = document.createElement("button");
      delBtn.className = "chip-del";
      delBtn.type = "button";
      delBtn.textContent = "×";
      delBtn.title = "移除此文件";
      delBtn.addEventListener("click", () => {
        files.splice(idx, 1);
        persistFilesToBackend();
        renderFiles();
      });

      chip.append(nameEl, delBtn);
      fileChips.append(chip);
    });
    syncWindowSize();
  }

  function applyIncomingPayload(payload?: DropAddedPayload): void {
    if (!payload) return;
    const incoming = payload.files ?? [];
    for (const f of incoming) {
      if (f && !files.includes(f)) {
        files.push(f);
      }
    }
    if (payload.initialText && !promptInput.value.trim()) {
      promptInput.value = payload.initialText;
    }
    renderFiles();
  }

  async function pullDropState(): Promise<void> {
    try {
      const st = await invoke<DropAddedPayload>("get_drop_state");
      applyIncomingPayload(st);
    } catch {
      renderFiles();
    }
  }

  async function refreshLsStatus(): Promise<void> {
    try {
      const st = await invoke<LsStatusResp>("get_ls_bridge_status");
      if (st.connected) {
        lsPillText.textContent = "已连反重力";
        lsPill.className = "ls-pill online";
        lsPill.title = `已连接 Antigravity (${st.lsAddress}) · 点击重新检测`;
      } else {
        lsPillText.textContent = "未连反重力";
        lsPill.className = "ls-pill offline";
        lsPill.title =
          st.reason === "stale_port"
            ? `缓存端口 ${st.lsAddress} 已失效，请确认反重力内已开启「爱弥斯反重力连接桥」Sidecar（点击重测）`
            : "未检测到运行中的 Antigravity，请开启反重力并启用连接桥 Sidecar（点击重测）";
      }
    } catch {
      lsPillText.textContent = "未连反重力";
      lsPill.className = "ls-pill offline";
    }
  }

  function closeWindow(): void {
    setStatus("");
    void invoke("close_drop_window").catch(() => {});
  }

  async function submitTask(): Promise<void> {
    if (sending) return;
    const prompt = promptInput.value.trim();
    if (!prompt && files.length === 0) {
      setStatus("请先输入任务说明或拖入文件哦~", true);
      promptInput.focus();
      return;
    }

    const label = modelDisplayName(model);
    sending = true;
    btnSend.disabled = true;
    btnSend.textContent = "发送中...";
    setStatus(`正在交给${label}创建新对话...`);

    try {
      await invoke("dispatch_to_antigravity", {
        prompt,
        files,
        model,
        title: null,
      });
      files = [];
      promptInput.value = "";
      persistFilesToBackend();
      renderFiles();
      setStatus("");
      closeWindow();
    } catch (err) {
      setStatus(String(err), true);
      void refreshLsStatus();
    } finally {
      sending = false;
      btnSend.disabled = false;
      btnSend.textContent = "发送 ✦";
    }
  }

  header.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    void win.startDragging().catch(() => {});
  });

  lsPill.addEventListener("click", () => {
    lsPillText.textContent = "检测中";
    lsPill.className = "ls-pill pending";
    void refreshLsStatus();
  });
  btnTheme.addEventListener("click", () => void toggleTheme());
  btnClose.addEventListener("click", () => closeWindow());
  btnClearFiles.addEventListener("click", () => {
    files = [];
    persistFilesToBackend();
    renderFiles();
  });

  renderModelButtons(null);

  btnSend.addEventListener("click", () => void submitTask());

  promptInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submitTask();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeWindow();
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeWindow();
    }
  });

  window.addEventListener("focus", () => {
    void pullDropState();
    void refreshLsStatus();
    void syncThemeFromSettings();
    syncWindowSize();
  });

  void syncThemeFromSettings();
  void pullDropState();
  void refreshLsStatus();

  try {
    await listen<PetSettings>("pet-settings-updated", (ev) => {
      cachedSettings = ev.payload;
      applyTheme(ev.payload?.uiTheme);
      renderModelButtons(ev.payload);
    });
    await listen<DropAddedPayload>("drop-files-added", (ev) => {
      applyIncomingPayload(ev.payload);
      setStatus("");
      void refreshLsStatus();
      window.setTimeout(() => promptInput.focus(), 40);
    });
  } catch {
    // 兜底：已在 focus / 启动时主动同步
  }

  window.setInterval(() => {
    if (!document.hidden) {
      void refreshLsStatus();
    }
  }, 5000);
}

void initDrop();
