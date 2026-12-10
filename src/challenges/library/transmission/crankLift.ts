import {
  box, circle, define, eventCount, gt, jp, machineOutside, mats, maxOver, min, pose, timeWhere, v,
} from './kit';

const lift = jp('lift');
const crank = jp('input');

/**
 * Rotation → linear motion. A challenge-driven input shaft turns at a fixed
 * speed; the invention (no motors) must convert its rotation into vertical
 * travel of a guided 12 kg lift platform. Classic answers: a slider-crank
 * (connecting rod from a crank arm), a cam pushing the platform, or a lever.
 */
export const transCrankLift = define({
  id: 'trans-crank-lift',
  title: 'Crank Lift',
  summary: 'Turn a slowly rotating input shaft into vertical travel of a guided 12 kg lift platform.',
  description:
    'A challenge-owned input shaft (left) turns counter-clockwise at 1.6 rad/s with at most 90 N·m. A 12 kg platform ' +
    'rides in a vertical guide on the right (0 to 1.0 m of travel) and rests on its lower stop. Build a passive ' +
    'linkage — motors are not allowed — that turns the shaft rotation into lift: attach to the shaft hub or its crank ' +
    'pin, to the pin under the platform, and to the frame pivots (low, or overhead for a walking beam). Scored on the peak height reached (half), on the time the platform spends ' +
    'above 0.35 m, and on the number of full lift strokes (rising through 0.45 m). Solved when the platform has been ' +
    'lifted above 0.6 m at least three times. Parts leaving the rig area disqualify.',
  category: 'transmission',
  tags: ['slider-crank', 'rotary-to-linear', 'linkage', 'lift'],
  difficulty: 2,
  visual: {
    description: 'A steel drive disc with a crank pin on the left; a yellow lift platform in a vertical guide rail on the right.',
    camera: { center: v(0.8, 1.1), width: 5 },
    accent: '#d9a441',
  },
  world: { bounds: { min: v(-3, -1), max: v(4, 4) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel', 'cargo'),
  terrain: [
    { id: 'floor', shape: box(7, 0.4), pose: pose(0.5, -0.2), material: 'ground' },
    { id: 'guide', label: 'Guide rail', shape: box(0.08, 2.2), pose: pose(1.05, 1.3), material: 'steel' },
  ],
  objects: [
    { id: 'in-disc', label: 'Input disc', body: 'dynamic', material: 'steel', mass: 3, shapes: [circle(0.16)], pose: pose(0, 0.9), collidesWithMachine: false },
    { id: 'platform', label: 'Lift platform (12 kg)', body: 'dynamic', material: 'cargo', mass: 12, shapes: [box(0.5, 0.1)], pose: pose(0.75, 0.55), tags: ['load'] },
  ],
  joints: [
    { id: 'input', kind: 'revolute', a: 'ground', b: 'in-disc', anchorA: v(0, 0.9), anchorB: v(0, 0), drive: { speed: 1.6, maxTorque: 90 } },
    { id: 'lift', kind: 'prismatic', a: 'ground', b: 'platform', anchorA: v(0.75, 0.55), anchorB: v(0, 0), axis: v(0, 1), limits: [0, 1.0], load: { viscous: 20 } },
  ],
  regions: [],
  mounts: [
    { id: 'hub', label: 'Shaft hub', on: 'in-disc', position: v(0, 0), allowedJoints: ['weld'], capacity: 2 },
    { id: 'crank-pin', label: 'Crank pin', on: 'in-disc', position: v(0.13, 0), allowedJoints: ['revolute', 'distance'], capacity: 2 },
    { id: 'lift-pin', label: 'Platform pin', on: 'platform', position: v(0, -0.05), allowedJoints: ['revolute', 'distance'], capacity: 2 },
    { id: 'frame-pivot', label: 'Frame pivot', on: 'ground', position: v(0.4, 0.25), allowedJoints: ['revolute'], capacity: 2 },
    // Overhead pivot for a walking beam / lever. With only the low frame pivot no lever could raise the platform
    // 0.6 m, and a direct crank -> platform rod jams (the platform pin is 0.75 m to the side of the shaft).
    { id: 'beam-pivot', label: 'Overhead beam pivot', on: 'ground', position: v(0.45, 1.5), allowedJoints: ['revolute'], capacity: 2 },
  ],
  build: {
    spawn: pose(0.2, 0.9),
    envelope: { min: v(-0.7, 0.15), max: v(1.0, 2.0) },
    allowedParts: ['beam', 'plate', 'wheel', 'cam', 'polygon'],
    allowedJoints: ['revolute', 'weld', 'distance'],
    allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 10, maxJoints: 14, maxMass: 30, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 3,
    params: [
      { path: 'objects[platform].mass', distribution: { type: 'uniform', min: 9, max: 16 } },
      { path: 'joints[input].drive.speed', distribution: { type: 'uniform', min: 1.3, max: 2.0 } },
    ],
  },
  metrics: {
    peak: { label: 'Peak lift', unit: 'm', expr: maxOver(lift) },
    strokes: { label: 'Strokes above 0.45 m', expr: eventCount(gt(lift, 0.45)) },
    shaft: { label: 'Input rotation', unit: 'rad', expr: crank },
    mass: { label: 'Mechanism mass', unit: 'kg', expr: { op: 'measure', name: 'mass' } },
  },
  objectives: [
    { id: 'peak', label: 'Peak platform height', unit: 'm', goal: 'maximize', weight: 2, expr: maxOver(lift), normalize: { worst: 0, best: 0.8 } },
    { id: 'held', label: 'Time above 0.35 m', unit: 's', goal: 'maximize', weight: 1, expr: timeWhere(gt(lift, 0.35)), normalize: { worst: 0, best: 6 } },
    { id: 'strokes', label: 'Lift strokes', goal: 'maximize', weight: 1, expr: min(eventCount(gt(lift, 0.45)), 5), normalize: { worst: 0, best: 4 } },
  ],
  success: { op: 'ge', args: [eventCount(gt(lift, 0.6)), 3] },
  penalties: [],
  disqualify: [
    { id: 'out-of-rig', label: 'Mechanism left the rig', when: machineOutside(-2.5, -0.5, 3.5, 3.5) },
  ],
  difficultyLevels: [
    { id: 'heavy-world', label: 'Heavy world (g = 16 m/s²)', patch: { world: { gravity: { x: 0, y: -16 } } } },
    { id: 'lean', label: 'Lean mechanism (≤ 4 parts, ≤ 8 kg)', patch: { build: { limits: { maxParts: 4, maxMass: 8 } } } },
  ],
  reference: {
    baselineFitness: 0.074,
    targetFitness: 0.938,
    notes:
      'challenge-lab 20 gens x 32 (seed 1, 2026-12-10, with the overhead beam pivot): 0.074 -> 0.938, solved at generation 10; 100% valid. Before the overhead pivot: 0.002 -> 0.805, no success (a direct crank -> platform rod jams because the platform pin is 0.75 m to the side, and the low frame pivot cannot raise it 0.6 m). Reference: crank 0.28 m on the hub, 0.6 m coupler, walking beam on the overhead pivot (arms 0.45 / 0.53 m), rod to the platform pin: 3 strokes above 0.6 m, fitness ~0.73 (references.test.ts).',
  },
});
