# Architecture

Invention Machine is a browser-only evolutionary mechanical-engineering lab. It is a static site: no backend,
no CDN, no API keys, no telemetry. A user picks a challenge, an algorithm searches for machines that satisfy it,
each candidate is built and simulated in a Rapier2D world inside Web Workers, and results are shown in a Three.js
viewport and 2D overlays. This document describes the code as it is. Detailed specifications are in `docs/`
(see [Further reading](#further-reading)).

---

## 1. Key decision: planar physics, 3D presentation

- **Simulation is 2D.** `@dimforge/rapier2d-compat` (WASM, CPU) runs a planar rigid-body world: x right, y up,
  SI units, areal densities (kg/m²), unit depth. Physics code (`src/physics/`) depends only on `src/core`.
- **Presentation is 3D.** `src/viz/` extrudes each planar part in Three.js. A part's layer (0..3) maps to depth,
  `z = (layer − 1.5) × pitch` (`layerZ` in `src/viz/frameMath.ts`). A Canvas2D renderer is the fallback without WebGL.
- **Why 2D.** Most mechanisms the challenges target (linkages, cams, gear trains, walkers, bridges) are planar, and
  planar contact and joint behaviour is simpler to keep trustworthy under evolutionary search. Out-of-plane effects
  are not modelled. `docs/PHYSICS.md` §1 and §6 give the model and its limits.

Fitness values describe a simplified model, not an engineering prediction. See the notices at the top of
`docs/PHYSICS.md` and `docs/FABRICATION.md`.

---

## 2. Module map

Each `src/` directory is owned by one module. Modules import each other only through their `index.ts` barrel.

**`src/core/`** holds the shared contracts (`src/core/types/`, section 3) and `Rng` (`rng.ts`, sfc32, serialisable).
It imports nothing else. Contract fields are never changed; additions are optional.

**`src/physics/`** builds a Rapier world from a resolved `ChallengeSpec` and an optional `Genome`, and exposes it as a
`Simulation` with a `WorldProbe`. Exports: `createSimulation`, `initPhysics`, `PHYSICS_INFO` (solver settings and
stated limits), geometry helpers (`partGeometry`, `camProps`, `polygonProps`, `convexHull`). The integrity monitor
lives in `simulation.ts`. Depends on `core` only.

**`src/genome/`** implements `GenomeOps` (exported as `genomeOps`): the component library (`COMPONENT_LIBRARY`),
module builders (`buildModule`), validation, repair, random generation, mutation (`PARAMETER_OPERATORS`,
`TOPOLOGY_OPERATORS`), crossover, genotypic distance, mount-aware bridges and mounts, and mass and geometry helpers.
Operators return new genomes and never mutate input. Depends on `core` only.

**`src/evolution/`** is the optimisation framework. `createEngine(config, ops, ctx, evaluator, restore?)` takes a
`GenomeOps` and an `Evaluator` and knows nothing about physics. `config.ts` holds algorithm metadata and UI field
definitions. `compare.ts` (`compareAlgorithms`) runs seeded multi-run comparisons with Mann–Whitney tests. `util/`
holds selection, Pareto sorting, novelty, the MAP-Elites archive, speciation, diversity and statistics. `testing/`
holds a toy `GenomeOps` and a synthetic `Evaluator` for other modules' tests. Depends on `core` only.

**`src/challenge/`** is the challenge toolchain. `validateChallenge` is the semantic gate for untrusted JSON;
`validateStructure`, `parseChallengeJson` and `validatePack` sit beside it. The expression language is in `expr/`
(`OPS`, `typeCheckExpr`, `compileExpression`, a static cost model). `createObjectiveTracker` turns the per-step
probe into a `ScoreBreakdown`. `resolveChallenge` applies difficulty patches and samples variations
deterministically. `codec.ts` implements the share-link fragment. `buildChallengeJsonSchema` and
`buildPackJsonSchema` generate the published schemas. Depends on `core`, and on `physics` for one type.

**`src/challenges/`** is the built-in library, data only apart from one helper. `ALL_CHALLENGES` is the registry:
3 seed challenges (`seed/`) and 10 library categories (`library/{automation, civil, dexterity, energy,
experimental, handling, locomotion, precision, robotics, transmission}`). Some categories have a `kit.ts` helper;
`locomotion` and `transmission` call `normalizeChallenge` from the `src/challenge` barrel. Reference genomes and `reference*.test.ts` files sit beside
the challenges.

**`src/runtime/`** connects physics, challenge and genome code to the evolution engine at run time (section 5).
Exports: `evaluateGenome`, `evaluateGenomeSteps`, `WorkerPool`, `MainThreadBackend`, `ExperimentController`,
`LiveSimulation`, `ReplayPlayer`, `runHeadless`, the protocol types, `loadRealDeps`. `deps.real.ts` is the
composition point that binds `physics`, `challenge`, `genome` and `evolution`.

**`src/viz/`** turns a genome or challenge into a `SceneDescription` and static `Frame` without physics
(`sceneFromGenome`, `sceneFromChallenge`). It renders them: `loadLabViewport` (a lazy three.js chunk),
`createViewport` (WebGL, falling back to Canvas2D), `MiniViewport`, `renderThumbnail`. Depends on `core` and `genome`.

**`src/export/`** holds pure exporters and importers (no DOM, except `downloadFile`): genome JSON envelope, SVG,
GLB/glTF, STL and STL zip, CSV, the replay codec (`.imrp` files, `encodeReplay`/`decodeReplay`) and the experiment
snapshot codec. Every export carries the disclaimer texts. Depends on `core` only.

**`src/persist/`** is the IndexedDB layer over `idb` (section 8). It depends on `challenge` (validation), `genome`
and `core`, and sanitises every record read back or imported (`sanitize.ts`).

**`src/app/`** is the React 19 shell and lab UI. A hash router (`router.ts`) selects `#/lab`, `#/challenges`,
`#/workshop`, `#/editor`, `#/gallery`, `#/compare`, `#/docs` or `#/settings`. State lives in zustand stores in
`state/`. The UI reaches the engine only through the `LabServices` facade. `services/resolve.ts` loads
`services/realServices.ts` (the adapter that imports the `runtime`, `evolution`, `genome`, `challenge`, `persist`
and `viz` barrels) or, in DEV with `?mock`, `mockServices.ts`. The editor and workshop load lazily through
`screens/ExternalModule.tsx`.

**`src/editor/`** holds the Challenge Editor (`#/editor`) and the Invention Workshop (`#/workshop`). They share
`shared/` (canvas, undo history, services, and a handoff bridge to the lab). Depends on `app`, `challenge`,
`challenges`, `genome`, `export`, `persist` and `viz`.

**`src/pwa/`** registers the service worker in production builds (`registerServiceWorker`). Its build-time half,
`vite-plugin.ts` with `precache.ts`, emits `dist/sw.js`. It imports nothing from the rest of `src/`.

**Outside `src/`:** `tests/` (cross-cutting tests and `support/` helpers), `e2e/` (Playwright), `scripts/`
(`check-dist.mjs`, benches), `public/` (static files, including `public/schema/*.json`), `docs/`.

### Dependency diagram

Imports between `src/` modules, through barrels, non-test files only. `core` is imported by everything except `pwa`
and is omitted.

```
physics      ──► (core)              evolution ──► (core)           export ──► (core)
genome       ──► (core)              challenge ──► physics
challenges   ──► challenge (kit helpers)   viz ──► genome
persist      ──► challenge, genome
runtime      ──► physics, challenge, genome, evolution      (deps.real.ts)
app          ──► challenge, challenges, evolution, export, genome, persist, runtime, viz
editor       ──► app, challenge, challenges, export, genome, persist, viz
pwa          ──► (none)
```

Read as layers, bottom to top: `core` → `physics`, `genome`, `evolution`, `export` → `challenge` → `challenges` →
`runtime`, `viz`, `persist` → `app` → `editor`. Only the app adapter (`services/realServices.ts`) and `app/lab/algorithms.ts` import
`evolution` or `runtime` on the UI side, even though `LabServices` is meant to be the UI's only route to the engine.
Randomness must flow through `Rng`; a grep finds no `Math.random` in the engine directories, but no test enforces it.

---

## 3. Data contracts (`src/core/types/`)

The contracts are TypeScript interfaces. Validators in `src/challenge` and `src/genome` check untrusted JSON against
them. The published JSON Schema is generated from the same validation rules.

| File | Key types | Notes |
|---|---|---|
| `genome.ts` | `Genome`, `PartGene` (7 kinds: `beam`, `plate`, `wheel`, `gear`, `cam`, `weight`, `polygon`), `JointGene` (`revolute`, `prismatic`, `weld`, `spring`, `distance`), `MotorGene`, `SensorGene` (`contact`, `distance`, `jointAngle`, `tilt`, `speed`), `ControllerGene` (`constant`, `oscillator`, `neuron`, `threshold`, `sequence`), `Lineage`, `GENOME_LIMITS`, `GENOME_FORMAT_VERSION = 1` | Plain data: parts, joints, motors, sensors, controllers, gear couplings. Parts attach to challenge mounts through `BodyRef`. |
| `challenge.ts` | `ChallengeSpec`, `ObjectiveSpec`, `Expr`/`ExprNode`, `EventSpec`, `VariationSpec`, `BuildSpec`, `MountSpec`, `RegionSpec`, `ChallengePack`, `CHALLENGE_LIMITS`, `DISQUALIFIED_FITNESS = -1e6`, `CHALLENGE_FORMAT_VERSION = 1`, `CHALLENGE_CATEGORIES` | Format details in `docs/CHALLENGE_FORMAT.md`. |
| `sim.ts` | `WorldProbe`, `MachineMeasure`, `ObjectiveTracker`, `ScoreBreakdown`, `IntegrityFlag`, `SceneDescription`, `Frame`, `Replay`, `PhysicalSummary`, `EvalOptions`, `EvalResult`, `Simulation`, `BEHAVIOR_DIMS = 8` | `IntegrityFlag`: `nan`, `explosion`, `energy-gain`, `penetration`, `teleport`, `out-of-bounds`, `joint-violation`, `overspeed`, `invalid-genome`, `timeout`. |
| `evolution.ts` | `GenomeContext`, `GenomeOps`, `Evaluator`, `AlgorithmId`, `ALGORITHM_IDS`, `EvolutionConfig`, `Individual`, `GenerationStats`, `GenerationReport`, `EngineState`, `EvolutionEngine`, `DEFAULT_EVOLUTION_CONFIG` | `GenomeOps` is implemented by `src/genome`, `Evaluator` by the runtime. `EngineState` is the checkpoint payload. |
| `rng.ts` (`src/core`) | `Rng`, `RngState` | sfc32. Its state is serialisable, so seeded runs resume exactly. |

---

## 4. Evaluation pipeline

`genome → validate → physics build → simulation → ObjectiveTracker → fitness`, implemented by `evaluateGenome` in
`src/runtime/evaluate.ts`:

1. **Copy and validate.** The genome is cloned to plain data. `genomeOps.validate` runs against the nominal resolved
   challenge. An error-severity issue ends evaluation as an invalid result (`genome:<code>`, fitness
   `DISQUALIFIED_FITNESS`). Repair does not run here. The evolution engine calls `repair` when it creates a birth
   that fails validation (`safeRepair` in `engine.ts`).
2. **Per variation.** `EvalOptions.variation` is an index, or `'all'` for robust evaluation.
   - `resolveChallenge(spec, { seed, variationIndex, difficulty })` applies the difficulty patch and samples the
     variation. Index 0 is nominal.
   - `createSimulation(resolved, genome, { seed, variationIndex })` builds the Rapier world. A build failure is an
     invalid result (`runtime:build-failed`).
   - Integrity flags are checked before scoring. Any flag makes the result invalid (`integrity:<flag>`).
   - `createObjectiveTracker(resolved)` is stepped through `settleTime + duration` at the fixed timestep. The tracker
     consumes the `WorldProbe` each scored step. The generator form yields every few hundred steps, so callers can
     time-slice it.
3. **Score.** Objectives are normalised as `n_i = clamp((v_i − worst_i)/(best_i − worst_i), 0, 1)`, and
   `fitness = Σ w_i·n_i / Σ w_i − Σ p_j·max(0, e_j)`. A `disqualify` condition that is ever true yields
   `DISQUALIFIED_FITNESS`. Non-finite values become 0 and are counted.
4. **Aggregate.** With `'all'`, `fitness` is the mean over variations and `fitnessWorst` the minimum. A failed
   variation counts at the worst completed floor, `min(0, …)`.
5. **Result.** `EvalResult` carries the score breakdown, `PhysicalSummary`, the 8-dimensional `behavior` descriptor,
   step and time counts, and an optional `Replay` (single variation only). Replay buffers are transferred, not copied.

Evaluation is a pure function of (challenge, genome, seed, variation, difficulty).

---

## 5. Runtime

**Worker pool (`pool.ts`).** `WorkerPool` evaluates batches in parallel. Results are stored by input index, so runs
are deterministic regardless of worker count or completion order. Work goes out in small chunks (`maxChunk`, default 4)
so a slow candidate does not stall the batch. Pool size comes from the performance mode (`perf.ts`: `battery`,
`balanced`, `max`) and detected hardware. Workers spawn lazily; `warmUp()` compiles the WASM early.

**Protocol (`protocol.ts`).** Each worker caches a challenge spec by id, sent once per worker (`spec`). Evaluation
messages: main to worker `spec`, `forget-spec`, `eval`, `cancel`, `pause`, `resume`, `throttle`, `warmup`; worker to
main `ready`, `started`, `result`, `cancelled`, `fatal`. The live simulation has its own set (`load`, `play`, `pause`,
`step`, `speed`, `restart`, `seek`, `ack`, `dispose` / `loaded`, `frame`, `finished`, `error`). Both pool and live
workers run `sim.worker.ts`, created in `browser.ts` as `new Worker(new URL('./sim.worker.ts', import.meta.url),
{ type: 'module' })`. The transport is abstracted (`WorkerLike`), and `loopback.ts` runs the same protocol in-process
for Node tests.

**Cancellation.** An `AbortSignal` drops queued tasks and sends `cancel` for running ones. A worker that does not
acknowledge within `cancelGraceMs` (default 300 ms) is terminated and replaced. `ExperimentController` states are
`idle`, `running`, `paused`, `stopping`, `stopped` and `error`.

**Safety timeouts (not scoring).** The soft limit `taskTimeoutMs` (default 60 s, measured in the worker) reports
`timeout`. A hard watchdog terminates the worker `hardTimeoutGraceMs` later. A timed-out task is retried
`timeoutRetries` times on a doubled budget. If all attempts time out, the result is flagged as an infrastructure
failure (`isSafetyTimeout`), or the batch is rejected with `EvaluationTimeoutError` under `safetyTimeoutPolicy: 'fail'`.
A candidate's score never depends on wall time.

**Recycling and crashes.** A worker is replaced between tasks after `recycleAfterEvals` evaluations (default 400), when
its WASM memory exceeds `recycleWasmBytes` (default 256 MiB), after an idle period, or on `recycle()`. WASM memory never
shrinks, so replacement is the only way to release it. If a worker crashes, its running task is marked invalid, the
rest of its chunk is requeued, and the worker is respawned.

**Experiment controller and checkpoints (`controller.ts`).** The controller drives the engine's `init` and `step`,
streams per-candidate `candidate` events, and emits generation reports. Each new best is re-evaluated with
`variation: 'all'` and recording on, for a robustness check and a replay. That result never feeds back into the engine.
`EngineState` is checkpointed every N generations (default 10) or T seconds through an injected `CheckpointStore`.
`resume(checkpoint)`, `restore` and `fork()` use the same payload. A hidden tab throttles the backend and adds a delay
between generations.

**Main-thread fallback.** `MainThreadBackend` implements the same backend interface on the main thread. It is used when
module workers are unavailable, in Node, and by `runHeadless`. It time-slices work so the UI stays responsive.

**Live view and replay.** `LiveSimulation` (`live.ts`) drives the featured candidate in the live worker (play, pause,
step, speed 0.05–2×, restart, seek). `ReplayPlayer` plays a recorded `Replay` on the main thread without physics.

---

## 6. Evolution engine and algorithm shape

`createEngine` returns an `Engine` implementing `EvolutionEngine`: `init(seeds?)` evaluates the first population,
`step()` produces a generation, `inject(genomes)` queues genomes (for example a user-edited invention) for the next
generation, and `getState()` returns the checkpoint payload. Each generation runs in a transaction. Births are created
with `GenomeOps` (mutate, crossover, validate, repair, distance), sent to `Evaluator.evaluate` (order-preserving), and
then passed to the algorithm's survival step, which emits a `GenerationReport`.

**Plug-in shape.** There is no plug-in registry. Dispatch is an explicit `switch` on `config.algorithm` in `engine.ts`,
in two places: a breed method per algorithm (`breedGA`, `breedES`, `breedNovelty`, `breedMapElites`, `breedNSGA2`, with
`random` as the default branch) and a survival method per algorithm (`surviveGA`, `surviveES`, `surviveNovelty`,
`surviveMapElites`, `surviveNSGA2`). UI metadata (labels and the fields each algorithm uses) is declared in `config.ts`.
Adding an algorithm means an ID in `ALGORITHM_IDS` (`src/core`), a metadata entry, and the two methods in `engine.ts`.

| Algorithm | Engine behaviour |
|---|---|
| `ga` | Tournament selection, elitism, crossover at `crossoverRate`, adaptive mutation and immigrants, optional speciation and islands with migration. |
| `es` | (μ+λ) strategy with self-adaptive step sizes and the 1/5th success rule. |
| `novelty` | Behaviour novelty against an archive, with fitness mixed in by `noveltyWeight`. |
| `map-elites` | Archive over two behaviour dimensions (`mapElitesDims`) at `mapElitesResolution`. |
| `nsga2` | Non-dominated sorting and crowding distance over `paretoObjectives`. |
| `random` | Fresh random genomes each generation, best kept. |

`compareAlgorithms` runs several algorithms over several seeds and reports summaries, pairwise Mann–Whitney tests and
convergence curves. Methods and measured results are in `docs/EVOLUTION.md`.

---

## 7. Challenge format, expressions, and why imported data cannot execute code

**Format.** A challenge is one JSON document with `formatVersion: 1` and the fields listed in section 3. Its world,
reference scheme (`machine`, `robot`, part and joint references), events, variations, difficulty patches and scoring
are specified in `docs/CHALLENGE_FORMAT.md`. The seed challenges are mirrored in `docs/examples/`. A pack bundles
challenges and has its own schema.

**Validation.** `validateChallenge` (`src/challenge/validate.ts`) checks structure, identifiers (`ID_PATTERN`,
`RESERVED_IDS`), limits, every expression (structure, types, cost), target paths and event targets. It returns issues
with severities. `src/challenge/schema.test.ts` checks that the published schema files match the generator.
`tests/library/schema-all.test.ts` checks that every built-in challenge passes both validators.

**Expressions.** Scoring formulas (`success`, objectives, penalties, disqualify conditions, metrics) are trees of
`{ op, args?, … }` nodes. The vocabulary is closed (`OPS` in `src/challenge/expr/ops.ts`), and each operator declares its
arity, parameters and argument types. `typeCheckExpr` rejects ill-typed trees before compilation. `compileExpression`
turns a checked tree into a tree of closures, so evaluation involves no string dispatch and no allocation. A static cost
model (`expr/cost.ts`) bounds each expression's work. A challenge is rejected when the summed worst-case bound exceeds
`CHALLENGE_LIMITS.maxExprCost`.

**Why imported data cannot execute code.**
- Challenges, genomes, replays, snapshots and packs are JSON. They are parsed with `JSON.parse`, validated against the
  contracts, and then used as data. Nothing from a file reaches `eval`, `new Function` or an HTML sink.
- The expression language has no escape hatch. The only evaluable constructs are the named operators in `OPS`, and
  references must match fixed patterns (`REF_PATTERN`). Unknown operators are validation errors.
- Prototype-pollution keys are rejected (`FORBIDDEN_KEYS`), including inside difficulty merge patches. Size limits apply
  before parsing (`PACK_MAX_JSON_BYTES`, `MAX_GENOME_JSON_BYTES`, `REPLAY_LIMITS`, `SNAPSHOT_LIMITS`).
- Persisted and imported records are re-sanitised (`src/persist/sanitize.ts`).
- The build enforces the rest. The CSP in `index.html` sets `script-src 'self' 'wasm-unsafe-eval'` with no
  `unsafe-eval`. `scripts/check-dist.mjs` fails the build on `eval(` or `new Function(` in app chunks, on unlisted
  hosts, and on a missing or weakened CSP. `tests/adversarial/static-sinks.test.ts` scans the source for the same sinks.

The exploit classes, their tests and the fixed defects are in `docs/ADVERSARIAL_REPORT.md`.

---

## 8. Persistence

- **Storage.** IndexedDB via `idb`, database `invention-machine`, version 2 (`src/persist/backend.ts`).
- **Stores.** `experiments`, `checkpoints`, `inventions`, `challenges` (custom challenges and drafts), `packs`, and
  `settings` (keyed by `key`). Indexes cover challenge, parent, creation and update times.
- **Access.** `openLabDb` returns a `LabDb` with typed `Collection`s. It falls back to `createMemoryBackend` when IndexedDB
  is unavailable or fails to open. `LabDb.persistent` reports which backend is in use.
- **Import and export.** Snapshots (`src/export/snapshot.ts`) and replays (`.imrp`) are decoded with size limits and
  passed through `sanitizeLabSnapshot` and the `clean*` functions, which report rejections. The editor's services refuse
  built-in ids. `src/app/services/replayCache.ts` bounds replay memory with a byte budget.

---

## 9. PWA, build, CSP and deployment

- **Build.** Vite 8 with `base: './'`, so every asset URL is relative and the site works under a GitHub Pages project
  path. The Rapier WASM is embedded in the compat package, so no separate fetch is needed.
- **Lazy chunks.** The three.js viewport, the editor, the workshop and the real engine adapter are separate chunks.
  Because of that, a stale tab must reload after an update.
- **Service worker.** `src/pwa/vite-plugin.ts` runs in `closeBundle` and writes `dist/sw.js` with a precache manifest of
  `dist/` minus the exclusions in `precache.ts`. Registration happens only in production. A new version waits until the
  user applies it, and other open tabs are told to reload.
- **CSP.** `index.html` sets `default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self'`,
  `style-src 'self'`, `connect-src 'self' data: blob:`, `object-src 'none'`, `form-action 'none'`. `public/404.html`
  has its own strict policy.
- **Audit.** `npm run check:dist` checks relative URLs, third-party hosts (`ALLOWED_HOSTS`, all XML namespace
  identifiers), eval-like sinks, the precache, the CSP and a size budget.
- **Deployment.** `.github/workflows/deploy.yml` runs a gate, the reusable CI workflow, and `actions/deploy-pages`.
  `ci.yml` runs typecheck, unit tests, build, `check:dist`, Playwright Chromium and the e2e suite. The one-time setting
  Pages → Source: GitHub Actions is manual. Until it is set, the deploy job is skipped (`docs/DEPLOYMENT.md`).

---

## 10. Testing strategy

| Layer | Where | Covers |
|---|---|---|
| Unit | `src/**/*.test.ts(x)` | Validators, tracker, operators, engine, codecs, sanitisers, UI state. |
| Property and fuzz | `fast-check` tests, e.g. `src/challenge/fuzz.test.ts`, `security.test.ts` | Invariants over generated inputs: round trips, repair, validity after mutation. |
| Physics and runtime | `src/physics/*.test.ts`, `src/runtime/*.test.ts` | Energy and integrity monitor, joints, weld clusters, events, worker pool, controller. |
| Library | `src/challenges/**/reference*.test.ts`, `tests/support/challengeCategory.testkit.ts` | Reference genomes and per-category suites. |
| Library validators | `tests/library/schema-all.test.ts` | All built-in challenges pass `validateChallenge` and the Ajv-compiled published schema. Category and id checks. |
| Adversarial | `tests/adversarial/` | Physics exploit search, library loophole probes, hostile challenge and genome input, numerical edge cases, static sink scan. |
| Experiments | `tests/experiments/improvement.test.ts` | A small seeded GA-versus-random regression. Campaigns are documented in `docs/EVOLUTION.md`. |
| Infrastructure | `tests/infra/` | Dist audit, precache, geometry agreement across genome, export, viz and physics, WASM loading in Node. |
| End to end | `e2e/` (Playwright) | Real browser runs on `desktop-chromium` (1440×900) and `mobile-chromium` (Pixel 7 emulation): editor, workshop, lab, responsive layouts, CSP. |

Commands: `npm test` (vitest over `src/**` and `tests/**`), `npm run typecheck`, `npm run build`,
`npm run check:dist`, `npm run e2e`. Campaign numbers in the docs come from the commands listed in each document, not
from `npm test`. No test is weakened to pass, physics is not mocked in shipped code, and test doubles stay in
`testing/` folders or `tests/support/`.

---

## Further reading

| Document | Contents |
|---|---|
- [`SPEC.md`](SPEC.md): requirements and acceptance criteria.
- [`docs/CHALLENGE_FORMAT.md`](docs/CHALLENGE_FORMAT.md): challenge format, expression language, limits, security model.
- [`docs/EVOLUTION.md`](docs/EVOLUTION.md): the six algorithms, configuration reference, experiments A–E.
- [`docs/PHYSICS.md`](docs/PHYSICS.md): physical model, solver, components, integrity monitor, limitations.
- [`docs/FABRICATION.md`](docs/FABRICATION.md): what exported geometry represents and what it does not.
- [`docs/CHALLENGE_STATUS.md`](docs/CHALLENGE_STATUS.md): solvability of the built-in library.
- [`docs/ADVERSARIAL_REPORT.md`](docs/ADVERSARIAL_REPORT.md): exploit and hostile-input test report.
- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md): GitHub Pages setup and the deploy workflow.
- [`docs/ACCEPTANCE_AUDIT.md`](docs/ACCEPTANCE_AUDIT.md): independent audit of the acceptance criteria.
- [`BACKLOG.md`](BACKLOG.md), [`PROGRESS.md`](PROGRESS.md): task state and log.
