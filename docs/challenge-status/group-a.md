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
- Only seed 1 was run, except gap-bridge (seed 2, 50 gens): time ran out with the machine shared. Locomotion and
  part of handling got quick 8-12 generation runs only; two handling challenges were not run (time).

## Results

| id | class | gen0 → final (evals) | success (gen) | valid gen0 | ms/eval | ref | notes / changes |
|---|---|---|---|---|---|---|---|
| **seed** | | | | | | | |
| sprint | SOLVED | 0.185 → 0.704 (592) | yes (4) | 91% | 229 | – | no change |
| crate-lift | CLIMBING (weak) | 0.138 → 0.203 (592) | no | 81% | 284 | – | **unchanged** (see open issues). Champion touches the crate and raises it to 0.47 m; carry 0.09 |
| gap-bridge | CLIMBING (was BROKEN; ref) | before: 0.943 → 0.984, success at gen 0 | before: yes (0) | 88% | 215-334 | yes | Mount-aware generation builds a 40-45 kg pinned truss between the deck anchors at gen 0 that already carries both loads. **Changed:** success now also needs a ≤ 30 kg bridge, and the economy term is normalised over 80 → 20 kg with weight 1 (with 150 → 15 kg and weight 0.5, cutting 44 → 30 kg was worth < 0.01 fitness). With the 30 kg target and the old economy term: 0.943 → 0.984, no success in 20 gens. Rerun with the new economy term: seed 1, 20 gens 0.881 → 0.896 (champion 74 kg); seed 2, 50 gens (1432 evals) 0.521 → 0.885 (champion 141 kg). Neither succeeds: evolution keeps adding members rather than cutting them, so the 30 kg target is reference-proven only. Ref: 26 kg king-post truss 0.964 (success, every variation); the same truss at 39 kg scores 0.93 but fails |
| **transmission** | | | | | | | |
| trans-crank-lift | SOLVED | 0.074 → 0.938 (592) | yes (10) | 100% | 269 | yes | **Changed:** added an overhead beam pivot (0.45, 1.5) and raised the envelope top 1.7 → 2.0 m. Before: 0.002 → 0.805, no success. A direct crank → platform rod jams (the platform pin is 0.75 m to the side of the shaft), and the low frame pivot cannot raise the platform 0.6 m. Ref: crank + coupler + walking beam, 3 strokes, 0.73. The evolved champion turns the input only 2.9 rad: the platform load back-drives the torque-limited input, which re-lifts it. That is legal (the drive does the work) but degenerate |
| trans-reciprocator | SOLVED | 0.831 → 1.000 (592) | yes (1) | 91% | 128 | – | The generator's crank + rod between two mounts nearly solves it at gen 0. Easy, but not maxed at gen 0. No change |
| trans-linear-to-rotary | SOLVED | 0.036 → 0.975 (592) | yes (8) | 72% | 166 | yes | No change. The rigid distance links fixed the old jamming. Ref: slider-crank (0.22 m crank, 0.95 m rod) 1.0 on every variation |
| trans-reverser | CLIMBING | 0.037 → 0.546 (592) | no | 100% | 157 | – | no change |
| trans-lever-press | SOLVED | 0.285 → 1.000 (592) | yes (3) | 100% | 104 | – | no change |
| trans-speed-up | CLIMBING | 0.035 → 0.092 (592) | no | 100% | 161 | yes | No spec change; blocked by an **engine issue** (below). Ref: 0.52 / 0.16 m friction wheels pressed 1 cm on a carrier link pinned to both wheel centres, ratio 3.25, success on every variation |
| trans-reduction | CLIMBING | 0.154 → 0.325 (592) | no | 100% | 146 | yes | Same engine issue as speed-up. Ref: 0.1 / 0.4 m friction wheels + carrier, ratio 0.250, fitness 0.995 on every variation. (Random genomes no longer score 0.000) |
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
| handling-sort-mass | not run | – | – | – | – | – | time |
| handling-sort-size | not run | – | – | – | – | – | time |
| handling-stack | CLIMBING | 0.016 → 0.059 (256, 8 gens) | no | 97% | 303 | – | no change; 8-gen quick run |
| handling-steady-hold | CLIMBING | 0.014 → 0.055 (256, 8 gens) | no | 97% | 305 | – | no change; 8-gen quick run |
| **locomotion** (8-10 gen quick runs) | | | | | | | |
| loco-descent | CLIMBING | 0.102 → 0.215 (312) | no | 94% | 321 | – | no change |
| loco-gaps | FLAT (short run) | 0.200 → 0.213 (312) | no | 94% | 275 | – | no change; 10 gens is too short to judge |
| loco-limbo | CLIMBING | 0.321 → 0.466 (312) | no | 94% | 250 | – | no change |
| loco-lunar | CLIMBING | 0.160 → 0.336 (312) | no | 91% | 536 | – | no change |
| loco-rough | CLIMBING (weak) | 0.182 → 0.296 (312) | no | 94% | 409 | – | no change |
| loco-slippery | FLAT (short run) | 0.159 → 0.180 (312) | no | 97% | 967 | – | no change; the champion falls over (upright 0.006) |
| loco-slope | SOLVED | 0.645 → 1.000 (8 gens) | yes (2) | 91% | 283 | – | no change |
| loco-stairs | CLIMBING | 0.061 → 0.132 (8 gens) | no | 94% | 237 | – | no change |
| loco-stepping-stones | FLAT (short run) | 0.197 → 0.226 (8 gens) | no | 94% | 268 | – | no change; 8 gens is too short to judge |
| loco-tunnel | CLIMBING | 0.076 → 0.194 (256, 8 gens) | no | 91% | 299 | – | no change; 8-gen quick run |

## Open issues

1. **Engine / genome (not changed here).** `validate` / `repair` count a machine as connected only through joints
   (`partComponents`, src/genome/util.ts), and two challenge objects count as different bodies. `mountComponents`
   (src/genome/mountOps.ts) does count rolling contact. So a friction-wheel pair welded to two different shaft discs
   (trans-speed-up, trans-reduction; the generator's own `wheelPair` topology) is "disconnected". `ensureConnected`
   then joins the two wheels directly, and directly jointed parts do not collide, which disables the rolling contact.
   It also locks the shafts. Two possible fixes: treat object bodies that are world-jointed to ground as grounded in
   `partComponents`, or count rolling contact as `mountComponents` does. The hand-built references avoid it with a
   carrier link pinned to both wheel centres.
2. **crate-lift** is unchanged. It still climbs weakly (0.14 → 0.20). The crate sits 0.2 m outside the envelope and 0.9 m
   short of the platform, with nothing to grip, so nothing can get under it. I left it alone because
   `tests/experiments/improvement.test.ts` pins GA-vs-random behaviour on this exact spec. Options for its owner:
   - a lifting eye or pallet on the crate (as done for irregular-lift);
   - moving the crate against the envelope and the platform closer, with the current brief kept as a level.
3. **gap-bridge** is no longer trivially solved, but evolution does not reach the 30 kg target in 20 gens (seed 1) or
   50 gens (seed 2): its champions get heavier (74 kg, 141 kg), because every extra member makes the deck stiffer. The
   target stays at 30 kg (the reference king-post is 26 kg); a mass-aware mutation operator (drop a member / thin a
   member) in src/genome would be the right fix, not a looser target. A 40 kg target would only just sit below the
   generation-0 truss (43.6 kg).
4. Not run (time): handling-sort-mass, handling-sort-size. Locomotion and part of handling were only checked with 8-12
   generation runs.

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
