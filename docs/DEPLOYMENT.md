# Deployment

Invention Machine is a fully static site. The production artifact is `dist/`, produced by
`npm run build`, and it is deployed to GitHub Pages by `.github/workflows/deploy.yml`.

## 1. One-time GitHub setup (manual — the workflow never enables Pages)

1. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
   (Not "Deploy from a branch". The workflow uploads an artifact; no `gh-pages` branch is used.)
   This is the only step that must be done by hand. Until it is done, every default-branch push
   still runs the full CI suite, and the deploy run ends **green with a notice** ("GitHub Pages is
   not enabled — nothing deployed") plus a step summary repeating these instructions. Nothing is
   enabled or created on your behalf.
2. Then push to the **default branch** (whatever it is called — the workflow reads
   `github.event.repository.default_branch`, nothing is hard-coded) or run *Actions → Deploy to
   GitHub Pages → Run workflow* on the default branch.
3. **Settings → Environments → `github-pages`** is created automatically on the first deploy. Its
   default *deployment branch rule* allows only the default branch, which is exactly what the
   workflow deploys from. Pushes to other branches run CI (via `ci.yml`) and the deploy workflow
   stops at its gate; a manual dispatch from another branch is refused with a notice.
4. **Settings → Actions → General → Workflow permissions:** the default (read) is enough — the
   jobs request `pages: read` (gate) and `pages: write` + `id-token: write` (deploy) themselves.
5. Recommended: a custom domain under Settings → Pages (see §2a). No code change is needed.

### How a deploy runs

`deploy.yml` (push to any branch, tags ignored; `workflow_dispatch`):

| Job | Runs when | Does |
|---|---|---|
| `gate` | default branch or dispatch | `gh api repos/<repo>/pages` → 404: notice + `deploy=false`; source ≠ *GitHub Actions*: warning, still tries; other errors: warning + `deploy=false` |
| `ci` | default branch or dispatch | calls `ci.yml` as a reusable workflow: typecheck, vitest, build, `check:dist`, upload `dist`, e2e (desktop + mobile Chromium) |
| `deploy` | `gate` said yes **and** `ci` passed | downloads the **same** `dist` artifact CI built and tested, checks the Pages extras exist, `upload-pages-artifact` (hidden files included, for `.nojekyll`), `deploy-pages` |

`ci.yml` skips its own `push` run on the default branch (the deploy workflow runs it instead), so
a default-branch push runs the suite once. All third-party actions are pinned to a full commit SHA
with the release tag in a comment; `actions/checkout` runs with `persist-credentials: false`.
Concurrency group `pages` never cancels an in-progress deployment.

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

## 2a. Shared origin: use a custom domain if you can

Every project site of one account shares the origin `https://<owner>.github.io`. The browser's
storage and service-worker boundaries are per **origin**, not per path, so any other project
site under the same account — and the `<owner>.github.io` user site, which can even register a
service worker scoped to `/` — can read and overwrite this app's IndexedDB (saved inventions,
experiments, settings) and `localStorage` (editor drafts). Being same-origin, such a page can
also open this app in a window or frame and script it directly; no CSP or code in this app can
prevent that. What the app does guarantee is that *data* planted in storage cannot break it:
everything read back is treated as untrusted (`src/persist/sanitize.ts` rebuilds every record
field by field, and screens render behind per-route error boundaries with a "reset this screen's
data" escape hatch). The only real isolation is serving the app from its **own origin**: a custom
domain (Settings → Pages → Custom domain) or a dedicated account/organisation whose user site is
this app. `base: './'` means no rebuild is needed. Only publish other Pages sites under the same
account if you trust them as much as this one.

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

`.nojekyll` is shipped too (from `public/`). Actions-based Pages deployments do not run Jekyll,
so it is only insurance in case the site is ever deployed from a branch (Jekyll would drop files
starting with `_`).

## 4. Service worker and caching

Source: `src/pwa/` — no Workbox, no CDN.

| File | Role |
|---|---|
| `src/pwa/sw-template.js` | Hand-written service worker template |
| `src/pwa/precache.ts` | Pure helpers: which files to precache, version hash, integrity map, rendering (refuses unsafe paths and precache/on-demand overlap) |
| `src/pwa/vite-plugin.ts` | Build-only Vite plugin. `generateBundle` records chunks whose entry module matches `onDemand`; `closeBundle` (after all chunks, worker bundles, WASM and `public/` are written) walks `dist/`, hashes every file, and writes `dist/sw.js` with the precache list, the on-demand list, a SHA-256 per file and a content-derived version |
| `src/pwa/index.ts` | `registerServiceWorker({ onUpdate, onControllerChange, onOfflineReady, onError })` for the app |

Strategies:

- **install** — precache every file in `dist/` except `sw.js`, `404.html`, dotfiles, source maps
  and the on-demand chunks, into `im-precache-<version>` (fetched with `cache: 'reload'` to bypass
  the HTTP cache). Each response's SHA-256 is checked against the build manifest; **any mismatch
  fails the install** (a half-deployed or tampered file never becomes the offline copy). The new
  worker then **waits**; it does not call `skipWaiting()` on its own.
- **activate** — keep the new precache **and the previous one** (tabs still running the old
  version may lazily load old hashed chunks until they reload), delete anything older, enable
  navigation preload, `clients.claim()`.
- **navigations** — the navigation-preload response (or a network fetch) raced against a 4 s
  timeout → precached `index.html`. The preload promise is always awaited (`waitUntil`) so
  Chrome never logs "preload request was cancelled". Network copies of `index.html` are
  deliberately *not* written into the precache, so the offline shell always references assets
  from the same version.
- **precached files** — cache-first (hashed names are immutable); the cached bytes are
  re-verified and a corrupted entry is dropped and refetched.
- **on-demand chunks** (`ON_DEMAND`) — network, then kept in the runtime cache. Currently this is
  only `assets/deps.real-*.js` (≈3.4 MB): the fallback copy of the physics dependencies that
  `src/runtime/deps.real.ts` uses when workers are unavailable. Precaching it would make every
  install download Rapier twice. It works offline once it has been used online.
- **other same-origin GETs in scope** — network, falling back to the runtime cache and then to
  any cache (an old tab asking for a chunk the new deploy removed).
- Cross-origin requests are never intercepted (and there should be none).

Version = first 16 hex chars of SHA-256 over all `(path, content-hash)` pairs (precached and
on-demand): an identical rebuild produces the same version (no spurious update prompt); any
content change produces a new one.

### App integration

```ts
// src/main.tsx (production only; no-op in dev and in insecure contexts)
registerServiceWorker({
  onOfflineReady: () => notify('Ready to work offline'),
  onUpdate: (apply) => banner('A new version is available', { confirm: apply }),
  onControllerChange: (reload) => banner('Updated in another tab', { confirm: reload }),
});
```

What users see after a deploy:

- **A tab that is open when the new worker installs** shows "A new version of Invention Machine
  is available. Reloading updates every open tab." with *Reload to update* / *Later*.
  *Reload to update* calls `apply()`: it posts `SKIP_WAITING` and the tab reloads once the new
  worker takes control.
- **Other open tabs** then get `controllerchange` and show "Invention Machine was updated in
  another tab. Reload this tab to keep working"; until they reload they keep running the old code,
  served from the retained previous precache.
- **A brand-new tab or a reload while the old worker is still in control**: navigations are
  network-first, so online it loads the new `index.html` and its new hashed assets (fetched from
  the network); offline it loads the old precached shell until the update is accepted. The very
  first install never prompts.

The handle returned also exposes `checkForUpdate()` and `unregister()`; updates are re-checked
automatically when the tab becomes visible (at most every 30 min).

### HTTP caching on Pages

Pages sends `Cache-Control: max-age=600` for every file and does not allow custom headers.
`sw.js` is registered with `updateViaCache: 'none'`, so update checks bypass that cache;
hashed assets don't care. Expect a new deploy to be noticed within ~10 minutes at worst
by clients without a service worker, and on next visit/visibility for installed clients.

## 5. Content-Security-Policy (shipped)

Pages cannot set response headers, so the CSP is a `<meta http-equiv>` in `index.html`, right
after `<meta charset>` (meta CSP ignores `frame-ancestors`, `report-uri` and `sandbox`). Shipped:

```html
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' data: blob:; media-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'" />
```

Rationale:

- `script-src 'self' 'wasm-unsafe-eval'` — Rapier2D compiles WebAssembly
  (`WebAssembly.instantiate`), which needs `'wasm-unsafe-eval'`. This does **not** permit JS
  `eval`/`new Function`; inline scripts are blocked.
- `worker-src 'self'` — simulation workers are same-origin module chunks.
- `style-src 'self'` — **no `'unsafe-inline'` and no hashes.** There is no inline `<style>`
  anywhere: the first-paint colours live in `src/app/styles/boot.css`, which Vite bundles into the
  hashed stylesheet. React `style={…}` props are applied through the CSSOM
  (`element.style.x = …`), which CSP does not govern, so no `style-src-attr` relaxation is needed.
  An injected `<style>` element or `style="…"` attribute in markup is blocked.
- `img-src data: blob:` / `connect-src data: blob:` — thumbnails, canvas exports, and decoding
  embedded data URLs; nothing remote.
- `form-action 'none'`, `object-src 'none'`, `base-uri 'self'` — standard hardening.

`public/404.html` carries its own stricter policy (`default-src 'none'`, its one inline script and
one inline style allowed by SHA-256 hash; `public/` is copied verbatim, so the hashes are stable).

Tests: the policy string lives once in `e2e/helpers.ts` (`SHIPPED_CSP`). `e2e/csp.spec.ts`
checks the built `index.html` carries exactly that policy and no inline script/style, then drives
every route — including a Lab run, the Workshop and the challenge editor — and proves the policy
is enforced (an injected inline script and inline style are both blocked). In addition, **every**
e2e test runs with an automatic fixture that records `securitypolicyviolation` events and fails
the test on any. `check-dist` re-verifies the shipped HTML (rule 7). Trusted Types are not
enforced: the app has no HTML sinks (`tests/adversarial/static-sinks.test.ts` guards that).

A meta CSP does not govern code *inside* workers (their CSP would come from response headers,
which Pages can't set) — `check-dist` statically scans every chunk, including worker chunks, for
`eval(`, `new Function(`, `Function("…")` and string timers.

## 6. Post-build audit (`npm run check:dist`)

Fails on:

1. absolute URLs (`"/assets/…"`, `src="/…"`, `url(/…)`, absolute manifest paths);
2. `http(s)://` references to hosts not in the allow-list (`www.w3.org`/`w3.org` namespace URIs,
   `react.dev`/`reactjs.org` error-decoder text — all inert strings). Legal comments are ignored;
3. `eval(` / `new Function(` / `Function("…")` / `setTimeout("…")` in any JS/HTML chunk, naming the
   chunk (allow-list `EVAL_ALLOW` is empty — add an entry only with a written justification);
4. files missing from the service-worker precache (or precache entries missing from `dist/`).
   A file may instead be listed in the worker's `ON_DEMAND` list, but only a hashed `assets/*.js`
   chunk that exists and is not also precached; each one is printed as a warning;
5. size budget: total `DIST_BUDGET_KB` (default 12288 kB raw) and per-file
   `DIST_FILE_BUDGET_KB` (default 6144 kB). Rapier's inlined WASM is the largest single item;
6. documentation files: the in-app docs ship as static text (`docs/*.md`) and the licences as
   `THIRD_PARTY_LICENSES.txt`. These are exempt from the URL rules (they legitimately mention
   `https://…` and code samples) but must not contain remote images, `javascript:`/`vbscript:`/
   `data:` links or NUL bytes, and their text must **not** appear inside any JS chunk (the docs
   are fetched on demand, never bundled);
7. HTML pages: exactly one CSP meta; no `'unsafe-inline'`/`'unsafe-eval'` in `script-src`, no
   `'unsafe-inline'` in `style-src`; every inline `<script>`/`<style>` must be allowed by a listed
   SHA-256 hash.

It prints a raw/gzip size table on every run. `--json` gives machine-readable output.

### Docs and licences

`src/app/docs/catalog.ts` lists the in-app docs; `src/app/docs/vite-plugin.ts` copies them into
`dist/docs/` at build time (and serves them in dev) and generates `THIRD_PARTY_LICENSES.txt` from
the LICENSE/NOTICE files of every runtime dependency (transitively from `dependencies`; the build
fails if a package ships none). Both are precached, so docs work offline. The About section of
the Docs screen links to the licences file.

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
| Deploy run is green but nothing was deployed; notice "GitHub Pages is not enabled" | The one-time manual step in §1 has not been done. Enable Pages (source *GitHub Actions*) and re-run. |
| Warning "Pages source is not GitHub Actions" | Pages is set to *Deploy from a branch*. Switch the source to *GitHub Actions* (§1). |
| Push to a feature branch: deploy workflow shows only a skipped gate | Expected — only the default branch deploys; `ci.yml` runs the checks for that push. |
| Deploy job: "Branch … is not allowed to deploy to github-pages" | Environment protection rule — allow the branch under Settings → Environments → github-pages. |
| Deploy job: missing `id-token` / permission error | Keep `permissions: { pages: write, id-token: write }` on the deploy job. |
| Users keep seeing an old version | Offline, expected until they accept the update prompt (the SW waits by design); online, a reload fetches the new `index.html`. Force: DevTools → Application → Service Workers → *Update*/*Unregister*, or clear site data. |
| Service worker install fails after a deploy | A precached file's bytes did not match its build hash (partial deploy or a proxy rewriting files). The old version keeps working; the next deploy or visit retries. |
| Update prompt never appears | `registerServiceWorker` not called (it is a no-op in `npm run dev`), or the build is identical (same version hash). |
| Works online, blank offline | A file is fetched at runtime that isn't in `dist/` (e.g. loaded from outside the scope) — `check-dist` and the e2e offline test should catch this. Also: on a browser without module workers the app falls back to the on-demand `deps.real-*.js` chunk, which is only available offline after it has been used once online (§4). |
| An e2e test fails with "CSP violations" | Some code injected an inline `<style>`/`<script>` or loaded a disallowed source; the failure lists the directive and source. Fix the code (e.g. move the CSS into a stylesheet) rather than widening the policy. |
| Deep link shows the 404 "Redirecting…" text forever | JavaScript disabled, or `manifest.webmanifest` was renamed/moved (404.html probes for it by name). |
| E2E can't start: port in use | Set `E2E_PORT=…`. Locally an existing server on the port is reused. |
| `playwright install` in CI fails | Network/apt hiccup; re-run. Locally never run it — Chromium is preinstalled. |
