import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sanitizeAccentThemeMode } from '@/stores/settings';

const rootDir = path.resolve(__dirname, '..');
const readText = (relPath: string) => fs.readFileSync(path.resolve(rootDir, relPath), 'utf8');

describe('Accent theme naming cleanup', () => {
  it('1. migrates legacy accent mode values to clear canonical names', () => {
    expect(sanitizeAccentThemeMode('classic-red')).toBe('apple-music-red');
    expect(sanitizeAccentThemeMode('apple-red')).toBe('moonlit-indigo');
    expect(sanitizeAccentThemeMode('apple-music-red')).toBe('apple-music-red');
    expect(sanitizeAccentThemeMode('moonlit-indigo')).toBe('moonlit-indigo');
    expect(sanitizeAccentThemeMode('apple-music-red-white')).toBe('dynamic');
    expect(sanitizeAccentThemeMode('dynamic')).toBe('dynamic');
    expect(sanitizeAccentThemeMode('unknown')).toBe('dynamic');
  });

  it('2. uses unambiguous IDs across desktop settings and accent consumers', () => {
    const settings = readText('src/stores/settings.ts');
    const view = readText('src/desktop/views/DesktopSettingsView.vue');
    const player = readText('src/stores/player.ts');
    const shell = readText('src/desktop/DesktopShell.vue');
    const lyrics = readText('src/components/KrcLyricsView.vue');

    expect(settings).toContain(
      "export type AccentThemeMode = 'dynamic' | 'apple-music-red' | 'moonlit-indigo';",
    );
    expect(settings).not.toContain('apple-music-red-white');
    expect(view).toContain("id: 'apple-music-red' as AccentThemeMode");
    expect(view).toContain("id: 'moonlit-indigo' as AccentThemeMode");
    expect(view).not.toContain('apple-music-red-white');
    expect(view).not.toContain("'classic-red'");
    expect(view).not.toContain("id: 'apple-red'");
    expect(player).toContain("mode === 'apple-music-red'");
    expect(player).toContain("mode === 'moonlit-indigo'");
    expect(shell).toContain("settings.accentMode === 'apple-music-red'");
    expect(shell).toContain("settings.accentMode === 'moonlit-indigo'");
    expect(lyrics).toContain("settings.accentMode === 'apple-music-red'");
    expect(lyrics).toContain("settings.accentMode === 'moonlit-indigo'");
  });
});
