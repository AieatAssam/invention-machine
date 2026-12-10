import type { ChallengeSpec, Expr } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, machineOutside, pick } from './shared';

const swing: Expr = { op: 'jointPosition', joint: 'hinge' };
const open: Expr = { op: 'gt', args: [swing, 1.2] };

/**
 * Push open a spring-loaded, top-hinged flap door (like a heavy cat flap) and
 * HOLD it open past 1.2 rad. The return spring and the flap's own weight
 * close it as soon as the machine lets go, so the machine has to keep up a
 * sustained push or wedge it — a single kick does not score.
 */
export const openDoor: ChallengeSpec = {
  formatVersion: 1,
  id: 'dexterity-open-door',
  title: 'Hold the Flap Door',
  summary: 'Push a heavy, spring-closed flap door open past 70° and hold it there.',
  description:
    'A 4 kg flap door, 1.1 m tall, hangs from a hinge in a wall opening. A return spring (30 N·m/rad) and its own weight ' +
    'swing it shut. Build a machine on the near side (it may anchor to the floor mount) that pushes the flap open past ' +
    '1.2 rad (about 70°) and holds it there. Scored on the time the flap is held open (weight 3), its final opening angle ' +
    '(weight 2) and a shaping term for its peak angle (weight 0.5). The machine leaving the cell disqualifies. Solved ' +
    'when the flap stays open past 1.2 rad for 3 continuous seconds AND is still open at the end of the run.',
  category: 'dexterity',
  tags: ['door', 'hinge', 'spring', 'world-joint', 'anchored'],
  difficulty: 3,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A wooden flap door hangs in an opening of a brick wall; a coil spring at the hinge pulls it shut.',
    camera: { center: { x: 0.6, y: 1 }, width: 5 },
    accent: '#b0814f',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 5, y: 5 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['concrete', 'wood']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 9, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'concrete' },
    { id: 'lintel', shape: { type: 'box', width: 0.3, height: 1.4 }, pose: { x: 1.0, y: 1.95, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    {
      id: 'flap', label: 'Flap door (4 kg)', body: 'dynamic', material: 'wood', mass: 4,
      shapes: [{ type: 'box', width: 0.08, height: 1.1, offset: { x: 0, y: -0.55, angle: 0 } }],
      pose: { x: 1.0, y: 1.2, angle: 0 },
    },
  ],
  joints: [
    { id: 'hinge', kind: 'revolute', a: 'ground', b: 'flap', anchorA: { x: 1.0, y: 1.2 }, anchorB: { x: 0, y: 0 }, limits: [-0.1, 1.9], stiffness: 30, damping: 2, rest: 0 },
  ],
  regions: [
    { id: 'doorway', label: 'Doorway', role: 'info', shape: { type: 'box', width: 0.3, height: 1.1 }, pose: { x: 1.0, y: 0.65, angle: 0 } },
  ],
  mounts: [
    { id: 'base', label: 'Floor mount', on: 'ground', position: { x: 0.4, y: 0.03 }, allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 2 },
  ],
  build: {
    spawn: { x: -0.1, y: 0.8, angle: 0 },
    envelope: { min: { x: -1.2, y: 0 }, max: { x: 0.9, y: 2.0 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 12, maxJoints: 16, maxMass: 50, maxMotors: 3, maxMotorTorque: 200, maxMotorSpeed: 4, maxPower: 500 },
  },
  simulation: { duration: 12, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'joints[hinge].stiffness', distribution: { type: 'uniform', min: 20, max: 45 } },
      { path: 'objects[flap].mass', distribution: { type: 'uniform', min: 3, max: 6 } },
      { path: 'materials.wood.friction', distribution: { type: 'uniform', min: 0.3, max: 0.8 } },
    ],
  },
  metrics: {
    angle: { label: 'Final opening angle', unit: 'rad', expr: swing },
    peak: { label: 'Peak opening angle', unit: 'rad', expr: { op: 'maxOver', args: [swing] } },
    openTime: { label: 'Time held open (> 1.2 rad)', unit: 's', expr: { op: 'timeWhere', args: [open] } },
    streak: { label: 'Longest open streak', unit: 's', expr: { op: 'longestStreak', args: [open] } },
  },
  objectives: [
    { id: 'open-time', label: 'Time held open', unit: 's', goal: 'maximize', weight: 3, expr: { op: 'timeWhere', args: [open] }, normalize: { worst: 0, best: 8 } },
    { id: 'angle', label: 'Final opening angle', unit: 'rad', goal: 'maximize', weight: 2, expr: { op: 'min', args: [swing, 1.4] }, normalize: { worst: 0, best: 1.4 } },
    { id: 'peak', label: 'Peak angle (shaping)', unit: 'rad', goal: 'maximize', weight: 0.5, expr: { op: 'maxOver', args: [{ op: 'min', args: [swing, 1.4] }] }, normalize: { worst: 0, best: 1.4 } },
  ],
  success: { op: 'and', args: [{ op: 'heldFor', seconds: 3, args: [open] }, open] },
  penalties: [],
  disqualify: [
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.8, 4.8, -1, 4.8) },
  ],
  difficultyLevels: [
    { id: 'heavy-door', label: 'Heavy door (stiff 60 N·m/rad spring)', patch: { joints: [{ id: 'hinge', kind: 'revolute', a: 'ground', b: 'flap', anchorA: { x: 1.0, y: 1.2 }, anchorB: { x: 0, y: 0 }, limits: [-0.1, 1.9], stiffness: 60, damping: 2, rest: 0 }] } },
    { id: 'weak', label: 'Weak drives (80 N·m)', patch: { build: { limits: { maxMotorTorque: 80 } } } },
  ],
  reference: {
    baselineFitness: 0.078,
    targetFitness: 0.262,
    notes: 'GA 20 gen × 32: a motorised strut with a powered slider pushes the flap to ~0.8 rad; the 1.2 rad hold needs a longer prop or a wedging linkage.',
  },
};
