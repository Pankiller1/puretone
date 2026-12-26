import type { CoverPalette } from '@/types/music';

export interface TheaterPlacement {
  xPct: number;
  yPct: number;
  rotationDeg: number;
  zone: number;
  seed: number;
  throwDeg: number;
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
  const xs = [37, 50, 63] as const;
  const ys = [30, 43, 56] as const;
  const jitterX = ((lineHash % 1000) / 1000 - 0.5) * 4;
  const jitterY = (((lineHash >>> 10) % 1000) / 1000 - 0.5) * 5;
  // Fling toward the open side of the screen. Alternate the slant on successive lines.
  const direction = col === 2 || (col === 1 && (lineHash & 1)) ? 180 : 0;
  const slant = (baseHash + safeLine) % 2 ? -1 : 1;
  const angle = 9 + ((lineHash >>> 20) % 30);
  const rotation = slant * (0.6 + (angle - 9) * 0.065);
  const round2 = (value: number) => Math.round(value * 100) / 100;
  return {
    xPct: round2(xs[col] + jitterX),
    yPct: round2(ys[row] + jitterY),
    rotationDeg: round2(rotation),
    zone,
    seed: lineHash,
    throwDeg: direction + slant * angle,
  };
}

// Keep the album ink throughout a track. Only the secondary wash changes between lines.
const WASH_TINTS = ['#27E3C0', '#FF593F', '#F6AE36', '#CD73FF', '#19C9F4', '#FF4181'];
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

export function getTheaterPigments(
  palette: CoverPalette | null | undefined,
  seed = 0,
): [string, string, string] {
  const pigment = (hex: string | undefined, fallback: string) => {
    const color = hex?.trim() || '';
    return HEX_COLOR_RE.test(color) ? color.toUpperCase() : fallback;
  };
  const index = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) % WASH_TINTS.length : 0;
  return [
    pigment(palette?.accentLight, '#356B82'),
    pigment(palette?.accentDark, '#87C5CC'),
    WASH_TINTS[index],
  ];
}
