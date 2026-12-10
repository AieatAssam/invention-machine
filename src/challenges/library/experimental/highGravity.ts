import { endWall, gated, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, div, ge, launched, leftWorld, meanOver, progress, round3, slab, spec, sub } from '../locomotion/kit';

const hills = Array.from({ length: 170 }, (_, i) => (i < 40 ? 0 : round3(0.18 * Math.sin((i - 40) * 0.22) * Math.min(1, (i - 40) / 12))));

export const expHighGravity = spec({
  id: 'exp-high-gravity',
  title: 'Heavy World (3 g)',
  summary: 'Cross rolling hills under three times Earth gravity, where every kilogram weighs 29 N and joints groan.',
  description:
    'Gravity is 29.4 m/s². Everything is three times heavier: motors stall on the climbs, legs buckle, and hard landings ' +
    'load joints enormously. Low, wide, light machines with plenty of gearing tend to do well. The track has rolling hills ' +
    '(±18 cm). Score: forward progress of the whole machine (smaller of the advance of the rearmost point and of the centre ' +
    'of mass) and staying upright (scaled by progress); a penalty applies for every 20 kN of peak joint force above 20 kN. ' +
    'Solved after 10 m. Variations change gravity between 2.6 g and 3.4 g and the ground grip. Leaving the world disqualifies.',
  category: 'experimental',
  tags: ['high-gravity', 'heavy', 'strength', 'locomotion'],
  difficulty: 2,
  visual: { description: 'A dense, dark planet surface with low rolling hills under a heavy orange sky.', camera: { center: { x: 8, y: 1 }, width: 20 }, accent: '#c8642c' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 38, y: 10 } }, gravity: { x: 0, y: -29.4 } },
  materials: { ground: { friction: 0.85, restitution: 0.02, density: 1000, color: '#5d4636' } },
  terrain: [
    { id: 'hills', shape: { type: 'heightfield', heights: hills, spacing: 0.25 }, pose: { x: -6, y: 0, angle: 0 }, material: 'ground' },
    slab('bedrock', -6, 38, -1, 0.5),
    endWall(36),
  ],
  build: {
    spawn: { x: 1.5, y: 0.6, angle: 0 },
    envelope: { min: { x: 0, y: 0.02 }, max: { x: 3, y: 1.3 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 60, maxMotors: 4, maxMotorTorque: 150, maxMotorSpeed: 12, maxPower: 1500 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.7 },
  variations: {
    count: 4,
    params: [
      { path: 'world.gravity.y', distribution: { type: 'uniform', min: -33.4, max: -25.5 } },
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    peakForce: { label: 'Peak joint force', unit: 'N', expr: M('peakJointForce') },
    upright: { label: 'Mean uprightness', expr: meanOver(M('uprightness')) },
    weight: { label: 'Machine weight', unit: 'N', expr: { op: 'mul', args: [M('mass'), { op: 'neg', args: [{ op: 'const', name: 'gravityY' }] }] } },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 4, expr: progress, normalize: { worst: 0, best: 18 } },
    { id: 'upright', label: 'Stays upright (× progress)', goal: 'maximize', weight: 0.5, expr: gated(meanOver(M('uprightness')), 6), normalize: { worst: 0, best: 1 } },
  ],
  success: ge(progress, 10),
  penalties: [{ id: 'overload', label: 'Joint overload (per 20 kN above 20 kN)', expr: div(sub(M('peakJointForce'), 20000), 20000), weight: 0.05 }],
  disqualify: [leftWorld(-0.8), launched(2)],
  difficultyLevels: [
    { id: 'five-g', label: 'Crushing (5 g)', patch: { world: { gravity: { x: 0, y: -49 } } } },
    { id: 'weak', label: 'Weak motors (70 N·m)', patch: { build: { limits: { maxMotorTorque: 70 } } } },
  ],
  reference: {
    baselineFitness: 0.0383,
    targetFitness: 0.3757,
    notes: "challenge-lab GA 10x24: heavy, low, many-part frames with cams and motorised hinges grind forward ~7 m at 3 g; a 2-wheel cart with 0.3 m wheels completes 10 m.",
  },
});
