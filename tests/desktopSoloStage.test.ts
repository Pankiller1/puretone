import fs from 'node:fs';
import path from 'node:path';
import { compileTemplate, parse as parseSfc } from 'vue/compiler-sfc';
import { createPinia } from 'pinia';
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { describe, expect, it, vi } from 'vitest';
import {
  SOLO_LYRIC_DIM_OPACITY,
  SOLO_LYRIC_GAP_FADE_MS,
  SOLO_LYRIC_GAP_HOLD_MS,
  getSoloLyricState,
} from '@/utils/soloLyrics';
import { sanitizeDesktopImmersiveMode, useDesktopStore } from '@/desktop/desktopState';
import DesktopImmersiveStage from '@/desktop/DesktopImmersiveStage.vue';
import { usePlayerStore } from '@/stores/player';
import { useSettingsStore } from '@/stores/settings';
import { zhCN, zhTW, enUS } from '@/i18n/messages';

const rootDir = path.resolve(__dirname, '..');
const readText = (relPath: string) => fs.readFileSync(path.resolve(rootDir, relPath), 'utf8');

const lines = [
  { startMs: 1000, endMs: 2500, text: '第一句歌词' },
  { startMs: 3000, endMs: 4500, text: '' },
  { startMs: 5000, endMs: 9000, text: '第二句歌词' },
  { startMs: 14000, endMs: 16000, text: '第三句歌词' },
];

describe('Desktop macOS Solo Monologue Stage Mode', () => {
  it('1. resolves active, dimmed previous and long-gap faded lyric states', () => {
    expect(getSoloLyricState(lines, 0)).toBeNull();
    expect(getSoloLyricState([], 5000)).toBeNull();

    const active = getSoloLyricState(lines, 1600);
    expect(active?.text).toBe('第一句歌词');
    expect(active?.opacity).toBe(1);
    expect(active?.phase).toBe('active');

    // After the line ends, keep the previous line dimmed.
    const held = getSoloLyricState(lines, 2500);
    expect(held?.text).toBe('第一句歌词');
    expect(held?.opacity).toBeCloseTo(SOLO_LYRIC_DIM_OPACITY, 5);
    expect(held?.phase).toBe('hold');

    // Long instrumental gap between lines 2 and 3: retain dimmed, then fade out completely.
    const gapStart = 9000;
    const fading = getSoloLyricState(
      lines,
      gapStart + SOLO_LYRIC_GAP_HOLD_MS + SOLO_LYRIC_GAP_FADE_MS / 2,
    );
    expect(fading?.text).toBe('第二句歌词');
    expect(fading?.opacity).toBe(0);
    expect(fading?.phase).toBe('fade');
    const hidden = getSoloLyricState(
      lines,
      gapStart + SOLO_LYRIC_GAP_HOLD_MS + SOLO_LYRIC_GAP_FADE_MS + 50,
    );
    expect(hidden?.opacity).toBe(0);
    expect(hidden?.phase).toBe('hidden');

    // Timestamp-gap lyric (LRC style endMs == next startMs) switches cleanly to the next line.
    const lrcLines = [
      { startMs: 0, endMs: 5000, text: 'A' },
      { startMs: 5000, endMs: 9000, text: 'B' },
    ];
    expect(getSoloLyricState(lrcLines, 5200)?.text).toBe('B');
    expect(getSoloLyricState(lrcLines, 5200)?.opacity).toBe(1);

    // Long lines get compact sizing classes, allowed to wrap up to two lines.
    expect(getSoloLyricState([{ startMs: 0, endMs: 5000, text: '这是一句比较长的歌词用来测试自动缩小字号以及最多两行显示的效果' }], 1000)?.sizeClass).toBe('is-long');
    expect(
      getSoloLyricState(
        [{ startMs: 0, endMs: 5000, text: 'This is an extremely long lyric line used to verify that very long sentences receive the compact font size class without breaking the layout' }],
        1000,
      )?.sizeClass,
    ).toBe('is-very-long');
  });

  it('2. registers solo mode in the stage mode menu and locales', () => {
    expect(sanitizeDesktopImmersiveMode('solo')).toBe('solo');
    expect(zhCN['desktop.stage.modeSolo']).toBe('独角戏');
    expect(zhTW['desktop.stage.modeSolo']).toBe('獨角戲');
    expect(enUS['desktop.stage.modeSolo']).toBe('Solo');
  });

  it('3. renders centered single-line lyric with close reflection and shared fluid cover background', () => {
    const rel = 'src/desktop/DesktopImmersiveStage.vue';
    const code = readText(rel);
    const parsed = parseSfc(code, { filename: rel });
    expect(parsed.errors).toEqual([]);
    if (parsed.descriptor.template) {
      const compiled = compileTemplate({
        source: parsed.descriptor.template.content,
        filename: rel,
        id: 'desktop-solo-stage',
      });
      expect(compiled.errors).toEqual([]);
    }
    expect(code).toContain("{ id: 'solo', label: t('desktop.stage.modeSolo') }");
    expect(code).toContain('getSoloLyricState');
    expect(code).toContain('data-stage-solo-view');
    expect(code).toContain('data-stage-solo-lyric');
    expect(code).toContain('<FluidCoverBackground');
    expect(code).not.toContain('dt-solo-bg-veil');
    expect(code).toContain('dt-solo-reflection');
    expect(code).toContain("desktop.immersiveMode === 'solo'");
    expect(code).not.toContain('rotateY(');
    expect(code).not.toContain('perspective:');
    expect(code).not.toContain('desktopSoloPerspective');
    expect(code).toContain('top: calc(100% + 2px);');
    expect(code).toContain('dt-solo-text-wrap');
    expect(code).toContain('filter: drop-shadow(0 8px 26px rgba(0, 0, 0, 0.55));');
    expect(code).toContain('.dt-solo-line-fade');
    expect(code).toContain(':class="`is-${soloLyric.phase}`"');
    expect(code).toContain('transition: opacity 900ms cubic-bezier(0.22, 1, 0.36, 1);');
    expect(code).toContain('transition-duration: 1800ms;');
    expect(code).toContain('transition: opacity 420ms cubic-bezier(0.22, 1, 0.36, 1);');
    expect(code).toContain('.dt-solo-reflection.is-far');
    expect(code).toContain('prefers-reduced-motion: no-preference');
    expect(code).toContain('.dt-solo-stage.has-motion.is-playing.has-line .dt-solo-spotlight');
    expect(code).toContain('var(--stage-energy)');
    expect(code).not.toContain('text-shadow:');
    expect(code).toContain('-webkit-line-clamp: 2;');
    // Basic playback controls remain available inside Solo mode.
    expect(code).toContain('data-stage-solo-controls');
    expect(code).toContain('data-stage-solo-meta');
    expect(code).toContain("player.currentSong?.title || t('app.fullName')");
    expect(code).toContain('player.currentSong.artist');
    expect(code).toContain('flex items-baseline gap-1.5 min-w-0 whitespace-nowrap');
    expect(code).toContain('text-[17.5px] font-semibold text-white/94 truncate min-w-0');
    expect(code).toContain('text-[15.5px] font-medium text-white/58 truncate min-w-0 max-w-[52%] shrink-0');
    expect(code).toContain("hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'");
    expect(code).toContain('data-stage-solo-prev');
    expect(code).toContain('data-stage-solo-play');
    expect(code).toContain('data-stage-solo-next');
    expect(code).toContain('data-stage-solo-progress');
    expect(code).toContain("@click=\"player.previous()\"");
    expect(code).toContain("@click=\"player.togglePlay()\"");
    expect(code).toContain("@click=\"player.next()\"");
    expect(code).not.toContain('KrcLyricsView\n              v-if="stageContentReady"\n              :active="desktop.immersiveOpen && desktop.immersiveMode === \'solo\'"');
    expect(code).not.toContain('v-html');
    const settingsView = readText('src/desktop/views/DesktopSettingsView.vue');
    expect(settingsView).not.toContain('data-settings-solo-perspective-row');
    expect(settingsView).not.toContain('desktopSoloPerspective');
  });

  it('4. keeps one readable lyric and two decorative reflections, with the beam dimmed during gaps', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', () => 1);
    try {
      const render = async (position: number, buffering = false, motion = true) => {
        const pinia = createPinia();
        const app = createSSRApp(DesktopImmersiveStage).use(pinia);
        const desktop = useDesktopStore(pinia);
        desktop.immersiveMode = 'solo';
        desktop.immersiveOpen = true;
        const player = usePlayerStore(pinia);
        player.lyrics.lines = lines;
        player.currentTimeMs = position;
        player.audioEnergy = 0.75;
        player.isPlaying = true;
        player.isBuffering = buffering;
        useSettingsStore(pinia).desktopImmersiveMotion = motion;
        return renderToString(app);
      };
      const active = await render(1600);
      expect(active).toContain('has-line is-playing has-motion');
      expect(active).toContain('class="dt-solo-spotlight" aria-hidden="true"');
      expect(active.match(/class="dt-solo-reflection[^"]*" aria-hidden="true"/g)).toHaveLength(2);
      expect(active.match(/第一句歌词/g)).toHaveLength(3);
      const intro = await render(0);
      expect(intro).not.toContain('dt-solo-reflection');
      expect(intro).toContain('dt-solo-spotlight');
      expect(intro).not.toContain('has-line');
      const gap = await render(9600);
      expect(gap).not.toContain('has-line');
      expect(gap).toContain('is-hold');
      expect(await render(1600, true)).not.toContain('is-playing');
      expect(await render(1600, false, false)).not.toContain('has-motion');
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});
