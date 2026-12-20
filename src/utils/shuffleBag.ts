/**
 * Fisher-Yates shuffle bag helpers for queue playback.
 *
 * A shuffle bag plays every queue entry once in a random order before the next
 * cycle starts. This avoids the clustering / early repeats of picking a fresh
 * random index on every step while still giving a uniformly random order.
 */
export function shuffleArray<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const raw = Math.floor(random() * (i + 1));
    const j = Math.max(0, Math.min(i, raw));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

/** Creates a shuffled bag of queue indices, excluding the currently playing index. */
export function createShuffleBag(
  length: number,
  excludeIndex: number,
  random: () => number = Math.random,
): number[] {
  const count = Math.max(0, Math.floor(length));
  const indices: number[] = [];
  for (let i = 0; i < count; i += 1) {
    if (i !== excludeIndex) indices.push(i);
  }
  return shuffleArray(indices, random);
}

/** Removes a queue index from a bag and shifts later indices down after a splice-remove. */
export function removeIndexFromShuffleBag(bag: readonly number[], removedIndex: number): number[] {
  const out: number[] = [];
  for (const idx of bag) {
    if (idx === removedIndex) continue;
    out.push(idx > removedIndex ? idx - 1 : idx);
  }
  return out;
}

/** Shifts bag indices at/after insertIndex up to account for a splice-insert. */
export function shiftShuffleBagForInsert(bag: readonly number[], insertIndex: number, count = 1): number[] {
  if (count <= 0) return bag.slice();
  return bag.map((idx) => (idx >= insertIndex ? idx + count : idx));
}
