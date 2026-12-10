/**
 * Reference solution for the gap-bridge seed: a hand-built pinned king-post truss proves the brief (including the
 * 30 kg weight target) is solvable under the real physics stack, and that a heavier copy of the same truss misses it.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Genome } from '../../core';
import { validateChallenge } from '../../challenge';
import { evaluateGenome, genomeContextFor } from '../../runtime';
import { realRuntimeDeps } from '../../runtime/deps.real';
import { beam, genome, pin, plate } from '../library/transmission/refkit';
import { bridge } from './index';

/** Two 3.48 m deck plates pinned at the deck anchors and to each other, each propped by a strut from a low anchor. */
function kingPost(density: number): Genome {
  const x = (wx: number) => wx - 3.5; // spawn (3.5, 0)
  const L = Math.hypot(3.25, 1.9), ang = Math.atan2(1.9, 3.25);
  const m = { density, friction: 0.8, restitution: 0 };
  return genome([
    plate('A', x(1.76), -0.05, 3.48, 0.1, m), plate('B', x(5.24), -0.05, 3.48, 0.1, { ...m, layer: 1 }),
    beam('sL', x(1.775), -1.05, L, 0.08, { ...m, angle: ang, layer: 2 }), beam('sR', x(5.225), -1.05, L, 0.08, { ...m, angle: Math.PI - ang, layer: 3 }),
  ], [
    pin('jA', 'mount:left-top', 'A', { x: 0, y: 0 }, { x: -1.74, y: 0.05 }),
    pin('jB', 'mount:right-top', 'B', { x: 0, y: 0 }, { x: 1.74, y: 0.05 }),
    pin('jAB', 'A', 'B', { x: 1.74, y: 0 }, { x: -1.74, y: 0 }),
    pin('jsL', 'mount:left-low', 'sL', { x: 0, y: 0 }, { x: -L / 2, y: 0 }),
    pin('jsLA', 'sL', 'A', { x: L / 2, y: 0 }, { x: 1.64, y: -0.05 }),
    pin('jsR', 'mount:right-low', 'sR', { x: 0, y: 0 }, { x: -L / 2, y: 0 }),
    pin('jsRB', 'sR', 'B', { x: L / 2, y: 0 }, { x: -1.64, y: -0.05 }),
  ]);
}

describe('seed reference solutions', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  it('gap-bridge: a 26 kg pinned king-post truss solves it on every variation; the same truss at 39 kg is too heavy', () => {
    const v = validateChallenge(bridge);
    expect(v.ok).toBe(true);
    const ctx = genomeContextFor(v.spec!);
    const light = kingPost(20), heavy = kingPost(30);
    for (const g of [light, heavy]) expect(realRuntimeDeps.genomeOps.validate(g, ctx).filter((i) => i.severity === 'error')).toEqual([]);
    const r = evaluateGenome(realRuntimeDeps, v.spec!, light, { seed: 1, variation: 'all' });
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.95);
    const h = evaluateGenome(realRuntimeDeps, v.spec!, heavy, { seed: 1 });
    expect(h.score.success).toBe(false);
    expect(h.fitness).toBeGreaterThan(0.9);
  }, 180_000);
});
