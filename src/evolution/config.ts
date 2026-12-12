import { ALGORITHM_IDS, BEHAVIOR_DIMS, DEFAULT_EVOLUTION_CONFIG } from '../core';
import type { AlgorithmId, EvolutionConfig } from '../core';

export type ConfigKey = keyof EvolutionConfig;

export interface ConfigFieldMeta {
  key: ConfigKey;
  label: string;
  description: string;
  kind: 'int' | 'number' | 'boolean' | 'select' | 'dims' | 'strings';
  min?: number;
  max?: number;
  step?: number;
  options?: readonly string[];
  /** Algorithms for which the field has an effect. */
  algorithms: readonly AlgorithmId[];
}

const ALL = ALGORITHM_IDS;
const EVOLVING: AlgorithmId[] = ['ga', 'es', 'novelty', 'map-elites', 'nsga2'];

export const CONFIG_FIELDS: readonly ConfigFieldMeta[] = [
  { key: 'algorithm', label: 'Algorithm', kind: 'select', options: ALGORITHM_IDS, algorithms: ALL, description: 'Optimisation strategy. See the algorithm guide for strengths and weaknesses.' },
  { key: 'seed', label: 'Seed', kind: 'int', min: 0, max: 4294967295, step: 1, algorithms: ALL, description: 'Random seed. The same seed, configuration and challenge reproduce a run exactly.' },
  { key: 'populationSize', label: 'Population size', kind: 'int', min: 4, max: 1000, step: 1, algorithms: ALL, description: 'Candidates evaluated per generation (λ for ES, batch size for MAP-Elites and random search).' },
  { key: 'elitism', label: 'Elites / parents μ', kind: 'int', min: 0, max: 999, step: 1, algorithms: ['ga', 'es', 'novelty'], description: 'GA / novelty: best individuals copied unchanged into the next generation. ES: number of parents μ in (μ+λ).' },
  { key: 'tournamentSize', label: 'Tournament size', kind: 'int', min: 1, max: 64, step: 1, algorithms: ['ga', 'novelty'], description: 'Contestants per selection tournament. Larger = stronger selection pressure, faster convergence, less diversity.' },
  { key: 'crossoverRate', label: 'Crossover rate', kind: 'number', min: 0, max: 1, step: 0.01, algorithms: ['ga', 'novelty', 'map-elites', 'nsga2'], description: 'Probability that an offspring is produced by recombining two parents (then mutated).' },
  { key: 'mutationStrength', label: 'Mutation strength', kind: 'number', min: 0.01, max: 1, step: 0.01, algorithms: EVOLVING, description: 'Base step size / probability of structural change for mutation (0..1]. With adaptive mutation it is only the starting point.' },
  { key: 'adaptiveMutation', label: 'Adaptive mutation', kind: 'boolean', algorithms: EVOLVING, description: 'Raise mutation strength on stagnation and lower it on progress; ES uses self-adaptive per-individual σ plus the 1/5th success rule. Also enables adaptive variation: operator selection by recent success (credit assignment over mutation operators), a crossover gate that throttles recombination while it does worse than mutation (GA, ES, NSGA-II), mating restriction (GA: the closer of two selected partners) and an adaptive random-immigrant rate (GA: 2–40 % of offspring slots, by how often fresh random designs earn an elite place).' },
  { key: 'speciation', label: 'Speciation', kind: 'boolean', algorithms: ['ga'], description: 'Cluster the population into species by genotypic distance, share fitness within species and protect young species so new topologies can mature. Off by default: fitness sharing weakens selection, which costs more than it gains with small populations; consider it for long runs with populations of about 40 or more.' },
  { key: 'speciesThreshold', label: 'Species threshold', kind: 'number', min: 0.001, max: 100, step: 0.01, algorithms: ['ga'], description: 'Initial genotypic distance below which two genomes belong to the same species (auto-tuned to keep a healthy species count).' },
  { key: 'islands', label: 'Islands', kind: 'int', min: 1, max: 16, step: 1, algorithms: ['ga'], description: 'Number of isolated sub-populations (1 = panmictic). Islands evolve separately and exchange migrants in a ring.' },
  { key: 'migrationInterval', label: 'Migration interval', kind: 'int', min: 1, max: 1000, step: 1, algorithms: ['ga'], description: 'Generations between ring migrations.' },
  { key: 'migrationCount', label: 'Migrants', kind: 'int', min: 0, max: 100, step: 1, algorithms: ['ga'], description: 'Best individuals copied to the next island at each migration (replacing its worst).' },
  { key: 'stagnationLimit', label: 'Stagnation limit', kind: 'int', min: 1, max: 10000, step: 1, algorithms: EVOLVING, description: 'Generations without progress before stagnation recovery (random immigrants + a hyper-mutation burst).' },
  { key: 'noveltyK', label: 'Novelty k', kind: 'int', min: 1, max: 100, step: 1, algorithms: ['novelty'], description: 'Number of nearest neighbours (population + archive) whose mean behaviour distance defines novelty.' },
  { key: 'noveltyWeight', label: 'Novelty weight', kind: 'number', min: 0, max: 1, step: 0.01, algorithms: ['novelty'], description: 'Selection score = (1−w)·normalised fitness + w·normalised novelty. 1 = pure novelty search.' },
  { key: 'mapElitesDims', label: 'MAP-Elites axes', kind: 'dims', min: 0, max: BEHAVIOR_DIMS - 1, step: 1, algorithms: ['map-elites'], description: 'The two behaviour-descriptor dimensions spanning the MAP-Elites grid.' },
  { key: 'mapElitesResolution', label: 'Grid resolution', kind: 'int', min: 2, max: 64, step: 1, algorithms: ['map-elites'], description: 'Cells per axis of the MAP-Elites grid.' },
  { key: 'tieBreak', label: 'Tie-break equal scores', kind: 'boolean', algorithms: EVOLVING, description: 'Among solved candidates with the same fitness (typically once the score is maxed out), prefer the higher worst-case score over variations, then lower energy use, then lower mass (each at least 2 % apart), so evolution keeps refining a solved design instead of drifting.' },
  { key: 'minImprovement', label: 'Minimum improvement', kind: 'number', min: 0, max: 0.5, step: 0.001, algorithms: EVOLVING, description: 'Smallest rise of the best fitness that counts as progress for stagnation detection and adaptive mutation. Smaller gains still update the champion, but do not hold off stagnation recovery.' },
  { key: 'paretoObjectives', label: 'Pareto objectives', kind: 'strings', algorithms: ['nsga2'], description: 'Objective ids to optimise jointly (normalised, maximised). Empty = all challenge objectives.' },
];

export interface AlgorithmMeta {
  id: AlgorithmId;
  label: string;
  summary: string;
  description: string;
  usesFields: readonly ConfigKey[];
  strengths: readonly string[];
  weaknesses: readonly string[];
  reference: string;
}

const fieldsFor = (id: AlgorithmId): ConfigKey[] => CONFIG_FIELDS.filter((f) => f.algorithms.includes(id)).map((f) => f.key);

export const ALGORITHMS: Readonly<Record<AlgorithmId, AlgorithmMeta>> = {
  ga: {
    id: 'ga', label: 'Genetic algorithm', usesFields: fieldsFor('ga'),
    summary: 'Generational GA with elitism, tournament selection, adaptive crossover and random immigrants; optional speciation and islands.',
    description: 'Each generation keeps the elites, then fills the population with offspring of tournament-selected parents (crossover with probability crossoverRate, always followed by mutation). With adaptive variation on, mutation operators are chosen by their recent success, crossover is throttled while recombined children fare worse than mutated ones, the crossover partner is the genotypically closer of two selected candidates, and a small adaptive share of offspring slots goes to fresh random designs (more while they keep beating bred offspring into the elite, fewer once refinement wins). Optional speciation groups genomes by genotypic distance, divides fitness by species size (fitness sharing) and boosts species younger than five generations so novel topologies are not out-competed before they are tuned. Optional island model runs separate sub-populations with periodic ring migration.',
    strengths: ['Robust general-purpose default', 'Exploits good designs while still sampling new ones', 'Speciation and islands preserve diversity on rugged landscapes (long runs)'],
    weaknesses: ['Can converge prematurely on deceptive problems', 'Many parameters'],
    reference: 'Holland 1975; Goldberg 1989; Stanley & Miikkulainen 2002 (speciation); Whitley et al. 1999 (island model)',
  },
  es: {
    id: 'es', label: '(μ+λ) evolution strategy', usesFields: fieldsFor('es'),
    summary: 'Mutation-only (μ+λ)-ES with self-adaptive step sizes and the 1/5th success rule.',
    description: 'μ parents (elitism) produce λ (populationSize) offspring by mutation only; the best μ of parents ∪ offspring survive. Each individual carries its own mutation strength σ that is itself mutated log-normally (self-adaptation); a global factor follows Rechenberg\'s 1/5th success rule (grow when more than a fifth of offspring beat their parent, shrink otherwise).',
    strengths: ['Excellent local refinement of continuous parameters', 'Few parameters, step size tunes itself', 'Plus-selection never loses the best'],
    weaknesses: ['No recombination', 'Small μ loses diversity on multimodal problems'],
    reference: 'Rechenberg 1973; Schwefel 1981; Beyer & Schwefel 2002',
  },
  novelty: {
    id: 'novelty', label: 'Novelty search', usesFields: fieldsFor('novelty'),
    summary: 'Rewards behaviour that differs from everything seen before, blended with fitness.',
    description: 'Novelty is the mean behaviour-descriptor distance to the k nearest neighbours in the population plus an archive of past novel behaviours. Selection uses (1−w)·normalised fitness + w·normalised novelty. Individuals whose novelty exceeds an adaptive threshold enter the bounded (FIFO) archive.',
    strengths: ['Escapes deceptive fitness landscapes', 'Discovers diverse mechanisms'],
    weaknesses: ['Slower on simple convex problems', 'Depends on a meaningful behaviour descriptor'],
    reference: 'Lehman & Stanley 2011',
  },
  'map-elites': {
    id: 'map-elites', label: 'MAP-Elites', usesFields: fieldsFor('map-elites'),
    summary: 'Quality-diversity: the best solution for every cell of a behaviour grid.',
    description: 'A grid over two behaviour dimensions stores the fittest genome found in each cell. Each generation, populationSize offspring are produced from uniformly chosen elites (optionally recombined) and inserted where they beat the incumbent or fill an empty cell. Reports coverage and QD-score.',
    strengths: ['Illuminates the space of possible designs', 'Highly diverse archive of stepping stones', 'Resistant to deception'],
    weaknesses: ['Budget spread across the whole grid; slower to the single best', 'Grid size grows with resolution²'],
    reference: 'Mouret & Clune 2015',
  },
  nsga2: {
    id: 'nsga2', label: 'NSGA-II', usesFields: fieldsFor('nsga2'),
    summary: 'Multi-objective Pareto optimisation with non-dominated sorting and crowding.',
    description: 'Optimises several normalised objectives at once. Parents ∪ offspring are sorted into non-dominated fronts; the next population is filled front by front, breaking ties in the last front by crowding distance. Parents are chosen by crowded binary tournament. The archive is the current first (Pareto) front.',
    strengths: ['Finds trade-off curves (e.g. speed vs energy) in one run', 'No weight tuning'],
    weaknesses: ['Selection pressure drops with many objectives', 'Single-objective progress slower than GA'],
    reference: 'Deb et al. 2002',
  },
  random: {
    id: 'random', label: 'Random search', usesFields: fieldsFor('random'),
    summary: 'Fresh random genomes every generation — the experimental control.',
    description: 'Samples populationSize new random genomes per generation and keeps the best seen. Uses no selection, variation or adaptation, so it measures how much the other algorithms actually gain from evolution.',
    strengths: ['Unbiased baseline', 'Embarrassingly parallel'],
    weaknesses: ['No exploitation; hopeless on hard problems'],
    reference: 'Brooks 1958; Bergstra & Bengio 2012',
  },
};

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const int = (v: unknown, d: number, lo: number, hi: number) => clamp(Math.round(num(v, d)), lo, hi);

/** Merge with defaults and clamp every field into a safe range. Never throws. */
export function normalizeConfig(partial: Partial<EvolutionConfig> = {}): EvolutionConfig {
  const d = DEFAULT_EVOLUTION_CONFIG;
  const p = (partial ?? {}) as Partial<EvolutionConfig>;
  const algorithm = (ALGORITHM_IDS as readonly string[]).includes(p.algorithm as string) ? (p.algorithm as AlgorithmId) : d.algorithm;
  const populationSize = int(p.populationSize, d.populationSize, 4, 1000);
  const islands = int(p.islands, d.islands, 1, Math.min(16, Math.floor(populationSize / 2)));
  const perIsland = Math.floor(populationSize / islands);
  let dims: [number, number] = Array.isArray(p.mapElitesDims) && p.mapElitesDims.length >= 2
    ? [int(p.mapElitesDims[0], d.mapElitesDims[0], 0, BEHAVIOR_DIMS - 1), int(p.mapElitesDims[1], d.mapElitesDims[1], 0, BEHAVIOR_DIMS - 1)]
    : [d.mapElitesDims[0], d.mapElitesDims[1]];
  if (dims[0] === dims[1]) dims = [dims[0], (dims[0] + 1) % BEHAVIOR_DIMS];
  const objectives = Array.isArray(p.paretoObjectives)
    ? [...new Set(p.paretoObjectives.filter((s): s is string => typeof s === 'string' && s.length > 0))]
    : [...d.paretoObjectives];
  const seed = Math.floor(Math.abs(num(p.seed, d.seed))) >>> 0;
  return {
    algorithm,
    seed,
    populationSize,
    elitism: int(p.elitism, d.elitism, 0, populationSize - 1),
    tournamentSize: int(p.tournamentSize, d.tournamentSize, 1, Math.min(64, populationSize)),
    crossoverRate: clamp(num(p.crossoverRate, d.crossoverRate), 0, 1),
    mutationStrength: clamp(num(p.mutationStrength, d.mutationStrength), 0.01, 1),
    adaptiveMutation: typeof p.adaptiveMutation === 'boolean' ? p.adaptiveMutation : d.adaptiveMutation,
    speciation: typeof p.speciation === 'boolean' ? p.speciation : d.speciation,
    speciesThreshold: clamp(num(p.speciesThreshold, d.speciesThreshold), 0.001, 100),
    islands,
    migrationInterval: int(p.migrationInterval, d.migrationInterval, 1, 1000),
    migrationCount: int(p.migrationCount, d.migrationCount, 0, Math.max(0, Math.min(100, perIsland - 1))),
    stagnationLimit: int(p.stagnationLimit, d.stagnationLimit, 1, 10000),
    noveltyK: int(p.noveltyK, d.noveltyK, 1, 100),
    noveltyWeight: clamp(num(p.noveltyWeight, d.noveltyWeight), 0, 1),
    mapElitesDims: dims,
    mapElitesResolution: int(p.mapElitesResolution, d.mapElitesResolution, 2, 64),
    paretoObjectives: objectives,
    tieBreak: typeof p.tieBreak === 'boolean' ? p.tieBreak : (d.tieBreak ?? false),
    minImprovement: clamp(num(p.minImprovement, d.minImprovement ?? 0), 0, 0.5),
  };
}
