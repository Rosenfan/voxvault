import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderOpen,
  Globe,
  HardDriveDownload,
  Loader2,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { DownloadProgressPayload, LocalModelStatus } from '../../electron/services/modelManager';
import type { PublicAppSettings } from '../../electron/services/settingsStore';

interface Props {
  open: boolean;
  onClose: () => void;
  settings: PublicAppSettings;
  onUpdateSettings: (patch: Partial<PublicAppSettings>) => Promise<void>;
  onModelsChanged: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

export const ModelManagerModal: React.FC<Props> = ({
  open,
  onClose,
  settings,
  onUpdateSettings,
  onModelsChanged,
}) => {
  const [modelsDir, setModelsDir] = useState('');
  const [items, setItems] = useState<LocalModelStatus[]>([]);
  const [query, setQuery] = useState('');
  const [progressMap, setProgressMap] = useState<Record<string, DownloadProgressPayload>>({});
  const [busyMessage, setBusyMessage] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const refresh = async () => {
    const res = await window.voxvault.listModels();
    setModelsDir(res.modelsDir);
    setItems(res.items);
  };

  useEffect(() => {
    if (!open) return;
    refresh().catch((e) => setErrorMsg(e.message));
    const unsub = window.voxvault.onModelDownloadProgress((p) => {
      setProgressMap((prev) => ({ ...prev, [p.fileName]: p }));
      if (p.phase === 'done' || p.phase === 'error') {
        refresh().then(onModelsChanged).catch(() => {});
      }
    });
    return unsub;
  }, [open]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.fileName.toLowerCase().includes(q) ||
        i.titleZh.toLowerCase().includes(q) ||
        i.languages.some((l) => l.toLowerCase().includes(q)),
    );
  }, [items, query]);

  const helperItems = filteredItems.filter((i) => i.isHelper);
  const speechItems = filteredItems.filter((i) => !i.isHelper);

  const handleDownload = async (fileName: string) => {
    setErrorMsg('');
    try {
      await window.voxvault.downloadModel(fileName);
      await refresh();
      onModelsChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setProgressMap((prev) => {
        const copy = { ...prev };
        delete copy[fileName];
        return copy;
      });
    }
  };

  const handleQuickSetupChinesePack = async () => {
    setErrorMsg('');
    setBusyMessage('正在一键配置中文离线套装（Silero VAD + 简体/繁体中文 + TinyPar 分段 + TinyLID 自动语种）...');
    try {
      const targets = ['silero_vad.onnx', 'zh.tzf', 'tinypar.tpar', 'tinylid.bin'];
      for (const name of targets) {
        const found = items.find((i) => i.fileName === name);
        if (!found?.installed) {
          await window.voxvault.downloadModel(name);
        }
      }
      await refresh();
      onModelsChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMessage('');
    }
  };

  const handleImportLocal = async () => {
    setErrorMsg('');
    try {
      const imported = await window.voxvault.importModelsDialog();
      if (imported.length > 0) {
        await refresh();
        onModelsChanged();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (fileName: string) => {
    setErrorMsg('');
    try {
      await window.voxvault.deleteModel(fileName);
      await refresh();
      onModelsChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  if (!open) return null;

  const renderRow = (item: LocalModelStatus) => {
    const prog = progressMap[item.fileName];
    const isDownloading = prog && (prog.phase === 'downloading' || prog.phase === 'unpacking');
    const pct = prog && prog.totalBytes > 0 ? Math.min(100, Math.round((prog.downloadedBytes / prog.totalBytes) * 100)) : 0;

    return (
      <div
        key={item.fileName}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3 hover:border-slate-700 transition"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-medium text-slate-100 text-sm">{item.titleZh}</span>
            <code className="rounded bg-slate-800 px-1.5 py-0.5 text-xs text-indigo-300">{item.gzFileName}</code>
            {item.installed && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-400 border border-emerald-500/30">
                <CheckCircle2 className="w-3 h-3" />
                离线就绪 ({formatBytes(item.installedSizeBytes)})
              </span>
            )}
          </div>
          <div className="text-xs text-slate-400 mt-1 truncate">
            支持代码：{item.languages.join(', ')} · 下载体积约 {item.approxSizeMb.toFixed(1)} MiB
          </div>
          {isDownloading && (
            <div className="mt-2">
              <div className="flex justify-between text-xs text-indigo-300 mb-1">
                <span>{prog.phase === 'unpacking' ? '正在解压校验...' : `正在下载 ${pct}%`}</span>
                <span>{formatBytes(prog.downloadedBytes)} / {formatBytes(prog.totalBytes)}</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                <div className="h-full bg-indigo-500 transition-all duration-150" style={{ width: `${pct}%` }} />
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isDownloading ? (
            <button
              onClick={() => window.voxvault.cancelModelDownload(item.fileName)}
              className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20 cursor-pointer"
            >
              取消
            </button>
          ) : item.installed ? (
            <button
              onClick={() => handleDelete(item.fileName)}
              title="删除本地模型"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs text-slate-300 hover:border-rose-500/50 hover:text-rose-300 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              移除
            </button>
          ) : (
            <button
              onClick={() => handleDownload(item.fileName)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              下载离线包
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100 flex items-center gap-2">
              <HardDriveDownload className="w-5 h-5 text-indigo-400" />
              离线模型管理器 (Telegram TinyASR INT4)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              模型解压后持久化保存在本机磁盘，完全断网下可随时重启客户端并离线转写。
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 bg-slate-900/40 px-6 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleQuickSetupChinesePack}
              disabled={Boolean(busyMessage)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
            >
              {busyMessage ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              一键配齐中文全套离线包
            </button>

            <button
              onClick={handleImportLocal}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-indigo-400" />
              手动导入本地 .tzf.gz / 模型文件
            </button>

            {modelsDir && (
              <button
                onClick={() => window.voxvault.openPath(modelsDir)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:border-slate-700 cursor-pointer"
                title={modelsDir}
              >
                <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                打开本地模型目录
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Globe className="w-3.5 h-3.5 text-slate-400" />
            <span className="text-xs text-slate-400">下载源：</span>
            <select
              value={settings.hfMirror}
              onChange={(e) => onUpdateSettings({ hfMirror: e.target.value as PublicAppSettings['hfMirror'] })}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200"
            >
              <option value="https://huggingface.co">HuggingFace 官方直连</option>
              <option value="https://hf-mirror.com">HF-Mirror 国内加速镜像</option>
            </select>
          </div>
        </div>

        {busyMessage && (
          <div className="bg-indigo-500/10 border-b border-indigo-500/20 px-6 py-2 text-xs text-indigo-300 flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            {busyMessage}
          </div>
        )}

        {errorMsg && (
          <div className="bg-rose-500/10 border-b border-rose-500/30 px-6 py-2 text-xs text-rose-300">
            {errorMsg}
          </div>
        )}

        {/* Search */}
        <div className="px-6 pt-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索 75 种语言名称、ISO 代码（如 zh, en, ja, yue, ko, fr）或模型文件名..."
              className="w-full rounded-xl border border-slate-800 bg-slate-900/90 pl-9 pr-4 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>

        {/* Model List */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
          {helperItems.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2.5">
                基础与智能辅助组件（VAD 必选 · TinyLID 自动语种 · TinyPar 自动分段）
              </h3>
              <div className="space-y-2">{helperItems.map(renderRow)}</div>
            </div>
          )}

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2.5">
              多语言离线识别包（共 {speechItems.length} 个模型包 · 覆盖 75 种语言与变体）
            </h3>
            <div className="space-y-2">{speechItems.map(renderRow)}</div>
          </div>
        </div>
      </div>
    </div>
  );
};
