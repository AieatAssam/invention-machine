# Backlog (dependency-aware)

## Wave 1 — core modules (parallel, depend only on src/core contracts)
- [ ] W1-A physics (`src/physics`)
- [ ] W1-B genome (`src/genome`)
- [ ] W1-C evolution (`src/evolution`)
- [ ] W1-D challenge schema + expression language + security (`src/challenge`, 3 seed challenges)
- [ ] W1-E viz (`src/viz`)
- [ ] W1-F app shell, design system, persistence (`src/app`, `src/persist`)
- [ ] W1-G runtime: evaluate, worker pool, experiment controller (`src/runtime`)
- [ ] W1-H export/import formats (`src/export`)
- [x] W1-I CI, Pages deploy, PWA/offline, e2e scaffold

## Wave 2 — integration + content (needs wave 1)
- [ ] Vertical slice integration (architect)
- [ ] Challenge library ×3 agents (≥100 challenges, each verified by headless simulation)
- [ ] Challenge editor, invention workshop, gallery (`src/editor`)
- [ ] Algorithm comparison experiments + docs
- [ ] Adversarial physics / import-security / resource-exhaustion testing
- [ ] Independent reviews: security, architecture, accessibility, deployment

## Wave 3 — refinement loop
- [ ] Fix review findings; screenshot-driven UX polish; mobile; performance modes
