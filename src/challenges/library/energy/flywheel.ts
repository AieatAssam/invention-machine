import {
  abs, always, and, box, define, div, fractionWhere, gt, iff, jp, js, lt, m, machineOutside, mats, meanOver, min, or, pose, rig, shaft, std, time, v,
} from '../transmission/kit';

const w = js('shaft');
const meanW = meanOver(abs(w));
/** Coefficient of variation of shaft speed; a slow or stalled shaft counts as maximally unsteady. */
const cv = iff(lt(meanW, 1.5), 3, div(std(w), meanW, 3));
const stalled = fractionWhere(lt(abs(w), 0.5));
const SETTLE_IN = 4;

const shaftRig = shaft({ id: 'shaft', x: 0, y: 1.1, radius: 0.1, mass: 2, pin: 0.08, drive: { speed: 6, maxTorque: 25, onTime: 0.8, offTime: 1.4 }, load: { viscous: 0.4, coulomb: 1.5 }, label: 'Drive shaft', hubCapacity: 3 });

/**
 * Maintain rotation with intermittent power: the drive only pushes 0.8 s out of
 * every 2.2 s; between pulses a braked shaft would stall. Evolve a flywheel:
 * enough inertia to coast through the gaps, little enough to spin up in time.
 */
export const energyFlywheel = define({
  id: 'energy-flywheel',
  title: 'Flywheel Smoothing',
  summary: 'Keep a braked shaft turning steadily even though its drive is only switched on 36% of the time.',
  description:
    'A shaft is driven toward 6 rad/s with at most 25 N·m, but only in pulses: 0.8 s on, 1.4 s off. Its bearings ' +
    'brake it (1.5 N·m friction plus viscous drag), so on its own it stalls between pulses. Weld a flywheel onto the ' +
    'hub (up to 30 kg, passive, no motors): more inertia coasts through the gaps but takes longer to spin up. Scored ' +
    'on the speed variation std(ω)/mean(ω) (a mean below 1.5 rad/s counts as fully unsteady), the mean speed, and the ' +
    'fraction of time spent nearly stalled. Solved when the speed variation is below 12% and, after t = 4 s, the ' +
    'shaft never drops below 1.5 rad/s.',
  category: 'energy',
  tags: ['flywheel', 'inertia', 'intermittent-power', 'smoothing'],
  difficulty: 2,
  visual: { description: 'A bare drive shaft on a pedestal with a pulsing power indicator.', camera: { center: v(0, 1.1), width: 3.5 }, accent: '#d8805a' },
  world: { bounds: { min: v(-3, -1), max: v(3, 4) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel'),
  terrain: [{ id: 'floor', shape: box(6, 0.4), pose: pose(0, -0.2), material: 'ground' }],
  ...rig(shaftRig),
  regions: [],
  build: {
    spawn: pose(0, 1.1), envelope: { min: v(-0.9, 0.25), max: v(0.9, 1.95) },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'], allowedJoints: ['weld', 'revolute', 'spring', 'distance'],
    allowedControllers: [], allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 10, maxJoints: 14, maxMass: 30, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxSprings: 3 },
  },
  simulation: { duration: 16, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 3,
    params: [
      { path: 'joints[shaft].load.coulomb', distribution: { type: 'uniform', min: 1, max: 2.2 } },
      { path: 'joints[shaft].drive.offTime', distribution: { type: 'uniform', min: 1.1, max: 1.8 } },
    ],
  },
  metrics: {
    mean: { label: 'Mean shaft speed', unit: 'rad/s', expr: meanW },
    cv: { label: 'Speed variation std/mean', expr: cv },
    stalled: { label: 'Fraction of time nearly stalled', expr: stalled },
    turns: { label: 'Total rotation', unit: 'rad', expr: jp('shaft') },
    mass: { label: 'Flywheel mass', unit: 'kg', expr: m('mass') },
  },
  objectives: [
    { id: 'steady', label: 'Speed variation std/mean', goal: 'minimize', weight: 3, expr: min(cv, 3), normalize: { worst: 1.4, best: 0.05 } },
    { id: 'mean', label: 'Mean speed', unit: 'rad/s', goal: 'maximize', weight: 0.5, expr: min(meanW, 6), normalize: { worst: 0, best: 4 } },
    { id: 'stall', label: 'Time nearly stalled', goal: 'minimize', weight: 0.5, expr: stalled, normalize: { worst: 0.6, best: 0 } },
  ],
  success: and(lt(cv, 0.12), always(or(lt(time(), SETTLE_IN), gt(abs(w), 1.5)))),
  penalties: [],
  disqualify: [{ id: 'out-of-bounds', label: 'Parts left the test stand', when: machineOutside(-2.8, -0.5, 2.8, 3.8) }],
  difficultyLevels: [
    { id: 'sparse', label: 'Sparse pulses (0.6 s on, 2 s off)', patch: { joints: [{ ...shaftRig.joints[0], drive: { speed: 6, maxTorque: 25, onTime: 0.6, offTime: 2 } }] } },
    { id: 'light', label: 'Light flywheel (≤ 10 kg)', patch: { build: { limits: { maxMass: 10 } } } },
  ],
  reference: {
    baselineFitness: 0.434,
    targetFitness: 0.64,
    notes:
      'challenge-lab 10x24 (before reweighting): 0.62 -> 0.64; after reweighting (speed variation dominates) gen-0 best is 0.43. Difficulty 2: add rotating inertia to the hub.',
  },
});
