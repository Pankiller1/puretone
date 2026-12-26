import fs from 'node:fs';
import path from 'node:path';
import { compileTemplate, parse as parseSfc } from 'vue/compiler-sfc';
import { describe, expect, it } from 'vitest';
import {
  isKugouRiskControlResponse,
  parseFollowedArtistsPayload,
} from '@/services/kugou/kugouEngine';
import { validatePluginManifest } from '@/services/plugins/registryClient';
import { FALLBACK_APP_VERSION } from '@/utils/appVersion';

const rootDir = path.resolve(__dirname, '..');
const readText = (relPath: string) => fs.readFileSync(path.resolve(rootDir, relPath), 'utf8');

describe('MELUNE v2.8.5 Formal Release — Login Risk Rescue, Followed Artists, Live Island Lyrics & Plugin Curation', () => {
  it('1. Login risk-control detector & LoginModal inline rescue eliminate dead-end modal loops', () => {
    expect(
      isKugouRiskControlResponse({
        status: 502,
        body: { status: 0, error_code: 20028, data: { event_id: 'bj_tx_event_cc6bd924' } },
      }),
    ).toMatchObject({ isRisk: true, eventId: 'bj_tx_event_cc6bd924', errorCode: 20028 });

    expect(
      isKugouRiskControlResponse({
        status: 502,
        headers: { 'ssa-code': 'bj_tx_event_hdr123' },
        body: { status: 0 },
      }),
    ).toMatchObject({ isRisk: true, eventId: 'bj_tx_event_hdr123' });

    expect(
      isKugouRiskControlResponse({
        status: 200,
        body: { status: 1, data: { userid: 123, token: 'ok' } },
      }).isRisk,
    ).toBe(false);

    const engineSrc = readText('src/services/kugou/kugouEngine.ts');
    expect(engineSrc).toContain("callKugouRoute('/login', { username, password }, { skipAuth: true, skipVerification: true })");
    expect(engineSrc).toContain("callKugouRoute('/login/cellphone', { mobile, code }, { skipAuth: true, skipVerification: true })");
    expect(engineSrc).toContain("callKugouRoute('/captcha/sent', { mobile }, { skipAuth: true, skipVerification: true })");

    const loginModalSrc = readText('src/components/LoginModal.vue');
    expect(loginModalSrc).toContain('data-login-risk-rescue');
    expect(loginModalSrc).toContain('data-login-risk-switch-sms');
    expect(loginModalSrc).toContain('data-password-risk-hint');

    const verifyModalSrc = readText('src/components/VerificationModal.vue');
    expect(verifyModalSrc).toContain('overflow-hidden min-w-0');
    expect(verifyModalSrc).toContain('data-verification-event-pill');
    expect(verifyModalSrc).toContain('overflow-wrap: anywhere');
  });

  it('2. Followed Artists parser filters singer entries cleanly and wires Mobile & Desktop UI', () => {
    const parsed = parseFollowedArtistsPayload({
      status: 1,
      data: {
        lists: [
          {
            singerid: 3520,
            nickname: '周杰伦',
            pic: 'http://singerimg.kugou.com/uploadpic/softhead/{size}/jay.jpg',
            fans_count: 15800000,
            song_count: 420,
            album_count: 35,
          },
          {
            // Non-singer regular user entry should be skipped
            singerid: 0,
            nickname: '普通好友',
            userid: 99999,
          },
          {
            // Duplicate singerid should be deduplicated
            singerid: 3520,
            nickname: '周杰伦重复',
          },
          {
            singer_id: '8888',
            singername: '陈奕迅',
            k_pic: 'https://singerimg.kugou.com/eason_{size}.jpg',
            fanscount: 12300000,
          },
        ],
      },
    });

    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      id: '3520',
      name: '周杰伦',
      fansCount: 15800000,
      isFollow: true,
    });
    expect(parsed[0].avatar).toContain('240');
    expect(parsed[1]).toMatchObject({
      id: '8888',
      name: '陈奕迅',
      fansCount: 12300000,
      isFollow: true,
    });

    const routerSrc = readText('src/router/index.ts');
    expect(routerSrc).toContain("path: '/followed-artists'");
    expect(routerSrc).toContain('FollowedArtistsView.vue');

    const libMobileSrc = readText('src/views/LibraryView.vue');
    expect(libMobileSrc).toContain('data-library-followed-artists-entry');
    expect(libMobileSrc).toContain("router.push('/followed-artists')");

    const libDesktopSrc = readText('src/desktop/views/DesktopLibraryView.vue');
    expect(libDesktopSrc).toContain('data-desktop-library-tab');
    expect(libDesktopSrc).toContain('data-desktop-library-followed-artists');
    expect(libDesktopSrc).toContain('handleUnfollowArtist');
  });

  it('3. Android Live Island & status bar live lyrics wire into Media3 notification cleanly', () => {
    const svcKt = readText('android/app/src/main/java/com/xhd2005/puretone/player/EchoPlaybackService.kt');
    expect(svcKt).toContain('liveLyricProvider = { if (lockScreenLyricsEnabled) currentLiveLyric else "" }');
    expect(svcKt).toContain('resolveIslandCriticalText');
    expect(svcKt).toContain('FLAG_ALWAYS_SHOW_TICKER');
    expect(svcKt).toContain('FLAG_ONLY_UPDATE_TICKER');
    expect(svcKt).toContain('n.tickerText = activeIslandLyric');

    const messagesSrc = readText('src/i18n/messages.ts');
    expect(messagesSrc).toContain("'settings.lockLyrics': '灵动岛 / 状态栏 / 锁屏实时歌词'");
  });

  it('4. Plugin iOS platform filtering and 6-featured official registry curation', () => {
    const manifest = validatePluginManifest({
      protocol: 'melune-ext/v1',
      id: 'melune-ios-test',
      name: 'Test Plugin',
      version: '1.0.0',
      author: 'Hayden Xue',
      description: 'desc',
      sha256: 'a'.repeat(64),
      platforms: ['android', 'ios', 'desktop'],
      permissions: ['storage'],
    });
    expect(manifest.platforms).toEqual(['android', 'ios', 'desktop']);

    const hubSrc = readText('src/components/PluginHubTab.vue');
    expect(hubSrc).toContain('isIosUiMode');
    expect(hubSrc).toContain("!plg.platforms.includes('ios')");

    const siblingRegPath = path.resolve(rootDir, '../melune-plugins/melune-registry.json');
    if (fs.existsSync(siblingRegPath)) {
      const reg = JSON.parse(fs.readFileSync(siblingRegPath, 'utf8'));
      const featuredIds = reg.plugins.filter((p: any) => p.featured).map((p: any) => p.id).sort();
      expect(featuredIds).toEqual([
        'melune-connect',
        'melune-daily-checkin',
        'melune-folia',
        'melune-local-music',
        'melune-smart-unblock',
        'melune-song-download',
      ]);
      const audioMatch = reg.plugins.find((p: any) => p.id === 'melune-audio-match');
      expect(audioMatch?.platforms).toEqual(['android', 'desktop']);
      const teamVip = reg.plugins.find((p: any) => p.id === 'melune-team-vip');
      expect(teamVip?.featured).toBe(false);
    }
  });

  it('5. Compiles all modified/new Vue SFCs cleanly with zero v-html and aligns v2.8.5 metadata', () => {
    expect(FALLBACK_APP_VERSION).toBe('2.8.5');
    expect(readText('CHANGELOG.md')).toContain('## v2.8.5');
    expect(readText('CHANGELOG-DESKTOP.md')).toContain('## desktop-v2.8.5');

    const sfcs = [
      'src/components/LoginModal.vue',
      'src/components/VerificationModal.vue',
      'src/views/FollowedArtistsView.vue',
      'src/views/LibraryView.vue',
      'src/desktop/views/DesktopLibraryView.vue',
      'src/components/PluginHubTab.vue',
    ];
    for (const rel of sfcs) {
      const src = readText(rel);
      expect(src).not.toContain('v-html');
      const parsed = parseSfc(src, { filename: rel });
      expect(parsed.errors).toEqual([]);
      if (parsed.descriptor.template) {
        const compiled = compileTemplate({
          source: parsed.descriptor.template.content,
          filename: rel,
          id: rel,
        });
        expect(compiled.errors).toEqual([]);
      }
    }
  });
});
