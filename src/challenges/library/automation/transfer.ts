import type { ChallengeSpec, Expr } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, and, broken, distToRegion, heldFor, iff, inRegion, lt, machineOutside, maxOver, min, not, outside,
  posX, sub, timeWhere, touching, velX, velY, abs, add,
} from './kit';

const BOX = 'object:tote';
/** Riding on B: inside the region carried by B, touching B, and moving with it (relative speed small). */
const onB: Expr = and(
  inRegion(BOX, 'deck-b'), touching(BOX, 'object:platform-b'), not(broken(BOX)),
  lt(add(abs(sub(velX(BOX), velX('object:platform-b'))), abs(sub(velY(BOX), velY('object:platform-b')))), 0.2),
);

/**
 * Transfer between two moving platforms. Platform A shuttles left–right,
 * platform B bobs up and down 1.3 m further on; neither ever comes close to the
 * other. A ground-anchored machine in the gap must take the tote off A and set
 * it on B. The tote counts only while riding B (in the deck zone that moves
 * with B, touching it and moving with it). Dropping it on the floor or flinging
 * it cracks it (fragile) and zeroes the delivery terms.
 */
export const transfer: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-platform-transfer',
  title: 'Moving-Platform Transfer',
  summary: 'Take a tote off a shuttling platform and set it down on a second, bobbing platform 1.3 m away.',
  description:
    'Platform A shuttles left and right (±0.4 m, 0.25 Hz) carrying a 2 kg tote; platform B, 1.3 m beyond A\'s furthest reach, bobs up and ' +
    'down (±0.3 m, 0.2 Hz). Build a transfer machine in the gap between them (ground pivots are provided) that picks the tote off A and ' +
    'sets it on B, where it must ride along. The tote is fragile (impact impulse above 25 N·s cracks it) and a cracked tote scores nothing. ' +
    'Scoring: final distance of the tote to B\'s deck zone, the time it rides B (in the deck zone, touching B and moving with it) and ' +
    '(minor) how far towards B it was ever carried and how long the machine handled the tote. Solved when the tote rides B for 3 continuous seconds. Losing the tote or the machine ' +
    'out of the cell disqualifies.',
  category: 'automation',
  tags: ['transfer', 'moving-platform', 'synchronisation', 'kinematic', 'fragile'],
  difficulty: 4,
  ...AUTHOR,
  visual: {
    description: 'Two steel platforms on posts: the left one slides back and forth with a blue tote on it, the right one rises and falls; the machine stands in the gap.',
    camera: { center: { x: 2.0, y: 1.3 }, width: 7.5 },
    accent: '#2e6db4',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 8, y: 7 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, steel: { ...MAT.steel, friction: 0.9 }, tote: { friction: 0.9, restitution: 0.05, density: 400, color: '#2e6db4' } },
  terrain: [{ id: 'floor', shape: { type: 'box', width: 12, height: 1 }, pose: { x: 2, y: -0.5, angle: 0 }, material: 'ground' }],
  objects: [
    {
      id: 'platform-a', label: 'Shuttle platform A', body: 'kinematic', material: 'steel', shapes: [{ type: 'box', width: 1.0, height: 0.1 }],
      pose: { x: 0.6, y: 0.9, angle: 0 }, motion: { type: 'oscillate', axis: { x: 1, y: 0 }, amplitude: 0.4, frequency: 0.25, phase: 0 },
    },
    {
      id: 'platform-b', label: 'Bobbing platform B', body: 'kinematic', material: 'steel', shapes: [{ type: 'box', width: 1.0, height: 0.1 }],
      pose: { x: 3.3, y: 1.0, angle: 0 }, motion: { type: 'oscillate', axis: { x: 0, y: 1 }, amplitude: 0.3, frequency: 0.2, phase: 1.0 },
    },
    {
      id: 'tote', label: 'Tote (2 kg, fragile)', body: 'dynamic', material: 'tote', mass: 2, shapes: [{ type: 'box', width: 0.3, height: 0.22 }],
      pose: { x: 0.9, y: 1.06, angle: 0 }, tags: ['cargo'], fragile: { maxImpulse: 25 },
    },
  ],
  joints: [],
  regions: [
    { id: 'deck-b', label: 'Deck of B (moves with B)', role: 'target', shape: { type: 'box', width: 0.9, height: 0.4 }, pose: { x: 0, y: 0.25, angle: 0 }, attachedTo: 'platform-b' },
  ],
  mounts: [
    { id: 'gap-low', label: 'Low pivot in the gap', on: 'ground', position: { x: 1.9, y: 1.4 }, capacity: 2 },
    { id: 'gap-high', label: 'High pivot in the gap', on: 'ground', position: { x: 2.0, y: 2.0 }, capacity: 2 },
    { id: 'near-a', label: 'Pivot near A', on: 'ground', position: { x: 1.1, y: 1.8 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 1.2, y: 1.9, angle: 0 },
    envelope: { min: { x: 0.2, y: 1.3 }, max: { x: 2.5, y: 2.7 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 12, maxJoints: 16, maxMass: 40, maxMotors: 3, maxMotorTorque: 120, maxMotorSpeed: 5, maxPower: 400, maxSprings: 4 },
  },
  simulation: { duration: 16, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[platform-a].motion.phase', distribution: { type: 'uniform', min: -1, max: 1 } },
      { path: 'objects[platform-b].motion.phase', distribution: { type: 'uniform', min: 0, max: 6.28 } },
      { path: 'objects[tote].mass', distribution: { type: 'uniform', min: 1.5, max: 3 } },
      { path: 'objects[platform-b].motion.frequency', distribution: { type: 'uniform', min: 0.15, max: 0.3 } },
    ],
  },
  metrics: {
    distance: { label: 'Tote distance to B\'s deck', unit: 'm', expr: distToRegion(BOX, 'deck-b') },
    riding: { label: 'Time riding B', unit: 's', expr: timeWhere(onB) },
    furthest: { label: 'Furthest tote x', unit: 'm', expr: maxOver(posX(BOX)) },
    cracked: { label: 'Tote cracked', expr: { op: 'num', args: [broken(BOX)] } },
  },
  objectives: [
    {
      id: 'delivery', label: 'Final distance to B\'s deck (cracked = worst)', unit: 'm', goal: 'minimize', weight: 2,
      expr: iff(broken(BOX), 3.5, distToRegion(BOX, 'deck-b')), normalize: { worst: 2.0, best: 0 },
    },
    { id: 'riding', label: 'Time riding B', unit: 's', goal: 'maximize', weight: 2, expr: timeWhere(onB), normalize: { worst: 0, best: 8 } },
    {
      id: 'reach', label: 'Furthest the tote got towards B', unit: 'm', goal: 'maximize', weight: 0.5,
      expr: min(maxOver(posX(BOX)), 3.3), normalize: { worst: 1.3, best: 3.3 },
    },
    {
      id: 'handling', label: 'Time the machine handles the tote (capped)', unit: 's', goal: 'maximize', weight: 0.25,
      expr: min(timeWhere(touching(BOX, 'machine')), 4), normalize: { worst: 0, best: 4 },
    },
  ],
  success: heldFor(3, onB),
  penalties: [{ id: 'cracked', label: 'Tote cracked', expr: { op: 'num', args: [broken(BOX)] }, weight: 0.1 }],
  disqualify: [
    { id: 'tote-lost', label: 'Tote left the cell', when: outside(BOX, -3.5, -1, 7.5, 6.5) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.5, -1, 7.5, 6.5) },
  ],
  difficultyLevels: [
    { id: 'fast-platforms', label: 'Fast platforms (A 0.5 Hz, B 0.4 Hz)', patch: { objects: [
      { id: 'platform-a', label: 'Shuttle platform A', body: 'kinematic', material: 'steel', shapes: [{ type: 'box', width: 1.0, height: 0.1 }], pose: { x: 0.6, y: 0.9, angle: 0 }, motion: { type: 'oscillate', axis: { x: 1, y: 0 }, amplitude: 0.4, frequency: 0.5, phase: 0 } },
      { id: 'platform-b', label: 'Bobbing platform B', body: 'kinematic', material: 'steel', shapes: [{ type: 'box', width: 1.0, height: 0.1 }], pose: { x: 3.3, y: 1.0, angle: 0 }, motion: { type: 'oscillate', axis: { x: 0, y: 1 }, amplitude: 0.3, frequency: 0.4, phase: 1.0 } },
      { id: 'tote', label: 'Tote (2 kg, fragile)', body: 'dynamic', material: 'tote', mass: 2, shapes: [{ type: 'box', width: 0.3, height: 0.22 }], pose: { x: 0.9, y: 1.06, angle: 0 }, tags: ['cargo'], fragile: { maxImpulse: 25 } },
    ] } },
  ],
  reference: {
    baselineFitness: 0.214,
    targetFitness: 0.357,
    notes:
      'Lab (nominal): 10 gens x 24 reached 0.250; 30 gens x 40 reached 0.357 with a motorised pusher (revolute arm plus sprung slider) that shoves the tote 3.07 m along, just short of platform B. Riding across intact needs the push to be timed to the moment the two platforms line up. ' +
      'Re-check (GA pop 32, seed 1, 40 gens): success from gen 17, champion 0.96 (tote rides 7.6 s, delivered intact).',
  },
};
