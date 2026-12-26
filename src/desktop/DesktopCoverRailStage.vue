<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconMusic from '@iconify/icons-tabler/music';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconPlayerPauseFilled from '@iconify/icons-tabler/player-pause-filled';
import iconPlayerTrackPrevFilled from '@iconify/icons-tabler/player-track-prev-filled';
import iconPlayerTrackNextFilled from '@iconify/icons-tabler/player-track-next-filled';
import { usePlayerStore } from '@/stores/player';
import { useI18n } from '@/i18n';
import { echoSystem } from '@/native/echoSystem';
import { stepCriticallyDampedSpring } from '@/utils/heroMorph';
import { getActiveLyricPair } from '@/utils/lyricPair';
import {
  COVER_RAIL_PITCH_RATIO,
  applyCoverRailOverscroll,
  buildCoverRailSlotTransform,
  buildCoverRailTiltTransform,
  clampCoverRailIndex,
  coverRailIndex,
  nearestCoverRailPosition,
  computeCoverRailCardSize,
  computeCoverRailCardTransform,
  computeCoverRailSnapTarget,
  getCoverRailVisibleRange,
} from '@/utils/coverRail';

const props = defineProps<{
  active: boolean;
  hudVisible: boolean;
  lyricOffsetMs: number;
  motion: boolean;
}>();

const emit = defineEmits<{ wake: [] }>();
const motionQuery = typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const reduceMotion = ref(Boolean(motionQuery?.matches));
function syncMotion() {
  reduceMotion.value = Boolean(motionQuery?.matches);
}

const player = usePlayerStore();
const { t } = useI18n();

const FALLBACK_COLORS = ['#232b42', '#35223e', '#1d3533', '#3d232b', '#272c46', '#352d22'];

const deckRef = ref<HTMLElement | null>(null);
const scrubberRef = ref<HTMLElement | null>(null);
const cardSizePx = ref(300);
const scrubbing = ref(false);
const scrubRatio = ref(0);

// Cover rail display positions map to queue indices. In shuffle mode the rail
// follows the active shuffle cycle playback order instead of the raw playlist order.
const displayOrder = computed<number[]>(() => {
  const total = player.queue.length;
  if (!total) return [];
  const raw = player.playMode === 'shuffle' ? player.shufflePlaybackOrder : [];
  const seen = new Set<number>();
  const out: number[] = [];
  if (Array.isArray(raw) && raw.length) {
    for (const idx of raw) {
      if (!Number.isInteger(idx) || idx < 0 || idx >= total || seen.has(idx)) continue;
      seen.add(idx);
      out.push(idx);
    }
  }
  for (let i = 0; i < total; i += 1) {
    if (!seen.has(i)) out.push(i);
  }
  return out;
});
const displayPositionByQueueIndex = computed(() => {
  const map = new Map<number, number>();
  displayOrder.value.forEach((queueIndex, position) => map.set(queueIndex, position));
  return map;
});
const currentDisplayPosition = computed(() => {
  const mapped = displayPositionByQueueIndex.value.get(player.currentIndex);
  if (mapped !== undefined) return mapped;
  return clampCoverRailIndex(player.currentIndex, displayOrder.value.length);
});
const railWindowCenter = ref(Math.max(0, currentDisplayPosition.value));

let pitchPx = 300 * COVER_RAIL_PITCH_RATIO;
let inputPitchPx = pitchPx;

interface CardDomRefs {
  slot: HTMLElement;
  tilt: HTMLElement;
  shade: HTMLElement | null;
}

const cardDomByIndex = new Map<number, CardDomRefs>();

const maxIndex = computed(() => Math.max(0, displayOrder.value.length - 1));

const visibleSlots = computed(() => {
  const order = displayOrder.value;
  const total = order.length;
  if (!total) return [];
  const range = getCoverRailVisibleRange(railWindowCenter.value, total);
  const list: Array<{
    position: number;
    queueIndex: number;
    song: (typeof player.queue)[number];
    fallbackColor: string;
  }> = [];
  for (let position = range.start; position <= range.end; position += 1) {
    const queueIndex = order[coverRailIndex(position, total)];
    const song = player.queue[queueIndex];
    if (!song) continue;
    list.push({
      position,
      queueIndex,
      song,
      fallbackColor: FALLBACK_COLORS[queueIndex % FALLBACK_COLORS.length],
    });
  }
  return list;
});

const focusedIndex = computed(() => coverRailIndex(railWindowCenter.value, displayOrder.value.length));
const focusedQueueIndex = computed(() => displayOrder.value[focusedIndex.value] ?? -1);
const focusedSong = computed(() => {
  const queue = player.queue;
  const idx = focusedQueueIndex.value;
  if (idx >= 0 && idx < queue.length) return queue[idx];
  return player.currentSong;
});
const isFocusedCurrent = computed(
  () => Boolean(focusedSong.value) && focusedQueueIndex.value === player.currentIndex,
);

// The gallery can preview a different song while the transport and time
// continue to describe the track that is actually playing.
const browsing = computed(() => !isFocusedCurrent.value && Boolean(player.currentSong));
const showControls = computed(() => props.hudVisible || browsing.value || scrubbing.value);
const playLabel = computed(() => browsing.value
  ? `${t('common.play')} · ${focusedSong.value?.title}`
  : t('desktop.dock.playPause'),
);
const durationMs = computed(() =>
  Math.max(0, player.durationMs || (player.currentSong?.duration || 0) * 1000),
);
const displayedCurrentMs = computed(() => {
  if (scrubbing.value) return Math.round(scrubRatio.value * durationMs.value);
  const time = player.getInterpolatedTimeMs();
  return Math.max(0, durationMs.value ? Math.min(durationMs.value, time) : time);
});
const progressRatio = computed(() =>
  durationMs.value > 0 ? displayedCurrentMs.value / durationMs.value : 0,
);

const activeLyricPair = computed(() => {
  if (!isFocusedCurrent.value) return null;
  const lines = player.lyrics?.lines || [];
  if (!lines.length) return null;
  return getActiveLyricPair(lines, displayedCurrentMs.value + props.lyricOffsetMs);
});

function formatTime(ms: number): string {
  const s = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ---- Imperative GPU transform loop (zero per-frame Vue reactivity) ----

let focusPos = Math.max(0, currentDisplayPosition.value);
let targetIndex: number | null = null;
let velocity = 0;
let rafId = 0;
let lastRafNow = 0;
let dirty = true;
let isDragging = false;
let didDragMove = false;
let activePointerId = -1;
let dragStartX = 0;
let dragStartPos = 0;
let lastDragX = 0;
let lastDragTime = 0;
let lastHapticIndex = Math.max(0, currentDisplayPosition.value);

const BROWSE_IDLE_RETURN_MS = 2000;
let browseReturnTimer: ReturnType<typeof setTimeout> | null = null;
let browseActivityAt = 0;

let wheelActive = false;
let wheelStartPos = 0;
let wheelAccum = 0;
let wheelVelocity = 0;
let wheelLastTime = 0;
let wheelTimer: ReturnType<typeof setTimeout> | null = null;

function syncCardDomCache() {
  cardDomByIndex.clear();
  const deck = deckRef.value;
  if (!deck) return;
  const nodes = deck.querySelectorAll<HTMLElement>('[data-rail-index]');
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    const rawIdx = node.getAttribute('data-rail-index');
    const idx = rawIdx !== null ? Number(rawIdx) : NaN;
    if (!Number.isFinite(idx)) continue;
    const tilt = node.querySelector<HTMLElement>('[data-rail-tilt]');
    const shade = node.querySelector<HTMLElement>('[data-rail-shade]');
    if (!tilt) continue;
    cardDomByIndex.set(idx, { slot: node, tilt, shade });
  }
}

function applyCardTransforms() {
  const pitch = Math.max(1, pitchPx);
  cardDomByIndex.forEach((entry, idx) => {
    const transform = computeCoverRailCardTransform(idx - focusPos, pitch);
    entry.slot.style.transform = buildCoverRailSlotTransform(transform);
    entry.slot.style.opacity = transform.opacity <= 0.01 ? '0' : transform.opacity.toFixed(3);
    entry.slot.style.zIndex = String(transform.zIndex);
    entry.slot.style.pointerEvents = transform.opacity > 0.06 ? 'auto' : 'none';
    entry.tilt.style.transform = buildCoverRailTiltTransform(transform);
    if (entry.shade) {
      entry.shade.style.opacity = transform.shadeOpacity.toFixed(3);
    }
    entry.tilt.style.filter = transform.blurPx > 0 ? `blur(${transform.blurPx.toFixed(2)}px)` : 'none';
    const distance = Math.abs(transform.offset);
    entry.slot.style.setProperty('--cr-caption-opacity', String(Math.max(0, 1 - distance * 2)));
    entry.slot.classList.toggle('is-center', distance < 0.5);
    entry.slot.classList.toggle('is-left', idx < focusPos);
  });
}

function measureDeck() {
  const deck = deckRef.value;
  if (!deck) return;
  const rect = deck.getBoundingClientRect();
  const width = deck.clientWidth;
  const height = deck.clientHeight;
  if (width < 80 || height < 80) return;
  const nextSize = computeCoverRailCardSize(width, height);
  if (nextSize !== cardSizePx.value) {
    cardSizePx.value = nextSize;
  }
  // DOM pointer and wheel deltas are in viewport pixels even at 130% UI zoom.
  pitchPx = nextSize * COVER_RAIL_PITCH_RATIO;
  inputPitchPx = pitchPx * (rect.width / width);
  markDirty();
}

function markDirty() {
  dirty = true;
  ensureRaf();
}

function isBrowsingAwayFromCurrent() {
  const currentPos = nearestCoverRailPosition(currentDisplayPosition.value, focusPos, displayOrder.value.length);
  const pendingTarget = targetIndex !== null ? targetIndex : focusPos;
  return Math.abs(pendingTarget - currentPos) > 0.01 || Math.abs(focusPos - currentPos) > 0.01;
}

function clearBrowseReturnTimer() {
  if (browseReturnTimer) {
    clearTimeout(browseReturnTimer);
    browseReturnTimer = null;
  }
}

function runBrowseReturnCheck() {
  browseReturnTimer = null;
  if (!props.active || isDragging || wheelActive || scrubbing.value) return;
  const idleFor = Date.now() - browseActivityAt;
  if (idleFor < BROWSE_IDLE_RETURN_MS - 20) {
    browseReturnTimer = setTimeout(
      runBrowseReturnCheck,
      Math.max(50, BROWSE_IDLE_RETURN_MS - idleFor),
    );
    return;
  }
  if (!isBrowsingAwayFromCurrent()) return;
  returnToCurrent();
}

function scheduleBrowseReturn() {
  if (!props.active || isDragging || wheelActive || scrubbing.value) return;
  if (!isBrowsingAwayFromCurrent()) {
    clearBrowseReturnTimer();
    return;
  }
  browseActivityAt = Date.now();
  if (!browseReturnTimer) {
    browseReturnTimer = setTimeout(runBrowseReturnCheck, BROWSE_IDLE_RETURN_MS);
  }
}

function ensureRaf() {
  if (!props.active || rafId || typeof requestAnimationFrame === 'undefined') return;
  lastRafNow = performance.now();
  rafId = requestAnimationFrame(stepFrame);
}

function stopRaf() {
  if (rafId && typeof cancelAnimationFrame !== 'undefined') {
    cancelAnimationFrame(rafId);
  }
  rafId = 0;
  lastRafNow = 0;
  targetIndex = null;
  velocity = 0;
}

function stepFrame(now: number) {
  rafId = 0;
  if (!props.active) return;
  const dt =
    lastRafNow > 0 ? Math.min(0.05, Math.max(0.001, (now - lastRafNow) / 1000)) : 1 / 120;
  lastRafNow = now;
  let needMore = false;

  if (targetIndex !== null && !isDragging && !wheelActive) {
    const step = stepCriticallyDampedSpring(
      focusPos,
      targetIndex,
      velocity,
      dt,
      13.5,
      0.004,
      0.04,
    );
    focusPos = step.position;
    velocity = step.velocity;
    syncDetent();
    dirty = true;
    if (step.settled) {
      focusPos = targetIndex;
      syncDetent();
      targetIndex = null;
      velocity = 0;
    } else {
      needMore = true;
    }
  }

  if (dirty) {
    applyCardTransforms();
    dirty = false;
  }
  if (needMore) {
    rafId = requestAnimationFrame(stepFrame);
  }
}

function syncDetent() {
  const total = displayOrder.value.length;
  if (!total) return;
  const rounded = computeCoverRailSnapTarget(focusPos, 0, maxIndex.value);
  if (rounded !== railWindowCenter.value) {
    railWindowCenter.value = rounded;
  }
  if (rounded !== lastHapticIndex) {
    lastHapticIndex = rounded;
    echoSystem.haptic('selection');
  }
}

function commitPlayback(position: number) {
  const total = displayOrder.value.length;
  if (!total) return;
  const queueIndex = displayOrder.value[coverRailIndex(position, total)];
  if (queueIndex === undefined || queueIndex === player.currentIndex) return;
  echoSystem.haptic('medium');
  void player.playQueueIndex(queueIndex, { autoPlay: true, manualCrossfade: true });
}

function springToIndex(
  rawIndex: number,
  initialVelocity = 0,
  options: { commit?: boolean } = {},
) {
  const total = displayOrder.value.length;
  if (!total) return;
  // Input positions already include their direction across the queue boundary.
  const target = computeCoverRailSnapTarget(rawIndex, 0, maxIndex.value);
  if (!props.motion || reduceMotion.value) {
    snapToIndexImmediate(target);
    if (options.commit) commitPlayback(target);
    return;
  }
  targetIndex = target;
  velocity = Math.max(-16, Math.min(16, Number(initialVelocity) || 0));
  if (options.commit) {
    commitPlayback(target);
  }
  ensureRaf();
}

function snapToIndexImmediate(rawIndex: number) {
  stopRaf();
  cancelWheel();
  const total = displayOrder.value.length;
  focusPos = coverRailIndex(rawIndex, total);
  railWindowCenter.value = focusPos;
  lastHapticIndex = railWindowCenter.value;
  dirty = true;
  void nextTick(() => {
    syncCardDomCache();
    applyCardTransforms();
  });
}

// ---- Pointer drag / swipe + click selection ----

function cancelWheel() {
  if (wheelTimer) {
    clearTimeout(wheelTimer);
    wheelTimer = null;
  }
  wheelActive = false;
  wheelAccum = 0;
  wheelVelocity = 0;
}

function onPointerDown(e: PointerEvent) {
  if (!props.active || !player.queue.length) return;
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  e.preventDefault();
  e.stopPropagation();
  emit('wake');
  cancelWheel();
  clearBrowseReturnTimer();
  targetIndex = null;
  velocity = 0;
  activePointerId = e.pointerId;
  isDragging = true;
  didDragMove = false;
  dragStartX = e.clientX;
  dragStartPos = focusPos;
  lastDragX = e.clientX;
  lastDragTime = performance.now();
  try {
    deckRef.value?.setPointerCapture?.(e.pointerId);
  } catch {
    // ignore synthetic pointer capture failures
  }
  deckRef.value?.classList.add('is-dragging');
}

function onPointerMove(e: PointerEvent) {
  if (!isDragging || e.pointerId !== activePointerId) {
    if (!isDragging && (browseReturnTimer || isBrowsingAwayFromCurrent())) {
      scheduleBrowseReturn();
    }
    return;
  }
  const dx = e.clientX - dragStartX;
  if (Math.abs(dx) > 6) didDragMove = true;
  const stepPx = Math.max(84, inputPitchPx);
  const raw = dragStartPos - dx / stepPx;
  focusPos = applyCoverRailOverscroll(raw, maxIndex.value);

  const now = performance.now();
  const dtMs = Math.max(4, now - lastDragTime);
  velocity = (-(e.clientX - lastDragX) / stepPx / dtMs) * 1000;
  lastDragX = e.clientX;
  lastDragTime = now;
  syncDetent();
  markDirty();
}

function hitTestCardIndex(clientX: number, clientY: number): number | null {
  if (typeof document === 'undefined') return null;
  const hitEl = document.elementFromPoint(clientX, clientY);
  const cardEl = hitEl?.closest?.('[data-rail-index]') as HTMLElement | null;
  const raw = cardEl?.getAttribute('data-rail-index');
  if (raw === null || raw === undefined) return null;
  const idx = Number(raw);
  return Number.isFinite(idx) ? idx : null;
}

function handleCardClick(position: number) {
  clearBrowseReturnTimer();
  const total = displayOrder.value.length;
  if (!total) return;
  cancelWheel();
  if (position === railWindowCenter.value && isFocusedCurrent.value) {
    void player.togglePlay();
    springToIndex(position, 0, { commit: false });
    return;
  }
  springToIndex(position, 0, { commit: true });
}

function finishPointer(e: PointerEvent, cancelled: boolean) {
  if (e.pointerId !== activePointerId) return;
  isDragging = false;
  activePointerId = -1;
  try {
    deckRef.value?.releasePointerCapture?.(e.pointerId);
  } catch {
    // ignore
  }
  deckRef.value?.classList.remove('is-dragging');
  if (didDragMove) {
    const projected = computeCoverRailSnapTarget(focusPos, velocity, maxIndex.value);
    springToIndex(projected, Math.max(-16, Math.min(16, velocity * 0.55)), { commit: false });
    scheduleBrowseReturn();
    return;
  }
  if (!cancelled) {
    const idx = hitTestCardIndex(e.clientX, e.clientY);
    if (idx !== null) {
      handleCardClick(idx);
      return;
    }
  }
  springToIndex(railWindowCenter.value, 0, { commit: false });
  scheduleBrowseReturn();
}

function onPointerUp(e: PointerEvent) {
  finishPointer(e, false);
}

function onPointerCancel(e: PointerEvent) {
  finishPointer(e, true);
}

// ---- Trackpad horizontal wheel / mouse wheel fallback ----

function finalizeWheel() {
  wheelTimer = null;
  if (!wheelActive) return;
  wheelActive = false;
  const releaseVelocity = wheelVelocity;
  const projected = computeCoverRailSnapTarget(focusPos, releaseVelocity, maxIndex.value);
  wheelAccum = 0;
  wheelVelocity = 0;
  springToIndex(
    projected,
    Math.max(-16, Math.min(16, releaseVelocity * 0.45)),
    { commit: false },
  );
  scheduleBrowseReturn();
}

function onWheel(e: WheelEvent) {
  if (!props.active || !player.queue.length) return;
  emit('wake');
  const rawDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  const unitScale = e.deltaMode === 1 ? 22 : e.deltaMode === 2 ? 220 : 1;
  const delta = rawDelta * unitScale;
  if (Math.abs(delta) < 1) return;
  e.preventDefault();
  clearBrowseReturnTimer();
  targetIndex = null;
  velocity = 0;

  if (!wheelActive) {
    wheelActive = true;
    wheelStartPos = focusPos;
    wheelAccum = 0;
    wheelLastTime = performance.now();
  }

  const stepPx = Math.max(84, inputPitchPx) * 0.95;
  wheelAccum += delta;
  const nextPosition = applyCoverRailOverscroll(
    wheelStartPos + wheelAccum / stepPx,
    maxIndex.value,
  );
  const now = performance.now();
  const dtMs = Math.max(4, now - wheelLastTime);
  wheelVelocity = (nextPosition - focusPos) / (dtMs / 1000);
  focusPos = nextPosition;
  wheelLastTime = now;
  syncDetent();
  markDirty();

  if (wheelTimer) clearTimeout(wheelTimer);
  wheelTimer = setTimeout(finalizeWheel, 140);
}

// ---- Keyboard ← / → ----

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  const tag = String(el.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
}

function onKeyDown(e: KeyboardEvent) {
  if (!props.active || !player.queue.length) return;
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
  if (isEditableTarget(e.target)) return;
  if (e.key === 'Enter' && browsing.value && !(e.target as HTMLElement)?.closest?.('button, [role="slider"]')) {
    e.preventDefault();
    emit('wake');
    onPrimaryPlay();
    return;
  }
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if ((e.target as HTMLElement)?.closest?.('[role="slider"]')) return;
  emit('wake');
  e.preventDefault();
  e.stopImmediatePropagation();
  cancelWheel();
  const base = targetIndex ?? railWindowCenter.value;
  const next = computeCoverRailSnapTarget(base + (e.key === 'ArrowRight' ? 1 : -1), 0, maxIndex.value);
  clearBrowseReturnTimer();
  if (next === base) echoSystem.haptic('light');
  springToIndex(next, 0, { commit: false });
  scheduleBrowseReturn();
}

// ---- Progress scrubbing (playing track) ----

function ratioFromPointer(clientX: number): number {
  const el = scrubberRef.value;
  if (!el) return 0;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0) return 0;
  return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
}

function onScrubDown(e: PointerEvent) {
  if (durationMs.value <= 0) return;
  e.stopPropagation();
  emit('wake');
  clearBrowseReturnTimer();
  scrubbing.value = true;
  scrubRatio.value = ratioFromPointer(e.clientX);
  try {
    (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
  } catch {
    // ignore
  }
}

function onScrubMove(e: PointerEvent) {
  if (!scrubbing.value) return;
  scrubRatio.value = ratioFromPointer(e.clientX);
}

function onScrubUp(e: PointerEvent) {
  if (!scrubbing.value) return;
  const finalRatio = ratioFromPointer(e.clientX);
  scrubbing.value = false;
  scheduleBrowseReturn();
  if (durationMs.value > 0) {
    void player.seek(Math.round(finalRatio * durationMs.value));
  }
}

function seekBy(seconds: number) {
  emit('wake');
  scheduleBrowseReturn();
  if (!durationMs.value) return;
  const target = Math.min(durationMs.value, Math.max(0, displayedCurrentMs.value + seconds * 1000));
  void player.seek(Math.round(target));
}

function onScrubCancel() {
  scrubbing.value = false;
  scheduleBrowseReturn();
}

// ---- Transport actions ----

function returnToCurrent() {
  clearBrowseReturnTimer();
  cancelWheel();
  const nearest = nearestCoverRailPosition(currentDisplayPosition.value, focusPos, displayOrder.value.length);
  springToIndex(nearest, 0, { commit: false });
}

function onPrimaryPlay() {
  handleCardClick(railWindowCenter.value);
}

function onPreviousTrack() {
  if (!player.queue.length) return;
  void player.previous(true);
}

function onNextTrack() {
  if (!player.queue.length) return;
  void player.next();
}

// ---- Lifecycle & external state sync ----

watch(
  [currentDisplayPosition, () => displayOrder.value.length],
  ([target, total], [, previousTotal]) => {
    clearBrowseReturnTimer();
    scrubbing.value = false;
    if (total !== previousTotal || !props.active) {
      snapToIndexImmediate(target);
      return;
    }
    if (isDragging) return;
    if (targetIndex !== null && coverRailIndex(targetIndex, total) === target) return;
    returnToCurrent();
  },
);

watch(
  visibleSlots,
  () => {
    void nextTick(() => {
      syncCardDomCache();
      if (props.active) applyCardTransforms();
    });
  },
);

watch(
  () => props.active,
  (isActive) => {
    cancelWheel();
    clearBrowseReturnTimer();
    stopRaf();
    isDragging = false;
    activePointerId = -1;
    deckRef.value?.classList.remove('is-dragging');
    if (isActive) {
      const total = displayOrder.value.length;
      focusPos = total ? clampCoverRailIndex(currentDisplayPosition.value, total) : 0;
      railWindowCenter.value = focusPos;
      lastHapticIndex = focusPos;
      dirty = true;
      void nextTick(() => {
        measureDeck();
        syncCardDomCache();
        applyCardTransforms();
      });
    }
  },
  { immediate: true },
);

let resizeObs: ResizeObserver | null = null;

onMounted(() => {
  motionQuery?.addEventListener('change', syncMotion);
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyDown, true);
  }
  measureDeck();
  void nextTick(() => {
    syncCardDomCache();
    applyCardTransforms();
  });
  if (typeof ResizeObserver !== 'undefined' && deckRef.value) {
    resizeObs = new ResizeObserver(() => measureDeck());
    resizeObs.observe(deckRef.value);
  }
});

onUnmounted(() => {
  motionQuery?.removeEventListener('change', syncMotion);
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onKeyDown, true);
  }
  stopRaf();
  cancelWheel();
  clearBrowseReturnTimer();
  resizeObs?.disconnect();
  resizeObs = null;
  cardDomByIndex.clear();
  scrubbing.value = false;
});
</script>

<template>
  <div
    class="cr-root"
    :class="{ 'is-idle': !showControls, 'no-motion': !motion || reduceMotion }"
    :style="{ '--cr-card-size': cardSizePx + 'px' }"
    data-desktop-cover-rail-stage
    @focusin="emit('wake')"
  >
    <div class="cr-deck-wrap">
      <div
        ref="deckRef"
        class="cr-deck"
        data-cover-rail-deck
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerCancel"
        @wheel.prevent="onWheel"
      >
        <div
          v-for="slot in visibleSlots"
          :key="slot.position"
          :data-rail-index="slot.position"
          :data-rail-queue-index="slot.queueIndex"
          class="cr-slot"
        >
          <div
            class="cr-card"
            data-rail-tilt
            :style="{ backgroundColor: slot.fallbackColor }"
          >
            <img
              v-if="slot.song.coverUrl"
              :src="slot.song.coverUrl"
              :alt="slot.song.title"
              decoding="async"
              referrerpolicy="no-referrer"
              draggable="false"
              :key="slot.song.coverUrl"
              class="cr-cover"
              @error="($event.target as HTMLImageElement).hidden = true"
            />
            <div class="cr-fallback">
              <Icon :icon="iconMusic" class="w-14 h-14 text-white/35" />
            </div>
            <div class="cr-shade" data-rail-shade />
            <Transition name="cr-caption">
              <div
                v-if="slot.queueIndex === player.currentIndex && activeLyricPair"
                class="cr-cover-lyrics"
                data-cover-rail-lyrics
              >
                <Transition name="cr-line" :css="!scrubbing">
                  <div :key="activeLyricPair.index" class="cr-verse">
                    <div class="cr-cover-lyric-current" data-cover-rail-lyric-current>
                      {{ activeLyricPair.current }}
                    </div>
                    <div
                      v-if="activeLyricPair.next"
                      class="cr-cover-lyric-next"
                      data-cover-rail-lyric-next
                    >
                      {{ activeLyricPair.next }}
                    </div>
                  </div>
                </Transition>
              </div>
            </Transition>
            <div class="cr-card-rim" />
          </div>

          <span
            v-if="browsing && slot.queueIndex === player.currentIndex"
            class="cr-playing-pill"
            :class="{ 'is-paused': !player.isPlaying }"
            aria-hidden="true"
          >
            <span class="cr-eq-bar cr-eq-1" />
            <span class="cr-eq-bar cr-eq-2" />
            <span class="cr-eq-bar cr-eq-3" />
          </span>
        </div>
      </div>
      <div v-if="focusedSong" class="cr-meta" data-cover-rail-meta>
        <div class="cr-title truncate" :title="focusedSong.title">{{ focusedSong.title }}</div>
        <div class="cr-byline">
          <span v-if="browsing" class="cr-position tabular-nums">
            {{ focusedIndex + 1 }} / {{ player.queue.length }}
          </span>
          <span class="truncate">
            {{ focusedSong.artist }}<span v-if="focusedSong.album" class="opacity-75"> · {{ focusedSong.album }}</span>
          </span>
        </div>
      </div>
    </div>

    <div v-if="focusedSong" class="cr-bottom">
      <button
        v-if="browsing"
        type="button"
        class="cr-return"
        :title="t('desktop.stage.returnToTrack')"
        @click="returnToCurrent"
      >
        <Icon :icon="iconMusic" class="w-3.5 h-3.5 shrink-0" />
        <span class="truncate">{{ t('desktop.stage.returnToTrack') }} · {{ player.currentSong?.title }}</span>
      </button>
      <div class="cr-scrubber-row">
        <span class="cr-time tabular-nums">{{ formatTime(displayedCurrentMs) }}</span>
        <div
          ref="scrubberRef"
          class="cr-scrubber"
          role="slider"
          tabindex="0"
          :aria-label="t('desktop.stage.trackProgress')"
          :aria-valuemin="0"
          :aria-valuemax="durationMs"
          :aria-valuenow="displayedCurrentMs"
          :aria-valuetext="formatTime(displayedCurrentMs)"
          @keydown.left.stop.prevent="seekBy(-5)"
          @keydown.right.stop.prevent="seekBy(5)"
          @pointerdown="onScrubDown"
          @pointermove="onScrubMove"
          @pointerup="onScrubUp"
          @pointercancel="onScrubCancel"
        >
          <div class="cr-track">
            <div
              class="cr-fill"
              :style="{ transform: 'scaleX(' + progressRatio + ')' }"
            />
          </div>
        </div>
        <span class="cr-time tabular-nums">{{ formatTime(durationMs) }}</span>
      </div>

      <div class="cr-controls">
        <button
          type="button"
          class="cr-transport-btn"
          :title="t('desktop.dock.prev')"
          :aria-label="t('desktop.dock.prev')"
          @click="onPreviousTrack"
        >
          <Icon :icon="iconPlayerTrackPrevFilled" class="w-6 h-6" />
        </button>
        <button
          type="button"
          class="cr-play-btn"
          :title="playLabel"
          :aria-label="playLabel"
          @click="onPrimaryPlay"
        >
          <Icon
            :icon="isFocusedCurrent && player.isPlaying ? iconPlayerPauseFilled : iconPlayerPlayFilled"
            class="w-6 h-6"
          />
        </button>
        <button
          type="button"
          class="cr-transport-btn"
          :title="t('desktop.dock.next')"
          :aria-label="t('desktop.dock.next')"
          @click="onNextTrack"
        >
          <Icon :icon="iconPlayerTrackNextFilled" class="w-6 h-6" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.cr-root {
  width: 100%;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  container: gallery / size;
  padding-inline: clamp(16px, 2.25vw, 44px);
  user-select: none;
  color: white;
}

.cr-deck-wrap {
  --meta-height: 80px;
  position: relative;
  flex: 1;
  min-height: 0;
  transition: transform 560ms cubic-bezier(0.22, 1, 0.36, 1);
}

.cr-deck {
  position: absolute;
  inset: 0 0 var(--meta-height);
  touch-action: none;
  cursor: grab;
  isolation: isolate;
}

/* A coloured pool of light behind the record. The mask softens the
   reflection without drawing a second copy of the artwork. */
.cr-deck::before,
.cr-deck::after {
  content: "";
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  pointer-events: none;
  width: calc(2.3 * var(--cr-card-size));
  height: calc(1.8 * var(--cr-card-size));
  background-color: var(--stage-accent, #97aaff);
  transition: background-color 1.2s ease;
  opacity: 0.32;
  -webkit-mask-image: radial-gradient(ellipse, black 12%, transparent 70%);
  mask-image: radial-gradient(ellipse, black 12%, transparent 70%);
}

.cr-deck::after {
  top: calc(50% + var(--cr-card-size) * 0.51);
  width: calc(var(--cr-card-size) * 1.65);
  height: calc(var(--cr-card-size) * 0.22);
  opacity: 0.38;
}

.cr-slot {
  position: absolute;
  top: 50%;
  left: 50%;
  width: var(--cr-card-size);
  height: var(--cr-card-size);
  margin: calc(-0.5 * var(--cr-card-size)) 0 0 calc(-0.5 * var(--cr-card-size));
  will-change: transform, opacity;
  cursor: pointer;
  opacity: 0;
}

.cr-deck.is-dragging,
.cr-deck.is-dragging .cr-slot {
  cursor: grabbing;
}

.cr-card {
  position: relative;
  width: 100%;
  height: 100%;
  border-radius: clamp(14px, calc(var(--cr-card-size) * 0.05), 20px);
  overflow: hidden;
  box-shadow: 0 10px 24px #02041240, 0 2px 7px #0002;
  transition: box-shadow 300ms ease;
  backface-visibility: hidden;
  isolation: isolate;
}

.cr-slot.is-center .cr-card {
  box-shadow: 0 22px 48px #03031055, 0 4px 12px #0002;
}

.cr-cover,
.cr-fallback,
.cr-shade,
.cr-card-rim,
.cr-cover-lyrics,
.cr-verse {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.cr-cover {
  width: 100%;
  height: 100%;
  object-fit: cover;
  -webkit-user-drag: none;
}

.cr-fallback {
  display: grid;
  place-items: center;
  z-index: -1;
}

.cr-shade {
  background: linear-gradient(155deg, rgba(9, 10, 19, 0.24), rgba(5, 6, 14, 0.58));
  opacity: 0;
}

.cr-card-rim {
  border-radius: inherit;
  box-shadow: inset 0 1px 0 #ffffff29, inset 0 0 0 1px #ffffff14;
  z-index: 2;
}

/* Keep the outer artwork clear. The contrast layer stays still as lines move. */
.cr-cover-lyrics {
  z-index: 1;
  opacity: var(--cr-caption-opacity, 1);
  background: radial-gradient(ellipse 76% 50% at 50% 50%, #05050c70, #08081048 52%, transparent 100%);
}

.cr-verse {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: calc(var(--cr-card-size) * 0.034);
  padding: 0 6%;
  text-align: center;
  text-wrap: balance;
  text-shadow: 0 1px 3px #0009, 0 2px 14px #0008;
}

.cr-cover-lyric-current,
.cr-cover-lyric-next {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.cr-cover-lyric-current {
  font-size: clamp(16px, calc(var(--cr-card-size) * 0.075), 36px);
  font-weight: 650;
  letter-spacing: -0.012em;
  line-height: 1.28;
  -webkit-line-clamp: 3;
}

.cr-cover-lyric-next {
  color: rgba(255, 255, 255, 0.78);
  font-size: clamp(12px, calc(var(--cr-card-size) * 0.048), 22px);
  font-weight: 500;
  line-height: 1.4;
  -webkit-line-clamp: 2;
}

.cr-caption-enter-active,
.cr-caption-leave-active {
  transition: opacity 200ms ease;
}

.cr-line-enter-active {
  transition: opacity 220ms ease 60ms, transform 320ms cubic-bezier(0.22, 1, 0.36, 1);
}

.cr-line-leave-active {
  transition: opacity 130ms ease, transform 160ms ease;
}

.cr-caption-enter-from,
.cr-caption-leave-to,
.cr-line-enter-from,
.cr-line-leave-to {
  opacity: 0;
}

.cr-line-enter-from { transform: translateY(12px); }
.cr-line-leave-to { transform: translateY(-8px); }

.cr-playing-pill {
  position: absolute;
  top: 7%;
  right: 7%;
  height: 24px;
  padding-inline: 8px;
  border-radius: 999px;
  background: rgba(8, 10, 18, 0.62);
  display: inline-flex;
  align-items: center;
  gap: 2px;
  pointer-events: none;
}

.cr-slot.is-left .cr-playing-pill {
  right: auto;
  left: 7%;
}

.cr-eq-bar {
  width: 2.5px;
  border-radius: 2px;
  background: white;
  transform-origin: 50% 100%;
  animation: cr-eq-bounce 0.86s ease-in-out infinite;
}

.cr-eq-1 { height: 8px; animation-delay: -0.18s; }
.cr-eq-2 { height: 12px; animation-delay: -0.42s; }
.cr-eq-3 { height: 6px; animation-delay: -0.66s; }
.cr-playing-pill.is-paused .cr-eq-bar { animation-play-state: paused; }

@keyframes cr-eq-bounce {
  50% { transform: scaleY(0.35); }
}

.cr-meta {
  position: absolute;
  top: calc((100% - var(--meta-height) + var(--cr-card-size)) / 2 + clamp(20px, 4cqh, 44px));
  left: 50%;
  transform: translateX(-50%);
  width: min(780px, 92%);
  text-align: center;
  text-shadow: 0 2px 18px #0004;
}

.cr-title {
  font-size: clamp(20px, 2cqw, 30px);
  font-weight: 650;
  line-height: 1.3;
  letter-spacing: -0.02em;
}

.cr-byline {
  margin-top: 5px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: clamp(13px, 1.15cqw, 17px);
  font-weight: 500;
  color: rgba(255, 255, 255, 0.74);
}

.cr-position {
  flex-shrink: 0;
  padding-right: 10px;
  border-right: 1px solid #ffffff38;
  font-size: 0.85em;
}

.cr-bottom {
  position: relative;
  width: min(620px, 86%);
  margin: 0 auto clamp(16px, 4cqh, 40px);
  flex-shrink: 0;
  transition: opacity 340ms ease;
}

.cr-return {
  position: absolute;
  bottom: calc(100% + 4px);
  left: 50%;
  transform: translateX(-50%);
  display: inline-flex;
  justify-content: center;
  align-items: center;
  gap: 5px;
  max-width: 95%;
  padding: 4px 8px;
  color: #ffffffbd;
  font-size: 12px;
  cursor: pointer;
}

.cr-return:hover { color: white; }

.cr-scrubber-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.cr-time {
  font-size: 11px;
  color: #ffffffb5;
  flex-shrink: 0;
}

.cr-scrubber {
  flex: 1;
  height: 22px;
  display: flex;
  align-items: center;
  cursor: pointer;
  touch-action: none;
}

.cr-track {
  width: 100%;
  height: 4px;
  border-radius: 999px;
  background: #ffffff36;
  overflow: hidden;
  transition: height 160ms ease;
}

.cr-scrubber:is(:hover, :focus-visible) .cr-track { height: 6px; }

.cr-fill {
  height: 100%;
  background: #ffffffe0;
  transform-origin: left;
}

.cr-controls {
  margin-top: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 28px;
}

.cr-transport-btn,
.cr-play-btn {
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: white;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 160ms ease, transform 160ms ease;
}

.cr-transport-btn:hover { background: #ffffff20; }

.cr-play-btn {
  width: 50px;
  height: 50px;
  background: white;
  color: #10131e;
  box-shadow: 0 6px 20px #0003;
}

.cr-play-btn:hover { transform: scale(1.05); }
.cr-controls button:active { transform: scale(0.94); }

.cr-root.is-idle:not(:has(:focus-visible)) .cr-bottom {
  opacity: 0;
  pointer-events: none;
}

.cr-root.is-idle:not(:has(:focus-visible)) .cr-deck-wrap {
  transform: translateY(min(4cqh, 38px));
}

@container gallery (max-height: 535px) {
  .cr-deck-wrap { --meta-height: 68px; }
  .cr-meta { top: calc((100% - var(--meta-height) + var(--cr-card-size)) / 2 + 14px); }
  .cr-bottom { margin-bottom: 12px; }
  .cr-controls { margin-top: 5px; }
  .cr-play-btn { width: 44px; height: 44px; }
}

.cr-root.no-motion *,
.cr-root.no-motion .cr-deck::before,
.cr-root.no-motion .cr-deck::after {
  animation: none;
  transition: none;
}
</style>
