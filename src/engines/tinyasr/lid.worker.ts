/// <reference lib="webworker" />

// TinyLID spoken language identification worker (78 languages, 3.7 MiB INT4 Whisper-tiny encoder).
// Runs in its own shared memory pool so language detection can run independently of recognition.

interface TinyLidExports {
  memory?: WebAssembly.Memory;
  __tls_size?: WebAssembly.Global;
  tinyasr_alloc: (n: number) => number;
  tinyasr_web_parallel_for?: () => number;
  tinyasr_web_task?: (task: number, ctx: number, i: number) => void;
  tinylid_alloc: (n: number) => number;
  tinylid_dealloc: (p: number, n: number) => void;
  tinylid_load: (p: number, len: number) => number;
  tinylid_set_parallel_for: (m: number, pf: number, user: number, threads: number) => void;
  tinylid_num_languages: (m: number) => number;
  tinylid_language: (m: number, idx: number) => number;
  tinylid_predict: (m: number, audio: number, n: number, sr: number, exact: number, out: number) => number;
  tinylid_predict_parallel: (m: number, audio: number, n: number, sr: number, exact: number, out: number) => number;
}

let MEM: WebAssembly.Memory;
let helperCount = 0;
let ctl: Int32Array;
let runTask: ((task: number, ctx: number, i: number) => void) | undefined;
let ex: TinyLidExports | null = null;
let lidHandle = 0;
let numLangs = 0;

const SPIN = 2000;
const mem = () => new Uint8Array(MEM.buffer);

function readCStr(ptr: number): string {
  if (!ptr) return '';
  const m = mem();
  let end = ptr;
  while (m[end]) end++;
  return new TextDecoder().decode(m.slice(ptr, end));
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

async function instantiateLid(wasmSingle: ArrayBuffer, wasmMt: ArrayBuffer | null, threads: number): Promise<TinyLidExports> {
  const now = () => performance.now() / 1000;
  if (wasmMt && threads > 1 && self.crossOriginIsolated && typeof SharedArrayBuffer === 'function') {
    const helpers: Worker[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      MEM = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
      ctl = new Int32Array(new SharedArrayBuffer(64));
      const mod = new WebAssembly.Module(wasmMt);
      const inst = new WebAssembly.Instance(mod, { env: { memory: MEM, now, parallel_for } });
      const exportsObj = inst.exports as unknown as TinyLidExports;
      runTask = exportsObj.tinyasr_web_task;
      if (!runTask) throw new Error('not a threaded wasm build');
      const STACK = 1 << 20;
      const tlsBytes = Math.max(64, Number(exportsObj.__tls_size?.value || 64));

      await new Promise<void>((resolve, reject) => {
        let up = 0;
        timer = setTimeout(() => reject(new Error('LID helper worker timeout')), 8000);
        for (let k = 1; k < threads; k++) {
          const w = new Worker(new URL('./thread.worker.ts', import.meta.url), { type: 'module' });
          helpers.push(w);
          w.onerror = (e) => { e.preventDefault(); reject(new Error(e.message || 'LID worker error')); };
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
      console.warn('[tinylid] falling back to single-threaded mode:', err);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const inst = new WebAssembly.Instance(new WebAssembly.Module(wasmSingle), { env: { now } });
  const exportsObj = inst.exports as unknown as TinyLidExports;
  MEM = exportsObj.memory!;
  return exportsObj;
}

self.onmessage = async (ev: MessageEvent) => {
  const m = ev.data;
  try {
    if (m.type === 'init') {
      ex = await instantiateLid(m.wasm, m.mt, m.threads || 1);
      const modelBytes = new Uint8Array(m.model);
      const ptr = ex.tinylid_alloc(modelBytes.byteLength);
      mem().set(modelBytes, ptr);
      lidHandle = ex.tinylid_load(ptr, modelBytes.byteLength);
      ex.tinylid_dealloc(ptr, modelBytes.byteLength);
      if (!lidHandle) throw new Error('tinylid_load 返回空句柄，模型文件可能已损坏');

      if (helperCount > 0 && ex.tinyasr_web_parallel_for) {
        ex.tinylid_set_parallel_for(lidHandle, ex.tinyasr_web_parallel_for(), 0, helperCount + 1);
      }
      numLangs = ex.tinylid_num_languages(lidHandle);
      const langs: string[] = [];
      for (let i = 0; i < numLangs; i++) {
        langs.push(readCStr(ex.tinylid_language(lidHandle, i)));
      }
      self.postMessage({ type: 'ready', langs, threads: helperCount + 1 });
    } else if (m.type === 'predict') {
      if (!ex || !lidHandle) throw new Error('TinyLID 尚未初始化');
      const pcm = m.pcm as Float32Array;
      const audioPtr = ex.tinylid_alloc(pcm.length * 4);
      const outPtr = ex.tinylid_alloc(numLangs * 4);
      new Float32Array(MEM.buffer, audioPtr, pcm.length).set(pcm);
      const predictFn = helperCount > 0 ? ex.tinylid_predict_parallel : ex.tinylid_predict;
      const rc = predictFn(lidHandle, audioPtr, pcm.length, 16000, 0, outPtr);
      const probs = rc === 0 ? new Float32Array(MEM.buffer, outPtr, numLangs).slice() : null;
      ex.tinylid_dealloc(audioPtr, pcm.length * 4);
      ex.tinylid_dealloc(outPtr, numLangs * 4);
      self.postMessage({ type: 'probs', reqId: m.reqId, probs });
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      reqId: m?.reqId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
