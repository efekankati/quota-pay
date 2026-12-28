export const PRODUCTION_OCR_ORIGIN = 'https://api.quotapay.me';

// Accept only origin syntax. URL alone also normalizes backslashes, dot paths,
// whitespace and empty userinfo, which are inappropriate in configuration.
function parseOrigin(value: unknown): URL | null {
  if (typeof value !== 'string' || !/^https?:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?\/?$/i.test(value)) return null;
  try {
    const url = new URL(value);
    return url.username || url.password || url.pathname !== '/' || url.search || url.hash ? null : url;
  } catch {
    return null;
  }
}

export function ocrPolicy(development: boolean, enabled: boolean, configured: unknown) {
  const local = development && enabled ? parseOrigin(configured) : null;
  const localOrigin = local && /^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[a-z0-9-]+\.local)$/.test(local.hostname)
    ? local.origin : null;
  function approve(candidate: unknown): string | null {
    const url = parseOrigin(candidate);
    if (!url) return null;
    if (url.origin === PRODUCTION_OCR_ORIGIN) return PRODUCTION_OCR_ORIGIN;
    return localOrigin && url.origin === localOrigin ? localOrigin : null;
  }
  function filter(values: unknown[]): string[] {
    return [...new Set(values.map(approve).filter((u): u is string => !!u))];
  }
  return { localOrigin, approve, filter };
}
