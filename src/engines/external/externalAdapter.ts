import {
  EngineRuntimeStatus,
  FileTranscribeEvent,
  IAsrEngine,
  ILiveAsrSession,
  LiveSessionEvent,
  TranscribeOptions,
  WordItem,
} from '../types';

export class ExternalHighAccuracyEngine implements IAsrEngine {
  readonly id = 'external-high-accuracy' as const;
  readonly displayName = '高精度会议模式 (Faster-Whisper / FunASR 可插拔引擎)';
  readonly supportsLiveMic = false;

  async getStatus(): Promise<EngineRuntimeStatus> {
    const status = await window.voxvault.getExternalAsrStatus();
    return {
      ready: status.ready,
      threads: 1,
      isolated: Boolean(globalThis.crossOriginIsolated),
      detail: status.detail,
    };
  }

  async transcribeFile(
    filePath: string,
    options: TranscribeOptions,
    onEvent: (ev: FileTranscribeEvent) => void,
    signal?: AbortSignal,
  ): Promise<{ words: WordItem[]; language: string; durationSec: number }> {
    const status = await window.voxvault.getExternalAsrStatus();
    if (!status.ready) {
      throw new Error(`高精度引擎尚未就绪：${status.detail}。请在「设置 → 推理引擎」配置本地 Faster-Whisper / FunASR 服务或切换回 TinyASR 极速引擎。`);
    }

    const t0 = performance.now();
    const probe = await window.voxvault.probeMedia(filePath);
    const jobId = `ext-${Date.now()}`;

    const contextParts = [
      options.contextBias?.title,
      options.contextBias?.description,
      options.contextBias?.keywords,
    ].filter(Boolean);

    const unsub = window.voxvault.onExternalAsrProgress((payload) => {
      if (payload.jobId !== jobId) return;
      if (payload.words && payload.words.length > 0) {
        onEvent({ type: 'words', words: payload.words });
      }
      onEvent({
        type: 'progress',
        decodeProgress: payload.progress,
        inferProgress: payload.progress,
        decodedSeconds: payload.progress * probe.durationSec,
        totalSeconds: probe.durationSec,
      });
    });

    const onAbort = () => {
      window.voxvault.cancelExternalAsr(jobId).catch(() => {});
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      onEvent({ type: 'status', message: `正在调用高精度会议引擎转写 (${status.detail})...` });
      const res = await window.voxvault.transcribeWithExternalAsr({
        jobId,
        filePath,
        language: options.language,
        contextPrompt: contextParts.join('；'),
      });
      const elapsedSec = (performance.now() - t0) / 1000;
      onEvent({
        type: 'done',
        words: res.words,
        language: res.language,
        elapsedSec,
        audioDurationSec: probe.durationSec,
      });
      return {
        words: res.words,
        language: res.language,
        durationSec: probe.durationSec,
      };
    } finally {
      unsub();
      signal?.removeEventListener('abort', onAbort);
    }
  }

  async startLiveSession(
    _options: TranscribeOptions,
    _onEvent: (ev: LiveSessionEvent) => void,
  ): Promise<ILiveAsrSession> {
    throw new Error('实时麦克风流式听写请使用内置「TinyASR 极速离线引擎」，录音完成后可导出音频交由高精度会议引擎复核');
  }
}
