/**
 * src/evolution — optimisation algorithms (GA, ES, novelty search,
 * MAP-Elites, NSGA-II, random search), the shared engine, the comparison
 * harness and pure EC utilities.
 */
export { createEngine, isUsable, UNUSABLE_SCORE, CROWDING_INF } from './engine';
export type { EngineInternal } from './engine';
export { ALGORITHMS, CONFIG_FIELDS, normalizeConfig } from './config';
export type { AlgorithmMeta, ConfigFieldMeta, ConfigKey } from './config';
export { compareAlgorithms } from './compare';
export type { CompareOptions, CompareProgress, ComparisonResult, AlgorithmSummary, PairwiseTest, RunRecord, CurvePoint } from './compare';

// pure utilities
export { tournamentSelect, crowdedTournament, rouletteSelect } from './util/selection';
export { dominates, nonDominatedSort, paretoRanks, crowdingDistance, hypervolume2D } from './util/pareto';
export { euclidean, noveltyScore, noveltyScores } from './util/novelty';
export { MapElitesArchive, cellIndex } from './util/mapElites';
export type { InsertOutcome } from './util/mapElites';
export { speciate, fitnessSharing } from './util/speciation';
export type { SpeciesRep, SpeciationResult } from './util/speciation';
export { meanPairwiseDistance, behavioralDiversity, genotypicDiversity, assignmentEntropy, gridCoverage } from './util/diversity';
export { mean, std, median, quantile, ranks, normalCdf, mannWhitneyU } from './util/stats';
export type { MannWhitneyResult } from './util/stats';

// test doubles (toy GenomeOps + synthetic Evaluator) for other modules' tests
export * as evolutionTesting from './testing';
