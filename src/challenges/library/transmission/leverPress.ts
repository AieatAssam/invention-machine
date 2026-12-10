import {
  box, define, div, gt, heldFor, jp, machineOutside, mats, maxOver, min, passiveBuild, pose, timeWhere, v, mul,
} from './kit';

const lift = jp('press');
const K = 20000;
const blockMass = 90;

/**
 * Amplify force. A weak plunger (150 N) must raise a 90 kg block (≈ 880 N):
 * only a lever / linkage with a mechanical advantage above ~6 can do it. The
 * machine itself is limited to 6 kg so it cannot simply act as a counterweight.
 */
export const transLeverPress = define({
  id: 'trans-lever-press',
  title: 'Lever Press',
  summary: 'Use a weak 150 N plunger to lift a 90 kg block — build mechanical advantage.',
  description:
    'A challenge-driven plunger on the left descends at 5 cm/s but can push with at most 150 N. On the right, a 90 kg ' +
    'press block rides on a very stiff spring (20 kN/m) in a vertical guide: every centimetre of lift needs 200 N. ' +
    'Build a passive lever or linkage (no motors, at most 6 kg, so it cannot act as a counterweight) that turns the ' +
    "plunger's long weak stroke into a short strong push. Three fulcrum mounts are offered at different positions — " +
    'only the right choice gives enough leverage. Lift is measured from the block\'s spring-balanced rest position. ' +
    'Scored on the final lift, the peak lift and how long the block is held above 2 cm. Solved when it is held at least ' +
    '3 cm up for 2 s (≈ 600 N extra, a mechanical advantage of about 4). The "mechanical advantage" metric reports the ' +
    'extra spring force divided by the 150 N plunger limit.',
  category: 'transmission',
  tags: ['lever', 'mechanical-advantage', 'force-amplification', 'linkage'],
  difficulty: 3,
  visual: {
    description: 'A small blue plunger above the left end of a gap; a massive iron block in a guide on the right; three fulcrum brackets in between.',
    camera: { center: v(0.3, 0.8), width: 3.5 },
    accent: '#3a8fd8',
  },
  world: { bounds: { min: v(-3, -1), max: v(4, 4) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel'),
  terrain: [{ id: 'floor', shape: box(7, 0.4), pose: pose(0.5, -0.2), material: 'ground' }],
  objects: [
    { id: 'plunger', label: 'Plunger (150 N)', body: 'dynamic', material: 'steel', mass: 2, shapes: [box(0.16, 0.16)], pose: pose(-0.3, 0.75) },
    { id: 'block', label: 'Block (90 kg)', body: 'dynamic', material: 'steel', mass: blockMass, shapes: [box(0.4, 0.3)], pose: pose(0.85, 0.78), tags: ['load'] },
  ],
  joints: [
    { id: 'plunger', kind: 'prismatic', a: 'ground', b: 'plunger', anchorA: v(-0.3, 0.75), anchorB: v(0, 0), axis: v(0, 1), limits: [-0.6, 0], drive: { speed: -0.05, maxTorque: 150 } },
    { id: 'press', kind: 'prismatic', a: 'ground', b: 'block', anchorA: v(0.85, 0.78), anchorB: v(0, 0), axis: v(0, 1), limits: [-0.05, 0.3], stiffness: K, rest: 0.044, damping: 400 },
  ],
  regions: [],
  mounts: [
    { id: 'plunger-pin', label: 'Plunger pin', on: 'plunger', position: v(0, -0.08), allowedJoints: ['revolute', 'distance'], capacity: 1 },
    { id: 'block-pin', label: 'Block lifting pin', on: 'block', position: v(-0.2, -0.15), allowedJoints: ['revolute', 'distance'], capacity: 1 },
    { id: 'fulcrum-near', label: 'Fulcrum (near)', on: 'ground', position: v(0.55, 0.6), allowedJoints: ['revolute'], capacity: 2 },
    { id: 'fulcrum-mid', label: 'Fulcrum (middle)', on: 'ground', position: v(0.4, 0.6), allowedJoints: ['revolute'], capacity: 2 },
    { id: 'fulcrum-far', label: 'Fulcrum (far)', on: 'ground', position: v(0.2, 0.6), allowedJoints: ['revolute'], capacity: 2 },
  ],
  build: passiveBuild({ spawn: pose(0.2, 0.6), envelope: { min: v(-0.6, 0.15), max: v(0.85, 0.85) }, maxParts: 6, maxMass: 6, parts: ['beam', 'plate', 'polygon', 'wheel'] }),
  simulation: { duration: 12, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 3,
    params: [{ path: 'objects[block].mass', distribution: { type: 'uniform', min: 82, max: 98 } }],
  },
  metrics: {
    finalLift: { label: 'Final lift', unit: 'm', expr: lift },
    peakLift: { label: 'Peak lift', unit: 'm', expr: maxOver(lift) },
    plungerTravel: { label: 'Plunger travel', unit: 'm', expr: jp('plunger') },
    outputForce: { label: 'Extra force on the block (spring k × final lift)', unit: 'N', expr: mul(K, lift) },
    advantage: { label: 'Mechanical advantage (output force ÷ 150 N plunger limit)', expr: div(mul(K, lift), 150) },
  },
  objectives: [
    { id: 'final', label: 'Final lift', unit: 'm', goal: 'maximize', weight: 2, expr: min(lift, 0.1), normalize: { worst: 0, best: 0.04 } },
    { id: 'peak', label: 'Peak lift', unit: 'm', goal: 'maximize', weight: 1, expr: min(maxOver(lift), 0.1), normalize: { worst: 0, best: 0.04 } },
    { id: 'held', label: 'Time held above 2 cm', unit: 's', goal: 'maximize', weight: 1, expr: timeWhere(gt(lift, 0.02)), normalize: { worst: 0, best: 6 } },
  ],
  success: heldFor(2, gt(lift, 0.03)),
  penalties: [],
  disqualify: [{ id: 'out-of-rig', label: 'Mechanism left the rig', when: machineOutside(-2.5, -0.5, 3.5, 3.5) }],
  difficultyLevels: [
    { id: 'feeble', label: 'Feeble plunger (110 N)', patch: { joints: [
      { id: 'plunger', kind: 'prismatic', a: 'ground', b: 'plunger', anchorA: v(-0.3, 0.75), anchorB: v(0, 0), axis: v(0, 1), limits: [-0.6, 0], drive: { speed: -0.05, maxTorque: 110 } },
      { id: 'press', kind: 'prismatic', a: 'ground', b: 'block', anchorA: v(0.85, 0.78), anchorB: v(0, 0), axis: v(0, 1), limits: [-0.05, 0.3], stiffness: K, rest: 0.044, damping: 400 },
    ] } },
  ],
  reference: {
    baselineFitness: 0.019,
    targetFitness: 0.207,
    notes:
      'challenge-lab 10x24: 0.019 -> 0.21; 63% valid. Evolved levers lift the 90 kg spring-loaded block ~1-1.4 cm (success needs > 3 cm for 2 s). A hand-built lever on the far fulcrum reached 2-3 cm.',
  },
});
