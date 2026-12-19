import fs from 'node:fs';
import path from 'node:path';
import { compileTemplate, parse as parseSfc } from 'vue/compiler-sfc';
import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useStatsStore } from '@/stores/stats';
import {
  aggregateMonthlyMaps,
  backfillMonthlyFromLegacy,
  buildMonthlyReport,
  createEmptyMonthlyBucket,
  formatMonthKey,
  listAvailableMonthKeys,
  mergeMonthlyMapMax,
  normalizeMonthlyBucket,
  pruneMonthlyBuckets,
  shiftMonthKey,
  trimMonthlyForSync,
  type MonthlyListeningBucket,
} from '@/utils/monthlyReport';
import { zhCN, zhTW, enUS } from '@/i18n/messages';
import { mergeSyncEnvelopes, type MeluneSyncEnvelope } from '@/services/sync/webdavSyncService';

const rootDir = path.resolve(__dirname, '..');
const readText = (relPath: string) => fs.readFileSync(path.resolve(rootDir, relPath), 'utf8');
const pad2 = (n: number) => String(n).padStart(2, '0');
const localDateKey = (date = new Date()) =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
const localMonthKey = (date = new Date()) => localDateKey(date).slice(0, 7);

function emptyHours() {
  return Array.from({ length: 24 }, () => ({ seconds: 0, plays: 0 }));
}

function sampleBucket(): MonthlyListeningBucket {
  const hours = emptyHours();
  hours[10] = { seconds: 600, plays: 2 };
  hours[22] = { seconds: 1500, plays: 5 };
  hours[23] = { seconds: 600, plays: 1 };
  return {
    seconds: 2700,
    plays: 8,
    days: {
      '2026-11-01': { seconds: 600, plays: 2 },
      '2026-11-02': { seconds: 1200, plays: 3 },
      '2026-11-04': { seconds: 300, plays: 1 },
      '2026-11-05': { seconds: 300, plays: 1 },
      '2026-11-06': { seconds: 300, plays: 1 },
    },
    hours,
    songs: {
      a: {
        key: 'a',
        title: 'Song A',
        artist: 'Artist A',
        coverUrl: '',
        count: 5,
        lastPlayedAt: 2000,
      },
      b: {
        key: 'b',
        title: 'Song B',
        artist: 'Artist B',
        coverUrl: '',
        count: 2,
        lastPlayedAt: 1000,
      },
      c: {
        key: 'c',
        title: 'Song C',
        artist: 'Artist A',
        coverUrl: '',
        count: 1,
        lastPlayedAt: 1500,
      },
    },
    artists: {
      'Artist A': 6,
      'Artist B': 2,
    },
  };
}

describe('MELUNE Monthly Listening Report', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('1. Month utilities normalize, prune, merge CRDT shards and aggregate devices losslessly', () => {
    expect(formatMonthKey(new Date(2026, 11, 19))).toBe('2026-12');
    expect(shiftMonthKey('2026-01', -1)).toBe('2025-12');
    expect(shiftMonthKey('2026-12', 1)).toBe('2027-01');
    expect(shiftMonthKey('invalid', 1)).toBe('invalid');

    const bucket = normalizeMonthlyBucket(
      {
        seconds: 1,
        plays: 0,
        days: {
          '2026-11-01': { seconds: 120, plays: 2 },
          '2026-11-02': { seconds: -5, plays: 0 },
          '2026-12-01': { seconds: 999, plays: 9 },
        },
        hours: [null, { seconds: '30', plays: '1' }],
        songs: {
          k1: { title: 'One', artist: 'A', count: 2, coverUrl: 'https://cover/1.jpg', lastPlayedAt: 5 },
          k0: { title: 'Zero', artist: 'A', count: 0 },
        },
        artists: { A: 2, B: 0 },
      },
      '2026-11',
      { maxSongs: 10, maxArtists: 10 },
    );
    expect(bucket.seconds).toBe(120);
    expect(bucket.plays).toBe(2);
    expect(Object.keys(bucket.days)).toEqual(['2026-11-01']);
    expect(bucket.hours).toHaveLength(24);
    expect(bucket.hours[1]).toEqual({ seconds: 30, plays: 1 });
    expect(bucket.songs.k1.count).toBe(2);
    expect(bucket.songs.k0).toBeUndefined();
    expect(bucket.artists).toEqual({ A: 2 });

    const pruned = pruneMonthlyBuckets(
      {
        '2024-01': { seconds: 10, plays: 1 },
        '2025-12': { seconds: 20, plays: 2 },
        '2026-01': { seconds: 30, plays: 3 },
        bad: { seconds: 99, plays: 99 },
      },
      { maxMonths: 2 },
    );
    expect(Object.keys(pruned)).toEqual(['2025-12', '2026-01']);

    const synced = trimMonthlyForSync({
      '2026-08': { seconds: 5, plays: 1 },
      '2026-09': { seconds: 8, plays: 1 },
      '2026-10': { seconds: 10, plays: 1 },
      '2026-11': {
        ...sampleBucket(),
      },
    });
    expect(Object.keys(synced)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(Object.keys(synced['2026-11'].songs).length).toBeLessThanOrEqual(10);
    expect(Object.values(synced['2026-11'].songs).every((s) => s.coverUrl === '')).toBe(true);

    // Same-device CRDT merge is idempotent max(), never additive.
    const left = {
      '2026-11': {
        ...sampleBucket(),
        seconds: 1000,
        plays: 2,
        days: {
          '2026-11-01': { seconds: 600, plays: 1 },
          '2026-11-02': { seconds: 400, plays: 1 },
        },
      },
    };
    const right = {
      '2026-11': {
        ...sampleBucket(),
        seconds: 1500,
        plays: 3,
        days: {
          '2026-11-01': { seconds: 900, plays: 2 },
          '2026-11-02': { seconds: 600, plays: 1 },
        },
      },
    };
    const mergedOnce = mergeMonthlyMapMax(left, right, { maxMonths: 12 });
    const mergedTwice = mergeMonthlyMapMax(mergedOnce, right, { maxMonths: 12 });
    expect(mergedOnce['2026-11'].seconds).toBe(1500);
    expect(mergedOnce['2026-11'].plays).toBe(3);
    expect(mergedOnce['2026-11'].days['2026-11-01'].seconds).toBe(900);
    expect(mergedTwice['2026-11'].seconds).toBe(1500);
    expect(mergedTwice['2026-11'].plays).toBe(3);

    // Cross-device aggregation is additive across device shards.
    const aggregated = aggregateMonthlyMaps([left, right], { maxMonths: 12 });
    expect(aggregated['2026-11'].seconds).toBe(2500);
    expect(aggregated['2026-11'].plays).toBe(5);
    expect(aggregated['2026-11'].days['2026-11-01'].seconds).toBe(600 + 900);
    expect(aggregated['2026-11'].songs.a.count).toBe(10);
    expect(aggregated['2026-11'].artists['Artist A']).toBe(12);

    const available = listAvailableMonthKeys(
      {
        '2026-09': { seconds: 10, plays: 1 },
        '2026-11': { seconds: 20, plays: 2 },
        '2027-01': { seconds: 99, plays: 9 },
      },
      new Date(2026, 11, 19),
    );
    expect(available).toEqual(['2026-12', '2026-11', '2026-09']);
  });

  it('2. buildMonthlyReport computes KPIs, heatmap intensity, streaks, rhythm, rankings and comparisons', () => {
    const monthly = {
      '2026-11': sampleBucket(),
      '2026-10': {
        seconds: 1800,
        plays: 6,
        days: { '2026-10-05': { seconds: 1800, plays: 6 } },
        hours: emptyHours(),
        songs: {},
        artists: {},
      },
    };
    const allSongs = {
      a: {
        key: 'a',
        title: 'Song A',
        artist: 'Artist A',
        coverUrl: 'https://cover/a.jpg',
        count: 10,
        lastPlayedAt: 3000,
      },
    };
    const report = buildMonthlyReport(monthly, '2026-11', {
      referenceDate: new Date(2026, 11, 19),
      allSongs,
    });

    expect(report.monthKey).toBe('2026-11');
    expect(report.year).toBe(2026);
    expect(report.month).toBe(11);
    expect(report.daysInMonth).toBe(30);
    expect(report.elapsedDays).toBe(30);
    expect(report.isCurrentMonth).toBe(false);
    expect(report.hasActivity).toBe(true);
    expect(report.totalSeconds).toBe(2700);
    expect(report.totalPlays).toBe(8);
    expect(report.totalMinutes).toBe(45);
    expect(report.activeDays).toBe(5);
    expect(report.avgMinutesPerActiveDay).toBe(9);
    expect(report.avgMinutesPerDay).toBe(Math.round(45 / 30));
    expect(report.longestStreak).toBe(3);
    expect(report.longestStreakRange).toEqual({ startDay: 4, endDay: 6 });
    expect(report.peakDay?.day).toBe(2);
    expect(report.peakDay?.intensity).toBe(4);

    const byDay = new Map(report.days.map((d) => [d.day, d]));
    expect(byDay.get(2)?.weekday).toBe(new Date(2026, 10, 2).getDay());
    expect(byDay.get(1)?.intensity).toBe(2);
    expect(byDay.get(4)?.intensity).toBe(1);
    expect(byDay.get(3)?.hasActivity).toBe(false);
    expect(byDay.get(3)?.intensity).toBe(0);

    expect(report.topSongs.map((s) => s.key)).toEqual(['a', 'b', 'c']);
    expect(report.topSongs[0].coverUrl).toBe('https://cover/a.jpg');
    expect(report.topArtist).toMatchObject({ name: 'Artist A', count: 6 });
    expect(report.topArtist?.share).toBeCloseTo(6 / 8, 5);
    expect(report.topArtists.map((a) => a.name)).toEqual(['Artist A', 'Artist B']);

    expect(report.peakHour?.hour).toBe(22);
    expect(report.timeOfDay?.key).toBe('evening');
    expect(report.timeOfDay?.share).toBeCloseTo(2100 / 2700, 5);
    expect(report.busiestWeekday?.weekday).toBe(new Date(2026, 10, 2).getDay());
    expect(report.comparison).toMatchObject({
      previousMonthKey: '2026-10',
      previousSeconds: 1800,
      previousMinutes: 30,
      previousPlays: 6,
      hasPreviousData: true,
      deltaSeconds: 900,
      deltaPct: 50,
    });

    // Current-month report marks future days and averages over elapsed days.
    const current = buildMonthlyReport(
      {
        '2026-12': {
          seconds: 600,
          plays: 2,
          days: { '2026-12-01': { seconds: 600, plays: 2 } },
          hours: emptyHours(),
          songs: {},
          artists: {},
        },
      },
      '2026-12',
      { referenceDate: new Date(2026, 11, 19) },
    );
    expect(current.isCurrentMonth).toBe(true);
    expect(current.elapsedDays).toBe(19);
    expect(current.days.find((d) => d.day === 19)?.isToday).toBe(true);
    expect(current.days.find((d) => d.day === 20)?.isFuture).toBe(true);
    expect(current.avgMinutesPerDay).toBe(Math.round(10 / 19));

    // Missing month returns a clean, non-throwing empty report.
    const empty = buildMonthlyReport(undefined, '2026-08', {
      referenceDate: new Date(2026, 11, 19),
    });
    expect(empty.hasActivity).toBe(false);
    expect(empty.activeDays).toBe(0);
    expect(empty.peakDay).toBeNull();
    expect(empty.comparison.hasPreviousData).toBe(false);

    // Artist fallback derivation from songs when artist buckets are absent.
    const derived = buildMonthlyReport(
      {
        '2026-11': {
          seconds: 600,
          plays: 3,
          days: { '2026-11-01': { seconds: 600, plays: 3 } },
          hours: emptyHours(),
          songs: {
            x: { key: 'x', title: 'X', artist: 'Solo / Other', coverUrl: '', count: 3, lastPlayedAt: 1 },
          },
          artists: {},
        },
      },
      '2026-11',
      { referenceDate: new Date(2026, 11, 19) },
    );
    expect(derived.topArtist).toMatchObject({ name: 'Solo', count: 3 });
  });

  it('3. stats store records live monthly buckets, migrates legacy snapshots, and syncs peer shards without double counting', async () => {
    const todayKey = localDateKey();
    const monthKey = localMonthKey();
    const currentHour = new Date().getHours();
    const stats = useStatsStore();
    const songA = {
      id: 'song-a',
      hash: 'HASH_A',
      title: 'Song A',
      artist: 'Artist 1',
      album: 'Album 1',
      duration: 240,
      coverUrl: 'https://cover/a.jpg',
    };

    stats.recordSongPlay(songA);
    stats.recordSongPlay(songA);
    for (let i = 0; i < 120; i += 1) {
      stats.addListeningDeltaSec(10);
    }

    const liveBucket = stats.monthly[monthKey];
    expect(liveBucket).toBeTruthy();
    expect(liveBucket.seconds).toBe(1200);
    expect(liveBucket.plays).toBe(2);
    expect(liveBucket.days[todayKey]).toEqual({ seconds: 1200, plays: 2 });
    expect(liveBucket.hours[currentHour].seconds).toBe(1200);
    expect(liveBucket.hours[currentHour].plays).toBe(2);
    expect(liveBucket.songs.hash_a).toMatchObject({ title: 'Song A', artist: 'Artist 1', count: 2 });
    expect(liveBucket.artists['Artist 1']).toBe(2);
    // Raw monthly keeps archive compact (empty cover), report enriches cover from all-time songs.
    expect(liveBucket.songs.hash_a.coverUrl).toBe('');
    const liveReport = buildMonthlyReport(stats.monthly, monthKey, {
      referenceDate: new Date(),
      allSongs: stats.songs,
    });
    expect(liveReport.totalSeconds).toBe(1200);
    expect(liveReport.totalPlays).toBe(2);
    expect(liveReport.topSongs[0].coverUrl).toBe('https://cover/a.jpg');

    // Export/import snapshot preserves monthly history exactly.
    const snapshot = stats.exportSnapshot();
    expect(snapshot.monthly?.[monthKey]?.seconds).toBe(1200);
    expect(snapshot.own?.monthly?.[monthKey]?.plays).toBe(2);
    setActivePinia(createPinia());
    const restored = useStatsStore();
    await restored.importSnapshot(snapshot);
    expect(restored.monthly[monthKey]?.seconds).toBe(1200);
    expect(restored.monthly[monthKey]?.songs.hash_a?.count).toBe(2);

    // CRDT peer merge: peer's shard adds once, repeated syncs stay idempotent.
    const peerShard = {
      deviceId: 'pc-desktop-01',
      platform: 'desktop',
      updatedAt: Date.now(),
      totalSeconds: 600,
      totalPlays: 1,
      daily: { [todayKey]: { seconds: 600, plays: 1 } },
      monthly: {
        [monthKey]: {
          seconds: 600,
          plays: 1,
          days: { [todayKey]: { seconds: 600, plays: 1 } },
          hours: Array.from({ length: 24 }, (_, hour) =>
            hour === currentHour ? { seconds: 600, plays: 1 } : { seconds: 0, plays: 0 },
          ),
          songs: {
            hash_b: {
              key: 'hash_b',
              title: 'Song B',
              artist: 'Artist 2',
              coverUrl: '',
              count: 1,
              lastPlayedAt: Date.now(),
            },
          },
          artists: { 'Artist 2': 1 },
        },
      },
      songs: {},
    };
    for (let i = 0; i < 4; i += 1) {
      await restored.mergePeerShards({ 'pc-desktop-01': peerShard }, 'phone-01');
    }
    expect(restored.monthly[monthKey].seconds).toBe(1800);
    expect(restored.monthly[monthKey].plays).toBe(3);
    expect(restored.monthly[monthKey].songs.hash_a?.count).toBe(2);
    expect(restored.monthly[monthKey].songs.hash_b?.count).toBe(1);
    expect(restored.monthly[monthKey].artists['Artist 1']).toBe(2);
    expect(restored.monthly[monthKey].artists['Artist 2']).toBe(1);
    expect(restored.monthly[monthKey].days[todayKey]).toEqual({ seconds: 1800, plays: 3 });

    const ownShard = restored.exportOwnShard('phone-01', 'android');
    expect(ownShard.monthly?.[monthKey]?.seconds).toBe(1200);
    expect(ownShard.monthly?.[monthKey]?.songs.hash_b).toBeUndefined();
    expect(ownShard.monthly?.[monthKey]?.songs.hash_a?.coverUrl).toBe('');

    // Legacy snapshot (no own/monthly) backfills current month from daily + all-time maps.
    setActivePinia(createPinia());
    const legacy = useStatsStore();
    await legacy.importSnapshot({
      version: 2,
      todayDate: todayKey,
      todaySeconds: 600,
      todayPlays: 2,
      totalSeconds: 600,
      totalPlays: 2,
      daily: { [todayKey]: { seconds: 600, plays: 2 } },
      hourlyDate: todayKey,
      hourly: emptyHours(),
      songs: {
        hash_a: {
          key: 'hash_a',
          title: 'Song A',
          artist: 'Artist 1',
          coverUrl: 'https://cover/a.jpg',
          count: 2,
          lastPlayedAt: Date.now(),
        },
      },
      artists: { 'Artist 1': 2 },
    });
    expect(legacy.monthly[monthKey]?.seconds).toBe(600);
    expect(legacy.monthly[monthKey]?.plays).toBe(2);
    expect(legacy.monthly[monthKey]?.songs.hash_a?.count).toBe(2);
    expect(legacy.monthly[monthKey]?.artists['Artist 1']).toBe(2);
    const legacyReport = buildMonthlyReport(legacy.monthly, monthKey, {
      referenceDate: new Date(),
      allSongs: legacy.songs,
    });
    expect(legacyReport.topSongs[0]).toMatchObject({
      title: 'Song A',
      coverUrl: 'https://cover/a.jpg',
    });

    // Legacy backfill helper groups daily buckets into calendar months.
    const backfilled = backfillMonthlyFromLegacy(
      {
        '2026-10-31': { seconds: 60, plays: 1 },
        '2026-11-01': { seconds: 120, plays: 2 },
      },
      {},
      {},
      new Date(2026, 10, 2),
    );
    expect(backfilled['2026-10'].seconds).toBe(60);
    expect(backfilled['2026-11'].seconds).toBe(120);
  });

  it('4. WebDAV sync envelope merges same-device monthly shards deterministically', () => {
    const monthKey = '2026-11';
    const baseBucket = {
      seconds: 300,
      plays: 1,
      days: { '2026-11-01': { seconds: 300, plays: 1 } },
      hours: emptyHours(),
      songs: {},
      artists: { A: 1 },
    };
    const local: MeluneSyncEnvelope = {
      schemaVersion: 1,
      updatedAt: 2000,
      deviceShards: {
        pc: {
          deviceId: 'pc',
          platform: 'windows',
          totalListeningSec: 300,
          dailySeconds: { '2026-11-01': 300 },
          songPlayCounts: {},
          monthly: { [monthKey]: baseBucket },
          updatedAt: 2000,
        },
      },
    };
    const remote: MeluneSyncEnvelope = {
      schemaVersion: 1,
      updatedAt: 3000,
      deviceShards: {
        pc: {
          deviceId: 'pc',
          platform: 'windows',
          totalListeningSec: 900,
          dailySeconds: { '2026-11-01': 900 },
          songPlayCounts: {},
          monthly: {
            [monthKey]: {
              ...baseBucket,
              seconds: 900,
              plays: 3,
              days: { '2026-11-01': { seconds: 900, plays: 3 } },
              artists: { A: 3 },
            },
          },
          updatedAt: 3000,
        },
      },
    };
    const merged = mergeSyncEnvelopes(local, remote);
    expect(merged.deviceShards.pc.monthly?.[monthKey].seconds).toBe(900);
    expect(merged.deviceShards.pc.monthly?.[monthKey].plays).toBe(3);
    expect(merged.deviceShards.pc.monthly?.[monthKey].artists.A).toBe(3);
  });

  it('5. Monthly report UI compiles cleanly, is wired into Mobile & Desktop Replay, and ships full i18n', () => {
    const componentRel = 'src/components/MonthlyListeningReport.vue';
    const code = readText(componentRel);
    const parsed = parseSfc(code, { filename: componentRel });
    expect(parsed.errors).toEqual([]);
    if (parsed.descriptor.template) {
      const tpl = compileTemplate({
        source: parsed.descriptor.template.content,
        filename: componentRel,
        id: 'monthly-listening-report',
      });
      expect(tpl.errors).toEqual([]);
    }
    expect(parsed.descriptor.styles.map((s) => s.content).join('\n')).not.toContain('aspect-ratio:');
    expect(code).not.toContain('v-html');
    expect(code).not.toContain('color-mix(');
    expect(code).not.toContain(':global(.dark)');
    expect(code).toContain('data-monthly-report-card');
    expect(code).toContain('data-monthly-heatmap');
    expect(code).toContain('data-monthly-hours');
    expect(code).toContain('data-monthly-copy-btn');
    expect(code).toContain('buildMonthlyReport');
    expect(code).toContain('stats.monthly');

    const accountVip = readText('src/components/AccountVipSheet.vue');
    expect(accountVip).toContain("import MonthlyListeningReport from './MonthlyListeningReport.vue'");
    expect(accountVip).toContain('<MonthlyListeningReport />');

    const desktopReplay = readText('src/desktop/views/DesktopReplayView.vue');
    expect(desktopReplay).toContain("import MonthlyListeningReport from '@/components/MonthlyListeningReport.vue'");
    expect(desktopReplay).toContain('<MonthlyListeningReport variant="narrative" />');

    const keys = [
      'monthly.title',
      'monthly.prevMonth',
      'monthly.nextMonth',
      'monthly.emptyTitle',
      'monthly.calendarTitle',
      'monthly.rhythmTitle',
      'monthly.peakHour',
      'monthly.weekdayPeak',
      'monthly.peakDay',
      'monthly.persona.night',
      'monthly.topArtistsTitle',
      'monthly.topSongsTitle',
      'monthly.copyReport',
      'monthly.summaryHeader',
    ] as const;
    for (const key of keys) {
      expect(zhCN[key].trim().length).toBeGreaterThan(0);
      expect(zhTW[key].trim().length).toBeGreaterThan(0);
      expect(enUS[key].trim().length).toBeGreaterThan(0);
    }

    // Decision: monthly report is a built-in core feature, not a sandbox plugin, because it
    // consumes host-owned Replay telemetry that melune-ext/v1 does not expose to plugins.
    const pluginTypes = readText('src/services/plugins/types.ts');
    expect(pluginTypes).not.toContain('stats.listening');
    expect(pluginTypes).not.toContain('monthlyListening');
  });
});
