import { ContextBiasConfig } from '../engines/types';
import { formatClockShort } from './subtitleFormatter';

export const DEFAULT_MEETING_PROMPT_TEMPLATE = `你是一名资深会议秘书与业务分析师。以下文本由本地离线语音识别引擎自动转写，可能包含同音错别字、口语重复或断句偏差。
请严格按以下步骤输出结构化 Markdown 会议纪要：

1. **术语与同音字自动纠错**：结合上下文及下方提供的【会议主题/参考词汇】静默修正明显的同音错字与专有名词（无需逐个罗列改错过程，仅在拿不准的关键人名/数据旁加 \`[待确认]\`）。
2. **一句话核心摘要**：用 50–100 字概括本次会议/录音的背景与最终拍板结论。
3. **关键议题与核心结论**：按讨论模块分点提炼核心观点、达成的共识与量化指标。
4. **待办事项（Action Items）**：使用 Markdown 表格输出（列：\`待办事项\` | \`负责人\` | \`截止/时间节点\` | \`原话依据摘要\`），未明确指派的填 \`待指派\`。
5. **风险点与未决问题**：列出仍存分歧或需会后跟进确认的事项。`;

export interface MeetingPromptInput {
  template: string;
  transcriptText: string;
  fileName?: string;
  durationSec?: number;
  languageLabel?: string;
  contextBias?: ContextBiasConfig;
}

export function buildMeetingPromptPayload(input: MeetingPromptInput): string {
  const headerInstructions = input.template.trim();
  const metaLines: string[] = [];

  if (input.fileName) metaLines.push(`- 音频来源：${input.fileName}`);
  if (typeof input.durationSec === 'number' && input.durationSec > 0) {
    metaLines.push(`- 录音时长：${formatClockShort(input.durationSec)}`);
  }
  if (input.languageLabel) metaLines.push(`- 识别语种：${input.languageLabel}`);
  if (input.contextBias?.title?.trim()) {
    metaLines.push(`- 会议主题：${input.contextBias.title.trim()}`);
  }
  if (input.contextBias?.description?.trim()) {
    metaLines.push(`- 背景/参会人：${input.contextBias.description.trim()}`);
  }
  if (input.contextBias?.keywords?.trim()) {
    metaLines.push(`- 专业术语/热词参考（用于同音错字校准）：${input.contextBias.keywords.trim()}`);
  }

  const metaBlock = metaLines.length > 0
    ? `\n\n---\n### 【会议元信息与纠错参考】\n${metaLines.join('\n')}`
    : '';

  return `${headerInstructions}${metaBlock}\n\n---\n### 【本地语音转写原始逐字稿】\n${input.transcriptText.trim()}\n`;
}
