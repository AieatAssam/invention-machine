import {
  abs, always, and, box, define, div, fractionWhere, ge, gt, iff, integral, jp, js, lt, m, machineOutside, mats, meanOver, max, min, mul, num, or, pose, rig, shaft, sqrt, sub, time, v,
} from '../transmission/kit';

const w = js('shaft');
const meanW = meanOver(abs(w));
const SETTLE_IN = 8;
/**
 * Speed statistics over the running phase only (t ≥ 4 s): the spin-up from rest is not "unsteadiness".
 * (Before 2026-12-10 the CV used std over the whole run, so even a perfect flywheel scored CV ≈ 0.45 from
 * its own spin-up transient and success was unreachable.)
 */
const running = num(ge(time(), SETTLE_IN));
const window = max(integral(running), 0.1);
const runMean = div(integral(mul(abs(w), running)), window);
const runSq = div(integral(mul(w, w, running)), window);
const runStd = sqrt(sub(runSq, mul(runMean, runMean)));
/** Coefficient of variation of shaft speed while running; a slow or stalled shaft counts as maximally unsteady. */
const cv = iff(lt(runMean, 1.5), 3, div(runStd, runMean, 3));
const stalled = fractionWhere(lt(abs(w), 0.5));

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
    'on the speed variation std(ω)/mean(ω) measured once running (t ≥ 8 s of 20 s, so the spin-up from rest does not ' +
    'count; a running mean below 1.5 rad/s counts as fully unsteady), the mean speed, and the fraction of time spent ' +
    'nearly stalled. Solved when the running speed variation is below 18% and, after t = 8 s, the shaft never drops ' +
    'below 1.5 rad/s. (The drive is a servo that also brakes overshoot, so ≈ 15% is about the floor; a 20–30 kg disc ' +
    'of 0.4–0.6 m radius gets there, a light one stays near 70–90%.)',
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
  simulation: { duration: 20, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 3,
    params: [
      { path: 'joints[shaft].load.coulomb', distribution: { type: 'uniform', min: 1, max: 2.2 } },
      { path: 'joints[shaft].drive.offTime', distribution: { type: 'uniform', min: 1.1, max: 1.8 } },
    ],
  },
  metrics: {
    mean: { label: 'Mean shaft speed', unit: 'rad/s', expr: meanW },
    runMean: { label: 'Mean shaft speed after 4 s', unit: 'rad/s', expr: runMean },
    runTime: { label: 'Running window', unit: 's', expr: window },
    cv: { label: 'Speed variation std/mean (after 4 s)', expr: cv },
    stalled: { label: 'Fraction of time nearly stalled', expr: stalled },
    turns: { label: 'Total rotation', unit: 'rad', expr: jp('shaft') },
    mass: { label: 'Flywheel mass', unit: 'kg', expr: m('mass') },
  },
  objectives: [
    { id: 'steady', label: 'Speed variation std/mean', goal: 'minimize', weight: 3, expr: min(cv, 3), normalize: { worst: 1.4, best: 0.12 } },
    { id: 'mean', label: 'Mean speed', unit: 'rad/s', goal: 'maximize', weight: 0.5, expr: min(meanW, 6), normalize: { worst: 0, best: 4 } },
    { id: 'stall', label: 'Time nearly stalled', goal: 'minimize', weight: 0.5, expr: stalled, normalize: { worst: 0.6, best: 0 } },
  ],
  success: and(lt(cv, 0.18), always(or(lt(time(), SETTLE_IN), gt(abs(w), 1.5)))),
  penalties: [],
  disqualify: [{ id: 'out-of-bounds', label: 'Parts left the test stand', when: machineOutside(-2.8, -0.5, 2.8, 3.8) }],
  difficultyLevels: [
    { id: 'sparse', label: 'Sparse pulses (0.6 s on, 2 s off)', patch: { joints: [{ ...shaftRig.joints[0], drive: { speed: 6, maxTorque: 25, onTime: 0.6, offTime: 2 } }] } },
    { id: 'light', label: 'Light flywheel (≤ 10 kg)', patch: { build: { limits: { maxMass: 10 } } } },
  ],
  reference: {
    baselineFitness: 0.647,
    targetFitness: 0.98,
    notes:
      'challenge-lab GA 20x32 (seed 1): 0.647 -> 0.782 (29 kg of parts on the hub, running CV 0.48). Until 2026-12-10 the CV included the spin-up from rest, so even an ideal flywheel scored CV ~0.45 and success (< 0.12) was unreachable; it is now measured from t = 8 s of a 20 s run and the servo drive sets a floor near 0.15, hence success < 0.18. Reference (reference.test.ts): a 29 kg, 0.6 m disc welded to the hub, CV 0.145, fitness 0.98, solved in every variation. Seed 2: 0.671 -> 0.792; seed 1 after the welded-compound physics change: 0.660 -> 0.802 (robust 0.77).',
  },
});
