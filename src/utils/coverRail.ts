// The rail uses continuous positions while dragging. Only resolve a position
// into the queue's display order when reading a song or committing playback.
export const COVER_RAIL_VISIBLE_RADIUS = 4;
export const COVER_RAIL_CAPACITY = 2 * COVER_RAIL_VISIBLE_RADIUS + 1;
export const COVER_RAIL_PITCH_RATIO = 0.48;
export const COVER_RAIL_PERSPECTIVE_PX = 1200;
export const COVER_RAIL_OVERSCROLL_DAMPING = 0.26;

export interface CoverRailCardTransform {
  offset: number;
  tx: number;
  ty: number;
  scale: number;
  rotateYDeg: number;
  opacity: number;
  shadeOpacity: number;
  blurPx: number;
  zIndex: number;
}

// Keep the closest neighbour almost half a cover away. Compress later gaps
// so the fourth cover's outer edge still fits at 30% of the deck width.
const DISTANCE_STOPS = [0, 1, 1.8, 2.42, 2.88, 3.28] as const;
const SCALE_STOPS = [1, 0.86, 0.74, 0.64, 0.55, 0.5] as const;
const TILT_STOPS = [0, 10, 17, 23, 28, 30] as const;
const DROP_STOPS = [0, 10, 18, 26, 32, 36] as const;
const OPACITY_STOPS = [1, 1, 0.95, 0.84, 0.68, 0] as const;
const SHADE_STOPS = [0, 0.12, 0.28, 0.5, 0.72, 0.85] as const;
const BLUR_STOPS = [0, 0, 0, 1.2, 3, 4] as const;

function interpolateStops(stops: readonly number[], absOffset: number): number {
  if (!Number.isFinite(absOffset) || absOffset <= 0) return stops[0];
  const lastIndex = stops.length - 1;
  if (absOffset >= lastIndex) return stops[lastIndex];
  const lower = Math.floor(absOffset);
  const t = absOffset - lower;
  return stops[lower] + (stops[lower + 1] - stops[lower]) * t;
}

export function clampCoverRailIndex(index: number, total: number): number {
  const safeTotal = Number.isFinite(total) ? Math.floor(total) : 0;
  if (safeTotal <= 0) return 0;
  const maxIndex = Math.max(0, safeTotal - 1);
  const raw = Number.isFinite(index) ? index : 0;
  return Math.max(0, Math.min(maxIndex, Math.round(raw)));
}

// A full gallery can borrow its neighbours from the other end of the queue.
// Short queues keep their real ends and rubber-band without duplicate covers.
export function coverRailIndex(position: number, total: number): number {
  if (total < COVER_RAIL_CAPACITY) return clampCoverRailIndex(position, total);
  return ((Math.round(position) % total) + total) % total;
}

export function nearestCoverRailPosition(index: number, from: number, total: number): number {
  if (total < COVER_RAIL_CAPACITY) return clampCoverRailIndex(index, total);
  return index + Math.round((from - index) / total) * total;
}

export function getCoverRailVisibleRange(
  centerIndex: number,
  total: number,
): { start: number; end: number } {
  if (total <= 0) return { start: 0, end: -1 };
  const radius = COVER_RAIL_VISIBLE_RADIUS;
  if (total >= COVER_RAIL_CAPACITY) {
    const center = Math.round(centerIndex);
    return { start: center - radius, end: center + radius };
  }
  const center = clampCoverRailIndex(centerIndex, total);
  return { start: Math.max(0, center - radius), end: Math.min(total - 1, center + radius) };
}

export function computeCoverRailCardSize(stageWidth: number, stageHeight: number): number {
  const w = Number.isFinite(stageWidth) && stageWidth > 0 ? stageWidth : 0;
  const h = Number.isFinite(stageHeight) && stageHeight > 0 ? stageHeight : 0;
  if (w <= 0 || h <= 0) return 300;
  return Math.round(Math.min(480, w * 0.3, h * 0.78));
}

/**
 * Rubber-band damping outside the queue boundaries: dragging past index 0 or
 * queue.length - 1 moves only a short damped distance and springs back.
 */
export function applyCoverRailOverscroll(rawPosition: number, maxIndex: number): number {
  const safeMax = Math.max(0, Math.floor(Number.isFinite(maxIndex) ? maxIndex : 0));
  const pos = Number.isFinite(rawPosition) ? rawPosition : 0;
  if (safeMax + 1 >= COVER_RAIL_CAPACITY) return pos;
  if (pos < 0) return pos * COVER_RAIL_OVERSCROLL_DAMPING;
  if (pos > safeMax) {
    return safeMax + (pos - safeMax) * COVER_RAIL_OVERSCROLL_DAMPING;
  }
  return pos;
}

/**
 * Projects drag/wheel release velocity (in queue-index units per second) to
 * the nearest rail position. A full rail can move through the queue seam.
 */
export function computeCoverRailSnapTarget(
  focusPosition: number,
  velocity: number,
  maxIndex: number,
): number {
  const safeMax = Math.max(0, Math.floor(Number.isFinite(maxIndex) ? maxIndex : 0));
  const pos = Number.isFinite(focusPosition) ? focusPosition : 0;
  const vel = Number.isFinite(velocity) ? velocity : 0;
  const projected = pos + Math.max(-2.2, Math.min(2.2, vel * 0.18));
  if (safeMax + 1 >= COVER_RAIL_CAPACITY) return Math.round(projected);
  return Math.max(0, Math.min(safeMax, Math.round(projected)));
}

/**
 * Computes visual transform for one cover given its signed distance from the
 * current continuous focus position (`index - focusPosition`).
 */
export function computeCoverRailCardTransform(
  offset: number,
  pitchPx: number,
): CoverRailCardTransform {
  const safeOffset = Number.isFinite(offset) ? offset : 0;
  const safePitch = Math.max(0, Number.isFinite(pitchPx) ? pitchPx : 0);
  const abs = Math.abs(safeOffset);
  const sign = safeOffset > 0 ? 1 : safeOffset < 0 ? -1 : 0;
  const scale = interpolateStops(SCALE_STOPS, abs);
  const tiltDeg = interpolateStops(TILT_STOPS, abs);
  const dropPx = interpolateStops(DROP_STOPS, abs);
  // Fade the outgoing slot completely before the window advances half a step.
  const opacity = interpolateStops(OPACITY_STOPS, abs + Math.max(0, abs - COVER_RAIL_VISIBLE_RADIUS));
  const shadeOpacity = interpolateStops(SHADE_STOPS, abs);

  return {
    offset: safeOffset,
    tx: sign * interpolateStops(DISTANCE_STOPS, abs) * safePitch,
    ty: dropPx,
    scale,
    // Right-side cards turn their inner edge toward the center (matching the
    // project's CoverFlow yaw convention) and stay visually crisp at center.
    rotateYDeg: sign === 0 ? 0 : -sign * tiltDeg,
    opacity,
    shadeOpacity,
    blurPx: interpolateStops(BLUR_STOPS, abs),
    zIndex: Math.round(1000 - abs * 100),
  };
}

export function buildCoverRailSlotTransform(transform: CoverRailCardTransform): string {
  return `translate3d(${transform.tx.toFixed(2)}px, ${transform.ty.toFixed(2)}px, 0) scale(${transform.scale.toFixed(4)})`;
}

export function buildCoverRailTiltTransform(transform: CoverRailCardTransform): string {
  if (Math.abs(transform.rotateYDeg) < 0.02) return 'none';
  return `perspective(${COVER_RAIL_PERSPECTIVE_PX}px) rotateY(${transform.rotateYDeg.toFixed(2)}deg)`;
}
