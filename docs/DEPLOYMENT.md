# Deployment

Invention Machine is a fully static site. The production artifact is `dist/`, produced by
`npm run build`, and it is deployed to GitHub Pages by `.github/workflows/deploy.yml`.

## 1. One-time GitHub setup

1. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
   (Not "Deploy from a branch". The workflow uploads an artifact; no `gh-pages` branch is used.)
2. **Settings → Environments → `github-pages`** is created automatically on the first deploy.
   Its default *deployment branch rule* allows only the default branch; if your default
   branch is not `main`, either rename it or edit the `on.push.branches` list in
   `deploy.yml` **and** the environment rule.
3. **Settings → Actions → General → Workflow permissions:** the default (read) is enough —
   the deploy job requests `pages: write` and `id-token: write` itself.
4. Optional: custom domain under Settings → Pages. No code change is needed (see §2).

## 2. Why it works at any sub-path

GitHub Pages serves a *project* site at `https://<owner>.github.io/<repo>/`, not at `/`.

- `vite.config.ts` sets `base: './'`, so every URL Vite emits (scripts, CSS, worker chunks,
  WASM, fonts) is **relative** to the page. The repository name is never baked in.
- Workers are created with `new Worker(new URL('./x.worker.ts', import.meta.url), { type: 'module' })`,
  which Vite rewrites to a relative hashed chunk.
- `public/manifest.webmanifest` uses `start_url: "./"`, `scope: "./"`, `id: "./"` and relative icon paths.
- The service worker is registered as `sw.js` relative to the document, with `scope: './'`,
  so its scope is exactly `/<repo>/`.
- Routing is **hash-based** (`#/challenges/x`), so the server only ever has to serve `index.html`.

`scripts/check-dist.mjs` fails the build if any absolute `/assets/…`, `src="/…"`, `url(/…)`
or absolute manifest path sneaks in, and the e2e suite serves `dist/` **only** under
`/invention-machine/` (with `404.html` everywhere else), so a root-absolute URL breaks the tests.

## 3. 404.html and deep links

Pages has no SPA fallback: an unknown path returns `404.html` (with status 404).
`public/404.html` is a tiny self-contained page that maps a deep link onto the hash route:

```
https://<owner>.github.io/<repo>/challenges/bridge-01?seed=7
        → https://<owner>.github.io/<repo>/#/challenges/bridge-01?seed=7
```

It finds the app root by probing each parent directory for `manifest.webmanifest`
(name = "Invention Machine"), so it works for project sites, user sites, custom domains and
nested paths alike; it falls back to "first path segment" on `*.github.io`, else `/`.
A missing *file* (path with an extension, e.g. an old hashed chunk) redirects to the app root.
Because the app uses hash routing, links the app itself generates never hit this page; it
exists for hand-typed or externally shortened URLs.

`.nojekyll` is shipped too. Actions-based Pages deployments do not run Jekyll, so it is only
insurance in case the site is ever deployed from a branch (Jekyll would drop files starting
with `_`).

## 4. Service worker and caching

Source: `src/pwa/` — no Workbox, no CDN.

| File | Role |
|---|---|
| `src/pwa/sw-template.js` | Hand-written service worker template |
| `src/pwa/precache.ts` | Pure helpers: which files to precache, version hash, rendering |
| `src/pwa/vite-plugin.ts` | Build-only Vite plugin. In `closeBundle` (after all chunks, worker bundles, WASM and `public/` are written) it walks `dist/`, hashes every file, and writes `dist/sw.js` with the precache list and a content-derived version |
| `src/pwa/index.ts` | `registerServiceWorker({ onUpdate, onOfflineReady, onError })` for the app |

Strategies:

- **install** — precache every file in `dist/` except `sw.js`, `404.html`, dotfiles and source
  maps, into `im-precache-<version>` (fetched with `cache: 'reload'` to bypass the HTTP cache).
  The new worker then **waits**; it does not call `skipWaiting()` on its own.
- **activate** — delete `im-precache-*`/`im-runtime-*` caches of other versions, enable
  navigation preload, `clients.claim()`.
- **navigations** — network-first (4 s timeout) → precached `index.html`. Network copies of
  `index.html` are deliberately *not* written into the precache, so the offline shell always
  references assets from the same version.
- **precached files** — cache-first (hashed names are immutable).
- **other same-origin GETs in scope** — network, falling back to a runtime cache.
- Cross-origin requests are never intercepted (and there should be none).

Version = first 16 hex chars of SHA-256 over all `(path, content-hash)` pairs: an identical
rebuild produces the same version (no spurious update prompt); any content change produces
a new one.

### App integration

```ts
// src/main.tsx (production only; no-op in dev and in insecure contexts)
import { registerServiceWorker } from './pwa';

registerServiceWorker({
  onOfflineReady: () => notify('Ready to work offline'),
  onUpdate: (apply) => promptUser('A new version is available', { confirm: apply }),
});
```

`apply()` posts `SKIP_WAITING` to the waiting worker and reloads the page once it takes
control. The handle returned also exposes `checkForUpdate()` and `unregister()`; updates are
re-checked automatically when the tab becomes visible (at most every 30 min).

### HTTP caching on Pages

Pages sends `Cache-Control: max-age=600` for every file and does not allow custom headers.
`sw.js` is registered with `updateViaCache: 'none'`, so update checks bypass that cache;
hashed assets don't care. Expect a new deploy to be noticed within ~10 minutes at worst
by clients without a service worker, and on next visit/visibility for installed clients.

## 5. Content-Security-Policy (proposal)

Pages cannot set response headers, so CSP must be a `<meta http-equiv>` in `index.html`
(meta CSP ignores `frame-ancestors`, `report-uri` and `sandbox`). Proposed tag — put it as the
first child of `<head>` after `<meta charset>`:

```html
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' data: blob:; media-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'" />
```

Rationale:

- `script-src 'self' 'wasm-unsafe-eval'` — Rapier2D compiles WebAssembly
  (`WebAssembly.instantiate`), which needs `'wasm-unsafe-eval'`. This does **not** permit JS
  `eval`/`new Function`; inline scripts are also blocked.
- `worker-src 'self'` — simulation workers are same-origin module chunks.
- `style-src 'unsafe-inline'` — React `style={…}` props are applied via CSSOM and are not
  affected, but some libraries inject `<style>` elements. Drop it if the final UI doesn't need it
  (the CSP e2e test will tell you).
- `img-src data: blob:` / `connect-src data: blob:` — thumbnails, canvas exports, and decoding
  embedded data URLs; nothing remote.
- `form-action 'none'`, `object-src 'none'`, `base-uri 'self'` — standard hardening.

The policy is the single source of truth in `e2e/helpers.ts` (`PROPOSED_CSP`).
`e2e/csp.spec.ts` injects it into the served `index.html`, boots the app, and fails on any
`securitypolicyviolation`; it also proves the policy is enforced (an injected inline script
must be blocked). Note a meta CSP does not govern code *inside* workers (their CSP would come
from response headers, which Pages can't set) — `check-dist` statically scans every chunk,
including worker chunks, for `eval(`, `new Function(`, `Function("…")` and string timers.

## 6. Post-build audit (`npm run check:dist`)

Fails on:

1. absolute URLs (`"/assets/…"`, `src="/…"`, `url(/…)`, absolute manifest paths);
2. `http(s)://` references to hosts not in the allow-list (`www.w3.org`/`w3.org` namespace URIs,
   `react.dev`/`reactjs.org` error-decoder text — all inert strings). Legal comments are ignored;
3. `eval(` / `new Function(` / `Function("…")` / `setTimeout("…")` in any JS/HTML chunk, naming the
   chunk (allow-list `EVAL_ALLOW` is empty — add an entry only with a written justification);
4. files missing from the service-worker precache (or precache entries missing from `dist/`);
5. size budget: total `DIST_BUDGET_KB` (default 12288 kB raw) and per-file
   `DIST_FILE_BUDGET_KB` (default 6144 kB). Rapier's inlined WASM is the largest single item.

It prints a raw/gzip size table on every run. `--json` gives machine-readable output.

## 7. Local verification

```bash
npm run build && npm run check:dist
npm run serve:dist          # http://127.0.0.1:4173/invention-machine/
npm run e2e:desktop         # builds + serves on :4317 + runs Playwright (one browser)
```

To test offline by hand: open the served URL in Chrome, wait for "offline ready", then
DevTools → Network → Offline → reload. Service workers need `https:` or `localhost`/`127.0.0.1`.

## 8. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Blank page on Pages, 404s for `/assets/…` in the console | An absolute URL slipped in (e.g. `base` changed, or a hard-coded `'/…'` string). `npm run check:dist` names the file. |
| Deploy job fails with "Get Pages site failed" / "Not Found" | Pages is not enabled or the source isn't *GitHub Actions* (§1). |
| Deploy job: "Branch … is not allowed to deploy to github-pages" | Environment protection rule — allow the branch under Settings → Environments → github-pages. |
| Deploy job: missing `id-token` / permission error | Keep `permissions: { pages: write, id-token: write }` on the deploy job. |
| Users keep seeing an old version | Expected until they accept the update prompt (the SW waits by design). Force: DevTools → Application → Service Workers → *Update*/*Unregister*, or clear site data. |
| Update prompt never appears | `registerServiceWorker` not called (it is a no-op in `npm run dev`), or the build is identical (same version hash). |
| Works online, blank offline | A file is fetched at runtime that isn't in `dist/` (e.g. loaded from outside the scope) — `check-dist` and the e2e offline test should catch this. |
| CSP violation after adding the meta tag | Run `npm run e2e:desktop -- e2e/csp.spec.ts`; the failure lists the directive and source. Fix the code rather than widening the policy where possible. |
| Deep link shows the 404 "Redirecting…" text forever | JavaScript disabled, or `manifest.webmanifest` was renamed/moved (404.html probes for it by name). |
| E2E can't start: port in use | Set `E2E_PORT=…`. Locally an existing server on the port is reused. |
| `playwright install` in CI fails | Network/apt hiccup; re-run. Locally never run it — Chromium is preinstalled. |
