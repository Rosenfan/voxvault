import { spawn, ChildProcessByStdio } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import crypto from 'node:crypto';

export interface FfmpegBinaryInfo {
  available: boolean;
  ffmpegPath: string | null;
  ffprobePath: string | null;
  versionLine: string;
  source: 'custom' | 'bundled' | 'path' | 'winget' | 'missing';
}

export interface MediaProbeInfo {
  filePath: string;
  fileName: string;
  sizeBytes: number;
  durationSec: number;
  formatName: string;
  hasAudio: boolean;
  hasVideo: boolean;
  audioCodec: string;
  sampleRate: number;
  channels: number;
  bitRate: number;
}

export type SupportedAudioFormat = 'mp3' | 'wav' | 'flac' | 'm4a' | 'ogg' | 'opus' | 'amr';

export interface ToolboxJobProgress {
  jobId: string;
  percent: number;
  processedSec: number;
  totalSec: number;
}

export interface ToolboxResult {
  outputPath: string;
  inputSizeBytes: number;
  outputSizeBytes: number;
  durationSec: number;
}

interface PcmPullSession {
  id: string;
  filePath: string;
  totalSeconds: number;
  proc: ChildProcessByStdio<null, Readable, Readable>;
  buffers: Buffer[];
  queuedBytes: number;
  emittedSamples: number;
  paused: boolean;
  pauseCount: number;
  stdoutEnded: boolean;
  closed: boolean;
  stderrText: string;
  error: Error | null;
  notifyWaiter: (() => void) | null;
}

export interface PcmPullChunkResult {
  pcmBytes: Uint8Array;
  samples: number;
  eof: boolean;
  decodedSeconds: number;
  totalSeconds: number;
  pauseCount: number;
}

// 20s high-water mark (1.28 MB) & 10s low-water mark (640 KB) at 16kHz Float32 mono
const HIGH_WATER_BYTES = 16_000 * 4 * 20;
const LOW_WATER_BYTES = 16_000 * 4 * 10;
const DEFAULT_PULL_SAMPLES = 16_000 * 8; // 8 seconds = 512 KB per IPC pull

function findWinGetFfmpegBinDir(): string | null {
  if (process.platform !== 'win32') return null;
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return null;
  const pkgsRoot = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
  if (!existsSync(pkgsRoot)) return null;

  try {
    const entries = readdirSync(pkgsRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.toLowerCase().includes('ffmpeg')) continue;
      const pkgDir = path.join(pkgsRoot, entry.name);
      const directBin = path.join(pkgDir, 'bin', 'ffmpeg.exe');
      if (existsSync(directBin)) return path.join(pkgDir, 'bin');

      const subDirs = readdirSync(pkgDir, { withFileTypes: true });
      for (const sub of subDirs) {
        if (!sub.isDirectory()) continue;
        const candidate = path.join(pkgDir, sub.name, 'bin', 'ffmpeg.exe');
        if (existsSync(candidate)) return path.join(pkgDir, sub.name, 'bin');
      }
    }
  } catch {
    return null;
  }
  return null;
}

function execCapture(cmd: string, args: string[], timeoutMs = 15_000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const child = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        resolve({ code: -1, stdout, stderr: stderr + '\nProcess timeout' });
      }
    }, timeoutMs);

    child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString('utf8'); });
    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ code: -1, stdout, stderr: err.message });
      }
    });
    child.on('close', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ code: code ?? -1, stdout, stderr });
      }
    });
  });
}

export class FfmpegService {
  private sessions = new Map<string, PcmPullSession>();
  private activeJobs = new Map<string, ChildProcessByStdio<null, Readable, Readable>>();
  private cachedBins: FfmpegBinaryInfo | null = null;
  private lastCustomPath = '';

  async detectBinaries(customPath = ''): Promise<FfmpegBinaryInfo> {
    if (this.cachedBins && this.lastCustomPath === customPath && this.cachedBins.available) {
      return this.cachedBins;
    }
    this.lastCustomPath = customPath;
    const exeSuffix = process.platform === 'win32' ? '.exe' : '';

    const candidates: Array<{ ffmpeg: string; ffprobe: string; source: FfmpegBinaryInfo['source'] }> = [];

    if (customPath.trim()) {
      const trimmed = customPath.trim();
      const dir = trimmed.toLowerCase().endsWith(`ffmpeg${exeSuffix}`) ? path.dirname(trimmed) : trimmed;
      candidates.push({
        ffmpeg: path.join(dir, `ffmpeg${exeSuffix}`),
        ffprobe: path.join(dir, `ffprobe${exeSuffix}`),
        source: 'custom',
      });
    }

    // Bundled portable ./resources/bin/
    const bundledDirs = [
      path.join(process.cwd(), 'resources', 'bin'),
      ...(process.resourcesPath ? [path.join(process.resourcesPath, 'bin')] : []),
    ];
    for (const dir of bundledDirs) {
      const ff = path.join(dir, `ffmpeg${exeSuffix}`);
      if (existsSync(ff)) {
        candidates.push({
          ffmpeg: ff,
          ffprobe: path.join(dir, `ffprobe${exeSuffix}`),
          source: 'bundled',
        });
      }
    }

    // System PATH
    candidates.push({
      ffmpeg: `ffmpeg${exeSuffix}`,
      ffprobe: `ffprobe${exeSuffix}`,
      source: 'path',
    });

    // WinGet dynamic scan
    const wingetBin = findWinGetFfmpegBinDir();
    if (wingetBin) {
      candidates.push({
        ffmpeg: path.join(wingetBin, 'ffmpeg.exe'),
        ffprobe: path.join(wingetBin, 'ffprobe.exe'),
        source: 'winget',
      });
    }

    for (const c of candidates) {
      const res = await execCapture(c.ffmpeg, ['-version'], 6_000);
      if (res.code === 0 && res.stdout.toLowerCase().includes('ffmpeg version')) {
        const probeRes = await execCapture(c.ffprobe, ['-version'], 6_000);
        const info: FfmpegBinaryInfo = {
          available: true,
          ffmpegPath: c.ffmpeg,
          ffprobePath: probeRes.code === 0 ? c.ffprobe : null,
          versionLine: res.stdout.split(/\r?\n/)[0] || 'ffmpeg',
          source: c.source,
        };
        this.cachedBins = info;
        return info;
      }
    }

    const missing: FfmpegBinaryInfo = {
      available: false,
      ffmpegPath: null,
      ffprobePath: null,
      versionLine: '',
      source: 'missing',
    };
    this.cachedBins = missing;
    return missing;
  }

  private async requireFfmpeg(customPath = ''): Promise<{ ffmpegPath: string; ffprobePath: string | null }> {
    const info = await this.detectBinaries(customPath);
    if (!info.available || !info.ffmpegPath) {
      throw new Error('未检测到可用的 FFmpeg。请运行 scripts/setup-ffmpeg.ps1 或在设置中指定 FFmpeg 目录。');
    }
    return { ffmpegPath: info.ffmpegPath, ffprobePath: info.ffprobePath };
  }

  async probeMedia(filePath: string, customPath = ''): Promise<MediaProbeInfo> {
    const stat = await fs.stat(filePath);
    const { ffmpegPath, ffprobePath } = await this.requireFfmpeg(customPath);

    if (ffprobePath) {
      const res = await execCapture(ffprobePath, [
        '-v', 'quiet',
        '-print_format', 'json',
        '-show_format',
        '-show_streams',
        filePath,
      ], 15_000);

      if (res.code === 0 && res.stdout.trim()) {
        const data = JSON.parse(res.stdout) as {
          format?: { duration?: string; format_name?: string; bit_rate?: string };
          streams?: Array<{
            codec_type?: string;
            codec_name?: string;
            sample_rate?: string;
            channels?: number;
          }>;
        };
        const streams = data.streams || [];
        const audioStream = streams.find((s) => s.codec_type === 'audio');
        const videoStream = streams.find((s) => s.codec_type === 'video');
        return {
          filePath,
          fileName: path.basename(filePath),
          sizeBytes: stat.size,
          durationSec: Math.max(0, Number(data.format?.duration || 0)),
          formatName: data.format?.format_name || path.extname(filePath).slice(1),
          hasAudio: Boolean(audioStream),
          hasVideo: Boolean(videoStream),
          audioCodec: audioStream?.codec_name || 'unknown',
          sampleRate: Number(audioStream?.sample_rate || 0),
          channels: Number(audioStream?.channels || 0),
          bitRate: Number(data.format?.bit_rate || 0),
        };
      }
    }

    // Fallback duration parse from ffmpeg -i stderr if ffprobe is absent
    const fb = await execCapture(ffmpegPath, ['-hide_banner', '-i', filePath], 10_000);
    const durMatch = fb.stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    const durationSec = durMatch
      ? Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3])
      : 0;
    return {
      filePath,
      fileName: path.basename(filePath),
      sizeBytes: stat.size,
      durationSec,
      formatName: path.extname(filePath).replace('.', ''),
      hasAudio: /Audio:/i.test(fb.stderr),
      hasVideo: /Video:/i.test(fb.stderr),
      audioCodec: 'unknown',
      sampleRate: 16000,
      channels: 1,
      bitRate: 0,
    };
  }

  /**
   * Opens a Pull-Based Backpressure 16kHz Mono Float32 PCM stream.
   * Pauses FFmpeg stdout automatically whenever internal buffer exceeds HIGH_WATER_BYTES (1.28 MB).
   */
  async openPcmStream(
    filePath: string,
    opts?: { customFfmpegPath?: string; startSec?: number; durationSec?: number },
  ): Promise<{ streamId: string; totalSeconds: number; mediaInfo: MediaProbeInfo }> {
    const { ffmpegPath } = await this.requireFfmpeg(opts?.customFfmpegPath);
    const mediaInfo = await this.probeMedia(filePath, opts?.customFfmpegPath);
    if (!mediaInfo.hasAudio) {
      throw new Error(`文件 "${mediaInfo.fileName}" 中不包含可识别的音频轨`);
    }

    const args: string[] = ['-nostdin', '-hide_banner', '-loglevel', 'error'];
    if (opts?.startSec && opts.startSec > 0) {
      args.push('-ss', String(opts.startSec));
    }
    args.push('-i', filePath);
    if (opts?.durationSec && opts.durationSec > 0) {
      args.push('-t', String(opts.durationSec));
    }
    args.push('-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1');

    const proc = spawn(ffmpegPath, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const streamId = crypto.randomUUID();
    const effectiveTotal = opts?.durationSec
      ? Math.min(opts.durationSec, Math.max(0, mediaInfo.durationSec - (opts.startSec || 0)))
      : mediaInfo.durationSec;

    const session: PcmPullSession = {
      id: streamId,
      filePath,
      totalSeconds: effectiveTotal,
      proc,
      buffers: [],
      queuedBytes: 0,
      emittedSamples: 0,
      paused: false,
      pauseCount: 0,
      stdoutEnded: false,
      closed: false,
      stderrText: '',
      error: null,
      notifyWaiter: null,
    };

    const wake = () => {
      if (session.notifyWaiter) {
        const fn = session.notifyWaiter;
        session.notifyWaiter = null;
        fn();
      }
    };

    proc.stdout.on('data', (chunk: Buffer) => {
      if (session.closed) return;
      session.buffers.push(chunk);
      session.queuedBytes += chunk.byteLength;
      if (session.queuedBytes >= HIGH_WATER_BYTES && !session.paused) {
        session.paused = true;
        session.pauseCount += 1;
        proc.stdout.pause();
      }
      wake();
    });

    proc.stderr.on('data', (d: Buffer) => {
      if (session.stderrText.length < 4096) {
        session.stderrText += d.toString('utf8');
      }
    });

    proc.stdout.on('end', () => {
      session.stdoutEnded = true;
      wake();
    });

    proc.on('error', (err) => {
      session.error = err;
      session.stdoutEnded = true;
      wake();
    });

    proc.on('close', (code) => {
      session.stdoutEnded = true;
      if (!session.closed && code !== 0 && code !== null && session.emittedSamples === 0 && session.queuedBytes === 0) {
        session.error = new Error(`FFmpeg 解码异常退出 (code ${code}): ${session.stderrText.trim()}`);
      }
      wake();
    });

    this.sessions.set(streamId, session);
    return { streamId, totalSeconds: effectiveTotal, mediaInfo };
  }

  async pullPcmChunk(
    streamId: string,
    maxSamples: number = DEFAULT_PULL_SAMPLES,
  ): Promise<PcmPullChunkResult> {
    const session = this.sessions.get(streamId);
    if (!session) {
      return {
        pcmBytes: new Uint8Array(0),
        samples: 0,
        eof: true,
        decodedSeconds: 0,
        totalSeconds: 0,
        pauseCount: 0,
      };
    }

    const targetBytes = Math.max(4096, Math.floor(maxSamples) * 4);

    while (
      session.queuedBytes < targetBytes &&
      !session.stdoutEnded &&
      !session.error &&
      !session.closed
    ) {
      if (session.paused) {
        session.paused = false;
        session.proc.stdout.resume();
      }
      await new Promise<void>((resolve) => {
        session.notifyWaiter = resolve;
      });
    }

    if (session.error) {
      this.closePcmStream(streamId);
      throw session.error;
    }

    const alignedAvailable = session.queuedBytes - (session.queuedBytes % 4);
    const takeBytes = Math.min(targetBytes, alignedAvailable);
    const outBuf = Buffer.allocUnsafe(takeBytes);

    let offset = 0;
    while (offset < takeBytes && session.buffers.length > 0) {
      const head = session.buffers[0];
      const need = takeBytes - offset;
      if (head.byteLength <= need) {
        head.copy(outBuf, offset);
        offset += head.byteLength;
        session.buffers.shift();
      } else {
        head.copy(outBuf, offset, 0, need);
        session.buffers[0] = head.subarray(need);
        offset += need;
      }
    }
    session.queuedBytes -= takeBytes;
    const samples = takeBytes / 4;
    session.emittedSamples += samples;

    if (session.paused && session.queuedBytes <= LOW_WATER_BYTES && !session.stdoutEnded && !session.closed) {
      session.paused = false;
      session.proc.stdout.resume();
    }

    const eof = (session.stdoutEnded && session.queuedBytes < 4) || session.closed;
    const result: PcmPullChunkResult = {
      pcmBytes: new Uint8Array(outBuf.buffer, outBuf.byteOffset, outBuf.byteLength),
      samples,
      eof,
      decodedSeconds: session.emittedSamples / 16000,
      totalSeconds: session.totalSeconds,
      pauseCount: session.pauseCount,
    };

    if (eof) {
      this.closePcmStream(streamId);
    }

    return result;
  }

  closePcmStream(streamId: string): void {
    const session = this.sessions.get(streamId);
    if (!session) return;
    session.closed = true;
    this.sessions.delete(streamId);
    session.buffers = [];
    session.queuedBytes = 0;
    if (!session.proc.killed) {
      session.proc.kill();
    }
    if (session.notifyWaiter) {
      const fn = session.notifyWaiter;
      session.notifyWaiter = null;
      fn();
    }
  }

  /**
   * Extracts lightweight waveform envelope peaks (0..1) for Canvas visualization.
   */
  async extractWaveformPeaks(
    filePath: string,
    bucketCount = 400,
    customFfmpegPath = '',
  ): Promise<{ peaks: number[]; durationSec: number }> {
    const { ffmpegPath } = await this.requireFfmpeg(customFfmpegPath);
    const info = await this.probeMedia(filePath, customFfmpegPath);
    if (!info.hasAudio || info.durationSec <= 0) {
      return { peaks: new Array(bucketCount).fill(0), durationSec: info.durationSec };
    }

    // Decode downsampled 2000 Hz mono s16le so even a 1-hour file is only 14MB stream processed in-flight
    const sampleRate = 2000;
    const totalExpectedSamples = Math.max(1, Math.ceil(info.durationSec * sampleRate));
    const samplesPerBucket = Math.max(1, Math.ceil(totalExpectedSamples / bucketCount));
    const peaks = new Float32Array(bucketCount);

    await new Promise<void>((resolve, reject) => {
      const proc = spawn(
        ffmpegPath,
        ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', filePath, '-vn', '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', 'pipe:1'],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
      );

      let sampleIdx = 0;
      let leftover: Buffer | null = null;

      proc.stdout.on('data', (chunk: Buffer) => {
        const buf = leftover ? Buffer.concat([leftover, chunk]) : chunk;
        const evenLen = buf.byteLength - (buf.byteLength % 2);
        for (let o = 0; o < evenLen; o += 2) {
          const val = Math.abs(buf.readInt16LE(o)) / 32768;
          const b = Math.min(bucketCount - 1, Math.floor(sampleIdx / samplesPerBucket));
          if (val > peaks[b]) peaks[b] = val;
          sampleIdx++;
        }
        leftover = evenLen < buf.byteLength ? buf.subarray(evenLen) : null;
      });

      proc.on('error', reject);
      proc.on('close', () => resolve());
    });

    let maxPeak = 0.01;
    for (let i = 0; i < peaks.length; i++) {
      if (peaks[i] > maxPeak) maxPeak = peaks[i];
    }
    const normalized = Array.from(peaks, (v) => Number((v / maxPeak).toFixed(4)));
    return { peaks: normalized, durationSec: info.durationSec };
  }

  private buildAudioCodecArgs(format: SupportedAudioFormat, bitrateKbps?: number, channels?: 1 | 2): string[] {
    const args: string[] = ['-vn'];
    if (channels) args.push('-ac', String(channels));

    switch (format) {
      case 'mp3':
        args.push('-c:a', 'libmp3lame', '-b:a', `${bitrateKbps || 192}k`);
        break;
      case 'wav':
        args.push('-c:a', 'pcm_s16le');
        break;
      case 'flac':
        args.push('-c:a', 'flac');
        break;
      case 'm4a':
        args.push('-c:a', 'aac', '-b:a', `${bitrateKbps || 160}k`, '-movflags', '+faststart');
        break;
      case 'ogg':
        args.push('-c:a', 'libvorbis', '-b:a', `${bitrateKbps || 160}k`);
        break;
      case 'opus':
        args.push('-c:a', 'libopus', '-b:a', `${bitrateKbps || 96}k`);
        break;
      case 'amr':
        args.push('-ar', '8000', '-ac', '1', '-c:a', 'libopencore_amrnb', '-b:a', '12.2k');
        break;
    }
    return args;
  }

  private async runFfmpegWithProgress(
    jobId: string,
    ffmpegPath: string,
    args: string[],
    totalSec: number,
    onProgress?: (p: ToolboxJobProgress) => void,
  ): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const fullArgs = ['-nostdin', '-hide_banner', '-y', '-progress', 'pipe:2', ...args];
      const proc = spawn(ffmpegPath, fullArgs, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.activeJobs.set(jobId, proc);

      let stderrTail = '';
      proc.stderr.on('data', (d: Buffer) => {
        const text = d.toString('utf8');
        stderrTail = (stderrTail + text).slice(-4000);
        const matches = [...text.matchAll(/out_time_us=(\d+)/g)];
        if (matches.length > 0) {
          const us = Number(matches[matches.length - 1][1]);
          const processedSec = Math.max(0, us / 1_000_000);
          const percent = totalSec > 0 ? Math.min(99, Math.round((processedSec / totalSec) * 100)) : 50;
          onProgress?.({ jobId, percent, processedSec, totalSec });
        }
      });

      proc.on('error', (err) => {
        this.activeJobs.delete(jobId);
        reject(err);
      });

      proc.on('close', (code) => {
        this.activeJobs.delete(jobId);
        if (code === 0) {
          onProgress?.({ jobId, percent: 100, processedSec: totalSec, totalSec });
          resolve();
        } else {
          reject(new Error(`FFmpeg 执行失败 (code ${code}): ${stderrTail.trim().slice(-500)}`));
        }
      });
    });
  }

  cancelToolboxJob(jobId: string): boolean {
    const proc = this.activeJobs.get(jobId);
    if (proc) {
      proc.kill();
      this.activeJobs.delete(jobId);
      return true;
    }
    return false;
  }

  async convertAudio(
    params: {
      jobId: string;
      inputPath: string;
      outputPath: string;
      targetFormat: SupportedAudioFormat;
      bitrateKbps?: number;
      customFfmpegPath?: string;
    },
    onProgress?: (p: ToolboxJobProgress) => void,
  ): Promise<ToolboxResult> {
    const { ffmpegPath } = await this.requireFfmpeg(params.customFfmpegPath);
    const info = await this.probeMedia(params.inputPath, params.customFfmpegPath);
    await fs.mkdir(path.dirname(params.outputPath), { recursive: true });

    const codecArgs = this.buildAudioCodecArgs(params.targetFormat, params.bitrateKbps);
    await this.runFfmpegWithProgress(
      params.jobId,
      ffmpegPath,
      ['-i', params.inputPath, ...codecArgs, params.outputPath],
      info.durationSec,
      onProgress,
    );

    const outStat = await fs.stat(params.outputPath);
    const outInfo = await this.probeMedia(params.outputPath, params.customFfmpegPath);
    return {
      outputPath: params.outputPath,
      inputSizeBytes: info.sizeBytes,
      outputSizeBytes: outStat.size,
      durationSec: outInfo.durationSec,
    };
  }

  async trimAudio(
    params: {
      jobId: string;
      inputPath: string;
      outputPath: string;
      startSec: number;
      endSec: number;
      targetFormat: SupportedAudioFormat;
      customFfmpegPath?: string;
    },
    onProgress?: (p: ToolboxJobProgress) => void,
  ): Promise<ToolboxResult> {
    if (params.endSec <= params.startSec) {
      throw new Error('结束时间必须大于开始时间');
    }
    const { ffmpegPath } = await this.requireFfmpeg(params.customFfmpegPath);
    const info = await this.probeMedia(params.inputPath, params.customFfmpegPath);
    await fs.mkdir(path.dirname(params.outputPath), { recursive: true });

    const clipDur = Math.max(0.1, params.endSec - params.startSec);
    const codecArgs = this.buildAudioCodecArgs(params.targetFormat);
    await this.runFfmpegWithProgress(
      params.jobId,
      ffmpegPath,
      ['-ss', params.startSec.toFixed(3), '-to', params.endSec.toFixed(3), '-i', params.inputPath, ...codecArgs, params.outputPath],
      clipDur,
      onProgress,
    );

    const outStat = await fs.stat(params.outputPath);
    const outInfo = await this.probeMedia(params.outputPath, params.customFfmpegPath);
    return {
      outputPath: params.outputPath,
      inputSizeBytes: info.sizeBytes,
      outputSizeBytes: outStat.size,
      durationSec: outInfo.durationSec,
    };
  }

  async compressAudio(
    params: {
      jobId: string;
      inputPath: string;
      outputPath: string;
      targetFormat: 'opus' | 'mp3' | 'm4a' | 'ogg';
      bitrateKbps: number;
      mono: boolean;
      sampleRate?: number;
      customFfmpegPath?: string;
    },
    onProgress?: (p: ToolboxJobProgress) => void,
  ): Promise<ToolboxResult> {
    const { ffmpegPath } = await this.requireFfmpeg(params.customFfmpegPath);
    const info = await this.probeMedia(params.inputPath, params.customFfmpegPath);
    await fs.mkdir(path.dirname(params.outputPath), { recursive: true });

    const codecArgs = this.buildAudioCodecArgs(params.targetFormat, params.bitrateKbps, params.mono ? 1 : undefined);
    if (params.sampleRate) {
      codecArgs.push('-ar', String(params.sampleRate));
    }

    await this.runFfmpegWithProgress(
      params.jobId,
      ffmpegPath,
      ['-i', params.inputPath, ...codecArgs, params.outputPath],
      info.durationSec,
      onProgress,
    );

    const outStat = await fs.stat(params.outputPath);
    const outInfo = await this.probeMedia(params.outputPath, params.customFfmpegPath);
    return {
      outputPath: params.outputPath,
      inputSizeBytes: info.sizeBytes,
      outputSizeBytes: outStat.size,
      durationSec: outInfo.durationSec,
    };
  }

  /**
   * Exports a slice of an audio/video file as a clean 16kHz mono 16-bit WAV file (used by External ASR adapter).
   */
  async exportWavSlice(
    inputPath: string,
    outputWavPath: string,
    startSec: number,
    durationSec: number,
    customFfmpegPath = '',
  ): Promise<void> {
    const { ffmpegPath } = await this.requireFfmpeg(customFfmpegPath);
    const res = await execCapture(
      ffmpegPath,
      [
        '-nostdin', '-hide_banner', '-y',
        '-ss', startSec.toFixed(3),
        '-t', durationSec.toFixed(3),
        '-i', inputPath,
        '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le',
        outputWavPath,
      ],
      120_000,
    );
    if (res.code !== 0) {
      throw new Error(`切片导出失败: ${res.stderr.trim()}`);
    }
  }
}

export const ffmpegService = new FfmpegService();
