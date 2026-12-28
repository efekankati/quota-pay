import { parseProjectEnv } from '@expo/env';
import { pathToFileURL } from 'node:url';

export function checkProductionEnv(env) {
  const origin = env.EXPO_PUBLIC_AI_PROXY_URL ?? env.EXPO_PUBLIC_API_URL ?? 'https://api.quotapay.me';
  if (!/^https:\/\/api\.quotapay\.me(?::443)?\/?$/i.test(origin)) {
    throw new Error('Production requires EXPO_PUBLIC_AI_PROXY_URL=https://api.quotapay.me');
  }
  for (const name of ['EXPO_PUBLIC_BYPASS_AUTH', 'EXPO_PUBLIC_DISABLE_AUTH', 'EXPO_PUBLIC_ENABLE_LOCAL_OCR']) {
    if (!['', 'false', '0'].includes(env[name] ?? '')) {
      throw new Error('Disable ' + name + ' for production.');
    }
  }
}

export function checkLocalRelease(root) {
  const { env } = parseProjectEnv(root, { mode: 'production', silent: true });
  checkProductionEnv({ ...env, ...process.env });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  checkLocalRelease(process.cwd());
}
