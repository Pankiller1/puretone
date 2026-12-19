import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { zhCN, zhTW, enUS } from '@/i18n/messages';

const rootDir = path.resolve(__dirname, '..');
const readText = (relPath: string) => fs.readFileSync(path.resolve(rootDir, relPath), 'utf8');

describe('macOS Desktop Apple Music Red & White Theme + Song Table Refinement', () => {
  it('1. ships the red & white desktop theme preset with light and dark surfaces', () => {
    const settings = readText('src/stores/settings.ts');
    const css = readText('src/desktop/desktop-glass.css');
    const palette = readText('src/services/playback/coverPalette.ts');
    const player = readText('src/stores/player.ts');
    const view = readText('src/desktop/views/DesktopSettingsView.vue');

    expect(settings).toContain("'apple-music-red-white'");
    expect(settings).toContain('sanitizeAccentThemeMode');
    expect(settings).toContain("root.setAttribute('data-accent-theme', 'apple-music-red-white')");
    expect(settings).toContain("root.removeAttribute('data-accent-theme')");

    expect(palette).toContain("light: '#E60012'");
    expect(palette).toContain("dark: '#FF2D3A'");
    expect(player).toContain("mode === 'apple-music-red-white'");
    expect(player).toContain('APPLE_MUSIC_RED_WHITE_ACCENT');
    expect(player).toContain('APPLE_MUSIC_RED_WHITE_FLUID_COLORS');

    expect(view).toContain("id: 'apple-music-red-white'");
    expect(view).toContain('accentAppleMusicRedWhite');

    // Light surface: white canvas + grouped gray, dark surface: black canvas, red accent in both.
    const lightStart = css.indexOf('html[data-accent-theme="apple-music-red-white"] {');
    expect(lightStart).toBeGreaterThan(-1);
    const darkStart = css.indexOf('html.dark[data-accent-theme="apple-music-red-white"] {');
    expect(darkStart).toBeGreaterThan(lightStart);
    const lightBlock = css.slice(lightStart, darkStart);
    const darkBlock = css.slice(darkStart, darkStart + 2600);

    expect(lightBlock).toContain('--dt-canvas-bg: #ffffff;');
    expect(lightBlock).toContain('--bg-grouped: #f5f5f7;');
    expect(lightBlock).toContain('--text-primary: #1d1d1f;');
    expect(lightBlock).toContain('--dt-selected-row: rgba(230, 0, 18, 0.11);');
    expect(darkBlock).toContain('--dt-canvas-bg: #000000;');
    expect(darkBlock).toContain('--text-primary: #f5f5f7;');
    expect(darkBlock).toContain('--dt-selected-row: rgba(255, 45, 58, 0.18);');

    // Inline labels in all three locales.
    for (const key of ['desktop.settings.accentAppleMusicRedWhite'] as const) {
      expect(zhCN[key].trim().length).toBeGreaterThan(0);
      expect(zhTW[key].trim().length).toBeGreaterThan(0);
      expect(enUS[key].trim().length).toBeGreaterThan(0);
    }
  });

  it('2. refines the desktop song table to an Apple Music style list', () => {
    const table = readText('src/desktop/DesktopSongTable.vue');

    // 48px row height aligned with the virtual list item height.
    expect(table).toContain('const ROW_HEIGHT = 48;');
    expect(table).toContain('itemHeight: ROW_HEIGHT');
    expect(table).toContain('h-12 px-3 rounded-[8px]');

    // Larger 40px artwork with a calm 8px radius.
    expect(table).toContain('w-10 h-10 rounded-[8px] overflow-hidden');

    // No zebra striping on rows; only a subtle hover background and current/selection highlight.
    expect(table).not.toContain("displayIdx % 2 === 1");
    expect(table).not.toContain('bg-[var(--bg-subtle)]/28');
    expect(table).toContain("'hover:bg-[var(--dt-hover-row)]'");
    expect(table).toContain("isCurrent(entry.song) ? 'am-accent-text font-semibold' : 'text-[var(--text-primary)] font-medium'");

    // Existing desktop interactions remain intact.
    expect(table).toContain('data-row-quick-fav');
    expect(table).toContain('data-row-quick-play-next');
    expect(table).toContain('data-row-quick-add-playlist');
    expect(table).toContain('data-row-quick-more');
    expect(table).toContain('dt-row-secondary-action');
    expect(table).toContain('data-desktop-virtual-rows');
    expect(table).toContain('@container dtstage');
  });

  it('3. monthly report accent surfaces follow the active theme accent', () => {
    const report = readText('src/components/MonthlyListeningReport.vue');
    expect(report).toContain('text-[var(--accent)]');
    expect(report).toContain('background: var(--accent);');
    expect(report).toContain('rgba(var(--accent-rgb, 52, 86, 190)');
    expect(report).not.toContain('linear-gradient(135deg, #3456be 0%, #7c9bff 100%)');
  });
});

describe('macOS Desktop Home Streamlining', () => {
  it('removes quick access, official charts, new song express, and playlist plaza from desktop home', () => {
    const home = readText('src/desktop/views/DesktopHomeView.vue');
    expect(home).not.toContain('data-desktop-home-quick-picks');
    expect(home).not.toContain('data-home-quick-card');
    expect(home).not.toContain('data-desktop-home-rankings');
    expect(home).not.toContain('data-desktop-home-new-songs');
    expect(home).not.toContain('data-desktop-home-top-playlists');
    expect(home).not.toContain('loadPublicDiscovery');
    expect(home).not.toContain('rankCharts');
    expect(home).not.toContain('topPlaylists');
    expect(home).not.toContain('getTopPlaylists');
    expect(home).not.toContain('getNewSongs');
    expect(home).not.toContain('getRankList');

    // Kept personalized sections.
    expect(home).toContain('data-desktop-home-editorial-picks');
    expect(home).toContain('data-desktop-home-playlists');
    expect(home).toContain('data-desktop-home-recent');
    expect(home).toContain('data-desktop-home-follow-new');
  });
});
