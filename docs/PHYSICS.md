# Physical model and limitations

> **Simulation ≠ validated engineering design.** Invention Machine evaluates
> mechanisms in a simplified, planar rigid-body simulation tuned for
> *robustness and speed of evolutionary search*, not for predictive accuracy.
> A design that scores well here has demonstrated that it works **in this
> model**. It has not been checked for material strength, fatigue, tolerances,
> friction losses, backlash, manufacturability or safety, and it may rely on
> idealised components (below) that do not exist in that form. Treat every
> evolved invention as a *concept sketch* that needs real engineering analysis
> and physical prototyping before anybody builds or relies on it. See also
> [FABRICATION.md](FABRICATION.md).

The authoritative, machine-readable description of the model is
`PHYSICS_INFO` in `src/physics/info.ts` (tunables in `src/physics/constants.ts`);
this page explains it for users. Measured throughput on the development
machine is in [EVOLUTION.md § Throughput](EVOLUTION.md#throughput) and
`docs/experiments/bench.json`.

## 1. Planar world, units and conventions

| aspect | model |
|---|---|
| engine | Rapier2D 0.21 (`@dimforge/rapier2d-compat`), WASM, CPU, single-threaded per simulation |
| dimension | **planar (2D)**: x → right, y → up. Parts are rendered as extruded solids but have no depth physics |
| units | SI: m, kg, s, rad, N, N·m, J, W |
| mass | **areal density** (kg/m²) × exact shape area — "unit depth". A 1 m × 0.1 m beam at 500 kg/m² weighs 50 kg |
| inertia | exact for the same planar shapes (cams: exact union of two discs) |
| out-of-plane | none: no torsion about the long axis, no lateral buckling, no wobble, no 3D contacts |
| layers | 4 collision layers. Two machine parts collide only if they share a layer **and** are not directly jointed, so linkages may cross like real mechanisms built on offset planes. Parts welded into one rigid structure (weld cluster, §3) never collide with each other; same-layer parts of two directly jointed bodies, at least one a weld cluster, that already overlap by > 1 mm as built pass through each other, and so do same-layer parts of a weld cluster that overlap by > 1 mm when a weld break splits them into separate bodies (permanently). The "directly jointed" rule also covers the ground: a part jointed directly to a ground mount (any joint type, a rope included) never collides with the terrain (all terrain pieces, on every layer), while the other parts of its weld cluster still do |

Consequences of the planar assumption: walkers cannot fall sideways, wheels
cannot steer or tip over laterally, bridges cannot buckle out of plane, and
anything "behind" something else on another layer passes through it freely.
Machine parts on **every** layer collide with terrain and with challenge objects;
the only scenery they pass through is objects marked `sensor` or
`collidesWithMachine: false` (e.g. the *crate-lift* crane mast "behind the working
plane"), which the viewer draws as translucent background. See §9 for what the
viewer shows where parts legitimately pass through each other, and how often.

## 2. Time integration and solver

| setting | value |
|---|---|
| timestep | fixed, exactly the challenge's `simulation.timestep` (1/60, 1/120 or 1/240 s); one Rapier step per simulation step |
| solver iterations | max(6, ⌈1680 Hz · dt⌉) per step: 28 at 1/60 s, 14 at 1/120 s, 7 at 1/240 s (Rapier default is 4; before 2026-12-11 always 6). Rapier's iterations are substeps, so this fixes the substep rate at ≈ 1680 Hz of simulated time |
| contact stiffness | contact natural frequency 90 Hz (Rapier default 30 Hz; before 2026-12-11 the default). Static scenery (terrain, static objects, the ground-mount anchor) is a zero-velocity *kinematic* Rapier body, because this Rapier build solves contacts against *fixed* bodies with a built-in stiffness that ignores the configured frequency. See §9 "Contact stiffness under load" |
| sleeping | disabled — every body is simulated every step |
| CCD | continuous collision detection on every dynamic body (machine parts and dynamic objects; before 2026-12-11 only those with smallest dimension < 0.25 m) |
| speculative contacts | contacts are predicted between colliders closer than a per-step distance = 1.25 × (the two largest body surface sweeps (\|v\| + \|ω\|·bounding radius)·dt this step, pending impulses and gravity included), clamped to [0.02 m, 0.5 m] (Rapier's default is a fixed 0.02 m) |
| settle phase | `settleTime` seconds before scoring: motors, controllers, drives, events and kinematic motions are inactive; `probe.time` is negative |

The speculative-contact distance matters for fast, thick bodies (too thick for
CCD): with Rapier's fixed 0.02 m, a 0.7 × 0.5 m plate swung at 3 m/s and 9 rad/s
moved 6.7 cm per step at its corner and ended up to 6.5 cm inside a static wall
before the solver saw the contact, and a machine landing at ≈ 4 m/s entered the
floor by 2.4 cm, after which the depenetration of its jointed parts created
≈ 700 J (flagged `energy-gain`). With the adaptive distance such impacts stay
within ≈ 2 mm of the surface (pure translation, rotation and both at 1/60 and
1/240 s are covered by `src/physics/integrity.test.ts`). Cost: ≈ 5–10 %
evaluation time.

Rapier is an impulse-based, iterative solver. Joints are therefore slightly
compliant under large loads (rigid distance joints show ≈1–3 % transient length
error), stacked contacts can jitter, and very stiff / very light combinations
converge over several steps. Smaller timesteps reduce these effects at a
proportional cost in evaluation time.

## 3. Components

### Parts (all physical rigid bodies)

| kind | geometry | notes |
|---|---|---|
| beam | slender box (length × thickness) | lever arms, links, legs, struts |
| plate | box (width × height) | chassis, panels |
| wheel | disc | rolls on contact friction; **no rolling resistance** |
| gear | disc of pitch radius | collides as a disc; meshing is the *idealised* coupling below |
| cam | base circle ∪ offset lobe circle | physical contact cam |
| weight | dense compact disc | counterweights, ballast |
| polygon | convex, 3–8 vertices | wedges, scoops, feet |

Friction (Coulomb, per material pair) and restitution are per part; challenge
terrain/objects use named materials.

### Joints

| kind | fidelity | model |
|---|---|---|
| revolute | physical | pin joint; optional limits, motor and torsional spring-damper (the spring is idealised) |
| prismatic | physical | slider along an axis in body A's frame; limits, optional motor / linear spring |
| weld | physical | exactly rigid connection (structural frames): welded parts form one rigid body, see *Weld clusters* below |
| spring | **idealised** | massless linear spring-damper between anchors (Rapier implicit spring: stable for every stiffness within limits) |
| distance | **idealised** | massless rigid rod, or a rope (`rope: true`, max length only) |

Joint coordinates are measured from the **built** configuration (angle 0 and
slide 0 as built). Anchors of revolute/weld/prismatic joints are made
coincident at build time; limits that exclude the built pose are widened to
include it. Optional `breakForce` breaks a joint when its (reconstructed, see §6)
2-step-average reaction force exceeds the limit.

**Challenge joint loads** (`load` on a challenge revolute/prismatic joint).
The viscous part −c·q̇ is an explicit effort, capped so it can at most remove
90 % of the joint's own speed in one step. The Coulomb part is **stick-slip
friction**: a rigid Rapier velocity-motor row on the joint axis whose force is
bounded by `coulomb` (on a second, unlimited joint of the same kind when the
joint's motor slot holds a spring-damper), solved together with limits,
contacts and the other constraints. A joint at rest stays at rest under any
net effort ≤ `coulomb` (static friction); above it, it moves with the net
effort F − F_c (kinetic friction = F_c, no separate static/kinetic
coefficients, no Stribeck effect). The row's force never exceeds F_c and only
opposes the relative motion, so it cannot reverse a coasting joint (measured:
coasting slider and hinge stop at v₀·m/F_c within 3 %, no backward motion
> 1e-5). Rapier's position stabilisation of the joint's other rows leaves a
slow creep under a sustained load (≈ 0.035 rad/s for a 1 kg, 1 m arm held
horizontal); the row therefore holds a JS-tracked stick anchor with a small
return speed (½·offset per step), and the anchor follows the joint whenever it
is > 1 mm (or 1 mrad) away or still coasting after a slip. Residual stick
offset: bounded, ≈ 2 × the per-step creep (measured 6e-5 m for a sprung slider,
7.8e-4 rad for the arm above after 10 s, not growing). The friction force is not part of the reported
`jointState` effort of the joint (it appears in the reconstructed reaction
force instead).

**Weld clusters.** Parts connected by machine welds (directly or through other
welded parts) are simulated as ONE Rapier rigid body that carries all their
colliders (each collider keeps its part's material, layer, sensor flag and
contact attribution); mass, COM and inertia are the exact sums. Per-part poses,
velocities, masses, frames and contacts are still reported, derived exactly
from that body, so welded parts never drift relative to each other. Other
joints (pins, sliders, rods, springs, gears, motors) attach to the cluster at
the part's anchor. Welds inside a cluster are not solver constraints, so they
cannot store and return energy (earlier, welds solved as constraints were
compliant, and a welded frame hitting the ground regained up to ≈ 1 kJ of the
impact energy on the next step — the D5 exploit). Their reaction forces are
still reconstructed per part (§6), so `peakJointForce`, `breakForce` and
structural challenges work as before. When a breakable weld breaks (its
`breakForce` or a `breakJoint` event) the body splits into its remaining welded
components with the exact rigid velocity field (momentum and kinetic energy
continuous). Parts that end up in different pieces but overlap by > 1 mm at the split (same layer, inside each other while welded) pass through each other from then on instead of colliding deep inside each other (which raised `penetration` and invalidated the design). Redundant welds (loops) are harmless. A joint whose two ends lie in
the same cluster is inert; a motor on it is inactive and reported in
`sim.warnings`, as are motors of joints that together lock two bodies
(two pins between the same two clusters etc.). Welds to the ground or to
challenge objects (mounts) remain ordinary Rapier fixed joints attached to the
cluster, i.e. slightly compliant.

### Motors (servo actuators)

Motors are explicit PI servos computed in JS, not Rapier's built-in motors, so
the applied torque is known exactly every step:

- velocity mode: τ = clamp(K·e + (K/0.25 s)·∫e dt, ±maxTorque), e = signal·maxSpeed − ω,
  K = 0.6·I_eff/dt with I_eff a lower bound of the effective inertia across the joint
  (unconditionally stable; the integral term removes steady-state droop under load).
- position mode: an outer loop ω* = clamp(15 s⁻¹·(q* − q), ±maxSpeed) on top.
- maxTorque / maxSpeed are the minimum of the gene, the challenge limit and the global genome limit.
- **Power cap** (`maxPower`): all motor torques are scaled each step so the predicted Σ|τ·ω| ≤ maxPower (gear-transmitted torque included), divided by a trust factor ≥ 1 that jumps to the last measured/predicted ratio and relaxes back, with a measured-power feedback backstop. The torque is fixed at the start of a step, so the cap is **predictive, not a hard per-step bound**: when a contact changes a motor joint's speed within the step (a wheel landing or slipping, an impact), the measured step power τ·Δq/dt can exceed maxPower on that step. Measured (deterministic test sets, re-measured 2026-12-11 with the stiffer contacts of §9): three-motor geared vehicles settled before actuation ≤ 1.12 × on every step; the same vehicles when the motors start *while the wheels are landing* ≤ 1.10 × (before the contact change: ≤ 1.13 × and up to ≈ 2.2 × on a single step); a step > 1.05 × occurs on < 0.5 % of steps. Measured before the contact change and not re-measured: random Sprint machines ≤ 1.06 × (200 genomes, settled 1 s); never more than 2 consecutive steps > 1.05 ×; the 0.1 s moving average stayed ≤ 1.0 × maxPower. There is no systematic overshoot, and energyBudget accounting is exact.
- **Energy budget** (`energyBudget`): motors are throttled to the remaining budget and cut out permanently when it is spent (allowed spring pre-load energy counts against it).
- Servos have finite bandwidth: driving very large reflected inertias they converge over several steps.

Controllers (constant, oscillator, neuron, threshold, sequence) and sensors
(contact, ray distance, joint angle, tilt, speed) are **idealised**: noise-free,
zero latency, outputs clamped to [−1, 1].

### Gears (idealised)

A `GearCoupling` imposes ω_B = ratio·ω_A between two revolute joints. Each step,
before the solve, the coupling error (plus a small phase-drift term, 0.05/step)
is removed with gain 0.9 by equal-and-opposite angular impulses on the two
bodies of each joint, using pin-constrained effective inertias (two
Gauss–Seidel passes, |impulse| ≤ 10⁵ N·m·dt). Net angular impulse is zero and
the coupling is workless at convergence. **There is no tooth contact, backlash,
tooth force, mesh friction or efficiency loss.** With large reflected inertias
the coupling is slightly compliant.

### Springs

Machine spring joints and torsional / linear joint springs are Rapier implicit
spring-dampers. Pre-load (rest length ≠ built length) is only kept when the
challenge sets `build.limits.allowPreload`; its stored energy then counts
against the energy budget. Otherwise rest length / angle equals the built one,
so a spring cannot be a hidden battery.

### Environment forces

- **Wind**: F = 0.6·|w|·S·(w − v) on every dynamic body, S = body diameter (2 × bounding radius), integrated exactly (exponential relaxation), so wind never pushes a body faster than the wind. No lift, no shielding, no turbulence.
- **Air drag**: linear velocity damping v ← v·exp(−airDrag·dt) on all dynamic bodies.
- Gravity can change through events (`setGravity`).
- Kinematic challenge objects follow their `MotionSpec` exactly (infinite mass), in scored time only.

## 4. Measurements, energy accounting

All actuator, gear, wind, drag and event forces of a step are accumulated and
applied as constant forces/torques over the step, so the work τ·Δq is exact:

| measure | definition |
|---|---|
| `energyUsed` | Σ |τ·Δq| over all motors and steps (electrical-equivalent energy, no regeneration) |
| `workDone` | Σ max(0, τ·Δq) (positive mechanical work) |
| `power`, `peakPower` | instantaneous Σ|τ·ω| and its maximum |
| kinetic / potential / elastic energy | over the machine's bodies (PE relative to start) |
| `efficiency` | mechanical energy gained by challenge objects ÷ actuator energy, clamped to [0, 1] |
| `complexity` | parts + joints + motors + sensors + controllers + gears |

Behaviour descriptor (used by novelty search and MAP-Elites; 8 values in
[0, 1]): final COM x and y normalised to the world bounds, mean COM height,
path length L/(L + W/4), mean |ω| of the heaviest part s/(s + π), ground-contact
duty, energy per weight e/(e + 1) with e = energyUsed/(mass·|g|), and
mass/maxMass.

## 5. Integrity monitor and anti-exploit rules

Evolution is very good at finding simulator bugs. Every evaluation runs an
integrity monitor; a tripped flag makes the candidate **invalid**
(fitness = −10⁶, never selected as a champion):

| flag | trips when |
|---|---|
| `nan` | any non-finite position, velocity or energy |
| `overspeed` | a dynamic body's COM speed + \|ω\|·bounding radius > 150 m/s |
| `explosion` | a velocity jump > 60 m/s in one step (bodies hit by a scripted impulse that step are exempt) |
| `teleport` | COM displacement > 2·max(\|v\|)·dt + 0.25 m in one step |
| `penetration` | contact depth > clamp(0.5·smallest dimension, 0.04 m, 0.25 m) for 4 consecutive steps |
| `joint-violation` | joint anchor separation (or distance-joint length error) > 0.1 m (+10 % of length) for 4 steps |
| `out-of-bounds` | machine COM outside the world bounds by more than max(2 m, 10 % of the larger extent) |
| `energy-gain` | total mechanical + spring energy of ALL dynamic bodies exceeds E₀ + actuator energy + external inputs (drives, impulses, wind work, an upper bound of work by moving kinematic bodies) + tolerance 0.15·(\|E₀\| + Σm\|g\|·0.5 m + inputs) + 2 J, for 10 consecutive steps (or immediately above 5× the tolerance). Re-baselined on gravity changes, removals, releases and joint breaks |
| `invalid-genome` | structural problems, challenge build-rule violations (counts, mass > 1.01 × max, disallowed kinds, mount capacity), parts outside the build envelope (±1 mm), or initial overlap with terrain/objects deeper than 5 mm (before 2026-12-11: max(0.01 m, 0.2 × smallest dimension), see §9) |
| `timeout` | the evaluation exceeded its wall-time allowance |

The energy-gain check is what catches the classic "free energy from solver
error" exploits (jitter-driven propulsion, interpenetration ejection, spring
wind-up); the energy budget, power cap and pre-load rules close the
"hidden battery" exploits. Challenges add their own `disqualify` rules (e.g.
*sprint* disqualifies leaving the world or being launched > 6 m high, and
measures progress as the *smaller* of the rearmost-point and COM advance so
throwing a part forward or toppling over scores nothing).

Known gaps: the thresholds are heuristics. Welds between machine parts are
exact (weld clusters, §3), but the other joints (pins, sliders, rods, mount
welds) are solved as slightly compliant constraints, so after a hard impact a
jointed machine can regain part of the energy the impact removed within the
next step (a spurious partial rebound, always below the pre-impact level: e.g.
≈ 20 J for a 1 m drop of a frame with a pinned wheel). A body stopped by a
speculative contact can also show one step of apparent gain (≈ m·|g|·v·dt)
before the contact takes its velocity. Before weld clusters, 77 of 300 random
starved-sprint machines had an unflagged single step gaining > 20 J; with them,
49 of 300 (welded frames themselves no longer rebound). The windowed energy check deliberately
treats such a dip-and-partial-rebound within 0.1 s as legitimate; gains above
the recent level are flagged. More solver iterations reduce the rebound (12
iterations halve it) but make same-layer parts held overlapping by joints pump
more energy; since 2026-12-11 the iteration count follows the timestep (§2),
which the stiffer contacts of §9 need. A cleverly slow exploit that stays
within the 15 % energy tolerance would not be flagged; joint reaction forces are
reconstructed, so `breakForce` and `peakJointForce` are approximate in closed
kinematic loops.

## 6. Other approximations

- **Joint reaction forces** are not read from the solver (Rapier does not expose joint impulses): they are reconstructed each step from Newton residuals of each part, peeled from the leaves of the joint graph; in closed loops the residual is shared equally. This also covers welds inside a weld cluster (a part's residual is what its welds transmit), so an internal weld reads the reaction a solved weld would; welds in a closed weld loop share it equally.
- **Fragile objects** break when their acceleration |Δv|/dt averaged over 3 steps exceeds `maxAcceleration`, or the contact impulse in one step exceeds `maxImpulse`.
- **Contacts** count as touching when the contact has positive impulse or separation < 5 mm; reported contact forces are normal forces.
- No deformation, fracture of parts, rolling resistance, fluid dynamics (beyond the linear wind/drag models), thermal effects, electrical models or sensor noise.

## 7. Determinism

- Within one build and one JS/WASM runtime, identical inputs (challenge, genome, evaluation seed, variation index) give **bit-identical** results. All randomness (variations, event jitter, evolution) comes from the seeded `Rng`; `Math.random` is never used.
- Each evaluation builds a fresh Rapier world, so results do not depend on evaluation order, on which worker evaluates a genome, or on the number of workers. This is verified experimentally (bit patterns of fitness and behaviour; [EVOLUTION.md § D](EVOLUTION.md#d-reproducibility)).
- A whole evolutionary run is reproducible for the same seed, configuration, challenge and build. Re-running in a fresh process (new WASM instance) gives the same curve, bit for bit.
- **Limits**: the app uses the standard `@dimforge/rapier2d-compat` package, not Rapier's separate cross-platform "deterministic" build. WASM float arithmetic is IEEE-754 and in practice reproducible, but results may differ between Rapier versions, between builds of this app, and in principle between JS engines where JS-side math in the simulation loop (e.g. `Math.sin` for oscillator controllers, `Math.exp` for drag and wind relaxation) is implemented differently (these functions are not required to be correctly rounded, so Chrome, Firefox and Safari can disagree in the last bit, and chaotic mechanisms amplify such differences). Share a genome *and* re-evaluate it in the recipient's browser rather than trusting a fitness number computed elsewhere.

## 8. Variations and robust evaluation

Challenges declare randomised `variations` (e.g. ground friction, gravity,
cargo mass and position). Variation index 0 is the nominal world; indices
1..count−1 are deterministic draws from (challenge id, evaluation seed, index).
Robust evaluation (`variation: 'all'`) evaluates a genome under all `count`
conditions and uses the mean fitness (the worst case is reported as
`fitnessWorst`). A non-nominal variation that trips the integrity monitor or
is disqualified scores a floor (0 unless penalties push lower) instead of
invalidating the candidate; only a failed nominal variation (or a timeout)
does (details in [EVOLUTION.md](EVOLUTION.md), "Robust evaluation").
It costs `count`× more simulation per candidate. See
[EVOLUTION.md § E](EVOLUTION.md#e-robustness) for measured generalisation gaps.

## 9. Self-collision: what you see, how often, and stricter rules

The engine is a standard rigid-body engine (Rapier2D). Machine parts that appear
to "clip" through each other do so because of the deliberate filter rules in §1,
not because the solver fails. Measured on five evolved champions and 40 random
generation-0 machines (*sprint*, *crate-lift*, *loco-rough*, *handling-stack*,
*gap-bridge*; pairwise overlap of the parts' collision shapes > 5 mm, every second
step), before the 2026-12-11 fixes:

| pair class | champions: overlapping pairs / frame | random machines |
|---|---|---|
| parts on different layers (crossing linkages) | 10.4 | 5.9 |
| directly jointed parts | 2.0 | 0.6 |
| same weld cluster | 0.2 | 0.5 |
| parts vs. pass-through objects (sensor / `collidesWithMachine: false`) | 0.45 | 0.29 |
| **pairs that should collide** (solver penetration) | 0.25 (one machine built with two parts inside each other, 166 mm) | 0.05 (≤ 46 mm, sustained under joint/motor load; more solver iterations do not change it) |

What changed:

- **Viewer.** Layers are drawn at distinct depths in 3D (they were already), and
  parts on the same layer now get a small per-part depth offset so overlapping
  jointed / welded parts no longer z-fight. Pass-through objects are drawn as
  translucent plates behind the backmost layer (3D) or dashed and translucent
  under the machine (flat view). In the flat view, back layers are drawn
  slightly darker and each part has a thin halo, so a crossing reads as
  "over/under". Terrain: duct and tunnel ceilings (an open chain with another
  chain just below it) are drawn as a band above the chain, cut away in front of
  the machine planes, instead of a fill down to the ground that buried the
  passage; terrain pieces get per-piece depths (no coplanar faces) and section
  outlines.
- **Random generation and repair.** New parts start on their host's layer instead
  of a random one and are placed (up to 4 candidate poses, modules up to 3
  orientations, all from the seeded `Rng`) to avoid overlapping parts they are not
  jointed to; `assignLayers` falls back to a DSatur colouring when its greedy pass
  leaves overlapping, not jointed parts on one layer. Random machines: same-layer
  built overlaps 1.6 % → 0 % of machines, crossing overlaps 3.0 → 2.1 per machine;
  after 10 mutations: 6.8 % → 2.2 % and 5.7 → 4.4.

**Stricter rules (evaluated, not enabled).** `EXPERIMENTAL_SELF_COLLISION` in
`src/physics/constants.ts` (off by default, read once per simulation, not in the
UI or the challenge format) prototypes (a) `singlePlane`: one collision plane for
all machine parts (pairs overlapping as built are exempt), and (b)
`jointedAnchorRadius`: directly jointed parts collide unless their deepest
contact is within max(r, 0.6 × the larger smallest dimension) of the joint's
anchors. Rapier's JS hooks filter whole pairs, not contact points, so (b) is
re-decided each step and cannot let two links folding about a common pin touch:
their overlap wedge is deepest at the pin. Measured 2026-12-11:

| | default | (a) single plane | (b) anchor radius 0.04 m |
|---|---|---|---|
| challenge reference tests + adversarial suite failing | 0 | 9 (7 references: energy-transmission-efficiency, prec-indexing, robo-passive-walker, trans-around-obstacle, trans-reduction, trans-reverser, trans-speed-up; 2 adversarial) | 5 (4 references: civil-even-pads, civil-folding-mast, civil-impact-barrier, handling-irregular-lift; 1 adversarial) |
| simulation throughput (steps/s, 165 machines) | ≈ 15 100 | ≈ 12 300 (−19 %) | ≈ 13 100 (−13 %) |
| integrity-flagged runs (of 165) | 10 | 16 | 16 |
| visible part-part overlap, champions (pairs / frame) | 2.39 | 2.33 | 2.25 |
| visible part-part overlap, random machines | 6.40 | 5.78 | 6.35 |
| solver penetration of pairs that should collide, random machines | ≤ 42 mm | ≤ 133 mm | ≤ 42 mm |

Neither rule removes much visible overlap (most of it is built in and would
have to be exempted anyway), and both break reference machines, cost
throughput and invalidate more designs, so the defaults are unchanged.

### Contact stiffness under load (changed 2026-12-11)

Previously recorded gap: a machine part could start up to max(0.01 m, 0.2 × its
smallest dimension) inside scenery (§5) and, held there by a ground pin or a
motor, stay 1–6 cm inside an object for the whole run (measured on *gap-bridge*
and *handling-stack* random machines). Rapier contacts are soft spring-dampers,
so anything pressed against something sinks in until the contact spring carries
the load (depth ≈ load / (effective mass · ω²)).

What changed (all in `src/physics`, constants in `constants.ts`):

- contact natural frequency 30 → 90 Hz;
- solver iterations max(6, ⌈1680 Hz · dt⌉) instead of a fixed 6 (§2). Contacts
  stiffer than ≈ 0.055 × the substep rate make jointed structures resting on a
  contact chatter (a disc on a bracket welded to a mount, resting on the floor:
  RMS vertical speed 35.8 mm/s at 1/60 s even with the old settings, whose fixed
  contacts have a hard-wired stiffness; now 0.15 / 0.05 / 0.05 mm/s at 1/60 /
  1/120 / 1/240 s);
- static scenery is a zero-velocity kinematic body (this Rapier build ignores the
  configured frequency for contacts with *fixed* bodies: a 10 kg box pushed down
  with 10 kN sank 12 mm into a fixed floor whatever the settings);
- CCD on every dynamic body (with kinematic scenery and CCD only on small
  bodies, a 0.3 m plate hitting at −100 g tunnelled through 2 cm terrain);
- initial overlap with terrain / objects limited to a flat 5 mm (§5);
- penetration is measured geometrically from the bodies' poses after the step
  (`stepPenetration`, `maxPenetration`). The manifold distances Rapier reports
  (`contactDist` / `solverContactDist`) are those of the contact's creation in
  this build and do not follow the bodies while the contact persists (a crate
  sinking 15 mm into a deck still reads 0), so the old monitor under-reported
  sustained penetration.

Sustained penetration (deepest over the last second, mm, 1/120 s; reproductions
in `src/physics/test-fixtures.ts`, asserted in `src/physics/penetration.test.ts`):

| case | before | after |
|---|---|---|
| arm pressing on a static block, 300 N·m | 0.8 | 0.4 |
| arm pressing on a static block, 3000 N·m | 7.4 | 3.3 |
| 500 kg crate on an 8 kg deck | 15.6 | 1.7 |
| 2000 kg crate on an 8 kg deck | 47–55 (flagged `penetration`) | 6.8 |
| two jaws squeezing a 60 kg crate, 1000 N | 26.9 | 3.0 |
| the same, 4000 N | 42.0 | 4.8 |
| jack pressing into terrain, 500 N·m | 3.6 | 1.6 |
| the same, 4000 N·m | 4.8 | 2.1 |
| part welded 15 mm inside scenery at build | stayed 15 mm inside | rejected (`invalid-genome`) |
| 60 random machines (6 challenges), sustained depth p90 / max | 4.9 / 21.8 | 1.9 / 4.3 |

The ≤ 5 mm bound also holds at 1/60 s and 1/240 s (tested). Determinism is
unchanged (bit-identical frames, tested).

Side effects. Impacts are sharper (the contact stops a body within fewer steps),
so peak accelerations, impact impulses and peak joint forces in a collision are
higher; pushed-out bodies rebound more; joint limits are firmer; and parts no
longer squeeze through corners, flush seams between terrain pieces or lips a
few mm high. The hand-built reference machines that relied on these were reworked
(their test files say how and why). Example: a box sliding across
the flush joint of two terrain colliders snags on the second collider's corner
if it is pushed high enough to tip it onto its leading edge (*auto-peg-in-hole*);
pushing it low avoids it. Power-capped motors: worst single-step overshoot on
geared vehicles fell from ≈ 2.2 × to ≈ 1.1 × maxPower (§3).

Cost (steps per second, 60 random machines, 4 s each, same machine and runtime):
1/60 s ≈ 13 400 → 7 800 (−42 %, 28 iterations instead of 6), 1/120 s ≈ 18 100 →
13 400 (−26 %), 1/240 s ≈ 16 800 → 16 900 (unchanged, 7 iterations). The
"before" column re-applies only the old iteration count and frequency to the new
build (CCD on all bodies and kinematic scenery kept). Most built-in challenges run at
1/120 s; four (including *sprint* and *crate-lift*) run at 1/60 s, two at 1/240 s.

Not changed: a power-limited motor holding a load can still drop it after a
shove (no fix fell out of this change, so it was left alone); touch detection (positive impulse or creation-time separation < 5 mm,
§6) still uses Rapier's manifold distances.
