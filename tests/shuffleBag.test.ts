import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { usePlayerStore } from '@/stores/player';
import {
  createShuffleBag,
  removeIndexFromShuffleBag,
  shiftShuffleBagForInsert,
  shuffleArray,
} from '@/utils/shuffleBag';

const rootDir = path.resolve(__dirname, '..');
const readText = (relPath: string) => fs.readFileSync(path.resolve(rootDir, relPath), 'utf8');

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('Shuffle bag (Fisher-Yates) playback order', () => {
  it('1. shuffles without losing or duplicating items', () => {
    const input = Array.from({ length: 50 }, (_, i) => i);
    const out = shuffleArray(input, seededRandom(42));
    expect(out).toHaveLength(input.length);
    expect([...out].sort((a, b) => a - b)).toEqual(input);
    expect(input).toEqual(Array.from({ length: 50 }, (_, i) => i));
  });

  it('2. excludes the current track and plays every other track exactly once per cycle', () => {
    const random = seededRandom(7);
    let current = 3;
    let bag = createShuffleBag(8, current, random);
    expect(bag).not.toContain(current);
    expect([...bag].sort((a, b) => a - b)).toEqual([0, 1, 2, 4, 5, 6, 7]);

    const cycle: number[] = [current];
    while (bag.length) {
      const next = bag[0];
      bag = bag.slice(1);
      expect(next).not.toBe(current);
      current = next;
      cycle.push(current);
    }
    // First cycle covers all 8 tracks with zero repeats.
    expect(new Set(cycle).size).toBe(8);
    expect(cycle).toHaveLength(8);
    // Starting the next cycle excludes the last track and contains the rest.
    const nextCycleBag = createShuffleBag(8, current, random);
    expect(nextCycleBag).not.toContain(current);
    expect(nextCycleBag).toHaveLength(7);
  });

  it('3. keeps later orders diversified across cycles instead of rotating in a fixed sequence', () => {
    const random = seededRandom(2026);
    const orders = new Set<string>();
    for (let i = 0; i < 20; i += 1) {
      orders.add(createShuffleBag(12, 0, random).join(','));
    }
    expect(orders.size).toBeGreaterThan(15);
  });

  it('4. keeps bag indices aligned when queue items are removed or inserted', () => {
    expect(removeIndexFromShuffleBag([0, 2, 4, 6], 2)).toEqual([0, 3, 5]);
    expect(shiftShuffleBagForInsert([0, 2, 4], 2)).toEqual([0, 3, 5]);
  });

  it('5. player store exposes shuffle cycle order for cover rail', async () => {
    setActivePinia(createPinia());
    const player = usePlayerStore();
    const makeSong = (n: number) => ({
      id: `order-${n}`,
      hash: `H${n}`,
      title: `Song ${n}`,
      artist: 'Artist',
      album: 'Album',
      duration: 200,
      coverUrl: '',
    });
    player.queue = Array.from({ length: 6 }, (_, i) => makeSong(i));
    player.currentIndex = 3;
    player.playMode = 'shuffle';
    await nextTick();

    const order = [...player.shufflePlaybackOrder];
    expect(order).toHaveLength(6);
    expect(order[0]).toBe(3);
    expect([...order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5]);

    player.playMode = 'sequence';
    await nextTick();
    expect(player.shufflePlaybackOrder).toEqual([]);
  });

  it('6. player store uses the bag instead of fresh Math.random per step and supports Play Next', () => {
    const player = readText('src/stores/player.ts');
    expect(player).toContain('createShuffleBag');
    expect(player).toContain('ensureShuffleBag');
    expect(player).toContain('consumeShuffleIndex');
    expect(player).toContain('handleShuffleAfterQueueRemove');
    expect(player).toContain('handleShuffleAfterQueueInsert');
    expect(player).not.toContain('Math.floor(Math.random() * queue.value.length)');
    expect(player).toContain("playMode.value === 'shuffle'");
  });
});
