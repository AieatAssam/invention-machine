/**
 * Reference solutions: hand-built genomes proving that civil briefs whose evolution is slow are solvable under the
 * real physics stack (and that the scoring rewards the textbook design).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ChallengeSpec, Genome, JointGene, PartGene } from '../../../core';
import { validateChallenge } from '../../../challenge';
import { evaluateGenome, genomeContextFor } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { beam, genome, member, pin, plate, weld } from '../transmission/refkit';
import { civilCantilever, civilDeployableBridge, civilEvenPads, civilFoldingMast, civilImpactBarrier, civilLightTower, civilOffCentreLoad, civilUnevenGap } from './index';

function check(spec: ChallengeSpec, g: Genome, variation: number | 'all' = 0, difficulty?: string) {
  const v = validateChallenge(spec);
  expect(v.ok).toBe(true);
  const issues = realRuntimeDeps.genomeOps.validate(g, genomeContextFor(v.spec!)).filter((i) => i.severity === 'error');
  expect(issues).toEqual([]);
  return evaluateGenome(realRuntimeDeps, v.spec!, g, { seed: 1, variation, difficulty });
}

/** Pinned A-frame under deck lug 4 (footings 2 and 3) plus a pinned prop from footing 1 to deck lug 2. */
function aFrame(density = 60): Genome {
  const sp = { x: 0, y: 0.6 };
  const g1 = { x: -1.2, y: 0.06 }, g2 = { x: 0, y: 0.06 }, g3 = { x: 1.2, y: 0.06 }, d2 = { x: -0.7, y: 1.2 }, d4 = { x: 0.7, y: 1.2 };
  const m1 = member('m1', g2, d4, sp, 0.05, { density }), m2 = member('m2', g3, d4, sp, 0.05, { density, layer: 1 }), m3 = member('m3', g1, d2, sp, 0.05, { density });
  return genome([m1.part, m2.part, m3.part], [
    pin('a1', 'mount:ground-2', 'm1', m1.ma, m1.a), pin('b1', 'm1', 'mount:deck-4', m1.b, m1.mb),
    pin('a2', 'mount:ground-3', 'm2', m2.ma, m2.a), pin('b2', 'm2', 'mount:deck-4', m2.b, m2.mb),
    pin('a3', 'mount:ground-1', 'm3', m3.ma, m3.a), pin('b3', 'm3', 'mount:deck-2', m3.b, m3.mb),
  ]);
}

/** A 2.9 m column welded to the middle anchor with a 0.6 m cap plate (≈ 7 kg). */
function tColumn(): Genome {
  const L = 2.92; // spawn (0, 1.5); column from y = 0.06 to 2.98, plate top at 3.04
  return genome([beam('col', 0, 0.06 + L / 2 - 1.5, L, 0.05, { angle: Math.PI / 2, density: 40 }), plate('top', 0, 1.51, 0.6, 0.06, { density: 40 })], [
    weld('base', 'mount:base-mid', 'col', { x: 0, y: 0 }, { x: -L / 2, y: 0 }),
    weld('cap', 'col', 'top', { x: L / 2, y: 0 }, { x: 0, y: -0.03 }),
  ]);
}

/**
 * Two 1.1 m leaves stowed upright (overlapping, jointed so they do not collide): a position servo at the edge hinge
 * lowers leaf A to horizontal, then a servo at the leaf hinge unfolds leaf B 180° over the top to the far bank.
 */
function foldingBridge(): Genome {
  const sp = { x: -0.6, y: 0.6 }, X = -0.035, y0 = 0.045, L = 1.1; // hinge pin 1.5 cm below the mount: a low deck lip
  const leaf = (id: string, layer: number) => beam(id, X - sp.x, y0 + L / 2 - sp.y, L + 0.02, 0.04, { angle: Math.PI / 2, density: 120, layer });
  return genome([leaf('A', 0), leaf('B', 1)], [
    pin('hA', 'mount:hinge-edge', 'A', { x: X, y: y0 - 0.06 }, { x: -L / 2, y: 0 }, { limits: [-Math.PI / 2, 0], motor: { mode: 'position', maxTorque: 1500, maxSpeed: 1, controller: 'cA' } }),
    pin('hB', 'A', 'B', { x: L / 2, y: 0 }, { x: L / 2, y: 0 }, { limits: [-Math.PI, 0], motor: { mode: 'position', maxTorque: 1500, maxSpeed: 1, controller: 'cB' } }),
  ], {
    controllers: [
      { id: 'cA', kind: 'sequence', loop: false, steps: [{ duration: 0.3, value: 1 }, { duration: 30, value: -1 }] },
      { id: 'cB', kind: 'sequence', loop: false, steps: [{ duration: 2.5, value: 1 }, { duration: 30, value: -1 }] },
    ],
  });
}

/**
 * Uneven gap: a single 3.6 m deck welded to the two high/low deck anchors (a slope down to the low bank), a 1.4 m
 * horizontal sill welded to the low-bank deck anchor, and a 0.5 m stop plate on the sill at x = -1.2 m. The rolling
 * wheel comes to rest against the plate (about x = -0.7 m, inside the left-bank target); the block stays on the deck.
 * Needs the build envelope to reach x = -1.5 m (see unevenGap.ts).
 */
function unevenBridge(): Genome {
  const spawn = { x: 1.75, y: 0 }, D = 120, SX = -1.2, HBX = -1.4;
  const deck = member('deck', { x: 0, y: 0 }, { x: 3.5, y: 1 }, spawn, 0.1, { density: D });
  const sill = beam('sill', (HBX / 2) - spawn.x, 0.05, -HBX, 0.1, { density: D });
  const stop = plate('stop', SX - spawn.x, 0.35, 0.1, 0.5, { density: D });
  return genome([deck.part, sill, stop], [
    weld('deck-left', 'mount:left-deck', 'deck', deck.ma, deck.a),
    weld('deck-right', 'deck', 'mount:right-deck', deck.b, deck.mb),
    weld('sill-weld', 'mount:left-deck', 'sill', { x: 0, y: 0 }, { x: -HBX / 2, y: -0.05 }),
    weld('stop-weld', 'sill', 'stop', { x: SX - HBX / 2, y: 0.05 }, { x: 0, y: -0.25 }),
  ]);
}

/**
 * Crash cushion: a 0.9 m stroke ram (0.7 x 0.3 m, polished face) slides on a short rail that is welded to a post on
 * anchor C. The rail starts 0.33 m behind the ram face, so the boulder meets only the ram. A damped slide
 * (c = 900 N·s/m, k = 200 N/m) takes the boulder's energy over the stroke, and the barrier stays anchored (about 8 cm
 * of COM shift). Until 2026-12-11 the ram was 0.4 x 0.4 m: the boulder then stopped only ~2 mm short of the rail's
 * front end, and with the tightened contacts it struck it (321 m/s² spike, instruments broken on 3 of 4 variations,
 * measured). The 0.7 m ram moves the rail end back 0.15 m.
 */
function cushionBarrier(): Genome {
  const spawn = { x: 0.5, y: 0.7 }, D = 20, RY = 0.12, RT = 0.08, RW = 0.7, RH = 0.3, RAMX = -0.2, PX = 1.2, STROKE = 0.9;
  const b = (x: number, y: number) => ({ x: x - spawn.x, y: y - spawn.y });
  const rearX = RAMX + RW / 2 - 0.02, railLen = PX - rearX, railCX = (PX + rearX) / 2;
  const post = beam('post', b(PX, 0.62).x, b(PX, 0.62).y, 1.0, 0.1, { angle: Math.PI / 2, density: D });
  const rail = beam('rail', b(railCX, RY).x, b(railCX, RY).y, railLen, RT, { density: D });
  const ram = plate('ram', b(RAMX, RY + RT / 2 + RH / 2).x, b(RAMX, RY + RT / 2 + RH / 2).y, RW, RH, { density: D, friction: 0.05, restitution: 0 });
  const slide: JointGene = {
    id: 'slide', kind: 'prismatic', a: { part: 'rail' }, b: { part: 'ram' }, anchorA: { x: rearX - railCX, y: RT / 2 }, anchorB: { x: RW / 2 - 0.02, y: -RH / 2 },
    axis: { x: 1, y: 0 }, limits: [0, STROKE], stiffness: 200, damping: 900, restPosition: 0,
  } as JointGene;
  return genome([post, rail, ram], [
    weld('post-base', 'mount:anchor-c', 'post', { x: 0, y: 0 }, { x: -0.5, y: 0 }),
    weld('rail-post', 'post', 'rail', { x: -0.5, y: 0 }, { x: railLen / 2, y: 0 }),
    slide,
  ]);
}

/**
 * Sprung-leg frame for civil-even-pads: a 2.8 m top plate at 1.0 m on four slim plate legs. Each leg stands on its pad
 * (tops at 8, 13, 5 and 10 cm) and is joined to the top by a vertical prismatic joint with k = 5000 N/m and
 * c = 500 N·s/m. The legs stop 1.2 cm above their pads so the 1 cm pad jitter never overlaps them at build. The
 * prismatic joint (not a plain spring) keeps every foot laterally tied to the frame, so the frame cannot walk off the
 * pads. A welded frame on four uneven pads would rest on two or three pads only.
 */
function sprungLegFrame(): Genome {
  const SP = 0.6, H = 1.0, K = 5000, C = 500, GAP = 0.012, PAD_X = [-1.2, -0.4, 0.4, 1.2], PAD_TOP = [0.08, 0.13, 0.05, 0.10];
  const parts: PartGene[] = [plate('top', 0, H - SP, 2.8, 0.1, { density: 40, friction: 0.8 })];
  const joints: JointGene[] = [];
  PAD_X.forEach((x, i) => {
    const bottom = PAD_TOP[i] + GAP, anchor = H - 0.05, len = anchor - bottom;
    parts.push(plate(`leg${i + 1}`, x, bottom + len / 2 - SP, 0.1, len, { density: 40, friction: 0.8 }));
    joints.push({
      id: `slide${i + 1}`, kind: 'prismatic', a: { part: 'top' }, b: { part: `leg${i + 1}` }, anchorA: { x, y: -0.05 }, anchorB: { x: 0, y: len / 2 },
      axis: { x: 0, y: 1 }, limits: [-0.5, 0.5], stiffness: K, damping: C, restPosition: 0,
    } as unknown as JointGene);
  });
  return genome(parts, joints);
}

/** Cantilever shelf: one 3.4 m beam welded to the high face anchor, lying at 1.0 m so the blocks land on it. */
function cantileverShelf(): Genome {
  const spawn = { x: 1.2, y: 0.4 }, L = 3.4, X0 = 0.06, Y = 1.0;
  return genome([beam('shelf', X0 + L / 2 - spawn.x, Y - spawn.y, L, 0.1, { density: 40 })], [
    weld('root', 'mount:face-high', 'shelf', { x: 0, y: 0 }, { x: -L / 2, y: 0 }),
  ]);
}

/**
 * Telescoping mast: a 0.82 m outer tube welded to a crossbar on both base anchors, and a 0.8 m inner tube that slides on
 * a prismatic joint driven by a velocity motor (signal 0.3 of 3 m/s, then hold, then reverse). The inner tube rises
 * 1.7 m (top 2.6 m) and folds back to its stowed position (top 0.9 m) inside the stowage box.
 */
function telescopingMast(): Genome {
  const spawn = { x: 0, y: 0.45 }, D = 40;
  const cross = plate('cross', 0 - spawn.x, 0.06 - spawn.y, 0.7, 0.04, { density: D });
  const outer = beam('outer', 0 - spawn.x, 0.49 - spawn.y, 0.82, 0.1, { angle: Math.PI / 2, density: D });
  const inner = beam('inner', 0 - spawn.x, 0.5 - spawn.y, 0.8, 0.06, { angle: Math.PI / 2, density: D });
  const slide = {
    id: 'slide', kind: 'prismatic', a: { part: 'outer' }, b: { part: 'inner' }, anchorA: { x: 0.01, y: 0 }, anchorB: { x: 0, y: 0 }, axis: { x: 1, y: 0 },
    limits: [0, 1.7], motor: { mode: 'velocity', maxTorque: 300, maxSpeed: 3, controller: 'lift' },
  } as JointGene;
  return genome([cross, outer, inner], [
    weld('base-left', 'mount:base-left', 'cross', { x: 0, y: 0 }, { x: -0.35, y: 0 }),
    weld('base-right', 'mount:base-right', 'cross', { x: 0, y: 0 }, { x: 0.35, y: 0 }),
    weld('outer-base', 'cross', 'outer', { x: 0, y: 0.02 }, { x: -0.41, y: 0 }),
    slide,
  ], {
    controllers: [{ id: 'lift', kind: 'sequence', loop: false, steps: [{ duration: 1.9, value: 0.3 }, { duration: 1.5, value: 0 }, { duration: 3.0, value: -0.5 }] }],
  });
}

describe('civil reference solutions', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  it('civil-off-centre-load: a pinned A-frame plus prop (3 members, ~11 kg) keeps the deck level on every variation', () => {
    const r = check(civilOffCentreLoad, aFrame(), 'all');
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.95);
  }, 120_000);

  it('civil-off-centre-load: a lone pinned post is a hinge and does not solve it', () => {
    const sp = { x: 0, y: 0.6 };
    const m = member('post', { x: 1.2, y: 0.06 }, { x: 1.4, y: 1.2 }, sp, 0.06, { density: 100 });
    const r = check(civilOffCentreLoad, genome([m.part], [pin('a', 'mount:ground-3', 'post', m.ma, m.a), pin('b', 'post', 'mount:deck-5', m.b, m.mb)]));
    expect(r.score.success).toBe(false);
    expect(r.fitness).toBeLessThan(0.5);
  }, 120_000);

  it('civil-light-tower: a welded T-column catches and holds the cap on every variation', () => {
    const r = check(civilLightTower, tColumn(), 'all');
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.9);
  }, 120_000);

  it('civil-deployable-bridge: a two-leaf folding bridge unfolds across the 2 m gap and carries the wheel', () => {
    const r = check(civilDeployableBridge, foldingBridge(), 'all');
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.85); // the slowest wheel variation stops early on the far bank (partial progress)
    // the same 2.2 m bridge cannot span the original 3 m brief (kept as the "wide-gap" level)
    expect(check(civilDeployableBridge, foldingBridge(), 0, 'wide-gap').score.success).toBe(false);
  }, 120_000);

  it('civil-uneven-gap: a sloped deck with a sill and stop plate on the low bank carries the wheel to the low bank and holds the block', () => {
    const r = check(civilUnevenGap, unevenBridge(), 'all');
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.8);
  }, 120_000);

  it('civil-impact-barrier: a damped sliding ram on an anchored rail stops the 80 kg boulder before the vase on every variation', () => {
    const r = check(civilImpactBarrier, cushionBarrier(), 'all');
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.85);
  }, 120_000);

  it('civil-cantilever: a single welded shelf off the high face anchor catches all four blocks', () => {
    const r = check(civilCantilever, cantileverShelf(), 'all');
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.9);
  }, 120_000);

  it('civil-folding-mast: a motor-driven telescoping mast reaches 2.5 m and folds back into the stowage box', () => {
    const r = check(civilFoldingMast, telescopingMast(), 'all');
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.95);
  }, 120_000);

  it('civil-even-pads: four sprung plate legs under a level top share the 100 kg slab over the uneven pads on every variation', () => {
    const r = check(civilEvenPads, sprungLegFrame(), 'all');
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.9);
  }, 120_000);

  it('civil-even-pads: a do-nothing machine (no parts) does not solve it', () => {
    const v = validateChallenge(civilEvenPads);
    expect(v.ok).toBe(true);
    const r = evaluateGenome(realRuntimeDeps, v.spec!, genome([], []), { seed: 1, variation: 0 });
    expect(r.score.success).toBe(false);
  }, 120_000);
});
