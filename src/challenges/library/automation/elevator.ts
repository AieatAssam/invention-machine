import type { ChallengeSpec, Expr, ObjectSpec } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, and, broken, ge, inRegion, integral, machineOutside, maxOver, not, outside, posY, tagAny,
  tagCount, tagMean, tagMax, min, iff, gt, posX, clamp, eventCount, add, div, sub, mul,
} from './kit';

const N = 5;
const PERIOD = 3;
const DURATION = 18;
const SHELF_Y = 0.5; // outfeed shelf top (at its lip, the shaft wall)
const SHAFT_X = 1.37; // lift shaft centre
const SHAFT_R = 1.57; // shaft right wall = shelf face (the slab ends at x 1.17)
const CH = 0.3; // chute slope (rad)
/** Cans wait on the chute (held static), 0.27 m apart, and are released lowest-first. */
const canPose = (i: number) => {
  const s = 0.7 + 0.27 * i;
  return { x: 0.2 - s * Math.cos(CH) + 0.14 * Math.sin(CH), y: 0.02 + s * Math.sin(CH) + 0.14 * Math.cos(CH), angle: 0 };
};
const cans: ObjectSpec[] = Array.from({ length: N }, (_, i) => ({
  id: `can${i + 1}`, label: `Can ${i + 1}`, body: 'static', material: 'can', mass: 1,
  shapes: [{ type: 'circle', radius: 0.1 }], pose: canPose(i), tags: ['can'],
  fragile: { maxImpulse: 6 }, color: '#c0392b',
}));

/**
 * Lift carriage: a plate tilted 0.15 rad towards the shelf, on a vertical world guide (0.62 m stroke); flush with the floor
 * at the bottom. A hanger lug reaches down into the pit and carries the drive mount.
 */
const CARRIAGE: ObjectSpec = {
  id: 'carriage', label: 'Lift carriage (on a vertical guide)', body: 'dynamic', material: 'steel', mass: 1.5,
  shapes: [
    { type: 'box', width: 0.36, height: 0.05 },
    { type: 'box', width: 0.04, height: 0.18, offset: { x: 0, y: -0.115, angle: 0 } }, // hanger lug down into the pit
  ],
  pose: { x: SHAFT_X, y: -0.04, angle: -0.15 }, color: '#7d8590',
};

const delivered = and(inRegion('$item', 'outfeed'), not(broken('$item')));
const DELIVERED: Expr = tagCount('can', delivered);
/** Can-seconds on the outfeed: rewards an early, steady cadence (throughput), not a last-second dump. */
const THROUGHPUT: Expr = integral(DELIVERED);

/** Height of each can, counted only once it is past the infeed (x > 1.0 m), so holding the queue up on the chute earns nothing. */
const LIFT: Expr = tagMean('can', iff(gt(posX('$item'), 1.0), min(posY('$item'), SHELF_Y + 0.1), 0.1));
/** Highest any intact can has been raised on or past the carriage at any moment (exploration gradient). */
const PEAK_LIFT: Expr = maxOver(tagMax('can', iff(and(gt(posX('$item'), 1.0), not(broken('$item'))), min(posY('$item'), SHELF_Y + 0.1), 0.1)));

/**
 * Furthest right an intact can has been while at shelf level (y > 0.55 m): the rung between "lifted high" and
 * "set on the shelf" (the shelf edge is at x 1.57 m, the outfeed zone starts at 1.7 m).
 */
const REACH: Expr = maxOver(tagMax('can', iff(and(gt(posY('$item'), SHELF_Y + 0.05), not(broken('$item'))), clamp(posX('$item'), 1.3, 2.3), 1.3)));

/** Lift strokes: rising edges of "carriage above 0.4 m" (a cycling elevator, with or without a can). */
const CYCLES: Expr = eventCount(gt(posY('object:carriage'), SHELF_Y - 0.1));
/** Highest the carriage has been raised (m above its bottom position). */
const RISE: Expr = maxOver(sub(posY('object:carriage'), -0.04));
/** Partial strokes: rising edges of "carriage more than 0.15 m up". */
const HALF_CYCLES: Expr = eventCount(gt(posY('object:carriage'), -0.04 + 0.15));
/**
 * Drive shaping, graded so a short random stroke already earns credit: up to 3 for the best rise (0.5 m = full),
 * plus 0.5 per partial stroke (> 0.15 m) and 1 per full stroke (> 0.4 m).
 */
const STROKES: Expr = add(mul(3, clamp(div(RISE, SHELF_Y), 0, 1)), mul(0.5, HALF_CYCLES), CYCLES);

/**
 * Repetitive material handling: an elevator cycle. Every 3 s a fragile can
 * rolls along the floor onto the lift carriage, which sits flush with the floor
 * in a shaft; the shelf starts right at the top of the shaft wall, 0.5 m up.
 * The carriage runs on a vertical guide; the machine, built in the pit below,
 * must drive it up and down in rhythm so that each can rolls off onto the shelf
 * and the carriage is back down for the next one (while it is up the shaft is
 * open, and a can arriving then falls into the pit). Throwing breaks cans
 * (impulse > 6 N·s) and broken cans never count. The throughput term
 * (∫ delivered dt) rewards a steady cycle over a final dump.
 */
export const elevator: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-elevator-cycle',
  title: 'Elevator Cycle',
  summary: 'A fragile can arrives every 3 s on a lift carriage at floor level; drive the carriage so each can is raised 0.5 m onto the outfeed shelf, cycle after cycle.',
  description:
    'Five 1 kg cans are released one every 3 s; each rolls down the infeed chute and along the floor onto the lift carriage, a plate ' +
    'flush with the floor in a shaft, tilted towards the shaft wall. The outfeed shelf starts at the top of that wall, 0.5 m up, and ' +
    'slopes gently away so delivered cans roll clear. The carriage runs on a vertical guide (0.62 m stroke) and has a hanger lug ' +
    'reaching down into the pit, with a pin mount on it; a drive mount (slider guide or crank pivot) is provided on the pit floor right below it. Build the ' +
    'drive in the pit — a ram, a crank and rod, a lever — and run it in rhythm: up, so the can rolls off onto the shelf, and back down ' +
    'before the next can arrives (while the carriage is up the shaft is open and a can arriving then falls into the pit). Cans are ' +
    'fragile: an impact impulse above 6 N·s breaks one, and broken cans never count. Scoring: cans delivered intact onto the outfeed ' +
    '(main) and throughput, measured as delivered-can-seconds (∫ delivered dt), which rewards delivering each can soon after it ' +
    'arrives. Two shaping terms reward the highest lift of an intact can and the drive itself (graded: the best carriage rise, ' +
    'then half a point per partial stroke above 0.15 m and a point per full stroke). Solved when all five cans are on the outfeed intact. Losing a can or the machine out of the cell disqualifies.',
  category: 'automation',
  tags: ['cycle', 'throughput', 'elevator', 'fragile', 'pick-and-place'],
  difficulty: 3,
  ...AUTHOR,
  visual: {
    description: 'Red cans roll down a chute along the floor onto a lift carriage in a shaft; the outfeed shelf leads away to the right at the top of the shaft wall, the machine pit lies below.',
    camera: { center: { x: 1.4, y: 0.0 }, width: 6.5 },
    accent: '#c0392b',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 8, y: 7 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, concrete: MAT.concrete, wood: MAT.wood, steel: MAT.steel, can: { friction: 0.5, restitution: 0.02, density: 1000, color: '#c0392b' } },
  terrain: [
    { id: 'slab', label: 'Floor slab', shape: { type: 'box', width: 5.17, height: 0.15 }, pose: { x: -4 + 5.17 / 2, y: -0.075, angle: 0 }, material: 'ground' },
    { id: 'chute', shape: { type: 'box', width: 3.0, height: 0.08 }, pose: { x: 0.2 - 1.5 * Math.cos(CH), y: 0.02 + 1.5 * Math.sin(CH), angle: -CH }, material: 'wood', label: 'Infeed chute' },
    {
      id: 'shelf', label: 'Outfeed shelf (its face is the shaft wall)', material: 'wood',
      shape: { type: 'polygon', vertices: [{ x: SHAFT_R, y: -0.05 }, { x: 4.2, y: -0.05 }, { x: 4.2, y: SHELF_Y - 0.08 }, { x: SHAFT_R, y: SHELF_Y }] },
    },
    { id: 'shelf-end', shape: { type: 'box', width: 0.1, height: 0.4 }, pose: { x: 4.25, y: SHELF_Y + 0.08, angle: 0 }, material: 'wood' },
    { id: 'pit-wall-l', shape: { type: 'box', width: 4.4, height: 0.85 }, pose: { x: -1.8, y: -0.575, angle: 0 }, material: 'concrete' },
    { id: 'pit-wall-r', shape: { type: 'box', width: 3.6, height: 0.95 }, pose: { x: 4.2, y: -0.525, angle: 0 }, material: 'concrete' },
    { id: 'pit-floor', shape: { type: 'box', width: 10, height: 0.3 }, pose: { x: 1, y: -1.15, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    ...cans,
    CARRIAGE,
  ],
  joints: [
    { id: 'guide', kind: 'prismatic', a: 'ground', b: 'carriage', anchorA: { x: SHAFT_X, y: -0.04 }, anchorB: { x: 0, y: 0 }, axis: { x: 0, y: 1 }, limits: [0, 0.62] },
  ],
  regions: [
    { id: 'outfeed', label: 'Outfeed shelf', role: 'target', shape: { type: 'box', width: 2.5, height: 0.45 }, pose: { x: 2.95, y: SHELF_Y + 0.15, angle: 0 } },
    { id: 'cradle', label: 'Pick-up (carriage at floor level)', role: 'start', shape: { type: 'box', width: 0.4, height: 0.3 }, pose: { x: SHAFT_X, y: 0.15, angle: 0 } },
  ],
  mounts: [
    { id: 'drive', label: 'Drive base (slider guide or crank pivot in the pit, right below the hanger)', on: 'ground', position: { x: 1.341, y: -0.6 }, allowedJoints: ['prismatic', 'revolute'], capacity: 2 },
    { id: 'carriage', label: 'Carriage hanger (pins and rods)', on: 'carriage', position: { x: 0, y: -0.195 }, allowedJoints: ['revolute', 'distance'], capacity: 2 },
  ],
  build: {
    spawn: { x: SHAFT_X, y: -0.5, angle: 0 },
    envelope: { min: { x: 0.42, y: -0.98 }, max: { x: 2.38, y: -0.25 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 12, maxJoints: 16, maxMass: 30, maxMotors: 3, maxMotorTorque: 100, maxMotorSpeed: 6, maxPower: 400, maxSprings: 4 },
  },
  simulation: { duration: DURATION, timestep: 1 / 120, settleTime: 0.5 },
  events: cans.map((c, i) => ({ at: i * PERIOD, type: 'releaseObject' as const, object: c.id })),
  variations: {
    count: 4,
    params: [
      { path: 'objects[can1].mass', distribution: { type: 'uniform', min: 0.8, max: 1.4 } },
      { path: 'objects[can4].mass', distribution: { type: 'uniform', min: 0.8, max: 1.4 } },
      { path: 'materials.can.friction', distribution: { type: 'uniform', min: 0.35, max: 0.7 } },
      { path: 'events[2].at', distribution: { type: 'uniform', min: -0.3, max: 0.3 }, relative: true },
    ],
  },
  metrics: {
    delivered: { label: 'Cans delivered intact', expr: DELIVERED },
    throughput: { label: 'Delivered can-seconds', unit: 'can·s', expr: THROUGHPUT },
    broken: { label: 'Broken cans', expr: tagCount('can', broken('$item')) },
    lift: { label: 'Best mean lift past the infeed', unit: 'm', expr: maxOver(LIFT) },
    peakLift: { label: 'Highest lift of an intact can', unit: 'm', expr: PEAK_LIFT },
    reach: { label: 'Furthest x of an intact can at shelf height', unit: 'm', expr: REACH },
    cycles: { label: 'Lift strokes', expr: CYCLES },
    halfCycles: { label: 'Partial lift strokes (> 0.15 m)', expr: HALF_CYCLES },
    rise: { label: 'Highest carriage rise', unit: 'm', expr: RISE },
  },
  objectives: [
    { id: 'delivered', label: 'Cans delivered intact', goal: 'maximize', weight: 3, expr: DELIVERED, normalize: { worst: 0, best: N } },
    { id: 'throughput', label: 'Throughput (delivered can-seconds)', unit: 'can·s', goal: 'maximize', weight: 1, expr: THROUGHPUT, normalize: { worst: 0, best: 35 } },
    {
      id: 'strokes', label: 'Lift strokes (best carriage rise, partial strokes above 0.15 m, full strokes above 0.4 m)', goal: 'maximize', weight: 1,
      expr: STROKES, normalize: { worst: 0, best: 3 + 1.5 * (N + 1) },
    },
    {
      id: 'peak-lift', label: 'Highest lift of an intact can', unit: 'm', goal: 'maximize', weight: 0.5,
      expr: PEAK_LIFT, normalize: { worst: 0.1, best: SHELF_Y + 0.1 },
    },
  ],
  success: ge(DELIVERED, N),
  penalties: [{ id: 'broken', label: 'Broken cans', expr: tagCount('can', broken('$item')), weight: 0.02 }],
  disqualify: [
    { id: 'can-lost', label: 'A can left the cell', when: tagAny('can', outside('$item', -3.5, -1.5, 7.5, 6.5)) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.5, -1.5, 7.5, 6.5) },
  ],
  difficultyLevels: [
    { id: 'fast-cycle', label: 'Fast cycle (2 s)', patch: { events: cans.map((c, i) => ({ at: i * 2, type: 'releaseObject', object: c.id })) } },
    { id: 'eggshell', label: 'Eggshell cans (3 N·s)', patch: { objects: [...cans.map((c) => ({ ...c, fragile: { maxImpulse: 3 } })), CARRIAGE] } },
  ],
  reference: {
    baselineFitness: 0,
    targetFitness: 0.9,
    notes:
      'Redesigned (v3): v1 asked for a 1.3 m lift with the envelope (min y 0.28) above the floor cradle, so nothing could get under a can (GA 0.14, no reference). Now the lift carriage is part of the world (a plate on a vertical guide, flush with the floor), the shelf is 0.5 m up at the top of the shaft wall and the machine only has to drive the carriage from the pit (slider mount below it, pin mount on its hanger lug). Hand-built reference (reference.test.ts): a vertical ram on a position-servo slider on the drive mount, pinned to the carriage lug, run by a 1.8 s down / 1.2 s up loop in step with the 3 s arrivals (all five variations deliver 5). The drive mount takes a slider or a crank pivot, and the stroke shaping is graded (best rise, partial strokes above 0.15 m, full strokes): GA 20x32 seed 1 went 0.013 -> 0.101 with the old shaping, 0.043 -> 0.159 with the graded one (champion raises the carriage 0.5 m and makes one full stroke; no can delivered yet).',
  },
};
