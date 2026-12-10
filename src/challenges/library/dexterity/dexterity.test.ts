import { beforeAll, describe, expect, it } from 'vitest';
import { Rng } from '../../../core';
import type { ChallengeSpec } from '../../../core';
import { validateChallenge, resolveChallenge } from '../../../challenge';
import { evaluateGenome, genomeContextFor } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { DEXTERITY_CHALLENGES } from './index';

const PREFIX = 'dexterity-';

/** Same challenge, scored phase shortened to at most 3 s (smoke test only). */
function shortened(spec: ChallengeSpec): ChallengeSpec {
  return { ...spec, simulation: { ...spec.simulation, duration: Math.min(3, spec.simulation.duration) } };
}

describe('dexterity challenge library', () => {
  it('has ten challenges with unique, prefixed ids', () => {
    expect(DEXTERITY_CHALLENGES.length).toBe(10);
    const ids = DEXTERITY_CHALLENGES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id.startsWith(PREFIX)).toBe(true);
    for (const c of DEXTERITY_CHALLENGES) expect(c.category).toBe('dexterity');
  });

  it('gives difficulty levels to at least a third of the challenges', () => {
    const withLevels = DEXTERITY_CHALLENGES.filter((c) => (c.difficultyLevels?.length ?? 0) >= 1).length;
    expect(withLevels * 3).toBeGreaterThanOrEqual(DEXTERITY_CHALLENGES.length);
  });

  for (const spec of DEXTERITY_CHALLENGES) {
    describe(spec.id, () => {
      it('passes validateChallenge with no errors', () => {
        const res = validateChallenge(spec);
        const errors = res.issues.filter((i) => i.severity === 'error');
        expect(errors, JSON.stringify(errors, null, 1)).toEqual([]);
        expect(res.ok).toBe(true);
      });

      it('has objectives, variations, a description and reference notes', () => {
        expect(spec.objectives.length).toBeGreaterThanOrEqual(1);
        expect(spec.objectives.length).toBeLessThanOrEqual(4);
        expect(spec.variations.count).toBeGreaterThanOrEqual(3);
        expect(spec.description.length).toBeGreaterThan(200);
        expect(spec.visual.description.length).toBeGreaterThan(10);
        expect(spec.reference?.notes?.length ?? 0).toBeGreaterThan(10);
      });

      it('resolves every difficulty level and variation to a valid spec', () => {
        for (const difficulty of [undefined, ...(spec.difficultyLevels ?? []).map((d) => d.id)]) {
          for (let vi = 0; vi < spec.variations.count; vi++) {
            const r = resolveChallenge(spec, { seed: 1, variationIndex: vi, difficulty });
            const errors = validateChallenge(r).issues.filter((i) => i.severity === 'error');
            expect(errors, `${difficulty}/${vi}`).toEqual([]);
          }
        }
      });
    });
  }
});

describe('dexterity challenges physics smoke test', () => {
  beforeAll(async () => {
    await realRuntimeDeps.initPhysics();
  });

  for (const spec of DEXTERITY_CHALLENGES) {
    it(`${spec.id}: three seeded random genomes evaluate to finite fitness`, () => {
      const short = shortened(spec);
      const ctx = genomeContextFor(short);
      for (const seed of [1, 2, 3]) {
        const genome = realRuntimeDeps.genomeOps.random(ctx, new Rng(seed * 7919 + 13));
        const res = evaluateGenome(realRuntimeDeps, short, genome, { seed });
        expect(Number.isFinite(res.fitness)).toBe(true);
        expect(res.challengeId).toBe(spec.id);
      }
    }, 60_000);
  }
});
