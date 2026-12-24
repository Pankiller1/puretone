import type { CoverPalette } from '@/types/music';

export interface TheaterPlacement {
  xPct: number;
  yPct: number;
  rotationDeg: number;
  zone: number;
}

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Deterministic pseudo-random placement for "粉墨登场":
 * - same song + lyric line always appears at the same safe anchor (stable on pause/seek)
 * - consecutive lineIndex advances by 4 cells in a 3x3 zone grid, so adjacent lines
 *   never land in the same zone
 * - anchors stay inside a safe area away from the HUD and bottom transport bar
 */
export function getTheaterPlacement(songKey: string, lineIndex: number, text: string): TheaterPlacement {
  const safeSong = String(songKey || 'stage');
  const safeLine = Number.isFinite(lineIndex) ? Math.max(0, Math.floor(lineIndex)) : 0;
  const lineHash = hashString(`${safeSong}|${safeLine}|${text || ''}`);
  const baseHash = hashString(safeSong);
  const zone = (baseHash % 9 + safeLine * 4) % 9;
  const col = zone % 3;
  const row = Math.floor(zone / 3);
  const xs = [34, 50, 66] as const;
  const ys = [30, 45, 60] as const;
  const jitterX = ((lineHash % 1000) / 1000 - 0.5) * 4;
  const jitterY = (((lineHash >>> 10) % 1000) / 1000 - 0.5) * 5;
  const rotation = (((lineHash >>> 20) % 1000) / 1000 - 0.5) * 7;
  const round2 = (value: number) => Math.round(value * 100) / 100;
  return {
    xPct: round2(xs[col] + jitterX),
    yPct: round2(ys[row] + jitterY),
    rotationDeg: round2(rotation),
    zone,
  };
}

const FALLBACK_PIGMENTS = ['#FF4D6D', '#FFB347', '#5EEAD4', '#C084FC', '#60A5FA', '#F472B6'];
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

/**
 * Bright gouache pigments for the watercolor wash. Cover-extracted accents come first,
 * then fall back to vibrant rouge / gold / mint / violet tones when a palette color is unavailable.
 */
export function getTheaterPigments(
  palette: CoverPalette | null | undefined,
  seed = 0,
): [string, string, string] {
  const candidates: string[] = [];
  const pushUnique = (raw: unknown) => {
    const value = String(raw || '').trim();
    if (!HEX_COLOR_RE.test(value)) return;
    const upper = value.toUpperCase();
    if (candidates.includes(upper)) return;
    candidates.push(upper);
  };
  pushUnique(palette?.accentLight);
  pushUnique(palette?.accentDark);
  for (const color of FALLBACK_PIGMENTS) pushUnique(color);
  const start = Math.abs(Math.floor(Number(seed) || 0)) % candidates.length;
  return [
    candidates[start % candidates.length],
    candidates[(start + 1) % candidates.length],
    candidates[(start + 2) % candidates.length],
  ];
}
