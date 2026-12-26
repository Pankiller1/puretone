import fs from 'node:fs';
import path from 'node:path';
import { compileTemplate, parse as parseSfc } from 'vue/compiler-sfc';
import { describe, expect, it } from 'vitest';
import {
  COVER_RAIL_CAPACITY,
  COVER_RAIL_PITCH_RATIO,
  coverRailIndex,
  nearestCoverRailPosition,
  applyCoverRailOverscroll,
  buildCoverRailSlotTransform,
  buildCoverRailTiltTransform,
  clampCoverRailIndex,
  computeCoverRailCardSize,
  computeCoverRailCardTransform,
  computeCoverRailSnapTarget,
  getCoverRailVisibleRange,
} from '@/utils/coverRail';
import { sanitizeDesktopImmersiveMode } from '@/desktop/desktopState';
import { zhCN, zhTW, enUS } from '@/i18n/messages';

const rootDir = path.resolve(__dirname, '..');
const readText = (relPath: string) => fs.readFileSync(path.resolve(rootDir, relPath), 'utf8');

describe('Desktop macOS Cover Gallery (Cover Rail) Immersive Stage Mode', () => {
  it('1. Geometry math matches the approved flat horizontal subtle-3D shelf formula', () => {
    expect(clampCoverRailIndex(-2, 10)).toBe(0);
    expect(clampCoverRailIndex(4.6, 10)).toBe(5);
    expect(clampCoverRailIndex(99, 10)).toBe(9);
    expect(clampCoverRailIndex(3, 0)).toBe(0);

    expect(computeCoverRailCardSize(1320, 600)).toBe(396);
    expect(computeCoverRailCardSize(980, 360)).toBe(281);
    expect(computeCoverRailCardSize(1600, 900)).toBe(480);
    expect(computeCoverRailCardSize(0, 0)).toBe(300);

    const pitch = 300 * COVER_RAIL_PITCH_RATIO;
    const center = computeCoverRailCardTransform(0, pitch);
    expect(center).toMatchObject({
      offset: 0,
      tx: 0,
      ty: 0,
      scale: 1,
      rotateYDeg: 0,
      opacity: 1,
      zIndex: 1000,
    });
    expect(buildCoverRailSlotTransform(center)).toContain('translate3d(0.00px, 0.00px, 0) scale(1.0000)');
    expect(buildCoverRailTiltTransform(center)).toBe('none');

    const right1 = computeCoverRailCardTransform(1, pitch);
    expect(right1.tx).toBeCloseTo(pitch, 5);
    expect(right1.ty).toBe(10);
    expect(right1.scale).toBeCloseTo(0.86, 5);
    expect(right1.rotateYDeg).toBe(-10);
    expect(right1.zIndex).toBe(900);
    expect(buildCoverRailTiltTransform(right1)).toBe('perspective(1200px) rotateY(-10.00deg)');

    const left2 = computeCoverRailCardTransform(-2, pitch);
    expect(left2.tx).toBeCloseTo(-1.8 * pitch, 5);
    expect(left2.ty).toBe(18);
    expect(left2.scale).toBeCloseTo(0.74, 5);
    expect(left2.rotateYDeg).toBe(17);
    expect(left2.opacity).toBeCloseTo(0.95, 5);
    expect(left2.zIndex).toBe(800);

    const right3 = computeCoverRailCardTransform(3, pitch);
    expect(right3.scale).toBeCloseTo(0.64, 5);
    expect(right3.rotateYDeg).toBe(-23);
    expect(right3.opacity).toBeCloseTo(0.84, 5);

    const right4 = computeCoverRailCardTransform(4, pitch);
    expect(right4.opacity).toBeCloseTo(0.68, 5);
    expect(right4.ty).toBe(32);

    expect(right1.blurPx).toBe(0);
    expect(right4.blurPx).toBeGreaterThan(right3.blurPx);
    expect(computeCoverRailCardTransform(4.5, pitch).opacity).toBe(0);
  });

  it('shows nine distinct slots even at either end, preserving shuffle order across the seam', () => {
    expect(COVER_RAIL_CAPACITY).toBe(9);
    const order = [8, 1, 6, 3, 5, 2, 7, 4, 0];
    for (const center of [-18, -1, 0, 4, 8, 9, 20]) {
      const { start, end } = getCoverRailVisibleRange(center, order.length);
      expect(start).toBe(center - 4);
      expect(end).toBe(center + 4);
      const queueIndices = Array.from({ length: end - start + 1 }, (_, i) =>
        order[coverRailIndex(start + i, order.length)],
      );
      expect(new Set(queueIndices).size).toBe(9);
      expect(queueIndices[4]).toBe(order[(center + 18) % 9]);
    }
    expect(coverRailIndex(-1, 12)).toBe(11);
    expect(coverRailIndex(12, 12)).toBe(0);
    expect(nearestCoverRailPosition(0, 11.8, 12)).toBe(12);
    expect(nearestCoverRailPosition(11, 0, 12)).toBe(-1);
    expect(computeCoverRailSnapTarget(-1.2, 0, 11)).toBe(-1);
    expect(applyCoverRailOverscroll(12, 11)).toBe(12);
  });

  it('leaves all four neighbours visible at typical viewport sizes with progressively tighter gaps', () => {
    for (const [width, height] of [[710, 280], [936, 385], [1264, 592], [1860, 846]]) {
      const size = computeCoverRailCardSize(width, height);
      let outer = size / 2;
      let lastX = 0;
      let lastGap = Infinity;
      for (let index = 1; index <= 4; index++) {
        const card = computeCoverRailCardTransform(index, size * COVER_RAIL_PITCH_RATIO);
        const edge = card.tx + size * card.scale / 2;
        expect(edge).toBeGreaterThan(outer + 0.12 * size);
        expect(edge).toBeLessThan(width / 2);
        expect(card.tx - lastX).toBeLessThan(lastGap);
        lastGap = card.tx - lastX;
        lastX = card.tx;
        outer = edge;
      }
    }
  });

  it('2. Short queues do not duplicate songs and keep their rubber-band endpoints', () => {
    expect(getCoverRailVisibleRange(0, 0)).toEqual({ start: 0, end: -1 });
    expect(getCoverRailVisibleRange(5, 3)).toEqual({ start: 0, end: 2 });
    expect(coverRailIndex(-1, 3)).toBe(0);
    expect(coverRailIndex(3, 3)).toBe(2);
    expect(applyCoverRailOverscroll(2.4, 5)).toBe(2.4);
    expect(applyCoverRailOverscroll(-1, 5)).toBeCloseTo(-0.26, 6);
    expect(applyCoverRailOverscroll(6, 5)).toBeCloseTo(5.26, 6);

    expect(computeCoverRailSnapTarget(2.4, 0, 5)).toBe(2);
    expect(computeCoverRailSnapTarget(2.6, 0, 5)).toBe(3);
    expect(computeCoverRailSnapTarget(0.2, 30, 5)).toBe(2); // fast flick skips covers but clamps, no wrap
    expect(computeCoverRailSnapTarget(5.2, 30, 5)).toBe(5);
    expect(computeCoverRailSnapTarget(-0.4, -30, 5)).toBe(0);
    expect(computeCoverRailSnapTarget(3, 0, 0)).toBe(0);
  });

  it('3. Registers as the 4th desktop immersive mode wired into DesktopImmersiveStage', () => {
    expect(sanitizeDesktopImmersiveMode('covers')).toBe('covers');
    expect(sanitizeDesktopImmersiveMode('mosaic')).toBe('studio');
    expect(sanitizeDesktopImmersiveMode('coverflow')).toBe('studio');

    const stageSrc = readText('src/desktop/DesktopImmersiveStage.vue');
    expect(stageSrc).toContain("import DesktopCoverRailStage from './DesktopCoverRailStage.vue'");
    expect(stageSrc).toContain("{ id: 'covers', label: t('desktop.stage.modeCovers') }");
    expect(stageSrc).toContain('<DesktopCoverRailStage');
    expect(stageSrc).toContain(":active=\"desktop.immersiveOpen && desktop.immersiveMode === 'covers'\"");
    expect(stageSrc).toContain("v-else-if=\"desktop.immersiveMode === 'centered'\"");

    const stateSrc = readText('src/desktop/desktopState.ts');
    expect(stateSrc).toContain("export type DesktopImmersiveMode = 'studio' | 'centered' | 'vinyl' | 'covers' | 'solo' | 'theater'");
    expect(stateSrc).toContain("if (mode === 'covers') return 'covers'");

    for (const dict of [zhCN, zhTW, enUS]) {
      expect(dict['desktop.stage.modeCovers'].trim().length).toBeGreaterThan(0);
    }
  });

  it('4. Cover rail SFC compiles cleanly and implements drag, wheel, keyboard, click and playback selection', () => {
    const rel = 'src/desktop/DesktopCoverRailStage.vue';
    const code = readText(rel);
    const parsed = parseSfc(code, { filename: rel });
    expect(parsed.errors).toEqual([]);
    if (parsed.descriptor.template) {
      const compiled = compileTemplate({
        source: parsed.descriptor.template.content,
        filename: rel,
        id: 'desktop-cover-rail-stage',
      });
      expect(compiled.errors).toEqual([]);
    }
    expect(code).not.toContain('v-html');
    expect(code).not.toContain('color-mix(');
    expect(code).not.toContain(':global(.dark)');
    expect(code).not.toContain('oklch(');

    expect(code).toContain('data-desktop-cover-rail-stage');
    expect(code).toContain('data-cover-rail-deck');
    expect(code).toContain('data-rail-index');
    expect(code).toContain('data-cover-rail-meta');
    expect(code).toContain('@pointerdown="onPointerDown"');
    expect(code).toContain('@wheel.prevent="onWheel"');
    expect(code).toContain("window.addEventListener('keydown', onKeyDown, true)");
    expect(code).toContain('applyCoverRailOverscroll');
    expect(code).toContain('computeCoverRailSnapTarget');
    expect(code).toContain('stepCriticallyDampedSpring');
    expect(code).toContain('player.playQueueIndex');
    expect(code).toContain('ResizeObserver');
    expect(code).toContain('cancelAnimationFrame');
    // Shuffle mode presents covers in the active shuffle playback cycle order.
    expect(code).toContain('player.shufflePlaybackOrder');
    expect(code).toContain('displayOrder');
    expect(code).toContain(':data-rail-queue-index="slot.queueIndex"');

    // Browsing by drag/wheel/keyboard only moves focus; clicking a card commits playback.
    expect(code).toContain('BROWSE_IDLE_RETURN_MS = 2000');
    expect(code).toContain('scheduleBrowseReturn');
    expect(code).toContain('runBrowseReturnCheck');
    expect(code).toContain(
      'springToIndex(projected, Math.max(-16, Math.min(16, velocity * 0.55)), { commit: false });',
    );
    expect(code).toContain("springToIndex(next, 0, { commit: false });");
    expect(code).toContain("springToIndex(position, 0, { commit: true });");
    expect(code).toContain('nearestCoverRailPosition(currentDisplayPosition.value, focusPos, displayOrder.value.length)');
    expect(code).toContain('springToIndex(nearest, 0, { commit: false });');
  });

  it('5. Immersive stage mode selector is a click-to-expand menu that scales to future modes', () => {
    const src = readText('src/desktop/DesktopImmersiveStage.vue');
    expect(src).toContain('stageModeMenuOpen');
    expect(src).toContain('toggleStageModeMenu');
    expect(src).toContain('selectStageMode');
    expect(src).toContain('activeStageModeLabel');
    expect(src).toContain('data-stage-mode-trigger');
    expect(src).toContain('data-stage-mode-menu');
    expect(src).toContain('data-stage-mode-option');
    expect(src).toContain('aria-haspopup="listbox"');
    expect(src).toContain(':aria-expanded="stageModeMenuOpen"');
    expect(src).toContain('max-h-[min(420px,calc(100vh-120px))] overflow-y-auto');
    expect(src).toContain("@click=\"selectStageMode(mode.id)\"");
    // Menu closes on Escape and when clicking elsewhere in the stage HUD.
    expect(src).toContain('if (stageModeMenuOpen.value)');
    expect(src).toContain('stageModeMenuOpen = false;');
  });

  it('6. Player store exposes queue-index playback that preserves queue order and shuffle mode', () => {
    const playerSrc = readText('src/stores/player.ts');
    expect(playerSrc).toContain('async function playQueueIndex(');
    expect(playerSrc).toContain('playQueueIndex,');
    const fnStart = playerSrc.indexOf('async function playQueueIndex(');
    const fnBlock = playerSrc.slice(fnStart, fnStart + 900);
    expect(fnBlock).toContain('currentIndex.value = target;');
    expect(fnBlock).toContain('consumePinnedKeyAt(target);');
    expect(fnBlock).toContain('setShuffleNextIndex(-1);');
    expect(fnBlock).not.toContain('playMode.value =');
    expect(fnBlock).not.toContain('queue.value =');
  });
});
