import type { LyricLine } from '@/types/music';

export const SOLO_LYRIC_GAP_HOLD_MS = 2500;
export const SOLO_LYRIC_GAP_FADE_MS = 1800;
export const SOLO_LYRIC_DIM_OPACITY = 0.36;

export type SoloLyricSizeClass = '' | 'is-long' | 'is-very-long';
export type SoloLyricPhase = 'active' | 'hold' | 'fade' | 'hidden';

export interface SoloLyricState {
  text: string;
  translation: string;
  key: string;
  lineIndex: number;
  opacity: number;
  phase: SoloLyricPhase;
  sizeClass: SoloLyricSizeClass;
}

function getSoloSizeClass(text: string): SoloLyricSizeClass {
  const length = Array.from(text).length;
  if (length > 46) return 'is-very-long';
  if (length > 24) return 'is-long';
  return '';
}

/**
 * Resolves the single-line "Solo" stage lyric:
 * - active line stays fully visible (no word-by-word highlighting)
 * - after a line ends, the previous line is retained dimmed during a short gap
 * - during long instrumental gaps it fades out completely
 */
export function getSoloLyricState(
  lines: readonly LyricLine[],
  positionMs: number,
  leadMs = 80,
): SoloLyricState | null {
  const cleaned = (lines || [])
    .map((line) => ({
      startMs: Number(line?.startMs) || 0,
      endMs: Number(line?.endMs) || 0,
      text: String(line?.text || '').trim(),
      translation: String(line?.translation || '').trim(),
    }))
    .filter((line) => Boolean(line.text))
    .sort((a, b) => a.startMs - b.startMs);
  if (!cleaned.length) return null;

  const pos = (Number.isFinite(positionMs) ? positionMs : 0) + leadMs;
  let lo = 0;
  let hi = cleaned.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cleaned[mid].startMs <= pos) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  // Before the first lyric line there is no "previous line" to retain.
  if (ans < 0) return null;

  const line = cleaned[ans];
  const nextStart = cleaned[ans + 1]?.startMs ?? Number.POSITIVE_INFINITY;
  const rawEnd = line.endMs > line.startMs ? line.endMs : nextStart;
  const endMs = Math.min(rawEnd, nextStart);
  const gapMs = pos - endMs;
  const text = line.text;
  const base = {
    text,
    translation: line.translation,
    key: `${ans}:${line.startMs}:${text}`,
    lineIndex: ans,
    sizeClass: getSoloSizeClass(text),
  };

  if (!Number.isFinite(endMs) || gapMs <= 0) {
    return { ...base, opacity: 1, phase: 'active' };
  }
  if (gapMs <= SOLO_LYRIC_GAP_HOLD_MS) {
    return { ...base, opacity: SOLO_LYRIC_DIM_OPACITY, phase: 'hold' };
  }
  // CSS drives the long fade with a soft ease-in-out transition (SOLO_LYRIC_GAP_FADE_MS).
  const hidden = gapMs > SOLO_LYRIC_GAP_HOLD_MS + SOLO_LYRIC_GAP_FADE_MS;
  return {
    ...base,
    opacity: 0,
    phase: hidden ? 'hidden' : 'fade',
  };
}
