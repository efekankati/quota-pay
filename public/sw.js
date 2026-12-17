/* Minimal Zero-Cache Service Worker: ONLY handles Web Share Target POST /share-target.
 * All GET requests bypass the service worker completely so HTML/JS is never stale-cached. */
const SHARE_CACHE_NAME = 'quota-share-target-v1';
const SHARED_RECEIPT_CACHE_KEY = '/__shared-receipt__';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.pathname === '/share-target') {
    event.respondWith(
      (async () => {
        try {
          const formData = await event.request.formData();
          const file = formData.get('receipt');
          if (file && typeof file === 'object' && 'arrayBuffer' in file) {
            const cache = await caches.open(SHARE_CACHE_NAME);
            const buffer = await file.arrayBuffer();
            const headers = new Headers({
              'Content-Type': file.type || 'image/jpeg',
            });
            await cache.put(SHARED_RECEIPT_CACHE_KEY, new Response(buffer, { headers }));
          }
        } catch (err) {
          console.warn('[SW] Share target error:', err);
        }
        return Response.redirect('/scan?shared=1', 303);
      })()
    );
    return;
  }
  // Explicitly pass through all GET requests directly to network with zero caching.
});
