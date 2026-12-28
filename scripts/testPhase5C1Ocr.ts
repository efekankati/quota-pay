import assert from 'node:assert/strict';
import Module from 'node:module';
import { ocrPolicy, PRODUCTION_OCR_ORIGIN as approved } from '../src/services/ai/ocrEndpointPolicy';

const privateData = 'SYNTHETIC_PRIVATE_RECEIPT';
const local = 'http://192.168.1.23:8080';
const rejected = [
  'https://other.invalid', 'http://api.quotapay.me', 'https://api.quotapay.me.evil.invalid',
  local, 'http://localhost:3000', 'http://10.0.2.2', 'https://127.0.0.1',
  'https://api.quotapay.me:8443', 'https://user:pass@api.quotapay.me', 'https://@api.quotapay.me',
  'https://api.quotapay.me/path', 'https://api.quotapay.me?', 'https://api.quotapay.me#',
  'https://api.quotapay.me\\@other.invalid', 'https:api.quotapay.me', 'not a URL',
];
const prod = ocrPolicy(false, true, local);
for (const value of rejected) assert.equal(prod.approve(value), null);
assert.equal(prod.approve(approved), approved);
assert.equal(prod.approve('https://API.quotapay.me:443/'), approved);
assert.equal(ocrPolicy(true, false, local).approve(local), null);
assert.equal(ocrPolicy(true, true, local).approve(local), local);
console.log('PASS 1 origin and development boundaries');

const platform = { OS: 'android' };
const env = { AI_PROXY_URL: local, ENABLE_LOCAL_OCR: true, SUPABASE_URL: 'https://config.invalid', SUPABASE_ANON_KEY: 'test' };
const load = (Module as any)._load;
let nativeCalls = 0;
(Module as any)._load = function (id: string, ...args: unknown[]) {
  if (id === 'react-native') return { Platform: platform };
  if (id === '../../config/env') return { ENV: env };
  if (id === 'expo/fetch') return { fetch: (...params: Parameters<typeof fetch>) => {
    nativeCalls++;
    return fetch(...params);
  }};
  return load.call(this, id, ...args);
};
(globalThis as any).__DEV__ = false;
const { GeminiReceiptService: service } = require('../src/services/ai/GeminiReceiptService');
const original = fetch;
const requests: string[] = [];
const ok = () => Response.json({ result: { restaurantName: privateData, total: 10, currency: 'EUR',
  items: [{name: privateData, unitPrice: 10, totalPrice: 10, quantity: 1}] } });
let reply: () => Response = ok;
let insecure = false;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  requests.push(url);
  if (init?.redirect !== 'error' || init.credentials !== 'omit') insecure = true;
  if (url.startsWith(env.SUPABASE_URL)) return Response.json([{ edge_url: rejected[0], cloud_url: local }]);
  if (url.endsWith('/api/health')) return Response.json({});
  if (url !== approved + '/api/ai/parse-receipt' || !String(init.body).includes(privateData)) insecure = true;
  return reply();
};
const scan = () => service.parseReceipt(privateData, 'image/jpeg', { maxTransientRetries: 0 });
async function main() {
  service.fastestProxyBaseUrl = rejected[0];
  service.dynamicOrchestratorUrls = rejected;
  assert.deepEqual(await service.refreshDynamicEndpointsFromSupabase(), []);
  assert.deepEqual(await service.resolveOrderedProxyUrls(), [approved]);
  assert.equal(requests.length, 0);
  console.log('PASS 2 production rejects cache, discovery and configuration injection');
  (globalThis as any).__DEV__ = true;
  assert.deepEqual(await service.refreshDynamicEndpointsFromSupabase(), [local]);
  await service.resolveOrderedProxyUrls();
  assert.ok(requests.includes(local + '/api/health'));
  assert.ok(!requests.some(url => url.startsWith(rejected[0])));
  console.log('PASS 3 development discovery and health race stay within approved set');
  (globalThis as any).__DEV__ = false;
  requests.length = nativeCalls = 0;
  const resolve = service.resolveOrderedProxyUrls;
  service.resolveOrderedProxyUrls = async () => rejected;
  await assert.rejects(scan, { code: 'network', retryable: false });
  assert.equal(requests.length, 0);
  console.log('PASS 4 no trusted route fails without dispatch');
  service.resolveOrderedProxyUrls = async () => [...rejected, approved, local];
  for (const os of ['android', 'ios', 'web']) {
    platform.OS = os;
    await scan();
    assert.deepEqual(Object.keys(service.lastParseTelemetry).sort(), ['attempt','responseTimeMs','stage']);
    for (const status of [301,302,303,307,308]) {
      reply = () => new Response(null, {status, headers: { Location: rejected[0] }});
      await assert.rejects(scan, { code: 'network', retryable: false });
    }
    reply = ok;
  }
  assert.equal(nativeCalls, 12);
  assert.equal(requests.length, 18);
  assert.ok(requests.every(u => u === approved + '/api/ai/parse-receipt'));
  assert.ok(!insecure);
  console.log('PASS 5 redirect refusal and body confinement on three mocked platforms');
  let tries = 0;
  reply = () => ++tries === 1 ? Response.json({}, {status:503}) : ok();
  await service.parseReceipt(privateData);
  assert.equal(tries, 2);
  assert.ok(!insecure);
  console.log('PASS 6 transient retry only reaches approved origin');
  for (const status of [400,413,422,429,500]) {
    reply = () => Response.json({ error: privateData }, {status});
    await assert.rejects(scan, (e: any) => e.statusCode === status && !String(e).includes(privateData) && !e.cause);
  }
  reply = () => { throw new Error(privateData); };
  await assert.rejects(scan, (e: any) => !String(e).includes(privateData) && !e.cause);
  assert.equal((globalThis as any).__QUOTA_LAST_AI_PARSE__, undefined);
  assert.deepEqual(Object.keys(service.lastParseTelemetry).sort(), ['attempt','code','responseTimeMs','stage']);
  assert.equal(service.lastParseTelemetry.code, 'network');
  assert.ok(!JSON.stringify(service.lastParseTelemetry).includes(privateData));
  service.resolveOrderedProxyUrls = resolve;
  console.log('PASS 7 no raw errors, URLs or receipt telemetry');
  const { transformSync } = require('@babel/core');
  const { code } = transformSync("console.warn('event', rawError); console.error(sensitiveUrl)", {
    filename: 'src/services/test.js', configFile: false, babelrc: false,
    plugins: [require('../plugins/safeDiagnostics')],
  });
  assert.ok(code.includes('event') && !/rawError|sensitiveUrl/.test(code));
  console.log('PASS 8 bundled diagnostics omit dynamic values');
}
main().finally(() => {
  globalThis.fetch = original;
  (Module as any)._load = load;
}).catch(e => { console.error(e); process.exitCode = 1; });
