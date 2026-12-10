/**
 * Hand-built reference solutions: proof that automation challenges which evolution only climbs (within an
 * interactive budget) are genuinely solvable with the real physics. Each genome is written in WORLD coordinates and
 * shifted into the machine build frame (relative to `build.spawn`); each test checks the genome is valid, evaluates the
 * NOMINAL challenge (variation 0, seed 1) and asserts success plus a fitness floor.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ChallengeSpec, ControllerGene, Genome, JointGene, PartGene } from '../../../core';
import { evaluateGenome, genomeContextFor } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { corner, spacing } from './index';

const MAT = { density: 20, friction: 0.9, restitution: 0.05, layer: 0 };

/** Build a genome from parts given in WORLD coordinates. */
function machine(spec: ChallengeSpec, id: string, parts: PartGene[], joints: JointGene[], controllers: ControllerGene[]): Genome {
  const { x: sx, y: sy } = spec.build.spawn;
  return {
    formatVersion: 1, id,
    parts: parts.map((p) => ({ ...p, x: p.x - sx, y: p.y - sy })),
    joints, gears: [], sensors: [], controllers,
    lineage: { parents: [], generation: 0, operator: 'manual' },
  };
}

/** Open-loop schedule: the value flips sign at every edge time (s), starting from `first`, and holds after the last. */
function flips(edges: number[], first: number): { duration: number; value: number }[] {
  const steps: { duration: number; value: number }[] = [];
  let t = 0, v = first;
  for (const e of edges) { steps.push({ duration: +(e - t).toFixed(3), value: v }); t = e; v = -v; }
  steps.push({ duration: 30, value: v });
  return steps;
}

function run(spec: ChallengeSpec, g: Genome) {
  const issues = realRuntimeDeps.genomeOps.validate(g, genomeContextFor(spec)).filter((i) => i.severity === 'error');
  expect(issues).toEqual([]);
  const r = evaluateGenome(realRuntimeDeps, spec, g, { seed: 1 });
  expect(r.valid).toBe(true);
  expect(r.score.success).toBe(true);
  return r;
}

/**
 * Two-pin escapement. A portal frame (beam welded to the overhead mount, strut welded to the lower gate mount) carries
 * two vertical pins on position-servo sliders above the track: B at x = 3.34 m (the stop) and A one ball diameter
 * upstream. B down / A up lets the next ball roll against B; A down (into the gap behind it) / B up releases exactly
 * that ball. The open-loop schedule lets ball 1 run straight through, holds the bunch behind it and releases one ball
 * per 1.5 s beat so each reaches the pit on its takt (the run-down from B takes ≈ 1.3 s).
 */
function spacingRef(): Genome {
  const XB = 3.34, PW = 0.04, XA = XB - PW - 0.165;
  const trackY = (x: number) => 1.25 - Math.tan(0.12) * (x - 1.5);
  const fx0 = 1.6, fc = (fx0 + XB + 0.04) / 2, fL = XB + 0.08 - fx0;
  const pin = (id: string, x: number): PartGene => ({ id, kind: 'plate', ...MAT, friction: 0.3, restitution: 0, x, y: 1.95, angle: 0, width: PW, height: 0.9 });
  const slider = (id: string, pinId: string, x: number, ctrl: string): JointGene => ({
    id, kind: 'prismatic', a: { part: 'frame' }, b: { part: pinId }, anchorA: { x: x - fc, y: -0.01 }, anchorB: { x: 0, y: 0.44 },
    axis: { x: 0, y: -1 }, limits: [0, 1.5 - (trackY(x) + 0.03)], motor: { mode: 'position', maxTorque: 40, maxSpeed: 4, controller: ctrl },
  });
  return machine(spacing, 'spacing-ref', [
    { id: 'frame', kind: 'beam', ...MAT, x: fc, y: 2.4, angle: 0, length: fL, thickness: 0.06 },
    pin('pinA', XA),
    { id: 'strut', kind: 'beam', ...MAT, x: 2.4, y: 1.96, angle: Math.PI / 2, length: 0.88, thickness: 0.05 },
    pin('pinB', XB),
  ], [
    { id: 'fix', kind: 'weld', a: { mount: 'frame' }, b: { part: 'frame' }, anchorA: { x: 0, y: 0 }, anchorB: { x: fx0 - fc, y: 0 } },
    { id: 'st1', kind: 'weld', a: { mount: 'gate-lower' }, b: { part: 'strut' }, anchorA: { x: 0, y: 0.03 }, anchorB: { x: -0.43, y: 0 } },
    { id: 'st2', kind: 'weld', a: { part: 'frame' }, b: { part: 'strut' }, anchorA: { x: 2.4 - fc, y: -0.02 }, anchorB: { x: 0.42, y: 0 } },
    slider('sA', 'pinA', XA, 'cA'),
    slider('sB', 'pinB', XB, 'cB'),
  ], [
    // −1 = pin up (open), +1 = pin down (closed)
    { id: 'cB', kind: 'sequence', loop: false, steps: flips([3.22, 4.25, 5.0, 5.75, 6.5, 7.5, 8.25, 8.65, 9.4, 10.5], -1) },
    { id: 'cA', kind: 'sequence', loop: false, steps: flips([4.15, 5.0, 5.7, 6.5, 7.45, 8.25], -1) },
  ]);
}

/** A convex polygon part (vertices given in WORLD coordinates; the part origin is put at the area centroid). */
function polygon(id: string, pts: { x: number; y: number }[], extra: Partial<PartGene>): PartGene {
  let a2 = 0, cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length], c = p.x * q.y - q.x * p.y;
    a2 += c; cx += (p.x + q.x) * c; cy += (p.y + q.y) * c;
  }
  const o = { x: cx / (3 * a2), y: cy / (3 * a2) };
  return { id, kind: 'polygon', ...MAT, x: o.x, y: o.y, angle: 0, vertices: pts.map((p) => ({ x: p.x - o.x, y: p.y - o.y })), ...extra } as PartGene;
}

/**
 * Slide and pusher. A triangular wedge (a 45° slide from ledge height down to the floor) is built 1.5 m above its
 * final place and simply drops beside the ledge (a slack rope to a post on the tower keeps the machine connected; it
 * is not tied to a ground mount directly, because a part jointed to a ground mount does not collide with terrain).
 * A run-out flap hinged on the slide face falls outward onto the floor, turning the 45° slide into a 24° run-out.
 * A slider on the gantry carries a gravity-hinged leg that drops behind the parcel and pushes it slowly over the
 * edge; the parcel slides down, off the flap onto the pad and stops intact. (Sensitive: the 6 N·s crack limit leaves
 * little margin; nearby frictions / hinge heights tumble the parcel and crack it.)
 */
function cornerRef(): Genome {
  const DY = 1.5, WL = 2.03, WX = 3.2, WH = 1.18, slope = WH / (WX - WL), HH = 0.4, LF = 0.8, FT = 0.04, LL = 0.25;
  const wedge = polygon('wedge', [{ x: WL, y: DY }, { x: WX, y: DY }, { x: WL, y: DY + WH }], { friction: 1.2, restitution: 0 });
  const n = { x: Math.sin(Math.atan(slope)), y: Math.cos(Math.atan(slope)) };
  const hinge = { x: WL + (WH - HH) / slope - 0.004 * n.x, y: DY + HH - 0.004 * n.y };
  const fa = Math.PI / 2 - 0.15;
  const ropeEnd = { x: WL + 0.06, y: DY + 1.05 };
  return machine(corner, 'corner-ref', [
    wedge,
    { id: 'flap', kind: 'plate', ...MAT, friction: 0.5, restitution: 0, layer: 1, x: hinge.x + (LF / 2) * Math.cos(fa), y: hinge.y + (LF / 2) * Math.sin(fa), angle: fa, width: LF, height: FT },
    { id: 'post', kind: 'beam', ...MAT, density: 30, x: 2.9, y: 1.7, angle: Math.PI / 2, length: 0.2, thickness: 0.04 },
    { id: 'slider', kind: 'beam', ...MAT, density: 30, x: 1.0, y: 1.9, angle: -Math.PI / 2, length: 0.8, thickness: 0.04 },
    { id: 'leg', kind: 'beam', ...MAT, density: 30, friction: 0.3, layer: 1, x: 1.0 + LL / 2, y: 1.52, angle: 0, length: LL, thickness: 0.04 },
  ], [
    { id: 'flap-hinge', kind: 'revolute', a: { part: 'wedge' }, b: { part: 'flap' }, anchorA: { x: hinge.x - wedge.x, y: hinge.y - wedge.y }, anchorB: { x: -LF / 2 + 0.001, y: 0 }, limits: [-2.4, 0] },
    { id: 'post-fix', kind: 'weld', a: { mount: 'tower' }, b: { part: 'post' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.1, y: 0 } },
    { id: 'tether', kind: 'distance', rope: true, a: { part: 'post' }, b: { part: 'wedge' }, anchorA: { x: 0, y: 0 }, anchorB: { x: ropeEnd.x - wedge.x, y: ropeEnd.y - wedge.y }, length: Math.hypot(ropeEnd.x - 2.9, ropeEnd.y - 1.7) },
    { id: 'slide', kind: 'prismatic', a: { mount: 'gantry' }, b: { part: 'slider' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.4, y: 0 }, axis: { x: 1, y: 0 }, limits: [0, 1.3],
      motor: { mode: 'position', maxTorque: 120, maxSpeed: 0.25, controller: 'push' } },
    { id: 'knee', kind: 'revolute', a: { part: 'slider' }, b: { part: 'leg' }, anchorA: { x: 0.38, y: 0 }, anchorB: { x: -LL / 2, y: 0 }, limits: [-Math.PI / 2, 0] },
  ], [{ id: 'push', kind: 'sequence', loop: false, steps: [{ duration: 1.5, value: -1 }, { duration: 30, value: 1 }] }]);
}

describe('automation reference solutions (hand-built genomes)', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  it('auto-spacing: a two-pin escapement meters the bunched balls onto the 1.5 s takt (solved)', () => {
    const r = run(spacing, spacingRef());
    expect(r.score.metrics.delivered).toBe(6);
    expect(r.fitness).toBeGreaterThan(0.8);
  }, 60_000);

  it('auto-corner: a dropped wedge slide with a run-out flap and a slow pusher deliver the parcel intact (solved)', () => {
    const r = run(corner, cornerRef());
    expect(r.score.metrics.resting).toBeGreaterThan(5);
    expect(r.fitness).toBeGreaterThan(0.9);
  }, 60_000);
});
