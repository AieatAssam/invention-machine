# Evolutionary methods and experimental evidence

This document has two halves:

1. **The optimisation framework** — how inventions are represented, varied and
   selected, each of the six algorithms, and a configuration reference.
2. **Experiments A–E** — measured on the real stack (Rapier2D physics, real
   genome operators, real engine), with the exact commands that regenerate every
   number and figure. Nothing here comes from synthetic benchmarks; all values
   are read from result files committed under [`experiments/`](experiments/).

The physical model the fitness numbers come from, and its limits, is described in
[PHYSICS.md](PHYSICS.md).

---

## Part 1 — The optimisation framework

### 1.1 Representation

An invention is a JSON **genome** (`src/core/types/genome.ts`): a variable-size
graph of *parts* (beam, plate, wheel, gear, cam, weight, convex polygon), *joints*
(revolute, prismatic, weld, spring, distance) between parts or challenge mounts,
optional *motors* on revolute/prismatic joints, idealised *gear couplings*,
*sensors* and *controllers* (constant, oscillator, neuron, threshold, sequence).
Every genome is validated against global limits and the challenge's build rules,
and every operator returns a repaired, valid genome (`GenomeOps` in
`src/genome`). The number of parts, the joint graph (including closed kinematic
loops), the actuators and the control circuit are all **evolvable**: this is
topology evolution, not parameter tuning of a fixed design.

Random genomes (`randomGenome`) are assembled from primitives and from
parametric *modules* (wheel-axle, lever, crank, four-bar, crank-slider,
cam-follower, gear pair, spring strut, damper, counterweight arm, truss cell,
leg, sensor-controller), never from a catalogue of finished designs.

### 1.2 Variation operators

**Parameter operators** (change numbers, keep the structure):
`perturbDimensions` (resizing a wheel / gear in rolling contact changes its
partner by the opposite amount 70 % of the time, so the pair stays in contact
and only the ratio changes), `perturbPose`, `perturbDensity`, `perturbMaterial`,
`perturbJoint` (anchors, limits, spring constants), `perturbMotor` (torque,
speed, mode), `perturbController`, `perturbSensor`, `perturbGearRatio`, and the
two directed mass-reducing operators `slimPart` and `lightenPart` (below).

**Topology operators** (change the structure):
`addPart`, `addModule`, `removePart`, `splitBeam`, `addJoint`, `removeJoint`,
`changeJointKind`, `toggleMotor`, `rewireJoint`, `duplicateSubassembly`,
`mirror` (mirrored copy, optionally anti-phase), `addSensorController`,
`changeLayer`, `swapPartKind`, `removeRedundantPart` (below), and the mount
operators `attachToMount`, `bridgeMounts`, `detachMount`, `swapMount`
(src/genome/mountOps.ts).

**Mass reduction** (added 2026-12-10). The symmetric operators
(`perturbDimensions`, `perturbDensity`) are random walks and `removePart` picks
a part blindly and re-joins whatever falls off, so a working but overweight
structure had no directed way to shed mass (gap-bridge champions got *heavier*,
74–141 kg against a 30 kg target). Three operators only ever make the machine
lighter; each picks its part with probability ∝ part mass:

| operator | pool | what it does |
|---|---|---|
| `slimPart` | parameter | thins a beam (thickness) or a plate (mostly its smaller side) by a factor 0.4–0.97, or trims a beam / plate overhang beyond its outermost joint anchors (anchor world positions unchanged); shrinks counterweights and polygons; wheels, gears and cams (whose size is their function) get a lighter material instead |
| `lightenPart` | parameter | lowers one part's density by a factor 0.35–0.95 (never below the global minimum, 20 kg/m²) |
| `removeRedundantPart` | topology | removes a part whose loss leaves no fragment and keeps every pair of mount sites that one assembly connected (through joints, gear couplings or rolling contact) connected — a redundant diagonal, a duplicated brace, a dangling member; nothing is re-joined afterwards |

All three are ordinary arms of adaptive operator selection (§1.3), so they are
used as often as they produce fitter children. 30 operators in all (11
parameter, 19 topology incl. the 4 mount operators); `mutationOperators()`
lists them.

**Connectivity.** A genome must be one assembly, where every part anchored
(directly or through other parts) to any challenge mount — on the ground or
on a challenge object — counts as part of the one framed machine: the
challenge's mounts, and objects jointed to the world such as shafts, are the
frame it is built on. Until 2026-12-10 two challenge bodies counted as
separate, so two friction wheels welded to two different shaft hubs were
"disconnected" and repair welded them together (which disabled their contact
and locked both shafts).

`mutate(g, strength)` applies 1–3 operators; each picks the topology pool with
probability 0.1 + 0.45·strength, otherwise the parameter pool. Step sizes scale
with strength. Every result is repaired (clamping, reconnection, pruning).

**Crossover** (`crossover(a, b)`): when parents share ancestry (same part ids
and kinds) it blends parameters of shared components; when topologies differ it
grafts a connected subgraph of one parent onto the other at a compatible
attachment point. The engine always mutates after crossover.

**Genotypic distance** (`genomeDistance`): weighted-Jaccard distance of
component-kind histograms and counts plus parameter differences of shared
components (typically in [0, 2]). Used for speciation, duplicate suppression
and diversity statistics.

### 1.3 The shared engine

`createEngine(config, ops, ctx, evaluator)` (`src/evolution/engine.ts`) runs one
skeleton for every algorithm: **breed → batch-evaluate → survive → bookkeeping**.
All engine state is plain JSON, so checkpoints restore bit-exactly.

Mechanisms shared by the algorithms:

- **Lineage.** Every birth records its operator, e.g. `mutate:perturbPose`,
  `crossover+mutate:addPart+perturbMotor` (the composite arm keeps the concrete
  operators the genome module applied; until 2026-12-10 it was recorded as
  bare `mutate`), `immigrant`, `random:dedup`, `inject`, `migration`.
- **Duplicate suppression.** A child structurally identical to a parent or to
  anything already in the population/batch is re-mutated with growing strength
  (×1.6 + 0.05, up to 4 attempts) and finally replaced by a random genome
  (`random:dedup`).
- **Adaptive mutation** (`adaptiveMutation`): the base strength is multiplied by
  0.92 after a generation with progress and by 1.06 otherwise (floor
  max(0.02, 0.2·initial)). It also enables **adaptive variation**:
  - *Operator selection*: every named operator plus the composite `mutate` is an
    arm, chosen by probability matching (minimum probability min(0.05, 0.5/K))
    on q = (dw + p̄·2)/(du + 2), where du/dw are per-generation decayed (×0.8)
    counts of uses and wins and p̄ is the pooled rate — arms with little recent
    evidence sit at the average instead of an optimistic prior. A win is a valid
    child fitter than its parent (GA, ES, NSGA-II), or a child that survived
    into the population / elite grid (novelty search, MAP-Elites, whose
    selection is not fitness-driven). Children produced by crossover credit the
    crossover gate, not the mutation arm applied after it. *(Until 2026-12-10:
    q ← 0.7q + 0.3·wins/uses with q₀ = 0.5 and crossover children crediting the
    mutation arm.)*
  - *Crossover gate* (GA, ES, NSGA-II): the effective crossover probability is
    `crossoverRate` × clamp(q_crossover / q_mutation, 0.1, 1), using the same
    decayed success estimates — recombination is throttled while recombined
    children beat their parents less often than mutated ones.
  - *Mating restriction* (GA without speciation): the crossover partner is the
    genotypically closer of two tournament winners.
  - *Adaptive random immigrants* (GA): each offspring slot is a fresh random
    genome with probability clamp(0.1 · q_imm / q_bred, 0.02, 0.4), where the q
    are decayed rates at which immigrants vs. bred offspring entered the
    elite set (top max(2, `elitism`)) of the next generation.
- **Stagnation recovery**: after `stagnationLimit` generations without progress,
  25 % of the next generation are random immigrants and mutation strength is
  multiplied by 2.5 for 3 generations (hyper-mutation).
- **Injection**: user-edited genomes can be injected into the next generation.
- **Invalid candidates** (failed validation, integrity flag, disqualification)
  get fitness −10⁶ and are never elites or champions.

### 1.4 The algorithms

| id | algorithm | breeding | survival |
|---|---|---|---|
| `ga` | generational GA | tournament selection (size `tournamentSize`); crossover with probability `crossoverRate` × crossover gate (80 % of partners from the same species when speciating; otherwise, with adaptive variation, the genotypically closer of two tournament winners), then mutation; with adaptive variation an adaptive 2–40 % of offspring slots are fresh random genomes (`immigrant`) | `elitism` elites (+ champions of species with ≥ 3 members, up to a third of the population) + offspring |
| `es` | (μ+λ) evolution strategy | each of λ = `populationSize` offspring mutates a parent chosen uniformly from μ = `elitism` parents; per-individual σ mutated log-normally (self-adaptation), global factor by Rechenberg's 1/5th rule (×/÷ 1.22) | best μ of parents ∪ offspring |
| `novelty` | novelty search (blended) | tournament on the blended score, crossover + mutation | score = (1−w)·normalised fitness + w·normalised novelty; novelty = mean distance to the k nearest behaviours in population ∪ archive; adaptive archive-entry threshold, FIFO archive (cap 6·pop) |
| `map-elites` | MAP-Elites | parents uniform from the archive's elites (optionally recombined) | each offspring enters the cell of its 2-D behaviour descriptor if empty or fitter; grid `mapElitesResolution²` over `mapElitesDims` |
| `nsga2` | NSGA-II | crowded binary tournament, crossover + mutation | non-dominated sorting + crowding distance over the challenge's normalised objectives (or `paretoObjectives`); archive = first front |
| `random` | random search (control) | `populationSize` fresh random genomes | keep the best seen |

**Speciation** (GA): genomes are clustered by genotypic distance to species
representatives; selection uses *shared* fitness (min–max normalised fitness ÷
species size), species younger than 5 generations get a ×1.5 boost so new
topologies can mature before competing, and the species threshold is
auto-tuned to keep between 2 and max(3, √pop) species.

**Islands** (GA): `islands` sub-populations evolve separately; every
`migrationInterval` generations the best `migrationCount` of each island are
copied to the next island in a ring, replacing its worst.

**Behaviour descriptor** (novelty, MAP-Elites, diversity statistics): 8 values in
[0, 1] computed by the physics module — final x, final y, mean height, path
length, spin, ground-contact duty, energy per weight, mass fraction (see
[PHYSICS.md §4](PHYSICS.md#4-measurements-energy-accounting)).

**Robust evaluation**: with `variation: 'all'` each candidate is simulated under
all of the challenge's `variations.count` conditions (nominal + randomised
friction, gravity, masses, positions…) and its fitness is the mean
(`fitnessWorst` = minimum). It costs count× the simulation time.
Failed variations (since 2026-12-10, `aggregateResults` in
`src/runtime/evaluate.ts`): if the **nominal** variation (index 0) is invalid
or disqualified, the result is exactly that of the nominal run (invalid, or
disqualified at `DISQUALIFIED_FITNESS`) and the other variations are skipped.
Otherwise the result stays **valid**; a non-nominal variation rejected by the
integrity monitor or disqualified by the challenge scores the floor
min(0, worst fitness of the completed variations) — 0, the worst objective
score, unless penalties drove a completed variation lower — and never the
−10⁶ sentinel; it counts as not solved (success needs every variation), as 0
in the normalised objectives, and is left out of the mean measurements and
behaviour. Which variations failed and why is recorded in `score.metrics`
(`robust:variations`, `robust:failed`, `robust:failed:<index>:<reason>` = 1)
and their integrity flags in `integrity`. A wall-clock timeout in any variation
still invalidates the whole result (the evaluation is incomplete). Before this
change any flagged variation invalidated the candidate and a disqualified one
averaged the sentinel into the mean (≈ −2.5×10⁵ for 4 variations), so the
robust runs in [§ E](#e-robustness) effectively eliminated such candidates.

### 1.5 Configuration reference

From `CONFIG_FIELDS` (`src/evolution/config.ts`); defaults from
`DEFAULT_EVOLUTION_CONFIG`. `normalizeConfig` clamps every field into range.

| field | default | range | used by | meaning |
|---|---|---|---|---|
| `algorithm` | `ga` | ga, es, novelty, map-elites, nsga2, random | all | optimisation strategy |
| `seed` | 1 | 0 … 2³²−1 | all | random seed; same seed + config + challenge reproduces a run exactly |
| `populationSize` | 32 (48 until 2026-12-10) | 4 … 1000 | all | candidates per generation (λ for ES, batch size for MAP-Elites and random) |
| `elitism` | 4 | 0 … pop−1 | ga, es, novelty | GA/novelty: elites copied unchanged; ES: number of parents μ |
| `tournamentSize` | 3 | 1 … 64 | ga, novelty | contestants per tournament (selection pressure) |
| `crossoverRate` | 0.3 | 0 … 1 | ga, novelty, map-elites, nsga2 | probability an offspring is recombined (then mutated) |
| `mutationStrength` | 0.35 | 0.01 … 1 | evolving | base step size / topology-operator probability |
| `adaptiveMutation` | true | bool | evolving | adaptive strength, ES self-adaptation + 1/5th rule, adaptive operator selection, crossover gate, GA mating restriction and adaptive random immigrants |
| `speciation` | false (true until 2026-12-10) | bool | ga | species, fitness sharing, young-species protection (consider for long runs with pop ≳ 40) |
| `speciesThreshold` | 0.35 | 0.001 … 100 | ga | initial species distance threshold (auto-tuned) |
| `islands` | 1 | 1 … 16 | ga | number of sub-populations |
| `migrationInterval` | 8 | 1 … 1000 | ga | generations between ring migrations |
| `migrationCount` | 2 | 0 … 100 | ga | migrants per island per migration |
| `stagnationLimit` | 12 | 1 … 10000 | evolving | generations without progress before stagnation recovery |
| `noveltyK` | 10 | 1 … 100 | novelty | nearest neighbours for novelty |
| `noveltyWeight` | 0.5 | 0 … 1 | novelty | 0 = pure fitness, 1 = pure novelty |
| `mapElitesDims` | [0, 3] | two of 0 … 7 | map-elites | behaviour dimensions of the grid (default: final x × path length) |
| `mapElitesResolution` | 12 | 2 … 64 | map-elites | cells per axis |
| `paretoObjectives` | [] | objective ids | nsga2 | objectives optimised jointly (empty = all) |

"evolving" = every algorithm except `random`.

---

## Part 2 — Experiments

> **Status of Part 2 (updated 2026-12-11).** Until 2026-12-11 `scripts/experiments/lib.ts` built the genome context from the build and the mounts only. The product context (`genomeContextFor`, src/runtime/context.ts) also passes keep-out boxes and object poses, and these change which genomes the operators generate. The defect is fixed in `lib.ts`. Every number in §A, §A′, §C, §D, §E, Throughput and Defects, and the 2026-12-10 numbers in §F, was measured with the legacy context and is labelled as such. The product-path results are **§B** (six strategies, re-measured), **§F** (paired study) and the **Regression test** section. Where a legacy number and §F disagree, §F is correct.

### Setup, reproduction and honesty rules

Experiments run headless in Node (`MainThreadBackend` → Rapier2D WASM;
`compareAlgorithms` from `src/evolution`) through a thin recording wrapper that
logs every evaluated genome (fitness, behaviour, structural signature, lineage operator).

| file | what | regenerate with |
|---|---|---|
| `experiments/main.runs.jsonl`, `main.json` | A + B + C: six algorithms × three seed challenges | `npx tsx scripts/experiments/compare.ts --challenges sprint,crate-lift,gap-bridge --algorithms ga,es,novelty,map-elites,nsga2,random --seeds 5 --seeds-by ga=8,random=8 --generations 12 --pop 16 --out docs/experiments/main.json --jobs 2` |
| `experiments/long.runs.jsonl`, `long.json` | A′: GA / ES / random on *sprint* with a 2.4× larger budget | `npx tsx scripts/experiments/compare.ts --challenges sprint --algorithms ga,es,random --seeds 8 --generations 24 --pop 20 --out docs/experiments/long.json --jobs 2` |
| `experiments/ablation-ga-nospeciation.*` | GA without speciation (random rows copied from `main.runs.jsonl`: random search does not read the GA config, and runs are deterministic — §D) | `npx tsx scripts/experiments/compare.ts --challenges sprint --algorithms ga,random --seeds 8 --generations 12 --pop 16 --config '{"speciation":false}' --out docs/experiments/ablation-ga-nospeciation.json --jobs 2` |
| `experiments/robust.*`, `robustness.json` | E | see §E |
| `experiments/repro.json` | D | `npx tsx scripts/experiments/repro.ts` |
| `experiments/bench.json` | throughput | `npm run bench` |
| `experiments/tables.md`, `fig-*.svg`, `champion-*.svg` | all tables and figures | `npx tsx scripts/experiments/report.ts --extra long.json,ablation-ga-nospeciation.json` |

Protocol:

- **Equal evaluation budgets.** Budget = pop × (generations + 1) evaluations.
  Every run continues until it has used at least that many evaluations and is
  scored by its **best-ever fitness after ≤ budget evaluations** (GA/novelty
  breed fewer than `pop` new genomes per generation because elites are not
  re-evaluated; scoring at the budget makes the comparison exact).
- **Seeds.** Seeds 1…N; the evaluation seed is `hashString('eval:'+seed)` as in
  the app. For a given seed every algorithm starts from the **same generation-0
  population** (same RNG stream), so differences are due to the search, not luck
  at initialisation.
- All other settings are the `DEFAULT_EVOLUTION_CONFIG` of the time (elitism 4, tournament 3,
  crossover 0.3, mutation 0.35, adaptive mutation on, speciation on, novelty
  k = 10 / w = 0.5, MAP-Elites grid 12 × 12 over final-x × path-length).
- Statistics: two-sided Mann–Whitney U (exact when tie-free and n ≤ 40),
  Vargha–Delaney A12 effect size (probability that a run of the first
  algorithm ends better than a run of random search; 0.5 = no effect, ≥ 0.71 =
  "large"), Holm correction over the comparisons within a challenge.
- **Compute.** The machine is a shared 4-core VM; the experiments ran at load
  averages of 9–17 (other agents). This limited the design to small budgets
  (208 evaluations main study, 500 for A′), 8 seeds for GA and random and 5
  seeds for ES / novelty / MAP-Elites / NSGA-II in the main study. **With these
  sample sizes only large effects can reach significance; read the results as
  effect sizes with wide uncertainty.**

The three seed challenges have different character: *sprint* (locomotion,
fitness = forward progress of the whole machine, solved at 10 m), *crate-lift*
(handling: put a 40 kg crate on a raised deck and keep it there) and
*gap-bridge* (civil: a passive structure between four anchors that carries a
rolling wheel and a released block). The library challenges were still being
written while these experiments ran and were not used. *(These experiments
predate three later spec changes, 2026-12-10: sprint is now solved at 20 m,
crate-lift was redesigned with a lifting eye, a crane-mast pivot and 200 N·m
motors, and gap-bridge needs a ≤ 30 kg bridge; see
[challenge-status/group-a.md](challenge-status/group-a.md). The recorded runs
and numbers below are for the specs as they were.)*

### A. Evolution vs random search *(legacy generation context — not a product-path result)*

![sprint curves](experiments/fig-curve-sprint.svg)
![crate-lift curves](experiments/fig-curve-crate-lift.svg)
![gap-bridge curves](experiments/fig-curve-gap-bridge.svg)

Final best fitness after 208 evaluations (population 16); mean ± std over seeds,
A12 and Holm-adjusted p versus random search (full table with medians, ranges and
per-seed values: [`experiments/tables.md`](experiments/tables.md)):

| challenge | GA (8) | ES (5) | novelty (5) | MAP-Elites (5) | NSGA-II (5) | random (8) |
|---|---|---|---|---|---|---|
| sprint | 0.362 ± 0.260 (A12 0.25, p 0.47) | **0.697 ± 0.210** (A12 0.80, p 0.47) | 0.481 ± 0.279 (0.50, 1.0) | 0.460 ± 0.320 (0.38, 1.0) | 0.482 ± 0.284 (0.50, 1.0) | 0.529 ± 0.230 |
| crate-lift | **0.239 ± 0.019** (A12 0.77, p 0.41) | 0.233 ± 0.004 (0.80, 0.41) | 0.239 ± 0.010 (0.78, 0.41) | 0.215 ± 0.026 (0.50, 1.0) | 0.238 ± 0.009 (0.80, 0.41) | 0.232 ± 0.005 |
| gap-bridge | 0.175 ± 0.074 (A12 0.48, p 1.0) | 0.144 ± 0.085 (0.41, 1.0) | 0.174 ± 0.083 (0.46, 1.0) | 0.193 ± 0.069 (0.34, 1.0) | 0.167 ± 0.077 (0.26, 0.91) | **0.209 ± 0.054** |

![sprint final](experiments/fig-final-sprint.svg)
![crate-lift final](experiments/fig-final-crate-lift.svg)
![gap-bridge final](experiments/fig-final-gap-bridge.svg)

**Improvement over generation 0.** Every evolutionary algorithm improved on its
own generation-0 best in every run except one (GA on gap-bridge, seed 7: 7/8):
mean gains on sprint GA +0.108, ES +0.357; crate-lift GA +0.061; gap-bridge GA
+0.068 (table column "Δ vs gen 0"). This is real search progress, but it is not
by itself evidence that *evolution* helps: random search also improves on its
first batch simply by sampling more (sprint random +0.275).

**Longer budget (A′, sprint, 500 evaluations, population 20, 8 seeds each):**

![sprint long curves](experiments/fig-curve-long-sprint.svg)
![sprint long finals](experiments/fig-final-long-sprint.svg)

| algorithm | final best mean ± std | median | min–max | A12 vs random | p (Holm) |
|---|---|---|---|---|---|
| GA | 0.553 ± 0.317 | 0.417 | 0.165–0.998 | 0.33 | 0.54 |
| ES | **0.733 ± 0.248** | **0.813** | 0.352–0.959 | 0.63 | 0.54 |
| random | 0.677 ± 0.229 | 0.703 | 0.400–0.891 | — | — |

**Honest verdict for A:**

1. **No algorithm beats random search with statistical significance** on any of
   the three challenges at these budgets (all Holm-adjusted p ≥ 0.41; no
   pairwise difference among the six algorithms is significant either).
2. **The default GA does *not* beat random search on sprint** — it is worse on
   average at both budgets (A12 0.25 at 208 evaluations, 0.33 at 500). On
   gap-bridge random search has the highest mean of all six algorithms.
3. **(μ+λ)-ES is the most consistent winner on sprint** (A12 0.80 at 208 and
   0.63 at 500 evaluations; it beat random search on the same seed in 5/5 and
   6/8 paired runs), and on crate-lift GA, ES, novelty and NSGA-II all have
   large effect sizes (A12 0.77–0.80) that do not survive correction with n = 5–8.
4. **Evolution reaches designs random search never found**: in A′ random
   search's best over 8 × 500 samples is 0.891 (it hits the same ≈ 0.889
   ceiling — a motor-speed-limited wheeled cart, ≈ 35 m in 20 s — in 4 of 8
   seeds), while ES exceeded it in 3/8 runs (0.918, 0.924, 0.959) and GA in 1/8
   (0.998). The *upper tail* is where evolution adds value on sprint; the
   *mean* is dominated by whether a run starts near a wheeled design.

Why random search is so strong here (evidence, not speculation, where stated):
the random generator assembles machines from functional modules (wheel-axle,
crank, leg, …) with motors already attached, so the prior is good: on sprint 84 % of
generation-0 genomes are valid and 2.1 % already solve the challenge (≥ 10 m;
per-generation `successFrac` in `main.runs.jsonl`), and the best of 16 random
genomes ranges from 0.11 to 0.89 across seeds (column "gen-0 best"). The
fitness landscapes are also plateau-dominated (crate-lift: all 36 runs end
between 0.185 and 0.268 with no successes; gap-bridge: see the defect note in
§Defects, item 1). With budgets of a few hundred evaluations, sampling breadth beats
exploitation unless the operator is as conservative as ES.

### B. Algorithm comparison on the product path (2026-12-11)

Six algorithms (ga, es, novelty, map-elites, nsga2, random) on three challenges (crate-lift, handling-stack, energy-regenerative), seeds 1–5, equal budget of 320 evaluations, population 32, speciation off, scored by best-so-far at ≤ 320 evaluations. Runner: `tests/experiments/strategy-study.ts` (90 runs on 4 worker processes, 681 s wall). Raw per-run data: `tests/experiments/strategies.json`. Reproduce with `npx tsx tests/experiments/strategy-study.ts`.

Statistics are paired by seed against random search. The smallest possible two-sided exact p with 5 seeds is 0.0625, so no single challenge can reach p < 0.05 at this size. Significance is only possible for the pooled test over the 15 challenge × seed pairs per algorithm, and Holm is applied across the five algorithms.

**crate-lift** (random mean 0.455 ± 0.108)

| algorithm | mean ± sd | median | wins/losses/ties vs random | Wilcoxon p | sign p |
|---|---|---|---|---|---|
| ga | 0.637 ± 0.302 | 0.465 | 3/2/0 | 0.4375 | 1.0000 |
| es | 0.442 ± 0.159 | 0.451 | 2/3/0 | 0.8125 | 1.0000 |
| novelty | 0.357 ± 0.095 | 0.333 | 0/5/0 | 0.0625 | 0.0625 |
| map-elites | 0.460 ± 0.290 | 0.359 | 2/3/0 | 0.8125 | 1.0000 |
| nsga2 | 0.460 ± 0.283 | 0.394 | 2/3/0 | 1.0000 | 1.0000 |

**handling-stack** (random mean 0.543 ± 0.407)

| algorithm | mean ± sd | median | wins/losses/ties vs random | Wilcoxon p | sign p |
|---|---|---|---|---|---|
| ga | 0.395 ± 0.319 | 0.259 | 2/3/0 | 0.6250 | 1.0000 |
| es | 0.692 ± 0.317 | 0.665 | 3/2/0 | 0.6250 | 1.0000 |
| novelty | 0.269 ± 0.051 | 0.259 | 3/2/0 | 0.8125 | 1.0000 |
| map-elites | 0.238 ± 0.061 | 0.240 | 1/4/0 | 0.3125 | 0.3750 |
| nsga2 | 0.253 ± 0.010 | 0.259 | 3/2/0 | 0.8125 | 1.0000 |

**energy-regenerative** (random mean 0.213 ± 0.143)

| algorithm | mean ± sd | median | wins/losses/ties vs random | Wilcoxon p | sign p |
|---|---|---|---|---|---|
| ga | 0.398 ± 0.256 | 0.561 | 3/2/0 | 0.3125 | 1.0000 |
| es | 0.389 ± 0.346 | 0.153 | 3/2/0 | 0.6250 | 1.0000 |
| novelty | 0.392 ± 0.289 | 0.335 | 4/1/0 | 0.1875 | 0.3750 |
| map-elites | 0.397 ± 0.293 | 0.464 | 3/2/0 | 0.6250 | 1.0000 |
| nsga2 | 0.210 ± 0.200 | 0.118 | 2/3/0 | 0.8125 | 1.0000 |

**Pooled over the 15 pairs per algorithm** (Holm across the five algorithms)

| algorithm | wins/losses/ties | mean diff vs random | Wilcoxon p (Holm) | sign p (Holm) |
|---|---|---|---|---|
| ga | 8/7/0 | +0.073 | 0.600 (1.000) | 1.000 (1.000) |
| es | 8/7/0 | +0.104 | 0.489 (1.000) | 1.000 (1.000) |
| novelty | 7/8/0 | −0.064 | 0.489 (1.000) | 1.000 (1.000) |
| map-elites | 6/9/0 | −0.038 | 0.720 (1.000) | 0.607 (1.000) |
| nsga2 | 7/8/0 | −0.096 | 0.330 (1.000) | 1.000 (1.000) |

**Honest reading.**

1. **No algorithm is significantly better than random search at 320 evaluations with 5 seeds**, on any challenge or pooled (all Holm-adjusted p = 1.000). The study cannot detect differences of the size seen in §F with this sample.
2. **GA and ES have the higher means pooled** (+0.073 and +0.104) with 8 wins in 15 pairs each. Their per-challenge pattern differs: the GA leads on crate-lift and energy-regenerative and trails random on handling-stack, where random's mean is carried by two seeds that reach 0.98–1.00. ES leads on handling-stack (mean 0.692) and has a median slightly below random's on energy-regenerative (0.153 vs 0.177).
3. **novelty, MAP-Elites and NSGA-II do not beat random search** pooled. novelty lost on all five crate-lift seeds (exact Wilcoxon p = 0.0625, the smallest possible at n = 5, so not significant).
4. **Relation to §F.** At 640 evaluations with 10 seeds, the GA's crate-lift advantage over random search is significant after Holm correction (Wilcoxon, §F). At 320 evaluations with 5 seeds this table cannot show it. The two are consistent: the advantage is small at this budget and grows with it.
5. **Removed.** The earlier table of behavioural diversity, grid coverage, topology diversity and valid fraction (208 evaluations, legacy generation context) is no longer reproduced, because this runner does not record those statistics. The per-run diversity conclusions of the earlier study do not apply to the product path until they are re-measured.

### C. Genuine topology evolution *(legacy generation context — not a product-path result)*

**Structure changes during evolution** (mean over seeds of the evaluated genomes
of each generation; GA solid, random search dashed — random search resamples the
generation-0 distribution, so its curves are the null model):

![parts](experiments/fig-topo-parts.svg)
![loops](experiments/fig-topo-loops.svg)
![motors](experiments/fig-topo-motors.svg)

The size of evolved machines moves away from the generation-0 distribution in
challenge-specific directions: on crate-lift GA populations grow from ≈ 5.5 to
≈ 8–9 parts, on gap-bridge they shrink (beams 81 % → 53 % of parts; plates
9 % → 27 %, polygons 10 % → 20 %, distance links 1 % → 8 % of joints), on sprint
wheels (5.8 % → 9.6 %) and cams (5.3 % → 9.2 %) and motorised revolute joints
(27 % → 31 %) become more frequent (part/joint-kind shares, generation 0 vs final
generation, pooled over GA seeds: [`tables.md`](experiments/tables.md)).

**Operators.** 16 225 offspring of the five evolutionary algorithms
(generations ≥ 1, all challenges) were classified by the operator recorded in
`lineage.operator` (engine birth record) and by whether their structural
signature (multiset of part kinds, multiset of joint kinds with motor flag,
gear couplings, closed loops) differs from every parent:

| operator class | births | improved on best parent | improvement rate | topology actually changed |
|---|---|---|---|---|
| topology operator | 6 229 | 977 | 15.7 % | 79.0 % |
| parameter operator | 3 150 | 742 | 23.6 % | 2.0 % |
| composite `mutate` (1–3 mixed operators) | 3 108 | 550 | 17.7 % | 30.7 % |
| crossover + topology | 1 883 | 134 | 7.1 % | 92.2 % |
| crossover + parameter | 950 | 86 | 9.1 % | 71.2 % |
| crossover + composite | 905 | 52 | 5.7 % | 77.1 % |

![operators](experiments/fig-operators.svg)

Parameter operators improve their parent more often per application (23.6 % vs
15.7 %), but topology operators produced **more improvements in total (977 vs
742)** because adaptive operator selection keeps applying them, and topology
changes are a large share of every champion's ancestry: along the first-parent
lineages of the 84 evolutionary champions, **239 of 505 birth steps (47 %)
changed the structural signature**. The best individual topology operators are
`removePart` (28 % improvement rate — simplification is frequently useful),
`addSensorController` (20 %) and `toggleMotor` (19 %); `changeLayer` (4.5 %)
and `addPart` (9.6 %) are the least productive. Crossover is markedly less
productive than mutation alone (5.7–9.1 %), consistent with grafting subgraphs
between unrelated topologies.

**Champions are new topologies, not catalogue entries.** For each challenge
the generation-0 populations of *all* 36 runs together contain 96–119 distinct
signatures. Of the 24 GA champions, **22 have a signature that occurs in no
generation-0 genome of any run** on that challenge (sprint 7/8, crate-lift 8/8,
gap-bridge 7/8); 23/24 occur in no generation-0 genome of their own run and
differ from all of their own generation-0 ancestors (the exception, gap-bridge
seed 7, never improved on generation 0). Across seeds the GA champions are all different (8, 8 and 7
distinct signatures out of 8 seeds), i.e. evolution does not converge to a
fixed design. Over the five evolutionary algorithms, 80 of 84 champions differ
from every generation-0 topology of their own run. Every per-seed signature
and lineage is listed in [`tables.md`](experiments/tables.md).

Example champions (engineering drawings exported with `genomeToSvg`; JSON
genomes alongside). "Champion" = best valid genome evaluated in the run; it can
come from the last batch that crosses the budget, so its fitness can exceed the
run's at-budget score (e.g. sprint GA seed 5: 0.475 vs 0.356).

- *sprint*, GA seed 2, fitness 0.896 — a welded three-beam triangular frame on
  one motor-driven wheel, with **two cams welded to the frame added by
  evolution** (generation-0 ancestor: `P[beam3,wheel1] J[revolute*1,weld3]`;
  champion: `P[beam3,cam2,wheel1] J[revolute*1,weld5]`).
  [drawing](experiments/champion-sprint.svg) ·
  [genome](experiments/champion-sprint.genome.json)
- *crate-lift*, GA seed 1, fitness 0.268 — grew from 7 parts / 6 joints to 11
  parts / 10 joints with four motors (one prismatic, three revolute; ancestor
  `P[beam4,cam1,weight1,wheel1] J[prismatic1,revolute1,revolute*2,weld2]`). [drawing](experiments/champion-crate-lift.svg) ·
  [genome](experiments/champion-crate-lift.genome.json)
- *gap-bridge*, GA seed 2, fitness 0.231 — three beams welded to an anchor
  (`P[beam3] J[distance1,revolute3,weld2] L3`, ancestor `P[beam4] J[revolute4] L1`).
  Its score is the degenerate plateau described in §Defects, item 1.
  [drawing](experiments/champion-gap-bridge.svg) ·
  [genome](experiments/champion-gap-bridge.genome.json)

![sprint champion](experiments/champion-sprint.svg)

Limitation: module origin is not recorded in genomes (modules are expanded into
plain parts/joints at creation), so the share of structure that came from
`randomGenome`'s module builders vs `addModule` mutations vs primitives cannot
be reconstructed; only `addModule` births (653, 11.6 % improvement rate) are
identifiable.

### D. Reproducibility *(legacy generation context — not a product-path result)*

The determinism checks below do not depend on the context; the numbers are legacy.

`npx tsx scripts/experiments/repro.ts` → [`experiments/repro.json`](experiments/repro.json):

| check | result |
|---|---|
| sprint, GA, seed 11, pop 12, 84 evaluations — run twice in one process | identical curve; identical FNV hash over the float64 bits of all 84 fitness values and 8 behaviour values each (`f9bce7ab`) |
| the same run in a fresh child process (new Rapier WASM instance) | identical (`f9bce7ab`) |
| crate-lift, MAP-Elites, seed 5, pop 12, 60 evaluations — same three checks | identical (`cda795fe`) |
| control: seed + 1 | different hash (the check is not vacuous) |
| 24 random sprint genomes evaluated sequentially on one thread vs. split over 2 `worker_threads` (separate WASM instances) in reversed, interleaved order | 0 mismatches in the bit patterns of fitness, 8 behaviour values and energyUsed |

Further evidence inside the main study: for a given seed all six algorithms
report bit-identical generation-0 best fitness although they ran in different
shard processes. Test (d) of `tests/experiments/improvement.test.ts`
re-checks run-level determinism on every test run.

Platform limits (see also [PHYSICS.md §7](PHYSICS.md#7-determinism)): determinism
is guaranteed for one build in one JS/WASM runtime. All checks above ran on
Node 22.23 (V8), Linux x64. Cross-browser bit-equality was **not** tested;
JS `Math.sin/exp` used in controllers and drag are not required to be correctly
rounded and may differ in the last bit between engines, which chaotic
mechanisms amplify. Worker count does not matter because every evaluation
builds a fresh world and all randomness derives from (seed, genome order).

### E. Robustness *(legacy generation context — not a product-path result)*

Champions evolved on nominal conditions (main study, GA, 8 seeds) vs champions
evolved with robust evaluation (`variation: 'all'`: mean over the nominal world
and 3 randomised worlds per candidate; GA, seeds 1–5, same 208-evaluation budget,
i.e. 4× the simulation time). Every champion is re-evaluated on **15 held-out
conditions**: variation indices 1–3 under 5 evaluation seeds never used in
training. Sprint's variations are ground friction U(0.5, 1.1) and gravity
N(−9.81, 0.3). Disqualified conditions count as fitness 0.

```
npx tsx scripts/experiments/compare.ts --challenges sprint --algorithms ga --seeds 5 --generations 12 --pop 16 --robust --out docs/experiments/robust.json --jobs 2
npx tsx scripts/experiments/robustness.ts --nominal docs/experiments/main.runs.jsonl --robust docs/experiments/robust.runs.jsonl --challenges sprint --algorithm ga --heldout 5 --out docs/experiments/robustness.json
```

| training | n | nominal fitness | held-out mean ± std | held-out worst (mean) | generalisation gap (nominal − held-out) | disqualified held-out conditions |
|---|---|---|---|---|---|---|
| nominal | 8 | 0.379 | 0.367 ± 0.275 | 0.343 | 0.012 ± 0.027 | 0 / 120 |
| robust (`variation: 'all'`) | 5 | 0.512 | 0.498 ± 0.309 | 0.407 | 0.014 ± 0.031 | 2 / 75 |

![robustness](experiments/fig-robust-sprint.svg)

Findings: on sprint the generalisation gap is **small for both** (≈ 1–3 % of
fitness; largest single gap 0.077, nominal seed 8, whose held-out mean fell from
0.127 to 0.049). Robust training did **not** measurably reduce it (gap p = 0.94,
A12 = 0.48), and one robust-trained champion (seed 5) was disqualified in 2 of
its 15 held-out conditions although it was valid on all 4 training conditions —
three random training worlds per candidate are not enough to cover the
variation distribution. Robust-trained champions scored higher on held-out
conditions on average (0.498 vs 0.367, A12 = 0.65, p = 0.44, different seed
sets), which is within noise. Sprint's variations are mild; challenges with
stronger variation (cargo mass/position in crate-lift and gap-bridge) were not
tested for lack of compute, so the benefit of robust evaluation remains
**unproven** here.

### Throughput *(legacy generation context — not a product-path result)*

`npm run bench` → [`experiments/bench.json`](experiments/bench.json); one
thread, 16 seeded random genomes per challenge (mean 5.1 parts), full
evaluation (resolve + build + simulate + objectives), measured at load average
≈ 11.5 on a shared 4-core Xeon @ 2.1 GHz VM (absolute numbers on an idle
machine are higher; the physics module's own notes report ~25 k steps/s for its
6-part car when unloaded, this run measured 6 256 steps/s for that scene):

| challenge | timestep | simulated time | steps/s | evaluations/s | ms per evaluation |
|---|---|---|---|---|---|
| sprint | 1/60 s | 21 s | 15 278 | 16.0 | 62.6 |
| crate-lift | 1/60 s | 26 s | 10 835 | 9.1 | 109.9 |
| gap-bridge | 1/120 s | 21.5 s | 22 981 | 17.6 | 56.9 |

Evolved machines are larger than random ones (crate-lift GA populations reach
≈ 8–9 parts) and evaluate correspondingly slower; robust evaluation multiplies
the cost by `variations.count`. In the browser each worker runs its own Rapier
instance, so throughput scales with the worker count up to the core count.

### Regression test

Two test files in `tests/experiments/` run the real physics stack on the product path (`genomeContextFor`). Both use seeded runs only. `paired-regression.test.ts` gave identical per-seed numbers on three repeated runs; `improvement.test.ts` was run once at its final budget.

**`improvement.test.ts`** (6 tests, about 6 minutes). crate-lift, GA with the default configuration (population 32, speciation off), seeds 1–8, equal budget 320 evaluations, scored by best-so-far at ≤ 320. Assertions:

- (a) GA best-ever after the budget exceeds its generation-0 best for every seed.
- both arms share the generation-0 best and use at least the same budget.
- (b) mean GA final best exceeds mean random-search final best. Measured: GA 0.6151 vs random 0.4385 (+0.177). GA per seed 0.985, 0.465, 0.945, 0.414, 0.375, 0.763, 0.492, 0.482.
- (c) the champion's topology differs from all of its generation-0 ancestors in at least one seed.
- (d) a shorter rerun reproduces the curve prefix bit for bit.
- (e) GA gain over generation 0 is at least 0.05 on every seed and 0.15 on average. Measured: minimum +0.118, mean +0.377.

*History of the budget.* The test ran 96 evaluations until 2026-12-11. On that budget the earlier numbers (GA 0.156 vs random 0.151) came from the legacy context. On the product path 96 evaluations give GA 0.2901 vs random 0.2993 (GA ahead on 2 of 8 seeds), so (b) failed, and seed 2 showed no GA gain over generation 0, so (a) failed. The budget was moved to 320 after reading the stored product-path curves (prefix at each budget: 128 +0.016, 160 +0.024, 192 +0.027, 224 +0.091, 256 +0.091, 320 +0.177). Assertions (a)–(d) keep their original form; (e) is new. The new run passes all six tests.

**`paired-regression.test.ts`** (6 tests, about 47 s, 4 child processes via `paired-cell-worker.ts`). energy-regenerative, 160 evaluations, seeds 1–10. Measured per seed (GA / random / generation 0): 1: 0.326 / 0.189 / 0.086; 2: 0.115 / 0.108 / 0.087; 3: 0.113 / 0.177 / 0.086; 4: 0.115 / 0.115 / 0.085; 5: 0.114 / 0.112 / 0.085; 6: 0.171 / 0.115 / 0.087; 7: 0.104 / 0.106 / 0.084; 8: 0.463 / 0.131 / 0.131; 9: 0.280 / 0.115 / 0.086; 10: 0.411 / 0.117 / 0.117. GA wins 8 of 10; mean paired difference +0.093 (bootstrap CI +0.015 to +0.175). Assertions: GA wins on at least 7 seeds; mean difference at least +0.04; GA gain over generation 0 at least 0.01 on every seed and 0.05 on average. The challenge and seeds were chosen after the 640-evaluation study, so this is a regression guard, not independent evidence.

The product-path evidence is §F (10 seeds, 640 evaluations, five challenges, corrected p-values) and §B (six strategies, 5 seeds, 320 evaluations).

### Defects and tuning recommendations found by the experiments *(legacy generation context — not a product-path result)*

The items cite legacy-context numbers; re-check any item before acting on it.

Each item has evidence in the committed result files; none was fixed here (the
experiments own no product code).

1. **gap-bridge has a degenerate plateau (challenge design).** The `stiffness`
   objective uses `minOver(if(roller in span, roller y, 0.35))`, i.e. it is
   *maximal* when the roller never reaches the span, and `economy` rewards low
   mass. A structure that simply blocks the roller (e.g. a single 5 kg plate,
   GA seed 5 champion) scores (1·1 + 0.5·1)/6.5 = **0.2308** with zero crossing.
   11 of the 36 main-study runs on gap-bridge end at exactly 0.2308 and only 2
   exceed it; random search finds it easily, which is why random search "wins"
   there. Suggested fix (src/challenges/seed/bridge.ts): use the worst value
   (e.g. −1) when the roller never enters the span, or multiply the stiffness
   and economy terms by crossing progress.
2. **crate-lift has a flat "do nothing" baseline.** A machine that leaves the
   crate where it starts scores ≈ 0.230 from the `proximity` term alone
   (crate 1.24 m from the deck → normalised 0.69 × weight 2 / 6); 18 of 36 runs
   end between 0.229 and 0.231 and no run of any algorithm achieved success. A
   shaped intermediate objective (e.g. crate height or horizontal progress
   toward the deck while lifted) would give search a gradient.
3. **Lineage loses operator names for the composite mutation arm
   (src/evolution engine).** When adaptive operator selection picks the
   `mutate` arm, the engine stamps `lineage.operator = 'mutate'`, overwriting
   the genome module's informative `mutate:addPart+perturbPose`; 4 013 of
   16 225 evolutionary births (25 %) are therefore unattributable to concrete
   operators. Suggest keeping the genome's own operator string.
4. **`loopCount` counts redundant parallel joints as kinematic loops
   (src/genome).** `addJoint` can join two parts that are already joined; the
   gap-bridge champion above has a revolute, a second revolute, a weld and a
   distance link between the same two beams, reported as 3 "closed loops". The
   loop statistic (and the complexity measure that uses it) is inflated, and
   redundant constraints waste solver effort. Suggest deduplicating parallel
   joints in repair or counting loops on the simple graph.
5. **GA defaults are diversity-heavy for small budgets.** With pop 16–20 the
   default GA (speciation + fitness sharing + young-species boost) is the
   weakest evolutionary method on sprint and does not beat random search;
   disabling speciation raised its sprint mean from 0.362 to 0.432 (not
   significant, n = 8). ES with μ = 4 was the most reliable optimiser on sprint.
   Recommendation: for short in-browser runs default to ES or to GA without
   speciation, and enable speciation for long runs; re-test with a larger
   budget before changing defaults.
6. **`compareAlgorithms` scores runs at their last generation**, which can
   overshoot `evaluationBudget` by up to one batch (GA runs used 209–217
   evaluations for a 208 budget). The experiments therefore score by
   best-so-far at ≤ budget (`bestAt` in scripts/experiments/lib.ts); the
   harness should do the same.
7. **Topology operators with low yield**: `changeLayer` (4.5 % improvement
   rate) and `addPart` (9.6 %) are the least productive; crossover between
   unrelated topologies (5.7–9.1 %) is less productive than plain mutation.
   Adaptive operator selection already down-weights them; a lower default
   crossover rate for small populations is worth testing.

**Status 2026-12-10.** Items 3, 4 and 6 are fixed (lineage keeps the genome
module's operator label; `loopCount` counts loops on the simple body graph and
`addJoint` / `rewireJoint` no longer create parallel joints; `compareAlgorithms`
scores best-so-far at ≤ `evaluationBudget`). Items 5 and 7 were addressed by the
tuning in §F. Items 1 and 2 were fixed in the challenge specs by their owner
(crate-lift now scores 0 for doing nothing; gap-bridge was redesigned); the
tables above still show the old specs.

### F. Evolution vs random search on the product path (2026-12-11, replaces the 2026-12-10 §F)

**Status of the earlier §F.** The 2026-12-10 §F numbers (sprint, crate-lift, handling-sort-mass, loco-stairs at 640–960 evaluations) and the 96-evaluation numbers in `tests/experiments/improvement.test.ts` were produced by `scripts/experiments/lib.ts`. That runner built the genome context from the build and the mounts only. The product path (`runHeadless` → `genomeContextFor`) also passes the keep-out boxes and the object poses, and those change what the genome operators generate. The effect is large: for handling-stack, seed 1, the lab (`scripts/challenge-lab.ts`, re-run on 2026-12-11) gives generation-0 best 0.1741, while the old runner gave 0.0381. The old §F tables are therefore **superseded and must not be cited as product evidence**. Their raw files (`docs/experiments/tuned-*.json`) were not regenerated. On 2026-12-11 `scripts/experiments/lib.ts` was switched to `genomeContextFor`, so every script that uses it now measures the product path; the old raw files stay as the legacy record. The earlier raw data of this study are kept as `tests/experiments/paired-study.legacy-context.{json,runs.jsonl}`.

**Design (product path).** `tests/experiments/paired-study.ts` (`runPairedCell`) runs each cell with the same evaluator as `runHeadless` (`MainThreadBackend.bind`, seed `defaultEvalSeed`, variation 0), the same nominal context (`genomeContextFor`), and the same engine defaults (`normalizeConfig`, population 32, speciation off). Five challenges with a gradient: crate-lift (seed, handling), handling-stack and handling-retrieve-alcove (handling), loco-rough (locomotion), energy-regenerative (energy). Seeds 1–10, all kept. Equal budget: 640 evaluations, scored by best-so-far at ≤ 640 (GA with 4 elites may use up to one extra batch before the cut; the score excludes it). Per challenge: wins, losses and ties over the paired seeds, an exact two-sided sign test, an exact two-sided Wilcoxon signed-rank test, and a seeded bootstrap 95 % CI of the mean paired difference. Holm's correction over the five challenges. Pooled over all 50 pairs, with an exact sign test, descriptive only (pairs from different challenges are not independent).

Reproduce: `npx tsx tests/experiments/paired-study.ts --challenges crate-lift,loco-rough` (and the other shards listed in the file header), then `npx tsx tests/experiments/paired-study.ts --analyze-only`. Output: `tests/experiments/paired-study.json` (every per-seed number) and the raw log `tests/experiments/paired-study.runs.jsonl`. The 100 runs took about 40 minutes on three parallel shards.

| challenge (640) | GA mean ± sd | GA median | random mean ± sd | random median | mean GA − random [95 % CI] | wins/losses/ties | Wilcoxon p | Wilcoxon p (Holm) | sign p | sign p (Holm) | A12 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| crate-lift | 0.864 ± 0.216 | 0.961 | 0.576 ± 0.149 | 0.578 | +0.288 [+0.162, +0.405] | 9/1/0 | 0.0059 | **0.029** | 0.0215 | 0.107 | 0.90 |
| handling-stack | 0.688 ± 0.326 | 0.720 | 0.589 ± 0.369 | 0.461 | +0.098 [−0.236, +0.404] | 6/4/0 | 0.492 | 0.750 | 0.754 | 1.000 | 0.60 |
| handling-retrieve-alcove | 0.802 ± 0.246 | 0.926 | 0.644 ± 0.257 | 0.540 | +0.159 [−0.101, +0.404] | 7/3/0 | 0.375 | 0.750 | 0.344 | 1.000 | 0.70 |
| loco-rough | 0.477 ± 0.204 | 0.461 | 0.374 ± 0.118 | 0.387 | +0.103 [−0.001, +0.241] | 6/4/0 | 0.160 | 0.523 | 0.754 | 1.000 | 0.60 |
| energy-regenerative | 0.546 ± 0.310 | 0.632 | 0.278 ± 0.154 | 0.272 | +0.268 [+0.010, +0.517] | 7/3/0 | 0.131 | 0.523 | 0.344 | 1.000 | 0.70 |

Pooled over the 50 pairs (descriptive): GA wins 35, loses 15, ties 0; exact sign test p = 0.0066; mean difference +0.183.

**Verdict.**

1. **The GA has the higher mean on all five challenges.** The only result that survives correction is **crate-lift**: 9 of 10 seeds, Wilcoxon p = 0.0059 raw and 0.029 after Holm. The sign test on the same pairs is weaker (p = 0.022 raw, 0.107 after Holm), so the crate-lift result is significant under the rank test and not under the sign test.
2. **handling-stack, handling-retrieve-alcove, loco-rough and energy-regenerative: the GA is ahead in the mean, but none is significant after correction** (Holm-adjusted Wilcoxon p ≥ 0.52). Their wins are 6–7 of 10 seeds, and the bootstrap intervals include zero for three of them.
3. **Where random search matches or beats the GA (per seed, GA vs random best):** crate-lift seed 9 (0.501 vs 0.545). handling-stack seeds 3, 5, 8 (0.729 vs 1.000, 0.259 vs 0.997, 0.259 vs 0.976) and seed 7 (0.242 vs 0.259). handling-retrieve-alcove seeds 2, 7, 9 (0.365 vs 0.667, 0.695 vs 1.000, 0.420 vs 0.999). loco-rough seeds 1, 2, 6, 8. energy-regenerative seeds 2, 3, 7 (0.171 vs 0.461, 0.126 vs 0.402, 0.134 vs 0.387). On handling-stack and handling-retrieve-alcove random search reaches a near-maximal best (0.97–1.00) on several seeds where the GA does not within 640 evaluations, which is why the GA's advantage there is in the middle of the distribution and not at the top.
4. Both methods improve on their generation-0 best: the GA on 10 of 10 seeds in all five challenges; random search on 9 or 10 seeds per challenge.

**The earlier thin-margin test in context.** `tests/experiments/improvement.test.ts` asserted (b) at 96 evaluations on crate-lift (0.156 vs 0.151), a number from the legacy context. On the product path the 96-evaluation claim does not hold: GA 0.2901 vs random 0.2993 on seeds 1–8 (GA ahead on 2 of 8), so the assertion failed. The test now runs 320 evaluations, where the product path gives GA 0.6151 vs random 0.4385 (+0.177 on seeds 1–8; the stored curves of the same seeds give +0.091 at 256 evaluations and +0.177 at 320). The durable claim is the 640-evaluation result above, which is significant after correction for crate-lift only.

**Regression test (product path, affordable in CI).** `tests/experiments/paired-regression.test.ts` runs energy-regenerative, 160 evaluations, seeds 1–10, GA vs random search, on 4 child processes (`tests/experiments/paired-cell-worker.ts`). It takes about 47 s and passes in every run. Three verbose runs gave identical per-seed values. Measured per seed (GA / random / generation 0): 1: 0.326 / 0.189 / 0.086; 2: 0.115 / 0.108 / 0.087; 3: 0.113 / 0.177 / 0.086; 4: 0.115 / 0.115 / 0.085; 5: 0.114 / 0.112 / 0.085; 6: 0.171 / 0.115 / 0.087; 7: 0.104 / 0.106 / 0.084; 8: 0.463 / 0.131 / 0.131; 9: 0.280 / 0.115 / 0.086; 10: 0.411 / 0.117 / 0.117. GA wins 8 of 10; mean paired difference +0.093 (bootstrap CI +0.015 to +0.175). Assertions: GA wins ≥ 7 of 10 seeds; mean paired difference ≥ +0.04; GA improves on its generation-0 best by ≥ 0.01 on every seed and by ≥ 0.05 on average. The margins are about half of the measured values or the lower end of the observed range. The challenge and the seeds were chosen after looking at the 640-evaluation study, so this is a regression guard on the measured behaviour, not independent evidence.

### Claims these experiments do NOT support

- *(Original study, superseded for 640–960 evaluations by §F.)* That evolution
  beats random search *significantly* on any seed challenge at ≤ 500
  evaluations. Effect sizes favour ES on sprint and four of five
  evolutionary methods on crate-lift, but none survives correction; the default
  GA is worse than random search on sprint and all methods are worse than random
  search on gap-bridge (because of defect 1).
- Any ranking of the six algorithms: no pairwise difference is significant.
- Results for long runs (thousands of evaluations), larger populations,
  islands, or the library challenges — none were run.
- Cross-browser reproducibility (only Node 22 / V8 on Linux x64 was tested).
