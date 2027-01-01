import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WASM_DIR = path.join(ROOT, 'public', 'wasm');

function ensureDependencyBinaries() {
  const electronPathTxt = path.join(ROOT, 'node_modules', 'electron', 'path.txt');
  const electronInstaller = path.join(ROOT, 'node_modules', 'electron', 'install.js');
  if (!existsSync(electronPathTxt) && existsSync(electronInstaller)) {
    console.log('[setup-runtime] Ensuring Electron runtime binary...');
    const res = spawnSync(process.execPath, [electronInstaller], { cwd: path.dirname(electronInstaller), stdio: 'inherit' });
    if (res.status !== 0) throw new Error(`Electron installer exited with ${res.status}`);
  }
  const esbuildInstaller = path.join(ROOT, 'node_modules', 'esbuild', 'install.js');
  if (existsSync(esbuildInstaller)) {
    spawnSync(process.execPath, [esbuildInstaller], { cwd: path.dirname(esbuildInstaller), stdio: 'inherit' });
  }
}

const FILES = [
  'tinyasr-mt-relaxed.wasm',
  'tinyasr-mt.wasm',
  'tinyasr-relaxed.wasm',
  'tinyasr.wasm',
];

const MIRRORS = [
  'https://raw.githubusercontent.com/dkaraush/tinyasr/main/web',
  'https://cdn.jsdelivr.net/gh/dkaraush/tinyasr@main/web',
];

async function isValidWasm(filePath) {
  try {
    const buf = await fs.readFile(filePath);
    if (buf.byteLength < 100_000) return false;
    return buf[0] === 0x00 && buf[1] === 0x61 && buf[2] === 0x73 && buf[3] === 0x6d;
  } catch {
    return false;
  }
}

async function fetchWithFallback(fileName) {
  let lastErr = null;
  for (const base of MIRRORS) {
    const url = `${base}/${fileName}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength < 100_000 || buf[0] !== 0x00 || buf[1] !== 0x61 || buf[2] !== 0x73 || buf[3] !== 0x6d) {
        throw new Error(`Invalid WASM header from ${url}`);
      }
      return buf;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error(`Failed to fetch ${fileName}`);
}

async function main() {
  ensureDependencyBinaries();
  await fs.mkdir(WASM_DIR, { recursive: true });
  for (const fileName of FILES) {
    const target = path.join(WASM_DIR, fileName);
    if (await isValidWasm(target)) {
      console.log(`[setup-runtime] Cached & verified: ${fileName}`);
      continue;
    }
    console.log(`[setup-runtime] Downloading TinyASR kernel: ${fileName}...`);
    const buf = await fetchWithFallback(fileName);
    const tmp = `${target}.tmp`;
    await fs.writeFile(tmp, buf);
    await fs.rename(tmp, target);
    console.log(`[setup-runtime] Saved ${fileName} (${(buf.byteLength / 1024).toFixed(1)} KB)`);
  }
}

main().catch((err) => {
  console.error('[setup-runtime] Warning:', err.message);
  process.exitCode = 1;
});
