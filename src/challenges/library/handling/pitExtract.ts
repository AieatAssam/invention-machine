import type { ChallengeSpec } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, distTo, inRegion, machineOutside, not, obj, outside, pick, posY, slow, touching } from './shared';

/** Out of the pit, on the far rim, still and released. */
const extracted = and(inRegion('sack', 'rim'), slow('sack', 0.1), not(touching(obj('sack'), 'machine')), touching(obj('sack'), 'terrain'));



/**
 * A self-propelled machine (no anchors) must get a sack out of a 0.6 m deep pit and leave it on the far rim. The pit
 * has sloped sides (a 27° ramp down on the near side, a 23° ramp up on the far side), so a pusher can drive in and
 * shove the sack up and out; scooping, levering or carrying also work. (Until 2026-12-10 the pit had vertical walls
 * and no design was found.) Falling into the pit is allowed, but the machine must not leave the cell.
 */
export const pitExtract: ChallengeSpec = {
  formatVersion: 1,
  id: 'handling-pit-extract',
  title: 'Pit Extraction',
  summary: 'Get a sack out of a shallow pit with sloped sides and leave it resting on the far rim.',
  description:
    'A 4 kg sack (0.35 m) lies at the bottom of a 0.6 m deep pit. The near side of the pit is a 27° ramp, the far side a ' +
    '23° ramp up to the far rim. Build a free-standing machine (no anchors) on the near side that gets the sack out of ' +
    'the pit — by pushing it up the far ramp, scooping, levering or carrying — and leaves it on the far rim. The sack ' +
    'counts as extracted only while it is in the rim zone, resting on the ground, nearly still and not touching the ' +
    'machine, so the machine has to back off. Scored on the final height of the sack (weight 2), its final distance ' +
    'from the rim zone (weight 1), the time it rests there extracted (weight 3) and a shaping term for ' +
    'reaching the sack and its peak height. Throwing the sack out of the cell, or the machine leaving the cell, ' +
    'disqualifies. Solved when the sack rests extracted for 2 continuous seconds.',
  category: 'handling',
  tags: ['extraction', 'pit', 'mobile', 'pushing', 'ramp'],
  difficulty: 3,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A dirt yard with a shallow pit with sloped sides in the middle; a burlap sack lies at the bottom of the pit.',
    camera: { center: { x: 0.6, y: 0.4 }, width: 7 },
    accent: '#a08050',
  },
  world: { bounds: { min: { x: -5, y: -3 }, max: { x: 6, y: 5 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ...pick(['ground']),
    sackcloth: { friction: 0.8, restitution: 0.02, density: 400, color: '#a08050' },
  },
  // Convex pieces (not one polyline), so a sliding sack never snags on an internal vertex at the crest.
  terrain: [
    {
      id: 'near-ground', label: 'Near yard and ramp',
      shape: { type: 'polygon', vertices: [{ x: -4.9, y: -0.9 }, { x: 0, y: -0.9 }, { x: 0, y: -0.6 }, { x: -1.2, y: 0 }, { x: -4.9, y: 0 }] },
      material: 'ground',
    },
    { id: 'pit-floor', shape: { type: 'box', width: 0.9, height: 0.3 }, pose: { x: 0.45, y: -0.75, angle: 0 }, material: 'ground' },
    {
      id: 'far-ground', label: 'Far ramp and rim',
      shape: { type: 'polygon', vertices: [{ x: 0.9, y: -0.9 }, { x: 5.9, y: -0.9 }, { x: 5.9, y: 0 }, { x: 2.3, y: 0 }, { x: 0.9, y: -0.6 }] },
      material: 'ground',
    },
  ],
  objects: [
    { id: 'sack', label: 'Sack (4 kg)', body: 'dynamic', material: 'sackcloth', mass: 4, shapes: [{ type: 'box', width: 0.35, height: 0.35 }], pose: { x: 0.45, y: -0.425, angle: 0 }, tags: ['cargo'] },
  ],
  joints: [],
  regions: [
    { id: 'pit', label: 'Pit', role: 'info', shape: { type: 'box', width: 3.5, height: 0.6 }, pose: { x: 0.55, y: -0.3, angle: 0 } },
    { id: 'rim', label: 'Far rim', role: 'target', shape: { type: 'box', width: 1.4, height: 0.6 }, pose: { x: 3.1, y: 0.3, angle: 0 } },
  ],
  mounts: [],
  build: {
    spawn: { x: -2.2, y: 0.8, angle: 0 },
    envelope: { min: { x: -3.6, y: 0 }, max: { x: -1.22, y: 2.0 } },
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
      { path: 'objects[sack].pose.x', distribution: { type: 'uniform', min: -0.15, max: 0.25 }, relative: true },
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
    // Final distance to the rim zone (the sloped far side lets this fall steadily as the sack is pushed up and out).
    { id: 'gap', label: 'Final distance to the rim zone', unit: 'm', goal: 'minimize', weight: 1, expr: distTo('sack', 'rim'), normalize: { worst: 2.2, best: 0 } },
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
    baselineFitness: 0.017,
    targetFitness: 0.994,
    notes:
      'Redesigned 2026-12-10: the pit has sloped sides (27-degree ramp in, 23-degree ramp out) built from convex pieces (a single polyline snagged the sliding sack on its crest vertex), the gap objective is the plain final distance to the rim zone. Reference (references.test.ts): a 1 m pusher cart with a forward-raked bumper (upright and taller until the 2026-12-11 contact tightening) drives in, shoves the sack up the far ramp for 7 s and backs off: fitness 0.994 on all 4 variations and on slippery; doing nothing 0.017, a cart that stops after 3 s 0.051. challenge-lab 20 gens x 32 seed 1: 0.054 -> 0.751, first success in gen 20.',
  },
};

