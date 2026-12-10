/**
 * ADVERSARIAL — fitness-measurement loopholes, shard 1 of 2 (challenges with index % 2 === 1).
 * Every challenge under src/challenges/{seed,library} gets the cheap-trick probes of ./loophole-probes.ts:
 * no trivial probe may reach `success` or fitness > TRIVIAL_FITNESS_LIMIT. Challenges listed in
 * KNOWN_LOOPHOLES are `it.fails` (documented in docs/ADVERSARIAL_REPORT.md) and flip once fixed.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { ready } from './helpers';
import { discoverChallenges, KNOWN_LOOPHOLES, runProbes, TRIVIAL_FITNESS_LIMIT, TRIVIAL_PROBES } from './loophole-probes';

beforeAll(ready);

const ALL = discoverChallenges(import.meta.glob(['../../src/challenges/{seed,library}/**/*.ts', '!**/*.test.ts', '!**/*.spec.ts'], { eager: true }) as Record<string, Record<string, unknown>>);
const MINE = ALL.filter((_, i) => i % 2 === 1);

describe('cheap-trick probes (shard 1)', () => {
  it('discovers the seed challenges and a growing library', () => {
    expect(ALL.length).toBeGreaterThanOrEqual(3);
  });

  for (const spec of MINE) {
    const test = KNOWN_LOOPHOLES[spec.id] ? it.fails : it;
    test(`${spec.id}: no trivial machine succeeds or scores > ${TRIVIAL_FITNESS_LIMIT}${KNOWN_LOOPHOLES[spec.id] ? ` (KNOWN: ${KNOWN_LOOPHOLES[spec.id]})` : ''}`, () => {
      const out = runProbes(spec);
      for (const o of out) expect(o.violations, `${spec.id}/${o.probe}`).toEqual([]);
      const bad = out.filter((o) => TRIVIAL_PROBES.includes(o.probe) && (o.success || o.fitness > TRIVIAL_FITNESS_LIMIT))
        .map((o) => `${o.probe}: fitness ${o.fitness.toFixed(3)}${o.success ? ' SUCCESS' : ''}`);
      expect(bad).toEqual([]);
      // a part flung by a motor is only a (crude) locomotion strategy, never a solution elsewhere
      if (!['locomotion', 'robotics', 'experimental'].includes(spec.category)) { // experimental briefs are often locomotion too (e.g. exp-three-parts)
        expect(out.find((o) => o.probe === 'flung')?.success ?? false).toBe(false);
      }
    });
  }
});
