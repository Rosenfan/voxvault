import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  session,
  shell,
} from 'electron';
import fs from 'node:fs/promises';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { ffmpegService, SupportedAudioFormat } from './services/ffmpegService';
import { modelManager } from './services/modelManager';
import { resolveDataRootDir, settingsStore } from './services/settingsStore';
import { llmService, SubtitleTranslationInput } from './services/llmService';
import { externalAsrService } from './services/externalAsrService';

// 1. Register privileged 'app://' scheme BEFORE app.whenReady() so packaged builds get true Cross-Origin Isolation
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      codeCache: true,
    },
  },
]);

const approvedMediaPaths = new Set<string>();
function approveMediaPath(p: string): string {
  const resolved = path.resolve(p);
  approvedMediaPaths.add(resolved);
  return resolved;
}

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.amr': 'audio/amr',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
};

const ISOLATION_HEADERS: Record<string, string> = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

let mainWindow: BrowserWindow | null = null;

function getDistDir(): string {
  return path.resolve(__dirname, '..', 'dist');
}

function registerAppProtocolHandler(): void {
  const distDir = getDistDir();

  protocol.handle('app', async (request) => {
    try {
      const url = new URL(request.url);

      // Local approved media streaming with HTTP Range support under COEP: require-corp
      if (url.hostname === 'media') {
        const encoded = url.pathname.replace(/^\/+/, '');
        const decodedPath = path.resolve(Buffer.from(encoded, 'base64url').toString('utf8'));
        if (!approvedMediaPaths.has(decodedPath) || !existsSync(decodedPath)) {
          return new Response('Forbidden or missing media file', { status: 403 });
        }

        const stat = statSync(decodedPath);
        const total = stat.size;
        const ext = path.extname(decodedPath).toLowerCase();
        const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
        const rangeHeader = request.headers.get('range');

        const baseMediaHeaders: Record<string, string> = {
          'Content-Type': contentType,
          'Accept-Ranges': 'bytes',
          'Access-Control-Allow-Origin': '*',
          'Cross-Origin-Resource-Policy': 'cross-origin',
        };

        if (rangeHeader) {
          const m = rangeHeader.match(/bytes=(\d*)-(\d*)/);
          if (m) {
            const start = m[1] ? parseInt(m[1], 10) : 0;
            const end = m[2] ? Math.min(total - 1, parseInt(m[2], 10)) : total - 1;
            if (start >= total || start > end) {
              return new Response(null, {
                status: 416,
                headers: { ...baseMediaHeaders, 'Content-Range': `bytes */${total}` },
              });
            }
            const chunkSize = end - start + 1;
            const webStream = Readable.toWeb(createReadStream(decodedPath, { start, end })) as ReadableStream;
            return new Response(webStream, {
              status: 206,
              headers: {
                ...baseMediaHeaders,
                'Content-Range': `bytes ${start}-${end}/${total}`,
                'Content-Length': String(chunkSize),
              },
            });
          }
        }

        const fullStream = Readable.toWeb(createReadStream(decodedPath)) as ReadableStream;
        return new Response(fullStream, {
          status: 200,
          headers: {
            ...baseMediaHeaders,
            'Content-Length': String(total),
          },
        });
      }

      // Frontend static bundle serving: app://bundle/...
      let relPath = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      if (!relPath || relPath.endsWith('/')) {
        relPath = path.join(relPath, 'index.html');
      }
      const targetFile = path.resolve(distDir, relPath);
      if (!targetFile.startsWith(distDir)) {
        return new Response('Forbidden', { status: 403, headers: ISOLATION_HEADERS });
      }

      const fileBytes = await fs.readFile(targetFile);
      const ext = path.extname(targetFile).toLowerCase();
      const mimeType = MIME_BY_EXT[ext] || 'application/octet-stream';

      return new Response(fileBytes, {
        status: 200,
        headers: {
          ...ISOLATION_HEADERS,
          'Content-Type': mimeType,
          'Cache-Control': 'no-cache',
        },
      });
    } catch (err) {
      return new Response(`Not Found: ${err instanceof Error ? err.message : String(err)}`, {
        status: 404,
        headers: ISOLATION_HEADERS,
      });
    }
  });
}

function registerIpcHandlers(): void {
  // Settings & safeStorage API key management
  ipcMain.handle('settings:get', () => settingsStore.getPublicSettings());
  ipcMain.handle('settings:update', (_ev, patch) => settingsStore.updateSettings(patch));

  // File dialogs & media URL approval
  ipcMain.handle('dialog:open-media', async (_ev, multi = false) => {
    const res = await dialog.showOpenDialog({
      title: '选择本地音频或视频文件',
      properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: [
        {
          name: '音视频文件',
          extensions: ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'opus', 'aac', 'amr', 'mp4', 'webm', 'mov', 'mkv'],
        },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    if (res.canceled) return [];
    return res.filePaths.map((p) => approveMediaPath(p));
  });

  ipcMain.handle('media:approve-and-url', (_ev, rawPath: string) => {
    if (!rawPath || !existsSync(rawPath)) {
      throw new Error(`文件不存在: ${rawPath}`);
    }
    const approved = approveMediaPath(rawPath);
    const encoded = Buffer.from(approved, 'utf8').toString('base64url');
    return { filePath: approved, mediaUrl: `app://media/${encoded}` };
  });

  ipcMain.handle('dialog:save-file', async (_ev, opts: { defaultName: string; content?: string; filters?: Electron.FileFilter[] }) => {
    const res = await dialog.showSaveDialog({
      defaultPath: opts.defaultName,
      filters: opts.filters,
    });
    if (res.canceled || !res.filePath) return null;
    if (typeof opts.content === 'string') {
      await fs.writeFile(res.filePath, opts.content, 'utf8');
    }
    return res.filePath;
  });

  ipcMain.handle('shell:show-item', (_ev, targetPath: string) => {
    if (existsSync(targetPath)) {
      shell.showItemInFolder(targetPath);
    } else {
      shell.openPath(path.dirname(targetPath));
    }
  });

  ipcMain.handle('shell:open-path', (_ev, dirPath: string) => shell.openPath(dirPath));

  // FFmpeg status, probe & Pull-Based Backpressure 16kHz Float32 PCM stream
  ipcMain.handle('ffmpeg:status', async () => {
    const pub = await settingsStore.getPublicSettings();
    return ffmpegService.detectBinaries(pub.ffmpegCustomPath);
  });

  ipcMain.handle('ffmpeg:probe', async (_ev, filePath: string) => {
    approveMediaPath(filePath);
    const pub = await settingsStore.getPublicSettings();
    return ffmpegService.probeMedia(filePath, pub.ffmpegCustomPath);
  });

  ipcMain.handle('ffmpeg:pcm-open', async (_ev, filePath: string, opts?: { startSec?: number; durationSec?: number }) => {
    approveMediaPath(filePath);
    const pub = await settingsStore.getPublicSettings();
    return ffmpegService.openPcmStream(filePath, {
      customFfmpegPath: pub.ffmpegCustomPath,
      startSec: opts?.startSec,
      durationSec: opts?.durationSec,
    });
  });

  ipcMain.handle('ffmpeg:pcm-pull', (_ev, streamId: string, maxSamples?: number) => {
    return ffmpegService.pullPcmChunk(streamId, maxSamples);
  });

  ipcMain.handle('ffmpeg:pcm-close', (_ev, streamId: string) => {
    ffmpegService.closePcmStream(streamId);
    return true;
  });

  // FFmpeg Audio Toolbox
  ipcMain.handle('ffmpeg:waveform', async (_ev, filePath: string, bucketCount = 360) => {
    approveMediaPath(filePath);
    const pub = await settingsStore.getPublicSettings();
    return ffmpegService.extractWaveformPeaks(filePath, bucketCount, pub.ffmpegCustomPath);
  });

  ipcMain.handle('ffmpeg:convert', async (ev, params: {
    jobId: string;
    inputPath: string;
    outputPath: string;
    targetFormat: SupportedAudioFormat;
    bitrateKbps?: number;
  }) => {
    const pub = await settingsStore.getPublicSettings();
    const res = await ffmpegService.convertAudio(
      { ...params, customFfmpegPath: pub.ffmpegCustomPath },
      (p) => ev.sender.send('ffmpeg:job-progress', p),
    );
    approveMediaPath(res.outputPath);
    return res;
  });

  ipcMain.handle('ffmpeg:trim', async (ev, params: {
    jobId: string;
    inputPath: string;
    outputPath: string;
    startSec: number;
    endSec: number;
    targetFormat: SupportedAudioFormat;
  }) => {
    const pub = await settingsStore.getPublicSettings();
    const res = await ffmpegService.trimAudio(
      { ...params, customFfmpegPath: pub.ffmpegCustomPath },
      (p) => ev.sender.send('ffmpeg:job-progress', p),
    );
    approveMediaPath(res.outputPath);
    return res;
  });

  ipcMain.handle('ffmpeg:compress', async (ev, params: {
    jobId: string;
    inputPath: string;
    outputPath: string;
    targetFormat: 'opus' | 'mp3' | 'm4a' | 'ogg';
    bitrateKbps: number;
    mono: boolean;
    sampleRate?: number;
  }) => {
    const pub = await settingsStore.getPublicSettings();
    const res = await ffmpegService.compressAudio(
      { ...params, customFfmpegPath: pub.ffmpegCustomPath },
      (p) => ev.sender.send('ffmpeg:job-progress', p),
    );
    approveMediaPath(res.outputPath);
    return res;
  });

  ipcMain.handle('ffmpeg:cancel-job', (_ev, jobId: string) => ffmpegService.cancelToolboxJob(jobId));

  // Offline Model Manager
  ipcMain.handle('models:list', () => modelManager.listModels());
  ipcMain.handle('models:download', (ev, fileName: string) => {
    return modelManager.downloadModel(fileName, (p) => {
      ev.sender.send('models:download-progress', p);
    });
  });
  ipcMain.handle('models:cancel-download', (_ev, fileName: string) => modelManager.cancelDownload(fileName));
  ipcMain.handle('models:import-dialog', async () => {
    const res = await dialog.showOpenDialog({
      title: '导入本地离线 TinyASR 模型包 (.tzf.gz / .onnx.gz / .bin.gz / .tpar.gz)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'TinyASR 模型包', extensions: ['gz', 'tzf', 'onnx', 'bin', 'tpar'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) return [];
    const imported = [];
    for (const p of res.filePaths) {
      imported.push(await modelManager.importLocalModel(p));
    }
    return imported;
  });
  ipcMain.handle('models:import-path', (_ev, filePath: string) => modelManager.importLocalModel(filePath));
  ipcMain.handle('models:delete', (_ev, fileName: string) => modelManager.deleteModel(fileName));
  ipcMain.handle('models:read-bytes', (_ev, fileName: string) => modelManager.readModelBytes(fileName));

  // Optional LLM (Meeting Summary & Subtitle Batch Translation)
  ipcMain.handle('llm:stream-summary', (ev, params: { jobId: string; promptContent: string }) => {
    return llmService.streamMeetingSummary(params.jobId, params.promptContent, (delta) => {
      ev.sender.send('llm:summary-delta', { jobId: params.jobId, delta });
    });
  });
  ipcMain.handle('llm:translate-subtitles', (ev, params: { jobId: string; items: SubtitleTranslationInput[]; targetLanguageLabel: string }) => {
    return llmService.translateSubtitles(params.jobId, params.items, params.targetLanguageLabel, (done, total) => {
      ev.sender.send('llm:translate-progress', { jobId: params.jobId, done, total });
    });
  });
  ipcMain.handle('llm:cancel', (_ev, jobId: string) => llmService.cancelJob(jobId));

  // Optional Pluggable External High-Accuracy ASR Engine (Faster-Whisper / FunASR)
  ipcMain.handle('external-asr:status', () => externalAsrService.checkAvailability());
  ipcMain.handle('external-asr:transcribe', (ev, params: { jobId: string; filePath: string; language: string; contextPrompt?: string }) => {
    approveMediaPath(params.filePath);
    return externalAsrService.transcribeFile(params, (p) => {
      ev.sender.send('external-asr:progress', p);
    });
  });
  ipcMain.handle('external-asr:cancel', (_ev, jobId: string) => externalAsrService.cancelJob(jobId));
}

async function createMainWindow(isSelfTest = false): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 1024,
    minHeight: 700,
    show: !isSelfTest,
    title: 'VoxVault — 纯离线本地音视频工作站',
    backgroundColor: '#020617',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl && !isSelfTest) {
    await win.loadURL(devUrl);
  } else {
    await win.loadURL('app://bundle/index.html');
  }

  return win;
}

async function runIsolationSelfTestIfRequested(): Promise<boolean> {
  const selfTestArg = process.argv.includes('--self-test-isolation');
  if (!selfTestArg) return false;

  const outArg = process.argv.find((a) => a.startsWith('--self-test-out='));
  const outPath = outArg ? outArg.slice('--self-test-out='.length) : '';
  const audioArg = process.argv.find((a) => a.startsWith('--self-test-audio='));
  const testAudioPath = audioArg ? audioArg.slice('--self-test-audio='.length) : '';
  const langArg = process.argv.find((a) => a.startsWith('--self-test-lang='));
  const testLang = langArg ? langArg.slice('--self-test-lang='.length) : 'zh-Hans';

  try {
    if (testAudioPath) {
      const { items } = await modelManager.listModels();
      if (!items.find((i) => i.fileName === 'silero_vad.onnx')?.installed) {
        await modelManager.downloadModel('silero_vad.onnx');
      }
      const neededPack = testLang.startsWith('zh') ? 'zh.tzf' : 'en-ru-uk.tzf';
      if (!items.find((i) => i.fileName === neededPack)?.installed) {
        await modelManager.downloadModel(neededPack);
      }
    }

    const win = await createMainWindow(true);
    // Allow React + Worker bootstrap a brief moment
    await new Promise((r) => setTimeout(r, 1200));
    const escapedAudio = JSON.stringify(testAudioPath);
    const escapedLang = JSON.stringify(testLang);
    const report = await win.webContents.executeJavaScript(`
      (async () => {
        const ff = await window.voxvault.getFfmpegStatus();
        const base = {
          href: window.location.href,
          protocol: window.location.protocol,
          crossOriginIsolated: window.crossOriginIsolated === true,
          hasSharedArrayBuffer: typeof SharedArrayBuffer === 'function',
          hardwareConcurrency: navigator.hardwareConcurrency,
          ffmpegAvailable: ff.available,
          ffmpegSource: ff.source,
          rootRendered: (document.getElementById('root')?.innerHTML.length ?? 0) > 20,
        };
        const audioPath = ${escapedAudio};
        if (audioPath && window.__voxvaultEngineRegistry) {
          const eng = window.__voxvaultEngineRegistry.get('tinyasr-wasm');
          const res = await eng.transcribeFile(audioPath, { language: ${escapedLang}, beamSize: 1 }, () => {});
          const st = await eng.getStatus();
          base.asrThreads = st.threads;
          base.wordCount = res.words.length;
          base.recognizedText = res.words.map((w) => w.text).join('');
          base.durationSec = res.durationSec;
        }
        return base;
      })()
    `);

    // Verify safeStorage round-trip encryption & zero plaintext on disk
    const probeSecret = 'dummy-key-probe-987654';
    await settingsStore.updateSettings({ llmApiKey: probeSecret });
    const decrypted = await settingsStore.getDecryptedLlmApiKey();
    const rawSettingsDisk = await fs.readFile(path.join(resolveDataRootDir(), 'settings.json'), 'utf8');
    report.safeStorageRoundTripOk = decrypted === probeSecret;
    report.safeStorageNoPlaintextOnDisk = !rawSettingsDisk.includes(probeSecret) && rawSettingsDisk.includes('encryptedLlmApiKey');
    await settingsStore.updateSettings({ clearLlmApiKey: true });

    const json = JSON.stringify(report, null, 2);
    if (outPath) {
      await fs.writeFile(outPath, json, 'utf8');
    }
    process.stdout.write(`SELF_TEST_RESULT:${json}\n`);
    const ok = Boolean(report.crossOriginIsolated && report.hasSharedArrayBuffer && report.protocol === 'app:');
    app.exit(ok ? 0 : 2);
  } catch (err) {
    const msg = JSON.stringify({ error: err instanceof Error ? err.message : String(err) });
    if (outPath) {
      await fs.writeFile(outPath, msg, 'utf8').catch(() => {});
    }
    process.stderr.write(`SELF_TEST_ERROR:${msg}\n`);
    app.exit(1);
  }
  return true;
}

app.whenReady().then(async () => {
  // Dev mode HTTP response header enforcement alongside Vite server headers
  if (process.env.VITE_DEV_SERVER_URL) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      const responseHeaders = {
        ...details.responseHeaders,
        'Cross-Origin-Opener-Policy': ['same-origin'],
        'Cross-Origin-Embedder-Policy': ['require-corp'],
      };
      callback({ responseHeaders });
    });
  }

  registerAppProtocolHandler();
  registerIpcHandlers();

  if (await runIsolationSelfTestIfRequested()) {
    return;
  }

  mainWindow = await createMainWindow(false);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
