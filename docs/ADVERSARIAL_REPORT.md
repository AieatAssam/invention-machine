# Adversarial test report

Status: 2026-12-10. Suite: `tests/adversarial/` (run with `npx vitest run tests/adversarial`).
Every confirmed defect got a test that asserts the **correct** behaviour. While a defect was open its test was
written as `it.fails(...)` (so the suite stayed green and would turn red once the defect was fixed); when the fix
landed, `.fails` was removed. **Current state (re-run 2026-12-10, 197/197 passing): no `it.fails` remain — every
defect test D1–D16 is a plain `it` and passes, and `KNOWN_LOOPHOLES` (D10) is empty.** The *Status* column below
records this; the sections in §2 describe each defect as found (and, where noted, how it was fixed).

## 1. Methodology

| Surface | File | Technique |
|---|---|---|
| Physics exploitation | `physics-exploits.test.ts` | Hand-crafted cheats (tiny part + huge motor, pre-loaded springs, overlapping parts, gear loops with ratio product ≠ 1, extreme ratios, free-floating gear trains, thin-terrain tunnelling at 120 m/s, release-by-weak-weld slingshot, rotated envelope evasion, self/mount-to-mount joints) and a **free-energy search**: 160 random + mutated genomes in a zero-g, frictionless, empty world with a 2 J energy budget, tracking KE + elastic − energyUsed every step. Power-cap fuzz on Sprint (60 random machines). |
| Automated exploit search | `exploit-search.test.ts`, `impossible.ts` | Real evolution engine (`runHeadless` + real deps, GA and novelty search, 24 × 13–15 generations) on three physically impossible challenges: sprint inside a sealed 4 × 3 m box; lift a 40 kg crate 2 m with no motors and a 20 kg machine; reach 6 m/s with a 30 J budget. Every individual of every generation is checked for success, envelope escape, energy-plausibility. |
| Numerical stability & determinism | `numerical.test.ts` | fast-check over (seed challenge × random/mutated genome × variation incl. `'all'` × difficulty incl. unknown), typed-but-hostile numbers (NaN/±∞/−0/1e308/5e-324/negative sizes), arbitrary junk objects; result invariants (finite everywhere, behaviour ∈ [0,1], normalized ∈ [0,1], invalid ⇒ disqualified & not scored). Determinism twice + after interleaving other sims, a dangling half-stepped sim, other challenges; lock-step independence of two live sims. WASM linear memory captured directly (instrumented `WebAssembly.instantiate`) across 2000 create/dispose cycles and 600 cancelled evaluations. |
| Genome validation / repair | `genome-hostile.test.ts` | Hostile JSON (proto pollution, 5000-deep arrays, 100 000-element arrays, 1e999, lone surrogates, 2 MiB strings), Proxies/throwing getters/cycles, ids `__proto__`/`constructor`/`toString`… (differential test vs ordinary ids), duplicate ids, self-joints, dangling refs, bidi-unicode ids, controller self-loops; `repair(fc.anything())`; repair of numerically corrupted genomes; 300-deep mutate/crossover chains on all seed challenges; operator purity. |
| Challenge import | `challenge-import.test.ts` | Hostile text (200 000-deep nesting, oversize, 5000 copied objects), packs (400 empty specs, fake `length`, duplicates), share links (300 MiB zip bomb, 300 truncation/bit-flip/injection mutations, 2 MiB fragment), variation-path abuse, difficulty merge-patch smuggling, colour/CSS payloads, out-of-range variation sampling, **"validator-accepted ⇒ safe to simulate"** fuzz (numeric-leaf corruption of seed specs → validate → evaluate), worst-case valid challenge resource measurements, nested tag aggregations, wall-clock limit enforcement. |
| Decoders | `decoders.test.ts` | 600 replay / 400 snapshot / 400 genome-JSON / 300 lab-backup mutations (truncate, bit-flip, fill, random header with magic, header length lies), crafted containers with a 300 MiB DEFLATE bomb and declared sizes up to 4 GiB, hostile JSON inside valid containers, SVG export with script/handler payloads in name/title/date. |
| Code-execution sinks | `static-sinks.test.ts` | Static scan of all shipped source for `dangerouslySetInnerHTML`, `innerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, string timers, dynamic `import(var)`, `javascript:`, `srcdoc`, `createContextualFragment`, DOMParser HTML; `href/src` bound to non-router data in React. |
| Fitness loopholes per challenge | `library-loophole-{0,1}.test.ts`, `loophole-probes.ts` | Every `ChallengeSpec` exported under `src/challenges/{seed,library}` (auto-discovered with `import.meta.glob`, 70 at the time of writing (82 library files), incl. files not yet in a barrel) gets 7 probes: empty machine, one 0.1 m part, one heavy block (max mass/area), a part flung by a max-torque/max-speed motor, small parts welded to every ground mount, a stack whose welds break at 1 N, and a plain motorised cart (baseline). Probes rejected by the validator are retried through `repair()`. A trivial probe must not succeed nor score > 0.6. |

All randomness is seeded (fast-check seeds, `Rng` seeds); the suite is deterministic.

## 2. Defects (prioritised)

| # | Sev | Defect | Test | Status |
|---|---|---|---|---|
| D1 | **high** | Nested tag aggregations make per-step cost explode (DoS through a valid share link) | `challenge-import` › validator rejects … nested tag aggregations | Fixed — plain `it`, passes |
| D2 | **high** | `energyBudget` ignores spring pre-load energy | `physics-exploits` › pre-loaded spring energy is charged | Fixed — plain `it`, passes |
| D3 | **high** | Gap Bridge (seed) is solved at fitness 1.000 by a 6 kg slab | `physics-exploits` › Gap Bridge: a trivial 6 kg slab | Fixed — plain `it`, passes |
| D4 | medium | `maxWallMs` only checked every 128 steps | `challenge-import` › maxWallMs is honoured | Fixed — plain `it`, passes |
| D5 | medium | Energy monitor uses spawn energy as baseline: dissipated energy becomes credit for non-physical injections (+227 J in one step, unflagged) | `exploit-search` › no single step gains more … | Fixed — plain `it`, passes |
| D6 | medium | Motorised gear pair on a free-floating carrier injects energy | `physics-exploits` › motorised gear pair on a free-floating carrier | Fixed — plain `it`, passes |
| D7 | medium | `maxPower` overshoot ×1.94 with gear-coupled motors | `physics-exploits` › maxPower holds … geared multi-motor | Fixed — plain `it`, passes |
| D8 | medium | Over-constrained linkage keeps gaining energy after motor cut-out | `physics-exploits` › over-constrained linkage | Fixed — plain `it`, passes |
| D9 | medium | Backup import stores custom challenges unvalidated; editor helpers use them as-is | `decoders` › importSnapshot (as called by the Settings screen) | Fixed — plain `it`, passes |
| D10 | medium | Library loopholes (impact barrier, balance platform, vibration, passive walker, distributor, even pads) | `library-loopholes-*` (KNOWN_LOOPHOLES) | Fixed — challenge data revised; `KNOWN_LOOPHOLES` empty, all probes pass |
| D11 | low | `energyBudget` overshoot up to +13.7 % | `physics-exploits` › energyUsed never exceeds energyBudget by more than 2 % | Fixed — plain `it`, passes |
| D12 | low | Gap Bridge stiffness objective rewards blocking the roller | `physics-exploits` › blocking the roller | Fixed — plain `it`, passes |
| D13 | low | Inconsistent gear loops accepted silently | `physics-exploits` › validator reports a kinematically inconsistent gear loop | Fixed — plain `it`, passes |
| D14 | low | `evaluateGenome` throws on genomes whose accessors throw | `genome-hostile` › evaluateGenome does not throw … | Fixed — plain `it`, passes |
| D15 | low | Per-challenge 512 KiB bound not applied inside packs / object input | `challenge-import` › a challenge inside a pack | Fixed — plain `it`, passes |
| D16 | low | `LabDb.importSnapshot` crashes with TypeError on a pack record without `challenges` | `decoders` › importSnapshot rejects a malformed pack record | Fixed — plain `it`, passes |

### D1 (high) — unbounded per-step expression cost via nested tag aggregation
*Where:* `src/challenge/expr/check.ts` (static checks), `src/challenge/expr/compile.ts:247` (aggregate evaluation).
Tag aggregations may nest (docs §11.2) up to expression depth 16, and each level multiplies the work by the tag size (≤ 120 objects).
`disqualify[].when` is evaluated **every scored step**. Measured on this VM:

| rule | per-step cost |
|---|---|
| 1 × `tagSum(t, speed($item))`, 120 objects | 0.03 ms |
| 16 × depth-2 | ≈ 45 ms (full 60 s @ 1/240 eval ≈ 11 min) |
| 4 × depth-3 | **1.79 s** per step |
| 1 × depth-4 | **18.8 s** per step |

*Repro:* `maxSpec(3, 4)` in `challenge-import.test.ts` — 120 static/dynamic objects tagged `t`, `disqualify: [{when: lt(tagSum(t, tagSum(t, tagSum(t, speed($item)))), -1)}]`. It passes `validateChallenge`, encodes to a share link, and freezes every evaluation worker (and the live viewport worker) for hours. Combined with D4 the per-eval wall limit does not save it.
*Fix:* in the checker compute a static cost bound per expression (Π of tag sizes along each aggregation path, × node count; temporal/disqualify expressions × 1 per step) and reject specs whose total per-step cost exceeds e.g. 10⁵ node-evaluations; or forbid nesting deeper than 2; additionally make the tracker yield/abort on a per-step budget.

### D2 (high) — energy budget bypass with pre-loaded springs
*Where:* `src/physics/simulation.ts:920` (`preloadEnergy` is computed) and `:1361/:1484` (only used to throttle motors); `src/genome/validate.ts` (no check).
PHYSICS_INFO and the challenge docs promise "stored pre-load energy counts against energyBudget". In reality a 125 J spring (k = 1000 N/m, rest 1.3 m, built 0.8 m) is accepted by `validate()` and simulated as **valid** under `allowPreload: true, energyBudget: 1`; it releases 124 J of kinetic energy while `energyUsed` stays 0. Only motors are throttled. `energy-slow-release` hand-codes a `disqualify` on `initial(elasticEnergy) > 40` to compensate, which can be dodged by releasing the spring during its 0.2 s settle phase.
*Fix:* reject in `validate()` when Σ pre-load energy > energyBudget (the energy is computable from the genome), and/or book `preloadEnergy` into `energyUsed` at t = 0.

### D3 (high, challenge design + missing strength model) — Gap Bridge is trivial
`gap-bridge` gives **fitness 1.000 and success** to a single plate 3.98 × 0.08 m at the minimum areal density (6.4 kg) pinned to the two deck anchors (`revolute` with anchor offset ±0.01 m). Rigid bodies never bend and mount joints are unbreakable, so the 80 kg drop block and the roller cause zero sag; the overstress penalty starts at 30 kN. The reference notes expect a 20–30 kg truss. `civil-even-pads` shows the same effect (single block 0.665).
*Fix (pick one or more):* give parts a bending-strength limit (break a part/joint when the reconstructed bending moment exceeds ∝ density·thickness²), give challenge mounts a default `breakForce`, or score `peakJointForce`/mass with a realistic threshold (e.g. a few kN) instead of 30 kN.

### D4 (medium) — wall-clock limit granularity
*Where:* `src/runtime/evaluate.ts:232` — the deadline is only checked when `steps % yieldEvery === 0` (128). With a valid ~45 ms/step challenge, `maxWallMs: 300` returns after **4.5 s**; with D1 specs, after hours. *Fix:* check `now()` every step once the measured per-step cost is large (cheap: `performance.now()` per step ≈ 50 ns), or adapt `yieldEvery` to the measured step time; also abort inside the tracker for D1.

### D5 (medium) — energy monitor baseline lets dissipated energy be re-injected
*Where:* `src/physics/simulation.ts:~1830-1840` (energy-gain check: E ≤ E0 + inputs + tol).
The novelty-search champion of the starved-sprint search (`fixtures/energy-spike-starved-sprint.genome.json`, 30 J budget) dissipates ≈ 320 J while collapsing during settle, then at t = 0.18 s jumps from E = 418 J to 645 J **in one step** with 2 J of actuator work (peak KE 500 J vs ≤ 323 J available) — never flagged, because E stays below the spawn energy. Any machine that starts high and falls can absorb solver impulses this way.
*Fix:* add a windowed check `E(t) − min_{t−w…t} E ≤ ΔW_inputs(window) + tol` (and/or a per-step `ΔE − ΔW > k·tol` trip), keeping the global check.

*Status (fixed at the source):* the windowed check exists (it flags gains above the recent level), but the fixture's one-step +28.7 J gain was a real solver artefact: welds were solved as compliant Rapier constraints, so a welded frame hitting the ground stored the impact in the welds and returned it on the next step (old code: up to +1 kJ on 1 m drops of welded frames). Parts connected by machine welds are now simulated as ONE rigid Rapier body (weld cluster, `src/physics/simulation.ts` `buildClusters` / `splitCarrier`; per-part reporting, collision layers, materials, sensors and contact attribution preserved; internal weld reactions reconstructed per part, so `breakForce` / `peakJointForce` keep working; a breaking weld splits the body with the exact rigid velocity field). The fixture's worst single-step gain is now 0 J (test passes unmodified); welded frames no longer rebound (`src/physics/weld-clusters.test.ts`). Unflagged single-step gains > 20 J over 300 random starved-sprint genomes: 77 → 49. Residual (docs/PHYSICS.md §5): pins, sliders, rods and mount welds are still compliant (≈ 20 J rebound for a 1 m drop of a frame with a pinned wheel), and a body stopped by a speculative contact can show one step of apparent gain ≈ m·|g|·v·dt.

### D6 (medium) — gear coupling on a free carrier creates energy
*Where:* `src/physics/simulation.ts:1418 applyGears()`.
Two gears (0.45 m, 800 kg/m²) pinned to a free 1 m beam (350 kg/m²), gear ratio −1, 20 N·m velocity motor on one pin, zero-g: KE − energyUsed = +3 J after 2 steps → `energy-gain`; with 1500 N·m, +500 J in one step. 41 of 300 random genomes in the zero-g sandbox tripped energy-gain, all with gears. Not a score exploit (the monitor fires) but every vehicle/free-floating gear train with a light carrier is rejected, and under gravity the tolerance (Σm|g|·0.075 m + 15 %) can hide smaller injections. *Fix:* compute the coupling impulse with the effective inertia of the *joint coordinate* including the shared carrier (the two joints are not independent when they share a free body), or solve the coupling as a Rapier constraint/motor pair.

### D7 (medium) — power cap overshoot with gears
`fixtures/power-cap-overshoot.genome.json` (4 velocity motors + 1 gear, found by random search) reaches **2903 W** on Sprint (maxPower 1500 W) on 6 steps of a 3 s run (documented: "a few percent"). The predictive cap (`simulation.ts:1359`) does not include the gear correction impulses. *Fix:* include gear impulses in the predicted joint speeds, or apply the feedback scale within the same step (re-scale torques post-solve if measured P > cap).

*Status (fixed):* the prediction includes the gear impulses. The fixture was afterwards flagged `energy-gain` during settle: it lands at ≈ 4 m/s, its parts moved further per step than Rapier's fixed 0.02 m speculative-contact distance, entered the floor by 2.4 cm, and the depenetration of the gear-coupled linkage created ≈ 700 J with no actuator active (a real solver energy source; the flag was the correct mitigation). The speculative distance now follows each step's sweep (`src/physics` `updatePrediction`); the fixture lands within 2 mm, creates no energy, is valid and peaks at 0.6 × maxPower, so its test is a plain `it` again. Residual, documented in docs/PHYSICS.md: the cap is predictive, so one step can exceed it when a contact changes a motor joint's speed within that step (≈ 2.2 × measured when motors start while wheels land; ≤ 1.13 × for settled geared vehicles; ≤ 1.06 × for random Sprint machines).

### D8 (medium) — energy pump in over-constrained linkages
`fixtures/energy-pump-after-cutout.genome.json` (two beam pairs, each joined by revolute + motorised revolute + distance + damper — redundant constraints) keeps gaining KE after the 2 J budget cut the motors: 0.11 J → 4.0 J between t = 0.33 s and 2 s (unflagged in a 2 s run; flagged at ≈ 2.1 s). In gravity worlds the tolerance scale is far larger. *Fix:* reject/warn redundant joint sets between the same pair of parts in `validate()` (two pins at distinct anchors = weld), and see D5.

### D9 (medium) — unvalidated challenges from backups
`SettingsScreen.importAll` calls `LabDb.importSnapshot(text, { mode: 'merge' })` without `acceptChallenge`, so custom challenges in a backup file are stored unvalidated (`src/persist/db.ts:237`). `realServices.loadUserChallenges` re-validates (good), but `src/editor/shared/services.ts` `loadLibrary` / `findChallenge` return stored specs as-is (currently unreferenced, but exported for the editor). A crafted backup can thus put `accent/color: "url(https://…)"` (outbound request when used as a CSS fill — violates the no-telemetry rule), a 1e9 s duration, D1-style expressions etc. into editor code paths. *Fix:* pass `acceptChallenge: (s) => validateChallenge(s).ok` (and store `v.spec`, the clean copy) in `SettingsScreen`; make `importSnapshot` validate by default; validate in `loadLibrary`/`findChallenge`; in `realServices` store/return `v.spec` instead of the raw `r.spec`.

### D10 (medium) — library challenges with cheap-trick loopholes
(For the library authors; list maintained in `tests/adversarial/loophole-probes.ts` `KNOWN_LOOPHOLES`.)

| challenge | trick | result |
|---|---|---|
| `civil-impact-barrier` | one unanchored 60 kg block; a 3-block stack whose welds break at 1 N | **SUCCESS**, fitness 0.931 / 0.879 — the brief asks for a barrier "on the three ground anchors" but nothing requires anchoring or energy absorption |
| `robo-balance-platform` | one passive 1.3 × 0.95 m block (max mass) | **SUCCESS**, fitness 0.916 — the brief says a tall machine "has to actively balance", but a wide block keeps its COM ≥ 45 cm above the deck and stays upright passively. Require a height/width aspect, a narrow footprint (envelope width / contact width), or COM height ≥ k × footprint |
| `energy-vibration` | one loose 0.1 m plate (≈ doing nothing) | fitness **0.78** nominal / 0.67 over all variations: the untouched frame only shakes at RMS ≈ 0.13 m/s, while `normalize.worst` is 0.35 m/s (and spread worst 0.06 vs 0.014 baseline). Set `worst` to the measured do-nothing baseline |
| `robo-passive-walker` | one 0.1 × 0.1 m plate | fitness **0.667**: the fixed 20 N·s start impulse launches a ~1 kg machine down the whole slope (distance objective maxed). Use a velocity kick or scale by mass / add `minMass` |
| `auto-distributor` | three small static plates welded to the mounts | fitness **0.667** with no switching mechanism (balls bounce into bins) |
| `civil-even-pads` | one heavy rigid block | fitness 0.665 (rigid-body load sharing, see D3) |

Other observations (not failures): a plain two-wheel cart **succeeds** on `loco-slope` (1.000), `loco-rough`, `loco-stairs`, `loco-stepping-stones`, `loco-lunar`, `loco-slippery` (≥ 0.95) — legitimate but these may be too easy for their stated difficulty; the "flung arm" (a motor spinning an arm on a base, i.e. tumbling) **succeeds on `sprint`** (0.474) and `loco-rough` — it is genuine locomotion; `civil-cantilever` rejects every generic probe (fine).

### D11–D16 (low)
- **D11** budget overshoot: 22/160 random machines end above 1.01 × budget, worst 2.273 J for 2 J (`fixtures/budget-overshoot.genome.json`, sim seed 69). The cut-out test at `simulation.ts:1484` happens after the step; predict the step's energy and scale before applying.
- **D12** `gap-bridge` "stiffness" uses `minOver(if(inRegion(roller, span), posY, 0.35))`, so a post that blocks the roller before the gap gets a perfect stiffness score (fitness 0.231 vs 0.077 for nothing). Gate it on the roller having crossed (`firstTime(inRegion(roller, far-side))`).
- **D13** gear cycles whose ratios multiply to ≠ 1 are accepted by `validate()`; physically they simply lock (no energy pump — verified), so a warning is enough.
- **D14** `evaluateGenomeSteps` (`src/runtime/evaluate.ts`, the malformed-genome guard before any `try`) throws when property access throws (Proxy/getter). Unreachable via `postMessage` (structured clone), reachable by in-process callers. Wrap the guard in `try`.
- **D15** the 512 KiB per-challenge limit is enforced only on raw text; inside an 8 MiB pack a challenge is only capped at 200 000 JSON values (≈ 1.3 MiB of polylines), and `validateChallenge(object)` has no cap at all.
- **D16** `LabDb.importSnapshot` does `p.pack.challenges.filter(...)` without checking the array → `TypeError` instead of `SnapshotError` for `{id, pack: {}}` (`decodeSnapshot` only checks `isObj(p.pack)`).

## 3. What held up

- **No code execution from imported data.** No `eval`/`Function`/HTML sinks anywhere in shipped code (only the dev demo `src/viz/demo/main.ts` uses `innerHTML`, with constants). React `href/src` are router or validated `data:image` thumbnails. Colours/accents must be 7-char hex. SVG export escapes name/title/date; no `<script>`, handlers, `foreignObject` or external refs.
- **Prototype pollution:** never observed (genome/challenge/pack/patch/variation/snapshot/backup paths, `__proto__`/`constructor` ids and keys). Ids colliding with `Object.prototype` members behave bit-identically to ordinary ids.
- **Parsers/decoders never throw or hang** on hostile input (only `SnapshotError` from the persist decoder, by design); zip bombs abort in < 30 ms; deep nesting (200 000) is rejected without stack overflow; DEFLATE containers with lying sizes are rejected.
- **Validation ⇒ safe simulation:** 60 fuzzed-but-valid challenges and 60 + 80 + 150 fuzzed genomes always produced finite, well-formed `EvalResult`s; invalid candidates are always disqualified (−1e6), never scored, never `success`. Unknown difficulty ids and out-of-range variation samples are handled (variations are clamped to valid specs).
- **Determinism:** identical `EvalResult`s for identical inputs, including after interleaving other evaluations, other challenges and a live half-stepped simulation; two lock-stepped sims do not influence each other (no WASM state leakage).
- **No leaks:** 2000 create/dispose cycles and 600 cancelled (`generator.return()`) evaluations grow WASM linear memory by < 2 MiB (0 in practice).
- **Genome operators:** `repair(anything)` always returns a validator-clean genome or null; 300-deep mutate/crossover chains on all seed challenges stay valid, ≤ limits, < 64 KiB JSON, parseable; operators never mutate inputs.
- **Physics backstops:** 1–2 cm terrain is never tunnelled (CCD + monitor), even at 120 m/s; envelope cannot be evaded by rotation; self joints, mount-to-mount joints and over-capacity mounts are rejected; overlapping same-layer parts do not yield free energy; extreme gear ratios and inconsistent gear loops do not pump energy; a 2000 N·m motor on a 20 kg/m² sliver cannot beat a 1/10/100 J budget.
- **Automated exploit search:** evolution never escaped the sealed box (max advance < 4 m, no part past the wall; a later run found a 0.69 × 0.51 m plate swung at 3 m/s + 9 rad/s reaching 6.5 cm into the wall transiently — speculative contacts did not cover the per-step motion of thick bodies; fixed with the adaptive prediction distance, worst over seeds 1–6 now 1.5 cm vs the 5 cm test limit), never lifted the crate more than the machine's own potential energy allows without motors (gain < 1.25 m, energyUsed = 0), never got whole-machine translational KE beyond budget + PE drop + monitor tolerance in the starved sprint, and never reached `success` on any impossible target. (The internal energy spike it found is D5.)

## 4. Measured worst-case resource numbers (shared 4-core VM, other agents running)

| item | value |
|---|---|
| Largest valid challenge under 512 KiB (120 dynamic objects × 8 shapes in a pile, 27 polylines × 400 points, 16 per-step depth-1 tag rules, 1/240 s, 60 s) | 471 KiB; parse 105 ms; build 69 ms; **4.65 ms/step → ≈ 67 s per evaluation** (≈ 4.5 min for `variation: 'all'` with 4 variations) |
| same with 16 depth-2 tag rules | ≈ 45–49 ms/step → ≈ 11–12 min per evaluation |
| depth-3 (4 rules) / depth-4 (1 rule) aggregation | 1.79 s / 18.8 s per step (D1) |
| `maxWallMs: 300` on the depth-2 spec | returns after 4.5 s (D4) |
| Share-link zip bomb (300 MiB → 270 KiB fragment) | rejected in 26 ms |
| Container bomb / 4 GiB declared size | rejected in < 3 s idle (up to ~7 s under load when the bomb inflates to the 128 MiB cap) (the decoder pre-allocates the declared size up to the 128 MiB cap — bounded, but a 20-byte file can trigger a 128 MiB allocation) |
| 2000 sim create/dispose | WASM memory growth 0 B after warm-up; ≈ 1.6 ms per create+2 steps+dispose |
| Seed challenge evaluation | 0.2–0.5 s (full duration, nominal) |

## 5. Residual risks / not covered

- Energy-gain tolerance is generous in gravity worlds (`0.15·(|E0| + Σm|g|·0.5 m + inputs) + 2 J`); with D5 and D8 this leaves room for small systematic gains that evolution may find on long runs. Consider a tighter, windowed check.
- No part strength model: any challenge that rewards stiffness or load carrying with rigid bodies (bridges, towers, pads, cantilevers) is exposed to D3-style trivial solutions unless it uses joint `breakForce` or force-based penalties.
- The browser surface (workers, `postMessage`, IndexedDB with real browsers, React rendering) was only checked statically; no Playwright fuzzing was performed (resource budget).
- The library is being written concurrently: the loophole probes run on whatever is exported under `src/challenges/{seed,library}` at test time — new loopholes will make the suite red (intended), and fixed ones flip the `KNOWN_LOOPHOLES` entries.
- The fixtures in `tests/adversarial/fixtures/` are genomes found by search; a future validator change that rejects them would make their (now plain `it`) tests pass trivially, without exercising the physics. When touching those areas, check that each fixture is still accepted and simulated, so the energy/power assertions keep meaning something.
- Persist-snapshot inventions and checkpoint engine states are not validated on import (genomes are validated at evaluation; engine-state restore with hostile values was not fuzzed).
