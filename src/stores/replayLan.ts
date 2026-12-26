import { defineStore } from 'pinia';
import { ref } from 'vue';
import { echoSystem } from '@/native/echoSystem';
import { isDesktopRuntime, isMacDesktopRuntime, tauriInvoke, tauriListen } from '@/platform/runtime';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { useConnectStore } from '@/services/sync/meluneConnectService';
import { parseReplayPayload, replayAccountKey, replayPayload } from '@/services/sync/replayPayload';
import { useAccountsStore } from './accounts';
import { useStatsStore } from './stats';

const ENABLED = 'replay.lan.enabled.v1';
const CACHE = 'replay.lan.credential.v1';
const TTL = 24 * 60 * 60 * 1000;
interface CachedKey { uid: string; key: string; at: number }
interface LanEvent {
  session: string;
  kind: 'nearby' | 'snapshot' | 'listening' | 'blocked';
  data: string;
}

export const useReplayLanStore = defineStore('replayLan', () => {
  const stats = useStatsStore();
  const accounts = useAccountsStore();
  const connect = useConnectStore();
  const enabled = ref(true);
  const ready = ref(false);
  const status = ref<'waiting' | 'checking' | 'offline' | 'blocked' | 'synced'>('waiting');
  const lastSync = ref(0);
  let session = '';
  let uid = '';
  let deviceId = '';
  let credential: CachedKey | null = null;
  let unlisten: (() => void) | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let lastPublished = '';
  let lastCheck = 0;
  let queue = Promise.resolve();
  const received = new Map<string, string>();

  function active(id: string) {
    return id && id === session && enabled.value && accounts.isLoggedIn && uid === accounts.activeAccount?.userid;
  }

  // Serialize stop/start commands, including rapid switches between accounts.
  function update(id: string, key: string, snapshot: string) {
    queue = queue.then(async () => {
      if (id && !active(id)) return;
      await tauriInvoke('echo_replay_lan_update', { session: id, key, snapshot });
    }).catch(() => {
      if (id === session) {
        status.value = 'blocked';
        lastPublished = '';
      }
    });
    return queue;
  }

  function publish(force = false) {
    if (!active(session) || !deviceId) return;
    if (credential && Date.now() - credential.at >= TTL) {
      credential = null;
      force = true;
    }
    const shard = stats.exportOwnShard(deviceId, isMacDesktopRuntime() ? 'macos' : 'windows', 'replay');
    const payload = replayPayload(shard);
    const content = JSON.stringify({ ...payload, updatedAt: 0 });
    if (!force && lastPublished === content) return;
    lastPublished = content;
    return update(session, credential?.key || '', JSON.stringify(payload));
  }

  async function matchAccount(id: string) {
    if (lastCheck && Date.now() - lastCheck < 55_000) return;
    lastCheck = Date.now();
    if (!credential) status.value = 'checking';
    try {
      const result = await kugouApi.getLoginDevices();
      if (!active(id)) return;
      const key = result.ok && replayAccountKey(uid, result.devices);
      if (!key) throw new Error('No private login device list');
      const changed = key !== credential?.key;
      credential = { uid, key, at: Date.now() };
      if (changed) void publish(true);
      if (status.value === 'checking' || status.value === 'offline') status.value = 'waiting';
      await echoSystem.kvSetJson(CACHE, credential);
    } catch {
      if (active(id) && !credential) status.value = 'offline';
    }
  }

  async function receive(event: LanEvent) {
    const id = event.session;
    if (!active(id)) return;
    if (event.kind === 'nearby') return matchAccount(id);
    if (event.kind === 'blocked') { status.value = 'blocked'; return; }
    if (event.kind === 'listening') { status.value = 'waiting'; return; }
    if (event.kind !== 'snapshot' || !credential) return;
    const shard = parseReplayPayload(event.data, deviceId);
    if (!shard) return;
    if (received.get(shard.deviceId) !== event.data) {
      received.set(shard.deviceId, event.data);
      try {
        await stats.mergePeerShards({ [shard.deviceId]: shard }, deviceId);
      } catch {
        if (active(id)) {
          received.delete(shard.deviceId);
          status.value = 'blocked';
        }
        return;
      }
    }
    if (active(id)) {
      lastSync.value = Date.now();
      status.value = 'synced';
    }
  }

  function stop() {
    if (session) void update('', '', '');
    session = uid = deviceId = lastPublished = '';
    credential = null;
    lastSync.value = lastCheck = 0;
    status.value = 'waiting';
    received.clear();
    clearInterval(timer);
    unlisten?.();
    unlisten = undefined;
  }

  async function start() {
    stop();
    if (!isDesktopRuntime() || !accounts.isLoggedIn) return;
    uid = accounts.activeAccount?.userid || '';
    if (!uid) return;
    const id = session = crypto.getRandomValues(new Uint32Array(4)).join('-');
    try {
      if (!ready.value) {
        const saved = await echoSystem.kvGetJson(ENABLED, true);
        if (id !== session) return;
        enabled.value = saved !== false;
        ready.value = true;
      }
      if (!active(id)) return;
      const [localId, cached] = await Promise.all([
        connect.ensureLocalDeviceId(), echoSystem.kvGetJson<CachedKey | null>(CACHE, null),
      ]);
      if (!active(id)) return;
      const cleanup = await tauriListen<LanEvent>('replay-lan', event => { void receive(event); });
      if (!active(id)) { cleanup(); return; }
      unlisten = cleanup;
      deviceId = localId;
      if (cached?.uid === uid && Date.now() - cached.at < TTL && /^[a-f0-9]{64}$/.test(cached.key)) credential = cached;
      timer = setInterval(() => { void publish(); }, 15_000);
      await publish(true);
    } catch {
      if (active(id)) status.value = 'blocked';
    }
  }

  function setEnabled(value: boolean) {
    enabled.value = value;
    if (value) void start();
    else stop();
    void echoSystem.kvSetJson(ENABLED, value).catch(() => { status.value = 'blocked'; });
  }

  return { enabled, ready, status, lastSync, start, stop, setEnabled, publish };
});
