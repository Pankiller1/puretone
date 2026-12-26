import { createPinia } from 'pinia';
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sanitizeDesktopImmersiveMode, useDesktopStore } from '@/desktop/desktopState';
import DesktopImmersiveStage from '@/desktop/DesktopImmersiveStage.vue';
import { usePlayerStore } from '@/stores/player';
import { zhCN, zhTW, enUS } from '@/i18n/messages';
import { computeDesiredScrollY, hitTestLyricLine, layoutLyricLines } from '@/utils/lyricCanvasEngine';
import { findActiveLyricIndex } from '@/utils/lyricClock';
import { preparePoemLines } from '@/utils/poemLyrics';

afterEach(() => { vi.useRealTimers(); });

describe('Soft Glow', () => {
  it('keeps saved centered selections and updates each locale', () => {
    expect(sanitizeDesktopImmersiveMode('centered')).toBe('centered');
    expect([zhCN, zhTW, enUS].map(locale => locale['desktop.stage.modeCentered'])).toEqual([
      '柔光诗篇', '柔光詩篇', 'Soft Glow',
    ]);
  });

  it('adds only long, timed instrumental gaps without changing lyric timestamps or seeks', () => {
    const lines = [
      { text: '窗', startMs: 5500, endMs: 7200, translation: 'Window' },
      { text: '海', startMs: 14000, endMs: 0 },
      { text: '风', startMs: 24000, endMs: 25900 },
    ];
    const cues = preparePoemLines(lines);
    expect(cues.map(cue => cue.startMs)).toEqual([0, 5500, 7200, 14000, 24000]);
    expect(cues[findActiveLyricIndex(cues, 9300)].interlude).toBe(true);
    expect(cues[findActiveLyricIndex(cues, 15000)]).toBe(lines[1]);
    expect(preparePoemLines([{ text: ' ', startMs: 10000, endMs: 15000 }])).toEqual([]);
    expect(lines).toHaveLength(3);
  });

  it('balances long phrases, keeps word timing and centres the whole translated cue', () => {
    const text = '一二三四五六七八九十甲';
    const words = [...text].map((c, i) => ({text: c, startMs: i * 100, durationMs: 100}));
    const line = { text, words, startMs: 0, endMs: 1600, translation: 'A short phrase' };
    const options = {
      viewportWidth: 464, viewportHeight: 520, fontSize: 'standard' as const, centered: true, showTranslation: true,
    };
    const measure = (token: string) => 40 * token.length;
    const poem = layoutLyricLines([line], { ...options, poem: true }, measure);
    const cue = poem.lines[0];
    expect(cue.mainRows.map(row => row.text.length)).toEqual([6, 5]);
    expect(cue.mainRows.flatMap(row => row.tokens.map(t => t.startMs))).toEqual(words.map(w => w.startMs));
    const scroll = computeDesiredScrollY(poem, 0, options.viewportHeight);
    expect(cue.y + cue.height / 2 - scroll).toBe(260);
    expect(hitTestLyricLine(poem, scroll + 260)?.startMs).toBe(0);
    const normal = layoutLyricLines([line], options, measure);
    expect(normal.lines[0].mainRows.map(row => row.text.length)).toEqual([10, 1]);
    expect(normal.metrics.mainFontSize).toBeLessThan(poem.metrics.mainFontSize);
  });

  function renderStage(coverUrl: string, mode: 'centered' | 'studio' = 'centered') {
    vi.useFakeTimers();
    const pinia = createPinia();
    const app = createSSRApp(DesktopImmersiveStage).use(pinia);
    const desktop = useDesktopStore(pinia);
    desktop.immersiveMode = mode;
    desktop.immersiveOpen = true;
    const player = usePlayerStore(pinia);
    player.queue = [{ id: '1', hash: '1', title: '晚潮', artist: '南枝', album: '', duration: 180, coverUrl }];
    player.currentIndex = 0;
    return renderToString(app);
  }

  it('uses the current artwork for both the backdrop and the sharp foreground cover', async () => {
    const html = await renderStage('/cover.jpg');
    expect(html).toMatch(/data-poem-background[^>]*>\s*<img[^>]*src="\/cover.jpg"/);
    expect(html.match(/src="\/cover.jpg"/g)).toHaveLength(2);
    expect(html).not.toContain('dt-poem-wash');
    expect(html).not.toContain('data-fluid-static');
    expect(html).not.toContain('data-desktop-spectrum');
    expect(html).not.toContain('data-vinyl-deck');
  });

  it('uses a palette wash when the cover is missing and retains controls without lyrics', async () => {
    const html = await renderStage('');
    expect(html).toContain('dt-poem-wash');
    expect(html).toContain('data-stage-poem');
    expect(html).toContain('is-instrumental');
    expect(html).toContain('role="slider"');
    expect(html).not.toContain('src=""');
  });

  it('keeps the shared fluid backdrop in studio mode', async () => {
    const html = await renderStage('/cover.jpg', 'studio');
    expect(html).toContain('data-fluid-static');
    expect(html).not.toContain('data-poem-background');
  });
});
