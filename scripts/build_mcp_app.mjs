#!/usr/bin/env node
/**
 * 将 mcp-app-ui/console.ts 与官方 @modelcontextprotocol/ext-apps 打包成零外部依赖单文件 HTML
 * （纯粹的爱弥斯桌宠工作台，樱粉暖白 / 玫瑰深暮毛玻璃双主题）
 * 输出至：
 *  1) ~/.gemini/config/plugins/aemeath-desktop/mcp-server/dist/console.html
 *  2) <repo>/mcp-app-ui/dist/console.html
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const bundled = buildSync({
  entryPoints: [path.join(ROOT, "mcp-app-ui", "console.ts")],
  bundle: true,
  minify: true,
  format: "iife",
  target: ["es2022"],
  write: false,
});

const jsCode = bundled.outputFiles[0].text.replace(/<\/script>/gi, "<\\/script>");
const iconB64 = fs.readFileSync(path.join(ROOT, "src-tauri", "icons", "128x128.png")).toString("base64");

const html = `<!doctype html>
<html lang="zh-CN" data-theme="dark">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>爱弥斯桌宠控制台</title>
<style>
  :root {
    --accent: #EE8FA8;
    --accent-deep: #DE7893;
    --accent-deep2: #C9627E;
    --accent-soft: #3D2B35;
    --sky: #7FBEDA;
    --dot-on: #6FB37D;
    --dot-off: #E8735F;
    --bg-canvas:
      radial-gradient(520px 320px at 6% -10%, rgba(112, 62, 92, 0.44) 0%, transparent 65%),
      radial-gradient(480px 320px at 96% -4%, rgba(44, 86, 108, 0.42) 0%, transparent 62%),
      linear-gradient(160deg, #201A22 0%, #271F2A 48%, #1C2630 100%);
    --card-bg: rgba(48, 41, 51, 0.78);
    --sub-bg: rgba(255, 255, 255, 0.06);
    --txt-main: #F3ECF0;
    --txt-sub: #CCBDC7;
    --txt-muted: #9E8F9A;
    --rim: rgba(255, 255, 255, 0.14);
    --title-col: #F6B0C4;
    --shadow: 0 18px 40px -18px rgba(0, 0, 0, 0.62);
  }
  :root[data-theme="light"] {
    --accent-soft: #FBE7EE;
    --bg-canvas:
      radial-gradient(520px 320px at 6% -10%, rgba(255, 206, 224, 0.65) 0%, transparent 65%),
      radial-gradient(480px 320px at 96% -4%, rgba(196, 232, 248, 0.62) 0%, transparent 62%),
      linear-gradient(160deg, #FFFAF9 0%, #FDF1F5 48%, #F2FAFE 100%);
    --card-bg: rgba(255, 255, 255, 0.76);
    --sub-bg: rgba(255, 255, 255, 0.72);
    --txt-main: #4B3F45;
    --txt-sub: #7C6B73;
    --txt-muted: #A99BA2;
    --rim: rgba(255, 255, 255, 0.78);
    --title-col: #DE7893;
    --shadow: 0 16px 36px -18px rgba(170, 110, 135, 0.36);
  }
  ::view-transition-old(root),
  ::view-transition-new(root) {
    animation: none;
    mix-blend-mode: normal;
  }
  :root.vt-to-dark::view-transition-old(root) { z-index: 2; }
  :root.vt-to-dark::view-transition-new(root) { z-index: 1; }
  :root.vt-to-light::view-transition-new(root) { z-index: 2; }
  :root.vt-to-light::view-transition-old(root) { z-index: 1; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; min-height: 100%;
    background: var(--bg-canvas);
    color: var(--txt-main);
    font-family: var(--font-sans, "Microsoft YaHei UI", "Segoe UI", system-ui, sans-serif);
    font-size: 13px;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
  }
  .wrap {
    max-width: 720px;
    margin: 0 auto;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 13px;
  }
  .header, .card {
    position: relative;
    border-radius: 20px;
    background: var(--card-bg);
    box-shadow: var(--shadow), inset 0 1px 0 var(--rim), inset 0 0 0 1px var(--rim);
    backdrop-filter: blur(18px) saturate(150%);
    -webkit-backdrop-filter: blur(18px) saturate(150%);
  }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 13px 16px;
  }
  .brand-wrap { display: flex; align-items: center; gap: 11px; min-width: 0; }
  .brand-icon {
    width: 36px; height: 36px; border-radius: 12px; object-fit: cover; flex-shrink: 0;
    box-shadow: 0 6px 16px -6px rgba(200, 118, 145, 0.55);
  }
  .brand { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .brand-title { font-size: 15px; font-weight: 700; color: var(--title-col); letter-spacing: 0.4px; white-space: nowrap; }
  .brand-sub { font-size: 9.5px; font-weight: 700; letter-spacing: 1.8px; color: var(--accent); opacity: 0.88; white-space: nowrap; }
  .header-right { display: flex; align-items: center; gap: 7px; flex-shrink: 0; }
  .pill {
    display: inline-flex; align-items: center; gap: 6px;
    font-size: 11px; font-weight: 600; padding: 5px 11px; border-radius: 999px;
    background: var(--sub-bg); box-shadow: inset 0 0 0 1px var(--rim); white-space: nowrap;
  }
  .pill-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--dot-off); }
  .pill.linked .pill-dot {
    background: var(--dot-on);
    box-shadow: 0 0 8px 2px rgba(111, 179, 125, 0.44);
  }
  .pill.linked { background: var(--accent-soft); color: var(--title-col); }
  .pill.offline { color: #f6959a; }
  :root[data-theme="light"] .pill.offline { color: #c44a42; }
  .icon-btn {
    border: 0; border-radius: 11px; padding: 6px 11px; font-size: 12px; font-weight: 600;
    font-family: inherit; cursor: pointer; white-space: nowrap; flex-shrink: 0;
    background: var(--sub-bg); color: var(--txt-main);
    box-shadow: inset 0 0 0 1px var(--rim);
    transition: transform 0.16s, background 0.16s;
  }
  .icon-btn:hover { background: var(--accent-soft); color: var(--title-col); transform: translateY(-1px); }
  .theme-btn {
    width: 31px; height: 31px; padding: 0; border: 0; border-radius: 11px;
    background: var(--sub-bg); color: var(--txt-main);
    box-shadow: inset 0 0 0 1px var(--rim);
    display: grid; place-items: center; cursor: pointer; flex-shrink: 0;
    transition: transform 0.16s, background 0.16s, color 0.16s;
  }
  .theme-btn:hover { background: var(--accent-soft); color: var(--title-col); transform: translateY(-1px); }
  .theme-btn svg { width: 13px; height: 13px; fill: none; stroke: currentColor; stroke-width: 1.65; stroke-linecap: round; stroke-linejoin: round; }
  .ico-sun { display: block; }
  .ico-moon { display: none; }
  :root[data-theme="light"] .ico-sun { display: none; }
  :root[data-theme="light"] .ico-moon { display: block; }
  .acc-stack {
    display: flex; flex-direction: column; margin-top: 2px;
    border-radius: 13px; padding: 3px 6px;
    background: var(--sub-bg); box-shadow: inset 0 0 0 1px var(--rim);
  }
  .acc-item + .acc-item { border-top: 1px solid var(--rim); margin-top: 2px; padding-top: 2px; }
  .accordion-head {
    width: 100%; border: 0; background: transparent; padding: 6px 5px; border-radius: 9px;
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    color: var(--txt-main); font-family: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer;
    transition: background 0.15s;
  }
  .accordion-head:hover { background: rgba(238, 143, 168, 0.12); }
  .accordion-right { display: inline-flex; align-items: center; gap: 7px; flex-shrink: 0; }
  .summary-chip {
    font-size: 11px; font-weight: 700; padding: 2.5px 9px; border-radius: 999px;
    background: var(--accent-soft); color: var(--title-col); white-space: nowrap;
  }
  .chev-ico {
    width: 12px; height: 12px; fill: none; stroke: var(--txt-sub); stroke-width: 1.8;
    stroke-linecap: round; stroke-linejoin: round; transition: transform 0.2s;
  }
  .acc-item.open .chev-ico { transform: rotate(180deg); }
  .accordion-body {
    padding: 7px 4px 6px;
    display: flex; flex-direction: column; gap: 6px;
  }
  .row-text { display: flex; flex-direction: column; gap: 1.5px; min-width: 0; }
  .row-hint { font-size: 10.5px; font-weight: 400; color: var(--txt-muted); line-height: 1.35; }
  .card {
    padding: 14px 16px;
    display: flex; flex-direction: column; gap: 11px;
  }
  .card.dimmed { opacity: 0.65; }
  .card-title-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .card-title { font-size: 13.5px; font-weight: 700; color: var(--txt-main); }
  .card-meta { font-size: 11px; color: var(--txt-muted); }
  .stat-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 9px; }
  .stat-box {
    background: var(--sub-bg); border-radius: 13px; padding: 9px 11px;
    box-shadow: inset 0 0 0 1px var(--rim);
  }
  .stat-k { font-size: 10.5px; color: var(--txt-muted); }
  .stat-v { font-size: 13px; font-weight: 700; margin-top: 2px; color: var(--txt-main); }
  .banner {
    padding: 10px 13px; border-radius: 14px; font-size: 12px; line-height: 1.5;
    background: rgba(232, 115, 95, 0.16); box-shadow: inset 0 0 0 1px rgba(232, 115, 95, 0.42);
    color: var(--txt-main);
  }
  .hidden { display: none !important; }
  .cta-btn {
    width: 100%; padding: 10px 14px; border: 0; border-radius: 13px; font-family: inherit;
    font-weight: 700; font-size: 13px; color: #fff; cursor: pointer;
    background: linear-gradient(135deg, var(--accent) 0%, var(--accent-deep) 100%);
    box-shadow: 0 9px 22px -9px rgba(200, 95, 118, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.4);
    transition: transform 0.16s, filter 0.16s;
  }
  .cta-btn:hover { transform: translateY(-1px); filter: brightness(1.03); }
  .action-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .mini-btn {
    padding: 8px 6px; border: 0; border-radius: 11px; font-family: inherit;
    font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap;
    background: var(--sub-bg); color: var(--txt-main);
    box-shadow: inset 0 0 0 1px var(--rim);
    transition: all 0.16s;
  }
  .mini-btn:hover { background: var(--accent-soft); color: var(--title-col); transform: translateY(-1px); }
  .switch-row {
    display: flex; align-items: center; justify-content: space-between;
    padding: 6px 6px; border-radius: 10px; cursor: pointer; font-weight: 600;
  }
  .switch-row:hover { background: rgba(238, 143, 168, 0.1); }
  .switch-pill {
    width: 38px; height: 21px; border-radius: 999px; position: relative;
    background: rgba(160, 140, 150, 0.34); transition: background 0.2s;
  }
  .switch-knob {
    position: absolute; top: 2.5px; left: 2.5px; width: 16px; height: 16px;
    border-radius: 50%; background: #fff; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.28);
    transition: transform 0.2s cubic-bezier(0.3, 1.2, 0.5, 1);
  }
  .switch-pill.on { background: var(--accent); }
  .switch-pill.on .switch-knob { transform: translateX(17px); }
  .sub-lbl { font-size: 11.5px; font-weight: 600; color: var(--txt-sub); margin-top: 2px; }
  .seg-row { display: flex; gap: 6px; }
  .seg-row button {
    flex: 1; height: 33px; border: 0; border-radius: 10px; font-family: inherit;
    background: var(--sub-bg); color: var(--txt-sub); font-size: 12px; font-weight: 600;
    cursor: pointer; box-shadow: inset 0 0 0 1px var(--rim); transition: all 0.16s;
  }
  .seg-row button:hover:not(.active) { background: var(--accent-soft); color: var(--title-col); }
  .seg-row button.active {
    background: linear-gradient(135deg, var(--accent) 0%, var(--accent-deep) 100%);
    color: #fff; box-shadow: 0 7px 16px -8px rgba(190, 95, 125, 0.72), inset 0 1px 0 rgba(255, 255, 255, 0.36);
  }
  .toast {
    position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%) translateY(18px);
    padding: 8px 16px; border-radius: 999px; font-size: 12px; font-weight: 600;
    opacity: 0; pointer-events: none; transition: all 0.2s ease; z-index: 99;
    background: rgba(62, 45, 54, 0.92); color: #fff;
    box-shadow: 0 12px 28px -10px rgba(60, 30, 45, 0.65);
  }
  .toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
  .toast.err { background: rgba(150, 42, 46, 0.94); }
</style>
</head>
<body>
<div class="wrap">
  <header class="header">
    <div class="brand-wrap">
      <img class="brand-icon" src="data:image/png;base64,${iconB64}" alt="" />
      <div class="brand">
        <div class="brand-title">爱弥斯桌宠 v1.0</div>
        <div class="brand-sub">AEMEATH DESKTOP</div>
      </div>
    </div>
    <div class="header-right">
      <span id="status-pill" class="pill offline"><span class="pill-dot"></span><span id="status-pill-text">检测中...</span></span>
      <button id="btn-theme" class="theme-btn" title="切换浅色 / 玫瑰深暮外观">
        <svg class="ico-moon" viewBox="0 0 16 16"><path d="M13.2 9.8A5.6 5.6 0 0 1 6.2 2.8a5.6 5.6 0 1 0 7 7z"/></svg>
        <svg class="ico-sun" viewBox="0 0 16 16"><circle cx="8" cy="8" r="2.8"/><path d="M8 1.6v1.6M8 12.8v1.6M1.6 8h1.6M12.8 8h1.6M3.5 3.5l1.1 1.1M11.4 11.4l1.1 1.1M12.5 3.5l-1.1 1.1M4.6 11.4l-1.1 1.1"/></svg>
      </button>
      <button id="btn-refresh" class="icon-btn" title="立即刷新">↻ 刷新</button>
    </div>
  </header>

  <div id="offline-banner" class="banner hidden">
    桌面端 <code>aemeath-desktop.exe</code> 当前未连上（127.0.0.1:47921），请启动桌宠后点击右上角刷新。
  </div>

  <!-- 1. 实时状态与快捷动作 -->
  <section class="card">
    <div class="stat-grid">
      <div class="stat-box"><div class="stat-k">当前形态</div><div id="val-form" class="stat-v">—</div></div>
      <div class="stat-box"><div class="stat-k">实时状态</div><div id="val-activity" class="stat-v">—</div></div>
      <div class="stat-box"><div class="stat-k">渲染帧率</div><div id="val-fps" class="stat-v">—</div></div>
    </div>
    <button id="btn-morph" class="cta-btn">✦ 切换形态</button>
  </section>

  <!-- 2. 桌宠实时操控台 -->
  <section id="pet-controls-card" class="card">
    <div class="card-title-row">
      <span class="card-title">桌宠设置</span>
      <span class="card-meta">即时同步</span>
    </div>
    <div class="switch-row" id="row-lock"><span>形态锁定</span><span id="sw-lock" class="switch-pill"><span class="switch-knob"></span></span></div>
    <div class="switch-row" id="row-patrol"><span>自动巡游</span><span id="sw-patrol" class="switch-pill"><span class="switch-knob"></span></span></div>
    <div class="switch-row" id="row-edge-outing"><span>侧边栏巡游</span><span id="sw-edge-outing" class="switch-pill"><span class="switch-knob"></span></span></div>
    <div class="switch-row" id="row-throw"><span>抛掷弹射</span><span id="sw-throw" class="switch-pill"><span class="switch-knob"></span></span></div>

    <div class="acc-stack">
      <div class="acc-item" data-acc="tuning">
        <button class="accordion-head" type="button" aria-expanded="false" data-acc-toggle="tuning">
          <span>体型与转化</span>
          <span class="accordion-right">
            <span id="summary-tuning" class="summary-chip">巨浪级 · 1/2</span>
            <svg class="chev-ico" viewBox="0 0 12 12"><path d="M2.5 4.3L6 7.8l3.5-3.5"/></svg>
          </span>
        </button>
        <div class="accordion-body hidden">
          <div class="sub-lbl">体型等级</div>
          <div class="seg-row" id="seg-scale">
            <button data-scale="0.75">轻波级</button>
            <button data-scale="1">巨浪级</button>
            <button data-scale="1.25">怒涛级</button>
            <button data-scale="1.5">海啸级</button>
          </div>
          <div class="sub-lbl">小爱上拉转化高度</div>
          <div class="seg-row" id="seg-lift">
            <button data-lift="0.25">1/4</button>
            <button data-lift="0.5">1/2</button>
            <button data-lift="0.75">3/4</button>
            <button data-lift="1">禁转化</button>
          </div>
        </div>
      </div>

      <div class="acc-item" data-acc="display">
        <button class="accordion-head" type="button" aria-expanded="false" data-acc-toggle="display">
          <span>显示与防误触</span>
          <span class="accordion-right">
            <span id="summary-display" class="summary-chip">置顶 · 正常</span>
            <svg class="chev-ico" viewBox="0 0 12 12"><path d="M2.5 4.3L6 7.8l3.5-3.5"/></svg>
          </span>
        </button>
        <div class="accordion-body hidden">
          <div class="switch-row" id="row-desktop-only">
            <div class="row-text"><span>仅在桌面显示</span><span class="row-hint">贴桌面层，全屏自动隐藏（防干扰插帧）</span></div>
            <span id="sw-desktop-only" class="switch-pill"><span class="switch-knob"></span></span>
          </div>
          <div class="switch-row" id="row-fs-ct">
            <div class="row-text"><span>全屏屏蔽鼠标</span><span id="hint-fs-ct" class="row-hint">全屏时忽略鼠标点击</span></div>
            <span id="sw-fs-ct" class="switch-pill"><span class="switch-knob"></span></span>
          </div>
          <div class="switch-row" id="row-always-ct">
            <div class="row-text"><span>全程屏蔽鼠标</span><span class="row-hint">始终忽略鼠标，可在此或托盘恢复</span></div>
            <span id="sw-always-ct" class="switch-pill"><span class="switch-knob"></span></span>
          </div>
        </div>
      </div>

      <div class="acc-item" data-acc="system">
        <button class="accordion-head" type="button" aria-expanded="false" data-acc-toggle="system">
          <span>语音与系统</span>
          <span class="accordion-right">
            <span id="summary-system" class="summary-chip">仅音效 · 纯本地</span>
            <svg class="chev-ico" viewBox="0 0 12 12"><path d="M2.5 4.3L6 7.8l3.5-3.5"/></svg>
          </span>
        </button>
        <div class="accordion-body hidden">
          <div class="switch-row" id="row-voice">
            <div class="row-text"><span>实时语音</span><span class="row-hint">本地语音合成，离线自动退回音效</span></div>
            <span id="sw-voice" class="switch-pill"><span class="switch-knob"></span></span>
          </div>
          <div class="sub-lbl">语音频率</div>
          <div class="seg-row" id="seg-voice-prob">
            <button data-voice-prob="0.25">25%</button>
            <button data-voice-prob="0.45">45%</button>
            <button data-voice-prob="0.75">75%</button>
            <button data-voice-prob="1">必说</button>
          </div>
          <div class="sub-lbl">AI 回复比例</div>
          <div class="seg-row" id="seg-ai-prob">
            <button data-ai-prob="0">纯本地</button>
            <button data-ai-prob="0.3">30%</button>
            <button data-ai-prob="0.6">60%</button>
            <button data-ai-prob="1">100%</button>
          </div>
          <div class="switch-row" id="row-quiet">
            <div class="row-text"><span>深夜静默</span><span class="row-hint">23:30–07:30 与全屏自动静音</span></div>
            <span id="sw-quiet" class="switch-pill"><span class="switch-knob"></span></span>
          </div>
          <div class="switch-row" id="row-sound"><span>提示音效</span><span id="sw-sound" class="switch-pill"><span class="switch-knob"></span></span></div>
          <div class="switch-row" id="row-autostart"><span>开机自启</span><span id="sw-autostart" class="switch-pill"><span class="switch-knob"></span></span></div>
        </div>
      </div>
    </div>
  </section>
</div>
<div id="toast" class="toast"></div>
<script>${jsCode}</script>
</body>
</html>
`;

const targets = [
  path.join(ROOT, "mcp-app-ui", "dist", "console.html"),
  path.join(os.homedir(), ".gemini", "config", "plugins", "aemeath-desktop", "mcp-server", "dist", "console.html"),
];

for (const out of targets) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html, "utf8");
  console.log(`[OK] Built MCP App single-file HTML -> ${out} (${(Buffer.byteLength(html, "utf8") / 1024).toFixed(1)} KB)`);
}
