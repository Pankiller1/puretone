import type { LyricLine, LyricWord } from '@/types/music';

export const SOLO_LYRIC_LEAD_MS = 80;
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
  startMs: number;
  words?: readonly LyricWord[];
  durationMs: number;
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

// Prepare once per lyric source, outside the animation-frame clock.
export function prepareSoloLyrics(lines: readonly LyricLine[]) {
  const ordered = (lines || [])
    .map((line) => ({
      startMs: Number(line?.startMs) || 0,
      endMs: Number(line?.endMs) || 0,
      words: line?.words,
      text: String(line?.text || '').trim(),
      translation: String(line?.translation || '').trim(),
    }))
    .filter((line) => Boolean(line.text))
    .sort((a, b) => a.startMs - b.startMs);
  const timeline = ordered.map((line, lineIndex) => {
    const nextStart = ordered[lineIndex + 1]?.startMs ?? Number.POSITIVE_INFINITY;
    const endMs = line.endMs > line.startMs ? Math.min(line.endMs, nextStart) : nextStart;
    const base = {
      text: line.text,
      translation: line.translation,
      key: `${lineIndex}:${line.startMs}:${line.text}`,
      lineIndex,
      startMs: line.startMs,
      words: line.words,
      durationMs: endMs - line.startMs,
      sizeClass: getSoloSizeClass(line.text),
    };
    const state = (phase: SoloLyricPhase, opacity: number): SoloLyricState => ({ ...base, phase, opacity });
    return {
      startMs: line.startMs,
      endMs,
      active: state('active', 1),
      hold: state('hold', SOLO_LYRIC_DIM_OPACITY),
      fade: state('fade', 0),
      hidden: state('hidden', 0),
    };
  });
  return { timeline };
}

export function getSoloLyricState(
  source: readonly LyricLine[] | ReturnType<typeof prepareSoloLyrics>,
  positionMs: number,
  leadMs = SOLO_LYRIC_LEAD_MS,
): SoloLyricState | null {
  const { timeline } = 'timeline' in source ? source : prepareSoloLyrics(source);
  const pos = (Number.isFinite(positionMs) ? positionMs : 0) + leadMs;
  let lo = 0;
  let hi = timeline.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (timeline[mid].startMs <= pos) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  // Before the first lyric line there is no "previous line" to retain.
  if (ans < 0) return null;

  const line = timeline[ans];
  const gapMs = pos - line.endMs;
  if (gapMs <= 0) return line.active;
  if (gapMs <= SOLO_LYRIC_GAP_HOLD_MS) return line.hold;
  // CSS drives the long fade with a soft ease-in-out transition (SOLO_LYRIC_GAP_FADE_MS).
  const hidden = gapMs > SOLO_LYRIC_GAP_HOLD_MS + SOLO_LYRIC_GAP_FADE_MS;
  return hidden ? line.hidden : line.fade;
}
