import type { EventSpec } from '../locomotion/kit';
import { endWall, gated, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, and, ge, launched, leftWorld, meanOver, progress, slab, spec } from '../locomotion/kit';

/** A random-direction shove every 1.5 s (direction jittered ±180° from the evaluation seed), plus two wind gusts. */
const events: EventSpec[] = [
  ...Array.from({ length: 9 }, (_, i): EventSpec => ({ at: 1 + i * 1.5, type: 'impulse', target: 'machine', impulse: { x: i % 2 ? -45 : 45, y: 20 }, jitter: Math.PI })),
  { at: 4, type: 'setWind', wind: { x: -6, y: 0 } },
  { at: 6, type: 'setWind', wind: { x: 0, y: 0 } },
  { at: 10, type: 'setWind', wind: { x: -9, y: 0 } },
  { at: 11.5, type: 'setWind', wind: { x: 0, y: 0 } },
];
const upright = meanOver(M('uprightness'));

export const expDisturbances = spec({
  id: 'exp-disturbances',
  title: 'Shove Test',
  summary: 'Keep travelling while being shoved from random directions every 1.5 s and hit by headwind gusts.',
  description:
    'Every 1.5 s the machine receives a 45–50 N·s shove applied to its centre of mass, in a direction drawn at random from ' +
    'the evaluation seed (any direction, including up and backwards); two headwind gusts (6 and 9 m/s) blow against it. ' +
    'Light machines get thrown around; heavy machines lose speed. Score: forward progress of the whole machine (smaller of the ' +
    'advance of the rearmost point and of the centre of mass) and staying upright (scaled by progress). Solved after 10 m ' +
    'with mean uprightness ≥ 0.7. Variations change the shove strength and — because the directions depend on the seed — ' +
    'the sequence of shoves, so only genuinely robust designs succeed everywhere. Leaving the world or launching disqualifies.',
  category: 'experimental',
  tags: ['disturbance', 'robustness', 'random', 'wind'],
  difficulty: 3,
  visual: { description: 'A windswept test track; invisible hands shove the machine around.', camera: { center: { x: 8, y: 1 }, width: 22 }, accent: '#5aa5a0' },
  world: { bounds: { min: { x: -10, y: -3 }, max: { x: 36, y: 14 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#6d6a5c' } },
  terrain: [slab('track', -10, 36, 0), { id: 'back-wall', shape: { type: 'box', width: 1, height: 8 }, pose: { x: -8.5, y: 4, angle: 0 }, material: 'ground' }, endWall(34)],
  build: {
    spawn: { x: 1.5, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3, y: 1.5 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 80, maxMotors: 4, maxMotorTorque: 120, maxMotorSpeed: 12, maxPower: 1200 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.6 },
  events,
  variations: {
    count: 5,
    params: [
      { path: 'events[0].impulse.x', distribution: { type: 'uniform', min: 30, max: 70 } },
      { path: 'events[3].impulse.x', distribution: { type: 'uniform', min: -70, max: -30 } },
      { path: 'events[6].impulse.x', distribution: { type: 'uniform', min: 30, max: 70 } },
      { path: 'events[10].wind.x', distribution: { type: 'uniform', min: -12, max: -5 } },
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    upright: { label: 'Mean uprightness', expr: upright },
    peakAccel: { label: 'Peak COM acceleration', unit: 'm/s²', expr: M('maxAcceleration') },
    mass: { label: 'Mass', unit: 'kg', expr: M('mass') },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 3, expr: progress, normalize: { worst: 0, best: 18 } },
    { id: 'upright', label: 'Stays upright (× progress)', goal: 'maximize', weight: 1, expr: gated(upright, 8), normalize: { worst: 0, best: 1 } },
  ],
  success: and(ge(progress, 10), ge(upright, 0.7)),
  disqualify: [leftWorld(-0.8), launched(3)],
  difficultyLevels: [
    { id: 'hurricane', label: 'Hurricane (double shoves)', patch: { events: events.map((e) => (e.type === 'impulse' ? { ...e, impulse: { x: e.impulse.x * 2, y: e.impulse.y * 2 } } : e)) } },
  ],
  reference: {
    baselineFitness: 0.3596,
    targetFitness: 0.5836,
    notes: "challenge-lab GA 10x24: heavy (~78 kg, near the mass limit) low cam/beam crawlers shrug off the shoves and stay upright, ~8 m; mass is the main defence evolution finds.",
  },
});
