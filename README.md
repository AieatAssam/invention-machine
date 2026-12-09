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
2. **Settings → Pages → Build and deployment → Source: _GitHub Actions_.**
3. Push to `main` (or run the *Deploy to GitHub Pages* workflow manually).
   The site appears at `https://<owner>.github.io/<repo>/`.

No repository name is hard-coded: the build uses relative asset URLs (`base: './'`), so the
same `dist/` works at any sub-path or on a custom domain. Routing is hash-based
(`#/challenges/...`), and `404.html` redirects stray deep links onto the hash route.

Details, CSP, caching and troubleshooting: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## CI

`.github/workflows/ci.yml` runs on every push and pull request: `npm ci` → typecheck →
Vitest → build → `check:dist` → Playwright (desktop 1440×900 + Pixel 7 emulation) against the
built site served under `/invention-machine/`. Every request is asserted to be same-origin and
inside the sub-path, so a CDN, telemetry beacon, or absolute `/assets/` URL fails the build.
The Playwright report is uploaded when a run fails.

## Offline behaviour

- The first visit installs a service worker (`sw.js`) that precaches **every** file of the
  build — HTML, hashed JS/CSS chunks, Web Worker chunks, WebAssembly, fonts, icons.
- Hashed assets are served cache-first; the page itself is network-first with a cached
  fallback, so you get the newest version when online and the last installed one offline.
- When a new version is deployed, it downloads in the background and the app offers an
  **update** prompt; nothing is swapped mid-experiment without your confirmation.
- Your data (experiments, gallery, custom challenges) is in IndexedDB and is unaffected by
  updates. Clearing site data in the browser removes it — export what you want to keep.

## Browser support

Current versions of Chrome/Edge, Firefox and Safari (desktop and mobile), i.e. browsers with
ES2022, module Web Workers, WebAssembly and WebGL2. Service workers require HTTPS (or
`localhost`). No `SharedArrayBuffer`/cross-origin isolation is needed, so no special headers
are required — which is why it runs on GitHub Pages.

## Documentation

- [SPEC.md](SPEC.md) — requirements and acceptance criteria
- [ARCHITECTURE.md](ARCHITECTURE.md) — design decisions, module seams, threads
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — build, Pages, service worker, CSP, troubleshooting
- [CLAUDE.md](CLAUDE.md) — working agreement for contributors
