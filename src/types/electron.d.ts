import type { PublicAppSettings } from '../../electron/services/settingsStore';
import type {
  FfmpegBinaryInfo,
  MediaProbeInfo,
  PcmPullChunkResult,
  SupportedAudioFormat,
  ToolboxJobProgress,
  ToolboxResult,
} from '../../electron/services/ffmpegService';
import type { DownloadProgressPayload, LocalModelStatus } from '../../electron/services/modelManager';

export interface VoxVaultBridge {
  getPathForFile: (file: File) => string;

  getSettings: () => Promise<PublicAppSettings>;
  updateSettings: (patch: Partial<PublicAppSettings> & {
    llmApiKey?: string;
    clearLlmApiKey?: boolean;
    externalAsrApiKey?: string;
    clearExternalAsrApiKey?: boolean;
  }) => Promise<PublicAppSettings>;

  openMediaDialog: (multi?: boolean) => Promise<string[]>;
  approveMediaAndGetUrl: (filePath: string) => Promise<{ filePath: string; mediaUrl: string }>;
  saveFileDialog: (opts: {
    defaultName: string;
    content?: string;
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => Promise<string | null>;
  showItemInFolder: (targetPath: string) => Promise<void>;
  openPath: (dirPath: string) => Promise<string>;

  getFfmpegStatus: () => Promise<FfmpegBinaryInfo>;
  probeMedia: (filePath: string) => Promise<MediaProbeInfo>;
  openPcmStream: (
    filePath: string,
    opts?: { startSec?: number; durationSec?: number },
  ) => Promise<{ streamId: string; totalSeconds: number; mediaInfo: MediaProbeInfo }>;
  pullPcmChunk: (streamId: string, maxSamples?: number) => Promise<PcmPullChunkResult>;
  closePcmStream: (streamId: string) => Promise<boolean>;

  extractWaveform: (filePath: string, bucketCount?: number) => Promise<{ peaks: number[]; durationSec: number }>;
  convertAudio: (params: {
    jobId: string;
    inputPath: string;
    outputPath: string;
    targetFormat: SupportedAudioFormat;
    bitrateKbps?: number;
  }) => Promise<ToolboxResult>;
  trimAudio: (params: {
    jobId: string;
    inputPath: string;
    outputPath: string;
    startSec: number;
    endSec: number;
    targetFormat: SupportedAudioFormat;
  }) => Promise<ToolboxResult>;
  compressAudio: (params: {
    jobId: string;
    inputPath: string;
    outputPath: string;
    targetFormat: 'opus' | 'mp3' | 'm4a' | 'ogg';
    bitrateKbps: number;
    mono: boolean;
    sampleRate?: number;
  }) => Promise<ToolboxResult>;
  cancelToolboxJob: (jobId: string) => Promise<boolean>;
  onToolboxProgress: (cb: (payload: ToolboxJobProgress) => void) => () => void;

  listModels: () => Promise<{ modelsDir: string; items: LocalModelStatus[] }>;
  downloadModel: (fileName: string) => Promise<LocalModelStatus>;
  cancelModelDownload: (fileName: string) => Promise<boolean>;
  importModelsDialog: () => Promise<LocalModelStatus[]>;
  importModelByPath: (filePath: string) => Promise<LocalModelStatus>;
  deleteModel: (fileName: string) => Promise<void>;
  readModelBytes: (fileName: string) => Promise<Uint8Array>;
  onModelDownloadProgress: (cb: (payload: DownloadProgressPayload) => void) => () => void;

  streamMeetingSummary: (jobId: string, promptContent: string) => Promise<string>;
  onSummaryDelta: (cb: (payload: { jobId: string; delta: string }) => void) => () => void;
  translateSubtitles: (
    jobId: string,
    items: Array<{ index: number; text: string }>,
    targetLanguageLabel: string,
  ) => Promise<Array<{ index: number; translation: string }>>;
  onTranslateProgress: (cb: (payload: { jobId: string; done: number; total: number }) => void) => () => void;
  cancelLlmJob: (jobId: string) => Promise<boolean>;

  getExternalAsrStatus: () => Promise<{ ready: boolean; detail: string }>;
  transcribeWithExternalAsr: (params: {
    jobId: string;
    filePath: string;
    language: string;
    contextPrompt?: string;
  }) => Promise<{ words: Array<{ text: string; start: number; end: number; join?: boolean }>; language: string }>;
  onExternalAsrProgress: (cb: (payload: {
    jobId: string;
    progress: number;
    words?: Array<{ text: string; start: number; end: number; join?: boolean }>;
    detectedLanguage?: string;
  }) => void) => () => void;
  cancelExternalAsr: (jobId: string) => Promise<boolean>;
}

declare global {
  interface Window {
    voxvault: VoxVaultBridge;
  }
}
