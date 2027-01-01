# VoxVault — 纯离线本地音频工作站

**VoxVault** 是一款面向 Windows 11 开箱即用、**100% 纯离线零上传** 的本地音视频转文字、FFmpeg 音频工具箱与会议纪要快速预处理桌面客户端。基于 Telegram 开源轻量语音引擎 [TinyASR](https://github.com/dkaraush/tinyasr)（Apache-2.0）与可插拔 `IAsrEngine` 推理架构构建，彻底突破网页版 500MB 文件上限。

---

## 核心功能清单

### 模块 A：全能本地语音转文字
- **全格式无大小限制流式转写**：支持拖拽或浏览导入 `MP3, M4A, WAV, FLAC, OGG, OPUS, AAC, AMR` 以及 `MP4, WebM, MOV, MKV` 视频（自动提取音轨）。采用 **主进程 FFmpeg 拉取式（Pull-based）背压流控**（缓冲达高水位自动 `stdout.pause()`），数 GB 的多小时会议录像内存占用恒定在数 MB 级。
- **75 种语言与自动语种检测**：完整对接 `TelegramMessenger/TinyASR` 全部 37 个语音模型包（覆盖 75 种语言与书写变体，默认 `简体中文 zh-Hans`），支持开启 `3.7 MiB` 的 **TinyLID 自动语种识别** 与 `0.7 MiB` 的 **TinyPar 长文本自动分段**。
- **会议热词偏置（Context Biasing）**：原生接入 TinyASR v10 的 `tinyasr_file_set_context` / `tinyasr_session_set_context`，支持填入会议主题、参会人姓名与专业术语提高识别率。
- **实时麦克风听写**：基于 `AudioWorklet` 本机实时重采样至 16kHz 流式推理，边说边出字，停止后支持一键导出原始录音 `.wav`。
- **字幕生成与双语翻译**：智能合并词级时间戳，支持点击任意字幕跳转对应音视频位置，一键导出 `.txt`、`.srt`、`.vtt` 及逐条翻译后的 **双语上下对照 `.srt` / `.vtt`**。

### 模块 B：FFmpeg 音频工具箱
- **全格式互转与视频提音**：支持 `OPUS / MP3 / WAV / M4A / FLAC / OGG / AMR` 互相转换，以及 `MP4 / WebM / MOV` 视频一键提取 `MP3`。
- **可视化波形裁剪**：Canvas 高清波形包络渲染，点击移动起止游标并支持选中区间实时试听与精确裁剪导出。
- **音频压缩瘦身**：内置「会议人声极限瘦身 (32kbps Opus)」「标准语音分享 (64kbps MP3)」「高清播客归档 (128kbps M4A)」三档预设及自定义码率，直观展示压缩前后体积节省比例。

### 模块 C：会议转写工作流增强
- **一键「复制为 AI 会议纪要输入」**：零联网依赖，一键在逐字稿头部拼接结构化提示词（自动纠正同音错别字、提炼核心结论、输出待办事项与负责人 Markdown 表格）及会议元信息，方便直接粘贴给任意大模型。
- **可选 AI 直连总结**：设置页支持配置本地离线 Ollama（免 Key）或任意 OpenAI 兼容 API，客户端内一键流式（SSE）渲染并导出 `.md` 会议纪要；API Key 强制经由 **Electron `safeStorage`（Windows DPAPI）系统级加密保存**，绝不落盘明文 JSON。

### 可插拔推理引擎架构 (`IAsrEngine`)
- **默认引擎（`TinyAsrWasmEngine`）**：运行 INT4 量化 Zipformer 多线程 Relaxed-SIMD WebAssembly 内核。生产打包态通过 `protocol.registerSchemesAsPrivileged` + `protocol.handle('app', ...)` 注入 `COOP / COEP / CORP` 响应头，确保打包产物 `crossOriginIsolated === true` 并激活 `SharedArrayBuffer` 多线程加速。
- **高精度扩展引擎（`ExternalHighAccuracyEngine`）**：无需修改代码，可在「设置 → 可插拔语音推理引擎」一键切换至本地部署的 **Faster-Whisper / FunASR / SenseVoice**（支持本地 OpenAI Audio 兼容 HTTP 服务 `/v1/audio/transcriptions` 或本地 CLI 命令模板，自动按 10 分钟切片突破长音频限制）。

---

## 目录结构

```text
voxvault/
├── PROJECT.md                    # 项目核心边界与机器可读验收契约
├── start-dev.bat                 # Windows 双击一键开发态启动脚本
├── electron-builder.json5        # Windows 绿色免安装目录与便携 .exe 打包配置
├── scripts/
│   ├── setup-runtime.mjs         # 自动下载并校验官方 TinyASR WASM 运行时内核
│   ├── setup-ffmpeg.ps1          # 可选：为无全局 FFmpeg 的机器一键部署便携版 FFmpeg
│   ├── build-electron.mjs        # esbuild 主进程与 Preload 快速构建
│   └── dev.mjs                   # 本地 Vite + Electron 联调启动器
├── electron/
│   ├── main.ts                   # app:// 特权跨源隔离协议、媒体 Range 服务与 IPC 总线
│   ├── preload.ts                # contextBridge 安全桥接与 Electron 35 文件路径解析
│   └── services/
│       ├── ffmpegService.ts      # FFmpeg 探测、拉取式背压 PCM 流解码、互转/裁剪/压缩
│       ├── modelManager.ts       # HuggingFace / 国内镜像流式下载解压与离线包导入
│       ├── settingsStore.ts      # 配置持久化与 safeStorage 系统级密钥加密
│       ├── llmService.ts         # 可选流式会议纪要与分批字幕对齐翻译
│       └── externalAsrService.ts # Faster-Whisper / FunASR 本地 HTTP & CLI 切片桥接
├── src/
│   ├── engines/                  # IAsrEngine 接口、TinyASR 多线程 Worker 池与外部引擎适配器
│   ├── core/                     # 75 语种版本解析、词级时间戳断句 SRT/VTT、纪要 Prompt 组装
│   └── components/               # 语音转写工作台、会议纪要面板、音频工具箱、模型管理与设置
└── tests/                        # 核心算法单元测试与真实本机 FFmpeg 背压集成测试
```

---

## 快速开始（Windows 11 本地开发与打包）

### 1. 环境前置
- **Node.js**：`v20+`（推荐 `v22` / `v24`）
- **FFmpeg**：客户端启动时会自动扫描 `./resources/bin`、系统 `PATH` 及 Windows `WinGet` 安装目录。若本机尚未安装 FFmpeg，执行以下命令即可一键部署便携版到 `./resources/bin`：
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\setup-ffmpeg.ps1
  ```

### 2. 一键安装与启动
双击根目录 `start-dev.bat`，或在终端执行：
```powershell
npm install
npm run dev
```
> `npm install` 会自动触发 `scripts/setup-runtime.mjs` 拉取并校验官方 `tinyasr-mt-relaxed.wasm` 内核缓存至 `public/wasm/`（已被 `.gitignore` 忽略）。

### 3. 自动化测试与校验
```powershell
npm run verify
```

### 4. Windows 桌面打包（绿色免安装目录 / 便携单文件 `.exe`）
```powershell
# 输出 Windows 绿色免安装目录 -> release/win-unpacked/VoxVault.exe
npm run dist:dir

# 输出单文件便携版可执行程序 -> release/VoxVault-0.1.0-portable.exe
npm run dist:win
```

---

## 离线模型放置路径与纯断网部署指南

1. **默认模型存储目录**：
   - 标准安装/开发态：`%APPDATA%\voxvault\models\`（可在客户端顶部点击 **「离线模型管理 → 打开本地模型目录」** 一键直达）。
   - 绿色便携模式：若在打包后的 `VoxVault.exe` 同级新建 `portable-data` 文件夹，所有配置与模型将自动收口保存在 `./portable-data/models/`，可随 U 盘跨机器离线携带。
2. **首次配齐中文离线模型**：
   - 联网状态下打开「离线模型管理」，点击 **「一键配齐中文全套离线包」**（自动下载并解压 `silero_vad.onnx` 1.8MB + `zh.tzf` 37.2MB + `tinypar.tpar` 0.7MB + `tinylid.bin` 3.7MB；国内网络可在右上角切换 `HF-Mirror` 镜像源）。
   - **纯内网/无网导入**：在其他电脑从 `https://huggingface.co/TelegramMessenger/TinyASR/tree/main/models` 下载 `.tzf.gz` / `silero_vad.onnx.gz` 文件后，点击客户端 **「手动导入本地 .tzf.gz / 模型文件」** 即可自动校验解压入库，断网重启永久可用。
