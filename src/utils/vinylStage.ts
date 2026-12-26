import type { LyricLine } from '@/types/music';
import { findActiveLyricIndex } from './lyricClock';

// The deck is drawn in a 1000 × 1000 viewBox. The cartridge follows a
// fixed-length arc from the pivot (1060, 160) to the playing grooves.
const pivotDistance = Math.hypot(560, 340);
const centerAngle = Math.atan2(560, 340);
const armLength = 640;

export function vinylArmAngle(progress: number, playing: boolean): number {
  if (!playing) return -4;
  const ratio = Number.isFinite(progress) ? Math.max(0, Math.min(progress, 1)) : 0;
  const radius = 460 - 258 * ratio;
  const cos = (pivotDistance ** 2 + armLength ** 2 - radius ** 2) / (2 * pivotDistance * armLength);
  return (centerAngle - Math.acos(cos)) * 180 / Math.PI;
}

export function currentVinylLyric(lines: readonly LyricLine[], timeMs: number): LyricLine | null {
  const line = lines[findActiveLyricIndex(lines, timeMs)];
  if (!line?.text.trim()) return null;
  // Keep untimed LRC lines until the next cue, but let the deck breathe in instrumental gaps.
  if (line.endMs > line.startMs && timeMs > line.endMs + 1200) return null;
  return line;
}
