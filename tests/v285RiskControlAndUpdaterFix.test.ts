import fs from 'node:fs';
import path from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAccountsStore, VERIFICATION_CANCEL_COOLDOWN_MS } from '@/stores/accounts';
import { resolveKugouRouteSourceLabel } from '@/services/kugou/kugouEngine';
const readText = (relPath: string) => fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

describe('v2.8.5 Risk-Control Verification', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps plugin KuGou routes silent (skipVerification: true) and preserves headers on structured errors', () => {
    const runtimeSrc = readText('src/services/plugins/pluginRuntime.ts');
    expect(runtimeSrc).toContain('skipVerification: true');
    expect(runtimeSrc).not.toContain('skipVerification: false');
    expect(runtimeSrc).toContain('structuredHeaders');

    expect(resolveKugouRouteSourceLabel('/team/my')).toBe('自动组队活动');
    expect(resolveKugouRouteSourceLabel('/youth/day/vip')).toBe('每日签到领 VIP');
    expect(resolveKugouRouteSourceLabel('/login/qr/check')).toBe('账号登录验证');
    expect(resolveKugouRouteSourceLabel('/user/detail')).toBe('账号资料与权益');
    expect(resolveKugouRouteSourceLabel('/song/url')).toBe('歌曲音频播放');

    const modalSrc = readText('src/components/VerificationModal.vue');
    expect(modalSrc).toContain('data-verification-source');
    expect(modalSrc).toContain('accounts.pendingChallenge.sourceLabel');
  });

  it('deduplicates concurrent verification challenges and enforces 60s cancel cooldown in accounts store', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T12:00:00Z'));

    const accounts = useAccountsStore();
    const p1 = accounts.requestVerification({
      eventId: 'bj_tx_event_1',
      route: '/user/detail',
      sourceLabel: '账号资料与权益',
    });
    const p2 = accounts.requestVerification({
      eventId: 'bj_tx_event_2',
      route: '/user/vip/detail',
      sourceLabel: '账号资料与权益',
    });

    // Single-flight dedup: first challenge stays active and second awaits the same modal promise
    expect(accounts.pendingChallenge?.eventId).toBe('bj_tx_event_1');
    accounts.resolveVerification(false);
    expect(await Promise.all([p1, p2])).toEqual([false, false]);
    expect(accounts.pendingChallenge).toBeNull();

    // Immediately re-triggering during 60s cooldown resolves false silently without opening modal
    const suppressed = await accounts.requestVerification({
      eventId: 'bj_tx_event_3',
      route: '/user/detail',
      sourceLabel: '账号资料与权益',
    });
    expect(suppressed).toBe(false);
    expect(accounts.pendingChallenge).toBeNull();

    // After 60s cooldown expires, modal can open again and retry clears cooldown
    vi.advanceTimersByTime(VERIFICATION_CANCEL_COOLDOWN_MS + 100);
    const p3 = accounts.requestVerification({
      eventId: 'bj_tx_event_4',
      route: '/login/cellphone',
      sourceLabel: '账号登录验证',
    });
    expect(accounts.pendingChallenge?.eventId).toBe('bj_tx_event_4');
    accounts.resolveVerification(true);
    expect(await p3).toBe(true);
  });

  it('escapes backticks in iOS workflow release notes', () => {
    // ios-build.yml escapes backticks inside <<EOF release notes so Bash never swallows .ipa / Space / Aa
    const iosWorkflowSrc = readText('.github/workflows/ios-build.yml');
    expect(iosWorkflowSrc).toContain('单一通用 \\`.ipa\\`');
    expect(iosWorkflowSrc).toContain('\\`Space\\`');
    expect(iosWorkflowSrc).toContain('\\`Aa\\`');
  });
});
