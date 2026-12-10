import type { ChallengeSpec, Expr } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, distTo, inRegion, machineOutside, not, obj, outside, pick, posY, slow, touching } from './shared';

/**
 * Held: in the small hold zone, not flying (< 0.5 m/s), and supported only by the machine (off the floor and the
 * stand). The ingot hangs from lifting lugs, so "supported by the machine" is "not touching anything else" rather
 * than a contact with a machine part.
 */
const held: Expr = and(
  inRegion('ingot', 'hold'),
  slow('ingot', 0.5),
  not(touching(obj('ingot'), 'terrain')),
  not(touching(obj('ingot'), obj('stand'))),
);

/**
 * Weigh-and-hold under disturbance: lift a 5 kg ingot off its stand into a
 * small hold zone 1.4 m up and keep it there while three jittered 6 N·s
 * shoves hit it (t = 5, 8, 11 s). Scoring uses the LONGEST continuous hold,
 * so the grip must survive the shoves rather than re-acquire the ingot.
 */
export const steadyHold: ChallengeSpec = {
  formatVersion: 1,
  id: 'handling-steady-hold',
  title: 'Steady Hold',
  summary: 'Lift a 5 kg ingot into a small hold zone and keep it there steadily while it is shoved three times.',
  description:
    'A 5 kg steel ingot rests flush on a low stand, so nothing can slide under it; two lifting lugs on its top accept ' +
    'pins or links. Lift it into the 0.5 m hold zone 1.4 m above the floor and hold it there. At t = 5, 8 and 11 s the ' +
    'ingot receives a 6 N·s shove in a slightly random direction. The ingot counts as held while it is inside the hold ' +
    'zone, moving slower than 0.5 m/s and touching neither the floor nor the stand (so the machine carries it). A ' +
    'single lug lets the ingot swing on the shoves; pinning both lugs to one stiff member does not. Scored on the ' +
    'longest continuous hold (weight 3), the final distance of the ingot from the hold zone (weight 1) and a shaping ' +
    'term for the peak height reached (weight 0.5). Throwing the ingot out of the cell disqualifies. Solved when the ' +
    'ingot is held continuously for 8 s (which must ride out at least two shoves) and is still held at the end.',
  category: 'handling',
  tags: ['holding', 'disturbance', 'stiffness', 'anchored', 'events'],
  difficulty: 4,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A dark steel ingot with two lifting lugs on a short stand beside a low concrete pillar; a small dashed square marks the hold zone above.',
    camera: { center: { x: 0.6, y: 1.1 }, width: 5.5 },
    accent: '#5f6b78',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 5, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['concrete', 'steel', 'wood']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 9, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'concrete' },
    { id: 'pillar', shape: { type: 'box', width: 0.3, height: 0.4 }, pose: { x: 0, y: 0.2, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    { id: 'stand', label: 'Stand', body: 'static', material: 'wood', shapes: [{ type: 'box', width: 0.5, height: 0.4 }], pose: { x: 1.1, y: 0.2, angle: 0 } },
    { id: 'ingot', label: 'Ingot (5 kg)', body: 'dynamic', material: 'steel', mass: 5, shapes: [{ type: 'box', width: 0.4, height: 0.16 }], pose: { x: 1.1, y: 0.48, angle: 0 }, tags: ['cargo'] },
  ],
  joints: [],
  regions: [
    { id: 'hold', label: 'Hold zone', role: 'target', shape: { type: 'box', width: 0.5, height: 0.5 }, pose: { x: 1.1, y: 1.4, angle: 0 } },
  ],
  mounts: [
    { id: 'pillar-top', label: 'Pillar mount', on: 'ground', position: { x: 0, y: 0.43 }, allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 2 },
    // Two lifting lugs 4 cm above the top face of the ingot (pins / links only). The ingot sits flush on its stand, so
    // nothing can get under it; pinning both lugs to one rigid member holds it without letting it swing.
    { id: 'lug-left', label: 'Lifting lug (left)', on: 'ingot', position: { x: -0.15, y: 0.12 }, allowedJoints: ['revolute', 'distance'], capacity: 1 },
    { id: 'lug-right', label: 'Lifting lug (right)', on: 'ingot', position: { x: 0.15, y: 0.12 }, allowedJoints: ['revolute', 'distance'], capacity: 1 },
  ],
  build: {
    spawn: { x: 0.4, y: 1.2, angle: 0 },
    envelope: { min: { x: -1.0, y: 0.42 }, max: { x: 2.0, y: 2.4 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 60, maxMotors: 4, maxMotorTorque: 300, maxMotorSpeed: 4, maxPower: 2000 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.5 },
  events: [
    { at: 5, type: 'impulse', target: 'ingot', impulse: { x: 6, y: 0 }, jitter: 0.6 },
    { at: 8, type: 'impulse', target: 'ingot', impulse: { x: -6, y: 0 }, jitter: 0.6 },
    { at: 11, type: 'impulse', target: 'ingot', impulse: { x: 0, y: -6 }, jitter: 0.6 },
  ],
  variations: {
    count: 4,
    params: [
      { path: 'objects[ingot].mass', distribution: { type: 'uniform', min: 4, max: 7 } },
      { path: 'events[0].impulse.x', distribution: { type: 'uniform', min: 4, max: 9 } },
      { path: 'events[1].impulse.x', distribution: { type: 'uniform', min: -9, max: -4 } },
      { path: 'materials.steel.friction', distribution: { type: 'uniform', min: 0.3, max: 0.6 } },
    ],
  },
  metrics: {
    streak: { label: 'Longest continuous hold', unit: 's', expr: { op: 'longestStreak', args: [held] } },
    total: { label: 'Total time held', unit: 's', expr: { op: 'timeWhere', args: [held] } },
    height: { label: 'Final ingot height', unit: 'm', expr: posY('ingot') },
    wobble: { label: 'Height wobble (std)', unit: 'm', expr: { op: 'std', args: [posY('ingot')] } },
  },
  objectives: [
    { id: 'streak', label: 'Longest continuous hold', unit: 's', goal: 'maximize', weight: 3, expr: { op: 'longestStreak', args: [held] }, normalize: { worst: 0, best: 10 } },
    { id: 'gap', label: 'Final distance from the hold zone', unit: 'm', goal: 'minimize', weight: 1, expr: distTo('ingot', 'hold'), normalize: { worst: 0.7, best: 0 } },
    { id: 'peak', label: 'Peak height (shaping)', unit: 'm', goal: 'maximize', weight: 0.5, expr: { op: 'maxOver', args: [{ op: 'min', args: [posY('ingot'), 1.3] }] }, normalize: { worst: 0.48, best: 1.3 } },
  ],
  success: and({ op: 'ge', args: [{ op: 'longestStreak', args: [held] }, 8] }, held),
  penalties: [],
  disqualify: [
    { id: 'ingot-lost', label: 'Ingot thrown out of the cell', when: outside('ingot', -3.5, 4.5, -1, 4.5) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.8, 4.8, -1, 5.5) },
  ],
  difficultyLevels: [
    { id: 'hard-shoves', label: 'Hard shoves (12 N·s)', patch: { events: [
      { at: 5, type: 'impulse', target: 'ingot', impulse: { x: 12, y: 0 }, jitter: 0.6 },
      { at: 8, type: 'impulse', target: 'ingot', impulse: { x: -12, y: 0 }, jitter: 0.6 },
      { at: 11, type: 'impulse', target: 'ingot', impulse: { x: 0, y: -12 }, jitter: 0.6 },
    ] } },
  ],
  reference: {
    baselineFitness: 0.009,
    targetFitness: 0.991,
    notes:
      'Redesigned 2026-12-10: two lifting lugs on the ingot, a lower pillar mount, held = in zone, < 0.5 m/s, off the floor and stand (no machine-contact or 0.15 m/s requirement), and maxPower 800 -> 2000 W (at 800 W the motor power limiter collapses to 5 % torque after the downward shove and the load drops 0.7 m). Reference (references.test.ts): a prismatic hoist whose boom is pinned to both lugs holds the ingot through all shoves: fitness 0.991 (worst variation 0.982), also on hard-shoves; doing nothing 0.009. challenge-lab 20 gens x 32 seed 1: 0.114 -> 0.322, no success.',
  },
};
