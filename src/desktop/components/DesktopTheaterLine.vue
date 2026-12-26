<script setup lang="ts">
import { computed, onUnmounted, ref, watch, watchEffect } from 'vue';
import { useSettingsStore } from '@/stores/settings';
import type { CoverPalette } from '@/types/music';
import type { SoloLyricState } from '@/utils/soloLyrics';
import { resolveLyricFontStack, resolveLyricHighlightRgb } from '@/utils/lyricCanvasEngine';
import { getTheaterPigments, getTheaterPlacement } from '@/utils/theaterStage';
import { createSprayPainter, paintTheaterWash } from '@/utils/theaterInk';
import { prepareTheaterGlyphs, theaterGlyphOpacity, type TheaterGlyph } from '@/utils/theaterLyrics';

const props = defineProps<{ line: SoloLyricState; songKey: string; palette: CoverPalette; positionMs: number }>();
const settings = useSettingsStore();
const reduced = typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const reduceMotion = ref(reduced?.matches ?? false);
const syncMotion = () => { reduceMotion.value = !!reduced?.matches; };
reduced?.addEventListener('change', syncMotion);
onUnmounted(() => reduced?.removeEventListener('change', syncMotion));
const motion = computed(() => settings.desktopImmersiveMotion && !reduceMotion.value);
const wash = ref<HTMLCanvasElement | null>(null);
const spray = ref<HTMLCanvasElement | null>(null);
const placement = computed(() => getTheaterPlacement(props.songKey, props.line.lineIndex, props.line.text));
const pigments = computed(() => getTheaterPigments(props.palette, props.line.lineIndex));

const burstMs = computed(() => Math.min(680, props.line.durationMs * 0.54));
// The parent keys this component per cue. Late album colors may repaint the
// pigments, but must not launch a second burst for the same line.
let burstStart: number | undefined;

watch(
  [wash, spray, () => placement.value.seed, () => pigments.value.join(''), motion],
  ([stain, flecks, seed, , animate], _, onCleanup) => {
    const ctx = stain?.getContext('2d');
    const particles = flecks?.getContext('2d');
    if (!ctx || !particles) return;
    paintTheaterWash(ctx, seed, pigments.value);
    const paint = createSprayPainter(particles, seed, pigments.value);
    if (!animate) {
      paint(1);
      return;
    }
    const start = (burstStart ??= performance.now());
    let frame = 0;
    function tick(now: number) {
      const progress = Math.min(1, Math.max(0, now - start) / burstMs.value);
      paint(progress);
      if (progress < 1) frame = requestAnimationFrame(tick);
    }
    tick(performance.now());
    onCleanup(() => { if (frame) cancelAnimationFrame(frame); });
  },
);

const glyphs = computed(() => prepareTheaterGlyphs(props.line));
function glyphOpacity(glyph?: TheaterGlyph) {
  return motion.value && glyph ? theaterGlyphOpacity(glyph, props.positionMs) : 1;
}

const font = computed(() => settings.lyricFontFamily === 'system'
  ? '"Baskerville", "Palatino Linotype", "LXGW WenKai", "Kaiti SC", "STKaiti", "KaiTi", "Songti SC", "Source Han Serif SC", serif'
  : resolveLyricFontStack(settings.lyricFontFamily));

const widthEm = ref(0);
watchEffect(() => {
  const ctx = wash.value?.getContext('2d');
  if (!ctx) return;
  ctx.font = `500 100px ${font.value}`;
  widthEm.value = ctx.measureText(props.line.text).width / 100;
});

const typeStyle = computed(() => {
  const em = widthEm.value;
  const scale = { standard: 1, large: 1.12, xlarge: 1.24 }[settings.lyricFontSize];
  const tracking = em <= 8 ? 0.095 : em <= 16 ? 0.045 : 0.018;
  const span = em + tracking * Array.from(props.line.text).length;
  // Reserve space for word breaks. Balance longer phrases over two or more lines.
  const rows = span <= 14 ? 1 : span <= 42 ? 2 : 3;
  const vw = Math.min(em <= 7 ? 6.6 : 5.45, (rows === 1 ? 66 : rows * 59) / Math.max(span, 1));
  const vh = rows === 1 ? 11 : rows === 2 ? 6.6 : 5;
  const rgb = resolveLyricHighlightRgb(settings.lyricHighlightColor, 'dark', props.palette.accentDark);
  return {
    fontFamily: font.value,
    fontSize: `clamp(20px, min(${vw * scale}vw, ${vh * scale}vh), 120px)`,
    lineHeight: { compact: 1.17, normal: 1.3, relaxed: 1.46 }[settings.lyricLineSpacing],
    letterSpacing: `${tracking}em`,
    color: settings.lyricHighlightColor === 'white' ? '#fff8e9' : `color-mix(in srgb, rgb(${rgb}) 65%, white)`,
  };
});

const style = computed(() => ({
  left: `${placement.value.xPct}%`,
  top: `${placement.value.yPct}%`,
  '--tilt': `${placement.value.rotationDeg}deg`,
  '--direction': `${placement.value.throwDeg}deg`,
  '--burst': `${burstMs.value}ms`,
  textAlign: settings.lyricAlign === 'left' ? 'left' : 'center',
} as const));
</script>

<template>
  <div
    class="dt-theater-lyric"
    :class="{ 'is-still': !motion }"
    :style="style"
    data-stage-theater-lyric
  >
    <div class="dt-theater-fade" :class="`is-${line.phase}`" :style="{ opacity: line.opacity }">
      <div class="ink-throw" aria-hidden="true">
        <canvas ref="spray" class="ink-spray" width="1920" height="1152" />
        <canvas ref="wash" class="dt-theater-wash" width="1152" height="672" />
      </div>
      <div class="copy">
        <div class="dt-theater-text" :style="typeStyle" dir="auto">
          <template v-if="motion">
            <span class="sr-only">{{ line.text }}</span>
            <span aria-hidden="true" data-stage-theater-glyphs>
              <span
                v-for="(glyph, i) in glyphs"
                :key="i"
                :style="{ opacity: glyphOpacity(glyph) }"
              >{{ glyph.text }}</span>
            </span>
          </template>
          <template v-else>{{ line.text }}</template>
        </div>
        <div
          v-if="settings.showTranslation && line.translation"
          class="dt-theater-translation"
          :style="{ opacity: glyphOpacity(glyphs[0]) }"
          data-stage-theater-translation
          dir="auto"
        >
          {{ line.translation }}
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.dt-theater-lyric {
  position: absolute;
  width: max-content;
  max-width: 67vw;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.dt-theater-fade {
  position: relative;
  transition: opacity 900ms ease;
}

.is-active { transition-duration: 180ms; }
.is-fade, .is-hidden { transition-duration: 1800ms; }

.ink-throw {
  position: absolute;
  left: 50%;
  top: 50%;
  width: min(89vw, 156vh, 2100px);
  transform: translateX(-50%) rotate(var(--direction));
}

.ink-throw canvas {
  position: absolute;
  max-width: none;
  height: auto;
  left: 50%;
  transform: translate(-50%, -50%);
}

.ink-spray {
  width: 166.667%;
}

.dt-theater-wash {
  width: 100%;
  animation: ink-impact var(--burst) cubic-bezier(0.14, 0.78, 0.25, 1) both;
}

@keyframes ink-impact {
  0% { opacity: 0; transform: translate(-55%, -50%) scale(0.06, 0.12); }
  30% { opacity: 1; transform: translate(-51%, -50%) scale(0.91, 0.86); }
  100% { transform: translate(-50%, -50%) scale(1); }
}

.copy {
  position: relative;
  transform: rotate(var(--tilt));
  overflow-wrap: anywhere;
  text-wrap: balance;
  filter: drop-shadow(0 1px 2px #010613bd) drop-shadow(0 3px 8px #010613d9);
}

.dt-theater-text {
  font-weight: 500;
}

.dt-theater-translation {
  margin-top: 0.58em;
  font-family: var(--dt-font-sans, sans-serif);
  font-size: clamp(15px, min(1.45vw, 2.5vh), 26px);
  line-height: 1.5;
  letter-spacing: 0.045em;
  color: rgba(255, 248, 232, 0.91);
}

.is-still * { animation: none; }

@media (prefers-reduced-motion: reduce) {
  .dt-theater-lyric * { animation: none; }
}
</style>
