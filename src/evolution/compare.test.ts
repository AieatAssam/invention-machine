import { describe, expect, it } from 'vitest';
import { compareAlgorithms } from './index';
import { createSyntheticEvaluator, createToyOps, TOY_CONTEXT } from './testing';

const base = {
  ops: createToyOps({ minParts: 4, maxParts: 4, fixedTopology: true }),
  ctx: TOY_CONTEXT,
  makeEvaluator: () => createSyntheticEvaluator({ problem: 'sphere', dims: 4 }),
  config: { populationSize: 12 },
};

describe('compareAlgorithms', () => {
  it('produces curves, summaries and pairwise tests; reports progress; is deterministic', async () => {
    const progress: number[] = [];
    const opts = { ...base, algorithms: ['ga', 'random'] as const, seeds: [1, 2, 3], generations: 8, successThreshold: 0.9, onProgress: (p: { runsDone: number }) => progress.push(p.runsDone) };
    const res = await compareAlgorithms({ ...opts, algorithms: [...opts.algorithms] });
    expect(res.summaries.map((s) => s.algorithm)).toEqual(['ga', 'random']);
    expect(res.grid.length).toBe(25);
    for (const s of res.summaries) {
      expect(s.runs.length).toBe(3);
      for (const r of s.runs) {
        expect(r.curve.length).toBe(9);
        for (let i = 1; i < r.curve.length; i++) {
          expect(r.curve[i].best).toBeGreaterThanOrEqual(r.curve[i - 1].best);
          expect(r.curve[i].evaluations).toBeGreaterThan(r.curve[i - 1].evaluations);
        }
        expect(r.success).toBe(r.finalBest >= 0.9);
      }
      for (let i = 1; i < s.meanCurve.length; i++) expect(s.meanCurve[i].mean).toBeGreaterThanOrEqual(s.meanCurve[i - 1].mean - 1e-12);
      expect(s.successRate).toBeGreaterThanOrEqual(0);
      expect(s.median).toBeGreaterThan(0);
    }
    expect(res.pairwise.length).toBe(1);
    expect(res.pairwise[0].pAdjusted).toBeGreaterThanOrEqual(res.pairwise[0].p);
    expect(progress.length).toBe(2 * 3 * 9);
    expect(progress[progress.length - 1]).toBe(5);
    const again = await compareAlgorithms({ ...opts, algorithms: [...opts.algorithms], onProgress: undefined });
    expect(JSON.stringify(again)).toBe(JSON.stringify(res));
  });

  it('respects the evaluation budget', async () => {
    const res = await compareAlgorithms({ ...base, algorithms: ['es', 'map-elites'], seeds: [1], generations: 100, evaluationBudget: 60 });
    for (const s of res.summaries) expect(s.runs[0].evaluations).toBeLessThan(60 + 12 + 1);
  });

  it('honours AbortSignal', async () => {
    const ac = new AbortController();
    const p = compareAlgorithms({ ...base, algorithms: ['ga'], seeds: [1, 2, 3], generations: 50, signal: ac.signal, onProgress: (x) => { if (x.generation === 3) ac.abort(); } });
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});
