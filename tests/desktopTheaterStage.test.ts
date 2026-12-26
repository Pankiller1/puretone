import fs from 'node:fs';
import path from 'node:path';
import { compileTemplate, parse as parseSfc } from 'vue/compiler-sfc';
import { describe, expect, it } from 'vitest';
import { createPinia } from 'pinia';
import { createSSRApp, h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { getSoloLyricState, prepareSoloLyrics } from '@/utils/soloLyrics';
import { createInkSpray, paintTheaterWash } from '@/utils/theaterInk';
import { prepareTheaterGlyphs, theaterGlyphOpacity } from '@/utils/theaterLyrics';
import { parseKrcText, parseNeteaseYrcText } from '@/services/playback/krcParser';
import { useSettingsStore } from '@/stores/settings';
import DesktopTheaterLine from '@/desktop/components/DesktopTheaterLine.vue';
import { getTheaterPigments, getTheaterPlacement } from '@/utils/theaterStage';
import { sanitizeDesktopImmersiveMode } from '@/desktop/desktopState';
import type { CoverPalette } from '@/types/music';
import { zhCN, zhTW, enUS } from '@/i18n/messages';

const palette: CoverPalette = {
  accentLight: '#3456BE',
  accentDark: '#6B96FF',
  fluidColors: ['#111111', '#222222', '#333333', '#444444'],
};

const rootDir = path.resolve(__dirname, '..');
const readText = (relPath: string) => fs.readFileSync(path.resolve(rootDir, relPath), 'utf8');

describe('Desktop macOS Ink & Rouge / 粉墨登场 Stage Mode', () => {
  it('1. places each lyric line deterministically at random safe zones without repeating adjacent zones', () => {
    const a1 = getTheaterPlacement('song-hash-1', 0, '第一句歌词');
    const a2 = getTheaterPlacement('song-hash-1', 0, '第一句歌词');
    expect(a1).toEqual(a2);

    const placements = Array.from({ length: 9 }, (_, i) => getTheaterPlacement('song-hash-1', i, `第${i}句`));
    expect(new Set(placements.map(p => p.zone)).size).toBe(9);
    for (let i = 0; i < placements.length; i += 1) {
      const p = placements[i];
      expect(p.xPct).toBeGreaterThanOrEqual(35);
      expect(p.xPct).toBeLessThanOrEqual(65);
      expect(p.yPct).toBeGreaterThanOrEqual(26);
      expect(p.yPct).toBeLessThanOrEqual(64);
      expect(Math.abs(p.rotationDeg)).toBeLessThanOrEqual(2.5);
      const dx = Math.cos(p.throwDeg * Math.PI / 180);
      if (p.xPct < 45) expect(dx).toBeGreaterThan(0);
      if (p.xPct > 55) expect(dx).toBeLessThan(0);
      if (i > 0) {
        expect(p.zone).not.toBe(placements[i - 1].zone);
        expect(p.rotationDeg * placements[i - 1].rotationDeg).toBeLessThan(0);
      }
    }
  });

  it('2. keeps the album pigments while changing the tint between lines', () => {
    const colors = getTheaterPigments(palette, 1);
    const next = getTheaterPigments(palette, 2);
    expect(colors.slice(0, 2)).toEqual([palette.accentLight, palette.accentDark]);
    expect(next.slice(0, 2)).toEqual(colors.slice(0, 2));
    expect(next[2]).not.toBe(colors[2]);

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
    expect(code).toContain('data-stage-theater-view');
    expect(code).toContain('dt-theater-bg-veil');
    expect(code).toContain('<DesktopTheaterLine');
    expect(code).toContain("v-if=\"desktop.immersiveMode === 'solo' || desktop.immersiveMode === 'theater'\"");
    expect(code).toContain('data-stage-theater-controls');
    expect(code).not.toContain('v-html');
  });

  it('5. reuses the prepared line between ticks and shortens overlapping cues', () => {
    const timeline = prepareSoloLyrics([
      { startMs: 1600, endMs: 1900, text: '第二句' },
      { startMs: 1000, endMs: 3000, text: '第一句' },
      { startMs: 1300, endMs: 1400, text: ' ' },
    ]);
    const first = getSoloLyricState(timeline, 1000);
    expect(first?.durationMs).toBe(600);
    expect(getSoloLyricState(timeline, 1300)).toBe(first);
    expect(getSoloLyricState(timeline, 1600)?.text).toBe('第二句');
    expect(getSoloLyricState(timeline, 1100)).toBe(first);
    expect(getSoloLyricState(timeline, 7000)?.phase).toBe('hidden');
  });

  it('6. layers the ink throw behind the lyric and optional translation', async () => {
    const render = async (translated: boolean, positionMs = 100) => {
      const line = getSoloLyricState(
        [{ startMs: 0, endMs: 500, text: '月落一池青', translation: 'Moonlight' }], 0,
      )!;
      const pinia = createPinia();
      const app = createSSRApp(() => h(DesktopTheaterLine, { line, songKey: 'song', palette, positionMs }));
      app.use(pinia);
      const settings = useSettingsStore(pinia);
      settings.showTranslation = translated;
      settings.desktopImmersiveMotion = translated;
      settings.lyricFontFamily = translated ? 'system' : 'pingfang';
      return renderToString(app);
    };
    const html = await render(true);
    expect(html).toContain('data-stage-theater-lyric');
    expect(html).toContain('dt-theater-wash');
    expect(html).toContain('class="ink-throw"');
    expect(html).toContain('class="ink-spray"');
    expect(html.indexOf('ink-spray')).toBeLessThan(html.indexOf('dt-theater-text'));
    expect(html).toContain('Kaiti SC');
    expect(html).toContain('data-stage-theater-glyphs');
    expect(html).toMatch(/style="opacity:1;"[^>]*>月<\/span>/);
    expect(html).toMatch(/style="opacity:0.5;"[^>]*>落<\/span>/);
    expect(html).toMatch(/style="opacity:0;"[^>]*>一<\/span>/);
    expect(html).not.toContain('mask-image');
    expect(await render(true, 480)).toMatch(/style="opacity:1;"[^>]*>青<\/span>/);
    expect(html).toContain('月落一池青');
    expect(html).toContain('data-stage-theater-translation');
    expect(html).toContain('Moonlight');
    const still = await render(false);
    expect(still).toContain('is-still');
    expect(still).not.toContain('data-stage-theater-glyphs');
    expect(still).toContain('月落一池青');
    expect(still).toContain('PingFang SC');
    expect(still).not.toContain('Moonlight');
  });

  it('uses absolute KRC and YRC cue times and subdivides words without charging for spaces', () => {
    for (const lyrics of [
      parseKrcText('[1000,3000]<150,800,0>月 光<1800,500,0>落'),
      parseNeteaseYrcText('[1000,3000](1150,800,0)月 光(2800,500,0)落'),
    ]) {
      const line = getSoloLyricState(lyrics.lines, 1500)!;
      const plan = prepareTheaterGlyphs(line).filter(cue => cue.text.trim());
      expect(plan.map(cue => cue.startMs)).toEqual([1150, 1550, 2800]);
      expect(theaterGlyphOpacity(plan[1], 1470)).toBe(0);
      expect(theaterGlyphOpacity(plan[1], 1550)).toBe(0.5);
      expect(theaterGlyphOpacity(plan[1], 1630)).toBe(1);
      expect(theaterGlyphOpacity(plan[2], 2700)).toBe(0);
    }
  });

  it('budgets untimed lines, preserves graphemes and handles a final open-ended lyric', () => {
    for (const endMs of [0, 1250]) {
      const line = getSoloLyricState([{ startMs: 1000, endMs, text: '春é👩‍🎨' }], 1000)!;
      const plan = prepareTheaterGlyphs(line);
      expect(plan.map(cue => cue.text)).toEqual(['春', 'é', '👩‍🎨']);
      expect(plan[2].startMs).toBeGreaterThan(plan[1].startMs);
      expect(theaterGlyphOpacity(plan[2], endMs || 3000)).toBe(1);
      const wrongWords = [{ text: '春', startMs: 1230, durationMs: 20 }];
      expect(prepareTheaterGlyphs({ ...line, words: wrongWords })).toEqual(plan);
    }
  });

  it('keeps overlapping words aligned to their own start times', () => {
    const lyrics = parseKrcText('[1000,3000]<0,900,0>夜<500,1000,0>色\n[1900,1000]<0,500,0>深');
    const plan = prepareTheaterGlyphs(getSoloLyricState(lyrics.lines, 1200)!);
    expect(theaterGlyphOpacity(plan[0], 1500)).toBe(1);
    expect(theaterGlyphOpacity(plan[1], 1500)).toBe(0.5);
    expect(theaterGlyphOpacity(plan[1], 1900)).toBe(1);
  });

  it('holds long notes at full opacity, preserves rests and shortens fades for fast words', () => {
    const lyrics = parseKrcText('[1000,4000]<0,2200,0>星<2800,60,0>光');
    const [first, last] = prepareTheaterGlyphs(getSoloLyricState(lyrics.lines, 1000)!);
    expect(theaterGlyphOpacity(first, 920)).toBe(0);
    expect(theaterGlyphOpacity(first, 1000)).toBe(0.5);
    expect(theaterGlyphOpacity(first, 1080)).toBe(1);
    expect(theaterGlyphOpacity(first, 3700)).toBe(1);
    expect(theaterGlyphOpacity(last, 3770)).toBe(0);
    expect(theaterGlyphOpacity(last, 3800)).toBe(0.5);
    expect(theaterGlyphOpacity(last, 3830)).toBe(1);
  });

  it('restores the same fade after a seek or lyric offset change', () => {
    const source = prepareSoloLyrics([{ startMs: 1000, endMs: 3000, text: '月光' }]);
    const opacityAt = (position: number, offset = 0) => {
      const time = position + offset;
      const line = getSoloLyricState(source, time);
      return line && prepareTheaterGlyphs(line).map(glyph => theaterGlyphOpacity(glyph, time));
    };
    expect(opacityAt(919)).toBeNull();
    expect(opacityAt(920)).toEqual([0, 0]);
    expect(opacityAt(1460)).toEqual([1, 0.15625]);
    expect(opacityAt(1540)).toEqual([1, 0.84375]);
    expect(opacityAt(2200)).toEqual([1, 1]);
    expect(opacityAt(1460)).toEqual([1, 0.15625]);
    expect(opacityAt(1260, 200)).toEqual([1, 0.15625]);
  });

  it('7. paints reproducible ink with a dense center and feathered edges', () => {
    const paint = (seed: number) => {
      const width = 128, height = 64;
      const data = new Uint8ClampedArray(width * height * 4);
      const ctx = {
        canvas: { width, height },
        createImageData: () => ({ data }),
        putImageData() {},
      } as unknown as CanvasRenderingContext2D;
      paintTheaterWash(ctx, seed, getTheaterPigments(palette));
      return data.filter((_, i) => i % 4 === 3);
    };
    const alpha = paint(42);
    expect(alpha).toEqual(paint(42));
    expect(alpha).not.toEqual(paint(43));
    expect(alpha.slice(0, 128).some(Boolean)).toBe(false);
    expect(alpha[128 * 32 + 64]).toBeGreaterThan(220);
    expect(alpha.slice(-128).some(Boolean)).toBe(false);
  });

  it('8. varies the spray by cue, including trailing specks that outrun the main strokes', () => {
    const jets = createInkSpray(42);
    expect(jets[0]).toEqual(createInkSpray(42)[0]);
    expect(jets[0]).not.toEqual(createInkSpray(43)[0]);
    expect(jets.some(jet => Math.cos(jet.angle) < 0)).toBe(true);
    expect(jets.some(jet => Math.cos(jet.angle) > 0)).toBe(true);
    const beads = jets.flatMap(jet => jet.droplets);
    expect(beads.some(bead => bead.size < 4)).toBe(true);
    expect(beads.some(bead => bead.size > 20)).toBe(true);
    expect(jets.some(jet => jet.droplets.some(bead => bead.x > jet.length))).toBe(true);
  });
});
