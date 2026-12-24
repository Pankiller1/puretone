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
import { getSoloLyricState } from '@/utils/soloLyrics';
import { getTheaterPigments, getTheaterPlacement } from '@/utils/theaterStage';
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
  if (now < postSeekLockUntil) {
    smoothTimeMs.value = maxMs > 0 ? Math.min(maxMs, postSeekTargetMs) : postSeekTargetMs;
    return;
  }
  const interp = player.getInterpolatedTimeMs();
  smoothTimeMs.value = maxMs > 0 ? Math.max(0, Math.min(maxMs, interp)) : Math.max(0, interp);
}

function tickClock() {
  rafId = null;
  if (!scrubbing.value) {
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
  ([open, playing, buffering]) => {
    if (open) {
      wakeHud();
      syncClockNow();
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
  }
}

watch(
  () => desktop.immersiveOpen,
  (open) => {
    if (typeof window === 'undefined') return;
    if (open) {
      window.addEventListener('keydown', onStageEscapeCapture, true);
    } else {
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
  { id: 'vinyl', label: '黑胶舞台' },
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

const soloLyric = computed(() => {
  const lines = player.lyrics?.lines || [];
  if (!lines.length) return null;
  const positionMs = smoothTimeMs.value + currentLyricOffsetMs.value;
  return getSoloLyricState(lines, positionMs);
});

const theaterLyric = computed(() => {
  const lines = player.lyrics?.lines || [];
  if (!lines.length) return null;
  const positionMs = smoothTimeMs.value + currentLyricOffsetMs.value;
  const state = getSoloLyricState(lines, positionMs);
  if (!state) return null;
  const songKey = currentTrackOffsetKey.value || player.currentSong?.id || '';
  const placement = getTheaterPlacement(songKey, state.lineIndex, state.text);
  const colors = getTheaterPigments(player.palette, state.lineIndex + 1);
  return {
    ...state,
    translation: settings.showTranslation ? state.translation : '',
    placement,
    colors,
  };
});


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
    const targetMs = Math.round(finalRatio * durationMs.value);
    postSeekTargetMs = targetMs;
    postSeekLockUntil = performance.now() + 360;
    smoothTimeMs.value = targetMs;
    void player.seek(targetMs);
  }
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
      <FluidCoverBackground
        :colors="player.palette.fluidColors"
        :palette="player.palette"
        :active="desktop.immersiveOpen || leavingStage"
        :static-mode="!stageContentReady"
      />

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
        ]"
        data-stage-hud
        data-tauri-drag-region
      >
        <button
          type="button"
          class="h-9 px-4 rounded-full border border-white/16 bg-white/10 hover:bg-white/18 backdrop-blur-xl text-white text-[13px] font-semibold flex items-center gap-1.5 cursor-pointer transition-all dt-spring-press"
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
          class="w-full max-w-[1280px] h-full px-10 pb-8 grid grid-cols-12 gap-12 items-center"
        >
          <div class="col-span-5 flex flex-col items-center justify-center relative">
            <!-- Cover-extracted Luminous Aura Halo pulsing with Rust RMS energy -->
            <div
              class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-[58%] w-[410px] h-[410px] rounded-full pointer-events-none blur-[76px] transition-all duration-700"
              :style="{
                background: `radial-gradient(circle, var(--stage-accent) 0%, var(--stage-fluid-1) 46%, transparent 74%)`,
                opacity: player.isPlaying ? String((0.36 + Number(player.audioEnergy || 0) * 0.34).toFixed(3)) : '0.18',
                transform: `translate(-50%, -58%) scale(${(1 + Number(player.audioEnergy || 0) * 0.08).toFixed(3)})`,
              }"
            />
            <div
              ref="stageCoverSlotRef"
              class="relative z-10 w-[310px] h-[310px] xl:w-[376px] xl:h-[376px] rounded-[28px] overflow-hidden border border-white/20 bg-white/8 transition-transform duration-500 will-change-transform"
              :class="player.isPlaying ? 'scale-100' : 'scale-[0.94]'"
              :style="{
                boxShadow: `0 32px 84px rgba(0, 0, 0, 0.56), inset 0 1px 0 rgba(255, 255, 255, 0.25), 0 0 46px color-mix(in srgb, var(--stage-accent) 30%, transparent)`,
              }"
            >
              <img v-if="displayedCoverUrl" :src="displayedCoverUrl" alt="" class="w-full h-full object-cover" />
              <div v-else class="w-full h-full flex items-center justify-center text-white/40">
                <Icon :icon="iconMusic" class="w-16 h-16" />
              </div>
            </div>

            <!-- 16-Band Real-Time Rust Audio Spectrum -->
            <div v-if="settings.desktopSpectrumEnabled" class="relative z-10 mt-4 w-full flex justify-center">
              <DesktopSpectrumVisualizer variant="stage" :bar-count="16" />
            </div>

            <div ref="stageMetaSlotRef" class="relative z-10 w-full max-w-[376px] mt-4">
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                  <h2 class="text-[23px] font-bold tracking-tight truncate m-0 leading-snug">
                    {{ player.currentSong?.title || t('app.fullName') }}
                  </h2>
                  <p class="text-[14.5px] text-white/70 truncate mt-1 mb-0 font-medium">
                    {{ player.currentSong?.artist || '' }}
                  </p>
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

              <!-- 60fps Draggable Progress Bar -->
              <div class="mt-4">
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

              <!-- Transport -->
              <div class="mt-4 flex items-center justify-center gap-7">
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

          <div ref="stageLyricsColRef" class="col-span-7 h-full py-4 min-h-0">
            <KrcLyricsView
              v-if="stageContentReady"
              :active="desktop.immersiveOpen && desktop.immersiveMode === 'studio'"
              theme="dark"
            />
          </div>
        </div>

        <!-- Mode 2: Spinning Vinyl Record Turntable Stage (EchoMusic / Audiophile Vinyl Showcase) -->
        <div
          v-else-if="desktop.immersiveMode === 'vinyl'"
          class="w-full max-w-[1280px] h-full px-10 pb-8 grid grid-cols-12 gap-12 items-center"
          data-stage-vinyl-view
        >
          <div class="col-span-5 flex flex-col items-center justify-center relative">
            <!-- Luminous Turntable Aura -->
            <div
              class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-[58%] w-[410px] h-[410px] rounded-full pointer-events-none blur-[80px] transition-all duration-700"
              :style="{
                background: `radial-gradient(circle, var(--stage-accent) 0%, var(--stage-fluid-1) 46%, transparent 74%)`,
                opacity: player.isPlaying ? String((0.32 + Number(player.audioEnergy || 0) * 0.36).toFixed(3)) : '0.16',
              }"
            />

            <!-- Turntable Platter + Metallic Tonearm -->
            <div ref="stageCoverSlotRef" class="relative z-10 w-[332px] h-[332px] xl:w-[374px] xl:h-[374px] flex items-center justify-center">
              <!-- Metallic Tonearm (pivots gracefully onto disc when playing) -->
              <svg
                viewBox="0 0 120 180"
                class="dt-vinyl-tonearm absolute -top-4 -right-2 w-[96px] h-[144px] z-20 pointer-events-none"
                :class="player.isPlaying ? 'is-engaged' : 'is-parked'"
                aria-hidden="true"
              >
                <circle cx="88" cy="24" r="16" fill="rgba(255,255,255,0.16)" stroke="rgba(255,255,255,0.42)" stroke-width="2" />
                <circle cx="88" cy="24" r="6" fill="rgba(255,255,255,0.85)" />
                <path d="M88 24 L74 114 L46 146" fill="none" stroke="url(#tonearmGrad)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />
                <rect x="34" y="138" width="16" height="24" rx="4" transform="rotate(38 42 150)" fill="#e2e8f0" stroke="#475569" stroke-width="1.5" />
                <defs>
                  <linearGradient id="tonearmGrad" x1="88" y1="24" x2="46" y2="146" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stop-color="#f8fafc" />
                    <stop offset="55%" stop-color="#cbd5e1" />
                    <stop offset="100%" stop-color="#94a3b8" />
                  </linearGradient>
                </defs>
              </svg>

              <!-- Outer Glass Rim + Spinning Vinyl Disc -->
              <div class="w-[308px] h-[308px] xl:w-[348px] xl:h-[348px] rounded-full p-2.5 bg-white/10 border border-white/18 backdrop-blur-xl shadow-2xl flex items-center justify-center">
                <div
                  class="dt-vinyl-disc w-full h-full rounded-full flex items-center justify-center relative"
                  :class="player.isPlaying ? 'is-spinning' : 'is-paused'"
                >
                  <!-- Center Album Label -->
                  <div class="w-[56%] h-[56%] rounded-full overflow-hidden border-[3px] border-black/80 shadow-xl relative bg-[#111520]">
                    <img v-if="displayedCoverUrl" :src="displayedCoverUrl" alt="" class="w-full h-full object-cover" />
                    <div v-else class="w-full h-full flex items-center justify-center text-white/40">
                      <Icon :icon="iconMusic" class="w-12 h-12" />
                    </div>
                    <!-- Spindle Center Hole -->
                    <div class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-[#0b0d14] border-2 border-white/35 shadow-inner" />
                  </div>
                </div>
              </div>
            </div>

            <div ref="stageMetaSlotRef" class="relative z-10 w-full max-w-[376px] mt-5">
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                  <h2 class="text-[22px] font-bold tracking-tight truncate m-0 leading-snug">
                    {{ player.currentSong?.title || t('app.fullName') }}
                  </h2>
                  <p class="text-[14px] text-white/70 truncate mt-1 mb-0 font-medium">
                    {{ player.currentSong?.artist || '' }}
                  </p>
                </div>
                <button
                  v-if="player.currentSong"
                  type="button"
                  class="w-9 h-9 rounded-full border border-white/12 bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer shrink-0 transition-colors dt-spring-press"
                  @click="player.toggleFavorite(player.currentSong)"
                >
                  <Icon
                    :icon="player.isCurrentFavorite ? iconHeartFilled : iconHeart"
                    class="w-5 h-5"
                    :class="player.isCurrentFavorite ? 'text-[#ff3b6b]' : 'text-white/82'"
                  />
                </button>
              </div>

              <!-- 60fps Draggable Scrubber -->
              <div class="mt-4">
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
                      }"
                    />
                    <div
                      class="relative z-[1] h-full rounded-full transition-none"
                      :style="{
                        width: `${(progressRatio * 100).toFixed(3)}%`,
                        background: 'linear-gradient(90deg, var(--stage-accent), #ffffff)',
                      }"
                    />
                  </div>
                </div>
                <div class="mt-1.5 flex items-center justify-between text-[11px] tabular-nums text-white/55">
                  <span>{{ formatTime(displayedCurrentMs) }}</span>
                  <button
                    v-if="climaxSpan"
                    type="button"
                    class="h-5.5 px-2.5 rounded-full border border-white/18 bg-white/10 hover:bg-white/20 text-white/90 text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    @click="player.jumpToClimax()"
                  >
                    <Icon :icon="iconSparkles" class="w-3 h-3" />
                    <span>{{ t('desktop.climax.jump') }} {{ formatTime(climaxSpan.startMs) }}</span>
                  </button>
                  <span>{{ formatTime(durationMs) }}</span>
                </div>
              </div>

              <!-- Transport -->
              <div class="mt-4 flex items-center justify-center gap-7">
                <button
                  type="button"
                  class="w-10 h-10 rounded-full border-0 bg-transparent hover:bg-white/12 text-white flex items-center justify-center cursor-pointer"
                  @click="player.previous()"
                >
                  <Icon :icon="iconPlayerTrackPrevFilled" class="w-6 h-6" />
                </button>
                <button
                  type="button"
                  class="w-13 h-13 rounded-full border-0 bg-white text-[#10131e] hover:scale-105 active:scale-95 flex items-center justify-center cursor-pointer shadow-xl"
                  @click="player.togglePlay()"
                >
                  <Icon :icon="player.isPlaying ? iconPlayerPauseFilled : iconPlayerPlayFilled" class="w-6 h-6" />
                </button>
                <button
                  type="button"
                  class="w-10 h-10 rounded-full border-0 bg-transparent hover:bg-white/12 text-white flex items-center justify-center cursor-pointer"
                  @click="player.next()"
                >
                  <Icon :icon="iconPlayerTrackNextFilled" class="w-6 h-6" />
                </button>
              </div>
            </div>
          </div>

          <div ref="stageLyricsColRef" class="col-span-7 h-full py-4 min-h-0">
            <KrcLyricsView
              v-if="stageContentReady"
              :active="desktop.immersiveOpen && desktop.immersiveMode === 'vinyl'"
              theme="dark"
            />
          </div>
        </div>

        <!-- Mode 3: Centered Pure Lyrics (Apple Music / Poetry Stage) -->
        <div
          v-else-if="desktop.immersiveMode === 'centered'"
          class="w-full max-w-[940px] h-full px-8 pb-6 flex flex-col"
        >
          <div class="flex items-center justify-center gap-4 mb-3 shrink-0">
            <div
              ref="stageCoverSlotRef"
              class="w-[64px] h-[64px] rounded-[16px] overflow-hidden border border-white/22 shrink-0 shadow-lg"
              :style="{
                boxShadow: '0 12px 30px rgba(0,0,0,0.44), 0 0 26px color-mix(in srgb, var(--stage-accent) 40%, transparent)',
              }"
            >
              <img v-if="displayedCoverUrl" :src="displayedCoverUrl" alt="" class="w-full h-full object-cover" />
              <div v-else class="w-full h-full flex items-center justify-center text-white/40 bg-white/10">
                <Icon :icon="iconMusic" class="w-6 h-6" />
              </div>
            </div>
            <div ref="stageMetaSlotRef" class="text-left min-w-0 max-w-[460px]">
              <div class="text-[20px] font-bold tracking-tight truncate">{{ player.currentSong?.title }}</div>
              <div class="text-[13.5px] text-white/68 mt-0.5 truncate font-medium">{{ player.currentSong?.artist }}</div>
            </div>
          </div>

          <div v-if="settings.desktopSpectrumEnabled" class="flex justify-center mb-2 shrink-0">
            <DesktopSpectrumVisualizer variant="stage" :bar-count="16" />
          </div>

          <div ref="stageLyricsColRef" class="flex-1 min-h-0">
            <KrcLyricsView
              v-if="stageContentReady"
              :active="desktop.immersiveOpen && desktop.immersiveMode === 'centered'"
              :centered="true"
              theme="dark"
            />
          </div>

          <!-- Centered Stage Floating Glass Transport Capsule -->
          <div
            class="mt-3 mx-auto w-full max-w-[540px] px-5 py-2.5 rounded-full border border-white/16 bg-white/10 backdrop-blur-2xl flex items-center gap-4 shrink-0 transition-opacity duration-500"
            :class="hudVisible ? 'opacity-100' : 'opacity-45 hover:opacity-100'"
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

        <!-- Mode 5: Solo Monologue — One centered lyric line with reflection and left-right perspective -->
        <div
          v-else-if="desktop.immersiveMode === 'solo'"
          class="dt-solo-stage relative w-full h-full min-h-0 flex items-center justify-center px-10 pb-8"
          data-stage-solo-view
        >
          <div class="dt-solo-plane">
            <Transition name="dt-solo-line" mode="out-in">
              <div
                v-if="soloLyric"
                :key="soloLyric.key"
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
                </div>
              </div>
            </Transition>
          </div>

        </div>

        <!-- Mode 6: Ink & Rouge / 粉墨登场 — gouache splashes + single lyric at deterministic random positions -->
        <div
          v-else-if="desktop.immersiveMode === 'theater'"
          class="dt-theater-stage w-full h-full min-h-0 overflow-hidden"
          data-stage-theater-view
        >
          <Transition name="dt-theater-line" mode="out-in">
            <div
              v-if="theaterLyric"
              :key="theaterLyric.key"
              class="dt-theater-lyric"
              :class="theaterLyric.sizeClass"
              :style="{
                left: `${theaterLyric.placement.xPct}%`,
                top: `${theaterLyric.placement.yPct}%`,
                '--theater-rot': `${theaterLyric.placement.rotationDeg}deg`,
                '--theater-c1': theaterLyric.colors[0],
                '--theater-c2': theaterLyric.colors[1],
                '--theater-c3': theaterLyric.colors[2],
              }"
              data-stage-theater-lyric
            >
              <div
                class="dt-theater-fade"
                :class="`is-${theaterLyric.phase}`"
                :style="{ opacity: theaterLyric.opacity }"
              >
                <div class="dt-theater-motion">
                  <div class="dt-theater-wash" aria-hidden="true">
                    <span class="dt-theater-blob blob-a" />
                    <span class="dt-theater-blob blob-b" />
                    <span class="dt-theater-blob blob-c" />
                    <span class="dt-theater-splatter splatter-a" />
                    <span class="dt-theater-splatter splatter-b" />
                    <span class="dt-theater-splatter splatter-c" />
                    <span class="dt-theater-splatter splatter-d" />
                  </div>
                  <div class="dt-theater-copy">
                    <div class="dt-theater-text">{{ theaterLyric.text }}</div>
                    <div
                      v-if="theaterLyric.translation"
                      class="dt-theater-translation"
                      data-stage-theater-translation
                    >
                      {{ theaterLyric.translation }}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </Transition>
        </div>

        <!-- Mode 4: Horizontal Subtle-3D Cover Gallery (Swipe to pick from current queue) -->
        <div
          v-else
          class="w-full h-full min-h-0"
        >
          <DesktopCoverRailStage
            :active="desktop.immersiveOpen && desktop.immersiveMode === 'covers'"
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
.dt-vinyl-disc {
  background:
    radial-gradient(circle at center, rgba(255, 255, 255, 0.08) 0%, rgba(255, 255, 255, 0.02) 32%, transparent 33%),
    repeating-radial-gradient(
      circle at center,
      #141720 0px,
      #141720 2px,
      #0c0e15 3px,
      #1a1e2a 4px
    );
  box-shadow:
    inset 0 0 28px rgba(0, 0, 0, 0.82),
    0 24px 64px rgba(0, 0, 0, 0.62);
  animation: dt-vinyl-rotate 22s linear infinite;
}

.dt-vinyl-disc.is-paused {
  animation-play-state: paused;
}

.dt-vinyl-tonearm {
  transform-origin: 73% 14%;
  transition: transform 520ms cubic-bezier(0.22, 1, 0.36, 1);
  filter: drop-shadow(0 8px 14px rgba(0, 0, 0, 0.48));
}

.dt-vinyl-tonearm.is-engaged {
  transform: rotate(0deg);
}

.dt-vinyl-tonearm.is-parked {
  transform: rotate(-28deg);
}

@keyframes dt-vinyl-rotate {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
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

.dt-solo-plane {
  width: 100%;
  display: flex;
  align-items: center;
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
  color: rgba(255, 255, 255, 0.28);
  pointer-events: none;
  user-select: none;
  transform: scaleY(-1);
  transform-origin: 50% 50%;
  filter: blur(2.2px) drop-shadow(0 2px 10px rgba(0, 0, 0, 0.35));
  -webkit-mask-image: linear-gradient(
    to top,
    rgba(0, 0, 0, 0.92) 0%,
    rgba(0, 0, 0, 0.42) 42%,
    rgba(0, 0, 0, 0) 88%
  );
  mask-image: linear-gradient(
    to top,
    rgba(0, 0, 0, 0.92) 0%,
    rgba(0, 0, 0, 0.42) 42%,
    rgba(0, 0, 0, 0) 88%
  );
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
    radial-gradient(
      ellipse at 50% 44%,
      rgba(10, 13, 20, 0.32) 0%,
      rgba(5, 7, 12, 0.76) 55%,
      #04060a 100%
    ),
    linear-gradient(180deg, rgba(5, 7, 12, 0.62) 0%, rgba(5, 7, 12, 0.86) 100%);
}

.dt-theater-stage {
  position: relative;
}

.dt-theater-lyric {
  position: absolute;
  width: fit-content;
  max-width: min(56vw, 1080px);
  transform: translate(-50%, -50%) rotate(var(--theater-rot, 0deg));
  transform-origin: 50% 50%;
}

.dt-theater-fade {
  position: relative;
  transition: opacity 900ms cubic-bezier(0.22, 1, 0.36, 1);
  will-change: opacity;
}

.dt-theater-fade.is-active {
  transition-duration: 420ms;
}

.dt-theater-fade.is-fade,
.dt-theater-fade.is-hidden {
  transition-duration: 1800ms;
  transition-timing-function: cubic-bezier(0.37, 0, 0.63, 1);
}

.dt-theater-motion {
  position: relative;
  padding: 0.55em 1.25em 0.8em;
  animation: dtTheaterBleedIn 820ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

.dt-theater-wash {
  position: absolute;
  inset: -28% -14% -36%;
  z-index: 0;
  pointer-events: none;
  filter: blur(16px);
}

.dt-theater-blob {
  position: absolute;
  display: block;
  mix-blend-mode: screen;
  animation: dtTheaterBloom 1100ms cubic-bezier(0.22, 1, 0.36, 1) both;
  will-change: transform, opacity, filter;
}

.blob-a {
  left: 2%;
  top: 2%;
  width: 74%;
  height: 94%;
  --blob-rot: -9deg;
  --blob-opacity: 0.72;
  border-radius: 46% 54% 60% 40% / 55% 42% 58% 45%;
  background: radial-gradient(ellipse at 38% 42%, var(--theater-c1) 0%, transparent 72%);
}

.blob-b {
  left: 28%;
  top: -8%;
  width: 62%;
  height: 82%;
  --blob-rot: 17deg;
  --blob-opacity: 0.62;
  border-radius: 58% 42% 48% 52% / 45% 55% 45% 55%;
  background: radial-gradient(ellipse at 52% 46%, var(--theater-c2) 0%, transparent 70%);
  animation-delay: 70ms;
}

.blob-c {
  left: -5%;
  top: 30%;
  width: 50%;
  height: 76%;
  --blob-rot: -25deg;
  --blob-opacity: 0.54;
  border-radius: 42% 58% 55% 45% / 52% 40% 60% 48%;
  background: radial-gradient(ellipse at 44% 52%, var(--theater-c3) 0%, transparent 72%);
  animation-delay: 130ms;
}

.dt-theater-splatter {
  position: absolute;
  display: block;
  border-radius: 50%;
  background: var(--theater-c1);
  opacity: 0.42;
  filter: blur(1px);
  mix-blend-mode: screen;
  animation: dtTheaterSplat 900ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

.splatter-a {
  left: 2%;
  top: 18%;
  width: 15px;
  height: 12px;
  background: var(--theater-c2);
  animation-delay: 180ms;
}

.splatter-b {
  right: 4%;
  top: 22%;
  width: 10px;
  height: 10px;
  background: var(--theater-c3);
  animation-delay: 230ms;
}

.splatter-c {
  left: 12%;
  bottom: 10%;
  width: 8px;
  height: 8px;
  background: var(--theater-c1);
  animation-delay: 280ms;
}

.splatter-d {
  right: 12%;
  bottom: 14%;
  width: 6px;
  height: 5px;
  background: var(--theater-c2);
  animation-delay: 320ms;
}

.dt-theater-copy {
  position: relative;
  z-index: 1;
  filter: drop-shadow(0 4px 16px rgba(0, 0, 0, 0.35));
}

.dt-theater-text {
  font-family: "Kaiti SC", "STKaiti", "Songti SC", "Source Han Serif SC", "New York", Georgia, serif;
  font-size: clamp(38px, 5.8vw, 96px);
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: 0.012em;
  text-align: center;
  color: rgba(255, 252, 245, 0.98);
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.dt-theater-lyric.is-long .dt-theater-text {
  font-size: clamp(30px, 4.5vw, 72px);
}

.dt-theater-lyric.is-very-long .dt-theater-text {
  font-size: clamp(24px, 3.5vw, 56px);
}

.dt-theater-translation {
  margin-top: 0.55em;
  font-family: var(--dt-font-sans, -apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", sans-serif);
  font-size: clamp(14px, 1.35vw, 20px);
  font-weight: 500;
  line-height: 1.55;
  letter-spacing: 0.04em;
  color: rgba(255, 247, 238, 0.72);
  text-align: center;
}

.dt-theater-line-enter-active {
  transition: opacity 300ms ease;
}

.dt-theater-line-enter-from {
  opacity: 0;
}

.dt-theater-line-leave-active {
  transition: opacity 260ms ease, filter 260ms ease;
}

.dt-theater-line-leave-to {
  opacity: 0;
  filter: blur(8px);
}

@keyframes dtTheaterBleedIn {
  0% {
    opacity: 0;
    filter: blur(12px);
    transform: scale(0.94);
  }
  100% {
    opacity: 1;
    filter: blur(0);
    transform: scale(1);
  }
}

@keyframes dtTheaterBloom {
  0% {
    opacity: 0;
    transform: scale(0.38) rotate(var(--blob-rot, 0deg));
    filter: blur(20px);
  }
  60% {
    opacity: calc(var(--blob-opacity, 0.68) + 0.1);
  }
  100% {
    opacity: var(--blob-opacity, 0.68);
    transform: scale(1) rotate(var(--blob-rot, 0deg));
    filter: blur(0);
  }
}

@keyframes dtTheaterSplat {
  0% {
    opacity: 0;
    transform: scale(0.2);
  }
  55% {
    opacity: 0.52;
    transform: scale(1.12);
  }
  100% {
    opacity: 0.42;
    transform: scale(1);
  }
}
</style>