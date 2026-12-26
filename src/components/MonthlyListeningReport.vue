<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconCalendar from '@iconify/icons-tabler/calendar';
import iconChevronLeft from '@iconify/icons-tabler/chevron-left';
import iconChevronRight from '@iconify/icons-tabler/chevron-right';
import iconCopy from '@iconify/icons-tabler/copy';
import iconFlame from '@iconify/icons-tabler/flame';
import iconClock from '@iconify/icons-tabler/clock';
import iconHeadphones from '@iconify/icons-tabler/headphones';
import iconMusic from '@iconify/icons-tabler/music';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconTrendingUp from '@iconify/icons-tabler/trending-up';
import iconTrendingDown from '@iconify/icons-tabler/trending-down';
import iconUser from '@iconify/icons-tabler/user';
import iconMoon from '@iconify/icons-tabler/moon';
import iconSun from '@iconify/icons-tabler/sun';
import iconSunset from '@iconify/icons-tabler/sunset';
import iconSparkles from '@iconify/icons-tabler/sparkles';
import iconTrophy from '@iconify/icons-tabler/trophy';
import { useStatsStore, type SongPlayStat } from '@/stores/stats';
import { usePlayerStore } from '@/stores/player';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';
import { replayMonthLabel, useMonthlyReplayStore } from '@/stores/monthlyReplay';
import ReplaySleeve from './ReplaySleeve.vue';
import ReplayReminderSettings from './ReplayReminderSettings.vue';
import { echoSystem } from '@/native/echoSystem';
import {
  buildMonthlyReport,
  listAvailableMonthKeys,
  type MonthlyReportDay,
  type MonthlyReportHour,
} from '@/utils/monthlyReport';

const props = withDefaults(
  defineProps<{
    variant?: 'compact' | 'narrative';
  }>(),
  { variant: 'compact' },
);

const isNarrative = computed(() => props.variant === 'narrative');

const stats = useStatsStore();
const player = usePlayerStore();
const ui = useUiStore();
const { t, effectiveLocale } = useI18n();

const MONTH_SHORT_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY_LABELS: Record<'zh-CN' | 'zh-TW' | 'en', string[]> = {
  'zh-CN': ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],
  'zh-TW': ['週日', '週一', '週二', '週三', '週四', '週五', '週六'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
};

const weekdayLabels = computed(() => WEEKDAY_LABELS[effectiveLocale.value] || WEEKDAY_LABELS['zh-CN']);

const replay = useMonthlyReplayStore();
const card = ref<HTMLElement | null>(null);
const chapter = ref(-1);
const chapters = [
  'monthly.chapterRhythm', 'monthly.chapterCalendar', 'monthly.chapterFavorites', 'monthly.chapterClosing',
] as const;
const chosenMonth = ref('');
const availableMonthKeys = computed(() => listAvailableMonthKeys(stats.monthly, replay.now));
const selectedMonthKey = computed(() =>
  availableMonthKeys.value.includes(chosenMonth.value) ? chosenMonth.value : replay.latest,
);

function focusReport() {
  void nextTick(() => {
    if (!card.value) return;
    card.value.focus({ preventScroll: true });
    card.value.scrollIntoView({ block: isNarrative.value ? 'nearest' : 'start' });
  });
}

function showChapter(index: number) {
  const changedView = (index < 0) !== (chapter.value < 0);
  chapter.value = index;
  chosenMonth.value = selectedMonthKey.value;
  replay.acknowledge(selectedMonthKey.value);
  if (changedView) focusReport();
}

// The invitation may open an already mounted report, or arrive before this route is loaded.
watch(() => replay.requestedMonth, key => {
  if (!key || !availableMonthKeys.value.includes(key)) return;
  chosenMonth.value = key;
  replay.requestedMonth = '';
  if (isNarrative.value) showChapter(0);
  else focusReport();
}, { immediate: true });

const selectedMonthIndex = computed(() => availableMonthKeys.value.indexOf(selectedMonthKey.value));
const canGoPrevious = computed(
  () =>
    selectedMonthIndex.value >= 0 &&
    selectedMonthIndex.value < availableMonthKeys.value.length - 1,
);
const canGoNext = computed(() => selectedMonthIndex.value > 0);

function goPreviousMonth() {
  if (!canGoPrevious.value) return;
  echoSystem.haptic('selection');
  chapter.value = -1;
  chosenMonth.value = availableMonthKeys.value[selectedMonthIndex.value + 1];
}

function goNextMonth() {
  if (!canGoNext.value) return;
  echoSystem.haptic('selection');
  chapter.value = -1;
  chosenMonth.value = availableMonthKeys.value[selectedMonthIndex.value - 1];
}

const report = computed(() =>
  buildMonthlyReport(stats.monthly, selectedMonthKey.value, {
    referenceDate: replay.now,
    allSongs: stats.songs,
  }),
);

const selectedDayNumber = ref<number | null>(null);

function resetSelectedDay() {
  const rep = report.value;
  selectedDayNumber.value =
    rep.peakDay?.day ?? (rep.isCurrentMonth ? Math.min(Math.max(rep.elapsedDays, 1), rep.daysInMonth) : 1);
}

watch(
  () => report.value.monthKey,
  () => resetSelectedDay(),
  { immediate: true },
);

const selectedDay = computed<MonthlyReportDay | null>(
  () => report.value.days.find((day) => day.day === selectedDayNumber.value) || null,
);

function selectDay(day: MonthlyReportDay) {
  if (day.isFuture) return;
  echoSystem.haptic('selection');
  selectedDayNumber.value = day.day;
}

interface CalendarCell {
  key: string;
  day: MonthlyReportDay | null;
}

const calendarCells = computed<CalendarCell[]>(() => {
  const rep = report.value;
  const firstWeekday = new Date(rep.year, rep.month - 1, 1).getDay();
  const cells: CalendarCell[] = [];
  for (let i = 0; i < firstWeekday; i += 1) {
    cells.push({ key: `lead-${i}`, day: null });
  }
  for (const day of rep.days) {
    cells.push({ key: day.dateKey, day });
  }
  const trailing = (7 - (cells.length % 7)) % 7;
  for (let i = 0; i < trailing; i += 1) {
    cells.push({ key: `tail-${i}`, day: null });
  }
  return cells;
});

function formatMinutesValue(mins: number): string {
  const safe = Math.max(0, Math.round(Number(mins) || 0));
  if (safe < 60) return t('stats.durMin', { m: safe });
  const hours = Math.floor(safe / 60);
  const rem = safe % 60;
  if (hours < 24) {
    return rem > 0 ? t('stats.durHourMin', { h: hours, m: rem }) : t('stats.durHour', { h: hours });
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return t('profile.durDH', { d: days, h: remHours });
}

function formatDurationFromSeconds(seconds: number): string {
  const safe = Math.max(0, Number(seconds) || 0);
  const mins = safe > 0 ? Math.max(1, Math.round(safe / 60)) : 0;
  return formatMinutesValue(mins);
}

function formatMonthLabel(monthKey: string): string {
  return replayMonthLabel(monthKey, effectiveLocale.value);
}

function formatDayLabel(day: MonthlyReportDay): string {
  const weekday = weekdayLabels.value[day.weekday] || '';
  if (effectiveLocale.value === 'en') {
    const monthShort = MONTH_SHORT_EN[report.value.month - 1] || '';
    return `${monthShort} ${day.day} · ${weekday}`;
  }
  return `${report.value.month}月${day.day}日 ${weekday}`;
}

function dayCellClass(day: MonthlyReportDay): string[] {
  const classes = [`mr-heat-${day.intensity}`];
  if (day.intensity >= 4) {
    classes.push('text-white');
  } else {
    classes.push('text-[var(--text-primary)]');
  }
  if (day.isFuture) classes.push('mr-day-future');
  if (day.isToday) classes.push('mr-day-today');
  if (selectedDayNumber.value === day.day) classes.push('mr-day-selected');
  return classes;
}

function dayAriaLabel(day: MonthlyReportDay): string {
  return `${formatDayLabel(day)} ${formatDurationFromSeconds(day.seconds)} ${t('monthly.playsCount', { count: day.plays })}`;
}

const comparison = computed<{ icon: any; text: string; cls: string }>(() => {
  const c = report.value.comparison;
  if (!c.hasPreviousData) {
    return {
      icon: iconSparkles,
      text: t('monthly.vsLastMonthNoData'),
      cls: 'text-[var(--text-secondary)]',
    };
  }
  const delta = c.deltaSeconds;
  if (Math.abs(delta) < 60) {
    return {
      icon: iconSparkles,
      text: t('monthly.vsLastMonthSame'),
      cls: 'text-[var(--text-secondary)]',
    };
  }
  const dur = formatDurationFromSeconds(Math.abs(delta));
  const pct = c.deltaPct == null ? 100 : Math.abs(c.deltaPct);
  if (delta > 0) {
    return {
      icon: iconTrendingUp,
      text: t('monthly.vsLastMonthMore', { dur, pct: `+${pct}` }),
      cls: 'text-[#2fb350]',
    };
  }
  return {
    icon: iconTrendingDown,
    text: t('monthly.vsLastMonthLess', { dur, pct: `-${pct}` }),
    cls: 'text-[#e08200]',
  };
});

const peakHourRange = computed(() => {
  const peak = report.value.peakHour;
  if (!peak) return '';
  const start = String(peak.hour).padStart(2, '0');
  const end = String((peak.hour + 1) % 24).padStart(2, '0');
  return `${start}:00 – ${end}:00`;
});

const peakWeekdayLabel = computed(() => {
  const weekday = report.value.busiestWeekday;
  if (!weekday) return '';
  return weekdayLabels.value[weekday.weekday] || '';
});

const personaLabel = computed(() => {
  const key = report.value.timeOfDay?.key;
  if (key === 'night') return t('monthly.persona.night');
  if (key === 'morning') return t('monthly.persona.morning');
  if (key === 'afternoon') return t('monthly.persona.afternoon');
  if (key === 'evening') return t('monthly.persona.evening');
  return '—';
});

const personaIcon = computed(() => {
  const key = report.value.timeOfDay?.key;
  if (key === 'night') return iconMoon;
  if (key === 'morning') return iconSun;
  if (key === 'afternoon') return iconSparkles;
  return iconSunset;
});

const personaSharePct = computed(() => Math.round((report.value.timeOfDay?.share || 0) * 100));

const topArtistsSlice = computed(() => report.value.topArtists.slice(0, 5));
const topSongsSlice = computed(() => report.value.topSongs.slice(0, 5));
const maxArtistCount = computed(() => Math.max(1, topArtistsSlice.value[0]?.count || 1));
const maxSongCount = computed(() => Math.max(1, topSongsSlice.value[0]?.count || 1));

function artistBarPct(count: number): number {
  return Math.max(10, Math.min(100, Math.round((count / maxArtistCount.value) * 100)));
}

function songBarPct(count: number): number {
  return Math.max(10, Math.min(100, Math.round((count / maxSongCount.value) * 100)));
}

function artistSharePct(share: number): number {
  return Math.max(0, Math.min(100, Math.round((Number(share) || 0) * 100)));
}

const maxHourSeconds = computed(() =>
  Math.max(1, ...report.value.hours.map((item) => Number(item.seconds) || 0)),
);

function hourBarHeight(seconds: number): string {
  if (!seconds || seconds <= 0) return '2px';
  return `${Math.max(8, Math.round((seconds / maxHourSeconds.value) * 100))}%`;
}

function hourBarClass(item: MonthlyReportHour): string {
  return report.value.peakHour?.hour === item.hour ? 'mr-hour-bar mr-hour-peak' : 'mr-hour-bar';
}

function playStatSong(stat: SongPlayStat) {
  const targetKey = stat.key.toLowerCase();
  const matched =
    player.recentPlays.find((song) => {
      const key = song.hash ? song.hash.toLowerCase() : song.id;
      return (
        key === stat.key ||
        key.toLowerCase() === targetKey ||
        (song.title === stat.title && song.artist === stat.artist)
      );
    }) || null;
  if (!matched) {
    ui.showToast(t('monthly.notInRecent', { title: stat.title }));
    return;
  }
  echoSystem.haptic('light');
  ui.accountSheetOpen = false;
  void player.playSong(matched);
}

const summaryText = computed(() => {
  const rep = report.value;
  const lines = [t('monthly.summaryHeader', { month: formatMonthLabel(rep.monthKey) })];
  if (!rep.hasActivity) {
    lines.push(t('monthly.emptyDesc'));
    return lines.join('\n');
  }
  lines.push(
    t('monthly.summaryLine1', {
      dur: formatDurationFromSeconds(rep.totalSeconds),
      plays: rep.totalPlays,
      days: rep.activeDays,
    }),
  );
  if (rep.peakHour || rep.busiestWeekday) {
    lines.push(
      t('monthly.summaryLine2', {
        range: peakHourRange.value || '—',
        weekday: peakWeekdayLabel.value || '—',
      }),
    );
  }
  if (rep.topArtist || rep.topSongs[0]) {
    const topSong = rep.topSongs[0]
      ? `${rep.topSongs[0].title} - ${rep.topSongs[0].artist}`
      : '—';
    lines.push(
      t('monthly.summaryLine3', {
        artist: rep.topArtist?.name || '—',
        song: topSong,
      }),
    );
  }
  lines.push(
    t('monthly.summaryLine4', {
      days: rep.longestStreak,
      avg: formatMinutesValue(rep.avgMinutesPerActiveDay),
    }),
  );
  lines.push(t('monthly.summaryLine5', { text: comparison.value.text }));
  return lines.join('\n');
});

async function copyReport() {
  try {
    await echoSystem.copyToClipboard(summaryText.value);
    echoSystem.haptic('success');
    ui.showToast(t('monthly.copied'));
  } catch {
    // Clipboard may be unavailable in restricted preview contexts; fail quietly.
  }
}

const narrativeRhythmCopy = computed(() =>
  t('monthly.narrativeRhythmCopy', {
    range: peakHourRange.value || '—',
    weekday: peakWeekdayLabel.value || '—',
  }),
);

const narrativeCalendarTitle = computed(() =>
  t('monthly.narrativeCalendarTitle', { days: report.value.activeDays }),
);

const narrativeCalendarCopy = computed(() =>
  t('monthly.narrativeCalendarCopy', {
    streak: report.value.longestStreak,
    date: report.value.peakDay ? formatDayLabel(report.value.peakDay) : '—',
  }),
);

const narrativeTopArtistLine = computed(() =>
  report.value.topArtist
    ? t('monthly.narrativeTopArtistLine', { name: report.value.topArtist.name })
    : '',
);

const narrativeTopSongLine = computed(() =>
  report.value.topSongs[0]
    ? t('monthly.narrativeTopSongLine', {
        title: report.value.topSongs[0].title,
        count: report.value.topSongs[0].count,
      })
    : '',
);

const topArtistInitial = computed(() => {
  const name = String(report.value.topArtist?.name || '').trim();
  return name ? Array.from(name)[0].toUpperCase() : '·';
});
</script>

<template>
  <section
    ref="card"
    tabindex="-1"
    :aria-label="t('monthly.title')"
    :class="
      isNarrative
        ? 'mr-narrative-card'
        : 'rounded-[24px] space-y-4 bg-[var(--bg-card)] border border-[var(--hairline)] p-4 shadow-xs'
    "
    data-monthly-report-card
    :data-monthly-report-variant="variant"
  >
    <ReplaySleeve
      v-if="isNarrative && (chapter < 0 || !report.hasActivity)"
      :key="report.monthKey"
      :report="report"
      @open="showChapter(0)"
    />
    <div v-else class="flex items-center justify-between gap-2" :class="{ 'mr-book-header': isNarrative }">
      <button v-if="isNarrative" type="button" class="mr-book-back" @click="showChapter(-1)">
        <Icon :icon="iconChevronLeft" class="w-4 h-4" />
        {{ t('monthly.backToCover') }}
      </button>
      <div v-else class="flex items-center gap-2 min-w-0">
        <span
          class="w-7 h-7 rounded-[9px] bg-[var(--accent)]/12 am-accent-text inline-flex items-center justify-center shrink-0"
        >
          <Icon :icon="iconCalendar" class="w-4 h-4" />
        </span>
        <div class="min-w-0">
          <div class="text-[15px] font-bold text-[var(--text-primary)] leading-tight truncate">
            {{ t('monthly.title') }}
          </div>
          <div class="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
            {{ t('monthly.subtitle') }}
          </div>
        </div>
      </div>

      <span v-if="isNarrative" class="mr-book-date">{{ formatMonthLabel(report.monthKey) }}</span>
      <button
        type="button"
        class="h-7 px-2.5 rounded-full border border-[var(--hairline)] bg-[var(--bg-subtle)]/60 text-[11px] font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1 shrink-0 am-tap"
        :aria-label="t('monthly.copyReport')"
        :title="t('monthly.copyReport')"
        data-monthly-copy-btn
        @click="copyReport"
      >
        <Icon :icon="iconCopy" class="w-3.5 h-3.5" />
        <span>{{ t('monthly.copyReport') }}</span>
      </button>
      <button
        v-if="isNarrative" type="button" class="mr-book-next dt-spring-press" data-replay-next
        @click="showChapter(chapter < chapters.length - 1 ? chapter + 1 : -1)"
      >
        {{ t(chapter < chapters.length - 1 ? 'monthly.nextChapter' : 'monthly.finish') }}
        <Icon :icon="iconChevronRight" class="w-4 h-4" />
      </button>
    </div>

    <!-- Month Navigator -->
    <div
      v-if="!isNarrative || chapter < 0 || !report.hasActivity"
      class="flex flex-wrap items-center justify-between gap-3"
      :class="{ 'mr-archive-row': isNarrative }"
      data-monthly-month-nav
    >
      <div class="flex items-center gap-0.5 p-0.5 rounded-xl bg-[var(--bg-subtle)]">
        <button
          type="button"
          class="w-7 h-7 rounded-[9px] border-0 bg-transparent flex items-center justify-center text-[var(--text-secondary)] disabled:opacity-30 am-tap"
          :disabled="!canGoPrevious"
          :aria-label="t('monthly.prevMonth')"
          :title="t('monthly.prevMonth')"
          data-monthly-prev-btn
          @click="goPreviousMonth"
        >
          <Icon :icon="iconChevronLeft" class="w-4 h-4" />
        </button>
        <span
          class="px-1.5 min-w-[86px] text-center text-[12px] font-bold text-[var(--text-primary)] tabular-nums"
          data-monthly-month-label
        >
          {{ formatMonthLabel(selectedMonthKey) }}
        </span>
        <button
          type="button"
          class="w-7 h-7 rounded-[9px] border-0 bg-transparent flex items-center justify-center text-[var(--text-secondary)] disabled:opacity-30 am-tap"
          :disabled="!canGoNext"
          :aria-label="t('monthly.nextMonth')"
          :title="t('monthly.nextMonth')"
          data-monthly-next-btn
          @click="goNextMonth"
        >
          <Icon :icon="iconChevronRight" class="w-4 h-4" />
        </button>
      </div>

      <ReplayReminderSettings v-if="isNarrative" />
      <span
        v-else-if="report.isCurrentMonth"
        class="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[var(--accent)]/12 am-accent-text whitespace-nowrap"
      >
        {{ t('monthly.currentMonthBadge') }}
      </span>
    </div>

    <ReplayReminderSettings v-if="!isNarrative" />

    <div v-if="isNarrative && report.hasActivity && chapter >= 0" class="mr-book">
      <nav class="mr-book-tabs" :aria-label="t('monthly.pickChapter')">
        <button
          v-for="(name, index) in chapters"
          :key="name"
          type="button"
          :aria-current="index === chapter ? 'step' : undefined"
          @click="showChapter(index)"
        >{{ t(name) }}</button>
      </nav>
      <div :key="chapter" class="mr-book-page" :class="{ 'mr-book-intro': chapter === 0 }" aria-live="polite">
        <!-- Opening -->
        <div v-if="chapter === 0" class="mr-story-hero" data-monthly-narrative-hero>
          <div class="mr-story-eyebrow">
            {{ formatMonthLabel(report.monthKey) }} · {{ t('monthly.title') }}
          </div>
          <div class="mr-story-lead">{{ t('monthly.narrativeLead') }}</div>
          <div class="mr-story-number" data-monthly-total>
            {{ formatDurationFromSeconds(report.totalSeconds) }}
          </div>
          <div class="mr-story-sub">
            {{
              t('monthly.heroSub', {
                plays: report.totalPlays,
                days: report.activeDays,
                total: report.daysInMonth,
              })
            }}
          </div>
          <div class="mr-story-compare" :class="comparison.cls">
            <Icon :icon="comparison.icon" class="w-3.5 h-3.5 shrink-0" />
            <span>{{ comparison.text }}</span>
          </div>
        </div>

        <!-- Chapter 01: Listening Rhythm -->
        <section v-if="chapter === 0" class="mr-story-chapter" data-monthly-narrative-rhythm>
          <h3 class="mr-chapter-title">{{ t('monthly.narrativeRhythmTitle') }}</h3>
          <p v-if="report.peakHour && report.busiestWeekday" class="mr-chapter-copy">{{ narrativeRhythmCopy }}</p>

          <div class="mr-story-insight-grid">
            <div class="mr-story-insight">
              <div class="mr-story-insight-head">
                <Icon :icon="iconClock" class="w-3.5 h-3.5 text-[#0284c7] shrink-0" />
                <span>{{ t('monthly.peakHour') }}</span>
              </div>
              <div class="mr-story-insight-value tabular-nums">{{ peakHourRange || '—' }}</div>
              <div class="mr-story-insight-sub">
                {{
                  report.peakHour
                    ? t('monthly.peakHourSub', {
                        dur: formatDurationFromSeconds(report.peakHour.seconds),
                        plays: t('monthly.playsCount', { count: report.peakHour.plays }),
                      })
                    : '—'
                }}
              </div>
            </div>
            <div class="mr-story-insight">
              <div class="mr-story-insight-head">
                <Icon :icon="iconFlame" class="w-3.5 h-3.5 text-[#ff375f] shrink-0" />
                <span>{{ t('monthly.weekdayPeak') }}</span>
              </div>
              <div class="mr-story-insight-value">{{ peakWeekdayLabel || '—' }}</div>
              <div class="mr-story-insight-sub">
                {{
                  report.busiestWeekday
                    ? t('monthly.weekdayPeakSub', {
                        dur: formatDurationFromSeconds(report.busiestWeekday.seconds),
                        plays: t('monthly.playsCount', { count: report.busiestWeekday.plays }),
                      })
                    : '—'
                }}
              </div>
            </div>
            <div class="mr-story-insight">
              <div class="mr-story-insight-head">
                <Icon :icon="personaIcon" class="w-3.5 h-3.5 text-[#8b5cf6] shrink-0" />
                <span>{{ t('monthly.persona') }}</span>
              </div>
              <div class="mr-story-insight-value">{{ personaLabel }}</div>
              <div v-if="report.timeOfDay" class="mr-story-insight-sub">
                {{ t('monthly.personaSub', { pct: personaSharePct }) }}
              </div>
            </div>
          </div>

          <div class="mr-story-hours">
            <div class="mr-story-hours-head">
              <span>{{ t('monthly.hourlyTitle') }}</span>
              <span v-if="peakHourRange" class="tabular-nums">{{ peakHourRange }}</span>
            </div>
            <div class="mr-hours-grid h-[64px] items-end mt-2" data-monthly-hours>
              <div
                v-for="item in report.hours"
                :key="item.hour"
                class="h-full flex items-end"
                :title="`${item.label} ${formatDurationFromSeconds(item.seconds)}`"
              >
                <span
                  :class="hourBarClass(item)"
                  :style="{ height: hourBarHeight(item.seconds) }"
                />
              </div>
            </div>
            <div class="mr-story-hours-axis">
              <span>00:00</span>
              <span>06:00</span>
              <span>12:00</span>
              <span>18:00</span>
              <span>23:00</span>
            </div>
          </div>
        </section>

        <!-- Chapter 02: Listening Calendar -->
        <section v-if="chapter === 1" class="mr-story-chapter" data-monthly-narrative-calendar>
          <h3 class="mr-chapter-title">{{ narrativeCalendarTitle }}</h3>
          <p v-if="report.peakDay" class="mr-chapter-copy">{{ narrativeCalendarCopy }}</p>

          <div class="mr-story-calendar-layout">
            <div class="mr-story-calendar-panel">
              <div class="flex items-center justify-between gap-2">
                <div class="text-[12.5px] font-bold text-[var(--text-primary)]">
                  {{ t('monthly.calendarTitle') }}
                </div>
                <span class="text-[10px] text-[var(--text-tertiary)] truncate">
                  {{ t('monthly.calendarHint') }}
                </span>
              </div>
              <div class="grid grid-cols-7 gap-1 text-center" aria-hidden="true">
                <span
                  v-for="label in weekdayLabels"
                  :key="label"
                  class="text-[9.5px] font-semibold text-[var(--text-tertiary)] py-0.5"
                >
                  {{ label }}
                </span>
              </div>
              <div class="grid grid-cols-7 gap-1" data-monthly-heatmap>
                <template v-for="cell in calendarCells" :key="cell.key">
                  <div v-if="!cell.day" class="mr-day-cell mr-day-empty" aria-hidden="true" />
                  <button
                    v-else
                    type="button"
                    class="mr-day-cell"
                    :class="dayCellClass(cell.day)"
                    :disabled="cell.day.isFuture"
                    :aria-label="dayAriaLabel(cell.day)"
                    :title="dayAriaLabel(cell.day)"
                    @click="selectDay(cell.day)"
                  >
                    {{ cell.day.day }}
                  </button>
                </template>
              </div>
              <div class="flex items-center gap-1 text-[9.5px] text-[var(--text-tertiary)]">
                <span>{{ t('monthly.legendLess') }}</span>
                <span class="w-2.5 h-2.5 rounded-[3px] mr-legend-0" />
                <span class="w-2.5 h-2.5 rounded-[3px] mr-legend-1" />
                <span class="w-2.5 h-2.5 rounded-[3px] mr-legend-2" />
                <span class="w-2.5 h-2.5 rounded-[3px] mr-legend-3" />
                <span class="w-2.5 h-2.5 rounded-[3px] mr-legend-4" />
                <span>{{ t('monthly.legendMore') }}</span>
              </div>
            </div>

            <div class="mr-story-calendar-side">
              <div v-if="selectedDay" class="mr-story-day-card" data-monthly-selected-day>
                <div class="mr-story-day-date">{{ formatDayLabel(selectedDay) }}</div>
                <template v-if="selectedDay.hasActivity">
                  <div class="mr-story-day-duration tabular-nums">
                    {{ formatDurationFromSeconds(selectedDay.seconds) }}
                  </div>
                  <div class="mr-story-day-meta">
                    {{ t('monthly.playsCount', { count: selectedDay.plays }) }}
                  </div>
                </template>
                <div v-else class="mr-story-day-empty">{{ t('monthly.dayEmpty') }}</div>
              </div>

              <div class="mr-story-mini-grid">
                <div class="mr-story-mini">
                  <span>{{ t('monthly.kpiActiveDays') }}</span>
                  <strong>{{ t('monthly.daysCount', { count: report.activeDays }) }}</strong>
                </div>
                <div class="mr-story-mini">
                  <span>{{ t('monthly.kpiStreak') }}</span>
                  <strong>{{ t('monthly.daysCount', { count: report.longestStreak }) }}</strong>
                </div>
                <div class="mr-story-mini">
                  <span>{{ t('monthly.kpiAvgDay') }}</span>
                  <strong>{{ formatMinutesValue(report.avgMinutesPerActiveDay) }}</strong>
                </div>
                <div class="mr-story-mini">
                  <span>{{ t('monthly.peakDay') }}</span>
                  <strong>{{ report.peakDay ? formatDayLabel(report.peakDay) : '—' }}</strong>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Chapter 03: Favorites -->
        <section v-if="chapter === 2" class="mr-story-chapter" data-monthly-narrative-favorites>
          <h3 class="mr-chapter-title">{{ t('monthly.narrativeFavoritesTitle') }}</h3>

          <div
            v-if="topArtistsSlice.length || topSongsSlice.length"
            class="mr-story-favorites"
          >
            <div v-if="report.topArtist" class="mr-story-artist-panel">
              <div class="mr-story-artist-badge">{{ topArtistInitial }}</div>
              <div class="mr-story-artist-line">{{ narrativeTopArtistLine }}</div>
              <div class="mr-story-artist-meta tabular-nums">
                {{ report.topArtist.count }}× · {{ artistSharePct(report.topArtist.share) }}%
              </div>
              <div class="mr-story-artist-list">
                <div
                  v-for="(artist, idx) in topArtistsSlice.slice(0, 4)"
                  :key="artist.name"
                  class="mr-story-artist-row"
                >
                  <span class="mr-story-artist-rank">{{ idx + 1 }}</span>
                  <span class="truncate flex-1">{{ artist.name }}</span>
                  <span class="tabular-nums">{{ artist.count }}×</span>
                </div>
              </div>
            </div>

            <div v-if="topSongsSlice.length" class="mr-story-songs-panel">
              <div class="mr-story-top-song-line">{{ narrativeTopSongLine }}</div>
              <div class="space-y-1.5">
                <button
                  v-for="(item, idx) in topSongsSlice"
                  :key="item.key"
                  type="button"
                  class="mr-story-song-row"
                  @click="playStatSong(item)"
                >
                  <span class="mr-story-song-rank">{{ idx + 1 }}</span>
                  <div class="mr-story-song-cover">
                    <img v-if="item.coverUrl" :src="item.coverUrl" alt="" />
                    <Icon v-else :icon="iconMusic" class="w-4 h-4 text-[var(--text-tertiary)]" />
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="text-[12.5px] font-bold text-[var(--text-primary)] truncate">
                      {{ item.title }}
                    </div>
                    <div class="text-[10.5px] text-[var(--text-secondary)] truncate mt-0.5">
                      {{ item.artist }}
                    </div>
                  </div>
                  <span class="text-[10.5px] font-semibold am-accent-text tabular-nums shrink-0">
                    {{ t('stats.playCount', { count: item.count }) }}
                  </span>
                  <Icon :icon="iconPlayerPlayFilled" class="w-3.5 h-3.5 text-[var(--text-tertiary)] shrink-0" />
                </button>
              </div>
            </div>
          </div>
          <div v-else class="mr-story-empty-note">{{ t('monthly.noRanking') }}</div>
        </section>

        <!-- Chapter 04: Closing -->
        <section v-if="chapter === 3" class="mr-story-chapter mr-story-closing" data-monthly-narrative-closing>
          <h3 class="mr-chapter-title">{{ t('monthly.narrativeClosingTitle') }}</h3>
          <p v-if="narrativeTopSongLine" class="mr-chapter-copy">{{ narrativeTopSongLine }}</p>
          <div class="mr-story-closing-meta">
            <span class="tabular-nums">
              {{ formatDurationFromSeconds(report.totalSeconds) }} ·
              {{ t('monthly.playsCount', { count: report.totalPlays }) }}
            </span>
            <span class="inline-flex items-center gap-1 font-semibold" :class="comparison.cls">
              <Icon :icon="comparison.icon" class="w-3.5 h-3.5 shrink-0" />
              <span>{{ comparison.text }}</span>
            </span>
          </div>
        </section>
      </div>
    </div>

    <!-- Hero Summary -->
    <div v-if="!isNarrative" class="mr-hero rounded-[18px] p-4 relative overflow-hidden" data-monthly-hero>
      <div class="flex items-start justify-between gap-3 relative z-10">
        <div class="min-w-0">
          <div class="text-[11px] font-semibold text-[var(--text-secondary)]">
            {{ t('monthly.totalListen') }}
          </div>
          <div
            class="text-[26px] sm:text-[28px] font-extrabold tracking-tight text-[var(--text-primary)] tabular-nums leading-tight mt-1"
            data-monthly-total
          >
            {{ formatDurationFromSeconds(report.totalSeconds) }}
          </div>
          <div class="text-[11.5px] text-[var(--text-secondary)] mt-1.5 tabular-nums">
            {{
              t('monthly.heroSub', {
                plays: report.totalPlays,
                days: report.activeDays,
                total: report.daysInMonth,
              })
            }}
          </div>
        </div>
        <span
          class="w-10 h-10 rounded-[13px] bg-[var(--bg-card)]/70 border border-[var(--hairline)] inline-flex items-center justify-center text-[var(--accent)] shrink-0"
          aria-hidden="true"
        >
          <Icon :icon="iconHeadphones" class="w-5 h-5" />
        </span>
      </div>

      <div
        v-if="report.hasActivity"
        class="mt-3 inline-flex items-center gap-1.5 text-[11.5px] font-semibold relative z-10"
        :class="comparison.cls"
      >
        <Icon :icon="comparison.icon" class="w-3.5 h-3.5 shrink-0" />
        <span>{{ comparison.text }}</span>
      </div>
    </div>

    <!-- Empty State -->
    <div
      v-if="!isNarrative && !report.hasActivity"
      class="rounded-[16px] border border-dashed border-[var(--hairline)] px-4 py-6 text-center space-y-2"
      data-monthly-empty-state
    >
      <span
        class="w-11 h-11 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] inline-flex items-center justify-center"
      >
        <Icon :icon="iconMusic" class="w-5 h-5" />
      </span>
      <div class="text-[13.5px] font-bold text-[var(--text-primary)]">
        {{ t('monthly.emptyTitle') }}
      </div>
      <div class="text-[11.5px] text-[var(--text-secondary)] leading-relaxed max-w-[260px] mx-auto">
        {{ t('monthly.emptyDesc') }}
      </div>
    </div>

    <template v-if="!isNarrative && report.hasActivity">
      <!-- KPI Tiles -->
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2" data-monthly-kpis>
        <div class="rounded-[14px] bg-[var(--bg-subtle)]/55 px-2.5 py-2.5 text-center min-w-0">
          <div class="text-[14px] font-bold text-[var(--text-primary)] tabular-nums leading-tight truncate">
            {{ report.totalPlays }}
          </div>
          <div class="text-[10.5px] text-[var(--text-secondary)] mt-1 truncate">
            {{ t('monthly.kpiPlays') }}
          </div>
        </div>
        <div class="rounded-[14px] bg-[var(--bg-subtle)]/55 px-2.5 py-2.5 text-center min-w-0">
          <div class="text-[14px] font-bold text-[var(--text-primary)] tabular-nums leading-tight truncate">
            {{ t('monthly.daysCount', { count: report.activeDays }) }}
          </div>
          <div class="text-[10.5px] text-[var(--text-secondary)] mt-1 truncate">
            {{ t('monthly.kpiActiveDays') }}
          </div>
        </div>
        <div class="rounded-[14px] bg-[var(--bg-subtle)]/55 px-2.5 py-2.5 text-center min-w-0">
          <div class="text-[14px] font-bold text-[var(--text-primary)] tabular-nums leading-tight truncate">
            {{ t('monthly.daysCount', { count: report.longestStreak }) }}
          </div>
          <div class="text-[10.5px] text-[var(--text-secondary)] mt-1 truncate">
            {{ t('monthly.kpiStreak') }}
          </div>
        </div>
        <div class="rounded-[14px] bg-[var(--bg-subtle)]/55 px-2.5 py-2.5 text-center min-w-0">
          <div class="text-[13.5px] font-bold text-[var(--text-primary)] tabular-nums leading-tight truncate">
            {{ formatMinutesValue(report.avgMinutesPerActiveDay) }}
          </div>
          <div class="text-[10.5px] text-[var(--text-secondary)] mt-1 truncate">
            {{ t('monthly.kpiAvgDay') }}
          </div>
        </div>
      </div>

      <!-- Calendar Heatmap + Rhythm Insights -->
      <div class="grid grid-cols-1 sm:grid-cols-[minmax(0,300px)_minmax(0,1fr)] gap-3.5">
        <!-- Calendar -->
        <div
          class="rounded-[16px] bg-[var(--bg-subtle)]/35 border border-[var(--hairline)] p-3.5 space-y-2.5"
          data-monthly-calendar
        >
          <div class="flex items-center justify-between gap-2">
            <div class="text-[12.5px] font-bold text-[var(--text-primary)]">
              {{ t('monthly.calendarTitle') }}
            </div>
            <span class="text-[10px] text-[var(--text-tertiary)] truncate">
              {{ t('monthly.calendarHint') }}
            </span>
          </div>

          <div class="grid grid-cols-7 gap-1 text-center" aria-hidden="true">
            <span
              v-for="label in weekdayLabels"
              :key="label"
              class="text-[9.5px] font-semibold text-[var(--text-tertiary)] py-0.5"
            >
              {{ label }}
            </span>
          </div>

          <div class="grid grid-cols-7 gap-1" data-monthly-heatmap>
            <template v-for="cell in calendarCells" :key="cell.key">
              <div
                v-if="!cell.day"
                class="mr-day-cell mr-day-empty"
                aria-hidden="true"
              />
              <button
                v-else
                type="button"
                class="mr-day-cell"
                :class="dayCellClass(cell.day)"
                :disabled="cell.day.isFuture"
                :aria-label="dayAriaLabel(cell.day)"
                :title="dayAriaLabel(cell.day)"
                @click="selectDay(cell.day)"
              >
                {{ cell.day.day }}
              </button>
            </template>
          </div>

          <div class="flex items-center justify-between gap-2 pt-0.5">
            <div class="flex items-center gap-1 text-[9.5px] text-[var(--text-tertiary)]">
              <span>{{ t('monthly.legendLess') }}</span>
              <span class="w-2.5 h-2.5 rounded-[3px] mr-legend-0" />
              <span class="w-2.5 h-2.5 rounded-[3px] mr-legend-1" />
              <span class="w-2.5 h-2.5 rounded-[3px] mr-legend-2" />
              <span class="w-2.5 h-2.5 rounded-[3px] mr-legend-3" />
              <span class="w-2.5 h-2.5 rounded-[3px] mr-legend-4" />
              <span>{{ t('monthly.legendMore') }}</span>
            </div>
          </div>

          <div
            v-if="selectedDay"
            class="rounded-[11px] bg-[var(--bg-card)] border border-[var(--hairline)] px-2.5 py-2 flex items-center justify-between gap-2"
            data-monthly-selected-day
          >
            <span class="text-[11px] font-semibold text-[var(--text-primary)] truncate">
              {{ formatDayLabel(selectedDay) }}
            </span>
            <span
              v-if="selectedDay.hasActivity"
              class="text-[10.5px] font-bold am-accent-text tabular-nums whitespace-nowrap"
            >
              {{ formatDurationFromSeconds(selectedDay.seconds) }} ·
              {{ t('monthly.playsCount', { count: selectedDay.plays }) }}
            </span>
            <span v-else class="text-[10.5px] text-[var(--text-tertiary)] whitespace-nowrap">
              {{ t('monthly.dayEmpty') }}
            </span>
          </div>
        </div>

        <!-- Rhythm Insights -->
        <div
          class="rounded-[16px] bg-[var(--bg-subtle)]/35 border border-[var(--hairline)] p-3.5 space-y-3"
          data-monthly-rhythm
        >
          <div class="text-[12.5px] font-bold text-[var(--text-primary)]">
            {{ t('monthly.rhythmTitle') }}
          </div>

          <div class="grid grid-cols-2 gap-2">
            <div class="rounded-[13px] bg-[var(--bg-card)]/70 border border-[var(--hairline)] p-2.5 min-w-0">
              <div class="flex items-center gap-1.5 text-[10.5px] font-semibold text-[var(--text-secondary)]">
                <Icon :icon="iconClock" class="w-3.5 h-3.5 text-[#0284c7] shrink-0" />
                <span class="truncate">{{ t('monthly.peakHour') }}</span>
              </div>
              <div class="text-[13.5px] font-bold text-[var(--text-primary)] tabular-nums mt-1 truncate">
                {{ peakHourRange || '—' }}
              </div>
              <div class="text-[10px] text-[var(--text-tertiary)] mt-0.5 truncate">
                {{
                  report.peakHour
                    ? t('monthly.peakHourSub', {
                        dur: formatDurationFromSeconds(report.peakHour.seconds),
                        plays: t('monthly.playsCount', { count: report.peakHour.plays }),
                      })
                    : '—'
                }}
              </div>
            </div>

            <div class="rounded-[13px] bg-[var(--bg-card)]/70 border border-[var(--hairline)] p-2.5 min-w-0">
              <div class="flex items-center gap-1.5 text-[10.5px] font-semibold text-[var(--text-secondary)]">
                <Icon :icon="iconFlame" class="w-3.5 h-3.5 text-[#ff375f] shrink-0" />
                <span class="truncate">{{ t('monthly.weekdayPeak') }}</span>
              </div>
              <div class="text-[13.5px] font-bold text-[var(--text-primary)] mt-1 truncate">
                {{ peakWeekdayLabel || '—' }}
              </div>
              <div class="text-[10px] text-[var(--text-tertiary)] mt-0.5 truncate">
                {{
                  report.busiestWeekday
                    ? t('monthly.weekdayPeakSub', {
                        dur: formatDurationFromSeconds(report.busiestWeekday.seconds),
                        plays: t('monthly.playsCount', { count: report.busiestWeekday.plays }),
                      })
                    : '—'
                }}
              </div>
            </div>

            <div class="rounded-[13px] bg-[var(--bg-card)]/70 border border-[var(--hairline)] p-2.5 min-w-0">
              <div class="flex items-center gap-1.5 text-[10.5px] font-semibold text-[var(--text-secondary)]">
                <Icon :icon="iconTrophy" class="w-3.5 h-3.5 text-[#d97706] shrink-0" />
                <span class="truncate">{{ t('monthly.peakDay') }}</span>
              </div>
              <div class="text-[13.5px] font-bold text-[var(--text-primary)] mt-1 truncate">
                {{ report.peakDay ? formatDayLabel(report.peakDay) : '—' }}
              </div>
              <div class="text-[10px] text-[var(--text-tertiary)] mt-0.5 truncate">
                {{
                  report.peakDay
                    ? t('monthly.peakDaySub', {
                        dur: formatDurationFromSeconds(report.peakDay.seconds),
                        plays: t('monthly.playsCount', { count: report.peakDay.plays }),
                      })
                    : '—'
                }}
              </div>
            </div>

            <div class="rounded-[13px] bg-[var(--bg-card)]/70 border border-[var(--hairline)] p-2.5 min-w-0">
              <div class="flex items-center gap-1.5 text-[10.5px] font-semibold text-[var(--text-secondary)]">
                <Icon :icon="personaIcon" class="w-3.5 h-3.5 text-[#8b5cf6] shrink-0" />
                <span class="truncate">{{ t('monthly.persona') }}</span>
              </div>
              <div class="text-[13.5px] font-bold text-[var(--text-primary)] mt-1 truncate">
                {{ personaLabel }}
              </div>
              <div class="text-[10px] text-[var(--text-tertiary)] mt-0.5 truncate">
                {{ t('monthly.personaSub', { pct: personaSharePct }) }}
              </div>
            </div>
          </div>

          <!-- 24-Hour Rhythm Bars -->
          <div class="pt-0.5">
            <div class="flex items-center justify-between gap-2 text-[10px] text-[var(--text-tertiary)]">
              <span>{{ t('monthly.hourlyTitle') }}</span>
              <span v-if="peakHourRange" class="tabular-nums">{{ peakHourRange }}</span>
            </div>
            <div class="mr-hours-grid h-[54px] items-end mt-1.5" data-monthly-hours>
              <div
                v-for="item in report.hours"
                :key="item.hour"
                class="h-full flex items-end"
                :title="`${item.label} ${formatDurationFromSeconds(item.seconds)}`"
              >
                <span
                  :class="hourBarClass(item)"
                  :style="{ height: hourBarHeight(item.seconds) }"
                />
              </div>
            </div>
            <div class="flex items-center justify-between mt-1 text-[9.5px] text-[var(--text-tertiary)] tabular-nums">
              <span>00:00</span>
              <span>06:00</span>
              <span>12:00</span>
              <span>18:00</span>
              <span>23:00</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Top Artists -->
      <div
        v-if="topArtistsSlice.length"
        class="rounded-[16px] bg-[var(--bg-subtle)]/35 border border-[var(--hairline)] p-3.5 space-y-2.5"
        data-monthly-top-artists
      >
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 text-[12.5px] font-bold text-[var(--text-primary)]">
            <Icon :icon="iconUser" class="w-3.5 h-3.5 text-[#d97706]" />
            <span>{{ t('monthly.topArtistsTitle') }}</span>
          </div>
          <span class="text-[10.5px] text-[var(--text-tertiary)] tabular-nums">
            {{ report.totalArtists }}
          </span>
        </div>
        <div class="space-y-2">
          <div
            v-for="(artist, idx) in topArtistsSlice"
            :key="artist.name"
            class="flex items-center gap-2.5"
          >
            <span
              class="w-5 h-5 rounded-[6px] inline-flex items-center justify-center text-[10.5px] font-extrabold tabular-nums shrink-0"
              :class="
                idx === 0
                  ? 'bg-[#ff3b30]/14 text-[#ff3b30]'
                  : idx === 1
                    ? 'bg-[#ff9500]/14 text-[#e08200]'
                    : idx === 2
                      ? 'bg-[#f59e0b]/14 text-[#d97706]'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
              "
            >
              {{ idx + 1 }}
            </span>
            <span class="text-[12px] font-semibold text-[var(--text-primary)] truncate w-[84px] sm:w-[120px] shrink-0">
              {{ artist.name }}
            </span>
            <div class="flex-1 h-1.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden min-w-0">
              <div
                class="h-full rounded-full mr-rank-fill"
                :style="{ width: `${artistBarPct(artist.count)}%` }"
              />
            </div>
            <span class="text-[10.5px] font-semibold text-[var(--text-secondary)] tabular-nums shrink-0 w-[72px] text-right">
              {{ artist.count }}× · {{ artistSharePct(artist.share) }}%
            </span>
          </div>
        </div>
      </div>

      <!-- Top Songs -->
      <div
        v-if="topSongsSlice.length"
        class="rounded-[16px] bg-[var(--bg-subtle)]/35 border border-[var(--hairline)] p-3.5 space-y-2.5"
        data-monthly-top-songs
      >
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 text-[12.5px] font-bold text-[var(--text-primary)]">
            <Icon :icon="iconMusic" class="w-3.5 h-3.5 am-accent-text" />
            <span>{{ t('monthly.topSongsTitle') }}</span>
          </div>
          <span class="text-[10.5px] text-[var(--text-tertiary)]">{{ t('monthly.tapToPlay') }}</span>
        </div>
        <div class="space-y-1.5">
          <button
            v-for="(item, idx) in topSongsSlice"
            :key="item.key"
            type="button"
            class="w-full flex items-center gap-2.5 p-2 rounded-[14px] bg-[var(--bg-card)]/60 border-0 text-left cursor-pointer am-tap"
            @click="playStatSong(item)"
          >
            <span
              class="w-5 h-5 rounded-[6px] inline-flex items-center justify-center text-[10.5px] font-extrabold tabular-nums shrink-0"
              :class="
                idx === 0
                  ? 'bg-[#ff3b30]/14 text-[#ff3b30]'
                  : idx === 1
                    ? 'bg-[#ff9500]/14 text-[#e08200]'
                    : idx === 2
                      ? 'bg-[#f59e0b]/14 text-[#d97706]'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
              "
            >
              {{ idx + 1 }}
            </span>
            <div class="w-9 h-9 rounded-[9px] overflow-hidden bg-[var(--bg-subtle)] border border-[var(--hairline)] shrink-0 flex items-center justify-center">
              <img v-if="item.coverUrl" :src="item.coverUrl" class="w-full h-full object-cover" alt="" />
              <Icon v-else :icon="iconMusic" class="w-4 h-4 text-[var(--text-tertiary)]" />
            </div>
            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex items-center justify-between gap-2">
                <span class="text-[12.5px] font-bold text-[var(--text-primary)] truncate">
                  {{ item.title }}
                </span>
                <span class="text-[10.5px] font-semibold am-accent-text tabular-nums shrink-0">
                  {{ t('stats.playCount', { count: item.count }) }}
                </span>
              </div>
              <div class="text-[10.5px] text-[var(--text-secondary)] truncate leading-none">
                {{ item.artist }}
              </div>
              <div class="h-1 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                <div
                  class="h-full rounded-full mr-rank-fill"
                  :style="{ width: `${songBarPct(item.count)}%` }"
                />
              </div>
            </div>
            <Icon :icon="iconPlayerPlayFilled" class="w-3.5 h-3.5 text-[var(--text-tertiary)] shrink-0" />
          </button>
        </div>
      </div>

      <div
        v-if="!topArtistsSlice.length && !topSongsSlice.length"
        class="rounded-[14px] border border-dashed border-[var(--hairline)] px-3 py-3 text-center text-[11px] text-[var(--text-tertiary)]"
      >
        {{ t('monthly.noRanking') }}
      </div>
    </template>
  </section>
</template>

<style scoped>
.mr-hero {
  background:
    radial-gradient(120% 120% at 100% 0%, rgba(var(--accent-rgb, 52, 86, 190), 0.18) 0%, rgba(var(--accent-rgb, 52, 86, 190), 0) 52%),
    linear-gradient(135deg, rgba(var(--accent-rgb, 52, 86, 190), 0.12) 0%, rgba(255, 55, 95, 0.07) 100%);
  border: 1px solid var(--hairline);
}

.mr-day-cell {
  height: 32px;
  border-radius: 9px;
  border: 0;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  transition: transform 0.16s ease, box-shadow 0.16s ease;
}

button.mr-day-cell {
  cursor: pointer;
}

button.mr-day-cell:active {
  transform: scale(0.94);
}

.mr-day-cell:disabled {
  cursor: default;
}

.mr-day-empty {
  background: transparent;
}

.mr-day-future {
  opacity: 0.28;
}

.mr-day-today {
  box-shadow: inset 0 0 0 1px var(--accent);
}

.mr-day-selected {
  box-shadow: inset 0 0 0 2px var(--accent), 0 0 0 1px var(--accent);
}

.mr-heat-0 {
  background: var(--bg-subtle);
}

.mr-heat-1 {
  background: rgba(var(--accent-rgb, 52, 86, 190), 0.16);
}

.mr-heat-2 {
  background: rgba(var(--accent-rgb, 52, 86, 190), 0.32);
}

.mr-heat-3 {
  background: rgba(var(--accent-rgb, 52, 86, 190), 0.54);
  color: #ffffff;
}

.mr-heat-4 {
  background: rgba(var(--accent-rgb, 52, 86, 190), 0.82);
  color: #ffffff;
}

.mr-legend-0 {
  background: var(--bg-subtle);
}

.mr-legend-1 {
  background: rgba(var(--accent-rgb, 52, 86, 190), 0.16);
}

.mr-legend-2 {
  background: rgba(var(--accent-rgb, 52, 86, 190), 0.32);
}

.mr-legend-3 {
  background: rgba(var(--accent-rgb, 52, 86, 190), 0.54);
}

.mr-legend-4 {
  background: rgba(var(--accent-rgb, 52, 86, 190), 0.82);
}

.mr-hours-grid {
  display: grid;
  grid-template-columns: repeat(24, minmax(0, 1fr));
  gap: 2px;
}

.mr-hour-bar {
  display: block;
  width: 100%;
  border-radius: 4px 4px 2px 2px;
  background: var(--accent);
  opacity: 0.42;
  transition: height 0.24s ease;
}

.mr-hour-peak {
  opacity: 0.96;
}

.mr-rank-fill {
  background: var(--accent);
  opacity: 0.72;
  transition: width 0.28s ease;
}

/* ---- Desktop Narrative Edition (Apple Music Replay-style chapters) ---- */
.mr-narrative-card {
  overflow: hidden;
  outline: none;
  scroll-margin: 16px 0 108px;
  background: var(--dt-canvas-bg, var(--bg-card));
  border: 1px solid var(--dt-panel-border, var(--hairline));
  border-radius: var(--dt-radius-group, 20px);
  box-shadow: var(--dt-card-shadow, none);
}

.mr-archive-row, .mr-book-header { padding: 15px 24px; }
.mr-book-back, .mr-book-tabs button {
  padding: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: none;
  background: transparent;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-secondary);
  cursor: pointer;
}
.mr-book { padding: 0 24px 20px; }
.mr-book-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  margin: 0 0 22px;
}
.mr-book-tabs button {
  border-top: 3px solid var(--hairline);
  padding-top: 10px;
  text-align: left;
}
.mr-book-back:hover, .mr-book-tabs button:hover, .mr-book-tabs [aria-current] {
  color: var(--accent);
  border-color: currentColor;
}
.mr-book-page { display: grid; gap: 24px; align-items: stretch; }
.mr-book-page > * { min-width: 0; }
.mr-book-header { flex-wrap: wrap; }
.mr-book-date { flex: 1; font-size: 13px; color: var(--text-secondary); }
.mr-book-next {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  border: none;
  cursor: pointer;
  padding: 7px 15px;
  color: var(--accent-fg);
  background: var(--accent);
  border-radius: 22px;
  font-size: 12px;
  font-weight: 650;
}
@media (prefers-reduced-motion: no-preference) {
  .mr-book-page { animation: mr-open .33s ease-out; }
  @keyframes mr-open { from { opacity: 0; transform: translateY(8px); } }
}
@container dtstage (min-width: 830px) {
  .mr-story-hero { grid-column: 1; }
  .mr-story-hero + .mr-story-chapter { grid-column: 2 / span 2; }
  .mr-book-intro { grid-template-columns: 1.2fr 1fr 1fr; }
}
@container dtstage (max-width: 620px) {
  .mr-archive-row, .mr-book-header { padding: 12px 16px; }
  .mr-book { padding: 0 16px 16px; }
  .mr-book-tabs { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
}

@media (max-height: 720px) {
  .mr-book-header { padding-block: 10px; }
  .mr-book { padding-bottom: 14px; }
  .mr-book-tabs { margin-bottom: 12px; }
  .mr-book-tabs button { padding-top: 6px; }
  .mr-book .mr-story-calendar-layout, .mr-book .mr-story-favorites { margin-top: 10px; }
  .mr-book .mr-story-calendar-panel { padding: 10px; gap: 4px; }
  .mr-book .mr-day-cell { height: 26px; }
  .mr-book .mr-story-song-row { padding-block: 5px; }
}
.mr-story-hero {
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: center;
  border-radius: var(--dt-radius-panel, 16px);
  border: 1px solid var(--hairline);
  background:
    radial-gradient(120% 120% at 100% 0%, rgba(var(--accent-rgb, 52, 86, 190), 0.16) 0%, rgba(var(--accent-rgb, 52, 86, 190), 0) 54%),
    linear-gradient(135deg, rgba(var(--accent-rgb, 52, 86, 190), 0.1) 0%, rgba(255, 55, 95, 0.06) 100%);
  padding: var(--dt-space-5, 24px);
}

.mr-story-eyebrow {
  font-size: var(--dt-text-caption, 11px);
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-secondary);
}

.mr-story-lead {
  margin-top: var(--dt-space-4, 16px);
  font-size: var(--dt-text-body, 13px);
  color: var(--text-secondary);
}

.mr-story-number {
  margin-top: 4px;
  font-size: clamp(34px, 4.2vw, 46px);
  line-height: 1.05;
  font-weight: 800;
  letter-spacing: -0.035em;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

.mr-story-sub {
  margin-top: 10px;
  font-size: 12px;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.mr-story-compare {
  margin-top: 14px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
}

.mr-chapter-title {
  margin: 6px 0 0;
  font-size: var(--dt-text-section-title, 19px);
  line-height: 1.25;
  font-weight: 700;
  letter-spacing: -0.018em;
  color: var(--text-primary);
}

.mr-chapter-copy {
  margin: 6px 0 0;
  font-size: var(--dt-text-body, 13px);
  line-height: 1.55;
  color: var(--text-secondary);
}

.mr-story-insight-grid {
  margin-top: 16px;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 10px;
}

.mr-story-insight {
  background: var(--bg-subtle);
  border: 1px solid var(--hairline);
  border-radius: var(--dt-radius-card, 12px);
  padding: 12px;
  min-width: 0;
}

.mr-story-insight-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--text-secondary);
}

.mr-story-insight-value {
  margin-top: 6px;
  font-size: 16px;
  font-weight: 700;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mr-story-insight-sub {
  margin-top: 4px;
  font-size: 10px;
  color: var(--text-tertiary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mr-story-hours {
  margin-top: 18px;
}

.mr-story-hours-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 10.5px;
  color: var(--text-tertiary);
}

.mr-story-hours-axis {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 4px;
  font-size: 9.5px;
  color: var(--text-tertiary);
  font-variant-numeric: tabular-nums;
}

.mr-story-calendar-layout {
  margin-top: 16px;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 16px;
  align-items: start;
}

.mr-story-calendar-panel {
  background: var(--bg-subtle);
  border: 1px solid var(--hairline);
  border-radius: var(--dt-radius-card, 12px);
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mr-story-calendar-side {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.mr-story-day-card {
  background: var(--bg-subtle);
  border: 1px solid var(--hairline);
  border-radius: var(--dt-radius-card, 12px);
  padding: 14px 16px;
}

.mr-story-day-date {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}

.mr-story-day-duration {
  margin-top: 6px;
  font-size: 24px;
  font-weight: 800;
  letter-spacing: -0.025em;
  color: var(--text-primary);
}

.mr-story-day-meta {
  margin-top: 4px;
  font-size: 11px;
  color: var(--text-secondary);
}

.mr-story-day-empty {
  margin-top: 8px;
  font-size: 12px;
  color: var(--text-tertiary);
}

.mr-story-mini-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.mr-story-mini {
  background: var(--bg-subtle);
  border: 1px solid var(--hairline);
  border-radius: 10px;
  padding: 10px 12px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.mr-story-mini span {
  font-size: 10px;
  color: var(--text-tertiary);
}

.mr-story-mini strong {
  font-size: 13px;
  font-weight: 700;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mr-story-favorites {
  margin-top: 16px;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 16px;
}

.mr-story-artist-panel {
  background: var(--bg-subtle);
  border: 1px solid var(--hairline);
  border-radius: var(--dt-radius-card, 12px);
  padding: 16px;
  min-width: 0;
}

.mr-story-artist-badge {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 19px;
  font-weight: 800;
  color: #ffffff;
  background: var(--accent);
  box-shadow: 0 8px 20px rgba(var(--accent-rgb, 52, 86, 190), 0.28);
}

.mr-story-artist-line {
  margin-top: 12px;
  font-size: 16px;
  line-height: 1.3;
  font-weight: 700;
  color: var(--text-primary);
}

.mr-story-artist-meta {
  margin-top: 4px;
  font-size: 11px;
  color: var(--text-secondary);
}

.mr-story-artist-list {
  margin-top: 14px;
  border-top: 0.5px solid var(--hairline);
  padding-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.mr-story-artist-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.mr-story-artist-rank,
.mr-story-song-rank {
  width: 18px;
  height: 18px;
  border-radius: 5px;
  background: var(--bg-subtle);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 700;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.mr-story-songs-panel {
  min-width: 0;
}

.mr-story-top-song-line {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 8px;
}

.mr-story-song-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.mr-story-song-row:hover {
  background: var(--bg-subtle);
}

.mr-story-song-cover {
  width: 36px;
  height: 36px;
  border-radius: var(--dt-radius-thumb, 8px);
  overflow: hidden;
  background: var(--bg-subtle);
  border: 1px solid var(--hairline);
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.mr-story-song-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.mr-story-closing {
  text-align: center;
  padding: 64px 24px;
  background: linear-gradient(115deg, rgba(225, 27, 59, .09), rgba(247, 163, 53, .12));
  border-radius: 16px;
}
.mr-story-closing .mr-chapter-title { font-size: clamp(22px, 3cqw, 36px); }
.mr-story-closing .mr-story-closing-meta { justify-content: center; margin-top: 24px; }

.mr-story-closing-meta {
  margin-top: 12px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.mr-story-empty-note {
  margin-top: 14px;
  border: 1px dashed var(--hairline);
  border-radius: var(--dt-radius-card, 12px);
  padding: 14px;
  text-align: center;
  font-size: 11.5px;
  color: var(--text-tertiary);
}
</style>
