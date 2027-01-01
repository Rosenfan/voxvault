import React, { useEffect, useRef, useState } from 'react';
import {
  FileAudio,
  FolderOpen,
  Gauge,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Scissors,
  UploadCloud,
} from 'lucide-react';
import type { MediaProbeInfo, SupportedAudioFormat, ToolboxResult } from '../../electron/services/ffmpegService';
import { formatClockShort } from '../core/subtitleFormatter';

type ToolSubTab = 'convert' | 'trim' | 'compress';

const FORMAT_OPTIONS: Array<{ value: SupportedAudioFormat; label: string; desc: string }> = [
  { value: 'mp3', label: 'MP3', desc: '通用高兼容音频（支持视频一键提取 MP3）' },
  { value: 'opus', label: 'OPUS', desc: '极高压缩比人声/会议首选编码' },
  { value: 'wav', label: 'WAV', desc: '无损 PCM 波形音频' },
  { value: 'm4a', label: 'M4A (AAC)', desc: 'Apple / 移动端广泛兼容音频' },
  { value: 'flac', label: 'FLAC', desc: '无损压缩归档格式' },
  { value: 'ogg', label: 'OGG (Vorbis)', desc: '开源流媒体容器格式' },
  { value: 'amr', label: 'AMR-NB', desc: '8kHz 窄带语音录音格式' },
];

const COMPRESS_PRESETS = [
  { id: 'voice-32', label: '会议人声极限瘦身', format: 'opus' as const, bitrate: 32, mono: true, desc: '32kbps 单声道 Opus · 1小时仅 ~14MB' },
  { id: 'standard-64', label: '标准语音分享', format: 'mp3' as const, bitrate: 64, mono: true, desc: '64kbps 单声道 MP3 · 全设备通吃' },
  { id: 'podcast-128', label: '高清播客归档', format: 'm4a' as const, bitrate: 128, mono: false, desc: '128kbps 立体声 AAC · 音质与体积均衡' },
];

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildSiblingOutputPath(inputPath: string, suffix: string, ext: string): string {
  const lastSlash = Math.max(inputPath.lastIndexOf('\\'), inputPath.lastIndexOf('/'));
  const dir = lastSlash >= 0 ? inputPath.slice(0, lastSlash) : '.';
  const file = lastSlash >= 0 ? inputPath.slice(lastSlash + 1) : inputPath;
  const dot = file.lastIndexOf('.');
  const stem = dot > 0 ? file.slice(0, dot) : file;
  const sep = inputPath.includes('\\') ? '\\' : '/';
  return `${dir}${sep}${stem}${suffix}.${ext}`;
}

export const AudioToolbox: React.FC = () => {
  const [subTab, setSubTab] = useState<ToolSubTab>('convert');
  const [media, setMedia] = useState<MediaProbeInfo | null>(null);
  const [mediaUrl, setMediaUrl] = useState('');
  const [peaks, setPeaks] = useState<number[]>([]);
  const [loadingWaveform, setLoadingWaveform] = useState(false);

  // Convert state
  const [targetFormat, setTargetFormat] = useState<SupportedAudioFormat>('mp3');
  const [convertBitrate, setConvertBitrate] = useState(192);

  // Trim state
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(10);
  const [trimFormat, setTrimFormat] = useState<SupportedAudioFormat>('mp3');
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);

  // Compress state
  const [compressFormat, setCompressFormat] = useState<'opus' | 'mp3' | 'm4a' | 'ogg'>('opus');
  const [compressBitrate, setCompressBitrate] = useState(32);
  const [compressMono, setCompressMono] = useState(true);

  // Execution state
  const [runningJobId, setRunningJobId] = useState<string | null>(null);
  const [jobPercent, setJobPercent] = useState(0);
  const [result, setResult] = useState<ToolboxResult | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const unsub = window.voxvault.onToolboxProgress((p) => {
      if (p.jobId === runningJobId) {
        setJobPercent(p.percent);
      }
    });
    return unsub;
  }, [runningJobId]);

  const loadFile = async (filePath: string) => {
    setErrorMsg('');
    setResult(null);
    try {
      const [info, approved] = await Promise.all([
        window.voxvault.probeMedia(filePath),
        window.voxvault.approveMediaAndGetUrl(filePath),
      ]);
      setMedia(info);
      setMediaUrl(approved.mediaUrl);
      setTrimStart(0);
      setTrimEnd(Number(Math.max(0.5, info.durationSec).toFixed(2)));
      setPlayheadSec(0);

      setLoadingWaveform(true);
      const wf = await window.voxvault.extractWaveform(filePath, 320);
      setPeaks(wf.peaks);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingWaveform(false);
    }
  };

  const handlePickFile = async () => {
    const paths = await window.voxvault.openMediaDialog(false);
    if (paths[0]) await loadFile(paths[0]);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    const f = e.dataTransfer.files?.[0];
    if (!f) return;
    const nativePath = window.voxvault.getPathForFile(f);
    if (nativePath) await loadFile(nativePath);
  };

  // Draw waveform + trim region overlay on Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !media) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);

    const W = rect.width;
    const H = rect.height;
    ctx.clearRect(0, 0, W, H);

    const dur = Math.max(0.01, media.durationSec);
    const startX = (trimStart / dur) * W;
    const endX = (trimEnd / dur) * W;

    // Highlighted crop region background
    ctx.fillStyle = 'rgba(99, 102, 241, 0.14)';
    ctx.fillRect(startX, 0, Math.max(2, endX - startX), H);

    // Waveform bars
    const count = peaks.length || 1;
    const barGap = W / count;
    const barWidth = Math.max(1.5, barGap * 0.68);

    for (let i = 0; i < peaks.length; i++) {
      const x = i * barGap;
      const amp = Math.max(0.04, peaks[i]);
      const barH = amp * (H * 0.82);
      const y = (H - barH) / 2;
      const inRange = x >= startX && x <= endX;
      ctx.fillStyle = inRange ? '#818cf8' : '#334155';
      ctx.fillRect(x, y, barWidth, barH);
    }

    // Start & End handles
    ctx.fillStyle = '#34d399';
    ctx.fillRect(startX, 0, 2.5, H);
    ctx.fillStyle = '#f43f5e';
    ctx.fillRect(Math.max(0, endX - 2.5), 0, 2.5, H);

    // Playhead
    if (playheadSec > 0) {
      const px = (playheadSec / dur) * W;
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(px, 0, 2, H);
    }
  }, [peaks, media, trimStart, trimEnd, playheadSec, subTab]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!media || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const clickedSec = Number((ratio * media.durationSec).toFixed(2));
    const distToStart = Math.abs(clickedSec - trimStart);
    const distToEnd = Math.abs(clickedSec - trimEnd);
    if (distToStart <= distToEnd) {
      setTrimStart(Math.min(clickedSec, trimEnd - 0.2));
    } else {
      setTrimEnd(Math.max(clickedSec, trimStart + 0.2));
    }
  };

  const togglePreviewClip = () => {
    const el = audioRef.current;
    if (!el || !media) return;
    if (isPlayingPreview) {
      el.pause();
      setIsPlayingPreview(false);
      return;
    }
    el.currentTime = trimStart;
    el.play().then(() => setIsPlayingPreview(true)).catch(() => {});
  };

  const runConvert = async () => {
    if (!media) return;
    setErrorMsg('');
    setResult(null);
    const defaultOut = buildSiblingOutputPath(media.filePath, '_converted', targetFormat);
    const savePath = await window.voxvault.saveFileDialog({
      defaultName: defaultOut,
      filters: [{ name: targetFormat.toUpperCase(), extensions: [targetFormat] }],
    });
    if (!savePath) return;

    const jobId = `conv-${Date.now()}`;
    setRunningJobId(jobId);
    setJobPercent(0);
    try {
      const res = await window.voxvault.convertAudio({
        jobId,
        inputPath: media.filePath,
        outputPath: savePath,
        targetFormat,
        bitrateKbps: convertBitrate,
      });
      setResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningJobId(null);
    }
  };

  const runTrim = async () => {
    if (!media) return;
    setErrorMsg('');
    setResult(null);
    const defaultOut = buildSiblingOutputPath(media.filePath, `_clip_${Math.floor(trimStart)}s-${Math.floor(trimEnd)}s`, trimFormat);
    const savePath = await window.voxvault.saveFileDialog({
      defaultName: defaultOut,
      filters: [{ name: trimFormat.toUpperCase(), extensions: [trimFormat] }],
    });
    if (!savePath) return;

    const jobId = `trim-${Date.now()}`;
    setRunningJobId(jobId);
    setJobPercent(0);
    try {
      const res = await window.voxvault.trimAudio({
        jobId,
        inputPath: media.filePath,
        outputPath: savePath,
        startSec: trimStart,
        endSec: trimEnd,
        targetFormat: trimFormat,
      });
      setResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningJobId(null);
    }
  };

  const runCompress = async () => {
    if (!media) return;
    setErrorMsg('');
    setResult(null);
    const defaultOut = buildSiblingOutputPath(media.filePath, `_compressed_${compressBitrate}k`, compressFormat);
    const savePath = await window.voxvault.saveFileDialog({
      defaultName: defaultOut,
      filters: [{ name: compressFormat.toUpperCase(), extensions: [compressFormat] }],
    });
    if (!savePath) return;

    const jobId = `comp-${Date.now()}`;
    setRunningJobId(jobId);
    setJobPercent(0);
    try {
      const res = await window.voxvault.compressAudio({
        jobId,
        inputPath: media.filePath,
        outputPath: savePath,
        targetFormat: compressFormat,
        bitrateKbps: compressBitrate,
        mono: compressMono,
      });
      setResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningJobId(null);
    }
  };

  const savedRatio = result && result.inputSizeBytes > 0
    ? ((1 - result.outputSizeBytes / result.inputSizeBytes) * 100).toFixed(1)
    : null;

  return (
    <div className="space-y-6">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => { setSubTab('convert'); setResult(null); }}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition cursor-pointer ${
            subTab === 'convert'
              ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20'
              : 'bg-slate-900 text-slate-300 border border-slate-800 hover:border-slate-700'
          }`}
        >
          <RefreshCw className="w-4 h-4" />
          全格式互转 / 视频提取 MP3
        </button>
        <button
          onClick={() => { setSubTab('trim'); setResult(null); }}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition cursor-pointer ${
            subTab === 'trim'
              ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20'
              : 'bg-slate-900 text-slate-300 border border-slate-800 hover:border-slate-700'
          }`}
        >
          <Scissors className="w-4 h-4" />
          可视化波形音频裁剪
        </button>
        <button
          onClick={() => { setSubTab('compress'); setResult(null); }}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition cursor-pointer ${
            subTab === 'compress'
              ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20'
              : 'bg-slate-900 text-slate-300 border border-slate-800 hover:border-slate-700'
          }`}
        >
          <Gauge className="w-4 h-4" />
          音频压缩瘦身
        </button>
      </div>

      {/* File Dropzone / Active Media Card */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        className="rounded-2xl border-2 border-dashed border-slate-800 bg-slate-900/50 p-6 hover:border-indigo-500/50 transition"
      >
        {!media ? (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <UploadCloud className="w-11 h-11 text-indigo-400 mb-3" />
            <p className="text-sm font-medium text-slate-200">
              拖入本地音频或视频文件，或点击选择文件
            </p>
            <p className="text-xs text-slate-400 mt-1">
              支持 MP3, WAV, FLAC, M4A, OGG, OPUS, AAC, AMR 以及 MP4, WebM, MOV, MKV 视频音轨提取
            </p>
            <button
              onClick={handlePickFile}
              className="mt-4 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 cursor-pointer"
            >
              浏览本地文件...
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="rounded-xl bg-indigo-500/15 p-2.5 text-indigo-400">
                  <FileAudio className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <div className="font-medium text-sm text-slate-100 truncate">{media.fileName}</div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    时长 {formatClockShort(media.durationSec)} ({media.durationSec.toFixed(1)}s) · 体积 {formatFileSize(media.sizeBytes)} · 编码 {media.audioCodec.toUpperCase()} · {media.sampleRate}Hz / {media.channels}声道
                    {media.hasVideo && <span className="ml-2 rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-300">视频文件（自动提取音轨）</span>}
                  </div>
                </div>
              </div>
              <button
                onClick={handlePickFile}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700 cursor-pointer"
              >
                更换文件
              </button>
            </div>

            <audio
              ref={audioRef}
              src={mediaUrl}
              onTimeUpdate={(e) => {
                const cur = e.currentTarget.currentTime;
                setPlayheadSec(cur);
                if (isPlayingPreview && cur >= trimEnd) {
                  e.currentTarget.pause();
                  setIsPlayingPreview(false);
                }
              }}
              onEnded={() => setIsPlayingPreview(false)}
              controls={subTab !== 'trim'}
              className={subTab !== 'trim' ? 'w-full h-10 rounded-lg' : 'hidden'}
            />
          </div>
        )}
      </div>

      {/* Tool Panel Content */}
      {media && subTab === 'convert' && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-5">
          <h3 className="text-sm font-semibold text-slate-200">选择目标导出格式</h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {FORMAT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                onClick={() => setTargetFormat(opt.value)}
                className={`text-left rounded-xl border p-3 transition cursor-pointer ${
                  targetFormat === opt.value
                    ? 'border-indigo-500 bg-indigo-500/15 text-slate-100'
                    : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="font-semibold text-sm">{opt.label}</div>
                <div className="text-xs text-slate-400 mt-1 line-clamp-2">{opt.desc}</div>
              </button>
            ))}
          </div>

          {!['wav', 'flac', 'amr'].includes(targetFormat) && (
            <div className="flex items-center gap-4">
              <label className="text-xs text-slate-400">输出码率：</label>
              <select
                value={convertBitrate}
                onChange={(e) => setConvertBitrate(Number(e.target.value))}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200"
              >
                <option value={64}>64 kbps（语音轻量）</option>
                <option value={96}>96 kbps（均衡）</option>
                <option value={128}>128 kbps（标准）</option>
                <option value={192}>192 kbps（高音质默认）</option>
                <option value={256}>256 kbps（极高音质）</option>
              </select>
            </div>
          )}

          <button
            onClick={runConvert}
            disabled={Boolean(runningJobId)}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
          >
            {runningJobId ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            开始转换并导出 .{targetFormat.toUpperCase()}
          </button>
        </div>
      )}

      {media && subTab === 'trim' && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-200">可视化波形区间裁剪</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                直接点击波形画布移动绿色起点 / 红色终点游标，或输入精确秒数；点击「试听选中片段」确认裁剪位置。
              </p>
            </div>
            <button
              onClick={togglePreviewClip}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-3.5 py-2 text-xs font-medium text-indigo-300 hover:bg-indigo-500/25 cursor-pointer"
            >
              {isPlayingPreview ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {isPlayingPreview ? '停止试听' : '试听选中片段'}
            </button>
          </div>

          <div className="relative rounded-xl border border-slate-800 bg-slate-950 p-2">
            {loadingWaveform && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 text-xs text-slate-300 z-10 rounded-xl">
                <Loader2 className="w-4 h-4 animate-spin mr-2" />
                正在提取音频波形...
              </div>
            )}
            <canvas
              ref={canvasRef}
              onClick={handleCanvasClick}
              className="w-full h-32 cursor-ew-resize block"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
            <div>
              <label className="block text-xs text-emerald-400 mb-1">起点时间 (秒)</label>
              <input
                type="number"
                min={0}
                max={Math.max(0, trimEnd - 0.1)}
                step={0.1}
                value={trimStart}
                onChange={(e) => setTrimStart(Math.max(0, Math.min(Number(e.target.value), trimEnd - 0.1)))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-rose-400 mb-1">终点时间 (秒)</label>
              <input
                type="number"
                min={trimStart + 0.1}
                max={media.durationSec}
                step={0.1}
                value={trimEnd}
                onChange={(e) => setTrimEnd(Math.min(media.durationSec, Math.max(Number(e.target.value), trimStart + 0.1)))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">导出格式</label>
              <select
                value={trimFormat}
                onChange={(e) => setTrimFormat(e.target.value as SupportedAudioFormat)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              >
                {FORMAT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>
            <div>
              <button
                onClick={runTrim}
                disabled={Boolean(runningJobId)}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
              >
                <Scissors className="w-4 h-4" />
                裁剪导出 ({(trimEnd - trimStart).toFixed(1)}s)
              </button>
            </div>
          </div>
        </div>
      )}

      {media && subTab === 'compress' && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-5">
          <h3 className="text-sm font-semibold text-slate-200">快捷压缩档位</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {COMPRESS_PRESETS.map((p) => {
              const active = compressFormat === p.format && compressBitrate === p.bitrate && compressMono === p.mono;
              return (
                <button
                  key={p.id}
                  onClick={() => {
                    setCompressFormat(p.format);
                    setCompressBitrate(p.bitrate);
                    setCompressMono(p.mono);
                  }}
                  className={`text-left rounded-xl border p-4 transition cursor-pointer ${
                    active
                      ? 'border-indigo-500 bg-indigo-500/15 text-slate-100'
                      : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="font-semibold text-sm">{p.label}</div>
                  <div className="text-xs text-slate-400 mt-1">{p.desc}</div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-1">
            <div>
              <label className="block text-xs text-slate-400 mb-1">编码容器</label>
              <select
                value={compressFormat}
                onChange={(e) => setCompressFormat(e.target.value as 'opus' | 'mp3' | 'm4a' | 'ogg')}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200"
              >
                <option value="opus">OPUS (最高压缩效率)</option>
                <option value="mp3">MP3 (通用兼容)</option>
                <option value="m4a">M4A / AAC</option>
                <option value="ogg">OGG Vorbis</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">目标码率 ({compressBitrate} kbps)</label>
              <input
                type="range"
                min={16}
                max={192}
                step={8}
                value={compressBitrate}
                onChange={(e) => setCompressBitrate(Number(e.target.value))}
                className="w-44 accent-indigo-500"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-300 mt-4 cursor-pointer">
              <input
                type="checkbox"
                checked={compressMono}
                onChange={(e) => setCompressMono(e.target.checked)}
                className="rounded accent-indigo-500"
              />
              合并为单声道（会议人声推荐）
            </label>
          </div>

          <button
            onClick={runCompress}
            disabled={Boolean(runningJobId)}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
          >
            {runningJobId ? <Loader2 className="w-4 h-4 animate-spin" /> : <Gauge className="w-4 h-4" />}
            执行压缩并保存
          </button>
        </div>
      )}

      {/* Progress & Result Feedback */}
      {runningJobId && (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-4">
          <div className="flex items-center justify-between text-xs text-indigo-200 mb-2">
            <span className="flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              FFmpeg 正在本地处理... {jobPercent}%
            </span>
            <button
              onClick={() => window.voxvault.cancelToolboxJob(runningJobId)}
              className="text-rose-300 hover:underline cursor-pointer"
            >
              取消任务
            </button>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
            <div className="h-full bg-indigo-500 transition-all" style={{ width: `${jobPercent}%` }} />
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
          {errorMsg}
        </div>
      )}

      {result && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-medium text-emerald-300">处理完成！</div>
            <div className="text-xs text-slate-300 mt-0.5">
              原始体积 {formatFileSize(result.inputSizeBytes)} → 输出体积{' '}
              <span className="font-semibold text-emerald-300">{formatFileSize(result.outputSizeBytes)}</span>
              {savedRatio && Number(savedRatio) > 0 && (
                <span className="ml-2 rounded bg-emerald-500/20 px-1.5 py-0.5 text-emerald-300">
                  体积减少 {savedRatio}%
                </span>
              )}
              {' '}· 输出时长 {result.durationSec.toFixed(1)}s
            </div>
          </div>
          <button
            onClick={() => window.voxvault.showItemInFolder(result.outputPath)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/20 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/30 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            在资源管理器中定位文件
          </button>
        </div>
      )}
    </div>
  );
};
