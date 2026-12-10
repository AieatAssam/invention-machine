# Solvability campaign — group C (automation, precision, experimental)

Method: `npx tsx scripts/challenge-lab.ts <file> --gens 20 --pop 32 --seed S` (GA, default engine config, nominal
variation), 592 evaluations per 20-generation run (pop 32, gen 0 included, elitism). "gen0" is the best fitness of
the random generation, "final" the best-ever at the end of the run. Classes:
**SOLVED** — an evolved champion met the success condition; **CLIMBING** — clear gradient (final ≥ 2× gen 0 or
> 0.5); **FLAT** — no gradient; **BROKEN** — invalid/flagged or trivially maxed at gen 0. `--empty` is not
informative in this code base: a genome with zero parts is rejected as invalid (−10⁶) for every challenge, so "the
empty machine solves it" can never happen; gen-0 success fractions were checked instead (none of the 30 challenges
is solved by a random genome).

Hand-built reference solutions live in `src/challenges/library/{automation,precision,experimental}/reference.test.ts`
(each test builds the machine by hand in world coordinates, asserts the genome validates, then `valid`, `success` and
a fitness floor on the nominal challenge, variation 0, seed 1).

Runs: the main campaign (seed 1, 20 gens, 592 evals) and seed-2 confirmations (20 gens) for every challenge that
was changed were made before the physics change that turned welded clusters into one compound rigid body (plus the
speculative-contact sweep fix). After that change every challenge was re-verified with seed 1 on the new physics
("rv" column); because the 4-core VM was saturated by other agents (load ≈ 12) the re-verification used 20 gens
for the first 4 automation challenges, 12 gens (368 evals) for the remaining automation ones and 8 gens (256
evals) for precision and experimental. The rv numbers are therefore a lower bound on what 20 gens reach; they were
used to confirm that nothing broke (all valid, all still have a gradient, all evolution-SOLVED ones still solve
except `stage`, which needs more than 8 gens — its hand-built reference still passes on the new physics).

Note on the runs: around 10:51 the shared physics module was mid-refactor and every evaluation came back
`invalid-genome` for ~2 minutes; the runs made in that window were discarded and repeated after a health check
(a hand-built genome evaluating as valid) passed.

## Campaign 2 — proving the remaining 17 (current physics)

Evolution runs: `npx tsx scripts/challenge-lab.ts <file> --gens N --pop 32 --seed S` (GA, nominal), 30 gens = 992
evals, 40 gens = 1312 evals. "ref" = hand-built reference genome in the category's `reference.test.ts`.

| id | status | evidence | notes / changes |
|---|---|---|---|
| automation/assemble | **unproven** | s1 0.265 @592 (campaign 1) | Peg lies flat 1.3 m from a 0.17 m hole; envelope y ≥ 0.45 keeps the machine above it. No gripper/latch primitive; not attempted further. |
| automation/corner | **ref** (fit 0.987) | s1 40 gens 0.107 → 0.125, no success | Ref: 45° polygon wedge slide built 1.5 m up and dropped beside the ledge (slack rope to a post welded on the tower), hinged run-out flap that falls outward onto the floor (24° run-out), gantry slider with a gravity-hinged leg pushes the parcel over the edge at 0.25 m/s; parcel rests intact on the pad for 7.8 s. Sensitive: 3 of 8 variations solve, and neighbouring frictions / hinge heights make the parcel tumble and crack (6 N·s). Notes updated. |
| automation/counter | **unproven** | s2 40 gens 0.068 → 0.362 (8 counted, dial 3.8 rad vs 8.4 needed) | Passive ratchet geometry not designed. |
| automation/elevator | **unproven** | s1 0.051 @592 (campaign 1) | Not attempted further (needs lifting cans 1.25 m onto a shelf; object mounts would make it tractable). |
| automation/feeder | **unproven (near)** | s1 40 gens 0.106; s2 40 gens 0.148; s3 40 gens 0.051 → **0.730 (4/6 fed)** | Hand-built paddle wheel on the low post (fan-shaped polygon, ghosts through the infeed because it is jointed to a ground mount) + launch ramp: best **5/6 fed (0.852)**, but the throw is chaotic in phase / speed (neighbouring settings feed 0–3). Not added as a test. |
| automation/orient | **unproven** | s1 40 gens 0.057 → 0.339 (1/3); s2 40 gens 0.003 → 0.670 (2/3) | Needs an end-for-end flip of each bolt; not designed by hand. |
| automation/spacing | **ref** (fit 0.83, on-takt 0.937, 6 delivered) | s1 40 gens 0.447 → 0.716 (on-takt 0.874 of 0.9) | Ref: two-pin escapement (position-servo pins on a portal frame) with an open-loop release schedule. |
| automation/transfer | **evolution** | s1 40 gens 0.178 → **0.961**, success from gen 17 (19 % of pop at gen 40) | Notes updated. |
| precision/gimbal | **ref** (fit 0.967, rms tilt 0.005 rad) | — | Ref: base plate + post + table on a velocity-servo pivot driven by a neuron reading the table's tilt sensor (6 inputs × −5). |
| precision/indexing | **ref** (fit 0.913; 7 of 8 variations solve) | s1 40 gens 0.006 → 0.093 | Ref: crank on the upper bracket (one peg kick per 1.5 s turn, one-shot sequence: start at 0.7 s, stop after 8 kicks) + gravity-loaded frictionless detent pad on a lever from the base mount, pre-tilted 0.04 rad, damped by a spring-damper to the drive mount; the detent snaps and holds the turret on station. Notes updated. |
| precision/speed | **ref** (fit 0.984, rms 0.012 m/s, on-speed 1.00) | — | Ref: two-wheel cart with welded 7.5 kg flywheel weights per wheel (stiffens the PI speed servo against the brake pulses) and a pusher plate. |
| precision/stage | **evolution** + ref | s1 30 gens 0.000 → **1.000**, success from gen 18 (25 % at gen 30) | Confirms evolution solves it in 20–30 gens. |
| experimental/changingWorld | **ref** (nominal; variation 3 fails) | — | Ref: 2WD big-wheel (r 0.36) cart, 150 N·m. |
| experimental/damage | **evolution** + ref | s2 30 gens 0.289 → **1.000**, success from gen 6 (38 % of pop by gen 10); s1 30 gens 0.053 → 0.625 (still climbing) | **Not a physics regression** (see below). Ref: 4WD cart whose wheels each carry four coaxial pins, so the two random joint breaks never free a wheel (2 joints broken, success). |
| experimental/minimalCarrier | **ref** (area < 0.2 m²) | s1 40 gens 0.094 → 0.780 (area 0.385 of 0.35) | Ref: 0.8 m beam + two r 0.12 driven wheels. |
| experimental/multitask | **ref** (fit > 0.95) | — | Original (v1) layout kept. Ref: 0.45 m-wheel cart that rams the parked crate twice (push, back off, push again), then climbs over it and onto the step. Description now says the crate blocks the lane in 2D and must be climbed over without shoving it out of the bay; notes updated. |
| experimental/procedural | **ref** (all 8 variations succeed) | s1 30 gens 0.105 → 0.169 (flat at 3.4 m) | Ref: 2WD big-wheel cart; evolution stays flat — the generated terrain needs large wheels that random genomes rarely have. |
| experimental/threeParts | **ref** (3 parts, fit > 0.8) | s1 40 gens 0.149 → 0.413 (9.8 m of 12) | Ref: chassis plate + two r 0.35 wheels, one driven. |

### Counts (30 challenges)

- Proven by evolution: **10** (distributor, untangle, stage, comTrace, disturbances, highGravity, threeRoutes,
  vibrobot, **transfer**, **damage**).
- Proven by a hand-built reference (and not by evolution): **15** (pressForce, sync, holdAngle, camProfile,
  isolation, **corner, spacing, gimbal, indexing, speed, changingWorld, minimalCarrier, multitask, procedural,
  threeParts**). stage and damage have both.
- **Proven total: 25 / 30** (campaign 1: 13). Reference tests: automation 2, precision 9, experimental 6.
- Unproven: **5** — assemble, counter, elevator, feeder (best 5/6 by hand, 4/6 by evolution), orient (2/3 by
  evolution).
- No SPEC was weakened in this campaign; the only spec text changes are the multitask description sentence and
  reference notes (multitask, indexing, corner, transfer).

### damage: regression check

Not a regression of the success path: seed 2 solves it at gen 6 and the 4WD reference solves it. But there is a real
physics side effect worth a fix: when a **weld between two overlapping same-layer parts breaks** (breakJoint event),
the compound body splits and the two parts — which overlapped as built and were exempt while welded — now collide
deeply, raise a `penetration` integrity flag and the whole candidate is scored invalid (−10⁶). Minimal repro
(scratch `weldbreak.mts`): two chassis plates overlapping by 5 cm, joined by one weld; `breakJoint` index 2 (sorted
ids a0, a1, weldA) at t = 3 s → invalid [penetration]; with a second redundant weld (no split) → valid. Statistic: of
60 random damage genomes, 53 were valid with and without the break events, 6 were invalid **only** because of the
break (all `penetration`), 1 invalid either way. Suggested fix (physics owner): after a weld-cluster split, keep the
as-built overlap exemption (pass-through, like `builtOverlaps`) for pairs that were welded.

### Physics notes found while building references

- A part **directly** jointed to a ground mount (revolute, weld, rope…) never collides with any terrain: the mount's
  anchor body carries all terrain colliders and "directly jointed parts never collide" applies to it. Parts welded to
  that part (other members of its weld cluster) still collide with terrain. This is consistent with PHYSICS.md §1
  but surprising: a wedge tethered to a mount by a slack rope fell straight through the floor. Worth a sentence in
  PHYSICS.md / CHALLENGE_FORMAT.md §18 (it is also what lets a paddle on a low pivot sweep under an infeed).
- Polygon vertices must be given relative to the area centroid (validator `polygon-centroid`).

## Campaign 1 (superseded where Campaign 2 has newer evidence)

"final (s1)" = pre-change seed 1, 20 gens / 592 evals. "s2" = seed 2, 20 gens / 592 evals. "rv" = seed 1 on the new
compound-weld physics (evals in brackets).

| id | class | gen0 best | final best @ evals | seeds | success? | reference solution? | notes / changes made |
|---|---|---|---|---|---|---|---|
| automation/assemble | CLIMBING | 0.101 | s1 0.265 @592; rv 0.0035 → 0.265 @592 | 1 | no | no | Peg ends ~0.44 m from the seat, lying flat. Not changed. Not proven solvable — needs a gripper-like device. |
| automation/corner | CLIMBING | 0.012 | s1 0.500 @592; s2 0.011 → 0.304 @592; rv 0.075 → 0.443 @592 | 1, 2 | no | no | Parcel ends intact in the pad zone but resting on the machine instead of the floor. Not changed. |
| automation/counter | CLIMBING | 0.044 | s1 0.329 @592; rv 0.044 → 0.329 @592 | 1 | no | no | Not changed. |
| automation/distributor | SOLVED | 0.722 | s1 1.000 @592 (success at gen 5, 16 % of pop); rv 1.000 @592 (19 %) | 1 | yes | no | High gen-0 baseline from chaotic deflectors; still needs evolution to succeed. Not changed. |
| automation/elevator | CLIMBING | 0.0016 | s1 0.051 @592; s2 0.0047 → 0.046 @592; rv 0.0016 → 0.045 @368 | 1, 2 | no | no | Weakest challenge in the group. CHANGED: the saturating peak-lift shaping term (v1 reached 0.100 by lifting and dropping) was replaced by `reach`: best x of an intact can that is above the lower deck (y > 1.15), weight 0.5, normalised 1.5 → 2.6 m. Not proven solvable. |
| automation/feeder | CLIMBING (was FLAT) | 0.006 | v1 (before) 0.000 → 0.041 @592; s1 0.608 @592 (3/6 parts fed); s2 0.005 → 0.259 @592; rv 0.0056 → 0.276 @368 | 1, 2 | no | no | CHANGED: new `lift` objective (weight 0.5, 0.45 → 0.95 m) = peak height of an intact part past x 1.9, capped at the chute lip height, so the GA gets credit for raising parts toward the chute before any is fed; description corrected (roller infeed, end stop). |
| automation/orient | CLIMBING | 0.0096 | s1 0.679 @592; rv 0.338 @368 | 1 | no | no | Not changed. |
| automation/spacing | CLIMBING | 0.590 | s1 0.706 @592; rv 0.656 @368 | 1 | no | no | Not changed. |
| automation/transfer | CLIMBING | 0.178 | s1 0.426 @592; rv 0.426 @368 | 1 | no | no | Not changed. |
| automation/untangle | SOLVED | 0.372 | s1 1.000 @592 (13 %); rv 1.000 @368 (22 %) | 1 | yes | no | Not changed. |
| precision/camProfile | CLIMBING (reference SOLVED) | 0.111 | s1 0.346 @592; rv 0.080 → 0.243 @256 | 1 | ref | yes (0.88, 12-step looping position sequence on a rocker) | CHANGED: default success relaxed to RMS < 1.5 cm and 60 % within ±1 cm; the old 1.2 cm / 80 % condition kept as new level `precise`. |
| precision/comTrace | SOLVED | 0.834 | s1 1.000 @592 (53 %); rv 1.000 @256 | 1 | yes | no | Default circle is easy for evolution; the figure-eight level is the hard one. Not changed. |
| precision/gimbal | CLIMBING | 0.145 | s1 0.286 @592; rv 0.251 @256 | 1 | no | no | ~2× gen 0. Not changed. |
| precision/holdAngle | CLIMBING (reference SOLVED) | 0.218 | s1 0.377 @592; s2 0.197 → 0.420 @592; rv 0.220 → 0.434 @256 | 1, 2 | ref | yes (0.87, 1 m lever, 3-step position sequence) | CHANGED: success now uses RMS error outside the 1 s transient windows after each setpoint step (`settledRms`, new metric) < 0.05 rad plus 75 % within tolerance — the old all-time RMS criterion was physically unreachable because of the step changes. `within` normalise worst 0.34 → 0. |
| precision/indexing | CLIMBING | 0.230 | s1 0.552 @592; rv 0.422 @256 | 1 | no | no | Not changed. |
| precision/isolation | CLIMBING (reference SOLVED) | 0.220 | v1/v2 (before) 0.22 → 0.31 @592; s1 0.633 @592; s2 0.208 → 0.323 @592; rv 0.220 → 0.454 @256 | 1, 2 | ref | yes (0.90, deck on a soft prismatic spring beside a welded post) | CHANGED: settleTime 1 → 3 s (spring mounts need time to settle unscored); `maxSpringStiffness: 1000` so random springs are soft enough to isolate; default success RMS vertical velocity < 0.02 m/s and raised 98 %; old 0.012 m/s condition kept as level `precise`. |
| precision/pressForce | CLIMBING (reference SOLVED) | 0.000 | s1 0.420 @592; s2 0.004 → 0.323 @592; rv 0.000 → 0.307 @256 | 1, 2 | ref | yes (0.95, series-elastic ram: position-servo lever + 80 N·m/rad revolute spring) | CHANGED: coarse RMS-force objective normalise 105 → 35 N became 105 → 10 N (a static ~100 N prop saturated it); description explains that a stalled servo ends at its torque limit, so force control needs compliance. |
| precision/speed | CLIMBING | 0.680 | s1 0.873 @592; rv 0.839 @256 | 1 | no | no | Success needs onSpeed ≥ 0.9 and RMS < 0.025; best champion 0.616 / 0.037. Not changed. |
| precision/stage | SOLVED | 0.000 | s1 0.9945 @592 (6 %); rv 0.373 @256 (8 gens is too short) | 1 | yes | yes (0.995, prismatic ram on a welded column) | Notes only. |
| precision/sync | CLIMBING (reference SOLVED) | 0.101 | v1 (before) jam exploit 0.42; s1 0.218 @592; s2 0.101 → 0.250 @592; rv 0.101 → 0.170 @256 | 1, 2 | ref | yes (1.00, free friction wheel between the two wheels) | CHANGED: phases measured from the start of scoring (`delta(jointPos)`); speed match now also requires wheel A to turn (> 0.3 rad/s), closing the "jam both wheels" exploit; new `drive` objective = rotation transmitted to B capped by A (0 → 25 rad). |
| experimental/changingWorld | CLIMBING | 0.110 | s1 0.385 @592; rv 0.218 @256 | 1 | no | no | Not changed. |
| experimental/damage | CLIMBING | 0.053 | s1 0.144 @592; rv 0.143 @256 | 1 | no | no | 2.7× gen 0. Older notes said this was solved by gen 10 at 30×40 — possible regression from the weld-break / compound-weld changes (reported, not changed). |
| experimental/disturbances | SOLVED | 0.365 | s1 0.993 @592 (69 %); rv 0.686 @256 (22 %) | 1 | yes | no | Not changed. |
| experimental/highGravity | SOLVED | 0.039 | s1 0.9995 @592 (69 %, success from gen 1); rv 0.893 @256 (72 %) | 1 | yes | no | Possibly too easy at the default level. Not changed. |
| experimental/minimalCarrier | CLIMBING | 0.094 | s1 0.242 @592; rv 0.182 @256 | 1 | no | no | 2.6× gen 0; best material 0.382 m² against 0.35 required. Not changed. |
| experimental/multitask | CLIMBING | 0.275 | s1 0.525 @592; rv 0.527 @256 | 1 | no | no | Not changed. |
| experimental/procedural | CLIMBING | 0.105 | s1 0.395 @592; rv 0.108 @256 | 1 | no | no | The rv run was flat in 8 gens; 20 gens reached 3.8×. Not changed. |
| experimental/threeParts | CLIMBING | 0.149 | s1 0.471 @592; rv 0.337 @256 | 1 | no | no | Best 9.06 m of the 12 m needed. Not changed. |
| experimental/threeRoutes | SOLVED | 0.470 | s1 1.000 @592 (59 %); rv 0.906 @256 (75 %) | 1 | yes | no | Not changed. |
| experimental/vibrobot | SOLVED | 0.301 | s1 0.981 @592 (66 %); rv 0.869 @256 (9 %) | 1 | yes | no | Not changed. |

### Campaign 1 counts

- SOLVED by evolution: **8** (distributor, untangle, stage, comTrace, disturbances, highGravity, threeRoutes,
  vibrobot).
- CLIMBING, with a hand-built reference that meets the success condition: **5** (pressForce, sync, holdAngle,
  camProfile, isolation).
- CLIMBING, solvability not proven: **17** (assemble, corner, counter, elevator, feeder, orient, spacing, transfer,
  gimbal, indexing, speed, changingWorld, damage, minimalCarrier, multitask, procedural, threeParts).
- FLAT: **0** (feeder was FLAT before its fix; sync v1 scored 0.42 by an exploit and was fixed).
- BROKEN: **0**.

Success is proven for 13 of 30 (8 by evolution, 5 by a reference genome; stage has both).

## What changed (spec edits, all inside the three category directories)

- `automation/feeder.ts`: new `lift` objective and `peakLift` metric; description corrected; notes.
- `automation/elevator.ts`: `lift` objective replaced by `reach` (with a `reach` metric); description; notes.
- `precision/pressForce.ts`: coarse objective normalise 105 → 10 N; description (compliance needed); notes.
- `precision/sync.ts`: `delta` phases, anti-jam speed-match condition, new `drive` objective and `transmitted`
  metric; description; notes.
- `precision/holdAngle.ts`: transient-masked success (`settledRms` metric), `within` normalise; description; notes.
- `precision/camProfile.ts`: easier default success, old condition as level `precise`; description; notes.
- `precision/isolation.ts`: settleTime 3 s, `maxSpringStiffness` 1000, easier default success, old condition as
  level `precise`; summary/description; notes.
- `precision/stage.ts`: notes only.
- New test `precision/reference.test.ts`: 6 hand-built reference machines (pressForce, stage, sync, holdAngle,
  camProfile, isolation).
- Campaign 2: new `automation/reference.test.ts` (spacing, corner) and `experimental/reference.test.ts` (threeParts,
  procedural, changingWorld, damage, minimalCarrier, multitask); `precision/reference.test.ts` gained speed, gimbal,
  indexing. `experimental/multitask.ts`: one description sentence + notes (layout unchanged); notes in
  `precision/indexing.ts`, `automation/corner.ts`, `automation/transfer.ts`.
- No contract (`src/core/types`) change was needed.

## Needs an engine / physics / validator change (not made here)

- `challenge-lab --empty` cannot work: a zero-part genome is always invalid, so "empty machine" checks need an
  engine-level baseline (for example a genome with a single inert part).
- There is no force/torque sensor and no torque-mode motor: a stalled PI servo always saturates at maxTorque, so
  force-control challenges (pressForce) are only solvable through mechanical compliance. A torque-mode motor or a
  joint-reaction sensor would make them far more evolvable.
- `experimental/damage`: not regressed (solved by evolution, seed 2, gen 6), but breaking a weld between overlapping
  parts invalidates the candidate (`penetration`) — see "damage: regression check" above.
- The physics refactor transiently broke every evaluation (~2 min). A health-check test in CI (a known-valid genome
  must evaluate as valid) would catch this.
- `assemble` and `elevator` have no proven solution; they probably need a gripper / latch primitive or an
  object-mount genome feature, or a redesign of the task geometry. `counter`, `orient`, `feeder` are unproven too
  (feeder is close: 5/6 by hand, 4/6 by evolution).
- Process: the shared scratchpad led to queue collisions between agents; per-agent scratch dirs are advisable.

## Automation redesign: the five unproven challenges (2026-12-10)

The note above ("`assemble` and `elevator` have no proven solution ... `counter`, `orient`, `feeder` are unproven
too") is superseded. All five are redesigned, and each has a hand-built reference in
`automation/reference.test.ts`. The references use every parameter rounded to 3 decimals. Each one solves the nominal
case and every variation, and each has a naive / do-nothing machine that is shown to fail. Ids are unchanged.
GA = `challenge-lab --gens 20 --pop 32`.

| Challenge | Asks | Reference | GA first → last |
|---|---|---|---|
| `auto-orient` | Tip three flat blanks upright against their fences; a pivot mount sits in a bench slot in each bay. | Three 0.4 m levers on velocity motors (constant -1). 3/3 standing, fitness 1.0. Undriven levers: 0 standing. | seed 1: 0.0055 → 0.341 (1/3 standing) |
| `auto-elevator-cycle` | A can arrives every 3 s on a guided lift carriage at floor level; drive it 0.5 m up to the shelf and back down in rhythm, from the pit. The drive mount takes a slider or a crank pivot; stroke shaping is graded. | Servo ram pinned to the carriage lug, 1.8 s down / 1.2 s up. 5/5 delivered, fitness 1.0. Undriven: 0. | seed 1: 0.043 → 0.159 (rise 0.5 m, one full stroke, nothing delivered); 0.013 → 0.101 with the old shaping |
| `auto-feeder` | Feed six parts from a gravity magazine (one-part exit slot) into the bin on a 1.5 s takt. | Reciprocating servo pusher, 0.8 s / 0.7 s. 6 fed, 5/5 gaps on takt, fitness 1.0. Idle pusher and a single push: not solved. | seed 1: 0.0006 → 0.064 |
| `auto-counter` | Passive: every token must index a six-spoke star wheel (gravity pawl) by exactly one 60° step. The wheel sits in a hood and shroud; the only way in is a side window level with the chute lip, reached across a 0.7 m gap. | One beam welded to the chute-lip pivot, (0.12, 1.55) → (0.7, 1.5). 8 counted, exact reading. A steep beam counts nothing (fitness 0.0006). | seeds 1/2/3: gen 0 0.607 / 0.001 / 0.454 (no success) → gen 20 0.958 / 0.689 / 0.980 |
| `auto-peg-in-hole` | Slide a headed peg 1.1 m and drop it shank-first into a chamfered socket. Rough-handling rule: speed over 3 m/s or tilt over 0.5 rad means no credit, a 0.25 penalty and no success. | Slow servo pusher plus a stop wall hung past the socket. Seated about 5.8 s, fitness about 0.98; peak 2.2 m/s, 0.24 rad. Pusher alone: falls over. | seeds 1/2/3: 0.003 / 0.004 / 0.008 → 0.079 / 0.046 / 0.030, no success. The earlier lucky-throw champion now scores -0.25. |

- **auto-counter:** an earlier open-wheel version was trivial, because random machines succeeded in generation 0.
  With a light pawl, any token knocked against the wheel counted as one step.
- **Still weak:** the elevator and feeder gradients are small. Peg-in-hole climbs only slowly once throws stop
  counting.
