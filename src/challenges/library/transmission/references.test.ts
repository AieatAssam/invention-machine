/**
 * Reference solutions: hand-built genomes proving that the hardest transmission briefs are solvable under the real
 * physics stack (and pinning roughly how well a textbook design scores).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ChallengeSpec, Genome } from '../../../core';
import { validateChallenge } from '../../../challenge';
import { evaluateGenome, genomeContextFor } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { beam, frictionDrive, genome, rod, weld } from './refkit';
import { transCrankLift, transLinearToRotary, transReduction, transSpeedUp } from './index';

function check(spec: ChallengeSpec, g: Genome, variation: number | 'all' = 0) {
  const v = validateChallenge(spec);
  expect(v.ok).toBe(true);
  const issues = realRuntimeDeps.genomeOps.validate(g, genomeContextFor(v.spec!)).filter((i) => i.severity === 'error');
  expect(issues).toEqual([]);
  return evaluateGenome(realRuntimeDeps, v.spec!, g, { seed: 1, variation });
}

/** Slider-crank: a crank of radius r welded to the flywheel hub at angle th, rod to the piston wrist pin. */
function sliderCrank(r: number, th: number): Genome {
  const sx = 0.3; // spawn x; flywheel axle at world (0, 1), piston pin at (0.95, 1)
  const tip = { x: r * Math.cos(th), y: 1 + r * Math.sin(th) };
  return genome([beam('crank', (r / 2) * Math.cos(th) - sx, (r / 2) * Math.sin(th), r + 0.04, 0.05, { angle: th, density: 200 })], [
    weld('hub', 'mount:output-hub', 'crank', { x: 0, y: 0 }, { x: -r / 2, y: 0 }),
    rod('conrod', 'crank', 'mount:piston-pin', { x: r / 2, y: 0 }, { x: 0, y: 0 }, Math.hypot(0.95 - tip.x, 1 - tip.y)),
  ]);
}

describe('transmission reference solutions', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  it('trans-speed-up: a 3:1 friction-wheel pair (0.51 m / 0.17 m) on a carrier link solves it on every variation', () => {
    const r = check(transSpeedUp, frictionDrive(0.34, 0, 0.68, 0.51, 0.17), 'all');
    expect(r.valid).toBe(true);
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.75);
  }, 120_000);

  it('trans-reduction: a 1:4 friction-wheel pair (0.1 m / 0.4 m) hits the ratio within 1 %', () => {
    const r = check(transReduction, frictionDrive(0.25, 0, 0.5, 0.1, 0.4), 'all');
    expect(r.score.success).toBe(true);
    expect(Math.abs((r.score.metrics.ratio as number) - 0.25)).toBeLessThan(0.0025);
    expect(r.fitness).toBeGreaterThan(0.95);
  }, 120_000);

  it('trans-linear-to-rotary: a slider-crank (0.22 m crank = half the stroke, 0.95 m rod) turns the flywheel continuously', () => {
    const r = check(transLinearToRotary, sliderCrank(0.22, (-83.25 * Math.PI) / 180), 'all');
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.95);
  }, 120_000);

  it('trans-crank-lift: reference placeholder', () => {
    expect(transCrankLift.id).toBe('trans-crank-lift');
  });
});
