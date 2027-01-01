import { app, safeStorage } from 'electron';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_MEETING_PROMPT_TEMPLATE } from '../../src/core/meetingPrompt';

export { DEFAULT_MEETING_PROMPT_TEMPLATE };

export interface PublicAppSettings {
  activeEngineId: 'tinyasr-wasm' | 'external-high-accuracy';
  defaultLanguage: string;
  preferredChineseVariant: 'zh-Hans' | 'zh-Hant';
  autoDetectLanguage: boolean;
  hfMirror: 'https://huggingface.co' | 'https://hf-mirror.com';
  ffmpegCustomPath: string;
  llmBaseUrl: string;
  llmModel: string;
  hasLlmApiKey: boolean;
  llmApiKeyHint: string;
  meetingPromptTemplate: string;
  externalAsrMode: 'openai-http' | 'local-cli';
  externalAsrEndpoint: string;
  externalAsrModel: string;
  hasExternalAsrApiKey: boolean;
  externalAsrCliTemplate: string;
}

interface StoredSettingsFile extends Omit<PublicAppSettings, 'hasLlmApiKey' | 'llmApiKeyHint' | 'hasExternalAsrApiKey'> {
  encryptedLlmApiKey?: string;
  encryptedExternalAsrApiKey?: string;
  llmApiKeyHint?: string;
}

const DEFAULT_STORED: StoredSettingsFile = {
  activeEngineId: 'tinyasr-wasm',
  defaultLanguage: 'zh-Hans',
  preferredChineseVariant: 'zh-Hans',
  autoDetectLanguage: false,
  hfMirror: 'https://huggingface.co',
  ffmpegCustomPath: '',
  llmBaseUrl: 'https://api.openai.com/v1',
  llmModel: 'gpt-4o-mini',
  meetingPromptTemplate: DEFAULT_MEETING_PROMPT_TEMPLATE,
  externalAsrMode: 'openai-http',
  externalAsrEndpoint: 'http://127.0.0.1:8000/v1/audio/transcriptions',
  externalAsrModel: 'Systran/faster-whisper-large-v3',
  externalAsrCliTemplate: '',
};

export function resolveDataRootDir(): string {
  // Support green portable mode if a "portable-data" directory sits next to the executable
  const exeDir = path.dirname(app.getPath('exe'));
  const portableDir = path.join(exeDir, 'portable-data');
  if (app.isPackaged && existsSync(portableDir)) {
    return portableDir;
  }
  return app.getPath('userData');
}

function maskKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`;
}

function encryptSecret(plain: string): string {
  if (!plain.trim()) return '';
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('当前系统环境不支持 Electron safeStorage 系统级密钥加密，已拒绝明文保存 API Key');
  }
  return safeStorage.encryptString(plain.trim()).toString('base64');
}

function decryptSecret(encoded?: string): string {
  if (!encoded) return '';
  if (!safeStorage.isEncryptionAvailable()) return '';
  try {
    return safeStorage.decryptString(Buffer.from(encoded, 'base64'));
  } catch {
    return '';
  }
}

export class SettingsStore {
  private cached: StoredSettingsFile | null = null;

  private getFilePath(): string {
    return path.join(resolveDataRootDir(), 'settings.json');
  }

  private async loadRaw(): Promise<StoredSettingsFile> {
    if (this.cached) return this.cached;
    try {
      const txt = await fs.readFile(this.getFilePath(), 'utf8');
      const parsed = JSON.parse(txt) as Partial<StoredSettingsFile> & { llmApiKey?: string; externalAsrApiKey?: string };
      // Defensive scrub: never keep any legacy plaintext key field if someone hand-edited settings.json
      delete parsed.llmApiKey;
      delete parsed.externalAsrApiKey;
      this.cached = { ...DEFAULT_STORED, ...parsed };
    } catch {
      this.cached = { ...DEFAULT_STORED };
    }
    return this.cached;
  }

  private async saveRaw(next: StoredSettingsFile): Promise<void> {
    const filePath = this.getFilePath();
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
    await fs.rename(tmp, filePath);
    this.cached = next;
  }

  async getPublicSettings(): Promise<PublicAppSettings> {
    const raw = await this.loadRaw();
    const { encryptedLlmApiKey, encryptedExternalAsrApiKey, llmApiKeyHint, ...rest } = raw;
    return {
      ...rest,
      hasLlmApiKey: Boolean(encryptedLlmApiKey),
      llmApiKeyHint: encryptedLlmApiKey ? (llmApiKeyHint || '****') : '',
      hasExternalAsrApiKey: Boolean(encryptedExternalAsrApiKey),
    };
  }

  async updateSettings(
    patch: Partial<Omit<PublicAppSettings, 'hasLlmApiKey' | 'llmApiKeyHint' | 'hasExternalAsrApiKey'>> & {
      llmApiKey?: string;
      clearLlmApiKey?: boolean;
      externalAsrApiKey?: string;
      clearExternalAsrApiKey?: boolean;
    },
  ): Promise<PublicAppSettings> {
    const current = await this.loadRaw();
    const next: StoredSettingsFile = { ...current };

    const {
      llmApiKey,
      clearLlmApiKey,
      externalAsrApiKey,
      clearExternalAsrApiKey,
      ...plainPatch
    } = patch;

    Object.assign(next, plainPatch);

    if (clearLlmApiKey) {
      delete next.encryptedLlmApiKey;
      delete next.llmApiKeyHint;
    } else if (typeof llmApiKey === 'string' && llmApiKey.trim().length > 0) {
      next.encryptedLlmApiKey = encryptSecret(llmApiKey);
      next.llmApiKeyHint = maskKey(llmApiKey);
    }

    if (clearExternalAsrApiKey) {
      delete next.encryptedExternalAsrApiKey;
    } else if (typeof externalAsrApiKey === 'string' && externalAsrApiKey.trim().length > 0) {
      next.encryptedExternalAsrApiKey = encryptSecret(externalAsrApiKey);
    }

    await this.saveRaw(next);
    return this.getPublicSettings();
  }

  async getDecryptedLlmApiKey(): Promise<string> {
    const raw = await this.loadRaw();
    return decryptSecret(raw.encryptedLlmApiKey);
  }

  async getDecryptedExternalAsrApiKey(): Promise<string> {
    const raw = await this.loadRaw();
    return decryptSecret(raw.encryptedExternalAsrApiKey);
  }
}

export const settingsStore = new SettingsStore();
