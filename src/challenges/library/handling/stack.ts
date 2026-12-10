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
 * Two-high tower: the top block is free on the pad at tower height AND block 1 carries at least 80 % of its weight
 * (so a block still hanging from the machine, or leaning on it, does not count).
 */
const stacked: Expr = and(
  { op: 'ge', args: [towerTop, 0.4] },
  { op: 'ge', args: [{ op: 'contactForce', a: 'object:b2', b: 'object:b1' }, { op: 'mul', args: [0.8 * 9.81, { op: 'mass', ref: 'object:b2' }] }] },
);

/**
 * Stack block 2 onto block 1 into a free-standing two-block tower on the pad. Height is measured from blocks that
 * are still and not touched by the machine, and drops to zero while the machine touches ANY block, so holding a
 * block up or using the machine as a pedestal scores nothing. Block 2 has a lifting eye (the blocks sit flush on the
 * floor, so nothing can get under them, and the part library has no gripper).
 */
export const stack: ChallengeSpec = {
  formatVersion: 1,
  id: 'handling-stack',
  title: 'Block Stacker',
  summary: 'Lift a wooden block over the pillar and set it down on top of another to make a free-standing two-block tower.',
  description:
    'Two 0.3 m wooden blocks (1.5 kg each) stand on the floor on either side of a 0.8 m pillar: block 1 already on the ' +
    'stacking pad to the left, block 2 to the right with a lifting eye on top (a pin or a link fits it; the blocks sit ' +
    'flush on the floor, so nothing can get under them). Build a machine (it may anchor to the pillar mount and hook ' +
    'the eye) that carries block 2 over the pillar and sets it squarely on block 1 without knocking it over. A block ' +
    'counts only while it is on the pad, nearly still (< 0.05 m/s) and not touched by the machine; while the machine ' +
    'touches any block the tower scores zero, so the machine must not lean on it. The tower stands while block 2 is ' +
    'free at tower height and block 1 carries at least 80 % of its weight. Scored on the final height of the highest ' +
    'free-standing block centre (weight 3), the time the two-block tower stands (weight 2), and two shaping terms: ' +
    'how high block 2 is lifted (weight 0.75) and its final distance from the spot on top of block 1 (weight 1). Solved when the tower stands for 2 continuous seconds.',
  category: 'handling',
  tags: ['stacking', 'pick-and-place', 'stability', 'anchored'],
  difficulty: 4,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'Two pale wooden blocks on a concrete floor either side of a short pillar; a painted square marks the stacking pad under the left one.',
    camera: { center: { x: 0, y: 1 }, width: 6 },
    accent: '#b0814f',
  },
  world: { bounds: { min: { x: -5, y: -2 }, max: { x: 6, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['concrete', 'wood']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 11, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'concrete' },
    { id: 'pillar', shape: { type: 'box', width: 0.3, height: 0.8 }, pose: { x: 0, y: 0.4, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    { id: 'b1', label: 'Block 1', body: 'dynamic', material: 'wood', mass: 1.5, shapes: [{ type: 'box', width: 0.3, height: 0.3 }], pose: { x: -0.85, y: 0.15, angle: 0 }, tags: ['block'] },
    { id: 'b2', label: 'Block 2 (lifting eye)', body: 'dynamic', material: 'wood', mass: 1.5, shapes: [{ type: 'box', width: 0.3, height: 0.3 }], pose: { x: 0.9, y: 0.15, angle: 0 }, tags: ['block'] },
  ],
  joints: [],
  regions: [
    { id: 'top', label: 'On top of block 1', role: 'info', shape: { type: 'box', width: 0.3, height: 0.3 }, pose: { x: -0.85, y: 0.45, angle: 0 } },
    { id: 'pad', label: 'Stacking pad', role: 'target', shape: { type: 'box', width: 0.5, height: 1.4 }, pose: { x: -0.85, y: 0.7, angle: 0 } },
  ],
  mounts: [
    { id: 'pillar-top', label: 'Pillar mount', on: 'ground', position: { x: 0, y: 0.83 }, allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 2 },
    { id: 'eye', label: 'Lifting eye on block 2', on: 'b2', position: { x: 0, y: 0.15 }, allowedJoints: ['revolute', 'distance'], capacity: 1 },
  ],
  build: {
    spawn: { x: 0.3, y: 1.4, angle: 0 },
    envelope: { min: { x: -1.4, y: 0.32 }, max: { x: 1.4, y: 2.6 } },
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
      { path: 'objects[b2].pose.x', distribution: { type: 'uniform', min: -0.08, max: 0.08 }, relative: true },
      { path: 'objects[b2].mass', distribution: { type: 'uniform', min: 1.2, max: 2.2 } },
      { path: 'materials.wood.friction', distribution: { type: 'uniform', min: 0.4, max: 0.8 } },
    ],
  },
  metrics: {
    tower: { label: 'Tower top (block centre)', unit: 'm', expr: towerTop },
    onPad: { label: 'Blocks resting on pad', expr: onPad },
    twoHigh: { label: 'Time the two-block tower stands', unit: 's', expr: { op: 'timeWhere', args: [stacked] } },
    peakLift: { label: 'Highest block 2 got', unit: 'm', expr: { op: 'maxOver', args: [{ op: 'posY', ref: 'object:b2' }] } },
  },
  objectives: [
    { id: 'height', label: 'Final tower height', unit: 'm', goal: 'maximize', weight: 3, expr: towerTop, normalize: { worst: 0.15, best: 0.45 } },
    { id: 'stands', label: 'Time the two-block tower stands', unit: 's', goal: 'maximize', weight: 2, expr: { op: 'timeWhere', args: [stacked] }, normalize: { worst: 0, best: 8 } },
    {
      id: 'lift', label: 'Highest lift of block 2 (shaping)', unit: 'm', goal: 'maximize', weight: 0.75,
      expr: { op: 'maxOver', args: [{ op: 'min', args: [{ op: 'posY', ref: 'object:b2' }, 1.2] }] },
      normalize: { worst: 0.15, best: 1.2 },
    },
    {
      id: 'carry', label: 'Block 2 ends on top of block 1 (shaping)', unit: 'm', goal: 'minimize', weight: 1,
      expr: { op: 'distanceToRegion', ref: 'object:b2', region: 'top' }, normalize: { worst: 1.9, best: 0 },
    },
  ],
  success: { op: 'heldFor', seconds: 2, args: [stacked] },
  penalties: [],
  disqualify: [
    {
      id: 'block-lost', label: 'A block was thrown out of the cell',
      when: or(outside('b1', -4, 5, -1, 4.5), outside('b2', -4, 5, -1, 4.5)),
    },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-4.5, 5.5, -1, 5.5) },
  ],
  difficultyLevels: [
    { id: 'long-hold', label: 'Tower must stand 5 s', patch: { success: { op: 'heldFor', seconds: 5, args: [stacked] } } },
    { id: 'slippery', label: 'Slippery blocks', patch: { materials: { wood: { friction: 0.25 } } } },
  ],
  reference: {
    baselineFitness: 0.023,
    targetFitness: 0.984,
    notes:
      'Redesigned 2026-12-10: two blocks instead of three, on either side of the pillar; block 2 has a lifting eye; the tower counts when block 1 carries >= 80 % of block 2\'s weight; shaping for block 2\'s final distance from the spot on top of block 1; the envelope reaches down to the eye. Reference (references.test.ts): a pillar arm roped to the eye swings block 2 over onto block 1: fitness 0.984 on all 4 variations; doing nothing 0.023. challenge-lab 20 gens x 32 seed 1: 0.174 -> 1.0, first success in gen 10.',
  },
};

