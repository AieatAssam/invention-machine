import {
  and, box, define, fractionInRegion, gt, iff, lt, m, machineOutside, mats, max, maxOver, min, pose, sequence, time, v, valueAt,
} from '../transmission/kit';

/** Highest point reached during the deployment window (t ≤ 9 s). */
const deployed = maxOver(iff(lt(time(), 9), m('maxY'), 0));
const stowed = fractionInRegion('machine', 'stowage');
const reachedTop = gt(m('maxY'), 2.4);
const packedAway = and(lt(m('maxY'), 0.95), gt(stowed, 0.99));

/**
 * Folding structure: a mast that starts packed in a 1.6 × 0.9 m box, must rise
 * to touch 2.5 m in the first 9 s, and must fold back inside the box by the
 * end — intact (broken joints and parts left outside both lose points).
 */
export const civilFoldingMast = define({
  id: 'civil-folding-mast',
  title: 'Folding Mast',
  summary: 'Unfold a packed mast to reach 2.5 m, then fold it back into its stowage box before the end.',
  description:
    'The machine is built inside a 1.6 m wide, 0.9 m tall stowage box on two base anchors; motors (up to 3) and springs ' +
    'are allowed. In the first 9 s it must extend upward until its top reaches 2.5 m (a telescope, scissor, or ' +
    'hinged mast); then it must retract so that, at the end of the 18 s run, every part is back inside the stowage box ' +
    'and nothing stands above 0.95 m. Scored on the peak height during the deployment window, on how completely it is ' +
    'packed at the end (only counted when the deployment reached at least 1.5 m, so never deploying cannot win), and ' +
    'on not breaking joints. Solved when it first reaches 2.4 m and afterwards packs away completely.',
  category: 'civil',
  tags: ['folding', 'deployable', 'mast', 'temporal'],
  difficulty: 3,
  visual: { description: 'A low steel stowage box on a concrete pad; a dashed marker shows the 2.5 m reach height above it.', camera: { center: v(0, 1.3), width: 5 }, accent: '#d8d05a' },
  world: { bounds: { min: v(-4, -1), max: v(4, 5) }, gravity: v(0, -9.81) },
  materials: mats('ground'),
  terrain: [{ id: 'floor', shape: box(8, 0.5), pose: pose(0, -0.25), material: 'ground' }],
  objects: [],
  joints: [],
  regions: [
    { id: 'stowage', label: 'Stowage box', role: 'start', shape: { type: 'box', width: 1.6, height: 0.95 }, pose: pose(0, 0.475) },
    { id: 'reach', label: 'Reach height', role: 'target', shape: { type: 'box', width: 1.6, height: 0.2 }, pose: pose(0, 2.5) },
  ],
  mounts: [
    { id: 'base-left', label: 'Left base anchor', on: 'ground', position: v(-0.35, 0.06), allowedJoints: ['revolute', 'weld', 'prismatic', 'spring'], capacity: 3 },
    { id: 'base-right', label: 'Right base anchor', on: 'ground', position: v(0.35, 0.06), allowedJoints: ['revolute', 'weld', 'prismatic', 'spring'], capacity: 3 },
  ],
  build: {
    spawn: pose(0, 0.45), envelope: { min: v(-0.8, 0.03), max: v(0.8, 0.9) },
    allowedParts: ['beam', 'plate', 'polygon', 'weight'], allowedJoints: ['revolute', 'prismatic', 'weld', 'spring', 'distance'],
    allowedControllers: ['constant', 'oscillator', 'sequence'],
    allowMotors: true, allowSensors: false, allowGears: false,
    limits: { maxParts: 12, maxJoints: 18, maxMass: 40, maxMotors: 3, maxMotorTorque: 600, maxMotorSpeed: 3, maxPower: 600, energyBudget: 5000, maxSprings: 4 },
  },
  simulation: { duration: 18, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 3,
    params: [{ path: 'world.gravity.y', distribution: { type: 'uniform', min: -10.5, max: -9.2 } }],
  },
  metrics: {
    peak: { label: 'Peak height while deploying', unit: 'm', expr: deployed },
    finalTop: { label: 'Final top height', unit: 'm', expr: m('maxY') },
    stowed: { label: 'Fraction of parts in the box at the end', expr: stowed },
    at9: { label: 'Height at t = 9 s', unit: 'm', expr: valueAt(9, m('maxY')) },
    broken: { label: 'Broken joints', expr: m('brokenJoints') },
  },
  objectives: [
    { id: 'deploy', label: 'Peak height while deploying', unit: 'm', goal: 'maximize', weight: 2, expr: min(deployed, 2.6), normalize: { worst: 0.2, best: 2.5 } },
    { id: 'pack', label: 'Packed away at the end', goal: 'maximize', weight: 1.5, expr: iff(gt(deployed, 1.5), stowed, 0), normalize: { worst: 0, best: 1 } },
    { id: 'low', label: 'Final top height', unit: 'm', goal: 'minimize', weight: 1, expr: iff(gt(deployed, 1.5), max(m('maxY'), 0.5), 3), normalize: { worst: 2.5, best: 0.95 } },
  ],
  success: and(sequence(reachedTop, packedAway), packedAway),
  penalties: [{ id: 'broken', label: 'Broken joints', expr: { op: 'mul', args: [m('brokenJoints'), 0.25] }, weight: 1 }],
  disqualify: [{ id: 'out-of-bounds', label: 'Machine left the site', when: machineOutside(-3.8, -0.5, 3.8, 4.8) }],
  difficultyLevels: [
    { id: 'tall', label: 'Reach 3 m', patch: { regions: [
      { id: 'stowage', label: 'Stowage box', role: 'start', shape: { type: 'box', width: 1.6, height: 0.95 }, pose: pose(0, 0.475) },
      { id: 'reach', label: 'Reach height', role: 'target', shape: { type: 'box', width: 1.6, height: 0.2 }, pose: pose(0, 3) },
    ] } },
  ],
  reference: {
    baselineFitness: 0.034,
    targetFitness: 0.075,
    notes:
      'challenge-lab 10x24: 0.034 -> 0.075 (peak deployed height 0.59 m of 2.5 m). Hand-built reference (references.test.ts): telescoping mast, a 0.82 m outer tube on a crossbar welded to both base anchors, and a 0.8 m inner tube on a motor-driven prismatic slide (velocity signal 0.3 of 3 m/s for 1.9 s, hold 1.5 s, reverse at -0.5 for 3 s, 1.7 m stroke). Peak 2.58 m, packed at the end on all 3 gravity variations (fitness 1.0).',
  },
});
