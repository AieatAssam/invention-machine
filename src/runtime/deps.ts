/**
 * Dependency-injection seam for the runtime. Everything the runtime needs from
 * physics / challenge / genome / evolution flows through these interfaces so
 * unit tests can substitute small deterministic fakes. The real wiring lives
 * in `deps.real.ts`.
 */
import type {
  ChallengeSpec, EngineState, Evaluator, EvolutionConfig, EvolutionEngine, Genome,
  GenomeContext, GenomeOps, ObjectiveTracker, Simulation, ValidationIssue,
} from '../core';

export interface SimulationOptions { seed: number; variationIndex?: number }
export interface ResolveOptions { seed: number; variationIndex: number; difficulty?: string }

/** What a single evaluation needs (all a worker loads). */
export interface EvalDeps {
  /** Lazy WASM initialisation; idempotent. */
  initPhysics(): Promise<void>;
  createSimulation(spec: ChallengeSpec, genome: Genome | null, opts: SimulationOptions): Simulation;
  createObjectiveTracker(spec: ChallengeSpec): ObjectiveTracker;
  /** Apply difficulty patch + variation `variationIndex` (0 = nominal). Deterministic. */
  resolveChallenge(spec: ChallengeSpec, opts: ResolveOptions): ChallengeSpec;
  /** Optional cheap pre-check; any 'error' issue makes the candidate invalid without simulating. */
  validateGenome?(g: Genome, ctx: GenomeContext): ValidationIssue[];
}

/** Everything the experiment controller needs. */
export interface RuntimeDeps extends EvalDeps {
  genomeOps: GenomeOps;
  createEngine(
    config: EvolutionConfig, ops: GenomeOps, ctx: GenomeContext, evaluator: Evaluator, restore?: EngineState,
  ): EvolutionEngine;
  validateChallenge?(spec: unknown): unknown;
}

/** Either ready deps or a lazy loader (used by workers / the main-thread fallback). */
export type DepsSource<D> = D | (() => Promise<D>);

export function loaderFor<D>(src: DepsSource<D>): () => Promise<D> {
  if (typeof src === 'function') {
    let p: Promise<D> | null = null;
    return () => (p ??= (src as () => Promise<D>)().catch((e) => { p = null; throw e; }));
  }
  return () => Promise.resolve(src);
}
