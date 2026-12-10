import type { ChallengeSpec } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, distTo, inRegion, machineOutside, not, obj, outside, pick, posX, slow, touching } from './shared';

/** Retrieved: out of the alcove, on the floor in the collection zone, still, released. */
const retrieved = and(inRegion('puck', 'collect'), slow('puck', 0.1), not(touching(obj('puck'), 'machine')));

/**
 * Reach into a low, deep alcove and drag a puck out. The alcove is a 0.4 m
 * high, 1.5 m deep slot in a concrete block; the puck sits at the back. The
 * machine needs a slender probe with a hook or friction pad.
 * Anti-exploit: the score is the FINAL distance to the collection zone and the
 * time the puck rests there released; the envelope ends well short of the
 * alcove mouth, so nothing can be built inside.
 */
export const retrieveAlcove: ChallengeSpec = {
  formatVersion: 1,
  id: 'handling-retrieve-alcove',
  title: 'Alcove Retrieval',
  summary: 'Reach into a low, deep alcove and drag the puck out to the collection zone.',
  description:
    'A 2 kg steel puck (0.24 m square) sits at the back of a 0.4 m high, 1.5 m deep alcove cut into a concrete block. ' +
    'Build a machine (it may anchor to the floor mount in front of the block) that reaches inside, hooks or drags the ' +
    'puck out, and leaves it in the collection zone in front of the alcove. Scored on the final distance of the puck from ' +
    'the collection zone (weight 2), the time it rests there released (< 0.1 m/s, not touching the machine; weight 3) and ' +
    'a small shaping term for how far the machine reaches into the alcove. Throwing the puck out of the cell or the ' +
    'machine leaving it disqualifies. Solved when the puck rests released in the collection zone for 2 continuous seconds.',
  category: 'handling',
  tags: ['retrieval', 'reach', 'confined-space', 'hook', 'anchored'],
  difficulty: 4,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A massive concrete block with a dark rectangular slot at floor-table height; a steel puck glints at the back of the slot.',
    camera: { center: { x: 0.8, y: 1 }, width: 7 },
    accent: '#8d99a6',
  },
  world: { bounds: { min: { x: -5, y: -2 }, max: { x: 6, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['ground', 'concrete', 'steel']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 11, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'sill', label: 'Alcove floor', shape: { type: 'box', width: 1.8, height: 0.6 }, pose: { x: 2.1, y: 0.3, angle: 0 }, material: 'concrete' },
    { id: 'lintel', label: 'Alcove roof', shape: { type: 'box', width: 1.8, height: 1.4 }, pose: { x: 2.1, y: 1.7, angle: 0 }, material: 'concrete' },
    { id: 'back', label: 'Alcove back wall', shape: { type: 'box', width: 0.3, height: 0.4 }, pose: { x: 2.85, y: 0.8, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    { id: 'puck', label: 'Steel puck (2 kg)', body: 'dynamic', material: 'steel', mass: 2, shapes: [{ type: 'box', width: 0.24, height: 0.24 }], pose: { x: 2.5, y: 0.72, angle: 0 }, tags: ['cargo'] },
  ],
  joints: [],
  regions: [
    { id: 'alcove', label: 'Alcove', role: 'info', shape: { type: 'box', width: 1.5, height: 0.4 }, pose: { x: 1.95, y: 0.8, angle: 0 } },
    { id: 'collect', label: 'Collection zone', role: 'target', shape: { type: 'box', width: 1.2, height: 0.5 }, pose: { x: 0.55, y: 0.25, angle: 0 } },
  ],
  mounts: [
    { id: 'base', label: 'Floor mount', on: 'ground', position: { x: -0.6, y: 0.62 }, allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 2 },
  ],
  build: {
    spawn: { x: -0.4, y: 1.0, angle: 0 },
    envelope: { min: { x: -1.6, y: 0.6 }, max: { x: 1.05, y: 2.0 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 60, maxMotors: 4, maxMotorTorque: 250, maxMotorSpeed: 4, maxPower: 800 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[puck].pose.x', distribution: { type: 'uniform', min: -0.25, max: 0 }, relative: true },
      { path: 'objects[puck].mass', distribution: { type: 'uniform', min: 1.5, max: 3.5 } },
      { path: 'materials.steel.friction', distribution: { type: 'uniform', min: 0.3, max: 0.6 } },
    ],
  },
  metrics: {
    puckX: { label: 'Puck final x', unit: 'm', expr: posX('puck') },
    gap: { label: 'Final distance to collection zone', unit: 'm', expr: distTo('puck', 'collect') },
    restTime: { label: 'Time resting in zone', unit: 's', expr: { op: 'timeWhere', args: [retrieved] } },
    reach: { label: 'Deepest reach', unit: 'm', expr: { op: 'maxOver', args: [{ op: 'measure', name: 'maxX' }] } },
  },
  objectives: [
    { id: 'gap', label: 'Puck ends near the zone', unit: 'm', goal: 'minimize', weight: 2, expr: distTo('puck', 'collect'), normalize: { worst: 1.6, best: 0 } },
    { id: 'rest', label: 'Time resting in zone', unit: 's', goal: 'maximize', weight: 3, expr: { op: 'timeWhere', args: [retrieved] }, normalize: { worst: 0, best: 8 } },
    {
      id: 'reach', label: 'Reach into the alcove (shaping)', unit: 'm', goal: 'maximize', weight: 0.5,
      expr: { op: 'maxOver', args: [{ op: 'min', args: [{ op: 'measure', name: 'maxX' }, 2.4] }] }, normalize: { worst: 0.3, best: 2.4 },
    },
  ],
  success: { op: 'heldFor', seconds: 2, args: [retrieved] },
  penalties: [],
  disqualify: [
    { id: 'puck-lost', label: 'Puck thrown out of the cell', when: outside('puck', -4, 5, -1, 4.5) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-4.5, 5.5, -1, 5.5) },
  ],
  difficultyLevels: [
    { id: 'lean', label: 'Lean build (10 parts, 2 motors)', patch: { build: { limits: { maxParts: 10, maxMotors: 2 } } } },
  ],
  reference: {
    baselineFitness: 0.092,
    targetFitness: 0.328,
    notes: 'GA 30 gen × 40: a light geared beam linkage (2.5 kg) reaches 2.7 m into the alcove and drags the puck toward the mouth (final x 1.66) but not yet out onto the floor.',
  },
};
