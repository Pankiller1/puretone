import { SOLO_LYRIC_LEAD_MS, type SoloLyricState } from './soloLyrics';

const segmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;
const split = (text: string) => segmenter
  ? Array.from(segmenter.segment(text), part => part.segment)
  : Array.from(text);

export interface TheaterGlyph {
  text: string;
  startMs: number;
  halfFadeMs: number;
}

// KRC and YRC give absolute onset times. Subdivide multi-character syllables
// within their own time slot, preserving pauses between words.
export function prepareTheaterGlyphs(line: SoloLyricState): TheaterGlyph[] {
  const glyphs = split(line.text);
  const visible = glyphs.filter(g => g.trim());
  if (!visible.length) return [];
  const endMs = line.startMs + line.durationMs;
  const cues: TheaterGlyph[] = [];

  function schedule(letters: string[], start: number, step: number) {
    const halfFadeMs = Math.max(1, Math.min(SOLO_LYRIC_LEAD_MS, step / 2));
    letters.forEach((text, i) => cues.push({ text, startMs: start + i * step, halfFadeMs }));
  }

  const words = line.words?.filter(word => word.text.trim()) ?? [];
  for (const [i, word] of words.entries()) {
    const letters = split(word.text).filter(g => g.trim());
    const start = Math.max(line.startMs, word.startMs);
    const stop = Math.min(endMs, words[i + 1]?.startMs ?? Infinity, word.startMs + word.durationMs);
    if (!Number.isFinite(start) || !Number.isFinite(stop) || stop <= start) {
      cues.length = 0;
      break;
    }
    schedule(letters, start, (stop - start) / letters.length);
  }

  // Line-only lyrics have no exact syllable times. Cap the interval so a long
  // instrumental break or an open-ended last line cannot stretch the reveal.
  if (visible.length !== cues.length || visible.some((text, i) => text !== cues[i].text)) {
    cues.length = 0;
    schedule(visible, line.startMs, Math.min(500, line.durationMs / visible.length));
  }
  let index = 0;
  return glyphs.map(text => text.trim() ? cues[index++] : { text, startMs: line.startMs, halfFadeMs: 1 });
}

// Centre a short, smooth opacity ramp on the sung onset. Deriving opacity
// from playback position makes pausing, rate changes and seeks deterministic.
export function theaterGlyphOpacity(glyph: TheaterGlyph, positionMs: number) {
  const t = Math.max(0, Math.min(1, 0.5 + (positionMs - glyph.startMs) / (2 * glyph.halfFadeMs)));
  return t * t * (3 - 2 * t);
}
