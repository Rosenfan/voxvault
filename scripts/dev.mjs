import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function run(cmd, args, env = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, {
      cwd: ROOT,
      stdio: 'inherit',
      shell: process.platform === 'win32',
      env: { ...process.env, ...env },
    });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited with ${code}`))));
    p.on('error', reject);
  });
}

function waitForServer(url, timeoutMs = 20_000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = async () => {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(1000) });
        if (res.ok || res.status < 500) {
          resolve();
          return;
        }
      } catch {
        // Server not ready yet
      }
      if (Date.now() - start > timeoutMs) {
        reject(new Error(`Timed out waiting for Vite at ${url}`));
      } else {
        setTimeout(check, 200);
      }
    };
    check();
  });
}

async function main() {
  await run('node', ['scripts/setup-runtime.mjs']);
  await run('node', ['scripts/build-electron.mjs']);

  const devUrl = 'http://127.0.0.1:5173';
  const vite = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', '5173', '--strictPort'], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

  try {
    await waitForServer(devUrl);
    const electronBin = process.platform === 'win32'
      ? path.join(ROOT, 'node_modules', '.bin', 'electron.cmd')
      : path.join(ROOT, 'node_modules', '.bin', 'electron');
    await run(electronBin, ['.'], { VITE_DEV_SERVER_URL: devUrl });
  } finally {
    vite.kill();
  }
}

main().catch((err) => {
  console.error('[dev]', err);
  process.exit(1);
});
