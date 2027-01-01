# Aemeath Desktop

> 说明：本项目由 AI 辅助编写与调试，本人负责需求设计、实机测试与体验微调；像素精灵素材基于开源同人二创项目整理。

Windows 下的《鸣潮》爱弥斯桌面宠物，使用 Tauri v2 + Rust + Canvas 2D 制作。

包含两种形态：空中的「飞行雪绒」和地面任务栏上的 Q 版「小爱」。

## 下载使用

在右侧 [Releases](https://github.com/1kxifan/aemeath-desktop/releases) 页面下载 `Aemeath-Desktop-Pure.exe`（或压缩包），双击就能直接运行，不需要安装其他环境。

- 默认自带本地语录和 8-bit 提示音，不联网、不监听端口，也不包含任何 API Key。
- 仅支持 Windows 10 / 11（需要系统自带的 WebView2，Win11 默认已有）。

## 主要功能

- **双形态切换**：把飞行雪绒拖到任务栏附近会变成地面小爱；把小爱往上拎一定高度（右键可调 `1/4`、`1/2`、`3/4` 或关闭）会变回飞行雪绒，双击也可以切换。
- **拖拽与抛掷**：小爱形态下拎起来甩出去会有抛物线和撞墙弹跳效果，右键可开关。
- **贴边与巡游**：把飞行雪绒拖到屏幕左右边缘会歪头藏一半身子，平时会在桌面巡游并躲开鼠标。
- **防打扰设置**：支持「仅在桌面显示」（全屏游戏或看视频时自动隐藏）、屏蔽鼠标点击、深夜静音。
- **多屏与缩放**：支持多显示器拖放和 100%–200% 缩放，提供亮色/暗色两套设置面板。

## 可选：接入自己的 AI 或本地语音

如果想让爱弥斯随机生成回复或开口说话，可以右键打开设置 -> 语音与系统 -> AI 与语音接口：

- **AI 回复**：填入任意 OpenAI 兼容接口（如 DeepSeek、Ollama 等）的 Base URL、模型名和 API Key 即可。Key 只存在本机的 `%USERPROFILE%\.aemeath-desktop\local_secrets.json`，不会上传。
- **本地语音**：如果你本机自己搭了 GPT-SoVITS（默认 `http://127.0.0.1:9880`），在 `local_secrets.json` 里填好参考音频路径即可启用；服务没开时会自动退回提示音。

## 自行编译

需要 Windows 10 / 11、Node.js 20+ 和 Rust 工具链。

```powershell
npm install

# 构建纯净桌宠版 -> dist-release/Aemeath-Desktop-Pure.exe
npm run build:pure
```

*(源码同时包含用于个人 Antigravity 联动的 `agent` 构建分支，普通使用选 `pure` 即可。)*

## 版权说明

- 代码与 8-bit 音效基于 [MIT License](./LICENSE) 开源，衍生来源见 [NOTICE.md](./NOTICE.md)。
- 角色形象与像素素材为《鸣潮》（库洛游戏）非官方同人二创，仅供个人桌面娱乐和学习，请勿用于商业用途。
- 仓库不包含任何官方游戏语音或受版权保护的音频。
