import { describe, expect, it } from 'vitest';
import { zhCN, zhTW, enUS } from '@/i18n/messages';
import { FALLBACK_APP_VERSION } from '@/utils/appVersion';

describe('v2.4.8 Settings & Trilingual Keys', () => {
  it('provides complete zh-CN, zh-TW, and en copy for OEM note keys', () => {
    const keys = [
      'settings.oemIslandToggle',
    ] as const;

    for (const k of keys) {
      expect(zhCN[k].trim().length).toBeGreaterThan(0);
      expect(zhTW[k].trim().length).toBeGreaterThan(0);
      expect(enUS[k].trim().length).toBeGreaterThan(0);
    }
    expect(FALLBACK_APP_VERSION).toMatch(/^2\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  });
});
