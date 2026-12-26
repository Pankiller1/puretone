<script setup lang="ts">
import { Icon } from '@iconify/vue';
import iconBell from '@iconify/icons-tabler/bell';
import iconBellOff from '@iconify/icons-tabler/bell-off';
import { useI18n } from '@/i18n';
import { useMonthlyReplayStore } from '@/stores/monthlyReplay';

const { t } = useI18n();
const replay = useMonthlyReplayStore();
</script>

<template>
  <div v-if="replay.ready" class="reminder" data-monthly-reminder>
    <Icon :icon="replay.enabled ? iconBell : iconBellOff" class="shrink-0 w-4 h-4" />
    <div class="flex-1">
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <strong>{{ t('monthly.remind') }}</strong>
        <span>{{ t('monthly.schedule') }}</span>
        <span v-if="replay.enabled">{{ t('monthly.inApp') }}</span>
      </div>
    </div>
    <button
      type="button"
      class="reminder-switch"
      role="switch"
      :aria-label="t('monthly.remind')"
      :aria-checked="replay.enabled"
      @click="replay.setEnabled(!replay.enabled)"
    ><span /></button>
  </div>
</template>

<style scoped>
.reminder {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.4;
}
.reminder strong { color: var(--text-primary); font-weight: 600; }
.reminder-switch {
  flex: none;
  cursor: pointer;
  width: 38px;
  border: 0;
  padding: 2px;
  background: rgba(128, 128, 128, .38);
  border-radius: 20px;
}
.reminder-switch span {
  display: block;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: white;
  box-shadow: 0 1px 4px rgba(0, 0, 0, .18);
  transition: transform .2s ease;
}
.reminder-switch[aria-checked="true"] { background: var(--accent); }
.reminder-switch[aria-checked="true"] span { transform: translateX(16px); }
</style>
