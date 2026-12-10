import type { ChallengeSpec, Expr } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, machineOutside, not, or, outside, pick, touching } from './shared';

/** A block counts toward the tower when it is on the pad, still, and free of the machine. */
const freeOnPad = (ref: string): Expr => and(
  { op: 'inRegion', ref, region: 'pad' },
  { op: 'lt', args: [{ op: 'speed', ref }, 0.05] },
  not(touching(ref, 'machine')),
);

/** Height of the highest free-standing block centre on the pad (0 when the machine touches any block). */
const towerTop: Expr = {
  op: 'if',
  args: [
    { op: 'tagAny', tag: 'block', args: [touching('$item', 'machine')] },
    0,
    { op: 'tagMax', tag: 'block', args: [{ op: 'if', args: [freeOnPad('$item'), { op: 'posY', ref: '$item' }, 0] }] },
  ],
};

/** Number of blocks resting on the pad (stability of the stack). */
const onPad: Expr = { op: 'tagCount', tag: 'block', args: [freeOnPad('$item')] };

/**
 * Stack three 0.3 m blocks into a free-standing tower on the pad. Height is
 * measured from blocks that are still and not touched by the machine, and
 * drops to zero while the machine touches ANY block, so holding a block up or
 * using the machine as a pedestal scores nothing.
 */
export const stack: ChallengeSpec = {
  formatVersion: 1,
  id: 'handling-stack',
  title: 'Block Stacker',
  summary: 'Stack three wooden blocks into a free-standing tower on the pad and leave it standing.',
  description:
    'Three 0.3 m wooden blocks (1.5 kg each) lie in a row on the floor; the first already sits on the stacking pad. Build a ' +
    'machine (it may anchor to the pillar mount) that picks up the other blocks and stacks them on the pad. A block counts ' +
    'only while it is on the pad, nearly still (< 0.05 m/s) and not touched by the machine; while the machine touches any ' +
    'block the tower scores zero, so the machine must let go and step back. Scored on the final height of the highest ' +
    'free-standing block centre (weight 3), the time a two-block tower stands (weight 2), and a small shaping term for ' +
    'lifting any block. Solved when a three-block tower (top block centre ≥ 0.7 m) stands untouched for 2 continuous seconds.',
  category: 'handling',
  tags: ['stacking', 'pick-and-place', 'stability', 'anchored'],
  difficulty: 4,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'Three pale wooden blocks in a row on a concrete floor; a painted square marks the stacking pad next to a short pillar.',
    camera: { center: { x: 0.9, y: 1 }, width: 6 },
    accent: '#b0814f',
  },
  world: { bounds: { min: { x: -5, y: -2 }, max: { x: 6, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['concrete', 'wood']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 11, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'concrete' },
    { id: 'pillar', shape: { type: 'box', width: 0.3, height: 0.8 }, pose: { x: 0, y: 0.4, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    { id: 'b1', label: 'Block 1', body: 'dynamic', material: 'wood', mass: 1.5, shapes: [{ type: 'box', width: 0.3, height: 0.3 }], pose: { x: 0.85, y: 0.15, angle: 0 }, tags: ['block'] },
    { id: 'b2', label: 'Block 2', body: 'dynamic', material: 'wood', mass: 1.5, shapes: [{ type: 'box', width: 0.3, height: 0.3 }], pose: { x: 1.45, y: 0.15, angle: 0 }, tags: ['block'] },
    { id: 'b3', label: 'Block 3', body: 'dynamic', material: 'wood', mass: 1.5, shapes: [{ type: 'box', width: 0.3, height: 0.3 }], pose: { x: 2.05, y: 0.15, angle: 0 }, tags: ['block'] },
  ],
  joints: [],
  regions: [
    { id: 'pad', label: 'Stacking pad', role: 'target', shape: { type: 'box', width: 0.5, height: 1.4 }, pose: { x: 0.85, y: 0.7, angle: 0 } },
  ],
  mounts: [
    { id: 'pillar-top', label: 'Pillar mount', on: 'ground', position: { x: 0, y: 0.83 }, allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 2 },
  ],
  build: {
    spawn: { x: 0.6, y: 1.4, angle: 0 },
    envelope: { min: { x: -1.0, y: 0.8 }, max: { x: 2.4, y: 2.6 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 60, maxMotors: 5, maxMotorTorque: 250, maxMotorSpeed: 4, maxPower: 800 },
  },
  simulation: { duration: 18, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[b2].pose.x', distribution: { type: 'uniform', min: -0.1, max: 0.1 }, relative: true },
      { path: 'objects[b3].pose.x', distribution: { type: 'uniform', min: -0.1, max: 0.15 }, relative: true },
      { path: 'materials.wood.friction', distribution: { type: 'uniform', min: 0.4, max: 0.8 } },
    ],
  },
  metrics: {
    tower: { label: 'Tower top (block centre)', unit: 'm', expr: towerTop },
    onPad: { label: 'Blocks resting on pad', expr: onPad },
    twoHigh: { label: 'Time two-high tower stands', unit: 's', expr: { op: 'timeWhere', args: [{ op: 'gt', args: [towerTop, 0.4] }] } },
    peakLift: { label: 'Highest any block got', unit: 'm', expr: { op: 'maxOver', args: [{ op: 'tagMax', tag: 'block', args: [{ op: 'posY', ref: '$item' }] }] } },
  },
  objectives: [
    { id: 'height', label: 'Final tower height', unit: 'm', goal: 'maximize', weight: 3, expr: towerTop, normalize: { worst: 0.15, best: 0.75 } },
    { id: 'stands', label: 'Time a two-high tower stands', unit: 's', goal: 'maximize', weight: 2, expr: { op: 'timeWhere', args: [{ op: 'gt', args: [towerTop, 0.4] }] }, normalize: { worst: 0, best: 8 } },
    {
      id: 'lift', label: 'Highest block lift (shaping)', unit: 'm', goal: 'maximize', weight: 0.5,
      expr: { op: 'maxOver', args: [{ op: 'min', args: [{ op: 'tagMax', tag: 'block', args: [{ op: 'posY', ref: '$item' }] }, 0.8] }] },
      normalize: { worst: 0.15, best: 0.8 },
    },
  ],
  success: { op: 'heldFor', seconds: 2, args: [{ op: 'ge', args: [towerTop, 0.7] }] },
  penalties: [],
  disqualify: [
    {
      id: 'block-lost', label: 'A block was thrown out of the cell',
      when: or(outside('b1', -4, 5, -1, 4.5), outside('b2', -4, 5, -1, 4.5), outside('b3', -4, 5, -1, 4.5)),
    },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-4.5, 5.5, -1, 5.5) },
  ],
  difficultyLevels: [
    { id: 'two-high', label: 'Two-block tower is enough', patch: { success: { op: 'heldFor', seconds: 2, args: [{ op: 'ge', args: [towerTop, 0.4] }] } } },
    { id: 'slippery', label: 'Slippery blocks', patch: { materials: { wood: { friction: 0.25 } } } },
  ],
  reference: {
    baselineFitness: 0.018,
    targetFitness: 0.312,
    notes: 'GA 30 gen × 40: a pillar-mounted swinging arm flips block 2 onto block 1 and a two-high tower stands for ~5.7 s (the machine still touches it at the end). A three-high tower has not been found.',
  },
};

