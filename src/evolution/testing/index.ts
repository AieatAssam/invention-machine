/** Test doubles for the evolution engine (toy genome operators + synthetic evaluators). Not for production code paths. */
export { createToyOps, toyGenome, genomeVector, TOY_CONTEXT } from './toyOps';
export type { ToyOpsOptions } from './toyOps';
export { createSyntheticEvaluator, rastrigin01, deceptive, zdt1, ZDT1_TRUE_HYPERVOLUME, PEAK_CENTERS } from './synthetic';
export type { SyntheticEvaluator, SyntheticOptions, SyntheticProblem } from './synthetic';
