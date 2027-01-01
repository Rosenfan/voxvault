import {
  EngineRuntimeStatus,
  FileTranscribeEvent,
  IAsrEngine,
  ILiveAsrSession,
  LiveSessionEvent,
  TranscribeOptions,
  WordItem,
} from '../types';
import { getLanguageLabel, resolvePackForLanguage } from '../../core/languages';

function bytesToAlignedFloat32(bytes: Uint8Array): Float32Array {
  const alignedLen = bytes.byteLength - (bytes.byteLength % 4);
  if (alignedLen <= 0) return new Float32Array(0);
  const copy = new Uint8Array(alignedLen);
  copy.set(bytes.subarray(0, alignedLen));
  return new Float32Array(copy.buffer);
}

/**
 * Upstream tinylid speech frame filter: keeps 30ms frames +12dB above noise floor (>= -55 dBFS) + 200ms padding.
 */
export function extractSpeechOnlyFrames(audio: Float32Array): Float32Array {
  const hop = 480; // 30ms at 16kHz
  const nf = Math.floor(audio.length / hop);
  if (!nf) return audio.subarray(0, 0);

  const db = new Float32Array(nf);
  for (let f = 0; f < nf; f++) {
    let energy = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) {
      energy += audio[i] * audio[i];
    }
    db[f] = 10 * Math.log10(energy / hop + 1e-12);
  }

  const sorted = Array.from(db).sort((a, b) => a - b);
  const floor = sorted[Math.floor(nf * 0.1)];
  const threshold = Math.max(floor + 12, -55);
  const pad = Math.round(0.2 / 0.03);

  const keep = new Uint8Array(nf);
  for (let f = 0; f < nf; f++) {
    if (db[f] > threshold) {
      for (let g = Math.max(0, f - pad); g <= Math.min(nf - 1, f + pad); g++) {
        keep[g] = 1;
      }
    }
  }

  let keptFrames = 0;
  for (let f = 0; f < nf; f++) keptFrames += keep[f];
  const out = new Float32Array(keptFrames * hop);
  let offset = 0;
  for (let f = 0; f < nf; f++) {
    if (keep[f]) {
      out.set(audio.subarray(f * hop, (f + 1) * hop), offset);
      offset += hop;
    }
  }
  return out;
}

export function encodePcmChunksToWavBlob(chunks: Float32Array[], sampleRate = 16000): Blob {
  const totalSamples = chunks.reduce((acc, c) => acc + c.length, 0);
  const buffer = new ArrayBuffer(44 + totalSamples * 2);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + totalSamples * 2, true);
  writeAscii(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, totalSamples * 2, true);

  let pos = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const clamped = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(pos, clamped * 32767, true);
      pos += 2;
    }
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

async function fetchWasmBinary(baseName: 'tinyasr' | 'tinyasr-mt'): Promise<ArrayBuffer> {
  const tryLoad = async (url: string): Promise<ArrayBuffer | null> => {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      return WebAssembly.validate(buf) ? buf : null;
    } catch {
      return null;
    }
  };

  const relaxed = await tryLoad(`./wasm/${baseName}-relaxed.wasm`);
  if (relaxed) return relaxed;

  const standard = await tryLoad(`./wasm/${baseName}.wasm`);
  if (standard) return standard;

  throw new Error(`未找到 TinyASR WASM 运行时内核 (${baseName}.wasm)，请运行 npm run setup:wasm`);
}

export class TinyAsrWasmEngine implements IAsrEngine {
  readonly id = 'tinyasr-wasm' as const;
  readonly displayName = 'TinyASR 极速离线引擎 (INT4 SIMD WASM)';
  readonly supportsLiveMic = true;

  private worker: Worker | null = null;
  private workerThreads = 1;
  private bootPromise: Promise<void> | null = null;
  private loadedPacksInWorker = new Set<string>();
  private hasParaLoaded = false;

  private lidWorker: Worker | null = null;
  private lidLangs: string[] = [];
  private lidBootPromise: Promise<void> | null = null;

  private reqCounter = 0;
  private pendingReqs = new Map<string, { resolve: (val: any) => void; reject: (err: Error) => void }>();
  private liveEventListener: ((events: any[]) => void) | null = null;
  private fileWordsListener: ((payload: { reqId: string; words: WordItem[]; positionSec: number; inferProgress: number }) => void) | null = null;

  private computeOptimalThreads(): number {
    if (!globalThis.crossOriginIsolated || typeof SharedArrayBuffer !== 'function') {
      return 1;
    }
    const cores = navigator.hardwareConcurrency || 4;
    return Math.min(4, Math.max(2, Math.floor(cores / 2)));
  }

  async getStatus(): Promise<EngineRuntimeStatus> {
    const isolated = Boolean(globalThis.crossOriginIsolated && typeof SharedArrayBuffer === 'function');
    const { items } = await window.voxvault.listModels();
    const vadInstalled = Boolean(items.find((i) => i.fileName === 'silero_vad.onnx')?.installed);
    const speechInstalledCount = items.filter((i) => !i.isHelper && i.installed).length;

    if (!vadInstalled || speechInstalledCount === 0) {
      return {
        ready: false,
        threads: this.worker ? this.workerThreads : this.computeOptimalThreads(),
        isolated,
        detail: !vadInstalled
          ? '需先下载或导入基础组件 Silero VAD (1.8 MB) 与至少一个语音模型包'
          : '需在「模型管理」下载或导入至少一个语种模型包（如简体中文 zh.tzf.gz）',
      };
    }

    return {
      ready: true,
      threads: this.worker ? this.workerThreads : this.computeOptimalThreads(),
      isolated,
      detail: isolated
        ? `跨源隔离已激活 (SharedArrayBuffer ${this.worker ? this.workerThreads : this.computeOptimalThreads()} 线程 SIMD 加速)`
        : '单线程 WASM 模式',
    };
  }

  private nextReqId(prefix: string): string {
    this.reqCounter += 1;
    return `${prefix}-${this.reqCounter}-${Date.now()}`;
  }

  private callWorker<T = any>(msg: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
    if (!this.worker) throw new Error('TinyASR Worker 尚未启动');
    const reqId = (msg.reqId as string) || this.nextReqId(String(msg.type || 'req'));
    msg.reqId = reqId;
    return new Promise<T>((resolve, reject) => {
      this.pendingReqs.set(reqId, { resolve, reject });
      this.worker!.postMessage(msg, transfer);
    });
  }

  private async ensureBooted(): Promise<void> {
    if (this.worker) {
      // Hot-load tinypar if user downloaded it after initial boot
      if (!this.hasParaLoaded) {
        const { items } = await window.voxvault.listModels();
        if (items.find((i) => i.fileName === 'tinypar.tpar')?.installed) {
          const paraBytes = await window.voxvault.readModelBytes('tinypar.tpar');
          const paraCopy = paraBytes.slice().buffer;
          await this.callWorker({ type: 'update-para', para: paraCopy }, [paraCopy]);
          this.hasParaLoaded = true;
        }
      }
      return;
    }
    if (this.bootPromise) return this.bootPromise;

    this.bootPromise = (async () => {
      const { items } = await window.voxvault.listModels();
      const vadItem = items.find((i) => i.fileName === 'silero_vad.onnx');
      if (!vadItem?.installed) {
        throw new Error('缺少必选基础模型 Silero VAD (silero_vad.onnx)，请先在「模型管理」一键下载或导入本地包');
      }

      const paraItem = items.find((i) => i.fileName === 'tinypar.tpar');
      const threads = this.computeOptimalThreads();

      const [wasmSingle, wasmMt, vadUint8, paraUint8] = await Promise.all([
        fetchWasmBinary('tinyasr'),
        threads > 1 ? fetchWasmBinary('tinyasr-mt').catch(() => null) : Promise.resolve(null),
        window.voxvault.readModelBytes('silero_vad.onnx'),
        paraItem?.installed ? window.voxvault.readModelBytes('tinypar.tpar').catch(() => null) : Promise.resolve(null),
      ]);

      const vadBuf = vadUint8.slice().buffer;
      const paraBuf = paraUint8 ? paraUint8.slice().buffer : null;

      const w = new Worker(new URL('./coordinator.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (ev: MessageEvent) => {
        const m = ev.data;
        if (m.type === 'live-events') {
          this.liveEventListener?.(m.events);
          return;
        }
        if (m.type === 'file-words') {
          this.fileWordsListener?.(m);
          return;
        }
        if (m.reqId && this.pendingReqs.has(m.reqId)) {
          const pending = this.pendingReqs.get(m.reqId)!;
          this.pendingReqs.delete(m.reqId);
          if (m.type === 'error') {
            pending.reject(new Error(m.message || 'TinyASR Worker 执行异常'));
          } else {
            pending.resolve(m);
          }
        }
      };
      w.onerror = (e) => {
        for (const [, p] of this.pendingReqs) {
          p.reject(new Error(e.message || 'TinyASR Worker 崩溃'));
        }
        this.pendingReqs.clear();
      };

      this.worker = w;
      const transfers: Transferable[] = [wasmSingle, vadBuf];
      if (paraBuf) transfers.push(paraBuf);
      if (wasmMt) transfers.push(wasmMt);

      const readyMsg = await this.callWorker<{ threads: number; version: number }>(
        {
          type: 'init',
          wasm: wasmSingle,
          mt: wasmMt,
          vad: vadBuf,
          para: paraBuf,
          threads,
        },
        transfers,
      );

      this.workerThreads = readyMsg.threads || 1;
      this.hasParaLoaded = Boolean(paraBuf);
    })().catch((err) => {
      this.worker?.terminate();
      this.worker = null;
      this.bootPromise = null;
      throw err;
    });

    return this.bootPromise;
  }

  private async ensureModelInWorker(packFileName: string, onStatus?: (msg: string) => void): Promise<void> {
    await this.ensureBooted();
    if (this.loadedPacksInWorker.has(packFileName)) return;

    const { items } = await window.voxvault.listModels();
    const item = items.find((i) => i.fileName === packFileName);
    if (!item?.installed) {
      throw new Error(`未安装模型包 "${packFileName}"（${item?.titleZh || packFileName}），请先在「模型管理」下载或导入`);
    }

    onStatus?.(`正在装载离线模型 ${packFileName}...`);
    const bytes = await window.voxvault.readModelBytes(packFileName);
    const buf = bytes.slice().buffer;
    await this.callWorker({ type: 'load-model', fileName: packFileName, buf }, [buf]);
    this.loadedPacksInWorker.add(packFileName);
  }

  private async ensureLidBooted(): Promise<void> {
    if (this.lidWorker) return;
    if (this.lidBootPromise) return this.lidBootPromise;

    this.lidBootPromise = (async () => {
      const { items } = await window.voxvault.listModels();
      const lidItem = items.find((i) => i.fileName === 'tinylid.bin');
      if (!lidItem?.installed) {
        throw new Error('开启自动语种检测需要先在「模型管理」下载或导入 TinyLID 模型 (tinylid.bin.gz, 3.7 MiB)');
      }

      const threads = Math.min(2, this.computeOptimalThreads());
      const [wasmSingle, wasmMt, lidBytes] = await Promise.all([
        fetchWasmBinary('tinyasr'),
        threads > 1 ? fetchWasmBinary('tinyasr-mt').catch(() => null) : Promise.resolve(null),
        window.voxvault.readModelBytes('tinylid.bin'),
      ]);

      const lidBuf = lidBytes.slice().buffer;
      const w = new Worker(new URL('./lid.worker.ts', import.meta.url), { type: 'module' });

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('TinyLID 初始化超时')), 12000);
        w.onmessage = (ev: MessageEvent) => {
          const m = ev.data;
          if (m.type === 'ready') {
            clearTimeout(timer);
            this.lidLangs = m.langs || [];
            resolve();
          } else if (m.type === 'error') {
            clearTimeout(timer);
            reject(new Error(m.message || 'TinyLID 初始化失败'));
          }
        };
        w.onerror = (e) => {
          clearTimeout(timer);
          reject(new Error(e.message || 'TinyLID Worker 错误'));
        };

        const transfers: Transferable[] = [wasmSingle, lidBuf];
        if (wasmMt) transfers.push(wasmMt);
        w.postMessage({ type: 'init', wasm: wasmSingle, mt: wasmMt, model: lidBuf, threads }, transfers);
      });

      this.lidWorker = w;
    })().catch((err) => {
      this.lidWorker?.terminate();
      this.lidWorker = null;
      this.lidBootPromise = null;
      throw err;
    });

    return this.lidBootPromise;
  }

  private async detectLanguageFromPcm(
    pcm: Float32Array,
    preferredZh: 'zh-Hans' | 'zh-Hant',
  ): Promise<{ exactCode: string; packFileName: string; confidence: number } | null> {
    await this.ensureLidBooted();
    if (!this.lidWorker || this.lidLangs.length === 0) return null;

    const speech = extractSpeechOnlyFrames(pcm);
    if (speech.length < 8000) return null; // < 0.5s of speech
    const clip = speech.slice(0, 30 * 16000); // max 30s

    const reqId = this.nextReqId('lid');
    const probs = await new Promise<Float32Array | null>((resolve, reject) => {
      const handler = (ev: MessageEvent) => {
        const m = ev.data;
        if (m.reqId !== reqId) return;
        this.lidWorker?.removeEventListener('message', handler);
        if (m.type === 'error') reject(new Error(m.message));
        else resolve(m.probs);
      };
      this.lidWorker!.addEventListener('message', handler);
      const copy = clip.slice();
      this.lidWorker!.postMessage({ type: 'predict', reqId, pcm: copy }, [copy.buffer]);
    });

    if (!probs) return null;

    // Prioritize installed speech packs if any are installed, else consider all supported TinyASR packs
    const { items } = await window.voxvault.listModels();
    const installedSet = new Set(items.filter((i) => !i.isHelper && i.installed).map((i) => i.fileName));

    const ranked = Array.from(probs)
      .map((p, idx) => ({ rawLang: this.lidLangs[idx], p }))
      .filter((x) => x.rawLang && x.rawLang !== 'nospeech' && x.rawLang !== 'other')
      .sort((a, b) => b.p - a.p);

    // First look for high-confidence hit among installed models
    for (const cand of ranked.slice(0, 5)) {
      const resolved = resolvePackForLanguage(cand.rawLang, preferredZh);
      if (resolved && installedSet.has(resolved.pack.fileName) && cand.p >= 0.25) {
        return {
          exactCode: resolved.exactCode,
          packFileName: resolved.pack.fileName,
          confidence: cand.p,
        };
      }
    }

    // Otherwise return overall top supported language (will tell user which pack is needed if missing)
    for (const cand of ranked) {
      const resolved = resolvePackForLanguage(cand.rawLang, preferredZh);
      if (resolved) {
        return {
          exactCode: resolved.exactCode,
          packFileName: resolved.pack.fileName,
          confidence: cand.p,
        };
      }
    }
    return null;
  }

  async transcribeFile(
    filePath: string,
    options: TranscribeOptions,
    onEvent: (ev: FileTranscribeEvent) => void,
    signal?: AbortSignal,
  ): Promise<{ words: WordItem[]; language: string; durationSec: number }> {
    const startTime = performance.now();
    const preferredZh = options.preferredChineseVariant || 'zh-Hans';
    await this.ensureBooted();

    onEvent({ type: 'status', message: '正在启动 FFmpeg 流式音频解码管线...' });
    const { streamId, totalSeconds } = await window.voxvault.openPcmStream(filePath);

    const bufferedInitialChunks: Float32Array[] = [];
    const allWords: WordItem[] = [];
    let fileReqId = '';

    const abortHandler = () => {
      if (fileReqId && this.worker) {
        this.callWorker({ type: 'file-abort' }).catch(() => {});
      }
      window.voxvault.closePcmStream(streamId).catch(() => {});
    };
    signal?.addEventListener('abort', abortHandler, { once: true });

    try {
      let targetCode = options.language;
      let packFileName = '';
      let streamEof = false;
      let latestDecodedSec = 0;

      if (targetCode === 'auto') {
        onEvent({ type: 'status', message: '正在采样前 30 秒语音进行 TinyLID 自动语种识别...' });
        let collectedSamples = 0;
        while (!streamEof && collectedSamples < 16000 * 30) {
          if (signal?.aborted) throw new Error('转写已取消');
          const pull = await window.voxvault.pullPcmChunk(streamId, 16000 * 8);
          streamEof = pull.eof;
          latestDecodedSec = pull.decodedSeconds;
          if (pull.samples > 0) {
            const chunk = bytesToAlignedFloat32(pull.pcmBytes);
            bufferedInitialChunks.push(chunk);
            collectedSamples += chunk.length;
          }
        }

        const merged = new Float32Array(collectedSamples);
        let offset = 0;
        for (const c of bufferedInitialChunks) {
          merged.set(c, offset);
          offset += c.length;
        }

        const detected = await this.detectLanguageFromPcm(merged, preferredZh);
        if (detected) {
          targetCode = detected.exactCode;
          packFileName = detected.packFileName;
          onEvent({
            type: 'language-detected',
            language: targetCode,
            confidence: detected.confidence,
          });
          onEvent({
            type: 'status',
            message: `已识别语种：${getLanguageLabel(targetCode)} (${Math.round(detected.confidence * 100)}%)`,
          });
        } else {
          const fallback = resolvePackForLanguage(preferredZh, preferredZh)!;
          targetCode = fallback.exactCode;
          packFileName = fallback.pack.fileName;
          onEvent({
            type: 'status',
            message: `未检测到明显语种特征，回退使用默认语种：${getLanguageLabel(targetCode)}`,
          });
        }
      } else {
        const resolved = resolvePackForLanguage(targetCode, preferredZh);
        if (!resolved) {
          throw new Error(`不支持的目标语种代码: ${targetCode}`);
        }
        targetCode = resolved.exactCode;
        packFileName = resolved.pack.fileName;
      }

      await this.ensureModelInWorker(packFileName, (msg) => onEvent({ type: 'status', message: msg }));

      fileReqId = this.nextReqId('file');
      this.fileWordsListener = (payload) => {
        if (Array.isArray(payload.words) && payload.words.length > 0) {
          allWords.push(...payload.words);
          onEvent({ type: 'words', words: payload.words });
        }
        onEvent({
          type: 'progress',
          decodeProgress: totalSeconds > 0 ? Math.min(1, latestDecodedSec / totalSeconds) : 0,
          inferProgress: payload.inferProgress,
          decodedSeconds: latestDecodedSec,
          totalSeconds,
        });
      };

      await this.callWorker({
        type: 'file-start',
        reqId: fileReqId,
        fileName: packFileName,
        lang: targetCode,
        beamSize: options.beamSize ?? 1,
        totalSec: totalSeconds,
        contextBias: options.contextBias,
      });

      onEvent({
        type: 'status',
        message: `正在多线程离线转写 (${this.workerThreads} 线程 SIMD)...`,
      });

      // 1. Replay buffered chunks from auto-detect (with backpressure ack on every chunk)
      for (const chunk of bufferedInitialChunks) {
        if (signal?.aborted) throw new Error('转写已取消');
        const copy = chunk.slice();
        const ack = await this.callWorker<{ positionSec: number }>(
          { type: 'file-chunk', pcm: copy },
          [copy.buffer],
        );
        onEvent({
          type: 'progress',
          decodeProgress: totalSeconds > 0 ? Math.min(1, latestDecodedSec / totalSeconds) : 0,
          inferProgress: totalSeconds > 0 ? Math.min(1, ack.positionSec / totalSeconds) : 0,
          decodedSeconds: latestDecodedSec,
          totalSeconds,
        });
      }
      bufferedInitialChunks.length = 0;

      // 2. Pull remaining PCM stream chunks one by one ONLY after Coordinator Worker ACKs previous chunk
      while (!streamEof) {
        if (signal?.aborted) throw new Error('转写已取消');
        const pull = await window.voxvault.pullPcmChunk(streamId, 16000 * 8);
        streamEof = pull.eof;
        latestDecodedSec = pull.decodedSeconds;

        if (pull.samples > 0) {
          const pcm = bytesToAlignedFloat32(pull.pcmBytes);
          const ack = await this.callWorker<{ positionSec: number }>(
            { type: 'file-chunk', pcm },
            [pcm.buffer],
          );
          onEvent({
            type: 'progress',
            decodeProgress: totalSeconds > 0 ? Math.min(1, latestDecodedSec / totalSeconds) : 1,
            inferProgress: totalSeconds > 0 ? Math.min(1, ack.positionSec / totalSeconds) : 0.95,
            decodedSeconds: latestDecodedSec,
            totalSeconds,
          });
        }
      }

      await this.callWorker({ type: 'file-finish' });
      const elapsedSec = (performance.now() - startTime) / 1000;

      onEvent({
        type: 'done',
        words: allWords,
        language: targetCode,
        elapsedSec,
        audioDurationSec: totalSeconds || latestDecodedSec,
      });

      return {
        words: allWords,
        language: targetCode,
        durationSec: totalSeconds || latestDecodedSec,
      };
    } finally {
      this.fileWordsListener = null;
      signal?.removeEventListener('abort', abortHandler);
      await window.voxvault.closePcmStream(streamId).catch(() => {});
    }
  }

  async startLiveSession(
    options: TranscribeOptions,
    onEvent: (ev: LiveSessionEvent) => void,
  ): Promise<ILiveAsrSession> {
    const preferredZh = options.preferredChineseVariant || 'zh-Hans';
    const initialLangInput = options.language === 'auto' ? preferredZh : options.language;
    const resolved = resolvePackForLanguage(initialLangInput, preferredZh);
    if (!resolved) {
      throw new Error(`不支持的听写语种: ${initialLangInput}`);
    }

    await this.ensureModelInWorker(resolved.pack.fileName, (msg) => onEvent({ type: 'status', message: msg }));

    const recordedChunks: Float32Array[] = [];
    this.liveEventListener = (events: any[]) => {
      for (const e of events) {
        if (e.type === 'commit' && Array.isArray(e.words)) {
          onEvent({ type: 'commit', words: e.words });
        } else if (e.type === 'replace' && Array.isArray(e.words)) {
          onEvent({ type: 'replace', words: e.words });
        } else if (e.type === 'partial') {
          onEvent({ type: 'partial', open: e.open || [], tail: e.tail || [] });
        }
      }
    };

    await this.callWorker({
      type: 'live-start',
      fileName: resolved.pack.fileName,
      lang: resolved.exactCode,
      beamSize: options.beamSize ?? 1,
      contextBias: options.contextBias,
    });

    // Open microphone with upstream 3-tap low-pass + linear 16kHz AudioWorklet resampler
    const openMicStream = async (rawAudio: boolean) => {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: rawAudio
          ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
          : true,
      });
      const ctx = new AudioContext();
      const workletCode = `
        class VoxVaultResampler extends AudioWorkletProcessor {
          constructor() {
            super();
            this.ratio = sampleRate / 16000;
            this.t = 0;
            this.prevRaw = 0;
            this.prevFiltered = 0;
            this.out = [];
          }
          process(inputs) {
            const ch = inputs[0] && inputs[0][0];
            if (!ch) return true;
            const r = this.ratio;
            const n = ch.length;
            const filtered = new Float32Array(n);
            for (let j = 0; j < n; j++) {
              const a = j > 0 ? ch[j - 1] : this.prevRaw;
              const b = ch[j];
              const d = j + 1 < n ? ch[j + 1] : ch[j];
              filtered[j] = r >= 2 ? (a + b + d) / 3 : b;
            }
            let t = this.t;
            while (t < n - 1) {
              const k = Math.floor(t);
              const frac = t - k;
              const a = k < 0 ? this.prevFiltered : filtered[k];
              this.out.push(a + (filtered[k + 1] - a) * frac);
              t += r;
            }
            this.t = t - n;
            this.prevRaw = ch[n - 1];
            this.prevFiltered = filtered[n - 1];
            if (this.out.length >= 640) {
              const chunk = Float32Array.from(this.out);
              this.out = [];
              this.port.postMessage(chunk, [chunk.buffer]);
            }
            return true;
          }
        }
        registerProcessor('voxvault-resampler', VoxVaultResampler);
      `;
      const blobUrl = URL.createObjectURL(new Blob([workletCode], { type: 'text/javascript' }));
      try {
        await ctx.audioWorklet.addModule(blobUrl);
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
      const source = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, 'voxvault-resampler');
      source.connect(node);
      if (ctx.state === 'suspended') await ctx.resume();
      return { stream, ctx, node };
    };

    let stopped = false;
    let peakObserved = 0;
    let samplesHeard = 0;
    let usingRaw = true;
    let activeMic = await openMicStream(true);

    const attachChunkHandler = (micObj: { stream: MediaStream; ctx: AudioContext; node: AudioWorkletNode }) => {
      micObj.node.port.onmessage = (ev: MessageEvent<Float32Array>) => {
        if (stopped) return;
        const chunk = ev.data;
        let sumSq = 0;
        let localPeak = 0;
        for (let i = 0; i < chunk.length; i++) {
          const abs = Math.abs(chunk[i]);
          if (abs > localPeak) localPeak = abs;
          sumSq += chunk[i] * chunk[i];
        }
        peakObserved = Math.max(peakObserved, localPeak);
        samplesHeard += chunk.length;

        onEvent({
          type: 'level',
          rms: Math.sqrt(sumSq / Math.max(1, chunk.length)),
          peak: localPeak,
        });

        // Upstream fallback: if raw mic delivers silence for 2s, reopen with OS/browser gain control enabled
        if (samplesHeard >= 32000 && peakObserved < 0.001 && usingRaw) {
          usingRaw = false;
          samplesHeard = 0;
          micObj.stream.getTracks().forEach((t) => t.stop());
          micObj.ctx.close().catch(() => {});
          openMicStream(false)
            .then((nextMic) => {
              if (stopped) {
                nextMic.stream.getTracks().forEach((t) => t.stop());
                nextMic.ctx.close().catch(() => {});
                return;
              }
              activeMic = nextMic;
              attachChunkHandler(nextMic);
            })
            .catch((err) => onEvent({ type: 'error', message: `麦克风重连失败: ${err.message}` }));
          return;
        }

        recordedChunks.push(chunk.slice());
        this.worker?.postMessage({ type: 'live-audio', pcm: chunk }, [chunk.buffer]);
      };
    };

    attachChunkHandler(activeMic);
    onEvent({
      type: 'status',
      message: `正在实时听写（${getLanguageLabel(resolved.exactCode)} · ${this.workerThreads} 线程本地推理）`,
      threads: this.workerThreads,
    });

    return {
      stop: async () => {
        if (stopped) return;
        stopped = true;
        activeMic.stream.getTracks().forEach((t) => t.stop());
        await activeMic.ctx.close().catch(() => {});
        await this.callWorker({ type: 'live-stop' }).catch(() => {});
        this.liveEventListener = null;
        const wavBlob = recordedChunks.length > 0 ? encodePcmChunksToWavBlob(recordedChunks) : null;
        onEvent({ type: 'stopped', wavBlob });
      },
    };
  }
}
