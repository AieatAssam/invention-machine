import type { ChallengeSpec } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, distTo, inRegion, machineOutside, not, obj, outside, pick, posY, slow, touching } from './shared';

/** Out of the pit, on the far rim, still and released. */
const extracted = and(inRegion('sack', 'rim'), slow('sack', 0.1), not(touching(obj('sack'), 'machine')), touching(obj('sack'), 'terrain'));

/** Distance to the rim zone, counted only once the sack is out of the pit (1.5 m otherwise). */
const outOfPitGap = { op: 'if', args: [{ op: 'gt', args: [posY('sack'), -0.05] }, distTo('sack', 'rim'), 1.5] };

/**
 * A self-propelled machine (no anchors) must get a sack out of a 0.6 m deep
 * pit and leave it on the far rim. The machine starts on the near side; it can
 * scoop, lever or ramp the sack out. Falling into the pit itself is allowed
 * but the machine must not leave the cell.
 */
export const pitExtract: ChallengeSpec = {
  formatVersion: 1,
  id: 'handling-pit-extract',
  title: 'Pit Extraction',
  summary: 'Get a sack out of a shallow pit and leave it resting on the far rim.',
  description:
    'A 4 kg sack (0.35 m) lies at the bottom of a 0.6 m deep, 1.4 m wide pit. Build a free-standing machine (no anchors) ' +
    'on the near side that gets the sack out of the pit — by scooping, levering, ramping or pushing — and leaves it on the ' +
    'far rim. The sack counts as extracted only while it is in the rim zone, resting on the ground, nearly still and not ' +
    'touching the machine. Scored on the final height of the sack (weight 2), its distance from the rim zone once it is out of ' +
    'the pit (weight 1), the time it rests there extracted (weight 3) and a shaping term for reaching the sack and its peak height. Throwing the sack out of the cell, or the ' +
    'machine leaving the cell, disqualifies. Solved when the sack rests extracted for 2 continuous seconds.',
  category: 'handling',
  tags: ['extraction', 'pit', 'mobile', 'lever'],
  difficulty: 3,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A dirt yard with a rectangular pit in the middle; a burlap sack lies at the bottom of the pit.',
    camera: { center: { x: 0.6, y: 0.4 }, width: 7 },
    accent: '#a08050',
  },
  world: { bounds: { min: { x: -5, y: -3 }, max: { x: 6, y: 5 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ...pick(['ground']),
    sackcloth: { friction: 0.8, restitution: 0.02, density: 400, color: '#a08050' },
  },
  terrain: [
    { id: 'near-ground', shape: { type: 'box', width: 4.5, height: 1 }, pose: { x: -2.25, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'pit-floor', shape: { type: 'box', width: 1.4, height: 1 }, pose: { x: 0.7, y: -1.1, angle: 0 }, material: 'ground' },
    { id: 'far-ground', shape: { type: 'box', width: 4.6, height: 1 }, pose: { x: 3.7, y: -0.5, angle: 0 }, material: 'ground' },
  ],
  objects: [
    { id: 'sack', label: 'Sack (4 kg)', body: 'dynamic', material: 'sackcloth', mass: 4, shapes: [{ type: 'box', width: 0.35, height: 0.35 }], pose: { x: 0.7, y: -0.425, angle: 0 }, tags: ['cargo'] },
  ],
  joints: [],
  regions: [
    { id: 'pit', label: 'Pit', role: 'info', shape: { type: 'box', width: 1.4, height: 0.6 }, pose: { x: 0.7, y: -0.3, angle: 0 } },
    { id: 'rim', label: 'Far rim', role: 'target', shape: { type: 'box', width: 1.2, height: 0.6 }, pose: { x: 2.1, y: 0.3, angle: 0 } },
  ],
  mounts: [],
  build: {
    spawn: { x: -1.1, y: 0.8, angle: 0 },
    envelope: { min: { x: -2.6, y: 0 }, max: { x: -0.02, y: 2.0 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 90, maxMotors: 5, maxMotorTorque: 250, maxMotorSpeed: 8, maxPower: 1200 },
  },
  simulation: { duration: 16, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[sack].pose.x', distribution: { type: 'uniform', min: -0.3, max: 0.3 }, relative: true },
      { path: 'objects[sack].mass', distribution: { type: 'uniform', min: 3, max: 6 } },
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
    ],
  },
  metrics: {
    sackY: { label: 'Sack final height', unit: 'm', expr: posY('sack') },
    gap: { label: 'Final distance to rim zone', unit: 'm', expr: distTo('sack', 'rim') },
    restTime: { label: 'Time extracted', unit: 's', expr: { op: 'timeWhere', args: [extracted] } },
    peak: { label: 'Peak sack height', unit: 'm', expr: { op: 'maxOver', args: [posY('sack')] } },
  },
  objectives: [
    { id: 'height', label: 'Final sack height', unit: 'm', goal: 'maximize', weight: 2, expr: { op: 'min', args: [posY('sack'), 0.17] }, normalize: { worst: -0.43, best: 0.17 } },
    { id: 'gap', label: 'Out of the pit and near the rim zone', unit: 'm', goal: 'minimize', weight: 1, expr: outOfPitGap, normalize: { worst: 1.5, best: 0 } },
    { id: 'rest', label: 'Time extracted', unit: 's', goal: 'maximize', weight: 3, expr: { op: 'timeWhere', args: [extracted] }, normalize: { worst: 0, best: 8 } },
    // Shaping: peak sack height, plus a 0.2 m bonus once the machine has reached into the pit and touched the sack
    // (without it random machines that never reach the sack had no gradient: GA 12 x 32 0.031 -> 0.032).
    {
      id: 'peak', label: 'Reached the sack, peak sack height (shaping)', unit: 'm', goal: 'maximize', weight: 0.5,
      expr: { op: 'add', args: [{ op: 'maxOver', args: [{ op: 'min', args: [posY('sack'), 0.3] }] }, { op: 'mul', args: [0.2, { op: 'num', args: [{ op: 'ever', args: [touching(obj('sack'), 'machine')] }] }] }] },
      normalize: { worst: -0.43, best: 0.5 },
    },
  ],
  success: { op: 'heldFor', seconds: 2, args: [extracted] },
  penalties: [],
  disqualify: [
    { id: 'sack-lost', label: 'Sack thrown out of the cell', when: outside('sack', -4.5, 5.5, -1.5, 4) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-4.8, 5.8, -1.5, 4.5) },
  ],
  difficultyLevels: [
    { id: 'slippery', label: 'Low-grip yard (friction 0.45)', patch: { materials: { ground: { friction: 0.45 } } } },
    { id: 'weak', label: 'Weak drives (120 N·m, 500 W)', patch: { build: { limits: { maxMotorTorque: 120, maxPower: 500 } } } },
  ],
  reference: {
    baselineFitness: 0.025,
    targetFitness: 0.385,
    notes:
      'challenge-lab 12 gens x 32 (seed 1, 2026-12-10), with the reach-the-sack bonus in the shaping term: 0.025 -> 0.091, no success. Without it: 0.031 -> 0.032 (flat). An earlier 20-gen run found a rocking lever/catapult that scoops the sack onto the near rim (0.385); moving it on to the far rim was not found.',
  },
};

