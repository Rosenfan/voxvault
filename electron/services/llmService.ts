import { settingsStore } from './settingsStore';

export interface SubtitleTranslationInput {
  index: number;
  text: string;
}

export interface SubtitleTranslationOutput {
  index: number;
  translation: string;
}

export class LlmService {
  private activeControllers = new Map<string, AbortController>();

  private async resolveClientConfig(): Promise<{ baseUrl: string; model: string; apiKey: string }> {
    const pub = await settingsStore.getPublicSettings();
    const baseUrl = pub.llmBaseUrl.trim().replace(/\/+$/, '');
    const model = pub.llmModel.trim();
    const apiKey = await settingsStore.getDecryptedLlmApiKey();

    if (!baseUrl || !model) {
      throw new Error('请先在「设置」中配置 OpenAI 兼容 API 的 Base URL 与模型名称');
    }

    const isLocalHost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(baseUrl);
    if (!apiKey && !isLocalHost) {
      throw new Error('请先在「设置」中配置 API Key（经 Electron safeStorage 系统级加密存储）');
    }

    return {
      baseUrl,
      model,
      apiKey: apiKey || 'local-no-key',
    };
  }

  cancelJob(jobId: string): boolean {
    const ctrl = this.activeControllers.get(jobId);
    if (ctrl) {
      ctrl.abort();
      this.activeControllers.delete(jobId);
      return true;
    }
    return false;
  }

  async streamMeetingSummary(
    jobId: string,
    promptContent: string,
    onDelta: (chunk: string) => void,
  ): Promise<string> {
    const { baseUrl, model, apiKey } = await this.resolveClientConfig();
    const controller = new AbortController();
    this.activeControllers.set(jobId, controller);

    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          stream: true,
          temperature: 0.2,
          messages: [
            {
              role: 'user',
              content: promptContent,
            },
          ],
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const errBody = await res.text().catch(() => '');
        throw new Error(`大模型请求失败 (HTTP ${res.status}): ${errBody.slice(0, 300)}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';
      let fullText = '';

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });

        const lines = sseBuffer.split(/\r?\n/);
        sseBuffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload) as {
              choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
            };
            const delta = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content ?? '';
            if (delta) {
              fullText += delta;
              onDelta(delta);
            }
          } catch {
            // Ignore partial non-JSON keepalive comments
          }
        }
      }

      return fullText;
    } finally {
      this.activeControllers.delete(jobId);
    }
  }

  async translateSubtitles(
    jobId: string,
    items: SubtitleTranslationInput[],
    targetLanguageLabel: string,
    onProgress?: (done: number, total: number) => void,
  ): Promise<SubtitleTranslationOutput[]> {
    const { baseUrl, model, apiKey } = await this.resolveClientConfig();
    const controller = new AbortController();
    this.activeControllers.set(jobId, controller);

    const BATCH_SIZE = 20;
    const results: SubtitleTranslationOutput[] = [];

    try {
      for (let offset = 0; offset < items.length; offset += BATCH_SIZE) {
        if (controller.signal.aborted) {
          throw new Error('翻译任务已取消');
        }
        const batch = items.slice(offset, offset + BATCH_SIZE);

        const systemPrompt = `你是一名专业的音视频字幕翻译员。请将输入的 JSON 字幕数组逐条翻译为【${targetLanguageLabel}】。
严格要求：
1. 必须保持原有 index 一一对应，绝不可合并、遗漏或拆分条目。
2. 结合上下文修正明显的语音识别同音错字后再翻译，译文自然简洁适合字幕阅读。
3. 只输出纯 JSON 数组，格式为：[{"index": 1, "translation": "译文"}]，不要附加任何解释说明。`;

        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            stream: false,
            temperature: 0.2,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: JSON.stringify(batch) },
            ],
          }),
          signal: controller.signal,
        });

        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          throw new Error(`字幕翻译请求失败 (HTTP ${res.status}): ${errBody.slice(0, 300)}`);
        }

        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = (data.choices?.[0]?.message?.content || '').trim();
        const jsonMatch = content.match(/\[[\s\S]*\]/);
        if (!jsonMatch) {
          throw new Error(`模型返回了非预期的字幕翻译格式: ${content.slice(0, 200)}`);
        }
        const parsedBatch = JSON.parse(jsonMatch[0]) as SubtitleTranslationOutput[];
        const byIndex = new Map(parsedBatch.map((x) => [x.index, x.translation]));
        for (const item of batch) {
          results.push({
            index: item.index,
            translation: (byIndex.get(item.index) || '').trim() || item.text,
          });
        }
        onProgress?.(Math.min(items.length, offset + batch.length), items.length);
      }

      return results;
    } finally {
      this.activeControllers.delete(jobId);
    }
  }
}

export const llmService = new LlmService();
