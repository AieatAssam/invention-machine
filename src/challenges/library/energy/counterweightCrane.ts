import {
  and, box, define, gt, iff, jp, m, machineOutside, mats, maxOver, pose, timeWhere, v,
} from '../transmission/kit';

const luff = jp('luff');

/**
 * Optimise counterweight placement. A crane boom carries a 25 kg hook load at
 * 2.4 m; its luffing drive can only deliver 300 N·m — far too little. Add
 * weights on the tail mounts so the weak drive can raise the boom, using as
 * little added mass as possible: the further back, the lighter it can be.
 */
export const energyCounterweightCrane = define({
  id: 'energy-counterweight-crane',
  title: 'Counterweight Crane',
  summary: 'Balance a crane boom with the lightest possible counterweight so its weak drive can luff it up.',
  description:
    'A 20 kg boom pivots on a tower 2.5 m up and carries a 25 kg hook load 2.4 m out. Its luffing drive tries to raise ' +
    'it at 0.25 rad/s but delivers at most 300 N·m — the load alone needs about 750 N·m. Attach counterweights (weight ' +
    'discs, plates) to the three tail mounts 0.4–0.95 m behind the pivot. No motors. Scored on the highest boom angle ' +
    'reached (limit +0.8 rad), on the time spent above +0.5 rad, and on the added mass (counted once the boom gets ' +
    'above +0.5 rad): the same moment is cheaper further back. Over-balancing is harmless but wasteful. Solved when ' +
    'the boom reaches +0.7 rad and stays above +0.5 rad for 3 s with at most 55 kg added.',
  category: 'energy',
  tags: ['counterweight', 'crane', 'balance', 'moment'],
  difficulty: 2,
  visual: { description: 'A lattice tower with a long luffing boom and a hook load; three tail mounting lugs behind the pivot.', camera: { center: v(0.6, 2.2), width: 6 }, accent: '#d8b85a' },
  world: { bounds: { min: v(-4, -1), max: v(5, 6) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel', 'concrete'),
  terrain: [
    { id: 'floor', shape: box(9, 0.5), pose: pose(0.5, -0.25), material: 'ground' },
    { id: 'tower', label: 'Tower', shape: box(0.3, 2.25), pose: pose(0, 1.125), material: 'concrete' },
  ],
  objects: [
    { id: 'boom', label: 'Boom (20 kg)', body: 'dynamic', material: 'steel', mass: 20, shapes: [box(3.5, 0.12)], pose: pose(0.75, 2.5), collidesWithMachine: false },
    { id: 'hook-load', label: 'Hook load (25 kg)', body: 'dynamic', material: 'steel', mass: 25, shapes: [box(0.3, 0.3)], pose: pose(2.4, 2.25), tags: ['load'] },
  ],
  joints: [
    { id: 'luff', kind: 'revolute', a: 'ground', b: 'boom', anchorA: v(0, 2.5), anchorB: v(-0.75, 0), limits: [-0.45, 0.8], drive: { speed: 0.25, maxTorque: 300 } },
    { id: 'hook', kind: 'weld', a: 'boom', b: 'hook-load', anchorA: v(1.65, -0.1), anchorB: v(0, 0.15) },
  ],
  regions: [],
  mounts: [
    { id: 'tail-near', label: 'Tail mount (0.4 m)', on: 'boom', position: v(-1.15, 0), allowedJoints: ['weld', 'revolute'], capacity: 2 },
    { id: 'tail-mid', label: 'Tail mount (0.7 m)', on: 'boom', position: v(-1.45, 0), allowedJoints: ['weld', 'revolute'], capacity: 2 },
    { id: 'tail-far', label: 'Tail mount (0.95 m)', on: 'boom', position: v(-1.7, 0), allowedJoints: ['weld', 'revolute'], capacity: 2 },
  ],
  build: {
    spawn: pose(-0.6, 2.4), envelope: { min: v(-1.2, 1.9), max: v(-0.2, 3.0) },
    allowedParts: ['weight', 'plate', 'beam', 'polygon'], allowedJoints: ['weld', 'revolute'], allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 6, maxJoints: 8, maxMass: 150, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0 },
  },
  simulation: { duration: 10, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 4,
    params: [{ path: 'objects[hook-load].mass', distribution: { type: 'uniform', min: 20, max: 32 } }],
  },
  metrics: {
    peak: { label: 'Highest boom angle', unit: 'rad', expr: maxOver(luff) },
    finalAngle: { label: 'Final boom angle', unit: 'rad', expr: luff },
    added: { label: 'Added mass', unit: 'kg', expr: m('mass') },
    moment: { label: 'Approx. counterweight moment (mass × 0.7 m)', unit: 'N·m', expr: { op: 'mul', args: [m('mass'), 9.81, 0.7] } },
  },
  objectives: [
    { id: 'peak', label: 'Highest boom angle', unit: 'rad', goal: 'maximize', weight: 1, expr: maxOver(luff), normalize: { worst: -0.45, best: 0.78 } },
    { id: 'held', label: 'Time above +0.5 rad', unit: 's', goal: 'maximize', weight: 1, expr: timeWhere(gt(luff, 0.5)), normalize: { worst: 0, best: 6 } },
    { id: 'mass', label: 'Added mass (when it works)', unit: 'kg', goal: 'minimize', weight: 3, expr: iff(gt(maxOver(luff), 0.5), m('mass'), 150), normalize: { worst: 90, best: 40 } },
  ],
  success: and(gt(maxOver(luff), 0.7), { op: 'heldFor', seconds: 3, args: [gt(luff, 0.5)] }, { op: 'le', args: [m('mass'), 55] }),
  penalties: [],
  disqualify: [{ id: 'out-of-bounds', label: 'Counterweight fell off the crane', when: machineOutside(-3.8, -0.5, 4.8, 5.8) }],
  difficultyLevels: [
    { id: 'weak-drive', label: 'Weaker drive (150 N·m)', patch: { joints: [
      { id: 'luff', kind: 'revolute', a: 'ground', b: 'boom', anchorA: v(0, 2.5), anchorB: v(-0.75, 0), limits: [-0.45, 0.8], drive: { speed: 0.25, maxTorque: 150 } },
      { id: 'hook', kind: 'weld', a: 'boom', b: 'hook-load', anchorA: v(1.65, -0.1), anchorB: v(0, 0.15) },
    ] } },
  ],
  reference: {
    baselineFitness: 0.522,
    targetFitness: 0.74,
    notes:
      'challenge-lab 10x24: 0.52 -> 0.74 (55 kg counterweight, boom up; success needs <= 55 kg with the boom held). Difficulty 2: the optimisation is putting mass as far back as possible.',
  },
});
