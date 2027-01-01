export type EngineId = 'tinyasr-wasm' | 'external-high-accuracy';

export interface WordItem {
  text: string;
  start: number;
  end: number;
  join?: boolean;
}

export interface ContextBiasConfig {
  title?: string;
  description?: string;
  keywords?: string;
}

export interface TranscribeOptions {
  language: string | 'auto';
  preferredChineseVariant?: 'zh-Hans' | 'zh-Hant';
  beamSize?: number; // 1 = greedy fast, 4 = full-context beam search
  contextBias?: ContextBiasConfig;
}

export type FileTranscribeEvent =
  | { type: 'status'; message: string }
  | { type: 'language-detected'; language: string; confidence: number }
  | { type: 'progress'; decodeProgress: number; inferProgress: number; decodedSeconds: number; totalSeconds: number }
  | { type: 'words'; words: WordItem[] }
  | { type: 'done'; words: WordItem[]; language: string; elapsedSec: number; audioDurationSec: number };

export type LiveSessionEvent =
  | { type: 'status'; message: string; threads?: number }
  | { type: 'language-detected'; language: string; confidence: number }
  | { type: 'partial'; open: WordItem[]; tail: WordItem[] }
  | { type: 'commit'; words: WordItem[] }
  | { type: 'replace'; words: WordItem[] }
  | { type: 'level'; rms: number; peak: number }
  | { type: 'stopped'; wavBlob: Blob | null }
  | { type: 'error'; message: string };

export interface ILiveAsrSession {
  stop(): Promise<void>;
}

export interface EngineRuntimeStatus {
  ready: boolean;
  threads: number;
  isolated: boolean;
  detail: string;
}

export interface IAsrEngine {
  readonly id: EngineId;
  readonly displayName: string;
  readonly supportsLiveMic: boolean;

  getStatus(): Promise<EngineRuntimeStatus>;

  transcribeFile(
    filePath: string,
    options: TranscribeOptions,
    onEvent: (ev: FileTranscribeEvent) => void,
    signal?: AbortSignal,
  ): Promise<{ words: WordItem[]; language: string; durationSec: number }>;

  startLiveSession(
    options: TranscribeOptions,
    onEvent: (ev: LiveSessionEvent) => void,
  ): Promise<ILiveAsrSession>;
}
