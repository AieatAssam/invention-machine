import {
  abs, add, box, clamp, define, div, gt, iff, jp, js, lt, machineOutside, mats, meanOver, min, mul, passiveBuild, pose, rig, shaft, sub, v,
} from './kit';

const ratio = div(jp('output'), jp('input'));
/** 1 at ratio −1, 0 at ratio 0 or ≤ −2 / ≥ 0 — zero output earns nothing. */
const rawCloseness = clamp(sub(1, abs(add(ratio, 1))), 0, 1);
/** Scaled by how far both shafts really turned (full credit from 4 rad): a jammed pair cannot fake the ratio. */
const closeness = mul(rawCloseness, clamp(div(min(abs(jp('output')), abs(jp('input'))), 4), 0, 1));
/** Mean |ω_out + ω_in| relative to the input speed (0 = perfectly mirrored at every instant). */
const slipError = iff(lt(abs(jp('output')), 3), 1, div(meanOver(abs(add(js('output'), js('input')))), meanOver(abs(js('input'))), 1));

const input = shaft({ id: 'input', x: 0, y: 1, radius: 0.12, mass: 3, pin: 0.1, drive: { speed: 2, maxTorque: 60 }, label: 'Input' });
const output = shaft({ id: 'output', x: 0.7, y: 1, radius: 0.12, mass: 3, pin: 0.1, load: { viscous: 1.5, coulomb: 2 }, label: 'Output' });

/**
 * Reverse rotational direction at 1:1. Gears are not available, so the
 * invention has to find a physical reverser: two equal friction wheels, a
 * crossed (anti-parallel) linkage, or a contact mechanism.
 */
export const transReverser = define({
  id: 'trans-reverser',
  title: 'Direction Reverser',
  summary: 'Make a loaded output shaft turn at the same speed as the input shaft but in the opposite direction.',
  description:
    'Two parallel shafts 0.7 m apart. The left input turns counter-clockwise at 2 rad/s (at most 60 N·m); the right ' +
    'output carries a friction and viscous load. Build a passive mechanism (no motors, no idealised gears) that turns ' +
    'the output clockwise at the same speed — friction wheels, a crossed four-bar or anything physical. Mounts: weld ' +
    'onto either hub, pin onto either crank pin, or pivot on the two frame mounts between the shafts. Scored on how ' +
    'close the overall ratio (output angle ÷ input angle) is to −1 (a stationary output scores nothing), and on how ' +
    'closely the output mirrors the input at every instant. Solved when the ratio is within 5% of −1 and the ' +
    'instantaneous mismatch is below 15% of the input speed.',
  category: 'transmission',
  tags: ['reverser', 'friction-wheels', 'crossed-linkage', 'rotary'],
  difficulty: 3,
  visual: {
    description: 'Two steel shafts on a cast frame; arrows show the input turning one way and the required output the other.',
    camera: { center: v(0.35, 1), width: 3.5 },
    accent: '#7a5ad8',
  },
  world: { bounds: { min: v(-3, -1), max: v(4, 4) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel'),
  terrain: [{ id: 'floor', shape: box(7, 0.4), pose: pose(0.5, -0.2), material: 'ground' }],
  ...rig(input, output, {
    mounts: [
      { id: 'frame-top', label: 'Frame pivot (top)', on: 'ground', position: v(0.35, 1.5), allowedJoints: ['revolute'], capacity: 2 },
      { id: 'frame-bottom', label: 'Frame pivot (bottom)', on: 'ground', position: v(0.35, 0.5), allowedJoints: ['revolute'], capacity: 2 },
    ],
  }),
  regions: [],
  build: passiveBuild({ spawn: pose(0.35, 1), envelope: { min: v(-0.6, 0.25), max: v(1.3, 1.8) }, maxParts: 8, maxMass: 25 }),
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 3,
    params: [
      { path: 'joints[output].load.viscous', distribution: { type: 'uniform', min: 0.8, max: 3 } },
      { path: 'joints[input].drive.speed', distribution: { type: 'uniform', min: 1.6, max: 2.6 } },
    ],
  },
  metrics: {
    ratio: { label: 'Overall ratio (output/input)', expr: ratio },
    outputTurns: { label: 'Output rotation', unit: 'rad', expr: jp('output') },
    mismatch: { label: 'Instantaneous mismatch', expr: slipError },
  },
  objectives: [
    { id: 'ratio', label: 'Closeness of ratio to −1', goal: 'maximize', weight: 3, expr: closeness, normalize: { worst: 0, best: 1 } },
    { id: 'mirror', label: 'Instantaneous mismatch', goal: 'minimize', weight: 1, expr: slipError, normalize: { worst: 1, best: 0.05 } },
  ],
  success: { op: 'and', args: [gt(closeness, 0.95), lt(slipError, 0.15)] },
  penalties: [],
  disqualify: [{ id: 'out-of-rig', label: 'Mechanism left the rig', when: machineOutside(-2.5, -0.5, 3.5, 3.5) }],
  difficultyLevels: [
    { id: 'heavy-load', label: 'Heavy output load', patch: { joints: [...input.joints, { ...output.joints[0], load: { viscous: 6, coulomb: 8 } }] } },
  ],
  reference: {
    baselineFitness: 0.03,
    targetFitness: 0.039,
    notes:
      'challenge-lab 10x24 (final scoring): 0.030 -> 0.039. Closeness to ratio -1 is scaled by how far both shafts turned (prevents a jammed pair faking the ratio), so the early gradient is weak: needs a crossed linkage or friction-wheel pair between the two hubs. No success.',
  },
});
