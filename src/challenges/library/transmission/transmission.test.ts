import { beforeAll, describe, expect, it } from 'vitest';
import { Rng } from '../../../core';
import type { ChallengeSpec } from '../../../core';
import { validateChallenge } from '../../../challenge';
import { evaluateGenome, genomeContextFor } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { TRANSMISSION_CHALLENGES } from './index';

const PREFIX = 'trans-';

/** Same challenge, scored phase shortened to at most 3 s (smoke test only). */
function shortened(spec: ChallengeSpec): ChallengeSpec {
  return { ...spec, simulation: { ...spec.simulation, duration: Math.min(3, spec.simulation.duration) } };
}

describe('transmission challenge library', () => {
  it('has the expected size and unique, prefixed ids', () => {
    expect(TRANSMISSION_CHALLENGES.length).toBeGreaterThanOrEqual(9);
    const ids = TRANSMISSION_CHALLENGES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id.startsWith(PREFIX)).toBe(true);
  });

  for (const spec of TRANSMISSION_CHALLENGES) {
    describe(spec.id, () => {
      it('passes validateChallenge with no errors', () => {
        const res = validateChallenge(spec);
        const errors = res.issues.filter((i) => i.severity === 'error');
        expect(errors, JSON.stringify(errors, null, 1)).toEqual([]);
        expect(res.ok).toBe(true);
      });

      it('has objectives, a summary and reference notes', () => {
        expect(spec.objectives.length).toBeGreaterThanOrEqual(1);
        expect(spec.objectives.length).toBeLessThanOrEqual(4);
        expect(spec.title.length).toBeGreaterThan(3);
        expect(spec.reference?.notes?.length ?? 0).toBeGreaterThan(10);
      });
    });
  }
});

describe('transmission challenges physics smoke test', () => {
  beforeAll(async () => {
    await realRuntimeDeps.initPhysics();
  });

  for (const spec of TRANSMISSION_CHALLENGES) {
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
