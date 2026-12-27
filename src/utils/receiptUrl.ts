import { ENV } from '../config/env';

/** Only the configured Storage endpoint can supply a shared receipt. Keep signed URLs byte-for-byte. */
export function remoteReceiptUrl(value?: string | null): string | undefined {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) return;
  try {
    const base = new URL(ENV.SUPABASE_URL.trim().replace('supbase.com', 'supabase.co'));
    const url = new URL(value);
    if (url.origin !== base.origin || url.username || url.password) return;
    const prefix = base.pathname.replace(/\/$/, '') + '/storage/v1/';
    if (!url.pathname.startsWith(prefix)) return;
    const path = url.pathname.slice(prefix.length);
    if (!/^(object|render\/image)\/(public|sign)\/receipt-images\/.+/.test(path)) return;
    if (decodeURIComponent(path).split('/').some(part => part === '..' || part === '.')) return;
    return value;
  } catch {
    return;
  }
}
