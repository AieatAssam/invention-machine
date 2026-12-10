# Challenge solvability status (all 102 built-in challenges)

Rewritten on 2026-12-10 after the day's spec redesigns. Sources: the earlier version of this file, `docs/challenge-status/group-a.md`,
`group-b.md` and `group-c.md` (every "Part N" and "update" section, later sections superseding earlier ones), the reference
tests (`src/challenges/**/reference*.test.ts`), and the 40-generation GA proof run (pop 32, seed 1, 1152 evaluations,
`/tmp/claude-0/s/606538278241/scratchpad/proof/results.log`, 48 records). Nothing was rerun for this document: no tests,
builds or evolution. Every number is copied from those sources. Where they conflict, see "Record conflicts and gaps".

The registered id list was checked against `src/challenges/index.ts` (`ALL_CHALLENGES` = seed + 10 library categories),
`src/challenges/seed/index.ts` (3 seed challenges) and `src/challenges/library/<category>/index.ts`. The total is 3 + 10 + 10
+ 10 + 9 + 10 + 10 + 10 + 10 + 10 + 10 = **102**. Titles are from the spec files.

**Challenges with no proof at all: 0.** Every registered challenge has either a recorded GA success or a passing hand-built
reference test (both as recorded in the group docs and the proof run). Note that "proof" here is the rule below and says
nothing about robustness; see "Known caveats".

## Proof types

- **evolution**: at least one recorded GA run met the challenge's success condition on the spec as it now stands. "+ ref"
  means a hand-built reference test also exists. Where the success is from a single run, one seed, or a run whose spec
  predates today's redesign, the row says so.
- **reference**: a hand-built reference genome in a `reference*.test.ts` file meets the success condition, and no recorded
  GA run on the current spec has. The test files were checked for the challenge ids; pass status is taken from the group
  docs' last recorded runs (not rerun here).
- **none**: neither. No challenge is in this state.

"Redesigned today" marks challenges whose spec (not physics or genome code) changed in the 2026-12-10 campaign. Group C's
first campaign does not carry a date, so its spec changes are marked separately as "(undated)".

Notation: `s1` / `s2` / `s3` = lab seed 1 / 2 / 3. "20 gens" = 592 evaluations at pop 32. "a → b" = best-ever fitness at
generation 0 → at the end. "proof run" = the 40-generation proof run described below.

## 1. Summary counts

| category | total | proven by evolution (incl. + ref) | of which also reference | proven by reference only | unproven |
|---|---:|---:|---:|---:|---:|
| seed | 3 | 3 | 2 | 0 | 0 |
| locomotion | 10 | 4 | 0 | 6 | 0 |
| handling | 10 | 5 | 3 | 5 | 0 |
| transmission | 10 | 5 | 2 | 5 | 0 |
| civil | 9 | 2 | 1 | 7 | 0 |
| energy | 10 | 5 | 2 | 5 | 0 |
| dexterity | 10 | 8 | 2 | 2 | 0 |
| robotics | 10 | 3 | 0 | 7 | 0 |
| automation | 10 | 3 | 0 | 7 | 0 |
| precision | 10 | 2 | 1 | 8 | 0 |
| experimental | 10 | 5 | 1 | 5 | 0 |
| **overall** | **102** | **45** | **14** | **57** | **0** |

Check: 45 + 57 + 0 = 102. By group: A (seed, locomotion, handling, transmission, civil) 19 + 23 + 0 = 42; B (energy,
dexterity, robotics) 16 + 14 + 0 = 30; C (automation, precision, experimental) 10 + 20 + 0 = 30. Evolution-only (no
reference) 31, evolution + reference 14, reference only 57, none 0: 31 + 14 + 57 = 102.

Change from the earlier version of this file (35 evolution / 25 reference only / 42 unproven): the 42 unproven challenges
are now 10 evolution (7 from the proof run: loco-limbo, loco-stepping-stones, loco-tunnel, handling-fragile-cargo,
dexterity-open-door, dexterity-separate-hooks, robo-actuator-loss; 3 from the handling redesign runs: handling-pit-extract,
handling-retrieve-alcove, handling-stack) and 32 reference only (reference tests added in today's parts). The 25 earlier
reference-only challenges remain reference only. 35 + 10 = 45 and 25 + 32 = 57.

## 2. Per-challenge status

### seed (3)

| id | title | proof | evidence | redesigned today | notes |
|---|---|---|---|---|---|
| sprint | Sprint | evolution | 20 gens: s1 0.340 → 0.892 (success gen 6); s2 0.114 → 0.913 (success gen 4) | Yes: success needs 20 m (was 10 m) | Gen 0 has no 20 m machine; champions run about 40 m |
| crate-lift | Crate Lift | evolution + ref | 20 gens: s1 0.242 → 0.988 (success gen 10); s2 0.291 → 0.995 (success gen 15). Ref: counterbalanced jib 0.95 on every variation | Yes: lifting eye, crane mast with pivot anchor, 200 N·m motors; old brief is the `tall-platform` level | The reference fails `tall-platform`. The improvement test margin is thin |
| gap-bridge | Gap Bridge | evolution + ref | 50 gens: s1 0.881 → 0.983 (success gen 38); s2 0.521 → 0.984 (success gen 24). Ref: 26 kg king-post truss 0.964 | Yes: success needs a bridge of 30 kg or less; economy term normalised 80 → 20 kg | On s2 the fittest individual is not a success (block still moving at 0.22 m/s, limit 0.2) |

### locomotion (10)

| id | title | proof | evidence | redesigned today | notes |
|---|---|---|---|---|---|
| loco-descent | Soft Cliff Descent | reference | Ref: sprung cart, all 5 variations, peak 116 m/s² under the 180 limit. Evolution on the current spec: 20 gens 0.102 → 0.490, not solved. Proof run (pre-redesign spec): 0.102 → 0.719, no success | Yes: peak-acceleration limit 60 → 180 m/s²; landing curve 60–300; 1 m drops removed | Easier. The rigid cart fails the landing limit |
| loco-gaps | Gap Crossing | reference | Ref: 3.3 m chassis, two wheels, 0.946, all 5 variations. Evolution 20 gens: s1 0.200 → 0.233; s2 0.165 → 0.457; no success. Proof run s1 0.200 → 0.244, no success | No | The `chasm` level (1.2 / 1.6 / 2.0 m gaps) is not met by the reference (0.736). Seed-dependent |
| loco-lunar | Lunar Rover | reference | Ref: 2WD cart, 35.3 m vs 16 m, fitness 0.870, all 4 variations. Evolution: 10 gens 0.160 → 0.336; proof run 0.160 → 0.527, no success | No | The reference tumbles (penalised, not failed) |
| loco-rough | Rough Terrain Traverse | reference | Ref: light cart, 33.5 m vs 14 m, fitness 0.997, all variations. Evolution: 10 gens 0.182 → 0.296; proof run 0.182 → 0.300, no success | No | Weak climb |
| loco-slippery | Slippery Roller Floor | reference | Ref: light wheel cart, 15.1 m, fitness 0.853, success in all variations. Evolution on the 6° bed: 20 gens s1 0.159 → 0.474, s2 0.141 → 0.299; proof run 0.159 → 0.717, no success | Yes: bed slope 6° → 3°; distance scale 13 → 18 m | Easier. Current-spec evolution: 0.115 → 0.342 (20 gens), not solved |
| loco-slope | Steep Slope Ascent | evolution | 8 gens: s1 0.645 → 1.000 (success gen 2) | No | High gen-0 fitness; quick run only; no reference |
| loco-stairs | Stair Climber | reference | Ref: light cart climbs onto the landing, 0.973; robust 0.974. Evolution 8 gens 0.061 → 0.132; proof run 0.061 → 0.069, no success | No | The two GA records conflict (see records) |
| loco-limbo | Limbo Run | evolution | Proof run: 0.321 → 0.828, success. Earlier 10 gens 0.321 → 0.466, no success | No | Single proof-run success, not reproduced by an earlier run. No reference |
| loco-stepping-stones | Wobbly Stepping Stones | evolution | Proof run: 0.197 → 0.914, success. 20 gens s1 0.197 → 0.424, s2 0.188 → 0.452, no success | No | Single proof-run success that the 20-gen runs did not reproduce. No reference |
| loco-tunnel | Winding Duct | evolution | Proof run: 0.076 → 0.917, success. 8 gens 0.076 → 0.194, no success | No | Single proof-run success. No reference |

### handling (10)

| id | title | proof | evidence | redesigned today | notes |
|---|---|---|---|---|---|
| handling-fragile-cargo | Fragile Delivery | evolution | Proof run: 0.046 → 0.774, success. 20 gens s1 0.046 → 0.747, no success | No | Single proof-run success that the 20-gen run did not reproduce. No reference |
| handling-irregular-lift | Awkward Bracket Lift | reference | Ref: levelled spreader hoist slung from both eyes, 0.93 on every variation. Evolution 20 gens 0.239 → 0.483, no success | Yes: two lifting eyes (pin / sling only); envelope extended to the floor | Champion lifts the bracket to 1.8 m, upside down |
| handling-pick-place | Pick and Place | reference | Ref: pedestal arm roped to the eye, 1.000 on every variation. Evolution on the redesign (seeds 1 / 2 / 3): 0.097 → 0.251, 0.095 → 0.169, 0.097 → 0.283; no success | Yes: lifting eye; gentle-carry rule (0.25 penalty above 2.5 m/s or 0.8 rad tilt); envelope ±1.3 m | A first redesign was solved by a gen-0 random catapult (box tipped into the tray); kept as a regression test |
| handling-pit-extract | Pit Extraction | evolution + ref | Evolution on the redesign (20 × 32, s1): 0.054 → 0.751, success at gen 20. Ref: 1 m pusher cart 0.994 | Yes: sloped pit sides from convex pieces; plain distance objective | Success only in the last generation. Proof run (pre-redesign terrain): 0.025 → 0.065, no success |
| handling-platform-transfer | Gap Transfer | reference | Ref: bridge pinned across the lips and a ram, 0.882. Evolution on the redesign: 0.099 → 0.530 (1 delivered), no success | Yes: anchored (rear deck and lips); deck B 6 cm lower; items moved to the gap; lead weight 1 | Flush bridges snag; a 2 cm step down is reliable |
| handling-retrieve-alcove | Alcove Retrieval | evolution + ref | Evolution on the redesign (20 × 32, s1): 0.161 → 0.978, success from gen 10. Ref: slider probe roped to the ring 0.983 | Yes: pull ring on the puck; shelf zone; low envelope | Proof run (pre-redesign): 0.061 → 0.100, no success |
| handling-sort-mass | Weigh-Gate Sorter | reference | Ref: passive pre-loaded plate on the chute-end pivot, 1.000 on all 5 variations. Evolution on the redesign (20 × 32, s1): 0.387 → 0.642 (3 right, 1 wrong), no success | Yes: 20° chute, parcel friction 0.3, 1 m gap, run-out ramp, release-order and mass jitter | Earlier pre-redesign 20 gens: 0.253 → 0.403 |
| handling-sort-size | Size Sorter | evolution | 20 gens s1 0.697 → 1.000 (success gen 4, nominal); s2 0.387 → 0.695, no success | No | Nominal only: the s1 champion scores 1.0 on 3 of 5 variations (robust mean 0.876). No reference |
| handling-stack | Block Stacker | evolution + ref | Evolution on the redesign (20 × 32, s1): 0.174 → 1.000, success from gen 10. Ref: pillar arm roped to block 2, 0.984 | Yes: two blocks, one either side of the pillar; lifting eye on block 2 | Proof run (pre-redesign, three blocks): 0.016 → 0.091, no success |
| handling-steady-hold | Steady Hold | reference | Ref: prismatic hoist pinned to both lugs, 0.991 (worst 0.982). Evolution on the redesign: 0.114 → 0.322, no success | Yes: two lifting lugs; pillar lowered to 0.4 m; maxPower 800 → 2000 W | Easier: at 800 W a servo hoist collapses under the 6 N·s shove |

### transmission (10)

| id | title | proof | evidence | redesigned today | notes |
|---|---|---|---|---|---|
| trans-around-obstacle | Over the Wall | reference | Ref: two arched side-rod frames quartered 90°, 1.0 on every variation. Evolution 20 gens 0.158 → 0.256, no success | No | Weak climb |
| trans-crank-lift | Crank Lift | evolution + ref | 20 gens 0.074 → 0.938, success gen 10 (identical after the physics change). Ref: crank + coupler + walking beam, 0.73 | Yes: overhead beam pivot (0.45, 1.5); envelope top 1.7 → 2.0 m | The evolved champion is degenerate: it turns the input only 2.9 rad |
| trans-intermittent | Indexing Drive | evolution | 20 gens 0.376 → 0.978, success gen 7 | No | Run predates the welded-compound physics change. No reference |
| trans-lever-press | Lever Press | evolution | 20 gens 0.285 → 1.000, success gen 3 | No | Run predates the physics change. No reference |
| trans-linear-to-rotary | Piston to Flywheel | evolution + ref | 20 gens 0.036 → 1.000, success gen 17 (after the physics change; 0.036 → 0.975, success gen 8 before). Ref: slider-crank 1.0 on every variation | No | — |
| trans-reciprocator | Reciprocating Ram | evolution | 20 gens 0.831 → 1.000, success gen 1 | No | Easy: the generator's crank and rod nearly solve it at gen 0. Run predates the physics change. No reference |
| trans-reduction | Precise 4:1 Reduction | reference | Ref: plain 0.1 / 0.4 m friction pair, 0.994 on every variation. Evolution 20 gens: s1 0.138 → 0.539, s2 0.000 → 0.218; re-verify 0.154 → 0.640; no success | No spec change (the wheel-pair connectivity fix is in genome code) | Evolution finds linkages only |
| trans-reverser | Direction Reverser | reference | Ref: two equal friction wheels, one welded to each hub, ratio −0.999992 on every variation. Evolution 20 gens 0.037 → 0.546, no success; proof run 0.132 → 0.196, no success | No | The two GA records start from different gen-0 values (see records) |
| trans-speed-up | Gear Up | reference | Ref: 3.25:1 friction pair, 0.836 on every variation. Evolution 20 gens: s1 0.035 → 0.261, s2 0.226 → 0.455; proof run 0.035 → 0.338; no success | No spec change | Evolution finds linkages only (ratio 1.4 / 2.4) |
| trans-twin-pistons | Anti-Phase Twin Pistons | reference | Ref: crank-driven rigid lever with two fixed-length rods, 7.33 strokes, phase error 0.021, 0 failed variations. Evolution 20 gens 0.000 → 0.823; proof run 0.000 → 0.924; no success | No | — |

### civil (9)

| id | title | proof | evidence | redesigned today | notes |
|---|---|---|---|---|---|
| civil-cantilever | Cliff Cantilever | reference | Ref: one welded 3.4 m shelf off the high anchor, reach 7.85–8.1 m, 0.96–0.97 on all variations. Evolution 20 gens 0.049 → 0.412; proof run 0.049 → 0.655; no success | No | Test added in Part 6. Earlier record "no reference" is out of date |
| civil-deployable-bridge | Deployable Bridge | reference | Ref: two-leaf servo-folded bridge, success on every variation (mean 0.89). Evolution on the 2 m default: 20 gens 0.012 → 0.088, no success | Yes: default gap 3 → 2 m; 3 m is the new `wide-gap` level; buffer wall; wider target zone | The reference fails `wide-gap`. Easier default |
| civil-even-pads | Even Footing | reference | Ref: four sprung plate legs under a rigid top, evenness 0.61–0.73, success on every variation; a do-nothing machine fails. Evolution on the redesign: 0.154 → 0.318, no success. Before the redesign (20 gens): 0.176 → 0.344 | Yes: envelope min y 0.15 → 0.0; prismatic joints allowed; slab x jitter ±0.25 → ±0.15 m; pad height jitter ±0.02 → ±0.01 m | The GA has not found the sprung-leg frame. Easier |
| civil-folding-mast | Folding Mast | reference | Ref: telescoping mast, peak 2.58 m, packed at the end, fitness 1.0 on 3 gravity variations. Evolution 20 gens 0.105 → 0.168, no success | No | Proof run gen-0 value (0.080) does not match the recorded 0.105 |
| civil-impact-barrier | Crash Cushion | reference | Ref: damped sliding ram on an anchored rail, boulder stopped before the vase, 0.92–0.97 on all 5 variations. Evolution 20 gens 0.281 → 0.786, no success (champion 24.7 kg vs 15 kg); proof run 0.281 → 0.914, no success | Yes: objective replaced by peak boulder-barrier contact force (must stop short of x = 1.4 m) | Needs a barrier of 15 kg or less |
| civil-light-tower | Lightweight Tower | reference | Ref: 7 kg welded T-column, 0.975 on every variation. Evolution 20 gens 0.119 → 0.413 before the physics change, 0.119 → 0.420 after; no success | Yes: stepping-stone objective (cap height at 1.4 s, weight 0.75) | The champion holds the cap at 1.9 m |
| civil-off-centre-load | Off-Centre Load | evolution + ref | 20 gens 0.163 → 0.973, success gen 4 (before the physics change); 0.163 → 0.937, success gen 13 (after). Ref: pinned A-frame + prop 0.996 | Yes: deck lugs and footings take pins and struts only | Was solved by one welded column before the fix |
| civil-uneven-gap | Uneven Gap | reference | Ref: sloped deck with sill and stop plate, fitness 0.85–0.88 with the block held. Evolution 20 gens 0.627 → 0.775, no success; proof run 0.627 → 0.843, no success | Yes: economy term gated on the wheel passing mid-span; build envelope min x −0.3 → −1.5 m | GA figures predate the envelope change. Easier |
| civil-wind-tower | Wind-Braced Mast | evolution | 20 gens 0.075 → 0.988, success gen 8 | No | Run predates the physics change. No reference |

### energy (10)

| id | title | proof | evidence | redesigned today | notes |
|---|---|---|---|---|---|
| energy-cost-of-transport | Frugal Traveller | evolution | 20 gens 0.374 → 1.000, success; re-check 4 gens 0.374 → 0.956, success (robust 0.961) | No | No reference |
| energy-counterweight-crane | Counterweight Crane | evolution | 20 gens 0.722 → 0.927, success (not at gen 0); re-check 0.877, success (robust 0.459) | No | High gen-0 fitness; weak robust score. No reference |
| energy-efficient-lift | Efficient Hoist | reference | Ref: 6 kg ground jack on a vertical prismatic, lift 1.29 m, efficiency 0.61–0.71, 3 variations. Evolution on the redesign: 0.005 → 0.424, no success; proof run 0.005 → 0.451, no success | Yes: efficiency threshold 0.6 → 0.55; lug clearance and hold requirement described | Easier threshold |
| energy-flywheel | Flywheel Smoothing | reference | Ref: heavy wheel welded to the hub, 0.98 on every variation. Evolution 20 gens (post physics change): s1 0.660 → 0.802, robust 0.768; s2 0.671 → 0.792; no success | Yes: CV measured over the running phase only; success CV < 0.18 (was 0.12); steady normalise 0.12 | Easier. The drive servo's speed-ripple floor is about 0.15 |
| energy-power-climb | 40-Watt Hill Climb | evolution + ref | s2 20 gens 0.389 → 0.812, success (after the change). s1 20 gens 0.014 → 0.687, no success. Proof run s1 0.014 → 1.000, success. Ref: light cart 1.0 | Yes: 3 m, 6° lead-in ramp before the 15° slope | Single-seed success. The proof run disagrees with the s1 record (see records) |
| energy-regenerative | Regenerative Drop | reference | Ref: 2.4 m see-saw on fulcrum B, recovered 0.79–0.86 on all 4 variations, riser up to 1.18 m. Evolution on the redesign (20 gens, s1): 0.086 → 0.651, no success | Yes: full redesign (guides 2.1 m apart, roller feet, four fulcrums, drop 0.5 m) | Fails if the lever is thinner than 0.08 m or heavier than 60 kg/m². Earlier pre-redesign 0.0007 → 0.270 |
| energy-slow-release | Slow Release | evolution | 20 gens 0.321 → 0.949, success; re-check 4 gens 0.168 → 0.318, no success | No | Success predates the physics change and did not reproduce in the short re-check. No reference |
| energy-store-spring | Wind and Hold | reference | Ref: two 0.44 m plate jacks at 0.7 for 14 s, stores 176.6 J (150 J needed) on all 4 variations. Evolution on the redesign (20 gens): 0.086 → 0.303, no success; proof run 0.087 → 0.485, no success | Yes: ballast lifting lug; hoist joint gets a 230 N coulomb brake | Spec title is "Wind and Hold" (the earlier file said "Wind and Latch") |
| energy-transmission-efficiency | Efficient Transmission | evolution + ref | s1 20 gens 0.015 → 0.827, success (after the power gate). Ref: twin quartered coupling rods 1.0 | Yes: power objective is 0 until the output has turned 10 rad (closes a rocking-linkage loophole) | Not robust: evolved champion scores 0.295 across variations |
| energy-vibration | Vibration Killer | reference | Ref: 1.1 kg plate on a 0.2 m arm welded to the rotor hub, fitness 1.0 on 4 variations. Evolution: proof run 0.418 → 0.909, no success; 20 gens before the physics change 0.250 → 0.517 | No | Balance mass matters: 1.1 kg works; 2.2 kg overshoots (shake 0.34 m/s); 0.85–0.92 kg leaves 0.05–0.06 m/s |

### dexterity (10)

| id | title | proof | evidence | redesigned today | notes |
|---|---|---|---|---|---|
| dexterity-ball-course | Pegboard Ball Run | evolution + ref | s2 20 gens 0.264 → 1.000, success (after the change). s1 20 gens 0.270 → 0.320 (re-check), no success. Ref: strut-raised ramp, 1.0 nominal; all variations succeed (fitness 0.962) | Yes: wall 1.2 → 1.5 m; contact term replaced by a clearance objective | Single-seed success. The proof run's gen-0 value (0.218) matches no record |
| dexterity-carry-upright | Keep It Upright | evolution | 20 gens 0.065 → 0.827, success; re-check 4 gens 0.063 → 0.224 | No | Re-check too short to confirm. No reference |
| dexterity-catch | Soft Catch | evolution + ref | 20 gens s1 0.193 → 1.000, success (13 % of final pop). Proof run 0.193 → 1.000, success. Post-physics re-check 0.193 → 0.374, no success; s2 0.189 → 0.228 (flat). Ref: passive tray, nominal | Yes: new "cradled" objective (seconds in the catch zone) | Not reliable. The post-physics re-check disagrees with the main and proof runs (see records) |
| dexterity-narrow-opening | Through the Hatch | evolution | s2 20 gens 0.155 → 0.995, success (robust 0.60). s1 20 gens 0.074 → 0.254 (re-check), no success. Proof run s1 0.074 → 0.928, success | Yes: default sill 0.25 → 0.12 m (0.25 m is the new `high-sill` level) | Single-seed evolution success. No reference. Proof-run gen-0 matches the redesigned spec |
| dexterity-open-door | Hold the Flap Door | evolution | Proof run: 0.139 → 1.000, success. 20 gens s1 0.167 → 0.585, no success (door held 2.3 s of 3 s) | No | Single proof-run success not reproduced by the 20-gen run. No reference |
| dexterity-rotate-object | Stand It Up | evolution | 20 gens 0.0005 → 0.640, success; re-check 4 gens 0.001 → 0.009 | No | Re-check too short to confirm. No reference |
| dexterity-separate-hooks | Unhook the Latch | evolution | Proof run: 0.124 → 0.899, success. 20 gens s1 0.056 → 0.238, no success (separation 0.66 m) | No | Single proof-run success. No reference |
| dexterity-sliding-latch | Set the Sliding Latch | reference | Ref: position-servo pusher drives the bolt to 0.40 m and it stays latched on every variation; the do-nothing machine fails. Evolution (before the redesign, with the spring): 0.193 → 0.455, no success | Yes: return spring removed (stiffness 0); variation now on viscous load 1–3 | GA not rerun on the current spec |
| dexterity-turn-handle | Crank the Handle | reference | Ref: motor-driven friction wheel on the wall mount, 8.8 turns, fitness 1.0, success on all 4 variations and the stiff level. Evolution on the redesign (20 × 32, s1): 0.058 → 0.612, no success | Yes: 0.5 m drum crank with 0.4 m arm inside its rim; mount moved to the wall (0.05, 0.66) | The solution is one wheel with one motor, so the redesign is easier than the original |
| dexterity-two-controls | Lever, Then Button | evolution | 20 gens 0.167 → 0.986, success; re-check 4 gens 0.167 → 0.167 | No | Re-check too short to confirm. No reference |

### robotics (10)

| id | title | proof | evidence | redesigned today | notes |
|---|---|---|---|---|---|
| robo-actuator-loss | Limp Home | evolution | Proof run: 0.028 → 1.000, success. 20 gens s1 0.028 → 0.560, no success | No | Robust: DQ in 1 of 4 variations, so the success is nominal only. No reference |
| robo-balance-platform | Ship Deck Balance | reference | Ref: braced light tower (0.86 m foot), balanced 18 / 18 s, fitness 0.964 on all 4 variations. Evolution on the current spec: s1 0.048 → 0.317, no success; s2 0.056 → 0.375 before the final height-objective change | Yes: height threshold 70 → 50 cm; deck friction 0.7 → 0.9; lips 8 → 12 cm; last phase softened; success is "balanced ≥ 5 of the last 6 s" | `rough-sea` level has no reference |
| robo-crawler | Crawl Space Robot | evolution | 20 gens 0.173 → 0.742, success (22 % of final pop); robust 0.756 | No | Re-check 4 gens 0.173 → 0.321, no success. No reference |
| robo-hopper | Hopping Robot | reference | Ref: spring-leg pump hopper, 22 hops, 3.2 m, fitness 0.577 nominal, 2.8–3.3 m on the variations. Evolution on the redesign (20 gens, s1): 0.131 → 0.573, no success | Yes: success 10 → 2.5 m; normalisation 14 → 12 m; hops 15 → 25 | Easier. Pre-redesign 20 gens: 0.112 → 0.479 |
| robo-obstacle-course | Mixed Obstacle Course | reference | Ref: 0.38 m-wheel cart finishes the course, 0.93 on every variation. Evolution 20 gens 0.116 → 0.157, flat, no success | No (reference notes only) | Random wheels too small (stalls at the 28 cm log). Champions are invalid under robust evaluation |
| robo-passive-walker | Passive Dynamic Walker | reference | Ref: rimless wheel (10 spokes) with a hanging 9 kg torso: 15.9 m, 64 steps, all variations succeed. Evolution on the current spec (20 gens, s1): 0.080 → 0.336, no success. Evolution on the Part 5 spec reached success at nominal (0.194 → 0.714, fragile) | Yes: success 8 → 4 m and steps 10 → 12; distance and posture scales; envelope floor −0.3 m | The earlier 1.5 m / 10-step success was superseded |
| robo-self-righting | Self-Righting Robot | evolution | 20 gens 0.828 → 0.993, success (34 % of final pop); robust 0.729 (worst 0.067); re-check 4 gens 0.563 → 0.667 | No | Not solved at gen 0. No reference |
| robo-sensor-docking | Sensor Docking | reference | Ref: distance ray + Schmitt trigger, 0.997 on every variation and the `tight` level. Evolution on the redesign (20 gens, s1): 0.753 → 0.800, no success (robust 0.546) | Yes: new "at-rest" objective (within 1.5 m, speed under 0.1 m/s) | Nominal is solvable open-loop by design; only robust evaluation tests sensing. Pre-change fitness saturated at 1.000 without success |
| robo-shape-shifter | Shape-Shifter | reference | Ref: cart with a sequenced folding mast, 1.0 on every variation. Evolution on the redesign (20 gens): 0.288 → 0.363, no success | Yes: "peak reach after the passage" objective | Random machines rarely raise anything after driving |
| robo-walker | Legged Walker | reference | Ref: planar biped, 8.08 m, mean COM 0.643 m, success nominal and in the `tall` level. No GA record | No | Robust not met (mean 0.672; some variations fail). The gait is chaotic: rounding to 3–4 decimals drops it to 2.4 m, so full-precision values are kept |

### automation (10)

Group C names challenges by file name. Mapping: assemble → auto-peg-in-hole, elevator → auto-elevator-cycle, transfer →
auto-platform-transfer. The others are `auto-<file name>`, except counter, whose spec id is `auto-counter` and whose
file is `counter.ts`.

| id | title | proof | evidence | redesigned today | notes |
|---|---|---|---|---|---|
| auto-corner | Round the Corner | reference | Ref: wedge slide + run-out flap + gantry pusher, fitness 0.987. Evolution 40 gens (s1) 0.107 → 0.125, no success; campaign 1 (before the physics change) s1 0.012 → 0.500, no success | No (notes only) | Sensitive: the reference solves 3 of 8 variations |
| auto-counter | Token Counter | reference | Ref: a level beam from the chute-lip pivot, 8 tokens counted with an exact reading. Evolution on the redesign (20 gens): s1 0.607 → 0.958; s2 0.001 → 0.689; s3 0.454 → 0.980. GA success is not recorded | Yes: light pawl; hood and shroud; window level with the chute lip; 0.7 m gap | GA success status is not recorded. Fitness only |
| auto-distributor | Three-Way Distributor | evolution | 20 gens s1 0.722 → 1.000, success gen 5 (16 % of pop); re-verified on the current physics 1.000 (19 %) | No | High gen-0 fitness from chaotic deflectors. No reference |
| auto-elevator-cycle | Elevator Cycle | reference | Ref: servo ram pinned to the carriage lug, 1.8 s down / 1.2 s up, 5 / 5 cans delivered, fitness 1.0. Evolution on the redesign (20 gens, s1): 0.043 → 0.159 (one full stroke, nothing delivered), no success | Yes: redesigned as a 3 s takt cycle, drive on a servo ram pinned to the carriage; graded stroke shaping; drive mount takes a slider or crank | Undriven ram: 0 |
| auto-feeder | Magazine Feeder | reference | Ref: reciprocating servo pusher (0.8 s / 0.7 s), 6 fed on takt, fitness 1.0. Evolution on the redesign (20 gens, s1): 0.0006 → 0.064, no success. Pre-redesign s3 40 gens 0.051 → 0.730 (4 of 6 fed); proof run 0.006 → 0.106 | Yes: new lift objective; reciprocating pusher; description corrected | Earlier hand-built throw was chaotic in phase; not kept |
| auto-orient | Blank Orienter | reference | Ref: three 0.4 m motor-driven levers tip all blanks upright, 3 / 3, fitness 1.0; undriven levers 0. Evolution on the redesign (20 gens, s1): 0.0055 → 0.341 (1 of 3). Pre-redesign s2 40 gens 0.003 → 0.670 (2 of 3); proof run 0.057 → 0.339 | Yes: pivot mounts in bench slots; three levers | — |
| auto-peg-in-hole | Peg in Hole | reference | Ref: slow servo pusher plus a stop wall past the socket, seated about 5.8 s, fitness about 0.98; pusher alone tips over. Evolution on the redesign (seeds 1 / 2 / 3): 0.079 / 0.046 / 0.030, no success. Pre-redesign s1 20 gens 0.265, no success; proof run 0.004 → 0.119 | Yes: slide-and-drop; rough-handling rule (no credit above 3 m/s or 0.5 rad tilt) | Lucky-throw champion now scores −0.25 |
| auto-platform-transfer | Moving-Platform Transfer | evolution | 40 gens s1 0.178 → 0.961, success from gen 17 (19 % of pop at gen 40) | No (notes only) | No reference |
| auto-spacing | Takt Feeder | reference | Ref: two-pin escapement with an open-loop release schedule, fitness 0.83, on-takt 0.937, 6 delivered. Evolution s1 40 gens 0.447 → 0.716, no success (on-takt 0.874 of 0.9) | No (notes only) | — |
| auto-untangle | Untangle the Castings | evolution | 20 gens s1 0.372 → 1.000, success (13 % of pop); re-verified 1.000 at 12 gens (22 %) | No | Success generation not recorded. No reference |

### precision (10)

Group C names challenges by file name. Mapping: camProfile → prec-cam-profile, comTrace → prec-com-trace, gimbal →
prec-level-platform, holdAngle → prec-hold-orientation, indexing → prec-indexing, isolation → prec-vibration-isolation,
pressForce → prec-contact-force, speed → prec-constant-speed, stage → prec-stage-position, sync → prec-sync.

| id | title | proof | evidence | redesigned today | notes |
|---|---|---|---|---|---|
| prec-cam-profile | Rise–Dwell–Return | reference | Ref: 12-step sequenced rocker, 0.88. Evolution s1 20 gens 0.111 → 0.346, no success; re-verify 0.080 → 0.243 (8 gens) | Changed in group C's first campaign (undated): default success relaxed to RMS < 1.5 cm; the old condition is the `precise` level | Easier default. Whether the reference meets `precise` is not recorded |
| prec-com-trace | Harmonic Tracer | evolution | 20 gens s1 0.834 → 1.000, success (53 % of pop); re-verified 1.000 at 8 gens | No | Default circle is easy; the figure-eight level is the hard one. No reference |
| prec-constant-speed | Constant-Speed Feed | reference | Ref: two-wheel cart with welded flywheel weights, 0.984, rms 0.012 m/s, on-speed 1.00. Evolution s1 20 gens 0.680 → 0.873, no success | No (notes only) | — |
| prec-contact-force | Force-Controlled Press | reference | Ref: series-elastic ram, 0.95. Evolution s1 20 gens 0.000 → 0.420, no success; s2 0.004 → 0.323 | Changed (undated): coarse force objective normalise 105 → 10 N; description explains compliance | No force sensor or torque-mode motor |
| prec-hold-orientation | Hold the Vane | reference | Ref: 1 m lever, 3-step sequence, 0.87. Evolution s2 20 gens 0.197 → 0.420, no success; re-verify s1 0.220 → 0.434 (8 gens) | Changed (undated): success uses settled RMS outside 1 s transient windows | — |
| prec-indexing | Index Turret (Geneva Drive) | reference | Ref: crank kicker plus gravity detent, fitness 0.913; 7 of 8 variations solve. Evolution s1 40 gens 0.006 → 0.093, no success; campaign 1 s1 20 gens 0.230 → 0.552, no success | No (notes only) | The two s1 records start from different gen-0 values (see records) |
| prec-level-platform | Ship's Gimbal | reference | Ref: tilt-sensor levelling loop, 0.967, rms tilt 0.005 rad. Evolution s1 20 gens 0.145 → 0.286, no success | No (notes only) | — |
| prec-stage-position | Positioning Stage | evolution + ref | Evolution s1 30 gens 0.000 → 1.000, success from gen 18 (25 % at gen 30). Campaign 1 (before the physics change) s1 20 gens reached 0.9945, success (6 % of pop). Ref: prismatic ram on a welded column, 0.995 | No (notes only) | An 8-gen re-verify did not solve it (0.373); the 30-gen run did |
| prec-sync | Synchronised Wheels | reference | Ref: free friction idler between the two rims, 1.00. Evolution s2 20 gens 0.101 → 0.250, no success; s1 0.218 | Changed (undated): phases measured from scoring start; speed match requires wheel A to turn; new drive objective | An earlier "jam both wheels" exploit is closed |
| prec-vibration-isolation | Vibration Isolation Mount | reference | Ref: soft guided spring deck, 0.90. Evolution s1 20 gens 0.220 → 0.633, no success; s2 0.208 → 0.323 | Changed (undated): settle time 1 → 3 s; default relaxed; the 0.012 m/s condition is the `precise` level | Easier default |

### experimental (10)

| id | title | proof | evidence | redesigned today | notes |
|---|---|---|---|---|---|
| exp-changing-world | Shifting World | reference | Ref: 2WD big-wheel cart, 150 N·m, solves nominally. Evolution s1 20 gens 0.110 → 0.385, no success | No | Reference fails variation 3 |
| exp-damage | Battle Damage | evolution + ref | s2 30 gens 0.289 → 1.000, success from gen 6; s1 30 gens 0.053 → 0.625, no success. Ref: 4WD cart with four coaxial pins per wheel, succeeds with two joints broken | No | Breaking a weld between overlapping parts can make a candidate invalid (`penetration`): 6 of 60 random genomes |
| exp-disturbances | Shove Test | evolution | 20 gens s1 0.365 → 0.993, success (69 % of pop); re-verify 0.686 at 8 gens (22 %) | No | No reference |
| exp-high-gravity | Heavy World (3 g) | evolution | 20 gens s1 0.039 → 0.9995, success from gen 1 (69 % of pop); re-verify 0.893 at 8 gens (72 %) | No | Possibly too easy at the default level. No reference |
| exp-minimal-carrier | Featherweight Carrier | reference | Ref: 0.8 m beam with two 0.12 m driven wheels, 8 m, area 0.12 m² (test: meets the ultralight limit). Evolution s1 40 gens 0.094 → 0.780, no success (area 0.385 m² vs the 0.35 m² limit) | No (notes only) | Area limits recorded as 0.35 m² (GA) and 0.2 m² (reference note); not reconciled |
| exp-multitask | Two Jobs, One Machine | reference | Ref: 0.45 m-wheel cart rams the crate twice, then climbs over it, fitness above 0.95. Evolution s1 20 gens 0.275 → 0.525, no success; re-verify 0.527 at 8 gens | Description sentence only (undated) | — |
| exp-procedural | Procedural Gauntlet | reference | Ref: 2WD big-wheel cart, all 8 variations succeed. Evolution s1 30 gens 0.105 → 0.169, flat at 3.4 m (campaign 2); campaign 1 s1 20 gens 0.105 → 0.395, no success | No | The two GA records conflict (see records) |
| exp-three-parts | Three-Part Challenge | reference | Ref: plate plus two 0.35 m wheels, one driven, fitness above 0.8. Evolution s1 40 gens 0.149 → 0.413, no success (9.8 m of 12); campaign 1 s1 20 gens 0.149 → 0.471 | No | The two GA records conflict (see records) |
| exp-three-routes | Under, Through or Over | evolution | 20 gens s1 0.470 → 1.000, success (59 % of pop); re-verify 0.906 at 8 gens (75 %) | No | No reference |
| exp-vibrobot | Vibrobot (passive joints only) | evolution | 20 gens s1 0.301 → 0.981, success (66 % of pop); re-verify 0.869 at 8 gens (9 %) | No | No reference |

## 3. Proven by reference only (evolution has not yet solved)

These 57 challenges have a passing hand-built reference test and no recorded GA success on the current spec. Column
"best recorded GA first → last" is the highest final fitness across all recorded GA runs for that id, so it can come from
an earlier version of the spec; the run and spec version are given. The 40-generation proof run is labelled "proof run".

| id | title | best recorded GA first → last | run and spec version |
|---|---|---|---|
| loco-descent | Soft Cliff Descent | 0.102 → 0.719 | proof run, pre-redesign spec (current spec 0.102 → 0.490, 20 gens) |
| loco-gaps | Gap Crossing | 0.165 → 0.457 | seed 2, 20 gens, current spec (s1 0.200 → 0.233) |
| loco-lunar | Lunar Rover | 0.160 → 0.527 | proof run, current spec |
| loco-rough | Rough Terrain Traverse | 0.182 → 0.300 | proof run, current spec |
| loco-slippery | Slippery Roller Floor | 0.159 → 0.717 | proof run, pre-redesign 6° slope (current spec 0.115 → 0.342, 20 gens) |
| loco-stairs | Stair Climber | 0.061 → 0.132 | 8 gens, earlier physics (proof run 0.061 → 0.069 conflicts) |
| handling-pick-place | Pick and Place | 0.097 → 0.283 | seed 3, current spec (generation count not stated; seeds 1–3 in the redesign) |
| handling-irregular-lift | Awkward Bracket Lift | 0.239 → 0.483 | seed 1, 20 × 32, current spec |
| handling-sort-mass | Weigh-Gate Sorter | 0.387 → 0.642 | seed 1, 20 × 32, current spec |
| handling-platform-transfer | Gap Transfer | 0.099 → 0.530 | seed 1, 20 × 32, current spec |
| handling-steady-hold | Steady Hold | 0.114 → 0.322 | seed 1, 20 × 32, current spec |
| trans-around-obstacle | Over the Wall | 0.158 → 0.256 | seed 1, 20 gens |
| trans-reduction | Precise 4:1 Reduction | 0.154 → 0.640 | seed 1, 20 gens, after the physics change |
| trans-reverser | Direction Reverser | 0.037 → 0.546 | seed 1, 20 gens (proof run 0.132 → 0.196 conflicts) |
| trans-speed-up | Gear Up | 0.035 → 0.338 | proof run, current spec (20 gens 0.035 → 0.261) |
| trans-twin-pistons | Anti-Phase Twin Pistons | 0.000 → 0.924 | proof run, current spec (20 gens 0.000 → 0.823) |
| civil-cantilever | Cliff Cantilever | 0.049 → 0.655 | proof run, current spec (20 gens 0.049 → 0.412) |
| civil-deployable-bridge | Deployable Bridge | 0.012 → 0.088 | 20 gens, current 2 m default |
| civil-even-pads | Even Footing | 0.176 → 0.344 | 20 gens, pre-redesign (current spec 0.154 → 0.318) |
| civil-folding-mast | Folding Mast | 0.105 → 0.168 | 20 gens, current spec (proof run gen 0 disagrees) |
| civil-impact-barrier | Crash Cushion | 0.281 → 0.914 | proof run (its gen 0 matches the redesigned objective); 20 gens 0.281 → 0.786 |
| civil-light-tower | Lightweight Tower | 0.119 → 0.420 | 20 gens, after the physics change |
| civil-uneven-gap | Uneven Gap | 0.627 → 0.843 | proof run (gen 0 matches the redesigned spec); 20 gens 0.627 → 0.775 |
| energy-efficient-lift | Efficient Hoist | 0.005 → 0.451 | proof run; current spec 20 gens 0.005 → 0.424 |
| energy-flywheel | Flywheel Smoothing | 0.660 → 0.802 | 20 gens, after the physics change, current spec |
| energy-regenerative | Regenerative Drop | 0.086 → 0.651 | 20 gens, current spec (lever with foot eyes) |
| energy-store-spring | Wind and Hold | 0.087 → 0.485 | proof run (gen 0 matches the redesigned spec); current spec 20 gens 0.086 → 0.303 |
| energy-vibration | Vibration Killer | 0.418 → 0.909 | proof run, after the physics change |
| dexterity-sliding-latch | Set the Sliding Latch | 0.193 → 0.455 | 20 gens, before the spring was removed |
| dexterity-turn-handle | Crank the Handle | 0.058 → 0.612 | 20 gens, current spec (0% success; a second run gave 0.54) |
| robo-balance-platform | Ship Deck Balance | 0.056 → 0.375 | seed 2, 20 gens, before the final height-objective change (current spec seed 1 0.048 → 0.317) |
| robo-hopper | Hopping Robot | 0.131 → 0.573 | 20 gens, current spec |
| robo-obstacle-course | Mixed Obstacle Course | 0.116 → 0.157 | 20 gens, seed 1 (flat) |
| robo-passive-walker | Passive Dynamic Walker | 0.194 → 0.714 | 20 gens on the Part 5 spec, nominal success (fragile); current spec 0.080 → 0.336 |
| robo-sensor-docking | Sensor Docking | 0.753 → 0.800 | 20 gens, current spec (pre-change 0.697 → 1.000 saturated, no success) |
| robo-shape-shifter | Shape-Shifter | 0.346 → 0.418 | 20 gens, before the redesign (current spec 0.288 → 0.363) |
| robo-walker | Legged Walker | no GA record | — |
| auto-corner | Round the Corner | 0.012 → 0.500 | campaign 1 s1, 20 gens, before the physics change (campaign 2 s1 40 gens 0.107 → 0.125 conflicts) |
| auto-counter | Token Counter | 0.454 → 0.980 | seed 3, 20 gens, current spec (success not recorded) |
| auto-elevator-cycle | Elevator Cycle | 0.043 → 0.159 | seed 1, 20 gens, current spec |
| auto-feeder | Magazine Feeder | 0.051 → 0.730 | seed 3, 40 gens, before the redesign (current spec 0.0006 → 0.064) |
| auto-orient | Blank Orienter | 0.003 → 0.670 | seed 2, 40 gens, before the redesign (current spec 0.0055 → 0.341) |
| auto-peg-in-hole | Peg in Hole | 0.101 → 0.265 | campaign 1 s1, 20 gens, before the redesign (its re-verify gives gen 0 as 0.0035) |
| auto-spacing | Takt Feeder | 0.447 → 0.716 | seed 1, 40 gens (campaign 1 gen 0 was 0.590) |
| prec-cam-profile | Rise–Dwell–Return | 0.111 → 0.346 | seed 1, 20 gens, before the physics change |
| prec-constant-speed | Constant-Speed Feed | 0.680 → 0.873 | seed 1, 20 gens |
| prec-contact-force | Force-Controlled Press | 0.000 → 0.420 | seed 1, 20 gens |
| prec-hold-orientation | Hold the Vane | 0.220 → 0.434 | seed 1, 8 gens (re-verify); seed 2 20 gens 0.197 → 0.420 |
| prec-indexing | Index Turret (Geneva Drive) | 0.230 → 0.552 | campaign 1 seed 1, 20 gens (campaign 2 s1 40 gens 0.006 → 0.093 conflicts) |
| prec-level-platform | Ship's Gimbal | 0.145 → 0.286 | seed 1, 20 gens |
| prec-sync | Synchronised Wheels | 0.101 → 0.250 | seed 2, 20 gens |
| prec-vibration-isolation | Vibration Isolation Mount | 0.220 → 0.633 | seed 1, 20 gens |
| exp-changing-world | Shifting World | 0.110 → 0.385 | seed 1, 20 gens |
| exp-minimal-carrier | Featherweight Carrier | 0.094 → 0.780 | seed 1, 40 gens (campaign 2) |
| exp-multitask | Two Jobs, One Machine | 0.275 → 0.525 | seed 1, 20 gens (re-verify 0.527 at 8 gens) |
| exp-procedural | Procedural Gauntlet | 0.105 → 0.395 | seed 1, 20 gens, campaign 1 (campaign 2 30 gens 0.105 → 0.169 conflicts) |
| exp-three-parts | Three-Part Challenge | 0.149 → 0.471 | seed 1, 20 gens, campaign 1 (campaign 2 40 gens 0.149 → 0.413 conflicts) |

## 4. Known caveats

- **Robustness.** Several proofs hold only nominally or for some variations: dexterity-catch (nominal reference; the
  post-physics re-check did not solve); energy-transmission-efficiency (evolved champion 0.295 across variations);
  energy-counterweight-crane (robust 0.459); robo-self-righting (worst variation 0.067); robo-actuator-loss (DQ in 1 of
  4 variations); robo-walker (robust not met, nominal and `tall` only, chaotic gait); exp-changing-world (reference fails
  variation 3); auto-corner (reference solves 3 of 8 variations); prec-indexing (7 of 8); handling-sort-size (nominal only,
  3 of 5 variations); robo-obstacle-course and robo-balance-platform champions invalid under robust evaluation
  (energy-gain, one variation).
- **Difficulty levels without a reference or where the reference fails.** crate-lift `tall-platform` (the jib fails);
  civil-deployable-bridge `wide-gap` (the reference fails); loco-gaps `chasm` (reference 0.736, not met); robo-balance-platform
  `rough-sea` (no reference); dexterity-narrow-opening `high-sill` (no reference for the level or the default with a
  0.25 m sill); handling-fragile-cargo and handling-sort-size (no reference). Levels that the reference does meet: robo-walker
  `tall`, robo-passive-walker `shallow` and `rigid`, robo-hopper one-motor, dexterity-turn-handle `stiff`, robo-sensor-docking
  `tight`, loco-rough `boulder-field` and `small`, loco-stairs `tall-steps` and `weak`.
- **Challenges that became easier.** loco-descent (limit 60 → 180 m/s², 1 m drops removed); loco-slippery (slope 6° → 3°);
  civil-deployable-bridge (default gap 2 m); civil-even-pads (envelope and jitter reduced); civil-uneven-gap (envelope
  widened); energy-flywheel (success CV 0.12 → 0.18); energy-efficient-lift (threshold 0.6 → 0.55); energy-power-climb
  (lead-in ramp); dexterity-narrow-opening (default sill 0.25 → 0.12 m); dexterity-turn-handle (one wheel and one motor
  solve it); handling-steady-hold (800 → 2000 W); handling-platform-transfer (deck B 6 cm lower); robo-hopper (success
  10 → 2.5 m); robo-balance-platform (height 70 → 50 cm); robo-passive-walker (8 → 4 m, though steps 10 → 12); prec-cam-profile
  and prec-vibration-isolation (default success relaxed; the old condition is now the `precise` level). Harder: sprint
  (10 → 20 m), gap-bridge (≤ 30 kg), prec-sync (anti-jam), civil-off-centre-load (pins only).
- **Single-run or single-seed successes.** Not reproduced by a second seed or a 20-gen run: loco-limbo, loco-stepping-stones,
  loco-tunnel, handling-fragile-cargo, dexterity-open-door, dexterity-separate-hooks, robo-actuator-loss (proof run only);
  energy-power-climb, dexterity-ball-course, dexterity-narrow-opening (seed 2 only); dexterity-catch (seed 1 only).
- **Evolution successes from before the physics change.** trans-intermittent, trans-lever-press, trans-reciprocator,
  civil-wind-tower and loco-slope. Group B's short re-checks did not reach success for energy-slow-release, dexterity-carry-upright,
  dexterity-rotate-object, dexterity-two-controls, robo-crawler and robo-self-righting (the docs say these re-checks confirm
  validity, not final classes).
- **Evolution finds linkages, not friction wheels.** trans-speed-up and trans-reduction are solved by references with
  plain friction pairs, but GA runs only find linkages (see group A, open issue 1).
- **Pre-redesign evidence.** The proof run's successes on the three challenges that were redesigned today (dexterity-catch,
  dexterity-narrow-opening, energy-power-climb) do not establish the redesigned spec on their own; the group B evidence for
  those specs is cited above. See records below.

## 5. Record conflicts and gaps

1. **The proof run's premise does not hold for several redesigned challenges.** The brief says the run used specs from
   before today's redesigns. The gen-0 values in the log match the post-redesign values in the group docs for
   dexterity-catch (0.19303 vs 0.193 after; 0.239 before), dexterity-narrow-opening (0.07444 vs 0.074 after; 0.070 before),
   civil-impact-barrier (0.28131 vs 0.281 after; "flat at 0.357" before), civil-uneven-gap (0.62708 vs 0.627 after; 0.619
   before), energy-store-spring (0.08699 vs 0.086 after; 0.048 before) and energy-efficient-lift (0.00535 vs 0.005 after;
   0.003 before). energy-power-climb's gen 0 (0.01362) matches only the post-physics re-check (0.014), not the pre-redesign
   0.020. Gen-0 values that match the pre-redesign records: handling-pick-place, handling-stack, handling-steady-hold,
   handling-sort-mass, handling-pit-extract, loco-descent, loco-slippery, robo-passive-walker, robo-hopper,
   robo-balance-platform, dexterity-turn-handle. dexterity-sliding-latch matches its value before the spring was removed.
   Gen-0 values that match no pre- or post-redesign record: dexterity-ball-course (0.2178), civil-even-pads (0.1827),
   handling-platform-transfer (0.0501), handling-retrieve-alcove (0.0613, pre-redesign 0.065). civil-folding-mast (0.0796)
   disagrees with its recorded 0.105 on an unchanged spec. energy-regenerative (0.00007) matches only an intermediate
   Part 7 figure. The proof run therefore cannot be cleanly split into pre- and post-redesign evidence.
2. **dexterity-catch.** The post-physics 20-gen re-check reached only 0.193 → 0.374, no success. The main-table run and the
   proof run both reach 1.000. Two runs on the same seed disagree, and the group B doc calls this "not reliable".
3. **energy-power-climb and dexterity-narrow-opening (seed 1).** Group B's 20-gen seed-1 records show no success (0.687 and
   0.254). The proof run reaches success on seed 1 (1.000 and 0.928). The proof run's length cannot be checked (see item 9).
4. **Proof-run finals below earlier 20-gen finals on the same spec.** trans-reverser (proof 0.196 vs 0.546 in 20 gens),
   loco-stairs (0.069 vs 0.132 in 8 gens), robo-hopper (0.147 vs 0.479), dexterity-turn-handle (0.206 vs 0.357). Best-ever
   fitness cannot fall within one run, so these came from different code or physics versions. The group docs do not say which.
5. **Gen-0 mismatches on unchanged specs.** trans-reverser (0.037 in 20 gens vs 0.132 in the proof run); prec-indexing (0.230
   in campaign 1 vs 0.006 in campaign 2, same seed, spec not recorded as changed); auto-spacing (0.590 vs 0.447); auto-corner
   (0.012 vs 0.107); auto-peg-in-hole (0.101 in the main campaign-1 table vs 0.0035 in the re-verify line for the same run);
   civil-folding-mast (0.105 vs 0.080).
6. **Same seed, different length, different result.** exp-procedural (0.395 at 20 gens, campaign 1; 0.169 at 30 gens,
   campaign 2); exp-three-parts (0.471 at 20 gens; 0.413 at 40 gens). Group C's first campaign was before the physics change.
7. **Dates.** Group C's first campaign carries no date. Its spec changes (precision and automation) are marked "(undated)".
   Automation's redesigns (orient, elevator-cycle, feeder, counter, peg-in-hole) are dated in group C's redesign section.
8. **Proof-run generation count.** The brief says 40 generations, 1152 evaluations. The group docs' convention gives 40
   generations = 1312 evaluations (pop 32, gen 0 included), and 1152 does not match it. The log records evaluations only, so
   the generation count cannot be verified from it.
9. **Proof run has no generation or per-gen data.** Its records give first, last, success, valid, evals and wall time, so
   "time to success" and "success at gen" are not available for the 10 successes.
10. **Stale records fixed by later sections.** civil-impact-barrier (earlier: no reference record; now a reference test exists),
    civil-even-pads (earlier unproven; Part 6 update proves it), civil-cantilever and civil-folding-mast (earlier: no reference;
    now tests in `civil/references.test.ts`), robo-walker (earlier: no GA record and no reference; now a reference test, but
    still no GA record), energy-store-spring, energy-efficient-lift and energy-regenerative (earlier unproven; Part 7 updates).
11. **Title mismatch.** energy-store-spring is "Wind and Hold" in its spec. The earlier file said "Wind and Latch". The spec title
    is used here.
12. **Area limit for exp-minimal-carrier.** The GA record is against a 0.35 m² limit. The group C reference note says "area under
    0.2 m²". The reference test says the 0.12 m² carrier "also meets the ultralight limit". These are probably two levels, but
    the docs do not say so.
13. **auto-counter GA success.** The redesign table gives fitness only (0.607 → 0.958, 0.001 → 0.689, 0.454 → 0.980). It does
    not say whether any seed succeeded.
14. **Robust-evaluation runs.** Robust figures (robo-actuator-loss, robo-self-righting, energy-transmission-efficiency,
    energy-counterweight-crane, dexterity-catch, dexterity-narrow-opening) come from the group docs' champions only, not from GA runs.
15. **Group B and C numbers that the tests cannot confirm.** Reference tests exist for every "reference" row above (names checked),
    but pass status is from the docs' last recorded runs, not rerun here.
