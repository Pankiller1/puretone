import fs from 'node:fs';
import path from 'node:path';
import { compileTemplate, parse as parseSfc } from 'vue/compiler-sfc';
import { describe, expect, it } from 'vitest';
import { getSoloLyricState } from '@/utils/soloLyrics';
import { getTheaterPigments, getTheaterPlacement } from '@/utils/theaterStage';
import { sanitizeDesktopImmersiveMode } from '@/desktop/desktopState';
import { zhCN, zhTW, enUS } from '@/i18n/messages';

const rootDir = path.resolve(__dirname, '..');
const readText = (relPath: string) => fs.readFileSync(path.resolve(rootDir, relPath), 'utf8');

describe('Desktop macOS Ink & Rouge / 粉墨登场 Stage Mode', () => {
  it('1. places each lyric line deterministically at random safe zones without repeating adjacent zones', () => {
    const a1 = getTheaterPlacement('song-hash-1', 0, '第一句歌词');
    const a2 = getTheaterPlacement('song-hash-1', 0, '第一句歌词');
    expect(a1).toEqual(a2);

    const placements = [0, 1, 2, 3, 4].map((i) => getTheaterPlacement('song-hash-1', i, `第${i}句`));
    for (let i = 0; i < placements.length; i += 1) {
      const p = placements[i];
      expect(p.xPct).toBeGreaterThanOrEqual(31);
      expect(p.xPct).toBeLessThanOrEqual(69);
      expect(p.yPct).toBeGreaterThanOrEqual(26);
      expect(p.yPct).toBeLessThanOrEqual(64);
      expect(Math.abs(p.rotationDeg)).toBeLessThanOrEqual(3.6);
      if (i > 0) expect(p.zone).not.toBe(placements[i - 1].zone);
    }
  });

  it('2. builds bright gouache pigments from palette accents with fallbacks', () => {
    const colors = getTheaterPigments(
      { accentLight: '#3456BE', accentDark: '#6B96FF', fluidColors: ['#111111', '#222222', '#333333', '#444444'] },
      1,
    );
    expect(colors).toHaveLength(3);
    for (const color of colors) expect(color).toMatch(/^#[0-9A-F]{6}$/i);
    expect(colors).toContain('#6B96FF');

    const fallback = getTheaterPigments(null, 0);
    expect(fallback).toHaveLength(3);
    for (const color of fallback) expect(color).toMatch(/^#[0-9A-F]{6}$/i);
  });

  it('3. includes translation in resolved lyric state when present', () => {
    const state = getSoloLyricState(
      [{ startMs: 1000, endMs: 4000, text: 'Hello world', translation: '你好世界' }],
      1500,
    );
    expect(state?.text).toBe('Hello world');
    expect(state?.translation).toBe('你好世界');
  });

  it('4. registers theater mode and renders watercolor lyric stage with translation support', () => {
    expect(sanitizeDesktopImmersiveMode('theater')).toBe('theater');
    expect(zhCN['desktop.stage.modeTheater']).toBe('粉墨登场');
    expect(zhTW['desktop.stage.modeTheater']).toBe('粉墨登場');
    expect(enUS['desktop.stage.modeTheater'].trim().length).toBeGreaterThan(0);

    const rel = 'src/desktop/DesktopImmersiveStage.vue';
    const code = readText(rel);
    const parsed = parseSfc(code, { filename: rel });
    expect(parsed.errors).toEqual([]);
    if (parsed.descriptor.template) {
      const compiled = compileTemplate({
        source: parsed.descriptor.template.content,
        filename: rel,
        id: 'desktop-theater-stage',
      });
      expect(compiled.errors).toEqual([]);
    }
    expect(code).toContain("{ id: 'theater', label: t('desktop.stage.modeTheater') }");
    expect(code).toContain('getTheaterPlacement');
    expect(code).toContain('getTheaterPigments');
    expect(code).toContain('data-stage-theater-view');
    expect(code).toContain('data-stage-theater-lyric');
    expect(code).toContain('data-stage-theater-translation');
    expect(code).toContain('dt-theater-bg-veil');
    expect(code).toContain('dt-theater-wash');
    expect(code).toContain('dt-theater-blob');
    expect(code).toContain('dt-theater-splatter');
    expect(code).toContain('mix-blend-mode: screen');
    expect(code).toContain("settings.showTranslation ? state.translation : ''");
    expect(code).toContain('Kaiti SC');
    expect(code).toContain('dtTheaterBloom');
    expect(code).toContain('dtTheaterBleedIn');
    expect(code).toContain("v-if=\"desktop.immersiveMode === 'solo' || desktop.immersiveMode === 'theater'\"");
    expect(code).toContain('data-stage-theater-controls');
    expect(code).not.toContain('v-html');
  });
});
