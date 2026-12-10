import type { ChallengeSpec, Expr } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, machineOutside, not, pick, touching } from './shared';

const delivered = (ref: string): Expr => and(
  { op: 'inRegion', ref, region: 'deck-b' },
  { op: 'lt', args: [{ op: 'speed', ref }, 0.1] },
  not(touching(ref, 'machine')),
);
const countB: Expr = { op: 'tagCount', tag: 'item', args: [delivered('$item')] };
const inGap: Expr = { op: 'tagCount', tag: 'item', args: [{ op: 'lt', args: [{ op: 'posY', ref: '$item' }, 0.5] }] };
/** Mean x progress of the items, counted only while they are still up on a deck. */
const meanProgress: Expr = {
  op: 'tagMean', tag: 'item',
  args: [{ op: 'if', args: [{ op: 'gt', args: [{ op: 'posY', ref: '$item' }, 0.95] }, { op: 'min', args: [{ op: 'posX', ref: '$item' }, 1.0] }, -2.5] }],
};

/**
 * Three different items (box, drum, wedge) must be moved from platform A to
 * platform B across a 0.6 m gap by a free-roaming machine that starts behind
 * them on platform A. Items that fall into the gap are lost (penalty) and
 * score −2.5 m progress. Delivery requires rest and release on B.
 */
export const platformTransfer: ChallengeSpec = {
  formatVersion: 1,
  id: 'handling-platform-transfer',
  title: 'Gap Transfer',
  summary: 'Move a box, a drum and a wedge from one platform to another across a gap without dropping any.',
  description:
    'Platform A holds three items — a 2 kg box, a 1.5 kg drum that rolls, and a 2 kg wedge. Platform B lies across a ' +
    '0.6 m wide gap at the same 1 m height. The machine starts on platform A behind the items (no anchors). Build a pusher, carrier, bridge-layer or ' +
    'conveyor that moves all three items onto platform B. An item counts as delivered while it is on deck B, nearly still ' +
    'and not touching the machine. Scored on the number delivered (weight 3) and the mean progress of the items toward ' +
    'B (weight 1; an item in the gap counts as far behind), plus small shaping terms for the machine reaching the items and for the furthest any item has advanced while up on a deck. Each item that falls into the gap costs a penalty. Throwing an ' +
    'item out of the cell disqualifies. Solved when all three items rest on B for 2 continuous seconds.',
  category: 'handling',
  tags: ['transfer', 'multi-object', 'gap', 'mobile'],
  difficulty: 4,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'Two concrete loading platforms separated by a deep gap; three assorted items sit on the left platform.',
    camera: { center: { x: -1.2, y: 1.2 }, width: 7.5 },
    accent: '#5aa0d8',
  },
  world: { bounds: { min: { x: -5, y: -2 }, max: { x: 5, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['ground', 'concrete', 'wood', 'cargo', 'rubber']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 10, height: 1 }, pose: { x: 0, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'deck-a-block', label: 'Platform A', shape: { type: 'box', width: 3.0, height: 1.0 }, pose: { x: -2.5, y: 0.5, angle: 0 }, material: 'concrete' },
    { id: 'deck-b-block', label: 'Platform B', shape: { type: 'box', width: 2.0, height: 1.0 }, pose: { x: 0.6, y: 0.5, angle: 0 }, material: 'concrete' },
    { id: 'end-stop', shape: { type: 'box', width: 0.15, height: 0.3 }, pose: { x: 1.525, y: 1.15, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    { id: 'box', label: 'Box (2 kg)', body: 'dynamic', material: 'cargo', mass: 2, shapes: [{ type: 'box', width: 0.26, height: 0.26 }], pose: { x: -1.25, y: 1.13, angle: 0 }, tags: ['item'] },
    { id: 'drum', label: 'Drum (1.5 kg)', body: 'dynamic', material: 'rubber', mass: 1.5, shapes: [{ type: 'circle', radius: 0.12 }], pose: { x: -1.65, y: 1.12, angle: 0 }, tags: ['item'] },
    {
      id: 'wedge', label: 'Wedge (2 kg)', body: 'dynamic', material: 'wood', mass: 2,
      shapes: [{ type: 'polygon', vertices: [{ x: -0.15, y: -0.1 }, { x: 0.15, y: -0.1 }, { x: -0.15, y: 0.15 }] }],
      pose: { x: -2.05, y: 1.1, angle: 0 }, tags: ['item'],
    },
  ],
  joints: [],
  regions: [
    { id: 'deck-a', label: 'Deck A', role: 'start', shape: { type: 'box', width: 3.0, height: 0.6 }, pose: { x: -2.5, y: 1.3, angle: 0 } },
    { id: 'deck-b', label: 'Deck B', role: 'target', shape: { type: 'box', width: 1.7, height: 0.6 }, pose: { x: 0.55, y: 1.3, angle: 0 } },
    { id: 'gap', label: 'Gap', role: 'forbidden', shape: { type: 'box', width: 0.6, height: 1.0 }, pose: { x: -0.7, y: 0.5, angle: 0 } },
  ],
  mounts: [],
  build: {
    spawn: { x: -3.0, y: 1.5, angle: 0 },
    envelope: { min: { x: -3.9, y: 1.0 }, max: { x: -2.22, y: 2.4 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 60, maxMotors: 4, maxMotorTorque: 250, maxMotorSpeed: 4, maxPower: 800 },
  },
  simulation: { duration: 18, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[box].pose.x', distribution: { type: 'uniform', min: -0.1, max: 0.05 }, relative: true },
      { path: 'objects[wedge].pose.x', distribution: { type: 'uniform', min: -0.1, max: 0.1 }, relative: true },
      { path: 'materials.cargo.friction', distribution: { type: 'uniform', min: 0.4, max: 0.8 } },
      { path: 'materials.rubber.restitution', distribution: { type: 'uniform', min: 0.1, max: 0.5 } },
    ],
  },
  metrics: {
    delivered: { label: 'Items delivered to B', expr: countB },
    lost: { label: 'Items in the gap', expr: inGap },
    progress: { label: 'Mean item progress (x)', unit: 'm', expr: meanProgress },
  },
  objectives: [
    { id: 'delivered', label: 'Items delivered', goal: 'maximize', weight: 3, expr: countB, normalize: { worst: 0, best: 3 } },
    { id: 'progress', label: 'Mean progress toward B', unit: 'm', goal: 'maximize', weight: 1, expr: meanProgress, normalize: { worst: -2.0, best: 1.0 } },
    {
      id: 'approach', label: 'Machine reaches the items (shaping)', unit: 'm', goal: 'maximize', weight: 0.25,
      expr: { op: 'maxOver', args: [{ op: 'min', args: [{ op: 'measure', name: 'maxX' }, -1.4] }] }, normalize: { worst: -2.3, best: -1.4 },
    },
    {
      id: 'lead', label: 'Furthest item advance (shaping)', unit: 'm', goal: 'maximize', weight: 0.5,
      expr: { op: 'maxOver', args: [{ op: 'tagMax', tag: 'item', args: [{ op: 'if', args: [{ op: 'gt', args: [{ op: 'posY', ref: '$item' }, 0.95] }, { op: 'min', args: [{ op: 'posX', ref: '$item' }, 1.0] }, -2] }] }] },
      normalize: { worst: -1.25, best: 1.0 },
    },
  ],
  success: { op: 'heldFor', seconds: 2, args: [{ op: 'ge', args: [countB, 3] }] },
  penalties: [
    { id: 'dropped', label: 'Items dropped into the gap (each)', expr: inGap, weight: 0.08 },
  ],
  disqualify: [
    {
      id: 'item-lost', label: 'An item was thrown out of the cell',
      when: { op: 'tagAny', tag: 'item', args: [{ op: 'or', args: [{ op: 'lt', args: [{ op: 'posY', ref: '$item' }, -1] }, { op: 'gt', args: [{ op: 'abs', args: [{ op: 'posX', ref: '$item' }] }, 4.5] }, { op: 'gt', args: [{ op: 'posY', ref: '$item' }, 5] }] }] },
    },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-4.8, 4.8, -1, 5.5) },
  ],
  difficultyLevels: [
    { id: 'two-motors', label: 'Two motors only', patch: { build: { limits: { maxMotors: 2 } } } },
  ],
  reference: {
    baselineFitness: 0.068,
    targetFitness: 0.131,
    notes: 'GA 30 gen × 40: a mobile pusher shoves the items toward the gap edge without losing them; carrying them across the 0.6 m gap (a bridge plank, a carrier) is not yet found. An earlier anchored-pillar version gave no gradient at all.',
  },
};
