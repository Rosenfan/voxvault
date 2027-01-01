import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FfmpegService } from '../electron/services/ffmpegService';

describe('Pluggable External High-Accuracy OpenAI-compatible HTTP protocol & WAV slicing', () => {
  const ffmpeg = new FfmpegService();
  let server: http.Server;
  let endpointUrl = '';
  let tempDir = '';
  let testWav = '';

  beforeAll(async () => {
    const bins = await ffmpeg.detectBinaries();
    expect(bins.available).toBe(true);
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'voxvault-ext-test-'));
    testWav = path.join(tempDir, 'speech.wav');

    spawnSync(
      bins.ffmpegPath!,
      ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=400:duration=2', testWav],
      { windowsHide: true },
    );

    server = http.createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/v1/audio/transcriptions') {
        let bodySize = 0;
        req.on('data', (chunk: Buffer) => { bodySize += chunk.length; });
        req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              language: 'zh',
              words: [
                { word: '高精度', start: 0.1, end: 0.5 },
                { word: '会议模式', start: 0.52, end: 1.1 },
                { word: `(${bodySize > 1000 ? '音频已接收' : '空'})`, start: 1.15, end: 1.8 },
              ],
            }),
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as AddressInfo).port;
    endpointUrl = `http://127.0.0.1:${port}/v1/audio/transcriptions`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('exports 16kHz mono WAV slice and receives verbose_json word timestamps from local HTTP ASR server', async () => {
    const sliceOut = path.join(tempDir, 'slice-0.wav');
    await ffmpeg.exportWavSlice(testWav, sliceOut, 0, 2);
    const wavBuf = await fs.readFile(sliceOut);
    expect(wavBuf.byteLength).toBeGreaterThan(32_000);

    const form = new FormData();
    form.append('file', new Blob([wavBuf], { type: 'audio/wav' }), 'slice-0.wav');
    form.append('model', 'faster-whisper-large-v3');
    form.append('response_format', 'verbose_json');

    const res = await fetch(endpointUrl, { method: 'POST', body: form });
    expect(res.ok).toBe(true);
    const data = await res.json() as { language: string; words: Array<{ word: string }> };
    expect(data.language).toBe('zh');
    expect(data.words.map((w) => w.word).join('')).toContain('高精度会议模式(音频已接收)');
  });
});
