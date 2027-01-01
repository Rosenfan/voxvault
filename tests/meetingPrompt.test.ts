import { describe, expect, it } from 'vitest';
import { buildMeetingPromptPayload } from '../src/core/meetingPrompt';

describe('MeetingPrompt builder', () => {
  it('combines structured AI correction instructions, context hotwords, metadata, and raw transcript', () => {
    const template = '请纠正同音错别字并输出核心结论与待办表格。';
    const output = buildMeetingPromptPayload({
      template,
      transcriptText: '下午三点我们确认一下微服务网关上线的负责人。',
      fileName: 'weekly-sync.mp4',
      durationSec: 1845,
      languageLabel: '简体中文',
      contextBias: {
        title: 'Q3 架构周会',
        description: '张三、李四',
        keywords: 'VoxVault, TinyASR, Kubernetes',
      },
    });

    expect(output).toContain('请纠正同音错别字并输出核心结论与待办表格。');
    expect(output).toContain('weekly-sync.mp4');
    expect(output).toContain('30:45');
    expect(output).toContain('Q3 架构周会');
    expect(output).toContain('VoxVault, TinyASR, Kubernetes');
    expect(output).toContain('下午三点我们确认一下微服务网关上线的负责人。');
  });
});
