/**
 * EVOLUTION CONTRACTS — the seam between genome operators (src/genome), the
 * optimisation framework (src/evolution) and the evaluation runtime (src/runtime).
 */
import type { BuildSpec, MountSpec } from './challenge';
import type { Genome } from './genome';
import type { EvalResult } from './sim';
import type { Rng, RngState } from '../rng';

/** Everything genome operators need to know about what may be built. */
export interface GenomeContext {
  build: BuildSpec;
  mounts: MountSpec[];
  /** World poses of challenge objects by id, so joints onto object mounts can be placed/validated geometrically. */
  objectPoses?: Record<string, { x: number; y: number; angle: number }>;
  /** World-space AABBs [minX, minY, maxX, maxY] of terrain/objects intersecting the build envelope: generators and repair should keep parts out of them (physics rejects parts that start inside scenery). */
  keepOut?: [number, number, number, number][];
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  /** e.g. "parts[3].length" */
  path?: string;
}

/** Implemented by src/genome. Every operator returns a NEW valid genome (repaired), never mutates its input. */
export interface GenomeOps {
  validate(g: Genome, ctx: GenomeContext): ValidationIssue[];
  /** Clamp / prune / reconnect until valid. Returns null only if nothing salvageable remains. */
  repair(g: Genome, ctx: GenomeContext, rng: Rng): Genome | null;
  random(ctx: GenomeContext, rng: Rng): Genome;
  /** strength ∈ (0,1]: scales step sizes and the probability of topological operators. */
  mutate(g: Genome, ctx: GenomeContext, rng: Rng, strength: number): Genome;
  crossover(a: Genome, b: Genome, ctx: GenomeContext, rng: Rng): Genome;
  /** Genotypic distance ≥ 0 (0 = identical structure & parameters). Used for speciation / diversity. */
  distance(a: Genome, b: Genome): number;
  /** Names of available mutation operators (for adaptive operator selection & the UI). */
  mutationOperators(): string[];
  /** Apply one named operator. Returns null when not applicable. */
  applyOperator(name: string, g: Genome, ctx: GenomeContext, rng: Rng, strength: number): Genome | null;
}

/** Batch evaluator provided by the runtime (worker pool) or a test stub. Must preserve order. */
export interface Evaluator {
  evaluate(genomes: Genome[], signal?: AbortSignal): Promise<EvalResult[]>;
}

export type AlgorithmId = 'ga' | 'es' | 'novelty' | 'map-elites' | 'nsga2' | 'random';
export const ALGORITHM_IDS: readonly AlgorithmId[] = ['ga', 'es', 'novelty', 'map-elites', 'nsga2', 'random'];

export interface EvolutionConfig {
  algorithm: AlgorithmId;
  seed: number;
  populationSize: number;
  /** Number of elites copied unchanged (GA) / parents μ (ES). */
  elitism: number;
  tournamentSize: number;
  crossoverRate: number;
  /** Base mutation strength in (0,1]. */
  mutationStrength: number;
  adaptiveMutation: boolean;
  speciation: boolean;
  /** Genotypic distance threshold for species membership. */
  speciesThreshold: number;
  /** Number of sub-populations (1 = no island model). */
  islands: number;
  migrationInterval: number;
  migrationCount: number;
  /** Generations without improvement before stagnation recovery fires. */
  stagnationLimit: number;
  /** Novelty search / novelty blending. */
  noveltyK: number;
  /** 0 = pure fitness, 1 = pure novelty (for 'novelty' algorithm). */
  noveltyWeight: number;
  /** MAP-Elites: which two behaviour dimensions define the grid, and its resolution. */
  mapElitesDims: [number, number];
  mapElitesResolution: number;
  /** NSGA-II: objective ids to optimise (empty = all challenge objectives). */
  paretoObjectives: string[];
}

export interface Individual {
  genome: Genome;
  result: EvalResult;
  /** Selection score actually used by the algorithm (may blend novelty etc.). */
  score: number;
  novelty?: number;
  /** Pareto rank (0 = non-dominated front). */
  rank?: number;
  crowding?: number;
  species?: number;
  island?: number;
}

export interface GenerationStats {
  generation: number;
  evaluations: number;
  best: number; mean: number; median: number; worst: number; std: number;
  /** Best fitness ever seen. */
  bestEver: number;
  validFraction: number;
  successFraction: number;
  /** Mean pairwise genotypic distance (sampled). */
  genotypicDiversity: number;
  /** Mean pairwise behaviour-descriptor distance (sampled). */
  behavioralDiversity: number;
  speciesCount: number;
  archiveSize: number;
  /** MAP-Elites coverage 0..1 (0 for other algorithms). */
  coverage: number;
  mutationStrength: number;
  stagnation: number;
  /** Mean topology size. */
  meanParts: number; meanJoints: number;
}

export interface LineageRecord {
  id: string;
  parents: string[];
  generation: number;
  operator: string;
  fitness: number;
}

export interface GenerationReport {
  stats: GenerationStats;
  /** Current population, best first. */
  population: Individual[];
  best: Individual;
  /** Notable events this generation: "stagnation-recovery", "migration", "new-species", "new-best"… */
  events: string[];
  /** Lineage records for individuals born this generation. */
  births: LineageRecord[];
  /** Non-dominated set (NSGA-II) or elite archive sample (MAP-Elites); otherwise empty. */
  archive: Individual[];
}

/** Fully serialisable engine checkpoint. */
export interface EngineState {
  engineFormatVersion: 1;
  config: EvolutionConfig;
  rng: RngState;
  generation: number;
  evaluations: number;
  population: Individual[];
  archive: Individual[];
  bestEver: Individual | null;
  history: GenerationStats[];
  /** Algorithm-private JSON state (novelty archive, operator credit, species reps, sigma…). */
  internal: unknown;
}

export interface EvolutionEngine {
  readonly config: EvolutionConfig;
  /** Evaluate the initial population (seeded with `seeds` if given). */
  init(seeds?: Genome[], signal?: AbortSignal): Promise<GenerationReport>;
  /** Advance one generation. */
  step(signal?: AbortSignal): Promise<GenerationReport>;
  /** Inject genomes (e.g. a user-edited invention) into the next generation. */
  inject(genomes: Genome[]): void;
  getState(): EngineState;
}

export const DEFAULT_EVOLUTION_CONFIG: EvolutionConfig = {
  algorithm: 'ga',
  seed: 1,
  populationSize: 32,
  elitism: 4,
  tournamentSize: 3,
  crossoverRate: 0.3,
  mutationStrength: 0.35,
  adaptiveMutation: true,
  speciation: false,
  speciesThreshold: 0.35,
  islands: 1,
  migrationInterval: 8,
  migrationCount: 2,
  stagnationLimit: 12,
  noveltyK: 10,
  noveltyWeight: 0.5,
  mapElitesDims: [0, 3],
  mapElitesResolution: 12,
  paretoObjectives: [],
};
