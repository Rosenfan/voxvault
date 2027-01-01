import React, { useState } from 'react';
import {
  Check,
  Cpu,
  FolderOpen,
  KeyRound,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import type { PublicAppSettings } from '../../electron/services/settingsStore';
import { DEFAULT_MEETING_PROMPT_TEMPLATE } from '../core/meetingPrompt';
import type { FfmpegBinaryInfo } from '../../electron/services/ffmpegService';

interface Props {
  settings: PublicAppSettings;
  ffmpegInfo: FfmpegBinaryInfo | null;
  modelsDir: string;
  onUpdateSettings: (patch: Record<string, unknown>) => Promise<void>;
  onRefreshFfmpeg: () => Promise<void>;
}

export const SettingsPanel: React.FC<Props> = ({
  settings,
  ffmpegInfo,
  modelsDir,
  onUpdateSettings,
  onRefreshFfmpeg,
}) => {
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [extApiKeyInput, setExtApiKeyInput] = useState('');
  const [savedBanner, setSavedBanner] = useState('');
  const [errBanner, setErrBanner] = useState('');

  const flashSaved = (msg: string) => {
    setErrBanner('');
    setSavedBanner(msg);
    setTimeout(() => setSavedBanner(''), 2500);
  };

  const handleSaveLlmConfig = async () => {
    try {
      const patch: Record<string, unknown> = {
        llmBaseUrl: settings.llmBaseUrl,
        llmModel: settings.llmModel,
        meetingPromptTemplate: settings.meetingPromptTemplate,
      };
      if (apiKeyInput.trim()) {
        patch.llmApiKey = apiKeyInput.trim();
      }
      await onUpdateSettings(patch);
      setApiKeyInput('');
      flashSaved('AI 接口与加密密钥配置已保存');
    } catch (err) {
      setErrBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveExternalEngine = async () => {
    try {
      const patch: Record<string, unknown> = {
        activeEngineId: settings.activeEngineId,
        externalAsrMode: settings.externalAsrMode,
        externalAsrEndpoint: settings.externalAsrEndpoint,
        externalAsrModel: settings.externalAsrModel,
        externalAsrCliTemplate: settings.externalAsrCliTemplate,
      };
      if (extApiKeyInput.trim()) {
        patch.externalAsrApiKey = extApiKeyInput.trim();
      }
      await onUpdateSettings(patch);
      setExtApiKeyInput('');
      flashSaved('可插拔推理引擎配置已保存');
    } catch (err) {
      setErrBanner(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      {savedBanner && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-3 text-xs text-emerald-300 flex items-center gap-2">
          <Check className="w-4 h-4" />
          {savedBanner}
        </div>
      )}
      {errBanner && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/15 px-4 py-3 text-xs text-rose-300">
          {errBanner}
        </div>
      )}

      {/* 1. Pluggable ASR Engine Configuration */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Cpu className="w-5 h-5 text-indigo-400" />
          <div>
            <h3 className="text-sm font-semibold text-slate-100">可插拔语音推理引擎架构 (IAsrEngine)</h3>
            <p className="text-xs text-slate-400">
              默认运行零外部依赖的轻量 TinyASR 多线程 SIMD 引擎；当需要极高中文会议准确率时，可无缝切换挂载本地 Faster-Whisper / FunASR。
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            onClick={() => onUpdateSettings({ activeEngineId: 'tinyasr-wasm' })}
            className={`text-left rounded-xl border p-4 transition cursor-pointer ${
              settings.activeEngineId === 'tinyasr-wasm'
                ? 'border-indigo-500 bg-indigo-500/15 text-slate-100'
                : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
            }`}
          >
            <div className="font-semibold text-sm">轻量极速模式 — TinyASR (默认推荐)</div>
            <div className="text-xs text-slate-400 mt-1">
              内置 ~35MB INT4 模型 · SharedArrayBuffer 多线程 SIMD · 支持 75 语种、实时麦克风与热词偏置。
            </div>
          </button>

          <button
            onClick={() => onUpdateSettings({ activeEngineId: 'external-high-accuracy' })}
            className={`text-left rounded-xl border p-4 transition cursor-pointer ${
              settings.activeEngineId === 'external-high-accuracy'
                ? 'border-indigo-500 bg-indigo-500/15 text-slate-100'
                : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
            }`}
          >
            <div className="font-semibold text-sm">高精度会议模式 — Faster-Whisper / FunASR</div>
            <div className="text-xs text-slate-400 mt-1">
              对接本机部署的 Faster-Whisper / FunASR / SenseVoice 服务或 CLI，自动按 10 分钟切片突破长音频限制。
            </div>
          </button>
        </div>

        {settings.activeEngineId === 'external-high-accuracy' && (
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-4">
            <div className="flex items-center gap-3">
              <label className="text-xs text-slate-400">接入方式：</label>
              <select
                value={settings.externalAsrMode}
                onChange={(e) => onUpdateSettings({ externalAsrMode: e.target.value })}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
              >
                <option value="openai-http">本地 OpenAI Audio 兼容 HTTP 服务 (/v1/audio/transcriptions)</option>
                <option value="local-cli">本地命令行可执行程序模板 (CLI)</option>
              </select>
            </div>

            {settings.externalAsrMode === 'openai-http' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">本地推理服务端点 URL</label>
                  <input
                    type="text"
                    value={settings.externalAsrEndpoint}
                    onChange={(e) => onUpdateSettings({ externalAsrEndpoint: e.target.value })}
                    placeholder="http://127.0.0.1:8000/v1/audio/transcriptions"
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">模型标识 (Model)</label>
                  <input
                    type="text"
                    value={settings.externalAsrModel}
                    onChange={(e) => onUpdateSettings({ externalAsrModel: e.target.value })}
                    placeholder="Systran/faster-whisper-large-v3 或 SenseVoiceSmall"
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">
                    可选鉴权密钥（系统级 safeStorage 加密存储 {settings.hasExternalAsrApiKey ? '· 已配置' : '· 本地免密可留空'}）
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={extApiKeyInput}
                      onChange={(e) => setExtApiKeyInput(e.target.value)}
                      placeholder="若本地服务开启了鉴权，在此输入新密钥覆盖"
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
                    />
                    {settings.hasExternalAsrApiKey && (
                      <button
                        onClick={() => onUpdateSettings({ clearExternalAsrApiKey: true })}
                        className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                      >
                        清除
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  本地 CLI 命令模板（支持占位符 <code>{'{input}'}</code>, <code>{'{output_dir}'}</code>, <code>{'{output_srt}'}</code>, <code>{'{lang}'}</code>）
                </label>
                <input
                  type="text"
                  value={settings.externalAsrCliTemplate}
                  onChange={(e) => onUpdateSettings({ externalAsrCliTemplate: e.target.value })}
                  placeholder='faster-whisper-xxl {input} --language {lang} --output_format srt --output_dir {output_dir}'
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-mono text-slate-100"
                />
              </div>
            )}

            <button
              onClick={handleSaveExternalEngine}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 cursor-pointer"
            >
              保存高精度引擎配置
            </button>
          </div>
        )}
      </div>

      {/* 2. Optional LLM Connection & Encrypted Key Storage */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-amber-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-100">可选 AI 会议纪要直连与字幕逐条翻译 (OpenAI 兼容 API)</h3>
              <p className="text-xs text-slate-400">
                未配置时完全不影响纯离线语音转写与「一键带 Prompt 复制」。API Key 强制使用 Electron safeStorage 系统级加密存储，绝不落盘明文。
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400">快速填入预设：</span>
          <button
            onClick={() => onUpdateSettings({ llmBaseUrl: 'http://127.0.0.1:11434/v1', llmModel: 'qwen2.5:7b' })}
            className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700 cursor-pointer"
          >
            本地离线 Ollama (免 Key)
          </button>
          <button
            onClick={() => onUpdateSettings({ llmBaseUrl: 'https://api.deepseek.com/v1', llmModel: 'deepseek-chat' })}
            className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700 cursor-pointer"
          >
            DeepSeek API
          </button>
          <button
            onClick={() => onUpdateSettings({ llmBaseUrl: 'https://api.openai.com/v1', llmModel: 'gpt-4o-mini' })}
            className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700 cursor-pointer"
          >
            OpenAI 官方
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Base URL</label>
            <input
              type="text"
              value={settings.llmBaseUrl}
              onChange={(e) => onUpdateSettings({ llmBaseUrl: e.target.value })}
              placeholder="https://api.openai.com/v1 或 http://127.0.0.1:11434/v1"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Model 模型名称</label>
            <input
              type="text"
              value={settings.llmModel}
              onChange={(e) => onUpdateSettings({ llmModel: e.target.value })}
              placeholder="gpt-4o-mini / deepseek-chat / qwen2.5:7b"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            />
          </div>
        </div>

        <div>
          <label className="flex items-center gap-1.5 text-xs text-slate-300 mb-1">
            <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
            API Key
            {settings.hasLlmApiKey && (
              <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                <ShieldCheck className="w-3 h-3" />
                已加密存储 ({settings.llmApiKeyHint})
              </span>
            )}
          </label>
          <div className="flex gap-2">
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={settings.hasLlmApiKey ? '如需更换请输入新的 API Key（本地 Ollama 可留空）' : '输入 API Key（经 Windows DPAPI / safeStorage 加密保存）'}
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            />
            {settings.hasLlmApiKey && (
              <button
                onClick={() => onUpdateSettings({ clearLlmApiKey: true }).then(() => flashSaved('已清除本地加密保存的 API Key'))}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300 hover:bg-rose-500/20 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                清除密钥
              </button>
            )}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs text-slate-300">「复制为 AI 会议纪要输入」与直连总结的结构化 Prompt 模板</label>
            <button
              onClick={() => onUpdateSettings({ meetingPromptTemplate: DEFAULT_MEETING_PROMPT_TEMPLATE })}
              className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              恢复默认模板
            </button>
          </div>
          <textarea
            rows={7}
            value={settings.meetingPromptTemplate}
            onChange={(e) => onUpdateSettings({ meetingPromptTemplate: e.target.value })}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-slate-200 leading-relaxed"
          />
        </div>

        <button
          onClick={handleSaveLlmConfig}
          className="rounded-xl bg-indigo-600 px-5 py-2 text-xs font-medium text-white hover:bg-indigo-500 cursor-pointer"
        >
          保存 AI 与 Prompt 设置
        </button>
      </div>

      {/* 3. FFmpeg & Offline Storage */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Wrench className="w-5 h-5 text-emerald-400" />
          <div>
            <h3 className="text-sm font-semibold text-slate-100">底层音视频引擎 (FFmpeg) 与离线数据目录</h3>
            <p className="text-xs text-slate-400">
              自动探测便携目录 resources/bin、系统 PATH 与 WinGet 安装包。
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">FFmpeg 状态：</span>
            <span className={ffmpegInfo?.available ? 'text-emerald-400 font-medium' : 'text-rose-400 font-medium'}>
              {ffmpegInfo?.available ? `已就绪 (${ffmpegInfo.source})` : '未检测到 FFmpeg'}
            </span>
          </div>
          {ffmpegInfo?.ffmpegPath && (
            <div className="text-slate-400 break-all">
              路径：<code className="text-slate-200">{ffmpegInfo.ffmpegPath}</code>
            </div>
          )}
          {ffmpegInfo?.versionLine && (
            <div className="text-slate-500 truncate">{ffmpegInfo.versionLine}</div>
          )}
        </div>

        <div className="flex gap-2 items-end">
          <div className="flex-1">
            <label className="block text-xs text-slate-400 mb-1">自定义 FFmpeg 目录或可执行文件路径（留空则自动探测）</label>
            <input
              type="text"
              value={settings.ffmpegCustomPath}
              onChange={(e) => onUpdateSettings({ ffmpegCustomPath: e.target.value })}
              placeholder="例如 ./resources/bin"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            />
          </div>
          <button
            onClick={onRefreshFfmpeg}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-700 cursor-pointer"
          >
            重新检测
          </button>
        </div>

        {modelsDir && (
          <div className="flex items-center justify-between pt-2 border-t border-slate-800/80">
            <div className="text-xs text-slate-400 truncate pr-4">
              离线模型持久化目录：<code className="text-slate-200">{modelsDir}</code>
            </div>
            <button
              onClick={() => window.voxvault.openPath(modelsDir)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700 shrink-0 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
              打开目录
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
