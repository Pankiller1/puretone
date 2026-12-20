import type { LyricLine } from '@/types/music';

export interface ActiveLyricPair {
  current: string;
  next: string;
  index: number;
}

function cleanLyricLines(lines: readonly LyricLine[]): Array<{ startMs: number; text: string }> {
  const out: Array<{ startMs: number; text: string }> = [];
  for (const line of lines || []) {
    const text = String(line?.text || '').trim();
    if (!text) continue;
    out.push({ startMs: Number(line.startMs) || 0, text });
  }
  return out;
}

/**
 * Returns the currently active lyric line and the following non-empty line.
 * Empty interstitial lines are skipped so the cover overlay never renders a
 * blank current line while an upcoming lyric exists.
 */
export function getActiveLyricPair(
  lines: readonly LyricLine[],
  positionMs: number,
  leadMs = 120,
): ActiveLyricPair | null {
  const cleaned = cleanLyricLines(lines);
  if (!cleaned.length) return null;
  const pos = Number.isFinite(positionMs) ? positionMs + leadMs : 0;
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
  const index = ans >= 0 ? ans : 0;
  const current = cleaned[index]?.text || '';
  if (!current) return null;
  const next = cleaned[index + 1]?.text || '';
  return { current, next, index };
}
