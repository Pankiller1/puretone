export interface MirrorNode {
  id: string;
  label: string;
  prefix: string;
}

export const BUILTIN_CHINA_MIRRORS: readonly MirrorNode[] = [
  { id: 'ghfast', label: '国内加速 · ghfast', prefix: 'https://ghfast.top/' },
  { id: 'ghproxy', label: '国内加速 · gh-proxy', prefix: 'https://gh-proxy.com/' },
  { id: 'akams', label: '国内加速 · akams', prefix: 'https://github.akams.cn/' },
  { id: 'ghproxynet', label: '国内加速 · ghproxy', prefix: 'https://ghproxy.net/' },
] as const;

export function normalizeMirrorPrefix(raw?: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  // Strictly enforce HTTPS for mirrors (never permit cleartext HTTP MITM downgrade)
  if (!/^https:\/\//i.test(trimmed)) return '';
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

export function wrapWithMirrorPrefix(prefix: string, targetUrl: string): string {
  const cleanPrefix = normalizeMirrorPrefix(prefix);
  if (!cleanPrefix || !targetUrl) return targetUrl;
  return `${cleanPrefix}${targetUrl}`;
}
