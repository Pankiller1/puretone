import fs from 'node:fs';
import path from 'node:path';
import { compileTemplate, parse as parseSfc } from 'vue/compiler-sfc';
import { describe, expect, it } from 'vitest';
import { getActiveLyricPair } from '@/utils/lyricPair';

const rootDir = path.resolve(__dirname, '..');
const readText = (relPath: string) => fs.readFileSync(path.resolve(rootDir, relPath), 'utf8');

const lines = [
  { startMs: 0, endMs: 0, text: '' },
  { startMs: 1000, endMs: 3000, text: '第一句' },
  { startMs: 3000, endMs: 3200, text: '   ' },
  { startMs: 4000, endMs: 6000, text: '第二句' },
  { startMs: 6000, endMs: 8000, text: '第三句' },
];

describe('Cover rail lyric overlay', () => {
  it('1. picks current and next non-empty lyric lines by playback time', () => {
    expect(getActiveLyricPair(lines, 0)).toEqual({ current: '第一句', next: '第二句', index: 0 });
    expect(getActiveLyricPair(lines, 2200)).toEqual({ current: '第一句', next: '第二句', index: 0 });
    expect(getActiveLyricPair(lines, 4500)).toEqual({ current: '第二句', next: '第三句', index: 1 });
    expect(getActiveLyricPair(lines, 9000)).toEqual({ current: '第三句', next: '', index: 2 });
    expect(getActiveLyricPair([], 1000)).toBeNull();
    expect(getActiveLyricPair([{ startMs: 0, endMs: 0, text: ' ' }], 0)).toBeNull();
  });

  it('2. renders current + next lyric on the currently playing cover only', () => {
    const rel = 'src/desktop/DesktopCoverRailStage.vue';
    const code = readText(rel);
    const parsed = parseSfc(code, { filename: rel });
    expect(parsed.errors).toEqual([]);
    if (parsed.descriptor.template) {
      const compiled = compileTemplate({
        source: parsed.descriptor.template.content,
        filename: rel,
        id: 'desktop-cover-rail-lyrics',
      });
      expect(compiled.errors).toEqual([]);
    }
    expect(code).toContain('getActiveLyricPair');
    expect(code).toContain('player.lyrics?.lines');
    expect(code).toContain('slot.queueIndex === player.currentIndex && activeLyricPair');
    expect(code).toContain('data-cover-rail-lyrics');
    expect(code).toContain('data-cover-rail-lyric-current');
    expect(code).toContain('data-cover-rail-lyric-next');
    expect(code).toContain('activeLyricPair.current');
    expect(code).toContain('activeLyricPair.next');
    expect(code).toContain('.cr-cover-lyrics');
    // Centered, large lyric treatment over the middle of the cover.
    expect(code).toContain('--cr-card-size');
    expect(code).toContain('inset: 0;');
    expect(code).toContain('align-items: center;');
    expect(code).toContain('justify-content: center;');
    expect(code).toContain('text-align: center;');
    expect(code).toContain('calc(var(--cr-card-size) * 0.075)');
    expect(code).toContain('calc(var(--cr-card-size) * 0.048)');
    expect(code).toContain('-webkit-line-clamp: 3;');
    expect(code).toContain(':key="activeLyricPair.index"');
    expect(code).toContain('displayedCurrentMs.value + props.lyricOffsetMs');
    expect(code).toContain('v-if="browsing && slot.queueIndex === player.currentIndex"');
    expect(code).not.toContain('if (!isFocusedCurrent.value) return 0');
    expect(code).toContain('player.currentSong?.duration');
    expect(code).toContain('props.hudVisible || browsing.value || scrubbing.value');
    expect(code).not.toContain('v-html');
  });
});
