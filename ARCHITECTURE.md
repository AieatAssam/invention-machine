# Architecture

## Decisions
1. **Planar physics, 3D presentation.** Mechanisms are simulated with Rapier2D (WASM, CPU, deterministic for a fixed build) and rendered as extruded solids in Three.js with collision layers mapped to depth. Rationale: classical mechanism design (linkages, cams, gear trains, walkers, bridges) is overwhelmingly planar; 2D gives ~10× the evaluation throughput of 3D on mobile CPUs and far more robust contact/joint behaviour, which matters more for evolution integrity than a third axis.
2. **Everything is data.** Genomes and challenges are versioned JSON (`src/core/types`). Objectives use a safe expression AST interpreted against a `WorldProbe`; no code is ever evaluated.
3. **Seams.** `GenomeOps` (genome ↔ evolution), `Evaluator` (evolution ↔ runtime), `Simulation`/`WorldProbe`/`ObjectiveTracker` (physics ↔ challenge ↔ runtime), `SceneDescription`/`Frame`/`Replay` (physics ↔ viz).
4. **Threads.** Main thread: React UI + Three.js rendering + the evolution engine's (cheap) bookkeeping via the experiment controller. Worker pool: each worker owns a Rapier instance and evaluates genomes; results and replays return as transferable typed arrays. One extra "live" worker steps the featured simulation for the viewport. No SharedArrayBuffer.
5. **Persistence.** IndexedDB (via `idb`): experiments + checkpoints, inventions gallery, custom challenges, settings. Service worker precaches the static build for offline use.
6. **Deployment.** `vite build` with `base: './'` → GitHub Pages via Actions.

## Data flow
```
ChallengeSpec ─┐                       ┌─> ObjectiveTracker (src/challenge) ─┐
Genome ────────┼─> createSimulation ───┤                                      ├─> EvalResult
EvalOptions ───┘   (src/physics)       └─> integrity monitor, behaviour ──────┘
EvolutionEngine(GenomeOps, Evaluator) ⇄ WorkerPool(evaluate) ; reports → UI stores → panels / viewport
```
