/// <reference lib="webworker" />

// Helper SIMD thread worker for TinyASR / TinyLID shared WebAssembly.Memory parallel_for pool.
// Modeled directly on dkaraush/tinyasr web/index.html (#helper-src).
self.onmessage = (ev: MessageEvent) => {
  const w = ev.data as {
    mod: WebAssembly.Module;
    memory: WebAssembly.Memory;
    ctl: Int32Array;
    top: number;
    tls: number;
    spin: number;
  };

  const instance = new WebAssembly.Instance(w.mod, {
    env: {
      memory: w.memory,
      now: () => performance.now() / 1000,
      parallel_for: () => {
        throw new Error('nested parallel_for step is not permitted');
      },
    },
  });

  const exportsObj = instance.exports as unknown as {
    __stack_pointer: WebAssembly.Global;
    __wasm_init_tls: (ptr: number) => void;
    tinyasr_web_task: (task: number, ctx: number, i: number) => void;
  };

  exportsObj.__stack_pointer.value = w.top;
  exportsObj.__wasm_init_tls(w.tls);
  self.postMessage('up');

  const ctl = w.ctl;
  const runTask = exportsObj.tinyasr_web_task;
  let seen = 0;

  for (;;) {
    for (let k = 0; Atomics.load(ctl, 0) === seen; k++) {
      if (k > w.spin) {
        Atomics.wait(ctl, 0, seen);
      }
    }
    seen = Atomics.load(ctl, 0);
    const n = ctl[1];
    const task = ctl[4];
    const ctx = ctl[5];
    for (;;) {
      const i = Atomics.add(ctl, 2, 1);
      if (i >= n) break;
      runTask(task, ctx, i);
    }
    Atomics.add(ctl, 3, 1);
    Atomics.notify(ctl, 3);
  }
};
