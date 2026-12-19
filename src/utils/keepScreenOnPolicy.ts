export type KeepScreenOnMode = 'off' | 'lyrics' | 'both';

export interface DesktopImmersiveKeepScreenOnContext {
  isMacDesktop: boolean;
  enabled: boolean;
  immersiveStageOpen: boolean;
  isPlaying: boolean;
}

/**
 * macOS desktop keeps the display awake ONLY while the user-enabled switch is
 * on, the expanded immersive fullscreen stage is visible, AND music is actively
 * playing. Normal windowed playback, plain window fullscreen, pause, disabling
 * the switch, or closing the stage immediately releases the IOKit power assertion.
 */
export function shouldKeepDesktopImmersiveStageScreenOn(
  ctx: DesktopImmersiveKeepScreenOnContext,
): boolean {
  return Boolean(ctx.isMacDesktop && ctx.enabled && ctx.immersiveStageOpen && ctx.isPlaying);
}

export function sanitizeKeepScreenOnMode(raw: unknown): KeepScreenOnMode {
  if (raw === 'lyrics' || raw === 'both') return raw;
  return 'off';
}

export interface KeepScreenOnContext {
  mode: KeepScreenOnMode;
  nowPlayingOpen: boolean;
  isPlaying: boolean;
  nowPlayingMode: 'cover' | 'lyrics' | 'queue';
  isLandscape: boolean;
  isTabletLandscapeSplit: boolean;
  tabletRightTab: 'lyrics' | 'queue';
}

/**
 * Pure policy deciding whether NowPlaying should hold FLAG_KEEP_SCREEN_ON.
 * Always releases the wake flag when paused or closed so battery & OLED panels stay protected.
 */
export function shouldKeepNowPlayingScreenOn(ctx: KeepScreenOnContext): boolean {
  if (ctx.mode === 'off') return false;
  if (!ctx.nowPlayingOpen || !ctx.isPlaying) return false;
  if (ctx.mode === 'both') {
    if (ctx.isLandscape || ctx.isTabletLandscapeSplit) return true;
    return ctx.nowPlayingMode === 'cover' || ctx.nowPlayingMode === 'lyrics';
  }
  if (ctx.isLandscape) return true;
  if (ctx.isTabletLandscapeSplit) return ctx.tabletRightTab === 'lyrics';
  return ctx.nowPlayingMode === 'lyrics';
}
