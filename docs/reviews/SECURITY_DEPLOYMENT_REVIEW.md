# Security & deployment review

Independent review, 2026-12-10, working tree at commit `101dcff` plus uncommitted edits in progress
(src/physics, src/genome, src/evolution, src/runtime were being edited during the review).
Read-only: no product code was changed. Scratch artefacts (scripts, logs, the review build) live in
`/tmp/claude-0/s/606538278241/scratchpad/review-sec/`.

## 1. Executive verdict

**Security: no unresolved CRITICAL or HIGH finding.** I could not find a path from imported data to
code execution. Every entry point (challenge file, pack, share link, genome JSON, `.imsn`, settings
backup, localStorage drafts, IndexedDB) goes through the hand-written validators or a strict decoder
before it is simulated, rendered or exported. There are no HTML sinks, no `eval`/`Function`, no
dynamic `import()` of variable specifiers and no URL sinks fed by imported strings. A real browser
check under the shipped CSP showed zero violations, zero third-party requests and zero console
errors, online and offline. ADVERSARIAL_REPORT D1, D9 (main path), D15 and D16 are fixed; D4 is being
fixed in the working tree.

**Deployment: two HIGH findings block it today.** (1) `npm run check:dist` fails on every build,
because the bundled `docs/DEPLOYMENT.md` contains the strings the audit looks for. (2) No deploy can
start: Pages is not enabled, `deploy.yml` only runs on pushes to `main`, and the repository has no
`main` branch. In addition, typecheck and unit tests are currently red because of in-progress work.
32 of 33 CI runs have failed, and the e2e job has **never** run on GitHub Actions.

Two MEDIUM availability findings: a crafted backup file permanently blanks the Gallery (there is no
React error boundary), and the preview-replay cache is limited by entry count, not by size (≈0.8 GiB
with a valid maximum-size imported challenge).

## 2. Findings (sorted by severity)

| # | Sev | Area | Finding | Evidence |
|---|---|---|---|---|
| H1 | **high** | deploy | `check:dist` fails deterministically: the docs route bundles `docs/DEPLOYMENT.md` (`DocsScreen.tsx:7`, `import.meta.glob(... '?raw')`), and its text contains `` `/assets/ ``, `"/assets/`, `eval(`, `new Function(` and `http://127.0.0.1:4173/…`. That gives 8 failures (`abs-url` ×3, `3rd-party` ×1, `eval` ×4) in `assets/DEPLOYMENT-*.js`. Both CI and `deploy.yml` run this audit, so neither can get past it. | `node scripts/check-dist.mjs <build>` → exit 1, "8 problem(s)" (log: scratch `checkdist.txt`) |
| H2 | **high** | deploy | No deploy can start. `deploy.yml` runs on `push: [main]` and `workflow_dispatch`, but the default branch is `ccr-07367628-rzcybe` and it is the only branch. `GET /repos/…` returns `has_pages: false`, so `actions/configure-pages@v5` would fail with "Get Pages site failed". The `github-pages` environment allows only the default branch by default, so pushing a new `main` would also be refused unless `main` becomes the default branch or is added to the environment rule. | `gh api repos/AieatAssam/invention-machine` → `{"default_branch":"ccr-07367628-rzcybe","has_pages":false}`; branches: just that one |
| M1 | medium | CI | CI is red, and e2e has never run in Actions. The latest 4 runs fail at **Typecheck**: `src/genome/topology.test.ts:12`, a `DistanceJoint` without `length` (in-progress genome work). Earlier runs failed at vitest or at the H1 audit. A local run of the security-relevant subset (41 files, 972 tests) has 2 failures: `src/challenge/schema.test.ts` (the published `public/schema/*.json` lack/contain `driveWork`/`drivePower`, so they are out of sync with the generator) and a timing assertion in `src/export/replay.test.ts:88` (2.6 s vs a 2 s budget under VM load, which is flaky). `deploy.yml` uses `npm run build` (= `tsc --noEmit`, which includes test files) and the full `npm test`, so any red test also blocks deploys. | `gh api …/actions/runs` (33 runs, 1 success = the scaffold); job log of run 48516509723; scratch `vitest-subset.txt` |
| M2 | medium | untrusted IDB / availability | **A crafted backup permanently blanks the Gallery.** `sanitizeLabSnapshot` passes `InventionRecord.summary` through unchecked (`src/persist/sanitize.ts:88`, it only requires an object). `GalleryScreen.tsx:105/142` then reads `it.summary.physical.partCount`. Because the app has **no error boundary** (`src/main.tsx:34`), the `TypeError` unmounts the whole React tree and `#root` is left empty. Reloading on `#/gallery` reproduces it every time. The user can only recover by typing another route and deleting all data. The same pattern applies to other passthrough fields that the UI renders (experiment `config`/`history` entries, checkpoint `state.history`, `.imsn` `engineState.history`); for example, an object where a number is expected makes React throw "Objects are not valid as a React child". | Browser repro: import a backup whose invention has `summary: {}`. Settings reports "Imported 1 inventions"; on `#/gallery`, `pageerror: Cannot read properties of undefined (reading 'partCount')` and root innerHTML length 0, also after reload (scratch `browser.txt`) |
| M3 | medium | resource exhaustion | **Preview cache is limited by count, not size.** `realServices.ts:47,187` keeps up to 600 preview replays, and each holds its own structured-clone copy of `scene`. For a valid maximum-size imported challenge (470 KiB: 120 objects × 8 shapes, 27 polylines × 400 points, 60 s), one 8 fps preview measured **1.29 MiB** serialized (scene 400 KB + 1983 B/frame × 480 frames). 600 of them ≈ **0.76 GiB** of JS heap, reached after ~19 generations at the default population of 32. On mobile the tab will be killed. Built-in challenges peak at ≈85 MiB (`loco-slippery`). | scratch `preview-big.ts`, `preview-size.ts` (real Rapier, `v8.serialize` sizes) |
| L1 | low | untrusted IDB | D9 is only partly fixed. Backup import now validates (`importValidatedSnapshot` → `LabDb.importSnapshot` → `sanitizeLabSnapshot`), and the engine re-validates on read (`listValidChallenges`). But the editor helpers still use raw records: `src/editor/shared/services.ts:57` (`loadLibrary`) and `:63` (`findChallenge`, used by `?edit=`, `?clone=` and the Workshop `?challenge=`). A record that was never validated reaches the editor store. That can happen with an older build, another same-origin site (see L2), or devtools. Its colours reach `style={{ fill: o.color }}` (`EditorCanvas.tsx:246`, `WorkshopCanvas.tsx:221`, `shared/sim.tsx:30`), and a malformed shape crashes the tree (M2). CSP `default-src 'self'` stops any `url(…)` fetch, so the impact is availability or a blocked beacon. | Code read; colour regex is enforced only by `validateChallenge`/`validateStructure` (`specSchema.ts:23`) |
| L2 | low | platform | **GitHub Pages project sites share one origin** (`<owner>.github.io`). Every other site of the owner can read and modify this app's IndexedDB, localStorage and **Cache Storage**. `sw.js` serves precached assets cache-first (`sw-template.js` `handlePrecached`), so a sibling page with an XSS could overwrite `im-precache-<v>/assets/index-*.js` and get persistent script execution in this app (CSP does not help, because the script is `'self'`). README/DEPLOYMENT say nothing about this. | Platform property; SW code read |
| L3 | low | CSP | `style-src 'unsafe-inline'` is not needed. Replacing it with `'sha256-dWfOWsPeGIq76vSEkr6okHWKdEQiPo9jqvNokFUlt+E='` (the one inline `<style>` in `index.html`) gave **zero violations**: boot, a running experiment (gen 4) and the challenges, workshop, editor, gallery, compare, docs and settings routes. Adding Trusted Types (`require-trusted-types-for 'script'`) breaks worker creation (`Worker constructor` sink) unless a policy for the worker URL is added, so do not add it without one. `public/404.html` has an inline script and no CSP (it reads only `location`, so this is informational). DEPLOYMENT.md §5 still calls the policy a "proposal". | scratch `csp-tight.cjs` run against a copy of the build |
| L4 | low | SW | (a) `handleNavigation` awaits `event.preloadResponse` **without** the 4 s timeout (`sw-template.js:92`). On a stalled (lie-fi) network the navigation hangs instead of falling back to the cached shell. (b) Navigation is network-first while a new SW waits for confirmation. Any online reload or new tab therefore runs version N+1 (its chunks come through `handleRuntime`), while the offline fallback stays at version N. The README says "nothing is swapped … without your confirmation", which overstates this; a later IDB schema bump could also make the older offline shell fall back to the memory backend. (c) After `apply()` in one tab, `activate` deletes the old precache. Other open tabs on the old version then get 404s for lazy chunks and worker scripts (no `controllerchange` reload there). | Code read |
| L5 | low | size | Rapier is bundled **twice** (`assets/deps.real-*.js`, 3.58 MB for the worker and 3.39 MB for the main-thread fallback in `runtime/browser.ts:39,60`). Both are precached, so the first visit downloads 9.9 MB raw / 3.6 MB gzip, 70 % of it Rapier. Every supported browser has module workers, so the fallback chunk is never loaded in practice (confirmed: only `sim.worker-*.js` workers were created). | `check:dist` size table; Playwright worker log |
| L6 | low | CI hygiene | `actions/checkout@v4`, `setup-node@v4` and `upload-artifact@v4` trigger the Node-20 deprecation warning in every run; move to the current majors. The deploy job has `id-token: write`, and its actions are pinned by tag, not SHA. `deploy.yml` does not wait for CI or e2e, so it could publish a build whose browser tests fail. | job logs |
| L7 | low | editor | `textToSpec` limits the **pretty-printed** text to 512 KiB of chars (`jsonSync.ts:137`), but the JSON tab always shows 2-space-indented JSON. A valid 470 KiB compact challenge is 1085 KiB pretty, so for challenges over ~220 KiB compact the JSON tab shows "Too large" and never applies edits. `locateJson` runs synchronously on every keystroke (31–63 ms for 1 MB on this VM; phones are slower), plus a full re-render of up to 20 000 gutter rows. | scratch `editor-cost.ts` |
| L8 | low | compliance | No third-party licence texts ship in `dist/`: React/Three (MIT notice), Rapier (Apache-2.0 licence + NOTICE), IBM Plex / JetBrains Mono (OFL-1.1). The minified bundles drop the licence comments. All runtime licences are permissive. | `grep` of dist |
| I1 | info | IDB | `LabDb.getSettings` uses `r.key in DEFAULT_SETTINGS` (`db.ts:216`). A stored row with key `__proto__` would replace the prototype of the settings object. Only reachable by writing IDB directly; use `Object.hasOwn`. | Code read |

## 3. Verified sound (and how)

**Untrusted-data entry points → sinks** (all traced end-to-end):

| Entry point | Front door | Result |
|---|---|---|
| Challenge JSON file (editor Start) | `readFileText(600 KiB)` → `parseChallengeJson` (size cap before `JSON.parse`, normalise, strict descriptor validation, clean copy) | ok |
| Challenge pack (SharePanel) | `readFileText(16 MiB)` → `parsePackJson` / `validatePack`; per-challenge 512 KiB now enforced on objects (`validate.ts:70-76`, D15 fixed) | ok |
| Share link `#/editor?c=c1.…` | `decodeChallengeFromFragment`: length cap, strict base64url, streaming inflate capped at 512 KiB, fatal UTF-8, full validation; shown in a confirmation dialog, never auto-simulated | ok. Browser: a valid link whose title is `<img src=x onerror=…><script>…` renders as escaped text, with no DOM injection or dialog |
| Genome JSON (Gallery, Workshop, editor Test panel) | size checks (2/4/2 MiB) → `importGenomeJson` → `parseGenome`/`safeGenome`; genomes are re-validated in the worker before simulation (`evaluate.ts` `validateGenome`) | ok |
| `.imsn` experiment snapshot (Runs drawer) | 64 MiB file cap → container with declared-size and inflate caps → `safeJsonParse` (depth/nodes/string caps) → structural validation → challenge via `validateChallenge`, genomes via `safeGenome`; evolution config is clamped by `normalizeConfig` on resume | ok |
| `.imrp` replay | exported only; no import UI in the app | n/a |
| Settings backup | `sanitizeSnapshot` (app) + `sanitizeLabSnapshot` (persist): challenges/packs validated and clean copies stored, genomes parsed, settings filtered by key/type/enum, thumbnails limited to `data:image/(png\|jpeg\|webp)` | ok except M2 (summary passthrough) |
| IndexedDB reads | engine: `listValidChallenges` re-validates; Gallery `<img>` uses `safeImageUrl` | ok except L1/M2 |
| localStorage | editor draft: ≤600 KB, `textToSpec` (structural validation incl. colour regex); workshop draft: ≤2 MB, `parseGenome`; layout/renderer prefs: typed or enum-checked | ok |
| Worker messages | dedicated same-origin module workers only; worker URLs are static (`new URL(..., import.meta.url)`); no `importScripts`; challenge data cannot influence any URL | ok |
| Markdown (docs route) | renders bundled docs only, as React elements; links pass `safeLinkUrl` (http(s), `#`, relative), external links get `rel="noopener noreferrer"` | ok |

**Sinks.** Grep of `src/` for `innerHTML`, `dangerouslySetInnerHTML`, `insertAdjacentHTML`, `document.write`, `DOMParser`, `srcdoc`, `eval`, `new Function`, string timers, `window.open`, `location =`, `importScripts` and non-literal `import(`: the only hits are the dev-only demo (`src/viz/demo/main.ts`, constant strings) and a test. `tests/adversarial/static-sinks.test.ts` passes (14/14). All `href` values are router-built. The only `src` is the validated `data:` thumbnail. Downloads sanitise file names (`download.ts:20`). STL zip entry names go through `safeFileName` (no traversal). SVG export escapes every interpolated string. CSV neutralises a leading `= + - @ TAB CR`. Colours are hex-only (regex in the structural pass). The only `style` values bound to data are colours (see L1).

**Prototype pollution.** Spec paths reject `__proto__`/`constructor`/`prototype`. The snapshot reviver deletes those keys. Spreads of parsed data use own data properties. The adversarial suite covers the remaining paths.

**ReDoS.** Every regex applied to untrusted strings is anchored and linear (`ID_PATTERN`, tag and colour patterns, spec-path `KEY`/`BRACKET`, `safeImageUrl`, `jsonErrorOffset`). The one dynamic `RegExp` (`repair.ts:999`) is built from a constant key.

**Resource limits.**
- Expression-cost budget (D1) is in place: `maxExprCost: 18000`, enforced by the validator, the tracker and `compileExpression`.
- Timestep is restricted to 1/60, 1/120 or 1/240 (`validate.ts:278`); duration ≤ 60 s.
- The pool watchdog applies in the browser path: `taskTimeoutMs` 60 s plus a 3 s hard grace, after which it terminates and respawns the worker (`pool.ts:111,481`).
- `maxWallMs` granularity (D4) is being made adaptive in the working tree (`evaluate.ts:240-257`).
- Replay and genome LRUs are capped by count, and the lineage map at `MAX_LINEAGE` (but see M3).
- Checkpoints are pruned per experiment and by quota.

**Platform.**
- Production build served under `/invention-machine/` with `scripts/serve-subpath.mjs`, driven by Playwright Chromium. App boots; Sprint evolves to gen 2 using 3 `sim.worker-*.js` module workers with Rapier WASM. 0 console errors, 0 page errors, 0 CSP violations, 0 cross-origin requests, 0 requests outside the base path.
- Service worker registers with scope `/invention-machine/`, controls the page and precaches 36 files.
- **Offline:** reload works and a new experiment again reaches gen 2 with workers. The editor, physics docs, workshop and gallery routes load from cache.
- `404.html`: `/invention-machine/challenges/bridge-01?seed=7` → `/invention-machine/#/challenges/bridge-01?seed=7`. Probes `//evil.example/x`, `%2F%2Fevil.example` and `x/javascript:alert(1)` all stay same-origin; the redirect target is always `location.origin + base` and only the hash carries the rest. No open redirect and no XSS: the hash is only parsed by `URLSearchParams` and route-name matching. A stale `assets/*.js` path goes to the app root.
- No `SharedArrayBuffer`, Atomics or `crossOriginIsolated` use in `src/` or `dist/`, so no COOP/COEP is needed.
- `http(s)://` strings left in `dist/` are inert: w3.org namespaces, react.dev error text, the json-schema.org `$schema` id, and doc text (H1).
- Fonts are self-hosted woff2 (`assetsInlineLimit: 0`). No analytics or telemetry code.

**Dependencies.**
- `npm audit --omit=dev` and the full `npm audit` both report 0 vulnerabilities.
- Runtime licences: rapier2d-compat Apache-2.0; fflate, react, react-dom, scheduler, three, zustand MIT; idb ISC; fonts OFL-1.1. All permissive.
- The lockfile is present; `npm ci` in a clean temp copy installed 103 packages in 10 s.

**Workflows (correct parts).**
- `contents: read` at the top. Pages/OIDC permissions only on the deploy job. No `pull_request_target`, no secrets.
- `concurrency` is right: CI cancels superseded runs; Pages queues without cancelling.
- Node 22 with npm cache. Artifact path `dist` with hidden files. `playwright install --with-deps` only in CI.
- The Pages artifact and SW work at any sub-path (relative `base`, relative manifest `id`/`scope`/`start_url`).

## 4. Bundle size (review build, `npx vite build`, 2026-12-10)

| file | raw kB | gzip kB |
|---|---:|---:|
| assets/deps.real-*.js (worker: Rapier + physics + challenge) | 3582 | 1332 |
| assets/deps.real-*.js (main-thread fallback, never loaded; L5) | 3390 | 1272 |
| assets/index-*.js (app shell, React, Three) | 1409 | 407 |
| assets/challenges-*.js (102 challenges) | 436 | 107 |
| assets/editor-*.js | 245 | 69 |
| schema/*.json (2) | 233 | 19 |
| docs chunks (6) | 127 | 48 |
| realServices, CSS, fonts (14 woff2), icons, sw.js, rest | 520 | 456 |
| **total (36 precached files + 404.html, .nojekyll)** | **9941** | **3640** |

The budget is 12288 kB raw / 6144 kB per file, so it passes. The SW precaches 9932.6 kB.

## 5. What must happen for a deploy to run

1. Fix H1. Either load the docs as static `.md` assets fetched at runtime (and keep `.md` out of the code scans), or add a justified `EVAL_ALLOW`/URL exemption for the docs chunks only. Rewording DEPLOYMENT.md would only be fragile.
2. Make the tree green: typecheck (`topology.test.ts`), the schema artefacts (`UPDATE_CHALLENGE_ARTIFACTS=1`), and every other `npm test` failure. `deploy.yml` runs `tsc` and the full suite.
3. Repo **Settings → Pages → Source: GitHub Actions** (`has_pages` is false today).
4. Then do one of:
   - (a) `gh workflow run deploy.yml --ref ccr-07367628-rzcybe` (dispatch from the default branch, which the `github-pages` environment allows);
   - (b) add `ccr-07367628-rzcybe` to `on.push.branches`;
   - (c) create `main`, make it the default branch, and push to it.
5. Optional: make deploy depend on a green CI or e2e run (`workflow_run` or `needs`).

## 6. Prioritised fix list

1. **H1**: stop the docs chunks from tripping `check:dist`, keeping the eval scan meaningful for code. Then re-run `npm run check:dist`.
2. **H2 / M1**: get typecheck and tests green; enable Pages; pick a trigger from §5. Watch the first full CI run, because e2e has never run in Actions.
3. **M2**:
   - Add a top-level React error boundary (per route) with a "reset this screen / export data" fallback.
   - In `sanitizeLabSnapshot`, rebuild `InventionRecord.summary` field by field (finite numbers, booleans, string ids), like `summarizeResult`.
   - Coerce experiment/checkpoint `history` entries and `config` the same way, and validate `.imsn` `engineState.history` items.
   - Make the Gallery render defensively (`ph?.partCount ?? '—'`).
4. **M3**: limit the preview LRU by bytes (e.g. 64–128 MiB total, using the typed-array byte lengths) and/or keep one `scene` per (challenge, genome) instead of per replay. Lower the count cap on low-memory devices (`navigator.deviceMemory`).
5. **L1**: route `loadLibrary`/`findChallenge` through `db.listValidChallenges()` or `validateChallenge`, and keep only `v.spec`.
6. **L3**: replace `'unsafe-inline'` with the style hash (verified working). Add a CSP meta to `404.html` (`default-src 'self'; script-src 'sha256-…'; style-src 'sha256-…'`). Update DEPLOYMENT.md §5 ("shipped", not "proposal").
7. **L4**: race `preloadResponse` against the same 4 s timeout. Document that online reloads pick up the new version. On `controllerchange` in *every* tab, prompt or reload.
8. **L2**: document the shared-origin caveat in README/DEPLOYMENT. Recommend a custom domain (its own origin) for anyone who also hosts other Pages sites. Optionally have the SW verify a cached asset's SHA-256 (the hashes are already in the precache list) before serving it cache-first.
9. **L5**: drop the main-thread physics fallback chunk, or exclude it from `shouldPrecache` (fetch on demand). That saves 3.4 MB raw / 1.27 MB gzip per install.
10. **L6–L8, I1**:
    - Bump the actions to their current majors; pin deploy actions by SHA.
    - Measure the JSON-tab size limit on compact JSON (or bytes); debounce `locateJson`.
    - Emit a third-party licence file (e.g. a `THIRD_PARTY_LICENSES.txt` in `public/`).
    - Use `Object.hasOwn` in `getSettings`.

## 7. Method and limits

- Static review of `src/app`, `src/editor`, `src/persist`, `src/pwa`, `src/runtime` (protocol, pool, evaluate, hosts), `src/challenge` (codec, validate, spec paths), `src/export` (download, csv, svg, stl, snapshot), `index.html`, `public/404.html`, the workflows and the scripts.
- Production build: `npx vite build --outDir <scratch>`, because `npm run build` fails at `tsc` (M1).
- `check:dist`, `npm audit`, licence listing, `npm ci` in a clean copy.
- Playwright (one Chromium at a time, server killed afterwards): online and offline flows, 404 redirects, share-link XSS probe, crafted-backup import, tightened-CSP run.
- Node measurements with real Rapier for M3 and L7. Vitest subset: 970/972 pass.
- **Not covered:**
  - The full `npm test` suite and the repository's own e2e suite (other agents were editing physics, genome and evolution).
  - Real Safari/Firefox, a real GitHub Pages host, and the SW update flow across two real deploys (reasoned from code).
