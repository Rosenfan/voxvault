import { contextBridge, ipcRenderer, webUtils } from 'electron';

const voxvaultApi = {
  // Extract native file path from dragged/selected DOM File in Electron 32+
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),

  // Settings (API keys encrypted via safeStorage in Main)
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch: Record<string, unknown>) => ipcRenderer.invoke('settings:update', patch),

  // File dialogs & approved media URLs
  openMediaDialog: (multi = false): Promise<string[]> => ipcRenderer.invoke('dialog:open-media', multi),
  approveMediaAndGetUrl: (filePath: string): Promise<{ filePath: string; mediaUrl: string }> =>
    ipcRenderer.invoke('media:approve-and-url', filePath),
  saveFileDialog: (opts: { defaultName: string; content?: string; filters?: Array<{ name: string; extensions: string[] }> }): Promise<string | null> =>
    ipcRenderer.invoke('dialog:save-file', opts),
  showItemInFolder: (targetPath: string): Promise<void> => ipcRenderer.invoke('shell:show-item', targetPath),
  openPath: (dirPath: string): Promise<string> => ipcRenderer.invoke('shell:open-path', dirPath),

  // FFmpeg & Pull-Based Backpressure 16kHz Float32 PCM stream
  getFfmpegStatus: () => ipcRenderer.invoke('ffmpeg:status'),
  probeMedia: (filePath: string) => ipcRenderer.invoke('ffmpeg:probe', filePath),
  openPcmStream: (filePath: string, opts?: { startSec?: number; durationSec?: number }) =>
    ipcRenderer.invoke('ffmpeg:pcm-open', filePath, opts),
  pullPcmChunk: (streamId: string, maxSamples?: number) =>
    ipcRenderer.invoke('ffmpeg:pcm-pull', streamId, maxSamples),
  closePcmStream: (streamId: string) =>
    ipcRenderer.invoke('ffmpeg:pcm-close', streamId),

  // FFmpeg Audio Toolbox
  extractWaveform: (filePath: string, bucketCount?: number) =>
    ipcRenderer.invoke('ffmpeg:waveform', filePath, bucketCount),
  convertAudio: (params: Record<string, unknown>) => ipcRenderer.invoke('ffmpeg:convert', params),
  trimAudio: (params: Record<string, unknown>) => ipcRenderer.invoke('ffmpeg:trim', params),
  compressAudio: (params: Record<string, unknown>) => ipcRenderer.invoke('ffmpeg:compress', params),
  cancelToolboxJob: (jobId: string) => ipcRenderer.invoke('ffmpeg:cancel-job', jobId),
  onToolboxProgress: (cb: (payload: { jobId: string; percent: number; processedSec: number; totalSec: number }) => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, data: { jobId: string; percent: number; processedSec: number; totalSec: number }) => cb(data);
    ipcRenderer.on('ffmpeg:job-progress', handler);
    return () => ipcRenderer.removeListener('ffmpeg:job-progress', handler);
  },

  // Offline Model Manager
  listModels: () => ipcRenderer.invoke('models:list'),
  downloadModel: (fileName: string) => ipcRenderer.invoke('models:download', fileName),
  cancelModelDownload: (fileName: string) => ipcRenderer.invoke('models:cancel-download', fileName),
  importModelsDialog: () => ipcRenderer.invoke('models:import-dialog'),
  importModelByPath: (filePath: string) => ipcRenderer.invoke('models:import-path', filePath),
  deleteModel: (fileName: string) => ipcRenderer.invoke('models:delete', fileName),
  readModelBytes: (fileName: string): Promise<Uint8Array> => ipcRenderer.invoke('models:read-bytes', fileName),
  onModelDownloadProgress: (cb: (payload: { fileName: string; downloadedBytes: number; totalBytes: number; phase: string; error?: string }) => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, data: { fileName: string; downloadedBytes: number; totalBytes: number; phase: string; error?: string }) => cb(data);
    ipcRenderer.on('models:download-progress', handler);
    return () => ipcRenderer.removeListener('models:download-progress', handler);
  },

  // Optional LLM (Meeting Summary & Subtitle Translation)
  streamMeetingSummary: (jobId: string, promptContent: string): Promise<string> =>
    ipcRenderer.invoke('llm:stream-summary', { jobId, promptContent }),
  onSummaryDelta: (cb: (payload: { jobId: string; delta: string }) => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, data: { jobId: string; delta: string }) => cb(data);
    ipcRenderer.on('llm:summary-delta', handler);
    return () => ipcRenderer.removeListener('llm:summary-delta', handler);
  },
  translateSubtitles: (jobId: string, items: Array<{ index: number; text: string }>, targetLanguageLabel: string) =>
    ipcRenderer.invoke('llm:translate-subtitles', { jobId, items, targetLanguageLabel }),
  onTranslateProgress: (cb: (payload: { jobId: string; done: number; total: number }) => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, data: { jobId: string; done: number; total: number }) => cb(data);
    ipcRenderer.on('llm:translate-progress', handler);
    return () => ipcRenderer.removeListener('llm:translate-progress', handler);
  },
  cancelLlmJob: (jobId: string) => ipcRenderer.invoke('llm:cancel', jobId),

  // Optional External High-Accuracy ASR Engine
  getExternalAsrStatus: () => ipcRenderer.invoke('external-asr:status'),
  transcribeWithExternalAsr: (params: { jobId: string; filePath: string; language: string; contextPrompt?: string }) =>
    ipcRenderer.invoke('external-asr:transcribe', params),
  onExternalAsrProgress: (cb: (payload: { jobId: string; progress: number; words?: Array<{ text: string; start: number; end: number }>; detectedLanguage?: string }) => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, data: { jobId: string; progress: number; words?: Array<{ text: string; start: number; end: number }>; detectedLanguage?: string }) => cb(data);
    ipcRenderer.on('external-asr:progress', handler);
    return () => ipcRenderer.removeListener('external-asr:progress', handler);
  },
  cancelExternalAsr: (jobId: string) => ipcRenderer.invoke('external-asr:cancel', jobId),
};

contextBridge.exposeInMainWorld('voxvault', voxvaultApi);
