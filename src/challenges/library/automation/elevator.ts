import type { ChallengeSpec, Expr, ObjectSpec } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, and, broken, ge, inRegion, integral, machineOutside, maxOver, not, outside, posY, tagAny,
  tagCount, tagMean, tagMax, min, iff, gt, posX, clamp,
} from './kit';

const N = 6;
const PERIOD = 2.5;
const DURATION = 20;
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

/** Height of each can, counted only once it is past the infeed (x > 1.1 m), so holding the queue up on the chute earns nothing. */
const LIFT: Expr = tagMean('can', iff(gt(posX('$item'), 1.1), min(posY('$item'), 1.4), 0.1));
/** Highest any intact can has been raised past the cradle at any moment (exploration gradient). */
const PEAK_LIFT: Expr = maxOver(tagMax('can', iff(and(gt(posX('$item'), 1.1), not(broken('$item'))), min(posY('$item'), 1.4), 0.1)));

/**
 * Furthest right an intact can has been carried while above shelf level (y > 1.15 m): the rung between
 * "lifted high" and "set on the shelf" (the shelf edge is at x 2.1 m, the outfeed zone starts at 2.15 m).
 */
const REACH: Expr = maxOver(tagMax('can', iff(and(gt(posY('$item'), 1.15), not(broken('$item'))), clamp(posX('$item'), 1.5, 2.6), 1.5)));

/**
 * Repetitive material handling: an elevator cycle. Every 2.5 s a fragile can
 * rolls into the pick-up cradle at floor level; the machine must lift each one
 * 1.3 m and set it on the outfeed shelf, which carries it away. Throwing breaks
 * cans (impulse > 6 N·s) and broken cans never count. The
 * throughput term (∫ delivered dt) rewards a steady cycle over a final dump.
 */
export const elevator: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-elevator-cycle',
  title: 'Elevator Cycle',
  summary: 'A fragile can arrives every 2.5 s at floor level; lift each one 1.3 m onto the outfeed shelf, cycle after cycle.',
  description:
    'Six 1 kg cans are released one every 2.5 s and roll down the infeed chute into a pick-up cradle on the floor. The outfeed shelf ' +
    'starts 1.3 m higher, to the right, and slopes gently away so delivered cans roll clear. Build a cyclic handler — bucket elevator, ' +
    'rotary lift arm, paddle wheel, scissor lift — that delivers every can. Cans are fragile: an impact impulse above 6 N·s (roughly a ' +
    '1.5 m free drop, or a hard knock) breaks one, and broken cans never count. Scoring: cans delivered intact onto the outfeed (main) and throughput, ' +
    'measured as delivered-can-seconds (∫ delivered dt), which rewards delivering each can soon after it arrives. Two small shaping terms reward the highest lift of an intact can past the cradle ' +
    'and how far right an intact can was carried while above shelf level. Solved when all six cans ' +
    'are on the outfeed intact. Losing a can or the machine out of the cell disqualifies.',
  category: 'automation',
  tags: ['cycle', 'throughput', 'elevator', 'fragile', 'pick-and-place'],
  difficulty: 4,
  ...AUTHOR,
  visual: {
    description: 'Red cans roll down a chute into a floor cradle; a raised outfeed shelf leads away to the right above a machine bay.',
    camera: { center: { x: 1.3, y: 1.3 }, width: 8 },
    accent: '#c0392b',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 8, y: 7 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, wood: MAT.wood, steel: MAT.steel, can: { friction: 0.5, restitution: 0.02, density: 1000, color: '#c0392b' } },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 12, height: 1 }, pose: { x: 2, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'chute', shape: { type: 'box', width: 3.0, height: 0.08 }, pose: { x: 0.2 - 1.5 * Math.cos(CH), y: 0.02 + 1.5 * Math.sin(CH), angle: -CH }, material: 'wood', label: 'Infeed chute' },
    { id: 'cradle-stop', shape: { type: 'box', width: 0.08, height: 0.14 }, pose: { x: 1.55, y: 0.07, angle: 0 }, material: 'steel', label: 'Cradle stop' },
    { id: 'shelf', shape: { type: 'box', width: 2.6, height: 0.1 }, pose: { x: 3.4, y: 1.25, angle: -0.04 }, material: 'wood', label: 'Outfeed shelf' },
    { id: 'shelf-support', shape: { type: 'box', width: 0.2, height: 1.2 }, pose: { x: 4.6, y: 0.6, angle: 0 }, material: 'wood' },
    { id: 'shelf-end', shape: { type: 'box', width: 0.08, height: 0.3 }, pose: { x: 4.68, y: 1.35, angle: 0 }, material: 'wood' },
  ],
  objects: cans,
  joints: [],
  regions: [
    { id: 'outfeed', label: 'Outfeed shelf', role: 'target', shape: { type: 'box', width: 2.5, height: 0.5 }, pose: { x: 3.4, y: 1.5, angle: 0 } },
    { id: 'cradle', label: 'Pick-up cradle', role: 'start', shape: { type: 'box', width: 0.5, height: 0.3 }, pose: { x: 1.25, y: 0.15, angle: 0 } },
  ],
  mounts: [
    { id: 'lift-pivot', label: 'Lift pivot', on: 'ground', position: { x: 1.75, y: 0.6 }, capacity: 2 },
    { id: 'head-pivot', label: 'Head pivot (shelf height)', on: 'ground', position: { x: 1.95, y: 1.5 }, capacity: 2 },
    { id: 'cradle-post', label: 'Post behind the cradle', on: 'ground', position: { x: 0.8, y: 0.9 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 1.4, y: 1.2, angle: 0 },
    envelope: { min: { x: 0.6, y: 0.28 }, max: { x: 2.1, y: 2.6 } },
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
      { path: 'events[2].at', distribution: { type: 'uniform', min: -0.4, max: 0.4 }, relative: true },
    ],
  },
  metrics: {
    delivered: { label: 'Cans delivered intact', expr: DELIVERED },
    throughput: { label: 'Delivered can-seconds', unit: 'can·s', expr: THROUGHPUT },
    broken: { label: 'Broken cans', expr: tagCount('can', broken('$item')) },
    lift: { label: 'Best mean lift past the cradle', unit: 'm', expr: maxOver(LIFT) },
    reach: { label: 'Furthest x of an intact can above shelf level', unit: 'm', expr: REACH },
  },
  objectives: [
    { id: 'delivered', label: 'Cans delivered intact', goal: 'maximize', weight: 3, expr: DELIVERED, normalize: { worst: 0, best: N } },
    { id: 'throughput', label: 'Throughput (delivered can-seconds)', unit: 'can·s', goal: 'maximize', weight: 1, expr: THROUGHPUT, normalize: { worst: 0, best: 45 } },
    {
      id: 'reach', label: 'Furthest an intact can was carried towards the shelf at shelf height', unit: 'm', goal: 'maximize', weight: 0.5,
      expr: REACH, normalize: { worst: 1.5, best: 2.6 },
    },
    {
      id: 'peak-lift', label: 'Highest lift of an intact can', unit: 'm', goal: 'maximize', weight: 0.5,
      expr: PEAK_LIFT, normalize: { worst: 0.1, best: 1.4 },
    },
  ],
  success: ge(DELIVERED, N),
  penalties: [{ id: 'broken', label: 'Broken cans', expr: tagCount('can', broken('$item')), weight: 0.02 }],
  disqualify: [
    { id: 'can-lost', label: 'A can left the cell', when: tagAny('can', outside('$item', -3.5, -1, 7.5, 6.5)) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.5, -1, 7.5, 6.5) },
  ],
  difficultyLevels: [
    { id: 'fast-cycle', label: 'Fast cycle (1.5 s)', patch: { events: cans.map((c, i) => ({ at: i * 1.5, type: 'releaseObject', object: c.id })) } },
    { id: 'eggshell', label: 'Eggshell cans (3 N·s)', patch: { objects: cans.map((c) => ({ ...c, fragile: { maxImpulse: 3 } })) } },
  ],
  reference: {
    baselineFitness: 0.003,
    targetFitness: 0.01,
    notes:
      'Lab (nominal): weak gradient. 10 gens x 24 reached 0.008, 30 gens x 40 reached 0.010 (best can raised to 0.22 m, none delivered): random machines rarely get under a can in the cradle. The lift and peak-lift terms reward any can raised past x 1.1 m; the intended answer is a timed lifting arm or bucket wheel on the lift pivot that tips each can onto the shelf. Hard on purpose (difficulty 4).',
  },
};

