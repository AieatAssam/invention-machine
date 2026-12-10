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
 * Three different items (box, drum, wedge) must be moved from platform A to platform B across a 0.6 m gap. The
 * machine anchors to the platforms: a mount at the back of deck A for a pusher, and one at each lip of the gap for a
 * bridge. (Until 2026-12-10 this was a free-roaming machine with no anchors; a mobile machine cannot also leave a
 * bridge behind, because a genome must be one connected assembly, and no design was found.) Items that fall into the
 * gap are lost (penalty) and score −2.5 m progress. Delivery requires rest and release on B.
 */
export const platformTransfer: ChallengeSpec = {
  formatVersion: 1,
  id: 'handling-platform-transfer',
  title: 'Gap Transfer',
  summary: 'Move a box, a drum and a wedge from one platform to another across a gap without dropping any.',
  description:
    'Platform A holds three items — a 2 kg box, a 1.5 kg drum that rolls, and a 2 kg wedge. Platform B lies across a ' +
    '0.6 m wide gap, 6 cm lower (so an item crossing a bridge only ever steps down). The machine is built on platform A behind the items and over the gap; it may ' +
    'anchor to the mount at the back of deck A and to the two mounts on the lips of the gap (e.g. to span the gap with ' +
    'a bridge and push the items over with a ram, or to carry them). An item counts as delivered while it is on deck B, ' +
    'nearly still and not touching the machine. Scored on the number delivered (weight 3) and the mean progress of the ' +
    'items toward B (weight 1; an item in the gap counts as far behind), plus small shaping terms for the machine ' +
    'reaching the items and for the furthest any item has advanced while up on a deck. Each item that falls into the ' +
    'gap costs a penalty. Throwing an item out of the cell disqualifies. Solved when all three items rest on B for 2 ' +
    'continuous seconds.',
  category: 'handling',
  tags: ['transfer', 'multi-object', 'gap', 'bridge', 'anchored'],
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
    { id: 'deck-b-block', label: 'Platform B', shape: { type: 'box', width: 2.0, height: 0.94 }, pose: { x: 0.6, y: 0.47, angle: 0 }, material: 'concrete' },
    { id: 'end-stop', shape: { type: 'box', width: 0.15, height: 0.3 }, pose: { x: 1.525, y: 1.09, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    { id: 'box', label: 'Box (2 kg)', body: 'dynamic', material: 'cargo', mass: 2, shapes: [{ type: 'box', width: 0.26, height: 0.26 }], pose: { x: -1.15, y: 1.13, angle: 0 }, tags: ['item'] },
    { id: 'drum', label: 'Drum (1.5 kg)', body: 'dynamic', material: 'rubber', mass: 1.5, shapes: [{ type: 'circle', radius: 0.12 }], pose: { x: -1.42, y: 1.12, angle: 0 }, tags: ['item'] },
    {
      id: 'wedge', label: 'Wedge (2 kg)', body: 'dynamic', material: 'wood', mass: 2,
      shapes: [{ type: 'polygon', vertices: [{ x: -0.15, y: -0.1 }, { x: 0.15, y: -0.1 }, { x: -0.15, y: 0.15 }] }],
      pose: { x: -1.72, y: 1.1, angle: 0 }, tags: ['item'],
    },
  ],
  joints: [],
  regions: [
    { id: 'deck-a', label: 'Deck A', role: 'start', shape: { type: 'box', width: 3.0, height: 0.6 }, pose: { x: -2.5, y: 1.3, angle: 0 } },
    { id: 'deck-b', label: 'Deck B', role: 'target', shape: { type: 'box', width: 1.7, height: 0.6 }, pose: { x: 0.55, y: 1.3, angle: 0 } },
    { id: 'gap', label: 'Gap', role: 'forbidden', shape: { type: 'box', width: 0.6, height: 1.0 }, pose: { x: -0.7, y: 0.5, angle: 0 } },
  ],
  mounts: [
    { id: 'a-back', label: 'Deck A rear anchor', on: 'ground', position: { x: -3.1, y: 1.1 }, allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 2 },
    { id: 'lip-a', label: 'Gap lip (deck A)', on: 'ground', position: { x: -0.995, y: 0.96 }, allowedJoints: ['revolute', 'weld', 'distance'], capacity: 2 },
    { id: 'lip-b', label: 'Gap lip (deck B)', on: 'ground', position: { x: -0.405, y: 0.94 }, allowedJoints: ['revolute', 'weld', 'distance'], capacity: 2 },
  ],
  build: {
    spawn: { x: -2.6, y: 1.5, angle: 0 },
    // Deck A behind the items, plus the gap itself (down to 10 cm below deck A) so a bridge can be built in place.
    envelope: { min: { x: -3.2, y: 0.9 }, max: { x: -0.38, y: 2.4 } },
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
      { path: 'objects[box].pose.x', distribution: { type: 'uniform', min: -0.08, max: 0.02 }, relative: true },
      { path: 'objects[wedge].pose.x', distribution: { type: 'uniform', min: -0.15, max: 0.02 }, relative: true },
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
      id: 'lead', label: 'Furthest item advance (shaping)', unit: 'm', goal: 'maximize', weight: 1,
      expr: { op: 'maxOver', args: [{ op: 'tagMax', tag: 'item', args: [{ op: 'if', args: [{ op: 'gt', args: [{ op: 'posY', ref: '$item' }, 0.95] }, { op: 'min', args: [{ op: 'posX', ref: '$item' }, 1.0] }, -2] }] }] },
      normalize: { worst: -1.15, best: 1.0 },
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
    baselineFitness: 0.036,
    targetFitness: 0.882,
    notes:
      'Redesigned 2026-12-10: anchored instead of free-roaming (a mobile machine cannot also leave a bridge, since a genome must be one connected assembly); mounts at the back of deck A and on both gap lips; deck B 6 cm lower so items crossing a bridge only step down (flush or chamfered planks snagged the items); items moved up to the gap; envelope covers deck A and the gap. Reference (references.test.ts): a bridge pinned across the lips plus a prismatic ram (2.1 m travel) pushes all three items onto B and backs off: fitness 0.882 on all 4 variations; doing nothing 0.036; the ram without a bridge -0.16. challenge-lab 20 gens x 32 seed 1: 0.099 -> 0.530 (1 delivered), no success.',
  },
};
