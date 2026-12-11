/**
 * Reference solutions for the seed challenges, proving each brief is solvable under the real physics stack:
 *  - gap-bridge: a hand-built pinned king-post truss with diagonals (inside the 30 kg weight target); a heavier copy misses it;
 *  - crate-lift: a counterbalanced jib on the crane-mast pivot slung from the crate's lifting eye; the same jib without
 *    its counterweight stalls (the default level's 200 N·m motor limit is below the bare arm's ≈ 210 N·m need).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Genome } from '../../core';
import { validateChallenge } from '../../challenge';
import { evaluateGenome, genomeContextFor } from '../../runtime';
import { realRuntimeDeps } from '../../runtime/deps.real';
import { beam, genome, pin, plate, weld } from '../library/transmission/refkit';
import { bridge, crateLift } from './index';

/**
 * Two 3.48 m deck plates pinned at the deck anchors and to each other, each propped by a 6 cm strut from a low anchor to
 * mid-span and by a 4 cm diagonal from the same anchor to the outer third of its plate (x = 1.2 / 5.8 m).
 * Reworked 2026-12-11 after the contact tightening: the earlier truss had no diagonals and 8 cm struts (same 26 kg). It
 * took the 150 kg block's landing at up to 21.0 kN in one pin (variation 2), over the 20 kN limit, because the block no
 * longer sinks ~1.5 cm into the deck and the impact arrives in a single step. The diagonals give the landing load a
 * second path to the ground: 9.5-15.6 kN over the five runs (nominal + 4 variations), measured.
 */
function kingPost(density: number): Genome {
  const x = (wx: number) => wx - 3.5; // spawn (3.5, 0)
  const L = Math.hypot(3.25, 1.9), ang = Math.atan2(1.9, 3.25);
  const dX = 1.2 - 0.15, dL = Math.hypot(dX, 1.9), dAng = Math.atan2(1.9, dX); // diagonal from a low anchor to x = 1.2 (5.8)
  const m = { density, friction: 0.8, restitution: 0 };
  return genome([
    plate('A', x(1.76), -0.05, 3.48, 0.1, m), plate('B', x(5.24), -0.05, 3.48, 0.1, { ...m, layer: 1 }),
    beam('sL', x(1.775), -1.05, L, 0.06, { ...m, angle: ang, layer: 2 }), beam('sR', x(5.225), -1.05, L, 0.06, { ...m, angle: Math.PI - ang, layer: 3 }),
    beam('dL', x((0.15 + 1.2) / 2), -1.05, dL, 0.04, { ...m, angle: dAng, layer: 3 }), beam('dR', x((6.85 + 5.8) / 2), -1.05, dL, 0.04, { ...m, angle: Math.PI - dAng, layer: 2 }),
  ], [
    pin('jA', 'mount:left-top', 'A', { x: 0, y: 0 }, { x: -1.74, y: 0.05 }),
    pin('jB', 'mount:right-top', 'B', { x: 0, y: 0 }, { x: 1.74, y: 0.05 }),
    pin('jAB', 'A', 'B', { x: 1.74, y: 0 }, { x: -1.74, y: 0 }),
    pin('jsL', 'mount:left-low', 'sL', { x: 0, y: 0 }, { x: -L / 2, y: 0 }),
    pin('jsLA', 'sL', 'A', { x: L / 2, y: 0 }, { x: 1.64, y: -0.05 }),
    pin('jsR', 'mount:right-low', 'sR', { x: 0, y: 0 }, { x: -L / 2, y: 0 }),
    pin('jsRB', 'sR', 'B', { x: L / 2, y: 0 }, { x: -1.64, y: -0.05 }),
    pin('jdL', 'mount:left-low', 'dL', { x: 0, y: 0 }, { x: -dL / 2, y: 0 }),
    pin('jdLA', 'dL', 'A', { x: dL / 2, y: 0 }, { x: 1.2 - 1.76, y: -0.05 }),
    pin('jdR', 'mount:right-low', 'dR', { x: 0, y: 0 }, { x: -dL / 2, y: 0 }),
    pin('jdRB', 'dR', 'B', { x: dL / 2, y: 0 }, { x: 5.8 - 5.24, y: -0.05 }),
  ]);
}

/**
 * Crate-lift jib: a beam pinned on the mast pivot P (5.15, 1.35) and to the lifting eye E (4.4, 0.65), driven
 * clockwise at 0.6 rad/s by a 200 N·m motor; with `counterweight` kg welded 0.3 m behind the pivot. The jib swings
 * the crate up over the mast and presses it onto the deck (the stalled motor holds it there).
 */
function jib(counterweight: number): Genome {
  const sp = { x: 2, y: 0.8 };
  const P = { x: 5.15 - sp.x, y: 1.35 - sp.y }, E = { x: 4.4 - sp.x, y: 0.65 - sp.y };
  const r = Math.hypot(E.x - P.x, E.y - P.y), u = { x: (E.x - P.x) / r, y: (E.y - P.y) / r };
  const d = counterweight > 0 ? 0.3 : 0, rad = 0.08;
  const arm = beam('arm', P.x + (u.x * (r - d)) / 2, P.y + (u.y * (r - d)) / 2, r + d + 0.02, 0.05, { angle: Math.atan2(u.y, u.x), density: 30 });
  const pivot = pin('pivot', 'mount:post-pivot', 'arm', { x: 0, y: 0 }, { x: -(r - d) / 2, y: 0 }, { motor: { mode: 'velocity', maxTorque: 200, maxSpeed: 0.6, controller: 'drive' } });
  const parts = [arm], joints = [pivot, pin('eye', 'arm', 'mount:crate-eye', { x: (r + d) / 2, y: 0 }, { x: 0, y: 0 })];
  if (counterweight > 0) {
    parts.push({ id: 'cw', kind: 'weight', x: P.x - u.x * d, y: P.y - u.y * d, angle: 0, radius: rad, density: counterweight / (Math.PI * rad * rad), friction: 0.5, restitution: 0, layer: 1 } as Genome['parts'][number]);
    joints.push(weld('w', 'arm', 'cw', { x: -(r + d) / 2, y: 0 }));
  }
  return genome(parts, joints, { controllers: [{ id: 'drive', kind: 'constant', value: -1 }] });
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

  it('crate-lift: a counterbalanced jib on the mast pivot swings the crate onto the deck on every variation; the bare jib stalls', () => {
    const v = validateChallenge(crateLift);
    expect(v.ok).toBe(true);
    const ctx = genomeContextFor(v.spec!);
    const good = jib(25), bare = jib(0);
    for (const g of [good, bare]) expect(realRuntimeDeps.genomeOps.validate(g, ctx).filter((i) => i.severity === 'error')).toEqual([]);
    const r = evaluateGenome(realRuntimeDeps, v.spec!, good, { seed: 1, variation: 'all' });
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.9);
    const b = evaluateGenome(realRuntimeDeps, v.spec!, bare, { seed: 1 });
    expect(b.score.success).toBe(false);
    expect(b.score.metrics.peakHeight as number).toBeLessThan(1);
    // the jib is out of reach of the original brief (tall-platform level)
    const t = evaluateGenome(realRuntimeDeps, v.spec!, good, { seed: 1, difficulty: 'tall-platform' });
    expect(t.score.success).toBe(false);
  }, 180_000);
});
