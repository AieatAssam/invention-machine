import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { Rng } from '../core';
import {
  crowdingDistance, dominates, fitnessSharing, hypervolume2D, MapElitesArchive, mannWhitneyU, meanPairwiseDistance,
  noveltyScore, noveltyScores, nonDominatedSort, paretoRanks, speciate, tournamentSelect, cellIndex, normalizeConfig,
  CONFIG_FIELDS, ALGORITHMS, median, std, assignmentEntropy,
} from './index';
import { ALGORITHM_IDS, DEFAULT_EVOLUTION_CONFIG } from '../core';

const objArb = (m: number) => fc.array(fc.array(fc.integer({ min: 0, max: 6 }).map((x) => x / 6), { minLength: m, maxLength: m }), { minLength: 0, maxLength: 30 });

describe('non-dominated sort (property)', () => {
  it('partitions indices into fronts with the Pareto invariants', async () => {
    await fc.assert(fc.property(fc.integer({ min: 1, max: 4 }).chain((m) => objArb(m)), (objs) => {
      const fronts = nonDominatedSort(objs);
      const all = fronts.flat().sort((a, b) => a - b);
      expect(all).toEqual(objs.map((_, i) => i));
      fronts.forEach((f, k) => {
        expect(f.length).toBeGreaterThan(0);
        for (const p of f) for (const q of f) expect(dominates(objs[p], objs[q])).toBe(false);
        if (k === 0) {
          for (const p of f) for (let q = 0; q < objs.length; q++) expect(dominates(objs[q], objs[p])).toBe(false);
        } else {
          for (const p of f) expect(fronts[k - 1].some((q) => dominates(objs[q], objs[p]))).toBe(true);
        }
      });
      // brute-force check of rank: rank(p) = 1 + max rank of dominators
      const r = paretoRanks(objs);
      for (let p = 0; p < objs.length; p++) {
        const dom = objs.map((_, q) => q).filter((q) => dominates(objs[q], objs[p]));
        expect(r[p]).toBe(dom.length ? Math.max(...dom.map((q) => r[q])) + 1 : 0);
      }
    }), { numRuns: 300 });
  });
});

describe('crowding distance (property)', () => {
  it('is non-negative, infinite at the extremes, scale-invariant per objective', async () => {
    await fc.assert(fc.property(fc.integer({ min: 1, max: 3 }).chain((m) => fc.tuple(fc.constant(m), objArb(m), fc.array(fc.double({ min: 0.1, max: 10, noNaN: true }), { minLength: m, maxLength: m }))), ([m, objs, scale]) => {
      const front = objs.map((_, i) => i);
      const d = crowdingDistance(objs, front);
      expect(d.length).toBe(front.length);
      for (const x of d) expect(x).toBeGreaterThanOrEqual(0);
      if (front.length > 0 && front.length <= 2) for (const x of d) expect(x).toBe(Infinity);
      if (front.length > 2) {
        for (let k = 0; k < m; k++) {
          const vals = front.map((i) => objs[i][k]);
          const lo = Math.min(...vals), hi = Math.max(...vals);
          // at least one point attaining min and max is a boundary (infinite) point
          expect(front.some((i, j) => objs[i][k] === lo && d[j] === Infinity)).toBe(true);
          expect(front.some((i, j) => objs[i][k] === hi && d[j] === Infinity)).toBe(true);
        }
        const scaled = objs.map((o) => o.map((v, k) => v * scale[k]));
        const d2 = crowdingDistance(scaled, front);
        d.forEach((x, j) => (x === Infinity ? expect(d2[j]).toBe(Infinity) : expect(d2[j]).toBeCloseTo(x, 9)));
        // finite crowding is bounded by 2 × number of objectives
        for (const x of d) if (x !== Infinity) expect(x).toBeLessThanOrEqual(2 * m + 1e-9);
      }
    }), { numRuns: 300 });
  });

  it('prefers isolated points', () => {
    const objs = [[0, 1], [0.1, 0.9], [0.12, 0.88], [0.5, 0.5], [1, 0]];
    const d = crowdingDistance(objs, [0, 1, 2, 3, 4]);
    expect(d[3]).toBeGreaterThan(d[2]);
  });
});

describe('hypervolume2D', () => {
  it('computes exact areas', () => {
    expect(hypervolume2D([[1, 1]])).toBeCloseTo(1);
    expect(hypervolume2D([[1, 0.5], [0.5, 1]])).toBeCloseTo(0.75);
    expect(hypervolume2D([[1, 0.5], [0.5, 1], [0.4, 0.4]])).toBeCloseTo(0.75);
  });
  it('is monotone under adding points (property)', async () => {
    await fc.assert(fc.property(objArb(2), fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 2, maxLength: 2 }), (pts, extra) => {
      expect(hypervolume2D([...pts, extra]) + 1e-12).toBeGreaterThanOrEqual(hypervolume2D(pts));
    }));
  });
});

describe('selection / novelty / map-elites / speciation', () => {
  it('tournament picks the best when k covers everything often', () => {
    const rng = new Rng(3);
    const scores = [0, 5, 1, 2];
    let wins = 0;
    for (let i = 0; i < 1000; i++) if (tournamentSelect(scores, 8, rng) === 1) wins++;
    expect(wins).toBeGreaterThan(850);
    expect(tournamentSelect(scores, 3, rng, [0, 2])).not.toBe(1);
  });

  it('novelty = mean distance to k nearest', () => {
    expect(noveltyScore([0, 0], [[1, 0], [0, 2], [3, 0]], 2)).toBeCloseTo(1.5);
    expect(noveltyScore([0, 0], [], 3)).toBe(0);
    const s = noveltyScores([[0, 0], [0, 0.1], [1, 1]], [], 1);
    expect(s[2]).toBeGreaterThan(s[0]);
  });

  it('MAP-Elites archive keeps the best per cell', () => {
    type It = { b: number[]; f: number };
    const a = new MapElitesArchive<It>([0, 1], 4, (i) => i.b, (i) => i.f);
    expect(a.insert({ b: [0.1, 0.1], f: 1 })).toBe('new');
    expect(a.insert({ b: [0.2, 0.2], f: 0.5 })).toBe('rejected');
    expect(a.insert({ b: [0.2, 0.2], f: 2 })).toBe('improved');
    expect(a.insert({ b: [0.9, 0.9], f: 1 })).toBe('new');
    expect(a.size).toBe(2);
    expect(a.coverage()).toBeCloseTo(2 / 16);
    expect(a.qdScore(0)).toBeCloseTo(3);
    expect(cellIndex([1, 1], [0, 1], 4)).toBe(15);
    expect(a.elites().map((e) => e.f)).toEqual([2, 1]);
  });

  it('speciation clusters by threshold and fitness sharing divides by species size', () => {
    const items = [0, 0.05, 0.1, 5, 5.1, 10];
    const res = speciate(items, [], 1, (x, y) => Math.abs(x - y), 0);
    expect(res.species.length).toBe(3);
    expect(res.assignment).toEqual([0, 0, 0, 1, 1, 2]);
    const res2 = speciate([0.2, 10.2], res.species.map((s) => ({ id: s.id, representative: s.representative })), 1, (x, y) => Math.abs(x - y), res.nextId);
    expect(res2.assignment).toEqual([0, 2]);
    expect(res2.species.map((s) => s.id)).toEqual([0, 2]);
    const shared = fitnessSharing([1, 1, 1, 0, 0.5], [0, 0, 0, 1, 1]);
    expect(shared[0]).toBeCloseTo(1 / 3);
    expect(shared[3]).toBeCloseTo(0);
    expect(shared[4]).toBeCloseTo(0.25);
  });

  it('diversity measures', () => {
    expect(meanPairwiseDistance([0, 1, 2], (a, b) => Math.abs(a - b))).toBeCloseTo(4 / 3);
    expect(assignmentEntropy([1, 1, 2, 2])).toBeCloseTo(Math.log(2));
  });
});

describe('statistics', () => {
  it('Mann–Whitney U exact and normal approximation', () => {
    const a = [1, 2, 3, 4, 5];
    const b = [6, 7, 8, 9, 10];
    const t = mannWhitneyU(a, b);
    expect(t.u).toBe(0);
    expect(t.method).toBe('exact');
    expect(t.p).toBeCloseTo(2 / 252, 6);
    expect(t.a12).toBe(0);
    const same = mannWhitneyU([1, 1, 1], [1, 1, 1]);
    expect(same.p).toBe(1);
    const big = mannWhitneyU(Array.from({ length: 30 }, (_, i) => i + 0.5), Array.from({ length: 30 }, (_, i) => i));
    expect(big.method).toBe('normal');
    expect(big.p).toBeGreaterThan(0.5);
    expect(median([3, 1, 2, 10])).toBe(2.5);
    expect(std([1, 1, 1])).toBe(0);
  });
});

describe('config', () => {
  it('normalizeConfig clamps into safe ranges and fills defaults', () => {
    expect(normalizeConfig({})).toEqual(DEFAULT_EVOLUTION_CONFIG);
    const c = normalizeConfig({
      algorithm: 'nope' as never, populationSize: 2, elitism: 99, tournamentSize: -3, crossoverRate: 7, mutationStrength: 0,
      islands: 50, migrationCount: 1000, noveltyWeight: NaN, mapElitesDims: [3, 3], mapElitesResolution: 1000, seed: -5.5,
      paretoObjectives: ['a', 'a', '', 'b'],
    });
    expect(c.algorithm).toBe('ga');
    expect(c.populationSize).toBe(4);
    expect(c.elitism).toBe(3);
    expect(c.tournamentSize).toBe(1);
    expect(c.crossoverRate).toBe(1);
    expect(c.mutationStrength).toBe(0.01);
    expect(c.islands).toBe(2);
    expect(c.migrationCount).toBe(1);
    expect(c.noveltyWeight).toBe(DEFAULT_EVOLUTION_CONFIG.noveltyWeight);
    expect(c.mapElitesDims[0]).not.toBe(c.mapElitesDims[1]);
    expect(c.mapElitesResolution).toBe(64);
    expect(c.seed).toBe(5);
    expect(c.paretoObjectives).toEqual(['a', 'b']);
  });

  it('metadata covers every algorithm and config field', () => {
    for (const id of ALGORITHM_IDS) {
      expect(ALGORITHMS[id].label.length).toBeGreaterThan(0);
      expect(ALGORITHMS[id].strengths.length).toBeGreaterThan(0);
      expect(ALGORITHMS[id].usesFields).toContain('populationSize');
    }
    const keys = new Set(CONFIG_FIELDS.map((f) => f.key));
    for (const k of Object.keys(DEFAULT_EVOLUTION_CONFIG)) expect(keys.has(k as never)).toBe(true);
    for (const f of CONFIG_FIELDS) if (f.kind === 'int' || f.kind === 'number') expect(f.min! < f.max!).toBe(true);
  });
});
