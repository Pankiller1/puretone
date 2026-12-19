/**
 * Cross-script artist sorting by initial letter.
 *
 * Problem: `localeCompare(..., 'zh-Hans-CN')` groups ALL Han characters BEFORE
 * Latin letters (e.g. 曹格 before Adele). Users expect A–Z ordering across
 * Chinese and foreign artist names: Chinese names use their pinyin initial
 * (曹格 -> C, 周杰伦 -> Z) interleaved alphabetically with Latin names.
 *
 * We derive each Chinese character's pinyin initial using the built-in ICU
 * pinyin collator and anchor characters, avoiding a heavy pinyin dictionary
 * dependency in the mobile/desktop bundles.
 */

const HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

// Sorted alphabetically by pinyin initial group (A..Z; I/U/V have no initials).
// Each anchor is the lowest common syllable for that initial letter.
const PINYIN_ANCHORS: ReadonlyArray<{ letter: string; anchor: string }> = [
  { letter: 'A', anchor: '阿' },
  { letter: 'B', anchor: '八' },
  { letter: 'C', anchor: '擦' },
  { letter: 'D', anchor: '搭' },
  { letter: 'E', anchor: '婀' },
  { letter: 'F', anchor: '发' },
  { letter: 'G', anchor: '嘎' },
  { letter: 'H', anchor: '哈' },
  { letter: 'J', anchor: '击' },
  { letter: 'K', anchor: '喀' },
  { letter: 'L', anchor: '拉' },
  { letter: 'M', anchor: '妈' },
  { letter: 'N', anchor: '拿' },
  { letter: 'O', anchor: '哦' },
  { letter: 'P', anchor: '趴' },
  { letter: 'Q', anchor: '七' },
  { letter: 'R', anchor: '然' },
  { letter: 'S', anchor: '撒' },
  { letter: 'T', anchor: '他' },
  { letter: 'W', anchor: '挖' },
  { letter: 'X', anchor: '夕' },
  { letter: 'Y', anchor: '丫' },
  { letter: 'Z', anchor: '匝' },
];

let pinyinCollator: Intl.Collator | null | undefined;
let baseCollator: Intl.Collator | null | undefined;
const initialCache = new Map<string, string>();

function getPinyinCollator(): Intl.Collator | null {
  if (pinyinCollator !== undefined) return pinyinCollator;
  try {
    if (typeof Intl === 'undefined' || typeof Intl.Collator !== 'function') {
      pinyinCollator = null;
      return null;
    }
    const candidate = new Intl.Collator('zh-Hans-CN-u-co-pinyin', {
      numeric: true,
      sensitivity: 'base',
    });
    // Verify the engine actually applied pinyin collation (anchors must be
    // monotonically ordered A < B < ... < Z).
    let monotonic = true;
    for (let i = 0; i < PINYIN_ANCHORS.length - 1; i += 1) {
      if (candidate.compare(PINYIN_ANCHORS[i].anchor, PINYIN_ANCHORS[i + 1].anchor) >= 0) {
        monotonic = false;
        break;
      }
    }
    pinyinCollator = monotonic ? candidate : null;
  } catch {
    pinyinCollator = null;
  }
  return pinyinCollator;
}

function getBaseCollator(): Intl.Collator | null {
  if (baseCollator !== undefined) return baseCollator;
  try {
    baseCollator =
      typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
        ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
        : null;
  } catch {
    baseCollator = null;
  }
  return baseCollator;
}

function stripDiacritics(value: string): string {
  try {
    return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  } catch {
    return value;
  }
}

function isHanChar(ch: string): boolean {
  return Boolean(ch) && HAN_RE.test(ch);
}

function getLeadMeaningfulChar(raw: string): string {
  const chars = Array.from(String(raw || '').trim());
  for (const ch of chars) {
    if (/\s/.test(ch)) continue;
    if (/[A-Za-z0-9]/.test(ch)) return ch;
    if (isHanChar(ch)) return ch;
    const folded = stripDiacritics(ch);
    if (/^[A-Za-z]$/.test(folded)) return folded;
  }
  return '';
}

function getArtistScriptRank(raw: string): number {
  const ch = getLeadMeaningfulChar(raw);
  if (!ch) return 2;
  const folded = stripDiacritics(ch);
  if (/^[A-Za-z0-9]$/.test(folded)) return 0;
  if (isHanChar(ch)) return 1;
  return 2;
}

/**
 * Returns the A–Z sort initial for an artist name. Chinese names are mapped to
 * their pinyin initial via ICU collation; Latin names keep their first letter
 * (diacritics folded, leading punctuation skipped); everything else (digits,
 * symbols, empty) sorts under '#' after Z.
 */
export function getArtistSortInitial(raw: string): string {
  const name = String(raw || '').trim();
  if (!name) return '#';
  const cached = initialCache.get(name);
  if (cached !== undefined) return cached;

  const ch = getLeadMeaningfulChar(name);
  let result = '#';
  if (ch) {
    if (isHanChar(ch)) {
      const collator = getPinyinCollator();
      if (collator && collator.compare(ch, PINYIN_ANCHORS[0].anchor) >= 0) {
        for (let i = PINYIN_ANCHORS.length - 1; i >= 0; i -= 1) {
          if (collator.compare(ch, PINYIN_ANCHORS[i].anchor) >= 0) {
            result = PINYIN_ANCHORS[i].letter;
            break;
          }
        }
      }
    } else {
      const folded = stripDiacritics(ch).toUpperCase();
      if (/^[A-Z]$/.test(folded)) result = folded;
    }
  }
  if (initialCache.size > 4096) initialCache.clear();
  initialCache.set(name, result);
  return result;
}

function initialRank(initial: string): number {
  if (initial === '#') return 999;
  const code = initial.charCodeAt(0);
  return code >= 65 && code <= 90 ? code : 999;
}

/**
 * Compare artist names for mixed Chinese/Latin A–Z sorting.
 * - Primary: first letter / pinyin initial (A..Z, '#' last)
 * - Secondary within the same initial: Latin before Han, then full pinyin
 *   ordering among Chinese names, then locale-aware natural comparison.
 */
export function compareArtistNames(a: string, b: string): number {
  const left = String(a || '').trim();
  const right = String(b || '').trim();
  if (!left && !right) return 0;
  if (!left) return 1;
  if (!right) return -1;

  const leftInitial = getArtistSortInitial(left);
  const rightInitial = getArtistSortInitial(right);
  if (leftInitial !== rightInitial) {
    return initialRank(leftInitial) - initialRank(rightInitial);
  }

  const leftScript = getArtistScriptRank(left);
  const rightScript = getArtistScriptRank(right);
  if (leftScript !== rightScript) {
    return leftScript - rightScript;
  }

  if (leftScript === 1) {
    const pinyin = getPinyinCollator();
    if (pinyin) {
      const diff = pinyin.compare(left, right);
      if (diff !== 0) return diff;
    }
  }

  const base = getBaseCollator();
  if (base) {
    const diff = base.compare(left, right);
    if (diff !== 0) return diff;
  }
  return left < right ? -1 : left > right ? 1 : 0;
}
