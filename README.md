# Invention Machine

An in-browser **evolutionary mechanical engineering laboratory**. Pick (or author) a
physical challenge — lift a load, cross a gap, walk, sort, transmit motion — and watch
populations of mechanical inventions (linkages, gears, wheels, springs, motors) evolve
to solve it. Inspect, modify, replay and export the results.

- **Static & private.** No backend, no accounts, no CDN, no telemetry. Everything runs in
  your browser; your experiments live in IndexedDB on your device.
- **Offline.** After the first visit the app is cached by a service worker and works with
  no network. Installable as a PWA.
- **Real physics.** Planar rigid-body simulation with Rapier2D (WebAssembly) in Web Workers,
  rendered as extruded 3D parts with Three.js.

See [SPEC.md](SPEC.md) for requirements and [ARCHITECTURE.md](ARCHITECTURE.md) for the design.

## Quick start

Requires Node 22+.

```bash
npm ci
npm run dev        # http://localhost:5173 — hot reload (service worker disabled in dev)
```

Production build, served exactly like GitHub Pages serves it (under a sub-path):

```bash
npm run build      # typecheck + vite build -> dist/
npm run serve:dist # http://127.0.0.1:4173/invention-machine/
```

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run build` | `tsc --noEmit` + production build to `dist/` (also writes `dist/sw.js`) |
| `npm run preview` | Vite's preview server for `dist/` |
| `npm run typecheck` | TypeScript, no emit |
| `npm test` | Unit, integration and property-based tests (Vitest) |
| `npm run e2e` | Playwright: builds, serves `dist/` at `/invention-machine/`, runs desktop + mobile Chromium |
| `npm run e2e:desktop` / `e2e:mobile` | One Playwright project only |
| `npm run check:dist` | Post-build audit: relative URLs, no third-party hosts, no `eval`, SW precache complete, size budget; prints a size table |
| `npm run serve:dist` | Static server emulating a GitHub Pages project site |
| `npm run icons` | Regenerate `public/icon*.png` from the computed SVG icon (uses Playwright's Chromium) |
| `npm run validate:challenges` | Validate the built-in challenge library |
| `npm run bench` | Simulation throughput benchmark |

E2E tips: `E2E_SKIP_BUILD=1` reuses an existing `dist/`; `E2E_PORT` / `E2E_BASE_PATH` change
where it is served. Traces are off by default (`--trace on` to enable).

## Deploying to GitHub Pages

1. Push the repository to GitHub.
2. **One-time, by hand: Settings → Pages → Build and deployment → Source: _GitHub Actions_.**
   The workflow never enables Pages itself; until you do this, a deploy run finishes green with
   a notice ("GitHub Pages is not enabled — nothing deployed") and CI still runs.
3. Push to the repository's **default branch** (whatever it is called), or run the
   *Deploy to GitHub Pages* workflow manually from the default branch. The site appears at
   `https://<owner>.github.io/<repo>/`.

`deploy.yml` first runs the whole CI workflow (typecheck, unit tests, build, `check:dist`,
e2e) and publishes exactly the `dist/` that CI built and tested. No repository name is
hard-coded: the build uses relative asset URLs (`base: './'`), so the same `dist/` works at any
sub-path or on a custom domain. Routing is hash-based (`#/challenges/...`), and `404.html`
redirects stray deep links onto the hash route.

**Shared-origin caveat.** All project sites of one owner share the origin
`https://<owner>.github.io`, and browsers isolate storage per *origin*, not per path. Any other
Pages site of the same owner can therefore read and modify this app's IndexedDB, localStorage
and service-worker caches. The app treats all stored data as untrusted (it is validated on
read) and the service worker verifies cached files against SHA-256 hashes from the build
before serving them. That protects against planted *data*, not against a same-origin page
scripting this app directly (nothing in the app can prevent that), so if you (or your
organisation) host other, less trusted Pages sites,
**use a custom domain** (Settings → Pages → Custom domain) so the app gets an origin of its own.

Details, CSP, caching and troubleshooting: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## CI

`.github/workflows/ci.yml` runs on every push and pull request: `npm ci` → typecheck →
Vitest → build → `check:dist` → Playwright (desktop 1440×900 + Pixel 7 emulation) against the
built site served under `/invention-machine/`. Every request is asserted to be same-origin and
inside the sub-path, so a CDN, telemetry beacon, or absolute `/assets/` URL fails the build.
The Playwright report is uploaded when a run fails. (On the default branch the same workflow
runs as the first stage of `deploy.yml` instead of a second time.)

## Offline behaviour and updates

- The first visit installs a service worker (`sw.js`) that precaches the build — HTML, hashed
  JS/CSS chunks, Web Worker chunks, WebAssembly, fonts, icons and the in-app docs. One chunk is
  deliberately *not* precached: a second copy of the physics engine used only by browsers
  without module Web Workers (none of the supported ones); it is fetched if ever needed.
- Hashed assets are served cache-first (after checking their SHA-256 against the build
  manifest). The page itself is network-first with a cached fallback (4 s timeout).
- When a new version is deployed, the browser downloads it in the background and the app shows
  an **update** prompt. Until you accept, already-open tabs keep running the version they
  loaded. But because the page is fetched network-first, **a reload or a newly opened tab while
  online already runs the new version** (its files come from the network); offline, you get the
  last installed version. Accepting the prompt switches every open tab's service worker to the
  new version; other open tabs then show "updated in another tab — reload". A running experiment
  survives a reload: resume it from its last checkpoint.
- Your data (experiments, gallery, custom challenges) is in IndexedDB and is unaffected by
  updates. Clearing site data in the browser removes it — export what you want to keep.

## Browser support

Current versions of Chrome/Edge, Firefox and Safari (desktop and mobile), i.e. browsers with
ES2022, module Web Workers and WebAssembly. WebGL2 is optional: with it the viewport draws the
machine as extruded 3D parts (Three.js); without it (or with WebGL blocked) the app switches to
a Canvas2D renderer and everything else works the same. Service workers require HTTPS (or
`localhost`). No `SharedArrayBuffer`/cross-origin isolation is needed, so no special headers
are required — which is why it runs on GitHub Pages.

## Documentation

- [SPEC.md](SPEC.md) — requirements and acceptance criteria
- [ARCHITECTURE.md](ARCHITECTURE.md) — design decisions, module seams, threads
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — build, Pages, service worker, CSP, troubleshooting
- `THIRD_PARTY_LICENSES.txt` (generated into every build, linked from Docs → About) — licences of the bundled open-source packages and fonts
- [CLAUDE.md](CLAUDE.md) — working agreement for contributors
