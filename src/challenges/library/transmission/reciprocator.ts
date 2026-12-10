import {
  box, define, eventCount, gt, jp, lt, machineOutside, mats, maxOver, min, minOver, neg, passiveBuild, pathLength, pose, rig, shaft, std, v,
} from './kit';

const x = jp('ram');
const pushes = eventCount(gt(x, 0.12));
const pulls = eventCount(lt(x, -0.12));
const cycles = min(pushes, pulls);
const input = shaft({ id: 'input', x: 0, y: 1, radius: 0.14, mass: 3, pin: 0.2, pinAngle: Math.PI / 2, drive: { speed: 3, maxTorque: 80 }, label: 'Input' });

/**
 * Continuous rotation → reciprocating motion. The ram must be driven out AND
 * pulled back on every turn (a connecting rod or a yoke, not just a cam that
 * kicks it): only full out-and-back cycles count, so a one-way pusher earns
 * partial credit only.
 */
export const transReciprocator = define({
  id: 'trans-reciprocator',
  title: 'Reciprocating Ram',
  summary: 'Turn a continuously rotating shaft into a ram that strokes back and forth once per revolution.',
  description:
    'The input shaft turns at 3 rad/s (≈ 0.48 rev/s, at most 80 N·m). A 6 kg ram sits in a horizontal guide to the ' +
    'right (travel ±0.3 m around its rest position) and resists motion with a viscous and friction load. Build a ' +
    'passive mechanism (no motors) that drives the ram out past +0.12 m and pulls it back past −0.12 m, over and over. ' +
    'A cam that only pushes gets partial credit; full cycles need positive return. Scored on full out-and-back cycles ' +
    '(the smaller of the out- and back-crossings), the out-strokes alone, the total distance the ram travels, and how far it ' +
    'reaches on BOTH sides of rest (pushing it to one end and leaving it there scores little). Solved with at least 6 full cycles and an amplitude (std) of 0.1 m.',
  category: 'transmission',
  tags: ['reciprocating', 'slider-crank', 'connecting-rod', 'rotary-to-linear'],
  difficulty: 2,
  visual: {
    description: 'A steel drive disc on the left; a blue ram slides in a horizontal guide on the right.',
    camera: { center: v(0.5, 1), width: 4.5 },
    accent: '#5aa0d8',
  },
  world: { bounds: { min: v(-3, -1), max: v(4, 4) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel'),
  terrain: [
    { id: 'floor', shape: box(7, 0.4), pose: pose(0.5, -0.2), material: 'ground' },
  ],
  ...rig(input, {
    objects: [{ id: 'ram', label: 'Ram (6 kg)', body: 'dynamic', material: 'steel', mass: 6, shapes: [box(0.4, 0.2)], pose: pose(0.75, 1), tags: ['output'] }],
    joints: [{ id: 'ram', kind: 'prismatic', a: 'ground', b: 'ram', anchorA: v(0.75, 1), anchorB: v(0, 0), axis: v(1, 0), limits: [-0.3, 0.3], load: { viscous: 40, coulomb: 15 } }],
    mounts: [{ id: 'ram-pin', label: 'Ram wrist pin', on: 'ram', position: v(-0.23, 0), allowedJoints: ['revolute', 'distance'], capacity: 2 }],
  }),
  regions: [],
  build: passiveBuild({ spawn: pose(0.2, 1), envelope: { min: v(-0.7, 0.2), max: v(0.62, 1.8) }, maxParts: 8, maxMass: 20 }),
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 3,
    params: [
      { path: 'joints[ram].load.viscous', distribution: { type: 'uniform', min: 25, max: 60 } },
      { path: 'joints[input].drive.speed', distribution: { type: 'uniform', min: 2.6, max: 3.4 } },
    ],
  },
  metrics: {
    cycles: { label: 'Full cycles', expr: cycles },
    pushes: { label: 'Out-strokes', expr: pushes },
    amplitude: { label: 'Ram position std', unit: 'm', expr: std(x) },
    travel: { label: 'Total ram travel', unit: 'm', expr: pathLength('object:ram') },
    turns: { label: 'Input turns', unit: 'rev', expr: { op: 'div', args: [jp('input'), 6.2832] } },
  },
  objectives: [
    { id: 'cycles', label: 'Full out-and-back cycles', goal: 'maximize', weight: 3, expr: min(cycles, 8), normalize: { worst: 0, best: 7 } },
    { id: 'pushes', label: 'Out-strokes', goal: 'maximize', weight: 0.5, expr: min(pushes, 8), normalize: { worst: 0, best: 7 } },
    { id: 'travel', label: 'Total ram travel', unit: 'm', goal: 'maximize', weight: 1, expr: min(pathLength('object:ram'), 8), normalize: { worst: 0, best: 6 } },
    { id: 'reach', label: 'Two-sided reach', unit: 'm', goal: 'maximize', weight: 1, expr: min(maxOver(x), neg(minOver(x))), normalize: { worst: 0, best: 0.16 } },
  ],
  success: { op: 'and', args: [{ op: 'ge', args: [cycles, 6] }, { op: 'ge', args: [std(x), 0.1] }] },
  penalties: [],
  disqualify: [{ id: 'out-of-rig', label: 'Mechanism left the rig', when: machineOutside(-2.5, -0.5, 3.5, 3.5) }],
  difficultyLevels: [
    { id: 'stiff', label: 'Stiff ram (heavy load, 2 rad/s input)', patch: { joints: [
      ...input.joints.map((j) => ({ ...j, drive: { speed: 2, maxTorque: 80 } })),
      { id: 'ram', kind: 'prismatic', a: 'ground', b: 'ram', anchorA: v(0.75, 1), anchorB: v(0, 0), axis: v(1, 0), limits: [-0.3, 0.3], load: { viscous: 120, coulomb: 60 } },
    ] } },
  ],
  reference: {
    baselineFitness: 0.028,
    targetFitness: 0.95,
    notes:
      'challenge-lab 10x24: 0.028 -> 0.13; 30 gens x 40: 0.285, no evolved success. A hand-built slider-crank (single rod, distance joint input-pin -> ram-pin) scores 0.83-0.95 and succeeds on all variations, so the brief is solvable; evolution struggles because random genomes never bridge two mount bodies at gen 0.',
  },
});
