import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { echoSystem } from '@/native/echoSystem';
import { useStatsStore } from '@/stores/stats';
import { replayMonthLabel, replayRelease, useMonthlyReplayStore } from '@/stores/monthlyReplay';
import { createEmptyMonthlyBucket } from '@/utils/monthlyReport';

const activity = () => ({ ...createEmptyMonthlyBucket(), seconds: 180, plays: 1 });

describe('Replay monthly in-app delivery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 0, 1, 8, 59, 59));
    setActivePinia(createPinia());
    const kv = new Map<string, unknown>();
    vi.spyOn(echoSystem, 'kvGetJson').mockImplementation(async <T>(key: string, fallback: T) =>
      kv.has(key) ? kv.get(key) as T : fallback);
    vi.spyOn(echoSystem, 'kvSetJson').mockImplementation(async (key, value) => { kv.set(key, value); });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('releases the previous calendar month at local 09:00 including December and leap February', async () => {
    expect(replayRelease('2026-12')).toEqual(new Date(2027, 0, 1, 9));
    expect(replayRelease('2028-02')).toEqual(new Date(2028, 2, 1, 9));
    expect(replayMonthLabel('2026-12', 'zh-CN')).toBe('2026年12月');
    expect(replayMonthLabel('2026-12', 'en')).toBe('December 2026');
    useStatsStore().monthly = { '2026-12': activity(), '2027-01': activity() };
    const replay = useMonthlyReplayStore();
    await replay.hydrate();
    expect(replay.due).toBe(false);
    replay.announce();
    expect(replay.invitation).toBe('');
    vi.advanceTimersByTime(1000);
    replay.refresh();
    expect(replay.due).toBe(true);
    replay.announce();
    expect(replay.invitation).toBe('2026-12');
    expect(replay.due).toBe(false);
  });

  it('catches up on first use, but dismissing, reloading and syncing do not repeat delivery', async () => {
    vi.setSystemTime(new Date(2027, 0, 20, 18));
    useStatsStore().monthly = { '2026-11': activity(), '2026-12': activity() };
    const replay = useMonthlyReplayStore();
    await replay.hydrate();
    replay.announce();
    expect(replay.invitation).toBe('2026-12');
    replay.acknowledge('2026-12');
    replay.refresh();
    replay.announce();
    expect(replay.invitation).toBe('');

    setActivePinia(createPinia());
    const resumed = useMonthlyReplayStore();
    await resumed.hydrate();
    useStatsStore().monthly = { '2026-12': activity() };
    expect(resumed.due).toBe(false);
    expect(resumed.latest).toBe('2026-12');
  });

  it('skips empty months and picks up late listening history without backfilling older months', async () => {
    vi.setSystemTime(new Date(2027, 0, 2, 7));
    const stats = useStatsStore();
    stats.monthly = { '2026-11': activity(), '2026-12': createEmptyMonthlyBucket(), '2027-01': activity() };
    const replay = useMonthlyReplayStore();
    await replay.hydrate();
    expect(replay.due).toBe(false);
    expect(replay.latest).toBe('2027-01');
    stats.monthly['2026-12'] = activity();
    expect(replay.due).toBe(true);
    replay.announce();
    vi.setSystemTime(new Date(2027, 1, 1, 9));
    replay.refresh();
    expect(replay.invitation).toBe('');
    expect(replay.due).toBe(true);
    replay.announce();
    expect(replay.invitation).toBe('2027-01');
  });

  it('leaves this month eligible after previewing it and suppresses a report already opened before 9', async () => {
    useStatsStore().monthly = { '2026-12': activity(), '2027-01': activity() };
    const replay = useMonthlyReplayStore();
    await replay.hydrate();
    replay.acknowledge('2027-01');
    replay.acknowledge('2026-12');
    vi.setSystemTime(new Date(2027, 0, 1, 10));
    replay.refresh();
    expect(replay.due).toBe(false);
    vi.setSystemTime(new Date(2027, 1, 1, 10));
    replay.refresh();
    expect(replay.due).toBe(true);
  });

  it('respects the device switch across restarts without removing the archive', async () => {
    const replay = useMonthlyReplayStore();
    await replay.hydrate();
    replay.setEnabled(false);
    vi.setSystemTime(new Date(2027, 0, 1, 12));
    setActivePinia(createPinia());
    useStatsStore().monthly = { '2026-12': activity() };
    const resumed = useMonthlyReplayStore();
    expect(resumed.due).toBe(false);
    await resumed.hydrate();
    expect(resumed.enabled).toBe(false);
    expect(resumed.due).toBe(false);
    expect(resumed.latest).toBe('2026-12');
    resumed.setEnabled(true);
    expect(resumed.due).toBe(true);
    resumed.announce();
    resumed.setEnabled(false);
    expect(resumed.invitation).toBe('');
  });
});
