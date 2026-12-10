import type { ChallengeSpec, Expr, ObjectSpec } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, broken, machineOutside, not, num, obj, outside, pick, slow, touching } from './shared';

const parts = (limit: number): ObjectSpec[] => [
    {
      id: 'cradle', label: 'U-cradle (fixed)', body: 'static', material: 'steel',
      shapes: [
        { type: 'box', width: 0.6, height: 0.06 },
        { type: 'box', width: 0.06, height: 0.3, offset: { x: -0.27, y: 0.15, angle: 0 } },
      ],
      pose: { x: 1.2, y: 0.2, angle: 0 },
    },
    {
      id: 'latch', label: 'J-latch (1 kg, fragile)', body: 'dynamic', material: 'resin', mass: 1,
      shapes: [
        { type: 'box', width: 0.8, height: 0.06 },
        { type: 'box', width: 0.06, height: 0.24, offset: { x: 0.18, y: -0.15, angle: 0 } },
      ],
      pose: { x: 1.02, y: 0.535, angle: 0 }, tags: ['cargo'], fragile: { maxImpulse: limit },
    },
  ];

const sep: Expr = { op: 'distance', a: obj('latch'), b: 'region:cradle-cup' };
/** Flung: the latch ever moved faster than 2 m/s (it must be lifted off, not knocked across the room). */
const thrown: Expr = { op: 'gt', args: [{ op: 'maxOver', args: [{ op: 'speed', ref: obj('latch') }] }, 2] };
const separated: Expr = and(
  not(thrown),
  { op: 'gt', args: [sep, 0.9] },
  slow('latch', 0.05),
  not(touching(obj('latch'), obj('cradle'))),
  not(touching(obj('latch'), 'machine')),
  not(broken('latch')),
);

/**
 * Unhook two interlocked parts. A J-shaped latch hangs with its tab down
 * inside a wall-mounted cradle (an open-topped U). Pulling sideways jams the
 * tab against the cradle lip; the latch has to be lifted clear, swung away
 * and set down. It is fragile (4 N·s impact limit), so it cannot simply be
 * smashed loose. Score uses the FINAL separation, measured only when unbroken.
 */
export const separateHooks: ChallengeSpec = {
  formatVersion: 1,
  id: 'dexterity-separate-hooks',
  title: 'Unhook the Latch',
  summary: 'Lift a fragile J-shaped latch out of the U-shaped cradle it is hooked into and set it down well clear.',
  description:
    'A 1 kg J-shaped latch (0.8 m bar) hangs hooked into a U-shaped cradle fixed to a wall: its tab dips inside the cradle and its ' +
    'bar rests on the cradle lip. Pulling it sideways only jams the tab against the lip — it must be lifted at least ' +
    '0.25 m, moved clear and put down. The latch is fragile: an impact over 4 N·s breaks it, which zeroes the ' +
    'separation score and costs a small penalty; so does flinging it faster than 2 m/s. The machine is built above the latch and may anchor to the pillar mount. Scored on the final distance of ' +
    'the unbroken latch from the cradle (weight 2), the time it rests separated, still and released (weight 3) and a ' +
    'shaping terms for touching the latch and for the largest separation reached. Solved when the unbroken, never-flung latch rests at least 0.9 m ' +
    'from the cradle, released, for 2 continuous seconds.',
  category: 'dexterity',
  tags: ['unhooking', 'interlock', 'fragile', 'lift-and-clear', 'anchored'],
  difficulty: 4,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A steel U-cradle bolted to a brick wall; a pale J-shaped latch hangs with its tab hooked inside the cradle; a short pillar with an anchor stands to the left.',
    camera: { center: { x: 0.6, y: 0.7 }, width: 4.5 },
    accent: '#c0a060',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 5, y: 5 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ...pick(['concrete', 'steel']), resin: { friction: 0.5, restitution: 0.1, density: 400, color: '#e8d8a8' } },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 9, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'concrete' },
    { id: 'pillar', shape: { type: 'box', width: 0.3, height: 0.7 }, pose: { x: 0.2, y: 0.35, angle: 0 }, material: 'concrete' },
    { id: 'wall', shape: { type: 'box', width: 0.2, height: 2.0 }, pose: { x: 1.6, y: 1.0, angle: 0 }, material: 'concrete' },
  ],
  objects: parts(4),
  joints: [],
  regions: [
    { id: 'cradle-cup', label: 'Cradle', role: 'info', shape: { type: 'box', width: 0.5, height: 0.3 }, pose: { x: 1.23, y: 0.35, angle: 0 } },
  ],
  mounts: [
    { id: 'base', label: 'Pillar mount', on: 'ground', position: { x: 0.2, y: 0.73 }, allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 2 },
  ],
  build: {
    spawn: { x: 0.3, y: 1.2, angle: 0 },
    envelope: { min: { x: -0.9, y: 0.7 }, max: { x: 1.45, y: 2.2 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 12, maxJoints: 16, maxMass: 50, maxMotors: 3, maxMotorTorque: 120, maxMotorSpeed: 4, maxPower: 400 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 0.3 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[latch].mass', distribution: { type: 'uniform', min: 0.7, max: 1.5 } },
      { path: 'materials.resin.friction', distribution: { type: 'uniform', min: 0.3, max: 0.8 } },
      { path: 'materials.steel.friction', distribution: { type: 'uniform', min: 0.3, max: 0.6 } },
    ],
  },
  metrics: {
    separation: { label: 'Final separation', unit: 'm', expr: sep },
    peakSep: { label: 'Largest separation', unit: 'm', expr: { op: 'maxOver', args: [sep] } },
    sepTime: { label: 'Time separated & released', unit: 's', expr: { op: 'timeWhere', args: [separated] } },
    broken: { label: 'Latch broken', expr: num(broken('latch')) },
    peakSpeed: { label: 'Peak latch speed', unit: 'm/s', expr: { op: 'maxOver', args: [{ op: 'speed', ref: obj('latch') }] } },
  },
  objectives: [
    { id: 'separation', label: 'Final separation (unbroken, not flung)', unit: 'm', goal: 'maximize', weight: 2, expr: { op: 'if', args: [{ op: 'or', args: [broken('latch'), thrown] }, 0, { op: 'min', args: [sep, 1.2] }] }, normalize: { worst: 0.25, best: 1.2 } },
    { id: 'separated', label: 'Time separated & released', unit: 's', goal: 'maximize', weight: 3, expr: { op: 'timeWhere', args: [separated] }, normalize: { worst: 0, best: 7 } },
    { id: 'contact', label: 'Touched the latch (shaping)', goal: 'maximize', weight: 0.3, expr: num({ op: 'ever', args: [touching(obj('latch'), 'machine')] }), normalize: { worst: 0, best: 1 } },
    { id: 'peak', label: 'Largest separation (shaping)', unit: 'm', goal: 'maximize', weight: 0.5, expr: { op: 'maxOver', args: [{ op: 'min', args: [sep, 1.2] }] }, normalize: { worst: 0.25, best: 1.2 } },
  ],
  success: { op: 'heldFor', seconds: 2, args: [separated] },
  penalties: [
    { id: 'broken', label: 'Latch broken', expr: num(broken('latch')), weight: 0.05 },
    { id: 'flung', label: 'Latch flung (> 2 m/s)', expr: num(thrown), weight: 0.1 },
  ],
  disqualify: [
    { id: 'latch-lost', label: 'Latch thrown out of the cell', when: outside('latch', -3.5, 4.5, -1, 4) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.8, 4.8, -1, 4.8) },
  ],
  difficultyLevels: [
    { id: 'brittle', label: 'Brittle latch (2 N·s)', patch: { objects: parts(2) } },
  ],
  reference: {
    baselineFitness: 0.125,
    targetFitness: 0.316,
    notes: 'GA 30 gen × 40: a pillar-mounted arm levers the tab up over the cradle lip and drags the latch 0.83 m clear (peak speed 1.8 m/s, unbroken). An earlier version without the 2 m/s fling limit and with a 1 s settle phase was \'solved\' by machines falling onto the latch and knocking it 3 m away — closed by the fling rule and a 0.3 s settle.',
  },
};
