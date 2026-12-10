/**
 * Shared vitest suite for the locomotion / robotics / experimental challenge
 * categories: validation, ids, objectives/success sanity, and a physics smoke
 * test (3 seeded random genomes per challenge, simulation shortened to ≤ 3 s).
 * Test-only helper (imported by the *.test.ts files of the three categories).
 *
 * Lives under tests/ (M7): src/challenges is data-only, and this helper pulls in vitest and the
 * real runtime (physics). `src/challenges/library/locomotion/categoryTest.ts` re-exports it so
 * existing imports keep working; new code should import this file directly.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { Rng, type ChallengeSpec } from '../../src/core';
import { validateChallenge } from '../../src/challenge';
import { evaluateGenome } from '../../src/runtime';
import { realRuntimeDeps } from '../../src/runtime/deps.real';

function isConstant(e: unknown): boolean {
  return typeof e === 'boolean' || typeof e === 'number';
}

export function categorySuite(category: string, prefix: string, list: readonly ChallengeSpec[], expectedCount: number): void {
  describe(`${category} challenges`, () => {
    it(`has ${expectedCount} challenges with unique, prefixed ids`, () => {
      expect(list.length).toBe(expectedCount);
      const ids = list.map((c) => c.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) {
        expect(id.startsWith(`${prefix}-`)).toBe(true);
        expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      }
    });

    it.each(list.map((c) => [c.id, c] as const))('%s validates without errors and is well-formed', (_id, c) => {
      const v = validateChallenge(c);
      const errors = v.issues.filter((i) => i.severity === 'error');
      expect(errors).toEqual([]);
      expect(v.ok).toBe(true);
      expect(c.category).toBe(category);
      expect(c.objectives.length).toBeGreaterThanOrEqual(1);
      expect(c.objectives.length).toBeLessThanOrEqual(4);
      expect(isConstant(c.success)).toBe(false);
      expect(c.disqualify.length).toBeGreaterThanOrEqual(1);
      expect(c.variations.count).toBeGreaterThanOrEqual(3);
      expect(c.difficulty).toBeGreaterThanOrEqual(1);
      expect(c.difficulty).toBeLessThanOrEqual(5);
      expect(c.summary.length).toBeGreaterThan(10);
      expect(c.description.length).toBeGreaterThan(200);
      expect(c.visual.description.length).toBeGreaterThan(10);
      // every difficulty level must also produce a valid spec
      for (const lvl of c.difficultyLevels ?? []) {
        const r = realRuntimeDeps.resolveChallenge(c, { seed: 1, variationIndex: 0, difficulty: lvl.id });
        expect(validateChallenge(r).issues.filter((i) => i.severity === 'error')).toEqual([]);
      }
    });

    it('a third or more of the challenges define difficulty levels', () => {
      expect(list.filter((c) => (c.difficultyLevels?.length ?? 0) >= 1).length * 3).toBeGreaterThanOrEqual(list.length);
    });

    describe('physics smoke test (3 random genomes, ≤ 3 s)', () => {
      beforeAll(async () => { await realRuntimeDeps.initPhysics(); });
      it.each(list.map((c) => [c.id, c] as const))('%s', (_id, c) => {
        const short: ChallengeSpec = structuredClone(c);
        short.simulation = { ...short.simulation, duration: Math.min(3, short.simulation.duration), settleTime: Math.min(0.3, short.simulation.settleTime) };
        const rng = new Rng(1234);
        const ctx = { build: short.build, mounts: short.mounts };
        for (let k = 0; k < 3; k++) {
          const g = realRuntimeDeps.genomeOps.random(ctx, rng);
          const r = evaluateGenome(realRuntimeDeps, short, g, { seed: 7 + k });
          expect(Number.isFinite(r.fitness)).toBe(true);
          expect(r.challengeId).toBe(c.id);
        }
      }, 60_000);
    });
  });
}
