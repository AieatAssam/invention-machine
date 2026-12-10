import type { ChallengeSpec, Expr } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, distTo, inRegion, machineOutside, num, obj, outside, pick, slow, touching } from './shared';

/** Weight of the box (follows the mass variation). */
const weight: Expr = { op: 'mul', args: [{ op: 'mass', ref: obj('box') }, 9.81] };

/**
 * Box set down in the tray: inside the tray zone, nearly still, and the drop-off table carries at least 80 % of its
 * weight (so a box still hanging from the arm, or merely brushing the table, does not count).
 */
const placed = and(
  inRegion('box', 'tray'),
  { op: 'ge', args: [{ op: 'contactForce', a: obj('box'), b: obj('dropoff') }, { op: 'mul', args: [0.8, weight] }] },
  slow('box', 0.1),
);

/**
 * Pick-and-place with a fixed-base arm. The machine may anchor on a pedestal
 * mount between two tables; the box must be lifted from the right table into
 * the tray on the left table and set down there. The box has a lifting eye
 * (it sits flush on its table and the part library has no gripper).
 * Anti-exploit: placement requires rest AND the drop-off table carrying at
 * least 80 % of the box's weight (a box still hanging from the arm does not
 * count); progress is the FINAL distance; dropping on the floor is penalised;
 * throwing it away disqualifies.
 */
export const pickPlace: ChallengeSpec = {
  formatVersion: 1,
  id: 'handling-pick-place',
  title: 'Pick and Place',
  summary: 'Move a box from the pick-up table into the tray on the drop-off table and let go of it there.',
  description:
    'A 3 kg box (0.3 m) sits on a pick-up table 1.15 m to the right of a pedestal. A tray on the drop-off table 1.15 m to ' +
    'the left of the pedestal is the destination. The box sits flush on its table, so nothing can slide under it; instead ' +
    'it has a lifting eye on top that accepts a pin or a link. Build a manipulator (it may anchor to the pedestal mount ' +
    'with pins, welds or sliders, and hook onto the eye) that lifts the box over the pedestal and sets it down in the tray. ' +
    'The box counts as placed while it is inside the tray zone, nearly still (< 0.1 m/s) and the drop-off table carries at ' +
    'least 80 % of its weight — a box still hanging from the arm does not count. Scored on the final distance of the box ' +
    'from the tray (weight 2), the time it spends placed (weight 3), and two small shaping terms: how far the arm reaches ' +
    'toward the pick-up table and how high the box is lifted. Dropping the box on the floor costs a penalty; flinging it ' +
    'out of the cell disqualifies. Solved when the box stays placed for 2 continuous seconds.',
  category: 'handling',
  tags: ['pick-and-place', 'manipulator', 'arm', 'anchored'],
  difficulty: 4,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A grey pedestal between two wooden tables; a yellow box with a lifting eye on the right table and a shallow tray on the left one.',
    camera: { center: { x: 0, y: 1 }, width: 6.5 },
    accent: '#d9a441',
  },
  world: { bounds: { min: { x: -5, y: -2 }, max: { x: 5, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['ground', 'concrete', 'wood', 'cargo']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 10, height: 1 }, pose: { x: 0, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'pedestal', shape: { type: 'box', width: 0.4, height: 0.6 }, pose: { x: 0, y: 0.3, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    { id: 'pickup', label: 'Pick-up table', body: 'static', material: 'wood', shapes: [{ type: 'box', width: 0.8, height: 0.5 }], pose: { x: 1.15, y: 0.25, angle: 0 } },
    {
      id: 'dropoff', label: 'Drop-off table with tray', body: 'static', material: 'wood',
      shapes: [
        { type: 'box', width: 0.9, height: 0.5 },
        { type: 'box', width: 0.05, height: 0.15, offset: { x: -0.4, y: 0.325, angle: 0 } },
        { type: 'box', width: 0.05, height: 0.15, offset: { x: 0.4, y: 0.325, angle: 0 } },
      ],
      pose: { x: -1.15, y: 0.25, angle: 0 },
    },
    {
      id: 'box', label: 'Box (3 kg)', body: 'dynamic', material: 'cargo', mass: 3,
      shapes: [{ type: 'box', width: 0.3, height: 0.3 }], pose: { x: 1.15, y: 0.65, angle: 0 }, tags: ['cargo'],
    },
  ],
  joints: [],
  regions: [
    { id: 'tray', label: 'Tray', role: 'target', shape: { type: 'box', width: 0.75, height: 0.35 }, pose: { x: -1.15, y: 0.68, angle: 0 } },
    { id: 'pick', label: 'Pick-up spot', role: 'start', shape: { type: 'box', width: 0.8, height: 0.4 }, pose: { x: 1.15, y: 0.7, angle: 0 } },
  ],
  mounts: [
    { id: 'base', label: 'Pedestal mount', on: 'ground', position: { x: 0, y: 0.63 }, allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 2 },
    // Lifting eye on top of the box (pins / links only). The box sits flush on the table, so nothing can get under it
    // and this planar part library has no gripper: a hook or link on the eye is the intended grip.
    { id: 'eye', label: 'Lifting eye on the box', on: 'box', position: { x: 0, y: 0.15 }, allowedJoints: ['revolute', 'distance'], capacity: 1 },
  ],
  build: {
    spawn: { x: 0, y: 1.2, angle: 0 },
    envelope: { min: { x: -1.3, y: 0.6 }, max: { x: 1.3, y: 2.4 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 12, maxJoints: 16, maxMass: 60, maxMotors: 4, maxMotorTorque: 300, maxMotorSpeed: 4, maxPower: 800 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[box].pose.x', distribution: { type: 'uniform', min: -0.15, max: 0.15 }, relative: true },
      { path: 'objects[box].mass', distribution: { type: 'uniform', min: 2, max: 5 } },
      { path: 'materials.cargo.friction', distribution: { type: 'uniform', min: 0.4, max: 0.8 } },
    ],
  },
  metrics: {
    boxX: { label: 'Box final x', unit: 'm', expr: { op: 'posX', ref: obj('box') } },
    gap: { label: 'Final distance to tray', unit: 'm', expr: distTo('box', 'tray') },
    placedTime: { label: 'Time placed', unit: 's', expr: { op: 'timeWhere', args: [placed] } },
    peakY: { label: 'Peak box height', unit: 'm', expr: { op: 'maxOver', args: [{ op: 'posY', ref: obj('box') }] } },
  },
  objectives: [
    { id: 'proximity', label: 'Box ends near the tray', unit: 'm', goal: 'minimize', weight: 2, expr: distTo('box', 'tray'), normalize: { worst: 2.1, best: 0 } },
    { id: 'placed', label: 'Time placed and released', unit: 's', goal: 'maximize', weight: 3, expr: { op: 'timeWhere', args: [placed] }, normalize: { worst: 0, best: 8 } },
    { id: 'reach', label: 'Arm reaches the pick-up table (shaping)', unit: 'm', goal: 'maximize', weight: 0.25, expr: { op: 'maxOver', args: [{ op: 'min', args: [{ op: 'measure', name: 'maxX' }, 1.0] }] }, normalize: { worst: 0.5, best: 1.0 } },
    { id: 'lift', label: 'Peak box height (shaping)', unit: 'm', goal: 'maximize', weight: 0.5, expr: { op: 'maxOver', args: [{ op: 'min', args: [{ op: 'posY', ref: obj('box') }, 1.3] }] }, normalize: { worst: 0.65, best: 1.3 } },
  ],
  success: { op: 'heldFor', seconds: 2, args: [placed] },
  penalties: [
    { id: 'dropped', label: 'Box dropped on the floor', expr: num({ op: 'ever', args: [touching(obj('box'), 'terrain')] }), weight: 0.15 },
  ],
  disqualify: [
    { id: 'box-lost', label: 'Box thrown out of the cell', when: outside('box', -3.5, 3.5, -0.5, 4) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-4.5, 4.5, -1, 5) },
  ],
  difficultyLevels: [
    { id: 'two-axis', label: 'Two motors only', patch: { build: { limits: { maxMotors: 2 } } } },
    { id: 'weak', label: 'Weak drives (120 N·m, 300 W)', patch: { build: { limits: { maxMotorTorque: 120, maxPower: 300 } } } },
  ],
  reference: {
    baselineFitness: 0.029,
    targetFitness: 1.0,
    notes:
      'Redesigned 2026-12-10: the box has a lifting eye (it sits flush on its table, nothing can get under it) and placement means the drop-off table carries >= 80 % of its weight instead of no machine contact. Reference (references.test.ts): a single pedestal arm roped to the eye, swung over the top by a position servo, sets the box in the tray: fitness 1.0 on all 4 variations; doing nothing scores 0.029. challenge-lab 20 gens x 32 seed 1: 1.0 already in gen 0 (a random arm-to-eye chain); a 3-gen seed-2 run climbs 0.134 -> 0.456.',
  },
};
