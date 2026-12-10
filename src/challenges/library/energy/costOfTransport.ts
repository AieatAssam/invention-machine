import {
  and, box, define, delta, div, ge, iff, le, lt, m, machineOutside, mats, max, min, mul, pose, v, gt,
} from '../transmission/kit';

const progress = min(delta(m('minX')), delta(m('comX')));
/** Cost of transport E / (m·g·d): dimensionless, lower is better. Guarded against tiny distances. */
const cot = div(m('energyUsed'), mul(max(m('mass'), 1), 9.81, max(progress, 0.5)));
const cotScored = iff(lt(progress, 3), 3, cot);

/**
 * Minimise energy consumption during locomotion: reach 8 m across flat
 * ground with the lowest cost of transport. Distance is capped at 8 m, so
 * once there, only efficiency counts.
 */
export const energyCostOfTransport = define({
  id: 'energy-cost-of-transport',
  title: 'Frugal Traveller',
  summary: 'Travel 8 m over flat ground using as little actuator energy per kilogram-metre as possible.',
  description:
    'Flat, firm ground. Build a self-propelled machine (up to 3 motors) that advances its whole body 8 m within 16 s. ' +
    'Distance is the smaller of the rearmost point\'s and the centre of mass\'s advance, capped at 8 m. Efficiency is ' +
    'the cost of transport CoT = energy ÷ (mass × g × distance) — dimensionless; walking animals manage ~0.2, good ' +
    'wheeled vehicles far less. CoT only counts once the machine has gone 3 m. Motors pay for braking too (energy is ' +
    'Σ|τ·Δθ|), so smooth rolling beats stop-and-go. Solved when 8 m is reached with CoT below 0.08.',
  category: 'energy',
  tags: ['locomotion', 'efficiency', 'cost-of-transport', 'vehicle'],
  difficulty: 3,
  visual: { description: 'A long flat test track with an 8 m finish line and an energy meter.', camera: { center: v(6, 1.5), width: 18 }, accent: '#8ad85a' },
  world: { bounds: { min: v(-4, -2), max: v(24, 10) }, gravity: v(0, -9.81) },
  materials: mats('ground'),
  terrain: [{ id: 'track', shape: box(28, 1), pose: pose(10, -0.5), material: 'ground' }],
  objects: [],
  joints: [],
  regions: [{ id: 'finish', label: '8 m', role: 'checkpoint', shape: { type: 'box', width: 0.3, height: 4 }, pose: pose(10.5, 2) }],
  mounts: [],
  build: {
    spawn: pose(1.5, 0.8), envelope: { min: v(0, 0.02), max: v(3, 2) },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight', 'cam', 'gear'], allowedJoints: ['revolute', 'prismatic', 'weld', 'spring', 'distance'],
    allowedControllers: ['constant', 'oscillator', 'neuron', 'threshold', 'sequence'],
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 12, maxJoints: 18, maxMass: 60, minMass: 3, maxMotors: 3, maxMotorTorque: 80, maxMotorSpeed: 12, maxPower: 600 },
  },
  simulation: { duration: 16, timestep: 1 / 60, settleTime: 1 },
  variations: {
    count: 3,
    params: [
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.5, max: 1.1 } },
      { path: 'materials.ground.restitution', distribution: { type: 'uniform', min: 0, max: 0.2 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    energy: { label: 'Actuator energy', unit: 'J', expr: m('energyUsed') },
    cot: { label: 'Cost of transport', expr: cot },
    mass: { label: 'Machine mass', unit: 'kg', expr: m('mass') },
  },
  objectives: [
    { id: 'distance', label: 'Distance (capped at 8 m)', unit: 'm', goal: 'maximize', weight: 1, expr: min(progress, 8), normalize: { worst: 0, best: 8 } },
    { id: 'cot', label: 'Cost of transport', goal: 'minimize', weight: 3, expr: min(cotScored, 3), normalize: { worst: 0.3, best: 0.02 } },
  ],
  success: and(ge(progress, 8), le(cot, 0.08)),
  penalties: [],
  disqualify: [
    { id: 'out-of-bounds', label: 'Left the world', when: machineOutside(-3.5, -1, 23.5, 9.5) },
    { id: 'launched', label: 'Launched into the air', when: gt(m('minY'), 4) },
  ],
  difficultyLevels: [
    { id: 'heavy', label: 'Heavy payload class (≥ 30 kg)', patch: { build: { limits: { minMass: 30 } } } },
    { id: 'legs-only', label: 'No wheels', patch: { build: { allowedParts: ['beam', 'plate', 'polygon', 'weight', 'cam'] } } },
  ],
  reference: {
    baselineFitness: 0.427,
    targetFitness: 0.67,
    notes:
      'challenge-lab 10x24: 0.427 -> 0.670; random wheeled machines cover 8 m easily, so scoring is dominated by cost of transport (gen-0 COT ~0.15, success needs <= 0.08).',
  },
});
