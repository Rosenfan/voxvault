import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clipboard,
  Download,
  FileAudio,
  Languages,
  Loader2,
  Mic,
  Play,
  SlidersHorizontal,
  Square,
  Subtitles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import type { PublicAppSettings } from '../../electron/services/settingsStore';
import type { LocalModelStatus } from '../../electron/services/modelManager';
import type { MediaProbeInfo } from '../../electron/services/ffmpegService';
import { engineRegistry } from '../engines/engineRegistry';
import { ContextBiasConfig, ILiveAsrSession, WordItem } from '../engines/types';
import {
  getLanguageLabel,
  listAllSupportedLanguages,
  resolvePackForLanguage,
} from '../core/languages';
import {
  BilingualOrder,
  buildSubtitleCues,
  exportSrt,
  exportVtt,
  formatClockShort,
  formatWordsToPlainText,
  SubtitleCue,
} from '../core/subtitleFormatter';
import { MeetingPanel } from './MeetingPanel';

interface Props {
  settings: PublicAppSettings;
  models: LocalModelStatus[];
  onUpdateSettings: (patch: Partial<PublicAppSettings>) => Promise<void>;
  onOpenModelManager: () => void;
  onOpenSettings: () => void;
  onModelsChanged: () => Promise<void>;
}

const TRANSLATION_TARGETS = [
  { label: '简体中文', value: '简体中文 (Simplified Chinese)' },
  { label: '英语 (English)', value: 'English' },
  { label: '日语 (日本語)', value: '日本語 (Japanese)' },
  { label: '韩语 (한국어)', value: '한국어 (Korean)' },
  { label: '法语 (Français)', value: 'Français (French)' },
  { label: '德语 (Deutsch)', value: 'Deutsch (German)' },
  { label: '西班牙语 (Español)', value: 'Español (Spanish)' },
  { label: '俄语 (Русский)', value: 'Русский (Russian)' },
];

export const TranscribeStudio: React.FC<Props> = ({
  settings,
  models,
  onUpdateSettings,
  onOpenModelManager,
  onOpenSettings,
  onModelsChanged,
}) => {
  const allLangs = useMemo(() => listAllSupportedLanguages(), []);

  // Source media state
  const [mediaInfo, setMediaInfo] = useState<MediaProbeInfo | null>(null);
  const [mediaUrl, setMediaUrl] = useState('');
  const [liveWavUrl, setLiveWavUrl] = useState('');

  // Recognition options
  const [selectedLang, setSelectedLang] = useState<string>(settings.defaultLanguage || 'zh-Hans');
  const [autoDetect, setAutoDetect] = useState<boolean>(settings.autoDetectLanguage);
  const [beamSize, setBeamSize] = useState<number>(1);
  const [showBiasPanel, setShowBiasPanel] = useState(false);
  const [contextBias, setContextBias] = useState<ContextBiasConfig>({
    title: '',
    description: '',
    keywords: '',
  });

  // Running state
  const [isTranscribingFile, setIsTranscribingFile] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [decodeProgress, setDecodeProgress] = useState(0);
  const [inferProgress, setInferProgress] = useState(0);
  const [speedMultiplier, setSpeedMultiplier] = useState<number | null>(null);
  const [detectedLangCode, setDetectedLangCode] = useState<string>('');
  const [downloadingQuickPack, setDownloadingQuickPack] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Live microphone state
  const [liveSession, setLiveSession] = useState<ILiveAsrSession | null>(null);
  const [micRms, setMicRms] = useState(0);
  const [liveOpenWords, setLiveOpenWords] = useState<WordItem[]>([]);
  const [liveTailWords, setLiveTailWords] = useState<WordItem[]>([]);

  // Transcript & Subtitles
  const [words, setWords] = useState<WordItem[]>([]);
  const [viewMode, setViewMode] = useState<'text' | 'subtitles'>('text');
  const [translationsByIndex, setTranslationsByIndex] = useState<Record<number, string>>({});
  const [targetTransLang, setTargetTransLang] = useState(TRANSLATION_TARGETS[1].value);
  const [translatingJobId, setTranslatingJobId] = useState<string | null>(null);
  const [translateProgressText, setTranslateProgressText] = useState('');
  const [bilingualOrder, setBilingualOrder] = useState<BilingualOrder>('source-top');
  const [copiedPlain, setCopiedPlain] = useState(false);

  const fileAbortRef = useRef<AbortController | null>(null);
  const playerRef = useRef<HTMLVideoElement | null>(null);

  const plainText = useMemo(() => formatWordsToPlainText(words), [words]);
  const livePartialText = useMemo(
    () => formatWordsToPlainText([...liveOpenWords, ...liveTailWords]),
    [liveOpenWords, liveTailWords],
  );

  const subtitleCues: SubtitleCue[] = useMemo(() => {
    const base = buildSubtitleCues(words);
    return base.map((c) => ({
      ...c,
      translation: translationsByIndex[c.index] || undefined,
    }));
  }, [words, translationsByIndex]);

  const hasTranslations = Object.keys(translationsByIndex).length > 0;

  // Check missing offline models for TinyASR mode
  const missingModelNames = useMemo(() => {
    if (settings.activeEngineId !== 'tinyasr-wasm') return [];
    const needed: string[] = [];
    const vad = models.find((m) => m.fileName === 'silero_vad.onnx');
    if (!vad?.installed) needed.push('silero_vad.onnx');

    if (autoDetect) {
      const lid = models.find((m) => m.fileName === 'tinylid.bin');
      if (!lid?.installed) needed.push('tinylid.bin');
    } else {
      const resolved = resolvePackForLanguage(selectedLang, settings.preferredChineseVariant);
      if (resolved) {
        const pack = models.find((m) => m.fileName === resolved.pack.fileName);
        if (!pack?.installed) needed.push(resolved.pack.fileName);
      }
    }
    return needed;
  }, [settings.activeEngineId, models, autoDetect, selectedLang, settings.preferredChineseVariant]);

  useEffect(() => {
    const unsub = window.voxvault.onTranslateProgress((p) => {
      if (p.jobId === translatingJobId) {
        setTranslateProgressText(`${p.done} / ${p.total}`);
      }
    });
    return unsub;
  }, [translatingJobId]);

  const handleQuickDownloadMissing = async () => {
    setErrorMsg('');
    setDownloadingQuickPack(true);
    try {
      const toFetch = [...missingModelNames];
      const para = models.find((m) => m.fileName === 'tinypar.tpar');
      if (para && !para.installed) toFetch.push('tinypar.tpar');

      for (const name of toFetch) {
        setStatusMessage(`正在下载离线模型 ${name}...`);
        await window.voxvault.downloadModel(name);
      }
      await onModelsChanged();
      setStatusMessage('所需离线模型已就绪，可断网离线转写！');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloadingQuickPack(false);
    }
  };

  const selectAndTranscribeFile = async (filePath: string) => {
    if (liveSession) {
      await liveSession.stop();
      setLiveSession(null);
    }
    setErrorMsg('');
    setSpeedMultiplier(null);
    setTranslationsByIndex({});
    setWords([]);
    setDecodeProgress(0);
    setInferProgress(0);
    if (liveWavUrl) {
      URL.revokeObjectURL(liveWavUrl);
      setLiveWavUrl('');
    }

    try {
      const [probe, approved] = await Promise.all([
        window.voxvault.probeMedia(filePath),
        window.voxvault.approveMediaAndGetUrl(filePath),
      ]);
      setMediaInfo(probe);
      setMediaUrl(approved.mediaUrl);

      const engine = engineRegistry.get(settings.activeEngineId);
      const ctrl = new AbortController();
      fileAbortRef.current = ctrl;
      setIsTranscribingFile(true);

      await engine.transcribeFile(
        filePath,
        {
          language: autoDetect ? 'auto' : selectedLang,
          preferredChineseVariant: settings.preferredChineseVariant,
          beamSize,
          contextBias,
        },
        (ev) => {
          if (ev.type === 'status') {
            setStatusMessage(ev.message);
          } else if (ev.type === 'language-detected') {
            setDetectedLangCode(ev.language);
          } else if (ev.type === 'progress') {
            setDecodeProgress(ev.decodeProgress);
            setInferProgress(ev.inferProgress);
          } else if (ev.type === 'words') {
            setWords((prev) => [...prev, ...ev.words]);
          } else if (ev.type === 'done') {
            setWords(ev.words);
            setDetectedLangCode(ev.language);
            setDecodeProgress(1);
            setInferProgress(1);
            if (ev.elapsedSec > 0 && ev.audioDurationSec > 0) {
              const mult = ev.audioDurationSec / ev.elapsedSec;
              setSpeedMultiplier(mult);
              setStatusMessage(
                `转写完成（${getLanguageLabel(ev.language)} · 耗时 ${ev.elapsedSec.toFixed(1)}s · ${mult.toFixed(1)}× 实时倍速）`,
              );
            } else {
              setStatusMessage('转写完成');
            }
          }
        },
        ctrl.signal,
      );
    } catch (err) {
      if (!fileAbortRef.current?.signal.aborted) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } else {
        setStatusMessage('已手动停止转写');
      }
    } finally {
      setIsTranscribingFile(false);
      fileAbortRef.current = null;
    }
  };

  const handleBrowseMedia = async () => {
    const paths = await window.voxvault.openMediaDialog(false);
    if (paths[0]) {
      await selectAndTranscribeFile(paths[0]);
    }
  };

  const handleDropMedia = async (e: React.DragEvent) => {
    e.preventDefault();
    if (isTranscribingFile) return;
    const f = e.dataTransfer.files?.[0];
    if (!f) return;
    const nativePath = window.voxvault.getPathForFile(f);
    if (nativePath) {
      await selectAndTranscribeFile(nativePath);
    }
  };

  const toggleLiveMic = async () => {
    if (liveSession) {
      await liveSession.stop();
      setLiveSession(null);
      setMicRms(0);
      setLiveOpenWords([]);
      setLiveTailWords([]);
      return;
    }

    setErrorMsg('');
    setMediaInfo(null);
    setMediaUrl('');
    setSpeedMultiplier(null);
    setTranslationsByIndex({});
    if (liveWavUrl) {
      URL.revokeObjectURL(liveWavUrl);
      setLiveWavUrl('');
    }
    setWords([]);
    setLiveOpenWords([]);
    setLiveTailWords([]);

    try {
      // Live mic always runs via TinyASR streaming engine
      const engine = engineRegistry.get('tinyasr-wasm');
      const session = await engine.startLiveSession(
        {
          language: autoDetect ? settings.preferredChineseVariant : selectedLang,
          preferredChineseVariant: settings.preferredChineseVariant,
          beamSize,
          contextBias,
        },
        (ev) => {
          if (ev.type === 'status') {
            setStatusMessage(ev.message);
          } else if (ev.type === 'level') {
            setMicRms(ev.rms);
          } else if (ev.type === 'partial') {
            setLiveOpenWords(ev.open);
            setLiveTailWords(ev.tail);
          } else if (ev.type === 'commit') {
            setWords((prev) => [...prev, ...ev.words]);
            setLiveOpenWords([]);
            setLiveTailWords([]);
          } else if (ev.type === 'replace') {
            setWords(ev.words);
            setLiveOpenWords([]);
            setLiveTailWords([]);
          } else if (ev.type === 'stopped') {
            if (ev.wavBlob) {
              setLiveWavUrl(URL.createObjectURL(ev.wavBlob));
            }
            setStatusMessage('实时麦克风听写已结束');
          } else if (ev.type === 'error') {
            setErrorMsg(ev.message);
          }
        },
      );
      setLiveSession(session);
      setDetectedLangCode(autoDetect ? settings.preferredChineseVariant : selectedLang);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSeekPlayer = (sec: number) => {
    const el = playerRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, sec);
    el.play().catch(() => {});
  };

  const handleCopyPlain = async () => {
    if (!plainText) return;
    await navigator.clipboard.writeText(plainText);
    setCopiedPlain(true);
    setTimeout(() => setCopiedPlain(false), 2000);
  };

  const handleExportFile = async (kind: 'txt' | 'txt-ts' | 'srt' | 'vtt') => {
    const stem = mediaInfo ? mediaInfo.fileName.replace(/\.[^.]+$/, '') : `dictation_${new Date().toISOString().slice(0, 10)}`;
    if (kind === 'txt' || kind === 'txt-ts') {
      const content = formatWordsToPlainText(words, { withTimestamps: kind === 'txt-ts' });
      await window.voxvault.saveFileDialog({
        defaultName: `${stem}${kind === 'txt-ts' ? '_timestamps' : ''}.txt`,
        content,
        filters: [{ name: '纯文本', extensions: ['txt'] }],
      });
    } else if (kind === 'srt') {
      const mode: BilingualOrder = hasTranslations ? bilingualOrder : 'source-only';
      const content = exportSrt(subtitleCues, mode);
      await window.voxvault.saveFileDialog({
        defaultName: `${stem}${hasTranslations && mode !== 'source-only' ? '_bilingual' : ''}.srt`,
        content,
        filters: [{ name: 'SRT 字幕', extensions: ['srt'] }],
      });
    } else {
      const mode: BilingualOrder = hasTranslations ? bilingualOrder : 'source-only';
      const content = exportVtt(subtitleCues, mode);
      await window.voxvault.saveFileDialog({
        defaultName: `${stem}${hasTranslations && mode !== 'source-only' ? '_bilingual' : ''}.vtt`,
        content,
        filters: [{ name: 'WebVTT 字幕', extensions: ['vtt'] }],
      });
    }
  };

  const handleTranslateSubtitles = async () => {
    if (subtitleCues.length === 0) return;
    setErrorMsg('');
    const jobId = `tr-${Date.now()}`;
    setTranslatingJobId(jobId);
    setTranslateProgressText(`0 / ${subtitleCues.length}`);
    try {
      const payload = subtitleCues.map((c) => ({ index: c.index, text: c.text }));
      const out = await window.voxvault.translateSubtitles(jobId, payload, targetTransLang);
      const nextMap: Record<number, string> = {};
      for (const row of out) {
        nextMap[row.index] = row.translation;
      }
      setTranslationsByIndex(nextMap);
      setViewMode('subtitles');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setTranslatingJobId(null);
      setTranslateProgressText('');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left 8 Columns: Transcribe Controls, Dropzone/Mic & Transcript/Subtitle Editor */}
      <div className="lg:col-span-8 space-y-5">
        {/* Missing Offline Model Quick Banner */}
        {missingModelNames.length > 0 && (
          <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-amber-200">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                当前语种需要离线组件：<code className="text-amber-300 font-semibold">{missingModelNames.join(' + ')}</code>（首次下载后永久断网可用）
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={handleQuickDownloadMissing}
                disabled={downloadingQuickPack}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
              >
                {downloadingQuickPack ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                一键下载所需模型
              </button>
              <button
                onClick={onOpenModelManager}
                className="rounded-lg border border-amber-500/40 px-2.5 py-1.5 text-xs text-amber-200 hover:bg-amber-500/15 cursor-pointer"
              >
                手动导入本地包
              </button>
            </div>
          </div>
        )}

        {/* Language, Auto-Detect & Hotwords Toolbar */}
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoDetect}
                  onChange={(e) => {
                    setAutoDetect(e.target.checked);
                    onUpdateSettings({ autoDetectLanguage: e.target.checked });
                  }}
                  className="rounded accent-indigo-500"
                />
                自动语种检测 (TinyLID 3.7MB)
              </label>

              {!autoDetect && (
                <select
                  value={selectedLang}
                  onChange={(e) => {
                    setSelectedLang(e.target.value);
                    onUpdateSettings({ defaultLanguage: e.target.value });
                  }}
                  className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 max-w-xs"
                >
                  {allLangs.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label} [{l.code}]
                    </option>
                  ))}
                </select>
              )}

              <select
                value={beamSize}
                onChange={(e) => setBeamSize(Number(e.target.value))}
                className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200"
                title="解码搜索宽度"
              >
                <option value={1}>极速解码 (Greedy Beam=1)</option>
                <option value={4}>高精度重排 (Beam=4)</option>
              </select>
            </div>

            <button
              onClick={() => setShowBiasPanel((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs transition cursor-pointer ${
                showBiasPanel || contextBias.keywords || contextBias.title
                  ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-300'
                  : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-600'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              会议热词 / 专有名词增强
            </button>
          </div>

          {showBiasPanel && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-800/80">
              <div>
                <label className="block text-xs text-slate-400 mb-1">会议主题 (Title 高权重偏置)</label>
                <input
                  type="text"
                  value={contextBias.title || ''}
                  onChange={(e) => setContextBias((p) => ({ ...p, title: e.target.value }))}
                  placeholder="例如：Q3 供应链架构评审会"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">参会人 / 部门名称</label>
                <input
                  type="text"
                  value={contextBias.description || ''}
                  onChange={(e) => setContextBias((p) => ({ ...p, description: e.target.value }))}
                  placeholder="例如：张伟、李娜、交付组"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">行业术语 / 英文缩写热词</label>
                <input
                  type="text"
                  value={contextBias.keywords || ''}
                  onChange={(e) => setContextBias((p) => ({ ...p, keywords: e.target.value }))}
                  placeholder="例如：TinyASR, SLA, 灰度发布"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                />
              </div>
            </div>
          )}
        </div>

        {/* File Dropzone + Live Microphone Action Split */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDropMedia}
            onClick={() => !isTranscribingFile && handleBrowseMedia()}
            className={`sm:col-span-8 rounded-2xl border-2 border-dashed p-5 transition flex flex-col items-center justify-center text-center ${
              isTranscribingFile
                ? 'border-indigo-500/40 bg-indigo-500/5 cursor-default'
                : 'border-slate-800 bg-slate-900/50 hover:border-indigo-500/60 hover:bg-slate-900/80 cursor-pointer'
            }`}
          >
            <UploadCloud className="w-9 h-9 text-indigo-400 mb-2" />
            <div className="text-sm font-medium text-slate-100">
              拖拽音视频文件到此处，或点击导入本地转写
            </div>
            <div className="text-xs text-slate-400 mt-1">
              支持 MP3, M4A, WAV, FLAC, OGG, OPUS, AAC, AMR 及 MP4, WebM, MOV, MKV 视频 · 无 500MB 上限
            </div>
          </div>

          <div className="sm:col-span-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-5 flex flex-col items-center justify-center text-center">
            <button
              onClick={toggleLiveMic}
              disabled={isTranscribingFile}
              className={`w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold transition cursor-pointer ${
                liveSession
                  ? 'bg-rose-600 text-white shadow-lg shadow-rose-600/25 hover:bg-rose-500'
                  : 'bg-slate-800 text-slate-100 hover:bg-slate-700 border border-slate-700'
              } disabled:opacity-40`}
            >
              {liveSession ? (
                <>
                  <Square className="w-4 h-4 fill-current" />
                  停止实时听写
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4 text-rose-400" />
                  实时麦克风听写
                </>
              )}
            </button>

            {liveSession ? (
              <div className="w-full mt-3 space-y-1">
                <div className="flex justify-between text-[11px] text-rose-300">
                  <span>正在本地流式听写...</span>
                  <span>音量 {Math.min(100, Math.round(micRms * 450))}%</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-rose-500 transition-all duration-75"
                    style={{ width: `${Math.min(100, Math.max(4, Math.round(micRms * 450)))}%` }}
                  />
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-400 mt-2">
                调用本机麦克风边说边出字，录音全程不出本机内存
              </p>
            )}
          </div>
        </div>

        {/* Media Player & Progress Bar */}
        {(mediaUrl || liveWavUrl || isTranscribingFile || statusMessage || errorMsg) && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
            {statusMessage && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-indigo-300 flex items-center gap-2 font-medium">
                  {isTranscribingFile && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {statusMessage}
                </span>
                {isTranscribingFile && (
                  <button
                    onClick={() => fileAbortRef.current?.abort()}
                    className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                  >
                    停止转写
                  </button>
                )}
                {!isTranscribingFile && speedMultiplier && (
                  <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-emerald-300">
                    {speedMultiplier.toFixed(1)}× 实时加速
                  </span>
                )}
              </div>
            )}

            {isTranscribingFile && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-[11px] text-slate-400">
                  <span>推理进度 {Math.round(inferProgress * 100)}%</span>
                  <span>FFmpeg 背压流式解码 {Math.round(decodeProgress * 100)}%</span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-indigo-500 to-emerald-400 transition-all duration-150"
                    style={{ width: `${Math.max(3, Math.round(inferProgress * 100))}%` }}
                  />
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                {errorMsg}
              </div>
            )}

            {(mediaUrl || liveWavUrl) && (
              <div className="space-y-2">
                {mediaInfo && (
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span className="flex items-center gap-1.5 truncate">
                      <FileAudio className="w-3.5 h-3.5 text-indigo-400" />
                      {mediaInfo.fileName} ({formatClockShort(mediaInfo.durationSec)})
                    </span>
                    {detectedLangCode && (
                      <span className="text-slate-300">语种：{getLanguageLabel(detectedLangCode)}</span>
                    )}
                  </div>
                )}
                <video
                  ref={playerRef}
                  src={mediaUrl || liveWavUrl}
                  controls
                  className={`w-full rounded-xl ${mediaInfo?.hasVideo ? 'max-h-64 bg-black' : 'h-11 bg-transparent'}`}
                />
                {liveWavUrl && (
                  <div className="flex justify-end">
                    <a
                      href={liveWavUrl}
                      download={`VoxVault_听写录音_${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.wav`}
                      className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300"
                    >
                      <Download className="w-3.5 h-3.5" />
                      保存麦克风原始录音 (.WAV)
                    </a>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Transcript / Subtitles Result Box */}
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 flex flex-col">
          {/* Result Header & Export Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setViewMode('text')}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  viewMode === 'text' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                纯文本逐字稿
              </button>
              <button
                onClick={() => setViewMode('subtitles')}
                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  viewMode === 'subtitles' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Subtitles className="w-3.5 h-3.5" />
                时间戳字幕 ({subtitleCues.length})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={handleCopyPlain}
                disabled={!plainText}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
              >
                {copiedPlain ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Clipboard className="w-3.5 h-3.5" />}
                {copiedPlain ? '已复制' : '复制纯文本'}
              </button>
              <button
                onClick={() => handleExportFile('txt')}
                disabled={!words.length}
                className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
              >
                导出 .TXT
              </button>
              <button
                onClick={() => handleExportFile('srt')}
                disabled={!words.length}
                className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
              >
                {hasTranslations ? '导出双语 .SRT' : '导出 .SRT'}
              </button>
              <button
                onClick={() => handleExportFile('vtt')}
                disabled={!words.length}
                className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
              >
                {hasTranslations ? '导出双语 .VTT' : '导出 .VTT'}
              </button>
              {words.length > 0 && (
                <button
                  onClick={() => {
                    setWords([]);
                    setTranslationsByIndex({});
                    setLiveOpenWords([]);
                    setLiveTailWords([]);
                  }}
                  title="清空转写内容"
                  className="rounded-lg border border-slate-800 p-1.5 text-slate-400 hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Subtitle Translation Toolbar */}
          {words.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/70 bg-slate-950/40 px-4 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Languages className="w-3.5 h-3.5 text-indigo-400" />
                <span className="text-slate-400">字幕翻译：</span>
                <select
                  value={targetTransLang}
                  onChange={(e) => setTargetTransLang(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200"
                >
                  {TRANSLATION_TARGETS.map((t) => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                </select>

                {translatingJobId ? (
                  <button
                    onClick={() => window.voxvault.cancelLlmJob(translatingJobId)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-rose-300 cursor-pointer"
                  >
                    <Loader2 className="w-3 h-3 animate-spin" />
                    停止翻译 ({translateProgressText})
                  </button>
                ) : (
                  <button
                    onClick={handleTranslateSubtitles}
                    className="rounded-lg bg-indigo-600/90 px-2.5 py-1 text-white hover:bg-indigo-500 cursor-pointer"
                  >
                    AI 逐条翻译双语字幕
                  </button>
                )}
              </div>

              {hasTranslations && (
                <div className="flex items-center gap-2">
                  <span className="text-slate-400">字幕导出排版：</span>
                  <select
                    value={bilingualOrder}
                    onChange={(e) => setBilingualOrder(e.target.value as BilingualOrder)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200"
                  >
                    <option value="source-top">双语（原文在上 · 译文在下）</option>
                    <option value="translation-top">双语（译文在上 · 原文在下）</option>
                    <option value="translation-only">仅导出译文单语</option>
                    <option value="source-only">仅导出原文单语</option>
                  </select>
                </div>
              )}
            </div>
          )}

          {/* Transcript Body */}
          <div className="min-h-[320px] max-h-[560px] overflow-y-auto p-5">
            {words.length === 0 && !livePartialText ? (
              <div className="h-64 flex flex-col items-center justify-center text-slate-500 text-sm">
                导入本地音视频文件或开启麦克风后，逐字稿与精确时间戳将在此实时呈现
              </div>
            ) : viewMode === 'text' ? (
              <div className="text-[15px] leading-7 text-slate-100 whitespace-pre-wrap">
                {plainText}
                {livePartialText && (
                  <span className="text-slate-400 italic">
                    {plainText ? ' ' : ''}
                    {livePartialText}
                  </span>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {subtitleCues.map((cue) => (
                  <div
                    key={cue.index}
                    className="group rounded-xl border border-slate-800/90 bg-slate-950/60 p-3 hover:border-indigo-500/40 transition"
                  >
                    <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                      <button
                        onClick={() => handleSeekPlayer(cue.start)}
                        className="inline-flex items-center gap-1.5 font-mono text-indigo-300 hover:text-indigo-200 cursor-pointer"
                        title="点击跳转到此时间点播放"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        #{cue.index} · {formatClockShort(cue.start)} - {formatClockShort(cue.end)}
                      </button>
                    </div>
                    <div className="text-sm text-slate-100 leading-relaxed">{cue.text}</div>
                    {(hasTranslations || cue.translation !== undefined) && (
                      <input
                        type="text"
                        value={translationsByIndex[cue.index] ?? ''}
                        onChange={(e) =>
                          setTranslationsByIndex((prev) => ({
                            ...prev,
                            [cue.index]: e.target.value,
                          }))
                        }
                        placeholder="输入或编辑本条双语译文..."
                        className="mt-1.5 w-full rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1 text-xs text-emerald-300 focus:border-indigo-500 focus:outline-none"
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right 4 Columns: Module C Meeting Workflow Enhancer */}
      <div className="lg:col-span-4">
        <MeetingPanel
          transcriptText={plainText}
          fileName={mediaInfo?.fileName}
          durationSec={mediaInfo?.durationSec}
          languageLabel={detectedLangCode ? getLanguageLabel(detectedLangCode) : getLanguageLabel(selectedLang)}
          contextBias={contextBias}
          settings={settings}
          onOpenSettings={onOpenSettings}
        />
      </div>
    </div>
  );
};
