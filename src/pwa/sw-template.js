/* Invention Machine service worker — hand-written, no Workbox, no CDN.
 *
 * This file is a TEMPLATE. The build plugin (src/pwa/vite-plugin.ts) replaces the
 * two marked placeholders with the precache manifest (every file in dist, incl.
 * hashed JS/CSS/WASM/worker chunks) and a content-derived version string, then
 * writes the result to dist/sw.js. It is never imported by the app bundle.
 *
 * Strategy
 *  - install:   precache every listed file into `im-precache-<version>`.
 *               Does NOT skipWaiting by itself: a new version waits until the page
 *               asks (user confirmed "update"), so a running experiment is never
 *               swapped out from under the user.
 *  - activate:  delete caches from older versions, claim clients.
 *  - fetch:     navigations  -> network-first (timeout) -> cached index.html
 *               precached    -> cache-first (hashed names are immutable)
 *               other GET in scope -> network, falling back to cache
 *  - message:   {type:'SKIP_WAITING'} -> skipWaiting()
 *
 * All URLs are resolved against the registration scope, so the same file works at
 * https://<user>.github.io/<repo>/ and at any other sub-path.
 */
/* eslint-disable no-restricted-globals */
const PRECACHE = /*__IM_PRECACHE__*/ [];
const VERSION = /*__IM_VERSION__*/ 'dev';

const PREFIX = 'im-precache-';
const CACHE = PREFIX + VERSION;
const RUNTIME = 'im-runtime-' + VERSION;
const NAV_TIMEOUT_MS = 4000;

const scopeUrl = new URL(self.registration.scope);
const abs = (p) => new URL(p, scopeUrl).href;
const PRECACHE_URLS = new Set(PRECACHE.map(abs));
const INDEX_URL = abs('index.html');

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      // cache:'reload' bypasses the HTTP cache so we never precache a stale copy.
      cache.addAll(PRECACHE.map((p) => new Request(abs(p), { cache: 'reload' }))),
    ),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => (k.startsWith(PREFIX) || k.startsWith('im-runtime-')) && k !== CACHE && k !== RUNTIME)
          .map((k) => caches.delete(k)),
      );
      if (self.registration.navigationPreload) {
        try {
          await self.registration.navigationPreload.enable();
        } catch {
          /* not supported */
        }
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (data && data.type === 'SKIP_WAITING') self.skipWaiting();
  else if (data && data.type === 'GET_VERSION' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ version: VERSION, files: PRECACHE.length });
  }
});

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

async function handleNavigation(event) {
  try {
    const preloaded = await event.preloadResponse;
    if (preloaded) return preloaded;
    const res = await withTimeout(fetch(event.request), NAV_TIMEOUT_MS);
    // A 404 for a deep path is fine online (Pages serves 404.html which redirects to the hash route).
    return res;
  } catch {
    // Offline (or very slow): serve the precached shell. We deliberately do not
    // overwrite the precached index.html with network copies, so the offline shell
    // always references assets that are in the same precache version.
    const cached = (await caches.match(INDEX_URL, { cacheName: CACHE })) || (await caches.match(INDEX_URL));
    return cached || Response.error();
  }
}

async function handlePrecached(request, url) {
  const cached = await caches.match(url, { cacheName: CACHE, ignoreSearch: true });
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok) {
    const cache = await caches.open(CACHE);
    cache.put(url, res.clone());
  }
  return res;
}

async function handleRuntime(request) {
  try {
    const res = await fetch(request);
    if (res.ok && res.type === 'basic') {
      const cache = await caches.open(RUNTIME);
      cache.put(request, res.clone());
    }
    return res;
  } catch (err) {
    const cached = await caches.match(request);
    if (cached) return cached;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Only same-origin requests inside our scope; everything else goes to the network untouched.
  if (url.origin !== scopeUrl.origin || !url.href.startsWith(scopeUrl.href)) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(event));
    return;
  }
  const key = url.origin + url.pathname;
  if (PRECACHE_URLS.has(key)) {
    event.respondWith(handlePrecached(request, key));
    return;
  }
  event.respondWith(handleRuntime(request));
});
