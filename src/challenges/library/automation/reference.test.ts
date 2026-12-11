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

/** Every number rounded to 3 decimals (mm / mrad / ms), the form a person would type in. */
function r3<T>(v: T): T {
  if (typeof v === 'number') return (Math.round(v * 1000) / 1000) as T;
  if (Array.isArray(v)) return v.map(r3) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, r3(x)])) as T;
  return v;
}

/** Build a genome from parts given in WORLD coordinates; every parameter is rounded to 3 decimals. */
function machine(spec: ChallengeSpec, id: string, parts: PartGene[], joints: JointGene[], controllers: ControllerGene[]): Genome {
  const { x: sx, y: sy } = spec.build.spawn;
  return {
    formatVersion: 1, id,
    parts: r3(parts.map((p) => ({ ...p, x: p.x - sx, y: p.y - sy }))),
    joints: r3(joints), gears: [], sensors: [], controllers: r3(controllers),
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
 * that ball (A may also simply come down on top of the next ball and pin it). The open-loop schedule holds B closed from
 * the start, catches the first bunch, and releases one ball per 1.5 s beat so each reaches the pit on its takt (the
 * run-down from rest at B takes ≈ 1.4 s). Re-timed for the stiffer contact model (PHYSICS.md §9), where the balls
 * roll down faster and the old schedule let ball 1 in 0.6 s early; the edge times came from a seeded local search on
 * the nominal run. Open-loop and sensitive: in the final search round (300 ±0.02 s jitters) 80 stayed solved and 41 kept
 * fitness > 0.8, and the timing variations are not solved.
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
    // B: closed from the start; opens briefly for each release and stays open after the sixth.
    { id: 'cB', kind: 'sequence', loop: false, steps: flips([3.179, 3.449, 3.887, 4.456, 5.664, 6.564, 7.42, 8.019, 8.615, 9.279, 9.884], 1) },
    // A: drops onto the second ball of the first bunch, then opens each time B has closed to load the next ball.
    { id: 'cA', kind: 'sequence', loop: false, steps: flips([2.966, 3.449, 4.254, 4.456, 5.409, 6.564, 7.359, 8.019, 8.71, 9.279], -1) },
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
 * Slide and pusher. A wedge (a 45° slide from ledge height down to a knee 0.4 m above the floor, then a steeper back
 * face to the floor) is built 1.5 m above its final place and simply drops beside the ledge (a slack rope to a post on
 * the tower keeps the machine connected; it is not tied to a ground mount directly, because a part jointed to a ground
 * mount does not collide with terrain). A run-out flap hinged at the knee falls outward onto the floor and continues
 * the slide as a gentler run-out. A slider on the gantry carries a gravity-hinged leg that drops behind the parcel and
 * pushes it slowly over the edge; the parcel slides down, off the flap onto the pad and stops intact.
 * Reworked for the stiffer contact model (PHYSICS.md §9): the flap's top face used to stand 16 mm proud of the slide
 * (hinge 4 mm under the face, 40 mm plate), a lip the sliding parcel squashed through under the old contacts and now
 * strikes (a 6 N·s crack), and with the old wedge friction 1.2 the parcel tended to stick and tumble down the slope.
 * The flap hinge now sits 30 mm under the face so the flap lies flush, and the wedge friction is 0.8. Measured: all
 * five runs (nominal + 4 variations) solved. Still sensitive: of 48 nearby settings tried (slide 41–45°, wedge
 * friction 0.7–1.0, flap friction 0.5–0.7, hinge 24–30 mm under the face) 3 solve all five runs, 23 solve four.
 */
function cornerRef(): Genome {
  const DY = 1.5, WL = 2.03, WX = 3.2, WH = 1.18, PHI = 0.78, HH = 0.4, HO = 0.03, LF = 0.8, FT = 0.04, LL = 0.25;
  const knee = { x: WL + (WH - HH) / Math.tan(PHI), y: DY + HH };
  const wedge = polygon('wedge', [{ x: WL, y: DY }, { x: WX, y: DY }, knee, { x: WL, y: DY + WH }], { friction: 0.8, restitution: 0 });
  const n = { x: Math.sin(PHI), y: Math.cos(PHI) };
  const hinge = { x: knee.x - HO * n.x, y: knee.y - HO * n.y };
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
    parts.push({ id: `lever${i + 1}`, kind: 'beam', ...MAT, friction: 0.6, restitution: 0, x: px, y: py + L / 2 - 0.008, angle: Math.PI / 2, length: L, thickness: 0.03 });
    joints.push({ id: `pivot${i + 1}`, kind: 'revolute', a: { mount: `slot-${i + 1}` }, b: { part: `lever${i + 1}` }, anchorA: { x: 0, y: 0 }, anchorB: { x: -L / 2 + 0.008, y: 0 },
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
 * retracted, its face is clear of the stack (x 0.85 m), extended 0.384 m it shoves the bottom part out through the
 * slot and off the table edge. A looping 0.852 s retract / 0.648 s extend schedule feeds one part per 1.5 s takt.
 * Re-tuned 2026-12-11 after the contact tightening (before: 0.28 x 0.12 m plate, friction 0.3, 0.4 m stroke at 1 m/s,
 * 0.8 / 0.7 s): with stiffer contacts the next part, landing on the extended pusher, was dragged back under the
 * left wall's lower edge and hung there (nominal 5 fed / 3 on takt, variation 3 only 1 fed, measured). The new plate,
 * stroke and timing come from a seeded random search over plate size, friction, stroke, speed and timing that
 * required all five runs (nominal + 4 variations) to succeed. The stack dynamics stay sensitive: of 12 random ±4 %
 * perturbations of those six numbers, 8 still solve all five runs and the rest solve 3-4 of 5 (measured).
 */
function feederRef(driven = true): Genome {
  const W = 0.282, H = 0.101, px = 0.85 - W / 2, py = 0.01 + H / 2;
  return machine(feeder, driven ? 'feeder-ref' : 'feeder-naive', [
    { id: 'pusher', kind: 'plate', ...MAT, friction: 0.368, restitution: 0, x: px, y: py, angle: 0, width: W, height: H },
  ], [
    { id: 'slide', kind: 'prismatic', a: { mount: 'pusher' }, b: { part: 'pusher' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0.75 - px, y: 0.07 - py },
      axis: { x: 1, y: 0 }, limits: [0, 0.384], ...(driven ? { motor: { mode: 'position' as const, maxTorque: 150, maxSpeed: 0.944, controller: 'stroke' } } : {}) },
  ], driven ? [{ id: 'stroke', kind: 'sequence', loop: true, steps: [{ duration: 0.852, value: -1 }, { duration: 0.648, value: 1 }] }] : []);
}

/** One long push: the stroke is right but there is no rhythm, so parts after the first are not fed on takt. */
function feederOneShot(): Genome {
  const g = feederRef();
  return { ...g, id: 'feeder-one-shot', controllers: [{ id: 'stroke', kind: 'sequence', loop: false, steps: [{ duration: 0.852, value: -1 }, { duration: 30, value: 1 }] }] };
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
 * Level ramp into the window. One beam welded to the chute-lip pivot, from (0.12, 1.55) to (0.7, 1.5), catches each
 * token leaving the chute and carries it almost level across the gap into the hood's side window; it drops into the
 * upper-left pocket and its weight carries the wheel round one step against the shroud before it falls out.
 * With `level = false` the same beam hangs steeply and the tokens miss the window.
 */
function counterRef(level = true): Genome {
  const LIP = { x: 0.12, y: 1.55 };
  const ramp = beam('ramp', LIP, level ? { x: 0.7, y: 1.5 } : { x: 0.5, y: 1.0 });
  return machine(counter, level ? 'counter-ref' : 'counter-steep', [ramp], [weldToMount('fix-ramp', 'chute-lip', LIP, ramp)], []);
}

/**
 * Pusher and stop. A low (0.1 m tall) plate on a slow (0.5 m/s) position-servo slider from the bench mount pushes the
 * peg upright along the bench by its foot; a stop wall hung from the overhead pivot stands just past the socket (left
 * face at x 3.12 m). When the peg's foot trips on the chamfer it leans on the stop instead of falling across the hole,
 * and drops in shank first. With `stop = false` the peg falls over at the hole.
 * Reworked for the stiffer contact model (PHYSICS.md §9): the old 0.45 m pusher at 0.2 m/s pushed high, tipping the
 * peg onto its leading foot corner, which then caught on the flush bench / socket-fixture seam at x 2.5 m and stopped
 * dead (the softer contacts let the corner sink and slide through). Pushing at the foot keeps the peg flat on its base
 * across the seam. Measured: pusher heights 0.05–0.2 m at 0.5 m/s, and 0.05–0.1 m at 0.2 m/s, seat the peg in all
 * five runs; 0.45 m fails at every speed tried.
 */
function assembleRef(stop = true): Genome {
  const W = 0.24, H = 0.1, px = 1.7 - W / 2, py = 0.015 + H / 2, SX = 3.14, SB = 0.1;
  const arm = beam('arm', { x: 2.28, y: 1.1 }, { x: SX + 0.02, y: 1.1 });
  const wall: PartGene = { id: 'stop', kind: 'plate', ...MAT, friction: 0.2, restitution: 0, x: SX, y: (SB + 1.12) / 2, angle: 0, width: 0.04, height: 1.12 - SB };
  return machine(assemble, stop ? 'peg-ref' : 'peg-no-stop', [
    { id: 'pusher', kind: 'plate', ...MAT, friction: 0.3, restitution: 0, x: px, y: py, angle: 0, width: W, height: H },
    ...(stop ? [arm, wall] : []),
  ], [
    { id: 'slide', kind: 'prismatic', a: { mount: 'pusher' }, b: { part: 'pusher' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 1.62 - px, y: 0.06 - py },
      axis: { x: 1, y: 0 }, limits: [0, 1.28], motor: { mode: 'position', maxTorque: 80, maxSpeed: 0.5, controller: 'push' } },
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

  it('auto-counter: a level ramp into the hood window makes every token index the star wheel by one step (solved)', () => {
    const r = run(counter, counterRef());
    expect(r.score.metrics.counted).toBe(8);
    expect(Math.abs(r.score.metrics.dial as number)).toBeCloseTo((8 * Math.PI) / 3, 1);
    expect(r.fitness).toBeGreaterThan(0.8);
  }, 60_000);

  it('auto-counter: a steep ramp that misses the window counts nothing and scores far below 0.5', () => {
    const r = evaluateGenome(realRuntimeDeps, counter, counterRef(false), { seed: 1 });
    expect(r.valid).toBe(true);
    expect(r.score.success).toBe(false);
    expect(r.score.metrics.error as number).toBeGreaterThan(8);
    expect(r.fitness).toBeLessThan(0.1);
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

  it('the five redesigned references (3-decimal form) solve every variation of their challenge', () => {
    const cases: [ChallengeSpec, Genome][] = [
      [orient, orientRef()], [elevator, elevatorRef()], [feeder, feederRef()], [counter, counterRef()], [assemble, assembleRef()],
    ];
    for (const [spec, g] of cases) {
      for (let v = 1; v <= (spec.variations?.count ?? 0); v++) {
        const r = evaluateGenome(realRuntimeDeps, spec, g, { seed: 1, variation: v });
        expect({ id: spec.id, v, valid: r.valid, success: r.score.success }).toEqual({ id: spec.id, v, valid: true, success: true });
      }
    }
  }, 180_000);
});
