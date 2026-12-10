import type { ChallengeSpec, Expr, ObjectSpec } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, broken, machineOutside, not, num, obj, outside, pick, slow, touching } from './shared';

const parts = (limit: number): ObjectSpec[] => [
    {
      id: 'cradle', label: 'U-cradle (fixed)', body: 'static', material: 'steel',
      shapes: [
        { type: 'box', width: 0.6, height: 0.06 },
        { type: 'box', width: 0.06, height: 0.3, offset: { x: -0.27, y: 0.15, angle: 0 } },
      ],
      pose: { x: 1.2, y: 0.45, angle: 0 },
    },
    {
      id: 'latch', label: 'J-latch (1 kg, fragile)', body: 'dynamic', material: 'resin', mass: 1,
      shapes: [
        { type: 'box', width: 0.6, height: 0.06 },
        { type: 'box', width: 0.06, height: 0.24, offset: { x: 0.18, y: -0.15, angle: 0 } },
      ],
      pose: { x: 1.02, y: 0.785, angle: 0 }, tags: ['cargo'], fragile: { maxImpulse: limit },
    },
  ];

const sep: Expr = { op: 'distance', a: obj('latch'), b: 'region:cradle-cup' };
const separated: Expr = and(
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
 * and set down. It is fragile (2.5 N·s impact limit), so it cannot simply be
 * smashed loose. Score uses the FINAL separation, measured only when unbroken.
 */
export const separateHooks: ChallengeSpec = {
  formatVersion: 1,
  id: 'dexterity-separate-hooks',
  title: 'Unhook the Latch',
  summary: 'Lift a fragile J-shaped latch out of the U-shaped cradle it is hooked into and set it down well clear.',
  description:
    'A 1 kg J-shaped latch hangs hooked into a U-shaped cradle fixed to a wall: its tab dips inside the cradle and its ' +
    'bar rests on the cradle lip. Pulling it sideways only jams the tab against the lip — it must be lifted at least ' +
    '0.25 m, moved clear and put down. The latch is fragile: an impact over 2.5 N·s breaks it, which zeroes the ' +
    'separation score and costs a penalty. The machine may anchor to the floor mount. Scored on the final distance of ' +
    'the unbroken latch from the cradle (weight 2), the time it rests separated, still and released (weight 3) and a ' +
    'shaping term for the largest separation reached (weight 0.5). Solved when the unbroken latch rests at least 0.9 m ' +
    'from the cradle, released, for 2 continuous seconds.',
  category: 'dexterity',
  tags: ['unhooking', 'interlock', 'fragile', 'lift-and-clear', 'anchored'],
  difficulty: 4,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A steel U-cradle bolted to a brick wall; a pale J-shaped latch hangs with its tab hooked inside the cradle.',
    camera: { center: { x: 0.6, y: 0.7 }, width: 4.5 },
    accent: '#c0a060',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 5, y: 5 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ...pick(['concrete', 'steel']), resin: { friction: 0.5, restitution: 0.1, density: 400, color: '#e8d8a8' } },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 9, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'concrete' },
    { id: 'wall', shape: { type: 'box', width: 0.2, height: 2.0 }, pose: { x: 1.6, y: 1.0, angle: 0 }, material: 'concrete' },
  ],
  objects: parts(2.5),
  joints: [],
  regions: [
    { id: 'cradle-cup', label: 'Cradle', role: 'info', shape: { type: 'box', width: 0.5, height: 0.3 }, pose: { x: 1.23, y: 0.6, angle: 0 } },
  ],
  mounts: [
    { id: 'base', label: 'Floor mount', on: 'ground', position: { x: 0.2, y: 0.03 }, allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 2 },
  ],
  build: {
    spawn: { x: -0.2, y: 0.7, angle: 0 },
    envelope: { min: { x: -1.2, y: 0 }, max: { x: 0.68, y: 1.8 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 12, maxJoints: 16, maxMass: 50, maxMotors: 3, maxMotorTorque: 120, maxMotorSpeed: 4, maxPower: 400 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 1 },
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
  },
  objectives: [
    { id: 'separation', label: 'Final separation (unbroken)', unit: 'm', goal: 'maximize', weight: 2, expr: { op: 'if', args: [broken('latch'), 0, { op: 'min', args: [sep, 1.2] }] }, normalize: { worst: 0.25, best: 1.2 } },
    { id: 'separated', label: 'Time separated & released', unit: 's', goal: 'maximize', weight: 3, expr: { op: 'timeWhere', args: [separated] }, normalize: { worst: 0, best: 7 } },
    { id: 'peak', label: 'Largest separation (shaping)', unit: 'm', goal: 'maximize', weight: 0.5, expr: { op: 'maxOver', args: [{ op: 'min', args: [sep, 1.2] }] }, normalize: { worst: 0.25, best: 1.2 } },
  ],
  success: { op: 'heldFor', seconds: 2, args: [separated] },
  penalties: [
    { id: 'broken', label: 'Latch broken', expr: num(broken('latch')), weight: 0.3 },
  ],
  disqualify: [
    { id: 'latch-lost', label: 'Latch thrown out of the cell', when: outside('latch', -3.5, 4.5, -1, 4) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.8, 4.8, -1, 4.8) },
  ],
  difficultyLevels: [
    { id: 'brittle', label: 'Brittle latch (1.2 N·s)', patch: { objects: parts(1.2) } },
  ],
  reference: { notes: '' },
};
