import { describe, expect, it } from 'vitest';
import {
  buildSubtitleCues,
  exportSrt,
  exportVtt,
  formatSrtTimestamp,
  formatWordsToPlainText,
} from '../src/core/subtitleFormatter';
import { WordItem } from '../src/engines/types';

describe('SubtitleFormatter (CJK character joins, code-switching & bilingual SRT/VTT)', () => {
  const sampleMixedWords: WordItem[] = [
    { text: '今', start: 0.1, end: 0.25 },
    { text: '天', start: 0.25, end: 0.4 },
    { text: '评', start: 0.4, end: 0.55 },
    { text: '审', start: 0.55, end: 0.7 },
    { text: 'TinyASR', start: 0.75, end: 1.1 },
    { text: 'v10', start: 1.12, end: 1.35 },
    { text: '方', start: 1.4, end: 1.55 },
    { text: '案', start: 1.55, end: 1.7 },
    { text: '。', start: 1.7, end: 1.75, join: true },
    { text: '\n\n', start: 1.75, end: 1.75, join: true },
    { text: 'Next', start: 2.8, end: 3.0 },
    { text: 'action', start: 3.02, end: 3.3 },
    { text: 'item.', start: 3.32, end: 3.6 },
  ];

  it('joins CJK characters without extra spaces while preserving spaces around inline English tokens', () => {
    const txt = formatWordsToPlainText(sampleMixedWords);
    expect(txt).toBe('今天评审 TinyASR v10 方案。\n\nNext action item.');
  });

  it('splits cues on sentence endings and paragraph breaks and formats valid SRT & VTT', () => {
    const cues = buildSubtitleCues(sampleMixedWords);
    expect(cues.length).toBe(2);
    expect(cues[0].text).toBe('今天评审 TinyASR v10 方案。');
    expect(cues[1].text).toBe('Next action item.');

    cues[0].translation = 'Reviewing the TinyASR v10 plan today.';
    cues[1].translation = '下一项待办行动。';

    const bilingualSrt = exportSrt(cues, 'source-top');
    expect(bilingualSrt).toContain('00:00:00,100 --> 00:00:01,750');
    expect(bilingualSrt).toContain('今天评审 TinyASR v10 方案。\nReviewing the TinyASR v10 plan today.');

    const vtt = exportVtt(cues, 'translation-top');
    expect(vtt.startsWith('WEBVTT\n\n')).toBe(true);
    expect(vtt).toContain('00:00:02.800 --> 00:00:03.600');
    expect(vtt).toContain('下一项待办行动。\nNext action item.');
  });

  it('formats hour-boundary SRT timestamps accurately', () => {
    expect(formatSrtTimestamp(3661.045)).toBe('01:01:01,045');
  });
});
