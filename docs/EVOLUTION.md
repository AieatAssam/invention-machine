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

### Setup, reproduction and honesty rules

All experiments run the production code path headless in Node
(`MainThreadBackend` → `evaluateGenome` → Rapier2D WASM; `compareAlgorithms`
from `src/evolution`) through a thin recording wrapper that logs every
evaluated genome (fitness, behaviour, structural signature, lineage operator).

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

### A. Evolution vs random search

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

### B. Algorithm comparison

Quality and diversity indicators (main study, 208 evaluations; behavioural
diversity = mean pairwise distance of 8-D behaviour descriptors among valid
genomes of a generation, averaged over generations; coverage = fraction of the
12 × 12 final-x × path-length grid touched by any valid evaluation of the run;
topology diversity = distinct structural signatures per generation ÷ batch size):

| challenge | algorithm | final best | success rate | behav. diversity | grid coverage | topology diversity | valid fraction |
|---|---|---|---|---|---|---|---|
| sprint | GA | 0.362 | 63 % | 0.436 | 6.9 % | 0.825 | 0.902 |
| sprint | ES | **0.697** | **100 %** | 0.415 | **11.5 %** | 0.598 | 0.950 |
| sprint | novelty | 0.481 | 60 % | **0.580** | 9.4 % | 0.885 | 0.893 |
| sprint | MAP-Elites | 0.460 | 60 % | 0.561 | 9.4 % | 0.858 | 0.871 |
| sprint | NSGA-II | 0.482 | 60 % | 0.535 | 8.2 % | 0.864 | 0.893 |
| sprint | random | 0.529 | 100 % | 0.555 | 9.8 % | 0.993 | 0.757 |
| crate-lift | GA | **0.239** | 0 % | 0.427 | 18.1 % | 0.812 | 0.843 |
| crate-lift | ES | 0.233 | 0 % | 0.355 | 16.8 % | 0.613 | **0.936** |
| crate-lift | novelty | **0.239** | 0 % | 0.577 | 16.9 % | 0.856 | 0.808 |
| crate-lift | MAP-Elites | 0.215 | 0 % | 0.584 | 22.1 % | 0.940 | 0.856 |
| crate-lift | NSGA-II | 0.238 | 0 % | 0.451 | 19.2 % | 0.837 | 0.823 |
| crate-lift | random | 0.232 | 0 % | **0.647** | **23.1 %** | 0.992 | 0.735 |
| gap-bridge | GA | 0.175 | 0 % | 0.387 | 8.3 % | 0.809 | 0.787 |
| gap-bridge | ES | 0.144 | 0 % | 0.278 | 9.0 % | 0.525 | **0.838** |
| gap-bridge | novelty | 0.174 | 0 % | 0.471 | 9.6 % | 0.863 | 0.745 |
| gap-bridge | MAP-Elites | 0.193 | 0 % | **0.520** | **10.3 %** | 0.848 | 0.761 |
| gap-bridge | NSGA-II | 0.167 | 0 % | 0.405 | 9.0 % | 0.737 | 0.772 |
| gap-bridge | random | **0.209** | 0 % | **0.520** | 8.3 % | 0.964 | 0.362 |

Discussion (no universal winner):

- **ES** is the best single-objective optimiser on *sprint* and the worst on
  *gap-bridge*. Plus-selection with μ = 4 exploits hard: lowest topology
  diversity (0.53–0.61) and lowest behavioural diversity on every challenge,
  highest valid fraction. That pays off where the generation-0 population
  already contains a viable design family (wheeled carts) and hurts on the
  deceptive gap-bridge landscape (three of five ES runs ended below 0.1).
- **GA** (with default speciation) behaves as a diversity-preserving searcher
  at this population size: fitness sharing divides by species size, so the
  best design's lineage gets little selection pressure; it is mid-pack
  everywhere and weakest on sprint. Ablation: switching speciation off raised
  the sprint mean from 0.362 to 0.432 (better on 5 of 8 paired seeds,
  not significant; still below random's 0.529) —
  [`ablation-ga-nospeciation.json`](experiments/ablation-ga-nospeciation.json).
- **Novelty search** and **MAP-Elites** keep the highest behavioural diversity
  among the evolutionary methods (0.47–0.58), as designed. MAP-Elites has the
  best mean among evolutionary methods on gap-bridge and the best coverage on
  crate-lift among them, but spends budget on poor cells and is last on
  crate-lift. With 208 evaluations its archive covers only 9–22 % of the grid,
  so these runs are far from the illumination regime the method targets.
- **NSGA-II** optimises the normalised objective vector rather than the
  weighted fitness, yet its weighted-fitness results are indistinguishable from
  the GA's.
- **Random search** has the highest behavioural diversity and coverage on two
  of three challenges and the best mean on gap-bridge, but the lowest valid
  fraction (0.36–0.76): evolved populations concentrate on buildable designs.
- No success (challenge solved) was achieved on crate-lift or gap-bridge by any
  method within 208 evaluations.

### C. Genuine topology evolution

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

### D. Reproducibility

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

### E. Robustness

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

### Throughput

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

`tests/experiments/improvement.test.ts` (vitest, real physics). **Since
2026-12-10** it runs *crate-lift* with the default GA configuration
(configuration B of §F: population 32, speciation off), 96 evaluations per run
(scored at ≤ 96), on **seeds 1–8** since crate-lift was redesigned (lifting eye,
crane-mast pivot, 200 N·m motors; see
[challenge-status/group-a.md](challenge-status/group-a.md)):

- (a) GA best-ever after the budget > generation-0 best for every seed.
- (b) **mean GA final best > mean random-search final best at equal
  evaluations — a real, passing assertion** (it was pinned as a known
  negative result with `it.fails` before; see history below). After the
  redesign, seeds and budget were chosen by a protocol fixed before the runs:
  budget 96 on seeds 1–8, all kept; fall back to budget 160 only if (b) failed
  (not needed). Result: GA 0.156 vs random 0.151, GA ahead on 4 of 8 seeds;
  seeds 1–4 alone would not pass (0.152 vs 0.157). The margin is thin at two
  generations past generation 0; the substantive evidence is that the GA
  solves the redesigned crate-lift in 20 generations on both lab seeds
  (generations 10 and 15) while 96 random genomes solve none. On the old
  crate-lift (until the redesign) it held on seeds 1–4 (GA 0.163 vs random
  0.135; 8-seed means 0.154 vs 0.140 in `tuned-crate-lift.runs.jsonl`).
  *Sprint* is deliberately not used for (b): at test-sized budgets it is a
  "jackpot" landscape on which random search wins on seeds 5–8 (§F), so a
  sprint assertion on seeds 1–4 would be seed luck.
- (c) champion topology differs from all its generation-0 ancestors in ≥ 1 seed.
- (d) a shorter rerun reproduces the full run's curve prefix bit-for-bit.
- GA and random start from the same generation 0 and use ≥ the same budget.

History (until 2026-12-10, old defaults, sprint, seeds 1–4, population 10, 60
evaluations): (b) did not hold at any affordable budget (GA 0.311 vs random
0.448 at 60 evaluations; GA 0.447 / ES 0.447 vs random 0.515 at 112) and was
pinned with `it.fails`.

### Defects and tuning recommendations found by the experiments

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

### F. After tuning (2026-12-10): evolution vs random search at interactive budgets

Everything above §F is the original study (old engine, populations 16–20,
budgets 208–500) and is kept as history. §F re-measures after fixing the
engine defects found there and re-tuning the GA.

**Diagnosis (sprint, population 32, 480 evaluations, 4 seeds, operator-level
logging with `RecordingEvaluator`).** Parent→child fitness correlation was
0.54–0.77, i.e. mutation is heritable — the GA was not failing for lack of
heritability. What it was doing wrong:

- *Crossover was destructive*: recombined children (crossover + mutation,
  25–66 per run) were **invalid in 9–34 %** of cases, beat their best parent in
  only **0–21 %** and lost more than half of the parent's fitness in
  **21–41 %**, whereas single-operator mutation children mostly improved in
  15–54 % and were invalid in 0–10 % (per operator, per run). With unrelated parents `crossover` grafts a random sub-assembly of
  one machine onto another, which mostly breaks a working mechanism.
- *Adaptive operator selection barely moved probability mass*: 24 arms with an
  optimistic prior q₀ = 0.5 and an EMA over 1–2 uses per arm per generation;
  crossover children also blamed the mutation arm applied after crossover.
- *Speciation weakened selection*: with speciation and fitness sharing the GA
  reached 0.785 (mean of 4 seeds) vs 0.852 without, random 0.768.
- *Random search wins by jackpots on sprint*: fitness saturates at 40 m
  (0.889 = distance term maxed, upright term 0); about one random genome in a
  few hundred is a wheeled cart that reaches it. A GA that commits early to a
  slower lineage (e.g. seed 1: a cam crawler, climbing steadily 0.43 → 0.83
  over 960 evaluations) can miss it, so on sprint the GA's advantage is the
  upper tail (getting *above* 0.889 by also staying upright).

**Changes** (engine, `src/evolution/engine.ts`; all part of
`adaptiveMutation`, see §1.3): decayed, shrunk operator credit; crossover
gate; mating restriction; adaptive random immigrants (2–40 %, ≈ 4–5 % in
practice); lineage keeps concrete operator labels; `compareAlgorithms` scores
at ≤ budget. Default values: `populationSize` 48 → 32, `speciation` true →
false (everything else unchanged). Measured effect of the gate: recombined
children fell from ≈ 26 % of births (crossoverRate 0.3) to 12–14 %, while
mutation-only children made up 82–84 % with 16–24 % improving on their parent
and 90–96 % valid (pooled over the tuned GA runs below).

**Protocol.** Equal evaluation budgets, best-so-far at ≤ budget (GA with 4
elites breeds 28 per generation, so it is scored on *fewer* evaluations than
random search: 956 vs 960, 620 vs 640); seeds 1–8; two-sided Mann–Whitney U,
Vargha–Delaney A12 vs random search; one comparison per configuration and
challenge (no multiple-comparison correction across the 8 GA-vs-random tests;
with Holm over all 8, crate-lift A and B and sort-mass A stay below 0.05).
Configuration B (pop 32, speciation off) was chosen before configuration A
(the old default values, on the fixed engine) was run as the comparison row.
Challenges: *sprint* (flat locomotion, 960 evaluations), the redesigned
*crate-lift* (handling, 640), *handling-sort-mass* (library: sort parcels by
mass, 640) and *loco-stairs* (library: terrain locomotion, 640). Random-search
rows were run at population 32; random search is unaffected by every engine
change (pure resampling).

| challenge (budget) | configuration | seeds | final best mean ± sd | median | wins vs random (same seed) | vs random: p (MWU) | A12 vs random |
|---|---|---|---|---|---|---|---|
| sprint (960) | GA A: pop 48, speciation on (the old default values) | 8 | 0.892 ± 0.109 | 0.898 | 6/8 | 0.040 | 0.81 |
| sprint (960) | GA B: pop 32, speciation off | 8 | 0.850 ± 0.164 | 0.871 | 5/8 | 0.431 | 0.63 |
| sprint (960) | random search | 8 | 0.833 ± 0.087 | 0.889 | — | — | — |
| crate-lift (640) | GA A: pop 48, speciation on (the old default values) | 8 | 0.282 ± 0.080 | 0.247 | 8/8 | 1.6e-4 | 1.00 |
| crate-lift (640) | GA B: pop 32, speciation off | 8 | 0.319 ± 0.244 | 0.239 | 8/8 | 0.002 | 0.94 |
| crate-lift (640) | random search | 8 | 0.179 ± 0.016 | 0.177 | — | — | — |
| handling-sort-mass (640) | GA A: pop 48, speciation on (the old default values) | 8 | 0.516 ± 0.059 | 0.518 | 7/8 | 0.007 | 0.89 |
| handling-sort-mass (640) | GA B: pop 32, speciation off | 8 | 0.477 ± 0.084 | 0.515 | 7/8 | 0.015 | 0.86 |
| handling-sort-mass (640) | random search | 8 | 0.323 ± 0.112 | 0.289 | — | — | — |
| loco-stairs (640) | GA A: pop 48, speciation on (the old default values) | 8 | 0.144 ± 0.178 | 0.066 | 7/8 | 0.105 | 0.75 |
| loco-stairs (640) | GA B: pop 32, speciation off | 8 | 0.265 ± 0.343 | 0.093 | 6/8 | 0.038 | 0.81 |
| loco-stairs (640) | random search | 8 | 0.066 ± 0.024 | 0.057 | — | — | — |

Regenerate: `npx tsx scripts/experiments/compare.ts --challenges <c> --algorithms ga,random --seeds 8 --pop 32 --budget <B> --out docs/experiments/tuned-<tag>.json --jobs 2`
(tags `sprint` 960, `crate-lift` 640, `sort-mass` = handling-sort-mass 640,
`stairs` = loco-stairs 640); configuration A: the same with `--algorithms ga
--pop 48 --config '{"populationSize":48,"speciation":true,"crossoverRate":0.3,"elitism":4}' --out docs/experiments/before-<tag>.json`;
table: `npx tsx scripts/experiments/tuning-table.ts`; per-run tables and
figures (`tables.md`, `fig-curve-tuned-*.svg`, `fig-final-tuned-*.svg`):
`npx tsx scripts/experiments/report.ts --extra long.json,ablation-ga-nospeciation.json,tuned-sprint.json,tuned-crate-lift.json,tuned-sort-mass.json,tuned-stairs.json`.

![crate-lift tuned](experiments/fig-curve-tuned-crate-lift-crate-lift.svg)
![sort-mass tuned](experiments/fig-curve-tuned-sort-mass-handling-sort-mass.svg)
![stairs tuned](experiments/fig-curve-tuned-stairs-loco-stairs.svg)
![sprint tuned](experiments/fig-curve-tuned-sprint-sprint.svg)

**Verdict.**

1. With the default configuration (B) the GA beats random search
   significantly on **crate-lift (8/8 seeds, p = 0.002, A12 0.94),
   handling-sort-mass (7/8, p = 0.015, A12 0.86) and loco-stairs (6/8, p = 0.038,
   A12 0.81)** at 640 evaluations — three challenges of different character.
2. **Sprint remains a near-tie for configuration B** (0.850 vs 0.833, p = 0.43,
   A12 0.63): the GA exceeds random search's 0.889 plateau in 4/8 seeds (0.90–1.0;
   random 0/8 above 0.893) but falls short of it in 3/8 runs where random search
   hits the jackpot. Configuration A (pop 48 + speciation) did significantly
   better on sprint (0.892, p = 0.040, A12 0.81) but not on loco-stairs (p = 0.105);
   A vs B differences are not significant on any challenge. The pre-registered
   default B was kept; A is a reasonable alternative for flat locomotion.
3. On loco-stairs the effect is driven by a few runs that discover a climbing
   gait (0.74, 0.89) — median gain is small (0.093 vs 0.057); on crate-lift one
   GA run (seed 7) found a real lift (0.91) while every other run of either
   method stays near the "push the crate" level (0.15–0.31).
4. **Attribution caveat.** The original negative result (§A) used populations
   16–20 and ≤ 500 evaluations on the old engine. We did not re-run the old
   engine at the new budgets, so part of the improvement over §A may come from
   the larger budget and population rather than from the engine fixes. The
   comparisons in this section are all on the fixed engine.
5. At test-sized budgets (≤ 200 evaluations) the advantage is small and
   seed-dependent: sprint, 8 seeds, 160 evaluations: GA 0.417 vs random 0.528
   (random better); crate-lift, 96: 0.154 vs 0.140 (GA better on 5/8).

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
