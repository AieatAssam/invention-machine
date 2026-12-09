# Progress log

- 2026-12-09: Repo was empty. Architect scaffolded Vite/React/TS project, wrote contracts in `src/core/types` (genome, challenge, sim, evolution) and seeded RNG. Chose planar Rapier2D physics with 3D rendering. Launching wave 1 (9 parallel agents).
- W1-I done: CI + Pages deploy workflows, hand-written service worker + precache plugin, e2e scaffold (sub-path server), check-dist audit. TODO at integration: add CSP meta to index.html (see docs/DEPLOYMENT.md), call registerServiceWorker in main.tsx, un-fixme e2e/lab.spec.ts.
- W1-C done: src/evolution (6 algorithms, compareAlgorithms, 72 tests). Synthetic results: GA/ES beat random on Rastrigin (p<1e-5), novelty solves deceptive trap 10/10 vs GA 0/10.
- W1-H done: src/export (genome JSON, SVG, GLB, STL, CSV, replay + snapshot containers; 50 tests), docs/FABRICATION.md. Check at integration: cam lobe assumed along local +x.
- W1-G done: src/runtime (evaluateGenome, WorkerPool, LiveSimulation, ExperimentController, runHeadless; 59 tests incl. real-stack integration). DECISION: variations.count = total evaluation conditions INCLUDING nominal index 0; robust eval runs indices 0..count-1. Unverified: real-browser workers with real physics in production build.
