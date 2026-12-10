/**
 * Reference solution: a hand-built hoist proving that the awkward-bracket lift is solvable under the real physics
 * stack (a two-point sling keeps the off-centre load level; a single-point lift tips it).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Genome } from '../../../core';
import { validateChallenge } from '../../../challenge';
import { evaluateGenome, genomeContextFor } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { beam, genome, pin, rod } from '../transmission/refkit';
import { irregularLift } from './index';

/**
 * A motorised arm on the pillar anchor carries a spreader bar at its tip; two rods sling the spreader to both lifting
 * eyes. The shoulder turns +0.7 rad/s for 1.5 s while the wrist counter-rotates, so the spreader (and the bracket)
 * stays level; both servos then hold.
 */
function spreaderHoist(): Genome {
  const sp = { x: 0.6, y: 1.2 }, A = { x: 0, y: 0.63 }, T = { x: 1.45, y: 0.95 };
  const L = Math.hypot(T.x - A.x, T.y - A.y), ang = Math.atan2(T.y - A.y, T.x - A.x), mid = { x: (A.x + T.x) / 2, y: (A.y + T.y) / 2 };
  const loc = (p: { x: number; y: number }) => {
    const dx = p.x - mid.x, dy = p.y - mid.y;
    return { x: dx * Math.cos(ang) + dy * Math.sin(ang), y: -dx * Math.sin(ang) + dy * Math.cos(ang) };
  };
  const servo = (controller: string) => ({ motor: { mode: 'velocity', maxTorque: 500, maxSpeed: 1, controller } });
  return genome([
    beam('arm', mid.x - sp.x, mid.y - sp.y, L, 0.06, { angle: ang, density: 60 }),
    beam('spreader', T.x - sp.x, T.y - sp.y, 0.8, 0.06, { density: 60, layer: 1 }),
  ], [
    pin('shoulder', 'mount:anchor', 'arm', { x: 0, y: 0 }, loc(A), servo('up')),
    pin('wrist', 'arm', 'spreader', loc(T), { x: 0, y: 0 }, servo('level')),
    rod('sling-l', 'spreader', 'mount:eye-left', { x: -0.3, y: 0 }, { x: 0, y: 0 }, 0.81),
    rod('sling-r', 'spreader', 'mount:eye-right', { x: 0.3, y: 0 }, { x: 0, y: 0 }, 0.81),
  ], {
    controllers: [
      { id: 'up', kind: 'sequence', loop: false, steps: [{ duration: 1.5, value: 0.7 }, { duration: 30, value: 0 }] },
      { id: 'level', kind: 'sequence', loop: false, steps: [{ duration: 1.5, value: -0.7 }, { duration: 30, value: 0 }] },
    ],
  });
}

describe('handling reference solutions', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  it('handling-irregular-lift: a levelled spreader hoist slung from both lifting eyes holds the bracket on every variation', () => {
    const v = validateChallenge(irregularLift);
    expect(v.ok).toBe(true);
    const g = spreaderHoist();
    expect(realRuntimeDeps.genomeOps.validate(g, genomeContextFor(v.spec!)).filter((i) => i.severity === 'error')).toEqual([]);
    const r = evaluateGenome(realRuntimeDeps, v.spec!, g, { seed: 1, variation: 'all' });
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.85);
  }, 120_000);
});
