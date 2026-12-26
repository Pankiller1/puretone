import { echoSystem } from '@/native/echoSystem';

export const APP_REPO = 'HaydenXue/puretone';
export const APP_REPO_URL = `https://github.com/${APP_REPO}`;
export const FALLBACK_APP_VERSION = '2.8.5';

export function normalizeSemver(version: string): [number, number, number] {
  const clean = String(version || '')
    .trim()
    .replace(/^v/i, '')
    .split(/[-+]/)[0];
  const parts = clean.split('.').map((p) => Number.parseInt(p, 10) || 0);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

function extractPrereleaseParts(version: string): string[] {
  const clean = String(version || '')
    .trim()
    .replace(/^v/i, '')
    .split('+')[0];
  const dashIdx = clean.indexOf('-');
  if (dashIdx < 0) return [];
  return clean
    .slice(dashIdx + 1)
    .split('.')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Full SemVer 2.0 comparison including pre-release ordering:
 * `2.6.0 > 2.6.0-rc.1 > 2.6.0-beta.2 > 2.6.0-beta.1 > 2.5.5`.
 * Returns > 0 if `a > b`, 0 if equal, < 0 if `a < b`.
 */
export function compareSemver(a: string, b: string): number {
  const pa = normalizeSemver(a);
  const pb = normalizeSemver(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  const preA = extractPrereleaseParts(a);
  const preB = extractPrereleaseParts(b);
  if (preA.length === 0 && preB.length === 0) return 0;
  if (preA.length === 0) return 1;
  if (preB.length === 0) return -1;
  const maxLen = Math.max(preA.length, preB.length);
  for (let i = 0; i < maxLen; i += 1) {
    const ia = preA[i];
    const ib = preB[i];
    if (ia === undefined) return -1;
    if (ib === undefined) return 1;
    const numA = /^\d+$/.test(ia) ? Number.parseInt(ia, 10) : null;
    const numB = /^\d+$/.test(ib) ? Number.parseInt(ib, 10) : null;
    if (numA !== null && numB !== null) {
      if (numA !== numB) return numA - numB;
    } else if (numA !== null) {
      return -1;
    } else if (numB !== null) {
      return 1;
    } else {
      const cmp = ia.localeCompare(ib);
      if (cmp !== 0) return cmp;
    }
  }
  return 0;
}

export async function getCurrentAppVersion(): Promise<string> {
  try {
    const flags = await echoSystem.getLaunchFlags();
    if (flags?.versionName) return flags.versionName;
  } catch {
    // ignore
  }
  return FALLBACK_APP_VERSION;
}
