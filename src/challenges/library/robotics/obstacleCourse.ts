import type { ObjectSpec, TerrainSpec } from '../locomotion/kit';
import { endWall, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, gated, ge, launched, leftWorld, meanOver, progress, slab, spec } from '../locomotion/kit';

/**
 * Mixed course: logs, a 20 cm step up, a steep short ramp down, a field of
 * loose rubble blocks, a pivoting see-saw bridge and a washboard of bumps.
 */
const terrain: TerrainSpec[] = [
  slab('floor-a', -6, 7, 0),
  { id: 'log-1', label: 'Log', shape: { type: 'circle', radius: 0.12 }, pose: { x: 4.2, y: 0.0, angle: 0 }, material: 'wood' },
  { id: 'log-2', label: 'Log', shape: { type: 'circle', radius: 0.2 }, pose: { x: 5.6, y: 0.08, angle: 0 }, material: 'wood' },
  slab('step-up', 7, 10, 0.2),
  { id: 'ramp-down', label: 'Ramp down', shape: { type: 'polygon', vertices: [{ x: 0, y: 0 }, { x: 0.8, y: -0.2 }, { x: 0.8, y: 0 }] }, pose: { x: 10, y: 0.2, angle: 0 }, material: 'ground' },
  slab('floor-b', 9.99, 30, 0),
  ...[18.5, 19.1, 19.7, 20.3, 20.9, 21.5].map((x, i) => ({ id: `bump-${i + 1}`, label: 'Washboard bump', shape: { type: 'circle' as const, radius: 0.25 }, pose: { x, y: -0.15, angle: 0 }, material: 'ground' })),
  endWall(28),
];
const rubble: ObjectSpec[] = [11.6, 12.0, 12.5, 12.9, 13.4].map((x, i) => ({
  id: `rubble-${i + 1}`, label: 'Loose rubble', body: 'dynamic', material: 'stone', mass: 4 + (i % 3) * 3,
  shapes: [{ type: 'box', width: 0.22 + (i % 2) * 0.1, height: 0.16 + (i % 3) * 0.04 }], pose: { x, y: 0.12 + (i % 3) * 0.02, angle: 0 }, tags: ['rubble'],
}));
const seesaw: ObjectSpec = {
  id: 'seesaw', label: 'See-saw bridge', body: 'dynamic', material: 'wood', mass: 25,
  shapes: [{ type: 'box', width: 3.2, height: 0.12 }], pose: { x: 16, y: 0.36, angle: 0 },
};
const FINISH = 24;

export const roboObstacleCourse = spec({
  id: 'robo-obstacle-course',
  title: 'Mixed Obstacle Course',
  summary: 'Run a 22 m course of logs, a step, a drop, loose rubble, a see-saw bridge and a washboard.',
  description:
    'An all-round mobility test. In order: two fixed logs (12 and 28 cm high), a 20 cm step up and a short steep ramp back down, a ' +
    'patch of loose rubble blocks that shift and roll underfoot, a 3.2 m see-saw bridge pivoting on a 30 cm fulcrum, and a ' +
    'washboard of half-buried bumps. Score: forward progress of the whole machine (smaller of the advance of the rearmost ' +
    'point and of the centre of mass) with a bonus for staying upright (scaled by the fraction of the first 10 m covered). Solved when the rearmost part of the machine passes ' +
    'the finish at x = 24 m. Variations change grip, rubble mass and the see-saw position. Leaving the world or launching ' +
    'disqualifies.',
  category: 'robotics',
  tags: ['obstacle-course', 'all-terrain', 'robustness', 'mixed'],
  difficulty: 3,
  visual: { description: 'A muddy proving ground dotted with logs, a concrete step, scattered rocks, a plank see-saw and bumps.', camera: { center: { x: 12, y: 1 }, width: 28 }, accent: '#4f8f5f' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 30, y: 12 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#6e604c' },
    wood: { friction: 0.7, restitution: 0.1, density: 600, color: '#9a6b3c' },
    stone: { friction: 0.8, restitution: 0.05, density: 2500, color: '#8a8680' },
  },
  terrain,
  objects: [...rubble, seesaw],
  joints: [{ id: 'fulcrum', kind: 'revolute', a: 'ground', b: 'seesaw', anchorA: { x: 16, y: 0.36 }, anchorB: { x: 0, y: 0 }, limits: [-0.25, 0.25] }],
  regions: [{ id: 'finish', label: 'Finish', role: 'target', shape: { type: 'box', width: 3, height: 3 }, pose: { x: FINISH + 1.5, y: 1.5, angle: 0 } }],
  build: {
    spawn: { x: 1.5, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3, y: 1.5 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 90, maxMotors: 4, maxMotorTorque: 150, maxMotorSpeed: 12, maxPower: 1500 },
  },
  simulation: { duration: 20, timestep: 1 / 120, settleTime: 0.7 },
  variations: {
    count: 5,
    params: [
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.55, max: 1.0 } },
      { path: 'objects[rubble-2].mass', distribution: { type: 'uniform', min: 3, max: 15 } },
      { path: 'objects[rubble-4].mass', distribution: { type: 'uniform', min: 3, max: 15 } },
      { path: 'materials.stone.friction', distribution: { type: 'uniform', min: 0.4, max: 0.9 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    upright: { label: 'Mean uprightness', expr: meanOver(M('uprightness')) },
    finishTime: { label: 'Finish time', unit: 's', expr: { op: 'firstTime', args: [ge(M('minX'), FINISH)] } },
    energy: { label: 'Actuator energy', unit: 'J', expr: M('energyUsed') },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 4, expr: progress, normalize: { worst: 0, best: 23 } },
    { id: 'upright', label: 'Stays upright (× fraction of 10 m covered)', goal: 'maximize', weight: 0.5, expr: gated(meanOver(M('uprightness')), 10), normalize: { worst: 0, best: 1 } },
  ],
  success: ge(M('minX'), FINISH),
  disqualify: [leftWorld(-1.5), launched(3)],
  difficultyLevels: [
    { id: 'legged', label: 'Legs only (no round parts)', patch: { build: { allowedParts: ['beam', 'plate', 'polygon'], allowGears: false } } },
    { id: 'light', label: 'Light class (≤ 30 kg, 60 N·m)', patch: { build: { limits: { maxMass: 30, maxMotorTorque: 60 } } } },
  ],
  reference: {
    baselineFitness: 0.1162,
    targetFitness: 0.1571,
    notes: "challenge-lab GA 20x32 (seed 1, 2026-12-10): 0.116 -> 0.157 - random carts have small wheels and stall at the 28 cm second log (~3.5 m). Reference (reference.test.ts): a plain 2-wheel cart with 0.38 m wheels and a heavy deck finishes in ~7.7 s in every variation (fitness 0.93), so the course is fair; evolution just rarely samples wheels that large.",
  },
});
