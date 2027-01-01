import React, { useCallback, useEffect, useState } from 'react';
import {
  Cpu,
  HardDriveDownload,
  Mic,
  Settings,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type { PublicAppSettings } from '../electron/services/settingsStore';
import type { FfmpegBinaryInfo } from '../electron/services/ffmpegService';
import type { LocalModelStatus } from '../electron/services/modelManager';
import { engineRegistry } from './engines/engineRegistry';
import type { EngineRuntimeStatus } from './engines/types';
import { TranscribeStudio } from './components/TranscribeStudio';
import { AudioToolbox } from './components/AudioToolbox';
import { SettingsPanel } from './components/SettingsPanel';
import { ModelManagerModal } from './components/ModelManagerModal';

type MainTab = 'transcribe' | 'toolbox' | 'settings';

export default function App() {
  const [activeTab, setActiveTab] = useState<MainTab>('transcribe');
  const [settings, setSettings] = useState<PublicAppSettings | null>(null);
  const [ffmpegInfo, setFfmpegInfo] = useState<FfmpegBinaryInfo | null>(null);
  const [models, setModels] = useState<LocalModelStatus[]>([]);
  const [modelsDir, setModelsDir] = useState('');
  const [engineStatus, setEngineStatus] = useState<EngineRuntimeStatus | null>(null);
  const [modelModalOpen, setModelModalOpen] = useState(false);

  const refreshModelsAndEngine = useCallback(async (currentSettings?: PublicAppSettings) => {
    if (!window.voxvault) return;
    const listRes = await window.voxvault.listModels();
    setModels(listRes.items);
    setModelsDir(listRes.modelsDir);

    const activeId = currentSettings?.activeEngineId ?? settings?.activeEngineId ?? 'tinyasr-wasm';
    const eng = engineRegistry.get(activeId);
    const st = await eng.getStatus();
    setEngineStatus(st);
  }, [settings?.activeEngineId]);

  const refreshFfmpeg = useCallback(async () => {
    if (!window.voxvault) return;
    const ff = await window.voxvault.getFfmpegStatus();
    setFfmpegInfo(ff);
  }, []);

  useEffect(() => {
    if (!window.voxvault) return;
    (async () => {
      const s = await window.voxvault.getSettings();
      setSettings(s);
      await Promise.all([refreshFfmpeg(), refreshModelsAndEngine(s)]);
    })();
  }, []);

  const handleUpdateSettings = async (patch: Record<string, unknown>) => {
    if (!window.voxvault) return;
    const updated = await window.voxvault.updateSettings(patch);
    setSettings(updated);
    await refreshModelsAndEngine(updated);
    if ('ffmpegCustomPath' in patch) {
      await refreshFfmpeg();
    }
  };

  const installedCount = models.filter((m) => m.installed).length;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Top Studio Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur-md">
        <div className="mx-auto max-w-7xl px-5 py-3 flex flex-wrap items-center justify-between gap-4">
          {/* Brand */}
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 shadow-lg shadow-indigo-600/25">
              <Mic className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-base tracking-tight text-white">VoxVault</span>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                  <ShieldCheck className="w-3 h-3" />
                  100% 纯离线零上传
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                本地音视频转文字 · FFmpeg 音频工具箱 · 会议纪要预处理工作站
              </p>
            </div>
          </div>

          {/* Primary Navigation Tabs */}
          <nav className="flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/80 p-1">
            <button
              onClick={() => setActiveTab('transcribe')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                activeTab === 'transcribe'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              语音转文字 & 会议纪要
            </button>
            <button
              onClick={() => setActiveTab('toolbox')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                activeTab === 'toolbox'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Wrench className="w-3.5 h-3.5" />
              音频工具箱
            </button>
            <button
              onClick={() => setActiveTab('settings')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              设置与引擎扩展
            </button>
          </nav>

          {/* Engine & Offline Model Status Pills */}
          <div className="flex items-center gap-2">
            {settings && (
              <button
                onClick={() => setActiveTab('settings')}
                title={engineStatus?.detail || ''}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:border-slate-700 cursor-pointer"
              >
                <Cpu className="w-3.5 h-3.5 text-indigo-400" />
                <span>
                  {settings.activeEngineId === 'tinyasr-wasm'
                    ? `TinyASR (${engineStatus?.threads || 1}线程 SIMD)`
                    : '高精度会议引擎'}
                </span>
              </button>
            )}

            <button
              onClick={() => setModelModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25 cursor-pointer"
            >
              <HardDriveDownload className="w-3.5 h-3.5 text-indigo-400" />
              离线模型管理 ({installedCount})
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-5 py-6">
        {!settings ? (
          <div className="flex h-64 items-center justify-center text-sm text-slate-400">
            正在初始化本地工作站配置...
          </div>
        ) : activeTab === 'transcribe' ? (
          <TranscribeStudio
            settings={settings}
            models={models}
            onUpdateSettings={handleUpdateSettings}
            onOpenModelManager={() => setModelModalOpen(true)}
            onOpenSettings={() => setActiveTab('settings')}
            onModelsChanged={() => refreshModelsAndEngine(settings)}
          />
        ) : activeTab === 'toolbox' ? (
          <AudioToolbox />
        ) : (
          <SettingsPanel
            settings={settings}
            ffmpegInfo={ffmpegInfo}
            modelsDir={modelsDir}
            onUpdateSettings={handleUpdateSettings}
            onRefreshFfmpeg={refreshFfmpeg}
          />
        )}
      </main>

      {/* Footer Telemetry Bar */}
      <footer className="border-t border-slate-900 bg-slate-950 px-5 py-2.5 text-[11px] text-slate-500">
        <div className="mx-auto max-w-7xl flex flex-wrap items-center justify-between gap-2">
          <span>
            引擎隔离态：{globalThis.crossOriginIsolated ? 'COOP/COEP 跨源隔离已开启 (SharedArrayBuffer 多线程)' : '标准单线程模式'}
            {' · '}
            FFmpeg：{ffmpegInfo?.available ? `已连接 (${ffmpegInfo.source})` : '未检测到（请运行 scripts/setup-ffmpeg.ps1）'}
          </span>
          <span>Apache-2.0 · 本地零上传隐私架构</span>
        </div>
      </footer>

      {settings && (
        <ModelManagerModal
          open={modelModalOpen}
          onClose={() => setModelModalOpen(false)}
          settings={settings}
          onUpdateSettings={handleUpdateSettings}
          onModelsChanged={() => refreshModelsAndEngine(settings)}
        />
      )}
    </div>
  );
}
