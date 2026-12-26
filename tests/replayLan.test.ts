import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { echoSystem } from '@/native/echoSystem';
import { __setMeluneRuntimeForTest } from '@/platform/runtime';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { parseReplayPayload, replayAccountKey, replayPayload } from '@/services/sync/replayPayload';
import { useConnectStore } from '@/services/sync/meluneConnectService';
import { useAccountsStore, type AccountProfile } from '@/stores/accounts';
import { useMonthlyReplayStore } from '@/stores/monthlyReplay';
import { useReplayLanStore } from '@/stores/replayLan';
import { useStatsStore } from '@/stores/stats';
import { createEmptyMonthlyBucket } from '@/utils/monthlyReport';

const roster = [{ mid: 'a11a22b33c44d55e', dfid: '' }, { mid: 'f66a55b44c33d22e', dfid: '' }];
const song = { id: 'song', hash: 'SONG', title: '曲名', artist: '歌手', album: '', duration: 240, coverUrl: 'file:///secret/album.jpg' };
const previous = '2026-12';
const device = (platform: 'macos' | 'windows') => {
  const pinia = createPinia();
  const stats = useStatsStore(pinia);
  const play = () => {
    stats.recordSongPlay(song);
    stats.addListeningDeltaSec(10);
  };
  const snapshot = () => replayPayload(stats.exportOwnShard('pc-' + platform, platform, 'replay'));
  return { stats, play, snapshot };
};

describe('Desktop Replay LAN', () => {
  let kv: Map<string, unknown>;
  let messages: { session: string; key: string; snapshot: string }[];
  let emit: (event: unknown) => void;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59));
    setActivePinia(createPinia());
    kv = new Map();
    messages = [];
    __setMeluneRuntimeForTest('tauri', {
      async invoke<T>(cmd: string, args?: Record<string, unknown>) {
        if (cmd === 'echo_replay_lan_update') messages.push(args as typeof messages[number]);
        return undefined as T;
      },
      async listen(event, callback) {
        if (event === 'replay-lan') emit = callback as typeof emit;
        return () => {};
      },
      convertFileSrc: path => path,
    });
    vi.spyOn(echoSystem, 'kvGetJson').mockImplementation(async <T>(key: string, fallback: T) =>
      kv.has(key) ? kv.get(key) as T : fallback);
    vi.spyOn(echoSystem, 'kvSetJson').mockImplementation(async (key, value) => {
      kv.set(key, JSON.parse(JSON.stringify(value)));
    });
  });

  afterEach(() => {
    __setMeluneRuntimeForTest(null);
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('merges each desktop once even after reconnect, stale delivery and months offline', async () => {
    const mac = device('macos');
    const win = device('windows');
    mac.play();
    win.play();
    win.play();
    const original = win.snapshot();
    for (let i = 0; i < 3; i++) {
      await mac.stats.mergePeerShards({ win: win.snapshot() }, 'pc-macos');
      await win.stats.mergePeerShards({ mac: mac.snapshot() }, 'pc-windows');
    }
    expect(mac.stats.totalSeconds).toBe(30);
    expect(win.stats.totalSeconds).toBe(30);
    expect(mac.snapshot().totalSeconds).toBe(10);
    expect(win.snapshot().totalSeconds).toBe(20);
    expect(mac.stats.monthly[previous].songs.song.count).toBe(3);
    expect(win.stats.monthly[previous].hours[23].seconds).toBe(30);
    vi.setSystemTime(new Date(2027, 3, 2));
    win.play();
    await mac.stats.mergePeerShards({ win: win.snapshot() }, 'pc-macos');
    await mac.stats.mergePeerShards({ win: original }, 'pc-macos');
    expect(mac.stats.totalSeconds).toBe(40);
    expect(mac.stats.monthly['2027-04'].seconds).toBe(10);
    expect(mac.stats.monthly[previous].seconds).toBe(30);
  });

  it('keeps twelve months and thirty ranks through persistence without expanding the manual sync envelope', async () => {
    const win = device('windows');
    const songs = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [
      's' + i, { ...song, key: 's' + i, count: 2, lastPlayedAt: 5 },
    ]));
    const monthly = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [
      '2026-' + String(i + 1).padStart(2, '0'), { ...createEmptyMonthlyBucket(), plays: 60, songs },
    ]));
    await win.stats.importSnapshot({ own: { totalPlays: 720, totalSeconds: 0, songs, artists: {}, daily: {}, monthly } });
    const full = win.snapshot();
    expect(Object.keys(win.stats.exportOwnShard('pc-windows', 'windows').monthly!)).toHaveLength(3);
    const mac = device('macos');
    await mac.stats.mergePeerShards({ win: full }, 'pc-macos');
    const restored = device('macos');
    await restored.stats.hydrate();
    expect(Object.keys(restored.stats.monthly)).toHaveLength(12);
    expect(Object.keys(restored.stats.monthly['2026-01'].songs)).toHaveLength(30);
    expect(restored.snapshot().totalPlays).toBe(0);
  });

  it('shares only local listening fields, excluding artwork, paths, other peers and malformed or self snapshots', () => {
    const win = device('windows');
    win.stats.recordSongPlay({ ...song, id: 'C:\\secret\\track.mp3', hash: '' });
    const payload = win.snapshot();
    expect(JSON.stringify(payload)).not.toMatch(/secret|file:|token|preferences|peerShards/);
    expect(Object.values(payload.songs)[0].title).toBe(song.title);
    expect(parseReplayPayload(JSON.stringify(payload), 'pc-windows')).toBeNull();
    expect(parseReplayPayload('not-json', 'pc-macos')).toBeNull();
    expect(parseReplayPayload(JSON.stringify({ ...payload, deviceId: '__proto__' }), 'pc-macos')).toBeNull();
    expect(parseReplayPayload(JSON.stringify({ ...payload, totalPlays: -1 }), 'pc-macos')).toBeNull();
  });

  it('uses a private roster in stable order and never matches with just the public UID', () => {
    const key = replayAccountKey('123', roster);
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(replayAccountKey('123', [roster[1], ...roster])).toBe(key);
    expect(replayAccountKey('456', roster)).not.toBe(key);
    expect(replayAccountKey('123', [])).toBe('');
    expect(replayAccountKey('123', [{ mid: '0', dfid: '-' }])).toBe('');
  });

  it('keeps the original archive on the first account, flushes pending plays, and isolates guests and reminders', async () => {
    const stats = useStatsStore();
    const replay = useMonthlyReplayStore();
    await stats.importSnapshot({ totalSeconds: 90 });
    await stats.hydrate('111');
    stats.addListeningDeltaSec(10);
    await replay.hydrate();
    replay.setEnabled(false);
    await stats.hydrate('222');
    await replay.hydrate();
    expect(replay.enabled).toBe(true);
    expect(stats.totalSeconds).toBe(0);
    stats.addListeningDeltaSec(5);
    await stats.hydrate('');
    expect(stats.totalSeconds).toBe(0);
    await stats.hydrate('111');
    await replay.hydrate();
    expect(replay.enabled).toBe(false);
    expect(stats.totalSeconds).toBe(100);
    await stats.hydrate('222');
    expect(stats.totalSeconds).toBe(5);
  });

  it('starts on login without a plugin, fetches credentials only on discovery, and updates the due report', async () => {
    const win = device('windows');
    win.play();
    setActivePinia(createPinia());
    const accounts = useAccountsStore();
    const stats = useStatsStore();
    const replay = useMonthlyReplayStore();
    const lan = useReplayLanStore();
    await lan.start();
    expect(messages).toHaveLength(0);
    accounts.accounts = [{ userid: '111', token: 'secret', nickname: 'private' } as AccountProfile];
    await stats.hydrate('111');
    const devices = vi.spyOn(kugouApi, 'getLoginDevices').mockResolvedValue({
      ok: true, devices: roster, currentMid: roster[0].mid, currentDfid: '',
    } as Awaited<ReturnType<typeof kugouApi.getLoginDevices>>);
    const both = await Promise.all([lan.start(), useConnectStore().ensureLocalDeviceId()]);
    const { session, snapshot, key } = messages[0];
    expect(JSON.parse(snapshot).deviceId).toBe(both[1]);
    expect(key).toBe('');
    expect(devices).not.toHaveBeenCalled();
    emit({ session, kind: 'nearby' });
    await vi.advanceTimersByTimeAsync(10);
    expect(messages.at(-1)?.key).toBe(replayAccountKey('111', roster));
    expect(JSON.stringify(messages)).not.toContain('secret');
    vi.setSystemTime(new Date(2027, 0, 1, 9));
    await replay.hydrate();
    expect(replay.due).toBe(false);
    const event = { session, kind: 'snapshot', data: JSON.stringify(win.snapshot()) };
    emit(event);
    emit(event);
    await vi.advanceTimersByTimeAsync(10);
    expect(lan.status).toBe('synced');
    expect(stats.totalSeconds).toBe(10);
    expect(replay.due).toBe(true);
    replay.announce();
    stats.addListeningDeltaSec(5);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(JSON.parse(messages.at(-1)!.snapshot).totalSeconds).toBe(5);
    expect(replay.due).toBe(false);
    lan.setEnabled(false);
    win.play();
    emit({ ...event, data: JSON.stringify(win.snapshot()) });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(stats.totalSeconds).toBe(15);
    expect(messages.at(-1)?.session).toBe('');
    expect(kv.get('replay.lan.enabled.v1')).toBe(false);
  });

  it('never inherits the other user’s data when returning to an empty primary profile', async () => {
    const stats = useStatsStore();
    await stats.hydrate('111');
    await stats.hydrate('222');
    stats.addListeningDeltaSec(5);
    await stats.hydrate('111');
    expect(stats.totalSeconds).toBe(0);
    expect(stats.exportOwnShard('pc-mac', 'macos', 'replay').monthly).toEqual({});
  });

  it('stays dormant when opted out and ignores a stale roster response after logout', async () => {
    const accounts = useAccountsStore();
    accounts.accounts = [{ userid: '111', token: 'secret' } as AccountProfile];
    const lan = useReplayLanStore();
    kv.set('replay.lan.enabled.v1', false);
    await lan.start();
    expect(messages).toHaveLength(0);
    const devices = vi.spyOn(kugouApi, 'getLoginDevices').mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 500));
      return { ok: true, devices: roster, currentMid: '', currentDfid: '' } as Awaited<ReturnType<typeof kugouApi.getLoginDevices>>;
    });
    lan.setEnabled(true);
    await vi.advanceTimersByTimeAsync(1);
    const event = { session: messages.at(-1)!.session, kind: 'nearby' };
    emit(event);
    emit(event);
    expect(devices).toHaveBeenCalledTimes(1);
    accounts.sessionExpired = true;
    lan.stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(messages.some(m => m.key)).toBe(false);
    expect(kv.has('replay.lan.credential.v1')).toBe(false);
    expect(messages.at(-1)?.session).toBe('');
  });

  it('uses a same-account cached credential offline, expires it, and never falls back to UID-only sync', async () => {
    const accounts = useAccountsStore();
    accounts.accounts = [{ userid: '111', token: 'secret' } as AccountProfile];
    const lan = useReplayLanStore();
    const key = replayAccountKey('111', roster);
    kv.set('replay.lan.credential.v1', { uid: '111', key, at: Date.now() - 86_390_000 });
    vi.spyOn(kugouApi, 'getLoginDevices').mockRejectedValue(new Error('offline'));
    await lan.start();
    expect(messages.at(-1)?.key).toBe(key);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(messages.at(-1)?.key).toBe('');
    emit({ session: messages.at(-1)!.session, kind: 'nearby' });
    await vi.advanceTimersByTimeAsync(1);
    expect(lan.status).toBe('offline');
    expect(messages.at(-1)?.key).toBe('');
    lan.stop();
  });
});
