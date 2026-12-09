# Invention Machine — working agreement (read this first)

Browser-only evolutionary mechanical engineering lab. Static site for GitHub Pages.
Stack: TypeScript, Vite, React 19, Three.js, Rapier2D WASM (`@dimforge/rapier2d-compat`), zustand, fflate, idb, vitest, fast-check, Playwright.

**Key decision:** mechanics are PLANAR (2D rigid-body physics, x right / y up, SI units), rendered as extruded 3D parts in a Three.js viewport. See ARCHITECTURE.md.

## Hard rules
- No backend, no CDN, no API keys, no telemetry, no `eval`/`new Function` on any path that touches imported data. No SharedArrayBuffer.
- All randomness via `src/core/rng.ts` (`Rng`). Never `Math.random()` in genome/evolution/physics/challenge code.
- Contracts live in `src/core/types/*`. They are owned by the architect. Do NOT change existing fields. If you need an addition, add an OPTIONAL field and report it in your final summary.
- Asset URLs must be relative (Vite `base: './'`). Workers via `new Worker(new URL('./x.worker.ts', import.meta.url), { type: 'module' })`.
- Do not weaken or delete tests to make them pass. No mocked physics in shipped code.
- Imports between modules go through each module's `index.ts` barrel only.

## Module ownership (one owner per directory; stay inside yours)
| Dir | Purpose |
|---|---|
| `src/core/` | contracts, RNG (architect) |
| `src/physics/` | Rapier world build, `createSimulation`, integrity monitor, probe, frames |
| `src/genome/` | component library, validate/repair, random, mutation, crossover, distance → `GenomeOps` |
| `src/evolution/` | algorithms (GA, ES, novelty, MAP-Elites, NSGA-II, random), engine, comparison harness |
| `src/challenge/` | JSON Schema, validator, expression language, `ObjectiveTracker`, variations, packs, share codec |
| `src/challenges/` | the built-in challenge library (data only) |
| `src/runtime/` | `evaluate()`, worker pool, experiment controller, checkpoints, perf modes |
| `src/viz/` | Three.js viewport, overlays, thumbnails |
| `src/export/` | SVG / GLTF / STL / CSV / replay / snapshot import-export |
| `src/persist/` | IndexedDB stores |
| `src/app/` | React shell, lab UI, design system |
| `src/editor/` | challenge editor + invention workshop |
| `e2e/`, `tests/`, `scripts/`, `.github/` | cross-cutting tests, benches, CI |

## Working in the shared tree
- Several agents edit this checkout concurrently. Only touch files in your directories. Do NOT run `git add/commit/stash/checkout/reset` — the architect commits.
- Do not edit package.json by hand. If you need a dependency: `flock /tmp/npm.lock npm i <pkg>` and report it.
- The VM has 4 cores. Run only your own tests: `npx vitest run src/<yourdir>`. Typecheck with `npx tsc --noEmit -p .` sparingly; ignore errors outside your directories (others are mid-edit), fix all inside. At most one Playwright/Chromium process at a time per agent, and close it.
- Chromium + Playwright are preinstalled (`require('playwright')`, `@playwright/test` 1.63.0). Never run `playwright install`.

## Commands
`npm run dev` · `npm run build` · `npm test` · `npm run typecheck` · `npm run e2e`

See SPEC.md (requirements), ARCHITECTURE.md (design), BACKLOG.md (task state), PROGRESS.md (log).
