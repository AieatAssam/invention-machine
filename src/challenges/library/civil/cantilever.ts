import {
  and, box, define, gt, iff, lt, m, machineOutside, mats, pose, posX, posY, tagCount, tagSum, v, or, ever, add, mul, fractionWhere, time,
} from '../transmission/kit';

const held = (ref: string) => and(gt(posY(ref), 0), lt(posX(ref), 4.5));
/** Σ x of every test block still held above the deck line: reach-weighted load capacity. */
const propped = ever(lt(m('minY'), -3.6));
const reachScore = iff(propped, 0, tagSum('load', iff(held('$item'), posX('$item'), 0)));
const heldCount = tagCount('load', held('$item'));
/** Partial credit: time-averaged reach (a block caught then dropped still counts for the time it was held). */
const BLOCK_X = [0.8, 1.6, 2.4, 3.2];
const catchScore = iff(propped, 0, add(...BLOCK_X.map((x, i) => mul(x / 0.7, fractionWhere(and(gt(time(), 2.7), held(`object:block-${i + 1}`)))))));

/**
 * Stable cantilever: anchors exist only on a cliff face. Four 6 kg test blocks
 * are dropped at 0.8, 1.6, 2.4 and 3.2 m from the face; each one still held at
 * the end scores its distance. Propping on the pit floor is impossible (it is
 * 4 m down and touching it disqualifies).
 */
export const civilCantilever = define({
  id: 'civil-cantilever',
  title: 'Cliff Cantilever',
  summary: 'Project a cantilever from a cliff face and catch test blocks as far out as possible.',
  description:
    'A vertical cliff face offers three anchor mounts (at 1.0, 0.4 and −0.2 m height); below is a 4 m deep pit. At ' +
    't = 1.5 s four 6 kg test blocks drop from 1.6 m height at 0.8, 1.6, 2.4 and 3.2 m from the face. Build a passive ' +
    'cantilever (no motors) that catches and holds them. Each block still resting above deck level at the end scores ' +
    'its distance from the face (maximum 8 m in total), so reach matters as much as strength; mass is a secondary ' +
    'objective once at least two blocks are held. Anything reaching down to the pit floor (propping, or parts falling off) zeroes the capacity score. Solved when ' +
    'all four blocks are held with a structure of at most 25 kg.',
  category: 'civil',
  tags: ['cantilever', 'reach', 'structure', 'passive'],
  difficulty: 3,
  visual: { description: 'A sheer rock face with three anchor eyes over a deep pit; four test blocks hang in the air beyond the edge.', camera: { center: v(1.6, 0), width: 9 }, accent: '#b87a5a' },
  world: { bounds: { min: v(-3, -5), max: v(7, 5) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel'),
  terrain: [
    { id: 'cliff', shape: box(2, 8), pose: pose(-1, -1), material: 'ground' },
    { id: 'pit-floor', shape: box(8, 0.5), pose: pose(3, -4.25), material: 'ground' },
  ],
  objects: BLOCK_X.map((x, i) => ({
    id: `block-${i + 1}`, label: `Test block ${i + 1} (6 kg)`, body: 'static' as const, material: 'steel', mass: 6,
    shapes: [box(0.25, 0.2)], pose: pose(x, 1.6), tags: ['load'],
  })),
  joints: [],
  regions: [],
  mounts: [
    { id: 'face-high', label: 'Face anchor (high)', on: 'ground', position: v(0.06, 1.0), allowedJoints: ['revolute', 'weld'], capacity: 2 },
    { id: 'face-mid', label: 'Face anchor (middle)', on: 'ground', position: v(0.06, 0.4), allowedJoints: ['revolute', 'weld'], capacity: 2 },
    { id: 'face-low', label: 'Face anchor (low)', on: 'ground', position: v(0.06, -0.2), allowedJoints: ['revolute', 'weld'], capacity: 2 },
  ],
  build: {
    spawn: pose(1.2, 0.4), envelope: { min: v(0, -1.2), max: v(3.7, 1.45) },
    allowedParts: ['beam', 'plate', 'polygon'], allowedJoints: ['revolute', 'weld', 'distance'], allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 14, maxJoints: 22, maxMass: 60, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxMaterialArea: 2 },
  },
  simulation: { duration: 9, timestep: 1 / 120, settleTime: 1 },
  events: [0, 1, 2, 3].map((i) => ({ at: 1.5, type: 'releaseObject' as const, object: `block-${i + 1}` })),
  variations: {
    count: 4,
    params: [
      { path: 'objects[block-4].mass', distribution: { type: 'uniform', min: 4, max: 10 } },
      { path: 'objects[block-3].mass', distribution: { type: 'uniform', min: 4, max: 10 } },
      { path: 'objects[block-4].pose.x', distribution: { type: 'uniform', min: -0.15, max: 0.15 }, relative: true },
    ],
  },
  metrics: {
    held: { label: 'Blocks held', expr: heldCount },
    reach: { label: 'Reach-weighted capacity (Σ x of held blocks)', unit: 'm', expr: reachScore },
    tip: { label: 'Furthest structure point', unit: 'm', expr: m('maxX') },
    tipDrop: { label: 'Lowest structure point', unit: 'm', expr: m('minY') },
    mass: { label: 'Cantilever mass', unit: 'kg', expr: m('mass') },
  },
  objectives: [
    { id: 'reach', label: 'Reach-weighted capacity', unit: 'm', goal: 'maximize', weight: 3, expr: reachScore, normalize: { worst: 0, best: 8 } },
    { id: 'outreach', label: 'Structure outreach', unit: 'm', goal: 'maximize', weight: 0.5, expr: iff(propped, 0, { op: 'min', args: [m('maxX'), 3.4] }), normalize: { worst: 0.3, best: 3.3 } },
    { id: 'catch', label: 'Time-averaged capacity', unit: 'm', goal: 'maximize', weight: 1, expr: catchScore, normalize: { worst: 0, best: 8 } },
    { id: 'mass', label: 'Cantilever mass (when holding ≥ 2)', unit: 'kg', goal: 'minimize', weight: 1, expr: iff({ op: 'ge', args: [heldCount, 2] }, m('mass'), 60), normalize: { worst: 50, best: 6 } },
  ],
  success: and({ op: 'ge', args: [heldCount, 4] }, lt(m('mass'), 25), { op: 'not', args: [propped] }),
  penalties: [],
  disqualify: [
    { id: 'out-of-bounds', label: 'Structure left the site', when: or(machineOutside(-2.5, -4.5, 6.5, 4.5)) },
  ],
  difficultyLevels: [
    { id: 'pins-only', label: 'Pinned joints only', patch: { build: { allowedJoints: ['revolute', 'distance'] } } },
    { id: 'lean', label: 'Lean (≤ 1.2 m² material)', patch: { build: { limits: { maxMaterialArea: 1.2 } } } },
  ],
  reference: {
    baselineFitness: 0.0056,
    targetFitness: 0.022,
    notes:
      'challenge-lab 10x24: 0.006 -> 0.018-0.022; evolved structures project ~0.9 m but do not yet catch a block. Hand-built reference (references.test.ts): one 3.4 m, 13.6 kg shelf welded to the high face anchor at y = 1.0 m; all four blocks land on it on every variation (fitness 0.96-0.97, reach 7.85-8.1 m). Hard passive brief (difficulty 3): catching requires a stiff horizontal arm under the blocks from the face anchors.',
  },
});
