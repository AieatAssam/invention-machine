/* Invention Machine service worker — hand-written, no Workbox, no CDN.
 *
 * This file is a TEMPLATE. The build plugin (src/pwa/vite-plugin.ts) replaces the
 * marked placeholders with the precache manifest (every file in dist, incl. hashed
 * JS/CSS/WASM/worker chunks and the static docs), the on-demand list, the SHA-256 of
 * every listed file and a content-derived version string, then writes the result to
 * dist/sw.js. It is never imported by the app bundle.
 *
 * Strategy
 *  - install:   fetch every precache file (bypassing the HTTP cache), check its SHA-256
 *               against the build manifest, store it in `im-precache-<version>`. A
 *               mismatch (e.g. a half-finished deploy) fails the install; the browser
 *               retries on the next update check. Does NOT skipWaiting by itself.
 *  - activate:  keep this version's caches and the newest previous precache (so tabs
 *               still running the previous version can load their lazy chunks until
 *               they reload), delete the rest, enable navigation preload, claim clients.
 *  - fetch:     navigations  -> network (preload or fetch, 4 s timeout) -> cached index.html
 *               precached    -> cache-first, integrity-checked (hashed names are immutable)
 *               on-demand    -> runtime cache, then network (rarely used chunks that are
 *                               deliberately not precached, e.g. the main-thread physics
 *                               fallback that only loads without module workers)
 *               other GET in scope -> network; a 404/failure falls back to an older
 *                               precache (previous version's chunks) or the runtime cache
 *  - message:   {type:'SKIP_WAITING'} -> skipWaiting()
 *
 * All URLs are resolved against the registration scope, so the same file works at
 * https://<user>.github.io/<repo>/ and at any other sub-path.
 */
/* eslint-disable no-restricted-globals */
const PRECACHE = /*__IM_PRECACHE__*/ [];
const ON_DEMAND = /*__IM_ON_DEMAND__*/ [];
const INTEGRITY = /*__IM_INTEGRITY__*/ {};
const VERSION = /*__IM_VERSION__*/ 'dev';

const PREFIX = 'im-precache-';
const RUNTIME_PREFIX = 'im-runtime-';
const CACHE = PREFIX + VERSION;
const RUNTIME = RUNTIME_PREFIX + VERSION;
const NAV_TIMEOUT_MS = 4000;
const PREVIOUS_KEY = 'im-meta';

const scopeUrl = new URL(self.registration.scope);
const abs = (p) => new URL(p, scopeUrl).href;
const PRECACHE_URLS = new Set(PRECACHE.map(abs));
const ON_DEMAND_URLS = new Set(ON_DEMAND.map(abs));
const HASH_BY_URL = new Map(Object.keys(INTEGRITY).map((p) => [abs(p), INTEGRITY[p]]));
const INDEX_URL = abs('index.html');

// ── integrity (cheap: one SHA-256 per file per worker lifetime) ──
const verified = new Set();
async function sha256Hex(buf) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  let s = '';
  for (let i = 0; i < d.length; i++) s += d[i].toString(16).padStart(2, '0');
  return s;
}
/** True if `res` has the content the build manifest lists for `url` (or no hash is known). */
async function matchesManifest(url, res) {
  const want = HASH_BY_URL.get(url);
  if (!want || !self.crypto || !crypto.subtle) return true;
  if (verified.has(url)) return true;
  const ok = (await sha256Hex(await res.clone().arrayBuffer())) === want;
  if (ok) verified.add(url);
  return ok;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        PRECACHE.map(async (p) => {
          const url = abs(p);
          // cache:'reload' bypasses the HTTP cache so we never precache a stale copy.
          const res = await fetch(new Request(url, { cache: 'reload' }));
          if (!res.ok) throw new Error(`precache: ${p} -> HTTP ${res.status}`);
          if (!(await matchesManifest(url, res))) throw new Error(`precache: ${p} does not match the build manifest`);
          await cache.put(url, res);
        }),
      );
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Remember which precache was current before us: tabs still running that version need it
      // for lazy chunks until they reload (the app prompts them on controllerchange).
      const meta = await caches.open(PREVIOUS_KEY);
      const prevRes = await meta.match('current');
      const previous = prevRes ? await prevRes.text() : '';
      const keep = new Set([CACHE, RUNTIME, PREVIOUS_KEY]);
      if (previous && previous !== CACHE) keep.add(previous);
      await meta.put('current', new Response(CACHE));
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => (k.startsWith(PREFIX) || k.startsWith(RUNTIME_PREFIX)) && !keep.has(k))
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

async function cachedShell() {
  const hit = await caches.match(INDEX_URL, { cacheName: CACHE });
  if (hit && (await matchesManifest(INDEX_URL, hit))) return hit;
  return Response.error();
}

async function handleNavigation(event) {
  // The preload (if enabled) and the fallback fetch race the SAME timeout, so a stalled
  // ("lie-fi") network falls back to the cached shell instead of hanging the navigation.
  const preload = event.preloadResponse ? Promise.resolve(event.preloadResponse).catch(() => undefined) : Promise.resolve(undefined);
  event.waitUntil(preload);
  try {
    // A 404 for a deep path is fine online (Pages serves 404.html which redirects to the hash route).
    return await withTimeout(
      preload.then((r) => r || fetch(event.request)),
      NAV_TIMEOUT_MS,
    );
  } catch {
    // Offline (or very slow): serve the precached shell. We deliberately do not
    // overwrite the precached index.html with network copies, so the offline shell
    // always references assets that are in the same precache version.
    return cachedShell();
  }
}

async function handlePrecached(request, url) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(url, { ignoreSearch: true });
  if (cached) {
    if (await matchesManifest(url, cached)) return cached;
    // Cache Storage is shared by every page of this origin (e.g. other *.github.io project
    // sites): never serve a cached file whose bytes differ from the build manifest.
    await cache.delete(url);
  }
  const res = await fetch(request);
  if (res.ok && (await matchesManifest(url, res))) await cache.put(url, res.clone());
  return res;
}

async function handleOnDemand(request, url) {
  const cache = await caches.open(RUNTIME);
  const cached = await cache.match(url, { ignoreSearch: true });
  if (cached && (await matchesManifest(url, cached))) return cached;
  const res = await fetch(request);
  if (res.ok && res.type === 'basic' && (await matchesManifest(url, res))) await cache.put(url, res.clone());
  return res;
}

async function handleRuntime(request) {
  let res;
  try {
    res = await fetch(request);
  } catch (err) {
    const cached = await caches.match(request, { ignoreSearch: true });
    if (cached) return cached;
    throw err;
  }
  if (res.ok) {
    if (res.type === 'basic') {
      const cache = await caches.open(RUNTIME);
      cache.put(request, res.clone());
    }
    return res;
  }
  if (res.status === 404) {
    // A tab still running the previous version asks for a hashed chunk that this deploy no
    // longer has: serve it from the previous precache (kept for exactly this, see activate).
    const old = await caches.match(request, { ignoreSearch: true });
    if (old) return old;
  }
  return res;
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
  if (ON_DEMAND_URLS.has(key)) {
    event.respondWith(handleOnDemand(request, key));
    return;
  }
  event.respondWith(handleRuntime(request));
});
