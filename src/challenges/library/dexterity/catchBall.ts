import type { ChallengeSpec, Expr } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, broken, distTo, inRegion, machineOutside, not, num, obj, pick, slow, touching } from './shared';

const caught: Expr = and(
  inRegion('ball', 'catch'),
  slow('ball', 0.1),
  not(touching(obj('ball'), 'terrain')),
  not(broken('ball')),
);

/** Stepping stone: the ball is in the catch zone, off the floor and supported by the machine (at any speed). */
const cradled: Expr = and(inRegion('ball', 'catch'), touching(obj('ball'), 'machine'), not(touching(obj('ball'), 'terrain')), not(broken('ball')));
/**
 * Catch a lobbed ball. A launcher throws a 0.6 kg rubber ball on an arc that
 * changes between evaluation conditions. The machine must stop it softly
 * (the ball is fragile to sharp impacts) and hold it inside the catch zone,
 * off the floor. The ball's natural arc passes through the zone, so nothing
 * scores for merely being there in flight: it must be at rest.
 */
export const catchBall: ChallengeSpec = {
  formatVersion: 1,
  id: 'dexterity-catch',
  title: 'Soft Catch',
  summary: 'Catch a lobbed ball whose arc varies, stop it gently and hold it in the catch zone.',
  description:
    'At t = 0.5 s a launcher on the right lobs a 0.6 kg rubber ball toward the machine; the launch speed and angle vary ' +
    'between evaluation conditions. Build a catcher — a basket, a net, a damped arm — that stops the ball and holds it ' +
    'inside the catch zone, off the floor. The ball is delicate: an impact delivering more than 3.5 N·s breaks it ' +
    '(penalty if the machine touched it, and a broken ball never counts as caught). Scored on the time the ball rests caught (weight 3), its final ' +
    'distance from the catch zone (weight 0.5), and two shaping terms: up to 4 s of the ball held off the floor inside the zone by the machine at any speed (weight 1) and touching the ball at all (weight 0.5). Solved when ' +
    'the unbroken ball rests caught for 2 continuous seconds.',
  category: 'dexterity',
  tags: ['catching', 'moving-target', 'damping', 'fragile', 'events'],
  difficulty: 2,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A spring launcher on the right lobs a red rubber ball over open floor toward a dashed catch zone in front of the machine.',
    camera: { center: { x: 1.2, y: 1.2 }, width: 7 },
    accent: '#d04848',
  },
  world: { bounds: { min: { x: -5, y: -2 }, max: { x: 6, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['concrete', 'steel', 'rubber']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 11, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'concrete' },
    { id: 'backstop', label: 'Back wall', shape: { type: 'box', width: 0.3, height: 2.5 }, pose: { x: -3.2, y: 1.25, angle: 0 }, material: 'concrete' },
    { id: 'launcher', label: 'Launcher', shape: { type: 'box', width: 0.4, height: 0.48 }, pose: { x: 3.6, y: 0.24, angle: 0 }, material: 'steel' },
  ],
  objects: [
    { id: 'ball', label: 'Ball (0.6 kg, delicate)', body: 'static', material: 'rubber', mass: 0.6, shapes: [{ type: 'circle', radius: 0.12 }], pose: { x: 3.6, y: 0.6, angle: 0 }, tags: ['ball'], fragile: { maxImpulse: 3.5 }, color: '#d04848' },
  ],
  joints: [],
  regions: [
    { id: 'catch', label: 'Catch zone', role: 'target', shape: { type: 'box', width: 1.2, height: 0.7 }, pose: { x: 0.4, y: 0.75, angle: 0 } },
  ],
  mounts: [
    { id: 'base', label: 'Floor mount', on: 'ground', position: { x: -0.3, y: 0.03 }, allowedJoints: ['revolute', 'weld', 'prismatic', 'spring'], capacity: 3 },
  ],
  build: {
    spawn: { x: -0.3, y: 0.8, angle: 0 },
    envelope: { min: { x: -1.6, y: 0 }, max: { x: 1.0, y: 1.8 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 50, maxMotors: 3, maxMotorTorque: 150, maxMotorSpeed: 6, maxPower: 500 },
  },
  simulation: { duration: 10, timestep: 1 / 120, settleTime: 0.5 },
  events: [
    { at: 0.5, type: 'releaseObject', object: 'ball' },
    { at: 0.5, type: 'impulse', target: 'ball', impulse: { x: -2.4, y: 1.9 } },
  ],
  variations: {
    count: 5,
    params: [
      { path: 'events[1].impulse.x', distribution: { type: 'uniform', min: -2.8, max: -2.0 } },
      { path: 'events[1].impulse.y', distribution: { type: 'uniform', min: 1.6, max: 2.3 } },
      { path: 'materials.rubber.restitution', distribution: { type: 'uniform', min: 0.3, max: 0.7 } },
    ],
  },
  metrics: {
    caughtTime: { label: 'Time caught', unit: 's', expr: { op: 'timeWhere', args: [caught] } },
    gap: { label: 'Final distance to catch zone', unit: 'm', expr: distTo('ball', 'catch') },
    touched: { label: 'Machine touched the ball', expr: num({ op: 'ever', args: [touching(obj('ball'), 'machine')] }) },
    broken: { label: 'Ball broken', expr: num(broken('ball')) },
    cradledTime: { label: 'Time held off the floor in the zone', unit: 's', expr: { op: 'timeWhere', args: [cradled] } },
  },
  objectives: [
    { id: 'caught', label: 'Time caught', unit: 's', goal: 'maximize', weight: 3, expr: { op: 'timeWhere', args: [caught] }, normalize: { worst: 0, best: 7 } },
    { id: 'gap', label: 'Final distance to catch zone', unit: 'm', goal: 'minimize', weight: 0.5, expr: { op: 'if', args: [inRegion('ball', 'catch'), 0, distTo('ball', 'catch')] }, normalize: { worst: 1.5, best: 0 } },
    { id: 'cradled', label: 'Ball held off the floor in the zone (shaping)', unit: 's', goal: 'maximize', weight: 1, expr: { op: 'min', args: [{ op: 'timeWhere', args: [cradled] }, 4] }, normalize: { worst: 0, best: 4 } },
    { id: 'touch', label: 'Touched the ball (shaping)', goal: 'maximize', weight: 0.5, expr: num({ op: 'ever', args: [touching(obj('ball'), 'machine')] }), normalize: { worst: 0, best: 1 } },
  ],
  success: { op: 'heldFor', seconds: 2, args: [caught] },
  penalties: [
    { id: 'broken', label: 'Ball broken after the machine touched it', expr: num(and(broken('ball'), { op: 'ever', args: [touching(obj('ball'), 'machine')] })), weight: 0.08 },
  ],
  disqualify: [
    { id: 'ball-lost', label: 'Ball left the world', when: { op: 'or', args: [{ op: 'lt', args: [{ op: 'posY', ref: obj('ball') }, -1] }, { op: 'lt', args: [{ op: 'posX', ref: obj('ball') }, -4.8] }, { op: 'gt', args: [{ op: 'posX', ref: obj('ball') }, 5.8] }] } },
    { id: 'machine-lost', label: 'Machine left the world', when: machineOutside(-4.8, 5.8, -1, 5.5) },
  ],
  difficultyLevels: [
    { id: 'egg', label: 'Egg (breaks above 1.2 N·s)', patch: { objects: [{ id: 'ball', label: 'Egg (0.6 kg, very delicate)', body: 'static', material: 'rubber', mass: 0.6, shapes: [{ type: 'circle', radius: 0.12 }], pose: { x: 3.6, y: 0.6, angle: 0 }, tags: ['ball'], fragile: { maxImpulse: 1.2 }, color: '#f0e6d0' }] } },
  ],
  reference: {
    baselineFitness: 0.193,
    targetFitness: 1.000,
    notes: 'challenge-lab GA 20 gen × 32 (seed 1): 0.193 -> 1.000, solved (13% of generation 20 succeed; nominal only, robust 0.46). Before the "held off the floor in the zone" shaping term (2026-12-10) the same run was flat at 0.24 after the physics changes. Reference (reference.test.ts): a passive 1.3 m tray with a back wall on a post catches the nominal lob unbroken. Not stable across seeds: seed 2 went 0.189 -> 0.228, and seed 1 re-run after the welded-compound physics change went 0.193 -> 0.374 without a solve.',
  },
};
