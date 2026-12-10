import {
  abs, box, define, div, gt, iff, jp, js, lt, machineOutside, mats, meanOver, min, passiveBuild, pose, rig, shaft, std, v, and,
} from './kit';

const ratio = abs(div(jp('output'), jp('input')));
/** Ratio only counts once the input has really turned (a jammed input makes the quotient meaningless). */
const ratioScored = iff(lt(abs(jp('input')), 2), 0, min(ratio, 6));
const outRad = abs(jp('output'));
/** Coefficient of variation of the output speed (0 = perfectly steady). */
const unsteady = iff(lt(outRad, 5), 1, div(std(js('output')), meanOver(abs(js('output'))), 1));

const input = shaft({ id: 'input', x: 0, y: 1, radius: 0.12, mass: 4, pin: 0.1, drive: { speed: 0.8, maxTorque: 250 }, label: 'Input' });
const output = shaft({ id: 'output', x: 0.68, y: 1, radius: 0.06, mass: 0.6, pin: 0.05, load: { viscous: 0.15, coulomb: 0.3 }, label: 'Output' });

/** Gear up: the output must turn at least 3× faster than a slow, strong input. */
export const transSpeedUp = define({
  id: 'trans-speed-up',
  title: 'Gear Up',
  summary: 'Make a light output shaft spin at least three times faster than a slow, strong input shaft.',
  description:
    'The input shaft turns slowly (0.8 rad/s) but with plenty of torque (250 N·m). The output shaft, 0.68 m away, ' +
    'carries a light friction and viscous load. Build a passive step-up transmission (no motors, no idealised gears): ' +
    'a large friction wheel driving a small one, a lever-and-ratchet, a linkage with a fast rocker... Direction does ' +
    'not matter. Scored on the overall speed ratio |output angle ÷ input angle| (normalised up to 4×) and on how ' +
    'steady the output speed is. Solved at a ratio of at least 3 with an output speed variation below 50%.',
  category: 'transmission',
  tags: ['step-up', 'speed-ratio', 'friction-wheels', 'rotary'],
  difficulty: 3,
  visual: { description: 'A large slow input shaft on the left and a tiny fast output spindle on the right.', camera: { center: v(0.34, 1), width: 3.5 }, accent: '#d85a5a' },
  world: { bounds: { min: v(-3, -1), max: v(4, 4) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel'),
  terrain: [{ id: 'floor', shape: box(7, 0.4), pose: pose(0.5, -0.2), material: 'ground' }],
  ...rig(input, output, {
    mounts: [
      { id: 'frame-top', label: 'Frame pivot (top)', on: 'ground', position: v(0.34, 1.55), allowedJoints: ['revolute'], capacity: 2 },
      { id: 'frame-bottom', label: 'Frame pivot (bottom)', on: 'ground', position: v(0.34, 0.45), allowedJoints: ['revolute'], capacity: 2 },
    ],
  }),
  regions: [],
  build: passiveBuild({ spawn: pose(0.34, 1), envelope: { min: v(-0.7, 0.25), max: v(1.3, 1.8) }, maxParts: 8, maxMass: 30 }),
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 3,
    params: [
      { path: 'joints[output].load.viscous', distribution: { type: 'uniform', min: 0.05, max: 0.4 } },
      { path: 'joints[input].drive.speed', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
    ],
  },
  metrics: {
    ratio: { label: 'Speed ratio |θout/θin|', expr: ratio },
    outputRad: { label: 'Output rotation', unit: 'rad', expr: jp('output') },
    unsteady: { label: 'Output speed variation (std/mean)', expr: unsteady },
  },
  objectives: [
    { id: 'ratio', label: 'Speed ratio', goal: 'maximize', weight: 3, expr: ratioScored, normalize: { worst: 0, best: 4 } },
    { id: 'steady', label: 'Output speed variation', goal: 'minimize', weight: 1, expr: unsteady, normalize: { worst: 1, best: 0.1 } },
  ],
  success: and(gt(ratioScored, 3), lt(unsteady, 0.5)),
  penalties: [],
  disqualify: [{ id: 'out-of-rig', label: 'Mechanism left the rig', when: machineOutside(-2.5, -0.5, 3.5, 3.5) }],
  difficultyLevels: [
    { id: 'five-to-one', label: 'Heavier output load', patch: { joints: [...input.joints, { ...output.joints[0], load: { viscous: 1, coulomb: 1.5 } }] } },
  ],
  reference: {
    baselineFitness: 0.035,
    targetFitness: 0.83,
    notes:
      'challenge-lab 20 gens x 32 (2026-12-10, after the connectivity fix): seed 1 0.035 -> 0.261, seed 2 0.226 -> 0.455 ' +
      '(linkages, ratio 1.4 / 2.4, unsteady), no success. A hand-built 3.25:1 friction-wheel pair (0.52 / 0.16 m, 1 cm ' +
      'interference), one wheel welded to each hub and nothing else, succeeds on every variation (references.test.ts). Such ' +
      'a pair is now a valid one-assembly machine (it used to count as disconnected and repair welded the wheels together); ' +
      'random generation produces one in ~0.7% of genomes (those score 0.03-0.97 by ratio), too rarely for 20 x 32.',
  },
});
