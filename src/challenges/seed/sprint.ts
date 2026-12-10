import type { ChallengeSpec } from '../../core';

/**
 * Flat-ground traversal. Distance is the SMALLER of the advance of the
 * machine's rearmost point (measure minX) and of its centre of mass, so
 * flinging a part forward or tipping a tall tower over scores nothing.
 */
const progress = {
  op: 'min',
  args: [
    { op: 'delta', args: [{ op: 'measure', name: 'minX' }] },
    { op: 'delta', args: [{ op: 'measure', name: 'comX' }] },
  ],
};

/** Success distance (m) in the 20 s run. */
const SUCCESS_DISTANCE = 25;

export const sprint: ChallengeSpec = {
  formatVersion: 1,
  id: 'sprint',
  title: 'Sprint',
  summary: 'Travel as far to the right as possible across flat ground in 20 seconds.',
  description:
    'Build a self-propelled machine that crosses flat, firm ground. Score: how far the WHOLE machine advances — ' +
    'the smaller of the forward motion of its rearmost point and of its centre of mass — so throwing a part ahead or ' +
    'falling over forwards does not count. A small bonus rewards staying upright. Leaving the world or launching the ' +
    'machine into the air disqualifies it. Solved when the machine advances at least 25 m (1.25 m/s on average, what a ' +
    'simple motorised cart manages).',
  category: 'locomotion',
  tags: ['walking', 'rolling', 'starter'],
  difficulty: 1,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: { description: 'A long, flat dirt track with distance markers every 5 m.', camera: { center: { x: 10, y: 3 }, width: 30 }, accent: '#e0a030' },
  world: { bounds: { min: { x: -6, y: -6 }, max: { x: 58, y: 30 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.9, restitution: 0.05, density: 1000, color: '#6b5d4f' },
  },
  terrain: [
    { id: 'track', label: 'Track', shape: { type: 'box', width: 64, height: 2 }, pose: { x: 26, y: -1, angle: 0 }, material: 'ground' },
  ],
  objects: [],
  joints: [],
  regions: [
    { id: 'start', label: 'Start', role: 'start', shape: { type: 'box', width: 5, height: 3 }, pose: { x: 2.5, y: 1.5, angle: 0 } },
    { id: 'ten-metres', label: '10 m', role: 'checkpoint', shape: { type: 'box', width: 0.5, height: 6 }, pose: { x: 12.5, y: 3, angle: 0 } },
    { id: 'finish', label: '25 m (solved)', role: 'checkpoint', shape: { type: 'box', width: 0.5, height: 6 }, pose: { x: 27.5, y: 3, angle: 0 } },
  ],
  mounts: [],
  build: {
    spawn: { x: 2.5, y: 1, angle: 0 },
    envelope: { min: { x: 0.5, y: 0 }, max: { x: 4.5, y: 2.5 } },
    allowedParts: ['beam', 'plate', 'wheel', 'gear', 'cam', 'weight', 'polygon'],
    allowedJoints: ['revolute', 'prismatic', 'weld', 'spring', 'distance'],
    allowedControllers: ['constant', 'oscillator', 'neuron', 'threshold', 'sequence'],
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 120, maxMotors: 4, maxMotorTorque: 150, maxMotorSpeed: 12, maxPower: 1500 },
  },
  simulation: { duration: 20, timestep: 1 / 60, settleTime: 1 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.5, max: 1.1 } },
      { path: 'world.gravity.y', distribution: { type: 'normal', mean: -9.81, sd: 0.3, min: -11, max: -8.5 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    meanSpeed: { label: 'Mean speed', unit: 'm/s', expr: { op: 'div', args: [progress, { op: 'const', name: 'duration' }] } },
    energy: { label: 'Actuator energy', unit: 'J', expr: { op: 'measure', name: 'energyUsed' } },
    costOfTransport: {
      label: 'Cost of transport', unit: 'J/(kg·m)',
      expr: { op: 'div', args: [{ op: 'measure', name: 'energyUsed' }, { op: 'mul', args: [{ op: 'measure', name: 'mass' }, { op: 'max', args: [progress, 0.01] }] }] },
    },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', expr: progress, goal: 'maximize', weight: 4, normalize: { worst: 0, best: 40 } },
    {
      id: 'upright', label: 'Stays upright', expr: { op: 'meanOver', args: [{ op: 'measure', name: 'uprightness' }] },
      goal: 'maximize', weight: 0.5, normalize: { worst: 0, best: 1 },
    },
  ],
  // 25 m: a one-motor cart's distance. Until 2026-12-10 it was 10 m, which almost any driven wheel met (the lab
  // showed "Solved" at fitness 0.43), so it did not separate a working vehicle from a stumbling one.
  success: { op: 'ge', args: [progress, SUCCESS_DISTANCE] },
  penalties: [],
  disqualify: [
    {
      id: 'out-of-bounds', label: 'Left the world',
      when: {
        op: 'or', args: [
          { op: 'lt', args: [{ op: 'measure', name: 'minY' }, -3] },
          { op: 'lt', args: [{ op: 'measure', name: 'minX' }, { op: 'add', args: [{ op: 'const', name: 'boundsMinX' }, 1] }] },
          { op: 'gt', args: [{ op: 'measure', name: 'maxX' }, { op: 'sub', args: [{ op: 'const', name: 'boundsMaxX' }, 1] }] },
        ],
      },
    },
    { id: 'launched', label: 'Launched into the air', when: { op: 'gt', args: [{ op: 'measure', name: 'minY' }, 6] } },
  ],
  difficultyLevels: [
    {
      id: 'muddy', label: 'Muddy track (low grip, 2 motors)',
      patch: { materials: { ground: { friction: 0.35 } }, build: { limits: { maxMotors: 2 } } },
    },
    {
      id: 'lightweight', label: 'Lightweight class (≤ 30 kg)',
      patch: { build: { limits: { maxMass: 30, maxMotorTorque: 60 } } },
    },
  ],
  reference: { notes: 'A two-wheeled cart with one motor reaches ~25–30 m; legged walkers typically 5–15 m.' },
};
