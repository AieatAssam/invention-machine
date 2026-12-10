import {
  abs, and, box, clamp, define, div, gt, iff, jp, js, lt, machineOutside, mats, meanOver, mul, passiveBuild, pose, rig, shaft, std, sub, v,
} from './kit';

const TARGET = 0.25;
const ratio = abs(div(jp('output'), jp('input')));
const outRad = abs(jp('output'));
/** 1 at exactly 1:4, falling linearly to 0 at ±100% error; 0 while the output has barely moved. */
const accuracy = iff(lt(outRad, 2), 0, clamp(sub(1, mul(abs(sub(ratio, TARGET)), 1 / TARGET)), 0, 1));
const unsteady = iff(lt(outRad, 2), 1, div(std(js('output')), meanOver(abs(js('output'))), 1));

const input = shaft({ id: 'input', x: 0, y: 1, radius: 0.08, mass: 2, pin: 0.06, drive: { speed: 4, maxTorque: 60 }, label: 'Input' });
const output = shaft({ id: 'output', x: 0.5, y: 1, radius: 0.12, mass: 3, pin: 0.1, load: { viscous: 2, coulomb: 2.5 }, label: 'Output' });

/** Precise 4:1 reduction: the score is the ratio accuracy, not "slower is better". */
export const transReduction = define({
  id: 'trans-reduction',
  title: 'Precise 4:1 Reduction',
  summary: 'Drive a loaded output shaft at exactly one quarter of the input speed.',
  description:
    'The input shaft spins at 4 rad/s (at most 60 N·m). The output shaft, 0.5 m away, carries a friction and viscous ' +
    'load. Build a passive reduction (no motors, no idealised gears) so that the output turns at exactly 1/4 of the ' +
    'input speed, in either direction, without slipping. Hint: two friction wheels whose radii add up to the shaft ' +
    'spacing. Scored on ratio accuracy (1 at exactly 0.25, 0 at 100% error; nothing until the output has turned 2 rad) ' +
    'and on output speed steadiness. Solved when the ratio is within ±0.01 of 0.25 and the speed varies by less than 15%.',
  category: 'transmission',
  tags: ['reduction', 'speed-ratio', 'precision', 'friction-wheels'],
  difficulty: 4,
  visual: { description: 'A small fast input shaft and a larger slow output shaft side by side on a machined base.', camera: { center: v(0.25, 1), width: 3 }, accent: '#5ad89a' },
  world: { bounds: { min: v(-3, -1), max: v(4, 4) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel'),
  terrain: [{ id: 'floor', shape: box(7, 0.4), pose: pose(0.5, -0.2), material: 'ground' }],
  ...rig(input, output, {
    mounts: [
      { id: 'idler-top', label: 'Idler pivot (top)', on: 'ground', position: v(0.25, 1.4), allowedJoints: ['revolute'], capacity: 2 },
      { id: 'idler-bottom', label: 'Idler pivot (bottom)', on: 'ground', position: v(0.25, 0.6), allowedJoints: ['revolute'], capacity: 2 },
    ],
  }),
  regions: [],
  build: passiveBuild({ spawn: pose(0.25, 1), envelope: { min: v(-0.6, 0.3), max: v(1.1, 1.7) }, maxParts: 8, maxMass: 30 }),
  simulation: { duration: 12, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 4,
    params: [
      { path: 'joints[output].load.viscous', distribution: { type: 'uniform', min: 1, max: 4 } },
      { path: 'joints[input].drive.speed', distribution: { type: 'uniform', min: 3, max: 5 } },
    ],
  },
  metrics: {
    ratio: { label: 'Ratio |θout/θin|', expr: ratio },
    error: { label: 'Ratio error', expr: sub(ratio, TARGET) },
    unsteady: { label: 'Output speed variation (std/mean)', expr: unsteady },
  },
  objectives: [
    { id: 'accuracy', label: 'Ratio accuracy (1 = exactly 1:4)', goal: 'maximize', weight: 3, expr: accuracy, normalize: { worst: 0, best: 1 } },
    { id: 'steady', label: 'Output speed variation', goal: 'minimize', weight: 1, expr: unsteady, normalize: { worst: 1, best: 0.05 } },
  ],
  success: and(gt(accuracy, 0.96), lt(unsteady, 0.15)),
  penalties: [],
  disqualify: [{ id: 'out-of-rig', label: 'Mechanism left the rig', when: machineOutside(-2.5, -0.5, 3.5, 3.5) }],
  difficultyLevels: [
    { id: 'gritty', label: 'Gritty bearings (heavy output load)', patch: { joints: [...input.joints, { ...output.joints[0], load: { viscous: 6, coulomb: 8 } }] } },
    { id: 'slippery', label: 'Slippery parts (friction capped by low-mass budget)', patch: { build: { limits: { maxMass: 8 } } } },
  ],
  reference: {
    baselineFitness: 0.154,
    targetFitness: 0.995,
    notes:
      'challenge-lab 20 gens x 32 (2026-12-10, after the connectivity fix): seed 1 0.138 -> 0.539 (ratio 0.18, accuracy ' +
      '0.72, unsteady), seed 2 0.000 -> 0.218, no success. A hand-built 1:4 friction-wheel pair (0.1 / 0.4 m, 1 cm ' +
      'interference), one wheel welded to each hub and nothing else, scores 0.994 and succeeds on every variation ' +
      '(references.test.ts). Such a pair is now a valid one-assembly machine (it used to count as disconnected and repair ' +
      'welded the wheels together), but random generation rarely builds one on both hubs and evolution did not find it.',
  },
});
