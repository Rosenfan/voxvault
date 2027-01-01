/// <reference lib="webworker" />

// TinyASR Coordinator Worker (WebAssembly SIMD + Multi-Threaded SharedArrayBuffer Pool).
// Supports:
// 1. Streaming pull-ack file transcription (tinyasr_file_new / push / next / finish) with constant ~3 MiB RAM
// 2. Context hotword biasing (tinyasr_file_set_context / tinyasr_session_set_context)
// 3. Real-time live microphone dictation (tinyasr_session_new / push / finish) + TinyPar paragraph formatting

interface TinyAsrWasmExports {
  memory?: WebAssembly.Memory;
  __tls_size?: WebAssembly.Global;
  tinyasr_version: () => number;
  tinyasr_alloc: (n: number) => number;
  tinyasr_dealloc: (p: number, n: number) => void;
  tinyasr_clock: () => number;
  tinyasr_web_parallel_for?: () => number;
  tinyasr_web_task?: (task: number, ctx: number, i: number) => void;
  tinyasr_load: (asr: number, asrLen: number, vad: number, vadLen: number, err: number, errLen: number) => number;
  tinyasr_set_para: (m: number, para: number, paraLen: number, err: number, errLen: number) => number;
  tinyasr_set_parallel_for: (m: number, pf: number, user: number, threads: number) => void;
  tinyasr_session_new: (m: number, lang: number, clock: number, beam: number, lowCpu: number, err: number, errLen: number) => number;
  tinyasr_session_set_context?: (s: number, title: number, desc: number, caption: number, score: number) => void;
  tinyasr_session_push: (s: number, pcm: number, n: number) => number;
  tinyasr_session_finish: (s: number) => number;
  tinyasr_session_free: (s: number) => void;
  tinyasr_file_new: (m: number, lang: number, beam: number, err: number, errLen: number) => number;
  tinyasr_file_set_context?: (f: number, title: number, desc: number, caption: number, score: number) => void;
  tinyasr_file_push: (f: number, pcm: number, n: number) => void;
  tinyasr_file_next: (f: number) => number;
  tinyasr_file_finish: (f: number) => void;
  tinyasr_file_lang: (f: number) => number;
  tinyasr_file_position: (f: number) => number;
  tinyasr_file_free: (f: number) => void;
}

let MEM: WebAssembly.Memory;
let helperCount = 0;
let ctl: Int32Array;
let runTask: ((task: number, ctx: number, i: number) => void) | undefined;
let x: TinyAsrWasmExports | null = null;

let vadBytes: Uint8Array | null = null;
let paraBytes: Uint8Array | null = null;
const loadedModels = new Map<string, number>();

let activeSession = 0;
let activeFile = 0;
let activeFileTotalSec = 0;

const SPIN = 2000;
const mem = () => new Uint8Array(MEM.buffer);

function readCStr(ptr: number): string | null {
  if (!ptr) return null;
  const m = mem();
  let end = ptr;
  while (m[end]) end++;
  return new TextDecoder().decode(m.slice(ptr, end));
}

function putBytes(b: Uint8Array): [number, number] {
  const ptr = x!.tinyasr_alloc(Math.max(1, b.byteLength));
  mem().set(b, ptr);
  return [ptr, b.byteLength];
}

function allocCStr(s: string): [number, number] {
  return putBytes(new TextEncoder().encode(s + '\0'));
}

function freeBuf([ptr, len]: [number, number]): void {
  if (ptr) x!.tinyasr_dealloc(ptr, Math.max(1, len));
}

function withPcm<T>(pcm: Float32Array, fn: (ptr: number) => T): T {
  const byteLen = Math.max(4, pcm.length * 4);
  const ptr = x!.tinyasr_alloc(byteLen);
  new Float32Array(MEM.buffer, ptr, pcm.length).set(pcm);
  try {
    return fn(ptr);
  } finally {
    x!.tinyasr_dealloc(ptr, byteLen);
  }
}

function parallel_for(n: number, task: number, ctx: number): void {
  ctl[1] = n;
  ctl[4] = task;
  ctl[5] = ctx;
  Atomics.store(ctl, 2, 0);
  Atomics.store(ctl, 3, 0);
  Atomics.add(ctl, 0, 1);
  Atomics.notify(ctl, 0);
  for (;;) {
    const i = Atomics.add(ctl, 2, 1);
    if (i >= n) break;
    runTask!(task, ctx, i);
  }
  for (let k = 0, done = 0; (done = Atomics.load(ctl, 3)) < helperCount; k++) {
    if (k > SPIN) Atomics.wait(ctl, 3, done, 1);
  }
}

async function instantiateAsr(
  wasmSingle: ArrayBuffer,
  wasmMt: ArrayBuffer | null,
  threads: number,
): Promise<TinyAsrWasmExports> {
  const now = () => performance.now() / 1000;
  if (wasmMt && threads > 1 && self.crossOriginIsolated && typeof SharedArrayBuffer === 'function') {
    const helpers: Worker[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      MEM = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
      ctl = new Int32Array(new SharedArrayBuffer(64));
      const mod = new WebAssembly.Module(wasmMt);
      const inst = new WebAssembly.Instance(mod, { env: { memory: MEM, now, parallel_for } });
      const exportsObj = inst.exports as unknown as TinyAsrWasmExports;
      runTask = exportsObj.tinyasr_web_task;
      if (!runTask) throw new Error('not a threaded tinyasr build');

      const STACK = 1 << 20;
      const tlsBytes = Math.max(64, Number(exportsObj.__tls_size?.value || 64));

      await new Promise<void>((resolve, reject) => {
        let up = 0;
        timer = setTimeout(() => reject(new Error('TinyASR helper thread startup timeout')), 10000);
        for (let k = 1; k < threads; k++) {
          const w = new Worker(new URL('./thread.worker.ts', import.meta.url), { type: 'module' });
          helpers.push(w);
          w.onerror = (e) => { e.preventDefault(); reject(new Error(e.message || 'Thread worker error')); };
          w.onmessage = () => { if (++up === threads - 1) resolve(); };
          w.postMessage({
            mod,
            memory: MEM,
            ctl,
            top: exportsObj.tinyasr_alloc(STACK) + STACK,
            tls: exportsObj.tinyasr_alloc(tlsBytes),
            spin: SPIN,
          });
        }
      });

      helperCount = helpers.length;
      for (const w of helpers) {
        w.onerror = null;
        w.onmessage = null;
      }
      return exportsObj;
    } catch (err) {
      helpers.forEach((w) => w.terminate());
      helperCount = 0;
      runTask = undefined;
      console.warn('[tinyasr-worker] Falling back to single-threaded WASM:', err);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const inst = new WebAssembly.Instance(new WebAssembly.Module(wasmSingle), { env: { now } });
  const exportsObj = inst.exports as unknown as TinyAsrWasmExports;
  MEM = exportsObj.memory!;
  return exportsObj;
}

function ensureModelLoaded(fileName: string, modelBuf?: ArrayBuffer): number {
  const existing = loadedModels.get(fileName);
  if (existing) return existing;
  if (!x || !vadBytes) throw new Error('TinyASR 引擎或 Silero VAD 尚未初始化');
  if (!modelBuf) throw new Error(`模型 ${fileName} 尚未加载到 Worker 内存`);

  const asrAlloc = putBytes(new Uint8Array(modelBuf));
  const vadAlloc = putBytes(vadBytes);
  const errPtr = x.tinyasr_alloc(512);
  mem()[errPtr] = 0;

  const handle = x.tinyasr_load(asrAlloc[0], asrAlloc[1], vadAlloc[0], vadAlloc[1], errPtr, 512);
  freeBuf(asrAlloc);
  freeBuf(vadAlloc);
  const errMsg = readCStr(errPtr);
  x.tinyasr_dealloc(errPtr, 512);

  if (!handle) {
    throw new Error(errMsg || `加载模型失败: ${fileName}`);
  }

  if (paraBytes) {
    const paraAlloc = putBytes(paraBytes);
    const pErr = x.tinyasr_alloc(256);
    mem()[pErr] = 0;
    x.tinyasr_set_para(handle, paraAlloc[0], paraAlloc[1], pErr, 256);
    freeBuf(paraAlloc);
    x.tinyasr_dealloc(pErr, 256);
  }

  if (helperCount > 0 && x.tinyasr_web_parallel_for) {
    x.tinyasr_set_parallel_for(handle, x.tinyasr_web_parallel_for(), 0, helperCount + 1);
  }

  loadedModels.set(fileName, handle);
  return handle;
}

function createWithLang(makeFn: (langPtr: number, errPtr: number, errLen: number) => number, lang: string): number {
  const langStr = allocCStr(lang);
  const errPtr = x!.tinyasr_alloc(512);
  mem()[errPtr] = 0;
  const ptr = makeFn(langStr[0], errPtr, 512);
  const errText = readCStr(errPtr);
  freeBuf(langStr);
  x!.tinyasr_dealloc(errPtr, 512);
  if (!ptr) {
    throw new Error(errText || `无法启动语种 "${lang}" 的识别会话`);
  }
  return ptr;
}

function applyContextBias(
  setter: ((handle: number, title: number, desc: number, cap: number, score: number) => void) | undefined,
  handle: number,
  bias?: { title?: string; description?: string; keywords?: string },
): void {
  if (!setter || !handle || !bias) return;
  const hasAny = Boolean(bias.title?.trim() || bias.description?.trim() || bias.keywords?.trim());
  if (!hasAny) return;
  const t = allocCStr(bias.title?.trim() || '');
  const d = allocCStr(bias.description?.trim() || '');
  const c = allocCStr(bias.keywords?.trim() || '');
  try {
    setter(handle, t[0], d[0], c[0], 1.5);
  } finally {
    freeBuf(t);
    freeBuf(d);
    freeBuf(c);
  }
}

function stopLiveSessionInternal(): void {
  if (!activeSession || !x) return;
  const jsonStr = readCStr(x.tinyasr_session_finish(activeSession));
  if (jsonStr) {
    self.postMessage({ type: 'live-events', events: JSON.parse(jsonStr) });
  }
  x.tinyasr_session_free(activeSession);
  activeSession = 0;
}

function drainFilePieces(reqId: string): void {
  if (!activeFile || !x) return;
  for (let ptr = x.tinyasr_file_next(activeFile); ptr; ptr = x.tinyasr_file_next(activeFile)) {
    const raw = readCStr(ptr);
    if (raw) {
      const words = JSON.parse(raw);
      const posSec = x.tinyasr_file_position(activeFile);
      const inferProgress = activeFileTotalSec > 0 ? Math.min(1, posSec / activeFileTotalSec) : 0;
      self.postMessage({
        type: 'file-words',
        reqId,
        words,
        positionSec: posSec,
        inferProgress,
      });
    }
  }
}

self.onmessage = async (ev: MessageEvent) => {
  const m = ev.data;
  try {
    switch (m.type) {
      case 'init': {
        vadBytes = new Uint8Array(m.vad);
        paraBytes = m.para ? new Uint8Array(m.para) : null;
        x = await instantiateAsr(m.wasm, m.mt, m.threads || 1);
        const version = x.tinyasr_version();
        self.postMessage({
          type: 'ready',
          reqId: m.reqId,
          threads: helperCount + 1,
          version,
        });
        break;
      }

      case 'update-para': {
        paraBytes = m.para ? new Uint8Array(m.para) : null;
        if (x && paraBytes) {
          for (const [, modelHandle] of loadedModels) {
            const pAlloc = putBytes(paraBytes);
            const pErr = x.tinyasr_alloc(256);
            x.tinyasr_set_para(modelHandle, pAlloc[0], pAlloc[1], pErr, 256);
            freeBuf(pAlloc);
            x.tinyasr_dealloc(pErr, 256);
          }
        }
        self.postMessage({ type: 'para-updated', reqId: m.reqId });
        break;
      }

      case 'load-model': {
        const t0 = performance.now();
        ensureModelLoaded(m.fileName, m.buf);
        self.postMessage({
          type: 'model-loaded',
          reqId: m.reqId,
          fileName: m.fileName,
          elapsedMs: performance.now() - t0,
        });
        break;
      }

      case 'file-start': {
        stopLiveSessionInternal();
        if (activeFile && x) {
          x.tinyasr_file_free(activeFile);
          activeFile = 0;
        }
        const modelHandle = ensureModelLoaded(m.fileName);
        const beam = typeof m.beamSize === 'number' && m.beamSize > 0 ? m.beamSize : 1;
        activeFileTotalSec = Number(m.totalSec || 0);
        activeFile = createWithLang(
          (l, err, n) => x!.tinyasr_file_new(modelHandle, l, beam, err, n),
          m.lang,
        );
        applyContextBias(x!.tinyasr_file_set_context?.bind(x), activeFile, m.contextBias);
        self.postMessage({ type: 'file-started', reqId: m.reqId });
        break;
      }

      case 'file-chunk': {
        if (!activeFile || !x) {
          self.postMessage({ type: 'file-chunk-ack', reqId: m.reqId, positionSec: 0 });
          return;
        }
        const pcm = m.pcm as Float32Array;
        // Feed in 5-second (80,000 samples) slices to drain ready words promptly
        for (let off = 0; off < pcm.length; off += 80_000) {
          const slice = pcm.subarray(off, Math.min(off + 80_000, pcm.length));
          withPcm(slice, (p) => x!.tinyasr_file_push(activeFile, p, slice.length));
          drainFilePieces(m.reqId);
        }
        const posSec = x.tinyasr_file_position(activeFile);
        self.postMessage({ type: 'file-chunk-ack', reqId: m.reqId, positionSec: posSec });
        break;
      }

      case 'file-finish': {
        if (!activeFile || !x) {
          self.postMessage({ type: 'file-done', reqId: m.reqId, lang: '' });
          return;
        }
        x.tinyasr_file_finish(activeFile);
        drainFilePieces(m.reqId);
        const lang = readCStr(x.tinyasr_file_lang(activeFile)) || '';
        x.tinyasr_file_free(activeFile);
        activeFile = 0;
        self.postMessage({ type: 'file-done', reqId: m.reqId, lang });
        break;
      }

      case 'file-abort': {
        if (activeFile && x) {
          x.tinyasr_file_free(activeFile);
          activeFile = 0;
        }
        self.postMessage({ type: 'file-aborted', reqId: m.reqId });
        break;
      }

      case 'live-start': {
        stopLiveSessionInternal();
        if (activeFile && x) {
          x.tinyasr_file_free(activeFile);
          activeFile = 0;
        }
        const modelHandle = ensureModelLoaded(m.fileName);
        const beam = typeof m.beamSize === 'number' && m.beamSize > 0 ? m.beamSize : 1;
        activeSession = createWithLang(
          (l, err, n) => x!.tinyasr_session_new(modelHandle, l, x!.tinyasr_clock(), beam, 0, err, n),
          m.lang,
        );
        applyContextBias(x!.tinyasr_session_set_context?.bind(x), activeSession, m.contextBias);
        self.postMessage({ type: 'live-started', reqId: m.reqId });
        break;
      }

      case 'live-audio': {
        if (!activeSession || !x) return;
        const pcm = m.pcm as Float32Array;
        const raw = withPcm(pcm, (p) => readCStr(x!.tinyasr_session_push(activeSession, p, pcm.length)));
        if (raw) {
          self.postMessage({ type: 'live-events', events: JSON.parse(raw) });
        }
        break;
      }

      case 'live-stop': {
        stopLiveSessionInternal();
        self.postMessage({ type: 'live-stopped', reqId: m.reqId });
        break;
      }
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      reqId: m?.reqId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
