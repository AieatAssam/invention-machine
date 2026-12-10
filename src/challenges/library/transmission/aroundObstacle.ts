import {
  abs, and, box, clamp, define, div, fractionInRegion, gt, iff, jp, js, lt, machineOutside, mats, maxOver, meanOver, min, mul, passiveBuild, pose, rig, shaft, sub, v,
} from './kit';

const ratio = div(jp('output'), jp('input'));
/** |ratio| close to 1 (either direction); 0 when the output does not move. */
const rawTransfer = clamp(sub(1, abs(sub(abs(ratio), 1))), 0, 1);
/** Scaled by how far both shafts actually turned (a jammed input makes the ratio meaningless): full credit from 6 rad on. */
const turned = clamp(div(min(abs(jp('output')), abs(jp('input'))), 6), 0, 1);
const transfer = mul(rawTransfer, turned);
const mismatch = iff(lt(abs(jp('output')), 3), 1, div(meanOver(abs(sub(abs(js('output')), abs(js('input'))))), meanOver(abs(js('input'))), 1));

const input = shaft({ id: 'input', x: 0, y: 0.6, radius: 0.1, mass: 3, pin: 0.15, pinAngle: Math.PI / 2, drive: { speed: 1.5, maxTorque: 120 }, label: 'Input' });
const output = shaft({ id: 'output', x: 1.6, y: 0.6, radius: 0.1, mass: 5, pin: 0.15, pinAngle: Math.PI / 2, load: { viscous: 1, coulomb: 2 }, label: 'Output' });

/**
 * Transmit rotation around an obstacle: a wall stands between the input and
 * output shafts, so the drive must be routed over it (coupling rods on tall
 * cranks, a rocker on the high pivot, a frame that arches over the wall).
 */
export const transAroundObstacle = define({
  id: 'trans-around-obstacle',
  title: 'Over the Wall',
  summary: 'Transmit continuous rotation from one shaft to another with a solid wall standing between them.',
  description:
    'The input shaft (left, 1.5 rad/s, at most 120 N·m) and the loaded output shaft (right) are 1.6 m apart with a ' +
    '1.2 m high wall between them, so nothing can pass in a straight line. Build a passive linkage (no motors, no ' +
    'idealised gears) that routes the motion over the wall — for example two cranks joined by an arched coupling ' +
    'frame, or crank → rocker on the high pivot → crank. Parts may not start inside the wall. Scored on how close the ' +
    'overall speed ratio is to 1:1 (either direction; a stationary output scores nothing), on the instantaneous speed ' +
    'mismatch, and — as a stepping stone — on reaching the far side of the wall. Solved when the ratio is within 10% ' +
    'of 1:1 and the mean speed mismatch is below 25%.',
  category: 'transmission',
  tags: ['coupling-rod', 'routing', 'obstacle', 'linkage'],
  difficulty: 4,
  visual: { description: 'Two shafts on a floor separated by a concrete wall; a high pivot bracket sits above the wall.', camera: { center: v(0.8, 1.2), width: 4.5 }, accent: '#d85a9a' },
  world: { bounds: { min: v(-3, -1), max: v(5, 5) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel', 'concrete'),
  terrain: [
    { id: 'floor', shape: box(8, 0.4), pose: pose(0.8, -0.2), material: 'ground' },
    { id: 'wall', label: 'Wall', shape: box(0.2, 1.2), pose: pose(0.8, 0.6), material: 'concrete' },
  ],
  ...rig(input, output, {
    mounts: [
      { id: 'high-pivot', label: 'High pivot (above the wall)', on: 'ground', position: v(0.8, 1.9), allowedJoints: ['revolute'], capacity: 2 },
      { id: 'left-pivot', label: 'Left pivot', on: 'ground', position: v(0.3, 1.5), allowedJoints: ['revolute'], capacity: 2 },
      { id: 'right-pivot', label: 'Right pivot', on: 'ground', position: v(1.3, 1.5), allowedJoints: ['revolute'], capacity: 2 },
    ],
  }),
  regions: [
    { id: 'far-bay', label: 'Far side of the wall', role: 'info', shape: { type: 'box', width: 1.4, height: 2.4 }, pose: pose(1.6, 1.2) },
  ],
  build: passiveBuild({ spawn: pose(0.8, 1.2), envelope: { min: v(-0.6, 0.15), max: v(2.2, 2.5) }, maxParts: 12, maxJoints: 18, maxMass: 30 }),
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 3,
    params: [
      { path: 'joints[output].load.coulomb', distribution: { type: 'uniform', min: 1, max: 4 } },
      { path: 'joints[input].drive.speed', distribution: { type: 'uniform', min: 1.2, max: 1.9 } },
    ],
  },
  metrics: {
    ratio: { label: 'Overall ratio (output/input)', expr: ratio },
    mismatch: { label: 'Mean speed mismatch', expr: mismatch },
    farSide: { label: 'Fraction of parts beyond the wall', expr: fractionInRegion('machine', 'far-bay') },
  },
  objectives: [
    { id: 'transfer', label: 'Ratio closeness to 1:1', goal: 'maximize', weight: 3, expr: transfer, normalize: { worst: 0, best: 1 } },
    { id: 'mismatch', label: 'Instantaneous speed mismatch', goal: 'minimize', weight: 1, expr: mismatch, normalize: { worst: 1, best: 0.05 } },
    { id: 'reach', label: 'Reaching beyond the wall', goal: 'maximize', weight: 0.4, expr: min(maxOver(fractionInRegion('machine', 'far-bay')), 0.5), normalize: { worst: 0, best: 0.4 } },
  ],
  success: and(gt(transfer, 0.9), lt(mismatch, 0.25)),
  penalties: [],
  disqualify: [{ id: 'out-of-rig', label: 'Mechanism left the rig', when: machineOutside(-2.5, -0.5, 4.5, 4.5) }],
  difficultyLevels: [
    { id: 'tall-wall', label: 'Taller wall (1.6 m)', patch: { terrain: [
      { id: 'floor', shape: box(8, 0.4), pose: pose(0.8, -0.2), material: 'ground' },
      { id: 'wall', label: 'Wall', shape: box(0.2, 1.6), pose: pose(0.8, 0.8), material: 'concrete' },
    ] } },
  ],
  reference: {
    baselineFitness: 0.158,
    targetFitness: 1.0,
    notes:
      'challenge-lab 20 gens x 32 (seed 1, 2026-12-10): 0.158 -> 0.256, no success (champion reaches over the wall but the ratio is off). Reference (references.test.ts): two rigid arched side-rod frames over the wall, one on the challenge crank pins and one on cranks welded to the hubs 90 degrees out of phase (quartered, as on a locomotive), top bars 0.3 m above the wall because each frame translates on a 0.15 m circle: ratio 1.000, mismatch 0.01, fitness 1.0 on every variation. A single coupling frame locks at its dead centres.',
  },
});
