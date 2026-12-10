import { beforeAll, describe, expect, it } from 'vitest';
import { Rng } from '../../../core';
import type { ChallengeSpec } from '../../../core';
import { resolveChallenge, validateChallenge } from '../../../challenge';
import { evaluateGenome, genomeContextFor } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { AUTOMATION_CHALLENGES } from './index';

const PREFIX = 'auto-';

/** Same challenge, scored phase shortened to at most 3 s (smoke test only). */
function shortened(spec: ChallengeSpec): ChallengeSpec {
  return { ...spec, simulation: { ...spec.simulation, duration: Math.min(3, spec.simulation.duration) } };
}

describe('automation challenge library', () => {
  it('has ten challenges with unique, prefixed ids', () => {
    expect(AUTOMATION_CHALLENGES.length).toBe(10);
    const ids = AUTOMATION_CHALLENGES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id.startsWith(PREFIX)).toBe(true);
  });

  it('gives difficulty levels to at least a third of the challenges', () => {
    const withLevels = AUTOMATION_CHALLENGES.filter((c) => (c.difficultyLevels?.length ?? 0) > 0).length;
    expect(withLevels * 3).toBeGreaterThanOrEqual(AUTOMATION_CHALLENGES.length);
  });

  for (const spec of AUTOMATION_CHALLENGES) {
    describe(spec.id, () => {
      it('passes validateChallenge with no errors', () => {
        const res = validateChallenge(spec);
        const errors = res.issues.filter((i) => i.severity === 'error');
        expect(errors, JSON.stringify(errors, null, 1)).toEqual([]);
        expect(res.ok).toBe(true);
      });

      it('has 1-4 objectives, category, success and reference notes', () => {
        expect(spec.objectives.length).toBeGreaterThanOrEqual(1);
        expect(spec.objectives.length).toBeLessThanOrEqual(4);
        expect(spec.category).toBe('automation');
        expect(spec.success).toBeTruthy();
        expect(spec.reference?.notes?.length ?? 0).toBeGreaterThan(10);
      });

      it('every difficulty level and variation resolves to a valid challenge', () => {
        for (const difficulty of [undefined, ...(spec.difficultyLevels ?? []).map((l) => l.id)]) {
          for (let v = 0; v <= Math.max(1, spec.variations.count); v++) {
            const resolved = resolveChallenge(spec, { seed: 11, variationIndex: v, difficulty });
            const errors = validateChallenge(resolved).issues.filter((i) => i.severity === 'error');
            expect(errors, `${difficulty ?? 'nominal'} #${v} ${JSON.stringify(errors)}`).toEqual([]);
          }
        }
      });
    });
  }
});

describe('automation challenges physics smoke test', () => {
  beforeAll(async () => {
    await realRuntimeDeps.initPhysics();
  });

  for (const spec of AUTOMATION_CHALLENGES) {
    it(`${spec.id}: three seeded random genomes evaluate to finite fitness`, () => {
      const short = shortened(spec);
      const ctx = genomeContextFor(short);
      for (const seed of [1, 2, 3]) {
        const genome = realRuntimeDeps.genomeOps.random(ctx, new Rng(seed * 7919 + 13));
        expect(() => evaluateGenome(realRuntimeDeps, short, genome, { seed })).not.toThrow();
        const res = evaluateGenome(realRuntimeDeps, short, genome, { seed });
        expect(Number.isFinite(res.fitness)).toBe(true);
        expect(res.challengeId).toBe(spec.id);
      }
    }, 90_000);
  }
});
