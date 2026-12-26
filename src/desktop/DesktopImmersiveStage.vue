<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconChevronDown from '@iconify/icons-tabler/chevron-down';
import iconArrowsMaximize from '@iconify/icons-tabler/arrows-maximize';
import iconArrowsMinimize from '@iconify/icons-tabler/arrows-minimize';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconPlayerPauseFilled from '@iconify/icons-tabler/player-pause-filled';
import iconPlayerTrackPrevFilled from '@iconify/icons-tabler/player-track-prev-filled';
import iconPlayerTrackNextFilled from '@iconify/icons-tabler/player-track-next-filled';
import iconHeart from '@iconify/icons-tabler/heart';
import iconHeartFilled from '@iconify/icons-tabler/heart-filled';
import iconAdjustments from '@iconify/icons-tabler/adjustments';
import iconBadgeCc from '@iconify/icons-tabler/badge-cc';
import iconLanguage from '@iconify/icons-tabler/language';
import iconMusic from '@iconify/icons-tabler/music';
import iconSparkles from '@iconify/icons-tabler/sparkles';
import iconPhoto from '@iconify/icons-tabler/photo';
import iconCheck from '@iconify/icons-tabler/check';
import iconQuote from '@iconify/icons-tabler/quote';
import iconDisc from '@iconify/icons-tabler/disc';
import DesktopVinylDeck from './components/DesktopVinylDeck.vue';
import { currentVinylLyric } from '@/utils/vinylStage';
import { resolveLyricFontStack, resolveLyricHighlightRgb } from '@/utils/lyricCanvasEngine';
import { useDecodedCover } from '@/composables/useDecodedCover';
import { usePlayerStore } from '@/stores/player';
import { useSettingsStore } from '@/stores/settings';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';
import FluidCoverBackground from '@/components/FluidCoverBackground.vue';
import KrcLyricsView from '@/components/KrcLyricsView.vue';
import LyricAppearancePopover from '@/components/LyricAppearancePopover.vue';
import DesktopAudioFxPopover from './components/DesktopAudioFxPopover.vue';
import DesktopSpectrumVisualizer from './components/DesktopSpectrumVisualizer.vue';
import DesktopCoverRailStage from './DesktopCoverRailStage.vue';
import { isMacDesktopRuntime } from '@/platform/runtime';
import { getSoloLyricState, prepareSoloLyrics } from '@/utils/soloLyrics';
import { advanceMonotonicLyricTime } from '@/utils/lyricClock';
import DesktopTheaterLine from './components/DesktopTheaterLine.vue';
import { useDesktopStore, type DesktopImmersiveMode } from './desktopState';

const STAGE_ENTER_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const STAGE_LEAVE_EASING = 'cubic-bezier(0.32, 0.72, 0, 1)';

const player = usePlayerStore();
const settings = useSettingsStore();
const ui = useUiStore();
const desktop = useDesktopStore();
const { t } = useI18n();
const isMac = computed(() => desktop.windowState.platform === 'macos' || isMacDesktopRuntime());
const needsMacTrafficInset = computed(() => isMac.value && !desktop.windowState.fullscreen);

const { displayedCoverUrl } = useDecodedCover(() => player.currentSong?.coverUrl || '');

// 3-second mouse-idle HUD auto-hide
const hudVisible = ref(true);
const stageAudioFxOpen = ref(false);
const stageLyricAppearanceOpen = ref(false);
const stageModeMenuOpen = ref(false);
const vinylLyricsOpen = ref(false);
const motionPreference = typeof window === 'undefined' ? null : window.matchMedia?.('(prefers-reduced-motion: reduce)');
const reducePoemMotion = ref(Boolean(motionPreference?.matches));
const poemMotion = computed(() => settings.desktopImmersiveMotion && !reducePoemMotion.value);
const poemHasLyrics = computed(() => player.lyrics.lines.some((line) => line.text.trim()));
const poemArtFailed = ref(false);
const poemCoverUrl = computed(() => poemArtFailed.value ? '' : displayedCoverUrl.value);
watch(displayedCoverUrl, () => { poemArtFailed.value = false; });

function onPoemCoverError(event: Event) {
  // An outgoing image can still fire an error during the crossfade.
  const url = (event.currentTarget as HTMLImageElement).getAttribute('src');
  if (url && url === displayedCoverUrl.value) poemArtFailed.value = true;
}

function onMotionPreference() {
  reducePoemMotion.value = Boolean(motionPreference?.matches);
}
motionPreference?.addEventListener('change', onMotionPreference);
onUnmounted(() => motionPreference?.removeEventListener('change', onMotionPreference));
let idleTimer: ReturnType<typeof setTimeout> | null = null;

// 60fps interpolated timeline + full pointer drag scrubbing
const scrubbing = ref(false);
const scrubRatio = ref(0);
const hoverRatio = ref<number | null>(null);
const stageScrubberRef = ref<HTMLElement | null>(null);
const smoothTimeMs = ref(player.currentTimeMs);
let rafId: number | null = null;
let postSeekLockUntil = 0;
let postSeekTargetMs = 0;
let theaterResume: { at: number; positionMs: number } | null = null;

function clearIdleTimer() {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function wakeHud() {
  hudVisible.value = true;
  clearIdleTimer();
  if (!desktop.immersiveOpen) return;
  if (stageLyricAppearanceOpen.value || stageAudioFxOpen.value || stageModeMenuOpen.value) return;
  idleTimer = setTimeout(() => {
    if (!stageLyricAppearanceOpen.value && !stageAudioFxOpen.value && !stageModeMenuOpen.value) {
      hudVisible.value = false;
    }
  }, 3000);
}

const durationMs = computed(() => Math.max(0, player.durationMs || (player.currentSong?.duration || 0) * 1000));

function syncClockNow() {
  const now = performance.now();
  const maxMs = durationMs.value;
  // The player anchors its interpolated clock at the seek target immediately.
  // Freezing that clock also freezes per-character fades while the audio moves on.
  const theater = desktop.immersiveMode === 'theater';
  if (!theater && now < postSeekLockUntil) {
    smoothTimeMs.value = maxMs > 0 ? Math.min(maxMs, postSeekTargetMs) : postSeekTargetMs;
    return;
  }
  let raw = player.getInterpolatedTimeMs();
  // Until the first fresh sample, the interpolator may include time spent paused.
  if (theater && theaterResume) {
    raw = Math.min(raw, theaterResume.positionMs + (now - theaterResume.at) * player.playbackSpeed);
  }
  const interp = theater
    ? advanceMonotonicLyricTime(smoothTimeMs.value, raw, player.isPlaying && !player.isBuffering)
    : raw;
  smoothTimeMs.value = maxMs > 0 ? Math.max(0, Math.min(maxMs, interp)) : Math.max(0, interp);
}

function tickClock() {
  rafId = null;
  if (!scrubbing.value || desktop.immersiveMode === 'theater') {
    syncClockNow();
  }
  if (desktop.immersiveOpen && player.isPlaying && !player.isBuffering) {
    rafId = requestAnimationFrame(tickClock);
  }
}

function startClockLoop() {
  if (rafId !== null) return;
  rafId = requestAnimationFrame(tickClock);
}

function stopClockLoop() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

watch(
  () => [desktop.immersiveOpen, player.isPlaying, player.isBuffering] as const,
  ([open, playing, buffering], previous) => {
    theaterResume = null;
    if (open) {
      wakeHud();
      const continuingTheater = desktop.immersiveMode === 'theater' && previous?.[0];
      if (continuingTheater && playing && !buffering) {
        theaterResume = { at: performance.now(), positionMs: smoothTimeMs.value };
      }
      // Keep the current fade on pause instead of reverting to the last native tick.
      if (!continuingTheater || (playing && !buffering)) syncClockNow();
      if (playing && !buffering) {
        startClockLoop();
      } else {
        stopClockLoop();
      }
    } else {
      clearIdleTimer();
      stopClockLoop();
      hudVisible.value = true;
      stageAudioFxOpen.value = false;
      stageModeMenuOpen.value = false;
    }
  },
  { immediate: true },
);

watch(
  () => player.currentTimeMs,
  () => {
    theaterResume = null;
    if (desktop.immersiveOpen && !scrubbing.value) {
      syncClockNow();
    }
  },
);

function onStageEscapeCapture(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !desktop.immersiveOpen) return;
  if (ui.lyricPosterSong) return; // Let DesktopShell/ui.closeTopOverlay close the higher z-[145] Lyric Poster first!
  if (stageModeMenuOpen.value) {
    stageModeMenuOpen.value = false;
    e.stopImmediatePropagation();
    e.preventDefault();
    return;
  }
  if (stageAudioFxOpen.value) {
    stageAudioFxOpen.value = false;
    e.stopImmediatePropagation();
    e.preventDefault();
    return;
  }
  if (vinylLyricsOpen.value && !stageLyricAppearanceOpen.value) {
    vinylLyricsOpen.value = false;
    wakeHud();
    e.stopImmediatePropagation();
    e.preventDefault();
  }
}

watch(
  () => desktop.immersiveOpen,
  (open) => {
    if (typeof window === 'undefined') return;
    if (open) {
      window.addEventListener('keydown', onStageEscapeCapture, true);
    } else {
      vinylLyricsOpen.value = false;
      window.removeEventListener('keydown', onStageEscapeCapture, true);
    }
  },
  { immediate: true },
);

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onStageEscapeCapture, true);
  }
  cancelStageAnimations();
  clearIdleTimer();
  stopClockLoop();
});

const stageModes = computed<Array<{ id: DesktopImmersiveMode; label: string }>>(() => [
  { id: 'studio', label: t('desktop.stage.modeStudio') },
  { id: 'centered', label: t('desktop.stage.modeCentered') },
  { id: 'vinyl', label: t('desktop.stage.modeVinyl') },
  { id: 'covers', label: t('desktop.stage.modeCovers') },
  { id: 'solo', label: t('desktop.stage.modeSolo') },
  { id: 'theater', label: t('desktop.stage.modeTheater') },
]);
const activeStageModeLabel = computed(
  () => stageModes.value.find((mode) => mode.id === desktop.immersiveMode)?.label || stageModes.value[0]?.label || '',
);
function toggleStageModeMenu() {
  stageModeMenuOpen.value = !stageModeMenuOpen.value;
  stageAudioFxOpen.value = false;
  stageLyricAppearanceOpen.value = false;
  wakeHud();
}
function selectStageMode(mode: DesktopImmersiveMode) {
  desktop.immersiveMode = mode;
  stageModeMenuOpen.value = false;
  wakeHud();
}
watch(
  () => desktop.immersiveMode,
  () => {
    stageModeMenuOpen.value = false;
    vinylLyricsOpen.value = false;
    onScrubCancel();
  },
);

const currentTrackOffsetKey = computed(() => {
  const s = player.currentSong;
  return s ? (s.hash ? s.hash.toLowerCase() : s.id) : '';
});

const currentLyricOffsetMs = computed(() =>
  currentTrackOffsetKey.value ? settings.getLyricOffset(currentTrackOffsetKey.value) : 0,
);

const currentLyricOffsetLabel = computed(() => {
  const sec = currentLyricOffsetMs.value / 1000;
  if (Math.abs(sec) < 0.01) return '0.0s';
  return `${sec > 0 ? '+' : ''}${sec.toFixed(1)}s`;
});

function nudgeLyricOffset(deltaMs: number) {
  if (!currentTrackOffsetKey.value) return;
  const next = settings.adjustLyricOffset(currentTrackOffsetKey.value, deltaMs);
  ui.showToast(`歌词偏移已调整为 ${next >= 0 ? '+' : ''}${(next / 1000).toFixed(1)}s`);
}

function resetCurrentLyricOffset() {
  if (!currentTrackOffsetKey.value) return;
  settings.resetLyricOffset(currentTrackOffsetKey.value);
  ui.showToast('已重置本曲歌词偏移');
}

const stageCoverSlotRef = ref<HTMLElement | null>(null);
const stageMetaSlotRef = ref<HTMLElement | null>(null);
const stageHudRef = ref<HTMLElement | null>(null);
const stageLyricsColRef = ref<HTMLElement | null>(null);
const leavingStage = ref(false);
const stageContentReady = ref(false);
const activeAnimations: Animation[] = [];
let enterRaf1: number | null = null;
let enterRaf2: number | null = null;
let contentReadyTimer: ReturnType<typeof setTimeout> | null = null;

function cancelStageAnimations() {
  if (enterRaf1 !== null) {
    cancelAnimationFrame(enterRaf1);
    enterRaf1 = null;
  }
  if (enterRaf2 !== null) {
    cancelAnimationFrame(enterRaf2);
    enterRaf2 = null;
  }
  if (contentReadyTimer !== null) {
    clearTimeout(contentReadyTimer);
    contentReadyTimer = null;
  }
  while (activeAnimations.length) {
    const anim = activeAnimations.pop();
    try {
      anim?.cancel();
    } catch {
      // ignore
    }
  }
}

const soloTimeline = computed(() => prepareSoloLyrics(player.lyrics?.lines || []));
const soloPositionMs = computed(() => smoothTimeMs.value + currentLyricOffsetMs.value);
const soloLyric = computed(() => getSoloLyricState(soloTimeline.value, soloPositionMs.value));

const stagePaletteVars = computed(() => {
  const pal = player.palette;
  const energy = Math.max(0, Math.min(1, Number(player.audioEnergy || 0)));
  return {
    '--stage-accent': pal.accentDark || '#6B96FF',
    '--stage-accent-light': pal.accentLight || '#3456BE',
    '--stage-fluid-1': pal.fluidColors[0] || '#28469E',
    '--stage-fluid-2': pal.fluidColors[1] || '#1A2D70',
    '--stage-fluid-3': pal.fluidColors[2] || '#0B1336',
    '--stage-energy': String(energy.toFixed(3)),
  };
});

/**
 * Synchronously pins the newly mounted stage offscreen BEFORE WebView2 paints frame 0,
 * preventing any initial flash or dropped-frame teleportation.
 */
function onStageBeforeEnter(el: Element) {
  const rootEl = el as HTMLElement;
  stageContentReady.value = false;
  if (!settings.desktopImmersiveMotion) return;
  rootEl.style.transform = 'translate3d(0, 100%, 0)';
  rootEl.style.opacity = '0.96';
}

/**
 * Bulletproof macOS depth-recede + double-rAF synchronized 420ms GPU slide-up expand.
 * Deferring heavy lyrics scroll & orb motion by 55ms guarantees locked 120-175Hz smoothness.
 */
function onStageEnter(el: Element, done: () => void) {
  leavingStage.value = false;
  cancelStageAnimations();
  const rootEl = el as HTMLElement;
  if (!settings.desktopImmersiveMotion || typeof rootEl.animate !== 'function') {
    rootEl.style.transform = '';
    rootEl.style.opacity = '';
    stageContentReady.value = true;
    done();
    return;
  }

  const runAnim = () => {
    rootEl.style.transform = '';
    rootEl.style.opacity = '';
    const waiters: Promise<unknown>[] = [];
    const pushAnim = (anim: Animation | undefined) => {
      if (!anim) return;
      activeAnimations.push(anim);
      waiters.push(anim.finished.catch(() => undefined));
    };

    // 1. Full-viewport GPU spring slide-up sheet (clock starts ONLY after frame-0 layout settles!)
    pushAnim(
      rootEl.animate(
        [
          { transform: 'translate3d(0, 100%, 0)', opacity: 0.96 },
          { transform: 'translate3d(0, 0, 0)', opacity: 1 },
        ],
        { duration: 420, easing: STAGE_ENTER_EASING, fill: 'both' },
      ),
    );

    // 2. Gentle artwork bloom settle (0.90 -> 1.0)
    const coverEl = stageCoverSlotRef.value;
    if (coverEl && typeof coverEl.animate === 'function') {
      pushAnim(
        coverEl.animate(
          [
            { transform: 'scale(0.9)', opacity: 0.35 },
            { transform: 'scale(1)', opacity: 1 },
          ],
          { duration: 450, delay: 45, easing: STAGE_ENTER_EASING, fill: 'both' },
        ),
      );
    }

    // 3. Staggered HUD, metadata & lyrics settle
    for (const partEl of [stageHudRef.value, stageMetaSlotRef.value, stageLyricsColRef.value]) {
      if (!partEl || typeof partEl.animate !== 'function') continue;
      pushAnim(
        partEl.animate(
          [
            { opacity: 0, transform: 'translate3d(0, 22px, 0)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
          ],
          { duration: 340, delay: 70, easing: STAGE_ENTER_EASING, fill: 'both' },
        ),
      );
    }

    contentReadyTimer = setTimeout(() => {
      contentReadyTimer = null;
      stageContentReady.value = true;
    }, 55);

    if (!waiters.length) {
      stageContentReady.value = true;
      done();
      return;
    }
    void Promise.all(waiters).then(() => {
      stageContentReady.value = true;
      cancelStageAnimations();
      done();
    });
  };

  if (typeof requestAnimationFrame === 'function') {
    enterRaf1 = requestAnimationFrame(() => {
      enterRaf1 = null;
      enterRaf2 = requestAnimationFrame(() => {
        enterRaf2 = null;
        runAnim();
      });
    });
  } else {
    void nextTick(runAnim);
  }
}

/**
 * Silky 320ms slide-down collapse synchronized with the underlying workspace rebounding back to scale(1).
 */
function onStageLeave(el: Element, done: () => void) {
  cancelStageAnimations();
  leavingStage.value = true;
  const rootEl = el as HTMLElement;
  if (!settings.desktopImmersiveMotion || typeof rootEl.animate !== 'function') {
    leavingStage.value = false;
    stageContentReady.value = false;
    done();
    return;
  }

  const waiters: Promise<unknown>[] = [];
  const pushAnim = (anim: Animation | undefined) => {
    if (!anim) return;
    activeAnimations.push(anim);
    waiters.push(anim.finished.catch(() => undefined));
  };

  for (const partEl of [stageHudRef.value, stageLyricsColRef.value, stageMetaSlotRef.value]) {
    if (!partEl || typeof partEl.animate !== 'function') continue;
    pushAnim(
      partEl.animate(
        [
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
          { opacity: 0, transform: 'translate3d(0, 14px, 0)' },
        ],
        { duration: 150, easing: 'ease-out', fill: 'both' },
      ),
    );
  }

  const coverEl = stageCoverSlotRef.value;
  if (coverEl && typeof coverEl.animate === 'function') {
    pushAnim(
      coverEl.animate(
        [
          { transform: 'scale(1)', opacity: 1 },
          { transform: 'scale(0.92)', opacity: 0.72 },
        ],
        { duration: 260, easing: STAGE_LEAVE_EASING, fill: 'both' },
      ),
    );
  }

  pushAnim(
    rootEl.animate(
      [
        { transform: 'translate3d(0, 0, 0)', opacity: 1 },
        { transform: 'translate3d(0, 100%, 0)', opacity: 0.94 },
      ],
      { duration: 320, easing: STAGE_LEAVE_EASING, fill: 'both' },
    ),
  );

  void Promise.all(waiters).then(() => {
    leavingStage.value = false;
    stageContentReady.value = false;
    cancelStageAnimations();
    done();
  });
}

function openLyricPoster() {
  if (!player.currentSong) return;
  stageAudioFxOpen.value = false;
  ui.lyricPosterSong = player.currentSong;
}

const progressRatio = computed(() => {
  if (scrubbing.value) return scrubRatio.value;
  if (durationMs.value <= 0) return 0;
  return Math.max(0, Math.min(1, smoothTimeMs.value / durationMs.value));
});

const displayedCurrentMs = computed(() =>
  scrubbing.value ? Math.round(scrubRatio.value * durationMs.value) : Math.round(smoothTimeMs.value),
);

const vinylLyric = computed(() => currentVinylLyric(
  player.lyrics.lines, displayedCurrentMs.value + currentLyricOffsetMs.value,
));
const vinylType = computed(() => ({
  fontFamily: resolveLyricFontStack(settings.lyricFontFamily),
  '--caption-rgb': resolveLyricHighlightRgb(settings.lyricHighlightColor, 'dark', player.palette.accentDark),
  '--detail-count': Number(settings.showTranslation && player.lyrics.hasTranslation)
    + Number(Boolean(settings.showRomanization && player.lyrics.hasRomanization)),
  '--caption-scale': settings.lyricFontSize === 'xlarge' ? 1.24 : settings.lyricFontSize === 'large' ? 1.12 : 1,
}));

function toggleVinylLyrics() {
  vinylLyricsOpen.value = !vinylLyricsOpen.value;
  wakeHud();
}

const hoverPreviewMs = computed(() =>
  hoverRatio.value === null ? 0 : Math.round(hoverRatio.value * durationMs.value),
);

const climaxSpan = computed(() => {
  const clx = player.climaxRange;
  const dur = durationMs.value;
  if (!clx || dur <= 0 || clx.endMs <= clx.startMs) return null;
  const startRatio = Math.max(0, Math.min(0.98, clx.startMs / dur));
  const endRatio = Math.max(startRatio + 0.02, Math.min(1, clx.endMs / dur));
  return {
    startMs: clx.startMs,
    endMs: clx.endMs,
    startRatio,
    endRatio,
    leftPct: `${(startRatio * 100).toFixed(2)}%`,
    widthPct: `${((endRatio - startRatio) * 100).toFixed(2)}%`,
    endPct: `${(endRatio * 100).toFixed(2)}%`,
  };
});

const hoverScrubTooltip = computed(() => {
  const cur = formatTime(hoverPreviewMs.value);
  const span = climaxSpan.value;
  if (span && hoverRatio.value !== null && hoverRatio.value >= span.startRatio && hoverRatio.value <= span.endRatio) {
    return `${t('desktop.climax.tooltip', { start: formatTime(span.startMs), end: formatTime(span.endMs) })} · ${cur}`;
  }
  return cur;
});

function formatTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function ratioFromPointer(clientX: number): number {
  const el = stageScrubberRef.value;
  if (!el) return 0;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0) return 0;
  return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
}

function onScrubDown(e: PointerEvent) {
  if (durationMs.value <= 0) return;
  scrubbing.value = true;
  scrubRatio.value = ratioFromPointer(e.clientX);
  (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
}

function onScrubMove(e: PointerEvent) {
  const r = ratioFromPointer(e.clientX);
  hoverRatio.value = r;
  if (scrubbing.value) {
    scrubRatio.value = r;
  }
}

function onScrubUp(e: PointerEvent) {
  if (!scrubbing.value) return;
  const finalRatio = ratioFromPointer(e.clientX);
  scrubbing.value = false;
  if (durationMs.value > 0) {
    seekStage(Math.round(finalRatio * durationMs.value));
  }
}

function seekStage(ms: number) {
  if (durationMs.value <= 0) return;
  const targetMs = Math.max(0, Math.min(durationMs.value, ms));
  postSeekTargetMs = targetMs;
  theaterResume = null;
  postSeekLockUntil = desktop.immersiveMode === 'theater' ? 0 : performance.now() + 360;
  smoothTimeMs.value = targetMs;
  void player.seek(targetMs);
  wakeHud();
}

function onScrubCancel() {
  scrubbing.value = false;
  hoverRatio.value = null;
}
</script>

<template>
  <Transition :css="false" @before-enter="onStageBeforeEnter" @enter="onStageEnter" @leave="onStageLeave">
    <div
      v-if="desktop.immersiveOpen"
      class="dt-immersive-stage fixed inset-0 z-[105] overflow-hidden bg-[#0a0c12] text-white select-none flex flex-col will-change-transform"
      :style="stagePaletteVars"
      data-desktop-immersive-stage
      @mousemove="wakeHud"
      @mousedown="
        wakeHud();
        stageAudioFxOpen = false;
        stageLyricAppearanceOpen = false;
        stageModeMenuOpen = false;
      "
    >
      <div
        v-if="desktop.immersiveMode === 'centered'"
        class="dt-poem-backdrop"
        aria-hidden="true"
        data-poem-background
      >
        <Transition name="dt-poem-dissolve" :css="poemMotion">
          <img
            v-if="poemCoverUrl"
            :key="poemCoverUrl"
            :src="poemCoverUrl"
            alt=""
            draggable="false"
            @error="onPoemCoverError"
          />
          <div v-else class="dt-poem-wash" />
        </Transition>
      </div>
      <FluidCoverBackground
        v-else-if="desktop.immersiveMode !== 'vinyl'"
        :class="{ 'dt-gallery-background': desktop.immersiveMode === 'covers' }"
        :colors="player.palette.fluidColors"
        :palette="player.palette"
        :active="desktop.immersiveOpen || leavingStage"
        :static-mode="!stageContentReady"
      />

      <div v-else class="dt-vinyl-room" aria-hidden="true" />

      <!-- Theater mode: deep ink stage over the shared cover-extracted fluid background -->
      <div
        v-if="desktop.immersiveMode === 'theater'"
        class="dt-theater-bg-veil pointer-events-none absolute inset-0 z-[5]"
        aria-hidden="true"
      />

      <!-- Top Floating Liquid Glass HUD (auto-fades after 3s idle) -->
      <header
        ref="stageHudRef"
        class="relative z-20 h-[64px] pr-7 flex items-center justify-between transition-opacity duration-500"
        :class="[
          hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none',
          needsMacTrafficInset ? 'pl-[96px]' : 'pl-7',
          { 'dt-compact-hud': ['covers', 'studio', 'vinyl', 'centered'].includes(desktop.immersiveMode) },
        ]"
        data-stage-hud
        data-tauri-drag-region
      >
        <button
          type="button"
          class="h-9 px-4 rounded-full border border-white/16 bg-white/10 hover:bg-white/18 backdrop-blur-xl text-white text-[13px] font-semibold flex items-center gap-1.5 cursor-pointer transition-all dt-spring-press"
          :aria-label="t('desktop.stage.collapse')"
          @click="desktop.closeImmersive()"
        >
          <Icon :icon="iconChevronDown" class="w-4 h-4" />
          <span>{{ t('desktop.stage.collapse') }}</span>
        </button>

        <div class="relative" @mousedown.stop @click.stop>
          <button
            type="button"
            class="h-9 px-4 rounded-full border backdrop-blur-xl text-white text-[13px] font-semibold flex items-center gap-2 cursor-pointer transition-all dt-spring-press"
            :class="
              stageModeMenuOpen
                ? 'border-white/35 bg-white/22 shadow-lg'
                : 'border-white/16 bg-white/10 hover:bg-white/18'
            "
            aria-haspopup="listbox"
            :aria-expanded="stageModeMenuOpen"
            data-stage-mode-trigger
            @click="toggleStageModeMenu"
          >
            <span>{{ activeStageModeLabel }}</span>
            <Icon
              :icon="iconChevronDown"
              class="w-3.5 h-3.5 transition-transform duration-200"
              :class="{ 'rotate-180': stageModeMenuOpen }"
            />
          </button>

          <Transition name="dt-popover">
            <div
              v-if="stageModeMenuOpen"
              class="absolute left-1/2 top-[46px] -translate-x-1/2 z-[60] w-[190px] max-h-[min(420px,calc(100vh-120px))] overflow-y-auto p-1.5 rounded-[16px] border border-white/18 bg-[#12141c]/94 backdrop-blur-2xl shadow-2xl flex flex-col gap-0.5"
              role="listbox"
              data-stage-mode-menu
            >
              <button
                v-for="mode in stageModes"
                :key="mode.id"
                type="button"
                role="option"
                class="w-full h-9 px-3 rounded-[11px] border-0 flex items-center justify-between gap-2 text-left text-[12.5px] font-semibold cursor-pointer transition-colors"
                :class="
                  desktop.immersiveMode === mode.id
                    ? 'bg-white text-[#10131e] shadow-sm'
                    : 'bg-transparent text-white/78 hover:bg-white/12 hover:text-white'
                "
                :aria-selected="desktop.immersiveMode === mode.id"
                :data-stage-mode-btn="mode.id"
                :data-stage-mode-option="mode.id"
                @click="selectStageMode(mode.id)"
              >
                <span class="truncate">{{ mode.label }}</span>
                <Icon
                  v-if="desktop.immersiveMode === mode.id"
                  :icon="iconCheck"
                  class="w-3.5 h-3.5 shrink-0"
                />
              </button>
            </div>
          </Transition>
        </div>

        <div class="flex items-center gap-2">
          <!-- Single-Track Lyric Offset Fine-Tuner Pill (-0.5s / 0.0s / +0.5s) -->
          <div
            v-if="player.currentSong"
            class="h-9 px-1.5 rounded-full border border-white/16 bg-white/10 backdrop-blur-xl inline-flex items-center gap-0.5 text-[11px] font-semibold text-white/90"
            title="单曲歌词时间轴微调（点击中间重置）"
            data-stage-lyric-offset-pill
          >
            <button
              type="button"
              class="h-6.5 px-2 rounded-full border-0 bg-transparent hover:bg-white/16 text-white/85 cursor-pointer tabular-nums"
              @click.stop="nudgeLyricOffset(-500)"
            >
              −0.5s
            </button>
            <button
              type="button"
              class="h-6.5 px-1.5 rounded-full border-0 bg-transparent hover:bg-white/14 cursor-pointer tabular-nums min-w-[38px] text-center"
              :class="currentLyricOffsetMs !== 0 ? 'text-[#ffd60a] font-bold' : 'text-white/65'"
              @click.stop="resetCurrentLyricOffset"
            >
              {{ currentLyricOffsetLabel }}
            </button>
            <button
              type="button"
              class="h-6.5 px-2 rounded-full border-0 bg-transparent hover:bg-white/16 text-white/85 cursor-pointer tabular-nums"
              @click.stop="nudgeLyricOffset(500)"
            >
              +0.5s
            </button>
          </div>

          <div class="relative">
            <button
              v-if="player.currentSong"
              type="button"
              class="w-9 h-9 rounded-full border backdrop-blur-xl flex items-center justify-center cursor-pointer transition-all dt-spring-press text-[12px] font-bold tracking-tight"
              :class="
                stageLyricAppearanceOpen
                  ? 'border-white/35 bg-white/24 text-white'
                  : 'border-white/16 bg-white/10 hover:bg-white/18 text-white'
              "
              title="歌词外观（字号 / 字体 / 配色 / 行距 / 对齐）"
              data-lyric-appearance-btn
              @click.stop="
                stageLyricAppearanceOpen = !stageLyricAppearanceOpen;
                stageAudioFxOpen = false;
                wakeHud();
              "
            >
              Aa
            </button>
            <div class="absolute right-0 top-[46px] z-[40]">
              <LyricAppearancePopover
                :open="stageLyricAppearanceOpen"
                variant="stage"
                @close="stageLyricAppearanceOpen = false; wakeHud()"
              />
            </div>
          </div>

          <button
            v-if="player.currentSong"
            type="button"
            class="w-9 h-9 rounded-full border border-white/16 bg-white/10 hover:bg-white/18 backdrop-blur-xl text-white flex items-center justify-center cursor-pointer transition-all dt-spring-press"
            :title="t('desktop.stage.lyricPoster')"
            data-stage-lyric-poster-btn
            @click.stop="stageLyricAppearanceOpen = false; openLyricPoster()"
          >
            <Icon :icon="iconPhoto" class="w-4 h-4" />
          </button>
          <button
            v-if="player.lyrics.hasRomanization"
            type="button"
            class="w-9 h-9 rounded-full border backdrop-blur-xl flex items-center justify-center cursor-pointer transition-colors text-[12px] font-bold"
            :class="
              settings.showRomanization
                ? 'border-white/30 bg-white/22 text-white'
                : 'border-white/16 bg-white/10 hover:bg-white/18 text-white/70'
            "
            title="音译 / 罗马音"
            data-stage-romanization-btn
            @click="settings.showRomanization = !settings.showRomanization"
          >
            音
          </button>
          <button
            type="button"
            class="w-9 h-9 rounded-full border backdrop-blur-xl flex items-center justify-center cursor-pointer transition-colors"
            :class="
              settings.showTranslation
                ? 'border-white/30 bg-white/22 text-white'
                : 'border-white/16 bg-white/10 hover:bg-white/18 text-white/70'
            "
            :title="t('desktop.settings.showTrans')"
            @click="settings.showTranslation = !settings.showTranslation"
          >
            <Icon :icon="iconLanguage" class="w-4 h-4" />
          </button>
          <button
            type="button"
            class="w-9 h-9 rounded-full border backdrop-blur-xl flex items-center justify-center cursor-pointer transition-colors"
            :class="
              desktop.desktopLyricsState.visible
                ? 'border-white/30 bg-white/22 text-white'
                : 'border-white/16 bg-white/10 hover:bg-white/18 text-white/70'
            "
            :title="t('desktop.dock.floatingLyrics')"
            @click="desktop.toggleDesktopLyrics()"
          >
            <Icon :icon="iconBadgeCc" class="w-4 h-4" />
          </button>
          <button
            type="button"
            class="w-9 h-9 rounded-full border backdrop-blur-xl flex items-center justify-center cursor-pointer transition-colors"
            :class="
              stageAudioFxOpen
                ? 'border-white/35 bg-white/24 text-white'
                : 'border-white/16 bg-white/10 hover:bg-white/18 text-white'
            "
            :title="t('desktop.dock.audioFx')"
            @mousedown.stop
            @click.stop="stageAudioFxOpen = !stageAudioFxOpen"
          >
            <Icon :icon="iconAdjustments" class="w-4 h-4" />
          </button>
          <button
            type="button"
            class="w-9 h-9 rounded-full border border-white/16 bg-white/10 hover:bg-white/18 backdrop-blur-xl text-white flex items-center justify-center cursor-pointer transition-colors"
            :title="t('desktop.stage.fullscreen')"
            @click="desktop.runWindowAction('toggleFullscreen')"
          >
            <Icon :icon="desktop.windowState.fullscreen ? iconArrowsMinimize : iconArrowsMaximize" class="w-4 h-4" />
          </button>
        </div>
      </header>

      <!-- Anchored Stage Audio FX Popover (Zero modal overlay!) -->
      <div class="fixed top-[68px] right-7 z-[120]">
        <DesktopAudioFxPopover
          :open="stageAudioFxOpen"
          placement="stage"
          @close="stageAudioFxOpen = false"
        />
      </div>

      <!-- Stage Body (NO inner overflow-hidden so cover aura blur never slices a horizontal line below the 64px HUD!) -->
      <div class="relative z-10 flex-1 min-h-0 flex items-center justify-center">
        <!-- Mode 1: Dual-column Apple Music Studio -->
        <div
          v-if="desktop.immersiveMode === 'studio'"
          class="dt-studio"
          data-stage-studio-view
        >
          <div class="dt-studio-player">
            <!-- Cover-extracted Luminous Aura Halo pulsing with Rust RMS energy -->
            <div
              class="dt-studio-aura"
              :style="{
                background: `radial-gradient(circle, var(--stage-accent) 0%, var(--stage-fluid-1) 46%, transparent 74%)`,
                opacity: player.isPlaying ? String((0.36 + Number(player.audioEnergy || 0) * 0.34).toFixed(3)) : '0.18',
                transform: `scale(${(1 + Number(player.audioEnergy || 0) * 0.08).toFixed(3)})`,
              }"
            />
            <div
              ref="stageCoverSlotRef"
              class="dt-studio-cover"
              :class="{ 'is-paused': !player.isPlaying }"
            >
              <img v-if="displayedCoverUrl" :src="displayedCoverUrl" alt="" class="w-full h-full object-cover" />
              <div v-else class="w-full h-full flex items-center justify-center text-white/40">
                <Icon :icon="iconMusic" class="w-16 h-16" />
              </div>
            </div>

            <div ref="stageMetaSlotRef" class="dt-studio-meta">
              <div class="flex items-center justify-between gap-3">
                <div class="min-w-0 flex-1">
                  <h2 class="dt-studio-title font-bold tracking-tight truncate m-0 leading-snug" :title="player.currentSong?.title">
                    {{ player.currentSong?.title || t('app.fullName') }}
                  </h2>
                  <p class="dt-studio-artist text-white/70 truncate mb-0 font-medium">
                    {{ player.currentSong?.artist }}<span v-if="player.currentSong?.album"> · {{ player.currentSong.album }}</span>
                  </p>
                </div>
                <div v-if="settings.desktopSpectrumEnabled" class="dt-studio-levels">
                  <DesktopSpectrumVisualizer variant="stage" :bar-count="16" />
                </div>
                <button
                  v-if="player.currentSong"
                  type="button"
                  class="w-9 h-9 rounded-full border border-white/12 bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer shrink-0 transition-colors dt-spring-press"
                  :title="player.isCurrentFavorite ? t('desktop.dock.unlike') : t('desktop.dock.like')"
                  @click="player.toggleFavorite(player.currentSong)"
                >
                  <Icon
                    :icon="player.isCurrentFavorite ? iconHeartFilled : iconHeart"
                    class="w-5 h-5"
                    :class="player.isCurrentFavorite ? 'text-[#ff3b6b]' : 'text-white/82'"
                  />
                </button>
              </div>

              <div class="dt-studio-progress">
                <div
                  ref="stageScrubberRef"
                  class="group relative h-5 flex items-center cursor-pointer touch-none"
                  @pointerdown="onScrubDown"
                  @pointermove="onScrubMove"
                  @pointerup="onScrubUp"
                  @pointercancel="onScrubCancel"
                  @pointerleave="hoverRatio = null"
                >
                  <div class="relative w-full h-1.5 group-hover:h-2 rounded-full bg-white/18 overflow-hidden transition-all">
                    <div
                      v-if="climaxSpan"
                      class="absolute top-0 bottom-0 rounded-full pointer-events-none"
                      :style="{
                        left: climaxSpan.leftPct,
                        width: climaxSpan.widthPct,
                        background: 'color-mix(in srgb, var(--stage-accent) 62%, rgba(255, 255, 255, 0.35))',
                        boxShadow: '0 0 10px var(--stage-accent)',
                      }"
                      data-climax-segment
                    />
                    <div
                      class="relative z-[1] h-full rounded-full transition-none"
                      :style="{
                        width: `${(progressRatio * 100).toFixed(3)}%`,
                        background: 'linear-gradient(90deg, var(--stage-accent), #ffffff)',
                        boxShadow: '0 0 10px var(--stage-accent)',
                      }"
                    />
                  </div>
                  <div
                    v-if="climaxSpan"
                    class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[3px] h-[9px] rounded-full bg-white/90 shadow pointer-events-none"
                    :style="{ left: climaxSpan.leftPct }"
                  />
                  <div
                    v-if="climaxSpan"
                    class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[3px] h-[9px] rounded-full bg-white/75 pointer-events-none"
                    :style="{ left: climaxSpan.endPct }"
                  />
                  <div
                    class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-white shadow transition-opacity pointer-events-none z-[2]"
                    :class="scrubbing ? 'opacity-100 scale-110' : 'opacity-0 group-hover:opacity-100'"
                    :style="{ left: `${(progressRatio * 100).toFixed(3)}%` }"
                  />
                  <div
                    v-if="hoverRatio !== null && durationMs > 0"
                    class="absolute -top-6 -translate-x-1/2 px-2 py-0.5 rounded-md bg-white text-[#10131e] text-[10.5px] font-bold tabular-nums whitespace-nowrap pointer-events-none shadow z-10"
                    :style="{ left: `${(hoverRatio * 100).toFixed(2)}%` }"
                  >
                    {{ hoverScrubTooltip }}
                  </div>
                </div>
                <div class="mt-1.5 flex items-center justify-between text-[11px] tabular-nums text-white/55">
                  <span>{{ formatTime(displayedCurrentMs) }}</span>
                  <button
                    v-if="climaxSpan"
                    type="button"
                    class="h-5.5 px-2.5 rounded-full border border-white/18 bg-white/10 hover:bg-white/20 text-white/90 text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors dt-spring-press"
                    :title="t('desktop.climax.tooltip', { start: formatTime(climaxSpan.startMs), end: formatTime(climaxSpan.endMs) })"
                    data-stage-jump-climax-btn
                    @click="player.jumpToClimax()"
                  >
                    <Icon :icon="iconSparkles" class="w-3 h-3" />
                    <span>{{ t('desktop.climax.jump') }} {{ formatTime(climaxSpan.startMs) }}</span>
                  </button>
                  <span>{{ formatTime(durationMs) }}</span>
                </div>
              </div>

              <div class="dt-studio-transport flex items-center justify-center gap-7">
                <button
                  type="button"
                  class="w-10 h-10 rounded-full border-0 bg-transparent hover:bg-white/12 text-white flex items-center justify-center cursor-pointer transition-colors dt-spring-press"
                  :title="t('desktop.dock.prev')"
                  @click="player.previous()"
                >
                  <Icon :icon="iconPlayerTrackPrevFilled" class="w-6 h-6" />
                </button>
                <button
                  type="button"
                  class="w-13 h-13 rounded-full border-0 bg-white text-[#10131e] hover:scale-105 active:scale-95 flex items-center justify-center cursor-pointer transition-transform shadow-xl"
                  :title="t('desktop.dock.playPause')"
                  @click="player.togglePlay()"
                >
                  <Icon :icon="player.isPlaying ? iconPlayerPauseFilled : iconPlayerPlayFilled" class="w-6 h-6" />
                </button>
                <button
                  type="button"
                  class="w-10 h-10 rounded-full border-0 bg-transparent hover:bg-white/12 text-white flex items-center justify-center cursor-pointer transition-colors dt-spring-press"
                  :title="t('desktop.dock.next')"
                  @click="player.next()"
                >
                  <Icon :icon="iconPlayerTrackNextFilled" class="w-6 h-6" />
                </button>
              </div>
            </div>
          </div>

          <div ref="stageLyricsColRef" class="dt-studio-lyrics">
            <KrcLyricsView
              v-if="stageContentReady"
              :active="desktop.immersiveOpen && desktop.immersiveMode === 'studio'"
              theme="dark"
            />
          </div>
        </div>

        <!-- Vinyl listening view. Keep the platter mounted behind the optional lyric sheet. -->
        <div
          v-else-if="desktop.immersiveMode === 'vinyl'"
          class="dt-vinyl"
          :class="{
            'is-reading': vinylLyricsOpen,
            'is-idle': !hudVisible && !scrubbing && !vinylLyricsOpen,
            'is-still': !settings.desktopImmersiveMotion,
          }"
          data-stage-vinyl-view
          @focusin="wakeHud"
        >
          <div class="dt-vinyl-scene" :inert="vinylLyricsOpen">
            <div ref="stageCoverSlotRef" class="dt-vinyl-art">
              <DesktopVinylDeck
                :cover-url="displayedCoverUrl"
                :progress="Math.round(progressRatio * 1000) / 1000"
                :motion="settings.desktopImmersiveMotion"
              />
            </div>
            <div v-if="player.lyrics.lines.length" ref="stageLyricsColRef" class="dt-vinyl-caption" :style="vinylType">
              <Transition name="dt-caption" :css="settings.desktopImmersiveMotion && !scrubbing">
                <button
                  v-if="vinylLyric"
                  :key="currentTrackOffsetKey + ':' + vinylLyric.startMs"
                  type="button"
                  :title="t('desktop.stage.expandLyrics')"
                  data-vinyl-caption
                  @click="toggleVinylLyrics"
                >
                  <strong>{{ vinylLyric.text }}</strong>
                  <span v-if="settings.showRomanization && vinylLyric.romanization">{{ vinylLyric.romanization }}</span>
                  <span v-if="settings.showTranslation && vinylLyric.translation">{{ vinylLyric.translation }}</span>
                </button>
              </Transition>
            </div>
          </div>

          <div v-if="vinylLyricsOpen" class="dt-vinyl-sheet" data-vinyl-lyrics>
            <div class="truncate text-center font-semibold text-white/75">
              {{ player.currentSong?.title }}<span v-if="player.currentSong?.artist"> · {{ player.currentSong.artist }}</span>
            </div>
            <div class="min-h-0 flex-1">
              <KrcLyricsView
                v-if="stageContentReady"
                :active="desktop.immersiveOpen && desktop.immersiveMode === 'vinyl'"
                centered
                theme="dark"
                @user-scroll="wakeHud"
              />
            </div>
          </div>

          <div ref="stageMetaSlotRef" class="dt-vinyl-transport">
            <div class="dt-vinyl-progress">
              <time>{{ formatTime(displayedCurrentMs) }}</time>
              <div
                ref="stageScrubberRef"
                role="slider"
                tabindex="0"
                class="dt-vinyl-slider"
                :aria-label="t('desktop.stage.trackProgress')"
                :aria-valuemin="0"
                :aria-valuemax="durationMs"
                :aria-valuenow="displayedCurrentMs"
                :aria-valuetext="formatTime(displayedCurrentMs)"
                @keydown.left.stop.prevent="seekStage(displayedCurrentMs - 5000)"
                @keydown.right.stop.prevent="seekStage(displayedCurrentMs + 5000)"
                @pointerdown="onScrubDown"
                @pointermove="onScrubMove"
                @pointerup="onScrubUp"
                @pointercancel="onScrubCancel"
                @pointerleave="hoverRatio = null"
              >
                <div class="dt-vinyl-track">
                  <i v-if="climaxSpan" :style="{ left: climaxSpan.leftPct, width: climaxSpan.widthPct }" />
                  <b :style="{ transform: 'scaleX(' + progressRatio + ')' }" />
                </div>
                <span v-if="hoverRatio !== null && durationMs > 0" :style="{ left: hoverRatio * 100 + '%' }">
                  {{ hoverScrubTooltip }}
                </span>
              </div>
              <time>{{ formatTime(durationMs) }}</time>
            </div>
            <div class="dt-vinyl-buttons">
              <div class="dt-vinyl-actions">
                <button
                  v-if="climaxSpan"
                  type="button"
                  :title="t('desktop.climax.tooltip', { start: formatTime(climaxSpan.startMs), end: formatTime(climaxSpan.endMs) })"
                  :aria-label="t('desktop.climax.jump')"
                  @click="player.jumpToClimax()"
                >
                  <Icon :icon="iconSparkles" />
                </button>
                <button
                  v-if="player.currentSong"
                  type="button"
                  :title="player.isCurrentFavorite ? t('desktop.dock.unlike') : t('desktop.dock.like')"
                  :aria-pressed="player.isCurrentFavorite"
                  @click="player.toggleFavorite(player.currentSong)"
                >
                  <Icon :icon="player.isCurrentFavorite ? iconHeartFilled : iconHeart" :class="{ 'text-rose-400': player.isCurrentFavorite }" />
                </button>
              </div>
              <button type="button" :title="t('desktop.dock.prev')" @click="player.previous()">
                <Icon :icon="iconPlayerTrackPrevFilled" />
              </button>
              <button type="button" class="dt-vinyl-play" :title="t('desktop.dock.playPause')" @click="player.togglePlay()">
                <Icon :icon="player.isPlaying ? iconPlayerPauseFilled : iconPlayerPlayFilled" />
              </button>
              <button type="button" :title="t('desktop.dock.next')" @click="player.next()">
                <Icon :icon="iconPlayerTrackNextFilled" />
              </button>
              <div class="dt-vinyl-actions">
                <button
                  v-if="player.lyrics.lines.length || vinylLyricsOpen"
                  type="button"
                  class="dt-vinyl-toggle"
                  data-vinyl-toggle
                  :aria-expanded="vinylLyricsOpen"
                  :title="t(vinylLyricsOpen ? 'desktop.stage.backToRecord' : 'desktop.stage.expandLyrics')"
                  @click="toggleVinylLyrics"
                >
                  <Icon :icon="vinylLyricsOpen ? iconDisc : iconQuote" />
                  {{ t(vinylLyricsOpen ? 'desktop.stage.backToRecord' : 'desktop.inspector.tabLyrics') }}
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Soft Glow keeps the original centered preference key. -->
        <div
          v-else-if="desktop.immersiveMode === 'centered'"
          class="dt-poem"
          :class="{ 'is-idle': !hudVisible && !scrubbing, 'is-still': !poemMotion }"
          data-stage-poem
        >
          <div
            v-if="player.currentSong && !player.lyricsLoading"
            class="dt-poem-info"
            :class="{ 'is-instrumental': !poemHasLyrics }"
          >
            <div ref="stageCoverSlotRef" class="dt-poem-art">
              <img
                v-if="poemCoverUrl"
                :key="poemCoverUrl"
                :src="poemCoverUrl"
                alt=""
                draggable="false"
                @error="onPoemCoverError"
              />
              <Icon v-else :icon="iconMusic" class="w-1/2 h-1/2 text-white/60" />
            </div>
            <div ref="stageMetaSlotRef" class="dt-poem-meta">
              <h2 class="truncate" :title="player.currentSong.title">{{ player.currentSong.title }}</h2>
              <span v-if="player.currentSong.artist" class="truncate">{{ player.currentSong.artist }}</span>
            </div>
          </div>

          <div v-if="player.lyricsLoading || poemHasLyrics" ref="stageLyricsColRef" class="dt-poem-lines">
            <KrcLyricsView
              v-if="stageContentReady"
              :active="desktop.immersiveOpen && desktop.immersiveMode === 'centered'"
              centered
              poem
              :hide-hover="!hudVisible"
              :motion="poemMotion"
              theme="dark"
              @user-scroll="wakeHud"
              @tap-blank="wakeHud"
            />
          </div>

          <div
            class="dt-poem-controls rounded-full flex items-center gap-4"
            @focusin="wakeHud"
          >
            <div class="flex items-center gap-2 shrink-0">
              <button
                type="button"
                class="w-8 h-8 rounded-full border-0 bg-transparent hover:bg-white/14 text-white flex items-center justify-center cursor-pointer transition-colors"
                :title="t('desktop.dock.prev')"
                @click="player.previous()"
              >
                <Icon :icon="iconPlayerTrackPrevFilled" class="w-4 h-4" />
              </button>
              <button
                type="button"
                class="w-9 h-9 rounded-full border-0 bg-white text-[#10131e] hover:scale-105 active:scale-95 flex items-center justify-center cursor-pointer transition-transform shadow"
                :title="t('desktop.dock.playPause')"
                @click="player.togglePlay()"
              >
                <Icon :icon="player.isPlaying ? iconPlayerPauseFilled : iconPlayerPlayFilled" class="w-4 h-4" />
              </button>
              <button
                type="button"
                class="w-8 h-8 rounded-full border-0 bg-transparent hover:bg-white/14 text-white flex items-center justify-center cursor-pointer transition-colors"
                :title="t('desktop.dock.next')"
                @click="player.next()"
              >
                <Icon :icon="iconPlayerTrackNextFilled" class="w-4 h-4" />
              </button>
            </div>

            <span class="text-[11px] tabular-nums text-white/65 shrink-0">{{ formatTime(displayedCurrentMs) }}</span>
            <div
              ref="stageScrubberRef"
              class="group relative flex-1 h-4 flex items-center cursor-pointer touch-none"
              role="slider"
              tabindex="0"
              :aria-label="t('desktop.stage.trackProgress')"
              :aria-valuemin="0"
              :aria-valuemax="durationMs"
              :aria-valuenow="displayedCurrentMs"
              :aria-valuetext="formatTime(displayedCurrentMs)"
              @keydown.left.stop.prevent="seekStage(displayedCurrentMs - 5000)"
              @keydown.right.stop.prevent="seekStage(displayedCurrentMs + 5000)"
              @pointerdown="onScrubDown"
              @pointermove="onScrubMove"
              @pointerup="onScrubUp"
              @pointercancel="onScrubCancel"
              @pointerleave="hoverRatio = null"
            >
              <div class="relative w-full h-1 group-hover:h-1.5 rounded-full bg-white/20 overflow-hidden transition-all">
                <div
                  v-if="climaxSpan"
                  class="absolute top-0 bottom-0 rounded-full pointer-events-none"
                  :style="{
                    left: climaxSpan.leftPct,
                    width: climaxSpan.widthPct,
                    background: 'color-mix(in srgb, var(--stage-accent) 65%, rgba(255,255,255,0.35))',
                  }"
                  data-climax-segment
                />
                <div
                  class="relative z-[1] h-full rounded-full transition-none bg-white"
                  :style="{ width: `${(progressRatio * 100).toFixed(3)}%` }"
                />
              </div>
            </div>
            <span class="text-[11px] tabular-nums text-white/65 shrink-0">{{ formatTime(durationMs) }}</span>
          </div>
        </div>

        <!-- Mode 5: Solo Monologue — keep the light and mirror in place across lyric changes. -->
        <div
          v-else-if="desktop.immersiveMode === 'solo'"
          class="dt-solo-stage pointer-events-none"
          :class="{
            'has-line': soloLyric?.phase === 'active',
            'is-playing': player.isPlaying && !player.isBuffering,
            'has-motion': settings.desktopImmersiveMotion,
          }"
          data-stage-solo-view
        >
          <div class="dt-solo-spotlight" aria-hidden="true" />
          <div class="dt-solo-plane">
            <Transition name="dt-solo-line" mode="out-in">
              <div
                v-if="soloLyric"
                :key="`${currentTrackOffsetKey}:${soloLyric.key}`"
                class="dt-solo-line-wrap"
                :class="soloLyric.sizeClass"
                data-stage-solo-lyric
              >
                <div
                  class="dt-solo-line-fade"
                  :class="`is-${soloLyric.phase}`"
                  :style="{ opacity: soloLyric.opacity }"
                >
                  <div class="dt-solo-text-wrap">
                    <div class="dt-solo-text">{{ soloLyric.text }}</div>
                  </div>
                  <div class="dt-solo-reflection" aria-hidden="true">{{ soloLyric.text }}</div>
                  <div class="dt-solo-reflection is-far" aria-hidden="true">{{ soloLyric.text }}</div>
                </div>
              </div>
            </Transition>
          </div>
        </div>

        <!-- Mode 6: Ink & Rouge / 粉墨登场. Let the spray reach the screen edges behind the controls. -->
        <div
          v-else-if="desktop.immersiveMode === 'theater'"
          class="dt-theater-stage relative w-full h-full min-h-0 pointer-events-none"
          :class="{ 'has-hud': hudVisible }"
          data-stage-theater-view
        >
          <Transition name="dt-theater-line">
            <DesktopTheaterLine
              v-if="soloLyric"
              :key="`${currentTrackOffsetKey}:${soloLyric.key}`"
              :line="soloLyric"
              :position-ms="soloPositionMs"
              :song-key="currentTrackOffsetKey"
              :palette="player.palette"
            />
          </Transition>
        </div>

        <!-- Mode 4: Horizontal Subtle-3D Cover Gallery (Swipe to pick from current queue) -->
        <div
          v-else
          class="w-full h-full min-h-0"
        >
          <DesktopCoverRailStage
            :active="desktop.immersiveOpen && desktop.immersiveMode === 'covers'"
            :hud-visible="hudVisible"
            :lyric-offset-ms="currentLyricOffsetMs"
            :motion="settings.desktopImmersiveMotion"
            @wake="wakeHud"
          />
        </div>
      </div>

      <!-- Shared minimal track info + playback controls for Solo / Theater (hidden completely on idle) -->
      <div
        v-if="desktop.immersiveMode === 'solo' || desktop.immersiveMode === 'theater'"
        class="dt-solo-controls absolute bottom-5 left-1/2 -translate-x-1/2 z-30 w-[min(880px,calc(100vw-80px))] flex items-center gap-4 transition-opacity duration-500"
        :class="hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'"
        data-stage-solo-controls
        :data-stage-theater-controls="desktop.immersiveMode === 'theater' ? '' : undefined"
      >
        <div class="dt-solo-track-meta min-w-0 shrink-0 text-left" data-stage-solo-meta>
          <div class="flex items-baseline gap-1.5 min-w-0 whitespace-nowrap">
            <span class="text-[17.5px] font-semibold text-white/94 truncate min-w-0">
              {{ player.currentSong?.title || t('app.fullName') }}
            </span>
            <span
              v-if="player.currentSong?.artist"
              class="text-[15.5px] font-medium text-white/58 truncate min-w-0 max-w-[52%] shrink-0"
            >
              · {{ player.currentSong.artist }}
            </span>
          </div>
        </div>

        <div
          class="flex-1 min-w-0 px-5 py-2.5 rounded-full border border-white/14 bg-black/28 backdrop-blur-2xl flex items-center gap-4"
        >
          <div class="flex items-center gap-2 shrink-0">
            <button
              type="button"
              class="w-8 h-8 rounded-full border-0 bg-transparent hover:bg-white/14 text-white flex items-center justify-center cursor-pointer transition-colors"
              :title="t('desktop.dock.prev')"
              :aria-label="t('desktop.dock.prev')"
              data-stage-solo-prev
              @click="player.previous()"
            >
              <Icon :icon="iconPlayerTrackPrevFilled" class="w-4 h-4" />
            </button>
            <button
              type="button"
              class="w-9 h-9 rounded-full border-0 bg-white text-[#10131e] hover:scale-105 active:scale-95 flex items-center justify-center cursor-pointer transition-transform shadow"
              :title="t('desktop.dock.playPause')"
              :aria-label="t('desktop.dock.playPause')"
              data-stage-solo-play
              @click="player.togglePlay()"
            >
              <Icon :icon="player.isPlaying ? iconPlayerPauseFilled : iconPlayerPlayFilled" class="w-4 h-4" />
            </button>
            <button
              type="button"
              class="w-8 h-8 rounded-full border-0 bg-transparent hover:bg-white/14 text-white flex items-center justify-center cursor-pointer transition-colors"
              :title="t('desktop.dock.next')"
              :aria-label="t('desktop.dock.next')"
              data-stage-solo-next
              @click="player.next()"
            >
              <Icon :icon="iconPlayerTrackNextFilled" class="w-4 h-4" />
            </button>
          </div>

          <span class="text-[11px] tabular-nums text-white/65 shrink-0">
            {{ formatTime(displayedCurrentMs) }}
          </span>
          <div
            ref="stageScrubberRef"
            class="group relative flex-1 min-w-0 h-4 flex items-center cursor-pointer touch-none"
            data-stage-solo-progress
            @pointerdown="onScrubDown"
            @pointermove="onScrubMove"
            @pointerup="onScrubUp"
            @pointercancel="onScrubCancel"
            @pointerleave="hoverRatio = null"
          >
            <div class="relative w-full h-1 group-hover:h-1.5 rounded-full bg-white/20 overflow-hidden transition-all">
              <div
                class="relative z-[1] h-full rounded-full transition-none bg-white"
                :style="{ width: `${(progressRatio * 100).toFixed(3)}%` }"
              />
            </div>
          </div>
          <span class="text-[11px] tabular-nums text-white/65 shrink-0">
            {{ formatTime(durationMs) }}
          </span>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.dt-compact-hud {
  container: stage-hud / inline-size;
}

.dt-compact-hud > button,
.dt-compact-hud [data-stage-mode-trigger] {
  white-space: nowrap;
}

@container stage-hud (max-width: 780px) {
  .dt-compact-hud > button {
    width: 36px;
    padding-inline: 0;
    justify-content: center;
  }

  .dt-compact-hud > button span { display: none; }
  .dt-compact-hud > div:last-child { gap: 4px; }
  .dt-compact-hud [data-stage-mode-trigger] { padding-inline: 10px; }
}

/* Limit the slower, softer palette treatment to the gallery. */
.dt-gallery-background {
  filter: saturate(0.82);
}

.dt-gallery-background :deep(.fluid-layer) {
  transition-duration: 1.2s;
}

.dt-gallery-background :deep(.orb) {
  animation-duration: 38s;
}

.dt-gallery-background::after {
  content: "";
  position: absolute;
  inset: 0;
  z-index: 4;
  pointer-events: none;
  background: radial-gradient(ellipse at 50% 43%, transparent 24%, rgba(5, 5, 12, 0.42) 100%);
}

@media (prefers-reduced-motion: reduce) {
  .dt-gallery-background :deep(.orb) { animation: none; }
  .dt-gallery-background :deep(.fluid-layer) { transition: none; }
}

/* Studio keeps the artwork, track details and transport on the same axis. */
.dt-studio {
  width: min(100%, 1540px);
  height: 100%;
  container: studio / size;
  display: grid;
  grid-template-columns: 45% minmax(0, 1fr);
  align-items: center;
}

.dt-studio-player {
  --studio-size: min(33cqw, 60cqh, calc(100cqh - 190px), 488px);
  position: relative;
  width: var(--studio-size);
  margin: 0 auto 4cqh;
}

.dt-studio-aura {
  position: absolute;
  top: 0;
  width: 100%;
  aspect-ratio: 1;
  pointer-events: none;
  border-radius: 50%;
  filter: blur(68px);
  transition: opacity .6s, transform .6s;
}

.dt-studio-cover {
  position: relative;
  width: 100%;
  aspect-ratio: 1;
  border-radius: clamp(12px, 1.4cqw, 22px);
  overflow: hidden;
  background: #ffffff12;
  box-shadow: 0 22px 58px #05061757, 0 3px 12px #0002;
  transition: transform .48s cubic-bezier(.22,1,.36,1);
}

.dt-studio-cover::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: inset 0 0 0 1px #ffffff25;
}

.dt-studio-cover.is-paused { transform: scale(.94); }
.dt-studio-meta { position: relative; margin-top: clamp(16px, 3cqh, 28px); }
.dt-studio-title { font-size: clamp(20px, 1.9cqw, 29px); }
.dt-studio-artist { font-size: clamp(14px, 1.24cqw, 18px); }
.dt-studio-levels { width: 20%; }
.dt-studio-levels :deep(.dt-spectrum) { gap: 2px; height: 22px; }
.dt-studio-progress { margin-top: 14px; }
.dt-studio-transport { margin-top: 12px; }
.dt-studio-lyrics { min-height: 0; height: 100%; padding: 0 4cqw 4cqh 0; }

@container studio (max-height: 565px) {
  .dt-studio-meta { margin-top: 12px; }
  .dt-studio-title { font-size: 18px; }
  .dt-studio-artist { font-size: 13px; }
  .dt-studio-progress, .dt-studio-transport { margin-top: 5px; }
  .dt-studio-transport button { max-width: 42px; max-height: 42px; }
  .dt-studio-levels :deep(.dt-spectrum) { gap: 1px; height: 18px; }
}

/* A warm, fixed pool of light casts the sleeve and platter in relief. */
.dt-vinyl-room {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(ellipse 80% 95% at 45% 38%, transparent 18%, #080709a8 88%),
    linear-gradient(115deg, #ffd89c26, transparent 42%),
    radial-gradient(ellipse at 42% 30%, #473a30, #24211f 60%, #131316);
}

.dt-vinyl-room::before {
  content: '';
  position: absolute;
  inset: 0;
  background-color: var(--stage-accent);
  opacity: .26;
  mask-image: radial-gradient(ellipse 56% 66% at 44% 43%, black 0%, transparent 100%);
  transition: background-color 1.2s ease;
}

.dt-vinyl {
  position: relative;
  width: 100%;
  height: 100%;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  justify-items: center;
  container: vinyl / size;
  color: #fff6e9;
}

.dt-vinyl-scene {
  grid-area: 1 / 1;
  min-height: 0;
  width: 100%;
  display: flex;
  flex-direction: column;
  transition: transform .6s cubic-bezier(.22,1,.36,1), opacity .32s;
}

.dt-vinyl-art {
  flex: 1;
  min-height: 0;
  container-type: size;
  display: grid;
  place-items: center;
}

.dt-vinyl-caption {
  display: grid;
  place-items: center;
  --line-size: calc(clamp(17px, min(2.35cqw, 3.65cqh), 36px) * var(--caption-scale));
  --detail-size: clamp(12px, 2.1cqh, 19px);
  /* Reserve the same space across cues so a wrapped line never resizes the record. */
  flex: none;
  height: max(clamp(80px, 14cqh, 142px), calc(2.6 * var(--line-size) + var(--detail-count) * (1.35 * var(--detail-size) + 3px) + 8px));
  width: min(86%, 1140px);
  margin-inline: auto;
}

.dt-vinyl-caption button {
  grid-area: 1 / 1;
  min-width: 0;
  max-width: 100%;
  text-align: center;
  text-wrap: balance;
  cursor: pointer;
}

.dt-vinyl-caption .dt-caption-enter-active,
.dt-vinyl-caption .dt-caption-leave-active {
  transition: opacity .24s, transform .34s;
}

.dt-vinyl-caption strong,
.dt-vinyl-caption span {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.dt-vinyl-caption strong {
  -webkit-line-clamp: 2;
  color: rgb(var(--caption-rgb));
  font-size: var(--line-size);
  font-weight: 550;
  line-height: 1.3;
  letter-spacing: .015em;
}

.dt-vinyl-caption span {
  -webkit-line-clamp: 1;
  color: #f7ebd6bb;
  font-size: var(--detail-size);
  line-height: 1.35;
  margin-top: 3px;
}

.dt-caption-enter-from { opacity: 0; transform: translateY(5px); }
.dt-caption-leave-to { opacity: 0; transform: translateY(-5px); }

.dt-vinyl-sheet {
  grid-area: 1 / 1;
  position: relative;
  min-height: 0;
  width: min(90%, 980px);
  display: flex;
  flex-direction: column;
  padding-top: 2cqh;
  margin-inline: auto;
}

.dt-vinyl.is-reading .dt-vinyl-scene {
  opacity: .09;
  transform: scale(.9);
  filter: blur(14px);
}

.dt-vinyl-transport {
  grid-area: 2 / 1;
  width: min(62%, 680px);
  margin-bottom: clamp(12px, 3.8cqh, 48px);
  transition: opacity .38s;
}

.dt-vinyl.is-idle:not(:has(:focus-visible)) .dt-vinyl-transport {
  opacity: 0;
  pointer-events: none;
}

.dt-vinyl.is-idle:not(:has(:focus-visible)) .dt-vinyl-scene { transform: translateY(3.3cqh); }

.dt-vinyl-progress {
  display: flex;
  gap: 12px;
  align-items: center;
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  color: #fff5dfad;
}

.dt-vinyl-progress time { min-width: 36px; text-align: center; }
.dt-vinyl-slider { position: relative; flex: 1; padding-block: 10px; cursor: pointer; touch-action: none; }
.dt-vinyl-track { position: relative; background: #fff3dd36; height: 4px; overflow: hidden; border-radius: 8px; }
.dt-vinyl-track i, .dt-vinyl-track b { position: absolute; inset: 0; border-radius: inherit; }
.dt-vinyl-track i { background: #e0ae65a3; }
.dt-vinyl-track b { background: #f8e1bf; transform-origin: left; }

.dt-vinyl-slider span {
  position: absolute;
  bottom: 100%;
  transform: translateX(-50%);
  border-radius: 6px;
  padding: 3px 9px;
  color: #251c16;
  background: #fff6e9;
  white-space: nowrap;
}

.dt-vinyl-buttons {
  display: grid;
  grid-template-columns: 1fr auto auto auto 1fr;
  align-items: center;
  column-gap: clamp(8px, 1.5cqw, 26px);
  margin-top: 9px;
}

.dt-vinyl-buttons button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 42px;
  cursor: pointer;
  font-size: 24px;
  border-radius: 50%;
  transition: background-color .2s, transform .2s;
}

.dt-vinyl-buttons button:hover { background: #fff2; }
.dt-vinyl-buttons button:active { transform: scale(.93); }
.dt-vinyl-buttons button.dt-vinyl-play {
  width: 50px;
  height: 50px;
  color: #241c15;
  background: #fff1d9;
  box-shadow: inset 0 1px 1px #fffc, 0 6px 14px #0003;
}

.dt-vinyl-actions { display: flex; gap: 3px; color: #f9edd6cc; }
.dt-vinyl-actions button { font-size: 20px; }
.dt-vinyl-actions:last-child { justify-content: flex-end; }
.dt-vinyl-actions button.dt-vinyl-toggle {
  font-size: 13px;
  width: auto;
  padding-inline: 12px;
  border-radius: 24px;
  gap: 6px;
  white-space: nowrap;
}

.dt-vinyl-toggle svg { font-size: 20px; }
.dt-vinyl-toggle[aria-expanded="true"] { color: #241c15; background: #fff1d9; }
.dt-vinyl-buttons .dt-vinyl-toggle[aria-expanded="true"]:hover { background: #fff; }

@container vinyl (max-height: 550px) {
  .dt-vinyl-buttons { margin-top: 3px; }
  .dt-vinyl-buttons button.dt-vinyl-play { width: 42px; height: 42px; }
  .dt-vinyl-transport { margin-bottom: 10px; width: min(74%, 590px); }
}

.dt-vinyl.is-still * { transition: none; }
@media (prefers-reduced-motion: reduce) {
  .dt-studio-cover, .dt-studio-aura, .dt-vinyl * { transition: none; }
}

.dt-poem-backdrop {
  --poem-blur: clamp(20px, 3.4vmin, 58px);
  position: absolute;
  inset: 0;
  isolation: isolate;
  overflow: hidden;
  pointer-events: none;
  background: #10111a;
}

/* Extend the artwork beyond the viewport so the blur never exposes its edges. */
.dt-poem-backdrop img {
  position: absolute;
  inset: calc(-2 * var(--poem-blur));
  width: calc(100% + 4 * var(--poem-blur));
  height: calc(100% + 4 * var(--poem-blur));
  max-width: none;
  object-fit: cover;
  filter: blur(var(--poem-blur));
}

.dt-poem-wash {
  position: absolute;
  inset: 0;
  background: radial-gradient(ellipse at 12% 14%, var(--stage-fluid-1), transparent 78%),
    linear-gradient(145deg, var(--stage-fluid-2), var(--stage-fluid-3));
}

/* Fade the outgoing cover over the decoded replacement. */
.dt-poem-dissolve-leave-active { z-index: 1; transition: opacity .9s ease-in-out; }
.dt-poem-dissolve-leave-to { opacity: 0; }

.dt-poem-backdrop::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 2;
  background: radial-gradient(ellipse 56% 82% at center, #08081161, #08081130 56%, transparent),
    linear-gradient(#080912b5, #08091263 34% 66%, #080912ae);
}

/* Keep the type centred on the window, independently of both fading toolbars. */
.dt-poem {
  position: absolute;
  inset: -64px 0 0;
  container: poem / size;
  display: grid;
  place-items: center;
}

.dt-poem-info, .dt-poem-lines, .dt-poem-controls { grid-area: 1 / 1; }

.dt-poem-info {
  align-self: start;
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: 72%;
  margin-top: max(66px, 9.5cqh);
  transition: opacity .4s;
}

.dt-poem-art {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  overflow: hidden;
  width: 38px;
  aspect-ratio: 1;
  border-radius: 8px;
  box-shadow: 0 3px 11px #0003;
  background: #fff1;
}

.dt-poem-art img { width: 100%; height: 100%; min-height: 0; object-fit: cover; }
.dt-poem-meta { min-width: 0; display: flex; align-items: baseline; gap: 10px; }
.dt-poem-meta h2 { font-size: 17px; font-weight: 600; letter-spacing: -.02em; }
.dt-poem-meta span { font-size: 14px; max-width: 44%; color: #ffffffa6; }
.dt-poem-info.is-instrumental { align-self: center; flex-direction: column; gap: 3.5cqh; margin-top: 0; }
.dt-poem-info.is-instrumental .dt-poem-art { width: min(42cqh, 34cqw, 420px); border-radius: 6%; box-shadow: 0 18px 44px #0004; }
.dt-poem-info.is-instrumental .dt-poem-meta { display: block; text-align: center; max-width: 100%; }
.dt-poem-info.is-instrumental h2 { font-size: clamp(20px, 3.8cqh, 36px); }
.dt-poem-info.is-instrumental span { display: block; max-width: 100%; font-size: clamp(15px, 2.4cqh, 21px); }

.dt-poem-lines {
  width: min(88%, 1120px);
  height: calc(100% - max(212px, 29cqh));
  min-height: 0;
}

.dt-poem-controls {
  align-self: end;
  margin-bottom: clamp(18px, 4.6cqh, 56px);
  width: min(82%, 516px);
  padding: 8px 20px 8px 12px;
  background: #16161d63;
  border: 1px solid #ffffff26;
  backdrop-filter: blur(18px);
  box-shadow: 0 5px 18px #0001;
  transition: opacity .4s;
}

.dt-poem.is-idle .dt-poem-info:not(.is-instrumental),
.dt-poem.is-idle .dt-poem-controls:not(:has(:focus-visible)) {
  opacity: 0;
  pointer-events: none;
}

.dt-poem.is-still .dt-poem-controls, .dt-poem.is-still .dt-poem-info { transition: none; }

@container poem (max-height: 570px) {
  .dt-poem-info:not(.is-instrumental) .dt-poem-art { width: 30px; }
  .dt-poem-lines { height: calc(100% - 192px); }
  .dt-poem-controls { margin-bottom: 14px; padding-block: 5px; }
}

/* ---------- Solo Monologue stage mode ---------- */

.dt-solo-track-meta {
  width: 250px;
}

@media (max-width: 900px) {
  .dt-solo-track-meta {
    width: 180px;
  }
}

.dt-solo-stage {
  /* One horizon for the light, the floor and the last baseline, even on wrapped lines. */
  --solo-horizon: 54%;
  --solo-light: color-mix(in srgb, var(--stage-accent) 38%, #dbeaff);
  position: absolute;
  inset: -64px 0 0;
  overflow: hidden;
  background:
    radial-gradient(ellipse 58% 74% at 39% 39%, #395aa451, transparent 90%),
    radial-gradient(ellipse 43% 48% at 73% 45%, #7656ae4a, transparent 94%),
    radial-gradient(ellipse at 50% 42%, #03071952, #020515e0 87%);
}

.dt-solo-stage::before {
  content: '';
  position: absolute;
  inset: var(--solo-horizon) 0 0;
  background:
    radial-gradient(ellipse 58% 88% at 50% -40%, var(--stage-fluid-1), transparent),
    linear-gradient(#070e23e6, #020513f5);
  mask-image: linear-gradient(transparent, #0004 2%, #000c 5%, black 11%);
}

.dt-solo-spotlight {
  position: absolute;
  inset: 0;
  color: var(--solo-light);
  opacity: 0.32;
  transform: scaleX(0.82);
}

/* Feather the beam from an offscreen source and aim it at the mirror's center. */
.dt-solo-spotlight::before {
  content: '';
  position: absolute;
  inset: 0 0 auto;
  height: calc(var(--solo-horizon) + 7%);
  transform-origin: 50% 88%;
  transform: skewX(12deg);
  background:
    radial-gradient(ellipse 28% 74% at 50% -18%, currentColor, transparent),
    linear-gradient(currentColor -22%, transparent);
  mask-image: conic-gradient(
    from 140deg at 50% -30%, transparent, #0001 10deg, #0006 24deg, #0009 33deg,
    #000a 39deg, #000a 43deg, #0009 48deg, #0004 60deg, #0001 70deg, transparent 80deg
  );
}

.dt-solo-spotlight::after {
  content: '';
  position: absolute;
  inset: 0;
  background:
    radial-gradient(ellipse 32% 0.9% at 50% calc(var(--solo-horizon) + 1%), #dceaff60, transparent),
    radial-gradient(ellipse 45% 17% at 50% var(--solo-horizon), currentColor, #b3ceff40 57%, transparent);
  opacity: 0.35;
}

.dt-solo-stage.has-line .dt-solo-spotlight {
  opacity: 0.68;
  transform: scaleX(1);
}

.dt-solo-plane {
  position: absolute;
  inset: 0 0 auto;
  height: var(--solo-horizon);
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.dt-solo-line-wrap {
  --solo-font-size: clamp(38px, 5.8vw, 96px);
  position: relative;
  width: fit-content;
  max-width: min(1480px, 86vw);
}

.dt-solo-line-wrap.is-long {
  --solo-font-size: clamp(30px, 4.5vw, 72px);
}

.dt-solo-line-wrap.is-very-long {
  --solo-font-size: clamp(24px, 3.5vw, 58px);
}

.dt-solo-line-fade {
  position: relative;
  transition: opacity 900ms cubic-bezier(0.22, 1, 0.36, 1);
  will-change: opacity;
}

.dt-solo-line-fade.is-active {
  transition-duration: 420ms;
}

.dt-solo-line-fade.is-fade,
.dt-solo-line-fade.is-hidden {
  transition-duration: 1800ms;
  transition-timing-function: cubic-bezier(0.37, 0, 0.63, 1);
}

.dt-solo-text,
.dt-solo-reflection {
  font-family: var(--dt-font-sans, -apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", sans-serif);
  font-size: var(--solo-font-size);
  font-weight: 800;
  line-height: 1.16;
  letter-spacing: -0.025em;
  text-align: center;
  text-wrap: balance;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.dt-solo-text-wrap {
  filter: drop-shadow(0 8px 26px rgba(0, 0, 0, 0.55));
}

.dt-solo-text {
  color: rgba(255, 255, 255, 0.97);
}

.dt-solo-reflection {
  position: absolute;
  top: calc(100% + 2px);
  left: 0;
  right: 0;
  color: rgba(255, 255, 255, 0.39);
  transform: scaleY(-1);
  filter: blur(0.014em);
  mask-image: linear-gradient(to top, black 0.09em, #0009 0.24em, transparent 0.58em);
}

.dt-solo-reflection.is-far {
  color: var(--solo-light);
  filter: blur(0.092em);
  mask-image: linear-gradient(to top, transparent 0.02em, #0004 0.3em, #0002 0.61em, transparent 1.1em);
}

@media (prefers-reduced-motion: no-preference) {
  .dt-solo-stage.has-motion .dt-solo-spotlight {
    transition: opacity 1100ms ease-out, transform 1400ms ease-out;
  }

  /* Smooth the player's RMS samples without repainting gradients or running another clock. */
  .dt-solo-stage.has-motion.is-playing.has-line .dt-solo-spotlight {
    opacity: calc(0.67 + var(--stage-energy) * 0.33);
    transform: scaleX(calc(0.94 + var(--stage-energy) * 0.2));
    transition-duration: 480ms, 880ms;
  }

  .dt-solo-stage.has-motion .dt-solo-reflection {
    transition: opacity 440ms ease-out 85ms;
  }

  .dt-solo-stage.has-motion .dt-solo-reflection.is-far {
    transition-delay: 140ms;
  }

  .dt-solo-stage.has-motion .dt-solo-line-enter-from .dt-solo-reflection {
    opacity: 0;
  }
}

.dt-solo-line-enter-active {
  transition: opacity 420ms cubic-bezier(0.22, 1, 0.36, 1);
}

.dt-solo-line-leave-active {
  transition: opacity 260ms cubic-bezier(0.4, 0, 1, 1);
}

.dt-solo-line-enter-from,
.dt-solo-line-leave-to {
  opacity: 0;
}

/* ---------- Ink & Rouge / Theater stage mode ---------- */
.dt-theater-bg-veil {
  background:
    radial-gradient(ellipse at 50% 44%, transparent 10%, rgba(2, 5, 10, 0.68) 100%),
    linear-gradient(180deg, rgba(5, 10, 16, 0.7), rgba(5, 11, 17, 0.88));
}

.dt-theater-stage::after {
  content: '';
  position: absolute;
  inset: -64px 0 0;
  background: linear-gradient(#040812ad, transparent 88px, transparent calc(100% - 104px), #040812ce);
  opacity: 0;
  transition: opacity 500ms;
}

.dt-theater-stage.has-hud::after {
  opacity: 1;
}

.dt-theater-line-leave-active {
  transition: opacity 170ms ease-out;
}

.dt-theater-line-leave-to {
  opacity: 0;
}
</style>
