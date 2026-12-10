import {
  and, box, define, delta, div, ge, gt, m, machineOutside, mats, max, min, mul, pose, v,
} from '../transmission/kit';

const SLOPE = 0.26; // rad ≈ 15°
const climb = min(delta(m('minY')), delta(m('comY')));
const advance = min(delta(m('minX')), delta(m('comX')));

/**
 * Maintain movement under a restricted power budget: only 40 W in total.
 * Climbing a 15° slope at that power needs the right gearing (wheel size vs
 * motor speed) — too fast and the motors stall, too slow and time runs out.
 */
export const energyPowerClimb = define({
  id: 'energy-power-climb',
  title: '40-Watt Hill Climb',
  summary: 'Climb as high as possible up a 15° slope with only 40 W of total motor power.',
  description:
    'A long 15° slope starts just right of the build area. Motors are capped at 40 W in total (they are throttled ' +
    'when the sum of |τ·ω| exceeds it), up to 120 N·m and 15 rad/s each. Raising your own weight costs m·g·h, so a ' +
    'light, well-geared climber wins: wheel radius and motor speed decide whether the power goes into climbing or ' +
    'into slipping and stalling. Height is the smaller of the rise of the lowest point and of the centre of mass. ' +
    'Scored on height gained in 20 s and on climbing efficiency (m·g·h ÷ energy used). Solved at 2.5 m of height.',
  category: 'energy',
  tags: ['power-limit', 'gearing', 'climbing', 'locomotion'],
  difficulty: 3,
  visual: { description: 'A long grassy 15° hillside with height markers every half metre.', camera: { center: v(5, 2), width: 16 }, accent: '#8ad83a' },
  world: { bounds: { min: v(-4, -2), max: v(26, 12) }, gravity: v(0, -9.81) },
  materials: mats('ground'),
  terrain: [
    { id: 'flat', shape: box(6, 1), pose: pose(0, -0.5), material: 'ground' },
    { id: 'slope', shape: { type: 'polygon', vertices: [v(3, -1), v(25, -1), v(25, +(22 * Math.tan(SLOPE)).toFixed(4)), v(3, 0)] }, material: 'ground' },
  ],
  objects: [],
  joints: [],
  regions: [],
  mounts: [],
  build: {
    spawn: pose(1, 0.7), envelope: { min: v(-0.5, 0.02), max: v(2.6, 1.8) },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight', 'cam', 'gear'], allowedJoints: ['revolute', 'prismatic', 'weld', 'spring', 'distance'],
    allowedControllers: ['constant', 'oscillator', 'neuron', 'threshold', 'sequence'],
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 12, maxJoints: 18, maxMass: 40, minMass: 4, maxMotors: 3, maxMotorTorque: 120, maxMotorSpeed: 15, maxPower: 40 },
  },
  simulation: { duration: 20, timestep: 1 / 60, settleTime: 1 },
  variations: {
    count: 3,
    params: [{ path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.1 } }],
  },
  metrics: {
    height: { label: 'Height gained', unit: 'm', expr: climb },
    advance: { label: 'Horizontal advance', unit: 'm', expr: advance },
    energy: { label: 'Actuator energy', unit: 'J', expr: m('energyUsed') },
    efficiency: { label: 'Climbing efficiency m·g·h / E', expr: div(mul(m('mass'), 9.81, max(climb, 0)), max(m('energyUsed'), 10)) },
    peakPower: { label: 'Peak power', unit: 'W', expr: m('peakPower') },
  },
  objectives: [
    { id: 'height', label: 'Height gained', unit: 'm', goal: 'maximize', weight: 3, expr: min(climb, 6), normalize: { worst: 0, best: 4 } },
    { id: 'advance', label: 'Distance travelled (stepping stone)', unit: 'm', goal: 'maximize', weight: 0.5, expr: min(advance, 4), normalize: { worst: 0, best: 4 } },
    { id: 'efficiency', label: 'Climbing efficiency', goal: 'maximize', weight: 1, expr: min(div(mul(m('mass'), 9.81, max(climb, 0)), max(m('energyUsed'), 10)), 1), normalize: { worst: 0, best: 0.6 } },
  ],
  success: and(ge(climb, 2.5)),
  penalties: [],
  disqualify: [
    { id: 'out-of-bounds', label: 'Left the world', when: machineOutside(-3.5, -1.5, 25.5, 11.5) },
    { id: 'launched', label: 'Launched into the air', when: gt(m('minY'), 9) },
  ],
  difficultyLevels: [
    { id: 'twenty-watts', label: '20 W budget', patch: { build: { limits: { maxPower: 20 } } } },
    { id: 'steep', label: 'Heavier class (≥ 15 kg)', patch: { build: { limits: { minMass: 15 } } } },
  ],
  reference: {
    baselineFitness: 0.044,
    targetFitness: 0.06,
    notes:
      'challenge-lab 10x24: 0.044 -> 0.060; climbing the slope is slow to evolve (height gained 0). The motorised cart probe scores 0.65 here, which is the intended class of solution.',
  },
});
