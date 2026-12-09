/**
 * Real dependency wiring. Imports the sibling modules through their barrels.
 * Workers import `realEvalDeps` only (physics + challenge + genome validation).
 */
import { createSimulation, initPhysics } from '../physics';
import { createObjectiveTracker, resolveChallenge, validateChallenge } from '../challenge';
import { genomeOps } from '../genome';
import { createEngine } from '../evolution';
import type { EvalDeps, RuntimeDeps } from './deps';

export const realEvalDeps: EvalDeps = {
  initPhysics,
  createSimulation,
  createObjectiveTracker,
  resolveChallenge,
  validateGenome: (g, ctx) => genomeOps.validate(g, ctx),
};

export const realRuntimeDeps: RuntimeDeps = {
  ...realEvalDeps,
  genomeOps,
  createEngine,
  validateChallenge,
};
