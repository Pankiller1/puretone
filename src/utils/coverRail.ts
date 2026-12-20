/**
 * Pure geometry & interaction math for the desktop macOS "Cover Gallery"
 * immersive stage mode (4th stage mode).
 *
 * Visual language: flat horizontal row of covers with a subtle 3D shelf effect
 * (distance-based scale, slight Y-axis tilt, depth drop, soft opacity falloff).
 * No domino tipping / no strong CoverFlow arc.
 */

export const COVER_RAIL_VISIBLE_RADIUS = 5;
export const COVER_RAIL_PITCH_RATIO = 0.35;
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
  zIndex: number;
}

// Indexed by |offset| stops: 0, ±1, ±2, ±3, ±4, ±5, ≥6
// Keeps the center cover prominent while fitting 5 covers on each side on screen.
const SCALE_STOPS = [1, 0.86, 0.74, 0.64, 0.55, 0.49, 0.44] as const;
const TILT_STOPS = [0, 10, 17, 23, 28, 31, 33] as const;
const DROP_STOPS = [0, 10, 18, 26, 32, 36, 39] as const;
const OPACITY_STOPS = [1, 1, 0.95, 0.84, 0.68, 0.48, 0] as const;
const SHADE_STOPS = [0, 0.08, 0.14, 0.2, 0.25, 0.28, 0.3] as const;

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

export function getCoverRailVisibleRange(
  centerIndex: number,
  total: number,
  radius = COVER_RAIL_VISIBLE_RADIUS,
): { start: number; end: number } {
  const safeTotal = Number.isFinite(total) ? Math.floor(total) : 0;
  if (safeTotal <= 0) return { start: 0, end: 0 };
  const safeRadius = Math.max(0, Math.floor(Number.isFinite(radius) ? radius : COVER_RAIL_VISIBLE_RADIUS));
  const center = clampCoverRailIndex(centerIndex, safeTotal);
  return {
    start: Math.max(0, center - safeRadius),
    end: Math.min(safeTotal - 1, center + safeRadius),
  };
}

export function computeCoverRailCardSize(stageWidth: number, stageHeight: number): number {
  const w = Number.isFinite(stageWidth) && stageWidth > 0 ? stageWidth : 0;
  const h = Number.isFinite(stageHeight) && stageHeight > 0 ? stageHeight : 0;
  if (w <= 0 || h <= 0) return 300;
  return Math.round(Math.max(200, Math.min(400, Math.min(w * 0.25, h * 0.66))));
}

/**
 * Rubber-band damping outside the queue boundaries: dragging past index 0 or
 * queue.length - 1 moves only a short damped distance and springs back.
 */
export function applyCoverRailOverscroll(rawPosition: number, maxIndex: number): number {
  const safeMax = Math.max(0, Math.floor(Number.isFinite(maxIndex) ? maxIndex : 0));
  const pos = Number.isFinite(rawPosition) ? rawPosition : 0;
  if (pos < 0) return pos * COVER_RAIL_OVERSCROLL_DAMPING;
  if (pos > safeMax) {
    return safeMax + (pos - safeMax) * COVER_RAIL_OVERSCROLL_DAMPING;
  }
  return pos;
}

/**
 * Projects drag/wheel release velocity (in queue-index units per second) to
 * the nearest clamped queue index. Fast flicks can skip 1–3 covers but always
 * snap to a valid queue index (0..maxIndex), never wrap.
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
  const opacity = interpolateStops(OPACITY_STOPS, abs);
  const shadeOpacity = interpolateStops(SHADE_STOPS, abs);

  return {
    offset: safeOffset,
    tx: safeOffset * safePitch,
    ty: dropPx,
    scale,
    // Right-side cards turn their inner edge toward the center (matching the
    // project's CoverFlow yaw convention) and stay visually crisp at center.
    rotateYDeg: sign === 0 ? 0 : -sign * tiltDeg,
    opacity,
    shadeOpacity,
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
