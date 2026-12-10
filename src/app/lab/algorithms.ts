import type { AlgorithmId, EvolutionConfig } from '@/core';
import { CONFIG_FIELDS } from '@/evolution';

/**
 * Does `key` have any effect for `algorithm`? From the engine's own field metadata
 * (CONFIG_FIELDS[].algorithms), so the Setup panel only shows controls the algorithm reads.
 * Unknown keys are shown (never hide a control by accident).
 */
export function fieldApplies(key: keyof EvolutionConfig, algorithm: AlgorithmId): boolean {
  const f = CONFIG_FIELDS.find((x) => x.key === key);
  return !f || f.algorithms.includes(algorithm);
}

export const ALGORITHMS: { id: AlgorithmId; name: string; desc: string }[] = [
  { id: 'ga', name: 'Genetic algorithm', desc: 'Tournament selection, crossover and mutation with elites kept. A solid default for most challenges.' },
  { id: 'es', name: 'Evolution strategy', desc: 'A few parents produce many mutated children; step size adapts. Good for fine-tuning parameters.' },
  { id: 'novelty', name: 'Novelty search', desc: 'Rewards behaving differently from anything seen before. Escapes deceptive challenges where greed gets stuck.' },
  { id: 'map-elites', name: 'MAP-Elites', desc: 'Keeps the best design in every cell of a behaviour map, building a whole catalogue of different solutions.' },
  { id: 'nsga2', name: 'NSGA-II', desc: 'Optimises several objectives at once and keeps the trade-off front (e.g. fast vs. efficient).' },
  { id: 'random', name: 'Random search', desc: 'Samples fresh random designs every generation. The baseline every other method should beat.' },
];
