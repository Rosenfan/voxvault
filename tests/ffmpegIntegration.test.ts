import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FfmpegService } from '../electron/services/ffmpegService';

describe('FFmpeg real media pipeline & pull-based PCM backpressure integration', () => {
  const service = new FfmpegService();
  let tempDir = '';
  let sampleVideoMp4 = '';
  let sampleLongWav = '';

  beforeAll(async () => {
    const status = await service.detectBinaries();
    expect(status.available).toBe(true);
    expect(status.ffmpegPath).toBeTruthy();

    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'voxvault-ffmpeg-test-'));
    sampleVideoMp4 = path.join(tempDir, 'sample-video.mp4');
    sampleLongWav = path.join(tempDir, 'long-backpressure-35s.wav');

    // 1. Generate a real 6-second MP4 video with audio track
    const mp4Res = spawnSync(
      status.ffmpegPath!,
      [
        '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'lavfi', '-i', 'testsrc=duration=6:size=160x120:rate=10',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=6',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
        sampleVideoMp4,
      ],
      { windowsHide: true },
    );
    expect(mp4Res.status).toBe(0);

    // 2. Generate a 35-second stereo 48kHz WAV (> 20s HIGH_WATER_BYTES = 1.28MB when decoded to 16kHz f32le)
    const wavRes = spawnSync(
      status.ffmpegPath!,
      [
        '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'lavfi', '-i', 'sine=frequency=520:sample_rate=48000:duration=35',
        '-ac', '2',
        sampleLongWav,
      ],
      { windowsHide: true },
    );
    expect(wavRes.status).toBe(0);
  }, 30_000);

  afterAll(async () => {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('triggers stdout.pause() backpressure on fast FFmpeg stream and pulls exact 16kHz Float32 samples', async () => {
    const { streamId, totalSeconds } = await service.openPcmStream(sampleLongWav);
    expect(totalSeconds).toBeGreaterThanOrEqual(34.5);

    // Deliberately pause consumer for 500ms so FFmpeg exceeds 20s high-water mark (1.28 MB) and triggers stdout.pause()
    await new Promise((r) => setTimeout(r, 500));

    let totalSamples = 0;
    let maxPauseCount = 0;
    let eof = false;

    while (!eof) {
      const chunk = await service.pullPcmChunk(streamId, 16000 * 5);
      expect(chunk.pcmBytes.byteLength % 4).toBe(0);
      totalSamples += chunk.samples;
      if (chunk.pauseCount > maxPauseCount) maxPauseCount = chunk.pauseCount;
      eof = chunk.eof;
    }

    expect(maxPauseCount).toBeGreaterThanOrEqual(1);
    expect(totalSamples).toBeGreaterThan(34.5 * 16000);
    expect(totalSamples).toBeLessThan(35.5 * 16000);
  }, 20_000);

  it('extracts MP3 from MP4 video, trims audio segments, extracts waveform peaks, and compresses size', async () => {
    const extractedMp3 = path.join(tempDir, 'extracted.mp3');
    const convRes = await service.convertAudio({
      jobId: 'job-conv',
      inputPath: sampleVideoMp4,
      outputPath: extractedMp3,
      targetFormat: 'mp3',
      bitrateKbps: 128,
    });
    expect(convRes.outputSizeBytes).toBeGreaterThan(5000);
    expect(convRes.durationSec).toBeGreaterThan(5.5);

    const trimmedWav = path.join(tempDir, 'trimmed.wav');
    const trimRes = await service.trimAudio({
      jobId: 'job-trim',
      inputPath: extractedMp3,
      outputPath: trimmedWav,
      startSec: 1.0,
      endSec: 3.5,
      targetFormat: 'wav',
    });
    expect(trimRes.durationSec).toBeGreaterThan(2.2);
    expect(trimRes.durationSec).toBeLessThan(2.9);

    const wf = await service.extractWaveformPeaks(trimmedWav, 64);
    expect(wf.peaks.length).toBe(64);
    expect(Math.max(...wf.peaks)).toBeGreaterThan(0.5);

    const compressedOpus = path.join(tempDir, 'compressed.opus');
    const compRes = await service.compressAudio({
      jobId: 'job-comp',
      inputPath: sampleLongWav,
      outputPath: compressedOpus,
      targetFormat: 'opus',
      bitrateKbps: 32,
      mono: true,
    });
    expect(compRes.outputSizeBytes).toBeLessThan(compRes.inputSizeBytes * 0.1);
  }, 30_000);
});
