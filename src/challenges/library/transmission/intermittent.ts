import {
  abs, and, box, define, eventCount, fractionWhere, gt, jp, js, lt, machineOutside, mats, min, mul, passiveBuild, pose, rig, shaft, v, div,
} from './kit';

const advance = abs(jp('index'));
const still = fractionWhere(lt(abs(js('index')), 0.15));
/** Dwell only counts once the index wheel has really advanced. */
const dwell = mul(still, min(1, div(advance, 6)));
const indexEvents = eventCount(gt(abs(js('index')), 0.8));

const input = shaft({ id: 'input', x: 0, y: 1, radius: 0.1, mass: 3, pin: 0.08, drive: { speed: 3, maxTorque: 60 }, label: 'Input' });
/** Four-spoke star wheel (spokes collide with the machine). */
const spoke = (a: number) => ({ type: 'box' as const, width: 0.32, height: 0.05, offset: { x: +(0.2 * Math.cos(a)).toFixed(4), y: +(0.2 * Math.sin(a)).toFixed(4), angle: a } });
const index = shaft({
  id: 'index', x: 0.62, y: 1, radius: 0.06, mass: 2, load: { viscous: 2, coulomb: 3 }, label: 'Index wheel', collides: true,
  extraShapes: [spoke(Math.PI / 4), spoke((3 * Math.PI) / 4), spoke((5 * Math.PI) / 4), spoke((7 * Math.PI) / 4)],
});

/**
 * Intermittent motion (Geneva / indexing drive). The output star wheel must
 * dwell, then advance, then dwell — not creep continuously and not stay
 * still. Dwell time counts only once the wheel has advanced a real distance.
 */
export const transIntermittent = define({
  id: 'trans-intermittent',
  title: 'Indexing Drive',
  summary: 'Turn continuous input rotation into a star wheel that advances in distinct steps with pauses between them.',
  description:
    'The input shaft turns continuously at 3 rad/s. Beside it, a four-spoke star wheel (the index) sits on a ' +
    'braked axle. Build a passive mechanism (no motors) that advances the index in separate steps — a pin that ' +
    'engages one spoke per turn (Geneva drive), a pawl, a cam... — so that it spends most of the time stationary ' +
    'yet keeps making progress. The index body collides with your parts. Scored on the net advance of the index ' +
    '(either direction), the fraction of time it stands still (counted only in proportion to real advance, up to ' +
    '6 rad), and the number of separate advance events. Solved with at least 8 rad of advance, 6 separate steps and ' +
    'the wheel at rest at least half of the time.',
  category: 'transmission',
  tags: ['intermittent', 'geneva', 'indexing', 'ratchet'],
  difficulty: 2,
  visual: { description: 'A drive disc with a pin beside a four-armed steel star wheel on a braked axle.', camera: { center: v(0.3, 1), width: 3 }, accent: '#a05ad8' },
  world: { bounds: { min: v(-3, -1), max: v(4, 4) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel'),
  terrain: [{ id: 'floor', shape: box(7, 0.4), pose: pose(0.5, -0.2), material: 'ground' }],
  ...rig(input, index, {
    mounts: [
      { id: 'pawl-pivot', label: 'Pawl pivot', on: 'ground', position: v(0.3, 1.45), allowedJoints: ['revolute'], capacity: 2 },
    ],
  }),
  regions: [],
  build: passiveBuild({ spawn: pose(0.1, 1), envelope: { min: v(-0.6, 0.35), max: v(0.45, 1.7) }, maxParts: 8, maxMass: 20 }),
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 3,
    params: [
      { path: 'joints[index].load.coulomb', distribution: { type: 'uniform', min: 1.5, max: 5 } },
      { path: 'joints[input].drive.speed', distribution: { type: 'uniform', min: 2.5, max: 3.5 } },
    ],
  },
  metrics: {
    advance: { label: 'Net index advance', unit: 'rad', expr: advance },
    still: { label: 'Fraction of time stationary', expr: still },
    steps: { label: 'Separate advance events', expr: indexEvents },
  },
  objectives: [
    { id: 'advance', label: 'Net advance', unit: 'rad', goal: 'maximize', weight: 2, expr: min(advance, 15), normalize: { worst: 0, best: 10 } },
    { id: 'dwell', label: 'Dwell fraction (× progress)', goal: 'maximize', weight: 1, expr: dwell, normalize: { worst: 0, best: 0.6 } },
    { id: 'steps', label: 'Separate steps', goal: 'maximize', weight: 1, expr: min(indexEvents, 8), normalize: { worst: 0, best: 7 } },
  ],
  success: and(gt(advance, 8), { op: 'ge', args: [indexEvents, 6] }, gt(still, 0.5)),
  penalties: [],
  disqualify: [{ id: 'out-of-rig', label: 'Mechanism left the rig', when: machineOutside(-2.5, -0.5, 3.5, 3.5) }],
  difficultyLevels: [
    { id: 'heavy-index', label: 'Heavy indexing load', patch: { joints: [...input.joints, { ...index.joints[0], load: { viscous: 6, coulomb: 10 } }] } },
  ],
  reference: {
    baselineFitness: 0.41,
    targetFitness: 0.95,
    notes:
      'challenge-lab 10x24: 0.41 -> 0.95; first successes appear by generation 10 (8% of the population) after tightening the success test (advance > 8 spokes, >= 6 steps, dwell > 0.5). Difficulty 2: a pin on the input hub engaging the star-wheel spokes.',
  },
});
