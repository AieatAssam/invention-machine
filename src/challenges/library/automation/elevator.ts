import type { ChallengeSpec, Expr, ObjectSpec } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, and, broken, ge, inRegion, integral, machineOutside, maxOver, not, outside, posY, tagAny,
  tagCount, tagMean, tagMax, min, iff, gt, posX, clamp,
} from './kit';

const N = 5;
const PERIOD = 3;
const DURATION = 18;
const SHELF_Y = 0.8; // outfeed shelf top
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

const delivered = and(inRegion('$item', 'outfeed'), not(broken('$item')));
const DELIVERED: Expr = tagCount('can', delivered);
/** Can-seconds on the outfeed: rewards an early, steady cadence (throughput), not a last-second dump. */
const THROUGHPUT: Expr = integral(DELIVERED);

/** Height of each can, counted only once it is past the infeed (x > 1.0 m), so holding the queue up on the chute earns nothing. */
const LIFT: Expr = tagMean('can', iff(gt(posX('$item'), 1.0), min(posY('$item'), SHELF_Y + 0.1), 0.1));
/** Highest any intact can has been raised in or past the cradle at any moment (exploration gradient). */
const PEAK_LIFT: Expr = maxOver(tagMax('can', iff(and(gt(posX('$item'), 1.0), not(broken('$item'))), min(posY('$item'), SHELF_Y + 0.1), 0.1)));

/**
 * Furthest right an intact can has been while at shelf level (y > 0.85 m): the rung between "lifted high" and
 * "set on the shelf" (the shelf edge is at x 1.58 m, the outfeed zone starts at 1.7 m).
 */
const REACH: Expr = maxOver(tagMax('can', iff(and(gt(posY('$item'), SHELF_Y + 0.05), not(broken('$item'))), clamp(posX('$item'), 1.3, 2.3), 1.3)));

/**
 * Repetitive material handling: an elevator cycle. Every 3 s a fragile can
 * rolls into the pick-up cradle at floor level; the machine must raise each one
 * 0.8 m and set it on the outfeed shelf, which carries it away. A lift-platform
 * mount sits right in the cradle: a platform slid up and down on it passes
 * through the floor, so it can wait below a can and lift it from underneath.
 * Throwing breaks cans (impulse > 6 N·s) and broken cans never count. The
 * throughput term (∫ delivered dt) rewards a steady cycle over a final dump.
 */
export const elevator: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-elevator-cycle',
  title: 'Elevator Cycle',
  summary: 'A fragile can arrives every 3 s in a floor cradle; raise each one 0.8 m onto the outfeed shelf, cycle after cycle.',
  description:
    'Five 1 kg cans are released one every 3 s and roll down the infeed chute along the floor into a pick-up cradle, where a low stop ' +
    'holds them. The outfeed shelf starts right above the stop, 0.8 m up, and slopes gently away so delivered cans roll clear. Build a ' +
    'cyclic handler that raises every can onto the shelf. A lift mount (a slider guide: prismatic joints only) is provided in ' +
    'the middle of the cradle, at mid-height: a platform slid up and down on it passes through the floor and the stop (parts jointed ' +
    'directly to a ground mount do not collide with terrain), so it can drop below a waiting can and come up underneath it; tilt it ' +
    'towards the shelf and the can rolls off at the top. Mind the rhythm: a platform coming down on the next can sits on it. Cans are ' +
    'fragile: an impact impulse above 6 N·s breaks one, and broken cans never count. Scoring: cans delivered intact onto the outfeed ' +
    '(main) and throughput, measured as delivered-can-seconds (∫ delivered dt), which rewards delivering each can soon after it ' +
    'arrives. Two shaping terms reward the highest lift of an intact can in the cradle and how far right an intact can got while at ' +
    'shelf height. Solved when all five cans are on the outfeed intact. Losing a can or the machine out of the cell disqualifies.',
  category: 'automation',
  tags: ['cycle', 'throughput', 'elevator', 'fragile', 'pick-and-place'],
  difficulty: 3,
  ...AUTHOR,
  visual: {
    description: 'Red cans roll down a chute along the floor into a cradle; a raised outfeed shelf leads away to the right above it.',
    camera: { center: { x: 1.2, y: 0.9 }, width: 6.5 },
    accent: '#c0392b',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 8, y: 7 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, wood: MAT.wood, steel: MAT.steel, can: { friction: 0.5, restitution: 0.02, density: 1000, color: '#c0392b' } },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 12, height: 1 }, pose: { x: 2, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'chute', shape: { type: 'box', width: 3.0, height: 0.08 }, pose: { x: 0.2 - 1.5 * Math.cos(CH), y: 0.02 + 1.5 * Math.sin(CH), angle: -CH }, material: 'wood', label: 'Infeed chute' },
    { id: 'cradle-stop', shape: { type: 'box', width: 0.08, height: 0.3 }, pose: { x: 1.55, y: 0.15, angle: 0 }, material: 'steel', label: 'Cradle stop' },
    { id: 'shelf', shape: { type: 'box', width: 2.6, height: 0.1 }, pose: { x: 1.58 + 1.3, y: SHELF_Y - 0.05 - 1.3 * Math.sin(0.03), angle: -0.03 }, material: 'wood', label: 'Outfeed shelf' },
    { id: 'shelf-support', shape: { type: 'box', width: 0.2, height: 0.7 }, pose: { x: 3.9, y: 0.35, angle: 0 }, material: 'wood' },
    { id: 'shelf-end', shape: { type: 'box', width: 0.08, height: 0.3 }, pose: { x: 4.1, y: SHELF_Y + 0.05, angle: 0 }, material: 'wood' },
  ],
  objects: cans,
  joints: [],
  regions: [
    { id: 'outfeed', label: 'Outfeed shelf', role: 'target', shape: { type: 'box', width: 2.3, height: 0.45 }, pose: { x: 2.85, y: SHELF_Y + 0.2, angle: 0 } },
    { id: 'cradle', label: 'Pick-up cradle', role: 'start', shape: { type: 'box', width: 0.5, height: 0.3 }, pose: { x: 1.3, y: 0.15, angle: 0 } },
  ],
  mounts: [
    { id: 'lift', label: 'Lift mount (slider guide in the cradle, mid-height)', on: 'ground', position: { x: 1.37, y: 0.45 }, allowedJoints: ['prismatic'], capacity: 2 },
  ],
  build: {
    spawn: { x: 1.3, y: 0.8, angle: 0 },
    envelope: { min: { x: 0.6, y: 0 }, max: { x: 2.0, y: 2.2 } },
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
  },
  objectives: [
    { id: 'delivered', label: 'Cans delivered intact', goal: 'maximize', weight: 3, expr: DELIVERED, normalize: { worst: 0, best: N } },
    { id: 'throughput', label: 'Throughput (delivered can-seconds)', unit: 'can·s', goal: 'maximize', weight: 1, expr: THROUGHPUT, normalize: { worst: 0, best: 35 } },
    {
      id: 'reach', label: 'Furthest an intact can got towards the shelf at shelf height', unit: 'm', goal: 'maximize', weight: 0.5,
      expr: REACH, normalize: { worst: 1.3, best: 2.3 },
    },
    {
      id: 'peak-lift', label: 'Highest lift of an intact can', unit: 'm', goal: 'maximize', weight: 0.5,
      expr: PEAK_LIFT, normalize: { worst: 0.1, best: SHELF_Y + 0.1 },
    },
  ],
  success: ge(DELIVERED, N),
  penalties: [{ id: 'broken', label: 'Broken cans', expr: tagCount('can', broken('$item')), weight: 0.02 }],
  disqualify: [
    { id: 'can-lost', label: 'A can left the cell', when: tagAny('can', outside('$item', -3.5, -1, 7.5, 6.5)) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.5, -1, 7.5, 6.5) },
  ],
  difficultyLevels: [
    { id: 'fast-cycle', label: 'Fast cycle (2 s)', patch: { events: cans.map((c, i) => ({ at: i * 2, type: 'releaseObject', object: c.id })) } },
    { id: 'eggshell', label: 'Eggshell cans (3 N·s)', patch: { objects: cans.map((c) => ({ ...c, fragile: { maxImpulse: 3 } })) } },
  ],
  reference: {
    baselineFitness: 0,
    targetFitness: 0.9,
    notes:
      'Redesigned (v2): v1 asked for a 1.3 m lift with the envelope (min y 0.28) above the floor cradle, so nothing could get under a can (GA 0.14, no reference). Now the shelf is 0.8 m up right above the cradle stop, the envelope reaches the floor and a lift mount sits in the cradle. Hand-built reference (reference.test.ts): a platform tilted towards the shelf on a vertical position-servo slider on the lift mount, driven by a square-wave cycle in step with the 3 s arrivals.',
  },
};
