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
`perturbDimensions`, `perturbPose`, `perturbDensity`, `perturbMaterial`,
`perturbJoint` (anchors, limits, spring constants), `perturbMotor` (torque,
speed, mode), `perturbController`, `perturbSensor`, `perturbGearRatio`.

**Topology operators** (change the structure):
`addPart`, `addModule`, `removePart`, `splitBeam`, `addJoint`, `removeJoint`,
`changeJointKind`, `toggleMotor`, `rewireJoint`, `duplicateSubassembly`,
`mirror` (mirrored copy, optionally anti-phase), `addSensorController`,
`changeLayer`, `swapPartKind`.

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

- **Duplicate suppression.** A child structurally identical to a parent or to
  anything already in the population/batch is re-mutated with growing strength
  (×1.6 + 0.05, up to 4 attempts) and finally replaced by a random genome
  (`random:dedup`).
- **Adaptive mutation** (`adaptiveMutation`): the base strength is multiplied by
  0.92 after a generation with progress and by 1.06 otherwise (floor
  max(0.02, 0.2·initial)). It also enables **adaptive operator selection**:
  every named operator plus the composite `mutate` is an arm; arms are chosen by
  probability matching on an exponentially smoothed success rate
  (q ← 0.7q + 0.3·wins/uses, minimum probability min(0.05, 0.5/K)), where a win
  is a valid child fitter than its best parent.
- **Stagnation recovery**: after `stagnationLimit` generations without progress,
  25 % of the next generation are random immigrants and mutation strength is
  multiplied by 2.5 for 3 generations (hyper-mutation).
- **Injection**: user-edited genomes can be injected into the next generation.
- **Invalid candidates** (failed validation, integrity flag, disqualification)
  get fitness −10⁶ and are never elites or champions.

### 1.4 The algorithms

| id | algorithm | breeding | survival |
|---|---|---|---|
| `ga` | generational GA | tournament selection (size `tournamentSize`); crossover with probability `crossoverRate` (80 % of partners from the same species when speciating), then mutation | `elitism` elites (+ champions of species with ≥ 3 members, up to a third of the population) + offspring |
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

### 1.5 Configuration reference

From `CONFIG_FIELDS` (`src/evolution/config.ts`); defaults from
`DEFAULT_EVOLUTION_CONFIG`. `normalizeConfig` clamps every field into range.

| field | default | range | used by | meaning |
|---|---|---|---|---|
| `algorithm` | `ga` | ga, es, novelty, map-elites, nsga2, random | all | optimisation strategy |
| `seed` | 1 | 0 … 2³²−1 | all | random seed; same seed + config + challenge reproduces a run exactly |
| `populationSize` | 48 | 4 … 1000 | all | candidates per generation (λ for ES, batch size for MAP-Elites and random) |
| `elitism` | 4 | 0 … pop−1 | ga, es, novelty | GA/novelty: elites copied unchanged; ES: number of parents μ |
| `tournamentSize` | 3 | 1 … 64 | ga, novelty | contestants per tournament (selection pressure) |
| `crossoverRate` | 0.3 | 0 … 1 | ga, novelty, map-elites, nsga2 | probability an offspring is recombined (then mutated) |
| `mutationStrength` | 0.35 | 0.01 … 1 | evolving | base step size / topology-operator probability |
| `adaptiveMutation` | true | bool | evolving | adaptive strength, ES self-adaptation + 1/5th rule, adaptive operator selection |
| `speciation` | true | bool | ga | species, fitness sharing, young-species protection |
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

RESULTS_PLACEHOLDER
