import { endWall, ALL_CONTROLLERS, ALL_JOINTS, M, NO_WHEEL_PARTS, and, clamp, div, ge, hash01, mul, launched, leftWorld, meanOver, progress, round3, slab, spec } from '../locomotion/kit';

/** Firm ground with 2–4 cm ripples so sliding on a flat belly is penalised by friction peaks. */
const ripples = Array.from({ length: 160 }, (_, i) => (i < 40 ? 0 : round3(0.03 * Math.sin(i * 1.7) + 0.02 * (hash01(i, 7) - 0.5))));
const stance = meanOver(M('comY'));
/** 0..1: how much of the 8 m target has been covered — gates the posture bonuses so standing still earns nothing. */
const moved = clamp(div(progress, 8), 0, 1);

export const roboWalker = spec({
  id: 'robo-walker',
  title: 'Legged Walker',
  summary: 'Walk 8 m on legs — no wheels, discs or gears — while carrying the body clear of the ground.',
  description:
    'Only beams, plates and convex polygons may be used: there are no round parts, so nothing can simply roll. Design legs, ' +
    'linkages (Jansen / Klann / Chebyshev style) and a gait controller that carry the body forward. Score: forward progress ' +
    'of the whole machine (smaller of the advance of the rearmost point and of the centre of mass), the average height of ' +
    'the centre of mass (a walker carries its body, a crawler drags it) and staying upright — both posture bonuses are scaled ' +
    'by the fraction of the 8 m covered, so standing tall without walking earns nothing. Solved after 8 m of progress ' +
    'with the centre of mass averaging at least 30 cm above the ground. The ground has small ripples so belly-sliding is ' +
    'inefficient. Variations change the grip and gravity. Leaving the world or launching disqualifies.',
  category: 'robotics',
  tags: ['walking', 'legs', 'gait', 'no-wheels'],
  difficulty: 3,
  visual: { description: 'A packed-earth test track with faint ripples and distance markers.', camera: { center: { x: 7, y: 1 }, width: 18 }, accent: '#d08a3c' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 34, y: 12 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: { friction: 0.9, restitution: 0.05, density: 1000, color: '#7a6550' } },
  terrain: [
    { id: 'track', shape: { type: 'heightfield', heights: ripples, spacing: 0.25 }, pose: { x: -6, y: 0, angle: 0 }, material: 'ground' },
    slab('bedrock', -6, 34, -1, 0.5),
    endWall(32),
  ],
  build: {
    spawn: { x: 1.5, y: 0.8, angle: 0 },
    envelope: { min: { x: 0, y: 0.02 }, max: { x: 3, y: 1.6 } },
    allowedParts: NO_WHEEL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: false,
    limits: { maxParts: 18, maxJoints: 28, maxMass: 80, maxMotors: 4, maxMotorTorque: 150, maxMotorSpeed: 10, maxPower: 1200 },
  },
  simulation: { duration: 16, timestep: 1 / 120, settleTime: 0.8 },
  variations: {
    count: 4,
    params: [
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
      { path: 'world.gravity.y', distribution: { type: 'uniform', min: -10.5, max: -9.2 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    stance: { label: 'Mean COM height', unit: 'm', expr: stance },
    upright: { label: 'Mean uprightness', expr: meanOver(M('uprightness')) },
    costOfTransport: {
      label: 'Cost of transport', unit: 'J/(kg·m)',
      expr: { op: 'div', args: [M('energyUsed'), { op: 'mul', args: [M('mass'), { op: 'max', args: [progress, 0.1] }] }] },
    },
  },
  objectives: [
    { id: 'distance', label: 'Distance walked', unit: 'm', goal: 'maximize', weight: 3, expr: progress, normalize: { worst: 0, best: 14 } },
    { id: 'stance', label: 'Body carried high', unit: 'm', goal: 'maximize', weight: 1, expr: mul(stance, moved), normalize: { worst: 0, best: 0.7 } },
    { id: 'upright', label: 'Stays upright', goal: 'maximize', weight: 0.5, expr: mul(meanOver(M('uprightness')), moved), normalize: { worst: 0, best: 1 } },
  ],
  success: and(ge(progress, 8), ge(stance, 0.3)),
  disqualify: [leftWorld(-0.8), launched(2)],
  difficultyLevels: [
    { id: 'two-motors', label: 'Two motors only', patch: { build: { limits: { maxMotors: 2 } } } },
    { id: 'tall', label: 'Tall walker (COM ≥ 55 cm to succeed)', patch: { success: and(ge(progress, 8), ge(stance, 0.55)) } },
  ],
  reference: {
    baselineFitness: 0.1826,
    targetFitness: 0.2936,
    notes: "challenge-lab GA 10x24: sprawling multi-beam linkages with 3-4 motorised hinges shuffle forward ~5-6 m but drag the body (COM ~10 cm); carrying the body high is the open problem.",
  },
});
