# Architecture, UX & Accessibility review

Independent review, 2026-12-10. The reviewer did not write the code and changed no product code.

**Method.** Production builds from the working tree: build A at 09:39 UTC, and build B at about 10:30 UTC to re-check findings while other agents edited the tree. Each build was served under `/invention-machine/` with `scripts/serve-subpath.mjs` and driven with Playwright Chromium. Headless Chromium uses SwiftShader, so Auto picks Canvas2D; the 3D view was tested with `?renderer=high`. Viewports: 1440×900, Pixel 7 (portrait and landscape), 360×740, 720×450 and 640×360 (200 % zoom). The reviewer took about 150 screenshots and looked at them.

**Screenshots.** The scratch folder is `/tmp/claude-0/s/606538278241/scratchpad/review-ux/` and the screenshots are in its `shots/` subfolder. It is not committed and may be cleaned.

**Limits.**
- The VM had 4 cores and other agents ran tests during the review (load average up to 10). All timings are pessimistic and are only good for comparing against each other.
- The unit, adversarial and e2e suites were not run, because of that load and because CLAUDE.md asks reviewers not to. `npx tsc --noEmit -p .` was run once and is clean.

---

## 1. Verdict per SPEC acceptance criterion

| # | Criterion | Verdict | Evidence |
|---|---|---|---|
| 1 | Static GitHub Pages build (relative paths), Actions test+build+deploy | **Met (build)**; Actions run not verified | The build works under a sub-path. Every asset is relative, there are no foreign requests and hash routing works. The `.github/` workflows are present but CI was not observed running. BACKLOG says Pages still needs `main`. |
| 2 | Create / import / edit / export / solve custom challenges | **Met** (one defect) | The reviewer cloned Stair Climber, added terrain, saw the World and Scoring panels, and checked the JSON editor. It reports a syntax error with line and column, and reports schema errors such as `unknown property "limits"`. A `__proto__` payload did not pollute the prototype. Save worked. A share link (3.2 kB) opened behind a validation dialog. "Solve in Lab" reached gen 1 on the custom id. Defect: in the Test panel, "Empty machine → Evaluate" returns **DQ** (M4). Screenshots: `shots/e02-terrain.png`, `shots/e06-json-semantic.png`, `shots/e10-share-open.png`, `shots/e12-custom-run.png`. |
| 3 | ≥100 distinct, validated, functional challenges in 10 categories | **Partially met** | There are 102 challenges in 10 categories and filter and search work. 11 challenges from every category ran for 3 or more generations with no errors and with moving scenes. But several score flat early (Hopper Feeder: every candidate 0.000; Gap Bridge: every candidate −0.223). PROGRESS already lists solvability as OPEN (M14). |
| 4 | Genuine topology evolution | **Met** (from docs, spot-checked) | The lineage view shows structural steps, e.g. "MUTATE tuned a motor, added sensing + control (structural)" (`shots/d17-analytics-Lineage.png`). docs/EVOLUTION.md reports 22/24 champions with new topologies. |
| 5 | Reproducible improvement over random search | **Partially met** | The documented experiment and `tests/experiments/improvement.test.ts` claim it. In the in-app Compare tool (Sprint, 2 seeds × 5 generations × population 8), random search had median 0.658, GA 0.394 and novelty 0.228 (`shots/cmp03-done.png`). At the small budgets a user is likely to try, the UI shows the opposite of the claim. |
| 6 | Multiple strategies operational and experimentally compared | **Met** (UI defects) | GA, ES, Novelty, MAP-Elites (with elite map), NSGA-II (with trade-off front) and Random all ran 3 or more generations with no errors (`shots/a-*.png`). Compare works. Some Setup controls do nothing (M1). |
| 7 | Inspect, modify, save, replay inventions | **Partially met** | Inspector, workshop editing, gallery and in-app replay with scrub, step, slow-motion and pause all work. Replay *files* cannot be reopened (M3). Force, velocity and contact overlays do nothing in the default Replay mode (H2). In build A the Workshop could not test or seed on built-in challenges (H1, fixed in build B). |
| 8 | Physics exploitation tested and mitigated | **Met** (per suite; not re-run) | All `it.fails` in `tests/adversarial` have been flipped to `it`, so the defects are reported fixed. The report document is stale (L2). |
| 9 | Responsive desktop + mobile | **Partially met** | Pixel 7 portrait and 360 px have no horizontal overflow and tap targets are at least 24 px. At 640×360 (200 % zoom on 1280×720, or a landscape phone) the panels cannot be reached. Pixel 7 landscape has a broken header (H3). |
| 10 | Cancellable, non-blocking simulation (workers) | **Met** | Pause, Resume, Stop and Reset respond immediately. While evolving, clicking an overlay toggle updated the UI in 7–42 ms. The worker count stayed at 3 over 4 start/stop cycles. Main-thread long tasks grow as the run gets longer (M12). |
| 11 | Imported data cannot execute code | **Met** (in UX probes) | A hostile genome file (`<img onerror>` id, `__proto__`) was rejected with "Import failed: Unsupported genome file version". A tampered share link was refused. There was no prototype pollution. The security review covers the rest. |
| 12 | Unit, integration, property, browser tests pass | **Not verified** | Typecheck is clean. One test can silently skip (L13). |
| 13 | Docs: architecture, challenge format, methods, physical limits | **Met, with inaccuracies** | See §5 (3 inaccurate claims out of 12 checked). |
| 14 | Independent reviews: no unresolved critical defects | **No critical found**; 4 high | H1 was high and was fixed during the review. H2–H4 are still open. |
| 15 | All work committed and pushed | N/A | The reviewer did not use git. |

---

## 2. Findings (sorted by severity)

| ID | Sev | Finding | Evidence | Suggested fix |
|---|---|---|---|---|
| **H1** | High (**fixed in tree at ~10:19, needs commit + CI gate**) | In build A, the Workshop could not **Evaluate**, **Watch live** or **Seed new evolution** on any built-in challenge. It showed the toast "“sprint” is the id of a built-in challenge…". `ensureChallenge` always called the real `registerChallenge`, and `registerChallenge` throws for every built-in id (`src/app/services/realServices.ts:600`, `src/editor/shared/services.ts:33-38`). That blocks "seed evolution from a hand-built invention" and "edit evolved and continue". `e2e/workshop.spec.ts` covers this flow, so that e2e did not gate the build. | Build A: `shots/w06-seeded.png`. Build B: Evaluate returns 0.662 and Seed reaches gen 1 in 46 s (`shots/v2-w04-test.png`, `shots/v2-w07-seeded-gen1.png`). | Keep the new unit test in `src/editor/shared/services.test.ts`. Make the Playwright suite a required CI check. |
| **H2** | High | **Forces, Velocity and Contacts overlays do nothing in Replay mode**, which is the default. The toggles still look pressed. Replay frames carry empty `velocities` and `contacts` (`src/app/viewport/replay.ts:5,12,14`). Pixel diffs at t = 6 s showed no change for Forces, Velocity or Contacts in Replay, and a change for all three in Live. Live mode restarts whenever a new best is featured: while evolving, the live clock reset 8 times in 12 s and showed `t −1.00 s` pre-roll (M10). So the promised force and velocity view of a full trial is effectively not there. | `shots/o-all.png` (Replay, all overlays on: no arrows); `shots/o-live-Velocity.png`. | Record subsampled velocities and contact impulses into replays (`Frame` already has the fields). Or, when such an overlay is enabled, re-simulate the featured candidate in the live worker from t = 0 at the replay's seed. At the very least, disable these toggles in Replay with a "Live only" hint. |
| **H3** | High (a11y and responsive) | **Short viewports lose the panels.** At 640×360 (1280×720 at 200 % zoom, WCAG 1.4.10, or a landscape phone) the mobile tab bar sits at y = 383–438, below the 360 px fold. `.lab__mobile` has `clientHeight` 0, so Candidate, Inspector, Setup and Population cannot be reached. At 720×450 only a 20 px sliver remains. In Pixel 7 landscape (863×360) the desktop layout is used: the challenge `<select>` shrinks to just its arrow and the "0/28" progress text is hidden under the Runs button. | `shots/z-640x360-running.png`, `shots/z-720x450-running.png`, `shots/land-pixel7-landscape-scrolled.png`. Measured: tablist top 383 with innerHeight 360. | Give the viewport a max height of about 45 vh on short screens and keep the tab bar fixed. Or let the page scroll when `innerHeight < ~520`. Add a landscape header that drops the throughput readout. Add the 640×360 case to the `no horizontal overflow` e2e and assert the tab bar is visible. |
| **H4** | High | **Engine failure is nearly invisible.** With crashing eval workers, or with the Rapier chunk blocked, the status shows only a red "Error" word. The reason ("Evaluation workers keep crashing: Uncaught Error: boom") exists only as a `title` tooltip (`src/app/lab/LabBar.tsx:56`), which touch and screen-reader users never get. The viewport keeps saying "Waiting for the first generation — Evaluating the initial population…". The rail still shows a green "engine" dot. Nothing is logged at error level. | `shots/err-worker-throws-1.png` (build B). | Show a visible error banner with the message and actions: Retry, Use fewer workers (Battery), Reload. Announce it with `role="alert"`. Turn the rail dot red. Swap the "Waiting…" overlay for an error state. Log with `console.error`. |
| M1 | Medium | **Setup controls that do nothing.** "Novelty weight 50 %" is shown for GA (`ExperimentControls.tsx:89`), but only the novelty algorithm reads it (`engine.ts:927`; `config.ts:38`, algorithms `['novelty']`). Crossover rate, Elites kept and Tournament size are shown for Random search, MAP-Elites and ES even where unused. `CONFIG_FIELDS[].algorithms` already holds the right metadata but the UI ignores it. | `shots/a-Randomsearch-setup.png`, `shots/a-MAPElites-Elite map.png`. | Show each field only for the algorithms listed in `CONFIG_FIELDS[].algorithms`. Label ES elitism as "Parents μ". |
| M2 | Medium (a11y) | The **Runs drawer** (`role=dialog aria-modal=true`, `RunsDrawer.tsx:79`) **does not trap focus**: after 5 Tabs, focus is on the page behind the backdrop. Escape and focus return do work. | kb.cjs output: `[true×5, false×10]`. | Add a focus trap or make the background `inert`. Check the other dialogs too (share-link and reset). |
| M3 | Medium | **Replay recordings (.imrp) are export-only.** The Lab and the Gallery both export them, but nothing in the app can open one: `decodeReplay` is not used outside `src/export`, and every file input accepts only `.json` or `.imsn`. | grep; `dl/lab-sprint-g1-d.imrp` (83 kB). | Add "Open replay…" to the Runs drawer and the Gallery, playing it in the viewport with its challenge. |
| M4 | Medium | In the editor Test panel, **"Empty machine → Evaluate" shows "DQ · Disqualified: genome has no parts"**. The panel promises the "do nothing" score as a normalisation baseline. | `shots/e08-test-result.png`. | Evaluate an empty genome with an explicit `allowEmpty` option in the editor path, or change the copy. |
| M5 | Medium | **Slow time to the first result with defaults** (population 32 × robust ×4 = 128 simulations, Balanced = 2 workers). First generation reported at 10.2 s, gen 1 at 16.7 s, average gen time 10.7 s. A workshop-seeded run took 46 s to reach gen 1. Meanwhile the viewport shows only "Waiting for the first generation". | tti.cjs and j10 logs. | Feature the best finished candidate while gen 0 is still running. Or run gen 0 nominal-only, then switch to robust. Or default to Max on hosts with at least 8 threads. |
| M6 | Medium (performance) | **The initial load is not lean.** The entry chunk `index-*.js` is 1.44 MB (421 kB gzip) and includes **three.js**, even though Auto renders Canvas2D on software GL. Rapier-compat with **base64-inlined WASM ships twice**: a 3.47 MB main-thread chunk and a 3.67 MB worker chunk (≈1.3 MB gzip each). The service worker precaches 9.9 MB on first visit, which is heavy on mobile data. | `build.log`; grep for `WebGLRenderer`/`AGFzbQ` in the chunks. | `import()` `LabViewport` and three only when 3D is chosen. Use non-compat `@dimforge/rapier2d` with a separate `.wasm` (streaming compile, one cached file for main and worker). Precache lazily after first idle. |
| M7 | Medium (architecture) | **app ↔ editor module cycle, and barrel bypasses.** The editor deep-imports app internals: `app/state/labStore`, `labActions`, `persistence`, `services/LabServices`, `components/Icon`, `components/controls` and `screens/ExternalModule` (9 production imports, mainly in `src/editor/shared/services.ts` and `ui.tsx`). `physics/shapes.ts` and `physics/control.ts` import `core/types/*` directly. `src/challenges/library/locomotion/categoryTest.ts` is a test helper without a `.test` name, in a module meant to be data-only, and it imports `runtime/deps.real`. All other module edges go through barrels, and UI code reaches the engine only via `realServices.ts`. | `arch/imports-prod.mjs` output (production edges, cycle `app <-> editor`). | Move the UI kit and the `LabServices` interface into a neutral module (e.g. `src/ui`, `src/core/services`) with a barrel, and give the editor an injected services port. Rename the helper to `*.testkit.ts` and move it under `tests/`. |
| M8 | Medium (a11y) | **Reduced motion is only partly honoured.** With OS `prefers-reduced-motion` and Motion = System, CSS transitions are removed and tiles stop. The featured viewport still auto-plays, because `FeaturedViewport.tsx:54` has `useState(true)` and ignores `reduced`. The Settings copy says "The viewport only plays when you press play". | zoom.cjs: viewport frames differ after 1.2 s, time advancing to 9.13 s. | Use `useState(!reduced)`. |
| M9 | Medium (a11y) | **Keyboard travel is long, and dividers have no focus ring.** Each population tile has 2 tab stops (64 for 32 candidates) between the viewport controls and the side panel. The `role=separator` panel resizers are focusable but `focusVisible=false` (no outline or box-shadow). | kb.cjs tab-order dump (stops 25–59). | Use one tab stop for the grid with arrow-key roving tabindex, and Enter to feature, P to pin. Add `:focus-visible` styling to separators. Add a skip link "Skip to candidate panel". |
| M10 | Medium | **Live mode restarts constantly while following best.** Samples over 12 s were 0.27, 0.13, −0.37, −0.65, −0.63, 0.95, 2.37, −0.42 s, so a full 20 s trial is never seen. The negative pre-roll time is shown without explanation. | j3 log; `shots/d21-live-running.png`. | Finish the current trial before switching, or show a "new best — restarted" chip. Label the pre-roll as "settling". |
| M11 | Medium | **Process RSS grows and is not released.** The main JS heap is bounded: 8 → 22.6 MB over 60 generations, about 150 kB per generation until `MAX_GENOME_CACHE = 2000`; DOM nodes (~3150) and listeners are flat. But total Chromium RSS went 583 → 1754 MB, with a +730 MB step between gen 20 and 30, and stayed at 1.6 GB after Stop and Reset. The likely cause is worker WASM linear memory, which never shrinks, or retained replay buffers. | mem.cjs log. | Report per-worker `memory.buffer.byteLength`. Recycle workers on Reset, or after N evaluations when the heap exceeds a threshold. |
| M12 | Medium (performance) | **Main-thread long-task time grows with run length.** Per 10-generation window it went 106 ms (gens 10–20) → 1.27 s → 1.88 s → 1.94 s → 2.07 s (gens 50–60), with a maximum task of 229 ms. Suspects: charts, lineage and statistics rebuilt from the full history each generation, and `history.slice()` per report (`labStore.ts:188`). | mem.cjs long-task log. | Update charts incrementally, debounce the lineage layout to idle time, and skip rendering hidden tabs. |
| M13 | Medium (content) | **Several challenges are hard to read.** Hopper Feeder: all 16 candidates 0.000 for 4 generations (no gradient). Gap Bridge: all −0.223; the follow camera frames a pit wall and tumbling parts, and readouts such as "Peak joint force 1.00 M N" and "Block height −5.75 m" are hard to interpret. Sprint marks nearly every candidate "Solved" at fitness 0.43, because the success threshold is far below the objective range, so the badge means little. | `shots/c-hopper-feeder-1-gen3.png`, `shots/c-gap-bridge-1-gen3.png`, `shots/d05-gen3.png`. | Add shaping objectives. Default the camera to Fit for static and civil challenges. Raise the Sprint success threshold, or call it "Passes minimum". |
| L1 | Low (docs) | The in-app docs say "a genetic algorithm with a population of 48" (`DocsScreen.tsx:95`). The default is 32 (`core/types/evolution.ts:169`, EVOLUTION.md:151). | — | Fix the copy, ideally rendered from `DEFAULT_EVOLUTION_CONFIG`. |
| L2 | Low (docs) | `docs/ADVERSARIAL_REPORT.md` says every defect is an `it.fails` that "fails today", but no `it.fails` remain (D1–D15 tests are now plain `it`). | grep. | Add a status column (fixed in / test). |
| L3 | Low | The editor side-panel tab strip overflows at 1440 px: "Inspect" is clipped to "ect" and "Save & share" is off-screen, with no scroll hint. | `shots/e06-json-semantic.png`. | Wrap to two rows, or add overflow chevrons. |
| L4 | Low | The "Ready to work offline." toast covers the primary "Start evolving" CTA on Pixel 7, and covers library cards on desktop. | `shots/pixel-01-open.png`, `shots/ch01-library.png`. | Place toasts above the bottom tab bar and away from CTAs, or show them once in the rail. |
| L5 | Low | On phones, the checkpoint label ("Checkpoint (10 m) · 8.4 m away") is drawn on top of the machine in Follow mode. | `shots/pixel-03-running.png`, `shots/n360-03-running.png`. | Pin the label to the viewport edge, or draw it smaller and offset. |
| L6 | Low | The header readout wraps to 3–4 lines at 1440 px when values widen ("891 / ms / gen / time"). | `shots/a-Randomsearch-Lineage.png`. | Use `white-space: nowrap` and a fixed min-width per stat. |
| L7 | Low | The score breakdown footer "▏population median … 0.538 = 0.538" puts the tick legend next to the sum. | `shots/d07b-full.png`. | Split into two lines: "Total 0.538" and a legend. |
| L8 | Low | ES shows population 20 when 16 is set (μ + λ), with progress "1/16" and no explanation. | `shots/a-Evolutionstrategy-Statistics.png`. | Show "16 offspring + 4 parents". |
| L9 | Low | Playback speed tops out at 1.0× (`FeaturedViewport.tsx:197`), so there is slow motion but no fast-forward. | — | Allow 2× and 4×. |
| L10 | Low | With an explicit 3D renderer (Settings or `?renderer=high`) and no WebGL, the viewport is blank and the error appears only in the console. | `shots/err-no-webgl-1.png`. | Fall back to Canvas2D even when the preference is pinned, and show a notice. |
| L11 | Low (a11y) | Contrast passes AA almost everywhere: an automated scan of all screens found 1 failing node (3.62:1, 12 px `.num.faint`). But 11 px text is widespread: 37 of 110 text nodes on the Lab, 315 of 655 on Challenges. | a11y.cjs. | Use at least 12 px body text, and raise `--ink-3` slightly for `.faint` numbers. |
| L12 | Low | Gallery "Import genome JSON…" gives no busy feedback for about 2 s while it checks compatibility with 102 challenges and evaluates. | j13 log. | Disable the button and show a spinner. |
| L13 | Low (tests) | `src/runtime/integration.test.ts:100` uses `describe.skipIf(!real)`. If the real deps fail to import, the real-stack integration test is skipped with only a `console.info`. | Code. | Fail unless an env opt-out is set. |
| L14 | Low (determinism) | Evaluations have a 60 s wall-clock budget (`pool.ts:111,220`), so heavy designs can be DQ'd as "timeout" on slow devices but not on fast ones. JS-side `Math.sin`/`cos` may differ across browser engines. `Math.random` and `Date.now` appear only in mock, bench and test code. | grep. | Document "same seed ⇒ same run in the same browser engine". Consider a step-count budget instead of wall-clock for scoring. |
| L15 | Low (architecture) | Geometry is implemented 3–4 times: `genome/geometry.ts`, `export/geometry.ts`, `viz/sceneFromGenome.ts` (`partArea`), and `physics/shapes.ts`. They agree today. Over 240 random genomes and 1184 parts on 6 challenges, the worst relative differences were: area genome vs export 4e-16; vs physics 3e-5 (cam); vs viz 3.7e-3 (cam polygonisation); genome mass vs simulated machine mass 2e-5; outline polygon area vs analytic area 0.8 %. The risk is future divergence. | `arch/geom.ts`. | Have `export` and `viz` import `partArea`, `partMass` and `partOutline` from the `@/genome` barrel. Add a property test that keeps the four in agreement. |
| L16 | Low | The challenge `<select>` lists 102 options without `<optgroup>`s by category. | Snapshot. | Group by category. |
| L17 | Low (docs) | README "Browser support" says WebGL2 is required, but the app runs fully on Canvas2D without WebGL. | — | Correct the wording. |

**Fixed during the review** (seen in build A, gone in build B): H1, and the broken `THIRD_PARTY_LICENSES.txt` link on the Docs page (404 → 200).

---

## 3. Measurements

| Metric | Value (shared 4-core VM, SwiftShader) |
|---|---|
| FCP / Start button interactive | 388 ms / 733 ms. With 4× main-thread CPU throttle: 868 ms / 1652 ms, boot long tasks 743 ms total, max 182 ms |
| First generation reported (defaults: population 32, robust ×4, Balanced = 2 eval workers + 1 live) | 10.2 s; gen 1 at 16.7 s; 3.6 evals/s; ~15k sim steps/s |
| Same with population 16, robust off | gen 1 in 4.2–8.8 s |
| Input latency (overlay toggle, click → `aria-pressed`) while evolving | 42, 10, 7, 13, 38, 7 ms |
| Main-thread long tasks, first 45 s of a default run (2D) | 69 tasks, 5.0 s total, max 185 ms |
| Same, 3D high under SwiftShader | 88 tasks, 12.4 s total, max 560 ms, ~7 fps (which is why Auto picks 2D) |
| 60-generation run | JS heap 8 → 22.6 MB (bounded); DOM ~3150 nodes (flat); 3 workers throughout; Chromium RSS 583 → 1754 MB |
| Downloads produced (all non-empty) | Lab: `.imsn` 17 kB, history CSV 0.8 kB, population CSV 10 kB, `.imrp` 84 kB, animated `.glb` 156 kB. Gallery: genome JSON 6 kB, A3 SVG 23 kB (`shots/g06-svg-export.png`: dimensions, legend, title block, "NOT a validated design" caveat), GLB 57 kB (valid glTF v2 header), STL zip 44 kB (7 part STLs, assembly, README with fabrication caveats), `.imrp`, scores CSV |
| Import round trips | `.imsn` → Runs "(imported)" ✓; settings backup (94 kB) → "Imported 1 inventions, 1 experiments, 1 challenges" ✓; genome JSON → evaluated and saved in about 2 s ✓; hostile genome rejected ✓ |

---

## 4. What is genuinely good

- **A real scientific-instrument look, not a generic dashboard.** It has drawing-sheet title blocks, rulers, engineering-style SVG sheets, monospaced numeric readouts, consistent semantic colours, and charts with direct labels and IQR bands.
- **"Why it succeeds or fails" is first-class.** There is a weighted score breakdown with per-objective bars against the population median, a "Limiting factor" callout, a nominal vs robust vs worst-case table, mass-limit and passivity notes, and an energy and work panel. This is the product's strongest feature.
- **Breadth that works end to end.** Six algorithms, MAP-Elites elite map, NSGA-II front, lineage timeline and family tree, branching runs with checkpoints, resume-after-reload banner, multi-seed Compare, visual editor with template-based scoring and live JSON validation, share links behind a preview dialog, workshop with snap points, undo/redo, duplicate/align and validation gauges, and 11 export formats.
- **Strong accessibility basics.** There is a skip link, every control has an accessible name (0 unlabelled controls on 9 screens), focus is visible on all buttons, links and inputs, and contrast passes AA almost everywhere. The viewport `img` label describes the current candidate. Charts have a summary, arrow-key value reading and a data table. Run status is `role=status` (polite). Tap targets on mobile are at least 24 px, and there is no horizontal overflow at 360 px.
- **Clean engine seams.** UI code reaches physics, evolution and runtime only through `realServices.ts`. There are 0 `as any` and 0 `@ts-ignore` in production code, and the typecheck is clean. The four geometry implementations agree to within 0.4 %. There is no `Math.random` in engine paths. Worker count stays stable across runs, and Pause, Stop and Reset are immediate.
- **Graceful IndexedDB failure.** With `indexedDB` removed, or with `open()` throwing `QuotaExceededError`, the app still evolves (it falls back to memory), and the Gallery shows a notice about it.

---

## 5. Docs accuracy spot-check (12 claims)

| Claim | Where | Result |
|---|---|---|
| Default population 48 | Docs screen | ✗ It is 32 (L1) |
| `populationSize` default 32 | EVOLUTION.md:151 | ✓ |
| Expression cost budget 18 000 | CHALLENGE_FORMAT.md:164 | ✓ `CHALLENGE_LIMITS.maxExprCost` |
| Fixed timestep = `simulation.timestep` | PHYSICS.md:40 | ✓ `simulation.ts:272` |
| "No SharedArrayBuffer" | ARCHITECTURE.md | ✓ |
| One extra live worker | ARCHITECTURE.md, Settings | ✓ UI shows "2/3 workers" |
| Transferable typed arrays | ARCHITECTURE.md | ✓ `resultTransferables` |
| Keyboard: Space, `.`, `[`, `]`, Home | Docs screen | ✓ `FeaturedViewport.tsx:194-198` |
| "Panel dividers can be focused and moved with arrow keys" | Docs screen | ✓ They work, but have no focus ring (M9) |
| "Reduce … viewport only plays when you press play" | Settings | ✗ Not with System + OS reduce (M8) |
| Adversarial defects are `it.fails` "failing today" | ADVERSARIAL_REPORT.md | ✗ Stale (L2) |
| Imports go through barrels only | CLAUDE.md | ✗ 18 deep production imports (M7) |

---

## 6. Prioritised fix list

1. **H2.** Make Forces, Velocity and Contacts work in Replay (record them, or re-simulate on demand). Until then, disable the toggles in Replay.
2. **H3.** Fix short and landscape layouts: panels reachable at 640×360, and a usable landscape header. Add an e2e test at 640×360.
3. **H4.** Show a visible, announced engine-error state with recovery actions. Turn the engine dot red.
4. **H1.** Commit the `ensureChallenge` fix, and make the Playwright e2e suite (which covers this flow) a blocking CI check.
5. **M1.** Hide algorithm parameters that don't apply, using `CONFIG_FIELDS[].algorithms`.
6. **M5 + M6.** Faster first result: stream gen-0 candidates or run gen 0 nominal-only. Lazy-load three.js and use non-inlined Rapier WASM.
7. **M2, M8, M9.** Accessibility: focus trap in the Runs drawer, reduced-motion autoplay, roving tabindex in the population grid, focus ring on dividers.
8. **M3, M4.** Open `.imrp` replays in-app. Make the editor's empty-machine baseline score work.
9. **M11, M12.** Profile worker memory and recycle workers. Update charts and lineage incrementally.
10. **M7.** Break the app ↔ editor cycle by extracting the UI kit and services port. Move `categoryTest.ts` out of the data module.
11. **M13.** Challenge shaping and readability: Hopper Feeder and Gap Bridge gradients, camera defaults, and a meaningful "Solved".
12. Low items: docs fixes L1, L2, L17, then cosmetic L3–L9, L12, L16, then L13–L15.
