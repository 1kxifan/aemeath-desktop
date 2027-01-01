# Aemeath Desktop 开源里程碑清单

## Windows 端 M5 开源解耦与打磨（已完成）

- [x] **一套源码双版本编译解耦**
  - Cargo feature `agy-bridge`（默认）与 `--no-default-features`（Pure 纯净版）+ `VITE_EDITION=pure|agent`；
  - Pure 版在编译期彻底剥离 `ls_client`、`server`（零 `:47921` 端口监听）、悬浮派活 `drop` 窗、反重力托盘项与辅助 CLI 二进制。
- [x] **开源通用化与隐私清理**
  - 设置面板「语音与系统」内置脱敏的「AI 与语音接口」表单，支持普通用户自填 OpenAI/DeepSeek 兼容 API，摘要胶囊按真实就绪态展示；
  - 全部 `scripts/` 辅助脚本去除本机硬编码路径；补齐 `.gitignore`、`LICENSE`、`README.md` 与 `scripts/build_releases.ps1`。
- [x] **全分辨率、多显示器与运行中热切 DPI 适配**
  - `win_monitor.rs` 按窗口/鼠标所在显示器动态查询 `GetMonitorInfoW.rcWork`，支持副屏拖拽/贴边/任务栏，并按同屏全屏判定避免主屏游戏误伤副屏桌宠；
  - `patrol.ts`、`throwPhysics.ts`、`main.ts` 全部物理速度、重力与判定阈值按 `scaleFactor` 归一；
  - 全屏隐藏期间彻底停掉前端 `rAF`/IPC 与后端键盘扫描（0% 干扰与开销）。
- [x] **原生勾选托盘菜单与全界面文字精简**
  - 系统托盘全部开关与档位升级为原生 `CheckMenuItem` 实时同步勾选状态；
  - 新增「侧边栏巡游（`edgeDockOuting`）」独立开关，深夜静默统一覆盖语音与 8-bit 音效。
