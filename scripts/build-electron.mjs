import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

await Promise.all([
  build({
    entryPoints: [path.join(ROOT, 'electron', 'main.ts')],
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    outfile: path.join(ROOT, 'dist-electron', 'main.cjs'),
    external: ['electron'],
    sourcemap: true,
  }),
  build({
    entryPoints: [path.join(ROOT, 'electron', 'preload.ts')],
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    outfile: path.join(ROOT, 'dist-electron', 'preload.cjs'),
    external: ['electron'],
    sourcemap: true,
  }),
]);

console.log('[build-electron] Built dist-electron/main.cjs & preload.cjs');
