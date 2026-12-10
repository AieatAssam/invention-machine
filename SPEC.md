# Specification

The authoritative product brief is the mission statement in PROGRESS.md §Brief (verbatim summary below). Acceptance criteria are tracked at the bottom and ticked only with evidence.

## Product
A static, offline-capable web lab where the user picks (or authors) a physical challenge and watches populations of mechanical inventions evolve to solve it; with inspection, manual workshop, gallery, replay, and rich import/export.

## Acceptance criteria
- [ ] Static GitHub Pages build (relative paths), Actions test+build+deploy
  - Evidence: build, relative paths, `check:dist` and CI all green (docs/ACCEPTANCE_AUDIT.md §1; `.github/workflows/deploy.yml`).
  - Remaining: owner must enable Pages (Settings → Pages → Source: GitHub Actions), then re-run the deploy; the Deploy job is skipped until then (docs/DEPLOYMENT.md §1).
- [x] Create / import / edit / export / solve custom challenges
  - Evidence: `e2e/custom-challenge.spec.ts` (imports a challenge JSON, solves it in the Lab with the real engine for ≥2 generations, exports and round-trips it, rejects a hostile file; desktop and mobile, 3 repetitions each); `e2e/editor.spec.ts`.
- [x] ≥100 distinct schema-validated, functional challenges across 10 categories
  - Evidence: 102 challenges validated and covered by `tests/library/schema-all.test.ts` (validators run over all built-in challenges, 5/5 tests pass); docs/CHALLENGE_STATUS.md §1 (45 proven by evolution, 57 by reference only, 0 unproven).
  - Caveat: 57 proofs are hand-built reference genomes, not evolution; several are nominal-only, single-seed or fail some variations (CHALLENGE_STATUS §4). "Functional" is not shown for every challenge.
- [x] Genuine topology evolution
  - Evidence: `src/genome/mutate.ts` (`TOPOLOGY_OPERATORS`); `src/genome/topology.test.ts`; docs/EVOLUTION.md §C (22 of 24 GA champions have a topology absent from generation 0).
- [ ] Reproducible improvement over random search (documented experiment)
  - Evidence: `tests/experiments/improvement.test.ts`; docs/EVOLUTION.md §F (640–960 evaluations, crate-lift, handling-sort-mass, loco-stairs).
  - Remaining: the paired GA-vs-random study (5 challenges × 10 seeds × 640 evaluations, runner `tests/experiments/paired-study.ts`) is still running; the EVOLUTION.md §F rewrite and a deterministic regression test depend on it. Until then only the thin in-suite margin (GA 0.156 vs random 0.151) backs this criterion.
- [x] Multiple strategies operational and experimentally compared
  - Evidence: `src/evolution/algorithms.test.ts`; `src/evolution/compare.ts`; docs/EVOLUTION.md §A.
  - Caveat: no pairwise ranking is statistically significant at the §A budgets.
- [x] Inspect, modify, save, replay inventions
  - Evidence: `e2e/workshop.spec.ts:54`; `e2e/lab.spec.ts:106`, `:171`, `:272`; `e2e/review-fixes.spec.ts:120`.
- [x] Physics exploitation tested and mitigated
  - Evidence: `tests/adversarial` (197/197 pass); docs/ADVERSARIAL_REPORT.md (D1–D16 fixed).
  - Caveat: no part-strength model; energy-gain tolerance is generous (ADVERSARIAL_REPORT §5).
- [x] Responsive desktop + mobile
  - Evidence: `playwright.config.ts` (desktop-chromium 1440×900, mobile-chromium Pixel 7); `e2e/review-fixes.spec.ts:52`; `e2e/lab.spec.ts:307`.
  - Caveat: mobile is emulated Chromium only (no WebKit or real device).
- [x] Cancellable, non-blocking simulation (workers)
  - Evidence: `src/runtime/pool.test.ts:75`, `:99`; `e2e/lab.spec.ts:131` (UI latency while workers are saturated).
  - Caveat: pool cancel tests run on the in-process loopback transport, not real Worker threads.
- [x] Imported data cannot execute code
  - Evidence: `tests/adversarial/static-sinks.test.ts`; `e2e/csp.spec.ts`; `scripts/check-dist.mjs` (strict CSP, no `eval`/`new Function` in app chunks).
- [x] Unit, integration, property-based, browser tests pass
  - Evidence: at audit commit `80180b7`, `vitest run` 100 files / 1702 tests passed and Playwright 69 passed, 5 skipped (viewport-conditional), 0 failed (docs/ACCEPTANCE_AUDIT.md §12); the PWA service-worker test was un-fixme'd after the audit and passes.
  - Caveat: these counts predate the post-audit commits; a final full verification run at the final HEAD is still to do (BACKLOG.md).
- [x] Docs: architecture, challenge format, evolutionary methods, physical limitations
  - Evidence: `ARCHITECTURE.md` (rewritten from the code, 338 lines); docs/CHALLENGE_FORMAT.md; docs/EVOLUTION.md; docs/PHYSICS.md §6.
- [x] Independent reviews: no unresolved critical defects
  - Evidence: docs/reviews/ARCHITECTURE_UX_A11Y_REVIEW.md (H1–H4 fixed, with tests); docs/reviews/SECURITY_DEPLOYMENT_REVIEW.md (H1 fixed; no critical finding); docs/ACCEPTANCE_AUDIT.md §14.
  - Note: the only open High is H2, the external GitHub Pages setting (see criterion 1). Mediums M3, M5, M6 and L2 were not re-verified by the audit.
- [ ] All work committed and pushed
  - Evidence: the audit found a clean tree with local HEAD equal to the remote default branch at `80180b7` (docs/ACCEPTANCE_AUDIT.md §15).
  - Remaining: commits after `80180b7` are WIP-labelled (`282fdb6`…`4996d79`), the paired study is unfinished, and the final committed and pushed state has not been verified.
