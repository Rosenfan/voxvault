import fs from 'node:fs/promises';
import { createWriteStream, createReadStream, existsSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import {
  buildResolvedModelPacks,
  OFFICIAL_MODELS_CATALOG,
  ResolvedModelPack,
  TINYASR_LIB_VERSION,
} from '../../src/core/languages';
import { resolveDataRootDir, settingsStore } from './settingsStore';

export interface LocalModelStatus extends ResolvedModelPack {
  installed: boolean;
  installedSizeBytes: number;
  updatedAt?: string;
}

interface ManifestRecord {
  fileName: string;
  version: number;
  sizeBytes: number;
  source: string;
  updatedAt: string;
}

export interface DownloadProgressPayload {
  fileName: string;
  downloadedBytes: number;
  totalBytes: number;
  phase: 'downloading' | 'unpacking' | 'done' | 'error';
  error?: string;
}

export class ModelManager {
  private activeDownloads = new Map<string, AbortController>();

  getModelsDir(): string {
    return path.join(resolveDataRootDir(), 'models');
  }

  private getManifestPath(): string {
    return path.join(this.getModelsDir(), 'models-manifest.json');
  }

  private async readManifest(): Promise<Record<string, ManifestRecord>> {
    try {
      const raw = await fs.readFile(this.getManifestPath(), 'utf8');
      return JSON.parse(raw) as Record<string, ManifestRecord>;
    } catch {
      return {};
    }
  }

  private async writeManifest(manifest: Record<string, ManifestRecord>): Promise<void> {
    await fs.mkdir(this.getModelsDir(), { recursive: true });
    const p = this.getManifestPath();
    const tmp = `${p}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(manifest, null, 2), 'utf8');
    await fs.rename(tmp, p);
  }

  async listModels(): Promise<{ modelsDir: string; items: LocalModelStatus[] }> {
    const modelsDir = this.getModelsDir();
    await fs.mkdir(modelsDir, { recursive: true });
    const manifest = await this.readManifest();
    const packs = buildResolvedModelPacks(OFFICIAL_MODELS_CATALOG, TINYASR_LIB_VERSION);

    const items: LocalModelStatus[] = [];
    for (const pack of packs) {
      const fullPath = path.join(modelsDir, pack.fileName);
      let installed = false;
      let installedSizeBytes = 0;
      try {
        const st = await fs.stat(fullPath);
        const rec = manifest[pack.fileName];
        const versionOk = !rec || rec.version <= TINYASR_LIB_VERSION;
        if (st.isFile() && st.size > 1024 && versionOk) {
          installed = true;
          installedSizeBytes = st.size;
        }
      } catch {
        installed = false;
      }

      items.push({
        ...pack,
        installed,
        installedSizeBytes,
        updatedAt: manifest[pack.fileName]?.updatedAt,
      });
    }

    return { modelsDir, items };
  }

  async downloadModel(
    fileName: string,
    onProgress?: (p: DownloadProgressPayload) => void,
  ): Promise<LocalModelStatus> {
    const packs = buildResolvedModelPacks(OFFICIAL_MODELS_CATALOG, TINYASR_LIB_VERSION);
    const pack = packs.find((p) => p.fileName === fileName);
    if (!pack) {
      throw new Error(`未知模型包: ${fileName}`);
    }

    if (this.activeDownloads.has(fileName)) {
      throw new Error(`模型 ${fileName} 正在下载中`);
    }

    const settings = await settingsStore.getPublicSettings();
    const mirrorBase = settings.hfMirror.replace(/\/+$/, '');
    const url = `${mirrorBase}/TelegramMessenger/TinyASR/resolve/main/${pack.relativePath}`;

    const modelsDir = this.getModelsDir();
    await fs.mkdir(modelsDir, { recursive: true });
    const targetPath = path.join(modelsDir, pack.fileName);
    const tmpPath = `${targetPath}.${Date.now()}.part`;

    const controller = new AbortController();
    this.activeDownloads.set(fileName, controller);

    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok || !res.body) {
        throw new Error(`下载失败 (HTTP ${res.status}): ${url}`);
      }

      const totalBytes = Number(res.headers.get('content-length') || 0) || Math.round(pack.approxSizeMb * 1024 * 1024);
      let downloadedBytes = 0;

      onProgress?.({ fileName, downloadedBytes: 0, totalBytes, phase: 'downloading' });

      const reader = res.body.getReader();
      const isGzipUrl = pack.gzFileName.endsWith('.gz');
      const contentEncoding = (res.headers.get('content-encoding') || '').toLowerCase();

      const nodeReadable = new Readable({
        async read() {
          try {
            const { done, value } = await reader.read();
            if (done) {
              this.push(null);
              return;
            }
            downloadedBytes += value.byteLength;
            onProgress?.({
              fileName,
              downloadedBytes,
              totalBytes,
              phase: 'downloading',
            });
            this.push(Buffer.from(value));
          } catch (err) {
            this.destroy(err as Error);
          }
        },
      });

      const outStream = createWriteStream(tmpPath);
      if (isGzipUrl && contentEncoding !== 'gzip') {
        await pipeline(nodeReadable, zlib.createGunzip(), outStream);
      } else {
        await pipeline(nodeReadable, outStream);
      }

      onProgress?.({ fileName, downloadedBytes, totalBytes, phase: 'unpacking' });

      const stat = await fs.stat(tmpPath);
      if (stat.size < 1024) {
        throw new Error(`解压后文件异常过小 (${stat.size} bytes)`);
      }

      await fs.rename(tmpPath, targetPath);

      const manifest = await this.readManifest();
      manifest[pack.fileName] = {
        fileName: pack.fileName,
        version: pack.version,
        sizeBytes: stat.size,
        source: url,
        updatedAt: new Date().toISOString(),
      };
      await this.writeManifest(manifest);

      onProgress?.({ fileName, downloadedBytes: totalBytes, totalBytes, phase: 'done' });
      const { items } = await this.listModels();
      return items.find((i) => i.fileName === fileName)!;
    } catch (err) {
      if (existsSync(tmpPath)) {
        await fs.unlink(tmpPath).catch(() => {});
      }
      onProgress?.({
        fileName,
        downloadedBytes: 0,
        totalBytes: 0,
        phase: 'error',
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    } finally {
      this.activeDownloads.delete(fileName);
    }
  }

  cancelDownload(fileName: string): boolean {
    const ctrl = this.activeDownloads.get(fileName);
    if (ctrl) {
      ctrl.abort();
      this.activeDownloads.delete(fileName);
      return true;
    }
    return false;
  }

  async importLocalModel(sourceFilePath: string): Promise<LocalModelStatus> {
    const baseName = path.basename(sourceFilePath);
    const isGz = baseName.toLowerCase().endsWith('.gz');
    const normalizedName = isGz ? baseName.slice(0, -3) : baseName;

    const packs = buildResolvedModelPacks(OFFICIAL_MODELS_CATALOG, TINYASR_LIB_VERSION);
    const matchedPack = packs.find(
      (p) => p.fileName.toLowerCase() === normalizedName.toLowerCase(),
    );
    if (!matchedPack) {
      throw new Error(
        `无法识别的模型文件名 "${baseName}"。请导入官方命名模型包（例如 zh.tzf.gz、en-ru-uk.tzf.gz、silero_vad.onnx.gz、tinylid.bin.gz、tinypar.tpar.gz）`,
      );
    }

    const modelsDir = this.getModelsDir();
    await fs.mkdir(modelsDir, { recursive: true });
    const targetPath = path.join(modelsDir, matchedPack.fileName);
    const tmpPath = `${targetPath}.${Date.now()}.import.part`;

    try {
      // Check magic header (0x1f 0x8b = gzip)
      const fd = await fs.open(sourceFilePath, 'r');
      const header = Buffer.alloc(2);
      await fd.read(header, 0, 2, 0);
      await fd.close();
      const actuallyGzipped = header[0] === 0x1f && header[1] === 0x8b;

      if (actuallyGzipped) {
        await pipeline(createReadStream(sourceFilePath), zlib.createGunzip(), createWriteStream(tmpPath));
      } else {
        await fs.copyFile(sourceFilePath, tmpPath);
      }

      const stat = await fs.stat(tmpPath);
      if (stat.size < 1024) {
        throw new Error(`导入的模型文件无效或已损坏 (${stat.size} bytes)`);
      }

      await fs.rename(tmpPath, targetPath);

      const manifest = await this.readManifest();
      manifest[matchedPack.fileName] = {
        fileName: matchedPack.fileName,
        version: matchedPack.version,
        sizeBytes: stat.size,
        source: 'local-import',
        updatedAt: new Date().toISOString(),
      };
      await this.writeManifest(manifest);

      const { items } = await this.listModels();
      return items.find((i) => i.fileName === matchedPack.fileName)!;
    } catch (err) {
      if (existsSync(tmpPath)) {
        await fs.unlink(tmpPath).catch(() => {});
      }
      throw err;
    }
  }

  async deleteModel(fileName: string): Promise<void> {
    const targetPath = path.join(this.getModelsDir(), path.basename(fileName));
    if (existsSync(targetPath)) {
      await fs.unlink(targetPath);
    }
    const manifest = await this.readManifest();
    delete manifest[fileName];
    await this.writeManifest(manifest);
  }

  async readModelBytes(fileName: string): Promise<Uint8Array> {
    const safeName = path.basename(fileName);
    const targetPath = path.join(this.getModelsDir(), safeName);
    const buf = await fs.readFile(targetPath);
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
}

export const modelManager = new ModelManager();
