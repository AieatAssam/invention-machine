/**
 * Hand-built reference solutions: proof that robotics challenges which
 * evolution does not (reliably) solve in an interactive budget are solvable
 * with ordinary mechanisms under the real physics.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Genome, PartGene, JointGene, MotorGene } from '../../../core';
import { evaluateGenome } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { roboBalancePlatform } from './balancePlatform';
import { roboHopper } from './hopper';
import { roboObstacleCourse } from './obstacleCourse';
import { roboPassiveWalker } from './passiveWalker';
import { roboSensorDocking } from './sensorDocking';
import { roboShapeShifter } from './shapeShifter';
import { roboWalker } from './walker';

const part = (p: Omit<PartGene, 'friction' | 'restitution' | 'density' | 'layer'> & Partial<PartGene>): PartGene =>
  ({ friction: 0.9, restitution: 0.05, density: 60, layer: 0, ...p } as PartGene);
const motor = (controller: string, maxTorque: number, maxSpeed: number, mode: MotorGene['mode'] = 'velocity'): MotorGene =>
  ({ mode, maxTorque, maxSpeed, controller });

/**
 * Low cart (1.7 m chassis, 0.2 m wheels) carrying a 1.6 m mast folded flat on a motorised hinge. A sequence
 * controller drives for 8 s (through the 50 cm passage), then stops and swings the mast up to vertical (top ≈ 1.83 m).
 */
const SHAPE_SHIFTER: Genome = {
  formatVersion: 1, id: 'ref-folding-mast', gears: [], sensors: [],
  parts: [
    part({ id: 'ch', kind: 'plate', x: 0, y: 0, angle: 0, width: 1.7, height: 0.06 }),
    part({ id: 'w0', kind: 'wheel', x: -0.6, y: 0, angle: 0, radius: 0.2, layer: 1 }),
    part({ id: 'w1', kind: 'wheel', x: 0.6, y: 0, angle: 0, radius: 0.2, layer: 1 }),
    part({ id: 'mast', kind: 'beam', x: 0, y: 0.055, angle: 0, length: 1.6, thickness: 0.05, density: 20, layer: 2 }),
  ],
  joints: [
    { id: 'a0', kind: 'revolute', a: { part: 'ch' }, b: { part: 'w0' }, anchorA: { x: -0.6, y: 0 }, anchorB: { x: 0, y: 0 }, motor: motor('drive', 60, 8) },
    { id: 'a1', kind: 'revolute', a: { part: 'ch' }, b: { part: 'w1' }, anchorA: { x: 0.6, y: 0 }, anchorB: { x: 0, y: 0 }, motor: motor('drive', 60, 8) },
    { id: 'hinge', kind: 'revolute', a: { part: 'ch' }, b: { part: 'mast' }, anchorA: { x: -0.8, y: 0.03 }, anchorB: { x: -0.8, y: -0.025 }, limits: [0, 1.57], motor: motor('raise', 80, 1, 'position') },
  ] as JointGene[],
  controllers: [
    { id: 'drive', kind: 'sequence', steps: [{ duration: 8, value: -1 }, { duration: 10, value: 0 }], loop: false },
    { id: 'raise', kind: 'sequence', steps: [{ duration: 8, value: -1 }, { duration: 10, value: 1 }], loop: false },
  ],
  lineage: { parents: [], generation: 0, operator: 'manual' },
};

/**
 * Plain two-wheel cart with large (0.38 m) wheels and a heavy 1 m deck plate: big wheels roll over both logs, the step,
 * the rubble and the see-saw. Evolution stalls at the 28 cm log because random wheels are small.
 */
const BIG_WHEEL_CART: Genome = {
  formatVersion: 1, id: 'ref-big-wheel-cart', gears: [], sensors: [],
  parts: [
    part({ id: 'ch', kind: 'plate', x: 0, y: 0, angle: 0, width: 1.0, height: 0.08, density: 450, friction: 0.6 }),
    part({ id: 'w0', kind: 'wheel', x: -0.4, y: 0, angle: 0, radius: 0.38, density: 40, friction: 1.0, layer: 1 }),
    part({ id: 'w1', kind: 'wheel', x: 0.4, y: 0, angle: 0, radius: 0.38, density: 40, friction: 1.0, layer: 1 }),
  ],
  joints: [
    { id: 'a0', kind: 'revolute', a: { part: 'ch' }, b: { part: 'w0' }, anchorA: { x: -0.4, y: 0 }, anchorB: { x: 0, y: 0 }, motor: motor('c', 150, 12) },
    { id: 'a1', kind: 'revolute', a: { part: 'ch' }, b: { part: 'w1' }, anchorA: { x: 0.4, y: 0 }, anchorB: { x: 0, y: 0 }, motor: motor('c', 150, 12) },
  ] as JointGene[],
  controllers: [{ id: 'c', kind: 'constant', value: -1 }],
  lineage: { parents: [], generation: 0, operator: 'manual' },
};

/**
 * Closed-loop docker: a small two-wheel cart with a forward distance ray (3 m range) on the front of its deck and a
 * Schmitt trigger that drives while the ray reads > 0.1 (30 cm) and brakes to zero below it. It stops ~27 cm from
 * the wall wherever the wall is, so it also passes the robust (all-variation) evaluation an open-loop timer cannot.
 */
const DOCKER: Genome = {
  formatVersion: 1, id: 'ref-docker', gears: [],
  parts: [
    part({ id: 'ch', kind: 'plate', x: 0, y: 0, angle: 0, width: 1.0, height: 0.08, friction: 0.6 }),
    part({ id: 'w0', kind: 'wheel', x: -0.35, y: 0, angle: 0, radius: 0.15, friction: 1.0, layer: 1 }),
    part({ id: 'w1', kind: 'wheel', x: 0.35, y: 0, angle: 0, radius: 0.15, friction: 1.0, layer: 1 }),
  ],
  joints: [
    { id: 'a0', kind: 'revolute', a: { part: 'ch' }, b: { part: 'w0' }, anchorA: { x: -0.35, y: 0 }, anchorB: { x: 0, y: 0 }, motor: motor('c', 40, 6) },
    { id: 'a1', kind: 'revolute', a: { part: 'ch' }, b: { part: 'w1' }, anchorA: { x: 0.35, y: 0 }, anchorB: { x: 0, y: 0 }, motor: motor('c', 40, 6) },
  ] as JointGene[],
  sensors: [{ id: 'eye', kind: 'distance', part: 'ch', origin: { x: 0.5, y: 0 }, direction: 0, range: 3 }],
  controllers: [{ id: 'c', kind: 'threshold', sensor: 'eye', threshold: 0.1, hysteresis: 0.005, low: 0, high: -1 }],
  lineage: { parents: [], generation: 0, operator: 'manual' },
};

interface PumpHopperParams {
  bw: number; bh: number; bd: number; fw: number; fh: number; fd: number;
  /** Leg travel (m), spring stiffness (N/m), damping (N·s/m), rest position (m) from the lower stop. */
  S: number; k: number; c: number; rest: number;
  /** Pump: motor force (N), speed (m/s), oscillator waveform, frequency (Hz), phase, offset, amplitude. */
  mt: number; ms: number; wave: 'sine' | 'square' | 'triangle'; f: number; ph: number; off: number; amp: number;
  /** Leg tilt (rad): the axis is (sin th, −cos th), so a negative tilt sends each hop forward. */
  th: number;
}

/**
 * Spring-leg pump hopper: a plate body (≈ 4.9 kg) on a tilted prismatic leg whose foot is a small plate. The slider spring
 * stores the landing energy and a velocity motor (147 N·m, 5.8 m/s) pumps the leg with a 2.3 Hz oscillator, so each
 * cycle drives the body up and forward. The anchors coincide at build (the prismatic zero), so the spring rest sets the preload.
 */
function pumpHopper(p: PumpHopperParams, id = 'ref-pump-hopper'): Genome {
  const yf = p.fh / 2;                // foot centre on the ground at build
  const jointY = p.fh;                // foot top = body bottom = joint point at build
  const yb = jointY + p.bh / 2;       // body centre
  const parts: PartGene[] = [
    part({ id: 'body', kind: 'plate', x: 1.5, y: yb, angle: 0, width: p.bw, height: p.bh, density: p.bd, friction: 0.8, layer: 0 }),
    part({ id: 'foot', kind: 'plate', x: 1.5, y: yf, angle: 0, width: p.fw, height: p.fh, density: p.fd, friction: 1.0, layer: 1 }),
  ];
  for (const q of parts) { q.x = +(q.x - 1.5).toFixed(4); q.y = +(q.y - 0.7).toFixed(4); }
  const joints: JointGene[] = [{
    id: 'leg', kind: 'prismatic', a: { part: 'body' }, b: { part: 'foot' },
    anchorA: { x: 0, y: -p.bh / 2 }, anchorB: { x: 0, y: p.fh / 2 }, axis: { x: Math.sin(p.th), y: -Math.cos(p.th) },
    limits: [0, p.S], stiffness: p.k, damping: p.c, restPosition: p.rest,
    motor: { mode: 'velocity', maxTorque: p.mt, maxSpeed: p.ms, controller: 'pump' },
  } as JointGene];
  const controllers: Genome['controllers'] = [{ id: 'pump', kind: 'oscillator', waveform: p.wave, amplitude: p.amp, frequency: p.f, phase: p.ph, offset: p.off }];
  return { formatVersion: 1, id, parts, joints, gears: [], sensors: [], controllers, lineage: { parents: [], generation: 0, operator: 'manual' } };
}

/** Rounded to 3 decimals (the hopper stays solved with these values, the test checks it). */
const HOPPER_PARAMS: PumpHopperParams = {
  bw: 0.763, bh: 0.086, bd: 74.91, fw: 0.161, fh: 0.12, fd: 40, S: 0.164, k: 585.917, c: 31.822, rest: 0.074,
  mt: 146.474, ms: 5.827, wave: 'sine', f: 2.327, ph: 0, off: 0, amp: 1, th: -0.781,
};

/**
 * Parameters of the walking biped (hand-tuned by a gait search on the real simulation; see the walker test). Re-tuned
 * 2026-12-11 after the contact tightening, when the previous gait managed only 4.5 m: a seeded random search (±20 %
 * steps on hipX, the hip amplitude, frequency, knee phase, joint limits and foot width) from the old parameters. This
 * gait walks 13.9 m nominal and meets the tall level, measured. Like any open-loop gait it is sensitive: 9 of 16 random
 * ±3 % perturbations of those parameters still pass both checks (measured).
 */
const WALKER_PARAMS = {
  lu: 0.5, ll: 0.25, hipY: 0.86, bodyW: 1, bodyH: 0.1, bodyY: 0.91, hipX: 0.42189033729137765,
  hipAmp: 1, kneeAmp: 1, f: 1.2390432112929406, kneePhase: -1.6809729485557403,
  hipLo: -0.5277647992328869, hipHi: 0.14676065972718472, kneeLo: -0.23886310254777227, kneeHi: 0.4174289824046344,
  footW: 0.6957849223547985, hipT: 80, kneeT: 60, dens: 60, lensDens: 40,
};

/**
 * Planar biped: a 1 m, 10 cm torso (heaviest body) carrying two identical legs at x = ±0.42 m. Each leg is a 50 cm thigh and
 * a 25 cm shin with a 70 cm foot plate. Each leg has a hip and a knee servo (position mode, sine oscillators at the same
 * frequency, the left leg half a cycle ahead). Legs sit on different collision layers, so they pass through each other and the torso.
 */
function walkerBiped(p: typeof WALKER_PARAMS): Genome {
  const parts: PartGene[] = [part({ id: 'body', kind: 'plate', x: 1.5, y: p.bodyY, angle: 0, width: p.bodyW, height: p.bodyH, density: p.dens, friction: 0.9, restitution: 0.05, layer: 0 })];
  const joints: JointGene[] = [];
  const controllers: Genome['controllers'] = [];
  const side = (s: number, layer: number, phase: number) => {
    const n = s < 0 ? 'L' : 'R';
    const hx = 1.5 + s * p.hipX, hy = p.hipY;
    const up = `${n}up`, lo = `${n}lo`, ft = `${n}ft`;
    const ux = hx, uy = hy - p.lu / 2;
    parts.push(part({ id: up, kind: 'beam', x: ux, y: uy, angle: -Math.PI / 2, length: p.lu, thickness: 0.05, density: p.lensDens, friction: 0.9, restitution: 0.05, layer }));
    const kneeX = hx, kneeY = hy - p.lu;
    parts.push(part({ id: lo, kind: 'beam', x: kneeX, y: kneeY - p.ll / 2, angle: -Math.PI / 2, length: p.ll, thickness: 0.05, density: p.lensDens, friction: 0.9, restitution: 0.05, layer }));
    parts.push(part({ id: ft, kind: 'plate', x: kneeX, y: kneeY - p.ll, angle: 0, width: p.footW, height: 0.04, density: p.lensDens, friction: 1.0, restitution: 0.05, layer }));
    controllers.push({ id: `${n}hipC`, kind: 'oscillator', waveform: 'sine', amplitude: p.hipAmp, frequency: p.f, phase, offset: 0 });
    controllers.push({ id: `${n}kneeC`, kind: 'oscillator', waveform: 'sine', amplitude: p.kneeAmp, frequency: p.f, phase: phase + p.kneePhase, offset: 0 });
    joints.push({ id: `${n}hip`, kind: 'revolute', a: { part: 'body' }, b: { part: up }, anchorA: { x: s * p.hipX, y: hy - p.bodyY }, anchorB: { x: -p.lu / 2, y: 0 }, limits: [p.hipLo, p.hipHi], motor: { mode: 'position', maxTorque: p.hipT, maxSpeed: 8, controller: `${n}hipC` } } as JointGene);
    joints.push({ id: `${n}knee`, kind: 'revolute', a: { part: up }, b: { part: lo }, anchorA: { x: p.lu / 2, y: 0 }, anchorB: { x: -p.ll / 2, y: 0 }, limits: [p.kneeLo, p.kneeHi], motor: { mode: 'position', maxTorque: p.kneeT, maxSpeed: 8, controller: `${n}kneeC` } } as JointGene);
    joints.push({ id: `${n}foot`, kind: 'weld', a: { part: lo }, b: { part: ft }, anchorA: { x: p.ll / 2, y: 0 }, anchorB: { x: 0, y: 0 } } as JointGene);
  };
  side(-1, 1, Math.PI);
  side(1, 2, 0);
  // Part positions are relative to the spawn point (1.5, 0.8).
  for (const q of parts) { q.x = +(q.x - 1.5).toFixed(4); q.y = +(q.y - 0.8).toFixed(4); }
  return { formatVersion: 1, id: 'ref-biped', parts, joints, gears: [], sensors: [], controllers, lineage: { parents: [], generation: 0, operator: 'manual' } };
}

/** Every number of a genome rounded to 3 decimals (the references must not depend on more precision than that). */
function round3(g: Genome): Genome {
  return JSON.parse(JSON.stringify(g, (_k, v: unknown) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v))) as Genome;
}

interface RimlessParams {
  /** Spokes (legs), spoke length (m), thickness (m) and density; hub plate size and density. */
  n: number; len: number; thick: number; spokeDens: number; hub: number; hubDens: number;
  /** Hanging torso plate: width, height, density (its top edge is pinned at the hub). */
  tw: number; th: number; td: number;
  /** Clearance of the lowest spoke tip above the slope at build (m). */
  clr: number;
}

/**
 * Rimless wheel with a hanging torso (the classic passive walker model of McGeer and Coleman): a hub plate with n spoke legs welded at
 * equal angles, and a heavy torso plate pinned at the hub that hangs below it inside the spokes, on its own collision layer. The wheel
 * vaults from spoke to spoke down the slope (each landing is a double → single support change, so it counts steps), the impact at each
 * landing bleeds off the energy that the slope adds, so it settles at a steady pace, and the pendulum torso (the heaviest part) stays upright.
 */
function rimlessWalker(p: RimlessParams, withTorso = true, id = 'ref-rimless-walker'): Genome {
  const slope = (4 * Math.PI) / 180;
  const sx = 1.4, sy = 0.7;                          // spawn point
  const hx = sx, hy = -sx * Math.tan(slope) + p.len + p.clr;
  const parts: PartGene[] = [part({ id: 'hub', kind: 'plate', x: hx, y: hy, angle: 0, width: p.hub, height: p.hub, density: p.hubDens, layer: 0 })];
  const joints: JointGene[] = [];
  for (let k = 0; k < p.n; k++) {
    const a = -Math.PI / 2 + (k * 2 * Math.PI) / p.n;
    parts.push(part({ id: `s${k}`, kind: 'beam', x: hx + (Math.cos(a) * p.len) / 2, y: hy + (Math.sin(a) * p.len) / 2, angle: a, length: p.len, thickness: p.thick, density: p.spokeDens, friction: 0.9, layer: 0 }));
    joints.push({ id: `w${k}`, kind: 'weld', a: { part: 'hub' }, b: { part: `s${k}` }, anchorA: { x: 0, y: 0 }, anchorB: { x: -p.len / 2, y: 0 } } as JointGene);
  }
  if (withTorso) {
    parts.push(part({ id: 'torso', kind: 'plate', x: hx, y: hy - p.th / 2, angle: 0, width: p.tw, height: p.th, density: p.td, layer: 1 }));
    joints.push({ id: 'hip', kind: 'revolute', a: { part: 'hub' }, b: { part: 'torso' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: p.th / 2 } } as JointGene);
  }
  for (const q of parts) { q.x -= sx; q.y -= sy; }
  return round3({ formatVersion: 1, id, parts, joints, gears: [], sensors: [], controllers: [], lineage: { parents: [], generation: 0, operator: 'manual' } });
}

/** 10 spokes of 40 cm around a 1 kg hub, a 9 kg torso hanging 30 cm: 19.6 kg in all. */
const RIMLESS_PARAMS: RimlessParams = { n: 10, len: 0.4, thick: 0.04, spokeDens: 60, hub: 0.1, hubDens: 100, tw: 0.1, th: 0.3, td: 300, clr: 0.05 };

/** A single convex octagon "wheel" (the most a polygon part allows) with the same hanging torso: a plain wheel, no legs. */
function polygonWheel(id = 'naive-octagon-wheel'): Genome {
  const slope = (4 * Math.PI) / 180, r = 0.4, sx = 1.4, sy = 0.7;
  const hx = sx, hy = -sx * Math.tan(slope) + r + 0.05;
  const vertices = Array.from({ length: 8 }, (_, k) => {
    const a = -Math.PI / 2 + Math.PI / 8 + (k * 2 * Math.PI) / 8;
    return { x: r * Math.cos(a), y: r * Math.sin(a) };
  });
  const parts: PartGene[] = [
    part({ id: 'wheel', kind: 'polygon', x: hx, y: hy, angle: 0, vertices, density: 20, layer: 0 }),
    part({ id: 'torso', kind: 'plate', x: hx, y: hy - 0.15, angle: 0, width: 0.1, height: 0.3, density: 300, layer: 1 }),
  ];
  const joints: JointGene[] = [{ id: 'hip', kind: 'revolute', a: { part: 'wheel' }, b: { part: 'torso' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0.15 } } as JointGene];
  for (const q of parts) { q.x -= sx; q.y -= sy; }
  return round3({ formatVersion: 1, id, parts, joints, gears: [], sensors: [], controllers: [], lineage: { parents: [], generation: 0, operator: 'manual' } });
}

interface DeckTowerParams {
  /** Foot plate: width, height, density. The deck's lips are 0.88 m apart, so a 0.86 m foot is braced on both sides. */
  bw: number; bh: number; bd: number;
  /** Mast length (m) and density; top plate width, height, density. */
  len: number; md: number; tw: number; th: number; td: number;
}

/**
 * Braced deck tower: a wide light foot plate that fills the gap between the deck's lips, a 1 m vertical mast welded to it and a
 * 3 kg plate at its top. The lips stop the foot sliding and the rubber deck holds it, and the light, tall mast keeps the COM about 0.66 m
 * above the deck plate's centre line, low enough that it never tips in any phase. No motors, no sensors.
 */
function deckTower(p: DeckTowerParams, id = 'ref-braced-tower'): Genome {
  const sy = 1.5;                                  // spawn point (0, 1.5); the deck top is at y = 1.0
  const by = 1.0 + 0.02 + p.bh / 2;
  const parts: PartGene[] = [
    part({ id: 'foot', kind: 'plate', x: 0, y: by, angle: 0, width: p.bw, height: p.bh, density: p.bd, friction: 1.0, layer: 0 }),
    part({ id: 'mast', kind: 'beam', x: 0, y: by + p.bh / 2 + p.len / 2, angle: Math.PI / 2, length: p.len, thickness: 0.05, density: p.md, layer: 1 }),
    part({ id: 'top', kind: 'plate', x: 0, y: by + p.bh / 2 + p.len - p.th / 2, angle: 0, width: p.tw, height: p.th, density: p.td, layer: 2 }),
  ];
  const joints: JointGene[] = [
    { id: 'w1', kind: 'weld', a: { part: 'foot' }, b: { part: 'mast' }, anchorA: { x: 0, y: p.bh / 2 }, anchorB: { x: -p.len / 2, y: 0 } } as JointGene,
    { id: 'w2', kind: 'weld', a: { part: 'mast' }, b: { part: 'top' }, anchorA: { x: p.len / 2 - p.th / 2, y: 0 }, anchorB: { x: 0, y: 0 } } as JointGene,
  ];
  for (const q of parts) q.y -= sy;
  return round3({ formatVersion: 1, id, parts, joints, gears: [], sensors: [], controllers: [], lineage: { parents: [], generation: 0, operator: 'manual' } });
}

const DECK_TOWER_PARAMS: DeckTowerParams = { bw: 0.86, bh: 0.06, bd: 40, len: 1.0, md: 40, tw: 0.3, th: 0.1, td: 100 };

describe('robotics reference solutions', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  it('robo-shape-shifter: a cart with a folding mast drives through and stands 1.8 m tall', () => {
    const nominal = evaluateGenome(realRuntimeDeps, roboShapeShifter, SHAPE_SHIFTER, { seed: 1 });
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    expect(nominal.fitness).toBeGreaterThan(0.9);
    const robust = evaluateGenome(realRuntimeDeps, roboShapeShifter, SHAPE_SHIFTER, { seed: 1, variation: 'all' });
    expect(robust.score.success).toBe(true);
    expect(robust.fitnessWorst).toBeGreaterThan(0.9);
  }, 120_000);

  it('robo-obstacle-course: a big-wheel cart finishes the whole course in every variation', () => {
    const nominal = evaluateGenome(realRuntimeDeps, roboObstacleCourse, BIG_WHEEL_CART, { seed: 1 });
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    expect(nominal.fitness).toBeGreaterThan(0.85);
    const robust = evaluateGenome(realRuntimeDeps, roboObstacleCourse, BIG_WHEEL_CART, { seed: 1, variation: 'all' });
    expect(robust.score.success).toBe(true);
    expect(robust.fitnessWorst).toBeGreaterThan(0.85);
  }, 120_000);

  it('robo-sensor-docking: a distance ray + Schmitt trigger docks at ~27 cm wherever the wall stands', () => {
    const nominal = evaluateGenome(realRuntimeDeps, roboSensorDocking, DOCKER, { seed: 1 });
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    expect(nominal.fitness).toBeGreaterThan(0.95);
    const robust = evaluateGenome(realRuntimeDeps, roboSensorDocking, DOCKER, { seed: 1, variation: 'all' });
    expect(robust.score.success).toBe(true);
    expect(robust.fitnessWorst).toBeGreaterThan(0.95);
    const tight = evaluateGenome(realRuntimeDeps, roboSensorDocking, DOCKER, { seed: 1, variation: 'all', difficulty: 'tight' });
    expect(tight.score.success).toBe(true);
  }, 120_000);

  it('robo-walker: a planar biped walks 8 m with its centre of mass 0.3 m up (nominal and the tall difficulty)', () => {
    const genome = walkerBiped(WALKER_PARAMS);
    const nominal = evaluateGenome(realRuntimeDeps, roboWalker, genome, { seed: 1 });
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    expect(nominal.score.metrics.distance as number).toBeGreaterThan(8);
    expect(nominal.fitness).toBeGreaterThan(0.6);
    // The tall difficulty (COM ≥ 55 cm) is met as well.
    const tall = evaluateGenome(realRuntimeDeps, roboWalker, genome, { seed: 1, difficulty: 'tall' });
    expect(tall.score.success).toBe(true);
  }, 120_000);

  it('robo-hopper: the spring-leg pump hopper hops 2.5 m with 8+ clear hops and 25 % flight, nominal, robust and rounded', () => {
    const nominal = evaluateGenome(realRuntimeDeps, roboHopper, pumpHopper(HOPPER_PARAMS), { seed: 1 });
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    expect(nominal.score.metrics.distance as number).toBeGreaterThan(2.5);
    expect(nominal.score.metrics.hops as number).toBeGreaterThanOrEqual(8);
    expect(nominal.score.metrics.airFraction as number).toBeGreaterThan(0.25);
    const robust = evaluateGenome(realRuntimeDeps, roboHopper, pumpHopper(HOPPER_PARAMS), { seed: 1, variation: 'all' });
    expect(robust.score.success).toBe(true);
    for (const v of [1, 2, 3, 4]) expect(evaluateGenome(realRuntimeDeps, roboHopper, pumpHopper(HOPPER_PARAMS), { seed: 1, variation: v }).score.success).toBe(true);
    expect(evaluateGenome(realRuntimeDeps, roboHopper, pumpHopper(HOPPER_PARAMS), { seed: 1, difficulty: 'one-motor' }).score.success).toBe(true);
  }, 240_000);

  it('robo-hopper: a passive leg (pump switched off) never hops and fails', () => {
    const passive = evaluateGenome(realRuntimeDeps, roboHopper, pumpHopper({ ...HOPPER_PARAMS, mt: 0.001 }, 'ref-passive-leg'), { seed: 1 });
    expect(passive.score.success).toBe(false);
    expect(passive.score.metrics.hops as number).toBeLessThan(8);
    expect(passive.score.metrics.distance as number).toBeLessThan(2.5);
  }, 240_000);
  it('robo-passive-walker: a rimless wheel with a hanging torso walks 4 m with 12+ steps, nominal, every variation and the easier levels', () => {
    const g = rimlessWalker(RIMLESS_PARAMS);
    const nominal = evaluateGenome(realRuntimeDeps, roboPassiveWalker, g, { seed: 1 });
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    expect(nominal.score.metrics.distance as number).toBeGreaterThan(4);
    expect(nominal.score.metrics.steps as number).toBeGreaterThanOrEqual(12);
    expect(nominal.score.metrics.upright as number).toBeGreaterThan(0.9);
    expect(nominal.score.metrics.maxSpeed as number).toBeLessThan(4);
    expect(nominal.fitness).toBeGreaterThan(0.9);
    for (const v of [1, 2, 3, 4]) {
      const r = evaluateGenome(realRuntimeDeps, roboPassiveWalker, g, { seed: 1, variation: v });
      expect(r.score.success, `variation ${v}: ${JSON.stringify(r.score.metrics)}`).toBe(true);
    }
    const robust = evaluateGenome(realRuntimeDeps, roboPassiveWalker, g, { seed: 1, variation: 'all' });
    expect(robust.score.success).toBe(true);
    expect(robust.fitnessWorst).toBeGreaterThan(0.85);
    for (const difficulty of ['shallow', 'rigid']) expect(evaluateGenome(realRuntimeDeps, roboPassiveWalker, g, { seed: 1, difficulty }).score.success).toBe(true);
  }, 240_000);

  it('robo-passive-walker: a plain wheel and a rimless wheel without a steady torso both fail', () => {
    // A single octagon cannot change its ground support (no steps) and stalls on its flats.
    const wheel = evaluateGenome(realRuntimeDeps, roboPassiveWalker, polygonWheel(), { seed: 1 });
    expect(wheel.valid, JSON.stringify(wheel.integrity)).toBe(true);
    expect(wheel.score.success).toBe(false);
    expect(wheel.score.metrics.steps as number).toBeLessThan(12);
    // The same spokes without the hanging torso roll just as well, but the main body (the hub) tumbles.
    const bare = evaluateGenome(realRuntimeDeps, roboPassiveWalker, rimlessWalker({ ...RIMLESS_PARAMS, hubDens: 400 }, false, 'naive-bare-rimless'), { seed: 1 });
    expect(bare.valid, JSON.stringify(bare.integrity)).toBe(true);
    expect(bare.score.success).toBe(false);
    expect(bare.score.metrics.upright as number).toBeLessThan(0.6);
  }, 240_000);

  it('robo-balance-platform: a braced light tower rides out all three phases, nominal and in every variation', () => {
    const g = deckTower(DECK_TOWER_PARAMS);
    const nominal = evaluateGenome(realRuntimeDeps, roboBalancePlatform, g, { seed: 1 });
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    expect(nominal.score.metrics.balancedTime as number).toBeGreaterThan(17);
    expect(nominal.score.metrics.height as number).toBeGreaterThan(0.6);
    expect(nominal.fitness).toBeGreaterThan(0.85);
    for (const v of [1, 2, 3, 4]) {
      const r = evaluateGenome(realRuntimeDeps, roboBalancePlatform, g, { seed: 1, variation: v });
      expect(r.score.success, `variation ${v}: ${JSON.stringify(r.score.metrics)}`).toBe(true);
    }
    const robust = evaluateGenome(realRuntimeDeps, roboBalancePlatform, g, { seed: 1, variation: 'all' });
    expect(robust.score.success).toBe(true);
    expect(robust.fitnessWorst).toBeGreaterThan(0.85);
  }, 240_000);

  it('robo-balance-platform: a squat tower, a narrow pole, an unbraced tower and full-budget solid blocks all fail', () => {
    // Squat: stable but its COM stays below 50 cm.
    const squat = evaluateGenome(realRuntimeDeps, roboBalancePlatform, deckTower({ ...DECK_TOWER_PARAMS, len: 0.4 }, 'naive-squat'), { seed: 1 });
    expect(squat.valid, JSON.stringify(squat.integrity)).toBe(true);
    expect(squat.score.success).toBe(false);
    expect(squat.score.metrics.balancedTime as number).toBeLessThan(1);
    // The same tower on a narrow (30 cm) or unbraced (70 cm) foot tips over in the first phase.
    for (const bw of [0.3, 0.7]) {
      const r = evaluateGenome(realRuntimeDeps, roboBalancePlatform, deckTower({ ...DECK_TOWER_PARAMS, bw }, `naive-foot-${bw}`), { seed: 1 });
      expect(r.valid, JSON.stringify(r.integrity)).toBe(true);
      expect(r.score.success).toBe(false);
      expect(r.score.metrics.onDeckTime as number).toBeLessThan(6);
    }
    // Solid blocks that use the whole 0.3 m² material budget (the adversarial heavy-block probe, and a deck-wide slab): too low or tip over.
    for (const [w, h] of [[0.46, 0.62], [0.86, 0.34]]) {
      const block: Genome = round3({
        formatVersion: 1, id: `naive-block-${w}`, gears: [], sensors: [], controllers: [], joints: [],
        parts: [part({ id: 'block', kind: 'plate', x: 0, y: 1.02 + h / 2 + 0.03 - 1.5, angle: 0, width: w, height: h, density: 48.5 / (w * h), layer: 0 })],
        lineage: { parents: [], generation: 0, operator: 'manual' },
      });
      const r = evaluateGenome(realRuntimeDeps, roboBalancePlatform, block, { seed: 1 });
      expect(r.valid, JSON.stringify(r.integrity)).toBe(true);
      expect(r.score.success).toBe(false);
      expect(r.fitness).toBeLessThan(0.6);
    }
  }, 240_000);
});
