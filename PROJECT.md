# VoxVault — 纯离线本地音视频转写与音频工作站

## 1. Core Purpose & Non-Goals
- **目标用户与核心痛点**：面向注重隐私与长录音处理效率的 Windows 11 个人与会议用户，解决网页端转写 500MB 体积上限、云端上传泄密风险及会议逐字稿转纪要繁琐的痛点。
- **核心边界**：100% 本地离线可运行（全格式流式音视频转文字 + 实时麦克风听写 + FFmpeg 音频互转/裁剪/压缩 + 一键带结构化 Prompt 复制会议纪要输入 + 可选加密直连 LLM）。
- **明确不做（Non-Goals）**：不内置任何强制云端账号或遥测上传；不把模型权重（`.tzf.gz`）、WASM/FFmpeg 二进制或测试音频提交进代码仓库；不在默认安装包捆绑数 GB 的 Python/CUDA 运行时。

## 2. Module Map
- `electron/`：主进程（`app://` 特权协议与 COOP/COEP/CORP 跨源隔离头注入、`safeStorage` 密钥加密存储、FFmpeg 拉取式背压流式解码与音频工具箱、离线模型下载解压与本地包导入、可选 LLM 与外部引擎桥接）。
- `src/engines/`：可插拔 `IAsrEngine` 推理层（默认 `tinyasr/` 多线程 Relaxed-SIMD Web Worker 池与 `tinylid` 自动语种识别；扩展 `external/` 对接本地 Faster-Whisper / FunASR 高精度会议模式）。
- `src/core/`：75 语种映射表、词级时间戳智能断句与单/双语 `.txt`/`.srt`/`.vtt` 生成器、结构化 AI 会议纪要 Prompt 组装器。
- `src/components/`：三大核心工作台（语音转文字与实时听写、会议纪要增强面板、FFmpeg 可视化音频工具箱、离线模型与设置管理）。
- `tests/`：无 Mock 核心算法测试与本机真实 FFmpeg / WASM 集成校验。

## 3. Decisions & Rejected Ideas
- **选用 Electron + `app://` 特权协议 + TinyASR 多线程 WASM**：替代需本机安装 ~5GB MSVC/Rust 编译链的 Tauri，生产态通过 `protocol.handle('app', ...)` 强制注入 `COOP/COEP/CORP` 确保 `crossOriginIsolated === true` 开启 `SharedArrayBuffer` 4 线程加速。
- **拉取式（Pull-based）FFmpeg PCM 背压流控**：拒绝主进程无节制 `send` 推送音频块，改为渲染端消费完一块再 `invoke` 拉取下一块、主进程缓冲超阈值自动 `stdout.pause()`，恒定低内存处理 GB 级长视频。
- **可插拔引擎替代单一硬编码**：保留 TinyASR 35MB 极速轻量默认体验（辅以原生热词偏置 `set_context`），同时开放 `ExternalAsrAdapter` 按需挂载本地高精度模型。
- **敏感凭据安全**：拒绝明文 JSON 落盘 API Key，统一经 Electron `safeStorage` 系统级加密存储。

## 4. Verification
- Verify: `npm run verify`
