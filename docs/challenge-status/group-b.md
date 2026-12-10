# Challenge solvability status: group B

Categories: energy (10), dexterity (10), robotics (10). Campaign of 2026-12-10, run after the engine retune (pop 32),
mount-bridging genome generation and the physics fixes of the same day.

**Method.** Every run uses the GA at its defaults (`DEFAULT_EVOLUTION_CONFIG`, pop 32), 20 generations (592
evaluations), evaluation seed 1, nominal variation, through `runHeadless` + the real runtime deps (the same path as
`scripts/challenge-lab.ts --gens 20 --pop 32 --seed 1`). After each run the champion is also scored across all
variations (`variation: 'all'`), shown as **robust**. The VM was shared with other agents (load 8-15 on 4 cores), so
ms/eval is roughly 2-3x the unloaded figure. Columns:

- **gen0 → final**: best-ever fitness after generation 0 and after generation 20.
- **class**: SOLVED (success met by evolution), CLIMBING (final ≥ 2x gen 0, or > 0.5), FLAT (neither), BROKEN
  (solved or maxed at generation 0, or fitness saturates without the task being done). The empty machine (`--empty`)
  is an invalid genome (fitness −10⁶) for all 30 challenges, so none is solved by doing nothing.
- **ref**: a hand-built reference genome kept in `reference.test.ts` in the category directory, evaluated nominally
  and across every variation, proving the brief is solvable under the real physics stack.
- Before → after is given for every challenge whose spec was changed. "s2" = a confirmation run with seed 2.

Several runs had to be repeated: while other agents were editing `src/physics` and `src/runtime`, every genome was
briefly invalid (`invalid-genome`, `this.buildClusters is not a function`, `BusyClock is not defined`). Those runs are
not reported; only runs from a healthy tree (checked by a canary cart before each run) are.

## Results

| id | class | gen0 → final (20 gens, 592 evals, seed 1) | success | ms/eval | robust (champion, all variations) | re-check after the welded-compound physics change (seed 1) | ref | notes / changes |
|---|---|---|---|---|---|---|---|---|
| **energy** | | | | | | | | |
| energy-cost-of-transport | SOLVED | 0.374 → 1.000 | yes | 85 | – | 0.374 → 0.956 (4 gens, success; robust 0.961) | – | no change |
| energy-counterweight-crane | SOLVED | 0.722 → 0.927 | yes (gen 0: no, champion used 63 kg > 55 kg) | 154 | – | 0.722 → 0.877 (4 gens, success; robust 0.459) | – | no change; not maxed at gen 0 |
| energy-efficient-lift | CLIMBING | 0.003 → 0.374 | no | 459 | – | 0.005 → 0.224 (4 gens; robust 0.152) | – | no change (lift 0.42 m, efficiency 0.50) |
| energy-flywheel | FLAT → CLIMBING | before 0.460 → 0.509; after 0.647 → 0.782 | no | 360 | 0.767 | 0.660 → 0.802 (20 gens; robust 0.768) | yes (0.98, every variation) | **Changed:** CV measured only over the running phase (t ≥ 8 s of a now 20 s run); success CV < 0.18 (was 0.12); steady normalise best 0.12. Old CV included spin-up from rest, so an ideal flywheel scored CV ≈ 0.45 and success was unreachable. Seed 2: 0.671 → 0.792 |
| energy-power-climb | FLAT → CLIMBING (SOLVED on s2) | before 0.020 → 0.057; after 0.020 → 0.667 | no (s2: yes) | 228 | 0.666 | 0.014 → 0.687 (20 gens; robust 0.687) | yes (cart, 1.0) | **Changed:** 3 m, 6° lead-in ramp before the 15° slope (machines used to stall at the slope foot with height 0). Seed 2: 0.389 → 0.812, solved |
| energy-regenerative | CLIMBING | 0.0007 → 0.270 | no | 196 | – | 0.000 → 0.000 (4 gens; robust 0) | – | no change (recovered 0.16) |
| energy-slow-release | SOLVED | 0.321 → 0.949 | yes | 389 | – | 0.168 → 0.318 (4 gens; robust 0.318) | – | no change (falling weights, 18.4 s streak) |
| energy-store-spring | CLIMBING | 0.048 → 0.477 | no | 201 | 0.477 | 0.087 → 0.305 (4 gens; robust 0.305) | no (attempt failed, see issues) | no change; champion stores 77 J (peak 84 J), efficiency 0.66 |
| energy-transmission-efficiency | BROKEN → SOLVED | before gen 0 = 0.215 (loophole); after 0.015 → 0.827 | yes | 226 | 0.295 | 0.015 → 0.827 (20 gens, success; robust 0.295) | yes (twin quartered rods, 1.0) | **Changed:** the power objective is 0 until the output shaft has turned 10 rad; a rocking linkage that never turned the output used to score 0.215 at gen 0 from power alone. Not robust yet (robust 0.30) |
| energy-vibration | CLIMBING | 0.250 → 0.517 | no | 238 | 0.436 | 0.418 → 0.634 (4 gens; robust 0.543) | – | no change (rms 0.22 m/s) |
| **dexterity** | | | | | | | | |
| dexterity-ball-course | BROKEN → CLIMBING (SOLVED on s2) | before 0.975 → 1.000 (success at gen 0); after 0.245 → 0.481 | no (s2: yes) | 158 | 0.478 | 0.270 → 0.320 (20 gens; robust 0.282) | yes (strut-raised ramp, 1.0 nominal) | **Changed:** wall 1.2 → 1.5 m (above every pin), so the generated pin-A↔pin-C bridge beam + flipper no longer solves it at gen 0; contact term replaced by a "ball height over the wall zone" clearance term (0.6 → 1.7 m). Seed 2: 0.264 → 1.000 solved |
| dexterity-carry-upright | SOLVED | 0.065 → 0.827 | yes | 740 | – | 0.063 → 0.224 (4 gens; robust 0.074) | – | no change |
| dexterity-catch | FLAT → SOLVED (s1 only) | before 0.239 → 0.242; after 0.193 → 1.000 | yes (13% of gen 20) | 289 | 0.456 | 0.193 → 0.374 (20 gens; robust 0.276) | yes (passive tray, nominal) | **Changed:** new "cradled" objective: seconds the ball is in the catch zone, touching the machine, off the floor, unbroken. Seed 2: 0.189 → 0.228 (flat) — not reliable |
| dexterity-narrow-opening | FLAT → CLIMBING (SOLVED on s2) | before 0.070 → 0.142; after 0.074 → 0.254 | no (s2: yes) | 531 | 0.151 | 0.074 → 0.254 (20 gens; robust 0.151) | – | **Changed:** default sill 0.25 → 0.12 m (block used to jam against the sill face); the 0.25 m sill kept as the new "high-sill" difficulty level; lift objective follows the sill. Seed 2: 0.155 → 0.995, solved (robust 0.60) |
| dexterity-open-door | CLIMBING | 0.167 → 0.585 | no | 267 | – | 0.139 → 0.236 (4 gens; robust 0.226) | – | no change (door held open 2.3 s of the 3 s needed) |
| dexterity-rotate-object | SOLVED | 0.0005 → 0.640 | yes | 308 | – | 0.001 → 0.009 (4 gens; robust 0.003) | – | no change |
| dexterity-separate-hooks | CLIMBING | 0.056 → 0.238 | no | 435 | – | 0.124 → 0.172 (4 gens; robust 0.091) | – | no change (separation 0.66 m, never "separated") |
| dexterity-sliding-latch | CLIMBING | 0.193 → 0.455 | no | 164 | 0.435 | 0.193 → 0.446 (4 gens; robust 0.43) | – | no change |
| dexterity-turn-handle | CLIMBING | 0.058 → 0.357 | no | 161 | 0.164 | 0.058 → 0.109 (4 gens; robust 0.103) | – | no change |
| dexterity-two-controls | SOLVED | 0.167 → 0.986 | yes | 245 | – | 0.167 → 0.167 (4 gens; robust 0.158) | – | no change |
| **robotics** | | | | | | | | |
| robo-actuator-loss | CLIMBING | 0.028 → 0.560 | no | 425 | DQ in 1 of 4 variations | 0.028 → 0.248 (4 gens; robust 0.144) | – | no change (9.5 m after the motor loss) |
| robo-balance-platform | FLAT (2.2× but tiny) | 0.038 → 0.083 | no | 868 | invalid (energy-gain) | 0.038 → 0.051 (8 gens; robust 0.04) | – | No change kept. Tried a 0.5-weight "time on deck" stepping stone: 0.125 → 0.153 — useless (the gen-0 champion already rides the deck 18 s), reverted. Needs active balancing (sensor feedback); see issues |
| robo-crawler | SOLVED | 0.173 → 0.742 | yes (22% of gen 20) | 316 | 0.756 | 0.173 → 0.321 (4 gens; robust 0.297) | – | no change |
| robo-hopper | CLIMBING | 0.112 → 0.479 | no | 302 | 0.439 | 0.112 → 0.113 (4 gens; robust 0.112) | – | no change (10.4 m, 8 hops, 8% airborne) |
| robo-obstacle-course | FLAT | 0.116 → 0.157 | no | 449 | invalid (energy-gain in a variation) | 0.116 → 0.120 (8 gens; robust 0.119) | yes (big-wheel cart, 0.93, every variation) | No spec change. Random wheels are small and stall at the 28 cm second log (3.5 m); a plain 2-wheel cart with 0.38 m wheels finishes in 7.7 s, so the course is fair |
| robo-passive-walker | CLIMBING (weak) | 0.032 → 0.080 | no | 398 | 0.072 | 0.032 → 0.090 (4 gens; robust 0.054) | – | no change (1.0 m) |
| robo-self-righting | SOLVED | 0.828 → 0.993 | yes (gen 0: no; 34% of gen 20) | 266 | 0.729 (worst 0.067) | 0.563 → 0.667 (4 gens; robust 0.667) | – | no change; high gen 0 but not solved at gen 0 |
| robo-sensor-docking | BROKEN → FLAT | before 0.697 → 1.000 without success; after 0.753 → 0.800 | no | 207 | 0.546 | 0.753 → 0.800 (20 gens; robust 0.546) | yes (distance ray + Schmitt trigger, 0.997 every variation and "tight") | **Changed:** new "at-rest" objective (ends within 1.5 m with \|v\| < 0.1 m/s): fitness used to saturate at 1.000 for a cart still rolling at 0.63 m/s past the target. Nominal remains open-loop solvable (by design; see issues) |
| robo-shape-shifter | FLAT | before 0.346 → 0.418; after 0.288 → 0.363 | no | 414 | 0.359 | 0.288 → 0.363 (20 gens; robust 0.359) | yes (folding-mast cart, 1.0 every variation) | **Changed:** added a "peak reach after the passage" objective (stepping stone for raising after driving through). Did not help within 20 gens; the reference proves the brief |

## Changes made (spec files)

Spec files (all in `src/challenges/library/`), each with honest before/after numbers in `reference.notes`:

- `energy/flywheel.ts` — coefficient of variation computed over the running phase only (`t ≥ 8 s`; run 16 → 20 s);
  success CV < 0.18 (was 0.12, unreachable because of the spin-up and the drive servo floor ≈ 0.15); steady
  normalise best 0.05 → 0.12; new metrics `runMean`, `runTime`.
- `energy/powerClimb.ts` — 3 m, 6° lead-in ramp (`lead-in` terrain) before the 15° slope; slope top raised accordingly.
- `energy/transmissionEfficiency.ts` — `power` objective gated: 0 until `|jp(output)| ≥ 10 rad` (closes the rocking
  loophole that scored 0.215 at gen 0).
- `dexterity/ballCourse.ts` — wall 1.2 → 1.5 m (higher than every mount pin); `contact` objective replaced by
  `clearance` (max ball height while over the wall zone, normalised 0.6 → 1.7 m); metrics `clearance`, `contact`.
- `dexterity/catchBall.ts` — new `cradled` objective (seconds in the catch zone, touching the machine, not the floor,
  unbroken; 0 → 4 s) and metric `cradledTime`; 4 objectives now.
- `dexterity/narrowOpening.ts` — default sill 0.25 → 0.12 m; the original 0.25 m sill is the new `high-sill`
  difficulty level; `lift` objective follows the sill height.
- `robotics/shapeShifter.ts` — new `peak` objective (highest machine top after the passage) and metric `peakReach`.
- `robotics/sensorDocking.ts` — new `at-rest` objective (ends within 1.5 m of the wall with |v| < 0.1 m/s).
- `robotics/balancePlatform.ts`, `robotics/obstacleCourse.ts` — reference notes only (current numbers). A tried
  "time on deck" stepping stone for balance-platform was reverted (no effect).

New tests (hand-built reference genomes evaluated nominally and across all variations, real physics):

- `energy/reference.test.ts` — flywheel (heavy wheel welded to the hub), power-climb (light 2-wheel cart),
  transmission-efficiency (quartered twin coupling rods).
- `dexterity/reference.test.ts` — ball-course (strut-raised ramp from pin A to pin C), catch (passive tray with back
  wall on a post).
- `robotics/reference.test.ts` — shape-shifter (cart with a sequenced folding mast), obstacle-course (0.38 m-wheel
  cart), sensor-docking (distance ray + Schmitt trigger; also passes the `tight` level).

Dexterity "reference notes" tests: `npx vitest run src/challenges/library/dexterity -t "reference notes"` passed
(10/10) at the start of this campaign; there was no failure left to fix.

## Open issues for engine / physics / validator owners

1. **Robust evaluation is all-or-nothing on integrity.** A champion that trips `energy-gain` in one variation makes the
   whole `variation: 'all'` result invalid (−10⁶): robo-obstacle-course and robo-balance-platform champions (seed 1)
   are valid nominally but invalid robustly. Either the integrity monitor is too strict for these (friction / deck
   amplitude variations) or the aggregation should average valid variations and penalise the bad one (as it already
   does for disqualifications: actuator-loss scores −249 999.6 = one DQ in four). Physics/runtime owners.
2. **Open-loop nominal solutions for sensing tasks.** robo-sensor-docking is solvable nominally by a timed cart; only
   robust evaluation tests sensing. A spec-level "evaluate robustly by default" flag (optional field) would let such
   challenges force it. Contract/runtime owners.
3. **World drive servo floor (energy-flywheel).** The servo's integral term overshoots and brakes (running mean 7-8
   rad/s for a 6 rad/s command), so speed ripple never falls below CV ≈ 0.15 even with a 29 kg flywheel. Success was
   loosened to 0.18 to stay reachable; a smoother drive would allow the original target.
4. **Distance link to a ballast hook did not lift (energy-store-spring).** A ground-mounted crank with a distance
   link (or a rod) to the ballast hook turned freely but the ballast never rose; not traced to a cause (possible
   jam or distance-joint-to-object issue). No reference for store-spring for that reason.
5. **Joint ids equal to part ids** pass `validate()` with no issue but give `invalid-genome` at physics build.
   Genome-ops/physics owners: either validate it or allow it.
6. **Shared-tree breakage** during this campaign made every genome invalid for minutes at a time (`this.buildClusters
   is not a function`, `BusyClock is not defined`); runs were repeated behind a canary.
7. **Generation sizes:** random wheels are small (obstacle-course stalls at a 28 cm log although a 0.38 m-wheel cart
   finishes), and random machines rarely raise anything after driving (shape-shifter). A wider radius prior or a
   "grow part" mutation would help; evolution owners.

## Tests

Final run (2026-12-10, after the welded-compound / speculative-contact physics change), `--maxWorkers=1`:

- `npx vitest run src/challenges/library/energy` — 2 files, **34 passed** (incl. 3 reference solutions).
- `npx vitest run src/challenges/library/dexterity` — 2 files, **44 passed** (incl. 2 reference solutions and the 10
  "reference notes" checks).
- `npx vitest run src/challenges/library/robotics` — 2 files, **25 passed** (incl. 3 reference solutions).
- `npx tsc --noEmit -p .` — no errors in `src/challenges/library/{energy,dexterity,robotics}`.

The re-check column was run after the physics change on a heavily loaded VM (load 11-12, 400-1300 ms/eval), so
unchanged challenges got only 4 generations (144 evals) and FLAT/obstacle/balance 8: it confirms validity and
gen-0 behaviour, not final classes. Gen-0 bests are unchanged for most challenges; slow-release (0.321 → 0.168),
self-righting (0.828 → 0.563), vibration (0.250 → 0.418) and store-spring (0.048 → 0.087) moved with the physics.
Changed specs got a full 20-generation re-check.

## Part 3: dexterity reference solutions (2026-12-10)

- **dexterity-sliding-latch: proven by reference, spec changed.** The return spring (15 N/m, rest 0) is removed
  (`stiffness: 0`), and the variation on `joints[slide].stiffness` is replaced by `joints[slide].load.viscous`
  (1–3). Reason: the engine clamps joint coulomb load to `0.9·|v|/(inv·dt)`, which is zero at rest, so the claimed
  9 N detent never held a stopped bolt. A spring returned every released bolt to 0, and nothing a machine can do
  holds it at 0.4 m without touching it. Without the spring, a bolt that stops in the window stays there. The
  do-nothing machine still fails. Reference: a position-servo pusher (prismatic on a rail from the floor mount,
  signal 0.633 maps to 0.49 m of plate travel, then back to 0). `src/challenges/library/dexterity/reference.test.ts`
  passes on all 4 variations: success, fitness above 0.9, bolt at 0.41 m, about 8 s latched and released.
- **dexterity-turn-handle: unproven.** Two contact-only attempts failed. A single arm on the floor mount swept at
  1–5 rad/s moved the crank only about 0.02 rad. A two-tip paddle centred on the mount never reached the knob. The
  knob is about 0.61 m from the mount, and a tangential push at the knob's bottom gives clockwise torque, so the
  contact has to be radial or on a passing wheel. Not solved.
- Tests: `npx vitest run src/challenges/library/dexterity` — 2 files, **45 passed**.

## Part 4: robotics reference solutions (2026-12-10)

Reference tests: `src/challenges/library/robotics/reference.test.ts` (4 tests, all pass: the three earlier references and
robo-walker). No spec was changed in this part.

| challenge | proof | measured (reference) | notes |
|---|---|---|---|
| robo-walker | reference (nominal and tall) | 8.08 m, mean COM 0.643 m, fitness 0.699, success. `tall` (COM ≥ 55 cm) also succeeds | Planar biped: 1 m torso, two legs (50 cm thigh, 25 cm shin, 67 cm foot), hip and knee servos on sine oscillators. Robust is not met: the same genome gives mean 0.672 and some variations fail. The gait is chaotic: rounding the parameters to 3–4 decimals drops the walk to 2.4 m, so the reference keeps full-precision values |
| robo-passive-walker | not proven | best 2.36 m with 15 steps, against 8 m needed | Compass walker (heavy hip plate, two pinned legs, optional feet). Random search over ~450 geometries and a hill climb; the walk stalls after 2–3 m. Spec not changed |
| robo-hopper | not proven | no hop in any run (lift ≈ 0) | Spring-leg hopper with a position-mode pump. Found that springs stiffer than the pump's force (k·travel > motor torque) keep the leg still. Softer springs move the body about 6 cm but the foot never leaves the track. Spec not changed |
| robo-balance-platform | not proven | not built | Needs closed-loop balancing on the swaying deck (tilt or speed sensors feeding a neuron or threshold controller). This pass only read the spec |

Open: robo-passive-walker needs a gait that keeps stepping on the 4° slope (the 8 m and 10-step conditions); robo-hopper
needs a pump whose force exceeds the spring's at the working stroke; robo-balance-platform needs a closed-loop design.

## Part 5: dexterity turn-handle and ball-course proofs (2026-12-10)

- **dexterity-turn-handle: proven, spec redesigned.** The crank is now a 0.5 m drum with a 0.4 m arm and knob inside
  its rim (the old 0.5 m arm stuck out and hit any rolling wheel). The mount moved from the floor (0.25, 0.03) to the
  wall at (0.05, 0.66), 0.8 m left of the axle. A motor-driven wheel (r 0.308 m, 8 mm overlap, friction 0.9) pinned there
  rolls on the drum as a friction drive. Reference (`reference.test.ts`): wheel at −6 rad/s gives 8.8 turns nominal,
  success, fitness 1.0; success on all 4 variations; success on the stiff difficulty level. A do-nothing machine fails.
  GA 20 gen × 32, seed 1: best 0.058 at gen 0 → 0.612 at gen 20 (success 0%; a second run gave 0.54 at the same seed,
  so the GA is not deterministic under this physics). The solution is a single wheel with one motor, so the redesign
  makes the problem easier than the original.
- **dexterity-ball-course: proven (unchanged spec).** The reference in `reference.test.ts` passes under the current
  physics: nominal valid, success, fitness 1.000; all variations success, fitness 0.962, clearance 1.77 m.
- Tests: `npx vitest run src/challenges/library/dexterity` — 2 files, **46 passed** (was 45; one new turn-handle test).

## Part 7: energy reference solutions (2026-12-10)

Reference tests: `src/challenges/library/energy/references.test.ts` (1 test, passes) plus the existing
`reference.test.ts` (3 tests). Tests: `npx vitest run src/challenges/library/energy` 3 files, **35 passed**.

| challenge | proof | measured (reference) | notes |
|---|---|---|---|
| energy-vibration | **proven** (reference, all variations) | rms frame velocity 0.002–0.004 m/s, rotor 8.7–9.3 rad/s, fitness 1.0 on 4 variations | Passive balance mass: 1.1 kg plate on a 0.2 m arm welded to the rotor hub, opposite the eccentric lump. Spec unchanged. A 2.2 kg mass overshoots (shake ≈ 0.34 m/s); 0.85–0.92 kg leaves 0.05–0.06 m/s |
| energy-store-spring | **not proven** | no latched lift at 20 kg in any run | Spec unchanged. Findings: a prismatic stop cannot hold a spring (the built pose is unstressed and the limits must bracket 0). A toggle lever driven by a motor, with a rigid rod to the hook and a joint limit past the peak, lifts and holds a 5 kg ballast in one geometry (that is not valid for the 20 kg metric, which hard-codes 20 kg). At 20 kg the lever stalls at low drive speed, and at high speed it overshoots the 3.06 rad joint limit and drops the ballast. Joint-limit bounce and the power cap are the suspected causes. Spec not changed |
| energy-efficient-lift | not attempted | — | Same hoist-and-latch problem as store-spring; a 30 kg payload needs the same class of mechanism |
| energy-regenerative | not attempted | — | Read only |

Open: energy-store-spring needs a motor and joint-limit arrangement that stops the lever without bouncing (for example a
slower drive into the stop, or a latch that does not rely on a joint limit), and a check on the power cap at mid-stroke.

## Part 5: robotics redesign of the unproven challenges (2026-12-10)

Tests: `src/challenges/library/robotics/reference.test.ts` (6 tests, all pass; `robotics.test.ts` 22 pass; 28 total). GA: 20 generations, pop 32, seed 1.

| challenge | proven | spec changes (old → new) | reference (hand-built) | naive baseline fails | GA first → last |
|---|---|---|---|---|---|
| robo-hopper | yes (nominal, variations 1–4, one-motor level, 3 dp rounding) | success 10 m → 2.5 m (8 hops and 25 % flight unchanged); normalisation 14 → 12 m, 15 → 25 hops, 0.45 → 0.6 air (a 6 m scale saturated) | spring-leg pump hopper: 4.9 kg body, 16 cm-travel prismatic leg (586 N/m, 32 N·s/m), 147 N·m velocity pump on a 2.3 Hz sine, leg tilted 45° back: 22 hops, 44 % airborne, 3.2 m, fitness 0.577; variations 2.8–3.3 m | passive leg (pump off): no hop | 0.131 → 0.573, not solved |
| robo-passive-walker | no | success 8 m → 1.5 m (steps, upright, speed gates unchanged); distance / walked / posture scales rescaled to 4 / 3 / 1.5 m; envelope floor 0.02 → −0.3 m (the 4° slope lies below y = 0, so no walker with feet on it could be valid) | none hand-built; GA champion succeeds at nominal (2.13 m, 10 steps) but fails all 4 variations and 3-dp rounding, so no reference test was added | not run (no robust reference) | 0.194 → 0.714 nominal (success reached, fragile); robust mode 0.234 → 0.994, not successful |
| robo-balance-platform | no | balanced height 70 → 50 cm COM above the deck (the 70 cm threshold was not reached by any tested machine) | none hand-built: ankle inverted pendulum (0.7 m beam, neuron gain 4) stays on the deck 18 s but its COM is 47 cm up and it slides or tips in the variations; taller beams fall in 1–2 s | not run | 0.038 → 0.776: 14.8 s balanced, on deck for all 18 s, not solved (final-step balance missing) |

Note: `robo-passive-walker` redesign includes an envelope fix (see table). robo-balance-platform's spec change is only the height threshold.

## Part 7 update: energy-efficient-lift, energy-store-spring, energy-regenerative (2026-12-10)

Reference tests: `src/challenges/library/energy/references.test.ts`, 5 tests across the file. Tests:
`npx vitest run src/challenges/library/energy`: 3 files, **39 passed**.

| challenge | proof | spec changes (old → new) | reference (all variations) | do-nothing | GA 20×32 s1 first → last |
|---|---|---|---|---|---|
| energy-efficient-lift | **yes** (reference, 3 variations) | efficiency threshold 0.6 → 0.55; description adds lug clearance and the hold requirement | 6 kg ground jack on a vertical prismatic from anchor-3, position servo at 0.933 of 0–1.5 m (speed cap 0.3 m/s): lift 1.29 m, efficiency 0.61–0.71 | fails | 0.005 → 0.424, not solved |
| energy-store-spring | **yes** (reference, 4 variations) | ballast gets a lifting lug; hoist joint gets a 230 N coulomb brake (the ballast guide holds it when the motors are released); reference notes updated | two 0.44 m plate jacks (layers 0 and 1) on anchor-right, position servo at 0.7 for 14 s: stores more than 150 J on every variation (probe: 176.6 J, 442 J used) | fails (no parts) | 0.086 → 0.303, not solved |
| energy-regenerative | **no** | none yet | none. A rigid lever on a fulcrum mount pinned to the dropper and riser rods gets at most 0.52 recovered in kinematics (fulcrum-a only), below the 0.6 threshold. The physics probe of that linkage is disqualified in every variation and the riser peaks at about 0.76 m | not added | 0.00007 → 0.0038, not solved |

Open for energy-regenerative: the 3:1 mass ratio needs the riser to rise at least 1.8 times the dropper fall, and the
mounts and pin positions do not allow that with a rigid lever. Either the fulcrum mounts or the pin positions need moving
(an architect or spec decision), or the threshold needs lowering to what a reference achieves.

## Part 6: robotics passive-walker and balance-platform proofs (2026-12-10)

Both challenges are now proven by hand-built references in `src/challenges/library/robotics/reference.test.ts`. The genomes are
rounded to 3 decimals and run through the real `evaluateGenome`. Each challenge also has a test that a naive machine fails. Tests:
`npx vitest run src/challenges/library/robotics --maxWorkers=1`: 2 files, **32 passed** (10 reference + 22 category).
`npx tsc --noEmit -p .`: no errors. GA: `challenge-lab --gens 20 --pop 32 --seed 1`.

| challenge | proven | spec changes (old → new) | reference (nominal / variations 1–4) | naive machines (fail) | GA first → last |
|---|---|---|---|---|---|
| robo-passive-walker | yes: nominal, all 4 variations, robust (worst 0.998), `shallow` and `rigid` levels | success 1.5 m / ≥ 10 steps → 4 m / ≥ 12 steps (upright ≥ 0.6 and ≤ 4 m/s unchanged); distance norm 0–4 → 0–8 m, walked 0–3 → 0–6 m (steps scaled by 12), posture scaled by 4 m; description names the rimless wheel | rimless wheel: 10 × 40 cm welded spoke legs on a hub, 9 kg torso hanging from the hub on a pin (19.6 kg). 15.9 m, 64 steps, upright 0.998, top speed 1.96 m/s, fitness 0.999 / 16.2–16.8 m, 65–68 steps, all succeed; shallow 10.9 m | single octagon polygon wheel + torso: 0.3 m, no steps. Bare rimless wheel (no torso): the hub tumbles, upright < 0.6 | 0.080 → 0.336, not solved |
| robo-balance-platform | yes: nominal, all 4 variations, robust (worst 0.964). `rough-sea` level not met | deck friction 0.7 → 0.9 (var 0.45–0.9 → 0.7–1.1); lips 8 → 12 cm; last phase ±0.35 m / 0.85 Hz (~1 g, g_eff tilted 65°) → ±0.25 m / 0.72 Hz (~0.5 g; var 0.3–0.45 → 0.21–0.29); first-phase var 0.22–0.4 → 0.24–0.36; success "balanced at the final step" → "balanced ≥ 5 of the 6 s of the last phase" (≥ 14 s balanced and always on deck kept); height objective counts height only while upright, normalised to 0.8 m. Threshold stays 50 cm | braced tower: 0.86 m foot (fills the 0.88 m gap between the lips), 1 m mast, 3 kg top, welded, no motors. Balanced 18/18 s, last phase 6 s, COM 0.66 m, fitness 0.964 / same in all 4 | 0.4 m squat tower: COM 0.32 m, never balanced. Same tower on a 0.3 m or 0.7 m foot: tips over in under 6 s | 0.048 → 0.317, not solved (seed 2, before the height-objective change: 0.056 → 0.375) |

Findings:

- **Rimless wheel.** With 8 spokes the vault-over margin on 4° is knife-edge: 4.4 m unrounded, stalls at 2.8 m once rounded. With
  10–12 spokes it walks robustly at about 0.9 m/s. Steps count because each spoke is its own part (double → single support on every
  landing). A single polygon never changes support. Polygons are capped at 8 vertices, and an octagon stalls.
- **Deck.** The old last phase tilted effective gravity up to 65° from vertical. No machine whose main body stays within 32° of
  vertical can keep its COM over the foot under that. The foot also slid at deck friction 0.45. With the lips and the softer last phase,
  a passive braced tower solves the challenge. A wider foot is the key design choice: 0.70 m fails and 0.86 m succeeds.
  Passive towers stay robust only up to a COM of about 0.66–0.70 m. Heavier tops start rocking against the lips in phase 1.
- **Active balancing is not proven.** A position-servo ankle between a light foot and a heavy mast is too soft and falls within 1 s,
  even with a zero command. The servo gain uses the lower-bound effective inertia, which the light foot dominates. With a 20 kg foot
  it holds, but the COM drops to 0.46 m. A 60 cm threshold was tried: the passive reference still passed, but evolution went flat
  (0.052 → 0.152), so the threshold went back to 50 cm.
- Unverified: GA runs are luck-dependent here (seed 1 vs seed 2 differ by 2×). The rough-sea level has no reference.

## Part 7 update 2: energy-regenerative redesigned and proven (2026-12-10)

Files: `src/challenges/library/energy/regenerative.ts` (spec, id unchanged), `src/challenges/library/energy/references.test.ts`
(+3 tests). Tests: `npx vitest run src/challenges/library/energy`: 3 files, **42 passed**. `npx tsc --noEmit -p .`: no errors.

Why the old spec was unsolvable: pins on two vertical slides cannot share a rigid lever on a fixed fulcrum (the lever end moves on
an arc). The steel feet also jammed a contact lever: the contact point has to slide along the tilted lever, and friction (combined
μ ≈ 0.77 against a default machine part) wedged it at 8 cm of drop. That was found in the first probe of the new layout.

| | old | new |
|---|---|---|
| layout | guides 1.6 m apart, pins on the blocks, fulcrums at (0.4, 1.0), (0.6, 0.6), (0.8, 1.3) | guides 2.1 m apart; each block sits on a stem with a frictionless roller foot (r 0.05 m); four fulcrum brackets 1 m up at x = 0.45 / 0.6 / 0.75 / 0.9 (ideal ratios 3.7 / 2.5 / 2.0 / 1.3 : 1); distance-only eyes on both feet |
| drop | 1.2 m (≈ 706 J) | 0.5 m onto an end stop (≈ 294 J) |
| riser | rests on its stop; slide 0–3 m | starts unsupported; sinks 0.3 m onto a low stop unless held; slide −0.3 to 1.8 m |
| variations | riser 16–24 kg, dropper 52–68 kg (worst-case mass ratio 2.2, below any useful lever ratio) | riser 19–21 kg, dropper 57–63 kg |
| energy metrics | hard-coded 60 / 20 kg | use the varied object masses |
| hold at height | — | passive: a dropper resting on its stop outweighs the riser on the lever |
| objectives | recovered (3, best 0.75), final height (1, 0–2.2), peak (0.5), still (0.5) | recovered (3, best 0.85), final height (1, −0.3 to 1.2 m), reach shaping (0.5: how far right the machine reaches, plus touching each block), still (0.5) |
| success | recovered > 0.6, rise > 1.2 m, still | recovered > 0.7, rise > 1.0 m, still (< 0.1 m/s) |
| duration / difficulty | 10 s / 3 | 8 s / 2 |

Reference (rounded to 3 dp, real `evaluateGenome`): a 2.4 m × 0.06 m beam (density 20) pinned on fulcrum B at −0.395 rad,
0.75 m to the dropper side. It touches both feet at the start.

| variation | recovered | riser final rise | fitness | success |
|---|---|---|---|---|
| 0 (nominal) | 0.790 | 1.185 m | 0.955 | yes |
| 1 | 0.791 | 1.187 m | 0.957 | yes |
| 2 | 0.820 | 1.183 m | 0.976 | yes |
| 3 | 0.855 | 1.183 m | 0.998 | yes |

Margins: the success threshold (0.70) is 0.09 below the worst reference value. A 0.08 m-thick lever fails variation 3, and so
does a 60 kg/m² lever (heavier long arm), so this reference is robust to rounding but is not insensitive to every design change.

Baselines (all fail): empty genome (invalid, fitness −1e6); idle 0.3 m stub hanging from fulcrum D: fitness 0.001, recovered 0,
riser sinks −0.3 m. Wrong ratio (straight lever on fulcrum A, 3.7:1): the dropper stalls after about 0.1 m, recovered 0,
fitness 0.099 on all 4 variations.

GA (`challenge-lab --gens 20 --pop 32 --seed 1`):
- Before the shaping changes: 6e-8 → 9.5e-8 (flat).
- With the reach term and the unsupported riser: 0.039 → 0.075 (still flat). Random levers are short, because the build scale
  comes from the fulcrum spacing.
- With the foot eyes added (they widen the mount spread): **0.086 → 0.651**, not solved. The champion is a rod linkage through
  the eyes: 51 % recovered, riser 0.77 m.

Unverified: whether a rod linkage on the foot eyes can beat the straight lever (no hand-built rod reference); GA on other seeds.

### Part 6 addendum: robo-balance-platform heavy-block loophole (2026-12-10)

`tests/adversarial/library-loopholes-0.test.ts` failed: the heavy-block probe (one plate 0.79 × 1.07 m, 50 kg, sitting in the
deck gap) scored fitness 0.949 and succeeded on the softened deck. Fix: material budget `maxMaterialArea` none → 0.3 m² in
`balancePlatform.ts`, and the description says so. All other values are unchanged from Part 6.

- Probes (nominal): heavy-block (now 0.46 × 0.62 m) 0.293, no success. tiny 0.010, falls-apart 0.014. flung and cart leave the world
  (DQ). empty is invalid.
- The braced-tower reference uses 0.13 m² and is unchanged. Nominal and variations 1–4: 18/18 s balanced, 6 s in the last phase,
  COM 0.66 m, fitness 0.964–0.965, robust worst 0.964.
- New naive check in `reference.test.ts`: full-budget solid blocks (0.46 × 0.62 m, and a deck-wide 0.86 × 0.34 m slab) fail with
  fitness < 0.6.
- GA, 20 gens, pop 32, seed 1: 0.048 → 0.299, not solved.
- Tests: `npx vitest run src/challenges/library/robotics` 32 passed. `library-loopholes-0` and `-1` filtered to `robo-`: 10 passed.
- The solution is still a passive braced frame. Active or compliant stabilisation is not required and has no reference.
