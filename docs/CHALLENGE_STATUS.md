# Challenge solvability status (all 102 built-in challenges)

Compiled on 2026-12-10 from `docs/challenge-status/group-a.md`, `group-b.md` and `group-c.md`. Where a group doc
has a later section ("Part 2" in group A, "Campaign 2" in group C, the post-physics re-check column in group B),
the later evidence is used. The challenge list and ids come from `src/challenges/index.ts`,
`src/challenges/seed/index.ts` and `src/challenges/library/<category>/index.ts`. Titles come from the spec
files. Nothing here was rerun. Every number is copied from the group docs.

**Proof types**

- **evolution**: at least one recorded evolution run (GA, nominal variation unless stated) met the challenge's
  success condition. "+ ref" means a hand-built reference test also passes.
- **reference**: a hand-built reference genome kept in a category `reference(s).test.ts` meets the success
  condition, but no recorded evolution run did.
- **none**: neither of the above. "(no record)" means the challenge is missing from the group docs or its record is
  ambiguous (see "Gaps in records").

Notation: `s1` / `s2` / `s3` = lab seed 1 / 2 / 3. "20 gens" = 592 evaluations at pop 32 (12 gens = 368, 10 gens =
312, 8 gens = 256, 30 gens = 992, 40 gens = 1312, 50 gens = 1432). "a → b" = best-ever fitness at gen 0 → at the end.

## 1. Summary counts

| category | total | proven by evolution | proven by reference only | unproven |
|---|---:|---:|---:|---:|
| seed | 3 | 3 | 0 | 0 |
| locomotion | 10 | 1 | 0 | 9 |
| handling | 10 | 1 | 1 | 8 |
| transmission | 10 | 5 | 3 | 2 |
| civil | 9 | 2 | 2 | 5 |
| energy | 10 | 5 | 1 | 4 |
| dexterity | 10 | 6 | 0 | 4 |
| robotics | 10 | 2 | 3 | 5 |
| automation | 10 | 3 | 2 | 5 |
| precision | 10 | 2 | 8 | 0 |
| experimental | 10 | 5 | 5 | 0 |
| **overall** | **102** | **35** | **25** | **42** |

Check: 35 + 25 + 42 = 102. By group: A (seed, locomotion, handling, transmission, civil) 12 + 6 + 24 = 42;
B (energy, dexterity, robotics) 13 + 4 + 13 = 30; C (automation, precision, experimental) 10 + 15 + 5 = 30. The
group C figures match that doc's own Campaign 2 counts (10 / 15 / 5).

Of the 35 evolution-proven challenges, 11 also have a passing reference test: crate-lift, gap-bridge,
trans-crank-lift, trans-linear-to-rotary, civil-off-centre-load, energy-power-climb, energy-transmission-efficiency,
dexterity-ball-course, dexterity-catch, prec-stage-position, exp-damage. Proven in total (either way): 60 of 102.

Two of the 42 unproven challenges are "unproven (no record)": robo-walker (no record) and civil-impact-barrier
(ambiguous reference record). See section 4.

## 2. Per-challenge status

### seed (3)

| id | title | proof | best evidence | known issues |
|---|---|---|---|---|
| crate-lift | Crate Lift | evolution + ref | Part 2: s1 20 gens 0.242 → 0.988, success gen 10; s2 20 gens 0.291 → 0.995, success gen 15. Reference 0.95 on every variation | Redesigned in Part 2 (lifting eye, crane-mast pivot, 200 N·m motors). The old brief is now the `tall-platform` level. `tests/experiments/improvement.test.ts` margin is thin (GA 0.156 vs random 0.151) |
| gap-bridge | Gap Bridge | evolution + ref | Part 2, 50 gens: s1 0.881 → 0.983 (127.8 → 27.4 kg), success gen 38; s2 0.521 → 0.984 (133.7 → 25.2 kg), success gen 24. Reference (26 kg king-post truss) 0.964 | Success needs a bridge of 30 kg or less. On s2 the fittest individual is not a success (block still moving at 0.22 m/s, limit 0.2) |
| sprint | Sprint | evolution | Part 2: s1 20 gens 0.340 → 0.892, success gen 6; s2 0.114 → 0.913, success gen 4 | Success threshold raised from 10 m to 20 m in Part 2 |

### locomotion (10)

| id | title | proof | best evidence | known issues |
|---|---|---|---|---|
| loco-descent | Soft Cliff Descent | none | s1 10 gens 0.102 → 0.215, no success | Quick Part 1 run only |
| loco-gaps | Gap Crossing | none | Part 2: s1 20 gens 0.200 → 0.233; s2 0.165 → 0.457, no success | Depends on the seed. s1 stalls at the first edge (3.2 m). s2 crosses the 0.4 m gap and drops into the 0.8 m gap |
| loco-limbo | Limbo Run | none | s1 10 gens 0.321 → 0.466, no success | Quick Part 1 run only |
| loco-lunar | Lunar Rover | none | s1 10 gens 0.160 → 0.336, no success | Quick Part 1 run only |
| loco-rough | Rough Terrain Traverse | none | s1 10 gens 0.182 → 0.296, no success | Quick Part 1 run only; weak climb |
| loco-slippery | Slippery Roller Floor | none | Part 2: s1 20 gens 0.159 → 0.474; s2 0.141 → 0.299, no success | s1 climbs 5.7 m of the 9 m roller bed; s2 4.3 m, tumbling. Slowest challenge in group A |
| loco-slope | Steep Slope Ascent | evolution | s1 8 gens 0.645 → 1.000, success gen 2 | Quick Part 1 run; high gen-0 fitness |
| loco-stairs | Stair Climber | none | s1 8 gens 0.061 → 0.132, no success | Quick Part 1 run only |
| loco-stepping-stones | Wobbly Stepping Stones | none | Part 2: s1 20 gens 0.197 → 0.424; s2 0.188 → 0.452, no success | Both champions advance 6.0 m |
| loco-tunnel | Winding Duct | none | s1 8 gens 0.076 → 0.194, no success | Quick Part 1 run only |

### handling (10)

| id | title | proof | best evidence | known issues |
|---|---|---|---|---|
| handling-fragile-cargo | Fragile Delivery | none | s1 20 gens 0.046 → 0.747, no success | No reference |
| handling-irregular-lift | Awkward Bracket Lift | reference | Reference (levelled spreader hoist) 0.93 on every variation. Evolution s1 20 gens 0.239 → 0.483 (same after the physics change), no success | Champion lifts the bracket to 1.8 m, but upside down |
| handling-pick-place | Pick and Place | none | s1 12 gens 0.066 → 0.139, no success | Quick Part 1 run only |
| handling-pit-extract | Pit Extraction | none | s1 12 gens 0.025 → 0.091, no success | Was flat before a shaping change; quick run only |
| handling-platform-transfer | Gap Transfer | none | s1 12 gens 0.037 → 0.089, no success | Quick Part 1 run only |
| handling-retrieve-alcove | Alcove Retrieval | none | s1 12 gens 0.065 → 0.092, no success | Weak climb; quick run only |
| handling-sort-mass | Weigh-Gate Sorter | none | Part 2: s1 20 gens 0.253 → 0.403; s2 0.375 → 0.514, no success | Champions bin 2 of 4 parcels correctly |
| handling-sort-size | Size Sorter | evolution | Part 2: s1 20 gens 0.697 → 1.000, success gen 4 (nominal); s2 0.387 → 0.695, no success | Nominal only. The s1 champion is tuned to the nominal release order: 1.0 on 3 of 5 variations (robust mean 0.876, not a robust success) |
| handling-stack | Block Stacker | none | s1 8 gens 0.016 → 0.059, no success | Quick Part 1 run only |
| handling-steady-hold | Steady Hold | none | s1 8 gens 0.014 → 0.055, no success | Quick Part 1 run only |

### transmission (10)

| id | title | proof | best evidence | known issues |
|---|---|---|---|---|
| trans-around-obstacle | Over the Wall | reference | Reference (two arched side-rod frames, quartered 90°) 1.0 on every variation. Evolution s1 20 gens 0.158 → 0.256, no success | Weak climb |
| trans-crank-lift | Crank Lift | evolution + ref | s1 20 gens 0.074 → 0.938, success gen 10 (identical after the physics change). Reference 0.73 | Champion is degenerate: it turns the input only 2.9 rad, and the platform load back-drives the torque-limited input |
| trans-intermittent | Indexing Drive | evolution | s1 20 gens 0.376 → 0.978, success gen 7 | – |
| trans-lever-press | Lever Press | evolution | s1 20 gens 0.285 → 1.000, success gen 3 | – |
| trans-linear-to-rotary | Piston to Flywheel | evolution + ref | s1 20 gens 0.036 → 0.975, success gen 8; after the physics change 0.036 → 1.000, success gen 17. Reference (slider-crank) 1.0 on every variation | – |
| trans-reciprocator | Reciprocating Ram | evolution | s1 20 gens 0.831 → 1.000, success gen 1 | Easy: the generator's crank + rod nearly solves it at gen 0 |
| trans-reduction | Precise 4:1 Reduction | reference | Reference (plain 0.1 / 0.4 m friction pair) 0.994 on every variation. Evolution Part 2: s1 20 gens 0.138 → 0.539; s2 0.000 → 0.218, no success | Evolution finds only linkages. Random generation puts a wheel on each hub in about 0.7% of genomes |
| trans-reverser | Direction Reverser | none | s1 20 gens 0.037 → 0.546, no success | No reference |
| trans-speed-up | Gear Up | reference | Reference (friction pair) 0.836 on every variation. Evolution Part 2: s1 20 gens 0.035 → 0.261; s2 0.226 → 0.455, no success | Same as trans-reduction: evolution finds linkages only (ratio 1.4 / 2.4) |
| trans-twin-pistons | Anti-Phase Twin Pistons | none | s1 20 gens 0.000 → 0.823, no success | No reference |

### civil (9)

| id | title | proof | best evidence | known issues |
|---|---|---|---|---|
| civil-cantilever | Cliff Cantilever | none | s1 20 gens 0.049 → 0.412, no success | No reference |
| civil-deployable-bridge | Deployable Bridge | reference | Reference (two-leaf servo-folded bridge) succeeds on every variation (mean 0.89). Evolution s1 20 gens 0.012 → 0.088; after the physics change 0.011 → 0.050, no success | Default gap is now 2 m; the reference fails the 3 m `wide-gap` level |
| civil-even-pads | Even Footing | none | s1 20 gens 0.176 → 0.344, no success | Weak climb; no reference |
| civil-folding-mast | Folding Mast | none | s1 20 gens 0.105 → 0.168, no success | Weak climb; "no change (time)" |
| civil-impact-barrier | Crash Cushion | none (no record) | s1 20 gens 0.281 → 0.786 (same after the physics change), no success | Champion is 24.7 kg; success needs 15 kg or less. The ref column reads "(notes)" and no reference test exists (see section 4) |
| civil-light-tower | Lightweight Tower | reference | Reference (7 kg welded T-column) 0.975 on every variation. Evolution s1 20 gens 0.119 → 0.413; after the physics change 0.119 → 0.420, no success | Champion holds the cap at 1.9 m |
| civil-off-centre-load | Off-Centre Load | evolution + ref | s1 20 gens 0.163 → 0.973, success gen 4; after the physics change 0.163 → 0.937, success gen 13. Reference (pinned A-frame + prop) 0.996 | Was solved by one welded column before the fix (deck lugs and footings now take pins and struts only) |
| civil-uneven-gap | Uneven Gap | none | s1 20 gens 0.627 → 0.775, no success | Near: the wheel stops at x = 0.3 m, just short of the low bank. High gen-0 fitness |
| civil-wind-tower | Wind-Braced Mast | evolution | s1 20 gens 0.075 → 0.988, success gen 8 | – |

### energy (10)

| id | title | proof | best evidence | known issues |
|---|---|---|---|---|
| energy-cost-of-transport | Frugal Traveller | evolution | s1 20 gens 0.374 → 1.000, success. Re-check on current physics: 4 gens 0.374 → 0.956, success (robust 0.961) | – |
| energy-counterweight-crane | Counterweight Crane | evolution | s1 20 gens 0.722 → 0.927, success (not at gen 0). Re-check: 4 gens 0.722 → 0.877, success (robust 0.459) | High gen-0 fitness; weak robust score |
| energy-efficient-lift | Efficient Hoist | none | s1 20 gens 0.003 → 0.374, no success | Lift 0.42 m, efficiency 0.50 |
| energy-flywheel | Flywheel Smoothing | reference | Reference (heavy wheel welded to the hub) 0.98 on every variation. Evolution s1 20 gens 0.647 → 0.782, s2 0.671 → 0.792, re-check 0.660 → 0.802, no success | Success loosened to CV < 0.18 (was 0.12) because of the drive servo's speed-ripple floor (open issue 3 in group B) |
| energy-power-climb | 40-Watt Hill Climb | evolution + ref | s2 20 gens 0.389 → 0.812, success. s1 0.020 → 0.667, re-check 0.014 → 0.687, no success. Reference (cart) 1.0 | Single-seed evolution success |
| energy-regenerative | Regenerative Drop | none | s1 20 gens 0.0007 → 0.270, no success. Re-check 4 gens 0.000 → 0.000 | Recovered 0.16 |
| energy-slow-release | Slow Release | evolution | s1 20 gens 0.321 → 0.949, success. Re-check 4 gens 0.168 → 0.318 | Gen-0 best moved with the physics change |
| energy-store-spring | Wind and Latch | none | s1 20 gens 0.048 → 0.477, no success | Champion stores 77 J, efficiency 0.66. A reference attempt failed (open issue 4 in group B) |
| energy-transmission-efficiency | Efficient Transmission | evolution + ref | s1 20 gens 0.015 → 0.827, success; re-check 20 gens 0.015 → 0.827, success. Reference (twin quartered rods) 1.0 | Not robust (robust 0.295) |
| energy-vibration | Vibration Killer | none | s1 20 gens 0.250 → 0.517, no success | rms 0.22 m/s |

### dexterity (10)

| id | title | proof | best evidence | known issues |
|---|---|---|---|---|
| dexterity-ball-course | Pegboard Ball Run | evolution + ref | s2 20 gens 0.264 → 1.000, success. s1 0.245 → 0.481, re-check 0.270 → 0.320, no success. Reference (strut-raised ramp) 1.0 nominal | Single-seed evolution success; the reference is checked nominally |
| dexterity-carry-upright | Keep It Upright | evolution | s1 20 gens 0.065 → 0.827, success. Re-check 4 gens 0.063 → 0.224 | – |
| dexterity-catch | Soft Catch | evolution + ref | s1 20 gens 0.193 → 1.000, success (13% of gen 20). Reference (passive tray) nominal | Not reliable. s2 0.189 → 0.228 (flat). The 20-gen s1 re-check on current physics reached only 0.193 → 0.374 (see section 4) |
| dexterity-narrow-opening | Through the Hatch | evolution | s2 20 gens 0.155 → 0.995, success (robust 0.60). s1 0.074 → 0.254, re-check the same, no success | Single-seed evolution success; no reference |
| dexterity-open-door | Hold the Flap Door | none | s1 20 gens 0.167 → 0.585, no success | Door held open 2.3 s of the 3 s needed |
| dexterity-rotate-object | Stand It Up | evolution | s1 20 gens 0.0005 → 0.640, success. Re-check 4 gens 0.001 → 0.009 | – |
| dexterity-separate-hooks | Unhook the Latch | none | s1 20 gens 0.056 → 0.238, no success | Separation 0.66 m; never "separated" |
| dexterity-sliding-latch | Set the Sliding Latch | none | s1 20 gens 0.193 → 0.455, no success | – |
| dexterity-turn-handle | Crank the Handle | none | s1 20 gens 0.058 → 0.357, no success | – |
| dexterity-two-controls | Lever, Then Button | evolution | s1 20 gens 0.167 → 0.986, success. Re-check 4 gens 0.167 → 0.167 | – |

### robotics (10)

| id | title | proof | best evidence | known issues |
|---|---|---|---|---|
| robo-actuator-loss | Limp Home | none | s1 20 gens 0.028 → 0.560, no success | 9.5 m after the motor loss. Robust: DQ in 1 of 4 variations |
| robo-balance-platform | Ship Deck Balance | none | s1 20 gens 0.038 → 0.083, no success (FLAT) | Needs active balancing (sensor feedback). Champion is invalid under robust evaluation (energy-gain) |
| robo-crawler | Crawl Space Robot | evolution | s1 20 gens 0.173 → 0.742, success (22% of gen 20); robust 0.756 | – |
| robo-hopper | Hopping Robot | none | s1 20 gens 0.112 → 0.479, no success | 10.4 m, 8 hops, 8% airborne |
| robo-obstacle-course | Mixed Obstacle Course | reference | Reference (0.38 m-wheel cart) 0.93 on every variation. Evolution s1 20 gens 0.116 → 0.157 (FLAT), no success | Random wheels are too small and stall at the 28 cm log. Champion is invalid under robust evaluation |
| robo-passive-walker | Passive Dynamic Walker | none | s1 20 gens 0.032 → 0.080, no success | Weak climb (1.0 m) |
| robo-self-righting | Self-Righting Robot | evolution | s1 20 gens 0.828 → 0.993, success (34% of gen 20); robust 0.729 (worst 0.067) | High gen-0 fitness (not solved at gen 0). Re-check 4 gens 0.563 → 0.667 |
| robo-sensor-docking | Sensor Docking | reference | Reference (distance ray + Schmitt trigger) 0.997 on every variation and the `tight` level. Evolution s1 20 gens 0.753 → 0.800 (FLAT), no success | Nominal brief is solvable open-loop by design; only robust evaluation tests sensing |
| robo-shape-shifter | Shape-Shifter | reference | Reference (folding-mast cart) 1.0 on every variation. Evolution s1 20 gens 0.288 → 0.363 (FLAT), no success | Random machines rarely raise anything after driving |
| robo-walker | Legged Walker | none (no record) | No record in group B | Missing from the group B doc (see section 4) |

### automation (10)

Group C names challenges by file name. The mapping to ids is assemble → auto-peg-in-hole, elevator →
auto-elevator-cycle, transfer → auto-platform-transfer. The others are `auto-<file name>`.

| id | title | proof | best evidence | known issues |
|---|---|---|---|---|
| auto-corner | Round the Corner | reference | Reference (wedge slide + run-out flap + gantry pusher) 0.987. Evolution s1 40 gens 0.107 → 0.125, no success | Reference is sensitive: 3 of 8 variations solve |
| auto-counter | Token Counter | none | s2 40 gens 0.068 → 0.362, no success (8 counted; dial 3.8 rad of 8.4 needed) | Passive ratchet geometry not designed |
| auto-distributor | Three-Way Distributor | evolution | s1 20 gens 0.722 → 1.000, success gen 5 (16% of pop); re-verified on current physics 1.000 (19%) | High gen-0 fitness from chaotic deflectors |
| auto-elevator-cycle | Elevator Cycle | none | s1 20 gens 0.051, no success; re-verify 0.0016 → 0.045 (12 gens) | Weakest challenge in group C; not attempted further |
| auto-feeder | Hopper Feeder | none | s3 40 gens 0.051 → 0.730 (4 of 6 fed), no success. Hand-built paddle wheel reached 5 of 6 (0.852), not kept as a test | "Unproven (near)". The hand-built throw is chaotic in phase and speed |
| auto-orient | Bolt Orienter | none | s2 40 gens 0.003 → 0.670 (2 of 3), no success | Needs an end-for-end flip of each bolt; not designed by hand |
| auto-peg-in-hole | Peg in Hole | none | s1 20 gens 0.265, no success | Peg lies flat 1.3 m from a 0.17 m hole. There is no gripper or latch primitive |
| auto-platform-transfer | Moving-Platform Transfer | evolution | s1 40 gens 0.178 → 0.961, success from gen 17 (19% of pop at gen 40) | – |
| auto-spacing | Takt Feeder | reference | Reference (two-pin escapement, open-loop release) 0.83, on-takt 0.937, 6 delivered. Evolution s1 40 gens 0.447 → 0.716, no success (on-takt 0.874 of 0.9) | – |
| auto-untangle | Untangle the Castings | evolution | s1 20 gens 0.372 → 1.000, success (13% of pop); re-verified 1.000 at 12 gens (22%) | Success generation not recorded |

### precision (10)

Group C names challenges by file name. The mapping is camProfile → prec-cam-profile, comTrace → prec-com-trace,
gimbal → prec-level-platform, holdAngle → prec-hold-orientation, indexing → prec-indexing, isolation →
prec-vibration-isolation, pressForce → prec-contact-force, speed → prec-constant-speed, stage →
prec-stage-position, sync → prec-sync.

| id | title | proof | best evidence | known issues |
|---|---|---|---|---|
| prec-cam-profile | Rise–Dwell–Return | reference | Reference (12-step position sequence on a rocker) 0.88. Evolution s1 20 gens 0.111 → 0.346, no success | Default success relaxed; the old condition is now the `precise` level |
| prec-com-trace | Harmonic Tracer | evolution | s1 20 gens 0.834 → 1.000, success (53% of pop); re-verified 1.000 at 8 gens | Default circle is easy; the figure-eight level is the hard one |
| prec-constant-speed | Constant-Speed Feed | reference | Reference (two-wheel cart with flywheel weights) 0.984, rms 0.012 m/s, on-speed 1.00. Evolution s1 20 gens 0.680 → 0.873, no success | – |
| prec-contact-force | Force-Controlled Press | reference | Reference (series-elastic ram) 0.95. Evolution s1 20 gens 0.000 → 0.420, no success | No force sensor or torque-mode motor, so force control needs mechanical compliance |
| prec-hold-orientation | Hold the Vane | reference | Reference (1 m lever, 3-step position sequence) 0.87. Evolution s2 20 gens 0.197 → 0.420, no success | Success changed to settled RMS (transient windows masked) |
| prec-indexing | Index Turret (Geneva Drive) | reference | Reference (crank + gravity detent) 0.913; 7 of 8 variations solve. Evolution s1 40 gens 0.006 → 0.093, no success | – |
| prec-level-platform | Ship's Gimbal | reference | Reference (servo pivot driven by a neuron on the tilt sensor) 0.967, rms tilt 0.005 rad. Evolution s1 20 gens 0.145 → 0.286, no success | – |
| prec-stage-position | Positioning Stage | evolution + ref | s1 30 gens 0.000 → 1.000, success from gen 18 (25% at gen 30), on current physics. Reference (prismatic ram on a welded column) 0.995 | The 8-gen re-verify run did not solve it (0.373); the 30-gen run did |
| prec-sync | Synchronised Wheels | reference | Reference (free friction wheel between the two wheels) 1.00. Evolution s2 20 gens 0.101 → 0.250, no success | An earlier "jam both wheels" exploit was closed |
| prec-vibration-isolation | Vibration Isolation Mount | reference | Reference (deck on a soft prismatic spring) 0.90. Evolution s1 20 gens 0.220 → 0.633, no success | Default success relaxed; the old 0.012 m/s condition is now the `precise` level |

### experimental (10)

| id | title | proof | best evidence | known issues |
|---|---|---|---|---|
| exp-changing-world | Shifting World | reference | Reference (2WD big-wheel cart, 150 N·m) succeeds nominally. Evolution s1 20 gens 0.110 → 0.385, no success | Reference fails variation 3 |
| exp-damage | Battle Damage | evolution + ref | s2 30 gens 0.289 → 1.000, success from gen 6 (38% of pop by gen 10). s1 30 gens 0.053 → 0.625. Reference (4WD cart, four coaxial pins per wheel) succeeds with 2 joints broken | Physics side effect: breaking a weld between overlapping parts gives `penetration`, so the candidate is invalid (6 of 60 random genomes) |
| exp-disturbances | Shove Test | evolution | s1 20 gens 0.365 → 0.993, success (69% of pop); re-verify 0.686 at 8 gens (22%) | – |
| exp-high-gravity | Heavy World (3 g) | evolution | s1 20 gens 0.039 → 0.9995, success from gen 1 (69% of pop); re-verify 0.893 at 8 gens (72%) | Possibly too easy at the default level |
| exp-minimal-carrier | Featherweight Carrier | reference | Reference (0.8 m beam + two r 0.12 m driven wheels) area under 0.2 m². Evolution s1 40 gens 0.094 → 0.780, no success (area 0.385 vs 0.35 required) | – |
| exp-multitask | Two Jobs, One Machine | reference | Reference (0.45 m-wheel cart rams the crate twice, then climbs over it) fitness above 0.95. Evolution s1 20 gens 0.275 → 0.525, no success | – |
| exp-procedural | Procedural Gauntlet | reference | Reference (2WD big-wheel cart) all 8 variations succeed. Evolution s1 30 gens 0.105 → 0.169, no success (flat at 3.4 m) | Generated terrain needs large wheels that random genomes rarely have |
| exp-three-parts | Three-Part Challenge | reference | Reference (chassis plate + two r 0.35 m wheels, one driven) fitness above 0.8. Evolution s1 40 gens 0.149 → 0.413, no success (9.8 m of 12) | – |
| exp-three-routes | Under, Through or Over | evolution | s1 20 gens 0.470 → 1.000, success (59% of pop); re-verify 0.906 at 8 gens (75%) | – |
| exp-vibrobot | Vibrobot (passive joints only) | evolution | s1 20 gens 0.301 → 0.981, success (66% of pop); re-verify 0.869 at 8 gens (9%) | – |

## 3. Unproven challenges (42)

The reason column quotes or closely paraphrases the source doc. "No reason given" means the doc records a
non-succeeding run and no reference, with nothing more.

| id | category | reason in the source docs |
|---|---|---|
| loco-descent | locomotion | Climbing 0.102 → 0.215 in a 10-gen quick run. Not rerun in Part 2 (time). No reference |
| loco-gaps | locomotion | Seed-dependent. s1 stalls at the first gap edge; s2 crosses the 0.4 m gap and drops into the 0.8 m gap. No reference |
| loco-limbo | locomotion | 10-gen quick run only (0.321 → 0.466). No reference |
| loco-lunar | locomotion | 10-gen quick run only (0.160 → 0.336). No reference |
| loco-rough | locomotion | 10-gen quick run only, weak climb (0.182 → 0.296). No reference |
| loco-slippery | locomotion | Best champion climbs 5.7 m of the 9 m roller bed in 20 gens. No reference |
| loco-stairs | locomotion | 8-gen quick run only (0.061 → 0.132). No reference |
| loco-stepping-stones | locomotion | Champions advance 6.0 m in 20 gens. No reference |
| loco-tunnel | locomotion | 8-gen quick run only (0.076 → 0.194). No reference |
| handling-fragile-cargo | handling | No reason given (0.046 → 0.747, no success, no reference) |
| handling-pick-place | handling | 12-gen quick run only (0.066 → 0.139). No reference |
| handling-pit-extract | handling | 12-gen quick run only (0.025 → 0.091). No reference |
| handling-platform-transfer | handling | 12-gen quick run only (0.037 → 0.089). No reference |
| handling-retrieve-alcove | handling | 12-gen quick run only, weak climb. No reference |
| handling-sort-mass | handling | Champions bin 2 of 4 parcels correctly. No reference |
| handling-stack | handling | 8-gen quick run only (0.016 → 0.059). No reference |
| handling-steady-hold | handling | 8-gen quick run only (0.014 → 0.055). No reference |
| trans-reverser | transmission | No reason given (0.037 → 0.546, no success, no reference) |
| trans-twin-pistons | transmission | No reason given (0.000 → 0.823, no success, no reference) |
| civil-cantilever | civil | No reason given (0.049 → 0.412, no success, no reference) |
| civil-even-pads | civil | Weak climb (0.176 → 0.344). No reference |
| civil-folding-mast | civil | Weak climb (0.105 → 0.168). "No change (time)". No reference |
| civil-impact-barrier | civil | **Unproven (no record).** Champion is 24.7 kg; success needs 15 kg or less. The ref column says "(notes)", not a reference test (section 4) |
| civil-uneven-gap | civil | The wheel stops at x = 0.3 m, just short of the low bank. No reference |
| energy-efficient-lift | energy | Lift 0.42 m, efficiency 0.50. No reference |
| energy-regenerative | energy | Recovered 0.16 (re-check 0.000 after 4 gens). No reference |
| energy-store-spring | energy | Champion stores 77 J at efficiency 0.66. The reference attempt failed: a distance link or rod to the ballast hook turned freely but never lifted the ballast (cause not traced) |
| energy-vibration | energy | rms 0.22 m/s. No reference |
| dexterity-open-door | dexterity | Door held open 2.3 s of the 3 s needed. No reference |
| dexterity-separate-hooks | dexterity | Separation 0.66 m, never "separated". No reference |
| dexterity-sliding-latch | dexterity | No reason given (0.193 → 0.455, no success, no reference) |
| dexterity-turn-handle | dexterity | No reason given (0.058 → 0.357, no success, no reference) |
| robo-actuator-loss | robotics | 9.5 m after the motor loss, no success. No reference |
| robo-balance-platform | robotics | FLAT. Needs active balancing (sensor feedback). A "time on deck" stepping stone was tried and reverted. No reference |
| robo-hopper | robotics | 10.4 m, 8 hops, 8% airborne, no success. No reference |
| robo-passive-walker | robotics | Weak climb (1.0 m). No reference |
| robo-walker | robotics | **Unproven (no record).** Not in group B |
| auto-counter | automation | Passive ratchet geometry not designed (best: 8 counted, dial 3.8 of 8.4 rad) |
| auto-elevator-cycle | automation | Not attempted further. Needs lifting cans 1.25 m onto a shelf; object mounts would make it tractable |
| auto-feeder | automation | Near: 4 of 6 fed by evolution, 5 of 6 by a hand-built machine whose throw is chaotic (not kept as a test) |
| auto-orient | automation | Needs an end-for-end flip of each bolt; not designed by hand (best 2 of 3 by evolution) |
| auto-peg-in-hole | automation | Peg lies flat 1.3 m from a 0.17 m hole; envelope keeps the machine above it. No gripper or latch primitive; not attempted further |

Count: 9 + 8 + 2 + 5 + 4 + 4 + 5 + 5 = 42.

## 4. Gaps in records

1. **robo-walker has no record.** It is registered in `src/challenges/library/robotics/index.ts`, but
   `group-b.md` lists only 9 robotics challenges and omits it. It is counted as unproven (no record). The spec's
   own `reference.notes` mentions a GA 10x24 run of about 5-6 m. That is not in the group docs and claims no
   success.
2. **civil-impact-barrier's reference is ambiguous.** Its ref column in `group-a.md` reads "(notes)", not "yes".
   `src/challenges/library/civil/references.test.ts` has tests only for off-centre-load, light-tower and
   deployable-bridge. The spec's `reference.notes` describes an earlier hand-built cushion (11.4 kg, 0.85-0.87,
   succeeded on all 4 variations), but it is not a kept test, and it is unclear whether it predates the objective
   change. Counted as unproven (no record). A reference test would move it to "reference".
3. **dexterity-catch's evolution evidence was not reproduced.** The only evolution success is the s1 20-gen run in
   the main campaign table. The post-physics-change 20-gen s1 re-check reached only 0.193 → 0.374, and s2 was flat.
   The doc calls it "not reliable". It is counted as evolution under the literal rule (a recorded run met success).
   If reproduction on current physics is required, it moves to reference (passive tray), giving 34 evolution /
   26 reference / 42 unproven.
4. **Some evolution successes rest on one seed, at a time the docs don't place.** energy-power-climb,
   dexterity-ball-course and dexterity-narrow-opening succeeded only on s2. Group B does not say whether those s2
   runs came before or after the welded-compound physics change, and the s1 re-checks on current physics did not
   succeed. dexterity-narrow-opening has no reference to fall back on.
5. **Some evolution successes predate the physics change.** Group A's evolution successes for trans-reciprocator,
   trans-lever-press, trans-intermittent, civil-wind-tower and loco-slope come from Part 1 runs made before the
   welded-compound physics change. The re-verification list does not include them. In group B, the 4-gen re-checks
   of energy-slow-release, dexterity-carry-upright, dexterity-rotate-object, dexterity-two-controls, robo-crawler
   and robo-self-righting did not reach success. The doc says those short re-checks "confirm validity and gen-0
   behaviour, not final classes". Group C states that all its evolution-solved challenges still solve after the
   change, except stage, which Campaign 2 then solved in 30 gens.
6. **Order of sections in group A.** The "Re-verification after the physics change" section comes after Part 2 in
   the file, but its contents (trans-speed-up "before" 0.092, the connectivity issue still open) show it ran
   between Part 1 and Part 2. Part 2 numbers were used where both exist. This changes no classification.
7. **Two handling runs unnamed.** The group A method says two handling challenges were not run in Part 1 (time) but
   does not name them. All 10 handling rows have numbers now; handling-sort-mass and handling-sort-size are covered
   by Part 2 runs.
8. **Ids in group C.** Group C names challenges by file path (`automation/assemble`, `precision/gimbal`, ...). They
   were mapped to spec ids by file name, as shown under the automation and precision tables. Groups A and B use the
   spec ids directly.
