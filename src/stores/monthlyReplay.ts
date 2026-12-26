import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { echoSystem } from '@/native/echoSystem';
import type { EffectiveLocale } from '@/i18n';
import { formatMonthKey, isMonthKey, parseMonthKey, shiftMonthKey } from '@/utils/monthlyReport';
import { useStatsStore } from './stats';

const STORAGE_KEY = 'replay.delivery.v1';
interface DeliveryState {
  enabled: boolean;
  handled: string;
}

export function replayMonthLabel(key: string, locale: EffectiveLocale) {
  const date = parseMonthKey(key);
  if (!date) return key;
  return new Date(date.year, date.month - 1, 1).toLocaleDateString(locale, { year: 'numeric', month: 'long' });
}

export function replayRelease(monthKey: string) {
  const { year, month } = parseMonthKey(monthKey)!;
  return new Date(year, month, 1, 9);
}

// Acknowledgements stay on this device, separate from synced listening statistics.
export const useMonthlyReplayStore = defineStore('monthlyReplay', () => {
  const stats = useStatsStore();
  const now = ref(new Date());
  const current = computed(() => formatMonthKey(now.value));
  const previous = computed(() => shiftMonthKey(current.value, -1));
  const enabled = ref(true);
  const ready = ref(false);
  const handled = ref('');
  const invitation = ref('');
  const requestedMonth = ref('');
  const hasPrevious = computed(() => {
    const bucket = stats.monthly[previous.value];
    return Boolean(bucket && (bucket.seconds > 0 || bucket.plays > 0));
  });
  const latest = computed(() => hasPrevious.value ? previous.value : current.value);
  const due = computed(() => ready.value && enabled.value && hasPrevious.value &&
    handled.value < previous.value && now.value >= replayRelease(previous.value));

  let scope = '';
  async function hydrate() {
    if (ready.value && scope === stats.archiveScope) return;
    ready.value = false;
    invitation.value = '';
    requestedMonth.value = '';
    scope = stats.archiveScope;
    const key = STORAGE_KEY + scope;
    const saved = await echoSystem.kvGetJson<Partial<DeliveryState>>(key, {});
    if (key !== STORAGE_KEY + stats.archiveScope) return;
    enabled.value = saved?.enabled !== false;
    handled.value = isMonthKey(saved?.handled) ? saved.handled : '';
    now.value = new Date();
    ready.value = true;
  }

  function persist() {
    void echoSystem.kvSetJson(STORAGE_KEY + scope, { enabled: enabled.value, handled: handled.value }).catch(() => {});
  }

  function setEnabled(value: boolean) {
    enabled.value = value;
    if (!value) invitation.value = '';
    persist();
  }

  function acknowledge(key: string) {
    if (key === invitation.value) invitation.value = '';
    if (key !== previous.value || key <= handled.value) return;
    handled.value = key;
    persist();
  }

  function announce() {
    if (!due.value) return;
    acknowledge(previous.value);
    invitation.value = previous.value;
  }

  function refresh() {
    now.value = new Date();
    if (invitation.value !== previous.value || !hasPrevious.value) invitation.value = '';
  }

  return {
    now, current, latest, previous, ready, enabled, invitation, requestedMonth,
    due, hydrate, setEnabled, refresh, acknowledge, announce,
  };
});
