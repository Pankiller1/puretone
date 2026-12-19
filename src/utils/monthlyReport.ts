import type { SongPlayStat, StatBucket } from '@/stores/stats';
import { formatLocalDate, formatLocalMonth } from './date';

/**
 * Monthly listening archive bucket.
 *
 * Each device owns its own monthly buckets (`own` + CRDT `peerShards`), and the
 * store aggregates them additively so Phone + PC monthly reports stay accurate
 * across repeated syncs with zero double-counting.
 */
export interface MonthlyListeningBucket {
  seconds: number;
  plays: number;
  days: Record<string, StatBucket>;
  hours: StatBucket[];
  songs: Record<string, SongPlayStat>;
  artists: Record<string, number>;
}

/** Local history window kept in full detail on this device. */
export const MONTHLY_HISTORY_MONTHS = 12;
export const MONTHLY_TOP_SONGS = 30;
export const MONTHLY_TOP_ARTISTS = 30;

/**
 * Cross-device sync window. Keeps LAN/WebDAV snapshots compact while still
 * sharing recent monthly report details across devices.
 */
export const SYNC_MONTHLY_HISTORY_MONTHS = 3;
export const SYNC_MONTHLY_TOP_SONGS = 10;
export const SYNC_MONTHLY_TOP_ARTISTS = 10;

export interface MonthlyNormalizeOptions {
  maxMonths?: number;
  maxSongs?: number;
  maxArtists?: number;
  stripSongCovers?: boolean;
}

function toNonNegNumber(raw: unknown): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function isMonthKey(raw: unknown): raw is string {
  return typeof raw === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw);
}

function isDateKey(raw: unknown): raw is string {
  return (
    typeof raw === 'string' &&
    /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(raw)
  );
}

export function formatMonthKey(date: Date = new Date()): string {
  return formatLocalMonth(date);
}

export function parseMonthKey(key: string): { year: number; month: number } | null {
  if (!isMonthKey(key)) return null;
  const [year, month] = key.split('-').map((part) => Number(part));
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return null;
  return { year, month };
}

export function shiftMonthKey(key: string, delta: number): string {
  const parsed = parseMonthKey(key);
  if (!parsed) return key;
  const total = parsed.year * 12 + (parsed.month - 1) + Math.round(Number(delta) || 0);
  const year = Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12 + 1;
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function createEmptyHourlyBucket(): StatBucket {
  return { seconds: 0, plays: 0 };
}

export function createEmptyMonthlyBucket(): MonthlyListeningBucket {
  return {
    seconds: 0,
    plays: 0,
    days: {},
    hours: Array.from({ length: 24 }, () => createEmptyHourlyBucket()),
    songs: {},
    artists: {},
  };
}

function normalizeHours(raw: unknown): StatBucket[] {
  const out = Array.from({ length: 24 }, () => createEmptyHourlyBucket());
  if (!Array.isArray(raw)) return out;
  for (let i = 0; i < 24; i += 1) {
    const item = raw[i] as Partial<StatBucket> | undefined;
    if (item && typeof item === 'object') {
      out[i] = {
        seconds: toNonNegNumber(item.seconds),
        plays: toNonNegNumber(item.plays),
      };
    }
  }
  return out;
}

export function trimMonthlySongs(
  songs: Record<string, SongPlayStat>,
  max = MONTHLY_TOP_SONGS,
): Record<string, SongPlayStat> {
  const out: Record<string, SongPlayStat> = {};
  Object.values(songs)
    .sort(
      (a, b) =>
        b.count - a.count ||
        (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0) ||
        String(a.title || '').localeCompare(String(b.title || '')),
    )
    .slice(0, Math.max(0, max))
    .forEach((item) => {
      out[item.key] = item;
    });
  return out;
}

export function trimMonthlyArtists(
  artists: Record<string, number>,
  max = MONTHLY_TOP_ARTISTS,
): Record<string, number> {
  const out: Record<string, number> = {};
  Object.entries(artists)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, Math.max(0, max))
    .forEach(([name, count]) => {
      out[name] = count;
    });
  return out;
}

export function normalizeMonthlyBucket(
  raw: unknown,
  monthKey?: string,
  opts: MonthlyNormalizeOptions = {},
): MonthlyListeningBucket {
  const maxSongs = opts.maxSongs ?? MONTHLY_TOP_SONGS;
  const maxArtists = opts.maxArtists ?? MONTHLY_TOP_ARTISTS;
  const source = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};

  const days: Record<string, StatBucket> = {};
  let daySeconds = 0;
  let dayPlays = 0;
  if (source.days && typeof source.days === 'object') {
    for (const [day, rawBucket] of Object.entries(source.days)) {
      if (!isDateKey(day) || !rawBucket || typeof rawBucket !== 'object') continue;
      if (monthKey && !day.startsWith(`${monthKey}-`)) continue;
      const seconds = toNonNegNumber((rawBucket as any).seconds);
      const plays = toNonNegNumber((rawBucket as any).plays);
      if (seconds <= 0 && plays <= 0) continue;
      days[day] = { seconds, plays };
      daySeconds += seconds;
      dayPlays += plays;
    }
  }

  const hours = normalizeHours(source.hours);

  let songs: Record<string, SongPlayStat> = {};
  if (source.songs && typeof source.songs === 'object') {
    for (const [rawKey, rawItem] of Object.entries(source.songs)) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const item = rawItem as Partial<SongPlayStat>;
      const count = toNonNegNumber(item.count);
      if (count <= 0) continue;
      const key = String(item.key || rawKey || '').trim();
      if (!key) continue;
      const title = String(item.title || '').trim();
      const artist = String(item.artist || '').trim();
      if (!title && !artist) continue;
      songs[key] = {
        key,
        title: title || artist,
        artist: artist || '未知歌手',
        coverUrl: opts.stripSongCovers ? '' : String(item.coverUrl || ''),
        count,
        lastPlayedAt: Math.max(0, Number(item.lastPlayedAt) || 0),
      };
    }
    songs = trimMonthlySongs(songs, maxSongs);
  }

  const artistsRaw: Record<string, number> = {};
  if (source.artists && typeof source.artists === 'object') {
    for (const [rawName, rawCount] of Object.entries(source.artists)) {
      const name = String(rawName || '').trim();
      const count = toNonNegNumber(rawCount);
      if (!name || count <= 0) continue;
      artistsRaw[name] = (artistsRaw[name] || 0) + count;
    }
  }

  return {
    seconds: Math.max(toNonNegNumber(source.seconds), daySeconds),
    plays: Math.max(toNonNegNumber(source.plays), dayPlays),
    days,
    hours,
    songs,
    artists: trimMonthlyArtists(artistsRaw, maxArtists),
  };
}

export function pruneMonthlyBuckets(
  raw: unknown,
  opts: MonthlyNormalizeOptions = {},
): Record<string, MonthlyListeningBucket> {
  const out: Record<string, MonthlyListeningBucket> = {};
  if (!raw || typeof raw !== 'object') return out;
  const maxMonths = Math.max(0, opts.maxMonths ?? MONTHLY_HISTORY_MONTHS);
  if (maxMonths === 0) return out;
  const keys = Object.keys(raw)
    .filter(isMonthKey)
    .sort();
  for (const monthKey of keys.slice(Math.max(0, keys.length - maxMonths))) {
    const bucket = normalizeMonthlyBucket((raw as Record<string, unknown>)[monthKey], monthKey, opts);
    const empty =
      bucket.seconds <= 0 &&
      bucket.plays <= 0 &&
      Object.keys(bucket.days).length === 0 &&
      Object.keys(bucket.songs).length === 0 &&
      Object.keys(bucket.artists).length === 0;
    if (!empty) out[monthKey] = bucket;
  }
  return out;
}

export function trimMonthlyForSync(raw: unknown): Record<string, MonthlyListeningBucket> {
  return pruneMonthlyBuckets(raw, {
    maxMonths: SYNC_MONTHLY_HISTORY_MONTHS,
    maxSongs: SYNC_MONTHLY_TOP_SONGS,
    maxArtists: SYNC_MONTHLY_TOP_ARTISTS,
    stripSongCovers: true,
  });
}

export function mergeMonthlyBucketMax(
  left: MonthlyListeningBucket,
  right: MonthlyListeningBucket,
): MonthlyListeningBucket {
  const days: Record<string, StatBucket> = { ...left.days };
  for (const [day, bucket] of Object.entries(right.days)) {
    const prev = days[day];
    days[day] = prev
      ? {
          seconds: Math.max(prev.seconds, bucket.seconds),
          plays: Math.max(prev.plays, bucket.plays),
        }
      : { ...bucket };
  }

  const hours = left.hours.map((bucket, idx) => {
    const other = right.hours[idx] || createEmptyHourlyBucket();
    return {
      seconds: Math.max(bucket.seconds, other.seconds),
      plays: Math.max(bucket.plays, other.plays),
    };
  });

  const songs: Record<string, SongPlayStat> = {};
  for (const [key, item] of Object.entries(left.songs)) {
    songs[key] = { ...item };
  }
  for (const [key, item] of Object.entries(right.songs)) {
    const prev = songs[key];
    if (!prev) {
      songs[key] = { ...item };
      continue;
    }
    const itemNewer =
      item.count > prev.count ||
      (item.count === prev.count && (item.lastPlayedAt || 0) > (prev.lastPlayedAt || 0));
    const chosen = itemNewer ? item : prev;
    songs[key] = {
      ...chosen,
      key,
      title: chosen.title || prev.title || item.title,
      artist: chosen.artist || prev.artist || item.artist,
      coverUrl: prev.coverUrl || item.coverUrl || chosen.coverUrl || '',
      count: Math.max(prev.count, item.count),
      lastPlayedAt: Math.max(prev.lastPlayedAt || 0, item.lastPlayedAt || 0),
    };
  }

  const artists: Record<string, number> = { ...left.artists };
  for (const [name, count] of Object.entries(right.artists)) {
    artists[name] = Math.max(artists[name] || 0, count);
  }

  return {
    seconds: Math.max(left.seconds, right.seconds),
    plays: Math.max(left.plays, right.plays),
    days,
    hours,
    songs,
    artists,
  };
}

/**
 * Per-device CRDT merge: same device's shard is monotonic, so max() per field
 * converges deterministically and never double-counts repeated syncs.
 */
export function mergeMonthlyMapMax(
  a: unknown,
  b: unknown,
  opts: MonthlyNormalizeOptions = {},
): Record<string, MonthlyListeningBucket> {
  const maxMonths = opts.maxMonths ?? MONTHLY_HISTORY_MONTHS;
  const fullOpts: MonthlyNormalizeOptions = {
    maxMonths: 240,
    maxSongs: 10000,
    maxArtists: 10000,
    stripSongCovers: false,
  };
  const left = pruneMonthlyBuckets(a, fullOpts);
  const right = pruneMonthlyBuckets(b, fullOpts);
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  const out: Record<string, MonthlyListeningBucket> = {};
  for (const monthKey of keys) {
    const l = left[monthKey];
    const r = right[monthKey];
    if (l && r) {
      out[monthKey] = mergeMonthlyBucketMax(l, r);
    } else if (l) {
      out[monthKey] = l;
    } else if (r) {
      out[monthKey] = r;
    }
  }
  return pruneMonthlyBuckets(out, {
    maxMonths,
    maxSongs: opts.maxSongs ?? MONTHLY_TOP_SONGS,
    maxArtists: opts.maxArtists ?? MONTHLY_TOP_ARTISTS,
    stripSongCovers: opts.stripSongCovers,
  });
}

/**
 * Additive aggregation across this device's own buckets and every peer shard.
 */
export function aggregateMonthlyMaps(
  maps: unknown[],
  opts: MonthlyNormalizeOptions = {},
): Record<string, MonthlyListeningBucket> {
  const acc: Record<string, MonthlyListeningBucket> = {};
  for (const rawMap of maps) {
    if (!rawMap || typeof rawMap !== 'object') continue;
    const normalized = pruneMonthlyBuckets(rawMap, {
      maxMonths: 240,
      maxSongs: 10000,
      maxArtists: 10000,
      stripSongCovers: false,
    });
    for (const [monthKey, bucket] of Object.entries(normalized)) {
      const target = acc[monthKey] || createEmptyMonthlyBucket();
      target.seconds += bucket.seconds;
      target.plays += bucket.plays;
      for (const [day, dayBucket] of Object.entries(bucket.days)) {
        const prev = target.days[day];
        target.days[day] = prev
          ? {
              seconds: prev.seconds + dayBucket.seconds,
              plays: prev.plays + dayBucket.plays,
            }
          : { ...dayBucket };
      }
      for (let h = 0; h < 24; h += 1) {
        const bucketHour = bucket.hours[h];
        if (!bucketHour) continue;
        target.hours[h].seconds += bucketHour.seconds;
        target.hours[h].plays += bucketHour.plays;
      }
      for (const [key, item] of Object.entries(bucket.songs)) {
        const prev = target.songs[key];
        if (!prev) {
          target.songs[key] = { ...item, key };
        } else {
          target.songs[key] = {
            ...prev,
            title: prev.title || item.title,
            artist: prev.artist || item.artist,
            coverUrl: prev.coverUrl || item.coverUrl || '',
            count: prev.count + item.count,
            lastPlayedAt: Math.max(prev.lastPlayedAt || 0, item.lastPlayedAt || 0),
          };
        }
      }
      for (const [name, count] of Object.entries(bucket.artists)) {
        target.artists[name] = (target.artists[name] || 0) + count;
      }
      acc[monthKey] = target;
    }
  }
  return pruneMonthlyBuckets(acc, {
    maxMonths: opts.maxMonths ?? MONTHLY_HISTORY_MONTHS,
    maxSongs: opts.maxSongs ?? MONTHLY_TOP_SONGS,
    maxArtists: opts.maxArtists ?? MONTHLY_TOP_ARTISTS,
    stripSongCovers: opts.stripSongCovers,
  });
}

/**
 * Friendly migration for v2.8.x snapshots that only kept the last 35 daily
 * buckets plus all-time songs/artists. Daily totals are split by calendar month,
 * and the reference month inherits existing top songs/artists as a starting point.
 */
export function backfillMonthlyFromLegacy(
  daily: Record<string, StatBucket> | undefined,
  songs: Record<string, SongPlayStat> | undefined,
  artists: Record<string, number> | undefined,
  referenceDate: Date = new Date(),
): Record<string, MonthlyListeningBucket> {
  const referenceMonth = formatLocalMonth(referenceDate);
  const grouped: Record<
    string,
    { seconds: number; plays: number; days: Record<string, StatBucket> }
  > = {};
  for (const [day, rawBucket] of Object.entries(daily || {})) {
    if (!isDateKey(day) || !rawBucket || typeof rawBucket !== 'object') continue;
    const monthKey = day.slice(0, 7);
    if (!isMonthKey(monthKey)) continue;
    const seconds = toNonNegNumber(rawBucket.seconds);
    const plays = toNonNegNumber(rawBucket.plays);
    if (seconds <= 0 && plays <= 0) continue;
    const group = grouped[monthKey] || { seconds: 0, plays: 0, days: {} };
    group.seconds += seconds;
    group.plays += plays;
    group.days[day] = { seconds, plays };
    grouped[monthKey] = group;
  }

  const rawOut: Record<string, unknown> = {};
  for (const [monthKey, group] of Object.entries(grouped)) {
    const isReferenceMonth = monthKey === referenceMonth;
    rawOut[monthKey] = {
      seconds: group.seconds,
      plays: group.plays,
      days: group.days,
      hours: [],
      songs: isReferenceMonth && songs ? songs : {},
      artists: isReferenceMonth && artists ? artists : {},
    };
  }
  return pruneMonthlyBuckets(rawOut, {
    maxMonths: MONTHLY_HISTORY_MONTHS,
    maxSongs: MONTHLY_TOP_SONGS,
    maxArtists: MONTHLY_TOP_ARTISTS,
  });
}

// ---- Report view model ----

export interface MonthlyReportDay {
  dateKey: string;
  day: number;
  weekday: number;
  seconds: number;
  minutes: number;
  plays: number;
  isToday: boolean;
  isFuture: boolean;
  hasActivity: boolean;
  intensity: 0 | 1 | 2 | 3 | 4;
}

export interface MonthlyReportArtist {
  name: string;
  count: number;
  share: number;
}

export interface MonthlyReportHour {
  hour: number;
  label: string;
  seconds: number;
  minutes: number;
  plays: number;
}

export interface MonthlyReportTimeOfDay {
  key: 'night' | 'morning' | 'afternoon' | 'evening';
  seconds: number;
  plays: number;
  share: number;
}

export interface MonthlyReportWeekday {
  weekday: number;
  seconds: number;
  minutes: number;
  plays: number;
}

export interface MonthlyReportComparison {
  previousMonthKey: string;
  previousSeconds: number;
  previousMinutes: number;
  previousPlays: number;
  hasPreviousData: boolean;
  deltaSeconds: number;
  deltaPct: number | null;
}

export interface MonthlyReportData {
  monthKey: string;
  year: number;
  month: number;
  daysInMonth: number;
  elapsedDays: number;
  isCurrentMonth: boolean;
  isFutureMonth: boolean;
  days: MonthlyReportDay[];
  totalSeconds: number;
  totalPlays: number;
  totalMinutes: number;
  activeDays: number;
  totalSongs: number;
  totalArtists: number;
  avgMinutesPerActiveDay: number;
  avgMinutesPerDay: number;
  longestStreak: number;
  longestStreakRange: { startDay: number; endDay: number } | null;
  peakDay: MonthlyReportDay | null;
  topSongs: SongPlayStat[];
  topArtists: MonthlyReportArtist[];
  topArtist: MonthlyReportArtist | null;
  hours: MonthlyReportHour[];
  peakHour: MonthlyReportHour | null;
  timeOfDay: MonthlyReportTimeOfDay | null;
  busiestWeekday: MonthlyReportWeekday | null;
  comparison: MonthlyReportComparison;
  hasActivity: boolean;
}

export interface BuildMonthlyReportOptions {
  referenceDate?: Date;
  allSongs?: Record<string, SongPlayStat>;
}

const TIME_OF_DAY_RANGES: Array<{
  key: MonthlyReportTimeOfDay['key'];
  start: number;
  end: number;
}> = [
  { key: 'night', start: 0, end: 5 },
  { key: 'morning', start: 6, end: 11 },
  { key: 'afternoon', start: 12, end: 17 },
  { key: 'evening', start: 18, end: 23 },
];

export function listAvailableMonthKeys(
  monthly: Record<string, unknown> | undefined,
  referenceDate: Date = new Date(),
): string[] {
  const currentKey = formatLocalMonth(referenceDate);
  const keys = new Set<string>([currentKey]);
  for (const [monthKey, raw] of Object.entries(monthly || {})) {
    if (!isMonthKey(monthKey) || monthKey > currentKey) continue;
    if (!raw || typeof raw !== 'object') continue;
    const bucket = raw as Partial<MonthlyListeningBucket>;
    const hasActivity =
      toNonNegNumber(bucket.seconds) > 0 ||
      toNonNegNumber(bucket.plays) > 0 ||
      (bucket.days && typeof bucket.days === 'object' && Object.keys(bucket.days).length > 0) ||
      (bucket.songs && typeof bucket.songs === 'object' && Object.keys(bucket.songs).length > 0);
    if (hasActivity) keys.add(monthKey);
  }
  return Array.from(keys).sort().reverse();
}

export function buildMonthlyReport(
  monthly: Record<string, MonthlyListeningBucket> | undefined,
  monthKey: string,
  options: BuildMonthlyReportOptions = {},
): MonthlyReportData {
  const referenceDate = options.referenceDate || new Date();
  const currentMonthKey = formatLocalMonth(referenceDate);
  const todayKey = formatLocalDate(referenceDate);
  const safeMonthKey = isMonthKey(monthKey) ? monthKey : currentMonthKey;
  const parsed = parseMonthKey(safeMonthKey) || {
    year: referenceDate.getFullYear(),
    month: referenceDate.getMonth() + 1,
  };
  const { year, month } = parsed;
  const daysInMonth = new Date(year, month, 0).getDate();
  const isCurrentMonth = safeMonthKey === currentMonthKey;
  const isFutureMonth = safeMonthKey > currentMonthKey;
  const elapsedDays = isCurrentMonth
    ? referenceDate.getDate()
    : isFutureMonth
      ? 0
      : daysInMonth;

  const bucket = normalizeMonthlyBucket(monthly?.[safeMonthKey], safeMonthKey);
  const totalSeconds = bucket.seconds;
  const totalPlays = bucket.plays;

  const rawDays: MonthlyReportDay[] = [];
  let maxDaySeconds = 0;
  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateKey = `${safeMonthKey}-${String(day).padStart(2, '0')}`;
    const dayBucket = bucket.days[dateKey] || { seconds: 0, plays: 0 };
    const seconds = dayBucket.seconds;
    const plays = dayBucket.plays;
    const hasActivity = seconds > 0 || plays > 0;
    if (seconds > maxDaySeconds) maxDaySeconds = seconds;
    rawDays.push({
      dateKey,
      day,
      weekday: new Date(year, month - 1, day).getDay(),
      seconds,
      minutes: Math.round(seconds / 60),
      plays,
      isToday: dateKey === todayKey,
      isFuture: dateKey > todayKey,
      hasActivity,
      intensity: 0,
    });
  }

  const days: MonthlyReportDay[] = rawDays.map((day) => {
    let intensity: MonthlyReportDay['intensity'] = 0;
    if (day.seconds > 0 && maxDaySeconds > 0) {
      const ratio = day.seconds / maxDaySeconds;
      intensity = ratio <= 0.25 ? 1 : ratio <= 0.5 ? 2 : ratio <= 0.75 ? 3 : 4;
    }
    return { ...day, intensity };
  });

  const activeDaysList = days.filter((day) => day.hasActivity);
  const activeDays = activeDaysList.length;
  const peakDay =
    activeDaysList
      .slice()
      .sort(
        (a, b) =>
          b.seconds - a.seconds ||
          b.plays - a.plays ||
          a.day - b.day,
      )[0] || null;

  let longestStreak = 0;
  let longestStreakRange: { startDay: number; endDay: number } | null = null;
  let currentStreak = 0;
  let currentStart = 0;
  for (const day of days) {
    if (day.isFuture) break;
    if (day.hasActivity) {
      if (currentStreak === 0) currentStart = day.day;
      currentStreak += 1;
      if (currentStreak > longestStreak) {
        longestStreak = currentStreak;
        longestStreakRange = { startDay: currentStart, endDay: day.day };
      }
    } else {
      currentStreak = 0;
      currentStart = 0;
    }
  }

  const allTimeSongs = options.allSongs || {};
  const topSongs = Object.values(bucket.songs)
    .map((item) => {
      const reference = allTimeSongs[item.key];
      return {
        ...item,
        coverUrl: item.coverUrl || reference?.coverUrl || '',
        title: item.title || reference?.title || '',
        artist: item.artist || reference?.artist || '',
      };
    })
    .sort(
      (a, b) =>
        b.count - a.count ||
        (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0) ||
        String(a.title || '').localeCompare(String(b.title || '')),
    );

  // Derive artist counts from songs when legacy/imported data lacks artist buckets.
  let artistCounts: Record<string, number> = { ...bucket.artists };
  if (Object.keys(artistCounts).length === 0 && Object.keys(bucket.songs).length > 0) {
    for (const item of Object.values(bucket.songs)) {
      const primary = String(item.artist || '').split(/[/、&,，]/)[0]?.trim();
      if (primary && primary !== '未知歌手') {
        artistCounts[primary] = (artistCounts[primary] || 0) + item.count;
      }
    }
  }
  const topArtists: MonthlyReportArtist[] = Object.entries(artistCounts)
    .map(([name, count]) => ({
      name,
      count,
      share: totalPlays > 0 ? Math.min(1, count / totalPlays) : 0,
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const hours: MonthlyReportHour[] = bucket.hours.map((hourBucket, hour) => ({
    hour,
    label: `${String(hour).padStart(2, '0')}:00`,
    seconds: hourBucket.seconds,
    minutes: Math.round(hourBucket.seconds / 60),
    plays: hourBucket.plays,
  }));
  let peakHour: MonthlyReportHour | null = null;
  for (const item of hours) {
    if (item.seconds <= 0 && item.plays <= 0) continue;
    if (
      !peakHour ||
      item.seconds > peakHour.seconds ||
      (item.seconds === peakHour.seconds && item.plays > peakHour.plays)
    ) {
      peakHour = item;
    }
  }

  let timeOfDay: MonthlyReportTimeOfDay | null = null;
  const totalHourSeconds = hours.reduce((sum, item) => sum + item.seconds, 0);
  const totalHourPlays = hours.reduce((sum, item) => sum + item.plays, 0);
  const timeMetric = totalHourSeconds > 0 ? totalHourSeconds : totalHourPlays;
  if (timeMetric > 0) {
    let bestKey: MonthlyReportTimeOfDay['key'] = 'evening';
    let bestMetric = -1;
    for (const range of TIME_OF_DAY_RANGES) {
      const rangeHours = hours.filter((item) => item.hour >= range.start && item.hour <= range.end);
      const seconds = rangeHours.reduce((sum, item) => sum + item.seconds, 0);
      const plays = rangeHours.reduce((sum, item) => sum + item.plays, 0);
      const metric = totalHourSeconds > 0 ? seconds : plays;
      if (metric > bestMetric) {
        bestMetric = metric;
        bestKey = range.key;
      }
    }
    const chosen = TIME_OF_DAY_RANGES.find((range) => range.key === bestKey)!;
    const chosenHours = hours.filter(
      (item) => item.hour >= chosen.start && item.hour <= chosen.end,
    );
    const seconds = chosenHours.reduce((sum, item) => sum + item.seconds, 0);
    const plays = chosenHours.reduce((sum, item) => sum + item.plays, 0);
    timeOfDay = {
      key: bestKey,
      seconds,
      plays,
      share: Math.min(1, bestMetric / timeMetric),
    };
  }

  const weekdayTotals = Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    seconds: 0,
    plays: 0,
  }));
  for (const day of days) {
    if (!day.hasActivity) continue;
    weekdayTotals[day.weekday].seconds += day.seconds;
    weekdayTotals[day.weekday].plays += day.plays;
  }
  let busiestWeekday: MonthlyReportWeekday | null = null;
  for (const item of weekdayTotals) {
    if (item.seconds <= 0 && item.plays <= 0) continue;
    if (
      !busiestWeekday ||
      item.seconds > busiestWeekday.seconds ||
      (item.seconds === busiestWeekday.seconds && item.plays > busiestWeekday.plays)
    ) {
      busiestWeekday = {
        weekday: item.weekday,
        seconds: item.seconds,
        minutes: Math.round(item.seconds / 60),
        plays: item.plays,
      };
    }
  }

  const previousMonthKey = shiftMonthKey(safeMonthKey, -1);
  const previousBucket = normalizeMonthlyBucket(monthly?.[previousMonthKey], previousMonthKey);
  const previousSeconds = previousBucket.seconds;
  const previousPlays = previousBucket.plays;
  const hasPreviousData =
    previousSeconds > 0 ||
    previousPlays > 0 ||
    Object.keys(previousBucket.days).length > 0;
  const deltaSeconds = totalSeconds - previousSeconds;
  const comparison: MonthlyReportComparison = {
    previousMonthKey,
    previousSeconds,
    previousMinutes: Math.round(previousSeconds / 60),
    previousPlays,
    hasPreviousData,
    deltaSeconds,
    deltaPct: previousSeconds > 0 ? Math.round((deltaSeconds / previousSeconds) * 100) : null,
  };

  const totalMinutes = Math.round(totalSeconds / 60);
  const avgMinutesPerActiveDay = activeDays > 0 ? Math.round(totalSeconds / 60 / activeDays) : 0;
  const avgMinutesPerDay = elapsedDays > 0 ? Math.round(totalSeconds / 60 / elapsedDays) : 0;

  return {
    monthKey: safeMonthKey,
    year,
    month,
    daysInMonth,
    elapsedDays,
    isCurrentMonth,
    isFutureMonth,
    days,
    totalSeconds,
    totalPlays,
    totalMinutes,
    activeDays,
    totalSongs: Object.keys(bucket.songs).length,
    totalArtists: Object.keys(artistCounts).length,
    avgMinutesPerActiveDay,
    avgMinutesPerDay,
    longestStreak,
    longestStreakRange,
    peakDay,
    topSongs,
    topArtists,
    topArtist: topArtists[0] || null,
    hours,
    peakHour,
    timeOfDay,
    busiestWeekday,
    comparison,
    hasActivity: totalSeconds > 0 || totalPlays > 0 || activeDays > 0,
  };
}
