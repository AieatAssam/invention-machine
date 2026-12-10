# Backlog (current state, 2026-12-10)

Sources: docs/ACCEPTANCE_AUDIT.md (audit at `80180b7`), docs/CHALLENGE_STATUS.md, docs/reviews/*, git log.

## Done

Core and integration
- Physics (planar Rapier2D, energy accounting, integrity monitor), genome (component library, validate/repair, mutation, topology operators), evolution (GA, ES, novelty, MAP-Elites, NSGA-II, random), runtime (evaluate, worker pool, experiment controller), viz, export, persist, app shell.
- Vertical slice: real engine in the UI; Lab runs, replay, checkpoints, `.imrp` open.
- Editor and invention workshop, including share links and tamper rejection.
- Static build with relative paths, CI (typecheck, unit, build, `check:dist`, e2e), deploy workflow gated on CI, strict CSP, service worker/PWA.

Challenges
- 102 challenges across 10 categories, all validated; Ajv schema check over the full library (`tests/library/schema-all.test.ts`).
- Solvability: 45 proven by evolution (14 also by reference), 57 by reference only, 0 unproven (docs/CHALLENGE_STATUS.md).
- Joint Coulomb (static) friction now holds at rest (stick-slip via joint motor with stick anchor, `865bb69`).
- robo-balance-platform: adversarial failure found (heavy-block loophole); fixed by a material budget (`80180b7`).

Verification and review
- Adversarial suite: 197/197 pass (`tests/adversarial`); D1–D16 fixed.
- Independent reviews (architecture/UX/a11y; security/deployment): no critical findings; their H1–H4 (UX) and H1 (security) fixed; security H2 is the external Pages setting.
- Acceptance audit written (docs/ACCEPTANCE_AUDIT.md).

UX and fixes
- Offline toast: accessible, dismissible, placed clear of the drawing and tab bar on phones.
- Editor return-from-Lab fix: one-shot `?clone=`/`?edit=` requests no longer re-run when the engine becomes ready; lazy editor component cached per session (regression test `src/editor/challenge/ChallengeEditor.route.test.tsx`).

Post-audit
- Custom-challenge e2e (`e2e/custom-challenge.spec.ts`): import, solve with real engine, export/round-trip, hostile file rejected; passes on desktop and mobile (3 repetitions each).
- PWA service-worker registration test enabled and passing.
- ARCHITECTURE.md rewritten from the code (338 lines).

## In progress

- Paired GA-vs-random study: 5 challenges × 10 seeds × 640 evaluations, exact sign/Wilcoxon tests with Holm correction (runner `tests/experiments/paired-study.ts`). Not finished.
- After the study: rewrite EVOLUTION.md §F and add a deterministic regression test for criterion 5.
- Final full verification run (unit, adversarial, e2e, typecheck, `check:dist`) at the final HEAD, then commit and push.

## Open / known limitations

Evolution and solvability
- Evolution has not solved 57 challenges within tested budgets; they are proven by hand-built references only.
- Several proofs are weak: nominal-only or single-seed (loco-limbo, loco-stepping-stones, loco-tunnel, handling-fragile-cargo, handling-sort-size, dexterity-open-door, dexterity-separate-hooks, dexterity-catch, dexterity-ball-course, dexterity-narrow-opening, energy-power-climb, robo-actuator-loss).
- Robust evaluation fails or is invalid for some: robo-obstacle-course and robo-balance-platform champions invalid under robust evaluation; robo-walker robust not met; robo-self-righting worst variation 0.067; energy-transmission-efficiency champion 0.295 across variations; exp-changing-world reference fails variation 3; auto-corner reference solves 3 of 8 variations; prec-indexing 7 of 8.
- Difficulty levels without a reference or where the reference fails: crate-lift `tall-platform`, civil-deployable-bridge `wide-gap`, loco-gaps `chasm`, robo-balance-platform `rough-sea`, dexterity-narrow-opening `high-sill`.
- Evolution finds linkages, not friction wheels (trans-speed-up, trans-reduction).
- Several challenges were made easier in the 2026-12-10 campaign; "solvable" was partly achieved by relaxing specs (CHALLENGE_STATUS §4).
- Records conflict for several challenges (proof-run vs. later runs; see CHALLENGE_STATUS §5).

Physics
- Power limiter drops held loads after shoves; steady-hold raised its power cap as a workaround (handling-steady-hold 800 → 2000 W).
- Polyline terrain corner snagging.
- No part-strength model: bridges, towers and pads can be solved by rigid-body tricks unless joints use `breakForce`.
- Energy-gain tolerance is generous (ADVERSARIAL_REPORT §5).
- Balance platform (challenge `robo-balance-platform`) is solved passively. This is noted as a limitation in the task brief; the status docs do not quantify it.

Testing and platform
- Worker cancel tests run on a loopback transport, not real Worker threads; real-browser asserts UI latency, not cancel latency.
- Mobile is tested by Chromium device emulation only (Pixel 7); no WebKit or real device.
- Browser surface (workers, `postMessage`, IndexedDB) checked statically, not fuzzed.

Review items not re-verified
- Preview cache is bounded by count, not size; on large imported challenges it can reach ~0.76 GiB (security review M3). Most likely to matter on mobile.
- UX review M5/M6 (first-result time, load size) and security L2 (shared origin on GitHub Pages) not re-verified.
- Overstated README/DEPLOYMENT wording (security review L4) not re-verified.

## Owner actions

- Enable GitHub Pages: Settings → Pages → Build and deployment → Source = GitHub Actions, then re-run the deploy workflow (docs/DEPLOYMENT.md §1). Until then there is no public URL and the deploy job is skipped (SPEC criterion 1; security review H2).
