import { WordItem } from '../engines/types';

export interface SubtitleCue {
  index: number;
  start: number;
  end: number;
  text: string;
  translation?: string;
}

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
const SENTENCE_END_RE = /[。？！.?!；;…]+["'”’）)]*$/;
const CLAUSE_PAUSE_RE = /[，,、：:]+$/;

function shouldInsertSpace(prevText: string, nextWord: WordItem): boolean {
  if (nextWord.join) return false;
  if (!prevText) return false;
  const lastChar = prevText[prevText.length - 1];
  const firstChar = nextWord.text[0] || '';
  if (!firstChar) return false;
  if (/^[\s\n.,!?;:，。？！；：、”’）)\]}>]/.test(firstChar)) return false;
  if (/[\s\n“‘（(\[{<]$/.test(lastChar)) return false;
  // Do not insert space between two CJK characters (TinyASR TZF6 emits timed Chinese units per character without join=true)
  if (CJK_CHAR_RE.test(lastChar) && CJK_CHAR_RE.test(firstChar)) return false;
  return true;
}

export function formatWordsToPlainText(
  words: WordItem[],
  opts?: { withTimestamps?: boolean },
): string {
  if (!words.length) return '';

  if (opts?.withTimestamps) {
    const cues = buildSubtitleCues(words, { maxCharsPerCue: 48, maxDurationSec: 12 });
    return cues
      .map((c) => `[${formatClockShort(c.start)}] ${c.text}`)
      .join('\n');
  }

  let out = '';
  for (const w of words) {
    if (w.text === '\n' || w.text === '\n\n') {
      out = out.trimEnd() + w.text;
      continue;
    }
    if (shouldInsertSpace(out, w)) {
      out += ' ';
    }
    out += w.text;
  }
  return out.replace(/[ \t]+\n/g, '\n').trim();
}

export function buildSubtitleCues(
  words: WordItem[],
  opts?: { maxCharsPerCue?: number; maxDurationSec?: number; silenceGapSec?: number },
): SubtitleCue[] {
  const maxChars = opts?.maxCharsPerCue ?? 36;
  const maxDur = opts?.maxDurationSec ?? 7.0;
  const gapThreshold = opts?.silenceGapSec ?? 0.85;

  const cues: SubtitleCue[] = [];
  let curText = '';
  let curStart = -1;
  let curEnd = 0;

  const flush = () => {
    const cleaned = curText.trim();
    if (cleaned) {
      cues.push({
        index: cues.length + 1,
        start: Math.max(0, curStart),
        end: Math.max(curStart + 0.2, curEnd),
        text: cleaned,
      });
    }
    curText = '';
    curStart = -1;
    curEnd = 0;
  };

  for (const w of words) {
    if (!w.text) continue;
    if (w.text === '\n' || w.text === '\n\n') {
      flush();
      continue;
    }

    const token = w.text.replace(/\s+/g, ' ').trim();
    if (!token) continue;

    if (curStart >= 0) {
      const gap = w.start - curEnd;
      const durIfAdded = Math.max(curEnd, w.end) - curStart;
      if (gap >= gapThreshold || durIfAdded > maxDur || curText.length + token.length > maxChars) {
        // Prefer flushing cleanly before appending the new word
        flush();
      }
    }

    if (curStart < 0) {
      curStart = w.start;
    }
    if (shouldInsertSpace(curText, { ...w, text: token })) {
      curText += ' ';
    }
    curText += token;
    curEnd = Math.max(curEnd, w.end);

    if (SENTENCE_END_RE.test(curText)) {
      flush();
    } else if (CLAUSE_PAUSE_RE.test(curText) && curText.length >= Math.floor(maxChars * 0.65)) {
      flush();
    }
  }

  flush();
  return cues;
}

export function formatSrtTimestamp(sec: number): string {
  const safe = Math.max(0, sec);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalS = Math.floor(totalMs / 1000);
  const s = totalS % 60;
  const totalM = Math.floor(totalS / 60);
  const m = totalM % 60;
  const h = Math.floor(totalM / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function formatVttTimestamp(sec: number): string {
  return formatSrtTimestamp(sec).replace(',', '.');
}

export function formatClockShort(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const s = safe % 60;
  const m = Math.floor(safe / 60) % 60;
  const h = Math.floor(safe / 3600);
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export type BilingualOrder = 'source-only' | 'translation-only' | 'source-top' | 'translation-top';

function renderCueLines(cue: SubtitleCue, mode: BilingualOrder): string {
  const src = cue.text.trim();
  const tr = cue.translation?.trim() || '';
  if (mode === 'source-only' || !tr) return src;
  if (mode === 'translation-only') return tr;
  if (mode === 'translation-top') return `${tr}\n${src}`;
  return `${src}\n${tr}`;
}

export function exportSrt(cues: SubtitleCue[], mode: BilingualOrder = 'source-only'): string {
  return cues
    .map((c, idx) => `${idx + 1}\n${formatSrtTimestamp(c.start)} --> ${formatSrtTimestamp(c.end)}\n${renderCueLines(c, mode)}`)
    .join('\n\n')
    .concat(cues.length ? '\n' : '');
}

export function exportVtt(cues: SubtitleCue[], mode: BilingualOrder = 'source-only'): string {
  const body = cues
    .map((c, idx) => `${idx + 1}\n${formatVttTimestamp(c.start)} --> ${formatVttTimestamp(c.end)}\n${renderCueLines(c, mode)}`)
    .join('\n\n');
  return `WEBVTT\n\n${body}${cues.length ? '\n' : ''}`;
}
