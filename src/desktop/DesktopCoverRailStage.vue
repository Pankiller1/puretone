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
  computeCoverRailCardSize,
  computeCoverRailCardTransform,
  computeCoverRailSnapTarget,
  getCoverRailVisibleRange,
} from '@/utils/coverRail';

const props = defineProps<{
  active: boolean;
}>();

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
    const queueIndex = order[position];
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

const focusedIndex = computed(() => clampCoverRailIndex(railWindowCenter.value, displayOrder.value.length));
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

const durationMs = computed(() => {
  const songDuration = Math.max(0, Number(focusedSong.value?.duration || 0) * 1000);
  if (isFocusedCurrent.value) {
    return Math.max(0, Number(player.durationMs) || songDuration);
  }
  return songDuration;
});

const displayedCurrentMs = computed(() => {
  if (scrubbing.value && isFocusedCurrent.value) {
    return Math.round(scrubRatio.value * durationMs.value);
  }
  if (!isFocusedCurrent.value) return 0;
  // Touch reactive timeline so this recomputes as playback progresses.
  void player.currentTimeMs;
  const interp = player.getInterpolatedTimeMs();
  return Math.max(0, Math.min(durationMs.value, interp));
});

const progressRatio = computed(() => {
  if (scrubbing.value && isFocusedCurrent.value) return scrubRatio.value;
  if (!isFocusedCurrent.value || durationMs.value <= 0) return 0;
  return Math.max(0, Math.min(1, displayedCurrentMs.value / durationMs.value));
});

const activeLyricPair = computed(() => {
  if (!isFocusedCurrent.value) return null;
  const lines = player.lyrics?.lines || [];
  if (!lines.length) return null;
  const positionMs =
    scrubbing.value && isFocusedCurrent.value
      ? Math.round(scrubRatio.value * durationMs.value)
      : displayedCurrentMs.value;
  return getActiveLyricPair(lines, positionMs);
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

const BROWSE_IDLE_RETURN_MS = 3000;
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
    entry.slot.classList.toggle('is-center', Math.abs(idx - focusPos) < 0.5);
    entry.slot.classList.toggle('is-playing-card', idx === currentDisplayPosition.value);
  });
}

function measureDeck() {
  const deck = deckRef.value;
  if (!deck) return;
  const rect = deck.getBoundingClientRect();
  const width = Math.round(rect.width || deck.clientWidth);
  const height = Math.round(rect.height || deck.clientHeight);
  if (width < 80 || height < 80) return;
  const nextSize = computeCoverRailCardSize(width, height);
  if (nextSize !== cardSizePx.value) {
    cardSizePx.value = nextSize;
  }
  pitchPx = nextSize * COVER_RAIL_PITCH_RATIO;
  markDirty();
}

function markDirty() {
  dirty = true;
  ensureRaf();
}

function isBrowsingAwayFromCurrent() {
  const currentPos = currentDisplayPosition.value;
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
  if (!props.active || isDragging || wheelActive) return;
  const idleFor = Date.now() - browseActivityAt;
  if (idleFor < BROWSE_IDLE_RETURN_MS - 20) {
    browseReturnTimer = setTimeout(
      runBrowseReturnCheck,
      Math.max(50, BROWSE_IDLE_RETURN_MS - idleFor),
    );
    return;
  }
  if (!isBrowsingAwayFromCurrent()) return;
  springToIndex(currentDisplayPosition.value, 0, { commit: false });
}

function scheduleBrowseReturn() {
  if (!props.active || isDragging || wheelActive) return;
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
  const rounded = clampCoverRailIndex(focusPos, total);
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
  if (position < 0 || position >= total) return;
  const queueIndex = displayOrder.value[position];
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
  const target = clampCoverRailIndex(rawIndex, total);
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
  focusPos = clampCoverRailIndex(rawIndex, total);
  railWindowCenter.value = clampCoverRailIndex(focusPos, total);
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
  const stepPx = Math.max(84, pitchPx);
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
  const center = clampCoverRailIndex(focusPos, total);
  if (position !== center) {
    echoSystem.haptic('selection');
    springToIndex(position, 0, { commit: true });
    return;
  }
  if (displayOrder.value[position] === player.currentIndex) {
    void player.togglePlay();
    return;
  }
  commitPlayback(position);
  springToIndex(position, 0, { commit: false });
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

  const stepPx = Math.max(84, pitchPx) * 0.95;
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
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const total = displayOrder.value.length;
  const base = targetIndex !== null ? targetIndex : clampCoverRailIndex(focusPos, total);
  const next = clampCoverRailIndex(base + (e.key === 'ArrowRight' ? 1 : -1), total);
  clearBrowseReturnTimer();
  if (next === base) {
    if (Math.abs(focusPos - next) > 0.001) {
      springToIndex(next, 0, { commit: false });
      scheduleBrowseReturn();
    }
    echoSystem.haptic('light');
    return;
  }
  springToIndex(next, 0, { commit: false });
  scheduleBrowseReturn();
}

// ---- Progress scrubbing (focused/current track) ----

function ratioFromPointer(clientX: number): number {
  const el = scrubberRef.value;
  if (!el) return 0;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0) return 0;
  return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
}

function onScrubDown(e: PointerEvent) {
  if (!isFocusedCurrent.value || durationMs.value <= 0) return;
  e.stopPropagation();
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
  if (durationMs.value > 0) {
    void player.seek(Math.round(finalRatio * durationMs.value));
  }
}

function onScrubCancel() {
  scrubbing.value = false;
}

// ---- Transport actions ----

function onPrimaryPlay() {
  clearBrowseReturnTimer();
  const total = displayOrder.value.length;
  if (!total) return;
  if (isFocusedCurrent.value) {
    void player.togglePlay();
    return;
  }
  const position = clampCoverRailIndex(focusedIndex.value, total);
  const queueIndex = displayOrder.value[position];
  if (queueIndex === undefined) return;
  echoSystem.haptic('medium');
  void player.playQueueIndex(queueIndex, { autoPlay: true, manualCrossfade: true });
  springToIndex(position, 0, { commit: false });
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
  [() => player.currentIndex, () => displayOrder.value.join(',')],
  ([nextIdx]) => {
    clearBrowseReturnTimer();
    if (nextIdx < 0 || !displayOrder.value.length) return;
    const target = currentDisplayPosition.value;
    if (!props.active) {
      snapToIndexImmediate(target);
      return;
    }
    if (isDragging) return;
    if (targetIndex !== null && targetIndex === target) return;
    springToIndex(target, 0, { commit: false });
  },
);

watch(
  () => player.queue.length,
  (len) => {
    if (!len) {
      stopRaf();
      cancelWheel();
      focusPos = 0;
      targetIndex = null;
      velocity = 0;
      railWindowCenter.value = 0;
      dirty = true;
      void nextTick(() => {
        syncCardDomCache();
        applyCardTransforms();
      });
      return;
    }
    const safeMax = maxIndex.value;
    focusPos = Math.max(0, Math.min(safeMax, focusPos));
    if (targetIndex !== null) targetIndex = Math.max(0, Math.min(safeMax, targetIndex));
    railWindowCenter.value = clampCoverRailIndex(railWindowCenter.value, len);
    lastHapticIndex = Math.min(lastHapticIndex, safeMax);
    void nextTick(() => {
      syncCardDomCache();
      if (props.active) applyCardTransforms();
    });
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
  <div class="cr-root" data-desktop-cover-rail-stage>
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
          :style="{
            '--cr-card-size': `${cardSizePx}px`,
            width: `${cardSizePx}px`,
            height: `${cardSizePx}px`,
            marginLeft: `${-cardSizePx * 0.5}px`,
            marginTop: `${-cardSizePx * 0.5}px`,
          }"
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
              class="cr-cover"
            />
            <div v-else class="cr-fallback">
              <Icon :icon="iconMusic" class="w-14 h-14 text-white/35" />
            </div>
            <div class="cr-shade" data-rail-shade />
            <div
              v-if="slot.queueIndex === player.currentIndex && activeLyricPair"
              class="cr-cover-lyrics"
              data-cover-rail-lyrics
            >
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
            <div class="cr-card-rim" />
          </div>

          <span
            v-if="slot.queueIndex === player.currentIndex"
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
    </div>

    <div v-if="focusedSong" class="cr-bottom" data-cover-rail-meta>
      <div class="cr-title-row">
        <div class="text-[21px] sm:text-[23px] font-bold tracking-tight text-white truncate leading-snug">
          {{ focusedSong.title }}
        </div>
        <span class="cr-index-pill tabular-nums">
          {{ focusedIndex + 1 }} / {{ player.queue.length }}
        </span>
      </div>
      <div class="mt-1 text-[13.5px] text-white/68 truncate font-medium">
        {{ focusedSong.artist }}
        <span v-if="focusedSong.album" class="opacity-70"> · {{ focusedSong.album }}</span>
      </div>

      <div class="cr-scrubber-row">
        <span class="cr-time tabular-nums">{{ formatTime(displayedCurrentMs) }}</span>
        <div
          ref="scrubberRef"
          class="cr-scrubber"
          :class="{ 'is-inactive': !isFocusedCurrent }"
          @pointerdown="onScrubDown"
          @pointermove="onScrubMove"
          @pointerup="onScrubUp"
          @pointercancel="onScrubCancel"
        >
          <div class="cr-track">
            <div
              class="cr-fill"
              :style="{ width: `${(progressRatio * 100).toFixed(3)}%` }"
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
          :title="t('desktop.dock.playPause')"
          :aria-label="t('desktop.dock.playPause')"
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
  padding: 0 28px 16px;
  overflow: hidden;
  user-select: none;
}

.cr-deck-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.cr-deck {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  touch-action: none;
  cursor: grab;
}

.cr-deck.is-dragging {
  cursor: grabbing;
}

.cr-slot {
  position: absolute;
  top: 50%;
  left: 50%;
  transform-origin: 50% 50%;
  will-change: transform, opacity;
  cursor: pointer;
  opacity: 0;
  -webkit-user-drag: none;
}

.cr-card {
  position: relative;
  width: 100%;
  height: 100%;
  border-radius: 26px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: #1a1e2a;
  box-shadow:
    0 22px 58px rgba(0, 0, 0, 0.5),
    0 2px 0 rgba(255, 255, 255, 0.08) inset;
  transform-origin: 50% 50%;
  will-change: transform;
  backface-visibility: hidden;
  isolation: isolate;
}

.cr-slot.is-center .cr-card {
  border-color: rgba(255, 255, 255, 0.28);
  box-shadow:
    0 34px 84px rgba(0, 0, 0, 0.62),
    0 0 0 1px rgba(255, 255, 255, 0.12),
    0 2px 0 rgba(255, 255, 255, 0.12) inset;
}

.cr-cover {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  pointer-events: none;
  user-select: none;
  -webkit-user-drag: none;
}

.cr-fallback {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgba(255, 255, 255, 0.35);
}

.cr-shade {
  position: absolute;
  inset: 0;
  pointer-events: none;
  border-radius: inherit;
  background: linear-gradient(180deg, rgba(0, 0, 0, 0.18) 0%, rgba(0, 0, 0, 0.44) 100%);
  opacity: 0;
}

.cr-card-rim {
  position: absolute;
  inset: 0;
  pointer-events: none;
  border-radius: inherit;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.22),
    inset 0 0 0 1px rgba(255, 255, 255, 0.08);
}

.cr-cover-lyrics {
  position: absolute;
  inset: 0;
  z-index: 1;
  padding: 24px 22px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  text-align: center;
  pointer-events: none;
  background:
    radial-gradient(
      circle at 50% 48%,
      rgba(0, 0, 0, 0.52) 0%,
      rgba(0, 0, 0, 0.38) 46%,
      rgba(0, 0, 0, 0.1) 78%,
      rgba(0, 0, 0, 0) 100%
    ),
    linear-gradient(180deg, rgba(0, 0, 0, 0.12) 0%, rgba(0, 0, 0, 0.28) 100%);
}

.cr-cover-lyric-current {
  width: 100%;
  color: #ffffff;
  font-size: max(18px, calc(var(--cr-card-size, 300px) * 0.085));
  line-height: 1.25;
  font-weight: 800;
  letter-spacing: -0.01em;
  text-shadow:
    0 2px 18px rgba(0, 0, 0, 0.72),
    0 1px 4px rgba(0, 0, 0, 0.6);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.cr-cover-lyric-next {
  width: 100%;
  color: rgba(255, 255, 255, 0.72);
  font-size: max(13px, calc(var(--cr-card-size, 300px) * 0.054));
  line-height: 1.35;
  font-weight: 500;
  text-shadow:
    0 1px 12px rgba(0, 0, 0, 0.68),
    0 1px 3px rgba(0, 0, 0, 0.5);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.cr-playing-pill {
  position: absolute;
  top: 10px;
  right: 10px;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  background: rgba(8, 10, 18, 0.62);
  border: 1px solid rgba(255, 255, 255, 0.24);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  pointer-events: none;
  z-index: 2;
}

.cr-eq-bar {
  width: 2.5px;
  border-radius: 2px;
  background: #ffffff;
  transform-origin: 50% 100%;
  animation: cr-eq-bounce 0.86s ease-in-out infinite;
}

.cr-eq-1 {
  height: 8px;
  animation-delay: -0.18s;
}

.cr-eq-2 {
  height: 12px;
  animation-delay: -0.42s;
}

.cr-eq-3 {
  height: 6px;
  animation-delay: -0.66s;
}

.cr-playing-pill.is-paused .cr-eq-bar {
  animation-play-state: paused;
  opacity: 0.55;
}

@keyframes cr-eq-bounce {
  0%,
  100% {
    transform: scaleY(0.42);
  }
  50% {
    transform: scaleY(1);
  }
}

.cr-bottom {
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  flex-shrink: 0;
  text-align: center;
  padding-top: 10px;
}

.cr-title-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-width: 0;
}

.cr-index-pill {
  flex-shrink: 0;
  padding: 2px 9px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.16);
  color: rgba(255, 255, 255, 0.72);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.5;
}

.cr-scrubber-row {
  margin-top: 14px;
  display: flex;
  align-items: center;
  gap: 12px;
}

.cr-time {
  width: 36px;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.62);
  flex-shrink: 0;
}

.cr-scrubber {
  flex: 1;
  height: 18px;
  display: flex;
  align-items: center;
  cursor: pointer;
  touch-action: none;
}

.cr-scrubber.is-inactive {
  opacity: 0.38;
  pointer-events: none;
}

.cr-track {
  width: 100%;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.2);
  overflow: hidden;
  transition: height 160ms ease;
}

.cr-scrubber:hover .cr-track {
  height: 6px;
}

.cr-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--stage-accent, #6b96ff), #ffffff);
}

.cr-controls {
  margin-top: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 26px;
}

.cr-transport-btn {
  width: 40px;
  height: 40px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 160ms ease, transform 160ms ease;
}

.cr-transport-btn:hover {
  background: rgba(255, 255, 255, 0.12);
}

.cr-transport-btn:active {
  transform: scale(0.94);
}

.cr-play-btn {
  width: 52px;
  height: 52px;
  border: 0;
  border-radius: 999px;
  background: #ffffff;
  color: #10131e;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.46);
  transition: transform 160ms ease;
}

.cr-play-btn:hover {
  transform: scale(1.05);
}

.cr-play-btn:active {
  transform: scale(0.95);
}
</style>
