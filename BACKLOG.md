# Backlog (dependency-aware)

## Wave 1 — core modules (parallel, depend only on src/core contracts)
- [x] W1-A physics (`src/physics`)
- [x] W1-B genome (`src/genome`)
- [x] W1-C evolution (`src/evolution`)
- [x] W1-D challenge schema + expression language + security (`src/challenge`, 3 seed challenges)
- [x] W1-E viz (`src/viz`)
- [x] W1-F app shell, design system, persistence (`src/app`, `src/persist`)
- [x] W1-G runtime: evaluate, worker pool, experiment controller (`src/runtime`)
- [x] W1-H export/import formats (`src/export`)
- [x] W1-I CI, Pages deploy, PWA/offline, e2e scaffold

## Wave 2 — integration + content (needs wave 1)
- [x] Vertical slice integration (real engine in UI; e2e 33 pass)
- [x] Challenge library: 102 challenges registered (11 loco, 11 handling, 10 each civil/transmission/energy/dexterity/robotics/automation/precision/experimental), all validated + physics-smoke-tested + loophole-probed
- [x] Challenge editor + invention workshop (src/editor; 50 unit tests, e2e editor+workshop pass). Gaps: difficulty-level editor, polygon vertex add, motion paths/compound shapes JSON-only
- [ ] Algorithm comparison experiments + docs
- [x] Adversarial physics / import-security / resource-exhaustion testing
- [ ] Independent reviews: security, architecture, accessibility, deployment

## Wave 3 — refinement loop
- [ ] Fix review findings; screenshot-driven UX polish; mobile; performance modes

## Wave 3 — running
- [ ] Lab UX + viz refinement (follow camera, HUD, runs/branches browser, lineage, gallery exports, docs route, a11y)
- [ ] Fix adversarial findings (after report)
- [ ] Independent reviews: security, architecture, accessibility, deployment
- [ ] deploy.yml: repo default branch is the working branch (no `main`); Pages deploy needs user to enable Pages / create main

## Wave 4 — planned (after tuning, mount-aware generation, physics fixes land)
- [ ] Solvability campaign: long evolution runs on all 102 challenges with tuned engine; per-challenge status table (docs/CHALLENGE_STATUS.md); tune or add reference solutions for those never solved; revisit workarounds now that object mounts/friction/rigid links are fixed
- [ ] Editor follow-ups: use db.listValidChallenges, startExperiment seeds, invalidateChallenge, difficulty-level editor
- [ ] Restore e2e coverage: landing waits for gen 1; a robust-mode run flow
- [ ] Full-suite green run (unit + adversarial + e2e) and CI green on GitHub
- [ ] Independent reviews: security, architecture, accessibility, deployment
