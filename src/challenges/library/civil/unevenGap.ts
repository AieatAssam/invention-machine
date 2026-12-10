import {
  and, box, define, gt, iff, inRegion, lt, m, machineOutside, mats, max, minOver, or, pose, posX, posY, v,
} from '../transmission/kit';

const rollerY = posY('object:roller');
const fell = lt(minOver(rollerY), -0.8);
/** Progress of the roller towards the LOW (left) bank: positive leftwards; zero once it has dropped into the gap. */
const progress = iff(fell, 0, max(0, { op: 'sub', args: [6, posX('object:roller')] }));

/**
 * Span an irregular gap: the banks differ in height by 1 m, the gap floor is
 * uneven, and the anchors are asymmetric (including one on a rock outcrop in
 * the gap). A wheel rolls down from the high bank; a block drops mid-span.
 */
export const civilUnevenGap = define({
  id: 'civil-uneven-gap',
  title: 'Uneven Gap',
  summary: 'Bridge a 3.5 m gap between banks of different heights using asymmetric anchors.',
  description:
    'The right bank is 1 m higher than the left one, and a jagged rock rises from the bottom of the 3.5 m gap. Anchor ' +
    'mounts are irregular: two on the left bank (deck level and 1 m lower), two on the right (deck level and 0.8 m ' +
    'lower) and one on top of the rock. Build a passive bridge (no motors). A 20 kg wheel rolls down from the high ' +
    'right bank and must reach the low left bank; at t = 5 s a 50 kg block drops onto mid-span. Scored on how far the ' +
    'wheel travels toward the left bank (nothing if it ever drops into the gap), on keeping the block up, and on low ' +
    'bridge mass (counted only once the wheel is past mid-span). Solved when the wheel reaches the left bank and the block is still above the gap edge. ' +
    'The build area extends 1.2 m past the left bank edge so that a passive stop can be fitted on the low bank: a wheel rolling on flat ground ' +
    'otherwise never stops, and a stop inside the old area (x ≥ -0.3 m) could only catch it at about x ≥ 0, short of the bank.',
  category: 'civil',
  tags: ['bridge', 'irregular', 'asymmetric', 'structure'],
  difficulty: 3,
  visual: { description: 'A low left bank and a high right bank with a jagged rock between them; anchor plates at odd heights.', camera: { center: v(1.75, 0), width: 12 }, accent: '#a08060' },
  world: { bounds: { min: v(-8, -7), max: v(12, 6) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'rubber', 'steel'),
  terrain: [
    { id: 'left-bank', shape: box(8, 6), pose: pose(-4, -3), material: 'ground' },
    { id: 'right-bank', shape: box(8, 7), pose: pose(7.5, -2.5), material: 'ground' },
    { id: 'gap-floor', shape: { type: 'polyline', points: [v(0, -6), v(0.8, -5.2), v(1.3, -3.4), v(1.6, -1.6), v(1.9, -3.2), v(2.6, -4.8), v(3.5, -5.5)] }, material: 'ground' },
  ],
  objects: [
    { id: 'roller', label: 'Test wheel (20 kg)', body: 'dynamic', material: 'rubber', mass: 20, shapes: [{ type: 'circle', radius: 0.3 }], pose: pose(6, 1.3), velocity: { x: -1.8, y: 0 }, tags: ['load'] },
    { id: 'block', label: 'Drop block (50 kg)', body: 'static', material: 'steel', mass: 50, shapes: [box(0.5, 0.5)], pose: pose(1.75, 3), tags: ['load'] },
  ],
  joints: [],
  regions: [
    { id: 'left-bank', label: 'Low bank', role: 'target', shape: { type: 'box', width: 4, height: 1.5 }, pose: pose(-2.2, 0.75) },
    { id: 'span', label: 'Span', role: 'info', shape: { type: 'box', width: 3.5, height: 4 }, pose: pose(1.75, 0.5) },
  ],
  mounts: [
    { id: 'left-deck', label: 'Left deck anchor', on: 'ground', position: v(0, 0), allowedJoints: ['revolute', 'weld'], capacity: 2 },
    { id: 'left-low', label: 'Left low anchor', on: 'ground', position: v(0, -1), allowedJoints: ['revolute', 'weld'], capacity: 2 },
    { id: 'right-deck', label: 'Right deck anchor', on: 'ground', position: v(3.5, 1), allowedJoints: ['revolute', 'weld'], capacity: 2 },
    { id: 'right-low', label: 'Right low anchor', on: 'ground', position: v(3.5, 0.2), allowedJoints: ['revolute', 'weld'], capacity: 2 },
    { id: 'rock', label: 'Rock outcrop anchor', on: 'ground', position: v(1.6, -1.6), allowedJoints: ['revolute', 'weld'], capacity: 2 },
  ],
  build: {
    spawn: pose(1.75, 0), envelope: { min: v(-1.5, -1.7), max: v(3.8, 1.4) },
    allowedParts: ['beam', 'plate', 'polygon'], allowedJoints: ['revolute', 'weld', 'distance'], allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 120, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxMaterialArea: 3 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 1.5 },
  events: [{ at: 5, type: 'releaseObject', object: 'block' }],
  variations: {
    count: 4,
    params: [
      { path: 'objects[roller].mass', distribution: { type: 'uniform', min: 15, max: 28 } },
      { path: 'objects[roller].velocity.x', distribution: { type: 'uniform', min: -2.4, max: -1.2 } },
      { path: 'objects[block].pose.x', distribution: { type: 'uniform', min: 1.0, max: 2.5 } },
    ],
  },
  metrics: {
    rollerX: { label: 'Wheel final x', unit: 'm', expr: posX('object:roller') },
    blockY: { label: 'Block final height', unit: 'm', expr: posY('object:block') },
    mass: { label: 'Bridge mass', unit: 'kg', expr: m('mass') },
    peakForce: { label: 'Peak joint force', unit: 'N', expr: m('peakJointForce') },
  },
  objectives: [
    { id: 'crossing', label: 'Wheel progress to the low bank', unit: 'm', goal: 'maximize', weight: 3, expr: progress, normalize: { worst: 0, best: 8 } },
    { id: 'block', label: 'Block held up', unit: 'm', goal: 'maximize', weight: 2, expr: posY('object:block'), normalize: { worst: -5, best: 0.2 } },
    // mass only counts once the wheel got past mid-span without dropping (a flimsy build that carries nothing must not
    // collect the economy term)
    { id: 'economy', label: 'Bridge mass (once the wheel is past mid-span)', unit: 'kg', goal: 'minimize', weight: 0.5, expr: iff(gt(progress, 4.25), m('mass'), 120), normalize: { worst: 120, best: 15 } },
  ],
  success: and(inRegion('object:roller', 'left-bank'), gt(posY('object:block'), -0.5)),
  penalties: [
    { id: 'overstress', label: 'Joints overstressed (per 30 kN above 30 kN)', expr: { op: 'div', args: [{ op: 'sub', args: [m('peakJointForce'), 30000] }, 30000] }, weight: 0.2 },
  ],
  disqualify: [
    { id: 'out-of-bounds', label: 'Structure left the site', when: machineOutside(-7.5, -6.5, 11.5, 5.5) },
    { id: 'roller-lost', label: 'Wheel left the world', when: or(lt(posX('object:roller'), -7.5), gt(posX('object:roller'), 11.5)) },
  ],
  difficultyLevels: [
    { id: 'lean', label: 'Lean budget (50 kg)', patch: { build: { limits: { maxMass: 50, maxMaterialArea: 1.5 } } } },
  ],
  reference: {
    baselineFitness: 0.627,
    targetFitness: 0.775,
    notes:
      'challenge-lab 20 gens x 32 (seed 1, 2026-12-10), economy gated on mid-span: 0.627 -> 0.775 (block held, wheel stops at x = 0.3 m: the old build area (x >= -0.3 m) left no room for a stop on the low bank). Build area widened to x >= -1.5 m. Hand-built reference (references.test.ts): 3.6 m sloped deck welded to both deck anchors, 1.4 m sill on the low-bank deck anchor, 0.4 m stop plate at x = -1.2 m: wheel rests at x = -0.45 to -0.85 m on all 5 variations (success, fitness 0.85-0.88, 65.5 kg).',
  },
});
