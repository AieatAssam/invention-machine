# Progress log

- 2026-12-09: Repo was empty. Architect scaffolded Vite/React/TS project, wrote contracts in `src/core/types` (genome, challenge, sim, evolution) and seeded RNG. Chose planar Rapier2D physics with 3D rendering. Launching wave 1 (9 parallel agents).
- W1-I done: CI + Pages deploy workflows, hand-written service worker + precache plugin, e2e scaffold (sub-path server), check-dist audit. TODO at integration: add CSP meta to index.html (see docs/DEPLOYMENT.md), call registerServiceWorker in main.tsx, un-fixme e2e/lab.spec.ts.
- W1-C done: src/evolution (6 algorithms, compareAlgorithms, 72 tests). Synthetic results: GA/ES beat random on Rastrigin (p<1e-5), novelty solves deceptive trap 10/10 vs GA 0/10.
- W1-H done: src/export (genome JSON, SVG, GLB, STL, CSV, replay + snapshot containers; 50 tests), docs/FABRICATION.md. Check at integration: cam lobe assumed along local +x.
- W1-G done: src/runtime (evaluateGenome, WorkerPool, LiveSimulation, ExperimentController, runHeadless; 59 tests incl. real-stack integration). DECISION: variations.count = total evaluation conditions INCLUDING nominal index 0; robust eval runs indices 0..count-1. Unverified: real-browser workers with real physics in production build.
- W1-B genome, W1-D challenge, W1-F app shell + persist done. Headless pipeline verified: `npx tsx scripts/challenge-lab.ts src/challenges/seed/index.ts sprint` evolves (fitness 0.425→0.440 in 8 gens, 43 ms/eval).
- Integration seams: real engine = `src/app/services/realServices.ts` exporting `createLabServices()` (auto-discovered); renderers injected in `src/main.tsx` via `<App renderers={{main, mini}}/>`; editor = `src/editor/index.ts` exporting `Workshop`, `ChallengeEditor`.
- Wave 2 launched: 4 challenge-library agents, integration agent, editor/workshop agent. Registry: `src/challenges/index.ts` (ALL_CHALLENGES).
- W1-E viz done (LabViewport, Canvas2D fallback, MiniViewport, renderThumbnail, sceneFromGenome). Added optional render hints to SceneBody/SceneJoint (teeth, axis, limits, restLength, rope, maxTorque) — physics should emit them (follow-up).
- W1-A physics done (54 tests; ~25k steps/s on 6-part car; custom servo motors with exact energy accounting; gear velocity coupling; integrity monitor). Wave 1 complete. Launched: adversarial testing agent, algorithm-comparison experiments agent.
- 04:36 UTC: all 8 wave-2 agents hit the 5-hour usage limit (~00:20–04:20 UTC idle); resumed via SendMessage after reset. Library on disk at resume: 72 challenge files (+3 seeds).
- Milestone: real engine integrated in production build; architect verified via screenshots (desktop+mobile) that a Sprint experiment evolves live (gen 3, 48 candidates, solved). Launched W3 lab UX/viz refinement agent.
