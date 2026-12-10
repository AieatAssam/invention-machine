# Challenge format (version 1)

A **challenge** is a single JSON document describing a planar physics world, the rules for building an invention in it, and how the invention is scored. Challenges are pure data: they never contain code. Objectives are written in a small, safe, declarative **expression language** that is type-checked, size-limited, and compiled once into an interpreter — nothing is ever passed to `eval`, `new Function` or a dynamic `import`.

- TypeScript contract: `src/core/types/challenge.ts` (`ChallengeSpec`)
- JSON Schema (draft 2020-12): [`public/schema/challenge.schema.json`](../public/schema/challenge.schema.json), packs: [`public/schema/challenge-pack.schema.json`](../public/schema/challenge-pack.schema.json)
- Implementation: `src/challenge/` (validator, expression language, tracker, variations, share codec)
- Examples: [`docs/examples/`](examples/) — `sprint.json`, `crate-lift.json`, `gap-bridge.json` (the built-in seed challenges), `trace-circle.json`, `sort-cargo.json`, `minimal-compact.json`

Conventions: x → right, y → up, SI units (m, kg, s, rad, N, N·m, J, W). Bodies are planar, so density is **areal** (kg/m²). Angles are radians, counter-clockwise.

---

## 1. Top-level fields

| field | type | required | notes |
|---|---|---|---|
| `formatVersion` | `1` | ✔ | |
| `id` | id | ✔ | unique; letters, digits, `_`, `-`, max 64 chars, no dots/colons/spaces |
| `title` | string ≤ 200 | ✔ | non-empty |
| `summary` | string ≤ 500 | ✔ | one sentence |
| `description` | string ≤ 4000 | ✔ | the full brief: goal, constraints, how it is scored |
| `category` | enum | ✔ | `locomotion`, `handling`, `transmission`, `civil`, `energy`, `dexterity`, `robotics`, `automation`, `precision`, `experimental` |
| `tags` | string[] ≤ 16 | ✔ | free tags for search (`[A-Za-z0-9][A-Za-z0-9_-]{0,31}`) |
| `difficulty` | integer 1–5 | ✔ | 1 introductory … 5 research-grade |
| `author`, `license` | string | | |
| `visual` | object | ✔ | `description` (string), optional `camera` `{center: Vec2, width}`, optional `accent` colour |
| `world` | object | ✔ | see §2 |
| `materials` | record | ✔ | name → material, see §3 |
| `terrain` | array ≤ 200 | ✔ | immovable scenery |
| `objects` | array ≤ 120 | ✔ | bodies placed by the challenge |
| `joints` | array ≤ 120 | ✔ | joints between challenge objects / ground |
| `regions` | array ≤ 40 | ✔ | named zones for objectives |
| `mounts` | array ≤ 40 | ✔ | attachment points for the invention |
| `build` | object | ✔ | build rules, see §7 |
| `simulation` | object | ✔ | `duration` (0 < d ≤ 60 s), `timestep` (1/60, 1/120 or 1/240), `settleTime` (0–10 s, unscored, motors off) |
| `events` | array ≤ 40 | ✔ | scheduled disturbances, see §8 |
| `variations` | object | ✔ | `{count: 0–8, params: [...]}`, see §9 |
| `metrics` | record ≤ 24 | ✔ | id → `{label, unit?, expr}` — shown in UI / CSV, not scored |
| `objectives` | array 1–12 | ✔ | scored objectives, see §10 |
| `success` | boolean expr | ✔ | "is the challenge solved?" |
| `penalties` | array ≤ 16 | ✔ | `{id, label, expr (number), weight ≥ 0}` |
| `disqualify` | array ≤ 16 | ✔ | `{id, label, when (boolean)}` |
| `difficultyLevels` | array ≤ 8 | | `{id, label, patch}` — RFC 7386 JSON merge patch, see §9 |
| `reference` | object | | `notes`, `genomes` (≤ 8), `baselineFitness`, `targetFitness` |

Shared shapes: `Vec2 = {x, y}`, `Pose = {x, y, angle}`. All numbers must be finite JSON numbers (`NaN`, `Infinity` and overflowing literals like `1e999` are rejected); coordinates are limited to ±10 000.

**Unknown properties are errors** (with a "did you mean" hint), so typos never silently do nothing. Keys `__proto__`, `constructor`, `prototype` are rejected everywhere.

**Compact authoring.** `normalizeChallenge(draft)` (or `validateChallenge(json, { normalize: true })`) fills every omitted optional section: empty arrays/records, `formatVersion: 1`, `category: "experimental"`, `difficulty: 1`, default world (bounds −20…60 × −5…40, g = −9.81), `simulation {20 s, 1/60, 0.5 s}`, permissive `build` rules with a 4 × 3 m envelope around `spawn`, `success: false`, and any referenced **standard material** (`ground`, `concrete`, `rubber`, `ice`, `wood`, `steel`, `cargo`). See `docs/examples/minimal-compact.json`.

## 2. World

```json
"world": { "bounds": { "min": {"x": -6, "y": -6}, "max": {"x": 58, "y": 30} }, "gravity": {"x": 0, "y": -9.81}, "airDrag": 0.1, "wind": {"x": 2, "y": 0} }
```
`bounds` must have min < max and at most 400 m per axis. Objects, region centres, ground mounts and the build envelope must lie inside. `gravity`/`wind` components are limited to ±100; `airDrag` 0–10 (1/s).

## 3. Materials

`"materials": { "ice": { "friction": 0.03, "restitution": 0.05, "density": 900, "color": "#cfe8f5" } }` — friction 0–5, restitution 0–1, density > 0 (kg/m²). Colours are hex `#rgb`/`#rrggbb` only. Every `material` reference in terrain/objects must exist.

## 4. Shapes, terrain and objects

Shapes (in the body frame): `box {width, height, offset?: Pose}`, `circle {radius, offset?: Vec2}`, `polygon {vertices}` (3–12, **convex, counter-clockwise**, not self-intersecting — the validator checks), `polyline {points}` (2–400, terrain only), `heightfield {heights, spacing}` (2–400 samples from local x = 0, terrain only).

Terrain: `{id, shape, pose?, material, label?}`.

Objects: `{id, body: "dynamic"|"kinematic"|"static", shapes (1–8), pose, material, mass?, motion?, velocity?, tags?, fragile?, sensor?, collidesWithMachine?, color?, label?}`.
- `mass` overrides density (dynamic, or static objects released by an event).
- `motion` only for kinematic bodies: `oscillate {axis, amplitude, frequency, phase?}`, `linear {velocity, wrapDistance?}`, `rotate {angularVelocity}`, `path {points, speed, loop?}`.
- `tags` are what tag aggregations iterate over (`"tags": ["cargo", "red"]`).
- `fragile {maxAcceleration?, maxImpulse?}` → the `broken` query becomes true once exceeded.
- Object and terrain ids share one namespace. `ground`, `machine`, `terrain` are reserved.

## 5. Joints, regions, mounts

World joints `{id, kind, a, b, anchorA, anchorB, axis?, limits?, stiffness?, damping?, rest?, length?, rope?, drive?, load?, breakForce?}` connect objects or `"ground"`. `prismatic` needs a non-zero `axis`; `limits` = `[lower, upper]`; `drive {speed, maxTorque, onTime?, offTime?}` and `load {viscous?, coulomb?}` only on revolute/prismatic joints.

Regions `{id, role: start|target|forbidden|checkpoint|info, shape: box|circle, pose, attachedTo?}` — with `attachedTo` the region rides on that object (pose becomes object-local).

Mounts `{id, on: "ground"|objectId, position, allowedJoints?, capacity? (1–16, default 2)}` — where genome joints may attach (`BodyRef {mount}`). Ground mounts use world coordinates.

## 6. Entity references

Expressions measure things through **entity references** (`EntityRef`):

| ref | meaning |
|---|---|
| `"machine"` | the invention as a whole (position = centre of mass) |
| `"object:<id>"` | a challenge object |
| `"tag:<tag>"` | all objects with the tag (only `touching`, `contactForce`, `broken`) |
| `"region:<id>"` | a region's centre (follows `attachedTo`) |
| `"mount:<id>"` | a mount point |
| `"joint:<id>"` | (reserved for future kinematic queries; use `jointPosition`/`jointSpeed` with a bare id) |
| `"terrain"` | all terrain (only `touching`, `contactForce`) |
| `"$item"` | the current object inside a tag aggregation |

Every id is checked: an unknown id is an error with the JSON path and a suggestion, e.g. `$.objectives[0].expr.args[1].ref: unknown object "crat" — Did you mean "crate"?`.

## 7. Build rules

```json
"build": {
  "spawn": {"x": 2.5, "y": 1, "angle": 0},
  "envelope": {"min": {"x": 0.5, "y": 0}, "max": {"x": 4.5, "y": 2.5}},
  "allowedParts": ["beam", "plate", "wheel"], "allowedJoints": ["revolute", "weld"], "allowedControllers": ["oscillator"],
  "allowMotors": true, "allowSensors": false, "allowGears": false,
  "limits": {"maxParts": 12, "maxJoints": 16, "maxMass": 80, "maxMotors": 2, "maxMotorTorque": 100, "maxMotorSpeed": 10,
             "minMass": 5, "maxPower": 800, "energyBudget": 5000, "maxSprings": 4, "maxSpringStiffness": 5000, "allowPreload": false, "maxMaterialArea": 2}
}
```
`spawn` must be inside `envelope`, the envelope inside the world bounds. Limits are capped by the global genome limits (40 parts, 80 joints, 5000 N·m, 40 rad/s).

## 8. Events

`{at, type, …}` with `at` in scored seconds: `impulse {target, impulse, jitter?}`, `force {target, force, duration}`, `disableMotor {motor: index|"random"}`, `breakJoint {joint: index|"random"}`, `setGravity {gravity}`, `setWind {wind}`, `removeObject {object}`, `releaseObject {object}` (static → dynamic), `setMotion {object (kinematic), motion|null}`. `target` is an object id, `"machine"` (applied to every part in proportion to its mass: pure translation, no torque) or `"part:#k"` — the k-th part of the evolved machine in genome order, `0 ≤ k < 40` (`GENOME_LIMITS.maxParts`; no leading zeros), applied at that part's centre of mass only, so an off-centre push rotates the machine through its joints. Challenges cannot know part ids, hence the index form; a machine with fewer than k + 1 parts is not affected, and the validator warns when `k ≥ build.limits.maxParts` (the event could never act).

These three forms are the whole format for `target`; **the challenge validator is the authority**. The simulator's internal reference resolver is more lenient (it also resolves e.g. `"random"`, `"object:<id>"`, `"part:<id>"`, `"tag:<tag>"`), but those are implementation details, not part of the format: the validator rejects them, so a challenge that uses them will not load. Write a bare object id instead of `"object:<id>"`; `"random"` is accepted only by `disableMotor.motor` and `breakJoint.joint`.

## 9. Variations and difficulty levels

**Variations** make evaluation robust: `variations.count` (0–8) sampled variants, each param `{path, distribution, relative?}`:

- `path` — a safe mini-language: dot keys and `[n]` / `[id]` brackets, e.g. `world.gravity.y`, `materials.ice.friction`, `objects[0].pose.x`, `objects[crate].mass`, `terrain[chute].pose.angle`. It may only point at an **existing number**. `formatVersion`, `id`, `variations`, `difficultyLevels`, `reference`, `difficulty` and `simulation.timestep` cannot be varied.
- `distribution` — `{type: "uniform", min, max}`, `{type: "normal", mean, sd, min?, max?}`, `{type: "choice", values: [...]}`.
- `relative: true` adds the sample to the nominal value.

`resolveChallenge(spec, {seed, variationIndex, difficulty?})`: variation index 0 is the nominal challenge. Indices ≥ 1 are sampled deterministically from `(challenge id, seed, variationIndex, param index, path)` with the project RNG — each param independently, so editing one never reshuffles the others. Samples are clamped to the field's legal range; a sample that still makes the spec invalid (e.g. an object pushed out of the world) keeps its nominal value.

**Difficulty levels** are RFC 7386 JSON merge patches applied before variations: `{"id": "muddy", "label": "Muddy", "patch": {"materials": {"ground": {"friction": 0.35}}, "build": {"limits": {"maxMotors": 2}}}}`. Objects are merged, `null` deletes, **arrays are replaced wholesale** (to change one object use a variation path or replace the array). A patch may not change `formatVersion`, `id` or `difficultyLevels`; every patched spec is validated in full.

## 10. Scoring

Each objective `{id, label, expr (number), goal, weight ≥ 0, unit?, normalize: {worst, best}}` is evaluated at the end of the run (temporal operators accumulate during it). Then:

```
n_i      = clamp((value_i − worst_i) / (best_i − worst_i), 0, 1)        // 1 = best
fitness  = Σ weight_i · n_i / Σ weight_i  −  Σ_j weight_j · max(0, penalty_j)
```

- `normalize` defines the direction: for *minimize* put `best < worst`. (`goal` must agree; a mismatch is a warning.) The total objective weight must be > 0.
- Before penalties fitness lies in [0, 1]; penalties can push it below 0 (floored at −5·10⁵).
- **Disqualification**: the `disqualify[].when` conditions are checked after every scored step (temporal operators report their running value) and once more at the end. The first that is true stops the run: `fitness = DISQUALIFIED_FITNESS (−10⁶)`, `success = false`, raw objective values are still reported.
- `success` is evaluated at the end (false when disqualified).
- `ScoreBreakdown.normalized` (the `n_i`) is what multi-objective algorithms (NSGA-II) use.
- Any NaN/±Infinity produced during evaluation is replaced by 0 and counted in `ScoreBreakdown.nonFiniteValues`.

---

## 11. The expression language

An expression is one of:

- a **number** literal (finite, |x| ≤ 10⁹),
- a **boolean** literal `true` / `false`,
- an **operator node** `{"op": "<name>", "args": [<expr>, …], …params}`.

Rule of thumb: **sub-expressions always go in `args`; everything else on the node is a static parameter** (an entity ref, a region id, a measure name, a target path…). Unknown parameters are errors.

**Types.** Every expression is either a *number* or a *boolean*, checked statically. Objectives, metrics and penalties must be numbers; `success` and `disqualify[].when` must be booleans. There is no implicit conversion: use `{"op": "num", "args": [cond]}` (true → 1) or a comparison like `{"op": "gt", "args": [x, 0]}`.

**Limits.** At most 200 nodes (literals count) and depth 16 per expression. Variadic operators (`add`, `mul`, `min`, `max`, `and`, `or`) take up to 16 args, so you rarely need deep nesting.

**Evaluation cost.** Besides the node limits, every challenge has a static **per-step evaluation budget** of `CHALLENGE_LIMITS.maxExprCost` = **18 000 cost units, for all expressions of the challenge combined** (objectives, metrics, penalties, success, disqualify rules — after any difficulty patch). One unit is ≈ 0.01 µs of evaluation, so the worst accepted challenge costs ≈ 0.2 ms of expression evaluation per physics step. The estimate (`challengeExprCost`, `src/challenge/expr/cost.ts`) is deliberately simple:

| construct | cost |
|---|---|
| literal | 0 |
| arithmetic / logic / comparison node, `time`, `const` | 1 + cost of its args (`if`: 1 + condition + the more expensive branch) |
| world query (`posX`, `speed`, `inRegion`, …) | 8 (`distanceToRegion` 18; `touching`, `contactForce`, `inRegion`, `fractionInRegion` 12); +⌈n/4⌉ when it reads `"machine"` (n = 40 parts) or a `"tag:…"` set (n = members) |
| `measure` iterating over parts (`minX`, `maxY`, `kineticEnergy`, `activeMotors`, …) | +10 |
| tag aggregation over T members | 2 + T × (1 + cost of the argument) — **nesting multiplies** |
| temporal operator | 4 + cost of its args (+8 for `pathLength`; `trackingError` / `pathCoverage` + ⌈segments or bins / 2⌉) |

A challenge over budget is rejected with an error on its most expensive expression that names the driver (e.g. *"nested tag aggregations over "t" (120 objects) × …"*). Typical challenges use a few hundred to ~3 300 units; the usual culprit is a nested aggregation (pairwise tests over a big tag) — compute per-item values once, aggregate over a smaller tag, or move the work to the end of the run. The tracker and `compileExpression` refuse over-budget input too (defence in depth).

**Safety & evaluation.** Expressions are compiled once into a closure tree: references, region geometry and tag member lists are resolved at compile time, so per-step evaluation does no string dispatch and no allocation. `div` by ~0 returns `ifZero` (default 0), `sqrt` of negatives is 0, `pow` is bounded, and any non-finite result becomes 0 (counted). Missing entities read as 0 / false.

**When is a value taken?** An expression without temporal operators, used in an objective/metric/success, is evaluated **at the end** of the run (the final state). Temporal operators observe **every scored step** (the settle phase is not observed) — including steps where they sit in a branch of `if` that is not taken.

### 11.1 Operator reference

#### Arithmetic (number → number)

| op | args | params | result | meaning | example |
|---|---|---|---|---|---|
| `add` | 2–16 × number | — | number | Sum of 2–16 numbers. | `{"op":"add","args":[1,2]}` |
| `sub` | number, number | — | number | a − b. | `{"op":"sub","args":[5,3]}` |
| `mul` | 2–16 × number | — | number | Product of 2–16 numbers. | `{"op":"mul","args":[2,3]}` |
| `div` | number, number | `ifZero`? | number | Safe division a / b (returns `ifZero`, default 0, when b ≈ 0). | `{"op":"div","args":[6,3]}` |
| `neg` | number | — | number | −a. | `{"op":"neg","args":[2]}` |
| `abs` | number | — | number | \|a\|. | `{"op":"abs","args":[-2]}` |
| `min` | 1–16 × number | — | number | Smallest of 1–16 numbers. | `{"op":"min","args":[1,2]}` |
| `max` | 1–16 × number | — | number | Largest of 1–16 numbers. | `{"op":"max","args":[1,2]}` |
| `clamp` | number, number, number | — | number | clamp(x, lo, hi). | `{"op":"clamp","args":[5,0,1]}` |
| `pow` | number, number | — | number | Bounded power: exponent clamped to [−16, 16], result to ±1e12; negative base with fractional exponent → 0. | `{"op":"pow","args":[2,3]}` |
| `sqrt` | number | — | number | √max(0, a). | `{"op":"sqrt","args":[9]}` |
| `sign` | number | — | number | −1, 0 or 1. | `{"op":"sign","args":[-3]}` |
| `lerp` | number, number, number | — | number | a + (b − a)·t (t not clamped). | `{"op":"lerp","args":[0,10,0.5]}` |
| `mod` | number, number | — | number | Floored modulo (result has the sign of b); b = 0 → 0. | `{"op":"mod","args":[7,3]}` |
| `hypot` | number, number | — | number | √(a² + b²). | `{"op":"hypot","args":[3,4]}` |
| `num` | boolean | — | number | Boolean → 1 or 0. | `{"op":"num","args":[true]}` |

#### Comparisons & logic

| op | args | params | result | meaning | example |
|---|---|---|---|---|---|
| `lt` | number, number | — | boolean | a < b. | `{"op":"lt","args":[1,2]}` |
| `le` | number, number | — | boolean | a ≤ b. | `{"op":"le","args":[1,2]}` |
| `gt` | number, number | — | boolean | a > b. | `{"op":"gt","args":[2,1]}` |
| `ge` | number, number | — | boolean | a ≥ b. | `{"op":"ge","args":[2,1]}` |
| `eq` | number, number | `tol`? | boolean | \|a − b\| ≤ tol. | `{"op":"eq","args":[1,1.05],"tol":0.1}` |
| `ne` | number, number | `tol`? | boolean | \|a − b\| > tol. | `{"op":"ne","args":[1,2]}` |
| `between` | number, number, number | — | boolean | lo ≤ x ≤ hi. | `{"op":"between","args":[0.5,0,1]}` |
| `and` | 1–16 × boolean | — | boolean | All true (short-circuit). | `{"op":"and","args":[true,false]}` |
| `or` | 1–16 × boolean | — | boolean | Any true (short-circuit). | `{"op":"or","args":[true,false]}` |
| `not` | boolean | — | boolean | Negation. | `{"op":"not","args":[false]}` |
| `if` | boolean, any, any | — | type of branches | if(cond, then, else); both branches must have the same type. | `{"op":"if","args":[true,1,0]}` |

#### World queries

| op | args | params | result | meaning | example |
|---|---|---|---|---|---|
| `time` | — | — | number | Scored time in seconds. | `{"op":"time"}` |
| `const` | — | `name` | number | Challenge constant (from the spec): gravityX/Y, gravity (magnitude), duration, timestep, settleTime, boundsMinX/MinY/MaxX/MaxY, pi. | `{"op":"const","name":"gravity"}` |
| `posX` | — | `ref` | number | x position (machine → centre of mass). | `{"op":"posX","ref":"machine"}` |
| `posY` | — | `ref` | number | y position. | `{"op":"posY","ref":"object:crate"}` |
| `angle` | — | `ref` | number | Orientation (rad). | `{"op":"angle","ref":"object:door"}` |
| `velX` | — | `ref` | number | x velocity (m/s). | `{"op":"velX","ref":"machine"}` |
| `velY` | — | `ref` | number | y velocity (m/s). | `{"op":"velY","ref":"machine"}` |
| `speed` | — | `ref` | number | Linear speed \|v\| (m/s). | `{"op":"speed","ref":"object:ball"}` |
| `omega` | — | `ref` | number | Angular velocity (rad/s). | `{"op":"omega","ref":"object:wheel"}` |
| `mass` | — | `ref` | number | Mass in kg. | `{"op":"mass","ref":"machine"}` |
| `bounds` | — | `ref`, `side` | number | Axis-aligned bounds of the machine or an object. | `{"op":"bounds","ref":"machine","side":"minX"}` |
| `distance` | — | `a`, `b`, `axis`? | number | Distance between two entity centres. | `{"op":"distance","a":"object:ball","b":"region:goal"}` |
| `distanceToRegion` | — | `ref`, `region` | number | Distance from the entity centre to the region boundary (0 when inside). | `{"op":"distanceToRegion","ref":"object:crate","region":"deck"}` |
| `inRegion` | — | `ref`, `region` | boolean | Is the entity centre (machine: COM) inside the region? | `{"op":"inRegion","ref":"object:crate","region":"deck"}` |
| `fractionInRegion` | — | `ref`, `region` | number | Fraction of machine parts inside the region (objects: 0 or 1). | `{"op":"fractionInRegion","ref":"machine","region":"finish"}` |
| `touching` | — | `a`, `b` | boolean | Are a and b in contact? | `{"op":"touching","a":"object:crate","b":"object:platform"}` |
| `contactForce` | — | `a`, `b` | number | Total normal contact force between a and b this step (N). | `{"op":"contactForce","a":"object:egg","b":"machine"}` |
| `jointPosition` | — | `joint` | number | World-joint coordinate (rad, cumulative; or m). | `{"op":"jointPosition","joint":"crank"}` |
| `jointSpeed` | — | `joint` | number | World-joint speed (rad/s or m/s). | `{"op":"jointSpeed","joint":"crank"}` |
| `broken` | — | `ref` | boolean | Has a fragile object broken (tag: any of them)? | `{"op":"broken","ref":"object:egg"}` |
| `measure` | — | `name` | number | Machine-level measurement (see MachineMeasure). | `{"op":"measure","name":"energyUsed"}` |

#### Tag aggregation

| op | args | params | result | meaning | example |
|---|---|---|---|---|---|
| `tagCount` | 0–1 × boolean | `tag` | number | Number of tagged objects (optionally only those where the boolean arg is true). | `{"op":"tagCount","tag":"cargo","args":[{"op":"inRegion","ref":"$item","region":"bin"}]}` |
| `tagSum` | number | `tag` | number | Sum of the arg over tagged objects. | `{"op":"tagSum","tag":"cargo","args":[{"op":"posY","ref":"$item"}]}` |
| `tagMean` | number | `tag` | number | Mean of the arg (0 if none). | `{"op":"tagMean","tag":"cargo","args":[{"op":"posX","ref":"$item"}]}` |
| `tagMin` | number | `tag` | number | Minimum of the arg (0 if none). | `{"op":"tagMin","tag":"cargo","args":[{"op":"posX","ref":"$item"}]}` |
| `tagMax` | number | `tag` | number | Maximum of the arg (0 if none). | `{"op":"tagMax","tag":"cargo","args":[{"op":"posX","ref":"$item"}]}` |
| `tagAll` | boolean | `tag` | boolean | Arg true for every tagged object (false when there are none). | `{"op":"tagAll","tag":"cargo","args":[{"op":"inRegion","ref":"$item","region":"bin"}]}` |
| `tagAny` | boolean | `tag` | boolean | Arg true for at least one tagged object. | `{"op":"tagAny","tag":"cargo","args":[{"op":"broken","ref":"$item"}]}` |

#### Temporal aggregation (over the scored run)

| op | args | params | result | meaning | example |
|---|---|---|---|---|---|
| `final` | number | — | number | Value at the last scored step (same as the bare expression at the end). | `{"op":"final","args":[{"op":"posX","ref":"machine"}]}` |
| `initial` | number | — | number | Value at the first scored step. | `{"op":"initial","args":[{"op":"posX","ref":"machine"}]}` |
| `delta` | number | — | number | final − initial. | `{"op":"delta","args":[{"op":"measure","name":"minX"}]}` |
| `maxOver` | number | — | number | Maximum over time. | `{"op":"maxOver","args":[{"op":"posY","ref":"object:ball"}]}` |
| `minOver` | number | — | number | Minimum over time. | `{"op":"minOver","args":[{"op":"posY","ref":"object:ball"}]}` |
| `meanOver` | number | — | number | Time average. | `{"op":"meanOver","args":[{"op":"measure","name":"uprightness"}]}` |
| `integral` | number | — | number | ∫ value dt. | `{"op":"integral","args":[{"op":"measure","name":"power"}]}` |
| `rms` | number | — | number | Root mean square over time. | `{"op":"rms","args":[{"op":"velY","ref":"object:cup"}]}` |
| `variance` | number | — | number | Population variance over time. | `{"op":"variance","args":[{"op":"posY","ref":"object:cup"}]}` |
| `std` | number | — | number | Standard deviation over time (vibration). | `{"op":"std","args":[{"op":"posY","ref":"object:cup"}]}` |
| `valueAt` | number | `t` | number | Value at the first step with time ≥ t (final value if never reached). | `{"op":"valueAt","t":5,"args":[{"op":"posX","ref":"machine"}]}` |
| `timeWhere` | boolean | — | number | Total seconds during which cond was true. | `{"op":"timeWhere","args":[{"op":"inRegion","ref":"object:ball","region":"goal"}]}` |
| `fractionWhere` | boolean | — | number | Fraction (0..1) of scored steps where cond was true. | `{"op":"fractionWhere","args":[{"op":"touching","a":"machine","b":"terrain"}]}` |
| `firstTime` | boolean | `never`? | number | Time when cond first became true. | `{"op":"firstTime","args":[{"op":"inRegion","ref":"machine","region":"finish"}]}` |
| `lastTime` | boolean | `never`? | number | Last time cond was true. | `{"op":"lastTime","args":[{"op":"touching","a":"machine","b":"object:ball"}]}` |
| `heldFor` | boolean | `seconds` | boolean | Was cond continuously true for at least `seconds` at some point? | `{"op":"heldFor","seconds":2,"args":[{"op":"inRegion","ref":"object:crate","region":"deck"}]}` |
| `longestStreak` | boolean | — | number | Longest continuous duration (s) cond was true. | `{"op":"longestStreak","args":[{"op":"gt","args":[{"op":"measure","name":"uprightness"},0.9]}]}` |
| `eventCount` | boolean | — | number | Number of rising edges (false → true) of cond; the first step only sets the baseline. | `{"op":"eventCount","args":[{"op":"inRegion","ref":"object:ball","region":"hoop"}]}` |
| `ever` | boolean | — | boolean | Was cond true at any scored step? | `{"op":"ever","args":[{"op":"broken","ref":"object:egg"}]}` |
| `always` | boolean | — | boolean | Was cond true at every scored step (false if no steps)? | `{"op":"always","args":[{"op":"gt","args":[{"op":"posY","ref":"object:cup"},0.5]}]}` |
| `sequence` | 2–8 × boolean | — | boolean | Did the conditions become true in this order (each at a strictly later step than the previous)? | `{"op":"sequence","args":[{"op":"inRegion","ref":"object:ball","region":"a"},{"op":"inRegion","ref":"object:ball","region":"b"}]}` |
| `pathLength` | — | `ref` | number | Distance travelled by the entity centre (m). | `{"op":"pathLength","ref":"object:ball"}` |
| `trackingError` | — | `ref`, `path`, `mode`?, `metric`?, `period`?, `loop`? | number | Error between the entity position and a target path (trace-a-shape). | `{"op":"trackingError","ref":"object:pen","path":{"type":"circle","center":{"x":0,"y":2},"radius":1}}` |
| `pathCoverage` | — | `ref`, `path`, `tolerance`, `bins`? | number | Fraction (0..1) of path checkpoints the entity has come within `tolerance` of. Combine with trackingError so sitting on one spot of the path does not score. | `{"op":"pathCoverage","ref":"object:pen","tolerance":0.1,"path":{"type":"circle","center":{"x":0,"y":2},"radius":1}}` |

`MachineMeasure` names for `measure`: `mass`, `partCount`, `jointCount`, `motorCount`, `springCount`, `materialArea`, `complexity`, `energyUsed`, `workDone`, `power`, `peakPower`, `kineticEnergy`, `potentialEnergy`, `elasticEnergy`, `maxSpeed`, `maxAcceleration`, `comX`, `comY`, `comVx`, `comVy`, `minX`, `maxX`, `minY`, `maxY`, `uprightness`, `brokenJoints`, `activeMotors`, `peakJointForce`, `groundContacts`, `maxPenetration` (see `src/core/types/sim.ts`).

Constants for `const`: `gravityX`, `gravityY`, `gravity` (magnitude), `duration`, `timestep`, `settleTime`, `boundsMinX`, `boundsMinY`, `boundsMaxX`, `boundsMaxY`, `pi` — taken from the (resolved) spec, so they follow difficulty levels and variations but not `setGravity` events.

### 11.2 Notes on specific operators

- **Tag aggregation** (`tagCount`, `tagSum`, `tagMean`, `tagMin`, `tagMax`, `tagAll`, `tagAny`) evaluates its argument once per object carrying `tag`, with `"$item"` bound to `"object:<id>"`. Empty tag: counts/sums/means/min/max are 0, `tagAll` is **false** (avoids vacuous success), `tagAny` false. Aggregations may nest (`$item` is the innermost object). Temporal operators may not appear inside an aggregation — aggregate inside the temporal operator instead: `{"op": "maxOver", "args": [{"op": "tagMean", …}]}`.
- **Edge semantics**: `eventCount` counts false→true transitions; the first step only sets the baseline. `sequence` advances at most one condition per step, so simultaneous conditions do not satisfy "A then B". `heldFor` latches: once the condition has held for `seconds` continuously it stays true. `firstTime` returns `never` (default: the duration) if the condition never held; `lastTime` defaults to 0. `valueAt` uses the first step with time ≥ t (final value if never reached).
- **Target paths** for `trackingError` / `pathCoverage` are data, parametrised by u ∈ [0, 1]:
  - `{"type": "line", "from": Vec2, "to": Vec2}`
  - `{"type": "circle", "center": Vec2, "radius": r, "phase"?: rad}` — counter-clockwise from `phase`
  - `{"type": "polyline", "points": [Vec2 × 2–128], "closed"?: bool}` — arc-length parametrised
  - `{"type": "lissajous", "center": Vec2, "ax", "ay", "a", "b" (integers 1–10), "phase"?}` — x = cx + ax·sin(a·2πu + phase), y = cy + ay·sin(b·2πu)

  `trackingError` mode `"shape"` (default) measures distance to the nearest point of the path; mode `"timed"` measures distance to the moving target point at u = time/`period` (looping unless `loop: false`). `metric` is `mean` (default), `rms` or `max`. Shape mode alone can be gamed by parking on the path — pair it with `pathCoverage` (fraction of `bins` checkpoints visited within `tolerance`), or use timed mode.

### 11.3 Recipes

```jsonc
// Distance the WHOLE machine travelled (rearmost point and COM must both advance)
{"op": "min", "args": [{"op": "delta", "args": [{"op": "measure", "name": "minX"}]},
                       {"op": "delta", "args": [{"op": "measure", "name": "comX"}]}]}

// Number of cargo items resting in the bin at the end
{"op": "tagCount", "tag": "cargo", "args": [{"op": "and", "args": [
  {"op": "inRegion", "ref": "$item", "region": "bin"},
  {"op": "lt", "args": [{"op": "speed", "ref": "$item"}, 0.2]}]}]}

// Time to reach the finish (minimize; never reaching = full duration)
{"op": "firstTime", "args": [{"op": "inRegion", "ref": "machine", "region": "finish"}]}

// Vibration of a carried cup (minimize)
{"op": "std", "args": [{"op": "posY", "ref": "object:cup"}]}

// Energy per metre (minimize), safe against division by ~0
{"op": "div", "args": [{"op": "measure", "name": "energyUsed"}, {"op": "max", "args": [{"op": "delta", "args": [{"op": "posX", "ref": "machine"}]}, 0.1]}]}

// Solved: the gate was opened (> 1.2 rad) and then the ball went through
{"op": "sequence", "args": [{"op": "gt", "args": [{"op": "jointPosition", "joint": "gate"}, 1.2]},
                            {"op": "inRegion", "ref": "object:ball", "region": "exit"}]}

// Disqualify: the machine left the world
{"op": "or", "args": [{"op": "lt", "args": [{"op": "measure", "name": "minY"}, {"op": "const", "name": "boundsMinY"}]},
                      {"op": "gt", "args": [{"op": "measure", "name": "maxX"}, {"op": "const", "name": "boundsMaxX"}]}]}
```

---

## 12. Designing exploit-resistant scoring

Evolution finds every loophole. Checklist:

1. **Measure the whole machine, not its best part.** Use `measure minX`/`comX` (and `min` of both) rather than `maxX`; flinging a part forward or tipping a tall tower then scores nothing (see `sprint`).
2. **Score the end state, not the best moment** for delivery tasks (`distanceToRegion` at the end, `timeWhere`/`heldFor` of a *resting* condition) — otherwise throwing cargo through the target scores (see `crate-lift`: in region AND touching the platform AND slow).
3. **Disqualify** leaving the world, launching, or losing the cargo; it stops the run early and saves compute.
4. **Use `fragile`** objects plus a penalty or disqualification to punish violent handling.
5. **Only pay for the real thing.** Quality terms that read a default when the task never happened are loopholes: gate them on the event (`{"op": "if", "args": [crossed, sag, -1]}`), so blocking the load cannot earn a "no sag" score (see `gap-bridge`: deck sag, peak joint force and mass only count once the wheel reached the far side).
6. **…but keep a gradient.** A hard failure as a disqualification or a 0/1 objective gives evolution nothing to climb: random designs all score the same. Charge it as a penalty and add a *ladder* of shaping objectives instead — e.g. `crate-lift`: touch the crate → highest crate position → height × horizontal progress towards the deck → time at rest on the deck; doing nothing scores ≈ 0. `gap-bridge` credits how far the wheel rolls while near deck level (a free fall earns nothing) and how high the dropped block is caught.
7. **Make trivial solutions impossible, not just unrewarded.** If one rigid part can span a gap, a slab wins; `gap-bridge` makes the gap wider than any allowed part can reach and allows only pins and struts, so a bridge must be a truss, propped or hung.
8. **Remove actuation where it is not needed** (`allowMotors: false` for structures) so nothing can throw the test loads.
9. **Pair accuracy with coverage** for tracing tasks.
10. **Add variations** (friction, masses, positions) so open-loop tricks tuned to one exact world do not generalise.
11. **Normalise to realistic ranges**: `best` should be achievable but hard; a saturated objective stops guiding evolution.

## 13. Limits

| limit | value |
|---|---|
| JSON size | 512 KiB per challenge (8 MiB per pack), checked **before** parsing; every challenge — also one passed as an object, a pack member or a difficulty-patched spec — is re-checked as compact JSON (≤ 512 KiB) |
| strings | ≤ 4000 characters (titles 200) |
| terrain / objects / joints | 200 / 120 / 120 |
| regions / mounts | 40 / 40 |
| shapes per object | 8; polygon ≤ 12 vertices; polyline / heightfield ≤ 400 |
| events / variation params / variation count | 40 / 24 / 8 |
| objectives / metrics / penalties / disqualify rules | 12 / 24 / 16 / 16 |
| expression | 200 nodes, depth 16, literals ±10⁹ |
| expression evaluation cost | 18 000 units per step for all expressions combined (`CHALLENGE_LIMITS.maxExprCost`, ≈ 0.2 ms; see §11 "Evaluation cost") |
| duration | ≤ 60 s; world ≤ 400 m per axis |
| difficulty patches / reference genomes | depth ≤ 32, ≤ 20 000 values / ≤ 50 000 values each |
| challenges per pack | 300 |

## 14. Security model

Imported challenges (files, packs, share links) are **untrusted**:

- **No code.** Nothing in a challenge is executed; there is no `eval`, `new Function`, dynamic `import`, regex built from input, or runtime code generation (the JSON Schema is only used by tests with ajv).
- **Hand-written validator** (`validateChallenge`) interprets a fixed descriptor, checks exact types, finite numbers, ranges, enums, unknown keys, id uniqueness, references, geometry and expressions, and **builds a fresh clean copy from known keys only**. It never throws (also not on proxies, getters, cycles or non-JSON values) and caps the number of issues reported.
- **Prototype pollution**: `__proto__`, `constructor`, `prototype` keys are rejected everywhere (records, opaque JSON, expression nodes, patches, variation paths); reference lookups use own-property checks; merge patches skip those keys.
- **Resource exhaustion**: size limit before `JSON.parse`, array lengths checked before iterating, recursion bounded by descriptor depth / explicit depth caps (no stack overflow on 200 000-deep nesting), expression node budgets, and a static per-step **evaluation-cost budget** for all expressions combined (nested tag aggregations multiply; see §11), enforced by the validator, the tracker and `compileExpression`.
- **Share links** (`encodeChallengeToFragment` / `decodeChallengeFromFragment`): `c1.` + base64url(DEFLATE(JSON)). Decoding enforces an input length cap, strict base64url, streaming inflate that aborts beyond 512 KiB (zip-bomb guard), fatal UTF-8 decoding, and full validation.
- **Rendering**: strings are plain text (React escapes them); colours must be hex.

## 15. API (src/challenge)

```ts
validateChallenge(json: unknown, opts?: { normalize?: boolean; maxIssues?: number }): { ok; spec?; issues: {severity, path, message, hint?}[] }
parseChallengeJson(text: string, opts?): same            validatePack(json) / parsePackJson(text): { ok; pack?; rejected; issues }
normalizeChallenge(draft): ChallengeSpec                  createBlankChallenge(): ChallengeSpec
resolveChallenge(spec, { seed, variationIndex, difficulty? }): ChallengeSpec
createObjectiveTracker(spec): ObjectiveTracker (+ steps, liveMetrics(probe), reset())
compileExpression(expr, spec, expectedType?): { ok, compiled: { type, step(probe), value(probe?), reset(), nonFinite }, issues }
encodeChallengeToFragment(spec): string                   decodeChallengeFromFragment(str): validation result
buildChallengeJsonSchema() / buildPackJsonSchema()        OP_LIST / OPS (operator registry)
```

---

## 16. Worked example

A "deliver the ball to the basket" challenge, compact form (validate with `{ normalize: true }`):

```json
{
  "id": "ball-to-basket",
  "title": "Ball to Basket",
  "summary": "Carry or throw a ball into a raised basket and keep it there.",
  "description": "A 1 kg ball lies on the ground. Get it into the basket region 2 m up on the right. Scored on the final distance of the ball from the basket and on how long it stays inside; solved when it rests there for 3 s.",
  "category": "handling",
  "difficulty": 2,
  "terrain": [{ "id": "floor", "shape": { "type": "box", "width": 30, "height": 1 }, "pose": { "x": 5, "y": -0.5, "angle": 0 }, "material": "ground" },
              { "id": "basket-floor", "shape": { "type": "box", "width": 1.2, "height": 0.1 }, "pose": { "x": 6, "y": 2, "angle": 0 }, "material": "wood" }],
  "objects": [{ "id": "ball", "body": "dynamic", "shapes": [{ "type": "circle", "radius": 0.15 }], "pose": { "x": 2.5, "y": 0.15, "angle": 0 }, "material": "rubber", "mass": 1 }],
  "regions": [{ "id": "basket", "role": "target", "shape": { "type": "box", "width": 1.2, "height": 0.6 }, "pose": { "x": 6, "y": 2.35, "angle": 0 } }],
  "build": { "spawn": { "x": 0, "y": 1, "angle": 0 } },
  "objectives": [
    { "id": "near", "label": "Final distance to basket", "unit": "m", "goal": "minimize", "weight": 1,
      "expr": { "op": "distanceToRegion", "ref": "object:ball", "region": "basket" }, "normalize": { "worst": 6, "best": 0 } },
    { "id": "inside", "label": "Time in basket", "unit": "s", "goal": "maximize", "weight": 2,
      "expr": { "op": "timeWhere", "args": [{ "op": "inRegion", "ref": "object:ball", "region": "basket" }] }, "normalize": { "worst": 0, "best": 10 } }
  ],
  "success": { "op": "heldFor", "seconds": 3, "args": [{ "op": "inRegion", "ref": "object:ball", "region": "basket" }] },
  "disqualify": [{ "id": "lost", "label": "Ball left the world", "when": { "op": "lt", "args": [{ "op": "posY", "ref": "object:ball" }, -2] } }]
}
```

Walk-through: the ball reference `object:ball` and region `basket` are checked against the spec; `distanceToRegion` is evaluated at the end (no temporal operator), `timeWhere` accumulates every scored step; with final distance 0.4 m and 6 s inside, fitness = (1·(1 − 0.4/6) + 2·0.6)/3 ≈ 0.71.

See `docs/examples/` for complete, strict examples: locomotion (`sprint`), handling with fragile cargo (`crate-lift`), a pinned truss on mounts loaded by released objects, with joint-force and mass objectives (`gap-bridge`), precision tracing (`trace-circle`), and tag-based sorting with timed releases (`sort-cargo`).

---

## 17. Prompting an AI assistant to write challenges

AI assistants can author challenges reliably because the format is strict and the validator's messages are designed to be fed back verbatim. A good workflow:

1. **Give it the contract.** Paste (or attach) this document, `public/schema/challenge.schema.json`, and one or two files from `docs/examples/` as style references.
2. **Describe the task physically and quantitatively**: what must happen, sizes/masses in SI units, what is allowed to build with, how long the run is, what counts as success, what should *not* be rewarded.
3. **Ask for the scoring rationale and exploits first**, then the JSON: "List three ways an evolved machine could cheat this scoring and how the spec prevents each."
4. **Validate and iterate.** Run the JSON through the in-app importer or `validateChallenge`, and paste the issues back unchanged — each contains a JSON path, a message and usually a hint ("Did you mean …", "Allowed: …", "Wrap with num").

Prompt template:

```text
You are writing a challenge for "Invention Machine", a 2D physics evolution lab.
Follow docs/CHALLENGE_FORMAT.md (format version 1) and the JSON Schema exactly.
Output ONE JSON object only — no comments, no trailing commas.

Task: <describe the physical goal, dimensions, masses, time limit>
Build rules: <allowed parts/joints, motors yes/no, mass and motor limits>
Scoring: <what to maximise/minimise and their relative importance>
Must NOT be rewarded: <e.g. throwing the cargo, flinging parts, leaving the world>

Requirements:
- SI units, y up; density is kg/m²; angles in radians; polygons convex and counter-clockwise.
- Every id referenced in expressions ("object:<id>", "region:<id>", tags, joints) must exist.
- Sub-expressions go in "args"; other node keys are parameters. Numbers and booleans are not interchangeable
  (use {"op":"num"} or a comparison).
- Objectives: number expressions with normalize {worst, best}; for minimise put best < worst.
- success / disqualify[].when are boolean expressions. Add a disqualify rule for leaving the world.
- Put the spawn inside the build envelope, the envelope inside world.bounds.
- Use "variations" (2–4 params) for robustness. Keep every expression under 200 nodes / depth 16.
Before the JSON, list the exploits you guarded against (as plain text).
```

Common mistakes the validator will catch (and the fix it suggests): clockwise polygons, `"ref": "crate"` instead of `"object:crate"`, a number where a boolean is expected (`"success": 1`), sub-expressions outside `args`, `"maximise"` spelling, ids with dots or spaces, materials not defined, timesteps other than 1/60, 1/120, 1/240, and arrays expected but objects given.

## 18. Authoring pitfalls (mounts, envelope edges, scenery)

How the genome operators (src/genome) treat mounts and scenery, so challenge authors know what random
(generation-0) machines can and cannot reach:

- **Mounts on or near the envelope edge are usable.** A joint onto a mount may carry an anchor offset of up to
  0.05 m from the mount point (`MOUNT_ANCHOR_TOLERANCE`). Random generation and repair use this to pull the
  attachment point 12 mm inside the envelope (`mountAnchor`), and parts anchored there are slid / slimmed inward
  while keeping the joint point fixed. Only the PARTS must start inside the envelope (physics allows ±1 mm); the
  mount itself may sit on the boundary or up to ≈ 0.04 m outside it. A mount farther outside than that is never
  used — keep mounts within a few centimetres of the envelope.
- **Mounts must be reachable.** Object mounts are used only when the object's pose is known (the runtime passes
  `objectPoses`); a mount whose `allowedJoints` excludes every `build.allowedJoints` kind, or with `capacity: 0`,
  is ignored. Hubs that accept only `weld` (e.g. the transmission `shaft()` kit) can still be connected through
  welded wheels / cranks; add a `revolute` pin mount when a linkage is intended.
- **Connecting two mounts is a generated topology.** About half of the random machines in a challenge with two or
  more usable mount sites start from a randomised chain between two of them (single link, dyad / crank + rod,
  four-bar on both mounts, gear or friction-wheel pair, arch or truss). Pairs farther apart than ≈ 4 × 6 m, or
  needing more parts than `limits.maxParts` allows (a truss needs 3k − 1 members), are not attempted.
- **Scenery inside the envelope is allowed but costs validity.** The runtime gives genome operators the AABBs of
  terrain and machine-colliding objects that touch the envelope (`GenomeContext.keepOut`, ≤ 64 boxes). Random
  generation and repair move parts (or the whole free machine) out of them and drop free parts that cannot be
  moved; validation reports a `scenery-overlap` warning. Physics rejects a part that starts deeper than
  max(1 cm, 20 % of its smallest dimension) inside terrain/objects. Because keep-out boxes are axis-aligned boxes,
  sloped or round scenery inside the envelope blocks more space than it occupies — prefer envelopes whose
  scenery is flat ground along an edge, and keep thin envelopes at least ~0.3 m in their smaller side.
- **Joints onto object mounts are the legitimate exception**: a part attached at a mount on an object may touch
  that object, but must not start embedded deeper than the physics limit above — put object mounts on the
  object's surface, not deep inside it.
