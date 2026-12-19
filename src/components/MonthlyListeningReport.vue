<script setup lang="ts">
import { computed, ref, watch } from 'vue';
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
import { echoSystem } from '@/native/echoSystem';
import {
  buildMonthlyReport,
  formatMonthKey,
  listAvailableMonthKeys,
  parseMonthKey,
  type MonthlyReportDay,
  type MonthlyReportHour,
} from '@/utils/monthlyReport';

const stats = useStatsStore();
const player = usePlayerStore();
const ui = useUiStore();
const { t, effectiveLocale } = useI18n();

const MONTH_NAMES_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const MONTH_SHORT_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY_LABELS: Record<'zh-CN' | 'zh-TW' | 'en', string[]> = {
  'zh-CN': ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],
  'zh-TW': ['週日', '週一', '週二', '週三', '週四', '週五', '週六'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
};

const weekdayLabels = computed(() => WEEKDAY_LABELS[effectiveLocale.value] || WEEKDAY_LABELS['zh-CN']);

const selectedMonthKey = ref(formatMonthKey(new Date()));
const availableMonthKeys = computed(() => listAvailableMonthKeys(stats.monthly, new Date()));

watch(
  availableMonthKeys,
  (keys) => {
    if (!keys.length) return;
    if (!keys.includes(selectedMonthKey.value)) {
      selectedMonthKey.value = keys[0];
    }
  },
  { immediate: true },
);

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
  selectedMonthKey.value = availableMonthKeys.value[selectedMonthIndex.value + 1];
}

function goNextMonth() {
  if (!canGoNext.value) return;
  echoSystem.haptic('selection');
  selectedMonthKey.value = availableMonthKeys.value[selectedMonthIndex.value - 1];
}

const report = computed(() =>
  buildMonthlyReport(stats.monthly, selectedMonthKey.value, {
    referenceDate: new Date(),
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
  const parsed = parseMonthKey(monthKey);
  if (!parsed) return monthKey;
  if (effectiveLocale.value === 'en') {
    return `${MONTH_NAMES_EN[parsed.month - 1]} ${parsed.year}`;
  }
  return `${parsed.year}年${parsed.month}月`;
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
</script>

<template>
  <section
    class="rounded-[24px] bg-[var(--bg-card)] border border-[var(--hairline)] p-4 shadow-xs space-y-4"
    data-monthly-report-card
  >
    <!-- Header -->
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <span
          class="w-7 h-7 rounded-[9px] bg-[#3456be]/12 am-accent-text inline-flex items-center justify-center shrink-0"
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
    </div>

    <!-- Month Navigator -->
    <div class="flex items-center justify-between gap-2" data-monthly-month-nav>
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

      <span
        v-if="report.isCurrentMonth"
        class="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[#3456be]/12 am-accent-text whitespace-nowrap"
      >
        {{ t('monthly.currentMonthBadge') }}
      </span>
    </div>

    <!-- Hero Summary -->
    <div class="mr-hero rounded-[18px] p-4 relative overflow-hidden" data-monthly-hero>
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
          class="w-10 h-10 rounded-[13px] bg-[var(--bg-card)]/70 border border-[var(--hairline)] inline-flex items-center justify-center text-[#3456be] shrink-0"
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
      v-if="!report.hasActivity"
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

    <template v-else>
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
    radial-gradient(120% 120% at 100% 0%, rgba(52, 86, 190, 0.18) 0%, rgba(52, 86, 190, 0) 52%),
    linear-gradient(135deg, rgba(52, 86, 190, 0.12) 0%, rgba(255, 55, 95, 0.07) 100%);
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
  background: rgba(52, 86, 190, 0.16);
}

.mr-heat-2 {
  background: rgba(52, 86, 190, 0.32);
}

.mr-heat-3 {
  background: rgba(52, 86, 190, 0.54);
  color: #ffffff;
}

.mr-heat-4 {
  background: rgba(52, 86, 190, 0.82);
  color: #ffffff;
}

.mr-legend-0 {
  background: var(--bg-subtle);
}

.mr-legend-1 {
  background: rgba(52, 86, 190, 0.16);
}

.mr-legend-2 {
  background: rgba(52, 86, 190, 0.32);
}

.mr-legend-3 {
  background: rgba(52, 86, 190, 0.54);
}

.mr-legend-4 {
  background: rgba(52, 86, 190, 0.82);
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
</style>
