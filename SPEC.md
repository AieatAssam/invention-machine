# Specification

The authoritative product brief is the mission statement in PROGRESS.md §Brief (verbatim summary below). Acceptance criteria are tracked at the bottom and ticked only with evidence.

## Product
A static, offline-capable web lab where the user picks (or authors) a physical challenge and watches populations of mechanical inventions evolve to solve it; with inspection, manual workshop, gallery, replay, and rich import/export.

## Acceptance criteria
- [ ] Static GitHub Pages build (relative paths), Actions test+build+deploy
- [ ] Create / import / edit / export / solve custom challenges
- [ ] ≥100 distinct schema-validated, functional challenges across 10 categories
- [ ] Genuine topology evolution
- [ ] Reproducible improvement over random search (documented experiment)
- [ ] Multiple strategies operational and experimentally compared
- [ ] Inspect, modify, save, replay inventions
- [ ] Physics exploitation tested and mitigated
- [ ] Responsive desktop + mobile
- [ ] Cancellable, non-blocking simulation (workers)
- [ ] Imported data cannot execute code
- [ ] Unit, integration, property-based, browser tests pass
- [ ] Docs: architecture, challenge format, evolutionary methods, physical limitations
- [ ] Independent reviews: no unresolved critical defects
- [ ] All work committed and pushed
