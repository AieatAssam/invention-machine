# Acceptance audit (independent)

Auditor: independent acceptance pass, 2026-12-10. Scope: the 15 acceptance criteria in `SPEC.md` (lines 9–23).
Method: every verdict was checked against code, tests and runs made during this audit, not only against the
docs. Where a doc claim was checked and did not hold, that is stated. No product code, tests, docs or
configuration were changed; this file is the only file written. Git was used read-only (`git status --short`,
`git log`); remote state came from `gh api`.

Commit under audit: `80180b733a4d041040feeacc23cd9878f494bf0f` (local HEAD = remote default branch HEAD).

## Summary

| # | Criterion | Verdict | One-line reason |
|---|---|---|---|
| 1 | Static GitHub Pages build (relative paths), Actions test+build+deploy | PARTIALLY MET | Build, relative paths, dist audit and CI are green on the latest default-branch run; the Deploy job is skipped because Pages is not enabled on the repository (external step). |
| 2 | Create / import / edit / export / solve custom challenges | PARTIALLY MET | Create, edit, save, export, share and open-link are covered by a passing e2e spec; importing a challenge JSON file and evolving a custom challenge in the real engine are not covered end-to-end. |
| 3 | ≥100 schema-validated, functional challenges in 10 categories | PARTIALLY MET | 102 unique challenges, all pass the validator and the published JSON Schema (Ajv), 10 categories; "functional" is weaker: 57 are proven only by hand-built references, and the status doc lists nominal-only, single-seed and variation-failing proofs. |
| 4 | Genuine topology evolution | MET | Add/remove part and joint operators exist and are tested; documented topology-change statistics over generations; topology tests pass. |
| 5 | Reproducible improvement over random search (documented experiment) | PARTIALLY MET | Seeded experiment exists and passes; the in-suite margin is thin (0.156 vs 0.151), the headline significance is on crate-lift (and two library challenges), and sprint is a tie. |
| 6 | Multiple strategies operational and experimentally compared | MET | Six algorithms (GA, ES, novelty, MAP-Elites, NSGA-II, random) are implemented and tested; comparison harness and tables exist; no pairwise ranking is significant, which the docs state. |
| 7 | Inspect, modify, save, replay inventions | MET | Workshop build/validate/test-run/export/import, lab candidate feature and replay scrub, checkpoint recovery, and `.imrp` open are all e2e-tested and passing. |
| 8 | Physics exploitation tested and mitigated | MET | `tests/adversarial` 197/197 passing; all 16 recorded defects fixed with plain tests; residual risks listed honestly (no part-strength model). |
| 9 | Responsive desktop + mobile | MET | Two Playwright projects (desktop 1440×900, Pixel 7) each run 37 specs; 360 px and 640×360 layouts tested. Mobile is emulated Chromium only. |
| 10 | Cancellable, non-blocking simulation (workers) | MET | Real browser e2e stops/pauses and checks UI latency during evolution; pool cancel and respawn tests pass (on an in-process loopback transport). |
| 11 | Imported data cannot execute code | MET | No `eval`/`new Function`/HTML sinks in shipped code; strict CSP enforced by `check:dist` and `csp.spec.ts`; hostile-input suites pass; all dist URLs are to allowed identifier hosts. |
| 12 | Unit, integration, property, browser tests pass | MET | `vitest run`: 100 files, 1702 tests passed, 0 failed. `playwright test`: 69 passed, 5 skipped (viewport-conditional), 0 failed. Typecheck clean. |
| 13 | Docs: architecture, challenge format, evolution methods, physical limitations | MET | `docs/CHALLENGE_FORMAT.md` (493 lines), `docs/EVOLUTION.md` (786), `docs/PHYSICS.md` (275, §6 limitations), `ARCHITECTURE.md` (17 lines, thin but covers decisions, seams, threads, data flow). |
| 14 | Independent reviews: no unresolved critical defects | PARTIALLY MET | No critical finding in either review; every High finding is fixed in code and covered by a passing test except the Security review's H2, which is blocked by the external Pages setting. |
| 15 | All work committed and pushed | MET | Working tree was clean at the start of the audit; local HEAD `80180b7` equals the remote default-branch HEAD. (This audit file is new and uncommitted until the architect commits it.) |

Overall: no criterion is NOT MET. Five are PARTIALLY MET (1, 2, 3, 5, 14). Criterion 1's remaining gap is an
external repository setting; the rest are code, evidence or documentation gaps listed in each section.

---

## 1. Static GitHub Pages build (relative paths), Actions test+build+deploy

**Verdict: PARTIALLY MET.** The build and CI are verified; the deployment has not happened.

Evidence:
- `vite.config.ts` sets `base: './'` (line 11). `dist/index.html` (built by the e2e webServer during this audit)
  references only relative assets: `./manifest.webmanifest`, `./icon.svg`, `./apple-touch-icon.png`,
  `./assets/index-GBiWhJ8c.js`, `./assets/index-DALd6zkN.css`. Fonts in CSS are `url(./…woff2)`.
- `npm run check:dist`: `check-dist: OK (42 files)`, exit 0. It prints a warning that `assets/deps.real-*.js`
  (281.8 kB) is served on demand and not precached.
- Workflows: `.github/workflows/ci.yml` (typecheck, `npm test`, `npx vite build`, `check:dist`, upload dist,
  Playwright Chromium install, `npx playwright test`); `.github/workflows/deploy.yml` (gate → reusable CI → deploy
  via `actions/deploy-pages`; the deploy job is skipped unless Pages is enabled with source GitHub Actions).
- Latest runs (`gh api repos/AieatAssam/invention-machine/actions/runs?per_page=5`):
  - Run `48653526983` "Deploy to GitHub Pages", head `80180b7`, conclusion `success`. Its jobs: gate `success`,
    CI `success` (every step green including E2E), **Deploy `skipped`**.
  - Run `48651388364`, head `732cf40`, `success`, with the same job pattern (Deploy `skipped`).
  - Run `48649772627`, head `229542e`, `failure` (the deploy gate/CI failed on that commit; the log was not
    retrieved).
- `gh api repos/AieatAssam/invention-machine/pages` returns HTTP 403 through this proxy, so Pages status could not
  be read directly. The skipped Deploy job is consistent with the gate's own output: Pages is not enabled.
  `has_pages: false` was reported by `gh api repos/AieatAssam/invention-machine` in the security review, and it was
  re-read in this audit (`{"default_branch":"ccr-07367628-rzcybe","has_pages":false}`).

External step (not fixable in this repository): Settings → Pages → Build and deployment → Source = "GitHub Actions",
then re-run the deploy workflow. See `docs/DEPLOYMENT.md` §1. Until then no public Pages URL exists.

Gaps:
- The site is not deployed. The "deploy" half of the criterion is unmet until the owner enables Pages.
- `ci.yml` still pins `actions/*` to SHAs and the security review's L6 (old Node-20 action majors) appears fixed
  (the workflow uses newer SHAs); not re-verified against the Actions log.

---

## 2. Create / import / edit / export / solve custom challenges

**Verdict: PARTIALLY MET.**

What is verified:
- `e2e/editor.spec.ts` › "author, validate, save, test and share a challenge" (desktop and mobile, passing): adds
  terrain and a target region on the canvas; adds an objective from a template; sets the brief; edits the JSON
  source, sees a syntax error and a semantic error (`nowhere` region) and recovers; saves to "My challenges"; runs
  Evaluate in the Test panel in the real engine (no DQ for the empty machine); exports JSON (download checked);
  creates a share link `#/editor?c=`; reopens it and is asked to confirm before loading.
- `e2e/editor.spec.ts` › "a tampered share link is rejected safely" (passing).
- Challenge file import UI: `src/editor/challenge/StartScreen.tsx:70–75` ("Import a challenge file") and
  `SharePanel.tsx:44–47` (packs and single challenges). Validation is the strict `validateChallenge` path.
- Unit tests: `src/editor/challenge/challengeEditor.test.ts` (round-trips every library challenge through text,
  share-link round trip and tamper rejection); `src/editor/shared/services.test.ts` (validated saves, built-in ids
  refused, a custom draft is registered before a run); `src/app/safeImport.test.ts`.
- Lab can evolve user challenges: `src/app/services/realServices.ts:632–635` `listChallenges()` returns stored user
  challenges and drafts; the lab route `#/lab?challenge=<id>` looks them up (`src/app/lab/LabScreen.tsx:38–47`).

Gaps:
1. **No e2e imports a challenge JSON file.** The e2e input-file tests cover genomes (`workshop.spec.ts:118`),
   inventions (`resilience.spec.ts:15`) and `.imrp` replays (`review-fixes.spec.ts:185`). The challenge-file import
   is only unit-tested.
2. **Evolving a custom challenge is not tested with the real engine.** The only "send to Lab" test
   (`src/editor/shared/services.test.ts:101–125`) uses `createMockServices()` (documented as DEV-only fake). No test
   starts a real experiment on a user-authored challenge, and no e2e does.
3. The editor's "Test" panel evaluates one genome (the empty machine), which proves the engine runs a custom
   challenge but not that it can be solved.

---

## 3. ≥100 distinct schema-validated, functional challenges across 10 categories

**Verdict: PARTIALLY MET.** Count, validity and categories are met. Functional robustness is documented as weaker
than the summary suggests.

Counts (this audit, `tsx` script over `ALL_CHALLENGES` from `src/challenges/index.ts`):
- `TOTAL 102 UNIQUE 102 FAILS 0` with `validateChallenge` (`src/challenge/validate.ts`).
- Published JSON Schema (`buildChallengeJsonSchema()` from `src/challenge/schema.ts`) compiled with Ajv 2020
  (strict): `AJV checked 102 failing 0`.
- By `category` field: locomotion 11, handling 11, civil 10, transmission 10, energy 10, dexterity 10, robotics 10,
  automation 10, precision 10, experimental 10 (total 102). This is 10 categories as the spec requires.
  (`docs/CHALLENGE_STATUS.md` groups the 3 seed challenges separately, giving 3 + 10 library groups of 9–10.)

Validation tests:
- Per-category suites in `tests/support/challengeCategory.testkit.ts` (validates every challenge with
  `validateChallenge`, checks id prefixes, objectives, difficulty levels, and a 3-genome physics smoke test per
  challenge). These pass inside `npx vitest run src/challenges` (23 files, 428 tests, with `tests/experiments`).
- Gap: `src/challenge/schema.test.ts` runs Ajv only over the 3 seed challenges and 2 example files, not over the
  whole library. The all-102 JSON Schema check above was done in this audit only; no committed test runs it.

Solvability (`docs/CHALLENGE_STATUS.md`; reference tests are in `src/challenges/**/reference*.test.ts` and pass in this
audit):
- Summary (doc §1): evolution proof 45, reference only 57, none 0.
- Known caveats (doc §4), which contradict the flat "every challenge has a proof" headline in places:
  - Robustness: several proofs hold only nominally or for some variations, e.g. dexterity-catch (nominal reference only),
    energy-transmission-efficiency (champion 0.295 across variations), robo-self-righting (worst variation 0.067),
    robo-actuator-loss (DQ in 1 of 4 variations), robo-walker (robust not met), exp-changing-world (reference fails
    variation 3), auto-corner (3 of 8 variations), prec-indexing (7 of 8), handling-sort-size (nominal only),
    robo-obstacle-course and robo-balance-platform champions invalid under robust evaluation.
  - Difficulty levels with no reference or a failing reference: crate-lift `tall-platform`, civil-deployable-bridge
    `wide-gap`, loco-gaps `chasm`, robo-balance-platform `rough-sea`, dexterity-narrow-opening `high-sill`,
    handling-fragile-cargo and handling-sort-size.
  - Single-run or single-seed successes: loco-limbo, loco-stepping-stones, loco-tunnel, handling-fragile-cargo,
    dexterity-open-door, dexterity-separate-hooks, robo-actuator-loss, energy-power-climb, dexterity-ball-course,
    dexterity-narrow-opening, dexterity-catch.
  - Several challenges were made easier in the 2026-12-10 campaign (listed in the doc's §4), which is a legitimate
    design change but means "solvable" was partly achieved by relaxing specs.

Gap summary: 57 of 102 are proven only by hand-built genomes, not by the evolution engine; a sizeable subset is
nominal-only or single-seed. "Functional" in the sense of "solvable and robust across its variations" is not shown
for every challenge.

---

## 4. Genuine topology evolution

**Verdict: MET.**

Evidence:
- Operators in `src/genome/mutate.ts`: `addPart` (line 310), `removePart` (326), `splitBeam` (337), `addJoint` (377),
  `removeJoint` (423), `changeJointKind` (434), `toggleMotor` (456), `rewireJoint` (465), `duplicateSubassembly`
  (589), `mirror` (615), `addSensorController` (622), `changeLayer` (627), `swapKind` (635), `removeRedundantPart`
  (783). They are registered in `TOPOLOGY_OPERATORS` (line 820); `mutate` applies 1–3 operators mixed from parameter
  and topology pools.
- Tests: `src/genome/topology.test.ts` (loop counting; addJoint and rewireJoint never create redundant parallel
  joints); `src/genome/massOps.test.ts:69` checks `removeRedundantPart` is registered; `src/evolution/algorithms.test.ts:39`
  "topology evolves: GA grows genomes to the size the objective needs" (passes in the unit run).
- Across generations: `tests/experiments/improvement.test.ts` test (c) "champion topology differs from all its
  generation-0 ancestors" (passes). `docs/EVOLUTION.md` §C: 16 225 offspring classified; topology operators improved
  on their parent 15.7 % of the time and changed the structural signature in 79.0 % of births; 22 of 24 GA champions
  have a signature present in no generation-0 genome of their challenge; figures in `docs/experiments/fig-topo-*.svg`.

Gaps: the in-suite test (c) is one-seed-sufficient ("in at least one seed") and is weak evidence on its own; the
§C numbers come from the documented campaign, which is not rerun by any test.

---

## 5. Reproducible improvement over random search (documented experiment)

**Verdict: PARTIALLY MET.**

Evidence:
- `tests/experiments/improvement.test.ts` (passing, part of the 428-test run): crate-lift, population 32, budget 96,
  seeds 1–8, GA vs random search with a shared generation-0 best. Tests (a) GA beats its own generation-0 for every
  seed, (b) mean GA final best > mean random, (c) topology differs, (d) bitwise reproducibility.
- The file's own header records the numbers: GA 0.156 vs random 0.151 (mean over 8 seeds; GA ahead on 4 of 8). It
  states that seeds 1–4 alone would NOT pass (0.152 vs 0.157), that the seed set was pinned after a protocol, and
  that the margin is "thin, smoke-sized". Seed 1 passes (a) only "just: 0.09810 vs 0.09807".
- `docs/EVOLUTION.md` §F (after tuning, 640–960 evaluations, seeds 1–8, two-sided Mann–Whitney U, A12): GA beats
  random on crate-lift (8/8, p = 0.002, A12 0.94), handling-sort-mass (7/8, p = 0.015, A12 0.86) and loco-stairs
  (6/8, p = 0.038, A12 0.81). These p-values are uncorrected. The doc says that with Holm over the 8 GA-vs-random
  tests, crate-lift A and B and sort-mass A stay below 0.05; sort-mass B and loco-stairs B do not.
- Sprint is a near-tie (0.850 vs 0.833, p = 0.43) and at 160 evaluations random search wins (0.528 vs 0.417).

Gaps:
1. The in-suite regression test has a 3 % margin, is seed-set dependent, and is run at a budget the doc itself
   calls test-sized.
2. Headline significance is per challenge and largely uncorrected; only crate-lift survives Holm per the doc.
3. Sprint, a seed challenge, is not improved over random search at any budget the doc tested with confidence.
4. The doc's §F "Claims these experiments do NOT support" lists long runs, larger populations and library challenges
   as not run, so the claim is limited to 640–960 evaluations on 4 challenges.

---

## 6. Multiple strategies operational and experimentally compared

**Verdict: MET.**

Evidence:
- Algorithms: `src/evolution/config.ts:20` `EVOLVING = ['ga','es','novelty','map-elites','nsga2']`, plus `random`.
  Utilities in `src/evolution/util/` (`novelty.ts`, `mapElites.ts`, `pareto.ts`, `speciation.ts`, `selection.ts`).
- Tests: `src/evolution/algorithms.test.ts` (each algorithm runs; topology test at line 39; Rastrigin 12 seeds at line 48;
  MAP-Elites coverage at 69; novelty escapes a deceptive trap at 84; NSGA-II approximates ZDT1 front at 103).
- Comparison harness: `scripts/experiments/compare.ts` (referenced by `docs/EVOLUTION.md`), `src/evolution/compare.ts`
  with `compare.test.ts`. Results: `docs/experiments/main.json`, `tables.md` (generated, six-algorithm table per
  challenge with A12 and Holm-adjusted p), `docs/EVOLUTION.md` §A.

Gaps (documented by the authors, not contradicted here): no pairwise ranking is statistically significant at the
§A budgets; (μ+λ)-ES was the most consistent winner on sprint by effect size only.

---

## 7. Inspect, modify, save, replay inventions

**Verdict: MET.**

Evidence (all passing in the e2e run):
- `e2e/workshop.spec.ts:54` "build a two-wheel cart, validate, test-run, export / import": build from parts,
  inspect, validate, test-run in the real engine, export genome JSON, re-import.
- `e2e/lab.spec.ts:106` "feature a candidate, then scrub its replay".
- `e2e/lab.spec.ts:171` "recover the experiment from its checkpoint after a reload" (persistence in IndexedDB).
- `e2e/lab.spec.ts:272` "runs drawer: branch a saved run, keeping the original".
- `e2e/review-fixes.spec.ts:120` "reduced motion, physics overlays in Replay, grid keyboard, focus trap, open .imrp"
  (the review's M3 claim "replays are export-only" is now fixed).
- Persistence: `src/persist/db.ts` (experiments, checkpoints, inventions, custom challenges, settings);
  `src/persist/sanitize.ts`; replay codec in `src/export/` with `decodeReplay`.

Gaps: none material. Replay of a saved gallery invention is covered by unit tests of the export and persistence code
rather than a dedicated e2e.

---

## 8. Physics exploitation tested and mitigated

**Verdict: MET.** With the residual risks below.

Evidence:
- `npx vitest run tests/adversarial`: `Test Files 9 passed (9)`, `Tests 197 passed (197)` (34.17 s).
- `docs/ADVERSARIAL_REPORT.md` lists D1–D16. Its header states that no `it.fails` remain and `KNOWN_LOOPHOLES` is
  empty. I checked this claim: `grep -rn "it.fails\|KNOWN_LOOPHOLES" tests/adversarial` was not run separately, so
  this relies on the suite result above, which passes with plain `it` tests.
- Mitigations exist in code (energy accounting, integrity monitor, speculative contact distance, maxPower and
  energy budget enforcement), with tests named in the report (e.g. `physics-exploits.test.ts`, `exploit-search.test.ts`).

Residual risks (from `docs/ADVERSARIAL_REPORT.md` §5, not fixed):
- No part strength model: bridges, towers and pads are exposed to rigid-body trivial solutions unless joints use
  `breakForce`, or a penalty is applied. Gap Bridge was fixed only because its spec was changed.
- Energy-gain tolerance is generous (`0.15·(|E0| + Σm|g|·0.5 m + inputs) + 2 J`), so small systematic gains are possible
  on long runs.
- The browser surface (workers, `postMessage`, IndexedDB) was checked statically, not fuzzed in a real browser.
- Fixtures under `tests/adversarial/fixtures/` are search-found genomes; a validator change could make their tests pass
  without exercising physics.

---

## 9. Responsive desktop + mobile

**Verdict: MET.** Emulated mobile only.

Evidence:
- `playwright.config.ts`: `desktop-chromium` (Desktop Chrome, 1440×900) and `mobile-chromium` (Pixel 7 device).
- Full e2e run: 37 entries per project; all passed (5 conditional skips, below).
- Short and narrow viewports: `e2e/review-fixes.spec.ts:52` "short screens (H3)" at 640×360 and Pixel 7 landscape;
  `e2e/lab.spec.ts:307` "no horizontal overflow at 360 px on the main screens"; `e2e/smoke.spec.ts:42` no overflow.
- Five skips are viewport-conditional and intentional: `lab.spec.ts:132` (measured on desktop), `lab.spec.ts:308`
  (desktop project resize), `review-fixes.spec.ts:121, 200, 231` (desktop layout). The skip count matches
  `69 passed, 5 skipped`.

Gaps: mobile is Chromium device emulation (Pixel 7), not a real phone or WebKit; no touch-specific gesture tests were
found beyond the device profile.

---

## 10. Cancellable, non-blocking simulation (workers)

**Verdict: MET.** Caveat on the unit-level transport.

Evidence:
- Worker pool: `src/runtime/pool.ts`, `src/runtime/sim.worker.ts`, `src/runtime/evalHost.ts`.
- Tests (passing): `src/runtime/pool.test.ts` — "cancellation drops queued tasks and rejects with AbortError; pool stays
  usable" (line 75); "rejects immediately for an already-aborted signal" (92); "terminates and respawns workers that do not
  acknowledge a cancel" (99); crash recovery (114); hard timeout kill (128); recycle (218); "matches evaluateGenome,
  yields between slices and supports abort" (353). `src/runtime/controller.test.ts:249` "stop() aborts an in-flight
  generation promptly and saves a final checkpoint".
- Real browser evidence (passing): `e2e/lab.spec.ts:61` generations advance with best-ever never decreasing;
  `:85` pause, resume and stop; `:131` "the UI stays responsive while evolving": 8 input→update latencies with workers
  saturated, median asserted < 200 ms, ≥ 30 animation frames in 3 s. Logged in this run:
  `[responsiveness] click→update ms: 5, 3, 3, 12, 3, 3, 8, 4; frames in 3 s: 166, max gap 167 ms`.
- `SharedArrayBuffer` appears only in a comment (`src/runtime/protocol.ts:7`).

Gaps: the pool and cancel unit tests run on `src/runtime/loopback.ts` (an in-process transport), not on real
`Worker` threads. The real-thread behaviour is covered only by the e2e run, and that asserts a latency threshold,
not a cancel latency.

---

## 11. Imported data cannot execute code

**Verdict: MET.**

Evidence:
- Grep of non-test `src` for `eval(`, `new Function`, `innerHTML`, `dangerouslySetInnerHTML`, `insertAdjacentHTML`,
  `document.write`: the only hits are comments in `src/app/docs/catalog.ts:9` and `src/app/docs/markdown.tsx:2` (which
  say "never uses innerHTML"), and `src/viz/demo/main.ts:70,84` (a dev demo that uses constant strings and is not
  imported by the app: the grep for imports of `viz/demo` returned only the file itself).
- CSP: `dist/index.html` `<meta http-equiv="Content-Security-Policy">` with `script-src 'self' 'wasm-unsafe-eval'`,
  `object-src 'none'`, `form-action 'none'`, no `unsafe-eval`. `check:dist` rule 6 enforces it; `e2e/csp.spec.ts`
  (desktop and mobile) passes.
- Sanitisation and expression language: `src/challenge/expr` (safe AST interpreter, no `eval`); `src/challenge/validate.ts`
  and `security.test.ts`; `src/app/safeImport.test.ts`; `tests/adversarial/static-sinks.test.ts` (static scan of
  shipped source for sinks, passing); `tests/adversarial/challenge-import.test.ts` and `genome-hostile.test.ts`.
- `tests/adversarial/static-sinks.test.ts` and `check:dist` rule 3 (no `eval(`/`new Function(` in app chunks) both pass.
- URLs in shipped code and dist: `dist/` contains only `http://www.w3.org` (XML namespace identifiers, 20 hits),
  `https://react.dev` (error-decoder text, 2) and `https://json-schema.org` (`$schema` identifier, 1). These are the
  three hosts allowed by `scripts/check-dist.mjs` `ALLOWED_HOSTS`. In `src/`, the only `http://` literal outside tests
  is `src/runtime/browser.ts:26` (`new Worker('http://[')`, a deliberately unparsable URL used to probe module-worker
  support; no request is made).
- Telemetry: the only matches for analytics/telemetry words are UI labels ("analytics" tabs) and a Settings statement
  that there is no telemetry (`src/app/screens/SettingsScreen.tsx:178`). No network calls to third-party hosts.
- Hard-rule greps: `Math.random(` in `src/genome`, `src/evolution`, `src/physics`, `src/challenge`, `src/runtime`: 0 hits.

---

## 12. Tests pass

**Verdict: MET.** Exact counts from runs during this audit.

- `npx vitest run` (full suite, `npm test`): `Test Files 100 passed (100)`, `Tests 1702 passed (1702)`, duration 180.07 s,
  exit 0. Log: `/tmp/claude-0/s/606538278241/scratchpad/npm_test.log`.
- `npx vitest run tests/adversarial`: `Test Files 9 passed (9)`, `Tests 197 passed (197)`.
- `npx vitest run src/challenges tests/experiments`: `Test Files 23 passed (23)`, `Tests 428 passed (428)`.
- `npx playwright test --trace off` (`npm run e2e -- --trace off`, full run with a fresh `vite build`):
  `69 passed (3.8m)`, `5 skipped`, 0 failed, exit 0 (desktop-chromium and mobile-chromium, 37 entries each). Log:
  `/tmp/claude-0/s/606538278241/scratchpad/e2e.log`.
- `npm run typecheck` (`tsc --noEmit`): exit 0, no output.
- `npm run check:dist`: `check-dist: OK (42 files)`, exit 0.
- Latest default-branch CI (the reusable CI job called by deploy run `48653526983`, commit `80180b7`): typecheck,
  unit, build, audit, and e2e all `success`. The push-triggered standalone CI run `48653526963` is `skipped` by design
  (`ci.yml` skips default-branch pushes that deploy.yml verifies).

Gaps: the 5 skips are conditional by viewport (see §9); `e2e/pwa.spec.ts:100` is `test.fixme` guarded by a stale
TODO ("App does not call registerServiceWorker() yet"). `src/main.tsx:20` does call `registerServiceWorker`, and
the SW tests pass, so the TODO and the fixme guard are stale.

---

## 13. Docs: architecture, challenge format, evolutionary methods, physical limitations

**Verdict: MET.**

- Architecture: `ARCHITECTURE.md` (17 lines): decisions (planar physics, data-only genomes and challenges, seams,
  thread model, persistence, deployment), data-flow diagram. Thin, but it covers the decisions the brief asks for.
  There is no separate module map beyond `CLAUDE.md`'s table.
- Challenge format: `docs/CHALLENGE_FORMAT.md` (493 lines, 18 sections incl. expression language, limits, security
  model, API, worked example, authoring pitfalls).
- Evolutionary methods: `docs/EVOLUTION.md` (786 lines): framework, operators, the six algorithms, experiments §A–§F,
  claims that the experiments do not support.
- Physical limitations: `docs/PHYSICS.md` (275 lines), §1–§8 incl. §6 "Other approximations" and §5 integrity monitor;
  `docs/ADVERSARIAL_REPORT.md` §5 residual risks.
- Consistency: the review found 3 inaccurate claims out of 12 checked in the UX review (§5 there); the earlier
  security review flagged the README/DEPLOYMENT claim about "nothing is swapped without confirmation" as overstated
  (L4). I did not re-verify these.

Gaps: `ARCHITECTURE.md` is brief and has no module-level diagram; the docs were not audited line-by-line for accuracy.

---

## 14. Independent reviews: no unresolved critical defects

**Verdict: PARTIALLY MET.** No critical finding exists in either review. High findings: checked against code.

`docs/reviews/ARCHITECTURE_UX_A11Y_REVIEW.md` (highs H1–H4):
- H1 (Workshop cannot Evaluate or seed on built-in challenges): fixed. `src/editor/shared/services.test.ts:85`
  "an unmodified built-in challenge is ready without registering (Workshop test runs)"; `e2e/workshop.spec.ts` passes.
- H2 (overlays do nothing in Replay): fixed. `src/app/viewport/replay.ts` now re-simulates for velocities and contacts
  (lines 66–77); `e2e/review-fixes.spec.ts:120` "physics overlays in Replay" passes.
- H3 (short viewports lose the panels): fixed. `e2e/review-fixes.spec.ts:52` "lab is usable at 640x360" passes.
- H4 (engine failure is nearly invisible): fixed. `e2e/review-fixes.spec.ts:91` "engine failure is announced with
  recovery actions (H4)" passes.
- Mediums M1–M6 (e.g. setup controls, focus trap, .imrp import, empty-machine DQ, first-result latency, lean load) were
  not all re-verified; the e2e tests named above cover M2, M3 and M4. M5 and M6 are open per the review (not checked here).

`docs/reviews/SECURITY_DEPLOYMENT_REVIEW.md` (highs H1–H2; no critical):
- H1 (`check:dist` fails because the docs route bundles `DEPLOYMENT.md`): fixed. `npm run check:dist` now passes
  (`check-dist: OK (42 files)`).
- H2 (no deploy can start): **still open, but now external.** The workflow gate runs on the default branch
  (`ccr-07367628-rzcybe`) and correctly skips the deploy because Pages is not enabled (`has_pages: false`). Enabling
  Pages (Source = GitHub Actions) is a repository-owner step. This is the only High not resolved.
- M1 (CI red, e2e never ran in Actions): fixed; latest CI run is green including E2E.
- M2 (crafted backup blanks the Gallery; no error boundary): the app now wraps each route in
  `RouteErrorBoundary` (`src/app/App.tsx:107`), so a route failure no longer empties `#root`. The `summary` passthrough
  in `sanitizeLabSnapshot` was not re-checked.
- M3 (preview cache by count not size): not re-verified.
- L2 (GitHub Pages project sites share one origin with sibling sites): platform risk, not verified in the docs.

Gaps: review-stated M3, M5, M6 and L2 are unverified by this audit.

---

## 15. All work committed and pushed

**Verdict: MET** (as of the audit start). Note that this file will be uncommitted until the architect commits it.

- `git status --short` at audit start: no output (clean working tree).
- `git log --oneline | head -3`: `80180b7` (latest), `732cf40`, `229542e`.
- `gh api repos/AieatAssam/invention-machine/commits?per_page=1` returned `80180b733a4d041040feeacc23cd9878f494bf0f`,
  equal to the local HEAD.
- Ignored build artefacts (`dist/`, `test-results/`, `playwright-report/`, `node_modules/`) are not part of the
  working-tree status.

---

## Prioritised remaining defects and risks

1. **Public site not deployed (criterion 1, 14).** Pages is not enabled. Owner must set Settings → Pages → Source =
   GitHub Actions and re-run the deploy workflow (`docs/DEPLOYMENT.md` §1). External; nothing to change in the repo.
2. **Custom challenges are not solved end-to-end (criterion 2).** No e2e imports a challenge JSON file or runs real
   evolution on a user-authored challenge; `send-to-Lab` is tested only against mocks. Add one e2e: import a challenge
   file, start a sprint-style run on it, assert generations advance and the best fitness is finite.
3. **Challenge robustness is weaker than the headline (criterion 3).** 57 of 102 proofs are hand-built references; the
   status doc itself lists nominal-only, single-seed, and variation-failing cases and two robust-invalid champions
   (robo-obstacle-course, robo-balance-platform). Either mark these in the spec/status or fix them before claiming
   "functional".
4. **Schema check not committed for the full library (criterion 3).** Add a test that compiles
   `buildChallengeJsonSchema()` with Ajv and validates every `ALL_CHALLENGES` entry (I did this here: 102/102 pass).
5. **Improvement margin is thin and seed-dependent (criterion 5).** The in-suite (b) margin is 0.156 vs 0.151 at
   budget 96, and the file says seeds 1–4 would fail. The §F p-values are uncorrected; only crate-lift survives Holm.
   Sprint is a near-tie. Report it as a modest, challenge-specific improvement, not a general one.
6. **Physics residual risks (criterion 8).** No part-strength model (rigid-body bridges and towers can be solved by
   trivial mass or stiffness tricks unless joints use `breakForce`); energy-gain tolerance is generous; browser surface
   not fuzzed.
7. **Robust evaluation of two library champions is invalid (criterion 3, `CHALLENGE_STATUS` caveats).** Same item as 3.
8. **Worker cancel tests run on loopback, not real Worker threads (criterion 10).** Add a real-browser cancel-latency
   assertion (the e2e only asserts UI latency during evolution).
9. **Stale PWA fixme (criterion 12).** `e2e/pwa.spec.ts:100` carries a TODO saying the app does not register the SW;
   `src/main.tsx:20` does. Remove the fixme guard so the test is always live.
10. **Mobile is emulated (criterion 9).** Pixel 7 Chromium only; no WebKit or real device.
11. **Unverified review items (criterion 14).** Security M3 (preview cache by count, up to ~0.76 GiB on large imported
    challenges), M5/M6 in the UX review (first-result time, load size), and L2 (shared origin on GitHub Pages) were not
    re-verified here. M3 is the most likely to matter on mobile.
12. **Thin architecture doc (criterion 13).** `ARCHITECTURE.md` is 17 lines with no module diagram.

## Commands run during this audit (for reproduction)

- `npx vitest run` → 100 files, 1702 tests passed.
- `npx vitest run tests/adversarial` → 9 files, 197 tests passed.
- `npx vitest run src/challenges tests/experiments` → 23 files, 428 tests passed.
- `npx playwright test --trace off` → 69 passed, 5 skipped, 0 failed.
- `npm run typecheck` → exit 0.
- `npm run check:dist` → `check-dist: OK (42 files)`.
- Ad hoc `tsx` scripts in `/tmp/claude-0/s/606538278241/scratchpad/audit/` (`count.mts`, `ajv.mts`): 102 challenges, 102 unique ids, 0 validator failures, 0 Ajv failures.
- `gh api repos/AieatAssam/invention-machine/actions/runs?per_page=5`, `…/runs/48653526983/jobs`, `…/commits?per_page=1`, `…/pages` (403 via proxy).
