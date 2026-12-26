<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconX from '@iconify/icons-tabler/x';
import { useI18n } from '@/i18n';
import { isDesktopRuntime } from '@/platform/runtime';
import { useAccountsStore } from '@/stores/accounts';
import { useReplayLanStore } from '@/stores/replayLan';
import { useUiStore } from '@/stores/ui';
import { useDesktopStore } from '@/desktop/desktopState';
import { replayMonthLabel, replayRelease, useMonthlyReplayStore } from '@/stores/monthlyReplay';
import { isMonthKey } from '@/utils/monthlyReport';

const props = defineProps<{ desktopMode: boolean }>();
const { t, effectiveLocale } = useI18n();
const router = useRouter();
const replay = useMonthlyReplayStore();
const desktop = useDesktopStore();
const accounts = useAccountsStore();
const lan = isDesktopRuntime() ? useReplayLanStore() : null;
// App remounts delivery only after loading the next account's archive.
const account = accounts.activeAccount?.userid;
const signedIn = computed(() => accounts.isLoggedIn && accounts.activeAccount?.userid === account);
watch(signedIn, loggedIn => {
  if (loggedIn) void lan?.start();
  else lan?.stop();
}, { immediate: true });
const ui = useUiStore();
const visible = ref(!document.hidden);
const hovering = ref(false);
const focused = ref(false);
const available = computed(() => visible.value && !ui.hasModalOverlay &&
  !(props.desktopMode && (desktop.miniPlayerMode || desktop.immersiveOpen)));
const label = computed(() => replayMonthLabel(replay.invitation, effectiveLocale.value));
let timer: ReturnType<typeof setTimeout>;
let disposed = false;

const hydrated = ref(false);
watch(() => hydrated.value && available.value && replay.due, (show, _, onCleanup) => {
  if (!show) return;
  const announce = () => {
    hovering.value = false;
    focused.value = false;
    replay.announce();
  };
  if (!lan || !signedIn.value || !lan.enabled) return announce();
  // Give a nearby desktop one discovery cycle before delivery. An offline peer
  // never prevents the invitation, and later merges still update the report.
  void lan.publish(true);
  const fallback = setTimeout(announce, 5_000);
  const stop = watch(() => lan.lastSync, announce);
  onCleanup(() => { clearTimeout(fallback); stop(); });
});

// Only count time while the invitation can be seen. Keep it open for keyboard and pointer users.
watch(() => available.value && !hovering.value && !focused.value && replay.invitation,
  (key, _, onCleanup) => {
    if (!key) return;
    const dismiss = setTimeout(() => { replay.invitation = ''; }, 18_000);
    onCleanup(() => clearTimeout(dismiss));
  },
);

function open(key: string) {
  if (!isMonthKey(key)) return;
  replay.acknowledge(key);
  replay.requestedMonth = key;
  if (props.desktopMode) {
    void router.push('/desktop/replay');
  } else {
    ui.openAccountSheet('profile');
  }
}

// Recompute local calendar boundaries on wake and after a timezone change.
function tick() {
  clearTimeout(timer);
  replay.refresh();
  const now = replay.now;
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const release = replayRelease(replay.previous);
  const next = release > now && release < midnight ? release : midnight;
  timer = setTimeout(tick, Math.min(3_600_000, next.getTime() - now.getTime()));
}

function resume() {
  visible.value = !document.hidden;
  if (!visible.value) return;
  void lan?.publish();
  tick();
}

onMounted(async () => {
  await replay.hydrate();
  if (disposed) return;
  tick();
  hydrated.value = true;
  window.addEventListener('focus', resume);
  document.addEventListener('visibilitychange', resume);
});

onUnmounted(() => {
  disposed = true;
  lan?.stop();
  clearTimeout(timer);
  window.removeEventListener('focus', resume);
  document.removeEventListener('visibilitychange', resume);
});
</script>

<template>
  <Transition name="replay-arrival">
    <aside
      v-if="available && replay.invitation"
      class="replay-arrival" role="status" data-replay-invitation
      @mouseenter="hovering = true" @mouseleave="hovering = false"
      @focusin="focused = true" @focusout="focused = false"
    >
      <button type="button" class="replay-message" @click="open(replay.invitation)">
        <span class="replay-stamp" aria-hidden="true">{{ replay.invitation.slice(-2) }}</span>
        <span>
          <strong>{{ t('monthly.arrived', { month: label }) }}</strong>
          <span>{{ t('monthly.invitation') }}</span>
        </span>
      </button>
      <button type="button" class="replay-dismiss" :aria-label="t('common.close')" @click="replay.invitation = ''">
        <Icon :icon="iconX" />
      </button>
    </aside>
  </Transition>
</template>

<style scoped>
.replay-arrival {
  position: fixed;
  top: calc(var(--safe-top, 0px) + 68px);
  right: 16px;
  z-index: 52;
  display: flex;
  align-items: flex-start;
  width: min(354px, calc(100vw - 32px));
  background: linear-gradient(var(--bg-card), var(--bg-card)), var(--bg-canvas);
  border: 1px solid var(--hairline);
  border-radius: 18px;
  box-shadow: 0 10px 34px rgba(0, 0, 0, .14);
}
.replay-arrival button {
  border: 0;
  background: transparent;
  cursor: pointer;
  color: var(--text-secondary);
}
.replay-message {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 13px;
  padding: 16px 0 16px 16px;
  text-align: left;
  font-size: 12px;
  line-height: 1.5;
}
.replay-message strong { display: block; color: var(--text-primary); font-size: 14px; margin-bottom: 3px; }
.replay-stamp {
  display: grid;
  place-items: center;
  flex: 0 0 52px;
  height: 52px;
  border-radius: 50%;
  background: radial-gradient(circle, #e62944 48%, #222 49%, #111 66%, #333 67%);
  color: white;
  font: italic bold 19px Georgia, serif;
  transform: rotate(-12deg);
}
.replay-dismiss { padding: 12px; font-size: 16px; }
@media (prefers-reduced-motion: no-preference) {
  .replay-arrival-enter-active, .replay-arrival-leave-active { transition: opacity .24s, transform .3s; }
  .replay-arrival-enter-from, .replay-arrival-leave-to { opacity: 0; transform: translateY(-10px); }
}
</style>
