# Challenge solvability status: group A

Categories: locomotion, handling, civil, transmission, plus the three seed challenges. Campaign of 2026-12-10, run
after the engine retune (pop 32, crossover gate, immigrants), mount- and scenery-aware genome generation and the
physics fixes (geometric-mean friction, rigid distance links, preload energy, power caps).

**Method.** Every run uses the GA at its defaults (pop 32, `DEFAULT_EVOLUTION_CONFIG`), evaluation seed 1, nominal
variation. The harness is the same as `scripts/challenge-lab.ts` (`runHeadless` + the real runtime deps); it also logs
valid / success fractions and the champion. The VM was shared with other agents (load average 9-15 on 4 cores), so
ms/eval is about 2-3x the unloaded figure. Columns:

- **gen0 → final**: best-ever fitness after generation 0 and after the last generation; **evals** = evaluations used
  (20 gens = 592, 12 gens = 368, 10 gens = 312).
- **class**: SOLVED (success met by evolution), CLIMBING (final ≥ 2x gen 0, or > 0.5), FLAT (no gradient), BROKEN
  (solved / maxed at generation 0, or invalid). The empty machine (`--empty`) is invalid (fitness −10⁶) for every
  challenge in this group, so none is solved by doing nothing.
- **ref**: a hand-built reference genome kept in a test (`references.test.ts` in the category directory) that proves
  the brief is solvable under the real physics stack.
- Part 1: only seed 1 was run, except gap-bridge (seed 2, 50 gens): time ran out with the machine shared. Locomotion
  and part of handling got quick 8-12 generation runs only; two handling challenges were not run (time).
- **Part 2** (later on 2026-12-10, section "Part 2" below): genome connectivity fix, three mass-reducing mutation
  operators, crate-lift redesign, sprint success threshold. Every part-2 number is from 2 seeds (lab seeds 1 and 2)
  with the final code, via a `runHeadless` harness equivalent to `scripts/challenge-lab.ts` that also logs per
  generation best-ever fitness, success fraction and champion mass. Cells marked "part 2" in the table come from
  these runs.

## Results

| id | class | gen0 → final (evals) | success (gen) | valid gen0 | ms/eval | ref | notes / changes |
|---|---|---|---|---|---|---|---|
| **seed** | | | | | | | |
| sprint | SOLVED | 20 m: s1 0.340 → 0.892, s2 0.114 → 0.913 (592) | yes (6 / 4) | 94-97% | 216 | – | **Changed (part 2):** success now needs 20 m (was 10 m, which nearly any driven wheel met: the UI showed "Solved" at fitness 0.43 ≈ 16 m). Generation 0 has no 20 m machine on either seed; champions run ≈ 40 m. Before: 0.185 → 0.704, success gen 4 at 10 m |
| crate-lift | SOLVED (was CLIMBING weak; ref) | s1 0.242 → 0.988, s2 0.291 → 0.995 (592) | yes (10 / 15) | 94-100% | 480-500 | yes | **Redesigned (part 2)**, see below: lifting eye on the crate, crane-mast pivot, 200 N·m motors. Before: 0.138 → 0.203, never solved |
| gap-bridge | SOLVED (part 2, 50 gens; ref) | 50 gens (1432): s1 0.881 → 0.983 (127.8 → 27.4 kg), s2 0.521 → 0.984 (133.7 → 25.2 kg) | yes (38 / 24) | 88-91% | 390-540 | yes | **Part 2:** solved on both seeds after the mass-reducing operators were added (see below). Part 1: before: 0.943 → 0.984, success at gen 0 | Mount-aware generation builds a 40-45 kg pinned truss between the deck anchors at gen 0 that already carries both loads. **Changed:** success now also needs a ≤ 30 kg bridge, and the economy term is normalised over 80 → 20 kg with weight 1 (with 150 → 15 kg and weight 0.5, cutting 44 → 30 kg was worth < 0.01 fitness). With the 30 kg target and the old economy term: 0.943 → 0.984, no success in 20 gens. Rerun with the new economy term: seed 1, 20 gens 0.881 → 0.896 (champion 74 kg); seed 2, 50 gens (1432 evals) 0.521 → 0.885 (champion 141 kg). Neither succeeds: evolution keeps adding members rather than cutting them, so the 30 kg target is reference-proven only. Ref: 26 kg king-post truss 0.964 (success, every variation); the same truss at 39 kg scores 0.93 but fails |
| **transmission** | | | | | | | |
| trans-crank-lift | SOLVED | 0.074 → 0.938 (592) | yes (10) | 100% | 269 | yes | **Changed:** added an overhead beam pivot (0.45, 1.5) and raised the envelope top 1.7 → 2.0 m. Before: 0.002 → 0.805, no success. A direct crank → platform rod jams (the platform pin is 0.75 m to the side of the shaft), and the low frame pivot cannot raise the platform 0.6 m. Ref: crank + coupler + walking beam, 3 strokes, 0.73. The evolved champion turns the input only 2.9 rad: the platform load back-drives the torque-limited input, which re-lifts it. That is legal (the drive does the work) but degenerate |
| trans-reciprocator | SOLVED | 0.831 → 1.000 (592) | yes (1) | 91% | 128 | – | The generator's crank + rod between two mounts nearly solves it at gen 0. Easy, but not maxed at gen 0. No change |
| trans-linear-to-rotary | SOLVED | 0.036 → 0.975 (592) | yes (8) | 72% | 166 | yes | No change. The rigid distance links fixed the old jamming. Ref: slider-crank (0.22 m crank, 0.95 m rod) 1.0 on every variation |
| trans-reverser | CLIMBING | 0.037 → 0.546 (592) | no | 100% | 157 | – | no change |
| trans-lever-press | SOLVED | 0.285 → 1.000 (592) | yes (3) | 100% | 104 | – | no change |
| trans-speed-up | CLIMBING | part 2: s1 0.035 → 0.261, s2 0.226 → 0.455 (592) | no | 100% | 330-420 | yes | The connectivity issue is fixed (part 2): the plain friction pair (one wheel welded to each hub, no carrier) is now valid and solves it, 0.836 on every variation. Evolution still finds linkages only (ratio 1.4 / 2.4): random generation builds a wheel on each hub in ~0.7% of genomes. Part 1: 0.035 → 0.092 |
| trans-reduction | CLIMBING | part 2: s1 0.138 → 0.539, s2 0.000 → 0.218 (592) | no | 100% | 250-320 | yes | As speed-up: the plain 0.1 / 0.4 m friction pair (no carrier) is valid and scores 0.994 on every variation; evolution reached ratio 0.18 (accuracy 0.72) with a linkage + wheels, unsteady. Part 1: 0.154 → 0.325 |
| trans-twin-pistons | CLIMBING | 0.000 → 0.823 (592) | no | 100% | 227 | – | no change |
| trans-intermittent | SOLVED | 0.376 → 0.978 (592) | yes (7) | 97% | 211 | – | no change |
| trans-around-obstacle | CLIMBING (weak) | 0.158 → 0.256 (592) | no | 97% | 173 | yes | No spec change. Ref: two arched side-rod frames over the wall, quartered 90° (one frame locks at its dead centres), 1.0 on every variation |
| **civil** | | | | | | | |
| civil-cantilever | CLIMBING | 0.049 → 0.412 (592) | no | 91% | 123 | – | no change |
| civil-deployable-bridge | CLIMBING | 2 m: 0.012 → 0.088 (592) | no | 84% | 220 | yes | Was FLAT on the 3 m brief (0.078 → 0.088): its best scores came almost entirely from the energy term, which paid machines that did nothing. **Changed:** the default gap is now 2 m (more than any part that fits in the 1.2 m box can reach); the 3 m brief is the new `wide-gap` level. Energy counts only once the wheel passes mid-gap. Added a buffer wall at the end of the far bank and widened the target zone: a fast wheel used to roll past the zone or off the world. Now the gradient comes from deployment (reach 0.83 m at t = 7.5 s). Ref: two-leaf servo-folded bridge, success on every variation (mean 0.89), fails the 3 m level |
| civil-even-pads | CLIMBING (weak) | 0.176 → 0.344 (592) | no | 97% | 361 | – | no change |
| civil-folding-mast | CLIMBING (weak) | 0.105 → 0.168 (592) | no | 100% | 376 | – | no change (time) |
| civil-impact-barrier | CLIMBING | 0.281 → 0.786 (592) | no (mass 24.7 > 15 kg) | 75% | 174 | (notes) | Was FLAT at 0.357 for 20 gens: "both survive" is all-or-nothing, so every rigid stop scored the same. **Changed:** replaced the vase-displacement objective (still checked by `success`) with the peak boulder ↔ barrier contact force, counted only if the boulder stops short of x = 1.4 m. The champion now saves the vase and the instruments; only its mass misses the target |
| civil-light-tower | CLIMBING | 0.119 → 0.413 (592) | no | 91% | 112 | yes | Before: 0.135 → 0.219. **Changed:** added a stepping-stone objective, the tower height standing at t = 1.4 s (weight 0.75). The champion holds the cap at 1.9 m. Ref: 7 kg welded T-column, 0.975 on every variation |
| civil-off-centre-load | SOLVED | 0.163 → 0.973 (592) | yes (4) | 78% | 205 | yes | Was BROKEN: solved at gen 2 by **one welded column** (rigid bodies do not bend). **Changed:** deck lugs and ground footings take pins / struts only, so the support must be triangulated. Ref: pinned A-frame + prop (3 members, ~11 kg) 0.996; a lone pinned post fails |
| civil-uneven-gap | CLIMBING (near) | 0.627 → 0.775 (592) | no | 81% | 398 | – | Gen-0 fitness is high because the wheel rolls 2.5 m on its own bank. The champion holds the block, and the wheel stops at x = 0.3 m, just short of the low bank. **Changed:** the economy term (paid regardless) is now gated on the wheel passing mid-span. Before: 0.619 → 0.767 |
| civil-wind-tower | SOLVED | 0.075 → 0.988 (592) | yes (8) | 91% | 138 | – | no change |
| **handling** | | | | | | | |
| handling-fragile-cargo | CLIMBING | 0.046 → 0.747 (592) | no | 84% | 387 | – | no change |
| handling-irregular-lift | CLIMBING | 0.239 → 0.483 (592) | no | 88% | 407 | yes | Was FLAT: 0.053 → 0.065 in 12 gens (the envelope started 0.5 m above the floor and the bracket had no attachment point). **Changed:** added two lifting eyes (pin / sling only) on the bar and extended the envelope down to the floor. The champion lifts the bracket to 1.8 m, but upside down. Ref: levelled spreader hoist slung from both eyes, 0.93 on every variation |
| handling-pick-place | CLIMBING | 0.066 → 0.139 (368, 12 gens) | no | 94% | 354 | – | no change |
| handling-pit-extract | CLIMBING (was FLAT) | 0.025 → 0.091 (368, 12 gens) | no | 84% | 309 | – | Before: 0.031 → 0.032, flat. **Changed:** the peak-height shaping term now adds 0.2 m once the machine has touched the sack (random machines that never reach into the pit had no gradient) |
| handling-platform-transfer | CLIMBING | 0.037 → 0.089 (368, 12 gens) | no | 81% | 466 | – | no change |
| handling-retrieve-alcove | CLIMBING (weak) | 0.065 → 0.092 (368, 12 gens) | no | 91% | 512 | – | no change (time) |
| handling-sort-mass | CLIMBING (weak) | part 2: s1 0.253 → 0.403, s2 0.375 → 0.514 (592) | no | 94% | 256-308 | – | No change. Champions bin 2 of 4 parcels correctly (s1 also 1 wrong, 1 rejected) |
| handling-sort-size | SOLVED (s1, nominal) / CLIMBING (s2) | part 2: s1 0.697 → 1.000, s2 0.387 → 0.695 (592) | s1 yes (4) | 91-94% | 159-219 | – | No change. Generation 0 is not solved (0.70 = three balls placed). The s1 champion is tuned to the nominal release order: 1.0 on 3 of the 5 variations, 0.69 on the other two (robust mean 0.876, not a robust success) |
| handling-stack | CLIMBING | 0.016 → 0.059 (256, 8 gens) | no | 97% | 303 | – | no change; 8-gen quick run |
| handling-steady-hold | CLIMBING | 0.014 → 0.055 (256, 8 gens) | no | 97% | 305 | – | no change; 8-gen quick run |
| **locomotion** (part 1: 8-10 gen quick runs; part 2: 20 gens, 2 seeds for gaps / slippery / stepping-stones) | | | | | | | |
| loco-descent | CLIMBING | 0.102 → 0.215 (312) | no | 94% | 321 | – | no change |
| loco-gaps | CLIMBING (s2) / FLAT (s1) | part 2: s1 0.200 → 0.233, s2 0.165 → 0.457 (592) | no | 94-97% | 213-255 | – | No change: not flat in general. s2 crosses the 0.4 m gap and runs the length of island 1 (6.6 m) before dropping into the 0.8 m gap; s1 stalls at the first edge (3.2 m). Part 1: 0.200 → 0.213 in 10 gens |
| loco-limbo | CLIMBING | 0.321 → 0.466 (312) | no | 94% | 250 | – | no change |
| loco-lunar | CLIMBING | 0.160 → 0.336 (312) | no | 91% | 536 | – | no change |
| loco-rough | CLIMBING (weak) | 0.182 → 0.296 (312) | no | 94% | 409 | – | no change |
| loco-slippery | CLIMBING | part 2: s1 0.159 → 0.474, s2 0.141 → 0.299 (592) | no | 97% | 850-935 | – | No change: not flat over 20 gens. s1 climbs 5.7 m of the 9 m roller bed upright (0.85); s2 4.3 m, tumbling. Slowest challenge in the group (28 dynamic rollers). Part 1: 0.159 → 0.180 in 10 gens |
| loco-slope | SOLVED | 0.645 → 1.000 (8 gens) | yes (2) | 91% | 283 | – | no change |
| loco-stairs | CLIMBING | 0.061 → 0.132 (8 gens) | no | 94% | 237 | – | no change |
| loco-stepping-stones | CLIMBING | part 2: s1 0.197 → 0.424, s2 0.188 → 0.452 (592) | no | 94-97% | 354-458 | – | No change: not flat over 20 gens; both champions advance 6.0 m. Part 1: 0.197 → 0.226 in 8 gens |
| loco-tunnel | CLIMBING | 0.076 → 0.194 (256, 8 gens) | no | 91% | 299 | – | no change; 8-gen quick run |

## Open issues

1. **trans-speed-up / trans-reduction: friction pairs are valid now, but not evolved.** The connectivity issue is fixed
   (part 2): a wheel welded to each shaft hub is one framed machine, repair no longer welds the wheels together, and the
   plain pair (no carrier) solves both briefs (references). In 20 × 32 runs evolution still finds linkages only:
   random generation puts a wheel on *each* hub in ~0.7% of genomes (7 / 1000 for speed-up; those score 0.03-0.97 by
   ratio), and once a linkage connects the two shafts `bridgeMounts` no longer targets that pair. Raising the
   wheel-pair weight for object-object mount pairs ×3 changed this to 8 / 1000, so it was not kept. Possible next
   steps: a "replace the connection between two connected mount sites" operator, or a generator rule that prefers
   hub-hub (weld-only object mounts) pairs for wheel pairs.
2. **gap-bridge**: solved on both seeds in 50 generations (part 2), but on seed 2 the fittest individual (25.2 kg,
   0.984) is not a success: its block still moves at 0.22 m/s at the end (limit 0.2), so fitness and success disagree
   slightly; 22-38% of the late population on that seed are successes. Not changed.
3. **handling-sort-size**: the nominal-only champion (seed 1) is tuned to the nominal release order (3 of 5
   variations). Use robust evaluation (`--robust`) when a general sorter is wanted.
4. **crate-lift improvement test margin**: `tests/experiments/improvement.test.ts` now runs 8 seeds at 96 evaluations
   (GA 0.156 vs random 0.151, GA ahead on 4 / 8). It is a real, passing assertion but a thin one; any change to genome
   generation or operators can flip it. The 20-generation runs (GA solves crate-lift on both lab seeds, 96 random
   genomes solve none) are the substantive evidence.
5. **loco-gaps** is seed-dependent: seed 1 stays at the first gap edge for 20 generations (0.200 → 0.233), seed 2
   crosses the 0.4 m gap (0.165 → 0.457). No spec change: it is not flat.
6. Not rerun in part 2 (time): the remaining part-1 rows (marked part 1 / no "part 2").

## Part 2: connectivity, mass reduction, crate-lift, sprint (2026-12-10)

### Connectivity through mounts (src/genome)

`partComponents` (src/genome/util.ts) now merges every known mount body (ground and challenge objects) into one frame
node: a part anchored, directly or through other parts, to any mount is part of the one framed machine. `validate`
(rule `disconnected`) and `repair` (`ensureConnected`) both use it, so they agree. Joints onto unknown mounts connect
nothing. A part that touches no mount is still a fragment (rejoined or removed by repair). Tests:
`src/genome/connectivity.test.ts` (friction pair on two shaft hubs is valid and repair leaves it alone; ground- and
object-mounted assemblies count as connected; a loose part is still a fragment; a property test over all mutation
operators except `addJoint` / `rewireJoint` / `addModule`).

Related generator / operator changes:
- the `wheelPair` mount construction draws its speed ratio log-uniformly in [1, 6] (either way round); it used to split
  the centre distance with u ∈ [0.25, 0.75], so it could never build a 3:1 step-up or a 4:1 reduction;
- `perturbDimensions` resizes a wheel / gear in rolling contact together with its partner (opposite change, 70%), so
  the pair stays in contact and only the ratio changes.

The transmission references (`refkit.frictionDrive`) no longer need the carrier link: one wheel welded to each hub.
trans-speed-up 0.836 (ratio 3.24), trans-reduction 0.994 (ratio 0.2503), success on every variation.

| challenge | seed 1 | seed 2 | success |
|---|---|---|---|
| trans-speed-up | 0.035 → 0.261 | 0.226 → 0.455 | no (linkages, ratio 1.4 / 2.4) |
| trans-reduction | 0.138 → 0.539 | 0.000 → 0.218 | no (ratio 0.18 / 0.07) |

### Mass-reducing mutation operators (src/genome/mutate.ts)

Of the 23 previous operators (9 parameter, 14 topology; plus 4 mount operators), none reduced mass in a directed way:
`perturbDimensions` and `perturbDensity` are symmetric random walks, `removePart` removes a random (mostly leaf) part
and re-joins the fragments, `swapPartKind` is neutral. Added, all registered as arms of adaptive operator selection
(docs/EVOLUTION.md §1.2):

- `slimPart` (parameter): thin a beam / plate, or trim its overhang beyond the outermost joint anchors (anchor world
  positions unchanged); shrink counterweights / polygons; wheels, gears, cams get a lighter material. Part ∝ mass.
- `lightenPart` (parameter): lower one part's density (factor 0.35-0.95, floor 20 kg/m²). Part ∝ mass.
- `removeRedundantPart` (topology): remove a part (∝ mass) whose loss leaves no fragment and keeps every connected pair
  of mount sites connected (joints, gear couplings, rolling contact).

Tests: `src/genome/massOps.test.ts` (never increase mass, always valid, property over random contexts; redundant
member removal keeps the anchors connected and refuses to cut the only member; trimming keeps anchor positions;
density floor).

**Evidence, gap-bridge** (success needs a ≤ 30 kg bridge; GA defaults, pop 32, 50 generations = 1432 evaluations):

| seed | fitness gen 0 → 50 | champion mass at gen 0 / 10 / 20 / 30 / 40 / 50 (kg) | first success |
|---|---|---|---|
| 1 | 0.881 → 0.983 | 127.8 / 56.9 / 38.5 / 32.6 / 29.8 / 27.4 | gen 38 (69% of the final population succeed) |
| 2 | 0.521 → 0.984 | 133.7 / 64.3 / 32.6 / 28.4 / 26.8 / 25.2 | gen 24 (22-38% of the late population succeed; see open issue 2) |

The lineage of the champions is dominated by the new operators in the second half (`slimPart`, `lightenPart`; every
part of the seed-1 champion ends at the 20 kg/m² density floor, after which `slimPart` keeps thinning members). Before
the operators (part 1): seed 1, 20 gens, champion 74 kg; seed 2, 50 gens, champion 141 kg, no success.

**Ablation** (same code, same seeds and budget, with `slimPart`, `lightenPart` and `removeRedundantPart` removed from
the operator set; everything else, including the wheel-pair and rolling-partner changes, kept):

| seed | fitness gen 0 → 50 | champion mass at gen 0 / 10 / 20 / 30 / 40 / 50 (kg) | first success |
|---|---|---|---|
| 1 | 0.881 → 0.974 | 127.8 / 122.9 / 74.0 / 46.5 / 41.8 / 32.8 | none (0 of the final population) |
| 2 | 0.521 → 0.885 | 133.7 / 46.0 / 145.5 / 145.6 / 138.7 / 141.3 | none |

So the old operators can slowly lose mass on seed 1 (they reach 32.8 kg, still above the 30 kg limit), and seed 2 goes
back to a heavy design. With the new operators both seeds pass the 30 kg limit. Two seeds only: this shows the
operators help on this challenge, not how big the effect is in general.

### crate-lift redesign (src/challenges/seed/crateLift.ts)

The old default level gave the machine nothing to grip and no anchor; it never solved in the lab. New default level
(the engineering intent is unchanged: lift a 20 kg crate onto a 0.7 m platform and leave it resting there):

- a **lifting eye** on the crate lid (`crate-eye`, pin or sling, 5 cm proud of the lid);
- a **crane mast** between the crate and the platform with a pivot anchor on top (`post-pivot`, (5.15, 1.35), pin
  only). The mast is a sensor object behind the working plane (collides with nothing), so a jib and its counterweight
  can swing past it;
- the envelope now reaches x = 5.5 m (crate and mast inside; generated parts keep clear of the crate);
- **200 N·m** motor limit (was 600): a bare 1.03 m jib needs ≈ 210 N·m to hold the crate out level, so it must be
  counterbalanced, lightened or geared. In an intermediate version with 600 N·m (and the pivot 0.3 m lower), 2 of 96
  random genomes already solved it (a single motorised pinned link);
- the `engage` objective also counts raising the crate 3 cm (slung loads do not "touch"); no crate-position variation
  on the default level (a machine pinned to the eye would be torn apart at t = 0);
- the old brief is the `tall-platform` level (1.5 m platform, 40 kg crate, 600 N·m, out of the jib's reach);
  `weak-motors` is now 60 N·m.

Reference (`src/challenges/seed/references.test.ts`): jib on the mast pivot slung from the eye with a 25 kg
counterweight 0.3 m behind the pivot, 0.95 on every variation; the same jib without the counterweight stalls (peak
crate height < 1 m, no success); the jib fails the tall-platform level.

| run | gen 0 → final | first success | champion |
|---|---|---|---|
| 96 random genomes (nominal) | best 0.51 | none | – |
| GA seed 1 (20 × 32) | 0.242 → 0.988 | gen 10 | 13 kg jib on the pivot, sling (distance link) to the eye, sensor-switched (threshold) motor |
| GA seed 2 (20 × 32) | 0.291 → 0.995 | gen 15 | jib pinned to the eye with the motor at the eye, chained to the pivot |

`tests/experiments/improvement.test.ts` was re-established on the redesigned challenge by a protocol fixed before the
runs (budget 96, seeds 1-8, all kept; budget 160 only if needed): GA 0.156 vs random 0.151 (GA ahead on 4 / 8 seeds;
per-seed values in the test header). Seeds 1-4 alone would not pass (0.152 vs 0.157), so the test now runs 8 seeds.

### sprint success threshold

Success was ≥ 10 m in 20 s, met by almost any driven wheel (the lab UI showed "Solved" at fitness 0.43 ≈ 16 m). Now
≥ 20 m (1 m/s; a `finish` checkpoint marks it). Generation 0 has no 20 m machine on either seed; GA seeds 1 / 2 reach it
at generation 6 / 4 and end at ≈ 40 m (0.892 / 0.913). 20 m rather than 25 m because `src/challenge/tracker.test.ts`
(not ours) pins a 20 m drive as a success.

### Locomotion and handling leftovers (20 gens × 32, 2 seeds)

| challenge | seed 1 | seed 2 | class | change |
|---|---|---|---|---|
| handling-sort-mass | 0.253 → 0.403 | 0.375 → 0.514 | CLIMBING (weak) | none |
| handling-sort-size | 0.697 → 1.000 (success gen 4, 3 / 5 variations) | 0.387 → 0.695 | SOLVED (nominal) / CLIMBING | none |
| loco-gaps | 0.200 → 0.233 | 0.165 → 0.457 | seed-dependent | none |
| loco-slippery | 0.159 → 0.474 | 0.141 → 0.299 | CLIMBING | none |
| loco-stepping-stones | 0.197 → 0.424 | 0.188 → 0.452 | CLIMBING | none |

None of the three locomotion challenges marked FLAT after 8-10 generation runs is flat over 20 generations, so no
spec was changed and no reference was added.

## Re-verification after the physics change

After this table was first written, physics changed: welded parts are now one rigid compound body, and the
speculative-contact sweep was fixed. All category and reference tests were rerun (all green, see below), and the
tuned challenges were rerun (GA, 20 gens, pop 32, seed 1):

| id | before | after the physics change |
|---|---|---|
| trans-crank-lift | 0.074 → 0.938, success gen 10 | 0.074 → 0.938, success gen 10 (identical) |
| civil-off-centre-load | 0.163 → 0.973, success gen 4 | 0.163 → 0.937, success gen 13 |
| trans-speed-up | 0.035 → 0.092 | 0.035 → **0.235** (champion: a linkage, ratio 1.25, not steady) |
| trans-reduction | 0.154 → 0.325 | 0.154 → **0.640** (champion: linkage + wheel, ratio 0.213, accuracy 0.85, not steady) |
| civil-impact-barrier | 0.281 → 0.786 | 0.281 → 0.786 (identical) |
| civil-light-tower | 0.119 → 0.413 | 0.119 → 0.420 |
| civil-deployable-bridge | 0.012 → 0.088 | 0.011 → 0.050 (still ≥ 2x gen 0; slowest eval in the group, 959 ms under load) |
| handling-irregular-lift | 0.239 → 0.483 | 0.239 → 0.483 (identical) |
| trans-linear-to-rotary | 0.036 → 0.975, success gen 8 | 0.036 → 1.000, success gen 17 |

Classes are unchanged. trans-speed-up and trans-reduction climb further under the new physics, but by linkages, not
friction wheels; the connectivity issue above still blocks the generator's own wheel-pair topology. Not rerun (time):
trans-around-obstacle, sprint, crate-lift, civil-uneven-gap, gap-bridge. Their reference
tests (where they have one) pass under the new physics.

**Tests after the physics change:**
- `npx vitest run src/challenges/library/locomotion src/challenges/library/handling src/challenges/library/civil
  src/challenges/library/transmission src/challenges/seed`: 8 files, 134 tests passed.
- The four `references.test.ts` files (transmission, civil, handling, seed): 11 tests passed.

## Part 3: handling and transmission reference solutions (2026-12-10)

Hand-built references for the unproven transmission challenges, with real `evaluateGenome()` results:

| id | reference | result (variation `'all'`, seed 1) |
|---|---|---|
| trans-twin-pistons | Crank-driven rigid lever (pivot on the beam-pivot mount), a 0.15 m crank welded to the input hub at −45° and a coupler, with two fixed-length rods from the lever ends (±0.48 m) to the piston pins. Anti-phase by construction. | success, fitness 1.0, strokes 7.33, amplitude 0.13 m per piston, phase error 0.021, 0 failed variations |
| trans-reverser | Two equal friction wheels (r 0.355 m, 0.01 m interference), one welded to each hub, through `frictionDrive`. | success, fitness 0.99999, ratio −0.999992, mismatch 1.5e-5, 0 failed variations |

Both are in `src/challenges/library/transmission/references.test.ts`. The category suite is green: 38 tests.

The handling challenges are still unproven. `handling-irregular-lift` keeps its existing reference. Notes from the
attempts this round (no spec change was made to any handling challenge):

- **handling-sort-mass** (0.54): a passive gate must send heavy parcels into the near bin and carry light ones over
  the reject zone. The reject zone is about 1.8 m wide and light parcels leave the chute at about 2–4 m/s, so a
  flight alone cannot reach the light bin (needs about 4.6 m/s). A continuation ramp or a bridge plank is needed.
  Not designed or tested.
- **handling-steady-hold** (0.11), **handling-stack** (0.09), **handling-pick-place** (0.11),
  **handling-retrieve-alcove** (0.10): each needs a grip or cradle on a position-servo arm. Not built.
- **handling-platform-transfer** (0.13), **handling-pit-extract** (0.06): mobile machines. Not built.
- **handling-steady-hold** and **handling-pick-place** have no free space under the item at the start (the item sits
  flush on its support, bottom edge at the support's top), so the lift has to be a grip or a pinch, not a scoop.

## Part 4: locomotion reference solutions (2026-12-10)

Reference tests: `src/challenges/library/locomotion/reference.test.ts` (4 tests, all pass). Every reference is a
two-wheel cart built by `wheelCart()` in that file: a plate chassis on two wheels, one velocity motor per wheel at full
drive. No spec was changed in this part.

| challenge | proof | measured (reference) | notes |
|---|---|---|---|
| loco-lunar | reference | 35.3 m vs 16 m needed, fitness 0.870. Robust: all 4 variations succeed. `deep-craters` succeeds | 1.0 m chassis, 0.35 m wheels, 60 N·m. Tumbles (upright < 0), which the objective penalises but success does not need |
| loco-rough | reference | 33.5 m vs 14 m, fitness 0.997. Robust: all 4 succeed. `boulder-field` and `small` (25 kg / 2 motors / 50 N·m class) succeed | Light cart (23.8 kg, 50 N·m), the build used for the 25 kg class |
| loco-stairs | reference | climbs onto the landing, fitness 0.973. Robust: succeeds (0.974). `tall-steps` (0.932) and `weak` (0.973) succeed | Same light cart as loco-rough. The GA record (0.07) is a search result, not evidence that the challenge is infeasible |
| loco-gaps | reference | 34.4 m, fitness 0.946, no fall into the pit. Robust: all 5 variations succeed | 3.3 m chassis, two 0.55 m wheels 2.4 m apart, 50 kg. `chasm` (1.2 / 1.6 / 2.0 m gaps) is not met (fitness 0.736). `short-frame` is invalid (3.3 m chassis does not fit the 1.6 m envelope) |
| loco-descent | not proven | best peak COM acceleration 115 m/s² against the 60 m/s² limit | Prismatic-suspension carts (≈ 60 random + 180 climb evaluations over stiffness, damping, travel, wheel size, chassis mass and drive speed). The peak occurs at the first 0.7 m ledge drop and did not fall below ~115 in any run. Spec not changed |
| loco-slippery | not proven | best plain cart 6.8 m of the ≈ 11 m needed | Driven wheels with friction 2 and 80+ cart sweeps reach 4–7 m; the rollers spin under the wheels. Three-wheel variants were invalid in the sweep. Spec not changed |

Open: loco-descent and loco-slippery need a mechanism other than a driven cart (for slippery, a non-rolling traction
idea; for descent, a landing that spreads the impact over more travel). Neither was found in this pass.

## Part 4: handling redesign attempts (sort-mass, in progress)

Scratch-only experiments on handling-sort-mass (no change to `src/challenges/library/handling/` yet):

- Parcel exit from the chute is about 3.3 m/s at about 31°. Free flight lands all parcels at x 1.0–1.3 in the
  reject zone, so the near (heavy) bin cannot be reached by flight from the chute end alone.
- A pivoted tilt tray with its pivot near the chute exit sorts heavy parcels left reliably in some settings but
  the light parcels bounce and mis-sort. Too chaotic to be robust.
- A pivoted plate (1.6 m, pivot at its centre, left end on the chute end, torsional spring at rest −0.6 rad)
  continues the chute for light parcels, which slide to the far end. Heavy parcels tip it left so they rise, stop
  and slide back off the left end into the heavy bin. Best run: nominal 3 of 4 correct, 0 wrong. Across the five
  variations only 2 of 6 reach success (4 of 4 correct); the other cases mis-sort 1–2 parcels. Fitness about 0.74.
- Stiffer springs, higher damping and other rest angles did not improve variation robustness.

Status: sort-mass NOT proven. The remaining handling challenges have not been started.

## Part 6: civil reference solutions (2026-12-10)

Reference tests: `src/challenges/library/civil/references.test.ts`. Tests: `npx vitest run src/challenges/library/civil`
2 files, **36 passed**.

| challenge | proof | measured (reference) | notes |
|---|---|---|---|
| civil-impact-barrier | reference, all 5 variations | boulder stopped at x ≈ −0.2…−0.3 m, fitness 0.92–0.97, barrier 7.15 kg | Cushion barrier: 1.0 m post and 1.2 m rail on anchor C, 0.4 × 0.4 m ram (7.2 kg, friction 0.05), prismatic stroke 0.9 m with k = 200, c = 900. Friction 0.5 on the ram failed variation 0. Spec unchanged |
| civil-uneven-gap | reference, nominal and variations | wheel rests at x −0.45…−0.85 m, fitness 0.85–0.88, mass 65.5 kg | Spec changed: build envelope min x widened −0.3 → −1.5 m (a stop inside the old area could only catch the wheel at x ≥ 0, short of the low bank). Description and notes updated |
| civil-cantilever | reference, all variations | one 3.4 m, 13.6 kg shelf welded to face-high, reach 7.85–8.1 m, fitness 0.96–0.97 | Spec unchanged |
| civil-folding-mast | reference, 3 gravity variations | telescoping prismatic mast with motor, peak 2.58 m, packed at end, fitness 1.0 | Spec unchanged |
| civil-even-pads | **not proven** | best fitness ≈ 0.15 with variations failing | Blocker: `build.envelope.min.y = 0.15` (world coordinates), but pad tops are at y 0.05–0.13, so no machine part can reach a pad. Lowering min.y to 0 was tested only in scratch. Other tried designs (rigid springs under a frame, pinned rockers, sprung T-tables) slid laterally or loaded only 3 of 4 pads. Spec not changed in this part |

Open: civil-even-pads needs the envelope fix (min.y ≤ 0) and a lateral-stable four-pad support design.

## Part 5: handling redesigns with reference solutions (2026-12-10)

Seven handling challenges were redesigned (ids unchanged) and each now has a hand-built reference in
`src/challenges/library/handling/references.test.ts`. The reference genomes are rounded to 3 decimals before they are
evaluated with the real `evaluateGenome()` (seed 1, `variation: 'all'`). Each one is paired with do-nothing or naive
machines that must not succeed. The handling suite passes: 61 tests (42 library + 19 reference).

| id | what changed | reference (all variations) | naive | GA 20×32 s1 first → last |
|---|---|---|---|---|
| handling-pick-place | Lifting eye on the box. Placed = in tray, upright (tilt < 0.15 rad), < 0.1 m/s, drop-off table carries ≥ 80 % of the box weight. Gentle-carry rule: a box that ever exceeds 2.5 m/s or tips past 0.8 rad gets a 0.25 penalty, no distance/placement/lift credit and no success. Envelope widened to ±1.3 m | pedestal arm roped to the eye, one position servo: 1.000 (box peak 1.24–1.50 m/s, tilt ≤ 0.44 rad) | inert 0.029; old gen-0 catapult 0.228, no success | `--json` seeds 1/2/3: 0.097 → 0.251, 0.095 → 0.169, 0.097 → 0.283; no success at gen 0 or gen 20 |
| handling-steady-hold | Two lifting lugs. Pillar lowered to 0.4 m. Held = in zone, < 0.5 m/s, off floor and stand. maxPower 800 → 2000 W | prismatic hoist, boom pinned to both lugs: 0.991 (worst 0.982), hard-shoves 0.982 | inert 0.009 | 0.114 → 0.322, no success |
| handling-retrieve-alcove | Pull ring on the puck. Collection shelf with the zone on it. Low envelope (y 0.6–1.0) reaching into the slot. New shaping term: how far the puck was ever drawn out | slider probe roped to the ring: 0.983 | inert 0.031 | 0.161 → 0.978, success from gen 10 |
| handling-stack | Two blocks instead of three, one on each side of the pillar. Lifting eye on block 2. Tower = block 1 carries ≥ 80 % of block 2. Shaping: distance to the spot on top of block 1 | pillar arm roped to block 2: 0.984 | inert 0.023 | 0.174 → 1.000, success from gen 10 |
| handling-sort-mass | 20° chute, parcel friction 0.3, a 1 m gap over the heavy bin, run-out ramp to the light bin. Fixed release order ±0.4 s, mass jitter, pre-load allowed | passive plate on the chute-end pivot, pre-loaded torsional spring against a stop: 1.000 on all 5 variations and on close-weights | inert 0.278, rigid bridge 0.272 (2 right / 2 wrong) | 0.387 → 0.642 (3 right, 1 wrong), no success |
| handling-platform-transfer | Anchored now (rear-deck and two gap-lip mounts). Deck B 6 cm lower. Items moved up to the gap. Envelope covers deck A and the gap. Lead shaping weight 0.5 → 1 | bridge pinned across the lips + ram with 2.1 m of travel: 0.882 | inert 0.036, ram without bridge −0.162 | 0.099 → 0.530 (1 delivered), no success |
| handling-pit-extract | Sloped pit sides (27° in, 23° out) built from convex terrain pieces. Gap objective = plain final distance to the rim | 1 m pusher cart with bumper, drives 7 s then backs off: 0.994 | inert 0.017, cart stopping at 3 s 0.051 | 0.054 → 0.751, success at gen 20 |

Findings:

- **Power limiter and shoves.** In steady-hold, a servo hoist holding the ingot collapsed under the downward 6 N·s shove
  at 800 W. The motor power scale fell to about 5 % and recovers at only 2 % per step, so the load dropped about
  0.7 m. At ≥ 1500 W it rides every shove out. This is physics behaviour, not changed here.
- **Polyline vertex snag.** In pit-extract, a pushed sack stalled on the internal crest vertex of a single terrain
  polyline. The same terrain built from convex polygons is fine.
- **Flush bridges snag.** In platform-transfer, items caught on a bridge plank that was flush with or chamfered up to
  the deck. A 2 cm step down at both ends is reliable.
- **Ram jams.** The ram pushes the three items as one train, and with a 0.6-friction plank this jammed once in
  testing. The reference uses a 0.2-friction plank.
- Several new designs use object mounts (lifting eyes, a pull ring) as the planar stand-in for a gripper, following
  handling-irregular-lift. "Released" tests were therefore replaced by support tests (contact force ≥ 80 % of the
  weight) or by "not touching other supports".

Pick-place follow-up: the first redesign was solved by a generation-0 random machine (seed 1). It was a motorised link
pinned to the eye that catapulted the box into the tray at 8 m/s, where it landed tumbled on the tray wall. That
catapult is now a regression test in `references.test.ts`. The handling suite is 61 tests.

Note on the GA columns: only pick-place was run with `--json`. The other six runs printed the per-generation table
instead, with the same tool, seed and settings.

## Part 5: locomotion redesign of the unproven challenges (2026-12-10)

Tests: `src/challenges/library/locomotion/reference.test.ts` (8 tests, all pass) and `locomotion.test.ts` (30 with the reference file, all pass). Both redesigns keep the same theme and layout; the GA numbers are 20 generations, pop 32, seed 1 (`scripts/challenge-lab.ts`).

| challenge | proven | spec changes (old → new) | reference (hand-built) | naive baseline fails | GA first → last |
|---|---|---|---|---|---|
| loco-descent | yes (nominal, all 5 variations, 3 dp rounding) | peak COM acceleration limit 60 → 180 m/s²; landing-quality curve 30–400 → 60–300 m/s²; big-drops (1 m) difficulty removed (no cart reached the valley on 0.8–1.0 m ledges) | sprung cart on two 0.46 m-diameter wheels, 1112 N/m and 42 N·s/m prismatic suspension, 0.54 m travel, 21.6 N·m drive: fitness 0.861, peak 116 m/s² nominal, 144 worst variation | rigid cart of the same class: peak 271 m/s², fails; unpowered cart: no descent | 0.102 → 0.490, not solved |
| loco-slippery | yes (nominal + variations 1–4) | bed slope 6° → 3° (rollers, count and friction unchanged); distance best 13 → 18 m (the old scale saturated) | light wheel cart from the existing set (0.35 m wheels, 50 N·m): 15.1 m progress, fitness 0.853, success in all variations | 0.25 m-wheel cart stalls at 4.2 m; unpowered block does not move | 0.115 → 0.342, not solved |

Notes: at 6° a driven cart stalled 2.5 m into the bed for every roller count from 11 up, so the bed had to be gentler, not shorter. A level bed let a plain cart coast across, so the slope stays.

## Part 6 update: civil-even-pads proven (2026-12-10)

Reference: `src/challenges/library/civil/references.test.ts`, two new tests (success on all variations, and a do-nothing
machine that must fail). `npx vitest run src/challenges/library/civil`: 2 files, **38 passed**.

| challenge | proof | spec changes (old → new) | reference (all variations) | do-nothing | GA 20×32 s1 first → last |
|---|---|---|---|---|---|
| civil-even-pads | **yes** (reference, 4 variations) | envelope min y 0.15 → 0.0; prismatic added to allowedJoints; slab x variation ±0.25 → ±0.15; pad height jitter ±0.02 → ±0.01 | four prismatic plate legs under a rigid top, each leg with a stiff spring (k 5000, c 500) to its pad; evenness 0.61–0.73, success on every variation | fails (no parts) | 0.154 → 0.318, not solved |

Note: the GA has not yet found the sprung-leg frame. Thresholds were not changed.
