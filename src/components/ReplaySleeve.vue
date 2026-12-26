<script setup lang="ts">
import { computed } from 'vue';
import { Icon } from '@iconify/vue';
import iconArrowRight from '@iconify/icons-tabler/arrow-right';
import { useI18n } from '@/i18n';
import { replayRelease } from '@/stores/monthlyReplay';
import type { MonthlyReportData } from '@/utils/monthlyReport';

const props = defineProps<{ report: MonthlyReportData }>();
defineEmits<{ open: [] }>();
const { t, effectiveLocale } = useI18n();
const month = computed(() => effectiveLocale.value === 'en'
  ? new Date(props.report.year, props.report.month - 1, 1).toLocaleDateString('en', { month: 'long' })
  : props.report.month);
const release = computed(() => replayRelease(props.report.monthKey).toLocaleDateString(
  effectiveLocale.value, { month: 'long', day: 'numeric' },
));
const teaser = computed(() => {
  const { activeDays, topSongs } = props.report;
  const days = activeDays ? t('monthly.teaser', { days: activeDays }) : '';
  const song = topSongs[0]?.count > 1 ? t('monthly.teaserSong', { count: topSongs[0].count }) : '';
  return [days, song].filter(Boolean).join(effectiveLocale.value === 'en' ? ' ' : '') || t('monthly.teaserFallback');
});

// Each day's listening time shapes the sleeve's contour. Smooth the peaks between adjacent days.
const groove = computed(() => {
  const { days, peakDay } = props.report;
  const max = peakDay?.seconds || 1;
  const points = days.map((day, i) => {
    const x = 320 * i / (days.length - 1);
    const y = 199 + 10 * Math.sin(i * .32) - 27 * Math.sqrt(day.seconds / max);
    return { x, y };
  });
  let path = `M-5 ${points[0].y}`;
  points.forEach((p, i) => {
    const next = points[i + 1] || { x: 340, y: p.y };
    path += ` Q${p.x} ${p.y} ${(p.x + next.x) / 2} ${(p.y + next.y) / 2}`;
  });
  return path;
});
</script>

<template>
  <div class="replay-cover" data-replay-cover :data-monthly-empty-state="!report.hasActivity || undefined">
    <div class="cover-copy">
      <div class="cover-edition">{{ report.year }} &nbsp; / &nbsp; MONTHLY REPLAY</div>
      <h2>{{ t('monthly.coverTitle', { month }) }}</h2>
      <p>{{ report.hasActivity ? teaser : t('monthly.firstTrack') }}</p>
      <div class="cover-action">
        <button
          v-if="report.hasActivity" type="button" class="dt-spring-press"
          data-replay-open @click="$emit('open')"
        >
          {{ t(report.isCurrentMonth ? 'monthly.preview' : 'monthly.start') }}
          <Icon :icon="iconArrowRight" class="w-4 h-4" />
        </button>
        <span v-if="report.isCurrentMonth">{{ t('monthly.upcoming', { date: release }) }}</span>
      </div>
    </div>
    <div class="album" aria-hidden="true">
      <div class="vinyl" />
      <svg viewBox="0 0 320 320" class="sleeve" xmlns="http://www.w3.org/2000/svg">
        <rect width="320" height="320" fill="currentColor" />
        <g fill="#fff4db" font-family="Helvetica Neue, Arial, sans-serif" font-size="11" font-weight="700">
          <text x="21" y="30" letter-spacing="2">MELUNE</text>
          <text x="298" y="30" text-anchor="end">STEREO</text>
          <path stroke="#fff4db" d="M21 41H299" />
          <text x="13" y="179" font-size="172" letter-spacing="-13">{{ report.monthKey.slice(-2) }}</text>
          <text x="299" y="95" text-anchor="end" font-size="15">{{ report.year }}</text>
          <text x="299" y="113" text-anchor="end">33 ⅓ RPM</text>
          <text x="21" y="298" font-size="16" letter-spacing="3">REPLAY</text>
          <text x="299" y="298" text-anchor="end">SIDE A</text>
        </g>
        <g fill="none" stroke="#fff4db" stroke-width="1.6">
          <path v-for="line in 11" :key="line" :d="groove" :transform="`translate(0 ${20 + line * 3.9})`" />
        </g>
        <path d="M5 0v320" stroke="#440013" stroke-opacity=".15" stroke-width="2" />
        <path d="M7 0v320" stroke="white" stroke-opacity=".22" />
      </svg>
    </div>
  </div>
</template>

<style scoped>
.replay-cover {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 282px;
  padding: clamp(32px, 4.1cqw, 60px) 6%;
  overflow: hidden;
  isolation: isolate;
  background:
    radial-gradient(ellipse at 100% 0, rgba(255, 114, 95, .19), transparent 67%),
    linear-gradient(117deg, #fcf5ec, #f5e7dd);
  color: #321a1c;
}
.dark .replay-cover {
  background: radial-gradient(ellipse at 80% 15%, #68382e, transparent 64%), #251d20;
  color: #fff3e5;
}
.cover-copy { width: 53%; position: relative; z-index: 1; }
.cover-edition { font-size: 11px; font-weight: 750; letter-spacing: .17em; }
h2 {
  margin: 14px 0 12px;
  font-size: clamp(33px, 5cqw, 64px);
  font-weight: 800;
  line-height: 1.13;
  letter-spacing: -.045em;
  text-wrap: balance;
}
p { margin: 0; font-size: clamp(13px, 1.45cqw, 16px); line-height: 1.75; opacity: .78; }
.cover-action { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; margin-top: 28px; }
.cover-action span { font-size: 12px; font-weight: 550; opacity: .8; }
button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: white;
  background: #c6253c;
  border: none;
  border-radius: 24px;
  font-size: 14px;
  padding: 0 22px;
  min-height: 41px;
  font-weight: 650;
  cursor: pointer;
}
button:hover { background: #af1c32; }
.album {
  width: 42%;
  max-width: 412px;
  position: relative;
  transform: rotate(-7deg);
  pointer-events: none;
}
.sleeve {
  display: block;
  width: 64%;
  position: relative;
  color: #df2d3f;
  border-radius: 3px;
  box-shadow: 0 15px 22px -10px rgba(74, 18, 17, .5), 1px 3px 7px rgba(74, 18, 17, .24);
}
.vinyl {
  position: absolute;
  width: 62%;
  top: 1.5%;
  bottom: 1.5%;
  left: 36%;
  border-radius: 50%;
  background:
    radial-gradient(circle, #17151a 1.7%, #f1be8c 2%, #e54839 3%, #d8273b 26%, #151419 26.5%, transparent 27%),
    repeating-radial-gradient(circle, transparent 0 1px, rgba(255,255,255,.075) 1.3px 1.8px, transparent 2px 3px),
    conic-gradient(from 24deg, #111015, #3c3940 10%, #0c0b0e 16%, #18171a 27%, #555056 31%, #1e1d1f 40%, #0b0b0e 54%, #403d40 75%, #0c0b0d 83%, #111015);
  box-shadow: inset 0 0 0 4px #161519, 2px 10px 15px -6px rgba(40, 18, 15, .48);
}
@media (prefers-reduced-motion: no-preference) {
  .vinyl { animation: pull-record .72s cubic-bezier(.2,.76,.25,1) both; }
  @keyframes pull-record { from { transform: translateX(-48%) rotate(-45deg); } }
}
@container dtstage (max-width: 580px) {
  .replay-cover { min-height: 246px; padding: 24px; }
  .cover-copy { width: 64%; }
  .cover-edition { font-size: 9px; }
  .album { width: 48%; margin-right: -14%; }
  .cover-action { margin-top: 16px; }
  h2 { font-size: 28px; }
}
</style>
