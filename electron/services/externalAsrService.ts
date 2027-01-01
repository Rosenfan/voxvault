import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { ffmpegService } from './ffmpegService';
import { settingsStore } from './settingsStore';

export interface ExternalWordItem {
  text: string;
  start: number;
  end: number;
  join?: boolean;
}

export interface ExternalTranscribeProgress {
  jobId: string;
  progress: number;
  words?: ExternalWordItem[];
  detectedLanguage?: string;
}

function parseSrtTimestamp(ts: string): number {
  const m = ts.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/);
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0').slice(0, 3)) / 1000;
}

function parseSrtToWordItems(srtText: string, offsetSec: number): ExternalWordItem[] {
  const blocks = srtText.trim().split(/\r?\n\r?\n+/);
  const items: ExternalWordItem[] = [];
  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx < 0) continue;
    const [startStr, endStr] = lines[timeLineIdx].split('-->');
    const text = lines.slice(timeLineIdx + 1).join(' ').trim();
    if (!text) continue;
    items.push({
      text,
      start: offsetSec + parseSrtTimestamp(startStr),
      end: offsetSec + parseSrtTimestamp(endStr),
    });
  }
  return items;
}

export class ExternalAsrService {
  private activeControllers = new Map<string, AbortController>();

  cancelJob(jobId: string): boolean {
    const ctrl = this.activeControllers.get(jobId);
    if (ctrl) {
      ctrl.abort();
      this.activeControllers.delete(jobId);
      return true;
    }
    return false;
  }

  async checkAvailability(): Promise<{ ready: boolean; detail: string }> {
    const pub = await settingsStore.getPublicSettings();
    if (pub.externalAsrMode === 'openai-http') {
      const endpoint = pub.externalAsrEndpoint.trim();
      if (!endpoint) return { ready: false, detail: '未配置高精度引擎 HTTP 端点' };
      return { ready: true, detail: `HTTP 端点: ${endpoint} (${pub.externalAsrModel || 'default'})` };
    }
    if (!pub.externalAsrCliTemplate.trim()) {
      return { ready: false, detail: '未配置本地 CLI 命令模板' };
    }
    return { ready: true, detail: `CLI 模式已配置` };
  }

  async transcribeFile(
    params: {
      jobId: string;
      filePath: string;
      language: string;
      contextPrompt?: string;
    },
    onProgress: (ev: ExternalTranscribeProgress) => void,
  ): Promise<{ words: ExternalWordItem[]; language: string }> {
    const pub = await settingsStore.getPublicSettings();
    const apiKey = await settingsStore.getDecryptedExternalAsrApiKey();
    const media = await ffmpegService.probeMedia(params.filePath, pub.ffmpegCustomPath);
    if (!media.hasAudio) {
      throw new Error('文件中未检测到音频轨');
    }

    const controller = new AbortController();
    this.activeControllers.set(params.jobId, controller);

    // Slice into 600s (10 min) 16kHz WAV chunks to avoid any HTTP multipart payload ceiling on multi-hour recordings
    const SLICE_SEC = 600;
    const totalSec = Math.max(1, media.durationSec);
    const sliceCount = Math.max(1, Math.ceil(totalSec / SLICE_SEC));
    const allWords: ExternalWordItem[] = [];
    let resolvedLang = params.language === 'auto' ? 'zh-Hans' : params.language;

    const workDir = path.join(os.tmpdir(), `voxvault-ext-${crypto.randomUUID()}`);
    await fs.mkdir(workDir, { recursive: true });

    try {
      for (let idx = 0; idx < sliceCount; idx++) {
        if (controller.signal.aborted) {
          throw new Error('高精度转写任务已取消');
        }
        const offsetSec = idx * SLICE_SEC;
        const durSec = Math.min(SLICE_SEC, Math.max(1, totalSec - offsetSec + 1));
        const sliceWav = path.join(workDir, `slice-${idx}.wav`);

        await ffmpegService.exportWavSlice(params.filePath, sliceWav, offsetSec, durSec, pub.ffmpegCustomPath);

        let chunkWords: ExternalWordItem[] = [];
        if (pub.externalAsrMode === 'openai-http') {
          const wavBuf = await fs.readFile(sliceWav);
          const form = new FormData();
          form.append('file', new Blob([wavBuf], { type: 'audio/wav' }), `slice-${idx}.wav`);
          if (pub.externalAsrModel.trim()) {
            form.append('model', pub.externalAsrModel.trim());
          }
          form.append('response_format', 'verbose_json');
          if (params.language && params.language !== 'auto') {
            form.append('language', params.language.split('-')[0]);
          }
          if (params.contextPrompt?.trim()) {
            form.append('prompt', params.contextPrompt.trim());
          }

          const headers: Record<string, string> = {};
          if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

          const res = await fetch(pub.externalAsrEndpoint.trim(), {
            method: 'POST',
            headers,
            body: form,
            signal: controller.signal,
          });
          if (!res.ok) {
            const errTxt = await res.text().catch(() => '');
            throw new Error(`高精度引擎请求失败 (HTTP ${res.status}): ${errTxt.slice(0, 300)}`);
          }
          const json = (await res.json()) as {
            language?: string;
            text?: string;
            words?: Array<{ word?: string; text?: string; start: number; end: number }>;
            segments?: Array<{ text: string; start: number; end: number }>;
          };
          if (json.language) resolvedLang = json.language;

          if (Array.isArray(json.words) && json.words.length > 0) {
            chunkWords = json.words.map((w) => ({
              text: (w.word ?? w.text ?? '').trim(),
              start: offsetSec + Number(w.start || 0),
              end: offsetSec + Number(w.end || 0),
            })).filter((w) => w.text.length > 0);
          } else if (Array.isArray(json.segments) && json.segments.length > 0) {
            chunkWords = json.segments.map((s) => ({
              text: s.text.trim(),
              start: offsetSec + Number(s.start || 0),
              end: offsetSec + Number(s.end || 0),
            })).filter((w) => w.text.length > 0);
          } else if (json.text?.trim()) {
            chunkWords = [{ text: json.text.trim(), start: offsetSec, end: offsetSec + durSec }];
          }
        } else {
          // Local CLI template execution: supports {input}, {output_srt}, {lang}
          const outSrt = path.join(workDir, `slice-${idx}.srt`);
          const langArg = params.language === 'auto' ? 'auto' : params.language.split('-')[0];
          const cmdLine = pub.externalAsrCliTemplate
            .replace(/\{input\}/g, `"${sliceWav}"`)
            .replace(/\{output_srt\}/g, `"${outSrt}"`)
            .replace(/\{output_dir\}/g, `"${workDir}"`)
            .replace(/\{lang\}/g, langArg);

          await new Promise<void>((resolve, reject) => {
            const child = spawn(cmdLine, { shell: true, windowsHide: true });
            let errOut = '';
            child.stderr.on('data', (d: Buffer) => { errOut += d.toString('utf8'); });
            controller.signal.addEventListener('abort', () => child.kill(), { once: true });
            child.on('error', reject);
            child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`CLI 退出码 ${code}: ${errOut.slice(-400)}`))));
          });

          const candidateSrt = existsSync(outSrt) ? outSrt : path.join(workDir, `slice-${idx}.wav.srt`);
          if (!existsSync(candidateSrt)) {
            throw new Error('CLI 执行完成但未找到输出的 SRT 字幕文件');
          }
          const srtContent = await fs.readFile(candidateSrt, 'utf8');
          chunkWords = parseSrtToWordItems(srtContent, offsetSec);
        }

        await fs.unlink(sliceWav).catch(() => {});
        allWords.push(...chunkWords);
        onProgress({
          jobId: params.jobId,
          progress: Math.min(1, (idx + 1) / sliceCount),
          words: chunkWords,
          detectedLanguage: resolvedLang,
        });
      }

      return { words: allWords, language: resolvedLang };
    } finally {
      this.activeControllers.delete(params.jobId);
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export const externalAsrService = new ExternalAsrService();
