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
import { assemble, corner, counter, elevator, feeder, orient, spacing } from './index';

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

/**
 * Lever tippers. In each bay a 0.4 m lever stands on the slot pivot mount (pointing straight up at the start, passing
 * through the bench because it is jointed to a ground mount). A constant velocity command turns it clockwise: it sweeps
 * down to the right through the bench, comes up under the blank's end on the left, lifts it and stands it against the
 * fence, then stalls pressed against the standing blank.
 */
function orientRef(): Genome {
  const L = 0.4;
  const parts: PartGene[] = [], joints: JointGene[] = [];
  [1.3, 2.3, 3.3].forEach((f, i) => {
    const px = f - 0.155, py = 0.01;
    parts.push({ id: `lever${i + 1}`, kind: 'beam', ...MAT, friction: 0.6, restitution: 0, x: px, y: py + L / 2 - 0.01, angle: Math.PI / 2, length: L, thickness: 0.03 });
    joints.push({ id: `pivot${i + 1}`, kind: 'revolute', a: { mount: `slot-${i + 1}` }, b: { part: `lever${i + 1}` }, anchorA: { x: 0, y: 0 }, anchorB: { x: -L / 2 + 0.01, y: 0 },
      motor: { mode: 'velocity', maxTorque: 10, maxSpeed: 1.5, controller: 'turn' } });
  });
  return machine(orient, 'orient-ref', parts, joints, [{ id: 'turn', kind: 'constant', value: -1 }]);
}

/** The same levers with no drive: gravity lets them flop over but nothing stands the blanks up. */
function orientNaive(): Genome {
  const g = orientRef();
  return { ...g, id: 'orient-naive', joints: g.joints.map((j) => ({ ...j, motor: undefined })), controllers: [] };
}

/**
 * Ram lift. A vertical ram on a position-servo slider on the pit-floor drive mount is pinned at its top to the pin
 * mount on the carriage's hanger lug (the carriage sits tilted 0.15 rad towards the shelf). A looping 1.8 s down /
 * 1.2 s up schedule, in step with the 3 s arrivals, raises each can 0.6 m so it rolls off onto the shelf and is back
 * down before the next can arrives.
 */
function elevatorRef(driven = true): Genome {
  const ca = -0.15, M = { x: 1.37 + 0.195 * Math.sin(ca), y: -0.04 - 0.195 * Math.cos(ca) }; // carriage pin mount (world)
  const X = 1.341, top = -0.262, bot = -0.61, L = top - bot, cy = (top + bot) / 2;
  const tip = { x: X, y: top - 0.01 };
  const dx = tip.x - M.x, dy = tip.y - M.y; // pin point relative to the mount, in the carriage frame
  const off = { x: dx * Math.cos(ca) + dy * Math.sin(ca), y: -dx * Math.sin(ca) + dy * Math.cos(ca) };
  return machine(elevator, driven ? 'elevator-ref' : 'elevator-naive', [
    { id: 'ram', kind: 'beam', ...MAT, x: X, y: cy, angle: Math.PI / 2, length: L, thickness: 0.04 },
  ], [
    { id: 'jack', kind: 'prismatic', a: { mount: 'drive' }, b: { part: 'ram' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.6 - cy, y: 0 },
      axis: { x: 0, y: 1 }, limits: [0, 0.6], ...(driven ? { motor: { mode: 'position' as const, maxTorque: 100, maxSpeed: 1.6, controller: 'cycle' } } : {}) },
    { id: 'pin', kind: 'revolute', a: { mount: 'carriage' }, b: { part: 'ram' }, anchorA: off, anchorB: { x: tip.y - cy, y: 0 } },
  ], driven ? [{ id: 'cycle', kind: 'sequence', loop: true, steps: [{ duration: 1.8, value: -1 }, { duration: 1.2, value: 1 }] }] : []);
}

/**
 * Reciprocating pusher. A low plate on a position-servo slider on the mount passes under the magazine's left wall;
 * retracted, its face is clear of the stack (x 0.85 m), extended 0.4 m it shoves the bottom part out through the
 * slot and off the table edge. A looping 0.8 s retract / 0.7 s extend schedule feeds one part per 1.5 s takt.
 */
function feederRef(driven = true): Genome {
  const W = 0.28, H = 0.12, px = 0.85 - W / 2, py = 0.01 + H / 2;
  return machine(feeder, driven ? 'feeder-ref' : 'feeder-naive', [
    { id: 'pusher', kind: 'plate', ...MAT, friction: 0.3, restitution: 0, x: px, y: py, angle: 0, width: W, height: H },
  ], [
    { id: 'slide', kind: 'prismatic', a: { mount: 'pusher' }, b: { part: 'pusher' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0.75 - px, y: 0.07 - py },
      axis: { x: 1, y: 0 }, limits: [0, 0.4], ...(driven ? { motor: { mode: 'position' as const, maxTorque: 150, maxSpeed: 1, controller: 'stroke' } } : {}) },
  ], driven ? [{ id: 'stroke', kind: 'sequence', loop: true, steps: [{ duration: 0.8, value: -1 }, { duration: 0.7, value: 1 }] }] : []);
}

/** One long push: the stroke is right but there is no rhythm, so parts after the first are not fed on takt. */
function feederOneShot(): Genome {
  const g = feederRef();
  return { ...g, id: 'feeder-one-shot', controllers: [{ id: 'stroke', kind: 'sequence', loop: false, steps: [{ duration: 0.8, value: -1 }, { duration: 30, value: 1 }] }] };
}

type V = { x: number; y: number };
/** A beam from world point a to world point b. */
function beam(id: string, a: V, b: V, thickness = 0.04, friction = 0.6): PartGene {
  return { id, kind: 'beam', ...MAT, friction, restitution: 0, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, angle: Math.atan2(b.y - a.y, b.x - a.x), length: Math.hypot(b.x - a.x, b.y - a.y), thickness };
}
/** World point w in the local frame of part p (as built). */
function local(p: PartGene, w: V): V {
  const dx = w.x - p.x, dy = w.y - p.y, c = Math.cos(p.angle), s = Math.sin(p.angle);
  return { x: dx * c + dy * s, y: -dx * s + dy * c };
}
const weldAt = (id: string, a: PartGene, b: PartGene, w: V): JointGene => ({ id, kind: 'weld', a: { part: a.id }, b: { part: b.id }, anchorA: local(a, w), anchorB: local(b, w) });
const weldToMount = (id: string, mount: string, m: V, b: PartGene): JointGene => ({ id, kind: 'weld', a: { mount }, b: { part: b.id }, anchorA: { x: 0, y: 0 }, anchorB: local(b, m) });

/**
 * Ramp, stop and casing. A ramp from the chute-lip pivot carries each token towards the wheel; a stop hanging from the
 * bracket (its foot above the pawl's travel) knocks it down into the star wheel's upper-left pocket. A two-chord
 * casing (radius 0.385 m from the axle, 165° to 190°) on a strut from the post keeps the token in its pocket while
 * its weight carries the wheel round; past the casing it drops into the pit and the pawl settles the wheel on the
 * next 60° step. With `casing = false` the token just bounces off the wheel.
 */
function counterRef(casing = true): Genome {
  const H = { x: 1.25, y: 1.0 }, LIP = { x: 0.12, y: 1.55 }, BRACKET = { x: 1.2, y: 1.8 }, POST = { x: 0.8, y: 1.2 };
  const BX = 1.08, TOP = 1.8, CR = 0.385;
  const pol = (deg: number): V => ({ x: H.x + CR * Math.cos((deg * Math.PI) / 180), y: H.y + CR * Math.sin((deg * Math.PI) / 180) });
  /** b pushed 1 cm further along a→b (overlap at welded joints). */
  const ext = (a: V, b: V): V => { const L = Math.hypot(b.x - a.x, b.y - a.y); return { x: b.x + ((b.x - a.x) / L) * 0.01, y: b.y + ((b.y - a.y) / L) * 0.01 }; };
  const ramp = beam('ramp', LIP, { x: 0.85, y: 1.4 });
  const bar = beam('bar', { x: BX - 0.03, y: TOP }, { x: BRACKET.x + 0.03, y: TOP });
  const stop = beam('stop', { x: BX, y: 1.47 }, { x: BX, y: TOP + 0.01 }, 0.04, 0.3);
  const c0 = pol(165), c1 = pol(177.5), c2 = pol(190);
  const case1 = beam('case1', ext(c1, c0), ext(c0, c1), 0.03, 0.3), case2 = beam('case2', ext(c2, c1), ext(c1, c2), 0.03, 0.3);
  const strut = beam('strut', ext(c0, POST), ext(POST, c0));
  const parts = [ramp, bar, stop, ...(casing ? [strut, case1, case2] : [])];
  const joints: JointGene[] = [
    weldToMount('fix-ramp', 'chute-lip', LIP, ramp),
    weldToMount('fix-bar', 'bracket', BRACKET, bar),
    weldAt('w-stop', bar, stop, { x: BX, y: TOP }),
    ...(casing ? [weldToMount('fix-strut', 'post', POST, strut), weldAt('w-case1', strut, case1, c0), weldAt('w-case2', case1, case2, c1)] : []),
  ];
  return machine(counter, casing ? 'counter-ref' : 'counter-no-casing', parts, joints, []);
}

/**
 * Pusher and stop. A 0.45 m tall plate on a slow (0.2 m/s) position-servo slider from the bench mount pushes the peg
 * upright along the bench; a stop wall hung from the overhead pivot stands just past the socket (left face at
 * x 3.12 m). When the peg's foot trips on the chamfer it leans on the stop instead of falling across the hole, and
 * drops in shank first. With `stop = false` the peg falls over at the hole.
 */
function assembleRef(stop = true): Genome {
  const W = 0.24, H = 0.45, px = 1.7 - W / 2, py = 0.015 + H / 2, SX = 3.14, SB = 0.1;
  const arm = beam('arm', { x: 2.28, y: 1.1 }, { x: SX + 0.02, y: 1.1 });
  const wall: PartGene = { id: 'stop', kind: 'plate', ...MAT, friction: 0.2, restitution: 0, x: SX, y: (SB + 1.12) / 2, angle: 0, width: 0.04, height: 1.12 - SB };
  return machine(assemble, stop ? 'peg-ref' : 'peg-no-stop', [
    { id: 'pusher', kind: 'plate', ...MAT, friction: 0.3, restitution: 0, x: px, y: py, angle: 0, width: W, height: H },
    ...(stop ? [arm, wall] : []),
  ], [
    { id: 'slide', kind: 'prismatic', a: { mount: 'pusher' }, b: { part: 'pusher' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 1.62 - px, y: 0.06 - py },
      axis: { x: 1, y: 0 }, limits: [0, 1.28], motor: { mode: 'position', maxTorque: 80, maxSpeed: 0.2, controller: 'push' } },
    ...(stop ? [weldToMount('fix-arm', 'overhead', { x: 2.3, y: 1.1 }, arm), weldAt('fix-stop', arm, wall, { x: SX, y: 1.1 })] : []),
  ], [{ id: 'push', kind: 'sequence', loop: false, steps: [{ duration: 0.2, value: -1 }, { duration: 30, value: 1 }] }]);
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

  it('auto-orient: motor-driven slot levers tip all three blanks up against their fences (solved)', () => {
    const r = run(orient, orientRef());
    expect(r.score.metrics.oriented).toBe(3);
    expect(r.fitness).toBeGreaterThan(0.9);
  }, 60_000);

  it('auto-orient: undriven levers do not solve it', () => {
    const r = evaluateGenome(realRuntimeDeps, orient, orientNaive(), { seed: 1 });
    expect(r.valid).toBe(true);
    expect(r.score.success).toBe(false);
    expect(r.score.metrics.oriented).toBe(0);
  }, 60_000);

  it('auto-elevator-cycle: a servo ram pinned to the carriage lifts every can onto the shelf in rhythm (solved)', () => {
    const r = run(elevator, elevatorRef());
    expect(r.score.metrics.delivered).toBe(5);
    expect(r.fitness).toBeGreaterThan(0.9);
  }, 60_000);

  it('auto-elevator-cycle: the same ram with no drive does not solve it', () => {
    const r = evaluateGenome(realRuntimeDeps, elevator, elevatorRef(false), { seed: 1 });
    expect(r.valid).toBe(true);
    expect(r.score.success).toBe(false);
    expect(r.score.metrics.delivered).toBe(0);
  }, 60_000);

  it('auto-feeder: a reciprocating pusher feeds the magazine one part per takt (solved)', () => {
    const r = run(feeder, feederRef());
    expect(r.score.metrics.inBin).toBe(6);
    expect(r.score.metrics.metered).toBe(5);
    expect(r.fitness).toBeGreaterThan(0.9);
  }, 60_000);

  it('auto-feeder: an idle pusher, or a single push with no rhythm, does not solve it', () => {
    const idle = evaluateGenome(realRuntimeDeps, feeder, feederRef(false), { seed: 1 });
    expect(idle.valid).toBe(true);
    expect(idle.score.success).toBe(false);
    expect(idle.score.metrics.inBin).toBe(0);
    const once = evaluateGenome(realRuntimeDeps, feeder, feederOneShot(), { seed: 1 });
    expect(once.valid).toBe(true);
    expect(once.score.success).toBe(false);
  }, 60_000);

  it('auto-counter: a ramp, a stop and a casing make every token index the star wheel by one step (solved)', () => {
    const r = run(counter, counterRef());
    expect(r.score.metrics.counted).toBe(8);
    expect(Math.abs(r.score.metrics.dial as number)).toBeCloseTo((8 * Math.PI) / 3, 1);
    expect(r.fitness).toBeGreaterThan(0.8);
  }, 60_000);

  it('auto-counter: the ramp and stop without the casing do not count the tokens', () => {
    const r = evaluateGenome(realRuntimeDeps, counter, counterRef(false), { seed: 1 });
    expect(r.valid).toBe(true);
    expect(r.score.success).toBe(false);
    expect(r.score.metrics.error as number).toBeGreaterThan(1);
  }, 60_000);

  it('auto-peg-in-hole: a slow pusher and a stop wall past the socket seat the peg upright (solved)', () => {
    const r = run(assemble, assembleRef());
    expect(r.score.metrics.seated as number).toBeGreaterThan(4);
    expect(r.fitness).toBeGreaterThan(0.9);
  }, 60_000);

  it('auto-peg-in-hole: the pusher alone tips the peg over at the hole', () => {
    const r = evaluateGenome(realRuntimeDeps, assemble, assembleRef(false), { seed: 1 });
    expect(r.valid).toBe(true);
    expect(r.score.success).toBe(false);
    expect(r.score.metrics.seated).toBe(0);
  }, 60_000);
});
