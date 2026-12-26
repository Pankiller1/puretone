import type { LyricLine } from '@/types/music';

export interface PoemLine extends LyricLine {
  interlude?: boolean;
}

// Insert pauses only where timing is known. Keep the original timestamps,
// words and translations for seeking, never editing the playback store.
export function preparePoemLines(lines: readonly LyricLine[]): PoemLine[] {
  const out: PoemLine[] = [];
  let end: number | null = 0;
  for (const line of lines) {
    if (!line.text.trim()) {
      end ??= line.startMs;
      continue;
    }
    if (end !== null && line.startMs - end >= 5000) {
      out.push({ startMs: end, endMs: line.startMs, text: '', interlude: true });
    }
    out.push(line);
    end = line.endMs > line.startMs ? line.endMs : null;
  }
  return out;
}
