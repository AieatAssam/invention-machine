import {
  add, and, box, define, delta, div, gt, iff, jp, lt, m, machineOutside, mats, max, maxOver, min, mul, neg, pose, speed, v,
} from '../transmission/kit';

const DROP = 40;
const RISE = 20;
const descent = neg(jp('drop'));
const released = mul(DROP * 9.81, max(descent, 0));
const gained = mul(RISE * 9.81, max(jp('rise'), 0));
/** Fraction of the dropper's released potential energy that ends up stored in the raised riser (machine PE loss added to the input). */
const recovered = iff(lt(descent, 0.3), 0, div(gained, add(released, max(0, neg(delta(m('potentialEnergy')))))));

/**
 * Recover energy from a descending load: a 40 kg weight is released and sinks
 * up to 1.2 m; the invention should use it to raise a 20 kg riser, keeping
 * as much of the released energy as possible (the riser must rise about
 * 1.2 times the dropper's fall for a good recovery; slamming into the end stops wastes it).
 */
export const energyRegenerative = define({
  id: 'energy-regenerative',
  title: 'Regenerative Drop',
  summary: 'Let a 40 kg weight sink and use it to raise a 20 kg weight, recovering as much energy as possible.',
  description:
    'Two vertical guides stand 1.6 m apart. At t = 1 s a 40 kg weight on the left is released and may sink up to ' +
    '1.2 m; a 20 kg riser on the right (with a lifting lug on its left side) can rise up to 3 m. Build a passive mechanism (no motors) — a lever on one ' +
    'of the fulcrum mounts, a linkage, a seesaw — that lets the descent lift the riser. Recovered fraction = riser ' +
    'potential energy gained ÷ (dropper potential energy released + any potential energy your machine loses), counted ' +
    'once the dropper has sunk 30 cm. Kinetic energy at the end does not count, so the riser must end up high and ' +
    'still. Scored on recovered fraction, final and peak riser height, and riser stillness. Solved with ≥ 60% recovered and the ' +
    'riser at rest above 1.2 m.',
  category: 'energy',
  tags: ['regeneration', 'lever', 'energy-recovery', 'counterweight'],
  difficulty: 3,
  visual: { description: 'A big iron weight high in a left guide, a smaller one low in a right guide, fulcrum brackets between them.', camera: { center: v(0.8, 1.3), width: 5 }, accent: '#5ad86a' },
  world: { bounds: { min: v(-3, -1), max: v(5, 5) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel'),
  terrain: [{ id: 'floor', shape: box(8, 0.5), pose: pose(1, -0.25), material: 'ground' }],
  objects: [
    { id: 'dropper', label: 'Dropper (40 kg)', body: 'static', material: 'steel', mass: DROP, shapes: [box(0.35, 0.3)], pose: pose(0, 1.55), tags: ['load'] },
    { id: 'riser', label: 'Riser (20 kg)', body: 'dynamic', material: 'steel', mass: RISE, shapes: [box(0.3, 0.25), { type: 'box', width: 0.35, height: 0.06, offset: { x: -0.3, y: 0.09, angle: 0 } }], pose: pose(1.6, 0.25), tags: ['load'] },
  ],
  joints: [
    { id: 'drop', kind: 'prismatic', a: 'ground', b: 'dropper', anchorA: v(0, 1.55), anchorB: v(0, 0), axis: v(0, 1), limits: [-1.2, 0] },
    { id: 'rise', kind: 'prismatic', a: 'ground', b: 'riser', anchorA: v(1.6, 0.25), anchorB: v(0, 0), axis: v(0, 1), limits: [0, 3.0] },
  ],
  regions: [],
  mounts: [
    { id: 'drop-pin', label: 'Dropper pin', on: 'dropper', position: v(0.2, 0), allowedJoints: ['revolute', 'distance'], capacity: 2 },
    { id: 'rise-pin', label: 'Riser pin', on: 'riser', position: v(-0.18, 0), allowedJoints: ['revolute', 'distance'], capacity: 2 },
    { id: 'fulcrum-a', label: 'Fulcrum A', on: 'ground', position: v(0.55, 1.0), allowedJoints: ['revolute'], capacity: 2 },
    { id: 'fulcrum-b', label: 'Fulcrum B', on: 'ground', position: v(0.6, 0.6), allowedJoints: ['revolute'], capacity: 2 },
    { id: 'fulcrum-c', label: 'Fulcrum C', on: 'ground', position: v(0.8, 1.3), allowedJoints: ['revolute'], capacity: 2 },
  ],
  build: {
    spawn: pose(0.8, 1), envelope: { min: v(-0.2, 0.05), max: v(1.45, 2.2) },
    allowedParts: ['beam', 'plate', 'polygon', 'wheel'], allowedJoints: ['revolute', 'weld', 'distance', 'spring'],
    allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 8, maxJoints: 12, maxMass: 15, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxSprings: 2 },
  },
  simulation: { duration: 10, timestep: 1 / 120, settleTime: 0.5 },
  events: [{ at: 1, type: 'releaseObject', object: 'dropper' }],
  variations: {
    count: 3,
    params: [
      { path: 'objects[riser].mass', distribution: { type: 'uniform', min: 16, max: 24 } },
      { path: 'objects[dropper].mass', distribution: { type: 'uniform', min: 34, max: 46 } },
    ],
  },
  metrics: {
    released: { label: 'Dropper energy released', unit: 'J', expr: released },
    gained: { label: 'Riser energy gained', unit: 'J', expr: gained },
    recovered: { label: 'Recovered fraction', expr: recovered },
    riserPeak: { label: 'Riser peak height', unit: 'm', expr: maxOver(jp('rise')) },
  },
  objectives: [
    { id: 'recovered', label: 'Recovered energy fraction', goal: 'maximize', weight: 3, expr: min(recovered, 1), normalize: { worst: 0, best: 0.75 } },
    { id: 'height', label: 'Riser final height', unit: 'm', goal: 'maximize', weight: 1, expr: min(jp('rise'), 3), normalize: { worst: 0, best: 2.2 } },
    { id: 'peak', label: 'Riser peak height', unit: 'm', goal: 'maximize', weight: 0.5, expr: min(maxOver(jp('rise')), 3), normalize: { worst: 0, best: 2.2 } },
    { id: 'still', label: 'Riser speed at the end', unit: 'm/s', goal: 'minimize', weight: 0.5, expr: iff(gt(jp('rise'), 0.2), speed('object:riser'), 2), normalize: { worst: 1, best: 0.02 } },
  ],
  success: and(gt(recovered, 0.6), gt(jp('rise'), 1.2), lt(speed('object:riser'), 0.1)),
  penalties: [],
  disqualify: [{ id: 'out-of-bounds', label: 'Machine left the site', when: machineOutside(-2.8, -0.5, 4.8, 4.8) }],
  reference: {
    baselineFitness: 0.0008,
    targetFitness: 0.0062,
    notes:
      'challenge-lab 10x24: 0.0008 -> 0.006 (riser peak 0.14 m via its lug). Very weak gradient: needs a lever on a fulcrum mount that the falling weight strikes; no success.',
  },
});
