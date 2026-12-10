import type { ChallengeSpec } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, distTo, inRegion, machineOutside, not, obj, outside, pick, posX, slow, touching } from './shared';

/** Retrieved: out of the alcove, resting on the collection shelf in the zone, still, not touching any machine part. */
const retrieved = and(inRegion('puck', 'collect'), slow('puck', 0.1), touching(obj('puck'), 'terrain'), not(touching(obj('puck'), 'machine')));

/**
 * Reach into a low, deep alcove and drag a puck out. The alcove is a 0.4 m
 * high, 1.5 m deep slot in a concrete block; the puck sits at the back. The
 * machine needs a slender probe with a hook or friction pad.
 * Anti-exploit: the score is the FINAL distance to the collection zone and the
 * time the puck rests there; the envelope ends short of the puck, so nothing can
 * be built behind it.
 */
export const retrieveAlcove: ChallengeSpec = {
  formatVersion: 1,
  id: 'handling-retrieve-alcove',
  title: 'Alcove Retrieval',
  summary: 'Reach into a low, deep alcove and drag the puck out to the collection zone.',
  description:
    'A 2 kg steel puck (0.24 m square) sits at the back of a 0.4 m high, 1.5 m deep alcove cut into a concrete block; ' +
    'a pull ring on its front face accepts a pin or a link. A collection shelf at alcove-floor height runs out in front ' +
    'of the block. Build a machine (it may anchor to the mount in front of the shelf, and starts as a long, low build ' +
    'level with the slot) that reaches in, hooks the ring or the puck, and draws the puck out onto the collection zone ' +
    'on the shelf. The puck counts as retrieved while it is in the zone, nearly still (< 0.1 m/s), resting on the shelf ' +
    'and not touching a machine part. Scored on the final distance of the puck from the collection zone (weight 2), the ' +
    'time it rests there retrieved (weight 3) and two small shaping terms: how far the machine reaches into the alcove ' +
    'and how far the puck has ever been drawn out. ' +
    'Throwing the puck out of the cell or the machine leaving it disqualifies. Solved when the puck rests retrieved in ' +
    'the collection zone for 2 continuous seconds.',
  category: 'handling',
  tags: ['retrieval', 'reach', 'confined-space', 'hook', 'anchored'],
  difficulty: 4,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A massive concrete block with a dark rectangular slot at table height and a low shelf in front; a steel puck with a pull ring glints at the back of the slot.',
    camera: { center: { x: 0.8, y: 1 }, width: 7 },
    accent: '#8d99a6',
  },
  world: { bounds: { min: { x: -5, y: -2 }, max: { x: 6, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['ground', 'concrete', 'steel']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 11, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'sill', label: 'Alcove floor', shape: { type: 'box', width: 1.8, height: 0.6 }, pose: { x: 2.1, y: 0.3, angle: 0 }, material: 'concrete' },
    { id: 'lintel', label: 'Alcove roof', shape: { type: 'box', width: 1.8, height: 1.4 }, pose: { x: 2.1, y: 1.7, angle: 0 }, material: 'concrete' },
    { id: 'shelf', label: 'Collection shelf', shape: { type: 'box', width: 1.25, height: 0.6 }, pose: { x: 0.575, y: 0.3, angle: 0 }, material: 'concrete' },
    { id: 'back', label: 'Alcove back wall', shape: { type: 'box', width: 0.3, height: 0.4 }, pose: { x: 2.85, y: 0.8, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    { id: 'puck', label: 'Steel puck (2 kg)', body: 'dynamic', material: 'steel', mass: 2, shapes: [{ type: 'box', width: 0.24, height: 0.24 }], pose: { x: 2.5, y: 0.72, angle: 0 }, tags: ['cargo'] },
  ],
  joints: [],
  regions: [
    { id: 'alcove', label: 'Alcove', role: 'info', shape: { type: 'box', width: 1.5, height: 0.4 }, pose: { x: 1.95, y: 0.8, angle: 0 } },
    { id: 'collect', label: 'Collection zone', role: 'target', shape: { type: 'box', width: 1.0, height: 0.4 }, pose: { x: 0.55, y: 0.8, angle: 0 } },
  ],
  mounts: [
    { id: 'base', label: 'Floor mount', on: 'ground', position: { x: -0.6, y: 0.62 }, allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 2 },
    // Pull ring on the front face of the puck (pins / links only): the planar part library has no gripper, so a probe
    // reaching into the slot hooks the ring instead of pinching the puck.
    { id: 'ring', label: 'Pull ring on the puck', on: 'puck', position: { x: -0.14, y: 0 }, allowedJoints: ['revolute', 'distance'], capacity: 1 },
  ],
  build: {
    spawn: { x: -0.4, y: 0.8, angle: 0 },
    // A long, low slot: the machine starts flat, level with the alcove (0.4 m clear height), so it can reach in.
    envelope: { min: { x: -1.6, y: 0.6 }, max: { x: 2.35, y: 1.0 } },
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
      id: 'reach', label: 'Reach into the alcove (shaping)', unit: 'm', goal: 'maximize', weight: 0.25,
      expr: { op: 'maxOver', args: [{ op: 'min', args: [{ op: 'measure', name: 'maxX' }, 2.4] }] }, normalize: { worst: 0.3, best: 2.4 },
    },
    // Shaping: the furthest the puck has ever been drawn toward the mouth (credits pulling even if it ends elsewhere).
    {
      id: 'drawn', label: 'Furthest the puck was drawn out (shaping)', unit: 'm', goal: 'maximize', weight: 0.75,
      expr: { op: 'maxOver', args: [{ op: 'neg', args: [posX('puck')] }] }, normalize: { worst: -2.5, best: -0.6 },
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
    baselineFitness: 0.031,
    targetFitness: 0.983,
    notes:
      'Redesigned 2026-12-10: pull ring on the puck, a collection shelf at alcove-floor height in front of the block (zone on the shelf), and a long low envelope level with the slot (y 0.6-1.0, up to x 2.35) so a probe can reach in; a shaping term for how far the puck was ever drawn out. Reference (references.test.ts): a flat slider probe roped to the ring draws the puck 1.75 m out: fitness 0.983 on all 4 variations; doing nothing 0.031. challenge-lab 20 gens x 32 seed 1: 0.161 -> 0.978, first success in gen 10 (a single motorised lever roped to the ring).',
  },
};
