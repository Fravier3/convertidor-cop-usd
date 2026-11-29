const cacheName = 'convertidor-cop-usd-shell';
const pageUrl = new URL('index.html', self.registration.scope).href;
const revisionMarker = '__APP_REVISION__';
const isAppPage = url => url === pageUrl || url === self.registration.scope;

let checkingPage;

function getLatestPage() {
  if (!checkingPage) {
    checkingPage = fetch(pageUrl, { cache: 'no-store' }).then(async response => {
      if (!response.ok || !response.headers.get('Content-Type')?.includes('text/html')) {
        throw new Error('Página no disponible');
      }

      const source = await response.text();
      if (!source.includes(revisionMarker)) throw new Error('Versión no disponible');
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
      const revision = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
      const page = new Response(source.replace(revisionMarker, revision), {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
      });
      try {
        const cache = await caches.open(cacheName);
        await cache.put(pageUrl, page.clone());
      } catch {}
      return { page, revision };
    }).finally(() => { checkingPage = undefined; });
  }
  return checkingPage;
}

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.mode !== 'navigate' || !isAppPage(url.origin + url.pathname)) return;

  event.respondWith(getLatestPage().then(({ page }) => page.clone()).catch(async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(pageUrl) || Response.error();
  }));
});

self.addEventListener('message', event => {
  if (event.data !== 'check-app-version' || !event.ports[0]) return;
  const port = event.ports[0];
  event.waitUntil(getLatestPage().then(({ revision }) => {
    port.postMessage(revision);
  }).catch(() => {
    port.postMessage(null);
  }));
});
