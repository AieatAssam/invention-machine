/**
 * TEST DOUBLE: synthetic `Evaluator`s over toy genomes (see toyOps.ts). Pure,
 * deterministic functions of the gene vector; they return well-formed
 * `EvalResult`s (score breakdown, physical summary, 8-D behaviour) so the
 * evolution engine can be exercised without physics.
 */
import { BEHAVIOR_DIMS, DISQUALIFIED_FITNESS, hashString } from '../../core';
import type { EvalResult, Evaluator, Genome } from '../../core';
import { genomeVector } from './toyOps';

export type SyntheticProblem = 'sphere' | 'rastrigin' | 'deceptive' | 'zdt1' | 'peaks' | 'flat';

export interface SyntheticOptions {
  problem: SyntheticProblem;
  /** Number of genes the objective reads (missing genes count as 0). Default 6. */
  dims?: number;
  /** Fraction (0..1) of genomes deterministically reported invalid. */
  invalidRate?: number;
  /** Fraction (0..1) of genomes deterministically disqualified. */
  disqualifyRate?: number;
  /** Artificial async delay per batch (ms) — for abort tests. */
  delayMs?: number;
}

export interface SyntheticEvaluator extends Evaluator {
  readonly options: Required<SyntheticOptions>;
  /** Sizes of every batch received (for batching assertions). */
  readonly batches: number[];
  /** Total genomes evaluated. */
  readonly count: number;
  /** Evaluate a single genome synchronously. */
  evaluateOne(g: Genome): EvalResult;
}

interface Core { fitness: number; normalized: Record<string, number>; objectives: Record<string, number>; success: boolean; behavior: number[] }

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const meanOf = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** Gene vector padded / truncated to `d` (missing genes = 0). */
function genes(g: Genome, d: number): number[] {
  const v = genomeVector(g);
  const out: number[] = [];
  for (let i = 0; i < d; i++) out.push(v[i] ?? 0);
  return out;
}

function defaultBehavior(v: number[], all: number[]): number[] {
  return [
    v[0] ?? 0, v[1] ?? 0, meanOf(v), clamp01(all.length / 12),
    Math.min(...v), Math.max(...v), v[2] ?? 0, v[v.length - 1] ?? 0,
  ];
}

/** Rastrigin landscape over [0,1]^d mapped to [-5.12, 5.12] with the optimum at x = 0.3. Fitness in ≈[0,1]. */
export function rastrigin01(v: number[]): number {
  let r = 10 * v.length;
  for (const x of v) { const z = (x - 0.3) * 10.24; r += z * z - 10 * Math.cos(2 * Math.PI * z); }
  return 1 - r / (v.length * 60);
}

/**
 * Deceptive trap over the means of the two halves of the genes: everywhere
 * outside the narrow corner u0,u1 > 0.85 the gradient leads AWAY from it
 * (towards 0, local optimum 0.9); inside the corner fitness ≥ 1.
 */
export function deceptive(v: number[]): { fitness: number; u0: number; u1: number } {
  const h = Math.max(1, Math.floor(v.length / 2));
  const u0 = meanOf(v.slice(0, h));
  const u1 = meanOf(v.slice(h));
  const inside = u0 > 0.85 && u1 > 0.85;
  const fitness = inside ? 1 + (u0 + u1) / 2 - 0.85 : 0.9 * (1 - (u0 + u1) / 2);
  return { fitness, u0, u1 };
}

/** ZDT1 with normalised maximised objectives o1 = 1 − f1, o2 = clamp(1 − f2/2.5). */
export function zdt1(v: number[]): { o1: number; o2: number } {
  const f1 = v[0];
  const rest = v.slice(1);
  const g = 1 + 9 * meanOf(rest);
  const f2 = g * (1 - Math.sqrt(f1 / g));
  return { o1: 1 - f1, o2: clamp01(1 - f2 / 2.5) };
}
/** Exact hypervolume (ref 0,0) of the true ZDT1 front in the normalised objective space above. */
export const ZDT1_TRUE_HYPERVOLUME = 1 - (1 - 2 / 3) / 2.5;

export const PEAK_CENTERS: readonly number[][] = [[0.15, 0.15], [0.85, 0.15], [0.15, 0.85], [0.85, 0.85]];

function core(problem: SyntheticProblem, g: Genome, d: number): Core {
  const all = genomeVector(g);
  const v = genes(g, d);
  switch (problem) {
    case 'sphere': {
      const s = meanOf(v.map((x) => (x - 0.7) ** 2));
      const fitness = 1 - s * 4;
      return { fitness, normalized: { closeness: clamp01(fitness) }, objectives: { sq: s }, success: s < 1e-3, behavior: defaultBehavior(v, all) };
    }
    case 'rastrigin': {
      const fitness = rastrigin01(v);
      return { fitness, normalized: { rastrigin: clamp01(fitness) }, objectives: { rastrigin: fitness }, success: fitness > 0.97, behavior: defaultBehavior(v, all) };
    }
    case 'deceptive': {
      const r = deceptive(v);
      const b = [r.u0, r.u1, meanOf(v), clamp01(all.length / 12), Math.min(...v), Math.max(...v), (r.u0 + r.u1) / 2, Math.abs(r.u0 - r.u1)];
      return { fitness: r.fitness, normalized: { trap: clamp01(r.fitness / 1.15) }, objectives: { trap: r.fitness }, success: r.fitness >= 1, behavior: b };
    }
    case 'zdt1': {
      const o = zdt1(v);
      return { fitness: (o.o1 + o.o2) / 2, normalized: { o1: o.o1, o2: o.o2 }, objectives: { f1: 1 - o.o1, f2: (1 - o.o2) * 2.5 }, success: false, behavior: [o.o1, o.o2, ...defaultBehavior(v, all).slice(2)] };
    }
    case 'peaks': {
      const p = [v[0] ?? 0, v[1] ?? 0];
      let f = 0;
      for (const c of PEAK_CENTERS) f = Math.max(f, Math.exp(-((p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2) / 0.02));
      const rest = v.slice(2);
      const fitness = f - 0.1 * meanOf(rest.map((x) => (x - 0.5) ** 2));
      return { fitness, normalized: { peak: clamp01(fitness) }, objectives: { peak: fitness }, success: fitness > 0.98, behavior: defaultBehavior(v, all) };
    }
    case 'flat':
    default:
      return { fitness: 0.5, normalized: { flat: 0.5 }, objectives: { flat: 0.5 }, success: false, behavior: defaultBehavior(v, all) };
  }
}

/** Deterministic pseudo-random fraction of a genome's content (independent of its id). */
function contentFraction(g: Genome, salt: string): number {
  return hashString(salt + JSON.stringify(genomeVector(g))) / 4294967296;
}

export function createSyntheticEvaluator(options: SyntheticOptions): SyntheticEvaluator {
  const opts: Required<SyntheticOptions> = { dims: 6, invalidRate: 0, disqualifyRate: 0, delayMs: 0, ...options };
  const batches: number[] = [];
  let count = 0;

  const evaluateOne = (g: Genome): EvalResult => {
    const c = core(opts.problem, g, opts.dims);
    const invalid = opts.invalidRate > 0 && contentFraction(g, 'inv') < opts.invalidRate;
    const dq = !invalid && opts.disqualifyRate > 0 && contentFraction(g, 'dq') < opts.disqualifyRate;
    const fitness = invalid || dq ? DISQUALIFIED_FITNESS : c.fitness;
    const behavior = c.behavior.slice(0, BEHAVIOR_DIMS).map((x) => clamp01(Number.isFinite(x) ? x : 0));
    while (behavior.length < BEHAVIOR_DIMS) behavior.push(0);
    return {
      genomeId: g.id,
      challengeId: `synthetic:${opts.problem}`,
      valid: !invalid,
      integrity: invalid ? ['invalid-genome'] : [],
      score: {
        fitness, objectives: c.objectives, normalized: c.normalized, metrics: { genes: g.parts.length }, penalties: {},
        success: !invalid && !dq && c.success, disqualified: dq ? { id: 'synthetic-dq', label: 'Synthetic disqualification' } : null,
      },
      fitness,
      fitnessWorst: fitness,
      physical: {
        mass: g.parts.length * 2.5, partCount: g.parts.length, jointCount: g.joints.length, motorCount: 0, complexity: g.parts.length,
        energyUsed: 0, workDone: 0, peakPower: 0, displacement: { x: behavior[0], y: behavior[1] }, maxSpeed: 0,
        maxPenetration: 0, peakJointForce: 0, efficiency: 0, brokenJoints: 0,
      },
      behavior,
      simSteps: 1,
      simTime: 0,
      wallMs: 0,
    };
  };

  return {
    options: opts,
    batches,
    get count() { return count; },
    evaluateOne,
    async evaluate(genomes: Genome[], signal?: AbortSignal): Promise<EvalResult[]> {
      const abort = () => { const e = new Error('aborted'); e.name = 'AbortError'; return e; };
      if (signal?.aborted) throw abort();
      batches.push(genomes.length);
      if (opts.delayMs > 0) {
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, opts.delayMs);
          signal?.addEventListener('abort', () => { clearTimeout(t); reject(abort()); }, { once: true });
        });
      }
      count += genomes.length;
      return genomes.map(evaluateOne);
    },
  };
}
