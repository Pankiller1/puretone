import CryptoJS from 'crypto-js';
import type { PeerListeningShard, StatBucket } from '@/stores/stats';
import { normalizeMonthlyBucket, pruneMonthlyBuckets } from '@/utils/monthlyReport';

// A public user ID alone must never enable a transfer. Both installations need
// the same private roster from KuGou. No tokens, MIDs or account IDs go on LAN.
export function replayAccountKey(uid: string, devices: { mid: string; dfid: string }[]): string {
  const ids = devices.map(d => [d.mid, d.dfid].map(v => (v || '').trim().toLowerCase())
    .find(id => /^[a-z0-9_-]{12,128}$/.test(id) && !/^0+$/.test(id))).filter(Boolean);
  if (!uid || !ids.length) return '';
  return CryptoJS.SHA256(JSON.stringify(['melune-replay-v1', uid, [...new Set(ids)].sort()])).toString();
}

function counter(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
    ? value : 0;
}

// Use a whitelist on the sending and receiving sides. In particular local files
// may have a filesystem path in the track ID or artwork URL.
export function replayPayload(shard: PeerListeningShard): PeerListeningShard {
  const daily: Record<string, StatBucket> = {};
  for (const [day, value] of Object.entries(shard.daily || {})) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && value) {
      daily[day] = { seconds: counter(value.seconds), plays: counter(value.plays) };
    }
  }
  const monthly = pruneMonthlyBuckets(shard.monthly, { stripSongCovers: true });
  const songs = normalizeMonthlyBucket({ songs: shard.songs }, undefined, {
    maxSongs: 120, stripSongCovers: true,
  }).songs;
  for (const map of [songs, ...Object.values(monthly).map(m => m.songs)]) {
    for (const [key, track] of Object.entries(map)) {
      if (/[/\\:?]/.test(key) || key.length > 128 || key in Object.prototype) {
        delete map[key];
        track.key = 'private-' + CryptoJS.SHA256(key).toString();
        map[track.key] = track;
      }
    }
  }
  return {
    deviceId: shard.deviceId,
    platform: shard.platform === 'macos' ? 'macos' : 'windows',
    totalSeconds: counter(shard.totalSeconds), totalPlays: counter(shard.totalPlays),
    daily, monthly, songs, updatedAt: counter(shard.updatedAt),
  };
}

export function parseReplayPayload(data: string, selfId: string) {
  if (!data || data.length > 1024 * 1024) return null;
  try {
    const shard = JSON.parse(data) as PeerListeningShard;
    if (typeof shard?.deviceId !== 'string' || !/^pc-[a-z0-9_-]{1,80}$/i.test(shard.deviceId) ||
        shard.deviceId === selfId || !shard.monthly || !shard.daily || !shard.songs ||
        counter(shard.totalPlays) !== shard.totalPlays || counter(shard.totalSeconds) !== shard.totalSeconds) return null;
    return replayPayload(shard);
  } catch {
    return null;
  }
}
