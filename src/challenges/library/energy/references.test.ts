/**
 * Hand-built reference solutions for energy briefs whose evolution is slow or stalls: proof that each is solvable
 * under the real physics stack. Each genome is evaluated through the same validator and runtime as the app, nominal
 * and across all variations.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ChallengeSpec, Genome } from '../../../core';
import { validateChallenge } from '../../../challenge';
import { evaluateGenome, genomeContextFor } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { beam, genome, plate, weld } from '../transmission/refkit';
import { energyVibration } from './vibration';

function check(spec: ChallengeSpec, g: Genome, variation: number | 'all' = 0) {
  const v = validateChallenge(spec);
  expect(v.ok).toBe(true);
  const issues = realRuntimeDeps.genomeOps.validate(g, genomeContextFor(v.spec!)).filter((i) => i.severity === 'error');
  expect(issues).toEqual([]);
  return evaluateGenome(realRuntimeDeps, v.spec!, g, { seed: 1, variation });
}

/**
 * A 1.1 kg balance mass on a 0.2 m arm welded to the rotor hub, opposite the eccentric lump (the lump sits at +x on
 * the rotor). The mass is tuned so the rotor's centre of mass sits on its axis (rms frame velocity ≈ 0.002–0.004 m/s).
 */
function balanceMass(): Genome {
  const armLen = 0.2, balanceKg = 1.1, PLATE = 0.12; // rotor centre sits 0.1 m below the spawn point
  return genome([
    beam('arm', -armLen / 2, -0.1, armLen, 0.03, { density: 40 }),
    plate('bal', -armLen, -0.1, PLATE, PLATE, { density: balanceKg / (PLATE * PLATE) }),
  ], [
    weld('hub', 'mount:rotor-hub', 'arm', { x: 0, y: 0 }, { x: armLen / 2, y: 0 }),
    weld('tip', 'arm', 'bal', { x: -armLen / 2, y: 0 }, { x: 0, y: 0 }),
  ]);
}

describe('energy reference solutions', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  it('energy-vibration: a balance mass on the rotor hub solves every variation', () => {
    const nominal = check(energyVibration, balanceMass(), 0);
    expect(nominal.score.success).toBe(true);
    expect(nominal.fitness).toBeGreaterThan(0.95);
    const robust = check(energyVibration, balanceMass(), 'all');
    expect(robust.score.success).toBe(true);
    expect(robust.fitnessWorst).toBeGreaterThan(0.95);
  }, 120_000);
});
