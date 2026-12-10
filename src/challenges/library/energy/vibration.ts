import {
  and, box, circle, define, fractionWhere, iff, js, lt, machineOutside, mats, meanOver, min, pose, rms, touching, v, velX, gt, std, posX,
} from '../transmission/kit';

const shake = rms(velX('object:frame'));
const rotorMean = meanOver(js('rotor'));
/** Vibration only counts while the rotor really runs (jamming it is not a fix). */
const shakeScored = iff(lt(rotorMean, 7), 1, shake);

/**
 * Reduce mechanical vibration. An unbalanced rotor spins on a spring-mounted
 * frame near its resonance and shakes it violently. Balance the rotor, add a
 * tuned mass damper, or detune the frame — without stopping the rotor and
 * without leaning on the ground.
 */
export const energyVibration = define({
  id: 'energy-vibration',
  title: 'Vibration Killer',
  summary: 'Stop an unbalanced rotor from shaking its spring-mounted frame — without stopping the rotor.',
  description:
    'A 25 kg machine frame sits on a horizontal spring mount (3 kN/m). On it, a rotor with an off-centre lump is driven ' +
    'at about 9 rad/s — close to the frame\'s natural frequency — so the frame shakes hard. Attach passive parts (no ' +
    'motors) to the rotor hub or the frame lugs: a balancing mass opposite the lump, a tuned spring-mass absorber, ' +
    'or dampers (at most 6 kg in total, so simply dumping dead weight on the frame cannot detune it). You cannot reach the ground, and touching the floor is penalised. Scored on ' +
    'the RMS horizontal velocity of the frame (only while the rotor averages ≥ 7 rad/s — jamming it scores as fully ' +
    'shaking), and on the frame\'s position spread. Solved when the frame RMS velocity falls below 0.02 m/s with the ' +
    'rotor at speed.',
  category: 'energy',
  tags: ['vibration', 'balancing', 'tuned-mass-damper', 'rotor'],
  difficulty: 3,
  visual: { description: 'A green machine frame on a spring mount; a rotor with a red eccentric lump spins on it.', camera: { center: v(0, 0.9), width: 4 }, accent: '#5ad8a0' },
  world: { bounds: { min: v(-3, -1), max: v(3, 4) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel'),
  terrain: [{ id: 'floor', shape: box(6, 0.4), pose: pose(0, -0.2), material: 'ground' }],
  objects: [
    { id: 'frame', label: 'Frame (25 kg)', body: 'dynamic', material: 'steel', mass: 25, shapes: [box(1.0, 0.25)], pose: pose(0, 0.6) },
    { id: 'rotor', label: 'Unbalanced rotor', body: 'dynamic', material: 'steel', mass: 6, shapes: [circle(0.14), { type: 'circle', radius: 0.09, offset: v(0.14, 0) }], pose: pose(0, 1.0), collidesWithMachine: false },
  ],
  joints: [
    { id: 'mount', kind: 'prismatic', a: 'ground', b: 'frame', anchorA: v(0, 0.6), anchorB: v(0, 0), axis: v(1, 0), limits: [-0.35, 0.35], stiffness: 3000, damping: 15 },
    { id: 'rotor', kind: 'revolute', a: 'frame', b: 'rotor', anchorA: v(0, 0.4), anchorB: v(0, 0), drive: { speed: 9, maxTorque: 25 } },
  ],
  regions: [],
  mounts: [
    { id: 'rotor-hub', label: 'Rotor hub', on: 'rotor', position: v(0, 0), allowedJoints: ['weld'], capacity: 2 },
    { id: 'lug-left', label: 'Frame lug (left)', on: 'frame', position: v(-0.45, 0.125), allowedJoints: ['weld', 'revolute', 'spring', 'prismatic'], capacity: 2 },
    { id: 'lug-right', label: 'Frame lug (right)', on: 'frame', position: v(0.45, 0.125), allowedJoints: ['weld', 'revolute', 'spring', 'prismatic'], capacity: 2 },
  ],
  build: {
    spawn: pose(0, 1.1), envelope: { min: v(-0.9, 0.7), max: v(0.9, 1.6) },
    allowedParts: ['beam', 'plate', 'weight', 'wheel', 'polygon'], allowedJoints: ['weld', 'revolute', 'spring', 'prismatic', 'distance'],
    allowedControllers: [], allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 8, maxJoints: 12, maxMass: 6, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxSprings: 3, maxSpringStiffness: 10000 },
  },
  simulation: { duration: 12, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 3,
    params: [
      { path: 'joints[rotor].drive.speed', distribution: { type: 'uniform', min: 8.7, max: 9.4 } },
      { path: 'joints[mount].stiffness', distribution: { type: 'uniform', min: 2800, max: 3300 } },
    ],
  },
  metrics: {
    rmsV: { label: 'Frame RMS velocity', unit: 'm/s', expr: shake },
    spread: { label: 'Frame position std', unit: 'm', expr: std(posX('object:frame')) },
    rotor: { label: 'Mean rotor speed', unit: 'rad/s', expr: rotorMean },
    floor: { label: 'Fraction of time touching the floor', expr: fractionWhere(touching('machine', 'terrain')) },
  },
  objectives: [
    { id: 'shake', label: 'Frame RMS velocity', unit: 'm/s', goal: 'minimize', weight: 3, expr: min(shakeScored, 1), normalize: { worst: 0.45, best: 0.01 } },
    { id: 'spread', label: 'Frame position spread', unit: 'm', goal: 'minimize', weight: 1, expr: iff(lt(rotorMean, 7), 0.2, std(posX('object:frame'))), normalize: { worst: 0.05, best: 0.002 } },
  ],
  success: and(lt(shake, 0.02), gt(rotorMean, 7)),
  penalties: [{ id: 'floor', label: 'Leaning on the floor', expr: fractionWhere(touching('machine', 'terrain')), weight: 1 }],
  disqualify: [{ id: 'out-of-bounds', label: 'Parts thrown off', when: machineOutside(-2.8, -0.5, 2.8, 3.8) }],
  reference: {
    baselineFitness: 0.505,
    targetFitness: 0.94,
    notes:
      'challenge-lab 10x24: 0.505 -> 0.578 (frame RMS 0.20 -> 0.05 m/s in nominal). A hand-built balance mass welded opposite the lump (2.2 kg) scores 0.84-0.94. Loose-mass probes score <= 0.34 (maxMass 6 kg prevents detuning by dead weight).',
  },
});
